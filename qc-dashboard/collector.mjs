#!/usr/bin/env node
/**
 * 千川只读并发采集与归档脚本（Mac / Windows 通用）
 * - 并发调用 Douyin-engineering 只读命令
 * - 自动计算三张表、前后 15 分钟大计划消耗环比预警、操作流水 diff、下播短视频主计划/追投拆解报表
 * - 支持 --from-dir <dir> 从已有 JSON 目录直接生成快照（用于离线初始化或回放）
 * - 支持 --once 单次运行，或默认按间隔（默认 90 秒）循环采集
 */

import { taskNumbers } from './task-numbers.mjs';
import { realOperations } from './ops-log.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { networkInterfaces } from 'node:os';
import { isIPv4 } from 'node:net';
import { request } from 'node:http';
import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canArchive } from './snapshot-integrity.mjs';
import { mergePreviousVideoRows } from './video-utils.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DASHBOARD_DATA_DIR ? path.resolve(process.env.DASHBOARD_DATA_DIR) : path.join(__dirname, 'data');
const DAILY_DIR = path.join(DATA_DIR, 'daily');
const LIVE_PATH = path.join(DATA_DIR, 'live.json');
const LOGS_PATH = path.join(DATA_DIR, 'ops-log.json');
const WORKSPACE = process.env.LIVE_OPS_WORKSPACE || (process.platform === 'win32' ? 'C:/live-ops-workspace' : '');

fs.mkdirSync(DAILY_DIR, { recursive: true });

// 显式指定只影响默认展示，其他当天在投或有消耗的计划仍分别归档。
const PLAN_ID_ENV = process.env.QC_PLAN_ID || '';
const DY_DIR = process.env.DY_ENGINEERING_DIR || path.resolve(process.env.HOME || process.env.USERPROFILE || '', 'Douyin-engineering');
const CDP_ENDPOINT = process.env.DY_CDP_ENDPOINT || 'http://127.0.0.1:9333';
// 超过 Node 定时器上限也会被压缩到约 1 毫秒，必须在排程前排除。
const configuredInterval = Number(process.env.QC_POLL_SECONDS ?? 90);
const INTERVAL_SEC = Number.isFinite(configuredInterval) && configuredInterval >= 1 &&
  configuredInterval * 1000 <= 2_147_483_647 ? configuredInterval : 90;
if (INTERVAL_SEC !== configuredInterval) warn('QC_POLL_SECONDS 超出有效范围，采集间隔已恢复为 90 秒');
const STOP_CODES = new Set([76, 77, 79]);
const REMOTE_INGEST_URL = process.env.REMOTE_INGEST_URL || '';
const INGEST_TOKEN = process.env.INGEST_TOKEN || '';

function warn(msg) {
  console.error(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] [告警] ${msg}`);
}

function isDeliveryOk(row) {
  const s = row?.status;
  if (!s) return false;
  if (typeof s === 'string') return s === 'delivery-ok' || s === 'DeliveryOk';
  return s.switch !== 'off' && !/暂停|删除/.test(s.delivery || '') &&
    (s.deliveryTypeName === 'DeliveryOk' || s.deliveryTypeName === 'delivery-ok');
}

function allPlanRows(uni) {
  return (uni?.listings || []).flatMap(listing => (listing.rows || []).map(row => {
    const bid = listing.bid || (row.smartBidType === 7 ? 'nobid' : 'custom');
    return { ...row, scene: listing.scene || 'uni', bid, roi2Goal: bid === 'nobid' ? null : row.roi2Goal ?? null };
  }));
}

const PLAN_LIST_ARGS = ['uni-live-campaigns', '--scene', 'all', '--bid', 'all', '--no-availability'];

// 开关开启但未开播、系统暂停都不能算投放中。多条在投时优先乘方，再按当天消耗排序。
function resolvePlanId(rows) {
  if (PLAN_ID_ENV) {
    if (!rows.some(row => String(row.id) === PLAN_ID_ENV)) throw new Error('指定的大计划缺失，保留上次快照');
    return PLAN_ID_ENV;
  }
  const spend = row => row.stats?.overall?.costYuan ?? 0;
  const live = rows.filter(isDeliveryOk).sort((a, b) =>
    Number(b.scene === 'overall') - Number(a.scene === 'overall') || spend(b) - spend(a));
  if (live.length) return String(live[0].id);
  const last = rows.filter(row => spend(row) > 0).sort((a, b) => spend(b) - spend(a))[0];
  if (last) return String(last.id);
  const paused = rows.find(row => row.scene === 'overall' && row.bid === 'nobid') || rows.find(row => row.scene === 'overall');
  return paused ? String(paused.id) : null;
}

function parseJsonLoose(text) {
  const idx = text.indexOf('{');
  if (idx < 0) throw new Error('未收到 JSON 对象');
  return JSON.parse(text.slice(idx));
}

// 同一轮所有查询固定使用相同的身份预期，显式环境变量（包括空值）交给 CLI 校验。
function dyEnvironment(account) {
  const env = { ...process.env, DY_CDP_ENDPOINT: CDP_ENDPOINT };
  if (!WORKSPACE) return env;
  if (!account) warn('未读到 LiveOps 账户配置，请核对 LIVE_OPS_WORKSPACE，缺少身份的快照不会用于机器人查数');
  if (account?.cdp_endpoint?.replace(/\/$/, '') === CDP_ENDPOINT.replace(/\/$/, '')) {
    env.DY_EXPECT_AAVID ??= account.expect_aavid ?? '';
    env.DY_EXPECT_SHOP_ID ??= account.expect_shop_id ?? '';
  }
  return env;
}

function runDy(args, env) {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['bin/dy.mjs', 'qianchuan', ...args],
      {
        cwd: DY_DIR,
        env,
        maxBuffer: 25 * 1024 * 1024,
        timeout: 30000,
      },
      (err, stdout, stderr) => {
        if (err) {
          const code = err.code ?? 1;
          return reject({ code, message: stderr || err.message });
        }
        try {
          const result = parseJsonLoose(stdout);
          resolve({ ...result, readAt: result.readAt ?? new Date().toISOString() });
        } catch (e) {
          reject({ code: -1, message: `JSON parse failed: ${e.message}` });
        }
      }
    );
  });
}

function readJsonFile(p) {
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf-8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function r2(n) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/** 有限数字原样返回（0 保留），其余（null / 缺失 / 非数字）一律 null，不当 0。 */
function finiteOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** 乘方主计划的综合营销口径（计划 ROI 目标对照的数）；非乘方计划返回 null。 */
function overallMarketingOf(mainRow) {
  if (mainRow.scene !== 'overall') return null;
  const om = mainRow.stats?.overallMarketing?.overall;
  return {
    roi: finiteOrNull(om?.roi),
    costYuan: finiteOrNull(om?.costYuan),
    settleAmountYuan: finiteOrNull(om?.settleAmountYuan),
  };
}

function metricNumber(cell) {
  if (cell?.known === false || cell?.estimated || (cell?.controlType !== undefined && cell.controlType !== 1)
      || (cell?.valueStr !== undefined && /^[-－—]?$/.test(String(cell.valueStr ?? '').trim()))) return null;
  const raw = cell && typeof cell === 'object' ? cell.value : cell;
  if (typeof raw !== 'string') return finiteOrNull(raw);
  const text = raw.replace(/[¥,%％\s]/g, '');
  return text ? finiteOrNull(Number(text)) : null;
}

function metricPercent(cell) {
  const value = metricNumber(cell);
  if (value === null) return null;
  const text = cell?.valueStr;
  return typeof text === 'string' && /[%％]/.test(text) ? metricNumber(text) : r2(value * 100);
}

// 按计划 ID 延续实际观测到的在投区间，不能用创建或修改时间推断开关历史。
function heatingRunning(row) {
  const s = row?.status;
  return isDeliveryOk(row) && s.switch !== 'off' && s.switchName !== '暂停'
    && !/暂停|删除/.test(s.delivery || '');
}

function videoTitle(row) {
  return row.title?.trim() || row.materialTitle?.trim() || row.name?.trim() || String(row.materialId || row.id || '未命名视频');
}

// 只按完整素材 ID 关联。前八字相同时补尾号，任务名里的四位数字不作为关联依据。
function chaseTitleLookup(rows) {
  const labels = new Map();
  for (const row of rows) {
    const title = (row.title || row.materialTitle || row.name || '').trim();
    if (row.materialId && title) labels.set(String(row.materialId), Array.from(title).slice(0, 8).join(''));
  }
  return id => labels.get(id) || '素材' + id.slice(-4);
}

// 只判断本轮有效挂载。保留原始失效记录，不能从任务名推断，也不能把历史消耗全算给剩下的视频。
function currentMaterials(row) {
  const mats = row.materials;
  if (row.materialsComplete === false || !Array.isArray(mats) || !mats.length ||
      mats.some(m => !m || (m.invalid !== undefined && typeof m.invalid !== 'boolean'))) return [];
  const current = mats.filter(m => m.invalid !== true);
  if (current.length < mats.length) {
    const metrics = row.metrics || {};
    const { cost, ord, gmv } = assistMetrics(metrics);
    const net = metricNumber(metrics.total_order_settle_amount_for_roi2_1h_assist);
    if (current.some(m => m.invalid !== false) || cost !== 0 || ord !== 0 || gmv !== 0 || (net != null && net !== 0)) return [];
  }
  return current.every(m => m.kind === 'room') ||
    current.every(m => m.kind === 'video' && typeof m.materialId === 'string' && /^[1-9]\d*$/.test(m.materialId))
    ? current : [];
}

function add(a, b) {
  return Number.isFinite(a) && Number.isFinite(b) ? r2(a + b) : null;
}

function difference(total, part) {
  return Number.isFinite(total) && Number.isFinite(part) && total >= part ? r2(total - part) : null;
}

function ratio(n, d, scale = 1) {
  return Number.isFinite(n) && Number.isFinite(d) ? (d > 0 ? r2(n / d * scale) : 0) : null;
}

function assistMetrics(m) {
  const cost = metricNumber(m.stat_cost_for_roi2_assist);
  const show = metricNumber(m.show_cnt_for_roi2_assist);
  const clk = metricNumber(m.click_cnt_for_roi2_assist);
  const ord = metricNumber(m.total_pay_order_count_for_roi2_assist);
  const gmv = metricNumber(m.total_pay_order_gmv_include_coupon_for_roi2_assist);
  return { cost, show, clk, ord, gmv, ctr: show > 0 ? ratio(clk, show, 100) : null };
}

function classifyHeat(row, current) {
  if (row.mode?.code === 0 || row.mode?.name === '控成本追投') return '控本';
  if ((row.name || '').includes('铺底')) return '铺底';
  if (!current.length) return '放量·素材未知';
  return current[0].kind === 'room' ? '放量·画面' : '叠投';
}

// 两套合计尚未对齐时，单独提供明细差额给看板，正式成交和复盘数据保持原口径。
function pendingSales(rows, cost, confirmed) {
  const fields = {};
  function sumDiff(key) {
    const valid = key === 'payOrderCount' ? Number.isSafeInteger : Number.isFinite;
    let sum = 0;
    for (const row of rows) {
      const all = row.overall?.[key], assist = row.assist?.[key];
      if (!valid(all) || !valid(assist) || assist < 0 || all < assist) return null;
      sum = add(sum, difference(all, assist));
    }
    return sum;
  }
  if (confirmed.ord == null) fields.detailOrd = sumDiff('payOrderCount');
  if (confirmed.gmv == null) fields.detailGmv = sumDiff('payOrderGmvYuan');
  if (confirmed.netRoi == null && cost > 0) {
    const net = sumDiff('netOrderAmountYuan');
    const paid = confirmed.gmv ?? fields.detailGmv;
    if (net != null && (paid == null || net <= paid)) fields.detailNetRoi = ratio(net, cost);
  }
  return fields;
}

// 乘方分项没有直接的基础成交字段。正式数值必须与计划整体和主计划两套合计都相符。
function splitMainSales(stats, videos) {
  if (!videos?.complete || !videos.liveRoom || !Array.isArray(videos.rows)) return {};
  const cents = n => Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
  const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
  const groups = [[videos.liveRoom], videos.rows];
  function split(key, parse) {
    const total = [0, 0], own = [0, 0];
    for (const [i, rows] of groups.entries()) {
      for (const row of rows) {
        const all = parse(row.overall?.[key]), assist = parse(row.assist?.[key]);
        if (all == null || assist == null || all < assist) return null;
        total[i] += all;
        own[i] += all - assist;
      }
    }
    if (total[0] + total[1] !== parse(stats.overall?.[key]) ||
        own[0] + own[1] !== parse(stats.basic?.[key])) return null;
    return own;
  }
  const ord = split('payOrderCount', count);
  const paid = split('payOrderGmvYuan', cents);
  const result = { ord, gmv: paid?.map(n => n / 100) };
  const settled = cents(stats.overallMarketing?.basic?.settleAmountYuan);
  if (!paid || settled == null || settled > paid[0] + paid[1]) return result;

  // 退款只能归到发生退款的分组。按分计算上下界，无法唯一确定时不分摊。
  const maxRefund = [];
  let totalNet = 0;
  for (const [i, rows] of groups.entries()) {
    let refund = 0;
    for (const row of rows) {
      const net = cents(row.overall.netOrderAmountYuan);
      const gross = cents(row.overall.payOrderGmvYuan);
      if (net == null || net > gross) return result;
      totalNet += net;
      refund += gross - net;
    }
    maxRefund.push(Math.min(paid[i], refund));
  }
  if (totalNet !== cents(stats.overallMarketing?.overall?.settleAmountYuan)) return result;
  const refunded = paid[0] + paid[1] - settled;
  const minRoom = Math.max(0, refunded - maxRefund[1]);
  const maxRoom = Math.min(refunded, maxRefund[0]);
  if (minRoom === maxRoom) result.net = [(paid[0] - minRoom) / 100, (paid[1] - refunded + minRoom) / 100];
  return result;
}

function planFields(r) {
  const overall = r.stats?.overall;
  return {
    bid: r.bid || null, smartBidType: r.smartBidType ?? null,
    isDelivering: isDeliveryOk(r), budgetYuan: finiteOrNull(r.budgetYuan),
    dailyDeliveryHours: r.dailyDeliveryHours ?? null, dailyDeliverySeconds: finiteOrNull(r.dailyDeliverySeconds),
    roi2Goal: r.roi2Goal ?? null, overallMarketing: overallMarketingOf(r),
    cost: finiteOrNull(overall?.costYuan), basicCost: finiteOrNull(r.stats?.basic?.costYuan),
    ord: finiteOrNull(overall?.payOrderCount), gmv: finiteOrNull(overall?.payOrderGmvYuan),
    netGmv: finiteOrNull(overall?.netOrderAmountYuan) ?? finiteOrNull(r.stats?.overallMarketing?.overall?.settleAmountYuan),
    payRoi: finiteOrNull(overall?.payRoi), netRoi: finiteOrNull(overall?.netRoi),
  };
}

// 同日累计量只取各计划本轮读数，不叠加历史采样、追投或独立直播加热。达人未知时不得混入汇总。
function summarizeDay(snap, previous) {
  const groups = new Map();
  for (const row of snap.plans.main) {
    if (!row.aweme?.id) continue;
    const id = String(row.aweme.id);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  const { day, updatedAt: ts, updatedTime } = snap.meta;
  return Object.fromEntries([...groups].map(([id, rows]) => {
    const sum = key => rows.reduce((v, row) => add(v, row[key]), 0);
    const totalCost = sum('cost'), basicCost = sum('basicCost'), gmv = sum('gmv'), netGmv = sum('netGmv');
    const prior = previous?.meta.day === day && previous.daySummaries?.[id];
    const points = prior?.mainCostTimeline || [];
    const point = { ts, time: updatedTime.slice(0, 5), basicCost, totalCost, ratio: ratio(basicCost, totalCost, 100) };
    return [id, {
      planIds: rows.map(r => r.id), cost: totalCost, basicCost, ord: sum('ord'), gmv, netGmv,
      payRoi: totalCost > 0 ? ratio(gmv, totalCost) : null,
      netRoi: totalCost > 0 ? ratio(netGmv, totalCost) : null,
      mainCostTimeline: totalCost === null || points.at(-1)?.ts === ts ? points : [...points, point],
    }];
  }));
}

// 素材接口给出当日累计值。保留每五分钟最后一笔真实读数，不补开播前历史，也不把看播量当作独立点击量。
function materialFields(row, totalCost, prior, readAt) {
  const o = row.overall || {};
  const cost = finiteOrNull(o.costYuan);
  const timeline = [...(prior?.timeline || [])];
  const ms = Date.parse(readAt);
  if (cost !== null && Number.isFinite(ms) && (!timeline.length || ms > Date.parse(timeline.at(-1).ts))) {
    const bucket = t => Math.floor(t / 300000);
    if (timeline.length > 1 && bucket(ms) === bucket(Date.parse(timeline.at(-1).ts))) timeline.pop();
    timeline.push({ ts: readAt, time: new Date(ms + 8 * 3600000).toISOString().slice(11, 16), cost });
  }
  return {
    cost, share: ratio(cost, totalCost, 100), show: finiteOrNull(o.liveShowCount),
    click: finiteOrNull(o.liveClickCount), watch: finiteOrNull(o.liveWatchCount),
    ord: finiteOrNull(o.payOrderCount), netOrd: finiteOrNull(o.netOrderCount),
    gmv: finiteOrNull(o.payOrderGmvYuan), netGmv: finiteOrNull(o.netOrderAmountYuan),
    payRoi: finiteOrNull(o.payRoi), roi: finiteOrNull(o.netRoi),
    refundRate: finiteOrNull(o.refundRatePercent), timeline,
  };
}

function buildSnapshot({ uni, heat, videos, search, boost, heating, planId, numbers }, prevLive, lastPoll) {
  const now = new Date(uni?.readAt || Date.now());
  const day = uni?.window?.start || new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
  const timeText = now.toLocaleTimeString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });

  // 停播空轮只沿用同账号的本机记录。日档不带身份，切换账号后不能用它补视频。
  const rows = allPlanRows(uni);
  const previousReport = !planId && !videos?.complete ? lastPoll : prevLive;
  const prior = previousReport?.meta;
  const priorVideoPlan = prior?.day === day && (prior.videoPlanId || prior.planId);
  const mainRow = rows.find(r => String(r.id) === (planId || priorVideoPlan)) || rows[0] || {};
  const overall = mainRow.stats?.overall || {};
  const basic = mainRow.stats?.basic || {};
  // 乘方素材明细使用整体口径，主计划分项单独对账。
  const isOverallScene = mainRow.scene === 'overall';
  const totalCost = finiteOrNull(overall.costYuan);
  const basicCost = finiteOrNull(basic.costYuan);
  const knownSpend = totalCost != null && basicCost != null;

  // 直播间画面
  const lr = videos?.liveRoom || {};
  const lrOverall = lr.overall || {};
  const lrAssist = lr.assist || {};
  const lrBasicCost = finiteOrNull(lr.basic?.costYuan) ??
    (isOverallScene ? null : difference(lrOverall.costYuan, lrAssist.costYuan));
  const lrBasicOrd = difference(lrOverall.payOrderCount, lrAssist.payOrderCount);
  const lrBasicGmv = difference(lrOverall.payOrderGmvYuan, lrAssist.payOrderGmvYuan);
  const lrBasicNet = difference(lrOverall.netOrderAmountYuan, lrAssist.netOrderAmountYuan);
  const lrOverallShow = finiteOrNull(lrOverall.liveShowCount);
  const lrOverallWatch = finiteOrNull(lrOverall.liveWatchCount);
  const lrOverallCpm = ratio(lrOverall.costYuan, lrOverallShow, 1000);
  const lrOverallCtr = ratio(lrOverallWatch, lrOverallShow, 100);

  // 追投任务解析与按素材聚合（用于拆解短视频主计划 vs 追投）
  const heatRows = (heat?.rows || []).filter((r) => {
    const cost = metricNumber(r.metrics?.stat_cost_for_roi2_assist);
    return r.status?.group === 'running' || cost > 0 || (r.createTimeText || '').startsWith(day);
  });

  const chaseTitle = chaseTitleLookup(videos?.rows || []);
  const assistByMaterial = new Map();
  const catStats = {
    '叠投': { cost: 0, ord: 0, gmv: 0, netGmv: 0, running: [], ended: [] },
    '放量·画面': { cost: 0, ord: 0, gmv: 0, netGmv: 0, running: [], ended: [] },
    '放量·素材未知': { cost: 0, ord: 0, gmv: 0, netGmv: 0, running: [], ended: [] },
    '铺底': { cost: 0, ord: 0, gmv: 0, netGmv: 0, running: [], ended: [] },
    '控本': { cost: 0, ord: 0, gmv: 0, netGmv: 0, running: [], ended: [] },
  };

  for (const r of heatRows) {
    const m = r.metrics || {};
    const { cost, show, clk, ord, gmv, ctr } = assistMetrics(m);
    const roi = metricNumber(m.total_prepay_and_pay_order_roi2_assist);
    const nroi = metricNumber(m.total_prepay_and_pay_settle_roi2_1h_assist);
    const cpm = show > 0 ? ratio(cost, show, 1000) : null;
    const materialsComplete = r.materialsComplete;
    const current = currentMaterials(r);
    const cat = classifyHeat(r, current);
    const isRunning = r.status?.group === 'running';

    // 规则预警标记
    let flag = '';
    let flagLevel = 'none';
    if (materialsComplete && isRunning && cost >= 10 && ctr !== null && ctr < 2) {
      flag = '点击率低 · 建议关';
      flagLevel = 'danger';
    } else if (isRunning && (cat === '叠投' || cat === '放量·画面') && ord === 0 && cost >= 28) {
      flag = '到 30 线 0 单 · 关掉重建';
      flagLevel = 'danger';
    } else if (isRunning && (cat === '叠投' || cat === '放量·画面') && ord === 0 && cost >= 25) {
      flag = '过 25 线 · 再看一轮';
      flagLevel = 'warn';
    } else if (materialsComplete && isRunning && cat === '铺底' && ord === 0 && cost >= 30) {
      flag = '过 30 线 · 建议关';
      flagLevel = 'danger';
    } else if (!isRunning && ord > 0 && (cat === '叠投' || cat === '放量·画面')) {
      flag = `已关回传 ${ord} 单`;
      flagLevel = 'good';
    }

    const mats = current.filter(x => x.kind === 'video');
    const item = {
      id: r.id,
      shortNo: numbers.get(String(r.id)) ?? null,
      materialsComplete,
      materialIds: mats.map(m => String(m.materialId)),
      createTime: r.createTime,
      netGmv: metricNumber(m.total_order_settle_amount_for_roi2_1h_assist),
      videoTitles: mats.map(m => chaseTitle(String(m.materialId))),
      bidYuan: metricNumber(r.bidYuan),
      category: cat,
      name: r.name,
      status: r.status?.name || '',
      isRunning,
      roiGoal: r.ecpRoi2Goal ?? null,
      budget: metricNumber(r.budgetYuan),
      startTime: (r.startTimeText || '').slice(11, 16),
      endTime: (r.endTimeText || '').slice(11, 16),
      cost,
      show,
      clk,
      ctr,
      cpm,
      ord,
      gmv,
      roi,
      nroi,
      flag,
      flagLevel,
    };

    const cs = catStats[cat];
    cs.cost = add(cs.cost, cost);
    cs.ord = add(cs.ord, ord);
    cs.gmv = add(cs.gmv, gmv);
    cs.netGmv = add(cs.netGmv, item.netGmv);
    if (isRunning) cs.running.push(item);
    else cs.ended.push(item);

    // 按视频素材 ID 聚合追投展示与点击，用于短视频追投报表
    if (mats.length === 1 && r.materials.length === 1) {
      const mid = String(mats[0].materialId);
      const cur = assistByMaterial.get(mid) || { show: 0, clk: 0, cost: 0, ord: 0, gmv: 0, netGmv: 0 };
      for (const key of Object.keys(cur)) cur[key] = add(cur[key], item[key]);
      assistByMaterial.set(mid, cur);
    }
  }

  // 搜索抢首屏
  const searchRows = (search?.rows || []).map((r) => {
    const m = r.metrics || {};
    const { cost, show, clk, ord, gmv, ctr } = assistMetrics(m);
    return {
      id: r.id,
      category: '搜索',
      name: r.name,
      status: r.status?.name || '',
      isRunning: r.status?.group === 'running',
      roiGoal: r.ecpRoi2Goal ?? null,
      budget: metricNumber(r.budgetYuan),
      cost,
      show,
      clk,
      ctr,
      ord,
      gmv,
      roi: ratio(gmv, cost),
    };
  });

  // 一键起量
  const boostRows = (boost?.rows || [])
    .filter((r) => r.status?.running || (r.createTimeText || '').startsWith(day) || metricNumber(r.metrics?.stat_cost_for_roi2_assist) > 0)
    .map((r) => {
      const m = r.metrics || {};
      const { cost, show, clk, ord, gmv, ctr } = assistMetrics(m);
      const netGmv = metricNumber(m.total_order_settle_amount_for_roi2_1h_assist);
      const netRoi = metricNumber(m.total_prepay_and_pay_settle_roi2_1h_assist);
      const payRoi = metricNumber(m.total_prepay_and_pay_order_roi2_assist);
      const refundRate = metricPercent(m.total_refund_order_gmv_for_roi2_1h_rate_assist);
      const isRunning = !!r.status?.running;
      const highRefund = isRunning && refundRate !== null && refundRate >= 35;
      return {
        id: r.id,
        category: '一键起量',
        name: r.name,
        status: r.status?.name || '',
        isRunning,
        budget: metricNumber(r.budgetYuan),
        startTime: (r.startTimeText || '').slice(11, 16),
        cost,
        show,
        clk,
        ctr,
        ord,
        gmv,
        netGmv,
        netRoi,
        payRoi,
        refundRate,
        roi: ratio(gmv, cost),
        flag: highRefund ? '退款率高 · 建议关' : '',
        flagLevel: highRefund ? 'danger' : 'none',
      };
    });
  const boostCost = boostRows.reduce((s, x) => add(s, x.cost), 0);
  const boostOrd = boostRows.reduce((s, x) => add(s, x.ord), 0);
  const boostGmv = boostRows.reduce((s, x) => add(s, x.gmv), 0);
  const boostNetGmv = boostRows.reduce((s, x) => add(s, x.netGmv), 0);
  const boostNetRoi = ratio(boostNetGmv, boostCost);
  const boostPayRoi = ratio(boostGmv, boostCost);
  const boostRefundRows = boostRows.filter((x) => x.gmv > 0);
  const boostRefundComplete = boostGmv !== null && boostRefundRows.every((x) => Number.isFinite(x.refundRate));
  const boostRefundRate = boostRefundComplete
    ? (boostGmv > 0 ? r2(boostRefundRows.reduce((s, x) => s + x.gmv * x.refundRate, 0) / boostGmv) : 0)
    : null;

  const videoScope = r => ({
    status: r.status ?? null, statusName: r.status?.text === '投放中' ? '正常' : r.status?.text || null,
    productId: r.productId ? String(r.productId) : null,
    refundWindow: Object.keys(r.metrics || {}).some(key => key.includes('_1h')) ? '1h' : null,
  });
  // 短视频明细：拆解「主计划」与「追投」
  const videoMain = [];
  const videoAssist = [];
  const initial = videos?.complete && Array.isArray(videos.rows) ? 0 : null;
  let vBasicCostSum = initial, vBasicOrdSum = initial, vBasicGmvSum = initial, vBasicNetSum = initial;

  for (const r of isOverallScene ? [] : videos?.rows || []) {
    const m = r.metrics || {};
    const mid = String(r.materialId || '');
    const title = videoTitle(r);
    const assist = assistByMaterial.get(mid);
    const bc = metricNumber(m.basic_stat_cost_for_roi2_v2);
    const ac = metricNumber(m.additional_delivery_stat_cost_for_roi2_assist);
    const aOrd = metricNumber(m.additional_delivery_total_pay_order_count_for_roi2_assist);
    const aGmv = metricNumber(m.additional_delivery_total_pay_order_gmv_include_coupon_for_roi2_assist);
    const aNet = metricNumber(m.additional_delivery_total_order_settle_amount_for_roi2_1h_assist);
    const bOrd = difference(metricNumber(m.total_pay_order_count_for_roi2), aOrd);
    const bGmv = difference(metricNumber(m.total_pay_order_gmv_include_coupon_for_roi2), aGmv);
    const bNet = difference(metricNumber(m.total_order_settle_amount_for_roi2_1h), aNet);
    const oShow = metricNumber(m.live_show_count_for_roi2_v2);
    const oWatch = metricNumber(m.live_watch_count_for_roi2_v2);
    // 追投展示和点击只能从单素材任务拆出。未匹配时不能把整体读数算给追投。
    const noAssist = !assist && ac === 0 && heat.materialsComplete;
    const bShow = noAssist ? oShow : difference(oShow, assist?.show);
    // 看播与点击口径不同，追投缺少独立看播数时，无法拆出基础看播数。
    const bWatch = noAssist ? oWatch : null;

    const videoRow = (cost, show, clk, ord, gmv, netGmv, watch = null) => ({
      ...videoScope(r), materialId: mid, title, cost, show, clk, click: clk, watch, ord, gmv, netGmv,
      share: ratio(cost, totalCost, 100), payRoi: cost > 0 ? ratio(gmv, cost) : null,
      cpm: ratio(cost, show, 1000), ctr: ratio(clk, show, 100), cpa: ratio(cost, ord), roi: ratio(netGmv, cost),
    });
    // 显式零保留，未知不按零筛掉。追投明细优先采用素材报表原值。
    const assistCost = ac ?? assist?.cost ?? null;
    if (bc !== 0 || !(assistCost > 0)) {
      vBasicCostSum = add(vBasicCostSum, bc);
      vBasicOrdSum = add(vBasicOrdSum, bOrd);
      vBasicGmvSum = add(vBasicGmvSum, bGmv);
      vBasicNetSum = add(vBasicNetSum, bNet);
      videoMain.push(videoRow(bc, bShow, null, bOrd, bGmv, bNet, bWatch));
    }
    if (assistCost > 0) {
      videoAssist.push(videoRow(assistCost, assist?.show ?? null, assist?.clk ?? null,
        aOrd ?? assist?.ord ?? null, aGmv ?? assist?.gmv ?? null, aNet ?? assist?.netGmv ?? null));
    }
  }

  // 同一计划当天的累计消耗跨开播和下播延续。旧行、旧任务和操作记录仍需房间完全匹配。
  const sameDayPlan = !videos.scopeConflict && priorVideoPlan && priorVideoPlan === String(mainRow.id)
    && prior.scene === (mainRow.scene || '') && prior.awemeId === String(mainRow.aweme?.id || '');
  const sameDayVideos = sameDayPlan && prior.roomId === String(mainRow.room?.id || '');
  if (isOverallScene) {
    const rows = videos?.rows || [];
    const priorById = new Map(sameDayPlan ? (previousReport.videoMain || []).map(v => [v.materialId, v]) : []);
    vBasicCostSum = videos?.complete && rows.every(r => Number.isFinite(r.basic?.costYuan))
      ? r2(rows.reduce((sum, r) => sum + r.basic.costYuan, 0)) : null;
    for (const r of rows) {
      const materialId = String(r.materialId || '');
      const item = materialFields(r, totalCost, priorById.get(materialId), videos.readAt);
      videoMain.push({
        ...videoScope(r), materialId, title: videoTitle(r), ...item,
        assistCost: r.assist?.costYuan ?? null, assistOrd: r.assist?.payOrderCount ?? null,
        clk: item.click,
        cpm: item.show > 0 ? ratio(item.cost, item.show, 1000) : null,
        ctr: metricNumber(r.metrics?.live_cvr_rate_for_roi2_v2),
        cpa: item.ord > 0 ? ratio(item.cost, item.ord) : null,
      });
    }
  }

  const reportMain = mergePreviousVideoRows(videoMain, sameDayVideos ? previousReport.videoMain : [], videos?.complete === true);
  const reportAssist = mergePreviousVideoRows(videoAssist, sameDayVideos ? previousReport.videoAssist : [], videos?.complete === true);
  reportMain.sort((a, b) => b.cost - a.cost);
  reportAssist.sort((a, b) => b.cost - a.cost);

  const scope = { day, planId: planId || '', scene: mainRow.scene || '', awemeId: String(mainRow.aweme?.id || ''), roomId: String(mainRow.room?.id || '') };
  const sameScope = meta => Object.keys(scope).every(key => (meta?.[key] || '') === scope[key]);
  const sameSession = sameScope(prevLive?.meta);

  // 大计划前后两个 15 分钟消耗环比（跨天自动清空，避免串天）
  const timeline = Array.isArray(prevLive?.mainCostTimeline) ? [...prevLive.mainCostTimeline] : [];
  const lastPt = timeline[timeline.length - 1];
  if (totalCost !== null && (!lastPt || now.getTime() > Date.parse(lastPt.ts) &&
      (totalCost !== lastPt.totalCost || basicCost !== lastPt.basicCost || now.getTime() - Date.parse(lastPt.ts) >= 60000))) {
    timeline.push({ ts: now.toISOString(), time: timeText.slice(0, 5), basicCost, totalCost, ratio: ratio(basicCost, totalCost, 100) });
  }

  // 实时计算本 15 分钟 vs 上 15 分钟大计划消耗
  const findNearest = (targetMs) => {
    let best = null;
    let bestDiff = Infinity;
    for (const pt of timeline) {
      if (!Number.isFinite(pt.basicCost)) continue;
      const diff = Math.abs(new Date(pt.ts).getTime() - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = pt;
      }
    }
    return best;
  };
  const nowMs = now.getTime();
  const pt15 = findNearest(nowMs - 15 * 60 * 1000);
  const pt30 = findNearest(nowMs - 30 * 60 * 1000);
  let mainPaceComparison;
  if (knownSpend && pt15 && pt30 && pt15 !== pt30 && Math.abs(nowMs - new Date(pt30.ts).getTime()) >= 20 * 60 * 1000) {
    const curSpend = r2(Math.max(0, basicCost - pt15.basicCost));
    const prvSpend = r2(Math.max(0, pt15.basicCost - pt30.basicCost));
    const diff = r2(curSpend - prvSpend);
    const pct = prvSpend > 0 ? r2((diff / prvSpend) * 100) : 0;
    mainPaceComparison = {
      currentWindow: `${pt15.time}–${timeText.slice(0, 5)}`,
      currentSpend: curSpend,
      prevWindow: `${pt30.time}–${pt15.time}`,
      prevSpend: prvSpend,
      diff,
      pct,
      isDrop: diff < 0,
    };
  } else if (knownSpend && sameSession && prevLive?.mainPaceComparison) {
    mainPaceComparison = prevLive.mainPaceComparison;
  } else {
    mainPaceComparison = {
      currentWindow: `累计至 ${timeText.slice(0, 5)}`,
      currentSpend: basicCost,
      prevWindow: '等待凑满 30 分钟样本',
      prevSpend: 0,
      diff: 0,
      pct: 0,
      isDrop: false,
    };
  }

  // 整点大计划占比走势（跨天自动重建，每小时自动落点）
  const hourlyRatio = Array.isArray(prevLive?.hourlyRatio) ? prevLive.hourlyRatio.filter((p) => p.hour !== '当前') : [];
  const curHourLabel = timeText.slice(0, 2) + ':00';
  const curRatio = ratio(basicCost, totalCost, 100);
  if (totalCost !== null && Number(timeText.slice(3, 5)) <= 5 && !hourlyRatio.some((p) => p.hour === curHourLabel)) {
    hourlyRatio.push({ hour: curHourLabel, basicCost, totalCost, ratio: curRatio });
  }
  if (totalCost !== null) hourlyRatio.push({ hour: '当前', basicCost, totalCost, ratio: curRatio });

  // 表 1 ROI 总览
  const volume = ['叠投', '放量·画面', '放量·素材未知'];
  const volumeSum = key => volume.reduce((sum, category) => add(sum, catStats[category][key]), 0);
  const volumeCost = volumeSum('cost');

  function categoryNetRoi(...categories) {
    const stats = categories.map(name => catStats[name]);
    if (stats.some(x => x.netGmv == null || x.cost == null)) return null;
    const cost = stats.reduce((sum, x) => sum + x.cost, 0);
    return cost > 0 ? r2(stats.reduce((sum, x) => sum + x.netGmv, 0) / cost) : 0;
  }

  const sales = isOverallScene ? splitMainSales(mainRow.stats || {}, videos) : {};
  const splitRoi = (i, cost) => sales.net && cost > 0 ? r2(sales.net[i] / cost) : null;
  const overviewRows = [
    {
      label: '总达成（整体）',
      cost: totalCost,
      share: totalCost === null ? null : 100,
      netGmv: planFields(mainRow).netGmv,
      payRoi: finiteOrNull(overall.payRoi),
      ord: finiteOrNull(overall.payOrderCount),
      gmv: finiteOrNull(overall.payOrderGmvYuan),
      netRoi: finiteOrNull(overall.netRoi),
      highlight: 'total',
    },
    {
      label: '主计划达成（大计划自己）',
      cost: basicCost,
      share: ratio(basicCost, totalCost, 100),
      ord: finiteOrNull(basic.payOrderCount),
      gmv: finiteOrNull(basic.payOrderGmvYuan),
      netRoi: finiteOrNull(basic.netRoi),
      highlight: 'main',
    },
    {
      label: '主计划·画面',
      cost: lrBasicCost,
      share: ratio(lrBasicCost, totalCost, 100),
      ord: isOverallScene ? sales.ord?.[0] ?? null : lrBasicOrd,
      gmv: isOverallScene ? sales.gmv?.[0] ?? null : lrBasicGmv,
      netRoi: isOverallScene ? splitRoi(0, lrBasicCost) : ratio(lrBasicNet, lrBasicCost),
      highlight: 'sub',
    },
    {
      label: '主计划·素材',
      cost: vBasicCostSum,
      share: ratio(vBasicCostSum, totalCost, 100),
      ord: isOverallScene ? sales.ord?.[1] ?? null : vBasicOrdSum,
      gmv: isOverallScene ? sales.gmv?.[1] ?? null : vBasicGmvSum,
      netRoi: isOverallScene ? splitRoi(1, vBasicCostSum) : ratio(vBasicNetSum, vBasicCostSum),
      highlight: 'sub',
    },
    {
      label: '放量合计（不含铺底）',
      cost: volumeCost,
      share: ratio(volumeCost, totalCost, 100),
      ord: volumeSum('ord'),
      gmv: volumeSum('gmv'),
      netRoi: categoryNetRoi(...volume),
      highlight: 'assist',
    },
    {
      label: '铺底合计',
      cost: catStats['铺底'].cost,
      share: ratio(catStats['铺底'].cost, totalCost, 100),
      ord: catStats['铺底'].ord,
      gmv: catStats['铺底'].gmv,
      netRoi: categoryNetRoi('铺底'),
      highlight: 'assist',
    },
    {
      label: '控本合计',
      cost: catStats['控本'].cost,
      share: ratio(catStats['控本'].cost, totalCost, 100),
      ord: catStats['控本'].ord,
      gmv: catStats['控本'].gmv,
      netRoi: categoryNetRoi('控本'),
      highlight: 'assist',
    },
    {
      label: '一键起量合计',
      cost: boostCost,
      share: ratio(boostCost, totalCost, 100),
      ord: boostOrd,
      gmv: boostGmv,
      netGmv: boostNetGmv,
      netRoi: boostNetRoi,
      payRoi: boostPayRoi,
      refundRate: boostRefundRate,
      highlight: 'assist',
    },
  ];
  if (isOverallScene && videos?.complete && !videos.scopeConflict && videos.liveRoom && Array.isArray(videos.rows)) {
    for (const [i, rows] of [[2, [videos.liveRoom]], [3, videos.rows]]) {
      const row = overviewRows[i];
      if (row.ord == null || row.gmv == null || row.netRoi == null) {
        Object.assign(row, pendingSales(rows, row.cost, row));
      }
    }
  }

  // 无场次标签的旧流水沿用上次快照的场次，不能带到新场。
  const existing = readJsonFile(LOGS_PATH);
  if (!Array.isArray(existing) && fs.existsSync(LOGS_PATH)) {
    fs.renameSync(LOGS_PATH, LOGS_PATH + '.corrupt-' + randomUUID());
    warn('操作流水格式错误，已保留原文件并从本轮重新记录');
  }
  const priorScope = lastPoll ? Object.fromEntries(Object.keys(scope).map(key => [key, lastPoll.meta?.[key] || ''])) : scope;
  const logs = realOperations(existing).map(item => item.day ? item : { ...priorScope, ...item });
  if (sameSession && planId && prevLive.meta.roi2Goal && mainRow.roi2Goal && prevLive.meta.roi2Goal !== mainRow.roi2Goal) {
    logs.unshift({ ...scope, time: timeText.slice(0, 5), type: 'roi',
      text: `大计划 ROI 目标调整：${prevLive.meta.roi2Goal} → ${mainRow.roi2Goal}` });
  }
  const opsLog = logs.filter(sameScope).map(({ time, type, text }) => ({ time, type, text }));
  // 活跃流水保留最近 5000 条，旧流水单独归档，避免每次采集反复重写历史。
  if (logs.length > 5000) save(path.join(DATA_DIR, 'ops-history-' + randomUUID() + '.json'), logs.splice(5000));
  if (!Array.isArray(existing) || JSON.stringify(existing) !== JSON.stringify(logs)) save(LOGS_PATH, logs);

  const mainPlans = rows.map((r) => ({
    id: String(r.id || ''),
    name: r.name || '未命名计划',
    mode: [r.scene === 'overall' ? '乘方' : '全域', r.smartBidTypeName || (r.bid === 'nobid' ? '放量投放' : '控成本投放')].join(' · '),
    scene: r.scene, status: r.status || {}, aweme: r.aweme || null, room: r.room || null,
    ...planFields(r),
    isSelected: Boolean(planId && String(r.id) === String(planId)),
  }));
  const previousTime = Date.parse(lastPoll?.meta?.updatedAt);
  const gap = now.getTime() - previousTime;
  // 超过两个采集周期没有观测，不能确认期间一直在投。
  const previousHeating = new Map(lastPoll?.meta?.day === day && lastPoll.meta.sections?.heating?.status !== 'error' && gap >= 0 && gap <= INTERVAL_SEC * 2000
    ? (lastPoll.plans?.heating || []).filter(heatingRunning).map(p => [p.id, p]) : []);
  const heatingPlans = (heating?.rows || []).map((r) => {
    const metrics = r.metrics || {};
    const cost = metricNumber(metrics.cost);
    const show = metricNumber(metrics.show);
    const click = metricNumber(metrics.click);
    const effectiveViewCount = metricNumber(metrics.effectiveViewCount);
    const effectiveViewCost = metricNumber(metrics.effectiveViewCost);
    const prior = r.id && previousHeating.get(String(r.id));
    const since = Date.parse(prior?.deliverySince);
    const deliverySince = heatingRunning(r)
      ? (since <= previousTime ? prior.deliverySince : now.toISOString()) : null;
    const deliveryMinutes = deliverySince ? Math.floor((now - Date.parse(deliverySince)) / 60000) : null;
    const weak = deliveryMinutes !== null && deliveryMinutes >= 30
      && (show === 0 || (cost !== null && cost < 5));
    return {
      id: String(r.id || ''),
      name: r.name || '未命名加热计划',
      mode: r.mode || {},
      status: r.status || {},
      budgetYuan: r.budgetYuan,
      bidYuan: r.bidYuan,
      anchor: r.anchor || null,
      createTime: r.createTime || '',
      cost,
      show,
      click,
      ctr: metricNumber(metrics.ctr) ?? ratio(click, show, 100),
      effectiveViewCount,
      effectiveViewCost,
      deliverySince,
      deliveryMinutes,
      weak,
      weakReason: weak ? `连续在投 ${deliveryMinutes} 分钟，展示/消耗偏弱，请检查素材与出价` : '',
      metrics: Object.fromEntries(Object.entries(metrics).map(([key, cell]) => [key, metricNumber(cell) === null ? null : cell])),
    };
  });

  return {
    meta: {
      day,
      updatedAt: now.toISOString(),
      expiresAt: new Date(+now + INTERVAL_SEC * 2000).toISOString(),
      materialsComplete: heat.status === 'unsupported' ? null : heat.materialsComplete,
      updatedTime: timeText,
      planId: planId || '',
      // 日报可沿用上次实查的视频，实时计划和指标仍以本轮为准。
      videoPlanId: videos?.complete ? planId : sameDayVideos ? priorVideoPlan : null,
      videoReadAt: videos?.complete ? videos.readAt ?? null : sameDayVideos ? prior.videoReadAt ?? prior.updatedAt : null,
      planName: mainRow.name || '',
      scene: mainRow.scene || '',
      ...planFields(mainRow),
      anchorName: mainRow.aweme?.name || '',
      roomId: String(mainRow.room?.id || ''),
      awemeId: mainRow.aweme?.id ? String(mainRow.aweme.id) : '',
      deliveryStatus: mainRow.status?.delivery || '未知',
      roomStatus: mainRow.room?.statusName || 'Unknown',
      benchmarks: [
        { date: '12-02', ratio: 46.6 },
        { date: '12-03', ratio: 39.8 },
        { date: '12-07', ratio: 25.5 },
        { date: '12-08', ratio: 18.4 },
      ],
    },
    plans: { main: mainPlans, heating: heatingPlans },
    overviewRows,
    mainPaceComparison,
    hourlyRatio,
    liveRoomCpm: {
      ...materialFields(lr, totalCost, sameDayPlan ? previousReport.liveRoomCpm : null, videos.readAt),
      overallCost: finiteOrNull(lrOverall.costYuan),
      overallShow: lrOverallShow,
      overallCpm: lrOverallCpm,
      overallCtr: lrOverallCtr,
      heatTasks: [...catStats['放量·画面'].running, ...catStats['放量·画面'].ended].slice(0, 8),
    },
    videoMain: reportMain,
    videoAssist: reportAssist,
    chase: {
      dieTou: catStats['叠投'],
      liveHeat: catStats['放量·画面'],
      unknown: catStats['放量·素材未知'],
      puDi: catStats['铺底'],
      kongBen: catStats['控本'],
      boost: boostRows,
      search: searchRows,
    },
    opsLog: opsLog.slice(0, 20),
    mainCostTimeline: timeline,
  };
}

// 拒绝残缺分页、错计划和错日数据。任务清单完整性与素材明细是否齐全分别判定。
function incompleteScope(answer) {
  const present = value => Array.isArray(value) ? value.length !== 0 : !!value;
  return answer.error || answer.status === 'error' || answer.readToEnd === false || answer.totalExceeded ||
    present(answer.duplicateIds) || present(answer.filterIds) || present(answer.filters?.taskIds) ||
    present(answer.moduleErrors) || answer.statsMissing || answer.statsMapMissing || (answer.notes != null && (!Array.isArray(answer.notes) ||
      answer.notes.some(note => present(note?.moduleErrors) || note?.statsMissing)));
}

function validList(answer, key = 'id') {
  if (answer?.complete !== true || !Array.isArray(answer.rows) || incompleteScope(answer)) return false;
  const ids = answer.rows.map(row => row?.[key] && String(row[key]));
  return ids.every(Boolean) && new Set(ids).size === ids.length &&
    (answer.total == null || answer.total === ids.length) && answer.returned === ids.length;
}

function validatePlans(uni) {
  const expected = new Set(['uni/custom', 'uni/nobid', 'overall/custom', 'overall/nobid']);
  if (uni?.complete !== true || incompleteScope(uni) || !Array.isArray(uni.listings) || !uni.window?.start || uni.window.start !== uni.window.end ||
      !uni.listings.every(l => expected.delete(l.scene + '/' + l.bid) && validList(l) &&
        l.rows.every(r => (!r.scene || r.scene === l.scene) &&
          (r.smartBidType == null || r.smartBidType === (l.bid === 'nobid' ? 7 : 0)))) || expected.size) {
    throw new Error('大计划列表缺失或不完整，保留上次快照');
  }
  const ids = allPlanRows(uni).map(r => String(r.id));
  if (new Set(ids).size !== ids.length) throw new Error('四视图返回重复计划，保留上次快照');
}

// 乘方默认指标不含展示、看播和成交单，同时读取主计划基础消耗和素材整体指标。
const overallVideoMetrics = [
  'additional_delivery_stat_cost_for_roi2_assist', 'additional_delivery_total_pay_order_count_for_roi2_assist',
  'additional_delivery_total_pay_order_gmv_include_coupon_for_roi2_assist',
  'basic_stat_cost_for_roi2_v2', 'stat_cost_for_roi2', 'live_show_count_for_roi2_v2', 'live_watch_count_for_roi2_v2',
  'total_pay_order_count_for_roi2', 'total_order_settle_amount_for_roi2_1h', 'total_order_settle_count_for_roi2_1h',
  'total_refund_order_gmv_for_roi2_1h_rate', 'total_pay_order_gmv_include_coupon_for_roi2', 'live_cvr_rate_for_roi2_v2',
  'total_prepay_and_pay_order_roi2', 'total_prepay_and_pay_settle_roi2_1h',
].join(',');

async function readSection(env, args, day, plan) {
  const planId = plan && String(plan.id);
  const data = await runDy([...args, '--date', day], env);
  const video = args[0] === 'plan-live-videos';
  if (plan && data.plan && (
      (data.plan.id != null && String(data.plan.id) !== planId) ||
      (data.plan.awemeId != null && plan.aweme?.id != null && String(data.plan.awemeId) !== String(plan.aweme.id)) ||
      (data.plan.adlabScene != null && data.plan.adlabScene !== (plan.scene === 'overall' ? 1 : 0)) ||
      (data.plan.smartBidType != null && data.plan.smartBidType !== (plan.bid === 'nobid' ? 7 : 0)))) {
    throw new Error(`${args[0]} 计划达人、场景或出价与列表不一致`);
  }
  if (!validList(data, video ? 'materialId' : 'id') || (planId && data.planId !== planId) ||
      (video ? !data.all_status || data.window?.startDate !== day || data.window?.endDate !== day : (data.day ?? data.date) !== day)) {
    throw new Error(`${args[0]} 范围不符或分页不完整，保留上次快照`);
  }
  return data;
}

// 复盘只读平台原值，不使用展示层的补零、估算、旧视频行或操作示例。只保留在本地采集文件。
function recapInputs(raw, planId, account) {
  const pick = (row, fields) => Object.fromEntries(fields.map(k => [k, row[k]]));
  const plan = allPlanRows(raw.uni).find(r => String(r.id) === String(planId));
  if (!plan) return null;
  const output = {
    hourly: raw.hourly,
    main: { ...account, 主计划: pick(plan, ['id', 'name', 'scene', 'bid', 'smartBidType', 'aweme', 'room', 'stats', 'status', 'roi2Goal', 'budgetYuan', 'dailyDeliveryHours', 'dailyDeliverySeconds']),
      readAt: raw.uni.readAt, window: raw.uni.window, complete: raw.uni.complete === true },
  };
  for (const [kind, data] of Object.entries({ tasks: raw.heat, boost: raw.boost, search: raw.search,
    videos: raw.videos, heating: raw.heating })) {
    const rows = (data.rows || []).map(row => {
      const fields = kind === 'videos' ? ['materialId', 'videoId', 'title', 'productId', 'status', 'videoType', 'overall', 'basic', 'assist', 'uploadTime', 'createTime']
        : ['id', 'name', 'status', 'mode', 'goal', 'materials', 'materialsComplete', 'createTimeText', 'createTime',
          'startTime', 'endTime', 'startTimeText', 'endTimeText', 'durationHours', 'durationSeconds',
          'budgetYuan', 'bidYuan', 'ecpRoi2Goal', 'roi2Goal', 'anchor'];
      const metrics = Object.fromEntries(Object.entries(row.metrics || {}).filter(([key]) =>
        /^(stat_cost|total_pay_order_count|total_pay_order_gmv_include_coupon|total_order_settle_amount|total_order_settle_count|total_prepay_and_pay_(order|settle)_roi2|show_cnt|click_cnt|live_(show|click|watch)_count|cpm|ctr)|^(cost|show|effectiveViewCount)$/.test(key))
        .map(([key, value]) => [key, metricNumber(value)]));
      return { ...pick(row, fields), metrics };
    });
    output[kind] = { ...pick(data, ['readAt', 'complete', 'day', 'date', 'planId', 'window', 'filters', 'all_status',
        'materialsComplete', 'missingMaterialIds', 'filterIds', 'moduleErrors', 'notes', 'statsMapMissing',
        'readToEnd', 'duplicateIds', 'totalExceeded', 'total', 'returned']),
      rows, liveRoom: data.liveRoom && { overall: data.liveRoom.overall } };
  }
  return output;
}

const SECTION_NAMES = { videos: '素材', hourly: '素材分时', heat: '追投', boost: '一键起量', search: '搜索', heating: '直播加热' };

function sectionArgs(plan, withHeating) {
  const args = {};
  if (withHeating) args.heating = ['heating-list', '--status', 'all-including-deleted', '--page-size', '100'];
  if (plan) {
    const id = String(plan.id);
    args.videos = ['plan-live-videos', '--id', id, '--status', 'ok,disabled,deleted', '--video-type', 'all',
      '--page-size', '100', ...(plan.scene === 'overall' ? ['--hourly', '--metrics', overallVideoMetrics] : [])];
    // 乘方放量详情没有调控入口，不能把未提供的模块当成零消耗。
    if (plan.scene !== 'overall' || plan.bid !== 'nobid') {
      args.heat = ['heat-tasks', '--id', id, '--status', 'all-including-deleted'];
      args.search = ['search-boost-tasks', '--id', id, '--status', 'all-including-deleted'];
      args.boost = ['boost-tasks', '--id', id, '--max-pages', '50'];
    }
  }
  return args;
}

// 小时报表是小时内消耗，和看板轮询得到的日累计量分开存储。
function hourlySection(videos, day, fromDir) {
  const source = videos.hourly;
  if (videos.scopeConflict || source?.status === 'unsupported' || (!source && fromDir)) return { status: 'unsupported' };
  const failure = { status: 'error', complete: false, rows: [] };
  if (source?.complete !== true || !Array.isArray(source.rows) ||
      source.status !== (source.rows.length ? 'ok' : 'empty')) return failure;
  const materials = new Set((videos.rows || []).map(v => v.materialId));
  const seen = new Set();
  for (const row of source.rows) {
    const key = row?.materialId + '/' + row?.hour;
    if (!materials.has(row?.materialId) || seen.has(key) || typeof row.hour !== 'string' ||
        !row.hour.startsWith(day + ' ') || !/^([01]\d|2[0-3]):00$/.test(row.hour.slice(11)) ||
        (row.costYuan !== null && !Number.isFinite(row.costYuan))) return failure;
    seen.add(key);
  }
  return { status: source.status, complete: true, rows: source.rows, readAt: videos.readAt };
}

async function planInputs({ uni, plan, sharedHeating, fromDir, env }) {
  const args = sectionArgs(plan, !sharedHeating);
  const keys = Object.keys(args);
  const day = uni.window?.start;
  const raw = { uni, heating: sharedHeating };
  const reads = await Promise.allSettled(keys.map(async key => {
    if (!fromDir) return readSection(env, args[key], day, key === 'heating' ? null : plan);
    const dir = key !== 'heating' && plan && fs.existsSync(path.join(fromDir, 'plans'))
      ? path.join(fromDir, 'plans', String(plan.id)) : fromDir;
    const answer = readJsonFile(path.join(dir, key + '.json')) || {};
    // 历史夹具可以没有完整性字段，不能接受标明缺页、重复或错计划的结果。
    if (incompleteScope(answer) || (answer.planId && String(answer.planId) !== String(plan?.id)) ||
        (key !== 'videos' && answer.complete === false) ||
        (answer.total != null && answer.total !== answer.rows?.length) ||
        (answer.returned != null && answer.returned !== answer.rows?.length)) throw new Error(key + ' 范围不符或列表不完整');
    return answer;
  }));
  const fatal = reads.find(r => r.status === 'rejected' && (fromDir || STOP_CODES.has(r.reason.code)));
  if (fatal) throw fatal.reason;
  for (const [i, result] of reads.entries()) {
    const key = keys[i];
    if (result.status === 'fulfilled') raw[key] = result.value;
    else {
      warn(`${plan?.id || ''} ${SECTION_NAMES[key]}读取失败，沿用同范围上次实查数据`);
      raw[key] = { status: 'error', complete: false };
    }
  }
  for (const key of Object.keys(SECTION_NAMES)) raw[key] ??= { status: plan ? 'unsupported' : 'skipped' };

  // 当前乘方短视频数据集只按达人、场景和出价过滤，画面另有计划 ID 过滤。
  // 同口径出现多个计划时，仅保留能确认归属的画面，防止将同一批视频重复归集。
  if (plan?.scene === 'overall' && raw.videos.complete && plan.aweme?.id &&
      allPlanRows(uni).some(r => r.id !== plan.id && r.scene === plan.scene && r.bid === plan.bid &&
        r.aweme?.id === plan.aweme.id)) {
    const { planId, liveRoom, window } = raw.videos;
    raw.videos = { status: 'error', scopeConflict: true, complete: false, planId, liveRoom, window };
  }
  if (plan?.scene === 'overall') raw.hourly = hourlySection(raw.videos, day, fromDir);
  // 定向补查仍未返回素材的任务必须保留原始挂载证据，展示和复盘按同一标记隔离。
  const missing = new Set((raw.heat.missingMaterialIds || []).map(String));
  for (const row of raw.heat.rows || []) row.materialsComplete = !missing.has(String(row.id)) && currentMaterials(row).length > 0;
  raw.heat.materialsComplete = !raw.heat.status && raw.heat.materialsComplete !== false && !missing.size &&
    (raw.heat.rows || []).every(row => row.materialsComplete);
  return raw;
}

function sectionStates(raw, previous, lastPoll) {
  return Object.fromEntries(Object.keys(SECTION_NAMES).map(key => {
    const data = raw[key];
    if (data.scopeConflict) return [key, { status: 'error', readAt: null,
      message: '同一达人有多条同模式计划，平台无法按计划拆分短视频，仅展示可以归属的画面' }];
    const last = key === 'heating' ? lastPoll : previous;
    const status = ['unsupported', 'skipped', 'error'].includes(data.status) ? data.status :
      (data.rows?.length ? 'ok' : 'empty');
    const readAt = status === 'error'
      ? last?.meta.sections?.[key]?.readAt ?? (key === 'videos' ? last?.meta.videoReadAt : null)
      : data.readAt;
    const message = status === 'error'
      ? SECTION_NAMES[key] + (readAt ? '查询异常，显示上次完整数据' : '查询异常，暂无可用数据')
      : status === 'unsupported' ? '平台未提供' : '';
    return [key, { status, readAt: readAt ?? null, message }];
  }));
}

// 只沿用同日同达人同计划的成功读数及其时间。直播加热属于账户，与主计划切换无关。
function restoreSections(snapshot, previous, lastPoll, recap, previousRecap) {
  const { sections } = snapshot.meta;
  const unavailable = key => ['error', 'unsupported', 'skipped'].includes(sections[key].status);
  const fallback = key => sections[key].status === 'error' && sections[key].readAt ? previous : null;
  const restoreOverview = (key, indices) => {
    for (const index of indices) {
      const row = snapshot.overviewRows[index];
      const prior = fallback(key)?.overviewRows?.[index];
      snapshot.overviewRows[index] = prior || Object.fromEntries(Object.entries(row).map(([k, v]) =>
        [k, typeof v === 'number' ? null : v]));
    }
  };
  if (unavailable('heat')) {
    restoreOverview('heat', [4, 5, 6]);
    for (const key of ['dieTou', 'liveHeat', 'unknown', 'puDi', 'kongBen']) {
      snapshot.chase[key] = fallback('heat')?.chase?.[key] ||
        { cost: null, ord: null, gmv: null, netGmv: null, running: [], ended: [] };
    }
    snapshot.liveRoomCpm.heatTasks = fallback('heat')?.liveRoomCpm?.heatTasks || [];
  }
  if (unavailable('boost')) restoreOverview('boost', [7]);
  for (const key of ['boost', 'search']) {
    if (unavailable(key)) snapshot.chase[key] = fallback(key)?.chase?.[key] || [];
  }
  if (sections.videos.status === 'error') {
    restoreOverview('videos', snapshot.liveRoomCpm.overallCost === null ? [2, 3] : [3]);
    const prior = fallback('videos');
    if (prior) {
      snapshot.videoMain = prior.videoMain;
      snapshot.videoAssist = prior.videoAssist;
      snapshot.liveRoomCpm = { ...prior.liveRoomCpm, heatTasks: snapshot.liveRoomCpm.heatTasks };
    }
  }
  if (sections.heating.status === 'error') snapshot.plans.heating = lastPoll?.plans?.heating || [];
  if (!recap) return;
  recap.sections = sections;
  for (const [key, { status }] of Object.entries(sections)) {
    const kind = key === 'heat' ? 'tasks' : key;
    const last = key === 'heating' ? lastPoll?.recap : previousRecap;
    if (status === 'error' && sections[key].readAt && last?.[kind]) recap[kind] = last[kind];
    if (unavailable(key)) recap[kind].status = status;
  }
  if (snapshot.meta.scene === 'overall') {
    const byId = new Map();
    for (const { materialId, hour, costYuan } of recap.hourly.rows || []) {
      if (!byId.has(materialId)) byId.set(materialId, []);
      byId.get(materialId).push({ time: hour.slice(11), cost: costYuan });
    }
    for (const row of snapshot.videoMain) row.hourly = (byId.get(row.materialId) || []).sort((a, b) => a.time.localeCompare(b.time));
  }
}

// Windows 已有内网看板经 Tailscale 加密传送。必须同时核对在线对端和本机网卡，不能只认地址段。
async function tunnelSource(host) {
  if (process.platform !== 'win32' || !isIPv4(host)) return null;
  const exe = path.join(process.env.ProgramFiles || 'C:/Program Files', 'Tailscale', 'tailscale.exe');
  const { stdout } = await promisify(execFile)(exe, ['status', '--json'], { timeout: 4000, windowsHide: true });
  const state = JSON.parse(stdout.replace(/^\uFEFF/, ''));
  if (state.BackendState !== 'Running' || state.Self?.Online !== true ||
      !Object.values(state.Peer || {}).some(peer => peer?.Online === true &&
        Array.isArray(peer.TailscaleIPs) && peer.TailscaleIPs.includes(host))) return null;
  const addresses = Object.entries(networkInterfaces()).filter(([name]) => /^Tailscale\b/i.test(name))
    .flatMap(([, entries]) => entries.map(e => e.address));
  return Array.isArray(state.Self.TailscaleIPs) &&
    state.Self.TailscaleIPs.find(ip => isIPv4(ip) && addresses.includes(ip));
}

async function sendSnapshot(url, snap) {
  if (url.username || url.password || !['http:', 'https:'].includes(url.protocol)) return null;
  if (url.protocol === 'http:' && url.hostname === 'localhost') url.hostname = '127.0.0.1';
  const secure = url.protocol === 'https:' || ['127.0.0.1', '[::1]'].includes(url.hostname);
  const source = secure ? null : await tunnelSource(url.hostname);
  if (!secure && !source) return null;
  const body = gzipSync(JSON.stringify(snap));
  const options = {
    method: 'POST', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', Authorization: `Bearer ${INGEST_TOKEN}` },
  };
  if (source) {
    // 使用字面 IP、指定隧道源地址、每轮新建连接，绝不跟随重定向。
    return new Promise((resolve, reject) => {
      const req = request(url, { ...options, localAddress: source, agent: false }, res => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', reject);
      req.end(body);
    });
  }
  const res = await fetch(url, { ...options, body, redirect: 'error' });
  await res.body?.cancel();
  return res.status;
}

async function publish(snap) {
  if (!snap.meta.complete || !REMOTE_INGEST_URL || !INGEST_TOKEN) return;
  try {
    const status = await sendSnapshot(new URL(REMOTE_INGEST_URL), snap);
    if (!status) warn('已拒绝未加密的远程推送，请核对 HTTPS 或 Tailscale 链路');
    else if (status < 200 || status >= 300) warn(`远程推送失败，HTTP ${status}`);
    else console.log('[远程推送成功]');
  } catch {
    warn('远程推送异常，请检查目标地址和传输链路');
  }
}

function save(file, data) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(data), { flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

async function collect(fromDir) {
  const workspaceAccount = !fromDir && WORKSPACE ? readJsonFile(path.join(WORKSPACE, 'limits.json'))?.account : null;
  const env = fromDir ? null : dyEnvironment(workspaceAccount);
  const uni = fromDir ? readJsonFile(path.join(fromDir, 'uni.json')) || {} : await runDy(PLAN_LIST_ARGS, env);
  if (!fromDir || uni.complete === true) validatePlans(uni);
  const rows = allPlanRows(uni);
  const id = resolvePlanId(rows);
  const selected = rows.find(r => String(r.id) === id);
  // 生产读取只认本轮 CLI 强校验过的身份。回放不从环境变量冒领归属，身份只写本机复盘。
  const account = fromDir ? { aavid: uni.aavid, shopId: uni.shopId }
    : { aavid: env.DY_EXPECT_AAVID, shopId: env.DY_EXPECT_SHOP_ID };
  const previousPoll = readJsonFile(LIVE_PATH);
  const previousAccount = previousPoll?.recap?.main ?? previousPoll?.recapAccount;
  const sameAccount = ['aavid', 'shopId'].every(key => typeof account[key] === 'string' &&
    account[key].trim() !== '' && previousAccount?.[key] === account[key]);
  const lastPoll = sameAccount ? previousPoll : null;
  const day = uni.window?.start;
  const prior = lastPoll?.meta.day === day ? lastPoll : null;
  const plans = [selected];
  // 已停止但今天有消耗的计划继续跟踪归因。放量与同达人控本即使双停也要能检查配置和素材。
  if (!fromDir || fs.existsSync(path.join(fromDir, 'plans'))) {
    for (const r of rows) {
      if (r === selected) continue;
      if (isDeliveryOk(r) || r.stats?.overall?.costYuan > 0 || r.scene === 'overall') plans.push(r);
    }
  }

  // 显式切换账户查询时不能把原工作区的短号挂到另一家店铺。
  const numbers = workspaceAccount && account.aavid && account.shopId &&
      account.aavid === workspaceAccount.expect_aavid && account.shopId === workspaceAccount.expect_shop_id
    ? taskNumbers(file => readJsonFile(path.join(WORKSPACE, file)), new Date(uni.readAt || Date.now()))
    : new Map();
  const planSnapshots = {};
  const recaps = {};
  let current, sharedHeating;
  // 单个计划内并发读取，各计划共用一次账户级加热列表，避免给浏览器叠加多组并发请求。
  for (const plan of plans) {
    const planId = plan ? String(plan.id) : null;
    const raw = await planInputs({ uni, plan, sharedHeating, fromDir, env });
    sharedHeating = raw.heating;
    const candidate = prior?.planSnapshots?.[planId] || (prior?.meta.planId === planId ? prior : null);
    const history = plan && candidate && candidate.meta.awemeId === String(plan.aweme?.id || '') &&
      candidate.meta.scene === plan.scene && (!candidate.meta.bid || candidate.meta.bid === plan.bid) ? candidate : null;
    const previous = history?.meta.roomId === String(plan?.room?.id || '') ? history : null;
    const previousRecap = previous && (prior.recaps?.[planId] || (prior.meta.planId === planId ? prior.recap : null));
    const snap = buildSnapshot({ ...raw, planId, numbers }, history, lastPoll);
    snap.meta.sections = sectionStates(raw, previous, prior);
    snap.meta.complete = !fromDir || Object.values(raw).every(r => r.status === 'unsupported' ||
      (r.complete === true && Number.isFinite(Date.parse(r.readAt))));
    const recap = recapInputs(raw, planId, account);
    restoreSections(snap, previous, prior, recap, previousRecap);
    if (plan) {
      const { plans: shared, ...detail } = snap;
      planSnapshots[planId] = detail;
      recaps[planId] = recap;
    }
    if (!current) current = snap;
  }
  if (lastPoll?.meta.complete && ((fromDir && !current.meta.complete) ||
      Date.parse(current.meta.updatedAt) < Date.parse(lastPoll.meta.updatedAt))) {
    throw new Error('数据不全或早于当前读数，保留上次完整快照');
  }
  const snap = { ...current, planSnapshots, daySummaries: summarizeDay(current, prior) };
  // 停播无主计划时也保留本机账号证据，连续空轮不能依赖两个缺失的账号相等。
  save(LIVE_PATH, { ...snap, recap: recaps[id] || null, recaps, recapAccount: recaps[id] ? undefined : account });
  if (canArchive(snap)) save(path.join(DAILY_DIR, snap.meta.day + '.json'), snap);
  console.log(`[${snap.meta.updatedTime}] 快照已更新: ${snap.meta.day} | 整体 ${snap.meta.cost} | 计划明细 ${Object.keys(planSnapshots).length} 条`);
  if (!fromDir) await publish(snap);
}

// 只重试本进程上轮未能移除的标记。不能凭 PID 相同就回收仍在使用的锁。
let pendingUnlock = null;

// 单文件原子替换已防半写，同目录的两个采集进程还需要避免相互覆盖流水和快照。
function lockCollector() {
  const dir = path.join(DATA_DIR, '.collector.lock');
  const busy = new Error('已有采集进程占用数据目录，本轮不写入');
  try {
    const owners = fs.readdirSync(dir);
    if (!owners.length) {
      // 兼容旧版在创建目录和写进程号之间退出留下的空锁。
      if (Date.now() - fs.statSync(dir).mtimeMs < 60000) throw busy;
    } else {
      const [owner] = owners;
      if (owners.length !== 1 || !/^[1-9]\d*$/.test(owner)) throw busy;
      const file = path.join(dir, owner);
      if (file !== pendingUnlock) {
        try {
          process.kill(Number(owner), 0);
          throw busy;
        } catch (error) {
          if (error.code !== 'ESRCH') throw busy;
        }
      }
      fs.unlinkSync(file);
    }
    // 只删空目录。并行回收者若已发布新锁，不能继续清理它。
    fs.rmdirSync(dir);
  } catch (err) {
    if (err.code === 'ENOTEMPTY' || err.code === 'EEXIST') throw busy;
    if (err.code !== 'ENOENT') throw err;
    if (fs.existsSync(dir)) throw busy;
  }
  const staging = fs.mkdtempSync(dir + '.');
  const pid = String(process.pid);
  try {
    fs.writeFileSync(path.join(staging, pid), '', { flag: 'wx' });
    fs.renameSync(staging, dir);
  } catch (err) {
    fs.rmSync(staging, { recursive: true, force: true });
    if (fs.existsSync(dir)) throw busy;
    throw err;
  }
  pendingUnlock = null;
  return () => {
    // 只移除自己的进程号，避免 Windows 整目录重命名失败或误移走新持有者。
    pendingUnlock = path.join(dir, pid);
    fs.unlinkSync(pendingUnlock);
    pendingUnlock = null;
    fs.rmdirSync(dir);
  };
}

async function runOnce(fromDir) {
  const release = lockCollector();
  try {
    await collect(fromDir);
  } catch (err) {
    // 主查询失败只更新告警。告警落盘或清理出错均不得覆盖登录、风控和账号退出码。
    if (!fromDir) {
      try {
        const previous = readJsonFile(LIVE_PATH);
        if (previous?.meta.complete) {
          previous.meta.error = '采集失败，显示上次完整数据';
          previous.meta.failedAt = new Date().toISOString();
          save(LIVE_PATH, previous);
          const { recap, recaps, recapAccount, ...snap } = previous;
          await publish(snap);
        }
      } catch (noticeError) {
        warn(`采集告警更新失败：${noticeError.code || noticeError.message}`);
      }
    }
    throw err;
  } finally {
    try {
      release();
    } catch (err) {
      warn(`释放采集锁失败：${err.code || err.message}`);
    }
  }
}

const args = process.argv.slice(2);
const fromIdx = args.indexOf('--from-dir');
const fromDir = fromIdx >= 0 ? args[fromIdx + 1] : null;
const once = args.includes('--once') || !!fromDir;

if (once) {
  runOnce(fromDir).catch((e) => {
    console.error('[采集失败]', e);
    process.exit(typeof e.code === 'number' ? e.code : 1);
  });
} else {
  console.log(`千川只读采集器已启动（间隔 ${INTERVAL_SEC}s，CDP=${CDP_ENDPOINT}）`);
  const loop = async () => {
    try {
      await runOnce(null);
    } catch (e) {
      console.error(`[${new Date().toLocaleTimeString()}] 采集异常:`, e.message || e);
      if (STOP_CODES.has(e.code)) {
        console.error(`检测到退出码 ${e.code}（登录、风控或账号异常），采集器自动停止，请检查浏览器状态。`);
        process.exit(e.code);
      }
    }
    setTimeout(loop, INTERVAL_SEC * 1000);
  };
  loop();
}

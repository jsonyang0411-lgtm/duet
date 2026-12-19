#!/usr/bin/env node
/**
 * 千川只读并发采集与归档脚本（Mac / Windows 通用）
 * - 并发调用 Douyin-engineering 只读命令
 * - 自动计算三张表、前后 15 分钟大计划消耗环比预警、操作流水 diff、下播短视频主计划/追投拆解报表
 * - 支持 --from-dir <dir> 从已有 JSON 目录直接生成快照（用于离线初始化或回放）
 * - 支持 --once 单次运行，或默认按间隔（默认 90 秒）循环采集
 */

import { taskNumbers } from './task-numbers.mjs';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergePreviousVideoRows, mergeVideoAnswers } from './video-utils.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = process.env.DASHBOARD_DATA_DIR ? path.resolve(process.env.DASHBOARD_DATA_DIR) : path.join(__dirname, 'data');
const DAILY_DIR = path.join(DATA_DIR, 'daily');
const LIVE_PATH = path.join(DATA_DIR, 'live.json');
const LOGS_PATH = path.join(DATA_DIR, 'ops-log.json');

fs.mkdirSync(DAILY_DIR, { recursive: true });

// 2026-12-13: no more hard-coded fallback plan id. An unset QC_PLAN_ID means "pick the
// single delivery-ok plan from uni-live-campaigns"; when none is live the sub-queries are
// skipped and the round still writes live.json.
const PLAN_ID_ENV = process.env.QC_PLAN_ID || '';
const DY_DIR = process.env.DY_ENGINEERING_DIR || path.resolve(process.env.HOME || process.env.USERPROFILE || '', 'Douyin-engineering');
const CDP_ENDPOINT = process.env.DY_CDP_ENDPOINT || 'http://127.0.0.1:9333';
const INTERVAL_SEC = Number(process.env.QC_POLL_SECONDS || 90);
const REMOTE_INGEST_URL = process.env.REMOTE_INGEST_URL || '';
const INGEST_TOKEN = process.env.INGEST_TOKEN || '';

// Commands whose failure must not block the round: each degrades to {} and logs a warning.
const OPTIONAL_COMMANDS = new Set(['heat-tasks', 'plan-live-videos', 'search-boost-tasks', 'boost-tasks']);

function warn(msg) {
  console.error(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] [告警] ${msg}`);
}

/** Is this uni-live-campaigns row the one currently delivering? Mirrors LiveOps' `delivery-ok`. */
function isDeliveryOk(row) {
  const s = row?.status;
  if (!s) return false;
  if (typeof s === 'string') return s === 'delivery-ok' || s === 'DeliveryOk';
  return s.deliveryTypeName === 'DeliveryOk' || s.deliveryTypeName === 'delivery-ok';
}

/** Every row of every listing of a uni-live-campaigns answer, flattened; each row carries its listing's scene (uni 全域 / overall 乘方). */
function allPlanRows(uni) {
  const rows = [];
  for (const listing of uni?.listings || []) {
    for (const row of listing?.rows || []) rows.push({ ...row, scene: listing.scene || 'uni' });
  }
  return rows;
}

// 2026-12-16: 计划升级为千川乘方后只出现在乘方表里，两张表都读（与 LiveOps 的 PLAN_LIST_ARGS 一致）。
const PLAN_LIST_ARGS = ['uni-live-campaigns', '--scene', 'all', '--bid', 'all'];

/**
 * The plan id to collect. An explicit QC_PLAN_ID always wins. Otherwise the single
 * delivery-ok plan is used; after a stop, the plan with today's highest spend keeps the
 * daily video report complete; no live and no spend → null (sub-queries are skipped).
 */
function resolvePlanId(uni) {
  if (PLAN_ID_ENV) return PLAN_ID_ENV;
  const live = allPlanRows(uni).filter(isDeliveryOk);
  if (live.length === 0) {
    // 下播/暂停后仍按今天有消耗的大计划补齐短视频日报，不能用空子查询覆盖当天数据。
    const spent = allPlanRows(uni)
      .filter((row) => Number(row.stats?.overall?.costYuan || 0) > 0)
      .sort((a, b) => Number(b.stats?.overall?.costYuan || 0) - Number(a.stats?.overall?.costYuan || 0));
    if (spent.length > 0) {
      warn('当前没有在投大计划，按今日消耗选择大计划继续补齐短视频日报。');
      return String(spent[0].id);
    }
    return null;
  }
  if (live.length > 1) {
    warn(`在投大计划有 ${live.length} 个，取第一个；建议设置 QC_PLAN_ID 明确指定。`);
  }
  return String(live[0].id);
}


function parseJsonLoose(text) {
  const idx = text.indexOf('{');
  if (idx < 0) return {};
  return JSON.parse(text.slice(idx));
}

function runDy(args, { timeout = 30000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      ['bin/dy.mjs', 'qianchuan', ...args],
      {
        cwd: DY_DIR,
        env: { ...process.env, DY_CDP_ENDPOINT: CDP_ENDPOINT },
        maxBuffer: 25 * 1024 * 1024,
        timeout,
      },
      (err, stdout, stderr) => {
        if (err) {
          const code = err.code ?? 1;
          return reject({ code, message: stderr || err.message });
        }
        try {
          resolve({ ...parseJsonLoose(stdout), readAt: new Date().toISOString() });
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
    return parseJsonLoose(fs.readFileSync(p, 'utf-8'));
  } catch {
    return null;
  }
}

function r2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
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
  const raw = cell && typeof cell === 'object' ? cell.value : cell;
  if (raw === null || raw === undefined || raw === '' || raw === '-') return null;
  const value = Number(String(raw).replace(/[¥,%\s]/g, ''));
  return Number.isFinite(value) ? value : null;
}

function metricPercent(cell) {
  const text = cell && typeof cell === 'object' ? cell.valueStr : null;
  if (typeof text === 'string' && text.includes('%')) {
    const value = Number(text.replace(/[%,\s]/g, ''));
    return Number.isFinite(value) ? value : null;
  }
  const value = metricNumber(cell);
  return value === null ? null : r2(value * 100);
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

function classifyHeat(row) {
  if (row.mode?.name === '控成本追投') return '控本';
  if ((row.name || '').includes('铺底')) return '铺底';
  if ((row.name || '').includes('放量-画面')) return '放量·画面';
  return '叠投';
}

// 乘方分项没有直接的基础成交字段。只展示与计划整体和主计划两套合计都相符的差额。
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

function buildSnapshot({ uni, heat, videos, search, boost, heating, planId, numbers }, prevLive) {
  const now = new Date();
  const day = uni?.window?.start || now.toISOString().slice(0, 10);
  const timeText = now.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });

  // The main plan row must be the one the sub-queries were run against (planId), not
  // blindly the first row of the first listing: with several plans in the account the
  // first row can be a paused one while another plan is the live one (seen 2026-12-14).
  const rows = allPlanRows(uni);
  const mainRow = (planId && rows.find((r) => String(r.id) === String(planId)))
    || rows[0]
    || {};
  const overall = mainRow.stats?.overall || {};
  const basic = mainRow.stats?.basic || {};
  // 乘方素材明细使用整体口径，主计划分项单独对账。
  const isOverallScene = mainRow.scene === 'overall';
  const totalCost = r2(overall.costYuan);
  const basicCost = r2(basic.costYuan);

  // 直播间画面
  const lr = videos?.liveRoom || {};
  const lrOverall = lr.overall || {};
  const lrAssist = lr.assist || {};
  const lrBasicCost = isOverallScene ? (lr.basic?.costYuan ?? null) : r2(lr.basic?.costYuan ?? (lrOverall.costYuan - lrAssist.costYuan));
  const lrBasicOrd = (lrOverall.payOrderCount || 0) - (lrAssist.payOrderCount || 0);
  const lrBasicGmv = r2((lrOverall.payOrderGmvYuan || 0) - (lrAssist.payOrderGmvYuan || 0));
  const lrBasicNet = r2((lrOverall.netOrderAmountYuan || 0) - (lrAssist.netOrderAmountYuan || 0));
  const lrOverallShow = lrOverall.liveShowCount || 0;
  const lrOverallWatch = lrOverall.liveWatchCount || 0;
  const lrOverallCpm = lrOverallShow > 0 ? r2((lrOverall.costYuan || 0) / lrOverallShow * 1000) : 0;
  const lrOverallCtr = lrOverallShow > 0 ? r2(lrOverallWatch / lrOverallShow * 100) : 0;

  // 追投任务解析与按素材聚合（用于拆解短视频主计划 vs 追投）
  const heatRows = (heat?.rows || []).filter((r) => {
    const cost = r.metrics?.stat_cost_for_roi2_assist?.value || 0;
    return r.status?.group === 'running' || cost > 0 || (r.createTimeText || '').startsWith(day);
  });

  const chaseTitle = chaseTitleLookup(videos?.rows || []);
  const assistByMaterial = new Map();
  const catStats = {
    '叠投': { cost: 0, ord: 0, gmv: 0, netGmv: 0, running: [], ended: [] },
    '放量·画面': { cost: 0, ord: 0, gmv: 0, netGmv: 0, running: [], ended: [] },
    '铺底': { cost: 0, ord: 0, gmv: 0, netGmv: 0, running: [], ended: [] },
    '控本': { cost: 0, ord: 0, gmv: 0, netGmv: 0, running: [], ended: [] },
  };

  for (const r of heatRows) {
    const m = r.metrics || {};
    const cost = r2(m.stat_cost_for_roi2_assist?.value);
    const show = m.show_cnt_for_roi2_assist?.value || 0;
    const clk = m.click_cnt_for_roi2_assist?.value || 0;
    const ord = m.total_pay_order_count_for_roi2_assist?.value || 0;
    const gmv = r2(m.total_pay_order_gmv_include_coupon_for_roi2_assist?.value);
    const roi = r2(m.total_prepay_and_pay_order_roi2_assist?.value);
    const nroi = r2(m.total_prepay_and_pay_settle_roi2_1h_assist?.value);
    const ctr = show > 0 ? r2((clk / show) * 100) : 0;
    const cpm = show > 0 ? r2((cost / show) * 1000) : 0;
    const cat = classifyHeat(r);
    const isRunning = r.status?.group === 'running';

    // 规则预警标记
    let flag = '';
    let flagLevel = 'none';
    if (isRunning && cost >= 10 && ctr < 2) {
      flag = '点击率低 · 建议关';
      flagLevel = 'danger';
    } else if (isRunning && (cat === '叠投' || cat === '放量·画面') && ord === 0 && cost >= 28) {
      flag = '到 30 线 0 单 · 关掉重建';
      flagLevel = 'danger';
    } else if (isRunning && (cat === '叠投' || cat === '放量·画面') && ord === 0 && cost >= 25) {
      flag = '过 25 线 · 再看一轮';
      flagLevel = 'warn';
    } else if (isRunning && cat === '铺底' && ord === 0 && cost >= 30) {
      flag = '过 30 线 · 建议关';
      flagLevel = 'danger';
    } else if (!isRunning && ord > 0 && (cat === '叠投' || cat === '放量·画面')) {
      flag = `已关回传 ${ord} 单`;
      flagLevel = 'good';
    }

    const mats = (r.materials || []).filter(x => x.kind === 'video' && x.materialId);
    const item = {
      id: r.id,
      shortNo: numbers.get(String(r.id)) ?? null,
      materialIds: mats.map(m => String(m.materialId)),
      createTime: r.createTime,
      netGmv: m.total_order_settle_amount_for_roi2_1h_assist?.estimated ? null
        : metricNumber(m.total_order_settle_amount_for_roi2_1h_assist),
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
    cs.cost = r2(cs.cost + cost);
    cs.ord += ord;
    cs.gmv = r2(cs.gmv + gmv);
    const settled = metricNumber(m.total_order_settle_amount_for_roi2_1h_assist);
    const netRate = metricNumber(m.total_prepay_and_pay_settle_roi2_1h_assist);
    cs.netGmv = cs.netGmv == null || (cost > 0 && settled == null && netRate == null)
      ? null : r2(cs.netGmv + (settled ?? nroi * cost));
    if (isRunning) cs.running.push(item);
    else cs.ended.push(item);

    // 按视频素材 ID 聚合追投展示与点击，用于短视频追投报表
    if (mats.length === 1) {
      const mid = String(mats[0].materialId);
      const cur = assistByMaterial.get(mid) || { show: 0, clk: 0, cost: 0, ord: 0, gmv: 0, netGmv: 0 };
      cur.show += show;
      cur.clk += clk;
      cur.cost = r2(cur.cost + cost);
      cur.ord += ord;
      cur.gmv = r2(cur.gmv + gmv);
      cur.netGmv = r2(cur.netGmv + nroi * cost);
      assistByMaterial.set(mid, cur);
    }
  }

  // 搜索抢首屏
  const searchRows = (search?.rows || []).map((r) => {
    const m = r.metrics || {};
    const cost = r2(m.stat_cost_for_roi2_assist?.value);
    const show = m.show_cnt_for_roi2_assist?.value || 0;
    const clk = m.click_cnt_for_roi2_assist?.value || 0;
    const ord = m.total_pay_order_count_for_roi2_assist?.value || 0;
    const gmv = r2(m.total_pay_order_gmv_include_coupon_for_roi2_assist?.value);
    return {
      id: r.id,
      category: '搜索',
      name: r.name,
      status: r.status?.name || '',
      isRunning: r.status?.group === 'running',
      roiGoal: r.ecpRoi2Goal ?? null,
      budget: Number(r.budgetYuan || 0),
      cost,
      show,
      clk,
      ctr: show > 0 ? r2((clk / show) * 100) : 0,
      ord,
      gmv,
      roi: cost > 0 ? r2(gmv / cost) : 0,
    };
  });

  // 一键起量
  const boostRows = (boost?.rows || [])
    .filter((r) => r.status?.running || (r.createTimeText || '').startsWith(day))
    .map((r) => {
      const m = r.metrics || {};
      const cost = r2(m.stat_cost_for_roi2_assist?.value);
      const show = m.show_cnt_for_roi2_assist?.value || 0;
      const clk = m.click_cnt_for_roi2_assist?.value || 0;
      const ord = m.total_pay_order_count_for_roi2_assist?.value || 0;
      const gmv = r2(m.total_pay_order_gmv_include_coupon_for_roi2_assist?.value);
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
        budget: Number(r.budgetYuan || 0),
        startTime: (r.startTimeText || '').slice(11, 16),
        cost,
        show,
        clk,
        ctr: show > 0 ? r2((clk / show) * 100) : 0,
        ord,
        gmv,
        netGmv,
        netRoi,
        payRoi,
        refundRate,
        roi: cost > 0 ? r2(gmv / cost) : 0,
        flag: highRefund ? '退款率高 · 建议关' : '',
        flagLevel: highRefund ? 'danger' : 'none',
      };
    });
  const boostCost = r2(boostRows.reduce((s, x) => s + x.cost, 0));
  const boostOrd = boostRows.reduce((s, x) => s + x.ord, 0);
  const boostGmv = r2(boostRows.reduce((s, x) => s + x.gmv, 0));
  const boostNetComplete = boostRows.every((x) => Number.isFinite(x.netGmv));
  const boostNetGmv = boostNetComplete ? r2(boostRows.reduce((s, x) => s + x.netGmv, 0)) : null;
  const boostNetRoi = boostNetComplete ? (boostCost > 0 ? r2(boostNetGmv / boostCost) : 0) : null;
  const boostPayRoi = boostCost > 0 ? r2(boostGmv / boostCost) : 0;
  const boostRefundRows = boostRows.filter((x) => x.gmv > 0);
  const boostRefundComplete = boostRefundRows.every((x) => Number.isFinite(x.refundRate));
  const boostRefundRate = boostRefundComplete
    ? (boostGmv > 0 ? r2(boostRefundRows.reduce((s, x) => s + x.gmv * x.refundRate, 0) / boostGmv) : 0)
    : null;

  const videoScope = r => ({
    productId: r.productId ? String(r.productId) : null,
    refundWindow: Object.keys(r.metrics || {}).some(key => key.includes('_1h')) ? '1h' : null,
  });
  // 短视频明细：拆解「主计划」与「追投」
  const videoMain = [];
  const videoAssist = [];
  let vBasicCostSum = 0, vBasicOrdSum = 0, vBasicGmvSum = 0, vBasicNetSum = 0;

  for (const r of isOverallScene ? [] : videos?.rows || []) {
    const m = r.metrics || {};
    const mid = String(r.materialId || '');
    const title = videoTitle(r);
    const bc = r2(m.basic_stat_cost_for_roi2_v2?.value);
    const ac = r2(m.additional_delivery_stat_cost_for_roi2_assist?.value);

    const oOrd = m.total_pay_order_count_for_roi2?.value || 0;
    const aOrd = m.additional_delivery_total_pay_order_count_for_roi2_assist?.value || 0;
    const bOrd = Math.max(0, oOrd - aOrd);

    const oGmv = r2(m.total_pay_order_gmv_include_coupon_for_roi2?.value);
    const aGmv = r2(m.additional_delivery_total_pay_order_gmv_include_coupon_for_roi2_assist?.value);
    const bGmv = r2(Math.max(0, oGmv - aGmv));

    const oNet = r2(m.total_order_settle_amount_for_roi2_1h?.value);
    const aNet = r2(m.additional_delivery_total_order_settle_amount_for_roi2_1h_assist?.value);
    const bNet = r2(Math.max(0, oNet - aNet));

    const oShow = m.live_show_count_for_roi2_v2?.value || 0;
    const oWatch = m.live_watch_count_for_roi2_v2?.value || 0;
    const hAssist = assistByMaterial.get(mid) || { show: 0, clk: 0 };

    // 主计划展示/点击 = 整体 - 追投（若追投未精确匹配则回退整体口径并标记）
    const bShow = Math.max(0, oShow - hAssist.show);
    const bClk = Math.max(0, oWatch - hAssist.clk);
    const mainShowUse = bShow > 0 ? bShow : oShow;
    const mainClkUse = bShow > 0 ? bClk : oWatch;

    // 只要素材仍在计划里就保留；三项消耗均为 0 的新视频/已删除视频也不能漏掉。
    if (bc > 0 || (ac <= 0 && !(hAssist.cost > 0))) {
      vBasicCostSum = r2(vBasicCostSum + bc);
      vBasicOrdSum += bOrd;
      vBasicGmvSum = r2(vBasicGmvSum + bGmv);
      vBasicNetSum = r2(vBasicNetSum + bNet);
      videoMain.push({
        ...videoScope(r), materialId: mid,
        title,
        cost: bc,
        show: mainShowUse,
        clk: mainClkUse,
        cpm: mainShowUse > 0 ? r2((bc / mainShowUse) * 1000) : 0,
        ctr: mainShowUse > 0 ? r2((mainClkUse / mainShowUse) * 100) : 0,
        ord: bOrd,
        cpa: bOrd > 0 ? r2(bc / bOrd) : 0,
        gmv: bGmv,
        netGmv: bNet,
        roi: bc > 0 ? r2(bNet / bc) : 0,
      });
    }

    if (ac > 0 || hAssist.cost > 0) {
      const aCostUse = ac > 0 ? ac : hAssist.cost;
      const aShowUse = hAssist.show > 0 ? hAssist.show : oShow;
      const aClkUse = hAssist.show > 0 ? hAssist.clk : oWatch;
      const aOrdUse = aOrd > 0 ? aOrd : (hAssist.ord || 0);
      const aNetUse = aNet > 0 ? aNet : (hAssist.netGmv || 0);
      videoAssist.push({
        ...videoScope(r), materialId: mid,
        title,
        cost: aCostUse,
        show: aShowUse,
        clk: aClkUse,
        cpm: aShowUse > 0 ? r2((aCostUse / aShowUse) * 1000) : 0,
        ctr: aShowUse > 0 ? r2((aClkUse / aShowUse) * 100) : 0,
        ord: aOrdUse,
        cpa: aOrdUse > 0 ? r2(aCostUse / aOrdUse) : 0,
        gmv: aGmv,
        netGmv: aNetUse,
        roi: aCostUse > 0 ? r2(aNetUse / aCostUse) : 0,
      });
    }
  }

  if (isOverallScene) {
    const rows = videos?.rows || [];
    vBasicCostSum = videos?.complete && rows.every(r => Number.isFinite(r.basic?.costYuan))
      ? r2(rows.reduce((sum, r) => sum + r.basic.costYuan, 0)) : null;
    for (const r of rows) {
      const o = r.overall || {};
      const show = o.liveShowCount ?? null;
      const clk = o.liveWatchCount ?? null;
      const ord = o.payOrderCount ?? null;
      const cost = r2(o.costYuan);
      const netGmv = r2(o.netOrderAmountYuan);

      videoMain.push({
        ...videoScope(r), materialId: String(r.materialId || ''),
        title: videoTitle(r),
        cost,
        assistCost: r.assist?.costYuan ?? null,
        assistOrd: r.assist?.payOrderCount ?? null,
        show,
        clk,
        cpm: show > 0 && o.costYuan != null ? r2(cost * 1000 / show) : null,
        ctr: r.metrics?.live_cvr_rate_for_roi2_v2?.value ?? null,
        ord,
        cpa: ord > 0 && o.costYuan != null ? r2(cost / ord) : null,
        gmv: r2(o.payOrderGmvYuan),
        netGmv,
        roi: cost > 0 ? r2(netGmv / cost) : 0,
      });
    }
  }

  const sameDayVideos = prevLive?.meta?.day === day && prevLive.meta.planId === (planId || mainRow.id)
    && prevLive.meta.scene === (mainRow.scene || '') && prevLive.meta.awemeId === String(mainRow.aweme?.id || '');
  const reportMain = mergePreviousVideoRows(videoMain, sameDayVideos ? prevLive?.videoMain : [], videos?.complete === true);
  const reportAssist = mergePreviousVideoRows(videoAssist, sameDayVideos ? prevLive?.videoAssist : [], videos?.complete === true);
  reportMain.sort((a, b) => b.cost - a.cost);
  reportAssist.sort((a, b) => b.cost - a.cost);

  const isSameDay = prevLive?.meta?.day === day;

  // 大计划前后两个 15 分钟消耗环比（跨天自动清空，避免串天）
  const timeline = isSameDay && Array.isArray(prevLive?.mainCostTimeline) ? [...prevLive.mainCostTimeline] : [];
  const lastPt = timeline[timeline.length - 1];
  if (!lastPt || Math.abs(basicCost - lastPt.basicCost) > 0.01 || now.getTime() - new Date(lastPt.ts).getTime() >= 60 * 1000) {
    timeline.push({ ts: now.toISOString(), time: timeText.slice(0, 5), basicCost, totalCost, ratio: totalCost > 0 ? r2((basicCost / totalCost) * 100) : 0 });
  }

  // 实时计算本 15 分钟 vs 上 15 分钟大计划消耗
  const findNearest = (targetMs) => {
    let best = null;
    let bestDiff = Infinity;
    for (const pt of timeline) {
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
  if (pt15 && pt30 && pt15 !== pt30 && Math.abs(nowMs - new Date(pt30.ts).getTime()) >= 20 * 60 * 1000) {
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
  } else if (isSameDay && prevLive?.mainPaceComparison) {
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
  const hourlyRatio = isSameDay && Array.isArray(prevLive?.hourlyRatio) ? prevLive.hourlyRatio.filter((p) => p.hour !== '当前') : [];
  const curHourLabel = `${String(now.getHours()).padStart(2, '0')}:00`;
  const curRatio = totalCost > 0 ? r2((basicCost / totalCost) * 100) : 0;
  if (now.getMinutes() <= 5 && !hourlyRatio.some((p) => p.hour === curHourLabel)) {
    hourlyRatio.push({ hour: curHourLabel, basicCost, totalCost, ratio: curRatio });
  }
  hourlyRatio.push({ hour: '当前', basicCost, totalCost, ratio: curRatio });

  // 表 1 ROI 总览
  const dieTouCost = r2(catStats['叠投'].cost + catStats['放量·画面'].cost);
  const dieTouOrd = catStats['叠投'].ord + catStats['放量·画面'].ord;
  const dieTouGmv = r2(catStats['叠投'].gmv + catStats['放量·画面'].gmv);

  function categoryNetRoi(...categories) {
    const stats = categories.map(name => catStats[name]);
    if (stats.some(x => x.netGmv == null)) return null;
    const cost = stats.reduce((sum, x) => sum + x.cost, 0);
    return cost > 0 ? r2(stats.reduce((sum, x) => sum + x.netGmv, 0) / cost) : 0;
  }

  const sales = isOverallScene ? splitMainSales(mainRow.stats || {}, videos) : {};
  const splitRoi = (i, cost) => sales.net && cost > 0 ? r2(sales.net[i] / cost) : null;
  const overviewRows = [
    {
      label: '总达成（整体）',
      cost: totalCost,
      share: 100.0,
      ord: overall.payOrderCount || 0,
      gmv: r2(overall.payOrderGmvYuan),
      netRoi: r2(overall.netRoi),
      highlight: 'total',
    },
    {
      label: '主计划达成（大计划自己）',
      cost: basicCost,
      share: totalCost > 0 ? r2((basicCost / totalCost) * 100) : 0,
      ord: basic.payOrderCount || 0,
      gmv: r2(basic.payOrderGmvYuan),
      netRoi: r2(basic.netRoi),
      highlight: 'main',
    },
    {
      label: '主计划·画面',
      cost: lrBasicCost,
      share: lrBasicCost == null ? null : totalCost > 0 ? r2(lrBasicCost / totalCost * 100) : 0,
      ord: isOverallScene ? sales.ord?.[0] ?? null : lrBasicOrd,
      gmv: isOverallScene ? sales.gmv?.[0] ?? null : lrBasicGmv,
      netRoi: isOverallScene ? splitRoi(0, lrBasicCost) : lrBasicCost > 0 ? r2(lrBasicNet / lrBasicCost) : 0,
      highlight: 'sub',
    },
    {
      label: '主计划·素材',
      cost: vBasicCostSum,
      share: vBasicCostSum == null ? null : totalCost > 0 ? r2(vBasicCostSum / totalCost * 100) : 0,
      ord: isOverallScene ? sales.ord?.[1] ?? null : vBasicOrdSum,
      gmv: isOverallScene ? sales.gmv?.[1] ?? null : vBasicGmvSum,
      netRoi: isOverallScene ? splitRoi(1, vBasicCostSum) : vBasicCostSum > 0 ? r2(vBasicNetSum / vBasicCostSum) : 0,
      highlight: 'sub',
    },
    {
      label: '叠投合计（含放量画面）',
      cost: dieTouCost,
      share: totalCost > 0 ? r2((dieTouCost / totalCost) * 100) : 0,
      ord: dieTouOrd,
      gmv: dieTouGmv,
      netRoi: categoryNetRoi('叠投', '放量·画面'),
      highlight: 'assist',
    },
    {
      label: '铺底合计',
      cost: catStats['铺底'].cost,
      share: totalCost > 0 ? r2((catStats['铺底'].cost / totalCost) * 100) : 0,
      ord: catStats['铺底'].ord,
      gmv: catStats['铺底'].gmv,
      netRoi: categoryNetRoi('铺底'),
      highlight: 'assist',
    },
    {
      label: '控本合计',
      cost: catStats['控本'].cost,
      share: totalCost > 0 ? r2((catStats['控本'].cost / totalCost) * 100) : 0,
      ord: catStats['控本'].ord,
      gmv: catStats['控本'].gmv,
      netRoi: categoryNetRoi('控本'),
      highlight: 'assist',
    },
    {
      label: '一键起量合计',
      cost: boostCost,
      share: totalCost > 0 ? r2((boostCost / totalCost) * 100) : 0,
      ord: boostOrd,
      gmv: boostGmv,
      netGmv: boostNetGmv,
      netRoi: boostNetRoi,
      payRoi: boostPayRoi,
      refundRate: boostRefundRate,
      highlight: 'assist',
    },
  ];

  // 操作流水（自动 diff 或保留历史）
  const opsLog = readJsonFile(LOGS_PATH) || [
    { time: '15:37', type: 'create', text: '开播启动：大计划 ROI 21.07、6 条叠投、9 条铺底、3 条控本、搜索 3.6' },
    { time: '16:15', type: 'pause', text: '本波控本花至 157.51 元，暂停等待 16:30 波' },
    { time: '17:04', type: 'roi', text: '大计划 ROI 目标调整：21.07 → 18.96' },
    { time: '17:48', type: 'roi', text: '大计划 ROI 目标调整：18.96 → 18.01；新建 2 条 6h 放量画面' },
    { time: '18:20', type: 'roi', text: '大计划 ROI 目标调整：18.01 → 17.11' },
    { time: '21:31', type: 'end', text: '下播收尾：全部追投结束、搜索抢首屏已暂停' },
  ];

  if (prevLive && prevLive.meta?.roi2Goal && mainRow.roi2Goal && prevLive.meta.roi2Goal !== mainRow.roi2Goal) {
    opsLog.unshift({
      time: timeText.slice(0, 5),
      type: 'roi',
      text: `大计划 ROI 目标调整：${prevLive.meta.roi2Goal} → ${mainRow.roi2Goal}`,
    });
    fs.writeFileSync(LOGS_PATH, JSON.stringify(opsLog.slice(0, 80), null, 2));
  } else if (!fs.existsSync(LOGS_PATH)) {
    fs.writeFileSync(LOGS_PATH, JSON.stringify(opsLog, null, 2));
  }

  const mainPlans = rows.map((r) => ({
    id: String(r.id || ''),
    name: r.name || '未命名计划',
    mode: [r.scene === 'overall' ? '乘方' : '', r.smartBidTypeName || ''].filter(Boolean).join(' · '),
    scene: r.scene,
    status: r.status || {},
    budgetYuan: r.budgetYuan,
    roi2Goal: r.roi2Goal,
    aweme: r.aweme || null,
    room: r.room || null,
    cost: r2(r.stats?.overall?.costYuan),
    ord: r.stats?.overall?.payOrderCount || 0,
    gmv: r2(r.stats?.overall?.payOrderGmvYuan),
    netRoi: r2(r.stats?.overall?.netRoi),
    isSelected: Boolean(planId && String(r.id) === String(planId)),
  }));
  const previousTime = Date.parse(prevLive?.meta?.updatedAt);
  const gap = now.getTime() - previousTime;
  // 超过两个采集周期没有观测，不能确认期间一直在投。
  const previousHeating = new Map(gap >= 0 && gap <= INTERVAL_SEC * 2000
    ? (prevLive.plans?.heating || []).filter(heatingRunning).map(p => [p.id, p]) : []);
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
      ctr: metricNumber(metrics.ctr) ?? (show > 0 ? r2(((click || 0) / show) * 100) : 0),
      effectiveViewCount,
      effectiveViewCost,
      deliverySince,
      deliveryMinutes,
      weak,
      weakReason: weak ? `连续在投 ${deliveryMinutes} 分钟，展示/消耗偏弱，请检查素材与出价` : '',
      metrics,
    };
  });

  return {
    meta: {
      day,
      updatedAt: now.toISOString(),
      updatedTime: timeText,
      planId: planId || '',
      planName: mainRow.name || '2026-12-02_直播全域投放',
      scene: mainRow.scene || '',
      overallMarketing: overallMarketingOf(mainRow),
      anchorName: mainRow.aweme?.name || '辰星一叶',
      roomId: String(mainRow.room?.id || ''),
      awemeId: mainRow.aweme?.id ? String(mainRow.aweme.id) : '',
      deliveryStatus: mainRow.status?.delivery || '未知',
      roomStatus: mainRow.room?.statusName || 'Unknown',
      roi2Goal: mainRow.roi2Goal || 0,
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
      overallCost: r2(lrOverall.costYuan),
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
      puDi: catStats['铺底'],
      kongBen: catStats['控本'],
      boost: boostRows,
      search: searchRows,
    },
    opsLog: opsLog.slice(0, 20),
    mainCostTimeline: timeline.slice(-60),
  };
}

/** One optional sub-query: on any failure (timeout included) degrade to {} and warn, never throw. */
async function runOptional(label, args) {
  try {
    return await runDy(args);
  } catch (e) {
    warn(`${label} 读取失败（${e?.message || e}），本轮降级为空，继续写盘。`);
    return {};
  }
}

/** 平台 status=all 会超时；分别读取三类状态并合并，AIGC 也保留。 */
// 乘方默认指标不含展示、看播和成交单，同时读取主计划基础消耗和素材整体指标。
const overallVideoMetrics = [
  'additional_delivery_stat_cost_for_roi2_assist', 'additional_delivery_total_pay_order_count_for_roi2_assist',
  'additional_delivery_total_pay_order_gmv_include_coupon_for_roi2_assist',
  'basic_stat_cost_for_roi2_v2', 'stat_cost_for_roi2', 'live_show_count_for_roi2_v2', 'live_watch_count_for_roi2_v2',
  'total_pay_order_count_for_roi2', 'total_order_settle_amount_for_roi2_1h', 'total_order_settle_count_for_roi2_1h',
  'total_refund_order_gmv_for_roi2_1h_rate', 'total_pay_order_gmv_include_coupon_for_roi2', 'live_cvr_rate_for_roi2_v2',
].join(',');

async function readAllPlanVideos(planId, scene) {
  const answers = [];
  for (const status of ['ok', 'disabled', 'deleted']) {
    answers.push(await runOptional(`plan-live-videos(${status})`, [
      'plan-live-videos', '--id', planId, '--status', status, '--video-type', 'all', '--page-size', '100',
      ...(scene === 'overall' ? ['--metrics', overallVideoMetrics] : []),
    ]));
  }
  return { ...mergeVideoAnswers(answers), all_status: true, readAt: new Date().toISOString() };
}

// 千川偶尔整页漏回素材。仅补查涉及当日任务的首屏，保留原查询的指标和全部历史任务。
async function readHeatTasks(planId, day) {
  const args = ['heat-tasks', '--id', planId, '--status', 'all-including-deleted'];
  const heat = await runOptional('heat-tasks', args);
  const missing = (heat.rows || []).slice(0, 50).filter(r => !r.materials?.length &&
    (r.status?.group === 'running' || r.createTimeText?.startsWith(day) || r.metrics?.stat_cost_for_roi2_assist?.value > 0));
  if (missing.length) {
    const page = await runOptional('追投素材', [...args, '--page-size', '50', '--max-pages', '1']);
    const byId = new Map((page.rows || []).map(r => [r.id, r.materials]));
    for (const r of missing) r.materials = byId.get(r.id) || [];
  }
  return heat;
}

// 复盘只读平台原值，不使用展示层的补零、估算、旧视频行或操作示例。只保留在本地采集文件。
function recapInputs(raw, planId) {
  const pick = (row, fields) => Object.fromEntries(fields.map(k => [k, row[k]]));
  const plan = allPlanRows(raw.uni).find(r => String(r.id) === String(planId));
  if (!plan) return null;
  const output = {
    main: { 主计划: pick(plan, ['id', 'scene', 'aweme', 'room', 'stats', 'status', 'roi2Goal', 'budgetYuan']),
      readAt: raw.uni.readAt, window: raw.uni.window, complete: raw.uni.complete === true },
  };
  for (const [kind, data] of Object.entries({ tasks: raw.heat, boost: raw.boost, search: raw.search,
    videos: raw.videos, heating: raw.heating })) {
    const rows = (data.rows || []).map(row => {
      const fields = kind === 'videos' ? ['materialId', 'videoId', 'title', 'productId', 'overall']
        : ['id', 'name', 'status', 'mode', 'goal', 'materials', 'createTimeText', 'createTime',
          'startTimeText', 'endTimeText', 'budgetYuan', 'bidYuan', 'ecpRoi2Goal', 'anchor'];
      const metrics = Object.fromEntries(Object.entries(row.metrics || {}).filter(([key]) =>
        /^(stat_cost|total_pay_order_count|total_pay_order_gmv_include_coupon|total_order_settle_amount|total_order_settle_count|total_prepay_and_pay_settle_roi2)|^(cost|show|effectiveViewCount)$/.test(key))
        .map(([key, value]) => [key, value?.known === false || value?.estimated ? null : metricNumber(value)]));
      return { ...pick(row, fields), metrics };
    });
    output[kind] = { ...pick(data, ['readAt', 'complete', 'day', 'date', 'planId', 'window', 'filters', 'all_status',
        'statsMapMissing', 'readToEnd', 'duplicateIds', 'totalExceeded', 'total', 'returned']),
      rows, liveRoom: data.liveRoom && { overall: data.liveRoom.overall } };
  }
  return output;
}

async function runOnce(fromDir) {
  let raw;
  let planId;
  if (fromDir) {
    raw = {
      uni: readJsonFile(path.join(fromDir, 'uni.json')) || {},
      heat: readJsonFile(path.join(fromDir, 'heat.json')) || {},
      videos: readJsonFile(path.join(fromDir, 'videos.json')) || {},
      search: readJsonFile(path.join(fromDir, 'search.json')) || {},
      boost: readJsonFile(path.join(fromDir, 'boost.json')) || {},
      heating: readJsonFile(path.join(fromDir, 'heating.json')) || {},
    };
    planId = resolvePlanId(raw.uni);
  } else {
    // uni-live-campaigns is core: without it there is no plan to resolve and nothing to write.
    const uni = await runDy(PLAN_LIST_ARGS);
    planId = resolvePlanId(uni);
    if (!planId) {
      // 未开播也读取直播加热计划，保证「计划情况」页可用。
      warn('当前没有在投（delivery-ok）的大计划，跳过追投/素材/搜索/起量子查询。');
      console.log('[未开播] 没有在投大计划，本轮仅写主计划与加热计划盘面。');
      const heating = await runOptional('heating-list', ['heating-list', '--status', 'all-including-deleted', '--page-size', '100']);
      raw = { uni, heat: {}, videos: {}, search: {}, boost: {}, heating };
    } else {
      const [heat, videos, search, boost, heating] = await Promise.all([
        readHeatTasks(planId, uni.window?.start),
        readAllPlanVideos(planId, allPlanRows(uni).find((r) => String(r.id) === String(planId))?.scene),
        runOptional('search-boost-tasks', ['search-boost-tasks', '--id', planId, '--status', 'all-including-deleted']),
        runOptional('boost-tasks', ['boost-tasks', '--id', planId]),
        runOptional('heating-list', ['heating-list', '--status', 'all-including-deleted', '--page-size', '100']),
      ]);
      raw = { uni, heat, videos, search, boost, heating };
    }
  }

  const prevLive = readJsonFile(LIVE_PATH);
  const numbers = process.platform === 'win32' && !fromDir
    ? taskNumbers(file => readJsonFile(path.join('C:/live-ops-workspace', file)), new Date())
    : new Map();
  const snap = buildSnapshot({ ...raw, planId, numbers }, prevLive);
  fs.writeFileSync(LIVE_PATH, JSON.stringify({ ...snap, recap: recapInputs(raw, planId) }));
  fs.writeFileSync(path.join(DAILY_DIR, `${snap.meta.day}.json`), JSON.stringify(snap, null, 2));
  console.log(`[${snap.meta.updatedTime}] 快照已更新: ${snap.meta.day} | 整体 ${snap.overviewRows[0].cost} | 大计划 ${snap.overviewRows[1].cost} (${snap.overviewRows[1].share}%)`);

  if (REMOTE_INGEST_URL && INGEST_TOKEN) {
    try {
      const resp = await fetch(REMOTE_INGEST_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${INGEST_TOKEN}`,
        },
        body: JSON.stringify(snap),
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) {
        const errText = await resp.text();
        console.error(`[远程推送失败] HTTP ${resp.status}: ${errText}`);
      } else {
        console.log(`[远程推送成功] -> ${REMOTE_INGEST_URL}`);
      }
    } catch (e) {
      console.error(`[远程推送异常] ${e.message}`);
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
      if (e.code === 76 || e.code === 77) {
        console.error('检测到退出码 76/77（登录或风控异常），采集器自动停止，请检查浏览器状态。');
        process.exit(e.code);
      }
    }
    setTimeout(loop, INTERVAL_SEC * 1000);
  };
  loop();
}

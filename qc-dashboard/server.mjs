#!/usr/bin/env node
/**
 * 千川实时看板 & 短视频日报服务（零外部依赖，Mac / Windows 通用）
 * - 提供静态页面与只读 JSON API
 * - 支持多日历史切换、跨天短视频主计划/追投累计聚合、一键导出 CSV
 * - 可通过环境变量 DASHBOARD_PASSWORD 设置访问口令
 * - 可通过环境变量 VIEW_PASSWORD 设置只读 HTTP Basic Auth 查看密码（可选）
 *
 * 环境变量：
 *   PORT           监听端口（默认 8787；公网映射场景如 3002）
 *   HOST           监听地址，逗号分隔，默认 127.0.0.1，非回环地址必须设置查看口令
 *   INGEST_TOKEN   写入接口 POST /api/ingest 的 Bearer Token；未配置则拒绝一切写入
 *   VIEW_PASSWORD  可选。设置后网页与只读接口需 HTTP Basic Auth；不影响写入接口
 *   DASHBOARD_PASSWORD 可选。页面登录口令（Cookie 或 X-Dashboard-Key 请求头）
 */

import { canArchive, canReadDaily } from './snapshot-integrity.mjs';
import { aggregateVideos } from './video-utils.mjs';
import http from 'node:http';
import { gunzipSync } from 'node:zlib';
import { realOperations } from './ops-log.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = process.env.DASHBOARD_DATA_DIR ? path.resolve(process.env.DASHBOARD_DATA_DIR) : path.join(__dirname, 'data');
const DAILY_DIR = path.join(DATA_DIR, 'daily');
const LIVE_PATH = path.join(DATA_DIR, 'live.json');

fs.mkdirSync(DAILY_DIR, { recursive: true });

// 端口与监听地址均可由环境变量覆盖。
// - PORT：默认 8787；在 Linux 虚拟机上可直接 PORT=3002 跑在公网映射端口。
// 未显式指定地址时，仅在本机提供服务。
const PORT = Number(process.env.PORT || 8787) || 8787;
const HOST = process.env.HOST || '127.0.0.1';
const PASSWORD = process.env.DASHBOARD_PASSWORD || '';
// VIEW_PASSWORD：可选的只读查看密码（HTTP Basic Auth）。
// 未设置 -> 保持原行为（网页与只读接口无需认证）。
// 已设置 -> 网页与只读接口必须带正确的 Basic Auth 密码；写入接口仍只认 INGEST_TOKEN。
const VIEW_PASSWORD = process.env.VIEW_PASSWORD || '';
const INGEST_TOKEN = process.env.INGEST_TOKEN || '';
const COOKIE_NAME = 'qc_dash_auth';
const MAX_BODY_BYTES = 5 * 1024 * 1024;

function safeEqual(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function makeCookieToken(secret) {
  return crypto.createHmac('sha256', secret).update('qc-dashboard-session-v1').digest('hex');
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const map = Object.create(null);
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    try {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      // 忽略编码错误的单个 Cookie，其余项仍须正常鉴权。
    }
  }
  return map;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (total > MAX_BODY_BYTES) return;
      const body = Buffer.concat(chunks);
      try {
        const data = req.headers['content-encoding'] === 'gzip'
          ? gunzipSync(body, { maxOutputLength: 4 * MAX_BODY_BYTES }) : body;
        resolve(data.toString('utf-8'));
      } catch (error) {
        reject(new Error(error.code === 'ERR_BUFFER_TOO_LARGE' ? 'PAYLOAD_TOO_LARGE' : '快照压缩格式或大小不合法'));
      }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function readJson(p) {
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf-8'));
  } catch {
    return null;
  }
}

function snapshotTime(meta) {
  if (typeof meta?.updatedAt !== 'string' || !/(?:Z|[+-]\d{2}:\d{2})$/.test(meta.updatedAt)) return NaN;
  const ts = Date.parse(meta.updatedAt);
  if (!Number.isFinite(ts) || ts > Date.now() + 60_000) return NaN;
  const beijingDay = new Date(ts + 8 * 3600_000).toISOString().slice(0, 10);
  return beijingDay === meta.day ? ts : NaN;
}

function previousTime(file) {
  if (!fs.existsSync(file)) return -Infinity;
  const saved = readJson(file);
  const meta = saved?.meta;
  // 旧版仅有业务日和计划列表，首次升级仍禁止写入更早的日期。
  if (meta && typeof meta === 'object' && !('updatedAt' in meta) && !('complete' in meta) && Array.isArray(saved.plans?.main)
      && /^\d{4}-\d{2}-\d{2}$/.test(meta.day)) {
    return Date.parse(meta.day + 'T00:00:00+08:00');
  }
  return snapshotTime(meta);
}

function replaceSnapshot(file, text) {
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, text, { flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function listDays() {
  if (!fs.existsSync(DAILY_DIR)) return [];
  return fs
    .readdirSync(DAILY_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .map((f) => f.replace(/\.json$/, ''))
    .sort()
    .reverse();
}

function readDay(day) {
  const snapshot = readJson(path.join(DAILY_DIR, day + '.json'));
  return snapshot?.meta?.day === day ? snapshot : null;
}

function* dailySnapshots(days) {
  for (const day of days) yield readDay(day);
}

function missingDay(res) {
  res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify({ error: '没有该日期的完整快照' }));
}

function toCsv(scopeLabel, mainList, assistList) {
  const esc = value => {
    const text = String(value ?? '');
    const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replace(/"/g, '""') + '"';
  };
  const lines = [
    '口径,统计范围,达人 UID,计划 ID,素材 ID,标题,消耗(元),展示量,千展CPM(元),点击,看播,支付订单,净成交订单,成交单价CPA(元),成交金额,净成交金额,支付ROI,净成交ROI,退款率(%)',
  ];
  for (const [scope, rows] of [['主计划', mainList], ['追投', assistList]]) {
    for (const r of rows) {
      lines.push([scope, esc(scopeLabel), esc(r.awemeId), esc(r.planIds.join(' / ')), esc(r.materialId), esc(r.title),
        r.cost, r.show, r.cpm, r.click, r.watch, r.ord, r.netOrd, r.cpa, r.gmv, r.netGmv, r.payRoi, r.roi, r.refundRate].join(','));
    }
  }
  return '\uFEFF' + lines.join('\n');
}

function checkAuth(req) {
  if (!PASSWORD) return true;
  const cookies = parseCookies(req);
  if (safeEqual(cookies[COOKIE_NAME], makeCookieToken(PASSWORD))) return true;
  const hToken = req.headers['x-dashboard-key'];
  return safeEqual(hToken, PASSWORD);
}

// VIEW_PASSWORD 的 HTTP Basic Auth 校验。
// 用户名任意（只比对密码），兼容浏览器弹窗与 curl -u :<password> 的用法。
function checkViewAuth(req) {
  if (!VIEW_PASSWORD) return true;
  const header = req.headers.authorization || '';
  if (!/^Basic\s+/i.test(header)) return false;
  let decoded = '';
  try {
    decoded = Buffer.from(header.replace(/^Basic\s+/i, '').trim(), 'base64').toString('utf-8');
  } catch {
    return false;
  }
  const sep = decoded.indexOf(':');
  if (sep < 0) return false;
  return safeEqual(decoded.slice(sep + 1), VIEW_PASSWORD);
}

function denyViewAuth(req, res, pathname) {
  const headers = {
    'WWW-Authenticate': 'Basic realm="Qianchuan Dashboard", charset="UTF-8"',
    'Cache-Control': 'no-store',
  };
  if (pathname.startsWith('/api/')) {
    headers['Content-Type'] = 'application/json; charset=utf-8';
    res.writeHead(401, headers);
    res.end(JSON.stringify({ error: '需要查看密码（HTTP Basic Auth）' }));
    return;
  }
  headers['Content-Type'] = 'text/plain; charset=utf-8';
  res.writeHead(401, headers);
  res.end('需要查看密码（HTTP Basic Auth）');
}

// 按连接来源限制登录尝试，避免并发请求在校验结束前同时占用额度。
const loginAttempts = new Map();
function allowLogin(address) {
  const now = Date.now();
  for (const [key, value] of loginAttempts) {
    if (value.until <= now) loginAttempts.delete(key);
    else break;
  }
  if (!loginAttempts.has(address)) {
    if (loginAttempts.size >= 4096) return false;
    loginAttempts.set(address, { count: 0, until: now + 60000 });
  }
  return ++loginAttempts.get(address).count <= 5;
}

async function handleRequest(req, res) {
  res.setHeader('Referrer-Policy', 'no-referrer');
  let url;
  try {
    const host = req.headers.host;
    if (!host || /[^\w.:\[\]-]/.test(host)) throw new Error('Host 格式错误');
    url = new URL(req.url, `http://${host}`);
  } catch {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }
  const pathname = url.pathname;

  // 采集写入只认 INGEST_TOKEN，不经过页面/Basic Auth。
  const isIngest = pathname === '/api/ingest' && req.method === 'POST';
  if (!isIngest && !checkViewAuth(req)) {
    denyViewAuth(req, res, pathname);
    return;
  }

  if (pathname.startsWith('/api/')) {
    // 1. 口令登录接口（校验 DASHBOARD_PASSWORD，下发 HttpOnly Cookie）
    if (pathname === '/api/login' && req.method === 'POST') {
      const address = req.socket.remoteAddress;
      if (PASSWORD && !allowLogin(address)) {
        res.writeHead(429, { 'Retry-After': '60', 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '尝试过多，请稍后重试' }));
        return;
      }
      try {
        const body = JSON.parse((await readBody(req)) || '{}');
        if (!PASSWORD || (typeof body?.password === 'string' && safeEqual(body.password, PASSWORD))) {
          loginAttempts.delete(address);
          const headers = { 'Content-Type': 'application/json; charset=utf-8' };
          if (PASSWORD) {
            const token = makeCookieToken(PASSWORD);
            headers['Set-Cookie'] = `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800`;
          }
          res.writeHead(200, headers);
          res.end(JSON.stringify({ ok: true }));
          return;
        }
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '口令不正确' }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '请求格式错误' }));
      }
      return;
    }

    // 2. 独立写入接口（仅校验 INGEST_TOKEN，与查看口令彻底隔离）
    if (pathname === '/api/ingest' && req.method === 'POST') {
      if (!INGEST_TOKEN) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '服务端未启用写入接口（未设置 INGEST_TOKEN）' }));
        return;
      }
      const authHeader = req.headers.authorization || '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!safeEqual(bearer, INGEST_TOKEN)) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: '写入 Token 无效' }));
        return;
      }
      try {
        const snap = JSON.parse(await readBody(req));
        const day = snap?.meta?.day;
        if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: '快照缺少合法的 meta.day (YYYY-MM-DD)' }));
          return;
        }
        const sourceTime = snapshotTime(snap.meta);
        const daily = path.join(DAILY_DIR, day + '.json');
        const latest = Math.max(previousTime(LIVE_PATH), previousTime(daily));
        if (Number.isNaN(latest)) {
          console.error('[告警] 已有快照损坏或时间无效，已保留原文件，请核对实时和当日快照');
          res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: '已有快照损坏或时间无效，拒绝覆盖' }));
          return;
        }
        if (snap.meta.complete !== true || !Number.isFinite(sourceTime) || sourceTime < latest) {
          res.writeHead(409, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: '快照不完整、时间异常、日期不符或早于当前读数' }));
          return;
        }
        delete snap.recap;
        delete snap.recaps;
        delete snap.recapAccount;
        const text = JSON.stringify(snap);
        if (canArchive(snap)) replaceSnapshot(daily, text);
        replaceSnapshot(LIVE_PATH, text);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, day, updatedTime: snap.meta?.updatedTime || '' }));
      } catch (e) {
        const status = e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: status === 413 ? '快照超过大小上限' : '快照解析或写入失败' }));
      }
      return;
    }

    // 3. 只读查询接口（校验 DASHBOARD_PASSWORD）
    if (!checkAuth(req)) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '需要访问口令' }));
      return;
    }

    if (pathname === '/api/live') {
      const day = url.searchParams.get('day');
      const data = day === null ? readJson(LIVE_PATH) : listDays().includes(day) && readDay(day);
      if (day !== null && !canReadDaily(data)) return missingDay(res);
      if (data) {
        delete data.recap;
        delete data.recaps;
        delete data.recapAccount;
        // 旧快照在新采集器首次成功前也不能把示例显示成操作流水。
        if (data.meta?.complete == null) data.opsLog = realOperations(data.opsLog);
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data || { error: '暂无数据，请先运行 collector.mjs' }));
      return;
    }

    if (pathname === '/api/days') {
      const days = listDays();
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ days }));
      return;
    }

    if (pathname === '/api/videos' || pathname === '/api/videos.csv') {
      const scope = url.searchParams.get('scope') || 'all';
      const allDays = listDays();
      const days = scope === '7d' ? allDays.slice(0, 7) : scope === 'all' ? allDays : allDays.filter(d => d === scope);
      const agg = aggregateVideos(dailySnapshots(days), {
        planId: url.searchParams.get('planId'), awemeId: url.searchParams.get('awemeId'),
      });
      if (scope !== '7d' && scope !== 'all' && !agg.days.length) return missingDay(res);
      if (pathname === '/api/videos') {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ daysCount: agg.days.length, ...agg }));
        return;
      }
      const csv = toCsv(scope === 'all' ? '全部场次累计' : scope === '7d' ? '近7天累计' : scope, agg.videoMain, agg.videoAssist);
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="qianchuan-videos-${scope}.csv"`,
      });
      res.end(csv);
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
    return;
  }

  // 静态文件
  const rel = pathname === '/' ? '/index.html' : pathname;
  const candidate = path.join(PUBLIC_DIR, path.normalize(rel));
  const filePath = fs.existsSync(candidate) && fs.realpathSync(candidate);
  if (!filePath || !filePath.startsWith(fs.realpathSync(PUBLIC_DIR) + path.sep) || !fs.statSync(filePath).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).on('error', () => res.destroy()).pipe(res);
}

function serve(req, res) {
  handleRequest(req, res).catch((err) => {
    console.error('[告警] 看板请求处理失败', err.name);
    if (res.headersSent) return res.destroy();
    res.writeHead(500);
    res.end('Internal Server Error');
  });
}

const HOSTS = [...new Set(HOST.split(',').map(s => s.trim()).filter(Boolean))];
if (!HOSTS.length || (!PASSWORD.trim() && !VIEW_PASSWORD.trim() &&
    HOSTS.some(host => !['127.0.0.1', '::1', 'localhost'].includes(host)))) {
  throw new Error('未设置有效查看口令时只允许本机监听，请检查 HOST 和访问口令');
}
let bound = 0;
for (const h of HOSTS) {
  http.createServer(serve).listen(PORT, h, () => {
    bound += 1;
    if (bound === 1) {
      console.log(`千川实时看板已启动: http://${HOSTS[0] === '0.0.0.0' ? '127.0.0.1' : HOSTS[0]}:${PORT}`);
      console.log(`- 监听地址: ${HOSTS.join(', ')}`);
      console.log(`- 查看口令保护 (DASHBOARD_PASSWORD): ${PASSWORD ? '已开启' : '未开启'}`);
      console.log(`- 只读查看密码 (VIEW_PASSWORD): ${VIEW_PASSWORD ? '已开启 HTTP Basic Auth' : '未开启（保持原行为）'}`);
      console.log(`- 远程写入接口 (INGEST_TOKEN): ${INGEST_TOKEN ? '已开启 POST /api/ingest' : '已关闭（未配置 INGEST_TOKEN，拒绝一切写入）'}`);
    }
  });
}

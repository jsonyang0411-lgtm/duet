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
 *   HOST           监听地址，逗号分隔，默认 0.0.0.0（公网/局域网可达）
 *   INGEST_TOKEN   写入接口 POST /api/ingest 的 Bearer Token；未配置则拒绝一切写入
 *   VIEW_PASSWORD  可选。设置后网页与只读接口需 HTTP Basic Auth；不影响写入接口
 *   DASHBOARD_PASSWORD 可选。原有的页面登录口令（Cookie / key 参数），保持兼容
 */

import http from 'node:http';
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
// - HOST：逗号分隔多地址；默认绑定 0.0.0.0，保证本机 / 局域网 / 公网映射端口均可达。
const PORT = Number(process.env.PORT || 8787) || 8787;
const HOST = process.env.HOST || '0.0.0.0';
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
  const map = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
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
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function r2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function readJson(p) {
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf-8'));
  } catch {
    return null;
  }
}

function listDays() {
  if (!fs.existsSync(DAILY_DIR)) return [];
  return fs
    .readdirSync(DAILY_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.replace(/\.json$/, ''))
    .sort()
    .reverse();
}

function aggregateVideos(days) {
  const mainMap = new Map();
  const assistMap = new Map();

  const mergeList = (targetMap, list, meta) => {
    for (const item of list || []) {
      const key = item.materialId && meta?.awemeId && meta.scene
        ? JSON.stringify([meta.awemeId, meta.scene, item.productId, item.refundWindow, item.materialId])
        : Symbol();
      const cur = targetMap.get(key) || {
        materialId: item.materialId || '',
        awemeId: meta?.awemeId, scene: meta?.scene,
        productId: item.productId, refundWindow: item.refundWindow,
        title: item.title,
        cost: 0,
        show: 0,
        clk: 0,
        ord: 0,
        gmv: 0,
        netGmv: 0,
      };
      cur.cost = r2(cur.cost + (item.cost || 0));
      cur.show += item.show || 0;
      cur.clk += item.clk || 0;
      cur.ord += item.ord || 0;
      cur.gmv = r2(cur.gmv + (item.gmv || 0));
      cur.netGmv = r2(cur.netGmv + (item.netGmv || 0));
      targetMap.set(key, cur);
    }
  };

  for (const d of days) {
    const snap = readJson(path.join(DAILY_DIR, `${d}.json`));
    if (!snap) continue;
    mergeList(mainMap, snap.videoMain, snap.meta);
    mergeList(assistMap, snap.videoAssist, snap.meta);
  }

  const finalize = (m) =>
    [...m.values()]
      .map((x) => ({
        ...x,
        cpm: x.show > 0 ? r2((x.cost / x.show) * 1000) : 0,
        ctr: x.show > 0 ? r2((x.clk / x.show) * 100) : 0,
        cpa: x.ord > 0 ? r2(x.cost / x.ord) : 0,
        roi: x.cost > 0 ? r2(x.netGmv / x.cost) : 0,
      }))
      .sort((a, b) => b.cost - a.cost);

  return {
    daysCount: days.length,
    days,
    videoMain: finalize(mainMap),
    videoAssist: finalize(assistMap),
  };
}

function toCsv(scopeLabel, mainList, assistList) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    ['口径', '统计范围', '标题', '消耗(元)', '展示量', '千展CPM(元)', '成交单', '成交单价CPA(元)', '点击率(%)', '净成交ROI'].join(','),
  ];
  for (const r of mainList) {
    lines.push([esc('主计划'), esc(scopeLabel), esc(r.title), r.cost, r.show, r.cpm, r.ord, r.cpa, r.ctr, r.roi].join(','));
  }
  for (const r of assistList) {
    lines.push([esc('追投'), esc(scopeLabel), esc(r.title), r.cost, r.show, r.cpm, r.ord, r.cpa, r.ctr, r.roi].join(','));
  }
  return '\uFEFF' + lines.join('\n');
}

function checkAuth(req, url) {
  if (!PASSWORD) return true;
  const cookies = parseCookies(req);
  if (safeEqual(cookies[COOKIE_NAME], makeCookieToken(PASSWORD))) return true;
  const qToken = url.searchParams.get('key');
  const hToken = req.headers['x-dashboard-key'];
  return safeEqual(qToken, PASSWORD) || safeEqual(hToken, PASSWORD);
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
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
      try {
        const body = JSON.parse((await readBody(req)) || '{}');
        if (!PASSWORD || safeEqual(body.password, PASSWORD)) {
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
        if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: '快照缺少合法的 meta.day (YYYY-MM-DD)' }));
          return;
        }
        const text = JSON.stringify(snap, null, 2);
        fs.writeFileSync(LIVE_PATH, text);
        fs.writeFileSync(path.join(DAILY_DIR, `${day}.json`), text);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: true, day, updatedTime: snap.meta?.updatedTime || '' }));
      } catch (e) {
        const status = e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 400;
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: e.message || '写入失败' }));
      }
      return;
    }

    // 3. 只读查询接口（校验 DASHBOARD_PASSWORD）
    if (!checkAuth(req, url)) {
      res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: '需要访问口令' }));
      return;
    }

    if (pathname === '/api/live') {
      const data = readJson(LIVE_PATH);
      if (data) delete data.recap;
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data || { error: '暂无数据，请先运行 collector.mjs' }));
      return;
    }

    if (pathname === '/api/days') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ days: listDays() }));
      return;
    }

    if (pathname === '/api/videos') {
      const scope = url.searchParams.get('scope') || 'all';
      const allDays = listDays();
      let selected = allDays;
      if (scope === '7d') selected = allDays.slice(0, 7);
      else if (scope !== 'all' && allDays.includes(scope)) selected = [scope];
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(aggregateVideos(selected)));
      return;
    }

    if (pathname === '/api/videos.csv') {
      const scope = url.searchParams.get('scope') || 'all';
      const allDays = listDays();
      let selected = allDays;
      if (scope === '7d') selected = allDays.slice(0, 7);
      else if (scope !== 'all' && allDays.includes(scope)) selected = [scope];
      const agg = aggregateVideos(selected);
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
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

const HOSTS = HOST.split(',').map((s) => s.trim()).filter(Boolean);
let bound = 0;
for (const h of HOSTS) {
  server.listen(PORT, h, () => {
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

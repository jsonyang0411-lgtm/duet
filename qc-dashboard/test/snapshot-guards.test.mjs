import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// 真实启动本地服务，所有数据和模拟凭据都留在临时目录内。
async function fixture(t, overrides = {}, entry = fileURLToPath(new URL('../server.mjs', import.meta.url))) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-snapshot-'));
  const port = 22000 + (process.pid % 1000);
  const base = 'http://127.0.0.1:' + port;
  const server = spawn(process.execPath, [entry], {
    env: { ...process.env, DASHBOARD_DATA_DIR: dir, DASHBOARD_PASSWORD: 'fake-view',
      INGEST_TOKEN: 'fake-write', VIEW_PASSWORD: '', REMOTE_INGEST_URL: '', HOST: '127.0.0.1', PORT: String(port), ...overrides },
  });
  t.after(async () => {
    if (server.exitCode == null && server.kill()) await once(server, 'exit');
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await once(server.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  const file = name => path.join(dir, name);
  const ingest = meta => fetch(base + '/api/ingest', {
    method: 'POST', headers: { Authorization: 'Bearer fake-write' }, body: JSON.stringify({ meta }),
  });
  return { base, file, ingest };
}

test('无效请求局部失败，合法 Cookie 保留，服务继续响应', async t => {
  const { base, file } = await fixture(t);
  const get = host => new Promise((resolve, reject) => {
    const req = http.get(base + '/api/live', { headers: { Host: host } }, res => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on('error', reject);
  });
  assert.equal(await get('localhost:bad'), 400);
  const read = cookie => fetch(base + '/api/days', { headers: { Cookie: cookie } });
  assert.equal((await read('qc_dash_auth=%')).status, 401);
  const login = await fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ password: 'fake-view' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  assert.equal((await read('invalid=%; ' + cookie)).status, 200);
  // 模拟目录失效，单次读取报错不能导致后续请求无人处理。
  fs.renameSync(file('daily'), file('daily.bak'));
  fs.writeFileSync(file('daily'), '');
  assert.equal((await read(cookie)).status, 500);
  fs.unlinkSync(file('daily'));
  fs.renameSync(file('daily.bak'), file('daily'));
  assert.equal((await read(cookie)).status, 200);
});

test('快照校验北京时间、未来偏移和顺序，断档与坏档不能绕过校验', async t => {
  const { ingest, file } = await fixture(t);
  const day = '2024-02-01';
  const live = file('live.json');
  const daily = file('daily/' + day + '.json');
  const ok = { day, updatedAt: '2024-01-31T16:00:00Z', complete: true };
  const future = Date.now() + 120_000;
  assert.equal((await ingest({ ...ok, day: new Date(future + 8 * 3600_000).toISOString().slice(0, 10),
    updatedAt: new Date(future).toISOString() })).status, 409);
  assert.equal((await ingest({ ...ok, day: '2024-01-31' })).status, 409);
  assert.equal((await ingest({ ...ok, day: [day] })).status, 400);
  assert.equal((await ingest({ ...ok, updatedAt: '2024-02-01T02:00:00' })).status, 409);
  assert.equal(fs.existsSync(live), false);
  assert.equal((await ingest(ok)).status, 200);
  for (const name of [live, daily]) {
    assert.deepEqual(JSON.parse(fs.readFileSync(name)).meta, ok);
    fs.linkSync(name, name + '.before');
  }
  const newer = { ...ok, updatedAt: day + 'T02:00:00+08:00' };
  assert.equal((await ingest(newer)).status, 200);
  for (const name of [live, daily]) {
    assert.deepEqual(JSON.parse(fs.readFileSync(name + '.before')).meta, ok);
    assert.deepEqual(JSON.parse(fs.readFileSync(name)).meta, newer);
  }
  fs.unlinkSync(live);
  assert.equal((await ingest(ok)).status, 409);
  for (const damaged of ['{', 'null', '{"meta":{"complete":true}}', '{"meta":"bad"}']) {
    fs.writeFileSync(live, damaged);
    assert.equal((await ingest(newer)).status, 409);
    assert.equal(fs.readFileSync(live, 'utf8'), damaged);
    assert.deepEqual(JSON.parse(fs.readFileSync(daily)).meta, newer);
  }
});

test('查看口令不能放进 URL，连续失败须限速，已登录用户继续可读', async t => {
  const { base } = await fixture(t, { HOST: '' });
  const login = password => fetch(base + '/api/login', { method: 'POST', body: JSON.stringify({ password }) });
  assert.equal((await fetch(base + '/api/days?key=fake-view')).status, 401);
  assert.equal((await fetch(base + '/api/days', { headers: { 'X-Dashboard-Key': 'fake-view' } })).status, 200);
  const auth = await login('fake-view');
  const cookie = auth.headers.get('set-cookie').split(';')[0];
  for (let i = 0; i < 5; i++) assert.equal((await login('invalid')).status, 401);
  const limited = await login('invalid');
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await fetch(base + '/api/days', { headers: { Cookie: cookie } })).status, 200);
});

test('静态文件不跨出 public，拒绝同前缀的邻接目录和 Windows 路径', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-static-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const name of ['server.mjs', 'snapshot-integrity.mjs', 'video-utils.mjs', 'ops-log.mjs']) {
    fs.copyFileSync(new URL('../' + name, import.meta.url), path.join(dir, name));
  }
  for (const folder of ['public', 'public-old']) {
    fs.mkdirSync(path.join(dir, folder));
    fs.writeFileSync(path.join(dir, folder, 'probe.txt'), folder);
  }
  // 目录链接的真实路径与 public 同前缀，漏掉分隔符检查就会误放行。
  fs.symlinkSync(path.join(dir, 'public-old'), path.join(dir, 'public', 'old'), 'junction');
  const { base } = await fixture(t, {}, path.join(dir, 'server.mjs'));
  // 直接传 path，避免客户端在发请求前先归一化反斜杠。
  const get = raw => new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port: new URL(base).port, path: raw }, res => {
      res.resume();
      resolve(res.statusCode);
    }).on('error', reject);
  });
  assert.equal(await get('/probe.txt'), 200);
  for (const raw of ['/old/probe.txt', '/..\\public-old\\probe.txt', '/..%5cpublic-old%5cprobe.txt']) {
    assert.equal(await get(raw), 404, raw);
  }
});

test('两种查看认证兼容，导出 CSV 时标题按文字处理', async t => {
  const { base, file } = await fixture(t, { VIEW_PASSWORD: 'fake-basic' });
  const basic = { Authorization: 'Basic ' + Buffer.from('viewer:fake-basic').toString('base64') };
  assert.equal((await fetch(base)).status, 401);
  assert.equal((await fetch(base, { headers: basic })).status, 200);
  assert.equal((await fetch(base + '/api/days', { headers: basic })).status, 401);
  const day = '2026-12-19';
  const protectedTitles = ['=示例', '+示例', '-示例', '@示例', '  =示例', '\t制表', '\r回车', '\n换行'];
  const titles = [...protectedTitles, '正常"标题",含逗号'];
  fs.writeFileSync(file('daily/' + day + '.json'), JSON.stringify({
    meta: { day, planId: '1' }, videoMain: titles.map((title, i) => ({ title, materialId: String(i + 1), cost: 2 })),
  }));
  const response = await fetch(base + '/api/videos.csv', { headers: { ...basic, 'X-Dashboard-Key': 'fake-view' } });
  assert.equal(response.status, 200);
  const csv = await response.text();
  for (const title of protectedTitles) assert.ok(csv.includes(`,"'${title}",`), JSON.stringify(title));
  assert.ok(csv.includes(',"正常""标题"",含逗号",'));
});

test('超限原文、超限解压和坏压缩数据只拒绝该次上报', async t => {
  const { gzipSync } = await import('node:zlib');
  const { base } = await fixture(t);
  const post = (body, compressed = true) => fetch(base + '/api/ingest', {
    method: 'POST', headers: { Authorization: 'Bearer fake-write', ...(compressed && { 'Content-Encoding': 'gzip' }) }, body,
  });
  assert.equal((await post(Buffer.alloc(5 * 1024 * 1024 + 1), false)).status, 413);
  assert.equal((await post(gzipSync(Buffer.alloc(20 * 1024 * 1024 + 1)))).status, 413);
  assert.equal((await post('无效压缩流')).status, 400);
  assert.equal((await fetch(base + '/api/days', { headers: { 'X-Dashboard-Key': 'fake-view' } })).status, 200);
});

test('无口令仅监听本机，非本机必须设置口令，多个地址分别绑定', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-listen-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = new URL('../server.mjs', import.meta.url);
  // 仅记录绑定参数，不在真实网卡监听。
  const script = `
    import http from 'node:http';
    http.createServer = () => ({ listen: (port, host) => console.log(host) });
    await import(${JSON.stringify(file.href)});
  `;
  const run = (HOST, DASHBOARD_PASSWORD = '') => spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8', env: { ...process.env, DASHBOARD_DATA_DIR: dir, HOST, DASHBOARD_PASSWORD,
      INGEST_TOKEN: '', VIEW_PASSWORD: '', REMOTE_INGEST_URL: '' },
  });
  assert.equal(run('').stdout.trim(), '127.0.0.1');
  const refused = run('0.0.0.0');
  assert.equal(refused.stdout, '');
  assert.match(refused.stderr, /只允许本机监听/);
  assert.deepEqual(run('127.0.0.1,192.0.2.1', 'test').stdout.trim().split(/\r?\n/), ['127.0.0.1', '192.0.2.1']);
});

test('日档日期与完整性同时有效才计入视频日报和 CSV，实时仍能展示缺页状态', async t => {
  const { base, file } = await fixture(t);
  const get = path => fetch(base + path, { headers: { 'X-Dashboard-Key': 'fake-view' } });
  const put = (day, data) => fs.writeFileSync(file('daily/' + day + '.json'), JSON.stringify(data));
  const ok = { meta: { day: '2026-12-20', complete: true, planId: '1' },
    videoMain: [{ materialId: '1', title: '有效', cost: 0 }] };
  put(ok.meta.day, ok);
  const partial = { meta: { day: '2026-12-21', complete: false, planId: '2' },
    videoMain: [{ materialId: '2', title: '缺页', cost: 20 }] };
  put(partial.meta.day, partial);
  put('2026-12-22', ok);
  fs.writeFileSync(file('daily/2026-12-23.json'), '{');
  fs.writeFileSync(file('live.json'), JSON.stringify(partial));
  for (const scope of ['all', '7d']) {
    const report = await (await get('/api/videos?scope=' + scope)).json();
    assert.deepEqual(report.days, [ok.meta.day]);
    assert.equal(report.daysCount, 1);
    assert.deepEqual(report.videoMain.map(row => row.cost), [0]);
  }
  const csv = await (await get('/api/videos.csv')).text();
  assert.match(csv, /有效/);
  assert.doesNotMatch(csv, /缺页/);
  for (const day of [partial.meta.day, '2026-12-22', '2026-12-23']) {
    assert.equal((await get('/api/live?day=' + day)).status, 404);
    assert.equal((await get('/api/videos?scope=' + day)).status, 404);
    assert.equal((await get('/api/videos.csv?scope=' + day)).status, 404);
  }
  const old = { ...ok, meta: { day: '2026-12-18', planId: '1' } };
  put(old.meta.day, old);
  assert.equal((await get('/api/live?day=' + old.meta.day)).status, 200);
  assert.equal((await (await get('/api/videos')).json()).daysCount, 2);
  assert.equal((await (await get('/api/live')).json()).meta.complete, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(file('daily/' + partial.meta.day + '.json'))), partial);
});

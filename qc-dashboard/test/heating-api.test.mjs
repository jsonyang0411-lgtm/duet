import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const serverPath = path.join(dir, '..', 'server.mjs');

test('dashboard keeps plan reads but removes every heating-job API', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-dashboard-readonly-'));
  fs.writeFileSync(path.join(dataDir, 'live.json'), JSON.stringify({
    meta: { day: '2026-12-14' },
    opsLog: [{ time: '21:31', type: 'end', text: '下播收尾：全部追投结束、搜索抢首屏已暂停' },
      { time: '21:30', type: 'end', text: '下播收尾：全部追投结束、搜索抢首屏已暂停' }],
    plans: {
      main: [{ id: 'main-1', name: '只读大计划' }],
      heating: [{ id: 'heat-1', name: '只读加热计划' }],
    },
  }));
  const port = 18000 + (process.pid % 1000);
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DASHBOARD_DATA_DIR: dataDir, DASHBOARD_PASSWORD: 'view-test', INGEST_TOKEN: 'worker-test', VIEW_PASSWORD: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const base = `http://127.0.0.1:${port}`;
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('server start timeout')), 5000);
      child.stdout.on('data', (chunk) => {
        if (String(chunk).includes('已启动')) { clearTimeout(timer); resolve(); }
      });
      child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code}`)); });
    });
    t.after(() => child.kill());

    assert.equal((await fetch(`${base}/api/heating-jobs`)).status, 401);
    const login = await fetch(`${base}/api/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'view-test' }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const viewHeaders = { 'Content-Type': 'application/json', Cookie: cookie };

    assert.equal((await fetch(`${base}/api/heating-jobs`, { headers: viewHeaders })).status, 404);
    const execute = await fetch(`${base}/api/heating-jobs`, {
      method: 'POST', headers: viewHeaders,
      body: JSON.stringify({ action: 'execute', previewJobId: '', confirmName: '' }),
    });
    assert.equal(execute.status, 404);
    assert.equal((await fetch(`${base}/api/internal/heating-jobs/claim`, {
      method: 'POST', headers: viewHeaders, body: '{}',
    })).status, 404);
    assert.equal(fs.existsSync(path.join(dataDir, 'heating-jobs.json')), false);

    const liveResponse = await fetch(`${base}/api/live`, { headers: viewHeaders });
    assert.equal(liveResponse.status, 200);
    const live = await liveResponse.json();
    assert.deepEqual(live.opsLog.map(item => item.time), ['21:30']);
    assert.equal(live.plans.main[0].name, '只读大计划');
    assert.equal(live.plans.heating[0].name, '只读加热计划');

    const meta = { day: '2026-12-14', updatedAt: '2026-12-14T04:00:00Z', complete: true };
    const ingest = patch => fetch(`${base}/api/ingest`, {
      method: 'POST', headers: { Authorization: 'Bearer worker-test' },
      body: JSON.stringify({ meta: { ...meta, ...patch }, videoMain: [{ cost: 10, ord: null, netGmv: null }] }),
    });
    assert.equal((await ingest({})).status, 200);
    assert.equal((await ingest({ complete: false })).status, 409);
    assert.equal((await ingest({ updatedAt: '2026-12-14T03:59:00Z' })).status, 409);
    assert.equal((await ingest({ updatedAt: null })).status, 409);
    const current = await (await fetch(`${base}/api/live`, { headers: viewHeaders })).json();
    assert.deepEqual(current.meta, meta);
    const videos = await (await fetch(`${base}/api/videos`, { headers: viewHeaders })).json();
    assert.equal(videos.videoMain[0].ord, null);
    assert.equal(videos.videoMain[0].roi, null);

    const report = await fetch(`${base}/api/live?day=${meta.day}`, { headers: viewHeaders });
    assert.deepEqual((await report.json()).meta, meta);
    assert.equal((await fetch(`${base}/api/live?day=2026-12-15`, { headers: viewHeaders })).status, 404);
    assert.equal((await ingest({ error: '失去连接', failedAt: '2026-12-14T04:01:00Z' })).status, 200);
    assert.equal((await (await fetch(`${base}/api/live`, { headers: viewHeaders })).json()).meta.error, '失去连接');
    const saved = await (await fetch(`${base}/api/live?day=${meta.day}`, { headers: viewHeaders })).json();
    assert.deepEqual(saved.meta, meta);
    assert.match((await fetch(`${base}/plan-view.mjs`)).headers.get('content-type'), /javascript/);
  } finally {
    child.kill();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

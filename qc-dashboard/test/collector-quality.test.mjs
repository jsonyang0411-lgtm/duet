import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// 用子进程模拟真实 CLI 的参数、退出码及分页回包。测试不能读真实浏览器或推送到线上。
function fixture(t, withIdentity = true) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qc-read-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = name => path.join(dir, name);
  const read = name => JSON.parse(fs.readFileSync(file(name), 'utf8'));
  const write = (name, data) => fs.writeFileSync(file(name), JSON.stringify(data));
  fs.mkdirSync(file('bin'));
  fs.writeFileSync(file('bin/dy.mjs'), `
    import fs from 'node:fs';
    const [, , , command, ...args] = process.argv;
    fs.appendFileSync('calls', JSON.stringify([command, ...args]) + '\\n');
    const reply = JSON.parse(fs.readFileSync('reply.json'))[command];
    const data = reply.byPlan?.[args[args.indexOf('--id') + 1]] || reply;
    if (data.expected && (data.expected[0] !== (process.env.DY_EXPECT_AAVID ?? null)
        || data.expected[1] !== (process.env.DY_EXPECT_SHOP_ID ?? null))) {
      process.exit(79);
    }
    if (data.code) process.exit(data.code);
    process.stdout.write(JSON.stringify(data));
  `);
  const day = '2026-12-19';
  const list = (rows = []) => ({ rows, complete: true, returned: rows.length, total: rows.length });
  const plan = { id: '21', roi2Goal: 4, room: { id: '30' }, aweme: { id: '40' },
    status: { deliveryTypeName: 'DeliveryOk' }, stats: { overall: { costYuan: 20 }, basic: { costYuan: 0 } } };
  const heat = { id: '1', name: '素材1234-放量-画面', status: { group: 'running' }, materials: [],
    metrics: { stat_cost_for_roi2_assist: { value: 20 }, total_pay_order_count_for_roi2_assist: { value: 2 },
      show_cnt_for_roi2_assist: { value: 1000 }, click_cnt_for_roi2_assist: { value: 0, known: false } } };
  const data = {
    'uni-live-campaigns': { complete: true, window: { start: day, end: day }, listings: [
      { scene: 'uni', bid: 'custom', ...list() }, { scene: 'uni', bid: 'nobid', ...list() },
      { scene: 'overall', bid: 'custom', ...list([plan]) }, { scene: 'overall', bid: 'nobid', ...list() },
    ] },
    'heat-tasks': { day, planId: '21', materialsComplete: false, ...list([heat]) },
    'plan-live-videos': { window: { startDate: day, endDate: day }, planId: '21', all_status: true, hourly: { status: 'empty', complete: true, rows: [] }, ...list() },
    'heating-list': { date: day, ...list() },
    'search-boost-tasks': { day, planId: '21', ...list() },
    'boost-tasks': { day, planId: '21', ...list() },
  };
  function poll(status = 0, remote = '', { preload = [], overrides = {}, loop = false, stderr } = {}) {
    write('reply.json', data);
    const env = { ...process.env, DASHBOARD_DATA_DIR: dir, LIVE_OPS_WORKSPACE: dir, DY_ENGINEERING_DIR: dir, DY_CDP_ENDPOINT: 'http://127.0.0.1:9',
      QC_PLAN_ID: '', REMOTE_INGEST_URL: remote, INGEST_TOKEN: remote ? 'local-test' : '' };
    delete env.DY_EXPECT_AAVID;
    delete env.DY_EXPECT_SHOP_ID;
    if (withIdentity) Object.assign(env, { DY_EXPECT_AAVID: '11110000', DY_EXPECT_SHOP_ID: '22220000' });
    const result = spawnSync(process.execPath, [...preload, path.join(root, 'collector.mjs'), ...(loop ? [] : ['--once'])], {
      env: { ...env, ...overrides }, encoding: 'utf8', timeout: 8000,
    });
    assert.equal(result.status, status, result.stderr);
    if (stderr) assert.match(result.stderr, stderr);
    return fs.existsSync(file('live.json')) ? read('live.json') : null;
  }
  return { data, heat, plan, poll, read, write, file, day };
}

test('异常采集间隔退回默认，正常配置保留，写入不占用同名临时文件', t => {
  const { file, poll } = fixture(t);
  fs.writeFileSync(file('live.json.tmp'), 'other');
  for (const value of ['0', '-10', 'abc', 'Infinity', '0.001', '2147484', '60']) {
    const { meta } = poll(0, '', { overrides: { QC_POLL_SECONDS: value } });
    assert.equal(Date.parse(meta.expiresAt) - Date.parse(meta.updatedAt), value === '60' ? 120000 : 180000);
    assert.equal(fs.readFileSync(file('live.json.tmp'), 'utf8'), 'other');
  }
});

test('四张主计划视图和三种素材状态只需六条命令，缺素材不猜，点击和订单未知不触发关停', t => {
  const { heat, data, poll, file, day } = fixture(t);
  const live = poll();
  const calls = fs.readFileSync(file('calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(calls[0], ['uni-live-campaigns', '--scene', 'all', '--bid', 'all', '--no-availability']);
  assert.equal(calls.length, 6);
  assert.equal(calls.filter(a => a[0] === 'heat-tasks').length, 1);
  assert.ok(calls.slice(1).every(a => a[a.indexOf('--date') + 1] === day));
  assert.ok(calls.find(a => a[0] === 'plan-live-videos').includes('ok,disabled,deleted'));
  assert.ok(calls.find(a => a[0] === 'plan-live-videos').includes('--hourly'));
  const boost = calls.find(a => a[0] === 'boost-tasks');
  assert.ok(Number(boost[boost.indexOf('--max-pages') + 1]) >= 4);
  assert.equal(live.meta.updatedAt, live.recap.main.readAt);
  assert.equal(live.meta.complete, true);
  assert.equal(live.meta.materialsComplete, false);
  assert.deepEqual(live.opsLog, []);
  const item = live.chase.unknown.running[0];
  assert.equal(live.chase.dieTou.running.length, 0);
  assert.equal(live.recap.tasks.rows[0].materialsComplete, false);
  assert.deepEqual([item.materialsComplete, item.videoTitles, item.clk, item.ctr, item.ord, item.flag],
    [false, [], null, null, 2, '']);
  assert.equal(live.overviewRows[4].cost, 20);
  assert.equal(live.chase.liveHeat.running.length, 0);
  assert.equal(live.overviewRows[7].cost, 0);
  data['heat-tasks'].materialsComplete = true;
  heat.materials = [{ kind: 'video', materialId: '777' }];
  heat.metrics.total_pay_order_count_for_roi2_assist = { value: 0, known: false };
  heat.metrics.stat_cost_for_roi2_assist.value = 40;
  const next = poll();
  assert.equal(next.meta.materialsComplete, true);
  assert.equal(next.overviewRows[4].ord, null);
  assert.equal(next.chase.dieTou.running[0].flag, '');
  heat.metrics.total_pay_order_count_for_roi2_assist.known = true;
  assert.equal(poll().chase.dieTou.running[0].flagLevel, 'danger');
});

test('四视图缺失、重复、错模式、跨视图重复以及登录、风控失败不改读数和归档，只标记异常时间', t => {
  const { data, poll, day, read, plan } = fixture(t);
  const full = poll();
  const daily = read('daily/' + day + '.json');
  const views = data['uni-live-campaigns'].listings;
  for (const [command, change, status] of [
    ['heat-tasks', { code: 76 }, 76], ['heating-list', { code: 77 }, 77],
    ['uni-live-campaigns', { readToEnd: false }, 1],
    ['uni-live-campaigns', { listings: views.slice(0, -1) }, 1],
    ['uni-live-campaigns', { listings: [...views.slice(0, -1), views[2]] }, 1],
    ['uni-live-campaigns', { listings: [...views.slice(0, -1), { ...views[3], rows: [plan], total: 1, returned: 1 }] }, 1],
    ['uni-live-campaigns', { listings: [...views.slice(0, -1), { ...views[3], rows: [{ id: '73', smartBidType: 0 }], total: 1, returned: 1 }] }, 1],
    ['uni-live-campaigns', { listings: [...views.slice(0, -1), { ...views[3], total: 1 }] }, 1],
  ]) {
    const before = data[command];
    data[command] = { ...before, ...change };
    const next = poll(status);
    assert.ok(next.meta.error && Number.isFinite(Date.parse(next.meta.failedAt)));
    delete next.meta.error;
    delete next.meta.failedAt;
    assert.deepEqual(next, full);
    assert.deepEqual(read('daily/' + day + '.json'), daily);
    data[command] = before;
  }
  assert.equal(poll().meta.error, undefined);
});

test('子查询错误、缺页、错范围只沿用本计划上次完整模块，其他读数和空列表继续更新', t => {
  const { data, poll, plan } = fixture(t);
  Object.assign(data['plan-live-videos'], { rows: [{ materialId: '434', overall: { costYuan: 3 } }], returned: 1, total: 1 });
  Object.assign(data['heating-list'], { rows: [{ id: '433', metrics: { cost: 100 } }], returned: 1, total: 1 });
  let full = poll();
  for (const [command, change, section] of [
    ['search-boost-tasks', { code: 3 }, 'search'],
    ['boost-tasks', { rows: Array.from({ length: 30 }, (_, i) => ({ id: String(i) })), returned: 30, total: 31 }, 'boost'],
    ['plan-live-videos', { complete: false }, 'videos'], ['heat-tasks', { planId: '42' }, 'heat'],
    ['heat-tasks', { day: '2026-12-18' }, 'heat'], ['heating-list', { complete: false }, 'heating'],
    ['plan-live-videos', { plan: { awemeId: '9999' } }, 'videos'],
    ['plan-live-videos', { plan: { smartBidType: 7 } }, 'videos'],
    ['heat-tasks', { plan: { id: '9999' } }, 'heat'],
    ['heat-tasks', { filters: { taskIds: ['1'] } }, 'heat'],
    ['heating-list', { filterIds: ['433'] }, 'heating'],
    ['heating-list', { statsMissing: true }, 'heating'],
    ['boost-tasks', { moduleErrors: ['missing'] }, 'boost'],
    ['plan-live-videos', { notes: [{ statsMissing: true }] }, 'videos'],
    ['search-boost-tasks', { notes: [{ moduleErrors: ['missing'] }] }, 'search'],
  ]) {
    const before = data[command];
    data[command] = { ...before, ...change };
    plan.stats.overall.costYuan++;
    const next = poll();
    const state = next.meta.sections[section];
    assert.equal(state.status, 'error');
    assert.equal(state.readAt, full.meta.sections[section].readAt);
    assert.match(state.message, /上次完整/);
    assert.equal(next.meta.cost, plan.stats.overall.costYuan);
    if (section === 'videos') assert.deepEqual(next.videoMain, full.videoMain);
    if (section === 'heat') assert.deepEqual(next.chase, full.chase);
    if (section === 'heating') assert.deepEqual(next.plans.heating, full.plans.heating);
    data[command] = before;
    full = poll();
    assert.notEqual(full.meta.sections[section].status, 'error');
  }
});

test('旧日志只清理完全一致的示例，真实流水不跨场、不跨日，场次切换不生成调价记录', t => {
  const { data, plan, poll, read, write } = fixture(t);
  poll();
  const example = { time: '21:31', type: 'end', text: '下播收尾：全部追投结束、搜索抢首屏已暂停' };
  const real = { ...example, time: '20:31' };
  write('ops-log.json', [example, real]);
  assert.deepEqual(poll().opsLog, [real]);
  plan.roi2Goal = 5;
  assert.equal(poll().opsLog.length, 2);
  plan.room.id = '31';
  plan.roi2Goal = 6;
  assert.deepEqual(poll().opsLog, []);
  plan.roi2Goal = 7;
  assert.equal(poll().opsLog.length, 1);
  for (const value of Object.values(data)) {
    if (value.window) for (const k of Object.keys(value.window)) value.window[k] = '2026-12-20';
    if (value.day) value.day = '2026-12-20';
    if (value.date) value.date = '2026-12-20';
  }
  plan.roi2Goal = 8;
  assert.deepEqual(poll().opsLog, []);
  assert.equal(read('ops-log.json').length, 3);
});

test('冷启动子查询失败不造零值快照，完整空列表可以发布', t => {
  const { data, poll } = fixture(t);
  data['heat-tasks'].complete = false;
  const unavailable = poll();
  assert.equal(unavailable.meta.sections.heat.status, 'error');
  assert.equal(unavailable.meta.sections.heat.readAt, null);
  assert.equal(unavailable.overviewRows[4].cost, null);
  assert.equal(unavailable.overviewRows[4].ord, null);
  assert.equal(unavailable.overviewRows[0].cost, 20);
  Object.assign(data['heat-tasks'], { complete: true, materialsComplete: true, rows: [], returned: 0, total: 0 });
  const live = poll();
  assert.equal(live.meta.complete, true);
  assert.equal(live.meta.sections.heat.status, 'empty');
  assert.equal(live.overviewRows[4].cost, 0);
  assert.equal(live.overviewRows[4].ord, 0);
  assert.equal(live.overviewRows[0].ord, null);
});

test('全域停播连续零消耗只读两项，日报保留原计划视频与实查时间，实查真零和空表直接替换', t => {
  const { plan, data, poll, file, day, read } = fixture(t);
  const listings = data['uni-live-campaigns'].listings;
  [listings[1].rows, listings[2].rows] = [listings[2].rows, listings[1].rows];
  for (const listing of listings) listing.returned = listing.total = listing.rows.length;
  const video = data['plan-live-videos'];
  const source = '2026-12-19T03:00:00.000Z';
  Object.assign(video, { readAt: source, rows: [{ materialId: '888', metrics: { basic_stat_cost_for_roi2_v2: { value: 12 } } }], returned: 1, total: 1 });
  const first = poll();
  assert.equal(first.videoMain[0].cost, 12);
  plan.status.deliveryTypeName = 'Disable';
  plan.stats.overall.costYuan = 0;
  const other = data['uni-live-campaigns'].listings[0];
  Object.assign(other, { rows: [{ ...structuredClone(plan), id: '99' }], returned: 1, total: 1 });
  for (let i = 0; i < 3; i++) {
    const live = poll();
    const daily = read('daily/' + day + '.json');
    assert.equal(live.meta.planId, '');
    assert.equal(live.overviewRows[0].cost, 0);
    assert.equal(live.recap, null);
    assert.equal(daily.meta.videoPlanId, plan.id);
    assert.equal(daily.meta.videoReadAt, source);
    assert.deepEqual(daily.videoMain, first.videoMain);
  }
  const calls = fs.readFileSync(file('calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line)[0]);
  assert.deepEqual(calls.slice(6), Array(3).fill(['uni-live-campaigns', 'heating-list']).flat());
  plan.status.deliveryTypeName = 'DeliveryOk';
  video.rows[0].metrics.basic_stat_cost_for_roi2_v2.value = 0;
  assert.equal(poll().videoMain[0].cost, 0);
  Object.assign(video, { rows: [], returned: 0, total: 0 });
  assert.deepEqual(poll().videoMain, []);
  plan.status.deliveryTypeName = 'Disable';
  assert.deepEqual(poll().videoMain, []);
});

test('停播只沿用身份已核实的本机记录，主计划及追投不跨日、跨号、跨房间、跨计划或跨场景', t => {
  const { plan, poll, day, write, data } = fixture(t);
  const listings = data['uni-live-campaigns'].listings;
  [listings[0].rows, listings[2].rows] = [listings[2].rows, listings[0].rows];
  for (const listing of listings) listing.returned = listing.total = listing.rows.length;
  plan.status.deliveryTypeName = 'Disable';
  plan.stats.overall.costYuan = 0;
  const meta = { day, planId: plan.id, roomId: plan.room.id, awemeId: plan.aweme.id, scene: 'uni',
    updatedAt: '2026-12-19T05:00:00.000Z' };
  const report = { meta, videoMain: [{ materialId: '1', cost: 0 }], videoAssist: [{ materialId: '2', cost: 9 }] };
  const path = 'daily/' + day + '.json';
  const idle = poll();
  assert.deepEqual(idle.videoMain, []);
  write(path, report);
  assert.deepEqual(poll().videoMain, []);
  write('live.json', { ...idle, ...report });
  assert.deepEqual(poll().videoMain, report.videoMain);
  assert.deepEqual(poll().videoAssist, report.videoAssist);
  for (const patch of [{ day: '2026-12-18' }, { awemeId: '41' }, { roomId: '31' }, { planId: '22' }, { scene: 'overall' }]) {
    write('live.json', { ...idle, ...report, meta: { ...meta, ...patch } });
    const live = poll();
    assert.deepEqual(live.videoMain, []);
    assert.deepEqual(live.videoAssist, []);
  }
});

test('素材缺失、标记失效或混合类型不归入视频或画面，保留总额和归档原始挂载', t => {
  const { heat, data, poll } = fixture(t);
  const room = { kind: 'room' }, video = { kind: 'video', materialId: '111' };
  const rows = [null, [], [{ ...video, invalid: true }], [{ kind: 'video', materialId: null }],
    [room, video], [room], [video], [video]].map((materials, index) => ({
      ...heat, id: String(index + 1), materials,
      metrics: { ...heat.metrics, stat_cost_for_roi2_assist: { value: 40 }, total_pay_order_count_for_roi2_assist: { value: 0 } },
    }));
  Object.assign(data['heat-tasks'], { rows, returned: rows.length, total: rows.length, missingMaterialIds: ['1', '2', '8'] });
  const live = poll();
  assert.deepEqual(live.chase.unknown.running.map(item => item.id), ['1', '2', '3', '4', '5', '8']);
  assert.ok(live.chase.unknown.running.every(item => !item.materialsComplete && !item.flag && !item.materialIds.length));
  assert.deepEqual(live.chase.liveHeat.running.map(item => item.id), ['6']);
  assert.deepEqual(live.chase.dieTou.running.map(item => item.id), ['7']);
  assert.equal(live.overviewRows[4].cost, 320);
  assert.equal(live.recap.tasks.materialsComplete, false);
  assert.deepEqual(live.recap.tasks.rows.map(item => item.materials), rows.map(r => r.materials));
  assert.deepEqual(live.recap.tasks.rows.map(item => item.materialsComplete), [false, false, false, false, false, true, true, false]);
});

test('真实采集器向隔离冷启动服务推送完整快照，原始时间保真，未上传本地复盘', async t => {
  const { data, poll: collect, file } = fixture(t);
  const poll = (code, remote) => collect(code, remote, {
    overrides: { DY_EXPECT_AAVID: '784512366521345', DY_EXPECT_SHOP_ID: '276415663123' },
  });
  const port = String(35000 + process.pid % 1000);
  const server = spawn(process.execPath, [path.join(root, 'server.mjs')], {
    env: { ...process.env, HOST: '127.0.0.1', PORT: port, DASHBOARD_DATA_DIR: file('server'),
      INGEST_TOKEN: 'local-test', DASHBOARD_PASSWORD: '', VIEW_PASSWORD: '' },
  });
  t.after(() => server.kill());
  await once(server.stdout, 'data', { signal: AbortSignal.timeout(5000) });
  const url = 'http://127.0.0.1:' + port + '/api/';
  const read = async () => (await fetch(url + 'live')).json();
  assert.ok((await read()).error);
  const source = '2026-12-19T08:00:00.000Z';
  data['uni-live-campaigns'].readAt = source;
  const local = poll(0, url + 'ingest');
  const remotelyRead = await read();
  assert.equal(local.recap.main.readAt, source);
  assert.equal(local.recap.main.aavid, '784512366521345');
  assert.equal(local.recap.main.shopId, '276415663123');
  assert.doesNotMatch(fs.readFileSync(file('server/live.json'), 'utf8'), /784512366521345|276415663123/);
  assert.equal(remotelyRead.meta.updatedAt, source);
  assert.equal(remotelyRead.meta.complete, true);
  assert.equal(remotelyRead.meta.materialsComplete, false);
  assert.equal(remotelyRead.chase.unknown.running.length, 1);
  assert.ok(!('recap' in JSON.parse(fs.readFileSync(file('server/live.json'), 'utf8'))));
  data['heat-tasks'].complete = false;
  poll(0, url + 'ingest');
  const stale = await read();
  assert.equal(stale.meta.sections.heat.status, 'error');
  assert.deepEqual(stale.chase, remotelyRead.chase);
  assert.ok(!('recaps' in stale));

  data['uni-live-campaigns'].complete = false;
  poll(1, url + 'ingest');
  const failure = await read();
  assert.doesNotMatch(fs.readFileSync(file('server/live.json'), 'utf8'), /784512366521345|276415663123/);
  assert.ok(failure.meta.error && Number.isFinite(Date.parse(failure.meta.failedAt)));
  assert.equal(failure.meta.updatedAt, source);
  assert.deepEqual(failure.planSnapshots, stale.planSnapshots);
  const daily = await (await fetch(url + 'live?day=' + stale.meta.day)).json();
  assert.deepEqual(daily, remotelyRead);
  data['uni-live-campaigns'].complete = true;
  data['heat-tasks'].complete = true;
  poll(0, url + 'ingest');
  const recovered = await read();
  assert.equal(recovered.meta.error, undefined);
  assert.equal(recovered.meta.sections.heat.status, 'ok');
});

test('Windows 同 CDP 复用既有身份限制，环境变量优先；不同 CDP 不注入，账号异常优先退出', t => {
  const { data, poll, file } = fixture(t, false);
  const cdp = 'http://127.0.0.1:9224';
  fs.writeFileSync(file('mock-windows.mjs'), `
    import fs from 'node:fs';
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const read = fs.readFileSync;
    const exists = fs.existsSync;
    const virtual = p => String(p).replaceAll(String.fromCharCode(92), '/').startsWith('C:/live-ops-workspace/');
    fs.existsSync = p => virtual(p) ? String(p).endsWith('limits.json') : exists(p);
    fs.readFileSync = (p, ...opts) => virtual(p) ? JSON.stringify({account:{
      cdp_endpoint: '${cdp}', expect_aavid: '111222', expect_shop_id: '333444'
    }}) : read(p, ...opts);
  `);
  const preload = ['--import', pathToFileURL(file('mock-windows.mjs')).href];
  for (const [endpoint, env, expected] of [
    [cdp + '/', {}, ['111222', '333444']],
    [cdp, { DY_EXPECT_AAVID: '', DY_EXPECT_SHOP_ID: '444555' }, ['', '444555']],
    [cdp, { DY_EXPECT_SHOP_ID: '444555' }, ['111222', '444555']],
    ['http://127.0.0.1:9333', {}, [null, null]],
  ]) {
    for (const cmd of Object.values(data)) cmd.expected = expected;
    poll(0, '', { preload, overrides: { LIVE_OPS_WORKSPACE: '', ...env, DY_CDP_ENDPOINT: endpoint } });
  }
  data['heat-tasks'].code = 3;
  data['heating-list'].code = 79;
  poll(79, '', { loop: true });
});

test('占位、禁用和空字符串不假装真实零值，不给出点击率或退款率关停建议', t => {
  const { data, heat, poll } = fixture(t);
  const cells = [
    { value: 0, controlType: 2 }, { value: 0, controlType: null }, { value: 0, valueStr: ' ' },
    { value: 0, valueStr: '－' }, { value: 0, valueStr: ' — ' }, { value: '    ' },
    { value: 0, known: false }, { value: 0, valueStr: null }, { value: 0, controlType: 1, valueStr: '0' },
  ];
  const rows = cells.map((cell, i) => ({
    ...heat, id: String(i + 1), materials: [{ kind: 'video', materialId: '777' }], status: { group: 'running', running: true },
    metrics: { ...heat.metrics, click_cnt_for_roi2_assist: cell, total_pay_order_count_for_roi2_assist: cell,
      total_refund_order_gmv_for_roi2_1h_rate_assist: { ...cell, value: cell.value === 0 ? 0.7 : cell.value } },
  }));
  rows.at(-1).metrics.total_refund_order_gmv_for_roi2_1h_rate_assist = { value: 0, valueStr: '0.00%' };
  for (const name of ['heat-tasks', 'boost-tasks']) Object.assign(data[name], { rows, returned: rows.length, total: rows.length });
  Object.assign(data['heating-list'], { rows: [{ id: '1', metrics: { cost: cells[0], click: cells.at(-1) } }], returned: 1, total: 1 });
  const live = poll();
  const [heating] = live.plans.heating;
  assert.deepEqual([heating.cost, heating.metrics.cost, heating.click, heating.metrics.click.value], [null, null, 0, 0]);
  for (const item of live.chase.dieTou.running.slice(0, -1)) assert.deepEqual([item.clk, item.ord, item.ctr, item.flag], [null, null, null, '']);
  for (const item of live.chase.boost.slice(0, -1)) assert.deepEqual([item.refundRate, item.flag], [null, '']);
  assert.equal(live.chase.boost.at(-1).refundRate, 0);
  assert.equal(live.chase.dieTou.running.at(-1).ctr, 0);
  assert.equal(live.chase.dieTou.running.at(-1).flagLevel, 'danger');
});

test('全域视频、追投和画面按分项保留未知与零，缺值不进入差额和合计', t => {
  const { data, heat, poll } = fixture(t);
  const listings = data['uni-live-campaigns'].listings;
  [listings[0].rows, listings[2].rows] = [listings[2].rows, listings[0].rows];
  for (const l of listings) l.total = l.returned = l.rows.length;
  const video = data['plan-live-videos'];
  const m = { basic_stat_cost_for_roi2_v2: { value: 20 }, additional_delivery_stat_cost_for_roi2_assist: { value: 10 },
    total_pay_order_count_for_roi2: { value: 3 }, live_show_count_for_roi2_v2: { value: 1200 },
    live_watch_count_for_roi2_v2: { value: 50 }, total_pay_order_gmv_include_coupon_for_roi2: { value: 75 } };
  video.rows = [{ materialId: '777', metrics: m }];
  video.returned = video.total = 1;
  video.liveRoom = { overall: { costYuan: 300, payOrderCount: 5, payOrderGmvYuan: 100, netOrderAmountYuan: 50 } };
  heat.materials = [{ kind: 'video', materialId: '777' }];
  heat.metrics.total_pay_order_count_for_roi2_assist = { known: false, value: 0 };
  const unknown = poll();
  for (const row of [unknown.videoMain[0], unknown.videoAssist[0]]) {
    assert.deepEqual([row.clk, row.ctr, row.ord, row.cpa, row.gmv, row.netGmv, row.roi], Array(7).fill(null));
  }
  const [room, material] = unknown.overviewRows.slice(2, 4);
  assert.deepEqual([room.cost, room.ord, room.gmv, room.netRoi], [null, null, null, null]);
  assert.deepEqual([material.cost, material.ord, material.gmv, material.netRoi], [20, null, null, null]);

  video.liveRoom.assist = { costYuan: 100, payOrderCount: 0, payOrderGmvYuan: 25, netOrderAmountYuan: 0 };
  heat.metrics.click_cnt_for_roi2_assist = { value: 0 };
  heat.metrics.total_pay_order_count_for_roi2_assist = { value: 2 };
  m.additional_delivery_total_pay_order_count_for_roi2_assist = { value: 0 };
  m.additional_delivery_total_pay_order_gmv_include_coupon_for_roi2_assist = { value: 25 };
  m.total_order_settle_amount_for_roi2_1h = { value: 50 };
  m.additional_delivery_total_order_settle_amount_for_roi2_1h_assist = { value: 0 };
  const known = poll();
  assert.deepEqual(known.overviewRows.slice(2, 4).map(r => [r.cost, r.ord, r.gmv, r.netRoi]), [[200, 5, 75, 0.25], [20, 3, 50, 2.5]]);
  const [main] = known.videoMain, [assist] = known.videoAssist;
  assert.deepEqual([main.show, main.clk, main.click, main.watch, assist.ord, assist.clk, assist.click, assist.watch,
    assist.netGmv], [200, null, null, null, 0, 0, 0, null, 0]);
  m.basic_stat_cost_for_roi2_v2 = { value: 0, controlType: 0 };
  assert.equal(poll().videoMain[0].cost, null);
});

function pairFixture(t) {
  const fixtureData = fixture(t);
  const { data, plan, day } = fixtureData;
  const views = data['uni-live-campaigns'].listings;
  const active = { deliveryTypeName: 'DeliveryOk', switch: 'on', delivery: '投放中' };
  const paused = { deliveryTypeName: 'Disable', switch: 'off', delivery: '已暂停' };
  const setMetrics = (p, costYuan, orders, gmv, net) => {
    p.stats = {
      overall: { costYuan, payOrderCount: orders, payOrderGmvYuan: gmv, payRoi: costYuan && gmv / costYuan,
        netRoi: costYuan && net / costYuan },
      basic: { costYuan },
      overallMarketing: { overall: { costYuan, settleAmountYuan: net, roi: costYuan && net / costYuan } },
    };
  };
  const volume = { ...structuredClone(plan), id: '22', smartBidType: 7, budgetYuan: 900, dailyDeliveryHours: '6',
    dailyDeliverySeconds: 21600, status: active };
  setMetrics(volume, 50, 2, 300, 250);
  plan.status = paused;
  plan.smartBidType = 0;
  setMetrics(plan, 0, 0, 0, 0);
  Object.assign(views[3], { rows: [volume], returned: 1, total: 1 });
  const video = data['plan-live-videos'];
  const makeVideo = (planId, cost) => ({ ...video, planId, returned: 1, total: 1, rows: [
    { materialId: '7788990011223344556', title: '同名短视频', status: { text: '投放中' },
      overall: { costYuan: cost, liveShowCount: 350, liveWatchCount: 55, payOrderCount: 2, netOrderCount: 1,
        payOrderGmvYuan: 300, netOrderAmountYuan: 250, payRoi: 10, netRoi: 8.33, refundRatePercent: 16.67 } },
  ], liveRoom: { overall: { costYuan: 20, liveShowCount: 500, liveWatchCount: 50 } } });
  const videos = { 21: makeVideo('21', 0), 22: makeVideo('22', 30) };
  data['plan-live-videos'] = { byPlan: videos };
  const setTime = time => {
    const readAt = day + 'T' + time + ':00.000Z';
    data['uni-live-campaigns'].readAt = readAt;
    for (const source of Object.values(videos)) source.readAt = readAt;
  };
  setTime('03:00');
  Object.assign(data['heating-list'], { status: 'all-including-deleted', rows: [{ id: '71', metrics: { cost: 45 } }, { id: '72', metrics: { cost: 55 } }], total: 2, returned: 2 });
  return { ...fixtureData, views, videos, volume, active, paused, setMetrics, setTime };
}

test('切换主计划时复用本轮另一计划的全量任务，身份与原始指标只存本机，切账号不沿用旧模块', t => {
  const { poll, file, data, day, read } = pairFixture(t);
  const overrides = { DY_EXPECT_AAVID: '91110001', DY_EXPECT_SHOP_ID: '92220002' };
  const row = {
    name: '任务', status: { group: 'paused' }, durationHours: 1.5, startTime: 100, endTime: 5500,
    materials: [{ kind: 'video', materialId: '12345', invalid: false }],
    metrics: { stat_cost_for_roi2_assist: { value: 0 }, show_cnt_for_roi2_assist: { value: 18 },
      click_cnt_for_roi2_assist: { value: 3, known: false }, total_prepay_and_pay_order_roi2_assist: { value: 4.5 } },
  };
  const tasks = data['heat-tasks'];
  Object.assign(tasks, { rows: Array.from({ length: 531 }, (_, i) => ({ ...row, id: String(1000 + i) })),
    returned: 531, total: 531, materialsComplete: true, filterIds: [], moduleErrors: [],
    notes: ['返回完整', { moduleErrors: [], statsMissing: false }] });
  const snap = poll(0, '', { overrides });
  assert.equal(snap.meta.planId, '22');
  assert.equal(snap.recap.main.aavid, overrides.DY_EXPECT_AAVID);
  const other = snap.recaps['21'];
  assert.equal(other.main.aavid, overrides.DY_EXPECT_AAVID);
  assert.equal(other.main.shopId, overrides.DY_EXPECT_SHOP_ID);
  assert.equal(other.main.主计划.id, '21');
  assert.equal(other.tasks.planId, '21');
  assert.equal(other.tasks.rows.length, 531);
  assert.deepEqual(other.tasks.notes, tasks.notes);
  assert.deepEqual(other.tasks.filterIds, []);
  assert.deepEqual(other.tasks.moduleErrors, []);
  assert.deepEqual(other.tasks.rows.at(-1), { ...row, id: '1530', materialsComplete: true, metrics: {
    stat_cost_for_roi2_assist: 0, show_cnt_for_roi2_assist: 18, click_cnt_for_roi2_assist: null,
    total_prepay_and_pay_order_roi2_assist: 4.5 } });
  assert.equal(fs.readFileSync(file('calls'), 'utf8').split('\n').filter(l => l.includes('heat-tasks')).length, 1);
  assert.doesNotMatch(JSON.stringify(read('daily/' + day + '.json')), /91110001|92220002|recaps/);
  tasks.code = 1;
  const changed = poll(0, '', { overrides: { ...overrides, DY_EXPECT_SHOP_ID: '93330003' } });
  assert.equal(changed.recaps['21'].tasks.status, 'error');
  assert.deepEqual(changed.recaps['21'].tasks.rows, []);
  assert.equal(changed.recaps['21'].sections.heat.readAt, null);
});

test('仅零消耗零成交的失效挂载可按剩余有效项识别，保留原始明细且不误分历史数据', t => {
  const { poll, heat, data } = fixture(t);
  const valid = { materialId: '123', kind: 'video', invalid: false };
  const old = { materialId: '456', kind: 'video', invalid: true };
  const base = { stat_cost_for_roi2_assist: 0, total_pay_order_count_for_roi2_assist: 0,
    total_pay_order_gmv_include_coupon_for_roi2_assist: 0 };
  const changes = [{}, { stat_cost_for_roi2_assist: 1 }, { total_pay_order_count_for_roi2_assist: 1 },
    { total_pay_order_gmv_include_coupon_for_roi2_assist: 10 }, { total_order_settle_amount_for_roi2_1h_assist: 2 },
    { total_pay_order_count_for_roi2_assist: { value: 0, known: false } }];
  const rows = changes.map((change, i) => ({ ...heat, id: String(i + 1), materials: [old, valid, old], metrics: { ...base, ...change } }));
  for (const materials of [[old], [old, { ...valid, invalid: null }], [old, valid, { kind: 'room', invalid: false }],
    [old, { ...valid, materialId: null }], [old, valid]]) {
    rows.push({ ...heat, id: String(rows.length + 1), materials, metrics: base });
  }
  Object.assign(data['heat-tasks'], { rows, total: rows.length, returned: rows.length, missingMaterialIds: ['11'] });
  const result = poll();
  assert.deepEqual(result.chase.dieTou.running.map(r => [r.id, r.materialIds]), [['1', ['123']]]);
  assert.equal(result.chase.unknown.running.length, rows.length - 1);
  assert.deepEqual(result.recap.tasks.rows[0].materials, rows[0].materials);
  assert.equal(result.recap.tasks.rows[0].materialsComplete, true);
  assert.ok(result.recap.tasks.rows.slice(1).every(r => r.materialsComplete === false));
  assert.equal(result.recap.tasks.materialsComplete, false);
});

test('全域基础与追投分别保留支付和净成交 ROI，缺失或无消耗不能冒充真实零', t => {
  const { poll, plan, data } = fixture(t);
  const views = data['uni-live-campaigns'].listings;
  Object.assign(views[0], { rows: [plan], returned: 1, total: 1 });
  Object.assign(views[2], { rows: [], returned: 0, total: 0 });
  const metrics = {
    basic_stat_cost_for_roi2_v2: 10, additional_delivery_stat_cost_for_roi2_assist: 5,
    total_pay_order_gmv_include_coupon_for_roi2: 75, additional_delivery_total_pay_order_gmv_include_coupon_for_roi2_assist: 30,
    total_order_settle_amount_for_roi2_1h: 50, additional_delivery_total_order_settle_amount_for_roi2_1h_assist: 10,
  };
  const rows = [{ materialId: '111', metrics }, { materialId: '222', metrics: { basic_stat_cost_for_roi2_v2: 0 } }];
  Object.assign(data['plan-live-videos'], { rows, total: rows.length, returned: rows.length });
  const { videoMain, videoAssist } = poll();
  assert.deepEqual(videoMain.map(r => [r.payRoi, r.roi]), [[4.5, 4], [null, null]]);
  assert.deepEqual(videoAssist.map(r => [r.payRoi, r.roi]), [[6, 2]]);
});

test('仅放量和零计划可发布，放量不发调控请求，区分缺指标、真实零与不支持', t => {
  const { poll, file, views, volume } = pairFixture(t);
  Object.assign(views[2], { rows: [], total: 0, returned: 0 });
  delete volume.stats.basic.costYuan;
  const one = poll();
  assert.deepEqual(fs.readFileSync(file('calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line)[0]).sort(),
    ['heating-list', 'plan-live-videos', 'uni-live-campaigns']);
  assert.equal(one.meta.bid, 'nobid');
  assert.equal(one.meta.roi2Goal, null);
  assert.equal(one.meta.dailyDeliveryHours, '6');
  assert.equal(one.meta.budgetYuan, 900);
  assert.equal(one.plans.main[0].isDelivering, true);
  assert.equal(one.meta.basicCost, null);
  assert.equal(one.mainCostTimeline[0].totalCost, 50);
  for (const k of ['heat', 'search', 'boost']) assert.equal(one.meta.sections[k].status, 'unsupported');
  assert.equal(one.overviewRows[4].cost, null);
  assert.equal(one.overviewRows[7].ord, null);
  assert.equal(one.recap.tasks.status, 'unsupported');
  assert.equal(one.recap.main.主计划.roi2Goal, null);
  assert.equal(one.recap.main.主计划.bid, 'nobid');
  const row = one.videoMain[0];
  assert.equal(row.statusName, '正常');
  assert.equal(row.materialId, '7788990011223344556');
  assert.deepEqual([row.cost, row.share, row.show, row.watch, row.click, row.ord, row.netOrd, row.gmv, row.netGmv,
    row.payRoi, row.roi, row.refundRate], [30, 60, 350, 55, null, 2, 1, 300, 250, 10, 8.33, 16.67]);
  assert.deepEqual([one.liveRoomCpm.cost, one.liveRoomCpm.share], [20, 40]);
  Object.assign(views[3], { rows: [], total: 0, returned: 0 });
  const empty = poll();
  assert.deepEqual(empty.plans.main, []);
  assert.deepEqual(empty.planSnapshots, {});
  assert.deepEqual(empty.daySummaries, {});
  assert.equal(empty.meta.cost, null);
  assert.equal(empty.plans.heating.length, 2);
});

test('同日放量转控本、显式指定、双停及再投时按完整计划 ID 延续各自曲线与复盘，当日只取两份累计值', t => {
  const { poll, file, read, day, volume, plan, videos, setTime, setMetrics, active, paused } = pairFixture(t);
  const first = poll();
  assert.equal(first.meta.planId, '22');
  assert.deepEqual(first.daySummaries['40'].planIds, ['21', '22']);
  assert.equal(first.daySummaries['40'].cost, 50);
  assert.equal(first.plans.heating.length, 2);
  assert.equal(first.meta.sections.heating.status, 'ok');
  assert.equal(first.planSnapshots['21'].meta.cost, 0);
  assert.equal(first.planSnapshots['21'].videoMain[0].cost, 0);
  assert.equal(first.planSnapshots['22'].meta.isDelivering, true);
  assert.equal(first.planSnapshots['22'].meta.roi2Goal, null);

  plan.status = active;
  volume.status = { ...active, switch: 'off' };
  setMetrics(plan, 25, 1, 150, 125);
  videos[21].rows[0].overall.costYuan = 15;
  setTime('03:15');
  const second = poll();
  assert.equal(second.meta.planId, '21');
  assert.equal(second.meta.roi2Goal, 4);
  assert.equal(second.planSnapshots['22'].meta.isDelivering, false);
  const summary = second.daySummaries['40'];
  assert.deepEqual([summary.cost, summary.ord, summary.gmv, summary.netGmv, summary.payRoi, summary.netRoi],
    [75, 3, 450, 375, 6, 5]);
  assert.deepEqual(summary.mainCostTimeline.map(x => x.totalCost), [50, 75]);
  assert.deepEqual(second.mainCostTimeline.map(x => x.totalCost), [0, 25]);
  assert.deepEqual(second.videoMain[0].timeline.map(x => x.cost), [0, 15]);
  assert.deepEqual(second.planSnapshots['22'].videoMain[0].timeline.map(x => x.cost), [30, 30]);
  assert.equal(second.recaps['21'].videos.rows[0].overall.costYuan, 15);
  assert.equal(second.recaps['22'].videos.rows[0].overall.costYuan, 30);
  const pinned = poll(0, '', { overrides: { QC_PLAN_ID: '22' } });
  assert.equal(pinned.meta.planId, '22');
  assert.equal(pinned.meta.isDelivering, false);
  assert.equal(pinned.planSnapshots['21'].meta.isDelivering, true);
  assert.equal(pinned.daySummaries['40'].mainCostTimeline.length, 2);

  plan.status = paused;
  volume.status = paused;
  setTime('03:30');
  const stopped = poll();
  assert.equal(stopped.plans.main.some(r => r.isDelivering), false);
  assert.equal(stopped.daySummaries['40'].cost, 75);
  assert.deepEqual(stopped.planSnapshots['21'].mainCostTimeline.map(x => x.totalCost), [0, 25, 25]);
  volume.status = active;
  setTime('03:45');
  setMetrics(volume, 60, 2, 300, 250);
  videos[22].rows[0].overall.costYuan = 40;
  const resumed = poll();
  assert.deepEqual(resumed.mainCostTimeline.map(x => x.totalCost), [50, 50, 50, 60]);
  assert.deepEqual(resumed.videoMain[0].timeline.map(x => x.cost), [30, 30, 30, 40]);
  assert.equal(resumed.daySummaries['40'].cost, 85);
  const daily = read('daily/' + day + '.json');
  assert.deepEqual(daily.planSnapshots, resumed.planSnapshots);
  assert.ok(!('recaps' in daily || 'recap' in daily));
  const commands = fs.readFileSync(file('calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  assert.equal(commands.filter(([cmd]) => cmd === 'heating-list').length, 5);
  assert.equal(commands.filter(args => args.includes('22') && args[0] !== 'plan-live-videos').length, 0);
});

test('双停冷启动保留两条计划的素材，达人之间的累计值、同名素材与异常缓存相互隔离', t => {
  const { poll, volume, paused, views, videos, setTime } = pairFixture(t);
  volume.status = paused;
  volume.stats.overall.costYuan = 0;
  const initial = poll();
  assert.deepEqual(Object.keys(initial.planSnapshots), ['21', '22']);
  assert.equal(initial.plans.main.some(p => p.isDelivering), false);
  volume.aweme.id = '51';
  volume.stats.overall.costYuan = 10;
  setTime('03:10');
  videos[22].complete = false;
  const next = poll();
  assert.equal(next.daySummaries['51'].cost, 10);
  assert.equal(next.daySummaries['40'].cost, 0);
  assert.equal(next.meta.sections.videos.status, 'error');
  assert.equal(next.meta.sections.videos.readAt, null);
  assert.deepEqual(next.videoMain, []);
  assert.deepEqual(next.mainCostTimeline.map(r => r.totalCost), [10]);
  const extra = structuredClone(volume);
  extra.id = '23';
  views[3].rows.push(extra);
  views[3].total = views[3].returned = 2;
  videos[22].complete = true;
  videos[23] = { ...videos[22], planId: '23' };
  setTime('03:20');
  const ambiguous = poll();
  for (const planId of ['22', '23']) {
    const snap = ambiguous.planSnapshots[planId];
    assert.deepEqual(snap.videoMain, []);
    assert.match(snap.meta.sections.videos.message, /无法按计划/);
    assert.equal(snap.liveRoomCpm.cost, 20);
    assert.deepEqual(ambiguous.recaps[planId].videos.rows, []);
  }
});

test('仅乘方控本暂停仍采素材，房间由占位值转有效再下播保持当天趋势，跨天重新开始', t => {
  const { data, views, videos, plan, active, paused, setMetrics, setTime, poll } = pairFixture(t);
  Object.assign(views[3], { rows: [], total: 0, returned: 0 });
  plan.room.id = '0';
  const first = poll();
  assert.equal(first.meta.planId, '21');
  assert.equal(first.meta.isDelivering, false);
  assert.equal(first.videoMain.length, 1);
  setTime('03:15');
  plan.room.id = '99';
  plan.status = active;
  setMetrics(plan, 30, 1, 100, 80);
  videos[21].rows[0].overall.costYuan = 10;
  const running = poll();
  assert.deepEqual(running.mainCostTimeline.map(pt => pt.totalCost), [0, 30]);
  assert.deepEqual(running.videoMain[0].timeline.map(pt => pt.cost), [0, 10]);
  setTime('03:30');
  plan.room = null;
  plan.status = paused;
  const stopped = poll();
  assert.deepEqual(stopped.mainCostTimeline.map(pt => pt.totalCost), [0, 30, 30]);
  assert.deepEqual(stopped.videoMain[0].timeline.map(pt => pt.cost), [0, 10, 10]);
  for (const source of [...Object.values(data), videos[21]]) {
    if (source.window) for (const key of Object.keys(source.window)) source.window[key] = '2026-12-20';
    if (source.readAt) source.readAt = '2026-12-20T02:00:00.000Z';
    if (source.day) source.day = '2026-12-20';
    if (source.date) source.date = '2026-12-20';
  }
  setMetrics(plan, 0, 0, 0, 0);
  videos[21].rows[0].overall.costYuan = 0;
  const fresh = poll();
  assert.deepEqual(fresh.mainCostTimeline.map(pt => pt.totalCost), [0]);
  assert.deepEqual(fresh.videoMain[0].timeline.map(pt => pt.cost), [0]);
  assert.deepEqual(fresh.daySummaries['40'].mainCostTimeline.map(pt => pt.totalCost), [0]);
  assert.equal(fresh.daySummaries['40'].cost, 0);
});

test('平台分时按素材和时段独立保留，零与缺失不同，不接受错日、错素材、重行和缺页，空表真实清除', t => {
  const { poll, views, videos, setTime, day } = pairFixture(t);
  Object.assign(views[2], { rows: [], total: 0, returned: 0 });
  const video = videos[22];
  const row = { materialId: video.rows[0].materialId, hour: day + ' 10:00', costYuan: 13.58 };
  video.hourly = { status: 'ok', complete: true, rows: [row, { ...row, hour: day + ' 08:00', costYuan: 0 },
    { ...row, hour: day + ' 09:00', costYuan: null }] };
  const first = poll();
  const expected = [{ time: '08:00', cost: 0 }, { time: '09:00', cost: null }, { time: '10:00', cost: 13.58 }];
  assert.deepEqual(first.videoMain[0].hourly, expected);
  assert.equal(first.meta.sections.hourly.status, 'ok');
  for (const [i, patch] of [
    { rows: [row, row] }, { rows: [{ ...row, materialId: '9999' }] },
    { rows: [{ ...row, hour: '2026-12-18 09:00' }] }, { complete: false, status: 'error', rows: [] },
  ].entries()) {
    video.hourly = { status: 'ok', complete: true, ...patch };
    setTime('04:0' + i);
    video.rows[0].overall.costYuan++;
    const failed = poll();
    assert.equal(failed.meta.sections.hourly.status, 'error');
    assert.equal(failed.meta.sections.hourly.readAt, first.meta.sections.hourly.readAt);
    assert.equal(failed.meta.sections.videos.status, 'ok');
    assert.equal(failed.videoMain[0].cost, video.rows[0].overall.costYuan);
    assert.deepEqual(failed.videoMain[0].hourly, expected);
  }
  video.hourly = { complete: true, status: 'empty', rows: [] };
  const last = poll();
  assert.equal(last.meta.sections.hourly.status, 'empty');
  assert.deepEqual(last.videoMain[0].hourly, []);
});

test('整点按北京时间，工作区迁移后身份与短号同时生效，净成交不靠 ROI 反推', t => {
  const { data, heat, poll, file, write, day } = fixture(t, false);
  fs.mkdirSync(file('sessions'));
  write('limits.json', { account: { cdp_endpoint: 'http://127.0.0.1:9', expect_aavid: '2222', expect_shop_id: '3333' }, runtime: {} });
  write('sessions/' + day + '-index.json', { map: { 1: 8 }, retired: [] });
  for (const cmd of Object.values(data)) cmd.expected = ['2222', '3333'];
  data['uni-live-campaigns'].readAt = day + 'T02:02:00Z';
  heat.metrics.total_prepay_and_pay_settle_roi2_1h_assist = { value: 2 };
  const overrides = { TZ: 'Asia/Kathmandu', LIVE_OPS_WORKSPACE: file('.') };
  const fresh = poll(0, '', { overrides });
  assert.deepEqual(fresh.hourlyRatio.map(x => x.hour), ['10:00', '当前']);
  assert.equal(fresh.chase.unknown.running[0].shortNo, 8);
  assert.equal(fresh.chase.unknown.netGmv, null);
  assert.equal(fresh.overviewRows[4].netRoi, null);
  data['uni-live-campaigns'].readAt = day + 'T03:15:00Z';
  const next = poll(0, '', { overrides });
  assert.deepEqual(next.hourlyRatio.map(x => x.hour), ['10:00', '当前']);
  for (const cmd of Object.values(data)) cmd.expected = ['2222', '4444'];
  const other = poll(0, '', { overrides: { ...overrides, DY_EXPECT_SHOP_ID: '4444' } });
  assert.equal(other.chase.unknown.running[0].shortNo, null);
});

test('坏流水留档并恢复记录，老流水归档并且另一个采集者不改快照', t => {
  const { write, read, poll, file, plan } = fixture(t);
  poll();
  fs.writeFileSync(file('ops-log.json'), '{');
  plan.roi2Goal = 5;
  const latest = poll();
  assert.equal(latest.opsLog.length, 1);
  const names = () => fs.readdirSync(file('.'));
  assert.equal(fs.readFileSync(file(names().find(n => n.startsWith('ops-log.json.corrupt-'))), 'utf8'), '{');
  write('ops-log.json', Array.from({ length: 5001 }, (_, i) => ({ day: '2026-12-15', text: String(i) })));
  poll();
  assert.equal(read('ops-log.json').length, 5000);
  assert.equal(read(names().find(n => n.startsWith('ops-history-')))[0].text, '5000');
  const before = read('live.json');
  fs.mkdirSync(file('.collector.lock'));
  write('.collector.lock/' + process.pid, {});
  poll(1);
  assert.deepEqual(read('live.json'), before);
  assert.ok(fs.existsSync(file('.collector.lock/' + process.pid)));
});

test('禁止非加密上报，内网仅允许已连接的指定对端并绑定隧道源地址', t => {
  const { poll, file } = fixture(t);
  const record = file('transmissions');
  // 替换两种网络出口和系统查询，整个用例不接触外部主机。
  fs.writeFileSync(file('transport.mjs'), `
    import fs from 'node:fs';
    import { EventEmitter } from 'node:events';
    import { syncBuiltinESMExports } from 'node:module';
    import http from 'node:http';
    import cp from 'node:child_process';
    import os from 'node:os';
    import { promisify } from 'node:util';
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const mode = process.env.MODE;
    const save = value => fs.appendFileSync(${JSON.stringify(record)}, value + '\\n');
    const execFile = cp.execFile;
    cp.execFile = (...args) => execFile(...args);
    cp.execFile[promisify.custom] = async () => ({ stdout: JSON.stringify({
      BackendState: mode === 'stopped' ? 'Stopped' : 'Running',
      Self: { Online: true, TailscaleIPs: ['100.64.0.1'] },
      Peer: { a: { Online: mode !== 'offline', TailscaleIPs: ['100.64.0.2'] } }
    }) });
    os.networkInterfaces = () => ({ [mode === 'missing' ? 'Ethernet' : 'Tailscale']: [{ address: '100.64.0.1' }] });
    http.request = (url, opts, done) => {
      const req = new EventEmitter();
      req.end = () => {
        save('隧道 ' + opts.localAddress + ' ' + opts.agent);
        done({ resume() {}, statusCode: 302 });
      };
      return req;
    };
    globalThis.fetch = async (_, opts) => { save('常规 ' + opts.redirect); return {status: 200}; };
    syncBuiltinESMExports();
  `);
  const run = (url, MODE = 'normal') => poll(0, url, { overrides: { MODE }, preload: ['--import', pathToFileURL(file('transport.mjs')).href] });
  for (const mode of ['offline', 'missing', 'stopped']) run('http://100.64.0.2/', mode);
  run('http://100.64.0.3/');
  run('http://example.invalid/');
  assert.ok(!fs.existsSync(record));
  run('http://100.64.0.2/');
  run('https://example.invalid/');
  run('http://127.0.0.1/');
  assert.deepEqual(fs.readFileSync(record, 'utf8').trim().split('\n'), ['隧道 100.64.0.1 false', '常规 error', '常规 error']);
});

test('账号缺失或仅有单个标识时不允许继承追投，分区异常只更新实时页面', t => {
  const { poll, data, read, day } = fixture(t, false);
  for (const overrides of [{}, { DY_EXPECT_AAVID: '1111' }, { DY_EXPECT_SHOP_ID: '2222' }]) {
    data['heat-tasks'].complete = true;
    const good = poll(0, '', { overrides });
    assert.equal(good.recap.tasks.rows.length, 1);
    const daily = 'daily/' + day + '.json';
    const last = read(daily);
    data['heat-tasks'].complete = false;
    const current = poll(0, '', { overrides });
    assert.equal(current.meta.sections.heat.status, 'error');
    assert.equal(current.meta.sections.heat.readAt, null);
    assert.deepEqual(current.recap.tasks.rows, []);
    assert.deepEqual(read(daily), last);
  }
});

test('锁公布时已带进程号，过期空锁和退出进程可回收，新空锁不可抢占', t => {
  const { poll, file } = fixture(t);
  const lock = file('.collector.lock');
  fs.mkdirSync(lock);
  assert.equal(poll(1), null);
  fs.utimesSync(lock, new Date(0), new Date(0));
  fs.writeFileSync(file('watch-lock.mjs'), `
    import fs from 'node:fs';
    import path from 'node:path';
    import assert from 'node:assert/strict';
    const rename = fs.renameSync;
    fs.renameSync = (src, dst) => {
      if (path.basename(dst) === '.collector.lock') {
        assert.deepEqual(fs.readdirSync(src), [String(process.pid)]);
        fs.writeFileSync(path.join(process.env.DASHBOARD_DATA_DIR, 'published'), '');
      }
      return rename(src, dst);
    };
  `);
  poll(0, '', { preload: ['--import', pathToFileURL(file('watch-lock.mjs')).href] });
  assert.ok(fs.existsSync(file('published')));
  assert.ok(!fs.existsSync(lock));
  const { pid } = spawnSync(process.execPath, ['-e', '']);
  fs.mkdirSync(lock);
  fs.writeFileSync(path.join(lock, String(pid)), '');
  poll();
  assert.ok(!fs.existsSync(lock));
});

test('换店后两次空轮均不继承原店日档的视频，原完整日档仍可用', t => {
  const { plan, data, poll, read, day } = fixture(t);
  const listings = data['uni-live-campaigns'].listings;
  [listings[0].rows, listings[2].rows] = [listings[2].rows, listings[0].rows];
  for (const listing of listings) listing.returned = listing.total = listing.rows.length;
  Object.assign(data['plan-live-videos'], { rows: [{ materialId: '888', metrics: {} }], returned: 1, total: 1 });
  const first = poll();
  assert.equal(first.videoMain.length, 1);
  const path = 'daily/' + day + '.json';
  const daily = read(path);
  plan.status.deliveryTypeName = 'Disable';
  plan.stats.overall.costYuan = 0;
  data['heating-list'].complete = false;
  for (let i = 0; i < 2; i++) {
    const current = poll(0, '', { overrides: { DY_EXPECT_SHOP_ID: '33330000' } });
    assert.equal(current.meta.sections.heating.status, 'error');
    assert.deepEqual(current.videoMain, []);
    assert.deepEqual(read(path), daily);
  }
});

test('回收空锁后另一个进程抢先持锁，本轮退出且不清理对方目录', t => {
  const { poll, file } = fixture(t);
  const lock = file('.collector.lock');
  fs.mkdirSync(lock);
  fs.utimesSync(lock, new Date(0), new Date(0));
  fs.writeFileSync(file('race.mjs'), `
    import fs from 'node:fs';
    import path from 'node:path';
    const rename = fs.renameSync;
    fs.renameSync = (src, dst) => {
      if (path.basename(dst) === '.collector.lock') {
        const rival = fs.mkdtempSync(dst + '.');
        fs.writeFileSync(path.join(rival, String(process.ppid)), '');
        rename(rival, dst);
      }
      return rename(src, dst);
    };
  `);
  assert.equal(poll(1, '', { preload: ['--import', pathToFileURL(file('race.mjs')).href] }), null);
  assert.deepEqual(fs.readdirSync(lock), [String(process.pid)]);
  assert.ok(!fs.existsSync(file('calls')));
});

test('停播和后续告警的上报正文均不包含本机账号', t => {
  const { data, poll, file } = fixture(t);
  Object.assign(data['uni-live-campaigns'].listings[2], { rows: [], total: 0, returned: 0 });
  fs.writeFileSync(file('capture.mjs'), `
    import fs from 'node:fs';
    import path from 'node:path';
    import { gunzipSync } from 'node:zlib';
    globalThis.fetch = async (_, opts) => {
      fs.appendFileSync(path.join(process.env.DASHBOARD_DATA_DIR, 'payload'), gunzipSync(opts.body) + '\\n');
      return { status: 200 };
    };
  `);
  const run = status => poll(status, 'http://127.0.0.1:9/', {
    preload: ['--import', pathToFileURL(file('capture.mjs')).href],
  });
  assert.ok(run(0).recapAccount);
  data['uni-live-campaigns'].complete = false;
  run(1);
  const body = fs.readFileSync(file('payload'), 'utf8');
  assert.equal(body.trim().split('\n').length, 2);
  assert.doesNotMatch(body, /recapAccount|11110000|22220000/);
});

// 只在采集子进程中模拟文件系统竞争，平台读取仍走临时目录里的假 CLI。
function lockFault(file, body) {
  const script = file('lock-fault.mjs');
  fs.writeFileSync(script, `
    import fs from 'node:fs';
    import path from 'node:path';
    const dir = process.env.DASHBOARD_DATA_DIR;
    const lock = path.join(dir, '.collector.lock');
    const mine = path.join(lock, String(process.pid));
    const rival = path.join(lock, String(process.ppid));
    const { unlinkSync, rmdirSync, renameSync } = fs;
    const fail = code => { throw Object.assign(new Error(code), { code }); };
    ${body}
  `);
  return ['--import', pathToFileURL(script).href];
}

test('释放采集锁和写告警同时失败时仍按原码停止，不重试账号异常', t => {
  for (const code of [76, 77, 79]) {
    const { file, poll, data } = fixture(t);
    const initial = poll();
    data['uni-live-campaigns'].code = code;
    const preload = lockFault(file, `
      fs.renameSync = (src, dst) => dst === path.join(dir, 'live.json') ? fail('EIO') : renameSync(src, dst);
      fs.unlinkSync = p => p === mine ? fail('EPERM') : unlinkSync(p);
    `);
    const result = poll(code, '', { preload, loop: true, stderr: /采集告警更新失败.*EIO[\s\S]*释放采集锁失败.*EPERM/ });
    assert.deepEqual(result, initial);
  }
});

test('本轮释放标记失败，下轮可回收自己未清掉的标记，并能正常停止', t => {
  const { file, poll } = fixture(t);
  const preload = lockFault(file, `
    fs.unlinkSync = p => {
      if (p !== mine) return unlinkSync(p);
      fs.unlinkSync = unlinkSync;
      const reply = path.join(dir, 'reply.json');
      fs.writeFileSync(reply, JSON.stringify({ 'uni-live-campaigns': { code: 79 } }));
      fail('EPERM');
    };
  `);
  poll(79, '', { preload, loop: true, overrides: { QC_POLL_SECONDS: '1' }, stderr: /释放采集锁失败.*EPERM/ });
  assert.ok(!fs.existsSync(file('.collector.lock')));
});

test('过期锁同时被回收，目录已消失时继续原子抢锁，已有新持有者时退出', t => {
  for (const rival of [true, false]) {
    const { file, poll } = fixture(t);
    const lock = file('.collector.lock');
    fs.mkdirSync(lock);
    fs.utimesSync(lock, new Date(0), new Date(0));
    const preload = lockFault(file, `
      fs.rmdirSync = p => {
        if (p !== lock) return rmdirSync(p);
        fs.rmdirSync = rmdirSync;
        rmdirSync(lock);
        if (!${rival}) fail('ENOENT');
        fs.mkdirSync(lock);
        fs.writeFileSync(rival, '');
        fail('ENOTEMPTY');
      };
    `);
    if (rival) {
      assert.equal(poll(1, '', { preload, stderr: /已有采集进程占用/ }), null);
      assert.deepEqual(fs.readdirSync(lock), [String(process.pid)]);
      assert.ok(!fs.existsSync(file('calls')));
    } else {
      assert.ok(poll(0, '', { preload }).meta.complete);
      assert.ok(!fs.existsSync(lock));
    }
  }
});

test('释放前锁已被替换，只保留新持有者，不把采集成功改成失败', t => {
  const { file, poll } = fixture(t);
  const preload = lockFault(file, `
    fs.renameSync = (src, dst) => {
      if (dst === path.join(dir, 'live.json')) renameSync(mine, rival);
      return renameSync(src, dst);
    };
  `);
  assert.ok(poll(0, '', { preload, stderr: /释放采集锁失败.*ENOENT/ }).meta.complete);
  assert.deepEqual(fs.readdirSync(file('.collector.lock')), [String(process.pid)]);
});

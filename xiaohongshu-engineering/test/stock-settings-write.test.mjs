// `stock-alarm-set` and `stock-rollback-set` (the low-inventory alarm modal and the 库存回补设置 radio) against a simulated platform: the page's snake_case request, the gates the
// page applies (the write gray, the rollback gray), what is read before and after, and a platform that accepts a write without applying it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alarmBody, judgeAlarm, judgeRollback, readAlarmOptions, readRollbackOption, rollbackBody } from '../src/ark/stock-settings-write.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import * as alarmCmd from '../src/commands/stock-alarm-set.mjs';
import * as rollbackCmd from '../src/commands/stock-rollback-set.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const ark = getSite('ark');

/** The simulated platform: the gray table, the alarm (GET and POST), the rollback gray and strategy (read and set). */
function platform({ enable = false, threshold = 0, rollback = true, writeGray = true, readGray = true, inGray = true, ignore = false, answer, lag = 0 } = {}) {
    // `lag`: the reads right after a write still answer the old value (the live platform's cache, 2026-10-09)
    const st = { enable, threshold, rollback, alarmWrites: [], rollbackWrites: [], stale: 0, old: null };
    const handler = (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === 'GET /api/edith/inventory/gray_config') return ok({ config_gray_map: { LOW_INVENTORY_ALARM_READ_GRAY: readGray, LOW_INVENTORY_ALARM_WRITE_GRAY: writeGray, INVENTORY_ROLLBACK_STRATEGY_GRAY: inGray } });
        if (key === 'GET /api/edith/low_inventory_alarm') {
            const shown = st.stale > 0 ? st.old : { enable: st.enable, threshold: st.threshold };
            if (st.stale > 0) st.stale -= 1;
            return ok({ low_inventory_alarm: { low_inventory_alarm_enable: shown.enable, low_inventory_alarm_threshold: shown.threshold } });
        }
        if (key === 'POST /api/edith/low_inventory_alarm') {
            st.alarmWrites.push(r.body);
            if (answer) return answer;
            if (!ignore) { st.old = { enable: st.enable, threshold: st.threshold }; st.stale = lag; st.enable = r.body.low_inventory_alarm_enable; st.threshold = r.body.low_inventory_alarm_threshold; }
            return ok({});
        }
        if (key === 'POST /api/edith/inventory/get_rollback_strategy_gray') return ok({ in_gray: inGray });
        if (key === 'POST /api/edith/inventory/query_rollback_strategy') {
            const shown = st.stale > 0 ? st.old : st.rollback;
            if (st.stale > 0) st.stale -= 1;
            return ok({ rollback_strategy: { rollback_quantity_before_ship: shown } });
        }
        if (key === 'POST /api/edith/inventory/set_rollback_strategy') {
            st.rollbackWrites.push(r.body);
            if (answer) return answer;
            if (!ignore) { st.old = st.rollback; st.stale = lag; st.rollback = r.body.rollback_quantity_before_ship; }
            return ok({});
        }
        throw new Error(`unexpected request ${key}`);
    };
    return { st, handler };
}
const run = async (cmd, opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const paths = (h) => h.seen.map((s) => `${s.method} ${s.pathname}`);

// ════════ the pure parts ════════

test('alarmBody is the page\'s request in snake_case: the switch, and a threshold that is 0 whenever the switch is off; an enabled alarm needs a whole threshold above 0', () => {
    assert.equal(JSON.stringify(alarmBody({ enable: true, threshold: 5 })), '{"low_inventory_alarm_enable":true,"low_inventory_alarm_threshold":5}');
    assert.equal(JSON.stringify(alarmBody({ enable: false })), '{"low_inventory_alarm_enable":false,"low_inventory_alarm_threshold":0}');
    assert.equal(JSON.stringify(alarmBody({ enable: false, threshold: 0 })), '{"low_inventory_alarm_enable":false,"low_inventory_alarm_threshold":0}');
    for (const bad of [{ enable: true }, { enable: true, threshold: 0 }, { enable: true, threshold: -2 }, { enable: true, threshold: 1.5 }, { enable: true, threshold: '5' }, { enable: false, threshold: 5 }, { enable: 'yes', threshold: 5 }]) {
        assert.throws(() => alarmBody(bad), usage, JSON.stringify(bad));
    }
});

test('readAlarmOptions: --enable true|false is required, a threshold is a whole number and is required exactly when turning the alarm on', () => {
    assert.deepEqual(readAlarmOptions({ enable: 'true', threshold: '8' }), { enable: true, threshold: 8 });
    assert.deepEqual(readAlarmOptions({ enable: 'false' }), { enable: false, threshold: undefined });
    assert.deepEqual(readAlarmOptions({ enable: 'false', threshold: '0' }), { enable: false, threshold: undefined }, 'the page saves 0 for an off alarm: a 0 beside --enable false agrees with it');
    for (const bad of [{}, { enable: 'false', threshold: '9' }, { enable: 'maybe', threshold: '1' }, { enable: 'true' }, { enable: 'true', threshold: 'x' }, { enable: 'true', threshold: '1.5' }, { enable: 'true', threshold: '-1' }, { enable: 'true', threshold: '99999999999999999999' }]) {
        assert.throws(() => readAlarmOptions(bad), usage, JSON.stringify(bad));
    }
});

test('judgeAlarm: the write gray off, an unreadable alarm → conflict; the setting already asked → at desired (a disabled alarm is the same whatever threshold it held); else the change', () => {
    const cur = (enabled, threshold) => ({ available: true, enabled, threshold });
    assert.match(judgeAlarm({ current: cur(false, 0), want: { enable: true, threshold: 5 }, writeGray: false }).conflict, /LOW_INVENTORY_ALARM_WRITE_GRAY is off/);
    assert.match(judgeAlarm({ current: { available: false, reason: 'READ gray off' }, want: { enable: true, threshold: 5 }, writeGray: true }).conflict, /cannot be read \(READ gray off\)/);
    assert.deepEqual(judgeAlarm({ current: cur(true, 5), want: { enable: true, threshold: 5 }, writeGray: true }), { atDesired: true, target: { enabled: true, threshold: 5 } });
    assert.deepEqual(judgeAlarm({ current: cur(false, 7), want: { enable: false }, writeGray: true }).atDesired, true, 'off is off');
    assert.equal(judgeAlarm({ current: cur(true, 5), want: { enable: true, threshold: 6 }, writeGray: true }).atDesired, undefined);
    assert.equal(judgeAlarm({ current: cur(true, 5), want: { enable: false }, writeGray: true }).atDesired, undefined);
    assert.equal(judgeAlarm({ current: cur(false, 0), want: { enable: true, threshold: 5 }, writeGray: true }).atDesired, undefined);
});

test('rollbackBody / readRollbackOption / judgeRollback', () => {
    assert.equal(JSON.stringify(rollbackBody({ rollback: false })), '{"rollback_quantity_before_ship":false}');
    assert.throws(() => rollbackBody({ rollback: 'no' }), usage);
    assert.equal(readRollbackOption('true'), true);
    assert.equal(readRollbackOption('false'), false);
    for (const bad of [undefined, 'maybe', '1', '']) assert.throws(() => readRollbackOption(bad), usage, String(bad));
    assert.match(judgeRollback({ inGray: false, current: null, rollback: true }).conflict, /not in the gray/);
    assert.deepEqual(judgeRollback({ inGray: true, current: true, rollback: true }), { atDesired: true });
    assert.deepEqual(judgeRollback({ inGray: true, current: true, rollback: false }), {});
});

test('the registry holds both writes to the page\'s body shape', () => {
    const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(body) });
    const alarm = (b) => () => assertWriteRequest(post('/api/edith/low_inventory_alarm', b), 'inventory.alarm.set');
    assert.equal(alarm({ low_inventory_alarm_enable: true, low_inventory_alarm_threshold: 4 })().id, 'inventory.alarm.set');
    assert.equal(alarm({ low_inventory_alarm_enable: false, low_inventory_alarm_threshold: 0 })().id, 'inventory.alarm.set');
    const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
    for (const bad of [{ low_inventory_alarm_enable: true, low_inventory_alarm_threshold: 0 }, { low_inventory_alarm_enable: false, low_inventory_alarm_threshold: 3 }, { low_inventory_alarm_enable: 'true', low_inventory_alarm_threshold: 3 },
        { low_inventory_alarm_enable: true, low_inventory_alarm_threshold: 1.5 }, { low_inventory_alarm_enable: true }, { lowInventoryAlarmEnable: true, lowInventoryAlarmThreshold: 3 },
        { low_inventory_alarm_enable: true, low_inventory_alarm_threshold: 3, lowStockMark: 3 }]) {
        assert.throws(alarm(bad), refused, JSON.stringify(bad));
    }
    assert.equal(assertWriteRequest(post('/api/edith/inventory/set_rollback_strategy', { rollback_quantity_before_ship: false }), 'inventory.rollback.set').id, 'inventory.rollback.set');
    for (const bad of [{ rollback_quantity_before_ship: 'false' }, {}, { rollbackQuantityBeforeShip: true }, { rollback_quantity_before_ship: true, extra: 1 }]) {
        assert.throws(() => assertWriteRequest(post('/api/edith/inventory/set_rollback_strategy', bad), 'inventory.rollback.set'), refused, JSON.stringify(bad));
    }
    for (const id of ['inventory.alarm.set', 'inventory.rollback.set']) assert.deepEqual([writeEntry(id).risk, writeEntry(id).undo, writeEntry(id).read, writeEntry(id).live], ['config', 'self', 'stock-settings', { date: '2026-10-09', section: '三十三' }]);
});

// ════════ stock-alarm-set ════════

test('alarm preview: the exact snake_case body, nothing read, nothing sent', async () => {
    const { r, h } = await run(alarmCmd, { enable: 'true', threshold: '3' }, {});
    assert.equal(h.seen.length, 0);
    assert.deepEqual([r.executed, r.summary.overall, r.write.id, r.write.risk], [false, 'PREVIEW_ONLY', 'inventory.alarm.set', 'config']);
    assert.equal(JSON.stringify(r.items[0].request.body), '{"low_inventory_alarm_enable":true,"low_inventory_alarm_threshold":3}');
});

test('alarm on: the gray table and the alarm are read, ONE POST is sent as the page sends it, the alarm is read again and is what was asked → VERIFIED_SUCCESS, with the undo that turns it back', async () => {
    const { r, h, st, out } = await run(alarmCmd, { enable: 'true', threshold: '3', execute: true }, { enable: false, threshold: 0 });
    assert.deepEqual(paths(h), ['GET /api/edith/inventory/gray_config', 'GET /api/edith/low_inventory_alarm', 'POST /api/edith/low_inventory_alarm', 'GET /api/edith/inventory/gray_config', 'GET /api/edith/low_inventory_alarm']);
    assert.equal(h.seen[2].rawBody, '{"low_inventory_alarm_enable":true,"low_inventory_alarm_threshold":3}');
    assert.deepEqual([st.enable, st.threshold, st.alarmWrites.length], [true, 3, 1]);
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode], ['VERIFIED_SUCCESS', 0]);
    assert.deepEqual(it.state, { alarm: { before: { enabled: false, threshold: 0 }, after: { enabled: true, threshold: 3 } } });
    assert.equal(it.undo, 'xhs stock-alarm-set --enable false --execute');
});

test('alarm off: the page saves threshold 0, and the undo of a change from "on with 7" turns it back on with 7', async () => {
    const { r, h, st } = await run(alarmCmd, { enable: 'false', execute: true }, { enable: true, threshold: 7 });
    assert.equal(h.seen.find((s) => s.method === 'POST').rawBody, '{"low_inventory_alarm_enable":false,"low_inventory_alarm_threshold":0}');
    assert.deepEqual([st.enable, st.threshold, r.items[0].outcome], [false, 0, 'VERIFIED_SUCCESS']);
    assert.equal(r.items[0].undo, 'xhs stock-alarm-set --enable true --threshold 7 --execute');
});

test('alarm already as asked → NO_CHANGE_NEEDED, nothing written; a disabled alarm is the same whatever threshold it held', async () => {
    const same = await run(alarmCmd, { enable: 'true', threshold: '4', execute: true }, { enable: true, threshold: 4 });
    assert.deepEqual([same.r.items[0].outcome, same.st.alarmWrites.length], ['NO_CHANGE_NEEDED', 0]);
    const off = await run(alarmCmd, { enable: 'false', execute: true }, { enable: false, threshold: 9 });
    assert.deepEqual([off.r.items[0].outcome, off.st.alarmWrites.length], ['NO_CHANGE_NEEDED', 0]);
});

test('alarm refused before sending: the write gray off (the page would write a legacy service), the alarm not readable (the read gray off)', async () => {
    const legacy = await run(alarmCmd, { enable: 'true', threshold: '3', execute: true }, { writeGray: false });
    assert.equal(legacy.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(legacy.r.items[0].detail, /LOW_INVENTORY_ALARM_WRITE_GRAY is off/);
    assert.equal(legacy.st.alarmWrites.length, 0);
    const unreadable = await run(alarmCmd, { enable: 'true', threshold: '3', execute: true }, { readGray: false });
    assert.equal(unreadable.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(unreadable.r.items[0].detail, /cannot be read/);
    assert.equal(unreadable.st.alarmWrites.length, 0);
});

test('alarm: a platform that says ok without applying it is ACCEPTED_UNVERIFIED with both values; one that says no is FAILED with its words and is not read back', async () => {
    const ignored = await run(alarmCmd, { enable: 'true', threshold: '3', execute: true }, { ignore: true });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.mismatched, [{ field: 'enabled', requested: true, observed: false }, { field: 'threshold', requested: 3, observed: 0 }]);
    assert.equal(ignored.out.exitCode, 1);
    assert.match(ignored.r.items[0].recheck, /xhs stock-settings/);
    const no = await run(alarmCmd, { enable: 'true', threshold: '3', execute: true }, { answer: { code: -1, success: false, msg: '提醒设置选项不能小于等于0' } });
    assert.equal(no.r.items[0].outcome, 'FAILED');
    assert.match(no.r.items[0].detail, /提醒设置选项不能小于等于0/);
    assert.equal(no.h.seen.filter((s) => s.method === 'GET' && s.pathname === '/api/edith/low_inventory_alarm').length, 1, 'no read-back after a refusal');
});

// ════════ stock-rollback-set ════════

test('rollback: ONE POST as the page sends it, the strategy read before and after; the undo writes the old choice back', async () => {
    const pre = await run(rollbackCmd, { rollback: 'false' }, {});
    assert.equal(pre.h.seen.length, 0);
    assert.equal(JSON.stringify(pre.r.items[0].request.body), '{"rollback_quantity_before_ship":false}');
    const { r, h, st, out } = await run(rollbackCmd, { rollback: 'false', execute: true }, { rollback: true });
    assert.deepEqual(paths(h), ['POST /api/edith/inventory/get_rollback_strategy_gray', 'POST /api/edith/inventory/query_rollback_strategy', 'POST /api/edith/inventory/set_rollback_strategy', 'POST /api/edith/inventory/query_rollback_strategy']);
    assert.equal(h.seen[2].rawBody, '{"rollback_quantity_before_ship":false}');
    assert.deepEqual([st.rollback, st.rollbackWrites.length, r.items[0].outcome, out.exitCode], [false, 1, 'VERIFIED_SUCCESS', 0]);
    assert.deepEqual(r.items[0].state, { rollbackQuantityBeforeShip: { before: true, after: false } });
    assert.equal(r.items[0].undo, 'xhs stock-rollback-set --rollback true --execute');
});

test('rollback: already the choice → NO_CHANGE_NEEDED; not in the gray → STATE_CONFLICT; a platform that does not apply it → ACCEPTED_UNVERIFIED; usage and HTTP are refused before anything is sent', async () => {
    const same = await run(rollbackCmd, { rollback: 'true', execute: true }, { rollback: true });
    assert.deepEqual([same.r.items[0].outcome, same.st.rollbackWrites.length], ['NO_CHANGE_NEEDED', 0]);
    const off = await run(rollbackCmd, { rollback: 'false', execute: true }, { inGray: false });
    assert.equal(off.r.items[0].outcome, 'STATE_CONFLICT');
    assert.match(off.r.items[0].detail, /not in the gray/);
    assert.equal(off.st.rollbackWrites.length, 0);
    assert.deepEqual(paths(off.h), ['POST /api/edith/inventory/get_rollback_strategy_gray'], 'the page does not ask for the strategy when the tab is hidden: neither does this');
    const ignored = await run(rollbackCmd, { rollback: 'false', execute: true }, { ignore: true, rollback: true });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    for (const [cmd, opts] of [[rollbackCmd, {}], [rollbackCmd, { rollback: 'x', execute: true }], [alarmCmd, { enable: 'true', execute: true }], [alarmCmd, { enable: 'true', threshold: '2', execute: true, transport: 'http' }], [rollbackCmd, { rollback: 'true', execute: true, transport: 'http' }]]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run(opts, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; both are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['stock-alarm-set'], ['stock-alarm-set', '--enable', 'true'], ['stock-rollback-set'], ['stock-rollback-set', '--rollback', 'maybe']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        for (const argv of [['stock-alarm-set', '--enable', 'false'], ['stock-rollback-set', '--rollback', 'true']]) {
            const out = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(out.code, 0);
            assert.equal(JSON.parse(out.stdout).summary.overall, 'PREVIEW_ONLY');
        }
        assert.equal(chrome.count(), 0);
        const help = (await cli(['--help'], {})).stdout;
        assert.match(help, /\n  stock-alarm-set /);
        assert.match(help, /\n  stock-rollback-set /);
    } finally { await chrome.close(); }
});

test('the writes are known by the registry request builder: the page\'s own paths', () => {
    assert.equal(buildRequest({ site: ark, path: 'edith:/low_inventory_alarm', method: 'POST', body: alarmBody({ enable: true, threshold: 2 }) }).url, 'https://ark.xiaohongshu.com/api/edith/low_inventory_alarm');
    assert.equal(buildRequest({ site: ark, path: 'edith:/inventory/set_rollback_strategy', method: 'POST', body: rollbackBody({ rollback: true }) }).url, 'https://ark.xiaohongshu.com/api/edith/inventory/set_rollback_strategy');
});

test('a setting that the platform reads from a cache (the old value for a few reads after the write) is read again, with a wait, until it shows the new value → VERIFIED_SUCCESS; the write is sent once; a cache that never catches up → ACCEPTED_UNVERIFIED after the last read', async () => {
    const alarm = await run(alarmCmd, { enable: 'true', threshold: '1', execute: true }, { lag: 2 });
    assert.deepEqual([alarm.r.items[0].outcome, alarm.st.alarmWrites.length, alarm.r.items[0].readBack.reads, alarm.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    assert.deepEqual(alarm.r.items[0].readBack.matched, ['enabled', 'threshold']);
    const rollback = await run(rollbackCmd, { rollback: 'false', execute: true }, { lag: 1 });
    assert.deepEqual([rollback.r.items[0].outcome, rollback.st.rollbackWrites.length, rollback.r.items[0].readBack.reads, rollback.h.sleeps], ['VERIFIED_SUCCESS', 1, 2, [2000]]);
    const stuck = await run(alarmCmd, { enable: 'true', threshold: '1', execute: true }, { lag: 99 });
    assert.deepEqual([stuck.r.items[0].outcome, stuck.st.alarmWrites.length, stuck.r.items[0].readBack.reads, stuck.h.sleeps.length], ['ACCEPTED_UNVERIFIED', 1, 5, 4]);
    const fresh = await run(alarmCmd, { enable: 'true', threshold: '1', execute: true }, {});
    assert.deepEqual([fresh.r.items[0].outcome, fresh.h.sleeps, 'reads' in fresh.r.items[0].readBack], ['VERIFIED_SUCCESS', [], false]);
});

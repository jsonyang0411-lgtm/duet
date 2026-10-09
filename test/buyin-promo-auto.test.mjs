import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as autoLaunch from '../src/commands/buyin/promotion-auto-launch.mjs';
import * as autoRecover from '../src/commands/buyin/promotion-auto-recover.mjs';
import { SHOP, autoLaunchData, item, makePlatform, rawAnswer, run } from './buyin-write-harness.mjs';

// `buyin promotion-auto-launch` (switch the shop's 一键自动推广 off): the page's OperateAutoLaunchConf with { operate: 2 }, read back with the captured
// GET /pc/api/autolaunch/getAutoLaunchConf. Driven through the real dispatch and the real page transport over a fake connection; nothing reaches a
// network. The status a closed setting reads is the page's rendering (2 = the button 一键自动推广 is offered), never seen after a real close.

const go = (argv, platform, opts) => run('promotion-auto-launch', autoLaunch, argv, platform, opts);
const runRecover = (argv, platform, opts) => run('promotion-auto-recover', autoRecover, argv, platform, opts);
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const posts = (platform) => platform.log.filter((l) => l.startsWith('POST'));
const CONF = 'GET /pc/api/autolaunch/getAutoLaunchConf';
const WRITE = 'POST /pc/api/autolaunch/operateAutoLaunchConf';
const TARGET = 'shop-auto-launch';

test('fixture: every number of the auto-launch setting has its own value (so a projection that swaps two of them is caught)', () => {
    const d = autoLaunchData();
    const numbers = [d.cos_ratio, d.status, d.auto_num, d.low_cos_limit, ...Object.values(d.sample_configure)];
    assert.equal(new Set(numbers).size, numbers.length);
    assert.equal(numbers.length, 9);
});

test('promotion-auto-launch: a preview reads the setting once, sends nothing, and shows the request a run would send', async () => {
    const p = makePlatform();
    const r = closed(await go(['--to', 'off'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [CONF]);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.request, { method: 'POST', path: '/pc/api/autolaunch/operateAutoLaunchConf', body: { operate: 2 } });
    assert.deepEqual(res.items.map((it) => [it.targetKind, it.targetId, it.outcome, it.currentValue, it.desiredValue]), [['setting', TARGET, 'PREVIEW', 'status=3', 'status=2']]);
    assert.match(res.items[0].detail, /reads status=3 \(auto_num 44\): the page shows it as switched on for every status but 2 -> switch it off \(operate 2\)/);
    assert.deepEqual(res.before, {
        status: 3, cosRatio: 17, autoNum: 44, isLowCos: false, lowCosLimit: 12,
        sampleConfigure: { sampleType: 4, applyStyle: 8, buyVolumeLimit: 33, buyStyle: 6, operateFreeType: 7 },
        raw: autoLaunchData(), unprojected: [],
    });
    assert.equal(res.after, undefined);
    assert.deepEqual(res.restore, []);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    assert.equal(p.writes.length, 0);
});

test('promotion-auto-launch: a real write — identity first, the setting, the read just before the send, ONE { operate: 2 }, the read-back: VERIFIED_SUCCESS, with the setting before and after', async () => {
    const p = makePlatform();
    const r = closed(await go(['--to', 'off', '--execute', '--expect-shop-id', SHOP], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', CONF, CONF, WRITE, CONF]);
    assert.equal(p.writes.length, 1);
    assert.deepEqual(p.writes[0].body, { operate: 2 });
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r, TARGET).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, TARGET).observedValue, 'status=2');
    assert.deepEqual(res.restore, [], 'switching it on again is the page\'s setting form');
    assert.match(res.restoreHint, /switching it on again is the page's setting form.*`before`/);
    assert.equal(res.before.status, 3);
    assert.equal(res.after.status, 2);
    assert.equal(res.after.cosRatio, res.before.cosRatio, 'the numbers of the setting are reported as they read');
    assert.match((res.notes ?? []).join(' '), /restore is empty on purpose/);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    assert.doesNotMatch(r.out + r.err, new RegExp(SHOP));
});

test('BYP-5: a real write without an identity check says so once and still goes out — for the close of the setting, and for the auto-recover switch; a preview says nothing about it', async () => {
    const p = makePlatform();
    const r = closed(await go(['--to', 'off', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.match(r.err, /note: no identity check was requested for this write \(--expect-shop-id/);
    assert.equal(r.json().transport.identity.verdict, 'NOT_CHECKED');
    assert.equal(p.writes.length, 1, 'the tool adds no gate');
    const left = closed(await go(['--to', 'off', '--execute'], makePlatform(), { env: { DY_EXPECT_AAVID: '9300000000000001' } }));
    assert.match(left.err, /an identity expectation was given, but no identity check of it ran for this write/);
    const preview = closed(await go(['--to', 'off'], makePlatform()));
    assert.doesNotMatch(preview.err, /no identity check was requested/);
    // the other setting write of the family
    const rec = makePlatform({ autoRecover: { enabled: false } });
    const a = closed(await runRecover(['--to', 'on', '--execute'], rec));
    assert.equal(a.code, 0, a.err);
    assert.match(a.err, /note: no identity check was requested for this write \(--expect-shop-id/);
    assert.equal(rec.writes.length, 1);
    const b = closed(await runRecover(['--to', 'on', '--execute'], makePlatform({ autoRecover: { enabled: false } }), { env: { DY_EXPECT_AAVID: '9300000000000001' } }));
    assert.match(b.err, /an identity expectation was given, but no identity check of it ran for this write/);
    assert.doesNotMatch((await runRecover(['--to', 'on'], makePlatform({ autoRecover: { enabled: false } }))).err, /no identity check was requested/);
});

test('BYP-03: the record of the setting before an irreversible close is COMPLETE — the platform\'s whole setting object as answered (before.raw, after.raw) and the names of the fields this tool does not project; the hint claims no more than that', async () => {
    // the six keys the page's setting form reads and submits (1598 @168900) but no capture holds: a shop with customised rules may carry them
    const extra = { sale_30_day: 61, sell_score: 62, level: 63, fans_num: 64, default_sus_audit: 65, high_potential_kol: 66 };
    const data = autoLaunchData();
    data.sample_configure = { ...data.sample_configure, ...extra };
    data.unknown_top_key = 'kept-in-raw';
    const p = makePlatform({ autoLaunch: data });
    const r = closed(await go(['--to', 'off', '--execute'], p));
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    // nothing the platform sent is lost: the raw object is there, whole, exactly as answered
    assert.deepEqual(res.before.raw, data);
    assert.equal(res.after.raw.status, 2);
    assert.deepEqual(res.after.raw.sample_configure, data.sample_configure);
    assert.equal(res.after.raw.unknown_top_key, 'kept-in-raw');
    // the projection is unchanged (the read command's fields), and the fields it does not carry are NAMED, not silently dropped
    assert.deepEqual(Object.keys(res.before).filter((k) => k !== 'raw' && k !== 'unprojected'), ['status', 'cosRatio', 'autoNum', 'isLowCos', 'lowCosLimit', 'sampleConfigure']);
    assert.deepEqual(res.before.unprojected, ['data.unknown_top_key', 'data.sample_configure.sale_30_day', 'data.sample_configure.sell_score', 'data.sample_configure.level',
        'data.sample_configure.fans_num', 'data.sample_configure.default_sus_audit', 'data.sample_configure.high_potential_kol']);
    assert.deepEqual(res.after.unprojected, res.before.unprojected);
    // the hint says what the record is, and does not promise that the form can be refilled from it
    assert.match(res.restoreHint, /switching it on again is the page's setting form/);
    assert.match(res.restoreHint, /`before`.*the fields this tool knows.*`before\.raw`.*whole setting object as answered/s);
    assert.match(res.restoreHint, /whether the form can be refilled from it has not been shown/);
    // the captured shape has none of them: nothing is unprojected there
    const plain = closed(await go(['--to', 'off'], makePlatform()));
    assert.deepEqual(plain.json().before.unprojected, []);
    assert.deepEqual(plain.json().before.raw, autoLaunchData());
    // and the help says the same
    assert.match(autoLaunch.help, /before\.raw/);
    assert.match(autoLaunch.help, /the fields this tool knows/);
});

test('promotion-auto-launch: a setting that already reads status 2 needs no change; a status the page reads as "switched on" is offered the close, whatever number it is', async () => {
    const off = makePlatform({ autoLaunch: autoLaunchData({ status: 2 }) });
    const a = closed(await go(['--to', 'off', '--execute'], off));
    assert.equal(a.code, 0, a.err);
    assert.equal(item(a, TARGET).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(off.log, [CONF]);
    assert.equal(a.json().request, undefined);
    for (const status of [0, 1, 4, 9]) {
        const p = makePlatform({ autoLaunch: autoLaunchData({ status }) });
        const r = closed(await go(['--to', 'off', '--execute'], p));
        assert.equal(item(r, TARGET).outcome, 'VERIFIED_SUCCESS', `status ${status}`);
        assert.equal(item(r, TARGET).currentValue, `status=${status}`);
    }
});

test('promotion-auto-launch: answers of every kind — refused, lost, empty, acknowledged-but-not-applied, wall, login, refused to start, unreadable — one write, never a kinder outcome than the evidence', async () => {
    const only = (mode) => makePlatform({ write: mode });
    const argv = ['--to', 'off', '--execute'];
    let r = closed(await go(argv, only('refuse')));
    assert.equal(r.code, 1);
    assert.equal(item(r, TARGET).outcome, 'FAILED');
    assert.match(item(r, TARGET).detail, /the platform refused this write and said why: code 2001 — 商品佣金设置失败 <digits>/);
    assert.match(item(r, TARGET).detail, /A later read confirms the value did not change/);
    const lost = only('lost');
    r = closed(await go(argv, lost));
    assert.equal(item(r, TARGET).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(posts(lost).length, 1);
    r = closed(await go(argv, only('empty')));
    assert.equal(item(r, TARGET).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(r, TARGET).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    r = closed(await go(argv, only('ignored')));
    assert.equal(item(r, TARGET).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, TARGET).detail, /a later read still shows the previous value/);
    const wall = only('wall');
    r = closed(await go(argv, wall));
    assert.equal(r.code, 76);
    assert.equal(r.json().stop.requestSent, true);
    assert.equal(wall.log.at(-1), WRITE, 'no read after the wall');
    const login = only('login');
    r = closed(await go(argv, login));
    assert.equal(r.code, 77);
    assert.equal(login.log.at(-1), WRITE);
    r = closed(await go(argv, only('unsent')));
    assert.equal(item(r, TARGET).outcome, 'FAILED');
    assert.equal(item(r, TARGET).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    for (const [mode, re] of [['st', /the answer's st is 2001, not 0/], ['strange', /carries "error_list", which this command has no evidence how to read/]]) {
        const q = only(mode);
        r = closed(await go(argv, q));
        assert.match(r.json().anomalies.join(' | '), re, mode);
        assert.equal(item(r, TARGET).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.equal(posts(q).length, 1, mode);
    }
});

test('promotion-auto-launch: a status the page does not read as closed is reported as observed, never as the close; a setting that moved before the send is not written over', async () => {
    const other = makePlatform({ afterWrite: (st) => { st.autoLaunch.status = 4; } });
    const a = closed(await go(['--to', 'off', '--execute'], other));
    assert.equal(item(a, TARGET).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(a, TARGET).detail, /a later read shows status=4, which is neither the previous value \(status=3\) nor the requested status=2/);
    assert.equal(a.json().after.status, 4);
    assert.equal(a.code, 1);
    // the setting moves between the first read and the read just before the send
    let n = 0;
    const moving = makePlatform({ override: (payload, st) => { if (payload.url.includes('getAutoLaunchConf') && (n += 1) === 2) st.autoLaunch.status = 2; return undefined; } });
    const b = closed(await go(['--to', 'off', '--execute'], moving));
    assert.equal(item(b, TARGET).outcome, 'STATE_CONFLICT');
    assert.match(item(b, TARGET).detail, /the setting moved between the first read and the write \(was status=3, now status=2\); nothing was sent/);
    assert.equal(moving.writes.length, 0);
    assert.equal(b.json().platformWrites, 0);
    assert.equal(b.code, 1);
    // the pre-send read meets a wall: exit 76, nothing written
    let m = 0;
    const wall = makePlatform({ override: (payload) => { if (payload.url.includes('getAutoLaunchConf') && (m += 1) === 2) return rawAnswer(payload, {}, { status: 429 }); return undefined; } });
    const w = closed(await go(['--to', 'off', '--execute'], wall));
    assert.equal(w.code, 76);
    assert.equal(w.json().stop.requestSent, false);
    assert.equal(wall.writes.length, 0);
});

test('promotion-auto-launch: a changed answer at the read is SCHEMA_MISMATCH (every key of the captured setting is required), nothing is written, the transport is closed', async () => {
    for (const mutate of [(d) => { delete d.status; }, (d) => { d.status = '1'; }, (d) => { delete d.sample_configure; }, (d) => { d.is_low_cos = 'no'; }, (d) => { delete d.auto_num; }]) {
        const data = autoLaunchData();
        mutate(data);
        const p = makePlatform({ autoLaunch: data });
        const r = closed(await go(['--to', 'off', '--execute'], p));
        assert.equal(r.code, 1);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/);
        assert.equal(p.writes.length, 0);
    }
    const empty = makePlatform({ override: (payload) => (payload.url.includes('getAutoLaunchConf') ? rawAnswer(payload, null, { text: '' }) : undefined) });
    const e = closed(await go(['--to', 'off', '--execute'], empty));
    assert.match(e.err, /\[SCHEMA_MISMATCH\]/);
    assert.equal(empty.log.length, 1, 'one request, no retry');
});

test('promotion-auto-launch: usage errors — only "off" is offered, options the command does not have, HTTP, --out — all before anything is made', async () => {
    const cases = [
        [[], /--to off is required/], [['--to', 'on'], /only "off" is offered.*sample rules/], [['--to', 'ON'], /only "off" is offered/], [['--to', 'off,on'], /only "off" is offered/],
        [['--to', ''], /only "off" is offered/], [['--to', 'edit'], /only "off" is offered/],
        [['--to', 'off', '--id', '1'], /unknown|unexpected|--id/i], [['--to', 'off', '--agreement', '/x.json'], /unknown|unexpected|--agreement/i],
        [['--to', 'off', '--transport', 'http'], /--transport http is not available for this write command/], [['--to', 'off', '--session-from', 'chrome'], /applies to --transport http only/],
        [['--to', 'off', '--expect-shop-id', 'abc'], /shop|expect/i],
        [['--to', 'off', '--out', '/nonexistent-dir-of-dy/x.json'], /--out .*the directory .* does not exist; a write is not sent when its result cannot be saved/],
    ];
    for (const [argv, re] of cases) {
        const r = usage(await go(argv, makePlatform()));
        assert.match(r.err, re, argv.join(' '));
    }
    const h = closed(await go(['--help'], makePlatform()), 0);
    assert.match(h.out.split('\n')[0], /^dy buyin promotion-auto-launch — .* \(WRITE: a preview unless --execute\)$/);
    assert.match(h.out, /switch the shop's 一键自动推广 OFF/);
    assert.match(h.out, /Restore: none\. Switching it on again is the page's setting form/);
    assert.match(h.out, /Not verified: the request itself/);
    assert.doesNotMatch(h.out, /STAGED|not registered/);
});

test('promotion-auto-launch: another login is exit 79 and NOTHING else is sent; --out writes the result and keeps stdout empty', async () => {
    const p = makePlatform({ shop: '9100000000000002' });
    const r = closed(await go(['--to', 'off', '--execute', '--expect-shop-id', SHOP], p));
    assert.equal(r.code, 79);
    assert.deepEqual(p.log, ['GET /index/getUser']);
    assert.equal(p.writes.length, 0);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-out-')), 'result.json');
    const q = closed(await go(['--to', 'off', '--out', file], makePlatform()));
    assert.equal(q.code, 0, q.err);
    assert.equal(q.out, '');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).command, 'promotion-auto-launch');
});

test('promotion-auto-launch: without a stand-in transport the real page transport is used and, with the debugging endpoint closed, the run fails loudly before anything is sent', async () => {
    const p = makePlatform();
    const r = await go(['--to', 'off', '--execute'], p, { noHook: true });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /CDP_UNREACHABLE/);
    assert.deepEqual(p.log, []);
});

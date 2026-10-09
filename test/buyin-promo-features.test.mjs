import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as features from '../src/commands/buyin/promotion-features.mjs';
import * as autoRecover from '../src/commands/buyin/promotion-auto-recover.mjs';
import { autoRecoverRequest } from '../src/commands/buyin/promotion-write-common.mjs';
import { SHOP, item, makePlatform, navigationData, rawAnswer, run } from './buyin-write-harness.mjs';
import { fakeFetch, run as runHttp, sessionAt } from './http-helpers.mjs';

// `buyin promotion-features` (GET /pc/api/strategy/navigation, captured: 36 answers, one key set) and `buyin promotion-auto-recover` (the 清退商品自动恢复
// switch, gated by that answer's is_auto_recover). Driven through the real dispatch and the real page transport over a fake connection (and one HTTP run through
// an injected fetch); nothing reaches a network. The shapes are the capture's (features) and the page's code's (the switch's own requests); values are made up.

const goF = (argv, platform, opts) => run('promotion-features', features, argv, platform, opts);
const goA = (argv, platform, opts) => run('promotion-auto-recover', autoRecover, argv, platform, opts);
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const posts = (platform) => platform.log.filter((l) => l.startsWith('POST'));
const NAV = 'GET /pc/api/strategy/navigation';
const CONFIG = 'GET /api/shop/auto_recover/config';
const WRITE = 'POST /api/shop/auto_recover/config';
const TARGET = 'shop-auto-recover';

// ---------------------------------------------------------------------------------------------------------------------
// promotion-features

test('fixture: the navigation fixture has the captured key set (30 keys) and every flag has its own pattern', () => {
    const d = navigationData();
    assert.equal(Object.keys(d).length, 30);
    const flags = Object.entries(d).filter(([, v]) => typeof v === 'boolean');
    assert.equal(flags.length, 20);
    assert.ok(flags.some(([, v]) => v) && flags.some(([, v]) => !v));
    assert.notEqual(d.is_auto_recover, d.is_ad_double_cos);
});

test('promotion-features: the request is the page\'s (GET, no query), the projection carries every flag under its camelCase name, the black unit ids are only counted', async () => {
    const p = makePlatform();
    const r = closed(await goF([], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [NAV]);
    const res = r.json();
    assert.equal(res.site, 'buyin');
    assert.equal(res.command, 'promotion-features');
    const f = res.features;
    assert.equal(f.isUseNew, true);
    assert.equal(f.version, 4);
    assert.equal(f.isAutoRecover, true);
    assert.equal(f.isAdDoubleCos, false);
    assert.equal(f.isMultiLevel, false);
    assert.equal(f.strategySingleEditLimit, 150);
    assert.equal(f.industryZoneStatus, 3);
    assert.equal(f.shopType, 2);
    assert.deepEqual(f.availableVersion, [4]);
    assert.deepEqual(f.oldOperatingAuthority, [{ operate: 1, auth: 3 }, { operate: 2, auth: 4 }]);
    assert.deepEqual(f.lowCosConfig, { status: 9, time: '20990101', ruleUrl: 'https://example.invalid/rule' });
    assert.deepEqual(f.blackUnits, { count: 1 });
    assert.doesNotMatch(r.out, /unit-made-up-0001/);
    assert.equal(Object.keys(f).length, 30);
    assert.equal(res.raw, undefined);
    const raw = closed(await goF(['--raw'], makePlatform()));
    assert.equal(raw.json().raw.data.black_units[0], 'unit-made-up-0001', '--raw is the whole answer');
    assert.equal(raw.json().features, undefined);
});

test('promotion-features: every one of the 20 flags is projected under its own name — with only that flag true, only that flag is true (a mislabelled or swapped flag is caught)', () => {
    const flags = Object.entries(navigationData()).filter(([, v]) => typeof v === 'boolean').map(([k]) => k);
    assert.equal(flags.length, 20);
    const camel = (k) => k.replace(/_+([a-z0-9])/g, (_, c) => c.toUpperCase());
    for (const only of flags) {
        const data = navigationData(Object.fromEntries(flags.map((k) => [k, k === only])));
        const projected = features.navigationOf({ data }, 'x');
        for (const k of flags) assert.equal(projected[camel(k)], k === only, `${only} on, ${k}`);
    }
    const ints = ['version', 'display_time', 'shop_type', 'strategy_single_edit_limit', 'industry_zone_status'].map((k) => navigationData()[k]);
    assert.equal(new Set([...ints, navigationData().low_cos_config.low_cos_status]).size, 6, 'the whole numbers of the fixture differ from one another');
});

test('promotion-features: a changed answer is SCHEMA_MISMATCH (every key of the capture is required and typed), nothing is printed, one request, the transport is closed', async () => {
    const mutations = [
        ['is_auto_recover missing', (d) => { delete d.is_auto_recover; }], ['is_auto_recover a text', (d) => { d.is_auto_recover = 'true'; }], ['is_auto_recover null', (d) => { d.is_auto_recover = null; }],
        ['version a text', (d) => { d.version = '4'; }], ['version a fraction', (d) => { d.version = 4.5; }], ['available_version an object', (d) => { d.available_version = {}; }],
        ['available_version with a text', (d) => { d.available_version = ['4']; }], ['old_operating_authority without auth', (d) => { d.old_operating_authority = [{ operate: 1 }]; }],
        ['black_units with a number', (d) => { d.black_units = [5]; }], ['low_cos_config a list', (d) => { d.low_cos_config = []; }], ['low_cos_status a text', (d) => { d.low_cos_config.low_cos_status = 'x'; }],
        ['low_cos_time a number', (d) => { d.low_cos_config.low_cos_time = 20990101; }], ['alliance_cos_uplift a number', (d) => { d.alliance_cos_uplift = 1; }],
        ['is_use_new missing', (d) => { delete d.is_use_new; }], ['is_multi_level a number', (d) => { d.is_multi_level = 1; }],
    ];
    for (const [label, mutate] of mutations) {
        const data = navigationData();
        mutate(data);
        for (const argv of [[], ['--raw']]) {
            const p = makePlatform({ navigation: data });
            const r = closed(await goF(argv, p));
            assert.equal(r.code, 1, `${label} ${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, /\[SCHEMA_MISMATCH\]/, label);
            assert.equal(r.out, '', label);
            assert.equal(p.log.length, 1, `${label}: one request, no retry`);
        }
    }
    for (const body of [{ st: 0, code: 0, msg: '', total: 0 }, { st: 0, code: 0, msg: '', data: [], total: 0 }, { st: 0, code: 0, msg: '', data: null, total: 0 }]) {
        const p = makePlatform({ override: (payload) => (payload.url.includes('navigation') ? rawAnswer(payload, body) : undefined) });
        const r = closed(await goF([], p));
        assert.equal(r.code, 1);
        assert.match(r.err, /\[SCHEMA_MISMATCH\]/);
    }
});

test('promotion-features: a platform business error passes through with its words (exit 1), a login answer is exit 77, a wall is 76, an empty 200 is SCHEMA_MISMATCH', async () => {
    const refuse = makePlatform({ override: (payload) => (payload.url.includes('navigation') ? rawAnswer(payload, { st: 5001, code: 5001, msg: '系统繁忙，请稍后再试', data: null }) : undefined) });
    const a = closed(await goF([], refuse));
    assert.equal(a.code, 1);
    assert.match(a.err, /code 5001 — 系统繁忙，请稍后再试/);
    const login = makePlatform({ override: (payload) => (payload.url.includes('navigation') ? rawAnswer(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: null }) : undefined) });
    assert.equal(closed(await goF([], login)).code, 77);
    const wall = makePlatform({ override: (payload) => (payload.url.includes('navigation') ? rawAnswer(payload, {}, { status: 429 }) : undefined) });
    assert.equal(closed(await goF([], wall)).code, 76);
    const empty = makePlatform({ override: (payload) => (payload.url.includes('navigation') ? rawAnswer(payload, null, { text: '' }) : undefined) });
    const e = closed(await goF([], empty));
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\].*not JSON \(HTTP 200, 0 bytes\).*an empty 200 is how 百应 answers a request without the page signature/);
    assert.equal(empty.log.length, 1);
});

test('promotion-features: usage errors come before any transport; the help is a read-only help that says what was read from the page\'s code and what was not verified', async () => {
    for (const [argv, re] of [[['--bogus'], /unknown|unexpected|--bogus/i], [['extra-word'], /unexpected argument/], [['--transport', 'nope'], /--transport must be one of/], [['--session-file', '/x/y.json'], /applies to --transport http only/],
        [['--expect-shop-id', 'abc'], /shop|expect/i]]) {
        const r = usage(await goF(argv, makePlatform()));
        assert.match(r.err, re, argv.join(' '));
    }
    const h = closed(await goF(['--help'], makePlatform()), 0);
    assert.match(h.out.split('\n')[0], /^dy buyin promotion-features — .* \(read only\)$/);
    assert.match(h.out, /--transport <t>/);
    assert.match(h.out, /isAutoRecover .*drawn only when true/s);
    assert.match(h.out, /Not verified:/);
});

test('promotion-features over HTTP: the same request through fetch, and a 200 with an empty body is SCHEMA_MISMATCH with exactly one request (never "no data")', async () => {
    const file = sessionAt(['buyin']);
    const ok = fakeFetch(() => ({ st: 0, code: 0, msg: '', data: navigationData(), total: 0, extra: { log_id: 'l', now: 1 } }));
    const r = await runHttp(['buyin', 'promotion-features', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: { buyin: { 'promotion-features': features } } } });
    assert.equal(r.code, 0, r.err);
    assert.equal(ok.calls.length, 1);
    const url = new URL(ok.calls[0].url);
    assert.equal(ok.calls[0].method, 'GET');
    assert.equal(url.pathname, '/pc/api/strategy/navigation');
    assert.equal(url.search, '');
    assert.equal(r.json().transport.kind, 'http');
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const e = await runHttp(['buyin', 'promotion-features', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: { buyin: { 'promotion-features': features } } } });
    assert.equal(e.code, 1);
    assert.match(e.err, /\[SCHEMA_MISMATCH\]/);
    assert.equal(e.out, '');
    assert.equal(empty.calls.length, 1, 'no retry, no fallback');
});

// ---------------------------------------------------------------------------------------------------------------------
// promotion-auto-recover

test('requests: the auto-recover write is what the page\'s client builds — POST, application/json exactly, { enabled } as a boolean', () => {
    for (const enabled of [true, false]) {
        const req = autoRecoverRequest(enabled);
        assert.equal(req.method, 'POST');
        assert.equal(new URL(req.url).pathname, '/api/shop/auto_recover/config');
        assert.equal(new URL(req.url).search, '');
        assert.deepEqual(req.headers, [['Content-Type', 'application/json']]);
        assert.equal(req.body, `{"enabled":${enabled}}`);
    }
});

test('promotion-auto-recover: a preview reads the gate and the setting, sends nothing, and shows the request a run would send', async () => {
    const p = makePlatform({ autoRecover: { enabled: false } });
    const r = closed(await goA(['--to', 'on'], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [NAV, CONFIG]);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.request, { method: 'POST', path: '/api/shop/auto_recover/config', body: { enabled: true } });
    assert.deepEqual(res.items.map((it) => [it.targetKind, it.targetId, it.outcome, it.currentValue, it.desiredValue]), [['setting', TARGET, 'PREVIEW', 'off', 'on']]);
    assert.match(res.items[0].detail, /automatic recovery of cleared products is off -> on/);
    assert.equal(res.offered, true);
    assert.deepEqual(res.before, { enabled: false });
    assert.equal(res.after, undefined);
    assert.deepEqual(res.restore, []);
    assert.doesNotMatch(r.err, /no identity check was requested/);
});

test('promotion-auto-recover: a real write — identity first, the gate, the setting, the read just before the send, ONE { enabled }, the read-back: VERIFIED_SUCCESS; the restore is the same command with the other value', async () => {
    const p = makePlatform({ autoRecover: { enabled: false } });
    const r = closed(await goA(['--to', 'on', '--execute', '--expect-shop-id', SHOP], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', NAV, CONFIG, NAV, CONFIG, WRITE, CONFIG]);
    assert.deepEqual(p.writes[0].body, { enabled: true });
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.equal(p.autoRecover.enabled, true);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r, TARGET).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, TARGET).observedValue, 'on');
    assert.deepEqual(res.restore, [{ targetId: TARGET, to: 'off', from: 'on' }]);
    assert.deepEqual([res.before, res.after], [{ enabled: false }, { enabled: true }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'request', 'request', 'write', 'request']);
    // the way back: the same command with the other value
    const back = closed(await goA(['--to', 'off', '--execute'], p));
    assert.equal(item(back, TARGET).outcome, 'VERIFIED_SUCCESS');
    assert.equal(p.autoRecover.enabled, false);
    assert.deepEqual(p.writes.at(-1).body, { enabled: false });
});

test('promotion-auto-recover: a setting that already has the value needs no change; a shop that is not offered the switch is BLOCKED and nothing but the gate is read', async () => {
    const on = makePlatform({ autoRecover: { enabled: true } });
    const a = closed(await goA(['--to', 'on', '--execute'], on));
    assert.equal(a.code, 0, a.err);
    assert.equal(item(a, TARGET).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(on.log, [NAV, CONFIG]);
    assert.equal(a.json().request, undefined);
    const off = makePlatform({ navigation: navigationData({ is_auto_recover: false }) });
    const b = closed(await goA(['--to', 'on', '--execute'], off));
    assert.equal(b.code, 1);
    assert.equal(item(b, TARGET).outcome, 'FAILED');
    assert.equal(item(b, TARGET).notSent, true);
    assert.equal(item(b, TARGET).blocked, true);
    assert.match(item(b, TARGET).detail, /blocked — the shop's navigation says is_auto_recover is not true: the page draws no 清退商品自动恢复 switch for it; nothing is sent for it/);
    assert.deepEqual(off.log, [NAV], 'the setting is not read where the page does not read it');
    assert.equal(b.json().offered, false);
    assert.equal(b.json().before, undefined);
    assert.equal(b.json().request, undefined);
    const pre = closed(await goA(['--to', 'off'], makePlatform({ navigation: navigationData({ is_auto_recover: false }) })));
    assert.equal(pre.code, 0);
    assert.equal(item(pre, TARGET).blocked, true);
    assert.equal(item(pre, TARGET).currentValue, '(not offered)');
});

test('promotion-auto-recover: answers of every kind — refused, lost, empty, acknowledged-but-not-applied, wall, login, refused to start, unreadable — one write, never a kinder outcome than the evidence', async () => {
    const only = (mode) => makePlatform({ write: mode, autoRecover: { enabled: false } });
    const argv = ['--to', 'on', '--execute'];
    let r = closed(await goA(argv, only('refuse')));
    assert.equal(r.code, 1);
    assert.equal(item(r, TARGET).outcome, 'FAILED');
    assert.match(item(r, TARGET).detail, /the platform refused this write and said why: code 2001 — 商品佣金设置失败 <digits>/);
    assert.match(item(r, TARGET).detail, /A later read confirms the value did not change/);
    const lost = only('lost');
    r = closed(await goA(argv, lost));
    assert.equal(item(r, TARGET).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(posts(lost).length, 1);
    r = closed(await goA(argv, only('empty')));
    assert.equal(item(r, TARGET).outcome, 'OBSERVED_DESIRED_STATE');
    r = closed(await goA(argv, only('ignored')));
    assert.equal(item(r, TARGET).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, TARGET).detail, /a later read still shows the previous value/);
    const wall = only('wall');
    r = closed(await goA(argv, wall));
    assert.equal(r.code, 76);
    assert.equal(wall.log.at(-1), WRITE);
    const login = only('login');
    r = closed(await goA(argv, login));
    assert.equal(r.code, 77);
    r = closed(await goA(argv, only('unsent')));
    assert.equal(item(r, TARGET).outcome, 'FAILED');
    assert.equal(item(r, TARGET).notSent, true);
    for (const [mode, re] of [['st', /the answer's st is 2001, not 0/], ['strange', /carries "error_list", which this command has no evidence how to read/]]) {
        const q = only(mode);
        r = closed(await goA(argv, q));
        assert.match(r.json().anomalies.join(' | '), re, mode);
        assert.equal(item(r, TARGET).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.equal(posts(q).length, 1, mode);
    }
});

test('promotion-auto-recover: a setting or a gate that moved before the send is not written over; a read that changed shape stops the run', async () => {
    let n = 0;
    const moving = makePlatform({ override: (payload, st) => { if (payload.url.includes('/api/shop/auto_recover/config') && payload.method === 'GET' && (n += 1) === 2) st.autoRecover.enabled = true; return undefined; } });
    const a = closed(await goA(['--to', 'on', '--execute'], moving));
    assert.equal(item(a, TARGET).outcome, 'STATE_CONFLICT');
    assert.match(item(a, TARGET).detail, /the setting moved between the first read and the write \(was off, now on\); nothing was sent/);
    assert.equal(moving.writes.length, 0);
    let m = 0;
    const gate = makePlatform({ override: (payload, st) => { if (payload.url.includes('navigation') && (m += 1) === 2) st.navigation.is_auto_recover = false; return undefined; } });
    const b = closed(await goA(['--to', 'on', '--execute'], gate));
    assert.equal(item(b, TARGET).outcome, 'STATE_CONFLICT');
    assert.match(item(b, TARGET).detail, /no longer says is_auto_recover is true/);
    assert.equal(gate.writes.length, 0);
    for (const [label, body] of [['enabled missing', {}], ['enabled a text', { enabled: 'true' }], ['enabled null', { enabled: null }]]) {
        const p = makePlatform({ override: (payload) => (payload.url.includes('/api/shop/auto_recover/config') && payload.method === 'GET' ? rawAnswer(payload, { st: 0, code: 0, msg: '', data: body }) : undefined) });
        const r = closed(await goA(['--to', 'on', '--execute'], p));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /\[SCHEMA_MISMATCH\].*data\.enabled/, label);
        assert.equal(p.writes.length, 0, label);
    }
    const nav = makePlatform({ navigation: navigationData({ is_auto_recover: 'yes' }) });
    const c = closed(await goA(['--to', 'on', '--execute'], nav));
    assert.match(c.err, /\[SCHEMA_MISMATCH\].*is_auto_recover/);
    assert.equal(nav.log.length, 1);
});

test('promotion-auto-recover: usage errors — only on / off, options the command does not have, HTTP, --out — all before anything is made; another login is exit 79 with nothing else sent', async () => {
    const cases = [
        [[], /--to on or --to off is required/], [['--to', 'yes'], /give on or off/], [['--to', 'ON'], /give on or off/], [['--to', 'on,off'], /give on or off/], [['--to', ''], /give on or off/],
        [['--to', 'on', '--id', '1'], /unknown|unexpected|--id/i], [['--to', 'on', '--agreement', '/x.json'], /unknown|unexpected|--agreement/i],
        [['--to', 'on', '--transport', 'http'], /--transport http is not available for this write command/], [['--to', 'on', '--session-from', 'chrome'], /applies to --transport http only/],
        [['--to', 'on', '--expect-shop-id', 'abc'], /shop|expect/i],
        [['--to', 'on', '--out', '/nonexistent-dir-of-dy/x.json'], /--out .*the directory .* does not exist; a write is not sent when its result cannot be saved/],
    ];
    for (const [argv, re] of cases) {
        const r = usage(await goA(argv, makePlatform()));
        assert.match(r.err, re, argv.join(' '));
    }
    const p = makePlatform({ shop: '9100000000000002' });
    const other = closed(await goA(['--to', 'on', '--execute', '--expect-shop-id', SHOP], p));
    assert.equal(other.code, 79);
    assert.deepEqual(p.log, ['GET /index/getUser']);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-out-')), 'result.json');
    const saved = closed(await goA(['--to', 'on', '--out', file], makePlatform()));
    assert.equal(saved.out, '');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).command, 'promotion-auto-recover');
    const h = closed(await goA(['--help'], makePlatform()), 0);
    assert.match(h.out.split('\n')[0], /^dy buyin promotion-auto-recover — .* \(WRITE: a preview unless --execute\)$/);
    assert.match(h.out, /BLOCKED and reads nothing else/);
    assert.doesNotMatch(h.out, /STAGED|not registered/);
    const noHook = makePlatform();
    const n = await goA(['--to', 'on', '--execute'], noHook, { noHook: true });
    assert.equal(n.code, 1);
    assert.match(n.err, /CDP_UNREACHABLE/);
    assert.deepEqual(noHook.log, []);
});

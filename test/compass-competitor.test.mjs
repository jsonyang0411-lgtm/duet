import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as trackCompetitor from '../src/commands/compass/track-competitor.mjs';
import * as competitorFeature from '../src/commands/compass/competitor-feature.mjs';
import * as competitors from '../src/commands/compass/competitors.mjs';
import { APP_HEADERS } from '../src/commands/compass/write-common.mjs';
import {
    C1, C2, COMMANDS, FEATURE_PATH, IDENTITY_PATH, MODIFY_PATH, NOW, OTHER_SHOP, PERMISSION_PATH, PRODUCTS_PATH, S1, S2, SET_PATH, SHOP, SHOPS_PATH,
    agreement, featurePlatform, freshFeature, freshTrack, featureRun, item, noSecrets, ok, productsAnswer, run, seen, shopsAnswer, stage,
    throughRealPage, trackPlatform, trackRun,
} from './compass-write-harness.mjs';

// `compass track-competitor` and `compass competitor-feature` against a stand-in platform. Nothing here is a platform value: every id, name and
// number is made up, and the answers use only the shapes the page's code or a capture shows (the competitor lists were EMPTY in every capture:
// their row shape is the page code's).

test('track-competitor: the write request is exactly the one the page\'s code builds — shop is competition_type 1, product 2, status 1, ids as text, Content-Type application/json, the app\'s two headers', async () => {
    for (const [type, id, code] of [['shop', S1, 1], ['product', C1, 2]]) {
        const state = freshTrack();
        const r = await trackRun(['--type', type, '--id', id, '--execute'], state);
        assert.equal(r.code, 0, r.err);
        const [w] = r.platform.writes();
        assert.equal(r.platform.writes().length, 1, type);
        assert.equal(w.method, 'POST', type);
        assert.equal(w.url.pathname, SET_PATH, type);
        assert.equal(w.url.search, '', type);
        assert.equal(w.bodyType, 'json', type);
        assert.equal(w.body, `{"competition_type":${code},"target_id":"${id}","status":1}`, `${type}: the fields in the order the page's object has them`);
        assert.equal(typeof JSON.parse(w.body).target_id, 'string');
        assert.equal(w.headers['Content-Type'], 'application/json', 'axios 0.21.4\'s default for an object payload');
        assert.equal(w.headers['x-e2e-platform'], 'compass', 'the wrapper the competition endpoints are declared through adds it');
        assert.equal(w.headers['Agw-Js-Conv'], 'str');
        assert.deepEqual(r.json().request, { method: 'POST', path: SET_PATH, body: { competition_type: code, target_id: id, status: 1 } });
        assert.equal(r.json().type, type);
    }
});

test('track-competitor: the reads are the pages\' own GETs without a query of their own — the list of the target\'s kind, then the permission detail — and carry the app\'s two headers the captured requests carry (finding F5)', async () => {
    const shop = await trackRun(['--type', 'shop', '--id', S1], freshTrack());
    assert.deepEqual(seen(shop.platform), [`GET ${SHOPS_PATH}`, `GET ${PERMISSION_PATH}`]);
    const product = await trackRun(['--type', 'product', '--id', C1], freshTrack());
    assert.deepEqual(seen(product.platform), [`GET ${PRODUCTS_PATH}`, `GET ${PERMISSION_PATH}`]);
    for (const s of [...shop.platform.sent, ...product.platform.sent]) {
        assert.equal(s.method, 'GET');
        assert.equal(s.body, null);
        assert.equal(s.url.search, '');
        assert.equal(s.headers['x-e2e-platform'], 'compass', `${s.url.pathname}: its captured requests carry x-e2e-platform`);
        assert.equal(s.headers['Agw-Js-Conv'], 'str', `${s.url.pathname}: and Agw-Js-Conv, which makes the gateway answer 64-bit ids as strings`);
    }
});

test('the competitor reads send the app\'s headers only where the captures show them: the three list / permission GETs do, shop_status (the switch component\'s own request) does not', async () => {
    const platform = stage((e) => {
        const p = e.url.pathname;
        if (p === FEATURE_PATH) return ok({ curr_shop_opening: true, is_show: true, threshold_result: true });
        if (p === SHOPS_PATH) return shopsAnswer({});
        if (p === PRODUCTS_PATH) return productsAnswer({});
        return ok({});
    });
    const r = await run(['compass', 'competitors', '--part', 'feature'], platform);
    assert.equal(r.code, 0, r.err);
    assert.equal(platform.sent[0].headers['x-e2e-platform'], undefined);
    assert.equal(platform.sent[0].headers['Agw-Js-Conv'], undefined);
    for (const part of ['shops', 'products']) {
        const one = stage((e) => (e.url.pathname === SHOPS_PATH ? shopsAnswer({}) : productsAnswer({})));
        const out = await run(['compass', 'competitors', '--part', part], one);
        assert.equal(out.code, 0, out.err);
        assert.deepEqual([one.sent[0].headers['x-e2e-platform'], one.sent[0].headers['Agw-Js-Conv']], ['compass', 'str'], part);
    }
    assert.deepEqual(APP_HEADERS.map(([k, v]) => `${k}: ${v}`), ['x-e2e-platform: compass', 'Agw-Js-Conv: str']);
    assert.equal(typeof competitors.readFeature, 'function');
});

test('track-competitor: a preview reads and writes nothing; it shows the state now, the limits as the platform sends them, and the request', async () => {
    const state = freshTrack();
    const r = await trackRun(['--type', 'shop', '--id', S1], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.bodies, []);
    const res = r.json();
    assert.equal(res.command, 'track-competitor');
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['target_id', S1, 'not-tracked', 'tracked', 'PREVIEW']);
    assert.deepEqual(res.read.tracked, 1);
    assert.equal(res.read.limit, 5, 'the shop list\'s own total_limit');
    assert.equal(res.read.curShopStatus, 1);
    assert.deepEqual(res.read.modify, { cnt: 21, nowCnt: 22 }, 'the shop pair, not the product or another pair');
    const product = await trackRun(['--type', 'product', '--id', C1], freshTrack());
    assert.equal(product.json().read.limit, 12, 'the product limit is permission_detail.competitor_product_cnt');
    assert.deepEqual(product.json().read.modify, { cnt: 23, nowCnt: 24 });
    assert.equal(product.json().read.curShopStatus, undefined);
});

test('track-competitor: a real write — identity, the read, the conflict re-read, ONE write, the read-back: VERIFIED_SUCCESS; nothing to restore with', async () => {
    const state = freshTrack();
    const r = await trackRun(['--type', 'shop', '--id', S1, '--from', 'not-tracked', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [
        `GET ${IDENTITY_PATH} [identity-precheck]`, `GET ${SHOPS_PATH}`, `GET ${PERMISSION_PATH}`, `GET ${SHOPS_PATH}`, `POST ${SET_PATH} [write]`, `GET ${SHOPS_PATH}`,
    ]);
    assert.deepEqual(state.shops.tracked, [S2, S1]);
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'tracked');
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(), /restore is empty on purpose/);
    noSecrets(r);
    const p = await trackRun(['--type', 'product', '--id', C1, '--execute'], freshTrack());
    assert.equal(p.code, 0, p.err);
    assert.equal(item(p).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(seen(p.platform), [`GET ${PRODUCTS_PATH}`, `GET ${PERMISSION_PATH}`, `POST ${SET_PATH} [write]`, `GET ${PRODUCTS_PATH}`]);
    assert.match(p.err, /no identity check was requested for this write/);
});

test('track-competitor: an expired target reads as expired and is written; a tracked one is NO_CHANGE_NEEDED; another login stops everything', async () => {
    const expired = await trackRun(['--type', 'shop', '--id', S1, '--from', 'expired', '--execute'], freshTrack('ok', { shops: { tracked: [S2], expired: [S1] } }));
    assert.equal(expired.code, 0, expired.err);
    assert.equal(item(expired).currentValue, 'expired');
    assert.equal(item(expired).outcome, 'VERIFIED_SUCCESS');
    const same = await trackRun(['--type', 'shop', '--id', S2, '--execute'], freshTrack());
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(same.platform.writes(), []);
    assert.equal(same.json().request, undefined);
    const other = await trackRun(['--type', 'shop', '--id', S1, '--execute', '--expect-shop-id', SHOP], freshTrack('ok', { shop: OTHER_SHOP }));
    assert.equal(other.code, 79);
    assert.deepEqual(seen(other.platform), [`GET ${IDENTITY_PATH} [identity-precheck]`]);
});

test('track-competitor: a target that reads EXPIRED carries a caution — the page sends re-adding an expired competitor to the competitor-management page, so this board-button request is not evidenced for it — in the result, on stderr and in the help; a live target carries none', async () => {
    assert.equal(typeof trackCompetitor.EXPIRED_CAUTION, 'string');
    for (const [type, id, lists] of [['shop', S1, { shops: { tracked: [S2], expired: [S1] } }], ['product', C1, { products: { tracked: [], expired: [C1] } }]]) {
        for (const flags of [[], ['--execute']]) {
            const label = `${type} ${flags.join(' ')}`;
            const r = await trackRun(['--type', type, '--id', id, ...flags], freshTrack('ok', lists));
            assert.equal(r.code, 0, `${label}: ${r.err}`);
            assert.equal(item(r).currentValue, 'expired', label);
            assert.equal(r.json().read.caution, trackCompetitor.EXPIRED_CAUTION, label);
            assert.match(r.json().read.caution, /去竞店管理可再次添加使用/, label);
            assert.match(r.json().read.caution, /append_competitor/, label);
            assert.match(r.json().read.caution, /NOT evidenced/, label);
            assert.match(r.err, /note: this target reads EXPIRED/, `${label}: the caution is also said on stderr`);
            // the caution is not a refusal: a preview sends no write, an execute sends the one request and the read-back decides
            assert.equal(r.platform.writes().length, flags.length, label);
        }
    }
    // a target that is tracked or not tracked carries no caution, in the result or on stderr
    for (const [type, id] of [['shop', S1], ['shop', S2], ['product', C1], ['product', C2]]) {
        const r = await trackRun(['--type', type, '--id', id], freshTrack());
        assert.equal(r.code, 0, r.err);
        assert.equal(Object.hasOwn(r.json().read, 'caution'), false, `${type} ${id}`);
        assert.doesNotMatch(r.err, /EXPIRED/, `${type} ${id}`);
    }
    assert.match(trackCompetitor.help, /An EXPIRED target/);
    assert.match(trackCompetitor.help, /去竞店管理可再次添加使用/);
    assert.match(trackCompetitor.help, /NOT evidenced/);
});

test('track-competitor: the platform\'s limits are shown, not enforced — a full list, or the competitor feature off, still sends and lets the platform answer', async () => {
    const full = await trackRun(['--type', 'shop', '--id', S1, '--execute'], freshTrack('refuse-st', { limit: 1 }));
    assert.equal(full.json().read.limit, 1);
    assert.equal(full.json().read.tracked, 1);
    assert.equal(full.platform.writes().length, 1, 'no threshold of ours');
    assert.equal(item(full).outcome, 'FAILED');
    assert.match(item(full).detail, /st 40001 — 测试：已达上限 <digits>/);
    assert.equal(full.code, 1);
    noSecrets(full);
    const off = await trackRun(['--type', 'shop', '--id', S1], freshTrack('ok', { status: 2 }));
    assert.equal(off.json().read.curShopStatus, 2);
    assert.equal(off.code, 0, off.err);
    assert.equal(off.json().request.body.target_id, S1);
});

test('track-competitor: the approved state no longer holds — STATE_CONFLICT (also when it changes between the read and the send); nothing is written', async () => {
    const stale = await trackRun(['--type', 'shop', '--id', S1, '--from', 'tracked', '--execute'], freshTrack());
    assert.equal(stale.code, 1);
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.match(item(stale).detail, /approved baseline was tracked, but this target currently reads not-tracked/);
    assert.deepEqual(stale.platform.writes(), []);
    const state = freshTrack();
    let reads = 0;
    const platform = stage((e, n, t) => {
        if (e.url.pathname === SHOPS_PATH) { reads += 1; if (reads === 2) state.shops.tracked.push(S1); }
        return trackPlatform(state)(e, n, t);
    });
    const r = await run(['compass', 'track-competitor', '--type', 'shop', '--id', S1, '--from', 'not-tracked', '--execute'], platform);
    assert.equal(r.code, 1);
    assert.match(item(r).detail, /state changed after approval \(approved not-tracked, now tracked\)/);
    assert.deepEqual(platform.writes(), []);
    const preview = await trackRun(['--type', 'shop', '--id', S1, '--from', 'tracked'], freshTrack());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
});

test('track-competitor: the platform refuses; the answer is lost, empty or without data; accepted and not applied; a wall; the token step — every outcome is what the evidence supports', async () => {
    const refused = await trackRun(['--type', 'product', '--id', C1, '--execute'], freshTrack('refuse-st'));
    assert.equal(item(refused).outcome, 'FAILED');
    assert.match(item(refused).detail, /A later read confirms the value did not change/);
    assert.equal(refused.platform.writes().length, 1);
    const lost = await trackRun(['--type', 'product', '--id', C1, '--execute'], freshTrack('lost'));
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(lost.platform.writes().length, 1);
    const empty = await trackRun(['--type', 'product', '--id', C1, '--execute'], freshTrack('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /not JSON \(HTTP 200, 0 bytes\)/);
    const noData = await trackRun(['--type', 'product', '--id', C1, '--execute'], freshTrack('no-data'));
    assert.equal(item(noData).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(noData).detail, /carries no data/);
    const ignored = await trackRun(['--type', 'product', '--id', C1, '--execute'], freshTrack('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /still shows the previous value/);
    const wall = await trackRun(['--type', 'product', '--id', C1, '--execute'], freshTrack('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(seen(wall.platform).at(-1), `POST ${SET_PATH} [write]`);
    const token = await trackRun(['--type', 'product', '--id', C1, '--execute'], freshTrack('token-login'));
    assert.equal(token.code, 77);
    assert.equal(item(token).notSent, true);
    assert.equal(token.json().platformWrites, 0);
});

test('track-competitor: a list that lists the target twice or in both lists, a row without its id, a missing limit — a changed answer stops the run before any write', async () => {
    const cases = {
        'the shop twice': { path: SHOPS_PATH, answer: () => shopsAnswer({ tracked: [S1, S1] }), type: 'shop' },
        'the shop in both lists': { path: SHOPS_PATH, answer: () => shopsAnswer({ tracked: [S1], expired: [S1] }), type: 'shop' },
        'a shop row without shop_info.shop_id': { path: SHOPS_PATH, answer: () => ok({ cur_shop_status: 1, expired_shop: [], has_mask: false, total_limit: 5, selected_shop: [{ shop_info: {} }] }), type: 'shop' },
        'no total_limit': { path: SHOPS_PATH, answer: () => ok({ cur_shop_status: 1, expired_shop: [], has_mask: false, selected_shop: [] }), type: 'shop' },
        'the product in both lists': { path: PRODUCTS_PATH, answer: () => productsAnswer({ tracked: [C1], expired: [C1] }), type: 'product' },
        'a product row without product_info.id': { path: PRODUCTS_PATH, answer: () => ok({ expired_product: [], has_mask: false, selected_product: [{ product_info: { name: 'x' } }] }), type: 'product' },
        'selected_product is an object': { path: PRODUCTS_PATH, answer: () => ok({ expired_product: [], has_mask: false, selected_product: {} }), type: 'product' },
        'permission without a field': { path: PERMISSION_PATH, answer: () => ok({ competitor_shop_cnt: 1 }), type: 'shop' },
    };
    for (const [name, c] of Object.entries(cases)) {
        const state = freshTrack();
        const platform = stage((e, n, t) => (e.url.pathname === c.path ? c.answer() : trackPlatform(state)(e, n, t)));
        const r = await run(['compass', 'track-competitor', '--type', c.type, '--id', S1, '--execute'], platform);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.deepEqual(platform.writes(), [], name);
        assert.deepEqual(state.bodies, [], name);
    }
    const login = stage((e) => (e.url.pathname === SHOPS_PATH ? { st: 10008, msg: '账号未登录' } : ok(true)));
    const l = await run(['compass', 'track-competitor', '--type', 'shop', '--id', S1, '--execute'], login);
    assert.equal(l.code, 77);
    assert.deepEqual(login.writes(), []);
});

test('track-competitor: a read-back that meets a changed answer keeps the row as the send made it and says the verification failed', async () => {
    const state = freshTrack();
    const platform = stage((e, n, t) => {
        if (e.url.pathname === SHOPS_PATH && state.shops.tracked.includes(S1)) return ok({ cur_shop_status: 1, expired_shop: [], has_mask: false, total_limit: 5, selected_shop: 'gone' });
        return trackPlatform(state)(e, n, t);
    });
    const r = await run(['compass', 'track-competitor', '--type', 'shop', '--id', S1, '--execute'], platform);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*SCHEMA_MISMATCH/);
    assert.equal(platform.writes().length, 1);
});

test('track-competitor: a written agreement — one target whose NOTE names its kind (equal to --type); a stale approved state is refused', async () => {
    const good = await trackRun(['--type', 'shop', '--agreement', agreement([{ id: S1, to: 'tracked', from: 'not-tracked', note: 'shop' }]), '--execute'], freshTrack());
    assert.equal(good.code, 0, good.err);
    assert.equal(item(good).outcome, 'VERIFIED_SUCCESS');
    assert.equal(good.platform.writes().length, 1);
    assert.equal(JSON.parse(good.platform.writes()[0].body).competition_type, 1);
    const product = await trackRun(['--type', 'product', '--agreement', agreement([{ id: C1, to: 'tracked', note: 'product' }]), '--execute'], freshTrack());
    assert.equal(product.code, 0, product.err);
    assert.equal(JSON.parse(product.platform.writes()[0].body).competition_type, 2);
    const stale = await trackRun(['--type', 'shop', '--agreement', agreement([{ id: S1, to: 'tracked', from: 'expired', note: 'shop' }]), '--execute'], freshTrack());
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.deepEqual(stale.platform.writes(), []);
});

test('track-competitor: an agreement approved for one kind cannot be run as the other — the note is required and must equal --type (finding CP-W-06), before anything is opened', async () => {
    const same = '5000000009'; // one number that could be a shop id or a product id: only the note says which
    const cases = [
        ['--type', 'product', '--agreement', agreement([{ id: same, to: 'tracked', note: 'shop' }])],
        ['--type', 'shop', '--agreement', agreement([{ id: same, to: 'tracked', note: 'product' }])],
        ['--type', 'shop', '--agreement', agreement([{ id: same, to: 'tracked' }])],
        ['--type', 'shop', '--agreement', agreement([{ id: same, to: 'tracked', note: '' }])],
        ['--type', 'shop', '--agreement', agreement([{ id: same, to: 'tracked', note: 'Shop' }])],
        ['--type', 'shop', '--agreement', agreement([{ id: same, to: 'tracked', note: 'the shop' }])],
        ['--type', 'shop', '--agreement', agreement([{ id: same, to: 'tracked', note: 'toString' }])],
    ];
    for (const argv of cases) {
        const platform = stage(() => { throw new Error('nothing may be asked'); });
        const r = await run(['compass', 'track-competitor', ...argv, '--execute'], platform);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, /its "note" must be "(shop|product)"/, argv.join(' '));
        assert.equal(platform.box.made, 0);
        assert.deepEqual(platform.sent, []);
    }
});

test('track-competitor: the result names the kind and carries the page\'s own gate as a statement that it is NOT checked (finding CP-W-02)', async () => {
    const r = await trackRun(['--type', 'shop', '--id', S1], freshTrack());
    assert.equal(r.json().type, 'shop');
    assert.match(r.json().read.pageGate, /is_addible/);
    assert.match(r.json().read.pageGate, /NOT checked/);
    assert.match(r.json().read.pageGate, /rank-shop --raw/);
    assert.equal(trackCompetitor.PAGE_GATE, r.json().read.pageGate);
    // and it really is not checked: a target the board would mark not addible is sent like any other (the platform decides)
    const exec = await trackRun(['--type', 'shop', '--id', S1, '--execute'], freshTrack());
    assert.equal(exec.platform.writes().length, 1);
    assert.match(trackCompetitor.help, /page's own gate is NOT checked/);
    assert.match(trackCompetitor.help, /is_addible/);
});

test('track-competitor: usage errors come before anything is opened or sent (accounts and live rooms are not offered; prototype keys are not types or states)', async () => {
    const file = agreement([{ id: S1, to: 'tracked' }]);
    const two = agreement([{ id: S1, to: 'tracked' }, { id: S2, to: 'tracked' }]);
    const untrack = agreement([{ id: S1, to: 'untracked' }]);
    const badFrom = agreement([{ id: S1, to: 'tracked', from: 'constructor' }]);
    const cases = [
        [], ['--type', 'shop'], ['--id', S1], ['--type', 'account', '--id', S1], ['--type', 'live-room', '--id', S1], ['--type', 'Shop', '--id', S1], ['--type', '', '--id', S1],
        ['--type', 'constructor', '--id', S1], ['--type', 'toString', '--id', S1], ['--type', '__proto__', '--id', S1], ['--type', 'hasOwnProperty', '--id', S1],
        ['--type', 'shop', '--id', 'abc'], ['--type', 'shop', '--id', '007'], ['--type', 'shop', '--id', `${S1},${S2}`],
        ['--type', 'shop', '--id', S1, '--from', 'constructor'], ['--type', 'shop', '--id', S1, '--from', 'toString'], ['--type', 'shop', '--id', S1, '--from', 'Tracked'],
        ['--type', 'shop', '--id', S1, '--agreement', file], ['--type', 'shop', '--from', 'tracked', '--agreement', file], ['--agreement', file],
        ['--type', 'shop', '--agreement', '/nonexistent.json'], ['--type', 'shop', '--agreement', two], ['--type', 'shop', '--agreement', untrack], ['--type', 'shop', '--agreement', badFrom],
        ['--type', 'shop', '--id', S1, '--transport', 'http', '--session-file', 'x'], ['--type', 'shop', '--id', S1, '--transport', 'browser'], ['--type', 'shop', '--id', S1, '--nope'],
    ];
    for (const argv of cases) {
        const platform = stage(() => { throw new Error('nothing may be asked'); });
        const r = await run(['compass', 'track-competitor', ...argv], platform);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(platform.box.made, 0, argv.join(' '));
        assert.deepEqual(platform.sent, [], argv.join(' '));
    }
});

test('track-competitor: DY_TRANSPORT never turns it into an HTTP write; help states the platform function, the state change, the gate that is not checked, the restore that does not exist and what was not verified', async () => {
    const r = await trackRun(['--type', 'shop', '--id', S1], freshTrack(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    const h = trackCompetitor.help;
    assert.match(h.split('\n')[0], /^dy compass track-competitor — .* \(WRITE: a preview unless --execute\)$/);
    assert.doesNotMatch(h, /STAGED/);
    assert.match(h, /POST \/compass_api\/shop\/common\/competition\/set_competition_item_status/);
    assert.match(h, /Platform function:/);
    assert.match(h, /State change:/);
    assert.match(h, /the page transport is the way this write was designed for/);
    assert.match(h, /--transport http is refused/);
    assert.match(h, /Restore: none is offered/);
    assert.match(h, /may count against the platform's competitor-modify quota|what consumes them was not found/);
    assert.match(h, /"note" is REQUIRED and names the/);
    assert.match(h, /grade B/);
    assert.match(h, /never done/);
    assert.match(h, /never seen/);
});

test('competitor-feature: the write request is exactly the one the page\'s code builds — POST modify_shop_status, the JSON object {"shop_status":1} (on) or {"shop_status":2} (off), Content-Type application/json and NO app headers (finding CP-W-01)', async () => {
    for (const [to, from, code] of [['on', false, 1], ['off', true, 2]]) {
        const state = freshFeature('ok', { on: from });
        const r = await featureRun(['--to', to, '--execute'], state);
        assert.equal(r.code, 0, r.err);
        const [w] = r.platform.writes();
        assert.equal(r.platform.writes().length, 1, to);
        assert.equal(w.method, 'POST');
        assert.equal(w.url.pathname, MODIFY_PATH);
        assert.equal(w.url.search, '', 'no query field of ours: the page\'s SDK adds the signature');
        assert.equal(w.bodyType, 'json');
        assert.equal(w.body, `{"shop_status":${code}}`);
        assert.equal(JSON.parse(w.body).shop_status, code, 'the page\'s enum value as a number, not text and not a boolean');
        assert.equal(w.headers['Content-Type'], 'application/json', 'axios 0.21.4\'s default for an object payload');
        assert.equal(w.headers['x-e2e-platform'], undefined, 'the switch\'s endpoint is declared with a bare createRequest: none of its 39 captured GETs carries it');
        assert.equal(w.headers['Agw-Js-Conv'], undefined);
        assert.deepEqual(r.json().request, { method: 'POST', path: MODIFY_PATH, body: { shop_status: code } });
        assert.deepEqual(state.bodies, [{ shop_status: code }]);
    }
});

test('competitor-feature: the read is the page\'s own GET shop_status without a query of ours, one request per read', async () => {
    const r = await featureRun(['--to', 'on'], freshFeature());
    assert.deepEqual(seen(r.platform), [`GET ${FEATURE_PATH}`]);
    for (const s of r.platform.sent) {
        assert.equal(s.method, 'GET');
        assert.equal(s.body, null);
        assert.equal(s.url.search, '');
    }
});

test('competitor-feature: a preview reads and writes nothing; it shows the switch now, the two other flags each as itself, the page\'s own words and the request', async () => {
    const state = freshFeature('ok', { on: false, isShow: true, threshold: false });
    const r = await featureRun(['--to', 'on'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.bodies, []);
    const res = r.json();
    assert.equal(res.command, 'competitor-feature');
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['setting', 'competitor-feature', 'off', 'on', 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'POST', path: MODIFY_PATH, body: { shop_status: 1 } });
    assert.deepEqual([res.read.currShopOpening, res.read.isShow, res.read.thresholdResult], [false, true, false]);
    assert.match(res.read.pageSays, /开启后其他商家可添加本店铺/);
    assert.match(res.read.note, /competitorPermission/);
    // the other way round: every flag has the other value, so a reader that took one for another would show it
    const flipped = await featureRun(['--to', 'on'], freshFeature('ok', { on: true, isShow: false, threshold: true }));
    assert.deepEqual([flipped.json().read.currShopOpening, flipped.json().read.isShow, flipped.json().read.thresholdResult], [true, false, true]);
    assert.deepEqual([item(flipped).currentValue, item(flipped).outcome], ['on', 'NO_CHANGE_NEEDED']);
    assert.equal(flipped.json().request, undefined, 'nothing to send: no request is shown');
});

test('competitor-feature: a real write — identity, the read, the conflict re-read, ONE write, the read-back: VERIFIED_SUCCESS; nothing to restore with', async () => {
    const state = freshFeature();
    const r = await featureRun(['--to', 'on', '--from', 'off', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [
        `GET ${IDENTITY_PATH} [identity-precheck]`, `GET ${FEATURE_PATH}`, `GET ${FEATURE_PATH}`, `POST ${MODIFY_PATH} [write]`, `GET ${FEATURE_PATH}`,
    ]);
    assert.equal(state.on, true);
    assert.equal(r.json().overall, 'VERIFIED');
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'on');
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(), /restore is empty on purpose/);
    assert.equal(r.json().platformWrites, 1);
    noSecrets(r);
    // without --from there is no conflict re-read; without --expect-* the run says so once and still goes out
    const bare = await featureRun(['--to', 'on', '--execute'], freshFeature());
    assert.equal(bare.code, 0, bare.err);
    assert.deepEqual(seen(bare.platform), [`GET ${FEATURE_PATH}`, `POST ${MODIFY_PATH} [write]`, `GET ${FEATURE_PATH}`]);
    assert.match(bare.err, /no identity check was requested for this write/);
});

test('competitor-feature: already on is NO_CHANGE_NEEDED — nothing is written; another login stops everything, not even the read is sent', async () => {
    const same = await featureRun(['--to', 'on', '--from', 'on', '--execute'], freshFeature('ok', { on: true }));
    assert.equal(same.code, 0, same.err);
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(same.platform.writes(), []);
    assert.equal(same.json().request, undefined);
    const other = await featureRun(['--to', 'on', '--execute', '--expect-shop-id', SHOP], freshFeature('ok', { shop: OTHER_SHOP }));
    assert.equal(other.code, 79);
    assert.deepEqual(seen(other.platform), [`GET ${IDENTITY_PATH} [identity-precheck]`]);
    noSecrets(other);
});

test('competitor-feature: the flags the page gates on are shown, not enforced — threshold_result false or is_show false still sends and lets the platform answer', async () => {
    for (const [isShow, threshold] of [[false, false], [true, false], [false, true]]) {
        const refused = await featureRun(['--to', 'on', '--execute'], freshFeature('refuse-st', { isShow, threshold }));
        assert.equal(refused.platform.writes().length, 1, `no threshold of ours (is_show ${isShow}, threshold_result ${threshold})`);
        assert.equal(item(refused).outcome, 'FAILED');
        assert.match(item(refused).detail, /st 40001 — 测试：暂时不能开启 <digits>/);
        assert.equal(refused.code, 1);
        assert.deepEqual([refused.json().read.isShow, refused.json().read.thresholdResult], [isShow, threshold]);
        noSecrets(refused);
    }
    const accepted = await featureRun(['--to', 'on', '--execute'], freshFeature('ok', { threshold: false }));
    assert.equal(accepted.code, 0, accepted.err);
    assert.equal(item(accepted).outcome, 'VERIFIED_SUCCESS');
});

test('competitor-feature: the approved state no longer holds — STATE_CONFLICT (also when it changes between the read and the send); nothing is written', async () => {
    const stale = await featureRun(['--to', 'on', '--from', 'on', '--execute'], freshFeature());
    assert.equal(stale.code, 1);
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.match(item(stale).detail, /approved baseline was on, but this target currently reads off/);
    assert.deepEqual(stale.platform.writes(), []);
    const state = freshFeature('ok', { readHook: (n, st) => { if (n === 2) st.on = true; } });
    const raced = await featureRun(['--to', 'on', '--from', 'off', '--execute'], state);
    assert.equal(raced.code, 1);
    assert.match(item(raced).detail, /state changed after approval \(approved off, now on\)/);
    assert.deepEqual(raced.platform.writes(), []);
    const preview = await featureRun(['--to', 'on', '--from', 'on'], freshFeature());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
});

test('competitor-feature: the platform refuses; the answer is lost, empty, without data or with data false; accepted and not applied; a wall; the token step — every outcome is what the evidence supports', async () => {
    const refused = await featureRun(['--to', 'on', '--execute'], freshFeature('refuse-st'));
    assert.equal(item(refused).outcome, 'FAILED');
    assert.match(item(refused).detail, /A later read confirms the value did not change/);
    assert.equal(refused.platform.writes().length, 1);
    const lost = await featureRun(['--to', 'on', '--execute'], freshFeature('lost'));
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    assert.equal(lost.platform.writes().length, 1, 'never sent again');
    const empty = await featureRun(['--to', 'on', '--execute'], freshFeature('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /not JSON \(HTTP 200, 0 bytes\)/);
    for (const set of ['no-data', 'false-data']) {
        const r = await featureRun(['--to', 'on', '--execute'], freshFeature(set));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', set);
        assert.match(item(r).detail, /carries no data/, set);
        assert.equal(r.platform.writes().length, 1, set);
    }
    const ignored = await featureRun(['--to', 'on', '--execute'], freshFeature('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /still shows the previous value/);
    const wall = await featureRun(['--to', 'on', '--execute'], freshFeature('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(seen(wall.platform).at(-1), `POST ${MODIFY_PATH} [write]`, 'no read-back after a wall');
    const token = await featureRun(['--to', 'on', '--execute'], freshFeature('token-login'));
    assert.equal(token.code, 77);
    assert.equal(item(token).notSent, true);
    assert.equal(token.json().platformWrites, 0);
});

test('competitor-feature: a changed shop_status answer, a platform error or a login answer in the read stops the run before any write', async () => {
    const cases = {
        'curr_shop_opening missing': () => ok({ is_show: true, threshold_result: true }),
        'curr_shop_opening the number 1': () => ok({ curr_shop_opening: 1, is_show: true, threshold_result: true }),
        'curr_shop_opening the text "false"': () => ok({ curr_shop_opening: 'false', is_show: true, threshold_result: true }),
        'is_show missing': () => ok({ curr_shop_opening: false, threshold_result: true }),
        'threshold_result null': () => ok({ curr_shop_opening: false, is_show: true, threshold_result: null }),
        'data missing': () => ({ st: 0, msg: '' }),
        'data a list': () => ok([]),
        'not JSON': () => '<html></html>',
    };
    for (const [name, answer] of Object.entries(cases)) {
        const state = freshFeature();
        const platform = stage((e, n, t) => (e.url.pathname === FEATURE_PATH ? answer() : featurePlatform(state)(e, n, t)));
        const r = await run(['compass', 'competitor-feature', '--to', 'on', '--execute'], platform);
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.deepEqual(platform.writes(), [], name);
        assert.deepEqual(state.bodies, [], name);
    }
    const refusedRead = stage((e) => (e.url.pathname === FEATURE_PATH ? { st: 100704, msg: '服务器错误' } : ok(true)));
    const a = await run(['compass', 'competitor-feature', '--to', 'on', '--execute'], refusedRead);
    assert.equal(a.code, 1);
    assert.match(a.err, /PLATFORM_ERROR.*st 100704/);
    assert.deepEqual(refusedRead.writes(), []);
    const login = stage((e) => (e.url.pathname === FEATURE_PATH ? { st: 10008, msg: '账号未登录' } : ok(true)));
    const l = await run(['compass', 'competitor-feature', '--to', 'on', '--execute'], login);
    assert.equal(l.code, 77);
    assert.deepEqual(login.writes(), []);
});

test('competitor-feature: a read-back that meets a changed answer keeps the row as the send made it and says the verification failed', async () => {
    const state = freshFeature('ok', { readHook: (n, st) => (st.on ? { st: 0, msg: '', data: { curr_shop_opening: 'yes', is_show: true, threshold_result: true } } : undefined) });
    const r = await featureRun(['--to', 'on', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*SCHEMA_MISMATCH/);
    assert.equal(r.platform.writes().length, 1);
});

test('competitor-feature: usage errors come before anything is opened or sent (--to is on or off only; there is no id, type or agreement; prototype keys are not states)', async () => {
    const cases = [
        [], ['--execute'], ['--to', 'On'], ['--to', 'OFF'], ['--to', ''], ['--to', 'true'], ['--to', '1'], ['--to', '2'], ['--to', 'constructor'], ['--to', 'toString'], ['--to', '__proto__'],
        ['--to', 'on', '--from', 'constructor'], ['--to', 'on', '--from', 'toString'], ['--to', 'on', '--from', '__proto__'], ['--to', 'on', '--from', 'Off'], ['--to', 'on', '--from', ''],
        ['--to', 'off', '--from', 'hasOwnProperty'], ['--to', 'on', '--from', 'not-tracked'], ['--to', 'on', '--id', S1], ['--to', 'off', '--type', 'shop'],
        ['--to', 'on', '--agreement', '/nonexistent.json'], ['on'], ['--to', 'on', '--transport', 'http', '--session-file', 'x'], ['--to', 'off', '--transport', 'http'],
        ['--to', 'on', '--transport', 'browser'], ['--to', 'on', '--nope'],
    ];
    for (const argv of cases) {
        const platform = stage(() => { throw new Error('nothing may be asked'); });
        const r = await run(['compass', 'competitor-feature', ...argv], platform);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(platform.box.made, 0, argv.join(' '));
        assert.deepEqual(platform.sent, [], argv.join(' '));
    }
    const missing = await run(['compass', 'competitor-feature', '--execute'], stage(() => { throw new Error('nothing may be asked'); }));
    assert.match(missing.err, /--to is required: on \| off/);
    const wrong = await run(['compass', 'competitor-feature', '--to', 'yes'], stage(() => { throw new Error('nothing may be asked'); }));
    assert.match(wrong.err, /--to must be one of: off, on \(got "yes"\)/);
});

test('competitor-feature --to off: the same command, the other direction — a preview shows the page\'s dialog text (7 days) and says it is irreversible; a real write is verified by reading the switch OFF', async () => {
    const preview = await featureRun(['--to', 'off', '--from', 'on'], freshFeature('ok', { on: true }));
    assert.equal(preview.code, 0, preview.err);
    assert.deepEqual([item(preview).currentValue, item(preview).desiredValue, item(preview).outcome], ['on', 'off', 'PREVIEW']);
    assert.deepEqual(preview.json().request, { method: 'POST', path: MODIFY_PATH, body: { shop_status: 2 } });
    assert.equal(preview.json().to, 'off');
    assert.match(preview.json().read.pageSays, /关闭后7天内无法重新开启/);
    assert.match(preview.json().read.pageSays, /其他商家不可添加本店铺/);
    assert.match(preview.json().read.irreversible, /cannot be turned on again for 7 days/);
    assert.deepEqual(preview.platform.writes(), []);
    const state = freshFeature('ok', { on: true });
    const r = await featureRun(['--to', 'off', '--from', 'on', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [
        `GET ${IDENTITY_PATH} [identity-precheck]`, `GET ${FEATURE_PATH}`, `GET ${FEATURE_PATH}`, `POST ${MODIFY_PATH} [write]`, `GET ${FEATURE_PATH}`,
    ]);
    assert.equal(state.on, false);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'off');
    assert.deepEqual(r.json().restore, [], 'no way back is promised: the page locks the switch for seven days');
    assert.match(r.json().notes.join(), /restore is empty on purpose/);
    assert.equal(r.json().platformWrites, 1);
    // already off: nothing is sent; the approved state drifted: refused
    const same = await featureRun(['--to', 'off', '--execute'], freshFeature('ok', { on: false }));
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(same.platform.writes(), []);
    const stale = await featureRun(['--to', 'off', '--from', 'off', '--execute'], freshFeature('ok', { on: true }));
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.deepEqual(stale.platform.writes(), []);
    // the platform refuses (inside its lock period, say): FAILED with its words, the read-back says the switch did not change
    const refused = await featureRun(['--to', 'off', '--execute'], freshFeature('refuse-st', { on: true }));
    assert.equal(item(refused).outcome, 'FAILED');
    assert.match(item(refused).detail, /A later read confirms the value did not change/);
    assert.equal(refused.platform.writes().length, 1);
    // an off that the platform accepted and did not apply, and one whose answer was lost
    assert.equal(item(await featureRun(['--to', 'off', '--execute'], freshFeature('ignored', { on: true }))).outcome, 'ACCEPTED_UNVERIFIED');
    const lost = await featureRun(['--to', 'off', '--execute'], freshFeature('lost', { on: true }));
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(lost.platform.writes().length, 1);
});

test('competitor-feature --to on: the threshold flag that makes the page show its 暂未解锁 screen is a warning in the result, never a gate (finding CP-W-03); off never carries that warning', async () => {
    const locked = await featureRun(['--to', 'on'], freshFeature('ok', { threshold: false }));
    assert.match(locked.json().read.warning, /thresholdResult is false/);
    assert.match(locked.json().read.pageSays, /开启后其他商家可添加本店铺/);
    assert.equal(locked.json().read.irreversible, undefined);
    const open = await featureRun(['--to', 'on'], freshFeature('ok', { threshold: true }));
    assert.equal(open.json().read.warning, undefined);
    const off = await featureRun(['--to', 'off'], freshFeature('ok', { on: true, threshold: false }));
    assert.equal(off.json().read.warning, undefined);
});

test('competitor-feature: DY_TRANSPORT never turns it into an HTTP write; help states the platform function, what the page says on and off do to other merchants, the 7-day lock and what was not verified', async () => {
    const r = await featureRun(['--to', 'on'], freshFeature(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(r.code, 0, r.err);
    // without the stand-in transport the variable does not choose HTTP for a write: the page transport is tried (its debugging port is closed here)
    const out = [];
    const err = [];
    const code = await main(['compass', 'competitor-feature', '--to', 'on'], {
        stdout: { write: (x) => out.push(x) }, stderr: { write: (x) => err.push(x) }, commands: COMMANDS, now: NOW,
        env: { DY_TRANSPORT: 'http', DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: '/nonexistent/dy-session.json' },
    });
    assert.equal(code, 1);
    assert.match(err.join(''), /CDP_UNREACHABLE/);
    assert.doesNotMatch(err.join(''), /session/i, 'no HTTP session was looked for');
    assert.equal(out.join(''), '');
    const h = competitorFeature.help;
    assert.match(h.split('\n')[0], /^dy compass competitor-feature — .* \(WRITE: a preview unless --execute\)$/);
    assert.doesNotMatch(h, /STAGED/);
    assert.match(h, /POST \/compass_api\/shop\/mall\/competitor_management\/modify_shop_status/);
    assert.match(h, /\{"shop_status": 1\} \(on\) or \{"shop_status": 2\} \(off\)/);
    assert.match(h, /Platform function:/);
    assert.match(h, /开启后其他商家可添加本店铺\/本店商品\/自营账号\/自营直播间/);
    assert.match(h, /关闭后7天内无法重新开启/);
    assert.match(h, /立即开启/);
    assert.match(h, /THIS CANNOT BE TAKEN BACK BY THIS TOOL/);
    assert.match(h, /Restore: none is promised/);
    assert.match(h, /the page transport is the way this write was designed for/);
    assert.match(h, /--transport http is refused/);
    assert.match(h, /dy compass\ncompetitors --part feature/);
    assert.match(h, /grade B/);
    assert.match(h, /never seen/);
});

test('track-competitor over the real page transport: the request handed to the page and the way the write is counted', async () => {
    const state = freshTrack();
    const handle = trackPlatform(state);
    const lines = [];
    const r = await throughRealPage(['track-competitor', '--type', 'shop', '--id', S1, '--execute'], (u, p) => handle({ url: u, body: p.body, method: p.method }, 0), lines);
    assert.equal(r.code, 0, r.err);
    const write = r.t.asked.find((p) => p.method === 'POST');
    assert.equal(write.url, `https://compass.jinritemai.com${SET_PATH}`);
    assert.equal(write.body, '{"competition_type":1,"target_id":"5000000001","status":1}');
    assert.equal(lines.filter((l) => l.purpose === 'write').length, r.json().platformWrites);
    assert.equal(r.t.closedConn, 1);
    assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
});


test('competitor-feature over the real page transport: the request handed to the page and the way the write is counted', async () => {
    const state = freshFeature();
    const handle = featurePlatform(state);
    const lines = [];
    const r = await throughRealPage(['competitor-feature', '--to', 'on', '--execute', '--expect-shop-id', SHOP], (u, p) => handle({ url: u, body: p.body, method: p.method }, 0), lines);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.t.asked.map((p) => `${p.method} ${new URL(p.url).pathname}`), [`GET ${IDENTITY_PATH}`, `GET ${FEATURE_PATH}`, `POST ${MODIFY_PATH}`, `GET ${FEATURE_PATH}`]);
    const write = r.t.asked.find((p) => p.method === 'POST');
    assert.equal(write.url, `https://compass.jinritemai.com${MODIFY_PATH}`, 'no query field of ours');
    assert.equal(write.body, '{"shop_status":1}');
    assert.deepEqual(write.headers.map(([k, v]) => `${k}: ${v}`), ['Content-Type: application/json'], 'no app headers on this endpoint');
    assert.equal(write.withCredentials, false);
    assert.deepEqual(lines.map((l) => [l.method, l.purpose, l.answered]), [['GET', 'identity-precheck', true], ['GET', 'request', true], ['POST', 'write', true], ['GET', 'request', true]]);
    assert.equal(lines.filter((l) => l.purpose === 'write').length, r.json().platformWrites);
    assert.equal(r.t.requests, 4);
    assert.equal(r.t.closedConn, 1, 'the connection is closed when the run ends');
    assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().transport.kind, 'page');
});


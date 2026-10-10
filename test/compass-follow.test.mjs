import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as followProduct from '../src/commands/compass/follow-product.mjs';
import * as unfollowProduct from '../src/commands/compass/unfollow-product.mjs';
import * as followCommon from '../src/commands/compass/follow-common.mjs';
import * as productListMod from '../src/commands/compass/product-list.mjs';
import { APP_HEADERS } from '../src/commands/compass/write-common.mjs';
import { followStateOf, trackingQuery } from '../src/commands/compass/product-tracking.mjs';
import { last7Days } from '../src/commands/compass/market-common.mjs';
import { RANGE, configAnswer } from './compass-product-list-fixtures.mjs';
import { LATEST_EARLY, configFailures, pickerConfig } from './compass-picker-fixtures.mjs';
import {
    ADD_PATH, COMMANDS, DELETE_PATH, IDENTITY_PATH, LIST_PATH, OTHER_SHOP, P1, P2, P3, SHOP, agreement, followPlatform, followRun, freshFollow, item,
    listAnswer, listRow, noSecrets, ok, run, seen, stage, throughRealPage, unfollowRun,
} from './compass-write-harness.mjs';

// `compass follow-product` and `compass unfollow-product` — the two directions of the star in 罗盘 商品列表 — against a stand-in platform. Nothing
// here is a platform value: every id, name and number is made up, and the answers use only the shapes the page's code or a capture shows. The
// matrix below runs each behaviour for BOTH commands (the table DIRS says what differs: the endpoint, the state written, the state read first,
// the product the fixture holds in that state); the restore of one is the agreement of the other, which the round-trip tests execute.

const DIRS = {
    'follow-product': {
        mod: followProduct, run: followRun, path: ADD_PATH, want: 'followed', now: 'not-followed', target: P1, done: P2, applied: '1', start: '',
        otherCommand: 'unfollow-product', otherPath: DELETE_PATH, star: /add_focus_product/, endpoint: 'add_focus_product',
    },
    'unfollow-product': {
        mod: unfollowProduct, run: unfollowRun, path: DELETE_PATH, want: 'not-followed', now: 'followed', target: P2, done: P1, applied: '', start: '1',
        otherCommand: 'follow-product', otherPath: ADD_PATH, star: /delete_focus_product/, endpoint: 'delete_focus_product',
    },
};
const both = (name, fn) => {
    for (const [command, d] of Object.entries(DIRS)) test(`${command}: ${name}`, () => fn(command, d));
};
/** A fresh stand-in in which BOTH endpoints do `mode` (so a direction's flags never depend on the other's). */
const fresh = (mode = 'ok', extra = {}) => freshFollow(mode, { unfollow: mode, ...extra });
const wroteBodies = (state) => state.bodies.map(({ path, ...body }) => ({ path, body }));

// ---- the request --------------------------------------------------------------------------------------------------------------

both('the write request is exactly the one the page\'s code builds (method, path, no query, JSON object body, Content-Type, the app\'s headers)', async (command, d) => {
    const state = fresh();
    const r = await d.run(['--id', d.target, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const [w] = r.platform.writes();
    assert.equal(r.platform.writes().length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.url.pathname, d.path);
    assert.equal(w.url.search, '', 'a POST carries no query field of its own: the page SDK adds its signature');
    assert.equal(w.bodyType, 'json');
    assert.equal(w.body, JSON.stringify({ product_id: d.target }), 'one JSON object with the one field the page sends, the id as text');
    assert.equal(typeof JSON.parse(w.body).product_id, 'string');
    assert.equal(w.headers['Content-Type'], 'application/json', 'axios 0.21.4\'s default for an object payload, no charset');
    assert.equal(w.headers['x-e2e-platform'], 'compass');
    assert.equal(w.headers['Agw-Js-Conv'], 'str');
    assert.deepEqual(APP_HEADERS.map(([k]) => k), ['x-e2e-platform', 'Agw-Js-Conv']);
    assert.deepEqual(wroteBodies(state), [{ path: d.path, body: { product_id: d.target } }]);
    assert.deepEqual(r.json().request, { method: 'POST', path: d.path, body: { product_id: d.target } });
    assert.equal(r.json().command, command);
});

test('follow / unfollow: the two commands drive DIFFERENT endpoints with the SAME body — the page\'s star sends {product_id} to add_ or delete_focus_product', async () => {
    const a = await followRun(['--id', P1, '--execute'], fresh());
    const b = await unfollowRun(['--id', P2, '--execute'], fresh());
    assert.equal(a.platform.writes()[0].url.pathname, ADD_PATH);
    assert.equal(b.platform.writes()[0].url.pathname, DELETE_PATH);
    assert.notEqual(ADD_PATH, DELETE_PATH);
    assert.deepEqual(Object.keys(JSON.parse(a.platform.writes()[0].body)), ['product_id']);
    assert.deepEqual(Object.keys(JSON.parse(b.platform.writes()[0].body)), ['product_id']);
    // a delete is not a follow and a follow is not a delete: neither command ever calls the other's endpoint
    assert.deepEqual(a.platform.writes().map((w) => w.url.pathname), [ADD_PATH]);
    assert.deepEqual(b.platform.writes().map((w) => w.url.pathname), [DELETE_PATH]);
});

both('the read is the page\'s product-list request with the id as key_word — every other field is what `compass product-list` sends', async (command, d) => {
    // `compass product-list` reads the page's date configuration first (the last day with data is yesterday here, so the window is the 7 days ending yesterday, as this command sends it)
    const asked = stage((entry) => (entry.url.pathname === RANGE ? configAnswer() : listAnswer([])));
    const plain = await run(['compass', 'product-list'], asked);
    assert.equal(plain.code, 0, plain.err);
    assert.deepEqual(asked.sent.map((s) => s.url.pathname), [RANGE, LIST_PATH]);
    const pageQuery = Object.fromEntries(asked.sent[1].url.searchParams);
    const mine = Object.fromEntries(new URLSearchParams(trackingQuery({ window: last7Days('2026-09-29'), keyword: d.target })));
    assert.deepEqual({ ...mine, key_word: '' }, pageQuery, 'only key_word differs');
    assert.equal(mine.key_word, d.target);
    const r = await d.run(['--id', d.target], fresh());
    const [config, read] = r.platform.sent;
    assert.equal(config.url.pathname, RANGE, 'the page\'s date configuration is read first (compass-follow.test.mjs, further down)');
    assert.equal(read.method, 'GET');
    assert.equal(read.body, null);
    assert.equal(read.url.pathname, LIST_PATH);
    assert.deepEqual(Object.fromEntries(read.url.searchParams), mine);
});

// ---- the flows ----------------------------------------------------------------------------------------------------------------

both('a preview reads the product and writes nothing; it shows the state now, the state asked for and the request', async (command, d) => {
    const state = fresh();
    const r = await d.run(['--id', d.target], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [`GET ${RANGE}`, `GET ${LIST_PATH}`]);
    assert.equal(state.products[d.target], d.start);
    assert.deepEqual(state.bodies, []);
    const res = r.json();
    assert.equal(res.command, command);
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['product_id', d.target, d.now, d.want, 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'POST', path: d.path, body: { product_id: d.target } });
    assert.match(res.note, /nothing was written; add --execute/);
    assert.deepEqual(res.read.window, { dateType: '21', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'data_range_map 21' });
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
});

both('a real write — identity first, the read, the conflict re-read, ONE write, the read-back: VERIFIED_SUCCESS, and the restore entry is the OTHER command\'s agreement', async (command, d) => {
    const state = fresh();
    const r = await d.run(['--id', d.target, '--from', d.now, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [
        `GET ${IDENTITY_PATH} [identity-precheck]`, `GET ${RANGE}`, `GET ${LIST_PATH}`, `GET ${LIST_PATH}`, `POST ${d.path} [write]`, `GET ${LIST_PATH}`,
    ]);
    assert.equal(state.products[d.target], d.applied);
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, d.want);
    assert.deepEqual(res.restore, [{ targetId: d.target, to: d.now, from: d.want }], 'the way back: the other direction, with the state written as the approved current value');
    assert.deepEqual(item(r).restore, { to: d.now, from: d.want });
    assert.equal(res.notes, undefined, 'nothing is restore-empty: the way back exists');
    assert.match(res.wayBack, new RegExp(`dy compass ${d.otherCommand} --agreement`));
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
});

both('without --from there is no conflict re-read; without --expect-* a real write says so once and still goes out', async (command, d) => {
    const r = await d.run(['--id', d.target, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [`GET ${RANGE}`, `GET ${LIST_PATH}`, `POST ${d.path} [write]`, `GET ${LIST_PATH}`]);
    assert.match(r.err, /no identity check was requested for this write/);
});

both('another login — exit 79 and NOTHING else is sent, not the read, not the write', async (command, d) => {
    const state = fresh('ok', { shop: OTHER_SHOP });
    const r = await d.run(['--id', d.target, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(seen(r.platform), [`GET ${IDENTITY_PATH} [identity-precheck]`]);
    assert.deepEqual(state.bodies, []);
    assert.equal(state.products[d.target], d.start);
});

both('already in the state asked for is NO_CHANGE_NEEDED — nothing is written, no request is shown', async (command, d) => {
    const r = await d.run(['--id', d.done, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [`GET ${RANGE}`, `GET ${LIST_PATH}`]);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r).currentValue, d.want);
    assert.equal(r.json().overall, 'NO_CHANGE');
    assert.equal(r.json().request, undefined);
});

both('a product the list does not show is "not found" — never sent, in a preview and in a run', async (command, d) => {
    const preview = await d.run(['--id', '3999999999999999999'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).unlocated, true);
    assert.equal(item(preview).currentValue, '(not found)');
    assert.match(item(preview).detail, /does not appear in the 商品列表/);
    assert.equal(preview.json().request, undefined);
    const run1 = await d.run(['--id', '3999999999999999999', '--execute'], fresh());
    assert.equal(run1.code, 1);
    assert.equal(item(run1).outcome, 'FAILED');
    assert.equal(item(run1).notSent, true);
    assert.equal(run1.json().platformWrites, 0);
    assert.deepEqual(run1.platform.writes(), []);
});

both('the approved state no longer holds — STATE_CONFLICT, and only the read was sent; a preview shows the drift and still exits 0', async (command, d) => {
    const r = await d.run(['--id', d.target, '--from', d.want, '--execute'], fresh());
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, new RegExp(`approved baseline was ${d.want}, but this target currently reads ${d.now}`));
    assert.deepEqual(seen(r.platform), [`GET ${RANGE}`, `GET ${LIST_PATH}`]);
    assert.equal(r.json().overall, 'REFUSED');
    const preview = await d.run(['--id', d.target, '--from', d.want], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
    assert.equal(preview.json().request, undefined);
});

both('someone else changes it between the read and the send — the conflict re-read refuses, nothing is written', async (command, d) => {
    const state = fresh('ok', { hook: (n) => { if (n === 2) state.products[d.target] = d.applied; } });
    const r = await d.run(['--id', d.target, '--from', d.now, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, new RegExp(`state changed after approval \\(approved ${d.now}, now ${d.want}\\)`));
    assert.deepEqual(r.platform.writes(), []);
});

both('the platform refuses in words (data.success false) or with a business code — FAILED with its own words (an id it repeats is masked), the read-back confirms nothing moved, one write, no restore', async (command, d) => {
    const state = fresh('refuse');
    const r = await d.run(['--id', d.target, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /^测试拒绝 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(r.platform.writes().length, 1, 'never retried');
    assert.deepEqual(r.json().restore, [], 'a target the platform refused has nothing to restore');
    assert.equal(r.json().platformWrites, 1);
    assert.equal(state.products[d.target], d.start);
    noSecrets(r);
    const st = await d.run(['--id', d.target, '--execute'], fresh('refuse-st'));
    assert.equal(st.code, 1);
    assert.equal(item(st).outcome, 'FAILED');
    assert.match(item(st).detail, /the platform refused this write and said why: st 40001 — 测试：不能/);
    assert.equal(st.platform.writes().length, 1);
});

both('the answer is lost after the platform applied the write — INDETERMINATE, read back in the state asked for: OBSERVED_DESIRED_STATE, never a success, never re-sent', async (command, d) => {
    const state = fresh('lost');
    const r = await d.run(['--id', d.target, '--execute'], state);
    assert.equal(state.products[d.target], d.applied, 'the platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(r.platform.writes().length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: d.target, to: d.now, from: d.want }], 'it may have changed, so the way back is kept');
});

both('an empty 200 is not an answer, and an answer accepted but not applied stays ACCEPTED_UNVERIFIED', async (command, d) => {
    const empty = await d.run(['--id', d.target, '--execute'], fresh('empty'));
    assert.equal(empty.code, 1);
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await d.run(['--id', d.target, '--execute'], fresh('ignored'));
    assert.equal(ignored.code, 1);
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
});

both('an answer without the boolean the page reads (missing, or the text "true") acknowledges nobody — INDETERMINATE until the read-back decides', async (command, d) => {
    for (const mode of ['no-flag', 'text-flag']) {
        const applied = await d.run(['--id', d.target, '--execute'], fresh(mode));
        assert.equal(item(applied).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.match(item(applied).detail, /no boolean "success"/, mode);
        assert.equal(applied.code, 1, mode);
    }
    // not applied by the platform: the read-back cannot rescue it
    const state = fresh('no-flag');
    const platform = stage((e, n, t) => {
        const out = followPlatform(state)(e, n, t);
        if (e.url.pathname === d.path) state.products[d.target] = d.start; // undo what the stand-in applied
        return out;
    });
    const r = await run(['compass', command, '--id', d.target, '--execute'], platform);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.code, 1);
});

both('a wall in the write\'s answer — INDETERMINATE, no read-back, exit 76, and the run says the write was sent', async (command, d) => {
    const r = await d.run(['--id', d.target, '--execute'], fresh('wall'));
    assert.equal(r.code, 76);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, true);
    assert.match(r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(seen(r.platform).at(-1), `POST ${d.path} [write]`, 'nothing was read after the wall');
});

both('the anti-forgery token step ends at a login page — the write was NOT sent (FAILED, notSent), exit 77', async (command, d) => {
    const r = await d.run(['--id', d.target, '--execute'], fresh('token-login'));
    assert.equal(r.code, 77);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().stop.requestSent, false);
    assert.deepEqual(r.json().restore, []);
});

both('the read before the write meets a changed answer, a platform error or a login answer — the write is never sent', async (command, d) => {
    const cases = {
        'a row with an unknown is_tracked_value': { answer: () => listAnswer([listRow(d.target, { tracked: '2' })]), code: 1, match: /SCHEMA_MISMATCH.*is_tracked_value/ },
        'the id twice': { answer: () => listAnswer([listRow(d.target), listRow(d.target)]), code: 1, match: /SCHEMA_MISMATCH.*2 rows/ },
        'more rows counted than shown, none of them the id': { answer: () => listAnswer([listRow(P3)], 7), code: 1, match: /SCHEMA_MISMATCH.*total counts 7 rows/ },
        'no list': { answer: () => ok({}), code: 1, match: /SCHEMA_MISMATCH/ },
        'a platform error': { answer: () => ({ st: 100704, msg: '服务器错误' }), code: 1, match: /PLATFORM_ERROR.*st 100704/ },
        'a login answer': { answer: () => ({ st: 10008, msg: '账号未登录' }), code: 77, match: /SESSION_EXPIRED/ },
    };
    for (const [name, c] of Object.entries(cases)) {
        const platform = stage((e) => (e.url.pathname === RANGE ? pickerConfig() : e.url.pathname === LIST_PATH ? c.answer() : ok({ success: true })));
        const r = await run(['compass', command, '--id', d.target, '--execute'], platform);
        assert.equal(r.code, c.code, name);
        assert.match(r.err, c.match, name);
        assert.deepEqual(platform.writes(), [], name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

both('a read-back that meets a changed answer leaves the row as the send made it and says the verification failed', async (command, d) => {
    const state = fresh();
    const platform = stage((e, n, t) => {
        const out = followPlatform(state)(e, n, t);
        if (e.url.pathname === LIST_PATH && state.products[d.target] === d.applied) return listAnswer([listRow(d.target, { tracked: '9' })]);
        return out;
    });
    const r = await run(['compass', command, '--id', d.target, '--execute'], platform);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*SCHEMA_MISMATCH.*is_tracked_value/);
    assert.equal(platform.writes().length, 1);
});

both('a written agreement — one target with its approved state; the one that no longer holds is refused', async (command, d) => {
    const good = await d.run(['--agreement', agreement([{ id: d.target, to: d.want, from: d.now }]), '--execute'], fresh());
    assert.equal(good.code, 0, good.err);
    assert.equal(item(good).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(seen(good.platform), [`GET ${RANGE}`, `GET ${LIST_PATH}`, `GET ${LIST_PATH}`, `POST ${d.path} [write]`, `GET ${LIST_PATH}`]);
    const stale = await d.run(['--agreement', agreement([{ id: d.target, to: d.want, from: d.want }]), '--execute'], fresh());
    assert.equal(stale.code, 1);
    assert.equal(item(stale).outcome, 'STATE_CONFLICT');
    assert.deepEqual(stale.platform.writes(), []);
});

both('usage errors come before anything is opened or sent (a transport is never made)', async (command, d) => {
    const file = agreement([{ id: d.target, to: d.want }]);
    const two = agreement([{ id: P1, to: d.want }, { id: P2, to: d.want }]);
    const other = agreement([{ id: d.target, to: d.now }]);
    const unfollowed = agreement([{ id: d.target, to: 'unfollowed' }]);
    const badFrom = agreement([{ id: d.target, to: d.want, from: 'toString' }]);
    const cases = [
        [], ['--from', d.now], ['--id', 'abc'], ['--id', '007'], ['--id', '0'], ['--id', `${P1},${P2}`], ['--id', ''],
        ['--id', d.target, '--from', 'constructor'], ['--id', d.target, '--from', 'toString'], ['--id', d.target, '--from', '__proto__'], ['--id', d.target, '--from', 'hasOwnProperty'],
        ['--id', d.target, '--from', 'Followed'], ['--id', d.target, '--from', ''], ['--id', d.target, '--from', 'unfollowed'],
        ['--id', d.target, '--agreement', file], ['--from', d.want, '--agreement', file], ['--agreement', '/nonexistent.json'], ['--agreement', two],
        ['--agreement', other], ['--agreement', unfollowed], ['--agreement', badFrom],
        ['--id', d.target, '--execute', '--transport', 'http', '--session-file', 'x'], ['--id', d.target, '--transport', 'http'], ['--id', d.target, '--transport', 'browser'],
        ['--id', d.target, '--nope'], ['--id', d.target, 'extra'],
    ];
    for (const argv of cases) {
        const platform = stage(() => { throw new Error('nothing may be asked'); });
        const r = await run(['compass', command, ...argv], platform);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(platform.box.made, 0, argv.join(' '));
        assert.deepEqual(platform.sent, [], argv.join(' '));
    }
    // an agreement written for the other direction names that command
    const wrongWay = await run(['compass', command, '--agreement', other], stage(() => { throw new Error('nothing may be asked'); }));
    assert.equal(wrongWay.code, 2);
    assert.match(wrongWay.err, new RegExp(`that is ${d.otherCommand}`));
});

both('DY_TRANSPORT never turns a write into an HTTP write; --transport http is refused with a reason', async (command, d) => {
    const ok1 = await d.run(['--id', d.target], fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(ok1.code, 0, ok1.err);
    const platform = stage(() => { throw new Error('nothing may be asked'); });
    const r = await run(['compass', command, '--id', d.target, '--execute', '--transport', 'http', '--session-file', 'x'], platform);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(platform.box.made, 0);
});

both('help names the platform function, the state change, the restore, the transport rule and what was not verified — and is a WRITE command\'s first line', async (command, d) => {
    const h = d.mod.help;
    assert.match(h.split('\n')[0], new RegExp(`^dy compass ${command} — .* \\(WRITE: a preview unless --execute\\)$`));
    assert.doesNotMatch(h, /STAGED/, 'it is registration-ready, not staged');
    assert.match(h, d.star);
    assert.match(h, /POST \/compass_api\/shop\/product_card\/common\/(add|delete)_focus_product/);
    assert.match(h, /Platform function:/);
    assert.match(h, /State change:/);
    assert.match(h, new RegExp(`dy compass ${d.otherCommand}`));
    assert.match(h, /Restore: reversible/);
    assert.match(h, /--transport http is refused/);
    assert.match(h, /grade B/);
    assert.match(h, /real execution not authorized and\s+never done/);
    assert.match(h, /Not verified|never seen/);
    assert.match(h, /VERIFIED_SUCCESS/);
    assert.match(h, /--execute/);
    assert.match(h, /not a delete|only the\s+FOLLOW is removed/);
    assert.equal(Object.hasOwn(d.mod.options, 'execute'), true);
});

// ---- the two commands together ---------------------------------------------------------------------------------------------------

test('follow then unfollow: the restore of one run, written as an agreement, is accepted and executed by the OTHER command — the product goes back, and that write can be undone the same way', async () => {
    const state = fresh();
    const first = await followRun(['--id', P1, '--from', 'not-followed', '--execute'], state);
    assert.equal(first.code, 0, first.err);
    assert.equal(state.products[P1], '1');
    const back = agreement(first.json().restore.map((r) => ({ id: r.targetId, to: r.to, from: r.from })));
    const undone = await unfollowRun(['--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.equal(state.products[P1], '', 'restored');
    assert.equal(item(undone).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(undone.json().restore, [{ targetId: P1, to: 'followed', from: 'not-followed' }], 'and that write can be undone the same way');
    // run again, the product already reads the requested state: nothing more is written (two states only, so "stale" and "done" are the same case)
    const again = await unfollowRun(['--agreement', back, '--execute'], state);
    assert.equal(again.code, 0, again.err);
    assert.equal(item(again).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(wroteBodies(state).map((b) => b.path), [ADD_PATH, DELETE_PATH], 'only the two agreed writes went out');
});

test('unfollow then follow: the same round trip the other way', async () => {
    const state = fresh();
    const first = await unfollowRun(['--id', P2, '--execute'], state);
    assert.equal(first.code, 0, first.err);
    assert.equal(state.products[P2], '');
    const back = agreement(first.json().restore.map((r) => ({ id: r.targetId, to: r.to, from: r.from })));
    const redone = await followRun(['--agreement', back, '--execute'], state);
    assert.equal(redone.code, 0, redone.err);
    assert.equal(state.products[P2], '1');
    assert.equal(item(redone).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(redone.json().restore, [{ targetId: P2, to: 'not-followed', from: 'followed' }]);
});

test('a failed or unsent write has nothing to undo: no restore entry for a refused, an unsent or an unchanged target', async () => {
    for (const [runCmd, id, mode] of [[followRun, P1, 'refuse'], [unfollowRun, P2, 'refuse'], [followRun, P1, 'token-login'], [unfollowRun, P2, 'token-login']]) {
        const r = await runCmd(['--id', id, '--execute'], fresh(mode));
        assert.deepEqual(r.json().restore, [], mode);
        assert.equal(item(r).restore, undefined, mode);
    }
    const same = await followRun(['--id', P2, '--execute'], fresh());
    assert.deepEqual(same.json().restore, []);
});

test('the fixture tells its fields apart — the abnormal flag and the follow flag are read as themselves', () => {
    const row = listRow(P1, { tracked: '', abnormal: '1' });
    const texts = ['product_id_value', 'product_name_value', 'product_image_value', 'product_tags_value', 'shop_id_value'].map((k) => row.cell_info.product_info[k].value.value_str);
    assert.equal(new Set(texts).size, texts.length, 'the text cells of a row hold different values');
    assert.equal(followStateOf(row, 'x'), 'not-followed', 'an abnormal product that is not followed is not followed');
    assert.equal(followStateOf(listRow(P1, { tracked: '1', abnormal: '' }), 'x'), 'followed');
    assert.equal(followStateOf(listRow(P1, { tracked: '0' }), 'x'), 'not-followed');
    assert.throws(() => followStateOf(listRow(P1, { tracked: '10' }), 'x'), /neither/);
    assert.throws(() => followStateOf(listRow(P1, { tracked: 'true' }), 'x'), /neither/);
});

test('the follow flag must be a text cell — a missing cell, a number cell, a non-string text or another text is SCHEMA_MISMATCH, never "not followed"', async () => {
    const withCell = (mut) => { const r = listRow(P1); mut(r.cell_info.product_info); return r; };
    const cases = {
        'no is_tracked_value cell': (pi) => { delete pi.is_tracked_value; },
        'the cell without its value': (pi) => { pi.is_tracked_value = { cell_type: 1, children: [] }; },
        'a number cell (unit 5) carrying 1': (pi) => { pi.is_tracked_value = { cell_type: 1, children: [], value: { unit: 5, value: 1 } }; },
        'a text cell whose value_str is a number': (pi) => { pi.is_tracked_value.value.value_str = 1; },
        'a unit-6 cell (no value)': (pi) => { pi.is_tracked_value = { cell_type: 1, children: [], value: { unit: 6 } }; },
        'the text "true"': (pi) => { pi.is_tracked_value.value.value_str = 'true'; },
        'the text "2"': (pi) => { pi.is_tracked_value.value.value_str = '2'; },
        'the text " 1"': (pi) => { pi.is_tracked_value.value.value_str = ' 1'; },
    };
    for (const command of ['follow-product', 'unfollow-product']) {
        for (const [name, mut] of Object.entries(cases)) {
            assert.throws(() => followStateOf(withCell(mut), 'x'), /SCHEMA_MISMATCH/, name);
            const platform = stage((e) => (e.url.pathname === RANGE ? pickerConfig() : e.url.pathname === LIST_PATH ? listAnswer([withCell(mut)]) : ok({ success: true })));
            const r = await run(['compass', command, '--id', P1, '--execute'], platform);
            assert.equal(r.code, 1, `${command} ${name}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, `${command} ${name}`);
            assert.deepEqual(platform.writes(), [], `${command} ${name}: nothing is written on a flag nobody can read`);
        }
    }
    assert.equal(followStateOf(withCell((pi) => { pi.is_tracked_value.value.value_str = '1'; }), 'x'), 'followed');
    assert.equal(followStateOf(withCell((pi) => { pi.is_tracked_value.value.value_str = ''; }), 'x'), 'not-followed');
});

// ---- through the REAL page transport (a stand-in for the debugging connection: nothing is opened, no browser is reached) ----------------

for (const [command, d] of Object.entries(DIRS)) {
    test(`${command} over the real page transport: the request handed to the page is the derived one, the write is labelled "write" in the ledger, the connection is closed`, async () => {
        const state = fresh();
        const handle = followPlatform(state);
        const lines = [];
        const r = await throughRealPage([command, '--id', d.target, '--execute', '--expect-shop-id', SHOP], (u, p) => handle({ url: u, body: p.body, method: p.method }, 0), lines);
        assert.equal(r.code, 0, r.err);
        assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
        assert.deepEqual(r.t.asked.map((p) => `${p.method} ${new URL(p.url).pathname}`), [
            `GET ${IDENTITY_PATH}`, `GET ${RANGE}`, `GET ${LIST_PATH}`, `POST ${d.path}`, `GET ${LIST_PATH}`,
        ]);
        const write = r.t.asked[3];
        assert.equal(write.url, `https://compass.jinritemai.com${d.path}`, 'no query field of ours');
        assert.equal(write.body, JSON.stringify({ product_id: d.target }));
        assert.deepEqual(write.headers.map(([k, v]) => `${k}: ${v}`), ['Content-Type: application/json', 'x-e2e-platform: compass', 'Agw-Js-Conv: str']);
        assert.equal(write.withCredentials, false);
        assert.deepEqual(lines.map((l) => [l.method, l.purpose, l.answered]), [['GET', 'identity-precheck', true], ['GET', 'request', true], ['GET', 'request', true], ['POST', 'write', true], ['GET', 'request', true]]);
        assert.equal(r.t.requests, 5);
        assert.equal(r.t.closedConn, 1, 'the connection is closed when the run ends');
        assert.equal(r.json().transport.identity.verdict, 'MATCH');
        assert.equal(r.json().transport.kind, 'page');
    });
}

test('the two commands are separate modules: their own help and endpoints, the same options table on purpose (an agreement written for one is read by the other)', () => {
    assert.deepEqual(Object.keys(followProduct.options), Object.keys(unfollowProduct.options));
    assert.notEqual(followProduct.help, unfollowProduct.help);
    assert.equal(followProduct.ADD_PATH, ADD_PATH);
    assert.equal(unfollowProduct.DELETE_PATH, DELETE_PATH);
    assert.deepEqual(Object.keys(COMMANDS.compass).filter((c) => c.endsWith('follow-product')), ['follow-product', 'unfollow-product']);
});

// ---- the read before the write takes its window from the page's date picker ---------------------------------------------------------------
// The follow star sits on the 商品列表 page (/shop/commodity/product-list), and the read this command stands on is that page's list request. The page asks GET data_range_v2 with data_type shop_product_list and that path
// before it asks the list (the picker `compass product-list` names: product-list.mjs PICKER / PAGE_PATH; the page code merchandise shop_product_list.7c16de40.js @153813 and @155476), and its window ends at the last day the platform
// has data for. The old read sent the 7 days ending yesterday by the clock: at night (the main window's sweep, 02:38 on 2026-10-10, `compass product-list` with no arguments) that window was refused with st 100008 「日期校验失败」,
// and a run of this command ends at its first read, so the write would never go out. The read is now converted (follow-common.mjs); the write is untouched.

const LIST_PICKER = { biz: 'shop_product_list', path: '/shop/commodity/product-list' };
const RANGE_URL = (req) => [...req.url.searchParams];
/** The first read of a run before the configuration was read, with the test clock and the fixture\'s first product (captured from the parent commit): the usual case must still send exactly this. */
const READ_URL_BEFORE = (id) => `https://compass.jinritemai.com/compass_api/shop/product/product/product_list?begin_date=2026%2F09%2F22+00%3A00%3A00&end_date=2026%2F09%2F28+00%3A00%3A00&date_type=21&is_activity=false&activity_id=&key_word=${id}&index_selected=receive_amt%2Cpay_amt_exclude_refund%2Ctrans_amt%2Cpay_amt%2Cpay_cnt%2Cad_costed_amt%2Cad_cost_ratio%2Cqc_ad_cost%2Cpay_refund_success_amt%2Cproduct_show_ucnt%2Cproduct_click_ucnt%2Cpay_ucnt%2Cnet_trans_amt%2Cproduct_show_pay_converse_uv_rate&sale_type=1&content_type=1&cate_ids=&cate_ids_original=0&product_tab=0&only_abnormal=false&only_drop_gmv=false&only_drop_product_show=false&use_customize_gmv=false&use_customize_product_show=false&abnormal_threshold_gmv=0&abnormal_threshold_product_show=0&new_version=true&page_no=1&page_size=10`;

both('the first read is the page\'s date configuration (shop_product_list, /shop/commodity/product-list), after the identity check and before the product list - the window of every list read of the run is the one it gives: a last day with data two days before today, and no request carries yesterday', async (command, d) => {
    const state = fresh('ok', { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await d.run(['--id', d.target, '--from', d.now, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [
        `GET ${IDENTITY_PATH} [identity-precheck]`, `GET ${RANGE}`, `GET ${LIST_PATH}`, `GET ${LIST_PATH}`, `POST ${d.path} [write]`, `GET ${LIST_PATH}`,
    ]);
    assert.equal(state.configReads, 1, 'one read of the configuration for the whole run: the pre-read, the conflict re-read and the read-back share the window');
    const config = r.platform.sent[1];
    assert.equal(config.method, 'GET');
    assert.equal(config.body, null);
    assert.deepEqual(RANGE_URL(config), [['data_type', LIST_PICKER.biz], ['path', LIST_PICKER.path]]);
    assert.deepEqual(config.headers, { 'Agw-Js-Conv': 'str' });
    assert.deepEqual(followCommon.PICKER, LIST_PICKER);
    for (const read of r.platform.sent.filter((s) => s.url.pathname === LIST_PATH)) {
        assert.deepEqual([read.url.searchParams.get('date_type'), read.url.searchParams.get('begin_date'), read.url.searchParams.get('end_date')], ['21', '2026/09/21 00:00:00', '2026/09/27 00:00:00']);
        assert.doesNotMatch(read.url.href, /2026%2F09%2F28/, 'yesterday (2026-09-28) is not asked for');
    }
    assert.equal(r.json().overall, 'VERIFIED');
    assert.deepEqual(r.json().read.window, { dateType: '21', begin: '2026-09-21', end: '2026-09-27', latestDate: '2026-09-27', endsYesterday: false, from: 'data_range_map 21' });
    assert.equal(r.err, '[WINDOW_NOT_YESTERDAY] 商品列表: the platform has data up to 2026-09-27; the 近7天 window is 2026-09-21 … 2026-09-27 — yesterday\'s data (2026-09-28) is not ready yet\n', 'one note, not one per read');
});

both('the note is on stderr BEFORE the product list is read - not after it, not when the transport closes - and it stays the only note when that read is refused; nothing is written', async (command, d) => {
    const state = fresh('ok', { config: pickerConfig({ latest: LATEST_EARLY }) });
    const handle = followPlatform(state);
    const atRead = [];
    const platform = stage((e, n, t) => {
        if (e.url.pathname !== LIST_PATH) return handle(e, n, t);
        atRead.push(platform.stderrNow());
        return { st: 100704, msg: '测试：服务器错误' };
    });
    const r = await run(['compass', command, '--id', d.target, '--from', d.now, '--execute', '--expect-shop-id', SHOP], platform);
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /\[PLATFORM_ERROR\] .*st 100704 — 测试：服务器错误/);
    assert.equal(atRead.length, 1, 'the first read of the list ends the run');
    const notes = (text) => text.split('\n').filter((line) => line.startsWith('[WINDOW_NOT_YESTERDAY]')).length;
    assert.equal(notes(atRead[0]), 1, `the note was already written when the product list was read: ${JSON.stringify(atRead[0])}`);
    assert.equal(notes(r.err), 1, 'and it is the only one');
    assert.ok(r.err.indexOf('[WINDOW_NOT_YESTERDAY]') < r.err.indexOf('[PLATFORM_ERROR]'), 'before the refusal');
    assert.equal(r.out, '');
    assert.deepEqual(platform.writes(), [], 'no write was sent');
    assert.deepEqual(state.bodies, []);
    assert.equal(state.configReads, 1);
});

both('with a last day with data of yesterday the product-list read is byte-for-byte the one sent before the configuration was read, the run is silent, and a preview reads the configuration too', async (command, d) => {
    const r = await d.run(['--id', d.target], fresh());
    assert.equal(r.code, 0, r.err);
    assert.equal(r.platform.sent[1].url.href, READ_URL_BEFORE(d.target));
    assert.deepEqual(r.platform.sent[1].headers, {});
    assert.equal(r.err, '');
    assert.equal(r.json().read.window.endsYesterday, true);
    const bare = await d.run(['--id', d.target], fresh('ok', { config: pickerConfig({ without: [21] }) }));
    assert.equal(bare.platform.sent[1].url.href, READ_URL_BEFORE(d.target), 'the picker\'s own rule without an entry for 近7天: the 7 days ending the last day with data - the same window');
    assert.equal(bare.json().read.window.from, 'max_date − 6 days');
});

both('a configuration that cannot be read ends the run before the product list is asked and before the write - the write is never sent, nothing falls back to yesterday, nothing is sent twice', async (command, d) => {
    for (const [what, c] of Object.entries(configFailures('商品列表', { otherShape: listAnswer([]) }))) {
        for (const argv of [['--id', d.target], ['--id', d.target, '--from', d.now, '--execute']]) {
            const state = fresh('ok', { config: c.status ? { __result: { sent: true, status: c.status, text: JSON.stringify(c.config), responseURL: 'https://compass.jinritemai.com/x', headerNames: [], signing: {} } } : c.config });
            const r = await d.run(argv, state);
            assert.equal(r.code, c.code, `${what} ${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, c.error, what);
            assert.equal(r.out, '', `${what}: nothing is printed as a result`);
            assert.deepEqual(seen(r.platform), [`GET ${RANGE}`], `${what}: the configuration was asked once and nothing after it`);
            assert.deepEqual(r.platform.writes(), [], what);
            assert.deepEqual(state.bodies, [], what);
            assert.doesNotMatch(r.err, /WINDOW_NOT_YESTERDAY/, what);
        }
    }
});

both('the configuration is read once per run, also for an agreement; a usage error reads nothing, not even the configuration', async (command, d) => {
    const state = fresh('ok', { config: pickerConfig({ latest: LATEST_EARLY }) });
    const r = await d.run(['--agreement', agreement([{ id: d.target, to: d.want, from: d.now }]), '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(state.configReads, 1);
    assert.equal(seen(r.platform).filter((s) => s.includes(RANGE)).length, 1);
    assert.equal(r.err.split('\n').filter((l) => l.startsWith('[WINDOW_NOT_YESTERDAY]')).length, 1, 'one note (the identity advice is a line of its own)');
    const lines = r.err.split('\n').filter(Boolean);
    assert.match(lines[0], /no identity check was requested for this write/, 'the identity advice comes first: the configuration is read after it');
    assert.match(lines[1], /^\[WINDOW_NOT_YESTERDAY\] 商品列表: /);
    const none = fresh();
    const u = await d.run(['--id', 'abc'], none);
    assert.equal(u.code, 2);
    assert.equal(none.configReads, undefined);
});

both('the help says the read of the window comes from the page\'s date picker, the live refusal of the list read, the note, and that the write itself is unchanged', (command, d) => {
    const h = d.mod.help;
    assert.match(h, /data_type\s+shop_product_list,\s+path\s+\/shop\/commodity\/product-list/);
    assert.match(h, /\[WINDOW_NOT_YESTERDAY\]/);
    assert.match(h, /latestDate/);
    assert.match(h, /found\s+live\s+at\s+02:38\s+on\s+2026-10-10/i);
    assert.match(h, /nothing\s+falls\s+back\s+to\s+"yesterday"/);
    assert.match(h, /compass date-windows --biz shop_product_list --path \/shop\/commodity\/product-list/);
    assert.match(h, /Not\s+verified:.*other\s+hours\s+and\s+days/s);
});

test('follow-common names the picker of the 商品列表 page the way compass product-list does: its constants', () => {
    assert.deepEqual(followCommon.PICKER, LIST_PICKER);
    assert.equal(followCommon.PICKER.biz, productListMod.PICKER);
    assert.equal(followCommon.PICKER.path, productListMod.PAGE_PATH);
});

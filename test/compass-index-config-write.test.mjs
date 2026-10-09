import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as indexConfigSet from '../src/commands/compass/index-config-set.mjs';
import {
    IDENTITY_PATH, INDEX_GET_PATH, INDEX_SET_PATH, OTHER_SHOP, SCENE, SCENE2, SHOP, freshIndexConfig, indexConfigAnswer, indexConfigPlatform, indexRun, item, noSecrets, ok, run, seen,
    stage, throughRealPage,
} from './compass-write-harness.mjs';

// `compass index-config-set` — the 指标配置 drawer's 确定 button — against a stand-in platform. Nothing here is a platform value: every name is made up, every field of every index its
// own value, and the answers use only the shapes the page's code or the captured answers show. The platform's answer to the write was never seen: the page ignores it.

const fresh = freshIndexConfig;
const go = (argv, state, opts) => indexRun('index-config-set', argv, state, opts);
const NOW = 'show_cnt,pay_amt,drop_idx,pay_cnt';
const WANT = 'pay_amt,show_cnt,drop_idx,click_cnt'; // drops pay_cnt, adds click_cnt, moves pay_amt up — the fixed ones stay
const ARGS = ['--scene', SCENE, '--indexes', WANT];
const BODY = JSON.stringify({ scene_identity: SCENE, index_selected_list: WANT.split(',') });
const selectedOf = (state, scene = SCENE) => state.scenes[scene].selected.join(',');

// ---- the request --------------------------------------------------------------------------------------------------------------

test('the write request is exactly the one the page\'s code builds — POST modify_index, {scene_identity, index_selected_list} in that order, the list in the order asked for, Agw-Js-Conv only', async () => {
    const state = fresh();
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const [w] = r.platform.writes();
    assert.equal(r.platform.writes().length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.url.pathname, INDEX_SET_PATH);
    assert.equal(w.url.search, '', 'a POST carries no query field of its own: the page SDK adds its signature');
    assert.equal(w.bodyType, 'json');
    assert.equal(w.body, BODY);
    assert.deepEqual(Object.keys(JSON.parse(w.body)), ['scene_identity', 'index_selected_list']);
    assert.equal(w.headers['Content-Type'], 'application/json', 'axios 0.21.4\'s default for an object payload, no charset');
    assert.equal(w.headers['Agw-Js-Conv'], 'str');
    assert.equal(Object.hasOwn(w.headers, 'x-e2e-platform'), false, 'this drawer is declared with the bare createRequest: no x-e2e-platform');
    assert.deepEqual(Object.keys(w.headers), ['Content-Type', 'Agw-Js-Conv']);
    assert.deepEqual(r.json().request, { method: 'POST', path: INDEX_SET_PATH, body: JSON.parse(BODY) });
    assert.equal(selectedOf(state), WANT);
});

test('the read is the page\'s index_config — one GET, scene_identity the only query field, Agw-Js-Conv the only header — before the write, for the conflict check (with --from) and after it', async () => {
    const r = await go([...ARGS, '--from', NOW, '--execute'], fresh());
    const reads = r.platform.sent.filter((s) => s.url.pathname === INDEX_GET_PATH);
    assert.equal(reads.length, 3);
    for (const read of reads) {
        assert.equal(read.method, 'GET');
        assert.equal(read.body, null);
        assert.deepEqual(Object.fromEntries(read.url.searchParams), { scene_identity: SCENE });
        assert.deepEqual(Object.keys(read.headers), ['Agw-Js-Conv']);
    }
});

// ---- the flows ----------------------------------------------------------------------------------------------------------------

test('a preview reads the scene and writes nothing; it shows the selection now, the one asked for, the request and the way back', async () => {
    const state = fresh();
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [`GET ${INDEX_GET_PATH}`]);
    assert.deepEqual(state.bodies, []);
    const res = r.json();
    assert.equal(res.command, 'index-config-set');
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['scene', SCENE, NOW, WANT, 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'POST', path: INDEX_SET_PATH, body: JSON.parse(BODY) });
    assert.equal(res.scene, SCENE);
    assert.deepEqual([res.read.isDefault, res.read.selectedCount, res.read.selectedCodes, res.read.requestedCodes], [true, 4, NOW, WANT]);
    assert.equal(res.wayBack, `dy compass index-config-set --scene ${SCENE} --indexes ${NOW} --from ${WANT}`);
    assert.match(res.note, /nothing was written; add --execute/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
});

test('a real write — identity first, the read, the conflict re-read, ONE write, the read-back: VERIFIED_SUCCESS, and the restore is the same command with the old list', async () => {
    const state = fresh();
    const r = await go([...ARGS, '--from', NOW, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [`GET ${IDENTITY_PATH} [identity-precheck]`, `GET ${INDEX_GET_PATH}`, `GET ${INDEX_GET_PATH}`, `POST ${INDEX_SET_PATH} [write]`, `GET ${INDEX_GET_PATH}`]);
    assert.equal(selectedOf(state), WANT);
    assert.equal(selectedOf(state, SCENE2), 'gmv_b,ref_c', 'another scene is not touched');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, WANT);
    assert.deepEqual(res.restore, [{ targetId: SCENE, to: NOW, from: WANT }]);
    assert.equal(res.wayBack, `dy compass index-config-set --scene ${SCENE} --indexes ${NOW} --from ${WANT}`);
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
    // the way back, run as spelled, and then again
    const back = await go(['--scene', SCENE, '--indexes', NOW, '--from', WANT, '--execute'], state);
    assert.equal(back.code, 0, back.err);
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
    assert.equal(selectedOf(state), NOW);
    assert.equal(back.json().wayBack, `dy compass index-config-set --scene ${SCENE} --indexes ${WANT} --from ${NOW}`, 'and that can be undone the same way');
    const again = await go(['--scene', SCENE, '--indexes', NOW, '--execute'], state);
    assert.equal(item(again).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(state.bodies.length, 2, 'only the two agreed writes went out');
});

test('without --from there is no conflict re-read; without --expect-* a real write says so once and still goes out', async () => {
    const r = await go([...ARGS, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [`GET ${INDEX_GET_PATH}`, `POST ${INDEX_SET_PATH} [write]`, `GET ${INDEX_GET_PATH}`]);
    assert.match(r.err, /no identity check was requested for this write/);
});

test('another login — exit 79 and NOTHING else is sent, not the read, not the write', async () => {
    const state = fresh('ok', { shop: OTHER_SHOP });
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(seen(r.platform), [`GET ${IDENTITY_PATH} [identity-precheck]`]);
    assert.deepEqual(state.bodies, []);
});

test('already that list is NO_CHANGE_NEEDED — nothing is written, no request is shown; the same codes in another ORDER is a change (the page compares with JSON.stringify)', async () => {
    const same = await go(['--scene', SCENE, '--indexes', NOW, '--execute'], fresh());
    assert.equal(same.code, 0, same.err);
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(seen(same.platform), [`GET ${INDEX_GET_PATH}`]);
    assert.equal(same.json().request, undefined);
    assert.equal(same.json().overall, 'NO_CHANGE');
    const state = fresh();
    const order = await go(['--scene', SCENE, '--indexes', 'pay_amt,show_cnt,drop_idx,pay_cnt', '--execute'], state);
    assert.equal(item(order).outcome, 'VERIFIED_SUCCESS');
    assert.equal(selectedOf(state), 'pay_amt,show_cnt,drop_idx,pay_cnt');
});

test('the approved selection no longer holds — STATE_CONFLICT, and only the read was sent; a preview shows the drift and still exits 0', async () => {
    const r = await go([...ARGS, '--from', 'pay_amt', '--execute'], fresh());
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, new RegExp(`approved baseline was pay_amt, but this target currently reads ${NOW}`));
    assert.deepEqual(seen(r.platform), [`GET ${INDEX_GET_PATH}`]);
    assert.equal(r.json().overall, 'REFUSED');
    const preview = await go([...ARGS, '--from', 'pay_amt'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
});

test('someone else changes the scene between the read and the send — the conflict re-read refuses, nothing is written', async () => {
    const state = fresh('ok', { readHook: (n, s) => { if (n === 2) s.scenes[SCENE].selected = ['pay_amt', 'drop_idx', 'pay_rate']; } });
    const r = await go([...ARGS, '--from', NOW, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved show_cnt,pay_amt,drop_idx,pay_cnt, now pay_amt,drop_idx,pay_rate\)/);
    assert.deepEqual(r.platform.writes(), []);
});

test('the page\'s own rules: a code no group offers, a FIXED indicator left out, a FIXED_DISABLE_DROP one left out — never sent, in a preview (shown) and in a run (FAILED, notSent, the reasons in detail)', async () => {
    const cases = [
        ['an unknown code', 'pay_amt,ghost,drop_idx', /no group of this scene offers ghost/],
        ['several unknown codes', 'pay_amt,drop_idx,g1,g2,g3,g4', /no group of this scene offers g1, g2, g3 \(and 1 more\)/],
        ['the blank placeholder\'s code is not one the scene offers', 'pay_amt,drop_idx,ghost_blank', /no group of this scene offers ghost_blank/],
        ['the FIXED indicator left out', 'show_cnt,drop_idx,pay_cnt', /pay_amt cannot be deselected: the page keeps a FIXED index selected and disables its checkbox/],
        ['the FIXED_DISABLE_DROP indicator left out', 'show_cnt,pay_amt,pay_cnt', /drop_idx cannot be deselected/],
        ['both', 'show_cnt,ghost', /no group of this scene offers ghost; pay_amt, drop_idx cannot be deselected/],
    ];
    for (const [name, list, re] of cases) {
        const preview = await go(['--scene', SCENE, '--indexes', list], fresh());
        assert.equal(preview.code, 0, `${name}: ${preview.err}`);
        assert.equal(item(preview).blocked, true, name);
        assert.match(item(preview).detail, re, name);
        assert.equal(preview.json().request, undefined, `${name}: no request is shown for what cannot be sent`);
        const state = fresh();
        const r = await go(['--scene', SCENE, '--indexes', list, '--execute'], state);
        assert.equal(r.code, 1, name);
        assert.equal(item(r).outcome, 'FAILED', name);
        assert.equal(item(r).notSent, true, name);
        assert.match(item(r).detail, re, name);
        assert.equal(r.json().platformWrites, 0, name);
        assert.deepEqual(r.platform.writes(), [], name);
        assert.equal(selectedOf(state), NOW, name);
    }
    // a fixed indicator that is NOT selected now is not required (nothing is kept that is not there)
    const loose = fresh();
    loose.scenes[SCENE].selected = ['show_cnt', 'pay_cnt'];
    const ok1 = await go(['--scene', SCENE, '--indexes', 'pay_cnt,show_cnt', '--execute'], loose);
    assert.equal(item(ok1).outcome, 'VERIFIED_SUCCESS');
});

test('a scene the platform offers no indicators for — "not found": never sent, in a preview and in a run', async () => {
    const preview = await go(['--scene', 'no_such_scene_x', '--indexes', 'pay_amt'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).unlocated, true);
    assert.match(item(preview).detail, /the platform offers no indicators for this scene/);
    assert.equal(preview.json().request, undefined);
    const r = await go(['--scene', 'no_such_scene_x', '--indexes', 'pay_amt', '--execute'], fresh());
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.deepEqual(r.platform.writes(), []);
});

test('the platform refuses with a business code — FAILED with its own words (an id it repeats is masked), the read-back confirms nothing moved, one write, no restore', async () => {
    const state = fresh('refuse-st');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: st 40001 — 测试：最多选5个 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(r.platform.writes().length, 1, 'never retried');
    assert.deepEqual(r.json().restore, []);
    assert.equal(selectedOf(state), NOW);
    noSecrets(r);
});

test('the answer is lost after the platform applied the write — OBSERVED_DESIRED_STATE, never a success, never re-sent, and the way back is kept', async () => {
    const state = fresh('lost');
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(selectedOf(state), WANT, 'the platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(r.platform.writes().length, 1);
    assert.deepEqual(r.json().restore, [{ targetId: SCENE, to: NOW, from: WANT }]);
});

test('an empty 200 is not an answer; accepted but not applied, applied in another order and applied without the last code all stay ACCEPTED_UNVERIFIED, saying what the read shows', async () => {
    const empty = await go([...ARGS, '--execute'], fresh('empty'));
    assert.equal(empty.code, 1);
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await go([...ARGS, '--execute'], fresh('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
    const reorder = await go([...ARGS, '--execute'], fresh('reorder'));
    assert.equal(reorder.code, 1);
    assert.equal(item(reorder).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(reorder).detail, /a later read shows pay_amt,show_cnt,click_cnt,drop_idx, which is neither the previous value \(show_cnt,pay_amt,drop_idx,pay_cnt\) nor the requested pay_amt,show_cnt,drop_idx,click_cnt/);
    const dropped = await go([...ARGS, '--execute'], fresh('drop-last'));
    assert.equal(item(dropped).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(dropped).detail, /a later read shows pay_amt,show_cnt,drop_idx, which is neither the previous value/);
});

test('an answer with no data at all is still a business success — the page reads nothing from it — and the read-back decides: VERIFIED_SUCCESS', async () => {
    const r = await go([...ARGS, '--execute'], fresh('no-data'));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});

test('the platform turning is_default false after the change is an expected change, reported in the detail and never a side effect', async () => {
    const r = await go([...ARGS, '--execute'], fresh('flag'));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r).detail, /Expected change also observed: isDefault: true -> false/);
});

test('a wall in the write\'s answer — INDETERMINATE, no read-back, exit 76, and the run says the write was sent', async () => {
    const r = await go([...ARGS, '--execute'], fresh('wall'));
    assert.equal(r.code, 76);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, true);
    assert.match(r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(seen(r.platform).at(-1), `POST ${INDEX_SET_PATH} [write]`, 'nothing was read after the wall');
});

test('the anti-forgery token step ends at a login page — the write was NOT sent (FAILED, notSent), exit 77', async () => {
    const r = await go([...ARGS, '--execute'], fresh('token-login'));
    assert.equal(r.code, 77);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().stop.requestSent, false);
    assert.deepEqual(r.json().restore, []);
});

test('the read before the write meets a changed answer, a platform error or a login answer — the write is never sent', async () => {
    const good = () => JSON.parse(JSON.stringify(indexConfigAnswer({ groups: fresh().scenes[SCENE].groups, selected: NOW.split(','), isDefault: true })));
    const cases = {
        'no data': () => ({ st: 0, msg: '' }),
        'a selected code no group offers': () => { const a = good(); a.data.selected_index_list[0].index_code = 'ghost'; return a; },
        'is_default as text': () => { const a = good(); a.data.is_default = 'true'; return a; },
        'the selected list missing': () => { const a = good(); delete a.data.selected_index_list; return a; },
        'a platform error': () => ({ st: 100704, msg: '服务器错误' }),
        'a login answer': () => ({ st: 10008, msg: '账号未登录' }),
    };
    for (const [name, answer] of Object.entries(cases)) {
        const platform = stage((e) => (e.url.pathname === INDEX_GET_PATH ? answer() : ok({})));
        const r = await run(['compass', 'index-config-set', ...ARGS, '--execute'], platform);
        assert.equal(r.code, name === 'a login answer' ? 77 : 1, name);
        assert.match(r.err, name === 'a platform error' ? /PLATFORM_ERROR.*st 100704/ : name === 'a login answer' ? /SESSION_EXPIRED/ : /SCHEMA_MISMATCH/, name);
        assert.deepEqual(platform.writes(), [], name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('a read-back that meets a changed answer leaves the row as the send made it and says the verification failed', async () => {
    const state = fresh();
    const platform = stage((e, n, t) => {
        const out = indexConfigPlatform(state)(e, n, t);
        if (e.url.pathname === INDEX_GET_PATH && state.scenes[SCENE].selected.join(',') === WANT) return ok({ is_default: true });
        return out;
    });
    const r = await run(['compass', 'index-config-set', ...ARGS, '--execute'], platform);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*SCHEMA_MISMATCH/);
    assert.equal(platform.writes().length, 1);
});

test('a scene holding a nested group tree is written the same way — only the codes matter, the tree is checked for them', async () => {
    const state = fresh();
    const r = await go(['--scene', SCENE2, '--indexes', 'ref_c,gmv_b,gmv_a', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.bodies[0].scene_identity, SCENE2);
    assert.equal(selectedOf(state), NOW, 'the first scene is not touched');
    const fixed = await go(['--scene', SCENE2, '--indexes', 'ref_c,gmv_a'], fresh());
    assert.match(item(fixed).detail, /gmv_b cannot be deselected/);
});

// ---- usage errors -----------------------------------------------------------------------------------------------------------------

test('usage errors come before anything is opened or sent (a transport is never made): scene, list, --from, the http transport', async () => {
    const cases = [
        [], ['--scene', SCENE], ['--indexes', WANT], ['--scene', '', '--indexes', WANT], ['--scene', 'Bad-Scene', '--indexes', WANT], ['--scene', 'ab', '--indexes', WANT], ['--scene', `a${'b'.repeat(80)}`, '--indexes', WANT],
        ['--scene', SCENE, '--indexes', ''], ['--scene', SCENE, '--indexes', 'a,'], ['--scene', SCENE, '--indexes', ',a'], ['--scene', SCENE, '--indexes', 'a,,b'], ['--scene', SCENE, '--indexes', 'a, b'],
        ['--scene', SCENE, '--indexes', 'a,a'], ['--scene', SCENE, '--indexes', 'A'], ['--scene', SCENE, '--indexes', '1a'], ['--scene', SCENE, '--indexes', 'a-b'], ['--scene', SCENE, '--indexes', '[a]'],
        ['--scene', SCENE, '--indexes', Array.from({ length: 201 }, (_, i) => `c${i}`).join(',')],
        ['--scene', SCENE, '--indexes', WANT, '--from', ''], ['--scene', SCENE, '--indexes', WANT, '--from', 'a,'], ['--scene', SCENE, '--indexes', WANT, '--from', 'a,a'], ['--scene', SCENE, '--indexes', WANT, '--from', 'Z'],
        ['--scene', SCENE, '--indexes', WANT, '--agreement', '/nonexistent.json'], ['--scene', SCENE, '--indexes', WANT, '--id', '1'],
        ['--scene', SCENE, '--indexes', WANT, '--execute', '--transport', 'http', '--session-file', 'x'], ['--scene', SCENE, '--indexes', WANT, '--transport', 'http'],
        ['--scene', SCENE, '--indexes', WANT, '--transport', 'browser'], ['--scene', SCENE, '--indexes', WANT, '--nope'], ['--scene', SCENE, '--indexes', WANT, 'extra'],
        ['--scene', SCENE, '--indexes', WANT, '--execute', '--out', '/nonexistent-dir/result.json'],
    ];
    for (const argv of cases) {
        const platform = stage(() => { throw new Error('nothing may be asked'); });
        const r = await run(['compass', 'index-config-set', ...argv], platform);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(platform.box.made, 0, argv.join(' '));
        assert.deepEqual(platform.sent, [], argv.join(' '));
    }
});

test('DY_TRANSPORT never turns a write into an HTTP write; --transport http is refused with a reason', async () => {
    const ok1 = await go(ARGS, fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(ok1.code, 0, ok1.err);
    const platform = stage(() => { throw new Error('nothing may be asked'); });
    const r = await run(['compass', 'index-config-set', ...ARGS, '--execute', '--transport', 'http', '--session-file', 'x'], platform);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(platform.box.made, 0);
});

test('help names the platform function, the state change, the restore, the transport rule, what is not checked and what was not verified — and is a WRITE command\'s first line', () => {
    const h = indexConfigSet.help;
    assert.match(h.split('\n')[0], /^dy compass index-config-set — .* \(WRITE: a preview unless --execute\)$/);
    assert.doesNotMatch(h, /STAGED/);
    assert.match(h, /POST \/compass_api\/config_center\/shop\/modify_index/);
    assert.match(h, /Platform function:/);
    assert.match(h, /State change:/);
    assert.match(h, /Restore: reversible/);
    assert.match(h, /--transport http is\s+refused/);
    assert.match(h, /grade B/);
    assert.match(h, /real execution not authorized and never done/);
    assert.match(h, /VERIFIED_SUCCESS/);
    assert.match(h, /Not checked here/);
    assert.match(h, /not a delete/);
    for (const flag of ['--scene', '--indexes', '--from']) assert.match(h, new RegExp(flag));
    assert.equal(Object.hasOwn(indexConfigSet.options, 'execute'), true);
    assert.equal(Object.hasOwn(indexConfigSet.options, 'agreement'), false, 'a scene is not a digit id: its agreement is the flags');
    assert.equal(indexConfigSet.SET_PATH, '/compass_api/config_center/shop/modify_index');
});

// ---- through the REAL page transport (a stand-in for the debugging connection: nothing is opened, no browser is reached) ----------------

test('over the real page transport: the request handed to the page is the derived one, the write is labelled "write" in the ledger, the connection is closed', async () => {
    const state = fresh();
    const handle = indexConfigPlatform(state);
    const lines = [];
    const r = await throughRealPage(['index-config-set', ...ARGS, '--execute', '--expect-shop-id', SHOP], (u, p) => handle({ url: u, body: p.body, method: p.method }, 0), lines);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.t.asked.map((p) => `${p.method} ${new URL(p.url).pathname}`), [`GET ${IDENTITY_PATH}`, `GET ${INDEX_GET_PATH}`, `POST ${INDEX_SET_PATH}`, `GET ${INDEX_GET_PATH}`]);
    const write = r.t.asked[2];
    assert.equal(write.url, `https://compass.jinritemai.com${INDEX_SET_PATH}`, 'no query field of ours');
    assert.equal(write.body, BODY);
    assert.deepEqual(write.headers.map(([k, v]) => `${k}: ${v}`), ['Content-Type: application/json', 'Agw-Js-Conv: str']);
    assert.equal(write.withCredentials, false);
    assert.deepEqual(lines.map((l) => [l.method, l.purpose, l.answered]), [['GET', 'identity-precheck', true], ['GET', 'request', true], ['POST', 'write', true], ['GET', 'request', true]]);
    assert.equal(r.t.requests, 4);
    assert.equal(r.t.closedConn, 1, 'the connection is closed when the run ends');
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.equal(r.json().transport.kind, 'page');
});

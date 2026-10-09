import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as homepageModulesSet from '../src/commands/compass/homepage-modules-set.mjs';
import {
    HOME_GROUPS, HOME_SCENE, HOME_SCENE4, IDENTITY_PATH, MODULE_GET_PATH, MODULE_SET_PATH, SHOP, freshHomepage, homepageRun, indexConfigPlatform, indexEntry, item, run, seen, stage,
    throughRealPage,
} from './compass-write-harness.mjs';

// `compass homepage-modules-set` — the 定制首页 dialog's 确定 button — against a stand-in platform. Every name is made up. What differs from index-config-set is what these tests pin:
// the scene (v3 captured, v4 from the page's code), BOTH app headers, the pool (the first group only) and the fixed rule (the command is stricter than the dialog). The flows the two
// share (conflict, refusal, lost answer, wall, token step …) are proven in compass-index-config-write.test.mjs on the same runner and are sampled here once.

const fresh = freshHomepage;
const go = (argv, state, opts) => homepageRun('homepage-modules-set', argv, state, opts);
const NOW = 'view_traffic,view_product,view_search';
const WANT = 'view_product,view_traffic,view_ad'; // drops the common module, adds the offered one, moves product up; both fixed modules stay
const ARGS = ['--indexes', WANT];
const body = (scene, list) => JSON.stringify({ scene_identity: scene, index_selected_list: list.split(',') });

test('the write request is exactly the one the page\'s code builds — POST modify_module_list, {scene_identity, index_selected_list}, the scene defaulting to the captured v3, BOTH app headers', async () => {
    const state = fresh();
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const [w] = r.platform.writes();
    assert.equal(r.platform.writes().length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.url.pathname, MODULE_SET_PATH);
    assert.equal(w.url.search, '');
    assert.equal(w.bodyType, 'json');
    assert.equal(w.body, body(HOME_SCENE, WANT));
    assert.deepEqual(Object.keys(JSON.parse(w.body)), ['scene_identity', 'index_selected_list']);
    assert.deepEqual(Object.entries(w.headers), [['Content-Type', 'application/json'], ['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], 'declared through the wrapper that adds x-e2e-platform');
    assert.equal(state.scenes[HOME_SCENE].selected.join(','), WANT);
    assert.equal(state.scenes[HOME_SCENE4].selected.join(','), 'view_product,view_traffic', 'the other scene is not touched');
    assert.deepEqual(r.json().request, { method: 'POST', path: MODULE_SET_PATH, body: JSON.parse(body(HOME_SCENE, WANT)) });
    assert.equal(r.json().scene, HOME_SCENE);
    // the reads are the page's module_list, with the same two headers
    const reads = r.platform.sent.filter((s) => s.url.pathname === MODULE_GET_PATH);
    assert.equal(reads.length, 2);
    for (const read of reads) {
        assert.deepEqual(Object.fromEntries(read.url.searchParams), { scene_identity: HOME_SCENE });
        assert.deepEqual(Object.entries(read.headers), [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']]);
    }
});

test('--scene pc_homepage_card_v4 writes that scene, reads that scene and leaves v3 alone; any other scene is a usage error that sends nothing', async () => {
    const state = fresh();
    const r = await go(['--scene', HOME_SCENE4, '--indexes', 'view_traffic,view_product', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.platform.writes()[0].body, body(HOME_SCENE4, 'view_traffic,view_product'));
    assert.equal(state.scenes[HOME_SCENE4].selected.join(','), 'view_traffic,view_product');
    assert.equal(state.scenes[HOME_SCENE].selected.join(','), NOW);
    assert.deepEqual([...new Set(state.askedScenes)], [HOME_SCENE4]);
    assert.match(r.json().wayBack, /--scene pc_homepage_card_v4 --indexes view_product,view_traffic --from view_traffic,view_product/);
    for (const bad of ['pc_homepage_card_v5', '', 'constructor', '__proto__', 'PC_HOMEPAGE_CARD_V3', 'homepage_shop_trade_overview_v3']) {
        const platform = stage(() => { throw new Error('nothing may be asked'); });
        const u = await run(['compass', 'homepage-modules-set', '--scene', bad, ...ARGS, '--execute'], platform);
        assert.equal(u.code, 2, bad);
        assert.match(u.err, /--scene must be pc_homepage_card_v3/, bad);
        assert.equal(platform.box.made, 0, bad);
    }
});

test('a real write — identity, read, conflict re-read, ONE write, read-back: VERIFIED_SUCCESS, the restore is the same command with the old list, and run as spelled it puts the page back', async () => {
    const state = fresh();
    const r = await go([...ARGS, '--from', NOW, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [`GET ${IDENTITY_PATH} [identity-precheck]`, `GET ${MODULE_GET_PATH}`, `GET ${MODULE_GET_PATH}`, `POST ${MODULE_SET_PATH} [write]`, `GET ${MODULE_GET_PATH}`]);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().restore, [{ targetId: HOME_SCENE, to: NOW, from: WANT }]);
    assert.equal(r.json().wayBack, `dy compass homepage-modules-set --scene ${HOME_SCENE} --indexes ${NOW} --from ${WANT}`);
    const back = await go(['--indexes', NOW, '--from', WANT, '--execute'], state);
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.scenes[HOME_SCENE].selected.join(','), NOW);
});

test('the dialog\'s pool is the FIRST group: a module of another group is refused, although the read lists it — the drawer\'s pool (every group) is not this command\'s', async () => {
    const state = fresh();
    state.scenes[HOME_SCENE].groups.push({ code: 'other', name: '测试另一组', hover: '', leaf: true, indexes: [indexEntry('view_other', '测试其他模块', 0, '')], groups: [] });
    const preview = await go(['--indexes', 'view_traffic,view_product,view_other'], state);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).blocked, true);
    assert.match(item(preview).detail, /the dialog does not offer view_other/);
    const r = await go(['--indexes', 'view_traffic,view_product,view_other', '--execute'], state);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.deepEqual(r.platform.writes(), []);
    // and the first group's module is fine
    const ok1 = await go(['--indexes', 'view_traffic,view_product,view_ad', '--execute'], state);
    assert.equal(item(ok1).outcome, 'VERIFIED_SUCCESS');
});

test('a module the read marks FIXED stays in the list — the command is stricter than the dialog, and says why; an unknown module is named; both are never sent', async () => {
    const cases = [
        ['a fixed module left out', 'view_product,view_search', /view_traffic cannot be deselected: the page keeps a FIXED index selected and disables its checkbox/],
        ['both fixed modules left out', 'view_search,view_ad', /view_traffic, view_product cannot be deselected/],
        ['an unknown module', 'view_traffic,view_product,ghost', /the dialog does not offer ghost/],
    ];
    for (const [name, list, re] of cases) {
        const state = fresh();
        const r = await go(['--indexes', list, '--execute'], state);
        assert.equal(r.code, 1, name);
        assert.equal(item(r).outcome, 'FAILED', name);
        assert.equal(item(r).notSent, true, name);
        assert.match(item(r).detail, re, name);
        assert.deepEqual(r.platform.writes(), [], name);
        assert.equal(state.scenes[HOME_SCENE].selected.join(','), NOW, name);
    }
});

test('a scene with no modules — "not found" with the right word: never sent', async () => {
    const state = fresh();
    state.scenes[HOME_SCENE] = { groups: [], selected: [], isDefault: true };
    const r = await go([...ARGS, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.match(item(r).detail, /the platform offers no modules for this scene/);
    assert.deepEqual(r.platform.writes(), []);
});

test('the flows the two selection writes share, sampled on this command: no change, conflict, refusal, lost answer, accepted-not-applied, wall, token step, another login', async () => {
    const same = await go(['--indexes', NOW, '--execute'], fresh());
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(same.platform.writes(), []);
    const drift = await go([...ARGS, '--from', 'view_traffic', '--execute'], fresh());
    assert.equal(item(drift).outcome, 'STATE_CONFLICT');
    assert.deepEqual(drift.platform.writes(), []);
    const refused = await go([...ARGS, '--execute'], fresh('refuse-st'));
    assert.equal(item(refused).outcome, 'FAILED');
    assert.match(item(refused).detail, /st 40001/);
    const lost = await go([...ARGS, '--execute'], fresh('lost'));
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(lost.platform.writes().length, 1);
    const ignored = await go([...ARGS, '--execute'], fresh('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    const wall = await go([...ARGS, '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    const token = await go([...ARGS, '--execute'], fresh('token-login'));
    assert.equal(token.code, 77);
    assert.equal(item(token).notSent, true);
    const other = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], fresh('ok', { shop: '9100000000000002' }));
    assert.equal(other.code, 79);
    assert.deepEqual(other.platform.writes(), []);
});

test('usage errors come before anything is opened or sent (a transport is never made): the list, --from, the http transport, an agreement', async () => {
    const cases = [
        [], ['--indexes', ''], ['--indexes', 'a,'], ['--indexes', 'a,a'], ['--indexes', 'A'], ['--indexes', 'a, b'], ['--indexes', WANT, '--from', ''], ['--indexes', WANT, '--from', 'a,a'],
        ['--indexes', WANT, '--agreement', '/nonexistent.json'], ['--indexes', WANT, '--id', '1'], ['--indexes', WANT, '--execute', '--transport', 'http', '--session-file', 'x'],
        ['--indexes', WANT, '--transport', 'browser'], ['--indexes', WANT, '--nope'], ['--indexes', WANT, 'extra'], ['--indexes', WANT, '--execute', '--out', '/nonexistent-dir/result.json'],
    ];
    for (const argv of cases) {
        const platform = stage(() => { throw new Error('nothing may be asked'); });
        const r = await run(['compass', 'homepage-modules-set', ...argv], platform);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(platform.box.made, 0, argv.join(' '));
        assert.deepEqual(platform.sent, [], argv.join(' '));
    }
    const ok1 = await go(ARGS, fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(ok1.code, 0, ok1.err);
});

test('help names the platform function, the state change, the restore, the transport rule and what was not verified — and is a WRITE command\'s first line', () => {
    const h = homepageModulesSet.help;
    assert.match(h.split('\n')[0], /^dy compass homepage-modules-set — .* \(WRITE: a preview unless --execute\)$/);
    assert.doesNotMatch(h, /STAGED/);
    assert.match(h, /POST \/compass_api\/shop\/common\/homepage\/modify_module_list/);
    assert.match(h, /Platform function:/);
    assert.match(h, /State change:/);
    assert.match(h, /Restore: reversible/);
    assert.match(h, /--transport http is\s+refused/);
    assert.match(h, /grade B/);
    assert.match(h, /real execution not authorized and never done/);
    assert.match(h, /the dialog itself does not stop its removal, this\s+command does/);
    assert.match(h, /not a delete/);
    assert.equal(Object.hasOwn(homepageModulesSet.options, 'execute'), true);
    assert.equal(homepageModulesSet.SET_PATH, '/compass_api/shop/common/homepage/modify_module_list');
});

test('over the real page transport: the request handed to the page is the derived one, the write is labelled "write" in the ledger, the connection is closed', async () => {
    const state = fresh();
    const handle = indexConfigPlatform(state, { get: MODULE_GET_PATH, set: MODULE_SET_PATH });
    const lines = [];
    const r = await throughRealPage(['homepage-modules-set', ...ARGS, '--execute', '--expect-shop-id', SHOP], (u, p) => handle({ url: u, body: p.body, method: p.method }, 0), lines);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.t.asked.map((p) => `${p.method} ${new URL(p.url).pathname}`), [`GET ${IDENTITY_PATH}`, `GET ${MODULE_GET_PATH}`, `POST ${MODULE_SET_PATH}`, `GET ${MODULE_GET_PATH}`]);
    const write = r.t.asked[2];
    assert.equal(write.url, `https://compass.jinritemai.com${MODULE_SET_PATH}`);
    assert.equal(write.body, body(HOME_SCENE, WANT));
    assert.deepEqual(write.headers.map(([k, v]) => `${k}: ${v}`), ['Content-Type: application/json', 'x-e2e-platform: compass', 'Agw-Js-Conv: str']);
    assert.deepEqual(lines.map((l) => [l.method, l.purpose]), [['GET', 'identity-precheck'], ['GET', 'request'], ['POST', 'write'], ['GET', 'request']]);
    assert.equal(r.t.closedConn, 1);
});

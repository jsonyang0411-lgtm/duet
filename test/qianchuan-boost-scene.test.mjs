import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as boostStart from '../src/commands/qianchuan/boost-start.mjs';
import * as boostStop from '../src/commands/qianchuan/boost-stop.mjs';
import { detailOf } from './qianchuan-plan-helpers.mjs';
import {
    A, AAVID, CREATE_PATH, LIST_PATH, OP_PATH, SHOP, TASK, freshBoost, makeBoostGo, sentTo, taskEntry, writesOf,
} from './qianchuan-boost-helpers.mjs';

// The 一键起量 commands (boost-start, boost-stop) and the SCENE of a plan (全域, adlabScene 0, or 商品乘方, adlabScene 1). The page offers 一键起量 on the rows of BOTH plan tables (the 调控工具
// column of the 乘方 table is the same InterfereTool container, uni-pmc index~158.c8810c57.js @5341 → index~31.06859b53.js @48235), so neither command refuses a 乘方 plan; what they must do is say
// the scene (the plan block and one note) and not look for the plan's create flag in the wrong table: boost-start reads the row of the plan in the four 全域 views, where a 乘方 plan never is.
// Every id, name and number here is made up.

const startGo = makeBoostGo(boostStart, 'boost-start');
const stopGo = makeBoostGo(boostStop, 'boost-stop');
const NAME = '测试起量';
const START = ['--id', A, '--budget', '123.45', '--duration', '1.5', '--name', NAME];
const EXEC = ['--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID];
const CREATE_BODY = { MarGoal: 1, PrimaryAID: A, Scene: 1, Budget: 12345000, Duration: 5400, Name: NAME };

/** Where the detail of a plan says its scene: nothing, 0, 1 in autoManageCmd, 1 at the top level. */
const PUT = {
    none: (info) => info,
    uni: (info) => ({ ...info, autoManageCmd: { ...(info.autoManageCmd ?? {}), adlabScene: 0 } }),
    overall: (info) => ({ ...info, autoManageCmd: { ...(info.autoManageCmd ?? {}), adlabScene: 1 } }),
    overallTop: (info) => ({ ...info, adlabScene: 1 }),
};
const EXPECTED = { none: [null, null], uni: [0, 'uni'], overall: [1, 'overall'], overallTop: [1, 'overall'] };

/** The boost fake whose detail answers say the scene of `variant` (the task map is added as the fake adds it, the scene after it). */
function sceneBoost(variant, state = freshBoost()) {
    state.readBroken = (id) => {
        if (!Object.hasOwn(state.plans, id)) return null;
        const out = detailOf(id, state.plans[id]);
        const task = state.tasks[id];
        if (state.detail === 'map' && task) out.data.adDetailInfo.assistTaskInfoMap = { 1: task };
        out.data.adDetailInfo = PUT[variant](out.data.adDetailInfo);
        return out;
    };
    return state;
}
const sceneLines = (r) => (r.json().notes ?? []).filter((n) => /乘方 plans?\b/.test(n));
const requestsOf = (r) => r.factory.sent.map((s) => [s.method, s.path, s.query, s.body]);

// ---- boost-start

test('boost-start on a 乘方 plan: the create is the request it always is, the plan block says the scene, the row lookup of the four 全域 views is NOT made (the plan is in the other table) and the create flag is said to be unread', async () => {
    for (const variant of ['overall', 'overallTop']) {
        const r = await startGo([...START, ...EXEC], sceneBoost(variant));
        assert.equal(r.code, 0, `${variant}: ${r.err}`);
        assert.equal(sentTo(r, LIST_PATH).length, 0, `${variant}: findBoostRow reads the four 全域 views; a 乘方 plan is in none of them`);
        const j = r.json();
        assert.deepEqual([j.plan.adlabScene, j.plan.scene], [1, 'overall'], variant);
        assert.equal(j.checks.createFlag, 'not read: the plan is a 乘方 plan, in the 商品乘方 table, which the lookup of the create flag (the four 全域 views) does not list', variant);
        assert.match(r.err, /note: the create flag was not read: the plan is a 乘方 plan, in the 商品乘方 table, which the lookup of the create flag does not list \(it reads the four 全域 views\); the platform decides\./, variant);
        assert.doesNotMatch(r.err, /was not found in the first five pages/, 'the old sentence blames the pages, not the table');
        assert.equal(j.warnings, undefined, 'unread is not a warning');
        const writes = writesOf(r);
        assert.equal(writes.length, 1, variant);
        assert.equal(writes[0].path, CREATE_PATH);
        assert.deepEqual(JSON.parse(writes[0].body), CREATE_BODY, `${variant}: the body of a 全域 plan's create`);
        assert.equal(j.summary.overall, 'VERIFIED', variant);
    }
});

test('boost-start: ONE note for a 乘方 plan — where it lives, what the page has for 一键起量 there (the 调控工具 column of the 乘方 table, dropped in its 全店托管 tab), that the tab is not told apart, that this command has not met such a plan (the 乘方 writes of 2026-10-10 were other commands) — and none for any other plan', async () => {
    for (const [variant, expectedNotes] of [['overall', 1], ['overallTop', 1], ['uni', 0], ['none', 0]]) {
        const r = await startGo([...START, ...EXEC], sceneBoost(variant));
        assert.equal(r.code, 0, `${variant}: ${r.err}`);
        const lines = sceneLines(r);
        assert.equal(lines.length, expectedNotes, `${variant}: notes`);
        assert.deepEqual([r.json().plan.adlabScene, r.json().plan.scene], EXPECTED[variant], variant);
        if (expectedNotes === 0) {
            assert.doesNotMatch(r.err, /乘方 plan/, `${variant}: nothing is said of a plan that is not a 乘方 plan`);
            continue;
        }
        assert.match(lines[0], new RegExp(`^plan ${A} is a 乘方 plan \\(adlabScene 1\\): it lives in the 商品乘方 plan table \\(page /uni-prom/overall\\), not in the four 全域 views of qianchuan uni-campaigns \\(read it with --scene overall\\); `));
        assert.match(lines[0], /the page offers 一键起量 on the rows of that table too: its column builder \(uni-pmc index~158\.c8810c57\.js @5341, used by the 乘方 table alone\) puts the 调控工具 column \(InterfereTool, index~31\.06859b53\.js @48235\) in the 商品自选 tab and drops it in the 全店托管 tab \(`t!==g\.interfereTool\|\|!b` @7970\)/);
        assert.match(lines[0], /so on the Vue table the request is the page's own for a plan of the 商品自选 tab; the React 乘方 table, which the account of 2026-10-09 works in, has the column in its 商品自选 tab too \(overall-prom\/page\.eec1419495\.js @189495-@201164\): finishing a task there posts \{ objects: \[\{ objectID: <task id>, type: 1 \}\], optType: 6 \} with the task read from the ROW's assistTaskInfoMap \(`nI` @198218; boost-stop sends that body with the task of the plan's detail, and the two sources were not compared\), and creating a task for these plans is the remote Vue component `UniAssistTask` \(@183064, @184325\), whose code is not in the saved page code, so the create body of boost-start is not shown to be the page's own on that table; /);
        assert.doesNotMatch(lines[0], /, so the request is the page's own for a plan of the 商品自选 tab; /, 'that was the Vue table\'s only: this account works in the React table');
        assert.match(lines[0], /the plan's detail does not say which tab a plan is in, so a plan of the 全店托管 tab is not kept out/);
        assert.match(lines[0], /the row lookup of the create flag was not made \(it reads the four 全域 views\)/);
        assert.match(lines[0], /this command has not been run against a 乘方 plan \(the 乘方 writes of 2026-10-10, docs\/VALIDATION\.md section 44, were other commands\) — this spends money$/);
        assert.doesNotMatch(lines[0], /no write of this tool has been run/, 'writes of this tool have met 乘方 plans since 2026-10-10: only this command is said not to have');
        assert.match(r.err, new RegExp(`note: plan ${A} is a 乘方 plan`), `${variant}: also on stderr`);
    }
});

test('boost-start on a 全域 plan or a plan with no scene: the lookup is made exactly as it was (the four 全域 views), the create flag is read, the plan block says null / uni', async () => {
    for (const variant of ['uni', 'none']) {
        const r = await startGo([...START, ...EXEC], sceneBoost(variant));
        assert.equal(r.code, 0, `${variant}: ${r.err}`);
        assert.ok(sentTo(r, LIST_PATH).length >= 1, `${variant}: the row lookup is made`);
        assert.deepEqual(r.json().checks.createFlag, { visible: true, editable: true, reason: null, view: 'product' }, variant);
        assert.deepEqual([r.json().plan.adlabScene, r.json().plan.scene], EXPECTED[variant], variant);
    }
});

test('boost-start THE DIFFERENTIAL: the requests of a 乘方 plan are those of any other plan minus the row lookup — the same reads in the same order, the same create, the same read-back', async () => {
    const none = await startGo([...START, ...EXEC], sceneBoost('none'));
    const overall = await startGo([...START, ...EXEC], sceneBoost('overall'));
    const withoutLookup = requestsOf(none).filter(([, path]) => path !== LIST_PATH);
    assert.ok(requestsOf(none).length > withoutLookup.length, 'the plain run did the lookup');
    assert.deepEqual(requestsOf(overall), withoutLookup);
    const preview = await startGo(START, sceneBoost('overall'));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(writesOf(preview).length, 0);
    assert.equal(sentTo(preview, LIST_PATH).length, 0, 'a preview does not look in the wrong table either');
    assert.equal(preview.json().checks.createFlag, overall.json().checks.createFlag);
    assert.equal(sceneLines(preview).length, 1, 'and says the scene');
});

// ---- boost-stop

const running = (variant) => sceneBoost(variant, freshBoost('ok', { tasks: { [A]: taskEntry() } }));

test('boost-stop on a 乘方 plan: the request is the one it always is (the task of the detail, optType 6), the plan block says the scene, ONE note says what the page has', async () => {
    for (const variant of ['overall', 'overallTop']) {
        const r = await stopGo([...['--id', A], ...EXEC], running(variant));
        assert.equal(r.code, 0, `${variant}: ${r.err}`);
        const writes = writesOf(r);
        assert.equal(writes.length, 1, variant);
        assert.equal(writes[0].path, OP_PATH);
        assert.deepEqual(JSON.parse(writes[0].body), { objects: [{ objectID: TASK, type: 1 }], optType: 6 }, variant);
        assert.deepEqual([r.json().plan.adlabScene, r.json().plan.scene], [1, 'overall'], variant);
        const lines = sceneLines(r);
        assert.equal(lines.length, 1, variant);
        assert.match(lines[0], new RegExp(`^plan ${A} is a 乘方 plan \\(adlabScene 1\\): it lives in the 商品乘方 plan table`));
        assert.match(lines[0], /the page offers 一键起量 on the rows of that table too: its column builder \(uni-pmc index~158\.c8810c57\.js @5341, used by the 乘方 table alone\)/);
        assert.doesNotMatch(lines[0], /row lookup of the create flag/, 'boost-stop looks up no create flag');
        assert.match(lines[0], /this command has not been run against a 乘方 plan \(the 乘方 writes of 2026-10-10, docs\/VALIDATION\.md section 44, were other commands\) — this command promises no way back$/);
        assert.doesNotMatch(lines[0], /no write of this tool has been run/);
        assert.equal(r.json().summary.overall, 'VERIFIED', variant);
    }
});

test('boost-stop on a 全域 plan or a plan with no scene: the plan block says uni / null, no note, the same request', async () => {
    const sent = {};
    for (const variant of ['none', 'uni', 'overall']) {
        const r = await stopGo([...['--id', A], ...EXEC], running(variant));
        assert.equal(r.code, 0, `${variant}: ${r.err}`);
        assert.deepEqual([r.json().plan.adlabScene, r.json().plan.scene], EXPECTED[variant], variant);
        assert.equal(sceneLines(r).length, variant === 'overall' ? 1 : 0, variant);
        sent[variant] = requestsOf(r);
    }
    assert.deepEqual(sent.uni, sent.none);
    assert.deepEqual(sent.overall, sent.none, 'boost-stop sends the same requests for every scene');
    const preview = await stopGo(['--id', A], running('overall'));
    assert.equal(preview.code, 0, preview.err);
    assert.equal(writesOf(preview).length, 0);
    assert.equal(sceneLines(preview).length, 1);
});

test('the headers and helps say it: a 乘方 plan is not refused, the lookup is skipped for it, and the findBoostRow doc says the four 全域 views are all it lists', () => {
    const start = boostStart.help.replace(/\s+/g, ' ');
    assert.match(start, /a 乘方 plan \(adlabScene 1\) is not looked for in them: its row is in the other table, so its create flag is not read \(the run says so\) and the platform decides/);
    const stop = boostStop.help.replace(/\s+/g, ' ');
    assert.match(stop, /A 乘方 plan \(adlabScene 1\) has the same 调控工具 column in its own table: the command runs as for a 全域 plan and says the scene \(plan.adlabScene, plan.scene and one note\)/);
    const common = fs.readFileSync(new URL('../src/commands/qianchuan/boost-common.mjs', import.meta.url), 'utf8');
    assert.match(common, /the four 全域 views ONLY — a 乘方 plan \(adlabScene 1\) is in none of them \(boost-start does not look for one: its row is in the 商品乘方 table/);
});

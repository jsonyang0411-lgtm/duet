import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as cmd from '../src/commands/qianchuan/plan-create-shop.mjs';
import {
    AAVID, CREATE, OFFERED_READS_DELETED, PLAN_ID, closedAll, fresh, flags, pageFactory, platform, runCommand, seenOf,
} from './qianchuan-create-shop-helpers.mjs';

// The way back of a plan this command made: `plan-switch --to off` (a pause) and `plan-delete` (a delete) — the two commands its result prints — run against the plan it created, through
// the REAL dispatch (both are registered commands) and the real page transport, on ONE fake platform: the plan the fake stores for the create is what their readers are given.
// The operation endpoint's answers are the shapes the plan table's code reads (status_code, data.results[{ flag, object: { objectId } }]: test/qianchuan-plan-helpers.mjs). What a real
// platform answers for a 全店托管 plan has NOT been seen: this is an offline check that the commands ACCEPT what the create produced, not a record of the platform.
// The restart the result's note names (`plan-switch --to on`) is checked the same way: it is a START — it asks the platform's pre-check first (answered Pass here) — and not a reversal.

const OP_PATH = '/ad/api/pmc/v1/batch_update_operation';
const PRECHECK_PATH = '/ad/api/creation/v1/ad/preCheckOperation';
const OPT = { start: 1, pause: 2, delete: 3 };

function lifecycle(state) {
    const inner = platform(state);
    return async (req) => {
        if (req.url.pathname === PRECHECK_PATH) {
            state.preChecks.push(req.body);
            return { status_code: 0, message: 'success', data: { availableType: 1 } };
        }
        if (req.url.pathname !== OP_PATH) return inner(req);
        state.opBodies.push(req.body);
        const results = [];
        for (const o of req.body.objects) {
            const detail = state.plans[o.objectID]?.adDetailInfo;
            if (!detail) return { status_code: 40004, message: '计划不存在' };
            if (req.body.optType === OPT.pause) Object.assign(detail, { adOptType: 1, adDeliveryType: 5, adDeliveryName: '已暂停', modifyTime: '1789500999' });
            else if (req.body.optType === OPT.delete) Object.assign(detail, { adOptType: 1, adDeliveryType: 4, adDeliveryName: '已删除', modifyTime: '1789500999' });
            else if (req.body.optType === OPT.start) Object.assign(detail, { adOptType: 0, adDeliveryType: 45, adDeliveryName: '投放中', modifyTime: '1789500999' });
            results.push({ flag: true, object: { objectId: o.objectID } });
        }
        return { status_code: 0, message: 'success', data: { results, isAsync: false, taskId: '0' } };
    };
}

/** Run a command of the site through the real dispatch on this fake; the shop command is passed as a test hook (it is not registered yet), every other one is the registry's own. */
async function run(state, name, argv, { hook = false } = {}) {
    const factory = pageFactory(lifecycle(state));
    let r;
    if (hook) r = await runCommand(argv, cmd, name, factory);
    else {
        const out = [];
        const err = [];
        const code = await main(['qianchuan', name, ...argv], { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: factory.make });
        r = { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
    }
    return Object.assign(r, { factory, seen: seenOf(factory) });
}

const newState = (over = {}) => Object.assign(fresh(over), { opBodies: [], preChecks: [] });

test('create -> pause -> delete -> create again: the two commands the result names accept the plan the create made and act on it, each independently read back; the shop then reads as one that deleted its plan and is offered the form again', async () => {
    const state = newState();
    // 1. the create
    const created = await run(state, 'plan-create-shop', [...flags(), '--execute'], { hook: true });
    assert.equal(created.code, 0, created.err);
    const { wayBack } = created.json();
    assert.equal(wayBack.pause, `qianchuan plan-switch --id ${PLAN_ID} --to off`);
    assert.equal(wayBack.delete, `qianchuan plan-delete --id ${PLAN_ID}`);
    assert.equal(state.plans[PLAN_ID].adDetailInfo.marGoal, 1, 'a shop plan is a 推商品 plan (marGoal 1): the only kind plan-delete accepts');
    assert.equal(state.plans[PLAN_ID].adDetailInfo.adOptType, 0);
    closedAll(created);

    // 2. the pause the result printed: its flags are the ones the command takes; the preview is not blocked, the run pauses and reads the plan back
    const pausePreview = await run(state, 'plan-switch', ['--id', PLAN_ID, '--to', 'off']);
    assert.equal(pausePreview.code, 0, pausePreview.err);
    const pv = pausePreview.json();
    assert.equal(pv.items[0].blocked, false, JSON.stringify(pv.items[0]));
    assert.equal(pv.items[0].outcome, 'PREVIEW');
    assert.deepEqual(state.opBodies, [], 'a preview sends no write');
    assert.equal(state.plans[PLAN_ID].adDetailInfo.adOptType, 0);
    closedAll(pausePreview);
    const paused = await run(state, 'plan-switch', ['--id', PLAN_ID, '--to', 'off', '--execute']);
    assert.equal(paused.code, 0, paused.err);
    assert.equal(paused.json().items[0].outcome, 'VERIFIED_SUCCESS', JSON.stringify(paused.json().items[0]));
    assert.deepEqual(state.opBodies, [{ objects: [{ objectID: PLAN_ID, type: 1 }], optType: OPT.pause }], 'the page\'s own row request, one plan: the pause');
    assert.equal(state.plans[PLAN_ID].adDetailInfo.adOptType, 1, 'the plan reads as off afterwards');
    closedAll(paused);

    // 3. the delete the result printed: not blocked, one write, the plan reads as deleted (adDeliveryType 4)
    const deletePreview = await run(state, 'plan-delete', ['--id', PLAN_ID]);
    assert.equal(deletePreview.code, 0, deletePreview.err);
    assert.equal(deletePreview.json().items[0].blocked, false, JSON.stringify(deletePreview.json().items[0]));
    assert.equal(state.opBodies.length, 1, 'the delete preview sent nothing');
    closedAll(deletePreview);
    const deleted = await run(state, 'plan-delete', ['--id', PLAN_ID, '--execute']);
    assert.equal(deleted.code, 0, deleted.err);
    assert.equal(deleted.json().items[0].outcome, 'VERIFIED_SUCCESS', JSON.stringify(deleted.json().items[0]));
    assert.deepEqual(state.opBodies.slice(1), [{ objects: [{ objectID: PLAN_ID, type: 1 }], optType: OPT.delete }], 'the page\'s own row request for 删除 (optType 3), the same one a shop row sends');
    assert.equal(state.plans[PLAN_ID].adDetailInfo.adDeliveryType, 4);
    assert.deepEqual(deleted.json().restore, [], 'a delete cannot be undone');
    closedAll(deleted);

    // 4. the shop now reads as one that deleted its plan (the page's own words for the state, hint 1): the create is offered again and goes through
    const again = await run(state, 'plan-create-shop', flags(), { hook: true });
    assert.equal(again.code, 0, again.err);
    assert.deepEqual(again.seen, OFFERED_READS_DELETED, 'a shop that deleted its plan is judged with the promotion flag too');
    assert.deepEqual(again.json().blocked, []);
    assert.equal(again.json().reads.config.hasAd, true);
    assert.equal(again.json().reads.config.hasUndeletedAd, false);
    closedAll(again);
    const second = await run(state, 'plan-create-shop', [...flags(), '--execute'], { hook: true });
    assert.equal(second.code, 0, second.err);
    assert.equal(second.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.bodies.length, 2, 'two creates in all: the first and the one after the delete');
    assert.equal(state.plans[PLAN_ID].adDetailInfo.adDeliveryType, 45, 'the new plan replaced the deleted one in the fake');
    closedAll(second);
    // every request that carried the account carried the one session account
    for (const s of [created, paused, deleted, second].flatMap((r) => r.factory.sent)) assert.equal(s.query.aavid, AAVID, `${s.method} ${s.path}`);
    assert.ok(created.seen.includes(CREATE));
});

test('the restart the result\'s note names: a pause is followed by a START — plan-switch --to on accepts the plan the create made, asks the platform\'s pre-check first, sends the page\'s own start request and reads the plan back; it is not called a reversal', async () => {
    const state = newState();
    const created = await run(state, 'plan-create-shop', [...flags(), '--execute'], { hook: true });
    assert.equal(created.code, 0, created.err);
    const { wayBack } = created.json();
    assert.match(wayBack.note, /the plan can be started again with plan-switch --to on, which is a START with its own pre-check and its effects on other plans/);
    assert.doesNotMatch(wayBack.note, /can be reversed/);
    const paused = await run(state, 'plan-switch', ['--id', PLAN_ID, '--to', 'off', '--execute']);
    assert.equal(paused.json().items[0].outcome, 'VERIFIED_SUCCESS', JSON.stringify(paused.json().items[0]));
    assert.equal(state.plans[PLAN_ID].adDetailInfo.adOptType, 1);
    assert.deepEqual(state.preChecks, [], 'a pause asks no pre-check');
    // the start: a preview is not blocked and asks nothing that changes anything; the run asks the pre-check (Pass), sends the start and reads the plan back as on
    const preview = await run(state, 'plan-switch', ['--id', PLAN_ID, '--to', 'on']);
    assert.equal(preview.code, 0, preview.err);
    assert.equal(preview.json().items[0].blocked, false, JSON.stringify(preview.json().items[0]));
    assert.equal(state.plans[PLAN_ID].adDetailInfo.adOptType, 1, 'a preview starts nothing');
    closedAll(preview);
    const started = await run(state, 'plan-switch', ['--id', PLAN_ID, '--to', 'on', '--execute']);
    assert.equal(started.code, 0, started.err);
    assert.equal(started.json().items[0].outcome, 'VERIFIED_SUCCESS', JSON.stringify(started.json().items[0]));
    assert.deepEqual(state.preChecks, [{ adId: PLAN_ID, optType: 2 }], 'a START asks the platform\'s pre-check first (the pre-check\'s own enum: Enable 2) — a pause did not');
    assert.deepEqual(state.opBodies.at(-1), { objects: [{ objectID: PLAN_ID, type: 1 }], optType: OPT.start }, 'the page\'s own row request: the start');
    assert.equal(state.plans[PLAN_ID].adDetailInfo.adOptType, 0, 'the plan reads as on again');
    assert.deepEqual(started.json().preChecks, [{ id: PLAN_ID, availableType: 1, pass: true }]);
    closedAll(started);
    // a pre-check that does not pass stops the start: the restart is not a free undo (the platform decides, and the plan stays paused)
    const refusing = newState({ plans: {} });
    const made = await run(refusing, 'plan-create-shop', [...flags(), '--execute'], { hook: true });
    assert.equal(made.code, 0, made.err);
    await run(refusing, 'plan-switch', ['--id', PLAN_ID, '--to', 'off', '--execute']);
    const inner = lifecycle(refusing);
    const factory = pageFactory(async (req) => (req.url.pathname === PRECHECK_PATH ? { status_code: 0, message: 'success', data: { availableType: 2, optUnavailableReason: '测试用的预检不通过' } } : inner(req)));
    const out = [];
    const err = [];
    const code = await main(['qianchuan', 'plan-switch', '--id', PLAN_ID, '--to', 'on', '--execute'], { stdout: { write: (x) => out.push(x) }, stderr: { write: (x) => err.push(x) }, env: {}, makeTransport: factory.make });
    const items = JSON.parse(out.join('')).items;
    assert.notEqual(code, 0, err.join(''));
    assert.notEqual(items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(refusing.plans[PLAN_ID].adDetailInfo.adOptType, 1, 'the plan stays paused when the pre-check does not pass');
});

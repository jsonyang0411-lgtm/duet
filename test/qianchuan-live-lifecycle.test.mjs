import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as planBudget from '../src/commands/qianchuan/plan-budget.mjs';
import * as planDelete from '../src/commands/qianchuan/plan-delete.mjs';
import * as planRename from '../src/commands/qianchuan/plan-rename.mjs';
import * as planRoi from '../src/commands/qianchuan/plan-roi.mjs';
import * as planSwitch from '../src/commands/qianchuan/plan-switch.mjs';
import { LIVE_RENAME_REASON } from '../src/commands/qianchuan/plan-rename.mjs';
import { awemeIdOf, planKind, planStateFrom } from '../src/commands/qianchuan/plan-state.mjs';
import { readLiveRowById } from '../src/commands/qianchuan/live-common.mjs';
import { A, B, DELETED, OFF, OP_PATH, detailOf, fresh, item, makeGo, plan, writesOf } from './qianchuan-plan-helpers.mjs';
import { AAVID, GFVERSION as LIVE_GFVERSION, LIST_PATH, bodyOf, fakeTransport, liveAd, liveAnswer, pathOf, queryOf } from './qianchuan-live-helpers.mjs';

// 千川 推直播间 (QC-03) through the plan-lifecycle commands: what the plan TABLE offers for a live row and what this tool sends for it. The fake platform is the one of the
// plan-command tests (the real page transport behind a stand-in for the platform); a live plan is a plan with marGoal 2. The evidence for each statement is in the header of the
// command it concerns (qc-live, 2026-09-30). Every id, name and number is made up; the plan detail of a LIVE plan was never captured, so these details are the captured product
// detail's shape with marGoal 2.

const goSwitch = makeGo(planSwitch, 'plan-switch');
const goBudget = makeGo(planBudget, 'plan-budget');
const goRoi = makeGo(planRoi, 'plan-roi');
const goRename = makeGo(planRename, 'plan-rename');
const goDelete = makeGo(planDelete, 'plan-delete');
const roiBlockReasons = (...args) => planRoi.blockReasons(...args);
const costItemsText = (...args) => planRoi.costItemsText(...args);

/** A live 控成本 plan (smartBidType 0) with an ROI goal, 300 yuan a day; and a live 放量 plan (smartBidType 7), 120 yuan a day. */
const liveCustom = (over = {}) => plan({ marGoal: 2, smartBidType: 0, name: '测试直播计划A', budget: '30000000', ecpRoi2Goal: 2.5, deepExternalAction: 576, ...over });
const liveNoBid = (over = {}) => plan({ marGoal: 2, smartBidType: 7, name: '测试直播计划B', budget: '12000000', ecpRoi2Goal: undefined, ...over });

// ---------------------------------------------------------------------------------------------------------------------------------------
// The switch: the same request as for a 推商品 plan

test('pause: a live plan is switched with the ROW request of the plan table (one object, type 1, optType 2), read back, and its state says it is a live plan', async () => {
    const state = fresh('ok', { [A]: liveCustom() });
    const r = await goSwitch(['--id', A, '--to', 'off', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.bodies, [{ objects: [{ objectID: A, type: 1 }], optType: 2 }]);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[A].adOptType, 1);
    assert.deepEqual(r.json().state.map((s) => [s.id, s.marGoal, s.kind, s.switch]), [[A, 2, 'live', 'on']], 'the state shows what it read before the write');
    assert.deepEqual(r.seen.filter((s) => s.startsWith('POST')), [`POST ${OP_PATH}`], 'a pause asks no pre-check');
});

test('start: a live plan is asked the platform\'s pre-check first (stricter than the page\'s row switch) and sent only on Pass; a refusal or a broken answer sends nothing', async () => {
    const pass = fresh('ok', { [A]: liveCustom({ ...OFF }) });
    const r = await goSwitch(['--id', A, '--to', 'on', '--execute'], pass);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(pass.checks, [{ adId: A, optType: 2 }], 'the question the page asks before a start: the pre-check enum\'s Enable is 2');
    assert.deepEqual(pass.bodies, [{ objects: [{ objectID: A, type: 1 }], optType: 1 }]);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    const refused = fresh('ok', { [A]: liveCustom({ ...OFF }) }, { precheck: { [A]: { availableType: 2, optUnavailableReason: '直播间授权已失效' } } });
    const x = await goSwitch(['--id', A, '--to', 'on', '--execute'], refused);
    assert.equal(x.code, 1);
    assert.deepEqual(refused.bodies, [], 'nothing was sent for a start the platform\'s pre-check refuses');
    assert.match(item(x).detail, /直播间授权已失效/);
    const broken = fresh('ok', { [A]: liveCustom({ ...OFF }) }, { precheckMode: 'garbled' });
    const y = await goSwitch(['--id', A, '--to', 'on', '--execute'], broken);
    assert.equal(y.code, 1);
    assert.deepEqual(broken.bodies, [], 'an answer this tool cannot use stops the start: start the plan in the page');
});

test('batch: two live plans are one BATCH BAR request (type 1 first, isBatch true), a live and a product plan travel together in it', async () => {
    const both = fresh('ok', { [A]: liveCustom(), [B]: liveNoBid() });
    const r = await goSwitch(['--id', `${A},${B}`, '--to', 'off', '--execute'], both);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(both.bodies, [{ objects: [{ type: 1, objectID: A }, { type: 1, objectID: B }], optType: 2, isBatch: true }]);
    assert.deepEqual([both.plans[A].adOptType, both.plans[B].adOptType], [1, 1]);
    const mixed = fresh('ok', { [A]: liveCustom(), [B]: plan({ name: '测试商品计划' }) });
    const m = await goSwitch(['--id', `${A},${B}`, '--to', 'off', '--execute'], mixed);
    assert.equal(m.code, 0, m.err);
    assert.deepEqual(m.json().state.map((s) => [s.id, s.kind]), [[A, 'live'], [B, 'product']]);
    assert.equal(mixed.bodies[0].objects.length, 2);
});

test('the way back from a live PAUSE is a START, and for a live plan it is the stricter one: the pause\'s restore entry, written as an agreement, starts the plan only through the live pre-check — Pass starts it, a refusal or a broken answer sends nothing and the plan stays paused (not a clean undo)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-live-restore-'));
    const back = path.join(dir, 'back.json');
    const state = fresh('ok', { [A]: liveCustom() });
    const first = await goSwitch(['--id', A, '--to', 'off', '--from', 'on', '--execute'], state);
    assert.equal(first.code, 0, first.err);
    assert.deepEqual(first.json().restore, [{ targetId: A, to: 'on', from: 'off' }]);
    assert.match(first.json().notes.join('\n'), /not a clean undo/, 'the run itself says the way back is not a clean undo');
    fs.writeFileSync(back, JSON.stringify({ targets: first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) }));
    // the restore entry as an agreement is a start: the platform is asked the page's pre-check question first, for a live plan too
    const undone = await goSwitch(['--agreement', back, '--execute'], state);
    assert.equal(undone.code, 0, undone.err);
    assert.deepEqual(state.checks, [{ adId: A, optType: 2 }], 'the pre-check enum\'s Enable is 2');
    assert.equal(item(undone).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[A].adOptType, 0, 'the plan is on again');
    assert.deepEqual(undone.json().preChecks, [{ id: A, availableType: 1, pass: true }]);
    assert.deepEqual(undone.json().restore, [{ targetId: A, to: 'off', from: 'on' }], 'and that start can be undone by another pause');
    // a start the platform\'s pre-check refuses (Fail, or PartialPass: the page would ask the operator to confirm) is not sent: the plan stays paused and the platform's words are in the detail
    for (const precheck of [{ availableType: 2, optUnavailableReason: '直播间授权已失效' }, { availableType: 3, optUnavailableReason: '直播间授权已失效' }]) {
        const paused = fresh('ok', { [A]: liveCustom({ ...OFF }) }, { precheck: { [A]: precheck } });
        const refused = await goSwitch(['--agreement', back, '--execute'], paused);
        assert.equal(refused.code, 1, `availableType ${precheck.availableType}`);
        assert.deepEqual(paused.bodies, [], 'nothing was sent');
        assert.equal(paused.plans[A].adOptType, 1, 'still paused');
        assert.match(item(refused).detail, /直播间授权已失效/);
        assert.deepEqual(writesOf(refused), []);
    }
    // an answer this tool cannot use ends the run the same way: nothing sent, still paused
    const broken = fresh('ok', { [A]: liveCustom({ ...OFF }) }, { precheckMode: 'garbled' });
    const b = await goSwitch(['--agreement', back, '--execute'], broken);
    assert.equal(b.code, 1);
    assert.deepEqual(broken.bodies, []);
    assert.equal(broken.plans[A].adOptType, 1);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The daily budget: the row cell is the same component for every kind of plan

test('budget: a live 控成本 plan is written with the table\'s budget request in the same units (yuan × 100000), read back; the state says live and shows the 控成本 page rules', async () => {
    const state = fresh('ok', { [A]: liveCustom() });
    const r = await goBudget(['--id', A, '--to', '400', '--from', '300', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    const el = { ID: A, AdId: A, Value: 40000000, AdBudget: 40000000, DeliveryExtra: null };
    assert.deepEqual(state.bodies, [{ UpdateBudgetInfos: [el], AdsData: [el], ForceAsync: false }]);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.plans[A].budget, '40000000');
    const [s] = r.json().state;
    assert.deepEqual([s.kind, s.smartBidType, s.budgetYuan], ['live', 0, '300']);
    // the evidence the run prints says the request is the inline editor's, that the 全域 table's cell has no whitelist variant, and where the 乘方 table's whitelist editor's request was found (it was not read at first; found 2026-10-09, accepted on a 乘方 plan 2026-10-10)
    assert.match(r.json().evidence.basis, /inline budget editor builds exactly this request.*the 全域 table's cell has no whitelist variant of the editor — on an account whose page whitelist has pmc_overall_edit_budget_upgrade the 乘方 table's cell opens the React component OverallEditBudget instead, whose save request was found in the saved page code \(module 97886 of the React remote; this command builds it for a 乘方 plan on the React table, and the platform accepted it on 2026-10-10: docs\/VALIDATION\.md section 44\); budget writes with this request were accepted on 全域 plans from 2026-09-30 on \(sections 21, 33, 38\)/);
    assert.doesNotMatch(r.json().evidence.basis, /whose save request was not read/, 'the request was found (2026-10-09) and accepted (2026-10-10)');
    assert.deepEqual(s.pageRules, { kind: 'other than 放量', minYuan: 300, minChangeYuan: 100, belowMinimum: false, changeBelowMinimum: false });
});

test('budget: a live 放量 plan is written the same way, with the 放量 page rules shown as advice (30 yuan at least, a change of 10)', async () => {
    const state = fresh('ok', { [B]: liveNoBid() });
    const r = await goBudget(['--id', B, '--to', '150', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(state.bodies[0].UpdateBudgetInfos[0].Value, 15000000);
    assert.equal(item(r, B).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().state[0].pageRules, { kind: '放量 (smartBidType 7)', minYuan: 30, minChangeYuan: 10, belowMinimum: false, changeBelowMinimum: false });
    // the platform's lock on a live row's budget blocks it as it does for any plan
    const locked = fresh('ok', { [B]: liveNoBid({ budgetEditable: false, budgetLockMessage: '直播计划预算审核中' }) });
    const l = await goBudget(['--id', B, '--to', '150', '--execute'], locked);
    assert.equal(l.code, 1);
    assert.deepEqual(locked.bodies, []);
    assert.match(item(l, B).detail, /直播计划预算审核中/);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The ROI goal: the cell exists on a live row in the 控成本 view only

test('roi: a live 控成本 plan is written with the row cell\'s request (value, ID, deepExternalAction, OverallROICostItems); a live 放量 plan has no goal and is blocked', async () => {
    const state = fresh('ok', { [A]: liveCustom() });
    const r = await goRoi(['--id', A, '--to', '2.6', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.bodies, [{ UpdateRoi2Infos: [{ value: 2.6, ID: A, deepExternalAction: 576, OverallROICostItems: [] }] }]);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().state[0].kind, 'live');
    const noBid = fresh('ok', { [B]: liveNoBid({ ecpRoi2Goal: 3 }) });
    const x = await goRoi(['--id', B, '--to', '2.6', '--execute'], noBid);
    assert.equal(x.code, 1);
    assert.deepEqual(noBid.bodies, [], 'no request for a plan that has no ROI goal cell');
    assert.match(item(x, B).detail, /not a 控成本 plan \(smartBidType 7\)/);
});

test('roi: a live plan whose detail carries NO overallRoiCostItems is BLOCKED — its cost scope is unknown, so [] is not assumed (nothing sent); a plan that already has the goal needs no write; a product plan keeps the documented []', async () => {
    const unknown = () => liveCustom({ overallRoiCostItems: undefined });
    // the block itself, on the state read from a live detail that lacks the list (no live detail was ever captured: where a live plan carries its cost items is unverified)
    assert.match(roiBlockReasons(planStateFrom(detailOf(A, unknown()), A, 'x'), 'x').join(), /推直播间 plan.*carries no overallRoiCostItems.*not read as empty/);
    assert.deepEqual(roiBlockReasons(planStateFrom(detailOf(A, liveCustom({ overallRoiCostItems: [] })), A, 'x'), 'x'), [], 'an explicit empty list is a known scope: not blocked');
    assert.deepEqual(roiBlockReasons(planStateFrom(detailOf(A, liveCustom({ overallRoiCostItems: [3, 1] })), A, 'x'), 'x'), []);
    assert.deepEqual(roiBlockReasons(planStateFrom(detailOf(A, plan({ smartBidType: 0, overallRoiCostItems: undefined })), A, 'x'), 'x'), [], 'a product plan: every captured detail carries the list, an absent one reads as none');
    const preview = fresh('ok', { [A]: unknown() });
    const p = await goRoi(['--id', A, '--to', '2.6'], preview);
    assert.equal(p.code, 0, p.err);
    assert.equal(item(p).blocked, true);
    assert.match(item(p).detail, /carries no overallRoiCostItems/);
    assert.match(item(p).detail, /read the plan's detail first \(qianchuan campaign-detail --id <id> --raw\)/, 'the block says what to do next');
    const state = fresh('ok', { [A]: unknown() });
    const r = await goRoi(['--id', A, '--to', '2.6', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.deepEqual(state.bodies, [], 'no request with OverallROICostItems: [] for a plan whose scope is unknown');
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().state[0].costItems, null, 'the state says unknown (null), not an empty scope');
    assert.equal(state.plans[A].ecpRoi2Goal, 2.5, 'untouched');
    // a plan that already has the requested goal needs no write, whatever its scope reads
    const same = fresh('ok', { [A]: liveCustom({ overallRoiCostItems: undefined, ecpRoi2Goal: 2.6 }) });
    const n = await goRoi(['--id', A, '--to', '2.6', '--execute'], same);
    assert.equal(n.code, 0, n.err);
    assert.equal(item(n).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(same.bodies, []);
    // a product plan without the list is written with [] as before
    const product = fresh('ok', { [A]: plan({ smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, overallRoiCostItems: undefined }) });
    const x = await goRoi(['--id', A, '--to', '2.6', '--execute'], product);
    assert.equal(x.code, 0, x.err);
    assert.deepEqual(product.bodies[0].UpdateRoi2Infos[0].OverallROICostItems, []);
    assert.deepEqual(x.json().state[0].costItems, []);
});

test('roi: the cost items are watched — a live plan\'s items travel sorted as the cell sends them, a read-back that shows other items is CHANGED_WITH_SIDE_EFFECT (nothing rolled back), an unchanged one is VERIFIED_SUCCESS with the items among the fields checked', async () => {
    assert.equal(costItemsText(planStateFrom(detailOf(A, liveCustom({ overallRoiCostItems: [30, 5, 12] })), A, 'x')), '5,12,30', 'sorted as the cell sends them, numerically');
    assert.equal(costItemsText(planStateFrom(detailOf(A, liveCustom({ overallRoiCostItems: [] })), A, 'x')), '');
    const still = fresh('ok', { [A]: liveCustom({ overallRoiCostItems: [30, 5, 12] }) });
    const ok = await goRoi(['--id', A, '--to', '2.6', '--execute'], still);
    assert.equal(ok.code, 0, ok.err);
    assert.deepEqual(still.bodies[0].UpdateRoi2Infos[0].OverallROICostItems, [5, 12, 30]);
    assert.equal(item(ok).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(ok).detail, /Checked unchanged: .*costItems/);
    // the fake's ROI write leaves the items alone, so the read hook shows other items after the write
    for (const make of [() => liveCustom({ overallRoiCostItems: [3, 1] }), () => plan({ smartBidType: 0, ecpRoi2Goal: 2.5, deepExternalAction: 576, overallRoiCostItems: [3, 1] })]) {
        const moved = fresh('ok', { [A]: make() });
        moved.readBroken = (id) => detailOf(id, { ...moved.plans[id], overallRoiCostItems: moved.bodies.length ? [9] : [3, 1] });
        const r = await goRoi(['--id', A, '--to', '2.6', '--execute'], moved);
        assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
        assert.match(item(r).detail, /costItems: 1,3 -> 9/);
        assert.equal(r.code, 1);
    }
    // the same items in another order are the same scope
    const reordered = fresh('ok', { [A]: liveCustom({ overallRoiCostItems: [3, 1] }) });
    reordered.readBroken = (id) => detailOf(id, { ...reordered.plans[id], overallRoiCostItems: reordered.bodies.length ? [1, 3] : [3, 1] });
    const o = await goRoi(['--id', A, '--to', '2.6', '--execute'], reordered);
    assert.equal(item(o).outcome, 'VERIFIED_SUCCESS');
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Rename and delete: the page builds neither for a live plan

test('rename: a live plan is refused — BLOCKED, FAILED, nothing sent (the page shows no name for a live row and its create form has no name field); a preview says so and exits 0', async () => {
    const state = fresh('ok', { [A]: liveCustom() });
    const preview = await goRename(['--id', A, '--to', '新的直播计划名'], state);
    assert.equal(preview.code, 0, preview.err);
    assert.match(item(preview).detail, /blocked \(the plan is a 推直播间 plan \(marGoal 2\): the page names it itself/);
    assert.equal(item(preview).blocked, true);
    assert.deepEqual(state.bodies, []);
    const run = await goRename(['--id', A, '--to', '新的直播计划名', '--execute'], state);
    assert.equal(run.code, 1);
    assert.equal(item(run).outcome, 'FAILED');
    assert.equal(item(run).notSent, true);
    // the reason says what was read about a LIVE plan, not a rule of the tool: this same command renames a 推商品 plan with a request the page never builds (grade C, one authorized run)
    assert.match(item(run).detail, /the page offers no rename of a live plan, and nothing shows that the rename endpoint accepts one, so this tool does not send one/);
    assert.doesNotMatch(item(run).detail, /sends no request the page never builds/);
    assert.doesNotMatch(LIVE_RENAME_REASON, /sends no request the page never builds/);
    assert.deepEqual(state.bodies, [], 'nothing reached the platform');
    assert.equal(run.json().platformWrites, 0);
    assert.deepEqual(writesOf(run), []);
    assert.equal(state.plans[A].name, '测试直播计划A', 'untouched');
    assert.equal(item(run).detail, `blocked (${LIVE_RENAME_REASON}); nothing was sent for it`);
    assert.equal(run.json().state[0].kind, 'live');
});

test('rename: a live plan that already has the requested name is NO_CHANGE_NEEDED (the block says only that no rename is built); a 推商品 plan is renamed as before', async () => {
    const same = fresh('ok', { [A]: liveCustom() });
    const r = await goRename(['--id', A, '--to', '测试直播计划A', '--execute'], same);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(item(r).blocked, false, 'not marked blocked: nothing needs writing, so the block that says "no rename is built" does not apply');
    assert.deepEqual(same.bodies, []);
    const product = fresh('ok', { [A]: plan({ name: '测试商品计划' }) });
    const p = await goRename(['--id', A, '--to', '新的商品计划名', '--execute'], product);
    assert.equal(p.code, 0, p.err);
    assert.equal(item(p).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(product.bodies, [{ ad_id: A, text: '新的商品计划名' }]);
    assert.equal(product.plans[A].name, '新的商品计划名');
    assert.equal(p.json().state[0].kind, 'product');
    // a deleted live plan keeps its own block (deleted wins: a deleted plan is never "already at the requested value")
    const gone = fresh('ok', { [A]: liveCustom({ ...DELETED }) });
    const d = await goRename(['--id', A, '--to', '测试直播计划A', '--execute'], gone);
    assert.equal(d.code, 1);
    assert.match(item(d).detail, /reads as deleted/);
});

test('delete: a live plan is refused in either bid mode (the page offers no delete for it in any action list); the reason names the pause; a 推商品 plan next to it is deleted alone', async () => {
    for (const make of [liveCustom, liveNoBid]) {
        const state = fresh('ok', { [A]: make() });
        const preview = await goDelete(['--id', A], state);
        assert.equal(preview.code, 0, preview.err);
        assert.match(item(preview).detail, /the plan is a 推直播间 plan \(marGoal 2\) and the page's own code offers 删除 only for 推商品 plans/);
        assert.match(item(preview).detail, /can be paused with qianchuan plan-switch --id <id> --to off/);
        // the assessment is about what the page OFFERS, not "the platform cannot delete a live plan": the page's delete handlers do have live branches (the row's and the batch bar's) that no action list
        // reaches, and the endpoint was never tried with a live plan — so nothing here says the platform has no delete, only that the page offers none and this tool sends none
        assert.match(item(preview).detail, /the page's delete handlers do have live branches — the row's and the batch bar's — but no action list of the live table reaches them, and whether the endpoint accepts a live plan was never tried/);
        assert.match(item(preview).detail, /this tool sends a delete only for a plan the page offers one for/);
        assert.doesNotMatch(item(preview).detail, /only where the page's code builds one/);
        assert.doesNotMatch(item(preview).detail, /platform has no delete|platform cannot delete/);
        const run = await goDelete(['--id', A, '--execute'], state);
        assert.equal(run.code, 1);
        assert.equal(item(run).outcome, 'FAILED');
        assert.deepEqual(state.bodies, []);
        assert.equal(run.json().state[0].kind, 'live');
    }
    const both = fresh('ok', { [A]: liveCustom(), [B]: plan({ name: '测试商品计划B' }) });
    const r = await goDelete(['--id', `${A},${B}`, '--execute'], both);
    assert.equal(r.code, 1, 'PARTIAL: the live plan is refused');
    assert.deepEqual(both.bodies, [{ objects: [{ objectID: B, type: 1 }], optType: 3 }], 'the request carries the 推商品 plan alone');
    assert.equal(both.plans[A].adDeliveryType, 45);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The state a live plan is read as

test('planKind names the marGoal; awemeIdOf reads the 抖音号 the page reads (boundUser[0].id) and is null for anything else, never an error', () => {
    assert.deepEqual([1, 2, 3, 0, 10, undefined, null, '2', 2.5].map(planKind), ['product', 'live', 'other', 'other', 'other', 'other', 'other', 'other', 'other']);
    const of = (boundUser) => awemeIdOf({ data: { boundUser } });
    assert.equal(of([{ id: '6600000000000000001' }]), '6600000000000000001');
    assert.equal(of([{ id: 12345 }]), '12345', 'a safe number is kept as its digits');
    assert.equal(of([{ id: 12345 }, { id: '99' }]), '12345', 'the first one, as the page does');
    for (const bad of [undefined, null, [], {}, 'x', [null], [[]], [{}], [{ id: null }], [{ id: '' }], [{ id: 'abc' }], [{ id: 1.5 }], [{ id: -3 }], [{ id: 1e30 }], [{ id: {} }], [{ id: true }]]) {
        assert.equal(of(bad), null, JSON.stringify(bad));
    }
    assert.equal(awemeIdOf(null), null);
    assert.equal(awemeIdOf({}), null);
    assert.equal(awemeIdOf({ data: null }), null);
});

test('planStateFrom: a live plan\'s detail reads with its kind and 抖音号; a detail with an odd boundUser still reads (the display field never stops a write); a product plan reads as product', () => {
    const live = detailOf(A, liveCustom());
    live.data.boundUser = [{ id: '6600000000000000007', name: '测试抖音号' }];
    const state = planStateFrom(live, A, 'x');
    assert.deepEqual([state.kind, state.awemeId, state.marGoal], ['live', '6600000000000000007', 2]);
    assert.equal(Object.hasOwn(state, 'name') && state.name, '测试直播计划A');
    const odd = detailOf(A, liveCustom());
    odd.data.boundUser = 'none';
    assert.deepEqual([planStateFrom(odd, A, 'x').kind, planStateFrom(odd, A, 'x').awemeId], ['live', null]);
    const product = planStateFrom(detailOf(A, plan()), A, 'x');
    assert.deepEqual([product.kind, product.awemeId], ['product', null]);
    assert.equal(planStateFrom(detailOf(A, plan({ marGoal: 3 })), A, 'x').kind, 'other');
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// One live plan by its id (the row read the live commands can share)

const ACCOUNT = { aavid: AAVID, gfversion: LIVE_GFVERSION };
const ID = '1000000000000000011';

test('readLiveRowById sends the table\'s own search for this id in the plan\'s bid view (search_type 1, page size 10) and returns the row whose id is exactly the plan\'s', async () => {
    const fake = fakeTransport(() => liveAnswer([liveAd('1000000000000000012', { smartBidType: 7 }), liveAd(ID, { smartBidType: 7, dailyDeliverySeconds: '7200' })]));
    const row = await readLiveRowById(fake.make(), ACCOUNT, ID, { smartBidType: 7, day: '2026-09-30' });
    assert.equal(row.ad.id, ID);
    assert.equal(row.ad.dailyDeliverySeconds, '7200');
    const [req] = fake.sent;
    assert.equal(req.method, 'POST');
    assert.equal(pathOf(req), LIST_PATH);
    assert.deepEqual(queryOf(req), { aavid: AAVID, gfversion: LIVE_GFVERSION });
    const body = bodyOf(req);
    assert.deepEqual([body.mar_goal, body.smartBidType, body.search_keyword, body.search_type, body.page, body.page_size, body.start_time, body.end_time],
        [2, 7, ID, 1, 1, 10, '2026-09-30 00:00:00', '2026-09-30 23:59:59']);
    assert.equal(Object.hasOwn(body, 'ad_status_filter_type'), false);
});

test('readLiveRowById: no row with the id is null (an empty answer, or only other plans the search matched); two rows with the id, another bid mode or a broken answer are errors', async () => {
    const one = async (answer, opts = { smartBidType: 0 }) => readLiveRowById(fakeTransport(() => answer).make(), ACCOUNT, ID, opts);
    assert.equal(await one(liveAnswer([])), null);
    assert.equal(await one(liveAnswer([liveAd('1000000000000000099')])), null, 'a plan the search matched by name is not this plan');
    await assert.rejects(one(liveAnswer([liveAd(ID), liveAd(ID)])), /SCHEMA_MISMATCH.*2 rows carrying this plan's id/);
    await assert.rejects(one(liveAnswer([liveAd(ID, { smartBidType: 7 })])), /SCHEMA_MISMATCH.*smartBidType 7, but this listing asked for 0/);
    await assert.rejects(one({ status_code: 0, message: 'success', data: {} }), /SCHEMA_MISMATCH/);
    await assert.rejects(one({ status_code: 40001, message: '没有权限' }), /PLATFORM_ERROR.*40001.*没有权限/);
    for (const bad of [1, null, 'abc', '0', '01', '12x', '', ' 1']) {
        await assert.rejects(readLiveRowById(fakeTransport(() => liveAnswer([])).make(), ACCOUNT, bad, { smartBidType: 0 }), TypeError, String(bad));
    }
    await assert.rejects(readLiveRowById(fakeTransport(() => liveAnswer([])).make(), ACCOUNT, ID, { smartBidType: 106 }), TypeError);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The help says what was checked

test('the help of every plan command says what the plan table offers for a live plan — after the sentences that predate the check, which stay, each one marked as overtaken for live plans', async () => {
    const text = async (mod, name) => {
        const fake = fresh();
        const go = makeGo(mod, name);
        const r = await go(['--help'], fake, { expectMade: 0 });
        return r.out.replace(/\s+/g, ' ');
    };
    assert.match(await text(planSwitch, 'plan-switch'), /Live plans \(推直播间\): the row switch and the batch bar's 开启 \/ 暂停 are offered for them like for 推商品 plans and this command sends the same request/);
    assert.match(await text(planSwitch, 'plan-switch'), /The way back from a live PAUSE is such a start: the restore entry of a pause \(--to on\) goes through that stricter pre-check, so it may not be sent and the plan stays paused until it is started in the page — for a live plan the way back is conditional, not a plain undo/);
    assert.match(await text(planBudget, 'plan-budget'), /Live plans \(推直播间\), checked afterwards .* the row's budget cell is the same component for every kind of plan/);
    // the earlier sentences about the kinds of plan stay word for word (the plan-budget and plan-roi tests pin them), each followed by the statement that the live check overtakes it for 推直播间 plans —
    // the help no longer says "not checked" and "checked" of the same thing without saying which is later
    const budgetHelp = await text(planBudget, 'plan-budget');
    assert.match(budgetHelp, /Whether the plan table offers this editor for every kind of plan was not checked kind by kind: the batch bar offers no budget change for 推直播间 plans \(its actions are start and pause only\), and this command does not refuse a 推直播间 plan; the platform decides\. \(For 推直播间 plans that sentence was overtaken by the check recorded in the last paragraph below; it still holds for every other kind of plan\.\)/);
    assert.match(budgetHelp, /Live plans \(推直播间\), checked afterwards \(this overtakes the sentence above about the kinds of plan, for them\)/);
    assert.doesNotMatch(budgetHelp, /predates it/);
    // the whitelist variant of the budget editor: the React component of the 乘方 table's cell, whose request was not read at first and was found afterwards (2026-10-09, module 97886); the 全域 table's cell has no such swap
    assert.match(budgetHelp, /On an account whose page whitelist has pmc_overall_edit_budget_upgrade the 乘方 table's budget cell opens another editor instead \(the React component `OverallEditBudget` of the separate package `@qianchuan-vmok\/pmc-react`\); its save request was found afterwards \(module 97886 of the React remote/);
    const roiHelp = await text(planRoi, 'plan-roi');
    assert.match(roiHelp, /Whether the ROI cell appears for every kind of plan that has a goal was not checked kind by kind: this command does not refuse a 推直播间 plan; the platform decides\. \(For 推直播间 plans that sentence was overtaken by the check recorded in the last paragraph below; it still holds for every other kind of plan\.\)/);
    assert.match(roiHelp, /Live plans \(推直播间\), checked afterwards \(this overtakes the sentence above about the kinds of plan, for them\): .* on a live row it appears only in the 控成本 view/);
    assert.doesNotMatch(roiHelp, /predates it/);
    // the cost scope of a live plan: read from the detail, never assumed empty, and watched
    assert.match(roiHelp, /The request carries the plan's cost scope \(OverallROICostItems\); this tool reads it from the plan's detail \(the page's cell reads its list row\)\. No live plan's detail was ever captured, so a live plan whose detail carries no overallRoiCostItems is BLOCKED \(FAILED, nothing sent\): a missing list is not read as an empty scope/);
    assert.match(roiHelp, /The scope is compared before and after the write like the other fields \(costItems\): a read-back that shows another scope is CHANGED_WITH_SIDE_EFFECT/);
    assert.match(await text(planRename, 'plan-rename'), /Live plans: a 推直播间 plan \(marGoal 2\) is BLOCKED \(FAILED, nothing sent; a plan that already has the requested name is NO_CHANGE_NEEDED\)/);
    assert.match(await text(planDelete, 'plan-delete'), /Live plans \(推直播间\): the platform's plan table offers no delete for a live plan/);
    // what the page offers is said as that, with the code's own live delete branches named and the endpoint's answer for a live plan left unknown
    assert.match(await text(planDelete, 'plan-delete'), /The page's code does hold delete branches for live plans — the row handler \(local key uni_prom_live_single_delete\) and the batch bar's \(uni_prom_live_delete\) — but no action list of the live table reaches either, and whether the delete endpoint would accept a live plan \(optType 3\) was never tried: this tool does not try it/);
});

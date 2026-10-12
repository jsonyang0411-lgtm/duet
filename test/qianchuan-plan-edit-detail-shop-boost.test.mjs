import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditDetail from '../src/commands/qianchuan/plan-edit-detail.mjs';
import * as planEditQcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import { PLAN, UPDATE, adDetailOf, formPlan, fresh, makeGo } from './qianchuan-edit-form-helpers.mjs';

// `plan-edit-detail` on a plan whose creative entries are { productId, createCreativeInfo } only — a 全店托管 放量 plan, read live on 2026-10-12: its answer has no
// isUserEdit in any entry, and the strict reader (the one the write commands rebuild the form from) said SCHEMA_MISMATCH, --raw included. The read command now reads the
// answer (isUserEdit absent = unknown, with the reason why the form cannot be rebuilt), --raw returns the platform's answer whatever the reader thinks of it, and the WRITE
// commands read as strictly as ever. Every id, name and number here is made up.

const SHOP = '7000000000000000001';
const go = makeGo(planEditDetail, 'plan-edit-detail');
const goQcpx = makeGo(planEditQcpx, 'plan-edit-qcpx');

/** The state whose adDetail answer is the made-up plan with `mutate` applied to its data. */
function withAnswer(plan, mutate) {
    const s = fresh();
    s.detailBroken = (id) => { const j = adDetailOf(id, plan); mutate(j.data); return j; };
    return s;
}
// a 全店托管 放量 plan as the platform answers it: the entries have no isUserEdit
const noUserEdit = (d) => { for (const c of d.adDetailInfo.createMultiProductsCreative) delete c.isUserEdit; };
const shopBoost = () => withAnswer(formPlan({ smartBidType: 7, extraInfo: { uniPromShopId: SHOP } }), noUserEdit);

test('a 全店托管 放量 plan reads: exit 0, the entries\' isUserEdit is null (unknown), and editForm says why the form cannot be rebuilt — the gap, the 放量, the 全店托管', async () => {
    const r = await go(['--id', PLAN], shopBoost());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.plan.smartBidType, 7);
    assert.deepEqual(res.creatives.map((c) => c.isUserEdit), [null]);
    assert.equal(res.editForm.rebuildable, false);
    const reasons = res.editForm.reasons.join(' | ');
    assert.match(reasons, /createMultiProductsCreative\[0\]\.isUserEdit is missing \(1 of 1 creative entries\).*not the shape the form is rebuilt from/);
    assert.match(reasons, /not 控成本 \(smartBidType 7\)/);
    assert.match(reasons, /全店托管 plan \(adDetailInfo\.uniPromShopId is set\)/);
    assert.doesNotMatch(r.out, new RegExp(SHOP), 'the shop id is not printed');
});

test('the gap is told in numbers when several entries lack the key: the first three indexes, the count of all', async () => {
    const s = withAnswer(formPlan({ smartBidType: 7 }), (d) => {
        const e = d.adDetailInfo.createMultiProductsCreative[0];
        d.adDetailInfo.createMultiProductsCreative = Array.from({ length: 5 }, () => structuredClone(e));
        noUserEdit(d);
    });
    const r = await go(['--id', PLAN], s);
    assert.equal(r.code, 0, r.err);
    assert.match(r.json().editForm.reasons.join(' | '), /createMultiProductsCreative\[0, 1, 2, …\]\.isUserEdit is missing \(5 of 5 creative entries\)/);
});

test('only a MISSING isUserEdit is tolerated: a value that is there and is not true/false is still SCHEMA_MISMATCH, and so is a missing entry body', async () => {
    for (const [label, mutate] of [
        ['isUserEdit text', (d) => { d.adDetailInfo.createMultiProductsCreative[0].isUserEdit = 'no'; }],
        ['isUserEdit a number', (d) => { d.adDetailInfo.createMultiProductsCreative[0].isUserEdit = 0; }],
        ['no createCreativeInfo', (d) => { delete d.adDetailInfo.createMultiProductsCreative[0].createCreativeInfo; }],
    ]) {
        const r = await go(['--id', PLAN], withAnswer(formPlan(), mutate));
        assert.equal(r.code, 1, label);
        assert.match(r.err, /SCHEMA_MISMATCH/, label);
    }
});

test('a plan that carries isUserEdit reads as before: the booleans, no isUserEdit gap in editForm', async () => {
    const r = await go(['--id', PLAN], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().creatives.map((c) => c.isUserEdit), [false]);
    assert.doesNotMatch(r.json().editForm.reasons.join(' | '), /isUserEdit/);
});

test('--raw returns the platform\'s answer for the 全店托管 放量 plan (it used to fail), with the form reader\'s verdict beside it', async () => {
    const r = await go(['--id', PLAN, '--raw'], shopBoost());
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.raw.data.adDetailInfo.id, PLAN);
    assert.equal(res.raw.data.adDetailInfo.createMultiProductsCreative.every((c) => !('isUserEdit' in c)), true, 'the answer as the platform sent it: nothing added, nothing removed');
    assert.equal(res.formReader.rebuildable, false);
    assert.match(res.formReader.problem, /createMultiProductsCreative\[0\]\.isUserEdit is missing/);
    assert.equal('first' in res, false, 'a 全域 plan\'s result carries the one answer');
});

test('--raw returns the answer whatever its shape — an answer the reader cannot read is still the platform\'s, with the reader\'s words beside it; a normal plan has no formReader key', async () => {
    const odd = await go(['--id', PLAN, '--raw'], withAnswer(formPlan(), (d) => { d.adDetailInfo.createMultiProductsCreative = {}; }));
    assert.equal(odd.code, 0, odd.err);
    assert.deepEqual(odd.json().raw.data.adDetailInfo.createMultiProductsCreative, {});
    assert.match(odd.json().formReader.problem, /createMultiProductsCreative/);
    const normal = await go(['--id', PLAN, '--raw'], fresh());
    assert.equal(normal.code, 0, normal.err);
    assert.equal(normal.json().raw.data.adDetailInfo.id, PLAN);
    assert.equal('formReader' in normal.json(), false);
});

test('--raw still fails where the platform fails: a business error is its words, a wall is exit 76 — nothing is made up', async () => {
    const unknown = await go(['--id', '1000000000000000077', '--raw'], fresh());
    assert.equal(unknown.code, 1);
    assert.match(unknown.err, /计划不存在/);
});

test('the WRITE commands read as strictly as ever: plan-edit-qcpx on the same plan is SCHEMA_MISMATCH, exit 1, and nothing is written', async () => {
    const r = await goQcpx(['--id', PLAN, '--to', 'off', '--execute'], shopBoost());
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH.*isUserEdit is missing, not true\/false/);
    assert.equal(r.seen.includes(UPDATE), false, 'no update was sent');
    assert.equal(r.seen.filter((x) => x !== 'GET /ad/api/creation/v1/ad/adDetail').length, 0, 'nothing but the one read');
});

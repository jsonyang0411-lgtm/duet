import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditDetail from '../src/commands/qianchuan/plan-edit-detail.mjs';
import * as planEditFormAigc from '../src/commands/qianchuan/plan-edit-form-aigc.mjs';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import * as planEditQcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import * as planEditSchedule from '../src/commands/qianchuan/plan-edit-schedule.mjs';
import * as planEditStart from '../src/commands/qianchuan/plan-edit-start.mjs';
import { AWEME, AWEME2, P1, P2, P3, PLAN, fresh, makeGo, overallPlan, pair } from './qianchuan-edit-overall-helpers.mjs';

// THE REDACTION RULE (the project's: an account-side identifier — here the user id of a 抖音号 — is not printed or stored): the five WRITE commands on a 乘方 plan print no 抖音号 user id in their preview or
// their result, on stdout or on stderr, outside the values that are the way back (plan-edit-products' pair lists <productId>:<抖音号> in currentValue, desiredValue, observedValue and restore). The pairs
// of a write result are { productId, awemeSource, hideInAweme, materials, channel } and the count of the plan's distinct 抖音号; an index <抖音号#n> (the n-th distinct 抖音号 of the plan, in the order of
// plan-edit-detail's pairs) stands for the id wherever a path or a note must tell two 抖音号 apart. `plan-edit-detail` keeps the id: the operator needs it for --pair. Every id here is made up.

const UIDS = [AWEME, AWEME2];
/** A plan with two 抖音号 and three pairs: AWEME under both products, AWEME2 under the first. */
const plan = () => fresh({ plans: { [PLAN]: overallPlan({ pairs: [pair(P1, AWEME), pair(P1, AWEME2), pair(P2, AWEME)] }) } });
const RUNS = {
    qcpx: [makeGo(planEditQcpx, 'plan-edit-qcpx'), ['--id', PLAN, '--to', 'off']],
    aigc: [makeGo(planEditFormAigc, 'plan-edit-form-aigc'), ['--id', PLAN, '--to', 'on']],
    start: [makeGo(planEditStart, 'plan-edit-start'), ['--id', PLAN, '--to', '2026-10-12']],
    schedule: [makeGo(planEditSchedule, 'plan-edit-schedule'), ['--id', PLAN, '--to', '2026-11-05']],
};
const productsGo = makeGo(planEditProducts, 'plan-edit-products');
const hits = (text) => UIDS.filter((uid) => text.includes(uid));

test('qcpx, form-aigc, start and schedule print no 抖音号 id on a 乘方 plan: not in the preview, not in the result, not on stderr', async () => {
    for (const [name, [go, argv]] of Object.entries(RUNS)) {
        for (const execute of [false, true]) {
            const r = await go(execute ? [...argv, '--execute'] : argv, plan());
            assert.equal(r.code, 0, `${name} ${execute ? 'execute' : 'preview'}: ${r.err}`);
            assert.deepEqual(hits(r.out), [], `${name} ${execute ? 'execute' : 'preview'}: stdout`);
            assert.deepEqual(hits(r.err), [], `${name} ${execute ? 'execute' : 'preview'}: stderr`);
        }
    }
});

test('the pairs of a write result are { productId, awemeSource, hideInAweme, materials, channel } and the count of the distinct 抖音号 stands beside them', async () => {
    for (const [name, [go, argv]] of Object.entries(RUNS)) {
        const res = (await go(argv, plan())).json();
        assert.equal(res.state.pairs.length, 3, name);
        for (const p of res.state.pairs) assert.deepEqual(Object.keys(p), ['productId', 'awemeSource', 'hideInAweme', 'materials', 'channel'], `${name}: the keys of a pair`);
        assert.deepEqual([res.state.aweme.bound, res.state.aweme.distinct], [2, 2], `${name}: the count of the plan's 抖音号`);
    }
});

/** The result of plan-edit-products without the values that are the way back (currentValue, desiredValue, observedValue and restore of the item, and the top-level restore). */
function withoutPairLists(res) {
    const copy = structuredClone(res);
    for (const it of copy.items ?? []) for (const k of ['currentValue', 'desiredValue', 'observedValue', 'restore']) delete it[k];
    delete copy.restore;
    return JSON.stringify(copy);
}

const PRODUCTS_RUNS = [
    ['a pair added under a product the plan has', ['--id', PLAN, '--pair', `${P2}:${AWEME2}`]],
    ['a product added (the plan of this test has two 抖音号, so the pair is named)', ['--id', PLAN, '--pair', `${P3}:${AWEME}`]],
    ['a product removed with its pairs', ['--id', PLAN, '--remove', P2]],
    ['one pair of a product removed (--to with the pair list of a restore entry)', ['--id', PLAN, '--to', `${P1}:${AWEME},${P2}:${AWEME}`]],
];

test('plan-edit-products keeps the 抖音号 id only in the pair lists that are the way back (currentValue, desiredValue, observedValue, restore): nowhere else on stdout or stderr, preview and execute', async () => {
    for (const [label, argv] of PRODUCTS_RUNS) {
        for (const execute of [false, true]) {
            const r = await productsGo(execute ? [...argv, '--execute'] : argv, plan());
            assert.equal(r.code, 0, `${label}: ${r.err}`);
            assert.deepEqual(hits(withoutPairLists(r.json())), [], `${label} ${execute ? 'execute' : 'preview'}: stdout outside the pair lists`);
            assert.deepEqual(hits(r.err), [], `${label} ${execute ? 'execute' : 'preview'}: stderr`);
        }
    }
    // the pair lists do carry them: they are the way back
    const r = await productsGo(['--id', PLAN, '--pair', `${P2}:${AWEME2}`, '--execute'], plan());
    assert.match(r.json().items[0].desiredValue, new RegExp(`${P2}:${AWEME2}`));
    assert.match(r.json().restore[0].from, new RegExp(`${P2}:${AWEME2}`));
});

test('a path or a note that must tell two 抖音号 apart names an index, <抖音号#n>, the n-th distinct 抖音号 of the plan in the order of plan-edit-detail\'s pairs — in the preview, the body difference and the read-back', async () => {
    const r = await productsGo(['--id', PLAN, '--pair', `${P2}:${AWEME2}`, '--execute'], plan());
    const res = r.json();
    assert.deepEqual(res.bodyDiff.changed.filter((p) => p.startsWith('orderInfo.createMultiProductsCreative')), [`orderInfo.createMultiProductsCreative[pair=${P2}:<抖音号#2>]`]);
    assert.ok(res.readBack.intended.includes(`adDetailInfo.createMultiProductsCreative[pair=${P2}:<抖音号#2>]`), JSON.stringify(res.readBack.intended));
    const already = await productsGo(['--id', PLAN, '--pair', `${P1}:${AWEME},${P2}:${AWEME2}`], plan());
    assert.match(already.json().notes.join('\n'), new RegExp(`already in the plan, nothing to add for ${P1}:<抖音号#1>`));
    assert.deepEqual(hits(withoutPairLists(already.json())), []);
});

test('plan-edit-detail keeps the 抖音号 id (the operator needs it for --pair) and counts the distinct ones', async () => {
    const r = await makeGo(planEditDetail, 'plan-edit-detail')(['--id', PLAN], plan());
    const res = r.json();
    assert.deepEqual(res.pairs.map((p) => p.awemeUid), [AWEME, AWEME2, AWEME]);
    assert.deepEqual([res.aweme.bound, res.aweme.distinct], [2, 2]);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readPlanAgreement, requestOf } from '../src/commands/qianchuan/plan-create-overall-product.mjs';
import { BATCH_CEILING, COMPACT_FLAGS, planTargets, readBatchFile, templateProblem } from '../src/commands/qianchuan/create-batch-plan.mjs';
import {
    OVERALL_TARGET_KEYS, checkOverallFileTarget, expandOverallCompact, overallAgreementTarget, overallFlagsOf, planOverallTargets, readOverallBatchFile,
} from '../src/commands/qianchuan/create-batch-overall-plan.mjs';
import { planFile, scratch } from './qianchuan-create-batch-helpers.mjs';
import { PRODUCTS, U1, U2, U3, dayFromNow, overallFileTarget, overallOptsOf } from './qianchuan-create-batch-overall-helpers.mjs';

// The INPUT of `qianchuan plan-create-batch --scene overall` (create-batch-overall-plan.mjs): the plan file with N targets, the compact form (ONE plan per product, each plan ONE pair: that product with
// the one --aweme), and the rules that hold across the targets. A target is what a target of plan-create-overall-product's own --agreement is, and is checked by THAT command's requestOf. Every problem
// is a usage error (exit 2) that comes before a transport exists. Every id, name and number here is made up.

const usage = (fn, pattern) => assert.throws(fn, (err) => err.exitCode === 2 && pattern.test(err.message), `a usage error matching ${pattern}`);
const pairOf = (n, uid = U1) => `${PRODUCTS[n - 1]}:${uid}`;

// ---- the compact form ---------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('--products-each with --aweme and --name-template expands to ONE target per product, each with ONE pair (that product with that 抖音号): in the order given, the name from {n} and {productId}, the common values on every target', () => {
    const { targets, counts } = planOverallTargets(overallOptsOf({ 'name-template': '乘方{n}-{productId}' }));
    assert.deepEqual(counts, { agreement: 0, productsEach: 3 });
    assert.deepEqual(targets.map((t) => t.req.name), PRODUCTS.slice(0, 3).map((id, i) => `乘方${i + 1}-${id}`));
    assert.deepEqual(targets.map((t) => t.req.pairs), PRODUCTS.slice(0, 3).map((id) => [{ productId: id, awemeUid: U1 }]));
    assert.deepEqual(targets.map((t) => t.req.productIds), PRODUCTS.slice(0, 3).map((id) => [id]));
    assert.deepEqual(targets.map((t) => [t.n, t.source, t.index]), [[1, 'products-each', 1], [2, 'products-each', 2], [3, 'products-each', 3]]);
    for (const t of targets) {
        assert.equal(t.req.bid, 'custom');
        assert.equal(t.req.budget.yuan, '300');
        assert.equal(t.req.roi, 2.5);
        assert.equal(t.req.qcpx, 'off');
        assert.equal(t.req.aigc, 'off');
        assert.equal(t.req.schedule.scheduleType, 2);
        assert.equal(t.note, null);
        assert.equal(t.scene, 'overall');
        assert.equal(t.startsAtOnce, false);
    }
});

test('what a block shows of an overall target: its pairs, its products and its bid type — the 抖音号 only inside the pairs', () => {
    const { targets } = planOverallTargets(overallOptsOf());
    assert.deepEqual(targets[1].subject, { pairs: [{ productId: PRODUCTS[1], awemeUid: U1 }], products: [PRODUCTS[1]], bid: 'custom' });
    assert.equal(Object.hasOwn(targets[1].subject, 'aweme'), false);
    // the subject is a copy: changing it changes nothing of the request
    targets[1].subject.pairs.push('x');
    targets[1].subject.products.push('y');
    assert.equal(targets[1].req.pairs.length, 1);
    assert.equal(targets[1].req.productIds.length, 1);
});

test('the compact form of the other flags: --aigc auto|on|off|omit (the 乘方 command\'s four), --bid custom (the only one), --start and --end both or neither — the same rules as plan-create-overall-product', () => {
    for (const aigc of ['auto', 'on', 'off', 'omit']) assert.equal(planOverallTargets(overallOptsOf({ aigc })).targets[0].req.aigc, aigc, aigc);
    assert.equal(planOverallTargets(overallOptsOf({ aigc: undefined })).targets[0].req.aigc, 'auto', 'the default is the single command\'s: auto');
    assert.equal(planOverallTargets(overallOptsOf({ bid: 'custom' })).targets[0].req.bid, 'custom');
    const long = planOverallTargets(overallOptsOf({ start: undefined, end: undefined }), { nowMs: Date.UTC(2026, 9, 9, 4, 0, 0) });
    assert.equal(long.targets[0].req.schedule.scheduleType, 1, 'neither: a long-running plan');
    assert.deepEqual(long.targets.map((t) => t.startsAtOnce), [true, true, true]);
    usage(() => planOverallTargets(overallOptsOf({ end: undefined })), /target 1 .*give both a start and an end, or neither/);
    usage(() => planOverallTargets(overallOptsOf({ start: undefined })), /target 1 .*give both a start and an end, or neither/);
});

test('the compact form needs --aweme (every target is that product with that 抖音号), --name-template, a valid id list — and each says so in words about the batch, not about flags the batch does not have', () => {
    usage(() => planOverallTargets(overallOptsOf({ aweme: undefined })), /^\[USAGE\] --aweme is required with --products-each: every target is one product with that 抖音号/);
    usage(() => planOverallTargets(overallOptsOf({ 'name-template': undefined })), /--name-template is required with --products-each/);
    usage(() => planOverallTargets(overallOptsOf({ 'products-each': `${PRODUCTS[0]},abc` })), /--products-each: "abc" is not an id/);
    usage(() => planOverallTargets(overallOptsOf({ 'products-each': `${PRODUCTS[0]},${PRODUCTS[0]}` })), /--products-each names the same id twice/);
    usage(() => planOverallTargets(overallOptsOf({ 'products-each': '' })), /--products-each needs at least one id/);
    usage(() => planOverallTargets(overallOptsOf({ 'name-template': '固定' })), /neither \{productId\} nor \{n\}: every target would get the same name/);
    usage(() => planOverallTargets(overallOptsOf({ 'name-template': 'DY{id}' })), /a brace that is not one of the two placeholders/);
    assert.equal(templateProblem('DY乘方{n}'), null, 'the template rules are the batch\'s own: one function for both scenes');
    // a comma list in --aweme is the single command\'s refusal (one 抖音号), said for the target
    usage(() => planOverallTargets(overallOptsOf({ aweme: `${U1},${U2}` })), /target 1 .*--aweme names 2 ids; this write takes at most 1 at a time/);
    usage(() => planOverallTargets(overallOptsOf({ aweme: 'abc' })), /target 1 .*--aweme: "abc" is not an id/);
});

test('the compact flags without --products-each would be ignored, which is a usage error naming them; so is no target at all — the same words as the 全域 batch', () => {
    const file = planFile({ targets: [overallFileTarget(1)] });
    usage(() => planOverallTargets({ agreement: file, aweme: U1 }), /--aweme describes the targets --products-each expands to; without --products-each it would be ignored/);
    usage(() => planOverallTargets({ agreement: file, budget: '300', qcpx: 'off', 'name-template': 'x{n}' }), /--name-template, --budget, --qcpx describe the targets/);
    usage(() => planOverallTargets({}), /no targets: give --agreement/);
    for (const flag of COMPACT_FLAGS) usage(() => planOverallTargets({ agreement: file, [flag]: 'x' }), new RegExp(`--${flag} describes`));
});

// ---- every target is held to the single command's own rules ----------------------------------------------------------------------------------------------------------------------------

test('every target is held to plan-create-overall-product\'s own requestOf: the same problems, the same words, and the target they belong to', () => {
    usage(() => planOverallTargets(overallOptsOf({ budget: '200' })), /target 1 \("DY乘方1"\): .*budget must be between 300/);
    usage(() => planOverallTargets(overallOptsOf({ roi: undefined })), /target 1 .*--roi is required \(净成交ROI目标; the 乘方 form has 控成本 only\)/);
    usage(() => planOverallTargets(overallOptsOf({ qcpx: undefined })), /target 1 .*missing: --qcpx/);
    usage(() => planOverallTargets(overallOptsOf({ qcpx: 'maybe' })), /target 1 .*--qcpx must be on or off/);
    usage(() => planOverallTargets(overallOptsOf({ aigc: 'sometimes' })), /target 1 .*--aigc must be auto, on, off or omit/);
    usage(() => planOverallTargets(overallOptsOf({ roi: '10001' })), /target 1 .*roi/i);
    const bad = planFile({ targets: [overallFileTarget(1), overallFileTarget(2, { budget: '5' })] });
    usage(() => planOverallTargets({ agreement: bad }), /target 2 \("DY乘方文件2"\): .*budget must be between 300/);
    // the validated request IS the single command's requestOf of the target's flags, for the compact form and for a file
    const { targets } = planOverallTargets({ ...overallOptsOf({ 'products-each': PRODUCTS.slice(5, 7).join(',') }), agreement: planFile({ targets: [overallFileTarget(1), overallFileTarget(2, { pairs: [pairOf(2), pairOf(3, U2)], budget: 350.5 })] }) });
    assert.equal(targets.length, 4);
    for (const t of targets) assert.deepEqual(t.req, requestOf(overallFlagsOf(t.raw)), `target ${t.n}`);
});

test('the rules of the OTHER scene are refused with the flag or the key named: --bid nobid is the 全域 batch\'s (there is no 放量 商品乘方 plan), a target with "products" is a 全域 target, and --pair is no option of the batch at all', () => {
    usage(() => planOverallTargets(overallOptsOf({ bid: 'nobid', roi: undefined })), /target 1 .*--bid must be custom \(控成本投放; got "nobid"\): there is no 放量 商品乘方 plan/);
    usage(() => planOverallTargets(overallOptsOf({ bid: 'nobid' })), /target 1 .*--bid must be custom/);
    const uniTarget = { name: 'DY全域', aweme: U1, products: [PRODUCTS[0]], bid: 'custom', budget: '300', roi: '2.5', qcpx: 'off' };
    usage(() => planOverallTargets({ agreement: planFile({ targets: [uniTarget] }) }), /the plan file target 1 has unknown key\(s\): products \(allowed: name, pairs, product, aweme, bid, budget, roi, start, end, qcpx, aigc, note\)/);
    // the other way round: a target of the 全域 batch's plan file with the 乘方 keys
    usage(() => planTargets({ agreement: planFile({ targets: [overallFileTarget(1)] }) }), /the plan file target 1 has unknown key\(s\): pairs \(allowed: name, aweme, products,/);
});

// ---- the plan file -----------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a plan file: { "targets": […] } or a JSON array, 1 to 20 targets, each exactly the 乘方 command\'s target — pairs, or product with aweme; the note rides along', () => {
    const file = planFile({ note: 'for the test', targets: [
        overallFileTarget(1, { note: 'first' }),
        overallFileTarget(2, { pairs: undefined, product: PRODUCTS[1], aweme: U1 }),
        overallFileTarget(3, { pairs: [pairOf(3), pairOf(3, U2), pairOf(4)] }),
    ] });
    const read = readOverallBatchFile(file);
    assert.equal(read.length, 3);
    assert.equal(read[0].note, 'first');
    const { targets, counts } = planOverallTargets({ agreement: file });
    assert.deepEqual(counts, { agreement: 3, productsEach: 0 });
    assert.deepEqual(targets.map((t) => [t.n, t.source, t.index, t.req.name, t.note]), [[1, 'agreement', 1, 'DY乘方文件1', 'first'], [2, 'agreement', 2, 'DY乘方文件2', null], [3, 'agreement', 3, 'DY乘方文件3', null]]);
    assert.deepEqual(targets[1].req.pairs, [{ productId: PRODUCTS[1], awemeUid: U1 }], 'product with aweme is the one-pair spelling');
    assert.deepEqual(targets[2].req.pairs, [{ productId: PRODUCTS[2], awemeUid: U1 }, { productId: PRODUCTS[2], awemeUid: U2 }, { productId: PRODUCTS[3], awemeUid: U1 }], 'a target may hold several pairs');
    assert.deepEqual(targets[2].req.productIds, [PRODUCTS[2], PRODUCTS[3]]);
    assert.deepEqual(targets[2].subject.pairs.length, 3);
    const array = planFile([overallFileTarget(1), overallFileTarget(2), overallFileTarget(3)], scratch(), 'array.json');
    assert.equal(planOverallTargets({ agreement: array }).targets.length, 3);
    assert.equal(planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1)] }) }).targets.length, 1, 'a batch of one is a batch');
    const full = planFile({ targets: PRODUCTS.slice(0, 20).map((_, i) => overallFileTarget(i + 1)) });
    assert.equal(planOverallTargets({ agreement: full }).targets.length, BATCH_CEILING, 'exactly the ceiling passes');
});

test('a plan file is read as strictly as the 乘方 command\'s: not JSON, a key twice, an unknown key, a wrong type, a missing file, a directory — each a usage error that says where and never what the file held', () => {
    const CANARY = 'CANARY-不该出现-8841';
    const dir = scratch();
    const cases = {
        'not JSON': [`{ "targets": [ ${CANARY} ] }`, /is not valid JSON/],
        'a key twice in a target': [`{"targets":[{"name":"${CANARY}","name":"b","aweme":"1"}]}`, /names the key "name" twice/],
        'a key twice at the top': [`{"targets":[],"targets":[{"name":"${CANARY}"}]}`, /names the key "targets" twice/],
        'unknown top-level key': [JSON.stringify({ targets: [overallFileTarget(1)], bogus: CANARY }), /unknown top-level key\(s\): bogus/],
        'unknown target key': [JSON.stringify({ targets: [{ ...overallFileTarget(1), pair: CANARY }] }), /the plan file target 1 has unknown key\(s\): pair \(allowed:/],
        'the 全域 key products': [JSON.stringify({ targets: [{ ...overallFileTarget(1), products: [PRODUCTS[0]] }] }), /the plan file target 1 has unknown key\(s\): products \(allowed:/],
        'no targets': [JSON.stringify({ targets: [] }), /lists no targets/],
        'targets is not a list': [JSON.stringify({ targets: { a: CANARY } }), /lists no targets/],
        'a target that is not an object': [JSON.stringify({ targets: [overallFileTarget(1), CANARY] }), /the plan file target 2 is not an object/],
        'a target that is a list': [JSON.stringify({ targets: [[CANARY]] }), /the plan file target 1 is not an object/],
        'a name that is a number': [JSON.stringify({ targets: [overallFileTarget(1, { name: 12345 })] }), /target 1: "name" must be text/],
        'an aweme that is a number': [JSON.stringify({ targets: [overallFileTarget(1, { pairs: undefined, product: PRODUCTS[0], aweme: 9200000000000011 })] }), /target 1: "aweme" must be text/],
        'a product that is a number': [JSON.stringify({ targets: [overallFileTarget(1, { pairs: undefined, product: 1000000000000000011, aweme: U1 })] }), /target 1: "product" must be text/],
        'pairs that is a pair as text': [JSON.stringify({ targets: [overallFileTarget(1, { pairs: pairOf(1) })] }), /target 1: "pairs" must be a list of ids as text/],
        'a pair that is a number': [JSON.stringify({ targets: [overallFileTarget(1, { pairs: [1000000000000000011] })] }), /target 1: "pairs" must be a list of ids as text/],
        'a pair that is a list': [JSON.stringify({ targets: [overallFileTarget(1, { pairs: [[PRODUCTS[0], U1]] })] }), /target 1: "pairs" must be a list of ids as text/],
        'a budget that is a boolean': [JSON.stringify({ targets: [overallFileTarget(1, { budget: true })] }), /target 1: "budget" must be a number or text/],
        'a roi that is a list': [JSON.stringify({ targets: [overallFileTarget(1, { roi: [2.5] })] }), /target 1: "roi" must be a number or text/],
        'a note that is a number': [JSON.stringify({ targets: [overallFileTarget(1, { note: 5 })] }), /target 1: "note" must be text/],
    };
    for (const [why, [text, pattern]] of Object.entries(cases)) {
        const file = planFile(text, dir, 'case.json');
        assert.throws(() => planOverallTargets({ agreement: file }), (err) => err.exitCode === 2 && pattern.test(err.message) && !err.message.includes(CANARY) && !(err.hint ?? '').includes(CANARY), why);
    }
    usage(() => planOverallTargets({ agreement: path.join(dir, 'missing.json') }), /cannot read --agreement .* \(ENOENT\)/);
    usage(() => planOverallTargets({ agreement: dir }), /not a regular file of at most 1 MB/);
    const big = path.join(dir, 'big.json');
    fs.writeFileSync(big, ' '.repeat(1_000_001));
    usage(() => planOverallTargets({ agreement: big }), /not a regular file of at most 1 MB/);
});

test('the file check accepts and refuses EXACTLY what plan-create-overall-product\'s own --agreement reader does, for a battery of one-target files: the same keys, the same types — and the request that comes out is the same', () => {
    assert.deepEqual([...OVERALL_TARGET_KEYS], ['name', 'pairs', 'product', 'aweme', 'bid', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc', 'note']);
    const dir = scratch();
    const base = overallFileTarget(1);
    const battery = [
        base, { ...base, note: 'n' }, { ...base, budget: 300.5, roi: 3 }, { ...base, pairs: undefined, product: PRODUCTS[0], aweme: U1 }, { ...base, pairs: [pairOf(1), pairOf(2)] }, { ...base, pairs: [] },
        { ...base, aigc: 'omit' }, { ...base, bid: 'custom' }, { ...base, bid: 'nobid' }, { ...base, start: undefined, end: undefined }, { ...base, qcpx: 'on' },
        { ...base, products: [PRODUCTS[0]] }, { ...base, extra: 1 }, { ...base, name: 5 }, { ...base, aweme: 5 }, { ...base, product: 5 }, { ...base, pairs: 'x' }, { ...base, pairs: [5] }, { ...base, pairs: [['a']] },
        { ...base, budget: true }, { ...base, budget: null }, { ...base, roi: {} }, { ...base, note: [] }, { ...base, bid: 5 }, { ...base, start: 20260101 }, { ...base, qcpx: true }, { ...base, aigc: false },
        { ...base, pairs: [pairOf(1)], product: PRODUCTS[0] }, { ...base, pairs: undefined }, { ...base, name: '' }, { ...base, name: undefined },
    ];
    let accepted = 0;
    battery.forEach((target, i) => {
        const file = planFile({ targets: [target] }, dir, `case-${i}.json`);
        let alone;
        let aloneError = null;
        try { alone = readPlanAgreement(file); } catch (err) { aloneError = err; }
        let inBatch;
        let batchError = null;
        try { inBatch = readOverallBatchFile(file); } catch (err) { batchError = err; }
        assert.equal(batchError === null, aloneError === null, `file ${i} (${JSON.stringify(target).slice(0, 80)}): the reader of the batch ${batchError === null ? 'accepts' : `refuses (${batchError.message})`}, the single command's ${aloneError === null ? 'accepts' : `refuses (${aloneError.message})`}`);
        if (aloneError === null) {
            accepted += 1;
            assert.deepEqual(inBatch, [alone], `file ${i}: the same target as written`);
        } else {
            assert.equal(batchError.exitCode, 2);
            assert.equal(aloneError.exitCode, 2);
        }
        // and the request of the target: the single command's requestOf on the file against the batch's on the target's flags (a request neither can make is refused by both)
        let single = null;
        let singleError = null;
        try { single = requestOf({ agreement: file }); } catch (err) { singleError = err; }
        let viaBatch = null;
        let viaBatchError = null;
        try { viaBatch = planOverallTargets({ agreement: file }).targets[0].req; } catch (err) { viaBatchError = err; }
        assert.equal(viaBatchError === null, singleError === null, `file ${i}: requestOf`);
        if (single !== null) assert.deepEqual({ ...viaBatch, note: null }, { ...single, note: null }, `file ${i}: the same request`);
        else assert.equal(viaBatchError.exitCode, 2);
    });
    assert.ok(accepted >= 8 && accepted < battery.length - 8, `${accepted} of ${battery.length} files were accepted: the battery has both kinds`);
    // the per-target check is the one function the file reader calls
    assert.equal(typeof checkOverallFileTarget, 'function');
    assert.equal(checkOverallFileTarget(base, 1), base);
    assert.throws(() => checkOverallFileTarget({ ...base, products: [] }, 3), /the plan file target 3 has unknown key\(s\): products/);
});

test('more than 20 targets — in the plan file, in the compact form, or in the two together — is a usage error that names the count and the reason, before any target is checked', () => {
    const many = (n) => Array.from({ length: n }, (_, i) => overallFileTarget(1, { name: `DY多${i}`, pairs: [`${String(1000000000000000500n + BigInt(i))}:${U1}`] }));
    usage(() => readOverallBatchFile(planFile({ targets: many(21) })), /the batch has 21 targets; at most 20 per run \(a judgment, not a platform limit/);
    usage(() => planOverallTargets(overallOptsOf({ 'products-each': PRODUCTS.slice(0, 21).join(',') })), /the batch has 21 targets; at most 20 per run/);
    usage(() => planOverallTargets({ ...overallOptsOf({ 'products-each': PRODUCTS.slice(12, 21).join(',') }), agreement: planFile({ targets: PRODUCTS.slice(0, 12).map((_, i) => overallFileTarget(i + 1)) }) }), /the batch has 21 targets/);
    usage(() => planOverallTargets(overallOptsOf({ 'products-each': PRODUCTS.slice(0, 21).join(','), budget: '1' })), /the batch has 21 targets/);
    const mixed = planOverallTargets({ ...overallOptsOf({ 'products-each': PRODUCTS.slice(12, 20).join(',') }), agreement: planFile({ targets: PRODUCTS.slice(0, 12).map((_, i) => overallFileTarget(i + 1)) }) });
    assert.equal(mixed.targets.length, 20);
});

test('the two forms together: the plan file\'s targets first, in file order, then the expanded ones; {n} counts in --products-each only; the batch numbers 1 … N', () => {
    const file = planFile({ targets: [overallFileTarget(1), overallFileTarget(2)] });
    const { targets, counts } = planOverallTargets({ ...overallOptsOf({ 'products-each': PRODUCTS.slice(2, 5).join(',') }), agreement: file });
    assert.deepEqual(counts, { agreement: 2, productsEach: 3 });
    assert.deepEqual(targets.map((t) => [t.n, t.source, t.index, t.req.name]), [
        [1, 'agreement', 1, 'DY乘方文件1'], [2, 'agreement', 2, 'DY乘方文件2'], [3, 'products-each', 1, 'DY乘方1'], [4, 'products-each', 2, 'DY乘方2'], [5, 'products-each', 3, 'DY乘方3'],
    ]);
});

// ---- what only a batch can get wrong -------------------------------------------------------------------------------------------------------------------------------------------------------

test('two targets with the same plan name are a usage error naming both (the name is compared as the single command trims it), within a plan file and across the two forms — the 全域 batch\'s words', () => {
    usage(() => planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1, { name: '同名' }), overallFileTarget(2, { name: '同名' })] }) }), /targets 1 and 2 have the same plan name \("同名"\): the names of a batch must be distinct/);
    usage(() => planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1, { name: '同名' }), overallFileTarget(2, { name: '  同名  ' })] }) }), /targets 1 and 2 have the same plan name/);
    usage(() => planOverallTargets({ ...overallOptsOf({ 'name-template': 'DY乘方文件{n}', 'products-each': PRODUCTS.slice(5, 7).join(',') }), agreement: planFile({ targets: [overallFileTarget(1)] }) }), /targets 1 and 2 have the same plan name \("DY乘方文件1"\)/);
    usage(() => planOverallTargets(overallOptsOf({ 'name-template': '同一个名字' })), /neither \{productId\} nor \{n\}/);
    assert.equal(planOverallTargets(overallOptsOf({ 'name-template': 'P{productId}' })).targets.length, 3);
    assert.equal(planOverallTargets(overallOptsOf({ 'name-template': 'P{n}' })).targets.length, 3);
});

test('the same PAIR (product with 抖音号) in two targets is a usage error naming both targets and the pair — before anything is read; the same product under another 抖音号, or another product under the same 抖音号, is not this check\'s to refuse', () => {
    usage(() => planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1, { pairs: [pairOf(1), pairOf(2)] }), overallFileTarget(2, { pairs: [pairOf(2)] })] }) }),
        new RegExp(`pair ${PRODUCTS[1]}:${U1} is in target 1 and in target 2: a pair \\(a product with a 抖音号\\) may appear in one target only`));
    usage(() => planOverallTargets({ ...overallOptsOf({ 'products-each': PRODUCTS[0] }), agreement: planFile({ targets: [overallFileTarget(1, { pairs: undefined, product: PRODUCTS[0], aweme: U1 })] }) }),
        new RegExp(`pair ${PRODUCTS[0]}:${U1} is in target 1 and in target 2`));
    // the error says why, and what the single command would have said (after the first plan exists)
    assert.throws(() => planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1), overallFileTarget(2, { pairs: [pairOf(1)] })] }) }), (err) => err.exitCode === 2
        && /Nothing was made, read or sent/.test(err.hint) && /picker check of plan-create-overall-product/.test(err.hint) && /second create/.test(err.hint));
    // the same product under two 抖音号 in two targets, and the same 抖音号 on two products: both pass (the single command's picker check says, per target, at its time)
    const sameProduct = planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1, { pairs: [pairOf(1, U1)] }), overallFileTarget(2, { pairs: [pairOf(1, U2)] })] }) });
    assert.deepEqual(sameProduct.targets.map((t) => t.req.productIds), [[PRODUCTS[0]], [PRODUCTS[0]]]);
    const sameAweme = planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1, { pairs: [pairOf(1, U3)] }), overallFileTarget(2, { pairs: [pairOf(2, U3)] })] }) });
    assert.equal(sameAweme.targets.length, 2);
    // inside ONE target the same pair twice is the single command's own refusal
    usage(() => planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1, { pairs: [pairOf(1), pairOf(1)] })] }) }), /target 1 .*--pair names the same pair twice/);
    // a product in two targets is NOT refused by the batch (the 全域 batch's rule is not this scene's)
    const sameProductTwoTargets = planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1, { pairs: [pairOf(1), pairOf(2)] }), overallFileTarget(2, { pairs: [pairOf(2, U2)] })] }) });
    assert.equal(sameProductTwoTargets.targets.length, 2);
});

test('the limits of one target are the 乘方 command\'s own: 30 products with 30 抖音号 each at most, said for the target', () => {
    const ids = (n) => Array.from({ length: n }, (_, i) => String(1000000000000001000n + BigInt(i)));
    assert.equal(planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1, { pairs: ids(30).map((id) => `${id}:${U1}`) })] }) }).targets[0].req.productIds.length, 30);
    usage(() => planOverallTargets({ agreement: planFile({ targets: [overallFileTarget(1, { pairs: ids(31).map((id) => `${id}:${U1}`) })] }) }), /target 1 .*at most 30 products/);
});

// ---- the targets as a plan file again, and when a plan delivers -----------------------------------------------------------------------------------------------------------------------

test('a target written again as a plan file (overallAgreementTarget) is read back as the same request: this is how a stopped batch hands over the targets it did not attempt', () => {
    const file = planFile({ targets: [
        overallFileTarget(1, { note: 'n1', aigc: 'auto' }),
        overallFileTarget(2, { budget: 300.5, roi: 2.5, pairs: [pairOf(2), pairOf(3, U2)] }),
        overallFileTarget(3, { pairs: undefined, product: PRODUCTS[2], aweme: U1, aigc: 'omit' }),
    ] });
    const first = planOverallTargets({ ...overallOptsOf({ 'products-each': PRODUCTS.slice(5, 7).join(',') }), agreement: file });
    const again = planOverallTargets({ agreement: planFile({ targets: first.targets.map(overallAgreementTarget) }) });
    assert.equal(again.targets.length, 5);
    for (const [a, b] of first.targets.map((t, i) => [t, again.targets[i]])) {
        assert.deepEqual(b.req, a.req, `target ${a.n}`);
        assert.equal(b.note, a.note);
    }
    const written = overallAgreementTarget(first.targets[0]);
    assert.deepEqual(Object.keys(written).sort(), ['aigc', 'bid', 'budget', 'end', 'name', 'note', 'pairs', 'qcpx', 'roi', 'start']);
    assert.deepEqual(Object.keys(overallAgreementTarget(first.targets[3])).sort(), ['aigc', 'aweme', 'budget', 'end', 'name', 'product', 'qcpx', 'roi', 'start'], 'a compact target carries the flags it was given and nothing else, as the one-pair spelling');
    assert.equal(Object.hasOwn(overallAgreementTarget(first.targets[3]), 'note'), false, 'a target without a note has none');
    assert.equal(overallAgreementTarget(first.targets[3]).product, PRODUCTS[5]);
    assert.equal(overallAgreementTarget(first.targets[3]).aweme, U1);
    // a copy: changing what was written changes nothing of the target
    const copy = overallAgreementTarget(first.targets[1]);
    copy.pairs.push('x');
    assert.equal(first.targets[1].raw.pairs.length, 2);
});

test('the flags of a target for the single command (overallFlagsOf): its fields as the 乘方 command\'s flags, the pairs as the repeatable --pair; nothing that was not given', () => {
    assert.deepEqual(overallFlagsOf({ name: 'a', pairs: ['1:2', '3:4'], bid: 'custom', budget: '300', roi: 2.5, start: '2030-01-01', end: '2030-01-02', qcpx: 'off', aigc: 'off', note: 'n' }),
        { name: 'a', pair: ['1:2', '3:4'], bid: 'custom', budget: '300', roi: 2.5, start: '2030-01-01', end: '2030-01-02', qcpx: 'off', aigc: 'off' });
    assert.deepEqual(overallFlagsOf({ name: 'a', product: '1', aweme: '2', budget: '300' }), { name: 'a', product: '1', aweme: '2', budget: '300' });
    assert.deepEqual(expandOverallCompact({ 'products-each': '11,22', 'name-template': 'x{n}', aweme: '5', budget: '300', roi: '2', qcpx: 'off' }), [
        { name: 'x1', product: '11', aweme: '5', bid: undefined, budget: '300', roi: '2', start: undefined, end: undefined, qcpx: 'off', aigc: undefined },
        { name: 'x2', product: '22', aweme: '5', bid: undefined, budget: '300', roi: '2', start: undefined, end: undefined, qcpx: 'off', aigc: undefined },
    ]);
});

test('a plan delivers from the moment it exists when it has no start, or a start that is not in the future — the same rule as the 全域 batch\'s', () => {
    const now = Date.UTC(2026, 9, 9, 4, 0, 0);
    const at = (text) => planOverallTargets(overallOptsOf({ start: text, end: '2030-01-01' }), { nowMs: now }).targets[0].startsAtOnce;
    assert.equal(planOverallTargets(overallOptsOf({ start: undefined, end: undefined }), { nowMs: now }).targets[0].startsAtOnce, true, 'no start: from now');
    assert.equal(at('2026-10-09'), true, 'today at 00:00 Beijing is already past');
    assert.equal(at('2026-10-10'), false, 'tomorrow');
    assert.equal(at('2026-10-09 13:00'), false);
    assert.equal(at('2026-10-09 12:00'), true);
});

test('the 全域 batch\'s planner and reader are what they were: planTargets still refuses the 乘方 keys, readBatchFile still reads a 全域 file (the overall reader is the same reader with another per-target check)', () => {
    const uniFile = planFile({ targets: [{ name: 'DY全域', aweme: U1, products: [PRODUCTS[0]], bid: 'custom', budget: '300', roi: '2.5', qcpx: 'off', start: dayFromNow(10), end: dayFromNow(11) }] });
    assert.equal(readBatchFile(uniFile).length, 1);
    assert.equal(planTargets({ agreement: uniFile }).targets[0].req.products[0], PRODUCTS[0]);
    usage(() => readOverallBatchFile(uniFile), /the plan file target 1 has unknown key\(s\): products/);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { requestOf } from '../src/commands/qianchuan/plan-create-uni-product.mjs';
import * as cmd from '../src/commands/qianchuan/plan-create-batch.mjs';
import {
    BATCH_CEILING, CEILING_WHY, COMPACT_FLAGS, agreementTarget, expandCompact, flagsOf, nameFromTemplate, planTargets, readBatchFile, startsAtOnce, templateProblem,
} from '../src/commands/qianchuan/create-batch-plan.mjs';
import {
    AWEME, PRODUCTS, compactFlags, dayFromNow, fileTarget, freshBatch, makeGoBatch, planFile, scratch,
} from './qianchuan-create-batch-helpers.mjs';

// The INPUT of `qianchuan plan-create-batch` (create-batch-plan.mjs): the plan file with N targets, the compact form, and the rules that hold across the targets. Every problem is a usage error
// (exit 2) that comes before a transport exists: nothing is opened, nothing is asked, nothing is sent. Every id, name and number here is made up.

const go = makeGoBatch(cmd);

/** The options a dispatcher would hand over for these flags (only what planTargets reads). */
const optsOf = (over = {}) => ({
    'products-each': PRODUCTS.slice(0, 3).join(','), 'name-template': 'DY批量{n}', aweme: AWEME, budget: '300', roi: '2.5', qcpx: 'off', start: dayFromNow(10), end: dayFromNow(11), ...over,
});
const usage = (fn, pattern) => assert.throws(fn, (err) => err.exitCode === 2 && pattern.test(err.message), `a usage error matching ${pattern}`);
const without = (obj, ...keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));

test('the ceiling is 20, and it says why it is a ceiling (a judgment, not a platform limit)', () => {
    assert.equal(BATCH_CEILING, 20);
    assert.match(CEILING_WHY, /a judgment, not a platform limit/);
    assert.match(CEILING_WHY, /delete cannot be undone/);
    assert.match(CEILING_WHY, /run more batches/);
    assert.match(cmd.help, /at most 20 per run/);
    assert.ok(cmd.help.includes(CEILING_WHY), 'the help carries the reason');
});

// ---- the compact form --------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('--products-each with --name-template expands to ONE target per product, in the order given: the name from {n} and {productId}, the product alone, the common values on every target', () => {
    const { targets, counts } = planTargets(optsOf({ 'name-template': '批量{n}-{productId}' }));
    assert.deepEqual(counts, { agreement: 0, productsEach: 3 });
    assert.deepEqual(targets.map((t) => t.req.name), PRODUCTS.slice(0, 3).map((id, i) => `批量${i + 1}-${id}`));
    assert.deepEqual(targets.map((t) => t.req.products), PRODUCTS.slice(0, 3).map((id) => [id]));
    assert.deepEqual(targets.map((t) => [t.n, t.source, t.index]), [[1, 'products-each', 1], [2, 'products-each', 2], [3, 'products-each', 3]]);
    for (const t of targets) {
        assert.equal(t.req.aweme, AWEME);
        assert.equal(t.req.bid, 'custom');
        assert.equal(t.req.budget.yuan, '300');
        assert.equal(t.req.roi, 2.5);
        assert.equal(t.req.qcpx, 'off');
        assert.equal(t.req.schedule.scheduleType, 2);
        assert.equal(t.note, null);
    }
});

test('a name template needs {n} or {productId}, and no other brace; a placeholder may repeat; {n} counts from 1 in --products-each', () => {
    assert.equal(templateProblem('DY批量{n}'), null);
    assert.equal(templateProblem('{productId}'), null);
    assert.equal(templateProblem('{n}-{n}-{productId}'), null);
    assert.match(templateProblem(undefined), /--name-template is required with --products-each/);
    assert.match(templateProblem('   '), /--name-template is required/);
    assert.match(templateProblem('固定名字'), /neither \{productId\} nor \{n\}: every target would get the same name/);
    assert.match(templateProblem('DY{id}'), /a brace that is not one of the two placeholders/);
    assert.match(templateProblem('DY{n'), /a brace that is not one of the two placeholders/);
    assert.match(templateProblem('DY}{n}'), /a brace that is not one of the two placeholders/);
    assert.match(templateProblem('DY{N}'), /a brace that is not one of the two placeholders/, 'the placeholder is case-sensitive');
    assert.equal(nameFromTemplate('a{n}-{n}-{productId}', { productId: '77', n: 3 }), 'a3-3-77');
    assert.deepEqual(expandCompact({ 'products-each': '11,22', 'name-template': 'x{n}' }).map((t) => t.name), ['x1', 'x2']);
});

test('the compact form without --name-template, with an id that is not an id, or with the same id twice is a usage error', () => {
    usage(() => planTargets(optsOf({ 'name-template': undefined })), /--name-template is required/);
    usage(() => planTargets(optsOf({ 'products-each': `${PRODUCTS[0]},abc` })), /--products-each: "abc" is not an id/);
    usage(() => planTargets(optsOf({ 'products-each': `${PRODUCTS[0]},${PRODUCTS[0]}` })), /--products-each names the same id twice/);
    usage(() => planTargets(optsOf({ 'products-each': '' })), /--products-each needs at least one id/);
});

test('the compact flags without --products-each would be ignored, which is a usage error naming them; so is no target at all', () => {
    usage(() => planTargets({ agreement: planFile({ targets: [fileTarget(1)] }), aweme: AWEME }), /--aweme describes the targets --products-each expands to; without --products-each it would be ignored/);
    usage(() => planTargets({ agreement: planFile({ targets: [fileTarget(1)] }), budget: '300', qcpx: 'off', 'name-template': 'x{n}' }), /--name-template, --budget, --qcpx describe the targets/);
    usage(() => planTargets({}), /no targets: give --agreement/);
    for (const flag of COMPACT_FLAGS) {
        usage(() => planTargets({ agreement: planFile({ targets: [fileTarget(1)] }), [flag]: 'x' }), new RegExp(`--${flag} describes`));
    }
});

test('every target is held to the single command\'s own rules (requestOf): the same problems, the same words, and the target they belong to', () => {
    usage(() => planTargets(optsOf({ budget: '200' })), /target 1 \("DY批量1"\): .*budget must be between 300/);
    usage(() => planTargets(optsOf({ roi: undefined })), /target 1 .*--roi is required for 控成本投放/);
    usage(() => planTargets(optsOf({ qcpx: undefined })), /target 1 .*missing: --qcpx/);
    usage(() => planTargets(optsOf({ aweme: undefined })), /target 1 .*missing: --aweme/);
    usage(() => planTargets(optsOf({ bid: 'nobid' })), /target 1 .*--roi is not accepted for 放量投放/);
    usage(() => planTargets(optsOf({ bid: 'turbo' })), /target 1 .*--bid must be custom/);
    usage(() => planTargets(optsOf({ start: '2026-10-20', end: undefined })), /target 1 .*give both a start and an end, or neither/);
    usage(() => planTargets(optsOf({ qcpx: 'maybe' })), /target 1 .*--qcpx must be on or off/);
    usage(() => planTargets(optsOf({ aigc: 'on' })), /target 1 .*--aigc must be auto or off/);
    const bad = planFile({ targets: [fileTarget(1), fileTarget(2, { budget: '5' })] });
    usage(() => planTargets({ agreement: bad }), /target 2 \("DY文件2"\): .*budget must be between 300/);
    // the same inputs the single command takes: what it accepts, the batch accepts
    const good = planTargets(optsOf({ bid: 'nobid', roi: undefined, budget: '30' }));
    assert.equal(good.targets.length, 3);
    assert.equal(good.targets[0].req.roi, null);
    for (const t of good.targets) assert.deepEqual(t.req, requestOf(flagsOf(t.raw)), 'the validated request IS the single command\'s requestOf of the target\'s flags');
});

// ---- the plan file -----------------------------------------------------------------------------------------------------------------------------------------------------------------------

test('a plan file: { "targets": […] } or a JSON array, 1 to 20 targets, each exactly the single command\'s target; the note rides along', () => {
    const file = planFile({ note: 'for the test', targets: [fileTarget(1, { note: 'first' }), fileTarget(2)] });
    const read = readBatchFile(file);
    assert.equal(read.length, 2);
    assert.equal(read[0].note, 'first');
    const array = planFile([fileTarget(1), fileTarget(2), fileTarget(3)], scratch(), 'array.json');
    assert.equal(readBatchFile(array).length, 3);
    const { targets, counts } = planTargets({ agreement: file });
    assert.deepEqual(counts, { agreement: 2, productsEach: 0 });
    assert.deepEqual(targets.map((t) => [t.n, t.source, t.index, t.req.name, t.note]), [[1, 'agreement', 1, 'DY文件1', 'first'], [2, 'agreement', 2, 'DY文件2', null]]);
    assert.equal(planTargets({ agreement: planFile({ targets: [fileTarget(1)] }) }).targets.length, 1, 'a batch of one is a batch');
    const full = planFile({ targets: PRODUCTS.slice(0, 20).map((_, i) => fileTarget(i + 1)) });
    assert.equal(planTargets({ agreement: full }).targets.length, 20, 'exactly the ceiling passes');
});

test('a plan file is read as strictly as the single command\'s: not JSON, a key twice, an unknown key, a wrong type, a missing file, a directory — each a usage error that says where and never what the file held', () => {
    const CANARY = 'CANARY-不该出现-8841';
    const dir = scratch();
    const cases = {
        'not JSON': [`{ "targets": [ ${CANARY} ] }`, /is not valid JSON/],
        'a key twice in a target': [`{"targets":[{"name":"${CANARY}","name":"b","aweme":"1"}]}`, /names the key "name" twice/],
        'a key twice at the top': [`{"targets":[],"targets":[{"name":"${CANARY}"}]}`, /names the key "targets" twice/],
        'unknown top-level key': [JSON.stringify({ targets: [fileTarget(1)], bogus: CANARY }), /unknown top-level key\(s\): bogus/],
        'unknown target key': [JSON.stringify({ targets: [{ ...fileTarget(1), product: CANARY }] }), /the plan file target 1 has unknown key\(s\): product \(allowed:/],
        'no targets': [JSON.stringify({ targets: [] }), /lists no targets/],
        'targets is not a list': [JSON.stringify({ targets: { a: CANARY } }), /lists no targets/],
        'a target that is not an object': [JSON.stringify({ targets: [fileTarget(1), CANARY] }), /the plan file target 2 is not an object/],
        'a target that is a list': [JSON.stringify({ targets: [[CANARY]] }), /the plan file target 1 is not an object/],
        'a name that is a number': [JSON.stringify({ targets: [fileTarget(1, { name: 12345 })] }), /target 1: "name" must be text/],
        'a product that is a number': [JSON.stringify({ targets: [fileTarget(1, { products: [1000000000000000011] })] }), /target 1: "products" must be a list of ids as text/],
        'products that is text': [JSON.stringify({ targets: [fileTarget(1, { products: PRODUCTS[0] })] }), /target 1: "products" must be a list of ids as text/],
        'a budget that is a boolean': [JSON.stringify({ targets: [fileTarget(1, { budget: true })] }), /target 1: "budget" must be a number or text/],
        'a roi that is a list': [JSON.stringify({ targets: [fileTarget(1, { roi: [2.5] })] }), /target 1: "roi" must be a number or text/],
        'a note that is a number': [JSON.stringify({ targets: [fileTarget(1, { note: 5 })] }), /target 1: "note" must be text/],
    };
    for (const [why, [text, pattern]] of Object.entries(cases)) {
        const file = planFile(text, dir, 'case.json');
        assert.throws(() => planTargets({ agreement: file }), (err) => err.exitCode === 2 && pattern.test(err.message) && !err.message.includes(CANARY) && !(err.hint ?? '').includes(CANARY), why);
    }
    usage(() => planTargets({ agreement: path.join(dir, 'missing.json') }), /cannot read --agreement .* \(ENOENT\)/);
    usage(() => planTargets({ agreement: dir }), /not a regular file of at most 1 MB/);
    const big = path.join(dir, 'big.json');
    fs.writeFileSync(big, ' '.repeat(1_000_001));
    usage(() => planTargets({ agreement: big }), /not a regular file of at most 1 MB/);
});

test('more than 20 targets — in the plan file, in the compact form, or in the two together — is a usage error that names the count and the reason, before any target is checked', () => {
    const many = (n) => Array.from({ length: n }, (_, i) => fileTarget(1, { name: `DY多${i}`, products: [String(1000000000000000500n + BigInt(i))] }));
    usage(() => readBatchFile(planFile({ targets: many(21) })), /the batch has 21 targets; at most 20 per run \(a judgment, not a platform limit/);
    usage(() => planTargets(optsOf({ 'products-each': PRODUCTS.slice(0, 21).join(',') })), /the batch has 21 targets; at most 20 per run/);
    usage(() => planTargets({ ...optsOf({ 'products-each': PRODUCTS.slice(12, 21).join(',') }), agreement: planFile({ targets: PRODUCTS.slice(0, 12).map((_, i) => fileTarget(i + 1)) }) }), /the batch has 21 targets/);
    // checked before the targets are validated: 21 targets that are all wrong say "21 targets", not the first wrong field
    usage(() => planTargets(optsOf({ 'products-each': PRODUCTS.slice(0, 21).join(','), budget: '1' })), /the batch has 21 targets/);
    // 12 + 8 = 20 passes
    const mixed = planTargets({ ...optsOf({ 'products-each': PRODUCTS.slice(12, 20).join(',') }), agreement: planFile({ targets: PRODUCTS.slice(0, 12).map((_, i) => fileTarget(i + 1)) }) });
    assert.equal(mixed.targets.length, 20);
});

test('the two forms together: the plan file\'s targets first, in file order, then the expanded ones; {n} counts in --products-each only; the batch numbers 1 … N', () => {
    const file = planFile({ targets: [fileTarget(1), fileTarget(2)] });
    const { targets, counts } = planTargets({ ...optsOf({ 'products-each': PRODUCTS.slice(2, 5).join(',') }), agreement: file });
    assert.deepEqual(counts, { agreement: 2, productsEach: 3 });
    assert.deepEqual(targets.map((t) => [t.n, t.source, t.index, t.req.name]), [
        [1, 'agreement', 1, 'DY文件1'], [2, 'agreement', 2, 'DY文件2'], [3, 'products-each', 1, 'DY批量1'], [4, 'products-each', 2, 'DY批量2'], [5, 'products-each', 3, 'DY批量3'],
    ]);
});

// ---- what only a batch can get wrong -------------------------------------------------------------------------------------------------------------------------------------------------------

test('two targets with the same plan name are a usage error naming both (the name is compared as the single command trims it), within a plan file and across the two forms', () => {
    usage(() => planTargets({ agreement: planFile({ targets: [fileTarget(1, { name: '同名' }), fileTarget(2, { name: '同名' })] }) }), /targets 1 and 2 have the same plan name \("同名"\)/);
    usage(() => planTargets({ agreement: planFile({ targets: [fileTarget(1, { name: '同名' }), fileTarget(2, { name: '  同名  ' })] }) }), /targets 1 and 2 have the same plan name/);
    // the first expanded target is called what the first target of the plan file is called
    usage(() => planTargets({ ...optsOf({ 'name-template': 'DY文件{n}', 'products-each': PRODUCTS.slice(5, 7).join(',') }), agreement: planFile({ targets: [fileTarget(1)] }) }), /targets 1 and 2 have the same plan name \("DY文件1"\)/);
    // a template without a placeholder would name every target the same: refused as a template, before the names are compared
    usage(() => planTargets(optsOf({ 'name-template': '同一个名字' })), /neither \{productId\} nor \{n\}/);
    // names that differ only by the product in them are distinct
    assert.equal(planTargets(optsOf({ 'name-template': 'P{productId}' })).targets.length, 3);
    assert.equal(planTargets(optsOf({ 'name-template': 'P{n}' })).targets.length, 3);
});

test('a product in two targets is a usage error naming both targets and the product; one plan per product is what a batch is for', () => {
    usage(() => planTargets({ agreement: planFile({ targets: [fileTarget(1, { products: [PRODUCTS[0], PRODUCTS[1]] }), fileTarget(2, { products: [PRODUCTS[1]] })] }) }), new RegExp(`product ${PRODUCTS[1]} is in target 1 and in target 2`));
    usage(() => planTargets({ ...optsOf({ 'products-each': PRODUCTS[0] }), agreement: planFile({ targets: [fileTarget(1, { products: [PRODUCTS[0]] })] }) }), new RegExp(`product ${PRODUCTS[0]} is in target 1 and in target 2`));
    // a target may hold several products of its own (the single command's rule), as long as no other target has them
    const several = planTargets({ agreement: planFile({ targets: [fileTarget(1, { products: [PRODUCTS[0], PRODUCTS[1], PRODUCTS[2]] }), fileTarget(2, { products: [PRODUCTS[3]] })] }) });
    assert.deepEqual(several.targets[0].req.products, [PRODUCTS[0], PRODUCTS[1], PRODUCTS[2]]);
});

test('a target with a product of 30 or fewer ids is fine and one with 31 is the single command\'s own refusal', () => {
    const ids = (n) => Array.from({ length: n }, (_, i) => String(1000000000000001000n + BigInt(i)));
    assert.equal(planTargets({ agreement: planFile({ targets: [fileTarget(1, { products: ids(30) })] }) }).targets[0].req.products.length, 30);
    usage(() => planTargets({ agreement: planFile({ targets: [fileTarget(1, { products: ids(31) })] }) }), /target 1 .*at most 30/);
});

// ---- the targets as a plan file again, and when a plan delivers --------------------------------------------------------------------------------------------------------------------------

test('a target written again as a plan file (agreementTarget) is read back as the same request: this is how a stopped batch hands over the targets it did not attempt', () => {
    const file = planFile({ targets: [fileTarget(1, { note: 'n1', aigc: 'auto' }), fileTarget(2, { budget: 300.5, roi: 2.5 }), fileTarget(3, { bid: 'nobid', roi: undefined, budget: '30' })] });
    const first = planTargets({ ...optsOf({ 'products-each': PRODUCTS.slice(5, 7).join(',') }), agreement: file });
    const again = planTargets({ agreement: planFile({ targets: first.targets.map(agreementTarget) }) });
    assert.equal(again.targets.length, 5);
    for (const [a, b] of first.targets.map((t, i) => [t, again.targets[i]])) {
        assert.deepEqual(b.req, a.req, `target ${a.n}`);
        assert.equal(b.note, a.note);
    }
    const written = agreementTarget(first.targets[0]);
    assert.deepEqual(Object.keys(written).sort(), ['aigc', 'aweme', 'bid', 'budget', 'end', 'name', 'note', 'products', 'qcpx', 'roi', 'start']);
    assert.deepEqual(Object.keys(agreementTarget(first.targets[3])).sort(), ['aweme', 'budget', 'end', 'name', 'products', 'qcpx', 'roi', 'start'], 'a compact target carries the flags it was given and nothing else');
    assert.equal(Object.hasOwn(agreementTarget(first.targets[3]), 'note'), false, 'a target without a note has none');
    assert.deepEqual(agreementTarget(first.targets[3]).products, [PRODUCTS[5]]);
});

test('a plan delivers from the moment it exists when it has no start, or a start that is not in the future', () => {
    const now = Date.UTC(2026, 9, 9, 4, 0, 0);
    const at = (text) => planTargets(optsOf({ start: text, end: undefined === text ? undefined : '2030-01-01' }), { nowMs: now }).targets[0].startsAtOnce;
    assert.equal(planTargets(optsOf({ start: undefined, end: undefined }), { nowMs: now }).targets[0].startsAtOnce, true, 'no start: from now');
    assert.equal(at('2026-10-09'), true, 'today at 00:00 Beijing is already past');
    assert.equal(at('2026-10-08'), true, 'yesterday');
    assert.equal(at('2026-10-10'), false, 'tomorrow');
    assert.equal(at('2026-10-09 13:00'), false, 'later today (Beijing 13:00 is 05:00 UTC; now is 04:00 UTC)');
    assert.equal(at('2026-10-09 12:00'), true, 'Beijing 12:00 is 04:00 UTC: now');
    assert.equal(startsAtOnce({ scheduleType: 1, startDate: null, endDate: null }, now), true);
    assert.equal(startsAtOnce({ scheduleType: 2, startDate: now / 1000 + 1, endDate: now / 1000 + 100 }, now), false);
    assert.equal(startsAtOnce({ scheduleType: 2, startDate: now / 1000, endDate: now / 1000 + 100 }, now), true, 'a start AT this very second is not in the future');
});

// ---- through the dispatcher: a usage error comes before a transport exists ----------------------------------------------------------------------------------------------------------------

test('every problem of the input is exit 2 through the real dispatcher with no transport made and nothing asked: no tab opened, no session read', async () => {
    const bad = planFile('{ not json');
    const dup = planFile({ targets: [fileTarget(1, { name: '同名' }), fileTarget(2, { name: '同名' })] });
    const cases = {
        'no targets': [[], /no targets: give --agreement/],
        'a plan file that is not JSON': [['--agreement', bad], /is not valid JSON/],
        'duplicate names': [['--agreement', dup], /have the same plan name/],
        'compact flags alone': [['--aweme', AWEME, '--budget', '300'], /would be ignored/],
        'a bad target': [compactFlags({ '--budget': '1' }), /target 1 .*budget must be between 300/],
        'too many targets': [compactFlags({ '--products-each': PRODUCTS.slice(0, 21).join(',') }), /the batch has 21 targets; at most 20/],
        'a bad template': [compactFlags({ '--name-template': '固定' }), /neither \{productId\} nor \{n\}/],
        'a bad --wait-between': [[...compactFlags(), '--wait-between', 'soon'], /--wait-between is a number of seconds from 0 to 60/],
        'a --wait-between that is too long': [[...compactFlags(), '--wait-between', '61'], /--wait-between is a number of seconds from 0 to 60/],
        'a negative --wait-between': [[...compactFlags(), '--wait-between=-1'], /--wait-between is a number of seconds from 0 to 60/],
        'a bad --aavid': [[...compactFlags(), '--aavid', 'abc'], /--aavid must be digits/],
        'a bad --pause-after-create': [[...compactFlags(), '--pause-after-create=maybe'], /--pause-after-create takes no value or true\/false/],
        'the single command\'s --product': [[...compactFlags(), '--product', PRODUCTS[0]], /unknown option --product/],
        'the single command\'s --name': [[...compactFlags(), '--name', 'x'], /unknown option --name/],
        'http': [[...compactFlags(), '--transport', 'http'], /--transport http is not available for this write command/],
        'an --out that exists': [[...compactFlags(), '--out', planFile('x')], /already exists/],
        'an --out that is the plan file': (() => { const f = planFile({ targets: [fileTarget(1)] }); return [['--agreement', f, '--out', f], /same file as --agreement/]; })(),
    };
    for (const [why, [argv, pattern]] of Object.entries(cases)) {
        const r = await go(argv, freshBatch());
        assert.equal(r.code, 2, `${why}: ${r.err}`);
        assert.match(r.err, pattern, why);
        assert.equal(r.factory.made, 0, `${why}: no transport before the check`);
        assert.deepEqual(r.factory.sent, [], `${why}: nothing was asked`);
        assert.equal(r.out, '', `${why}: no result`);
    }
});

test('--wait-between takes seconds as a plain decimal from 0 to 60; the default is 2.5 s', () => {
    assert.equal(cmd.waitBetweenMs(undefined), 2500);
    assert.equal(cmd.waitBetweenMs('0'), 0);
    assert.equal(cmd.waitBetweenMs('7'), 7000);
    assert.equal(cmd.waitBetweenMs('0.25'), 250);
    assert.equal(cmd.waitBetweenMs('60'), 60000);
    for (const bad of ['', '-1', '60.5', '1e3', '2,5', ' 3', 'two', '0x10', '3 s']) assert.throws(() => cmd.waitBetweenMs(bad), (err) => err.exitCode === 2, bad);
    assert.equal(cmd.WAIT_BETWEEN_DEFAULT_SECONDS, 2.5);
});

test('the options of the command: the compact flags and the batch\'s own (--scene among them), the shared write, pause, account and transport options — and none of the single command\'s --name, --product and --pair', () => {
    const names = Object.keys(cmd.options).sort();
    for (const name of ['agreement', 'products-each', 'name-template', 'aweme', 'bid', 'budget', 'roi', 'start', 'end', 'qcpx', 'aigc', 'wait-between', 'aavid', 'execute', 'pause-after-create', 'transport',
        'session-file', 'session-from', 'expect-shop-id', 'expect-user-id', 'expect-aavid', 'no-open', 'out', 'scene', 'read-retries', 'max-targets', 'skip-unpreviewable', 'compare-listings']) {
        assert.ok(names.includes(name), name);
    }
    assert.equal(names.includes('name'), false);
    assert.equal(names.includes('product'), false);
    assert.equal(names.includes('pair'), false, 'the pair of plan-create-overall-product is not a batch option either: its compact form is --products-each with --aweme');
    assert.equal(names.length, 28, names.join(' '));
    assert.equal(cmd.options.scene.type, 'string');
    assert.equal(cmd.options.execute.type, 'boolean');
});

test('the help: names the command, both forms, the ceiling and its reason, the stop rule, the exit codes, NOT_ATTEMPTED, the quota, the interrupt, and recommends --pause-after-create', () => {
    const first = cmd.help.split('\n')[0];
    assert.match(first, /^dy qianchuan plan-create-batch — .*\(WRITE: a preview unless --execute\)$/);
    for (const phrase of [
        /--agreement <file>/, /--products-each <id>/, /--name-template <text>/, /\{productId\}/, /\{n\}/, /--wait-between <s>/, /--pause-after-create is RECOMMENDED/, /NOT_ATTEMPTED/,
        /NOTHING IS CLEANED UP AUTOMATICALLY/, /A wall \(76\), a lost login \(77\) and another login than the one expected \(79\)/, /\[BATCH_REFUSED\]/, /EVERY target is previewed/,
        /re-checks its pre-send guards just before ITS send/, /sends once and never retries/, /the quota/i, /whether a 全域 plan counts against it is not established/, /An interrupt between targets or inside one/,
        /Page transport only; --transport http is refused/, /Exit 0 only when every target is a verified success/, /was run once on the real platform/, /goOn/, /wayBack/, /at most 20 per run/,
    ]) assert.match(cmd.help, phrase);
    // the review's F1 (the account is resolved once), F2 (the verdict never reads kinder than the stop; a preview that comes back with an exit code), F3 (an anomaly stops the batch and is listed):
    // said in words that may wrap from one line to the next
    const flat = cmd.help.replace(/\s+/g, ' ');
    for (const phrase of [
        /the advertiser account is resolved once \(--aavid, else the open 千川 tab; several tabs on different accounts without --aavid is refused\) and every target acts as that account/,
        /a tab moved to another account while the batch runs does not move the batch/, /a preview that comes back with an exit code other than 0 is no create a run would send, and one that comes back with 76, 77 or 79 ends the run where it is/,
        /or any anomaly in its run \(the page may have sent the write twice/, /the exit code is non-zero and the overall verdict is never VERIFIED \(UNCERTAIN at best, even when every row of the last target reads VERIFIED_SUCCESS\)/,
        /anomalies \(when a run could not account for something\)/, /what the runs could not account for \(anomalies, each with its target\)/,
        // what was run for real (VALIDATION section 38), and what was not
        /was run once on the real platform \(2026-10-09, VALIDATION section 38\): three targets of the compact form, 控成本, with --pause-after-create — each created, paused and read back, then deleted with one plan-delete/,
        /Never run on the real platform: a plan file \(--agreement\), a batch of 放量 targets, a batch that stops \(NOT_ATTEMPTED, goOn\), an interrupt/,
    ]) assert.match(flat, phrase);
    assert.doesNotMatch(flat, /verified offline against a fake platform; never run on the real platform/, 'the help no longer says the command was never run for real');
    assert.doesNotMatch(cmd.help, /execute\s*:/, 'no "execute:" in the text: the static scan of write commands reads it as an execute value');
});

test('the file header says what was run for real (once, VALIDATION section 38) and what was not — not that nothing was', () => {
    const header = fs.readFileSync(new URL('../src/commands/qianchuan/plan-create-batch.mjs', import.meta.url), 'utf8').split('\n').slice(0, 12).join('\n');
    assert.match(header, /offline \(a fake 千川 platform behind the real page transport and the real dispatcher\), and ONCE on the real platform, the evening of the same day \(VALIDATION section 38\)/);
    assert.match(header, /the compact form \(--products-each\) with three 控成本 targets whose start was in the future, with --pause-after-create/);
    assert.match(header, /NOT run on the real platform: a plan file \(--agreement\), a batch of 放量 targets, a batch that stops \(NOT_ATTEMPTED, goOn\), an interrupt/);
    assert.doesNotMatch(header, /Nothing here has been run on the real platform|offline only/);
});

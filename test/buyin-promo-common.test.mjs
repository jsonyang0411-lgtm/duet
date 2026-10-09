import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as cosRatio from '../src/commands/buyin/promotion-cos-ratio.mjs';
import * as closeCmd from '../src/commands/buyin/promotion-close.mjs';
import * as deleteCmd from '../src/commands/buyin/promotion-delete.mjs';
import * as createCmd from '../src/commands/buyin/promotion-create.mjs';
import * as strategyCreateCmd from '../src/commands/buyin/promotion-strategy-create.mjs';
import * as openCmd from '../src/commands/buyin/promotion-open.mjs';
import * as recoverCmd from '../src/commands/buyin/promotion-recover.mjs';
import * as autoLaunchCmd from '../src/commands/buyin/promotion-auto-launch.mjs';
import * as autoRecoverCmd from '../src/commands/buyin/promotion-auto-recover.mjs';
import * as strategyCosCmd from '../src/commands/buyin/promotion-strategy-cos-ratio.mjs';
import * as lowCosCmd from '../src/commands/buyin/promotion-low-cos-edit.mjs';
import * as highlightsCmd from '../src/commands/buyin/promotion-highlights.mjs';
import {
    autoLaunchOffRequest, batchDeleteRequest, checkOut, closeRequest, deleteRequest, editAllRequest, openOneRequest, openRequest, parseAnswer, promotionCreateRequest,
    recoverRequest, stateOf, strategyCreateRequest,
} from '../src/commands/buyin/promotion-write-common.mjs';
import { attributeOutcome } from '../src/write-plan.mjs';
import { SITES } from '../src/sites.mjs';
import { SHOP, dstrat, dualRow, held, item, makePlatform, noStrategyRow, pid, promo, row, run, strat } from './buyin-write-harness.mjs';

// The pieces the 百应 promotion writes share (src/commands/buyin/promotion-write-common.mjs): the requests as the page's client builds them, the reading of
// each answer, the read just before the send, the --out check, targets that resolve to one platform id — and the review findings of the first round
// (BY-W-01 … BY-W-05, F3 … F5) pinned as behaviour. Nothing here reaches a network or a browser.

const CMD = { 'promotion-cos-ratio': cosRatio, 'promotion-close': closeCmd, 'promotion-delete': deleteCmd, 'promotion-create': createCmd, 'promotion-strategy-create': strategyCreateCmd };
const go = (name, argv, platform, opts) => run(name, CMD[name], argv, platform, opts);
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const tmpFile = (obj, name = 'agreement.json') => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-agreement-')), name); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const ids = (...ns) => ns.map(pid).join(',');
const posts = (platform) => platform.log.filter((l) => l.startsWith('POST'));
const LIST = 'GET /pc/api/promotion/getDeliveredProductList';
const base = { contract: undefined, knownNotices: [], endpointName: 'x', envelope: { st: 0, code: 0 } };

// ---------------------------------------------------------------------------------------------------------------------
// The requests, literally

test('requests: every write is what the page\'s client builds — POST, application/json exactly, no query, and exactly these bodies', () => {
    const cases = [
        [editAllRequest([strat(1), strat(2)], 25), '/pc/api/strategy/edit_all', '{"strategy_ids":["3000000000000000001","3000000000000000002"],"cos_ratio":25,"cos_ratio_info":{"cos_ratio_type":1,"cos_ratio":25,"ladder_cos_ratio":0}}'],
        [editAllRequest([strat(1)], 25, 30), '/pc/api/strategy/edit_all', '{"strategy_ids":["3000000000000000001"],"cos_ratio":25,"cos_ratio_info":{"cos_ratio_type":3,"cos_ratio":25,"ladder_cos_ratio":30}}'],
        [closeRequest([promo(1)]), '/pc/api/promotion/batch_close', '{"promotion_ids":["2000000000000000001"]}'],
        [openRequest([promo(1), promo(2)]), '/pc/api/promotion/batch_open', '{"promotion_ids":["2000000000000000001","2000000000000000002"]}'],
        [openOneRequest(promo(3)), '/pc/api/promotion/open', '{"promotion_id":"2000000000000000003"}'],
        [recoverRequest(promo(3)), '/pc/api/promotion/recover', '{"promotion_id":"2000000000000000003"}'],
        [deleteRequest(promo(4)), '/pc/api/promotion/del', '{"promotion_id":"2000000000000000004"}'],
        [batchDeleteRequest([promo(4), promo(5)]), '/pc/api/promotion/batch_del', '{"promotion_ids":["2000000000000000004","2000000000000000005"]}'],
        [promotionCreateRequest([pid(1), pid(2)]), '/pc/api/strategy/promotionCreate', '{"product_ids":"1000000000000000001,1000000000000000002","filter_tag":""}'],
        [promotionCreateRequest([pid(1)]), '/pc/api/strategy/promotionCreate', '{"product_ids":"1000000000000000001","filter_tag":""}'],
        // the body the CREATE PAGE's submit builds (481_ab448a41d8.js eU): is_check_swap first, no is_support_edit (that is the popups' body), ad_requirement [] in every entry
        [strategyCreateRequest([{ productId: pid(1), cosRatio: 30 }, { productId: pid(2), cosRatio: 12 }]), '/pc/api/strategy/create',
            '{"is_check_swap":true,"product_ids":"1000000000000000001,1000000000000000002","all_kol_strategy":{"is_create":true,"cos_ratio":[30,12],"cos_ratio_info":[{"cos_ratio":30,"ladder_cos_ratio":0,"cos_ratio_type":1,"ad_requirement":[]},{"cos_ratio":12,"ladder_cos_ratio":0,"cos_ratio_type":1,"ad_requirement":[]}]},"orient_kol_strategy":[],"condition_circle_strategy":[]}'],
        [autoLaunchOffRequest(), '/pc/api/autolaunch/operateAutoLaunchConf', '{"operate":2}'],
    ];
    for (const [req, pathname, body] of cases) {
        assert.equal(req.method, 'POST');
        assert.equal(req.url, `${SITES.buyin.origin}${pathname}`);
        assert.deepEqual(req.headers, [['Content-Type', 'application/json']], 'no charset: the page sends application/json');
        assert.equal(req.body, body, pathname);
        assert.equal(req.bodyType, 'json');
        assert.equal(new URL(req.url).search, '', 'no query: what the page SDK adds (a_bogus, verifyFp, fp) is not ours');
    }
});

test('requests: a single product is the same body as a batch of one for strategy/create (the create page\'s builder), and promotionCreate always carries the two keys the page sends', () => {
    const one = JSON.parse(strategyCreateRequest([{ productId: pid(7), cosRatio: 9 }]).body);
    assert.equal(one.product_ids, pid(7), 'one id: a text, not a list');
    assert.deepEqual(one.all_kol_strategy.cos_ratio, [9]);
    assert.deepEqual(one.all_kol_strategy.cos_ratio_info, [{ cos_ratio: 9, ladder_cos_ratio: 0, cos_ratio_type: 1, ad_requirement: [] }]);
    assert.deepEqual(Object.keys(JSON.parse(promotionCreateRequest([pid(1)]).body)), ['product_ids', 'filter_tag']);
});

test('F1: strategy/create is the CREATE PAGE\'s body, not a popup\'s — the key order of its builder, no is_support_edit anywhere, no strategy_source (the URL\'s, which a top-level tab does not carry)', () => {
    const body = JSON.parse(strategyCreateRequest([{ productId: pid(1), cosRatio: 30 }, { productId: pid(2), cosRatio: 12 }]).body);
    assert.deepEqual(Object.keys(body), ['is_check_swap', 'product_ids', 'all_kol_strategy', 'orient_kol_strategy', 'condition_circle_strategy']);
    assert.equal(body.is_check_swap, true);
    assert.deepEqual(Object.keys(body.all_kol_strategy), ['is_create', 'cos_ratio', 'cos_ratio_info']);
    for (const info of body.all_kol_strategy.cos_ratio_info) assert.deepEqual(Object.keys(info), ['cos_ratio', 'ladder_cos_ratio', 'cos_ratio_type', 'ad_requirement']);
    assert.equal(JSON.stringify(body).includes('is_support_edit'), false, 'is_support_edit belongs to the 风险达人佣金 popup and the batch double-commission dialog (4318 @261102 / @261369, 1598 @314094)');
    assert.equal(Object.hasOwn(body, 'strategy_source'), false);
    assert.deepEqual(body.orient_kol_strategy, []);
    assert.deepEqual(body.condition_circle_strategy, []);
});

// ---------------------------------------------------------------------------------------------------------------------
// --out: checked before anything is made (BY-W-02)

test('--out is checked BEFORE a write is sent: a missing directory, a directory as the file, an unwritable one — usage errors, no transport, no request', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-out-'));
    const readonly = path.join(dir, 'readonly');
    fs.mkdirSync(readonly);
    fs.chmodSync(readonly, 0o500);
    const asDir = path.join(dir, 'a-directory');
    fs.mkdirSync(asDir);
    const cases = [
        ['/nonexistent-dir-of-dy/r.json', /the directory .* does not exist; a write is not sent when its result cannot be saved/],
        [asDir, /is not a regular file/],
        [' ', /--out needs a file path/],
    ];
    // (a directory the process may write to anyway, e.g. as root, cannot be tested for "unwritable")
    if (process.getuid?.() !== 0) cases.push([path.join(readonly, 'r.json'), /cannot be written; a write is not sent when its result cannot be saved/]);
    for (const [out, re] of cases) {
        for (const [name, argv] of [['promotion-cos-ratio', ['--id', pid(1), '--to', '25']], ['promotion-close', ['--id', pid(1)]], ['promotion-delete', ['--id', pid(1)]],
            ['promotion-create', ['--id', pid(1)]], ['promotion-strategy-create', ['--id', pid(1), '--to', '30']]]) {
            const r = usage(await go(name, [...argv, '--execute', '--out', out], makePlatform()));
            assert.match(r.err, re, `${name} ${out}`);
        }
    }
    fs.chmodSync(readonly, 0o700);
    // a good path is fine, and checkOut touches nothing (no file is created by the check)
    const fine = path.join(dir, 'fine.json');
    assert.doesNotThrow(() => checkOut({ out: fine }));
    assert.equal(fs.existsSync(fine), false);
    assert.doesNotThrow(() => checkOut({}));
    const existing = path.join(dir, 'existing.json');
    fs.writeFileSync(existing, '{}');
    assert.doesNotThrow(() => checkOut({ out: existing }));
    assert.equal(fs.readFileSync(existing, 'utf8'), '{}');
});

test('--out of a real write that can be saved still gets the whole outcome, restore list and request included', async () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-out-')), 'result.json');
    const p = makePlatform();
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--from', '22', '--execute', '--out', file], p));
    assert.equal(r.code, 0, r.err);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(saved.overall, 'VERIFIED');
    assert.deepEqual(saved.restore, [{ targetId: pid(1), to: '22', from: '25' }]);
    assert.equal(saved.request.path, '/pc/api/strategy/edit_all');
});

// ---------------------------------------------------------------------------------------------------------------------
// The reading of each answer

test('answers: the single "open" — data.status 0 opens, 1 sends the operator to the strategy page, anything else is a failure with its reason; a status that is missing or not a whole number is unreadable', () => {
    const run1 = (data, envelope = { st: 0, code: 0 }) => parseAnswer('open', data, { ...base, envelope, expectedIds: [promo(1)], idKind: 'promotion_id' });
    const ok = run1({ status: 0 });
    assert.equal(ok.anomalies.length, 0);
    assert.equal(attributeOutcome(ok, promo(1)).outcome, 'ACCEPTED_UNVERIFIED');
    const one = run1({ status: 1 });
    assert.equal(attributeOutcome(one, promo(1)).outcome, 'FAILED');
    assert.match(attributeOutcome(one, promo(1)).detail, /data\.status 1 — a strategy has to be created first/);
    const other = run1({ status: 4, reason: '商品已下架' });
    assert.match(attributeOutcome(other, promo(1)).detail, /data\.status 4 — 商品已下架/);
    for (const bad of [{}, { status: '0' }, { status: null }, { status: 0.5 }, { status: true }]) {
        const p = run1(bad);
        assert.match(p.anomalies.join(), /data\.status is missing or not a whole number/, JSON.stringify(bad));
        assert.equal(attributeOutcome(p, promo(1)).outcome, 'INDETERMINATE', JSON.stringify(bad));
    }
    // a status of 0 with a reason is still an opening (the page ignores the reason then); a failure-looking part the reading does not know is an anomaly
    assert.equal(run1({ status: 0, reason: 'x' }).anomalies.length, 0);
    assert.match(run1({ status: 0, fail_list: [1] }).anomalies.join(), /carries "fail_list"/);
    // the single form names one promotion
    const many = parseAnswer('open', { status: 0 }, { ...base, expectedIds: [promo(1), promo(2)], idKind: 'promotion_id' });
    assert.match(many.anomalies.join(), /names one promotion/);
    assert.match(run1({ status: 0 }, { st: 5, code: 0 }).anomalies.join(), /st is 5, not 0/);
});

test('answers: promotionCreate — a product not among succ_product_ids is FAILED with the page\'s own reading, error_result names its products, an error that names nobody leaves the listed targets unknown', () => {
    const parse = (data, expected = [pid(1), pid(2), pid(3)]) => parseAnswer('promotion_create', data, { ...base, expectedIds: expected, idKind: 'product_id' });
    const all = parse({ succ_product_ids: [pid(1), pid(2), pid(3)] });
    assert.deepEqual(all.anomalies, []);
    for (const id of [pid(1), pid(2), pid(3)]) assert.equal(attributeOutcome(all, id).outcome, 'ACCEPTED_UNVERIFIED');
    const some = parse({ succ_product_ids: [pid(1), pid(3)] });
    assert.equal(attributeOutcome(some, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(attributeOutcome(some, pid(2)).outcome, 'FAILED');
    assert.match(attributeOutcome(some, pid(2)).detail, /not among data\.succ_product_ids: the page reads that as an abnormal product/);
    const named = parse({ succ_product_ids: [pid(1)], error_result: [{ product_id: pid(2), error_reason: '商品不满足条件' }] }, [pid(1), pid(2)]);
    assert.equal(attributeOutcome(named, pid(2)).outcome, 'FAILED');
    assert.equal(attributeOutcome(named, pid(2)).detail, '商品不满足条件');
    assert.equal(attributeOutcome(named, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    const nobody = parse({ succ_product_ids: [pid(1)], error_result: [{ error_reason: '有商品状态异常' }] }, [pid(1), pid(2)]);
    assert.equal(attributeOutcome(nobody, pid(1)).outcome, 'INDETERMINATE', 'an error nobody owns: the listed one cannot be called accepted');
    assert.equal(attributeOutcome(nobody, pid(2)).outcome, 'FAILED', 'not listed, so abnormal the way the page reads the list');
    // an empty list (nothing created) with no reason: every target is FAILED the way the page reads it
    const none = parse({ succ_product_ids: [] }, [pid(1), pid(2)]);
    assert.deepEqual([pid(1), pid(2)].map((id) => attributeOutcome(none, id).outcome), ['FAILED', 'FAILED']);
    // neither key: nothing says what was created
    assert.match(parse({}).anomalies.join(), /neither data\.succ_product_ids nor data\.error_result/);
    assert.match(parse({ succ_product_ids: 'x' }).anomalies.join(), /succ_product_ids is present but is not a list/);
    assert.match(parse({ succ_product_ids: [pid(1), 5] }).anomalies.join(), /element that is not a text of digits/);
    assert.match(parse({ succ_product_ids: [pid(1)], error_result: 'x' }).anomalies.join(), /error_result is present but is not a list/);
    // a product that was not a target is a stranger; a product listed twice is a duplicate: neither may read as accepted
    const stranger = parse({ succ_product_ids: [pid(1), pid(9)] }, [pid(1)]);
    assert.notEqual(attributeOutcome(stranger, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    const dup = parse({ succ_product_ids: [pid(1), pid(1)] }, [pid(1)]);
    assert.notEqual(attributeOutcome(dup, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(parse({ succ_product_ids: [pid(1)], warn_msg: 'x', err_no: 3 }, [pid(1)]).anomalies.join(), /carries "err_no"/);
});

test('answers: strategy/create — succ_product_count and error_strategy: a named product is FAILED, a shortfall nobody is named for leaves every target unknown, a count that contradicts the names is unreadable', () => {
    const parse = (data, expected = [pid(1), pid(2)]) => parseAnswer('strategy_create', data, { ...base, expectedIds: expected, idKind: 'product_id' });
    const ok = parse({ succ_product_count: 2, succ_strategy_count: 2, error_strategy: [] });
    assert.deepEqual(ok.anomalies, []);
    assert.equal(attributeOutcome(ok, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    const noneKey = parse({ succ_product_count: 2 });
    assert.deepEqual(noneKey.anomalies, [], 'error_strategy is optional (the page reads it with ?? [])');
    const named = parse({ succ_product_count: 1, error_strategy: [{ product_id: pid(2), error_msg: '佣金低于下限' }] });
    assert.equal(attributeOutcome(named, pid(2)).outcome, 'FAILED');
    assert.equal(attributeOutcome(named, pid(2)).detail, '佣金低于下限');
    assert.equal(attributeOutcome(named, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    const short = parse({ succ_product_count: 1 });
    assert.equal(attributeOutcome(short, pid(1)).outcome, 'INDETERMINATE');
    assert.equal(attributeOutcome(short, pid(2)).outcome, 'INDETERMINATE');
    const zero = parse({ succ_product_count: 0, error_strategy: [{ product_id: pid(1) }, { product_id: pid(2) }] });
    assert.deepEqual([pid(1), pid(2)].map((id) => attributeOutcome(zero, id).outcome), ['FAILED', 'FAILED']);
    assert.match(parse({ succ_product_count: 2, error_strategy: [{ product_id: pid(1), error_msg: 'x' }] }).anomalies.join(), /names 1 product\(s\), but only 0 did not succeed/);
    for (const bad of [{}, { succ_product_count: '2' }, { succ_product_count: -1 }, { succ_product_count: 1.5 }, { succ_product_count: 3 }, { succ_product_count: 2, error_strategy: 'x' }]) {
        assert.ok(parse(bad).anomalies.length > 0, JSON.stringify(bad));
    }
});

test('answers: strategy/create without succ_product_count is read the way the CREATE PAGE reads it — an empty error_strategy LIST is its success (succ_strategy_count, when there, is held to the same arithmetic); anything less is still unreadable', () => {
    const parse = (data, expected = [pid(1), pid(2)]) => parseAnswer('strategy_create', data, { ...base, expectedIds: expected, idKind: 'product_id' });
    // the page's own success test: error_strategy is an empty list; succ_strategy_count is only reported
    for (const answer of [{ succ_strategy_count: 2, error_strategy: [] }, { error_strategy: [] }, { succ_strategy_count: 2, error_strategy: [], succ_product_count: null }]) {
        const ok = parse(answer);
        assert.deepEqual(ok.anomalies, [], JSON.stringify(answer));
        assert.equal(ok.trustworthy, true, JSON.stringify(answer));
        for (const id of [pid(1), pid(2)]) assert.equal(attributeOutcome(ok, id).outcome, 'ACCEPTED_UNVERIFIED', JSON.stringify(answer));
    }
    // the strategies count is held to the same arithmetic as the products count: a shortfall nobody is named for leaves every target unknown, more than asked and a non-count are unreadable
    const short = parse({ succ_strategy_count: 1, error_strategy: [] });
    assert.deepEqual([pid(1), pid(2)].map((id) => attributeOutcome(short, id).outcome), ['INDETERMINATE', 'INDETERMINATE']);
    assert.match(parse({ succ_strategy_count: 3, error_strategy: [] }).anomalies.join(), /data\.succ_strategy_count \(3\) is larger than the number of products asked \(2\)/);
    for (const bad of ['2', -1, 1.5, true, {}]) assert.match(parse({ succ_strategy_count: bad, error_strategy: [] }).anomalies.join(), /data\.succ_strategy_count is missing or not a whole number/, JSON.stringify(bad));
    // the product count, when it is there, is what decides (as before) — and a present but wrong one is NOT replaced by the strategies count
    assert.deepEqual(parse({ succ_product_count: 2, succ_strategy_count: 7, error_strategy: [] }).anomalies, []);
    assert.match(parse({ succ_product_count: '2', succ_strategy_count: 2, error_strategy: [] }).anomalies.join(), /data\.succ_product_count is missing or not a whole number/);
    // what is NOT the page's success test stays an anomaly: no list at all, a list with entries and no count, a list that is not a list
    for (const bad of [{}, { succ_strategy_count: 2 }, { error_strategy: [{ product_id: pid(1), error_msg: 'x' }] }, { succ_strategy_count: 1, error_strategy: [{ product_id: pid(1), error_msg: 'x' }] }, { succ_strategy_count: 2, error_strategy: 'x' }, { succ_strategy_count: 2, error_strategy: null }]) {
        assert.match(parse(bad).anomalies.join(), /data\.succ_product_count is missing or not a whole number/, JSON.stringify(bad));
    }
    // a failure the list names is still a failure, whichever count is there
    const named = parse({ succ_product_count: 1, error_strategy: [{ product_id: pid(2), error_msg: '佣金低于下限' }] });
    assert.equal(attributeOutcome(named, pid(2)).outcome, 'FAILED');
});

test('answers: a failure entry is attributed only by an id that is a text of digits, and its words are the first non-blank of the keys the page shows — for batch_open, promotionCreate, strategy close / del and strategy/create alike; a plain-text entry speaks without naming anyone', () => {
    const unknown = 'unspecified platform error';
    const parse = (kind, data, expectedIds, idKind) => parseAnswer(kind, data, { ...base, expectedIds, idKind });
    const words = (parsed) => [...parsed.failuresById].map(([id, say]) => [id, say]);
    // batch_open: fail_data — reason, msg, message in that order; a blank one is skipped; no words at all is the default text; a non-digit id or a bare text names nobody
    const open = parse('batch_open', { fail_data: [
        { promotion_id: 'abc', reason: 'R1' }, { promotion_id: promo(1), msg: 'M1' }, { promotion_id: promo(2), message: 'G1' }, 'plain words', { promotion_id: promo(3), reason: '  ', msg: 'M3' }, {}, { promotion_id: promo(4) },
        { promotion_id: promo(5), reason: 'R5', msg: 'M5', message: 'G5' },
    ] }, [promo(1), promo(2), promo(3), promo(4), promo(5)], 'promotion_id');
    assert.deepEqual(words(open), [[promo(1), 'M1'], [promo(2), 'G1'], [promo(3), 'M3'], [promo(4), unknown], [promo(5), 'R5']]);
    assert.equal(open.unattributedFailureCount, 3);
    assert.deepEqual(open.unattributedMessages, ['R1', 'plain words', unknown]);
    assert.equal(open.hasUnattributedError, true);
    // promotionCreate: error_result — error_reason, msg, message, reason; the same rules for the id
    const create = parse('promotion_create', { succ_product_ids: [], error_result: [
        { product_id: 'abc', error_reason: 'R1' }, { product_id: pid(1), msg: 'M1' }, { product_id: pid(2), message: 'G1' }, { product_id: pid(3), reason: 'N1' }, 'plain words', { product_id: pid(4) },
        { product_id: pid(5), error_reason: 'E5', msg: 'M5' },
    ] }, [pid(1), pid(2), pid(3), pid(4), pid(5)], 'product_id');
    assert.deepEqual(words(create), [[pid(1), 'M1'], [pid(2), 'G1'], [pid(3), 'N1'], [pid(4), unknown], [pid(5), 'E5']]);
    assert.equal(create.unattributedFailureCount, 2);
    assert.deepEqual(create.unattributedMessages, ['R1', 'plain words']);
    // strategy close and del: error_infos — error_reason, msg, message, reason
    for (const kind of ['strategy_close', 'strategy_del']) {
        const infos = parse(kind, { error_infos: [
            { strategy_id: 'abc', error_reason: 'R1' }, { strategy_id: dstrat(1), msg: 'M1' }, { strategy_id: dstrat(2), message: 'G1' }, { strategy_id: dstrat(3), reason: 'N1' }, 'plain words', { strategy_id: dstrat(4) },
            { strategy_id: dstrat(5), error_reason: 'E5', msg: 'M5' },
        ] }, [dstrat(1), dstrat(2), dstrat(3), dstrat(4), dstrat(5)], 'strategy_id');
        assert.deepEqual(words(infos), [[dstrat(1), 'M1'], [dstrat(2), 'G1'], [dstrat(3), 'N1'], [dstrat(4), unknown], [dstrat(5), 'E5']], kind);
        assert.equal(infos.unattributedFailureCount, 2, kind);
        assert.deepEqual(infos.unattributedMessages, ['R1', 'plain words'], kind);
        // ONE strategy asked and ONE entry back: it is about that strategy, whatever id or words it carries (the page's own arithmetic) — two entries are not
        for (const entry of [{ error_reason: 'R' }, { strategy_id: 'abc', error_reason: 'R' }, 'R']) {
            const one = parse(kind, { error_infos: [entry] }, [dstrat(1)], 'strategy_id');
            assert.deepEqual(words(one), [[dstrat(1), 'R']], `${kind} ${JSON.stringify(entry)}`);
            assert.equal(one.unattributedFailureCount, 0, kind);
        }
        const two = parse(kind, { error_infos: [{ error_reason: 'A' }, { error_reason: 'B' }] }, [dstrat(1)], 'strategy_id');
        assert.deepEqual(words(two), [], kind);
        assert.deepEqual(two.unattributedMessages, ['A', 'B'], kind);
        const another = parse(kind, { error_infos: [{ strategy_id: dstrat(9), error_reason: 'X' }] }, [dstrat(1)], 'strategy_id');
        assert.match(another.anomalies.join(), /names strategy_id 4000000000000000009, which was not a target of this write/, `${kind}: an id that is not the target's is a stranger, not the target`);
    }
    // strategy/create: error_strategy — error_msg, msg, message, error_reason, reason
    const made = parse('strategy_create', { succ_product_count: 0, error_strategy: [
        { product_id: pid(1), error_msg: 'E1' }, { product_id: pid(2), msg: 'M2' }, { product_id: pid(3), message: 'G3' }, { product_id: pid(4), error_reason: 'R4' }, { product_id: pid(5), reason: 'N5' },
        'plain words', { product_id: 'abc', error_msg: 'X' },
        { product_id: pid(6), error_msg: '', msg: 'M6' }, { product_id: pid(7) },
    ] }, [pid(1), pid(2), pid(3), pid(4), pid(5), pid(6), pid(7), pid(8), pid(9)], 'product_id');
    assert.deepEqual(words(made), [[pid(1), 'E1'], [pid(2), 'M2'], [pid(3), 'G3'], [pid(4), 'R4'], [pid(5), 'N5'], [pid(6), 'M6'], [pid(7), unknown]]);
    assert.deepEqual(made.unattributedMessages.slice(0, 2), ['plain words', 'X']);
    assert.equal(made.hasUnattributedError, true);
});

test('usage: --agreement excludes EVERY option that names targets or values — each one alone, on every write that takes targets or values, is a usage error before anything is made', async () => {
    const LINK = 'https://v.douyin.com/madeUp1/';
    const pairJson = JSON.stringify({ text: 'a', video: '' });
    const table = [
        // [command name, module, what it needs next to --agreement, the conflicting options (each alone), the agreement file]
        ['promotion-cos-ratio', cosRatio, [], [['--id', pid(1)], ['--to', '25'], ['--from', '22'], ['--ad-to', '30']], { targets: [{ id: pid(1), to: '25' }] }],
        ['promotion-strategy-create', strategyCreateCmd, [], [['--id', pid(1)], ['--to', '30']], { targets: [{ id: pid(1), to: 30 }] }],
        ['promotion-close', closeCmd, [], [['--id', pid(1)]], { targets: [{ id: pid(1), to: 'close' }] }],
        ['promotion-create', createCmd, [], [['--id', pid(1)]], { targets: [{ id: pid(1), to: 'create' }] }],
        ['promotion-strategy-cos-ratio', strategyCosCmd, ['--product', pid(1)], [['--id', dstrat(1)], ['--to', '30'], ['--from', '20'], ['--ad-to', '40']], { targets: [{ id: dstrat(1), to: '30' }] }],
        ['promotion-low-cos-edit', lowCosCmd, [], [['--id', dstrat(1)], ['--to', '15'], ['--from', '5'], ['--ad-to', '20']], { targets: [{ id: dstrat(1), to: '15' }] }],
        ['promotion-highlights', highlightsCmd, [], [['--id', pid(1)], ['--text', 'x'], ['--video', LINK], ['--from', pairJson]], { targets: [{ id: pid(1), to: pairJson }] }],
    ];
    for (const [name, mod, needs, conflicts, agreement] of table) {
        const good = tmpFile(agreement);
        for (const conflict of conflicts) {
            const r = usage(await run(name, mod, ['--agreement', good, ...needs, ...conflict], makePlatform()));
            assert.match(r.err, /not both/, `${name} --agreement with ${conflict[0]} alone`);
        }
        // the agreement alone is not that error (it is either a usage error of another kind or a preview, never "not both")
        const alone = await run(name, mod, ['--agreement', good, ...needs], makePlatform({ rows: [row(1, { text_high_light: '', video_high_light: '' })] }));
        assert.doesNotMatch(alone.err, /not both/, name);
    }
});

test('rows: stateOf holds the commission to a FINITE number and reads the low-commission minimum only from an object that carries a whole number', () => {
    const read = (over) => stateOf(row(1, over), 0, 'x');
    for (const bad of [Infinity, -Infinity, NaN, '22', null, undefined]) assert.throws(() => read({ cos_ratio: bad }), (e) => e.code === 'SCHEMA_MISMATCH' && /"cos_ratio" as .*, not a number/.test(e.message), String(bad));
    assert.equal(read({ cos_ratio: 22 }).cosRatio, 22);
    assert.equal(read({ cos_ratio: -1 }).cosRatio, -1, 'the page\'s "none" is a number too');
    // the minimum: an object with a whole number, else none — a row without the object, with another kind of value, or a text number has none
    assert.equal(read({ low_cos_limit_info: { low_cos_limit: 12 } }).lowCosLimit, 12);
    const bare = row(1); delete bare.low_cos_limit_info;
    assert.equal(stateOf(bare, 0, 'x').lowCosLimit, null, 'a row without the object');
    for (const v of [{ low_cos_limit: '12' }, { low_cos_limit: 1.5 }, { low_cos_limit: null }, {}, null, [12], 12, 'x']) assert.equal(read({ low_cos_limit_info: v }).lowCosLimit, null, JSON.stringify(v));
});

test('answers: del, batch_del, batch_close, recover and the auto-launch close are read for st only — a failure-looking part is an anomaly, nothing else is inferred', () => {
    for (const kind of ['del', 'batch_del', 'batch_close', 'recover', 'auto_launch']) {
        const ok = parseAnswer(kind, {}, { ...base, expectedIds: [promo(1)], idKind: 'promotion_id' });
        assert.deepEqual(ok.anomalies, [], kind);
        assert.equal(attributeOutcome(ok, promo(1)).outcome, 'ACCEPTED_UNVERIFIED', kind);
        assert.match(parseAnswer(kind, { fail_data: [{ promotion_id: promo(1) }] }, { ...base, expectedIds: [promo(1)], idKind: 'promotion_id' }).anomalies.join(), /carries "fail_data"/, kind);
        assert.match(parseAnswer(kind, {}, { ...base, envelope: { st: 7, code: 0 }, expectedIds: [promo(1)], idKind: 'promotion_id' }).anomalies.join(), /st is 7, not 0/, kind);
        assert.match(parseAnswer(kind, {}, { ...base, envelope: null, expectedIds: [promo(1)], idKind: 'promotion_id' }).anomalies.join(), /envelope is missing/, kind);
    }
    assert.throws(() => parseAnswer('constructor', {}, { ...base, expectedIds: [], idKind: 'x' }), RangeError);
    assert.throws(() => parseAnswer('__proto__', {}, { ...base, expectedIds: [], idKind: 'x' }), RangeError);
    assert.throws(() => parseAnswer('toString', {}, { ...base, expectedIds: [], idKind: 'x' }), RangeError);
});

// ---------------------------------------------------------------------------------------------------------------------
// The read just before the send (BY-W-04) and targets that share one platform id (BY-W-05)

test('BY-W-04: a row that became ineligible after the first read is not written — with an approved baseline and without one', async () => {
    for (const argv of [['--id', pid(1), '--to', '25', '--from', '22'], ['--id', pid(1), '--to', '25']]) {
        for (const [label, drift] of [
            ['a close became pending', (st) => { st.rows[0].is_next_day_close = true; }],
            ['status became 3', (st) => { st.rows[0].status = 3; }],
            ['an activity appeared', (st) => { st.rows[0].activity_info = { id: 1 }; }],
            ['the commission moved', (st) => { st.rows[0].cos_ratio = 30; st.rows[0].cos_info.cos_ratio = 30; }],
        ]) {
            let n = 0;
            const p = makePlatform({ drift: (st) => { n += 1; if (n === 2) drift(st); } });
            const r = closed(await go('promotion-cos-ratio', [...argv, '--execute'], p));
            assert.equal(posts(p).length, 0, `${argv.includes('--from') ? 'with' : 'without'} --from, ${label}: nothing was written`);
            assert.equal(item(r, pid(1)).outcome, 'STATE_CONFLICT', label);
            assert.equal(r.json().platformWrites, 0, label);
            assert.equal(r.code, 1, label);
        }
    }
    // the same for close: a row that gained a ladder commission between the two reads
    let n = 0;
    const p = makePlatform({ drift: (st) => { n += 1; if (n === 2) st.rows[0].cos_info.exist_ladder_cos = true; } });
    const r = closed(await go('promotion-close', ['--id', pid(1), '--execute'], p));
    assert.equal(item(r, pid(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(r, pid(1)).detail, /ladder commission/);
    assert.equal(posts(p).length, 0);
});

test('BY-W-04: a re-read that fails stops the send — a wall there is exit 76 with the write NOT sent, a schema change is a STATE_CONFLICT, and nothing is written either way', async () => {
    let n = 0;
    const wall = makePlatform({ override: (payload) => { if (payload.url.includes('getDeliveredProductList') && (n += 1) === 2) return { sent: true, status: 429, responseURL: payload.url, contentType: 'application/json', text: '{}', headerNames: [], iframeXhrNative: null }; return undefined; } });
    const w = closed(await go('promotion-delete', ['--id', pid(1), '--execute'], makePlatform({ rows: [row(1, { status: 4 })], override: wall.override })));
    assert.equal(w.code, 76);
    assert.equal(w.json().stop.requestSent, false);
    assert.equal(w.json().platformWrites, 0);
    let m = 0;
    const bad = makePlatform({ rows: [row(1, { status: 4 })], override: (payload) => { if (payload.url.includes('getDeliveredProductList') && (m += 1) === 2) return { sent: true, status: 200, responseURL: payload.url, contentType: 'application/json', text: JSON.stringify({ st: 0, code: 0, msg: '', data: { 0: 1 }, total: 1 }), headerNames: [], iframeXhrNative: null }; return undefined; } });
    const b = closed(await go('promotion-delete', ['--id', pid(1), '--execute'], bad));
    assert.equal(item(b, pid(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(b, pid(1)).detail, /the pre-send check could not complete: .*SCHEMA_MISMATCH/);
    assert.equal(bad.writes.length, 0);
    assert.equal(b.code, 1);
});

test('BYP-5: a re-read that shows TWO rows for one product is refused as exactly that — for a create and for every command that needs the row — and nothing is sent for it', async () => {
    const cases = [
        ['promotion-create', ['--id', pid(1)], (drift) => makePlatform({ rows: [], unpromoted: [pid(1)], drift }), (st) => { st.rows.push(noStrategyRow(1), noStrategyRow(1)); }],
        ['promotion-delete', ['--id', pid(1)], (drift) => makePlatform({ rows: [row(1, { status: 4 })], drift }), (st) => { st.rows.push(row(1, { status: 4 })); }],
        ['promotion-close', ['--id', pid(1)], (drift) => makePlatform({ rows: [row(1)], drift }), (st) => { st.rows.push(row(1)); }],
        ['promotion-cos-ratio', ['--id', pid(1), '--to', '25'], (drift) => makePlatform({ rows: [row(1)], drift }), (st) => { st.rows.push(row(1)); }],
        ['promotion-strategy-create', ['--id', pid(1), '--to', '30'], (drift) => makePlatform({ rows: [noStrategyRow(1)], drift }), (st) => { st.rows.push(noStrategyRow(1)); }],
    ];
    for (const [name, argv, platform, twice] of cases) {
        let n = 0;
        const p = platform((st) => { n += 1; if (n === 2) twice(st); }); // the read just before the send is the second read of the run
        const r = closed(await go(name, [...argv, '--execute'], p));
        assert.equal(item(r, pid(1)).outcome, 'STATE_CONFLICT', name);
        assert.match(item(r, pid(1)).detail, /could not be re-read just before the write \(2 rows carry product \d+: which promotion is meant cannot be told\); nothing was sent/, name);
        assert.equal(p.writes.length, 0, `${name}: nothing was written`);
        assert.equal(r.json().platformWrites, 0, name);
        assert.equal(r.code, 1, name);
    }
});

test('BY-W-05: two targets whose rows carry the same strategy_id (or promotion_id) are BLOCKED — one entry would speak for both, and nothing is sent for them', async () => {
    const twin = [row(1), row(2, { strategy_id: strat(1), strategy_info: { ...row(2).strategy_info, all_strategy_id: strat(1) } }), row(3)];
    const p = makePlatform({ rows: twin });
    const r = closed(await go('promotion-cos-ratio', ['--id', ids(1, 2, 3), '--to', '40', '--execute'], p));
    assert.equal(item(r, pid(1)).blocked, true);
    assert.equal(item(r, pid(2)).blocked, true);
    assert.match(item(r, pid(1)).detail, /2 targets resolve to the same platform id/);
    assert.deepEqual(p.writes[0].body.strategy_ids, [strat(3)], 'only the unambiguous target is in the request');
    assert.equal(item(r, pid(3)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().overall, 'PARTIAL');
    const q = makePlatform({ rows: [row(1, { status: 4 }), row(2, { status: 4, promotion_id: promo(1) })] });
    const d = closed(await go('promotion-delete', ['--id', ids(1, 2), '--execute'], q));
    assert.deepEqual(d.json().items.map((it) => it.blocked), [true, true]);
    assert.equal(q.writes.length, 0);
    assert.equal(d.code, 1);
    const c = makePlatform({ rows: [row(1), row(2, { promotion_id: promo(1) })] });
    const cl = closed(await go('promotion-close', ['--id', ids(1, 2)], c));
    assert.deepEqual(cl.json().items.map((it) => it.blocked), [true, true]);
    assert.equal(cl.json().request, undefined, 'nothing would be sent');
});

// ---------------------------------------------------------------------------------------------------------------------
// BY-W-01: a decrease is scheduled, not applied — the restore that follows must not be called "no change"

test('BY-W-01: after a decrease the restore is refused as a baseline conflict, not called "already at the requested value"; the run says the decrease is scheduled', async () => {
    const p = makePlatform({ delayDecrease: true, rows: [row(1, { cos_ratio: 25, cos_info: { ...row(1).cos_info, cos_ratio: 25 } })] });
    const first = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '8', '--from', '25', '--execute'], p));
    assert.equal(item(first, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(first.json().restore, [{ targetId: pid(1), to: '25', from: '8' }]);
    assert.match(first.json().scheduledDecrease, /a decrease takes effect at 00:00 the next day.*cannot cancel it.*refused as a baseline conflict/);
    assert.match(first.out, /scheduledDecrease/);
    assert.match(item(first, pid(1)).detail, /a later read still shows the previous value/);
    // the documented restore, as the agreement the result offers: the row still reads 25, the approved baseline is 8
    const back = tmpFile({ targets: first.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) });
    const before = posts(p).length;
    const undone = closed(await go('promotion-cos-ratio', ['--agreement', back, '--execute'], p));
    assert.equal(item(undone, pid(1)).outcome, 'STATE_CONFLICT', 'not NO_CHANGE_NEEDED: the row shows 25 because the decrease has not been applied yet');
    assert.match(item(undone, pid(1)).detail, /approved baseline was 8, but this target currently reads 25/);
    assert.equal(posts(p).length, before, 'nothing was sent');
    assert.equal(undone.json().platformWrites, 0);
    assert.equal(undone.code, 1);
    // the same in a preview: shown as a conflict, exit 0, nothing sent
    const preview = closed(await go('promotion-cos-ratio', ['--agreement', back], p));
    assert.equal(item(preview, pid(1)).outcome, 'STATE_CONFLICT');
    assert.equal(preview.code, 0);
    // without an approved baseline the value equals the row and there is nothing to send: unchanged behaviour
    const plain = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
    assert.equal(item(plain, pid(1)).outcome, 'NO_CHANGE_NEEDED');
    // a decrease that applied at once is undone by its own restore, from the value it wrote
    const now = makePlatform({ rows: [row(1, { cos_ratio: 25, cos_info: { ...row(1).cos_info, cos_ratio: 25 } })] });
    const down = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '8', '--from', '25', '--execute'], now));
    assert.equal(item(down, pid(1)).outcome, 'VERIFIED_SUCCESS');
    const undo = closed(await go('promotion-cos-ratio', ['--agreement', tmpFile({ targets: down.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })) }), '--execute'], now));
    assert.equal(item(undo, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(held(now, pid(1)).cos_ratio, 25);
    // the restore of an INCREASE is a decrease: the warning is on that run's preview
    const up = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '9'], makePlatform({ rows: [row(1, { cos_ratio: 25, cos_info: { ...row(1).cos_info, cos_ratio: 25 } })] })));
    assert.match(item(up, pid(1)).detail, /A decrease takes effect at 00:00 the next day.*cannot be cancelled with this command/);
    assert.match(up.json().scheduledDecrease, /00:00/);
    const raise = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '40'], makePlatform()));
    assert.equal(raise.json().scheduledDecrease, undefined, 'an increase schedules nothing');
});

// ---------------------------------------------------------------------------------------------------------------------
// F4: a commission the command would refuse cannot be part of a restore

test('F4: a row whose current commission is outside 1-50 is blocked (its restore could not be replayed); the page\'s low-commission minimum is shown, never enforced', async () => {
    for (const cos of [0, 51, 60]) {
        const p = makePlatform({ rows: [row(1, { cos_ratio: cos, cos_info: { ...row(1).cos_info, cos_ratio: cos } })] });
        const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '10', '--execute'], p));
        assert.equal(item(r, pid(1)).outcome, 'FAILED', `cos_ratio ${cos}`);
        assert.equal(item(r, pid(1)).notSent, true);
        assert.match(item(r, pid(1)).detail, new RegExp(`current commission \\(${cos}\\) is not a whole number from 1 to 50.*could not be put back with it`));
        assert.equal(p.writes.length, 0);
    }
    // 1 and 50 are fine: their restore is a value this command takes
    for (const cos of [1, 50]) {
        const p = makePlatform({ rows: [row(1, { cos_ratio: cos, cos_info: { ...row(1).cos_info, cos_ratio: cos } })] });
        const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', cos === 1 ? '10' : '24', '--execute'], p));
        assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS', `cos_ratio ${cos}`);
        const restore = r.json().restore[0];
        assert.doesNotThrow(() => tmpFile({ targets: [{ id: restore.targetId, to: restore.to, from: restore.from }] }));
        const again = closed(await go('promotion-cos-ratio', ['--agreement', tmpFile({ targets: [{ id: restore.targetId, to: restore.to, from: restore.from }] })], makePlatform({ rows: [row(1, { cos_ratio: Number(restore.from), cos_info: { ...row(1).cos_info, cos_ratio: Number(restore.from) } })] })));
        assert.equal(again.code, 0, again.err);
    }
    // the low-commission minimum is only shown
    const low = makePlatform({ rows: [row(1, { low_cos_limit_info: { has_low_cos_strategy: true, low_cos_limit: 15, is_low_cos_all_strategy: true } })] });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '10'], low));
    assert.match(item(r, pid(1)).detail, /low-commission minimum is 15: the page rejects a lower commission while the shop is in its low-commission period; this command does not check that/);
    assert.equal(item(r, pid(1)).blocked, false);
    const fine = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '24'], low));
    assert.doesNotMatch(item(fine, pid(1)).detail, /low-commission/);
    assert.match(cosRatio.help, /the page also enforces|Not enforced here/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The reads of the write flow

test('readPromotionRows: `complete` is true only when the answer holds every row of its own total — a partial answer proves no absence', async () => {
    const { readPromotionRows } = await import('../src/commands/buyin/promotion-write-common.mjs');
    const t = (rows, total) => ({ request: async (req) => ({ sent: true, status: 200, responseURL: req.url, contentType: 'application/json', text: JSON.stringify({ st: 0, code: 0, msg: '', data: rows, total, extra: {} }), headerNames: [], iframeXhrNative: null }) });
    const whole = await readPromotionRows(t([row(1)], 1), [pid(1)]);
    assert.equal(whole.complete, true);
    const empty = await readPromotionRows(t([], 0), [pid(2)]);
    assert.equal(empty.complete, true);
    assert.equal(empty.byProduct.size, 0);
    const partial = await readPromotionRows(t([row(1)], 40), [pid(2)]);
    assert.equal(partial.complete, false);
    assert.equal(partial.byProduct.size, 0);
    assert.equal(partial.total, 40);
});

// ---------------------------------------------------------------------------------------------------------------------
// The row reader and the watched fields

test('stateOf: the double commission\'s second value (cos_info.cos_ratio_ad) is null when absent and must be a whole number when present — a text, a fraction or a boolean is SCHEMA_MISMATCH', async () => {
    assert.equal(stateOf(row(1), 0, 'x').cosRatioAd, null, 'no captured row has one');
    assert.equal(stateOf(dualRow(1, 28), 0, 'x').cosRatioAd, 28);
    assert.equal(stateOf(dualRow(1, 0), 0, 'x').cosRatioAd, 0, 'a real zero stays 0');
    const nulled = dualRow(1, 28);
    nulled.cos_info.cos_ratio_ad = null;
    assert.equal(stateOf(nulled, 0, 'x').cosRatioAd, null, 'null reads as absent (the page reads it by truthiness)');
    for (const bad of ['28', 28.5, true, {}, []]) {
        assert.throws(() => stateOf(dualRow(1, bad), 0, 'x'), (e) => e.code === 'SCHEMA_MISMATCH' && /cos_info\.cos_ratio_ad/.test(e.message), JSON.stringify(bad));
    }
    // through a command: the read stops the run before any write
    const p = makePlatform({ rows: [dualRow(1, '28')] });
    const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--ad-to', '30', '--execute'], p));
    assert.equal(r.code, 1);
    assert.match(r.err, /\[SCHEMA_MISMATCH\].*cos_info\.cos_ratio_ad/);
    assert.equal(p.writes.length, 0);
});

test('promotion-cos-ratio watches what it was not asked to change — a status, a pending close or a strategy that moved with the commission is CHANGED_WITH_SIDE_EFFECT, not a clean success', async () => {
    for (const [label, side, re] of [
        ['a close became pending', (st) => { st.rows[0].is_next_day_close = true; }, /isNextDayClose: false -> true/],
        ['the status moved', (st) => { st.rows[0].status = 3; }, /status: 2 -> 3/],
        ['another strategy', (st) => { st.rows[0].strategy_id = strat(9); }, /strategyId: 3000000000000000001 -> 3000000000000000009/],
        ['the commission type changed', (st) => { st.rows[0].cos_info.all_cos_ratio_type = 3; }, /cosRatioType: 1 -> 3/],
    ]) {
        const p = makePlatform({ afterWrite: (st) => { side(st); } });
        const r = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], p));
        assert.equal(item(r, pid(1)).outcome, 'CHANGED_WITH_SIDE_EFFECT', label);
        assert.match(item(r, pid(1)).detail, re, label);
        assert.equal(r.code, 1, label);
    }
    // nothing moved: the clean success says which fields were checked
    const clean = closed(await go('promotion-cos-ratio', ['--id', pid(1), '--to', '25', '--execute'], makePlatform()));
    assert.equal(item(clean, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(clean, pid(1)).detail, /Checked unchanged: status, promotionId, strategyId, cosRatioType, isNextDayClose, isOneDayClose/);
});

// ---------------------------------------------------------------------------------------------------------------------
// Every write command of the family runs the identity precheck first (the minimal arguments are what test/identity-guard.test.mjs needs in MIN_ARGS)

test('every promotion write command: given an expectation and another login it sends the identity request and NOTHING else (exit 79), whatever its own options', async () => {
    const ALL = {
        'promotion-cos-ratio': [cosRatio, ['--id', '1000000000000000001', '--to', '25']], 'promotion-close': [closeCmd, ['--id', '1000000000000000001']],
        'promotion-recover': [recoverCmd, ['--id', '1000000000000000001']], 'promotion-open': [openCmd, ['--id', '1000000000000000001']],
        'promotion-delete': [deleteCmd, ['--id', '1000000000000000001']], 'promotion-create': [createCmd, ['--id', '1000000000000000001']],
        'promotion-strategy-create': [strategyCreateCmd, ['--id', '1000000000000000001', '--to', '30']], 'promotion-auto-launch': [autoLaunchCmd, ['--to', 'off']],
        'promotion-auto-recover': [autoRecoverCmd, ['--to', 'on']],
    };
    for (const [name, [mod, args]] of Object.entries(ALL)) {
        for (const execute of [[], ['--execute']]) {
            const p = makePlatform({ shop: '9100000000000002' });
            const r = closed(await run(name, mod, [...args, ...execute, '--expect-shop-id', SHOP], p));
            assert.equal(r.code, 79, `${name} ${execute.join('')}: ${r.err}`);
            assert.deepEqual(p.log, ['GET /index/getUser'], name);
            assert.equal(p.writes.length, 0, name);
        }
    }
});

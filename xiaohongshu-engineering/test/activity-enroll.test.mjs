// `activity-enroll` (the 活动报名 long task, for one SKU or item) against a simulated platform whose answers have the shapes real reads of one account showed on 2026-10-13 (the
// sub-activity with its form_config, seller_guarantee, pool-item with item_ids, product_sku, price_requirement, the empty registered list, protocol_info) — every value invented.
// Asserted: the request is the page's (snake_case long task, the row, the headers), the page's gates stop the run BEFORE anything is sent (each one, with its reason), the agreement is
// never signed on the way, the continue flags never leave, one submit only, the task is followed with reads, and the registered row decides the result.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    ENROLL_REFUSED_WHY, ENROLL_STATUS, ENROLL_TYPES, GUARANTEE_NAMES, GUARANTEE_TYPES, GUARANTEE_VALUE, SUB_ACTIVITY_NAMES, checkId, checkPlanNumber, continueFlagProblem, dialogOfAnswer,
    enrollExtraProblem, fenToYuan,
    parseFormConfig, parseGuarantee, parsePoolItem, parsePriceRequirements, parseProductSkus, parseProtocolInfo, parseRegisteredRows, parseStock, parseSubActivity, parseYuan,
    priceRequirementProblem, statusName, yuanToFen,
} from '../src/ark/activity-enroll-common.mjs';
import { snakeKey } from '../src/ark/wire-case.mjs';
import { XhsError } from '../src/errors.mjs';
import {
    enrollBody, enrollRow, judgeForm, judgeGuaranteeGate, judgePoolItem, judgeProtocolGate, judgeRegistered, judgeSku, judgeSubActivity, observedState, priceProblem, requestedState, stockProblem,
} from '../src/ark/activity-enroll.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/activity-enroll.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, session, usage } from './support/http-harness.mjs';
import { HttpTransport } from '../src/http.mjs';
import { dryExecute } from '../tools/dry-execute.mjs';

const SHAPES = JSON.parse(fs.readFileSync(new URL('./fixtures/activity-enroll-shapes.json', import.meta.url), 'utf8'));
const ACT = 'act-000000000000000000001';
const SUB = 'sub-000000000000000000001';
const ITEM = 'item-0000000000000000000001';
const SKU = 'sku-00000000000000000000001';
const NOW_SEC = Math.floor(new Date('2026-10-08T06:35:50Z').getTime() / 1000);
const DAY = 86400;
const PREFIX = '/api/edith/campaign';
const SUBMIT = '/api/edith/long_task/task/submit';
const DETAIL = '/api/edith/long_task/task/detail';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const CLEAN = { 'activity-id': ACT, 'sub-activity-id': SUB, 'item-id': ITEM, 'sku-id': SKU };

// ── the simulated platform ──

const subDetail = (over = {}, form = SHAPES.formConfig.priceForm) => ({
    activity_id: ACT, activity_type: 1, entry_start_time: NOW_SEC - 5 * DAY, entry_end_time: NOW_SEC + 30 * DAY, form_config: JSON.stringify(form), icon: 'x', id: SUB, introduction: 'x',
    item_pool_id: 7, limit_amount: 0, lock_stock: false, min_stock: 0, name: '限时特价（示例）', only_item: false, promotion_group_ids: ['g1'], recommend_note: false,
    remainder_item_amount: 0, require_note: false, require_watermark: false, sku_count: 0, start_time: NOW_SEC + 40 * DAY, end_time: NOW_SEC + 50 * DAY, target_count: 0, target_type: 1, up_to_standard: true,
    ...over,
});
const skuRow = (over = {}) => ({ ...SHAPES.productSku, sku_id: SKU, item_id: ITEM, name: 'PRIVATE-SKU-NAME', ...over });
const registeredRow = (over = {}) => ({
    target_id: SKU, status: 2, activity_price: 100.5, activity_stock: 0, form_value: JSON.stringify({ sku_id: SKU }),
    sku_target_info: JSON.stringify({ sku_name: 'PRIVATE-SKU-NAME', sku_id: SKU }), item_target_info: JSON.stringify({ item_name: 'PRIVATE-ITEM-NAME' }), ...over,
});

/**
 * One sub-activity and one item with one SKU. `effect` applies the submitted enrolment (default: a registered row at the submitted price); `taskAnswers` are what the task detail says on
 * successive reads (the last repeats); `lag` makes the registered list show the old state for that many reads after the submit.
 */
function platform({
    sub, form, guarantee = SHAPES.guarantee, protocol = { has_signed: true, protocol_info: { protocol_content: '<p>x</p>' } }, pool, skus, requirement = null, registered = [],
    submit, taskAnswers, effect, lag = 0, otherRows = [],
} = {}) {
    const st = { subs: [], submits: [], polls: 0, registered: registered.map((r) => ({ ...r })), stale: 0, old: null, requirementReads: 0 };
    const answers = taskAnswers ?? [{ status: 3, result: { success: true, msg: 'Finished', extra_json: '{"successCount":1,"failCount":0}' } }];
    const handler = (r) => {
        if (r.pathname === `${PREFIX}/sub_activity/${SUB}`) return ok(sub ?? subDetail({}, form));
        if (r.pathname === `${PREFIX}/sub_activity/${SUB}/seller_guarantee`) return ok(guarantee);
        if (r.pathname === `${PREFIX}/protocol_info`) return ok(protocol);
        if (r.pathname === `${PREFIX}/sub_activity/${SUB}/pool-item`) {
            if (pool !== undefined) return ok(pool);
            const wanted = r.body.item_ids ?? [];
            return wanted.includes(ITEM) ? ok({ total: 1, items: [{ ...SHAPES.poolItem, item_id: ITEM }] }) : ok({ total: 0 });
        }
        if (r.pathname === `${PREFIX}/product_sku`) return ok({ skus: skus ?? [skuRow()], total: (skus ?? [skuRow()]).length });
        if (r.pathname === `${PREFIX}/sub_activity/${SUB}/sku/${SKU}/price_requirement`) { st.requirementReads += 1; return ok(requirement); }
        if (r.pathname === `${PREFIX}/search-signup-target`) {
            const shown = st.stale > 0 ? st.old : st.registered;
            if (st.stale > 0) st.stale -= 1;
            const all = [...shown, ...otherRows];
            return all.length ? ok({ total: all.length, targets: all }) : ok({ total: 0 });
        }
        if (r.pathname === SUBMIT) {
            st.submits.push({ body: r.body, rawBody: r.rawBody, headers: r.headers });
            const row = r.body.input.extra.data_list[0];
            if (effect) effect(st, r.body);
            else {
                st.old = st.registered.map((x) => ({ ...x }));
                st.stale = lag;
                st.registered.push(registeredRow({ target_id: row.sku_id ?? row.item_id, activity_price: row.activity_price ?? null, activity_stock: row.activity_stock ?? 0 }));
            }
            return submit !== undefined ? submit : ok({ task_id: 'T1' });
        }
        if (r.pathname === DETAIL) {
            const a = answers[Math.min(st.polls, answers.length - 1)];
            st.polls += 1;
            return ok({ task: { id: 'T1', ...a } });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}

const transportOf = (handler) => () => new HttpTransport({
    session, note: () => {},
    send: async (r) => {
        const u = new URL(r.url);
        const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) };
        return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
    },
});

const run = async (opts, cfg, ctxOver = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    Object.assign(h.ctx, ctxOver);
    const out = await cmd.run({ ...CLEAN, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st, it: out.result.items?.[0] };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);
const SEND_SEQ = [
    `GET campaign/sub_activity/${SUB}`, `GET campaign/sub_activity/${SUB}/seller_guarantee`, `POST campaign/sub_activity/${SUB}/pool-item`, 'GET campaign/product_sku',
    `GET campaign/sub_activity/${SUB}/sku/${SKU}/price_requirement`, 'POST campaign/search-signup-target',
];

// ════════ the pure parts ════════

test('ids, amounts and counts: ids as the platform issues them; 元 with at most two decimals and above 0; 分 by digits, no float; a stock of whole pieces above 0', () => {
    assert.equal(checkId(` ${ITEM} `, 'item-id'), ITEM);
    for (const bad of [undefined, '', 'a b', 'ab', '../x', 'x'.repeat(65), 7]) assert.throws(() => checkId(bad, 'item-id'), usage, String(bad));
    assert.deepEqual(parseYuan('100.5', '--price'), { text: '100.5', number: 100.5, fen: 10050 });
    assert.equal(parseYuan('0.01', '--price').fen, 1);
    assert.equal(parseYuan('99999999', '--price').fen, 9999999900);
    for (const bad of ['0', '0.00', '-1', '1.234', '1e3', '', 'abc', '.5', '5.', ' ', undefined]) assert.throws(() => parseYuan(bad, '--price'), usage, String(bad));
    assert.equal(yuanToFen('12.3'), 1230);
    assert.equal(yuanToFen('0.07'), 7);
    assert.equal(yuanToFen('19.99'), 1999);
    assert.equal(fenToYuan(1230), '12.3');
    assert.equal(fenToYuan(1000), '10');
    assert.equal(fenToYuan(1), '0.01');
    assert.equal(parseStock('12', '--stock'), 12);
    for (const bad of ['0', '-1', '1.5', 'a', '', undefined, '1000000000']) assert.throws(() => parseStock(bad, '--stock'), usage, String(bad));
});

test('the continue / bypass flags are found at any depth, in snake or camel spelling and inside a JSON text; ordinary keys are not flags', () => {
    for (const body of [{ confirm_delivery: false }, { confirmDelivery: true }, { a: { ignore_warning: 1 } }, { a: [{ skipCheck: 1 }] }, { force: true }, { bypassExpressNoVerification: 1 },
        { form_value: '{"ignore_notice":1}' }, { auto_submit: true }, { autoSubmit: true }]) {
        assert.match(continueFlagProblem(body), /continue anyway/, JSON.stringify(body));
    }
    for (const body of [{ activity_price: 1, sku_id: 'x' }, { form_value: '{"sku_id":"x"}' }, { task_name: 'batch_create_campaign_items', input: { extra: {} } }, { name: 'forceful' }, { x: 'confirm' }]) {
        assert.equal(continueFlagProblem(body), null, JSON.stringify(body));
    }
});

test('parseSubActivity: the fields an enrolment is judged by, strict; an id that is not the one asked for or a missing flag is a changed answer; no id at all is NOT_FOUND', () => {
    const s = parseSubActivity(subDetail(), SUB);
    assert.deepEqual([s.id, s.activityId, s.activityType, s.upToStandard, s.lockStock, s.limitAmount, s.remainderItemAmount, s.onlyItem, s.hasProtocol], [SUB, ACT, 1, true, false, 0, 0, false, false]);
    assert.equal(s.formConfigText, JSON.stringify(SHAPES.formConfig.priceForm));
    assert.equal(parseSubActivity(subDetail({ protocol_info: { protocol_content: 'x' } }), SUB).hasProtocol, true);
    assert.equal(parseSubActivity(subDetail({ form_config: '' }), SUB).formConfigText, null);
    assert.throws(() => parseSubActivity(subDetail({ id: 'other-000000' }), SUB), mismatch);
    assert.throws(() => parseSubActivity({ ...subDetail(), id: undefined }, SUB), (e) => e.code === 'NOT_FOUND');
    for (const [k, v] of [['activity_id', 5], ['activity_type', '1'], ['entry_start_time', null], ['entry_end_time', 'x'], ['up_to_standard', 'yes'], ['lock_stock', undefined], ['limit_amount', null], ['remainder_item_amount', '0'], ['only_item', 0]]) {
        assert.throws(() => parseSubActivity({ ...subDetail(), [k]: v }, SUB), mismatch, k);
    }
    assert.throws(() => parseSubActivity(null, SUB), mismatch);
    assert.throws(() => parseSubActivity(subDetail({ entry_start_time: NOW_SEC, entry_end_time: NOW_SEC - 1 }), SUB), mismatch);
});

test('parseFormConfig: the real price form is the sku_id table with one editable InputNumber column; the picker form has none; forms the tool does not fill say why', () => {
    const price = parseFormConfig(JSON.stringify(SHAPES.formConfig.priceForm));
    assert.deepEqual([price.primary, price.excelType, price.unsupported], ['sku_id', 1, null]);
    assert.deepEqual(price.editable.map((f) => [f.key, f.field, f.component, f.required, f.minimum, f.maximum]), [['activityPrice', 'activity_price', 'InputNumber', true, 0.01, 99999999]]);
    assert.deepEqual(price.formList.map((f) => [f.key, f.type, f.required]), [['sku_id', 'STRING', true], ['activity_price', 'DOUBLE', true]]);
    const picker = parseFormConfig(JSON.stringify(SHAPES.formConfig.pickerForm));
    assert.deepEqual([picker.primary, picker.editable, picker.unsupported], ['sku_id', [], null]);
    const clone = (f) => JSON.parse(JSON.stringify(f));
    const item = clone(SHAPES.formConfig.pickerForm);
    item.extends.primary = 'item_id';
    assert.deepEqual([parseFormConfig(JSON.stringify(item)).primary, parseFormConfig(JSON.stringify(item)).excelType], ['item_id', 2]);
    const other = clone(SHAPES.formConfig.pickerForm);
    other.extends.primary = 'seller_id';
    assert.match(parseFormConfig(JSON.stringify(other)).unsupported, /primary key is "seller_id"/);
    const cols = (f) => f.schema.properties.array.items.properties;
    const upload = clone(SHAPES.formConfig.priceForm);
    cols(upload).column4.properties.activityPrice['x-component'] = 'Upload';
    assert.match(parseFormConfig(JSON.stringify(upload)).unsupported, /only InputNumber fields are built/);
    const validator = clone(SHAPES.formConfig.priceForm);
    cols(validator).column4.properties.activityPrice['x-validator'].validateBrandNewThing = true;
    assert.match(parseFormConfig(JSON.stringify(validator)).unsupported, /validators this tool does not reproduce: validateBrandNewThing/);
    const nested = clone(SHAPES.formConfig.priceForm);
    cols(nested).column4.properties.activityPrice.properties = { inner: { type: 'string', 'x-component': 'Input' } };
    assert.match(parseFormConfig(JSON.stringify(nested)).unsupported, /nested fields/);
    const layout = clone(SHAPES.formConfig.priceForm);
    layout.schema.properties = { object: { type: 'void', 'x-decorator': 'FormLayout', properties: {} } };
    assert.match(parseFormConfig(JSON.stringify(layout)).unsupported, /not the one-table form/);
    const two = clone(SHAPES.formConfig.priceForm);
    two.schema.properties.second = { type: 'array', 'x-component': 'ArrayTable' };
    assert.match(parseFormConfig(JSON.stringify(two)).unsupported, /not the one-table form/);
    for (const bad of ['{', '[]', '{"schema":{},"extends":null}', JSON.stringify({ schema: { properties: {} }, extends: { primary: 'sku_id' } })]) assert.throws(() => parseFormConfig(bad), mismatch, bad);
});

test('parseProtocolInfo / parseGuarantee / parseProductSkus / parsePoolItem / parsePriceRequirements / parseRegisteredRows read the real shapes and refuse the rest', () => {
    const p = parseProtocolInfo(SHAPES.protocolInfoUnsigned);
    assert.deepEqual([p.hasSigned, p.contentLength > 0, p.contentDigest.length, p.signTime], [false, true, 12, null]);
    assert.equal(parseProtocolInfo({ has_signed: true, sign_time: 1790000000 }).signTime, 1790000000);
    assert.equal(parseProtocolInfo({ hasSigned: false }).hasSigned, false);
    for (const bad of [null, {}, { has_signed: 'false' }, { has_signed: true, protocol_info: 'x' }, { has_signed: true, protocol_info: { protocol_content: 5 } }]) assert.throws(() => parseProtocolInfo(bad), mismatch, JSON.stringify(bad));

    const g = parseGuarantee(SHAPES.guarantee);
    assert.deepEqual([g.verify, g.requirements.length, g.requirements[0].type, g.requirements[0].name, g.requirements[0].shown, g.requirements[0].feeFen], [false, 1, 19, '运费宝', false, 150]);
    const must = parseGuarantee({ verify: true, guarantee_requirements: [{ value: 2, type: 11, up_to_standard: false }, { value: 1, type: 23, up_to_standard: true, extra_info: '' }] });
    assert.deepEqual(must.requirements.map((r) => [r.type, r.required, r.shown, r.upToStandard]), [[11, true, true, false], [23, false, true, true]]);
    for (const bad of [null, { verify: 'no', guarantee_requirements: [] }, { verify: false }, { verify: false, guarantee_requirements: [{ type: 5, value: 1, up_to_standard: true }] },
        { verify: false, guarantee_requirements: [{ type: 11, value: 3, up_to_standard: true }] }, { verify: false, guarantee_requirements: [{ type: 11, value: 1 }] },
        { verify: false, guarantee_requirements: [{ type: 19, value: 1, up_to_standard: false, extra_info: '{nope' }] }]) assert.throws(() => parseGuarantee(bad), mismatch, JSON.stringify(bad));

    const skus = parseProductSkus({ skus: [skuRow()], total: 1 }, ITEM);
    assert.deepEqual([skus[0].skuId, skus[0].price, skus[0].activityValidatePrice, skus[0].signUp, skus[0].canCover, skus[0].stock], [SKU, 160, 136, false, true, 88]);
    assert.equal(parseProductSkus({ skus: [skuRow({ activity_validate_price: undefined })], total: 1 }, ITEM)[0].activityValidatePrice, null);
    for (const bad of [{ skus: [skuRow()] }, { skus: [skuRow()], total: 2 }, { skus: [skuRow({ item_id: 'other-item-0001' })], total: 1 }, { skus: [skuRow({ sign_up: 'no' })], total: 1 },
        { skus: [skuRow({ can_cover: undefined })], total: 1 }, { skus: [skuRow({ price: '160' })], total: 1 }, { skus: [skuRow({ activity_validate_price: 'x' })], total: 1 }, { skus: [skuRow({ sku_id: 5 })], total: 1 }, null]) {
        assert.throws(() => parseProductSkus(bad, ITEM), mismatch, JSON.stringify(bad));
    }

    assert.equal(parsePoolItem({ total: 0 }, ITEM), null, 'the list is absent next to a total of 0 (seen live)');
    assert.equal(parsePoolItem({ total: 0, items: [] }, ITEM), null);
    assert.deepEqual(parsePoolItem({ total: 1, items: [{ ...SHAPES.poolItem, item_id: ITEM }] }, ITEM), { itemId: ITEM, canCover: true, signUp: false, itemStatus: 1 });
    for (const bad of [null, { items: [] }, { total: 2 }, { total: 1, items: 'x' }, { total: 1, items: [{ item_id: 'someone-else-1' }] }, { total: 1, items: [5] }]) assert.throws(() => parsePoolItem(bad, ITEM), mismatch, JSON.stringify(bad));

    assert.deepEqual(parsePriceRequirements(null), [], 'data: null is "no requirement" (seen live)');
    assert.deepEqual(parsePriceRequirements({ requirements: [] }), []);
    assert.deepEqual(parsePriceRequirements({ requirements: [{ relationType: 0, desc: 'd', priceCompareInfos: [{ comparePrice: 12000, relationType: 5 }] }] }),
        [{ relation: 'AND', desc: 'd', compares: [{ relationType: 5, comparePriceFen: 12000 }] }]);
    for (const bad of ['x', { requirements: 'x' }, { requirements: [{ relationType: 7, priceCompareInfos: [] }] }, { requirements: [{ relationType: 0 }] },
        { requirements: [{ relationType: 0, priceCompareInfos: [{ comparePrice: 'x', relationType: 5 }] }] }, { requirements: [{ relationType: 0, priceCompareInfos: [{ comparePrice: 100, relationType: 9 }] }] }]) {
        assert.throws(() => parsePriceRequirements(bad), mismatch, JSON.stringify(bad));
    }

    assert.deepEqual(parseRegisteredRows({ total: 0 }, SKU), { total: 0, listed: 0, rows: [] });
    const reg = parseRegisteredRows({ total: 2, targets: [registeredRow({ status: 3, activity_price: '88.00' }), registeredRow({ target_id: 'another-sku-0001' })] }, SKU);
    assert.deepEqual([reg.total, reg.listed, reg.rows.length, reg.rows[0].status, reg.rows[0].activityPrice, reg.rows[0].formValue], [2, 2, 1, 3, 88, { sku_id: SKU }]);
    assert.equal(parseRegisteredRows({ total: 1, targets: [{ targetId: SKU, status: 8, activityPrice: 5, activityStock: 3 }] }, SKU).rows[0].activityStock, 3, 'the page\'s camelCase spelling is read too');
    for (const bad of [null, { targets: [] }, { total: 3 }, { total: 1, targets: 'x' }, { total: 1, targets: [5] }, { total: 1, targets: [{ status: 2 }] }, { total: 1, targets: [{ target_id: SKU, status: 'x' }] }]) {
        assert.throws(() => parseRegisteredRows(bad, SKU), mismatch, JSON.stringify(bad));
    }
});

test('priceRequirementProblem: GT / GTE / LT / LTE / EQ against the typed price in 元 (comparePrice is 分), AND needs every comparison, OR any one; a violated group is named in the platform\'s words', () => {
    const g = (relation, ...compares) => ({ relation, desc: `rule ${relation}`, compares: compares.map(([relationType, comparePriceFen]) => ({ relationType, comparePriceFen })) });
    assert.equal(priceRequirementProblem([], 50), null);
    assert.equal(priceRequirementProblem([g('AND', [5, 10000])], 100), null, 'LTE: at most 100 元');
    assert.match(priceRequirementProblem([g('AND', [5, 10000])], 100.01), /rule AND/);
    assert.equal(priceRequirementProblem([g('AND', [4, 10000])], 99.99), null, 'LT');
    assert.notEqual(priceRequirementProblem([g('AND', [4, 10000])], 100), null);
    assert.equal(priceRequirementProblem([g('AND', [2, 10000])], 100.01), null, 'GT');
    assert.notEqual(priceRequirementProblem([g('AND', [2, 10000])], 100), null);
    assert.equal(priceRequirementProblem([g('AND', [3, 10000])], 100), null, 'GTE');
    assert.notEqual(priceRequirementProblem([g('AND', [3, 10000])], 99.99), null);
    assert.equal(priceRequirementProblem([g('AND', [6, 8850])], 88.5), null, 'EQ');
    assert.notEqual(priceRequirementProblem([g('AND', [6, 8850])], 88.51), null);
    assert.equal(priceRequirementProblem([g('AND', [3, 5000], [5, 10000])], 70), null, 'AND: both');
    assert.notEqual(priceRequirementProblem([g('AND', [3, 5000], [5, 10000])], 120), null);
    assert.equal(priceRequirementProblem([g('OR', [4, 5000], [2, 20000])], 300), null, 'OR: one is enough');
    assert.notEqual(priceRequirementProblem([g('OR', [4, 5000], [2, 20000])], 100), null);
    assert.equal(priceRequirementProblem([g('AND', [5, 10000]), g('AND', [3, 9000])], 96), null, 'two groups, both held');
    assert.match(priceRequirementProblem([g('AND', [5, 10000]), g('AND', [3, 9000])], 80), /rule AND/);
});

test('the page\'s gates, one by one: judgeSubActivity (activity, type, window, standing, quota, form, primary key) → a reason, never a guess', () => {
    const sub = parseSubActivity(subDetail(), SUB);
    const form = parseFormConfig(JSON.stringify(SHAPES.formConfig.priceForm));
    const want = { activityId: ACT, itemId: ITEM, skuId: SKU };
    const judge = (over = {}, w = want, f = form, now = NOW_SEC) => judgeSubActivity({ sub: { ...sub, ...over }, want: w, nowSec: now, form: f });
    assert.deepEqual(judge(), { ok: true });
    assert.match(judge({ activityId: 'other-activity-1' }).conflict, /belongs to activity other-activity-1/);
    for (const t of [2, 16, 17, 25, 29, 31, 34, 35, 36, 99]) assert.match(judge({ activityType: t }).conflict, /本命令不支持这种活动类型/, `type ${t}`);
    assert.match(judge({ activityType: 2 }).conflict, /价格风险检查/);
    assert.match(judge({ activityType: 34 }).conflict, /activity-sign --what protocol|协议/);
    for (const t of ENROLL_TYPES) assert.equal(judge({ activityType: t }).ok, true, `type ${t}`);
    assert.match(judge({}, want, form, sub.entryStart - 1).conflict, /报名未开始/);
    assert.match(judge({}, want, form, sub.entryEnd + 1).conflict, /报名已结束/);
    assert.equal(judge({}, want, form, sub.entryStart).ok, true);
    assert.equal(judge({}, want, form, sub.entryEnd).ok, true);
    assert.match(judge({ upToStandard: false }).conflict, /店铺未达标/);
    assert.match(judge({ limitAmount: 10, remainderItemAmount: 0 }).conflict, /名额已用完/);
    assert.equal(judge({ limitAmount: 10, remainderItemAmount: 3 }).ok, true);
    assert.equal(judge({ limitAmount: 0, remainderItemAmount: 0 }).ok, true, 'limit 0 is unlimited');
    assert.match(judge({}, want, null).conflict, /没有 form_config/);
    assert.match(judge({}, want, { ...form, unsupported: 'something' }).conflict, /不复现这个子活动的表单：something/);
    assert.match(judge({}, { ...want, skuId: null }, form).conflict, /按规格（sku_id）报名/);
    assert.match(judge({ onlyItem: true }, want, { ...form, primary: 'item_id', excelType: 2 }).conflict, /按商品（item_id）报名/);
    assert.match(judge({ onlyItem: true }, { ...want, skuId: null }, { ...form, primary: 'item_id', excelType: 2 }).conflict, /按商品报名且表单带可填的列/);
    assert.equal(judge({ onlyItem: true }, { ...want, skuId: null }, { ...form, primary: 'item_id', excelType: 2, editable: [] }).ok, true);
    // the page picks items when only_item is true: a form that says the other thing is refused, in both directions
    assert.match(judge({ onlyItem: true }, want, form).conflict, /only_item 是 true，而表单按 sku_id 报名/);
    assert.match(judge({ onlyItem: false }, { ...want, skuId: null }, { ...form, primary: 'item_id', excelType: 2, editable: [] }).conflict, /only_item 是 false，而表单按 item_id 报名/);
});

test('judgeForm: a price column needs --price, no price column refuses --price, the stock column likewise; other editable columns come from --form-json typed as the form list says; unknown keys are refused', () => {
    const base = parseFormConfig(JSON.stringify(SHAPES.formConfig.priceForm));
    const price = parseYuan('100', '--price');
    const o = (over = {}) => ({ price: null, stock: null, fields: null, ...over });
    assert.equal(judgeForm({ form: base, options: o({ price }) }).ok, true);
    assert.match(judgeForm({ form: base, options: o() }).conflict, /提报价.*--price/);
    assert.match(judgeForm({ form: base, options: o({ price, stock: 5 }) }).conflict, /没有「活动库存」列/);
    const picker = parseFormConfig(JSON.stringify(SHAPES.formConfig.pickerForm));
    assert.equal(judgeForm({ form: picker, options: o() }).ok, true);
    assert.match(judgeForm({ form: picker, options: o({ price }) }).conflict, /没有「提报价」列/);
    assert.match(judgeForm({ form: picker, options: o({ fields: { x_field: 'v' } }) }).conflict, /不是这个子活动表单的可填列/);
    const withStock = { ...base, editable: [...base.editable, { key: 'activityStock', field: 'activity_stock', component: 'InputNumber', required: true, minimum: null, maximum: null, validators: [] }] };
    assert.match(judgeForm({ form: withStock, options: o({ price }) }).conflict, /活动库存.*--stock/);
    assert.deepEqual(judgeForm({ form: withStock, options: o({ price, stock: 7 }) }).values.stock, 7);
    const custom = {
        ...base,
        formList: [...base.formList, { key: 'delivery_note', name: '备注', type: 'STRING', required: true }, { key: 'weight', name: '重量', type: 'DOUBLE', required: false }, { key: 'flag', name: 'f', type: 'BOOLEAN', required: false }],
        editable: [...base.editable, { key: 'deliveryNote', field: 'delivery_note', component: 'InputNumber', required: true, minimum: null, maximum: null, validators: [] },
            { key: 'weight', field: 'weight', component: 'InputNumber', required: false, minimum: null, maximum: null, validators: [] }, { key: 'flag', field: 'flag', component: 'InputNumber', required: false, minimum: null, maximum: null, validators: [] }],
    };
    assert.match(judgeForm({ form: custom, options: o({ price }) }).conflict, /要填 delivery_note/);
    const good = judgeForm({ form: custom, options: o({ price, fields: { delivery_note: 'hi', weight: 1.5 } }) });
    assert.deepEqual(good.values.fields, { delivery_note: 'hi', weight: 1.5 });
    assert.match(judgeForm({ form: custom, options: o({ price, fields: { delivery_note: 5 } }) }).conflict, /要是 非空文本/);
    assert.match(judgeForm({ form: custom, options: o({ price, fields: { delivery_note: 'x', weight: '1.5' } }) }).conflict, /要是 数字/);
    assert.match(judgeForm({ form: custom, options: o({ price, fields: { delivery_note: 'x', flag: true } }) }).conflict, /BOOLEAN 没有做/);
});

test('the other gates: guarantee verify, agreement, registrable item, SKU, price rules, stock, an existing registration', () => {
    const g = (over) => parseGuarantee({ verify: false, guarantee_requirements: [], ...over });
    assert.deepEqual(judgeGuaranteeGate({ guarantee: g({}), subActivityId: SUB }), { ok: true });
    const blocked = judgeGuaranteeGate({ guarantee: g({ verify: true, guarantee_requirements: [{ type: 23, value: 2, up_to_standard: false }, { type: 19, value: 1, up_to_standard: false }, { type: 11, value: 2, up_to_standard: true }] }), subActivityId: SUB });
    assert.match(blocked.conflict, /23 假一赔四（必须）、19 运费宝（可选）/);
    assert.match(blocked.conflict, new RegExp(`--sub-activity-id ${SUB} --types 23,19`));
    assert.match(judgeGuaranteeGate({ guarantee: g({ verify: true }), subActivityId: SUB }).conflict, /平台没有列出具体要开通的项/);

    const sub = (hasProtocol) => ({ ...parseSubActivity(subDetail(), SUB), hasProtocol });
    assert.deepEqual(judgeProtocolGate({ sub: sub(false), protocol: null }), { ok: true, required: false });
    assert.deepEqual(judgeProtocolGate({ sub: sub(true), protocol: { hasSigned: true } }), { ok: true, required: true });
    assert.match(judgeProtocolGate({ sub: sub(true), protocol: { hasSigned: false } }).conflict, new RegExp(`需要先签协议：xhs activity-sign --what protocol --activity-id ${ACT} --sub-activity-id ${SUB}`));
    assert.match(judgeProtocolGate({ sub: sub(true), protocol: null }).conflict, /协议状态没有读到/);

    const form = parseFormConfig(JSON.stringify(SHAPES.formConfig.priceForm));
    const want = { itemId: ITEM, skuId: SKU };
    assert.match(judgePoolItem({ pool: null, want, form }).conflict, /不在这个子活动的「符合报名条件的商品」里/);
    assert.match(judgePoolItem({ pool: { canCover: false, signUp: false }, want, form }).conflict, /不可报名/);
    assert.equal(judgePoolItem({ pool: { canCover: true, signUp: true }, want, form }).ok, true, 'item-level sign_up only matters when the item is the enrolled object');
    assert.match(judgePoolItem({ pool: { canCover: true, signUp: true }, want, form: { ...form, primary: 'item_id' } }).conflict, /已经在这个子活动里/);

    const skus = parseProductSkus({ skus: [skuRow(), skuRow({ sku_id: 'sku-other-000001', sign_up: true }), skuRow({ sku_id: 'sku-other-000002', can_cover: false })], total: 3 }, ITEM);
    assert.equal(judgeSku({ skus, want }).ok, true);
    assert.match(judgeSku({ skus, want: { ...want, skuId: 'sku-missing-0001' } }).conflict, /不在商品.*规格列表里/);
    assert.match(judgeSku({ skus, want: { ...want, skuId: 'sku-other-000001' } }).conflict, /已经在这个子活动里/);
    assert.match(judgeSku({ skus, want: { ...want, skuId: 'sku-other-000002' } }).conflict, /不可报名/);

});

test('price rules: the threshold when the SKU has one, the SKU\'s own price otherwise, the form\'s bounds first, the platform\'s requirement last; stock not above the SKU\'s', () => {
    const sku = (over = {}) => ({ price: 160, activityValidatePrice: 136, stock: 88, ...over });
    const field = { minimum: 0.01, maximum: 99999999 };
    const check = (text, o = {}) => priceProblem({ price: parseYuan(text, 'p'), field: o.field ?? field, sku: sku(o.sku), requirements: o.requirements ?? [] });
    assert.equal(check('136'), null);
    assert.match(check('136.01'), /报名价需小于等于价格准入门槛：136.01 元 > 136 元/);
    assert.equal(check('160', { sku: { activityValidatePrice: null } }), null, 'no threshold: up to the SKU\'s price');
    assert.match(check('160.01', { sku: { activityValidatePrice: null } }), /报名价不可大于商品原价：160.01 元 > 160 元/);
    assert.match(check('160.01', { sku: { activityValidatePrice: 0 } }), /报名价不可大于商品原价/, 'a threshold of 0 is no threshold (the page reads it as an empty value)');
    assert.match(check('0.5', { field: { minimum: 1, maximum: 100 } }), /数值应大于1，且小于100/);
    assert.match(check('150', { field: { minimum: 1, maximum: 100 }, sku: { activityValidatePrice: 500, price: 500 } }), /数值应大于1，且小于100/);
    const req = [{ relation: 'AND', desc: '不得低于 50 元', compares: [{ relationType: 3, comparePriceFen: 5000 }] }];
    assert.match(check('49.99', { requirements: req }), /不得低于 50 元/);
    assert.equal(check('50', { requirements: req }), null);
    assert.equal(stockProblem({ stock: 88, sku: sku() }), null, 'equal passes: the page errors on "greater than"');
    assert.match(stockProblem({ stock: 89, sku: sku() }), /活动库存需小于商品总库存：89 > 88/);
    assert.equal(stockProblem({ stock: 5, sku: sku({ stock: null }) }), null);
});

test('judgeRegistered: nothing live → go on; the same price and stock already accepted → at desired; anything else → a conflict naming the state; a cancelled row (6) does not count', () => {
    const row = (over = {}) => ({ targetId: SKU, status: 2, activityPrice: 100.5, activityStock: 0, formValue: null, ...over });
    assert.deepEqual(judgeRegistered({ rows: [], wantFen: 10050, wantStock: null }), { ok: true });
    assert.deepEqual(judgeRegistered({ rows: [row({ status: 6 })], wantFen: 10050, wantStock: null }), { ok: true });
    assert.equal(judgeRegistered({ rows: [row()], wantFen: 10050, wantStock: null }).atDesired, true);
    assert.equal(judgeRegistered({ rows: [row({ status: 3 })], wantFen: 10050, wantStock: null }).atDesired, true);
    assert.equal(judgeRegistered({ rows: [row({ activityStock: 9 })], wantFen: 10050, wantStock: 9 }).atDesired, true);
    const diff = judgeRegistered({ rows: [row({ activityPrice: 90 })], wantFen: 10050, wantStock: null });
    assert.match(diff.conflict, /已经报名过：状态 2 待审核，报名价 90 元/);
    assert.match(diff.conflict, /activity-edit.*activity-withdraw/);
    assert.match(judgeRegistered({ rows: [row({ status: 4 })], wantFen: 10050, wantStock: null }).conflict, /状态 4 审核驳回/, 'a rejected row is not "done"');
    assert.match(judgeRegistered({ rows: [row({ activityPrice: null })], wantFen: 10050, wantStock: null }).conflict, /价格读不出/);
    assert.match(judgeRegistered({ rows: [row(), row({ status: 3 })], wantFen: 10050, wantStock: null }).conflict, /共 2 行/);
    assert.match(judgeRegistered({ rows: [row({ activityStock: 3 })], wantFen: 10050, wantStock: 9 }).conflict, /活动库存 3/);
});

test('the rows and the body: the picker\'s row is {skuId | itemId}; the form\'s row has the promoted price, form_value as JSON text of the other fields then the primary key, then the key; wire keys are snake_case', () => {
    const price = parseYuan('100.5', 'p');
    const form = parseFormConfig(JSON.stringify(SHAPES.formConfig.priceForm));
    const picker = parseFormConfig(JSON.stringify(SHAPES.formConfig.pickerForm));
    assert.deepEqual(enrollRow({ form: picker, id: SKU, values: { price: null, stock: null, fields: {} } }), { skuId: SKU });
    assert.deepEqual(enrollRow({ form: { ...picker, primary: 'item_id' }, id: ITEM, values: { price: null, stock: null, fields: {} } }), { itemId: ITEM });
    const row = enrollRow({ form, id: SKU, values: { price, stock: null, fields: {} } });
    assert.deepEqual(row, { activityPrice: 100.5, formValue: JSON.stringify({ sku_id: SKU }), skuId: SKU });
    assert.deepEqual(Object.keys(row), ['activityPrice', 'formValue', 'skuId']);
    const withStock = { ...form, editable: [...form.editable, { key: 'activityStock', field: 'activity_stock' }, { key: 'weight', field: 'weight' }], formList: [...form.formList] };
    const wide = enrollRow({ form: withStock, id: SKU, values: { price, stock: 7, fields: { weight: 2.5 } } });
    assert.deepEqual(Object.keys(wide), ['activityPrice', 'activityStock', 'formValue', 'skuId']);
    assert.equal(wide.formValue, `{"weight":2.5,"sku_id":"${SKU}"}`);
    const body = enrollBody({ activityId: ACT, subActivityId: SUB, excelType: 1, row: wide });
    assert.deepEqual(Object.keys(body), ['task_name', 'module_name', 'input', 'subsystem_alias']);
    assert.deepEqual(body.input.extra, {
        activity_id: ACT, sub_activity_id: SUB, excel_type: 1, data_type: 2,
        data_list: [{ activity_price: 100.5, activity_stock: 7, form_value: `{"weight":2.5,"sku_id":"${SKU}"}`, sku_id: SKU }],
    });
    assert.deepEqual(requestedState({ price, stock: 7, fields: { weight: 2.5 } }), { enrolled: true, activityPriceFen: 10050, activityStock: 7, 'form.weight': 2.5 });
    assert.deepEqual(requestedState({ price: null, stock: null, fields: null }), { enrolled: true });
    assert.deepEqual(observedState({ row: null, price, stock: null, fields: {} }), { enrolled: false });
    assert.deepEqual(observedState({ row: { status: 3, activityPrice: 100.5, activityStock: 0, formValue: { weight: 2.5 } }, price, stock: 7, fields: { weight: 2.5 } }),
        { enrolled: true, activityPriceFen: 10050, activityStock: 0, 'form.weight': 2.5 });
    assert.deepEqual(observedState({ row: { status: 4, activityPrice: null, activityStock: null, formValue: null }, price, stock: 7, fields: { weight: 1 } }), { enrolled: false });
});

// ════════ the write guard holds the request to the page's ════════

const submit = (extra, over = {}) => ({
    method: 'POST', url: `https://ark.xiaohongshu.com${SUBMIT}`,
    body: JSON.stringify({ task_name: 'batch_create_campaign_items', module_name: 'campaign', input: { extra }, subsystem_alias: 'ark', ...over }),
});
const GOOD = { activity_id: ACT, sub_activity_id: SUB, excel_type: 1, data_type: 2, data_list: [{ activity_price: 100.5, form_value: JSON.stringify({ sku_id: SKU }), sku_id: SKU }] };

test('the registry holds the enrolment to the page\'s task: the inline list only, rows with one primary key, the price in 元, a form_value text, no continue flag, one registered entry per task name', () => {
    assert.equal(assertWriteRequest(submit(GOOD), 'activity.enroll.items').id, 'activity.enroll.items');
    assert.equal(assertWriteRequest(submit({ ...GOOD, excel_type: 2, data_list: [{ item_id: ITEM }] }), 'activity.enroll.items').id, 'activity.enroll.items');
    assert.equal(assertWriteRequest(submit({ ...GOOD, data_list: [{ sku_id: SKU }], page_source: 'activity_plaza_v2_pc' }), 'activity.enroll.items').id, 'activity.enroll.items');
    assert.equal(assertWriteRequest(submit({ ...GOOD, data_list: [{ activity_price: '88.00', activity_stock: 5, form_value: '{}', sku_id: SKU }] }), 'activity.enroll.items').id, 'activity.enroll.items');
    const rows = (n) => Array.from({ length: n }, (_, i) => ({ sku_id: `sku-${String(i).padStart(10, '0')}` }));
    assert.equal(assertWriteRequest(submit({ ...GOOD, data_list: rows(10) }), 'activity.enroll.items').id, 'activity.enroll.items');
    for (const [bad, re, why] of [
        [{ ...GOOD, data_type: 3, data_list: undefined }, /data_type must be 2/, 'the whole shop'], [{ ...GOOD, data_type: 1 }, /data_type must be 2/, 'a spreadsheet'], [{ ...GOOD, data_type: '2' }, /data_type must be 2/, 'a text type'],
        [{ ...GOOD, auto_submit: true }, /auto_submit/, 'the 买贵必赔 confirm'], [{ ...GOOD, confirm_delivery: false }, /continue anyway|never sends/, 'a continue flag'], [{ ...GOOD, ignore_warning: true }, /ignore_warning|never sends/, 'ignore'],
        [{ ...GOOD, extra_key: 1 }, /extra_key/, 'another key'], [{ ...GOOD, excel_type: 3 }, /excel_type must be 1/, 'excel_type 3'], [{ ...GOOD, excel_type: 2 }, /enrols by item_id/, 'excel_type 2 with a sku row'],
        [{ ...GOOD, activity_id: 'x' }, /ids/, 'a bad id'], [{ ...GOOD, data_list: [] }, /1 to 10 rows/, 'no rows'], [{ ...GOOD, data_list: rows(11) }, /1 to 10 rows/, 'eleven rows'],
        [{ ...GOOD, data_list: [{ sku_id: SKU }, { sku_id: SKU }] }, /appears twice/, 'a row twice'], [{ ...GOOD, data_list: [{ sku_id: SKU, item_id: ITEM }] }, /not both/, 'both keys'],
        [{ ...GOOD, data_list: [{ activity_price: 5 }] }, /not both and not neither/, 'no key'], [{ ...GOOD, data_list: [{ sku_id: SKU, activity_price: 0 }] }, /above 0/, 'price 0'],
        [{ ...GOOD, data_list: [{ sku_id: SKU, activity_price: 1.234 }] }, /two decimals|at most 2 decimals/, 'three decimals'], [{ ...GOOD, data_list: [{ sku_id: SKU, activity_price: -3 }] }, /above 0/, 'negative'],
        [{ ...GOOD, data_list: [{ sku_id: SKU, activity_price: 'abc' }] }, /activity_price/, 'text price'], [{ ...GOOD, data_list: [{ sku_id: SKU, activity_stock: 0 }] }, /activity_stock/, 'stock 0'],
        [{ ...GOOD, data_list: [{ sku_id: SKU, activity_stock: 1.5 }] }, /activity_stock/, 'fractional stock'], [{ ...GOOD, data_list: [{ sku_id: SKU, form_value: { a: 1 } }] }, /JSON text/, 'form_value not text'],
        [{ ...GOOD, data_list: [{ sku_id: SKU, form_value: '{nope' }] }, /valid JSON/, 'form_value broken'], [{ ...GOOD, data_list: [{ sku_id: SKU, form_value: '[1]' }] }, /object/, 'form_value array'],
        [{ ...GOOD, data_list: [{ sku_id: SKU, form_value: '{"sku_id":"another-sku-0001"}' }] }, /names another sku_id/, 'form_value for another SKU'],
        [{ ...GOOD, data_list: [{ sku_id: SKU, form_value: '{"force":1}' }] }, /continue anyway|never sends/, 'a flag inside form_value'],
        [{ ...GOOD, data_list: [{ sku_id: SKU, form_value: '{"A":1}' }] }, /snake_case/, 'a key that is not snake_case'], [{ ...GOOD, data_list: [{ sku_id: SKU, form_value: '{"a":{"b":1}}' }] }, /plain value/, 'a nested value'],
        [{ ...GOOD, page_source: 'x' }, /page_source/, 'page_source of another form'], [{ ...GOOD, data_list: [{ sku_id: SKU, sneaky: 1 }] }, /sneaky/, 'a row key the page never sends'],
    ]) assert.throws(() => assertWriteRequest(submit(bad), 'activity.enroll.items'), (e) => refused(e) && re.test(e.message), why);
    // the envelope: the task, the module, the alias, no spreadsheet, no page_url at the top
    assert.throws(() => assertWriteRequest(submit(GOOD, { task_name: 'group_buy_one_click_enroll' }), 'activity.enroll.items'), (e) => refused(e) && /task_name must be "batch_create_campaign_items"/.test(e.message));
    assert.throws(() => assertWriteRequest(submit(GOOD, { module_name: 'pricing' }), 'activity.enroll.items'), refused);
    assert.throws(() => assertWriteRequest(submit(GOOD, { subsystem_alias: 'x' }), 'activity.enroll.items'), refused);
    assert.throws(() => assertWriteRequest(submit(GOOD, { page_url: 'https://x' }), 'activity.enroll.items'), (e) => refused(e) && /page_url/.test(e.message));
    assert.throws(() => assertWriteRequest(submit(GOOD, { input: { extra: GOOD, file_info: {} } }), 'activity.enroll.items'), (e) => refused(e) && /file_info/.test(e.message));
    // the long-term plan's task is another entry: the same path, another task name
    assert.throws(() => assertWriteRequest(submit({ plan_id: 7, items: [] }, { task_name: 'batch_create_delegate_items' }), 'activity.enroll.items'), refused);
    const e = writeEntry('activity.enroll.items');
    // the way back is W12's withdraw (registered once both packages were merged)
    assert.deepEqual([e.risk, e.undo, e.read, e.live], ['money', 'activity.registration.withdraw', 'activity-enroll', null]);
    assert.equal(isReadRequest('POST', SUBMIT, '{}'), false, 'the long-task submit is never a read');
    assert.equal(profileForPath(SUBMIT).appId !== undefined, true);
});

test('every path the command reads is a GET or a registered read query, and the long-task poll is a plain GET', () => {
    for (const [m, p, b] of [
        ['GET', `${PREFIX}/sub_activity/${SUB}`], ['GET', `${PREFIX}/sub_activity/${SUB}/seller_guarantee`], ['POST', `${PREFIX}/sub_activity/${SUB}/pool-item`, '{"page":1,"per_page":1,"scene_type":1,"item_ids":["x"]}'],
        ['GET', `${PREFIX}/product_sku`], ['GET', `${PREFIX}/sub_activity/${SUB}/sku/${SKU}/price_requirement`], ['POST', `${PREFIX}/search-signup-target`, '{}'],
        ['POST', `${PREFIX}/protocol_info`, '{}'], ['GET', DETAIL],
    ]) assert.equal(isReadRequest(m, p, b ?? null), true, `${m} ${p}`);
    assert.equal(isReadRequest('POST', `${PREFIX}/sign_protocol`, '{}'), false);
    assert.equal(isReadRequest('POST', `${PREFIX}/sub_activity/${SUB}/seller_guarantee`, '{}'), false, 'the POST of the guarantee path is the write');
});

// ════════ the command ════════

test('preview: the exact request as far as the options say, nothing read, nothing sent, the effects and the way back said', async () => {
    const { r, h, it } = await run({ price: '100.5' }, {});
    assert.deepEqual([h.seen.length, r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.undo], [0, false, 'PREVIEW_ONLY', 'activity.enroll.items', 'money', 'activity.registration.withdraw']);
    assert.equal(it.request.method, 'POST');
    assert.equal(it.request.url, `https://ark.xiaohongshu.com${SUBMIT}`);
    assert.equal(it.request.headers['x-subsystem'], 'ark');
    assert.deepEqual(it.request.body, { task_name: 'batch_create_campaign_items', module_name: 'campaign', input: { extra: GOOD }, subsystem_alias: 'ark' });
    assert.deepEqual(Object.keys(it.request.body.input.extra.data_list[0]), ['activity_price', 'form_value', 'sku_id']);
    assert.deepEqual(r.price, { yuan: '100.5', fen: 10050 });
    assert.match(r.effects.money, /动钱/);
    assert.match(r.effects.undo, new RegExp(`xhs activity-withdraw --sub-activity-id ${SUB} --target-id ${SKU} --item-id ${ITEM} --execute`));
    assert.equal(it.undo, `xhs activity-withdraw --sub-activity-id ${SUB} --target-id ${SKU} --item-id ${ITEM} --execute`);
    assert.match(r.units.activity_price, /元/);
    // the preview request is what the guard accepts (the page's body)
    assert.equal(assertWriteRequest({ method: 'POST', url: it.request.url, body: JSON.stringify(it.request.body) }, 'activity.enroll.items').id, 'activity.enroll.items');
    // no price: the picker's row; an item: the item-level row; stock and a form field: the form's row
    const picker = await run({ 'sku-id': undefined }, {});
    assert.deepEqual(picker.it.request.body.input.extra, { activity_id: ACT, sub_activity_id: SUB, excel_type: 2, data_type: 2, data_list: [{ item_id: ITEM }] });
    const bare = await run({}, {});
    assert.deepEqual(bare.it.request.body.input.extra.data_list, [{ sku_id: SKU }]);
    const wide = await run({ price: '9.99', stock: '5', 'form-json': '{"delivery_note":"hi"}' }, {});
    assert.deepEqual(wide.it.request.body.input.extra.data_list, [{ activity_price: 9.99, activity_stock: 5, form_value: JSON.stringify({ delivery_note: 'hi', sku_id: SKU }), sku_id: SKU }]);
});

test('--check: the reads of a run, in the page\'s order, say WOULD_SEND with the request and every gate; nothing is sent', async () => {
    const { r, h, st, out } = await run({ price: '100.5', check: true }, {});
    assert.deepEqual(seq(h), SEND_SEQ);
    assert.deepEqual([r.verdict, r.executed, r.mode, st.submits.length, out.exitCode, r.conflict], ['WOULD_SEND', false, 'check', 0, 0, null]);
    assert.deepEqual(r.gates.map((x) => [x.gate, x.ok]), [['sub-activity', true], ['form', true], ['guarantee', true], ['protocol', true], ['registrable', true], ['sku', true], ['price', true], ['registered', true]]);
    assert.deepEqual(r.request.body.input.extra, GOOD);
    assert.deepEqual([r.subActivity.type, r.subActivity.typeName, r.form.primary, r.form.editable], [1, '限时特价', 'sku_id', ['activity_price']]);
    assert.deepEqual(h.seen[2].body, { page: 1, per_page: 1, scene_type: 1, item_ids: [ITEM] }, 'the pool lookup is the page\'s item_ids form');
    assert.deepEqual(h.seen[3].query, { item_id: ITEM, sub_activity_id: SUB });
    assert.deepEqual(h.seen[5].body, { sub_activity_id: SUB, page: 1, per_page: 50, target_status_list: [], keyword: SKU, keyword_type: 'sku' });
    assert.equal(JSON.stringify(r).includes('PRIVATE'), false);
    const conflicted = await run({ price: '200', check: true }, {});
    assert.deepEqual([conflicted.r.verdict, conflicted.out.exitCode], ['STATE_CONFLICT', 1]);
    assert.match(conflicted.r.conflict, /报名价需小于等于价格准入门槛/);
    assert.equal(conflicted.r.gates.at(-1).gate, 'price');
    assert.equal(seq(conflicted.h).includes('POST campaign/search-signup-target'), false, 'a refused gate stops the reads');
    await assert.rejects(() => cmd.run({ ...CLEAN, price: '1', check: true, execute: true }, harness(() => ok({})).ctx), usage);
});

test('execute: the gates are read, ONE submit as the page sends it, the task is polled, the registered list is read again → VERIFIED_SUCCESS; the names of the SKU never appear', async () => {
    const { r, h, st, out, it } = await run({ price: '100.5', execute: true }, {});
    assert.deepEqual(seq(h), [...SEND_SEQ, 'POST long_task/task/submit', 'GET long_task/task/detail', 'POST campaign/search-signup-target']);
    assert.equal(st.submits.length, 1);
    const sent = st.submits[0];
    assert.deepEqual(sent.body, { task_name: 'batch_create_campaign_items', module_name: 'campaign', input: { extra: GOOD }, subsystem_alias: 'ark' });
    assert.equal(sent.headers['x-subsystem'], 'ark');
    assert.deepEqual(h.seen.at(-2).query, { task_id: 'T1' });
    assert.equal(h.seen.at(-2).headers['x-subsystem'], 'ark');
    assert.deepEqual([it.outcome, out.exitCode, it.targetId], ['VERIFIED_SUCCESS', 0, SKU]);
    assert.deepEqual(it.readBack.matched.sort(), ['activityPriceFen', 'enrolled']);
    assert.deepEqual(it.state.registration.after, { status: 2, statusName: '待审核', activityPrice: 100.5, activityStock: 0 });
    assert.deepEqual([it.readBack.info.taskState, it.readBack.info.registeredRows], ['finished', 1]);
    assert.equal(it.undo, `xhs activity-withdraw --sub-activity-id ${SUB} --target-id ${SKU} --item-id ${ITEM} --execute`);
    assert.equal(JSON.stringify(r).includes('PRIVATE'), false, 'neither the item nor the SKU name');
    assert.deepEqual(it.answer.dataKeys, ['task_id']);
    // the agreement is never read-and-signed on the way: no sign request exists in the sequence
    assert.equal(seq(h).some((s) => /sign_protocol/.test(s)), false);
});

test('a sub-activity with an agreement: signed → the agreement is read and the run goes on; not signed → STATE_CONFLICT naming activity-sign, nothing sent', async () => {
    const withProtocol = subDetail({ protocol_info: { protocol_content: '<p>x</p>' } });
    const signed = await run({ price: '100', execute: true }, { sub: withProtocol, protocol: { has_signed: true, protocol_info: { protocol_content: '<p>x</p>' } } });
    assert.deepEqual([signed.it.outcome, seq(signed.h).includes('POST campaign/protocol_info')], ['VERIFIED_SUCCESS', true]);
    assert.deepEqual(signed.h.seen.find((s) => s.pathname.endsWith('/protocol_info')).body, { activity_id: ACT, sub_activity_id: SUB });
    const unsigned = await run({ price: '100', execute: true }, { sub: withProtocol, protocol: SHAPES.protocolInfoUnsigned });
    assert.deepEqual([unsigned.it.outcome, unsigned.st.submits.length, unsigned.out.exitCode], ['STATE_CONFLICT', 0, 1]);
    assert.match(unsigned.it.detail, /需要先签协议：xhs activity-sign --what protocol/);
});

test('every gate stops the run before anything is sent, with the platform\'s fact as the reason', async () => {
    const gate = async (cfg, opts, re, why) => {
        const x = await run({ price: '100', execute: true, ...opts }, cfg);
        assert.deepEqual([x.it.outcome, x.st.submits.length, x.out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(x.it.detail, re, why);
        return x;
    };
    await gate({ sub: subDetail({ activity_type: 2 }) }, {}, /跨店铺满减/, 'type 2');
    await gate({ sub: subDetail({ activity_type: 34 }) }, {}, /大促价保/, 'type 34');
    await gate({ sub: subDetail({ activity_type: 29 }) }, {}, /星光直播间赞助奖品/, 'type 29');
    await gate({ sub: subDetail({ activity_type: 17 }) }, {}, /盘货/, 'type 17');
    await gate({ sub: subDetail({ activity_type: 18 }) }, {}, /盘货/, 'type 18');
    await gate({ sub: subDetail({ activity_type: 19 }) }, {}, /盘货/, 'type 19');
    await gate({ sub: subDetail({ entry_start_time: NOW_SEC + 60 }) }, {}, /报名未开始/, 'not open yet');
    await gate({ sub: subDetail({ entry_end_time: NOW_SEC - 60 }) }, {}, /报名已结束/, 'closed');
    await gate({ sub: subDetail({ up_to_standard: false }) }, {}, /店铺未达标/, 'standing');
    await gate({ sub: subDetail({ limit_amount: 5, remainder_item_amount: 0 }) }, {}, /名额已用完/, 'quota');
    await gate({ sub: subDetail({ form_config: '' }) }, {}, /没有 form_config/, 'no form');
    await gate({ guarantee: { ...SHAPES.guarantee, verify: true } }, {}, /履约保障/, 'guarantee');
    await gate({ pool: { total: 0 } }, {}, /不在这个子活动的「符合报名条件的商品」里/, 'not registrable');
    await gate({ skus: [skuRow({ sku_id: 'sku-other-000001' })] }, {}, /不在商品.*规格列表里/, 'no such SKU');
    await gate({ skus: [skuRow({ sign_up: true })] }, {}, /已经在这个子活动里/, 'SKU already in');
    await gate({ skus: [skuRow({ can_cover: false })] }, {}, /不可报名/, 'cannot cover');
    await gate({}, { price: '136.01' }, /价格准入门槛/, 'price above the threshold');
    await gate({ skus: [skuRow({ activity_validate_price: undefined })] }, { price: '160.01' }, /商品原价/, 'price above the SKU\'s price');
    await gate({ requirement: { requirements: [{ relationType: 0, desc: '不得低于 120 元', priceCompareInfos: [{ comparePrice: 12000, relationType: 3 }] }] } }, { price: '100' }, /不得低于 120 元/, 'requirement');
    await gate({}, { price: undefined }, /要给 --price/, 'price missing');
    await gate({}, { price: '100', stock: '5' }, /没有「活动库存」列/, 'stock without a column');
    await gate({}, { 'sku-id': undefined }, /按规格（sku_id）报名/, 'item given for a SKU-level sub-activity');
    const dup = await gate({ registered: [registeredRow({ activity_price: 90 })] }, {}, /已经报名过：状态 2 待审核，报名价 90 元/, 'registered at another price');
    assert.deepEqual(dup.it.recheck, undefined, 'a conflict is not an uncertain row');
    // a refused gate stops the reads after it
    const early = await run({ price: '100', execute: true }, { sub: subDetail({ activity_type: 2 }) });
    assert.deepEqual(seq(early.h), [`GET campaign/sub_activity/${SUB}`]);
});

test('already registered at exactly this price → NO_CHANGE_NEEDED, nothing sent; a registration the seller cancelled (6) does not block', async () => {
    const same = await run({ price: '100.5', execute: true }, { registered: [registeredRow({ status: 3, activity_price: 100.5 })] });
    assert.deepEqual([same.it.outcome, same.st.submits.length, same.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    const cancelled = await run({ price: '100.5', execute: true }, { registered: [registeredRow({ status: 6 })] });
    assert.deepEqual([cancelled.it.outcome, cancelled.st.submits.length], ['VERIFIED_SUCCESS', 1]);
});

test('a picker-only sub-activity (type 0): the row is {sku_id}; the read-back needs a row in an accepted state', async () => {
    const x = await run({ execute: true }, { sub: subDetail({ activity_type: 0 }, SHAPES.formConfig.pickerForm), effect: (st) => st.registered.push(registeredRow({ status: 8, activity_price: null })) });
    assert.deepEqual(x.st.submits[0].body.input.extra.data_list, [{ sku_id: SKU }]);
    assert.deepEqual([x.it.outcome, x.it.readBack.matched], ['VERIFIED_SUCCESS', ['enrolled']]);
    assert.equal(seq(x.h).includes(`GET campaign/sub_activity/${SUB}/sku/${SKU}/price_requirement`), false, 'no price, no requirement read');
});

test('the item-level form (primary item_id, no editable column): excel_type 2, the item row, the item looked up as the registered target', async () => {
    const form = JSON.parse(JSON.stringify(SHAPES.formConfig.pickerForm));
    form.extends.primary = 'item_id';
    const x = await run({ 'sku-id': undefined, execute: true }, {
        sub: subDetail({ activity_type: 0, only_item: true }, form), effect: (st) => st.registered.push(registeredRow({ target_id: ITEM, status: 2, activity_price: null })),
    });
    assert.deepEqual(x.st.submits[0].body.input.extra, { activity_id: ACT, sub_activity_id: SUB, excel_type: 2, data_type: 2, data_list: [{ item_id: ITEM }] });
    assert.deepEqual(x.h.seen.at(-1).body, { sub_activity_id: SUB, page: 1, per_page: 50, target_status_list: [], keyword: ITEM, keyword_type: 'item' });
    assert.equal(x.it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(seq(x.h).includes('GET campaign/product_sku'), false, 'an item-level enrolment reads no SKU list');
});

test('what the read-back says: a task that finished unsuccessfully with the row not there → FAILED with the platform\'s words; with the row there → OBSERVED_DESIRED_STATE; the submit is never repeated', async () => {
    const bad = await run({ price: '100.5', execute: true }, {
        taskAnswers: [{ status: 3, result: { success: false, msg: '商品价格不符合要求', file_url: 'https://files.example/fail.xlsx' } }], effect: () => {},
    });
    assert.equal(bad.it.outcome, 'FAILED');
    assert.match(bad.it.detail, /refused the object: the task finished unsuccessfully: 商品价格不符合要求 \(the platform wrote a file/);
    assert.equal(bad.st.submits.length, 1);
    assert.equal(JSON.stringify(bad.r).includes('files.example'), false, 'the failure file link is never printed');
    assert.equal('undo' in bad.it, false, 'nothing changed: no way back is offered');
    const odd = await run({ price: '100.5', execute: true }, { taskAnswers: [{ status: 3, result: { success: false, msg: '部分失败' } }] });
    assert.equal(odd.it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(odd.st.submits.length, 1);
    const errored = await run({ price: '100.5', execute: true }, { taskAnswers: [{ status: 5, result: { success: false, msg: 'boom' } }], effect: () => {} });
    assert.equal(errored.it.outcome, 'FAILED');
    assert.match(errored.it.detail, /reported the task as failed: boom/);
});

test('a task still running after the polls → ACCEPTED_UNVERIFIED with the note and a recheck read; never a second submit', async () => {
    const x = await run({ price: '100.5', execute: true }, { taskAnswers: [{ status: 2 }] });
    assert.equal(x.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(x.it.detail, /still running after .* reads: what it did is not known yet; read the object again later, do not submit again/);
    assert.equal(x.st.submits.length, 1);
    assert.match(x.it.recheck, /xhs activity-enroll --activity-id .* --check/);
    assert.equal(x.out.exitCode, 1);
});

test('the answer of the submit has no task id → the registered list is read instead and the note says so; the row decides', async () => {
    const x = await run({ price: '100.5', execute: true }, { submit: ok({}) , effect: (st) => st.registered.push(registeredRow()) });
    assert.equal(x.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(x.it.detail, /task cannot be followed.*carries no task id/);
    assert.deepEqual(x.it.readBack.matched.sort(), ['activityPriceFen', 'enrolled']);
    assert.equal(x.st.polls, 0);
});

test('a read-back that differs from what was asked → ACCEPTED_UNVERIFIED naming the field; a rejected row (4) is not "enrolled"; a missing field is "not found in the read-back"', async () => {
    const price = await run({ price: '100.5', execute: true }, { effect: (st) => st.registered.push(registeredRow({ activity_price: 99 })) });
    assert.equal(price.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(price.it.readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['activityPriceFen', 10050, 9900]]);
    const rejected = await run({ price: '100.5', execute: true }, { effect: (st) => st.registered.push(registeredRow({ status: 4 })) });
    assert.equal(rejected.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(rejected.it.readBack.mismatched.map((m) => m.field), ['enrolled']);
    const noPrice = await run({ price: '100.5', execute: true }, { effect: (st) => st.registered.push(registeredRow({ activity_price: undefined })) });
    assert.equal(noPrice.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(noPrice.it.readBack.unverified, ['activityPriceFen']);
    const none = await run({ price: '100.5', execute: true }, { effect: () => {} });
    assert.equal(none.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(none.it.readBack.mismatched.map((m) => m.field), ['enrolled']);
    assert.match(none.it.recheck, /--check/);
});

test('the registered list that lags the write (the old, empty state for a few reads) is read again with a wait; the submit is sent once', async () => {
    const x = await run({ price: '100.5', execute: true }, { lag: 2 });
    assert.deepEqual([x.it.outcome, x.st.submits.length, x.it.readBack.reads, x.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
});

test('the answer of a submit the platform refuses → FAILED with its words and nothing is polled; a login stop ends the run', async () => {
    const no = await run({ price: '100.5', execute: true }, { submit: { code: 1001, success: false, msg: '活动已结束' }, effect: () => {} });
    assert.deepEqual([no.it.outcome, no.st.polls, no.out.exitCode], ['FAILED', 0, 1]);
    assert.match(no.it.detail, /the platform said no: 活动已结束/);
    assert.equal(seq(no.h).at(-1), 'POST long_task/task/submit');
});

test('success true next to a code never seen with success (100: a toast) is not a "no": the task is followed and the registered row decides; success false is still FAILED without a read-back', async () => {
    const unseen = await run({ price: '100.5', execute: true }, { submit: { code: 100, success: true, msg: '已提交，处理中', data: { task_id: 'T1' } } });
    assert.equal(unseen.it.outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(unseen.it.detail, /said success with code 100 \(已提交，处理中\), a code not seen with success; the read-back decides/);
    assert.deepEqual([unseen.st.submits.length, unseen.st.polls], [1, 1]);
    const notThere = await run({ price: '100.5', execute: true }, { submit: { code: 100, success: true, msg: '已提交', data: { task_id: 'T1' } }, effect: () => {} });
    assert.equal(notThere.it.outcome, 'INDETERMINATE');
    assert.equal(notThere.st.submits.length, 1);
    const no = await run({ price: '100.5', execute: true }, { submit: { code: 100, success: false, msg: '不可报名' }, effect: () => {} });
    assert.deepEqual([no.it.outcome, no.st.polls], ['FAILED', 0]);
});

test('usage is checked before anything is read or sent; the write never goes over direct HTTP; --check may', async () => {
    const bad = [{}, { 'activity-id': undefined }, { 'sub-activity-id': 'x' }, { 'item-id': undefined }, { 'sku-id': 'a b' }, { price: '0' }, { price: '1.234' }, { price: 'x' }, { stock: '0' }, { stock: '1.5' },
        { 'form-json': '{' }, { 'form-json': '[]' }, { 'form-json': '{"A":1}' }, { 'form-json': '{"activity_price":1}' }, { 'form-json': '{"a":{"b":1}}' }, { 'form-json': '{"force":1}' }, { 'form-json': `{"a":"${'x'.repeat(4001)}"}` }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        const merged = Object.fromEntries(Object.entries({ ...CLEAN, price: '100', execute: true, ...opts }).filter(([, v]) => v !== undefined));
        if (!Object.keys(opts).length) { delete merged['activity-id']; }
        await assert.rejects(() => cmd.run(merged, h.ctx), usage, JSON.stringify(opts).slice(0, 80));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ ...CLEAN, price: '100', execute: true, transport: 'http' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ ...CLEAN, price: '100', execute: true }, { ...h.ctx, env: { XHS_TRANSPORT: 'http' } }), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
    await assert.rejects(() => cmd.run({ ...CLEAN, price: '100', 'http-acceptance': true, execute: true }, h.ctx), usage, 'an acceptance run asks for http');
});

test('every request of the command is made as activityark, the application of the page', async () => {
    const p = platform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await cmd.run({ ...CLEAN, price: '100.5', execute: true }, h.ctx);
    assert.equal(apps.length, SEND_SEQ.length + 3);
    assert.deepEqual([...new Set(apps)], ['activityark']);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['activity-enroll'], ['activity-enroll', '--activity-id', ACT], ['activity-enroll', '--activity-id', ACT, '--sub-activity-id', SUB, '--item-id', ITEM, '--price', 'x']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['activity-enroll', '--activity-id', ACT, '--sub-activity-id', SUB, '--item-id', ITEM, '--sku-id', SKU, '--price', '100.5'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.body.input.extra.data_list[0].activity_price, 100.5);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  activity-enroll /);
        assert.match((await cli(['activity-enroll', '--help'], {})).stdout, /Built: the plain picker/);
    } finally { await chrome.close(); }
});

// ════════ added after the first mutation run (tools/mutate.mjs, 2026-10-13): the cases the tests above did not tell apart ════════

const cloneJson = (v) => JSON.parse(JSON.stringify(v));
const WANT = { activityId: ACT, itemId: ITEM, skuId: SKU };
const priceFormParsed = () => parseFormConfig(JSON.stringify(SHAPES.formConfig.priceForm));
const judgeSub = (over = {}, want = WANT, form = priceFormParsed(), now = NOW_SEC) => judgeSubActivity({ sub: { ...parseSubActivity(subDetail(), SUB), ...over }, want, nowSec: now, form });

/** The price form with more editable InputNumber columns appended: [camelCase key, x-index, form list type, required]. */
function formWith(extra) {
    const f = cloneJson(SHAPES.formConfig.priceForm);
    const cols = f.schema.properties.array.items.properties;
    extra.forEach(([key, index, type, required], i) => {
        cols[`column${20 + i}`] = {
            type: 'void', 'x-index': index, 'x-component': 'ArrayTable.Column', 'x-component-props': { title: key },
            properties: { [key]: { type: 'number', 'x-component': 'InputNumber', 'x-decorator': 'FormItem', 'x-validator': { required } } },
        };
        f.extends.formList.push({ key: snakeKey(key), name: `列 ${key}`, type, required: required ? 1 : 0 });
    });
    return f;
}

test('the page\'s enumerations are pinned: the name table, the built types, the types that are refused with a reason, the registered states, the guarantee types', () => {
    assert.deepEqual(Object.keys(SUB_ACTIVITY_NAMES).map(Number), [...Array.from({ length: 38 }, (_, i) => i), 39]);
    assert.deepEqual([...ENROLL_TYPES], [0, 1, 5, 10, 22, 26, 32]);
    assert.deepEqual(Object.keys(ENROLL_REFUSED_WHY).map(Number), [2, 11, 16, 17, 18, 19, 20, 21, 23, 24, 25, 27, 28, 29, 30, 31, 33, 34, 35, 36, 37, 39]);
    for (const t of ENROLL_TYPES) assert.equal(ENROLL_REFUSED_WHY[t], undefined, `a built type (${t}) has no refusal text`);
    for (const t of Object.keys(ENROLL_REFUSED_WHY)) assert.ok(t in SUB_ACTIVITY_NAMES, `a refused type (${t}) is a named type`);
    assert.deepEqual(Object.keys(ENROLL_STATUS).map(Number), [2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 17]);
    assert.deepEqual([statusName(2), statusName(3), statusName(6), statusName(8), statusName(99)], ['待审核', '活动中', '撤销报名', '审核中', '未知状态 99']);
    assert.deepEqual(Object.keys(GUARANTEE_NAMES).map(Number), [11, 19, 23, 28]);
    assert.deepEqual([...GUARANTEE_TYPES], [11, 19, 23, 28]);
    assert.deepEqual(Object.keys(GUARANTEE_VALUE).map(Number), [0, 1, 2]);
});

test('judgeSubActivity by type: each built type goes on; every other type is refused with its own reason, or the generic one, and its name', () => {
    for (const t of [0, 1, 5, 10, 22, 26, 32]) assert.deepEqual(judgeSub({ activityType: t }), { ok: true }, `type ${t}`);
    for (const t of Object.keys(SUB_ACTIVITY_NAMES).map(Number)) {
        if (ENROLL_TYPES.includes(t)) continue;
        const why = ENROLL_REFUSED_WHY[t] ?? '没有见过这种类型的真实报名表单，不凭猜测发送';
        assert.equal(judgeSub({ activityType: t }).conflict, `本命令不支持这种活动类型：${t} ${SUB_ACTIVITY_NAMES[t]}。${why}`, `type ${t}`);
    }
    assert.equal(judgeSub({ activityType: 38 }).conflict, '本命令不支持这种活动类型：38 未知类型。没有见过这种类型的真实报名表单，不凭猜测发送', 'the page\'s table has no 38');
});

test('the entry window is shown in Beijing time to the second; the quota edges: one left goes on, a limit of 1 with none left is used up', () => {
    const start = Date.UTC(2026, 9, 10, 16, 30, 5) / 1000;      // 2026-10-11 00:30:05 in Beijing
    const end = Date.UTC(2026, 9, 31, 0, 0, 0) / 1000;          // 2026-10-31 08:00:00 in Beijing
    const window = { entryStart: start, entryEnd: end };
    assert.equal(judgeSub(window, WANT, priceFormParsed(), start - 1).conflict, '报名未开始：报名时间 2026-10-11 00:30:05 – 2026-10-31 08:00:00（北京时间）');
    assert.equal(judgeSub(window, WANT, priceFormParsed(), end + 1).conflict, '报名已结束：报名时间 2026-10-11 00:30:05 – 2026-10-31 08:00:00（北京时间）');
    assert.equal(judgeSub({ limitAmount: 10, remainderItemAmount: 1 }).ok, true);
    assert.equal(judgeSub({ limitAmount: 1, remainderItemAmount: 0 }).conflict, '报名名额已用完（limit_amount 1，剩余 0）');
});

test('judgeForm: a column the form list does not know is refused; "required" is the column\'s or the form list entry\'s, either is enough; a stray key is named next to a good one', () => {
    const base = priceFormParsed();
    const price = parseYuan('100', '--price');
    const o = (over = {}) => ({ price, stock: null, fields: null, ...over });
    const col = (field, required) => ({ key: field, field, component: 'InputNumber', required, minimum: null, maximum: null, validators: [] });
    const entry = (required) => ({ key: 'delivery_note', name: '备注', type: 'STRING', required });
    const withCol = (c, e) => ({ ...base, formList: e ? [...base.formList, e] : base.formList, editable: [...base.editable, c] });
    assert.match(judgeForm({ form: withCol(col('delivery_note', false), null), options: o() }).conflict, /delivery_note 在 formList 里没有条目/);
    assert.match(judgeForm({ form: withCol(col('delivery_note', true), entry(false)), options: o() }).conflict, /要填 delivery_note/, 'required by the column only');
    assert.match(judgeForm({ form: withCol(col('delivery_note', false), entry(true)), options: o() }).conflict, /要填 delivery_note/, 'required by the form list only');
    const optional = judgeForm({ form: withCol(col('delivery_note', false), entry(false)), options: o() });
    assert.deepEqual([optional.ok, optional.values.fields], [true, {}], 'required by neither: left out');
    const good = withCol(col('delivery_note', false), entry(false));
    assert.match(judgeForm({ form: good, options: o({ fields: { delivery_note: 'hi', unknown_key: 'x' } }) }).conflict, /--form-json 里的 unknown_key 不是这个子活动表单的可填列（可填：delivery_note；/);
    assert.equal(judgeForm({ form: good, options: o({ fields: { delivery_note: 'hi' } }) }).ok, true);
});

test('the guarantee gate names exactly what is shown and not up to standard (a shown one that is up to standard and a hidden one that is not are left out)', () => {
    const g = parseGuarantee({
        verify: true,
        guarantee_requirements: [{ type: 11, value: 2, up_to_standard: true }, { type: 19, value: 0, up_to_standard: false }, { type: 23, value: 1, up_to_standard: false }, { type: 28, value: 2, up_to_standard: false }],
    });
    assert.equal(judgeGuaranteeGate({ guarantee: g, subActivityId: SUB }).conflict,
        `需要先开通履约保障（页面的「履约信息」弹框会挡住进入报名页）：23 假一赔四（可选）、28 假一赔十（必须）；用 xhs activity-sign --what guarantee --sub-activity-id ${SUB} --types 23,28 --execute`);
});

test('price edges: the form\'s bounds are inclusive, a threshold of 1 元 is a threshold, the SKU\'s own price is the ceiling only without one', () => {
    const check = (text, field, sku) => priceProblem({ price: parseYuan(text, 'p'), field, sku: { price: 160, activityValidatePrice: null, stock: 88, ...sku }, requirements: [] });
    const bounds = { minimum: 1, maximum: 100 };
    const roomy = { price: 500, activityValidatePrice: 500 };
    assert.equal(check('1', bounds, roomy), null);
    assert.equal(check('100', bounds, roomy), null);
    assert.match(check('0.99', bounds, roomy), /数值应大于1，且小于100/);
    assert.match(check('100.01', bounds, roomy), /数值应大于1，且小于100/);
    const open = { minimum: 0.01, maximum: 99999999 };
    assert.equal(check('1', open, { activityValidatePrice: 1 }), null);
    assert.equal(check('1.01', open, { activityValidatePrice: 1 }), '报名价需小于等于价格准入门槛：1.01 元 > 1 元');
});

test('parse edges: require_note, a window that opens and closes at once, form list entries, a column without validator, the excel type of a form that is not built, a guarantee row that is not an object', () => {
    assert.equal(parseSubActivity(subDetail({ require_note: true }), SUB).requireNote, true);
    assert.equal(parseSubActivity(subDetail(), SUB).requireNote, false);
    assert.equal(parseSubActivity(subDetail({ entry_start_time: NOW_SEC, entry_end_time: NOW_SEC }), SUB).entryEnd, NOW_SEC);
    const withList = (formList) => JSON.stringify({ ...cloneJson(SHAPES.formConfig.priceForm), extends: { ...cloneJson(SHAPES.formConfig.priceForm).extends, formList } });
    for (const bad of [[5], [null], [['x']], [{ key: 'a' }], [{ type: 'STRING' }], [{ key: 5, type: 'STRING' }], [{ key: 'a', type: 7 }]]) assert.throws(() => parseFormConfig(withList(bad)), mismatch, JSON.stringify(bad));
    assert.equal(parseFormConfig(withList([{ key: 'a', type: 'STRING' }])).formList.length, 1);
    const column = (f) => f.schema.properties.array.items.properties.column4.properties.activityPrice;
    const noRequired = cloneJson(SHAPES.formConfig.priceForm);
    delete column(noRequired)['x-validator'].required;
    assert.equal(parseFormConfig(JSON.stringify(noRequired)).editable[0].required, false, 'a validator without required is not required');
    const noValidator = cloneJson(SHAPES.formConfig.priceForm);
    delete column(noValidator)['x-validator'];
    const bare = parseFormConfig(JSON.stringify(noValidator)).editable[0];
    assert.deepEqual([bare.required, bare.minimum, bare.maximum, bare.validators], [false, null, null, []]);
    const other = cloneJson(SHAPES.formConfig.pickerForm);
    other.extends.primary = 'seller_id';
    assert.deepEqual([parseFormConfig(JSON.stringify(other)).excelType, parseFormConfig(JSON.stringify(other)).editable], [null, []]);
    for (const bad of [{ verify: false, guarantee_requirements: [5] }, { verify: false, guarantee_requirements: [null] }, { verify: false, guarantee_requirements: [['x']] }]) assert.throws(() => parseGuarantee(bad), mismatch, JSON.stringify(bad));
});

test('the pool-item and price-requirement answers with an absent or null list: no row, no requirement; a total of 0 next to rows is not an answer', () => {
    assert.equal(parsePoolItem({ total: 0, items: null }, ITEM), null);
    assert.equal(parsePoolItem({ total: 0, items: [] }, ITEM), null);
    assert.throws(() => parsePoolItem({ total: 0, items: [{ ...SHAPES.poolItem, item_id: ITEM }] }, ITEM), mismatch);
    assert.deepEqual(parsePriceRequirements({}), []);
    assert.deepEqual(parsePriceRequirements({ requirements: null }), []);
});

test('continueFlagProblem: a flag in a later array element is found; a structure nested deeper than the page\'s bodies is refused, never skipped', () => {
    assert.match(continueFlagProblem({ a: [{ ok: 1 }, { force: true }] }), /^the body\.a\[1\] carries "force"/);
    const nest = (n, leaf) => { let v = leaf; for (let i = 0; i < n; i += 1) v = { a: v }; return v; };
    assert.equal(continueFlagProblem(nest(8, { x: 1 })), null);
    assert.match(continueFlagProblem(nest(9, { x: 1 })), /nested deeper than 8 levels/);
    assert.match(continueFlagProblem(nest(9, { force: true })), /nested deeper than 8 levels/, 'a flag below the limit is refused, not skipped');
    let arrays = [{ x: 1 }];
    for (let i = 0; i < 9; i += 1) arrays = [arrays];
    assert.match(continueFlagProblem(arrays), /nested deeper than 8 levels/);
    assert.match(continueFlagProblem({ form_value: JSON.stringify(nest(9, { x: 1 })) }), /nested deeper than 8 levels/, 'JSON text counts as a level');
});

test('the registry accepts a stock of 1 piece and refuses 0', () => {
    for (const stock of [1, '1', 999999999]) assert.equal(assertWriteRequest(submit({ ...GOOD, data_list: [{ sku_id: SKU, activity_stock: stock }] }), 'activity.enroll.items').id, 'activity.enroll.items', String(stock));
    for (const stock of [0, '0', 1000000000]) assert.throws(() => assertWriteRequest(submit({ ...GOOD, data_list: [{ sku_id: SKU, activity_stock: stock }] }), 'activity.enroll.items'), refused, String(stock));
});

test('--form-json: at most 4000 characters, one JSON object whose values are text or finite numbers', async () => {
    const pad = (n) => `{"a":"${'x'.repeat(n - 8)}"}`;
    assert.equal(pad(4000).length, 4000);
    assert.equal((await run({ 'form-json': pad(4000) }, {})).r.summary.overall, 'PREVIEW_ONLY');
    await assert.rejects(() => run({ 'form-json': pad(4001) }, {}), usage);
    for (const bad of ['null', '5', '"text"', 'true', '[]', '{"a":true}', '{"a":null}', '{"a":[1]}', '{"a":1e999}']) await assert.rejects(() => run({ 'form-json': bad }, {}), usage, bad);
    assert.equal((await run({ 'form-json': '{"a":1.5,"b":"x"}' }, {})).r.summary.overall, 'PREVIEW_ONLY');
});

test('the header shows the stock only when one was given; an empty --site is refused, not read as the default', async () => {
    assert.equal((await run({ price: '9.99', stock: '5' }, {})).r.stock, 5);
    assert.equal('stock' in (await run({ price: '9.99' }, {})).r, false);
    await assert.rejects(() => run({ price: '9.99', site: '' }, {}), usage);
});

test('a form with the stock column: --stock is held to the SKU\'s stock before anything is sent, and the row carries activity_stock', async () => {
    const form = formWith([['activityStock', 7, 'LONG', true]]);
    const fine = await run({ price: '100', stock: '88', execute: true }, { form });
    assert.equal(fine.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(fine.st.submits[0].body.input.extra.data_list, [{ activity_price: 100, activity_stock: 88, form_value: JSON.stringify({ sku_id: SKU }), sku_id: SKU }]);
    assert.deepEqual(fine.it.readBack.matched.sort(), ['activityPriceFen', 'activityStock', 'enrolled']);
    const over = await run({ price: '100', stock: '89', execute: true }, { form });
    assert.deepEqual([over.it.outcome, over.st.submits.length, over.out.exitCode], ['STATE_CONFLICT', 0, 1]);
    assert.match(over.it.detail, /活动库存需小于商品总库存：89 > 88/);
    const checked = await run({ price: '100', stock: '89', check: true }, { form });
    assert.deepEqual(checked.r.gates.at(-1), { gate: 'stock', ok: false, detail: '活动库存需小于商品总库存：89 > 88' });
    const good = await run({ price: '100', stock: '88', check: true }, { form });
    assert.deepEqual(good.r.gates.map((g) => [g.gate, g.ok]).slice(-3), [['price', true], ['stock', true], ['registered', true]]);
    assert.equal(good.r.verdict, 'WOULD_SEND');
});

test('the row follows the form\'s column order, not the option order: form_value lists the other fields as the columns come', async () => {
    const form = formWith([['weight', 9, 'DOUBLE', false], ['deliveryNote', 8, 'STRING', false]]);
    const fields = '{"weight":1.5,"delivery_note":"hi"}';
    const effect = (st, body) => {
        const r = body.input.extra.data_list[0];
        st.registered.push(registeredRow({ target_id: r.sku_id, activity_price: r.activity_price, form_value: r.form_value }));
    };
    const x = await run({ price: '100', execute: true, 'form-json': fields }, { form, effect });
    assert.equal(x.st.submits[0].body.input.extra.data_list[0].form_value, JSON.stringify({ delivery_note: 'hi', weight: 1.5, sku_id: SKU }));
    assert.equal(x.it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(x.it.readBack.matched.sort(), ['activityPriceFen', 'enrolled', 'form.delivery_note', 'form.weight']);
    // the preview reads nothing, so it can only follow the options' order — and says it is the preview
    const pre = await run({ price: '100', 'form-json': fields }, {});
    assert.equal(pre.it.request.body.input.extra.data_list[0].form_value, JSON.stringify({ weight: 1.5, delivery_note: 'hi', sku_id: SKU }));
});

test('the polling budget: the first read-back follows the task for up to 30 reads, a later one for 3, and a finished task is not asked about again', async () => {
    const stuck = await run({ price: '100.5', execute: true }, { taskAnswers: [{ status: 2 }] });
    assert.equal(stuck.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(stuck.it.detail, /still running after 30 reads/);
    assert.deepEqual([stuck.st.polls, stuck.st.submits.length, stuck.it.readBack.info.taskPolls, stuck.it.readBack.info.taskState], [30, 1, 30, 'pending']);
    assert.equal(stuck.h.sleeps.filter((s) => s === 1000).length, 29);
    // pending for ever and the row never shows: the first read-back 30 polls, then 3 settle reads of 3 polls each
    const never = await run({ price: '100.5', execute: true }, { taskAnswers: [{ status: 2 }], effect: () => {} });
    assert.deepEqual([never.st.polls, never.it.readBack.reads, never.it.readBack.info.taskPolls, never.st.submits.length], [30 + 3 * 3, 4, 3, 1]);
    assert.deepEqual([never.h.sleeps.filter((s) => s === 1000).length, never.h.sleeps.filter((s) => s === 2000).length], [29 + 3 * 2, 3]);
    // a finished task is read once, however often the registered list is read again
    const lagged = await run({ price: '100.5', execute: true }, { lag: 2 });
    assert.deepEqual([lagged.st.polls, lagged.it.readBack.reads], [1, 3]);
});

test('the row shown after the write is the live one; with none it is the cancelled one the list still holds, and the read-back is repeated three times after the first', async () => {
    const live = await run({ price: '100.5', execute: true }, { registered: [registeredRow({ status: 6 })] });
    assert.equal(live.it.outcome, 'VERIFIED_SUCCESS');
    assert.equal(live.it.state.registration.after.status, 2, 'not the cancelled row that is listed first');
    assert.deepEqual(live.it.state.registration.before, [{ status: 6, statusName: '撤销报名', activityPrice: 100.5, activityStock: 0 }]);
    const none = await run({ price: '100.5', execute: true }, { registered: [registeredRow({ status: 6 })], effect: () => {} });
    assert.equal(none.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(none.it.state.registration.after, { status: 6, statusName: '撤销报名', activityPrice: 100.5, activityStock: 0 });
    assert.deepEqual(none.it.readBack.mismatched.map((m) => m.field), ['enrolled']);
    assert.deepEqual([none.it.readBack.reads, none.h.sleeps.filter((s) => s === 2000).length, none.st.polls], [4, 3, 1]);
});

test('no task id in the submit answer: the report says no task was followed', async () => {
    const x = await run({ price: '100.5', execute: true }, { submit: ok({}), effect: (st) => st.registered.push(registeredRow()) });
    assert.deepEqual([x.it.readBack.info.taskId, x.it.readBack.info.taskState, x.it.readBack.info.taskPolls], [null, null, 0]);
});

/** A run whose requests are answered by `faultFor(pathname)` where it returns something ({statusCode, headers, body} | {error} | {throws}), and by the simulated platform elsewhere. */
async function runFaulting(faultFor, cfg = {}, opts = {}) {
    const p = platform(cfg);
    const h = harness(p.handler);
    const seen = [];
    h.ctx.transportFactory = () => new HttpTransport({
        session, note: () => {},
        send: async (r) => {
            const u = new URL(r.url);
            seen.push(`${r.method} ${u.pathname.replace('/api/edith/', '')}`);
            const fault = faultFor(u.pathname);
            if (fault?.throws) throw fault.throws;
            if (fault) return fault;
            const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) };
            return { statusCode: 200, headers: {}, body: JSON.stringify(p.handler(entry)) };
        },
    });
    const out = await cmd.run({ ...CLEAN, price: '100.5', execute: true, ...opts }, h.ctx);
    return { out, it: out.result.items[0], st: p.st, seen };
}

test('a failure while following the task: a login, risk-control, network or DevTools stop ends the read-back at once; any other read error is a note and the registered row still decides', async () => {
    const stops = [
        ['login (HTTP 401)', () => ({ statusCode: 401, headers: {}, body: '{}' }), 77],
        ['risk control (HTTP 461)', () => ({ statusCode: 461, headers: {}, body: '{}' }), 1],
        ['no answer (network failure)', () => ({ error: 'ECONNRESET' }), 1],
        ['DevTools closed', () => ({ throws: new XhsError('CDP_CLOSED', 'the DevTools connection is closed') }), 1],
        ['DevTools unreachable', () => ({ throws: new XhsError('CDP_UNREACHABLE', 'cannot reach the debugging endpoint') }), 1],
    ];
    for (const [why, fault, code] of stops) {
        const x = await runFaulting((pathname) => (pathname === DETAIL ? fault() : null));
        assert.equal(x.it.outcome, 'ACCEPTED_UNVERIFIED', why);
        assert.match(x.it.detail, /the read-back failed/, why);
        assert.equal(x.out.exitCode, code, why);
        assert.equal(x.st.submits.length, 1, why);
        assert.equal(x.seen.at(-1), 'GET long_task/task/detail', `${why}: the registered list is not read after a stop`);
    }
    const soft = await runFaulting((pathname) => (pathname === DETAIL ? { statusCode: 200, headers: {}, body: JSON.stringify({ code: 500, success: false, msg: '服务繁忙' }) } : null));
    assert.equal(soft.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(soft.it.detail, /the task could not be followed \(.*服务繁忙.*\); the registered list is read instead and nothing is submitted again/);
    assert.deepEqual([soft.it.readBack.matched.sort(), soft.it.readBack.info.taskState, soft.st.submits.length, soft.out.exitCode], [['activityPriceFen', 'enrolled'], null, 1, 1]);
    assert.equal(soft.seen.at(-1), 'POST campaign/search-signup-target', 'the row is read although the task could not be followed');
});

test('plan numbers, amounts and stocks at their edges: a number as a caller may hand it over, 1 as the smallest plan and stock, a non-finite number is no amount', () => {
    assert.equal(checkPlanNumber('1'), 1);
    assert.throws(() => checkPlanNumber(0), (e) => usage(e) && /got "0"/.test(e.message));
    assert.equal(parseYuan(12.5, '--price').text, '12.5');
    assert.equal(parseYuan(' 7 ', '--price').fen, 700);
    for (const bad of [NaN, Infinity, -Infinity, true, null, {}, []]) assert.throws(() => parseYuan(bad, '--price'), usage, String(bad));
    assert.equal(parseStock(12, '--stock'), 12);
    assert.equal(parseStock(' 7 ', '--stock'), 7);
    assert.equal(parseStock('1', '--stock'), 1);
    assert.deepEqual([fenToYuan(1005), fenToYuan(100), fenToYuan(99), fenToYuan(0.5)], ['10.05', '1', '0.99', '0.01'], 'two decimals, even for a fraction of a fen');
});

test('continueFlagProblem: JSON texts count as levels (three texts inside texts fit, four do not), eight arrays fit', () => {
    const wrap = (n) => { let v = JSON.stringify({ x: 1 }); for (let i = 0; i < n; i += 1) v = JSON.stringify({ a: v }); return v; };
    assert.equal(continueFlagProblem(wrap(3)), null);
    assert.match(continueFlagProblem(wrap(4)), /nested deeper than 8 levels/);
    let eight = { x: 1 };
    for (let i = 0; i < 8; i += 1) eight = [eight];
    assert.equal(continueFlagProblem(eight), null);
});

test('the registry\'s row checks on their own: a row that is not an object, a row id that is not an id, form_value as an object, a price of 1 / 0.5 / 0.01 is a price, Infinity is not', () => {
    const bad = (rows, re, why) => assert.throws(() => assertWriteRequest(submit({ ...GOOD, data_list: rows }), 'activity.enroll.items'), (e) => refused(e) && re.test(e.message), why);
    for (const row of [5, null, 'x', [1]]) bad([row], /a data_list row must be an object/, JSON.stringify(row));
    bad([{ sku_id: 'x' }], /sku_id must be an id/, 'a short id');
    bad([{ sku_id: SKU, form_value: { a: 1 } }], /form_value must be a JSON text/, 'form_value as an object');
    for (const price of [1, 0.5, 0.01, '1', '0.5']) assert.equal(assertWriteRequest(submit({ ...GOOD, data_list: [{ sku_id: SKU, activity_price: price }] }), 'activity.enroll.items').id, 'activity.enroll.items', String(price));
    const infinite = `{"task_name":"batch_create_campaign_items","module_name":"campaign","input":{"extra":{"activity_id":"${ACT}","sub_activity_id":"${SUB}","excel_type":1,"data_type":2,"data_list":[{"sku_id":"${SKU}","activity_price":1e999}]}},"subsystem_alias":"ark"}`;
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${SUBMIT}`, body: infinite }, 'activity.enroll.items'), refused);
});

test('dialogOfAnswer edges: a title or a text alone is a dialog, a title next to the envelope is not, long texts are cut at 80 / 400 / 40 characters and the buttons at six', () => {
    assert.equal(dialogOfAnswer({ data: { title: 'T' } }).platformDialog.title, 'T');
    assert.equal(dialogOfAnswer({ data: { content: 'C' } }).platformDialog.content, 'C');
    assert.equal(dialogOfAnswer({ data: { title: 5, content: 5 } }), null);
    assert.equal(dialogOfAnswer({ code: 402, title: 'T', content: 'C' }), null, 'a title next to the envelope is not a dialog');
    const buttons = Array.from({ length: 8 }, (_, i) => (i === 0 ? `button-${'z'.repeat(50)}` : `b${i}`));
    const long = dialogOfAnswer({ data: { reject_dialog: { title: 'x'.repeat(100), content: 'y'.repeat(500), buttons } } });
    assert.equal(long.platformDialog.title, `${'x'.repeat(80)}…`);
    assert.equal(long.platformDialog.content, `${'y'.repeat(400)}…`);
    assert.equal(long.platformDialog.buttons.length, 6);
    assert.equal(long.platformDialog.buttons[0], `${`button-${'z'.repeat(50)}`.slice(0, 40)}…`);
    assert.ok(long.detail.startsWith(`[the platform asked for a confirmation (data.reject_dialog): ${'x'.repeat(80)}… — ${'y'.repeat(400)}…; buttons: `));
    const exact = dialogOfAnswer({ data: { dialog: { title: 't'.repeat(80), content: 'c'.repeat(400) } } });
    assert.deepEqual([exact.platformDialog.title.length, exact.platformDialog.content.length], [80, 400]);
});

test('parse edges of the shared readers: names, form shapes, form list flags, a validator that is no object, protocol text, guarantee fee and text, pool, relations, registered prices', () => {
    assert.equal(parseSubActivity(subDetail({ name: '示例名' }), SUB).name, '示例名');
    assert.equal(parseSubActivity({ ...subDetail(), name: undefined }, SUB).name, null);
    for (const bad of ['null', '5', '"x"', 'true', '{"schema":5,"extends":{}}', '{"schema":{},"extends":5}', '{"schema":[],"extends":{}}']) assert.throws(() => parseFormConfig(bad), mismatch, bad);
    const form = cloneJson(SHAPES.formConfig.priceForm);
    const table = (f) => f.schema.properties.array;
    const noItems = cloneJson(form);
    delete table(noItems).items;
    assert.throws(() => parseFormConfig(JSON.stringify(noItems)), mismatch);
    const arrayItems = cloneJson(form);
    table(arrayItems).items.type = 'array';
    assert.throws(() => parseFormConfig(JSON.stringify(arrayItems)), mismatch);
    const textItems = cloneJson(form);
    table(textItems).items = 'x';
    assert.throws(() => parseFormConfig(JSON.stringify(textItems)), mismatch);
    const strValidator = cloneJson(form);
    table(strValidator).items.properties.column4.properties.activityPrice['x-validator'] = 'required';
    assert.match(parseFormConfig(JSON.stringify(strValidator)).unsupported, /validator that is not an object/);
    const withFlags = cloneJson(form);
    withFlags.extends.formList = [
        { key: 'a', type: 'STRING', required: 1 }, { key: 'b', type: 'STRING', required: 0 }, { key: 'c', type: 'STRING', required: true }, { key: 'd', type: 'STRING', required: false, name: '备注' }, { key: 'e', type: 'STRING' },
    ];
    assert.deepEqual(parseFormConfig(JSON.stringify(withFlags)).formList.map((f) => [f.key, f.required, f.name]), [['a', true, null], ['b', false, null], ['c', true, null], ['d', false, '备注'], ['e', false, null]]);

    for (const info of [{ has_signed: true, protocol_info: {} }, { has_signed: true, protocol_info: { protocol_content: null } }, { has_signed: true, protocol_info: { protocol_content: '' } }, { has_signed: true }]) {
        const p = parseProtocolInfo(info);
        assert.deepEqual([p.contentLength, p.contentDigest], [0, null], JSON.stringify(info));
    }
    assert.equal(parseProtocolInfo({ has_signed: false, protocol_info: { protocol_content: 'abc' } }).contentLength, 3);

    const fee = (extra) => parseGuarantee({ verify: false, guarantee_requirements: [{ type: 19, value: 1, up_to_standard: false, extra_info: extra }] }).requirements[0].feeFen;
    assert.equal(fee('{"price":150}'), 150);
    for (const none of ['"x"', 'null', '[1]', '5', '{"price":"150"}', '{}', '']) assert.equal(fee(none), null, none);
    assert.equal(parseGuarantee({ verify: false, guarantee_requirements: [], guarantee_desc: '说明' }).desc, '说明');
    assert.equal(parseGuarantee({ verify: false, guarantee_requirements: [] }).desc, null);

    assert.equal(parsePoolItem({ total: 1, items: [] }, ITEM), null);
    const group = (relationType, rel) => parsePriceRequirements({ requirements: [{ relationType, priceCompareInfos: [{ comparePrice: 100, relationType: rel }] }] })[0];
    assert.deepEqual([group(1, 2).relation, group(0, 2).relation], ['OR', 'AND']);
    for (const rel of [2, 3, 4, 5, 6]) assert.equal(group(0, rel).compares[0].relationType, rel);
    for (const rel of [1, 7]) assert.throws(() => group(0, rel), mismatch, String(rel));
    assert.throws(() => group(2, 2), mismatch);

    for (const bad of [{ total: 1, targets: {} }, { total: 1, targets: [null] }, { total: 1, targets: [[1]] }]) assert.throws(() => parseRegisteredRows(bad, SKU), mismatch, JSON.stringify(bad));
    const price = (p) => parseRegisteredRows({ total: 1, targets: [{ target_id: SKU, status: 2, activity_price: p }] }, SKU).rows[0].activityPrice;
    assert.deepEqual([price(88), price('88.5'), price(0)], [88, 88.5, 0]);
    for (const none of ['abc', '12.345', true, null, undefined, Infinity, NaN, {}]) assert.equal(price(none), null, String(none));
});

test('the eight registered writes of this package, as the registry holds them: method, path, reach, way back, reading command, keys; none has been run live', () => {
    const task = ['task_name', 'module_name', 'input', 'subsystem_alias'];
    const table = [
        ['activity.enroll.items', '/api/edith/long_task/task/submit', 'activity.registration.withdraw', 'activity-enroll', task],
        ['activity.protocol.sign', '/api/edith/campaign/sign_protocol', null, 'activity-sign', ['activity_id', 'sub_activity_id', 'action']],
        ['activity.guarantee.open', '/api/edith/campaign/sub_activity/*/seller_guarantee', null, 'activity-sign', ['enable_list']],
        ['activity.delegate.protocol.sign', '/api/edith/campaign/delegate/protocal/sign', null, 'long-term-signup', ['delegatePlanId']],
        ['activity.delegate.enroll', '/api/edith/long_task/task/submit', 'activity.delegate.withdraw', 'activity-delegate', task],
        ['activity.delegate.price_edit', '/api/edith/campaign/delegate/price/edit', 'self', 'activity-delegate', ['delegatePlanId', 'items']],
        ['activity.delegate.withdraw', '/api/edith/campaign/delegate/withdraw', null, 'activity-delegate', ['delegatePlanId', 'recordIds']],
        ['activity.delegate.withdraw_batch', '/api/edith/long_task/task/submit', null, 'activity-delegate', task],
    ];
    for (const [id, path, undo, read, keys] of table) {
        const e = writeEntry(id);
        assert.deepEqual([e.method, e.path, e.risk, e.undo, e.read, e.keys, e.live, e.retired, typeof e.check], ['POST', path, 'money', undo, read, keys, null, undefined, 'function'], id);
        assert.ok(e.note.length > 100 && e.evidence.length > 100, `${id} says what it is and where it comes from`);
    }
});

test('dry-execute (tools/dry-execute.mjs): the whole execution path runs through a transport that lets only reads through — every gate is read, the submit is refused and reported with its request, nothing reaches the platform', async () => {
    const now = Math.floor(Date.now() / 1000);
    const p = platform({ sub: subDetail({ entry_start_time: now - DAY, entry_end_time: now + 30 * DAY }) });
    const argv = ['--activity-id', ACT, '--sub-activity-id', SUB, '--item-id', ITEM, '--sku-id', SKU, '--price', '100.5'];
    const r = await dryExecute({ mod: cmd, argv, env: {}, note: () => {}, makeTransport: transportOf(p.handler) });
    assert.equal(r.error, null);
    assert.deepEqual(r.refused, ['POST /api/edith/long_task/task/submit']);
    assert.deepEqual(r.reads.map((x) => x.replace('/api/edith/', '')), SEND_SEQ, 'every gate was read through the wrapper');
    assert.equal(p.st.submits.length, 0, 'nothing reached the platform');
    const row = r.result.items[0];
    assert.equal(row.outcome, 'INDETERMINATE');
    assert.match(row.detail, /\[DRY-EXECUTE\] refused a non-read: POST \/api\/edith\/long_task\/task\/submit/);
    assert.deepEqual(row.request.body.input.extra.data_list, [{ activity_price: 100.5, form_value: JSON.stringify({ sku_id: SKU }), sku_id: SKU }]);
    // a gate that says no is the command's own verdict, with no send attempted
    const gated = await dryExecute({ mod: cmd, argv: [...argv.slice(0, -1), '999'], env: {}, note: () => {}, makeTransport: transportOf(platform({ sub: subDetail({ entry_start_time: now - DAY, entry_end_time: now + 30 * DAY }) }).handler) });
    assert.deepEqual([gated.refused, gated.result.items[0].outcome], [[], 'STATE_CONFLICT']);
});

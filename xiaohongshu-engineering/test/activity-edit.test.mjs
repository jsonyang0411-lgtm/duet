// `activity-edit` (修改设置 and 价格反馈) against a simulated platform that answers what the page's code says the real one does. The account has no registered row, so the row shape is
// the page's and every value is fictitious. What is asserted: the page's own rules (status 2 / 3, the end, the fields the form has, after approval 活动价 only down and 活动库存 only up),
// the WHOLE form body the drawer submits (the unchanged editable fields at their current value, the primary key echoed), that nothing is sent unless the page would allow the change,
// what is read before and after, every outcome that is not clean, that no name of the account is in a result, and that a write never goes over direct HTTP.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ACTIVITY_TYPE, APPEAL_LIMITS, PRICE_ACTIVITY_TYPES, STATUS, STATUS_NAMES, appealBody, editBody, editObserved, editRequested, editableFields, judgeAppeal, judgeEdit, parseAppeal, parseFormJson,
    parsePrice, parseStock, readFormConfig, readSubActivity, readTargetRow, refusalOf,
} from '../src/ark/activity-write.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import * as cmd from '../src/commands/activity-edit.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { NOW, harness, mismatch, usage } from './support/http-harness.mjs';
import { END, ITEM, ITEM2, PAST, SECRETS, SKU, SKU2, SUB, formConfig, platform, row, subActivity } from './support/activity-platform.mjs';

const BASE = '/api/edith/campaign';
const NOW_MS = NOW.getTime();
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const IMG = 'https://img.example/uploaded-1.png';
const APPEAL = { appeal: true, 'target-id': ITEM, 'item-id': ITEM, reason: 'The same shop sells the same item for less on Taobao: see the links.', 'outer-shop-name': 'Other Shop', 'outer-shop-url': 'https://shop.example/a', 'outer-product-link': 'https://shop.example/a/item/1', 'image-url': [IMG] };

const run = async (opts = {}, cfg = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, ...opts }, h.ctx);
    return { out, r: out.result, it: out.result.items[0], h, st: p.st };
};
const sub = (over) => readSubActivity(subActivity(over), SUB);
const asRow = (over) => readTargetRow(row(over));
const stockSub = (over = {}) => ({ type: 1, lockStock: true, fields: ['activityPrice', 'activityStock'], ...over });
const writeOf = (h) => h.seen.find((s) => s.method === 'PUT');

// ════════ the form ════════

test('editableFields: the page\'s wh() — under each ArrayTable.Column the fields that are neither void nor Preview*; a FormLayout\'s direct children; anything else is null', () => {
    const schemaOf = (cfg) => JSON.parse(formConfig(cfg)).schema;
    assert.deepEqual(editableFields(schemaOf({ fields: ['activityPrice'] })), ['activityPrice']);
    assert.deepEqual(editableFields(schemaOf({ fields: ['activityPrice', 'activityStock', '__note'] })), ['activityPrice', 'activityStock', '__note']);
    assert.deepEqual(editableFields(schemaOf({ fields: [] })), [], 'an item-level form has nothing to edit');
    assert.deepEqual(editableFields(schemaOf({ fields: ['activityPrice', '__a'], layout: 'form' })), ['activityPrice', '__a']);
    // the real 限时特价 form_config (read 2026-10-13), reduced to its columns
    const real = JSON.parse(readFixtureText());
    assert.deepEqual(editableFields(real.schema), ['activityPrice']);
    for (const bad of [null, [], { type: 'array' }, { type: 'object' }, { type: 'object', properties: {} }, { type: 'object', properties: { a: { type: 'void' }, b: { type: 'void' } } },
        { type: 'object', properties: { a: { type: 'void', 'x-component': 'Other' } } }, { type: 'object', properties: { a: { type: 'array', 'x-component': 'ArrayTable', items: { type: 'string' } } } }]) {
        assert.equal(editableFields(bad), null, JSON.stringify(bad));
    }
});

// the real form_config of a 限时特价 sub-activity, as read on 2026-10-13 (columns only: the platform's own configuration, nothing of the account)
function readFixtureText() {
    const col = (name, field) => ({ type: 'void', 'x-component': 'ArrayTable.Column', properties: { [name]: field } });
    return JSON.stringify({
        schema: { type: 'object', properties: { array: { type: 'array', 'x-component': 'ArrayTable', items: { type: 'object', properties: {
            column0: col('index', { type: 'void', 'x-component': 'ArrayTable.Index' }),
            column1: col('skuId', { type: 'string', 'x-component': 'PreviewGoods.Sku' }),
            column2: col('goodsPrice', { type: 'number', 'x-component': 'PreviewText.Currency' }),
            column3: col('stock', { type: 'number', 'x-component': 'PreviewText' }),
            column4: col('activityPrice', { type: 'number', 'x-component': 'InputNumber', 'x-validator': { maximum: 99999999, minimum: 0.01, required: true } }),
            column5: col('activityValidatePrice', { type: 'number', 'x-component': 'PreviewActivityValidatePrice' }),
            column6: col('discount', { type: 'number', 'x-component': 'PreviewDiscount' }),
            operations: { type: 'void', 'x-component': 'ArrayTable.Column', properties: { remove: { type: 'void', 'x-component': 'ArrayTable.Remove' } } },
        } } } } },
        extends: { primary: 'sku_id', formList: [{ key: 'sku_id', type: 'STRING' }, { key: 'activity_price', type: 'DOUBLE' }] },
    });
}

test('parsePrice / parseStock / parseFormJson: 元 with at most 2 decimals and at least 0.1; pieces; a JSON object of "__" fields', () => {
    assert.deepEqual([parsePrice('12'), parsePrice('12.5'), parsePrice('0.10'), parsePrice(' 99999999 ')], [12, 12.5, 0.1, 99999999]);
    for (const bad of ['', 'x', '12.345', '-1', '0.09', '0', '100000000', '1e3', '12,5', '.5', '5.']) assert.throws(() => parsePrice(bad), usage, bad);
    assert.deepEqual([parseStock('1'), parseStock('250000')], [1, 250000]);
    for (const bad of ['', '0', '-3', '1.5', 'x', '1000000000', '01']) assert.throws(() => parseStock(bad), usage, bad);
    assert.deepEqual(parseFormJson('{"__note":"a","__n":2}'), { __note: 'a', __n: 2 });
    for (const bad of ['', 'x', '[]', '{}', '{"note":1}', '{"__a":1,"b":2}', '5', 'null']) assert.throws(() => parseFormJson(bad), usage, bad);
});

// ════════ the page's rules ════════

test('judgeEdit: showEdit and the edited-price / edited-stock validators — status 2 / 3, not ended, a type with a price or lock_stock, after approval only down / only up, the sellable bound', () => {
    const j = (rowOver = {}, subOver = {}, want = { price: 10 }) => judgeEdit({ sub: sub(subOver), row: asRow(rowOver), want, nowMs: NOW_MS });
    // a price change on a 活动中 row: down is fine, equal is no change, up is refused
    assert.equal(j({ status: 3 }, {}, { price: 12 }).ready, true);
    assert.equal(j({ status: 3, activity_price: 12.5 }, {}, { price: 12.5 }).atDesired, true);
    assert.match(j({ status: 3, activity_price: 12.5 }, {}, { price: 12.51 }).conflict, /仅支持下调活动价格.*12.51 is above the current 12.5/);
    // before approval it may go up
    assert.equal(j({ status: 2, activity_price: 12.5 }, {}, { price: 20 }).ready, true);
    for (const status of [4, 5, 6, 7, 8, 9, 12, 13]) assert.match(j({ status }).conflict, new RegExp(`this registration is ${status} `), `status ${status}`);
    assert.match(j({}, { end: PAST }).conflict, /has ended/);
    assert.match(j({}, { type: 3 }).conflict, /type 3 sub-activity has no 活动价 or 活动库存/);
    assert.match(j({}, { type: 16 }).conflict, /定金预售/);
    assert.match(j({}, { form: '' }).conflict, /sent no form_config/);
    assert.throws(() => j({}, { form: JSON.stringify({ schema: { type: 'object' } }) }), (e) => mismatch(e) && /not a layout the page reads/.test(e.message));
    assert.match(j({}, { fields: ['activityPrice', 'deposit'] }).conflict, /fields this command does not carry \(deposit\)/);
    assert.match(j({}, { fields: [], type: 1 }).conflict, /no editable field/);
    assert.match(j({ sku_target_info: JSON.stringify({ item_id: ITEM, tax_type: 1 }) }).conflict, /tax type is 1/);
    assert.equal(j({ sku_target_info: JSON.stringify({ item_id: ITEM, tax_type: -1 }) }).ready, true, 'an unknown tax type is not 跨境');
    // fields the sub-activity does not have
    assert.match(j({}, { type: 3, lockStock: true, fields: ['activityStock'] }, { price: 10 }).conflict, /has no 活动价/);
    assert.match(j({}, {}, { stock: 5 }).conflict, /does not lock stock/);
    assert.match(j({}, { lockStock: true, fields: ['activityPrice'] }, { stock: 5 }).conflict, /no editable 活动库存 field/);
    assert.match(j({}, { fields: ['__a'] }, { price: 10 }).conflict, /no editable 活动价 field/);
    // the stock rules
    const s = (rowOver, want) => j(rowOver, stockSub(), want);
    assert.equal(s({ status: 3 }, { stock: 11 }).ready, true);
    assert.match(s({ status: 3 }, { stock: 9 }).conflict, /仅支持上调活动库存/);
    assert.equal(s({ status: 2 }, { stock: 3 }).ready, true, 'before approval it may go down');
    assert.match(s({ status: 3 }, { stock: 51 }).conflict, /above the SKU's sellable stock 50 \(the page: 活动库存需小于商品总库存\)/, 'approved: 40 + the 10 locked');
    assert.equal(s({ status: 3 }, { stock: 50 }).ready, true);
    assert.match(s({ status: 2 }, { stock: 41 }).conflict, /sellable stock 40/);
    assert.throws(() => s({ sku_target_info: JSON.stringify({ item_id: ITEM }) }, { stock: 11 }), (e) => mismatch(e) && /sellable stock is not stated/.test(e.message));
    assert.throws(() => s({ activity_stock: undefined }, { stock: 11 }), (e) => mismatch(e) && /activity_stock is not stated/.test(e.message));
    assert.throws(() => j({ activity_price: undefined }, {}, { price: 10 }), (e) => mismatch(e) && /activity_price is not stated/.test(e.message));
    // a form value the form does not have
    assert.match(j({}, {}, { formValue: { __x: 1 } }).conflict, /names fields the form does not have \(__x\)/);
});

test('judgeEdit builds the page\'s WHOLE value set: every editable field, the unchanged ones at their current value; a "__" field is sent whole, current values included', () => {
    const j = (rowOver, subOver, want) => judgeEdit({ sub: sub(subOver), row: asRow(rowOver), want, nowMs: NOW_MS });
    const both = j({ status: 3 }, stockSub(), { price: 11 });
    assert.deepEqual(both.send, { activityPrice: 11, activityStock: 10 }, 'the stock is not changed but goes with its current value');
    assert.equal(both.sendForm, null);
    const only = j({ status: 3 }, {}, { price: 11 });
    assert.deepEqual(only.send, { activityPrice: 11 }, 'the form has no stock field: none is sent');
    const form = j({ status: 3, form_value: JSON.stringify({ __a: 'old', __b: 'keep', __stray: 'not in the schema' }) }, { fields: ['activityPrice', '__a', '__b'] }, { formValue: { __a: 'new' } });
    assert.deepEqual(form.sendForm, { __a: 'new', __b: 'keep' }, 'the other fields travel at their current value; a key the schema does not have does not');
    assert.deepEqual(form.send, { activityPrice: 12.5 });
    // no change at all
    assert.equal(j({ status: 3, form_value: JSON.stringify({ __a: 'same' }) }, { fields: ['activityPrice', '__a'] }, { formValue: { __a: 'same' } }).atDesired, true);
    assert.equal(j({ status: 3 }, stockSub(), { price: 12.5, stock: 10 }).atDesired, true);
    assert.equal(j({ status: 3 }, stockSub(), { price: 12.5, stock: 11 }).ready, true);
});

test('editBody: the page\'s order (ids, the form\'s fields, the primary key echo, form_value as JSON text), snake_case on the wire; editRequested / editObserved compare to the cent', () => {
    assert.deepEqual(editBody({ subActivityId: SUB, targetId: SKU, send: { activityPrice: 11 }, sendForm: null, primary: 'sku_id' }), { sub_activity_id: SUB, target_id: SKU, activity_price: 11, sku_id: SKU });
    assert.deepEqual(Object.keys(editBody({ subActivityId: SUB, targetId: ITEM, send: { activityPrice: 11, activityStock: 9 }, sendForm: { __a: 1 }, primary: 'item_id' })),
        ['sub_activity_id', 'target_id', 'activity_price', 'activity_stock', 'item_id', 'form_value']);
    assert.equal(editBody({ subActivityId: SUB, targetId: SKU, send: {}, sendForm: { __note: 'x' } }).form_value, '{"__note":"x"}');
    assert.equal('sku_id' in editBody({ subActivityId: SUB, targetId: SKU, send: { activityPrice: 1 } }), false, 'no primary: nothing echoed');
    assert.deepEqual(editRequested({ price: 11, stock: 9, formValue: { __a: 1 } }), { activityPrice: 11, activityStock: 9, formValue: { __a: 1 } });
    assert.deepEqual(editObserved(asRow({ activity_price: 11.004 }), { price: 11 }), { activityPrice: 11 }, 'to the cent');
    assert.deepEqual(editObserved(asRow({ activity_price: '11.00' }), { price: 11 }), { activityPrice: 11 });
    assert.deepEqual(editObserved(asRow({ form_value: JSON.stringify({ __a: 1, __b: 2 }) }), { formValue: { __a: 1 } }), { formValue: { __a: 1 } });
    assert.deepEqual(editObserved(asRow({ form_value: JSON.stringify({ __b: 2 }) }), { formValue: { __a: 1 } }), { formValue: undefined }, 'a field the row does not show is not read back');
    assert.throws(() => editBody({ subActivityId: 'x', targetId: SKU, send: {} }), usage);
});

// ════════ the write guard ════════

test('the registered edit: MONEY, no undo, the page\'s keys; the guard holds the ids of path and body, the number formats, the form_value text', () => {
    const e = writeEntry('activity.registration.edit');
    assert.deepEqual([e.method, e.path, e.risk, e.undo, e.live], ['PUT', '/api/edith/campaign/v2/sub_activity/*/target/*', RISK.MONEY, null, null]);
    const req = (body, path = `${BASE}/v2/sub_activity/${SUB}/target/${SKU}`, search = '') => ({ method: 'PUT', url: `https://ark.xiaohongshu.com${path}${search}`, body: JSON.stringify(body), headers: [] });
    const ids = { sub_activity_id: SUB, target_id: SKU };
    assert.equal(assertWriteRequest(req({ ...ids, activity_price: 11, sku_id: SKU }), 'activity.registration.edit').id, 'activity.registration.edit');
    assert.equal(assertWriteRequest(req({ ...ids, activity_stock: 9 }), 'activity.registration.edit').id, 'activity.registration.edit');
    assert.equal(assertWriteRequest(req({ ...ids, form_value: '{"__a":1}' }), 'activity.registration.edit').id, 'activity.registration.edit');
    assert.equal(assertWriteRequest(req({ sub_activity_id: SUB, target_id: ITEM, activity_price: 11, item_id: ITEM }, `${BASE}/v2/sub_activity/${SUB}/target/${ITEM}`), 'activity.registration.edit').id, 'activity.registration.edit');
    for (const [bad, re, why] of [
        [{ ...ids }, /no field to change/, 'nothing to change'],
        [{ ...ids, activity_price: '11' }, /number of 元/, 'a text price'],
        [{ ...ids, activity_price: 11.123 }, /2 decimals/, 'three decimals'],
        [{ ...ids, activity_price: 0.05 }, /0.1 to 99999999/, 'under 0.1'],
        [{ ...ids, activity_price: 1e9 }, /0.1 to 99999999/, 'over the maximum'],
        [{ ...ids, activity_stock: 0 }, /whole number of pieces/, 'zero stock'],
        [{ ...ids, activity_stock: 1.5 }, /whole number of pieces/, 'a fractional stock'],
        [{ ...ids, activity_price: 11, confirm: true }, /confirm/, 'a key the page does not send'],
        [{ ...ids, activity_price: 11, ignore_warning: true }, /ignore_warning/, 'a continue flag'],
        [{ ...ids, activity_price: 11, extra_info: '{}' }, /extra_info/, 'the sample-shipment form of the same path'],
        [{ sub_activity_id: SUB, target_id: SKU2, activity_price: 11 }, /two ids of the path/, 'another target in the body'],
        [{ sub_activity_id: ITEM, target_id: SKU, activity_price: 11 }, /two ids of the path/, 'another sub-activity in the body'],
        [{ ...ids, activity_price: 11, sku_id: SKU2 }, /primary key echo/, 'a primary key that is not the target'],
        [{ ...ids, activity_price: 11, sku_id: SKU, item_id: SKU }, /both sku_id and item_id/, 'two primary keys'],
        [{ ...ids, form_value: { __a: 1 } }, /JSON text of an object/, 'form_value not as text'],
        [{ ...ids, form_value: 'oops' }, /JSON text/, 'form_value not JSON'],
        [{ ...ids, form_value: '[]' }, /JSON text of an object/, 'form_value a list'],
        [{ ...ids, form_value: '{}' }, /at least one field/, 'form_value empty'],
        [{ ...ids, form_value: '{"activity_price":1}' }, /only the form's "__" fields/, 'a top-level field hidden in form_value'],
    ]) assert.throws(() => assertWriteRequest(req(bad), 'activity.registration.edit'), (e2) => refused(e2) && re.test(e2.message), why);
    assert.throws(() => assertWriteRequest(req({ ...ids, activity_price: 11 }, `${BASE}/sub_activity/${SUB}/target/${SKU}`), 'activity.registration.edit'), refused, 'the legacy PUT path is not this write');
    assert.throws(() => assertWriteRequest(req({ ...ids, activity_price: 11 }, undefined, '?force=1'), 'activity.registration.edit'), refused, 'a query');
    assert.throws(() => assertWriteRequest({ ...req({ ...ids, activity_price: 11 }), method: 'POST' }, 'activity.registration.edit'), refused);
});

// ════════ the command: 修改设置 ════════

test('preview: the PUT with the fields asked for — nothing read, nothing sent; the request passes the registry', async () => {
    const { r, it, h, out } = await run({ price: '11.50', stock: '20' });
    assert.deepEqual([h.seen.length, out.exitCode, r.executed, it.outcome, r.summary.overall], [0, 0, false, 'PREVIEW', 'PREVIEW_ONLY']);
    assert.equal(it.request.method, 'PUT');
    assert.equal(it.request.url, `https://ark.xiaohongshu.com${BASE}/v2/sub_activity/${SUB}/target/${SKU}`);
    assert.deepEqual(it.request.body, { sub_activity_id: SUB, target_id: SKU, activity_price: 11.5, activity_stock: 20 });
    assert.deepEqual(r.change, { activityPrice: '11.5 元', activityStock: '20 件' });
    assert.deepEqual([r.write.id, r.write.risk, r.write.undo], ['activity.registration.edit', 'money', null]);
    assert.match(r.note, /only the fields asked for/);
    assert.equal(assertWriteRequest({ method: 'PUT', url: it.request.url, body: JSON.stringify(it.request.body), headers: [] }, r.write.id).id, r.write.id);
});

test('execute (a 活动中 price cut): the sub-activity and the row are read, ONE PUT with the page\'s whole form (id echo included), the row read again → VERIFIED_SUCCESS; no undo (one-way)', async () => {
    const { r, it, h, st, out } = await run({ price: '11', execute: true });
    assert.deepEqual(h.seen.map((s) => s.method), ['GET', 'POST', 'PUT', 'POST']);
    assert.deepEqual([it.outcome, out.exitCode, r.summary.overall, st.writes.length], ['VERIFIED_SUCCESS', 0, 'VERIFIED', 1]);
    assert.deepEqual(writeOf(h).body, { sub_activity_id: SUB, target_id: SKU, activity_price: 11, sku_id: SKU });
    assert.equal(writeOf(h).rawBody, JSON.stringify({ sub_activity_id: SUB, target_id: SKU, activity_price: 11, sku_id: SKU }));
    assert.deepEqual(it.readBack.matched, ['activityPrice']);
    assert.deepEqual(it.state.registration, { status: { before: 3, after: 3 }, activityPrice: { before: 12.5, after: 11 }, activityStock: { before: 10, after: 10 } });
    assert.equal('undo' in it, false, 'a 活动中 price cut cannot be put back from this form');
    assert.equal(h.notes.some((n) => /\[WRITE\]/.test(n)), true);
});

test('execute (a 待审核 row): a price rise and a stock change go with the form\'s other field; the undo hint puts the old values back', async () => {
    const { it, h } = await run({ price: '20', stock: '30', execute: true }, { sub: subActivity(stockSub()), rows: [row({ status: 2 })] });
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(writeOf(h).body, { sub_activity_id: SUB, target_id: SKU, activity_price: 20, activity_stock: 30, sku_id: SKU });
    assert.deepEqual(it.readBack.matched, ['activityPrice', 'activityStock']);
    assert.equal(it.undo, `xhs activity-edit --sub-activity-id ${SUB} --target-id ${SKU} --price 12.5 --stock 10 --execute   (the registration was 待审核: its old values may be put back; once 活动中 the page only lets 活动价 go down and 活动库存 up)`);
    // only the stock asked: the price goes along unchanged
    const stockOnly = await run({ stock: '25', execute: true }, { sub: subActivity(stockSub()), rows: [row({ status: 3 })] });
    assert.deepEqual(writeOf(stockOnly.h).body, { sub_activity_id: SUB, target_id: SKU, activity_price: 12.5, activity_stock: 25, sku_id: SKU });
    assert.equal(stockOnly.it.outcome, 'VERIFIED_SUCCESS');
});

test('execute: an item-level form echoes item_id, and a "__" field travels whole with the other "__" fields at their current value', async () => {
    const cfg = { sub: subActivity({ type: 1, primary: 'item_id', fields: ['activityPrice', '__note', '__kind'] }), rows: [row({ target_id: ITEM, status: 3, form_value: JSON.stringify({ __note: 'old', __kind: 'a' }) })] };
    const { it, h } = await run({ 'target-id': ITEM, 'form-json': '{"__note":"new"}', execute: true }, cfg);
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(writeOf(h).body, { sub_activity_id: SUB, target_id: ITEM, activity_price: 12.5, item_id: ITEM, form_value: '{"__note":"new","__kind":"a"}' });
    assert.deepEqual(it.readBack.matched, ['formValue']);
});

test('nothing is sent unless the page would let the change be made → STATE_CONFLICT, no PUT; already the requested values → NO_CHANGE_NEEDED', async () => {
    const cases = [
        [{ price: '13' }, {}, /仅支持下调活动价格/, 'a rise after approval'],
        [{ price: '10' }, { rows: [row({ status: 4 })] }, /this registration is 4 /, 'a rejected row'],
        [{ price: '10' }, { sub: subActivity({ end: PAST }) }, /has ended/, 'ended'],
        [{ price: '10' }, { sub: subActivity({ type: 16 }) }, /定金预售/, 'a deposit presale'],
        [{ stock: '5' }, {}, /does not lock stock/, 'stock on a sub-activity that does not lock it'],
        [{ price: '10' }, { rows: [] }, /no registered row has target_id/, 'no such row'],
        [{ price: '10' }, { sub: subActivity({ fields: ['activityPrice', 'deposit'] }) }, /does not carry \(deposit\)/, 'a form with a field this command cannot carry'],
        [{ stock: '60' }, { sub: subActivity(stockSub()) }, /above the SKU's sellable stock 50/, 'over the sellable stock'],
    ];
    for (const [opts, cfg, re, why] of cases) {
        const { it, st, h, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], why);
        assert.match(it.detail, /^nothing was sent: /, why);
        assert.match(it.detail, re, why);
        assert.equal(h.seen.every((s) => s.method !== 'PUT'), true, why);
    }
    const same = await run({ price: '12.5', execute: true });
    assert.deepEqual([same.it.outcome, same.st.writes.length, same.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
});

test('what cannot be read is refused before sending (FAILED, not sent), not guessed: no activity_price in the row, no sellable stock, a form that is not a layout the page reads', async () => {
    const cases = [
        [{ price: '10' }, { rows: [row({ activity_price: undefined })] }, /activity_price is not stated/],
        [{ stock: '11' }, { sub: subActivity(stockSub()), rows: [row({ sku_target_info: JSON.stringify({ item_id: ITEM }) })] }, /sellable stock is not stated/],
        [{ price: '10' }, { sub: subActivity({ form: JSON.stringify({ schema: { type: 'object', properties: { a: { type: 'void' }, b: { type: 'void' } } }, extends: { primary: 'sku_id' } }) }) }, /not a layout the page reads/],
    ];
    for (const [opts, cfg, re] of cases) {
        const { it, st, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, out.exitCode], ['FAILED', true, 0, 1]);
        assert.match(it.detail, /^not sent: the current state could not be read \(/);
        assert.match(it.detail, re);
    }
});

test('a platform that says ok and does nothing → ACCEPTED_UNVERIFIED (the reads repeated, not the PUT); another value than asked → ACCEPTED_UNVERIFIED with what was seen', async () => {
    const none = await run({ price: '11', execute: true }, { edit: 'none' });
    assert.deepEqual([none.it.outcome, none.st.writes.length, none.h.sleeps, none.it.readBack.reads], ['ACCEPTED_UNVERIFIED', 1, [2000, 2000, 2000], 4]);
    assert.deepEqual(none.it.readBack.mismatched, [{ field: 'activityPrice', requested: 11, observed: 12.5 }]);
    assert.match(none.it.recheck, /^xhs activity-signup --sub-activity-id/);
    const other = await run({ price: '11', execute: true }, { edit: 'other' });
    assert.equal(other.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(other.it.readBack.mismatched, [{ field: 'activityPrice', requested: 11, observed: 12 }]);
    const lag = await run({ price: '11', execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.it.readBack.reads, lag.st.writes.length], ['VERIFIED_SUCCESS', 3, 1]);
    const down = await run({ price: '11', execute: true }, { listFailsAfter: true });
    assert.deepEqual([down.it.outcome, down.st.writes.length], ['ACCEPTED_UNVERIFIED', 1]);
});

test('the platform says no (code -1) → FAILED with its words, not read back; a failure row in an ok answer is read back all the same (applied → OBSERVED_DESIRED_STATE, not → FAILED)', async () => {
    const no = await run({ price: '11', execute: true }, { answer: { code: -1, success: false, msg: '活动价不满足价格准入门槛' } });
    assert.deepEqual([no.it.outcome, no.out.exitCode, no.h.seen.length], ['FAILED', 1, 3]);
    assert.match(no.it.detail, /the platform said no: 活动价不满足价格准入门槛/);
    const moved = await run({ price: '11', execute: true }, { data: { success: false, message: '处理中' } });
    assert.equal(moved.it.outcome, 'OBSERVED_DESIRED_STATE');
    const stayed = await run({ price: '11', execute: true }, { edit: 'none', data: { success: false, message: '价格过低' } });
    assert.equal(stayed.it.outcome, 'FAILED');
    assert.match(stayed.it.detail, /refused the object: 价格过低/);
});

test('--read-current shows the WHOLE body the page would submit and what --execute would do; nothing is sent', async () => {
    const { r, it, h, st } = await run({ stock: '25', 'read-current': true }, { sub: subActivity(stockSub()) });
    assert.deepEqual(h.seen.map((s) => `${s.method} ${s.pathname.replace(BASE, '')}`).length, 2);
    assert.equal(st.writes.length, 0);
    assert.deepEqual(it.request.body, { sub_activity_id: SUB, target_id: SKU, activity_price: 12.5, activity_stock: 25, sku_id: SKU });
    assert.deepEqual(r.executeWould, { outcome: 'SEND', note: 'an approved registration may be reviewed again after a change (not known; read it back)' });
    assert.deepEqual(r.current.registration, { status: 3, statusName: '活动中', itemId: ITEM, activityPrice: 12.5, activityStock: 10, sellableStock: 40 });
    assert.deepEqual(r.current.subActivity.formFields, ['activityPrice', 'activityStock']);
    const conflict = await run({ price: '13', 'read-current': true });
    assert.equal(conflict.r.executeWould.outcome, 'STATE_CONFLICT');
    assert.equal(conflict.r.items[0].request.body.activity_price, 13, 'the preview request is the one asked for');
});

// ════════ the command: 价格反馈 ════════

const mixed = (extra = {}) => ({ sub: subActivity({ type: 31, primary: 'item_id', fields: [] }), rows: [row({ target_id: ITEM, status: 13, ...extra })] });

test('parseAppeal: the drawer\'s limits — a reason of 20 to 200 characters, every text at most 200, 1 to 9 http(s) image URLs, none twice', () => {
    const base = { reason: 'x'.repeat(20), shopName: 'Shop', shopUrl: 'https://a.example', productLink: 'https://a.example/1', imageUrls: [IMG] };
    assert.deepEqual(parseAppeal(base), { reasonText: 'x'.repeat(20), outerShopName: 'Shop', outerShopUrl: 'https://a.example', outerProductLink: 'https://a.example/1', imageUrls: [IMG] });
    assert.equal(parseAppeal({ ...base, reason: `  ${'字'.repeat(20)}  ` }).reasonText, '字'.repeat(20), 'trimmed, counted in characters');
    assert.doesNotThrow(() => parseAppeal({ ...base, reason: 'x'.repeat(200), imageUrls: [] }), 'no image is a conflict at --execute, not a usage error (a preview shows the request)');
    for (const bad of [{ reason: 'x'.repeat(19) }, { reason: 'x'.repeat(201) }, { shopName: '' }, { shopName: 'x'.repeat(201) }, { shopUrl: ' ' }, { productLink: '' },
        { imageUrls: Array.from({ length: 10 }, (_, i) => `https://a.example/${i}.png`) }, { imageUrls: ['ftp://a.example/x.png'] }, { imageUrls: ['not a url'] }, { imageUrls: [IMG, IMG] }]) {
        assert.throws(() => parseAppeal({ ...base, ...bad }), usage, JSON.stringify(bad).slice(0, 60));
    }
    assert.deepEqual([APPEAL_LIMITS.reasonMin, APPEAL_LIMITS.textMax, APPEAL_LIMITS.imagesMin, APPEAL_LIMITS.imagesMax, APPEAL_LIMITS.platform], [20, 200, 1, 9, 2]);
});

test('judgeAppeal: only a 混资活动 (31) row in 价格审核失败 13 / 价格反馈失败 15 / 需调整价格 16; the item the request names is the row\'s (or, item-level, the target)', () => {
    const j = (rowOver = {}, subOver = { type: 31 }, itemId = ITEM) => judgeAppeal({ sub: sub(subOver), row: asRow({ status: 13, ...rowOver }), itemId });
    for (const status of [13, 15, 16]) assert.deepEqual([status, j({ status }).ready, j({ status }).itemId], [status, true, ITEM]);
    for (const status of [2, 3, 12, 14, 17]) assert.match(j({ status }).conflict, new RegExp(`this registration is ${status} `));
    assert.match(j({}, { type: 1 }).conflict, /混资活动 \(type 31\) only; this is a type 1/);
    assert.match(j({}, { type: 31 }, ITEM2).conflict, /is not the item of this registration/);
    // no item in the info texts: an item-level enrolment's target IS the item
    assert.equal(j({ sku_target_info: '', item_target_info: '', target_id: ITEM }, { type: 31, primary: 'item_id' }).itemId, ITEM);
    assert.throws(() => j({ sku_target_info: '', item_target_info: '' }, { type: 31, primary: 'sku_id' }), (e) => mismatch(e) && /no item id is stated/.test(e.message));
});

test('appealBody: the drawer\'s body — target_id is the ITEM id, the images as {uploader_info_model: {url}}, the item again in appeal_outer_sku_info, platform 2 — snake_case on the wire', () => {
    const form = parseAppeal({ reason: 'x'.repeat(20), shopName: 'Shop', shopUrl: 'https://a.example', productLink: 'https://a.example/1', imageUrls: [IMG] });
    const body = appealBody({ subActivityId: SUB, itemId: ITEM, form });
    assert.deepEqual(body, {
        sub_activity_id: SUB, target_id: ITEM,
        appeal_param: {
            reason_text: 'x'.repeat(20), reason_images: [{ uploader_info_model: { url: IMG } }],
            appeal_outer_sku_info: { item_id: ITEM, outer_shop_name: 'Shop', outer_shop_url: 'https://a.example', outer_product_link: 'https://a.example/1', platform: 2 },
        },
    });
    assert.deepEqual(Object.keys(body.appeal_param), ['reason_text', 'reason_images', 'appeal_outer_sku_info']);
});

test('the registered appeal: internal, no undo; the guard holds the drawer\'s body — every limit and the exact key sets', () => {
    const e = writeEntry('activity.price.appeal');
    assert.deepEqual([e.method, e.path, e.risk, e.undo, e.live], ['POST', '/api/edith/campaign/enroll/item_price_appeal', RISK.INTERNAL, null, null]);
    const good = () => appealBody({ subActivityId: SUB, itemId: ITEM, form: parseAppeal({ reason: 'x'.repeat(20), shopName: 'Shop', shopUrl: 'https://a.example', productLink: 'https://a.example/1', imageUrls: [IMG] }) });
    const req = (body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${BASE}/enroll/item_price_appeal`, body: JSON.stringify(body), headers: [] });
    assert.equal(assertWriteRequest(req(good()), 'activity.price.appeal').id, 'activity.price.appeal');
    const mut = (f) => { const b = good(); f(b); return b; };
    for (const [bad, re, why] of [
        [mut((b) => { b.appeal_param.reason_text = 'short'; }), /20 to 200 characters/, 'a short reason'],
        [mut((b) => { b.appeal_param.reason_text = ` ${'x'.repeat(20)}`; }), /trimmed/, 'an untrimmed reason'],
        [mut((b) => { b.appeal_param.reason_images = []; }), /1 to 9 uploaded images/, 'no image'],
        [mut((b) => { b.appeal_param.reason_images = Array.from({ length: 10 }, () => ({ uploader_info_model: { url: IMG } })); }), /1 to 9/, 'ten images'],
        [mut((b) => { b.appeal_param.reason_images = [{ url: IMG }]; }), /uploader_info_model/, 'an image not in the uploader\'s shape'],
        [mut((b) => { b.appeal_param.reason_images = [{ uploader_info_model: { url: 'javascript:1' } }]; }), /http\(s\) URL/, 'a non-http URL'],
        [mut((b) => { b.appeal_param.appeal_outer_sku_info.platform = 3; }), /platform must be 2/, 'another platform'],
        [mut((b) => { b.appeal_param.appeal_outer_sku_info.item_id = ITEM2; }), /item of target_id/, 'another item'],
        [mut((b) => { b.appeal_param.appeal_outer_sku_info.outer_shop_name = ''; }), /non-empty/, 'an empty name'],
        [mut((b) => { b.appeal_param.appeal_outer_sku_info.outer_shop_url = 'x'.repeat(201); }), /200 characters/, 'a long link'],
        [mut((b) => { b.appeal_param.extra = 1; }), /exactly \{reason_text/, 'a key beside the three'],
        [mut((b) => { b.appeal_param.appeal_outer_sku_info.coupon = 1; }), /exactly \{item_id/, 'a key in the outer info'],
        [mut((b) => { b.price = 1; }), /price/, 'a key the page does not send'],
        [mut((b) => { b.target_id = 'x'; }), /target_id must be an id/, 'an id too short'],
    ]) assert.throws(() => assertWriteRequest(req(bad), 'activity.price.appeal'), (e2) => refused(e2) && re.test(e2.message), why);
});

test('--appeal: the preview shows the page\'s body; --execute reads the row, sends ONE request, and the status 价格反馈中 (14) is ACCEPTED_UNVERIFIED (the text cannot be read back)', async () => {
    const pre = await run({ ...APPEAL });
    assert.deepEqual([pre.h.seen.length, pre.it.outcome, pre.r.write.id, pre.r.write.risk, pre.r.images], [0, 'PREVIEW', 'activity.price.appeal', 'internal', 1]);
    assert.equal(pre.it.request.body.target_id, ITEM);
    assert.deepEqual(pre.it.request.body.appeal_param.reason_images, [{ uploader_info_model: { url: IMG } }]);
    assert.equal(pre.it.cannotVerify[0].field, 'appealParam');
    const { it, h, st, out } = await run({ ...APPEAL, execute: true }, mixed());
    assert.deepEqual(h.seen.map((s) => s.method), ['GET', 'POST', 'POST', 'POST']);
    assert.equal(st.writes.length, 1);
    assert.equal(h.seen[2].pathname, `${BASE}/enroll/item_price_appeal`);
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(out.exitCode, 1);
    assert.deepEqual(it.readBack.matched, ['status']);
    assert.deepEqual(it.readBack.cannotVerify.map((c) => c.field), ['appealParam']);
    assert.match(it.detail, /sent but not verifiable: appealParam/);
    assert.deepEqual(it.state.registration.status, { before: 13, after: 14 });
    assert.match(it.recheck, /xhs activity-signup/);
    // the platform did not move the row: the reason shows
    const same = await run({ ...APPEAL, execute: true }, { ...mixed(), appeal: 'none' });
    assert.equal(same.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(same.it.detail, /read back differently: status/);
});

test('--appeal sends nothing the page would not: no image (the tool does not upload) → STATE_CONFLICT before any read; not a 混资活动, a row in another status, another item → STATE_CONFLICT', async () => {
    const noImage = await run({ ...APPEAL, 'image-url': undefined, execute: true }, mixed());
    assert.deepEqual([noImage.it.outcome, noImage.h.seen.length, noImage.st.writes.length], ['STATE_CONFLICT', 0, 0]);
    assert.match(noImage.it.detail, /does not upload files — give --image-url/);
    const cases = [
        [{ sub: subActivity({ type: 1, primary: 'item_id', fields: [] }), rows: [row({ target_id: ITEM, status: 13 })] }, /混资活动 \(type 31\) only/],
        [{ ...mixed({ status: 3 }) }, /this registration is 3 活动中/],
        [{ ...mixed({ status: 14 }) }, /this registration is 14 价格反馈中/],
    ];
    for (const [cfg, re] of cases) {
        const { it, st } = await run({ ...APPEAL, execute: true }, cfg);
        assert.deepEqual([it.outcome, st.writes.length], ['STATE_CONFLICT', 0]);
        assert.match(it.detail, re);
    }
    const other = await run({ ...APPEAL, 'item-id': ITEM2, execute: true }, mixed());
    assert.match(other.it.detail, /is not the item of this registration/);
    // a target that is not in the list
    const missing = await run({ ...APPEAL, 'target-id': SKU2, execute: true }, mixed());
    assert.equal(missing.it.outcome, 'STATE_CONFLICT');
});

test('usage: the two modes do not mix, every field is checked before anything is read (with the right words), and a write never goes over direct HTTP', async () => {
    const h0 = () => harness(() => { throw new Error('nothing should be sent'); });
    const bad = [
        [{}, /give at least one of --price, --stock, --form-json/],
        [{ price: '10', appeal: true, ...APPEAL }, /--price belong to 修改设置, not to --appeal/],
        [{ stock: '5', ...APPEAL }, /--stock belong to 修改设置, not to --appeal/],
        [{ 'form-json': '{"__a":1}', ...APPEAL }, /--form-json belong to 修改设置/],
        [{ reason: 'x'.repeat(30), price: '10' }, /--reason belong to --appeal/],
        [{ 'item-id': ITEM, price: '10' }, /--item-id belong to --appeal/],
        [{ 'image-url': [IMG], price: '10' }, /--image-url belong to --appeal/],
        [{ 'outer-shop-url': 'https://a.example', price: '10' }, /--outer-shop-url belong to --appeal/],
        [{ price: '0.01' }, /at least 0.1/], [{ price: 'x' }, /--price must be a price/], [{ stock: '0' }, /--stock must be a whole number/], [{ 'form-json': '{"a":1}' }, /must start with "__"/],
        [{ 'sub-activity-id': 'x', price: '10' }, /--sub-activity-id must be an id/], [{ 'target-id': '', price: '10' }, /--target-id is required/],
        [{ ...APPEAL, reason: 'short' }, /--reason needs at least 20 characters/], [{ ...APPEAL, 'item-id': undefined }, /--item-id is required/],
        [{ ...APPEAL, 'outer-shop-url': undefined }, /--outer-shop-url is required/], [{ ...APPEAL, 'outer-product-link': undefined }, /--outer-product-link is required/],
        [{ ...APPEAL, 'outer-shop-name': undefined }, /--outer-shop-name is required/], [{ ...APPEAL, reason: undefined }, /--reason is required/],
        [{ ...APPEAL, 'image-url': ['nope'] }, /--image-url takes the http\(s\) URLs/], [{ price: '10', 'read-current': true, execute: true }, /--read-current is for a preview/],
        [{ ...APPEAL, 'read-current': true, execute: true }, /--read-current is for a preview/], [{ price: '10', site: '' }, /site/],
    ];
    for (const [o, re] of bad) {
        const h = h0();
        await assert.rejects(() => cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, ...o }, h.ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(o).slice(0, 80));
        assert.equal(h.seen.length, 0);
    }
    for (const via of [{ opts: { transport: 'http' }, env: {} }, { opts: {}, env: { XHS_TRANSPORT: 'http' } }]) {
        const h = h0();
        h.ctx.env = via.env;
        await assert.rejects(() => cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, price: '10', execute: true, ...via.opts }, h.ctx), usage);
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
});

test('the undo hint of a 待审核 row names only what was changed and exists only when something can be put back; a row that leaves the list after the PUT is not read back (ACCEPTED_UNVERIFIED)', async () => {
    const stockOnly = await run({ stock: '25', execute: true }, { sub: subActivity(stockSub()), rows: [row({ status: 2 })] });
    assert.equal(stockOnly.it.undo, `xhs activity-edit --sub-activity-id ${SUB} --target-id ${SKU} --stock 10 --execute   (the registration was 待审核: its old values may be put back; once 活动中 the page only lets 活动价 go down and 活动库存 up)`);
    const priceOnly = await run({ price: '20', execute: true }, { sub: subActivity(stockSub()), rows: [row({ status: 2 })] });
    assert.equal(priceOnly.it.undo, `xhs activity-edit --sub-activity-id ${SUB} --target-id ${SKU} --price 12.5 --execute   (the registration was 待审核: its old values may be put back; once 活动中 the page only lets 活动价 go down and 活动库存 up)`);
    const formOnly = await run({ 'form-json': '{"__note":"new"}', execute: true }, { sub: subActivity({ fields: ['activityPrice', '__note'] }), rows: [row({ status: 2, form_value: JSON.stringify({ __note: 'old' }) })] });
    assert.deepEqual([formOnly.it.outcome, 'undo' in formOnly.it], ['VERIFIED_SUCCESS', false], 'a form value is not put back by a command that knows no old value to name');
    const gone = await run({ price: '11', execute: true }, { edit: 'gone' });
    assert.deepEqual([gone.it.outcome, gone.it.readBack.info.rowInList, gone.it.readBack.unverified], ['ACCEPTED_UNVERIFIED', false, ['activityPrice']]);
    assert.deepEqual(gone.it.state.registration.status, { before: 3, after: null }, 'the row is gone: the after is not claimed');
});

test('--read-current of a row that is not there, or of an appeal without images, shows no registration (and does not fail on it); an empty --site is an unknown site', async () => {
    const none = await run({ price: '10', 'read-current': true }, { rows: [] });
    assert.deepEqual([none.r.current.registration, none.r.executeWould.outcome], [null, 'STATE_CONFLICT']);
    const noImage = await run({ ...APPEAL, 'image-url': undefined, 'read-current': true }, mixed());
    assert.deepEqual([noImage.r.current.registration, noImage.r.executeWould.outcome, noImage.h.seen.length], [null, 'STATE_CONFLICT', 0]);
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, price: '10', site: '' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ 'sub-activity-id': SUB, 'target-id': SKU, price: '10', site: '', execute: true }, h.ctx), usage);
});
test('no name of the account is in a result — preview, conflict, read-current, after a send, appeal', async () => {
    const runs = [
        await run({ price: '11' }), await run({ price: '11', execute: true }), await run({ price: '13', execute: true }), await run({ price: '11', 'read-current': true }),
        await run({ ...APPEAL }), await run({ ...APPEAL, execute: true }, mixed()), await run({ price: '11', execute: true }, { edit: 'none' }),
    ];
    for (const { r } of runs) {
        const text = JSON.stringify(r);
        for (const v of SECRETS) assert.equal(text.includes(v), false, v);
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        const base = ['activity-edit', '--sub-activity-id', SUB, '--target-id', SKU];
        for (const argv of [['activity-edit'], base, [...base, '--price', 'x'], [...base, '--price', '10', '--appeal'], [...base, '--bogus']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli([...base, '--price', '10'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.method, 'PUT');
        const ap = await cli([...base, '--appeal', '--item-id', ITEM, '--reason', 'x'.repeat(25), '--outer-shop-name', 'S', '--outer-shop-url', 'https://a.example', '--outer-product-link', 'https://a.example/1', '--image-url', IMG], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(ap.code, 0);
        assert.equal(JSON.parse(ap.stdout).write.id, 'activity.price.appeal');
        assert.equal(chrome.count(), 0);
        const http = await cli([...base, '--price', '10', '--execute', '--transport', 'http'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(http.code, 2);
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  activity-edit /);
        assert.match((await cli(['activity-edit', '--help'], {})).stdout, /MONEY-risk/);
    } finally { await chrome.close(); }
});

test('a platform answer that asks to continue (a confirm / dialog code) is the platform\'s "no": FAILED with its words and code, ONE request, never re-sent with a flag', async () => {
    for (const [code, msg] of [[402, '活动价低于近 30 天最低价，是否继续提交？'], [403, '无权限'], [-22, 'reject_dialog']]) {
        const { it, st, h, out } = await run({ price: '11', execute: true }, { answer: { code, success: false, msg } });
        assert.deepEqual([it.outcome, it.answer.code, st.writes.length, out.exitCode], ['FAILED', code, 1, 1], String(code));
        assert.match(it.detail, /the platform said no: /);
        assert.equal(h.seen.filter((s) => s.method === 'PUT').length, 1);
    }
    const appeal = await run({ ...APPEAL, execute: true }, { ...mixed(), answer: { code: 402, success: false, msg: '请先上传图片' } });
    assert.deepEqual([appeal.it.outcome, appeal.st.writes.length], ['FAILED', 1]);
});

// ════════ edges of the pure functions (what the mutation checks asked for) ════════

test('the page\'s enumerations are pinned: the status codes (m8), the types with a 活动价 (WV) and the types the rules name', () => {
    assert.deepEqual({ ...STATUS }, {
        WAIT_AUDIT: 2, PASS_AUDIT: 3, FAIL_AUDIT: 4, FAIL_CONFIG: 5, CANCELLED: 6, CANCELLING: 7, AUDITING: 8, STATE_REMOVED: 9,
        PENDING_COMPARE_PRICE: 12, COMPARE_PRICE_FAILED: 13, PRICE_FEEDBACK_IN_PROGRESS: 14, PRICE_FEEDBACK_FAILED: 15, NEED_ADJUST_PRICE: 16, PENDING_PROCESS: 17,
    });
    assert.deepEqual(Object.keys(STATUS_NAMES).map(Number), Object.values(STATUS));
    assert.deepEqual([...PRICE_ACTIVITY_TYPES], [1, 5, 10, 11, 16, 22, 26, 32]);
    assert.deepEqual({ ...ACTIVITY_TYPE }, { DEPOSIT_PRE_SALE: 16, STARLIGHT_PRIZE: 29, MIXED_INVESTMENT_ACTIVITY: 31 });
    // each type with a 活动价 offers the edit (16 is refused for its own reason); the neighbours do not
    const j = (type) => judgeEdit({ sub: sub({ type }), row: asRow({ status: 2 }), want: { price: 10 }, nowMs: NOW_MS });
    for (const type of PRICE_ACTIVITY_TYPES.filter((t) => t !== 16)) assert.equal(j(type).ready, true, `type ${type}`);
    assert.match(j(16).conflict, /定金预售/);
    for (const type of [0, 2, 3, 4, 6, 7, 9, 12, 15, 17, 21, 23, 25, 27, 31, 33, 39]) assert.match(j(type).conflict, /has no 活动价 or 活动库存/, `type ${type}`);
});

test('readSubActivity: the end is epoch seconds — 1 is a time, 0 is not; 10^11 is already milliseconds; the activity id is carried; form_config must be a text', () => {
    assert.equal(readSubActivity(subActivity({ end: 1 }), SUB).endTime, 1);
    assert.equal(readSubActivity(subActivity({ end: 1e11 - 1 }), SUB).endTime, 1e11 - 1);
    assert.throws(() => readSubActivity(subActivity({ end: 1e11 }), SUB), (e) => mismatch(e) && /epoch SECONDS/.test(e.message));
    assert.throws(() => readSubActivity(subActivity({ end: 0 }), SUB), (e) => mismatch(e) && /not a time in epoch seconds/.test(e.message));
    assert.throws(() => readSubActivity(subActivity({ end: -5 }), SUB), mismatch);
    assert.equal(sub().activityId, '6bb000000000000000000a00');
    assert.equal(readSubActivity({ ...subActivity(), activity_id: undefined }, SUB).activityId, null);
    assert.throws(() => readFormConfig({}), (e) => mismatch(e) && /form_config is not a text/.test(e.message));
    assert.throws(() => readFormConfig('[]'), (e) => mismatch(e) && /no schema object/.test(e.message));
});

test('editableFields: an ArrayTable whose items are not an object with properties, a stray non-column property, a column without a component, a FormLayout with a Preview child', () => {
    const table = (items, extra = {}) => ({ type: 'object', properties: { array: { type: 'array', 'x-component': 'ArrayTable', items, ...extra } } });
    const field = { type: 'string', 'x-component': 'Input' };
    const col = (name, f) => ({ type: 'void', 'x-component': 'ArrayTable.Column', properties: { [name]: f } });
    assert.equal(editableFields(table({ type: 'string', properties: { c: col('a', field) } })), null, 'items of another type');
    assert.equal(editableFields(table({ type: 'object' })), null, 'items without properties');
    assert.equal(editableFields(table(null)), null);
    assert.deepEqual(editableFields(table({ type: 'object', properties: { c: col('a', field), stray: { type: 'void', 'x-component': 'Wrapper', properties: { hidden: field } } } })), ['a'], 'a property that is not a column is not walked');
    assert.deepEqual(editableFields(table({ type: 'object', properties: { c: col('a', field), bare: { type: 'void', properties: { hidden: field } } } })), ['a'], 'a property with no component is skipped, not a crash');
    assert.deepEqual(editableFields(table({ type: 'object', properties: { c: col('a', field), n: 5 } })), ['a'], 'a property that is not an object');
    const form = { type: 'object', properties: { layout: { type: 'void', 'x-decorator': 'FormLayout', properties: { a: { type: 'string', 'x-component': 'PreviewText' }, b: field, c: 7 } } } };
    assert.deepEqual(editableFields(form), ['b']);
    assert.equal(editableFields({ type: 'object', properties: { layout: { type: 'void', 'x-decorator': 'FormLayout' } } })?.length, 0);
});

test('readTargetRow: an info text that is already an object is read; one that is neither a text nor an object, an item id that is not a text, a null number are told apart; an empty item id is not an item id', () => {
    assert.equal(readTargetRow(row({ sku_target_info: { sku_id: SKU, item_id: ITEM, stock: 7 } })).sellableStock, 7);
    assert.throws(() => readTargetRow(row({ sku_target_info: 5 })), (e) => mismatch(e) && /neither a JSON text nor an object/.test(e.message));
    assert.throws(() => readTargetRow(row({ sku_target_info: JSON.stringify({ item_id: 123 }) })), (e) => mismatch(e) && /item_id is not a text/.test(e.message));
    assert.throws(() => readTargetRow(row({ sku_target_info: '', item_target_info: JSON.stringify({ item_id: 123 }) })), (e) => mismatch(e) && /item_target_info.item_id is not a text/.test(e.message));
    assert.equal(readTargetRow(row({ activity_price: null })).activityPrice, null);
    assert.equal(readTargetRow(row({ activity_stock: '' })).activityStock, null);
    for (const bad of [Infinity, NaN, -Infinity]) assert.throws(() => readTargetRow(row({ activity_price: bad })), (e) => mismatch(e) && /not a number/.test(e.message), String(bad));
    // a SKU with no stock is 0, not "the item's stock"
    assert.equal(readTargetRow(row({ sku_target_info: JSON.stringify({ item_id: ITEM, stock: 0 }), item_target_info: JSON.stringify({ item_id: ITEM, stock: 99 }) })).sellableStock, 0);
    assert.equal(readTargetRow(row({ sku_target_info: JSON.stringify({ item_id: '' }), item_target_info: JSON.stringify({ item_id: ITEM }) })).itemId, ITEM, 'an empty item id is not one');
    assert.equal(readTargetRow(row({ sku_target_info: JSON.stringify({ item_id: '' }), item_target_info: '' })).itemId, null);
});

test('judgeEdit: the end of the sub-activity is the second it ends; a value the whole form needs and the row does not state is SCHEMA_MISMATCH', () => {
    const at = (end, want = { price: 10 }, rowOver = { status: 2 }, subOver = {}) => judgeEdit({ sub: sub({ end, ...subOver }), row: asRow(rowOver), want, nowMs: NOW_MS });
    const nowS = Math.floor(NOW_MS / 1000);
    assert.equal(at(nowS + 1).ready, true);
    assert.match(at(nowS).conflict, /has ended/);
    assert.match(at(nowS - 1).conflict, /has ended/);
    assert.throws(() => at(END, { stock: 12 }, { status: 2, activity_price: undefined }, stockSub()), (e) => mismatch(e) && /activity_price is not stated; the form's whole value set cannot be built/.test(e.message));
    assert.throws(() => at(END, { price: 10 }, { status: 2, activity_stock: undefined }, stockSub()), (e) => mismatch(e) && /activity_stock is not stated; the form's whole value set cannot be built/.test(e.message));
});

test('parseAppeal: nine images are fine, ten are not; an address may be 1000 characters, not 1001', () => {
    const base = { reason: 'x'.repeat(20), shopName: 'Shop', shopUrl: 'https://a.example', productLink: 'https://a.example/1' };
    const urls = (n) => Array.from({ length: n }, (_, i) => `https://a.example/${i}.png`);
    assert.equal(parseAppeal({ ...base, imageUrls: urls(9) }).imageUrls.length, 9);
    assert.throws(() => parseAppeal({ ...base, imageUrls: urls(10) }), usage);
    const long = (n) => `https://a.example/${'a'.repeat(n - 'https://a.example/'.length)}`;
    assert.equal(parseAppeal({ ...base, imageUrls: [long(1000)] }).imageUrls[0].length, 1000);
    assert.throws(() => parseAppeal({ ...base, imageUrls: [long(1001)] }), usage);
});

test('judgeAppeal: an item that is not stated is the target of an item-level enrolment, never another one\'s; refusalOf: the words of the first non-empty field, cut at 120, nothing for a non-object', () => {
    assert.equal(judgeAppeal({ sub: sub({ type: 31, primary: 'item_id', fields: [] }), row: asRow({ status: 13, target_id: ITEM, sku_target_info: '', item_target_info: '' }), itemId: ITEM }).itemId, ITEM);
    assert.equal(judgeAppeal({ sub: sub({ type: 31, primary: 'item_id', fields: [] }), row: asRow({ status: 13, target_id: ITEM, sku_target_info: JSON.stringify({ item_id: ITEM2 }), item_target_info: '' }), itemId: ITEM2 }).itemId, ITEM2,
        'the row\'s own item wins over the target id');
    for (const v of [undefined, null, 'x', 5, [], true]) assert.equal(refusalOf(v), null, String(v));
    assert.equal(refusalOf({}), null);
    assert.equal(refusalOf({ success: true, message: 'no' }), null);
    assert.equal(refusalOf({ success: false }), '(no message)');
    assert.equal(refusalOf({ success: false, message: '', msg: '原因' }), '原因', 'an empty message is skipped');
    assert.equal(refusalOf({ success: false, msg: '', errorDesc: '描述' }), '描述');
    assert.equal(refusalOf({ success: false, message: 'x'.repeat(120) }), 'x'.repeat(120));
    assert.equal(refusalOf({ success: false, message: 'x'.repeat(121) }), `${'x'.repeat(120)}…`);
});

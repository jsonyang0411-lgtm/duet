// The eight writes of the registration follow-ups and 买贵必赔 (activity.registration.withdraw / edit, activity.price.appeal, activity.item.carry, hubble.sku.enroll / cancel,
// hubble.auto_submit.set, hubble.price.change) as one family: none of them can carry a "continue / bypass" flag, none is a registered read, each one is held to ids of the page's
// own shape, and the registry says what each is (risk, undo that points at a registered write, no live record yet).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RISK, WRITES, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';

const FAMILY = Object.freeze(['activity.registration.withdraw', 'activity.registration.edit', 'activity.price.appeal', 'activity.item.carry', 'hubble.sku.enroll', 'hubble.auto_submit.set', 'hubble.sku.cancel', 'hubble.price.change']);
const SUB = '6bb000000000000000000a01';
const TARGET = '6bb000000000000000000b01';
const ITEM = '6bb000000000000000000c01';
const ORIGIN = '66f3f8ca318b980001bc6ba2';
const IMG = 'https://img.example/uploaded-1.png';
/** The page's continue / bypass flags (the TASK's list and their snake_case and "skip" cousins). */
const FLAGS = Object.freeze(['confirmDelivery', 'confirm_delivery', 'bypassExpressNoVerification', 'bypass_express_no_verification', 'ignoreWarning', 'ignore_warning', 'ignoreNotice', 'ignore_notice',
    'force', 'skipCheck', 'skip_check', 'confirm', 'continue', 'forceSubmit', 'ignoreRisk', 'riskConfirm', 'bypass']);
const ark = 'https://ark.xiaohongshu.com';

/** One valid request of each write: { url, method, body (an object, or undefined for a DELETE) }. */
const VALID = {
    'activity.registration.withdraw': { method: 'DELETE', url: `${ark}/api/edith/campaign/sub_activity/${SUB}/target/${TARGET}?item_id=${ITEM}` },
    'activity.registration.edit': { method: 'PUT', url: `${ark}/api/edith/campaign/v2/sub_activity/${SUB}/target/${TARGET}`, body: { sub_activity_id: SUB, target_id: TARGET, activity_price: 11.5, sku_id: TARGET } },
    'activity.price.appeal': {
        method: 'POST', url: `${ark}/api/edith/campaign/enroll/item_price_appeal`,
        body: {
            sub_activity_id: SUB, target_id: ITEM,
            appeal_param: {
                reason_text: 'x'.repeat(20), reason_images: [{ uploader_info_model: { url: IMG } }],
                appeal_outer_sku_info: { item_id: ITEM, outer_shop_name: 'Shop', outer_shop_url: 'https://a.example', outer_product_link: 'https://a.example/1', platform: 2 },
            },
        },
    },
    'activity.item.carry': { method: 'POST', url: `${ark}/api/edith/campaign/item/carry`, body: { origin_sub_activity_id: ORIGIN } },
    'hubble.sku.enroll': { method: 'POST', url: `${ark}/api/edith/hubble/batch_submit_sku_activity`, body: { skuIds: [TARGET] } },
    'hubble.auto_submit.set': { method: 'POST', url: `${ark}/api/edith/hubble/mgbp/change_auto_submit_status`, body: { changeType: 1 } },
    'hubble.sku.cancel': { method: 'POST', url: `${ark}/api/edith/hubble/mgbp/activity/sku/cancel`, body: { skuIds: [TARGET] } },
    'hubble.price.change': {
        method: 'POST', url: `${ark}/api/edith/hubble/price_compete/batch_change_price`,
        body: { changePriceSkus: [{ skuId: TARGET, currentPriceCent: 8800, currentDiscountPriceCent: 8800, baseTargetDiscountPriceCent: 7900, finalTargetDiscountPriceCent: 7900 }] },
    },
};
const build = (id, over = {}) => {
    const v = VALID[id];
    return { method: v.method, url: over.url ?? v.url, headers: [], ...(v.body !== undefined || over.body !== undefined ? { body: JSON.stringify(over.body ?? v.body) } : {}) };
};
const refused = (e) => e.code === 'WRITE_GUARD' && e.exitCode === 2 && e.requestNotSent === true;

test('every write of the family has one valid request the guard passes (the fixtures below are what the refusals are measured against)', () => {
    assert.deepEqual(Object.keys(VALID), [...FAMILY]);
    for (const id of FAMILY) assert.equal(assertWriteRequest(build(id), id).id, id, id);
});

test('no write of the family can carry a continue / bypass flag — in the body (both spellings) or in the query; a DELETE takes no body at all', () => {
    for (const id of FAMILY) {
        const v = VALID[id];
        for (const flag of FLAGS) {
            if (v.body !== undefined) {
                assert.throws(() => assertWriteRequest(build(id, { body: { ...v.body, [flag]: true } }), id), refused, `${id} body ${flag}`);
            }
            const sep = v.url.includes('?') ? '&' : '?';
            assert.throws(() => assertWriteRequest(build(id, { url: `${v.url}${sep}${flag}=true` }), id), refused, `${id} query ${flag}`);
        }
    }
    assert.throws(() => assertWriteRequest({ ...build('activity.registration.withdraw'), body: '{"force":true}' }, 'activity.registration.withdraw'), refused);
    assert.throws(() => assertWriteRequest({ ...build('activity.registration.withdraw'), body: '{}' }, 'activity.registration.withdraw'), refused);
});

test('a write answers to its own path and method only: the same body under another write\'s path, another method, or a longer path is refused', () => {
    for (const id of FAMILY) {
        for (const other of FAMILY.filter((x) => x !== id)) {
            const o = VALID[other];
            assert.throws(() => assertWriteRequest({ method: o.method, url: o.url, headers: [], ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}) }, id), refused, `${other}'s request under ${id}`);
        }
        const v = VALID[id];
        for (const method of ['GET', 'PATCH', ...['POST', 'PUT', 'DELETE'].filter((m) => m !== v.method)]) {
            assert.throws(() => assertWriteRequest({ ...build(id), method }, id), refused, `${id} as ${method}`);
        }
        assert.throws(() => assertWriteRequest(build(id, { url: v.url.replace(/(\?|$)/, '/x$1') }), id), refused, `${id} longer path`);
        assert.throws(() => assertWriteRequest(build(id, { url: v.url.replace('ark.xiaohongshu.com', 'evil.example') }), id), refused, `${id} another origin`);
    }
});

test('the registry entries of the family: the page\'s evidence, a check, a risk, an undo that is registered (or self / null), no live record yet, never retired, never a read', () => {
    const ids = new Set(WRITES.map((w) => w.id));
    for (const id of FAMILY) {
        const e = writeEntry(id);
        assert.ok(e, id);
        assert.equal(typeof e.check, 'function', `${id}: every body-carrying write has its check (a DELETE gets the path and query checked)`);
        assert.ok(Object.values(RISK).includes(e.risk), id);
        assert.ok(e.undo === null || e.undo === 'self' || ids.has(e.undo), `${id}: undo ${e.undo}`);
        assert.equal(e.live, null, `${id} has not been run on the real platform`);
        assert.equal(e.retired, undefined, id);
        assert.match(e.evidence, /页面代码/, id);
        assert.ok(e.note.length > 40, id);
        assert.ok(['activity-signup', 'price-guarantee'].includes(e.read), `${id}: the read that decides the result is a command that exists`);
        const sample = e.path.split('*').join('x');
        assert.equal(isReadRequest(e.method, sample, '{}'), false, `${id} is not something a read command may send`);
    }
    // what each can do to money and buyers, as the TASK says it (the first live run is agreed by this)
    assert.deepEqual(Object.fromEntries(FAMILY.map((id) => [id, writeEntry(id).risk])), {
        'activity.registration.withdraw': RISK.BUYER_VISIBLE, 'activity.registration.edit': RISK.MONEY, 'activity.price.appeal': RISK.INTERNAL, 'activity.item.carry': RISK.BUYER_VISIBLE,
        'hubble.sku.enroll': RISK.MONEY, 'hubble.auto_submit.set': RISK.MONEY, 'hubble.sku.cancel': RISK.BUYER_VISIBLE, 'hubble.price.change': RISK.MONEY,
    });
    assert.equal(writeEntry('activity.registration.withdraw').undo, null, 're-registering is another package\'s write');
    assert.equal(writeEntry('hubble.auto_submit.set').undo, 'self');
});

test('ids are held to the page\'s shape: a path, a query or a body that carries anything that is not an id is refused (no path traversal, no extra segment, no query smuggling)', () => {
    const bad = ['', 'x', 'a/b', '..%2Fetc', 'a b c d e f', '6bb0;rm', 'x'.repeat(65), '6bb000000000000000000b01%0a'];
    for (const b of bad) {
        assert.throws(() => assertWriteRequest(build('activity.registration.withdraw', { url: `${ark}/api/edith/campaign/sub_activity/${SUB}/target/${b}?item_id=${ITEM}` }), 'activity.registration.withdraw'), refused, `target ${b}`);
        assert.throws(() => assertWriteRequest(build('activity.registration.withdraw', { url: `${ark}/api/edith/campaign/sub_activity/${b}/target/${TARGET}?item_id=${ITEM}` }), 'activity.registration.withdraw'), refused, `sub ${b}`);
        assert.throws(() => assertWriteRequest(build('activity.registration.withdraw', { url: `${ark}/api/edith/campaign/sub_activity/${SUB}/target/${TARGET}?item_id=${encodeURIComponent(b)}` }), 'activity.registration.withdraw'), refused, `item ${b}`);
        assert.throws(() => assertWriteRequest(build('hubble.sku.cancel', { body: { skuIds: [b] } }), 'hubble.sku.cancel'), refused, `sku ${b}`);
        assert.throws(() => assertWriteRequest(build('hubble.sku.enroll', { body: { skuIds: [b] } }), 'hubble.sku.enroll'), refused, `sku ${b}`);
    }
});

// ════════ the shapes at their limits ════════

test('修改设置: the price and stock limits of the form (0.1 and 99999999 元, 1 piece), a path with short ids is a refusal and not a crash, form_value is a text', () => {
    const put = (body, path = `/api/edith/campaign/v2/sub_activity/${SUB}/target/${TARGET}`) => ({ method: 'PUT', url: `${ark}${path}`, body: JSON.stringify(body), headers: [] });
    const ids = { sub_activity_id: SUB, target_id: TARGET };
    const id = 'activity.registration.edit';
    for (const price of [0.1, 0.11, 12.34, 99999999]) assert.equal(assertWriteRequest(put({ ...ids, activity_price: price }), id).id, id, String(price));
    for (const price of [0.09, 0.099, 0, -1, 100000000, 99999999.01]) assert.throws(() => assertWriteRequest(put({ ...ids, activity_price: price }), id), refused, String(price));
    for (const stock of [1, 2, 250000]) assert.equal(assertWriteRequest(put({ ...ids, activity_stock: stock }), id).id, id, String(stock));
    for (const stock of [0, -1, 1.5, '3']) assert.throws(() => assertWriteRequest(put({ ...ids, activity_stock: stock }), id), refused, String(stock));
    assert.throws(() => assertWriteRequest(put({ sub_activity_id: 'abc', target_id: 'def', activity_price: 11 }, '/api/edith/campaign/v2/sub_activity/abc/target/def'), id), (e) => refused(e) && /must be ids/.test(e.message));
    assert.throws(() => assertWriteRequest(put({ ...ids, form_value: { __a: 1 } }), id), (e) => refused(e) && /the page sends JSON.stringify of the "__" fields/.test(e.message));
    assert.throws(() => assertWriteRequest(put({ ...ids, activity_price: null }), id), refused, 'null is not a price');
    // a number literal that overflows is Infinity once parsed: refused as "not a number of 元" (the finite check comes before the range)
    const overflow = { method: 'PUT', url: `${ark}/api/edith/campaign/v2/sub_activity/${SUB}/target/${TARGET}`, body: `{"sub_activity_id":"${SUB}","target_id":"${TARGET}","activity_price":1e999}`, headers: [] };
    assert.throws(() => assertWriteRequest(overflow, id), (e) => refused(e) && /must be a number of 元/.test(e.message));
});

test('价格反馈: the limits of the drawer (a reason of 20 to 200 characters, 1 to 9 images, each text 1 to 200 characters) and shapes that are not objects are refusals, not crashes', () => {
    const id = 'activity.price.appeal';
    const base = () => JSON.parse(JSON.stringify(VALID[id].body));
    const req = (body) => ({ method: 'POST', url: `${ark}/api/edith/campaign/enroll/item_price_appeal`, body: JSON.stringify(body), headers: [] });
    const with_ = (f) => { const b = base(); f(b); return b; };
    for (const n of [20, 21, 199, 200]) assert.equal(assertWriteRequest(req(with_((b) => { b.appeal_param.reason_text = 'x'.repeat(n); })), id).id, id, `reason ${n}`);
    for (const n of [0, 1, 19, 201]) assert.throws(() => assertWriteRequest(req(with_((b) => { b.appeal_param.reason_text = 'x'.repeat(n); })), id), refused, `reason ${n}`);
    for (const n of [1, 8, 9]) assert.equal(assertWriteRequest(req(with_((b) => { b.appeal_param.reason_images = Array.from({ length: n }, (_, i) => ({ uploader_info_model: { url: `${IMG}?${i}` } })); })), id).id, id, `${n} images`);
    for (const n of [0, 10]) assert.throws(() => assertWriteRequest(req(with_((b) => { b.appeal_param.reason_images = Array.from({ length: n }, () => ({ uploader_info_model: { url: IMG } })); })), id), refused, `${n} images`);
    for (const f of [
        (b) => { b.appeal_param = null; }, (b) => { b.appeal_param = []; }, (b) => { b.appeal_param = 'x'; },
        (b) => { b.appeal_param.reason_images = [null]; }, (b) => { b.appeal_param.reason_images = ['x']; }, (b) => { b.appeal_param.reason_images = [{}]; },
        (b) => { b.appeal_param.reason_images = [{ uploader_info_model: null }]; }, (b) => { b.appeal_param.reason_images = [{ uploader_info_model: {} }]; },
        (b) => { b.appeal_param.reason_images = [{ uploader_info_model: { url: 5 } }]; }, (b) => { b.appeal_param.reason_images = [{ uploader_info_model: { url: IMG, extra: 1 } }]; },
        (b) => { b.appeal_param.reason_images = [{ uploader_info_model: { url: IMG }, other: 1 }]; },
        (b) => { b.appeal_param.appeal_outer_sku_info = null; }, (b) => { b.appeal_param.appeal_outer_sku_info = []; },
        (b) => { b.appeal_param.appeal_outer_sku_info.outer_shop_name = 5; }, (b) => { b.appeal_param.appeal_outer_sku_info.outer_product_link = ' https://a.example/x'; },
        (b) => { b.appeal_param.appeal_outer_sku_info.outer_shop_url = ''; }, (b) => { b.appeal_param.appeal_outer_sku_info.outer_shop_name = 'x'.repeat(201); },
        (b) => { b.appeal_param.reason_text = 5; },
    ]) assert.throws(() => assertWriteRequest(req(with_(f)), id), refused, f.toString());
    for (const n of [1, 199, 200]) assert.equal(assertWriteRequest(req(with_((b) => { b.appeal_param.appeal_outer_sku_info.outer_shop_name = 'x'.repeat(n); })), id).id, id, `name ${n}`);
});

test('价优改价: every field is a whole number of 分 (0 is one), one entry, the page\'s five keys; an entry that is not an object is a refusal', () => {
    const id = 'hubble.price.change';
    const req = (changePriceSkus) => ({ method: 'POST', url: `${ark}/api/edith/hubble/price_compete/batch_change_price`, body: JSON.stringify({ changePriceSkus }), headers: [] });
    const entry = (over = {}) => ({ ...VALID[id].body.changePriceSkus[0], ...over });
    assert.equal(assertWriteRequest(req([entry({ baseTargetDiscountPriceCent: 0 })]), id).id, id);
    assert.equal(assertWriteRequest(req([entry({ currentPriceCent: 0, currentDiscountPriceCent: 0, baseTargetDiscountPriceCent: 0, finalTargetDiscountPriceCent: 0 })]), id).id, id);
    for (const bad of [null, 'x', 5, []]) assert.throws(() => assertWriteRequest(req([bad]), id), refused, JSON.stringify(bad));
    for (const k of ['currentPriceCent', 'currentDiscountPriceCent', 'baseTargetDiscountPriceCent', 'finalTargetDiscountPriceCent']) {
        for (const v of [-1, 1.5, '100', null]) assert.throws(() => assertWriteRequest(req([entry({ [k]: v })]), id), refused, `${k} ${JSON.stringify(v)}`);
    }
    assert.throws(() => assertWriteRequest({ ...req([entry()]), body: JSON.stringify({ changePriceSkus: 'x' }) }, id), refused);
});

test('the SKU id of a one-SKU write is the id in the list, not the next one; ids are the page\'s shape (6 to 64 of letters, digits, - and _)', () => {
    for (const id of ['hubble.sku.enroll', 'hubble.sku.cancel']) {
        const req = (skuIds) => ({ method: 'POST', url: VALID[id].url, body: JSON.stringify({ skuIds }), headers: [] });
        assert.equal(assertWriteRequest(req(['abc123']), id).id, id);
        assert.equal(assertWriteRequest(req(['a'.repeat(64)]), id).id, id);
        for (const bad of [['abc12'], ['a'.repeat(65)], ['ab cd1'], ['ab/cd1'], [''], [null]]) assert.throws(() => assertWriteRequest(req(bad), id), refused, `${id} ${JSON.stringify(bad)}`);
    }
});

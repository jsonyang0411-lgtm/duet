// `item-member-price` (the 商品管理 list's 价格 pencil → 设置会员价) against a simulated platform: the shop's freeze, the item's list row, the item's SKU rows (a SKU that has a member price
// carries basePriceInfo.membershipPrice, one that has none has no such key), get_sku_price (no `price` at all for a SKU without a member price), create_sku_price and delete_sku_price.
// Asserted: the page's value rules, the page's body (the other fields of the price come back from get_sku_price, the member price goes into postTax), the page's refusals, what is read
// before and after, the outcomes that are not clean, and that nothing is sent without --execute, over HTTP, or twice.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
    MEMBER_MAX_FEN, MEMBER_MIN_FEN, judgeMember, memberCancelBody, memberSetBody, memberSideEffects, memberYuanText, observedAfterMember, parseMemberYuan, readMemberWant, requestedAfterMember,
} from '../src/ark/item-member-price.mjs';
import { readMaintainItem, readMaintainSkus, readSkuPriceDetail } from '../src/ark/item-maintain.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/item-member-price.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/item-maintain-shapes.json', import.meta.url), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));
const P = '/api/edith/product/';
const [LISTP, SKUSP, FREEZE, SKUPRICE, CREATE, CANCEL] = ['search_item_v2', 'get_skus_by_item_ids', 'check_freeze', 'get_sku_price', 'create_sku_price', 'delete_sku_price'].map((x) => P + x);

const itemRow = (o = {}) => ({ ...clone(FX.listRow), item_id: 'I1', item_name: 'SECRET-ITEM-NAME', sku_count: 2, ...o });
/** A SKU row; `member` (分) is basePriceInfo.membershipPrice, left out when null (as the platform does). */
const skuRow = (id, { member = null, price = 1990, original = 0, ...o } = {}) => ({
    ...clone(FX.skuRow), skuId: id, itemId: 'I1', skuName: 'SECRET-SKU-NAME',
    basePriceInfo: { ...clone(FX.skuRow.basePriceInfo), price, originalPrice: original, ...(member === null ? {} : { membershipPrice: member }) }, ...o,
});
const twoSkus = () => [skuRow('S1', { member: 1590 }), skuRow('S2', { member: 1290 })];
const lock = (field, dimension) => ({ lockField: field, lockDimension: dimension, lockSkuIds: [], lockDesc: '大促期间' });

/**
 * The simulated platform. The member prices live in `st.member` (skuId → 分 | null), the rest of a price detail in `st.detail` (skuId → {preTax, tax, taxRate}). create_sku_price
 * stores what it is given (postTax as the member price, the other three as they come) unless `apply` is 'ignore'; `moveOther` also changes the SKU's own 售卖价.
 */
function platform({ item = itemRow(), skus = twoSkus(), freeze = false, apply = 'apply', failData, answer, detail = {}, detailOverride, moveOther = false, hideAfter = false, task, lag = 0, dropAfter = false } = {}) {
    const st = { item: clone(item), skus: skus.map(clone), writes: [], reads: [], wrote: false, detailReads: 0, detail: {}, member: {}, stale: 0, old: null };
    for (const s of st.skus) st.member[s.skuId] = s.basePriceInfo.membershipPrice ?? null;
    const row = (s) => {
        const copy = clone(s);
        if (st.member[s.skuId] === null) delete copy.basePriceInfo.membershipPrice; else copy.basePriceInfo.membershipPrice = st.member[s.skuId];
        return copy;
    };
    const handler = (r) => {
        if (r.pathname === FREEZE) return ok({ response: { success: true, code: 200 }, sellerFreeze: freeze });
        if (r.pathname === LISTP) return ok({ items: st.wrote && hideAfter ? [] : [st.item], total: 1 });
        if (r.pathname === SKUSP) {
            if (st.wrote && dropAfter) return ok({ skusMap: { I1: st.skus.filter((s) => s.skuId !== 'S1').map(row) } });
            if (st.stale > 0) { st.stale -= 1; return ok({ skusMap: { I1: st.old } }); }
            return ok({ skusMap: { I1: st.skus.map(row) } });
        }
        if (r.pathname === SKUPRICE) {
            st.detailReads += 1;
            if (detailOverride !== undefined) return detailOverride;
            const m = st.member[r.body.skuId];
            const d = { preTax: 0, tax: 0, taxRate: 0, ...detail, ...(st.detail[r.body.skuId] ?? {}) };
            return ok({ baseResponse: { success: true, code: 200 }, taxType: 0, ...(m === null || m === undefined ? {} : { price: { preTax: d.preTax, postTax: m, tax: d.tax, taxRate: d.taxRate } }) });
        }
        if (r.pathname === CREATE) {
            st.writes.push({ path: 'create', body: r.body, rawBody: r.rawBody });
            st.wrote = true;
            if (answer) return answer;
            st.old = st.skus.map(row);
            st.stale = lag;
            if (apply !== 'ignore') {
                st.member[r.body.skuId] = r.body.price.postTax;
                st.detail[r.body.skuId] = { preTax: r.body.price.preTax, tax: r.body.price.tax, taxRate: r.body.price.taxRate };
                if (moveOther) st.skus.find((s) => s.skuId === r.body.skuId).basePriceInfo.price += 100;
            }
            return ok({ ...(failData ? { failData } : {}), ...(task ? { taskId: task } : {}) });
        }
        if (r.pathname === CANCEL) {
            st.writes.push({ path: 'cancel', body: r.body, rawBody: r.rawBody });
            st.wrote = true;
            if (answer) return answer;
            st.old = st.skus.map(row);
            st.stale = lag;
            if (apply !== 'ignore') st.member[r.body.skuId] = null;
            return ok({ ...(failData ? { failData } : {}), ...(task ? { taskId: task } : {}) });
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ 'item-id': 'I1', 'sku-id': 'S1', ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace(P, '')}`);
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const rows = (o = {}) => ({ item: readMaintainItem([itemRow(o.item)], 'I1'), skus: readMaintainSkus({ skusMap: { I1: o.skus ?? twoSkus() } }, 'I1', { member: true }) });
const want = (o = {}) => ({ itemId: 'I1', skuId: 'S1', action: 'set', fen: 1250, ...o });
const detailOf = (o = {}) => readSkuPriceDetail({ baseResponse: { success: true }, taxType: 0, price: { preTax: 0, postTax: 1590, tax: 0, taxRate: 0, ...o } });

// ════════ the value ════════

test('parseMemberYuan: the page\'s rules in its order — not under 0.1, one decimal at most, the decimal 5 / 8 / 9 (a whole yuan or 15.0 has none) — and its ceiling', () => {
    for (const [text, fen] of [['15', 1500], ['15.5', 1550], ['15.8', 1580], ['15.9', 1590], ['15.0', 1500], ['15.50', 1550], ['0.5', 50], ['0.9', 90], ['  7.8 ', 780], ['100000', 10_000_000], ['1', 100], ['0099', 9900]]) {
        assert.equal(parseMemberYuan(text), fen, text);
    }
    const why = (text) => { try { parseMemberYuan(text); } catch (e) { return `${e.code}:${e.message}`; } return null; };
    assert.match(why('0'), /^USAGE:.*不能小于0\.1元/);
    assert.match(why('0.0'), /不能小于0\.1元/);
    assert.match(why('0.05'), /不能小于0\.1元/, '0.05 is under 0.1 before it is a second decimal');
    assert.match(why('0.1'), /小数部分只允许出现5，8，9/);
    assert.match(why('15.55'), /小数点位数不能超过1位/);
    assert.match(why('15.05'), /小数点位数不能超过1位/);
    assert.match(why('15.12'), /小数点位数不能超过1位/);
    assert.match(why('15.1'), /小数部分只允许出现5，8，9/);
    assert.match(why('15.7'), /小数部分只允许出现5，8，9/);
    assert.match(why('15.4'), /小数部分只允许出现5，8，9/);
    assert.match(why('100000.5'), /price ceiling/);
    for (const bad of ['', '  ', 'abc', '-5', '1e3', '15,9', '15.', '.5', '1234567', '15.9.9', null, undefined]) assert.equal(why(bad)?.startsWith('USAGE'), true, String(bad));
    assert.equal(MEMBER_MIN_FEN, 10);
    assert.equal(MEMBER_MAX_FEN, 10_000_000);
});

test('memberYuanText: a member price in 分 as --set takes it, or null when the page\'s rules do not allow it', () => {
    for (const [fen, text] of [[1590, '15.9'], [1550, '15.5'], [1580, '15.8'], [1500, '15'], [50, '0.5'], [10_000_000, '100000'], [100, '1']]) assert.equal(memberYuanText(fen), text, String(fen));
    for (const fen of [1234, 1510, 1540, 1570, 5, 10, 1599, 0, -50, 10_000_050, 15.5, null, undefined, '1590']) assert.equal(memberYuanText(fen), null, String(fen));
    for (const fen of [50, 1550, 1580, 1590, 1500]) assert.equal(parseMemberYuan(memberYuanText(fen)), fen, 'the text parses back to the same 分');
});

test('readMemberWant: the item, ONE SKU, and exactly one of --set and --cancel', () => {
    assert.deepEqual(readMemberWant({ 'item-id': 'I1', 'sku-id': 'S1', set: '15.9' }), { itemId: 'I1', skuId: 'S1', action: 'set', fen: 1590 });
    assert.deepEqual(readMemberWant({ 'item-id': ' I1 ', 'sku-id': 'S1', cancel: true }), { itemId: 'I1', skuId: 'S1', action: 'cancel' });
    for (const o of [{}, { 'item-id': 'I1' }, { 'item-id': 'I1', 'sku-id': 'S1' }, { 'item-id': 'I1', 'sku-id': 'S1', set: '15.9', cancel: true }, { 'item-id': 'I1', 'sku-id': 'S1', set: '15.1' },
        { 'item-id': 'I1', 'sku-id': 'a b', set: '15.9' }, { 'sku-id': 'S1', set: '15.9' }, { 'item-id': 'I1', 'sku-id': 'S1', cancel: false }, { 'item-id': 'I1', 'sku-id': 'S1,S2', set: '15.9' }]) {
        assert.throws(() => readMemberWant(o), usage, JSON.stringify(o));
    }
});

// ════════ the request ════════

test('memberSetBody / memberCancelBody: taxType, price {preTax, postTax, taxRate, tax}, skuId in the page\'s order; the SKU\'s own fields come back, a missing one is 0', () => {
    assert.equal(JSON.stringify(memberSetBody({ skuId: 'S1', postTax: 1250, current: { preTax: 0, tax: 0, taxRate: 0 } })), '{"taxType":0,"price":{"preTax":0,"postTax":1250,"taxRate":0,"tax":0},"skuId":"S1"}');
    assert.equal(JSON.stringify(memberSetBody({ skuId: 'S1', postTax: 1250, current: { preTax: 1590, tax: 100, taxRate: 0.13 } })), '{"taxType":0,"price":{"preTax":1590,"postTax":1250,"taxRate":0.13,"tax":100},"skuId":"S1"}');
    assert.deepEqual(memberSetBody({ skuId: 'S1', postTax: 1250, current: { preTax: null, tax: null, taxRate: null } }).price, { preTax: 0, postTax: 1250, taxRate: 0, tax: 0 });
    assert.throws(() => memberSetBody({ skuId: '', postTax: 1250, current: {} }), usage);
    assert.throws(() => memberSetBody({ skuId: 'S1', postTax: '12.5', current: {} }), usage);
    assert.throws(() => memberSetBody({ skuId: 'S1', postTax: 12.5, current: {} }), usage);
    assert.equal(JSON.stringify(memberCancelBody('S1')), '{"skuId":"S1"}');
});

test('the registry holds the member price to the page\'s form: taxType 0, price with the four fields of 分 (the member price at least 0.1 元, a whole yuan or .5 / .8 / .9, not over 10万元), a SKU id; the cancel is {skuId}', () => {
    const send = (path, b) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(b) });
    const good = { taxType: 0, price: { preTax: 0, postTax: 1590, taxRate: 0, tax: 0 }, skuId: 'S1' };
    assert.equal(assertWriteRequest(send(CREATE, good), 'item.member_price.set').id, 'item.member_price.set');
    assert.equal(assertWriteRequest(send(CREATE, { ...good, price: { preTax: 1590, postTax: 50, taxRate: 0.13, tax: 100 } }), 'item.member_price.set').id, 'item.member_price.set');
    assert.equal(assertWriteRequest(send(CREATE, { ...good, price: { ...good.price, postTax: 10_000_000 } }), 'item.member_price.set').id, 'item.member_price.set');
    const bad = (over, why) => assert.throws(() => assertWriteRequest(send(CREATE, { ...good, ...over }), 'item.member_price.set'), refused, why);
    bad({ taxType: 1 }, 'cross-border'); bad({ taxType: '0' }, 'a text tax type'); bad({ taxType: undefined }, 'no tax type'); bad({ skuId: '' }, 'no SKU'); bad({ skuId: 'a/b' }, 'a path-like SKU');
    bad({ price: undefined }, 'no price'); bad({ price: [] }, 'a list price'); bad({ price: { ...good.price, extra: 1 } }, 'a fifth price field'); bad({ price: { preTax: 0, postTax: 1590, taxRate: 0 } }, 'a missing tax');
    bad({ price: { ...good.price, postTax: '1590' } }, 'a text postTax'); bad({ price: { ...good.price, postTax: 15.9 } }, 'a fraction of 分'); bad({ price: { ...good.price, postTax: 9 } }, 'under 0.1 元');
    bad({ price: { ...good.price, postTax: 0 } }, 'zero is a whole yuan but not a member price');
    const why = (postTax) => { try { assertWriteRequest(send(CREATE, { ...good, price: { ...good.price, postTax } }), 'item.member_price.set'); return null; } catch (e) { return e.message; } };
    assert.match(why(0), /must be at least 10 分: 不能小于0\.1元 \(got 0\)/);
    assert.match(why(9), /must be at least 10 分/);
    assert.match(why(10), /whole 元 or end in \.5, \.8 or \.9 元/, '0.1 元 is not under 0.1: it is the decimal rule that refuses it');
    assert.match(why(50 + 1), /whole 元/);
    assert.equal(why(50), null);
    assert.equal(why(80), null);
    assert.equal(why(90), null);
    assert.equal(why(100), null);
    assert.equal(why(1580), null);
    assert.equal(why(1500), null);
    assert.match(why(81), /whole 元/);
    assert.match(why(1581), /whole 元/);
    assert.match(why(1599), /whole 元/);
    assert.match(why(10_000_050), /price ceiling/);
    bad({ price: { ...good.price, postTax: 1510 } }, 'the decimal 1'); bad({ price: { ...good.price, postTax: 1555 } }, 'two decimals'); bad({ price: { ...good.price, postTax: 10_000_050 } }, 'over the ceiling');
    bad({ price: { ...good.price, preTax: -1 } }, 'negative preTax'); bad({ price: { ...good.price, tax: 1.5 } }, 'a fractional tax'); bad({ price: { ...good.price, taxRate: '0.13' } }, 'a text rate');
    bad({ price: { ...good.price, taxRate: -1 } }, 'a negative rate'); bad({ isMembershipPrice: true }, 'a key the page does not send'); bad({ force: true }, 'a continue flag');
    assert.equal(assertWriteRequest(send(CANCEL, { skuId: 'S1' }), 'item.member_price.cancel').id, 'item.member_price.cancel');
    for (const b of [{}, { skuId: '' }, { skuId: 7 }, { skuId: 'S1', itemId: 'I1' }, { skuId: 'a b' }]) assert.throws(() => assertWriteRequest(send(CANCEL, b), 'item.member_price.cancel'), refused, JSON.stringify(b));
    assert.throws(() => assertWriteRequest(send(CANCEL, { skuId: 'S1' }), 'item.member_price.set'), refused, 'the cancel path is not the set write');
    assert.throws(() => assertWriteRequest(send(CREATE, good), 'item.member_price.cancel'), refused);
    const set = writeEntry('item.member_price.set');
    const cancel = writeEntry('item.member_price.cancel');
    assert.deepEqual([set.risk, set.undo, set.live, cancel.risk, cancel.undo, cancel.live], ['buyer-visible', 'self', null, 'buyer-visible', 'item.member_price.set', null]);
    for (const p of [CREATE, CANCEL]) assert.equal(isReadRequest('POST', p), false);
    assert.equal(isReadRequest('POST', SKUPRICE), true, 'get_sku_price is the page\'s read');
});

// ════════ the judgement ════════

test('judgeMember, --set: the page\'s refusals, the forms it never sends, the value against the market price and the price, no-op, warnings', () => {
    const j = (o = {}, w = {}, top = {}) => judgeMember({ sellerFreeze: false, ...rows(o), want: want(w), detail: detailOf(), ...top });
    const a = j();
    assert.deepEqual(a.change, { postTax: 1250, current: { preTax: 0, tax: 0, taxRate: 0 } });
    assert.deepEqual(a.before, { membershipPrice: 1590 });
    assert.deepEqual(a.warnings, []);
    assert.deepEqual(j({}, { fen: 1590 }), { atDesired: true, why: 'the SKU already has this member price' });
    // not found, deleted
    assert.match(j({}, { skuId: 'NOPE' }).conflict, /SKU NOPE is not a SKU of item I1 \(its SKUs: S1, S2\)/);
    assert.match(j({ skus: [skuRow('S1', { member: 1590, deleted: true })] }).conflict, /deleted/);
    assert.match(j({ item: { deleted: true } }).conflict, /deleted/);
    // the page's U: the shop, the item, a union item
    assert.match(j({}, {}, { sellerFreeze: true }).conflict, /您的店铺被冻结，解冻后可发布、编辑商品/);
    assert.match(j({ item: { item_freeze: true } }).conflict, /商品被禁售，不允许编辑，请先解除禁售状态/);
    assert.match(j({ item: { union_type: 1 } }).conflict, /组合品暂不支持在列表页修改会员价/);
    assert.match(j({ item: { item_freeze: true, union_type: 1 } }, {}, { sellerFreeze: true }).conflict, /店铺被冻结.*；.*商品被禁售.*；.*组合品/);
    // a no-op is a no-op whatever is frozen
    assert.equal(j({}, { fen: 1590 }, { sellerFreeze: true }).atDesired, true);
    // forms not built
    assert.match(j({ skus: [skuRow('S1', { member: 1590, basePriceInfo: { ...FX.skuRow.basePriceInfo, price: 1990, taxType: 1, membershipPrice: 1590 } })] }).conflict, /cross-border or tax-included SKU.*get_tax_detail/);
    assert.match(j({ skus: [skuRow('S1', { member: 1590, basePriceInfo: { ...FX.skuRow.basePriceInfo, price: 1990, includeTax: true, membershipPrice: 1590 } })] }).conflict, /tax-included/);
    // a SKU without a member price: not a form the page sends
    assert.match(j({ skus: [skuRow('S1')] }).conflict, /no member price yet.*only on a SKU that already has one/);
    // the value against the SKU: not above the market price (when it has one), not above the price
    assert.match(j({ skus: [skuRow('S1', { member: 1590, price: 3000, original: 2000 })] }, { fen: 2050 }).conflict, /会员价需要小于原价.*会员价 2050, 原价 2000/);
    assert.equal(j({ skus: [skuRow('S1', { member: 1590, price: 3000, original: 2000 })] }, { fen: 2000 }).change.postTax, 2000, 'equal is allowed: the page errors only above');
    assert.match(j({ skus: [skuRow('S1', { member: 1590, price: 1990 })] }, { fen: 2000 }).conflict, /会员价需要小于商品现价.*会员价 2000, 现价 1990/);
    assert.equal(j({ skus: [skuRow('S1', { member: 1590, price: 1990 })] }, { fen: 1990 }).change.postTax, 1990);
    assert.equal(j({ skus: [skuRow('S1', { member: 1590, price: 1990, original: 0 })] }, { fen: 1990 }).change.postTax, 1990, 'no market price: nothing to be below');
    assert.match(j({ skus: [skuRow('S1', { member: 1590, price: 1000, original: 900 })] }, { fen: 1100 }).conflict, /原价.*；.*现价/, 'both are said');
    // warnings, never a refusal: under 30% of the current member price; get_sku_price's postTax is not the row's
    const low = j({}, { fen: 450 });
    assert.deepEqual(low.change.postTax, 450);
    assert.match(low.warnings[0], /below 30% of the current 1590 \(分\).*reported, not asked/);
    assert.deepEqual(j({}, { fen: 480 }).warnings, [], '480 is 30.2%');
    const thousand = { skus: [skuRow('S1', { member: 1000 })] };
    assert.deepEqual(j(thousand, { fen: 300 }, { detail: detailOf({ postTax: 1000 }) }).warnings, [], 'exactly 30% is not below it: the page asks only under');
    assert.equal(j(thousand, { fen: 290 }, { detail: detailOf({ postTax: 1000 }) }).warnings.length, 1);
    assert.match(j({}, {}, { detail: detailOf({ postTax: 1000 }) }).warnings[0], /postTax \(1000\) is not the SKU row's membershipPrice \(1590\)/);
    assert.match(j({}, {}, { detail: detailOf({ postTax: undefined }) }).warnings[0], /postTax \(absent\)/);
    // the body's source: a SKU that has a member price and a price detail without a price is not guessed at
    assert.throws(() => j({}, {}, { detail: readSkuPriceDetail(FX.skuPriceNone) }), (e) => e.code === 'SCHEMA_MISMATCH' && /no price for a SKU whose row has a member price/.test(e.message));
    assert.throws(() => j({}, {}, { detail: null }), (e) => e.code === 'SCHEMA_MISMATCH');
    // the detail's other fields travel
    assert.deepEqual(j({}, {}, { detail: detailOf({ preTax: 1590, tax: 100, taxRate: 0.13 }) }).change.current, { preTax: 1590, tax: 100, taxRate: 0.13 });
});

test('judgeMember, --cancel: a member price → cancel it; none → nothing to do; the page\'s refusals still stand; the forms of the cancel need no tax calculator', () => {
    const c = (o = {}, top = {}) => judgeMember({ sellerFreeze: false, ...rows(o), want: want({ action: 'cancel', fen: undefined }), ...top });
    assert.deepEqual(c(), { change: { cancel: true }, before: { membershipPrice: 1590 }, warnings: [] });
    assert.deepEqual(c({ skus: [skuRow('S1'), skuRow('S2')] }), { atDesired: true, why: 'the SKU has no member price (basePriceInfo.membershipPrice is absent or 0)' });
    assert.match(c({}, { sellerFreeze: true }).conflict, /店铺被冻结/);
    assert.match(c({ item: { union_type: 1 } }).conflict, /组合品暂不支持在列表页修改会员价/);
    assert.match(c({}).change.cancel ? 'ok' : 'no', /ok/);
    assert.equal(c({ skus: [skuRow('S1', { member: 1590, basePriceInfo: { ...FX.skuRow.basePriceInfo, taxType: 2, membershipPrice: 1590 } })] }).change.cancel, true, 'a cross-border SKU\'s member price can be taken away: the request is the SKU id');
    assert.match(c({ skus: [skuRow('S9', { member: 1 })] }).conflict, /SKU S1 is not a SKU of item I1/);
});

test('observedAfterMember / requestedAfterMember / memberSideEffects: the member price on the SKU row and in the price detail, the other three fields as sent; the SKU\'s own price must not move', () => {
    const sku = (m) => readMaintainSkus({ skusMap: { I1: [skuRow('S1', { member: m })] } }, 'I1', { member: true })[0];
    const body = memberSetBody({ skuId: 'S1', postTax: 1250, current: { preTax: 0, tax: 0, taxRate: 0 } });
    assert.deepEqual(requestedAfterMember({ want: want(), body }), { membershipPrice: 1250, memberPostTax: 1250, memberPreTax: 0, memberTax: 0, memberTaxRate: 0 });
    assert.deepEqual(requestedAfterMember({ want: want({ action: 'cancel' }), body: memberCancelBody('S1') }), { membershipPrice: null, memberPostTax: null });
    assert.deepEqual(observedAfterMember({ sku: sku(1250), detail: detailOf({ postTax: 1250 }) }), { membershipPrice: 1250, memberPostTax: 1250, memberPreTax: 0, memberTax: 0, memberTaxRate: 0 });
    assert.deepEqual(observedAfterMember({ sku: sku(null), detail: readSkuPriceDetail(FX.skuPriceNone) }), { membershipPrice: null, memberPostTax: null, memberPreTax: null, memberTax: null, memberTaxRate: null });
    assert.deepEqual(observedAfterMember({ sku: sku(null), detail: readSkuPriceDetail({ baseResponse: { success: true }, price: { postTax: 0 } }) }), { membershipPrice: null, memberPostTax: null, memberPreTax: 0, memberTax: 0, memberTaxRate: 0 }, 'a zero is not a member price');
    assert.equal(observedAfterMember({ sku: sku(1), detail: readSkuPriceDetail({ baseResponse: { success: true }, price: { postTax: 1 } }) }).memberPostTax, 1, 'one 分 is a member price');
    assert.deepEqual(observedAfterMember({ sku: sku(1250), detail: null }), { membershipPrice: 1250 });
    assert.deepEqual(observedAfterMember({ sku: null, detail: detailOf() }).membershipPrice, undefined);
    const before = readMaintainSkus({ skusMap: { I1: twoSkus() } }, 'I1', { member: true });
    const after = (fn) => { const list = twoSkus(); fn(list); return readMaintainSkus({ skusMap: { I1: list } }, 'I1', { member: true }); };
    assert.deepEqual(memberSideEffects({ beforeSkus: before, afterSkus: after((l) => { l[0].basePriceInfo.membershipPrice = 1250; }), skuId: 'S1' }), []);
    assert.match(memberSideEffects({ beforeSkus: before, afterSkus: after((l) => { l[0].basePriceInfo.price = 2090; }), skuId: 'S1' })[0], /SKU S1: price 1990 → 2090/);
    assert.match(memberSideEffects({ beforeSkus: before, afterSkus: after((l) => { l[0].basePriceInfo.originalPrice = 2990; }), skuId: 'S1' })[0], /market price 0 → 2990/);
    assert.match(memberSideEffects({ beforeSkus: before, afterSkus: after((l) => { l[1].basePriceInfo.membershipPrice = 1000; }), skuId: 'S1' })[0], /SKU S2: member price 1290 → 1000/);
    assert.match(memberSideEffects({ beforeSkus: before, afterSkus: after((l) => { delete l[1].basePriceInfo.membershipPrice; }), skuId: 'S1' })[0], /member price 1290 → none/);
    assert.match(memberSideEffects({ beforeSkus: before, afterSkus: after((l) => { l.pop(); }), skuId: 'S1' })[0], /SKU S2 is gone/);
    assert.match(memberSideEffects({ beforeSkus: before, afterSkus: after((l) => { l.push(skuRow('S3')); }), skuId: 'S1' })[0], /SKU S3 appeared/);
});

// ════════ the command ════════

test('preview --set: the request with the body\'s SKU-owned fields marked as read at --execute (the guard refuses the marks); nothing read, nothing sent', async () => {
    const a = await run({ set: '15.9' }, {});
    assert.deepEqual([a.h.seen.length, a.r.executed, a.r.summary.overall, a.r.object, a.r.action, a.r.memberPrice, a.r.write.id], [0, false, 'PREVIEW_ONLY', 'sku-member-price', 'set', '15.90', 'item.member_price.set']);
    const body = a.r.items[0].request.body;
    assert.deepEqual([body.taxType, body.price.postTax, body.skuId], [0, 1590, 'S1']);
    for (const k of ['preTax', 'taxRate', 'tax']) assert.match(body.price[k], /read at --execute: get_sku_price/);
    assert.throws(() => assertWriteRequest({ method: 'POST', url: `https://ark.xiaohongshu.com${CREATE}`, body: JSON.stringify(body) }, 'item.member_price.set'), refused, 'a body with the marks cannot be sent');
    assert.match(a.r.note, /--read-current shows it now/);
    assert.equal('undo' in a.r.items[0], false, 'the old member price is not known before the SKU is read');
    assert.deepEqual(a.r.units, { option: '元 (at most one decimal: .5 / .8 / .9, or whole yuan)', wire: '分 (whole number)', readBack: 'basePriceInfo.membershipPrice and get_sku_price price.postTax, 分' });
});

test('preview --cancel: the exact request; nothing read, nothing sent', async () => {
    const a = await run({ cancel: true }, {});
    assert.deepEqual(a.r.items[0].request.body, { skuId: 'S1' });
    assert.deepEqual([a.h.seen.length, a.r.write.id, a.r.action], [0, 'item.member_price.cancel', 'cancel']);
    assert.equal(a.r.note, 'nothing was sent');
});

test('--read-current reads (read only) and says what --execute would do, with the request it would send; nothing is sent', async () => {
    const a = await run({ set: '12.5', 'read-current': true }, { detail: { preTax: 1590, tax: 100, taxRate: 0.13 } });
    assert.deepEqual(seq(a.h), ['POST check_freeze', 'POST search_item_v2', 'POST get_skus_by_item_ids', 'POST get_sku_price']);
    assert.deepEqual(a.h.seen[3].body, { skuId: 'S1' });
    assert.equal(a.st.writes.length, 0);
    assert.deepEqual(a.r.current, { listed: true, skuFound: true, memberPrice: 1590, price: 1990, originalPrice: 0, sellerFreeze: false, itemFreeze: false });
    assert.equal(a.r.executeWould.outcome, 'SEND');
    assert.deepEqual(a.r.executeWould.body, { taxType: 0, price: { preTax: 1590, postTax: 1250, taxRate: 0.13, tax: 100 }, skuId: 'S1' });
    assert.deepEqual(a.r.items[0].request.body, a.r.executeWould.body, 'the preview shows the request execute would send');
    assert.equal(a.r.executeWould.from, 1590);
    assert.match(a.r.note, /the SKU was read \(read only\)/);
    assert.match(a.h.notes.join('\n'), /\[READ\] --read-current: reading the shop's freeze, the item's list row, its SKUs and the SKU's price detail \(read only\); nothing is sent/);
    // a SKU without a member price: no price detail is read, the refusal is told
    const b = await run({ set: '12.5', 'read-current': true }, { skus: [skuRow('S1'), skuRow('S2')] });
    assert.deepEqual(seq(b.h), ['POST check_freeze', 'POST search_item_v2', 'POST get_skus_by_item_ids']);
    assert.equal(b.r.executeWould.outcome, 'STATE_CONFLICT');
    assert.equal(b.r.current.memberPrice, null);
    // an item that is not listed
    const p2 = platform();
    const h2 = harness((r) => (r.pathname === LISTP ? ok({ items: [], total: 0 }) : p2.handler(r)));
    const missing = (await cmd.run({ 'item-id': 'I1', 'sku-id': 'S1', set: '12.5', 'read-current': true }, h2.ctx)).result;
    assert.deepEqual([missing.current, missing.executeWould.outcome], [{ listed: false }, 'STATE_CONFLICT']);
    // a cancel
    const c = await run({ cancel: true, 'read-current': true }, {});
    assert.deepEqual(seq(c.h), ['POST check_freeze', 'POST search_item_v2', 'POST get_skus_by_item_ids']);
    assert.deepEqual([c.r.executeWould.outcome, c.r.executeWould.cancel, c.r.executeWould.from], ['SEND', true, 1590]);
    assert.match(c.h.notes.join('\n'), /reading the shop's freeze, the item's list row, its SKUs \(read only\)/, 'a cancel reads no price detail and does not say so');
    for (const x of [a, b, c]) assert.equal(JSON.stringify(x.r).includes('SECRET'), false);
    await assert.rejects(() => cmd.run({ 'item-id': 'I1', 'sku-id': 'S1', set: '12.5', 'read-current': true, execute: true }, harness(() => { throw new Error('no'); }).ctx), usage);
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'item-id': 'I1', 'sku-id': 'S1', set: '12.5', 'read-current': true, transport: 'http' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});

test('execute --set: the shop, the item, the SKUs and the SKU\'s price detail are read, ONE create_sku_price with the SKU\'s own fields and the new postTax, the SKUs and the detail read again → VERIFIED_SUCCESS; the undo puts the old price back', async () => {
    const { r, h, st, out } = await run({ set: '12.5', execute: true }, { detail: { preTax: 1590, tax: 100, taxRate: 0.13 } });
    assert.deepEqual(seq(h), ['POST check_freeze', 'POST search_item_v2', 'POST get_skus_by_item_ids', 'POST get_sku_price', 'POST create_sku_price', 'POST get_skus_by_item_ids', 'POST get_sku_price']);
    assert.equal(h.seen[4].rawBody, '{"taxType":0,"price":{"preTax":1590,"postTax":1250,"taxRate":0.13,"tax":100},"skuId":"S1"}');
    assert.deepEqual(h.seen[2].body.searchSkuDetailOption, { withLogisticsInfo: true, withDepositPreSaleInfo: true, withLockInfo: true, withItemLockInfo: true, withItemInfo: true });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['VERIFIED_SUCCESS', 0, 1]);
    assert.deepEqual(it.readBack.matched, ['membershipPrice', 'memberPostTax', 'memberPreTax', 'memberTax', 'memberTaxRate']);
    assert.deepEqual(it.state.memberPrice, { before: 1590, after: 1250 });
    assert.equal(it.state.units, '分');
    assert.equal(it.undo, 'xhs item-member-price --item-id I1 --sku-id S1 --set 15.9 --execute');
    assert.equal(it.targetId, 'S1');
    assert.equal(r.write.id, 'item.member_price.set');
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
});

test('execute --cancel: ONE delete_sku_price {skuId}; the member price is gone from the SKU row and the detail → VERIFIED_SUCCESS; the undo sets the old price', async () => {
    const { r, h, st } = await run({ cancel: true, execute: true }, {});
    assert.deepEqual(seq(h), ['POST check_freeze', 'POST search_item_v2', 'POST get_skus_by_item_ids', 'POST delete_sku_price', 'POST get_skus_by_item_ids', 'POST get_sku_price']);
    assert.equal(h.seen[3].rawBody, '{"skuId":"S1"}');
    const it = r.items[0];
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(it.readBack.matched, ['membershipPrice', 'memberPostTax']);
    assert.equal(st.member.S1, null);
    assert.equal(st.member.S2, 1290, 'the other SKU keeps its member price');
    assert.equal(it.undo, 'xhs item-member-price --item-id I1 --sku-id S1 --set 15.9 --execute');
    assert.deepEqual(it.state.memberPrice, { before: 1590, after: null });
    assert.equal(r.write.id, 'item.member_price.cancel');
});

test('the undo says so when the old member price is not a value --set takes (it was set some other way)', async () => {
    const { r } = await run({ set: '12.5', execute: true }, { skus: [skuRow('S1', { member: 1234 }), skuRow('S2')] });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.match(r.items[0].undo, /the old member price was 12\.34 元: not a value --set takes .* put it back in the page's 设置会员价/);
});

test('already so → NO_CHANGE_NEEDED and nothing is written: the same member price; a cancel of a SKU without one', async () => {
    const a = await run({ set: '15.9', execute: true }, {});
    assert.deepEqual([a.r.items[0].outcome, a.st.writes.length, a.out.exitCode, a.h.seen.some((s) => s.pathname === SKUPRICE)], ['NO_CHANGE_NEEDED', 0, 0, false]);
    const b = await run({ cancel: true, execute: true }, { skus: [skuRow('S1'), skuRow('S2')] });
    assert.deepEqual([b.r.items[0].outcome, b.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('refused before sending (STATE_CONFLICT) with the page\'s words, nothing written', async () => {
    const cases = [
        [{ set: '12.5' }, { freeze: true }, /店铺被冻结/], [{ set: '12.5' }, { item: itemRow({ item_freeze: true }) }, /商品被禁售/], [{ set: '12.5' }, { item: itemRow({ union_type: 1 }) }, /组合品暂不支持在列表页修改会员价/],
        [{ cancel: true }, { freeze: true }, /店铺被冻结/], [{ set: '12.5' }, { skus: [skuRow('S1'), skuRow('S2')] }, /no member price yet/],
        [{ set: '12.5', 'sku-id': 'S9' }, {}, /not a SKU of item I1/], [{ set: '12.5' }, { skus: [skuRow('S1', { member: 1590, price: 1000 })] }, /会员价需要小于商品现价/],
        [{ set: '12.5' }, { skus: [skuRow('S1', { member: 1590, price: 3000, original: 1200 })] }, /会员价需要小于原价/],
        [{ set: '12.5' }, { skus: [skuRow('S1', { member: 1590, basePriceInfo: { ...FX.skuRow.basePriceInfo, taxType: 1, membershipPrice: 1590 } }), skuRow('S2')] }, /cross-border/],
    ];
    for (const [opts, cfg, re] of cases) {
        const { r, st, out } = await run({ ...opts, execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1], String(re));
        assert.match(r.items[0].detail, re);
    }
});

test('an item that is not in the list is a conflict, nothing else is read', async () => {
    const h = harness((r) => {
        if (r.pathname === FREEZE) return ok({ response: { success: true, code: 200 }, sellerFreeze: false });
        if (r.pathname === LISTP) return ok({ items: [], total: 0 });
        throw new Error(`unexpected ${r.pathname}`);
    });
    const { result } = await cmd.run({ 'item-id': 'I1', 'sku-id': 'S1', set: '12.5', execute: true }, h.ctx);
    assert.equal(result.items[0].outcome, 'STATE_CONFLICT');
    assert.match(result.items[0].detail, /not in the 商品管理 list/);
    assert.equal(h.seen.length, 2);
});

test('an ok answer with failure rows is read back all the same: moved anyway → OBSERVED_DESIRED_STATE; not → FAILED with the platform\'s words (never the names)', async () => {
    const fail = [{ id: 'S1', name: 'SECRET-SKU-NAME', message: '会员价需要小于原价', extendAttrs: { errCode: '999', difAmount: 12345 } }];
    const moved = await run({ set: '12.5', execute: true }, { failData: fail });
    assert.equal(moved.r.items[0].outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(moved.r.items[0].detail, /reported a failure for the object \(S1: 会员价需要小于原价 \[999\]\)/);
    const still = await run({ set: '12.5', execute: true }, { failData: fail, apply: 'ignore' });
    assert.equal(still.r.items[0].outcome, 'FAILED');
    assert.match(still.r.items[0].detail, /refused the object: S1: 会员价需要小于原价 \[999\]; the read-back shows the requested state was not reached/);
    for (const x of [moved, still]) {
        assert.equal(JSON.stringify(x.r).includes('SECRET'), false);
        assert.equal(JSON.stringify(x.r).includes('12345'), false);
        assert.equal(x.st.writes.length, 1);
    }
});

test('a platform that says ok without applying it → ACCEPTED_UNVERIFIED with what did not follow, and the recheck read; one that says no → FAILED', async () => {
    const ignored = await run({ set: '12.5', execute: true }, { apply: 'ignore' });
    assert.equal(ignored.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.r.items[0].readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['membershipPrice', 1250, 1590], ['memberPostTax', 1250, 1590]]);
    assert.match(ignored.r.items[0].recheck, /xhs item --item-id I1 --raw/);
    assert.equal(ignored.out.exitCode, 1);
    const cancelled = await run({ cancel: true, execute: true }, { apply: 'ignore' });
    assert.equal(cancelled.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(cancelled.r.items[0].readBack.mismatched.map((m) => [m.field, m.observed]), [['membershipPrice', 1590], ['memberPostTax', 1590]]);
    const no = await run({ set: '12.5', execute: true }, { answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode], ['FAILED', 1]);
});

test('the SKU\'s own price moving with a member price edit → CHANGED_WITH_SIDE_EFFECT, with what moved', async () => {
    const { r } = await run({ set: '12.5', execute: true }, { moveOther: true });
    assert.equal(r.items[0].outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(r.items[0].readBack.sideEffects[0], /SKU S1: price 1990 → 2090/);
});

test('a price detail that is not the SKU\'s before the write, or a changed answer, stops the write before anything is sent', async () => {
    const cfgs = [
        { detailOverride: ok({ baseResponse: { success: true, code: 200 }, taxType: 0 }) }, { detailOverride: ok({ baseResponse: { success: false, code: 500, msg: 'x' } }) },
        { detailOverride: ok({ baseResponse: { success: true }, price: { postTax: '1590' } }) },
    ];
    for (const cfg of cfgs) {
        const { r, st } = await run({ set: '12.5', execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0], JSON.stringify(cfg).slice(0, 60));
        assert.match(r.items[0].detail, /could not be read/);
    }
    const noBase = itemRow(); delete noBase.min_membership_price;
    const a = await run({ set: '12.5', execute: true }, { item: noBase });
    assert.deepEqual([a.r.items[0].outcome, a.st.writes.length], ['FAILED', 0]);
    const badMember = [skuRow('S1', { member: 1590, basePriceInfo: { ...FX.skuRow.basePriceInfo, membershipPrice: 'x' } })];
    const b = await run({ set: '12.5', execute: true }, { skus: badMember });
    assert.deepEqual([b.r.items[0].outcome, b.st.writes.length], ['FAILED', 0]);
});

test('the SKU is gone from the item after the write, or the detail cannot be read back → ACCEPTED_UNVERIFIED with the reason, never VERIFIED', async () => {
    const p = platform();
    const h = harness((r) => {
        if (r.pathname === SKUPRICE && p.st.wrote) return { code: 500, success: false, msg: '规格不存在', data: null };
        return p.handler(r);
    });
    const { result } = await cmd.run({ 'item-id': 'I1', 'sku-id': 'S1', set: '12.5', execute: true }, h.ctx);
    assert.equal(result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(result.items[0].detail, /read-back failed.*规格不存在/);
    assert.match(result.items[0].recheck, /xhs item --item-id I1/);
});

test('the SKU rows lag behind the write: the read-back waits and reads again (only reads), then agrees; one that never catches up is accepted, not verified', async () => {
    const a = await run({ set: '12.5', execute: true }, { lag: 1 });
    assert.equal(a.r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(a.r.items[0].readBack.reads, 2);
    assert.deepEqual(a.h.sleeps, [2000]);
    assert.equal(a.st.writes.length, 1);
    const b = await run({ set: '12.5', execute: true }, { lag: 9 });
    assert.equal(b.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(b.h.sleeps, [2000, 2000, 2000]);
    assert.equal(b.st.writes.length, 1);
    const c = await run({ cancel: true, execute: true }, { lag: 1 });
    assert.equal(c.r.items[0].outcome, 'VERIFIED_SUCCESS');
});

test('the SKU is gone from the item after the write → accepted, not verified, with the reason', async () => {
    const { r, out } = await run({ set: '12.5', execute: true }, { dropAfter: true });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /read-back failed \(the SKU is not on the item any more\)/);
    assert.equal(out.exitCode, 1);
});

test('an answer that carries a task id although there is none to expect: accepted, not verified', async () => {
    const { r } = await run({ set: '12.5', execute: true }, { task: 'TASK-9' });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /task id \(TASK-9\)/);
});

test('every request is made as itemark; a member price is refused over direct HTTP without the acceptance flag, and is never sent without --execute or twice', async () => {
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
    await cmd.run({ 'item-id': 'I1', 'sku-id': 'S1', set: '12.5', execute: true }, h.ctx);
    assert.equal(apps.length, 7);
    assert.deepEqual([...new Set(apps)], ['itemark']);
    assert.equal(p.st.writes.length, 1);
    for (const extra of [{ transport: 'http' }]) {
        const q = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ 'item-id': 'I1', 'sku-id': 'S1', set: '12.5', execute: true, ...extra }, q.ctx), usage);
        assert.deepEqual([q.seen.length, q.notes], [0, []]);
    }
    const bad = [{}, { 'item-id': 'I1' }, { 'item-id': 'I1', 'sku-id': 'S1' }, { 'item-id': 'I1', 'sku-id': 'S1', set: '15.1' }, { 'item-id': 'I1', 'sku-id': 'S1', set: '15.9', cancel: true }];
    for (const opts of bad) {
        const q = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, q.ctx), usage, JSON.stringify(opts));
        assert.equal(q.seen.length, 0);
    }
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['item-member-price'], ['item-member-price', '--item-id', 'I1', '--sku-id', 'S1'], ['item-member-price', '--item-id', 'I1', '--sku-id', 'S1', '--set', '15.1'],
            ['item-member-price', '--item-id', 'I1', '--sku-id', 'S1', '--set', '15.9', '--cancel']]) assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        const pre = await cli(['item-member-price', '--item-id', 'I1', '--sku-id', 'S1', '--cancel'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { skuId: 'S1' });
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  item-member-price /);
        assert.match((await cli(['item-member-price', '--help'], {})).stdout, /xhs item-member-price/);
    } finally { await chrome.close(); }
});

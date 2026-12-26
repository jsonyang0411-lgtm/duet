// `pricing-risk-set` (the 优惠风险管理 settings that only move risk warnings: the shop-wide lowest discount, one SKU's red-line price, one SKU's warning off / on) against a simulated
// platform shaped like the real answers of 2026-10-13: GET lowest/discount/get and GET redline/price/query answer {data: {success, …}} with NO outer code or success (the discount key is absent
// while nothing is set), GET risk/list/v2 {code, success, data: {totalCount, riskItems: [{skuInfo}]}}; the three writes answer
// {code, success, data: {success, msg}}. Asserted: the page's bodies (camelCase, 折 × 10, 分), the page's own refusals, what is read before and after (lists read whole, a page at a time),
// every refusal before sending, the platform that says ok and applies nothing, the inner verdict, the cache that lags, and that no SKU name or picture reaches the result.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    DISCOUNT_MAX_TENTHS, DISCOUNT_MIN_TENTHS, KEYWORD_TYPE_SKU, MAX_PAGES, PAGE_SIZE, REMIND_TYPE, RISK_APP, RISK_PATHS, RISK_SETTLE, SCENE_ASSET_LOSS, WARNING_REMIND,
    checkSkuId, checkWarning, discountBody, discountUndo, findSku, formatDiscount, innerFailure, judgeDiscount, judgeRedLine, judgeWarning, observedDiscount, observedRedLine, observedWarning,
    parseDiscount, readDiscount, readDiscountOption, readRedLineOption, readRedLinePage, readRiskPage, redLineBody, redLineListQuery, redLineUndo, remindBody, requestedDiscount,
    requestedRedLine, requestedWarning, riskItemsQuery, warningUndo,
} from '../src/ark/pricing-risk-write.mjs';
import { PROMOTION_PATHS, riskListQuery } from '../src/ark/marketing.mjs';
import { RISK, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/pricing-risk-set.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const P = (k) => RISK_PATHS[k].replace('edith:', '/api/edith');
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const NAME = 'SECRET-SKU-NAME-MARKER';
const PIC = 'https://secret.example/picture-marker.png';

// ════════ the simulated platform ════════

/**
 * One shop: a shop-wide discount (tenths of 折), SKUs with a 售价 and maybe a red line (分), a risk list (`active`) and a 免预警 list (`muted`) of SKU ids. The three writes change them
 * unless the platform "ignores" the write (`ignore`); `innerFail` makes data.success false; `lag` shows the old state for that many reads after a write (the caches of 2026-10-09).
 * `keywordWorks: false` is a platform that ignores the keyword (it answers the whole list, as it has done for other filters).
 */
function platform({
    discount = 0, discountData, skus = [['SKU-A', 5000, undefined], ['SKU-B', 8000, 3000], ['SKU-C', 1200, undefined]], active = ['SKU-A', 'SKU-B'], muted = ['SKU-M'],
    keywordWorks = true, ignore = false, innerFail, answer, lag = 0, clearIgnored = false, results,
} = {}) {
    const st = { discount, skus: skus.map(([skuId, originalPrice, redLinePrice]) => ({ skuId, originalPrice, redLinePrice })), active: [...active], muted: [...muted], writes: [], reads: [], stale: 0, old: null };
    const snapshot = () => JSON.parse(JSON.stringify({ discount: st.discount, skus: st.skus, active: st.active, muted: st.muted }));
    const view = () => {
        if (st.stale > 0) { st.stale -= 1; return st.old; }
        return st;
    };
    const paged = (all, r) => {
        const keyword = r.query.keyword;
        const rows = keywordWorks && keyword ? all.filter((x) => x.skuId.includes(keyword)) : all;
        const size = Number(r.query.pageSize);
        const at = (Number(r.query.pageNo) - 1) * size;
        return { totalCount: rows.length, rows: rows.slice(at, at + size) };
    };
    const verdict = (extra = {}) => (innerFail ? { success: false, msg: innerFail, ...extra } : { success: true, msg: '', ...extra });
    const handler = (r) => {
        const key = `${r.method} ${r.pathname}`;
        st.reads.push(key === `GET ${P('discountGet')}` || r.method === 'GET' ? `${key}${r.search}` : key);
        // as the real platform answered on 2026-10-13: no outer code / success at all, only data.success; the discount key is absent while nothing is set
        if (key === `GET ${P('discountGet')}`) {
            const current = view().discount;       // one view() per read: the stale counter counts reads, not looks
            return { data: discountData !== undefined ? discountData : { success: true, ...(current ? { lowestDiscount: current } : {}) } };
        }
        if (key === `GET ${P('redLineQuery')}`) {
            const { totalCount, rows } = paged(view().skus, r);
            return {
                data: {
                    success: true, totalCount,
                    redLinePrices: rows.map((s) => ({ skuInfo: { itemId: 'ITEM-1', skuName: NAME, imgUrl: PIC, originalPrice: s.originalPrice, isChannel: false, skuId: s.skuId }, ...(s.redLinePrice !== undefined ? { redLinePrice: s.redLinePrice } : {}) })),
                },
            };
        }
        if (key === `GET ${P('riskList')}`) {
            assert.equal(r.query.riskScene, '1');
            assert.equal(r.query.keywordType, '1');
            const v = view();
            const all = (r.query.remindType === '0' ? v.muted : v.active).map((skuId) => ({ skuId }));
            const { totalCount, rows } = paged(all, r);
            return ok({ totalCount, riskItems: rows.map((x) => ({ skuInfo: { skuId: x.skuId, skuName: NAME, imgUrl: PIC, originalPrice: 5000 }, predictedLowestPrice: 4000, estimatedLossAmount: 1000, redLinePrice: 4500 })) });
        }
        if (key === `POST ${P('discountSave')}`) {
            st.writes.push({ path: 'discount', body: r.body, rawBody: r.rawBody });
            if (answer) return answer;
            if (!ignore && !innerFail) { st.old = snapshot(); st.stale = lag; st.discount = r.body.lowestDiscount; }
            return ok(verdict());
        }
        if (key === `POST ${P('redLineUpdate')}`) {
            st.writes.push({ path: 'redline', body: r.body, rawBody: r.rawBody });
            if (answer) return answer;
            if (!ignore && !innerFail) {
                st.old = snapshot();
                st.stale = lag;
                for (const e of r.body.updateRedLinePriceParams) {
                    const s = st.skus.find((x) => x.skuId === e.skuId);
                    if (s && !(clearIgnored && e.redLinePrice === undefined)) s.redLinePrice = e.redLinePrice;
                }
            }
            return ok(verdict(results ? { updateSkuRedLinePriceResults: results } : {}));
        }
        if (key === `POST ${P('remind')}`) {
            st.writes.push({ path: 'remind', body: r.body, rawBody: r.rawBody });
            if (answer) return answer;
            if (!ignore && !innerFail) {
                st.old = snapshot();
                st.stale = lag;
                for (const id of r.body.riskIds) {
                    if (r.body.remind === 0 && st.active.includes(id)) { st.active = st.active.filter((x) => x !== id); st.muted.push(id); }
                    if (r.body.remind === 1 && st.muted.includes(id)) { st.muted = st.muted.filter((x) => x !== id); st.active.push(id); }
                }
            }
            return ok(verdict());
        }
        throw new Error(`unexpected request ${key}`);
    };
    return { st, handler };
}
const run = async (opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st, it: out.result.items[0] };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/pricing/risk/', '')}${s.search}`);
const ALL = (r) => JSON.stringify({ ...r, items: r.items.map(({ request, ...x }) => x) });

// ════════ the pure parts ════════

test('parseDiscount: 折 with at most one decimal from 0.1 to 9.9, exactly into tenths (the text is split, not multiplied); everything else is a usage error', () => {
    assert.deepEqual(['5.5', '5', '5.0', '0.1', '9.9', ' 7.3 ', '1', '9', '0.9', '2.3'].map(parseDiscount), [55, 50, 50, 1, 99, 73, 10, 90, 9, 23]);
    assert.deepEqual(['1.1', '0.7', '4.1', '2.8', '8.7'].map(parseDiscount), [11, 7, 41, 28, 87], 'the products 1.1 × 10 and 0.7 × 10 are not whole numbers as floats; the split is exact');
    for (const bad of ['0', '0.0', '0.05', '10', '10.0', '9.95', '9.99', '-1', '-0.5', '.5', '5.', '5,5', '1e1', '', ' ', 'abc', '5.55', '99999999999999999999', undefined, null, '5 折']) {
        assert.throws(() => parseDiscount(bad), usage, String(bad));
    }
    assert.throws(() => parseDiscount(0), (e) => usage(e) && /from 0\.1 to 9\.9/.test(e.message), 'a number 0 is read as 0, which is out of range (not as an empty text)');
    assert.deepEqual([DISCOUNT_MIN_TENTHS, DISCOUNT_MAX_TENTHS], [1, 99]);
    assert.equal(parseDiscount('0.1'), DISCOUNT_MIN_TENTHS);
    assert.equal(parseDiscount('9.9'), DISCOUNT_MAX_TENTHS);
});

test('readDiscountOption: a number of 折, or none (an emptied input is saved as 0); discountBody is the page\'s {lowestDiscount} of tenths — 0 or 1 to 99, a whole number', () => {
    assert.deepEqual(readDiscountOption('5.5'), { tenths: 55 });
    assert.deepEqual(readDiscountOption('none'), { tenths: 0 });
    assert.deepEqual(readDiscountOption(' NONE '), { tenths: 0 });
    for (const bad of ['', 'no', '0', 'clear', 'none!']) assert.throws(() => readDiscountOption(bad), usage, bad);
    assert.throws(() => readDiscountOption(0), (e) => usage(e) && /got "0"/.test(e.message));
    assert.throws(() => readDiscountOption(undefined), usage);
    assert.equal(JSON.stringify(discountBody(55)), '{"lowestDiscount":55}');
    assert.deepEqual([discountBody(0), discountBody(1), discountBody(99)], [{ lowestDiscount: 0 }, { lowestDiscount: 1 }, { lowestDiscount: 99 }]);
    for (const bad of [100, -1, 1.5, '55', NaN, null, undefined, 1e21]) assert.throws(() => discountBody(bad), usage, String(bad));
    assert.deepEqual([55, 50, 1, 99, 5].map(formatDiscount), ['5.5', '5.0', '0.1', '9.9', '0.5']);
});

test('readDiscount: strict — lowestDiscount is a whole number (or a text of digits) of tenths and 0 is not set; the key absent beside data.success true is how the platform answers "not set" (seen 2026-10-13); absent without it is a changed answer', () => {
    assert.deepEqual(readDiscount({ success: true }), { tenths: 0 });
    assert.deepEqual(readDiscount({ success: true, lowestDiscount: 55 }), { tenths: 55 });
    for (const bad of [{ success: false }, { success: 'true' }, { success: 1 }, { other: 1 }]) assert.throws(() => readDiscount(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(readDiscount({ lowestDiscount: 55 }), { tenths: 55 });
    assert.deepEqual(readDiscount({ lowestDiscount: 0 }), { tenths: 0 });
    assert.deepEqual(readDiscount({ lowestDiscount: 1 }), { tenths: 1 });
    assert.deepEqual(readDiscount({ lowestDiscount: '75', other: 1 }), { tenths: 75 });
    assert.deepEqual(readDiscount({ lowestDiscount: 120 }), { tenths: 120 }, 'a value outside the page\'s range is still read as it is');
    for (const bad of [null, undefined, [], 'x', {}, { lowestDiscount: null }, { lowestDiscount: '' }, { lowestDiscount: 'abc' }, { lowestDiscount: -1 }, { lowestDiscount: 5.5 }, { lowestDiscount: '5.5' }, { lowestDiscount: true }, { lowestDiscount: {} }]) {
        assert.throws(() => readDiscount(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readDiscount({}), (e) => mismatch(e) && /lowestDiscount is missing/.test(e.message));
    assert.throws(() => readDiscount({ success: true, lowestDiscount: null }), mismatch, 'a present null is not an absent key');
});

test('judgeDiscount and its observed / requested / undo: already the discount → at desired (not set and clear are the same); a change carries the old value; the undo puts the old value back or clears', () => {
    assert.deepEqual(judgeDiscount({ current: { tenths: 55 }, want: { tenths: 55 } }), { atDesired: true });
    assert.deepEqual(judgeDiscount({ current: { tenths: 0 }, want: { tenths: 0 } }), { atDesired: true });
    assert.deepEqual(judgeDiscount({ current: { tenths: 0 }, want: { tenths: 55 } }), { change: { tenths: 55 }, before: { tenths: 0 } });
    assert.deepEqual(judgeDiscount({ current: { tenths: 55 }, want: { tenths: 0 } }), { change: { tenths: 0 }, before: { tenths: 55 } });
    assert.deepEqual(requestedDiscount(55), { lowestDiscount: 55 });
    assert.deepEqual(observedDiscount({ tenths: 30 }), { lowestDiscount: 30 });
    assert.equal(discountUndo(55), 'xhs pricing-risk-set --lowest-discount 5.5 --execute');
    assert.equal(discountUndo(50), 'xhs pricing-risk-set --lowest-discount 5.0 --execute');
    assert.equal(discountUndo(0), 'xhs pricing-risk-set --lowest-discount none --execute');
    assert.equal(discountUndo(1), 'xhs pricing-risk-set --lowest-discount 0.1 --execute');
    assert.equal(discountUndo(99), 'xhs pricing-risk-set --lowest-discount 9.9 --execute');
    assert.equal(discountUndo(100), null, 'a value the command cannot be given has no undo command');
});

test('readRedLineOption / redLineBody: 元 into 分 exactly, none clears, 0 is not a red line (the page stores an emptied input that way); the body is {updateRedLinePriceParams: [{skuId, redLinePrice}]} and {skuId} alone to clear', () => {
    assert.deepEqual([readRedLineOption('12.3'), readRedLineOption('0.01'), readRedLineOption('100'), readRedLineOption(' 19.99 '), readRedLineOption('none'), readRedLineOption('None')],
        [{ fen: 1230 }, { fen: 1 }, { fen: 10000 }, { fen: 1999 }, { fen: null }, { fen: null }]);
    for (const bad of ['0', '0.00', '12.345', '-1', '', 'abc', '1e3', '.5', '12.', undefined]) assert.throws(() => readRedLineOption(bad), usage, String(bad));
    assert.throws(() => readRedLineOption('0'), (e) => usage(e) && /--red-line none/.test(e.message));
    assert.throws(() => readRedLineOption(0), (e) => usage(e) && /--red-line none/.test(e.message), 'a number 0 given by a caller is the same refusal');
    assert.equal(JSON.stringify(redLineBody({ skuId: 'SKU-A', fen: 1230 })), '{"updateRedLinePriceParams":[{"skuId":"SKU-A","redLinePrice":1230}]}');
    assert.equal(JSON.stringify(redLineBody({ skuId: 'SKU-A', fen: null })), '{"updateRedLinePriceParams":[{"skuId":"SKU-A"}]}');
    assert.equal(JSON.stringify(redLineBody({ skuId: 'SKU-A', fen: 1 })), '{"updateRedLinePriceParams":[{"skuId":"SKU-A","redLinePrice":1}]}', 'one 分 is a red line');
    for (const bad of [{ skuId: '', fen: 1 }, { skuId: 'a b', fen: 1 }, { skuId: 7, fen: 1 }, { skuId: 'S', fen: 0 }, { skuId: 'S', fen: -5 }, { skuId: 'S', fen: 1.5 }, { skuId: 'S', fen: '100' }, { skuId: 'S', fen: undefined }]) {
        assert.throws(() => redLineBody(bad), usage, JSON.stringify(bad));
    }
    assert.equal(redLineUndo('SKU-A', 1230), 'xhs pricing-risk-set --sku-id SKU-A --red-line 12.30 --execute');
    assert.equal(redLineUndo('SKU-A', 5), 'xhs pricing-risk-set --sku-id SKU-A --red-line 0.05 --execute');
    assert.equal(redLineUndo('SKU-A', null), 'xhs pricing-risk-set --sku-id SKU-A --red-line none --execute');
    assert.deepEqual([requestedRedLine(1230), requestedRedLine(null)], [{ redLinePrice: 1230 }, { redLinePrice: null }]);
});

test('checkSkuId / checkWarning / remindBody: an id with no space, slash or query; off or on; {riskIds: [skuId], remind} in the page\'s order', () => {
    assert.equal(checkSkuId(' SKU-1_a '), 'SKU-1_a');
    for (const bad of [undefined, '', '  ', 'a b', 'a/b', 'a?x=1', '../x', 7, null]) assert.throws(() => checkSkuId(bad), usage, String(bad));
    assert.deepEqual([checkWarning('off'), checkWarning(' ON ')], ['off', 'on']);
    for (const bad of [undefined, '', '0', '1', 'true', 'mute']) assert.throws(() => checkWarning(bad), usage, String(bad));
    assert.deepEqual(WARNING_REMIND, { off: 0, on: 1 });
    assert.equal(JSON.stringify(remindBody({ skuId: 'SKU-1', remind: 0 })), '{"riskIds":["SKU-1"],"remind":0}');
    assert.equal(JSON.stringify(remindBody({ skuId: 'SKU-1', remind: 1 })), '{"riskIds":["SKU-1"],"remind":1}');
    for (const bad of [{ skuId: 'SKU-1', remind: 2 }, { skuId: 'SKU-1', remind: '0' }, { skuId: 'SKU-1', remind: true }, { skuId: 'SKU-1', remind: -1 }, { skuId: 'SKU-1' }, { skuId: '', remind: 0 }, { skuId: 'a b', remind: 1 }, { skuId: ['A'], remind: 1 }]) {
        assert.throws(() => remindBody(bad), usage, JSON.stringify(bad));
    }
    assert.deepEqual([requestedWarning('off'), requestedWarning('on')], [{ muted: true }, { muted: false }]);
    assert.equal(warningUndo('SKU-1', 'off'), 'xhs pricing-risk-set --sku-id SKU-1 --warning on --execute');
    assert.equal(warningUndo('SKU-1', 'on'), 'xhs pricing-risk-set --sku-id SKU-1 --warning off --execute');
});

test('the queries are the page\'s: {pageNo, pageSize, keyword} with no keyword key when there is none; the risk list in the page\'s order with remindType 1 (risk list) or 0 (免预警)', () => {
    assert.equal(new URLSearchParams(redLineListQuery({ page: 2, keyword: 'SKU-A' })).toString(), 'pageNo=2&pageSize=10&keyword=SKU-A');
    assert.deepEqual(redLineListQuery({ page: 1 }), { pageNo: 1, pageSize: 10 });
    assert.deepEqual(redLineListQuery({ page: 1, pageSize: 50, keyword: '' }), { pageNo: 1, pageSize: 50 });
    assert.equal(new URLSearchParams(riskItemsQuery({ page: 1, keyword: 'SKU-A', muted: true })).toString(), 'riskScene=1&pageNo=1&pageSize=10&keywordType=1&keyword=SKU-A&remindType=0');
    assert.equal(new URLSearchParams(riskItemsQuery({ page: 3, keyword: 'SKU-A' })).toString(), 'riskScene=1&pageNo=3&pageSize=10&keywordType=1&keyword=SKU-A&remindType=1');
    // without a keyword it is the query of the read command `pricing-risk` byte for byte
    assert.deepEqual(riskItemsQuery({ page: 1, muted: false }), riskListQuery({ scene: 1, pageNo: 1, pageSize: 10, keywordType: 1, remindType: 1 }));
    assert.deepEqual(riskItemsQuery({ page: 1, muted: true }), riskListQuery({ scene: 1, pageNo: 1, pageSize: 10, keywordType: 1, remindType: 0 }));
    assert.equal(RISK_PATHS.riskList, PROMOTION_PATHS.riskList);
    assert.deepEqual([SCENE_ASSET_LOSS, KEYWORD_TYPE_SKU, REMIND_TYPE, PAGE_SIZE, MAX_PAGES, RISK_APP], [1, 1, { muted: 0, active: 1 }, 10, 20, 'promotionark']);
});

test('readRedLinePage: strict — totalCount, a list (missing only when the count is 0), a skuInfo.skuId text per row; the red line as the page reads it (a number or a text of digits; falsy is none); only the id and the two prices are carried', () => {
    const row = (skuId, extra = {}, info = {}) => ({ skuInfo: { skuId, originalPrice: 5000, skuName: NAME, imgUrl: PIC, ...info }, ...extra });
    const r = readRedLinePage({ totalCount: 5, redLinePrices: [row('A', { redLinePrice: 1234 }), row('B', { redLinePrice: '2500' }), row('C'), row('D', { redLinePrice: 0 }), row('E', { redLinePrice: null })] });
    assert.deepEqual(r, {
        total: 5,
        rows: [
            { skuId: 'A', originalPrice: 5000, redLinePrice: 1234 }, { skuId: 'B', originalPrice: 5000, redLinePrice: 2500 }, { skuId: 'C', originalPrice: 5000, redLinePrice: null },
            { skuId: 'D', originalPrice: 5000, redLinePrice: null }, { skuId: 'E', originalPrice: 5000, redLinePrice: null },
        ],
    });
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    assert.equal(readRedLinePage({ totalCount: 1, redLinePrices: [row('A', { redLinePrice: 1 })] }).rows[0].redLinePrice, 1, 'one 分 is a red line, not none');
    assert.deepEqual(readRedLinePage({ totalCount: 0, redLinePrices: [] }), { total: 0, rows: [] });
    assert.deepEqual(readRedLinePage({ totalCount: 0 }), { total: 0, rows: [] }, 'a list the platform leaves out at a count of 0 is an empty list');
    assert.deepEqual(readRedLinePage({ totalCount: 0, redLinePrices: null }), { total: 0, rows: [] });
    assert.equal(readRedLinePage({ totalCount: 1, redLinePrices: [row('A', {}, { originalPrice: undefined })] }).rows[0].originalPrice, null, 'a 售价 that is not a number is "not readable", not 0');
    assert.equal(readRedLinePage({ totalCount: 1, redLinePrices: [row('A', {}, { originalPrice: '5000' })] }).rows[0].originalPrice, null);
    assert.equal(readRedLinePage({ totalCount: 1, redLinePrices: [row('A', {}, { originalPrice: 12.5 })] }).rows[0].originalPrice, null, 'not a whole number of 分');
    assert.equal(readRedLinePage({ totalCount: 1, redLinePrices: [row('A', {}, { originalPrice: 0 })] }).rows[0].originalPrice, 0);
    for (const bad of [
        null, undefined, [], 'x', {}, { redLinePrices: [] }, { totalCount: '1', redLinePrices: [] }, { totalCount: -1, redLinePrices: [] }, { totalCount: 1.5, redLinePrices: [] },
        { totalCount: 2 }, { totalCount: 2, redLinePrices: null }, { totalCount: 0, redLinePrices: {} }, { totalCount: 1, redLinePrices: [null] }, { totalCount: 1, redLinePrices: [{}] },
        { totalCount: 1, redLinePrices: [{ skuInfo: null }] }, { totalCount: 1, redLinePrices: [{ skuInfo: {} }] }, { totalCount: 1, redLinePrices: [{ skuInfo: { skuId: '' } }] },
        { totalCount: 1, redLinePrices: [{ skuInfo: { skuId: 7 } }] }, { totalCount: 1, redLinePrices: [row('A', { redLinePrice: 12.5 })] }, { totalCount: 1, redLinePrices: [row('A', { redLinePrice: -5 })] },
        { totalCount: 1, redLinePrices: [row('A', { redLinePrice: 'abc' })] }, { totalCount: 1, redLinePrices: [row('A', { redLinePrice: {} })] }, { totalCount: 1, redLinePrices: [row('A', { redLinePrice: true })] },
    ]) {
        assert.throws(() => readRedLinePage(bad), mismatch, JSON.stringify(bad));
    }
});

test('readRiskPage: strict — totalCount, a list (missing only at a count of 0), a skuInfo.skuId text per row; only the SKU ids are carried', () => {
    const r = readRiskPage({ totalCount: 2, riskItems: [{ skuInfo: { skuId: 'A', skuName: NAME }, estimatedLossAmount: 5 }, { skuInfo: { skuId: 'B' } }] });
    assert.deepEqual(r, { total: 2, rows: [{ skuId: 'A' }, { skuId: 'B' }] });
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    assert.deepEqual(readRiskPage({ totalCount: 0, riskItems: [] }), { total: 0, rows: [] });
    assert.deepEqual(readRiskPage({ totalCount: 0 }), { total: 0, rows: [] });
    for (const bad of [null, [], {}, { riskItems: [] }, { totalCount: 1 }, { totalCount: 1, riskItems: [{}] }, { totalCount: 1, riskItems: [{ skuInfo: { skuId: 9 } }] }, { totalCount: 1, riskItems: {} }]) {
        assert.throws(() => readRiskPage(bad), mismatch, JSON.stringify(bad));
    }
    assert.throws(() => readRiskPage({ totalCount: 1, riskItems: [{}] }, '免预警商品'), (e) => mismatch(e) && /免预警商品 row 1/.test(e.message), 'the list is named in the message');
    assert.deepEqual([findSku([{ skuId: 'A' }, { skuId: 'B' }], 'B'), findSku([{ skuId: 'A' }], 'Z')], [{ skuId: 'B' }, null]);
});

test('judgeRedLine: the SKU must be in the rows; the page\'s 红线价格不可>售价 (equal is allowed) needs a readable 售价; the red line it already has → at desired; clearing a SKU with none → at desired', () => {
    const rows = [{ skuId: 'A', originalPrice: 5000, redLinePrice: null }, { skuId: 'B', originalPrice: 8000, redLinePrice: 3000 }, { skuId: 'N', originalPrice: null, redLinePrice: null }];
    const judge = (skuId, fen, extra = {}) => judgeRedLine({ rows, complete: true, total: 3, skuId, want: { fen }, ...extra });
    assert.deepEqual(judge('A', 4000), { change: { fen: 4000 }, before: { fen: null, originalPrice: 5000 }, row: rows[0] });
    assert.deepEqual(judge('A', 5000).change, { fen: 5000 });
    assert.match(judge('A', 5001).conflict, /红线价格不可>售价: 50\.01 元 is above the SKU's 售价 50\.00 元/);
    assert.deepEqual(judge('B', 3000), { atDesired: true, row: rows[1] });
    assert.deepEqual(judge('B', null).change, { fen: null });
    assert.deepEqual(judge('B', null).before, { fen: 3000, originalPrice: 8000 });
    assert.deepEqual(judge('A', null), { atDesired: true, row: rows[0] });
    assert.match(judge('N', 100).conflict, /售价 is not readable/);
    assert.deepEqual(judge('N', null), { atDesired: true, row: rows[2] }, 'clearing needs no 售价');
    assert.match(judge('Z', 100).conflict, /SKU Z is not in the 红线价管理 list \(3 rows for this search, none with this skuId: --sku-id takes a SKU id, not an item id or a name\)/);
    assert.match(judgeRedLine({ rows: [rows[0]], complete: true, total: 1, skuId: 'Z', want: { fen: 1 } }).conflict, /\(1 row for this search, none with this skuId/);
    assert.equal(judgeRedLine({ rows: [], complete: true, total: 0, skuId: 'Z', want: { fen: 1 } }).conflict, 'SKU Z is not in the 红线价管理 list (0 rows for this search)');
    assert.match(judge('Z', 100, { complete: false }).conflict, /not read whole \(3 of 3\)/);
    assert.equal(judge('A', 4000, { complete: false }).change.fen, 4000, 'found is found, whole or not');
});

test('judgeWarning: off needs the SKU in the risk list (already in the 免预警 list → at desired), on needs it in the 免预警 list (in the risk list and the other read whole → at desired); a SKU in both lists or in neither is a conflict', () => {
    const f = (found, complete = true) => ({ found, complete });
    const j = (want, muted, active) => judgeWarning({ want, muted, active });
    assert.deepEqual(j('off', f(false), f(true)), { change: { remind: 0 }, before: { warning: 'on' } });
    assert.deepEqual(j('off', f(true), f(false)), { atDesired: true });
    assert.deepEqual(j('off', f(true, false), f(false, false)), { atDesired: true }, 'found is found');
    assert.match(j('off', f(false), f(false)).conflict, /not in the risk list \(read whole\)/);
    assert.match(j('off', f(false, false), f(false, false)).conflict, /\(not read whole\)/);
    assert.match(j('off', f(true), f(true)).conflict, /in both the risk list and the 免预警 list/);
    assert.deepEqual(j('on', f(true), f(false)), { change: { remind: 1 }, before: { warning: 'off' } });
    assert.deepEqual(j('on', f(false), f(true)), { atDesired: true });
    assert.match(j('on', f(false, false), f(true)).conflict, /could not be read whole/);
    assert.match(j('on', f(false), f(false)).conflict, /neither the 免预警 list \(read whole\) nor the risk list/);
    assert.match(j('on', f(false, false), f(false)).conflict, /\(not read whole\)/);
    assert.match(j('on', f(true), f(true)).conflict, /in both/);
    assert.deepEqual([observedWarning({ muted: f(true) }), observedWarning({ muted: f(false) }), observedWarning({ muted: f(false, false) }), observedWarning({ muted: f(true, false) })],
        [{ muted: true }, { muted: false }, {}, { muted: true }]);
    assert.deepEqual([observedRedLine({ skuId: 'A', redLinePrice: 1000 }), observedRedLine({ skuId: 'A', redLinePrice: null }), observedRedLine(null)], [{ redLinePrice: 1000 }, { redLinePrice: null }, {}]);
});

test('innerFailure: data.success true is no failure; false carries the platform\'s msg and the per-SKU reasons (ids and the platform\'s words only); no flag or no data is a failure the page also throws on', () => {
    assert.equal(innerFailure({ success: true }), null);
    assert.equal(innerFailure({ success: true, msg: 'x', updateSkuRedLinePriceResults: [{ skuId: 'A', reason: 'late' }] }), null, 'a true success flag is the verdict');
    assert.equal(innerFailure({ success: false, msg: '服务繁忙' }), 'the pricing service says it did not apply the request；服务繁忙');
    assert.equal(innerFailure({ success: false }), 'the pricing service says it did not apply the request');
    assert.equal(innerFailure({ success: false, msg: '  ', updateSkuRedLinePriceResults: [{ skuId: 'A', reason: '红线价格不可>售价', skuName: NAME }, { skuId: 'B' }, { reason: '无权限' }, 'x', null] }),
        'the pricing service says it did not apply the request；A: 红线价格不可>售价；B: (no reason)；?: 无权限');
    assert.doesNotMatch(innerFailure({ success: false, updateSkuRedLinePriceResults: [{ skuId: 'A', reason: 'r', skuName: NAME }] }), /SECRET/);
    assert.match(innerFailure({}), /no data\.success flag/);
    assert.match(innerFailure({ msg: 'x' }), /no data\.success flag/);
    assert.match(innerFailure({ success: 'true' }), /no data\.success flag/);
    assert.match(innerFailure(null), /no data object/);
    assert.match(innerFailure(undefined), /no data object/);
    assert.match(innerFailure([]), /no data object/);
    assert.match(innerFailure('ok'), /no data object/);
});

// ════════ the registry ════════

test('the registry holds the three writes to the page\'s request: bodies of camelCase keys, one SKU entry, a red line of whole 分 or none, remind 0 or 1; nothing a read could send; signed as promotionark', () => {
    const post = (path, body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${path}`, body: JSON.stringify(body) });
    const send = (key, id, body) => () => assertWriteRequest(post(P(key), body), id);
    const D = 'pricing.risk.lowest_discount.set';
    const R = 'pricing.risk.redline.set';
    const M = 'pricing.risk.remind.set';
    for (const body of [{ lowestDiscount: 0 }, { lowestDiscount: 1 }, { lowestDiscount: 55 }, { lowestDiscount: 99 }]) assert.equal(send('discountSave', D, body)().id, D, JSON.stringify(body));
    for (const body of [{}, { lowestDiscount: 100 }, { lowestDiscount: -1 }, { lowestDiscount: 5.5 }, { lowestDiscount: '55' }, { lowestDiscount: null }, { lowest_discount: 55 }, { lowestDiscount: 55, extra: 1 }]) {
        assert.throws(send('discountSave', D, body), refused, JSON.stringify(body));
    }
    for (const body of [{ updateRedLinePriceParams: [{ skuId: 'SKU-A', redLinePrice: 1230 }] }, { updateRedLinePriceParams: [{ skuId: 'SKU-A' }] }, { updateRedLinePriceParams: [{ redLinePrice: 1, skuId: 'a_b-1' }] }]) {
        assert.equal(send('redLineUpdate', R, body)().id, R, JSON.stringify(body));
    }
    for (const body of [
        {}, { updateRedLinePriceParams: [] }, { updateRedLinePriceParams: {} }, { updateRedLinePriceParams: 'x' }, { updateRedLinePriceParams: [{ skuId: 'A' }, { skuId: 'B' }] }, { updateRedLinePriceParams: [null] },
        { updateRedLinePriceParams: [[]] }, { updateRedLinePriceParams: [{ redLinePrice: 100 }] }, { updateRedLinePriceParams: [{ skuId: '', redLinePrice: 100 }] }, { updateRedLinePriceParams: [{ skuId: 7, redLinePrice: 100 }] },
        { updateRedLinePriceParams: [{ skuId: 'a b', redLinePrice: 100 }] }, { updateRedLinePriceParams: [{ skuId: 'A', redLinePrice: 0 }] }, { updateRedLinePriceParams: [{ skuId: 'A', redLinePrice: -1 }] },
        { updateRedLinePriceParams: [{ skuId: 'A', redLinePrice: 1.5 }] }, { updateRedLinePriceParams: [{ skuId: 'A', redLinePrice: '100' }] }, { updateRedLinePriceParams: [{ skuId: 'A', redLinePrice: null }] },
        { updateRedLinePriceParams: [{ skuId: 'A', redLinePrice: 100, originalPrice: 5 }] }, { updateRedLinePriceParams: [{ skuId: 'A', red_line_price: 100 }] }, { update_red_line_price_params: [{ skuId: 'A' }] },
        { updateRedLinePriceParams: [{ skuId: 'A' }], extra: 1 },
    ]) {
        assert.throws(send('redLineUpdate', R, body), refused, JSON.stringify(body));
    }
    for (const body of [{ riskIds: ['SKU-A'], remind: 0 }, { riskIds: ['SKU-A'], remind: 1 }]) assert.equal(send('remind', M, body)().id, M, JSON.stringify(body));
    for (const body of [
        {}, { riskIds: ['A'] }, { remind: 0 }, { riskIds: [], remind: 0 }, { riskIds: ['A', 'B'], remind: 0 }, { riskIds: 'A', remind: 0 }, { riskIds: [7], remind: 0 }, { riskIds: [''], remind: 0 },
        { riskIds: ['a b'], remind: 0 }, { riskIds: ['A'], remind: 2 }, { riskIds: ['A'], remind: '0' }, { riskIds: ['A'], remind: true }, { riskIds: ['A'], remind: null }, { risk_ids: ['A'], remind: 0 },
        { riskIds: ['A'], remind: 0, extra: 1 },
    ]) {
        assert.throws(send('remind', M, body), refused, JSON.stringify(body));
    }
    // the writes are registered under the right ids with the facts a caller reads in `xhs writes`
    for (const id of [D, R, M]) {
        const e = writeEntry(id);
        assert.deepEqual([e.method, e.risk, e.undo, e.read, e.live], ['POST', RISK.CONFIG, 'self', 'pricing-risk', null], id);
        assert.equal(typeof e.evidence, 'string');
        assert.ok(e.note.length > 20);
    }
    assert.deepEqual([writeEntry(D).keys, writeEntry(R).keys, writeEntry(M).keys], [['lowestDiscount'], ['updateRedLinePriceParams'], ['riskIds', 'remind']]);
    assert.deepEqual([writeEntry(D).path, writeEntry(R).path, writeEntry(M).path],
        ['/api/edith/pricing/risk/seller/lowest/discount/save', '/api/edith/pricing/risk/redline/price/batch/update', '/api/edith/pricing/risk/remind']);
    // a wrong method, another write's path under an id, a query: refused
    assert.throws(() => assertWriteRequest({ method: 'PUT', url: `https://ark.xiaohongshu.com${P('discountSave')}`, body: '{"lowestDiscount":55}' }, D), refused);
    assert.throws(() => assertWriteRequest(post(P('remind'), { lowestDiscount: 55 }), D), refused);
    assert.throws(() => assertWriteRequest(post(`${P('discountSave')}?x=1`, { lowestDiscount: 55 }), D), refused);
    assert.throws(() => assertWriteRequest(post(P('discountSave'), { lowestDiscount: 55 }), R), refused);
    // the reads are GET (always reads); none of the three write paths is a read POST; every path is signed as promotionark
    for (const k of ['discountGet', 'redLineQuery', 'riskList']) assert.equal(isReadRequest('GET', P(k)), true, k);
    for (const k of ['discountSave', 'redLineUpdate', 'remind']) assert.equal(isReadRequest('POST', P(k), '{}'), false, k);
    for (const k of Object.keys(RISK_PATHS)) assert.equal(profileForPath(P(k)).appId, 'promotionark', k);
});

test('the module\'s request paths are the page\'s, and the writes are not the reads', () => {
    assert.deepEqual(RISK_PATHS, {
        discountGet: 'edith:/pricing/risk/seller/lowest/discount/get',
        discountSave: 'edith:/pricing/risk/seller/lowest/discount/save',
        redLineQuery: 'edith:/pricing/risk/redline/price/query',
        redLineUpdate: 'edith:/pricing/risk/redline/price/batch/update',
        riskList: 'edith:/pricing/risk/list/v2',
        remind: 'edith:/pricing/risk/remind',
    });
    assert.deepEqual(RISK_SETTLE, { attempts: 4, delayMs: 2000 });
    assert.deepEqual(cmd.WRITE_IDS, ['pricing.risk.lowest_discount.set', 'pricing.risk.redline.set', 'pricing.risk.remind.set']);
});

// ════════ the command: previews ════════

test('previews: the exact request of each setting, nothing read, nothing sent; the remind preview already shows its undo', async () => {
    const d = await run({ 'lowest-discount': '5.5' });
    const c = await run({ 'lowest-discount': 'none' });
    const r = await run({ 'sku-id': 'SKU-A', 'red-line': '12.3' });
    const rc = await run({ 'sku-id': 'SKU-A', 'red-line': 'none' });
    const off = await run({ 'sku-id': 'SKU-R', warning: 'off' });
    const on = await run({ 'sku-id': 'SKU-R', warning: 'on' });
    for (const x of [d, c, r, rc, off, on]) assert.deepEqual([x.h.seen.length, x.r.executed, x.r.summary.overall, x.it.outcome], [0, false, 'PREVIEW_ONLY', 'PREVIEW']);
    assert.deepEqual(d.it.request, { method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/pricing/risk/seller/lowest/discount/save', headers: { 'Content-Type': 'application/json;charset=UTF-8' }, body: { lowestDiscount: 55 } });
    assert.deepEqual(c.it.request.body, { lowestDiscount: 0 });
    assert.equal(r.it.request.url, 'https://ark.xiaohongshu.com/api/edith/pricing/risk/redline/price/batch/update');
    assert.deepEqual(r.it.request.body, { updateRedLinePriceParams: [{ skuId: 'SKU-A', redLinePrice: 1230 }] });
    assert.deepEqual(rc.it.request.body, { updateRedLinePriceParams: [{ skuId: 'SKU-A' }] });
    assert.equal(off.it.request.url, 'https://ark.xiaohongshu.com/api/edith/pricing/risk/remind');
    assert.deepEqual(off.it.request.body, { riskIds: ['SKU-R'], remind: 0 });
    assert.deepEqual(on.it.request.body, { riskIds: ['SKU-R'], remind: 1 });
    assert.deepEqual([d.r.write.id, r.r.write.id, off.r.write.id], ['pricing.risk.lowest_discount.set', 'pricing.risk.redline.set', 'pricing.risk.remind.set']);
    assert.deepEqual([d.r.write.risk, d.r.write.undo, d.r.write.validatedLive], ['config', 'self', false]);
    assert.deepEqual([d.r.setting, d.r.discount, c.r.clear, r.r.redLine, rc.r.clear, off.r.warning, off.r.remind, on.r.remind], ['lowest-discount', '5.5', true, '12.30', true, 'off', 0, 1]);
    assert.equal('undo' in d.it, false, 'the old discount is not known before it is read');
    assert.equal('undo' in r.it, false);
    assert.equal(off.it.undo, 'xhs pricing-risk-set --sku-id SKU-R --warning on --execute');
    assert.equal(on.it.undo, 'xhs pricing-risk-set --sku-id SKU-R --warning off --execute');
    // every request the previews show is a registered write request
    for (const x of [d, c, r, rc, off, on]) {
        const q = { method: x.it.request.method, url: x.it.request.url, body: JSON.stringify(x.it.request.body) };
        assert.equal(assertWriteRequest(q, x.r.write.id).id, x.r.write.id);
    }
});

// ════════ the command: --lowest-discount ════════

test('discount: the discount is read, ONE POST as the page sends it, the discount is read again → VERIFIED_SUCCESS; the undo is the old value; the units are in the header', async () => {
    const { r, it, h, st, out } = await run({ 'lowest-discount': '5.5', execute: true }, { discount: 80 });
    assert.deepEqual(seq(h), ['GET seller/lowest/discount/get', 'POST seller/lowest/discount/save', 'GET seller/lowest/discount/get']);
    assert.equal(h.seen[1].rawBody, '{"lowestDiscount":55}');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, st.discount, r.summary.overall], ['VERIFIED_SUCCESS', 0, 1, 55, 'VERIFIED']);
    assert.deepEqual(it.readBack.matched, ['lowestDiscount']);
    assert.deepEqual(it.state, { lowestDiscount: { before: 80, after: 55, unit: '折 × 10 (0 = not set)' } });
    assert.equal(it.undo, 'xhs pricing-risk-set --lowest-discount 8.0 --execute');
    assert.deepEqual(it.answer, { code: 0, success: true, message: '成功', ok: true, dataKeys: ['msg', 'success'] });
    assert.deepEqual([r.units.wire, r.setting, r.discount], ['折 × 10 (whole number; 0 = not set)', 'lowest-discount', '5.5']);
    assert.equal('recheck' in it, false, 'a clean row has no recheck');
});

test('discount: a shop with no discount (0) gets one; the undo is to clear (--lowest-discount none)', async () => {
    const { it, st } = await run({ 'lowest-discount': '9.9', execute: true }, { discount: 0 });
    assert.deepEqual([it.outcome, st.discount], ['VERIFIED_SUCCESS', 99]);
    assert.equal(it.undo, 'xhs pricing-risk-set --lowest-discount none --execute');
    assert.deepEqual(it.state.lowestDiscount, { before: 0, after: 99, unit: '折 × 10 (0 = not set)' });
});

test('discount: none saves 0 (the page\'s emptied input) and reads back as not set → VERIFIED_SUCCESS; the undo writes the old discount', async () => {
    const { r, it, h, st } = await run({ 'lowest-discount': 'none', execute: true }, { discount: 55 });
    assert.equal(h.seen[1].rawBody, '{"lowestDiscount":0}');
    assert.deepEqual([it.outcome, st.discount, it.undo], ['VERIFIED_SUCCESS', 0, 'xhs pricing-risk-set --lowest-discount 5.5 --execute']);
    assert.deepEqual(it.readBack.matched, ['lowestDiscount']);
    assert.equal(r.items.length, 1);
});

test('discount: a discount outside the page\'s 0.1 – 9.9 (set elsewhere) is read as it is and replaced; there is no command that puts it back, so the row gives no undo', async () => {
    const { it, st } = await run({ 'lowest-discount': '5.5', execute: true }, { discount: 120 });
    assert.deepEqual([it.outcome, st.discount, it.state.lowestDiscount.before], ['VERIFIED_SUCCESS', 55, 120]);
    assert.equal('undo' in it, false);
});

test('discount: already the discount → NO_CHANGE_NEEDED, nothing written (and none on a shop with none)', async () => {
    const same = await run({ 'lowest-discount': '5.5', execute: true }, { discount: 55 });
    assert.deepEqual([same.it.outcome, same.st.writes.length, same.h.seen.length, same.out.exitCode, same.r.summary.overall], ['NO_CHANGE_NEEDED', 0, 1, 0, 'NO_CHANGE']);
    const none = await run({ 'lowest-discount': 'none', execute: true }, { discount: 0 });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('discount: a platform that says ok and applies nothing → ACCEPTED_UNVERIFIED with both values and the recheck; the write is sent once and the read-back waits and repeats', async () => {
    const { it, st, h, out } = await run({ 'lowest-discount': '5.5', execute: true }, { discount: 80, ignore: true });
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched, [{ field: 'lowestDiscount', requested: 55, observed: 80 }]);
    assert.deepEqual([st.writes.length, out.exitCode, it.readBack.reads, h.sleeps.length], [1, 1, 5, 4]);
    assert.match(it.recheck, /xhs probe --path edith:\/pricing\/risk\/seller\/lowest\/discount\/get --execute/);
    assert.match(it.detail, /read back differently: lowestDiscount/);
});

test('discount: the read-back lags the write (the old value for two reads) → read again with a wait until it shows the new value → VERIFIED_SUCCESS; the POST is sent once', async () => {
    const { it, st, h } = await run({ 'lowest-discount': '5.5', execute: true }, { discount: 80, lag: 2 });
    assert.deepEqual([it.outcome, st.writes.length, it.readBack.reads, h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
});

test('discount: data.success false is the platform\'s no — read back all the same: not applied → FAILED with its words (no undo); applied anyway → OBSERVED_DESIRED_STATE', async () => {
    const no = await run({ 'lowest-discount': '5.5', execute: true }, { discount: 80, innerFail: '参数错误' });
    assert.equal(no.it.outcome, 'FAILED');
    assert.match(no.it.detail, /refused the object: the pricing service says it did not apply the request；参数错误; the read-back shows the requested state was not reached/);
    assert.equal('undo' in no.it, false, 'nothing changed: no way back is offered');
    assert.equal(no.out.exitCode, 1);
    assert.deepEqual([no.it.readBack.reads, no.h.seen.filter((x) => x.method === 'GET').length], [5, 6], 'read before, then the read-back repeated while it is not at the requested state');
    // the platform says no in data.success yet the discount is what was asked (a failure row is not proof that nothing changed)
    const p = platform({ discount: 80 });
    const h = harness((r) => { const x = p.handler(r); if (r.pathname === P('discountSave')) { p.st.discount = r.body.lowestDiscount; return ok({ success: false, msg: 'busy' }); } return x; });
    const out = await cmd.run({ 'lowest-discount': '5.5', execute: true }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(out.result.items[0].detail, /the failure rows do not mean nothing changed/);
    assert.equal(out.result.items[0].undo, 'xhs pricing-risk-set --lowest-discount 8.0 --execute');
});

test('discount: an answer with no data.success at all is the page\'s failure too (read back; applied → OBSERVED_DESIRED_STATE); an outer no is FAILED and is not read back', async () => {
    const p = platform({ discount: 80 });
    const h = harness((r) => { const x = p.handler(r); if (r.pathname === P('discountSave')) return ok({}); return x; });
    const out = await cmd.run({ 'lowest-discount': '5.5', execute: true }, h.ctx);
    assert.equal(out.result.items[0].outcome, 'OBSERVED_DESIRED_STATE', 'the simulated platform applied it');
    assert.match(out.result.items[0].detail, /no data\.success flag/);
    const no = await run({ 'lowest-discount': '5.5', execute: true }, { discount: 80, answer: { code: -1, success: false, msg: '无权限' } });
    assert.deepEqual([no.it.outcome, no.out.exitCode], ['FAILED', 1]);
    assert.match(no.it.detail, /the platform said no: 无权限/);
    assert.equal(no.h.seen.filter((x) => x.method === 'GET').length, 1, 'no read-back after an outer refusal');
});

test('discount: an answer that is not what the page reads stops before anything is sent (SCHEMA_MISMATCH → FAILED, not sent)', async () => {
    for (const discountData of [{}, { lowestDiscount: null }, null, { lowestDiscount: 'x' }, { lowestDiscount: 5.5 }]) {
        const { it, st, h } = await run({ 'lowest-discount': '5.5', execute: true }, { discountData });
        assert.deepEqual([it.outcome, it.notSent, st.writes.length, h.seen.length], ['FAILED', true, 0, 1], JSON.stringify(discountData));
        assert.match(it.detail, /not sent: the current state could not be read/);
    }
});

// ════════ the command: --red-line ════════

test('red line: the SKU\'s row is found by id, ONE POST as the row\'s modal sends it ({skuId, redLinePrice} in 分), the row is read again → VERIFIED_SUCCESS; the undo is the old red line', async () => {
    const { r, it, h, st, out } = await run({ 'sku-id': 'SKU-B', 'red-line': '45.5', execute: true });
    assert.deepEqual(seq(h), ['GET redline/price/query?pageNo=1&pageSize=10&keyword=SKU-B', 'POST redline/price/batch/update', 'GET redline/price/query?pageNo=1&pageSize=10&keyword=SKU-B']);
    assert.equal(h.seen[1].rawBody, '{"updateRedLinePriceParams":[{"skuId":"SKU-B","redLinePrice":4550}]}');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, st.skus.find((s) => s.skuId === 'SKU-B').redLinePrice, it.targetId], ['VERIFIED_SUCCESS', 0, 1, 4550, 'SKU-B']);
    assert.deepEqual(it.readBack.matched, ['redLinePrice']);
    assert.deepEqual(it.state, { redLinePrice: { before: 3000, after: 4550, unit: '分 (null = no manual red line)' } });
    assert.equal(it.undo, 'xhs pricing-risk-set --sku-id SKU-B --red-line 30.00 --execute');
    assert.deepEqual([r.skuId, r.redLine], ['SKU-B', '45.50']);
    assert.equal(ALL(r).includes('SECRET'), false, 'no SKU name or picture in the result');
    assert.equal(ALL(r).includes('picture-marker'), false);
});

test('red line: a SKU with none gets one (the undo clears); a red line equal to the 售价 is allowed (the page: only > is refused)', async () => {
    const { it, st } = await run({ 'sku-id': 'SKU-A', 'red-line': '50', execute: true });
    assert.deepEqual([it.outcome, st.skus.find((s) => s.skuId === 'SKU-A').redLinePrice], ['VERIFIED_SUCCESS', 5000]);
    assert.equal(it.undo, 'xhs pricing-risk-set --sku-id SKU-A --red-line none --execute');
    assert.deepEqual(it.state.redLinePrice, { before: null, after: 5000, unit: '分 (null = no manual red line)' });
});

test('red line: none sends the entry without redLinePrice (the page\'s emptied input) and reads back as none → VERIFIED_SUCCESS; the undo puts the old red line back', async () => {
    const { it, h, st } = await run({ 'sku-id': 'SKU-B', 'red-line': 'none', execute: true });
    assert.equal(h.seen[1].rawBody, '{"updateRedLinePriceParams":[{"skuId":"SKU-B"}]}');
    assert.deepEqual([it.outcome, st.skus.find((s) => s.skuId === 'SKU-B').redLinePrice, it.undo], ['VERIFIED_SUCCESS', undefined, 'xhs pricing-risk-set --sku-id SKU-B --red-line 30.00 --execute']);
    assert.deepEqual(it.state.redLinePrice, { before: 3000, after: null, unit: '分 (null = no manual red line)' });
});

test('red line: a platform that answers ok and does not clear it → ACCEPTED_UNVERIFIED (the clearing of the 市场价 did the same on 2026-10-09); the read-back reports both values', async () => {
    const { it, st, out } = await run({ 'sku-id': 'SKU-B', 'red-line': 'none', execute: true }, { clearIgnored: true });
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched, [{ field: 'redLinePrice', requested: null, observed: 3000 }]);
    assert.deepEqual([st.writes.length, out.exitCode, it.readBack.reads], [1, 1, 5]);
    assert.match(it.recheck, /xhs probe --path edith:\/pricing\/risk\/redline\/price\/query --query '\{"pageNo":1,"pageSize":10,"keyword":"SKU-B"\}' --execute/);
});

test('red line: already the red line → NO_CHANGE_NEEDED; clearing a SKU with none → NO_CHANGE_NEEDED; nothing is written', async () => {
    const same = await run({ 'sku-id': 'SKU-B', 'red-line': '30', execute: true });
    assert.deepEqual([same.it.outcome, same.st.writes.length, same.h.seen.length], ['NO_CHANGE_NEEDED', 0, 1]);
    const none = await run({ 'sku-id': 'SKU-A', 'red-line': 'none', execute: true });
    assert.deepEqual([none.it.outcome, none.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('red line: refused before sending (STATE_CONFLICT) — above the SKU\'s 售价 (the page: 红线价格不可>售价), a SKU that is not in the list, a 售价 that cannot be read; nothing is written', async () => {
    const high = await run({ 'sku-id': 'SKU-A', 'red-line': '50.01', execute: true });
    assert.deepEqual([high.it.outcome, high.st.writes.length, high.out.exitCode], ['STATE_CONFLICT', 0, 1]);
    assert.match(high.it.detail, /红线价格不可>售价: 50\.01 元 is above the SKU's 售价 50\.00 元/);
    const gone = await run({ 'sku-id': 'SKU-NOPE', 'red-line': '1', execute: true });
    assert.deepEqual([gone.it.outcome, gone.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(gone.it.detail, /SKU SKU-NOPE is not in the 红线价管理 list \(0 rows for this search\)/);
    const unreadable = await run({ 'sku-id': 'SKU-A', 'red-line': '1', execute: true }, { skus: [['SKU-A', undefined, undefined]] });
    assert.equal(unreadable.it.outcome, 'STATE_CONFLICT');
    assert.match(unreadable.it.detail, /售价 is not readable/);
    const clearUnreadable = await run({ 'sku-id': 'SKU-A', 'red-line': 'none', execute: true }, { skus: [['SKU-A', undefined, 100]] });
    assert.equal(clearUnreadable.it.outcome, 'VERIFIED_SUCCESS', 'clearing needs no 售价');
});

test('red line: a platform that ignores the keyword answers the whole list — the pages are read until the SKU is found; one that cannot be read whole is not guessed on', async () => {
    const many = Array.from({ length: 25 }, (_, i) => [`SKU-${String(i).padStart(2, '0')}`, 1000, undefined]);
    const { it, h, st } = await run({ 'sku-id': 'SKU-23', 'red-line': '5', execute: true }, { skus: many, keywordWorks: false });
    assert.deepEqual([it.outcome, st.writes.length], ['VERIFIED_SUCCESS', 1]);
    const gets = seq(h).filter((x) => x.startsWith('GET'));
    assert.deepEqual(gets.slice(0, 3), ['GET redline/price/query?pageNo=1&pageSize=10&keyword=SKU-23', 'GET redline/price/query?pageNo=2&pageSize=10&keyword=SKU-23', 'GET redline/price/query?pageNo=3&pageSize=10&keyword=SKU-23']);
    const huge = Array.from({ length: 250 }, (_, i) => [`SKU-${String(i).padStart(3, '0')}`, 1000, undefined]);
    const lost = await run({ 'sku-id': 'SKU-249', 'red-line': '5', execute: true }, { skus: huge, keywordWorks: false });
    assert.deepEqual([lost.it.outcome, lost.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(lost.it.detail, /not read whole \(200 of 250\)/);
    assert.equal(lost.h.seen.length, MAX_PAGES);
});

test('red line: an inner no (data.success false with the per-SKU reasons) is read back and reported with the platform\'s words — FAILED when the red line is not what was asked', async () => {
    const { it, st, out } = await run({ 'sku-id': 'SKU-A', 'red-line': '10', execute: true }, { innerFail: '设置失败' });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['FAILED', 1, 1]);
    assert.match(it.detail, /the pricing service says it did not apply the request；设置失败; the read-back shows the requested state was not reached/);
    assert.equal('undo' in it, false);
    // the reasons per SKU are the page's message ("规格ID x: reason"): ids and words only
    const p = platform();
    const h = harness((r) => { const x = p.handler(r); if (r.pathname === P('redLineUpdate')) return ok({ success: false, updateSkuRedLinePriceResults: [{ skuId: 'SKU-A', reason: '红线价格不可>售价', skuName: NAME }] }); return x; });
    const o = await cmd.run({ 'sku-id': 'SKU-A', 'red-line': '10', execute: true }, h.ctx);
    assert.match(o.result.items[0].detail, /SKU-A: 红线价格不可>售价/);
    assert.equal(JSON.stringify(o.result).includes('SECRET'), false);
});

test('red line: the read-back lags (the old red line for two reads) → read again with a wait → VERIFIED_SUCCESS; the SKU vanishing from the list after the write leaves it unverified', async () => {
    const { it, h, st } = await run({ 'sku-id': 'SKU-A', 'red-line': '10', execute: true }, { lag: 2 });
    assert.deepEqual([it.outcome, st.writes.length, it.readBack.reads, h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const p = platform();
    let writes = 0;
    const gone = harness((r) => {
        if (r.pathname === P('redLineUpdate')) writes += 1;
        if (writes > 0 && r.pathname === P('redLineQuery')) return ok({ totalCount: 0, redLinePrices: [] });
        return p.handler(r);
    });
    const out = await cmd.run({ 'sku-id': 'SKU-A', 'red-line': '10', execute: true }, gone.ctx);
    assert.equal(out.result.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(out.result.items[0].readBack.unverified, ['redLinePrice']);
});

// ════════ the command: --warning ════════

test('warning off: both lists are read for the SKU, ONE POST {riskIds: [skuId], remind: 0}, the 免预警 list is read again and has it → VERIFIED_SUCCESS; the undo is --warning on', async () => {
    const { r, it, h, st, out } = await run({ 'sku-id': 'SKU-A', warning: 'off', execute: true });
    assert.deepEqual(seq(h), [
        'GET list/v2?riskScene=1&pageNo=1&pageSize=10&keywordType=1&keyword=SKU-A&remindType=0',
        'GET list/v2?riskScene=1&pageNo=1&pageSize=10&keywordType=1&keyword=SKU-A&remindType=1',
        'POST remind',
        'GET list/v2?riskScene=1&pageNo=1&pageSize=10&keywordType=1&keyword=SKU-A&remindType=0',
    ]);
    assert.equal(h.seen[2].rawBody, '{"riskIds":["SKU-A"],"remind":0}');
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, st.muted, st.active, it.targetId], ['VERIFIED_SUCCESS', 0, 1, ['SKU-M', 'SKU-A'], ['SKU-B'], 'SKU-A']);
    assert.deepEqual(it.readBack.matched, ['muted']);
    assert.deepEqual(it.state, { warning: { before: 'on', after: 'off' } });
    assert.equal(it.undo, 'xhs pricing-risk-set --sku-id SKU-A --warning on --execute');
    assert.deepEqual([r.warning, r.remind, r.skuId], ['off', 0, 'SKU-A']);
    assert.equal(ALL(r).includes('SECRET'), false);
});

test('warning on: the SKU in the 免预警 list is restored: ONE POST {riskIds: [skuId], remind: 1}, then it is gone from the 免预警 list (the read was whole) → VERIFIED_SUCCESS', async () => {
    const { it, h, st } = await run({ 'sku-id': 'SKU-M', warning: 'on', execute: true });
    assert.equal(h.seen[2].rawBody, '{"riskIds":["SKU-M"],"remind":1}');
    assert.deepEqual([it.outcome, st.muted, st.active], ['VERIFIED_SUCCESS', [], ['SKU-A', 'SKU-B', 'SKU-M']]);
    assert.deepEqual(it.readBack.matched, ['muted']);
    assert.deepEqual(it.state, { warning: { before: 'off', after: 'on' } });
    assert.equal(it.undo, 'xhs pricing-risk-set --sku-id SKU-M --warning off --execute');
});

test('warning: already so → NO_CHANGE_NEEDED and nothing is written (off for a SKU in the 免预警 list; on for a SKU in the risk list)', async () => {
    const off = await run({ 'sku-id': 'SKU-M', warning: 'off', execute: true });
    assert.deepEqual([off.it.outcome, off.st.writes.length, off.h.seen.length, off.out.exitCode], ['NO_CHANGE_NEEDED', 0, 2, 0]);
    const on = await run({ 'sku-id': 'SKU-B', warning: 'on', execute: true });
    assert.deepEqual([on.it.outcome, on.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
});

test('warning: refused before sending (STATE_CONFLICT) — a SKU in neither list (the page offers the action on a row of a list only), in both lists, or a list that was not read whole', async () => {
    const off = await run({ 'sku-id': 'SKU-C', warning: 'off', execute: true });
    assert.deepEqual([off.it.outcome, off.st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(off.it.detail, /the SKU is not in the risk list \(read whole\)/);
    const on = await run({ 'sku-id': 'SKU-C', warning: 'on', execute: true });
    assert.equal(on.it.outcome, 'STATE_CONFLICT');
    assert.match(on.it.detail, /neither the 免预警 list \(read whole\) nor the risk list/);
    const both = await run({ 'sku-id': 'SKU-A', warning: 'off', execute: true }, { active: ['SKU-A'], muted: ['SKU-A'] });
    assert.equal(both.it.outcome, 'STATE_CONFLICT');
    assert.match(both.it.detail, /in both the risk list and the 免预警 list/);
    // a platform that ignores the keyword and has more rows than can be read: the SKU is not found and it is not said that it is absent
    const huge = Array.from({ length: 250 }, (_, i) => `SKU-${String(i).padStart(3, '0')}`);
    const lost = await run({ 'sku-id': 'SKU-249', warning: 'on', execute: true }, { active: [], muted: huge, keywordWorks: false });
    assert.equal(lost.it.outcome, 'STATE_CONFLICT');
    assert.match(lost.it.detail, /neither the 免预警 list \(not read whole\) nor the risk list/);
    assert.equal(lost.st.writes.length, 0);
});

test('warning: a platform that says ok and does not move the SKU → ACCEPTED_UNVERIFIED with both values; the write is sent once; the recheck names the two lists', async () => {
    const { it, st, h, out } = await run({ 'sku-id': 'SKU-A', warning: 'off', execute: true }, { ignore: true });
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched, [{ field: 'muted', requested: true, observed: false }]);
    assert.deepEqual([st.writes.length, out.exitCode, it.readBack.reads, h.sleeps.length], [1, 1, 5, 4]);
    assert.match(it.recheck, /xhs pricing-risk --scene 1 --remind-type 0 --all/);
    assert.match(it.recheck, /xhs pricing-risk --scene 1 --all/);
});

test('warning: the lists lag the write (the old lists for two reads) → read again with a wait → VERIFIED_SUCCESS; an inner no is read back (not applied → FAILED, no undo)', async () => {
    const lag = await run({ 'sku-id': 'SKU-A', warning: 'off', execute: true }, { lag: 2 });
    assert.deepEqual([lag.it.outcome, lag.st.writes.length, lag.it.readBack.reads, lag.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const no = await run({ 'sku-id': 'SKU-A', warning: 'off', execute: true }, { innerFail: '商品不在风险列表' });
    assert.equal(no.it.outcome, 'FAILED');
    assert.match(no.it.detail, /商品不在风险列表/);
    assert.equal('undo' in no.it, false);
    const outer = await run({ 'sku-id': 'SKU-A', warning: 'off', execute: true }, { answer: { code: -1, success: false, msg: '系统繁忙' } });
    assert.deepEqual([outer.it.outcome, outer.out.exitCode], ['FAILED', 1]);
});

// ════════ the command: usage, transport, signing, the CLI ════════

test('usage is checked before anything is read or sent: exactly one setting, --sku-id where it belongs, values the page would refuse; a write never goes over direct HTTP', async () => {
    const bad = [
        {}, { execute: true }, { 'sku-id': 'SKU-A' },
        { 'lowest-discount': '5.5', warning: 'off', 'sku-id': 'SKU-A' }, { 'lowest-discount': '5.5', 'red-line': '1', 'sku-id': 'SKU-A' }, { 'red-line': '1', warning: 'on', 'sku-id': 'SKU-A' },
        { 'lowest-discount': '5.5', 'sku-id': 'SKU-A' },
        { 'red-line': '1' }, { warning: 'off' }, { 'red-line': '1', 'sku-id': '' }, { warning: 'off', 'sku-id': 'a b' },
        { 'lowest-discount': '5.5', site: '' }, { 'lowest-discount': '5.5', site: 'nope' },
        { 'lowest-discount': '0' }, { 'lowest-discount': '10' }, { 'lowest-discount': '5.55' }, { 'lowest-discount': '' }, { 'lowest-discount': 'abc' },
        { 'sku-id': 'SKU-A', 'red-line': '0' }, { 'sku-id': 'SKU-A', 'red-line': '1.234' }, { 'sku-id': 'SKU-A', 'red-line': '-1' }, { 'sku-id': 'SKU-A', 'red-line': '' },
        { 'sku-id': 'SKU-A', warning: 'maybe' }, { 'sku-id': 'SKU-A', warning: '' }, { 'sku-id': 'SKU-A', warning: '0' },
    ];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    for (const opts of [{ 'lowest-discount': '5.5', site: '' }, { 'lowest-discount': '5.5', site: 'nope' }, { 'sku-id': 'SKU-A', warning: 'off', site: '' }]) {
        await assert.rejects(() => cmd.run(opts, harness(() => { throw new Error('nothing should be sent'); }).ctx), usage, `a preview of ${JSON.stringify(opts)}`);
    }
    for (const opts of [{ 'lowest-discount': '5.5' }, { 'sku-id': 'SKU-A', 'red-line': '1' }, { 'sku-id': 'SKU-A', warning: 'off' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true, transport: 'http' }, h.ctx), usage, JSON.stringify(opts));
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
        const env = harness(() => { throw new Error('nothing should be sent'); });
        env.ctx.env = { XHS_TRANSPORT: 'http' };
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, env.ctx), usage, `${JSON.stringify(opts)} via XHS_TRANSPORT`);
        assert.equal(env.seen.length, 0);
    }
});

test('every request of the command, reads and the write, is made as promotionark — the application of the page, which signs X-s / X-t and sends no X-S-Common', async () => {
    for (const opts of [{ 'lowest-discount': '5.5' }, { 'sku-id': 'SKU-A', 'red-line': '10' }, { 'sku-id': 'SKU-A', warning: 'off' }]) {
        const p = platform();
        const h = harness(p.handler);
        const apps = [];
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => {
            const t = make(...a);
            const request = t.request.bind(t);
            t.request = (r, o) => { apps.push(o?.app); return request(r, o); };
            return t;
        };
        const out = await cmd.run({ ...opts, execute: true }, h.ctx);
        assert.equal(out.result.items[0].outcome, 'VERIFIED_SUCCESS', JSON.stringify(opts));
        assert.ok(apps.length >= 3);
        assert.deepEqual([...new Set(apps)], ['promotionark'], JSON.stringify(opts));
    }
});

test('the announcement on stderr says what is read and sent; clearing says it has not been run on the real platform', async () => {
    const a = harness(platform().handler);
    await cmd.run({ 'lowest-discount': '5.5', execute: true }, a.ctx);
    assert.deepEqual(a.notes, ['[WRITE] the shop-wide lowest discount read, one POST seller/lowest/discount/save, the discount read again']);
    const c = harness(platform({ discount: 55 }).handler);
    await cmd.run({ 'lowest-discount': 'none', execute: true }, c.ctx);
    assert.match(c.notes[0], /\(clearing saves 0, the page's emptied input; it has not been run on the real platform/);
    const r = harness(platform().handler);
    await cmd.run({ 'sku-id': 'SKU-B', 'red-line': 'none', execute: true }, r.ctx);
    assert.match(r.notes[0], /clearing is an entry without redLinePrice/);
    const w = harness(platform().handler);
    await cmd.run({ 'sku-id': 'SKU-A', warning: 'off', execute: true }, w.ctx);
    assert.equal(w.notes[0], '[WRITE] the risk list and the 免预警 list read for the SKU, one POST risk/remind with that SKU alone, the 免预警 list read again');
});

test('through the CLI: bad options exit 2 without touching the browser; the previews need no browser; the command is listed and its help says what it is', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['pricing-risk-set'], ['pricing-risk-set', '--lowest-discount', '10'], ['pricing-risk-set', '--red-line', '1'], ['pricing-risk-set', '--sku-id', 'SKU-A', '--warning', 'maybe'],
            ['pricing-risk-set', '--lowest-discount', '5', '--warning', 'off', '--sku-id', 'S'], ['pricing-risk-set', '--lowest-discount', '5', '--execute', '--transport', 'http']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['pricing-risk-set', '--sku-id', 'SKU-A', '--warning', 'off'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { riskIds: ['SKU-A'], remind: 0 });
        assert.equal(chrome.count(), 0);
        const list = (await cli(['--help'], {})).stdout;
        assert.match(list, /\n  pricing-risk-set /);
        const help = (await cli(['pricing-risk-set', '--help'], {})).stdout;
        assert.match(help, /only move risk warnings/);
        assert.match(help, /--lowest-discount/);
        assert.match(help, /has not been run on the real platform/);
    } finally { await chrome.close(); }
});

// `compass home-rank`: the shop's own standing in its industry category — the 罗盘 首页 店铺排行 widget ("7日店铺排行 第 N 名", CP-01; it links to the 店铺榜 of CP-15). Read only.
//
// The request (grade A for the method, path, query keys, headers and the answer's shape — two page captures of 2026-09-28 have it, the home page's and the transaction app's
// "business-part" page's, which shows the same widget (transaction/static/js/async/5680.062efbc4.js calls the same function with the same two keys): one request each, the
// same keys, headers and answer shape — and B for the two values, which this project's capture reader does not print): GET /compass_api/shop/common/homepage/shop_rank with
// is_promotion and use_new_rank, in that order, and the headers
// x-e2e-platform: compass and Agw-Js-Conv: str (both on the captured request). The page's code (compass/shop_home/static/js/async/shop_home.cb4bfbe2.js @107611) sends
// `(0,eu.p2M)({ is_promotion: <the home page's date type is 大促 (100)>, use_new_rank: true })` — p2M is shop_rank in compass/shop_home/static/js/7040.0167ca56.js, through the wrapper
// that adds x-e2e-platform; the home page's own requests were captured on 实时 (date_type 1: core-index.mjs), so is_promotion is
// false. With is_promotion true the page reads a second module (promotion_rank: whether the shop has signed up for the promotion, its promotion rank and rank change); that was never
// requested or seen, so it is not offered.
//
// Answer contract (one capture): data.module_data.shop_rank = { compass_general_multi_index_card_value: { basic_meta: [{ index_name } × 5], data: [ { pay_index_rank: { index_value:
// { value { unit, value }, last_period_change { unit, value } } }, product_card_pay_index_rank / live_pay_index_rank / video_pay_index_rank / artc_video_pay_index_rank: { index_value:
// { value } } } ], extra: { rank_industry_id, rank_cate_id }, meta: [] }, data_type }. The card is checked like every 罗盘 card (common.mjs cardOf: one item, basic_meta naming exactly
// its keys); the five ranks are required (all five were in the capture). What the page shows: pay_index_rank as "7日店铺排行 第 N 名" with the hover text 「排行统计的是店铺在行业类目下
// 的用户支付金额排名值，无关商家层级」 (the rank of the shop's user payment amount within its industry category, whatever the merchant tier), last_period_change as 上升 / 下降 N 名
// (positive: the page offers 「看看我超过谁」, i.e. moved up), the four carrier ranks as 商品卡 / 直播 / 短视频 / 图文 (the page's own labels), and it hands rank_industry_id and
// rank_cate_id to its 店铺榜 link (/shop/chance/rank-shop?industry_id=…&cate_id_list=…). A rank cell with unit 6 (the platform's "no value") is null, never a number, whatever
// sits beside it (its value is not checked, as rank-shop-benchmark.mjs does). The page shows the block 「7日店铺排行 第 N 名」 (with the change and, on hover, the carrier ranks)
// only when pay_index_rank's value is truthy (shop_home.cb4bfbe2.js @112658, the non-promotion branch): a rank of 0 is no rank to it — it shows the link 「查看同行榜单」
// alone — so the shop's rank 0 is null here too. A carrier rank of 0 stays 0: the page formats those cells as numbers (its eq formatter, 2801.48f53c9f.js) and shows 「0名」.
//
// Not seen: is_promotion true, a rank with no value, a shop without a rank, the two extra ids' exact format (they are passed on as the platform's text). HTTP form: not yet checked
// (three other home page reads were refused over HTTP on 2026-09-29: content, settlement-summary, trend; core-index answered).

import { APP_HEADERS, UNITS, cardOf, moduleOf } from './common.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needObject, runRead } from './analysis-common.mjs';
import { nameOf } from './market-common.mjs';

export const PATH = '/compass_api/shop/common/homepage/shop_rank';
const WHAT = '罗盘首页店铺排行';
/** The carrier ranks with the page's own labels, in the page's order. */
export const CARRIERS = Object.freeze([
    ['product_card_pay_index_rank', '商品卡'], ['live_pay_index_rank', '直播'], ['video_pay_index_rank', '短视频'], ['artc_video_pay_index_rank', '图文'],
].map(Object.freeze));

export const options = { ...READ_OPTIONS };

export const help = `dy compass home-rank — 罗盘 首页 店铺排行: the shop's 7-day rank in its industry category and its rank on each carrier (read only)

${READ_HELP}
One request, the home page's own: GET ${PATH}?is_promotion=false&use_new_rank=true (is_promotion is true on the page only when its date picker is on 大促; that
mode was never seen and is not offered). The request carries no date: the page calls the figure 「7日店铺排行」.
Result: rank (the shop's rank: the page's hover text says it ranks the shop's user payment amount within its industry category, whatever the merchant tier), rankChange (the
platform's last_period_change: positive = moved up, the page then offers 「看看我超过谁」), carriers [{ carrier, label (商品卡 / 直播 / 短视频 / 图文, the page's words), rank }],
industryId and categoryIds (the platform's rank_industry_id and rank_cate_id as text: the page passes them to its 店铺榜 link as industry_id and cate_id_list), and each
rank's unit / unitCode as sent. A rank with no value (unit 6) is null, never a number. The shop's rank 0 is null as well: the page shows no 「第 N 名」 for it (nor the
change and carrier ranks, which sit in the same block) and offers 「查看同行榜单」; a carrier rank of 0 stays 0, as the page prints it. A missing rank, card or id is
SCHEMA_MISMATCH (exit 1), never "no rank".
Not verified: the page's display, the 大促 mode, a shop without a rank, the format of the two ids, the HTTP form (three other home page reads were refused over HTTP).
`;

/**
 * A rank cell { unit, value } as { value, unit, unitCode }: unit 6 is no value, whatever sits beside it (not checked); otherwise a value must be a whole number of 0 or more.
 * `zeroIsNone`: the shop's own rank, where the page reads 0 as no rank (see the header).
 */
function rankCell(x, what, { zeroIsNone = false } = {}) {
    if (!isObject(x)) throw mismatch(what, 'the rank cell is not an object');
    if (typeof x.unit !== 'number' || !Number.isInteger(x.unit)) throw mismatch(what, 'the rank cell has no numeric unit');
    const unit = nameOf(UNITS, x.unit);
    if (x.unit === 6) return { value: null, unit, unitCode: x.unit };
    if (x.value !== undefined && x.value !== null && (typeof x.value !== 'number' || !Number.isSafeInteger(x.value) || x.value < 0)) throw mismatch(what, 'the rank is not a whole number');
    return { value: typeof x.value !== 'number' || (zeroIsNone && x.value === 0) ? null : x.value, unit, unitCode: x.unit };
}

/** A change cell: a signed whole number (rank places), null for unit 6 (whatever sits beside it: not checked) or none. */
function changeCell(x, what) {
    if (x === undefined || x === null) return null;
    if (!isObject(x)) throw mismatch(what, 'last_period_change is not an object');
    if (typeof x.unit !== 'number') throw mismatch(what, 'last_period_change has no numeric unit');
    if (x.unit === 6) return null;
    if (x.value !== undefined && x.value !== null && (typeof x.value !== 'number' || !Number.isSafeInteger(x.value))) throw mismatch(what, 'last_period_change is not a whole number');
    return typeof x.value !== 'number' ? null : x.value;
}

const indexValue = (values, key, what) => needObject(needObject(values, key, what), 'index_value', `${what} ${key}`);

/** An id the platform sends as text (rank_industry_id, rank_cate_id): required as a string, the empty text read as null. */
function idText(extra, key, what) {
    const v = extra[key];
    if (typeof v !== 'string') throw mismatch(what, `extra.${key} is ${v === undefined ? 'missing' : 'not text'}`);
    return v === '' ? null : v;
}

/** The widget of one shop_rank answer, checked against the contract above. Exported for tests. */
export function homeRankOf(json, what = WHAT) {
    const { card, values } = cardOf(moduleOf(json, 'shop_rank', what), what);
    const main = indexValue(values, 'pay_index_rank', what);
    const rank = rankCell(main.value, `${what} pay_index_rank`, { zeroIsNone: true });
    const extra = needObject(card, 'extra', what);
    return {
        rank: rank.value, rankChange: changeCell(main.last_period_change, `${what} pay_index_rank`), unit: rank.unit, unitCode: rank.unitCode,
        carriers: CARRIERS.map(([carrier, label]) => {
            const c = rankCell(indexValue(values, carrier, what).value, `${what} ${carrier}`);
            return { carrier, label, rank: c.value, unit: c.unit, unitCode: c.unitCode };
        }),
        industryId: idText(extra, 'rank_industry_id', what), categoryIds: idText(extra, 'rank_cate_id', what),
    };
}

export async function run(opts, ctx) {
    return runRead(opts, ctx, {
        command: 'home-rank', label: WHAT, path: PATH, window: null, headers: APP_HEADERS,
        query: () => ({ is_promotion: 'false', use_new_rank: 'true' }),
        read: (json) => homeRankOf(json),
    });
}

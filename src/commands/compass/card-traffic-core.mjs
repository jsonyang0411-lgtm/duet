// `compass card-traffic-core`: the core figures of the shop's 商品卡 traffic — product card click users and clicks, UV value, new / old customer click shares, payment amount and buyers, unit price and the
// click-to-order rate, each with the platform's grade against peers where it gives one — 罗盘 商品 › 商品卡流量分析 (the page captured as "card-traffic"; CP-06). Read only.
//
// Two requests, as the page makes them (captured 2026-09-28), both with the app's two headers (x-e2e-platform: compass and Agw-Js-Conv: str, both on the captured requests):
//   1. GET /compass_api/shop/product_card/shelves_analysis/core_data_scene_code — NO query — answers { data: { scene_code } }: the platform's name for the scene this shop's card traffic page
//      runs in (the captured one was the same text the page's 指标配置 drawer used as scene_identity for this page: shop_product_card_core_data_offline_real_free);
//   2. GET /compass_api/shop/product_card/shelves_analysis/core_data — date_type 21 with begin_date / end_date "YYYY/MM/DD 00:00:00" (the 7 days ending yesterday), is_activity false,
//      activity_id "", scene_identity = the scene_code of step 1. No option changes the window; the scene is not a choice (it comes from step 1, as on the page).
//
// Answer contract of step 2 (seen 2026-09-28): { st: 0, msg: "", data: { index_head: [ row × 9 ], update_time (10 digits: epoch seconds) } }. A row: index { index_name, index_display, index_tip,
//   index_uuid, value { unit, value }, change_value { unit, value } (the change against the previous period, unit "ratio"), total_value {} }, ratio {} (empty on all 9) — and, on 5 of the 9 rows together,
//   ahead { unit "ratio", value }, benchmark { index_name (the level's name), value { unit, value }, index_display "", index_tip "", change_value {}, total_value {} }, category_period_ratio { unit "ratio",
//   value } and tag (the platform's grade as text). Units by WORD (price / number / ratio), per indicator as captured: number — product_click_ucnt, product_click_cnt, pay_ucnt; price — gmv_per_user,
//   pay_amt, pay_user_unit_price; ratio — product_potential_cus_click_ucnt_ratio, product_old_cus_click_ucnt_ratio, pay_converse_rate_ucnt. The four graded fields come together or not at all; one or
//   three of them is a changed answer. What `ahead` (a fraction: the share of peers the shop is ahead of — the platform's word is 超过), the benchmark levels (一般 / 良好 / 优秀水位值) and the tags (较差 /
//   一般 / 良好) mean beyond their words was not established; the category_period_ratio is the category's own change. The amounts' scale in yuan was not compared with the page's display (price is read as
//   fen only by the front end's enum pairing).
//
// Not seen: another window, an answer with a graded row of another shape, a tag other than 较差 / 一般 / 良好, an empty index_head. HTTP form: not yet checked.

import { readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import {
    READ_HELP, READ_OPTIONS, isObject, mismatch, needInteger, needObject, needString, stringUnit,
} from './analysis-common.mjs';
import { APP_HEADERS, pageWindow, todayOf, windowQuery, windowResult } from './common.mjs';

export const SCENE_PATH = '/compass_api/shop/product_card/shelves_analysis/core_data_scene_code';
export const PATH = '/compass_api/shop/product_card/shelves_analysis/core_data';
const WHAT = '罗盘商品卡核心指标';
/** The nine indicators in the page's order with the unit word each carried. */
export const INDICATORS = Object.freeze([
    ['product_click_ucnt', 'number'], ['product_click_cnt', 'number'], ['gmv_per_user', 'price'], ['product_potential_cus_click_ucnt_ratio', 'ratio'], ['product_old_cus_click_ucnt_ratio', 'ratio'],
    ['pay_amt', 'price'], ['pay_ucnt', 'number'], ['pay_user_unit_price', 'price'], ['pay_converse_rate_ucnt', 'ratio'],
].map(Object.freeze));

export const options = { ...READ_OPTIONS };

export const help = `dy compass card-traffic-core — 罗盘 商品卡流量分析: the core figures of the shop's product card traffic, last 7 days (read only)

${READ_HELP}
Two requests, as the page makes them: the scene code (core_data_scene_code, no query) and then the figures (core_data) for that scene. Window: the page's own 近7天 (date_type 21, the 7 days ending
yesterday, Beijing time); no other window has been seen sent.
Result: scene (the platform's scene code), updatedAt (Beijing time of the platform's update_time; also updateTimestamp) and indicators [{ indicator, label (the platform's Chinese name), definition (its
hover text), unit, unitCode (the platform's word: price / number / ratio), value, changeRatio (against the previous period) and — on the indicators the platform grades — grade { tag (the platform's text:
较差 / 一般 / 良好 on the capture), ahead (a fraction: the share of peers the shop is ahead of, the platform's 超过), benchmark { name (the platform's level name, e.g. 一般水位值), unit, value } and
categoryChangeRatio } (null on the indicators it does not grade) }]. unit fen = 分 for price (the page shows 元 = / 100; not compared with the page's display).
Not verified: the page's display and the scale of the amounts, what ahead / the benchmark levels / the tags mean beyond their words, other windows, the HTTP form.
`;

function num(obj, key, what) {
    const v = obj?.[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : 'not a number'}`);
    return v;
}

/** A { unit, value } pair of one unit word (`word`), its value a finite number: the value. */
function figure(x, word, what, label) {
    if (!isObject(x)) throw mismatch(what, `${label} is missing or not an object`);
    const u = stringUnit(x.unit, `${what} ${label}`);
    if (u.unitCode !== word) throw mismatch(what, `${label} is in unit "${u.unitCode.slice(0, 20)}", not "${word}" as on the capture`);
    return { value: num(x, 'value', `${what} ${label}`), unit: u.unit, unitCode: u.unitCode };
}

/** The scene code of one core_data_scene_code answer: a lower-case word text, required. Exported for tests. */
export function sceneCodeOf(json, what = `${WHAT} scene`) {
    const data = needObject(json, 'data', what);
    const code = needString(data, 'scene_code', what);
    if (code === null || !/^[a-z][a-z0-9_]{2,79}$/.test(code)) throw mismatch(what, '"scene_code" is not a scene identity (lower-case words joined by _)');
    return code;
}

/** The indicators of one core_data answer, checked against the contract above. Exported for tests. */
export function coreOf(json, what = WHAT) {
    const data = needObject(json, 'data', what);
    const rows = rowsField(data, 'index_head', what);
    if (rows.length !== INDICATORS.length) throw mismatch(what, `"index_head" holds ${rows.length} rows, not the ${INDICATORS.length} indicators the capture held`);
    const at = data.update_time;
    if (!Number.isSafeInteger(at) || at <= 0) throw mismatch(what, '"update_time" is not a count of seconds');
    return {
        updatedAt: new Date(at * 1000 + 8 * 3600e3).toISOString().replace('T', ' ').slice(0, 19), updateTimestamp: at,
        indicators: INDICATORS.map(([name, word], i) => {
            const row = rows[i];
            const w = `${what} ${name}`;
            if (!isObject(row)) throw mismatch(what, `row ${i} of "index_head" is not an object`);
            const ix = needObject(row, 'index', w);
            if (ix.index_name !== name) throw mismatch(what, `row ${i} is "${String(ix.index_name).slice(0, 40)}", not ${name} in the page's order`);
            const label = needString(ix, 'index_display', w);
            const tip = needString(ix, 'index_tip', w);
            needInteger(ix, 'index_uuid', w);
            const v = figure(ix.value, word, w, 'index.value');
            const change = figure(ix.change_value, 'ratio', w, 'index.change_value');
            const graded = ['ahead', 'benchmark', 'category_period_ratio', 'tag'].filter((k) => row[k] !== undefined);
            let grade = null;
            if (graded.length !== 0) {
                if (graded.length !== 4) throw mismatch(w, `only ${graded.join(', ')} of the four graded fields (ahead, benchmark, category_period_ratio, tag) are present; the capture had all four or none`);
                const bench = needObject(row, 'benchmark', w);
                const b = figure(bench.value, word, w, 'benchmark.value');
                const bname = needString(bench, 'index_name', `${w} benchmark`);
                const tag = needString(row, 'tag', w);
                grade = {
                    tag, ahead: figure(row.ahead, 'ratio', w, 'ahead').value, benchmark: { name: bname, unit: b.unit, unitCode: b.unitCode, value: b.value },
                    categoryChangeRatio: figure(row.category_period_ratio, 'ratio', w, 'category_period_ratio').value,
                };
            }
            return { indicator: name, label, definition: tip, unit: v.unit, unitCode: v.unitCode, value: v.value, changeRatio: change.value, grade };
        }),
    };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const w = pageWindow('last7', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const sceneJson = await readJson(t, site, buildRequest({ site, path: SCENE_PATH, headers: APP_HEADERS }), { what: `${WHAT} scene` });
        const scene = sceneCodeOf(sceneJson);
        const json = await readJson(t, site, buildRequest({
            site, path: PATH, query: { ...windowQuery(w), is_activity: 'false', activity_id: '', scene_identity: scene }, headers: APP_HEADERS,
        }), { what: WHAT });
        const shaped = coreOf(json);
        return { result: { site: site.id, command: 'card-traffic-core', window: windowResult(w), scene, ...(opts.raw ? { response: { scene: sceneJson, core: json } } : shaped) } };
    } finally {
        t.close();
    }
}

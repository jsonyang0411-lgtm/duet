// `compass search-diagnosis`: the 罗盘 搜索 page's 诊断 cards — 「您的商品有以下待优化项」: what the platform suggests optimising for search, with the number of products concerned,
// the expected benefit and the products it names (CP-08: search_diagnosis/*). Read only.
//
// Three requests, one after the other in an order the page's own dependencies allow (search/static/js/async/search_traffic_analysis.ad0bff86.js: the page asks for the permission and
// its date picker's configuration side by side — the picker's hook runs whatever the permission — and renders the cards only when both are in and the permission is true), each with
// the header Agw-Js-Conv: str only (as captured on the 搜索 › 流量分析 page, /shop/search/traffic-analysis, 2026-09-28: grade A for the methods, paths, query keys, header and the
// answers' shapes; B for the query values):
//   1. GET /compass_api/shop/mall/search_diagnosis/permission — no query (`(0,S.ruz)({})` @91184; ruz is search_diagnosis/permission in 7622.3a2f8048.js). The page shows the
//      diagnosis only when data.is_permission is true; otherwise it shows 「无权访问」 — so does this command: is_permission false ends the run here (permitted: false, no cards).
//      The page has a second gate this command does NOT pass through: an experiment check, POST /auth/abtest/goofy_callback with matchStrings [{ id: 2412250, data: "14481" }]
//      (@91184, l3 / l5; captured on the same load), whose answer puts the shop "involved" or "excluded" — an excluded shop's page does not show this section, whatever the
//      permission. That request is a POST to the platform's experiment service, not a read of the shop's data, so it is not made: the cards are read whatever the experiment says
//      (the result does not claim the page shows them).
//   2. GET /compass_api/config_center/data_range_v2?data_type=search_operation_diagnosis&path=/shop/search/traffic-analysis — the date picker of the diagnosis section
//      (`z.A({bizType:"search_operation_diagnosis",…})` with defaultType 近7天, @129677; the picker sends its bizType and window.location.pathname: date-windows.mjs). Its 近7天
//      window follows the picker's rule (k in search/static/js/7671.10f98e24.js, the same function as Y in compass_cooperation 444.cf893708.js): data_range_map["21"].min_date …
//      max_date when BOTH are set (not 0), else the 7 days ending max_date, else none. With no window the page has no date to ask the cards with (the card list asks only with
//      a begin_date: validateRequestParams, 3780.7f9b4a75.js @52751), and neither does this command: window null, the run ends there. The page captured three data_range_v2
//      requests; which of them carried this picker name is not readable here.
//   3. GET /compass_api/shop/mall/search_diagnosis/batch_tool_card_v2 with source_biz_type, date_type, end_date, begin_date, activity_id, is_activity (the captured key order):
//      `{ source_biz_type: 1, ...date }` (the card list's mapQueryParams, 3780.7f9b4a75.js @52751, rendered with source_biz_type 1 @129677; the request function is oDx =
//      batch_tool_card_v2 in 7622.3a2f8048.js through 7093.68047a92.js), the date being the picker's value { date_type 21, end_date, begin_date "YYYY/MM/DD 00:00:00",
//      activity_id "", is_activity false } (444.cf893708.js @9258).
//
// Answer contracts (one capture each): permission { data: { is_permission: bool } }; data_range_v2 as date-windows.mjs reads it; batch_tool_card_v2 { data: { module_data: {
// search_zone_diagnosis: { data_type, slice_compass_general_unify_card_value: [card…] } } } } — two cards on the capture, read by unify-cards-common.mjs. How the page shows a card
// (3780.7f9b4a75.js @52751, @54096; it reads every text from value_str, whatever the cell's unit): its title (markdown text) with main_benefit_label as a tag; product_cnt as
// 「N 个商品」 when the count is above 0 (its code writes 500 and more as "500+", which that same above-0 check then drops: no count is shown from 500 on); main_benefit_desc;
// secondary_benefit_desc with secondary_benefit_estimate_value — shown only when its text is not empty, its unit is not 6 (the one unit check the page makes on a card's text)
// and it is above 0 — in a unit chosen by the card's type: on the card types 4_1_0 / 4_2_0 / 4_3_0 the word in secondary_benefit_estimate_unit (number when there is none), on
// every other type price when that word is "price" and a ratio otherwise (estimateUnit below follows this rule); the buttons of main_button_list and secondary_button_list (a
// button coded comment_strategy is shown as the card's 「攻略」 tag). The earlier compass round, which could read the capture's values, saw the two captured cards carry different
// cells (this round's reader shows the first card in full): card kinds vary, so cells are read by form and a cell of an unknown form is named in `unread`, never dropped silently.
//
// Not seen: is_permission false, an empty card list, a window without a usable data_range_map entry for 21, a configuration with no window at all, the experiment check's
// answer (not made). Not read: the page's recommended-product list (recommend_optimized_product_v2: its captured answer was cut off, so its shape is unknown) and its label
// list. HTTP form: not yet checked.

import { beijingDate, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { CONV_HEADERS, READ_HELP, READ_OPTIONS, isObject, mismatch, needBoolean, needObject } from './analysis-common.mjs';
import { dayStamp } from './common.mjs';
import { dateWindowsOf, day as epochDay } from './date-windows.mjs';
import { cardsIn, readCard } from './unify-cards-common.mjs';

export const PERMISSION_PATH = '/compass_api/shop/mall/search_diagnosis/permission';
export const RANGE_PATH = '/compass_api/config_center/data_range_v2';
export const CARDS_PATH = '/compass_api/shop/mall/search_diagnosis/batch_tool_card_v2';
export const PICKER = 'search_operation_diagnosis';
export const PAGE_PATH = '/shop/search/traffic-analysis';
export const SOURCE_BIZ_TYPE = '1';
const WHAT = '罗盘搜索诊断';

export const options = { ...READ_OPTIONS };

export const help = `dy compass search-diagnosis — 罗盘 搜索 诊断: the platform's search optimisation cards (「您的商品有以下待优化项」) with products and expected benefit (read only)

${READ_HELP}
Three requests, the 搜索 › 流量分析 page's own, in its order: GET ${PERMISSION_PATH} (the page shows the diagnosis only when is_permission is true; false ends
the run here: permitted false, no cards), GET ${RANGE_PATH}?data_type=${PICKER}&path=${PAGE_PATH} (the diagnosis date picker: its 近7天 window is the
picker's own rule — the 21 entry's min_date … max_date when both are set, else the 7 days ending max_date) and GET ${CARDS_PATH} with source_biz_type 1 and that window.
The page also asks the platform's experiment service (POST /auth/abtest/goofy_callback) whether to show this section at all; this command does not make that POST, so
permitted true says the permission answer was true, not that the page shows the cards to this shop.
Result: permitted, window { dateType 21, dateTypeName 近7天, begin, end, from (which part of the date configuration gave it) } and cards [{ cardId, type (card_type_str),
extra (the platform's short extra values: card_type, sub_card_type …), title, productCount (product_cnt as a number; the page shows 「N 个商品」 for a count above 0 — its
code writes 500 and more as "500+", which the same check then drops), estimate (secondary_benefit_estimate_value as a number — null when that cell's unit is 6, as the page
does, or when its text is not a plain decimal; the page shows it only above 0) and estimateUnit (the unit of that number by the page's rule, given for 0 and below too: on the
card types 4_1_0 / 4_2_0 / 4_3_0 the word in secondary_benefit_estimate_unit, number when there is none; on the others price when that word is "price", else ratio), fields
(every value cell as the platform sent it: title, main_benefit_label, main_benefit_desc, secondary_benefit_desc … — a text whatever its unit, as the page reads it, and it may
be markdown; a number with unit 6 is null), units (each value cell's unit code: 6 is the platform's "no value"), products [{ cell, productId, name }], buttons [{ cell, code,
title, url }], unread (cells of a form this reader does not know) }]. Card kinds vary; images and the platform's tracking data are in --raw only. window null: the
configuration gives no window (no 21 entry with both bounds, no max_date), so the page asks for no cards; the run ends there with cards null.
Not verified: the page's display, a shop without permission, an empty card list, other card kinds, the experiment check, the HTTP form. Not read: the recommended-product list
(its captured answer was cut off) and its labels.
`;

/** is_permission of one permission answer (a boolean, as the page requires). Exported for tests. */
export function permissionOf(json, what = `${WHAT} permission`) {
    return needBoolean(needObject(json, 'data', what), 'is_permission', what);
}

/**
 * The diagnosis window from the picker's configuration, by the picker's rule (see the header): the 21 entry when both its bounds are set, else the 7 days ending max_date,
 * else null (no window: the page asks for no cards). Exported for tests.
 */
export function diagnosisWindow(json, what = `${WHAT} date configuration`) {
    const config = dateWindowsOf(json, what);
    // the picker looks the entry up as data_range_map[21] and takes it only when min_date and max_date are both truthy (`e.max_date && e.min_date`); dateWindowsOf has checked
    // both as whole numbers of 0 or more, so 0 is the one value that sends the picker to its fallback
    const seven = json.data.data_range_map['21'];
    if (isObject(seven) && seven.min_date && seven.max_date) {
        return { dateType: '21', dateTypeName: '近7天', begin: epochDay(seven.min_date, what, 'min_date'), end: epochDay(seven.max_date, what, 'max_date'), from: 'data_range_map 21' };
    }
    if (!config.latestTimestamp) return null;
    const end = config.latestDate;
    return { dateType: '21', dateTypeName: '近7天', begin: beijingDate(-6, Date.parse(`${end}T12:00:00+08:00`)), end, from: 'max_date − 6 days' };
}

const asNumber = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null);

/** The card types whose estimate the page shows in the unit its secondary_benefit_estimate_unit cell names (3780.7f9b4a75.js @54096). */
export const NAMED_UNIT_TYPES = Object.freeze(['4_1_0', '4_2_0', '4_3_0']);

/**
 * The unit of a card's estimate by the page's rule (see the header); null when the card carries no estimate. It is given for an estimate of 0 or below as well — the unit of
 * the number the platform sent — although the page shows only estimates above 0. Exported for tests.
 */
export function estimateUnitOf(type, fields, estimate) {
    if (estimate === null) return null;
    const word = typeof fields.secondary_benefit_estimate_unit === 'string' ? fields.secondary_benefit_estimate_unit : null;
    if (NAMED_UNIT_TYPES.includes(type)) return word ?? 'number';
    return word === 'price' ? 'price' : 'ratio';
}

/** The cards of one batch_tool_card_v2 answer, checked and projected. Exported for tests. */
export function diagnosisCardsOf(json, what = `${WHAT} cards`) {
    return cardsIn(json, 'search_zone_diagnosis', what).map((card, i) => {
        const c = readCard(card, `${what} card ${i}`);
        if (!Object.hasOwn(c.fields, 'title')) throw mismatch(`${what} card ${i}`, 'the card has no title cell (every captured card had one)');
        // the page shows the estimate only when its text is not empty, its unit is not 6 (nan) and it is above 0: the one unit check it makes on a card's text
        const estimate = c.units.secondary_benefit_estimate_value === 6 ? null : asNumber(c.fields.secondary_benefit_estimate_value);
        return {
            cardId: c.cardId, type: c.type, extra: c.extra, title: c.fields.title,
            productCount: asNumber(c.fields.product_cnt), estimate, estimateUnit: estimateUnitOf(c.type, c.fields, estimate),
            fields: c.fields, units: c.units, products: c.products, buttons: c.buttons, ...(c.actions.length ? { actions: c.actions } : {}), unread: c.unread,
        };
    });
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const t = await makeTransport(site, opts, ctx);
    try {
        const permission = await readJson(t, site, buildRequest({ site, path: PERMISSION_PATH, headers: CONV_HEADERS }), { what: `${WHAT} permission` });
        const base = { site: site.id, command: 'search-diagnosis' };
        if (!permissionOf(permission)) {
            return { result: { ...base, permitted: false, window: null, cards: null, ...(opts.raw ? { response: { permission } } : {}) } };
        }
        const range = await readJson(t, site, buildRequest({ site, path: RANGE_PATH, query: { data_type: PICKER, path: PAGE_PATH }, headers: CONV_HEADERS }), { what: `${WHAT} date configuration` });
        const w = diagnosisWindow(range);
        // no window: the page has no date to ask the cards with, so it asks for none, and neither does this command
        if (w === null) return { result: { ...base, permitted: true, window: null, cards: null, ...(opts.raw ? { response: { permission, range } } : {}) } };
        const cards = await readJson(t, site, buildRequest({
            site, path: CARDS_PATH, headers: CONV_HEADERS,
            query: { source_biz_type: SOURCE_BIZ_TYPE, date_type: w.dateType, end_date: dayStamp(w.end), begin_date: dayStamp(w.begin), activity_id: '', is_activity: 'false' },
        }), { what: `${WHAT} cards` });
        const shaped = diagnosisCardsOf(cards);
        return { result: { ...base, permitted: true, window: w, ...(opts.raw ? { response: { permission, range, cards } } : { count: shaped.length, cards: shaped }) } };
    } finally {
        t.close();
    }
}

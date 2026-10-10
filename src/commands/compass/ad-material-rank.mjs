// `compass ad-material-rank`: the industry's top ad materials — the 罗盘 结算分析 page's 行业素材洞察 boards (投放分析 › 行业素材洞察, CP-13): the short videos and live rooms
// of the shop's industry category that spent the most on ads in the window, each with its spend, the deals it brought and its views, as the platform's ranges. Read only.
//
// Requests (grade A for the methods, paths, query keys, headers and the answers' shapes — the settlement page capture of 2026-09-28 has one category request and three board
// requests; B for the values, from the page code, transaction/static/js/async/shop_settlement_analysis.b85ea8fd.js, which agree with the values the sibling requests of the same
// section carry: settlement-ads.mjs, settlement-ad-items.mjs), each with the headers x-e2e-platform: compass and Agw-Js-Conv: str (all four captured requests carry both):
//   1. the category, unless --industry-id / --category-id are given: GET /compass_api/config_center/category/cate_list with scene 4 (FilterQualificationNoAllInduCate), level 4,
//      default_cate_to_level 2 and the section's date value, in that captured order (the section's category picker, @42529). Its default — industry → first level → second level,
//      read as the rank boards read theirs (market-common.mjs defaultCategory) — becomes industry_id and category_id "<first-level>,<second-level>" (eY @40975: industry_id =
//      Number(value[0]), category_id = value.slice(1).join(",")). The picker can also restore a category the operator chose before (its storageKey); the capture's value is not
//      readable here, so which one it sent is not known.
//   2. one board per card: GET /compass_api/shop/common/trade/income_expense/ad_analysis/item_rank with, in the captured order, rank_type 1 (CostRank: the 跑量榜 the page opens on,
//      "volume"; 效果榜 is rank_type 0), industry_id, category_id, content_type, material_type (live content only), sort_field ad_costed_amt (the CostRank's), is_asc false, the date
//      value, author_id "" (no account chosen), operate_type 0, ad_view 2 (AdCosted: the section's initial tab), data_key trade_income_expense_ad_analysis, page_no 1, page_size 20
//      (eA @27168, the section's shared parameters @47558). The page shows the cards three at a time; the first three — the ones the capture holds (two with material_type, one
//      without) — are 引流短视频 (content_type 1, material_type 2 LeadToLiveVideo), 带货短视频 (content_type 2) and 直播间画面 (content_type 1, material_type 1 LiveDirect) (eB
//      @28655). The next two, 商品卡 (content_type 3) and 图文 (5), are page code only and are not offered.
//   The window is the section's 近7天 (date_type 21, activity_id "", is_activity false; the date picker remembers an operator's choice — its storageKey — and only the default is offered).
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The page's picker is NOT the data_range_v2 one: the 结算分析 page uses the settlement app's unified picker (transaction/static/js/
// 7897.3717e506.js @444870), which asks GET /compass_api/config_center/date_range_v3 with scene_key = the scene's name (@530418; with its api switch off it asks data_range_v2 with data_type = the scene's name instead, a
// state the capture did not show), and reads the answer into the data_range_v2 fields (max_date, current_date, data_range_map, activity_info, common_use_type, no_common_use_type). The scene of the 投放分析 section,
// which holds these boards, is "trade_income_expense_ad_analysis" (shop_settlement_analysis.b85ea8fd.js, the section's sceneKey; its boards take their date_info from the section's picker, @45710), and the capture asks
// exactly that once, before the section's requests (settlement.json, 2026-09-28: record 68, then index_card 99, cate_list 100, item_rank 106-108; the page's other scene, trade_shop_trade_income_expense_overview, at record
// 62), both with the headers x-e2e-platform and Agw-Js-Conv. Both captured answers hold the data_range_v2 contract (checked against date-windows.mjs dateWindowsOf) and, unlike the data_range_v2 answers, carry a range of
// their own for 近1天 too; the picker's rule for 近7天 is the data_range_v2 one (the entry's min_date … max_date when both are set, else the 7 days ending max_date: @443886). It ends the 近7天 window at the last day the
// platform has data for - usually yesterday, in the early hours the day before. This command used to send the 7 days ending yesterday by the clock; at 02:38 on 2026-10-10 `dy compass ad-material-rank` with no arguments
// answered [PLATFORM_ERROR] st 100008 :: 罗盘行业素材洞察 lead-video: st <digits> — 日期校验失败 (found live, read only, in the main window's sweep of the 107 罗盘 read commands; the configurations read at 02:44 were
// data_range_v2 ones and said the last day with data was 2026-10-08, two days before the day; this page's scene was read at 03:46, below). The command now reads the configuration first and alone - before the category lookup
// (src/commands/compass/picker-window.mjs: one GET, the picker's own request, through the picker's endpoint date_range_v3 - date-windows.mjs PICKER_ENDPOINTS: scene_key alone, both app headers) - and takes the window from it: the configuration's range for 近7天 (data_range_map 21) when
// it sets both dates, else the 7 days ending its max_date; the category request and the boards carry it as before. When the window does not end yesterday (Beijing) one note says so on stderr ([WINDOW_NOT_YESTERDAY]),
// and the result's window says it too (latestDate, endsYesterday, from). A configuration that cannot be read (a platform error, a verification wall 76, a login that is gone 77, another shape) ends the run before the
// category and the boards, with its own error (worded "date configuration (date_range_v3)", the endpoint this page's read goes to): nothing falls back to "yesterday" and nothing is retried.
//
// SEEN LIVE (2026-10-10, the main window, read only, page transport, default arguments): this page's scene was read at 03:46 for both scene keys of the settlement page (GET date_range_v3, one request each, the header
// Agw-Js-Conv alone, st 0): data_range_v2's answer shape, max_date 2026-10-08, a range of its own for 近1天 (2026-10-08 … 2026-10-08), 近7天 = 2026-10-02 … 2026-10-08 and 近30天 = 2026-09-09 … 2026-10-08. The
// command: st 100008 at 02:38 (above) and at 03:52 (not converted yet then: its picker needed the foundation's date_range_v3 endpoint); with the configuration read first it exited 0 at 04:08, answered with the
// window of its date_range_v3 picker, both app headers as captured (the configuration request it sent then is the one it sends now, byte for byte): the platform accepts the window the picker gives on THIS
// endpoint.
// SEEN LIVE again, in the daytime: this command in the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10 (page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
// last day with data was 2026-10-09, and the command exited 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
// NOT SEEN: other days (every run with the configuration read first was made on 2026-10-10); the rows against the page's display; whether the page's api switch is still on (the endpoint answers; the page itself was not watched); the HTTP form of the configuration read (over HTTP only the shop_product_list picker's was read, at 02:56).
//
// Answer contract (three answers): data.module_data.ad_analysis_item_rank.compass_general_table_value = { basic_meta, data: [row × 20], meta, page_result: { page_no, page_size, total } }.
// A row: cell_info { rank { value }, entity_info { cell_type, video { video_id, video_title, publish_time, duration, is_ecom, video_status, tags, author { author_id, nick_name, short_id,
// fans_cnt, operate_type, … }, … } | room { live_room_id, live_room_title, live_start_ts, live_end_ts, live_duration, live_status, account_type, author {…}, … } }, ad_costed_amt,
// ad_receive_amt, ad_watch_cnt (other shops' figures: index_values with a value cell that has no number and extra_value { lower, upper } — a range), shop_id (room rows:
// { cell_type, value: { unit, value } }, a number on the capture; unit 6, the platform's "no value", is read as no shop id) }, extra
// { is_viewable, not_viewable_reason }. page_result.total was 0 on all three answers although 20 rows came back (seen by the earlier compass round): it is not a row count here and is
// passed on as sent. The page's labels for the three figures: 投放消耗 (ad_costed_amt), 投放贡献成交金额 (ad_receive_amt), 投放贡献观看次数 (ad_watch_cnt) (@28655).
//
// Not seen: the 效果榜, other carriers, a category other than the default, another window, an empty board. HTTP form: not yet checked.

import { beijingTime, objectField, readJson, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { APP_HEADERS, moduleOf, rangeColumn, windowQuery, windowResult } from './common.mjs';
import { READ_HELP, READ_OPTIONS, isObject, mismatch, needId, needObject } from './analysis-common.mjs';
import { CATEGORY_OPTIONS, categoryHelp, defaultCategory, givenCategory } from './market-common.mjs';
import { PICKER_ENDPOINTS } from './date-windows.mjs';
import { pickerWindow } from './picker-window.mjs';

export const CATE_PATH = '/compass_api/config_center/category/cate_list';
export const PATH = '/compass_api/shop/common/trade/income_expense/ad_analysis/item_rank';
export const SCENE = '4';
const WHAT = '罗盘行业素材洞察';
/**
 * The date picker of the page's 投放分析 section (the settlement app's unified picker): GET date_range_v3 with scene_key (no path) and both app headers, as captured - the foundation's endpoint of that name
 * (date-windows.mjs PICKER_ENDPOINTS); the configuration is read first, and the window follows from it (see the header).
 */
export const PICKER = Object.freeze({ endpoint: 'date_range_v3', sceneKey: 'trade_income_expense_ad_analysis' });
const CONFIG_PATH = PICKER_ENDPOINTS[PICKER.endpoint].path;
/** The page's first three cards (eB): key, title, content_type, material_type (null: not sent), the entity each row carries. */
export const CARDS = Object.freeze({
    'lead-video': Object.freeze({ title: '引流短视频', contentType: '1', materialType: '2', entity: 'video' }),
    video: Object.freeze({ title: '带货短视频', contentType: '2', materialType: null, entity: 'video' }),
    'live-room': Object.freeze({ title: '直播间画面', contentType: '1', materialType: '1', entity: 'room' }),
});
/** The three figures with the page's labels. */
export const FIGURES = Object.freeze([['ad_costed_amt', '投放消耗'], ['ad_receive_amt', '投放贡献成交金额'], ['ad_watch_cnt', '投放贡献观看次数']].map(Object.freeze));

export const options = { card: { type: 'string' }, ...CATEGORY_OPTIONS, ...READ_OPTIONS };

export const help = `dy compass ad-material-rank — 罗盘 结算分析 行业素材洞察: the industry's top ad-spending short videos and live rooms, with the platform's ranges (read only)

  --card <c>           lead-video (引流短视频) | video (带货短视频) | live-room (直播间画面); default: all three, the page's first view (one request each)
${categoryHelp(2, 4)}${READ_HELP}
Requests: the page's date configuration (GET ${CONFIG_PATH}?scene_key=${PICKER.sceneKey}; first and alone, before anything else), the category (GET ${CATE_PATH}, scene 4, level 4, default_cate_to_level 2 and the
window; skipped when you give one) and, per card, GET ${PATH} with the page's 跑量榜 (rank_type 1, sorted by ad_costed_amt), the section's 近7天 (date_type 21), no account (author_id "", operate_type 0), ad_view 2, page 1
of 20. Window: the 7 days the section's date picker gives, ending the last day the platform has data for (usually yesterday, Beijing time; in the early hours the day before): the configuration's own range for 近7天
(min_date … max_date) when it sets both (not 0), otherwise the 7 days ending its max_date. The clock does not decide: found live at 02:38 on 2026-10-10 this command, which sent the 7 days ending yesterday (2026-10-09),
was refused — st 100008 「日期校验失败」. This page's date_range_v3, read at 03:46 for both scene keys, said max_date 2026-10-08, and with the picker's window the command exited 0 at 04:08 (read only, page transport, default
arguments): the platform accepts the window the picker gives on this endpoint. When the window does not end yesterday (Beijing) one note says so on stderr — [WINDOW_NOT_YESTERDAY], before the category lookup — and the result's window says it too. A
configuration that cannot be read (an error, a verification wall, a login that is gone, another shape) ends the run before the category lookup, with its own error: nothing falls back to "yesterday" and nothing is
retried. No other board (效果榜), window, account or carrier (商品卡, 图文) has been seen sent, so none is offered.
Result: category (the ids used and where they came from), window { dateType, dateTypeName, begin, end, latestDate (the configuration's last day with data), endsYesterday, from (data_range_map 21, or max_date − 6 days) }, boards [{ card, title, contentType, materialType, reportedTotal (page_result.total as sent: 0 on every
capture although 20 rows came back, so it is not a row count), rows [{ rank, entity { kind video | room, id, title, author { authorId, nickName, shortId, fansCount,
operateType }, publishedAt / duration / isEcom / status / tags (video) or startAt / endAt / duration / status / accountType / shopId (room; null when the row
carries none or the platform's "no value", unit 6) }, figures { ad_costed_amt
(投放消耗), ad_receive_amt (投放贡献成交金额), ad_watch_cnt (投放贡献观看次数): { lower, upper, unit, unitCode } }, viewable, notViewableReason }] }]. These are OTHER
shops' materials: the platform gives their figures as ranges (unit fen = 分 for the amounts: the page shows 元 = / 100; count for views); there is no exact value.
Seen live again, in the daytime (the sweep of the 罗盘 read commands that began at 15:34 on 2026-10-10; page transport, read only, default arguments; docs/VALIDATION.md section 51): the configuration's
last day with data was 2026-10-09; exit 0 with the window 2026-10-03 … 2026-10-09, which ends yesterday, and no [WINDOW_NOT_YESTERDAY] note.
Not verified: the page's display (no row was compared with it), the 效果榜, other carriers and categories, the category the picker restores from an earlier choice, other days than those runs, the HTTP form (the configuration read included),
whether the page's api switch is still on.
`;

/** --card: one of the three captured cards, or all. Exported for tests. */
export function cardsOf(opts) {
    if (opts.card === undefined) return Object.keys(CARDS);
    if (typeof opts.card !== 'string' || !Object.hasOwn(CARDS, opts.card)) throw usageError(`--card must be one of: ${Object.keys(CARDS).join(', ')} (got "${String(opts.card).slice(0, 40)}")`);
    return [opts.card];
}

const optText = (o, key, w) => {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw mismatch(w, `"${key}" is not text`);
    return v === '' ? null : v;
};
const optNum = (o, key, w) => {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || !Number.isFinite(v)) throw mismatch(w, `"${key}" is not a number`);
    return v;
};
const optBool = (o, key, w) => {
    const v = o[key];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'boolean') throw mismatch(w, `"${key}" is not a boolean`);
    return v;
};

function authorOf(entity, w) {
    const a = needObject(entity, 'author', w);
    return {
        authorId: needId(a.author_id, `${w} author`, 'author_id'), nickName: optText(a, 'nick_name', `${w} author`), shortId: optText(a, 'short_id', `${w} author`),
        fansCount: optNum(a, 'fans_cnt', `${w} author`), operateType: optText(a, 'operate_type', `${w} author`),
    };
}

/**
 * A room row's shop_id cell ({ cell_type, value: { unit, value } }, as captured) as the id's text, or null when the row has none: no cell, no value, or unit 6 — the
 * platform's "no value", which never carries a number (analysis-common.mjs: { unit: 6, value: 0 } is "-"). A number that is not a positive whole number is not an id, and
 * one above 2^53 cannot be read exactly: both are changed answers.
 */
function shopIdOf(info, w) {
    const shop = info.shop_id;
    if (shop === undefined || shop === null) return null;
    if (!isObject(shop) || !isObject(shop.value)) throw mismatch(w, 'the shop_id cell has no value');
    const { unit, value } = shop.value;
    if (typeof unit !== 'number' || !Number.isFinite(unit)) throw mismatch(w, 'the shop_id cell has no numeric unit');
    if (unit === 6 || value === undefined || value === null) return null;
    if (typeof value === 'number' && Number.isFinite(value) && (!Number.isInteger(value) || value <= 0)) throw mismatch(w, 'shop_id is not an id');
    return needId(value, w, 'shop_id');
}

/** The entity of a row: a video or a live room, the one its card carries. */
function entityOf(info, kind, w) {
    const cell = needObject(info, 'entity_info', w);
    const e = cell[kind];
    if (!isObject(e)) throw mismatch(w, `the row's entity_info has no ${kind} (this card's rows are ${kind}s)`);
    if (kind === 'video') {
        if (e.tags !== undefined && e.tags !== null && !Array.isArray(e.tags)) throw mismatch(w, '"tags" is not a list');
        return {
            kind, id: needId(e.video_id, w, 'video_id'), title: optText(e, 'video_title', w), author: authorOf(e, w),
            publishedAt: e.publish_time === undefined || e.publish_time === null ? null : beijingTime(optNum(e, 'publish_time', w)), duration: optNum(e, 'duration', w),
            isEcom: optBool(e, 'is_ecom', w), status: optNum(e, 'video_status', w),
            tags: (e.tags ?? []).map((t, i) => {
                if (!isObject(t)) throw mismatch(w, `tag ${i} is not an object`);
                return { code: optText(t, 'tag_code', `${w} tag ${i}`), name: optText(t, 'tag_name', `${w} tag ${i}`) };
            }),
        };
    }
    return {
        kind, id: needId(e.live_room_id, w, 'live_room_id'), title: optText(e, 'live_room_title', w), author: authorOf(e, w),
        startAt: e.live_start_ts === undefined || e.live_start_ts === null ? null : beijingTime(optNum(e, 'live_start_ts', w)),
        endAt: e.live_end_ts === undefined || e.live_end_ts === null ? null : beijingTime(optNum(e, 'live_end_ts', w)),
        duration: optNum(e, 'live_duration', w), status: optNum(e, 'live_status', w), accountType: optNum(e, 'account_type', w), shopId: shopIdOf(info, w),
    };
}

/** One board answer: { reportedTotal, rows }, checked against the contract above. Exported for tests. */
export function boardOf(json, card, what = WHAT) {
    const table = objectField(moduleOf(json, 'ad_analysis_item_rank', what), 'compass_general_table_value', what);
    const list = rowsField(table, 'data', what);
    const reportedTotal = table.page_result === undefined ? null : totalField(objectField(table, 'page_result', what), 'total', what);
    const rows = list.map((row, i) => {
        const w = `${what} row ${i}`;
        if (!isObject(row) || !isObject(row.cell_info)) throw mismatch(w, 'the row has no cell_info');
        const info = row.cell_info;
        const rank = needObject(needObject(info, 'rank', w), 'value', `${w} rank`);
        if (!Number.isSafeInteger(rank.value) || rank.value < 1) throw mismatch(w, 'the rank is not a position');
        const figures = {};
        for (const [name] of FIGURES) {
            if (!isObject(info[name])) throw mismatch(w, `the row has no ${name} cell`);
            const f = rangeColumn(info, name, w);
            figures[name] = { lower: f.lower, upper: f.upper, unit: f.rangeUnit, unitCode: f.rangeUnitCode, value: f.value };
        }
        const extra = row.extra === undefined || row.extra === null ? {} : needObject(row, 'extra', w);
        const viewable = optText(extra, 'is_viewable', w);
        return {
            rank: rank.value, entity: entityOf(info, CARDS[card].entity, w), figures,
            viewable: viewable === null ? null : viewable === 'true' || viewable === '1' ? true : viewable === 'false' || viewable === '0' ? false : viewable,
            notViewableReason: optText(extra, 'not_viewable_reason', w),
        };
    });
    const ranks = rows.map((r) => r.rank);
    if (new Set(ranks).size !== ranks.length) throw mismatch(what, 'two rows share a rank');
    return { reportedTotal, rows };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const wanted = cardsOf(opts);
    const given = givenCategory(opts, 2);
    const t = await makeTransport(site, opts, ctx);
    try {
        // the section's date picker reads its configuration first, before the category and the boards: so does this command - one read, alone, before every other request
        const w = await pickerWindow(t, site, ctx, PICKER, 'last7', WHAT);
        const dateValue = { date_type: w.dateType, end_date: windowQuery(w).end_date, begin_date: windowQuery(w).begin_date, activity_id: '', is_activity: 'false' };
        const raw = {};
        let category = given;
        if (!category) {
            const what = `${WHAT} category (cate_list scene ${SCENE})`;
            const json = await readJson(t, site, buildRequest({ site, path: CATE_PATH, headers: APP_HEADERS, query: { scene: SCENE, level: '4', default_cate_to_level: '2', ...dateValue } }), { what });
            raw.category = json;
            const data = needObject(json, 'data', what);
            rowsField(data, 'cate_list', what);
            const { firstLevelId, secondLevelId, ...c } = defaultCategory({ data, what }, { scene: SCENE, parts: 2, depth: 3, level: '4' });
            category = c;
        }
        const boards = [];
        raw.boards = {};
        for (const card of wanted) {
            const spec = CARDS[card];
            const what = `${WHAT} ${card}`;
            const query = {
                rank_type: '1', industry_id: String(Number(category.industryId) || 0), category_id: category.categoryId, content_type: spec.contentType,
                ...(spec.materialType === null ? {} : { material_type: spec.materialType }), sort_field: 'ad_costed_amt', is_asc: 'false', ...dateValue,
                author_id: '', operate_type: '0', ad_view: '2', data_key: 'trade_income_expense_ad_analysis', page_no: '1', page_size: '20',
            };
            const json = await readJson(t, site, buildRequest({ site, path: PATH, headers: APP_HEADERS, query }), { what });
            raw.boards[card] = json;
            boards.push({ card, title: spec.title, contentType: Number(spec.contentType), materialType: spec.materialType === null ? null : Number(spec.materialType), ...boardOf(json, card, what) });
        }
        return {
            result: {
                site: site.id, command: 'ad-material-rank', window: windowResult(w), board: { rankType: 1, name: '跑量榜', sortField: 'ad_costed_amt' }, category,
                ...(opts.raw ? { response: raw } : { boards }),
            },
        };
    } finally {
        t.close();
    }
}

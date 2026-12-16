// Shared pieces of the 罗盘 直播 (live) read commands (CP-04): the request the review page sends for an account, the { unit WORD, value } figures these answers use, and the checked
// projections of the answers of 直播复盘 (page /shop/live-review; captured 2026-09-28 from a shop that had no live session in the window: several answers were legitimately EMPTY).
//
// The review page asks about ONE account (author_id, taken from its account list) and sends the same base query to every endpoint, in this order: data_range 0 (商品数据范围: the
// page's option 0 is 「本店的商品」, 1 「不限」 — only 0 is offered to a non-official account), date_type 21 (近7天), begin_date / end_date ("YYYY/MM/DD 00:00:00", the 7 days the page's date picker
// gives, ending the last day with data - yesterday in the daytime), is_activity false, p_date (the epoch seconds of the picker configuration's max_date, the last day with data, at 00:00 Beijing
// time — on every captured request it equalled the end_date's own epoch), app_id 1128 (the Douyin app id: author_info.app_id of the answer) and author_id. Which of the endpoints carry
// x-e2e-platform is per endpoint (account_overview does; the other seven do not); all carry Agw-Js-Conv: str.
//
// p_date, as the page code sends it (CHANGED 2026-10-10; compass/content/static/js/async/shop_live_review.543fad5a.js, the page's date picker component): the picker is built with bizType
// "shop_live_review" (@3795) and its onChange puts { date_type, begin_date, end_date, is_activity, p_date: <the picker configuration>.max_date, activity_id } into the page's common parameters (@4778) —
// the configuration's own top-level max_date (data_range_v2 data.max_date: the last day the platform has data for), not the window's last day and not the clock. The two agree whenever the picker's
// window ends on the last day with data - on every configuration read on 2026-10-10 (the main window's facts file of that night) and on every captured request. live-review.mjs sends the epoch of
// the configuration's max_date, and the window's last day for a configuration that names none (max_date 0 with a range of its own for 近7天: not seen; the page would send 0). The window itself is the
// picker's (live-review.mjs: the configuration is read first and alone).
//
// Figures: these answers name a unit by a WORD — nan (the platform's "no value": the page prints "-"), number, price, ratio, time — never by the numeric codes of the table answers.
// A figure whose unit is nan carries no number here, even when the answer puts one next to it (live_cnt was { unit: "nan", value: n } in the capture: "-"); a missing or non-number
// value is a changed answer. The words map to the project's names as elsewhere: price = fen, number = count, ratio = a fraction; time keeps its name and the platform's number (the
// front end's TIME reads as seconds; never converted here); any other word is kept with no name.
//
// Rows that were never seen (the live trend's points, the review table's rows, the product boards' rows) are read the way the page's own front-end code reads them — that is what
// "evidence grade B" means here; each reader's comment cites the chunk and says which fields the page needs. Not seen in any answer: a live session of this account.

import { objectField, rowsField } from '../../read.mjs';
import {
    isObject, mismatch, needBoolean, needInteger, needNumber, needObject, needString,
} from './analysis-common.mjs';
import { APP_HEADERS } from './common.mjs';
import { nameOf } from './market-common.mjs';

/** The Douyin app id the review page sends (author_info.app_id of the answer). */
export const LIVE_APP_ID = '1128';
export const CONV_ONLY = Object.freeze([['Agw-Js-Conv', 'str']]);
export { APP_HEADERS };

/** 00:00 Beijing time of a YYYY-MM-DD as epoch seconds (p_date). */
export const epochOf = (date) => Date.parse(`${date}T00:00:00+08:00`) / 1000;

/** The unit words and what this project calls them (null: no name, the word is kept). */
export const UNIT_WORDS = Object.freeze({ nan: 'none', number: 'count', price: 'fen', ratio: 'ratio', time: 'time' });

/**
 * One { unit, value } figure as { value, unit, unitName }: unit is the platform's word (required text), value a finite number — or null when the unit is nan (no value). A
 * missing value is fine only under unit nan; anything else that is not a finite number is SCHEMA_MISMATCH.
 */
export function figureOf(x, what, label) {
    if (!isObject(x)) throw mismatch(what, `${label} is ${x === undefined ? 'missing' : 'not an object'}`);
    if (typeof x.unit !== 'string' || x.unit === '') throw mismatch(what, `${label} has no unit word`);
    const unitName = nameOf(UNIT_WORDS, x.unit);
    if (x.unit === 'nan') {
        if (x.value !== undefined && (typeof x.value !== 'number' || !Number.isFinite(x.value))) throw mismatch(what, `${label} has a value that is not a number`);
        return { value: null, unit: x.unit, unitName };
    }
    if (typeof x.value !== 'number' || !Number.isFinite(x.value)) throw mismatch(what, `${label} has ${x.value === undefined ? 'no value' : 'a value that is not a number'}`);
    return { value: x.value, unit: x.unit, unitName };
}

/** A figure that may be an empty object or absent (total_value was {}): null then; a present non-empty one must be well-formed. */
export function optionalFigure(x, what, label) {
    if (x === undefined || x === null) return null;
    if (isObject(x) && Object.keys(x).length === 0) return null;
    return figureOf(x, what, label);
}

const text = (obj, key, what) => {
    const v = obj?.[key];
    if (typeof v !== 'string') throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : 'not a string'}`);
    return v === '' ? null : v;
};
const word = (obj, key, what) => {
    const v = obj?.[key];
    if (typeof v !== 'string' || v === '') throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : typeof v === 'string' ? 'empty' : 'not a string'}`);
    return v;
};
const digitsId = (v, what, label) => {
    if (typeof v === 'string' && /^\d{1,32}(_\d+)?$/.test(v)) return v;
    throw mismatch(what, `${label} is ${v === undefined ? 'missing' : 'not an id'}`);
};

/** An author / account object { app_id, author_id, author_name, author_type, aweme_id, … } as { appId, authorId, name, type, awemeId }. */
export function authorOf(a, what) {
    if (!isObject(a)) throw mismatch(what, 'the account is not an object');
    return { appId: needInteger(a, 'app_id', what), authorId: digitsId(a.author_id, what, 'author_id'), name: text(a, 'author_name', what), type: needInteger(a, 'author_type', what), awemeId: text(a, 'aweme_id', what) };
}

// ---- the account list ---------------------------------------------------------------------------------------------------------------

/** live_review/account_list: data.author_list = [{ app_id, author_id, author_img, author_name, author_type, aweme_id }] (1 in the capture). Returns { accounts }. */
export function accountsOf(json, what) {
    const data = objectField(json, 'data', what);
    const accounts = rowsField(data, 'author_list', what, { id: 'author_id' }).map((a) => authorOf(a, `${what} account`));
    const ids = accounts.map((a) => a.authorId);
    if (new Set(ids).size !== ids.length) throw mismatch(what, '"author_list" lists an account twice');
    return { accounts };
}

// ---- the review answers ------------------------------------------------------------------------------------------------------------

/** account_overview: data = { author_info: { app_id, author_id, author_img, author_level, author_name, author_type, aweme_id, industry_name }, index_data: [4 × { index_name, index_display, index_tip, value, change_value, total_value }] }. */
export function overviewOf(json, what) {
    const data = objectField(json, 'data', what);
    const info = needObject(data, 'author_info', what);
    const author = { ...authorOf(info, `${what} author_info`), level: needInteger(info, 'author_level', what), industry: text(info, 'industry_name', what) };
    const names = new Set();
    const indexes = rowsField(data, 'index_data', what, { id: 'index_name' }).map((d, i) => {
        const w = `${what} index_data[${i}]`;
        const code = word(d, 'index_name', w);
        if (names.has(code)) throw mismatch(what, `"index_data" lists ${code.slice(0, 30)} twice`);
        names.add(code);
        return { index: code, label: text(d, 'index_display', w), tip: text(d, 'index_tip', w), value: figureOf(d.value, w, 'value'), change: figureOf(d.change_value, w, 'change_value'), total: optionalFigure(d.total_value, w, 'total_value') };
    });
    return { author, indexes };
}

/** formula_info: data.card_list = [5 × { index_name, index_display, index_tip, index_value, excellent_value, change, excellent_compared }]. */
export function cardsOf(json, what) {
    const data = objectField(json, 'data', what);
    const names = new Set();
    const cards = rowsField(data, 'card_list', what, { id: 'index_name' }).map((c, i) => {
        const w = `${what} card_list[${i}]`;
        const code = word(c, 'index_name', w);
        if (names.has(code)) throw mismatch(what, `"card_list" lists ${code.slice(0, 30)} twice`);
        names.add(code);
        return {
            index: code, label: text(c, 'index_display', w), tip: text(c, 'index_tip', w), value: figureOf(c.index_value, w, 'index_value'), excellent: figureOf(c.excellent_value, w, 'excellent_value'),
            change: figureOf(c.change, w, 'change'), excellentCompared: figureOf(c.excellent_compared, w, 'excellent_compared'),
        };
    });
    return { cards };
}

/** abnormal_overview: data = { ad_roi_info: { version }, days_cnt (text), flow_fluctuate_cnt, flow_low_cnt (whole numbers), room_info (an object: {} when no room is flagged) }. */
export function abnormalOf(json, what) {
    const data = objectField(json, 'data', what);
    const roi = needObject(data, 'ad_roi_info', what);
    return {
        days: text(data, 'days_cnt', what), flowFluctuateCount: needInteger(data, 'flow_fluctuate_cnt', what), flowLowCount: needInteger(data, 'flow_low_cnt', what),
        roiVersion: needInteger(roi, 'version', what), roomInfo: needObject(data, 'room_info', what),
    };
}

/** roi_info: data.ad_roi_info = { version } (a whole number). */
export function roiOf(json, what) {
    const data = objectField(json, 'data', what);
    return { roiVersion: needInteger(needObject(data, 'ad_roi_info', what), 'version', what) };
}

/** query_index: data.index_list = [6 × { index_code, index_name }]. */
export function indexesOf(json, what) {
    const data = objectField(json, 'data', what);
    const codes = new Set();
    const indexes = rowsField(data, 'index_list', what, { id: 'index_code' }).map((x, i) => {
        const code = word(x, 'index_code', `${what} index_list[${i}]`);
        if (codes.has(code)) throw mismatch(what, `"index_list" lists ${code.slice(0, 30)} twice`);
        codes.add(code);
        return { code, name: text(x, 'index_name', `${what} index_list[${i}]`) };
    });
    return { indexes };
}

/** A scalar the page passes on as it is (text or a finite number): a chart label, a series key. */
function scalar(obj, key, what) {
    const v = obj?.[key];
    if (typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v))) return v;
    throw mismatch(what, `"${key}" is ${v === undefined ? 'missing' : 'neither text nor a number'}`);
}

/**
 * live_trend: data.index_trend = { unit: { <index_code>: word }, trends: [point] }. The trends list was EMPTY in the capture (no live session); a point is read as the page's chart code
 * reads it (compass/content/static/js/async/6699.d758f089.js: xField horizontal, yField vertical, groupBy point_name, tooltip date_time / display_name, and problem_room_info { room_id,
 * start_time, problem_index { index_name, index_value } } for a flagged point): horizontal and point_name text or number, vertical a number, date_time (epoch seconds), display_name and
 * problem_room_info optional. `code` is the index the request asked for: the unit map must name it.
 */
export function trendOf(json, what, code) {
    const data = objectField(json, 'data', what);
    const trend = needObject(data, 'index_trend', what);
    const unit = needObject(trend, 'unit', what);
    if (typeof unit[code] !== 'string' || unit[code] === '') throw mismatch(what, `"index_trend.unit" does not name the requested index ${code}`);
    const points = rowsField(trend, 'trends', what).map((p, i) => {
        const w = `${what} trends[${i}]`;
        if (!isObject(p)) throw mismatch(what, `trends[${i}] is not an object`);
        const out = { label: scalar(p, 'horizontal', w), value: needNumber(p, 'vertical', w), series: scalar(p, 'point_name', w), timestamp: null, name: null, problemRoom: null };
        if (p.date_time !== undefined && p.date_time !== null) out.timestamp = needInteger(p, 'date_time', w);
        if (p.display_name !== undefined && p.display_name !== null) out.name = text(p, 'display_name', w);
        if (p.problem_room_info !== undefined && p.problem_room_info !== null) {
            const r = needObject(p, 'problem_room_info', w);
            out.problemRoom = { roomId: digitsId(r.room_id, w, 'problem_room_info.room_id'), startTime: r.start_time === undefined || r.start_time === null ? null : needInteger(r, 'start_time', w), problemIndex: r.problem_index ?? null };
        }
        return out;
    });
    return { index: code, unit: { word: unit[code], name: nameOf(UNIT_WORDS, unit[code]) }, points };
}

/**
 * trend_analysis_table: data = { ad_roi_info, data_head: [{ index_name, index_display }], data_result: [row], index_groups: [{ group_name, group_display, list: [{ index_name,
 * index_display }] }], index_selected: [names] } (7 heads, 4 groups of 2 / 7 / 5 / 16 indexes, 7 selected in the capture; data_result EMPTY). A row is read as the page's column builder
 * reads it (6699.d758f089.js `Pu`): room_id (an id), room_title, room_cover, live_start_time (text), live_duration, one { value, unit } figure per head (except live_start_ts, which the
 * page shows from live_start_time / live_duration), diagnosis_result (a list of texts) and operation { show_detail, live_room_id, diagnose_flow_decline, diagnose_flow_low }.
 */
export function tableOf(json, what) {
    const data = objectField(json, 'data', what);
    const heads = rowsField(data, 'data_head', what, { id: 'index_name' }).map((h, i) => ({ indicator: word(h, 'index_name', `${what} data_head[${i}]`), label: text(h, 'index_display', `${what} data_head[${i}]`) }));
    if (new Set(heads.map((h) => h.indicator)).size !== heads.length) throw mismatch(what, '"data_head" lists a column twice');
    const groups = rowsField(data, 'index_groups', what).map((g, i) => {
        const w = `${what} index_groups[${i}]`;
        if (!isObject(g)) throw mismatch(what, `index_groups[${i}] is not an object`);
        return {
            group: word(g, 'group_name', w), label: text(g, 'group_display', w),
            indexes: rowsField(g, 'list', w, { id: 'index_name' }).map((x, j) => ({ indicator: word(x, 'index_name', `${w} list[${j}]`), label: text(x, 'index_display', `${w} list[${j}]`) })),
        };
    });
    const selected = rowsField(data, 'index_selected', what).map((s) => {
        if (typeof s !== 'string' || s === '') throw mismatch(what, '"index_selected" holds an entry that is not a text');
        return s;
    });
    const metricHeads = heads.map((h) => h.indicator).filter((n) => n !== 'live_start_ts');
    const rows = rowsField(data, 'data_result', what).map((r, i) => {
        const w = `${what} data_result[${i}]`;
        if (!isObject(r)) throw mismatch(what, `data_result[${i}] is not an object`);
        const metrics = {};
        for (const name of metricHeads) metrics[name] = r[name] === undefined || r[name] === null ? null : figureOf(r[name], w, name);
        const diagnosis = r.diagnosis_result === undefined || r.diagnosis_result === null ? [] : r.diagnosis_result;
        if (!Array.isArray(diagnosis) || diagnosis.some((d) => typeof d !== 'string')) throw mismatch(w, '"diagnosis_result" is not a list of texts');
        let operation = null;
        if (r.operation !== undefined && r.operation !== null) {
            const o = needObject(r, 'operation', w);
            operation = {
                showDetail: o.show_detail === undefined || o.show_detail === null ? null : needBoolean(o, 'show_detail', w), liveRoomId: o.live_room_id === undefined || o.live_room_id === null ? null : digitsId(o.live_room_id, w, 'operation.live_room_id'),
                diagnoseFlowDecline: o.diagnose_flow_decline === undefined || o.diagnose_flow_decline === null ? null : needBoolean(o, 'diagnose_flow_decline', w), diagnoseFlowLow: o.diagnose_flow_low === undefined || o.diagnose_flow_low === null ? null : needBoolean(o, 'diagnose_flow_low', w),
            };
        }
        return {
            roomId: digitsId(r.room_id, w, 'room_id'), title: text(r, 'room_title', w), cover: r.room_cover === undefined || r.room_cover === null ? null : text(r, 'room_cover', w),
            startTime: r.live_start_time === undefined || r.live_start_time === null ? null : text(r, 'live_start_time', w), duration: r.live_duration === undefined || r.live_duration === null ? null : figureOf(r.live_duration, w, 'live_duration'),
            metrics, diagnosis, operation,
        };
    });
    const ids = rows.map((r) => r.roomId);
    if (new Set(ids).size !== ids.length) throw mismatch(what, '"data_result" lists a live room twice');
    return { columns: heads, groups, selected, rows };
}

/** The three product boards and the field each board's amount is read from (the page's own table: 6699-family chunk 7506.2d44879a.js, the 热卖商品榜top5): amount key and the unit the page fixes. */
export const BOARDS = Object.freeze({
    pay_amt_board: { amount: 'pay_amt', unit: 'price', title: '成交高' },
    gpm_board: { amount: 'gpm', unit: 'price', title: '转化多' },
    new_pay_ucnt_board: { amount: 'new_pay_ucnt', unit: 'number', title: '新客多' },
});

/**
 * product_board_v2: data = { pay_amt_board, gpm_board, new_pay_ucnt_board: [row] } — all three EMPTY in the capture. A row is read as the page's board reads it (7506.2d44879a.js): product_id
 * (an id), product_name, product_img, ecom_live_cnt (a whole number: how many live sessions sold it) and the board's amount key as a plain number — pay_amt and gpm in the unit the page fixes for
 * the board (price = fen), new_pay_ucnt a count. A row without its amount key is shown by the page as 0; here it is a changed answer.
 */
export function productsOf(json, what) {
    const data = objectField(json, 'data', what);
    const boards = {};
    for (const [key, b] of Object.entries(BOARDS)) {
        boards[key] = {
            title: b.title, amount: { key: b.amount, unit: b.unit, unitName: nameOf(UNIT_WORDS, b.unit) },
            rows: rowsField(data, key, what).map((r, i) => {
                const w = `${what} ${key}[${i}]`;
                if (!isObject(r)) throw mismatch(what, `${key}[${i}] is not an object`);
                return { productId: digitsId(r.product_id, w, 'product_id'), name: text(r, 'product_name', w), image: r.product_img === undefined || r.product_img === null ? null : text(r, 'product_img', w), liveCount: needInteger(r, 'ecom_live_cnt', w), amount: needNumber(r, b.amount, w) };
            }),
        };
        const ids = boards[key].rows.map((r) => r.productId);
        if (new Set(ids).size !== ids.length) throw mismatch(what, `"${key}" lists a product twice`);
    }
    return { boards };
}

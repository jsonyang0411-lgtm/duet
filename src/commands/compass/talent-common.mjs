// Shared readers of the COOPERATING-TALENT (合作达人) answers of 罗盘 — 达人 › 合作达人 (pages /shop/talent-core-analysis - the capture talent-core - and /shop/talent-list; CP-09): the cards of a section (data overview,
// search analysis, user analysis) and the top lists. Read only. The talents are the creators the shop cooperates with; what is read is what the pages list about them (name, ids,
// figures), nothing about their audience as individuals.
//
// The requests (captured 2026-09-28; eight GETs on /compass_api/shop/author/cooperate/…): date_type 21 and end_date "YYYY/MM/DD 00:00:00" (the date picker's last day with data: yesterday in the
// daytime, see below) — NO begin_date: 21 is "近7天" on the other 罗盘 pages (common.mjs WINDOWS) and the answers' daily series ended on end_date and held 7 days. The header `Agw-Js-Conv: str` alone
// (every captured request of these endpoints carries it and none x-e2e-platform; analysis-common.mjs CONV_HEADERS). The top lists add index_name, channel_type live and content_type author — the
// page's default selection; no other value has been seen sent, so none is offered.
//
// The window's dates are the page's date picker's, not the clock's (CHANGED 2026-10-10). The 合作达人 data page (/shop/talent-core-analysis; its capture is talent-core.json) asks GET
// /compass_api/config_center/data_range_v2 with data_type shop_author_cooperate and path /shop/talent-core-analysis before any of its sections (capture talent-core.json, 2026-09-28: the configuration
// at record 67, the sections' requests at 76 … 85), and the page code makes every section take date_type and end_date from that picker, none before it has given them: the page component builds the
// picker with bizType "shop_author_cooperate" and keeps its value as dateInfo (compass_cooperation/static/js/async/shop_talent_analysis_core.7cba5c97.js @35496); the card lists of 数据概览 and 用户分析
// (@7003) and their top lists (@11358) and the 搜索分析 section (@31730) send { date_type, end_date, activity_id } from that dateInfo and only once it is set. The request functions are the module 69646
// of 220.473e4db0.js (export table @87851: Jy data_overview/card_list, WS data_overview/top_list, vr user_analysis/card_list, e9 user_analysis/top_list, eX search_analysis/card_list, Z0
// search_analysis/top_keyword). The page has ONE picker, so there is no choice between pickers. The three commands (talent-overview, talent-search, talent-audience) name it as CORE_PICKER and read its
// configuration first and alone through runParts' spec.picker (picker-window.mjs); the window is the picker's 近7天: the configuration's range for date type 21 when it sets both dates, else the 7 days
// ending its max_date, the last day the platform has data for - usually yesterday, in the early hours the day before. The series the cards answer are the 7 days ENDING on end_date whatever the
// range starts at (dayLabels): the requests carry date_type 21 and end_date only, so the platform counts the days; the result's window.begin is the picker's own. The page's default window is 近7天: both
// pages take date_tab_type (and begin_date / end_date) from the URL and hand date_tab_type alone to the function that gives the picker its default type (module 30837 of
// compass_cooperation/static/js/async/444.cf893708.js, @178; the calls are shop_talent_list.92d440eb.js @52898 and shop_talent_analysis_core.7cba5c97.js @35474), which answers the picker type of
// date_tab_type 2 / 3 / 4 / 21 / 23 / 100 (day, week, month, seven, thirty, promotion) and for any other value, a URL without the parameter included, Uv.seven (module 41215 of 831.805687a9.js) - so what the
// commands send, date_type 21, is the page's default, as it is what every captured request of both pages carries.
//
// The answers (2026-09-28) carry the gateway's status block BaseResp { StatusCode 0, StatusMessage "" } beside st 0 — except the talent list, which has none. Units are STRINGS
// (price, number, ratio: analysis-common.mjs stringFigure; price = fen). A card of the overview and user sections:
//   { index_name, index_display, index_type "" (empty on every card), hover_tip (the page's explanation), value { unit, value }, benchmark { unit "ratio", value (a fraction) },
//     trend: [7 × { date_time 0, display_name, horizontal "MM/DD", point_name (= index_name), vertical }] — one point per day of the 7 days ending at the window's last day (end_date), ascending;
//     channel_trend: [4 series × 7 days, the same point fields; point_name product_card | video | live | other_content, display_name the channel's own label];
//     child_cards: [3 × { index_name (= the card's), index_type live | video | product_card, index_display, hover_tip, index_level (on some), value, benchmark }] }
//   Whether the days, the channels or the children ADD UP to the card's value differs by indicator (a distinct-user count does not add up): nothing is asserted about sums. The
//   trend and channel points are in the card's own unit (on the price cards the days summed to the value). What `benchmark` is (a fraction in 0..1 on every card) is not
//   established — the platform's name is kept.
// A card of the search section: { index_name, index_display, index_level 1, hover_tip, index_type "", value, benchmark, index_list: [3 × { name live | video | product_card,
//   display, value { unit "ratio", value } }] } (the channel split); the top-keyword cards: { index_display, index_name "", index_type "", hover_tip, value { unit "ratio", value } }.
// A top list: { data_head: [{ index_display, index_name }] (rank, author_item, val, ratio, opt), data_result: [{ author_item { id, name, short_id, cover_url }, rank, val { unit,
//   value }, ratio { unit "ratio", value (0..1) } }] } — ranks ascending from 1, val descending.
//
// Not seen: an empty card list, a card without its children or a channel that misses a day, a list with more rows than the 2 of the capture, another channel_type, content_type
// or index_name. HTTP form: not yet checked.

import { rowsField } from '../../read.mjs';
import {
    isObject, maybe, mmdd, needBaseResp, needId, needInteger, needNumber, needObject, needString, stringFigure,
} from './analysis-common.mjs';
import { dayStamp, mismatch } from './common.mjs';
import { daysEndingAt } from './day-chart-common.mjs';

/** The window every cooperating-talent request carries: date_type 21 (近7天) and end_date, no begin_date. */
export const TALENT_WINDOW = 'last7';
export const talentQuery = (w) => ({ date_type: w.dateType, end_date: dayStamp(w.end) });

/** The date picker of the 合作达人 data page (/shop/talent-core-analysis), which serves the three sections: its configuration is read first, and the window follows from it (see the header). */
export const CORE_PICKER = Object.freeze({ biz: 'shop_author_cooperate', path: '/shop/talent-core-analysis' });

/** A required non-empty text. */
export function needName(obj, key, what) {
    const v = needString(obj, key, what);
    if (v === null) throw mismatch(what, `"${key}" is empty`);
    return v;
}

/** The days a card's daily series holds: date_type 21 is 近7天, and the requests carry end_date only, so the platform counts them (capture talent-core.json: 7 points ending on end_date). */
const SERIES_DAYS = 7;

/** The labels of the series' days as the answers write them, "MM/DD": the 7 days ending on the window's last day (not the picker's range, which the request does not carry). */
const dayLabels = (w) => daysEndingAt(w.end, SERIES_DAYS).map(mmdd);

/** Checks a daily series against `days`, the 7 days ending at the window's last day (an empty list is empty; else exactly those days, in order) and returns the points as { label, value }. */
function dailyPoints(list, days, what) {
    if (list.length === 0) return [];
    if (list.length !== days.length) throw mismatch(what, `has ${list.length} points, not the ${days.length} days of the window`);
    return list.map((p, i) => {
        const w = `${what} point ${i}`;
        if (!isObject(p)) throw mismatch(w, 'is not an object');
        if (p.horizontal !== days[i]) throw mismatch(w, `is labelled ${JSON.stringify(String(p.horizontal).slice(0, 12))} where the window's day is ${days[i]}`);
        return { label: p.horizontal, value: needNumber(p, 'vertical', w) };
    });
}

/** The trend of a card: one point per day of the 7 days ending at the window's last day, every point named after the card. */
function cardTrend(list, name, days, what) {
    const points = dailyPoints(list, days, what);
    list.forEach((p, i) => { if (p.point_name !== name) throw mismatch(`${what} point ${i}`, `"point_name" is not the card's "${name}"`); });
    return points;
}

/** The channel series of a card: the points grouped by point_name, each group those 7 days; a channel is { channel, label, points }. */
function channelSeries(list, days, what) {
    const groups = new Map();
    list.forEach((p, i) => {
        if (!isObject(p)) throw mismatch(what, `point ${i} is not an object`);
        const name = needName(p, 'point_name', `${what} point ${i}`);
        groups.set(name, [...(groups.get(name) ?? []), p]);
    });
    return [...groups].map(([channel, pts]) => {
        const w = `${what} channel ${channel}`;
        const labels = new Set(pts.map((p) => p.display_name));
        if (labels.size !== 1) throw mismatch(w, 'has more than one display_name');
        return { channel, label: needString(pts[0], 'display_name', w), points: dailyPoints(pts, days, w) };
    });
}

const levelOf = (obj, what) => maybe(obj, 'index_level', what, (x) => Number.isSafeInteger(x), 'a whole number');

/** The cards of the overview and user sections (card_list): each { indicator, label, tip, value, benchmark, trend, channels, children }. Exported for tests. */
export function talentCards(json, what, w) {
    needBaseResp(json, what);
    const days = dayLabels(w);
    return {
        cards: rowsField(json, 'data', what).map((c, i) => {
            const cw = `${what} card ${i}`;
            if (!isObject(c)) throw mismatch(what, `card ${i} is not an object`);
            const indicator = needName(c, 'index_name', cw);
            return {
                indicator, label: needString(c, 'index_display', cw), tip: needString(c, 'hover_tip', cw),
                value: stringFigure(c.value, `${cw} value`), benchmark: stringFigure(c.benchmark, `${cw} benchmark`),
                trend: cardTrend(rowsField(c, 'trend', cw), indicator, days, `${cw} trend`),
                channels: channelSeries(rowsField(c, 'channel_trend', cw), days, `${cw} channel_trend`),
                children: rowsField(c, 'child_cards', cw).map((k, j) => {
                    const kw = `${cw} child ${j}`;
                    if (!isObject(k)) throw mismatch(cw, `child ${j} is not an object`);
                    if (needName(k, 'index_name', kw) !== indicator) throw mismatch(kw, `"index_name" is not the card's "${indicator}"`);
                    return {
                        channel: needName(k, 'index_type', kw), label: needString(k, 'index_display', kw), tip: needString(k, 'hover_tip', kw), level: levelOf(k, kw),
                        value: stringFigure(k.value, `${kw} value`), benchmark: stringFigure(k.benchmark, `${kw} benchmark`),
                    };
                }),
            };
        }),
    };
}

/** The cards of the search section (card_list): each { indicator, label, tip, level, value, benchmark, breakdown: [{ channel, label, value }] }. Exported for tests. */
export function searchCards(json, what) {
    needBaseResp(json, what);
    return {
        cards: rowsField(json, 'data', what).map((c, i) => {
            const cw = `${what} card ${i}`;
            if (!isObject(c)) throw mismatch(what, `card ${i} is not an object`);
            return {
                indicator: needName(c, 'index_name', cw), label: needString(c, 'index_display', cw), tip: needString(c, 'hover_tip', cw), level: levelOf(c, cw),
                value: stringFigure(c.value, `${cw} value`), benchmark: stringFigure(c.benchmark, `${cw} benchmark`),
                breakdown: rowsField(c, 'index_list', cw).map((x, j) => {
                    const xw = `${cw} index_list[${j}]`;
                    if (!isObject(x)) throw mismatch(cw, `index_list[${j}] is not an object`);
                    return { channel: needName(x, 'name', xw), label: needString(x, 'display', xw), value: stringFigure(x.value, `${xw} value`) };
                }),
            };
        }),
    };
}

/** The top-keyword cards (top_keyword): each { label, tip, value }; the platform gave them no index_name. Exported for tests. */
export function keywordCards(json, what) {
    needBaseResp(json, what);
    return {
        cards: rowsField(json, 'data', what).map((c, i) => {
            const cw = `${what} card ${i}`;
            if (!isObject(c)) throw mismatch(what, `card ${i} is not an object`);
            return { label: needString(c, 'index_display', cw), tip: needString(c, 'hover_tip', cw), value: stringFigure(c.value, `${cw} value`) };
        }),
    };
}

/**
 * A top list (top_list): { heads: [{ indicator, label }], rows: [{ rank, authorId, name, shortId, value, share }] }; `indicator` is the index_name the request carried. The rows'
 * ranks must ascend, no author may be listed twice, the shares are fractions and the values share one unit (all of it as in the capture). Exported for tests.
 */
export function talentTop(json, what, indicator) {
    needBaseResp(json, what);
    const data = needObject(json, 'data', what);
    const heads = rowsField(data, 'data_head', what).map((h, i) => {
        if (!isObject(h)) throw mismatch(what, `data_head[${i}] is not an object`);
        return { indicator: needName(h, 'index_name', `${what} data_head[${i}]`), label: needString(h, 'index_display', `${what} data_head[${i}]`) };
    });
    const rows = rowsField(data, 'data_result', what).map((r, i) => {
        const rw = `${what} row ${i}`;
        if (!isObject(r)) throw mismatch(what, `row ${i} is not an object`);
        const a = needObject(r, 'author_item', rw);
        const ratio = stringFigure(r.ratio, `${rw} ratio`, 'ratio');
        if (ratio.value < 0 || ratio.value > 1) throw mismatch(rw, 'a share is not a fraction between 0 and 1');
        return {
            rank: needInteger(r, 'rank', rw), authorId: needId(a.id, rw, 'author_item.id'), name: needString(a, 'name', `${rw} author_item`), shortId: needString(a, 'short_id', `${rw} author_item`),
            value: stringFigure(r.val, `${rw} val`), share: ratio.value,
        };
    });
    for (let i = 1; i < rows.length; i += 1) {
        if (rows[i].rank <= rows[i - 1].rank) throw mismatch(what, `row ${i} is not ranked after row ${i - 1}`);
        if (rows[i].value.unitCode !== rows[0].value.unitCode) throw mismatch(what, `row ${i} is in another unit than row 0`);
    }
    if (new Set(rows.map((r) => r.authorId)).size !== rows.length) throw mismatch(what, 'an author is listed twice');
    return { indicator, heads, rows };
}

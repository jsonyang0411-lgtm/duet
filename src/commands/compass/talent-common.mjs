// Shared readers of the COOPERATING-TALENT (合作达人) answers of 罗盘 — 达人 › 合作达人 (pages /shop/talent-core and /shop/talent-list; CP-09): the cards of a section (data overview,
// search analysis, user analysis) and the top lists. Read only. The talents are the creators the shop cooperates with; what is read is what the pages list about them (name, ids,
// figures), nothing about their audience as individuals.
//
// The requests (captured 2026-09-28; eight GETs on /compass_api/shop/author/cooperate/…): date_type 21 and end_date "YYYY/MM/DD 00:00:00" (yesterday) — NO begin_date: 21 is
// "近7天" on the other 罗盘 pages (common.mjs WINDOWS) and the answers' daily series ended on end_date and held 7 days. The header `Agw-Js-Conv: str` alone (every captured request
// of these endpoints carries it and none x-e2e-platform; analysis-common.mjs CONV_HEADERS). The top lists add index_name, channel_type live and content_type author — the page's
// default selection; no other value has been seen sent, so none is offered.
//
// The answers (2026-09-28) carry the gateway's status block BaseResp { StatusCode 0, StatusMessage "" } beside st 0 — except the talent list, which has none. Units are STRINGS
// (price, number, ratio: analysis-common.mjs stringFigure; price = fen). A card of the overview and user sections:
//   { index_name, index_display, index_type "" (empty on every card), hover_tip (the page's explanation), value { unit, value }, benchmark { unit "ratio", value (a fraction) },
//     trend: [7 × { date_time 0, display_name, horizontal "MM/DD", point_name (= index_name), vertical }] — one point per window day, ascending, ending on end_date;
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
    isObject, maybe, mmdd, needBaseResp, needId, needInteger, needNumber, needObject, needString, stringFigure, windowDays,
} from './analysis-common.mjs';
import { dayStamp, mismatch } from './common.mjs';

/** The window every cooperating-talent request carries: date_type 21 (近7天) and end_date, no begin_date. */
export const TALENT_WINDOW = 'last7';
export const talentQuery = (w) => ({ date_type: w.dateType, end_date: dayStamp(w.end) });

/** A required non-empty text. */
export function needName(obj, key, what) {
    const v = needString(obj, key, what);
    if (v === null) throw mismatch(what, `"${key}" is empty`);
    return v;
}

/** The labels of the window's days as the answers write them, "MM/DD". */
const dayLabels = (w) => windowDays(w).map(mmdd);

/** Checks a daily series against the window (an empty list is empty; else exactly the window's days, in order) and returns the points as { label, value }. */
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

/** The trend of a card: one point per window day, every point named after the card. */
function cardTrend(list, name, days, what) {
    const points = dailyPoints(list, days, what);
    list.forEach((p, i) => { if (p.point_name !== name) throw mismatch(`${what} point ${i}`, `"point_name" is not the card's "${name}"`); });
    return points;
}

/** The channel series of a card: the points grouped by point_name, each group the window's days; a channel is { channel, label, points }. */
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

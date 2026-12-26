// What the 渠道商品 list and the 创建渠道品 main-item picker report about their own filters (result.filtersChecked, src/filter-report.mjs), and about the order they asked for. Pure.
//
// The platform silently drops a filter it does not understand, so a result must never look "checked" when nothing was: each filter says what was asked, the rule the rows were held to, how
// many rows it could be held to and — for the rest — why not.
//   * is_channel is held to every row (readChannelRows / readPickerRows refuse a row that says otherwise: the view was not applied);
//   * the list's `tab` (card_type) has no platform statement of its own: the four tabs named after a row field (已冻结 → item_freeze, 审核中 / 审核驳回 / 审核通过 → check_status) are held to
//     that field as the page's own label reads it — a PARTIAL rule (the tab's real rule is the platform's: a re-audited item showed check_status 2 beside item_audit_status 2, so a row
//     that reads otherwise is listed as unchecked, never refused); the other tabs have no row field at all;
//   * the keyword (whole_keywords, the search box: 商品名称 / 商品ID / 商品货号) is held to the rows that show the text — the platform matches words and may match more than a row shows, so a
//     row without the text is listed as unchecked, never dropped;
//   * the order (create_time, newest first) is held to every pair of rows that carry it, over the whole read.

import { filterEntry, settle, unverifiedFilters, unverifiedRow } from '../filter-report.mjs';

/** The tabs whose page label names a row field: tab → { field, holds, says }. Every other tab has no row rule. */
const TAB_RULES = Object.freeze({
    freeze: { field: 'item_freeze', holds: (v) => v === true, says: 'item_freeze is true (已冻结)' },
    auditing: { field: 'check_status', holds: (v) => v === 2, says: 'check_status is 2 (审核中)' },
    'audit-reject': { field: 'check_status', holds: (v) => v === 3, says: 'check_status is 3 (审核驳回)' },
    'audit-resolve': { field: 'check_status', holds: (v) => v === 1, says: 'check_status is 1 (审核通过)' },
});

const present = (keyword) => keyword !== undefined && keyword !== null && String(keyword) !== '';

/**
 * The search box held to the rows: the text is part of a row's item_name, item_id or article_no (any case); a row that does not show it may still be a word match of the platform's, so it
 * is listed as unchecked. `rows` are the platform's rows.
 */
export function keywordFilter(rows, keyword) {
    const entry = filterEntry('keyword', String(keyword), 'the text is part of the row\'s item_name, item_id or article_no (the platform may match more: word segments)');
    const needle = String(keyword).toLowerCase();
    for (const row of rows) {
        const hay = [row?.item_name, row?.item_id, row?.article_no].filter((x) => typeof x === 'string').map((x) => x.toLowerCase());
        if (hay.some((h) => h.includes(needle))) entry.rows_checked += 1;
        else unverifiedRow(entry, 'no_row_check', 'neither the name, the id nor the article number of the row contains the text: the platform may have matched a word of it');
    }
    return settle(entry, rows.length);
}

/**
 * The order the request asked for (search_order create_time desc) held to the rows as they came, page after page: a row newer than the one before it means the platform did not apply the
 * order, or the list moved between two pages. Rows that tie keep the platform's order. At least two rows carrying create_time are needed to say anything; fewer is unverified.
 */
export function orderFilter(rows) {
    const entry = filterEntry('order', 'create_time desc', 'create_time never rises from one row to the next, over the whole read (rows that tie keep the platform\'s order)');
    let previous = null;
    for (const row of rows) {
        const t = row?.create_time;
        if (!Number.isFinite(t)) { unverifiedRow(entry, 'field_missing', 'create_time is absent'); previous = null; continue; }
        if (previous !== null) {
            if (t <= previous) entry.rows_checked += 1;
            else unverifiedRow(entry, 'no_row_check', 'a row is newer than the one before it: the platform did not apply the order, or the list moved between two pages');
        }
        previous = t;
    }
    // the first row has nothing before it: `rows_checked` counts the rows that have a neighbour above them, so one row checks nothing — and says why
    if (rows.length === 1) unverifiedRow(entry, 'no_row_check', 'a single row has no neighbour to be ordered against');
    return settle(entry, rows.length);
}

/**
 * The filters of the channel item list: is_channel (every row), the tab (partial, or unchecked), the keyword, the order. `rows` are the platform's rows, `tab` the tab asked for.
 */
export function listFilters(rows, { tab, keyword } = {}) {
    const channel = filterEntry('is_channel', true, 'every row says is_channel true (a channel item)');
    channel.rows_checked = rows.length;
    const out = [settle(channel, rows.length)];
    if (tab !== undefined && tab !== 'all') {
        const rule = TAB_RULES[tab];
        if (rule) {
            const entry = filterEntry('tab', tab, `${rule.says}: the page's own label for the tab; the platform's rule for it is not stated, so a row that reads otherwise is listed here, not refused`, 'partial');
            for (const row of rows) {
                const v = row?.[rule.field];
                if (v === undefined || v === null) unverifiedRow(entry, 'field_missing', `${rule.field} is absent`);
                else if (rule.holds(v)) entry.rows_checked += 1;
                else unverifiedRow(entry, 'no_row_check', `${rule.field} of the row is ${JSON.stringify(v)}, which is not what the tab's label says (${rule.says})`);
            }
            out.push(settle(entry, rows.length));
        } else {
            out.push(...unverifiedFilters([{ filter: 'tab', asked: tab }], rows.length, `no field of a row names the tab "${tab}": it cannot be checked on the rows`));
        }
    }
    if (present(keyword)) out.push(keywordFilter(rows, keyword));
    out.push(orderFilter(rows));
    return out;
}

/** True when a keyword is to be sent and reported (the empty text is not a filter). */
export const hasKeyword = present;

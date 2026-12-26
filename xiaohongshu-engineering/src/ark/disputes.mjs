// 投诉纠纷 (frontend `app-merchant-ticket`): 我被投诉 (/app-merchant/cs/appeal/list) and 售后纠纷 (/app-merchant/cs/arbitration/list) — the tickets users raise against the
// shop, and the after-sale disputes a refused refund turns into. Request builders, filter validation and answer parsers. Pure — no browser, no network. Read only:
// answering a ticket (POST cs/ticket/node/finish), creating one (POST cs/ticket/create), the ticket detail's uploads and every reply are not built.
//
// Requests as captured 2026-09-29 (both pages; X-S-Common x3 app-merchant-ticket, 1.0.4 — a signing profile of its own; every request is a GET):
//
//   GET ticket_center/tab_texts?searchType=BEEN_APPEALED | AFTERSALE_ARBITRATION   → data {texts: [{tabIdentifier, elements: [{text, showFankui}]}]}   (the rules text of each tab)
//   GET cs/ticket/list/seller?searchType&searchScope&pageNo&pageSize[&filters]     → data {entryList: [rows], total}
//   GET cs/ticket/issues?searchType=BEEN_APPEALED                                  → data {entryList: [{id, ticketIssueNo, issueName, parentNo, rootNo, sortNumber}]}
//
// The page code (public bundle, chunk index): the three tabs are searchScope WAIT_HANDLE (待处理), HANDLED (已处理) and PLATFORM (平台处理中); the filters of 我被投诉 are
// packageId (订单号), ticketNumber (工单号), 申请时间 (dateRange → beginTime / endTime), ticketIssueNo (投诉原因: the issues dictionary, values are ticketIssueNo) and
// progressStatus (投诉状态: WAIT_SELLER_HANDLE, WAIT_PLATFORM_CSA_HANDLE, USER_CANCEL_FINISH, APPEAL_RIGHT_FINISH, APPEAL_WRONG_FINISH); those of 售后纠纷 are packageId, ticketNumber,
// aftersaleTicketNo (售后单号), progressStatus (WAIT_SELLER_HANDLE, WAIT_PLATFORM_CSA_HANDLE, USER_CANCEL_FINISH, SELLER_DUTY_FINISH, NOT_SELLER_DUTY_FINISH, DEFAULT_FINISH) and 申请时间.
//
// What is known and what is not. The account has NO ticket in ANY tab of either page — every scope answers `entryList: []`, `total: 0` — so:
//   * the row shape has never been seen: the rows are counted, their key names are reported (so the shape can be built when one exists), the rows themselves are shown only
//     with --raw, marked sensitive (a ticket carries the buyer, their words and their photos);
//   * no filter can be checked against a row (nothing to check it on): every filter that was asked for is reported as unverified (`no_rows`, or `no_row_check` when rows came back
//     that this tool has no rule for) — and the platform does not tell an ignored parameter from a filter that matched nothing (an unknown searchScope, searchType and
//     progressStatus all answer `ok` and empty, exactly as a real one does);
//   * the 申请时间 filter (beginTime / endTime) is NOT built: the date picker's value format is unknown and nothing could confirm it;
//   * pageNo 0 is refused by the platform ("pageNum必须大于等于1", business code 999); a missing pageSize is accepted; 1000 is accepted (no ticket to say where it stops).

import { XhsError, usageError } from '../errors.mjs';
import { unverifiedFilters } from '../filter-report.mjs';
import { reportedTotal } from '../paging.mjs';

export const DISPUTE_APP = 'app-merchant-ticket';
export const DISPUTE_PATHS = Object.freeze({ list: 'edith:/cs/ticket/list/seller', texts: 'edith:/ticket_center/tab_texts', issues: 'edith:/cs/ticket/issues' });
export const DISPUTE_PAGE_MAX = 100;

export const SCOPES = Object.freeze({ wait: 'WAIT_HANDLE', handled: 'HANDLED', platform: 'PLATFORM' });
export const SCOPE_LABEL = Object.freeze({ WAIT_HANDLE: '待处理', HANDLED: '已处理', PLATFORM: '平台处理中' });

/** The progress states of each page's own filter (page code, `ec` and `eu`), with the page's words. */
const APPEAL_STATUS = Object.freeze({
    WAIT_SELLER_HANDLE: '等待卖家处理', WAIT_PLATFORM_CSA_HANDLE: '等待平台客服处理', USER_CANCEL_FINISH: '用户撤销申请-结单', APPEAL_RIGHT_FINISH: '投诉成立-结单', APPEAL_WRONG_FINISH: '投诉不成立-结单',
});
const ARBITRATION_STATUS = Object.freeze({
    WAIT_SELLER_HANDLE: '等待卖家处理', WAIT_PLATFORM_CSA_HANDLE: '等待平台客服处理', USER_CANCEL_FINISH: '用户撤销申请-结单', SELLER_DUTY_FINISH: '商家责任-结单', NOT_SELLER_DUTY_FINISH: '非商家责任-结单', DEFAULT_FINISH: '结单',
});

export const DISPUTE_TYPES = Object.freeze({
    appeal: Object.freeze({ searchType: 'BEEN_APPEALED', label: '我被投诉', page: '/app-merchant/cs/appeal/list', statuses: APPEAL_STATUS, issues: true, aftersaleNo: false }),
    arbitration: Object.freeze({ searchType: 'AFTERSALE_ARBITRATION', label: '售后纠纷', page: '/app-merchant/cs/arbitration/list', statuses: ARBITRATION_STATUS, issues: false, aftersaleNo: true }),
});

const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
const idText = (name, v) => {
    if (v === undefined) return '';
    const s = String(one(v)).trim();
    if (!/^[A-Za-z0-9_\-.]{1,64}$/.test(s)) throw usageError(`--${name} takes an id of letters, digits, "_", "-" or "." (at most 64 characters)`);
    return s;
};

/**
 * The filters of one run, validated. Nothing is sent that is not one of the page's own values. Option names are the CLI's. The issue code is checked against the
 * platform's dictionary by the command (it has to be read).
 */
export function disputeFilters(o = {}) {
    const typeName = one(o.type);
    if (typeName === undefined) throw usageError(`--type is required: ${Object.entries(DISPUTE_TYPES).map(([k, v]) => `${k} (${v.label})`).join(' | ')}`);
    const type = DISPUTE_TYPES[typeName];
    if (!type) throw usageError(`--type must be one of ${Object.keys(DISPUTE_TYPES).join(', ')} (got "${typeName}")`);
    const scopeName = String(one(o.scope ?? 'wait'));
    if (!Object.hasOwn(SCOPES, scopeName)) throw usageError(`--scope must be one of ${Object.keys(SCOPES).join(', ')} (got "${scopeName}"): the platform answers an unknown scope with an empty list, which looks like "none"`);
    const status = o.status === undefined ? '' : String(one(o.status));
    if (status !== '' && !Object.hasOwn(type.statuses, status)) {
        throw usageError(`--status ${status} is not a progress state of ${type.label} (allowed: ${Object.entries(type.statuses).map(([k, v]) => `${k} ${v}`).join(', ')}); the platform answers an unknown one with an empty list`);
    }
    const aftersaleNo = idText('aftersale-no', o['aftersale-no']);
    if (aftersaleNo && !type.aftersaleNo) throw usageError('--aftersale-no is a filter of 售后纠纷 only');
    const issue = idText('issue', o.issue);
    if (issue && !type.issues) throw usageError('--issue is a filter of 我被投诉 only (the page asks the issue dictionary for that page alone)');
    if (o.issues && !type.issues) throw usageError('--issues reads the issue dictionary, which the page asks for 我被投诉 only');
    return { typeName, type, scopeName, scope: SCOPES[scopeName], status, orderId: idText('order-id', o['order-id']), ticketNo: idText('ticket-no', o['ticket-no']), aftersaleNo, issue };
}

/** The list's query in the page's key order: type, scope, page, size, then the filters that were asked for. */
export function disputeQuery(f, { page, pageSize }) {
    if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1) throw usageError('page and page size are positive integers (the platform refuses page 0)');
    if (pageSize > DISPUTE_PAGE_MAX) throw usageError(`the page size is at most ${DISPUTE_PAGE_MAX} (the page asks for 10; nothing says where the platform stops)`);
    const q = { searchType: f.type.searchType, searchScope: f.scope, pageNo: page, pageSize };
    if (f.orderId) q.packageId = f.orderId;
    if (f.ticketNo) q.ticketNumber = f.ticketNo;
    if (f.aftersaleNo) q.aftersaleTicketNo = f.aftersaleNo;
    if (f.status) q.progressStatus = f.status;
    if (f.issue) q.ticketIssueNo = f.issue;
    return q;
}
/** The counts of a tab (no filter): the page's own request with a page size of 1. */
export const countQuery = (type, scope) => ({ searchType: type.searchType, searchScope: scope, pageNo: 1, pageSize: 1 });
export const textsQuery = (type) => ({ searchType: type.searchType });
export const issuesQuery = (type) => ({ searchType: type.searchType });

// ── answers ──

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** {rows, total}: the list is required (present-empty is a real empty result; the platform sent []), the total a number. */
export function disputeList(data, name = 'the ticket list') {
    if (!isObject(data)) throw changed(`${name} answered without a data object; nothing was returned`);
    if (!Array.isArray(data.entryList)) throw changed(`${name} answer has no entryList; a missing list is not an empty result`);
    return { rows: data.entryList, total: data.total };
}

/** The total of one tab's list: a row count, or a changed answer (a missing total is never 0). */
export function ticketTotal(data, name = 'the ticket list') {
    const total = reportedTotal(disputeList(data, name).total);
    if (total === null) throw changed(`${name} answer has no usable total; a missing count is not 0`);
    return total;
}

/** The key names of the rows (not their values): what a future whitelist can be built from. */
export function rowKeys(rows) {
    const keys = new Set();
    for (const r of rows) if (isObject(r)) for (const k of Object.keys(r)) keys.add(k);
    return [...keys].sort();
}

/** The issue dictionary (投诉原因): a tree by parentNo ("-1" for a root); every entry names itself. */
export function issueList(data, name = 'the ticket issue list') {
    if (!isObject(data) || !Array.isArray(data.entryList)) throw changed(`${name} answer has no entryList; a missing list is not an empty one`);
    const seen = new Set();
    return data.entryList.map((e, i) => {
        if (!isObject(e) || typeof e.ticketIssueNo !== 'string' || e.ticketIssueNo === '' || typeof e.issueName !== 'string' || e.issueName === '') {
            throw changed(`${name}: entry ${i + 1} has no ticketIssueNo and issueName`);
        }
        if (seen.has(e.ticketIssueNo)) throw changed(`${name}: ${e.ticketIssueNo} is listed twice`);
        seen.add(e.ticketIssueNo);
        const out = { ticketIssueNo: e.ticketIssueNo, issueName: e.issueName };
        for (const k of ['parentNo', 'rootNo']) if (typeof e[k] === 'string') out[k] = e[k];
        return out;
    });
}

/** An issue code is asked for only when the platform lists it (an unknown one answers empty, like a real one with nothing behind it). */
export function assertIssue(code, issues) {
    if (!issues.some((i) => i.ticketIssueNo === code)) {
        throw usageError(`--issue ${code} is not in the platform's issue list of 我被投诉 (${issues.length} entries; "xhs disputes --type appeal --issues" lists them); an unknown code answers an empty list, which looks like "none"`);
    }
    return code;
}

/** The rules text of each tab: {WAIT_HANDLE: [text], HANDLED: […], PLATFORM: […]}. */
export function tabTexts(data, name = 'the tab texts') {
    if (!isObject(data) || !Array.isArray(data.texts)) throw changed(`${name} answer has no texts list; a missing list is not "no text"`);
    const out = {};
    for (const [i, t] of data.texts.entries()) {
        if (!isObject(t) || typeof t.tabIdentifier !== 'string' || !Array.isArray(t.elements)) throw changed(`${name}: entry ${i + 1} has no tabIdentifier and elements`);
        out[t.tabIdentifier] = t.elements.map((e) => {
            if (!isObject(e) || typeof e.text !== 'string') throw changed(`${name}: a text of ${t.tabIdentifier} is not a string`);
            return e.text;
        });
    }
    return out;
}

/** The filters a run asked for, reported as what they are: unchecked (no row of this list has ever been seen). */
export function disputeFiltersChecked(f, rowCount) {
    const asked = [{ filter: 'scope', asked: f.scope }];
    if (f.orderId) asked.push({ filter: 'order id', asked: f.orderId });
    if (f.ticketNo) asked.push({ filter: 'ticket number', asked: f.ticketNo });
    if (f.aftersaleNo) asked.push({ filter: 'after-sale number', asked: f.aftersaleNo });
    if (f.status) asked.push({ filter: 'progress status', asked: f.status });
    if (f.issue) asked.push({ filter: 'issue', asked: f.issue });
    return unverifiedFilters(asked, rowCount, 'no row of this list has ever been seen (the account has no ticket), so no field is known to check a filter against; the platform answers an ignored parameter and a filter that matched nothing alike');
}

export const DISPUTE_UNITS = Object.freeze({
    scope: SCOPE_LABEL,
    rows: 'the row shape has never been seen (the account has no ticket in any tab): the rows are counted and their key names reported; they are shown only with --raw, marked sensitive',
    dates: 'the 申请时间 filter (beginTime / endTime) is not built: the date picker\'s value format is unknown',
});

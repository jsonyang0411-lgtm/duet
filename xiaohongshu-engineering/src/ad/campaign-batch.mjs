// 乘风 · 批量改计划的预算与 ROI (the 推广管理 page's batch bar: 「批量修改 → 修改预算」「修改出价」): what a run takes as input, how it is cut into requests, and the request of each batch.
// Pure — no browser, no network.
//
// The page's batch modals send the SAME endpoints as the single-campaign modals (campaign/update/budget, update/bid_v2) with one list entry per selected campaign (spec ads-edit.md §3.1 and
// §3.2; page code CampaignDayBudgetBatchEditModal idx@1996654 with its request at idx@2001181, the V2 batch bid at idx@2010689 with its request at idx@2015689, ads-cf index.97c05c49.js).
// The page ignores the answer's `data` (§3.1 point 3, §3.2 point 4): there is NO per-campaign verdict in what the platform says, and what it says when only some of the entries are
// applied is only known from a real request (spec §7 point 2). So a run here never reads success from the answer: every campaign of a request is read back and judged on its own.
//
// What is the tool's own: the limit of BATCH_MAX campaigns per request (the page's code has none — a limit that is too high is found by a real run, one that is too low only costs requests),
// and the rule that a run stops at the first request whose campaigns are not all read back as asked (src/write-batch.mjs).

import { usageError } from '../errors.mjs';
import { ENUM, WRITE_OF, checkKind, readBudgetOption, readRoiOption } from './campaign-edit.mjs';

/** Campaigns in one request. The page's code has no limit; this is ours, conservative until a real run has gone further. */
export const BATCH_MAX = 10;
/** Campaigns in one run: a longer list is cut into several runs (a run that stops leaves the rest unsent, and the file is what the operator re-reads). */
export const MAX_TARGETS = 1000;
/** The list page size a full-list read asks for (the tool's own paging maximum, src/commands/named.mjs pagingOptions). */
export const LIST_PAGE_SIZE = 100;

/** The two fields the page's batch bar has for a 简单投 / 标准投 table that this tool builds (the others — dates, 新客快投, 智能优惠券 — stay single-campaign). */
export const BATCH_FIELDS = Object.freeze(['budget', 'roi']);
/** field → the registered batch write (src/write-guard.mjs): the same endpoint as the single write, a list of up to BATCH_MAX entries. */
export const BATCH_WRITE_OF = Object.freeze({ budget: 'ad.campaign.budget.batch_set', roi: 'ad.campaign.bid.batch_set' });
export const BATCH_WRITE_IDS = Object.freeze(Object.values(BATCH_WRITE_OF));
/** field → the body key that holds the entries. */
export const LIST_KEY = Object.freeze({ budget: 'budgetList', roi: 'campaignList' });
/** field → the single-campaign write whose per-campaign rules and read-back this batch reuses. */
export const SINGLE_WRITE_OF = Object.freeze({ budget: WRITE_OF.budget, roi: WRITE_OF.roi });

// ── input ────────────────────────────────────────────────────────────────────────────────────────

/** `--campaign-id 1,2 --campaign-id 3` or ['1,2', '3'] → ['1', '2', '3'] (empty pieces dropped). */
export const splitIds = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v]).flatMap((s) => String(s).split(',')).map((s) => s.trim()).filter((s) => s !== '');

const READERS = Object.freeze({ budget: readBudgetOption, roi: readRoiOption });

/** A campaign id: digits only, a positive whole number (the same rule as the single command's --campaign-id). */
export function batchId(value, where) {
    if (typeof value !== 'string' && typeof value !== 'number' && value !== undefined) throw usageError(`${where}: a campaign id is a number or a text of digits (got ${Array.isArray(value) ? 'a list' : typeof value})`);
    const s = String(value ?? '').trim();
    if (!/^\d+$/.test(s)) throw usageError(`${where}: a campaign id is digits only (got ${JSON.stringify(String(value ?? ''))})`);
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n <= 0) throw usageError(`${where}: a campaign id must be a positive whole number`);
    return n;
}

export function uniqueTargets(targets) {
    if (targets.length === 0) throw usageError('no campaign was given');
    if (targets.length > MAX_TARGETS) throw usageError(`${targets.length} campaigns in one run: at most ${MAX_TARGETS} (cut the list; a run that stops leaves the rest unsent)`);
    const seen = new Set();
    for (const t of targets) {
        if (seen.has(t.id)) throw usageError(`campaign ${t.id} is given twice: one campaign, one value per run`);
        seen.add(t.id);
    }
    return targets;
}

/**
 * The targets of --targets-file: a JSON list `[{ "campaignId": 123, "roi": "4.6" }, …]` (or `"budget": "350"` / `"budget": "unlimited"`), every entry the same field. Each value is read
 * by the single command's own option reader, so the page's bounds and the two-decimal rule hold for every entry.
 */
export function readTargetsFile(text) {
    let list;
    try { list = JSON.parse(text); } catch (err) { throw usageError(`--targets-file is not valid JSON (${err.message})`); }
    if (!Array.isArray(list) || list.length === 0) throw usageError('--targets-file must be a non-empty JSON list of { "campaignId", "roi" | "budget" } entries');
    let field = null;
    const targets = list.map((e, i) => {
        const where = `--targets-file entry ${i + 1}`;
        if (e === null || typeof e !== 'object' || Array.isArray(e)) throw usageError(`${where} must be an object { "campaignId", "roi" | "budget" }`);
        const keys = Object.keys(e).filter((k) => k !== 'campaignId');
        if (keys.length !== 1 || !BATCH_FIELDS.includes(keys[0])) throw usageError(`${where} must carry campaignId and exactly one of ${BATCH_FIELDS.join(', ')} (got ${Object.keys(e).join(', ') || 'nothing'})`);
        if (field === null) field = keys[0];
        else if (keys[0] !== field) throw usageError(`${where} sets ${keys[0]} but entry 1 sets ${field}: one field per run (the page edits each in its own batch modal)`);
        const value = e[field];
        if (typeof value !== 'string' && typeof value !== 'number') throw usageError(`${where}: ${field} must be a text or a number (got ${typeof value})`);
        const id = batchId(e.campaignId, where);
        let want;
        try { want = READERS[field](String(value)); } catch (err) { throw usageError(`${where} (campaign ${id}): ${String(err.message).replace(/^\[USAGE\] /, '')}`); }
        return { id, want };
    });
    return { field, targets: uniqueTargets(targets), source: 'file' };
}

/**
 * What a run is asked for: the one field, and each campaign with the value it gets. Two forms: `--campaign-id <ids> --roi <ROI> | --budget <元|unlimited>` (one value for every campaign), or
 * `--targets-file <file>` (a value of its own per campaign, the file's text given as `fileText`).
 * @returns {{ field: 'budget' | 'roi', targets: { id: number, want: object }[], source: 'flags' | 'file' }}
 */
export function readBatchInput(opts, fileText) {
    const valueFlags = BATCH_FIELDS.filter((f) => opts[f] !== undefined);
    if (opts['targets-file'] !== undefined) {
        if (opts['campaign-id'] !== undefined || valueFlags.length) throw usageError('--targets-file carries the campaigns and their values: give it alone, without --campaign-id, --roi or --budget');
        return readTargetsFile(fileText);
    }
    if (valueFlags.length !== 1) {
        throw usageError('give exactly one of --roi or --budget (one field per run: the page edits each in its own batch modal), with the campaigns in --campaign-id — or give --targets-file');
    }
    const field = valueFlags[0];
    const ids = splitIds(opts['campaign-id']);
    if (ids.length === 0) throw usageError('--campaign-id is required: the campaigns\' ids, digits only, repeatable or comma-separated');
    const want = READERS[field](opts[field]);
    return { field, targets: uniqueTargets(ids.map((id) => ({ id: batchId(id, '--campaign-id'), want }))), source: 'flags' };
}

/** --group-size: campaigns per request, 1 to BATCH_MAX (default BATCH_MAX). */
export function readGroupSize(opts) {
    const v = opts['group-size'];
    if (v === undefined) return BATCH_MAX;
    if (!/^\d+$/.test(String(v).trim())) throw usageError(`--group-size must be a whole number from 1 to ${BATCH_MAX}`);
    const n = Number(v);
    if (n < 1 || n > BATCH_MAX) throw usageError(`--group-size must be from 1 to ${BATCH_MAX}: the tool's own limit per request, until a real run has gone further`);
    return n;
}

export { checkKind };

// ── requests ─────────────────────────────────────────────────────────────────────────────────────

/** Cut a list into runs of at most `size`, keeping the order. */
export function chunk(list, size) {
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
}

/**
 * The list entry of one campaign, from the body the single plan builds for it (src/ad/campaign-edit.mjs makePlan: `preview(id)` before any read, `judge(...).change.body` after).
 * A batch entry is the single entry in the page's BATCH key order: for the budget campaignId, limitDayBudget, campaignDayBudget (idx@2001181; the single modal's order is
 * campaignId, campaignDayBudget, limitDayBudget); the V2 bid entry has the single entry's shape (idx@2015689).
 */
export function entryOf(field, singleBody) {
    const list = singleBody?.[LIST_KEY[field]];
    if (!Array.isArray(list) || list.length !== 1) throw new Error(`the single ${field} body has no one-entry ${LIST_KEY[field]}`);
    const e = list[0];
    if (field === 'budget') {
        return e.limitDayBudget === ENUM.limitDayBudget.unlimited
            ? { campaignId: e.campaignId, limitDayBudget: e.limitDayBudget }
            : { campaignId: e.campaignId, limitDayBudget: e.limitDayBudget, campaignDayBudget: e.campaignDayBudget };
    }
    return { ...e };
}

/** The request body of one batch: the entries of its campaigns, in order. */
export function batchBody(field, entries) {
    return { [LIST_KEY[field]]: entries };
}

// ── reading the list once ────────────────────────────────────────────────────────────────────────

/**
 * How to find the rows of the targets after the first page of the list has been read: the rest of the list, page by page, or one search per campaign that page did not have — whichever
 * asks the platform for fewer further requests (the full list of a big account is many pages; a handful of campaigns is a handful of searches).
 * @returns {'all' | 'each'}
 */
export function cheaperListRead({ total, pageSize, missing }) {
    const further = Math.max(0, Math.ceil(total / pageSize) - 1);
    return further <= missing ? 'all' : 'each';
}

/** Group list rows by campaign id (an id the list answered twice stays a list of two, so that the strict row reader can refuse it). */
export function rowsById(rows) {
    const map = new Map();
    for (const r of rows) {
        if (r === null || typeof r !== 'object') continue;
        const k = String(r.campaignId);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(r);
    }
    return map;
}

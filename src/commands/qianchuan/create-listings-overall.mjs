// The plan listings around a 商品乘方 create: what the account's plan tables held just before the send and what they hold after it. Not a command: it exports no `run`.
//
// WHY. Publishing a 乘方 plan is the one write of this tool whose side effects fall on OTHER objects and cannot be undone: the page's 确认发布 dialog says it deletes "the mutually exclusive 放量投放-全域投放
// plans and 控成本投放-全域投放 plans (如有)" and ends 小店随心推 orders irreversibly, and the page's start dialog says a start pauses the plans that exclude the started one (docs/VALIDATION.md section 44,
// overall-table.mjs OVERALL_RUN.switch). A new plan is created ON, so it is a start as well. What the platform really does was never read; the only guard before the send is the picker's (create-picker-
// overall.mjs), and nothing in a verdict that looks at the NEW plan alone could say that an OLD plan went away. So the run reads ALL SIX plan listings of the account — the 商品乘方 table's two views (商品自选,
// 全店托管) and the 全域 table's four (those two × 控成本, 放量) — as the last read before the send, and again after the create (the read-back's own placement read), and compares them plan by plan.
//
// WHAT IS COMPARED. The fingerprint of a plan is the one the acceptance runs of this project use to say "the existing plans did not change" (docs/PLAYBOOK.md 4.2, tools/acceptance-qc-run1.mjs): name,
// marGoal, smartBidType, budget, budgetMode, the ROI goal, startTime, endTime, the products (a sorted set of ids) and the switch (adOptType) — and not the figures (`stats`), the platform's modify
// time, the delivery state or the diagnosis, which the platform changes by itself. A plan listed before the send and not listed after it is MISSING; one that is listed in another table is CHANGED in
// `listing`; one whose fingerprint differs is CHANGED in those fields; a plan listed after and not before is `added` (reported, not a deviation: the new plan is excepted, anyone else's is not a verdict).
//
// WHAT IT CAN NOT SAY. A listing is "complete" when the rows read equal the total the platform gave (read.mjs readList); a comparison over listings that were not all complete proves nothing about a plan
// that is missing, and says so (`complete` false). NEVER conclude "nothing is missing" from an incomplete listing, not even when every plan that was listed before is among the rows that came back: a total
// that is SMALLER than the rows returned is the platform's lag (it counts a plan the rows already show; seen on both real creates of 2026-10-10, docs/VALIDATION.md sections 49 and 51), but this tool does not guess which side is right from the two numbers alone —
// the rows may be the whole list and the total late, or the total may be right and the rows a shifted page; only a caller that KNOWS the rows to expect (a batch of 商品乘方 plans: the rows each listing held before, and one more
// in the 乘方 table for each plan made — `expected`, below) takes a listing that holds exactly those rows, whose total merely lags, for the whole list. The baseline before the send is read once and a listing that is not complete STOPS the send;
// the listings after the create are read PATIENTLY (readListingsPatiently below: the ones that are not complete, and the 乘方 table's 商品自选 listing while it does not list the new plan, are read again after
// LISTING_LAG_WAITS_MS, reads only; and when that took more than one round, ONE CLOSING PASS follows at once that reads again every listing the final round did not read, so that no read in the comparison is older than the final round), and the comparison is made on
// the last read of each. The snapshot of the send is the last read before it, but the platform's own work between that read and the request is not seen, and a plan that
// the operator changes or deletes in the page in those seconds looks the same as one the platform did: the advice says to read the plan and decide. The 小店随心推 orders and the 标准推广 plans are in no
// listing here: whether they were touched stays unread (the acceptance plan reads the 标准推广 list, qianchuan campaigns, before and after).

import { readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { accountQuery, mismatch, planPage } from './common.mjs';
import { PATHS } from './create-reads.mjs';
import { readOverallListing } from './overall-campaigns.mjs';
import { READ_BACK_WAITS_MS, readPatiently } from './read-back.mjs';
import { BIDS, VIEWS, uniBody } from './uni-campaigns.mjs';

const site = SITES.qianchuan;
const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The most rows a page of either table may carry (100 answered on 2026-10-09: docs/VALIDATION.md section 36) and the most pages one listing is read for. */
const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const paging = Object.freeze({ pageSize: PAGE_SIZE, limit: null, maxPages: MAX_PAGES });

const define = (scene, view, bid) => Object.freeze({
    key: scene === 'overall' ? `overall:${view}` : `uni:${view}:${bid}`,
    scene, view, bid: scene === 'overall' ? 'custom' : bid,
    label: scene === 'overall' ? `乘方 推商品 › ${VIEWS[view].label} › ${BIDS.custom.label}` : `推商品 › ${VIEWS[view].label} › ${BIDS[bid].label}`,
});

/**
 * The six listings, in the order they are read: the 商品乘方 table's 商品自选 and 全店托管 views (always 控成本: that table has no other bid type), then the 全域 table's four views — 商品自选 and
 * 全店托管, each 控成本 and 放量 — in the order `qianchuan uni-campaigns` lists them.
 */
export const LISTINGS = Object.freeze([
    define('overall', 'product'), define('overall', 'shop'),
    define('uni', 'product', 'custom'), define('uni', 'product', 'nobid'), define('uni', 'shop', 'custom'), define('uni', 'shop', 'nobid'),
]);

/**
 * One listing, read to its end with the request `qianchuan uni-campaigns` sends for it (the 乘方 views with list-summary for the total and the nested list-required body, overall-campaigns.mjs; the
 * 全域 views with the flat list-required body, uni-campaigns.mjs uniBody), 100 rows a page: the definition plus `rows` (the platform's rows, the products attached as planPage does), `total` and
 * `complete`.
 */
export async function readListing(t, account, listing, day) {
    if (listing.scene === 'overall') {
        const { list } = await readOverallListing({
            t, site, account, label: listing.label, uniPromShopView: VIEWS[listing.view].uniPromShopView, start: day, end: day, paging, raw: true,
        });
        return { ...listing, rows: list.rows, total: list.total, complete: list.complete, lagOnly: lagOnlyOf(list), endedShort: endedShortOf(list) };
    }
    // (a plan table's total lags behind its rows after a recent create: a full page that brings the rows to it is not the end — paging.mjs rule 5)
    const list = await readList({
        name: listing.label, ...paging, firstPage: 1, confirmEnd: true,
        readPage: async (page, pageSize) => {
            const what = `${listing.label} page ${page}`;
            const request = buildRequest({
                site, path: PATHS.listRequired, method: 'POST', query: accountQuery(account),
                body: uniBody({ aavid: account.aavid, view: listing.view, bid: listing.bid, start: day, end: day, page, pageSize }),
            });
            const answer = planPage(await readJson(t, site, request, { what }), what, { totalRequired: true });
            return { list: answer.list, total: answer.total };
        },
        rowKey: (ad) => ad.id,
    });
    return { ...listing, rows: list.rows, total: list.total, complete: list.complete, lagOnly: lagOnlyOf(list), endedShort: endedShortOf(list) };
}

/**
 * Whether a read ended by itself: its last page was SHORT or empty (fewer rows than a page holds), so the platform had no more rows to give — not the cap of the pages. Since rule 5 of src/paging.mjs a full page
 * is never the end of a read (it used to be one when the rows reached a total that lagged, which hid the rows behind it: the colleague's finding of 2026-10-16), so this is false only when the page cap ended the
 * read, or when the platform answers pages smaller than asked (a small last page cannot be told from a short one). It stays as the guard it was: a read the cap ended is no read to take for the whole list.
 */
export const endedShortOf = (list) => list.rows.length < list.pages * PAGE_SIZE;

/**
 * Whether a listing that was not read to its end is so ONLY because its total lags: more rows than the total (readList's `totalExceeded`), not one row twice, and the read ended by itself (endedShortOf) and not
 * by the page cap. Nothing else is wrong with such a read; whether its rows are the whole list is for the caller's expectation of the rows to say (readListingsPatiently's `expected`).
 */
export const lagOnlyOf = (list) => list.complete !== true && list.totalExceeded !== undefined && list.duplicateIds === undefined && endedShortOf(list);

// ---------------------------------------------------------------------------------------------------------------------
// The fingerprint

/** The fields of a plan the comparison looks at (besides its id), in the order a finding names them. */
export const FINGERPRINT_FIELDS = Object.freeze(['name', 'marGoal', 'smartBidType', 'budget', 'budgetMode', 'roiGoal', 'startTime', 'endTime', 'switch', 'products']);

const scalar = (v) => {
    if (v === undefined || v === null) return null;
    return typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : JSON.stringify(v);
};

/** The sorted set of product ids a plan's goods name (planPage attaches the answer's adGoodsMap entry as `goods`); null when the answer had none for the plan. */
function productsOf(goods, id, what) {
    if (goods === undefined || goods === null) return null;
    if (!Array.isArray(goods)) throw mismatch(what, `plan ${id}: goods is ${kind(goods)}, not a list`);
    const ids = goods.map((g, i) => {
        if (!isObject(g)) throw mismatch(what, `plan ${id}: goods[${i}] is ${kind(g)}, not an object`);
        const v = g.id;
        if (typeof v === 'string' && /^\d+$/.test(v)) return v;
        if (typeof v === 'number') {
            if (Number.isSafeInteger(v) && v >= 0) return String(v);
            throw mismatch(what, `plan ${id}: goods[${i}].id is a number that cannot be read exactly (above 2^53, its digits are lost)`);
        }
        if (v === undefined || v === null || v === '') throw mismatch(what, `plan ${id}: goods[${i}] names no product ("id" is missing)`);
        throw mismatch(what, `plan ${id}: goods[${i}].id is ${kind(v)}, not an id`);
    });
    return [...new Set(ids)].sort();
}

/** The fingerprint of one row of a plan table (a raw ad with its `goods`): its id as text and the FINGERPRINT_FIELDS; a field the row does not carry is null. */
export function fingerprintOf(ad, what = '计划列表') {
    return {
        id: String(ad.id), name: scalar(ad.name), marGoal: scalar(ad.marGoal), smartBidType: scalar(ad.smartBidType), budget: scalar(ad.budget), budgetMode: scalar(ad.budgetMode),
        roiGoal: scalar(ad.ecpRoi2Goal), startTime: scalar(ad.startTime), endTime: scalar(ad.endTime), switch: scalar(ad.adOptType), products: productsOf(ad.goods, ad.id, what),
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// The snapshot

/** A listing as the snapshot keeps it: the definition's key and label, the total, the number of rows read, whether the read reached its end, and the plans as fingerprints. */
export function listingOf(read) {
    return {
        key: read.key, label: read.label, scene: read.scene, view: read.view, bid: read.bid, total: read.total ?? null, rows: read.rows.length, complete: read.complete === true,
        ...(read.settledByCount === true ? { settledByCount: true } : {}),
        plans: read.rows.map((ad) => fingerprintOf(ad, read.label)),
    };
}

/** The snapshot of listings (listingOf's): whether every one was read to its end, how many different plans they hold, and the listings. */
export function snapshotOf(listings) {
    const ids = new Set(listings.flatMap((l) => l.plans.map((p) => p.id)));
    return { complete: listings.every((l) => l.complete === true), planCount: ids.size, listings };
}

/**
 * All six listings, one read each, one after the other (the 商品乘方 table's first, in LISTINGS' order): the snapshot. `expected` (a Map of listing key → rows, or null): the rows each listing held at the
 * end of the run before this one's — a listing that holds exactly those rows and whose total merely lags (more rows than the total: lagOnlyOf) is taken for complete (`settledByCount`), as
 * readListingsPatiently takes it after a create; any other read that is not complete stays not complete. A batch passes it to the target that follows one whose create it did not wait the lag out for.
 */
export async function readPlanListings(t, account, { day, expected = null }) {
    const snapshots = [];
    for (const listing of LISTINGS) {
        let read = await readListing(t, account, listing, day);
        const exp = expected === null ? undefined : expected.get(listing.key);
        if (read.complete !== true && read.lagOnly === true && exp !== undefined && read.rows.length === exp) read = { ...read, complete: true, settledByCount: true };
        snapshots.push(listingOf(read));
    }
    return snapshotOf(snapshots);
}

/** The rows each listing of a snapshot holds, by listing key (null for a snapshot that is null or not complete): what the next read of the listings is expected to hold (readPlanListings' `expected`). */
export function rowsOfSnapshot(snapshot) {
    if (snapshot === null || snapshot === undefined || snapshot.complete !== true) return null;
    return new Map(snapshot.listings.map((l) => [l.key, l.rows]));
}

/**
 * The waits of the read after a create, in ms: the shared READ_BACK_WAITS_MS (2.5, 4 and 6 s) and four of this read-back's own (10, 15, 20 and 30 s) — 87.5 s of waiting in all, at most 8 reads.
 * WHY LONGER than the shared waits: on the first real create (2026-10-10, docs/VALIDATION.md section 49) the 商品乘方 table returned the rows with the new plan and a total that did not count it yet (73 rows against a total of 72), and an independent read 16 s later
 * still disagreed while one 60 s after the create agreed — the platform's total lagged for longer than 12.5 s. The second real create (section 51) lagged the same way (73 rows against a total of 72 in the first six reads) and the total caught up between 37.5 s and 57.5 s of waiting after the first read,
 * in the seventh read (7 reads, 57.5 s of waiting), which these waits cover (87.5 s); a lag that outlasts them (the waits used up) has never been seen on the real platform. The third real create (2026-10-12, section 58, the first real batch of 乘方 plans, target 1)
 * lagged the OTHER way: the 乘方 listing was read four times over 12.5 s, complete each time (72 rows of 72) and without the new plan in any read, so the create row ended ACCEPTED_UNVERIFIED and the batch stopped at target 1; an independent read about
 * 30 s after the create still did not list the plan, one about 60 s after it did (73 rows against a total of 72, the lag of the total again) — the ROW can come later than 12.5 s too, between about 30 and 60 s after the create. These waits are therefore spent on a
 * plan that the 商品乘方 table does not list yet exactly as on a listing that is not complete (until 2026-10-12 that plan was given up after the shared waits, four reads, because a plan the table does not list was not known to be a lag that more waiting cures).
 * The waits are spent only while the read is not settled (a read that is settled at once is read once, and a run that settles at its first read makes no closing pass).
 * Reads only: the create is never repeated.
 */
export const LISTING_LAG_WAITS_MS = Object.freeze([...READ_BACK_WAITS_MS, 10000, 15000, 20000, 30000]);

/** What a result says of a listing that was not read to its end: its label and how many rows came back against which total (null: the platform gave none). */
const openOf = (read) => ({ listing: read.label, rows: read.rows.length, total: read.total ?? null });

/** What a result keeps of the error that stopped a read: its CODE (a stable word) and nothing else — its message may name a plan or a figure. */
const codeOf = (err) => (typeof err?.code === 'string' && err.code !== '' ? err.code : typeof err?.name === 'string' && err.name !== '' ? err.name : 'ERROR');

/**
 * All six listings, read PATIENTLY for the read after a create (the lists lag behind a write, and so do their totals: read-back.mjs readPatiently — reads only). A round reads the listings that are
 * not settled yet — all six in the first round, then only the ones that were not complete (and, for the 商品乘方 table's 商品自选 view, the one that does not list `planId` yet) — and waits
 * `waits[n]` before the next, until every listing is complete and lists the plan (SETTLED) or the waits are used up (at most `waits.length + 1` reads). A plan the 乘方 table does not list yet is waited for with the same waits as a listing that is not
 * complete, whether or not every listing is complete (the third real create, 2026-10-12, section 58: the row itself came between 30 and 60 s after the create, with every listing complete all along); when the waits are used up and
 * the plan is still not listed, the read ends unsettled (`record.settled` false) and the caller's verdict is ACCEPTED_UNVERIFIED.
 * THE CLOSING PASS. A listing that was complete is not read again in the rounds, so after several rounds (up to 87.5 s) its last read is old, and the platform's own effects on other plans — a plan deleted,
 * paused or moved by the create, the new plan filed in a 全域 view — may have landed since: a snapshot made of such reads would be a composite in time, and a comparison on it could end VERIFIED_SUCCESS
 * after a plan went away. So when the rounds were MORE THAN ONE, one closing pass follows at once (no wait, reads only): every listing whose last read is from an earlier round than the final one is read
 * again, in LISTINGS order, and the snapshot, the placement and the comparison are made of the last read of each listing — every one from the final round or the closing pass. A listing that comes back
 * incomplete there leaves the snapshot incomplete (comparePlans: no plan is claimed gone from rows that are not the whole list), and nothing more is waited for. A run that settles in the first round makes
 * no closing pass: its requests are the base's. Each listing is read at most 8 times in all (the 8 rounds at most, or 7 and the closing read): at most 64 requests for six listings of 100 rows or fewer whose totals are smaller
 * than their rows (the lag that was seen; 28 when only the 乘方 product listing lags), and at most 112 when every total is larger than its rows (each read of a non-empty listing then asks for its next page, which comes back empty).
 * A READ THAT FAILS. The error passes on unchanged (the caller's verdict, exit code and stop come from it), but what was read up to there is not lost: `hold`, an object the caller gives, is filled as the
 * reads go — `hold.read()` answers, at any time, the result of what has been read so far (a read that stopped has `record.failed` and `record.notRead`; the snapshot is null when no listing was read,
 * and never complete when one was not). The plans' fingerprints are built when a listing is read, so that an answer of another shape stops the run in the round it came in, not after the waits.
 * @param {{ day: string, pause?: function, waits?: readonly number[], planId?: string|null, planIds?: string[]|null, expected?: Map<string, number>|null, hold?: object }} p  `pause` is the run's own wait
 *        (ctx.sleep; a test gives one); `planId` the plan that the 商品乘方 table's 商品自选 view must list (the first listing of LISTINGS); `planIds` several of them (a batch's one read after its last create: every
 *        one must be listed); `expected` (listing key → the rows it must hold, expectedRowsOf) lets a listing that holds exactly those rows be taken for the whole list although its total lags (the record then
 *        says `settledByCount`), see the comment in the body
 * @returns {Promise<{ latest: Map<string, object>, snapshot: object, record: { reads: number, waitsMs: number[], waitedSeconds: number, settled: boolean, rounds: object[], closing: object|null, stillIncomplete: object[] } }>}
 *   `record` is what the result keeps: how many patient rounds (`reads`, 8 at most), the waits between them, whether the end was a complete read that lists the plan (`settled`: after the closing pass), per
 *   round which listings were read, which of them came back incomplete (rows and total) and whether the 商品乘方 table lists the plan, the closing pass as an entry of its own (`closing`: null when there
 *   was none; else the listings read again, the ones that came back incomplete and whether the 商品乘方 table lists the plan) and the listings whose LAST read is not complete (`stillIncomplete`) —
 *   no plan's name, budget or product. Only a read that stopped adds `failed` ({ round, closing, listing, code }: the round it was in, or null and `closing` true for the closing pass, the listing and the
 *   error's code), `notRead` (the labels of the listings that were never read) and `partialListings` (the labels of the listings that were read in the round — or the closing pass — that failed, before it
 *   failed: `reads` and `rounds` count the complete rounds only, the counts of what was really read add these).
 */
export async function readListingsPatiently(t, account, { day, pause, waits = LISTING_LAG_WAITS_MS, planId = null, planIds = null, expected = null, hold = {} }) {
    const [planListing] = LISTINGS;
    const latest = new Map();
    const shapes = new Map(); // listing key → listingOf(its last read), made when the read comes
    const readIn = new Map(); // listing key → the number of the round of its last read
    const rounds = [];
    const byCount = new Map(); // listing label → { listing, rows, total }: the listings that were taken for complete by the expectation of their rows, not by their total
    let closing = null;
    let failed = null;
    let inPass = []; // the labels of the listings read so far in the round (or the closing pass) that is going on: a read that stops keeps them, for the counts of what was really read
    // the plans the 商品乘方 table's 商品自选 view must list: `planIds` (several: a batch's final read), else `planId`
    const wanted = planIds !== null ? planIds : planId === null ? [] : [planId];
    const lists = (read) => wanted.every((id) => read.rows.some((r) => String(r.id) === id));
    // `expected` (a Map of listing key → the number of rows that listing must hold, or null): what the caller knows of the rows — the rows the listing held before the send, and one more for each plan the 商品乘方
    // table must list now. With an expectation a listing is THE WHOLE LIST when it holds exactly that many rows and either its total agrees or its total merely lags (more rows than the total: lagOnlyOf) — the lag
    // that was waited out for 87.5 s is no longer waited for; with FEWER rows than expected a plan is gone from it (or the cap of the pages ended the read): it is the whole list only when its total agrees AND the read
    // ended by itself (endedShortOf: the last page was short or empty, the platform had no more rows to give), so that a plan that really is gone is named at once, as it always was, and a read the cap ended is
    // repeated until the waits are used up; with more rows it is the whole list when its total agrees (someone else's plan is among the rows: the comparison says so).
    // A listing with no expectation is complete by its total alone, as it always was.
    const expectedRows = (key) => (expected === null ? undefined : expected.get(key));
    const accepts = (read) => {
        const exp = expectedRows(read.key);
        if (exp === undefined) return read.complete === true;
        const n = read.rows.length;
        if (n < exp) return read.complete === true && read.endedShort === true;
        if (n === exp) return read.complete === true || read.lagOnly === true;
        return read.complete === true;
    };
    const settledRead = (read) => accepts(read) && (read.key !== planListing.key || lists(read));
    const allSettled = () => LISTINGS.every((l) => settledRead(latest.get(l.key)));
    // one listing, read; where it failed is kept for the record, the error passes on as it is
    const readAt = async (l, where) => {
        try {
            let read = await readListing(t, account, l, day);
            // taken for complete by the expectation of its rows: its snapshot says complete, and the record says how (settledByCount)
            if (read.complete !== true && accepts(read)) {
                byCount.set(read.label, { listing: read.label, rows: read.rows.length, total: read.total ?? null });
                read = { ...read, complete: true };
            } else {
                // (a later read of the same listing — the closing pass — that is complete by its total, or that is not taken for complete at all, replaces the earlier one: the record says what the LAST read was)
                byCount.delete(read.label);
            }
            shapes.set(l.key, listingOf(read));
            latest.set(l.key, read);
            inPass.push(l.label);
        } catch (err) {
            failed = { ...where, listing: l.label, code: codeOf(err) };
            throw err;
        }
    };
    const round = async () => {
        inPass = [];
        const todo = LISTINGS.filter((l) => !latest.has(l.key) || !settledRead(latest.get(l.key)));
        const n = rounds.length + 1;
        for (const l of todo) {
            await readAt(l, { round: n, closing: false });
            readIn.set(l.key, n);
        }
        rounds.push({
            read: n, listings: todo.map((l) => l.label),
            incomplete: todo.map((l) => latest.get(l.key)).filter((read) => read.complete !== true).map(openOf),
            planListed: wanted.length === 0 ? null : lists(latest.get(planListing.key)),
        });
    };
    // what has been read so far, as the result: the whole of it when the read ended, a part of it when it stopped
    const resultOf = () => {
        const read = LISTINGS.filter((l) => latest.has(l.key));
        const unread = LISTINGS.filter((l) => !latest.has(l.key));
        const whole = snapshotOf(read.map((l) => shapes.get(l.key)));
        const waitsMs = waits.slice(0, failed !== null && failed.closing === false ? rounds.length : Math.max(0, rounds.length - 1));
        return {
            latest,
            snapshot: read.length === 0 ? null : unread.length === 0 ? whole : { ...whole, complete: false },
            record: {
                reads: rounds.length, waitsMs, waitedSeconds: waitsMs.reduce((a, b) => a + b, 0) / 1000, settled: failed === null && unread.length === 0 && allSettled(), rounds, closing,
                stillIncomplete: read.map((l) => latest.get(l.key)).filter((r) => r.complete !== true).map(openOf),
                ...(byCount.size === 0 ? {} : { settledByCount: [...byCount.values()] }),
                ...(failed === null ? {} : { failed, notRead: unread.map((l) => l.label), partialListings: [...inPass] }),
            },
        };
    };
    hold.read = resultOf;
    await readPatiently(round, allSettled, { waits, pause });
    // the closing pass (see above): what the final round did not read is read again, at once
    const stale = rounds.length > 1 ? LISTINGS.filter((l) => readIn.get(l.key) < rounds.length) : [];
    if (stale.length > 0) {
        inPass = [];
        for (const l of stale) await readAt(l, { round: null, closing: true });
        closing = {
            listings: stale.map((l) => l.label),
            incomplete: stale.map((l) => latest.get(l.key)).filter((read) => read.complete !== true).map(openOf),
            planListed: wanted.length === 0 ? null : lists(latest.get(planListing.key)),
        };
    }
    return resultOf();
}

/**
 * The number of rows each listing must hold after a create, from the snapshot read just before it (`readListingsPatiently`'s `expected`): what it held, and — in the 商品乘方 table's 商品自选 view, the first
 * listing — one more for each plan that was created (`added`). A snapshot that is null or not complete gives no expectation (null): the rows before the send are then no baseline.
 */
export function expectedRowsOf(snapshot, added = 1) {
    if (snapshot === null || snapshot === undefined || snapshot.complete !== true) return null;
    return new Map(snapshot.listings.map((l) => [l.key, l.rows + (l.key === LISTINGS[0].key ? added : 0)]));
}

/** What a result shows of a snapshot: the totals and the counts per listing, the plan count — no plan's name, budget or product. null for no snapshot. */
export function listingsReport(snapshot) {
    if (snapshot === null || snapshot === undefined) return null;
    return {
        complete: snapshot.complete, planCount: snapshot.planCount,
        listings: snapshot.listings.map((l) => ({ listing: l.label, total: l.total, rows: l.rows, complete: l.complete, ...(l.settledByCount === true ? { settledByCount: true } : {}) })),
    };
}

/**
 * For each of `productIds`, the plans of the snapshot that list it: [{ id, listing }] (the listing a plan is first found in; a plan is counted once), empty for a product no plan lists — whatever the
 * table, whatever the 抖音号: a listing row carries its plan's products, not its 抖音号. A plan whose products the answer did not give lists nothing here. What the platform does with a product that
 * other plans already hold is the open question of the create (O3): this is the evidence the run keeps for it.
 */
export function plansHolding(snapshot, productIds) {
    const found = {};
    for (const productId of productIds) found[productId] = [];
    if (snapshot === null || snapshot === undefined) return found;
    for (const [id, { listing, plan }] of indexOf(snapshot)) {
        if (plan.products === null) continue;
        for (const productId of productIds) if (plan.products.includes(productId)) found[productId].push({ id, listing });
    }
    return found;
}

/** A listing that was not read to its end, in words: how many rows came back against which total — "2 of 5 rows", "3 rows read, more than its total of 2", "3 rows read, no total given". */
export function shortfallWords({ rows, total }) {
    if (total === null || total === undefined) return `${rows} rows read, no total given`;
    if (rows > total) return `${rows} rows read, more than its total of ${total}`;
    return `${rows} of ${total} rows`;
}

/** Which listings of a snapshot were not read to their end, in words (`when` says which snapshot: "just before the send", "after the create"); null when all were. */
export function incompleteWords(snapshot, when) {
    if (snapshot === null || snapshot === undefined) return `no plan listing was read ${when}`;
    const open = snapshot.listings.filter((l) => !l.complete);
    if (open.length === 0) return null;
    return `the plan listings were not all read to their end ${when}: ${open.map((l) => `${l.label} (${shortfallWords(l)})`).join(', ')}`;
}

/** Whether a listing's total is SMALLER than the rows it returned: the platform's total lagging behind its rows (and not a page that stopped short). */
const totalLags = (l) => l.total !== null && l.total !== undefined && l.rows > l.total;

/** The sentence for a snapshot that holds a listing whose total is smaller than its rows, said of the baseline before the send; null when none does. */
export function lagWords(snapshot) {
    if (snapshot === null || snapshot === undefined) return null;
    return snapshot.listings.some((l) => !l.complete && totalLags(l))
        ? 'a total smaller than the rows read is the platform\'s lag after a recent write: this tool does not take such a list for complete — run again in a minute' : null;
}

/** Whether the listings that were still not complete at the end of the patient read include one whose total was smaller than its rows (the record of readListingsPatiently). */
export const stillLagging = (record) => Array.isArray(record?.stillIncomplete) && record.stillIncomplete.some(totalLags);

/** The passes of a record that read listings, each as { listings: [labels] }: the complete rounds, the closing pass, and the part of the round (or the closing pass) that failed. */
export const readsOf = (record) => [
    ...(record?.rounds ?? []), ...(record?.closing ? [record.closing] : []), ...(Array.isArray(record?.partialListings) && record.partialListings.length > 0 ? [{ listings: record.partialListings }] : []),
];

/**
 * How often each listing was read so far, in words: the listings that were read as often as one another together — "<the label> 8 times, the other 5 listings twice" — from the rounds of a record, its
 * closing pass and, for a read that stopped, the listings it had read in the round that failed (`partialListings`); "every listing once" when they were all read as often as one another. A listing is read
 * in the first round and again only while it is not settled, so the counts differ.
 */
export function readCountsWords(record) {
    const counts = new Map(LISTINGS.map((l) => [l.label, 0]));
    for (const entry of readsOf(record)) for (const label of entry.listings) counts.set(label, (counts.get(label) ?? 0) + 1);
    const times = (n) => (n === 0 ? 'not at all' : n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`);
    const groups = new Map();
    for (const [label, n] of counts) groups.set(n, [...(groups.get(n) ?? []), label]);
    const ordered = [...groups].sort((a, b) => b[0] - a[0]);
    if (ordered.length === 1) return `every listing ${times(ordered[0][0])}`;
    return ordered.map(([n, labels], i) => `${labels.length === 1 ? labels[0] : `${i === 0 ? '' : 'the other '}${labels.length} listings`} ${times(n)}`).join(', ');
}

/**
 * What the listings that were still not read to their end show about WHY, in words — by what each one returned, not by a guess: rows MORE than the total (the platform's total lags behind its rows after a
 * create), rows FEWER than the total (a list that stopped short), no total at all (cannot be told complete). null when none is open.
 */
export function causeWords(record) {
    const open = Array.isArray(record?.stillIncomplete) ? record.stillIncomplete : [];
    const causes = [];
    if (open.some(totalLags)) causes.push('the platform\'s totals lag behind its rows after a create');
    if (open.some((l) => l.total !== null && l.total !== undefined && l.rows < l.total)) causes.push('a listing whose rows are fewer than its total is a list that stopped short');
    if (open.some((l) => l.total === null || l.total === undefined)) causes.push('a listing the platform gave no total for cannot be told complete');
    return causes.length === 0 ? null : causes.join('; ');
}

/**
 * What the patient read after the create ended with, in words — how often each listing was read, how many seconds of waiting, which listings were still not read to their end and how many rows of which
 * total — for the unmet field and the advice; null when the record is absent or nothing was left open.
 */
export function stillOpenWords(record) {
    if (record === undefined || record === null || !Array.isArray(record.stillIncomplete) || record.stillIncomplete.length === 0) return null;
    const open = record.stillIncomplete;
    const names = open.map((l) => `${l.listing} (${shortfallWords(l)})`);
    const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
    const lag = stillLagging(record) ? ' — a total smaller than the rows read is the platform\'s lag after a create (this tool does not take such a list for complete)' : '';
    return `after the create the plan listings were read (${readCountsWords(record)}) over ${record.waitedSeconds} seconds of waiting, and ${list} ${open.length === 1 ? 'was' : 'were'} still not read to ${open.length === 1 ? 'its' : 'their'} end${lag}`;
}

/**
 * Where the patient read STOPPED, in words — the read or the closing pass, the listing, the error's code (all the record keeps of it), how many rounds had been complete and which listings were never
 * read — for a record that carries `failed`; null when the read did not stop.
 */
export function failedWords(record) {
    const f = record?.failed;
    if (f === undefined || f === null) return null;
    const done = record.reads === 0 ? 'before any round was complete' : `after ${record.reads} complete ${record.reads === 1 ? 'round' : 'rounds'}`;
    const unread = Array.isArray(record.notRead) && record.notRead.length > 0
        ? `; ${record.notRead.length === 1 ? 'one listing was' : `${record.notRead.length} listings were`} not read at all (${record.notRead.join(', ')})` : '';
    return `the read of the plan listings after the create stopped in ${f.closing ? 'the closing pass' : `read ${f.round}`}, at ${f.listing} (${f.code}), ${done}${unread}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The comparison

const sameScalar = (a, b) => a === b || (a !== null && b !== null && typeof a !== 'object' && typeof b !== 'object' && String(a) === String(b));
const sameProducts = (a, b) => (a === null || b === null ? a === b : a.length === b.length && a.every((x, i) => x === b[i]));
const same = (field, a, b) => (field === 'products' ? sameProducts(a, b) : sameScalar(a, b));

/** The plans of a snapshot by id, each with the label of the listing it was first found in. */
function indexOf(snapshot) {
    const index = new Map();
    for (const l of snapshot.listings) for (const plan of l.plans) if (!index.has(plan.id)) index.set(plan.id, { listing: l.label, plan });
    return index;
}

/**
 * The plan ids that a snapshot lists in MORE THAN ONE listing: [{ id, listings: [labels] }], in the order the listings are read. One plan id in two tables of one snapshot is never right: the listings are read
 * one after the other, so a plan that moves from one table to another between two of the reads is listed in both (SV4 of the safety verification). null / undefined: none.
 */
export function duplicatesIn(snapshot) {
    if (snapshot === null || snapshot === undefined) return [];
    const where = new Map();
    for (const l of snapshot.listings) for (const plan of l.plans) where.set(plan.id, [...(where.get(plan.id) ?? []), l.label]);
    return [...where].filter(([, labels]) => labels.length > 1).map(([id, listings]) => ({ id, listings }));
}

/** The plans of `duplicatesIn`, in words for a reason: at most ten, then "and N more". */
export function duplicateWords(doubled) {
    const named = doubled.slice(0, 10).map((d) => `plan ${d.id} (${d.listings.join(' and ')})`).join('; ');
    return doubled.length > 10 ? `${named}; and ${doubled.length - 10} more` : named;
}

/**
 * Plan by plan, what changed between the snapshot of the send and the one after the create. `exceptId` is the new plan (never "added"); `exceptIds` the new plans of a batch's one comparison. Returns
 *   compared    whether there was a snapshot from before the send to compare with (false: nothing was compared)
 *   complete    whether both snapshots were read to the end of every listing (without it, "nothing went missing" is not proven)
 *   missing     [{ id, listing }]               listed before, listed nowhere now — said only when the snapshot after was read to the end of every listing: a plan that is absent from rows that
 *               stopped short may be on the part that was not read, and is then `unconfirmed`
 *   unconfirmed [{ id, listing }]               listed before, not among the rows read now, but a listing after the create was not read to its end
 *   changed     [{ id, listing, fields, now, listedIn? }]  still listed, but another fingerprint field and/or another table (`fields` has 'listing' for that); `listing` is where it was, `now` where it is. A plan
 *               that the snapshot after lists in TWO tables or more (a move between two reads of one pass) is changed in `listing` all the same: `listedIn` names the tables, `now` joins them with "and"
 *   added       [id]                            listed now, not before, other than `exceptId`
 *   before / after   { planCount, complete } of the two snapshots (before is null when there was none)
 */
export function comparePlans(before, after, { exceptId = null, exceptIds = [] } = {}) {
    const afterSummary = after === null || after === undefined ? null : { planCount: after.planCount, complete: after.complete };
    if (before === null || before === undefined || after === null || after === undefined) {
        return { compared: false, complete: false, missing: [], unconfirmed: [], changed: [], added: [], before: before ? { planCount: before.planCount, complete: before.complete } : null, after: afterSummary };
    }
    const was = indexOf(before);
    const now = indexOf(after);
    const doubled = new Map(duplicatesIn(after).map((d) => [d.id, d.listings]));
    const missing = [];
    const unconfirmed = [];
    const changed = [];
    for (const [id, old] of was) {
        const current = now.get(id);
        if (current === undefined) {
            // A plan is claimed GONE on a complete read alone. Rows that are not the whole list prove nothing of the plans they leave out — and "every plan listed before is among the rows" is no proof either
            // when the listing is incomplete: a total smaller than the rows is the platform's lag, but comparePlans does not guess which of the two numbers is right (its `complete` stays false) — the caller that
            // knows the rows to expect has already taken a listing that holds exactly them for complete (readListingsPatiently's `expected`), and says so.
            (after.complete === true ? missing : unconfirmed).push({ id, listing: old.listing });
            continue;
        }
        const fields = FINGERPRINT_FIELDS.filter((f) => !same(f, old.plan[f], current.plan[f]));
        const twice = doubled.get(id);
        if (current.listing !== old.listing || twice !== undefined) fields.push('listing');
        if (fields.length > 0) changed.push({ id, listing: old.listing, fields, now: twice === undefined ? current.listing : twice.join(' and '), ...(twice === undefined ? {} : { listedIn: twice }) });
    }
    const except = new Set(exceptIds);
    if (exceptId !== null) except.add(exceptId);
    const added = [...now.keys()].filter((id) => !was.has(id) && !except.has(id));
    return {
        compared: true, complete: before.complete === true && after.complete === true, missing, unconfirmed, changed, added,
        before: { planCount: before.planCount, complete: before.complete }, after: afterSummary,
    };
}

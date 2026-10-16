// The read-back of a 商品乘方 create: what the platform holds for the plan the multi form made, and where it lists it. Not a command: it exports no `run`.
//
// WHAT IS READ, and why it is not the 全域 create's read-back. The plan is read by the id the create's answer named, with the request `qianchuan campaign-detail` sends (GET ad-detail-plus; the plan
// table's own refresh uses it). A 乘方 plan's detail has another shape than a 全域 plan's (VALIDATION section 44, overall-flags-live.md): its scene is autoManageCmd.adlabScene 1, it carries the
// cost items (overallRoiCostItems, [3, 4] on this account), the multi marker (isMultiAwemeUid) and a creative per (product, 抖音号) pair WITH the 抖音号 (createMultiProductsCreative[].awemeUid; a
// 全域 plan's creatives have none). The read-back therefore holds the platform to every decision of the body — the scene, the cost items, the multi marker, the products, the 抖音号 AND the pairs, the
// budget, the ROI goal, the schedule, 智能优惠券, AIGC, that 自动拉取抖音号 stayed off — and to WHERE the plan is listed: in the 商品乘方 table (the listing `qianchuan uni-campaigns --scene overall` reads:
// list-summary for the total, list-required with the nested body, overall-campaigns.mjs) and in none of the four 全域 views (uni-campaigns' own requests). The listings are read PATIENTLY (the
// platform's lists lag behind a write, and so do their totals: create-listings-overall.mjs readListingsPatiently — reads only, the write is never repeated): a listing is read again, alone, while it is
// not read to its end (its rows and its total disagree) or, for the 乘方 table, does not list the plan yet, and when that took more than one round ONE CLOSING PASS follows at once that reads again every
// listing the final round did not read; the answer is the last read of each, every one from the final round or the closing pass (so the snapshot is not a composite in time).
//
// THE OTHER PLANS. Publishing a 乘方 plan can delete the plans that exclude it and a start pauses them (the page's dialogs: create-listings-overall.mjs says what is known), and no check of the NEW plan
// can see that an OLD one went away. The placement read therefore reads all six plan listings (the 商品乘方 table's two views and the 全域 table's four) and keeps them as the `snapshot` the command
// compares with the one it took as the last read before the send; the result of that comparison, `otherPlans`, is an expectation of its own (a plan gone or changed is ACCEPTED_UNVERIFIED, never VERIFIED).
// The loud line for a plan gone or changed (otherPlansAlarm) is said when the patient read has ended or failed, not per round, and a run stopped before that holds the baseline only in its process.
// A snapshot is compared only once it is COMPLETE or the patience has ended: both real creates (2026-10-10, docs/VALIDATION.md sections 49 and 51) had their 乘方 listing returned with the new plan and a total that did not count it yet
// (rows N+1, total N), which is "not read to its end", and a comparison made on it could not say that nothing was missing. The patient read ran for real once (the second real create, section 51): the total caught up in the seventh read
// (7 reads, 57.5 s of waiting), the closing pass read the other five listings, the comparison was complete and the verdict VERIFIED_SUCCESS. NOT SEEN for real: the waits used up (a listing still not complete after 87.5 s: ACCEPTED_UNVERIFIED),
// a listing read that fails after a real create, a closing pass that finds a change, a plan listed in two tables of one snapshot. The third real create (2026-10-12, section 58) lagged the other way: the plan itself was not listed in the
// four reads of the shared waits (12.5 s) although every listing was complete, and was listed by a read about a minute after the create; a plan that the 乘方 table does not list yet is therefore waited for with the same waits as a listing that is
// not complete (the waits used up with the plan still not listed: not seen for real either). The reads (how many, the seconds waited, which listing was incomplete on which
// read) are in `placement.listingReads`.
//
// WHAT A DEVIATION IS. Every expectation is an `alsoRequested` entry of the write base: a plan that reads differently is ACCEPTED_UNVERIFIED with the field named ("requested X, read Y"), never a
// success; `readBackAdvice` adds, per deviation, the sentence that says what to read next (a detail that still reads scene 0, a pair missing from the creatives, a plan the 乘方 table does not
// list yet or lists in a 全域 view, a platform that switched 自动拉取抖音号 on).
//
// SEEN TWICE: the detail of a plan this create made (2026-10-10, one pair each time, docs/VALIDATION.md sections 49 and 51: the read-back matched in every field); SEEN with TWO pairs, in one run (2026-10-12, docs/VALIDATION.md section 60: the read-back matched in every field); NEVER SEEN: the detail of a plan with more than two pairs. The shape above
// is the one of the 72 existing 乘方 plans, of the two plans the upgrade made on 2026-10-10 (section 44) and, for one pair, of the two plans this create made. A key the detail does not carry is read as nothing (null),
// and nothing is "equal to" nothing: the expectation on it is unmet and says "read null".

import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import {
    ADLAB_SCENE_OVERALL, accountGet, mismatch, sceneOf,
} from './common.mjs';
import { EXTERNAL_ACTION_PURE_PAY_ROI, QCPX_MODES, SCHEDULE_TYPES, SMART_BID_TYPES } from './create-body.mjs';
import {
    LISTINGS, LISTING_LAG_WAITS_MS, causeWords, failedWords, readCountsWords, readListing, readListingsPatiently, readsOf, stillLagging, stillOpenWords,
} from './create-listings-overall.mjs';
import { findPlansByName, planFacts } from './create-reads.mjs';
import { DELIVERY_DELETED, PLAN_DETAIL_PATH, switchText } from './plan-state.mjs';
import { READ_BACK_WAITS_MS, announcingPause, readPatiently } from './read-back.mjs';

const site = SITES.qianchuan;
const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** An id of the detail as text: a string of digits, or a number JSON holds exactly; nothing is null; a number that lost digits or anything else is a changed answer. */
function idOf(v, what, where) {
    if (v === undefined || v === null || v === '') return null;
    if (typeof v === 'string' && /^\d+$/.test(v)) return v;
    if (typeof v === 'number') {
        if (Number.isSafeInteger(v) && v >= 0) return String(v);
        throw mismatch(what, `${where} is a number that cannot be read exactly (above 2^53, its digits are lost)`);
    }
    throw mismatch(what, `${where} is ${kind(v)}, not an id`);
}

/** A flag of the detail: true, false, or null for nothing; another type is a changed answer. */
function flagOf(obj, name, what) {
    const v = obj?.[name];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'boolean') throw mismatch(what, `"${name}" is ${kind(v)}, not true/false`);
    return v;
}

// ---------------------------------------------------------------------------------------------------------------------
// The plan's detail

/**
 * What the platform holds for plan `id`, from ad-detail-plus in the 乘方 shape: the fields of the 全域 create's read-back (create-reads.mjs planFacts, with its checks) and, on top of them, the scene
 * by the page's own kind test (a place that holds something other than a whole number is SCHEMA_MISMATCH), the multi marker, `noAweme`, `autoAwemeMaterial`, the cost items, the switch and the pairs
 * the creatives name. `pairs` is the sorted list of "<productId>:<awemeUid>" (null when the detail has no creatives or an empty list: nothing was read); `pairsNamed` is false when a creative names no
 * product or no 抖音号 (that creative shows no pair).
 */
export function overallPlanFacts(json, id, what) {
    const facts = planFacts(json, id, what);
    const info = json.data.adDetailInfo;
    const { adlabScene, scene } = sceneOf(info, { what });
    const auto = isObject(info.autoManageCmd) ? info.autoManageCmd : null;
    const multiAweme = flagOf(info, 'isMultiAwemeUid', what) ?? flagOf(auto, 'isMultiAwemeUid', what);
    const noAweme = flagOf(auto, 'noAwemeUid', what) ?? flagOf(info, 'noAwemeUid', what);
    const autoAwemeMaterial = flagOf(info, 'autoAwemeMaterial', what);
    let costItems = null;
    if (info.overallRoiCostItems !== undefined && info.overallRoiCostItems !== null) {
        const list = info.overallRoiCostItems;
        if (!Array.isArray(list)) throw mismatch(what, `"overallRoiCostItems" is ${kind(list)}, not a list`);
        list.forEach((n, i) => {
            if (!Number.isSafeInteger(n)) throw mismatch(what, `"overallRoiCostItems[${i}]" is ${kind(n)}, not a whole number`);
        });
        costItems = [...list].sort((a, b) => a - b);
    }
    let pairs = null;
    let pairsNamed = false;
    const creatives = info.createMultiProductsCreative;
    if (creatives !== undefined && creatives !== null && creatives.length > 0) {
        pairsNamed = true;
        const named = new Set();
        creatives.forEach((c, i) => {
            if (!isObject(c)) throw mismatch(what, `createMultiProductsCreative[${i}] is ${kind(c)}, not an object`);
            const productId = idOf(c.productId, what, `createMultiProductsCreative[${i}].productId`);
            const awemeUid = idOf(c.awemeUid, what, `createMultiProductsCreative[${i}].awemeUid`);
            if (productId === null || awemeUid === null) pairsNamed = false;
            else named.add(`${productId}:${awemeUid}`);
        });
        pairs = [...named].sort();
    }
    const opt = info.adOptType;
    if (!Number.isSafeInteger(opt)) throw mismatch(what, `"adOptType" is ${kind(opt)}, not an integer`);
    return {
        ...facts, adlabScene, scene, multiAweme, noAweme, autoAwemeMaterial, costItems, pairs, pairsNamed, adOptType: opt, switch: switchText(opt), deleted: info.adDeliveryType === DELIVERY_DELETED,
    };
}

/** Ask the platform for plan `id` and read its facts. One GET: the request qianchuan campaign-detail sends. */
export async function readOverallPlan(t, account, id) {
    const what = `新建乘方计划 ${id} 的详情`;
    return overallPlanFacts(await readJson(t, site, accountGet(site, account, PLAN_DETAIL_PATH, { adid: id }), { what }), id, what);
}

// ---------------------------------------------------------------------------------------------------------------------
// Where the plan is listed

/**
 * Where plan `id` is listed: in the 商品乘方 table and in which of the four 全域 views, and the six listings as the snapshot the command compares with the one it read before the send. ALL SIX are read
 * PATIENTLY (create-listings-overall.mjs readListingsPatiently, `waits` LISTING_LAG_WAITS_MS unless given): a listing that is not complete — its rows and its total disagree, as the 商品乘方 table's did
 * on both real creates, rows N+1 against a total N — or, for the 商品乘方 table, does not list the plan yet, is read again, alone, after the wait, until every listing is complete or the waits are
 * used up (reads only); when the rounds were more than one, one closing pass reads again, at once, every listing the final round did not read. `complete` flags say whether a listing was read to its end
 * at its LAST read: a plan is "not in" a listing only when it was. `listingReads` is the record of the reads (how many patient rounds, the waits, per round which listings were read and which of them
 * came back incomplete — rows and total — and whether the 乘方 table listed the plan, and the closing pass as an entry of its own: `closing`). `overallReads` counts the reads of the 商品乘方 product listing,
 * the closing read included.
 * @returns {Promise<{ inOverall: boolean, overallComplete: boolean, overallTotal: number|null, overallReads: number, inUni: string[], uniComplete: boolean, uniTotals: (number|null)[], snapshot: object, listingReads: object }>}
 */
export async function readPlacement(t, account, id, { day, pause, waits, hold, expected = null } = {}) {
    const patient = await readListingsPatiently(t, account, { day, pause, planId: id, hold, expected, ...(waits === undefined ? {} : { waits }) });
    return placementOf(patient, id);
}

/**
 * The placement of what a patient read has read (readListingsPatiently's result): where plan `id` is listed, the snapshot and the record. For a read that STOPPED (`hold.read()` after the error)
 * a listing that was never read is not complete and lists nothing, and the snapshot is whatever was read (null: nothing). null for a `hold` that holds no read.
 */
export function placementSoFar(hold, id) {
    const patient = typeof hold?.read === 'function' ? hold.read() : null;
    return patient === null ? null : placementOf(patient, id);
}

function placementOf(patient, id) {
    const [overallProduct, , ...uni] = LISTINGS;
    const shown = patient.latest.get(overallProduct.key) ?? null;
    const inUni = [];
    const totals = [];
    let uniComplete = true;
    for (const listing of uni) {
        const read = patient.latest.get(listing.key);
        totals.push(read === undefined ? null : read.total);
        if (read === undefined || !read.complete) uniComplete = false;
        if (read !== undefined && read.rows.some((r) => String(r.id) === id)) inUni.push(read.label);
    }
    return {
        inOverall: shown !== null && shown.rows.some((r) => String(r.id) === id), overallComplete: shown !== null && shown.complete === true, overallTotal: shown === null ? null : shown.total,
        overallReads: readsOf(patient.record).filter((read) => read.listings.includes(overallProduct.label)).length, inUni, uniComplete, uniTotals: totals,
        snapshot: patient.snapshot, listingReads: patient.record,
    };
}

const secondsOf = (waits) => waits.reduce((a, b) => a + b, 0) / 1000;

/**
 * What the patient read of the listings is WAITING FOR when the long-wait note is said, in words, from the record of its reads so far: the plan that the 商品乘方 table does not list yet (the LAST round's
 * `planListed` is false), the listings that are not read to their end (`stillIncomplete`, the cause by what each returned: causeWords), or both. A record that can not tell (none, no round yet, or a last
 * round that lacks no plan and leaves no listing open) says both as possible. The plan is waited for with the same schedule as a listing that is not complete (create-listings-overall.mjs
 * LISTING_LAG_WAITS_MS), so the note has to say which of the two it is: the case that made it so is the third real create (2026-10-12, docs/VALIDATION.md section 58), where the plan was not listed
 * and every listing was complete.
 */
function waitingWords(record, id) {
    const rounds = Array.isArray(record?.rounds) ? record.rounds : [];
    const unlisted = rounds.length > 0 && rounds.at(-1).planListed === false;
    const open = Array.isArray(record?.stillIncomplete) && record.stillIncomplete.length > 0;
    const cause = causeWords(record);
    const late = 'the platform can list a new plan late after a create';
    if (unlisted && open) return `the 商品乘方 table still does not list plan ${id} and the plan listings are still not all read to their end — ${late}${cause === null ? '' : `; ${cause}`}`;
    if (unlisted) return `the 商品乘方 table still does not list plan ${id}, although every plan listing was read to its end — ${late}`;
    if (open) return `the plan listings are still not all read to their end${cause === null ? '' : ` — ${cause}`}`;
    return `the plan listings are not settled yet: a listing is not read to its end, or the 商品乘方 table does not list plan ${id} yet`;
}

/**
 * What a run says ONCE on stderr when the patient read of the listings after the create goes on past the shared waits — as the first wait of its own (the fourth) begins: up to then it waited what
 * every patient read-back waits (12.5 s), from then on up to 75 s more may follow in which nothing else is said, and a run stopped in them (Ctrl-C, a wrapper's timeout) ends with no verdict.
 * A hint, not a hook: it is said before the wait, nothing is registered, and the result does not carry it (listingReads tells the reads). It says only what the run KNOWS at that moment (`known`):
 *   id          the plan id the read-back is about              name       the name this run sent
 *   fromAnswer  the id is the one the create's answer named (else: found by the exact name)
 *   otherName   the name of the plan the answer named when it is NOT the name this run sent (an existing plan: the pause went there), else null
 *   pauseOption --pause-after-create was given               baselineCount  the plans listed just before the send (a count, no names), or null
 *   planSwitch  what the run's own detail read of the plan (the first read of the read-back) showed of its switch: 'on', 'off', or anything else / nothing (not told)
 *   record      the record of the reads so far (readListingsPatiently's), or null
 * so it does not call a looked-up id "answered" (no plan id came back from the create), does not send the operator to read a stranger plan, says WHAT THE READ IS WAITING FOR by the record's last round
 * (waitingWords: the plan the 商品乘方 table does not list yet, a listing that is not read to its end — its cause by what the open listings returned, causeWords: rows more than the total is the platform's lag, rows
 * fewer is a list that stopped short —, or both), says what the detail read at the start of the read-back showed of the plan (ON, OFF, not told), whether this run sent a pause and — only for a plan that
 * reads ON — how to pause it, how often each listing was read and how many plans the comparison will be made against.
 * The note is said whichever of the two it waits for. A plan that the table does not list yet while every listing is complete is waited for with the whole schedule since the third real create (2026-10-12,
 * docs/VALIDATION.md section 58, where the row came between 30 and 60 s after the create); the rule before gave such a plan up after the shared waits, so no note was ever said for it, and a note that only
 * knew the lagging totals would be silent or wrong about it.
 */
export function listingsLongWaitNote(known) {
    const { id, name, fromAnswer, otherName, pauseOption, planSwitch, baselineCount, record } = known;
    const q = JSON.stringify;
    const findIt = 'qianchuan uni-campaigns --scene overall --view product';
    const plan = fromAnswer
        ? (otherName === null ? `the create was answered (the answer names plan ${id})`
            : `the create was answered, and the plan it names (${id}) is called ${q(otherName)}, not ${q(name)}, the name this run sent: it is probably an existing plan, not the one this run made`)
        : `the create was sent and no plan id came back from it (plan ${id} was found by its exact name ${q(name)})`;
    let state;
    if (otherName !== null) {
        state = `The plan this run made may be ON: find it by its exact name ${q(name)} in ${findIt}${pauseOption ? `; the pause after the create went to plan ${id}, an existing plan (see [PAUSED_OTHER_PLAN])` : ''}.`;
    } else {
        // what the run's OWN detail read of the plan (the first read of the read-back) showed, not what a new plan usually is: a new plan is created ON, but the platform may have made it paused
        const shows = planSwitch === 'on' ? `shows plan ${id} ON` : planSwitch === 'off' ? `shows plan ${id} OFF (paused)` : `did not tell whether plan ${id} is on`;
        const pauseSent = fromAnswer && pauseOption;
        const pausedBy = pauseSent ? '--pause-after-create sent the pause before the read-back (its row in the result says whether it landed)'
            : pauseOption ? 'this run sent no pause: a plan found only by its name is never paused by --pause-after-create' : 'this run sent no pause (--pause-after-create was not given)';
        const todo = planSwitch === 'on' ? ` — qianchuan plan-switch --id ${id} --to off pauses it` : planSwitch === 'off' ? '' : ` — read qianchuan campaign-detail --id ${id}`;
        state = `The detail read at the start of the read-back ${shows}; ${pausedBy}${todo}.`;
    }
    const baseline = baselineCount === null || baselineCount === undefined ? ''
        : ` ${baselineCount === 1 ? '1 plan was' : `${baselineCount} plans were`} listed just before the send; the comparison with the listings after the create is made when this read has ended (the alarm for a plan that went away or changed is said then), and only this process holds those plans.`;
    const toRead = otherName !== null ? `${findIt} for the plan ${q(name)}` : `qianchuan campaign-detail --id ${id}`;
    return `${plan} and its read-back is going on: after ${READ_BACK_WAITS_MS.length + 1} reads (${secondsOf(READ_BACK_WAITS_MS)} seconds of waiting) ${waitingWords(record, id)}. `
        + `Reading on — reads only, the create is not sent again: at most ${LISTING_LAG_WAITS_MS.length - READ_BACK_WAITS_MS.length} more reads and ${secondsOf(LISTING_LAG_WAITS_MS) - secondsOf(READ_BACK_WAITS_MS)} seconds more of waiting, ${secondsOf(LISTING_LAG_WAITS_MS)} seconds in all;`
        + `${record === null || record === undefined ? '' : ` so far ${readCountsWords(record)};`} then one closing read of every listing the last round did not read. `
        + `${state}${baseline} Stopped now (Ctrl-C), the run ends with no verdict: read ${toRead} and qianchuan uni-campaigns --scene all before doing anything, and do NOT create again.`;
}

/** The pause of the patient listing read, one per run: ctx.sleep where a test gives one, else a real wait; it says listingsLongWaitNote(known()) once as the first wait past the shared ones begins. */
export const listingsPause = (ctx, known) => announcingPause(ctx, () => listingsLongWaitNote(known()));

/**
 * The plans that carry this exact name, for a create whose answer named no plan: the 商品乘方 table first; where it lists none, the 全域 商品自选 · 控成本 view (the create-reads.mjs lookup of the 全域
 * create: the newest 100 plans), because a platform that made a 全域 plan from this body must be found too. `where` says which table the ids are from. The lookup is PATIENT like the placement read
 * (the lists lag behind a write, and a plan that exists but is not listed yet would otherwise read as "no plan"): while it finds nothing it asks again after 2.5, 4 and 6 seconds — reads only, the
 * create is never repeated — and it does not wait when `refused()` says the platform REFUSED the create (nothing was applied). Several plans of the name end the waiting: more reads would not make it unambiguous.
 * @returns {Promise<{ ids: string[], where: 'overall'|'uni'|null }>}
 */
export async function findPlanByName(t, account, name, { day, pause, refused = () => false }) {
    const look = async () => {
        const table = await readListing(t, account, LISTINGS[0], day);
        const overall = table.rows.filter((r) => r.name === name).map((r) => String(r.id));
        if (overall.length > 0) return { ids: overall, where: 'overall' };
        const uni = await findPlansByName(t, account, name, 'custom', { day });
        return { ids: uni, where: uni.length > 0 ? 'uni' : null };
    };
    const { result } = await readPatiently(look, (found) => refused() || found.ids.length > 0, pause === undefined ? {} : { pause });
    return result;
}

// ---------------------------------------------------------------------------------------------------------------------
// What the platform is held to

const same = (a, b) => a === b;
const sameList = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => x === b[i]);

/** What the read-back says of the placement of a row: what was read, in words. */
function placementWords(row) {
    const p = row.placement;
    if (p === undefined || p === null) return 'not read';
    const first = p.inOverall ? 'listed in the 商品乘方 table'
        : p.overallComplete ? 'not listed in the 商品乘方 table (the listing was read to its end)' : 'not listed in the 商品乘方 table (the listing was not read to its end)';
    const second = p.inUni.length > 0 ? `listed in ${p.inUni.join(', ')}` : p.uniComplete ? 'in none of the four 全域 views' : 'the 全域 views were not read to their end';
    return `${first}; ${second}`;
}

/** What changed about a plan, in words: the fields, and — for a plan listed in two tables at once — which tables. */
const changeWords = (c) => `${c.fields.join(', ')}${c.listedIn === undefined ? '' : ` (listed in two tables at once: ${c.listedIn.join(' and ')})`}`;

/** The ids of plans for a sentence: at most ten, then "and N more". */
const idsText = (ids) => (ids.length > 10 ? `${ids.slice(0, 10).join(', ')} and ${ids.length - 10} more` : ids.join(', '));
const plans = (n) => (n === 1 ? '1 plan' : `${n} plans`);
/** The commands that read plans one by one: the first three, then "the same for the others". */
const readEach = (ids) => `${ids.slice(0, 3).map((id) => `qianchuan campaign-detail --id ${id}`).join('; ')}${ids.length > 3 ? ' (and the same for the other plans)' : ''}`;

/** What the read-back says of the comparison with the plans listed just before the send: what was compared, in words. */
function otherPlansWords(row) {
    const o = row.otherPlans;
    if (o === undefined || o === null || o.compared !== true) return 'not compared (no plan listing was read just before the send)';
    const parts = [];
    if (o.missing.length > 0) parts.push(`${plans(o.missing.length)} listed just before the send ${o.missing.length === 1 ? 'is' : 'are'} not listed now: ${idsText(o.missing.map((m) => m.id))}`);
    if (o.changed.length > 0) parts.push(`${plans(o.changed.length)} changed: ${o.changed.slice(0, 10).map((c) => `${c.id} (${changeWords(c)})`).join('; ')}${o.changed.length > 10 ? ` and ${o.changed.length - 10} more` : ''}`);
    if (!o.complete) {
        parts.push(`the listings were not all read to their end, so a plan that went missing could not be seen${o.unconfirmed.length > 0 ? ` (${plans(o.unconfirmed.length)} listed just before the send ${o.unconfirmed.length === 1 ? 'is' : 'are'} not among the rows read: ${idsText(o.unconfirmed.map((m) => m.id))})` : ''}`);
        const open = stillOpenWords(row.placement?.listingReads);
        if (open !== null) parts.push(open);
    }
    return parts.length > 0 ? parts.join('; ') : `all ${o.before.planCount} plans listed just before the send are listed now, unchanged`;
}

/**
 * What the placement and the comparison with the other plans are, in a run whose listings are read by its BATCH (`--compare-listings per-batch` of plan-create-batch: the batch reads the six listings once, before
 * its first send, and compares them once, after its last create): marked, not read. The row's own expectations on them are not made (expectationsOfOverall's `listings: 'deferred'`) and the advice says nothing of them.
 */
export const DEFERRED_TO_BATCH = Object.freeze({ deferred: true });

/**
 * The per-field expectations of the read-back: what the platform must hold for this request (the platform's own field names). `req` is requestOf's answer, `sent` what the body carried that the
 * request does not say ({ aigc: true | false | null (no key), autoAweme: the auto-pull field was in the body, costItems }). AIGC: what was sent is checked; when nothing could be sent but --aigc off
 * was asked, the platform must not hold it on. A list the detail did not carry has read nothing and matches nothing.
 */
export function expectationsOfOverall(req, sent, { listings = 'own' } = {}) {
    const productsWanted = [...new Set(req.pairs.map((p) => p.productId))].sort();
    const awemesWanted = [...new Set(req.pairs.map((p) => p.awemeUid))].sort();
    const pairsWanted = [...new Set(req.pairs.map((p) => `${p.productId}:${p.awemeUid}`))].sort();
    const costWanted = [...sent.costItems].sort((a, b) => a - b);
    const list = [
        { field: 'marGoal', desired: 1, matches: (r) => same(r.marGoal, 1), observed: (r) => r.marGoal },
        { field: 'adlabScene', desired: ADLAB_SCENE_OVERALL, matches: (r) => same(r.adlabScene, ADLAB_SCENE_OVERALL), observed: (r) => r.adlabScene },
        { field: 'budget', desired: req.budget.units, matches: (r) => same(r.budget, req.budget.units), observed: (r) => r.budget },
        { field: 'budgetMode', desired: 0, matches: (r) => same(r.budgetMode, 0), observed: (r) => r.budgetMode },
        { field: 'smartBidType', desired: SMART_BID_TYPES.custom, matches: (r) => same(r.smartBidType, SMART_BID_TYPES.custom), observed: (r) => r.smartBidType },
        { field: 'ecpRoi2Goal', desired: req.roi, matches: (r) => same(r.ecpRoi2Goal, req.roi), observed: (r) => r.ecpRoi2Goal },
        { field: 'deepExternalAction', desired: EXTERNAL_ACTION_PURE_PAY_ROI, matches: (r) => same(r.deepExternalAction, EXTERNAL_ACTION_PURE_PAY_ROI), observed: (r) => r.deepExternalAction },
        { field: 'scheduleType', desired: req.schedule.scheduleType, matches: (r) => same(r.scheduleType, req.schedule.scheduleType), observed: (r) => r.scheduleType },
        ...(req.schedule.scheduleType === SCHEDULE_TYPES.startEnd ? [
            { field: 'startTime', desired: String(req.schedule.startDate), matches: (r) => same(r.startTime, String(req.schedule.startDate)), observed: (r) => r.startTime },
            { field: 'endTime', desired: String(req.schedule.endDate), matches: (r) => same(r.endTime, String(req.schedule.endDate)), observed: (r) => r.endTime },
        ] : []),
        { field: 'qcpxMode', desired: QCPX_MODES[req.qcpx], matches: (r) => same(r.qcpxMode, QCPX_MODES[req.qcpx]), observed: (r) => r.qcpxMode },
        { field: 'overallRoiCostItems', desired: costWanted.join(','), matches: (r) => sameList(r.costItems, costWanted), observed: (r) => (r.costItems === null ? null : r.costItems.join(',')) },
        { field: 'isMultiAwemeUid', desired: true, matches: (r) => same(r.multiAweme, true), observed: (r) => r.multiAweme },
        { field: 'noAwemeUid', desired: false, matches: (r) => r.noAweme !== true, observed: (r) => r.noAweme },
        // the platform switching 自动拉取抖音号 on although the body said off: the plan would then take 抖音号 the caller did not name
        ...(sent.autoAweme ? [{ field: 'autoAwemeMaterial', desired: false, matches: (r) => r.autoAwemeMaterial !== true, observed: (r) => r.autoAwemeMaterial }] : []),
        { field: 'products', desired: productsWanted.join(','), matches: (r) => r.productIds !== null && sameList(r.productIds, productsWanted), observed: (r) => (r.productIds === null ? null : r.productIds.join(',')) },
        { field: 'aweme', desired: awemesWanted.join(','), matches: (r) => r.awemeUserIds !== null && sameList([...new Set(r.awemeUserIds)].sort(), awemesWanted), observed: (r) => (r.awemeUserIds === null ? null : r.awemeUserIds.join(',')) },
        { field: 'pairs', desired: pairsWanted.join(','), matches: (r) => r.pairs !== null && r.pairsNamed === true && sameList(r.pairs, pairsWanted), observed: (r) => (r.pairs === null ? null : `${r.pairs.join(',')}${r.pairsNamed ? '' : ' (a creative names no 抖音号)'}`) },
    ];
    if (sent.aigc !== null) list.push({ field: 'enableAigcCreative', desired: sent.aigc, matches: (r) => same(r.enableAigcCreative, sent.aigc), observed: (r) => r.enableAigcCreative });
    else if (req.aigc === 'off') list.push({ field: 'enableAigcCreative', desired: false, matches: (r) => r.enableAigcCreative !== true, observed: (r) => r.enableAigcCreative });
    list.push({ field: 'deleted', desired: false, matches: (r) => r.deleted !== true, observed: (r) => r.deleted });
    // (a run whose listings are read by its batch holds the platform to neither: the batch's own comparison does, once, after its last create)
    if (listings === 'deferred') return list;
    list.push({
        field: 'placement', desired: 'listed in the 商品乘方 table, in none of the four 全域 views',
        matches: (r) => r.placement !== undefined && r.placement !== null && r.placement.inOverall === true && r.placement.inUni.length === 0 && r.placement.uniComplete === true,
        observed: (r) => placementWords(r),
    });
    list.push({
        field: 'otherPlans', desired: 'every plan listed just before the send is still listed, unchanged, in its table',
        matches: (r) => r.otherPlans !== undefined && r.otherPlans !== null && r.otherPlans.compared === true && r.otherPlans.complete === true && r.otherPlans.missing.length === 0 && r.otherPlans.changed.length === 0,
        observed: (r) => otherPlansWords(r),
    });
    return list;
}

/**
 * The loud line (stderr) for a comparison that found a plan gone or changed, or null when it found none: what happened, what it may come from, and what to read. The plans are the ones listed just
 * before the send; the line is said as soon as the read-back has them, before the verdict. `words` says WHEN, for a comparison that is not the single command's own (a batch's one comparison,
 * create-batch-listings.mjs: the plans listed before its first send, read once after its last create): `after`, `before` and `verdict` (the subject of the last sentence); the defaults are this command's.
 */
export function otherPlansAlarm(o, { after = 'after the create', before = 'just before the send', verdict = 'This run\'s verdict' } = {}) {
    if (o === undefined || o === null || o.compared !== true || (o.missing.length === 0 && o.changed.length === 0)) return null;
    const parts = [];
    if (o.missing.length > 0) parts.push(`${plans(o.missing.length)} listed ${before} ${o.missing.length === 1 ? 'is' : 'are'} no longer listed (${idsText(o.missing.map((m) => m.id))})`);
    if (o.changed.length > 0) parts.push(`${plans(o.changed.length)} changed (${o.changed.slice(0, 10).map((c) => `${c.id}: ${changeWords(c)}`).join('; ')}${o.changed.length > 10 ? `; and ${o.changed.length - 10} more` : ''})`);
    return `[OTHER_PLANS_CHANGED] ${after}, ${parts.join(' and ')}. Publishing a 乘方 plan can make the platform delete or pause the plans that exclude it (the page's dialogs), and someone else may have changed them meanwhile; `
        + `this tool cannot undo it. Read each plan (qianchuan campaign-detail --id <id>) and qianchuan uni-campaigns --scene all before doing anything. ${verdict} is not VERIFIED.`;
}

/**
 * For each deviation of the row from what was asked, the sentence that says what to read next. `wanted` is the sorted list of "<productId>:<awemeUid>" the plan was asked to hold (the pairs are not
 * compared when it is not given); `name` is the name this run sent (the plan the answer named is not compared with it when it is not given). A plan as asked says nothing; the switch is no deviation
 * (a new plan is ON — a pause is another write).
 */
export function readBackAdvice(row, id, wanted = null, name = null) {
    const advice = [];
    const read = `qianchuan campaign-detail --id ${id}`;
    if (name !== null && typeof row.name === 'string' && row.name !== name) {
        advice.push(`the plan the answer named (${id}) is called ${JSON.stringify(row.name)}, not ${JSON.stringify(name)}, the name this run sent: it is probably an existing plan, not the one this run made — `
            + 'find the plan that was made by its exact name in the 商品乘方 table (qianchuan uni-campaigns --scene overall --view product) before doing anything, and do NOT create again');
    }
    if (row.adlabScene === null || row.adlabScene === undefined) {
        advice.push(`the detail of plan ${id} carries no adlabScene, so it is not known which plan table the platform put it in: read ${read}, then qianchuan uni-campaigns --scene all`);
    } else if (row.adlabScene !== ADLAB_SCENE_OVERALL) {
        advice.push(`the detail of plan ${id} reads adlabScene ${row.adlabScene}, not ${ADLAB_SCENE_OVERALL}: the platform may have made a 全域 plan from this body — read it with ${read} and the plan tables with qianchuan uni-campaigns --scene all before doing anything; `
            + 'this command neither converts nor deletes it');
    }
    const p = row.placement;
    // (a read that STOPPED did not wait the lag out, and reads of a listing that were complete are not "not read to their end": the words below say what that run knows)
    const stoppedRead = failedWords(p?.listingReads) !== null;
    if (p !== undefined && p !== null && p.deferred !== true) {
        if (!p.inOverall) {
            advice.push(p.overallComplete
                ? `the 商品乘方 table does not list plan ${id} (${stoppedRead ? 'its last read, before the read stopped, was complete; the lag was not waited out' : 'the listing was read to its end, after waiting out the platform\'s lag'}): read qianchuan uni-campaigns --scene overall --view product again in a minute, and ${read}`
                : `the 商品乘方 table listing was not read to its end, so whether it lists plan ${id} is not known: read qianchuan uni-campaigns --scene overall --view product again`);
        }
        if (p.inUni.length > 0) {
            advice.push(`${p.inUni.join(', ')} lists plan ${id}: the platform put the plan in the 全域 table — read ${read} and qianchuan uni-campaigns --scene all before doing anything`);
        } else if (!p.uniComplete) {
            advice.push(`the 全域 views were not all read to their end, so that plan ${id} is in none of them is not known: read qianchuan uni-campaigns --scene uni`);
        }
    }
    if (row.multiAweme === false) {
        advice.push(`the detail does not mark plan ${id} as a multi-抖音号 plan (isMultiAwemeUid false): the platform may have filed it as a single-抖音号 plan; read ${read}`);
    } else if (row.multiAweme === null || row.multiAweme === undefined) {
        advice.push(`the detail of plan ${id} does not carry the multi-抖音号 marker (isMultiAwemeUid), so it was not checked: read ${read}`);
    }
    if (row.pairs === null || row.pairs === undefined) {
        advice.push(`the detail of plan ${id} lists no creatives (createMultiProductsCreative), so the pairs were not checked: read ${read}`);
    } else if (!row.pairsNamed) {
        advice.push(`a creative of plan ${id} names no product or no 抖音号 (the 乘方 detail names the 抖音号 in every one of its creatives): the pairs cannot be told apart — read ${read}`);
    } else if (wanted !== null && !sameList(row.pairs, wanted)) {
        const missing = wanted.filter((x) => !row.pairs.includes(x));
        const extra = row.pairs.filter((x) => !wanted.includes(x));
        advice.push(`the creatives of plan ${id} do not hold the pairs asked for (${[missing.length ? `missing ${missing.join(', ')}` : null, extra.length ? `extra ${extra.join(', ')}` : null].filter(Boolean).join('; ')}): read ${read}`);
    }
    if (row.autoAwemeMaterial === true) {
        advice.push(`the platform switched 自动拉取抖音号 ON for plan ${id} although the body said false (the page can open it by itself on this account): the plan may take 抖音号 that were not named — read ${read}`);
    }
    if (row.deleted === true) {
        advice.push(`the detail reads plan ${id} as DELETED (adDeliveryType 4): the plan this run just made is gone — read ${read} and qianchuan uni-campaigns --scene all before doing anything`);
    }
    const o = row.otherPlans;
    const stopped = failedWords(row.placement?.listingReads);
    if (o?.deferred === true) return advice; // (the batch reads the listings: its own result says what it found; nothing below is about them)
    if (stopped !== null) {
        // (the plan the answer named may be another one — an existing plan with another name: it is not read, the plan this run made is looked for by its name)
        const stranger = name !== null && typeof row.name === 'string' && row.name !== name;
        const toRead = stranger ? `find the plan this run made by its exact name ${JSON.stringify(name)} in qianchuan uni-campaigns --scene overall --view product, then qianchuan uni-campaigns --scene all,` : `read ${read}, then qianchuan uni-campaigns --scene all,`;
        advice.push(`${stopped}: whether another plan was deleted or changed can only be judged from the reads made before it — ${toRead} and compare them with the baseline you took, before doing anything; do NOT create again`);
    }
    if (o === undefined || o === null || o.compared !== true) {
        advice.push(o?.before
            ? 'no plan listing was read after the create, so whether another plan was deleted or changed was not checked: read qianchuan uni-campaigns --scene all and compare it with the baseline you took'
            : 'no plan listing was read just before the send, so whether another plan was deleted or changed was not checked: read qianchuan uni-campaigns --scene all and compare it with the baseline you took');
    } else {
        if (o.missing.length > 0) {
            advice.push(`${o.missing.length === 1 ? 'plan' : 'plans'} ${idsText(o.missing.map((m) => m.id))} ${o.missing.length === 1 ? 'was' : 'were'} listed just before the send and ${o.missing.length === 1 ? 'is' : 'are'} not listed now: publishing a 乘方 plan can make the platform delete the plans that exclude it `
                + '(the page\'s dialog: 「受互斥影响的放量投放-全域投放计划、控成本投放-全域投放计划将被删除」), or someone removed them in the page meanwhile. '
                + `Read ${readEach(o.missing.map((m) => m.id))} (adDeliveryType 4 reads as deleted) and qianchuan uni-campaigns --scene all; this tool cannot restore a deleted plan`);
        }
        if (o.changed.length > 0) {
            const named = o.changed.slice(0, 10).map((c) => `${c.id} (${changeWords(c)})`);
            advice.push(`${o.changed.length === 1 ? `plan ${o.changed[0].id} changed after the send (${changeWords(o.changed[0])})` : `plans ${named.join(', ')}${o.changed.length > 10 ? ` and ${o.changed.length - 10} more` : ''} changed after the send`}: a start also makes the platform pause the plans that exclude the started one `
                + `(the page's start dialog), or someone edited them meanwhile. Read ${readEach(o.changed.map((c) => c.id))}; qianchuan plan-switch --id <id> --to on turns a paused one on again if you want it on`);
        }
        if (!o.complete) {
            const record = row.placement?.listingReads;
            const open = stillOpenWords(record);
            const unread = Array.isArray(record?.notRead) && record.notRead.length > 0;
            if (stoppedRead && open === null && !unread) {
                // every listing was read to its end at its last read, and the read stopped: the check is unfinished, not "not read to the end"
                advice.push(`the check of the other plans was not finished (the read stopped), so what the platform did to them after the reads made before it is not known${o.missing.length + o.changed.length > 0 ? ' (the plans named above are as those reads showed them)' : ''}: `
                    + 'read qianchuan uni-campaigns --scene all and compare it with the baseline you took');
            } else {
                advice.push('the plan listings were not all read to their end (before the send or after the create), so a plan that went missing could not be seen'
                    + `${o.unconfirmed.length > 0 ? ` (${o.unconfirmed.length === 1 ? 'plan' : 'plans'} ${idsText(o.unconfirmed.map((m) => m.id))} ${o.unconfirmed.length === 1 ? 'is' : 'are'} not among the rows that were read)` : ''}`
                    + `${open === null ? '' : `; ${open}`}: read qianchuan uni-campaigns --scene all${stillLagging(record) ? ' again in a minute' : ''} and compare it with the baseline you took`);
            }
        }
    }
    return advice;
}


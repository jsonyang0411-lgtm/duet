// `qianchuan quota`: the advertiser account's 计划配额 — the level table it sits in, its counts, and the quota used.
//
// Same two reads, in the same order, that the 标准推广 page (/promotion-v2/standard, captured 2026-09-28) sends:
// - GET /ad/marketing/data/api/v1/diagnosis/adv_quota_data with aavid / gfversion: a block for feed (feedQuotaData) and
//   one for search (searchQuotaData) plans;
// - GET /ad/api/tool/v1/quota/check-adv-quota-data with CampaignType=1 (the only value the page sent): totalQuota and
//   usedQuota. What the capture shows of the pairing with the feed block: totalQuota equalled feedQuotaData.maxQuotaCount
//   and NOT searchQuotaData.maxQuotaCount (the two differ) — that match is real evidence. usedQuota, feedQuotaData.
//   deliveryAdCount and searchQuotaData.deliveryAdCount were all 0, so their equality proves nothing about which block
//   usedQuota counts. The front end's CampaignType enum reads 1 = FEED, 2 = SEARCH; with the totalQuota match, that is
//   why the pair is read as the feed figures. CampaignType is not offered as an option: 2 was never captured.
// The page also sends a HEAD to the first path just before its GET. That is the page SDK asking for an anti-forgery token
// (its two x-secsdk-csrf headers); the GET then carried x-secsdk-csrf-token. It is not a request of the page's own and
// is not sent here. The HTTP transport takes such a token for non-GET requests only, so if the first read fails over HTTP
// the missing token is a suspect next to the page signature.
// The page's own app headers are not sent either: both requests carried X-CSRFToken, qc-sid and qc-date / qc-auth / qc-key
// (the qc-* triple was seen on these two requests only, of all the requests behind the commands of this family), the first
// also x-secsdk-csrf-token. Whether the platform answers without them is unverified — if a live read differs from the
// capture, look there first.
//
// Answer contract (seen live 2026-09-28): both { data, status_code, message }.
//   adv_quota_data: data { feedQuotaData, searchQuotaData }; each block { advLevel, mostCost, deliveryAdCount, isNewAdv,
//     maxQuotaCount, adLabDeliveryCount, normalDeliveryCount, quotaLevelList: [{ level, lowerCost, upperCost, quotaCount,
//     bufferQuotaCount }] } and, in the feed block only, inefficientAdData { inefficientAdCount, inefficientAdTodayCost,
//     advTodayCost }. Numbers are strings of digits, level is a JSON number; the last level's upperCost is "-1".
//   check-adv-quota-data: data { totalQuota, usedQuota }, strings of digits.
// What is checked: every scalar above that the capture showed in every block or level row must be there as a whole number
// (a string of digits or a JSON number) or, for isNewAdv, true/false — else SCHEMA_MISMATCH naming the block and the field,
// never a null. Only the search block's inefficientAdData may be absent (the captured one had none; the feed block's is
// required, and inside either block it must be complete). A negative number is refused everywhere but one place: the
// platform's own -1 as a level's upperCost. Not checked: usedQuota against totalQuota (a used count above the total has
// not been seen; it is passed on as sent), the relations between the figures (see below), or any field not listed.
// Compared inside the capture: level numbers run 1..n in order; each level's upperCost is the next level's lowerCost; the
// block's maxQuotaCount equals the quotaCount of the level whose number is its advLevel; mostCost lies inside that level's
// [lowerCost, upperCost); deliveryAdCount equals normalDeliveryCount + adLabDeliveryCount. In the captured tables
// bufferQuotaCount equals quotaCount on every level.
//
// Units are UNVERIFIED. The cost figures (mostCost, lowerCost, upperCost, inefficientAdTodayCost, advTodayCost) are the
// platform's own numbers; the level boundaries are all multiples of 100000, which fits the 1/100000 yuan the plan budgets
// use, but no page text was seen that fixes it, so nothing is converted to yuan. What adLabDeliveryCount and
// normalDeliveryCount count, and what the "-1" upper bound and bufferQuotaCount mean, is also unverified: the names suggest
// plan counts and "no upper bound", nothing more. The front end's shared typings name quota objects AD / GROUP / PROMOTION
// (QuotaObjectType) and quota kinds FEED_ALL / SEARCH / UNION (QuotaType), but the page code that reads these two answers
// was not among the captured bundles.
//
// Not seen: an empty or error-state answer, an account without a search block, another CampaignType, an account that is
// a new advertiser (isNewAdv true). The HTTP form has not been sampled.

import { readJson, rowsField, objectField } from '../../read.mjs';
import { DyError, usageError } from '../../errors.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, qianchuanContext } from './common.mjs';

const DIAGNOSIS_PATH = '/ad/marketing/data/api/v1/diagnosis/adv_quota_data';
const CHECK_PATH = '/ad/api/tool/v1/quota/check-adv-quota-data';
const CAMPAIGN_TYPE = 1;
const CAMPAIGN_TYPES = Object.freeze({ 1: 'FEED', 2: 'SEARCH' });

export const options = { raw: { type: 'boolean' }, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy qianchuan quota — the account's 计划配额: level table, plan counts and the quota used (read only)

${ACCOUNT_HELP}  --raw                return the two platform answers untouched instead of the projected figures
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Two reads, as the 标准推广 page sends them: the level diagnosis (feed and search blocks) and the quota check for
CampaignType 1 (FEED; the only value the page uses). In the captured answers usage.totalQuota equalled the feed block's
maxQuotaCount (and not the search block's); usedQuota and both blocks' deliveryAdCount were all 0, which does not show which
of them usedQuota counts, so that it is the feed count rests on the CampaignType enum. Every number is the platform's own,
converted from its string of digits; costs are NOT converted to yuan because their unit is unverified (the level
boundaries are multiples of 100000, which fits the 1/100000 yuan of the plan budgets). An upperCost of -1 on the last level
is the platform's own value, the one negative number accepted; that it means "no upper bound" is unverified, as is the
meaning of adLabDeliveryCount, normalDeliveryCount and bufferQuotaCount.
Both answers are checked in full (also with --raw, which only changes what is returned): a figure the capture showed in
every block or level that is missing or is not a whole number is a SCHEMA_MISMATCH naming the block and the field, never a
null. Only the search block's inefficientAdData may be absent. A used count above the total is passed on as sent.
`;

const HINT = 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.';

function said(v) {
    if (v === undefined) return 'missing';
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    if (typeof v === 'object') return 'an object';
    if (typeof v === 'string') return JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v);
    return `a ${typeof v} (${String(v)})`;
}

const mismatch = (what, field, v, expected) => new DyError('SCHEMA_MISMATCH',
    `${what}: "${field}" is ${said(v)}, not ${expected}; the answer's shape is not the one this command was built on`, { hint: HINT });

/**
 * A whole number as the platform sends it: a JSON number or a string of digits, never negative; digits beyond 2^53 stay a
 * string. Anything else is null. `minusOne`: the platform's own -1 (the last level's upperCost) is a value too.
 */
export function whole(v, { minusOne = false } = {}) {
    if (minusOne && (v === -1 || v === '-1')) return -1;
    if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? v : null;
    if (typeof v === 'string' && /^\d+$/.test(v)) {
        const n = Number(v);
        return Number.isSafeInteger(n) ? n : v;
    }
    return null;
}

/** A figure of the answer: a whole number, or SCHEMA_MISMATCH naming where and what it was. */
function figure(obj, field, what, { minusOne = false } = {}) {
    const n = whole(obj[field], { minusOne });
    if (n === null) throw mismatch(what, field, obj[field], minusOne ? 'a whole number (or the platform\'s -1)' : 'a whole number');
    return n;
}

function flag(obj, field, what) {
    const v = obj[field];
    if (typeof v !== 'boolean') throw mismatch(what, field, v, 'true/false');
    return v;
}

function levelRow(l, at) {
    return {
        level: figure(l, 'level', at), lowerCost: figure(l, 'lowerCost', at), upperCost: figure(l, 'upperCost', at, { minusOne: true }),
        quotaCount: figure(l, 'quotaCount', at), bufferQuotaCount: figure(l, 'bufferQuotaCount', at),
    };
}

/**
 * One quota block (feedQuotaData or searchQuotaData), checked against the contract above. `inefficient` is 'required'
 * (the feed block) or 'optional' (the search block: the captured one had none).
 */
export function quotaBlock(block, what, { inefficient = 'required' } = {}) {
    const levels = rowsField(block, 'quotaLevelList', what, { id: 'level' });
    const row = {
        advLevel: figure(block, 'advLevel', what),
        mostCost: figure(block, 'mostCost', what),
        deliveryAdCount: figure(block, 'deliveryAdCount', what),
        normalDeliveryCount: figure(block, 'normalDeliveryCount', what),
        adLabDeliveryCount: figure(block, 'adLabDeliveryCount', what),
        maxQuotaCount: figure(block, 'maxQuotaCount', what),
        isNewAdv: flag(block, 'isNewAdv', what),
        levels: levels.map((l, i) => levelRow(l, `${what} quotaLevelList[${i}]`)),
    };
    const missing = block.inefficientAdData === undefined || block.inefficientAdData === null;
    if (missing && inefficient === 'optional') return { ...row, inefficientAdData: null };
    const ineff = objectField(block, 'inefficientAdData', what);
    const at = `${what} inefficientAdData`;
    return {
        ...row,
        inefficientAdData: {
            inefficientAdCount: figure(ineff, 'inefficientAdCount', at),
            inefficientAdTodayCost: figure(ineff, 'inefficientAdTodayCost', at),
            advTodayCost: figure(ineff, 'advTodayCost', at),
        },
    };
}

/** The diagnosis answer checked against the contract above: { feed, search } as projected. */
export function diagnosisPage(json, what) {
    const data = objectField(json, 'data', what);
    return {
        feed: quotaBlock(objectField(data, 'feedQuotaData', what), `${what} feedQuotaData`, { inefficient: 'required' }),
        search: quotaBlock(objectField(data, 'searchQuotaData', what), `${what} searchQuotaData`, { inefficient: 'optional' }),
    };
}

/** The quota check answer: totalQuota and usedQuota are the whole answer, so a missing or malformed one is SCHEMA_MISMATCH. */
export function checkPage(json, what) {
    const data = objectField(json, 'data', what);
    return { totalQuota: figure(data, 'totalQuota', what), usedQuota: figure(data, 'usedQuota', what) };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // --aavid is also checked in qianchuanContext, but only once the transport exists: a bad one is refused here, before a
    // session file or Chrome is touched.
    if (opts.aavid !== undefined && !/^\d+$/.test(opts.aavid)) throw usageError('--aavid must be digits');
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what1 = '配额诊断 adv_quota_data';
        const diagnosisJson = await readJson(t, site, buildRequest({ site, path: DIAGNOSIS_PATH, query: accountQuery(account) }), { what: what1 });
        const diagnosis = diagnosisPage(diagnosisJson, what1);
        const what2 = '配额使用 check-adv-quota-data';
        const checkJson = await readJson(t, site, buildRequest({
            site, path: CHECK_PATH, query: { CampaignType: String(CAMPAIGN_TYPE), ...accountQuery(account) },
        }), { what: what2 });
        const usage = checkPage(checkJson, what2);
        if (opts.raw) return { result: { site: site.id, command: 'quota', answers: { diagnosis: diagnosisJson, check: checkJson } } };
        return {
            result: {
                site: site.id, command: 'quota',
                usage: { campaignType: CAMPAIGN_TYPE, campaignTypeName: CAMPAIGN_TYPES[CAMPAIGN_TYPE], ...usage },
                feed: diagnosis.feed,
                search: diagnosis.search,
            },
        };
    } finally {
        t.close();
    }
}

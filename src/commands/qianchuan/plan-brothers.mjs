// `qianchuan plan-brothers`: the BROTHER plan of 全域推广 plans — the platform's pairing of a plan with its sibling (a 控成本 plan and the 放量 plan
// made from it, or the other way round), as the plan pages ask it (QC-02; it is what QC-11's `plan-edit-aigc` cannot send for a 放量 plan: the
// page's AIGC card sends the BROTHER's id for such a plan, see plan-edit-aigc.mjs). Read only.
//
// THE REQUEST (grade A: seen on the wire — four captures of the 全域推广 / 标准推广 plan pages, 2026-09-28, one request each, all answered):
//   GET /ad/api/pmc/v1/uni-promotion/ad/batch_get_brother_ad?ids=<plan id>&aavid&gfversion
// The query keys and their order are the captured ones (`ids`, then the account). The page's own wrapper (uni-pmc index~162.7d74bb51.js @77356 `I`,
// exported as `dY` of module 952289 and `dYA` of module 819440) sends whatever object it is given; the plan table's store asks ONE plan at a
// time (index~160.46a67148.js @57210: `dYA({ ids: <the plan id> })` for an available 放量 plan of the 全店托管 tab). The endpoint's name says it takes
// several ids, but how several are written (a comma list? repeated keys?) was never seen: this command asks one plan per request, at most ten plans
// a run, one after the other.
//
// THE ANSWER. Seen (grade A): { status_code, message, data: { brotherAdIdMap: {} } } — an EMPTY map in all four captures (the plans asked about had no
// brother, or the platform did not say). What an entry holds: the ONE field page code reads from THIS answer is the entry's `adId` (grade B) — the plan
// table's 全店托管 store sets the entry as the available plan's `roi2BrotherAdInfo` (index~160 @57210-57563: `brotherAdIdMap[<id>]`, then
// `roi2BrotherAdInfo.adId` for the next request) and the 全店托管 banners read that config's `roi2BrotherAdInfo.adId`, with `availableAdId` as the fallback
// (index~33 @37657 `uniPromShopConfig.roi2BrotherAdInfo.adId`, and the same read @47331 and @53123).
// No page code reads anything else of this answer. adName / smartBidType / adlabScene are NOT this answer's evidence: the creation app's product-change check
// (uni-creation index~105.85ebdcd0.js @47830) reads those four from a DIFFERENT endpoint (POST /ad/api/creation/agw/batch-get-brother-ad { AdIDs: [id] },
// module 70758 `dY`), and the plan rows' and details' own `roi2BrotherAdInfo` objects carry adlabScene / smartBidType (index~34 / 36 / 37 / 156) — so an entry
// here may well carry them too, but that is an inference, not a reading: this command names such keys (otherFields, never interpreted) and --raw keeps them;
// qianchuan campaign-detail --id <the brother's adId> reads the brother plan's own fields. The page reads "no entry for the asked id" as "no brother".
// Checked: data is an object, brotherAdIdMap is an object (present: it was present, empty, in every capture); an entry for the asked id, when there is one, is
// an object whose adId is an id (digits, or a whole number the platform sent as one). Anything else is SCHEMA_MISMATCH (never "no brother"). Entries for ids
// that were not asked are not read: their count is reported (unaskedEntries). The page's wrapper swallows a refusal (it returns {}); here a refusal is the
// platform's own error, never "no brother".
//
// Not seen: a non-empty map (so even the entry's adId is the page's reading only), several ids in one request, a refusal. The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountGet, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { isObject, kindOf } from './account-common.mjs';
import { ID_HINT } from './plan-common.mjs';

export const PATH = '/ad/api/pmc/v1/uni-promotion/ad/batch_get_brother_ad';
export const MAX_PLANS = 10;
/** The keys of an entry this command reads: the one page code reads from this answer. Every other key is named, never interpreted. */
export const ENTRY_FIELDS = Object.freeze(['adId']);

export const options = {
    id: { type: 'string' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-brothers — the brother plan (控成本 ↔ 放量 sibling) of 全域推广 plans, as the plan pages ask it (read only)

  --id <id>[,<id>…]    the plans (digits; at most ${MAX_PLANS}) — the "id" of rows of qianchuan uni-campaigns; one request per plan
  --raw                add each answer's map exactly as the platform sent it
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The request of the plan pages: GET ${PATH}?ids=<plan id> (seen on the wire, grade A; one plan per request, as the plan table's store asks
it — how several ids would be written in one request was never seen). Each plan gets brother: null (the answer has no entry for it, which the
page reads as "no brother") or { adId, sameAsAsked, otherFields }. Only EMPTY maps have been seen on the wire. adId is the one field page code
reads from this answer (grade B: the plan table's 全店托管 store); any other key of an entry (adName, smartBidType, adlabScene are likely, as a
sibling endpoint of the creation app answers them) is only named in otherFields — --raw keeps it, qianchuan campaign-detail --id <adId> reads the
brother plan itself. An answer of another shape is SCHEMA_MISMATCH, never "no brother". The page's AIGC card sends the brother's id for a 放量 plan
(see qianchuan plan-edit-aigc). The HTTP form has not been sampled.
`;

const idText = (v) => (typeof v === 'string' && /^[1-9]\d{0,31}$/.test(v) ? v : Number.isSafeInteger(v) && v > 0 ? String(v) : null);

/** The brother of `id` in one answer, checked against the contract above: { brother: null | {…}, unaskedEntries }. */
export function brotherOf(json, id, what) {
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    const map = data.brotherAdIdMap;
    if (!isObject(map)) throw mismatch(what, `"brotherAdIdMap" is ${kindOf(map)}, not an object`);
    const unaskedEntries = Object.keys(map).filter((k) => k !== id).length;
    if (!Object.hasOwn(map, id)) return { brother: null, unaskedEntries };
    const entry = map[id];
    if (!isObject(entry)) throw mismatch(what, `the entry of plan ${id} in "brotherAdIdMap" is ${kindOf(entry)}, not an object`);
    const adId = idText(entry.adId);
    if (adId === null) throw mismatch(what, `the entry of plan ${id} names no plan ("adId" is ${kindOf(entry.adId)}${typeof entry.adId === 'string' ? ', not digits' : ''})`);
    return {
        // the entry's other keys are named, never interpreted: no page code reads them from this answer (the creation app's reader is of another endpoint)
        brother: { adId, sameAsAsked: adId === id, otherFields: Object.keys(entry).filter((k) => !ENTRY_FIELDS.includes(k)) },
        unaskedEntries,
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the plan(s) whose brother plan to read', ID_HINT);
    const ids = parseIdList(opts.id, { name: 'id', max: MAX_PLANS });
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const rows = [];
        const raws = [];
        let unasked = 0;
        // one plan per request, one request at a time: the page asks one plan, and a burst is what walls are for
        for (const id of ids) {
            const what = `计划 ${id} 的兄弟计划 batch_get_brother_ad`;
            const json = await readJson(t, site, accountGet(site, account, PATH, { ids: id }), { what });
            const found = brotherOf(json, id, what);
            unasked += found.unaskedEntries;
            rows.push({ id, brother: found.brother });
            if (opts.raw) raws.push({ id, brotherAdIdMap: json.data.brotherAdIdMap });
        }
        return {
            result: {
                site: site.id, command: 'plan-brothers', returned: rows.length, withBrother: rows.filter((r) => r.brother !== null).length, rows,
                ...(unasked > 0 ? { unaskedEntries: unasked } : {}),
                ...(rows.some((r) => r.brother !== null) ? { entryShape: 'unverified (only empty maps have been seen on the wire)' } : {}),
                evidence: {
                    request: 'A (captured on four plan pages, 2026-09-28)',
                    answer: 'A for the empty map; B for an entry\'s adId (the plan table\'s 全店托管 store, the one reader of this answer); any other key of an entry is named, not read',
                },
                ...(opts.raw ? { raw: raws } : {}),
            },
        };
    } finally {
        t.close();
    }
}

// `qianchuan guide-products`: the products the 千川 guide recommends for 自动抖音号 (auto-pulled 抖音号), each with the
// platform's suggested ROI goal. Suggestions are the platform's; nothing here applies one.
//
// Same request the 全域推广 page (/uni-prom, captured 2026-09-28 during a 45-second session with clicks) sends: GET
// /ad/api/creation/agw/GetAutoAwemeGuideRecommendProducts with aavid / gfversion only — no paging or filter parameter.
// It is a read by its verb, its method, its lack of a body and the way the page fires it among ordinary data reads; no
// side effect (such as an impression log) can be excluded from the capture alone. The page also adds its signature
// parameters (verifyFp, fp, a_bogus) and sends its app headers (X-CSRFToken, qc-sid); none of them is sent here, and whether
// the platform answers without them is unverified.
//
// Answer contract (seen live 2026-09-28): { data: { Products: [row…] }, message, status_code }, the keys PascalCase (this
// is an agw gateway). No total and no pagination came back, and the answer looked like a full list (10 rows), so a cap is
// possible but unknown. Each row: ProductID (a string of 19 digits), ProductName, ProductImage { Uri, UrlList }, Budget and
// AutoAwemeCount (strings of digits), InAllianceWhiteList, InStarWhiteList, and SuggestedRoiGoal { EcpRoi2Goal,
// BaseEcpRoi2Goal, Roi2LowerBound, Roi2UpperBound, Roi2High, AllianceUserType, DynamicSuggestRoiFinalType,
// OverallMarketingUserType, Tags[], SuggestedRoiGoalCoefficient, FallBackLevel, OrderPayRate, CategoryNameForCompetition,
// CompetitionValue, IsShow… flags, ItemInfos, WhiteListMap, RoiEstimation { EcpRoi2Goal }, OverallROIHistoryData, AgentContext
// (about 14 numbers) }. Inside the capture EcpRoi2Goal lay within [Roi2LowerBound, Roi2UpperBound], and equalled
// BaseEcpRoi2Goal, AgentContext.FinalSuggestGoal and the number in RoiEstimation.EcpRoi2Goal. The ProductID is a JSON
// string; were it ever a JSON number past 2^53 its precision would already be lost at parse time.
//
// What is checked, for every row (and with --raw too: --raw only changes what is returned): a field the capture showed in
// all 10 rows must be there with the seen type, else SCHEMA_MISMATCH naming the row and the field — a renamed or retyped
// field is never read as null. Required: ProductID (a string of digits, never a JSON number; no two rows share one — a
// repeat is reported as duplicateIds and the read is not complete); ProductName and FallBackLevel (text; "" reads as null);
// Budget and AutoAwemeCount (a string of digits or a whole number; digits past 2^53 stay a string); InAllianceWhiteList and
// InStarWhiteList (true/false); SuggestedRoiGoal (an object) with EcpRoi2Goal, BaseEcpRoi2Goal, Roi2LowerBound,
// Roi2UpperBound, Roi2High, SuggestedRoiGoalCoefficient (numbers — a number sent as text is refused, not guessed at),
// DynamicSuggestRoiFinalType, AllianceUserType, OverallMarketingUserType (integers) and Tags (a list of integers). Optional
// (null when absent, the seen type when present): CategoryNameForCompetition, which 7 of the 10 rows had. Not checked, because
// the projection does not read them: the image, AgentContext, CompetitionValue (also in 7 of 10), OrderPayRate, the IsShow…
// flags, ItemInfos, WhiteListMap, RoiEstimation, OverallROIHistoryData.
//
// Units and enumerations are UNVERIFIED. Budget is a multiple of 100000 in every row, which fits the 1/100000 yuan of plan
// budgets, but what it is a budget of (a suggested daily budget?) and its unit were not shown anywhere, so it is not
// converted. The ROI figures are the platform's own numbers. The front end's shared typings define AllianceUserType (1 NewUser,
// 2 OldUser), OverallMarketingUserType (1 SwingUser, 2 LoyalUser), DynamicSuggestRoiFinalType (1 Base … 9 SevenDayBase) and
// SuggestRoiGoalTag (1 QcpxCategory) under the same names, but no captured code reads these fields, so they are shown as codes
// with no names. AgentContext (the platform's 30-day inputs) and the display flags are left to --raw.
//
// Not seen: an empty answer, an account without recommendations, a row without SuggestedRoiGoal. The HTTP form has not been sampled.

import { positiveInt } from '../../args.mjs';
import { readJson, rowsField, objectField } from '../../read.mjs';
import { DyError, usageError } from '../../errors.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, qianchuanContext } from './common.mjs';

export const options = {
    limit: { type: 'string' }, raw: { type: 'boolean' }, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan guide-products — products the 千川 guide recommends for 自动抖音号, with the platform's suggested ROI goal (read only)

  --limit <n>          keep only the first n products
  --raw                keep every field the platform returned instead of the projected columns
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, as the 全域推广 page sends it: it takes no paging parameter and reports no total, so total and complete are
null (the platform did not say whether its list is capped). Rows: productId, name, budget (the platform's
number, multiples of 100000 seen; what it is a budget of and its unit are unverified, so not converted), autoAwemeCount, the
two white-list flags, and suggestedRoiGoal (the platform's suggested ROI2 goal, its lower / upper bounds and codes). The
suggestions are the platform's and nothing applies them. The codes are shown without names. Not part of the projection:
the image, the platform's 30-day inputs (AgentContext) and the display flags — --raw has them.
Every row is checked in full (also with --raw, which only changes what is returned): a field the capture showed in every
row that is missing or of another type is a SCHEMA_MISMATCH naming it, never a null; only categoryName may be absent. A
ProductID that appears twice is listed in duplicateIds and the result is not complete.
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

const absent = (v) => v === undefined || v === null;

function flag(obj, field, what) {
    const v = obj[field];
    if (typeof v !== 'boolean') throw mismatch(what, field, v, 'true/false');
    return v;
}

function code(obj, field, what) {
    const v = obj[field];
    if (!Number.isSafeInteger(v)) throw mismatch(what, field, v, 'an integer');
    return v;
}

/** Text; a "" reads as null. With { optional: true } a missing or null field is null too. */
function text(obj, field, what, { optional = false } = {}) {
    const v = obj[field];
    if (optional && absent(v)) return null;
    if (typeof v !== 'string') throw mismatch(what, field, v, 'text');
    return v === '' ? null : v;
}

/** An id the platform sends as a string of digits (a JSON number could already have lost digits). */
function id(obj, field, what) {
    const v = obj[field];
    if (typeof v !== 'string' || !/^\d+$/.test(v)) throw mismatch(what, field, v, 'a string of digits');
    return v;
}

/** A count as the platform sends it: a string of digits or a whole number, never negative; digits past 2^53 stay a string. */
function count(obj, field, what) {
    const v = obj[field];
    if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return v;
    if (typeof v === 'string' && /^\d+$/.test(v)) return Number.isSafeInteger(Number(v)) ? Number(v) : v;
    throw mismatch(what, field, v, 'a whole number');
}

/** A JSON number. A number sent as text is not guessed at. */
function float(obj, field, what) {
    const v = obj[field];
    if (typeof v !== 'number' || !Number.isFinite(v)) throw mismatch(what, field, v, 'a number');
    return v;
}

/** A list of integers (an empty list is a list). */
function codeList(obj, field, what) {
    const v = obj[field];
    if (!Array.isArray(v)) throw mismatch(what, field, v, 'a list');
    v.forEach((c, i) => {
        if (!Number.isSafeInteger(c)) throw mismatch(what, `${field}[${i}]`, c, 'an integer');
    });
    return v;
}

/** One product row, as projected, checked against the contract above. `at` labels the row in a SCHEMA_MISMATCH message. */
export function guideProduct(p, at = 'row') {
    const g = objectField(p, 'SuggestedRoiGoal', at);
    const gAt = `${at} SuggestedRoiGoal`;
    return {
        productId: id(p, 'ProductID', at),
        name: text(p, 'ProductName', at),
        budget: count(p, 'Budget', at),
        autoAwemeCount: count(p, 'AutoAwemeCount', at),
        inAllianceWhiteList: flag(p, 'InAllianceWhiteList', at),
        inStarWhiteList: flag(p, 'InStarWhiteList', at),
        suggestedRoiGoal: {
            ecpRoi2Goal: float(g, 'EcpRoi2Goal', gAt),
            baseEcpRoi2Goal: float(g, 'BaseEcpRoi2Goal', gAt),
            roi2LowerBound: float(g, 'Roi2LowerBound', gAt),
            roi2UpperBound: float(g, 'Roi2UpperBound', gAt),
            roi2High: float(g, 'Roi2High', gAt),
            coefficient: float(g, 'SuggestedRoiGoalCoefficient', gAt),
            dynamicSuggestRoiFinalType: code(g, 'DynamicSuggestRoiFinalType', gAt),
            allianceUserType: code(g, 'AllianceUserType', gAt),
            overallMarketingUserType: code(g, 'OverallMarketingUserType', gAt),
            tags: codeList(g, 'Tags', gAt),
            fallBackLevel: text(g, 'FallBackLevel', gAt),
            categoryName: text(g, 'CategoryNameForCompetition', gAt, { optional: true }),
        },
    };
}

/**
 * The answer's product list, checked against the contract above: the list, and every row in full. Answers { products }
 * as the platform sent them and { rows } as projected.
 */
export function guidePage(json, what) {
    const products = rowsField(objectField(json, 'data', what), 'Products', what, { id: 'ProductID' });
    return { products, rows: products.map((p, i) => guideProduct(p, `${what} row ${i}`)) };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    // --aavid is also checked in qianchuanContext, but only once the transport exists: a bad one is refused here, before a
    // session file or Chrome is touched.
    if (opts.aavid !== undefined && !/^\d+$/.test(opts.aavid)) throw usageError('--aavid must be digits');
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = '推荐商品 GetAutoAwemeGuideRecommendProducts';
        const { products, rows: projected } = guidePage(await readJson(t, site, buildRequest({
            site, path: '/ad/api/creation/agw/GetAutoAwemeGuideRecommendProducts', query: accountQuery(account),
        }), { what }), what);
        // An id twice in one answer is reported the way readList reports it for a paged listing: the repeat, and not complete.
        const seen = new Set();
        const duplicates = [];
        for (const p of products) {
            if (seen.has(p.ProductID)) duplicates.push(p.ProductID);
            seen.add(p.ProductID);
        }
        const chosen = opts.raw ? products : projected;
        const rows = limit ? chosen.slice(0, limit) : chosen;
        return {
            result: {
                site: site.id, command: 'guide-products',
                total: null, returned: rows.length, complete: rows.length < products.length || duplicates.length > 0 ? false : null, pages: 1,
                ...(duplicates.length ? { duplicateIds: duplicates } : {}),
                rows,
            },
        };
    } finally {
        t.close();
    }
}

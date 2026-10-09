// `qianchuan diagnosis`: the account-level diagnosis the 千川 pages show (QC-05) — inspection items, low-quality / invalid
// plan counts and the live-ads clean-up reminder. A plan's own status and diagnosis tag are in `campaign-detail` and
// `uni-campaigns`.
//
// Same requests the pages send (captured 2026-09-28), all GET with the account's aavid and gfversion (the page's a_bogus and
// app headers are not sent):
//   account       GET /ad/api/data/v1/diagnosis/account                  the home page (1 request)
//   optimization  GET /ad/api/data/v1/diagnosis/get-optimization-info?lowQualityType=0&campaignType=1
//                                                                        the 标准推广 page (1 request); the two extra query
//                                                                        keys are the page's, and only that pair was seen
//   live-clean    GET /ad/api/pmc/v1/diagnosis/getAdvLiveAdsClean        the home and 全域推广 pages (3 requests)
//
// Answer contract (seen 2026-09-28):
//   account:      { data: { inspectItems: [{ code, infra, inspectType, title, detail, explain, inspectTags: [],
//                 inspectAction: { openType, actionType, actionValue, btnText }, var: { firstDimension, secondDimension },
//                 inspectExplain: {} }] }, … } — three items on the captured account, all guidance prompts (codes
//                 open_aigc_guide, good_direct_pay_guide, unipromshop_top_potential_products_guide; inspectType 3), not faults.
//                 Whether this endpoint ever lists faults, and what other inspectType codes mean, is unknown. An empty
//                 inspectItems (never seen) is the platform saying it has no item to show; it is reported as returned 0
//                 with emptyFormSeen: false — what the platform said, not a verified "nothing to inspect" or "no problem".
//   optimization: { data: { getOptiLowQualityResp: { lowQualityAdCount: "<digits>", metrics: {} },
//                 getOptiInValidResp: { invalidAdCount: "<digits>" } }, … }
//   live-clean:   { data: { needClear: <bool>, createDays: <int>, noCostDays: <int> }, … }
// Checked as the contract above says: the lists and objects must be there with those types, the two counts must be digit
// strings, needClear must be a boolean; anything else is SCHEMA_MISMATCH. A missing optional scalar is null, and so is a
// missing (or null) inspectAction / var of an item; one that is present but not an object is SCHEMA_MISMATCH.
//
// Semantics: UNVERIFIED beyond the words of the fields. The counts are the platform's numbers (no non-zero count has been
// seen); createDays / noCostDays and needClear are passed through without an interpretation — the
// endpoint's name suggests a reminder to clean up live-room ads, which has not been checked against the page's text. The three
// items' text (title, detail) is the platform's own Chinese text and is passed through unchanged.
//
// Not offered: POST /ad/api/pmc/v1/standard/get_summary_info (2 requests in the capture). It answers the plan table's totals row
// (totalNum and a metrics map: cost, impressions, orders …) for a list body, not a diagnosis; it belongs to the plan list
// commands. Also not offered: /diagnosisConclusion/get_list_diagnosis_ads (a plan list, seen empty) and
// /marketing/data/api/v1/diagnosis/adv_quota_data (a HEAD and a GET whose answer was not JSON).

import { objectField, readJson, rowsField } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    ACCOUNT_HELP, ACCOUNT_OPTIONS, ONLY_OPTIONS, accountGet, boolField, checkAccountOption, countField, intField, mismatch,
    onlyHelp, onlySections, optionalObjectField, qianchuanContext,
} from './common.mjs';

const SECTIONS = ['account', 'optimization', 'live-clean'];
const PATHS = Object.freeze({
    account: '/ad/api/data/v1/diagnosis/account',
    optimization: '/ad/api/data/v1/diagnosis/get-optimization-info',
    'live-clean': '/ad/api/pmc/v1/diagnosis/getAdvLiveAdsClean',
});
// The page's own query for the optimization request (the only pair seen).
const OPTIMIZATION_QUERY = Object.freeze({ lowQualityType: '0', campaignType: '1' });
const KEYS = { account: 'account', optimization: 'optimization', 'live-clean': 'liveClean' };
const WHAT = { account: '账户诊断 diagnosis/account', optimization: '计划优化 get-optimization-info', 'live-clean': '直播广告清理 getAdvLiveAdsClean' };

export const options = {
    ...ACCOUNT_OPTIONS, ...ONLY_OPTIONS, raw: { type: 'boolean' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan diagnosis — the account-level diagnosis the 千川 pages show (read only)

${onlyHelp(SECTIONS)}${ACCOUNT_HELP}  --raw                keep the platform's whole answer of each section instead of the projection
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

account: the inspection items (code, title and detail text as the platform words them, the action it offers, inspectType as a
code). The three seen on the captured account were guidance prompts, not faults; an empty list (never seen) means the platform
listed no item, and comes back as returned 0 with emptyFormSeen false — not verified to mean "no problem". optimization: the
platform's low-quality and invalid plan counts (the 标准推广 page's request: lowQualityType 0, campaignType 1). live-clean:
needClear, createDays, noCostDays as sent, without an interpretation. A plan's own status and diagnosis tag: "qianchuan
campaign-detail --id <adId>". The plan table's totals row (get_summary_info) is not a diagnosis and is not here.
`;

/** The inspection items of a diagnosis/account answer, checked against the contract above. */
export function inspectItems(json, what) {
    const data = objectField(json, 'data', what);
    const items = rowsField(data, 'inspectItems', what, { id: 'code' });
    return items.map((item, i) => {
        const at = `${what} inspectItems[${i}]`;
        if (typeof item.code !== 'string') throw mismatch(at, '"code" is not a string');
        // Missing or null is null (the seen items had both, or a null action); a string or a list is not the seen shape.
        const action = optionalObjectField(item, 'inspectAction', at);
        const dims = optionalObjectField(item, 'var', at);
        return {
            code: item.code,
            infra: item.infra ?? null,
            inspectType: intField(item, 'inspectType', at),
            title: item.title ?? null,
            detail: item.detail ?? null,
            explain: item.explain ?? null,
            tags: item.inspectTags === undefined || item.inspectTags === null ? null : rowsField(item, 'inspectTags', at),
            action: action
                ? { openType: action.openType ?? null, actionType: action.actionType ?? null, actionValue: action.actionValue ?? null, btnText: action.btnText ?? null }
                : null,
            dimensions: dims ? { first: dims.firstDimension ?? null, second: dims.secondDimension ?? null } : null,
        };
    });
}

/** The counts of a get-optimization-info answer, checked against the contract above. */
export function optimizationOf(json, what) {
    const data = objectField(json, 'data', what);
    const low = objectField(data, 'getOptiLowQualityResp', what);
    const invalid = objectField(data, 'getOptiInValidResp', what);
    const metrics = low.metrics;
    if (metrics !== undefined && metrics !== null && (typeof metrics !== 'object' || Array.isArray(metrics))) {
        throw mismatch(what, '"getOptiLowQualityResp.metrics" is not an object');
    }
    return {
        lowQualityAdCount: countField(low, 'lowQualityAdCount', what, { required: true }),
        lowQualityMetrics: metrics ?? null,
        invalidAdCount: countField(invalid, 'invalidAdCount', what, { required: true }),
        request: { ...OPTIMIZATION_QUERY },
    };
}

/** The reminder of a getAdvLiveAdsClean answer, checked against the contract above. */
export function liveCleanOf(json, what) {
    const data = objectField(json, 'data', what);
    return {
        needClear: boolField(data, 'needClear', what, { required: true }),
        createDays: intField(data, 'createDays', what),
        noCostDays: intField(data, 'noCostDays', what),
    };
}

const PARSERS = {
    // An empty list never came from the captured account (it had 3 guidance items): it is passed on as what the platform
    // said — no item — with emptyFormSeen false, so it is not read as a verified "nothing to inspect" or "no problem".
    account: (json, what) => {
        const items = inspectItems(json, what);
        return { returned: items.length, items, ...(items.length === 0 ? { emptyFormSeen: false } : {}) };
    },
    optimization: optimizationOf,
    'live-clean': liveCleanOf,
};

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const sections = onlySections(opts, SECTIONS);
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const result = { site: site.id, command: 'diagnosis', sections };
        const raw = {};
        for (const section of sections) {
            const extra = section === 'optimization' ? OPTIMIZATION_QUERY : {};
            const json = await readJson(t, site, accountGet(site, account, PATHS[section], extra), { what: WHAT[section] });
            const projected = PARSERS[section](json, WHAT[section]);
            if (opts.raw) raw[KEYS[section]] = json;
            else result[KEYS[section]] = projected;
        }
        if (opts.raw) result.raw = raw;
        return { result };
    } finally {
        t.close();
    }
}

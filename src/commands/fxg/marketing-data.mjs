// `fxg marketing-data`: the 营销 pages' effect statistics (营销数据) for one source page.
//
// Same request three 营销 pages send (captured 2026-09-28): GET /marketing/marketing_data/v1/query_promotion_data?source_type=<n>
// &date_type=2&_bid=ecom_market_shop&from_platform=pc&appid=1 — the 营销中心 home page (/ffa/marketing/home) sent source_type 1, the
// 满减 page (/ffa/marketing/tools/moneyoff) 5 and the 优惠券 page (/ffa/marketing/coupon/home) 7, each once. (The page SDK adds
// a_bogus / verifyFp / fp and the page code adds `_` and `s`; they are not sent.) So --source names the page whose request is
// copied: home = 1, moneyoff = 5, coupon = 7; no other source_type was seen and none is offered. date_type 2 is the only value
// the pages sent; the answer carries no period label, so what window it is stays unverified.
//
// Answer contract (seen 2026-09-28): { code: 0, msg, data: { stats_data: { <metric>: { val, field_name, ratio_trend,
// compare_data, rate_data, data_val_list, industry_data } }, promotion_base_info: null, prod_list: null } } — top-level keys are
// exactly code, msg and data in all three answers (no `st`, unlike the other marketing endpoints; nothing here reads it). 22 metrics for
// source 7 (coupon_* and smart_coupon_* metrics besides the market_* ones), 14 for sources 1 and 5 (the same 14 names). Each
// metric: val, compare_data, rate_data are { val, ratio, val_type }; industry_data is { level (1–3), industry_name,
// data: { val, ratio, val_type } }; data_val_list was [] in all 50 metrics.
//
// Units (checked inside the three answers; counts only): of the 50 metric entries, val.val_type is 1 on the 23 count metrics
// (…_cnt, …_user_cnt, …_order_cnt, …_sku_num_cnt), 2 on the 14 amount metrics (…_amount, …_amt, …_per_user) and 3 on the 13
// rate metrics (…_rate) — the pattern held in every entry; 0 appeared on compare_data / rate_data with val 0 and an empty text (no
// value). For val_type 3, val is the percentage times 100 and ratio is its display text "xx.xx%": 13 of 13 rate metrics have
// val == round(percentage × 100), and compare_data.val == round(percentage × 100) in all 29 comparison texts that have one. The
// comparison text is always a magnitude (never with a minus sign); ratio_trend is the direction: -1, 0 (with an empty text:
// no comparison; 14 of 14 metrics in one answer) and 1 were seen — that -1 means down is NOT verified. Amounts are integers with a
// unit this answer does not show (分 or 元 is unverified; market_pay_amount_per_user × market_order_user_cnt equals
// market_pay_amount, which fixes only that they agree). rate_data has no verified meaning, and industry_data is presumably an
// industry reference figure (unverified).
//
// Not seen: any data_val_list content, a non-null promotion_base_info / prod_list (passed through as sent), source types other
// than 1, 5, 7, date types other than 2.

import { readJson, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { FROM_PLATFORM, MARKET_APPID, MARKET_BID, linkOrNull, listOrNull, mismatch } from './marketing-common.mjs';

const DATE_TYPE = 2;
export const SOURCES = Object.freeze({ home: 1, moneyoff: 5, coupon: 7 });
const VALUE_TYPES = Object.freeze({ 0: 'none', 1: 'count', 2: 'amount', 3: 'rate' });

export const options = { source: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg marketing-data — the 营销 pages' effect statistics for one source page (read only)

  --source <s>         home (营销中心首页, default) | moneyoff (满减页) | coupon (优惠券页); or the source_type they send: 1 | 5 | 7
  --raw                keep the platform's whole answer instead of the projected metrics
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, no paging. --source is the page whose request is copied (source_type 1, 5 or 7 — the only values seen); date_type 2
is fixed (the pages' own; the answer names no period). Each metric: label (the platform's field_name), valueType, value with its
display text, change (compare_data: text is the size of the change without a sign, trend is the platform's ratio_trend: -1 / 0 / 1),
rate (rate_data), industry (industry_data), series (data_val_list).
Units: valueType 1 count | 2 amount | 3 rate | 0 none (from the metric names in the captured answers); amounts are the platform's
integers; for rates value is the percentage × 100 and percent is value / 100; an empty text ("") is null.
Empty: a metric of 0 is the platform's own 0; an answer with no metric, or a metric without a val object, is SCHEMA_MISMATCH.
Not verified: the unit of amounts (分 or 元); which direction ratio_trend -1 means; the period date_type 2 covers; what rate_data and
industry_data are; source types other than 1, 5, 7; the HTTP form.
`;

function part(p) {
    if (!p || typeof p !== 'object') return null;
    const valueType = p.val_type ?? null;
    return {
        value: p.val ?? null, text: linkOrNull(p.ratio), valueType,
        percent: valueType === 3 && typeof p.val === 'number' ? p.val / 100 : null,
    };
}

/** One statistic as the projected columns; unknown or missing values are null. */
export function metricRow(name, m) {
    const value = part(m.val);
    const ind = m.industry_data && typeof m.industry_data === 'object' ? m.industry_data : null;
    return {
        metric: name,
        label: m.field_name ?? null,
        valueTypeName: VALUE_TYPES[value.valueType] ?? null,
        ...value,
        change: m.compare_data && typeof m.compare_data === 'object' ? { ...part(m.compare_data), trend: m.ratio_trend ?? null } : null,
        rate: part(m.rate_data),
        industry: ind ? { level: ind.level ?? null, name: ind.industry_name ?? null, ...(part(ind.data) ?? {}) } : null,
        series: listOrNull(m.data_val_list),
    };
}

/** The metrics of one answer, checked against the contract above; an answer without a single metric is SCHEMA_MISMATCH. */
export function metricsOf(json, what = '营销数据') {
    const data = objectField(json, 'data', what);
    const stats = objectField(data, 'stats_data', what);
    const names = Object.keys(stats);
    if (names.length === 0) throw mismatch(what, '"stats_data" has no metric (every seen answer carried 14 or 22)');
    for (const name of names) {
        const m = stats[name];
        if (!m || typeof m !== 'object' || Array.isArray(m) || !m.val || typeof m.val !== 'object' || Array.isArray(m.val)) {
            throw mismatch(what, `metric "${name}" has no "val" object`);
        }
    }
    return { data, stats, names };
}

export function sourceOption(opts) {
    const v = opts.source ?? 'home';
    if (Object.hasOwn(SOURCES, v)) return { source: v, sourceType: SOURCES[v] };
    const byNumber = Object.entries(SOURCES).find(([, n]) => String(n) === v);
    if (byNumber) return { source: byNumber[0], sourceType: byNumber[1] };
    throw usageError(`--source must be home, moneyoff or coupon (or 1, 5, 7); got "${v}"`, 'Only the source_type values the pages were seen to send are offered.');
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { source, sourceType } = sourceOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const what = `营销数据 (${source})`;
        const request = buildRequest({
            site, path: '/marketing/marketing_data/v1/query_promotion_data',
            query: { source_type: sourceType, date_type: DATE_TYPE, _bid: MARKET_BID, from_platform: FROM_PLATFORM, appid: MARKET_APPID },
        });
        const json = await readJson(t, site, request, { what });
        const shaped = metricsOf(json, what);
        return {
            result: {
                site: site.id, command: 'marketing-data', request: { source, sourceType, dateType: DATE_TYPE },
                ...(opts.raw
                    ? { response: json }
                    : {
                        counts: { metrics: shaped.names.length },
                        metrics: shaped.names.map((n) => metricRow(n, shaped.stats[n])),
                        promotionBaseInfo: shaped.data.promotion_base_info ?? null, prodList: shaped.data.prod_list ?? null,
                    }),
            },
        };
    } finally {
        t.close();
    }
}

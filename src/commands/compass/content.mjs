// `compass content`: the 罗盘 home page's 内容明细 — 成交金额 (income_amt) split by content carrier, for today.
//
// Same request the home page (/shop, captured 2026-09-28) sends: GET /compass_api/shop/common/homepage/content_detail_v3
// with begin_date = end_date = "YYYY/MM/DD 00:00:00" (today), date_type 1 (实时), activity_id "", index_name income_amt and
// operate_type 0. Only income_amt has been seen in a page request, so it is the only indicator offered.
//
// Date rule: with date_type 1 the platform ignores the dates (established for core_index_v3, core-index.mjs); no other
// date_type has been seen for THIS endpoint, so no --date is offered: it reads today.
//
// Answer (seen 2026-09-28): data.module_data.homepage_core_index.compass_general_multi_index_card_value with basic_meta
// [{ index_name }] and data[0], which maps each content key (live, video, product_card, artc_video, other_content) to
// { index_value: { value, last_value, last_period_change, value_ratio, out_period_ratio?, benchmark, extra_value } }, each
// cell { unit, value }. A content with nothing to report answered { value: { unit: 6 } } (no value), not 0. Names of the keys:
// product_card 商品卡, video 短视频, artc_video 图文 and other_content 其他 are the home bundle's own index_display; live is
// 直播 (the carrier picker's LIVE). Cross-checks inside the capture: the five last_value figures added up to the home card's
// last_value (yesterday), the five value figures to the card's value, and the value_ratio figures to 1. Units as in
// common.mjs (3 = fen); share = value_ratio is a fraction (unit 4).
//
// Not seen: other indicators, other date types, an answer with a content key missing.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { PROJECTION_NOTE, cardMetrics, cardOf, contentName, moduleOf, pageWindow, todayOf, windowQuery, windowResult } from './common.mjs';

/** The indicators whose content breakdown request has been seen. */
export const CONTENT_INDEXES = Object.freeze(['income_amt']);
/** The content keys the answer carried (a key of this list that an answer lacks is reported in `missing`, not zeroed). */
export const CONTENT_KEYS_SEEN = Object.freeze(['product_card', 'live', 'video', 'artc_video', 'other_content']);

export const options = { index: { type: 'string' }, raw: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy compass content — 罗盘 home: today's 成交金额 split by content carrier (read only)

  --index <name>       income_amt (the only indicator whose breakdown request has been seen)
  --raw                keep the platform's whole answer
  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads today (date_type 1, 实时); the platform ignores the dates with that type, so no --date is offered, and no other
window has been seen for this endpoint. Each row: content (live 直播, video 短视频, product_card 商品卡, artc_video 图文,
other_content 其他) with value and its unit (fen = 分, the page shows 元 = value / 100), lastValue (the page's 昨日),
change = value − lastValue, changeRatio = 较上周期, share = the carrier's fraction of the total, and the peer figure
benchmark with its benchmarkType and benchmarkName. unit none = the platform sent no value (not 0). A content key the answer
does not carry is listed in missing. There is no empty result: an answer without its card, or an entry without its values, is an error ([SCHEMA_MISMATCH], exit 1);
an indicator with nothing to report shows unit none and value null.
${PROJECTION_NOTE}
Not verified: other indicators, other windows, HTTP.
`;

/** The content rows of one content_detail_v3 answer, checked against the contract above. Exported for tests. */
export function contentRows(json) {
    const what = '罗盘首页内容明细';
    const { values } = cardOf(moduleOf(json, 'homepage_core_index', what), what);
    const rows = cardMetrics(values, what).map(({ key, ...m }) => ({ content: key, contentName: contentName(key), ...m }));
    return { rows, missing: CONTENT_KEYS_SEEN.filter((k) => !Object.hasOwn(values, k)) };
}

export async function run(opts, ctx) {
    const site = SITES.compass;
    const index = opts.index ?? 'income_amt';
    if (!CONTENT_INDEXES.includes(index)) {
        throw usageError(`--index ${index} is not offered: only ${CONTENT_INDEXES.join(', ')} has been seen in a page request for this endpoint`);
    }
    const w = pageWindow('today', todayOf(ctx));
    const t = await makeTransport(site, opts, ctx);
    try {
        const request = buildRequest({
            site, path: '/compass_api/shop/common/homepage/content_detail_v3',
            query: { ...windowQuery(w), activity_id: '', index_name: index, operate_type: '0' },
        });
        const json = await readJson(t, site, request, { what: '罗盘首页内容明细' });
        const shaped = opts.raw ? null : contentRows(json);
        return {
            result: {
                site: site.id, command: 'content', window: windowResult(w), index,
                ...(opts.raw ? { response: json } : { ...(shaped.missing.length ? { missing: shaped.missing } : {}), rows: shaped.rows }),
            },
        };
    } finally {
        t.close();
    }
}

// `buyin institutions`: the 机构 (institution / 团长) views of the 百应 home page — the 机构广场 list and the 交易榜 — BY-06.
//
// Same requests the home page's institution widgets send, captured 2026-09-28 (page "buyin-home"), one view each:
// - plaza:      GET /api/institution/plaza?page&pageSize&order_field=5&order_by=2&super_captain=0&trade_top=0
// - trade-rank: GET /api/institution/trade_rank/list?rank_type=1   (no paging parameters: the widget asks for the board once)
// 百应 signs both in the page; the HTTP form is not verified. No code of these widgets was in the captured bundles (the bundles
// name a module-federation remote for institutions, which was not captured), so every meaning below rests on the answers
// themselves or is "not established".
//
// Answer contracts (seen live 2026-09-28, one answer each):
// - plaza:      { st: 0, code: 0, msg: "success", extra: { now, log_id }, data: [row…], total }; a row is { inst_id (a 19-digit
//               string), inst_name, inst_img, category_list: [name…], is_super_captain, captain_level, avg_approve_time (text),
//               ongoing_activity_count, product_count, order_product_count, avg_product_order_count, avg_cosratio, pay_amt_30d_low,
//               pay_amt_30d_high, trade_tags: [{ category_id, category_name, rank }] (missing in 1 of 20 rows), order_daren_count,
//               can_trusteeship, cannot_trusteeship_reason, can_contact, captain_ability_tags, captain_ability_data: {
//               new_product_ability, live_ability, video_ability } }. `total` was in the tens of thousands (a real count, not a cap).
// - trade-rank: { st: 0, code: 0, msg: "success", extra, data: { rank_date ("YYYY/MM/DD"), total_num, list: [row…] } }; a row is
//               { rank, rank_diff, institution_id (a 19-digit string), institution_name, institution_img, category_list,
//               pay_product_num, pay_daren_num, pay_sales_low, pay_sales_high, captain_level }. The answer held 20 rows while
//               total_num said 50, and the widget sends no paging parameter, so the board comes back as its first 20 only.
// A missing or non-list rows field, a row without its id (or whose id is not a text), a total that is not a count, or a page that
// holds more rows than its total is SCHEMA_MISMATCH; an empty list is accepted (not seen).
//
// What the answers showed, and how it was established:
// - inst_id and institution_id are stable ids (15 institutions were in both answers with the same id, name and categories), unlike
//   the creators' opaque uid tokens. They are strings: 19 digits is beyond 2^53 as a number, and they are kept as strings.
// - The plaza rows came in non-increasing pay_amt_30d_low order, so order_field 5 / order_by 2 is most likely "30-day pay amount,
//   descending" (row order of one answer; the only combination seen, the only one offered). super_captain and trade_top are
//   filters the widget sends as 0; what 1 would do was not seen.
// - pay_amt_30d_high was -1 in every plaza row (no upper bound, presumably), pay_sales_high was above pay_sales_low in every
//   trade-rank row. The unit of these amounts is not established (the widget code is not in the captures); they are passed on as sent.
// - captain_level was 2 or 5 in the plaza rows but 0 in every trade-rank row: in the trade board it is not populated, and it is
//   passed on as 0, not as a level. is_super_captain was 0 everywhere, so what 1 means was not seen either.
// - avg_cosratio (values from about 5 to 20) looks like an average commission rate in percent; unit not established.

import { readJson, readList, rowsField, objectField, totalField, LIST_OPTIONS } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { positiveInt } from '../../args.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { arr, bool, keyKinds, num, pagingHelp, pagingOptions, repeatGuard, str, totalCoversRows } from './authors-common.mjs';

export const VIEWS = Object.freeze(['plaza', 'trade-rank']);

export const options = { ...LIST_OPTIONS, view: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin institutions — 百应 institutions: the 机构广场 list or the 交易榜 (read only)

  --view <v>           plaza (default) — the institutions in the plaza, biggest 30-day pay amount first
                       trade-rank — the institution trade board (the platform answers its first 20 of its own total only)
${pagingHelp({ pageSize: 20, maxPages: 5 })}  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

plaza rows: institutionId (a string of digits), name, categories, captainLevel, avgApproveTime (the platform's text), activity /
product / order counts, avgCosRatio, payAmt30d { low, high } (high -1 = no upper bound; unit not established), tradeTags,
canTrusteeship (+ the platform's reason when not), canContact, captainAbility. --page-size is at most 20 (what the widget
sends) and --max-pages defaults to 5 here, so a bare plaza run is at most 100 institutions of a total in the tens of
thousands. trade-rank rows: rank, rankDiff, institutionId, name, categories, payProductNum, payDarenNum, paySales { low, high };
its captainLevel is 0 on every row seen (not populated). The trade board has no paging: --page-size and --max-pages are
refused for it; --limit cuts the rows. An empty result means "this view answered no rows". The unit of amounts, the meaning
of the widgets' filters and the HTTP form were not verified.
`;

/** One plaza answer: rows and total, checked against the contract above. */
export function plazaPage(json, what = '机构广场') {
    const list = rowsField(json, 'data', what, { id: 'inst_id' });
    keyKinds(list, what, { inst_id: 'string' }); // a 19-digit text in every row seen: a JSON number would have lost digits
    const total = totalField(json, 'total', what);
    totalCoversRows(what, list, total);
    return { list, total };
}

/** One trade board answer: rows, the board date and the platform's total_num, checked against the contract above. */
export function tradeRankPage(json, what = '机构交易榜') {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'list', what, { id: 'institution_id' });
    keyKinds(list, what, { institution_id: 'string' });
    const total = totalField(data, 'total_num', what);
    totalCoversRows(what, list, total);
    return { list, total, rankDate: str(data.rank_date) };
}

const tag = (t) => (t && typeof t === 'object' ? { categoryId: num(t.category_id), categoryName: str(t.category_name), rank: num(t.rank) } : null);

export function plazaRow(r) {
    const ability = r.captain_ability_data && typeof r.captain_ability_data === 'object' ? r.captain_ability_data : null;
    return {
        institutionId: r.inst_id,
        name: str(r.inst_name),
        categories: arr(r.category_list),
        isSuperCaptain: num(r.is_super_captain),
        captainLevel: num(r.captain_level),
        avgApproveTime: str(r.avg_approve_time),
        ongoingActivityCount: num(r.ongoing_activity_count),
        productCount: num(r.product_count),
        orderProductCount: num(r.order_product_count),
        avgProductOrderCount: num(r.avg_product_order_count),
        avgCosRatio: num(r.avg_cosratio),
        payAmt30d: { low: num(r.pay_amt_30d_low), high: num(r.pay_amt_30d_high) },
        orderDarenCount: num(r.order_daren_count),
        tradeTags: Array.isArray(r.trade_tags) ? r.trade_tags.map(tag) : null,
        canTrusteeship: bool(r.can_trusteeship),
        cannotTrusteeshipReason: str(r.cannot_trusteeship_reason),
        canContact: bool(r.can_contact),
        captainAbilityTags: str(r.captain_ability_tags),
        captainAbility: ability ? { newProduct: num(ability.new_product_ability), live: num(ability.live_ability), video: num(ability.video_ability) } : null,
    };
}

export function tradeRankRow(r) {
    return {
        rank: num(r.rank),
        rankDiff: num(r.rank_diff),
        institutionId: r.institution_id,
        name: str(r.institution_name),
        categories: arr(r.category_list),
        payProductNum: num(r.pay_product_num),
        payDarenNum: num(r.pay_daren_num),
        paySales: { low: num(r.pay_sales_low), high: num(r.pay_sales_high) },
        captainLevel: num(r.captain_level),
    };
}

async function readPlaza(t, site, opts) {
    const paging = pagingOptions(opts, { pageSize: 20, maxPages: 5 });
    const guard = repeatGuard('百应机构广场', (r) => r.inst_id);
    const list = await readList({
        name: '百应机构广场', ...paging, firstPage: 1,
        readPage: async (page, pageSize) => {
            const request = buildRequest({
                site, path: '/api/institution/plaza',
                query: { page: String(page), pageSize: String(pageSize), order_field: '5', order_by: '2', super_captain: '0', trade_top: '0' },
            });
            const what = `机构广场 page ${page}`;
            const answer = plazaPage(await readJson(t, site, request, { what }), what);
            guard(page, answer.list);
            return answer;
        },
        rowKey: (r) => r.inst_id,
        project: opts.raw ? null : plazaRow,
    });
    return { view: 'plaza', sort: { order_field: 5, order_by: 2 }, ...list };
}

async function readTradeRank(t, site, opts) {
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const request = buildRequest({ site, path: '/api/institution/trade_rank/list', query: { rank_type: '1' } });
    const answer = tradeRankPage(await readJson(t, site, request, { what: '机构交易榜' }), '机构交易榜');
    const seen = new Set();
    const duplicates = [];
    for (const r of answer.list) {
        if (seen.has(r.institution_id)) duplicates.push(r.institution_id);
        seen.add(r.institution_id);
    }
    const rows = limit ? answer.list.slice(0, limit) : answer.list;
    return {
        view: 'trade-rank', rankType: 1, rankDate: answer.rankDate, total: answer.total, returned: rows.length,
        complete: duplicates.length === 0 && rows.length >= answer.total, pages: 1,
        ...(duplicates.length ? { duplicateIds: duplicates } : {}),
        rows: opts.raw ? rows : rows.map(tradeRankRow),
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    const view = opts.view ?? 'plaza';
    if (!VIEWS.includes(view)) throw usageError(`--view must be plaza or trade-rank (got "${view}")`);
    if (view === 'trade-rank') {
        for (const f of ['page-size', 'max-pages']) {
            if (opts[f] !== undefined) throw usageError(`--${f} does not apply to --view trade-rank: the board has no paging parameters`);
        }
        if (opts.limit !== undefined) positiveInt(opts, 'limit');
    } else {
        pagingOptions(opts, { pageSize: 20, maxPages: 5 });
    }
    const t = await makeTransport(site, opts, ctx);
    try {
        const body = view === 'plaza' ? await readPlaza(t, site, opts) : await readTradeRank(t, site, opts);
        return { result: { site: site.id, command: 'institutions', ...body } };
    } finally {
        t.close();
    }
}

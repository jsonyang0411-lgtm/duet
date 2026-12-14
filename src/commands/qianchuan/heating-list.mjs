// `qianchuan heating-list`: 品牌竞价 · 直播加热（feed-live-heating，campaignScene 8）计划列表与当日效果指标（只读）。
//
// 证据等级 A：请求结构来自 2026-12-03 证据（60/62/450 抓包）及当日只读实测（modules "6,7,8,10,11"、discardTotalNum 0），
// 数据集 `cm_prom_room_feed_preheat_new`（ModuleId 7511077421530136602）实测确认 8 项指标：
// 消耗 stat_cost、展示 show_cnt、点击 click_cnt、点击率 ctr、平均千次展现费用 cpm_platform、
// 有效看播数 brand_qianchuan_effective_view_convert_count、有效看播成本 brand_qianchuan_effective_view_cpa_platform、
// 有效看播率 brand_qianchuan_effective_view_convert_rate。

import { usageError } from '../../errors.mjs';
import { LIST_HELP, LIST_OPTIONS, beijingDate, dateOption, listOptions, readJson, readList } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, qianchuanContext } from './common.mjs';
import {
    DATASET_KEY, HEATING_COPY_NOTE, HEATING_METRICS, HEATING_METRIC_LABELS, HEATING_PATHS, LIST_MODULES, SMART_BID, STATUS_FILTERS,
    heatingListBody, heatingListPage, heatingRow, parseDigitIdList,
} from './heating-common.mjs';

const MODE_FILTERS = Object.freeze({
    all: -1,
    custom: SMART_BID.custom,
    nobid: SMART_BID.nobid,
});

export const options = {
    ...LIST_OPTIONS,
    ...ACCOUNT_OPTIONS,
    date: { type: 'string' },
    mode: { type: 'string' },
    status: { type: 'string' },
    id: { type: 'string' },
    ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

export const help = `dy qianchuan heating-list — list 品牌竞价 · 直播加热 plans with status, budget, bid and effective-view metrics (read only)

  --date <date>        data day, YYYY-MM-DD (default: today, Beijing time)
  --mode <m>           all (default) | custom (控成本投放, smartBidType 0) | nobid (放量投放, smartBidType 7)
  --status <s>         all (default, ad_status_filter_type 0) | all-including-deleted (30)
  --id <id,…>          optional comma-separated plan IDs to filter (sent as ad_iDs)
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Reads POST ${HEATING_PATHS.list} with campaign_scene "8", dataSetKey "${DATASET_KEY}", modules "${LIST_MODULES}" and discardTotalNum 0.
Each row carries id, orderId, name, mode (custom/nobid), status (switch/delivery), budgetYuan, bidYuan, campaign, anchor, operations,
and today's metrics: 消耗 (stat_cost), 展示次数 (show_cnt), 点击次数 (click_cnt), 点击率 (ctr), 平均千次展现费用 (cpm_platform),
有效看播数 (brand_qianchuan_effective_view_convert_count), 有效看播成本 (brand_qianchuan_effective_view_cpa_platform),
and 有效看播率 (brand_qianchuan_effective_view_convert_rate). Missing stats stay null (never fabricated as 0); a cell the platform sends is passed on as sent.
A 放量投放 row has no bid: bid / bidYuan read null (a "0" on the row is not reported as 0 yuan).
The list cannot tell 直推直播间画面 plans from short-video plans (creativeType is 1 for both and a row carries no creatives):
read planBefore.material of a qianchuan heating-edit preview of the plan for that.
Note: ${HEATING_COPY_NOTE}
`;

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    const mode = opts.mode ?? 'all';
    if (!Object.hasOwn(MODE_FILTERS, mode)) throw usageError('--mode must be all, custom or nobid');
    const status = opts.status ?? 'all';
    if (!Object.hasOwn(STATUS_FILTERS, status)) throw usageError('--status must be all or all-including-deleted');
    const date = dateOption(opts, 'date', beijingDate(0, ctx.now?.() ?? Date.now()));
    const adIds = opts.id !== undefined && opts.id !== ''
        ? parseDigitIdList(opts.id, { label: '--id', min: 1, max: 50 }).join(',')
        : '';
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        let statsMapMissing = false;
        const list = await readList({
            name: '千川直播加热计划',
            ...paging,
            firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({
                    site,
                    path: HEATING_PATHS.list,
                    method: 'POST',
                    query: accountQuery(account),
                    body: heatingListBody({
                        aavid: account.aavid,
                        date,
                        page,
                        pageSize,
                        smartBidType: MODE_FILTERS[mode],
                        statusFilter: STATUS_FILTERS[status],
                        adIds,
                        metrics: HEATING_METRICS,
                    }),
                });
                const what = `直播加热计划 page ${page}`;
                const answer = heatingListPage(await readJson(t, site, request, { what }), what, {
                    metrics: HEATING_METRICS,
                    raw: Boolean(opts.raw),
                });
                if (answer.statsMapMissing) statsMapMissing = true;
                return { list: answer.list, total: answer.total };
            },
            rowKey: (ad) => ad.id,
            project: opts.raw ? null : (ad) => heatingRow(ad),
        });
        if (statsMapMissing) ctx.note?.('note: adStatsMap was absent from at least one page; metrics on those rows read null');
        return {
            result: {
                site: site.id,
                command: 'heating-list',
                date,
                mode,
                status,
                ...(adIds ? { filterIds: adIds.split(',') } : {}),
                metrics: HEATING_METRICS.map((name) => ({ name, label: HEATING_METRIC_LABELS[name] })),
                ...(statsMapMissing ? { statsMapMissing: true } : {}),
                ...list,
                copyNote: HEATING_COPY_NOTE,
                evidence: {
                    grade: 'A',
                    seenOnTheWire: true,
                    basis: `POST ${HEATING_PATHS.list} (campaign_scene "8", dataSetKey "${DATASET_KEY}", modules "${LIST_MODULES}") verified live read-only on 2026-12-03`,
                },
            },
        };
    } finally {
        t.close();
    }
}

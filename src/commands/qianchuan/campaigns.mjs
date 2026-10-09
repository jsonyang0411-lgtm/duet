// `qianchuan campaigns`: 标准推广 plans of one advertiser account.
//
// Same request the 标准推广 page sends (captured 2026-09-28): POST /ad/api/pmc/v1/list_ads_required with the
// flat body. On the captured account both goals answered an empty list with this filter set, so only the empty
// answer has been seen live: { data: { adInfos: [], adGoodsMap: {}, pagination: { page, pageSize }, … } } without
// totalNum (the body asks discardTotalNum). The row columns and status follow the 全域推广 answer, which has the
// same adInfos shape; whether 标准推广 plans carry the same status fields has not been seen.

import { readJson, readList, LIST_HELP, LIST_OPTIONS, listOptions, beijingDate, dateOption } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { usageError } from '../../errors.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, accountQuery, planPage, planRow, qianchuanContext } from './common.mjs';

const MAR_GOALS = { product: 1, live: 2 };
const METRICS = 'stat_cost,show_cnt,ctr,click_cnt,cpm_platform,all_order_prepay_and_pay_roi_7days,'
    + 'all_order_pay_count_7days,all_order_pay_gmv_7days,pay_order_count,pay_order_amount,prepay_and_pay_order_roi';

export const options = {
    ...LIST_OPTIONS, ...ACCOUNT_OPTIONS,
    goal: { type: 'string' }, date: { type: 'string' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan campaigns — 标准推广 plans of an advertiser account (read only)

  --goal <g>           live (推直播, default, as the page) | product (推商品)
  --date <date>        data day, YYYY-MM-DD (default: today, Beijing time)
${ACCOUNT_HELP}${LIST_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Only an empty list has been seen live so far: an empty result means "this account, this goal and the page's
default filters answered no plans", not that the account has no 标准推广 plans of any kind.
`;

export function standardBody({ aavid, marGoal, date, page, pageSize }) {
    return {
        _origin_ajax_: 1, modules: '6,7,8,11', needRequestOptional: 1, discardTotalNum: 1, listAdsFromBusiness: 1,
        mar_goal: marGoal, campaign_type: 1,
        start_time: `${date} 00:00:00`, end_time: `${date} 23:59:59`,
        smart_bid_type: -1, ad_status_filter_type: 0, auto_manage_filter: 0,
        metrics: METRICS, order_by_type: 2, page, page_size: pageSize,
        need_diagnosis: 2, campaign_scene: '-1', need_diagnosis_all: 2, need_quota: 0, ad_cost_status: -1,
        needHeatingTool: false, external_action_config: [], optimize_period: -1, ad_iDs: '',
        dataSetKey: 'cm_prom_room_feed', aavid,
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const goal = opts.goal ?? 'live';
    if (!Object.hasOwn(MAR_GOALS, goal)) throw usageError('--goal must be live or product');
    const date = dateOption(opts, 'date', beijingDate(0));
    const paging = listOptions(opts, { defaultPageSize: 20, maxPageSize: 100 });
    // A malformed --aavid is refused before any transport exists (qianchuanContext checks it again, but only afterwards).
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const list = await readList({
            name: '千川标准推广计划', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const request = buildRequest({
                    site, path: '/ad/api/pmc/v1/list_ads_required', method: 'POST',
                    query: accountQuery(account),
                    body: standardBody({ aavid: account.aavid, marGoal: MAR_GOALS[goal], date, page, pageSize }),
                });
                const what = `标准推广计划 page ${page}`;
                const answer = planPage(await readJson(t, site, request, { what }), what, { totalRequired: false });
                return { list: answer.list, total: answer.total };
            },
            rowKey: (ad) => ad.id,
            project: opts.raw ? null : (ad) => planRow(ad),
        });
        return { result: { site: site.id, command: 'campaigns', goal, date, ...list } };
    } finally {
        t.close();
    }
}

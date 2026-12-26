// `mixed-coupons`: the 混资活动 dashboard's activity list (campaign/data_analyze/get_mix_coupon_activity_list).
// promotionark. Read only. The page sends an empty body and gets every activity in one answer.

import { PROMOTION_APP, PROMOTION_PATHS } from '../ark/marketing.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, listField, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS };

export const help = `xhs mixed-coupons — 混资活动 dashboard: the activity list (read only, one request)

${PAGE_HELP}Rows are returned as the platform sends them.
`;

export async function run(opts, ctx) {
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const data = (await readPlatform(t, req(site, PROMOTION_PATHS.mixCouponActivities, { body: {} }), { timeoutMs, app: PROMOTION_APP })).data;
        const activities = listField(data, 'activities', 'mixed-coupon activities');
        return { result: { site: site.id, total: activities.length, activities } };
    });
}

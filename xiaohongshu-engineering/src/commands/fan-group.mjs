// `fan-group`: 用户 / 购物粉丝团 (/app-promotion/shopping-fan-group; frontend promotionark, src/ark/users.mjs). Read only: what the page asks on load — whether the 早鸟活动 and
// 专属优惠 entries can be shown, the benefit and growth-activity switches, and whether the shop has switched to the new fan group. switch_type is sent only in the page's
// query form (is_query: true): without it the same endpoint switches the fan group, and the read guard refuses that. Nothing is applied for, signed up or switched.

import { DISPLAY_TYPES, PATHS, SWITCH_QUERY, USERS_APP, displayBody, readBenefitDisplay, readDisplay, readSwitchType } from '../ark/users.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS };

export const help = `xhs fan-group — 用户 / 购物粉丝团 (read only)

${PAGE_HELP}
Four requests, as the page sends them on load: the display checks of ${Object.entries(DISPLAY_TYPES).map(([k, v]) => `${k} (${v})`).join(' and ')}, the benefit display,
and the fan-group type query (is_query: true — the only form the read guard lets through). Each answer's own result.success is checked. The page has no list.
`;

export async function run(opts, ctx) {
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const post = async (path, body) => (await readPlatform(t, req(site, path, { method: 'POST', body }), { timeoutMs, app: USERS_APP })).data;
        const displays = [];
        for (const type of Object.keys(DISPLAY_TYPES)) displays.push(readDisplay(await post(PATHS.display, displayBody(type)), type));
        const benefit = readBenefitDisplay(await post(PATHS.benefitDisplay, {}));
        const groupType = readSwitchType(await post(PATHS.switchType, { ...SWITCH_QUERY }));
        return { result: { site: site.id, displays, benefit, groupType, notes: ['switch_type was asked in the page\'s query form (is_query: true); nothing was switched'] } };
    });
}

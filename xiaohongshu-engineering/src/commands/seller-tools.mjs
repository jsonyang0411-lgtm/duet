// `seller-tools`: 店铺工具 (/app-seller/shop-tools) and 博主合作 (/app-seller/blogger-coop) — two small pages of the frontend sellerark that are not in the 千帆 menu
// (src/ark/seller-tools.mjs). Read only: the tool cards the shop-tools page lists, the shell's qualification code mapping, and whether the shop may use 博主种草. Nothing is created,
// applied for or paid: the blogger page's 去创建 / 发起合作 / 去充值 and its login to the 蒲公英 service are not sent.
//
//   --view tools         the 店铺工具 cards (get_common_tools); --legacy also the flag of the page's form without the gray hit (delayshipping/switch)
//   --view code-mapping  the shell's 资质编码映射 (get_code_mapping), in full
//   --view blogger-coop  whether the page lets the shop in (check_seller_permission)
//   --view all           tools, the code mapping's summary and blogger-coop (default)

import { usageError } from '../errors.mjs';
import {
    FORBIDDEN, LEGACY_CARDS, PATHS, REQUESTS, TOOLS_APP, readCodeMapping, readCommonTools, readDelayShipping, readPermission, specOf,
} from '../ark/seller-tools.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, req, withPage } from './named.mjs';

const VIEWS = ['all', 'tools', 'code-mapping', 'blogger-coop'];
export const options = { ...PAGE_OPTIONS, view: { type: 'string' }, legacy: { type: 'boolean' } };

export const help = `xhs seller-tools — 店铺工具 and 博主合作 (/app-seller/shop-tools, /app-seller/blogger-coop; read only)

  --view <v>             all (default) | tools (店铺工具 cards) | code-mapping (资质编码映射, in full) | blogger-coop (博主种草 permission)
  --legacy               tools: also read delayshipping/switch, the flag the page's form without the gray hit asks for its 春节延迟发货 card (the page's gray flag, query_hit_gray,
                         is not read: its scene constant is not in the downloaded page code, and this account's page load asked get_common_tools)
${PAGE_HELP}
tools: each card is the platform's name, description and link (a link's account parameters are masked) and its isShow flag, which puts a red dot on the card until the card is clicked
in that browser — a flag the page keeps locally and this tool cannot see. blogger-coop: the page's rule is response.success !== false and permitted === true; without it the page shows
"${FORBIDDEN.title} — ${FORBIDDEN.subtitle}" and asks nothing more. With it the page logs in to the 蒲公英 service and reads the agreement, balance and orders there: none of that is read
here (another service on another host, and a login). The code mapping is a dictionary of the platform's that the sellerark layout loads (for its qualification forms); the summary counts it, --view code-mapping lists it.
`;

export function parseOptions(opts) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    if (opts.legacy && !(view === 'all' || view === 'tools')) throw usageError('--legacy reads the shop-tools page\'s other form: use --view tools or all');
    return { view, legacy: Boolean(opts.legacy) };
}

export async function run(opts, ctx) {
    const { view, legacy } = parseOptions(opts);
    const now = ctx.now ? ctx.now() : new Date();
    const nowMs = now.getTime();
    const wants = (v) => view === 'all' || view === v;
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const requests = [];
        const observations = [];
        const send = async (name) => {
            const out = await readPlatform(t, req(site, REQUESTS[name].path, specOf(name)), { timeoutMs, app: TOOLS_APP });
            requests.push(`${REQUESTS[name].method} ${PATHS[name]}`);
            return out.data;
        };
        const result = { site: site.id, view, asOf: new Date(nowMs + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19) };

        if (wants('tools')) {
            const tools = readCommonTools(await send('tools'));
            if (tools.duplicateCodes.length) observations.push(`get_common_tools: card code(s) ${tools.duplicateCodes.join(', ')} appear more than once (the page keys its cards by the code)`);
            if (tools.extraFields.length) observations.push(`get_common_tools: unseen answer field(s): ${tools.extraFields.join(', ')}`);
            result.tools = {
                form: 'the page\'s new form (get_common_tools): asked only when its gray flag hits — this account\'s page load of 2026-10-13 asked it',
                ...tools,
            };
            if (legacy) {
                result.tools.legacy = {
                    delayShipping: readDelayShipping(await send('delayShipping')),
                    fixedCards: LEGACY_CARDS,
                    note: 'the form of the page without the gray hit: three fixed cards, the first only while the flag is true; this account\'s page load asked get_common_tools instead, so this is not the page it shows',
                };
            }
        }

        if (wants('code-mapping')) {
            const mapping = readCodeMapping(await send('codeMapping'));
            if (mapping.codesWithMoreThanOneName.length) observations.push(`get_code_mapping: qualification code(s) ${mapping.codesWithMoreThanOneName.join(', ')} carry more than one name`);
            if (mapping.extraFields.length) observations.push(`get_code_mapping: unseen entry field(s): ${mapping.extraFields.join(', ')}`);
            if (mapping.entriesWithoutAName.length) observations.push(`get_code_mapping: code(s) ${mapping.entriesWithoutAName.join(', ')} have an empty qualification name`);
            const { table, ...summary } = mapping;
            result.codeMapping = {
                what: 'the platform\'s dictionary of qualification codes (the sellerark layout loads it, for the qualification forms): a code → the qualification it stands for',
                ...summary,
                ...(view === 'code-mapping' ? { table } : { note: 'the entries are listed by --view code-mapping' }),
            };
        }

        if (wants('blogger-coop')) {
            const permission = readPermission(await send('permission'));
            if (permission.extraFields.length) observations.push(`check_seller_permission: unseen answer field(s): ${permission.extraFields.join(', ')}`);
            result.bloggerCoop = {
                route: '/app-seller/blogger-coop',
                ...permission,
                notRead: [
                    'POST /api/solar/ark-login — a login to the 蒲公英 service (pgy.xiaohongshu.com), which the page sends before anything else once permitted: not sent',
                    'GET /api/solar/kol/get/cooperate/sign, crowd_creation/task_state_counts, dandelion/index/to_do_and_un_read_msg, account/getAccount — on pgy.xiaohongshu.com, behind that login: not a covered site',
                    'POST /api/edith/query_crowd_creation_task and query_crowd_data_overall — the shop\'s cooperation orders and data overview, asked only behind that flow; their answers have never been seen (the account is not permitted), so they are not registered',
                    'POST /api/solar/account/createRechargeOrder (去充值) and the 去创建 / 发起合作 pages — a payment order and a creation flow: never sent',
                ],
            };
        }

        result.requests = requests;
        result.observations = observations;
        result.problems = [];
        result.complete = true;
        result.notes = [
            'the pages send these when they load and nothing else of their own that this tool reads; the shell asks many more (info/v2, vender/info, im_token, …) which are not these pages\' and are not read',
            'a tool card\'s link is the console page a click opens; clicking is not part of this command',
        ];
        result.withheld = ['tool icons (links)', 'a link\'s account parameters (masked)'];
        return { result, sensitive: false };
    });
}

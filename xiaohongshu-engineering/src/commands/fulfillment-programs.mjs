// `fulfillment-programs`: 履约保障与激励 — what the shop's fulfillment programs are now (read only).
//
//   --view overview   安心购 (the rights list the platform holds the shop to), 假一赔四, 极速退款, and the 发货激励 order shares
//   --view incentive  the 现货激励 page (/app-fulfillment-order/order/incentive): the programme card, the performance cards of a window, the cumulative rewards, the SKU / item list,
//                     with --awards the item-reward detail
//   --view flags      the shop's fulfillment feature flags (gray_seller_config, seller_gray, delivery/revamp/gray)
//   --view all        the three (default)
//
// Nothing is set: setting a delivery time, switching 假一赔四 or 极速退款 and every other change of these programs are writes that are not built (src/ark/fulfillment-programs.mjs).

import { todayInShanghai } from '../dates.mjs';
import { usageError } from '../errors.mjs';
import {
    LIST_PAGE_SIZE, LIST_WINDOW, PROGRAMS_APP, PROGRAM_PATHS, PROGRAM_UNITS, WINDOWS, AWARD_FIRST_MONTH,
    awardWindow, itemAwardBody, listBody, readEncourageOrderInfo, readFakeOne, readFastRefund, readGrayConfig, readItemAward, readItemList, readRevampGray, readSecurePurchase,
    readSellerAward, readSellerGray, readShipInfo, readSkuList, readStatistics, shipInfoBody,
} from '../ark/fulfillment-programs.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = ['overview', 'incentive', 'flags', 'all'];
const WINDOW_ALIASES = Object.freeze({ 7: 'SEVEN_DAYS', 30: 'THIRTY_DAYS', SEVEN_DAYS: 'SEVEN_DAYS', THIRTY_DAYS: 'THIRTY_DAYS' });

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'string' }, window: { type: 'string' }, 'sku-view': { type: 'boolean' }, 'item-view': { type: 'boolean' },
    awards: { type: 'boolean' }, 'award-from': { type: 'string' }, 'award-to': { type: 'string' }, raw: { type: 'boolean' },
};

export const help = `xhs fulfillment-programs — 履约保障与激励: the shop's fulfillment programs (read only)

  --view <v>           overview | incentive | flags | all (default)
  overview:            安心购 (the rights the platform lists for the shop, each with its status and the platform's words), 假一赔四, 极速退款 (two switches), and the 发货激励 order shares
  incentive:           the 现货激励 page: the programme card, the shipping-performance cards, the cumulative rewards and the list of SKUs (or items) that could be set to a faster delivery time
    --window <w>       the window of the performance cards and of the list: 7 | 30 (SEVEN_DAYS | THIRTY_DAYS). Without it the cards are the platform's default and the list is SEVEN_DAYS, as the page
    --sku-view | --item-view   which list (default: the one the programme card says, show_sku_view)
    --awards           also the item-reward detail (itemaward) for --award-from .. --award-to (months YYYY-MM; default ${AWARD_FIRST_MONTH} .. this month, as the page's modal)
  flags:               gray_seller_config, seller_gray and delivery/revamp/gray: which fulfillment features the platform serves this shop
  --raw                the platform's answers as they are (SKU names and pictures included) — marks the result sensitive
${PAGING_HELP.replace('(default 20)', `(default ${LIST_PAGE_SIZE}, as the page)`)}${PAGE_HELP}
Percentages are 0..100 numbers as the platform names them; times are Beijing time. An update_time of a program that was never set is the request time itself (isRequestTime) —
it is not a "last changed" time. The meaning of a status code is only what the platform's own words say next to it; the 安心购 / 假一赔四 / 极速退款 pages are not in the
public bundles, so no page code defines them. Nothing is set, switched or submitted.
`;

export function parseOptions(opts) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    const has = (v) => view === v || view === 'all';
    let window;
    if (opts.window !== undefined) {
        if (!has('incentive')) throw usageError('--window is for the 现货激励 page: use --view incentive or all');
        window = WINDOW_ALIASES[String(opts.window)];
        if (!window) throw usageError(`--window must be one of 7 | 30 | ${Object.keys(WINDOWS).join(' | ')} (got "${opts.window}"); those are the windows the platform offers`);
    }
    if (opts['sku-view'] && opts['item-view']) throw usageError('give --sku-view or --item-view, not both');
    if ((opts['sku-view'] || opts['item-view']) && !has('incentive')) throw usageError('--sku-view / --item-view are for the 现货激励 list: use --view incentive or all');
    if ((opts.awards || opts['award-from'] !== undefined || opts['award-to'] !== undefined) && !has('incentive')) throw usageError('--awards is for the 现货激励 page: use --view incentive or all');
    if ((opts['award-from'] !== undefined || opts['award-to'] !== undefined) && !opts.awards) throw usageError('--award-from / --award-to need --awards');
    const paging = ['page-size', 'pages', 'all', 'max-pages'].some((k) => opts[k] !== undefined);
    if (paging && !has('incentive')) throw usageError('the paging options are for the 现货激励 list: use --view incentive or all');
    return { view, has, window, awards: Boolean(opts.awards), awardFrom: opts['award-from'], awardTo: opts['award-to'], skuView: opts['sku-view'] ? true : opts['item-view'] ? false : null };
}

export async function run(opts, ctx) {
    const parsed = parseOptions(opts);
    const { has } = parsed;
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: LIST_PAGE_SIZE, maxSize: 100 });
    const raw = Boolean(opts.raw);
    const now = ctx.now ? ctx.now() : new Date();
    // refused before anything is read: the months the page's modal offers
    const month = todayInShanghai(now).slice(0, 7);
    const awardWin = parsed.awards ? awardWindow(parsed.awardFrom ?? AWARD_FIRST_MONTH, parsed.awardTo ?? month, month) : null;
    if (raw) rawWarning(ctx, 'the platform\'s answers as sent, with the SKU names and pictures of the list');
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const send = async (path, spec) => (await readPlatform(t, req(site, path, spec), { timeoutMs, app: PROGRAMS_APP })).data;
        const get = (path) => send(path, { method: 'GET' });
        const post = (path, body) => send(path, { method: 'POST', body });
        const result = { site: site.id, view: parsed.view };
        const rawAnswers = {};
        const keep = (key, data) => { if (raw) rawAnswers[key] = data; return data; };
        const problems = [];
        const notes = [];
        const filtersChecked = [];
        const complete = [];

        if (has('overview')) {
            const secure = readSecurePurchase(keep('securePurchase', await get(PROGRAM_PATHS.securePurchase)));
            const fakeOne = readFakeOne(keep('fakeOneCompensateFour', await get(PROGRAM_PATHS.fakeOne)), now);
            const fastRefund = readFastRefund(keep('fastRefund', await get(PROGRAM_PATHS.fastRefund)), now);
            const orders = readEncourageOrderInfo(keep('encourageOrderInfo', await get(PROGRAM_PATHS.encourageOrderInfo)));
            problems.push(...secure.problems, ...orders.problems);
            const { problems: _s, ...secureOut } = secure;
            const { problems: _o, ...ordersOut } = orders;
            result.overview = { securePurchase: secureOut, fakeOneCompensateFour: fakeOne, fastRefund, deliveryEncourage: ordersOut };
            const requestTimed = [fakeOne.updateTime, fakeOne.tenUpdateTime, fastRefund.unDelivery.updateTime, fastRefund.returnGoods.updateTime].filter((s) => s?.isRequestTime);
            if (requestTimed.length) notes.push(`${requestTimed.length} update_time value(s) equal the time of this request: those programs were never set, so the stamp is not when anything changed`);
        }

        if (has('incentive')) {
            const incentive = {};
            const statistics = readStatistics(keep('statistics', await post(PROGRAM_PATHS.statistics)));
            incentive.programme = statistics;
            const ship = readShipInfo(keep('shipInfo', await post(PROGRAM_PATHS.shipInfo, shipInfoBody(parsed.window))));
            incentive.performance = ship;
            if (parsed.window !== undefined) {
                const agree = ship.window.selected === parsed.window;
                filtersChecked.push({
                    filter: 'window (performance cards)', asked: parsed.window, rule: 'the answer\'s selected_date equals the window asked', strength: 'exact', rows_checked: 1, rows_unverifiable: 0,
                    unverifiable: [], verdict: agree ? 'verified' : 'rejected',
                });
                if (!agree) problems.push(`the platform answered the performance cards for ${ship.window.selected}, not for the ${parsed.window} asked`);
            }
            if (!ship.window.options.some((o) => o.value === ship.window.selected)) problems.push(`selected_date ${ship.window.selected} is not among the windows the platform offers (${ship.window.options.map((o) => o.value).join(', ')})`);
            incentive.rewards = readSellerAward(keep('sellerAward', await post(PROGRAM_PATHS.sellerAward, {})));

            // the page's own choice: the SKU view unless the programme card says otherwise
            const useSku = parsed.skuView ?? statistics.showSkuView ?? true;
            const listWindow = parsed.window ?? LIST_WINDOW;
            const listName = useSku ? '现货激励 listsku' : '现货激励 listitem';
            let allItemTotal;
            const list = await readPages({
                name: listName, pageSize, maxPages, firstPage: 0, rowKey: (row) => row.skuId ?? row.itemId ?? null,
                readPage: async (pageIndex) => {
                    const answer = keep(`${useSku ? 'listSku' : 'listItem'}[${pageIndex}]`, await post(useSku ? PROGRAM_PATHS.listSku : PROGRAM_PATHS.listItem, listBody({ pageIndex, pageSize, selected: listWindow })));
                    const page = useSku ? readSkuList(answer) : readItemList(answer);
                    if (page.rows.length > pageSize) problems.push(`${listName}: page ${pageIndex} returned ${page.rows.length} rows for a page size of ${pageSize}`);
                    if (page.allItemTotal !== undefined) allItemTotal = page.allItemTotal;       // only the item answer carries it
                    return { list: page.rows, total: page.total };
                },
            });
            noteIncomplete(ctx, listName, list);
            complete.push(list.complete);
            problems.push(...list.problems);
            filtersChecked.push({
                filter: 'window (list)', asked: listWindow, rule: 'none — a row carries no window (its shipPerformance and expectedAward are the platform\'s sentences)', strength: 'none', rows_checked: 0,
                rows_unverifiable: list.rows.length, unverifiable: [{ reason: 'no_row_check', detail: 'the rows state no window', rows: list.rows.length }], verdict: 'unverified',
            });
            incentive.list = {
                view: useSku ? 'sku' : 'item', viewChosenBy: parsed.skuView !== null ? 'option' : statistics.showSkuView !== null ? 'the programme card (show_sku_view)' : 'the page\'s default (show_sku_view not stated)',
                window: listWindow, total: list.total, read: list.rows.length, pages: list.pages, complete: list.complete, ...(allItemTotal !== undefined ? { allItemTotal } : {}), rows: list.rows,
            };

            if (parsed.awards) {
                const w = awardWin;
                let spotShipTotal = null;
                let todayOr24 = null;
                const awardList = await readPages({
                    name: '现货激励 itemaward', pageSize, maxPages, firstPage: 0, rowKey: (row) => row.itemId ?? null,
                    readPage: async (pageIndex) => {
                        const page = readItemAward(keep(`itemAward[${pageIndex}]`, await post(PROGRAM_PATHS.itemAward, itemAwardBody({ pageIndex, pageSize, startMs: w.startMs, endMs: w.endMs }))));
                        spotShipTotal = page.spotShipTotal;
                        todayOr24 = page.todayOr24HShipTotal;
                        return { list: page.rows, total: page.total };
                    },
                });
                noteIncomplete(ctx, '现货激励 itemaward', awardList);
                complete.push(awardList.complete);
                problems.push(...awardList.problems);
                incentive.itemAwards = {
                    months: `${w.from} .. ${w.to}`, from: w.firstDay, to: w.lastDay, total: awardList.total, spotShipTotal, todayOr24HShipTotal: todayOr24, read: awardList.rows.length,
                    complete: awardList.complete, rows: awardList.rows,
                };
            }
            result.incentive = incentive;
        }

        if (has('flags')) {
            const config = readGrayConfig(keep('graySellerConfig', await post(PROGRAM_PATHS.grayConfig)));
            const sellerGray = readSellerGray(keep('sellerGray', await post(PROGRAM_PATHS.sellerGray)));
            const revamp = readRevampGray(keep('deliveryRevampGray', await post(PROGRAM_PATHS.revampGray)));
            problems.push(...sellerGray.problems);
            const { problems: _g, ...sellerGrayOut } = sellerGray;
            result.flags = { graySellerConfig: config, sellerGray: sellerGrayOut, deliveryRevampGray: revamp };
        }

        result.complete = complete.length ? complete.every(Boolean) : true;
        result.problems = problems;
        if (notes.length) result.notes = notes;
        if (filtersChecked.length) result.filtersChecked = filtersChecked;
        result.units = PROGRAM_UNITS;
        if (raw) result.raw = rawAnswers;
        return { sensitive: raw, result };
    });
}

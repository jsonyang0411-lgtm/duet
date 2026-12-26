// `user-assets`: 用户 / 用户资产 (/app-promotion/user-assets; frontend promotionark, src/ark/users.mjs). Read only: the statistics day, the size of each user type with its change
// against 30 days earlier, and — per type — the daily trend, the scene, trade and pay cards and the 新客 long-term value; --contents the content source list of one type.
// Nothing is created: no crowd, no insight, no plan. The content authors (name, id, avatar) and the seller id the answers carry are not returned without --raw.

import { usageError } from '../errors.mjs';
import { addDays, todayInShanghai } from '../dates.mjs';
import {
    CONTENT_KEYS, DEFAULT_REBUY, DETAIL_WINDOWS, DIFF_LENGTH, PATHS, PAY_SEMANTICS, PERIODS, REBUY_PERIODS, USERS_APP, USER_TYPES, configQuery, contentBody, overviewBody, readAssetConfig,
    readAssetOverview, readContentDetail, readSceneDetail, sceneBody,
} from '../ark/users.mjs';
import { RECONCILE_RULES, boundaryNote, boundaryTable, compare, derive, platformFigures } from '../ark/user-assets-reconcile.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listOption, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';
import { LOOKBACK_DAYS, readReconcileInputs } from './user-assets-reconcile.mjs';

export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, type: { type: 'list' }, period: { type: 'string' }, 'rebuy-period': { type: 'string' }, contents: { type: 'string' }, raw: { type: 'boolean' }, reconcile: { type: 'boolean' },
};

export const help = `xhs user-assets — 用户 / 用户资产 (read only)

  --type <t,t>         ${Object.entries(USER_TYPES).map(([k, t]) => `${k} (${t.code} ${t.name})`).join(', ')} (default: all five)
  --period <d>         ${PERIODS.join(' | ')} days: the window of the scene and trade cards and of --contents (default 30, as the page); the trend
                       covers 30 days or the period when longer, the pay cards always the last 365 days
  --rebuy-period <d>   ${REBUY_PERIODS.join(' | ')} days: the 新客 repeat window of the long-term value (default ${DEFAULT_REBUY}, as the page)
  --contents <s>       ${CONTENT_KEYS.join(' | ')}: also the content source list of the one --type given (paged; the authors only with --raw)
  --raw                also the content authors (name, id, avatar) and the content rows' fields this tool has not seen — marks the result sensitive
  --reconcile          recompute the 新客 figures (the daily trend, 年支付人数, 年支付金额, 客单, the month's 首购) from the shop's own orders and after-sales (read for the year before the
                       statistics day, in memory only, buyers never output) and hold them against the platform's: needs --type new. The rules are an INFERENCE (result.reconcile.rules);
                       a difference is reported as unexplained, not judged, and what the data cannot tell apart is counted in result.reconcile.derived.unverified
${PAGING_HELP.replace('(default 20)', '(default 10, as the page)')}${PAGE_HELP}
The statistics day is the platform's (the page asks for yesterday and uses the day the config answers). Each card is people (人) unless its title says otherwise:
支付金额 and 客单 are 元, 复购频次 is times; its change is against the same figure 30 days earlier (较30日前): "+n" people, "+n%" a percentage, "-" nothing to
compare. A type the overview does not answer is reported as not answered, not as 0. 同行 cards are the platform's benchmark, given as such. Checks: each answer
is the type, period and day asked; the trend ends on the statistics day and its last day is the type's size in the overview; 年支付人数 is the type's size;
支付金额 / 支付人数 is the 客单; each month's LTV is its first purchase plus its repeat purchases.
What the pay cards count (result.payCards; read off one account's orders, an inference): the amount is the buyer's payment plus the platform's subsidy, a refund after the
day of payment does not reduce it, an order refunded in full on the day it was paid is left out, a person is a buyer userId — so it is not the orders' net and not
数据中心's 支付买家数 (which counts those same-day refunded orders), and its 「新客」 is not 数据中心's.
`;

const dtmOf = (day) => day.replace(/-/g, '');

export async function run(opts, ctx) {
    const keys = listOption(opts.type);
    for (const k of keys) if (!Object.hasOwn(USER_TYPES, k)) throw usageError(`--type ${k} is not a user type (${Object.keys(USER_TYPES).join(', ')})`);
    const types = (keys.length ? [...new Set(keys)] : Object.keys(USER_TYPES)).map((k) => ({ key: k, ...USER_TYPES[k] }));
    const period = opts.period === undefined ? 30 : Number(opts.period);
    if (!PERIODS.includes(period)) throw usageError(`--period must be one of ${PERIODS.join(', ')} (got "${opts.period}")`);
    const rebuy = opts['rebuy-period'] === undefined ? DEFAULT_REBUY : Number(opts['rebuy-period']);
    if (!REBUY_PERIODS.includes(rebuy)) throw usageError(`--rebuy-period must be one of ${REBUY_PERIODS.join(', ')} (got "${opts['rebuy-period']}")`);
    if (opts['rebuy-period'] !== undefined && !types.some((t) => t.code === USER_TYPES.new.code)) throw usageError('--rebuy-period is the 新客 repeat window: give --type new');
    const contents = opts.contents;
    if (contents !== undefined && !CONTENT_KEYS.includes(contents)) throw usageError(`--contents must be one of ${CONTENT_KEYS.join(', ')} (got "${contents}")`);
    if (contents !== undefined && types.length !== 1) throw usageError('--contents reads the source list of one user type: give exactly one --type');
    if (opts.reconcile && !types.some((t) => t.code === USER_TYPES.new.code)) throw usageError('--reconcile recomputes the 新客 figures: give --type new (or leave --type out)');
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 50 });
    const raw = Boolean(opts.raw);
    const now = ctx.now ? ctx.now() : new Date();
    const asked = dtmOf(addDays(todayInShanghai(now), -1));
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = async (path, { query, body } = {}) => (await readPlatform(t, req(site, path, { query, body }), { timeoutMs, app: USERS_APP })).data;
        const config = readAssetConfig(await read(PATHS.assetConfig, { query: configQuery(asked) }));
        const dtm = config.dtm;
        const overview = readAssetOverview(await read(PATHS.assetOverview, { body: overviewBody(dtm) }), { dtm });
        const problems = [...overview.problems];
        const notes = [];
        if (dtm !== asked) notes.push(`the page asks for ${asked} and the platform answered ${dtm}: the day it has (the page then uses it, and so does this run)`);
        const details = [];
        const checks = { trendIsOverview: { checked: 0, agree: 0 }, payPeopleIsOverview: { checked: 0, agree: 0 } };
        for (const type of types) {
            const r = type.code === USER_TYPES.new.code ? rebuy : undefined;
            const d = readSceneDetail(await read(PATHS.sceneDetail, { body: sceneBody({ type: type.code, dtm, period, rebuy: r }) }), { type: type.code, period, dtm, rebuy: r });
            problems.push(...d.problems.map((p) => `${type.name}: ${p}`));
            notes.push(...d.notes.map((n) => `${type.name}: ${n}`));
            const size = overview.cards[type.code]?.value;
            const last = d.trend.at(-1);
            if (typeof size === 'number' && last && typeof last.value === 'number' && last.date === config.date) {
                checks.trendIsOverview.checked += 1;
                if (last.value === size) checks.trendIsOverview.agree += 1;
                else problems.push(`${type.name}: the trend's ${last.date} (${last.value}) is not the overview's size (${size})`);
            }
            const payPeople = d.pays?.find((c) => /支付人数/.test(c.title));
            if (typeof size === 'number' && typeof payPeople?.value === 'number') {
                checks.payPeopleIsOverview.checked += 1;
                if (payPeople.value === size) checks.payPeopleIsOverview.agree += 1;
                else problems.push(`${type.name}: 「${payPeople.title}」 (${payPeople.value}) is not the type's size (${size})`);
            }
            const { problems: _p, notes: _n, ...detail } = d;
            details.push({ key: type.key, name: type.name, ...detail, overview: overview.cards[type.code] ?? null });
        }
        let content = null;
        if (contents !== undefined) {
            const [type] = types;
            const pages = [];
            const r = await readPages({
                name: `内容来源 ${contents}`, pageSize, maxPages, rowKey: (row) => row.content_id ?? JSON.stringify(row),
                readPage: async (page) => {
                    const x = readContentDetail(await read(PATHS.contentDetail, { body: contentBody({ type: type.code, dtm, period, key: contents, page, size: pageSize }) }), { type: type.code, period, dtm, key: contents }, { raw });
                    pages.push(x);
                    return { list: x.rows, total: x.total };
                },
            });
            noteIncomplete(ctx, `内容来源 ${contents}`, r);
            problems.push(...pages.flatMap((x) => x.problems));
            const withheld = [...new Set(pages.flatMap((x) => x.withheld))].sort();
            content = { key: contents, type: type.key, total: r.total, read: r.read, complete: r.complete, rows: r.rows, cards: pages[0]?.cards ?? null, columns: pages[0]?.columns ?? null, ...(withheld.length ? { withheld } : {}) };
            if (raw) rawWarning(ctx, 'the content rows as the platform sends them, with their authors (name, id, avatar)');
        }
        let reconcile = null;
        if (opts.reconcile) {
            const detail = details.find((d) => d.key === 'new');
            if (!(detail?.trend.length > 0)) {
                problems.push('--reconcile: the platform answered no daily trend for 新客, so there is nothing to hold the orders against');
            } else {
                const inputs = await readReconcileInputs({ t, site, timeoutMs, day: config.date });
                problems.push(...inputs.problems.map((p) => `--reconcile: ${p}`));
                const days = detail.trend.map((x) => x.date);
                const derived = derive({ orders: inputs.orders, afterSales: inputs.afterSales, dtm: config.date, days });
                const platform = platformFigures({ detail, overview: overview.cards[USER_TYPES.new.code], dtm: config.date });
                const cmp = compare({ derived, platform });
                const alt = boundaryTable({ orders: inputs.orders, afterSales: inputs.afterSales, dtm: config.date, days, platform });
                const unverified = Object.entries(derived.unverified).filter(([, n]) => n === 0).map(([k]) => k);
                // what makes the comparison unreliable besides a read that stopped short: rows the rules cannot read (never defaulted to 0) and paid orders that are nobody's
                const unreadable = Object.entries(derived.counts.unreadable);
                const inputProblems = [
                    ...(inputs.complete ? [] : ['the orders or after-sales were not read to their end']),
                    ...(unreadable.length ? [`order fields that are not what the rules read (${unreadable.map(([k, n]) => `${k} ×${n}`).join(', ')})`] : []),
                    ...(derived.counts.withoutBuyer > 0 ? [`${derived.counts.withoutBuyer} paid orders carry no buyer id`] : []),
                ];
                reconcile = {
                    rules: RECONCILE_RULES, inference: 'the rules are read off one small account\'s orders (VALIDATION F12, F54), not stated by the platform: an unexplained figure is a difference to look at, not a verdict on either side',
                    window: { statisticsDay: config.date, orderWindows: inputs.windows, lookbackDays: LOOKBACK_DAYS }, read: inputs.read, inputsComplete: inputs.complete, inputProblems,
                    checked: cmp.checked, agree: cmp.agree, unexplained: cmp.unexplained, checks: cmp.checks,
                    // the trend check is always made, so something was always compared; "reproduced" is said only when the inputs were all read and readable
                    verdict: cmp.unexplained.length === 0 && inputProblems.length === 0
                        ? `every one of the ${cmp.checked} figures compared is reproduced by the rules (the daily trend counts as one)`
                        : `${cmp.unexplained.length ? `unexplained: ${cmp.unexplained.join('; ')}` : `${cmp.checked} figures compared, none unexplained`}${inputProblems.length ? ` — ${inputProblems.join('; ')}` : ''}`,
                    boundaries: alt,
                    boundaryNote: boundaryNote(alt),
                    derived: { counts: derived.counts, size: derived.size, pay: derived.pay, monthFirst: derived.monthFirst, unverified: derived.unverified, boundaries: derived.boundaries },
                    unverifiedHere: unverified.length ? `never seen in this window (so the rule is untested for): ${unverified.join(', ')}` : null,
                };
                if (inputProblems.length) problems.push(`--reconcile: ${inputProblems.join('; ')} — the comparison is not reliable`);
            }
        }
        return {
            result: {
                site: site.id, dtm, date: config.date, timezone: 'Asia/Shanghai', period, windows: DETAIL_WINDOWS, comparison: `each card's change is against ${DIFF_LENGTH} days earlier (较30日前)`,
                units: {
                    people: '人 (each count card, the trend and the overview; the page defines them as de-duplicated people)', money: '元 (支付金额, 客单 and the long-term value: the page\'s graph title 「成交金额（元）」; the buyer\'s payment plus the platform\'s subsidy — see payCards)',
                    frequency: '次 (复购频次)', diff: '"+n" in the card\'s own unit, "+n%" a percentage, "-" or "undefined" (the platform\'s literal text) nothing to compare',
                },
                types: types.map((t) => ({ key: t.key, code: t.code, name: t.name, definition: t.definition, recommendCrowdId: config.types.find((c) => c.code === t.code)?.recommendCrowdId ?? null })),
                payCards: PAY_SEMANTICS,
                overview: { cards: overview.cards, notAnswered: overview.notAnswered },
                details, ...(content ? { content } : {}), ...(reconcile ? { reconcile } : {}),
                checks, problems, complete: problems.length === 0 && (content ? content.complete : true),
                notes: [...notes, 'the 同行 cards are the platform\'s benchmark: given as they are, with no judgment made from them', 'the seller id each answer carries is not returned'],
            },
            sensitive: raw && Boolean(content),
        };
    });
}

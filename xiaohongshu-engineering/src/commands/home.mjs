// `home`: 首页 (/app-system/home; frontend systemark, src/ark/home.mjs). Read only: the 关键数据 card with its date switch (实时 / 近1 / 7 / 30日), the 待办, the 经营建议 and the
// 消息中心's latest message of each group. Nothing is opened, read, dismissed or applied; the cards say what they count in the page's own words.

import { usageError } from '../errors.mjs';
import {
    GROUPS_BODY, HOME_APP, PATHS, PERIODS, PERIOD_NAMES, TODO_QUERY, compareYesterday, hourlySeries, messageChecks, metricBody, metricPath, readAdvice, readGroupMessages, readPeriod,
    readRealtime, readTodos, readUnreadCount,
} from '../ark/home.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, req, withPage } from './named.mjs';

const VIEWS = ['all', 'metrics', 'todos', 'advice', 'messages'];
export const options = { ...PAGE_OPTIONS, view: { type: 'string' }, period: { type: 'string' }, trend: { type: 'boolean' }, 'check-yesterday': { type: 'boolean' } };

export const help = `xhs home — 首页 (read only)

  --view <v>             all (default) | metrics (关键数据) | todos (待办) | advice (经营建议) | messages (消息中心)
  --period <p>           for the key data: ${PERIOD_NAMES.join(' | ')}   (default now = 实时; 1 | 7 | 30 = 近1 / 7 / 30日, the page's date switch)
  --trend                the series behind the key data: now → today's and yesterday's hourly running totals; 1 | 7 | 30 → the 30 daily 支付金额
  --check-yesterday      with --period now: also read the 近1日 view and hold the realtime view's yesterday to it (one more request)
${PAGE_HELP}
The numbers are the page's: each card carries the page's own definition of what it counts, its unit and where the unit comes from. A value of "-" is the platform's no-permission marker
(a sub-account without the right) and "null" its textual null: neither is 0. The realtime numbers are running totals of today since 00:00 Beijing time; the 近N日 numbers end at the
statistics date the platform names (yesterday). 待办 counts are read from the card titles. Nothing is opened, read, dismissed or applied.
`;

function parseOptions(opts) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    const period = String(opts.period ?? 'now');
    if (!PERIOD_NAMES.includes(period)) throw usageError(`--period must be one of ${PERIOD_NAMES.join(' | ')} (got "${period}")`);
    const wantsMetrics = view === 'all' || view === 'metrics';
    if (opts.period !== undefined && !wantsMetrics) throw usageError('--period is for the key data: use --view metrics or all');
    if (opts.trend && !wantsMetrics) throw usageError('--trend is for the key data: use --view metrics or all');
    if (opts['check-yesterday'] && period !== 'now') throw usageError('--check-yesterday compares the realtime view\'s yesterday: use it with --period now');
    if (opts['check-yesterday'] && !wantsMetrics) throw usageError('--check-yesterday is for the key data: use --view metrics or all');
    return { view, period, wantsMetrics };
}

export async function run(opts, ctx) {
    const { view, period, wantsMetrics } = parseOptions(opts);
    const now = ctx.now ? ctx.now() : new Date();
    return withPage(opts, ctx, async ({ site, t, timeoutMs, transport }) => {
        const call = async (path, spec = {}) => (await readPlatform(t, req(site, path, spec), { timeoutMs, app: HOME_APP })).data;
        // The two key-data endpoints enforce the XYS signature: sent unsigned (all this process can do over HTTP, x3 is the page's) they are refused with HTTP 406 and code -1 (probed 2026-10-09). The
        // others accept the cookie alone.
        const metrics = async (path, spec) => {
            try {
                return await call(path, spec);
            } catch (err) {
                if (transport === 'http' && err?.code === 'PLATFORM_ERROR' && err.httpStatus === 406) {
                    err.message = `${err.message} (HTTP 406): the key-data endpoints enforce the XYS signature, whose x3 only the page's window.mnsv2 can make — an unsigned request from this process is refused`;
                    err.hint = 'Use the page transport (the default) for --view metrics or all; --view todos, advice and messages are accepted over --transport http.';
                }
                throw err;
            }
        };
        const problems = [];
        const result = { site: site.id, view };

        if (wantsMetrics) {
            const spec = PERIODS[period];
            const data = await metrics(metricPath(period), { method: 'POST', body: metricBody(period) });
            const m = { period, label: spec.label, dateType: spec.dateType };
            if (period === 'now') {
                const r = readRealtime(data, { now: now });
                Object.assign(m, {
                    asOf: r.clock.time, date: r.clock.date, hidden: r.hidden, lastHour: r.lastHour, cards: r.cards, ...(r.extraFields.length ? { extraFields: r.extraFields } : {}),
                    ...(opts.trend ? { series: { today: hourlySeries(r.current), yesterday: hourlySeries(r.compared) } } : {}), checks: r.checks,
                });
                problems.push(...r.problems);
                if (opts['check-yesterday']) {
                    const one = readPeriod(await metrics(PATHS.period, { method: 'POST', body: metricBody('1') }), { period: '1', now: now });
                    const cmp = compareYesterday(r, one);
                    if (cmp) {
                        m.checks.yesterdayAgainstOneDayView = { date: cmp.date, compared: cmp.compared, agree: cmp.agree, rows: cmp.rows };
                        problems.push(...cmp.problems);
                    } else {
                        m.checks.yesterdayAgainstOneDayView = { agree: false, reason: 'yesterday\'s hourly series is not a full day' };
                    }
                    problems.push(...one.problems);
                }
            } else {
                const r = readPeriod(data, { period, now: now });
                Object.assign(m, {
                    statisticsDate: r.statisticsDate, window: { ...r.window, timezone: 'Asia/Shanghai' }, hidden: r.hidden, cards: r.cards, ...(r.extraFields.length ? { extraFields: r.extraFields } : {}),
                    ...(opts.trend ? { series: { dailyPayGmv: r.trend } } : {}), checks: r.checks,
                });
                problems.push(...r.problems);
            }
            result.metrics = m;
        }

        if (view === 'all' || view === 'todos') {
            const r = readTodos(await call(PATHS.todos, { query: TODO_QUERY }));
            result.todos = r;
        }
        if (view === 'all' || view === 'advice') {
            result.advice = readAdvice(await call(PATHS.advice, { method: 'POST' }));
        }
        if (view === 'all' || view === 'messages') {
            const messages = readGroupMessages(await call(PATHS.groups, { method: 'POST', body: GROUPS_BODY }));
            const platformUnread = readUnreadCount(await call(PATHS.unread));
            const c = messageChecks({ messages, unread: platformUnread });
            problems.push(...c.problems);
            result.messages = { groups: messages.groups, shownUnread: messages.unread, platformUnread, checks: c.checks, withheld: messages.withheld };
        }

        result.problems = problems;
        result.complete = problems.length === 0;
        result.units = {
            money: 'yuan, as the cards are typed by the page (money); the 30-day daily series and the 近N日 card agree to the fen',
            counts: 'as each card says: orders, visits (clicks), people (distinct); a unit marked inferred comes from the field\'s name only',
            times: 'Beijing time; asOf is this process\'s clock at the request (the platform does not state when the realtime numbers are as of), the statistics date is the platform\'s',
        };
        result.notes = [
            'each card carries the page\'s own definition (its tooltip); a card the page does not print has no definition and its unit is an inference',
            'the realtime series are running totals of the day: a card equals the latest hour of its row; yesterday\'s last hour is yesterday\'s whole day',
            '待办 counts are the numbers in the card titles; 待发货 and 待售后 were held to the order and after-sale pages they lead to when this was validated',
            'the advice items are the platform\'s suggestions, not findings of this tool; a shop-level item\'s id (the seller id) is not returned',
        ];
        return { result, sensitive: false };
    });
}

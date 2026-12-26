// `settle-bills`: 资金 / 结算账单 (/app-finance/bill/settle/{detail,daily,monthly}, /bill/to-settle; the old menu entry /ark/finance/settle lands on /monthly; frontend
// `biz-finance`, src/ark/finance.mjs). Read only: the 结算明细 (已结算, by settle time — the page's default tab), the 待结算 orders (by order time) with what is still to be
// settled, the 日账单 and the 月度汇总单 (by settle time, each with its fee items). No bill is exported, no file is downloaded, no invoice is applied for.

import { XhsError, usageError } from '../errors.mjs';
import { addDays, addMonths, checkDate, todayInShanghai } from '../dates.mjs';
import { checkFieldFilter, filterEntry, settle, unverifiedRow } from '../filter-report.mjs';
import {
    FINANCE_APP, PATHS, PERIOD_TYPES, dailyWindow, dayWindow, monthlyWindow, periodBody, readPageConfig, readPeriodBills, readPreIncome, readSettleList, readStoreInfo, settleBody,
} from '../ark/finance.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = { settled: '已结算（结算明细）', pending: '待结算', daily: '日账单', monthly: '月度汇总单' };
/** What each detail view asks the platform for, and the row field that shows it. */
const VIEW_RULES = Object.freeze({
    settled: { status: 'SUCCESS', time: 'SETTLE_TIME' },
    pending: { status: 'INIT', time: 'ORDER_CREATE_TIME', newestFirst: true },
});
export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, full: { type: 'boolean' }, raw: { type: 'boolean' } };

export const help = `xhs settle-bills — 资金 / 结算账单 (read only)

  --view <v>           settled (default: 结算明细, by settle time) | pending (待结算, by order time, with what is still to be settled) |
                       daily (日账单, by settle time) | monthly (月度汇总单, by settle time; the old menu entry 结算账单 /ark/finance/settle opens it)
  --from / --to        settled, pending: YYYY-MM-DD, whole days (default: the page's own — from this moment one calendar month back to now, to the second)
                       daily: YYYY-MM-DD, up to yesterday (default: the page's own — yesterday and the month before it)
                       monthly: YYYY-MM, up to this month (default: the page's own — last month and the nine before it)
  --full               settled, pending: also each row's goods image
  --raw                also the seller id (each row of settled / pending), the shop's and company's names, credit code, company id and file link (daily, monthly)
                       — marks the result sensitive
${PAGING_HELP.replace('(default 20)', '(default 10, as the page)')}${PAGE_HELP}
结算明细 / 待结算: each money column is given in 元 with the page's sign (a refund's income, an expense negative) and its 分 beside it (<code>__fen, the platform's
unsigned value); they must agree. Each row is held to how it adds up: income = in + out (out carries the other sign); in = goods + freight + platform and
government subsidies; out = commissions + the installment fee. The rows are held to what was asked: the settle status of the view, the window (settle time, or
order time for 待结算), and — for 待结算 — newest order first. The page itself says the 结算明细 is not the account's full ledger (xhs funds has the 动账明细).
日账单 / 月度汇总单: the totals in 元; each fee item in 元 with its 分, both signed. Each bill is held to: change = income + outcome; balance after = before + change;
the fee items add up to the change; income = the positive items, outcome = the negative ones; count = settled + other orders. Rows are held to the period type and
the window. Nothing is exported or downloaded.
`;

/** Beijing date and time "YYYY-MM-DD HH:MM:SS". */
const beijing = (d) => new Date(d.getTime() + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The window of the view, as the page's form sends it (its defaults when neither end is given), checked before anything is sent. */
function viewWindow(view, opts, now) {
    const today = todayInShanghai(now);
    if (view === 'daily') {
        const yesterday = addDays(today, -1);
        const to = opts.to ?? yesterday;
        checkDate('--to', to);
        // the page's default: yesterday, and the day one calendar month before today minus one (its config: monthRange 1, unit date, offset 1)
        const from = opts.from ?? addDays(addMonths(addDays(to, 1), -1), -1);
        checkDate('--from', from);
        if (to > yesterday) throw usageError(`--to ${to} is after yesterday (${yesterday}): the page offers no later day — a day's bill exists once the day is over`);
        if (to < from) throw usageError('--to is before --from');
        return { from, to, ...dailyWindow(from, to) };
    }
    if (view === 'monthly') {
        const thisMonth = today.slice(0, 7);
        const to = opts.to ?? addMonths(today, -1).slice(0, 7);
        // the page's default: last month and the nine before it (monthRange 9, unit month, offset 1)
        const from = opts.from ?? addMonths(`${to}-01`, -9).slice(0, 7);
        for (const [name, v] of [['--from', from], ['--to', to]]) if (!MONTH.test(v)) throw usageError(`${name} must be a month YYYY-MM for --view monthly (got "${v}")`);
        if (to > thisMonth) throw usageError(`--to ${to} is after this month (${thisMonth}): the page offers no later month`);
        if (to < from) throw usageError('--to is before --from');
        return { from, to, ...monthlyWindow(from, to) };
    }
    if (opts.from === undefined && opts.to === undefined) {
        // the page's own default (its filter config: monthRange 1, unit second): now, and the same moment one calendar month back (a month end is clamped, as dayjs does)
        const at = beijing(now);
        return { startTime: `${addMonths(at.slice(0, 10), -1)}${at.slice(10)}`, endTime: at };
    }
    const to = opts.to ?? today;
    const from = opts.from ?? addMonths(to, -1);
    checkDate('--from', from);
    checkDate('--to', to);
    if (to < from) throw usageError('--to is before --from');
    return dayWindow(from, to);
}

export async function run(opts, ctx) {
    const view = String(opts.view ?? 'settled');
    if (!Object.hasOwn(VIEWS, view)) throw usageError(`--view must be one of ${Object.keys(VIEWS).join(' | ')} (got "${view}")`);
    const period = Object.hasOwn(PERIOD_TYPES, view);
    if (period && opts.full) throw usageError('--full is for --view settled or pending (the goods image of each row)');
    const now = ctx.now ? ctx.now() : new Date();
    const range = viewWindow(view, opts, now);
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 100 });
    const raw = Boolean(opts.raw);
    const full = Boolean(opts.full);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const post = async (path, body) => (await readPlatform(t, req(site, path, { method: 'POST', body }), { timeoutMs, app: FINANCE_APP })).data;
        const store = readStoreInfo(await post(PATHS.storeInfo, { transform: false }));
        const window = { startTime: range.startTime, endTime: range.endTime, timezone: 'Asia/Shanghai', by: view === 'pending' ? 'order create time' : 'settle time' };
        if (period) return periodResult({ view, range, window, store, post, pageSize, maxPages, raw, ctx, site });
        const columns = readPageConfig(await post(PATHS.pageConfig, {}));
        const pages = [];
        const r = await readPages({
            name: VIEWS[view], pageSize, maxPages, rowKey: (row) => `${row.SETTLE_NO}|${row.PACKAGE_ID}|${row.AFTER_SALE_ID}|${row.TRANS_TYPE}`,
            readPage: async (page) => { const x = readSettleList(await post(PATHS.settleList, settleBody(view, { ...range, page, size: pageSize })), { raw, full }); pages.push(x); return { list: x.rows, total: x.total }; },
        });
        noteIncomplete(ctx, VIEWS[view], r);
        const pending = view === 'pending' ? readPreIncome(await post(PATHS.preIncome, settleBody(view, { ...range, page: 1, size: pageSize }))) : null;
        const problems = [...pages.flatMap((x) => x.problems), ...(pending?.problems ?? [])];
        const filtersChecked = billFilters(r.rows, view, range, problems);
        if (raw) rawWarning(ctx, 'each settlement row\'s seller id');
        return {
            result: {
                site: site.id, view, label: VIEWS[view], window,
                unit: { money: 'each money column in 元 (signed as the page shows it) with its 分 beside it (<code>__fen, unsigned)' },
                store, columns,
                ...(pending ? { toBeSettled: (({ problems: _, ...p }) => p)(pending) } : {}),
                rows: r.rows, total: r.total, read: r.read, complete: r.complete && problems.length === 0,
                checks: { units: add(pages, 'units'), income: add(pages, 'income'), in: add(pages, 'in'), out: add(pages, 'out') }, filtersChecked,
                ...(raw ? {} : { withheld: ['SELLER_ID'] }), ...(full ? {} : { omitted: ['GOODS_IMAGE'] }),
                problems, notes: [...new Set(pages.flatMap((x) => x.notes))],
            },
            sensitive: raw,
        };
    });
}

const add = (pages, k) => pages.reduce((a, x) => ({ checked: a.checked + x.checks[k].checked, agree: a.agree + x.checks[k].agree }), { checked: 0, agree: 0 });

/** 日账单 / 月度汇总单: the bills of the window, each held to its own sums, and the rows held to the period type and the window. */
async function periodResult({ view, range, window, store, post, pageSize, maxPages, raw, ctx, site }) {
    const pages = [];
    const r = await readPages({
        name: VIEWS[view], pageSize, maxPages, rowKey: (row) => `${row.periodSettleNo}|${row.statementNo}|${row.startTime}`,
        readPage: async (page) => { const x = readPeriodBills(await post(PATHS.periodList, periodBody(view, { ...range, page, size: pageSize })), { raw }); pages.push(x); return { list: x.rows, total: x.total }; },
    });
    noteIncomplete(ctx, VIEWS[view], r);
    const problems = pages.flatMap((x) => x.problems);
    const type = PERIOD_TYPES[view];
    const kind = checkFieldFilter(r.rows, { filter: 'periodType', asked: type, rule: `the bill's periodType is ${type}`, field: 'periodType', holds: (v) => v === type, describe: `periodType = ${type}` });
    const e = filterEntry('window', `${range.startTime}..${range.endTime}`, 'the bill\'s period lies within the window: its start on or after the window\'s, its end on or before the window\'s end');
    for (const row of r.rows) {
        const [start, end] = [String(row.startTime ?? '').slice(0, 10), String(row.endTime ?? '').slice(0, 10)];
        if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) { unverifiedRow(e, 'field_missing', 'the bill\'s startTime or endTime is not a date'); continue; }
        if (start < range.startTime.slice(0, 10) || end > range.endTime.slice(0, 10)) {
            throw new XhsError('SCHEMA_MISMATCH', `the ${VIEWS[view]} returned a bill of ${start}..${end}, outside ${range.startTime}..${range.endTime}: the platform did not apply the window`, { hint: 'Nothing was returned.' });
        }
        e.rows_checked += 1;
    }
    const withheld = [...new Set(pages.flatMap((x) => x.withheld))].sort();
    if (raw) rawWarning(ctx, 'the shop\'s and company\'s names, credit code, company id, seller id and file link of each bill');
    return {
        result: {
            site: site.id, view, label: VIEWS[view], window: { ...window, from: range.from, to: range.to, end: 'exclusive (the page sends the day / month after the last at 00:00:00)' },
            unit: { money: '元 (text, as on the page); each fee item in 元 with its 分 (both signed)' },
            store, rows: r.rows, total: r.total, read: r.read, complete: r.complete && problems.length === 0,
            checks: Object.fromEntries(['units', 'change', 'balance', 'fees', 'income', 'outcome', 'counts'].map((k) => [k, add(pages, k)])), filtersChecked: [kind, settle(e, r.rows.length)],
            missing: pages.flatMap((x) => x.missing), ...(withheld.length ? { withheld } : {}), problems,
            notes: [
                'a bill covers startTime up to endTime (exclusive): a daily bill is the day of its startTime, and its billDate is its end',
                'consecutive bills are not held to chain: the balance also moves between bills (an advertising recharge, for one, is in the 动账明细 and in no bill) — 3 of 8 daily bills chained on the account checked',
                'totalCommissionAmount is not a fee item and is not held to the sums',
            ],
        },
        sensitive: raw,
    };
}

/**
 * What the view asked, held to its rows: the settle status (SETTLE_STATUS echoes it), the window (the settle time, or the order time for 待结算: a row outside it means the
 * platform did not apply it — an error, not a shorter list) and, for 待结算, newest order first (a row out of order is a problem: the request asks ORDER_CREATE_TIME DESC).
 */
function billFilters(rows, view, { startTime, endTime }, problems) {
    const rule = VIEW_RULES[view];
    const status = checkFieldFilter(rows, { filter: 'settleStatus', asked: rule.status, rule: `the row's SETTLE_STATUS is ${rule.status}`, field: 'SETTLE_STATUS', holds: (v) => v === rule.status, describe: `SETTLE_STATUS = ${rule.status}` });
    const e = filterEntry('window', `${startTime}..${endTime}`, `the row's ${rule.time} is within the window (Beijing time, both ends included)`);
    for (const row of rows) {
        const at = row[rule.time];
        if (typeof at !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(at)) { unverifiedRow(e, 'field_missing', `${rule.time} is not a date and time`); continue; }
        if (at < startTime || at > endTime) throw new XhsError('SCHEMA_MISMATCH', `the 结算账单 returned a row whose ${rule.time} is ${at}, outside ${startTime}..${endTime}: the platform did not apply the window`, { hint: 'Nothing was returned.' });
        e.rows_checked += 1;
    }
    if (rule.newestFirst) {
        for (let i = 0; i + 1 < rows.length; i += 1) {
            const [a, b] = [rows[i][rule.time], rows[i + 1][rule.time]];
            if (typeof a === 'string' && typeof b === 'string' && a < b) { problems.push(`row ${i} (${rule.time} ${a}) is older than row ${i + 1} (${b}): the rows are not newest first`); break; }
        }
    }
    return [status, settle(e, rows.length)];
}

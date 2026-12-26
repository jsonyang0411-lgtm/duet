// `funds`: 资金 / 货款资金 (/app-merchant/third-settle → /account; frontend `ark-app-merchant`, src/ark/finance.mjs). Read only: the balances of the shop account and of the
// 支付宝 / 微信 settle accounts, the after-sale frozen amount, the 动账明细; --view withdrawals (提现记录) and --view frozen (冻结记录). No withdrawal, recharge, card binding
// or export is ever sent; the payee identity of the settle accounts and the records' seller and account ids only with --raw.

import { XhsError, usageError } from '../errors.mjs';
import { checkDate } from '../dates.mjs';
import { checkFieldFilter, filterEntry, settle, unverifiedRow } from '../filter-report.mjs';
import { DIRECTIONS, FUNDS_APP, PATHS, TRADE_TYPES, WITHDRAW_STATUSES, readAfterSaleFrozen, readAggregate, readRecords, readUnseenList, recordChain, recordsBody } from '../ark/finance.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, listOption, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

const VIEWS = ['account', 'withdrawals', 'frozen'];
export const options = {
    ...PAGE_OPTIONS, ...PAGING_OPTIONS, view: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, type: { type: 'list' }, direction: { type: 'string' },
    'business-no': { type: 'string' }, status: { type: 'string' }, 'after-sale': { type: 'boolean' }, raw: { type: 'boolean' },
};

export const help = `xhs funds — 资金 / 货款资金 (read only)

  --view <v>           account (default: balances + 动账明细) | withdrawals (提现记录) | frozen (冻结记录)
  --from / --to        YYYY-MM-DD: the window of the records (the page's own default: none — every record)
  --type <t,t>         动账明细 trade types: ${Object.entries(TRADE_TYPES).map(([k, v]) => `${k} (${v})`).join(', ')}
  --direction <d>      动账明细 资金流向: IN (收入) | OUT (支出)
  --business-no <n>    动账明细 业务编号 (an order / package number)
  --status <s>         提现记录 status: ${Object.entries(WITHDRAW_STATUSES).map(([k, v]) => `${k} (${v})`).join(', ')}
  --after-sale         冻结记录: the after-sale frozen records instead of the account's
  --raw                also the payee identity of the 支付宝 / 微信 accounts (name, bank account number, branch), the records' seller and account ids, and
                       the rows of the lists never seen with a row (提现, 冻结) — marks the result sensitive
${PAGING_HELP.replace('(default 20)', '(default 10, as the page)')}${PAGE_HELP}
Amounts are 元 (the page's text, two decimals); the after-sale frozen amount comes as 分 and is given in both (it equals the account's refundFrozenAmount).
Checks: frozen = refund-frozen + logistics-frozen; total = available + frozen while nothing is being withdrawn; the 动账明细 rows come newest first and chain (each
balance is the older row's balance plus its income minus its outcome); the newest unfiltered row's balance is the account's total. Filters are checked on the rows.
Nothing is withdrawn, recharged, bound or exported.
`;

/** --from / --to: whole days. */
function window(opts) {
    if (opts.from !== undefined) checkDate('--from', opts.from);
    if (opts.to !== undefined) checkDate('--to', opts.to);
    if (opts.from && opts.to && opts.to < opts.from) throw usageError('--to is before --from');
    return { from: opts.from, to: opts.to };
}

export async function run(opts, ctx) {
    const view = String(opts.view ?? 'account');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    const { from, to } = window(opts);
    const types = listOption(opts.type);
    for (const t of types) if (!Object.hasOwn(TRADE_TYPES, t)) throw usageError(`--type ${t} is not a trade type of the page (${Object.keys(TRADE_TYPES).join(', ')})`);
    if (opts.direction !== undefined && !Object.hasOwn(DIRECTIONS, opts.direction)) throw usageError(`--direction must be IN or OUT (got "${opts.direction}")`);
    if (opts.status !== undefined && !Object.hasOwn(WITHDRAW_STATUSES, opts.status)) throw usageError(`--status must be one of ${Object.keys(WITHDRAW_STATUSES).join(', ')}`);
    if (view !== 'account' && (types.length || opts.direction !== undefined || opts['business-no'] !== undefined)) throw usageError('--type, --direction and --business-no filter the 动账明细 (--view account)');
    if (view !== 'withdrawals' && opts.status !== undefined) throw usageError('--status filters the 提现记录 (--view withdrawals)');
    if (view !== 'frozen' && opts['after-sale']) throw usageError('--after-sale is for --view frozen');
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 100 });
    const raw = Boolean(opts.raw);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = async (path, { query, body, method } = {}) => (await readPlatform(t, req(site, path, { method, query, body }), { timeoutMs, app: FUNDS_APP })).data;
        if (view !== 'account') {
            const path = view === 'withdrawals' ? PATHS.withdrawals : opts['after-sale'] ? PATHS.afterSaleFrozenRecords : PATHS.frozen;
            const what = view === 'withdrawals' ? '提现记录' : opts['after-sale'] ? '售后冻结记录' : '冻结记录';
            const query = (page) => {
                const timed = opts['after-sale'] ? { ...(from ? { startTime: `${from} 00:00:00` } : {}), ...(to ? { endTime: `${to} 23:59:59` } : {}) } : { ...(from ? { startTime: from } : {}), ...(to ? { endTime: to } : {}) };
                return { ...timed, ...(opts.status ? { status: opts.status } : {}), pageNum: page, pageSize, ...(view === 'withdrawals' ? { sourceTypes: 'STATEMENT' } : {}) };
            };
            const lists = [];
            const r = await readPages({ name: what, pageSize, maxPages, readPage: async (page) => { const l = readUnseenList(await read(path, { query: query(page) }), what, { raw }); lists.push(l); return { list: l.rows ?? Array(l.read).fill(null), total: l.total }; } });
            noteIncomplete(ctx, what, r);
            const rows = raw ? r.rows : null;
            if (raw && r.rows.length) rawWarning(ctx, `the ${what} rows as the platform sends them (never seen before; a withdrawal names the receiving bank account)`);
            return {
                result: { site: site.id, view, label: what, total: r.total, read: r.read, complete: r.complete, problems: r.problems, rows, ...(rows === null && r.read ? { withheld: r.read } : {}), notes: [...new Set(lists.flatMap((l) => l.notes))] },
                sensitive: Boolean(raw && r.rows.length),
            };
        }
        const account = readAggregate(await read(PATHS.aggregate), { raw });
        const frozen = readAfterSaleFrozen(await read(PATHS.afterSaleFrozen));
        const problems = [...account.problems];
        const checks = { ...account.checks };
        if (typeof account.account.refundFrozenAmount === 'number') {
            checks.afterSaleFrozen = Math.abs(frozen.yuan - account.account.refundFrozenAmount) < 0.005;
            if (!checks.afterSaleFrozen) problems.push(`the after-sale frozen amount (${frozen.fen} 分) is not the account's refund-frozen amount (${account.account.refundFrozenAmount} 元)`);
        }
        const filtered = Boolean(from || to || types.length || opts.direction || opts['business-no']);
        const pages = [];
        const r = await readPages({
            name: '动账明细', pageSize, maxPages, rowKey: (row) => `${row.tradeNo}|${row.createdTime}|${row.balanceAmount}`,
            readPage: async (page) => {
                const body = recordsBody({ page, size: pageSize, from, to, types, direction: opts.direction, businessNo: opts['business-no'] });
                const x = readRecords(await read(PATHS.records, { method: 'POST', body }), { raw });
                pages.push(x);
                return { list: x.rows, total: x.total };
            },
        });
        noteIncomplete(ctx, '动账明细', r);
        problems.push(...pages.flatMap((x) => x.problems));
        const gapped = Boolean(types.length || opts.direction || opts['business-no']);
        const chain = recordChain(r.rows, { consecutive: !gapped });
        problems.push(...chain.problems);
        if (!filtered && r.rows.length && typeof account.account.totalAmount === 'number') {
            checks.latestBalance = Math.abs(r.rows[0].balanceAmount - account.account.totalAmount) < 0.005;
            if (!checks.latestBalance) problems.push('the newest record\'s balance is not the account\'s total (a settlement may have landed between the two requests: read again)');
        }
        const filtersChecked = recordFilters(r.rows, { from, to, types, direction: opts.direction, businessNo: opts['business-no'] });
        if (raw) rawWarning(ctx, 'the payee identity of the 支付宝 / 微信 settle accounts and the records\' seller and account ids');
        return {
            result: {
                site: site.id, view, unit: account.unit, account: account.account, totals: account.totals, thirdParty: account.thirdParty, shown: account.shown, statementPeriod: account.statementPeriod,
                afterSaleFrozen: { ...frozen, unit: '分 (the page divides it by 100)' },
                records: {
                    total: r.total, read: r.read, complete: r.complete, rows: r.rows, chain: chain.chain,
                    ...(gapped ? { chainNote: 'not asked: a type, direction or business-number filter leaves gaps between the rows, so a balance need not follow from the next row' } : {}),
                },
                checks, filtersChecked, missing: account.missing, withheld: account.withheld, problems, complete: problems.length === 0 && r.complete,
                notes: [...account.notes, 'the 动账明细 is not every movement the bank sees: the page itself says 结算明细 are not the account\'s full ledger (充值 / 提现 are here, 结算账单 has its own list)'],
            },
            sensitive: raw,
        };
    });
}

/** What each 动账明细 filter came to on the rows: the trade type and the business number are echoed by the rows; the direction shows as an income or an outcome; the window as the time. */
function recordFilters(rows, { from, to, types, direction, businessNo }) {
    const out = [];
    if (types.length) out.push(checkFieldFilter(rows, { filter: 'type', asked: types.join(','), rule: 'the row\'s type is one of those asked', field: 'type', holds: (v) => types.includes(v), describe: `type in ${types.join(',')}` }));
    if (businessNo) out.push(checkFieldFilter(rows, { filter: 'business-no', asked: businessNo, rule: 'the row\'s businessNo is the number asked', field: 'businessNo', holds: (v) => v === businessNo, describe: `businessNo = ${businessNo}` }));
    if (direction) {
        const e = filterEntry('direction', direction, direction === 'IN' ? 'the row has an income and no outcome' : 'the row has an outcome and no income');
        for (const row of rows) {
            const income = typeof row.incomeAmount === 'number';
            const outcome = typeof row.outcomeAmount === 'number';
            if (income === outcome) { unverifiedRow(e, 'field_missing', 'the row has both an income and an outcome, or neither'); continue; }
            if ((direction === 'IN') !== income) throw new XhsError('SCHEMA_MISMATCH', `the 动账明细 returned ${income ? 'an income' : 'an outcome'} row for --direction ${direction}: the platform did not apply it`, { hint: 'Nothing was returned.' });
            e.rows_checked += 1;
        }
        out.push(settle(e, rows.length));
    }
    if (from || to) {
        const e = filterEntry('window', `${from ?? '…'}..${to ?? '…'}`, 'the row\'s createdTime falls on a day of the window (Beijing)');
        for (const row of rows) {
            const day = String(row.createdTime ?? '').slice(0, 10);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) { unverifiedRow(e, 'field_missing', 'createdTime is not a date'); continue; }
            if ((from && day < from) || (to && day > to)) throw new XhsError('SCHEMA_MISMATCH', `the 动账明细 returned a row of ${day}, outside the window asked: the platform did not apply it`, { hint: 'Nothing was returned.' });
            e.rows_checked += 1;
        }
        out.push(settle(e, rows.length));
    }
    return out;
}

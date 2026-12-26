// `deposit`: 资金 / 店铺保证金 (/app-finance/deposit; frontend `biz-finance`, src/ark/finance.mjs). Read only: the deposit account (its amounts, parts and state) and its records.
// No recharge or withdrawal is sent, and the withdraw check (it answers the bank account) is never asked; the records' receipt links only with --raw.

import { usageError } from '../errors.mjs';
import { addMonths, checkDate, todayInShanghai } from '../dates.mjs';
import { FINANCE_APP, PATHS, depositChain, depositRecordsQuery, readDepositAccount, readDepositRecords } from '../ark/finance.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_HELP, PAGING_OPTIONS, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, from: { type: 'string' }, to: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs deposit — 资金 / 店铺保证金 (read only)

  --from / --to        YYYY-MM-DD: the window of the records (default: the page's own — the six months up to today)
  --raw                also the records' receipt links — marks the result sensitive
${PAGING_HELP.replace('(default 20)', '(default 10, as the page)')}${PAGE_HELP}
Amounts are 元: the account's as text, the records' as numbers (the newest record's balance after the change is the account's balance). Checks: balance =
available + frozen; standard = category deposit + risk deposit; the parts add up to the standard; each record's balance after = before + income − outcome, and
the records chain newest first. Nothing is recharged or withdrawn.
`;

export async function run(opts, ctx) {
    const now = ctx.now ? ctx.now() : new Date();
    const today = todayInShanghai(now);
    const from = opts.from ?? addMonths(today, -6);
    const to = opts.to ?? today;
    checkDate('--from', from);
    checkDate('--to', to);
    if (to < from) throw usageError('--to is before --from');
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: 10, maxSize: 100 });
    const raw = Boolean(opts.raw);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = async (path, query) => (await readPlatform(t, req(site, path, { query }), { timeoutMs, app: FINANCE_APP })).data;
        const account = readDepositAccount(await read(PATHS.depositAccount));
        const pages = [];
        const r = await readPages({
            name: '保证金记录', pageSize, maxPages, rowKey: (row) => `${row.tradeNo}|${row.dateTime}|${row.balanceAfterChange}`,
            readPage: async (page) => { const x = readDepositRecords(await read(PATHS.depositRecords, depositRecordsQuery({ from, to, page, size: pageSize })), { raw }); pages.push(x); return { list: x.rows, total: x.total }; },
        });
        noteIncomplete(ctx, '保证金记录', r);
        const chain = depositChain(r.rows);
        const problems = [...account.problems, ...pages.flatMap((x) => x.problems), ...chain.problems];
        const checks = { ...account.checks };
        if (r.rows.length && to >= today && typeof account.balanceAmount === 'number') {
            checks.latestBalance = Math.abs(r.rows[0].balanceAfterChange - account.balanceAmount) < 0.005;
            if (!checks.latestBalance) problems.push('the newest record\'s balance after the change is not the account\'s balance');
        }
        if (raw) rawWarning(ctx, 'the deposit records\' receipt links');
        const { problems: _p, checks: _c, ...accountOut } = account;
        return {
            result: {
                site: site.id, window: { from, to, timezone: 'Asia/Shanghai' }, account: accountOut,
                records: {
                    total: r.total, read: r.read, complete: r.complete, rows: r.rows, ...(raw ? {} : { withheld: ['receiptUrl', 'receiptPicUrl'] }),
                    ownBalance: { checked: pages.reduce((a, x) => a + x.checks.ownBalance.checked, 0), agree: pages.reduce((a, x) => a + x.checks.ownBalance.agree, 0) }, chain: chain.chain,
                },
                checks, problems, complete: problems.length === 0 && r.complete,
            },
            sensitive: raw,
        };
    });
}

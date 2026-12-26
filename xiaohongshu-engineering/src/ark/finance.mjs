// 资金 (finance), read only: 货款资金 (/app-merchant/third-settle → /account, frontend `ark-app-merchant`, md5), 店铺保证金 and 结算账单 (/app-finance/deposit, /app-finance/bill/settle,
// /bill/to-settle, frontend `biz-finance`, XYS 4.3.1). Pure: the requests the pages send (captured 2026-10-08, or — for the lists a tab click opens — built as the page code builds
// them) and a strict reading of each answer, with the amounts' units established by two sources each:
//
//   货款资金   amounts are 元 as text ("123.45"): the page labels them (元), and the after-sale frozen amount — the one figure the page divides by 100 (getAfterSaleFrozenAmount,
//             an integer of 分) — equals the account's refundFrozenAmount; the latest record's balance is the account's total and consecutive records chain (6 of 6).
//   保证金     the account's amounts are 元 as text, the records' are 元 as numbers (the latest record's balance after the change is the account's balance; the page shows them as
//             money without dividing).
//   结算账单   each money cell has `value` in 分 (unsigned) and `displayValue` in 元 with the sign the page shows (a refund's income, an expense negative): |displayValue| = value
//             / 100 on 110 of 110 cells; the page's columns are titled （元）. The goods paid and refunded agree with the order (actual_paid) and the after-sale (refund_fee), 元.
//   日 / 月账单 the totals are 元 as text; each fee item has `value` in 分 and `displayValue` in 元, both signed (238 of 238 agree); the page's columns are titled （元）.
//
// What is never sent: withdrawals, recharges, card binding and unbinding, exports (exportAccountRecord, export_bill), the withdraw checks (canWithdraw, depositCanWithdraw — the
// latter answers the bank account), the seller id lookup. What is never returned by default: the payee identity of the 支付宝 / 微信 accounts (account name, bank account number,
// branch, beneficiary), the seller id and internal account id of the records, the deposit receipts' links, the 结算账单 goods image; --raw (or --full for the image) returns them.

import { XhsError } from '../errors.mjs';
import { addDays, addMonths } from '../dates.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const FUNDS_APP = 'ark-app-merchant';
export const FINANCE_APP = 'biz-finance';

export const PATHS = Object.freeze({
    aggregate: '/api/suez/finance/accountforweb/getAggregateAccount',
    afterSaleFrozen: '/api/suez/finance/accountforweb/getAfterSaleFrozenAmount',
    records: '/api/suez/finance/accountforweb/listAccountRecord',
    withdrawals: '/api/suez/finance/accountforweb/paymentRecords',
    frozen: '/api/suez/finance/accountforweb/queryFrozenRecords',
    afterSaleFrozenRecords: '/api/suez/finance/accountforweb/queryAfterSaleFrozenRecords',
    depositAccount: '/api/suez/finance/accountforweb/getDepositAccount',
    depositRecords: '/api/suez/finance/accountforweb/depositRecords',
    settleList: '/api/edith/settlebill/query_settle_bill_list',
    preIncome: '/api/edith/settlebill/query_seller_pre_income',
    pageConfig: '/api/edith/settlebill/query_bill_page_config_info',
    storeInfo: '/api/edith/settlebill/query_store_info',
    periodList: '/api/edith/settlebill/query_period_settle_bill_list',
});

/** The trade types of the 动账明细 filter (page code `aS`: name → value). */
export const TRADE_TYPES = Object.freeze({
    RECHARGE: '充值', STATEMENT_IN: '结算入账', STATEMENT_REFUND: '退款', PAY_SUCCESS: '提现', BOUNCE: '提现退回', SELLER_FINE: '扣款', REFUND: '扣款退回', LOGISTIC_OUT: '物流费用结算',
    MANUAL_ADJUST_STATEMENT: '小额收款', TRANSFER_IN: '转入', TRANSFER_OUT: '转出', CUSTOMER_SERVICE_FEE: '客服费用', MESSAGE_FEE: '短信推送费', INVOICE_SEND: '发票寄送费',
    COMMISION_RETURN: '佣金返利', PPAT_OUT: '行邮税金', ADVERTISE_FEE: '广告费', EXCESS_DEDUCTION: '订单扣款', ANUAL_FRAMEWORK_REBATE: '年框返佣', CARD_PRICE_COMPENSATE: '价保补偿', OTHERS: '其他',
});
/** The 资金流向 filter (page code `aB`). */
export const DIRECTIONS = Object.freeze({ IN: '收入', OUT: '支出' });
/** The 提现记录 status filter (page code `aD`). */
export const WITHDRAW_STATUSES = Object.freeze({ WAITING_PAY: '待付款', IN_PROCESS: '处理中', PAY_SUCCESS: '付款完成', PAY_FAIL: '付款失败', PAY_RETURN: '银行退票', EX_WAITING_PAY: '异常待处理' });

// ── amounts ──

/** An amount the platform sends as 元 text ("123.45", "-0.50") or as a number: {value} | {value: null, missing} | {value: null, bad}. */
export function yuan(v) {
    if (v === null || v === undefined) return { value: null, missing: true };
    if (typeof v === 'number') return Number.isFinite(v) ? { value: v } : { value: null, bad: true };
    if (typeof v === 'string' && /^-?\d+(\.\d{1,4})?$/.test(v.trim())) return { value: Number(v.trim()) };
    if (typeof v === 'string' && v.trim() === '') return { value: null, missing: true };
    return { value: null, bad: true };
}
const near = (a, b) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.005;
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

/** Read the named amount fields of an object strictly: every one present (null allowed: missing, counted), each a number or 元 text. */
function amounts(obj, fields, what, problems, missing) {
    const out = {};
    for (const f of fields) {
        if (!(f in obj)) throw changed(`${what} has no ${f}; a missing amount is not zero`);
        const a = yuan(obj[f]);
        if (a.bad) problems.push(`${what}.${f} is neither an amount nor missing (${JSON.stringify(obj[f])?.slice(0, 20)})`);
        if (a.missing) missing.push(`${what}.${f}`);
        out[f] = a.value;
    }
    return out;
}

// ── 货款资金 ──

/** What the 支付宝 / 微信 settle accounts carry that identifies the payee: never returned without --raw. */
export const PAYEE_FIELDS = Object.freeze(['accountName', 'bankAccountNo', 'bankBranchName', 'beneficiaryInfo', 'applyId', 'accountPlaceholder']);
const ACCOUNT_AMOUNTS = ['totalAmount', 'avilableAmount', 'frozenAmount', 'refundFrozenAmount', 'logisticsFrozenAmount', 'withdrawingAmount', 'lastDayIncomeAmount'];
const THIRD_AMOUNTS = ['canWithdrawAmount', 'frozenAmount', 'withdrawingAmount', 'lastDayIncomeAmount'];
const TOTALS = ['totalAvailableAmount', 'totalFrozenAmount', 'totalLastDayIncomeAmount', 'totalWithdrawingAmount', 'arrearsAmount'];

/**
 * The 货款资金 overview (getAggregateAccount): the shop balance account (店铺余额: accountVo; the platform spells 可用 `avilableAmount`), the 支付宝 and 微信 settle accounts (their
 * amounts and state; the payee identity only with --raw) and the totals across them. The 保证金 summary it also carries (depositAccountVo) is left to `deposit`, which reads the
 * deposit page's own request. Checks: frozen = refund-frozen + logistics-frozen; and, while nothing is being withdrawn, total = available + frozen (whether a withdrawal in
 * progress sits inside the total was not established).
 */
export function readAggregate(data, { raw = false } = {}) {
    if (!isObject(data)) throw changed('货款资金: the answer\'s data is not an object');
    if (!isObject(data.accountVo)) throw changed('货款资金: the answer has no accountVo (the 店铺余额 account)');
    const problems = [];
    const missing = [];
    const notes = [];
    const a = data.accountVo;
    const account = { exist: a.exist, area: a.area ?? null, canRecharge: a.canRecharge ?? null, canWithdraw: a.canWithdraw ?? null, ...amounts(a, ACCOUNT_AMOUNTS, 'accountVo', problems, missing) };
    for (const f of ['leftTimesOneDay', 'totalTimesOneDay', 'withdrawnTimesOneDay']) if (f in a) account[f] = a[f];
    const totals = amounts(data, TOTALS, 'the answer', problems, missing);
    const third = {};
    const withheld = [];
    for (const [name, key] of [['alipay', 'alipayAccountVo'], ['wechat', 'wechatAccountVo']]) {
        const v = data[key];
        if (v === null || v === undefined) { third[name] = null; continue; }
        if (!isObject(v)) throw changed(`货款资金: ${key} is not an object`);
        const out = {
            exist: v.exist ?? null, type: v.thirdPartyStatementAccountType ?? null, expandStatus: v.expandStatus ?? null, expandStatusDesc: v.expandStatusDesc ?? null,
            canWithdraw: v.canWithdraw ?? null, canNotWithdrawReason: v.canNotWithdrawReason ?? null, ...amounts(v, THIRD_AMOUNTS, key, problems, missing),
        };
        for (const f of PAYEE_FIELDS) if (f in v) { if (raw) out[f] = v[f]; else withheld.push(`${name}.${f}`); }
        third[name] = out;
    }
    const shown = { alipay: data.showAlipayFlag ?? null, wechat: data.showWeiXinFlag ?? null };
    const checks = {};
    if ([account.frozenAmount, account.refundFrozenAmount, account.logisticsFrozenAmount].every((x) => typeof x === 'number')) {
        checks.frozenParts = near(account.frozenAmount, account.refundFrozenAmount + account.logisticsFrozenAmount);
        if (!checks.frozenParts) problems.push('the frozen amount is not the refund-frozen plus the logistics-frozen amount');
    }
    if (account.withdrawingAmount === 0 && [account.totalAmount, account.avilableAmount, account.frozenAmount].every((x) => typeof x === 'number')) {
        checks.totalParts = near(account.totalAmount, account.avilableAmount + account.frozenAmount);
        if (!checks.totalParts) problems.push('the total is not the available plus the frozen amount (nothing is being withdrawn)');
    } else notes.push('total = available + frozen is checked only while nothing is being withdrawn: whether a withdrawal in progress sits inside the total was not established');
    if (withheld.length) notes.push(`the payee identity of the settle accounts is withheld (${withheld.join(', ')}): --raw returns it and marks the result sensitive`);
    return { unit: { amounts: 'yuan', label: '元', source: 'the page labels them (元); the after-sale frozen amount (分, divided by 100 by the page) equals refundFrozenAmount' }, account, totals, thirdParty: third, shown, statementPeriod: data.statementPeriod ?? null, checks, missing, withheld, problems, notes };
}

/** The after-sale frozen amount: an integer of 分 (the page divides it by 100). */
export function readAfterSaleFrozen(data) {
    if (!isObject(data) || !Number.isInteger(data.afterSaleFrozenAmount)) throw changed('售后冻结金额: the answer has no integer afterSaleFrozenAmount (分)');
    return { fen: data.afterSaleFrozenAmount, yuan: data.afterSaleFrozenAmount / 100, currency: data.currency ?? null };
}

/** A paged answer {list, total, pageNum, pageSize, totalPage}: `list` must be a list — or null with a total of 0 (the after-sale frozen records answer so). */
export function pagedList(data, what) {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    if (!Number.isInteger(data.total) || data.total < 0) throw changed(`${what}: the answer's total ${JSON.stringify(data.total)} is not a row count`);
    if (data.list === null && data.total === 0) return { list: [], total: 0, nullList: true };
    if (!Array.isArray(data.list)) throw changed(`${what}: the answer has no list; a missing list is not an empty result`);
    return { list: data.list, total: data.total };
}

/** The 动账明细 request (POST listAccountRecord): its page, and only the filters given (the page drops empty ones). Dates are YYYY-MM-DD, as the page's range picker gives. */
export function recordsBody({ page = 1, size = 10, from, to, types, direction, businessNo } = {}) {
    return {
        ...(from ? { startTime: from } : {}), ...(to ? { endTime: to } : {}), ...(direction ? { debitType: direction } : {}), ...(businessNo ? { businessNo } : {}),
        ...(types && types.length ? { types } : {}), pageNum: page, pageSize: size,
    };
}

const RECORD_FIELDS = ['createdTime', 'type', 'typeDesc', 'businessType', 'businessNo', 'tradeNo', 'remark'];

/**
 * The 动账明细 rows: when, what, the amounts (元), the balance after it. A row without its amounts' fields is a changed answer; sellerId and the internal accountId are not
 * returned. How the rows hang together is recordChain's (over every page read).
 */
export function readRecords(data, { raw = false } = {}) {
    const { list, total } = pagedList(data, '动账明细');
    const problems = [];
    const rows = list.map((r, i) => {
        if (!isObject(r)) throw changed(`动账明细 row ${i} is not an object`);
        for (const f of ['incomeAmount', 'outcomeAmount', 'balanceAmount', 'createdTime', 'type']) if (!(f in r)) throw changed(`动账明细 row ${i} has no ${f}; a missing amount is not zero`);
        const out = {};
        for (const f of RECORD_FIELDS) out[f] = r[f] ?? null;
        for (const f of ['incomeAmount', 'outcomeAmount', 'balanceAmount']) {
            const a = yuan(r[f]);
            if (a.bad) problems.push(`row ${i}: ${f} is neither an amount nor missing`);
            out[f] = a.value;
        }
        if (raw) { out.sellerId = r.sellerId ?? null; out.accountId = r.accountId ?? null; }
        return out;
    });
    return { rows, total, problems };
}

/**
 * The 动账明细 rows read (every page, in order): newest first; and — when they are consecutive, i.e. nothing but the window filtered them — each balance is the next (older)
 * row's balance plus its income minus its outcome. A type, direction or business-number filter leaves gaps between rows, so the chain is not asked of them (chain: null).
 */
export function recordChain(rows, { consecutive = true } = {}) {
    const problems = [];
    let checked = 0;
    let agree = 0;
    for (let i = 0; i + 1 < rows.length; i += 1) {
        const cur = rows[i];
        const older = rows[i + 1];
        if (String(cur.createdTime) < String(older.createdTime)) problems.push(`row ${i} is older than row ${i + 1}: the rows are not newest first`);
        if (!consecutive || ![cur.balanceAmount, older.balanceAmount].every((x) => typeof x === 'number')) continue;
        checked += 1;
        if (near(cur.balanceAmount, older.balanceAmount + (cur.incomeAmount ?? 0) - (cur.outcomeAmount ?? 0))) agree += 1;
    }
    if (agree < checked) problems.push(`${checked - agree} row(s) whose balance is not the older row's balance plus its income minus its outcome`);
    return { chain: consecutive ? { checked, agree } : null, problems };
}

/** The lists no row of which was ever seen for the account (提现记录, 冻结记录, 售后冻结记录): their total, and the rows as sent only with --raw. */
export function readUnseenList(data, what, { raw = false } = {}) {
    const { list, total, nullList } = pagedList(data, what);
    return { total, read: list.length, rows: raw ? list : null, ...(nullList ? { nullList } : {}), notes: [list.length ? `no row of ${what} was seen before: the rows are withheld (--raw returns them as sent and marks the result sensitive)` : `${what}: no record`] };
}

// ── 保证金 ──

const DEPOSIT_AMOUNTS = ['balanceAmount', 'availableAmount', 'frozenAmount', 'standardAmount', 'categoryDepositAmount', 'riskDepositAmount', 'saleDepositAmount', 'baseDueAmount'];

/** The 保证金 account (getDepositAccount): amounts (元 text), its parts (detail), state. Checks: balance = available + frozen; standard = category + risk; the parts add up to the standard. */
export function readDepositAccount(data) {
    if (!isObject(data)) throw changed('保证金: the answer\'s data is not an object');
    const problems = [];
    const missing = [];
    const amountsOut = amounts(data, DEPOSIT_AMOUNTS, '保证金', problems, missing);
    if (!Array.isArray(data.detail)) throw changed('保证金: the answer has no detail list');
    const detail = data.detail.map((d, i) => {
        if (!isObject(d) || !('amount' in d)) throw changed(`保证金 detail ${i} has no amount`);
        const a = yuan(d.amount);
        if (a.bad) problems.push(`detail ${i}: the amount is neither an amount nor missing`);
        return { amountType: d.amountType ?? null, amountTypeDesc: d.amountTypeDesc ?? null, category: d.category ?? null, amount: a.value, marginType: d.marginType ?? null };
    });
    const checks = {};
    const x = amountsOut;
    if ([x.balanceAmount, x.availableAmount, x.frozenAmount].every((v) => typeof v === 'number')) {
        checks.balanceParts = near(x.balanceAmount, x.availableAmount + x.frozenAmount);
        if (!checks.balanceParts) problems.push('the deposit balance is not the available plus the frozen amount');
    }
    if ([x.standardAmount, x.categoryDepositAmount, x.riskDepositAmount].every((v) => typeof v === 'number')) {
        checks.standardParts = near(x.standardAmount, x.categoryDepositAmount + x.riskDepositAmount);
        if (!checks.standardParts) problems.push('the deposit standard is not the category deposit plus the risk deposit');
    }
    if (detail.length && typeof x.standardAmount === 'number' && detail.every((d) => typeof d.amount === 'number')) {
        checks.detailSum = near(sum(detail.map((d) => d.amount)), x.standardAmount);
        if (!checks.detailSum) problems.push('the parts of the deposit do not add up to the standard');
    }
    return {
        unit: { amounts: 'yuan', label: '元', source: 'text with two decimals; the records\' balance (元) equals the account\'s balance' },
        exist: data.exist ?? null, status: data.status ?? null, isDepositPaidComplete: data.isDepositPaidComplete ?? null, currency: data.currency ?? null, ...amountsOut, detail, checks, missing, problems,
    };
}

/** The 保证金 records request (GET depositRecords): the window in days (YYYY-MM-DD) and the page. */
export const depositRecordsQuery = ({ from, to, page = 1, size = 10 }) => ({ startTime: from, endTime: to, pageNum: page, pageSize: size });

/**
 * The 保证金 records: each change with its amount and the balance before and after (元, numbers). Check: before + income − outcome = after on each row (how the rows chain is
 * depositChain's, over every page read). The receipt links (receiptUrl, receiptPicUrl) only with --raw.
 */
export function readDepositRecords(data, { raw = false } = {}) {
    const { list, total } = pagedList(data, '保证金记录');
    const problems = [];
    let own = 0;
    const rows = list.map((r, i) => {
        if (!isObject(r)) throw changed(`保证金记录 row ${i} is not an object`);
        for (const f of ['amount', 'balanceBeforeChange', 'balanceAfterChange', 'direction', 'dateTime']) if (!(f in r)) throw changed(`保证金记录 row ${i} has no ${f}`);
        const out = { dateTime: r.dateTime, direction: r.direction, businessNo: r.businessNo ?? null, tradeNo: r.tradeNo ?? null, summary: r.summary ?? null, currency: r.currency ?? null, receiptStatus: r.receiptStatus ?? null };
        for (const f of ['amount', 'incomeAmount', 'outcomeAmount', 'balanceBeforeChange', 'balanceAfterChange']) {
            const a = yuan(r[f]);
            if (a.bad) problems.push(`row ${i}: ${f} is neither an amount nor missing`);
            out[f] = a.value;
        }
        if (raw) { out.receiptUrl = r.receiptUrl ?? null; out.receiptPicUrl = r.receiptPicUrl ?? null; }
        if ([out.balanceBeforeChange, out.balanceAfterChange].every((v) => typeof v === 'number')) {
            if (near(out.balanceAfterChange, out.balanceBeforeChange + (out.incomeAmount ?? 0) - (out.outcomeAmount ?? 0))) own += 1;
            else problems.push(`row ${i}: the balance after is not the balance before plus the income minus the outcome`);
        }
        return out;
    });
    return { rows, total, checks: { ownBalance: { checked: rows.length, agree: own } }, ...(raw ? {} : { withheld: ['receiptUrl', 'receiptPicUrl'] }), problems };
}

/** The 保证金 records read (every page, in order): newest first, and each row's balance before is the next (older) row's balance after. */
export function depositChain(rows) {
    const problems = [];
    let agree = 0;
    for (let i = 0; i + 1 < rows.length; i += 1) {
        if (String(rows[i].dateTime) < String(rows[i + 1].dateTime)) problems.push(`row ${i} is older than row ${i + 1}: the records are not newest first`);
        if (near(rows[i].balanceBeforeChange, rows[i + 1].balanceAfterChange)) agree += 1;
        else problems.push(`row ${i}'s balance before is not row ${i + 1}'s balance after: the records do not chain`);
    }
    return { chain: { checked: Math.max(0, rows.length - 1), agree }, problems };
}

// ── 结算账单 ──

/** The money columns of a 结算账单 row (the page's display configs, type money, and the two cells that were never seen with a value). */
export const SETTLE_MONEY = Object.freeze(['SELLER_INCOME', 'TOTAL_GOODS_COMMISSION_BASE', 'TOTAL_IN_AMOUNT', 'TOTAL_GOODS_PAY_AMOUNT', 'TOTAL_FREIGHT_AMOUNT', 'TOTAL_PROMOTION', 'TOTAL_GOV_PROMOTION',
    'TOTAL_FREIGHT_PROMOTION', 'TOTAL_OUT_AMOUNT', 'TOTAL_GOODS_COMMISSION', 'TOTAL_CPS_COMMISSION', 'TOTAL_INSTALLMENT_AMOUNT', 'TOTAL_OVERSEA_SERVICE_FEE']);
const SETTLE_HIDDEN = Object.freeze({ SELLER_ID: 'raw', GOODS_IMAGE: 'full' });

/** A window of whole days (YYYY-MM-DD) as the settle pages send it: "YYYY-MM-DD 00:00:00" … "YYYY-MM-DD 23:59:59". */
export const dayWindow = (from, to) => ({ startTime: `${from} 00:00:00`, endTime: `${to} 23:59:59` });

/** The 结算账单 list request: 已结算 by settle time (the page's default tab), 待结算 by order time, newest first — the page's own bodies. */
export function settleBody(view, { startTime, endTime, page = 1, size = 10 }) {
    if (view === 'pending') return { sortBy: 'ORDER_CREATE_TIME', sortOrder: 'DESC', settleStatus: 'INIT', timeType: 'ORDER_CREATE_TIME', startTime, endTime, pageNum: page, pageSize: size };
    return { timeType: 'SETTLE_TIME', startTime, endTime, settleStatus: 'SUCCESS', pageNum: page, pageSize: size };
}

/** The 结算账单 answers carry their own success inside (settleBillBaseResponse): a "no" there is the platform's. */
function settleSuccess(data, what) {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    if (!isObject(data.settleBillBaseResponse) || typeof data.settleBillBaseResponse.success !== 'boolean') throw changed(`${what}: the answer has no settleBillBaseResponse.success`);
    if (!data.settleBillBaseResponse.success) throw new XhsError('PLATFORM_ERROR', `${what}: the platform answered settleBillBaseResponse.success false`, { hint: 'Nothing was returned for it; the outer answer was ok.' });
}

/**
 * The 结算账单 rows: each row is a list of {code, value, displayValue, name, …}. A money cell is returned as 元 with the page's sign (from displayValue) and its 分 beside it
 * (`<code>__fen`, the platform's unsigned value); the two must agree (|元| × 100 = 分). The sign is the page's: a sale's income and incomes positive and its expenses negative, a
 * refund the other way round (13 of 13 rows). Checks per row, on the 分 with the page's sign, with the terms that held on every row seen: income = in + out (out carries the
 * opposite sign); in = goods + freight + platform + government subsidies; out = platform commission + 买手 commission + installment fee. A cell without a value is missing (null),
 * not zero, in the row returned; in a sum it counts as nothing, and the sum agreeing is what shows that. A row that carries a freight subsidy or an 出海 service fee (never seen
 * with a value) is not held to the in / out sums: whether they belong in them was not established.
 */
export function readSettleList(data, { raw = false, full = false } = {}) {
    settleSuccess(data, '结算账单');
    const { list, total } = pagedList(data, '结算账单');
    const problems = [];
    let agree = 0;
    let cells = 0;
    const sums = { income: [0, 0], in: [0, 0], out: [0, 0] };
    const notSummed = [];
    const rows = list.map((r, i) => {
        if (!isObject(r) || !Array.isArray(r.settleBill)) throw changed(`结算账单 row ${i} has no settleBill cells`);
        const out = {};
        const fen = {};
        for (const c of r.settleBill) {
            if (!isObject(c) || typeof c.code !== 'string') throw changed(`结算账单 row ${i} has a cell without a code`);
            const hidden = SETTLE_HIDDEN[c.code];
            if (hidden === 'raw' && !raw) continue;
            if (hidden === 'full' && !full) continue;
            if (SETTLE_MONEY.includes(c.code)) {
                if (c.value === undefined || c.value === null) { out[c.code] = null; continue; }
                const v = Number(c.value);
                const d = Number(String(c.displayValue ?? '').replace(/[,¥\s]/g, ''));
                if (!Number.isFinite(v) || !Number.isFinite(d)) { problems.push(`row ${i}: ${c.code} is not an amount (${JSON.stringify(c.value)} / ${JSON.stringify(c.displayValue)})`); out[c.code] = null; continue; }
                cells += 1;
                if (Math.abs(Math.abs(d) * 100 - Math.abs(v)) < 0.5) agree += 1;
                else problems.push(`row ${i}: ${c.code} shows ${c.displayValue} 元 for ${c.value} 分`);
                out[c.code] = d;
                out[`${c.code}__fen`] = v;
                fen[c.code] = d < 0 ? -Math.abs(v) : Math.abs(v);
            } else {
                out[c.code] = c.value ?? null;
                if (c.displayValue !== undefined && c.displayValue !== c.value && c.code !== 'PAY_STAGE') out[`${c.code}__display`] = c.displayValue;
            }
        }
        const n = (k) => fen[k] ?? 0;
        const check = (name, got, want) => { sums[name][0] += 1; if (Math.abs(got - want) < 0.5) sums[name][1] += 1; else problems.push(`row ${i}: ${name} does not add up (${got} 分 for ${want} 分)`); };
        const unverifiedTerm = ['TOTAL_FREIGHT_PROMOTION', 'TOTAL_OVERSEA_SERVICE_FEE'].filter((k) => n(k) !== 0);
        if ('SELLER_INCOME' in fen) check('income', n('SELLER_INCOME'), n('TOTAL_IN_AMOUNT') + n('TOTAL_OUT_AMOUNT'));
        if (unverifiedTerm.length) notSummed.push(`row ${i} (${unverifiedTerm.join(', ')})`);
        else {
            if ('TOTAL_IN_AMOUNT' in fen) check('in', n('TOTAL_IN_AMOUNT'), n('TOTAL_GOODS_PAY_AMOUNT') + n('TOTAL_FREIGHT_AMOUNT') + n('TOTAL_PROMOTION') + n('TOTAL_GOV_PROMOTION'));
            if ('TOTAL_OUT_AMOUNT' in fen) check('out', n('TOTAL_OUT_AMOUNT'), n('TOTAL_GOODS_COMMISSION') + n('TOTAL_CPS_COMMISSION') + n('TOTAL_INSTALLMENT_AMOUNT'));
        }
        return out;
    });
    return {
        rows, total,
        checks: { units: { checked: cells, agree }, income: { checked: sums.income[0], agree: sums.income[1] }, in: { checked: sums.in[0], agree: sums.in[1] }, out: { checked: sums.out[0], agree: sums.out[1] } },
        ...(raw ? {} : { withheld: ['SELLER_ID'] }), ...(full ? {} : { omitted: ['GOODS_IMAGE'] }), problems,
        notes: notSummed.length ? [`not held to the in / out sums (a freight subsidy or an 出海 service fee, never seen with a value): ${notSummed.join('; ')}`] : [],
    };
}

/** The 待结算 summary (query_seller_pre_income): what is still to be settled, all and by account (元 text). Check: all = 店铺余额 + 支付宝 + 微信. */
export function readPreIncome(data) {
    settleSuccess(data, '待结算金额');
    const problems = [];
    const missing = [];
    const out = amounts(data, ['allAmount', 'sellerAccountAmount', 'alipayAmount', 'wechatAmount'], '待结算金额', problems, missing);
    const checks = {};
    if (Object.values(out).every((v) => typeof v === 'number')) {
        checks.parts = near(out.allAmount, out.sellerAccountAmount + out.alipayAmount + out.wechatAmount);
        if (!checks.parts) problems.push('the amount to be settled is not the sum of its accounts');
    }
    return { unit: { amounts: 'yuan', label: '元', source: 'text with two decimals, as on the page' }, ...out, checks, missing, problems };
}

/** The columns the 结算账单 page shows (its own display configs): code → {title, type, category}. */
export function readPageConfig(data) {
    if (!isObject(data) || !isObject(data.configInfo) || !Array.isArray(data.configInfo.settleBillDisplayConfigs)) throw changed('结算账单页面配置: the answer has no configInfo.settleBillDisplayConfigs');
    return Object.fromEntries(data.configInfo.settleBillDisplayConfigs.map((c) => [c.code, { title: c.title ?? null, type: c.type ?? null, category: c.displayCategory ?? null }]));
}

/** The shop's settlement settings (query_store_info): the settlement period and the new-bill switches. */
export function readStoreInfo(data) {
    if (!isObject(data)) throw changed('结算设置: the answer\'s data is not an object');
    return { settlePeriod: data.settlePeriod ?? null, switchNewBill: data.switchNewBill ?? null, switchDefaultNewBill: data.switchDefaultNewBill ?? null };
}

// ── 日账单 / 月度汇总单 ──

/** The period of each period-bill view (the page's periodType). */
export const PERIOD_TYPES = Object.freeze({ daily: 'DAY', monthly: 'MONTH' });

/** The 日账单 / 月度汇总单 request: by settle time, the window as the page's form sends it. */
export function periodBody(view, { startTime, endTime, page = 1, size = 10 }) {
    return { periodType: PERIOD_TYPES[view], timeType: 'SETTLE_TIME', startTime, endTime, pageNum: page, pageSize: size };
}
/** The 日账单 window of whole days: the first day at 00:00:00 to the day after the last at 00:00:00 (the page's transformer). */
export const dailyWindow = (from, to) => ({ startTime: `${from} 00:00:00`, endTime: `${addDays(to, 1)} 00:00:00` });
/** The 月度汇总单 window of months (YYYY-MM): the first month's 1st to the 1st of the month after the last, 00:00:00 (the page's transformer). */
export const monthlyWindow = (from, to) => ({ startTime: `${from}-01 00:00:00`, endTime: `${addMonths(`${to}-01`, 1)} 00:00:00` });

const PERIOD_AMOUNTS = ['totalIncomeAmount', 'totalOutcomeAmount', 'totalChangeAmount', 'totalCommissionAmount', 'balanceBefore', 'balanceAfter'];
const PERIOD_COUNTS = ['totalCount', 'settleOrderCount', 'otherOrderCount'];
/** What identifies the shop or links its file: never returned without --raw. */
const PERIOD_IDENTITY = Object.freeze(['sellerId', 'shopName', 'companyName', 'downloadUrl']);
const PERIOD_EXT_IDENTITY = Object.freeze(['uniformCode', 'companyId']);
const isAmount = (v) => typeof v === 'number';

/**
 * The 日账单 / 月度汇总单 rows: the period, the bill's numbers, the totals (元), the counts, and each fee item in 元 with its 分 (both signed; the items at 0 listed by code).
 * Checks per bill, each held on every bill seen (日 9 of 9, 月 1 of 1): 元 and 分 of each item agree in size and sign; change = income + outcome; balance after = before +
 * change; the items add up to the change; income = the positive items, outcome = the negative ones; count = settled orders + other orders. The commission total is not a
 * fee item and is not held to the sums. The shop's name, company, seller id, file link, credit code and company id only with --raw.
 */
export function readPeriodBills(data, { raw = false } = {}) {
    settleSuccess(data, '日账单 / 月度汇总单');
    const { list, total } = pagedList(data, '日账单 / 月度汇总单');
    const problems = [];
    const missing = [];
    const withheld = new Set();
    const checks = Object.fromEntries(['units', 'change', 'balance', 'fees', 'income', 'outcome', 'counts'].map((k) => [k, { checked: 0, agree: 0 }]));
    const tally = (k, ok, message) => { checks[k].checked += 1; if (ok) checks[k].agree += 1; else problems.push(message); };
    const rows = list.map((r, i) => {
        if (!isObject(r)) throw changed(`bill ${i} is not an object`);
        for (const f of ['startTime', 'endTime', 'billDate', 'periodType', 'feeDetailInfo', ...PERIOD_COUNTS]) if (!(f in r)) throw changed(`bill ${i} has no ${f}`);
        if (!Array.isArray(r.feeDetailInfo)) throw changed(`bill ${i}: feeDetailInfo is not a list`);
        const a = amounts(r, PERIOD_AMOUNTS, `bill ${i}`, problems, missing);
        const counts = {};
        for (const f of PERIOD_COUNTS) {
            counts[f] = Number.isInteger(r[f]) ? r[f] : null;
            if (counts[f] === null) problems.push(`bill ${i}: ${f} is not a count`);
        }
        const fees = {};
        const zeroFees = [];
        let sum = 0;
        let positive = 0;
        let negative = 0;
        let feesRead = true;
        for (const it of r.feeDetailInfo) {
            if (!isObject(it) || typeof it.code !== 'string') throw changed(`bill ${i} has a fee item without a code`);
            const fen = typeof it.value === 'number' || (typeof it.value === 'string' && it.value.trim() !== '') ? Number(it.value) : NaN;
            const y = yuan(it.displayValue);
            if (!Number.isFinite(fen) || !isAmount(y.value)) { problems.push(`bill ${i}: fee ${it.code} is not an amount (${JSON.stringify(it.value)} / ${JSON.stringify(it.displayValue)})`); feesRead = false; continue; }
            tally('units', Math.abs(Math.abs(y.value) * 100 - Math.abs(fen)) < 0.5 && Math.sign(y.value) === Math.sign(fen), `bill ${i}: fee ${it.code} shows ${it.displayValue} 元 for ${it.value} 分`);
            if (y.value === 0) zeroFees.push(it.code);
            else fees[it.code] = { name: it.name ?? null, yuan: y.value, fen };
            sum += y.value;
            if (y.value > 0) positive += y.value;
            else negative += y.value;
        }
        if ([a.totalChangeAmount, a.totalIncomeAmount, a.totalOutcomeAmount].every(isAmount)) tally('change', near(a.totalChangeAmount, a.totalIncomeAmount + a.totalOutcomeAmount), `bill ${i}: the change is not the income plus the outcome`);
        if ([a.balanceAfter, a.balanceBefore, a.totalChangeAmount].every(isAmount)) tally('balance', near(a.balanceAfter, a.balanceBefore + a.totalChangeAmount), `bill ${i}: the balance after is not the balance before plus the change`);
        if (feesRead && isAmount(a.totalChangeAmount)) tally('fees', near(sum, a.totalChangeAmount), `bill ${i}: the fee items do not add up to the change`);
        if (feesRead && isAmount(a.totalIncomeAmount)) tally('income', near(positive, a.totalIncomeAmount), `bill ${i}: the income is not the sum of the positive fee items`);
        if (feesRead && isAmount(a.totalOutcomeAmount)) tally('outcome', near(negative, a.totalOutcomeAmount), `bill ${i}: the outcome is not the sum of the negative fee items`);
        if (PERIOD_COUNTS.every((f) => counts[f] !== null)) tally('counts', counts.totalCount === counts.settleOrderCount + counts.otherOrderCount, `bill ${i}: the count is not the settled plus the other orders`);
        const out = {
            startTime: r.startTime, endTime: r.endTime, billDate: r.billDate, periodType: r.periodType, statementNo: r.statementNo ?? null, periodSettleNo: r.periodSettleNo ?? null,
            ...a, ...counts, fees, zeroFees, processStatus: r.processStatus ?? null, invoiceStatus: r.invoiceStatus ?? null, currency: r.currency ?? null, ourSubject: r.ourSubject ?? null,
            createTime: r.createTime ?? null, processFinishTime: r.processFinishTime ?? null,
        };
        if (isObject(r.ext)) {
            out.ext = {};
            for (const [k, v] of Object.entries(r.ext)) {
                if (PERIOD_EXT_IDENTITY.includes(k) && !raw) withheld.add(`ext.${k}`);
                else out.ext[k] = v;
            }
        }
        for (const f of PERIOD_IDENTITY) if (f in r) { if (raw) out[f] = r[f]; else withheld.add(f); }
        return out;
    });
    return { rows, total, checks, withheld: [...withheld].sort(), missing, problems };   // sorted: the platform's key order is not stable between answers
}

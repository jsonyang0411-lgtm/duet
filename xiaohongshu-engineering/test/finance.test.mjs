// 资金 (`funds`, `deposit`, `settle-bills`), against a simulated platform shaped like the real answers of 2026-10-08 (docs/VALIDATION.md §三十): the suez envelope
// ({success, statusCode, errorMsg, data}, no code) for 货款资金 and 保证金, the edith one with an inner settleBillBaseResponse.success for 结算账单; amounts as 元 text, as
// 元 numbers (保证金记录) and as unsigned 分 beside signed 元 (结算账单); the after-sale frozen records answering `list: null` with a total of 0. Asserted: what is sent (and
// that nothing else is: no withdrawal, recharge, binding, export or withdraw check), the checks, the units, what is withheld without --raw, the filters held to the rows.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { normalizeSession } from '../src/session.mjs';
import { decodeXsCommon } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { readEnvelope } from '../src/envelope.mjs';
import {
    PATHS, TRADE_TYPES, dailyWindow, dayWindow, depositChain, monthlyWindow, pagedList, periodBody, readAfterSaleFrozen, readAggregate, readDepositAccount, readDepositRecords,
    readPageConfig, readPeriodBills, readPreIncome, readRecords, readSettleList, recordChain, recordsBody, settleBody, yuan,
} from '../src/ark/finance.mjs';
import * as fundsCmd from '../src/commands/funds.mjs';
import * as depositCmd from '../src/commands/deposit.mjs';
import * as settleCmd from '../src/commands/settle-bills.mjs';
import { cli, fakeChrome } from './support/cli.mjs';

const session = normalizeSession({ cookie: 'a1=A1VALUE0123456789abc', a1: 'A1VALUE0123456789abc', b1: 'B1FINGERPRINT0123456', accessToken: 'AT-TOKEN0123456789' });
const NOW = new Date('2026-10-08T06:35:50Z');          // 2026-10-08 14:35:50 in Beijing
const fin = (data) => ({ alertMsg: null, data, errorCode: null, errorMsg: null, statusCode: 200, success: true, traceLogId: 'trace' });
const edith = (data) => ({ code: 0, success: true, msg: '成功', data });
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;

// ── the simulated answers (synthetic values; the identity fields carry ZZZ markers so a leak is easy to find) ──

const PAYEE = { accountName: 'PAYEE-NAME-ZZZ', bankAccountNo: '6222000011112222', bankBranchName: 'BRANCH-ZZZ', beneficiaryInfo: 'BENEFICIARY-ZZZ', applyId: 4242, accountPlaceholder: null };
const third = (type, over = {}) => ({
    ...PAYEE, canNotWithdrawReason: '当前余额不足', canWithdraw: false, canWithdrawAmount: '0.00', displayAmountLable: true, erQingAccountTips: 'a long notice', exist: true, expandStatus: 'EFFECTED',
    expandStatusDesc: '', frozenAmount: '0.00', hasApplyment: false, lastDayIncomeAmount: '0.00', leftTimesOneDay: 3, switchToPingan: true, thirdPartyStatementAccountType: type, totalTimesOneDay: 3,
    unregisterableTips: null, withdrawingAmount: '0.00', ...over,
});
const AGG = {
    accountVo: {
        area: 'CN', avilableAmount: '99.30', canRecharge: true, canWithdraw: true, clickTips: null, clickTitle: null, exist: true, frozenAmount: '50.70', isDepositRecoveryMerchant: false,
        lastDayIncomeAmount: '12.34', leftTimesOneDay: 3, logisticsFrozenAmount: '20.70', refundFrozenAmount: '30.00', totalAmount: '150.00', totalTimesOneDay: 3, withdrawingAmount: '0.00', withdrawnTimesOneDay: 0,
    },
    alipayAccountVo: third('ALIPAY'), wechatAccountVo: third('WECHAT'), area: 'CN', arrearsAmount: '0.00', depositAccountVo: { balanceAmount: '2500.00' }, showAlipayFlag: true, showErqingFlag: true,
    showWeiXinFlag: true, statementPeriod: 7, totalAvailableAmount: '99.30', totalFrozenAmount: '50.70', totalLastDayIncomeAmount: '12.34', totalWithdrawingAmount: '0.00',
};
const record = (createdTime, type, income, outcome, balance, n) => ({
    accountId: 77001, balanceAmount: balance, businessNo: `P8000000000000000${n}`, businessType: type === 'STATEMENT_IN' ? 'SINGLE_STATEMENT' : null, createdTime, disableBusinessNoLink: false,
    incomeAmount: income, outcomeAmount: outcome, remark: `remark ${n}`, sellerId: 'SELLER-ID-ZZZ', tradeNo: `T${n}`, type, typeDesc: TRADE_TYPES[type],
});
// newest first; each balance is the older row's plus its income minus its outcome; the newest is the account's total (150.00)
const RECORDS = [
    record('2026-10-07 10:00:00', 'STATEMENT_IN', '21.70', null, '150.00', 1),
    record('2026-10-06 09:00:00', 'ADVERTISE_FEE', null, '10.20', '128.30', 2),
    record('2026-10-05 08:00:00', 'STATEMENT_IN', '41.10', null, '138.50', 3),
    record('2026-09-20 08:00:00', 'STATEMENT_IN', '97.40', null, '97.40', 4),
];
const DEPOSIT = {
    availableAmount: '2500.00', balanceAmount: '2500.00', banners: [], baseDueAmount: '0.00', canRecharge: true, categoryDepositAmount: '2500.00', contractAmount: '0.00', currency: 'CNY',
    detail: [
        { amount: '2500.00', amountType: 'CATEGORY_DEPOSIT', amountTypeDesc: '类目保证金', category: '帽子', instruction: 'x', level: 0, marginType: 'x' },
        { amount: '0.00', amountType: 'SALE_DEPOSIT', amountTypeDesc: '浮动保证金', category: null, instruction: 'x', level: 1, marginType: 'x' },
    ],
    discount: false, discountRate: 0, exist: true, frozenAmount: '0.00', isDepositPaidComplete: true, rechargeTips: null, refundableAmount: null, riskDepositAmount: '0.00', riskDepositBalance: '0.00',
    riskDepositRuleJson: '{}', saleDepositAmount: '0.00', standardAmount: '2500.00', status: 1, totalDueAmountTrend: null, waitRechargeDepositAmount: null,
};
const deposit = (dateTime, amount, before, n) => ({
    amount, balanceAfterChange: before + amount, balanceBeforeChange: before, businessNo: `B${n}`, currency: 'CNY', dateTime, direction: 'INCOME', id: n, incomeAmount: amount, outcomeAmount: 0,
    receiptPicUrl: 'https://receipt.example/PIC-ZZZ', receiptStatus: 'ISSUED', receiptUrl: 'https://receipt.example/URL-ZZZ', summary: '支付宝充值', tradeNo: `D${n}`,
});
const DEPOSITS = [deposit('2026-08-01 10:00:00', 1500, 1000, 2), deposit('2026-05-01 10:00:00', 1000, 0, 1)];

const cell = (code, value, displayValue = value) => (value === undefined ? { code, name: code, priority: '1', displayCategory: 'x' } : { code, value, displayValue, name: code, priority: '1', displayCategory: 'x' });
const money = (code, fen, sign) => (fen === null ? cell(code) : cell(code, String(Math.abs(fen)), (sign * Math.abs(fen) / 100).toFixed(2)));
/** One 结算账单 row: a sale's incomes positive and expenses negative, a refund the other way round (as on the page). */
function bill(n, { trans = 'SALE', status = 'SUCCESS', settleTime = '2026-10-01 10:00:00', created = '2026-09-25 09:00:00', goods = 10000, freight = 0, promotion = 500, gov = 0, commission = 600, cps = 0, installment = 0, extra = [], income } = {}) {
    const s = trans === 'RETURN' ? -1 : 1;
    const inn = goods + freight + promotion + gov;
    const out = commission + (cps ?? 0) + installment;
    return {
        settleBill: [
            cell('SETTLE_NO', `SN${n}`), cell('PACKAGE_ID', `P9000000000000000${n}`), cell('SELLER_ID', 'SELLER-ID-ZZZ'), trans === 'RETURN' ? cell('AFTER_SALE_ID', `R${n}`) : cell('AFTER_SALE_ID'),
            cell('ORDER_CREATE_TIME', created), cell('ORDER_STATUS', '已完成'), cell('ORDER_FINISH_TIME', '2026-09-28 10:00:00'), cell('SETTLE_STATUS', status),
            status === 'SUCCESS' ? cell('SETTLE_TIME', settleTime) : cell('SETTLE_TIME'), cell('TRANS_TYPE', trans, trans === 'SALE' ? '结算入账' : '退款'),
            money('SELLER_INCOME', income ?? inn - out, s), cell('SETTLE_ACCOUNT', 'SELLER_ACCOUNT', '店铺余额'), money('TOTAL_GOODS_COMMISSION_BASE', goods, s), cell('CAN_SETTLE_TIME', '2026-10-01 00:00:00'),
            cell('PAY_STAGE'), money('TOTAL_IN_AMOUNT', inn, s), money('TOTAL_GOODS_PAY_AMOUNT', goods, s), money('TOTAL_FREIGHT_AMOUNT', freight, s), money('TOTAL_PROMOTION', promotion, s),
            money('TOTAL_GOV_PROMOTION', gov, s), cell('TOTAL_FREIGHT_PROMOTION'), money('TOTAL_OUT_AMOUNT', out, -s), money('TOTAL_GOODS_COMMISSION', commission, -s),
            money('TOTAL_CPS_COMMISSION', cps, -s), money('TOTAL_INSTALLMENT_AMOUNT', installment, -s), cell('GOODS_IMAGE', 'https://img.example/IMAGE-ZZZ.jpg'), cell('TOTAL_OVERSEA_SERVICE_FEE'), ...extra,
        ],
    };
}
const SETTLED = [bill(1, { settleTime: '2026-10-05 10:00:00' }), bill(2, { trans: 'RETURN', settleTime: '2026-10-03 10:00:00' }), bill(3, { settleTime: '2026-09-05 10:00:00', cps: 300 })];
const PENDING = [bill(4, { status: 'INIT', created: '2026-10-07 09:00:00', cps: null }), bill(5, { status: 'INIT', created: '2026-10-02 09:00:00' })];
const CONFIGS = [
    { code: 'PACKAGE_ID', title: '订单号', type: 'link', displayCategory: '订单信息' }, { code: 'SELLER_INCOME', title: '动账金额（元）', type: 'money', displayCategory: '结算信息' },
    { code: 'TOTAL_IN_AMOUNT', title: '收入合计（元）', type: 'money', displayCategory: '收入信息' },
];

/** A 日账单 / 月度汇总单 row: the fee items in 分 and 元, both signed; the totals as the platform relates them (on every bill seen). */
const fee = (code, y, name = code) => ({ code, name, priority: '1', value: String(Math.round(y * 100)), displayValue: (y === 0 ? 0 : y).toFixed(2) });
function periodBill(n, { type = 'DAY', start = '2026-10-05', end = '2026-10-06 00:00:00', sale = 99, refund = 0, compensate = 0, before = 123.45, over = {} } = {}) {
    const income = sale;
    const outcome = -(refund + compensate);
    const change = income + outcome;
    return {
        id: String(n), billDate: end, totalCount: 2, settleOrderCount: 2, otherOrderCount: 0, processFinishTime: end, updateTime: end, statementNo: `S${n}`, totalIncomeAmount: income.toFixed(2),
        ourSubject: '平台主体', periodType: type, startTime: start, endTime: end, totalOutcomeAmount: outcome.toFixed(2), totalChangeAmount: change.toFixed(2), sellerId: 'SELLER-ID-ZZZ',
        totalCommissionAmount: '6.00', balanceAfter: (before + change).toFixed(2), processStatus: 'SUCCESS', downloadUrl: 'https://file.example/DOWNLOAD-ZZZ', createTime: end,
        feeDetailInfo: [fee('STATEMENT_IN', sale, '订单销售'), fee('STATEMENT_REFUND', -refund, '订单退款'), fee('COMPENSATE_COUPON', -compensate, '赔付薯券'), fee('OTHERS', 0, '其他')],
        invoiceStatus: 'WAIT_APPLY', shopName: 'SHOP-NAME-ZZZ', companyName: 'COMPANY-ZZZ', periodSettleNo: `PS${n}`, balanceBefore: before.toFixed(2), currency: 'CNY', ...over,
    };
}
const DAILY = [periodBill(1), periodBill(2, { start: '2026-09-29', end: '2026-09-30 00:00:00', sale: 50, refund: 20, compensate: 5, before: 76.55 }), periodBill(3, { start: '2026-09-01', end: '2026-09-02 00:00:00' })];
const EXT = { countryName: '中国', uniformCode: 'CREDIT-CODE-ZZZ', fundVsSettleCheckPassed: true, fundVsSettleOrderChecked: true, companyId: 'COMPANY-ID-ZZZ', countryCode: 'CN', canApplyInvoice: true };
const MONTHLY = [periodBill(9, { type: 'MONTH', start: '2026-09-01 00:00:00', end: '2026-10-01 00:00:00', sale: 312.4, refund: 87.6, over: { ext: EXT } })];

const page = (rows, n, size) => rows.slice((n - 1) * size, n * size);
/** The simulated platform. cfg.ignore: filters it drops (as a real one drops what it does not know); cfg.sent: every request seen. */
function platform(cfg = {}) {
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        const q = Object.fromEntries(new URLSearchParams(r.search));
        const body = r.rawBody ? JSON.parse(r.rawBody) : null;
        const ignored = (k) => (cfg.ignore ?? []).includes(k);
        switch (key) {
            case `GET ${PATHS.aggregate}`: return fin(cfg.aggregate ?? AGG);
            case `GET ${PATHS.afterSaleFrozen}`: return fin(cfg.afterSaleFrozen ?? { afterSaleFrozenAmount: 3000, currency: 'CNY' });
            case `POST ${PATHS.records}`: {
                let rows = cfg.records ?? RECORDS;
                if (body.types && !ignored('types')) rows = rows.filter((x) => body.types.includes(x.type));
                if (body.debitType && !ignored('debitType')) rows = rows.filter((x) => (body.debitType === 'IN' ? x.incomeAmount !== null : x.outcomeAmount !== null));
                if (body.businessNo && !ignored('businessNo')) rows = rows.filter((x) => x.businessNo === body.businessNo);
                if (body.startTime && !ignored('window')) rows = rows.filter((x) => x.createdTime.slice(0, 10) >= body.startTime && x.createdTime.slice(0, 10) <= body.endTime);
                return fin({ list: page(rows, body.pageNum, body.pageSize), pageNum: body.pageNum, pageSize: body.pageSize, total: rows.length, totalPage: Math.ceil(rows.length / body.pageSize) });
            }
            case `GET ${PATHS.withdrawals}`: case `GET ${PATHS.frozen}`: {
                const rows = (key.includes('paymentRecords') ? cfg.withdrawals : cfg.frozen) ?? [];
                return fin({ list: page(rows, Number(q.pageNum), Number(q.pageSize)), pageNum: Number(q.pageNum), pageSize: Number(q.pageSize), total: rows.length, totalPage: 1 });
            }
            case `GET ${PATHS.afterSaleFrozenRecords}`: return fin({ list: null, pageNum: 1, pageSize: 10, total: cfg.afterSaleTotal ?? 0, totalPage: 0 });
            case `GET ${PATHS.depositAccount}`: return fin(cfg.depositAccount ?? DEPOSIT);
            case `GET ${PATHS.depositRecords}`: {
                const rows = (cfg.deposits ?? DEPOSITS).filter((x) => x.dateTime.slice(0, 10) >= q.startTime && x.dateTime.slice(0, 10) <= q.endTime);
                return fin({ list: page(rows, Number(q.pageNum), Number(q.pageSize)), pageNum: Number(q.pageNum), pageSize: Number(q.pageSize), total: rows.length, totalPage: 1 });
            }
            case `POST ${PATHS.storeInfo}`: return edith({ settlePeriod: 7, switchNewBill: 'Y', switchDefaultNewBill: 'Y' });
            case `POST ${PATHS.pageConfig}`: return edith({ configInfo: { topTips: {}, fundDisplayBizTypes: {}, otherSettleBillDisplayBizTypes: [], settleBillDisplayConfigs: CONFIGS, settleBillDetailDisplayConfigs: [] } });
            case `POST ${PATHS.settleList}`: {
                let rows = cfg.bills ?? (body.settleStatus === 'INIT' ? PENDING : SETTLED);
                const at = (x) => x.settleBill.find((c) => c.code === (body.timeType === 'SETTLE_TIME' ? 'SETTLE_TIME' : 'ORDER_CREATE_TIME'))?.value;
                if (!ignored('window')) rows = rows.filter((x) => at(x) >= body.startTime && at(x) <= body.endTime);
                return edith({ settleBillBaseResponse: { success: !cfg.innerFail }, list: page(rows, body.pageNum, body.pageSize), total: rows.length, totalPage: Math.ceil(rows.length / body.pageSize) });
            }
            case `POST ${PATHS.periodList}`: {
                let rows = cfg.periodBills ?? (body.periodType === 'DAY' ? DAILY : MONTHLY);
                if (!ignored('window')) rows = rows.filter((x) => x.startTime.slice(0, 10) >= body.startTime.slice(0, 10) && x.endTime.slice(0, 10) <= body.endTime.slice(0, 10));
                return edith({ total: rows.length, totalPage: 1, settleBillBaseResponse: { success: !cfg.innerFail }, list: page(rows, body.pageNum, body.pageSize) });
            }
            case `POST ${PATHS.preIncome}`: return edith(cfg.preIncome ?? { alipayAmount: '0.00', wechatAmount: '0.00', allAmount: '190.00', sellerAccountAmount: '190.00', settleBillBaseResponse: { success: true } });
            default: throw new Error(`unexpected request ${key}`);
        }
    };
}

function harness(handler) {
    const seen = [];
    const notes = [];
    const ctx = {
        env: {}, now: () => NOW, note: (m) => notes.push(m),
        transportFactory: () => new HttpTransport({
            session, note: () => {},
            send: async (r) => {
                const u = new URL(r.url);
                const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers };
                seen.push(entry);
                return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
            },
        }),
    };
    return { ctx, seen, notes };
}
const runWith = async (cmd, opts, cfg) => { const h = harness(platform(cfg)); const out = await cmd.run(opts, h.ctx); return { out, h, r: out.result }; };
const failsWith = async (cmd, opts, cfg, check) => { const h = harness(platform(cfg)); await assert.rejects(() => cmd.run(opts, h.ctx), check); return h; };
const WRITES = /withdraw|recharge|bind|export|apply|canWithdraw|depositCanWithdraw|getSellerId/i;

// ════════ the pure parts ════════

test('amounts: 元 text or numbers; null or empty is missing (not 0); anything else is bad', () => {
    assert.deepEqual(yuan('123.45'), { value: 123.45 });
    assert.deepEqual(yuan('-0.50'), { value: -0.5 });
    assert.deepEqual(yuan(7), { value: 7 });
    for (const m of [null, undefined, '', '  ']) assert.deepEqual(yuan(m), { value: null, missing: true }, String(m));
    for (const b of ['1,000.00', '¥1', 'abc', NaN, Infinity, {}, '1.23456']) assert.equal(yuan(b).bad, true, String(b));
});

test('货款资金: the balances read strictly, the parts checked, the payee identity withheld without --raw', () => {
    const a = readAggregate(AGG);
    assert.deepEqual([a.account.totalAmount, a.account.avilableAmount, a.account.frozenAmount, a.account.withdrawingAmount], [150, 99.3, 50.7, 0]);
    assert.deepEqual(a.checks, { frozenParts: true, totalParts: true });
    assert.equal(a.unit.label, '元');
    assert.deepEqual(Object.keys(a.thirdParty), ['alipay', 'wechat']);
    assert.equal(a.thirdParty.alipay.type, 'ALIPAY');
    assert.equal(a.thirdParty.alipay.canNotWithdrawReason, '当前余额不足');
    for (const f of ['accountName', 'bankAccountNo', 'bankBranchName', 'beneficiaryInfo', 'applyId', 'accountPlaceholder']) {
        assert.equal(f in a.thirdParty.alipay, false, f);
        assert.ok(a.withheld.includes(`alipay.${f}`) && a.withheld.includes(`wechat.${f}`), f);
    }
    assert.equal(JSON.stringify(a).includes('ZZZ') || JSON.stringify(a).includes('6222000011112222'), false, 'no identity anywhere in the result');
    assert.equal(readAggregate(AGG, { raw: true }).thirdParty.alipay.bankAccountNo, '6222000011112222');
    assert.equal(readAggregate(AGG, { raw: true }).withheld.length, 0);
    // the parts that do not add up are problems, not silently accepted
    const bad = readAggregate({ ...AGG, accountVo: { ...AGG.accountVo, frozenAmount: '51.00' } });
    assert.equal(bad.checks.frozenParts, false);
    assert.equal(bad.checks.totalParts, false);
    assert.equal(bad.problems.length, 2);
    // while something is being withdrawn, total = available + frozen is not asked (not established)
    const w = readAggregate({ ...AGG, accountVo: { ...AGG.accountVo, withdrawingAmount: '5.00' } });
    assert.equal('totalParts' in w.checks, false);
    assert.ok(w.notes.some((n) => /only while nothing is being withdrawn/.test(n)));
    // a missing amount field is a changed answer; a null amount is missing, never 0
    const { totalAmount: _t, ...noTotal } = AGG.accountVo;
    assert.throws(() => readAggregate({ ...AGG, accountVo: noTotal }), mismatch);
    const nul = readAggregate({ ...AGG, accountVo: { ...AGG.accountVo, frozenAmount: null } });
    assert.equal(nul.account.frozenAmount, null);
    assert.deepEqual(nul.missing, ['accountVo.frozenAmount']);
    assert.equal('frozenParts' in nul.checks, false);
    for (const bad2 of [null, [], {}, { accountVo: null }, { ...AGG, alipayAccountVo: 'x' }]) assert.throws(() => readAggregate(bad2), mismatch, JSON.stringify(bad2));
    assert.equal(readAggregate({ ...AGG, wechatAccountVo: null }).thirdParty.wechat, null, 'an absent settle account is null');
});

test('售后冻结金额 is an integer of 分; a paged answer needs a list (null only with a total of 0) and a row count', () => {
    assert.deepEqual(readAfterSaleFrozen({ afterSaleFrozenAmount: 3000, currency: 'CNY' }), { fen: 3000, yuan: 30, currency: 'CNY' });
    for (const bad of [{}, { afterSaleFrozenAmount: '3000' }, { afterSaleFrozenAmount: 30.5 }, null]) assert.throws(() => readAfterSaleFrozen(bad), mismatch, JSON.stringify(bad));
    assert.deepEqual(pagedList({ list: null, total: 0 }, 'x'), { list: [], total: 0, nullList: true });
    assert.deepEqual(pagedList({ list: [1], total: 1 }, 'x'), { list: [1], total: 1 });
    for (const bad of [{ list: null, total: 2 }, { total: 0 }, { list: [] }, { list: [], total: -1 }, { list: [], total: '1' }, { list: {}, total: 0 }, null]) assert.throws(() => pagedList(bad, 'x'), mismatch, JSON.stringify(bad));
});

test('动账明细: the page\'s body (empties dropped), the rows read strictly, ids only with --raw; the chain over the rows read, and not asked of gapped rows', () => {
    assert.deepEqual(recordsBody({ page: 1, size: 10 }), { pageNum: 1, pageSize: 10 }, 'the page\'s own first request');
    assert.deepEqual(recordsBody({ page: 2, size: 10, from: '2026-10-01', to: '2026-10-07', types: ['STATEMENT_IN'], direction: 'IN', businessNo: 'P1' }),
        { startTime: '2026-10-01', endTime: '2026-10-07', debitType: 'IN', businessNo: 'P1', types: ['STATEMENT_IN'], pageNum: 2, pageSize: 10 });
    assert.deepEqual(Object.keys(recordsBody({ types: [] })), ['pageNum', 'pageSize'], 'an empty list is dropped, as the page does');
    const x = readRecords({ list: RECORDS, total: 4 });
    assert.deepEqual(x.rows.map((r) => [r.incomeAmount, r.outcomeAmount, r.balanceAmount]), [[21.7, null, 150], [null, 10.2, 128.3], [41.1, null, 138.5], [97.4, null, 97.4]]);
    assert.equal('sellerId' in x.rows[0] || 'accountId' in x.rows[0], false);
    assert.equal(readRecords({ list: RECORDS, total: 4 }, { raw: true }).rows[0].sellerId, 'SELLER-ID-ZZZ');
    assert.deepEqual(recordChain(x.rows), { chain: { checked: 3, agree: 3 }, problems: [] });
    const broken = readRecords({ list: [RECORDS[0], RECORDS[2]], total: 2 }).rows;           // a gap: row 2 is missing
    assert.equal(recordChain(broken).chain.agree, 0);
    assert.match(recordChain(broken).problems[0], /balance is not the older row's balance/);
    assert.deepEqual(recordChain(broken, { consecutive: false }), { chain: null, problems: [] }, 'a filtered list has gaps: the chain is not asked');
    assert.match(recordChain([...x.rows].reverse(), { consecutive: false }).problems[0], /not newest first/, 'the order is asked of every list');
    const { incomeAmount: _i, ...noIncome } = RECORDS[0];
    assert.throws(() => readRecords({ list: [noIncome], total: 1 }), mismatch, 'a row without its amount field is a changed answer');
    assert.match(readRecords({ list: [{ ...RECORDS[0], incomeAmount: 'x' }], total: 1 }).problems[0], /neither an amount nor missing/);
});

test('保证金: the account\'s parts and the records\' own balances; the records chain newest first', () => {
    const a = readDepositAccount(DEPOSIT);
    assert.deepEqual([a.balanceAmount, a.availableAmount, a.standardAmount], [2500, 2500, 2500]);
    assert.deepEqual(a.checks, { balanceParts: true, standardParts: true, detailSum: true });
    assert.deepEqual(a.detail.map((d) => [d.amountType, d.amount]), [['CATEGORY_DEPOSIT', 2500], ['SALE_DEPOSIT', 0]]);
    assert.equal(readDepositAccount({ ...DEPOSIT, detail: [DEPOSIT.detail[0], { ...DEPOSIT.detail[1], amount: '5.00' }] }).checks.detailSum, false);
    assert.equal(readDepositAccount({ ...DEPOSIT, frozenAmount: '1.00' }).checks.balanceParts, false);
    for (const bad of [null, { ...DEPOSIT, detail: null }, { ...DEPOSIT, detail: [{}] }]) assert.throws(() => readDepositAccount(bad), mismatch);
    const { standardAmount: _s, ...noStandard } = DEPOSIT;
    assert.throws(() => readDepositAccount(noStandard), mismatch);
    const r = readDepositRecords({ list: DEPOSITS, total: 2 });
    assert.deepEqual(r.checks.ownBalance, { checked: 2, agree: 2 });
    assert.deepEqual(r.withheld, ['receiptUrl', 'receiptPicUrl']);
    assert.equal(JSON.stringify(r).includes('ZZZ'), false);
    assert.equal(readDepositRecords({ list: DEPOSITS, total: 2 }, { raw: true }).rows[0].receiptUrl, 'https://receipt.example/URL-ZZZ');
    assert.deepEqual(depositChain(r.rows), { chain: { checked: 1, agree: 1 }, problems: [] });
    assert.equal(depositChain([...r.rows].reverse()).problems.length, 2, 'out of order: not newest first, and the chain breaks');
    assert.match(readDepositRecords({ list: [{ ...DEPOSITS[0], balanceAfterChange: 999 }], total: 1 }).problems[0], /balance after is not/);
    const { dateTime: _d, ...noTime } = DEPOSITS[0];
    assert.throws(() => readDepositRecords({ list: [noTime], total: 1 }), mismatch);
});

test('结算账单: the page\'s bodies; money as signed 元 with its 分; the sums on the signed 分; the inner success; identity and image only when asked', () => {
    assert.deepEqual(settleBody('settled', { startTime: 'a', endTime: 'b' }), { timeType: 'SETTLE_TIME', startTime: 'a', endTime: 'b', settleStatus: 'SUCCESS', pageNum: 1, pageSize: 10 });
    assert.deepEqual(Object.keys(settleBody('pending', { startTime: 'a', endTime: 'b' })), ['sortBy', 'sortOrder', 'settleStatus', 'timeType', 'startTime', 'endTime', 'pageNum', 'pageSize'], 'the page\'s key order');
    assert.deepEqual(dayWindow('2026-10-01', '2026-10-07'), { startTime: '2026-10-01 00:00:00', endTime: '2026-10-07 23:59:59' });
    const ok = (list) => ({ settleBillBaseResponse: { success: true }, list, total: list.length, totalPage: 1 });
    const x = readSettleList(ok(SETTLED));
    assert.deepEqual([x.rows[0].SELLER_INCOME, x.rows[0].SELLER_INCOME__fen, x.rows[0].TOTAL_OUT_AMOUNT, x.rows[0].TOTAL_OUT_AMOUNT__fen], [99, 9900, -6, 600]);
    assert.deepEqual([x.rows[1].TRANS_TYPE, x.rows[1].SELLER_INCOME, x.rows[1].TOTAL_OUT_AMOUNT], ['RETURN', -99, 6], 'a refund: the income negative, the commission returned positive');
    assert.equal(x.rows[0].TOTAL_FREIGHT_PROMOTION, null, 'a money cell without a value is missing, not 0');
    assert.equal(x.rows[0].SETTLE_ACCOUNT__display, '店铺余额');
    assert.deepEqual(x.checks, { units: { checked: 33, agree: 33 }, income: { checked: 3, agree: 3 }, in: { checked: 3, agree: 3 }, out: { checked: 3, agree: 3 } });
    assert.equal('SELLER_ID' in x.rows[0] || 'GOODS_IMAGE' in x.rows[0], false);
    assert.deepEqual([x.withheld, x.omitted], [['SELLER_ID'], ['GOODS_IMAGE']]);
    const full = readSettleList(ok(SETTLED), { raw: true, full: true });
    assert.deepEqual([full.rows[0].SELLER_ID, full.rows[0].GOODS_IMAGE], ['SELLER-ID-ZZZ', 'https://img.example/IMAGE-ZZZ.jpg']);
    // a 分 that disagrees with its 元, a sum that does not add up: problems
    const off = bill(9);
    off.settleBill.find((c) => c.code === 'TOTAL_PROMOTION').displayValue = '5.01';
    assert.match(readSettleList(ok([off])).problems.join('\n'), /TOTAL_PROMOTION shows 5.01 元 for 500 分/);
    assert.match(readSettleList(ok([bill(9, { income: 9800 })])).problems.join('\n'), /income does not add up/);
    const inOff = bill(9);
    inOff.settleBill = inOff.settleBill.map((c) => (c.code === 'TOTAL_GOODS_PAY_AMOUNT' ? money('TOTAL_GOODS_PAY_AMOUNT', 9900, 1) : c));
    const io = readSettleList(ok([inOff]));
    assert.deepEqual(io.checks.in, { checked: 1, agree: 0 });
    assert.match(io.problems.join('\n'), /row 0: in does not add up/);
    const outOff = bill(9);
    outOff.settleBill = outOff.settleBill.map((c) => (c.code === 'TOTAL_GOODS_COMMISSION' ? money('TOTAL_GOODS_COMMISSION', 500, -1) : c));
    assert.deepEqual(readSettleList(ok([outOff])).checks.out, { checked: 1, agree: 0 });
    // a freight subsidy or an 出海 fee with a value: not held to the in / out sums, and said so
    const freightPromo = bill(9, { extra: [] });
    freightPromo.settleBill = freightPromo.settleBill.map((c) => (c.code === 'TOTAL_FREIGHT_PROMOTION' ? money('TOTAL_FREIGHT_PROMOTION', 100, 1) : c));
    const fp = readSettleList(ok([freightPromo]));
    assert.deepEqual([fp.checks.in.checked, fp.checks.out.checked, fp.checks.income.checked], [0, 0, 1]);
    assert.match(fp.notes[0], /TOTAL_FREIGHT_PROMOTION/);
    // the inner verdict is the platform's
    assert.throws(() => readSettleList({ ...ok(SETTLED), settleBillBaseResponse: { success: false } }), (e) => e.code === 'PLATFORM_ERROR');
    for (const bad of [{ list: [], total: 0 }, { settleBillBaseResponse: {}, list: [], total: 0 }, { ...ok([]), list: [{}] }, { ...ok([]), list: [{ settleBill: [{ value: 1 }] }] }]) assert.throws(() => readSettleList(bad), mismatch, JSON.stringify(bad));
    assert.match(readSettleList(ok([{ settleBill: [{ code: 'SELLER_INCOME', value: 'x', displayValue: '1' }] }])).problems[0], /not an amount/);
});

test('待结算 summary: all = 店铺余额 + 支付宝 + 微信; the page config is the columns\' titles', () => {
    const p = readPreIncome({ alipayAmount: '1.00', wechatAmount: '2.00', allAmount: '10.00', sellerAccountAmount: '7.00', settleBillBaseResponse: { success: true } });
    assert.deepEqual([p.allAmount, p.checks.parts], [10, true]);
    assert.equal(readPreIncome({ alipayAmount: '1.00', wechatAmount: '2.00', allAmount: '11.00', sellerAccountAmount: '7.00', settleBillBaseResponse: { success: true } }).checks.parts, false);
    assert.throws(() => readPreIncome({ allAmount: '1.00', settleBillBaseResponse: { success: true } }), mismatch);
    const amounts4 = { alipayAmount: '0.00', wechatAmount: '0.00', allAmount: '0.00', sellerAccountAmount: '0.00' };
    assert.throws(() => readPreIncome({ ...amounts4, settleBillBaseResponse: { success: false } }), (e) => e.code === 'PLATFORM_ERROR', 'the inner verdict is the platform\'s');
    assert.throws(() => readPreIncome(amounts4), mismatch, 'and it must be there');
    assert.deepEqual(readPageConfig({ configInfo: { settleBillDisplayConfigs: CONFIGS } }).SELLER_INCOME, { title: '动账金额（元）', type: 'money', category: '结算信息' });
    assert.throws(() => readPageConfig({ configInfo: {} }), mismatch);
});

test('日账单 / 月度汇总单: the page\'s body and windows; fee items in 元 and 分, both signed; each bill held to its sums; the shop\'s identity only with --raw', () => {
    assert.deepEqual(periodBody('daily', { startTime: 'a', endTime: 'b' }), { periodType: 'DAY', timeType: 'SETTLE_TIME', startTime: 'a', endTime: 'b', pageNum: 1, pageSize: 10 });
    assert.equal(periodBody('monthly', { startTime: 'a', endTime: 'b', page: 2 }).periodType, 'MONTH');
    assert.deepEqual(dailyWindow('2026-09-07', '2026-10-07'), { startTime: '2026-09-07 00:00:00', endTime: '2026-10-08 00:00:00' }, 'the end is the day after, at 00:00:00');
    assert.deepEqual(monthlyWindow('2025-12', '2026-09'), { startTime: '2025-12-01 00:00:00', endTime: '2026-10-01 00:00:00' });
    assert.deepEqual(monthlyWindow('2025-12', '2025-12'), { startTime: '2025-12-01 00:00:00', endTime: '2026-01-01 00:00:00' }, 'across a year end');
    const ok = (list) => ({ settleBillBaseResponse: { success: true }, list, total: list.length, totalPage: 1 });
    const x = readPeriodBills(ok(DAILY.slice(0, 2)));
    assert.deepEqual(Object.values(x.checks).map((c) => `${c.agree}/${c.checked}`), ['8/8', '2/2', '2/2', '2/2', '2/2', '2/2', '2/2']);
    assert.deepEqual(x.rows[1].fees, { STATEMENT_IN: { name: '订单销售', yuan: 50, fen: 5000 }, STATEMENT_REFUND: { name: '订单退款', yuan: -20, fen: -2000 }, COMPENSATE_COUPON: { name: '赔付薯券', yuan: -5, fen: -500 } });
    assert.deepEqual(x.rows[0].zeroFees, ['STATEMENT_REFUND', 'COMPENSATE_COUPON', 'OTHERS'], 'an item at 0 is listed as 0, not dropped');
    assert.deepEqual([x.rows[1].totalIncomeAmount, x.rows[1].totalOutcomeAmount, x.rows[1].totalChangeAmount, x.rows[1].balanceAfter], [50, -25, 25, 101.55]);
    assert.deepEqual(x.withheld.sort(), ['companyName', 'downloadUrl', 'sellerId', 'shopName']);
    assert.equal(JSON.stringify(x).includes('ZZZ'), false);
    const m = readPeriodBills(ok(MONTHLY));
    assert.deepEqual(m.rows[0].ext, { countryName: '中国', fundVsSettleCheckPassed: true, fundVsSettleOrderChecked: true, countryCode: 'CN', canApplyInvoice: true });
    assert.ok(m.withheld.includes('ext.uniformCode') && m.withheld.includes('ext.companyId'));
    const raw = readPeriodBills(ok(MONTHLY), { raw: true });
    assert.deepEqual([raw.rows[0].shopName, raw.rows[0].ext.uniformCode, raw.withheld.length], ['SHOP-NAME-ZZZ', 'CREDIT-CODE-ZZZ', 0]);
    // each relation that does not hold is a problem of its own
    const bad = (over, re) => { const y = readPeriodBills(ok([periodBill(5, { over })])); assert.match(y.problems.join('\n'), re, JSON.stringify(over)); };
    bad({ totalChangeAmount: '98.00' }, /the change is not the income plus the outcome/);
    bad({ balanceAfter: '198.00' }, /balance after is not/);
    bad({ totalIncomeAmount: '98.00', totalOutcomeAmount: '1.00' }, /income is not the sum of the positive/);
    bad({ totalCount: 3 }, /count is not the settled plus the other/);
    bad({ feeDetailInfo: [fee('STATEMENT_IN', 99), { ...fee('OTHERS', 1), value: '-100' }] }, /fee OTHERS shows 1.00 元 for -100 分/);
    bad({ feeDetailInfo: [fee('STATEMENT_IN', 98)] }, /do not add up to the change/);
    bad({ totalOutcomeAmount: '-1.00', totalChangeAmount: '98.00', balanceAfter: '198.00', feeDetailInfo: [fee('STATEMENT_IN', 99), fee('OTHERS', -1)] }, /^(?![\s\S]*outcome is not)/);
    bad({ feeDetailInfo: [fee('STATEMENT_IN', 99), { code: 'OTHERS', value: 'x', displayValue: '1' }] }, /fee OTHERS is not an amount/);
    bad({ totalOutcomeAmount: '-1.00', totalChangeAmount: '98.00', balanceAfter: '198.00', feeDetailInfo: [fee('STATEMENT_IN', 99), fee('OTHERS', 0)] }, /outcome is not the sum of the negative/);
    bad({ totalCount: '2' }, /totalCount is not a count/);
    // an item that cannot be read leaves the sums unasked (a partial sum would be a false alarm)
    const unread = readPeriodBills(ok([periodBill(5, { over: { feeDetailInfo: [fee('STATEMENT_IN', 99), { code: 'OTHERS', value: 'x', displayValue: '1' }] } })]));
    assert.deepEqual([unread.checks.fees.checked, unread.checks.income.checked, unread.checks.outcome.checked], [0, 0, 0]);
    assert.equal(unread.problems.some((p) => /add up|sum of the/.test(p)), false);
    // a changed answer is refused, a missing amount is missing — not 0
    for (const over of [{ feeDetailInfo: undefined }, { feeDetailInfo: {} }, { feeDetailInfo: [{ value: '1' }] }, { totalCount: undefined }, { startTime: undefined }]) {
        const b = periodBill(6, { over });
        for (const [k, v] of Object.entries(over)) if (v === undefined) delete b[k];
        assert.throws(() => readPeriodBills(ok([b])), mismatch, JSON.stringify(over));
    }
    const noIncome = periodBill(7);
    delete noIncome.totalIncomeAmount;
    assert.throws(() => readPeriodBills(ok([noIncome])), mismatch);
    const nul = readPeriodBills(ok([periodBill(8, { over: { totalIncomeAmount: null } })]));
    assert.deepEqual([nul.rows[0].totalIncomeAmount, nul.missing, nul.checks.change.checked, nul.checks.income.checked], [null, ['bill 0.totalIncomeAmount'], 0, 0]);
    assert.throws(() => readPeriodBills({ ...ok(DAILY), settleBillBaseResponse: { success: false } }), (e) => e.code === 'PLATFORM_ERROR');
});

test('the finance envelope: success without a code is ok; its words are in errorMsg', () => {
    assert.equal(readEnvelope(JSON.stringify(fin({}))).ok, true);
    const no = readEnvelope(JSON.stringify({ ...fin(null), success: false, errorCode: 'E1', errorMsg: '系统繁忙' }));
    assert.deepEqual([no.ok, no.message], [false, '系统繁忙']);
});

// ════════ the commands ════════

test('funds: the page\'s three reads, signed as ark-app-merchant; balances, the after-sale frozen amount cross-checked, the 动账明细 chained to the total', async () => {
    const { out, h, r } = await runWith(fundsCmd, {}, {});
    assert.deepEqual(h.seen.map((x) => `${x.method} ${x.pathname}`), [`GET ${PATHS.aggregate}`, `GET ${PATHS.afterSaleFrozen}`, `POST ${PATHS.records}`]);
    assert.deepEqual(JSON.parse(h.seen[2].rawBody), { pageNum: 1, pageSize: 10 }, 'the page\'s own first 动账明细 request');
    for (const s of h.seen) {
        const c = decodeXsCommon(s.headers['x-s-common']);
        assert.deepEqual([c.x1, c.x3, c.x4, c.x11], ['4.1.5-2', 'ark-app-merchant', '0.68.111', 'lite'], s.pathname);
        assert.ok(s.headers['x-s'] && s.headers['x-t']);
    }
    assert.deepEqual(r.checks, { frozenParts: true, totalParts: true, afterSaleFrozen: true, latestBalance: true });
    assert.deepEqual(r.afterSaleFrozen.fen, 3000);
    assert.deepEqual(r.records.chain, { checked: 3, agree: 3 });
    assert.deepEqual([r.records.total, r.records.read, r.complete], [4, 4, true]);
    assert.deepEqual(r.filtersChecked, []);
    assert.equal(out.sensitive, false);
    const text = JSON.stringify(out);
    for (const secret of ['PAYEE-NAME-ZZZ', '6222000011112222', 'BRANCH-ZZZ', 'BENEFICIARY-ZZZ', 'SELLER-ID-ZZZ', '77001', '4242']) assert.equal(text.includes(secret), false, secret);
    assert.equal(h.seen.some((x) => WRITES.test(x.pathname)), false);
});

test('funds: a balance that does not follow, or an after-sale frozen amount that differs, is a problem and the result is not complete', async () => {
    const { r } = await runWith(fundsCmd, {}, { afterSaleFrozen: { afterSaleFrozenAmount: 2999, currency: 'CNY' } });
    assert.equal(r.checks.afterSaleFrozen, false);
    assert.equal(r.complete, false);
    const { r: r2 } = await runWith(fundsCmd, {}, { records: [RECORDS[0], RECORDS[2], RECORDS[3]] });
    assert.deepEqual(r2.records.chain, { checked: 2, agree: 1 });
    assert.equal(r2.complete, false);
    const { r: r3 } = await runWith(fundsCmd, {}, { records: [{ ...RECORDS[0], balanceAmount: '149.00' }, ...RECORDS.slice(1)] });
    assert.equal(r3.checks.latestBalance, false);
});

test('funds: the chain is held across pages', async () => {
    const { r, h } = await runWith(fundsCmd, { 'page-size': '2', all: true }, { records: [RECORDS[0], RECORDS[1], RECORDS[3]] });
    assert.equal(h.seen.filter((x) => x.pathname === PATHS.records).length, 2);
    assert.deepEqual(r.records.chain, { checked: 2, agree: 1 }, 'the break between the two pages is found');
});

test('funds filters: each is sent as the page sends it and held to the rows; one the platform did not apply is an error, not a shorter list', async () => {
    const { r, h } = await runWith(fundsCmd, { type: ['STATEMENT_IN'], direction: 'IN', from: '2026-10-01', to: '2026-10-07' }, {});
    assert.deepEqual(JSON.parse(h.seen[2].rawBody), { startTime: '2026-10-01', endTime: '2026-10-07', debitType: 'IN', types: ['STATEMENT_IN'], pageNum: 1, pageSize: 10 });
    assert.deepEqual(r.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked]), [['type', 'verified', 2], ['direction', 'verified', 2], ['window', 'verified', 2]]);
    assert.equal(r.records.chain, null, 'filtered rows have gaps: the chain is not asked');
    assert.match(r.records.chainNote, /gaps/);
    assert.equal('latestBalance' in r.checks, false, 'nor the newest balance');
    const { r: b } = await runWith(fundsCmd, { 'business-no': 'P80000000000000003' }, {});
    assert.deepEqual(b.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked]), [['business-no', 'verified', 1]]);
    for (const [opts, ignore] of [[{ type: ['ADVERTISE_FEE'] }, 'types'], [{ direction: 'OUT' }, 'debitType'], [{ 'business-no': 'P80000000000000001' }, 'businessNo'], [{ from: '2026-10-06' }, 'window']]) {
        await failsWith(fundsCmd, opts, { ignore: [ignore] }, (e) => mismatch(e) && /did not apply/.test(e.message));
    }
    // an empty answer checks nothing
    const { r: none } = await runWith(fundsCmd, { type: ['RECHARGE'] }, {});
    assert.deepEqual([none.filtersChecked[0].verdict, none.filtersChecked[0].unverifiable[0].reason], ['unverified', 'no_rows']);
});

test('funds: usage is checked before anything is sent', async () => {
    for (const opts of [{ view: 'x' }, { type: ['NOPE'] }, { type: ['STATEMENT_IN,NOPE'] }, { direction: 'in' }, { status: 'DONE', view: 'withdrawals' }, { from: '2026-02-30' }, { from: '2026-10-07', to: '2026-10-01' },
        { view: 'withdrawals', type: ['RECHARGE'] }, { status: 'PAY_SUCCESS' }, { 'after-sale': true }, { 'page-size': '101' }]) {
        const h = await failsWith(fundsCmd, opts, {}, usage);
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

test('funds --view withdrawals / frozen: lists never seen with a row — the total, the rows only with --raw; the after-sale list answers null with 0', async () => {
    const { r, h, out } = await runWith(fundsCmd, { view: 'withdrawals', status: 'PAY_SUCCESS', from: '2026-09-01', to: '2026-10-07' }, { withdrawals: [{ id: 1, bankAccountNo: '6222000011112222' }] });
    assert.deepEqual(Object.fromEntries(new URLSearchParams(h.seen[0].search)), { startTime: '2026-09-01', endTime: '2026-10-07', status: 'PAY_SUCCESS', pageNum: '1', pageSize: '10', sourceTypes: 'STATEMENT' });
    assert.deepEqual([r.total, r.read, r.rows, r.withheld, out.sensitive], [1, 1, null, 1, false]);
    assert.equal(JSON.stringify(out).includes('6222000011112222'), false);
    const raw = await runWith(fundsCmd, { view: 'withdrawals', raw: true }, { withdrawals: [{ id: 1, bankAccountNo: '6222000011112222' }] });
    assert.deepEqual([raw.r.rows.length, raw.out.sensitive], [1, true]);
    assert.ok(raw.h.notes.some((n) => /sensitive|bank account/.test(n)));
    const fz = await runWith(fundsCmd, { view: 'frozen', 'after-sale': true, from: '2026-09-01', to: '2026-10-07' }, {});
    assert.equal(fz.h.seen[0].pathname, PATHS.afterSaleFrozenRecords);
    assert.deepEqual(Object.fromEntries(new URLSearchParams(fz.h.seen[0].search)), { startTime: '2026-09-01 00:00:00', endTime: '2026-10-07 23:59:59', pageNum: '1', pageSize: '10' });
    assert.deepEqual([fz.r.total, fz.r.read, fz.r.complete], [0, 0, true]);
    await failsWith(fundsCmd, { view: 'frozen', 'after-sale': true }, { afterSaleTotal: 3 }, mismatch);
    const fz2 = await runWith(fundsCmd, { view: 'frozen' }, {});
    assert.equal(fz2.h.seen[0].pathname, PATHS.frozen);
});

test('funds --raw: the payee identity and the records\' ids, flagged sensitive with a warning', async () => {
    const { out, h } = await runWith(fundsCmd, { raw: true }, {});
    assert.equal(out.sensitive, true);
    assert.equal(out.result.thirdParty.alipay.bankAccountNo, '6222000011112222');
    assert.equal(out.result.records.rows[0].sellerId, 'SELLER-ID-ZZZ');
    assert.ok(h.notes.some((n) => /payee identity/.test(n)));
});

test('deposit: the account and the records over the page\'s default window (six months to today), signed as biz-finance (XYS: unsigned over HTTP)', async () => {
    const { out, h, r } = await runWith(depositCmd, {}, {});
    assert.deepEqual(h.seen.map((x) => `${x.method} ${x.pathname}${x.search}`), [`GET ${PATHS.depositAccount}`, `GET ${PATHS.depositRecords}?startTime=2026-04-08&endTime=2026-10-08&pageNum=1&pageSize=10`]);
    assert.equal(h.seen[0].headers['x-s'], undefined, 'an XYS app is sent unsigned over HTTP');
    assert.deepEqual([r.window.from, r.window.to], ['2026-04-08', '2026-10-08']);
    assert.deepEqual(r.checks, { balanceParts: true, standardParts: true, detailSum: true, latestBalance: true });
    assert.deepEqual(r.records.ownBalance, { checked: 2, agree: 2 });
    assert.deepEqual(r.records.chain, { checked: 1, agree: 1 });
    assert.deepEqual([r.complete, out.sensitive], [true, false]);
    assert.equal(JSON.stringify(out).includes('ZZZ'), false);
    const later = await runWith(depositCmd, {}, { deposits: [{ ...DEPOSITS[0], balanceAfterChange: 2501, balanceBeforeChange: 1001 }, DEPOSITS[1]] });
    assert.equal(later.r.checks.latestBalance, false);
    assert.equal(later.r.complete, false);
    const gap = await runWith(depositCmd, {}, { deposits: [DEPOSITS[0], deposit('2026-05-01 10:00:00', 300, 0, 1)] });
    assert.deepEqual(gap.r.records.chain, { checked: 1, agree: 0 });
    assert.match(gap.r.problems.join('\n'), /do not chain/);
    assert.equal(gap.r.complete, false);
    const w = await runWith(depositCmd, { from: '2026-06-01', to: '2026-09-30' }, {});
    assert.deepEqual([w.r.records.total, 'latestBalance' in w.r.checks], [1, false], 'a window that does not reach today does not end at the balance');
    assert.equal((await runWith(depositCmd, { from: '2026-01-01', to: '2026-10-08' }, {})).r.checks.latestBalance, true, 'one that reaches today does');
    for (const opts of [{ from: '2026-13-01' }, { from: '2026-10-08', to: '2026-10-01' }]) assert.equal((await failsWith(depositCmd, opts, {}, usage)).seen.length, 0);
    assert.equal(h.seen.some((x) => WRITES.test(x.pathname)), false);
});

test('settle-bills: the page\'s requests and default window (one calendar month back to now, to the second); rows held to the status and the window', async () => {
    const { out, h, r } = await runWith(settleCmd, {}, {});
    assert.deepEqual(h.seen.map((x) => `${x.method} ${x.pathname}`), [`POST ${PATHS.storeInfo}`, `POST ${PATHS.pageConfig}`, `POST ${PATHS.settleList}`]);
    assert.deepEqual(h.seen.map((x) => JSON.parse(x.rawBody)), [{ transform: false }, {},
        { timeType: 'SETTLE_TIME', startTime: '2026-09-08 14:35:50', endTime: '2026-10-08 14:35:50', settleStatus: 'SUCCESS', pageNum: 1, pageSize: 10 }]);
    assert.equal(h.seen[0].headers['x-s'], undefined, 'biz-finance is XYS: unsigned over HTTP');
    assert.deepEqual([r.total, r.rows.length, r.complete], [2, 2, true], 'the row settled on 09-05 is outside the month');
    assert.deepEqual(r.checks.income, { checked: 2, agree: 2 });
    assert.deepEqual(r.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked]), [['settleStatus', 'verified', 2], ['window', 'verified', 2]]);
    assert.deepEqual(r.store, { settlePeriod: 7, switchNewBill: 'Y', switchDefaultNewBill: 'Y' });
    assert.equal(r.columns.SELLER_INCOME.title, '动账金额（元）');
    assert.equal(out.sensitive, false);
    assert.equal(JSON.stringify(out).includes('ZZZ'), false);
    const days = await runWith(settleCmd, { from: '2026-09-01', to: '2026-10-07' }, {});
    assert.deepEqual(JSON.parse(days.h.seen[2].rawBody).startTime, '2026-09-01 00:00:00');
    assert.equal(days.r.total, 3);
    // the platform not applying the window, or answering another status: an error, not rows
    await failsWith(settleCmd, {}, { ignore: ['window'] }, (e) => mismatch(e) && /outside/.test(e.message));
    await failsWith(settleCmd, {}, { bills: [bill(7, { status: 'INIT', created: '2026-10-01 00:00:00' })], ignore: ['window'] }, (e) => mismatch(e) && /SETTLE_STATUS = SUCCESS/.test(e.message));
    await failsWith(settleCmd, {}, { innerFail: true }, (e) => e.code === 'PLATFORM_ERROR');
    assert.equal(h.seen.some((x) => WRITES.test(x.pathname)), false);
});

test('settle-bills --view pending: by order time, newest first, with what is still to be settled', async () => {
    const { r, h } = await runWith(settleCmd, { view: 'pending' }, {});
    assert.deepEqual(h.seen.map((x) => x.pathname), [PATHS.storeInfo, PATHS.pageConfig, PATHS.settleList, PATHS.preIncome]);
    assert.deepEqual(JSON.parse(h.seen[2].rawBody), { sortBy: 'ORDER_CREATE_TIME', sortOrder: 'DESC', settleStatus: 'INIT', timeType: 'ORDER_CREATE_TIME', startTime: '2026-09-08 14:35:50', endTime: '2026-10-08 14:35:50', pageNum: 1, pageSize: 10 });
    assert.equal(h.seen[3].rawBody, h.seen[2].rawBody, 'the summary is asked with the list\'s body, as the page does');
    assert.deepEqual([r.rows.length, r.toBeSettled.allAmount, r.toBeSettled.checks.parts, r.complete], [2, 190, true, true]);
    assert.equal(r.rows[0].TOTAL_CPS_COMMISSION, null, 'no value: missing, and the sum still holds without it');
    assert.deepEqual(r.checks.out, { checked: 2, agree: 2 });
    const unsorted = await runWith(settleCmd, { view: 'pending' }, { bills: [...PENDING].reverse() });
    assert.match(unsorted.r.problems.join('\n'), /not newest first/);
    assert.equal(unsorted.r.complete, false);
    assert.equal((await failsWith(settleCmd, { view: 'later' }, {}, usage)).seen.length, 0);
});

test('settle-bills --raw / --full: the seller id (sensitive) and the goods image', async () => {
    const { out } = await runWith(settleCmd, { raw: true, full: true }, {});
    assert.equal(out.sensitive, true);
    assert.deepEqual([out.result.rows[0].SELLER_ID, out.result.rows[0].GOODS_IMAGE], ['SELLER-ID-ZZZ', 'https://img.example/IMAGE-ZZZ.jpg']);
    assert.equal('withheld' in out.result || 'omitted' in out.result, false);
});

test('settle-bills --view daily: the page\'s default window (yesterday and the month before), the bills held to their sums, the period type and the window', async () => {
    const { out, h, r } = await runWith(settleCmd, { view: 'daily' }, {});
    assert.deepEqual(h.seen.map((x) => x.pathname), [PATHS.storeInfo, PATHS.periodList]);
    assert.deepEqual(JSON.parse(h.seen[1].rawBody), { periodType: 'DAY', timeType: 'SETTLE_TIME', startTime: '2026-09-07 00:00:00', endTime: '2026-10-08 00:00:00', pageNum: 1, pageSize: 10 });
    assert.deepEqual([r.window.from, r.window.to, r.total, r.rows.length, r.complete], ['2026-09-07', '2026-10-07', 2, 2, true], 'the bill of 09-01 is outside');
    assert.deepEqual(r.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked]), [['periodType', 'verified', 2], ['window', 'verified', 2]]);
    assert.ok(Object.values(r.checks).every((c) => c.checked > 0 && c.agree === c.checked));
    assert.equal(out.sensitive, false);
    assert.equal(JSON.stringify(out).includes('ZZZ'), false);
    const days = await runWith(settleCmd, { view: 'daily', from: '2026-09-01', to: '2026-09-29' }, {});
    assert.deepEqual([JSON.parse(days.h.seen[1].rawBody).startTime, JSON.parse(days.h.seen[1].rawBody).endTime, days.r.total], ['2026-09-01 00:00:00', '2026-09-30 00:00:00', 2]);
    await failsWith(settleCmd, { view: 'daily' }, { ignore: ['window'] }, (e) => mismatch(e) && /outside/.test(e.message));
    await failsWith(settleCmd, { view: 'daily' }, { periodBills: MONTHLY.map((b) => ({ ...b, startTime: '2026-10-01', endTime: '2026-10-02 00:00:00' })) }, (e) => mismatch(e) && /periodType = DAY/.test(e.message));
    // the page's default at a month end: today minus a calendar month (clamped), minus a day — not yesterday minus a month
    const h31 = harness(platform({}));
    h31.ctx.now = () => new Date('2026-03-31T04:00:00Z');
    const r31 = (await settleCmd.run({ view: 'daily' }, h31.ctx)).result;
    assert.deepEqual([r31.window.from, r31.window.to], ['2026-02-27', '2026-03-30']);
    for (const opts of [{ view: 'daily', to: '2026-10-08' }, { view: 'daily', from: '2026-10-07', to: '2026-10-01' }, { view: 'daily', full: true }, { view: 'daily', from: '2026-9-1' }]) {
        assert.equal((await failsWith(settleCmd, opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
    }
});

test('settle-bills --view monthly: the page\'s default window (last month and the nine before), the shop\'s identity withheld', async () => {
    const { out, h, r } = await runWith(settleCmd, { view: 'monthly' }, {});
    assert.deepEqual(JSON.parse(h.seen[1].rawBody), { periodType: 'MONTH', timeType: 'SETTLE_TIME', startTime: '2025-12-01 00:00:00', endTime: '2026-10-01 00:00:00', pageNum: 1, pageSize: 10 });
    assert.deepEqual([r.window.from, r.window.to, r.total], ['2025-12', '2026-09', 1]);
    assert.ok(r.withheld.includes('ext.uniformCode') && r.withheld.includes('shopName'));
    assert.equal(JSON.stringify(out).includes('ZZZ'), false);
    const raw = await runWith(settleCmd, { view: 'monthly', raw: true }, {});
    assert.deepEqual([raw.out.sensitive, raw.r.rows[0].companyName], [true, 'COMPANY-ZZZ']);
    assert.ok(raw.h.notes.some((n) => /credit code/.test(n)));
    const one = await runWith(settleCmd, { view: 'monthly', from: '2026-09', to: '2026-09' }, {});
    assert.deepEqual([JSON.parse(one.h.seen[1].rawBody).startTime, JSON.parse(one.h.seen[1].rawBody).endTime], ['2026-09-01 00:00:00', '2026-10-01 00:00:00']);
    for (const opts of [{ view: 'monthly', to: '2026-11' }, { view: 'monthly', from: '2026-9' }, { view: 'monthly', from: '2026-09-01' }, { view: 'monthly', from: '2026-13' }, { view: 'monthly', from: '2026-09', to: '2026-08' }]) {
        assert.equal((await failsWith(settleCmd, opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
    }
    assert.equal((await runWith(settleCmd, { view: 'monthly', to: '2026-10' }, {})).r.window.to, '2026-10', 'this month is offered');
    for (const from of ['2025-xx', '2025-00']) assert.equal((await failsWith(settleCmd, { view: 'monthly', from }, {}, (e) => usage(e) && /must be a month/.test(e.message))).seen.length, 0, from);
    const wrong = await runWith(settleCmd, { view: 'monthly' }, { periodBills: [periodBill(9, { type: 'MONTH', start: '2026-09-01 00:00:00', end: '2026-10-01 00:00:00', over: { totalCount: 5 } })] });
    assert.deepEqual([wrong.r.complete, wrong.r.checks.counts.agree], [false, 0], 'a bill that does not add up leaves the result incomplete');
});

test('every POST the finance commands send is a registered read; nothing they send is a withdrawal, recharge, binding, export or check', async () => {
    const seen = [];
    for (const [cmd, opts] of [[fundsCmd, {}], [fundsCmd, { view: 'withdrawals' }], [fundsCmd, { view: 'frozen' }], [fundsCmd, { view: 'frozen', 'after-sale': true }], [depositCmd, {}], [settleCmd, {}], [settleCmd, { view: 'pending' }],
        [settleCmd, { view: 'daily' }], [settleCmd, { view: 'monthly' }]]) {
        seen.push(...(await runWith(cmd, opts, {})).h.seen);
    }
    for (const s of seen) assert.ok(isReadRequest(s.method, s.pathname), `${s.method} ${s.pathname}`);
    assert.equal(seen.some((s) => WRITES.test(s.pathname)), false);
    assert.deepEqual([...new Set(seen.map((s) => s.pathname))].sort(), Object.values(PATHS).sort(), 'exactly the endpoints listed in src/ark/finance.mjs');
    for (const p of [PATHS.settleList, PATHS.preIncome, PATHS.pageConfig, PATHS.storeInfo, PATHS.records, PATHS.periodList]) assert.ok(isReadRequest('POST', p), p);
    for (const p of ['/api/suez/finance/accountforweb/canWithdraw', '/api/suez/finance/accountforweb/exportAccountRecord', '/api/edith/settlebill/export_bill', '/api/edith/settlebill/query_export_record_list',
        '/api/edith/settlebill/get_bill_download_url', '/rfsettlemng/bill/generate_bill_download_url']) {
        assert.equal(isReadRequest('POST', p), false, p);
    }
});

test('through the CLI: a bad finance option exits 2 without touching the browser; the three commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['funds', '--type', 'NOPE'], ['deposit', '--from', 'x'], ['settle-bills', '--view', 'x']]) {
            const r = await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint });
            assert.equal(r.code, 2, argv.join(' '));
        }
        assert.equal(chrome.count(), 0);
        const help = await cli(['--help'], {});
        for (const c of ['funds', 'deposit', 'settle-bills']) assert.match(help.stdout, new RegExp(`\\n  ${c} `));
    } finally { await chrome.close(); }
});

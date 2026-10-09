// `qianchuan balance`: the advertiser account's balances (QC-01) — the per-type balance list every 千川 page's header
// reads, and the home page's total with its warning flags.
//
// Same requests the pages send (captured 2026-09-28), both GET with the account's aavid and gfversion (the page's
// a_bogus is added by its SDK and is not sent here; its app headers X-CSRFToken, qc-sid, qc-date, qc-auth, qc-key are
// not sent either):
//   types  GET /ad/api/v1/account/finance/get-adv-balance   28 requests on 11 pages (the header widget), one answer shape;
//          GET /ad/api/v1/account/finance/get_adv_balance   the same answer, sent by the 全域推广 / 标准推广 pages (3 requests).
//          --form picks the spelling; their `data` was identical in the capture, so neither is preferred by evidence
//          except that the first is on every page.
//   summary GET /ad/api/v1/account/home/total-balance        the home page only (1 request).
//
// Answer contract (seen 2026-09-28):
//   types: { data: { balanceInfos: { "<code>": { advBalanceType: <code>, valid: "<digits>", total?: "<digits>",
//            frozen?: "<digits>", balanceDetails?: [] } } }, status_code, message } — 11 codes on the captured account
//            (1, 2, 3, 9, 10, 11, 12, 13, 16, 17, 18); code 17 came with valid only, code 12 with total, valid and an
//            (empty) balanceDetails list. Every amount is a STRING of digits.
//   summary: { data: { totalBalance, totalBalanceValid, totalBalanceFrozen, totalGrantBalance, totalNonGrantBalance,
//            totalOrderBalance, totalBrandBalanceValid, totalBrandBalanceFrozen: "<digits>",
//            ecpWarningNotices: { "<configType>": { hasConfig, hasWarn, advBudgetBalanceInsufficientCounts } } }, … }
//
// Codes: the names are the 千川 front end's own enum AdvBalanceType, read from the captured bundle text (2026-09-28).
// They are identifiers, not the page's Chinese labels — the widget's own chunk was not in the captures, so how the page
// labels each code is unverified. Relations seen inside the one capture, kept as observations (not checked in code):
// total-balance's totalBalance (and its Valid and NonGrant twins) equals code 9's total, and code 9 equals code 10 plus
// code 16. A code this tool has no name for stays its code with name null.
//
// Units: UNVERIFIED. The amounts are the platform's own digit strings and are passed through unchanged (they can be
// longer than a double holds exactly). Plan budgets in this tool are 1/100000 yuan (checked against the page's text),
// but no balance has been compared with a number the page shows, so no yuan value is derived here.
//
// Not seen: a non-empty balanceDetails, the accounts of other types (agency, brand), a non-zero warning, and an EMPTY
// balanceInfos map — which is SCHEMA_MISMATCH here (an account always had its type rows, zero amounts included), so it can
// never be read as "no balance". An empty (or missing) ecpWarningNotices is warnings null: unknown, not "no warning".

import { objectField, readJson } from '../../read.mjs';
import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    ACCOUNT_HELP, ACCOUNT_OPTIONS, ONLY_OPTIONS, accountGet, checkAccountOption, digitsField, mismatch, onlyHelp, onlySections,
    qianchuanContext, warningNotices,
} from './common.mjs';

export const FORMS = Object.freeze({
    dash: '/ad/api/v1/account/finance/get-adv-balance',
    underscore: '/ad/api/v1/account/finance/get_adv_balance',
});
const TOTAL_PATH = '/ad/api/v1/account/home/total-balance';
const SECTIONS = ['types', 'summary'];

/** AdvBalanceType, the front end's enum (captured bundle, 2026-09-28). */
export const ADV_BALANCE_TYPES = Object.freeze({
    1: 'AccountGeneral', 2: 'AccountBidding', 3: 'AccountBrand', 4: 'SharedGrantBidding', 5: 'SharedWalletGeneral',
    6: 'SharedWalletBidding', 7: 'SharedWalletBrand', 8: 'SharedWalletTotal', 9: 'BiddingPromotionTotal',
    10: 'BiddingGeneralAccountTotal', 11: 'AccountTotal', 12: 'Commission', 13: 'RefundFeeSubsidy', 14: 'UserPlanCoupons',
    15: 'SharedWalletBiddingPromotionTotal', 16: 'GoodDirectPay', 17: 'RecentExpiringCommission', 18: 'RecentExpiringRefundFeeSubsidy',
});

export const options = {
    ...ACCOUNT_OPTIONS, ...ONLY_OPTIONS, form: { type: 'string' }, raw: { type: 'boolean' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan balance — the advertiser account's balances (read only)

  --form <f>           dash (default: /finance/get-adv-balance, the header widget on every page) | underscore
                       (/finance/get_adv_balance, sent by the 全域推广 / 标准推广 pages; the same data when captured)
${onlyHelp(SECTIONS)}${ACCOUNT_HELP}  --raw                keep the platform's whole answer of each section instead of the projection
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

types: one row per balance type code the account has (the front end's enum name, or null for a code it has no name for),
each with total / valid / frozen. summary: the home page's totals and its warning flags (config type 1 = AdvertiserBalance).
Amounts are the platform's own digit strings, unchanged; their UNIT is not verified (no yuan conversion is applied).
The names are the front end's identifiers, not the page's Chinese labels. A missing amount is null, a zero stays "0". A missing
or an empty balanceInfos map is an error (SCHEMA_MISMATCH), never "no balance": every captured answer listed the account's
balance types, zero amounts included. A summary answer with an empty or missing ecpWarningNotices has warnings null (unknown),
not "no warning".
`;

/** The per-type rows of a get-adv-balance answer, checked against the contract above. */
export function balanceTypes(json, what) {
    const data = objectField(json, 'data', what);
    const infos = objectField(data, 'balanceInfos', what);
    // Every capture listed the account's balance types (11 codes, zero amounts included). An empty map is a form this
    // command was not built on — and would read as "the account has no balance" — so it is refused, not reported.
    if (Object.keys(infos).length === 0) {
        throw mismatch(what, '"balanceInfos" is an empty object, but every captured answer listed the account\'s balance types (11 codes, zero amounts included)');
    }
    return Object.entries(infos).map(([key, e]) => {
        if (!/^\d+$/.test(key)) throw mismatch(what, `balanceInfos key "${key}" is not a balance type code`);
        if (!e || typeof e !== 'object' || Array.isArray(e)) throw mismatch(what, `balanceInfos.${key} is not an object`);
        if (e.advBalanceType !== Number(key)) {
            throw mismatch(what, `balanceInfos.${key}.advBalanceType is ${JSON.stringify(e.advBalanceType ?? null)}, not ${key}`);
        }
        if (e.balanceDetails !== undefined && !Array.isArray(e.balanceDetails)) throw mismatch(what, `balanceInfos.${key}.balanceDetails is not a list`);
        const at = `${what} balanceInfos.${key}`;
        return {
            advBalanceType: Number(key),
            name: ADV_BALANCE_TYPES[key] ?? null,
            total: digitsField(e, 'total', at),
            valid: digitsField(e, 'valid', at, { required: true }),
            frozen: digitsField(e, 'frozen', at),
            balanceDetails: e.balanceDetails ?? null,
        };
    }).sort((a, b) => a.advBalanceType - b.advBalanceType);
}

/** The totals block of a total-balance answer, checked against the contract above. */
export function balanceTotal(json, what) {
    const data = objectField(json, 'data', what);
    return {
        totalBalance: digitsField(data, 'totalBalance', what, { required: true }),
        totalBalanceValid: digitsField(data, 'totalBalanceValid', what),
        totalBalanceFrozen: digitsField(data, 'totalBalanceFrozen', what),
        totalGrantBalance: digitsField(data, 'totalGrantBalance', what),
        totalNonGrantBalance: digitsField(data, 'totalNonGrantBalance', what),
        totalOrderBalance: digitsField(data, 'totalOrderBalance', what),
        totalBrandBalanceValid: digitsField(data, 'totalBrandBalanceValid', what),
        totalBrandBalanceFrozen: digitsField(data, 'totalBrandBalanceFrozen', what),
        warnings: warningNotices(data, what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const form = opts.form ?? 'dash';
    if (!Object.hasOwn(FORMS, form)) throw usageError(`--form must be ${Object.keys(FORMS).join(' or ')}`);
    const sections = onlySections(opts, SECTIONS);
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const result = {
            site: site.id, command: 'balance', form, sections,
            amounts: 'the platform\'s own digit strings; unit not verified, no conversion applied',
        };
        const raw = {};
        if (sections.includes('types')) {
            const what = '账户余额 get-adv-balance';
            const json = await readJson(t, site, accountGet(site, account, FORMS[form]), { what });
            const types = balanceTypes(json, what);
            if (opts.raw) raw.types = json;
            else result.types = types;
        }
        if (sections.includes('summary')) {
            const what = '账户余额 total-balance';
            const json = await readJson(t, site, accountGet(site, account, TOTAL_PATH), { what });
            const summary = balanceTotal(json, what);
            if (opts.raw) raw.summary = json;
            else result.summary = summary;
        }
        if (opts.raw) result.raw = raw;
        return { result };
    } finally {
        t.close();
    }
}

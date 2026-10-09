// `qianchuan budget`: the advertiser account's own daily budget, its shared budget and how many budget updates it has
// left (QC-01, and the read side of QC-08). Plan budgets are in `uni-campaigns` / `campaign-detail`, not here.
//
// Same requests the 全域推广 / 标准推广 pages send (captured 2026-09-28), all GET with the account's aavid and gfversion
// (the page's a_bogus and app headers are not sent):
//   account    GET /ad/api/v1/account/daily-budget/get-account-budget              5 requests (home page and the plan pages)
//   shared     GET /ad/api/v1/account/finance/get-shared-budget                    4 requests (the plan pages)
//   remaining  GET /ad/api/v1/account/agw/daily-budget/get-remain-update-times     4 requests (the plan pages)
//
// Answer contract (seen 2026-09-28):
//   account:   { data: { accountBudget: { budget: "<digits>", deliveryStatus: "<digits>", budgetMode: <int> },
//              ecpWarningNotices: { "<configType>": { hasConfig, hasWarn, advBudgetBalanceInsufficientCounts } } }, … }
//   shared:    { data: { AvailableBudget: "<digits>", SharedBudgetDetail: {} }, … }
//   remaining: { data: { remainNum: "<digits>" }, status_code, message: "ok" }
// The captured account had no daily budget set: budget "0", budgetMode -1, deliveryStatus "0", one warning entry with
// nothing configured; AvailableBudget was the largest signed 64-bit integer (9223372036854775807) and SharedBudgetDetail an
// empty object — the look of "no shared budget", which is a reading, not something the platform said; remainNum was a
// two-digit count, which by the endpoint's name is the number of daily-budget updates still allowed today (unverified).
//
// Codes: budgetMode is the front end's enum BudgetMode (INFINITE -1, PERDAY 0, TOTAL 1, captured bundles 2026-09-28; the
// same enum reads a plan's 0 as "每日…元" on the page, and here -1 sat with a budget of "0"). deliveryStatus is matched
// to the front end's AdvertiserDeliveryStatus (ENABLE 0, OFFLINE_BUDGET 1, PRE_OFFLINE_BUDGET 2) by the field's name only.
// The warning key is ConfigType (see common.mjs). An unknown code keeps its number and a null name.
//
// Units: UNVERIFIED. budget and AvailableBudget are the platform's own digit strings, unchanged; only zero (budget) and the
// 64-bit maximum (AvailableBudget) were seen, so nothing was compared with a number the page shows. Plan budgets are
// 1/100000 yuan (checked against the page); that is not assumed for these two.
//
// Not seen: a non-zero account budget, a non-empty SharedBudgetDetail (its rows are passed through as the platform's
// object), a warning that is set, and an empty ecpWarningNotices map (warnings null: it says nothing, so it is unknown).

import { objectField, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    ACCOUNT_HELP, ACCOUNT_OPTIONS, BUDGET_MODES, ONLY_OPTIONS, accountGet, checkAccountOption, countField, digitsField, intField,
    mismatch, onlyHelp, onlySections, qianchuanContext, warningNotices,
} from './common.mjs';

const PATHS = Object.freeze({
    account: '/ad/api/v1/account/daily-budget/get-account-budget',
    shared: '/ad/api/v1/account/finance/get-shared-budget',
    remaining: '/ad/api/v1/account/agw/daily-budget/get-remain-update-times',
});
const SECTIONS = ['account', 'shared', 'remaining'];
const INT64_MAX = '9223372036854775807';

/** AdvertiserDeliveryStatus, the front end's enum (captured bundle, 2026-09-28). */
export const ADVERTISER_DELIVERY_STATUS = Object.freeze({ 0: 'ENABLE', 1: 'OFFLINE_BUDGET', 2: 'PRE_OFFLINE_BUDGET' });

export const options = {
    ...ACCOUNT_OPTIONS, ...ONLY_OPTIONS, raw: { type: 'boolean' },
    ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan budget — the advertiser account's daily budget, shared budget and remaining budget updates (read only)

${onlyHelp(SECTIONS)}${ACCOUNT_HELP}  --raw                keep the platform's whole answer of each section instead of the projection
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

account: budget (digits string; "0" with budgetMode -1 INFINITE is how an account with no daily budget answered), the delivery
status code, and the warning flags (warnings is null — unknown, not "no warning" — when the answer has none or an empty map;
every captured answer had an entry). shared: availableBudget (digits string; the largest 64-bit integer was seen on an
account with no shared budget, flagged as availableBudgetIsInt64Max — a reading, not the platform's word) and the detail
object. remaining: the platform's count of budget updates still allowed today (by the endpoint's name).
Amounts are the platform's own strings; their UNIT is not verified (no yuan conversion is applied). Plan budgets are in
"qianchuan campaign-detail". Names come from the front end's enums; an unknown code stays a code with name null.
`;

/** The account budget block of a get-account-budget answer, checked against the contract above. */
export function accountBudgetOf(json, what) {
    const data = objectField(json, 'data', what);
    const b = objectField(data, 'accountBudget', what);
    const budgetMode = intField(b, 'budgetMode', what);
    const deliveryStatus = countField(b, 'deliveryStatus', what);
    return {
        budget: digitsField(b, 'budget', what, { required: true }),
        budgetMode,
        budgetModeName: budgetMode === null ? null : (BUDGET_MODES[budgetMode] ?? null),
        deliveryStatus,
        deliveryStatusName: deliveryStatus === null ? null : (ADVERTISER_DELIVERY_STATUS[deliveryStatus] ?? null),
        warnings: warningNotices(data, what),
    };
}

/** The shared budget block of a get-shared-budget answer, checked against the contract above. */
export function sharedBudgetOf(json, what) {
    const data = objectField(json, 'data', what);
    const availableBudget = digitsField(data, 'AvailableBudget', what, { required: true });
    const detail = data.SharedBudgetDetail;
    if (detail !== undefined && detail !== null && (typeof detail !== 'object' || Array.isArray(detail))) {
        throw mismatch(what, `"SharedBudgetDetail" is ${Array.isArray(detail) ? 'a list' : `a ${typeof detail}`}, not an object`);
    }
    return { availableBudget, availableBudgetIsInt64Max: availableBudget === INT64_MAX, detail: detail ?? null };
}

/** The remaining-updates block of a get-remain-update-times answer, checked against the contract above. */
export function remainingOf(json, what) {
    const data = objectField(json, 'data', what);
    return { remainingUpdates: countField(data, 'remainNum', what, { required: true }) };
}

const PARSERS = { account: accountBudgetOf, shared: sharedBudgetOf, remaining: remainingOf };
const WHAT = { account: '账户预算 get-account-budget', shared: '共享预算 get-shared-budget', remaining: '预算剩余修改次数 get-remain-update-times' };

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const sections = onlySections(opts, SECTIONS);
    checkAccountOption(opts);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const result = {
            site: site.id, command: 'budget', sections,
            amounts: 'the platform\'s own strings; unit not verified, no conversion applied',
        };
        const raw = {};
        for (const section of sections) {
            const json = await readJson(t, site, accountGet(site, account, PATHS[section]), { what: WHAT[section] });
            const projected = PARSERS[section](json, WHAT[section]);
            if (opts.raw) raw[section] = json;
            else result[section] = projected;
        }
        if (opts.raw) result.raw = raw;
        return { result };
    } finally {
        t.close();
    }
}

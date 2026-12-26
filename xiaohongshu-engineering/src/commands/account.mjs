// `account`: who is logged in to 乘风, the ad account's balance, and its new-customer status. Read only.
//
// Five reads, all captured on the new-customer-trial page load (2026-09-28). user/info also carries tokens
// (encryptionLoginAT, imUserToken) and contact data; only the allow-listed fields below are ever output.

import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, pick, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS };

export const help = `xhs account — the 乘风 ad account: identity, balance, new-customer status (read only, 5 requests)

${PAGE_HELP}
Reads user/info, advertiser/balance, new/customer/v2, authorize/r2/user and coupon/querylist_new_cust.
Tokens and contact fields of user/info are never output. \`balance\` is as the platform sends it: the fields whose names contain Balance, Budget or Spend are 分 (the page divides
them by 100 and shows 元); \`balanceYuan\` is the same fields as the page shows them.
`;

export const USER_FIELDS = Object.freeze([
    'userId', 'sellerId', 'vSellerId', 'advertiserId', 'mpSellerId', 'roleType', 'backRoleType', 'sellerType',
    'subAccount', 'superAdminFlag', 'newRegisterUser', 'isFriendlySeller', 'hasSigned', 'fromArk', 'sme',
    'shadowType', 'sellerRelationState', 'isStrongRelation', 'userAccountStatus',
]);

export const READS = Object.freeze([
    ['user', 'ad:/user/info', {}],
    ['balance', 'ad:/advertiser/balance', {}],
    ['newCustomer', 'ad:/new/customer/v2', { method: 'POST' }],
    ['r2Authorize', 'ad:/authorize/r2/user', {}],
    ['coupons', 'ad:/coupon/querylist_new_cust', { method: 'POST' }],
]);

/**
 * The balance fields in 元, as the page shows them. The page's `updateAccountFund` (ads-cf module 77623, the `accountFund` store) takes the answer of advertiser/balance and, for every
 * field whose name contains "Balance", "Budget" or "Spend" (case as written) except `scheduledLimitBudget` and `limitDayBudget`, stores `(Number(value) / 100).toFixed(2)`; its tooltips
 * print those with 「元」. So those fields of the answer are 分 (12345 is 123.45 元). A value that is not a number is null here (the page would show "NaN"). Pure; exported for tests.
 */
export function balanceInYuan(balance) {
    if (balance === null || typeof balance !== 'object' || Array.isArray(balance)) return null;
    const out = {};
    for (const [key, value] of Object.entries(balance)) {
        if (!/Balance|Budget|Spend/.test(key) || key === 'scheduledLimitBudget' || key === 'limitDayBudget') continue;
        const n = typeof value === 'string' && value.trim() === '' ? NaN : Number(value);
        out[key] = value === null || !Number.isFinite(n) ? null : (n / 100).toFixed(2);
    }
    return out;
}

/** Shape the five answers. Pure; exported for tests. */
export function accountResult(answers) {
    const user = answers.user ?? {};
    const coupons = answers.coupons ?? {};
    return {
        user: { ...pick(user, USER_FIELDS), permissionsCount: Array.isArray(user.permissions) ? user.permissions.length : null },
        balance: answers.balance ?? null,
        balanceYuan: balanceInYuan(answers.balance ?? null),
        units: {
            balance: '分 for every field whose name contains Balance, Budget or Spend (except scheduledLimitBudget and limitDayBudget): as the platform sends them, 12345 is 123.45 元',
            balanceYuan: '元 as the page shows them: (value / 100).toFixed(2), the same fields',
            source: 'page code: ads-cf module 77623 (store accountFund, updateAccountFund) divides those fields by 100 and prints them with 「元」; no figure the page displays was compared (the account\'s own 乘风 page was not reachable)',
        },
        newCustomer: answers.newCustomer ?? null,
        r2Authorize: answers.r2Authorize ?? null,
        newCustomerCoupons: {
            total: coupons.total ?? null,
            leftTotalAmount: coupons.leftTotalAmount ?? null,
            couponTotalDenomination: coupons.couponTotalDenomination ?? null,
            listed: Array.isArray(coupons.data) ? coupons.data.length : null,
        },
    };
}

export async function run(opts, ctx) {
    ctx.note(`reading ${READS.length} requests from 乘风 (read only)`);
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const answers = {};
        for (const [key, path, o] of READS) {
            answers[key] = (await readPlatform(t, req(site, path, o), { timeoutMs })).data;
        }
        return { result: { site: site.id, ...accountResult(answers) } };
    });
}

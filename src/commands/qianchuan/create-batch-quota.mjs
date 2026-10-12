// The account's plan quota, for the batch (`qianchuan plan-create-batch`): read once, before anything is created, and set against the number of targets. Not a command: it exports no `run`.
//
// THE READ is the pair of requests `qianchuan quota` sends (quota.mjs; the page's own: GET adv_quota_data and GET check-adv-quota-data with CampaignType 1), read through the batch's own
// write transport and checked by quota.mjs's own functions (diagnosisPage, checkPage: a figure that is missing or is not a whole number is SCHEMA_MISMATCH, never a null). The two paths are
// repeated here because quota.mjs keeps them to itself; test/qianchuan-create-batch-quota.test.mjs holds them equal to what `qianchuan quota` sends.
//
// WHAT THE FIGURES ARE. totalQuota and usedQuota are the 标准推广 (feed, CampaignType 1) plan quota. In the 2026-09-28 capture totalQuota equalled the feed block's maxQuotaCount (and not the
// search block's), and usedQuota was 0 — on a day the account had 全域 plans (24 of them were read that evening), so it is NOT shown that a 全域 plan counts against this quota. The
// batch therefore blocks on it only when the read is UNAMBIGUOUS, and says in the result what it read and what it did not establish:
//   - both reads answered and passed the shape checks of quota.mjs;
//   - the two reads agree about the total (check-adv-quota-data's totalQuota equals the feed block's maxQuotaCount — the pairing the capture showed);
//   - the total is a whole number above 0 (a total of 0 is not read as "no plan may be made": nothing shows what 0 means);
//   - then remaining = total − used (never below 0), and the batch is blocked when it has more targets than that.
// Anything else — a read that failed in a way that is not a wall or a lost login, figures that disagree, a total of 0 — is reported (verdict NOT_READ / AMBIGUOUS) and blocks nothing:
// the platform still decides, target by target, and a refusal stops the batch where it happens. A wall (76) or a lost login (77) is NOT a failed quota read: it stops the run (the caller
// rethrows it).

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { accountQuery } from './common.mjs';
import { checkPage, diagnosisPage } from './quota.mjs';

const site = SITES.qianchuan;

/** The two paths `qianchuan quota` reads (kept in step with quota.mjs by test/qianchuan-create-batch-quota.test.mjs). */
export const QUOTA_PATHS = Object.freeze({
    diagnosis: '/ad/marketing/data/api/v1/diagnosis/adv_quota_data',
    check: '/ad/api/tool/v1/quota/check-adv-quota-data',
});
/** The only CampaignType the page sends (1 = FEED). */
export const QUOTA_CAMPAIGN_TYPE = 1;

export const VERDICT = Object.freeze({ FITS: 'FITS', EXCEEDS: 'EXCEEDS', AMBIGUOUS: 'AMBIGUOUS', NOT_READ: 'NOT_READ' });

/**
 * The two reads, in the order `qianchuan quota` makes them. Throws what readJson throws (a wall, a lost login, a refusal, a changed shape): the caller tells a stop from a failed read.
 * @returns {Promise<{ totalQuota: number|string, usedQuota: number|string, feedMaxQuotaCount: number|string, isNewAdv: boolean }>}
 */
export async function readQuota(t, account) {
    const diagnosisWhat = '配额诊断 adv_quota_data';
    const diagnosis = diagnosisPage(await readJson(t, site, buildRequest({ site, path: QUOTA_PATHS.diagnosis, query: accountQuery(account) }), { what: diagnosisWhat }), diagnosisWhat);
    const checkWhat = '配额使用 check-adv-quota-data';
    const usage = checkPage(await readJson(t, site, buildRequest({
        site, path: QUOTA_PATHS.check, query: { CampaignType: String(QUOTA_CAMPAIGN_TYPE), ...accountQuery(account) },
    }), { what: checkWhat }), checkWhat);
    return { totalQuota: usage.totalQuota, usedQuota: usage.usedQuota, feedMaxQuotaCount: diagnosis.feed.maxQuotaCount, isNewAdv: diagnosis.feed.isNewAdv };
}

/** What is established and what is not, said with every verdict. */
export const QUOTA_BASIS = 'this is the 标准推广 (feed, CampaignType 1) plan quota; whether a 全域 plan counts against it is not established (in the 2026-09-28 capture usedQuota read 0 on a day the account had 全域 plans)';

/**
 * The batch against the quota. `figures` is readQuota's answer, or null when the read failed (`failure` then says how, as words).
 * @returns {{ asked: true, read: boolean, verdict: string, blocks: boolean, needed: number, totalQuota?: number|string, usedQuota?: number|string, remaining?: number, basis: string, note: string }}
 */
export function quotaVerdict({ figures, failure = null, needed }) {
    const base = { asked: true, needed, basis: QUOTA_BASIS };
    if (figures === null || figures === undefined) {
        return { ...base, read: false, verdict: VERDICT.NOT_READ, blocks: false, note: `the quota could not be read (${failure ?? 'no reason given'}); nothing is blocked on it, the platform decides target by target` };
    }
    const { totalQuota, usedQuota, feedMaxQuotaCount } = figures;
    const shown = { ...base, read: true, totalQuota, usedQuota, feedMaxQuotaCount, isNewAdv: figures.isNewAdv === true };
    if (typeof totalQuota !== 'number' || typeof usedQuota !== 'number') {
        return { ...shown, verdict: VERDICT.AMBIGUOUS, blocks: false, note: 'a figure of the quota is too large to be read exactly; nothing is blocked on it' };
    }
    if (totalQuota !== feedMaxQuotaCount) {
        return { ...shown, verdict: VERDICT.AMBIGUOUS, blocks: false, note: `the two quota reads disagree about the total (${totalQuota} and ${String(feedMaxQuotaCount)}); nothing is blocked on it` };
    }
    if (totalQuota === 0) {
        return { ...shown, verdict: VERDICT.AMBIGUOUS, blocks: false, note: 'the quota total is 0, which is not read as "no plan may be made" (nothing shows what 0 means); nothing is blocked on it' };
    }
    const remaining = Math.max(0, totalQuota - usedQuota);
    if (needed > remaining) {
        return {
            ...shown, remaining, verdict: VERDICT.EXCEEDS, blocks: true,
            note: `the batch has ${needed} target(s) and the quota has ${remaining} left (${usedQuota} of ${totalQuota} used): refused before anything is created. ${QUOTA_BASIS}`,
        };
    }
    return { ...shown, remaining, verdict: VERDICT.FITS, blocks: false, note: `${needed} target(s) against ${remaining} left (${usedQuota} of ${totalQuota} used). ${QUOTA_BASIS}` };
}

/**
 * The batch of 商品乘方 plans asks for NO quota (`--scene overall`): the figures above are the 标准推广 (feed, CampaignType 1) plan quota, which is not shown to cover a 全域 plan (see the top of this
 * file) and so not a 商品乘方 plan either, and plan-create-overall-product reads no plan limit (the 乘方 table's 新建 button is gated by one — ListRoi2ProductNotDeleted, NotDeletedParentGray — that the
 * command does not read): a read the single command does not make is not added by the batch. The result says so in the shape of a verdict, so that a reader of batch.quota finds the same keys.
 */
export const QUOTA_NOT_ASKED = 'NOT_ASKED';
export function quotaNotAsked({ needed }) {
    return {
        asked: false, read: false, verdict: QUOTA_NOT_ASKED, blocks: false, needed,
        basis: 'a batch of 商品乘方 plans asks for no quota: the 标准推广 (feed, CampaignType 1) quota the 全域 batch reads is not shown to cover a 全域 plan, let alone a 商品乘方 plan, and plan-create-overall-product makes no such read',
        note: 'not read for --scene overall: the quota the 全域 batch reads is the 标准推广 (feed) plan quota, which is not shown to cover a 商品乘方 plan, and plan-create-overall-product reads no plan limit either '
            + '(its own notes say the 乘方 table\'s 新建 button is gated by one); the platform decides, target by target, and a refusal stops the batch where it happens',
    };
}

// Native Tools standardBlock store, 8145.471ddc12.js @649466; real flags and
// disabled rule-create button captured 2026-09-30. This is rollout, not identity.
import { objectField } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport, TRANSPORT_HELP } from '../../transports.mjs';
import { ACCOUNT_HELP, checkAccountOption, qianchuanContext, mismatch } from './common.mjs';
import { get } from './tools-state.mjs';
import { common } from './tools-options.mjs';

export const AVAILABILITY_PATH = '/ad/api/v1/account/getForbidRoi1AdInfo';
export async function ruleAvailability(t, account) {
    const data = objectField(await get(t, account, AVAILABILITY_PATH), 'data', 'rule availability');
    const flags = {};
    for (const key of ['isForbid', 'isHitLiveR1GrayList', 'isHitLiveR1UgWhiteList', 'isHitLiveR1AwemeWhiteList']) {
        if (typeof data[key] !== 'boolean') throw mismatch('rule availability', `missing boolean ${key}`);
        flags[key] = data[key];
    }
    const liveForbidden = flags.isHitLiveR1GrayList && !flags.isHitLiveR1AwemeWhiteList && !flags.isHitLiveR1UgWhiteList;
    const canCreate = !liveForbidden || !flags.isForbid;
    // The page's rule form (async_RuleDetail.f55d90a8.js @99824, created()) greys out the marketing goals it cannot create rules for: with both flags all three, with
    // isForbid alone 推商品 and 全部, with the live flag alone 推直播间 and 全部 ("暂不支持新建标准投放[-推商品|-推直播]的自动规则"). The list page's create button reads only
    // canCreate (`showCreateBtn = !isLiveForbid || !isForbid`, 8145.471ddc12.js @650112).
    const perGoal = { product: !flags.isForbid, live: !liveForbidden, all: !flags.isForbid && !liveForbidden };
    return { flags, standardProductAvailable: !flags.isForbid, standardLiveAvailable: !liveForbidden,
        canCreate, reason: canCreate ? null : '标准投放全面升级为全域投放，不再支持新建自动规则任务',
        perGoal, restrictedGoals: Object.entries(perGoal).filter(([, open]) => !open).map(([goal]) => goal),
        kinds: {
            existingRules: 'listing, editing, switching and deleting an existing rule are not gated by these flags in the page\'s code (only the create button and the goal choice read them)',
            newRules: 'only for the goals in perGoal that are true, and only on the standard (标准投放) plans the rule-object search offers',
            perGoalEnforcement: 'perGoal and restrictedGoals report what the page greys out, nothing more: auto-rule-create refuses only when canCreate is false (the page\'s whole create button); it does not read the goal '
                + 'of the chosen plans or plan groups, so a rule for plans of a goal listed in restrictedGoals is previewed and sent, and the platform answers per object (applyReport) — this is reported, not enforced',
            uniPromotion: 'no 全域 rule kind is evidenced: the page\'s rule form and object search speak of standard delivery only; the object-type choice itself says it excludes 全域投放计划 and 品牌投放计划 '
                + '("选择你的规则所应用的对象，暂不包括全域投放计划、品牌投放计划", async_RuleDetail @147760), and the list page\'s button text for a blocked account says '
                + '"标准投放全面升级为全域投放，不再支持新建自动规则任务" (the rule list page\'s script @32645)',
        },
        source: AVAILABILITY_PATH, permissionVerified: false };
}
export const options = common;
export const help = `dy qianchuan auto-rule-availability — native rule creation rollout (read only)

${ACCOUNT_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab
  --out <file>         save the result

Uses the same four platform flags and boolean expression as the native Tools page.
Availability is not user permission, account identity, or proof that a plan can bind.
The current account's native page may prohibit new rules after the standard-to-full-domain upgrade.
`;
export async function run(opts, ctx) {
    checkAccountOption(opts);
    const t = await makeTransport(SITES.qianchuan, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        return { result: { site: 'qianchuan', command: 'auto-rule-availability', ...await ruleAvailability(t, account) } };
    } finally { t.close(); }
}

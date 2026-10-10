// `qianchuan plan-edit-form-aigc`: turn the AIGC dynamic creative (AIGC动态创意) of ONE 全域推广 · 推商品 控成本 plan OFF — or on — through the plan's EDIT form
// (QC-11): the form's AIGC switch, saved with the whole-plan request POST /ad/api/creation/v1/ad/update. plan-edit-aigc (the banner card's own request) only
// turns it ON; this is the page's way to turn it off. The form, its reads and the run are shared (edit-form-body.mjs, edit-form-reads.mjs, edit-form-write.mjs).
//
// AVAILABILITY: registered and previewable; execution path verified OFFLINE against a fake platform that answers only in the shapes the page's code reads, and executed for real once on
// 2026-10-09 (docs/VALIDATION.md section 35): --to off on a plan this tool had made itself, one update; AIGC read back off, and the read-back called a group of four keys that had appeared in
// the read made at once a side effect (CHANGED_WITH_SIDE_EFFECT; edit-form-write.mjs now tells such keys apart). --to on was not run. No update request of the page's own has ever been
// captured: grade B. That approval covered that run only: a new real run needs a new written agreement.
//
// WHAT THE PAGE DOES (bundle store qianchuan, app `qc/uni-creation`, read 2026-10-08; module 93653): the field is SHOWN only when the account's A/B parameter
// qianchuan-product-roi2-aigc-default-open is version 1 (`JX`, index~96 @66863: the edit initializer returns display "none" otherwise, and the update transformer
// returns {} — the form then sends nothing about AIGC; this command refuses such an account). Its value is autoManageCmd.enableAigcCreative, switched off on load
// when the plan has it on and preCheckOperation answers authTypeChange.hasChanged (`EnableAigcCreativeEditForUniPromProduct`, @56086; this tool then refuses:
// the unchanged form would change it by itself). The switch is locked (`EnableAigcCreativeDisabledForUniPromProduct`, @62137, setEditable false) for a 合作达人
// or 合作达人单视频 抖音号 ("合作达人抖音号不支持启用AIGC动态创意"), a 官方 抖音号 that is not the "authorised and creates aweme" kind ("政媒号暂不支持启用AIGC动态创意"),
// an alliance talent that is neither 官方 nor 自运营 ("联盟达人抖音号不支持启用AIGC动态创意") and a 放量 plan without enable-nobid-aigc (放量 is not supported
// here anyway); each blocks this command with the page's words. The update transformer (@64931) sends orderInfo.adUpdateInfo.enableAigcCreative — the only
// key path where the body differs from the unchanged form. The platform's own flag operation.aigcCreativeEditOperation.editable is not read by the edit form (the
// plan drawer's info-bar switch reads it, for 全店托管 plans: AdDetailTabs~5.20b825ea.js @5865); a flag that reads exactly false blocks this command out of caution, as it does plan-edit-aigc.
// The page's own default (index~12 @47117, module 41090 `L`, on mount): for a plan whose AIGC is off, on an account whose A/B parameter shows the switch and with the
// switch not locked, the form turns AIGC ON BY ITSELF every time an operator opens it, until the operator gives it up in the page's confirmation with 近30天本计划不再开启
// ticked (and subject to the page's global popup queue): this tool never applies that, and a plan switched off here shows as ON again in the page's form and is saved
// so unless the operator switches it back.
// RESTORE: --to <the state it read before>. What the platform does to the plan's creatives when AIGC goes off or on is not known and is not read back beyond
// adDetail's own fields.

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, parseIdList } from '../../write-command.mjs';
import { ACCOUNT_OPTIONS } from './common.mjs';
import { aigcSwitchLock } from './edit-form-body.mjs';
import { onOff } from './edit-form-detail.mjs';
import { AIGC_DEFAULT_WORDS, FORM_HELP, agreementTarget, aigcDefaultApplies, runFormEdit } from './edit-form-write.mjs';
import { withAigc } from './edit-overall-body.mjs';
import { OVERALL_AIGC_DEFAULT_WORDS, OVERALL_HELP, withOverall } from './edit-overall-write.mjs';
import { ID_HINT, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP } from './plan-common.mjs';

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-edit-form-aigc — turn the AIGC dynamic creative of ONE 推商品 控成本 plan off or on through its edit form (WRITE: a preview unless --execute)

  --id <id>            the plan's id (digits; ONE plan per run) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --to off|on          the state the plan should have (off is what this command is for: plan-edit-aigc, the banner card's request, only turns it on)
  --from off|on        (optional) the state the plan is approved to be in NOW: a plan that no longer reads it is not written
  --agreement <file>   { "targets": [ { "id": "<plan>", "to": "off", "from": "on" } ] } — exactly one target
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the AIGC动态创意 switch of a 全域推广 推商品 plan's edit form, saved with 保存; the body differs from the unchanged form only at
orderInfo.adUpdateInfo.enableAigcCreative. The page shows the switch only on an account whose A/B parameter qianchuan-product-roi2-aigc-default-open is version 1:
elsewhere this command is refused (the form would send nothing about AIGC). The switch is locked for a 合作达人 / 合作达人单视频 抖音号, a 官方 抖音号 that is not the
"authorised and creates aweme" kind (政媒号) and an alliance talent that is neither 官方 nor 自运营: refused with the page's words. A plan whose AIGC the form would
switch off by itself on load (the pre-check says the 抖音号's authorization type changed) is refused too. operation.aigcCreativeEditOperation.editable false blocks it
out of caution (the edit form does not read that flag; the plan drawer's info-bar switch does, for 全店托管 plans). The page's own switch turns AIGC on by itself every time an operator opens the form of a plan whose AIGC is off (until
the operator gives it up in the page's confirmation): this tool never does that, and a plan switched off here shows as on again in the page's form. What the platform does to the
plan's creatives when AIGC changes is not read back beyond adDetail.
${SCOPE_HELP}${FORM_HELP}${OVERALL_HELP}On a 乘方 plan the lock is the multi page's: the switch is editable only when a chosen 抖音号 is 官方 or 自运营 (authTypes 1 or 2) or the auto-pull is open — otherwise "未选择官方或自运营抖音号，AIGC能力无法开启" and the
switch is disabled, on and off alike (index~96 @58949-59933) — and the key is in the body only on an account whose A/B parameter qianchuan-product-roi2-aigc-default-open is version 1. The 全域 page's lock (合作达人, 政媒号, 联盟达人)
is not this page's.
${OUTCOMES_HELP}${RESTORE_HELP}`;

const VALUES = ['on', 'off'];
const check = (v, label) => {
    if (typeof v !== 'string' || !VALUES.includes(v)) throw usageError(`${label} must be "on" or "off" (got ${typeof v === 'string' ? JSON.stringify(v.slice(0, 40)) : v === null ? 'null' : typeof v})`);
    return v;
};

/** The target: { id, change: { to }, from } from the flags or an agreement. Usage errors only. */
export function targetsOf(opts) {
    const fromAgreement = agreementTarget(opts, ['id', 'to', 'from'], (t) => ({
        id: t.id, change: { to: check(t.to, `agreement target ${t.id}: "to"`) }, from: t.from === null ? null : check(t.from, `agreement target ${t.id}: "from"`),
    }));
    if (fromAgreement) return fromAgreement;
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    if (opts.to === undefined) throw usageError('--to is required: off or on');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    return { id, change: { to: check(opts.to, '--to') }, from: opts.from === undefined ? null : check(opts.from, '--from') };
}

// The page's lock rule lives with the form model (edit-form-body.mjs); it is exported from here too, where this command's tests have always imported it.
export { aigcSwitchLock };

const baseSpec = {
    command: 'plan-edit-form-aigc',
    changesAigc: true,
    targetOf: (opts) => targetsOf(opts),
    currentOf: (facts) => onOff(facts.enableAigcCreative),
    unsound: () => [],
    desiredOf: (target) => target.change.to,
    blockReasons: (target, c) => {
        const reasons = [];
        if (!c.accountFacts.aigcFeature) {
            reasons.push('the edit form shows no AIGC switch on this account (its A/B parameter qianchuan-product-roi2-aigc-default-open is not version 1: the field is display "none" and the form sends nothing about AIGC, index~96 @56086 / @64931)');
        }
        const lock = aigcSwitchLock(c.aweme);
        if (lock) reasons.push(`${lock} (the form locks its AIGC switch for this 抖音号, index~96 @62137)`);
        const flag = c.facts.operations?.aigcCreativeEditOperation;
        if (flag && flag.allowed === false) {
            reasons.push(`the platform says changing the AIGC dynamic creative is not allowed for this plan (operation.aigcCreativeEditOperation.editable false${flag.reason ? `: ${flag.reason}` : ''}); the edit form does not read that flag (the plan drawer's info-bar switch does, for 全店托管 plans), this tool treats false as a lock out of caution`);
        }
        return reasons;
    },
    apply: (model, target) => ({ ...model, aigc: { shown: true, value: target.change.to === 'on' } }),
    intended: () => ({
        body: ['orderInfo.adUpdateInfo.enableAigcCreative'], required: ['orderInfo.adUpdateInfo.enableAigcCreative'],
        detail: ['adDetailInfo.autoManageCmd.enableAigcCreative'],
    }),
    effects: (target, c) => (target.change.to === 'off'
        ? ['turning AIGC动态创意 off stops the platform from generating AIGC creatives for the plan; what it does with the AIGC creatives it already made is not known and is not read back',
            ...(aigcDefaultApplies(c.accountFacts, c.aweme) ? [`the page's AIGC switch turns AIGC动态创意 ON by itself ${AIGC_DEFAULT_WORDS}; so a plan switched off here shows as ON again whenever an operator opens its edit form in the page, and is saved so unless they switch it back`] : [])]
        : ['turning AIGC动态创意 on lets the platform generate AIGC creatives for the plan\'s products; what it generates is not read back']),
};

// THE 乘方 BRANCH (built from the saved page code of the multi-抖音号 edit form; run for real on 2026-10-11, docs/VALIDATION.md section 52). The multi page's AIGC field (module 93653, index~96): shown only on an account whose A/B parameter is
// version 1 (`JX`, @66863; else display "none" and no key); editable when a chosen 抖音号 is 官方 or 自运营 or the auto-pull is open (`go`, @67004; LoadStatus @58949, SynchronizeAwemeAutoPullStatus @59329,
// the product / 抖音号 reaction @58023), else the value is false and the switch disabled with 「未选择官方或自运营抖音号，AIGC能力无法开启」. The 全域 page's lock (EnableAigcCreativeDisabledForUniPromProduct,
// @62137: 合作达人, 政媒号, 联盟达人) is NOT this page's. The platform's own flag operation.aigcCreativeEditOperation is read by neither page's form; false blocks out of caution here too.
const spec = withOverall(baseSpec, {
    blockReasons: (target, c) => {
        const reasons = [];
        if (!c.accountFacts.aigcFeature) {
            reasons.push('the edit form shows no AIGC switch on this account (its A/B parameter qianchuan-product-roi2-aigc-default-open is not version 1: the field is display "none" and the form sends nothing about AIGC, index~96 @66863 / @64037)');
        } else if (!c.model.aigc.editable) {
            reasons.push('未选择官方或自运营抖音号，AIGC能力无法开启 (the multi form locks its AIGC switch when no chosen 抖音号 is 官方 or 自运营 — authTypes containing 1 or 2 — and the auto-pull is closed, index~96 @58949-59933: none of this plan\'s 抖音号 is)');
        }
        const flag = c.facts.operations?.aigcCreativeEditOperation;
        if (flag && flag.allowed === false) {
            reasons.push(`the platform says changing the AIGC dynamic creative is not allowed for this plan (operation.aigcCreativeEditOperation.editable false${flag.reason ? `: ${flag.reason}` : ''}); the edit form does not read that flag, this tool treats false as a lock out of caution`);
        }
        return reasons;
    },
    apply: (model, target) => withAigc(model, target.change.to === 'on'),
    intended: () => ({
        body: ['orderInfo.adUpdateInfo.enableAigcCreative'], required: ['orderInfo.adUpdateInfo.enableAigcCreative'],
        detail: ['adDetailInfo.autoManageCmd.enableAigcCreative'],
    }),
    effects: (target, c) => (target.change.to === 'off'
        ? ['turning AIGC动态创意 off stops the platform from generating AIGC creatives for the plan; what it does with the AIGC creatives it already made is not known and is not read back',
            ...(c.model.aigc.shown && c.model.aigc.editable ? [`the page's AIGC switch turns AIGC动态创意 ON by itself ${OVERALL_AIGC_DEFAULT_WORDS}; so a plan switched off here shows as ON again whenever an operator opens its edit form in the page, and is saved so unless they switch it back`] : [])]
        : ['turning AIGC动态创意 on lets the platform generate AIGC creatives for the plan\'s products; what it generates is not read back']),
});

export async function run(opts, ctx) {
    return runFormEdit(opts, ctx, spec);
}

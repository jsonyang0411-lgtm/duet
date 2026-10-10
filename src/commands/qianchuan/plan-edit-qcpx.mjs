// `qianchuan plan-edit-qcpx`: switch the 智能优惠券 (QCPX) of ONE 全域推广 · 推商品 控成本 plan on or off through the plan's EDIT form — the form's QCPX switch,
// saved with the whole-plan request POST /ad/api/creation/v1/ad/update. The form, its reads and the run are shared (edit-form-body.mjs, edit-form-reads.mjs,
// edit-form-write.mjs).
//
// AVAILABILITY: registered and previewable; execution path verified OFFLINE against a fake platform that answers only in the shapes the page's code reads, and executed for real on
// 2026-10-09 (docs/VALIDATION.md section 35) on a plan this tool had made itself: --to on (the first whole-plan update that ever reached the platform: accepted, QCPX read back on; the read-back
// called the two keys the platform then added to the detail a side effect — CHANGED_WITH_SIDE_EFFECT; edit-form-write.mjs now sets them aside as derived) and --to off (VERIFIED_SUCCESS).
// No update request of the page's own has ever been captured: grade B. That approval covered that run only: a new real run needs a new written agreement.
//
// WHAT THE PAGE LETS AN OPERATOR DO (bundle store qianchuan, app `qc/uni-creation`, read 2026-10-08): the edit form's QCPX field (56549 `td`, index~107 @33224;
// module 86302) is filled with adDetailInfo.qcpxMode (`QcpxEdit`, index~95 @23490) and its switch (index~8 module 49157 `QcpxSwitch`) is NOT locked in edit mode:
// on → ACTIVATED 2, off → DISABLED 1 (`q`). Switching it off first asks "确定放弃智能优惠券专属的平台补贴吗？" (or, after the page's own default switched it on,
// "本计划仍有拿量空间，确定放弃平台补贴吗？"); running this command with --execute is that confirmation. The update transformer `QcpxUpdateOrder` (@24688) sends
// orderInfo.adUpdateInfo.QCPXMode — the only key path where the body differs from the unchanged form. The switch's own default (`Y`, onMounted) turns QCPX ON BY
// ITSELF every time an operator opens the edit form of a plan whose QCPX is off, under the configuration qcpx_default_open.version 1 and without the whitelist
// flag qcpx_default_open_offline, until the operator gives it up in the page's confirmation with 本计划不再默认开启 ticked (and subject to the page's global popup queue):
// a suggestion this tool never applies — and a plan switched off here shows as ON again in the page's form, and is saved so unless the operator switches it back. The platform's flag operation.qcpxOperation.allowQcpx is read by the page only in the plan drawer's
// info-bar `qcpx-mode` switch, which exists for 全店托管 plans (AdDetailTabs~5.20b825ea.js module 303585, @31311), and not by the edit form's switch, the path this command takes; a flag that reads exactly false blocks
// this command out of caution. A qcpxMode other than 1 or 2 (UNSUPPORTTED 0, or a code
// nobody knows) cannot be classified and blocks.
// RESTORE: --to <the state it read before>. QCPX coupons are platform-funded (the switch's hint: "智能优惠券由平台出资发放，帮助计划获得额外补贴。"); which coupons the
// platform issued while it was on is not read.

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, parseIdList } from '../../write-command.mjs';
import { ACCOUNT_OPTIONS } from './common.mjs';
import { QCPX } from './edit-form-body.mjs';
import { FORM_HELP, QCPX_DEFAULT_WORDS, agreementTarget, qcpxDefaultApplies, runFormEdit } from './edit-form-write.mjs';
import { withQcpx } from './edit-overall-body.mjs';
import { OVERALL_HELP, withOverall } from './edit-overall-write.mjs';
import { ID_HINT, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP } from './plan-common.mjs';

export const options = {
    id: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-edit-qcpx — switch the 智能优惠券 (QCPX) of ONE 推商品 控成本 plan on or off through its edit form (WRITE: a preview unless --execute)

  --id <id>            the plan's id (digits; ONE plan per run) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --to on|off          on = ACTIVATED (2), off = DISABLED (1): what the edit form's switch sends as orderInfo.adUpdateInfo.QCPXMode
  --from on|off        (optional) the state the plan is approved to be in NOW: a plan that no longer reads it is not written
  --agreement <file>   { "targets": [ { "id": "<plan>", "to": "off", "from": "on" } ] } — exactly one target
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the 智能优惠券 switch of a 全域推广 推商品 plan's edit form (not locked in edit mode), saved with 保存. Switching it off is what the page asks
「确定放弃智能优惠券专属的平台补贴吗？」 for; running with --execute is that confirmation. The coupons are platform-funded ("智能优惠券由平台出资发放"). The body differs from
the unchanged form only at orderInfo.adUpdateInfo.QCPXMode. The page's switch turns QCPX on by itself every time an operator opens the form of a plan whose QCPX
is off (configuration qcpx_default_open version 1, until the operator gives it up in the page's confirmation): this tool never does that, and a plan switched off here shows
as on again in the page's form. operation.qcpxOperation.allowQcpx false blocks the plan out of caution (the page reads that flag only in the plan drawer's info-bar switch for 全店托管 plans, not in the edit form's switch); a qcpxMode other than 1 or 2
cannot be classified and blocks.
${SCOPE_HELP}${FORM_HELP}${OVERALL_HELP}On a 乘方 plan the switch is the multi page's (the same module 86302, not locked in edit mode): the same one key path, orderInfo.adUpdateInfo.QCPXMode.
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
    if (opts.to === undefined) throw usageError('--to is required: on or off');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    return { id, change: { to: check(opts.to, '--to') }, from: opts.from === undefined ? null : check(opts.from, '--from') };
}

/** 'on' / 'off' for qcpxMode ACTIVATED 2 / DISABLED 1; any other code stays a code no state can be "at". */
export const qcpxText = (mode) => (mode === QCPX.ACTIVATED ? 'on' : mode === QCPX.DISABLED ? 'off' : `(unknown: qcpxMode ${mode})`);

const baseSpec = {
    command: 'plan-edit-qcpx',
    changesQcpx: true,
    targetOf: (opts) => targetsOf(opts),
    currentOf: (facts) => qcpxText(facts.qcpxMode),
    unsound: (facts) => (facts.qcpxMode === QCPX.ACTIVATED || facts.qcpxMode === QCPX.DISABLED ? []
        : [`the plan's qcpxMode is ${facts.qcpxMode}, neither DISABLED (1) nor ACTIVATED (2): the switch shows it as off and would send 2 when turned on; this tool does not write a state it cannot classify`]),
    desiredOf: (target) => target.change.to,
    blockReasons: (target, c) => {
        const flag = c.facts.operations?.qcpxOperation;
        return flag && flag.allowed === false
            ? [`the platform says 智能优惠券 is not allowed for this plan (operation.qcpxOperation.allowQcpx false${flag.reason ? `: ${flag.reason}` : ''}); the edit form's switch does not read that flag (the plan drawer's info-bar switch does, for 全店托管 plans), this tool treats false as a lock out of caution`]
            : [];
    },
    apply: (model, target) => ({ ...model, qcpxMode: target.change.to === 'on' ? QCPX.ACTIVATED : QCPX.DISABLED }),
    intended: () => ({ body: ['orderInfo.adUpdateInfo.QCPXMode'], required: ['orderInfo.adUpdateInfo.QCPXMode'], detail: ['adDetailInfo.qcpxMode'] }),
    effects: (target, c) => (target.change.to === 'off'
        ? ['switching 智能优惠券 off is what the page asks "确定放弃智能优惠券专属的平台补贴吗？" for: the plan gives up the platform-funded coupons; running with --execute is that confirmation',
            ...(qcpxDefaultApplies(c.accountFacts) ? [`the page's QCPX switch turns 智能优惠券 ON by itself ${QCPX_DEFAULT_WORDS}; so a plan switched off here shows as ON again whenever an operator opens its edit form in the page, and is saved so unless they switch it back`] : [])]
        : ['switching 智能优惠券 on lets the platform issue its own (platform-funded) coupons for the plan\'s products; which coupons it issues is not read']),
};

// THE 乘方 BRANCH (built from the saved page code of the multi-抖音号 edit form; run for real on 2026-10-11, docs/VALIDATION.md section 52): the same switch, the same one key path (orderInfo.adUpdateInfo.QCPXMode), the same locks
// out of caution; the body is the multi form's (edit-overall-body.mjs), the run edit-overall-write.mjs's.
const spec = withOverall(baseSpec, {
    blockReasons: baseSpec.blockReasons,
    effects: baseSpec.effects,
    apply: (model, target) => withQcpx(model, target.change.to === 'on' ? QCPX.ACTIVATED : QCPX.DISABLED),
    intended: () => ({ body: ['orderInfo.adUpdateInfo.QCPXMode'], required: ['orderInfo.adUpdateInfo.QCPXMode'], detail: ['adDetailInfo.qcpxMode'] }),
});

export async function run(opts, ctx) {
    return runFormEdit(opts, ctx, spec);
}

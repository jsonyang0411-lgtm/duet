// `coupon-edit`: change ONE coupon template that is 待领取 or 领取中, the way the 券管理 list's 编辑 form does (src/ark/coupon-write.mjs).
//
// Write, money: the face value is the seller's and the exposure is stock × face value, so a bigger stock or limit raises it and an unlimited stock has no ceiling; buyers see the new terms at
// once. Preview unless --execute: the request's shape, nothing read, nothing sent (the page sends the WHOLE form: a null in the preview is the template's own value, read at --execute).
// With --execute the template is read (the list for template_ids=<id>), the page's edit form is rebuilt from it, the changes are laid over it, the page's reactions and validators run (the
// page's locks, the increase-only stock rules, the reads of the 新客券 / 粉丝券 floors) and the page's body is built:
//   * a template that is not there, not of a channel the page offers 编辑 for, not 待领取 / 领取中, a 粉丝专享券 (saving one terminates other templates) or of scope 指定商品 (the page's
//     item_limit for an edit was never captured) → STATE_CONFLICT;
//   * a change the page would not accept, or a body that would ALSO change something nobody asked for (the form is saved whole: a use window that is not the claim window becomes the claim
//     window, an expiration switch the window is too short for goes off) → STATE_CONFLICT with the terms listed; nothing is sent for any of these;
//   * nothing to change → NO_CHANGE_NEEDED.
// Then ONE PUT, never retried, then the template is read again: every term of the body must read back.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account has no 待领取 / 领取中 template, and no answer of the validators' reads has been seen.

import { requireOption } from '../args.mjs';
import { usageError } from '../errors.mjs';
import { assertId } from '../ark/marketing.mjs';
import {
    COUPON_APP, COUPON_WRITE_PATHS, USE_TYPE, editChangesFromOptions, editGate, editUndo, observedTerms, openEditForm, planEdit, statusWord,
} from '../ark/coupon-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { readCatalog, readTemplateById, readValidatorFloors } from './coupon-write-reads.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_IDS = Object.freeze(['coupon.template.edit']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    'template-id': { type: 'string' }, 'activity-name': { type: 'string' }, 'total-stock': { type: 'string' }, 'per-user': { type: 'string' },
    'claim-from': { type: 'string' }, 'claim-to': { type: 'string' }, 'use-days': { type: 'string' }, 'use-same-as-claim': { type: 'boolean' },
    threshold: { type: 'string' }, discount: { type: 'string' }, 'auto-renew': { type: 'string' }, remind: { type: 'string' },
    'ack-low-discount': { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs coupon-edit — change one 待领取 / 领取中 coupon template (preview unless --execute)

  --template-id <id>          the template ("xhs coupons" lists them) (required)
  --activity-name <text>      活动名称, at most 50 characters (30 for the live channels)
  --total-stock <n|unlimited> 发行总量 in 张 (an ongoing coupon's limited total may only go up, and an unlimited one cannot be limited)
  --per-user <n|unlimited>    每人限领 in 张 (粉丝券 / 新客券 / 店播新人券 are 1; an ongoing coupon's limit may only go up)
  --claim-from <time> --claim-to <time>   领取时间, Beijing "YYYY-MM-DD HH:mm:ss" (待领取 only; one of them keeps the other)
  --use-days <n> | --use-same-as-claim    使用时间: n days after claiming, or the claim window (待领取 only)
  --threshold <元> --discount <元>        门槛 / 面额 of a 满减券, whole 元 (待领取 only; one of them keeps the other)
  --auto-renew <on|off>       自动续期 (the claim window must be at least 720 hours): the platform makes a new identical template when this one nears expiry
  --remind <on|off>           到期提醒 (the claim window must be at least 48 hours)
  --ack-low-discount          the page asks to confirm 「有券折扣低于5折」 (a 满减 with a threshold whose discount is more than half of it); this is that confirmation
  --execute                   read the template, send ONE request, read it back
${WRITE_PAGE_HELP}
Units: 元 in the options (whole yuan, as the page's inputs take), 分 on the wire (×100); stock and limits in 张 (-1 = unlimited on the wire); times are Beijing time, Unix seconds on the wire.
The page saves the whole form, so a request that would also change something you did not ask for is refused (STATE_CONFLICT) with the terms listed. The exposure after the change
(total × face value, or "unlimited") is in the row. Channels: the page's 编辑 channels except 粉丝专享券 (20). Items cannot be changed here, and a template whose scope is
指定商品 is not edited at all (what the page's save sends for its item list was never captured): edit those in the page.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

/** The preview's body: the page's whole form, with the template's own values shown as null (they are read at --execute). Never sendable: the registry refuses a null. */
function previewBody(id, c) {
    const orNull = (v) => (v === undefined ? null : v);
    const money = (v) => (v === undefined ? null : 100 * v);
    const stock = (s) => (s === undefined ? null : (s.type ? s.amount : -1));
    return {
        essential_info: { activity_name: orNull(c.activityName), promotion_channel: null, template_id: id },
        claim_time_config: { claim_start_ts_second: orNull(c.claim?.startTs), claim_end_ts_second: orNull(c.claim?.endTs) },
        grads_discount: { discount_type: null, discount_moneys: c.discount ? [{ threshold_amount_fen: money(c.discount.threshold), discount_amount_fen: money(c.discount.discount) }] : null, discount_rates: null },
        use_time_config: c.use ? (c.use.type === USE_TYPE.RELATIVE_DAYS ? { use_time_type: 2, valid_seconds_after_claim: 24 * c.use.relativeDays * 3600 } : { use_time_type: 1, use_start_ts_second: null, use_end_ts_second: null }) : null,
        user_member_limit: null,
        amount_config: {
            total_stock: stock(c.totalStock), user_claim_total_amount: stock(c.perUser), user_claim_day_amount: null,
            user_has_valid_coupon_amount: c.perUser ? (c.perUser.type ? -1 : 1) : null,
        },
        advanced_config: { auto_renewal: orNull(c.autoRenewal), auto_remind_open: orNull(c.autoRemindOpen), long_time_valid: null },
        frontend_version: '',
    };
}

/** What was asked for, in the options' own units, for the result's header. */
function asked(c) {
    const out = {};
    if (c.activityName !== undefined) out.activityName = c.activityName;
    if (c.totalStock) out.totalStock = c.totalStock.type ? c.totalStock.amount : 'unlimited';
    if (c.perUser) out.perUser = c.perUser.type ? c.perUser.amount : 'unlimited';
    if (c.claim) out.claim = { startTs: c.claim.startTs, endTs: c.claim.endTs };
    if (c.use) out.use = c.use.type === USE_TYPE.RELATIVE_DAYS ? { days: c.use.relativeDays } : 'same as the claim window';
    if (c.discount) out.discount = c.discount;
    if (c.autoRenewal !== undefined) out.autoRenewal = c.autoRenewal;
    if (c.autoRemindOpen !== undefined) out.autoRemindOpen = c.autoRemindOpen;
    return out;
}

export async function run(opts, ctx) {
    const id = assertId(requireOption(opts, 'template-id'), 'template-id');
    const changes = editChangesFromOptions({
        activityName: opts['activity-name'], totalStock: opts['total-stock'], perUser: opts['per-user'], claimFrom: opts['claim-from'], claimTo: opts['claim-to'],
        useDays: opts['use-days'], useSameAsClaim: opts['use-same-as-claim'] === true, threshold: opts.threshold, discount: opts.discount, autoRenew: opts['auto-renew'], remind: opts.remind,
    });
    if (changes.claim?.startTs !== undefined && changes.claim?.endTs !== undefined && !(changes.claim.startTs < changes.claim.endTs)) throw usageError('--claim-from must be before --claim-to');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const nowTs = Math.floor((ctx.now ? ctx.now() : new Date()).getTime() / 1000);
    const target = {
        kind: 'coupon-edit', id,
        request: req(site, COUPON_WRITE_PATHS.edit, { method: 'PUT', body: previewBody(id, changes) }),
        requested: {}, unverifiable: [],
    };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_IDS[0], app: COUPON_APP, targets: [target],
        header: {
            object: 'coupon-template', action: 'edit', templateId: id, changes: asked(changes),
            units: {
                money: '元 in the options (whole yuan), 分 on the wire (×100): the page\'s own multiply',
                stock: '张; -1 on the wire is unlimited',
                time: 'Beijing time in the options, Unix seconds on the wire',
                exposure: '元 = total stock × face value (分 ÷ 100); "unlimited" when the stock is',
            },
            wholeForm: 'the page saves the whole form: a null in the request is the template\'s own value, read at --execute; a change nobody asked for refuses the run',
        },
        announce: 'the template read, the validators\' reads, ONE PUT coupon/templates/edit, the template read again',
        previewNote: 'nothing was read or sent; --execute rebuilds the page\'s form from the template, applies the changes and the page\'s validators, and sends the whole form',
        undo: (tg, after, before) => (before?.parsed ? editUndo({ id, before: before.parsed.terms, changes, status: before.parsed.terms.status }).command : null),
        recheck: () => `xhs coupon --template-id ${id}   (the template as the platform has it now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const parsed = await readTemplateById(read, id);
                if (!parsed) return { parsed: null, conflict: `no template has the id ${id} ("xhs coupons" lists them): the platform answers an unknown id with an empty list` };
                const gate = editGate(parsed.terms);
                if (gate.conflict) return { parsed, conflict: gate.conflict };
                const { initial, form } = openEditForm(parsed, changes);
                const catalog = await readCatalog(read);
                const floors = await readValidatorFloors(read, { channel: parsed.terms.promotion_channel, scope: initial.couponType, startTs: form.claim.startTs, endTs: form.claim.endTs, templateId: id });
                const plan = planEdit({ parsed, changes, initial, form, catalog, floors, nowTs, ackLowDiscount: opts['ack-low-discount'] === true });
                if (plan.problems.length) return { parsed, plan, conflict: plan.problems.join('；') };
                tg.request = req(site, COUPON_WRITE_PATHS.edit, { method: 'PUT', body: plan.body });
                tg.requested = plan.requested;
                const same = Object.entries(plan.bodyTerms).every(([k, v]) => parsed.terms[k] !== undefined && JSON.stringify(parsed.terms[k]) === JSON.stringify(v));
                return { parsed, plan, atDesired: same };
            },
            atDesired: (tg, before) => Boolean(before.atDesired),
            conflict: (tg, before) => before.conflict,
            readAfter: async () => {
                const after = await readTemplateById(read, id);
                if (!after) return { id, observed: {}, parsed: null };
                return { id, observed: observedTerms(after), parsed: after };
            },
            report: (tg, before, after) => {
                const was = before.parsed.terms;
                const now = after.parsed ? after.parsed.terms : {};
                const pair = (k) => ({ before: was[k], after: now[k] });
                const state = { status: statusWord(was.status), exposure: before.plan.exposure };
                if (changes.activityName !== undefined) state.activityName = pair('activity_name');
                if (changes.totalStock) state.totalStock = pair('total_stock');
                if (changes.perUser) state.perUser = pair('user_claim_total_amount');
                if (changes.claim) state.claim = { before: [was.claim_start_ts_second, was.claim_end_ts_second], after: [now.claim_start_ts_second, now.claim_end_ts_second] };
                if (changes.discount) state.discount = { before: [was.threshold_amount_fen, was.discount_amount_fen], after: [now.threshold_amount_fen, now.discount_amount_fen], unit: '分' };
                const u = editUndo({ id, before: was, changes, status: was.status });
                if (u.cannotRestore.length) state.cannotRestore = u.cannotRestore;
                return state;
            },
        }),
    });
}

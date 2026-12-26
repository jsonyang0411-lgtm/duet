// `coupon-create`: create ONE coupon template of channel 1001 (全网自动推广券) or 48 (店铺新客券), the way the 券创建页 does (src/ark/coupon-write.mjs).
//
// Write, money, and live as soon as it is created: the face value is the seller's, buyers can claim the coupon from the start of the claim window, and the exposure is stock × face value —
// unlimited stock (which the page offers as its default) has no ceiling. So the preview states the maximum exposure (or "unlimited"), the stock and the per-person limit are asked for,
// 自动续期 is off unless asked (the page ticks it: the platform then creates identical templates by itself), and the related 粉丝券 / 复购券 the page pre-ticks are never created
// (related_templates []). Preview unless --execute: the exact request, nothing read, nothing sent. With --execute the page's own reads come first (the channel catalog; for 店铺新客券 the
// platform's minimum face value and whether another one covers the window; for 全网自动推广券 of the whole shop the 粉丝专享券 floor; the seller's items for a coupon on items; the templates that
// already carry this activity name), any problem → STATE_CONFLICT with nothing sent; then ONE POST, never retried, then the new template is read back by the id the answer gives.
// An answer without a template id is INDETERMINATE (the coupon was most likely created): find it by its activity name, do not send again.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`).

import { usageError } from '../errors.mjs';
import { OUTCOME, summarize } from '../outcome.mjs';
import { planExitCode } from '../write-plan.mjs';
import {
    CHANNEL_LABEL, COUPON_APP, COUPON_WRITE_PATHS, FRONTEND_VERSION, SCOPE, beijingText, buildCouponBody, couponCreateProblem, createFormFromOptions, exposureOf, formProblems,
    needsLowDiscountConfirm, observedTerms, planCreate, requestedTerms,
} from '../ark/coupon-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, req } from './named.mjs';
import { readCatalog, readCoveredItemIds, readSellerItems, readTemplateById, readTemplatesNamed, readValidatorFloors } from './coupon-write-reads.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_IDS = Object.freeze(['coupon.template.create']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    channel: { type: 'string' }, 'activity-name': { type: 'string' }, 'claim-from': { type: 'string' }, 'claim-to': { type: 'string' }, days: { type: 'string' },
    threshold: { type: 'string' }, discount: { type: 'string' }, 'total-stock': { type: 'string' }, 'per-user': { type: 'string' }, 'use-days': { type: 'string' },
    'item-id': { type: 'list' }, 'auto-renew': { type: 'boolean' }, 'no-remind': { type: 'boolean' }, 'ack-low-discount': { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs coupon-create — create one 全网自动推广券 (1001) or 店铺新客券 (48) (preview unless --execute)

  --channel <1001|48>          1001 全网自动推广券 (store-wide or on items) | 48 店铺新客券 (无门槛, store-wide, 1 per person, new customers only)
  --activity-name <text>       活动名称, at most 50 characters — the management name, never shown to buyers; it is how the coupon is found again (required)
  --claim-from <time|now>      领取时间 start, Beijing "YYYY-MM-DD HH:mm:ss", or "now" (required)
  --claim-to <time> | --days <n>  领取时间 end, or the window's length in days (1 – 730; the page allows at most two years) (one of them required)
  --threshold <元>             门槛 in whole 元 (default 0 = 无门槛; 48 takes none)
  --discount <元>              面额 in whole 元, 1 – 990000: what the seller bears per coupon (required)
  --total-stock <n|unlimited>  发行总量 in 张 (required: unlimited has no ceiling on the exposure)
  --per-user <n|unlimited>     每人限领 in 张 (required for 1001; 48 is 1)
  --use-days <n>               使用时间: n days after claiming (default: usable in the claim window)
  --item-id <id>               适用范围 = 指定商品 (1001 only), repeatable, at most 20 (default: store-wide)
  --auto-renew                 自动续期 (off by default; needs a claim window of at least 720 hours): the platform makes an identical template when this one nears expiry
  --no-remind                  switch 到期提醒 off (on by default when the claim window is at least 48 hours)
  --ack-low-discount           the page asks to confirm 「有券折扣低于5折」 (a threshold whose discount is more than half of it); this is that confirmation
  --execute                    read, send ONE request, read the new template back
${WRITE_PAGE_HELP}
Units: 元 in the options (whole yuan, as the page's inputs take), 分 on the wire (×100); stock and limits in 张 (-1 = unlimited on the wire); times Beijing, Unix seconds on the wire.
The preview shows the maximum exposure (stock × face value) or "unlimited". The related 粉丝券 / 复购券 the page offers are never created. Creating is live from the start of the claim
window and cannot be undone except by ending the template ("xhs coupon-end"); coupons buyers already claimed are not stated to be taken back.
Exit codes: 0 preview / VERIFIED, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const nowTs = Math.floor((ctx.now ? ctx.now() : new Date()).getTime() / 1000);
    const itemIds = listOption(opts['item-id']);
    const { form, startTs, endTs } = createFormFromOptions({
        channel: opts.channel, activityName: opts['activity-name'], claimFrom: opts['claim-from'], claimTo: opts['claim-to'], days: opts.days, threshold: opts.threshold, discount: opts.discount,
        totalStock: opts['total-stock'], perUser: opts['per-user'], useDays: opts['use-days'], itemIds, autoRenew: opts['auto-renew'] === true, noRemind: opts['no-remind'] === true,
    }, { nowTs });
    // what the page's submit would refuse without reading anything: a usage error, in the preview too
    const local = formProblems(form, { formType: 'create', nowTs, claimPicked: true });
    if (local.length) throw usageError(`the page would not accept this coupon: ${local.join('；')}`);
    if (needsLowDiscountConfirm(form) && opts['ack-low-discount'] !== true) {
        throw usageError('the page asks to confirm 「有券折扣低于5折，请仔细检查设置。另建议设置发行总量，以防资损。」 for this coupon: add --ack-low-discount to confirm it');
    }
    const body = buildCouponBody(form, { kind: 'create', frontendVersion: FRONTEND_VERSION.create });
    const refused = couponCreateProblem(body);
    if (refused) throw usageError(`the body the page would send for these options is not one the write registry accepts: ${refused}`);
    const channel = Number(form.channel);
    const exposure = exposureOf(body);
    const target = { kind: 'coupon-create', id: null, request: req(site, COUPON_WRITE_PATHS.create, { body }), requested: requestedTerms(body, { create: true }), unverifiable: [] };
    if (itemIds.length) target.requested.item_ids = [...new Set(itemIds)].sort();

    const out = await runWriteCommand(opts, ctx, {
        site, write: WRITE_IDS[0], app: COUPON_APP, targets: [target],
        header: {
            object: 'coupon-template', action: 'create', channel, channelLabel: CHANNEL_LABEL[channel], activityName: form.activityName,
            claimWindow: { from: beijingText(startTs), to: beijingText(endTs), zone: 'Asia/Shanghai' },
            scope: form.couponType === SCOPE.GOODS ? { items: form.itemLimit.allowedItemIds } : 'store-wide',
            exposure,
            warnings: [
                ...(exposure.unlimited ? ['unlimited stock: the exposure has no ceiling'] : []),
                'live from the start of the claim window; cannot be undone except by ending the template',
                ...(body.advanced_config.auto_renewal ? ['自动续期 is on: the platform will create identical templates when this one nears expiry — each is more exposure'] : []),
            ],
            notCreated: 'the related 粉丝券 / 复购券 the page pre-ticks (related_templates [])',
            notChecked: ['the page\'s overlap dialog for 好物推荐 / store coupons in the same window (its request has a shape never seen live)'],
            units: {
                money: '元 in the options (whole yuan), 分 on the wire (×100)',
                stock: '张; -1 on the wire is unlimited',
                time: 'Beijing time in the options, Unix seconds on the wire',
                exposure: '元 = total stock × face value',
            },
            fixedByPage: ['price_risk: {} (always empty on a create)', `frontend_version: "${FRONTEND_VERSION.create}" (the entry the page was opened from; not a version)`, 'the hidden 券面名称 is not sent (the page drops it)'],
        },
        announce: 'the channel catalog, the validators\' reads, the templates of this name, ONE POST coupon/templates/v2, the new template read back',
        previewNote: 'nothing was read or sent; --execute reads the page\'s own validators\' answers first and sends only a coupon the page would accept',
        undo: (tg, after) => (after?.id ? `xhs coupon-end --template-id ${after.id} --execute` : null),
        recheck: () => `xhs coupons --name ${JSON.stringify(form.activityName)}   (the templates whose name contains it: the new one is the 待领取 / 领取中 row) — read before sending anything again: a second send makes a second coupon`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async () => {
                const catalog = await readCatalog(read);
                const named = await readTemplatesNamed(read, form.activityName);
                const floors = await readValidatorFloors(read, { channel, scope: form.couponType, startTs, endTs });
                const itemsMissing = itemIds.length ? (await readSellerItems(read, [...new Set(itemIds)])).missing : [];
                const plan = planCreate({ form, catalog, floors, sameName: named.rows, itemsMissing, nowTs, ackLowDiscount: opts['ack-low-discount'] === true });
                const problems = [...plan.problems];
                if (!named.complete) problems.push('too many templates carry this name to look for a duplicate of it: use a more specific --activity-name');
                return { plan, conflict: problems.length ? problems.join('；') : null };
            },
            atDesired: () => false,
            conflict: (tg, before) => before.conflict,
            readAfter: async (tg, answer) => {
                const ids = answer.data?.template_ids;
                if (!Array.isArray(ids) || typeof ids[0] !== 'string' || ids[0] === '') {
                    target.noTemplateId = true;
                    return { id: null, observed: {}, notes: ['the answer carries no template id (data.template_ids): the new template cannot be read back by id'] };
                }
                const id = ids[0];
                const row = await readTemplateById(read, id);
                if (!row) return { id, observed: {}, notes: [`the new template ${id} is not in the list yet`] };
                const observed = observedTerms(row, { create: true });
                if (itemIds.length) observed.item_ids = await readCoveredItemIds(read, id);
                const related = answer.data.related_template_res_info;
                const info = {};
                if (ids.length > 1) info.extraTemplateIds = ids.slice(1);
                const notes = [];
                if (Array.isArray(related) && related.length) notes.push(`the answer lists ${related.length} related template(s) although none was asked for`);
                if (ids.length > 1) notes.push(`the answer lists ${ids.length} template ids (one was asked for): ${ids.join(', ')}`);
                return { id, observed, ...(notes.length ? { notes } : {}), ...(Object.keys(info).length ? { info } : {}) };
            },
            report: (tg, before, after) => ({ exposure: before.plan.exposure, ...(after.id ? { templateId: after.id } : {}) }),
        }),
    });
    if (target.noTemplateId && out.result.items?.length === 1) {
        // the platform said ok and gave no id: the coupon most likely exists. It is not "accepted but unverified" — nobody can say which template it is until it is found by its name.
        const it = out.result.items[0];
        it.outcome = OUTCOME.INDETERMINATE;
        it.detail = 'the platform answered ok but its answer carries no template id, so the new coupon cannot be read back: it was most likely created — find it by its activity name before anything is sent again';
        it.recheck = `xhs coupons --name ${JSON.stringify(form.activityName)}   (the templates whose name contains it: the new one is the 待领取 / 领取中 row) — read before sending anything again: a second send makes a second coupon`;
        out.result.summary = summarize(out.result.items);
        out.exitCode = planExitCode({ summary: out.result.summary, stopped: out.result.stopped });
    }
    return out;
}

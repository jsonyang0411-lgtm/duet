// `operation-plan`: create or 终止 ONE 运营计划 of 人群运营 / 运营计划 (src/ark/operation-plan-write.mjs).
//
// Write, buyer contact AND money in one request: at its send time the platform sends the chosen SMS (optionally with a 薯券) to every member of the crowd and bills it per message per
// recipient (0.03 元, next month's bill; a coupon is the seller's liability when used). Once it is running nothing can recall it; only a plan still waiting (status 1, 初始化) can be 终止d.
// So the preview states how it is judged — who is reached and what it costs come from the platform's own reads at --execute (the crowd's estimated size, the template's segment count)
// and a number that cannot be read is 「人数未知」 / 「费用未知」: STATE_CONFLICT, nothing sent — never an estimate of this tool's own.
//
// Preview unless --execute: the exact body (the seller id, the shop name and the crowd's size are placeholders: they are read at --execute), nothing read, nothing sent. With --execute the
// page's own reads come first — the session's seller (seller/info/v2), the crowd lists, the quota, the SMS template picker, the link target, the coupon, the plans already waiting, the
// template's segment count — any problem → STATE_CONFLICT with nothing sent; then ONE POST, never retried, then the plan list is read again: a created plan must show up as a new row of
// that name with status 1. `sms_test_send` (a real SMS to typed phone numbers) is never called.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`).

import { usageError } from '../errors.mjs';
import { CIRCLE_APP, CROWD_TABS, PATHS as USER_PATHS, crowdsQuery, readCrowds } from '../ark/users.mjs';
import { couponFilters, couponListQuery, assertCouponRows, checkCouponRows } from '../ark/promotion-tools.mjs';
import { MARKETING_PATHS } from '../ark/marketing.mjs';
import { readTemplateRow } from '../ark/coupon-write.mjs';
import { fromWire } from '../ark/wire-case.mjs';
import {
    LINK_LABEL, LINK_TYPES, NAME_MAX, PLAN_APP, PLAN_PATHS, PLAN_STATUS, PLAN_UNVERIFIABLE, SEND_HOUR_FROM, SEND_HOUR_TO, SEND_WINDOW_DAYS, SMS_FEE_FEN, STATUS_CANCELLED, STATUS_INIT,
    beijingText, buildPlanBody, cancelQuery, couponPO, couponProblems, createQuery, duplicateProblems, feeOf, judgeCancel, judgeCrowd, judgeTemplate, messageCountBody, newPlanRow,
    observedTermsOf, planFromOptions, planListQuery, quotaQuery, readMessageCount, readPlanPage, readQuota, readSellerIdentity, readTemplatePage, readVendorEvents,
    requestedTermsOf, itemSkusBody, readItemSkus, templateCouponProblems, templatesQuery, vendorEventsQuery,
} from '../ark/operation-plan-write.mjs';
import { ITEM_APP } from '../ark/items.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listField, readPages, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per action. */
export const WRITE_IDS = Object.freeze(['users.plan.create', 'users.plan.cancel']);
const WRITE_OF = Object.freeze({ create: WRITE_IDS[0], cancel: WRITE_IDS[1] });
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    action: { type: 'string' }, 'crowd-id': { type: 'string' }, name: { type: 'string' }, 'template-id': { type: 'string' }, 'send-time': { type: 'string' },
    'sku-id': { type: 'string' }, 'item-id': { type: 'string' }, 'event-uid': { type: 'string' }, 'coupon-template-id': { type: 'string' }, 'plan-id': { type: 'string' }, execute: { type: 'boolean' },
};

export const help = `xhs operation-plan — create or 终止 one 运营计划 (preview unless --execute)

  --action <a>              create | cancel (required)
  create:
  --crowd-id <id>           the crowd the plan goes to ("xhs crowds --tab recommended|custom" lists them); its estimated size is what the plan is sent for (required)
  --name <text>             the plan's name, at most ${NAME_MAX} characters (required)
  --template-id <id>        an approved SMS template ("xhs sms-templates"; required)
  --send-time <time>        Beijing "YYYY-MM-DD HH:mm:ss", after now, within ${SEND_WINDOW_DAYS} days, between ${String(SEND_HOUR_FROM).padStart(2, '0')}:00 and ${SEND_HOUR_TO}:00 (required)
  --sku-id <id> --item-id <id>  the link of the SMS opens this SKU (商详页); the item is asked for to check the SKU is its (the page's picker finds SKUs by name only) … or
  --event-uid <uid>         … this event page of the shop (活动页): one of the two (required)
  --coupon-template-id <id> also issue this coupon (全网自动推广券 1001 or 店铺CRM 25, 待领取 / 领取中) to the crowd (optional)
  cancel:
  --plan-id <id>            the plan to 终止: only one still waiting (status 1) can be
  --execute                 read, send ONE request, read the plan list back
${WRITE_PAGE_HELP}
Reach and cost: the SMS goes to the crowd's members at the send time and costs ${(SMS_FEE_FEN / 100).toFixed(2)} 元 per message segment per recipient on the next month's bill (the page's own price and formula:
预估花销 = estimated size × segments × 0.03); a coupon is the seller's liability when a buyer uses it. The preview cannot say how many people or how much: --execute reads the crowd's
size and the template's segment count from the platform and refuses (STATE_CONFLICT) when either is unknown — it never estimates one itself. Use tools/dry-execute.mjs to see the numbers
without sending. A plan is not a batch: one crowd, one send time, one run. It cannot be recalled once it is running; 终止 only works while it is still 初始化. Exit codes: 0 preview /
VERIFIED / NO_CHANGE, 1 anything less, 2 usage or refused before sending, 77 login.
`;

/**
 * The request a row shows is the one that was sent — and carries the session's seller id and shop name (read from seller/info/v2 for this one body). They are account identifiers:
 * the body is shown with both masked, and nothing else of that answer is ever taken.
 */
function maskIdentity(result) {
    for (const it of result.items ?? []) {
        const b = it.request?.body;
        if (!b || typeof b !== 'object') continue;
        if (typeof b.sellerId === 'string' && !b.sellerId.startsWith('<')) b.sellerId = '<the session\'s seller id: read at --execute, not shown>';
        if (b.smsPO && typeof b.smsPO.shopName === 'string' && !b.smsPO.shopName.startsWith('<')) b.smsPO.shopName = '<the session\'s shop name: read at --execute, not shown>';
    }
}

/** A crowd list tab read whole (the same read as custom-crowd's), rows as users.mjs readCrowds gives them. */
async function readTab(read, tab) {
    const { custom, label } = CROWD_TABS[tab];
    const r = await readPages({
        name: label, pageSize: 12, maxPages: 50, rowKey: (row) => String(row.id),
        readPage: async (page) => {
            const x = readCrowds((await read(USER_PATHS.crowds, { query: crowdsQuery({ custom, page, size: 12 }) })).data, { custom });
            return { list: x.rows, total: x.total };
        },
    });
    if (!r.complete) throw new Error(`the ${label} list was not read whole (${r.problems.join('; ') || 'incomplete'}): the plan's crowd could not be judged`);
    return r.rows;
}

/** The plan list read whole: rows as readPlanRow gives them. */
async function readPlans(read) {
    const r = await readPages({
        name: '运营计划', pageSize: 10, maxPages: 100, rowKey: (row) => String(row.id),
        readPage: async (page) => {
            const x = readPlanPage((await read(PLAN_PATHS.list, { query: planListQuery({ page, size: 10 }) })).data);
            return { list: x.rows, total: x.total };
        },
    });
    if (!r.complete) throw new Error(`the plan list was not read whole (${r.problems.join('; ') || 'incomplete'})`);
    return r.rows;
}

/** The picker's template list read until the id is found (or whole): the row, or null. */
async function findTemplate(read, id) {
    let found = null;
    const r = await readPages({
        name: '短信模板', pageSize: 20, maxPages: 50, rowKey: (row) => String(row.id),
        readPage: async (page) => {
            const x = readTemplatePage((await read(PLAN_PATHS.templates, { query: templatesQuery({ page, size: 20 }) })).data);
            if (found === null) found = x.rows.find((row) => String(row.id) === String(id)) ?? null;
            return { list: x.rows, total: x.total };
        },
    });
    if (found === null && !r.complete) throw new Error(`the SMS template list was not read whole (${r.problems.join('; ') || 'incomplete'}): template ${id} could not be told from missing`);
    return found;
}

/** The coupon by template id (the way the page's picker row and coupon-write's reads see it): { terms, amountConfig } or null. */
async function readCoupon(read, id) {
    const filters = couponFilters({ templateId: [id] });
    const data = (await read(MARKETING_PATHS.couponTemplates, { query: couponListQuery(filters, { page: 1, pageSize: 10 }) })).data;
    const rows = assertCouponRows(listField(data, 'templates', 'coupons'), 'the coupon list');
    checkCouponRows(rows, filters);
    const raw = rows.find((r) => r?.basic_info?.template_id === id);
    if (!raw) return null;
    const parsed = readTemplateRow(raw);
    const claim = raw.claim_limit?.claim_amount_info;
    return { terms: parsed.terms, activityName: parsed.terms.activity_name, thresholdFen: parsed.terms.threshold_amount_fen, discountFen: parsed.terms.discount_amount_fen, amountConfig: claim && typeof claim === 'object' && !Array.isArray(claim) ? fromWire(claim) : null };
}

export async function run(opts, ctx) {
    const action = String(opts.action ?? '');
    if (!Object.hasOwn(WRITE_OF, action)) throw usageError('--action must be create or cancel');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    return action === 'create' ? runCreate(opts, ctx, site) : runCancel(opts, ctx, site);
}

async function runCreate(opts, ctx, site) {
    if (opts['plan-id'] !== undefined) throw usageError('create takes --crowd-id, --name, --template-id, --send-time and a link (and no --plan-id)');
    const nowMs = (ctx.now ? ctx.now() : new Date()).getTime();
    const want = planFromOptions({
        crowdId: opts['crowd-id'], name: opts.name, templateId: opts['template-id'], sendTime: opts['send-time'], skuId: opts['sku-id'], eventUid: opts['event-uid'],
        itemId: opts['item-id'], couponTemplateId: opts['coupon-template-id'],
    }, { nowMs });

    const unknown = '<read at --execute>';
    const preview = buildPlanBody({
        name: want.name, estimateCount: unknown, sellerId: unknown, crowdId: want.crowdId,
        coupon: want.couponTemplateId === null ? null : { name: unknown, templateId: want.couponTemplateId, threshold: unknown, discount: unknown, amountConfig: unknown },
        link: want.link, templateId: want.templateId, shopName: unknown, sendTimeMs: want.sendTimeMs,
    });
    const target = {
        kind: 'operation-plan', id: null, request: req(site, PLAN_PATHS.create, { method: 'POST', query: createQuery(), body: preview }),
        requested: {}, unverifiable: PLAN_UNVERIFIABLE.map((u) => ({ ...u })),
    };
    const state = { reach: null, fee: null, quota: null, crowd: null, template: null, coupon: null, link: null };

    const out = await runWriteCommand(opts, ctx, {
        site, write: WRITE_OF.create, app: PLAN_APP, targets: [target],
        header: {
            object: 'operation-plan', action: 'create',
            plan: {
                name: want.name, crowdId: want.crowdId, templateId: want.templateId, sendTime: beijingText(want.sendTimeMs), zone: 'Asia/Shanghai',
                link: { type: LINK_LABEL[want.link.type], id: want.link.id, ...(want.link.itemId ? { itemId: want.link.itemId } : {}) }, coupon: want.couponTemplateId,
            },
            reach: { known: false, how: 'the crowd\'s estimated size (estimateCrowdCounts of its row) is read at --execute; an unknown size is STATE_CONFLICT' },
            cost: {
                known: false, formula: `estimated size × the template's segment count × ${(SMS_FEE_FEN / 100).toFixed(2)} 元 (the page's own formula), billed on the next month's bill`,
                coupon: want.couponTemplateId === null ? 'no coupon' : 'the coupon is the seller\'s liability when a buyer uses it: up to one per recipient, bounded by its remaining stock',
            },
            warnings: [
                'the SMS goes to buyers at the send time; the page has no way to recall a plan, only a plan still 初始化 can be 终止d',
                '短信 is billed per segment per recipient on the next month\'s bill (the preview cannot say how much: --execute reads the size and the segment count)',
            ],
            notCalled: ['sms_test_send (a real SMS to typed phone numbers) is never called'],
            units: { time: 'Beijing time in the options, epoch milliseconds on the wire', fee: '元 (0.03 per segment per recipient), computed in 分', reach: '人 (the crowd\'s estimated size)' },
        },
        announce: 'the session\'s seller, both crowd lists, the quota, the SMS template list, the link target, the coupon, the plans already waiting, the segment count, ONE POST crm/activity, the plan list read again',
        previewNote: 'nothing was read or sent; --execute reads who is reached and what it costs from the platform first and refuses what is unknown',
        undo: (tg, after) => (after?.id !== undefined && after?.id !== null ? `xhs operation-plan --action cancel --plan-id ${after.id} --execute   (only while the plan is still 初始化)` : null),
        recheck: () => 'xhs operation-plans   (the plans as the platform has them now) — read before sending anything again: a second send creates a second plan, and a second SMS run on the bill',
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const problems = [];
                const identity = readSellerIdentity((await read(PLAN_PATHS.sellerInfo)).data);
                // the 官方推荐人群 first; the 自定义人群 only when the id is not among them
                let crowds = await readTab(read, 'recommended');
                if (!crowds.some((c) => String(c.id) === want.crowdId)) crowds = crowds.concat(await readTab(read, 'custom'));
                const judged = judgeCrowd(crowds, want.crowdId);
                problems.push(...judged.problems);
                state.crowd = judged.crowd ? { id: judged.crowd.id, name: judged.crowd.name, estimate: judged.crowd.estimate, description: judged.crowd.description } : null;

                const quota = readQuota((await read(PLAN_PATHS.quota, { query: quotaQuery({ sellerId: identity.sellerId }) })).data);
                state.quota = quota.remaining;
                if (quota.remaining < 1) problems.push('近30天还剩 0 次: the platform\'s quota of plans for the last 30 days is used up (the page shows the number; this tool does not send into a quota of 0)');

                const templateRow = await findTemplate(read, want.templateId);
                let template = null;
                if (templateRow === null) problems.push(`SMS template ${want.templateId} is not in the template list the plan form offers`);
                else {
                    template = judgeTemplate(templateRow);
                    problems.push(...template.problems);
                    state.template = { id: template.row.id, custom: template.row.custom, status: template.row.status };
                }

                let linkOk = true;
                if (want.link.type === LINK_TYPES.sku) {
                    const skus = readItemSkus((await read(PLAN_PATHS.itemSkus, { method: 'POST', body: itemSkusBody({ itemId: want.link.itemId }) }, { app: ITEM_APP })).data, want.link.itemId);
                    const hit = skus.find((s) => s.skuId === want.link.id);
                    if (!hit) { linkOk = false; problems.push(`SKU ${want.link.id} is not one of item ${want.link.itemId}'s SKUs: the SMS's link would open nothing the seller chose`); }
                    else if (hit.deleted) { linkOk = false; problems.push(`SKU ${want.link.id} is deleted`); }
                } else {
                    const events = readVendorEvents((await read(PLAN_PATHS.vendorEvents, { query: vendorEventsQuery({ sellerId: identity.sellerId }) })).data);
                    if (!events.some((e) => e.uid === want.link.id)) { linkOk = false; problems.push(`event ${want.link.id} is not among the shop's events the plan form lists (get_vendor_events_serverless)`); }
                }
                state.link = { type: LINK_LABEL[want.link.type], found: linkOk };

                let coupon = null;
                if (want.couponTemplateId !== null) {
                    const c = await readCoupon(read, want.couponTemplateId);
                    if (c === null) problems.push(`coupon template ${want.couponTemplateId} was not found`);
                    else if (c.amountConfig === null) problems.push(`coupon ${want.couponTemplateId}'s row carries no claim amounts (claim_limit.claim_amount_info): the page's couponPO cannot be built`);
                    else {
                        problems.push(...couponProblems(c.terms));
                        coupon = couponPO({ name: c.activityName, templateId: want.couponTemplateId, thresholdFen: c.thresholdFen, discountFen: c.discountFen, amountConfig: c.amountConfig });
                        state.coupon = { id: want.couponTemplateId, channel: c.terms.promotion_channel, status: c.terms.status, totalStock: c.terms.total_stock, claimed: c.terms.claimed_amount ?? null };
                    }
                }
                if (template !== null) problems.push(...templateCouponProblems({ content: template.row.content, coupon: want.couponTemplateId === null ? null : coupon ?? {} }));

                const plans = await readPlans(read);
                problems.push(...duplicateProblems(plans, want.name));

                let segments = null;
                if (template !== null && template.problems.length === 0 && linkOk) {
                    segments = readMessageCount((await read(PLAN_PATHS.messageCount, {
                        method: 'POST', body: messageCountBody({ content: template.row.content, templateId: template.row.id, shopName: identity.sellerName, linkId: want.link.id, renderTemplateType: want.link.type, sellerId: identity.sellerId }),
                    })).data);
                }
                if (segments === null) problems.push('费用未知: the template\'s segment count could not be read (sms_message_count), so what the plan costs cannot be stated');
                const reach = judged.crowd && Number.isSafeInteger(judged.crowd.estimate) && judged.crowd.estimate > 0 ? judged.crowd.estimate : null;
                if (reach !== null && segments !== null) {
                    state.reach = reach;
                    state.fee = feeOf({ reach, segments });
                }
                if (problems.length) return { conflict: problems.join('；'), plans };

                const body = buildPlanBody({
                    name: want.name, estimateCount: reach, sellerId: identity.sellerId, crowdId: judged.crowd.id, coupon, link: want.link, templateId: template.row.id,
                    shopName: identity.sellerName, sendTimeMs: want.sendTimeMs,
                });
                tg.request = req(site, PLAN_PATHS.create, { method: 'POST', query: createQuery(), body });
                tg.requested = requestedTermsOf({ name: want.name, estimateCount: reach, includeCoupon: coupon !== null, sendTimeMs: want.sendTimeMs });
                return { conflict: null, plans };
            },
            atDesired: () => false,
            conflict: (tg, before) => before.conflict,
            readAfter: async (tg, answer, before) => {
                const after = await readPlans(read);
                const found = newPlanRow(before.plans, after, want.name);
                if (found.row === null) {
                    return {
                        id: null, observed: {},
                        notes: [found.ambiguous
                            ? `${found.count} new plans carry this name: which one this run made cannot be told`
                            : 'the new plan is not in the plan list yet (the list may lag the write): read the list before sending anything again'],
                    };
                }
                return { id: found.row.id, observed: observedTermsOf(found.row), notes: [] };
            },
            report: (tg, before, after) => ({ ...(state.reach !== null ? { reach: state.reach } : {}), ...(state.fee ? { feeYuan: state.fee.feeYuan } : {}), ...(after?.id !== undefined && after?.id !== null ? { planId: after.id } : {}) }),
        }),
    });
    maskIdentity(out.result);
    out.result.reach = state.reach !== null ? { known: true, people: state.reach, crowd: state.crowd?.name ?? null, crowdDescription: state.crowd?.description ?? null } : out.result.reach;
    if (state.fee) out.result.cost = { known: true, ...state.fee, quotaRemaining: state.quota, ...(state.coupon ? { coupon: state.coupon } : {}) };
    else if (state.quota !== null) out.result.quota = { remaining: state.quota };
    return out;
}

async function runCancel(opts, ctx, site) {
    for (const k of ['crowd-id', 'name', 'template-id', 'send-time', 'sku-id', 'event-uid', 'coupon-template-id']) {
        if (opts[k] !== undefined) throw usageError(`cancel takes --plan-id only (not --${k})`);
    }
    const id = String(opts['plan-id'] ?? '').trim();
    if (!ID.test(id)) throw usageError('--plan-id is required (the plan to 终止: "xhs operation-plans --raw" shows the ids; only a plan still 初始化 can be 终止d)');
    const target = {
        kind: 'operation-plan', id, request: req(site, PLAN_PATHS.cancel, { method: 'PUT', query: cancelQuery(id), body: {} }),
        requested: { status: STATUS_CANCELLED }, unverifiable: [],
    };
    return runWriteCommand(opts, ctx, {
        site, write: WRITE_OF.cancel, app: PLAN_APP, targets: [target],
        header: { object: 'operation-plan', action: 'cancel', planId: id, warnings: ['the plan will not be sent; there is no way to bring it back: a new plan is a new send (and a new quota use)'] },
        announce: 'the plan list read, ONE PUT crm/activity_cancel, the plan list read again',
        undo: () => null,       // the page has no un-cancel: a new plan is a new plan
        recheck: () => `xhs operation-plans   (the plan ${id}'s status as the platform has it now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async () => {
                const plans = await readPlans(read);
                const row = plans.find((p) => String(p.id) === id) ?? null;
                if (row === null) return { row: null, judged: { conflict: `plan ${id} is not in the plan list` } };
                return { row, judged: judgeCancel(row) };
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            readAfter: async () => {
                const row = (await readPlans(read)).find((p) => String(p.id) === id) ?? null;
                return { id, observed: row === null ? {} : { status: row.status }, notes: row === null ? ['the plan is no longer in the list: read the list before judging'] : [] };
            },
            report: (tg, before, after) => ({ status: { before: before.row ? { code: before.row.status, text: PLAN_STATUS[before.row.status] ?? null } : null, after: after?.observed?.status ?? null } }),
        }),
    });
}

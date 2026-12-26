// 商品 · 物流模板与发货时间、运费模板 (the toolbar's 批量操作 → 设置物流模板和发货时间 / 设置运费模板, and the 规格视图's 物流模板 pencil): the requests and the judgement around
// them. Pure — no browser, no network.
//
// Two modals of the 商品管理 page (itemark chunk 2604, module 64534), each sending the selection in ONE request (transform:false: camelCase on the wire):
//
//   设置物流模板和发货时间  EditLogisticsAndDeliveryModal @78636
//     POST /api/edith/product/get_delivery_time_rules   {logisticsPlanId, itemIds, skuIds}      (read, when the plan is chosen: which delivery times the plan allows)
//     POST /api/edith/product/batch_update_logistic_and_delivery_v3
//          {logisticsPlanId, deliveryTime: {type, time}, itemIds, skuIds, byModifyTool: true, isAsync}
//   设置运费模板            EditShippingTemplateModal @95235
//     GET  /api/edith/seller/list_carriage_template?pageNo=1&pageSize=1000                         (read: the shop's templates {templateId, costType})
//     POST /api/edith/product/batch_update_shipping_template_v3
//          {shippingTemplateId, itemShippingGrossWeights: [{itemId, shippingGrossWeight?}], isAsync, channel: 2, byModifyTool: true}
//
// deliveryTime (module 64534 @87992; the form's enum module 8091 @854092 names type 3 TODAY, 4 RELATIVE_NEW, 5 ABSOLUTE_NEW): 现货 当日发货 → {type: 3}; 现货 N hours →
// {type: 4, time: "N"}; 时段预售 N days → {type: 4, time: "N×24"} (hours, as a text); 定时预售 a date → {type: 5, time: "YYYY/MM/DD"}. 现货 and 时段预售 are told apart by the
// number of hours alone. A 运费模板 is set on the ITEM (the page: 更新同一个商品下的任何规格的运费模版，则该商品下的所有规格同步更新); a template charged by weight (costType 2) also
// carries the item's 物流重量 (含包装) in GRAMS — the page's input is kg, floor(kg × 1000).
//
// Not built: the asynchronous form (isAsync true: a task id), several items in one request, a plan of 三方行邮 (the page asks "所选商品将调整物流模版类型为行邮模式，商品价格将为包税税后价，
// 请确认。" — the price becomes the tax-included post-tax price, which this command cannot verify), and any "continue" flag (the bodies have none).

import { usageError } from '../errors.mjs';
import { addDays, isCalendarDate } from '../dates.mjs';
import { MAINTAIN_PATHS, UNION_TYPE, checkId, checkSkuIds } from './item-maintain.mjs';
import { sharedGuards } from './item-write.mjs';

export const LOGISTICS_PATHS = Object.freeze({
    logistics: MAINTAIN_PATHS.logistics, shipping: MAINTAIN_PATHS.shipping, rules: MAINTAIN_PATHS.rules, templates: MAINTAIN_PATHS.templates, plans: MAINTAIN_PATHS.plans,
});
/** The list query of the templates, as the modal sends it. */
export const TEMPLATES_QUERY = Object.freeze({ pageNo: 1, pageSize: 1000 });
/** The plan type the page confirms before it switches the item to the tax-included price. */
export const POST_MAIL_MODE = '三方行邮';
export const WEIGHT_COST_TYPE = 2;

const sorted = (list) => [...list].sort();

// ════════ the options ════════

/** `--delivery`: today | <n>h (现货, n hours) | <n>d (时段预售, n days) | YYYY-MM-DD (定时预售). */
export function parseDelivery(text) {
    const s = String(text ?? '').trim();
    if (s === 'today') return { kind: 'today' };
    let m = /^([1-9]\d{0,3})h$/i.exec(s);
    if (m) return { kind: 'hours', hours: Number(m[1]) };
    m = /^([1-9]\d{0,2})d$/i.exec(s);
    if (m) return { kind: 'days', days: Number(m[1]) };
    if (/^\d{4}-\d{2}-\d{2}$/.test(s) && isCalendarDate(s)) return { kind: 'date', date: s };
    throw usageError(`--delivery must be today (当日发货), <n>h (现货, n hours, like 48h), <n>d (时段预售, n days, like 5d) or a date YYYY-MM-DD (定时预售) (got "${s.slice(0, 20)}")`);
}

/** The deliveryTime of the body for a parsed --delivery (a key whose value is undefined is not sent: today has no time). */
export function deliveryWire(d) {
    switch (d.kind) {
        case 'today': return { type: 3 };
        case 'hours': return { type: 4, time: String(d.hours) };
        case 'days': return { type: 4, time: String(d.days * 24) };
        case 'date': return { type: 5, time: d.date.replace(/-/g, '/') };
        default: throw usageError('unknown delivery kind');
    }
}

/** `--weight-kg` → grams: at most 6 integer digits and 3 decimals (the page: 物流重量最多支持6位整数和3位小数), so floor(kg × 1000) loses nothing. */
export function parseWeightKg(text) {
    const s = String(text ?? '').trim();
    const m = /^(\d{1,6})(?:\.(\d{1,3}))?$/.exec(s);
    if (!m) throw usageError(`--weight-kg must be a weight in kg with at most 6 integer digits and 3 decimals, like 0.35 (the page: 物流重量最多支持6位整数和3位小数) (got "${s.slice(0, 20)}")`);
    return Number(m[1]) * 1000 + Number((m[2] ?? '').padEnd(3, '0'));
}

/**
 * The options → { form, itemId, skuIds, … }. Form 'logistics' needs --plan and --delivery together (the page requires the plan and the 发货模式 and time in one submit); form 'shipping'
 * needs --shipping-template and takes --weight-kg; --sku-id belongs to the first only (the second is set on the item).
 */
export function readLogisticsWant(opts, skuIds) {
    const itemId = checkId(opts['item-id'], '--item-id', '"xhs items" lists them');
    const ids = checkSkuIds(skuIds);
    const logistics = opts.plan !== undefined || opts.delivery !== undefined;
    const shipping = opts['shipping-template'] !== undefined || opts['weight-kg'] !== undefined;
    if (logistics === shipping) throw usageError('give the 物流模板 form (--plan and --delivery) or the 运费模板 form (--shipping-template, with --weight-kg for a template charged by weight) — one of them');
    if (logistics) {
        if (opts.plan === undefined || opts.delivery === undefined) throw usageError('--plan and --delivery go together: the page needs the 物流模板 and the 发货模式 with its time in one submit');
        const planId = checkId(opts.plan, '--plan', '"xhs item-config --view logistics" lists the shop\'s plans');
        const delivery = parseDelivery(opts.delivery);
        return { form: 'logistics', itemId, skuIds: ids, planId, delivery, wire: deliveryWire(delivery) };
    }
    if (opts['shipping-template'] === undefined) throw usageError('--weight-kg goes with --shipping-template');
    if (ids.length) throw usageError('--sku-id is for the 物流模板 form: a 运费模板 is set on the item (the page: 运费模版只支持商品维度设置，不支持规格维度)');
    const templateId = checkId(opts['shipping-template'], '--shipping-template', '--read-current lists the templates the page offers');
    return { form: 'shipping', itemId, skuIds: [], templateId, ...(opts['weight-kg'] !== undefined ? { grams: parseWeightKg(opts['weight-kg']) } : {}) };
}

// ════════ the bodies ════════

/** The batch_update_logistic_and_delivery_v3 body in the page's key order; the unused id list is []. */
export function logisticsBody({ planId, wire, itemIds = [], skuIds = [] }) {
    if ((itemIds.length > 0) === (skuIds.length > 0)) throw usageError('the request names one item or some SKUs, not both and not neither');
    if (itemIds.length > 1) throw usageError('one item per request');
    return { logisticsPlanId: planId, deliveryTime: wire, itemIds, skuIds, byModifyTool: true, isAsync: false };
}

/** The batch_update_shipping_template_v3 body in the page's key order; the weight (grams) only for a template charged by weight. */
export function shippingBody({ templateId, itemId, grams }) {
    const entry = grams === undefined ? { itemId } : { itemId, shippingGrossWeight: grams };
    return { shippingTemplateId: templateId, itemShippingGrossWeights: [entry], isAsync: false, channel: 2, byModifyTool: true };
}

/** The get_delivery_time_rules body the modal sends for this selection. */
export const rulesBody = ({ planId, itemIds = [], skuIds = [] }) => ({ logisticsPlanId: planId, itemIds, skuIds });

// ════════ the judgement ════════

/** The `deliveryTime` of a SKU row against the one the body sends: the type, and for a relative time the hours, for a date the day (the separators are the platform's). */
export function deliveryMatches(observed, wire) {
    if (!observed || observed.type !== wire.type) return false;
    if (wire.type === 3) return true;
    if (wire.type === 4) return observed.time === wire.time;
    if (wire.type === 5) {
        const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(String(observed.time ?? '').trim());
        return m !== null && `${m[1]}/${m[2].padStart(2, '0')}/${m[3].padStart(2, '0')}` === wire.time;
    }
    return false;
}

const overLimit = (units, threshold) => `${units} units: the page sends more than ${threshold} (the platform's SYNC_BATCH_THRESHOLD) asynchronously and gets a task id, which this command does not; name fewer SKUs per run`;

/**
 * The 物流模板 and 发货时间 form, before the delivery rules are read: the page's own refusals and filters, the plan, the units. `item` is the list row (read with `activity`), `skus`
 * the item's SKU rows (read with `logistics`), `plans` get_logistics_info's plans. Returns { conflict } | { atDesired } | { affected, units, plan, warnings } — the caller then reads
 * the delivery rules of the plan for exactly `affected` and asks judgeDeliveryRule.
 */
export function judgeLogisticsState({ sellerFreeze, item, skus, plans, want, threshold }) {
    if (item.deleted) return { conflict: 'the item is deleted' };
    if (item.unionType === UNION_TYPE) return { conflict: '组合品暂不支持该批量操作 (the toolbar filters a union item out)' };
    const bySku = new Map(skus.map((s) => [s.skuId, s]));
    let affected;
    if (want.skuIds.length) {
        const unknown = want.skuIds.filter((id) => !bySku.has(id));
        if (unknown.length) return { conflict: `not SKUs of item ${item.itemId}: ${unknown.join(', ')} (its SKUs: ${skus.map((s) => s.skuId).join(', ') || 'none'})` };
        const gone = want.skuIds.filter((id) => bySku.get(id).deleted);
        if (gone.length) return { conflict: `deleted SKUs: ${gone.join(', ')}` };
        affected = want.skuIds.map((id) => bySku.get(id));
    } else {
        affected = skus.filter((s) => !s.deleted);
        if (affected.length === 0) return { conflict: 'the item has no SKU this request could change' };
    }
    if (affected.every((s) => s.logisticsPlanId === want.planId && deliveryMatches(s.deliveryTime, want.wire))) return { atDesired: true, affected };

    const problems = sharedGuards({ sellerFreeze, itemFrozen: item.frozen }).map((r) => r.message);
    const channel = affected.filter((s) => s.channel).map((s) => s.skuId);
    if (channel.length) problems.push(`非自营店的渠道商品不支持修改物流模板 (${channel.join(', ')})`);
    // the modal's filter F: what attends 定金预售 or an activity is ignored after a dialog; named exactly, they refuse the request here instead of being dropped
    if (want.skuIds.length) {
        const busy = affected.filter((s) => s.activity || s.promotion).map((s) => s.skuId);
        if (busy.length) problems.push(`如下商品正在参加定金预售活动，不可以修改物流模版和发货时间 (${busy.join(', ')})`);
    } else if (item.activity || item.promotion) {
        problems.push(`商品正在参加定金预售活动，不可以修改物流模版和发货时间 (${item.itemId})`);
    }
    const units = want.skuIds.length ? want.skuIds.length : item.skuCount;
    if (units > threshold) problems.push(overLimit(units, threshold));

    const plan = plans.find((p) => p.planId === want.planId);
    if (!plan) problems.push(`物流模板 ${want.planId} is not one of the shop's logistics plans (get_logistics_info lists ${plans.length})`);
    else if (!plan.legal) problems.push(`物流模版 ${want.planId} 为${plan.logisticsMode ?? '?'}类型，与您的店铺类型不符，请修改 (legal: false)`);
    else if (plan.logisticsMode === POST_MAIL_MODE) {
        problems.push(`物流模版 ${want.planId} is of ${POST_MAIL_MODE} type: the page asks to confirm that the price becomes the tax-included post-tax price, which this command does not reproduce`);
    }
    if (problems.length) return { conflict: problems.join('；') };

    const warnings = ['更改物流模板，可能导致商品售价和发货时间发生变化；物流模板变更后可能会上架失败，需手动上架商品 (the page\'s banner) — the SKUs\' prices and switches are read back and compared'];
    if (item.buyable) warnings.push('the item is on sale now: a buyer sees the new delivery promise at once');
    return { affected, units, plan, warnings };
}

/**
 * Is this delivery one the plan's rules allow for this selection? `rules` is readDeliveryRules' answer, `today` the Beijing day (the page counts from the browser's today).
 * 现货: a row of `existing` (当日发货 is the timeType 3 row; hours are the timeType 4 rows' value). 预售: the plan must support it for every id asked about (no reason rows), and the
 * days / the date must lie within the presale row's min..max days.
 */
export function judgeDeliveryRule({ delivery, rules, today }) {
    const d = delivery;
    if (d.kind === 'today') {
        return rules.existing.some((e) => e.timeType === 3) ? { ok: true } : { conflict: 'the plan offers no 当日发货 (the rules\' existing rows have no timeType 3)' };
    }
    if (d.kind === 'hours') {
        if (rules.existing.some((e) => e.timeType === 4 && e.value === d.hours)) return { ok: true };
        const offered = rules.existing.filter((e) => e.timeType === 4).map((e) => e.value);
        return { conflict: `the plan does not offer ${d.hours} hours for 现货 (it offers ${offered.length ? offered.join(', ') : 'no hour value'})` };
    }
    if (!rules.supportPreSale) {
        const why = rules.reasons.map((r) => `${r.id ?? r.source}: ${r.message ?? `code ${r.code ?? '?'}`}`).join('；');
        return { conflict: `如下商品不能修改为预售模式 (${why})` };
    }
    const kind = d.kind === 'days' ? 'relative' : 'fixed';
    const row = rules.presale.find((p) => p.kind === kind);
    if (!row) return { conflict: `the plan offers no ${kind === 'relative' ? '时段预售' : '定时预售'} (the rules' presale rows have no such row)` };
    if (d.kind === 'days') {
        return d.days >= row.minDays && d.days <= row.maxDays ? { ok: true } : { conflict: `时段预售 ${d.days} days is outside the plan's ${row.minDays}..${row.maxDays} days` };
    }
    const from = addDays(today, row.minDays);
    const to = addDays(today, row.maxDays);
    return d.date >= from && d.date <= to ? { ok: true } : { conflict: `定时预售 ${d.date} is outside the plan's ${from}..${to} (today ${today} + ${row.minDays}..${row.maxDays} days)` };
}

/**
 * The 运费模板 form: the page's menu is disabled for a frozen shop and filters a union item out; the template must be one the modal lists; a template charged by weight (costType 2)
 * asks a weight, any other asks none. `item` is the list row read with `shipping`, `templates` readCarriageTemplates' answer.
 * Returns { conflict } | { atDesired } | { send: { grams? }, template, warnings }.
 */
export function judgeShipping({ sellerFreeze, item, templates, want, threshold }) {
    if (item.deleted) return { conflict: 'the item is deleted' };
    const tpl = templates.find((t) => t.templateId === want.templateId);
    if (!tpl) return { conflict: `运费模板 ${want.templateId} is not one of the templates the page offers (list_carriage_template lists ${templates.length}; --read-current shows their ids)` };
    const byWeight = tpl.costType === WEIGHT_COST_TYPE;
    // a weight for a template that is not charged by weight is not something the page can say, even when the template is already the item's
    if (!byWeight && want.grams !== undefined) {
        return { conflict: `this template is not charged by weight (costType ${tpl.costType}): the page asks no weight and sends none, so leave --weight-kg out` };
    }
    if (item.shippingTemplateId === want.templateId && (!byWeight || want.grams === undefined || item.shippingGrossWeight === want.grams)) return { atDesired: true, template: tpl };
    const problems = [];
    if (sellerFreeze) problems.push('您的店铺被冻结，解冻后可发布、编辑商品');
    if (item.unionType === UNION_TYPE) problems.push('组合品暂不支持该批量操作 (the toolbar filters a union item out)');
    if (byWeight && want.grams === undefined) {
        problems.push(`this template is charged by weight: the page asks the item's 物流重量（含包装） before it sends, so give --weight-kg (the item's weight now: ${item.shippingGrossWeight} g)`);
    }
    if (1 > threshold) problems.push(overLimit(1, threshold));
    if (problems.length) return { conflict: problems.join('；') };
    const warnings = ['买家看到的运费会按新模板算 (buyer-visible); 运费模板在商品维度上，该商品下的所有规格同步更新'];
    if (item.frozen) warnings.push('the item is frozen (item_freeze): the page runs no item check for this modal, the platform may refuse it (failData)');
    return { send: byWeight ? { grams: want.grams } : {}, template: tpl, before: { templateId: item.shippingTemplateId, grams: item.shippingGrossWeight }, warnings };
}

// ════════ the read-back ════════

/** The SKUs (sorted ids among `affectedIds`) the read-back shows on the plan and on the delivery time asked. */
export function observedAfterLogistics({ skus, affectedIds, planId, wire }) {
    const rows = affectedIds.map((id) => skus.find((s) => s.skuId === id)).filter(Boolean);
    return {
        skusOnPlan: sorted(rows.filter((s) => s.logisticsPlanId === planId).map((s) => s.skuId)),
        skusOnDelivery: sorted(rows.filter((s) => deliveryMatches(s.deliveryTime, wire)).map((s) => s.skuId)),
    };
}

export const requestedAfterLogistics = ({ affectedIds }) => ({ skusOnPlan: sorted(affectedIds), skusOnDelivery: sorted(affectedIds) });

/**
 * What moved that nobody asked for: a SKU outside the request whose plan or delivery time moved, a SKU of the request whose price, market price or shelf switch moved (the page's banner
 * says a plan change may do all three), a SKU that vanished or appeared.
 */
export function logisticsSideEffects({ beforeSkus, afterSkus, affectedIds }) {
    const moved = [];
    const timeText = (t) => `${t.type}${t.time === null ? '' : `:${t.time}`}`;
    for (const b of beforeSkus) {
        const a = afterSkus.find((x) => x.skuId === b.skuId);
        if (!a) { moved.push(`SKU ${b.skuId} is gone from the item`); continue; }
        if (affectedIds.includes(b.skuId)) {
            if (a.price !== b.price || a.originalPrice !== b.originalPrice) moved.push(`SKU ${b.skuId}: price ${b.price} → ${a.price}, market price ${b.originalPrice} → ${a.originalPrice} (分)`);
            if (a.available !== b.available) moved.push(`SKU ${b.skuId}: available ${b.available} → ${a.available}`);
        } else {
            if (a.logisticsPlanId !== b.logisticsPlanId) moved.push(`SKU ${b.skuId}: logistics plan ${b.logisticsPlanId} → ${a.logisticsPlanId}`);
            if (timeText(a.deliveryTime) !== timeText(b.deliveryTime)) moved.push(`SKU ${b.skuId}: deliveryTime ${timeText(b.deliveryTime)} → ${timeText(a.deliveryTime)}`);
        }
    }
    for (const a of afterSkus) if (!beforeSkus.some((b) => b.skuId === a.skuId)) moved.push(`SKU ${a.skuId} appeared on the item`);
    return moved;
}

/** The item row after a 运费模板 write: the template id and, when a weight was sent, the weight in grams. */
export const observedAfterShipping = ({ item, send }) => ({
    shippingTemplateId: item.shippingTemplateId,
    ...(send.grams !== undefined ? { shippingGrossWeight: item.shippingGrossWeight } : {}),
});
export const requestedAfterShipping = ({ want, send }) => ({ shippingTemplateId: want.templateId, ...(send.grams !== undefined ? { shippingGrossWeight: send.grams } : {}) });

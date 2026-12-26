// `item-logistics`: set the 物流模板 and 发货时间 of ONE item (or some of its SKUs), or the 运费模板 of ONE item, the way the 商品管理 list's 批量操作 → 设置物流模板和发货时间 /
// 设置运费模板 do (src/ark/item-logistics.mjs). Two forms of one command:
//
//   --plan <id> --delivery <today | 48h | 5d | 2026-12-01> [--sku-id …]   设置物流模板和发货时间: batch_update_logistic_and_delivery_v3
//   --shipping-template <id> [--weight-kg <kg>]                          设置运费模板: batch_update_shipping_template_v3 (on the item, never on a SKU)
//
// Write, buyer-visible (the delivery promise; a tax plan changes the price; the shipping fee). Preview unless --execute: the exact request, nothing read, nothing sent.
// `--read-current` reads (read only) and says what --execute would do. With --execute the page's own state is read first — the shop's freeze, the platform's synchronous limit, the item's
// list row and SKU rows, and for the first form the shop's logistics plans and the delivery rules of the plan for exactly these ids (get_delivery_time_rules), for the second the shop's
// 运费模板 — and the page's refusals and filters are applied (STATE_CONFLICT, nothing sent; already so → NO_CHANGE_NEEDED). Then ONE request, never retried, then the item and its SKUs are
// read again: every SKU named must be on the plan and have the delivery time (first form), the item must have the template and the weight (second form). The page's banner warns that a
// plan change may change the price and the delivery time and may take the item off the shelf: the SKUs' prices and switches are read before and after and a move is a side effect.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`).

import { usageError } from '../errors.mjs';
import { todayInShanghai } from '../dates.mjs';
import { failureText } from '../ark/item-write.mjs';
import { readLogisticsPlans } from '../ark/item-config.mjs';
import {
    LOGISTICS_PATHS, TEMPLATES_QUERY, judgeDeliveryRule, judgeLogisticsState, judgeShipping, logisticsBody, logisticsSideEffects, observedAfterLogistics, observedAfterShipping,
    readLogisticsWant, requestedAfterLogistics, requestedAfterShipping, rulesBody, shippingBody,
} from '../ark/item-logistics.mjs';
import { MAINTAIN_APP, MAX_OBJECTS, readCarriageTemplates, readDeliveryRules, taskIdOf } from '../ark/item-maintain.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, req } from './named.mjs';
import { executeWould, readItemSkus, readItemAndSkus, readListedItem, readShop, runReadCurrent } from './item-maintain-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): the 物流模板 and 发货时间 form, the 运费模板 form. */
export const WRITE_IDS = Object.freeze(['item.logistics.set', 'item.shipping_template.set']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'item-id': { type: 'string' }, 'sku-id': { type: 'list' }, plan: { type: 'string' }, delivery: { type: 'string' },
    'shipping-template': { type: 'string' }, 'weight-kg': { type: 'string' }, 'read-current': { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs item-logistics — set the 物流模板 and 发货时间, or the 运费模板, of one item (preview unless --execute)

  --item-id <id>             the item (required; "xhs items" lists them)
物流模板和发货时间 (give --plan and --delivery together):
  --plan <id>                the 物流模板 (logisticsPlanId; "xhs item-config --view logistics" lists the shop's plans)
  --delivery <v>             today = 现货 当日发货 · <n>h = 现货 n hours (like 48h) · <n>d = 时段预售 n days (like 5d) · YYYY-MM-DD = 定时预售 on that day;
                             what is allowed comes from the plan's rules (get_delivery_time_rules), read at --execute / --read-current
  --sku-id <id,id>           only these SKUs (the 规格视图 form, at most ${MAX_OBJECTS}); without it the item (all its SKUs)
运费模板 (set on the item):
  --shipping-template <id>   the 运费模板 (templateId; --read-current lists the ids the page offers)
  --weight-kg <kg>           the item's 物流重量（含包装）in kg, up to 6 integer digits and 3 decimals — only for a template charged by weight (costType 2); sent as grams

  --read-current             preview only: read the item and the plan or template list (read only) and say what --execute would do
  --execute                  read the state, send ONE request, read the item back
${WRITE_PAGE_HELP}
BUYER-VISIBLE. The page's banner for a plan change: 更改物流模板，可能导致商品售价和发货时间发生变化，物流模板变更后可能会上架失败，需手动上架商品 — the prices and switches of the SKUs are
read back and a move is reported as a side effect. Refused before sending: a frozen shop or item, a union item, an item that attends 定金预售 or an activity, a plan or template the page
does not offer, a plan of type 三方行邮 (the page confirms that the price becomes the tax-included price: not reproduced), a delivery time the plan's rules do not allow, a selection of more
units than the platform's synchronous limit (the page's asynchronous form). Several items in one run are not built.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const kgText = (g) => `${Math.trunc(g / 1000)}.${String(g % 1000).padStart(3, '0')}`;

/** The --delivery spelling of a SKU row's deliveryTime, for an undo hint (null when it is not a form --delivery takes). */
function deliverySpelling(d) {
    if (d.type === 3) return 'today';
    if (d.type === 4 && /^[1-9]\d{0,5}$/.test(d.time ?? '')) return `${d.time}h`;
    if (d.type === 5 && /^\d{4}\/\d{2}\/\d{2}$/.test(d.time ?? '')) return d.time.replace(/\//g, '-');
    return null;
}

export async function run(opts, ctx) {
    const want = readLogisticsWant(opts, listOption(opts['sku-id']));
    if (opts['read-current'] && opts.execute) throw usageError('--read-current is for a preview (without --execute): --execute reads the item first anyway');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const logistics = want.form === 'logistics';
    const write = logistics ? WRITE_IDS[0] : WRITE_IDS[1];
    const today = todayInShanghai(ctx.now ? ctx.now() : new Date());
    const missing = { conflict: `item ${want.itemId} is not in the 商品管理 list (a wrong id, or a channel item: those are another view)` };

    const body = logistics
        ? logisticsBody({ planId: want.planId, wire: want.wire, itemIds: want.skuIds.length ? [] : [want.itemId], skuIds: want.skuIds })
        : shippingBody({ templateId: want.templateId, itemId: want.itemId, grams: want.grams });
    const target = {
        kind: logistics ? (want.skuIds.length ? 'sku-logistics' : 'item-logistics') : 'item-shipping-template', id: want.itemId,
        request: req(site, logistics ? LOGISTICS_PATHS.logistics : LOGISTICS_PATHS.shipping, { body }), requested: {}, unverifiable: [],
    };

    /** The 物流模板 form: everything read before the send and the judgement of it (the same function serves --execute and --read-current). */
    const gatherLogistics = async (read) => {
        const shop = await readShop(read);
        const { item, skus } = await readItemAndSkus(read, want.itemId, { itemOpts: { activity: true }, skuOpts: { logistics: true } });
        if (!item) return { shop, item: null, skus: [], judged: missing };
        const plans = readLogisticsPlans((await read(LOGISTICS_PATHS.plans, { method: 'POST' })).data);
        const state = judgeLogisticsState({ sellerFreeze: shop.sellerFreeze, item, skus, plans, want, threshold: shop.threshold });
        if (state.conflict || state.atDesired) return { shop, item, skus, plans, judged: state };
        // the rules are asked for exactly the ids the request names, as the modal does when the plan is chosen
        const rules = readDeliveryRules((await read(LOGISTICS_PATHS.rules, { body: rulesBody({ planId: want.planId, itemIds: want.skuIds.length ? [] : [want.itemId], skuIds: want.skuIds }) })).data);
        const rule = judgeDeliveryRule({ delivery: want.delivery, rules, today });
        return { shop, item, skus, plans, rules, judged: rule.conflict ? { conflict: rule.conflict } : state };
    };

    /** The 运费模板 form: the shop, the item row and the templates the modal lists. */
    const gatherShipping = async (read) => {
        const shop = await readShop(read);
        const item = await readListedItem(read, want.itemId, { shipping: true });
        if (!item) return { shop, item: null, templates: [], judged: missing };
        const templates = readCarriageTemplates((await read(LOGISTICS_PATHS.templates, { query: TEMPLATES_QUERY })).data);
        return { shop, item, templates, judged: judgeShipping({ sellerFreeze: shop.sellerFreeze, item, templates, want, threshold: shop.threshold }) };
    };
    const gather = logistics ? gatherLogistics : gatherShipping;

    const header = logistics
        ? { object: want.skuIds.length ? 'sku-logistics' : 'item-logistics', itemId: want.itemId, ...(want.skuIds.length ? { skuIds: want.skuIds } : {}), plan: want.planId, delivery: want.delivery, deliveryTime: want.wire }
        : { object: 'item-shipping-template', itemId: want.itemId, shippingTemplate: want.templateId, ...(want.grams !== undefined ? { weightKg: kgText(want.grams), grams: want.grams } : {}),
            units: { option: 'kg (up to 3 decimals)', wire: 'grams (floor(kg × 1000), a whole number)', readBack: 'the list row\'s shipping_gross_weight, grams' } };
    let previewNote = 'nothing was read or sent; --read-current reads the item (read only) and says what --execute would do';
    if (!opts.execute && opts['read-current']) {
        const what = logistics ? 'the shop\'s freeze and limit, the item, its SKUs, the shop\'s logistics plans and the plan\'s delivery rules' : 'the shop\'s freeze and limit, the item and the 运费模板 the page offers';
        const g = await runReadCurrent(opts, ctx, gather, what);
        const j = g.judged;
        if (logistics) {
            header.current = g.item
                ? { listed: true, buyable: g.item.buyable, skuCount: g.item.skuCount, itemFreeze: g.item.frozen, sellerFreeze: g.shop.sellerFreeze, syncThreshold: g.shop.threshold,
                    skus: g.skus.filter((s) => !s.deleted).map((s) => ({ skuId: s.skuId, available: s.available, logisticsPlanId: s.logisticsPlanId, deliveryTime: s.deliveryTime })) }
                : { listed: false };
            if (g.plans) header.plans = g.plans.map((p) => ({ planId: p.planId, logisticsMode: p.logisticsMode ?? null, legal: p.legal }));
            if (g.rules) header.rules = { existing: g.rules.existing, presale: g.rules.presale, supportPreSale: g.rules.supportPreSale, reasons: g.rules.reasons.length };
        } else {
            header.current = g.item
                ? { listed: true, shippingTemplateId: g.item.shippingTemplateId, shippingGrossWeightGrams: g.item.shippingGrossWeight, itemFreeze: g.item.frozen, sellerFreeze: g.shop.sellerFreeze }
                : { listed: false };
            header.templates = g.templates.map((t) => ({ templateId: t.templateId, costType: t.costType }));
        }
        header.executeWould = executeWould(j, (x) => (logistics ? { skus: x.affected.map((s) => s.skuId), units: x.units, warnings: x.warnings } : { templateId: want.templateId, ...(x.send.grams !== undefined ? { grams: x.send.grams } : {}), warnings: x.warnings }));
        previewNote = 'the item was read (read only); nothing was sent — this is what --execute would do if the item is still as it was read';
    }

    const undo = (tg, after, before) => {
        if (!before) return null;       // a preview, or a row that was never read: the old state is not known
        const j = before.judged;
        if (!logistics) {
            const old = j.before;
            const tpl = before.templates.find((t) => t.templateId === old.templateId);
            if (old.templateId === '') return 'the item had no 运费模板 before: the page has no way to take one away';
            if (!tpl) return `the old 运费模板 ${old.templateId} is not one of the templates the page offers now`;
            return `xhs item-logistics --item-id ${want.itemId} --shipping-template ${old.templateId}${tpl.costType === 2 ? ` --weight-kg ${kgText(old.grams)}` : ''} --execute`;
        }
        // one command per group of SKUs that had the same plan and delivery time
        const groups = new Map();
        for (const s of j.affected) {
            const key = `${s.logisticsPlanId}|${s.deliveryTime.type}|${s.deliveryTime.time}`;
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(s);
        }
        const wholeItem = want.skuIds.length === 0 && groups.size === 1;
        return [...groups.values()].map((list) => {
            const spell = deliverySpelling(list[0].deliveryTime);
            if (spell === null) return `SKU ${list.map((s) => s.skuId).join(',')}: deliveryTime type ${list[0].deliveryTime.type} is not a form --delivery takes — put it back in the page`;
            const alt = list[0].deliveryTime.type === 4 && Number(list[0].deliveryTime.time) % 24 === 0 ? ` (or ${Number(list[0].deliveryTime.time) / 24}d if it was a 时段预售)` : '';
            return `xhs item-logistics --item-id ${want.itemId} --plan ${list[0].logisticsPlanId} --delivery ${spell}${wholeItem ? '' : ` --sku-id ${list.map((s) => s.skuId).join(',')}`} --execute${alt}`;
        }).join('   then   ');
    };

    return runWriteCommand(opts, ctx, {
        site, write, app: MAINTAIN_APP, targets: [target], header, previewNote, undo,
        announce: logistics
            ? 'the shop freeze and the synchronous limit, the item list row, its SKU rows, the logistics plans and the delivery rules read, ONE batch_update_logistic_and_delivery_v3, the SKU rows read again'
            : 'the shop freeze and the synchronous limit, the item list row and the 运费模板 list read, ONE batch_update_shipping_template_v3, the item list row read again',
        recheck: () => `xhs item --item-id ${want.itemId}${logistics ? '' : ' --raw'}   (${logistics ? 'each SKU\'s logisticsPlanId and deliveryTime' : 'the item\'s shipping_template_id and shipping_gross_weight'}) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => (logistics ? {
            readBefore: async (tg) => {
                const g = await gatherLogistics(read);
                if (g.judged.affected && !g.judged.atDesired) tg.requested = requestedAfterLogistics({ affectedIds: g.judged.affected.map((s) => s.skuId) });
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => failureText(answer.data),
            readAfter: async (tg, answer, before) => {
                const skus = await readItemSkus(read, want.itemId, { logistics: true });
                const notes = [];
                const task = taskIdOf(answer.data);
                if (task) notes.push(`the answer carries a task id (${task}) although the request was the synchronous form: the work may still be running — "xhs task-history --task-id ${task}" reads it`);
                return {
                    id: want.itemId, skus, notes,
                    observed: observedAfterLogistics({ skus, affectedIds: before.judged.affected.map((s) => s.skuId), planId: want.planId, wire: want.wire }),
                    info: { note: 'the SKUs are read from get_skus_by_item_ids; the delivery time is compared by its type and its hours (or its day)' },
                };
            },
            sideEffects: (tg, before, after) => logisticsSideEffects({ beforeSkus: before.skus, afterSkus: after.skus, affectedIds: before.judged.affected.map((s) => s.skuId) }),
            report: (tg, before, after) => ({
                skus: { named: before.judged.affected.length, units: before.judged.units },
                buyable: { before: before.skus.filter((s) => s.buyable).length, after: after.skus.filter((s) => s.buyable).length, of: after.skus.length },
                warnings: before.judged.warnings,
            }),
        } : {
            readBefore: async (tg) => {
                const g = await gatherShipping(read);
                if (g.judged.send) {
                    tg.request = req(site, LOGISTICS_PATHS.shipping, { body: shippingBody({ templateId: want.templateId, itemId: want.itemId, grams: g.judged.send.grams }) });
                    tg.requested = requestedAfterShipping({ want, send: g.judged.send });
                }
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => failureText(answer.data),
            readAfter: async (tg, answer, before) => {
                const item = await readListedItem(read, want.itemId, { shipping: true });
                if (!item) throw new Error('the item is not in the list any more');
                const notes = [];
                const task = taskIdOf(answer.data);
                if (task) notes.push(`the answer carries a task id (${task}) although the request was the synchronous form: the work may still be running — "xhs task-history --task-id ${task}" reads it`);
                return {
                    id: want.itemId, item, notes, observed: observedAfterShipping({ item, send: before.judged.send }),
                    info: { itemBuyable: item.buyable, note: 'read from the list row, an index that lags behind a write (the page waits PRODUCT_LIST_REFRESH_DELAY ms before it re-reads)' },
                };
            },
            report: (tg, before, after) => ({
                template: { before: before.judged.before.templateId, after: after.item.shippingTemplateId },
                weight: { before: before.judged.before.grams, after: after.item.shippingGrossWeight, units: 'grams' },
                buyable: { before: before.item.buyable, after: after.item.buyable },
                warnings: before.judged.warnings,
            }),
        }),
    });
}

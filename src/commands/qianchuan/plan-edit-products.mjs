// `qianchuan plan-edit-products`: add or remove the products of ONE 全域推广 · 推商品 控成本 plan (QC-09) — the product field of the plan's EDIT form, saved with
// the form's whole-plan request (POST /ad/api/creation/v1/ad/update). The form, its reads and the run are shared (edit-form-body.mjs, edit-form-reads.mjs,
// edit-form-write.mjs); this file is the product field.
//
// AVAILABILITY: registered and previewable; execution path verified OFFLINE against a fake platform that answers only in the shapes the page's code reads, and executed for real on
// 2026-10-09 (docs/VALIDATION.md section 35): a test product added to a plan this tool had made itself and removed again, two updates, both VERIFIED_SUCCESS. No update request of the
// page's own has ever been captured: grade B. That approval covered that run only: a new real run needs a new written agreement.
//
// WHAT THE PAGE DOES (bundle store qianchuan, app `qc/uni-creation`, read 2026-10-08): the product field (module 82355) is filled from goodsInfos (`ProductEdit`,
// index~94 @34343); the picker (index~5 module 50921) removes a product by splicing it out of the field's value (`eh`) — for a product whose creatives the plan
// has filled in it first asks "确定要删除商品吗？删除商品后将清空商品创意内容…" (`eg`; a 智能优选 plan has none) — and adds products through its drawer, which
// hands back the whole list with the new rows APPENDED (index~94 @19585, module 64224, the click handler: `d.push(p)`). Its limits: at most 30 products (56549 `tn`, maxSize 30) and at least one
// (`RequireValidator`, "请添加商品"); a product the platform marks undeliverable is only a WARNING in edit mode (`DeliveryValidator`: "当前存在N个商品暂不支持投放…"),
// which this tool makes stricter: it does not ADD such a product (one the plan already holds stays, as on the page). Products being added are read the way the
// page turns product ids into rows (module 82355 `A` → 88089 `jn`: get-product-detail; create-reads.mjs readProducts): their channel (productChannelInfos[id].channel — an
// object on the page, `channelInfo.channel`, whose `channelId` the product card prints, sent as it is in productChannelMap; an integer is accepted too) and tags
// (productInfos[id].ecpProductTagList). The drawer's own list rows (list-products) carry the same two fields under the same names; which source an
// operator's click uses was not distinguished. The picker's own marks ARE read, for the products being ADDED (product-precheck.mjs: one list-products GET per added product, before
// the verdict and again before the send): a product the picker will not let the operator pick (already in a 全域 plan of the same kind under this 抖音号, the shop's authorization
// missing, grayed out) is not added.
// The product list reaches the body in two places: orderInfo.createMultiProductsCreative (module 9741: one element per product, the 智能优选 stub — productId,
// isUserEdit false, creativeType 2, the 抖音号's ids, hideInAweme true, no material) and orderInfo.productTagsMap / productChannelMap (the product field's own
// transformer). Those key paths, for the products added or removed, are the ONLY places where the body differs from the unchanged form (bodyDiff).
// SHOP PLAN: the same picker writes 「该商品已创建「全店托管」计划。当前计划成功创建后，全店托管计划将停止投放该商品」 under a selectable product that the shop's 全店托管 plan holds
// (theme module 65380 `disabled-reason`; the words are the create page's): adding such a product takes it over from that plan. This command reads that mark for the products being
// added (the picker's isInUniPromShop; qianchuan plan-product-candidates shows it as inShopPlan): the page lets the operator pick such a product, so it is not blocked, but the
// page's sentence is in the result's platformEffects and on stderr before a real send. The shop plan itself is not read back.
// BROTHER PLANS: on an account with hitProductNobidAllowList the page asks the plan's brother (POST batch-get-brother-ad) before saving changed products and, when
// there is one, asks the operator to confirm that "本次编辑涉及商品信息更改，下列计划将会同步更改" — the brother plan's products change too (index~105 module
// 91397, the dialog module 80799). This command asks the same, says so in the result's platformEffects and on stderr before a real send (running with --execute
// is that confirmation), and does NOT read the brother plan back.
// RESTORE: --to <the list it read before> --from <the list it wrote>; a removed product that comes back gets the stub creative the form builds (a 智能优选 plan
// holds nothing else), and whatever the platform kept for it is not restored.

import { usageError } from '../../errors.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, parseIdList } from '../../write-command.mjs';
import { ACCOUNT_OPTIONS } from './common.mjs';
import { readProducts } from './create-reads.mjs';
import { MAX_PRODUCTS } from './edit-form-body.mjs';
import { readBrotherPlan } from './edit-form-reads.mjs';
import { FORM_HELP, agreementTarget, runFormEdit } from './edit-form-write.mjs';
import { ID_HINT, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP } from './plan-common.mjs';
// The picker's words under a selectable product that the shop's 全店托管 plan holds (theme module 65380): the one text qianchuan plan-product-candidates shows, not a copy
// (a test holds an independent literal of it against this export).
import { SHOP_PLAN_NOTICE } from './product-picker.mjs';
import { NO_TAKEOVER_WORDS, TAKEOVER_NOT_READ_WORDS, consultPicker, precheckHelp, reconsultPicker, takeoverWords } from './product-precheck.mjs';

export const options = {
    id: { type: 'string' }, add: { type: 'string' }, remove: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-edit-products — add or remove products of ONE 推商品 控成本 plan through its edit form (WRITE: a preview unless --execute)

  --id <id>            the plan's id (digits; ONE plan per run, as the page's edit form) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --add <id>[,…]       products to add (ids as in the product list); appended after the plan's products, in this order
  --remove <id>[,…]    products to remove (one the plan does not hold is said and skipped)
  --to <id>[,…]        instead of --add / --remove: the whole product list the plan should have (what a restore entry uses)
  --from <id>[,…]      (optional) the products the plan is approved to have NOW (any order): a plan that no longer reads them is not written
  --agreement <file>   { "targets": [ { "id": "<plan>", "to": "<id>,<id>…", "from": "<id>,…" } ] } — exactly one target, the lists as text
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the 商品 field of a 全域推广 推商品 plan's edit form (编辑 → 选择要投放的商品), saved with 保存. The page's limits: 1 to ${MAX_PRODUCTS} products; a product
being added must be found by get-product-detail, and one the platform marks undeliverable is not added (the page only warns in edit mode; this tool is stricter).
The products reach the body as orderInfo.createMultiProductsCreative (one 智能优选 element per product) and orderInfo.productTagsMap / productChannelMap.
${precheckHelp({
    products: 'every product being ADDED (the ones the plan holds already are not looked at; a run that adds nothing makes none of these reads)',
    again: 'immediately before the send, ahead of the last re-reads of the plan and of its excluded materials (those two stay the last reads before the send)',
})}Adding a product that the shop's 全店托管 plan holds
(「${SHOP_PLAN_NOTICE}」) takes it over from that plan — the 全店托管 plan stops delivering it (qianchuan plan-product-candidates shows it as inShopPlan: pick a product with available true and
inShopPlan false when the 全店托管 plan must keep it); the 全店托管 plan is not read back. On an account with hitProductNobidAllowList the plan's
brother plan (控成本 ↔ 放量) is asked: the page warns "本次编辑涉及商品信息更改，下列计划将会同步更改" — its products change too — and running with --execute is that
confirmation; the brother plan is not read back (read it with qianchuan campaign-detail).
${SCOPE_HELP}${FORM_HELP}${OUTCOMES_HELP}${RESTORE_HELP}A removed product that is added back gets the 智能优选 stub creative the form builds.
`;

const listText = (ids) => [...ids].sort().join(',');

/** The products to send: the flags or the agreement. `change` is { add } | { remove } | { to } (ids in the order given). Usage errors only. */
export function targetsOf(opts) {
    const parseList = (text, name) => parseIdList(text, { name, max: MAX_PRODUCTS });
    const fromAgreement = agreementTarget(opts, ['id', 'add', 'remove', 'to', 'from'], (t) => {
        if (typeof t.to !== 'string') throw usageError(`agreement target ${t.id}: "to" must be the product list as text ("<id>,<id>…")`);
        if (t.from !== null && typeof t.from !== 'string') throw usageError(`agreement target ${t.id}: "from" must be the product list as text`);
        return { id: t.id, change: { to: parseList(t.to, 'to') }, from: t.from === null ? null : listText(parseList(t.from, 'from')) };
    });
    if (fromAgreement) return fromAgreement;
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const given = ['add', 'remove', 'to'].filter((k) => opts[k] !== undefined);
    if (given.length !== 1) throw usageError(`give exactly one of --add, --remove or --to (got ${given.length ? given.map((k) => `--${k}`).join(', ') : 'none'})`);
    const [k] = given;
    const change = { [k]: parseList(opts[k], k) };
    return { id, change, from: opts.from === undefined ? null : listText(parseList(opts.from, 'from')) };
}

/** The product ids the plan holds, in its order (goodsInfos). */
const currentIds = (facts) => facts.goods.map((g) => g.id);

/** The product list after the change, in the form's order: the plan's products that stay, in their order, then the ones added, in the order given. */
export function desiredIds(change, current) {
    if (change.add) return [...current, ...change.add.filter((id) => !current.includes(id))];
    if (change.remove) return current.filter((id) => !change.remove.includes(id));
    return [...current.filter((id) => change.to.includes(id)), ...change.to.filter((id) => !current.includes(id))];
}

/** What changes: the products added and removed. */
export function delta(change, current) {
    const next = desiredIds(change, current);
    return { next, added: next.filter((id) => !current.includes(id)), removed: current.filter((id) => !next.includes(id)) };
}

const spec = {
    command: 'plan-edit-products',
    targetOf: (opts) => targetsOf(opts),
    currentOf: (facts) => listText(currentIds(facts)),
    unsound: () => [],
    desiredOf: (target, facts) => listText(desiredIds(target.change, currentIds(facts))),
    extraReads: async (t, account, target, c) => {
        const { added } = delta(target.change, currentIds(c.facts));
        const products = added.length ? await readProducts(t, account, added, c.aweme.userId, { objectChannel: true }) : [];
        // The picker's mark of each product being added that get-product-detail found (a missing one is blocked below anyway, and the picker would not list it). Nothing is added, nothing is asked.
        const foundIds = products.filter((p) => p.found).map((p) => p.id);
        const picker = foundIds.length > 0
            ? await consultPicker(t, account, { awemeId: c.aweme.userId, awemeRow: c.aweme, info: c.startUp.info, white: c.startUp.white, ids: foundIds })
            : null;
        const brother = c.accountFacts.hitProductNobidAllowList ? await readBrotherPlan(t, account, target.id) : null;
        c.brother = brother;
        const report = added.length === 0 ? undefined : { picker: picker === null ? { asked: false, why: 'get-product-detail found none of the products being added' } : picker.report };
        return { products, brother, picker, report };
    },
    blockReasons: (target, c) => {
        const current = currentIds(c.facts);
        const reasons = [];
        const { next } = delta(target.change, current);
        if (next.length === 0) reasons.push('the plan would have no product left: the form refuses to save it ("请添加商品", RequireValidator of module 82355)');
        if (next.length > MAX_PRODUCTS) reasons.push(`the plan would have ${next.length} products: the form's picker takes at most ${MAX_PRODUCTS} (56549 \`tn\`, maxSize)`);
        const rows = c.extra.products ?? [];
        const notFound = rows.filter((p) => !p.found).map((p) => p.id);
        if (notFound.length) reasons.push(`商品详情里没有这些商品：${notFound.join(', ')} (get-product-detail, the page's way of turning ids into rows)`);
        const undeliverable = rows.filter((p) => p.found && !p.deliverable);
        if (undeliverable.length) {
            reasons.push(`当前存在${undeliverable.length}个商品暂不支持投放：${undeliverable.map((p) => `${p.id}（${p.reasons.join('/')}）`).join(', ')} — the page only warns in edit mode; this tool does not add a product the platform marks undeliverable`);
        }
        // the picker's drawer would not let the operator pick these (product-precheck.mjs)
        if (c.extra.picker) reasons.push(...c.extra.picker.blocked);
        return reasons;
    },
    // the picker once more, immediately before the send
    preSend: async (t, account, target, c) => (c.extra.picker ? reconsultPicker(t, account, c.extra.picker) : null),
    apply: (model, target, c) => {
        const { next } = delta(target.change, currentIds(c.facts));
        const kept = new Map(model.products.map((p) => [p.id, p]));
        const rows = new Map((c.extra.products ?? []).map((p) => [p.id, p]));
        const products = next.map((id) => kept.get(id) ?? (() => {
            const r = rows.get(id);
            // module 88089 `jn`: channelInfo is the product's productChannelInfos entry (its `channel` is what the transformer reads), the tags its ecpProductTagList
            return { id, productId: id, channelInfo: r.channel === null ? undefined : { channel: r.channel }, ecpProductTagList: r.tags };
        })());
        return { ...model, products };
    },
    intended: (target, c) => {
        const { added, removed } = delta(target.change, currentIds(c.facts));
        const changed = [...added, ...removed];
        return {
            body: changed.flatMap((id) => [`orderInfo.createMultiProductsCreative[productId=${id}]`, `orderInfo.productTagsMap.${id}`, `orderInfo.productChannelMap.${id}`]),
            required: changed.map((id) => `orderInfo.createMultiProductsCreative[productId=${id}]`),
            bodyExact: ['orderInfo.productTagsMap', 'orderInfo.productChannelMap'],
            detail: changed.flatMap((id) => [`goodsInfos[id=${id}]`, `adDetailInfo.createMultiProductsCreative[productId=${id}]`, `adDetailInfo.productIdAndYuntuBrandId.${id}`]),
            detailExact: ['adDetailInfo.productIdAndYuntuBrandId'],
        };
    },
    // the form builds one creative per product: the read-back must show the creatives of exactly the products asked for, not only the products
    alsoRequested: (target, c) => {
        const want = listText(desiredIds(target.change, currentIds(c.facts)));
        return [{ field: 'createMultiProductsCreative', desired: want, matches: (row) => row.creativeProducts === want, observed: (row) => row.creativeProducts }];
    },
    effects: (target, c) => {
        const out = [];
        if (c.brother) {
            out.push(`the plan has a brother plan (${c.brother.adId}): the page asks before saving changed products — "本次编辑涉及商品信息更改，下列计划将会同步更改" and "“将会删除”的商品在下列计划中的创意信息将会同步删除" (module 80799) — so the brother plan's products change too; running with --execute is that confirmation, and the brother plan is NOT read back here (qianchuan campaign-detail --id ${c.brother.adId})`);
        }
        out.push('the page\'s product picker marks products that cannot be picked (already in a 全域 plan of the same kind under this 抖音号, …) and says why; this tool reads that mark for every product being ADDED '
            + 'before it decides and again just before the send, and refuses the edit when one is marked (reads.picker has what it read); the products the plan holds already are not looked at, '
            + 'and the platform\'s answer to the update is still what says whether the form was saved');
        if (delta(target.change, currentIds(c.facts)).added.length > 0) {
            const picker = c.extra.picker ?? null;
            out.push(picker === null ? TAKEOVER_NOT_READ_WORDS : picker.takeover.length > 0 ? takeoverWords(picker.takeover) : NO_TAKEOVER_WORDS);
        }
        return out;
    },
    notes: (target, c) => {
        const current = currentIds(c.facts);
        const already = target.change.add ? target.change.add.filter((id) => current.includes(id)) : [];
        const absent = target.change.remove ? target.change.remove.filter((id) => !current.includes(id)) : [];
        return [
            ...(already.length ? [`already in the plan, nothing to add for ${already.join(', ')}`] : []),
            ...(absent.length ? [`not in the plan, nothing to remove for ${absent.join(', ')}`] : []),
            ...(c.extra.picker?.hints ?? []).map((hint) => `product picker: ${hint}`),
        ];
    },
};

export async function run(opts, ctx) {
    return runFormEdit(opts, ctx, spec);
}

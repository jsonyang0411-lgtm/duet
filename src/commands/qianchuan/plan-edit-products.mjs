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
import { consultOverallPicker, reconsultOverallPicker } from './create-picker-overall.mjs';
import { readProducts } from './create-reads.mjs';
import { readDeliveryType, readPairRow } from './create-reads-overall.mjs';
import { MAX_PRODUCTS } from './edit-form-body.mjs';
import { readBrotherPlan } from './edit-form-reads.mjs';
import { FORM_HELP, agreementTarget, runFormEdit } from './edit-form-write.mjs';
import { detailPairPath, pairPath, withPairChanges } from './edit-overall-body.mjs';
import { OVERALL_HELP, withOverall } from './edit-overall-write.mjs';
import { ID_HINT, OUTCOMES_HELP, RESTORE_HELP, SCOPE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP } from './plan-common.mjs';
// The picker's words under a selectable product that the shop's 全店托管 plan holds (theme module 65380): the one text qianchuan plan-product-candidates shows, not a copy
// (a test holds an independent literal of it against this export).
import { SHOP_PLAN_NOTICE } from './product-picker.mjs';
import { NO_TAKEOVER_WORDS, TAKEOVER_NOT_READ_WORDS, consultPicker, precheckHelp, reconsultPicker, takeoverWords } from './product-precheck.mjs';

export const options = {
    id: { type: 'string' }, add: { type: 'string' }, remove: { type: 'string' }, to: { type: 'string' }, from: { type: 'string' }, pair: { type: 'list' },
    ...AGREEMENT_OPTIONS, ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan plan-edit-products — add or remove products of ONE 推商品 控成本 plan through its edit form (WRITE: a preview unless --execute)

  --id <id>            the plan's id (digits; ONE plan per run, as the page's edit form) — the "id" of a row of qianchuan uni-campaigns (see Scope below)
  --add <id>[,…]       products to add (ids as in the product list); appended after the plan's products, in this order
  --remove <id>[,…]    products to remove (one the plan does not hold is said and skipped)
  --to <id>[,…]        instead of --add / --remove: the whole product list the plan should have (what a restore entry uses)
  --from <id>[,…]      (optional) the products the plan is approved to have NOW (any order): a plan that no longer reads them is not written
  --pair <productId>:<awemeUserId>
                       (乘方 plans) a (product, 抖音号) pair to add: the product's id and the 抖音号's user id, digits both; repeatable, or a comma list
  --agreement <file>   { "targets": [ { "id": "<plan>", "to": "<id>,<id>…", "from": "<id>,…" } ] } — exactly one target, the lists as text (on a 乘方 plan the lists may be pairs, <product>:<抖音号>)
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
${SCOPE_HELP}${FORM_HELP}${OVERALL_HELP}On a 乘方 plan a pair is a (product, 抖音号): one creative entry each, in the order the form builds them (products by first appearance, the 抖音号 of a product in the order they come). The
plan's value is its pair list (<product>:<抖音号>, sorted), which is also what a restore entry holds. On a 乘方 plan --add <id>[,…] pairs each product with the plan's ONE 抖音号 (a plan with several 抖音号 is refused:
name the pair with --pair), --pair <product>:<抖音号> adds exactly that pair (the product may be one the plan has), --remove <id>[,…] takes the product with ALL its pairs (the page's row 删除), --to <id>,… sets the
products (kept ones keep their pairs, new ones are paired with the plan's one 抖音号) and --to <product>:<抖音号>,… sets the exact pair list (a pair of a product that goes on is removed alone). Before a pair is added:
the product's detail (get-product-detail, for a product the plan does not have), the multi form's 抖音号 list for the pair (get-aweme-list-v2 with the product, action 11: a pair the list does not offer or refuses is refused),
check-product-delivery-type for a new product, and the product picker's mark (list-products, once more immediately before the send): a pair any plan holds is refused (publishing or saving it can make the platform
delete or change that plan). The page limits hold after the change (30 products, 30 抖音号 under a product, at least one product); the ROI cap is asked for the pairs the form will hold. The page re-derives AIGC when the
products or 抖音号 change (on with a 官方 or 自运营 抖音号): the request keeps the plan's AIGC and says what the page would have set, except that a change which would make the page force the plan's AIGC off is refused
(plan-edit-form-aigc --to off first). Ran for real on 2026-10-11, once each way: --add and --remove of one product on a tool-made paused test plan with one 抖音号, both read back exactly
(docs/VALIDATION.md section 52); --pair and --to were not run for real.
${OUTCOMES_HELP}${RESTORE_HELP}A removed product that is added back gets the 智能优选 stub creative the form builds.
`;

const listText = (ids) => [...ids].sort().join(',');
/** The pair list as text: <product>:<抖音号>, each once, sorted, comma-joined — the value of a 乘方 plan\'s products, and what its restore entry holds. */
export const pairListText = (pairs) => [...new Set(pairs.map((p) => `${p.productId}:${p.awemeUid}`))].sort().join(',');

const PAIR = /^([1-9]\d{0,31}):([1-9]\d{0,31})$/;
/** Most pairs one run names: the page\'s 30 products with 30 抖音号 each. */
const MAX_PAIRS = MAX_PRODUCTS * 30;

/** The pairs of a list option (each piece may be a comma list): <productId>:<awemeUserId>, digits both, each pair once. Usage errors only. */
function parsePairs(pieces, name) {
    const out = [];
    for (const piece of pieces.flatMap((x) => String(x).split(','))) {
        const text = piece.trim();
        const m = PAIR.exec(text);
        if (m === null) throw usageError(`${name} must look like <productId>:<awemeUserId> (the product's id and the 抖音号's user id, digits both; got ${JSON.stringify(text.slice(0, 60))})`);
        if (out.some((p) => p.productId === m[1] && p.awemeUid === m[2])) throw usageError(`${name} names the same pair twice (${text})`);
        out.push({ productId: m[1], awemeUid: m[2] });
    }
    if (out.length === 0) throw usageError(`${name} needs at least one pair`);
    if (out.length > MAX_PAIRS) throw usageError(`${name} names ${out.length} pairs, at most ${MAX_PAIRS} (30 products with 30 抖音号 each)`);
    return out;
}

/** A list option that holds product ids ({ ids }) or pairs ({ pairs }, as soon as one piece has a colon); a list that mixes them is a usage error. */
function parseSide(text, name) {
    if (!String(text).includes(':')) return { ids: parseIdList(text, { name, max: MAX_PRODUCTS }) };
    if (String(text).split(',').some((x) => !x.includes(':'))) throw usageError(`${name}: give product ids or <productId>:<awemeUserId> pairs, not both in one list`);
    return { pairs: parsePairs([text], name) };
}

/** The products to send: the flags or the agreement. `change` is { add } | { remove } | { to } (ids in the order given) or, for a 乘方 plan, { pair } | { toPairs } with pairForm true. Usage errors only. */
export function targetsOf(opts) {
    const target = (id, change, from) => ({ id, change, from: from === null ? null : (from.pairs ? pairListText(from.pairs) : listText(from.ids)), ...(from?.pairs ? { fromPairs: true } : {}) });
    const changeOf = (to) => (to.pairs ? { toPairs: to.pairs, pairForm: true } : { to: to.ids });
    // (--pair is checked on its own: the list of flags agreementTarget names in its message stays what it was for a 全域 plan\'s run)
    if (opts.agreement !== undefined && opts.pair !== undefined) throw usageError('give --agreement or --pair, not both (the agreement\'s "to" and "from" may hold <productId>:<awemeUserId> pairs)');
    const fromAgreement = agreementTarget(opts, ['id', 'add', 'remove', 'to', 'from'], (t) => {
        if (typeof t.to !== 'string') throw usageError(`agreement target ${t.id}: "to" must be the product list as text ("<id>,<id>…")`);
        if (t.from !== null && typeof t.from !== 'string') throw usageError(`agreement target ${t.id}: "from" must be the product list as text`);
        return target(t.id, changeOf(parseSide(t.to, 'to')), t.from === null ? null : parseSide(t.from, 'from'));
    });
    if (fromAgreement) return fromAgreement;
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required (or --agreement)', ID_HINT);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const given = ['add', 'remove', 'to', 'pair'].filter((k) => opts[k] !== undefined);
    if (given.length !== 1) throw usageError(`give exactly one of ${opts.pair !== undefined ? '--add, --remove, --pair or --to' : '--add, --remove or --to'} (got ${given.length ? given.map((k) => `--${k}`).join(', ') : 'none'})`);
    const [k] = given;
    const from = opts.from === undefined ? null : parseSide(opts.from, 'from');
    if (k === 'pair') return target(id, { pair: parsePairs(Array.isArray(opts.pair) ? opts.pair : [opts.pair], '--pair'), pairForm: true }, from);
    if (k === 'to') return target(id, changeOf(parseSide(opts.to, 'to')), from);
    return target(id, { [k]: parseIdList(opts[k], { name: k, max: MAX_PRODUCTS }) }, from);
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

const baseSpec = {
    command: 'plan-edit-products',
    targetOf: (opts) => targetsOf(opts),
    currentOf: (facts) => listText(currentIds(facts)),
    unsound: () => [],
    desiredOf: (target, facts) => {
        if (target.change.pairForm === true || target.fromPairs === true) {
            throw usageError('--pair (and a list of <productId>:<awemeUserId> pairs in --to or --from) is for 乘方 plans, whose products are paired with 抖音号; this plan is a 全域 plan: give product ids (--add, --remove, --to <id>,…)');
        }
        return listText(desiredIds(target.change, currentIds(facts)));
    },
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

// ---------------------------------------------------------------------------------------------------------------------
// THE 乘方 BRANCH (built from the saved page code of the multi-抖音号 edit form; run for real on 2026-10-11, docs/VALIDATION.md section 52). A pair is a (product, 抖音号): the product field and the 抖音号 field of the multi form
// (index~94 @38275, index~101 @66854) and ONE creative entry per pair (the entry builder `W`, index~98 @25166). The page adds a pair through the product picker and the 抖音号 drawer (index~5 @57095,
// index~15 @19420: get-aweme-list-v2 with the product, action 18, updateAdId) and removes a product with its row 删除 (index~8 @66853) or one pair by deselecting the 抖音号 (index~98 @21916); the
// limits are 1 to 30 products, at most 30 抖音号 under a product and a 抖音号 for every product (index~106 @69676, index~100 @63688, index~95 @69344-69561). The pair\'s row is read the way the 乘方 create
// reads it (action 11 with the product: live-verified on 2026-10-09), and a pair that ANY plan holds is refused (create-picker-overall.mjs): publishing or saving it can make the platform delete or change
// that plan. After a product change the page re-derives AIGC (index~96 @58023): the build keeps the plan\'s own value and says what the page would have set; where the page forces it OFF (no 官方 or
// 自运营 抖音号 left, auto-pull closed) and the plan\'s AIGC is on, the run is refused.

/**
 * What a change does to the plan\'s pairs: `desired` (the pair list after it), `text` (that list as text), `added` / `removedPairs` / `removedProducts`, the ids it leaves alone (`already` there / `absent`) and
 * `problems` (why the change cannot be made at all: a product id alone does not say which pair when the plan holds several 抖音号).
 */
export function pairDelta(change, facts) {
    const current = facts.pairs.map((p) => ({ productId: p.productId, awemeUid: p.awemeUid }));
    const has = (list, productId, awemeUid) => list.some((p) => p.productId === productId && p.awemeUid === awemeUid);
    const productsNow = facts.goods.map((g) => g.id);
    const awemes = [...new Set(current.map((p) => p.awemeUid))];
    const only = awemes.length === 1 ? awemes[0] : null;
    const problems = [];
    const already = [];
    const absent = [];
    const added = [];
    const removedPairs = [];
    const removedProducts = [];
    const needsOnly = (ids) => {
        if (only === null && ids.length > 0) {
            problems.push(`the plan holds ${awemes.length} 抖音号, so a product id alone does not say which pair to add (${ids.join(', ')}): name the pair with --pair <productId>:<awemeUserId>`);
        }
        return only;
    };
    if (change.add !== undefined) {
        const uid = needsOnly(change.add);
        if (uid !== null) for (const id of change.add) (has(current, id, uid) ? already.push(id) : added.push({ productId: id, awemeUid: uid }));
    } else if (change.remove !== undefined) {
        for (const id of change.remove) (productsNow.includes(id) ? removedProducts : absent).push(id);
    } else if (change.pair !== undefined) {
        for (const p of change.pair) (has(current, p.productId, p.awemeUid) ? already.push(`${p.productId}:${p.awemeUid}`) : added.push({ productId: p.productId, awemeUid: p.awemeUid }));
    } else if (change.to !== undefined) {
        for (const id of productsNow) if (!change.to.includes(id)) removedProducts.push(id);
        const fresh = change.to.filter((id) => !productsNow.includes(id));
        const uid = needsOnly(fresh);
        if (uid !== null) for (const id of fresh) added.push({ productId: id, awemeUid: uid });
    } else if (change.toPairs !== undefined) {
        const wanted = change.toPairs;
        for (const id of productsNow) {
            const mine = current.filter((p) => p.productId === id);
            const keep = mine.filter((p) => has(wanted, p.productId, p.awemeUid));
            if (keep.length === 0) removedProducts.push(id);
            else for (const p of mine) if (!has(keep, p.productId, p.awemeUid)) removedPairs.push(p);
        }
        for (const w of wanted) if (!has(current, w.productId, w.awemeUid)) added.push({ productId: w.productId, awemeUid: w.awemeUid });
    }
    const gone = (p) => removedProducts.includes(p.productId) || has(removedPairs, p.productId, p.awemeUid);
    const desired = [...current.filter((p) => !gone(p)), ...added];
    return { desired, text: pairListText(desired), added, removedPairs, removedProducts, already, absent, problems };
}

/** The pairs of the plan that a change touches (added, removed alone, or taken with their product), for the paths the change may reach. */
function touchedPairs(d, facts) {
    return [...d.added, ...d.removedPairs, ...d.removedProducts.flatMap((id) => facts.pairs.filter((p) => p.productId === id))];
}

/** The model after the change: the pairs removed, the products removed, the pairs added with the rows the reads gave (edit-overall-body.mjs withPairChanges). */
function applyPairs(model, target, c) {
    const d = c.extra.delta ?? pairDelta(target.change, c.facts);
    const added = d.added.map((a, i) => {
        const row = c.extra.rows?.[i];
        const product = c.extra.products?.find((p) => p.id === a.productId);
        return { productId: a.productId, awemeUid: a.awemeUid, tags: product?.tags, row: { authTypes: row?.authTypes, channel: row?.channel } };
    });
    return withPairChanges(model, { removedPairs: d.removedPairs, removedProducts: d.removedProducts, added });
}

const overall = {
    currentOf: (facts) => pairListText(facts.pairs),
    unsound: (facts, target) => pairDelta(target.change, facts).problems,
    desiredOf: (target, facts) => pairDelta(target.change, facts).text,
    // --from names the approved state: pairs as they are, or the plan\'s product list (then the plan\'s pairs are the approved ones when the products match)
    approvedOf: (target, facts) => {
        if (target.from === null) return null;
        if (target.fromPairs) return target.from;
        return target.from === listText(facts.goods.map((g) => g.id)) ? pairListText(facts.pairs) : target.from;
    },
    // the ROI cap is the suggestion for the pairs the form holds at 保存
    suggestionPairs: (target, facts) => pairDelta(target.change, facts).desired,
    // the 抖音号 ids of the pairs being added: a result prints an index for them (the pair lists currentValue, desiredValue, observedValue and restore are the way back and keep the ids)
    awemeIds: (target, c) => pairDelta(target.change, c.facts).added.map((a) => a.awemeUid),
    extraReads: async (t, account, target, c) => {
        const d = pairDelta(target.change, c.facts);
        const held = new Set(c.facts.goods.map((g) => g.id));
        const fresh = [...new Set(d.added.map((a) => a.productId))].filter((id) => !held.has(id));
        const products = fresh.length ? await readProducts(t, account, fresh, undefined, { objectChannel: true }) : [];
        const rows = [];
        for (const a of d.added) {
            const known = products.find((p) => p.id === a.productId);
            rows.push(known !== undefined && !known.found
                ? { found: false, skipped: true, productId: a.productId, userId: a.awemeUid, row: null }
                : await readPairRow(t, account, a));
        }
        const deliveries = [];
        for (const p of products) if (p.found) deliveries.push(await readDeliveryType(t, account, p.id));
        const picker = d.added.length ? await consultOverallPicker(t, account, { pairs: d.added, rows, info: c.startUp.info, white: c.startUp.white }) : null;
        return {
            delta: d, products, rows, deliveries, picker,
            report: d.added.length === 0 ? undefined : {
                addedPairs: d.added.map((a, i) => ({
                    productId: a.productId, awemeUid: a.awemeUid, productFound: products.find((p) => p.id === a.productId)?.found ?? true, rowFound: rows[i].found === true,
                    official: rows[i].official ?? null, self: rows[i].self ?? null, disabled: rows[i].disabled ?? null, disableReasons: rows[i].disableReasons ?? null, ineligible: rows[i].ineligible ?? null,
                })),
                deliveryTypes: deliveries.map((x) => ({ productId: x.productId, flagged: x.flagged.length })),
                picker: picker.report,
            },
        };
    },
    blockReasons: (target, c) => {
        const d = c.extra.delta;
        const reasons = [];
        const products = new Set(d.desired.map((p) => p.productId));
        if (products.size === 0) reasons.push('the plan would have no product left: the form refuses to save it ("请添加商品", RequireValidator of module 82355)');
        if (products.size > MAX_PRODUCTS) reasons.push(`the plan would have ${products.size} products: the form's picker takes at most ${MAX_PRODUCTS} (maxSize, index~106 @69676)`);
        for (const id of products) {
            const n = new Set(d.desired.filter((p) => p.productId === id).map((p) => p.awemeUid)).size;
            if (n > 30) reasons.push(`the plan would have ${n} 抖音号 under product ${id}: the form takes at most 30 per product (Cd, index~100 @63688)`);
        }
        const notFound = (c.extra.products ?? []).filter((p) => !p.found).map((p) => p.id);
        if (notFound.length) reasons.push(`商品详情里没有这些商品：${notFound.join(', ')} (get-product-detail, the page's way of turning ids into rows)`);
        const undeliverable = (c.extra.products ?? []).filter((p) => p.found && !p.deliverable);
        if (undeliverable.length) {
            reasons.push(`当前存在${undeliverable.length}个商品暂不支持投放：${undeliverable.map((p) => `${p.id}（${p.reasons.join('/')}）`).join(', ')} — the page only warns in edit mode; this tool does not add a product the platform marks undeliverable`);
        }
        d.added.forEach((a, i) => {
            const row = c.extra.rows[i];
            if (row.skipped) return;
            if (!row.found) {
                reasons.push(`抖音号 ${a.awemeUid} 不在商品 ${a.productId} 的多抖音号列表里（get-aweme-list-v2，action 11）：页面不会让这个组合被选上`);
                return;
            }
            if (row.ineligible) reasons.push(`抖音号校验失败（${a.awemeUid}）：${row.ineligible}`);
            if (row.disabled || row.disableReasons.length > 0) {
                reasons.push(`页面的多抖音号列表不让选商品 ${a.productId} 下的抖音号 ${a.awemeUid}（isProductUniPromDisabled ${row.disabled}，productDisableReasons [${row.disableReasons.join(', ')}]）`);
            }
        });
        for (const x of c.extra.deliveries ?? []) {
            if (x.flagged.length > 0) reasons.push(`商品 ${x.productId} 的投放类型检查（check-product-delivery-type）列出了：${JSON.stringify(x.flagged).slice(0, 200)}；页面只在商城投放时把它当错误，这条命令不对非空的返回添加`);
        }
        if (c.extra.picker !== null) reasons.push(...c.extra.picker.blocked);
        // the page forces AIGC off (and locks the switch) when no 官方 / 自运营 抖音号 is left and the auto-pull is closed: a plan whose AIGC is on would change with the products
        if (reasons.length === 0 && applyPairs(c.model, target, c).aigc.changedByProducts) {
            reasons.push('after the change no chosen 抖音号 is 官方 or 自运营 and the auto-pull is closed: the page forces AIGC off and locks the switch (index~96 @58023, @59329), so the plan\'s AIGC (on) would change with the products; '
                + 'turn it off first with plan-edit-form-aigc --to off (or keep a 官方 / 自运营 抖音号 in the plan)');
        }
        return reasons;
    },
    // the picker once more, immediately before the send
    preSend: async (t, account, target, c) => (c.extra.picker ? reconsultOverallPicker(t, account, c.extra.picker) : null),
    apply: applyPairs,
    intended: (target, c) => {
        const d = c.extra.delta;
        const touched = touchedPairs(d, c.facts);
        const heldProducts = new Set(c.facts.goods.map((g) => g.id));
        const afterProducts = new Set(d.desired.map((p) => p.productId));
        const newProducts = [...afterProducts].filter((id) => !heldProducts.has(id));
        const goneProducts = [...heldProducts].filter((id) => !afterProducts.has(id));
        const heldAwemes = new Set(c.facts.pairs.map((p) => p.awemeUid));
        const afterAwemes = new Set(d.desired.map((p) => p.awemeUid));
        const movedAwemes = [...new Set([...afterAwemes].filter((u) => !heldAwemes.has(u)).concat([...heldAwemes].filter((u) => !afterAwemes.has(u))))];
        const aigc = c.changedModel?.aigc.changedByProducts === true;
        return {
            body: [...touched.map((p) => pairPath(p.productId, p.awemeUid)), ...[...newProducts, ...goneProducts].map((id) => `orderInfo.productTagsMap.${id}`), 'boundUserID', 'orderInfo.creativeSetting.hideInAweme',
                ...(aigc ? ['orderInfo.adUpdateInfo.enableAigcCreative'] : [])],
            required: touched.map((p) => pairPath(p.productId, p.awemeUid)),
            bodyExact: ['orderInfo.productTagsMap'],
            detail: [...touched.map((p) => detailPairPath(p.productId, p.awemeUid)), ...[...newProducts, ...goneProducts].flatMap((id) => [`goodsInfos[id=${id}]`, `adDetailInfo.productIdAndYuntuBrandId.${id}`]),
                ...movedAwemes.flatMap((u) => [`boundUser[id=${u}]`, `userInfoMap.${u}`]), ...(aigc ? ['adDetailInfo.autoManageCmd.enableAigcCreative'] : [])],
            detailExact: ['adDetailInfo.productIdAndYuntuBrandId'],
        };
    },
    // the read-back must show exactly the pairs and the products asked for, not only one of them
    alsoRequested: (target, c) => {
        const d = c.extra.delta;
        const goods = listText(new Set(d.desired.map((p) => p.productId)));
        return [
            { field: 'pairs', desired: d.text, matches: (row) => row.pairs === d.text, observed: (row) => row.pairs },
            { field: 'goodsInfos', desired: goods, matches: (row) => row.goods === goods, observed: (row) => row.goods },
        ];
    },
    effects: (target, c) => {
        const out = ['the page\'s product picker marks pairs that cannot be picked (a pair a 全域 or 乘方 plan holds, the shop\'s 全店托管 plan, a missing authorization …) and says why; this tool reads that mark for every pair being ADDED '
            + 'before it decides and again just before the send, and refuses the edit when one is marked (reads.picker has what it read); the pairs the plan holds already are not looked at, and the platform\'s answer to the update is still what says whether the form was saved'];
        if (c.extra.delta.added.length > 0) {
            out.push('adding a pair goes through the same mutual exclusion as publishing a 乘方 plan (the page\'s 确认发布 dialog for the multi form says 「受互斥影响的放量投放-全域投放计划、控成本投放-全域投放计划将被删除（如有）」, and the edit page asks nothing at 保存): '
                + 'this tool refuses a pair that any plan holds, which is why; what the platform treats as mutually exclusive beyond that, and the 小店随心推 orders it ends, it cannot read');
        }
        return out;
    },
    notes: (target, c) => {
        const d = c.extra.delta;
        const out = [
            ...(d.already.length ? [`already in the plan, nothing to add for ${d.already.join(', ')}`] : []),
            ...(d.absent.length ? [`not in the plan, nothing to remove for ${d.absent.join(', ')}`] : []),
        ];
        const aigc = c.changedModel?.aigc;
        if (aigc && aigc.shown && aigc.pageWould === true && aigc.value === false) {
            out.push('the page re-derives AIGC when the products or 抖音号 change (index~96 @58023): with a 官方 or 自运营 抖音号 chosen it sets AIGC ON, whatever the operator had chosen before — it would have switched AIGC ON here; '
                + 'this request keeps the plan\'s AIGC as it is (off); plan-edit-form-aigc changes it');
        }
        return out;
    },
};

const spec = withOverall(baseSpec, overall);

export async function run(opts, ctx) {
    return runFormEdit(opts, ctx, spec);
}


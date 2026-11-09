// `fxg channel-goods-update`: change ONE 渠道品 (channel product) the way the 渠道商品管理 list's own quick edits do — 「编辑库存」 (增 / 减 the channel stock of its SKUs; 「清空库存」 gives all of it
// back to the main product), 「编辑价格」 (the channel price of its SKUs) and 「编辑标题」 (its custom title prefix). A preview unless --execute. One channel product and ONE kind of change per run, as each
// is one modal of the page (2026-11-09, the user: so that a channel product made with too much or too little stock — 100 a colour, say — can be changed later).
//
// AVAILABILITY, said plainly: registered and previewable; the execution path is verified OFFLINE against a fake platform that answers in the shapes the page's code reads; the reads were compared with ONE real
// channel product's detail (2026-11-09, GET only: every part read here was in it); the write is grade B (built from the page's modals, never seen on the wire) and has never run against the platform.
//
// The requests. READS: the channel product's row (GET list_channel_product, the page's own operation list: the row's `edit` must be enabled — the list draws the three edit icons only then), the main product's
// config (GET get_channel_config: its category for the price check, the title rule for a prefix) and the detail as the modals load it (GET preview_channel_product without preview_online: the latest version;
// every SKU's channel price and stock and what the main product can still give it, sku_main.remain_assignable_stock). Before a stock or price change the page makes its price check (POST
// verify_channel_sku_price, a read-like POST: `block` stops the run, `warn` too unless --accept-price-warning); 「清空库存」 and the title make none. THE WRITE: POST partial_update_channel_product, once,
// never retried; right before it the row, the config and the detail are read again and anything that would change what is sent (a sale that moved a stock, an edit made elsewhere) is STATE_CONFLICT.
//
// The bodies, as the page builds them (key order included): a stock change { product_id, channel_id, channel_type, share_main_stock, sku_channel: [{ sku_id, incremental_stock_num }] for EVERY SKU the
// channel product holds (0 for the ones not changed; a reduction is the negative number, the page's 减), incremental_stock_mode: true }; 「清空库存」 { product_id, channel_id, channel_type,
// share_main_stock: false, incremental_stock_mode: false, sku_channel: [{ sku_id, stock_num: 0 }] }; a price change { product_id, channel_id, channel_type, price_follow_main: false, sku_channel:
// [{ sku_id, price (fen) }] } (the SKUs not changed keep the price they have); the title { product_id, channel_id, channel_type, name, name_prefix, platform_prefix } (the name as it is, the prefix as
// asked). product_id is the config's main product id, channel_id and channel_type the detail's, as the modals' loader takes them; the title modal takes them from the list row.
//
// The page's rules applied before anything is sent: a channel stock never below 0 (「渠道可售库存需要大于等于0」), an increase never above what the main product can still assign, no stock change on a
// channel product that shares the main product's stock (its stock is the main product's: the page offers no 「清空库存」 there either), a prefix within the config's limit (12 when it names none). The
// page's own warnings are shown, not enforced: 「当前渠道品达人可能正在带货使用，本次修改库存可能影响销售，请谨慎操作！」 (a channel product on sale whose stock changes — for 专属达人带货 that is every
// stock change while it sells) and the zero-stock one. A stock change needs no review (the modal: 「修改库存不需要审核，但主品sku失效，渠道品修改后会进入审核」); a title change does (「编辑后将进行审核」);
// what a price change does is not known.
//
// The read-back reads the detail again (repeating after short waits): VERIFIED_SUCCESS only when every SKU shows the stock (or price, or the title prefix) asked for. A sale between the write and the read
// lowers a stock: such a read is ACCEPTED_UNVERIFIED and says so. The way back is another run of this command with the values the result lists as before (`wayBack`).
//
// The page's own code (CITE lines): the API wrapper, the list's gate on the row's `edit`, the modal's body builder for stock (1) and price (2), its 「清空库存」 call, the checks it runs before a save (the price
// check, the stock warning, the zero-stock warning; the lower-than-main one and the same-information one switched off), the title modal's call, the stock warning itself and the stock field's validator.
// CITE 82696.ce79c27d.js @1961 _=function(n){return(0,i.bE)("/product/tproduct/partial_update_channel_product",n)},h=f
// CITE 82696.ce79c27d.js @24310 ,f=(null==(c=e.operations)||null==(o=c.find)||null==(r=o.call(c,function(n){return"edit"===n.key}))?void 0:r.status)==="enable",v=
// CITE 64610.0a27dca9.js @1916 b=function(n,e){var i,t,c={product_id:n.main_product_info.product_id,channel_id:n.channel_id,channel_type:n.channel_type};return 1===e&&(c.share_main_stock=n.share_main_stock,c.sku_channel=null==(i=n.select_sku_list)?void 0:i.map(function(n){return{sku_id:n.sku_id,incremental_stock_num:n.sku_channel.incremental_stock_num?Number(1===n.sku_channel.operate_type?n.sku_channel.incremental_stock_num:-Math.abs(n.sku_channel.incremental_stock_num||0)):0}}),c.incremental_stock_mode=!0),2===e&&(c.price_follow_main=n.price_fo
// CITE 64610.0a27dca9.js @4063 return(0,g.Tu)({product_id:n.main_product_info.product_id,channel_id:n.channel_id,channel_type:n.channel_type,share_main_stock:!1,incremental_stock_mode:!1,sku_channel:n.select_sku_list.map(function(n){return{sku_id:n.sku_id,stock
// CITE 64610.0a27dca9.js @4632 (0,x.M)({data:n,disableVerifyConfig:(e={},(0,t._)(e,"channelStockForZero",2===S),(0,t._)(e,"priceLowerThanMain",!0),(0,t._)(e,"channelSameInformation",!0),e)}).then(function(){return(0,g.Tu)(b(n,S)).then(function(){r.Ay.success("\
// CITE 64610.0a27dca9.js @7763 (0,v.Tu)({product_id:n.main_product_id,channel_id:n.channel_id,channel_type:n.channel_type,name:e.name,name_prefix:e.name_prefix,platform_prefix:e.platform_prefix}).then(function(){a.Ay
// CITE 6774.44e31115.js @6844 U=function(n){var e=n.data;return new Promise(function(n){var i=e.channel_id,t=e.channel_config,o=e.limit_time,l=e.select_sku_list,c=e.is_long_time,a=e.status,u=e.share_main_stock,s=v()().unix(),d=v()(null==o?void 0:o[0]).unix(),f=v()(null==o?void 0:o[1]).unix(),h=l.map(function(n){return n.sku_channel.incremental_stock_num}).filter(function(n){return n}).length;(i&&3===t||i&&1===t&&!u)&&(c||s>=d&&s<=f)&&2===a&&h>0?n({icon:"warning",tit
// CITE 92020.51ccd339.js @48642 validator:function(e,n,r){var i=1===l.n("operate_type").state.value?Math.abs(Number(n)):-Math.abs(Number(n));return i+a<0?void r("\u6E20\u9053\u53EF\u552E\u5E93\u5B58\u9700\u8981\u5927\u4E8E\u7B49\u4E8E0"):i+a>t.node("sku_main").node("remain_assignable_stock").state.value+a?void r(o):void r()}},{validator:function(e,n,t){if(s)re

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { sleep } from '../../cdp.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { GOODS_COMMON, GOODS_QUERY, NOT_SENT_HELP, PAGE_ONLY_PARTS } from './product-shelf-common.mjs';
import {
    NAME_PREFIX_MAX_DEFAULT, PATH, ZERO_STOCK_WARNING, channelIdNumber, configRequest, editDetailRequest, fenText, operationProblem, parseBeijingTime, parseConfig, parseEditDetail, parseVerify,
    partialUpdateRequest, readChannelRow, readPatiently, statusName, stockNumber, titleLength, verdictKind, verifyPriceRequest, watchRefusal, yuanToFen,
} from './channel-goods-common.mjs';

/** What the row must carry for this command to decide (a missing one is SCHEMA_MISMATCH). */
const ROW_PARTS = { need: ['main_product_id', 'channel_id', 'channel_type', 'status', 'operations'] };
/** The kinds of change, one per run: the three stock ways and 「清空库存」 are the stock modal, then the price modal and the title modal. */
export const MODES = Object.freeze(['stock-to', 'stock-add', 'stock-reduce', 'clear-stock', 'price', 'title-prefix']);
/** The first sentence of the page's stock warning (the second asks the shop to have agreed the new stock with the 达人). */
export const STOCK_IN_USE_WARNING = '当前渠道品达人可能正在带货使用，本次修改库存可能影响销售，请谨慎操作！';
const MAX_SKUS = 500;

export const options = {
    'product-id': { type: 'string' }, 'channel-id': { type: 'string' }, 'sku-id': { type: 'string' },
    'stock-to': { type: 'string' }, 'stock-add': { type: 'string' }, 'stock-reduce': { type: 'string' }, 'clear-stock': { type: 'boolean' },
    price: { type: 'string' }, 'title-prefix': { type: 'string' }, 'accept-price-warning': { type: 'boolean' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg channel-goods-update — change the stock, price or title prefix of ONE 渠道品 the way the 渠道商品管理 list's quick edits do (WRITE: a preview unless --execute)

  --product-id <id>      the MAIN product the channel product belongs to (digits)
  --channel-id <id>      the channel product (digits, at most 9007199254740991: the page sends it as a JSON number)
  one change per run (the page has one modal for each):
  --stock-to <n>         编辑库存: make the channel stock of each chosen SKU n (the page's 增 / 减 by the difference): 100 → 50 is 减 50
  --stock-add <n>        编辑库存: 增 n on each chosen SKU (at most what the main product can still assign to it, sku_main.remain_assignable_stock)
  --stock-reduce <n>     编辑库存: 减 n on each chosen SKU (never below 0); what is taken off goes back to the main product
  --clear-stock          清空库存: every SKU of the channel product to 0, all of it back to the main product (the page's own button; no --sku-id)
  --price <yuan>         编辑价格: the channel price of each chosen SKU, 0.01 to 9999999.99 (sent in fen); the others keep the price they have; the price no longer follows the main product
  --title-prefix <t>     编辑标题: the custom title prefix, e.g. 【某某专属】 ("" removes it), within the config's title_rule.name_prefix_max_length (${NAME_PREFIX_MAX_DEFAULT} when it names none; a Han
                         character counts 2); the title itself stays. The page says an edited title goes to review
  --sku-id <a,b,…>       the SKUs to change (digits; each must be one the channel product holds); default: every SKU it holds. Not with --clear-stock or --title-prefix
  --accept-price-warning let a stock or price change go on when the price check says \`warn\` (\`block\` is never let through)
${WRITE_HELP}  --no-open              do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}                       (a write takes the page transport only: --transport http is a usage error)
  --out <file>           write the JSON result to a file (refused if it exists)

What a run does: reads the channel product's row (its own operation list must enable \`edit\`: the list shows the edit icons only then), the main product's config (category, title rule) and the
detail as the modals load it (the latest version: every SKU's channel stock and price and what the main product can still give it). A stock or price change is checked the way the page checks it before a save:
the stock never below 0, an increase within what can be assigned, no stock change where the channel product shares the main product's stock, and the price check (POST verify_channel_sku_price, a
read-like POST: \`block\` stops it, \`warn\` too unless --accept-price-warning); 清空库存 and the title make no price check, as the page's do not. The page's warnings are shown, not enforced: the stock of a
channel product that is on sale for a 达人 may be in use (the page asks the shop to have agreed the new stock with the 达人), and a channel product left with no stock. A change that is already so is
NO_CHANGE_NEEDED. With --execute the row, config and detail are read again right before the send (anything that would change what is sent — a sale that moved a stock — is STATE_CONFLICT, nothing sent),
then POST /product/tproduct/partial_update_channel_product is sent ONCE (never retried) and the detail is read back: VERIFIED_SUCCESS only when every chosen SKU shows the stock (or price, or the title
prefix) asked for; a sale between the write and the read makes a stock read lower (ACCEPTED_UNVERIFIED, said so). A stock change needs no review on the platform; a title change goes to review.
The way back is another run with the values before (the result's \`wayBack\` lists the lines). ${NOT_SENT_HELP}Evidence, stated plainly: the bodies are built from the page's quick-edit modals (grade B) and were
never seen on the wire; the reads were compared with one real channel product's detail (GET only); this command has never written to the platform.
`;

// -------------------------------------------------------------------------------------------------------------------------
// What was asked

/** Every usage error of a run is raised here, before the transport exists. */
export function readUpdateRequest(opts) {
    if (opts['product-id'] === undefined) throw usageError('--product-id is required: the main product the channel product belongs to');
    if (opts['channel-id'] === undefined) throw usageError('--channel-id is required: the channel product');
    const [productId] = parseIdList(opts['product-id'], { name: 'product-id', max: 1 });
    const [channelId] = parseIdList(opts['channel-id'], { name: 'channel-id', max: 1 });
    if (channelIdNumber(channelId) === null) throw usageError(`--channel-id ${channelId} is not a number JSON carries exactly (above 9007199254740991): the page sends the channel id as a number`);
    const given = MODES.filter((m) => (m === 'clear-stock' ? opts[m] === true : opts[m] !== undefined));
    if (given.length === 0) throw usageError(`say what to change: one of ${MODES.map((m) => `--${m}`).join(', ')}`);
    if (given.length > 1) throw usageError(`one change per run, as the page has one modal for each: got ${given.map((m) => `--${m}`).join(' and ')}`);
    const mode = given[0];
    let skuIds = null;
    if (opts['sku-id'] !== undefined) {
        if (mode === 'clear-stock') throw usageError('--sku-id does not go with --clear-stock: 清空库存 empties every SKU of the channel product, as the page\'s button does (use --stock-to 0 --sku-id … for some)');
        if (mode === 'title-prefix') throw usageError('--sku-id does not go with --title-prefix: the title is the channel product\'s, not a SKU\'s');
        skuIds = parseIdList(opts['sku-id'], { name: 'sku-id', max: MAX_SKUS });
    }
    let amount = null;
    let priceFen = null;
    let prefix = null;
    if (mode === 'stock-to' || mode === 'stock-add' || mode === 'stock-reduce') {
        if (typeof opts[mode] === 'string' && /^\s*-/.test(opts[mode])) throw usageError(`--${mode} takes a whole number of items, 0 or more (to take items away use --stock-reduce or --stock-to)`);
        amount = stockNumber(opts[mode], `--${mode}`);
        if (mode !== 'stock-to' && amount === 0) throw usageError(`--${mode} 0 changes nothing`);
    }
    if (mode === 'price') priceFen = yuanToFen(opts.price, '--price');
    if (mode === 'title-prefix') {
        prefix = opts['title-prefix'];
        if (prefix !== prefix.trim() || /\p{Cc}/u.test(prefix)) throw usageError('--title-prefix has a space at an end or a control character: give the prefix exactly as buyers should see it ("" removes it)');
    }
    return { productId, channelId, mode, skuIds, amount, priceFen, prefix, acceptWarning: opts['accept-price-warning'] === true };
}

// -------------------------------------------------------------------------------------------------------------------------
// What the modal would send, and what stops it

const isStock = (mode) => mode === 'stock-to' || mode === 'stock-add' || mode === 'stock-reduce' || mode === 'clear-stock';

/** The SKUs the channel product holds (the modal's select_sku_list) and the ones the change is for: those --sku-id names (each must be held), else all. */
function chosenSkus(detail, req, problems) {
    const held = detail.skus.filter((s) => s.selected);
    if (held.length === 0) {
        problems.push('the detail lists no SKU the channel product holds (none with a falsy status): there is nothing to change');
        return { held, chosen: new Set() };
    }
    if (req.skuIds === null) return { held, chosen: new Set(held.map((s) => s.id)) };
    const ids = new Set(held.map((s) => s.id));
    for (const id of req.skuIds) if (!ids.has(id)) problems.push(`SKU ${id} is not one this channel product holds`);
    return { held, chosen: new Set(req.skuIds.filter((id) => ids.has(id))) };
}

/**
 * A stock change (--stock-to / -add / -reduce, --clear-stock) on every SKU the channel product holds: { sku, chosen, before, change, after } — change 0 for a SKU not chosen — and what stops it: the page's
 * rules (never below 0, an increase within what the main product can still assign) and a channel product whose stock is the main product's.
 */
export function stockPlan(detail, req) {
    const problems = [];
    if (detail.shareMainStock) problems.push('this channel product shares the main product\'s stock (share_main_stock): it has no stock of its own to change, and the page offers no stock edit there');
    const { held, chosen } = chosenSkus(detail, req, problems);
    const lines = held.map((sku) => {
        const picked = chosen.has(sku.id);
        if (!picked) return { sku, chosen: false, before: sku.stockNum, change: 0, after: sku.stockNum };
        if (sku.stockNum === null) {
            problems.push(`SKU ${sku.id}: the detail does not say its channel stock (sku_channel.stock_num), so the change cannot be worked out`);
            return { sku, chosen: true, before: null, change: null, after: null };
        }
        const change = req.mode === 'stock-to' ? req.amount - sku.stockNum : req.mode === 'stock-add' ? req.amount : req.mode === 'stock-reduce' ? -req.amount : -sku.stockNum;
        const after = sku.stockNum + change;
        if (after < 0) problems.push(`SKU ${sku.id}: 减 ${-change} would leave ${after}, its channel stock is ${sku.stockNum} (the page's rule: 「渠道可售库存需要大于等于0」)`);
        if (change > 0) {
            if (sku.remainAssignable === null) problems.push(`SKU ${sku.id}: the platform did not say how much the main product can still assign to it (sku_main.remain_assignable_stock), so 增 ${change} cannot be checked`);
            else if (change > sku.remainAssignable) problems.push(`SKU ${sku.id}: 增 ${change} is above what the main product can still assign to it (${sku.remainAssignable})`);
        }
        return { sku, chosen: true, before: sku.stockNum, change, after };
    });
    return { lines, problems };
}

/** A price change on every SKU the channel product holds: the chosen ones get the new price, the others keep theirs (a channel product whose price follows the main product has none to keep). */
export function pricePlan(detail, req) {
    const problems = [];
    const { held, chosen } = chosenSkus(detail, req, problems);
    if (detail.priceFollowMain && chosen.size < held.length) problems.push('the price of this channel product follows the main product: a price set for some SKUs leaves the others without one — give it for every SKU (leave --sku-id out)');
    const lines = held.map((sku) => {
        const picked = chosen.has(sku.id);
        const before = detail.priceFollowMain ? null : sku.priceFen;
        const after = picked ? req.priceFen : before;
        if (!picked && !before) problems.push(`SKU ${sku.id} is not changed, but the detail gives it no channel price to keep (sku_channel.price)`);
        return { sku, chosen: picked, before, change: after === before ? 0 : 1, after };
    });
    return { lines, problems };
}

/** The custom title prefix against the config's rule (its own limit; required where the config says so). */
export function prefixProblems(config, prefix) {
    if (config.namePrefixRequired && prefix === '') return ['the platform requires a custom title prefix for this product (title_rule.name_prefix_required): it cannot be removed'];
    const counted = titleLength(prefix);
    if (counted > config.namePrefixMax) return [`the title prefix is ${counted} characters long (Han characters count 2): above the page's limit of ${config.namePrefixMax} for a prefix`];
    return [];
}

/** The page's warnings for a stock change (shown, not enforced): the stock of a channel product on sale for a 达人 may be in use; a channel product left with no stock. */
export function stockWarnings(detail, lines, nowSec) {
    const warnings = [];
    const changes = lines.filter((l) => l.change).length;
    const forTalent = detail.channelConfig === 3 || (detail.channelConfig === 1 && !detail.shareMainStock);
    let inPeriod = true;
    if (detail.startTime !== null || detail.endTime !== null) {
        try {
            const start = parseBeijingTime(detail.startTime ?? '', 'start_time').sec;
            const end = parseBeijingTime(detail.endTime ?? '', 'end_time').sec;
            inPeriod = nowSec >= start && nowSec <= end;
        } catch {
            inPeriod = true; // a period this cannot read: warn rather than not
        }
    }
    if (forTalent && inPeriod && detail.status === 2 && changes > 0) {
        warnings.push(`${STOCK_IN_USE_WARNING} (the page's own warning for a channel product on sale for a 达人: it asks the shop to have agreed the new stock with the 达人)`);
    }
    if (!detail.shareMainStock && lines.reduce((sum, l) => sum + (l.after ?? 0), 0) === 0) warnings.push(ZERO_STOCK_WARNING);
    return warnings;
}

/** The bodies, as the modals build them (key order included); `GOODS_COMMON` are the request class's common fields. */
export const stockBody = ({ config, detail, lines }) => ({
    product_id: config.productId, channel_id: detail.channelIdRaw, channel_type: detail.channelTypeRaw, share_main_stock: detail.shareMainStock,
    sku_channel: lines.map(({ sku, change }) => ({ sku_id: sku.idRaw, incremental_stock_num: change || 0 })),
    incremental_stock_mode: true,
    ...GOODS_COMMON,
});
export const clearStockBody = ({ config, detail, lines }) => ({
    product_id: config.productId, channel_id: detail.channelIdRaw, channel_type: detail.channelTypeRaw, share_main_stock: false, incremental_stock_mode: false,
    sku_channel: lines.map(({ sku }) => ({ sku_id: sku.idRaw, stock_num: 0 })),
    ...GOODS_COMMON,
});
export const priceBody = ({ config, detail, lines }) => ({
    product_id: config.productId, channel_id: detail.channelIdRaw, channel_type: detail.channelTypeRaw, price_follow_main: false,
    sku_channel: lines.map(({ sku, after }) => ({ sku_id: sku.idRaw, ...(after ? { price: after } : {}) })),
    ...GOODS_COMMON,
});
export const titleBody = ({ row, detail, prefix }) => ({
    product_id: row.mainProductIdRaw, channel_id: row.channelIdRaw, channel_type: row.channelType, name: detail.name, name_prefix: prefix, platform_prefix: detail.platformPrefix,
    ...GOODS_COMMON,
});
/**
 * The price check's body for an edit (`tM` with the form's channel id): every SKU held, the price it was loaded with (origin_sku_channel) and the price it would have (sku_channel), in fen — a key is left
 * out for 0 or absent. A stock change keeps every price: origin and target are the same (the first real preview, 2026-11-09, sent the stock numbers here and the platform warned that the price fell).
 */
export const updateVerifyBody = ({ config, detail, lines, mode, priceFollowMain }) => ({
    product_id: config.productId, channel_type: detail.channelTypeRaw, channel_id: detail.channelIdRaw, category_id: config.categoryId || 0,
    sku_channel_price_verify_items: lines.map(({ sku, after }) => {
        const target = mode === 'price' ? after : sku.priceFen;
        return { sku_id: sku.idRaw, ...(sku.priceFen ? { origin_price: sku.priceFen } : {}), ...(target ? { target_price: target } : {}), spec_value_names: sku.name.split('/') };
    }),
    price_follow_main: priceFollowMain,
    ...GOODS_COMMON,
});

/** What the change is about, as one line the plan, the conflict check and the read-back compare: the chosen SKUs' stock or price, or the prefix. */
export function summaryOf(mode, detail, chosenIds) {
    if (mode === 'title-prefix') return `name_prefix ${detail.namePrefix === '' ? '(none)' : detail.namePrefix}`;
    const skus = detail.skus.filter((s) => s.selected && chosenIds.has(s.id));
    if (mode === 'price') return `${skus.map((s) => `${s.id} price ${detail.priceFollowMain ? 'follows main' : s.priceFen === null ? '(none)' : fenText(s.priceFen)}`).join('; ')}`;
    return skus.map((s) => `${s.id} stock ${s.stockNum ?? '(none)'}`).join('; ');
}
const desiredSummary = (mode, lines, prefix) => (mode === 'title-prefix'
    ? `name_prefix ${prefix === '' ? '(none)' : prefix}`
    : lines.filter((l) => l.chosen).map((l) => (mode === 'price' ? `${l.sku.id} price ${l.after === null ? '(none)' : fenText(l.after)}` : `${l.sku.id} stock ${l.after ?? '(none)'}`)).join('; '));

/** One read of the row, the config and the detail, and what the change makes of them: the body and everything that blocks it. The price check only where `checkPrice` (the conflict re-read makes none). */
async function readState(t, site, req, { checkPrice = false, nowSec }) {
    const problems = [];
    const warnings = [];
    const state = { row: null, config: null, detail: null, lines: [], chosenIds: new Set(), body: null, current: null, desired: null, noChange: false, priceCheck: null, problems, warnings };
    const ids = { productId: req.productId, channelId: req.channelId };
    const row = await readChannelRow(t, site, ids, ROW_PARTS);
    if (row === null) return state;
    state.row = row;
    const refusal = operationProblem(row, 'edit');
    if (refusal !== null) problems.push(refusal);
    const configWhat = `渠道品配置 ${req.productId}`;
    const config = parseConfig(await readJson(t, site, configRequest(site, req.productId), { what: configWhat }), req.productId, configWhat, { chosen: () => false });
    state.config = config;
    const detailWhat = `渠道品详情 ${req.channelId}`;
    const detail = parseEditDetail(await readJson(t, site, editDetailRequest(site, { ...ids, channelType: row.channelType }), { what: detailWhat }), detailWhat);
    state.detail = detail;
    if (detail.channelId !== req.channelId) problems.push(`the detail names channel product ${detail.channelId}, not ${req.channelId}`);
    if (detail.mainProductId !== null && detail.mainProductId !== req.productId) problems.push(`the detail names main product ${detail.mainProductId}, not ${req.productId}`);
    if (req.mode === 'title-prefix') {
        problems.push(...prefixProblems(config, req.prefix));
        state.current = summaryOf(req.mode, detail, new Set());
        state.desired = desiredSummary(req.mode, [], req.prefix);
        state.noChange = detail.namePrefix === req.prefix;
        state.body = titleBody({ row, detail, prefix: req.prefix });
        return state;
    }
    const plan = isStock(req.mode) ? stockPlan(detail, req) : pricePlan(detail, req);
    problems.push(...plan.problems);
    state.lines = plan.lines;
    state.chosenIds = new Set(plan.lines.filter((l) => l.chosen).map((l) => l.sku.id));
    state.current = summaryOf(req.mode, detail, state.chosenIds);
    state.desired = desiredSummary(req.mode, plan.lines, null);
    state.noChange = req.mode === 'price' ? (!detail.priceFollowMain && plan.lines.every((l) => !l.change)) : plan.lines.every((l) => !l.change);
    if (req.mode === 'clear-stock') state.body = clearStockBody({ config, detail, lines: plan.lines });
    else if (isStock(req.mode)) state.body = stockBody({ config, detail, lines: plan.lines });
    else state.body = priceBody({ config, detail, lines: plan.lines });
    if (isStock(req.mode) && req.mode !== 'clear-stock') warnings.push(...stockWarnings(detail, plan.lines, nowSec));
    // the page's price check before a save of the stock or the price modal (清空库存 posts without it)
    if (!checkPrice || req.mode === 'clear-stock' || problems.length > 0 || state.noChange) return state;
    const checkWhat = `渠道品价格校验 ${req.channelId}`;
    const priceFollowMain = req.mode === 'price' ? false : detail.priceFollowMain;
    try {
        state.priceCheck = parseVerify(await readJson(t, site, verifyPriceRequest(site, updateVerifyBody({ config, detail, lines: plan.lines, mode: req.mode, priceFollowMain })), { what: checkWhat }), checkWhat);
    } catch (err) {
        if (err?.code !== 'PLATFORM_ERROR') throw err;
        problems.push(`the platform refused the price check (${String(err.platformMessage || `code ${err.platformCode ?? '?'}`).slice(0, 300)}): the page treats that as a failed save`);
        return state;
    }
    const kind = verdictKind(state.priceCheck.verdict);
    const why = state.priceCheck.texts.length > 0 ? `: ${state.priceCheck.texts.slice(0, 5).join(' / ').slice(0, 600)}` : '';
    if (kind === 'block') problems.push(`the platform's price check BLOCKS this (verify_result "block")${why}`);
    else if (kind === 'warn' && !req.acceptWarning) problems.push(`the platform's price check WARNS about this (verify_result "warn")${why}; pass --accept-price-warning to go on`);
    else if (kind === 'warn') warnings.push(`the platform's price check warns (verify_result "warn")${why}; --accept-price-warning lets the run go on`);
    return state;
}

/** The lines of the way back: this command again with the values before, one line per value. */
function wayBackLines(req, state) {
    const base = `dy fxg channel-goods-update --product-id ${req.productId} --channel-id ${req.channelId}`;
    if (req.mode === 'title-prefix') return state.detail === null ? [] : [`${base} --title-prefix ${JSON.stringify(state.detail.namePrefix)} --execute`];
    const groups = new Map();
    for (const l of state.lines.filter((x) => x.chosen && x.change)) {
        const value = req.mode === 'price' ? (l.before === null ? null : fenText(l.before)) : l.before;
        if (value === null) continue;
        groups.set(value, [...(groups.get(value) ?? []), l.sku.id]);
    }
    return [...groups].map(([value, skus]) => `${base} --sku-id ${skus.join(',')} ${req.mode === 'price' ? `--price ${value}` : `--stock-to ${value}`} --execute`);
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const now = ctx.now ?? Date.now;
    const req = readUpdateRequest(opts); // every usage error is raised here, before the transport exists
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const nowSec = () => Math.floor(now() / 1000);
        const state = await readState(t, site, req, { checkPrice: true, nowSec: nowSec() });
        const { row, detail, problems } = state;
        const ids = { productId: req.productId, channelId: req.channelId };
        const planned = state.body === null ? null : JSON.stringify(state.body);
        let plan;
        if (row === null) {
            plan = { id: req.channelId, current: '(not found)', desired: 'changed', located: false, previewDetail: 'no channel product with this id under this main product (a complete answer of the list does not hold it); nothing is sent for it' };
        } else {
            plan = {
                id: req.channelId, current: state.current ?? '(not read)', desired: state.desired ?? '(nothing)', approvedCurrent: state.current, idInRequest: true, noChange: state.noChange && problems.length === 0,
                ...(problems.length > 0 ? { blocked: problems } : {}),
                conflictCheck: async () => {
                    const again = await readState(t, site, req, { nowSec: nowSec() });
                    if (again.row === null) return { value: '(not found)', conflictDetail: 'the channel product is no longer in the list. Nothing was sent.' };
                    if (again.problems.length > 0) return { value: 'blocked now', conflictDetail: `the platform now stops it: ${again.problems.join('; ')}. Nothing was sent.` };
                    if (JSON.stringify(again.body) !== planned) return { value: again.current ?? 'changed', conflictDetail: `what would be sent changed since it was read (now: ${again.current}). Nothing was sent; run the preview again.` };
                    return again.current;
                },
                previewDetail: problems.length > 0
                    ? `blocked (${problems.slice(0, 4).join('; ')}${problems.length > 4 ? `; … ${problems.length - 4} more` : ''}); nothing would be sent`
                    : `${req.mode}: ${state.current} → ${state.desired}`,
            };
        }
        const sending = watchRefusal(() => sendWrite(t, site, partialUpdateRequest(site, state.body)));
        const readBack = { reads: 0, status: null, statusName: null, checkStatus: null };
        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'channel_id', endpointName: PATH.partialUpdate, attempts: () => writeAttempts(t), maxTargets: 1, restorable: false,
            describeRequest: () => ({ method: 'POST', path: PATH.partialUpdate, query: GOODS_QUERY, body: state.body }),
            send: sending.send,
            verify: async () => {
                const what = `渠道品详情 ${req.channelId}`;
                const found = await readPatiently(async () => {
                    const fresh = parseEditDetail(await readJson(t, site, editDetailRequest(site, { ...ids, channelType: row.channelType }), { what }), what);
                    Object.assign(readBack, { status: fresh.status, statusName: fresh.status === null ? null : statusName(fresh.status), checkStatus: fresh.checkStatus });
                    return summaryOf(req.mode, fresh, state.chosenIds);
                }, (value) => sending.flag.refused || value === state.desired, { pause: ctx.sleep ?? sleep });
                readBack.reads = found.reads;
                return new Map([[req.channelId, found.result]]);
            },
        });
        return finishWrite({
            site, command: 'channel-goods-update', execute: opts.execute, run, ctx,
            extra: {
                channelGoods: {
                    channel: row === null ? null : {
                        productId: req.productId, channelId: req.channelId, channelType: row.channelType, kolExclusive: row.kolExclusive, status: row.status, statusName: statusName(row.status),
                        shareMainStock: detail?.shareMainStock ?? null, priceFollowMain: detail?.priceFollowMain ?? null, namePrefix: detail?.namePrefix ?? null,
                    },
                    change: req.mode,
                    skus: state.lines.map((l) => ({
                        skuId: l.sku.id, name: l.sku.name, chosen: l.chosen,
                        ...(req.mode === 'price'
                            ? { before: l.before === null ? 'follows the main product' : fenText(l.before), after: l.after === null ? null : fenText(l.after) }
                            : { before: l.before, change: l.change, after: l.after, remainAssignable: l.sku.remainAssignable }),
                    })),
                    ...(req.mode === 'title-prefix' && detail !== null ? { titlePrefix: { before: detail.namePrefix, after: req.prefix, counted: titleLength(req.prefix), max: state.config?.namePrefixMax ?? null } } : {}),
                    priceCheck: state.priceCheck === null ? null : { verdict: state.priceCheck.verdict, kind: verdictKind(state.priceCheck.verdict), reasons: state.priceCheck.texts, warningAccepted: req.acceptWarning },
                    blockers: problems, warnings: state.warnings,
                    requestBody: state.body,
                    readBack,
                    review: req.mode === 'title-prefix' ? 'the page: an edited title goes to review (「编辑后将进行审核」)' : isStock(req.mode) ? 'the page: a stock change needs no review (「修改库存不需要审核，但主品sku失效，渠道品修改后会进入审核」)' : null,
                    wayBack: wayBackLines(req, state),
                },
                requestContentType: 'application/json (the page\'s own request; channelGoods.requestBody is the body)',
                evidence: `B: the body is built from the page's quick-edit modals and has not been compared with one captured on the wire; the platform has never been sent it (the reads were compared with one real detail). ${PAGE_ONLY_PARTS}`,
            },
        });
    } finally {
        t.close();
    }
}

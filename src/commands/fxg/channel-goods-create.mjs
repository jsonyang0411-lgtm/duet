// `fxg channel-goods-create`: create a 渠道品 (channel product) of ONE main product for 达人 — the 商品管理 › 新建渠道品 flow, steps 1 and 2 (the create page: 价格与库存, 生效时间), as 达人带货 (sales-channel card 2) or
// 专属达人带货 (card 3). A preview unless --execute. The talents are bound by `fxg channel-goods-bind` (step 3), the links come out of this command (step 4). Everything the page lets follow the main product follows it
// here, except the spec images, which follow it unless the config says they do not (its own spec_img_not_follow_main, sent as the page's loader holds it); what can be set is the channel price (per SKU), the
// channel stock (增 an amount, or share the main product's) and the effective period (long-term, or a fixed one).
//
// AVAILABILITY, said plainly: (1) registered and previewable once registered — its reads, the price check and the request it would send are all shown; (2) the execution path is implemented and verified OFFLINE
// against a fake platform that answers only in the shapes the page's code reads; (3) real execution is NOT authorized by anything here; (4) never executed on the real platform — every request is grade B (built from the
// page's code, never seen on the wire). The evidence is in channel-goods-common.mjs (its header holds the CITE lines of every request and body built here).
//
// The requests, in order. READS (a preview makes only these, and one read-like POST): GET isInAllowlist (the shop flag enable_sale_channel_shop must be true), GET list (the drawer's own filter, for ONE product: on sale,
// and an operation `sale_channel` that is not disabled — its reason is the platform's text), GET get_channel_config (the form's data: SKUs with their assignable stock, the title rule, can_create_kol_channel), and
// POST verify_channel_sku_price (the page makes it before EVERY save: a `block` verdict stops the run, a `warn` one too unless --accept-price-warning). The check is made BEFORE the run's one write, never inside it
// (the base records any non-GET made inside send() as a possible write). THE WRITE: POST add_channel_product, once, never retried. Immediately before it the main product and its config are read again: a product that
// left sale, an assignable stock that no longer covers the 增, or any change of what would be sent is STATE_CONFLICT and nothing is sent.
//
// What the body holds is exactly what the page's form builder makes for this case (key order included; see createBody): channel_type 4, is_kol_exclusive as the card says, name, name_prefix (the custom title prefix: --title-prefix, else "") and platform_prefix, the follow-main
// switches (price, stock, code, images, detail, freight, spec remarks / order: all following; the spec images follow unless the config's own flag says they do not; only price and stock are settable here), the SKUs you chose (sku_channel: a price in fen when you set one, the stock as an
// increment on the SKU's current stock, incremental_stock_mode true), the period ("" and "" for 长期有效), pass_through_extra { main_product_id, from_page }. The exact body is `channelGoods.requestBody` of the result
// (the shared `request` field masks every run of six or more digits).
//
// The answer: the page reads data.channel.channelId (the new channel product) and the links data.product_url / data.product_url_for_copy; a target is acknowledged only when a channel id comes back. The read-back
// asks the 渠道商品管理 list for the channel product (by main product and channel id, repeating the READ after short waits while it is not there) and the detail page's own read for the SKU rows: VERIFIED_SUCCESS only
// when the row is there with channel_type 4, the requested exclusive flag, period and follow / share flags AND the detail lists exactly the chosen SKUs, each with its channel price and stock as requested. A new channel product goes to review
// (「审核通过后生效」): its status is reported, not judged.
//
// The way back: a create cannot be undone by writing the other way (restorable false). `fxg channel-goods-status --to offline` takes it off the shelf and `fxg channel-goods-delete` removes it (not undoable);
// whether the platform lets either be done to a channel product that is still in review is not known.
//
// Not verified (every item): the request, its answer and every read on the wire; that the platform accepts a request without __token / _lid / the page's headers; the answer's ids as strings or numbers; what verify_result
// says when nothing is hit; when a new row shows in the list; the time zone of start_time / end_time (taken as Beijing time); whether schedule_return_stock false is what the page sends (inferred from its 生效时间
// component, which sets it false on mount); the platform's limit of channel products per main product (shown, not enforced here).
//
// The page's own code for what this command checks before it builds the body (CITE lines; the requests, the body builder, the loader and the link are cited in channel-goods-common.mjs): the drawer's gate on
// `sale_channel`, the title rule and its Han counter, the SKU stock and price rules, the exclusive channel's forced non-shared stock, the period's rules, the pre-save price check and the 「渠道品库存为0」 warning.
// CITE 95547.926058d9.js @1872 S=function(e){var t,n=e.checked,r=e.hasReachedMaxLimit,i=e.operations,o=e.scene,c=i.find(function(e){return"sale_channel"===e.key}),a=(null==c?void 0:c.status)==="disable",d=a?null==c?void 0:c.reason:"",s=null==c||null==(t=c.hover)?void 0:t.content;if("button"===o)if(!c)return{isShow:!1};else if(a)return{isShow:!0,disabled:!0,tips:d};else return{isShow:!0,disabled:!1,tips:s};return c?a?{isShow:!0,disabled:!0,tips:d}:r&&!n?{isShow:!0,disabled:!0,tips:"\u5DF2\u8FBE\u6570\u91CF\u4E0A\u9650\uFF0C\u6700\u591A\u53EF\u900
// CITE 92020.51ccd339.js @93073 k=null!=(n=null==j?void 0:j.max_length)?n:60,N=(0,h.U0)(x);(0,h.U0)(y||"");var F=null!=(t=null==j?void 0:j.min_length)?t:0,V=(0,o.useMemo)(function(){return(0,d.Jl)({key:"name",product_id:b.product_id,category_leaf_id:b.category_id,product_type:b.product_type})},[b]);return(0,i.jsx)(c.A,{form:l,validateTrigger:["onBlur"],rules:[(0,h.o5)("\u6E20\u9053\u5546\u
// CITE 92020.51ccd339.js @93453 validator:function(e,n,t){var r=N+(0,h.U0)("".concat(n||""));return r>k?void t(N>0?"\u5E73\u53F0\u56FA\u5B9A\u524D\u7F00\u548C\u6807\u9898\u603B\u5171\u4E0D\u80FD\u8D85\u8FC7".concat(k,"\u4E2A\u5B57\u7B26"):"\u6807\u9898\u4E0D\u80FD\u8D85\u8FC7".concat(k,"\u4E2A\u5B57\u7B26")):r<F?void t(N>0?"\u5E73\u53F0\u56FA\u5B9A\u524D\u7F00\u548C\u6807\u9898\u603B\u5171\u4E0D\u80FD\u5C11\u4E8E".concat(F,"\u4E2A\u5B57\u7B26"):"\u
// CITE 32430.b03788d1.js @11796 u=function(){try{return RegExp("\\p{sc=Han}","gu")}catch(n){return/[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/g}}(),s=function(n){return n?n.replace(u,"xx").length:0},a=function(){var n=arguments.length>0&&void 0!==argume
// CITE 92020.51ccd339.js @48642 validator:function(e,n,r){var i=1===l.n("operate_type").state.value?Math.abs(Number(n)):-Math.abs(Number(n));return i+a<0?void r("\u6E20\u9053\u53EF\u552E\u5E93\u5B58\u9700\u8981\u5927\u4E8E\u7B49\u4E8E0"):i+a>t.node("sku_main").node("remain_assignable_stock").state.value+a?void r(o):void r()}},{validator:function(e,n,t){if(s)return void t();var r=l.n("operate_type").state.valu
// CITE 92020.51ccd339.js @30637 rules:(0,r._)(!i?[(0,A.o5)("\u6E20\u9053\u4EF7\u683C")]:[]).concat([(0,A.Q8)({min:.01*!i,max:9999999.99,precision:2})])},"set rules"),e.push(function(){n.n("sku
// CITE 92020.51ccd339.js @74860 k&&r.n("share_main_stock").setValue(function(){return!1},"\u4E13\u5C5E\u6E20\u9053\u54C1\u4E0D\u652F\u6301\u5171\u4EAB\u5E93\u5B58")},[k]);var F=(t={},(0,j._)(t
// CITE 92020.51ccd339.js @99439 return(0,h.useEffect)(function(){i&&(n.nodeArray("limit_time").setValue([],"\u6E05\u7A7A\u503C"),n.n("schedule_return_stock").setValue(!1,"\u6E05\u7A7A\u503C")),a&&n.n("schedule_return_stock").setValue(!1,"\u6E05\u7A7A\u503C")},[i,a]),(0,o.jsx)(x.A,{label:"\u7
// CITE 92020.51ccd339.js @102706 disabledDate:function(e){return e&&e<f()().endOf("day").add(-1,"days")},disabledTime:function(e,n){return"start"===n||f()(e).date()===f()().endOf("day").date()?(0,m.sf)(e,f()(new Date),null):{disabledHours:function(){return[]},disabledMinutes:function(){return[]},disabledSeconds:function(){return[]}}},format:"YYYY-MM-DD HH:mm:ss",showTime:!0,renderExtraFooter:function(){return"\u5F00\u59CB\u65F6\u95F4\u4E0D\u53EF\u7B
// CITE 92020.51ccd339.js @102228 if(f()(null==n?void 0:n[0]).unix()>=f()(null==n?void 0:n[1]).unix())return void t("\u5F00\u59CB\u65F6\u95F4\u4E0D\u80FD\u5927\u4E8E\u7B49\u4E8E\u7ED3\u675F\u65F
// CITE 6774.44e31115.js @8428 G=function(n){var e=n.data,i=n.disableVerifyConfig;return(0,l._)(function(){var n;return(0,c._)(this,function(t){return n=[{verify:function(){return E({data:e,disableVerifyConfig:i})},disable:(null==i?void 0:i.price)&&(null==i?void 0:i.priceLowerThanMain)},{disable:null==i?void 0:i.expertChannelStock,verify:function(){return U({data:e})}},{disable:null==i?void 0:i.channelStockForZero,verify:function(){return Z({data:e})}},{disable:null==i?void 0:i.channelSameInformation,verify:function(){return L({data:e})}}],[2,ne
// CITE 6774.44e31115.js @7858 Z=function(n){var e=n.data;return new Promise(function(n){var i=e.share_main_stock,t=e.select_sku_list,o=(null==t?void 0:t.reduce(function(n,e){var i,t;return n+((null==e||null==(i=e.sku_channel)?void 0:i.stock_num)||0)+((null==e||null==(t=e.sku_channel)?void 0:t.incremental_stock_num)||0)},0))===0;!i&&o?n({icon:"warning",title:"\u6E20\u9053\u54C1\u5E93\u5B58\u4E3A0",content:"\u5F53\u524D\u6E20\u9053\u54C1\u7684\u624

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { sleep } from '../../cdp.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, stopOf, writeAttempts } from '../../write-plan.mjs';
import { GOODS_QUERY, NOT_SENT_HELP, PAGE_ONLY_PARTS } from './product-shelf-common.mjs';
import {
    PAGE_WARNINGS, PATH, REVIEW_NOTE, SALE_CHANNELS, SALE_CHANNEL_FLAG, ZERO_STOCK_WARNING,
    allowlistRequest, checkPeriod, configRequest, createBody, createRequest, fenText, idText, linksOf, mainRowRequest, parseAllowlist, parseBeijingTime, parseConfig, parseMainRow,
    parsePreview, parseVerify, previewRequest, readAgreementObject, readChannelRow, readPatiently, statusName, stockNumber, titleLength, verdictKind, verifyBody,
    verifyPriceRequest, yuanToFen, checkStatusName,
} from './channel-goods-common.mjs';

const CREATED = 'created';
const NOTHING_YET = '(no channel product yet)';
const MAX_SKUS = 500;
const CREATE_TIMEOUT_MS = 60000;
const FLAGS_REPLACED_BY_AGREEMENT = ['product-id', 'sale-channel', 'sku-id', 'price', 'stock', 'start', 'end', 'title-prefix'];
const AGREEMENT_KEYS = ['productId', 'saleChannel', 'skus', 'start', 'end', 'titlePrefix', 'note'];
const SKU_KEYS = ['id', 'price', 'stock'];

export const options = {
    'product-id': { type: 'string' }, 'sale-channel': { type: 'string' }, 'sku-id': { type: 'string' }, price: { type: 'string' }, stock: { type: 'string' },
    start: { type: 'string' }, end: { type: 'string' }, 'title-prefix': { type: 'string' }, 'accept-price-warning': { type: 'boolean' },
    ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg channel-goods-create — create a 渠道品 of one main product for 达人: 达人带货 or 专属达人带货 (WRITE: a preview unless --execute)

  --product-id <id>      the MAIN product (digits); ONE per run. The page's batch route (several products, POST chan/batch_add) is another endpoint and is not built here
  --sale-channel <c>     required, no default: kol = 达人带货 (the page's card 2: channel_type 4, is_kol_exclusive false) or kol-exclusive = 专属达人带货 (card 3: channel_type 4, is_kol_exclusive true).
                         Card 1, 商家自卖, binds the shop's own accounts instead of 达人 and is not offered by this command
  --sku-id <a,b,…>       the SKUs to make channel SKUs of (digits); default: every SKU the config lists with status 0 (the page's preselection). At least one; a SKU of another status is refused
  --price <yuan>         the channel price of EVERY chosen SKU: 0.01 to 9999999.99, at most two decimals (sent in fen, by exact decimal arithmetic). Without it the price follows the main product
                         (price_follow_main true). The platform's price check (verify_channel_sku_price) runs either way
  --stock <n>            增 n items on EVERY chosen SKU (a whole number, 0 or more, at most the SKU's assignable stock sku_main.remain_assignable_stock): the channel stock. Without it kol shares the main
                         product's stock (share_main_stock true); kol-exclusive cannot share, so without it every SKU gets 增 0 and the page's warning 「渠道品库存为0」 is shown. A reduction (减) is not
                         offered: a new channel product has no stock to reduce
  --start / --end <t>    a fixed effective period, "YYYY-MM-DD HH:mm:ss", Beijing time, BOTH or neither: the start is not before now and before the end (the page's own rules). Without them: 长期有效
  --title-prefix <t>     the custom title prefix (标题前缀) buyers see before the title, e.g. 【某某专属】: at most the config's title_rule.name_prefix_max_length characters (12 when it names
                         none), counted like the title (a Han character counts 2); it is its own limit, the title's 60 do not count it. Sent exactly as given; without it the prefix is sent empty
                         (a product whose config makes it required is then blocked). Spaces at an end or a control character are refused
  --accept-price-warning let the run go on when the price check's verdict is \`warn\` (the page offers 「不修改，继续发布」); a \`block\` verdict is never let through
  --agreement <file>     the written agreement, JSON: { "productId": "…", "saleChannel": "kol|kol-exclusive", "skus": [ { "id": "…", "price": "12.34", "stock": 5 } ], "start": "…", "end": "…", "titlePrefix": "…", "note": "…" }.
                         Per-SKU price and stock (分别设置): either EVERY listed SKU has a "price" or none does (the page has one 与主品一致 switch for the price), and likewise for "stock". Write a price as text to keep
                         what you typed. Unknown keys, repeated keys and a flag next to it that it replaces (${FLAGS_REPLACED_BY_AGREEMENT.map((f) => `--${f}`).join(', ')}) are refused
${WRITE_HELP}  --no-open              do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}                       (a write takes the page transport only: --transport http is a usage error)
  --out <file>           write the JSON result to a file (refused if it exists: it may be the result of an earlier run)

What a run does: reads the shop's flags (GET isInAllowlist), the main product's row (GET list, the drawer's filter: it must be on sale and its row must carry a \`sale_channel\` operation that is not disabled), the config
(GET get_channel_config: title rule, SKUs, can_create_kol_channel) and makes the price check (POST verify_channel_sku_price: a read-like POST, made before the run's write and never inside it). What stops the
page and is known here is a blocker — the shop flag, the product's state and \`sale_channel\` operation (its reason is the platform's text), can_create_kol_channel false (with cannot_kol_reason), a title that breaks the page's title
rule (Han characters count 2, the platform's fixed prefix counts), a required custom title prefix that was not given (--title-prefix), a prefix above its own limit, a required freight template the main product has none of, a SKU that is not the product's, a 增 above a SKU's
assignable stock, a \`block\` price verdict (\`warn\` too, unless --accept-price-warning) — and a blocked create is never sent, in a preview or a run (the page's other rules are not all known here: the platform may still refuse). Without --execute it prints all of that and the exact request body (channelGoods.requestBody) and writes nothing (its one POST is the read-like price check). With --execute it reads the product and its
config AGAIN right before the send (a product that left sale, a stock that no longer covers the 增, or any change of what would be sent: STATE_CONFLICT, nothing sent), then sends the create ONCE (never retried).
The read-back asks the 渠道商品管理 list for the new channel product (by main product and channel id; repeated after short waits while it is not there) and the detail page's own read for each chosen SKU's channel
price and stock. Outcomes: VERIFIED_SUCCESS = the platform returned a channel id and the list and the detail show what you asked for (the type, the exclusive flag, the period, the follow / share flags, the title prefix when one was given, exactly the SKUs you chose, their price and stock); a new channel product is IN REVIEW (审核中, 「审核通过后生效」) — that is reported,
not judged; ACCEPTED_UNVERIFIED / INDETERMINATE = read it with \`fxg channel-goods-list --product-id <id>\` BEFORE creating again (a lost answer leaves no channel id: look for the channel product first); FAILED = the
platform said no, in its own words, or nothing was sent.
The result: the new channel id, the link (product_url_for_copy || product_url — the talent-exclusive link: it is printed to the terminal and, with --out, written to that file; this tool writes it nowhere else; sending it is yours) and the main-product link the
page derives from it (the same URL without channel_id and channel_type), the page's own warnings (「渠道品链接…仅支持预览查看，下单可能被拦截…」, 「此链接不可作为千川投放链接使用」, 「创建渠道商品后，主商品仍有可能…」),
and \`next\`: the \`dy fxg channel-goods-bind\` line that binds the talents (the create alone leaves the channel product unbound; if the channel product reads 全部达人 the bind refuses a list of UIDs unless it is
given --leave-all-creators, and its preview says so).
A create cannot be undone by writing the other way (no restore): \`fxg channel-goods-status --to offline\` takes it off the shelf, \`fxg channel-goods-delete\` removes it (not undoable). Whether the platform
lets either be done to a channel product that is still in review is not known (the page's own hint for an on-sale one is 「如不再需要渠道品，请下架后删除」).
${NOT_SENT_HELP}Evidence, stated plainly: registered and previewable; the execution path is verified against a fake platform only; every request is built from the page's code (grade B) and was never seen on the wire;
real execution is not authorized and this command has never run against the platform. The answers of all five requests were never captured: every read is checked strictly and a missing or retyped part is SCHEMA_MISMATCH.
`;

// -------------------------------------------------------------------------------------------------------------------------
// What was asked

/** Every usage error of a run is raised here, before the transport exists. `nowSec` is the clock (unix seconds). */
export function readCreateRequest(opts, nowSec) {
    const fromFile = opts.agreement !== undefined;
    let source;
    if (fromFile) {
        const flagged = FLAGS_REPLACED_BY_AGREEMENT.filter((k) => opts[k] !== undefined);
        if (flagged.length) throw usageError(`give --agreement or ${flagged.map((k) => `--${k}`).join(', ')}, not both: the agreement carries what those flags say`);
        source = readAgreementObject(opts.agreement, AGREEMENT_KEYS);
    } else {
        source = {
            productId: opts['product-id'], saleChannel: opts['sale-channel'], start: opts.start, end: opts.end,
            skuFlags: opts['sku-id'], price: opts.price, stock: opts.stock, titlePrefix: opts['title-prefix'],
        };
    }
    const label = (flag, key) => (fromFile ? `agreement "${key}"` : `--${flag}`);
    // the main product: ONE
    const rawProduct = typeof source.productId === 'number' && Number.isSafeInteger(source.productId) ? String(source.productId) : source.productId;
    if (typeof rawProduct !== 'string' || rawProduct === '') throw usageError(`${label('product-id', 'productId')} is required: the main product's id (digits)`);
    if (rawProduct.includes(',')) throw usageError(`${label('product-id', 'productId')} names several products: this command creates for ONE main product per run (the page's batch route is another endpoint, not built here)`);
    const [productId] = parseIdList(rawProduct, { name: fromFile ? 'productId' : 'product-id', max: 1 });
    // the sales channel: required, no default
    const sale = source.saleChannel;
    if (sale === undefined || sale === null || sale === '') throw usageError(`${label('sale-channel', 'saleChannel')} is required, there is no default: kol (达人带货, card 2) or kol-exclusive (专属达人带货, card 3)`);
    if (typeof sale !== 'string' || !Object.hasOwn(SALE_CHANNELS, sale)) {
        throw usageError(`${label('sale-channel', 'saleChannel')} must be "kol" or "kol-exclusive" (got ${JSON.stringify(String(sale)).slice(0, 40)}); card 1, 商家自卖, binds shop accounts and is not offered by this command`);
    }
    // the period: both or neither, the page's rules
    if ((source.start === undefined) !== (source.end === undefined)) throw usageError(`${label('start', 'start')} and ${label('end', 'end')} go together: a fixed period has both, 长期有效 has neither`);
    let period = null;
    if (source.start !== undefined) {
        const start = parseBeijingTime(source.start, label('start', 'start'));
        const end = parseBeijingTime(source.end, label('end', 'end'));
        checkPeriod(start, end, nowSec);
        period = { start: start.text, end: end.text };
    }
    // the custom title prefix (标题前缀): optional, sent exactly as given; its length is the config's rule and is checked against it once the config is read (titleProblems)
    let titlePrefix = null;
    if (source.titlePrefix !== undefined && source.titlePrefix !== null) {
        const prefix = source.titlePrefix;
        if (typeof prefix !== 'string') throw usageError(`${label('title-prefix', 'titlePrefix')} must be text: the prefix exactly as buyers should see it`);
        if (prefix !== prefix.trim() || /\p{Cc}/u.test(prefix)) throw usageError(`${label('title-prefix', 'titlePrefix')} has a space at an end or a control character: give the prefix exactly as buyers should see it`);
        if (prefix !== '') titlePrefix = prefix;
    }
    let skuIds = null;
    let priceFen = null;
    let stock = null;
    let perSku = null;
    let priceMode = 'follow';
    let stockMode = 'share';
    if (fromFile) {
        const skus = source.skus;
        if (!Array.isArray(skus) || skus.length === 0) throw usageError('agreement "skus" must be a list with at least one SKU');
        if (skus.length > MAX_SKUS) throw usageError(`agreement "skus" lists ${skus.length} SKUs; this command takes at most ${MAX_SKUS}`);
        perSku = new Map();
        skus.forEach((entry, i) => {
            if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) throw usageError(`agreement skus[${i}] is not an object`);
            const unknown = Object.keys(entry).filter((k) => !SKU_KEYS.includes(k));
            if (unknown.length) throw usageError(`agreement skus[${i}] has unknown key(s): ${unknown.slice(0, 3).join(', ')} (allowed: ${SKU_KEYS.join(', ')})`);
            const id = typeof entry.id === 'number' && Number.isSafeInteger(entry.id) ? String(entry.id) : entry.id;
            if (typeof id !== 'string' || idText(id) === null) throw usageError(`agreement skus[${i}]: "id" must be a SKU id (digits without leading zeros, as a string)`);
            if (perSku.has(id)) throw usageError(`agreement names SKU ${id} twice`);
            perSku.set(id, {
                priceFen: entry.price === undefined ? null : yuanToFen(entry.price, `agreement SKU ${id}: "price"`),
                stock: entry.stock === undefined ? null : stockNumber(entry.stock, `agreement SKU ${id}: "stock"`),
            });
        });
        skuIds = [...perSku.keys()];
        const withPrice = [...perSku.values()].filter((v) => v.priceFen !== null).length;
        const withStock = [...perSku.values()].filter((v) => v.stock !== null).length;
        if (withPrice !== 0 && withPrice !== perSku.size) throw usageError('agreement: either every SKU has a "price" or none does (the page has one 与主品一致 switch for the price)');
        if (withStock !== 0 && withStock !== perSku.size) throw usageError('agreement: either every SKU has a "stock" or none does (the page has one 库存共享 switch for the stock)');
        if (withPrice > 0) priceMode = 'set';
        if (withStock > 0) stockMode = 'set';
    } else {
        if (source.skuFlags !== undefined) skuIds = parseIdList(source.skuFlags, { name: 'sku-id', max: MAX_SKUS });
        if (source.price !== undefined) { priceFen = yuanToFen(source.price, '--price'); priceMode = 'set'; }
        if (source.stock !== undefined) {
            if (typeof source.stock === 'string' && /^\s*-/.test(source.stock)) throw usageError('--stock takes a whole number of items to ADD: a reduction (减) is not offered, a new channel product has no stock to reduce');
            stock = stockNumber(source.stock, '--stock');
            stockMode = 'set';
        }
    }
    // 专属达人带货 cannot share the main product's stock: without a stock every SKU gets 增 0 (the page forces share_main_stock false and shows 「渠道品库存为0」)
    let stockDefaulted = false;
    if (SALE_CHANNELS[sale].exclusive && stockMode === 'share') { stockMode = 'set'; stock = 0; stockDefaulted = true; }
    return {
        productId, sale, skuIds, priceFen, stock, perSku, priceMode, stockMode, stockDefaulted, period, titlePrefix, acceptWarning: opts['accept-price-warning'] === true,
        note: fromFile && typeof source.note === 'string' ? source.note : null, fromAgreement: fromFile,
    };
}

// -------------------------------------------------------------------------------------------------------------------------
// What the page's form would hold, and what stops it

/** Which SKUs of the config this request chooses, by the raw row (for the config reader: the chosen ones are read strictly): the ones it names, or the page's preselection (a falsy status). */
function chosenPredicate(req) {
    if (req.skuIds === null) return (raw) => !raw.status;
    const ids = new Set(req.skuIds);
    return (raw) => ids.has(idText(raw.sku_id));
}

/**
 * The SKUs this request means, in the config's order, each with its channel price (fen, or null when it follows the main product) and its stock increment; and everything that stops the page's form
 * from saving them (a SKU that is not the product's or is not preselectable, a 增 above the SKU's assignable stock — the page's own rule, 「请输入0-<可分配库存>」).
 */
export function chooseSkus(config, req) {
    const problems = [];
    let chosen;
    if (req.skuIds === null) {
        chosen = config.skus.filter((s) => !s.status);
    } else {
        const byId = new Map(config.skus.map((s) => [s.id, s]));
        const picked = new Set();
        for (const id of req.skuIds) {
            const sku = byId.get(id);
            if (sku === undefined) problems.push(`SKU ${id} is not a SKU of the main product`);
            else if (sku.status) problems.push(`SKU ${id} has a status other than 0 in the config: the page leaves it out of its preselection, and so does this command`);
            else picked.add(id);
        }
        chosen = config.skus.filter((s) => picked.has(s.id));
    }
    if (chosen.length === 0 && problems.length === 0) problems.push('the config lists no SKU the page would preselect (status 0): a channel product needs at least one SKU');
    const entries = chosen.map((sku) => {
        const per = req.perSku === null ? null : req.perSku.get(sku.id);
        const priceFen = req.priceMode === 'follow' ? null : (per?.priceFen ?? req.priceFen);
        const increment = req.stockMode === 'share' ? 0 : (per?.stock ?? req.stock);
        // the page's validator refuses any 增 above the remaining assignable stock, a 0 as well when that is below 0 (a value like any other)
        if (req.stockMode === 'set') {
            if (sku.remainAssignable === null) { if (increment > 0) problems.push(`SKU ${sku.id}: the platform did not say how much of its stock can be assigned (sku_main.remain_assignable_stock), so 增 ${increment} cannot be checked`); }
            else if (increment > sku.remainAssignable) problems.push(`SKU ${sku.id}: 增 ${increment} is above its assignable stock ${sku.remainAssignable} (the page's own rule: 请输入0-${sku.remainAssignable})`);
        }
        return { sku, priceFen, increment };
    });
    return { entries, problems };
}

/**
 * The page's title rule: the title is required; the platform's fixed prefix and the title together are within title_rule (60 / 0 by default), Han characters counting 2. The custom title prefix
 * (`prefix`, --title-prefix; null when none was given) has a limit of its own (title_rule.name_prefix_max_length, 12 by default), counted the same way; where title_rule makes it required
 * (name_prefix_required) the page refuses an empty one, and so does this.
 */
export function titleProblems(config, prefix = null) {
    if (config.namePrefixRequired && !prefix) return ['the platform requires a custom title prefix for this product (title_rule.name_prefix_required: the page will not save an empty 标题前缀): give one with --title-prefix'];
    if (prefix) {
        const counted = titleLength(prefix);
        if (counted > config.namePrefixMax) return [`the title prefix is ${counted} characters long (Han characters count 2): above the page's limit of ${config.namePrefixMax} for a prefix (title_rule.name_prefix_max_length, 12 when the config names none)`];
    }
    if (config.name === '') return ['the main product has no title to follow (the page requires one: 请输入渠道商品标题)'];
    const counted = titleLength(config.platformPrefix) + titleLength(config.name);
    if (counted > config.titleMax) return [`the title${config.platformPrefix ? ' with the platform\'s fixed prefix' : ''} is ${counted} characters long (Han characters count 2): above the limit ${config.titleMax}`];
    if (counted < config.titleMin) return [`the title${config.platformPrefix ? ' with the platform\'s fixed prefix' : ''} is ${counted} characters long (Han characters count 2): below the minimum ${config.titleMin}`];
    return [];
}

/** Everything that stops a create from the product's row and its config (a list of reasons; empty: nothing stops it). */
export function gateProblems({ mainRow, config, req }) {
    const problems = [];
    if ((mainRow.status !== null && mainRow.status !== 0) || (mainRow.checkStatus !== null && mainRow.checkStatus !== 3)) {
        problems.push(`the main product is not on sale (status ${mainRow.status}, check_status ${mainRow.checkStatus}): the drawer lists only on-sale products`);
    }
    const gate = mainRow.saleChannel;
    if (gate === null) problems.push('the main product\'s row has no `sale_channel` operation: the drawer does not let such a product be picked');
    else if (gate.status === 'disable') problems.push(`the platform disables 新建渠道品 for this product (operation sale_channel is disable${gate.reason.trim() !== '' ? `: ${gate.reason.trim().slice(0, 300)}` : ''})`);
    if (config !== null) {
        if (!config.canCreateKol) problems.push(`the platform does not let this product be sold through 达人 (can_create_kol_channel is false${config.cannotKolReason !== '' ? `: ${config.cannotKolReason.slice(0, 300)}` : ''})`);
        problems.push(...titleProblems(config, req.titlePrefix ?? null));
        // the page's freight template is a required field when the config shows it, and following the main product copies the main product's own into it
        if (config.showFreightTemplate && (config.freightId === undefined || config.freightId === null || config.freightId === '')) {
            problems.push('the platform requires a freight template for this product (show_freight_template is true) and the main product has none (freight_id): the page will not save it');
        }
    }
    return problems;
}

/**
 * How the price check's verdict stops (or does not stop) the run. Only `block` and `warn` are words this command knows; the page reads any other word as a pass, and so does this — but a word that is there and is
 * neither is the platform's vocabulary that has not been seen, so it is shown as a warning (no word at all is what the page expects of a clean answer and is not).
 */
export function verdictProblems(check, { acceptWarning }) {
    const kind = verdictKind(check.verdict);
    const why = check.texts.length > 0 ? `: ${check.texts.slice(0, 5).join(' / ').slice(0, 600)}` : '';
    if (kind === 'block') return { problems: [`the platform's price check BLOCKS these prices (verify_result "block")${why}; the page cannot continue past it`], warnings: [] };
    if (kind === 'warn') {
        return acceptWarning
            ? { problems: [], warnings: [`the platform's price check warns about these prices (verify_result "warn")${why}; --accept-price-warning lets the run go on`] }
            : { problems: [`the platform's price check WARNS about these prices (verify_result "warn")${why}; the page asks 「不修改，继续发布」 — pass --accept-price-warning to go on`], warnings: [] };
    }
    // "pass" is the word of a clean answer (the first real answer of the price check, 2026-10-20); no word is one too. Any other word passes as the page reads it and is shown as a warning.
    const known = check.verdict === '' || check.verdict === 'pass';
    return { problems: [], warnings: known ? [] : [`the platform's price check answered the word "${String(check.verdict).slice(0, 40)}", which this command does not know (it knows block, warn and pass): the page reads any other word as a pass and so does this run${why}`] };
}

/** One read of the product's row, its config and the choices made from them: the body and everything that blocks it. `fresh` reads are the conflict check's. */
async function readState(t, site, req, { checkPrice = false } = {}) {
    const problems = [];
    const warnings = [];
    const state = { flags: null, mainRow: null, config: null, entries: [], body: null, priceCheck: null, problems, warnings };
    const flags = parseAllowlist(await readJson(t, site, allowlistRequest(site), { what: '店铺功能白名单' }));
    state.flags = flags;
    if (flags.get(SALE_CHANNEL_FLAG) !== true) {
        problems.push(`this shop does not have the 渠道品 area: the shop flag ${SALE_CHANNEL_FLAG} is ${flags.has(SALE_CHANNEL_FLAG) ? 'false' : 'not in the platform\'s answer'} (the page hides 渠道品管理 without it, and this command does not try)`);
        return state;
    }
    const mainWhat = `商品 ${req.productId}`;
    const mainRow = parseMainRow(await readJson(t, site, mainRowRequest(site, req.productId), { what: mainWhat }), req.productId, mainWhat);
    if (mainRow === null) {
        problems.push('the main product is not in the drawer\'s list of on-sale products (the list the page picks products from: on sale and checked): nothing to create a channel product of');
        return state;
    }
    state.mainRow = mainRow;
    const gate = gateProblems({ mainRow, config: null, req });
    if (gate.length > 0) {
        problems.push(...gate);
        return state;
    }
    const configWhat = `渠道品配置 ${req.productId}`;
    const config = parseConfig(await readJson(t, site, configRequest(site, req.productId), { what: configWhat }), req.productId, configWhat, { chosen: chosenPredicate(req) });
    state.config = config;
    problems.push(...gateProblems({ mainRow, config, req }));
    const chosen = chooseSkus(config, req);
    problems.push(...chosen.problems);
    state.entries = chosen.entries;
    if (problems.length > 0) return state;
    const priceFollowMain = req.priceMode === 'follow';
    const shareMainStock = req.stockMode === 'share';
    state.body = createBody({ config, sale: req.sale, entries: chosen.entries, priceFollowMain, shareMainStock, period: req.period, namePrefix: req.titlePrefix ?? '' });
    // the page's soft warning 「渠道品库存为0」: the stock is not shared and every SKU's current stock plus its increment is 0
    if (!shareMainStock && chosen.entries.reduce((sum, e) => sum + (e.sku.channelStockNum ?? 0) + e.increment, 0) === 0) warnings.push(ZERO_STOCK_WARNING);
    if (!checkPrice) return state;
    // the price check: a POST that only asks (the page makes it before every save). It is made HERE, before the run, never inside the write's send().
    const checkWhat = `渠道品价格校验 ${req.productId}`;
    try {
        state.priceCheck = parseVerify(await readJson(t, site, verifyPriceRequest(site, verifyBody({ config, sale: req.sale, entries: chosen.entries, priceFollowMain })), { what: checkWhat }), checkWhat);
    } catch (err) {
        if (err?.code !== 'PLATFORM_ERROR') throw err;
        problems.push(`the platform refused the price check (${String(err.platformMessage || `code ${err.platformCode ?? '?'}`).slice(0, 300)}): the page treats that as a failed save`);
        return state;
    }
    const verdict = verdictProblems(state.priceCheck, req);
    problems.push(...verdict.problems);
    warnings.push(...verdict.warnings);
    return state;
}

/**
 * The body as the conflict check compares it: an image's address by its PATH alone — without its host, query or fragment. An address a platform signs for the request (an expiry, a signature) is
 * another text with every read of the same image, and the platform also hands the same image out from another of its CDN hosts from one read to the next (p3-aio / p9-aio … .ecombdimg.com:
 * seen on the first real answers, 2026-10-20, where two reads of the same product a minute apart gave the first image on different hosts); neither must make two reads of an unchanged product
 * conflict. Its path is the image (the file name carries its hash), and a changed path still does.
 */
export function stableBody(body) {
    const bare = (url) => (typeof url === 'string' ? url.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '').replace(/[?#].*$/, '') : url);
    return {
        ...body,
        main_img: body.main_img.map(bare),
        detail_brief_img: body.detail_brief_img.map(bare),
        spec_detail: body.spec_detail.map((item) => ({ ...item, spec_values: item.spec_values.map((value) => ({ ...value, img_url: bare(value.img_url) })) })),
    };
}

/** Where two bodies differ (key names only), for the conflict check's words. */
function differingKeys(a, b) {
    return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}

// -------------------------------------------------------------------------------------------------------------------------
// The answer, and the read-back

/**
 * The answer of add_channel_product as the base attributes it: one target, acknowledged only when data.channel.channelId names the new channel product. Anything the answer says that contradicts
 * the request (another channel type, another product, another exclusive flag) is an anomaly: the target is then INDETERMINATE, and the read-back still looks for the channel id that came back.
 */
function makeParse(created, req) {
    return function parseCreateAnswer(data, { expectedIds, contract }) {
        const anomalies = [];
        const channel = data?.channel;
        if (channel === null || typeof channel !== 'object' || Array.isArray(channel)) {
            anomalies.push('the platform answered success but named no channel product (data.channel is missing)');
        } else {
            const id = idText(channel.channelId);
            if (id === null) anomalies.push('the platform answered success but data.channel.channelId is not an id');
            else created.channelId = id;
            if (channel.channelType !== undefined && channel.channelType !== 4) anomalies.push(`the answer names a channel of type ${JSON.stringify(channel.channelType)}, not the 4 that was asked for`);
        }
        if (data?.product_id !== undefined && data.product_id !== null && idText(data.product_id) !== req.productId) anomalies.push('the answer names another product than the main product');
        if (typeof data?.is_kol_exclusive === 'boolean' && data.is_kol_exclusive !== SALE_CHANNELS[req.sale].exclusive) anomalies.push('the answer\'s is_kol_exclusive is not the one that was asked for');
        const text = (v) => (typeof v === 'string' && v !== '' ? v : null);
        created.productUrl = text(data?.product_url);
        created.productUrlForCopy = text(data?.product_url_for_copy);
        return {
            reportedErrorCount: null, attributedFailures: 0, unattributedFailureCount: 0, unattributedMessages: [], notices: [], hasExplicitFailure: false,
            hasUnattributedError: false, failuresById: new Map(), acknowledgedIds: created.channelId === null ? new Set() : new Set(expectedIds.map(String)), listPresent: false,
            listEnumerates: false, contract, expectedIds: expectedIds.map(String), missingIds: [], extraIds: [], duplicateIds: [], anomalies, trustworthy: anomalies.length === 0,
        };
    };
}

/** One thing the read-back compares: its name, what was asked, and a reader of the row the read-back made (`known: false` when the part was not read). */
function expectation(field, desired, read) {
    const seen = (row) => read(row);
    return {
        field, desired: String(desired),
        matches: (row) => { const r = seen(row); return r.known && String(r.value) === String(desired); },
        observed: (row) => { const r = seen(row); return r.known ? String(r.value) : `(not read${r.why ? `: ${r.why}` : ''})`; },
    };
}
const fromList = (pick) => (row) => {
    if (row.listRow === null) return { known: false, why: 'the list does not hold the channel product' };
    const value = pick(row.listRow);
    return value === null || value === undefined ? { known: false, why: 'the row has no such part' } : { known: true, value };
};
const fromPreview = (pick) => (row) => {
    if (row.preview === null) return { known: false, why: row.previewError ?? 'the detail was not read' };
    const value = pick(row.preview);
    return value === null || value === undefined ? { known: false, why: 'the detail has no such part' } : { known: true, value };
};

/** What the read-back must show for this request. */
export function expectationsFor(req, entries) {
    const { exclusive, channelType } = SALE_CHANNELS[req.sale];
    const list = [
        expectation('channel_type', channelType, fromList((r) => r.channelType)),
        expectation('is_kol_exclusive', exclusive, fromList((r) => r.kolExclusive)),
        expectation('start_time', req.period === null ? '(长期有效)' : req.period.start, fromList((r) => r.startTime ?? '(长期有效)')),
        expectation('end_time', req.period === null ? '(长期有效)' : req.period.end, fromList((r) => r.endTime ?? '(长期有效)')),
        expectation('price_follow_main', req.priceMode === 'follow', fromList((r) => r.priceFollowMain)),
        expectation('share_main_stock', req.stockMode === 'share', fromList((r) => r.shareMainStock)),
    ];
    // the custom title prefix asked for is the row's own name_prefix (the list's field); without one asked for, nothing is compared (the body sent it empty)
    if (req.titlePrefix) list.push(expectation('name_prefix', req.titlePrefix, fromList((r) => r.namePrefix)));
    // which SKUs the channel product holds is part of what was asked for (--sku-id, the agreement's skus, or the page's preselection): the detail's selected rows (the page's select_sku_list) must be exactly those
    list.push(expectation('SKUs of the channel product', entries.map((e) => e.sku.id).sort().join(','), fromPreview((p) => [...p.skus].filter(([, v]) => v.selected).map(([id]) => id).sort().join(','))));
    for (const { sku, priceFen, increment } of entries) {
        if (priceFen !== null) list.push(expectation(`sku ${sku.id} channel price (fen)`, priceFen, fromPreview((p) => p.skus.get(sku.id)?.priceFen ?? null)));
        if (req.stockMode === 'set') list.push(expectation(`sku ${sku.id} channel stock`, increment, fromPreview((p) => p.skus.get(sku.id)?.stockNum ?? null)));
    }
    return list;
}

/** The pauses before re-reading a channel product in review whose allocated stock does not show yet (about a minute in all: the review took under a minute on 2026-10-21). */
export const REVIEW_STOCK_WAITS_MS = Object.freeze([5000, 10000, 15000, 30000]);

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const now = ctx.now ?? Date.now;
    const req = readCreateRequest(opts, Math.floor(now() / 1000)); // every usage error is raised here, before the transport exists
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const state = await readState(t, site, req, { checkPrice: true });
        const { config, entries, body, problems } = state;
        const created = { channelId: null, productUrl: null, productUrlForCopy: null };
        const readBack = { reads: 0, listRowFound: null, status: null, statusName: null, checkStatus: null, checkStatusName: null, previewRead: null, previewSkuIds: null, previewError: null };
        const blocked = problems.length > 0 || body === null;
        const planned = blocked ? null : JSON.stringify(stableBody(body));
        const prices = entries.map((e) => e.sku.mainPriceFen);
        const sale = SALE_CHANNELS[req.sale];

        // the re-read right before the send: what would be sent now must be what the preview showed
        const conflictCheck = async () => {
            const again = await readState(t, site, req);
            const reasons = [...again.problems];
            if (reasons.length === 0 && again.body !== null && JSON.stringify(stableBody(again.body)) !== planned) {
                const keys = differingKeys(stableBody(body), stableBody(again.body));
                const stock = again.entries.filter((e, i) => e.sku.remainAssignable !== entries[i]?.sku.remainAssignable).map((e) => `SKU ${e.sku.id} assignable stock now ${e.sku.remainAssignable}`);
                reasons.push(`what would be sent changed since it was read (${keys.join(', ')}${stock.length ? `; ${stock.join('; ')}` : ''})`);
            } else if (reasons.length === 0 && again.entries.some((e, i) => e.sku.mainPriceFen !== prices[i])) {
                reasons.push('a main price changed since the price check was made, so the check no longer holds');
            }
            return reasons.length === 0 ? NOTHING_YET : { value: 'changed', conflictDetail: `the product or its config changed after it was read: ${reasons.join('; ')}. Nothing was sent; run the preview again.` };
        };

        const plan = {
            id: req.productId, current: NOTHING_YET, desired: CREATED, approvedCurrent: NOTHING_YET, idInRequest: true, conflictCheck,
            ...(blocked ? { blocked: problems.length > 0 ? problems : ['no body could be built'] } : {}),
            ...(blocked ? {} : { alsoRequested: expectationsFor(req, entries) }),
            previewDetail: blocked
                ? `blocked (${problems.slice(0, 4).join('; ')}${problems.length > 4 ? `; … ${problems.length - 4} more` : ''}); nothing would be sent`
                : `create a ${sale.label} channel product of the main product with ${entries.length} SKU(s) (${req.priceMode === 'follow' ? 'price follows the main product' : 'channel price set'}; ${req.stockMode === 'share' ? 'stock shared with the main product' : '增 stock set'}; ${req.period === null ? '长期有效' : `${req.period.start} to ${req.period.end}`}${req.titlePrefix ? `; title prefix ${req.titlePrefix}` : ''})`,
        };
        for (const line of state.warnings.slice(0, 10)) ctx.note?.(`warning: ${line}`);

        const run = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'product_id', endpointName: PATH.add, attempts: () => writeAttempts(t), maxTargets: 1, restorable: false,
            parse: makeParse(created, req), contract: { successList: 'unknown', counters: 'unknown' },
            readValue: (row) => (row === null || row.listRow === null ? null : CREATED),
            describeRequest: () => ({ method: 'POST', path: PATH.add, query: GOODS_QUERY, body }),
            send: () => sendWrite(t, site, createRequest(site, body), { timeoutMs: CREATE_TIMEOUT_MS }),
            verify: async () => {
                if (created.channelId === null) return new Map();
                const ids = { productId: req.productId, channelId: created.channelId, channelType: sale.channelType };
                const found = await readPatiently(() => readChannelRow(t, site, ids), (r) => r !== null, { pause: ctx.sleep ?? sleep });
                let listRow = found.result;
                const reads = found.reads;
                readBack.reads = reads;
                readBack.listRowFound = listRow !== null;
                let preview = null;
                if (listRow !== null) {
                    Object.assign(readBack, { status: listRow.status, statusName: statusName(listRow.status), checkStatus: listRow.checkStatus, checkStatusName: listRow.checkStatus === null ? null : checkStatusName(listRow.checkStatus) });
                    const what = `渠道品详情 ${created.channelId}`;
                    try {
                        preview = parsePreview(await readJson(t, site, previewRequest(site, ids), { what }), what);
                        readBack.previewRead = true;
                        readBack.previewSkuIds = [...preview.skus].filter(([, v]) => v.selected).map(([id]) => id);
                    } catch (err) {
                        if (stopOf(err)) throw err; // a wall or a login that is gone ends the run
                        readBack.previewRead = false;
                        readBack.previewError = String(err?.message ?? err).slice(0, 300);
                    }
                }
                // A channel product in review (check_status 2, 新版本审核中) shows its allocated stock only after the review: the first real allocation (2026-10-21) read 0 right after the
                // create and 5 about a minute later, when the review had passed. While a chosen SKU shows less than its 增 and the row is in review, the row and the detail are read again
                // after a pause (reads only; the write is not sent again).
                const stockShort = (p) => req.stockMode === 'set' && entries.some((e) => e.increment > 0 && (p.skus.get(e.sku.id)?.stockNum ?? 0) < e.increment);
                if (preview !== null && listRow !== null && listRow.checkStatus === 2 && stockShort(preview)) {
                    readBack.reviewWaitsMs = [];
                    for (const wait of REVIEW_STOCK_WAITS_MS) {
                        await (ctx.sleep ?? sleep)(wait);
                        readBack.reviewWaitsMs.push(wait);
                        const what = `渠道品详情 ${created.channelId}`;
                        try {
                            const row = await readChannelRow(t, site, ids);
                            if (row !== null) {
                                listRow = row;
                                Object.assign(readBack, { status: row.status, statusName: statusName(row.status), checkStatus: row.checkStatus, checkStatusName: row.checkStatus === null ? null : checkStatusName(row.checkStatus) });
                            }
                            preview = parsePreview(await readJson(t, site, previewRequest(site, ids), { what }), what);
                            readBack.previewSkuIds = [...preview.skus].filter(([, v]) => v.selected).map(([id]) => id);
                        } catch (err) {
                            if (stopOf(err)) throw err;
                            break; // the last detail that was read stands
                        }
                        if (!stockShort(preview)) break;
                    }
                    if (stockShort(preview)) readBack.reviewNote = 'the channel stock still reads below the 增 asked for; a channel product in review (新版本审核中) shows its allocated stock only after the review (seen 2026-10-21: 0 right after the create, the allocation about a minute later) — read it again with `fxg channel-goods-list --product-id <main>`';
                }
                if (listRow !== null && listRow.link !== null && created.productUrl === null && created.productUrlForCopy === null) created.productUrlForCopy = listRow.link;
                return new Map([[req.productId, { listRow, preview, previewError: readBack.previewError }]]);
            },
        });

        const links = linksOf(created);
        const channelId = created.channelId;
        const bindLine = channelId === null ? null
            : `dy fxg channel-goods-bind --product-id ${req.productId} --channel-id ${channelId} ${sale.exclusive ? '--uid <the 达人 UID (exactly one)>' : '--uid <达人 UID,…> (or --all-creators)'} --execute`;
        return finishWrite({
            site, command: 'channel-goods-create', execute: opts.execute, run, ctx,
            extra: {
                channelGoods: {
                    saleChannel: { option: req.sale, card: sale.card, label: sale.label, channelType: sale.channelType, isKolExclusive: sale.exclusive },
                    mainProduct: state.mainRow === null ? { id: req.productId } : {
                        id: req.productId, channelProductsNow: state.mainRow.channelProductNum, perProductLimit: config?.perProductLimit ?? null, saleChannelOperation: state.mainRow.saleChannel,
                    },
                    shopFlag: state.flags === null ? null : { [SALE_CHANNEL_FLAG]: state.flags.get(SALE_CHANNEL_FLAG) ?? null },
                    title: config === null ? null : {
                        text: config.name, platformPrefix: config.platformPrefix, counted: titleLength(config.platformPrefix) + titleLength(config.name), min: config.titleMin, max: config.titleMax,
                        ...(req.titlePrefix ? { prefix: req.titlePrefix, prefixCounted: titleLength(req.titlePrefix), prefixMax: config.namePrefixMax } : {}),
                    },
                    skus: entries.map(({ sku, priceFen, increment }) => ({
                        skuId: sku.id, name: sku.name, mainPrice: sku.mainPriceFen === null ? null : fenText(sku.mainPriceFen),
                        channelPrice: priceFen === null ? 'follows the main product' : fenText(priceFen),
                        channelStock: req.stockMode === 'share' ? 'shared with the main product' : `增 ${increment}`, assignableStock: sku.remainAssignable,
                    })),
                    period: req.period === null ? '长期有效' : req.period,
                    stockDefaultedToZero: req.stockDefaulted,
                    priceCheck: state.priceCheck === null ? null : {
                        verdict: state.priceCheck.verdict, kind: verdictKind(state.priceCheck.verdict), reasons: state.priceCheck.texts,
                        existPriceLowerThanMain: state.priceCheck.existPriceLowerThanMain, warningAccepted: req.acceptWarning,
                        note: 'made by POST verify_channel_sku_price before the write (a read-like POST, the one the page makes before every save); the page may also show a soft modal for exist_price_lower_than_main whose text comes from a remote config this tool does not read',
                    },
                    blockers: problems, warnings: [...state.warnings, ...PAGE_WARNINGS],
                    redirect: config?.redirect ?? null,
                    note: req.note,
                    // EXACTLY what is (a run) or would be (a preview) sent, but for the masking of the shared `request` field; null when nothing can be built
                    requestBody: body,
                    readBack,
                    created: channelId === null ? null : { channelId, productId: req.productId },
                    links: { channelLink: links.link, mainProductLink: links.mainLink, note: 'the channel link is the talent-exclusive link (product_url_for_copy || product_url): printed here and, with --out, in that file; this tool writes it nowhere else; sending it to the 达人 is yours' },
                    review: channelId === null ? null : REVIEW_NOTE,
                    next: bindLine,
                    wayBack: 'a create cannot be undone by writing the other way (restore is empty on purpose): `dy fxg channel-goods-status --product-id <main> --channel-id <channel> --to offline` takes it off the shelf, `dy fxg channel-goods-delete` removes it (not undoable). Seen on the first real run (2026-10-20): right after the create the row read 已下架 with check_status 2 (新版本审核中) and offered neither 上架 nor 删除; about a minute later it read 售卖中 (review passed) and offered 下架 but still not 删除; after a 下架 it offered 删除 — so: wait for the review, then --to offline, then delete',
                },
                requestContentType: 'application/json (the page\'s own request; channelGoods.requestBody is the body)',
                evidence: `B: every request is built from the page's code and has not been compared with one captured on the wire; the platform has never been sent them. ${PAGE_ONLY_PARTS}`,
                restoreNote: 'restore is empty: a create cannot be undone by writing the other way (see channelGoods.wayBack)',
            },
        });
    } finally {
        t.close();
    }
}

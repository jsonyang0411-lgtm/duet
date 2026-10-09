// `buyin plan-exclusive-create`: CREATE 专属计划 for products — put products into the shop's exclusive plan with a commission and sample rules (WRITE: a preview unless --execute).
// Function BY-03.01. A CREATE: nothing here deletes anything, and the result's restore is empty on purpose (a created plan is taken back by the promotion's own 关闭 / 删除 in 推广管理, which
// is not this command).
//
// DECOMPOSITION OF THE FORM (the 新建专属计划 page, /dashboard/activity/create-plan?source=exclusive, two steps: 选择商品 → 推广设置). The page is the NEW create page — the old one is
// chosen only where `indexOf("new=true")` is 0, which a search string never gives:
// CITE 507_69375668b0.js @72532 return(0,_.Q)()||location.search.indexOf("new=true")?(0,n.jsx)(r.Z,{}):(0,n.jsx)(a.Z,{})}},148699:function(e,t,i){"use strict";var n,_=i("555290"),r=i("477644"),a=i("175361"),o=i("772322"),l=i("218571
//   WHAT THE USER CHOOSES: the products (at most 100 at a time — 「单次最多支持选择100件商品」; only products that have NO promotion yet can be selected: the picker disables a row whose promotion_id is not
//   empty or "0"), one commission per product, and per product the sample rules (免费申样 on / off with its thresholds, 买样返款 on / off with its threshold).
// CITE 507_69375668b0.js @97597 e.length>100?r.ZP.error("\u5355\u6B21\u6700\u591A\u652F\u6301\u9009\u62E9100\u4EF6\u5546\u54C1"):T(t.filter(e=>""===e.promotion_id||"0"===e.promotion_id))},getCheckboxProps(e){var{product_id:t,promotion_id:i,is_pass:n}=e
//   WHAT THE TOOL DERIVES: every other field of the request. The request is api_exclusive_create_exclusive_plan_products (POST /api/exclusive/createExclusivePlanProducts, JSON) with
//   { cos_ratio: "c1,c2,…" (the commissions, comma-joined in the order of product_ids), product_ids: "p1,p2,…", product_sample_conf: [ one conf per product, same order ] }, and a conf is the
//   page's base (sale_30_day 1, sell_score 1, fans_num 1, level 1, default_sus_audit 0, high_potential_kol 0) with the product's free-sample choices written over it, then
//   buy_volume_limit (Number of the form's threshold), sample_type 0, buy_style (2 when the form says 买样返款 off, else 1) and apply_style (1 only when 免费申样 is on, else 2). For the exclusive
//   page nothing is added (promotion_source is only for the common plan and two entry points):
// CITE 507_69375668b0.js @99453 var d=(0,W.Et)(n),p=(0,r._)({cos_ratio:l.join(","),product_ids:o.join(","),product_sample_conf:o.map(e=>{var t,i,n=null==S?void 0:S[e];return(0,a._)((0,r._)({sale_30_day:I.AV.GmvNoThreshold,sell_score:1,fans_num:1,level:1,default_sus_audit:0,high_potential_kol:0},n),{buy_volume_limit:Numbe
// CITE 507_69375668b0.js @99721 buy_volume_limit:Number(null==_?void 0:null===(t=_.reward)||void 0===t?void 0:t[e]),sample_type:0,buy_style:(null==_?void 0:null===(i=_.buy_style)||void 0===i?void 0:i[e])===I.eg.NotSupport?2:1,apply_style:(null==n?void 0:n.apply_style)===1?1:2})})},d);null===(e=T.buyin_api_serviceClient)|
// CITE 507_69375668b0.js @100079 api_exclusive_create_exclusive_plan_products"](p).then(e=>{var{self_manage_failed:i={}}=e||{},_=Object.keys(i||{}),r=t.filter(e=>{var t;return null==_?void 0:null===(t=_.includes)||void 0===t?void 0:t.call(_,e.product_id)});r.length>0?(G(!0),V(r),J(i||{}),D(r)):(c.ZP.success({content:"\u52
// CITE 1418_d7c998c1c0.js @6375 x=e=>{var{enter_from:t,step:r,productId:o}=(0,c.ZP)();return"shop_home_v2"===t?{promotion_source:v.ShopHome}:"doudian_product_channel"===t&&"2"===r&&o?{promotion_source:v.DouDianRecommend}:"common"===e?{promotion_source:v.CommonPlan}:{}}}}]);
// CITE configs_api_6955da4a9a.js @116722 api_exclusive_create_exclusive_plan_products(e,t){let r=`${this.uriPrefix}/api/exclusive/createExclusivePlanProducts`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}api_commission_transmission_getCommissionMonitorList(e,t){let r=(0,o.Xl)(e),a
//   THE 买样返款 COLUMN OF THAT FORM (推广设置 step). A product that must have 买样返款 (must_buy_sample) has NO switch: only the threshold input, which is required, and the body's buy_style is 1
//   (the form has no buy_style value for it, and `undefined === NotSupport ? 2 : 1` is 1). Any other product has a switch (initial 达人不支持, disabled where can_buy_style is false) and the
//   threshold input exists ONLY while the switch is on: with it off the form holds no threshold, `getFieldsValue()` returns registered fields only, and `Number(undefined)` writes
//   buy_volume_limit null (JSON). So this command sends buy_volume_limit only with --buy-sample on, and null with it off, as the form does:
// CITE 507_69375668b0.js @77947 h=_(["buy_style",n])===A.eg.Buy,g=Number(m)<=Number(i)&&Number(m)>=3,f=null==t?void 0:t.must_buy_sample,b=(0,a._)((0,r._)({},t),{buy_volume_limit:f||h?m:null});return(0,o.jsxs)("div",{className:k.Z.tableRatioWarp,style:{display:"flex"},onMouseEnter:()=>ec(b),children:[!f&&(0,o.jsx)(d.Z,{title:c,chil
// CITE 507_69375668b0.js @78206 children:[!f&&(0,o.jsx)(d.Z,{title:c,children:(0,o.jsx)(s.Z.Item,{normalize:e=>e?A.eg.Buy:A.eg.NotSupport,name:["buy_style",n],style:{marginRight:8,display:"inline-block"},initialValue:A.eg.NotSupport,children:(0,o.jsx)(x.Z,{size:"small",checked:h,disabled:!l})})}),f||h?(0,o.jsxs)("div",{style:{flex
// CITE 507_69375668b0.js @74279 null}return F.getFieldsValue()}),[]);(0,l.useEffect)(()=>{E(ei)},[ei]);var en=t=>{n(e.filter(e=>e.product_id!==t.product
//   WHAT THE COMMAND CANNOT SEE: the product's own kind — must_buy_sample, can_buy_style, can_apply_style, is_cross_border and is_pass — lives in the PICKER's rows (未推广商品, a product with no
//   promotion has no row in the main table), which were never captured non-empty. The picker disables a product whose is_pass is 2, and the form above offers per product only what those flags
//   allow; this command offers what its flags say and cannot tell which product the page would have refused, forced or disabled. So for a product that must have 买样返款 an `--buy-sample off`
//   (the default) is a request the page would not build, and the result says what the read-back shows (the platform's rows carry must_buy_sample and can_buy_style once the plan exists).
//   (The exclusive plan's add-product drawer sends another body — one commission and one `sample_conf` for all products, plus commission_ticket_style, an invoice choice — through the same
//   endpoint; it is not used here: it cannot give products their own commission and it carries the commission-invoice setting.)
//   THE PAGE'S OWN VALIDATION: a commission is a whole number, at least the plan's minimum (0 for an exclusive plan, 1 for a common one) and at most the product's own limit (default 50 in the
//   row; the platform's largest is 80); a buy-sample threshold 3 to 10000:
// CITE 507_69375668b0.js @76504 Number(l)>=Number(i)&&Number(i)>=C.mT[t]?Promise.resolve():Promise.reject(Error("\u8BF7\u8F93\u5165".concat(C.mT[t],"-").concat(l,"\u4E4B\u95F4\u6574\u6570"))):Promise.reject(Error("\u4E0D\u53EF\u4E3A\u7A7A"))}],children:(0,o.j
// CITE 507_69375668b0.js @146908 n={}).COMMON="common",n.EXCLUSIVE="exclusive",n),a={[r.COMMON]:{name:"\u666E\u901A\u8BA1\u5212",url:"/activity/common-plan"},[r.EXCLUSIVE]:{name:"\u4E13\u5C5E\u8BA1\u5212",url:"/activity/exclusive-plan"}};var o=((_={})[_.EXCLUSIVE=0]="EXCLUSIVE",_[_.COMMON=1]="COMMON",_),l
//   The command checks the commission as a whole number from 0 to 80 (the largest limit the page's code ever allows); a product's own lower limit and the page's other per-product rules
//   (must_buy_sample, no free sample for a cross-border or virtual product) come from the product picker's rows, which were never captured non-empty: the PLATFORM applies them and says which product
//   failed and why (below).
//   WHAT THE PAGE READS OF THE ANSWER: self_manage_failed (an object keyed by the product ids that failed; the create page shows them) and data.failed_ids_new (a list whose entries carry a reason;
//   the add-product drawer shows the first):
// CITE 4465_83e381dea3.js @112663 failed_ids_new:i=[]}=e.data||{};i.length>0?r.ZP.error(i[0].reason||"\u670D\u52A1\u9519\u8BEF"):r.ZP.success("\u8BBE\u7F6E\u6210\u529F"),window.Garfish.channel.emit("closeTopToast")})});return(0,n.useEffect)(()=>{null==T|
//   Both are read here (self_manage_failed at the top of the answer or in data), each key or entry that names a product is that product's failure with the platform's own words; an entry that names
//   none is an error nobody owns, and every target is then INDETERMINATE until the read-back decides.
//
// THE PREVIEW prints the whole body and, per product, what it reads now: the products are looked up in the 推广管理 main table (the captured, non-empty read), and a product that already has a
// promotion is blocked (the picker disables it). THE READ-BACK is the same lookup after the write: the product must now have a promotion whose commission (cos_ratio) and sample rules
// (apply_sample_conf: apply_style, buy_style, buy_volume_limit only while 买样返款 is on, and the free-sample thresholds when 免费申样 is on) read as requested. 带货口碑分 (sell_score) is on no
// row of that table: a value given with --sell-score is SENT and cannot be read, so such a product ends ACCEPTED_UNVERIFIED, never a success (as sample-free-rule does), and the base value
// the form sends for it (1, 不限) when none is given is said to be unread. Whether an EXCLUSIVE plan shows in that table (rather than only in the exclusive-plan list, whose rows have never
// been seen) was never seen: a product that does not show is ACCEPTED_UNVERIFIED, never a success.
//
// NOT COVERED: the per-product limits of the picker (above), one commission per product through the flags (use --agreement for that), products with a source page (promotion_source), the
// add-product drawer's body, adding creators to the plan (which is what makes the plan visible to a named creator — outside this command), and the commission invoice.
//
// Availability, by level: preview — verified OFFLINE through main() with this module injected (registering it in src/cli.mjs, a shared file, is the main agent's job: see the handoff); execution path — implemented and verified OFFLINE against a fake platform that answers only shapes the page's code or a capture shows; real execution NOT authorized;
// never executed on a real object; the request has never been seen on the wire and the created plan's read-back is unproven (see above).

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { platformId } from '../../write-plan.mjs';
import { checkCounted } from './data-common.mjs';
import { VIEWS, deliveredPage } from './delivered-products.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, OUTCOME_HELP, SITE, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, WRITE_TRANSPORT_HELP, answerAnomalies, finishParse, idOf, isObject, kindOf, mismatch, postJson,
    readTargets, runCoopWrite, withBlocks,
} from './coop-common.mjs';
import {
    AUDIT_RETURN, FANS_NUM, LEVEL, SALE_30_DAY, SELL_SCORE, THRESHOLD_MAX, THRESHOLD_MIN, codeOption, confOf, onOffOption, thresholdOption,
} from './sample-rules-common.mjs';

export const MAX_TARGETS = 100;
const PATH = '/api/exclusive/createExclusivePlanProducts';
/** The page's base for a product's conf: what a product gets that had its free sample switched on in the table without opening the drawer. */
export const BASE_CONF = Object.freeze({ sale_30_day: 1, sell_score: 1, fans_num: 1, level: 1, default_sus_audit: 0, high_potential_kol: 0 });
export const COS_MAX = 80;

export const options = {
    id: { type: 'string' }, 'cos-ratio': { type: 'string' }, 'buy-sample': { type: 'string' }, 'buy-threshold': { type: 'string' }, 'free-sample': { type: 'string' },
    'sale-30-day': { type: 'string' }, 'sell-score': { type: 'string' }, fans: { type: 'string' }, level: { type: 'string' }, 'suspend-audit': { type: 'string' }, 'high-potential': { type: 'string' },
    ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

const codesHelp = (codes) => Object.entries(codes).map(([k, w]) => `${k} ${w}`).join(', ');

export const help = `dy buyin plan-exclusive-create — CREATE 专属计划 for products, with a commission and sample rules (WRITE: a preview unless --execute)

  --id <product ids>   the products (as "buyin promotion-unpromoted" lists them: the 未推广商品 tab), at most ${MAX_TARGETS}; only products that have no promotion yet can be put in, and the page's picker
                       also disables a product whose is_pass is 2 (it cannot be promoted), which this command does not see
  --cos-ratio <n>      the commission of every product given with --id: a whole number from 0 to ${COS_MAX} (an exclusive plan may be 0; the platform applies each product's own upper limit)
  --buy-sample on|off  买样返款 for the products (default off). A product that MUST have it (must_buy_sample) has no switch on the page, which sends buy_style 1 and a threshold for it: give on for such a
                       product. This command cannot see a product's kind (the picker's rows, which carry must_buy_sample and can_buy_style, were never read), so an off request for one is a request the
                       page would not build; the read-back shows what the platform made of it
  --buy-threshold <n>  with --buy-sample on, required: 达人结算订单 ≥ n 单 returns the creator's sample purchase price, ${THRESHOLD_MIN} to ${THRESHOLD_MAX}. With off it is refused: the page's form has no threshold
                       control for a product whose 买样返款 is off and sends buy_volume_limit null
  --free-sample on|off 免费申样 for the products (default off); with on, the creator thresholds below apply (unset ones are the page's base: 不限 / ≥5000 fans / ≥Lv1 / 无需还样 / 高潜免审 off)
  --sale-30-day <c>    近30天销售额: ${codesHelp(SALE_30_DAY)}
  --sell-score <c>     带货口碑分: ${codesHelp(SELL_SCORE)}. It is sent, but no row of the main table carries it, so a write that gives it cannot be read back: ACCEPTED_UNVERIFIED (the base value 1, 不限,
                       that is sent when none is given is not read back either)
  --fans <c>           粉丝量: ${codesHelp(FANS_NUM)}
  --level <c>          达人等级: ${codesHelp(LEVEL)}
  --suspend-audit <c>  达人申请中止履约 (default_sus_audit): ${codesHelp(AUDIT_RETURN)}
  --high-potential on|off   creators with a high fulfilment rate and level ≥ LV3 may apply without the shop's audit
${AGREEMENT_HELP}                       With an agreement each target's "to" is that product's commission (a whole number, 0 to ${COS_MAX}); every other rule is the same flags for all.
${WRITE_HELP}${WRITE_TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file

Page function: 新建专属计划 (the page's 选择商品 and 推广设置 steps); platform function api_exclusive_create_exclusive_plan_products (POST /api/exclusive/createExclusivePlanProducts). What it
changes: it CREATES an exclusive plan for each product — the product's commission and its 免费申样 / 买样返款 rules. Nothing is deleted or changed on other products; the plan is not visible to
any creator until creators are added to it (outside this command). The result's restore is empty on purpose: a created plan is taken back with the promotion's own 关闭 / 删除 in 推广管理.
A product that already has a promotion is blocked (the page's picker disables it). The preview prints the whole request and what each product reads now. Not covered: the product picker's
own per-product rules — is_pass 2 (not selectable), must_buy_sample (no switch, buy_style 1), can_buy_style false (switch disabled), can_apply_style / is_cross_border (no 免费申样): the
picker's rows were never read, so the platform applies them and reports which product failed, with its words, and after a write the result notes a product whose row shows one of them
that this request went against. Also not covered: the add-product drawer's body, promotion_source, adding creators.
Not verified: the request on the wire, the real answer (read as self_manage_failed and data.failed_ids_new), that a created exclusive plan shows in the 推广管理 table the read-back uses
(if it does not, the product is ACCEPTED_UNVERIFIED), and what the platform stores as buy_volume_limit for a product created with 买样返款 off (the read-back then compares buy_style only).
${TRANSPORT_NOTE}
${OUTCOME_HELP}`;

/** A commission as this command takes it: a whole number from 0 to 80, written as digits (an agreement may carry a number). */
export function commissionOf(v, where) {
    const text = typeof v === 'number' ? (Number.isInteger(v) ? String(v) : '') : typeof v === 'string' ? v.trim() : '';
    if (!/^(0|[1-9]\d{0,2})$/.test(text)) throw usageError(`${where}: the commission must be a whole number from 0 to ${COS_MAX} (got ${JSON.stringify(typeof v === 'string' ? v.slice(0, 40) : v)})`);
    const n = Number(text);
    if (n > COS_MAX) throw usageError(`${where}: the commission must be from 0 to ${COS_MAX} (got ${n})`);
    return n;
}

/**
 * One product's conf, built as the page builds it. Pure. The form's threshold input exists only while 买样返款 is on, so with it off there is no value and `Number(undefined)` makes
 * buy_volume_limit null (see the header): `threshold` is used only with `buy`.
 */
export function confFor({ free, buy, threshold, overlay }) {
    const n = free ? { apply_style: 1, ...overlay } : {};
    return { ...BASE_CONF, ...n, buy_volume_limit: buy ? threshold : null, sample_type: 0, buy_style: buy ? 1 : 2, apply_style: n.apply_style === 1 ? 1 : 2 };
}

/** The whole body: commissions and product ids joined with ",", one conf per product in the same order. */
export const createBody = (items) => ({ cos_ratio: items.map((x) => String(x.cos)).join(','), product_ids: items.map((x) => x.productId).join(','), product_sample_conf: items.map((x) => x.conf) });
/** The request. Pure. */
export const createRequest = (items) => postJson(PATH, createBody(items));

/**
 * The answer, as the two pages read it. self_manage_failed: an object keyed by the failed product ids (values: the words, or an object with them); failed_ids_new: a list (or an object keyed by id)
 * whose entries carry `reason` and may name the product. A key or entry that names a product is that product's failure; one that names none is an error nobody owns.
 */
export function parseCreate(data, o) {
    const anomalies = answerAnomalies(o.envelope, data, ['failed_ids_new', 'self_manage_failed']);
    const details = [];
    const said = (v) => (typeof v === 'string' && v.trim() !== '' ? v : isObject(v) ? [v.reason, v.msg, v.message].find((w) => typeof w === 'string' && w.trim() !== '') ?? '' : '');
    const named = (id, words, where) => {
        try {
            details.push({ [o.idKind]: platformId(id, o.idKind), msg: words });
        } catch (err) {
            anomalies.push(`${where}: ${String(err.message).replace(/^\[[A-Z_]+\] /, '')}`);
        }
    };
    for (const [holder, label] of [[o.envelope, 'self_manage_failed'], [data, 'data.self_manage_failed']]) {
        const v = holder?.self_manage_failed;
        if (v === undefined || v === null) continue;
        if (!isObject(v)) { anomalies.push(`${label} is ${kindOf(v)}, not an object keyed by product id`); continue; }
        for (const [id, value] of Object.entries(v)) named(id, said(value) || 'the platform lists this product in self_manage_failed and gives no reason', `${label} key`);
    }
    const failed = data?.failed_ids_new;
    if (failed !== undefined && failed !== null) {
        if (Array.isArray(failed)) {
            failed.forEach((entry, i) => {
                const words = said(entry) || 'the platform lists a failure in data.failed_ids_new and gives no reason';
                const id = isObject(entry) ? (entry.product_id ?? entry.id) : undefined;
                if (typeof id === 'string' || typeof id === 'number') named(id, words, `entry ${i} of data.failed_ids_new`);
                else details.push({ msg: words });
            });
        } else if (isObject(failed)) {
            for (const [id, value] of Object.entries(failed)) named(id, said(value) || 'the platform lists this product in data.failed_ids_new and gives no reason', 'data.failed_ids_new key');
        } else {
            anomalies.push(`data.failed_ids_new is ${kindOf(failed)}, not a list`);
        }
    }
    return finishParse({ errorCount: details.length, errorDetails: details }, o, anomalies);
}

/** The lookup: the main table narrowed by the product ids. A state is { productId, existing: null | { promotionId, status, cosRatio, conf } }; unsettled products are left out. */
export async function readLookup(t, ids) {
    const what = '推广管理 商品 (创建专属计划)';
    const size = ids.length > 20 ? 50 : 20;
    const request = buildRequest({ site: SITE, path: '/pc/api/promotion/getDeliveredProductList', query: VIEWS.all.query(1, size, ids.join(',')) });
    const { list, total } = deliveredPage(await readJson(t, SITE, request, { what }), what);
    checkCounted(list.length, total, what);
    const wanted = new Set(ids);
    const rows = new Map();
    list.forEach((row, i) => {
        const pid = idOf(row.product_id, what, `row ${i} "product_id"`);
        if (!wanted.has(pid)) return;
        if (!Number.isFinite(row.cos_ratio)) throw mismatch(what, `row ${i} has "cos_ratio" as ${kindOf(row.cos_ratio)}, not a number`);
        if (!Number.isInteger(row.status)) throw mismatch(what, `row ${i} has "status" as ${kindOf(row.status)}, not a whole number`);
        const seen = rows.get(pid) ?? [];
        seen.push({ promotionId: idOf(row.promotion_id, what, `row ${i} "promotion_id"`), status: row.status, cosRatio: row.cos_ratio, conf: confOf(row.apply_sample_conf, i, what) });
        rows.set(pid, seen);
    });
    const states = new Map();
    const why = new Map();
    for (const id of ids) {
        const seen = rows.get(id) ?? [];
        if (seen.length === 1) states.set(id, { productId: id, existing: seen[0] });
        else if (seen.length > 1) why.set(id, `${seen.length} rows carry product ${id}; nothing would be sent for it`);
        else if (total <= list.length) states.set(id, { productId: id, existing: null });
        else why.set(id, `no row for product ${id} in the answer, and the answer reports a total of ${total} for ${ids.length} product id(s) asked: the product_info filter may not have been applied, so it cannot be told whether the product already has a promotion; nothing would be sent for it`);
    }
    return { states, why, notes: total > ids.length ? [`the answer reports a total of ${total} for ${ids.length} product id(s) asked: the product_info filter may not have been applied`] : [], answered: list.length };
}

const SAMPLE_FIELDS = ['apply_style', 'buy_style'];
const FREE_FIELDS = ['sale_30_day', 'fans_num', 'level', 'default_sus_audit', 'high_potential_kol'];

/**
 * The compared text: the commission and the sample rules that were requested. buy_volume_limit only while 买样返款 is on (with it off the request sends null and what the platform stores for it is
 * not something this command asked for); sell_score only when the operator gave one (`sell`) — it is on no row of the main table, so a row reads it as `absent` and the target cannot be
 * called verified (ACCEPTED_UNVERIFIED), exactly as sample-free-rule treats it. `absent` is what a row without the key reads.
 */
export function compareText(cos, conf, { free, buy, sell = false }) {
    const fields = [...SAMPLE_FIELDS, ...(buy ? ['buy_volume_limit'] : []), ...(free ? [...FREE_FIELDS, ...(sell ? ['sell_score'] : [])] : [])];
    return [`cos_ratio=${cos}`, ...fields.map((f) => `${f}=${conf[f] === undefined ? 'absent' : conf[f]}`)].join(' ');
}

/** What every result of this command says about the rules it cannot see: they live in the picker's rows (未推广商品), which were never read. */
export const PICKER_NOTE = 'the product picker\'s rows (未推广商品: is_pass, must_buy_sample, can_buy_style, can_apply_style, is_cross_border), which decide per product what the page offers, forces or refuses, '
    + 'are not read by this command: it sends what its flags say, and the platform applies its own rules';

export async function run(opts, ctx) {
    // --- usage checks: everything is decided before any transport exists ---
    let targets;
    if (opts.agreement !== undefined) {
        if (opts['cos-ratio'] !== undefined) throw usageError('the commissions come from the agreement: do not give --cos-ratio with it');
        targets = readTargets(opts, { max: MAX_TARGETS, valueOf: (to, id) => commissionOf(to, `target ${id}: "to"`), fromOf: () => { throw usageError('a create has no current value: "from" does not apply'); } });
    } else {
        if (opts['cos-ratio'] === undefined) throw usageError('--cos-ratio is required (or --agreement)');
        const cos = commissionOf(opts['cos-ratio'], '--cos-ratio');
        targets = readTargets(opts, { max: MAX_TARGETS }).map((x) => ({ ...x, to: cos }));
    }
    const buy = onOffOption(opts, 'buy-sample') === 1;
    const threshold = thresholdOption(opts, 'buy-threshold');
    if (buy && threshold === undefined) throw usageError(`--buy-threshold is required with --buy-sample on (${THRESHOLD_MIN} to ${THRESHOLD_MAX}): the form's threshold input exists only while 买样返款 is on, and it is required there`);
    if (!buy && threshold !== undefined) throw usageError('--buy-threshold applies only while 买样返款 is on: add --buy-sample on (with it off the page\'s form has no threshold input and sends buy_volume_limit null)');
    const free = onOffOption(opts, 'free-sample') === 1;
    const overlay = Object.fromEntries(Object.entries({
        sale_30_day: codeOption(opts, 'sale-30-day', SALE_30_DAY), sell_score: codeOption(opts, 'sell-score', SELL_SCORE), fans_num: codeOption(opts, 'fans', FANS_NUM),
        level: codeOption(opts, 'level', LEVEL), default_sus_audit: codeOption(opts, 'suspend-audit', AUDIT_RETURN), high_potential_kol: onOffOption(opts, 'high-potential', [1, 0]),
    }).filter(([, v]) => v !== undefined));
    if (!free && Object.keys(overlay).length > 0) throw usageError('the creator thresholds apply only while 免费申样 is on: add --free-sample on');
    const conf = confFor({ free, buy, threshold, overlay });
    const flags = { free, buy, sell: Object.hasOwn(overlay, 'sell_score') };
    const itemsOf = (accepted) => accepted.map(({ target, state }) => ({ productId: state.productId, cos: target.to, conf }));
    let verified = null; // the lookup of the read-back: the rows the platform now holds, whose flags (must_buy_sample …) say what the page would have done

    return runCoopWrite({
        command: 'plan-exclusive-create', endpointName: 'exclusive/createExclusivePlanProducts', idKind: 'product_id', targets, maxTargets: MAX_TARGETS, restorable: false,
        async read(t, ids, { phase }) {
            const result = await readLookup(t, ids);
            if (phase === 'verify') verified = result.states;
            return result;
        },
        evaluate(state, target) {
            const blocked = [];
            if (state.existing) blocked.push(`the product already has a promotion (promotion_id ${state.existing.promotionId}, status ${state.existing.status}): the page's product picker disables such a product`);
            const current = state.existing ? compareText(state.existing.cosRatio, state.existing.conf, flags) : 'no promotion';
            const buyText = buy ? `买样返款 on (threshold ${threshold})` : '买样返款 off (no threshold: the form sends buy_volume_limit null)';
            const caution = buy ? '' : '; if this product MUST have 买样返款 (must_buy_sample) the page would send buy_style 1 and a threshold for it — the product\'s kind is not read, so this request may be one the page would not build';
            const sellText = free ? `; 带货口碑分 (sell_score) is sent as ${conf.sell_score} and is not in the table's row, so it cannot be read back${flags.sell ? ': this target can only end ACCEPTED_UNVERIFIED' : ''}` : '';
            return {
                current, desired: compareText(target.to, conf, flags), noChange: false, blocked,
                previewDetail: withBlocks(state.existing ? 'a promotion exists' : `no promotion yet; would be created with commission ${target.to}, 免费申样 ${free ? 'on' : 'off'}, ${buyText}${caution}${sellText}`, blocked),
            };
        },
        request: (accepted) => createRequest(itemsOf(accepted)),
        parse: parseCreate,
        readValue: (state) => (state.existing ? compareText(state.existing.cosRatio, state.existing.conf, flags) : null),
        // What only the finished run can say: the rules the picker's rows would have shown, and the rows the platform now holds that show this request went against one of them.
        notesFor: (run) => {
            const notes = [PICKER_NOTE];
            if (run.platformWrites === 0 || verified === null) return notes;
            if (free) notes.push(`带货口碑分 (sell_score) was sent as ${conf.sell_score} (${flags.sell ? 'the value you gave' : 'the form\'s base, 不限'}) and is not read back: no captured row of the main table carries it${flags.sell ? ', so a target cannot be VERIFIED_SUCCESS unless its row shows it' : ''}`);
            for (const [id, state] of verified) {
                const c = state?.existing?.conf;
                if (!c) continue;
                if (!buy && c.must_buy_sample === true) notes.push(`product ${id}: the platform's row says it must have 买样返款 (must_buy_sample): the page's form has no switch for such a product and sends buy_style 1 with a threshold, but this request said 买样返款 off`);
                if (buy && c.can_buy_style === false) notes.push(`product ${id}: the platform's row says can_buy_style is false: the page disables the 买样返款 switch for such a product, but this request turned it on`);
                if (free && c.can_apply_style === false) notes.push(`product ${id}: the platform's row says can_apply_style is false: the page offers no 免费申样 change for such a product, but this request turned it on`);
                if (free && c.is_cross_border === true) notes.push(`product ${id}: the platform's row says it is a cross-border product (the page: 当前商品为跨境商品，不支持设置免费申样), but this request turned 免费申样 on`);
            }
            return notes;
        },
        extra: (read) => ({ lookup: { via: 'GET /pc/api/promotion/getDeliveredProductList (product_info)', asked: targets.length, rowsAnswered: read.answered, ...(read.notes.length ? { note: read.notes[0] } : {}) } }),
    }, opts, ctx);
}

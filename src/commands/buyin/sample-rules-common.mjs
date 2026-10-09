// Shared pieces of the 百应 sample-rule writes (`buyin sample-free-rule`, `buyin sample-buy-rule`, `buyin sample-auto-free-close`): the rules a
// shop sets per product for the samples creators may get — 免费申样 (creators who meet the shop's thresholds may apply for a free sample) and
// 买样返款 (a creator who buys the sample gets the purchase price back once their settled orders reach the shop's threshold). This file is a
// helper module: it has no `run` and is registered nowhere. Nothing here sends anything by itself.
//
// THE PAGE AND ITS REQUEST (evidence grade B: the request as the page's own front-end code builds it; no request of this write has been
// captured on the wire and none has ever been sent). The page is 推广管理 (/dashboard/promote-manage) and the exclusive / common plan tables:
// the row's own "修改" of the 达人买样返款门槛 column and the 免费申样 switch / drawer. Both go through the generated client
// `ecom_alliance_apply_sample_pc_api_serviceClient.MerchantInfoConfigureSave`: POST /apply_sample_pc_api/merchant/configure, JSON, the body
//   { product_ids: "<product id>", product_sample_conf: [ { …the row's whole apply_sample_conf, …what the form changed, sample_type: 0 } ] }
// — the row's conf is copied WHOLE (read-only parts too) and the changed keys are written over it:
// CITE 4465_83e381dea3.js @145570 MerchantInfoConfigureSave({product_ids:i,product_sample_conf:[(0,n._)((0,l._)({},r),{buy_volume_limit:Number(t.curValue),buy_style:a,sample_type:0})]}).then(e=>{var t,{data:o}=e;return(null==o?void 0:o.fail_count)&&(null==o?void 0:o.fail_count)>0?(s.ZP.error(n
// CITE 4465_83e381dea3.js @146214 MerchantInfoConfigureSave({product_ids:t.product_id,product_sample_conf:[(0,n._)((0,l._)({},t.apply_sample_conf,e),{sample_type:0})]}).then(e=>{var t,{data:o}=e;return(null==o?void 0:o.fail_count)&&(null==o?void 0:o.fail_count)>0?(s.ZP.error(null==o?void 0:nul
//   and the batch form of the same page sends several products at once, product_ids joined with "," and one conf per product in the same order:
// CITE 4261_8c77e55adc.js @47267 onBatchFreeSample:o=>{var e=r.map(e=>(0,a._)({},e.apply_sample_conf,o)),t=r.map(o=>o.product_id).join(",");return(0,w.EI)({product_ids:t,product_sample_conf:e}).then(()=>{d.ZP.success("\u8BBE\u7F6E\u6210\u529F"),(0,Z.E)(u,1e3)})},onBatchRew
// CITE 4261_8c77e55adc.js @47497 onBatchReward:o=>{var e=r.map(e=>{var r,i,n,l=null!==(n=o.buy_style)&&void 0!==n?n:null===(r=e.apply_sample_conf)||void 0===r?void 0:r.buy_style;return(null==e?void 0:null===(i=e.apply_sample_conf)||void 0===i?void 0:i.must_buy_sample)&&(l=1),(0,t._)((0,a._)({
// The generated client's POST goes out as JSON (see coop-common.mjs). What the page reads of the answer: data.fail_count (a count) and data.fail_info[0] (the
// platform's words); nothing names a product — a failure is a count and words.
//
// WHAT A ROW SAYS (captured 2026-09-28, the 已推广商品 main table, every row of several answers; `buyin delivered-products --raw` returns them):
// apply_sample_conf is an object on every row with the same 19 keys — apply_style, buy_style, buy_volume_limit, buy_volume_sug, sale_30_day, fans_num,
// level, default_sus_audit, high_potential_kol, operate_free_type (whole numbers) and can_apply_style, can_buy_style, must_buy_sample, is_cross_border,
// is_virtual_product, is_free_tex, match_sample, is_supermarket_pop, default_free_sample (true / false). `sell_score` and `sample_type` were on no row (the
// forms write them). Values seen: apply_style 1 and 2, buy_style 1 and 2, must_buy_sample true and false.
//
// ENUMERATIONS (front-end code): apply_style 2 NotSupport / 1 Free, buy_style 2 NotSupport / 1 Buy, default_sus_audit 0 NoNeedSample / 1 NeedSample,
// high_potential_kol 0 NoSupport / 1 Support:
// CITE 7973_1ca663c70f.js @29592 var p=((n={})[n.NotSupport=2]="NotSupport",n[n.Free=1]="Free",n);var s=((o={})[o.NoSupport=0]="NoSupport",o[o.Support=1]="Support",o);var d=((a={})[a.NoNeedSample=0]="NoNeedSample",a[a.NeedSample=1]="NeedSample",a);function c(e){return(0,r.v_)("".concat(l.pB2,"/apply_sample_pc_api/merchant
// CITE 1748_babc879852.js @21056 Z=((u={})[u.GmvNoThreshold=1]="GmvNoThreshold",u[u.Gmv5k=2]="Gmv5k",u[u.Gmv10k=3]="Gmv10k",u[u.Gmv50k=4]="Gmv50k",u[u.Gmv100k=5]="Gmv100k",u[u.Gmv200k=6]="Gmv200k",u[u.Gmv20k=7]="Gmv20k",u);var C=((d={})[d.Level1=1]="Level1",d[d.Level2=2]="Level2",d[d.Level3=3]="Level3",d[d.Level4=4]="Leve
// CITE 1748_babc879852.js @21403 L=((p={})[p.Score4_0=2]="Score4_0",p[p.Score4_2=3]="Score4_2",p[p.Score4_4=4]="Score4_4",p[p.Score4_6=5]="Score4_6",p[p.Score4_8=6]="Score4_8",p[p.ScoreNoThreshold=1]="ScoreNoThreshold",p);var O=((m={})[m.NoNeedSample=0]="NoNeedSample",m[m.NeedSample=1]="NeedSample",m);var B=((f={})[f.NoSu
// CITE 1748_babc879852.js @20891 T=((c={})[c.Fans5k=1]="Fans5k",c[c.Fans10k=2]="Fans10k",c[c.Fans50k=3]="Fans50k",c[c.Fans100k=4]="Fans100k",c[c.Fans500k=5]="Fans500k",c[c.Fans1m=6]="Fans1m",c);var Z=((u={})[u.GmvNoThreshold=1]="GmvNoThreshold",u[u.Gmv5k=2]="Gmv5k",u[u.Gmv10k=3]="Gmv10k",u[u.Gmv50k=
// and the option lists the forms show (label → code), which give the thresholds their words:
// CITE 101_e08c8bfec6.js @2266 p=[{label:"\u4E0D\u9650",value:u.AV.GmvNoThreshold},{label:"\u22655000",value:u.AV.Gmv5k},{label:"\u22651w",value:u.AV.Gmv10k},{label:"\u22652w",value:u.AV.Gmv20k},{label:"\u22655w",value:u.AV.Gmv50k},{label:"\u226510w",value:u.AV.Gmv100k},
// CITE 101_e08c8bfec6.js @2546 b=[{label:"\u4E0D\u9650",value:u.to.ScoreNoThreshold},{label:"\u226560",value:u.to.Score4_0},{label:"\u226565",value:u.to.Score4_2},{label:"\u226570",value:u.to.Score4_4},{label:"\u226580",value:u.to.Score4_6},{label:"\u226590",value:u.to.S
// CITE 101_e08c8bfec6.js @2796 S=[{label:"\u22655000",value:u.p$.Fans5k},{label:"\u22651w",value:u.p$.Fans10k},{label:"\u22655w",value:u.p$.Fans50k},{label:"\u226510w",value:u.p$.Fans100k},{label:"\u226550w",value:u.p$.Fans500k},{label:"\u2265100w",value:u.p$.Fans1m}],c=[{lab
// The 买样返款 threshold (达人结算订单 ≥ N 单): the forms take a whole number from 3 to 10000:
// CITE 4465_83e381dea3.js @152814 isNaN(Number(t))||3>Number(t)||Math.round(t)!==Number(t)?Promise.reject(Error("\u8BF7\u8F93\u5165\u201C\u22653\u201D\u7684\u6574\u6570")):Number(t)>1e4?Promise.reject(Error("\u6700\u5927\u652F\u630110000")
// The page turns a product's buy-sample refund on by itself where the product must have one (must_buy_sample), and refuses to switch it on where the product
// does not allow it (can_buy_style false; a cross-border product allows a buy sample only):
// CITE 4465_83e381dea3.js @195905 must_buy_sample)===!1))||(null==t?void 0:t.some(e=>{var t;return(null==e?void 0:null===(t=e.apply_sample_conf)||void 0===t?void 0:t.must_buy_sample)===!1})),[t]),Z=(0,l.useMemo)(()=>(0,i.jsxs)("div",{
//
// TARGETS ARE PRODUCTS, as `buyin delivered-products` prints them (productId). The write and the read-back both go through the 推广管理 main table's own
// search (product_info = the ids), the way promotion-write-common.mjs reads it; a product whose row that search did not return is "not found" and nothing is sent
// for it. The filter answering was never seen (every captured request had product_info=''): `lookup.note` in the result says when the answer looks unfiltered.

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { checkCounted } from './data-common.mjs';
import { VIEWS, deliveredPage } from './delivered-products.mjs';
import {
    SITE, answerAnomalies, finishParse, flagOf, idOf, isObject, kindOf, mismatch, postJson, runCoopWrite, wholeOf,
} from './coop-common.mjs';

export { SITE };

/** The most products one run takes: the page's product search takes at most 50 ids at a time ("商品信息最多同时搜索50个"). */
export const MAX_TARGETS = 50;
export const PATH = '/apply_sample_pc_api/merchant/configure';

export const APPLY_STYLE = Object.freeze({ Free: 1, NotSupport: 2 });
export const BUY_STYLE = Object.freeze({ Buy: 1, NotSupport: 2 });
export const THRESHOLD_MIN = 3;
export const THRESHOLD_MAX = 10000;

const table = (pairs) => Object.freeze(Object.fromEntries(pairs));
/** 近30天销售额: code → the page's label. Note the order of the labels is not the order of the codes (≥2w is code 7). */
export const SALE_30_DAY = table([[1, '不限'], [2, '≥5000'], [3, '≥1w'], [7, '≥2w'], [4, '≥5w'], [5, '≥10w'], [6, '≥20w']]);
export const SELL_SCORE = table([[1, '不限'], [2, '≥60'], [3, '≥65'], [4, '≥70'], [5, '≥80'], [6, '≥90']]);
export const FANS_NUM = table([[1, '≥5000'], [2, '≥1w'], [3, '≥5w'], [4, '≥10w'], [5, '≥50w'], [6, '≥100w']]);
export const LEVEL = table([[1, '≥Lv1'], [2, '≥Lv2'], [3, '≥Lv3'], [4, '≥Lv4'], [5, '≥Lv5'], [6, '≥Lv6']]);
export const AUDIT_RETURN = table([[0, '自动同意，无需还样'], [1, '自动同意，需要还样']]);
export const HIGH_POTENTIAL = table([[0, '关闭'], [1, '开启']]);

/** What the free-sample form fills in for a key the row has no value for (the drawer's own initial values): sell_score is on no captured row. */
export const FORM_INITIAL = Object.freeze({ sell_score: 1 });

/** The apply_sample_conf keys every captured row carried, with their type ('n' whole number, 'b' true / false). */
const REQUIRED_CONF = Object.freeze({
    apply_style: 'n', buy_style: 'n', buy_volume_limit: 'n', buy_volume_sug: 'n', sale_30_day: 'n', fans_num: 'n', level: 'n', default_sus_audit: 'n',
    high_potential_kol: 'n', operate_free_type: 'n', can_apply_style: 'b', can_buy_style: 'b', must_buy_sample: 'b', is_cross_border: 'b',
    is_virtual_product: 'b', is_free_tex: 'b', match_sample: 'b', is_supermarket_pop: 'b', default_free_sample: 'b',
});
/** Fields a write of these rules does not change but the platform may move by itself: reported when they move, never a side effect. */
export const EXPECT_FIELDS = Object.freeze(['operate_free_type', 'default_free_sample', 'match_sample']);
/** The rule fields of a row that a write must leave alone unless it is the one being changed. */
export const RULE_FIELDS = Object.freeze(['apply_style', 'sale_30_day', 'fans_num', 'level', 'default_sus_audit', 'high_potential_kol', 'buy_style', 'buy_volume_limit']);

// ---------------------------------------------------------------------------------------------------------------------
// Option parsing (usage errors, before anything is made)

/** A whole number written as digits only: no sign, no decimal point, no exponent, no leading zero; surrounding blanks are ignored. */
export function wholeNumber(text, where) {
    const s = typeof text === 'string' ? text.trim() : '';
    if (!/^(0|[1-9]\d{0,9})$/.test(s)) throw usageError(`${where} must be a whole number written as digits (got "${String(text).slice(0, 40)}")`);
    return Number(s);
}

/** A code of `codes` (an object code → words) written as digits. Object.hasOwn: "constructor" and "__proto__" are not codes. */
export function codeOption(opts, name, codes) {
    const v = opts[name];
    if (v === undefined) return undefined;
    const n = wholeNumber(v, `--${name}`);
    if (!Object.hasOwn(codes, String(n))) {
        throw usageError(`--${name} must be one of ${Object.entries(codes).map(([k, w]) => `${k} (${w})`).join(', ')} (got ${n})`);
    }
    return n;
}

/** on | off → 1 | 0 (or, with `values`, the pair to map to). */
export function onOffOption(opts, name, values = [1, 0]) {
    const v = opts[name];
    if (v === undefined) return undefined;
    if (v === 'on') return values[0];
    if (v === 'off') return values[1];
    throw usageError(`--${name} must be on or off (got "${String(v).slice(0, 40)}")`);
}

/** The 买样返款 threshold: a whole number from 3 to 10000 (the forms' own rule). */
export function thresholdOption(opts, name) {
    const v = opts[name];
    if (v === undefined) return undefined;
    const n = wholeNumber(v, `--${name}`);
    if (n < THRESHOLD_MIN || n > THRESHOLD_MAX) throw usageError(`--${name} must be a whole number from ${THRESHOLD_MIN} to ${THRESHOLD_MAX} (the page's own check: ≥3, at most 10000)`);
    return n;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading the rules of the targets

/** One row's apply_sample_conf, checked strictly against what every captured row carried; `sell_score` and `sample_type` are optional whole numbers. */
export function confOf(conf, i, what) {
    if (!isObject(conf)) throw mismatch(what, `row ${i} has "apply_sample_conf" as ${kindOf(conf)}, not an object`);
    for (const [key, type] of Object.entries(REQUIRED_CONF)) {
        if (type === 'n') wholeOf(conf[key], what, `row ${i} "apply_sample_conf.${key}"`);
        else flagOf(conf[key], what, `row ${i} "apply_sample_conf.${key}"`);
    }
    for (const key of ['sell_score', 'sample_type']) {
        if (conf[key] !== undefined && conf[key] !== null) wholeOf(conf[key], what, `row ${i} "apply_sample_conf.${key}"`);
    }
    return conf;
}

const statusOf = (row, i, what) => wholeOf(row.status, what, `row ${i} "status"`);

/**
 * ONE request: the main table (the page's own request, view `all`) narrowed by the target product ids — product_info is the page's search box, page 1,
 * 20 rows (50 when more than 20 ids are asked). Every row is checked against the wave-1 row contract and `confOf`; rows of other products are ignored.
 * @returns {{ states: Map<string, object|null>, why: Map<string, string>, notes: string[], answered: number, total: number, ignored: number }}
 *   state: { productId, promotionId, status, conf (a copy of apply_sample_conf), …the conf's keys }
 */
export async function readSampleState(t, ids) {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_TARGETS) throw new RangeError(`readSampleState takes 1 to ${MAX_TARGETS} product ids`);
    const what = '推广管理 商品申样规则';
    const size = ids.length > 20 ? 50 : 20;
    const request = buildRequest({ site: SITE, path: '/pc/api/promotion/getDeliveredProductList', query: VIEWS.all.query(1, size, ids.join(',')) });
    const { list, total } = deliveredPage(await readJson(t, SITE, request, { what }), what);
    checkCounted(list.length, total, what);
    const wanted = new Set(ids);
    const rows = new Map();
    let ignored = 0;
    list.forEach((row, i) => {
        const pid = idOf(row.product_id, what, `row ${i} "product_id"`);
        if (!wanted.has(pid)) { ignored += 1; return; }
        const conf = confOf(row.apply_sample_conf, i, what);
        const state = { ...conf, productId: pid, promotionId: idOf(row.promotion_id, what, `row ${i} "promotion_id"`), status: statusOf(row, i, what), conf: { ...conf } };
        const seen = rows.get(pid) ?? [];
        seen.push(state);
        rows.set(pid, seen);
    });
    const states = new Map();
    const why = new Map();
    for (const id of ids) {
        const seen = rows.get(id) ?? [];
        if (seen.length === 1) {
            states.set(id, seen[0]);
        } else if (seen.length > 1) {
            // Not settled: nothing is sent for it and it is not claimed absent.
            why.set(id, `${seen.length} rows carry product ${id}: which promotion is meant cannot be told; nothing would be sent for it`);
        } else if (total <= list.length) {
            // The answer holds every row of the search and none is this product's: proven absent.
            states.set(id, null);
            why.set(id, `no row for product ${id} in the promotion table (the product has no promotion here, or the search did not return it); nothing would be sent for it`);
        } else {
            why.set(id, `no row for product ${id} in the answer, and the answer reports a total of ${total} for ${ids.length} product id(s) asked: the product_info filter may not have been applied, and this tool reads no further pages; nothing would be sent for it`);
        }
    }
    const notes = total > ids.length ? [`the answer reports a total of ${total} for ${ids.length} product id(s) asked: the product_info filter may not have been applied, and this tool reads no further pages`] : [];
    return { states, why, notes, answered: list.length, total, ignored };
}

/** A canonical text of some rule fields of a state: "apply_style=2 sale_30_day=7". */
export const ruleText = (state, fields) => fields.map((f) => `${f}=${state[f] === undefined ? 'absent' : state[f]}`).join(' ');

/** Every rule of a state, in words, for the preview. */
export function describeRules(state) {
    const w = (codes, code) => (Object.hasOwn(codes, String(code)) ? codes[String(code)] : `code ${code}`);
    return `免费申样 ${state.apply_style === APPLY_STYLE.Free ? '开启' : state.apply_style === APPLY_STYLE.NotSupport ? '关闭' : `code ${state.apply_style}`}`
        + (state.apply_style === APPLY_STYLE.Free
            ? `（30日销售额 ${w(SALE_30_DAY, state.sale_30_day)}，口碑分 ${state.sell_score === undefined ? '—' : w(SELL_SCORE, state.sell_score)}，粉丝 ${w(FANS_NUM, state.fans_num)}，等级 ${w(LEVEL, state.level)}，${w(AUDIT_RETURN, state.default_sus_audit)}，高潜达人免审 ${w(HIGH_POTENTIAL, state.high_potential_kol)}）`
            : '')
        + `；买样返款 ${state.buy_style === BUY_STYLE.Buy ? `开启（达人结算订单 ≥ ${state.buy_volume_limit} 单）` : state.buy_style === BUY_STYLE.NotSupport ? '关闭' : `code ${state.buy_style}`}`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The request and its answer

/** The whole body: product ids joined with ",", one conf per product in the same order. */
export function configureBody(items) {
    return { product_ids: items.map((x) => x.state.productId).join(','), product_sample_conf: items.map((x) => x.conf) };
}

/** The request a command sends: the page's client POSTs JSON. Pure. */
export const configureRequest = (items) => postJson(PATH, configureBody(items));

/**
 * What the endpoint answers, as the page reads it: data.fail_count (a count of products that failed) and data.fail_info (the platform's words; the page shows
 * the first). Neither names a product. With one product in the request a failure can only be that product's, so it is attributed; with several it is an error
 * nobody owns (every target is then INDETERMINATE and the read-back decides).
 */
export function parseConfigure(data, o) {
    const anomalies = answerAnomalies(o.envelope, data, ['fail_count', 'fail_info']);
    let normalized = {};
    const count = data?.fail_count;
    const info = data?.fail_info;
    let words = [];
    if (info !== undefined && info !== null) {
        if (!Array.isArray(info) || info.some((w) => typeof w !== 'string')) anomalies.push('data.fail_info is present but is not a list of texts');
        else words = info;
    }
    if (count !== undefined && count !== null && (!Number.isInteger(count) || count < 0)) anomalies.push('data.fail_count is present but is not a count (a whole number, 0 or more)');
    else if (Number.isInteger(count) && count > 0) {
        const said = words.find((w) => w.trim() !== '') ?? '';
        const only = o.expectedIds.length === 1 ? String(o.expectedIds[0]) : null;
        normalized = {
            errorCount: count,
            errorDetails: only !== null && count === 1
                ? [{ [o.idKind]: only, msg: said }]
                : Array.from({ length: count }, (_, i) => ({ msg: words[i] ?? said })),
        };
    } else if (words.length > 0) {
        anomalies.push('data.fail_info carries words but data.fail_count says none failed');
    }
    return finishParse(normalized, o, anomalies);
}

// ---------------------------------------------------------------------------------------------------------------------
// The run

/** What every sample-rule command says about outcomes and evidence. */
export const RULES_NOTE = `The request is what the page's own front-end code builds (evidence grade B); it has not been confirmed on the wire and no write of it has ever been sent.
The read-back is the 推广管理 main table's row of the product (captured, non-empty). A product whose row does not show the requested rules afterwards is
ACCEPTED_UNVERIFIED, never a success. The platform's answer names no product; with several products in one request an error it reports is nobody's, so
every target is then read back before it is judged.`;

/** What a sample-rule write says about its way back: no restore agreement (a whole set of rules does not fit one value), but the old rules are in `previous`. */
export const PREVIOUS_NOTE = 'sample rules: there is no restore agreement (a whole set of rules does not fit one value), but `previous` in this result holds what each product read before: '
    + 'run the command again with those values to write them back';
/**
 * The same for the 免费申样 rule, which has a part `previous` cannot hold: 带货口碑分 (sell_score) is on no row of the main table, so it is neither read nor in `previous`. Writing the old
 * rules back is therefore NOT complete for a product that has 免费申样 on: the command is blocked there until --sell-score is stated, and what the platform held before is not known.
 */
export const FREE_PREVIOUS_NOTE = `${PREVIOUS_NOTE}, EXCEPT 带货口碑分 (sell_score): no row of the main table carries it, so it is not in \`previous\` and cannot be written back from it — a write-back of a product that `
    + 'has 免费申样 on must state --sell-score itself (the command is blocked without it), and the value the platform held before is not known, so it cannot be restored';

/**
 * Run a sample-rule write. `spec`: command; targets (product ids); requestedFields (the conf keys this command sets, the same for every product — what the
 * read-back compares); change(state) → { conf (the whole conf to send for that product), blocked ([reasons]), said ([what the write sends that the caller did not
 * ask for and the read-back cannot show — printed in the preview and in the result]) }, pure. `previousNote`: the result's note about the way back, when the command's is not PREVIOUS_NOTE.
 */
export async function runSampleRules(spec, opts, ctx) {
    const others = RULE_FIELDS.filter((f) => !spec.requestedFields.includes(f));
    const disclosed = new Set();
    return runCoopWrite({
        command: spec.command, endpointName: 'apply_sample_pc_api/merchant/configure', idKind: 'product_id', targets: spec.targets, maxTargets: MAX_TARGETS,
        restorable: false, // no scalar value can carry a whole rule set back: what each product read before is in `previous` of the result
        read: (t, ids) => readSampleState(t, ids),
        evaluate: (state) => {
            const c = spec.change(state);
            for (const w of c.said ?? []) disclosed.add(w);
            const said = `${describeRules(state)}${state.status === 2 ? '' : `; the product's promotion status is ${state.status}`}${c.blocked.length === 0 && c.said?.length ? `; ${c.said.join('; ')}` : ''}`;
            return {
                current: ruleText(state, spec.requestedFields),
                desired: ruleText(c.conf, spec.requestedFields),
                // A block is never overruled by "already at the requested value": a blocked target is refused, and its preview says why.
                noChange: c.blocked.length === 0 && spec.requestedFields.every((f) => state[f] === c.conf[f]),
                blocked: c.blocked,
                previewDetail: c.blocked.length ? `blocked (${c.blocked.join('; ')}); nothing would be sent for it. ${said}` : said,
                watched: Object.fromEntries([...others, ...EXPECT_FIELDS].map((f) => [f, state[f]])),
            };
        },
        request: (accepted) => configureRequest(accepted.map(({ state }) => ({ state, conf: spec.change(state).conf }))),
        parse: parseConfigure,
        readValue: (state) => ruleText(state, spec.requestedFields),
        watchFields: others,
        expectFields: EXPECT_FIELDS,
        notesFor: (run) => (run.platformWrites > 0 ? [spec.previousNote ?? PREVIOUS_NOTE, ...disclosed] : []),
        extra: (read) => ({
            lookup: { via: 'GET /pc/api/promotion/getDeliveredProductList (product_info)', asked: spec.targets.length, rowsAnswered: read.answered, otherRowsIgnored: read.ignored, ...(read.notes.length ? { note: read.notes[0] } : {}) },
            previous: Object.fromEntries(spec.targets.filter((x) => read.states.get(x.id)).map((x) => [x.id, Object.fromEntries(RULE_FIELDS.map((f) => [f, read.states.get(x.id)[f]]))])),
        }),
    }, opts, ctx);
}

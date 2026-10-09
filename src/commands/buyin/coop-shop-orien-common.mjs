// Shared pieces of the 百应 全店定向合作 (shop-wide directed cooperation) writes — BY-03.05 / .06 / .08: `buyin coop-shop-orien-status` (开启 / 关闭定向合作), `buyin coop-shop-orien-delete` (删除定向合作)
// and `buyin coop-shop-orien-cos-ratio` (改佣金率), and the read `buyin shop-orien-plans` (the list they act on and read back). This file is a helper module: it has no `run` and is registered
// nowhere. Nothing here sends anything by itself; a command does, through write-plan.mjs (one send, never retried, an independent read-back after it). The requests are built and the answers read
// the way coop-common.mjs does (evidence grade B: the requests as the page's OWN front-end code builds them, read offline in the local bundle store on 2026-09-30; none of these writes has been
// captured on the wire and none has ever been sent — and NOT ONE request of this family has been captured, the read included: the captured 推广管理 page showed only its default tab).
// Every CITE line is a slice of the bundle store (file, offset within 400 characters, at most 300 characters).
//
// THE PAGE: 推广管理 (/dashboard/product/promote-manage), its third tab 全店定向合作 (the tab is opened by ?tab=exclusive and only shops that have the entry see it): the creators the shop has a
// shop-wide directed cooperation with — one creator, one commission for the shop's products, open or ended. (The 定向计划 page of the activity menu says this older shop-level kind "has been fully
// switched to the new 联盟推广" and points here; the product-level 定向计划 of that page are `plan-targeting-*`, another list and another family.)
// CITE 7310_2f2769a705.js @11937 text:"\u5168\u5E97\u5B9A\u5411\u5408\u4F5C",key:a.EXCLUSIVE}],b=[{icon:(0,i.XO)(E.DELIVERED_ICON_ACTIVE),text:"\u5DF2\u63A8\u5E7F\u5546\u54C1",key:a.DELIVERED},
// CITE 5136_a603eb6d8a.js @99618 isForceNew:Q}=(0,y.ZP)(!0),{isImmediateSmallshop:J,loading:$}=(0,w.B)(),ee=(0,B.Z)(),[ei,en]=(0,d.useState)([]),[et,eo]=(0,d.useState)(!1),[ea,el]=(0,d.useState)("exclusive"===n?x.jT.EXCLUSIVE:"2"===n||i?x.jT.UNDELIVERED:x.jT.DELIVERED);(0,d.useEffect)(()=>{try{var e={[x.jT.DELIVERED]:"shop_prom_man
// CITE 1598_ba00bc86b5.js @242658 eo={[P.jT.DELIVERED]:c.buyin_plan_api_serviceClient.GetDeliveredProductList,[P.jT.UNDELIVERED]:c.buyin_plan_api_serviceClient.GetProductsForPmt,[P.jT.EXCLUSIVE]:j.RU},ea="show_low_cos_batch_drawer",er="qianchuan_batch_set_double_rate_with_products",es=()=>{var{action:e,qianchuan_product_id
//
// ---- THE LIST (the read and the read-back) ----
// The table asks the v1 orientation client for its rows: GET /api/orien/getOrienPlanList with `params`; the same code asks the other two tabs' lists, and it reads the answer as `{ data, total }` — the
// rows are `data` itself and `total` sits beside it. The tab's own filter state is { app_id: 0, plan_type: 1, user_id: "" } (plan_type 1 is SHOP_ORIEN_PLAN, the shop-wide kind; the creator platform
// 0 is "all", the search box is the creator's UID); the request adds the page and its size (20 to a page, sent twice, as pageSize and page_size) in front of the filters and three constant filters
// after them; a value that is undefined is not sent. So the query is: page, pageSize, page_size, app_id=0, plan_type=1, user_id= (empty), re_open_filter=0, traction_benefit_filter=0,
// rights_status_filter=0 (status and price_level_filter are undefined for this tab):
// CITE 1598_ba00bc86b5.js @83271 function a(e){return(0,n.U2)("".concat(l.pB2,"/api/orien/getOrienPlanList"),{params:e}).then(n.DB)}function r(e){return(0,n.v_)("".concat(l.pB2,"/api/orien/updateOrienPlanStatus"),e).then(n.DB)}function s(e){return(0,n.v_)("".concat(l.pB2,"/api/orien/delOrienPlan"),e).then(n.DB)}function d
// CITE 1598_ba00bc86b5.js @349282 [m.jT.EXCLUSIVE]:{app_id:0,plan_type:1,user_id:""}},B={[m.jT.DELIVERED]:{product_info:(0,g.ZP)().productId||"",union_info:(0,g.ZP)().productId?{product_info:(0,g.ZP)().productId||"",uid:""}:void 0,pri
// CITE 1598_ba00bc86b5.js @246236 u=(0,o._)((0,l._)({page:e,pageSize:i,page_size:i},r),{status:s[0],re_open_filter:0,traction_benefit_filter:null!==(p=_[0])&&void 0!==p?p:0,rights_status_filter:null!==(m=_[1])&&void 0!==m?m:0,price_level_filter:-1===e4.price_level_filter?void 0:e4.price_level_filter});if(eH([]),6===s[0]&&[0,1,2].inc
// CITE 1598_ba00bc86b5.js @246643 f=eo[ey].bind(c.buyin_plan_api_serviceClient),{data:b,total:y}=yield f(u);if(null==ej?void 0:ej.current){if(ey===P.jT.UNDELIVERED&&0===y){eO(!1),null==ep||ep(P.jT.DELIVERED),eP({page:e,pageSize:i,tota
// WHAT A ROW CARRIES that the table reads (page code only: NO row has ever been seen): `user_name`, `user_logo`, `user_id_str` (the creator's UID as a text — the row also has a numeric `user_id`, which
// is the table's row key and can exceed 2^53, so it is never read here), `app_id` (1128 抖音, 13 头条, 1112 火山), `cos_ratio` (the daily commission, shown as `cos_ratio ?? 0` %), `cos_ratio_ad` (the
// commission for ad-promoted sales: -1 says the row has none, else shown as 投广), `open_status` (the 策略状态 column: truthy 「生效中」, else 「已结束」) and `low_cos_limit`; the row's own `id` is
// what the row's operations send:
// CITE 4318_d53e11fdac.js @252732 eS={title:"\u8FBE\u4EBAUID",dataIndex:"user_id_str",render:e=>null!=e?e:"-"},eA={title:"\u8FBE\u4EBA\u6E20\u9053",render:(e,i)=>{switch(i.app_id){case 1128:return"\u6296\u97F3";case 13:return"\u5934\u
// CITE 4318_d53e11fdac.js @254458 ez={title:"\u7B56\u7565\u72B6\u6001",render:(e,i)=>{var{is_low_cos_strategy:o}=i,t=i.open_status?{type:"success",text:"\u751F\u6548\u4E2D"}:{type:"error",text:"\u5DF2\u7ED3\u675F"};return(0,r.jsxs)(r.Fragment,{children:[(0,r.jsx)(u.Z,{status:t.type}),(0,r.jsx)("span",{style:{marginLeft:"-4px"},child
// CITE 4318_d53e11fdac.js @256333 eB={[j.jT.DELIVERED]:"product_id",[j.jT.UNDELIVERED]:"product_id",[j.jT.EXCLUSIVE]:"user_id"},eQ=(e,i)=>i?e.map(e=>"cos_ratio_range"===e.key?ex:e):e.map(e=>(null==e?void 0:e.key)==="cos_info"?ep:e),eW
//
// ---- THE THREE WRITES ----
// The row's operations call the older hand-written client of the same module. Its calls carry NO JSON header (unlike addOrienPlanShop beside them, which adds creators and is not covered), so
// the axios helper writes the body with qs.stringify: an application/x-www-form-urlencoded body, flat key=value pairs in the order the page writes them (coop-common.mjs postForm). plan_type is
// 1, SHOP_ORIEN_PLAN:
// CITE 9449_83e7062a78.js @5918 SHOP_ORIEN_PLAN=1]="SHOP_ORIEN_PLAN",l[l.GOODS_ORIEN_PLAN=2]="GOODS_ORIEN_PLAN",l);var d=((a={})[a.CLOSE=3]="CLOSE",a[a.OPEN=2]="OPEN",a[a.PLATFORM=6]="PLATFORM",a[a.DELETE=99]="DELETE",a),c={MERCHANT
// 开启 / 关闭定向合作: the row's button reads 开启 when open_status is 0 and 关闭 otherwise; it asks 「开启定向合作」 / 「关闭定向合作」 (「开启操作将立即生效,开启后达人将享受该佣金率。」 /
// 「关闭操作将立即生效,关闭后达人将不再享受该佣金率。」: it takes effect at once, and afterwards the creator no longer gets the commission) and sends { id, plan_type: 1, status: 1 - open_status }
// (status 1 opens, 0 closes); the page reads nothing from the answer:
// CITE 1598_ba00bc86b5.js @334652 case B.tw.CHANGE_COOPERATE:var{open_status:M,id:L}=a;_.ZP.warning({title:0===M?"\u5F00\u542F\u5B9A\u5411\u5408\u4F5C":"\u5173\u95ED\u5B9A\u5411\u5408\u4F5C",autoFocusButton:null,content:0===M?"\u5F00\u542F\u64CD\u4F5C\u5C06\u7ACB\u5373\u751F\u6548,\u5F00\u542F\u540E\u8FBE\u4EBA\u5C06\u4EAB\u53D7\u8B
// CITE 4318_d53e11fdac.js @254809 eO={title:"\u64CD\u4F5C",key:"exclusive_operate",fixed:"right",width:108,render:(e,i)=>(0,r.jsxs)(s.Z,{size:12,children:[(0,r.jsx)(a.Z,{type:"link",onClick:()=>{var e;return null===(e=i.eventHandler)||void 0===e?void 0:e.call(i,b.tw.CHANGE_COOPERATE,i)},children:0===i.open_status?"\u5F00\u542F":"\u5
// 删除定向合作: the button is disabled while the cooperation is open (「生效中定向合作达人不支持删除」), so only an ended one can be deleted; the page asks 「确认删除定向合作？」 — 「删除后将无法查看该达人的
// 全店定向合作记录」 (afterwards the shop can no longer see the creator's shop-wide cooperation record) — and sends { id, plan_type: 1 }:
// CITE 4318_d53e11fdac.js @255161 "\u751F\u6548\u4E2D\u5B9A\u5411\u5408\u4F5C\u8FBE\u4EBA\u4E0D\u652F\u6301\u5220\u9664":"",children:(0,r.jsx)(a.Z,{type:"link",onClick:()=>{var e;return null===(e=i.eventHandler)||void 0===e?void 0:e.call(i,b.tw.DELETE_COOPERATE,i)},disabled:1===i.open_status,c
// CITE 1598_ba00bc86b5.js @335305 case B.tw.DELETE_COOPERATE:_.ZP.warning({title:"\u786E\u8BA4\u5220\u9664\u5B9A\u5411\u5408\u4F5C\uFF1F",autoFocusButton:null,content:"\u5220\u9664\u540E\u5C06\u65E0\u6CD5\u67E5\u770B\u8BE5\u8FBE\u4EBA\u7684\u5168\u5E97\u5B9A\u5411\u5408\u4F5C\u8BB0\u5F55",onOk:()=>(0,p.xP)({id:a.id,plan_type:1}).the
// 改佣金率: the edit icon beside the commission is shown only while the cooperation is open; for a row that has an ad commission the editor asks for both, else for the daily one only. The page's test is
// `-1 !== cos_ratio_ad` (the column, at @252900) and the same for the editor's kind (`3 === all_cos_ratio_type`): ONLY -1 says "none", so a row that carries no cos_ratio_ad (or null) counts as having one,
// shown as 投广 0%; this file reads it exactly so (`hasAd`), and does not take a missing value for "none": it sends { id, cos_ratio, [cos_ratio_ad], plan_type: 1 } and counts the answer a success when its `code` is 0 (its toast: 操作成功):
// CITE 4318_d53e11fdac.js @253494 i.open_status?(0,r.jsx)("img",{style:{cursor:"pointer"},className:"hover_display__align_right",src:globalThis.xssNamespace.buyin_shop.filterUrl((0,v.XO)(j.mV.EDIT_ICON),null,{logType:"js.href/src",mode:"black",reportOnly:!1}),onClick:()=>{var e;return null===(
// CITE 1598_ba00bc86b5.js @328604 handleSure:(i,t)=>{var n,a,s,d,_;if(et===E.jT.EXCLUSIVE){(null==en?void 0:null===(s=en.data)||void 0===s?void 0:s.id)&&(0,p.AX)((0,o._)((0,l._)({id:null==en?void 0:null===(d=en.data)||void 0===d?void 0:d.id,cos_ratio:t},3===i.all_cos_ratio_type?{cos_ratio_ad:Number(i.ladder_cos_ratio||0)}:{}),{plan_
//
// WHAT IS NOT KNOWN: the answers (the page reads nothing of the three writes but success), the list's real shape, whether `id` is a number or a text, and the range the editor allows for a
// commission (it is given the row's low_cos_limit as its lower limit; the page's own creation flow says 0% to 80%, whole numbers, which is all this file checks). Adding creators to this list
// (addOrienPlanShop: a UID or a phone number and a SMS code) invites a named creator and is outward: not covered.
//
// THE READ-BACK is this list again, read page after page (20 to a page, as the table does) until its total. A page must hold exactly the rows its place in the total calls for, the total must not
// change from page to page and no row may come twice; only a complete, stable read proves that a row is not there (a deleted cooperation), exactly as coop-crm-author-common.mjs reads the
// creator library.

import { usageError } from '../../errors.mjs';
import { positiveInt } from '../../args.mjs';
import { readJson, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITE, answerAnomalies, finishParse, idOf, isObject, kindOf, mismatch, postForm, textOf, wholeOf } from './coop-common.mjs';

export const PATHS = Object.freeze({
    list: '/api/orien/getOrienPlanList', status: '/api/orien/updateOrienPlanStatus', del: '/api/orien/delOrienPlan', cos: '/api/orien/setOrienPlanCosRatio',
});
/** plan_type 1: SHOP_ORIEN_PLAN, the shop-wide kind (2 is GOODS_ORIEN_PLAN, the product-level kind: not this file's). */
export const PLAN_TYPE = 1;
/** The table's page size. */
export const PAGE_SIZE = 20;
export const DEFAULT_MAX_PAGES = 30;
export const MAX_PAGES_LIMIT = 200;
/** The editor's range for a commission: whole numbers from 0 to 80 (the page's own creation flow states it; the platform decides beyond that). */
export const COS_RATIO_MAX = 80;
export const STATES = Object.freeze({ 1: 'open', 0: 'closed' });
export const STATE_WORDS = Object.freeze(['open', 'closed']);
export const PLATFORM_NAMES = Object.freeze({ 1128: '抖音', 13: '头条', 1112: '火山' });
/** The page's name of a creator platform code, or null for a code the page's column does not name (Object.hasOwn: never a member of Object.prototype). */
export const platformName = (appId) => (Object.hasOwn(PLATFORM_NAMES, appId) ? PLATFORM_NAMES[appId] : null);

// ---------------------------------------------------------------------------------------------------------------------
// Requests

/** GET getOrienPlanList — the tab's own request (see above). Pure. */
export const listRequest = (page) => buildRequest({
    site: SITE, path: PATHS.list,
    query: { page: String(page), pageSize: String(PAGE_SIZE), page_size: String(PAGE_SIZE), app_id: '0', plan_type: String(PLAN_TYPE), user_id: '', re_open_filter: '0', traction_benefit_filter: '0', rights_status_filter: '0' },
});
/** POST updateOrienPlanStatus: { id, plan_type, status } as a form; status 1 opens, 0 closes. Pure. */
export const statusRequest = (rawId, status) => postForm(PATHS.status, { id: rawId, plan_type: PLAN_TYPE, status });
/** POST delOrienPlan: { id, plan_type } as a form. Pure. */
export const deleteRequest = (rawId) => postForm(PATHS.del, { id: rawId, plan_type: PLAN_TYPE });
/** POST setOrienPlanCosRatio: { id, cos_ratio, [cos_ratio_ad], plan_type } as a form. Pure. */
export const cosRatioRequest = (rawId, cosRatio, cosRatioAd) => postForm(PATHS.cos, { id: rawId, cos_ratio: cosRatio, ...(cosRatioAd === null ? {} : { cos_ratio_ad: cosRatioAd }), plan_type: PLAN_TYPE });

// ---------------------------------------------------------------------------------------------------------------------
// Options

/** --max-pages: how many pages of the list a read may take. */
export function maxPagesOption(opts) {
    const n = positiveInt(opts, 'max-pages', DEFAULT_MAX_PAGES);
    if (n > MAX_PAGES_LIMIT) throw usageError(`--max-pages is at most ${MAX_PAGES_LIMIT}`);
    return n;
}
export const PAGING_OPTIONS = { 'max-pages': { type: 'string' } };
export const PAGING_HELP = `  --max-pages <n>      pages of the list (${PAGE_SIZE} rows a page) a read may take to find the row (default ${DEFAULT_MAX_PAGES}, at most ${MAX_PAGES_LIMIT}); a row not found within them is not claimed absent`;

/** A commission from the command line or an agreement: a whole number of 0 to 80, digits only (no sign, no decimals, no spaces, no leading zero: "007" and "7" are not two spellings of one commission). */
export function cosRatioValue(raw, where) {
    const text = typeof raw === 'number' ? (Number.isInteger(raw) ? String(raw) : '') : raw;
    if (typeof text !== 'string' || !/^(0|[1-9]\d{0,2})$/.test(text)) throw usageError(`${where} must be a whole number of 0 to ${COS_RATIO_MAX} (digits only, no leading zero)`);
    const n = Number(text);
    if (n > COS_RATIO_MAX) throw usageError(`${where} must be a whole number of 0 to ${COS_RATIO_MAX} (got ${n})`);
    return n;
}

// ---------------------------------------------------------------------------------------------------------------------
// The list's answer

/**
 * One page of the list, checked against the shape the page's code reads: { rows, total }. The answer must carry `data` (a list of rows with an `id`) and `total` (a count that covers the rows);
 * the page must hold exactly the rows its place in the total calls for (a platform that caps the page would hide rows).
 */
export function planPage(json, what, { page }) {
    const rows = rowsField(json, 'data', what, { id: 'id' });
    if (new Set(rows.map((r) => String(r.id))).size !== rows.length) throw mismatch(what, 'the page lists the same id twice');
    const total = totalField(json, 'total', what);
    if (rows.length > total) throw mismatch(what, `the answer holds ${rows.length} rows but reports a total of ${total}`);
    const expected = Math.max(0, Math.min(PAGE_SIZE, total - (page - 1) * PAGE_SIZE));
    if (rows.length !== expected) throw mismatch(what, `the page holds ${rows.length} rows, but page ${page} of ${total} at ${PAGE_SIZE} a page should hold ${expected}`);
    return { rows, total };
}

/** A commission the row shows: a number (a whole number as a JSON number, or a text of digits), or absent. */
function commission(v, what, where) {
    if (v === undefined || v === null) return null;
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v === 'string' && /^-?\d{1,6}$/.test(v)) return Number(v);
    throw mismatch(what, `${where} is ${kindOf(v)}, not a number`);
}

/**
 * One row, read as far as the page's code reads it: the row's id (as the platform sent it, for the request), the state (open_status 1 / 0), the creator's UID text, the platform code and the
 * commissions. Never the creator's name, logo or numeric user_id. `cosRatioAd` is null when the row has no ad commission (the page's -1, or none). `word` is the state as these commands say it.
 */
export function planRow(raw, what, where) {
    if (!isObject(raw)) throw mismatch(what, `${where} is ${kindOf(raw)}, not an object`);
    const id = idOf(raw.id, what, `${where} "id"`);
    const openStatus = wholeOf(raw.open_status, what, `${where} "open_status"`);
    const cosRatio = commission(raw.cos_ratio, what, `${where} "cos_ratio"`);
    const ad = commission(raw.cos_ratio_ad, what, `${where} "cos_ratio_ad"`);
    const uid = raw.user_id_str === undefined || raw.user_id_str === null ? null : textOf(raw.user_id_str, what, `${where} "user_id_str"`);
    const appId = raw.app_id === undefined || raw.app_id === null ? null : wholeOf(raw.app_id, what, `${where} "app_id"`);
    const low = commission(raw.low_cos_limit, what, `${where} "low_cos_limit"`);
    return {
        id, rawId: raw.id, openStatus, word: Object.hasOwn(STATES, openStatus) ? STATES[openStatus] : `open_status-${openStatus}`, cosRatio, cosRatioAd: ad === null || ad === -1 ? null : ad,
        // the page's own test: `-1 !== cos_ratio_ad` — only -1 is "no ad commission"; a missing or null value is "has one" (whose number the row does not give: cosRatioAd null)
        hasAd: ad !== -1,
        userIdStr: uid, appId, lowCosLimit: low, raw,
    };
}

/**
 * The commissions as the one text a preview prints and an approval quotes: `30`, or `30/40` for a row with an ad commission; `(unknown)` when the row carries no daily commission and
 * `(30/unknown)` when it has an ad commission it gives no number for (in parentheses: not a value a restore could write).
 */
export const cosText = (s) => (s.cosRatio === null ? '(unknown)' : !s.hasAd ? String(s.cosRatio) : s.cosRatioAd === null ? `(${s.cosRatio}/unknown)` : `${s.cosRatio}/${s.cosRatioAd}`);

/**
 * Read the list page after page; with `untilFound` it stops as soon as every wanted id has been seen. `complete`: every row of the total was read, the total never changed and no id came twice —
 * only then is an id that was not seen absent.
 * @returns {{ rows: Map<string, object>, total: number|null, pages: number, complete: boolean, stable: boolean, problems: string[] }}
 */
export async function scanPlans(t, wanted, { maxPages, what, untilFound = true }) {
    const rows = new Map();
    const problems = [];
    let total = null;
    let pages = 0;
    let readRows = 0;
    let stable = true;
    let reachedEnd = false;
    for (let page = 1; page <= maxPages; page += 1) {
        const label = `${what} page ${page}`;
        const answer = planPage(await readJson(t, SITE, listRequest(page), { what: label }), label, { page });
        pages = page;
        if (total !== null && answer.total !== total) { stable = false; problems.push(`the total changed from ${total} to ${answer.total} while the list was read`); }
        total = answer.total;
        answer.rows.forEach((raw, i) => {
            const row = planRow(raw, label, `row ${i}`);
            if (rows.has(row.id)) { stable = false; problems.push(`row ${row.id} came on two pages`); return; }
            rows.set(row.id, row);
        });
        readRows += answer.rows.length;
        if (readRows >= total) { reachedEnd = true; break; }
        if (untilFound && [...wanted].every((id) => rows.has(id))) break;
    }
    return { rows, total, pages, complete: reachedEnd && stable && rows.size === total, stable, problems };
}

/**
 * The states of the target rows for a write, as runCoopWrite's read wants them: a row, null when the row is absent (proven by a complete, stable read), or left OUT when the read could not
 * settle it (`why` says so). `scan` is the read itself.
 */
export async function readPlanStates(t, asked, { maxPages, phase }) {
    const scan = await scanPlans(t, new Set(asked), { maxPages, what: `全店定向合作 (${phase})` });
    const states = new Map();
    const why = new Map();
    for (const id of asked) {
        const row = scan.rows.get(id);
        if (row) states.set(id, row);
        else if (scan.complete) { states.set(id, null); why.set(id, `cooperation ${id} is not in the 全店定向合作 list (all ${scan.pages} page(s) were read, ${scan.total} rows); nothing would be sent for it`); }
        else if (!scan.stable) why.set(id, `cooperation ${id} was not found, and the list changed while it was read (${scan.problems[0]}): it cannot be told whether it is there; nothing would be sent for it`);
        else why.set(id, `cooperation ${id} was not found in the first ${scan.pages} page(s) of the 全店定向合作 list (total ${scan.total}): raise --max-pages; nothing would be sent for it`);
    }
    const notes = [`全店定向合作 list: ${scan.pages} page(s) of ${PAGE_SIZE} read, total ${scan.total}${scan.complete ? '' : scan.stable ? ' (stopped before the end)' : ' (UNSTABLE: it changed while it was read)'}`];
    return { states, why, notes, scan };
}

/** A row as one line for the preview: the id, the creator's UID text, the platform, the state and the commission (never a name or a logo). */
export const describePlan = (s) => `cooperation ${s.id} with creator ${s.userIdStr ?? 'unknown'} (${s.appId === null ? 'platform unknown' : (platformName(s.appId) ?? `platform ${s.appId}`)}): ${s.word}; commission ${cosText(s)}%`;

// ---------------------------------------------------------------------------------------------------------------------
// Answers

/**
 * What the three writes answer, as the page reads it: the envelope's success and nothing else (the commission editor tests `code` 0, the other two only that the call did not fail). A
 * failure-looking part nobody can read is an anomaly: the target is then INDETERMINATE and the read-back decides.
 */
export function parseShopOrien(data, o) {
    return finishParse({}, o, answerAnomalies(o.envelope, data, []));
}

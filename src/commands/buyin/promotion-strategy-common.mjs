// Shared pieces of the 百应 STRATEGY writes (`promotion-strategy-close`, `-recover`, `-delete`) and their read (`promotion-strategy-state`): the commission strategies of ONE
// promoted product, as the 推广管理 page's strategy drawer (已推广商品 › 查看 › 策略) lists and changes them. Function BY-04.12 / BY-04.14. This file is a helper module: it has
// no `run` and is registered nowhere. Nothing here sends anything by itself; the commands do, through write-plan.mjs.
//
// EVIDENCE GRADE B FOR THE REQUESTS, NONE FOR THE ANSWERS. The requests are what the drawer's own front-end code builds (bundle store, read offline 2026-09-30); the drawer has
// never been opened while a capture ran, so NO ANSWER OF ITS LIST HAS BEEN SEEN. Everything below about a strategy row is what the drawer's code READS from a row — a row
// contract derived from code, not from an answer — and every row the platform sends is checked against it strictly (a missing or retyped part is SCHEMA_MISMATCH, never a
// default), so a row that is not what the code says fails loudly at the first real read instead of being misjudged. The evidence request that closes this gap is a read-only
// one: `buyin promotion-strategies --id <a test product>` prints the row shapes (field names and value types) without values.
//
// THE LIST (GET /pc/api/strategy/getStrategyList, the drawer's own request: page, status 0, product_id, pageSize 50 — promotion-strategies.mjs cites it) answers { data: [rows],
// total }: the drawer destructures `{data:a=[],total:r}` and keeps the rows in `operations`-carrying objects. What the drawer's code reads from a row:
//   strategy_id       the id the row actions send (`Array.isArray(i)?i.join(","):i.strategy_id`)
//   status            1 生效中, 2 已结束, 3 已失效, 4 待生效 (the page's map D); the edit is disabled from status 2 on
//   valid_kol_range   the kind: 1 全部达人, 2 指定达人, 3 条件圈选达人 (the page's map O; the code also tests 4)
//   operations        [{ type, is_grey, hover, extra_tip }] — WHAT THE PLATFORM OFFERS on the row: the action column renders exactly these, an entry with is_grey true is shown
//                     disabled; the batch actions are enabled only when EVERY selected row has the operation and it is not grey
//   is_del_next_day   true renders the tag 次日0点移除 (removal scheduled)
//   cos_ratio         { cos_ratio_type, cos_ratio, ladder_cos_ratio }; start_time, end_time (a year of 3000 is 长期有效); source (6 is a seckill strategy)
// CITE 1598_ba00bc86b5.js @363262 P={CLOSE:1,RECOVER_PROMOTE:2,EDIT_STRATEGY:3,COPY:4,DELETE:5,DELETE_DAREN:6,CANCEL_DELETE:7,OLD_EXCLUSIVE_VIEW:96,DETAIL:97,EDIT_RATIO:98,VIEW_COOP_DAREN:99,DAREN_CONNECTION:100,BATCH_EDIT_COS_RATIO:101}
// CITE 1598_ba00bc86b5.js @363796 D={1:{text:"生效中",status:"success"},2:{text:"已结束",status:"default"},3:{text:"已失效",status:"default"},4:{text:"待生效",status:"warning"}},B={1:"1天内结束",2:"3天内结束",3:"7天内结束"},O={1:"全部达人",2:"指定达人",3:"条件圈选达人"},A
// CITE 1598_ba00bc86b5.js @376071 is_del_next_day:_,promotion_limit:p,promotion_limit_hover:m,start_time:h}=i,v=h&&r()().isBefore(r()(h));return(0,o.jsxs)(o.Fragment,{children:[(0,o.jsxs)("div",{className:"lh-20",children:[(0,o.jsx)(u
// CITE 1598_ba00bc86b5.js @424362 GetStrategyList((0,o._)((0,l._)({page:t,status:0,product_id:$,pageSize:n},(0,s.pickBy)(eo,e=>!!e)),{valid_kol_filters:Array.isArray(eo.valid_kol_filters)?eo.valid_kol_filters.join(","):eo.valid_kol_filters,cos_type:(null!==(e=eo.cos_type)&
//
// THE ACTIONS the drawer offers on a row and the requests behind them (promotion-write-common.mjs builds them, each with its citation):
//   关闭 / 批量关闭   POST /pc/api/strategy/close    { strategy_ids: "a,b" }  the answer's data.error_infos lists the strategies that FAILED
//   恢复推广          POST /pc/api/strategy/recover  { strategy_id }           one strategy, the answer is not read
//   删除 / 批量删除   POST /pc/api/strategy/del      { strategy_ids: "a,b" }  the answer's data.error_infos lists the strategies that FAILED
// CITE 1598_ba00bc86b5.js @418501 case N.ON.CLOSE:var p,m=Array.isArray(i)||1!==i.valid_kol_range?{type:"warning",title:"确认关闭展示策略？",showCancel:!0,width:560,content:(0,a.jsxs)("div",{children:[Array.isArray(i)||6!==i.source?null:(0,a.j
// CITE 1598_ba00bc86b5.js @419959 StrategyClose({strategy_ids:t});(null==i?void 0:null===(e=i.error_infos)||void 0===e?void 0:e.length)?(ew({list:null==i?void 0:i.error_infos,type:"close"}),s()):(d.ZP.success("关闭成功"),r(""))})}));break;case N.ON.RECOVER_PROMOTE:g.buyin_plan_api_serviceClient.StrategyRecover({strategy_id:t}).then(r).c
// CITE 1598_ba00bc86b5.js @421426 StrategyDel({strategy_ids:t});(null==i?void 0:null===(e=i.error_infos)||void 0===e?void 0:e.length)?(ew({list:null==i?void 0:i.error_infos,type:"del"}),s()):(d.ZP.success("删除策略成功"),r(""))})});break;case N.ON.DETAIL:
// the client (POST, JSON):
// CITE smallShop_14614dd942.js @3376480 StrategyClose(t,n){let r=`${this.uriPrefix}/pc/api/strategy/close`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}StrategyDel(t,n){let r=`${this.uriPrefix}/pc/api/strategy/del`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}StrategyRecover(t,n){let r=`${this.uriPrefix}/pc/api/strateg
//   The strategy ids the row actions send: for a batch `i.join(",")` — a TEXT — and for a row `i.strategy_id` as the row holds it. This tool sends the text form for both.
//   Which rows offer an action: the page enables an action for a row exactly when the row's `operations` carries it and it is not grey (and for a batch: for every selected row):
// CITE 1598_ba00bc86b5.js @425791 key:"batch_close",icon:(0,a.jsx)(I.Tw,{style:{verticalAlign:"-0.24em"}}),disabled:e.filter(e=>(null==e?void 0:e.type)===N.ON.CLOSE&&!(null==e?void 0:e.is_grey)).length!==eh.length,disabledTip:"已选策略中可能
// CITE 1598_ba00bc86b5.js @425025 key:"batch_del",disabled:e.filter(e=>(null==e?void 0:e.type)===N.ON.DELETE&&!(null==e?void 0:e.is_grey)).length!==eh.length,disabledTip:"已选策略中，包含有生效中/已失效的策略，暂不支持批量删除",icon:(0,a.jsx)(u.ZP.DeleteIcon,{}
//   What the page says a close and a delete do (its own confirmation dialogs): a close of a strategy that is not the all-creator one "将于次日 0 点生效；达人将收到次日 0 点策略关闭的通知;
//   关闭后，达人售卖商品不再按策略佣金率生效"; for the all-creator strategy "只有先关闭本商品下圈选人群的佣金策略后，才可关闭全部达人的佣金策略"; a delete "将无法继续查看该佣金率下合作达人信息".
//   A product without any effective strategy is what the table's status 3 describes (策略关闭, tip 商品暂无生效中佣金策略); that closing the last strategy leads to it was never seen.
//
// WHAT A READ-BACK CAN SHOW. The drawer refreshes its list after an action; so does this tool, with the same request. The platform's own word for what a row still offers is
// its `operations`, so a close is judged by the row no longer offering 关闭 (and offering 恢复推广, or having ended), a recover by the row no longer offering 恢复推广, a delete by
// the row being gone from a COMPLETE list (every row of the answer's own total came back, or a short last page). What a row looks like right after a close, and whether a delete
// takes effect at once or at 00:00 next day (the tag 次日0点移除 exists), is NOT known: a row that does not show the requested state is reported as what it is, never as success.
//
// TARGETS ARE STRATEGIES OF ONE PRODUCT: `--product <product id>` names the product whose drawer is read, `--id` the strategies (as `buyin promotion-strategy-state` prints them).

import { sleep } from '../../cdp.mjs';
import { usageError } from '../../errors.mjs';
import { readJson, readList, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { finishWrite, identityAdvice, makeWriteTransport, parseIdList, readAgreement } from '../../write-command.mjs';
import { mismatch } from './data-common.mjs';
import { MAX_TARGETS, SITE, checkOut, parseAnswer, pendingMarker } from './promotion-write-common.mjs';

export const STRATEGY_MAX_TARGETS = MAX_TARGETS;

/** The most pages of the drawer one read takes (50 strategies each): a product with more than this many strategies is read as INCOMPLETE and no absence is proven. */
const MAX_PAGES = 12;
const PAGE_SIZE = 50;

/** The page's operation types (map P) — the names are the page's own identifiers; `text` where the page shows one on a button (map R). */
export const OPERATIONS = Object.freeze({
    1: { name: 'CLOSE', text: '关闭' }, 2: { name: 'RECOVER_PROMOTE', text: '恢复推广' }, 3: { name: 'EDIT_STRATEGY', text: '编辑' }, 4: { name: 'COPY', text: '复制' },
    5: { name: 'DELETE', text: '删除' }, 6: { name: 'DELETE_DAREN', text: '移除' }, 7: { name: 'CANCEL_DELETE', text: '取消移除' }, 96: { name: 'OLD_EXCLUSIVE_VIEW', text: '查看' },
    97: { name: 'DETAIL', text: null }, 98: { name: 'EDIT_RATIO', text: null }, 99: { name: 'VIEW_COOP_DAREN', text: null }, 100: { name: 'DAREN_CONNECTION', text: null },
    101: { name: 'BATCH_EDIT_COS_RATIO', text: null },
});
/** The page's strategy status map (D). */
export const STATUS_TEXT = Object.freeze({ 1: '生效中', 2: '已结束', 3: '已失效', 4: '待生效' });
/** The page's strategy kind map (O). */
export const KIND_TEXT = Object.freeze({ 1: '全部达人', 2: '指定达人', 3: '条件圈选达人' });

export const OP = Object.freeze({ CLOSE: 1, RECOVER: 2, DELETE: 5 });

/** The page's strategy kinds (map O; the page's code also tests 4): 1 全部达人, 2 指定达人, 3 条件圈选达人. */
export const KIND = Object.freeze({ ALL: 1, DESIGNATED: 2, CIRCLE: 3 });

/**
 * Why the strategy commands REFUSE a designated-creator strategy (valid_kol_range 2; the low-commission drawer's kol_type 2), or null for any other kind — a row that does not say its kind is
 * handled as the page's own switches say. `action` is what the command would do to it ("change its commission", "close it", …). A designated-creator strategy NAMES its creators, so an
 * action on it reaches them: the page says a close notifies them at 00:00 and a delete makes their cooperation information unviewable, it has its own flows for that kind (its own limits for
 * a commission, and "无法直接修改佣金率" for a strategy of several creators, whose creator list has its own 移除 / 取消移除 that send StrategyEdit with del_users), and none of that is modelled
 * here. Changing the terms of named creators is outside this loop: nothing is sent for such a strategy, the page's own strategy drawer is where it is handled. The all-creator strategy
 * (kind 1) and the condition-circle ones (kind 3: the creators its conditions select, not named ones) are acted on as the page's own switches allow.
 * CITE 1598_ba00bc86b5.js @386622 case w.ON.DELETE_DAREN:if(!(null==i?void 0:i.strategy_id))return;d.ZP.warning({closable:!0,title:"确认移除合作达人？",content:"移除后，达人无法继续享受该佣金率，确认移除？",onOk:(0,n._)(function*(){var e,t,n;yield s.buyin_plan_api_serviceClient.StrategyEdit({strategy_id:i.strategy_id||"",is_check_swap:!0,del_users:[{app
 * CITE 1598_ba00bc86b5.js @387704 "无法直接修改佣金率，请选择变更推广策略？"]}),content:(0,a.jsx)("span",{style:{paddingLeft:"31px",display:"block"},children:"当前指定达人策略包含了多个达人，无法直接修改佣金率，只能对当前达人变更策略"}),onOk:(0,n._)(function*(){(0,N.HK)("click_button",{button_for:"confirm_move_strategy",page_name:"变更推广策略"}),er(i),eo(!0)}),okButtonProps:{type:"de
 */
export function designatedRefusal(kind, action, { allowed = false, flag = null, instead = null } = {}) {
    if (kind !== KIND.DESIGNATED || allowed) return null;
    return `kind 2 (指定达人): a designated-creator strategy names its creators, so to ${action} reaches them — outside this loop, which does not model the page's own rules for that kind `
        + `(use the page's strategy drawer${flag === null ? '' : `, or pass ${flag} to ${action} with this command — the platform's own offer on the row still decides`}${instead === null ? '' : `, or ${instead}`})`;
}

/**
 * The opt-in of the three drawer actions that may act on a designated-creator strategy (close, recover, delete; the user's decision of 2026-10-20, so that a strategy made by
 * `promotion-strategy-create-designated` can be stopped or removed with the tools). Without it a kind-2 strategy is refused as before; with it the strategy is acted on exactly where
 * its row offers the action (the page's own switch), and the preview says what the page says the action does to the named creators. The commission commands take no such flag.
 */
export const DESIGNATED_FLAG = '--designated';
export const DESIGNATED_OPTION = Object.freeze({ designated: { type: 'boolean' } });
/** What the page says each action does to the creators a designated strategy names (its own dialogs), for the preview of an opted-in run. */
export const DESIGNATED_EFFECT = Object.freeze({
    close: 'a designated-creator strategy: the page says a close takes effect at 00:00 the next day and that the creators it names are notified then',
    recover: 'a designated-creator strategy: recovering it puts its commission back for the creators it names',
    delete: 'a designated-creator strategy: the page says that after a delete the cooperating creators\' information under that commission can no longer be viewed',
});
/** The help line of the opt-in, for close / recover / delete. */
export const DESIGNATED_FLAG_HELP = `  ${DESIGNATED_FLAG}         act on a designated-creator strategy (kind 2, 指定达人) too — without it such a strategy is refused; with it the row's own operations still decide,
                       and the preview says what the page says the action does to the creators it names (this is how a strategy made by promotion-strategy-create-designated
                       is stopped or removed with the tools)
`;

/** The sentence every strategy command's help carries about the kinds it acts on (one wording, so that the five say the same). */
export const KINDS_HELP = [
    'A designated-creator strategy (valid_kol_range 2, the low-commission drawer\'s kol_type 2) names its creators and an action on it reaches them (the page notifies the creators of a close at 00:00',
    'and says a delete makes their cooperation information unviewable; it has its own flows for that kind, which are not modelled here): it is REFUSED, nothing is sent for it — use the page\'s',
    'strategy drawer. The all-creator strategy and the condition-circle strategies (the creators their conditions select) are acted on as the page\'s own switches allow; a row that does not say its',
    'kind is handled the same way. Nothing here adds, removes or messages a creator.',
].join('\n');

const lookup = (table, key) => (Object.hasOwn(table, key) ? table[key] : null);
export const operationName = (type) => lookup(OPERATIONS, type)?.name ?? null;
export const statusText = (status) => lookup(STATUS_TEXT, status);
export const kindText = (kind) => lookup(KIND_TEXT, kind);

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const isDigits = (v) => typeof v === 'string' && /^\d{1,32}$/.test(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ---------------------------------------------------------------------------------------------------------------------
// One strategy row, checked against what the drawer's code reads

/**
 * What the strategy commands need from one row of the drawer's list, checked strictly. REQUIRED (the code needs them unconditionally): strategy_id (a text of digits — a JSON
 * number above 2^53 has lost digits already), status (a whole number), operations (a list of objects whose `type` is a whole number and whose `is_grey` is true or false when
 * present; one type at most once). Optional parts are null when absent and must have their type when present.
 */
export function strategyOf(row, i, what) {
    if (!isObject(row)) throw mismatch(what, `row ${i} is not an object`);
    if (!isDigits(row.strategy_id)) throw mismatch(what, `row ${i} has "strategy_id" as ${kindOf(row.strategy_id)}, not a text of digits`);
    if (!Number.isInteger(row.status)) throw mismatch(what, `row ${i} has "status" as ${kindOf(row.status)}, not a whole number`);
    if (!Array.isArray(row.operations)) throw mismatch(what, `row ${i} has "operations" as ${kindOf(row.operations)}, not a list: the platform's word for what the row offers is missing`);
    const operations = row.operations.map((op, k) => {
        if (!isObject(op)) throw mismatch(what, `row ${i} has operations[${k}] as ${kindOf(op)}, not an object`);
        if (!Number.isInteger(op.type)) throw mismatch(what, `row ${i} has operations[${k}].type as ${kindOf(op.type)}, not a whole number`);
        if (op.is_grey !== undefined && op.is_grey !== null && typeof op.is_grey !== 'boolean') throw mismatch(what, `row ${i} has operations[${k}].is_grey as ${kindOf(op.is_grey)}, not true or false`);
        return { type: op.type, grey: op.is_grey === true };
    });
    if (new Set(operations.map((o) => o.type)).size !== operations.length) throw mismatch(what, `row ${i} lists the same operation type twice: what the row offers is ambiguous`);
    const optional = (key, isType, want) => {
        const v = row[key];
        if (v === undefined || v === null) return null;
        if (!isType(v)) throw mismatch(what, `row ${i} has "${key}" as ${kindOf(v)}, not ${want}`);
        return v;
    };
    const cos = optional('cos_ratio', isObject, 'an object');
    const cosPart = (key) => {
        if (cos === null) return null;
        const v = cos[key];
        if (v === undefined || v === null) return null;
        if (!Number.isInteger(v)) throw mismatch(what, `row ${i} has "cos_ratio.${key}" as ${kindOf(v)}, not a whole number`);
        return v;
    };
    const offered = operations.filter((o) => !o.grey).map((o) => o.type).sort((a, b) => a - b);
    const grey = operations.filter((o) => o.grey).map((o) => o.type).sort((a, b) => a - b);
    return {
        strategyId: row.strategy_id,
        status: row.status,
        kind: optional('valid_kol_range', Number.isInteger, 'a whole number'),
        source: optional('source', Number.isInteger, 'a whole number'),
        removalNextDay: optional('is_del_next_day', (v) => typeof v === 'boolean', 'true or false'),
        startTime: optional('start_time', (v) => typeof v === 'string', 'a text'),
        endTime: optional('end_time', (v) => typeof v === 'string', 'a text'),
        cosRatioType: cosPart('cos_ratio_type'), cosRatio: cosPart('cos_ratio'), ladderCosRatio: cosPart('ladder_cos_ratio'),
        operations, offered, grey,
        // What the drawer's code reads for the COMMISSION EDIT (promotion-strategy-cos-ratio.mjs cites it): the flags its batch predicate tests by truthiness, the row's own `cos_type`,
        // and the texts of a pending commission adjustment. Read LENIENTLY on purpose — these parts only ever add a refusal or a note, nothing is refused for their type, and the
        // close / recover / delete commands that share this reader must not fail on them.
        isNextDayClose: Boolean(row.is_next_day_close), isOneDayClose: Boolean(row.is_one_day_close), hasActivity: Boolean(row.activity_info),
        cosType: Number.isInteger(row.cos_type) ? row.cos_type : null,
        pendingCos: pendingMarker(row.edit_cos_text), pendingCosAd: pendingMarker(row.edit_cos_text_ad),
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// The state of a strategy as one line (what a preview prints, what an agreement's "from" quotes)

const flagText = (v) => (v === null ? 'absent' : String(v));
const listText = (list) => (list.length === 0 ? 'none' : list.join(','));

/** `status=1 kind=3 offers=1,3,4 grey=none removal=absent`: the platform's own codes; `offers` are the operations not greyed out, `grey` those greyed out. */
export const strategyStateText = (s) => `status=${s.status} kind=${s.kind === null ? 'absent' : s.kind} offers=${listText(s.offered)} grey=${listText(s.grey)} removal=${flagText(s.removalNextDay)}`;

/** strategyStateText read back: { status, kind, offers, grey, removal }, or null for text that is not a state. */
export function parseStrategyStateText(text) {
    const m = /^status=(-?\d+) kind=(-?\d+|absent) offers=(none|\d+(?:,\d+)*) grey=(none|\d+(?:,\d+)*) removal=(true|false|absent)$/.exec(String(text));
    if (!m) return null;
    const list = (t) => (t === 'none' ? [] : t.split(',').map(Number));
    return { status: Number(m[1]), kind: m[2] === 'absent' ? null : Number(m[2]), offers: list(m[3]), grey: list(m[4]), removal: m[5] === 'absent' ? null : m[5] === 'true' };
}

/** The operations a row offers, in the page's own words: "关闭 (1), 编辑 (3), …". */
export function offersWords(s) {
    const word = (type) => `${lookup(OPERATIONS, type)?.text ?? operationName(type) ?? 'type'} (${type})`;
    return s.offered.length === 0 ? 'no operation' : s.offered.map(word).join(', ');
}

/** One line about a strategy, in the page's words where it has them. */
export const strategyWords = (s) => `strategy ${s.strategyId}, status ${s.status}${statusText(s.status) ? ` (${statusText(s.status)})` : ''}, ${s.kind === null ? 'kind not given' : `kind ${s.kind}${kindText(s.kind) ? ` (${kindText(s.kind)})` : ''}`}, offers ${offersWords(s)}`;

// ---------------------------------------------------------------------------------------------------------------------
// Reading the list

/**
 * The drawer's own request for ONE page of a product's strategies. Pure. (The keys and their order are the code's: page, status 0, product_id, pageSize; promotion-strategies.mjs cites it.)
 */
export const strategyListRequest = (productId, page, pageSize) => buildRequest({
    site: SITE, path: '/pc/api/strategy/getStrategyList', query: { page: String(page), status: '0', product_id: productId, pageSize: String(pageSize) },
});

/** One page of the list checked: `data` a list of rows that all pass strategyOf (or the caller's `project`, which starts from it), `total` (optional) a count. */
function strategyPage(json, what, offset, project = strategyOf) {
    const list = rowsField(json, 'data', what);
    const rows = list.map((row, i) => project(row, offset + i, what));
    const total = totalField(json, 'total', what, { required: false });
    return { list: rows, total };
}

/**
 * ALL the strategies of a product the drawer lists (up to MAX_PAGES pages of 50): { byId: Map<id, row[]>, rows, total, complete, pages, duplicates }. `complete` is true only when
 * the platform said there is no more (a short last page, or the answer's own total reached) and nothing contradicts it (no repeated id, no more rows than the total): only then does
 * a strategy that has no row prove to be absent. `project(row, i, what)` reads one row (default strategyOf); a caller that needs more of a row than strategyOf keeps (the ladder
 * threshold, the ad requirement: the create-designated command's read-back) gives one that starts from strategyOf.
 */
export async function readStrategyRows(t, productId, { what = '推广策略 (strategy drawer)', project = strategyOf } = {}) {
    let offset = 0;
    const listed = await readList({
        name: '百应推广策略', pageSize: PAGE_SIZE, limit: null, maxPages: MAX_PAGES, firstPage: 1, rowKey: (r) => r.strategyId,
        readPage: async (page, pageSize) => {
            const answer = strategyPage(await readJson(t, SITE, strategyListRequest(productId, page, pageSize), { what: `${what} page ${page}` }), `${what} page ${page}`, offset, project);
            offset += answer.list.length;
            return answer;
        },
    });
    const byId = new Map();
    for (const r of listed.rows) byId.set(r.strategyId, [...(byId.get(r.strategyId) ?? []), r]);
    return { byId, rows: listed.rows, total: listed.total, complete: listed.complete, pages: listed.pages, duplicates: listed.duplicateIds ?? [] };
}

// ---------------------------------------------------------------------------------------------------------------------
// The 低佣金 drawer's list (the strategies under the minimum-commission threshold): where `promotion-low-cos-edit` finds its targets

/** The drawer asks 20 at a time and loads the next page as it scrolls; one read takes at most LOW_COS_MAX_PAGES of them (a longer list is read as INCOMPLETE and proves no absence). */
const LOW_COS_PAGE_SIZE = 20;
const LOW_COS_MAX_PAGES = 10;

/**
 * The drawer's own request for ONE page of the list (GET /pc/api/strategy/getShopLowCosStrategyList: page, pageSize 20 — its filter keys product_info, valid_kol_filter and cos_type are
 * undefined while the filter form is untouched and the client's query builder skips them). Never captured; promotion-low-cos-strategies.mjs cites the code.
 */
export const lowCosListRequest = (page) => buildRequest({
    site: SITE, path: '/pc/api/strategy/getShopLowCosStrategyList', query: { page: String(page), pageSize: String(LOW_COS_PAGE_SIZE) },
});

/**
 * One row of that list as the drawer's code reads it (4318_d53e11fdac.js, batch-lowcos-drawer): REQUIRED strategy_id and product_info.product_id (texts of digits: the page builds the
 * request from them); optional, typed when present: cos_ratio { cos_ratio_type, cos_ratio, ladder_cos_ratio } (the page defaults a missing type to 1, this reader does not: a
 * command that writes refuses a row without one), low_cos_info.low_cos_limit, kol_type. No answer of this list has ever been seen: a row that is not this is SCHEMA_MISMATCH.
 */
export function lowCosOf(row, i, what) {
    if (!isObject(row)) throw mismatch(what, `row ${i} is not an object`);
    if (!isDigits(row.strategy_id)) throw mismatch(what, `row ${i} has "strategy_id" as ${kindOf(row.strategy_id)}, not a text of digits`);
    if (!isObject(row.product_info)) throw mismatch(what, `row ${i} has "product_info" as ${kindOf(row.product_info)}, not an object`);
    if (!isDigits(row.product_info.product_id)) throw mismatch(what, `row ${i} has "product_info.product_id" as ${kindOf(row.product_info.product_id)}, not a text of digits`);
    const part = (obj, key, path) => {
        const v = obj[key];
        if (v === undefined || v === null) return null;
        if (!Number.isInteger(v)) throw mismatch(what, `row ${i} has "${path}" as ${kindOf(v)}, not a whole number`);
        return v;
    };
    let cos = {};
    if (row.cos_ratio !== undefined && row.cos_ratio !== null) {
        if (!isObject(row.cos_ratio)) throw mismatch(what, `row ${i} has "cos_ratio" as ${kindOf(row.cos_ratio)}, not an object`);
        cos = row.cos_ratio;
    }
    let low = {};
    if (row.low_cos_info !== undefined && row.low_cos_info !== null) {
        if (!isObject(row.low_cos_info)) throw mismatch(what, `row ${i} has "low_cos_info" as ${kindOf(row.low_cos_info)}, not an object`);
        low = row.low_cos_info;
    }
    return {
        strategyId: row.strategy_id, productId: row.product_info.product_id, kolType: part(row, 'kol_type', 'kol_type'),
        cosRatioType: part(cos, 'cos_ratio_type', 'cos_ratio.cos_ratio_type'), cosRatio: part(cos, 'cos_ratio', 'cos_ratio.cos_ratio'), ladderCosRatio: part(cos, 'ladder_cos_ratio', 'cos_ratio.ladder_cos_ratio'),
        lowCosLimit: part(low, 'low_cos_limit', 'low_cos_info.low_cos_limit'),
    };
}

/**
 * ALL the strategies the 低佣金 drawer lists (up to LOW_COS_MAX_PAGES pages of 20): { byId: Map<id, row[]>, order: Map<id, position>, rows, total, complete, pages, duplicates }. `complete` is
 * true only when the platform said there is no more and nothing contradicts it (no repeated id, the answer's own total reached): only then does a strategy that has no row prove to be absent.
 */
export async function readLowCosRows(t, { what = '低佣金门槛 策略列表' } = {}) {
    let offset = 0;
    const listed = await readList({
        name: '百应低佣金策略', pageSize: LOW_COS_PAGE_SIZE, limit: null, maxPages: LOW_COS_MAX_PAGES, firstPage: 1, rowKey: (r) => r.strategyId,
        readPage: async (page) => {
            const json = await readJson(t, SITE, lowCosListRequest(page), { what: `${what} page ${page}` });
            const list = rowsField(json, 'data', `${what} page ${page}`).map((row, i) => lowCosOf(row, offset + i, `${what} page ${page}`));
            offset += list.length;
            return { list, total: totalField(json, 'total', `${what} page ${page}`, { required: false }) };
        },
    });
    const byId = new Map();
    const order = new Map();
    listed.rows.forEach((r, position) => { byId.set(r.strategyId, [...(byId.get(r.strategyId) ?? []), r]); if (!order.has(r.strategyId)) order.set(r.strategyId, position); });
    return { byId, order, rows: listed.rows, total: listed.total, complete: listed.complete, pages: listed.pages, duplicates: listed.duplicateIds ?? [] };
}

// ---------------------------------------------------------------------------------------------------------------------
// Targets: usage checks that run before anything is made

/**
 * The product and the strategies of a run: `--product` (ONE product id) and `--id` (strategy ids, digits, comma separated), or `--agreement` with the same `--product` —
 * targets [{ id, from }] where the agreement's "to" must be the command's word and its optional "from" the state text a preview printed. `single`: the command takes one
 * strategy only (the drawer's 恢复推广 has no batch form).
 */
export function readStrategyTargets(opts, { word, max = STRATEGY_MAX_TARGETS, single = false }) {
    if (opts.product === undefined) throw usageError('--product (the product id whose strategies these are, as "buyin delivered-products" prints it) is required');
    const [productId] = parseIdList(opts.product, { name: 'product', max: 1 });
    let targets;
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined) throw usageError('give --agreement, or --id, not both');
        targets = readAgreement(opts.agreement, { max }).map((x) => {
            if (x.to !== word) throw usageError(`target ${x.id}: "to" must be "${word}" for this command (it changes a state, not a value)`);
            if (x.from !== null && (typeof x.from !== 'string' || parseStrategyStateText(x.from) === null)) {
                throw usageError(`target ${x.id}: "from" must be the state text a preview printed, like "status=1 kind=3 offers=1,3,4 grey=none removal=absent"`);
            }
            return { id: x.id, from: x.from };
        });
    } else {
        if (opts.id === undefined) throw usageError('--id (strategy ids, as "buyin promotion-strategy-state" prints them) or --agreement is required');
        targets = parseIdList(opts.id, { name: 'id', max }).map((id) => ({ id, from: null }));
    }
    if (single && targets.length !== 1) throw usageError(`this command takes ONE strategy: the drawer's 恢复推广 has no batch form (${targets.length} were given)`);
    return { productId, targets };
}

/**
 * The product and the strategies of a run that sets a VALUE (a commission): `--product` (ONE product id), then `--id` (strategy ids) with `--to` and optionally `--from`, or
 * `--agreement` (each target { id, to, from }, the same `--product`): [{ id, to, from }] as they were given, unparsed — the command parses the values. `extraOptions` are the
 * command's other value options (`--ad-to`), refused next to an agreement.
 */
export function readStrategyValueTargets(opts, { max = STRATEGY_MAX_TARGETS, extraOptions = [] } = {}) {
    if (opts.product === undefined) throw usageError('--product (the product id whose strategies these are, as "buyin delivered-products" prints it) is required');
    const [productId] = parseIdList(opts.product, { name: 'product', max: 1 });
    let given;
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.to !== undefined || opts.from !== undefined || extraOptions.some((name) => opts[name] !== undefined)) {
            throw usageError('give --agreement, or --id (with --to / --from), not both');
        }
        given = readAgreement(opts.agreement, { max }).map(({ id, to, from }) => ({ id, to, from }));
    } else {
        if (opts.id === undefined) throw usageError('--id (strategy ids, as "buyin promotion-strategy-state" prints them) or --agreement is required');
        if (opts.to === undefined) throw usageError('--to is required');
        given = parseIdList(opts.id, { name: 'id', max }).map((id) => ({ id, to: opts.to, from: opts.from ?? null }));
    }
    return { productId, given };
}

// ---------------------------------------------------------------------------------------------------------------------
// The run

/**
 * One strategy write, end to end: the product's strategies read (all pages), a plan per target, one more read right before the send (a target whose state moved or is no
 * longer offered the action is refused), ONE send, the read-back. `spec` says what the command changes:
 *   command, endpointName, answer ('strategy_close' | 'strategy_recover' | 'strategy_del' | 'strategy_edit' | 'edit_all': which reading of the answer applies),
 *   productId, targets [{ id, from }], maxTargets,
 *   evaluate(state, target) → { desired, matches?, noChange, blocked: string[], previewDetail, watched? } — `state` is a strategyOf row; `current` is stateText(state),
 *   request(strategyIds) → the built request, extra?(read, run, observed) → more fields for the result (`observed` is what the read-back read: Map(strategyId → state | null)).
 * A command that changes a VALUE instead of a state also gives: stateText(state) (what a target "reads as": default strategyStateText; it is the plan's current value, what the
 * conflict checks compare and what the read-back judges), restorable (default false) and watchFields (default none: fields of the strategyOf state that must not move) —
 * nothing else differs.
 * A read-back that finds NO row is a value (absent, null) only when the list was complete: then `desired: 'deleted'` is met; any other command finds it a row that is gone.
 */
/** The pauses between re-reads of the drawer while a strategy does not show its change yet, for a command that says when it shows (`spec.settled`). */
export const STRATEGY_READ_BACK_WAITS_MS = Object.freeze([3000, 6000, 10000, 15000]);

export async function runStrategyWrite(spec, opts, ctx) {
    checkOut(opts);
    const t = await makeWriteTransport(SITE, opts, ctx); // the page transport: a write never obeys DY_TRANSPORT and --transport http is refused here
    try {
        identityAdvice(opts, ctx, t);
        const ids = spec.targets.map((x) => x.id);
        const targetOf = new Map(spec.targets.map((x) => [x.id, x]));
        const read = await readStrategyRows(t, spec.productId);
        const textOf = spec.stateText ?? strategyStateText;
        let observedAfter = null;
        // ONE re-read just before the send, shared by the conflict checks and the pre-send check.
        let fresh = null;
        const freshRead = () => { fresh ??= readStrategyRows(t, spec.productId); return fresh; };
        const notComplete = (answer) => `the list of this product's strategies is not known to be complete (${answer.rows.length} rows over ${answer.pages} page(s)${answer.total === null ? '' : `, the answer's total is ${answer.total}`}${answer.duplicates.length ? `, ${answer.duplicates.length} repeated strategy id(s)` : ''}), so a missing row proves nothing`;
        /** The state a target reads as in `answer`: { state } or { why } when it cannot be told. */
        const resolve = (answer, id) => {
            const rows = answer.byId.get(id) ?? [];
            if (rows.length > 1) return { why: `${rows.length} rows carry strategy ${id}: which one is meant cannot be told` };
            if (rows.length === 1) return { state: rows[0] };
            return { why: answer.complete ? `strategy ${id} is not among the strategies the drawer lists for this product` : `no row for strategy ${id}; ${notComplete(answer)}` };
        };
        const evaluated = (state, target) => spec.evaluate(state, target);
        const recheck = (id) => async () => {
            const again = await freshRead();
            const r = resolve(again, id);
            if (r.why) return { value: null, conflictDetail: `the target could not be re-read just before the write (${r.why}); nothing was sent` };
            const e = evaluated(r.state, targetOf.get(id));
            if (!e.noChange && e.blocked.length > 0) return { value: null, conflictDetail: `just before the write the target is no longer offered this action: ${e.blocked.join('; ')}; nothing was sent` };
            return { value: textOf(r.state) };
        };
        const plans = spec.targets.map((target) => {
            const approvedCurrent = target.from === null || target.from === undefined ? undefined : String(target.from);
            const r = resolve(read, target.id);
            if (r.why) {
                const dup = (read.byId.get(target.id) ?? []).length > 1;
                return dup
                    ? { id: target.id, current: null, desired: null, blocked: [r.why], approvedCurrent }
                    : { id: target.id, current: null, desired: null, located: false, previewDetail: r.why, approvedCurrent };
            }
            const e = evaluated(r.state, target);
            return {
                id: target.id, current: textOf(r.state), desired: e.desired, ...(e.matches ? { matches: e.matches } : {}), noChange: e.noChange, blocked: e.blocked,
                previewDetail: e.previewDetail, approvedCurrent, conflictCheck: recheck(target.id), ...(e.watched ? { watched: e.watched } : {}),
            };
        });
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: 'strategy_id', endpointName: spec.endpointName, attempts: () => writeAttempts(t), platformIdOf: (id) => id, maxTargets: spec.maxTargets,
            restorable: spec.restorable ?? false, readValue: (s) => (s === null ? null : textOf(s)), watchFields: spec.watchFields ?? [],
            describeRequest: (accepted) => { const r = spec.request(accepted.map((p) => p.id)); return { method: r.method, path: new URL(r.url).pathname, body: JSON.parse(r.body) }; },
            preSendCheck: async (accepted) => {
                const again = await freshRead();
                const refusals = new Map();
                for (const p of accepted) {
                    const r = resolve(again, p.id);
                    if (r.why) { refusals.set(p.id, `the target could not be re-read just before the write (${r.why}); nothing was sent`); continue; }
                    const e = evaluated(r.state, targetOf.get(p.id));
                    if (e.blocked.length > 0) refusals.set(p.id, `just before the write the target is no longer offered this action: ${e.blocked.join('; ')}; nothing was sent`);
                    else if (textOf(r.state) !== String(p.current)) refusals.set(p.id, `the target moved between the first read and the write (was ${String(p.current)}, now ${textOf(r.state)}); nothing was sent`);
                }
                return refusals.size > 0 ? { perTarget: refusals } : null;
            },
            send: (accepted) => sendWrite(t, SITE, spec.request(accepted.map((p) => p.id))),
            parse: (data, o) => parseAnswer(spec.answer, data, { ...o, idKind: 'strategy_id' }),
            verify: async (asked) => {
                const observed = new Map();
                const readInto = async () => {
                    const again = await readStrategyRows(t, spec.productId);
                    for (const p of asked) {
                        const rows = again.byId.get(p.id) ?? [];
                        if (rows.length === 1) observed.set(p.id, rows[0]);
                        else if (rows.length === 0 && again.complete) observed.set(p.id, null); // absent, and the list holds every row it counts
                        else observed.delete(p.id);
                    }
                };
                await readInto();
                // A command that knows when its change shows (spec.settled) has the drawer read again after a pause while a strategy does not show it yet: the drawer lags a little
                // after a write (the first real delete of a designated strategy, 2026-10-22, still listed it right after the write and no longer fifteen seconds later). Reads only.
                if (spec.settled) {
                    for (const wait of STRATEGY_READ_BACK_WAITS_MS) {
                        if (!asked.some((p) => observed.has(p.id) && !spec.settled(observed.get(p.id), p))) break;
                        await (ctx.sleep ?? sleep)(wait);
                        await readInto();
                    }
                }
                observedAfter = observed;
                return observed;
            },
        });
        return finishWrite({
            site: SITE, command: spec.command, execute: opts.execute, run, ctx,
            extra: {
                product: spec.productId,
                lookup: { via: 'GET /pc/api/strategy/getStrategyList (product_id)', asked: ids.length, rowsAnswered: read.rows.length, ...(read.total === null ? {} : { total: read.total }), pages: read.pages, complete: read.complete },
                ...(spec.extra ? spec.extra(read, run, observedAfter) : {}),
            },
        });
    } finally {
        t.close();
    }
}

// Shared pieces of the 百应 专属计划 creator writes (`buyin coop-exclusive-author-status`, `buyin coop-exclusive-author-delete`): the creators (达人) bound to the shop's exclusive plans,
// on the 专属计划 page (/dashboard/activity/exclusive-plan), the creator list. This file is a helper module: it has no `run` and is registered nowhere. Nothing here sends anything by itself.
//
// THE PAGE AND ITS REQUESTS (evidence grade B: the requests as the page's OWN front-end code builds them; no request of these writes has been captured on the wire and none has ever been
// sent; the creator list itself was never captured either). The list's row actions call two wrappers of the axios helper, WITHOUT the JSON header, so the body is a form (qs.stringify):
//   updateExclusivePlanAuthorStatus  POST /api/exclusive/updateExclusivePlanAuthorStatus   user_id=…&app_id=…&status=…   status 1 可推广, 2 不可推广
//   delExclusivePlanAuthor           POST /api/exclusive/delExclusivePlanAuthor            user_id=…&app_id=…
// CITE 1748_babc879852.js @18536 function f(e){return(0,r.v_)("".concat(a.pB2,"/api/exclusive/delExclusivePlanAuthor"),e).then(r.DB)}function g(e){return(0,r.v_)("".concat(a.pB2,"/api/exclusive/updateExclusivePlanAuthorStatus"),e).then(r.DB)}function x(){return(0,r.U2)("".concat(a.pB2,"/api/exclusive/checkExPlan
// The row's own user_id and app_id are what the page sends; the page reads nothing from the answer (it says 开启成功 / 关闭成功 / 删除成功 and reloads the list a second later):
// CITE 219_abc8580958.js @45406 (0,h.Kf)({user_id:a.user_id,app_id:a.app_id,status:b.$8["\u53EF\u63A8\u5E7F"]}).then(()=>{i.ZP.success("\u5F00\u542F\u6210\u529F"),Z(!1),setTimeout(T,1e3)})},onCancel:()=>Z(!1),width:400,okText:"\u786E\u5B9A ",cancelText
// CITE 219_abc8580958.js @45958 (0,h.Kf)({user_id:a.user_id,app_id:a.app_id,status:b.$8["\u4E0D\u53EF\u63A8\u5E7F"]}).then(()=>{i.ZP.success("\u5173\u95ED\u6210\u529F"),P(!1),setTimeout(T,1e3)})},onCancel:()=>P(!1),width:400,okText:"\u786E\u5B9A ",canc
// CITE 219_abc8580958.js @46330 (0,h.zi)({user_id:a.user_id,app_id:a.app_id}).then(()=>{i.ZP.success("\u5220\u9664\u6210\u529F"),E(!1),setTimeout(T,1e3)})},onCancel:()=>E(!1),width:400,okText:"\u786E\u5B9A ",cancelText:"\u53D6\u6D88 "}),(0,r.jsx)(m.Z,{
// The status codes: 可推广 1, 不可推广 2 (the page's status map, which also names them by value):
// CITE 4465_83e381dea3.js @89123 ["\u53EF\u63A8\u5E7F"]=1]="\u53EF\u63A8\u5E7F",n[n["\u4E0D\u53EF\u63A8\u5E7F"]=2]="\u4E0D\u53EF\u63A8\u5E7F",n),_={1:d[1],2:d[2]};var c=((r={})[r.ADD=1]="ADD",r[r.CANCEL=2]="CANCEL",r)},969530:function(e,t,o){"use strict
// What the page says the two states mean (the confirm texts): a creator set to 可推广 "can see and promote all the exclusive-plan products of the shop"; a creator set to 不可推广 "can no
// longer see or promote them":
// CITE 219_abc8580958.js @45184 \u5C06\u8FBE\u4EBA\u7F6E\u4E3A\u53EF\u63A8\u5E7F\u72B6\u6001\u540E\uFF0C\u8BE5\u8FBE\u4EBA\u5C06\u53EF\u4EE5\u770B\u5230\u548C\u63A8\u5E7F\u5E97\u94FA\u4E2D\u6240\u6709\u4E13\u5C5E\u8BA1\u5212\u5546\u54C1",onOk:()=>{Z(!1
// CITE 219_abc8580958.js @45724 \u5C06\u8FBE\u4EBA\u7F6E\u4E3A\u4E0D\u53EF\u63A8\u5E7F\u72B6\u6001\u540E\uFF0C\u8BE5\u8FBE\u4EBA\u4EE5\u540E\u5C06\u65E0\u6CD5\u518D\u770B\u5230\u548C\u63A8\u5E7F\u5E97\u94FA\u4E2D\u7684\u4E13\u5C5E\u8BA1\u5212\u5546\u54
// WHICH ACTION THE PAGE OFFERS FOR WHICH STATE (the row's operation cell): a 可推广 creator gets 设为不可推广; a 不可推广 creator gets 设为可推广 and 删除. So a creator is deleted only after
// being set to 不可推广:
// CITE 219_abc8580958.js @43179 o.status===b.$8["\u4E0D\u53EF\u63A8\u5E7F"]&&t,o.status===b.$8["\u53EF\u63A8\u5E7F"]&&a,o.status===b.$8["\u4E0D\u53EF\u63A8\u5E7F"]&&n]})}}];return(0,r.jsx)("div",{className:"exclusive-plan__author-list","data-react-components":"src/pa
//
// THE READ-BACK is the creator list itself: GET /api/exclusive/getExclusivePlanAuthorList, the request the list's search makes for a creator's uid — the table's own params (page, pageSize
// 20) then the search form's non-empty fields (user_id typed, app_id "0" = 全部; an empty status is dropped):
// CITE 5340_e09987fe3f.js @7346 c=v&&v.current?v.current.getSearchQuery():void 0,s=f?(0,l.ms)(f.getFieldsValue()):void 0,d=m&&m.pageSize?m.pageSize:"pageSize",p=(0,i._)((0,r._)((0,i._)({},n),{page:a,[d]:o}),c,s,h);t.req(p).then(t=>{var n=m&&m.list?u(t,m.list):t.data,o=m&&m.total?u(t,m.total):t.total;Z((0,r._)((0,i._)({},Y,e),{
// CITE 219_abc8580958.js @44906 req:h.N0,rowKey:"user_id",columns:z,formRef:o,reqCallResult:()=>{setTimeout(()=>{var e,o;null===(o=window.spaMonitor)||void 0===o||null===(e=o.ttiNotify)||void 0===e||e.call(o)}),y.emitter.emit(_.s)}}
// CITE 219_abc8580958.js @43859 name:"user_id",label:"\u8FBE\u4EBAUID",children:(0,r.jsx)(l.Z,{className:"exclusive-plan-form2-input",placeholder:"\u8BF7\u8F93\u5165\u8FBE\u4EBAUID"})}),(0,r.jsx)(d.ck,{name:"app_id",label:"\u8FBE\u4EBA\u6E20\u9053",ini
// CITE 219_abc8580958.js @44029 name:"app_id",label:"\u8FBE\u4EBA\u6E20\u9053",initialValue:"0",children:(0,r.jsxs)(u.ZP,{className:"exclusive-plan-form2-input",children:[(0,r.jsx)(u.ZP.Option,{value:"0",children:"\u5168\u90E8"},"0"),(0,r.jsx)(u.ZP.Opt
// The table reads the answer as rows in `data` and their count in the top-level `total`, and its row key is user_id; a row's columns are user_name, app_id, user_id and status. So the
// answer is read like the other flat lists: { st, code, msg, data: [ row… ], total }. What a row carries is only what the page's columns show: user_id, app_id (1128 is 抖音) and status;
// the creator's display name is never read here.
// The filter the search sends is not proven to be honoured: when a creator is not among the rows of the answer, the next pages are read (up to the page cap) before it is called absent, and a
// list that could not be read to its total leaves the creator UNSETTLED — never sent, never claimed absent.
//
// Adding a creator (addExclusivePlanAuthor: by uid, or by a phone number and an SMS code) is NOT covered: it binds a named creator to the shop's exclusive plans (and needs a phone
// verification code for the second way); it is listed as out of scope in the handoff.

import { positiveInt } from '../../args.mjs';
import { usageError } from '../../errors.mjs';
import { readJson, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { readNumberedPages } from '../../paging.mjs';
import { checkCounted } from './data-common.mjs';
import { SITE, answerAnomalies, finishParse, idOf, isObject, kindOf, mapLimit, mismatch, postForm, runCoopWrite } from './coop-common.mjs';

export const PATHS = Object.freeze({
    list: '/api/exclusive/getExclusivePlanAuthorList', status: '/api/exclusive/updateExclusivePlanAuthorStatus', del: '/api/exclusive/delExclusivePlanAuthor',
});
export const AUTHOR_STATUS = Object.freeze({ Promotable: 1, NotPromotable: 2 });
/** The state words of a creator: what a preview prints and what an agreement's "from" / "to" carry. */
export const WORDS = Object.freeze({ [AUTHOR_STATUS.Promotable]: 'promotable', [AUTHOR_STATUS.NotPromotable]: 'not-promotable' });
export const PAGE_SIZE = 20;
export const DEFAULT_MAX_PAGES = 5;
/** The 抖音 channel of the page's channel select (the only option besides 全部). */
export const DOUYIN = 1128;

/**
 * The creator list request as the page's search form makes it: the table's own params (page, pageSize 20) and then the form's NON-EMPTY fields in the form's order — user_id (the typed UID),
 * app_id (the channel select, whose initial value is "0" = 全部) and status (the 推广状态 select, whose initial value "" is dropped). Pure.
 */
export const authorListRequest = ({ page, userId = null, appId = '0', status = null }) => buildRequest({
    site: SITE, path: PATHS.list,
    query: { page: String(page), pageSize: String(PAGE_SIZE), ...(userId === null ? {} : { user_id: userId }), app_id: appId, ...(status === null ? {} : { status }) },
});
/** The list request of the search for one creator, as the page's search button builds it. Pure. */
export const listRequest = (userId, page) => authorListRequest({ page, userId });
/** The 达人渠道 values of the page's select (its options are 全部 "0" and 抖音 1128) and the 推广状态 values (the status map's keys, as the select sends them). */
export const APP_FILTERS = Object.freeze(['0', String(DOUYIN)]);
export const STATUS_FILTERS = Object.freeze({ promotable: String(AUTHOR_STATUS.Promotable), 'not-promotable': String(AUTHOR_STATUS.NotPromotable) });
/** updateExclusivePlanAuthorStatus's request: the row's ids and the new status, as a form. Pure. */
export const statusRequest = (userId, appId, status) => postForm(PATHS.status, { user_id: userId, app_id: appId, status });
/** delExclusivePlanAuthor's request: the row's ids, as a form. Pure. */
export const delRequest = (userId, appId) => postForm(PATHS.del, { user_id: userId, app_id: appId });

const loose = (v, what, where) => {
    if (Number.isInteger(v)) return v;
    if (typeof v === 'string' && /^-?\d{1,15}$/.test(v)) return Number(v);
    throw mismatch(what, `${where} is ${kindOf(v)}, not a whole number`);
};

/** One list row: user_id (an id), app_id and status (whole numbers, a text of digits accepted as the page converts them). */
export function authorRow(row, i, what) {
    if (!isObject(row)) throw mismatch(what, `row ${i} is not an object`);
    return { userId: idOf(row.user_id, what, `row ${i} "user_id"`), appId: loose(row.app_id, what, `row ${i} "app_id"`), status: loose(row.status, what, `row ${i} "status"`) };
}

/** The word of a status code. Object.hasOwn: a code that is not one of the table's own keys ("constructor", "__proto__") is `status-<code>`, never a member of Object.prototype. */
export const statusWord = (status) => (Object.hasOwn(WORDS, status) ? WORDS[status] : `status-${status}`);

/**
 * One page of the creator list as the read `buyin exclusive-authors` takes it: { rows, total }. The answer must carry `data` (a list of rows, each with a user_id) and `total` (a count that
 * covers the rows read so far: `seen` are those of the earlier pages); the page must hold exactly the rows its place in the total calls for (a platform that capped the page would hide rows);
 * no creator of one channel twice; a row's user_name, when it has one, is a text. Every row is also the page's own columns: user_id, app_id and status.
 */
export function authorListPage(json, what, { page, seen }) {
    const list = rowsField(json, 'data', what, { id: 'user_id' });
    const total = totalField(json, 'total', what);
    checkCounted(seen + list.length, total, what);
    const expected = Math.max(0, Math.min(PAGE_SIZE, total - (page - 1) * PAGE_SIZE));
    if (list.length !== expected) throw mismatch(what, `the page holds ${list.length} rows, but page ${page} of ${total} at ${PAGE_SIZE} a page should hold ${expected}`);
    const keys = new Set();
    const rows = list.map((raw, i) => {
        const a = authorRow(raw, i, what);
        const key = `${a.userId}/${a.appId}`;
        if (keys.has(key)) throw mismatch(what, `the page lists creator ${a.userId} of channel ${a.appId} twice`);
        keys.add(key);
        if (raw.user_name !== undefined && raw.user_name !== null && typeof raw.user_name !== 'string') throw mismatch(what, `row ${i} "user_name" is ${kindOf(raw.user_name)}, not a text`);
        return { ...a, word: statusWord(a.status), userName: typeof raw.user_name === 'string' ? raw.user_name : null, raw };
    });
    return { rows, total };
}

/**
 * The states of the creators: for each id the list is asked with the creator's uid; a creator found (one row, or one row of the given app) is a state { userId, appId, status, word }; one
 * proven absent (the answer reached its total without the creator) is null; one the read could not settle is left OUT of the Map (`why` says so).
 */
export async function readAuthorStates(t, ids, { appId = null, maxPages = DEFAULT_MAX_PAGES } = {}) {
    const states = new Map();
    const why = new Map();
    const notes = [];
    const one = async (id) => {
        let seen = 0;
        const found = [];
        const res = await readNumberedPages({
            name: `专属计划达人 ${id}`, pageSize: PAGE_SIZE, maxPages, firstPage: 1,
            readPage: async (page) => {
                const what = `专属计划达人 ${id} page ${page}`;
                const json = await readJson(t, SITE, listRequest(id, page), { what });
                const list = rowsField(json, 'data', what, { id: 'user_id' });
                const total = totalField(json, 'total', what);
                list.forEach((row, i) => { const a = authorRow(row, i, what); if (a.userId === id) found.push(a); });
                seen += list.length;
                checkCounted(seen, total, what);
                return { list, total };
            },
        });
        const mine = appId === null ? found : found.filter((a) => a.appId === appId);
        if (mine.length === 1) states.set(id, { ...mine[0], word: statusWord(mine[0].status) });
        else if (mine.length > 1) why.set(id, `${mine.length} rows carry creator ${id} (channels ${[...new Set(mine.map((a) => a.appId))].join(', ')}): give --app-id; nothing would be sent for it`);
        else if (res.complete) { states.set(id, null); why.set(id, `creator ${id}${appId === null ? '' : ` of channel ${appId}`} is not in the exclusive-plan creator list (${res.pages} page(s) read to the list's total); nothing would be sent for it`); }
        else why.set(id, `creator ${id} was not found in the first ${res.pages} page(s) of the creator list, and the list has more: nothing would be sent for it`);
    };
    await mapLimit(ids, one);
    return { states, why, notes };
}

export const maxPagesOption = (opts) => positiveInt(opts, 'max-pages', DEFAULT_MAX_PAGES);
export const APP_OPTIONS = { 'app-id': { type: 'string' }, 'max-pages': { type: 'string' } };
export const APP_HELP = `  --app-id <n>         the channel of the creator row (1128 is 抖音); needed only when one uid appears in more than one channel
  --max-pages <n>      pages of the creator list to read to find the creator (20 a page; default ${DEFAULT_MAX_PAGES})`;

/** --app-id as a whole number, or null. */
export function appIdOption(opts) {
    const v = opts['app-id'];
    if (v === undefined) return null;
    const t = String(v).trim();
    if (!/^[1-9]\d{0,9}$/.test(t)) throw usageError(`--app-id must be a whole number (got "${String(v).slice(0, 40)}")`);
    return Number(t);
}

/** What both writes answer, as the page reads it: nothing but the envelope's success. A failure-looking part nobody can read is an anomaly; the read-back then decides. */
export function parseCodeOnly(data, o) {
    return finishParse({}, o, answerAnomalies(o.envelope, data, []));
}

/** Run one creator write: the list read once (a state per target), ONE send, the list read again. `spec` as in coop-common.mjs runCoopWrite, plus appId and maxPages. */
export async function runAuthorWrite(spec, opts, ctx) {
    return runCoopWrite({
        idKind: 'user_id', maxTargets: 1, parse: parseCodeOnly,
        read: (t, ids) => readAuthorStates(t, ids, { appId: spec.appId, maxPages: spec.maxPages }),
        ...spec,
    }, opts, ctx);
}

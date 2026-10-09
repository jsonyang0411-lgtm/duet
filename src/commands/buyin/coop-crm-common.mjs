// Shared pieces of the 百应 达人库 (CRM) settings and tags — BY-12: `buyin coop-crm-auto-enter` (which creators are added to the shop's 达人库 automatically),
// `buyin coop-crm-tag-create`, `buyin coop-crm-tag-rename`, `buyin coop-crm-tag-delete` (the shop's tags for its creators) and the read `buyin crm-tags` (the tags' ids, which rename and delete
// need). This file is a helper module: it has no `run` and is registered nowhere. Nothing here sends anything by itself; a command does, through write-plan.mjs (one send, never retried, an
// independent read-back after it). The way the requests are built and the answers read is coop-common.mjs's (evidence grade B: the requests as the page's OWN front-end code builds them, read
// offline in the local bundle store on 2026-09-29; none of these writes has been captured on the wire and none has ever been sent).
//
// THE PAGE: 我的达人库 (/dashboard/daren-manager/list, page "daren-manager"). Its header has 自动添加设置 (a modal of four on/off switches) and 标签管理 (a drawer of the shop's tags). Both call the
// generated CRM client (`alliance_crm_api`), which POSTs JSON:
// CITE configs_api_6955da4a9a.js @240873 SaveAutoEnterConf(e,t){let r=`${this.uriPrefix}/alliance_crm_api/pc/conf/auto/save`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}GetAutoEnterNotice(e={},t){let r=`${this.uriPrefix}/alliance_crm_api/pc/conf/auto/notice`;return(0,i.Ro)(r,{method:o.UD,headers:o.A},t)}GrayscaleC
// CITE configs_api_6955da4a9a.js @240742 GetAutoEnterConf(e={},t){let r=`${this.uriPrefix}/alliance_crm_api/pc/conf/auto/get`;return(0,i.Ro)(r,{method:o.UD,headers:o.A},t)}SaveAutoEnterConf(e,t){let r=`${this.uriPrefix}/alliance_crm_api/pc/c
// CITE configs_api_6955da4a9a.js @241148 GrayscaleControl(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/alliance_crm_api/pc/conf/gray_scale${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}MobileQueryAuthorList(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/alliance_crm_api/mobile/manage/author_list${r}`;return(0,
// CITE configs_api_6955da4a9a.js @239653 BatchSaveTag(e,t){let r=`${this.uriPrefix}/alliance_crm_api/pc/tag/save`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}DeleteTag(e,t){let r=`${this.uriPrefix}/alliance_crm_api/pc/tag/delete`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}QueryTag(e,t){let r=(0,o.Xl)(e
// CITE configs_api_6955da4a9a.js @239908 QueryTag(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/alliance_crm_api/pc/tag/query${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}MGetFollower(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/alliance_crm_api/pc/follower/list${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}BatchUpda
//
// ---- 自动添加设置: four switches, saved as a whole list ----
// The modal's four switches are keyed by a switch type, 1 to 4:
// CITE 8867_06981e1ad9.js @149475 _={darenConnect:1,sale:2,noSale:3,pickDaren:4},g=e=>{var{title:n,storageKey:t}=e;return localStorage.getItem(t)?(0,a.jsx)(a.Fragment,{}):(0,a.jsx)(d.Z
// and each says, in the page's own words, what it does when it is on (1 达人广场建联达人, 2 自然出单达人, 3 历史带货未出单达人, 4 申样买样达人):
// CITE 8867_06981e1ad9.js @150844 p,{title:"\u81EA\u52A8\u6DFB\u52A0\u201C\u8FBE\u4EBA\u5E7F\u573A\u5EFA\u8054\u8FBE\u4EBA\u201D",tip:"\u5728\u8FBE\u4EBA\u5E7F\u573A\u67E5\u770B\u8FC7\u8054\u7CFB\u65B9\u5F0F\u3001\u53D1\u8D77\u8FC7\u9080\u7EA6\u5E26\u8D2
// CITE 8867_06981e1ad9.js @151264 p,{title:"\u81EA\u52A8\u6DFB\u52A0\u201C\u81EA\u7136\u51FA\u5355\u8FBE\u4EBA\u201D",tip:"\u6709\u672C\u5E97\u94FA\u5546\u54C1\u51FA\u5355\u8BB0\u5F55\u7684\u8FBE\u4EBA\uFF0C\u5C06\u5B9E\u65F6\u81EA\u52A8\u6DFB\u52A0\u81F
// CITE 8867_06981e1ad9.js @151578 p,{title:"\u81EA\u52A8\u6DFB\u52A0\u201C\u5386\u53F2\u5E26\u8D27\u672A\u51FA\u5355\u8FBE\u4EBA\u201D",tip:"\u5C06\u672C\u5E97\u94FA\u5546\u54C1\u6302\u8F66\u201C\u77ED\u89C6\u9891\u6216\u76F4\u64AD\u201D\uFF0C\u4F46\u668
// CITE 8867_06981e1ad9.js @152018 p,{title:"\u81EA\u52A8\u6DFB\u52A0\u201C\u7533\u6837\u4E70\u6837\u8FBE\u4EBA\u201D",tip:"\u6709\u672C\u5E97\u94FA\u5546\u54C1\u7533\u6837\u4E70\u6837\u8BA2\u5355\u7684\u8FBE\u4EBA\uFF0C\u5C06\u5B9E\u65F6\u6DFB\u52A0\u81F
// (1, 2 and 4 add the creators "in real time", 3 adds them "the next day"), and the modal's banner says that turning switches off does not undo anything (「开启后符合条件的达人将自动添加至达人库，
// 关闭后已添加达人不会自动移除。」):
// CITE 8867_06981e1ad9.js @150514 g,{title:"\u5F00\u542F\u540E\u7B26\u5408\u6761\u4EF6\u7684\u8FBE\u4EBA\u5C06\u81EA\u52A8\u6DFB\u52A0\u81F3\u8FBE\u4EBA\u5E93\uFF0C\u5173\u95ED\u540E\u5DF2\u6DFB\u52A0\u8FBE\u4EBA\u4E0D\u4F1A\u81EA\u52A8\u79FB\u9664\u3002
// A click on one switch sends ALL of them, not just the one clicked: the modal's state is a map of switch type → 0 / 1, the click sets one entry, and the save writes every entry of the map as
// { switch_type, switch_status } in the map's key order (ascending numbers). The success test is the envelope's `code` being 0 (the toast then says 已开启 / 已关闭):
// CITE 8867_06981e1ad9.js @149842 var o=Object.keys(e).map(n=>({switch_type:Number(n),switch_status:e[n]}));m.CrmApi.SaveAutoEnterConf({auto_enter_switch_list:o}).then(e=>{var{code:o}=e;0===o?s.ZP.success("".concat(t?"\u5DF2\u5173\u95ED":"\u5DF2\u5F00\u542F").concat(n)):s.Z
// The map is filled from GET conf/auto/get (data.auto_enter_switch_list, entries { switch_type, switch_status }); the page reads it only when the grayscale control (GET conf/gray_scale?biz_id=1,
// data.scale_status; the page's default when the field is absent is 1) says 1:
// CITE 8867_06981e1ad9.js @167145 Z=()=>{h.CrmApi.GetAutoEnterConf().then(e=>{var{data:n}=e,t=null==n?void 0:n.auto_enter_switch_list,o={};null==t||t.map(e=>{o[e.switch_type]=e.switch_status}),a(o)})};(0,l.useEffect)(()=>{Promise.all([h.CrmApi.GrayscaleControl({biz_id:1}),h.CrmApi.GetAutoEnterNotice()]).then(e=>{var t,i,a,
// CITE 8867_06981e1ad9.js @167355 GrayscaleControl({biz_id:1}),h.CrmApi.GetAutoEnterNotice()]).then(e=>{var t,i,a,[r,l]=e,d=null==l?void 0:null===(t=l.data)||void 0===t?void 0:t.switch_notice_list,s=null!==(a=null==r?void 0:null===(i=r.data)||void 0===i?void 0:i.scale_status)&&void 0!==a?a:1;d&&n(d),1===s&&Z(),A(s),setTime
// Captured shapes (2026-09-28, the page "daren-manager"; structure only): conf/auto/get → data { auto_enter_switch_list: [4 × { switch_type: int, switch_status: int }], set_status: int };
// conf/gray_scale?biz_id=1 → data { scale_status: int }. No write of these was ever captured.
//
// ---- 标签管理: the shop's tags ----
// The drawer lists the shop's tags (QueryTag: page 1, page_size 200 — the tag limit — and an optional name filter; the answer's data.tags, each row read as { id, name }), lets the operator type new
// names and edit the names of existing tags, and saves both with ONE call, BatchSaveTag({ tags }), a new tag as { name } and a renamed one as { name, id }. A tag's name is required and at most
// 10 characters (「限10个字」); the button 新增标签 is disabled once the tags (saved and being added) reach 200:
// CITE 2302_97692891e6.js @65105 CrmApi.QueryTag({page:1,page_size:u,name:e}));(0,n.z)(()=>{var e,l;(null==t?void 0:null===(e=t.data)||void 0===e?void 0:e.tags)&&(m.tagList=(null===(l=t.data)||void 0===l?void 0:l.tags)||[]),m.tagLoading=!1})}),function(t){return e.apply(this,arguments)}));var h=this;d(this,"setDrawerVisib
// CITE 2302_97692891e6.js @64423 var u=200,c=e=>new Promise(t=>{setTimeout(()=>{t("")},e)}),_=new class e{constructor(){d(this,"isSubAccount",!1),d(this,
// CITE 8867_06981e1ad9.js @217874 e.name&&s.push({name:e.name})});var c=!1;if(null==r||null===(i=r[1])||void 0===i||null===(t=i.tagList)||void 0===t||t.forEach(e=>{void 0!==e.origin&&e.origin!==e.name&&(c=!0,s.push({name:e.name,id:e.id}))}),!(null==s?void 0:s.length)){R();return}var u=(l=(0,o._)(function*(){yield b.Z.tagBa
// CITE 8867_06981e1ad9.js @221478 \u8BF7\u8F93\u5165\u6807\u7B7E\u5185\u5BB9\uFF0C\u965010\u4E2A\u5B57",maxLength:10,limit:10})})}),(0,r.jsx)(c.Z,{className:v.Z.iconWrapper,children:!0===a.confirm?(0,r.jsx)(_.ZP,{onClick:i,style:{fontSize:18},type:"Delet
// CITE 8867_06981e1ad9.js @220941 disabled:O>=b.S,style:{marginTop:24,marginBottom:20},onClick:()=>{Q.insert(0,{name:"",id:""})},children:[(0,r.jsx)(_.ZP,{type:"AddIcon"})," \u65B0\u589E\u6807\u7B7E"]})})}),(0,r.jsx)(y.fR,{form:Q,children:e=>e.map((e,n)=
// After a create the page reads the new tags' ids from the answer (data.tag_ids) to tick them, and it pauses half a second and re-reads the tag list:
// CITE 2302_97692891e6.js @58362 var[,o]=yield(0,j.Z)(b.Z.addTag(null===(l=e.state.value)||void 0===l?void 0:l.name));t();var r=(null==o?void 0:null===(i=o.data)||void 0===i?void 0:i.tag_ids)||[];(null!==(n=null==r?void 0:r.length)&&void 0!==n?n:0)>0&&$(e=>(0,F.uniq)(e.concat(r)))}}),function(e,t){return l.apply(this,argu
// Renaming a tag asks for a confirmation that names its reach — 「修改标签会影响到达人库中所有已打标达人，请谨慎操作（注意：打标达人过多时，会有一定的时间延迟）」 (a rename reaches every creator carrying the
// tag, and with many creators there is a delay):
// CITE 8867_06981e1ad9.js @218265 \u786E\u8BA4\u8981\u4FEE\u6539\u6807\u7B7E\u5417\uFF1F",width:480,content:"\u4FEE\u6539\u6807\u7B7E\u4F1A\u5F71\u54CD\u5230\u8FBE\u4EBA\u5E93\u4E2D\u6240\u6709\u5DF2\u6253\u6807\u8FBE\u4EBA\uFF0C\u8BF7\u8C28\u614E\u64CD\
// and so does a delete — one tag at a time, DeleteTag({ tag_ids: [the row's id] }), 「删除该标签会影响到达人库中所有已打标达人，请谨慎操作」:
// CITE 8867_06981e1ad9.js @219215 \u786E\u8BA4\u8981\u5220\u9664\u8BE5\u6807\u7B7E\u5417\uFF1F",content:"\u5220\u9664\u8BE5\u6807\u7B7E\u4F1A\u5F71\u54CD\u5230\u8FBE\u4EBA\u5E93\u4E2D\u6240\u6709\u5DF2\u6253\u6807\u8FBE\u4EBA\uFF0C\u8BF7\u8C28\u614E\u64C
// CITE 2302_97692891e6.js @65605 CrmApi.DeleteTag({tag_ids:[e]}));t&&s.ZP.success("\u5DF2\u5220\u9664"),yield c(500),yield g.getTagList(),(0,n.z)(()=>{g.tagLoading=!1})}),function(e){return l.apply(this,arguments)}));var x=this;d(this,"addTag",(_=(0,i._)(function*(e){
// A sub-account may only ADD tags (the page: 「子账号仅可新增标签，不可修改与删除历史已保存标签」); whether the platform refuses a sub-account's rename or delete is not known, and nothing here checks it:
// CITE 8867_06981e1ad9.js @220315 \u6CE8\u610F\uFF1A\u5F53\u524D\u4E3A\u5B50\u8D26\u53F7\uFF0C\u5B50\u8D26\u53F7\u4EC5\u53EF\u65B0\u589E\u6807\u7B7E\uFF0C\u4E0D\u53EF\u4FEE\u6539\u4E0E\u5220\u9664\u5386\u53F2\u5DF2\u4FDD\u5B58\u6807\u7B7E\u3002":"\u6CE8\
// Captured shape (2026-09-28; structure only; the shop had no tags then): tag/query?page=1&page_size=200 → data { has_more: boolean, total: int } — with no `tags` key at all when there are none.
// A non-empty answer's rows are known only from the page's code (`id` and `name`); nothing else about them is read here.
//
// WHAT IS NOT COVERED (listed in the handoff): importing an Excel file, recording offline sample orders, the batch add by Excel, and the single-creator edit drawer (SavePair carries the
// creator's contact details). Adding a creator to the 达人库 by its Douyin id, putting tags or a follower on creators and removing creators from the 达人库 are the commands of
// coop-crm-author-common.mjs (their read-back rows are known from the page's code only: no captured answer carries a tag or a follower).

import { usageError } from '../../errors.mjs';
import { objectField, readJson, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITE, answerAnomalies, finishParse, flagOf, idOf, isObject, kindOf, mismatch, postJson, textOf, wholeOf } from './coop-common.mjs';

export const PATHS = Object.freeze({
    gray: '/alliance_crm_api/pc/conf/gray_scale', autoGet: '/alliance_crm_api/pc/conf/auto/get', autoSave: '/alliance_crm_api/pc/conf/auto/save',
    tagQuery: '/alliance_crm_api/pc/tag/query', tagSave: '/alliance_crm_api/pc/tag/save', tagDelete: '/alliance_crm_api/pc/tag/delete',
});

// ---------------------------------------------------------------------------------------------------------------------
// 自动添加设置

/** The four switches by their switch type: the name the command takes, the page's label, and what the page says the switch does when it is on. */
export const SWITCHES = Object.freeze({
    1: Object.freeze({ name: 'connected', label: '达人广场建联达人', effect: 'creators whose contact details were viewed, who were invited to carry goods or chatted with online in 达人广场 are added to the 达人库 in real time' }),
    2: Object.freeze({ name: 'ordered', label: '自然出单达人', effect: 'creators with an order record for the shop\'s products are added to the 达人库 in real time' }),
    3: Object.freeze({ name: 'carted-no-order', label: '历史带货未出单达人', effect: 'creators of level L2 and above who put the shop\'s products in a video or a live but have no order yet are added to the 达人库 the next day' }),
    4: Object.freeze({ name: 'sampled', label: '申样买样达人', effect: 'creators with a sample-apply or sample-buy order for the shop\'s products are added to the 达人库 in real time' }),
});
export const SWITCH_NAMES = Object.freeze(Object.fromEntries(Object.entries(SWITCHES).map(([type, s]) => [s.name, Number(type)])));
export const STATE_WORDS = Object.freeze({ 0: 'off', 1: 'on' });
export const STATE_LIST = Object.freeze(Object.values(STATE_WORDS));
/** What turning a switch off does NOT do, in the page's words. */
export const OFF_NOTE = 'turning a switch off stops adding creators from then on; creators already added are not removed (the page: 关闭后已添加达人不会自动移除)';

/** GET conf/gray_scale?biz_id=1 — the page's own gate for the auto-add settings. Pure. */
export const grayRequest = () => buildRequest({ site: SITE, path: PATHS.gray, query: { biz_id: '1' } });
/** GET conf/auto/get — the four switches. Pure. */
export const autoGetRequest = () => buildRequest({ site: SITE, path: PATHS.autoGet });

/**
 * conf/auto/save: EVERY switch of the config as the page sends it — all the entries of `all` (Map switch type → status) in ascending type order, the switches in `changes` (Map type → status)
 * with their new status and the others with the status they were read with. Pure.
 */
export function autoSaveRequest(all, changes) {
    const list = [...all.keys()].sort((a, b) => a - b).map((type) => ({ switch_type: type, switch_status: changes.has(type) ? changes.get(type) : all.get(type) }));
    return postJson(PATHS.autoSave, { auto_enter_switch_list: list });
}

/** The gate's answer: data.scale_status, a whole number (1 is what the page needs to show and read the settings). */
export async function readScaleStatus(t, what = '达人库自动添加灰度') {
    const data = objectField(await readJson(t, SITE, grayRequest(), { what }), 'data', what);
    return wholeOf(data.scale_status, what, '"scale_status"');
}

/** The config's answer as { all: Map(switch type → status), setStatus }: every entry an object with a whole switch_type of 1 or more (each once) and a whole switch_status. */
export function autoConfig(json, what) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'auto_enter_switch_list', what);
    if (list.length === 0) throw mismatch(what, '"auto_enter_switch_list" is empty, and every answer seen carried the four switches');
    const all = new Map();
    list.forEach((row, i) => {
        if (!isObject(row)) throw mismatch(what, `entry ${i} of "auto_enter_switch_list" is ${kindOf(row)}, not an object`);
        const type = wholeOf(row.switch_type, what, `entry ${i} "switch_type"`);
        if (type < 1) throw mismatch(what, `entry ${i} "switch_type" is ${type}, not a switch type of 1 or more`);
        if (all.has(type)) throw mismatch(what, `switch type ${type} is listed twice`);
        all.set(type, wholeOf(row.switch_status, what, `entry ${i} "switch_status"`));
    });
    return { all, setStatus: data.set_status === undefined ? null : data.set_status };
}

export async function readAutoConfig(t, what) {
    return autoConfig(await readJson(t, SITE, autoGetRequest(), { what }), what);
}

/** What both writes of this file answer, as the page reads it: the envelope's success and nothing else. A failure-looking part nobody can read is an anomaly; the read-back then decides. */
export function parseCodeOnly(data, o) {
    return finishParse({}, o, answerAnomalies(o.envelope, data, []));
}

// ---------------------------------------------------------------------------------------------------------------------
// 标签

/** The tag limit of the page (its list is read with page_size = this, and 新增标签 is disabled at it). */
export const TAG_LIMIT = 200;
export const TAG_NAME_MAX = 10;

/** GET tag/query?page=1&page_size=200 (the drawer's own request; no name filter). Pure. */
export const tagQueryRequest = () => buildRequest({ site: SITE, path: PATHS.tagQuery, query: { page: '1', page_size: String(TAG_LIMIT) } });
/** POST tag/save: `tags` as the drawer builds it — { name } for a new tag, { name, id } for a renamed one. Pure. */
export const tagSaveRequest = (tags) => postJson(PATHS.tagSave, { tags });
/** POST tag/delete: the ids as the platform sent them (a text of digits stays a text, a number stays a number). Pure. */
export const tagDeleteRequest = (rawIds) => postJson(PATHS.tagDelete, { tag_ids: rawIds });

/**
 * A tag name from the command line or an agreement, checked the way the page's input checks it (required, at most 10 characters) plus what makes a name unreadable back: no space at either end,
 * no control character. Counted in characters (code points), as the page's 「限10个字」; the platform's own count may be stricter, and it answers if it is.
 */
export function tagName(raw, where) {
    if (typeof raw !== 'string' && typeof raw !== 'number') throw usageError(`${where}: the tag name must be text`);
    const text = String(raw);
    if (text === '') throw usageError(`${where}: the tag name must not be empty`);
    if (text !== text.trim()) throw usageError(`${where}: the tag name must not start or end with a space`);
    if (/[\u0000-\u001f\u007f]/.test(text)) throw usageError(`${where}: the tag name must not contain a control character`);
    const n = [...text].length;
    if (n > TAG_NAME_MAX) throw usageError(`${where}: the tag name is at most ${TAG_NAME_MAX} characters (the page's own limit, 限10个字); this one has ${n}`);
    return text;
}

/** The current name an operator approved (--from, or an agreement's "from"): any non-empty text, as the tag is named now (a tag always has a name, so an empty one can never match). */
export function approvedName(raw, where) {
    if (typeof raw !== 'string' && typeof raw !== 'number') throw usageError(`${where}: the approved name must be text`);
    const text = String(raw);
    if (text === '') throw usageError(`${where}: the approved name must not be empty (a tag always has a name)`);
    return text;
}

/**
 * The tag list's answer: { rows: [{ id (a text), rawId (as sent), name }], total, hasMore, complete }. `complete` is true only when the answer says there is nothing more (has_more false) AND the rows
 * are as many as its total: only then is a tag that is not among the rows proven absent. The answer with no `tags` key is the empty list, and only with a total of 0.
 */
export function tagList(json, what) {
    const data = objectField(json, 'data', what);
    const hasMore = flagOf(data.has_more, what, '"has_more"');
    const total = wholeOf(data.total, what, '"total"');
    if (total < 0) throw mismatch(what, `"total" is ${total}, not a count`);
    let list = [];
    if (data.tags === undefined) {
        if (total !== 0) throw mismatch(what, `"tags" is missing although "total" is ${total}`);
    } else {
        list = rowsField(data, 'tags', what);
    }
    const seen = new Set();
    const rows = list.map((row, i) => {
        if (!isObject(row)) throw mismatch(what, `row ${i} of "tags" is ${kindOf(row)}, not an object`);
        const id = idOf(row.id, what, `row ${i} "id"`);
        if (seen.has(id)) throw mismatch(what, `tag id ${id} is listed twice`);
        seen.add(id);
        // `raw` is the row as the platform sent it: the tag editor of the creators' batch edit sends whole tag rows back (coop-crm-author-common.mjs).
        return { id, rawId: row.id, name: textOf(row.name, what, `row ${i} "name"`), raw: row };
    });
    if (rows.length > total) throw mismatch(what, `${rows.length} tags came with a total of ${total}`);
    return { rows, total, hasMore, complete: !hasMore && rows.length === total };
}

export async function readTagList(t, what) {
    return tagList(await readJson(t, SITE, tagQueryRequest(), { what }), what);
}

/** How many of the tags of the first read (the baseline) are still there with the same name, leaving out `except` (ids): the check that a tag write did not touch the tags it was not about. */
export const keptCount = (baseline, rows, except = new Set()) => baseline.filter((b) => !except.has(b.id) && rows.some((r) => r.id === b.id && r.name === b.name)).length;

/** The answer of BatchSaveTag: data.tag_ids, when present, must be a list of ids (the page reads it as such); a create's answer with anything else is an anomaly and the read-back decides. */
export function parseTagSave(data, o) {
    const anomalies = answerAnomalies(o.envelope, data, ['tag_ids']);
    const ids = data?.tag_ids;
    if (ids !== undefined && ids !== null) {
        if (!Array.isArray(ids)) anomalies.push(`the answer's "tag_ids" is ${kindOf(ids)}, not a list`);
        else ids.forEach((v, i) => { if (!(typeof v === 'string' && /^\d{1,32}$/.test(v)) && !(Number.isSafeInteger(v) && v >= 0)) anomalies.push(`entry ${i} of the answer's "tag_ids" is ${kindOf(v)}, not an id`); });
    }
    return finishParse({}, o, anomalies);
}

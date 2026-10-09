// Shared pieces of the 百应 达人库 (CRM) writes that act on CREATORS of the shop's library — BY-12: `buyin coop-crm-author-add` (put a creator into the library by its Douyin id),
// `buyin coop-crm-author-remove` (take creators out of the library), `buyin coop-crm-author-follower` (batch change of the follower), `buyin coop-crm-author-tags-add` (batch add tags) and
// `buyin coop-crm-author-tags-set` (set the tags of one creator), and the read `buyin crm-followers` (the shop's followers, whose ids the follower change takes). This file is a helper module: it has no `run` and is registered nowhere. Nothing here sends anything by
// itself; a command does, through write-plan.mjs (one send, never retried, an independent read-back after it). The requests are built and the answers read the way coop-common.mjs does (evidence
// grade B: the requests as the page's OWN front-end code builds them, read offline in the local bundle store on 2026-09-30; none of these writes has been captured on the wire and none has ever
// been sent). Every CITE line is a slice of the bundle store (file, offset within 400 characters, at most 300 characters).
//
// THE PAGE: 我的达人库 (/dashboard/daren-manager/list, page "daren-manager"). Its table lists the creators the shop keeps (the captured read: `buyin crm-authors`), each row keyed by `pair_id`
// (the shop-creator pair: the stable key, unlike the creator's `uid`, an opaque token that differs from answer to answer). Selecting rows opens the table header's batch buttons — 批量变更跟进人,
// 批量添加标签, 批量移除 (and 批量邀约带货, which invites the creators and is outward: not covered) — and every row has 编辑 / 详情 / 移除. All of them go through the generated CRM client, which POSTs
// JSON (coop-common.mjs); the success test of the ones below is the envelope's `st` 0 (`code` 0), and the page reads nothing else from the answer:
// CITE configs_api_6955da4a9a.js @238781 MRemovePair(e,t){let r=`${this.uriPrefix}/alliance_crm_api/pc/remove/pairs`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}GetShopWhiteConf(e={},t){let r=`${this.uriPrefix}/alliance_crm_api/pc/shop/white_conf`;return(0,i.Ro)(r,{method:o.UD,headers:o.A}
// CITE configs_api_6955da4a9a.js @240184 BatchUpdatePairs(e,t){let r=`${this.uriPrefix}/alliance_crm_api/pc/pair/batch_update`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}GetRecommendTabList(e={},t){let r=`${this.uriPrefix}/alliance_crm_api/pc/recommend/tab/list`;return(0,i.Ro)(r,{method:o
// CITE configs_api_6955da4a9a.js @240042 MGetFollower(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/alliance_crm_api/pc/follower/list${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}BatchUpdatePairs(e,t){let r=`${this.uriPrefix}/alliance_crm_api/pc/pair/batch_update`;return(0,i.Ro)(r,{method:"POST",
//
// ---- 批量移除 (coop-crm-author-remove) ----
// The table header's 移除 takes the selected rows and sends their pair ids; a single row's 移除 sends [its pair id]. Both ask 「确认移除达人？」 first — 「移除后，达人在达人库中的信息将同步清除，
// 但不影响后续的沟通、样品、合作订单及商品动销」 (afterwards the creator's information in the library is cleared; later chats, samples, cooperation orders and product sales are not affected):
// CITE 8867_06981e1ad9.js @210479 CrmApi.MRemovePair({pair_ids:U.map(e=>null==e?void 0:e.pair_id)}).then(()=>{K((0,r._)((0,a._)({},o),{page:1})),et((0,r._)((0,a._)({},o),{page:1})),s.ZP.success("\u79FB\u9664\u6210\u529F")})}}))},ej=()=>{X([]),J([])};return(0,l.jsx)("div",{className:"filter-sticky-wrapper","data-sticky-stack":"daren-
// CITE 2302_97692891e6.js @49646 CrmApi.MRemovePair({pair_ids:[b.pair_id]}).then(()=>{j((0,n._)((0,i._)({},y),{page:1})),Z((0,n._)((0,i._)({},y),{page:1})),d.ZP.success("\u79FB\u9664\u6210\u529F")})}}))};return(0,a.jsxs)(a.Fragment,{children:[(0,a.jsxs)("div",{className:"operation",children:[(0,a.jsx)("span",{className:"click_btn",
// CITE 8867_06981e1ad9.js @164028 \u79FB\u9664\u540E\uFF0C\u8FBE\u4EBA\u5728\u8FBE\u4EBA\u5E93\u4E2D\u7684\u4FE1\u606F\u5C06\u540C\u6B65\u6E05\u9664\uFF0C\u4F46\u4E0D\u5F71\u54CD\u540E\u7EED\u7684\u6C9F\u901A\u3001\u6837\u54C1\u3001\u5408\u4F5C\u8BA2\u5355\u53CA\u5546\u54C1\u52A8\u9500",okText:" \u786E\u8BA4\u79FB\u9664",cancelText:
// The answer is not read (`.then(() => success)`): a rejected call is the failure. The read-back is the library list itself: a removal is proven only by reading the whole list without the creator.
//
// ---- 批量变更跟进人 (coop-crm-author-follower) ----
// The dialog lists the shop's followers (MGetFollower, 50 to a page: page, name, page_size; the answer's data.followers — each row { id, name, job_title } — data.page and data.has_more),
// lets the operator tick at most 5, and on 确定 asks 「确认要为已选的 N位 达人变更跟进人？」 — 「变更跟进人后，将覆盖达人原有跟进人，请谨慎操作。」 (the new followers REPLACE the creator's old
// ones) — and sends every selected creator's pair id with the ticked followers as { id, name } exactly as the follower list gave them. Nothing is sent unless at least one follower is ticked, so the
// page cannot clear a creator's followers. (The page: once a follower is assigned, only the administrators and the followers can see and edit the creator's information.)
// CITE 8867_06981e1ad9.js @200849 CrmApi.MGetFollower({page:L.current,name:e,page_size:50}));(null==t?void 0:t.data)&&(O(e=>{var n;return M(e.concat((null===(n=t.data)||void 0===n?void 0:n.followers)||[]),"id")}),L.current=(null===(n=t.data)||void 0===n?void 0:n.page)+1,k(!!t.data.has_more)),S(!1)}}),function(e){return n.apply(this,
// CITE 8867_06981e1ad9.js @201378 \u786E\u8BA4\u8981\u4E3A\u5DF2\u9009\u7684 ".concat(null!==(e=null==w?void 0:w.length)&&void 0!==e?e:0,"\u4F4D \u8FBE\u4EBA\u53D8\u66F4\u8DDF\u8FDB\u4EBA\uFF1F"),content:(0,i.jsx)("div",{children:(0,i.jsx)("p",{children:"\u53D8\u66F4\u8DDF\u8FDB\u4EBA\u540E\uFF0C\u5C06\u8986\u76D6\u8FBE\u4EBA\u539F\
// CITE 8867_06981e1ad9.js @201845 is_cover_follower:!0,pair_ids:null==w?void 0:w.map(e=>e.pair_id),followers:D.map(e=>({id:e.id,name:e.name}))}));n&&(l.ZP.success((0,i.jsxs)(i.Fragment,{children:["\u5DF2\u4E3A ",(0,i.jsx)("span",{styl
// CITE 8867_06981e1ad9.js @202537 \u6700\u591A\u53EF\u9009",5,"\u4E2A\uFF09"]}),(0,i.jsx)(s.Z,{children:(0,i.jsxs)(c.Z,{size:8,children:[(0,i.jsx)(u.Z,{onClick:V,type:"primary",style:{marginLeft:"auto"},children:"\u786E\u5B9A"}),(0,i.
// CITE 8867_06981e1ad9.js @202795 title:"\u8DDF\u8FDB\u4EBA (\u5171".concat(null!==(y=null==E?void 0:E.length)&&void 0!==y?y:0,"\u4EBA)"),dataIndex:"name"},{title:"\u5C97\u4F4D\u540D\u79F0",dataIndex:"job_title"}],F=D.map(e=>e.id);ret
//
// ---- 批量添加标签 (coop-crm-author-tags-add) and 编辑标签 (coop-crm-author-tags-set) ----
// One tag editor serves both. It lists ALL the shop's tags (QueryTag, the list `crm-tags` reads), ticks the ones the row already carries when it edits ONE creator, and on 确定 sends the ticked
// tags as whole tag rows (as the tag list gave them, in the list's order) with the selected creators' pair ids. `is_cover_tag` is true for the single-creator edit (the ticked tags REPLACE the
// creator's tags) and false for the batch (the ticked tags are ADDED, the creator's own stay). At most 20 can be ticked (the checkboxes disable at 20). The single-creator button opens the editor
// on ONE row, the batch button on the selected rows:
// CITE 2302_97692891e6.js @58797 CrmApi.BatchUpdatePairs({pair_ids:null==z?void 0:z.map(e=>e.pair_id),tags:e,is_cover_tag:"daren"===B,is_cover_follower:!1}));t&&r.ZP.success("batch"===B?"\u6279\u91CF\u7F16\u8F91\u6210\u529F":"\u7F16\u8F91\u6210\u529F")}null==O||O(e),null==V||V(),Y(!1)}),function(){return S.apply(this,arguments)}),e
// CITE 2302_97692891e6.js @58167 ["daren","add"].includes(B)){var e;$(null===(e=T||[])||void 0===e?void 0:e.map(e=>e.id))}else $([])}},[G,z]);var ee=(l=(0,i._)(function*(e,t){var l,i,n,[a]=yield(0,j.Z)(e.validateValue());if(!a){var[,o]=yield(0,j.Z)(b.Z.addTag(null===(l=e.state.value)||void 0===l?void 0:l.name));
// CITE 2302_97692891e6.js @63198 disabled:(null==Q?void 0:Q.length)>=20&&!Q.find(e=>e===l),value:l})}),(0,a.jsx)(d.Z,{style:{position:"relative",top:"-2px"},flex:1,children:t})]},e.id)})})]})})]})]})});t.Z=(0,S.Pi)(T)},135023:functio
// CITE 8867_06981e1ad9.js @214803 type:"batch",showValue:!1,okCallback:ed,darenList:U,value:[],ref:ef}),(0,l.jsx)(L.Z,{darenList:U,visible:eg,okCallback:ed,onVisibleChange:eh})]})})})},683500:function(e,n,t){"use strict";t.d(n,{h:function(){return x}});var o=t("477644"),i=t("175361"),a=t("7723
// The single-creator edit is offered on a row (value: that row's own `tags`); the page's editor is the same component, `type:"daren"`:
// CITE 2302_97692891e6.js @47896 value:d.tags})})}},565130:function(e,t,l){"use strict";l.d(t,{BX:function(){return r.B},E2:function(){return o.E2},j5:function(){return d},mA:function(){return s.m}});var i=l("772322");l("218571");var
//
// ---- 单独添加 (coop-crm-author-add) ----
// 「添加达人」 › 单独添加: the operator types a creator's Douyin id (or nickname) into the selector; the page asks the creator plaza's search for it (a GET of seekAuthor with type 1, page 1, an empty
// search_id and the typed text, and it keeps the first ten rows) and, when a row is picked, keeps ONLY the row's uid and aweme_id as the creator (`author_info`). The uid is an opaque token that
// differs from answer to answer, so it can only be had by searching now. Before the form is accepted the page asks whether the creator is in the library already (PairDetail by that uid; an answer
// with data is 「已添加过该达人」). The form then adds what the operator filled in — tags (whole tag rows, as the editor sends them), a follower list ({ id, name }), a remark of at most 100
// characters, 重点关注 (is_focus true; false is dropped) and, which this file never sends, the creator's phone, WeChat id and address — and 添加 sends ONE SavePair: { pair: { tags, remark?,
// is_focus?, followers?, author: { uid, aweme_id }, coop_status, sub_coop_status }, scene }. A form with no 合作状态 chosen sends coop_status 1 (NotConnected, 待建联) and sub_coop_status 0; scene is
// 2 (CRMSingle); the page counts the answer a success when its `code` is 0:
// CITE 8867_06981e1ad9.js @191914 au)({type:1,page:1,search_id:"",query:e}).then(e=>{var n=e.data.list;n&&n.length>10&&(n.length=10),h((0,i._)((0,o._)({},e.data),{list:n})),M(!0)})},w=e=>{u.square_api_serviceClient.ContactDetail({uid:e}).then(e=>{var{data:{we_chat:n="",phone:t=""}={}}=e;n&&(null==p||p.setFieldValue("we_chat",n)),t&&
// CITE smallShop_14614dd942.js @3815809 function eS(t){return eP.apply(this,arguments)}function eP(){return(eP=(0,_._)(function*(t){return(0,x.U2)("".concat(A.pB2,"/api/authorStatData/seekAuthor"),{params:t}).then(x.DB)})).apply(this,arguments)}function eC(t){return ek.apply(this,arguments)}function ek(){return(ek=(0,_._)(function*(t){ret
// CITE 8867_06981e1ad9.js @192640 null==p||p.setFieldValue("author_info",{uid:null!=e?e:"",aweme_id:null!==(l=null==n?void 0:null===(a=n.author_base)||void 0===a?void 0:a.aweme_id)&&void 0!==l?l:""}),null==p||p.validateFields();try{var t,o,i,a,r,l,d,s=JSON.parse(null!==(d=localStorage.getItem("search_connect_storage"))&&void 0!==d?d
// CITE 8867_06981e1ad9.js @153622 CrmApi.PairDetail({uid:null==n?void 0:n.uid}).then(n=>{n.data?t(Error("\u5DF2\u6DFB\u52A0\u8FC7\u8BE5\u8FBE\u4EBA")):e("")}).catch(()=>{e("")})}):Promise.resolve()}],children:(0,r.jsx)(w.Q,{baseForm:t,selectStyle:E})}),(0,r.jsx)(u.Z.Item,{label:"\u624B\u673A\u53F7",name:"phone",rules:[{validator:(e,
// CITE 8867_06981e1ad9.js @161867 pair:(0,a._)((0,i._)({tags:(null==r?void 0:r.tags)||[]},l),{coop_status_arr:void 0,followers:r.followers,author:(0,i._)({address:r.address,phone:r.phone,we_chat:r.we_chat},r.author_info),coop_status:null!==(t=null===(e=l.coop_status_arr)||void 0===e?void 0:e[0])&&void 0!==t?t:A.SR.NotConne
// CITE 8867_06981e1ad9.js @162327 N.CrmApi.SavePair(d).then(e=>{0===e.code&&(g.ZP.success("\u8FBE\u4EBA\u4FDD\u5B58\u6210\u529F"),p((0,a._)((0,i._)({},c),{page:1})),_((0,a._)((0,i._)({},c),{page:1})),k.resetFields(),S.resetFields(),m(!1))})}}),function(){return e.apply(this,arguments)});return(0,r.jsxs)(r.Fragment,{children:[(0,r.js
// CITE 8867_06981e1ad9.js @156124 name:"followers",children:(0,r.jsx)(z.Z,{style:{width:400},values:[],onChange:(e,n)=>{t.setFieldValue("followers",n.map(e=>({id:e.value,name:e.label}))),l()}})}),(0,r.jsx)(u.Z.Item,{label:"\u5907\u6CE8\u4FE1\u606F",name:"remark",rules:[{type:"string",max:100,message:"\u5B57\u6570\u8D85\u51FA\u9650\u
// CITE 8867_06981e1ad9.js @156339 name:"remark",rules:[{type:"string",max:100,message:"\u5B57\u6570\u8D85\u51FA\u9650\u5236"}],style:{marginBottom:3},children:(0,r.jsx)(S,{limit:100,placeholder:"\u8BF7\u8F93\u5165",style:E})}),(0,r.js
// CITE 2302_97692891e6.js @7890 NotConnected:1,InCommunication:2,SendSample:3,InCooperation:4,CooperationFinished:5,WaitOrder:6,SaleOrder:7},a={Replied:1,NotReplied:2,Rejected:3,HasIntention:4,FirstCoop:5,MultiCoop:6},o={Shop:0},r={
// CITE 2302_97692891e6.js @8108 CRMSingle:2,AuthorProfile:3,IM:4,Auto:5,SQUARE:6,IntelligentRecommend:7,CRMRecommend:8,MobileDouDianSquare:12,MobileDouD
// What is NOT sent: the creator's phone, WeChat id and address (personal data the operator would have to supply), a 合作状态 other than the page's default, and the selector's optional look-up
// of the creator's contact details (which the page makes only when the operator switched it on, and which spends a quota). The read-back is the library list again, by the creator's Douyin id:
// the creator must appear, with the tags, followers and remark that were asked for.
//
// ---- THE LIST THE COMMANDS READ (and read back) ----
// The library list is the one `buyin crm-authors` reads: GET /alliance_crm_api/pc/manage/author_list?page&page_size (captured 2026-09-28: page=1&page_size=10, nothing else). The page's own
// request builder puts `page` and `page_size` first and adds filters only when the operator sets one (tag_ids, follower_ids, name_or_id …: none is used here); its pager offers 10, 20, 50 and
// 100 rows a page, and its first request is page 1 of 10:
// CITE 2302_97692891e6.js @67117 page:null!==(u=null==e?void 0:e.page)&&void 0!==u?u:1,page_size:e.page_size,name_or_id:e.name_or_id,author_levels:(null===(l=e.author_levels)||void 0===l?void 0:l.join(","))||void 0,tag_ids:(null===(i
// CITE 2302_97692891e6.js @68329 authorListRequest:{page:1,page_size:10,coop_status:s.SR.All},savePairRequest:{},activityKey:"all_cnt"}),(e,t)=>({setOid(t){e.setState({oid:t})},setUid(t){e.setS
// CITE 8867_06981e1ad9.js @199555 pageSizeOptions:["10","20","50","100"],showTotal:e=>"\u5171".concat(e,"\u4F4D\u8FBE\u4EBA"),showSizeChanger:!0,onChange:(e,n)=>{S((0,i._)((0,o._)({},Z),{page:e,page_size:n})),O((0,i._)((0,o._)({},Z),{
// So this file asks for page_size 10 unless the operator picks another of the pager's sizes (`--page-size`; only 10 has been seen on the wire), and reads page after page until the answer's own total is
// reached. WHAT A ROW CARRIES that these commands read: `pair_id` (a text of digits in every captured row), `author.aweme_id` (the creator's Douyin id, a text), `follower` { id, name } (captured:
// id "0" and name "" on every captured row — the state of a creator nobody follows), `coop_status_info.coop_status`, `remark.str`; and, from the page's code only — no captured row has either, the
// shop having no tags and no followers assigned — `tags` (a list of tag rows: the column renders each `name` and keys it by `id`) and `follower_list` (a list of { id, name }: the follower column
// prefers it and falls back to `follower`):
// CITE 2302_97692891e6.js @51595 title:"\u6807\u7B7E",width:200,align:"left",label:"\u6807\u7B7E",locked:!1,sortable:!0,key:"tags",groupKey:"base_setting",render:(e,t)=>(0,i.jsx)("div",{children:(0,i.jsx)(n.mA,{record:t})})},{title:"\u6DFB\u52A0\u6765\u6E90",align:"left",sortable:!0,label:"\u6DFB\u52A0\u6765\u6E90",locked:!1,width:
// CITE 2302_97692891e6.js @55312 follower_list)||void 0===l?void 0:l.map(e=>e.name).join("/"))||(null===(n=t.follower)||void 0===n?void 0:n.name)||"-";return(0,i.jsx)(r.Z.Auto,{title:a,children:a})}},{title:"\u5907\u6CE8",width:120,align:"left",defaultChecked:!1,label:"\u5907\u6CE8",groupKey:"other",sortable:!0,key:"remark",render:
// A row without tags (and one without a follower_list) carries no such key, as the captured rows show; so a row that has none reads as "no tags" / "no follower", and a row that has one must have it
// in the shape above or the answer is SCHEMA_MISMATCH. What a creator with ONE follower looks like (`follower` alone, or `follower_list` too) is not known: a follower_list, when it is a
// non-empty list, is read first, like the page; else `follower` counts unless its id is "0". The read-back is therefore only as good as this reading — it is grade B until an answer with a tag
// and a follower has been seen (the handoff asks for it).
//
// A page that is not the size asked for is not read on: the platform may cap the page size, and rows skipped would look absent. Every page must hold min(page_size, what is left of the total) rows,
// the total must not change from page to page, and no pair may come twice; a read that breaks one is UNSTABLE, and only a complete, stable read proves that a creator is not in the library.

import { usageError } from '../../errors.mjs';
import { positiveInt } from '../../args.mjs';
import { objectField, readJson, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { keyKinds, totalCoversRows } from './authors-common.mjs';
import { SITE, answerAnomalies, finishParse, flagOf, idOf, isObject, kindOf, mismatch, postJson, textOf, wholeOf } from './coop-common.mjs';

/**
 * What a preview and a result print of the library requests that carry people: the request as it is sent, except that the NAME of a follower (a member of the shop's staff) is not printed
 * (`{ id, name: "<name not printed>" }`: the id, which the preview's currentValue / desiredValue also give, is what identifies them) and a tag row shows its id and name only — every other
 * key of the row as the platform sent it (counts and the like) is a placeholder. A placeholder agrees with whatever was sent there, so the framework's check that the description does not
 * contradict the request still passes, and the request that is sent is untouched. `description` is describeOf's plain { method, path, query?, body? }.
 */
export const NAME_NOT_PRINTED = '<name not printed>';
const OTHER_KEY_NOT_PRINTED = '<not printed>';
const showFollower = (f) => (isObject(f) ? { ...f, name: NAME_NOT_PRINTED } : f);
const showTag = (row) => (isObject(row) ? Object.fromEntries(Object.entries(row).map(([k, v]) => [k, k === 'id' || k === 'name' ? v : OTHER_KEY_NOT_PRINTED])) : row);
export function describeCrm(description) {
    const body = description.body;
    if (!isObject(body)) return description;
    const fix = (holder) => ({
        ...holder, ...(Array.isArray(holder.followers) ? { followers: holder.followers.map(showFollower) } : {}), ...(Array.isArray(holder.tags) ? { tags: holder.tags.map(showTag) } : {}),
    });
    return { ...description, body: isObject(body.pair) ? { ...body, pair: fix(body.pair) } : fix(body) };
}

export const PATHS = Object.freeze({
    list: '/alliance_crm_api/pc/manage/author_list', followers: '/alliance_crm_api/pc/follower/list',
    batch: '/alliance_crm_api/pc/pair/batch_update', remove: '/alliance_crm_api/pc/remove/pairs',
    seek: '/api/authorStatData/seekAuthor', save: '/alliance_crm_api/pc/save/pair',
});
/** SavePair's scene for the single add (CRMSingle), the status of a creator added without one (NotConnected, 待建联) and the remark's length limit (the form's own rule). */
export const SCENE_CRM_SINGLE = 2;
export const COOP_NOT_CONNECTED = 1;
export const REMARK_MAX = 100;
/** The page sizes the pager offers; only 10 has been seen on the wire. */
export const PAGE_SIZES = Object.freeze([10, 20, 50, 100]);
export const DEFAULT_PAGE_SIZE = 10;
export const DEFAULT_MAX_PAGES = 30;
export const MAX_PAGES_LIMIT = 200;
/** The most creators one run takes: the largest page the pager offers (the batch buttons act on the selected rows of a page). */
export const MAX_TARGETS = 100;
/** The most tags the editor lets one save carry (its checkboxes disable at 20). */
export const MAX_TAGS = 20;
/** The most followers the dialog lets one save carry (「最多可选5个」). */
export const MAX_FOLLOWERS = 5;
/** The follower list's page size (the dialog always asks for 50) and how many of its pages a read takes. */
export const FOLLOWER_PAGE_SIZE = 50;
export const FOLLOWER_MAX_PAGES = 10;

// ---------------------------------------------------------------------------------------------------------------------
// Requests

/** GET author_list — the page's own request: page and page_size, in that order. Pure. */
export const authorListRequest = (page, pageSize) => buildRequest({ site: SITE, path: PATHS.list, query: { page: String(page), page_size: String(pageSize) } });
/** GET follower/list — the dialog's own request (the name filter, the page's search box, is not sent). Pure. */
export const followerListRequest = (page) => buildRequest({ site: SITE, path: PATHS.followers, query: { page: String(page), page_size: String(FOLLOWER_PAGE_SIZE) } });
/** POST remove/pairs: { pair_ids }. Pure. */
export const removeRequest = (pairIds) => postJson(PATHS.remove, { pair_ids: pairIds });
/** POST pair/batch_update, the follower change: keys in the page's order; `followers` are { id, name } as the follower list gave them. Pure. */
export const followerRequest = (pairIds, followers) => postJson(PATHS.batch, { is_cover_tag: false, is_cover_follower: true, pair_ids: pairIds, followers: followers.map((f) => ({ id: f.rawId, name: f.name })) });
/** GET seekAuthor — the selector's own search: type 1, page 1, an empty search_id and the typed text, in that order. Pure. */
export const seekRequest = (query) => buildRequest({ site: SITE, path: PATHS.seek, query: { type: '1', page: '1', search_id: '', query } });
/**
 * POST save/pair — the single add as the form builds it: the tags (whole rows), the remark and 重点关注 when they were filled in, the followers ({ id, name }) when some were picked, the creator as
 * { uid, aweme_id } only, coop_status NotConnected and sub_coop_status 0, and scene CRMSingle. Pure.
 */
export const saveRequest = ({ tagRows, remark, focus, followers, uid, awemeId }) => postJson(PATHS.save, {
    pair: {
        tags: tagRows, ...(remark === null ? {} : { remark }), ...(focus ? { is_focus: true } : {}), ...(followers.length === 0 ? {} : { followers: followers.map((f) => ({ id: f.rawId, name: f.name })) }),
        author: { uid, aweme_id: awemeId }, coop_status: COOP_NOT_CONNECTED, sub_coop_status: 0,
    },
    scene: SCENE_CRM_SINGLE,
});
/** POST pair/batch_update, the tag edit: keys in the page's order; `tags` are whole tag rows as the tag list gave them; `cover` is true for the single-creator edit. Pure. */
export const tagsRequest = (pairIds, tagRows, cover) => postJson(PATHS.batch, { pair_ids: pairIds, tags: tagRows, is_cover_tag: cover, is_cover_follower: false });

// ---------------------------------------------------------------------------------------------------------------------
// Ids and texts

const compareIds = (a, b) => { const x = BigInt(a); const y = BigInt(b); return x < y ? -1 : x > y ? 1 : 0; };
/** Ids (texts of digits) in numeric order, each once. */
export const sortedIds = (ids) => [...new Set(ids)].sort(compareIds);
/** The ids as the one text a preview prints and an approval quotes: ascending, comma-joined; `none` says the empty set. */
export const idsText = (ids, none) => (ids.length === 0 ? none : sortedIds(ids).join(','));
export const TAGS_NONE = 'none';
/** What a creator no-one follows reads (in parentheses: not a value a follower change can write, so a restore is not offered for it). */
export const FOLLOWERS_NONE = '(none)';

const ID_TEXT = /^[1-9]\d{0,31}$/;

/**
 * A list of ids from the command line or an agreement ("12,34"): texts of digits without a leading zero, each once, at most `max`. `where` names the option for the error.
 * With `noneWord` the word alone stands for the empty set (an empty list): [].
 */
export function parseIds(raw, { where, max, noneWord = null }) {
    if (typeof raw !== 'string' && typeof raw !== 'number') throw usageError(`${where} must be a list of ids (digits, separated by commas)`);
    const text = String(raw).trim();
    if (noneWord !== null && text.toLowerCase() === noneWord) return [];
    const ids = text.split(',').map((s) => s.trim());
    if (ids.length === 0 || ids.some((s) => s === '')) throw usageError(`${where} must be a list of ids (digits, separated by commas)${noneWord ? ` or "${noneWord}"` : ''}`);
    for (const id of ids) {
        if (!/^\d{1,32}$/.test(id)) throw usageError(`${where}: "${id.slice(0, 40)}" is not an id (digits only)`);
        if (!ID_TEXT.test(id)) throw usageError(`${where}: "${id}" is not an id (no leading zeros, and not zero)`);
    }
    if (new Set(ids).size !== ids.length) throw usageError(`${where} names the same id twice`);
    if (ids.length > max) throw usageError(`${where} names ${ids.length} ids; the page takes at most ${max}`);
    return ids;
}

/** --page-size: one of the pager's sizes (default 10, the one seen on the wire). */
export function pageSizeOption(opts) {
    const n = positiveInt(opts, 'page-size', DEFAULT_PAGE_SIZE);
    if (!PAGE_SIZES.includes(n)) throw usageError(`--page-size must be one of ${PAGE_SIZES.join(', ')} (the sizes the page's pager offers; only ${DEFAULT_PAGE_SIZE} has been seen on the wire)`);
    return n;
}
/** --max-pages: how many pages of the library list a read may take. */
export function maxPagesOption(opts) {
    const n = positiveInt(opts, 'max-pages', DEFAULT_MAX_PAGES);
    if (n > MAX_PAGES_LIMIT) throw usageError(`--max-pages is at most ${MAX_PAGES_LIMIT}`);
    return n;
}
export const PAGING_OPTIONS = { 'page-size': { type: 'string' }, 'max-pages': { type: 'string' } };
export const PAGING_HELP = `  --page-size <n>      rows per request of the 达人库 list read to find the creators: ${PAGE_SIZES.join(' | ')} (the pager's sizes; default ${DEFAULT_PAGE_SIZE}, the only one seen on the wire)
  --max-pages <n>      pages of the list a read may take (default ${DEFAULT_MAX_PAGES}, at most ${MAX_PAGES_LIMIT}); a creator not found within them is not claimed absent`;

// ---------------------------------------------------------------------------------------------------------------------
// The list's answer

/**
 * One page of the library list, checked against the shape seen (and against the page size asked for): { list, total }. `list` are the raw rows.
 * The answer must carry data.author_list (rows with a text pair_id), data.total (a count that covers the rows) and data.status_cnt (an object; unused here, present in the capture);
 * the page must hold exactly the rows its place in the total calls for.
 */
export function authorPage(json, what, { page, pageSize }) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'author_list', what, { id: 'pair_id' });
    keyKinds(list, what, { pair_id: 'string' });
    if (new Set(list.map((r) => r.pair_id)).size !== list.length) throw mismatch(what, 'the page lists the same pair twice');
    const total = totalField(data, 'total', what);
    totalCoversRows(what, list, total);
    objectField(data, 'status_cnt', what);
    const expected = Math.max(0, Math.min(pageSize, total - (page - 1) * pageSize));
    if (list.length !== expected) {
        throw mismatch(what, `the page holds ${list.length} rows, but page ${page} of ${total} at ${pageSize} a page should hold ${expected}: the platform did not honour the page size${pageSize === DEFAULT_PAGE_SIZE ? '' : ` (try --page-size ${DEFAULT_PAGE_SIZE}, the size seen on the wire)`}`);
    }
    return { list, total };
}

function idList(v, what, where, key) {
    if (!Array.isArray(v)) throw mismatch(what, `${where} is ${kindOf(v)}, not a list`);
    const ids = v.map((e, i) => {
        if (!isObject(e)) throw mismatch(what, `entry ${i} of ${where} is ${kindOf(e)}, not an object`);
        textOf(e.name, what, `entry ${i} of ${where} "name"`);
        return idOf(e[key], what, `entry ${i} of ${where} "${key}"`);
    });
    if (new Set(ids).size !== ids.length) throw mismatch(what, `${where} names the same id twice`);
    return ids;
}

/**
 * One library row, read as far as these commands need it (and as the page's code reads the parts no capture shows): a pair id, the creator's Douyin id, the tag ids, the follower ids, the
 * cooperation status and whether a remark exists. Never the creator's name, contact, avatar or the remark's text. `tagsText` and `followersText` are what a preview prints and an
 * approval quotes.
 */
export function authorRow(raw, what, where) {
    if (!isObject(raw)) throw mismatch(what, `${where} is ${kindOf(raw)}, not an object`);
    const pairId = idOf(raw.pair_id, what, `${where} "pair_id"`);
    const author = raw.author;
    if (!isObject(author)) throw mismatch(what, `${where} has "author" as ${kindOf(author)}, not an object`);
    const awemeId = textOf(author.aweme_id, what, `${where} "author.aweme_id"`);
    const follower = raw.follower;
    if (!isObject(follower)) throw mismatch(what, `${where} has "follower" as ${kindOf(follower)}, not an object`);
    const followerId = idOf(follower.id, what, `${where} "follower.id"`);
    textOf(follower.name, what, `${where} "follower.name"`);
    const coop = raw.coop_status_info;
    if (!isObject(coop)) throw mismatch(what, `${where} has "coop_status_info" as ${kindOf(coop)}, not an object`);
    const coopStatus = wholeOf(coop.coop_status, what, `${where} "coop_status_info.coop_status"`);
    if (coop.sub_coop_status !== undefined) wholeOf(coop.sub_coop_status, what, `${where} "coop_status_info.sub_coop_status"`);
    const remark = raw.remark;
    if (!isObject(remark)) throw mismatch(what, `${where} has "remark" as ${kindOf(remark)}, not an object`);
    const remarkText = textOf(remark.str, what, `${where} "remark.str"`);
    const tagIds = raw.tags === undefined ? [] : idList(raw.tags, what, `${where} "tags"`, 'id');
    let followerIds;
    if (raw.follower_list !== undefined && Array.isArray(raw.follower_list) && raw.follower_list.length > 0) followerIds = idList(raw.follower_list, what, `${where} "follower_list"`, 'id');
    else {
        if (raw.follower_list !== undefined && !Array.isArray(raw.follower_list)) throw mismatch(what, `${where} has "follower_list" as ${kindOf(raw.follower_list)}, not a list`);
        followerIds = followerId === '0' ? [] : [followerId];
    }
    // The 重点关注 flag: the list's own request filters on it (is_focus) and a creator's detail (PairDetail) shows it, but the page's row code never reads it and no captured row carries it; a row
    // that does carry a true / false is taken as it says, otherwise it is not shown (undefined).
    const isFocus = typeof raw.is_focus === 'boolean' ? raw.is_focus : undefined;
    return {
        pairId, rawPairId: raw.pair_id, awemeId, tagIds: sortedIds(tagIds), tagsText: idsText(tagIds, TAGS_NONE), followerIds: sortedIds(followerIds), followersText: idsText(followerIds, FOLLOWERS_NONE),
        coopStatus, hasRemark: remarkText !== '', remarkText, isFocus,
    };
}

/**
 * Read the library list page by page. With `untilFound` the read stops as soon as every wanted pair has been seen (a creator's presence needs no more; `isDone(rows)` says it instead when the
 * creator is looked for by something other than its pair); a pair that is never seen keeps it reading to the end of the list (a creator's ABSENCE needs all of it); without `untilFound`
 * it always goes to the end.
 * @returns {{ rows: Map<string, object>, total: number|null, pages: number, complete: boolean, stable: boolean, problems: string[] }}
 *   `complete`: every row of the total was read, the total never changed, no pair came twice — only then is a pair that was not seen absent.
 */
export async function scanAuthors(t, wanted, { pageSize, maxPages, what, untilFound, isDone = null }) {
    const rows = new Map();
    const problems = [];
    let total = null;
    let pages = 0;
    let readRows = 0;
    let stable = true;
    let reachedEnd = false;
    for (let page = 1; page <= maxPages; page += 1) {
        const label = `${what} page ${page}`;
        const json = await readJson(t, SITE, authorListRequest(page, pageSize), { what: label });
        const answer = authorPage(json, label, { page, pageSize });
        pages = page;
        if (total !== null && answer.total !== total) { stable = false; problems.push(`the total changed from ${total} to ${answer.total} while the list was read`); }
        total = answer.total;
        answer.list.forEach((raw, i) => {
            const row = authorRow(raw, label, `row ${i}`);
            if (rows.has(row.pairId)) { stable = false; problems.push(`pair ${row.pairId} came on two pages`); return; }
            rows.set(row.pairId, row);
        });
        readRows += answer.list.length;
        if (readRows >= total) { reachedEnd = true; break; }
        if (untilFound && (isDone === null ? [...wanted].every((id) => rows.has(id)) : isDone(rows))) break;
    }
    return { rows, total, pages, complete: reachedEnd && stable && rows.size === total, stable, problems };
}

/**
 * The states of the target creators for a write, as runCoopWrite's read wants them: `states` maps a pair id to its row, to null when the creator is absent (proven: a complete, stable
 * read of the whole list did not show it), and leaves it OUT when the read could not settle it (`why` says so). The read stops as soon as every target has been seen, and goes on to the
 * end of the list for one that has not (its absence needs all of it). `scan` is the read itself (its `rows` are every creator seen).
 */
export async function readCreators(t, asked, { pageSize, maxPages, phase }) {
    const wanted = new Set(asked);
    const scan = await scanAuthors(t, wanted, { pageSize, maxPages, what: `达人库 (${phase})`, untilFound: true });
    const states = new Map();
    const why = new Map();
    for (const id of asked) {
        const row = scan.rows.get(id);
        if (row) states.set(id, row);
        else if (scan.complete) { states.set(id, null); why.set(id, `pair ${id} is not in the 达人库 list (all ${scan.pages} page(s) were read, ${scan.total} creators); nothing would be sent for it`); }
        else if (!scan.stable) why.set(id, `pair ${id} was not found, and the list changed while it was read (${scan.problems[0]}): it cannot be told whether the creator is there; nothing would be sent for it`);
        else why.set(id, `pair ${id} was not found in the first ${scan.pages} page(s) of the 达人库 list (total ${scan.total}): raise --max-pages or --page-size; nothing would be sent for it`);
    }
    const notes = [`达人库 list: ${scan.pages} page(s) of ${pageSize} read, total ${scan.total}${scan.complete ? '' : scan.stable ? ' (stopped before the end)' : ' (UNSTABLE: it changed while it was read)'}`];
    return { states, why, notes, scan };
}

/**
 * A creator as one line for the preview: the Douyin id, the pair, the cooperation status code and HOW MANY tags and followers it has (never a name or a contact). The ids themselves are the
 * item's currentValue / desiredValue (a run's text masks every number of six digits or more that is not a target's id, so a tag or follower id would only read `<digits>` there).
 */
export const describeCreator = (s) => `creator ${s.awemeId} (pair ${s.pairId}): cooperation status ${s.coopStatus}; ${s.tagIds.length} tag(s); ${s.followerIds.length} follower(s)`;

/** The approved current value of a creator as --from / an agreement's "from" quotes it: the Douyin id (remove), or the tag / follower set as a preview prints it. */
export function approvedText(raw, where, { none, word }) {
    if (typeof raw !== 'string' && typeof raw !== 'number') throw usageError(`${where}: the approved value must be text`);
    const text = String(raw).trim();
    if (text === '') throw usageError(`${where}: the approved value must not be empty`);
    if (text.toLowerCase() === word || text === none) return none;
    return idsText(parseIds(text, { where, max: 1000 }), none);
}

/**
 * The creators of one search answer: [{ uid, awemeId, nickname }] from data.list, each row's author_base { uid, aweme_id, nickname }. Nothing else of a row is read (its contact fields, avatar
 * and figures are never looked at). The list must be a list of objects with an author_base carrying a text uid and a text aweme_id; the nickname is a text when present.
 */
export function seekRows(json, what) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'list', what);
    return list.map((row, i) => {
        if (!isObject(row)) throw mismatch(what, `row ${i} of "list" is ${kindOf(row)}, not an object`);
        const base = row.author_base;
        if (!isObject(base)) throw mismatch(what, `row ${i} has "author_base" as ${kindOf(base)}, not an object`);
        if (typeof base.uid !== 'string' || base.uid === '') throw mismatch(what, `row ${i} "author_base.uid" is ${kindOf(base.uid)}, not a text`);
        const awemeId = textOf(base.aweme_id, what, `row ${i} "author_base.aweme_id"`);
        const nickname = base.nickname === undefined || base.nickname === null ? null : textOf(base.nickname, what, `row ${i} "author_base.nickname"`);
        return { uid: base.uid, awemeId, nickname };
    });
}

/** The library rows that carry a Douyin id, out of a scan. */
export const byAweme = (scan, awemeId) => [...scan.rows.values()].filter((r) => r.awemeId === awemeId);

// ---------------------------------------------------------------------------------------------------------------------
// The follower list

/**
 * One page of the follower list: { rows: [{ id, rawId, name, jobTitle }], hasMore, page }. data.followers must be a list of objects with an id (a text of digits, or an exact number) and a name
 * (a text), data.has_more true or false, data.page the page asked for (the page counts on it: its next request is data.page + 1). Nothing was captured: this is the page's own reading.
 */
export function followerPage(json, what, { page }) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'followers', what);
    const hasMore = flagOf(data.has_more, what, '"has_more"');
    const answered = wholeOf(data.page, what, '"page"');
    if (answered !== page) throw mismatch(what, `"page" is ${answered}, not the ${page} that was asked for`);
    const seen = new Set();
    const rows = list.map((row, i) => {
        if (!isObject(row)) throw mismatch(what, `row ${i} of "followers" is ${kindOf(row)}, not an object`);
        const id = idOf(row.id, what, `row ${i} "id"`);
        if (seen.has(id)) throw mismatch(what, `follower ${id} is listed twice`);
        seen.add(id);
        const jobTitle = row.job_title === undefined || row.job_title === null ? null : textOf(row.job_title, what, `row ${i} "job_title"`);
        return { id, rawId: row.id, name: textOf(row.name, what, `row ${i} "name"`), jobTitle, raw: row };
    });
    return { rows, hasMore, page: answered };
}

/**
 * Read the follower list page by page: until every wanted id has been seen (`wanted`, a Set; null reads to the end), the answer says there is no more, or `maxPages` is spent.
 * @returns {{ rows: Map<string, object>, pages: number, complete: boolean }} `complete`: the answer said has_more false (so an id that is not in `rows` is not a follower).
 */
export async function readFollowers(t, { wanted = null, maxPages = FOLLOWER_MAX_PAGES, what = '达人库跟进人' } = {}) {
    const rows = new Map();
    let pages = 0;
    let complete = false;
    for (let page = 1; page <= maxPages; page += 1) {
        const label = `${what} page ${page}`;
        const answer = followerPage(await readJson(t, SITE, followerListRequest(page), { what: label }), label, { page });
        pages = page;
        for (const row of answer.rows) {
            if (rows.has(row.id)) throw mismatch(label, `follower ${row.id} is listed on two pages`);
            rows.set(row.id, row);
        }
        if (!answer.hasMore) { complete = true; break; }
        if (answer.rows.length === 0) throw mismatch(label, 'the page holds no follower although has_more is true');
        if (wanted !== null && [...wanted].every((id) => rows.has(id))) break;
    }
    return { rows, pages, complete };
}

// ---------------------------------------------------------------------------------------------------------------------
// Answers

/**
 * What the three writes answer, as the page reads it: the envelope's success (checked by the send) and nothing else. A failure-looking part nobody can read is an anomaly: every target is then
 * INDETERMINATE and the read-back decides.
 */
export function parseBatch(data, o) {
    return finishParse({}, o, answerAnomalies(o.envelope, data, []));
}

// Shared pieces of `buyin author-invite` (BY-11.01): the requests of the 达人广场 «邀约带货» flow as the page's own front-end code builds them, the way their answers are read, and the page's
// rules. This file is a helper module: it has no `run` and is registered nowhere; nothing here sends anything by itself (the command does, through coop-common.mjs → write-plan.mjs).
//
// EVIDENCE GRADE B: everything below is what the page's code shows (the local bundle store, saved 2026-09-29, read offline 2026-10-26). No request of this flow has been captured on the wire
// and no answer of it has ever been seen; every answer is read against a strict contract, and a shape the code does not describe is SCHEMA_MISMATCH, never a default. Every CITE line is a slice
// of the bundle store (file, raw character offset, the raw minified text there).
//
// WHAT THE BUTTON DOES. A row of 达人广场 (/dashboard/servicehall/daren-square) has «邀约带货» when its creator has a uid; a click calls the page's contact handler with the row:
// CITE 1562_df9a96c254.js @24014 onClick:()=>(null==r?void 0:r.uid)&&(null==s?void 0:s("contact",t)),children:"\u9080\u7EA6\u5E26\u8D27"})}))]})}},z={[g.
// That handler passes the row's author_base.uid as the account (account_type 1, app 1128) and, for a small shop (a merchant: isSmallShop), the entry point 达人广场 · 单个邀约:
// CITE 5904_8ae0f4828b.js @50789 requestParams:{account_id:String(null!==(r=null==e?void 0:null===(i=e.author_base)||void 0===i?void 0:i.uid)&&void 0!==r?r:""),account_type:1,account_app_id:1128},skipParams:{pick_first_source:"\u8FBE
// CITE 5904_8ae0f4828b.js @51125 ey?{structParams:{entryPoint:ec.IMChatEntryPoint.CREATOR_SQUARE_SINGLE_INVITE}}:{}),{onIMShow:()=>{v
// CITE 5904_8ae0f4828b.js @47254 isCrowdFindDaren:eb,isSmallShop:ey}=(0,J.Cb)(),{userInfo:ej}
// CITE configs_api_6955da4a9a.js @469755 o={UNKNOWN:0,CREATOR_SQUARE_SINGLE_INVITE:1,CREATOR_SQUARE_BATCH_INVITE:2,INTENT
// The uid is the opaque token the creator search hands out (it differs from answer to answer: coop-crm-author-common.mjs), so this command asks the search for the Douyin id NOW, as
// coop-crm-author-add does, and uses the uid of the one row that carries exactly that Douyin id.
//
// 1. THE GATE: GET /connection/pc/im/account_check { account_id, account_type, account_app_id }. On code 0 with data, the page runs its gate (`ap`) on the answer, whatever is_passed says:
// CITE 2123_320b9fffe0.js @12012 function u(e){return(0,_.U2)("".concat(l.pB2,"/connection/pc/im/account_check"),{params:e}).then(_.DB)}var m=e
// CITE 2123_320b9fffe0.js @13013 u({account_id:h,account_type:p,account_app_id:v}).then(e=>{null==c||c();var{code:n,data:i}=e;0===n&&i&&(!(null==i?void 0:i.is_passed)&&(null==o||o({uid:h,failReason:(null==i?void 0:i.popwindow_text)||"",rules_lik:null==i?void 0:i.rules_link})),(0,r.ap)({rules_
// CITE configs_api_6955da4a9a.js @478365 GetPcImAccountCheck(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/connection/pc/im/account_check${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}GetP
// The gate reads popwindow_type (default -1), popwindow_text, shop_sender_info, rules_link, connection_type and invite_notice_info:
// CITE 4608_7b814b03fe.js @81239 {popwindow_type:t=-1,popwindow_text:l="",shop_sender_info:r={},rules_link:a="",connection_type:d,invite_notice_info:_}=n
// CITE 4608_7b814b03fe.js @80336 a=((i={})[i.NoPopWindow=-1]="NoPopWindow",i[i.PopToast=99]="PopToast",i[i.PopNoAuthority=1]="PopNoAuthority",i[i.PopFirstTime=2]="PopFirstTime",i[i.PopHasAuthButNoChat=3]="PopHasAuthButNoChat",i[i.PopRemainTimes=4]="PopRemainTimes",i[i.PopNoViewContactInfo=5]="PopNoViewContactInfo",i[i.PopDaRenNoRep
// CITE 4608_7b814b03fe.js @80445 i[i.PopFirstTime=2]="PopFirstTime",i[i.PopHasAuthButNoChat=3]="PopHasAuthButNoChat",i[i.PopRemainTimes=4]="PopRemainTimes",i[i.PopNoViewContactInfo=5]="PopNoViewContactInfo",i[i.PopDaRenNoReplay=6]="PopDaRenNoReplay",i[i.PopReplyImprove=7]="PopReplyImprove",i)
// -1 goes on at once; 2 (建联提醒), 4 (本周还剩 N 次…) and 6 (建联提醒) ask the operator to confirm and then go on; 1 (no authority), 3, 5, 7 and 99 only show an error and stop:
// CITE 4608_7b814b03fe.js @81973 return{[d.fV.NoPopWindow]:{executeFn:()=>{f()}},[d.fV.PopNoAuthority]:{executeFn:()=>{null==x||x()}},[d.fV.PopFirstTime]:{executeFn:()=>{r.ZP.info({title:"\u5EFA\u8054\u63D0\u9192",okText:"\u53D1\u8D7
// CITE 4608_7b814b03fe.js @82321 [d.fV.PopHasAuthButNoChat]:{executeFn:()=>{r.ZP.error((0,t._
// CITE 4608_7b814b03fe.js @82617 [d.fV.PopRemainTimes]:{executeFn:()=>{var{remaining_connect_cnt:e,connect_author_level:o=[]}=p||{};r.ZP.info({title:"\u5EFA\u8054\u63D0\u9192",okText:
// CITE 4608_7b814b03fe.js @83269 [d.fV.PopNoViewContactInfo]:{executeFn:()=>{if(null==n?void
// CITE 4608_7b814b03fe.js @83879 [d.fV.PopDaRenNoReplay]:{executeFn:()=>{var e=Number((null==
// CITE 4608_7b814b03fe.js @84319 [d.fV.PopReplyImprove]:{executeFn:()=>{var e=e=>{var n="IM\u
// CITE 4608_7b814b03fe.js @84999 [d.fV.PopToast]:{executeFn:()=>{a.ZP.error((0,t._)((0,i._)({
// "Go on" (f) opens the invite drawer only when connection_type is ShopContactType (1); any other value opens the IM chat instead (startChat), which is not this command:
// CITE 4608_7b814b03fe.js @81906 f=()=>{var{isBlock:e}=(null==g?void 0:g())||{};!e&&(null==h||h())};return{[d.fV.
// CITE 4608_7b814b03fe.js @36921 if(w===l.cP.ShopContactType)n=!0,(0,r.$K)(e,o,h,{noticeInfo:D,isSubDrawer:null==
// CITE 4608_7b814b03fe.js @80797 _=((l={})[l.Default=-1]="Default",l[l.ShopContactType=1]="ShopContactType",l);var u=((r={}
//
// 2. THE DRAWER OPENS with three reads in parallel — the shop's last card as the form's defaults (GET /connection/pc/im/card/sender/msg { card_type: 0, uid }), the example texts (not read
// here: they only fill a help dialog) and the AB switch cos_ratio (GET /connection/pc/im/ab_param; "1" switches the product picker to the per-creator list). The page swallows a failed
// default read; a failed AB read rejects the whole Promise.all and the drawer does not open:
// CITE 4608_7b814b03fe.js @67147 ea=e=>{var o={card_type:0};return e&&(o.uid=e),Promise.all([C.ecom_kol_connection_api_serviceClient.GetPcSenderCardMsg(o).catch(()=>({data:{}})),C.ecom_kol_connection_api_serviceClient.GetPcImInviteEx
// CITE configs_api_6955da4a9a.js @483739 GetPcSenderCardMsg(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/connection/pc/im/card/sender/msg${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}MGe
// CITE configs_api_6955da4a9a.js @485349 PcAbParam(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/connection/pc/im/ab_param${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}CreateOri
// CITE 4608_7b814b03fe.js @91463 var e=arguments.length>0&&void 0!==arguments[0]?arguments[0]:"cos_ratio";return new Promis
// CITE 4608_7b814b03fe.js @91732 "1"===(null==t?void 0:null===(i=t.ab_params_map)||void 0===i?void 0:i[e])){window.abDarenC
// The drawer then asks the gate again (account_type 1, the same uid, app 1128) for its rule data — need_strong_template switches the form to a category template this command does not build:
// CITE 4608_7b814b03fe.js @53563 (r={account_type:1,account_id:e_?ed[0]:ea,account_app_id:1128},(0,s.U2)("".concat(c.pB2,"/connection/pc/im/account_check"),{params:r}).then(s.DB)).the
// CITE 4608_7b814b03fe.js @46563 if(eB.need_strong_template){var l,d=eg.getFieldsValue();t.card_version=1,t.content="from buyin",t.categories=null===(l=d
// The «使用平台推荐商品» switch starts from the defaults' product_feed.is_open_feed and is shown only when product_feed.is_show_feed:
// CITE 4608_7b814b03fe.js @44029 [eX,eH]=(0,u.useState)(null==es?void 0:null===(t=es.invite_card_info)||void 0===t?void 0:null===(i=t.product_feed)||void 0===i?void 0:i.is_open_feed),eq=(0,u.us
//
// 3. THE FORM. 邀约信息: required, at most 150 characters; 专属权益: four boxes, 专属高佣 1, 免费申样 2, 视频素材支持 4, 优质视频投放 3 (antd keeps the ticked values in the options' order):
// CITE 4608_7b814b03fe.js @69348 rules:[{required:!0,message:"\u8BF7\u8F93\u5165\u9080\u7EA6\u4FE1\u606F"}],style
// CITE 4608_7b814b03fe.js @69913 maxLength:150,limit:150,style:{height:16
// CITE 4608_7b814b03fe.js @42368 en=[{text:"\u4E13\u5C5E\u9AD8\u4F63",tip:"\u52FE\u9009\u5373\u8868\u793A\u613F\u610F\u4E3A\u8FBE\u4EBA\u8BBE\u7F6E\u5B9A\u5411\u4F63\u91D1",value:1},{text:"\u514D\u8D39\u7533\u6837",tip:"\u52FE\u9009\u5373\u8868\u793A\u613F\u610F\u4E3A\u8FBE\u4EBA\u6
// CITE 4608_7b814b03fe.js @42653 value:2},{text:"\u89
// CITE 4608_7b814b03fe.js @42822 value:4},{text:"\u4F
// CITE 4608_7b814b03fe.js @42997 value:3}],ei={allowC
// 联系方式: 手机号 (11 digits, pattern BO) and 微信号 (pattern iL), at least one of the two; 专属推荐商品: at least one (请添加专属推荐商品), at most five:
// CITE 4608_7b814b03fe.js @63121 rules:[{len:11,pattern:W.BO,message:"\u8BF7\u8F93\u5165\u6B6
// CITE 4608_7b814b03fe.js @63564 rules:[{pattern:W.iL,message:"\u8BF7\u8F93\u5165\u6B63\u786E
// CITE 4608_7b814b03fe.js @42101 Y=n("609272"),W=n("839215"),B=
// CITE smallShop_14614dd942.js @3941026 o=/^1[23456789]\d{9}$/,a=/^[a-zA-Z_-][a-zA-Z\d_-]{5,19}$/,u=/^[0-9]{5,
// CITE 4608_7b814b03fe.js @46289 var o=yield eg.validateFields(),n=yield eN.validateFields(),i=yield ef.validateFields();if(!eS.length){eW(!0);return}if(!eN.getFieldValue("phone")&&!ef.getFieldValue("wechat")){g.ZP.error("\u8BF7\u81F3\u5C11\u8BBE\u7F6E\u4E00\u79CD\u8054\u7CFB\u65B9\u5F0F");re
// CITE 4608_7b814b03fe.js @55108 eZ(e=>(0,U.uniqBy)([...e,i],e=>e.product_id).slice(0,5)):eZ(o=>o.filte
// 添加商品 lists GET /connection/pc/im/promotion/list — { page, page_size: 5, query } normally, { page_size: 20, query, cursor, uid } when the AB switch is on — searched by the typed name or
// id (a promotion_list that is null or absent is an empty list); a picked row keeps the list's fields and gets author_sample_status Normal (1) when its sample.apply_style is Free (1), else Buy (0); 添加 replaces the drawer's products with the picked:
// CITE configs_api_6955da4a9a.js @483450 GetPcShopPromotionList(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/connection/pc/im/promotion/list${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}
// CITE 4608_7b814b03fe.js @45183 GetPcShopPromotionList({page:e||1,page_size:5,query:e0.current}).finally(()=>eU(
// CITE 4608_7b814b03fe.js @45268 ej(null!==(o=i.promotion_list)&&void 0!==o?o:[]),eb(null!==(n=i.total_count)&&vo
// CITE 4608_7b814b03fe.js @56470 GetPcShopPromotionList((0,r._)({page_size:20,query:e0.current,cursor:20*(e1.current||0)},ea?{uid:ea}:{})).finally(()=>eU
// CITE 4608_7b814b03fe.js @56831 od=eh?oa:e9,o_=()=>(0,_.jsx)(_
// CITE 4608_7b814b03fe.js @54869 onSelect:(e,o)=>{var n,i=(null===(n=e.sample)||void 0===n?void 0:n.apply_style)===Y.YN.Free?(0,a._)((0,r._)({},e),{author_sample_status:A.AuthorSampleStatus.Normal}):(0,a._)((0,r._)({},e),{author_sample_status:A.AuthorSampleStatus.Buy});o?eZ(e=>(0,U.uniqBy)([.
// CITE 4608_7b814b03fe.js @66118 onOk:()=>{eP(!1),eW(!1),eI(eC),e0.current=void 0},onCancel:(
// CITE 4608_7b814b03fe.js @41990 A=n("140425"),z=n("954071"),L=
// CITE configs_api_6955da4a9a.js @494257 let i={Buy:0,Normal:1,Repeat:2,UnAuth:3,Cost:4}},757872:func
// CITE 1748_babc879852.js @19908 var b=((i={})[i.NotSupport=2]="NotSupport",i[i.Free=1]="Free",i);var N
// The small-shop app's own enums say the same: the rights Orient 1 (专属高佣), Sample 2 (免费申样), VideoPromote 3 (优质视频投放), VideoMaterial 4 (视频素材支持), AuthorSampleStatus, and the
// connection statuses Invite 1, WaitReply 2, Reject 3, Connect 4, CannotConnect 99, OnlineConnect 100:
// CITE smallShop_14614dd942.js @3514807 let l={Orient:1,Sample:2,VideoPromote:3,VideoMaterial:4},d={InviteCard
// CITE smallShop_14614dd942.js @3514931 f={Buy:0,Normal:1,Repeat:2,UnAuth:3,Cost:4},p={Normal:0,Buy:1},h={Invite:1,WaitReply:2,Reject:3,Connect:4,CannotConnect:99,OnlineConnect:100},m={Promo
//
// 4. 确定发送: ONE POST /connection/pc/im/invite/card/send (the generated client: JSON) of { account_id, account_type, invite_card: { content, rights: [{ right }], product_ids,
// product_setting: [{ product_id, author_sample_status, orient_cos_ratio_detail }], is_open_feed }, contact_info: { phone, wechat }, event_param: { client_form: "pc", …device ids },
// entry_point }. orient_cos_ratio_detail is the product's new_ratio_detail, which a product picked from the list does not have (the key is then absent from the JSON):
// CITE 4608_7b814b03fe.js @43269 er=e=>{var o,n,i,t,m,p,h,F,B,er,{uid:ea,uids:ed,batch:e_=!1,accountType:eu=Z.y9.DAREN,defaultCardMsg:es,exampleTemplates:ec,entryPoint:em,onClose:ep,onSendImCb:ev,abTest:eh}=e,ex=(0,d._)(e,["uid","uid
// CITE 4608_7b814b03fe.js @47725 var s={entry_point:null!=em?em:K.IMChatEntryPoint.UNKNOWN};if(e_){var c,m,p,h,x,
// CITE 4608_7b814b03fe.js @42254 K=n("48526"),$="_structured_message_drawer",{Link:
// CITE 4608_7b814b03fe.js @49255 U=yield C.ecom_kol_connection_api_serviceClient.SendPcImInviteCard((0,r._)({account_id:ea,account_type:eu,invite_card:(0,r._)({content:null!==(O=o.content)&&voi
// CITE 4608_7b814b03fe.js @49539 product_ids:eS.map(e=>e.product_id),product_setting:eS.map(e=>({product_id:e.product_id,author_sample_status:e.author_sample_status,orient_cos_ratio_detail:e.new_ratio_detail})),is_open_feed:eX},t),contact_info:{phone:n.phone||"",wechat:i.wechat||""},event_param:(0,r._)({client_form:"pc"},e6)},s)),Y
// CITE configs_api_6955da4a9a.js @483600 SendPcImInviteCard(e,t){let r=`${this.uriPrefix}/connection/pc/im/invite/card/send`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}GetPcSenderCardMsg(e,t){let r=(
// The device ids (e6) start empty and are filled later by the page's security SDK; this command sends them EMPTY (a deliberate difference, see the command's status note):
// CITE 4608_7b814b03fe.js @88470 o=(0,i.useRef)({web_did:"",seraph_did:"",x_pigeon_did:""});return(0,i.
// The answer's data may carry sample_failed_reason.reason, which the page appends to its success message:
// CITE 4608_7b814b03fe.js @49838 Y=null===(I=U.data)||void 0===I?void 0:null===(S=I.sample_failed_reason)||void 0===S?void 0:S.reason;g.ZP.success((0,_.j
//
// 5. AFTER THE SEND the square reads the creator's connection status again — POST /connection/pc/im/chat/batch/status { receivers: [{ account_id }] }, answered as a list of { receiver: {
// account_id }, status, hover_text, rules_link } — and redraws the row's button. The ROW's button is the wrapper wW (p): 1, 99 and anything unknown «邀约带货» (or «在线沟通» when the
// square's abConf.square_version is 1: a label only, the click is the same), 2 / 3 / 4 «继续沟通», 100 / 101 «在线沟通», and the wrapper DISABLES the button for 99 and 101 (the other hook
// of the module, x7, disables 99 only; the row does not use it). The words below are this command's names for the statuses, not the page's label of the moment:
// CITE 5904_8ae0f4828b.js @51587 var c=yield(0,F.Hz)([null==e?void 0:null===(r=e.author_base)||void 0===r?void 0:r.uid]);null===(s=Q.e_.bizActionTracker)
// CITE 1562_df9a96c254.js @5270 function r(e){return(0,o.v_)("".concat(l.pB2,"/connection/pc/im/chat/batch/status"),(0,i._)({},e),{headers:{"content-type":"application/json"}}).then(o.DB)}},720575:funct
// CITE 1562_df9a96c254.js @5665 var{data:t}=yield(0,d.S)({receivers:e.map(e=>({account_id:e}))});return t.reduce((e,t)=>(e[t.receiver.account_id]={im_status:t.status,im_hover_text:t.hover_text,im_rules_link:t.rules_link},e),{})}),function(e){return i.a
// CITE 1562_df9a96c254.js @6088 switch(n){case 1:default:return(0,l.jsx)(l.Fragment,{children:"\u9080\u7EA6\u5E26\u8D27"});case 2:case 3:case 4:return(0,l.jsx)(a.Z,{title:i
// CITE 1562_df9a96c254.js @6920 disabled:99===n,updateInfo:(0,r.useCallb
// CITE 1562_df9a96c254.js @7063 p=e=>{var{children:t,im_status:n,im_hover_text:i,im_rules_link:o,rule_link:d}=e,{abConf:u}=(0,s.Cb)(),c=(0,r.useMemo)(()
// CITE 1562_df9a96c254.js @7413 case 100:case 101:return(0,l.jsx)(l.Fragment,{children:"\u5728\u7EBF\u6C9F\u901A"})}},[n,u]);return(
// CITE 1562_df9a96c254.js @7893 r.cloneElement(t,{disabled:n&&[99,101].includes(n)},c):c})}},870721:function(e,t
// CITE configs_api_6955da4a9a.js @483172 MGetPcImConnectStatus(e,t){let r=`${this.uriPrefix}/connection/pc/im/chat/batch/status`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}GetPcIm
// That is this command's read-back: a creator that read 1 (Invite) before and reads 2, 3 or 4 after (WaitReply, Reject, Connect: the card arrived) is VERIFIED; anything else is not.
//
// NOT KNOWN: that the uid seekAuthor answers is accepted by the IM endpoints like the square feed's own (the square fills its rows from square_api, not seekAuthor; the CRM page hands a
// seekAuthor uid to square_api's ContactDetail, which makes it plausible); entry_point 1 assumes the page's isSmallShop (a merchant shop) — another kind of shop sends 0.

import { objectField, rowsField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import {
    SITE, answerAnomalies, finishParse, flagOf, idOf, isObject, kindOf, mismatch, postJson, textOf, wholeOf,
} from './coop-common.mjs';

export const PATHS = Object.freeze({
    accountCheck: '/connection/pc/im/account_check',
    senderMsg: '/connection/pc/im/card/sender/msg',
    abParam: '/connection/pc/im/ab_param',
    promotions: '/connection/pc/im/promotion/list',
    status: '/connection/pc/im/chat/batch/status',
    send: '/connection/pc/im/invite/card/send',
});

/** What the square passes for a creator of a row: account_type 1, the Douyin app 1128, and (for a merchant) the entry point 达人广场 · 单个邀约. */
export const ACCOUNT_TYPE = 1;
export const ACCOUNT_APP_ID = 1128;
export const ENTRY_POINT = 1; // IMChatEntryPoint.CREATOR_SQUARE_SINGLE_INVITE

export const CONTENT_MAX = 150;
export const MAX_PRODUCTS = 5;
export const PHONE = /^1[23456789]\d{9}$/;
export const WECHAT = /^[a-zA-Z_-][a-zA-Z\d_-]{5,19}$/;

/** The four 专属权益 boxes in the page's order, with the value each sends and the word this command takes for it. */
export const RIGHTS = Object.freeze([
    Object.freeze({ value: 1, name: '专属高佣', word: 'high-commission' }),
    Object.freeze({ value: 2, name: '免费申样', word: 'free-sample' }),
    Object.freeze({ value: 4, name: '视频素材支持', word: 'video-material' }),
    Object.freeze({ value: 3, name: '优质视频投放', word: 'video-boost' }),
]);

/** AuthorSampleStatus as a picked product gets it: Normal when its sample.apply_style is Free (1), else Buy. */
export const SAMPLE_STATUS = Object.freeze({ BUY: 0, NORMAL: 1 });
export const APPLY_STYLE_FREE = 1;
export const SAMPLE_WORDS = Object.freeze({ 0: '买样 (the product has no free sample)', 1: '免费申样 (the platform reviews the application)' });

/** The gate's popwindow types: the ones that go on (some after a confirmation the operator gives by approving this write) and the ones that stop. */
export const POPWINDOW = Object.freeze({
    [-1]: { name: 'NoPopWindow', opens: true, confirm: false },
    1: { name: 'PopNoAuthority', opens: false, why: 'the shop has no authority to contact creators (the page shows its 权限不足 dialog)' },
    2: { name: 'PopFirstTime', opens: true, confirm: true },
    3: { name: 'PopHasAuthButNoChat', opens: false, why: 'the page says it cannot start an online conversation (无法发起在线沟通)' },
    4: { name: 'PopRemainTimes', opens: true, confirm: true },
    5: { name: 'PopNoViewContactInfo', opens: false, why: 'the page says the contact cannot be made (无法查看联系方式)' },
    6: { name: 'PopDaRenNoReplay', opens: true, confirm: true },
    7: { name: 'PopReplyImprove', opens: false, why: 'the page says the shop may not start new contacts until its IM reply rate improves (暂不支持主动建联)' },
    99: { name: 'PopToast', opens: false, why: 'the page says it cannot start an online conversation (无法发起在线沟通)' },
});
export const SHOP_CONTACT_TYPE = 1;

/** The connection status of a creator as the square's row button shows it. */
export const STATUS_WORDS = Object.freeze({
    1: '邀约带货', 2: '继续沟通 · 待回复', 3: '继续沟通 · 达人已拒绝', 4: '继续沟通 · 已建联', 99: '邀约带货 (disabled)', 100: '在线沟通', 101: '在线沟通 (disabled)',
});
export const IN_CONVERSATION = Object.freeze([2, 3, 4]);
export const NOT_INVITED = 1;
export const DISABLED = Object.freeze([99, 101]);
export const statusText = (status) => `${STATUS_WORDS[status] ?? 'an unknown status'} (status ${status})`;

// ---------------------------------------------------------------------------------------------------------------------
// Requests (pure)

export const accountCheckRequest = (uid) => buildRequest({ site: SITE, path: PATHS.accountCheck, query: { account_id: uid, account_type: String(ACCOUNT_TYPE), account_app_id: String(ACCOUNT_APP_ID) } });
export const senderMsgRequest = (uid) => buildRequest({ site: SITE, path: PATHS.senderMsg, query: { card_type: '0', uid } });
export const abParamRequest = () => buildRequest({ site: SITE, path: PATHS.abParam });
/** 添加商品's search for one product id: the normal picker, or the per-creator one when the AB switch is on. */
export const promotionListRequest = ({ query, uid, ab }) => buildRequest({
    site: SITE, path: PATHS.promotions, query: ab ? { page_size: '20', query, cursor: '0', uid } : { page: '1', page_size: '5', query },
});
export const statusRequest = (uid) => postJson(PATHS.status, { receivers: [{ account_id: uid }] });

/**
 * The send, in the page's key order. `products` is [{ productId, sampleStatus }] in the order given; `rights` the ticked values in the page's order; `isOpenFeed` true / false, or undefined to
 * leave the key out (as the page does when its switch state is undefined).
 */
export function inviteBody({ uid, content, rights, products, isOpenFeed, phone, wechat }) {
    return {
        account_id: uid,
        account_type: ACCOUNT_TYPE,
        invite_card: {
            content,
            rights: rights.map((right) => ({ right })),
            product_ids: products.map((p) => p.productId),
            product_setting: products.map((p) => ({ product_id: p.productId, author_sample_status: p.sampleStatus })),
            ...(isOpenFeed === undefined ? {} : { is_open_feed: isOpenFeed }),
        },
        contact_info: { phone: phone ?? '', wechat: wechat ?? '' },
        event_param: { client_form: 'pc', web_did: '', seraph_did: '', x_pigeon_did: '' },
        entry_point: ENTRY_POINT,
    };
}
export const inviteRequest = (fields) => postJson(PATHS.send, inviteBody(fields));

// ---------------------------------------------------------------------------------------------------------------------
// Options

/**
 * --rights: comma-separated words or the page's own names (high-commission | 专属高佣, free-sample | 免费申样, video-material | 视频素材支持, video-boost | 优质视频投放), or "none".
 * @returns {number[]} the values in the page's order
 */
export function parseRights(raw, usageError) {
    const text = String(raw).trim();
    if (text === '' || text.toLowerCase() === 'none') return [];
    const asked = new Set();
    for (const part of text.split(',').map((s) => s.trim()).filter(Boolean)) {
        const right = RIGHTS.find((r) => r.word === part.toLowerCase() || r.name === part);
        if (!right) throw usageError(`--rights: "${part}" is not one of ${RIGHTS.map((r) => `${r.word} (${r.name})`).join(', ')}`);
        if (asked.has(right.value)) throw usageError(`--rights names ${right.word} twice`);
        asked.add(right.value);
    }
    return RIGHTS.filter((r) => asked.has(r.value)).map((r) => r.value);
}

export const rightsText = (values) => (values.length === 0 ? 'none' : values.map((v) => RIGHTS.find((r) => r.value === v).name).join('、'));

// ---------------------------------------------------------------------------------------------------------------------
// Answers

const optionalInt = (v, what, where, fallback) => (v === undefined || v === null ? fallback : wholeOf(v, what, where));
/** A count the page only shows: a whole number, or a text of digits; anything else is not shown (never a reason to stop). */
const shownCount = (v) => (Number.isInteger(v) ? v : typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : null);
const optionalText = (v, what, where) => (v === undefined || v === null ? '' : textOf(v, what, where));
const optionalFlag = (v, what, where) => (v === undefined || v === null ? undefined : flagOf(v, what, where));

/**
 * The gate's answer: { isPassed, popwindowType, popwindowText, rulesLink, connectionType, needStrongTemplate, remaining, levels, noticeText }. popwindow_type defaults to -1 as the page's
 * destructuring does; connection_type stays undefined when absent (and then it is not ShopContactType). Nothing else of the answer is read.
 */
export function readAccountCheck(json, what) {
    const data = objectField(json, 'data', what);
    const sender = data.shop_sender_info;
    if (sender !== undefined && sender !== null && !isObject(sender)) throw mismatch(what, `"shop_sender_info" is ${kindOf(sender)}, not an object`);
    // the page's default -1 is a destructuring default: it covers an ABSENT popwindow_type only; with null the page finds no handler and does nothing
    if (data.popwindow_type === null) throw mismatch(what, '"popwindow_type" is null: the page would do nothing with this answer');
    const levels = Array.isArray(sender?.connect_author_level) ? sender.connect_author_level.filter((l) => Number.isInteger(l) || typeof l === 'string').map(String) : [];
    const notice = isObject(data.invite_notice_info) ? data.invite_notice_info : {};
    return {
        isPassed: typeof data.is_passed === 'boolean' ? data.is_passed : undefined, // shown only: the page's gate never reads it
        popwindowType: optionalInt(data.popwindow_type, what, '"popwindow_type"', -1),
        popwindowText: optionalText(data.popwindow_text, what, '"popwindow_text"'),
        rulesLink: optionalText(data.rules_link, what, '"rules_link"'),
        connectionType: optionalInt(data.connection_type, what, '"connection_type"', undefined),
        needStrongTemplate: optionalFlag(data.need_strong_template, what, '"need_strong_template"') === true,
        remaining: shownCount(sender?.remaining_connect_cnt),
        levels,
        noticeText: typeof notice.notice_text === 'string' ? notice.notice_text : '',
    };
}

/** The defaults' «使用平台推荐商品» switch: { shown, open } (open is true / false / undefined, as the page's state starts). Nothing else of the defaults is read (they hold the shop's contact). A
 * data, invite_card_info or product_feed that is missing or not an object is no defaults, as the page reads it; is_show_feed / is_open_feed that are present must be true or false. */
export function readSenderFeed(json, what) {
    // the page reads every level with null==x ? undefined : x.y: a missing or non-object container is "no defaults"; the two flags are read strictly, because they would be sent
    const none = { shown: false, open: undefined };
    const card = isObject(json?.data) ? json.data.invite_card_info : undefined;
    if (!isObject(card)) return none;
    const feed = card.product_feed;
    if (!isObject(feed)) return none;
    return {
        shown: optionalFlag(feed.is_show_feed, what, '"product_feed.is_show_feed"') === true,
        open: optionalFlag(feed.is_open_feed, what, '"product_feed.is_open_feed"'),
    };
}

/** The AB switch cos_ratio: true when ab_params_map.cos_ratio is the text "1", as the page reads it. */
export function readAbSwitch(json, what) {
    if (json?.data === undefined || json?.data === null) return false; // the page: null==t ? undefined : …  → not "1"
    const data = objectField(json, 'data', what);
    const map = data.ab_params_map;
    if (map === undefined || map === null) return false;
    if (!isObject(map)) throw mismatch(what, `"ab_params_map" is ${kindOf(map)}, not an object`);
    return map.cos_ratio === '1';
}

/**
 * One answer of the product picker: [{ productId, applyStyle }] from data.promotion_list. A promotion_list that is null or absent is an empty list (the page's reading); a row must be an object with a product id (a text of
 * digits, or an exact number); its sample, when present, an object whose apply_style is a whole number. Titles, prices and pictures are not read.
 */
export function readPromotionRows(json, what) {
    const data = objectField(json, 'data', what);
    if (data.promotion_list === undefined || data.promotion_list === null) return []; // the page reads it as an empty list
    const list = rowsField(data, 'promotion_list', what);
    return list.map((row, i) => {
        if (!isObject(row)) throw mismatch(what, `row ${i} of "promotion_list" is ${kindOf(row)}, not an object`);
        const productId = idOf(row.product_id, what, `row ${i} "product_id"`);
        const sample = row.sample;
        if (sample !== undefined && sample !== null && !isObject(sample)) throw mismatch(what, `row ${i} "sample" is ${kindOf(sample)}, not an object`);
        const applyStyle = optionalInt(sample?.apply_style, what, `row ${i} "sample.apply_style"`, null);
        return { productId, applyStyle };
    });
}

/**
 * The connection status of ONE creator: data is a list of { receiver: { account_id }, status, hover_text?, rules_link? }; exactly one entry must be about `uid`.
 * @returns {{ status: number, hoverText: string }}
 */
export function readStatus(json, uid, what) {
    const list = json?.data;
    if (!Array.isArray(list)) throw mismatch(what, `"data" is ${kindOf(list)}, not a list`);
    const mine = list.filter((entry, i) => {
        if (!isObject(entry) || !isObject(entry.receiver)) throw mismatch(what, `entry ${i} has no "receiver" object`);
        return entry.receiver.account_id === uid;
    });
    if (mine.length !== 1) throw mismatch(what, `${mine.length} entries are about the creator that was asked for, not exactly one`);
    return { status: wholeOf(mine[0].status, what, '"status"'), hoverText: optionalText(mine[0].hover_text, what, '"hover_text"') };
}

/**
 * The send's answer, as the page reads it: the envelope's success (checked by the send), target_account (the conversation it opened: kept out of the result) and sample_failed_reason.reason
 * (the platform's words about the products' sample setting, which the page appends to its success message). A failure-looking part nobody can read is an anomaly. `onReason` gets the reason text.
 */
export function parseInvite(data, o, onReason = () => {}) {
    const anomalies = answerAnomalies(o.envelope, data, ['target_account', 'sample_failed_reason']);
    const reason = data?.sample_failed_reason;
    if (reason !== undefined && reason !== null) {
        if (!isObject(reason) || (reason.reason !== undefined && reason.reason !== null && typeof reason.reason !== 'string')) anomalies.push('the answer\'s "sample_failed_reason" is not { reason: text }');
        else if (typeof reason.reason === 'string' && reason.reason.trim() !== '') onReason(reason.reason);
    }
    return finishParse({}, o, anomalies);
}

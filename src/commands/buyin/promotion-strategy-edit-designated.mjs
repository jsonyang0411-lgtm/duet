// `buyin promotion-strategy-edit-designated`: EDIT an existing 指定达人佣金 strategy — add creators, remove creators, change its commission (fixed / double) and its end time — what the 推广管理 layered
// EDIT page does (the strategy drawer's row action 编辑 opens it: /dashboard/alliance-plan/promote?type=edit&strategyIds=…&productIds=…, 指定达人 mode). Function BY-04.31.
// AVAILABILITY: implemented, registered in src/cli.mjs together with this file, and previewable (a write is sent only with --execute); the execution path
// is verified OFFLINE against a fake platform that answers only the shapes the page's code shows; it has NEVER been run against the platform and real execution is NOT authorized.
// Evidence grade B: the request is what the edit page's own front-end code builds (bundle store, read offline 2026-10-21); nothing of this flow has been captured on the wire. Of the answers it
// reads, getStrategyKolList (2026-10-21, the creators of a strategy the create command made), the strategy drawer's list and getPromotionData were seen once each; allKolCosLimit with a product id
// and check/user WITH a strategy id never. Each is read against a strict contract and a shape that is not the code's is SCHEMA_MISMATCH, never a default. The pieces shared with the create
// are described in promotion-layered-common.mjs and promotion-layered-run.mjs.
//
// WHICH REQUEST THAT IS. The drawer's 编辑 (operation type 3 of the row; a row created by a seckill activity, source 6, first asks 确认编辑推广策略？) opens the edit page. Its 提交 sends ONE
// StrategyEdit — POST /pc/api/strategy/edit, JSON — built by the edit builder `g` (export Yr of module 161264), for these inputs:
//   { is_check_swap: true, strategy_id, cos_ratio: Number(cos_ratio) (undefined for a ladder), cos_ratio_info: { ad_requirement (the list for a double, [] else), cos_ratio_type, cos_ratio,
//     ladder_bar (the form's for a ladder, 0 else), ladder_cos_ratio } (deleted for a ladder), add_users: [{ app_id, user_id, kol_source: 1 }], del_users: [{ app_id, user_id, kol_source }],
//     end_time (undefined for a ladder) }
// the form's values are the strategy's own wherever nothing was changed, and a key whose value is undefined is not in the JSON (the form's field is empty after the commission type was switched:
// the page clears cos_ratio and ladder_cos_ratio when the type is not the one the strategy started with). add_users and del_users are ALWAYS lists (empty when nothing is added / removed).
// CITE 481_ab448a41d8.js @173181 g=e=>{var{strategyId:i,values:t,addUsers:o,delUsers:n,endTime:r}=e;return{is_check_swap:!0,strategy_id:i,cos_ratio:(null==t?void 0:t.cos_ratio_type)===l.gJ.increment?void 0:Number(null==t?void 0:t.cos_ratio),cos_ratio_info:{ad_requirement:(
// CITE 481_ab448a41d8.js @173389 cos_ratio_info:{ad_requirement:(null==t?void 0:t.cos_ratio_type)===l.gJ.double?null==t?void 0:t.ad_requirement:[],cos_ratio_type:null==t?void 0:t.cos_ratio_type,cos_ratio:null==t?void 0:t.cos_ratio,ladder_bar:(null==t?void 0:t.cos_ratio_typ
// CITE 481_ab448a41d8.js @173731 add_users:o.map(e=>({app_id:e.app_id,user_id:String(e.uid),kol_source:null==e?void 0:e.kol_source,recommend_source:null==e?void 0:e.recommend_source})),del_users:n.map(e=>({app_id:e.app_id,user_id:String(e.uid),kol_source:null==e?void 0:e.k
// CITE 481_ab448a41d8.js @170397 Yr:function(){return g},d4:function(){return x},dQ:function(){return v},tf:function(){return p}});var o=t("477644"),n=t("568042"),l=t("858395"),r=t("304533"),d=t("222589"),a=t("589878"),_=e=>!(0,r.A)(e.condition_circle_info,e.init_condition
// THE SUBMIT (the layered page's strategy-submit hook; `source` is only added from the page's own URL, which this tool's page never had): a ladder strategy (阶梯佣金) deletes cos_ratio_info and
// needs at least one added creator (请至少添加一个达人); the answer's `code` 0 is the page's success (修改成功) and it reads nothing from the answer's data. The legacy (not layered) edit page builds
// the same body with `source` first; this command is specified for the layered page only (is_multi_level true, as the create's).
// CITE 481_ab448a41d8.js @193785 var eg=(r=(0,o._)(function*(){var e,i=yield p.validateFields();if("edit"===L){if(!(yield ex(i,!0)))return;var t,o=(null==i?void 0:i.time_radio)===N._.long?K:eu(null==i?void 0:i.end_time),n=(0,M.Yr)({strategyId:H,values:i,addUsers:Object.val
// CITE 481_ab448a41d8.js @193972 n=(0,M.Yr)({strategyId:H,values:i,addUsers:Object.values(q),delUsers:Object.values(J),endTime:o});if((null==i?void 0:i.cos_ratio_type)===Z.gJ.increment&&(delete n.cos_ratio_info,!(null===(t=n.add_users)||void 0===t?void 0:t.length))){d.ZP.e
// CITE 481_ab448a41d8.js @194070 if((null==i?void 0:i.cos_ratio_type)===Z.gJ.increment&&(delete n.cos_ratio_info,!(null===(t=n.add_users)||void 0===t?void 0:t.length))){d.ZP.error("\u8BF7\u81F3\u5C11\u6DFB\u52A0\u4E00\u4E2A\u8FBE\u4EBA");return}var l=(0,g.fF)();void 0!==l&
// CITE 481_ab448a41d8.js @194345 s.buyin_plan_api_serviceClient.StrategyEdit(n).then(e=>{(null==e?void 0:e.code)===0?em():d.ZP.error("\u4FEE\u6539\u5931\u8D25")}).finally(()=>X(!1));return}if(yield ex(i,!1)){var r=null!==(e=W["0"])&&void 0!==e?e:[],a=(null==i?void 0:i.time
// CITE 481_ab448a41d8.js @230109 m=(0,l._)((0,n._)({},void 0!==u?{source:u}:{}),{is_check_swap:!0,strategy_id:et,cos_ratio:(null==e?void 0:e.cos_ratio_type)===k.gJ.increment?void 0:Number(null==e?void 0:e.cos_ratio),cos_ratio_info:{ad_requirement:(null==e?void 0:e.cos_rati
// WHAT THE PAGE LOADS AND PREFILLS. The edit page asks the drawer's list for the strategy (GetStrategyList with strategy_ids, page 1, status 0) and fills its specify form from the row `v`: cos_ratio_type
// from cos_ratio.cos_ratio_type, cos_ratio / ladder_bar / ladder_cos_ratio from the row's cos_ratio, ad_requirement from strategy_info.ad_requirement, time_radio long when end_time is exactly
// "3000-01-01 00:00:00" (end_time is then not filled) else the end with end_time the row's text; in edit mode neither mode card can be changed. Its creator table is getStrategyKolList with
// pageSize 2000 (the whole list: this command reads the same and refuses an incomplete one). Omitted commission or end in this command = these prefilled values.
// CITE 481_ab448a41d8.js @181900 GetStrategyList({product_id:String(n).split(",")[0],strategy_ids:e,page:1,pageSize:50,status:0}).then(e=>{var n,l,r,a,_,m,p,x=null!==(_=null==e?void 0:e.data)&&void 0!==_?_:[];if(x.length){var v=x[0],f=h(["move","copy"].includes(o)?s.qW.som
// CITE 481_ab448a41d8.js @179926 if("edit"===o)return{publicDisabled:!0,publicTooltip:x,specifyDisabled:!0,specifyTooltip:x,defaultMode:void 0,readonlyMode:"editable"};if("move"===o)return{publicDisabled:!0,publicTooltip:"\u8FC1\u79FB\u4EC5\u652F\u6301\u6307\u5B9A\u8FBE\u4
// CITE 481_ab448a41d8.js @177522 j=e=>{if(!e)return f();var i,t,l,r,a,_,s,u,m=v(null!==(u=null==e?void 0:null===(i=e.cos_ratio)||void 0===i?void 0:i.cos_ratio_type)&&void 0!==u?u:null==e?void 0:e.cos_type),p=(null==e?void 0:e.end_time)==="3000-01-01 00:00:00";return(0,n._)((0,o._)({},f()),{cos_ratio_type:m,init_cos_ratio_type:m,cos
// CITE 481_ab448a41d8.js @178347 time_radio:p?c._.long:c._.end,end_time:p?void 0:d()(null==e?void 0:e.end_time)})},w=e=>e.filter(e=>{var i;return[1,3].includes(null!==(i=null==e?void 0:e.valid_kol_range)&&void 0!==i?i:0)}).map(e=>{var i,t,l,r,d,a,_,s,c,u,p;return(0,n._)((0
// CITE 4318_d53e11fdac.js @113951 if((eY||eB||eF)&&ek&&eO&&"0"===o){eh(!0);var e={product_id:ek,strategy_id:eO,page:1,pageSize:eY||eB||eF?2e3:200};eF&&(e.user_info=eL,e.kol_source=eR),Z.buyin_plan_api_serviceClient.GetStrategyKolList(e).then(e=>{var i,n;ed((0,l._)((0,t._)({
// WHAT THE PAGE CHECKS BEFORE IT SENDS. In edit mode the creators check is: added PLUS removed creators at most strategy_single_edit_limit (200 without one; 单次改动的达人上限为N个) — the CHANGES,
// not the strategy's total, and not the create's 2000 / at least-one rules; a ladder strategy with a 西瓜头条 creator (app_id 13) in the form's list — listed or added — is refused (头条西瓜达人
// 不支持阶梯佣金). The form's own validators run on every input: the end time must be more than 3 minutes ahead (also an end the strategy already had), a commission inside the unified form's range
// and the low-commission wrapper (the same as the create's: 0 to the activity cap, a double's second value 0 to 80; in the EFFECT period not below the floor). This command mirrors these for a CHANGED
// commission; a kept value is only warned about (the page would judge it too).
// CITE 481_ab448a41d8.js @190416 ex=(i=(0,o._)(function*(e,i){var t,o,n=(yield null===(t=(0,u.t)())||void 0===t?void 0:t.getStrategySingleEditLimit())||200,l=null!==(o=W["0"])&&void 0!==o?o:[],r=Object.values(q).length+Object.values(J).length;if(i){if(r>n)return d.ZP.error
// CITE 481_ab448a41d8.js @190576 r=Object.values(q).length+Object.values(J).length;if(i){if(r>n)return d.ZP.error("\u5355\u6B21\u6539\u52A8\u7684\u8FBE\u4EBA\u4E0A\u9650\u4E3A".concat(n,"\u4E2A")),!1}else{if(l.length>n)return d.ZP.error("\u6307\u5B9A\u8FBE\u4EBA\u7B56\u756
// CITE 481_ab448a41d8.js @191090 return!((null==e?void 0:e.cos_ratio_type)===Z.gJ.increment&&l.some(e=>13===e.app_id))||(d.ZP.error("\u5934\u6761\u897F\u74DC\u8FBE\u4EBA\u4E0D\u652F\u6301\u9636\u68AF\u4F63\u91D1\uFF0C\u8BF7\u4FEE\u6539\u540E\u63D0\u4EA4"),!1)}),function(e,
// CITE 4318_d53e11fdac.js @146016 return t===O.same||el||en?(0,Z.zL)(o,l,n,r,a,el,en,U,s,o===T.qW.some?(0,Z.L3)(ee,"\u6307\u5B9A\u8FBE\u4EBA"):void 0):(0,Z.QF)(o,l,d,eo,et)}})]})}},847085:function(e,i,o){"use strict";o.d(i,{L3:function(){return T},QF:function(){return M},at
// THE COMMISSION FORM IN EDIT MODE (isEdit): fixed and double can be switched between each other (the double button only where the shop is offered it, is_ad_double_cos); a ladder cannot be switched to
// or from — the 固定佣金率 and 双佣金 buttons are disabled while the form's type is the ladder, the 阶梯佣金 button while it is fixed or double — and a ladder's three inputs, its time radio and its end
// time picker are disabled. So this command refuses --ladder-bar / --ladder-to and a ladder in an agreement, and for a strategy that IS a ladder it takes only creators to ADD. (A change of type
// clears the form's values: the page's onChange sets cos_ratio and ladder_cos_ratio undefined unless the type goes back to the one the strategy started with.)
// CITE 4318_d53e11fdac.js @142885 x.ZP.Button,{value:L.fixed,className:I.Z.resetBtnStyle,disabled:el&&r===L.increment,children:(0,n.jsx)(h.Z,{label:"\u56FA\u5B9A\u4F63\u91D1\u7387",text:"\u8BBE\u7F6E\u56FA\u5B9A\u503C\u7684\u4F63\u91D1\u7387",disabled:el&&r===L.increment,ch
// CITE 4318_d53e11fdac.js @143591 x.ZP.Button,{value:L.increment,disabled:el&&[L.double,L.fixed].includes(r)||l===T.qW.all||l===T.qW.beta||G,className:I.Z.resetBtnStyle,children:(0,n.jsx)(h.Z,{label:"\u9636\u68AF\u4F63\u91D1",text:"\u51FA\u5355\u8D8A\u591A\u3001\u4F63\u91D1
// CITE 4318_d53e11fdac.js @150185 {unit:"%",showStepper:!1,style:{width:352},disabled:_||c}))}),(0,n.jsx)(d.Z.Item,{label:(0,n.jsx)("div",{className:x.Z.name,children:"\u5347\u4F63\u95E8\u69DB\u8BA2\u5355\u91CF"}),name:"ladder_bar",style:{marginBottom:12},rules:[{validator:
// CITE 4318_d53e11fdac.js @155966 hidden:r===g.gJ.increment&&l!==x.qW.all,children:(0,n.jsxs)(s.ZP.Group,{disabled:Q&&r===g.gJ.increment,onChange:()=>{t(["end_time"]),U(["end_time"],o)},children:[(0,n.jsx)(s.ZP.Button,{value:T.long,disabled:r===g.gJ.increment,children:"\u95
// CITE 4318_d53e11fdac.js @157058 showTime:!0,disabled:Q&&t===g.gJ.increment})})}):null}})]})})})}},639867:function(e,i,o){"use strict";var t=o("772322"),l=o("218571"),n=o("499789"),r=o("988106"),a=o("204141"),d=o("269555"),s=o("413269"),_=o("110448"),c=o("638550"),u=o("397
// CITE 4318_d53e11fdac.js @141252 d=(el||en)&&l===a;t({different_ladder:void 0,different_ratio:void 0,different_ladder_ratio:void 0,cos_ratio:d?n:void 0,ladder_cos_ratio:d?r:void 0});var s=["different_ladder","different_ratio","different_ladder_ratio","cos_ratio"];l===L.inc
// THE CREATORS. The edit page keeps two maps: the creators to add and to delete. Adding goes through the 添加达人 drawer (开始识别 = check/user, which in edit mode carries the strategy: { add_users,
// product_ids, strategy_id, is_check_swap }; a creator is addable only as a key of user_success_result, whose texts are the 策略变更提醒) and puts the creator into the add map unless it is in the delete map
// (then it only leaves that map); removing a creator that was added in this session drops it from the add map, any other goes to the delete map and its row stays in the table, tagged
// 提交后次日0点生效 — the tag is the REMOVAL's: it takes effect after the submit, at 00:00 the next day —, and a creator whose del_time is not 3000-01-01 00:00:00 is tagged 次日0点移除 (a removal already
// submitted). The 移除 button is disabled when the creator's add_time is after the list's own now_time (a creator moved in from another strategy: 该达人已被迁移策略，次日0点生效，暂不支持移除), when
// its del_time is not 3000-01-01 00:00:00 (a missing del_time too), and for a ladder strategy (阶梯策略不支持移除达人). The del_users entry is the list's own kol_info: app_id, uid, kol_source.
// CITE 4318_d53e11fdac.js @114994 eG=e=>{var i,n,r,d=(0,a.unionBy)([...e,...null!==(n=et[o])&&void 0!==n?n:[]],e=>null==e?void 0:e.uid);if(eF&&(d=(0,a.unionBy)([...null!==(r=et[o])&&void 0!==r?r:[],...e],e=>null==e?void 0:e.uid)),ed((0,l._)((0,t._)({},et),{[o]:d})),eY||eF){
// CITE 4318_d53e11fdac.js @115724 eK=e=>{var i=[];null==eZ||eZ.forEach(o=>{var n=o.uid===e;if(n){if(eY||eF){if(ee[o.uid]){var r=(0,t._)({},ee);delete r[o.uid],er(r)}else ea((0,l._)((0,t._)({},ei),{[o.uid]:o})),i.push((0,l._)((0,t._)({},o),{is_del:n}))}}else i.push(o)}),ed((
// CITE 4318_d53e11fdac.js @118719 var o=P()(null==i?void 0:i.add_time).isAfter(P()(i.now_time)),t=o||eY&&((null==i?void 0:i.del_time)!=="3000-01-01 00:00:00"||eV())&&!(null==i?void 0:i.is_add);return(0,n.jsx)(p.Z,{title:t&&o?"\u8BE5\u8FBE\u4EBA\u5DF2\u88AB\u8FC1\u79FB\u7B56\u7565\uFF0C\u6B21\u65E50\u70B9\u751F\u6548\uFF0C\u6682\u4E0
// CITE 4318_d53e11fdac.js @116783 (eY||eF)&&(null==i?void 0:i.is_del)&&(0,n.jsx)(_.Z,{category:"weak",type:"default",children:"\u63D0\u4EA4\u540E\u6B21\u65E50\u70B9\u751F\u6548"}),(eY||eF)&&(null==i?void 0:i.del_time)!=="3000-01-01 00:00:00"&&!(null==i?void 0:i.is_add)&&(0,
// CITE 4318_d53e11fdac.js @116929 (eY||eF)&&(null==i?void 0:i.del_time)!=="3000-01-01 00:00:00"&&!(null==i?void 0:i.is_add)&&(0,n.jsx)(_.Z,{category:"weak",type:"default",children:"\u6B21\u65E50\u70B9\u79FB\u9664"})]}),i.des_rate_tip&&(0,n.jsxs)("div",{className:z.Z["strate
// CITE 4318_d53e11fdac.js @113365 eV=()=>{var e,i=!1;if("create"!==eo){;i=(null==R?void 0:null===(e=R.getFieldsValue())||void 0===e?void 0:e.cos_ratio_type)===S.gJ.increment}return i};(0,r.useEffect)(()=>{!eU&&eQ.includes(V.beta)&&Z.buyin_plan_api_serviceClient.AllKolStrate
// CITE 4318_d53e11fdac.js @130777 b.ZP,{productId:ek,visible:ec,setVisible:eu,onOk:eG,strategyId:eY?en:void 0})]})}},858395:function(e,i,o){"use strict";o.d(i,{FN:function(){return O},gJ:function(){return L}});var t=o("477644"),l=o("175361"),n=o("772322"),r=o("218571"),a=o(
// The page's list validator counts the removed rows it still shows, so it does not refuse a strategy that would be left without a creator; THIS command does (a strategy without creators is closed or
// deleted: promotion-strategy-close / -delete --designated), narrower than the page on purpose:
// CITE 4318_d53e11fdac.js @126876 name:"blank_target_daren",rules:[{validator:()=>{var e;return(null===(e=(eY||eF)&&ew?eX:eZ)||void 0===e?void 0:e.length)?Promise.resolve():Promise.reject(Error("\u8BF7\u6DFB\u52A0\u5408\u4F5C\u8FBE\u4EBA"))}}]})})]}):d===V.beta?(0,n.jsxs)(n
// WHICH ROWS OFFER THE EDIT. The drawer's row action 编辑 (operation 3, the platform's own switch: the row's operations, not greyed out) opens the page; the 编辑 of a row created by a seckill
// activity (source 6) asks for a confirmation first, which a run with --execute stands for (the preview says it). In a multi-creator strategy the page does not change ONE creator's commission directly:
// its creator list says 无法直接修改佣金率 … 只能对当前达人变更策略 and offers 迁移到其它 / 新建推广策略, both of which open the page in "move" mode (a designated-only create whose StrategyCreate
// carries is_check_swap) — that is "buyin promotion-strategy-create-designated --uid <creator> …", whose check names the old strategy in its 策略变更提醒. The creator list's own 移除 of ONE creator
// sends a narrower StrategyEdit ({ strategy_id, is_check_swap, del_users: [one] }); this command always sends the edit page's body, with the strategy's own terms where nothing changed.
// CITE 1598_ba00bc86b5.js @420293 case N.ON.EDIT_STRATEGY:Array.isArray(i)||6!==i.source?(0,C.OQ)("edit",t,$):_.ZP.warning({title:(0,a.jsxs)("span",{children:[(0,a.jsx)(u.ZP.WarningIcon,{style:{color:"#c21",marginRight:8,verticalAlign:"-2px"},svgProps:{style:{width:22,heigh
// CITE 1598_ba00bc86b5.js @386622 case w.ON.DELETE_DAREN:if(!(null==i?void 0:i.strategy_id))return;d.ZP.warning({closable:!0,title:"\u786E\u8BA4\u79FB\u9664\u5408\u4F5C\u8FBE\u4EBA\uFF1F",content:"\u79FB\u9664\u540E\uFF0C\u8FBE\u4EBA\u65E0\u6CD5\u7EE7\u7EED\u4EAB\u53D7\u8BE5\u4F63\u91D1\u7387\uFF0C\u786E\u8BA4\u79FB\u9664\uFF1F",onO
// CITE 1598_ba00bc86b5.js @386991 StrategyEdit({strategy_id:i.strategy_id||"",is_check_swap:!0,del_users:[{app_id:null==i?void 0:null===(e=i.kol_info)||void 0===e?void 0:e.app_id,user_id:(null==i?void 0:null===(t=i.kol_info)||void 0===t?void 0:t.uid)||"",kol_source:null==i?void 0:null===(n=i.kol_info)||void 0===n?void 0:n.kol_source
// CITE 1598_ba00bc86b5.js @387338 case w.ON.EDIT_RATIO:if(!(null==i?void 0:i.strategy_id))return;(0,N.HK)("click_button",{button_for:"move_strategy_show",page_name:"\u53D8\u66F4\u63A8\u5E7F\u7B56\u7565"}),d.ZP.confirm({width:480,closable:!0,title:(0,a.jsxs)("span",{style:{display:"flex",alignItems:"center"},children:[(0,a.jsx)(c.ZP.
// CITE 1598_ba00bc86b5.js @388317 cancelButtonProps:{onClick:()=>{var e,t;(0,N.HK)("click_button",{button_for:"cancel_move_strategy",page_name:"\u53D8\u66F4\u63A8\u5E7F\u7B56\u7565"}),(0,I.OQ)({type:"move",strategyIds:null==i?void 0:i.strategy_id,productIds:F,recommendDarenIds:null==i?void 0:null===(e=i.kol_info)||void 0===e?void 0:e.uid,kolSource:null==i?void 0:null===(t=i.kol_info)||void 0
// CITE 481_ab448a41d8.js @180061 if("move"===o)return{publicDisabled:!0,publicTooltip:"\u8FC1\u79FB\u4EC5\u652F\u6301\u6307\u5B9A\u8FBE\u4EBA\u4F63\u91D1",specifyDisabled:!1,specifyTooltip:"",defaultMode:u.gO.specific,readonlyMode:"editable"};if(!n.length)return{publicDisa
// CITE 481_ab448a41d8.js @227484 "move"===H&&(d.is_check_swap=!0),Z.buyin_plan_api_serviceClient.StrategyCreate(d).then((e=(0,o._)(function*(e){var i,t;if((null==e?void 0:null===(t=e.data)||void 0===t?void 0:null===(i=t.error_strateg
// THE SUBSIDY AGREEMENT. The page's footer (the same for create and edit) disables 提交 while a product of the form asks for the 《精选联盟服务协议补充协议》 until a box is ticked, and ticking it SIGNS the
// agreement at once: a product that asks for it is BLOCKED here — this tool never signs for anyone:
// CITE 481_ab448a41d8.js @96418 O=null!==(i=null==N?void 0:N.some(e=>null==e?void 0:e.need_show_subsidy_agreement))&&void 0!==i&&i;var F=(e=(0,o._)(function*(e){if(!e){P(!1);return}L(!0);try{var i=yield b.buyin_plan_api_serviceClien
// WHAT IT READS BEFORE THE SEND (page transport, all reads but one POST): the shop's switches (GET /pc/api/strategy/navigation: is_multi_level true, is_ad_double_cos for a double, strategy_single_edit_limit,
// the low-commission status); the product's strategy drawer (GET getStrategyList: the strategy's row — kind 2, status, the commission, 投放内容要求 and end, the operations); the strategy's creators (GET
// getStrategyKolList, pageSize 2000: complete or nothing is sent); the product of the form (GET getPromotionData: present, no subsidy agreement asked for; its low_cos_limit); the limits (GET allKolCosLimit,
// only when the commission changes); the check of the creators to add (POST /pc/api/strategy/check/user with the strategy id, the page's 开始识别: a POST that, as far as the page's code shows, only
// reads; the preview prints every verdict and the platform's texts — the 策略变更提醒 is the only place where the platform says a creator is MOVED out of another strategy). Just before the send the row and
// the creators are read again; a strategy or a list that moved is not sent (STATE_CONFLICT), and every judgement above — the clock's 3 minutes for a dated end included — is made again with that read.
//
// THE READ-BACK, patient like the create's: the drawer row and the creator list are read after the write and, while something asked is NOT SHOWN YET (it reads as it did just before the send: a term of
// the row, an added creator not listed, a removed one still listed with no removal shown) and nothing read contradicts it (another value, an unasked creator that moved, a changed kind) and everything could be
// compared, again after 3, 6, 10 and 15 seconds (reads only; the write is never sent again): a row that shows its change while the creator list lags is still read again. A scheduled add or removal, a pending
// decrease and a read that cannot be compared are answers, not lags, and end the waiting. VERIFIED_SUCCESS only when EVERY requested change reads back: the commission, 投放内容要求 and end
// on the row, every added creator listed (an added creator listed with an add_time after the list's now_time is SCHEDULED — it takes effect then; one whose add_time or the list's now_time is not given
// cannot be told and is not a success), every removed creator gone from the list (one
// that is still listed with a del_time other than 3000-01-01 00:00:00 is a removal SCHEDULED for then, never called done), and no other creator moved. A commission that reads as before while the
// row shows a NEW pending adjustment is a scheduled decrease; a pending adjustment the row showed before the write must still be there unless the write changed the commission (the edit re-sends the current
// commission, as the page does, and what that does to a pending adjustment was never seen). Everything else is ACCEPTED_UNVERIFIED with the reason; what the read-back cannot compare (a list that is not complete, masked uids) is
// said. A wall or a lost login met while reading ends the run (76 / 77), it is never read as "the list could not show it".
//
// RESTORE: the result's restoreAgreement is an agreement for THIS command that undoes the creator changes (the added ones removed, the removed ones added) and the commission, 投放内容要求 and end the run
// changed (the previous terms, a double's 投放内容要求 too — a fixed commission carries none, so a double -> fixed edit DROPS the list, which the preview and the result say), runnable as --agreement (it names
// the product and the strategy). A removal is scheduled for 00:00; the page's code shows no way to take back a submitted removal (its 取消移除 undoes only a removal of the same session) and this tool does not
// add a creator whose removal is scheduled (its own refusal: whether the page's check would take such a creator again is not shown): a removed creator is added again once it has left the list; an added creator that was
// moved in from another strategy cannot be removed before its add_time. An ADD TO A LADDER STRATEGY CANNOT BE UNDONE at all — the page disables 移除 for a ladder and so does this command — and no restoreAgreement is
// offered for it: closing or deleting the strategy is the only way back. `promotion-strategy-close`, `-recover` and `-delete` with
// --designated and `promotion-strategy-state --product <id>` are the other ways. A strategy is not restored by a close: the creators were told at 00:00.
//
// NOT KNOWN (the open questions): the wire form of the body (the page's JSON, key order and all, never captured; whether the platform takes a fixed commission's missing ladder_cos_ratio as the page sends it);
// check/user's answer with a strategy id and whether it has side effects; whether and when an added creator is listed (add_time) and whether a removal is listed as scheduled (del_time) or gone; what the
// platform does with a creator who is in another designated strategy of the same product (is_check_swap true); the zone end_time is read in; whether a decrease of the commission is scheduled (pending)
// or applied; what the named creators see and when.
//
// NOT MIRRORED: the page also disables 阶梯佣金 for an 即时零售 small shop (isImmediateSmallshop); a ladder is never edited here beyond adding creators, so it does not matter; the page's feelgood / risk
// reports and its leave-the-page confirmation (beforeunload) are not requests of the edit.

import crypto from 'node:crypto';
import fs from 'node:fs';
import { sleep } from '../../cdp.mjs';
import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { runWritePlan, sendWrite, stopOf, writeAttempts } from '../../write-plan.mjs';
import { finishWrite, findRepeatedKey, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { navigationOf } from './promotion-features.mjs';
import {
    APP_ID, DEFAULT_UID_LIMIT, KOL_SOURCE_UID, LONG_TERM, NAVIGATION_PATH, PLATFORM_WORDS, TYPE, TYPE_NAME, adWords, beijingTextToMs, boundProblems, commissionWords, endLeadWords, listRow, lowCosRule,
    orientBounds, parseAdRequirement, parseCommission, parseEnd, parseUids, readCheckUser, readCosLimits, readKolList, readPromotionData, strategyLine,
} from './promotion-layered-common.mjs';
import { LIST_WAITS_MS } from './promotion-layered-run.mjs';
import { KIND, kindText, offersWords, readStrategyRows } from './promotion-strategy-common.mjs';
import {
    AGREEMENT_OPTIONS, JSON_HEADERS, OUTCOME_HELP, SITE, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, checkOut, parseAnswer,
} from './promotion-write-common.mjs';

/** The next 00:00 in Beijing time after `nowMs`, as "YYYY-MM-DD 00:00:00", when the end text is not later than it; null when it is (or cannot be read). */
export function endNotAfterNextMidnight(endText, nowMs) {
    const endMs = beijingTextToMs(endText);
    if (endMs === null || !Number.isFinite(endMs)) return null;
    const BEIJING = 8 * 3600 * 1000;
    const day = new Date(nowMs + BEIJING);
    const midnight = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate() + 1) - BEIJING;
    if (endMs > midnight) return null;
    const m = new Date(midnight + BEIJING);
    const pad = (n) => String(n).padStart(2, '0');
    return `${m.getUTCFullYear()}-${pad(m.getUTCMonth() + 1)}-${pad(m.getUTCDate())} 00:00:00`;
}

export const options = {
    product: { type: 'string' }, id: { type: 'string' }, 'add-uid': { type: 'string' }, 'remove-uid': { type: 'string' }, platform: { type: 'string' }, to: { type: 'string' },
    'ladder-bar': { type: 'string' }, 'ladder-to': { type: 'string' }, 'ad-requirement': { type: 'string' }, end: { type: 'string' },
    ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy buyin promotion-strategy-edit-designated — EDIT a 指定达人佣金 strategy: add creators, remove creators, change its commission or its end time (WRITE: a preview unless --execute)

  --product <id>       the product whose strategy this is (digits), as "buyin delivered-products" prints it (productId)
  --id <id>            the designated-creator strategy (digits), as "buyin promotion-strategy-state --product <id>" prints it (strategyId): ONE strategy per run. Its row in the
                       strategy drawer must be kind 2 (指定达人) and must offer 编辑 (operation 3) not greyed out — the platform's own switch
  --add-uid <uids>     creators to ADD: digits only, comma or space separated, no duplicate; each must come back from the page's own check (开始识别, now with the strategy:
                       check/user) as addable, and none may already be a creator of the strategy
  --remove-uid <uids>  creators to REMOVE: each must be in the strategy's creator list (getStrategyKolList) and the page must allow removing it (see below)
  --platform <p>       douyin (default: 抖音火山, app_id 1128) | xigua (西瓜头条, app_id 13): the platform of the creators to ADD (a removed creator's own app_id is read from the list)
  --to <n>             the new commission, a whole percent: --to 25 (a fixed commission) or --to <n>/<m> (a double commission, 日常佣金 n / 投放期佣金 m; only where the shop is
                       offered it). Omitted: the strategy's own commission is kept, as the drawer's row and the creator list read it (the page's edit form starts from them)
  --ad-requirement <l> a double commission only: 投放内容要求 — 1 真人出镜, 2 本人口播, 3 必须原创 (the numbers or the words, comma separated). Omitted: the strategy's own list is kept
  --end <e>            the new end: long (长期有效, 3000-01-01 00:00:00) or "YYYY-MM-DD HH:mm:ss" in Beijing time, at least 3 minutes from now (judged again just before the send).
                       Omitted: the strategy's own end is kept (and the page's rule applies to it too: a kept end less than 3 minutes ahead is refused)
  --agreement <file>   the written agreement as a JSON file — instead of every flag above:
                       { "product": "<id>", "id": "<strategy id>", "add": ["…"], "remove": ["…"], "platform": "douyin", "to": 25 | "20/30", "end": "long" | "2026-12-31 23:59:59",
                       "adRequirement": [1], "note": "…" }; unknown keys are refused, so is a flag next to an agreement that already gives the same part. The result's
                       restoreAgreement is such a file
  --ladder-bar, --ladder-to   REFUSED, with the page's reason: the edit page cannot change to a ladder commission or change a ladder's values (see below)
${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › 已推广商品 › 查看 › 策略 › 编辑 (the strategy drawer's row action, type 3) — the layered page /dashboard/alliance-plan/promote?type=edit&strategyIds=…&productIds=…
(指定达人 mode; the drawer is where the platform says whether a row may be edited). Its 提交 sends ONE StrategyEdit — POST /pc/api/strategy/edit, JSON — built by the page's edit builder:
  { is_check_swap: true, strategy_id, cos_ratio (not for a ladder), cos_ratio_info { ad_requirement, cos_ratio_type, cos_ratio, ladder_bar, ladder_cos_ratio } (not for a ladder),
    add_users [{ app_id, user_id, kol_source: 1 }], del_users [{ app_id, user_id, kol_source }], end_time (not for a ladder) }
with the strategy's current terms filled in where nothing was changed (the page prefills its form from the drawer row; keys it leaves undefined are not in the JSON). The body is in the header of
the source file with the page code it follows. A changed creator takes effect as the platform decides: a REMOVAL is scheduled (the page tags it 提交后次日0点生效, and a removal already
submitted 次日0点移除); a creator listed with an add_time after the list's own now_time is, as the page reads it, one moved in from another strategy (is_check_swap: the 策略变更提醒 of the check says so) and takes effect then (次日0点生效).
What the page refuses, and so does this command (a refusal is printed in the preview and nothing is sent): more than strategy_single_edit_limit creators added plus removed (单次改动的达人上限为N个,
200 without a limit); a ladder strategy with a 西瓜头条 creator listed or added (头条西瓜达人不支持阶梯佣金); a creator that is not addable by the check (开始识别); the commission values outside the page's
range for a unified form (0 to the activity cap, 80 without one; the double's second value 0 to 80) and, in the shop's low-commission EFFECT period, below the floor (最低佣金N%; the WARNING period only warns);
a dated end less than 3 minutes ahead — also the strategy's own kept end (结束时间需大于当前时间3分钟); a product that asks for the subsidy agreement (this tool never signs it); a shop whose edit page is the legacy one.
A LADDER strategy (阶梯佣金) can only have creators ADDED (the page: 请至少添加一个达人 when none is added): its three values and its end are disabled in the edit form, the buttons to and from a
ladder are disabled, and 移除 is disabled for it (阶梯策略不支持移除达人). A creator cannot be removed while its add_time is after the list's now_time (该达人已被迁移策略，次日0点生效，暂不支持移除) or its
del_time is not 3000-01-01 00:00:00 (a removal is already scheduled). ON PURPOSE, narrower than the page: a run that would leave the strategy no creator is refused (the page's own check counts the
removed rows it still shows) — a strategy without creators is closed or deleted with "promotion-strategy-close / -delete --designated". Per-creator commission changes in a multi-creator strategy
are a MOVE in the page (无法直接修改佣金率 … 只能对当前达人变更策略): "buyin promotion-strategy-create-designated --uid <creator> …" does that (its check names the old strategy: 策略变更提醒).
What it does: reads the shop's switches, the product's strategy drawer (the strategy's row), the strategy's creators (getStrategyKolList: complete or nothing is sent), the product of the form
(getPromotionData), the limits (allKolCosLimit, when the commission changes) and — through the page's own 开始识别 request, a POST that, as far as the page's code shows, only reads — the verdict on every
creator to add (with the strategy's id). With --execute it reads the row and the creators once more (a strategy or a list that moved is not sent: STATE_CONFLICT), sends ONE request and reads back,
patiently (re-read after 3, 6, 10 and 15 seconds while something asked is not shown yet and nothing read contradicts it): the drawer row's commission and end and the creator list. VERIFIED_SUCCESS only when EVERY requested change reads back;
a creator added with a future add_time, a removal that is only scheduled, a commission decrease that is pending, a list that does not show it yet are ACCEPTED_UNVERIFIED with that reason — never a success.
Restore: the result's restoreAgreement undoes the creator changes (added and removed swapped) and the commission and end (the previous terms), runnable as --agreement. A removal scheduled for 00:00
may not be undoable the same way (the page's code shows no way to take back a submitted removal — its 取消移除 undoes only a removal of the same session — and this tool does not add a creator whose removal is scheduled: its own refusal; the creator is added again once it has left the list).
An ADD TO A LADDER STRATEGY CANNOT BE UNDONE: the page disables 移除 for a ladder strategy and so does this command, so no restoreAgreement is offered for it — closing or deleting the strategy ("promotion-strategy-close / -delete --designated") is the only way back.
A double -> fixed edit DROPS the strategy's 投放内容要求 (a fixed commission carries none, as the page's body has it): the preview and the result say so, and the restoreAgreement brings the list back.
Availability: previewable (without --execute nothing is written, but the check of the creators to add — a POST that, as far as the page's code shows, only reads — is sent); verified OFFLINE only,
against a fake platform that answers only the shapes the page's code shows; never run against the platform (evidence grade B); real execution is NOT authorized — a real run is a separate decision,
with the objects, the allowed changes and the way back agreed in writing first.
Not verified: the request itself (a capture of the page's own submit would confirm it) and what the platform does with it — whether it takes the same body for a fixed strategy as for the page's (the
ladder_cos_ratio of a fixed commission is sent as the row carries it, absent when it has none), when an added creator is listed, whether a removal is listed as scheduled (del_time) or gone, whether the
creators are told.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

// ---------------------------------------------------------------------------------------------------------------------
// The input: every check that needs no read, before anything is made

const PLATFORMS = Object.freeze(['douyin', 'xigua']);
const EDIT_PATH = '/pc/api/strategy/edit';
const AGREEMENT_KEYS = Object.freeze(['product', 'id', 'add', 'remove', 'platform', 'to', 'end', 'adRequirement', 'note']);
const ID_TEXT = /^[1-9]\d{0,31}$/;
const XIGUA_APP = APP_ID.xigua;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const LADDER_WORDS = 'the page\'s edit form cannot change to or within a ladder commission (阶梯佣金): in edit mode its 固定佣金率 and 双佣金 buttons are disabled while the strategy is a ladder, its 阶梯佣金 button is '
    + 'disabled while it is fixed or double, and the ladder\'s three inputs and its end time are disabled — a ladder strategy is edited only by ADDING creators';

const named = (keys) => `${keys.slice(0, 3).map((k) => (k.length > 40 ? `${k.slice(0, 40)}…` : k)).join(', ')}${keys.length > 3 ? ` (and ${keys.length - 3} more)` : ''}`;

/**
 * The agreement of this command, read from a file: ONE object { product, id, add, remove, platform, to, end, adRequirement, note } (every key but product and id optional; null counts as absent, and so does an empty list of creators).
 * As strict as the other agreements: a regular file of at most 1 MB, valid JSON, no key written twice, the top level an object with only these keys, the ids canonical.
 */
export function readEditAgreement(file) {
    let text;
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > 1_000_000) throw usageError(`--agreement ${file}: not a regular file of at most 1 MB`);
        text = fs.readFileSync(file, 'utf8');
    } catch (err) {
        if (err?.exitCode === 2) throw err;
        throw usageError(`cannot read --agreement ${file} (${err?.code ?? 'error'})`);
    }
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        throw usageError(`--agreement ${file} is not valid JSON`);
    }
    let repeated;
    try {
        repeated = findRepeatedKey(text);
    } catch {
        throw usageError(`--agreement ${file} is nested more deeply than an agreement can be, so it cannot be checked for repeated keys`);
    }
    if (repeated) throw usageError(`--agreement ${file} names the same key twice (JSON keeps only the last one)`);
    if (!isObject(data)) throw usageError('the agreement must be one object: { "product": "…", "id": "…", "add": […], "remove": […], "to": …, "end": … }');
    const extra = Object.keys(data).filter((k) => !AGREEMENT_KEYS.includes(k));
    if (extra.length > 0) throw usageError(`the agreement has unknown key(s): ${named(extra)} (allowed: ${AGREEMENT_KEYS.join(', ')})`);
    const given = (k) => (data[k] === null ? undefined : data[k]);
    const idOf = (k) => {
        const v = given(k);
        const t = typeof v === 'number' ? (Number.isSafeInteger(v) ? String(v) : null) : v;
        if (typeof t !== 'string' || !ID_TEXT.test(t)) throw usageError(`the agreement's "${k}" must be an id (digits without leading zeros, as a string)`);
        return t;
    };
    const listOrText = (k, { emptyIsAbsent = false } = {}) => {
        const v = given(k);
        if (v !== undefined && !Array.isArray(v) && typeof v !== 'string') throw usageError(`the agreement's "${k}" must be a list (or a text of values)`);
        return emptyIsAbsent && Array.isArray(v) && v.length === 0 ? undefined : v;
    };
    const textOf = (k) => {
        const v = given(k);
        if (v !== undefined && typeof v !== 'string') throw usageError(`the agreement's "${k}" must be text`);
        return v;
    };
    const to = given('to');
    if (to !== undefined && !(typeof to === 'string' || typeof to === 'number' || isObject(to))) throw usageError('the agreement\'s "to" must be a number or a text like "20/30"');
    if (typeof to === 'number' && !(Number.isFinite(to) && (!Number.isInteger(to) || Number.isSafeInteger(to)))) throw usageError('the agreement\'s "to" is not a number that can be read exactly');
    return {
        product: idOf('product'), id: idOf('id'), add: listOrText('add', { emptyIsAbsent: true }), remove: listOrText('remove', { emptyIsAbsent: true }), platform: textOf('platform'), to, end: textOf('end'),
        adRequirement: listOrText('adRequirement'), note: textOf('note'),
    };
}

/**
 * The run's input from the flags or the agreement: { product, strategyId, add (uids), remove (uids), platform, appId, commission (parsed, or null: keep), ad (list, or null: keep), end ({ text, long }, or null: keep) }.
 * Usage errors only: nothing is read or made before these pass.
 */
export function editInput(opts, nowMs) {
    const hasAgreement = opts.agreement !== undefined;
    let data = {};
    if (hasAgreement) {
        for (const flag of ['product', 'id']) {
            if (opts[flag] !== undefined) throw usageError(`give --agreement (which names the product and the strategy), or --product with --id, not both (--${flag} is given next to --agreement)`);
        }
        data = readEditAgreement(opts.agreement);
        for (const [key, flag] of [['add', 'add-uid'], ['remove', 'remove-uid'], ['platform', 'platform'], ['to', 'to'], ['end', 'end'], ['adRequirement', 'ad-requirement']]) {
            if (data[key] !== undefined && opts[flag] !== undefined) throw usageError(`the agreement gives "${key}": do not give --${flag} next to it`);
        }
    }
    const pick = (key, flag) => (data[key] !== undefined ? data[key] : opts[flag]);
    const where = (key, flag) => (data[key] !== undefined ? `agreement "${key}"` : `--${flag}`);
    let product;
    let strategyId;
    if (hasAgreement) {
        product = data.product;
        strategyId = data.id;
    } else {
        if (opts.product === undefined) throw usageError('--product (the product id, as "buyin delivered-products" prints it) or --agreement is required');
        if (opts.id === undefined) throw usageError('--id (the strategy id, as "buyin promotion-strategy-state --product <id>" prints it) or --agreement is required');
        [product] = parseIdList(opts.product, { name: 'product', max: 1 });
        [strategyId] = parseIdList(opts.id, { name: 'id', max: 1 });
    }
    if (opts['ladder-bar'] !== undefined || opts['ladder-to'] !== undefined) throw usageError(`--ladder-bar / --ladder-to: ${LADDER_WORDS}`);
    const addSource = pick('add', 'add-uid');
    const removeSource = pick('remove', 'remove-uid');
    const add = addSource === undefined ? [] : parseUids(addSource, where('add', 'add-uid'));
    const remove = removeSource === undefined ? [] : parseUids(removeSource, where('remove', 'remove-uid'));
    const both = add.filter((u) => remove.includes(u));
    if (both.length > 0) throw usageError(`${where('add', 'add-uid')} and ${where('remove', 'remove-uid')} both name the creator ${both[0]}: a creator is added or removed, not both`);
    const platformSource = pick('platform', 'platform');
    const platform = platformSource ?? 'douyin';
    if (typeof platform !== 'string' || !PLATFORMS.includes(platform)) throw usageError(`${where('platform', 'platform')} must be ${PLATFORMS.join(' or ')} (got ${JSON.stringify(String(platform).slice(0, 40))})`);
    if (platformSource !== undefined && add.length === 0) throw usageError(`${where('platform', 'platform')} is the platform of the creators to ADD: it needs ${hasAgreement ? '"add"' : '--add-uid'} (a removed creator's platform is read from the list)`);
    const toSource = pick('to', 'to');
    let commission = null;
    if (toSource !== undefined) {
        if (isObject(toSource)) throw usageError(`${where('to', 'to')}: ${LADDER_WORDS}`);
        commission = parseCommission(toSource, where('to', 'to'), { allowLadder: false });
    }
    const adSource = pick('adRequirement', 'ad-requirement');
    let ad = null;
    if (adSource !== undefined) {
        if (commission !== null && commission.type !== TYPE.double) throw usageError(`${where('adRequirement', 'ad-requirement')} (投放内容要求) is drawn by the page only for a double commission`);
        ad = parseAdRequirement(adSource, where('adRequirement', 'ad-requirement'));
    }
    const endSource = pick('end', 'end');
    const end = endSource === undefined ? null : parseEnd(endSource, nowMs, where('end', 'end'));
    if (add.length === 0 && remove.length === 0 && commission === null && ad === null && end === null) {
        throw usageError('nothing to change: give creators to add or remove, a new commission (--to), a 投放内容要求 or a new end (--end)');
    }
    return { product, strategyId, add, remove, platform, appId: APP_ID[platform], commission, ad, end, note: data.note ?? null };
}

// ---------------------------------------------------------------------------------------------------------------------
// The request (pure)

/**
 * The body of the page's edit builder `g` (export Yr of module 161264) for these inputs, as the page's JSON writes it: keys in the builder's order, a key whose value is undefined absent, a NaN
 * (the page's Number(undefined)) null. `type` 1 fixed, 2 ladder, 3 double; `ratio`, `second`, `bar`, `ad` are the form's values (null: the form holds none, undefined in the page); `endTime` the text;
 * `adds` [{ uid, appId }], `dels` [{ uid, appId, kolSource }]. For a ladder the page deletes cos_ratio_info and leaves cos_ratio and end_time undefined.
 */
export function designatedEditBody({ strategyId, type, ratio, second, bar, ad, endTime, adds, dels }) {
    const ladder = type === TYPE.ladder;
    const double = type === TYPE.double;
    const body = {
        is_check_swap: true,
        strategy_id: strategyId,
        cos_ratio: ladder ? undefined : Number(ratio ?? undefined),
        cos_ratio_info: {
            ad_requirement: double ? ad ?? undefined : [], cos_ratio_type: type, cos_ratio: ratio ?? undefined, ladder_bar: ladder ? bar ?? undefined : 0, ladder_cos_ratio: second ?? undefined,
        },
        add_users: adds.map((c) => ({ app_id: c.appId, user_id: String(c.uid), kol_source: KOL_SOURCE_UID, recommend_source: undefined })),
        del_users: dels.map((c) => ({ app_id: c.appId, user_id: String(c.uid), kol_source: c.kolSource ?? undefined })),
        end_time: ladder ? undefined : endTime,
    };
    if (ladder) delete body.cos_ratio_info;
    return JSON.parse(JSON.stringify(body));
}
export const designatedEditRequest = (args) => buildRequest({ site: SITE, path: EDIT_PATH, method: 'POST', body: designatedEditBody(args), headers: JSON_HEADERS.map(([k, v]) => [k, v]) });

// ---------------------------------------------------------------------------------------------------------------------
// What the strategy reads as

const sameList = (a, b) => (a ?? []).join(',') === (b ?? []).join(',');
const listedAfterNow = (c) => {
    const add = c.addTime === null ? null : beijingTextToMs(c.addTime);
    const now = c.nowTime === null ? null : beijingTextToMs(c.nowTime);
    return add !== null && now !== null && add > now;
};
/** When a listed creator's add takes effect, as the list says it: 'future' (add_time after the list's own now_time), 'effective', or 'unknown' (either of the two is not given or not a date-time). */
const addTiming = (c) => {
    const add = c.addTime === null ? null : beijingTextToMs(c.addTime);
    const now = c.nowTime === null ? null : beijingTextToMs(c.nowTime);
    if (add === null || now === null) return 'unknown';
    return add > now ? 'future' : 'effective';
};
const kolKey = (c) => `${c.appId}:${c.uid}:${c.addTime}:${c.delTime}`;
const digestOf = (kols) => crypto.createHash('sha1').update(kols.creators.map(kolKey).sort().join('\n')).digest('hex').slice(0, 12);

/** What a preview prints and the read just before the send is compared with: the row and the creators as one text (the creators as a count and a digest, never their names). */
export function stateText(row, kols) {
    const creators = kols === null ? 'creators not read' : `creators=${kols.creators.length}#${digestOf(kols)}${kols.complete ? '' : ' (incomplete)'}`;
    const pending = row.pendingCos === null && row.pendingCosAd === null ? '-' : `${row.pendingCos ?? '-'}/${row.pendingCosAd ?? '-'}`;
    return `(status=${row.status}; kind=${row.kind ?? '?'}; offers=${row.offered.join(',') || 'none'}; grey=${row.grey.join(',') || 'none'}; commission=${row.cosRatioType ?? '?'}:${row.cosRatio ?? '?'}:${row.ladderCosRatio ?? '-'}:${row.ladderBar ?? '-'}; `
        + `ad=${row.adRequirement === null ? '-' : row.adRequirement.join(',') || 'none'}; end=${row.endTime ?? '?'}; pending=${pending}; ${creators})`;
}

const endWords = (end) => (end.long ? 'ends never (长期有效, 3000-01-01 00:00:00)' : `ends ${end.text} (Beijing time)`);

/** The words of the terms a strategy ends with: its commission and its end. */
function termsWords(final, end, droppedAd = null) {
    const c = final.type === TYPE.ladder
        ? `ladder commission as it is${final.ratio === null ? '' : ` (default ${final.ratio}%, ${final.second ?? '?'}% from ${final.bar ?? '?'} orders)`}`
        : `${commissionWords({ type: final.type, ratio: final.ratio, bar: null, second: final.second })}${final.type === TYPE.double ? `, 投放内容要求 ${final.ad === null ? 'as it is' : adWords(final.ad)}` : ''}`
            + `${droppedAd === null ? '' : `, 投放内容要求 none (the double's ${adWords(droppedAd)} is DROPPED: a fixed commission carries none, as the page's body has it)`}`;
    return `${c}; ${end === null ? 'its end as it is' : endWords(end)}`;
}

const verdictWords = (v) => {
    const parts = [v.addable ? 'addable' : 'NOT addable'];
    if (v.reminder !== null) parts.push(`策略变更提醒: ${v.reminder}`);
    if (v.reason !== null) parts.push(`reason: ${v.reason}`);
    for (const e of v.errors) parts.push(`product ${e.productId ?? '?'}: ${e.reason ?? '(no reason)'}${e.confirmText ? ` [${e.confirmText}]` : ''}`);
    return parts.join(' — ');
};

// ---------------------------------------------------------------------------------------------------------------------
// The judgement before the send (pure)

/**
 * Everything the page would judge, for ONE strategy: `row` (the drawer's row, listRow), `kols` (readKolList's answer, or null), `pd` (the product's getPromotionData entry, undefined when the answer lacks it, null when it was not read), `nav`,
 * `limit` (the creators limit), `limits` (readCosLimits' answer or null), `rule` (lowCosRule), `check` (readCheckUser's answer or null: the adds are not judged without it), `nowMs`.
 * Returns { blocked, warnings, noChange, final, end, adds, dels, desired, previewDetail, body (the request body when nothing blocks), valuesChanged (type, commission or second value), adChanged, adDropped (the double's list a fixed commission drops, or null), commissionChanged (either), endChanged, curEnd, cur, remaining }.
 */
export function evaluateEdit({ input, nav, pd, limit, limits, rule, row, kols, check, nowMs }) {
    const blocked = [];
    const warnings = [];
    const id = input.strategyId;
    const cur = { type: row.cosRatioType, ratio: row.cosRatio, second: row.ladderCosRatio, bar: row.ladderBar, ad: row.adRequirement };
    if (!nav.isMultiLevel) blocked.push('the shop\'s edit page is the legacy one (is_multi_level is false): only the layered page\'s edit builder is specified here, so nothing is sent (a capture of the legacy edit would be needed)');
    if (pd === undefined) blocked.push('the product is not among the products the edit form gets (getPromotionData): the page answers 商品状态异常 and leaves');
    else if (pd !== null && pd.needsAgreement) blocked.push('the product asks for the 《精选联盟服务协议补充协议》 (need_show_subsidy_agreement): the page\'s footer disables 提交 until it is signed (a tick that signs it at once) and this tool never signs an agreement — sign it in the page, then run again');
    if (row.kind === null) blocked.push('the row does not say its kind (valid_kol_range), so it cannot be told to be a designated-creator strategy');
    else if (row.kind !== KIND.DESIGNATED) blocked.push(`kind ${row.kind}${kindText(row.kind) ? ` (${kindText(row.kind)})` : ''} is not a designated-creator strategy: this command edits kind 2 (指定达人) only — the commission of the others is "promotion-strategy-cos-ratio"`);
    if (row.grey.includes(3)) blocked.push('the row shows 编辑 greyed out (operation 3, is_grey): the platform\'s own switch says it may not be edited');
    else if (!row.offered.includes(3)) blocked.push(`the row does not offer 编辑 (operation 3): it offers ${offersWords(row)} — the platform's own switch`);
    if (row.kind === KIND.DESIGNATED && kols === null) blocked.push('the strategy\'s creators were not read');
    if (kols !== null && !kols.complete) blocked.push(`the strategy's creator list is not complete (${kols.creators.length} rows, the answer's total is ${kols.total}): a removal or an addition could not be checked against it`);
    if (![TYPE.fixed, TYPE.ladder, TYPE.double].includes(cur.type)) {
        blocked.push(`the row's commission type (cos_ratio.cos_ratio_type) is ${cur.type ?? 'not stated'}, not 1 fixed, 2 ladder or 3 double: the edit form cannot be filled from it`);
    }
    // ---- the terms the strategy ends with
    const ladder = cur.type === TYPE.ladder;
    let final = null;
    let end = null;
    if (cur.type === TYPE.fixed || cur.type === TYPE.double) {
        const to = input.commission;
        const type = to !== null ? to.type : cur.type;
        if (type === TYPE.double && cur.type !== TYPE.double && !nav.isAdDoubleCos) blocked.push('the shop is not offered the double commission (is_ad_double_cos is false): the page does not show 双佣金');
        if (input.ad !== null && type !== TYPE.double) blocked.push('--ad-requirement (投放内容要求) is drawn by the page only for a double commission: this strategy would not be one');
        let ratio;
        let second;
        if (to !== null) {
            ratio = to.ratio;
            // a fixed commission keeps the second value the row carries (the page's form field stays as the row filled it) unless the strategy was a double one: switching away clears the field
            second = type === TYPE.double ? to.second : cur.type === TYPE.fixed ? cur.second : null;
        } else {
            ratio = cur.ratio;
            second = cur.second;
            if (cur.ratio === null) blocked.push('the row carries no commission (cos_ratio.cos_ratio): there is nothing to keep — give --to');
            if (type === TYPE.double && cur.second === null) blocked.push('the row does not carry the double commission\'s second value (cos_ratio.ladder_cos_ratio): there is nothing to keep — give --to <n>/<m>');
        }
        final = { type, ratio, second, bar: null, ad: type === TYPE.double ? (input.ad !== null ? input.ad : cur.ad) : [] };
        if (input.end !== null) end = input.end;
        else if (row.endTime === null) blocked.push('the row carries no end_time: the page\'s form would start from "now" and refuse it — give --end');
        else end = { text: row.endTime, long: row.endTime === LONG_TERM };
        if (end !== null && !end.long) {
            const late = endLeadWords(end.text, nowMs);
            if (late !== null) blocked.push(input.end !== null ? `the end time ${late}` : `the strategy's own end time (kept as it is) ${late}: the page's validator refuses it unchanged — give --end`);
            // the platform's own rule for an edit (its answer to the first real edit, 2026-10-21: code -5154 当前策略的结束时间需晚于次日零点): the end the edit carries must be later than 00:00 of
            // the next day in Beijing time — a create may end today, an edit may not; every edit carries the end, so a kept one is held to it too
            const notAfterMidnight = endNotAfterNextMidnight(end.text, nowMs);
            if (late === null && notAfterMidnight !== null) {
                blocked.push(input.end !== null
                    ? `the end time ${end.text} is not later than ${notAfterMidnight}: the platform refuses an edit whose end is not later than 00:00 of the next day (its answer: code -5154 当前策略的结束时间需晚于次日零点)`
                    : `the strategy's own end time ${end.text} (kept as it is) is not later than ${notAfterMidnight}: the platform refuses any edit of a strategy whose end is not later than 00:00 of the next day (its answer: code -5154 当前策略的结束时间需晚于次日零点) — such a strategy can only run out`);
            }
        }
    } else if (ladder) {
        if (input.commission !== null) blocked.push(`--to: ${LADDER_WORDS}`);
        if (input.ad !== null) blocked.push('--ad-requirement: 投放内容要求 is drawn by the page only for a double commission, and this strategy is a ladder');
        if (input.end !== null) blocked.push(`--end: the end time of a ladder strategy is disabled in the edit form and the page's body leaves it out (${LADDER_WORDS})`);
        if (input.remove.length > 0) blocked.push('creators cannot be removed from a ladder strategy: the page disables 移除 for it (阶梯策略不支持移除达人)');
        if (input.add.length === 0) blocked.push('a ladder strategy is edited only by adding creators, and none is given (the page: 请至少添加一个达人)');
        final = { type: TYPE.ladder, ratio: cur.ratio, second: cur.second, bar: cur.bar, ad: null };
    }
    // ---- the page's ranges for a changed commission, and its low-commission wrapper
    if (final !== null && final.type !== TYPE.ladder && input.commission !== null && limits !== null) {
        const entry = limits.orient.get(input.product);
        const bounds = orientBounds({ type: final.type, mode: 'same', entry, entries: [...limits.orient.values()], ratio: final.ratio });
        for (const problem of boundProblems({ type: final.type, ratio: final.ratio, bar: null, second: final.second }, bounds, rule)) blocked.push(`${problem} (${bounds.source})`);
        if (rule.mode === 'warn') {
            for (const [name, value] of [['the commission', final.ratio], ...(final.type === TYPE.double ? [['the second value', final.second]] : [])]) {
                if (value < rule.floor) warnings.push(`低佣金门槛: ${name} ${value} is below the low-commission minimum ${rule.floor}: the shop is in its low-commission warning period (low_cos_status 1), where the page only warns`);
            }
        }
    } else if (final !== null && final.type !== TYPE.ladder && input.commission === null && rule.mode === 'refuse') {
        for (const [name, value] of [['the commission', final.ratio], ...(final.type === TYPE.double ? [['the second value', final.second]] : [])]) {
            if (value !== null && value < rule.floor) warnings.push(`低佣金门槛: the kept ${name} ${value} is below the low-commission minimum ${rule.floor} of the shop's low-commission effect period: the page's wrapper judges every commission input at submit (最低佣金${rule.floor}%), so the page would refuse it — the platform decides`);
        }
    }
    if (final !== null && final.type !== TYPE.ladder && (row.pendingCos !== null || row.pendingCosAd !== null)) {
        warnings.push(`the row shows a pending commission adjustment (edit_cos_text ${row.pendingCos === null ? 'absent' : JSON.stringify(row.pendingCos)}${row.pendingCosAd === null ? '' : `, edit_cos_text_ad ${JSON.stringify(row.pendingCosAd)}`}): this edit re-sends the strategy's current commission, as the page's form would, and what that does to the pending adjustment was never seen — the read-back says if it is gone`);
    }
    if (ladder && input.add.length > 0) {
        warnings.push('NOT REVERSIBLE: an add to a ladder strategy cannot be undone, by the page or by this tool — the page disables 移除 for a ladder strategy and this command refuses removals there; closing or deleting the strategy ("promotion-strategy-close / -delete --designated") is the only way back, and no restoreAgreement is offered');
    }
    if (row.source === 6) warnings.push('this strategy was created by a seckill activity (source 6): the page asks 确认编辑推广策略？ — 该佣金策略由秒杀活动创建，变更后将会影响参与秒杀活动的达人佣金，请谨慎操作 — before it opens the edit page; running this with --execute is that confirmation');
    // ---- the creators
    const adds = input.add.map((uid) => ({ uid, appId: input.appId }));
    const dels = [];
    let remaining = null;
    if (kols !== null && kols.complete) {
        const listed = kols.creators;
        const active = (c) => c.delTime === LONG_TERM;
        for (const a of adds) {
            const hit = listed.filter((c) => c.uid === a.uid && c.appId === a.appId);
            if (hit.length > 0) {
                blocked.push(active(hit[0]) ? `creator ${a.uid} is already a creator of this strategy`
                    : `creator ${a.uid} is listed with a removal already scheduled (del_time ${hit[0].delTime ?? 'not stated'}): this command does not add it again — the page's code shows no way to take back a submitted removal (its 取消移除 undoes only a removal of the same session) and whether the check would take it again is not known`);
            }
        }
        for (const uid of input.remove) {
            const hit = listed.filter((c) => c.uid === uid);
            if (hit.length === 0) { blocked.push(`creator ${uid} is not among the strategy's creators (getStrategyKolList: ${listed.length} listed)`); continue; }
            if (hit.length > 1) { blocked.push(`${hit.length} listed creators carry uid ${uid} (more than one platform): which one is meant cannot be told`); continue; }
            const c = hit[0];
            const why = [];
            if (c.appId === null) why.push('the list does not give its app_id, which the page\'s request carries');
            if (listedAfterNow(c)) why.push(`its add_time ${c.addTime} is after the list's now_time ${c.nowTime}: the page disables 移除 for it (该达人已被迁移策略，次日0点生效，暂不支持移除)`);
            if (c.delTime === null) why.push('the list does not give its del_time: the page then reads it as a removal already scheduled and disables 移除');
            else if (!active(c)) why.push(`a removal is already scheduled (del_time ${c.delTime}): the page disables 移除 and tags it 次日0点移除`);
            if (why.length > 0) blocked.push(`creator ${uid} cannot be removed: ${why.join('; ')}`);
            else dels.push({ uid, appId: c.appId, kolSource: c.kolSource });
        }
        const changes = input.add.length + input.remove.length;
        if (changes > limit) blocked.push(`${changes} creators are added or removed but the account's strategy_single_edit_limit is ${limit}: the page refuses more (单次改动的达人上限为${limit}个)`);
        if (ladder && (listed.some((c) => c.appId === XIGUA_APP) || (adds.length > 0 && input.appId === XIGUA_APP))) {
            blocked.push('a ladder strategy cannot hold a 西瓜头条 creator: the page refuses to submit (头条西瓜达人不支持阶梯佣金，请修改后提交), whether one is listed or being added');
        }
        remaining = listed.filter((c) => active(c) && !input.remove.includes(c.uid)).length + adds.length;
        if (remaining === 0) {
            blocked.push('this would leave the strategy without a creator: refused on purpose (narrower than the page, whose own check counts the removed rows it still shows) — close or delete the strategy with "promotion-strategy-close / -delete --designated" instead');
        }
        if (listed.some((c) => !/^\d+$/.test(c.uid))) warnings.push('the creator list shows uids that are not digits (masked or encrypted?): a creator to add may already be listed under another form, and a read-back cannot compare them');
    }
    if (check !== null) {
        for (const v of check.verdicts.filter((x) => !x.addable)) blocked.push(`creator ${v.uid} cannot be added (check/user: not a key of user_success_result): ${verdictWords(v)}`);
    }
    // ---- what changes
    const valuesChanged = final !== null && final.type !== TYPE.ladder && (final.type !== cur.type || final.ratio !== cur.ratio || (final.type === TYPE.double && final.second !== cur.second));
    const adChanged = final !== null && final.type === TYPE.double && input.ad !== null && !sameList(final.ad, cur.ad);
    const commissionChanged = valuesChanged || adChanged;
    // a double -> fixed edit drops the 投放内容要求: the page's body carries [] for a fixed commission
    const adDropped = final !== null && final.type === TYPE.fixed && cur.type === TYPE.double && cur.ad !== null && cur.ad.length > 0 ? cur.ad : null;
    const endChanged = end !== null && end.text !== row.endTime;
    const noChange = blocked.length === 0 && adds.length === 0 && dels.length === 0 && !commissionChanged && !endChanged;
    const addWords = adds.length === 0 ? 'none' : adds.map((a) => a.uid).join(', ');
    const delWords = input.remove.length === 0 ? 'none' : input.remove.join(', ');
    const desired = final === null ? `the requested edit of strategy ${id}`
        : `designated strategy ${id}: ${termsWords(final, end, adDropped)}; creators added: ${addWords}; creators removed: ${delWords}`;
    const where = `${strategyLine(row)}, offers ${offersWords(row)}${kols === null ? '' : `, ${kols.creators.length} creator(s) listed`}`;
    const reminders = check === null ? '' : check.verdicts.filter((v) => v.addable && v.reminder !== null).map((v) => `; 策略变更提醒 for creator ${v.uid}: ${v.reminder}`).join('');
    const warn = warnings.map((w) => `; WARNING ${w}`).join('');
    const previewDetail = blocked.length > 0
        ? `blocked — ${blocked.join('; ')}; nothing is sent for it (${where})${warn}`
        : noChange ? `${where}: already as requested${warn}`
            : `${where} -> edit: ${final === null ? '' : termsWords(final, end, adDropped)}${valuesChanged ? ` (commission changes from ${cur.type === TYPE.double ? `${cur.ratio}/${cur.second}` : cur.ratio})` : ''}${adChanged ? ` (投放内容要求 changes from ${adWords(cur.ad ?? [])})` : ''}${endChanged ? ` (end changes from ${row.endTime ?? '?'})` : ''}; `
                + `${adds.length} creator(s) of ${PLATFORM_WORDS[input.platform]} added, ${dels.length} removed${remaining === null ? '' : `; ${remaining} creator(s) stay`}${reminders}${warn}`;
    let body = null;
    if (blocked.length === 0 && !noChange && final !== null) {
        body = designatedEditBody({
            strategyId: id, type: final.type, ratio: final.ratio, second: final.second, bar: final.bar, ad: final.ad, endTime: end === null ? undefined : end.text, adds, dels,
        });
    }
    return { blocked, warnings, noChange, final, end, adds, dels, desired, previewDetail, body, commissionChanged, valuesChanged, endChanged, adChanged, adDropped, curEnd: row.endTime, cur, remaining };
}

// ---------------------------------------------------------------------------------------------------------------------
// The read-back (pure)

/**
 * What a read of the row and the creator list after the write shows, as { text, … }: `text` equals `e.desired` exactly when EVERYTHING asked for reads back. `e` is evaluateEdit's answer for
 * the strategy as it was just before the send, `after` { row (or null), rowWhy, kols (or null), kolsWhy }, `before` { row, kols } the state just before the send.
 */
export function judgeEdit({ e, input, after, before }) {
    const row = after.row;
    if (row === null) return { text: `the strategy could not be read back from the product's drawer: ${after.rowWhy}`, readable: false, lagging: false };
    const differs = [];
    const waits = [];
    const gaps = [];
    const notListed = [];
    const stillListed = [];
    // `lags`: something asked reads as it did BEFORE the write (the lists may lag); `contradicts`: something reads as neither (the platform did something else, or something unasked moved)
    let lags = false;
    let contradicts = false;
    const differ = (text, lag) => { differs.push(text); if (lag) lags = true; else contradicts = true; };
    if (row.kind !== KIND.DESIGNATED) differ(`its kind is ${row.kind ?? 'not stated'}, not 2 (指定达人)`, false);
    const f = e.final;
    const commission = []; // [{ text, lag }]
    const term = (text, now, was) => commission.push({ text, lag: now === was });
    if (f.type === TYPE.ladder) {
        // a ladder cannot be changed by this edit: its values must read as they did
        if (row.cosRatioType !== e.cur.type) commission.push({ text: `its commission type is ${row.cosRatioType ?? 'not stated'}, not ${e.cur.type}`, lag: false });
        for (const [name, now, was] of [['commission', row.cosRatio, e.cur.ratio], ['second value', row.ladderCosRatio, e.cur.second], ['ladder threshold', row.ladderBar, e.cur.bar]]) {
            if (was !== null && now !== was) commission.push({ text: `its ${name} is ${now ?? 'not stated'}, not the ${was} it had`, lag: false });
        }
    } else {
        if (row.cosRatioType !== f.type) term(`its commission type is ${row.cosRatioType ?? 'not stated'}, not ${f.type}`, row.cosRatioType, e.cur.type);
        if (row.cosRatio !== f.ratio) term(`its commission is ${row.cosRatio ?? 'not stated'}, not ${f.ratio}`, row.cosRatio, e.cur.ratio);
        if (f.type === TYPE.double && row.ladderCosRatio !== f.second) term(`its second value is ${row.ladderCosRatio ?? 'not stated'}, not ${f.second}`, row.ladderCosRatio, e.cur.second);
        if (f.type === TYPE.fixed && row.ladderCosRatio !== null && row.ladderCosRatio !== 0 && row.ladderCosRatio !== f.second) term(`its second value is ${row.ladderCosRatio}, not none`, row.ladderCosRatio, e.cur.second);
    }
    const marks = (r) => (r === null || (r.pendingCos === null && r.pendingCosAd === null) ? null : `${r.pendingCos ?? '-'}${r.pendingCosAd === null ? '' : ` / ${r.pendingCosAd}`}`);
    const pendingBefore = marks(before.row);
    const pendingNow = marks(row);
    // a pending adjustment that is NEW explains a commission that is not applied yet (the page takes a lower commission at 00:00 the next day); one that was there before the write explains nothing
    if (commission.length > 0 && pendingNow !== null && pendingNow !== pendingBefore) {
        waits.push(`the new commission is not applied yet and the row shows a pending adjustment (${pendingNow}): the page takes a lower commission at 00:00 the next day (${commission.map((c) => c.text).join('; ')})`);
    } else {
        for (const c of commission) differ(c.text, c.lag);
    }
    // a pending adjustment the row showed before the write must still be there, unless the write changed the commission itself
    if (f.type !== TYPE.ladder && pendingBefore !== null && !e.valuesChanged && pendingNow !== pendingBefore) {
        differ(pendingNow === null ? `the pending adjustment (${pendingBefore}) that the row showed before the write is gone` : `the pending adjustment of the row changed from ${pendingBefore} to ${pendingNow}`, false);
    }
    if (f.type === TYPE.double) {
        if (row.adRequirement === null) { if (f.ad !== null && f.ad.length > 0) gaps.push('its 投放内容要求 (strategy_info.ad_requirement) is not given back'); }
        else if (f.ad !== null && !sameList(row.adRequirement, f.ad)) differ(`its 投放内容要求 is ${adWords(row.adRequirement)}, not ${adWords(f.ad)}`, sameList(row.adRequirement, e.cur.ad));
    }
    if (e.end !== null) {
        if (row.endTime === null) differ('its end_time is not stated', false);
        else if (e.end.long ? !row.endTime.startsWith('3000-') : row.endTime !== e.end.text) differ(`its end_time is ${row.endTime}, not ${e.end.long ? 'long-term (year 3000)' : e.end.text}`, row.endTime === e.curEnd);
    }
    let creators = null;
    if (after.kols === null) gaps.push(after.kolsWhy ?? 'the creator list could not be read');
    else if (!after.kols.complete) gaps.push(`the creator list is not complete (${after.kols.creators.length} rows, the answer's total is ${after.kols.total})`);
    else {
        const listed = after.kols.creators;
        const masked = listed.some((c) => !/^\d+$/.test(c.uid));
        const addedListed = [];
        for (const a of e.adds) {
            const hit = listed.find((c) => c.uid === a.uid && c.appId === a.appId);
            if (hit === undefined) { notListed.push(a.uid); continue; }
            const timing = addTiming(hit);
            if (timing === 'future') waits.push(`creator ${a.uid} is listed with add_time ${hit.addTime} after the list's now_time ${hit.nowTime}: it takes effect then (the page: 次日0点生效)`);
            else if (timing === 'unknown') gaps.push(`creator ${a.uid} is listed, but its add_time or the list's now_time is not given (add_time ${hit.addTime ?? 'missing'}, now_time ${hit.nowTime ?? 'missing'}), so when the add takes effect is not known`);
            else if (hit.delTime !== LONG_TERM) differ(`creator ${a.uid} is listed with del_time ${hit.delTime ?? 'not stated'}, as if it were being removed`, false);
            else addedListed.push(a.uid);
        }
        const removedGone = [];
        for (const d of e.dels) {
            const hit = listed.find((c) => c.uid === d.uid && c.appId === d.appId);
            if (hit === undefined) { removedGone.push(d.uid); continue; }
            if (hit.delTime !== LONG_TERM) waits.push(`creator ${d.uid} is still listed with del_time ${hit.delTime ?? 'not stated'}: the removal is scheduled (the page: 次日0点移除), not done yet`);
            else stillListed.push(d.uid);
        }
        if (masked && notListed.length > 0) gaps.push('the creator list shows uids that are not digits (masked or encrypted?), so the creators that are not listed may be listed under another form');
        if (before.kols !== null && before.kols.complete) {
            const asked = new Set([...e.adds.map((a) => `${a.appId}:${a.uid}`), ...e.dels.map((d) => `${d.appId}:${d.uid}`)]);
            const was = new Map(before.kols.creators.map((c) => [`${c.appId}:${c.uid}`, c]));
            const now = new Map(listed.map((c) => [`${c.appId}:${c.uid}`, c]));
            const gone = [...was.keys()].filter((k) => !now.has(k) && !asked.has(k));
            const fresh = [...now.keys()].filter((k) => !was.has(k) && !asked.has(k));
            const scheduled = [...now.entries()].filter(([k, c]) => was.has(k) && !asked.has(k) && was.get(k).delTime === LONG_TERM && c.delTime !== LONG_TERM);
            if (gone.length > 0) differ(`${gone.length} creator(s) that were not asked about are no longer listed`, false);
            if (fresh.length > 0) differ(`${fresh.length} creator(s) that were not asked about are listed now`, false);
            if (scheduled.length > 0) differ(`${scheduled.length} creator(s) that were not asked about now show a scheduled removal`, false);
        }
        creators = { listed: listed.length, addedListed, addedNotListed: notListed, removedGone, removedStillListed: stillListed };
    }
    const parts = [];
    if (differs.length > 0) parts.push(`it differs from the request: ${differs.join('; ')}`);
    if (waits.length > 0) parts.push(`scheduled, not done yet: ${waits.join('; ')}`);
    if (notListed.length > 0) parts.push(`${notListed.length} of ${e.adds.length} added creator(s) are not listed yet (${notListed.join(', ')}): the list lags, or the add is scheduled`);
    if (stillListed.length > 0) parts.push(`${stillListed.length} of ${e.dels.length} removed creator(s) are still listed with no removal shown (${stillListed.join(', ')})`);
    if (gaps.length > 0) parts.push(`not comparable: ${gaps.join('; ')}`);
    // the read-back waits while something asked is not shown yet (it reads as before the write), nothing read contradicts it and everything could be compared
    const lagging = (lags || notListed.length > 0 || stillListed.length > 0) && !contradicts && gaps.length === 0;
    const base = { strategyId: row.strategyId, kind: row.kind, status: row.status, readable: true, lagging, ...(creators === null ? {} : { creators }), scheduled: waits.length > 0 };
    if (parts.length === 0) return { text: e.desired, ...base };
    return { text: `the read-back does not show everything asked: ${parts.join('. ')}`, ...base };
}

// ---------------------------------------------------------------------------------------------------------------------
// The run

/** One read of the strategy's row (the drawer) — and, for a designated strategy, of its creators. */
async function readStrategy(t, input) {
    const answer = await readStrategyRows(t, input.product, { project: listRow });
    const rows = answer.byId.get(input.strategyId) ?? [];
    if (rows.length !== 1) {
        const why = rows.length > 1 ? `${rows.length} rows carry strategy ${input.strategyId}: which one is meant cannot be told`
            : answer.complete ? `strategy ${input.strategyId} is not among the strategies the drawer lists for this product`
                : `no row for strategy ${input.strategyId}; the list of this product's strategies is not known to be complete (${answer.rows.length} rows over ${answer.pages} page(s)${answer.total === null ? '' : `, the answer's total is ${answer.total}`}), so a missing row proves nothing`;
        return { row: null, why, kols: null, list: answer };
    }
    const row = rows[0];
    const kols = row.kind === KIND.DESIGNATED ? await readKolList(t, input.product, input.strategyId) : null;
    return { row, why: null, kols, list: answer };
}

/** A read for the read-back: what could not be read is a reason, not a failure — except a wall or a lost login, which end the run. */
async function readAfter(t, input) {
    let row = null;
    let rowWhy = null;
    let kols = null;
    let kolsWhy = null;
    try {
        const answer = await readStrategyRows(t, input.product, { project: listRow });
        const rows = answer.byId.get(input.strategyId) ?? [];
        if (rows.length === 1) row = rows[0];
        else rowWhy = rows.length > 1 ? `${rows.length} rows carry the strategy` : answer.complete ? 'the strategy is no longer among the strategies the drawer lists for this product' : 'the list of the product\'s strategies is not known to be complete';
    } catch (err) {
        if (stopOf(err)) throw err;
        rowWhy = `the drawer could not be read: ${String(err?.message ?? err).slice(0, 300)}`;
    }
    if (row !== null) {
        try {
            kols = await readKolList(t, input.product, input.strategyId);
        } catch (err) {
            if (stopOf(err)) throw err;
            kolsWhy = `the creators of the strategy could not be read: ${String(err?.message ?? err).slice(0, 300)}`;
        }
    }
    return { row, rowWhy, kols, kolsWhy };
}

/**
 * The agreement that undoes a run: the creators swapped, the previous commission (a double's 投放内容要求 too, also when a double -> fixed edit dropped it) and end where the run changed them. `agreement` is null
 * where nothing can be offered: an add to a LADDER strategy cannot be undone (the page disables 移除 for a ladder strategy, and so does this command).
 */
function restoreOf(input, e, row) {
    const agreement = { product: input.product, id: input.strategyId };
    const notes = [];
    if (e.cur.type === TYPE.ladder) {
        return { agreement: null, notes: ['an add to a ladder strategy cannot be undone, by the page or by this tool: the page disables 移除 for a ladder strategy and this command refuses removals there — closing or deleting the strategy ("promotion-strategy-close / -delete --designated") is the only way back'] };
    }
    if (e.adds.length > 0) agreement.remove = e.adds.map((a) => a.uid);
    if (e.dels.length > 0) {
        agreement.add = e.dels.map((d) => d.uid);
        const apps = new Set(e.dels.map((d) => d.appId));
        if (apps.size === 1 && [...apps][0] === APP_ID.douyin) agreement.platform = 'douyin';
        else if (apps.size === 1 && [...apps][0] === APP_ID.xigua) agreement.platform = 'xigua';
        else notes.push('the removed creators are of more than one platform (or one this tool does not name): add them back in one run per platform');
        notes.push('a removal is scheduled for 00:00: the creator stays listed until then; the page\'s code shows no way to take back a submitted removal (its 取消移除 undoes only a removal of the same session) and this tool does not add a creator whose removal is scheduled — it can be added again once it has left the list');
    }
    if (e.valuesChanged) {
        if (e.cur.type === TYPE.fixed) agreement.to = e.cur.ratio;
        else if (e.cur.type === TYPE.double) agreement.to = `${e.cur.ratio}/${e.cur.second}`;
    }
    // the list goes back where the strategy was a double and the run changed it or dropped it (a double -> fixed edit); a fixed strategy has none to bring back, and restoring to fixed sends [] by itself
    if (e.cur.type === TYPE.double && (e.adChanged || e.adDropped !== null)) {
        if (e.cur.ad !== null && e.cur.ad.length > 0) agreement.adRequirement = e.cur.ad;
        else notes.push('the previous 投放内容要求 was none, which --ad-requirement cannot say: clear it in the page');
    }
    if (e.endChanged && row.endTime !== null) agreement.end = row.endTime === LONG_TERM ? 'long' : row.endTime;
    if (e.adds.length > 0) notes.push('an added creator that was moved in from another strategy (add_time of the next midnight) cannot be removed before it takes effect');
    return { agreement, notes };
}

export async function run(opts, ctx) {
    const clock = () => (typeof ctx.now === 'function' ? ctx.now : Date.now)();
    const input = editInput(opts, clock());
    checkOut(opts);
    const t = await makeWriteTransport(SITE, opts, ctx); // the page transport: a write never obeys DY_TRANSPORT and --transport http is refused here
    try {
        identityAdvice(opts, ctx, t);
        const nav = navigationOf(await readJson(t, SITE, buildRequest({ site: SITE, path: NAVIGATION_PATH }), { what: '推广管理 店铺开关' }), '推广管理 店铺开关');
        const limit = nav.strategySingleEditLimit > 0 ? nav.strategySingleEditLimit : DEFAULT_UID_LIMIT;
        const first = await readStrategy(t, input);
        const editable = first.row !== null && first.row.kind === KIND.DESIGNATED;
        const pdAnswer = editable ? await readPromotionData(t, [input.product]) : null;
        const pd = pdAnswer === null ? null : pdAnswer.byProduct.get(input.product);
        const limits = editable && input.commission !== null ? await readCosLimits(t, [input.product]) : null;
        const rule = lowCosRule(nav.lowCosConfig.status, pd === undefined || pd === null ? [] : [pd.lowCosLimit]);
        const shared = { input, nav, pd, limit, limits, rule };
        let e = first.row === null ? null : evaluateEdit({ ...shared, row: first.row, kols: first.kols, check: null, nowMs: clock() });
        let check = null;
        let checkSkipped = 'no creator is to be added';
        if (e !== null && input.add.length > 0) {
            if (e.blocked.length > 0 || e.noChange) checkSkipped = 'the run is refused before the creators are checked';
            else {
                // a preview of a write that sends a POST says so: the page sends this one before anything is committed, and its code shows it only reads
                ctx.note?.(`note: the creators' check (POST /pc/api/strategy/check/user, the page's 开始识别, now with the strategy) is being sent for ${input.add.length} creator(s); the page sends it before anything is committed and its code shows it only reads, but its answer has never been seen, so whether it has a side effect is not known`);
                check = await readCheckUser(t, { appId: input.appId, uids: input.add, productIds: [input.product], strategyId: input.strategyId });
                checkSkipped = null;
                e = evaluateEdit({ ...shared, row: first.row, kols: first.kols, check, nowMs: clock() });
            }
        }
        // the read just before the send: what the read-back compares with, and what a strategy that moved is caught by
        let fresh = null;
        const plan = first.row === null
            ? { id: input.strategyId, current: null, desired: null, located: false, previewDetail: first.why }
            : {
                id: input.strategyId, current: stateText(first.row, first.kols), desired: e.desired, noChange: e.noChange, blocked: e.blocked, previewDetail: e.previewDetail,
                watched: { strategyId: first.row.strategyId, kind: first.row.kind, status: first.row.status },
            };
        let observedAfter = null;
        const waited = [];
        const requestOf = () => designatedEditRequest({
            strategyId: input.strategyId, type: e.final.type, ratio: e.final.ratio, second: e.final.second, bar: e.final.bar, ad: e.final.ad, endTime: e.end === null ? undefined : e.end.text, adds: e.adds, dels: e.dels,
        });
        const run1 = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'strategy_id', endpointName: 'strategy/edit', attempts: () => writeAttempts(t), platformIdOf: (id) => id, maxTargets: 1, restorable: false,
            readValue: (o) => o.text, watchFields: ['strategyId', 'kind'], expectFields: ['status'],
            describeRequest: () => { const r = requestOf(); return { method: r.method, path: new URL(r.url).pathname, body: JSON.parse(r.body) }; },
            preSendCheck: async () => {
                const again = await readStrategy(t, input);
                const refuse = (words) => ({ perTarget: new Map([[input.strategyId, words]]) });
                if (again.row === null) return refuse(`the strategy could not be re-read just before the write (${again.why}); nothing was sent`);
                fresh = { row: again.row, kols: again.kols };
                const e2 = evaluateEdit({ ...shared, row: again.row, kols: again.kols, check, nowMs: clock() });
                if (e2.blocked.length > 0) return refuse(`just before the write the target is no longer offered this action: ${e2.blocked.join('; ')}; nothing was sent`);
                const now = stateText(again.row, again.kols);
                if (now !== String(plan.current)) return refuse(`the target moved between the first read and the write (was ${String(plan.current)}, now ${now}); nothing was sent`);
                return null;
            },
            send: () => sendWrite(t, SITE, requestOf()),
            parse: (data, o) => parseAnswer('strategy_edit', data, { ...o, idKind: 'strategy_id' }),
            verify: async () => {
                const before = fresh ?? { row: first.row, kols: first.kols };
                let after = await readAfter(t, input);
                let seen = judgeEdit({ e, input, after, before });
                // a read that does not show everything asked yet — it reads as before the write, nothing contradicts it, everything could be compared — is read again after a pause (the lists lag, each at its own pace),
                // a few times: reads only, the write was sent once and is never sent again
                for (const wait of LIST_WAITS_MS) {
                    if (!seen.lagging) break;
                    waited.push(wait);
                    await (ctx.sleep ?? sleep)(wait);
                    after = await readAfter(t, input);
                    seen = judgeEdit({ e, input, after, before });
                }
                observedAfter = { seen, after, reads: waited.length + 1 };
                return new Map([[input.strategyId, { ...(after.row === null ? {} : { strategyId: after.row.strategyId, kind: after.row.kind, status: after.row.status }), ...seen }]]);
            },
        });
        const restore = e !== null && e.blocked.length === 0 && !e.noChange ? restoreOf(input, e, first.row) : null;
        return finishWrite({
            site: SITE, command: 'promotion-strategy-edit-designated', execute: opts.execute, run: run1, ctx,
            extra: {
                evidence: 'grade B: the request is what the edit page\'s own code builds; no answer of getPromotionData, allKolCosLimit (with a product id), check/user (with a strategy id), the strategy drawer\'s list or getStrategyKolList has ever been captured for an edit, and this command has never been run against the platform',
                product: input.product,
                strategyId: input.strategyId,
                lookup: { via: 'GET /pc/api/strategy/getStrategyList (product_id), GET /pc/api/strategy/getStrategyKolList', drawerRows: first.list.rows.length, drawerComplete: first.list.complete, found: first.row !== null, ...(first.why === null ? {} : { note: first.why }) },
                navigation: { isMultiLevel: nav.isMultiLevel, isAdDoubleCos: nav.isAdDoubleCos, strategySingleEditLimit: limit },
                ...(first.row === null ? {} : {
                    strategy: {
                        kind: first.row.kind, status: first.row.status, source: first.row.source, offers: first.row.offered, grey: first.row.grey,
                        commission: { type: first.row.cosRatioType === null ? null : TYPE_NAME[first.row.cosRatioType] ?? first.row.cosRatioType, ratio: first.row.cosRatio, second: first.row.ladderCosRatio, bar: first.row.ladderBar },
                        adRequirement: first.row.adRequirement, end: first.row.endTime, pending: first.row.pendingCos === null && first.row.pendingCosAd === null ? null : { pendingCos: first.row.pendingCos, pendingCosAd: first.row.pendingCosAd },
                    },
                }),
                creators: {
                    platform: input.platform, appId: input.appId, listed: first.kols === null ? null : first.kols.creators.length, listedComplete: first.kols === null ? null : first.kols.complete,
                    added: e === null ? [] : e.adds.map((a) => a.uid), removed: e === null ? [] : e.dels.map((d) => d.uid), staying: e === null ? null : e.remaining,
                    check: check === null ? { askedFor: [], skipped: checkSkipped } : { askedFor: [input.product], verdicts: check.verdicts.map((v) => ({ uid: v.uid, addable: v.addable, reminder: v.reminder, reason: v.reason, errors: v.errors })) },
                },
                ...(e === null || e.final === null ? {} : {
                    change: {
                        commission: e.valuesChanged ? { from: { type: TYPE_NAME[e.cur.type], ratio: e.cur.ratio, second: e.cur.second }, to: { type: TYPE_NAME[e.final.type], ratio: e.final.ratio, second: e.final.second } } : 'as it is',
                        ...(e.final.type === TYPE.double ? { adRequirement: e.adChanged ? { from: e.cur.ad, to: e.final.ad } : 'as it is' } : {}),
                        ...(e.adDropped !== null ? { adRequirement: { from: e.adDropped, to: [], dropped: 'a fixed commission carries no 投放内容要求: the double\'s list is dropped (the restoreAgreement brings it back)' } } : {}),
                        ...(e.cur.type === TYPE.ladder && e.adds.length > 0 ? { reversible: false, irreversible: 'an add to a ladder strategy cannot be undone, by the page or by this tool (closing or deleting the strategy is the only way back)' } : {}),
                        end: e.end === null ? 'as it is' : e.endChanged ? { from: first.row.endTime, to: e.end.text, longTerm: e.end.long } : 'as it is',
                    },
                }),
                lowCommission: { status: rule.status, floor: rule.floor, rule: rule.mode === 'refuse' ? 'effect period: a changed value below the floor is refused' : rule.mode === 'warn' ? 'warning period: a value below the floor is only warned about' : 'not in a low-commission period: no floor' },
                ...(observedAfter === null ? {} : {
                    readBack: { reads: observedAfter.reads, waitedMs: waited, ...(observedAfter.seen.creators ? { creators: observedAfter.seen.creators } : {}), scheduled: observedAfter.seen.scheduled === true },
                }),
                ...(restore === null ? {} : { ...(restore.agreement === null ? {} : { restoreAgreement: restore.agreement }), ...(restore.notes.length > 0 ? { restoreNotes: restore.notes } : {}) }),
                undoHint: (restore !== null && restore.agreement === null
                    ? 'no restoreAgreement is offered for this run (see restoreNotes: an add to a ladder strategy cannot be undone by the page or by this tool; closing or deleting the strategy is the only way back); '
                    : 'the result\'s restoreAgreement undoes the creator changes (added and removed swapped) and the commission and end where they were changed: "buyin promotion-strategy-edit-designated --agreement <file> --execute"; ')
                    + 'a removal scheduled for 00:00 may not be undoable the same way; "buyin promotion-strategy-state --product <product id>" lists the strategies',
                effectNote: 'editing a designated strategy reaches the creators it names: a removed creator stops selling at this commission (the page: 移除后，达人无法继续享受该佣金率), an added creator is tagged by the check\'s 策略变更提醒 when it is moved out of another strategy; whether the creators are told is not known',
            },
        });
    } finally {
        t.close();
    }
}

// Shared pieces of `buyin peer-favorites` (read) and `buyin peer-favorite-set` (WRITE): the 同行参考 page's second tab, 我的收藏 — the peer shops the shop has bookmarked
// (收藏) — and the page's 收藏店铺 / 取消收藏 button (function BY-08). This file is a helper module, not a command: it has no `run` and is registered nowhere. Nothing here
// sends anything by itself; the commands do, through the transport they are given.
//
// EVIDENCE GRADE B (the page's OWN front-end code, read offline in the local bundle store on 2026-10-08): the 我的收藏 tab was never opened while a capture ran and the
// button was never clicked — no request of this family has been captured, and no answer of it seen. Its sibling, the 同行店铺 tab (`buyin peer-shops`), was captured
// (2026-09-28, one page, grade A), and the page reads both tabs' answers with the SAME function and draws them with the same shop card: so the rows of 我的收藏 are read
// here with peer-shops.mjs's own checks and projection (its captured shape), which for this tab is grade B. Every CITE line is a slice of the bundle store (file,
// offset within 400 characters, at most 300 characters).
//
// ---- THE LIST (GET /square_pc_api/peer/shopCollectList) ----
// The square client's ShopCollectList writes the params as the query (key=value in the object's order, undefined left out); ShopCollect POSTs a JSON body:
// CITE configs_api_6955da4a9a.js @560578 ShopCollect(e,t){let r=`${this.uriPrefix}/square_pc_api/peer/shopCollect`;return(0,i.Ro)(r,{method:"POST",headers:o.A,body:e},t)}ShopCollectList(e,t){let r=(0,o.Xl)(e),a=`${this.uriPrefix}/square_pc_api/peer/shopCollectList${r}`;return(0,i.Ro)(a,{method:o.UD,headers:o.A},t)}ShopPeerList(e,t){let r=(
// The page asks the tab with the same params as the peer list — its defaults { page_no 1, page_size 20, query "", log_id "", main_cate "", first_cate "", sort_field
// sale_settle, sort_type 1 } — and reads the answer with the function the peer list uses (data.shop_list, total_count, has_more; the answer's top-level log_id kept):
// CITE 9090_7af89f0585.js @54873 j={page_no:1,page_size:20,query:"",log_id:"",main_cate:"",first_cate:"",sort_field:"sale_settle",sort_type:1},p={page_no:1,page_size:20,sec_shop_id:"",sec_author_id:"",scene:0,day:30,product_id:"",vid
// CITE 8815_7901963931.js @5832 J=(0,u.Z)(e=>{g.square_api_serviceClient.ShopCollectList(e).then(e=>{O(e)}).catch(()=>{k(!1),K(!1)})}),X=(0,u.Z)(e=>{var{params:t={},active:n="",clearRes:s=!0,c
// CITE 8815_7901963931.js @5005 O=(0,u.Z)(e=>{var{log_id:t="",data:i={}}=e||{},{shop_list:a=[],total_count:s=0,has_more:r}=i,o=L?n:[];!z.current&&(z.current=t),K(r),A([...o,...a]),D(s),k(!1),R(!1)}),M=(0,u.Z)(e=>{D(0),k(e),R(!e)}),q=(e,n)=>{var{shop_id:i}=t;return{page_name:"\u540C\u884C\u5408\u4F5C\u53C2\u8003",tab_name:(0,p.j0)(
// CITE 8815_7901963931.js @5935 X=(0,u.Z)(e=>{var{params:t={},active:n="",clearRes:s=!0,clearReq:r=!1}=e,l=n||N,c=(0,a._)((0,i._)({},b,t),{log_id:null==z?void 0:z.current});switch(s?(z.current="",M(s)):(k(s),R(!s)),r&&(c=(0,i._)({},o.uS,t)),C(c),Number(l)){case o.AO.peerShop:Y(c);break;case o.AO.myCollection:J(c)}}),H=(0,u.Z)(()=>
// The first page goes out with the defaults (log_id ""); the infinite scroll asks the next page_no with the stored params and log_id = the page's stored log_id, which
// is the answers' TOP-LEVEL log_id (not data.log_id), stored once — the first answer's, or the first non-empty one after it (!z.current&&(z.current=t), above):
// CITE 9090_7af89f0585.js @59166 eA=(0,A.Z)(()=>{!R&&(et.current=et.current+1,eI({page_no:et.current},!1))}),eN=(0,A.Z)((e,i)=>{et.current=1,eI({day:e,page_no:1}),V(e,null==i?void 0:i.label)}),
// The category: when the tab opens, the page asks commonMainCate with scene Collect 1 (MainCateScene Peer 0 / Collect 1) and, when the answer names the shop's own
// category (shop_cate[0]), lists that category; otherwise every category (main_cate ""). The tab has no search box and no sub-category:
// CITE 8815_7901963931.js @6221 H=(0,u.Z)(()=>{g.square_api_serviceClient.GetShopProfileConfig().then(e=>{var t,n=(null==e?void 0:null===(t=e.data)||void 0===t?void 0:t.auth_switch)===r.Switch.Open;j(n),E(!1),n&&V({scene:Number(N)===o.AO.peerShop?c.MainCateScene.Peer:c.MainCateScene.Collect},N)}).catch(()=>{E(!1)})}),$=(0,u.Z)(e=>
// CITE smallShop_14614dd942.js @3646604 let o={Asc:0,Desc:1},a={Peer:0,Collect:1,Author:2,Product:3}},190372:function(t,
// CITE 9090_7af89f0585.js @57481 o&&o[0]){var{label:a="",id:g}=o[0],c=[{selected_label:a,selected_value:g,selector_title:"",selected_key:"indus_cate",selector_type:11}];q(c),ee({indus_cate:[g]}),J({label:a,query:""}),i&&eI({main_cate:g,first_cate:""},!0,!0)}else q([]),ee({}),i&&eI({},!0,!0);eM([{title:B||"\u4E3B\u8425\u7C7B\u76EE",
// (The page shows both tabs only while the 同行参考 switch of its profile config is open; opening it — SetShopProfileConfig — is not covered.)
//
// ---- THE BUTTON (POST /square_pc_api/peer/shopCollect) ----
// The list (module 660721 of the 9090 script) draws every row with the shop card — module 584016 of the same script — and hands it the row as data, the row's
// index as idx and the handler below as shopCollect:
// CITE 9090_7af89f0585.js @56012 660721:function(e,i,M){"use strict";var n=M("477644"),o=M("772322"),t=M("620140"),r=M("218571"),a=M("910055"),g=M("745583"),c=M("568961"),I=M("269555"),l=M("508797"),u=M("166261"),s=M("140143"),A=M("7924"),N=M("405646"),d=M("584016"),D=M("47145"),z=M("471100"),j=M("110448"),p=M("722169");M("211491")
// CITE 9090_7af89f0585.js @61537 children:m.map((e,i)=>(0,o.jsx)(d.Z,{userInfo:h,data:e,idx:i,join:E,hoverNum:Q,avatarStyle:P,selecterTitle:B,keywordBlock:O(e),shopCollect:eu,getRelated:_,handleCkContact:function(e){var i=arguments.length>1&&void 0!==arguments[1]?arguments[1]:0;eh&&eh(e,i),F(e)},handleShowShop:eT},"".concat(i,"-").
// The card takes the row's collect_status and sec_shop_id, labels its button 已收藏 when collect_status is set and 收藏店铺 when it is not, and on a click calls
// the handler with (collect_status, idx, sec_shop_id):
// CITE 9090_7af89f0585.js @49670 584016:function(e,i,M){"use strict";M.d(i,{Z:function(){return u}});
// CITE 9090_7af89f0585.js @49868 u=e=>{var{data:i,keywordBlock:M=[],shopCollect:u,handleCkContact:s,getRelated:A,idx:N=0,join:d,hoverNum:D,avatarStyle:z,handleShowShop:j,selecterTitle:p}=e,{collect_status:y,sec_shop_id:x}=i
// CITE 9090_7af89f0585.js @51990 onClick:e=>{e.stopPropagation(),u(y,N,x)},children:(0,n.jsx)("span",{className:"shop-card-collect_text_collect",children:y?"\u5DF2\u6536\u85CF":"\u6536\u85CF\u5E97\u94FA"
// The handler first hands the page's click report (handleShopBtnClick: the tab page's shopBtnClick tracking call) the name of the click — 收藏店铺 when that
// collect_status is Cancel 0, else 取消收藏 — and sends { action, sec_shop_id } with action Add 1 when collect_status is Cancel 0 and Cancel 0 otherwise; when the
// answer's data.has_limit is set the page says the favourites are full (at most 1000) and changes nothing, else it writes the action it sent into collect_status
// of row idx. So collect_status 1 means "in 我的收藏" and 0 "not":
// CITE 9090_7af89f0585.js @56710 getDarenCardLogParams:X,setShopIndusCate:J,handleShopBtnClick:H}=e
// CITE 8815_7901963931.js @5360 F=(0,u.Z)(e=>{var t=q(e);_.kg.shopPageView(t)}),Q=(0,u.Z)((e,t)=>{var n=q(e,t);_.kg.shopBtnClick(n)})
// CITE 8815_7901963931.js @7492 join:o.N1,total:L,showFirstCate:G,log_id:z,listData:n,userInfo:t,hasMore:I,indusCate:B,loading:Z,activeTab:N,listLoading:T,showSearch:G,setListData:A,getDataList:X,setShopIndusCate:W,defaultType:o.bD.Sales,avatarStyle:{width:"48px",height:"48px",borderRadius:"8px"},handleShopBtnClick:Q
// CITE 9090_7af89f0585.js @57928 eu=(0,A.Z)((e,i,n)=>{var o=e===c.Action.Cancel?c.Action.Add:c.Action.Cancel,t=e===c.Action.Cancel?"\u6536\u85CF\u5E97\u94FA":"\u53D6\u6D88\u6536\u85CF";H&&H(M,t),j.square_api_serviceClient.ShopCollect({action:o,sec_shop_id:n}).then(e=>{var M;if(null==e?void 0:null===(M=e.data)||void 0===M?void 0:M.h
// CITE 9090_7af89f0585.js @58090 j.square_api_serviceClient.ShopCollect({action:o,sec_shop_id:n}).then(e=>{var M;if(null==e?void 0:null===(M=e.data)||void 0===M?void 0:M.has_limit)I.ZP.info({title:"\u6536\u85CF\u6570\u91CF\u5DF2\u8FBE\u4E0A\u9650",content:"\u5F53\u524D\u6536\u85CF\u6570\u91CF\u5DF2\u8FBE\u5230\u4E0A\u96501000\u4E2A
// CITE 9090_7af89f0585.js @58698 n[i].collect_status=o,b(n)}})}),es=(0,A.Z)(function(e){var i=arguments.length>1&&void 0!==arguments[1]?arguments[1]:"",M
// CITE smallShop_14614dd942.js @3647617 let o={Cancel:0,Add:1}},194103:function(t,n,r){"use strict";r.r(n),r.d(n,{Relate
//
// THE SHOP'S KEY: a shop is named by its sec_shop_id, an opaque token (peer rows carry shop_id 0). Whether the platform gives the same shop the same token in every answer
// has NOT been established (the creators' uid of the ranking answers changes from answer to answer; sec_shop_id was never compared between two answers). The write is
// built so that this cannot turn into a false success — see peer-favorite-set.mjs.

import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { LIST_OUTPUT } from '../../list-output.mjs';
import { readHasMorePages } from './authors-common.mjs';
import { peerPage, shopCategory } from './peer-shops.mjs';

export const SITE = SITES.buyin;
export const LIST_PATH = '/square_pc_api/peer/shopCollectList';
export const COLLECT_PATH = '/square_pc_api/peer/shopCollect';
export const CATE_PATH = '/square_pc_api/peer/commonMainCate';
/** MainCateScene Collect: the category lookup of the 我的收藏 tab. */
export const COLLECT_SCENE = '1';
/** The page's page size. */
export const PAGE_SIZE = 20;
/** The page's limit of favourites (its message: 当前收藏数量已达到上限1000个). */
export const FAVORITES_LIMIT = 1000;
/** The button's action (the page's Action enum). */
export const ACTION = Object.freeze({ cancel: 0, add: 1 });
/** collect_status of a row (the action the page writes into it after a success). */
export const COLLECT_STATUS = Object.freeze({ 0: 'not-favorited', 1: 'favorited' });

/** A row's key for duplicates and the repeat guard: the shop's name and counts (the token is not usable: see the header), as peer-shops does. */
export const favoriteKey = (r) => [r.name, r.author_num, r.promotion_num].join('|');

/** The query of one list request, in the page's key order. */
export function listQuery({ page, pageSize = PAGE_SIZE, logId = '', mainCate = '' }) {
    return {
        page_no: String(page), page_size: String(pageSize), query: '', log_id: logId, main_cate: mainCate, first_cate: '', sort_field: 'sale_settle', sort_type: '1',
    };
}

/** One answer of the list: peer-shops.mjs's checks (data.shop_list rows with a sec_shop_id text, has_more true / false, total_count a count) and the top-level log_id. */
export function favoritesPage(json, what) {
    const page = peerPage(json, what);
    return { ...page, logId: typeof json?.log_id === 'string' ? json.log_id : '' };
}

/** The 我的收藏 category lookup (scene Collect): the shop's own category id, or null when the answer names none. */
export async function collectCategory(t, what = '我的收藏类目') {
    const request = buildRequest({ site: SITE, path: CATE_PATH, query: { scene: COLLECT_SCENE } });
    return shopCategory(await readJson(t, SITE, request, { what }), what);
}

/**
 * Read 我的收藏 page after page (readHasMorePages: until has_more false, at most `maxPages`), the first page with log_id "" and the later ones with the stored log_id,
 * as the page's scroll does: the first non-empty top-level log_id of this read's answers (the first answer's, when it has one). Returns readHasMorePages' result
 * with the raw rows (`project` null) or projected rows.
 */
export async function readFavorites(t, { mainCate = '', pageSize = PAGE_SIZE, maxPages, limit = null, project = null, what = '我的收藏', [LIST_OUTPUT]: output = null }) {
    let storedLogId = ''; // the page's z.current: empty until an answer carries a log_id, then kept
    return readHasMorePages({
        name: `百应${what}`, pageSize, limit, maxPages, firstPage: 1, [LIST_OUTPUT]: output,
        readPage: async (page, size) => {
            const label = `${what} page ${page}`;
            const request = buildRequest({ site: SITE, path: LIST_PATH, query: listQuery({ page, pageSize: size, logId: page === 1 ? '' : storedLogId, mainCate }) });
            const answer = favoritesPage(await readJson(t, SITE, request, { what: label }), label);
            if (storedLogId === '') storedLogId = answer.logId;
            return answer;
        },
        rowKey: favoriteKey,
        project,
    });
}

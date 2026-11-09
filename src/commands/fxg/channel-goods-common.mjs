// A helper of the 抖店 渠道品 (channel goods) commands (channel-goods-list, -create, -bind, -status, -delete), not a command: no options / help / run, so it is never registered.
// MODULE-MAP: 商品管理 › 批量新建渠道品 → 新建渠道品 (the drawer: 1 选择商品, 2 设置专属商品信息, 3 绑定达人, 4 新建成功，发送链接给达人) → /ffa/g/channel-goods-create → 渠道商品管理.
//
// EVIDENCE GRADE B. Every request, body and answer shape below is read from the front-end code of the goods app (ffa-goods), the way the repository's other goods writes are: nothing of it
// was captured on the wire, and nothing was ever sent to the platform. (Two reads of the goods list page are in an earlier capture: GET /product/tproduct/isInAllowlist and GET
// /product/tproduct/list; docs/captures/fxg-2026-09-28.md.) The scripts are in the local store `~/Desktop/douyin-engineering-evidence/bundles-2026-10-20-channel-goods/…/ffa-goods/static/js/`
// (new) and `~/Desktop/douyin-engineering-evidence/bundles/fxg/…/ffa-goods/static/js/` (older); every `// CITE` line is `<script file name: it is in that js/ directory or its async/ one> @<raw character offset> <the code, verbatim>`
// (test/fxg-channel-goods-cites.test.mjs checks each against the scripts when they are on the machine). CJK text in the scripts is stored as \uXXXX escapes, so the excerpts are ASCII.
//
// THE FLOW (the page's, request by request):
//   1  the drawer lists on-sale products (GET /product/tproduct/list with the drawer's own filter) and lets one be picked only when its row has an operation `sale_channel` that is not disabled:
// CITE 95547.926058d9.js @6085 formatRequest:function(e){return(0,i._)((0,r._)({},e),{is_online:1,draft_status:0,business_type:4,status:0,check_status:3,not_for_sale_search_type:1})},columns:R,pageSize:10,pagination:{showSizeChange
// CITE 95547.926058d9.js @1872 S=function(e){var t,n=e.checked,r=e.hasReachedMaxLimit,i=e.operations,o=e.scene,c=i.find(function(e){return"sale_channel"===e.key}),a=(null==c?void 0:c.status)==="disable",d=a?null==c?void 0:c.reason:"",s=null==c||null==(t=c.hover)?void 0:t.content;if("button"===o)if(!c)return{isShow:!1};else if(a)return{isShow:!0,disabled:!0,tips:d};else return{isShow:!0,disabled:!1,tips:s};return c?a?{isShow:!0,disabled:!0,tips:d}:r&&!n?{isShow:!0,disabled:!0,tips:"\u5DF2\u8FBE\u6570\u91CF\u4E0A\u9650\uFF0C\u6700\u591A\u53EF\u900
// CITE 95547.926058d9.js @5361 {label:"\u5546\u54C1\u4FE1\u606F",field:"id_name_code",type:g.e.INPUT,span:2,componentProps:{allowClear:!0,placeholder:"\u8BF7\u8F93\u5165\u5546\u54C1\u540D\u79
//   2  the page opens /ffa/g/channel-goods-create?main_product_id=<id>&from_page=goods_list_create_channel (from_page is the drawer's prop):
// CITE 95547.926058d9.js @1599 k=function(e){var t=e.product_id,n=e.from_page,r=e.open_from,i=(0,m.iT)(),o=i.from_page,c=i.open_from,a=n||o,d=r||c,s="/ffa/g/channel-goods-create?main_product_id=".concat(t).concat(a?"&from_page=".concat(a):"").concat(d?"&open_from=".concat(d):"");(0,p.Ay)(s,{blank:!0})},S=function(e){var t,n=e.checked,r=e.hasReachedMaxLimit,i=e.operations,o=e.scene,c=i.fin
// CITE goods-list-middle-bar.46b6623a.js @61720 from_page:"goods_list_create_channel"})]})},to=function(){var e=(0,o._)((0,g.useState)(!1),2),t=e[0],n=e[1],i=(0,o._)((0
//   2a the shop's feature flags (the page reads them once per page load; the 78 names are the array of the main script) — enable_sale_channel_shop gates the whole 渠道品 area:
// CITE 50815.64301eb7.js @6631 L=function(){var t=(0,d.Ay)("/product/tproduct/isInAllowlist",{list_name:b.yS.join(",")},void 0,{onError:function(t,r,n){(0,f.Q)("\u767D\u540D\u5355\u83B7\u53D6\u5931\u8D25")(t)},dedupingInterval:6e4},{useLocalCache:!0}).data;return(0,c.useMemo)(function(){var
// CITE main.72e835e5.js @159840 A=["gray_by_shop_conflict_appeal","enable_area_stock","enable_code_shop","enable_aftersale_strategy","enable_package","is_bic_shop","can_add_prize","enable_stock_v2","show_kol_exclusive_price","price_
//   2b GET /product/tproduct/get_channel_config?main_product_id=<id> — everything the form needs; the loader turns the answer into the form's initial values (sku_channel gets the main SKU's code; the
//      preselection is every SKU whose `status` is falsy; the title is name_subject || name; the prefix is platform_prefix when that is text):
// CITE 38492.e3b4103c.js @2429 c=function(n,e){var t=e.withPrefetch,i=e.retryTimes,o=function(){return(t?_.QX:r.Jt)("/product/tproduct/get_channel_config",n,void 0,{notDelete:!0})};return i?(0,a.Ap)(o,i):o()},u=function(n,e){var t=e.withPrefetch,i=e.retryTimes,o=function(){return(t?_.QX:r.J
// CITE 38492.e3b4103c.js @12979 N=z.then(function(n){F=n.data;var t=n.data||{},o=t.main_product_info,a=t.can_create_kol_channel,l=t.title_rule,_=t.cannot_kol_reason,c=t.redirect,u=t.orient_page,s=void 0===u?"":u,d=t.freight_template,f=void 0===d?[]:d,p=t.show_freight_template,h=t.spec_img_not_follow_main,g=void 0!==h&&h,y=t.force_open_brief_follow_main,x=void 0===y||y,k=t.force_open_brief_follow_main_reason,b=void 0===k?"\u656C\u8BF7\u671F\u5F85":k,j=t.platform_chan_prod_limit,M=t.category_max_buy_num,I=t.is_cross_boarder,N=t.platform_prefix,D=nu
// CITE 38492.e3b4103c.js @13813 J=null==A?void 0:A.map(function(n){return(0,r._)((0,i._)({},n),{sku_channel:(0,r._)((0,i._)({},n.sku_channel),{code:n.code})})});return e.setValue(function(n){var e;return(0,r._)((0,i._)({},n),{redirect:c,can_create_kol_
// CITE 38492.e3b4103c.js @14350 sku_options:(0,m.lf)(J),select_sku_list:(0,m.lf)(J.filter(function(n){return!n.status})),batch_checked_sku_list:(null==(e=J.filter(function(n){return!n.status}))?void 0:e.map(function(n){return n.sku_id}))||[],name:P||L||"",platform_prefix:C,orient_page:s,frei
// CITE 38492.e3b4103c.js @14560 name:P||L||"",platform_prefix:C,orient_page:s,freight_template:f,show_freight_template:p,force_open_brief_follow_main:x,
// CITE 38492.e3b4103c.js @14076 support_spec_img:R,spec_img_follow_main:!g,main_product_info:{product_id:S,name:L,name_subject:P,img:O,category_id:V,product_type:G,img_url_list:Z,detail_brief_img_list:Q,freight_id:Y,sale_property_info:B,spec_detail:v(W),is_multi_time_stock:H},sku_channel_spe
//   2c the required rules the config switches on: the create page always shows the custom title prefix input, and title_rule.name_prefix_required makes it required; the freight template is a required
//      field whenever show_freight_template is true (「与主品一致」 copies the main product's freight_id into it, so a main product without one cannot be saved). The create sets the custom title prefix
//      only when it is given one (--title-prefix, 2026-11-09) and no freight template of its own: where the page would refuse an empty one, it is a blocker here:
// CITE channel-goods-create.e9f65490.js @11058 channelGoodsNamePrefixInputProps:{inputStyle:{width:160}},showNamePrefix:!0,canUseMainTitle:!0}),(0,o.jsx)(et.
// CITE 92020.51ccd339.js @95110 p=null==_?void 0:_.name_prefix_required;return(0,i.jsx)(c.A,{form:l,validateTrigger:["onBlur"],rules:(0,g._)(p?[(0,x.z)("\u6807\u9898\u524D\u7F00")]:[]).concat([{validator:function(e,n,t){if(n&&(0,h.U0)("".concat(n))>f)return void t("\u524D\u7F00\u4E0D\u80FD\u8D85\u8FC7".concat(f,"\u4E2A\u5B57\u7B26"));t()}}]),childrenForPreview
// CITE 92020.51ccd339.js @120248 eh=function(e){var n=e.formCore,t=(0,m.Fl)(n.n("show_freight_template")),r=(0,m.Fl)(n.na("freight_template")),l=(0,m.Fl)(n.n("freight").n("freight_follow_main")),o=(0,_.jF)();return t?(0,i.jsx)(f.A,{label:"\u8FD0\u8D39\u6A21\u7248",required:!0,colon:!1,previewChildren:!0,children:(0,i.jsxs)(eu.A,(0,es._)((0,ec._)({},1===o?{size:
// CITE 92020.51ccd339.js @122000 rules:[(0,h.o5)("\u8FD0\u8D39\u6A21\u677F",!0)],childrenForPreview:function(e){var n,t;return(0,i.jsx)(i.Fragment,{children:null!=(t=null==(n=r.find(function(n){return n.value===e.value}))?void 0:n.label)?t:"-"})},children:(0,i.jsx)(ed.Ay,{style:{wid
//   3  下一步: the page's pre-save checks run in parallel — the price check is POST /product/tproduct/verify_channel_sku_price (a read-like POST, made on EVERY save); a `block` verdict stops the page and a
//      `warn` one asks, and an error answer fails the whole save; 「渠道品库存为0」 is a soft warning; the sales-channel / follow-main switches have no check of their own:
// CITE 6774.44e31115.js @8428 G=function(n){var e=n.data,i=n.disableVerifyConfig;return(0,l._)(function(){var n;return(0,c._)(this,function(t){return n=[{verify:function(){return E({data:e,disableVerifyConfig:i})},disable:(null==i?void 0:i.price)&&(null==i?void 0:i.priceLowerThanMain)},{disable:null==i?void 0:i.expertChannelStock,verify:function(){return U({data:e})}},{disable:null==i?void 0:i.channelStockForZero,verify:function(){return Z({data:e})}},{disable:null==i?void 0:i.channelSameInformation,verify:function(){return L({data:e})}}],[2,ne
// CITE 6774.44e31115.js @5145 E=function(n){var e=n.data,i=n.disableVerifyConfig;return(0,s.nz)((0,N.tM)(e)).then(function(n){var t,o,l=[],c=n.data||{},a=c.verify_result,u=c.hit_price_verify_rule_items,s=c.exist_price_lower_than_main;"block"!==a&&"warn"!==a||(null==i?void 0:i.price)||l.push({icon:"warning",title:"\u8BF7\u786E\u8BA4\u4EF7\u683C",content:(0,r.jsx)("div",{children:(0,r.jsx)(_.N,{data:u,defaultImg:null==(o=e.main_img)||null==(t=o.img
// CITE 32430.b03788d1.js @1469 g=function(n){return(0,v.bE)("/product/tproduct/verify_channel_sku_price",n)},x=function(n,e){return new Promise(functio
// CITE 38492.e3b4103c.js @7094 c=function(n){var e=n.main_product_info,t=n.channel_type,i=n.channel_id,r=n.select_sku_list,o=n.price_follow_main;return{product_id:null==e?void 0:e.product_id,channel_type:t,channel_id:i,category_id:(null==e?void 0:e.category_id)||0,sku_channel_price_verify_items:r.map(function(n){var e,t;return{sku_id:n.sku_id,origin_price:(0,l.wg)(null==(e=n.origin_sku_channel)?void 0:e.price),target_price:(0,l.wg)(null==(t=n.sku_channel)?void 0:t.price),spec_value_names:n.name.split("/")}
// CITE 6774.44e31115.js @7858 Z=function(n){var e=n.data;return new Promise(function(n){var i=e.share_main_stock,t=e.select_sku_list,o=(null==t?void 0:t.reduce(function(n,e){var i,t;return n+((null==e||null==(i=e.sku_channel)?void 0:i.stock_num)||0)+((null==e||null==(t=e.sku_channel)?void 0:t.incremental_stock_num)||0)},0))===0;!i&&o?n({icon:"warning",title:"\u6E20\u9053\u54C1\u5E93\u5B58\u4E3A0",content:"\u5F53\u524D\u6E20\u9053\u54C1\u7684\u624
//   4  the body of POST /product/tproduct/add_channel_product is `{ ...KB({}), ..._B(form) }` — KB adds pass_through_extra (the page URL's query pairs, minus a skip list), _B is the form's body builder, whose key order
//      is the order of the code below (undefined values — channel_id, brief_uri, clone_channel_info — are not sent: JSON drops them):
// CITE 38492.e3b4103c.js @2790 s=function(n){var e=(0,l.KB)({});return(0,r.bE)("/product/tproduct/add_channel_product",(0,i._)({},e,n))},d=function(n){return(0,r.bE)("/product/tproduct/chan/batch_add",n)},f=function(n){return(0,r.bE)("/product/tproduc
// CITE 38492.e3b4103c.js @36073 u=function(n){var e=(0,a._S)(),t=e.recruit_follow_id,i=e.recruit_type,r=e.recruit_source,o={};return Object.keys(e).forEach(function(n){c.includes(n)||(o[n]=e[n])}),t&&i&&Object.assign(n,{recruit_info:{recruit_follow_id:t,recruit_type:i,recruit_source:r}}),Object.assign(n,{pass_through_extra:o}),n},s=function(n){var e,t,i={};try{i.category_id=null==n||null==(e=n.context)?void 0:e.category_id,i.context=Object.assign({
// CITE 38492.e3b4103c.js @35916 c=["copyid","category_leaf_id","product_id","diagnose","fast_publish","fast_publish_type","ss_id","cid","biz","entrance","btm_ppre","btm_pre","btm_show_id"],u=f
// CITE 38492.e3b4103c.js @20765 A=function(n){var e=n.channelGoodFormData,t=n.giftActivityData,o=n.channel_id_from_url,a=n.copy_channel_id_from_url,l=n.copy_channel_type_from_url,c=e.main_product_info,u=e.channel_type,d=e.name,f=e.name_prefix,m=e.platform_prefix,p=e.main_img,v=e.detail_brief,g=e.limit_time,y=e.price_follow_main,x=e.share_main_stock,k=e.is_kol_exclusive,b=e.sku_code_follow_main,w=e.channel_buy_limit,j=e.select_sku_list,M=e.freight,I
// CITE 38492.e3b4103c.js @21501 main_product_id:c.product_id,channel_id:o?Number(o):void 0,channel_type:u,name:d,name_prefix:f,platform_prefix:m,price_follow_main:y,share_main_stock:x,is_kol_exclusive:k,sku_code_follow_main:b,channel_buy_limit:w,sku_channel:j.map(function(n){var e;return{sku_id:n.sku_id,price:(0,_.wg)(n.sku_channel.price),stock_num:n.sku_channel.stock_num||0,code:(null==(e=n.sku_channel)?void 0:e.code)||"",incremental_stock_num:n.sku_channel.incremental_stock_num?Number(1===n.sku_channel.operate_type?n.sku_channel.incremental_sto
// CITE 38492.e3b4103c.js @22084 start_time:(null==g?void 0:g.length)?s()(g[0]).format("YYYY-MM-DD HH:mm:ss"):"",end_time:(null==g?void 0:g.length)?s()(g[1]).format("YYYY-MM-DD HH:mm:ss"):"",main_img:p.img_list,detail_brief_img:v.detail_img_list.filter(function(n){return 2!==n.detail_type}).map(function(n){return n.url}),brief_uri:v.brief_uri,incremental_stock_mode:!0,img_follow_main:I,spec_img_not_follow_main:!N,spec_remark_not_follow_main:!z,spec_seq_not_follow_main:!D,spec_detail:h(A),detail_brief_follow_main:C},M),{clone_channel_info:E,gift_ac
// CITE 38492.e3b4103c.js @22396 incremental_stock_mode:!0,img_follow_main:I,spec_img_not_follow_main:!N,spec_remark_not_follow_main:!z,spec_seq_not_follow_main:!D,spec_detail:h(A),detail_brief_follow_main:C},M),{clone_channel_info:E,gift_activity:{activity_config_content:JSON.stringify(t)},sell_num_comment_not_follow_main:T,schedule_return_stock:S})}},73193:function(n,e,t){t.d(e,{A:function(){return d}});var i=t(69044),r=t(60825),o=t(86259),a=t(25352);t(48535);var l=t
//   the form values the body is made of: prices go through EQ (÷100) when loaded and wg (×100) when saved, both with exact decimal arithmetic and both "no value" for 0 / absent; the spec detail's image
//   urls go from text to a one-element list on load and back to the first element (or null) on save:
// CITE 38492.e3b4103c.js @1587 _=function(n,e){try{if(e)return 0===n?0:n?Number(r().div(n,100)):void 0;return n?Number(r().div(n,100)):void 0}catch(n){throw Error("decimal.js error. [DecimalError] Invalid argument")}},c=function(n,e){try{if(e)return 0===n?0:n?Number(r().mul(n,100)):void 0;return n?Number(r().mul(n,100)):void 0}catch(n){throw Error("decimal.js error. [D
// CITE 38492.e3b4103c.js @6571 _=function(n){return(n||[]).map(function(n){var e,t,o,a,_;return(0,r._)((0,i._)({},n),{sku_channel:(0,r._)((0,i._)({},n.sku_channel),{price:(0,l.EQ)(null==(e=n.sku_channel)?void 0:e.price),operate_type:1,incremental_stock_num:null!=(_=null==(t=n.sku_channel)?void 0:t.incremental_stock_num)?_:0}),origin_sku_channel:(0,r._)((0,i._)({},n.sku_channel),{price:(0,l.EQ)(null==(o=n.sku_channel)?void 0:o.price),operate_type:1}),sku_main:(0,r._)((0,i._)({},n.sku_main),{price:(0,l.EQ)(null==(a=n.sku_main)?void 0:a.price)})})}
// CITE 38492.e3b4103c.js @11056 v=function(n){var e;return null!=(e=null==n?void 0:n.map(function(n){var e,t;return(0,r._)((0,i._)({},n),{spec_values:null!=(t=null==(e=n.spec_values)?void 0:e.map(function(n){return(0,r._)((0,i._)({},n),{img_url:n.img_url?[n.img_url]:[]})}))?t:[]})}))?e:[]},g=function(n){var e,t,i,r,o,a,l,_;return{has_create_gift_activity:null!=(e=null==n?void 0:n.has_creat
// CITE 38492.e3b4103c.js @10747 h=function(n){var e;return null!=(e=null==n?void 0:n.map(function(n){var e,t;return(0,r._)((0,i._)({},n),{spec_values:null!=(t=null==(e=n.spec_values)?void 0:e.map(function(n){var e;return(0,r._)((0,i._)({},n),{img_url:n.img_url&&(null==(e=n.img_url)?void 0:e.length)>0?n.img_url[0]:null})}))?t:[]})}))?e:[]},v=function(n){var e;return null!=(e=null==n?void 0:n.map(function(n){var e,t;return(0,r._)((0,i._)({},n),{spec_
//   the answer: the page reads data.channel.{channelId, channelType}, data.product_id, data.is_kol_exclusive, data.product_url, data.product_url_for_copy, then goes to the binding step with
//   { productId, channelId: String(channelId), channelType, isDarenExclusive }:
// CITE channel-goods-create.e9f65490.js @20220 return p={submitStatus:"initial",msg:"",channel_id:O,channel_type:M},Z.validateValue().then(function(e){if(!(null==e||null==(i=e.select_sku_list)?void 0:i.length))return p.submitStatus="validateFail",p.msg="\u8BF7\u6DFB\u52A0\u5546\u54C1SKU",_.Ay.error("\u8BF7\u6DFB\u52A0\u5546\u54C1SKU");var i,l=(0,J.M)({data:e}),r=O?B.Vz:B.Q8;return Z.n("loading").setValue(function(){return!0},"\u4FDD\u5B58\u6E20\u9053\u5546\u54C1"),l.then(function(){return r((0,H._B)({channelGoodFormData:e,giftActivityData:n,channel_id_from_url:O,copy_channel_id_from_url:W,copy_channel_type_from_url:U})).then(function(e){var n=e.data,i=n.channel,l=n.product_id,r=
// CITE channel-goods-create.e9f65490.js @20801 then(function(e){var n=e.data,i=n.channel,l=n.product_id,r=n.is_kol_exclusive,c=n.gift_activity,d=n.product_url,h=n.product_url_for_copy;Z.setValue(function(e){return(0,s._)((0,a._)({},e),{product_url:d,product_url_for_copy:h})},"\u5199\u5165\u590D\u5236\u94FE\u63A5");var f=i.channelId,x=i.channelType;window.history.replaceState({},"","".concat(window.location.pathname,"?main_product_id=").concat(l,"&channel_id=").concat(i.channelId,"&channel_type=").concat(x)),D({productId:l,channelId:"".concat(f),channelType:x,is
// CITE channel-goods-create.e9f65490.js @21267 D({productId:l,channelId:"".concat(f),channelType:x,isDarenExclusive:r}),p.submitStatus="success",p.msg="",p.channel_id=f,p.channel_type=x,!
//   5  the links: the copy modal offers product_url_for_copy || product_url, and the 主品链接 is the same URL without the channel_id and channel_type query parameters:
// CITE channel-goods-create.e9f65490.js @26950 s=function(e,n){var t=new URL(e),i=new URLSearchParams(t.search);return n.forEach(function(e){return i.delete(e)}),t.search=i.toString(),t.toString()},r=t(37267),c=function(e,n){var t=n||e;return{title:"\u590D\u5236\u94F
// CITE channel-goods-create.e9f65490.js @28074 children:"\u6E20\u9053\u54C1\u94FE\u63A5\uFF08\u76F4\u63A5\u6253\u5F00\u94FE\u63A5\u65E0\u8FBE\u4EBA\u4FE1\u606F\uFF0C\u4EC5\u652F\u6301\u9884\u89C8\u67E5\u770B
// CITE channel-goods-create.e9f65490.js @17450 \u6E20\u9053\u54C1\u5DF2\u65B0\u5EFA\u6210\u529F\uFF0C\u5BA1\u6838\u901A\u8FC7\u540E\u751F\u6548\uFF0C\u8BF7\u5C06\u94FE\u63A5\u53D1\u9001\u
// CITE channel-goods-create.e9f65490.js @24304 \u6CE8\u610F\uFF1A\u521B\u5EFA\u6E20\u9053\u5546\u54C1\u540E\uFF0C\u4E3B\u5546\u54C1\u4ECD\u6709\u53EF\u80FD\u5728\u5546\u57CE\u90E8\u5206\u4F4D\u7F6E\u5C55\u793A\u5E76\u552E\u5356\uFF0C\u8BF7\u53CA\u65F6\u4FEE\u6539\u4E3B\u5546\u54C1\u76F8\u5173\u4F18\u60E0\u
//   6  the read-back: the 渠道商品管理 list (GET /product/tproduct/list_channel_product, pages counted from startPage 1, the page's three extra keys) and the detail page's GET
//      /product/tproduct/preview_channel_product, whose answer the edit loader reads (sku_channel rows with their channel price and stock, the follow / share flags, the times):
// CITE channel-goods-manage-list.e802c3f2.js @84658 startPage:1,rowClassName:"row-vertical-top",rowKey:"channel_id",fields:(0,ns.ti)(),showingFieldLineCountWhenFolded:2,formatRequest:function(e){e.start_time&&(e.
// CITE channel-goods-manage-list.e802c3f2.js @85098 var n=(0,s._)((0,c._)({},e),{adapter_status:!0,need_query_gift_activity:!0,needMainProductStockDetail:!0});return H.current=n,n},middlebarStyle:{marginTop:24,ma
//      the search form's 渠道品状态 starts on 全部 (-1), so every list request of the page carries status=-1 unless the operator picks one (an absent status is a request the page does not make by default):
// CITE 62118.5b221b8d.js @6391 M={type:s.e.SELECT,label:"\u6E20\u9053\u54C1\u72B6\u6001",initialValue:-1,field:"status",options:[{label:"\u5168\u90E8",value:-1},{label:"\u552E\u5356\u4E2D",value:2},{label:"\u5BA1\u6838\u4E2D",value:4},{label:"\u5BA1\u6838\u4E0D\u901A\u8FC7",value:5},{label:"\u5DF2\u4E0B\u67B6",value:0},{label:"\u5DF2\u5C01\u7981",value:3}],componentProps:{allowClear:!0,placeholder:"\u8BF7\u9009\u62E9\u5546\u54C1\u72B6\u6001"}},O={
// CITE 38492.e3b4103c.js @2607 u=function(n,e){var t=e.withPrefetch,i=e.retryTimes,o=function(){return(t?_.QX:r.Jt)("/product/tproduct/preview_channel_product",n,void 0,{notDelete:!0})};return i?(0,a.Ap)(o,i):o()},s=function(n){var e=(0,l.KB)({});return(0,r.bE)("/product/tproduct/add_channe
// CITE channel-goods-manage-info.1a48c68a.js @13459 (0,m.ry)({main_product_id:n,channel_id:t,channel_type:Number(o),preview_online:!0,copy_op:!1,need_operation:!0,need_audit_info:!0,query_kol:!0},{withPrefetch:!0}).then(function(e){x(e.data)}).catch(fu
// CITE 38492.e3b4103c.js @15227 c=n.data||{},u=c.channel_buy_limit,d=c.spec_detail,h=c.channel_id,y=c.channel_type,x=c.channel_config,k=c.price_follow_main,b=c.share_main_stock,w=c.sku_code_follow_main,M=c.spec_img_not_follow_main,I=c.spec_seq_not_follow_main,N=c.spec_remark_not_follow_main,D=c.sku_channel,z=c.locks,A=c.start_time,C=c.end_time,S=c.is
//      the SKUs the saved channel product holds are the detail rows whose status is falsy (select_sku_list); every row is also kept as an option (sku_options):
// CITE 38492.e3b4103c.js @16777 select_sku_list:(0,m.lf)(null==D?void 0:D.filter(function(n){return!n.status})),sku_options:(0,m.lf)(D),batch_checked_sku_list:(null==D||null==(e=D.fi
// CITE 38492.e3b4103c.js @34964 (l={},(0,_._)(l,0,"\u5DF2\u4E0B\u67B6"),(0,_._)(l,2,"\u552E\u5356\u4E2D"),(0,_._)(l,3,"\u5DF2\u5C01\u7981"),(0,_._)(l,4,"\u5BA1\u6838\u4E2D"),(0,_._)(l,5,"\u5BA1\u6838\u4E0D\u901A\u8FC7"),l),s=((i={}).img_follow_main="img_follow_main",i.det
// CITE 38492.e3b4103c.js @34711 o={},(0,_._)(o,2,"\u65B0\u7248\u672C\u5BA1\u6838\u4E2D"),(0,_._)(o,4,"\u65B0\u7248\u672C\u5BA1\u6838\u4E0D\u901A\u8FC7");var c=(a={},(0,_._)(a,0,"#d0d8e3"),(0,_
//   Nothing in these places says what the platform's ANSWERS look like beyond the fields the page reads: every reader below checks the fields it needs and refuses (SCHEMA_MISMATCH) an answer where one is
//   missing or has another type; a part the page itself guards against being absent (an empty period, no authors, no `operations`) is read the way the page reads it and is `null` in a projection.
//
// WHAT THIS TOOL DOES NOT SEND (the page's own request has them): __token and _lid (query and body), the four X-TT-From-* headers (see product-shelf-common.mjs PAGE_ONLY_PARTS), and the signature the page SDK adds
// (the page transport adds that). Whether the platform refuses a write without them is not known.
//
// WHAT IS NOT BUILT: the batch page (POST chan/batch_add, chan/batch_bind_kols), 商家自卖 (sales-channel card 1, which binds shop accounts), editing a channel product (update_channel_product), batch copy,
// the batch status / delete twins, the gift activity, a custom title / main image / detail / freight / purchase limit / spec images / remarks / order. Those all follow the main product here.
// The custom title prefix is set only when the create is given one (--title-prefix, 2026-11-09); without one it is sent empty, and where the config makes it required the create is blocked.

import fs from 'node:fs';
import { usageError } from '../../errors.mjs';
import {
    objectField, readJson, rowsField, schemaMismatch, totalField,
} from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { sleep } from '../../cdp.mjs';
import { GOODS_COMMON, GOODS_QUERY } from './product-shelf-common.mjs';

// -------------------------------------------------------------------------------------------------------------------------
// What the page's own code fixes

export const PATH = Object.freeze({
    allowlist: '/product/tproduct/isInAllowlist',
    mainList: '/product/tproduct/list',
    config: '/product/tproduct/get_channel_config',
    verifyPrice: '/product/tproduct/verify_channel_sku_price',
    add: '/product/tproduct/add_channel_product',
    channelList: '/product/tproduct/list_channel_product',
    preview: '/product/tproduct/preview_channel_product',
    authorsDetail: '/product/tproduct/authors/detail',
    authorsBound: '/product/tproduct/authors/bind',
    authorsByIds: '/product/tproduct/authors/byIds',
    authorsSpecial: '/product/tproduct/authors/special',
    bind: '/product/tproduct/authors/bind',
    status: '/product/tproduct/update_channel_product_status',
    remove: '/product/tproduct/remove_channel_product',
    partialUpdate: '/product/tproduct/partial_update_channel_product',
});

/** The shop feature flags the goods pages ask for, in the page's order (the array of the main script; 78 names, `show_soldout_tab` twice). */
export const ALLOWLIST_NAMES = Object.freeze([
    'gray_by_shop_conflict_appeal', 'enable_area_stock', 'enable_code_shop', 'enable_aftersale_strategy', 'enable_package', 'is_bic_shop', 'can_add_prize', 'enable_stock_v2', 'show_kol_exclusive_price',
    'price_autofill', 'enable_charity', 'offline_pack_product', 'enable_jump_modify_stock', 'supermarket_sync_product_shop', 'instant_retail_shop', 'enable_cb_separate', 'is_search_strategy_2_c',
    'enable_artnumber_query', 'inc_update_stock', 'ref_price_can_equal', 'enable_package_modify_sku', 'allow_excel_batch_edit', 'upc_code_publish_shop', 'export_sub_products', 'hidden_batch_operate_button',
    'enable_sale_channel_shop', 'is_price_power_shop', 'list_default_all', 'instant_retail_batch_export', 'enable_instant_retail_batch_export', 'instant_retail_batch_lanuch_offline',
    'enable_instant_retail_batch_lanuch_offline', 'instant_retail_batch_delete', 'enable_instant_retail_batch_delete', 'ai_props_correction', 'retail_cross_virtual_shop', 'allow_batch_upc_create',
    'pre_create_sub_product_gray', 'show_soldout_tab', 'enable_open_auto_prop_optimize', 'open_auto_prop_optimize', 'enable_property_fast_edit', 'voucher_pick_up', 'show_soldout_tab',
    'kol_activity_migrate', 'chan_prod_sell_num_sort', 'enable_spring_ship_activity', 'is_show_trade_limit_column', 'support_follow_search', 'chan_prod_sell_num', 'is_new_soldout_mng_switch',
    'support_list_product_100_size', 'enable_channel_product_sync', 'pc_show_recommend_title', 'batch_update_stock_and_price', 'batch_chan_prod_desc', 'chan_prod_spec_remark', 'hit_size_opt_free_charged',
    'enable_close_detail_QA_function', 'enable_product_close_detail_QA_function', 'close_detail_QA_function', 'channel_product_search_optimize', 'enable_cp_name_prefix', 'enable_limit_rule',
    'chan_prod_return_stock', 'enable_open_auto_size_template_optimize', 'open_auto_size_template_optimize', 'can_batch_create_cp', 'type_match_flag_filter', 'mismatch_kol_channel_type_migrate',
    'mismatch_kol_channel_type_migrate_button', 'is_auction_type_shop', 'is_property_auction_shop', 'is_shop_in_export_gray', 'use_stock_edit_drawer', 'gray_by_shop_cp_batch_sku_code',
    'enable_goods_traction_v2', 'enable_traction_v2_conflict_appeal',
]);
export const SALE_CHANNEL_FLAG = 'enable_sale_channel_shop';

/** The two sales-channel cards this tool offers (card 1, 商家自卖, binds shop accounts and is not offered): the real fields are channel_type and is_kol_exclusive; the card number is never sent. */
export const SALE_CHANNELS = Object.freeze({
    kol: Object.freeze({ card: 2, channelType: 4, exclusive: false, label: '达人带货' }),
    'kol-exclusive': Object.freeze({ card: 3, channelType: 4, exclusive: true, label: '专属达人带货' }),
});
export const KOL_CHANNEL_TYPE = 4;
/** The drawer's own value for `from_page` (it opens the create page with it) — the page's URL query becomes pass_through_extra. */
export const FROM_PAGE = 'goods_list_create_channel';

/** The page's own texts, repeated in the result: the create page's banner and the copy modal's two notes. */
export const PAGE_WARNINGS = Object.freeze([
    '创建渠道商品后，主商品仍有可能在商城部分位置展示并售卖，请及时修改主商品相关优惠避免破价造成资损。',
    '渠道品链接（直接打开链接无达人信息，仅支持预览查看，下单可能被拦截，请到达人橱窗或直播间下单验证）',
    '注意：此链接不可作为千川投放链接使用，千川投放请到【营销中心-千川推广】页面查找链接',
]);
export const ZERO_STOCK_WARNING = '渠道品库存为0：当前渠道品的所有SKU的库存均为0，请您再次确认';
export const REVIEW_NOTE = '渠道品已新建成功，审核通过后生效，请将链接发送给达人（审核状态以渠道商品管理页为准）';

/** The page's labels of a channel product's `status` and `check_status`. A number the page has no label for has none here either. */
export const STATUS_NAMES = Object.freeze({ 0: '已下架', 2: '售卖中', 3: '已封禁', 4: '审核中', 5: '审核不通过' });
export const CHECK_STATUS_NAMES = Object.freeze({ 2: '新版本审核中', 4: '新版本审核不通过' });
const nameIn = (table, n) => (Object.hasOwn(table, String(n)) ? table[String(n)] : null);
export const statusName = (n) => nameIn(STATUS_NAMES, n);
export const checkStatusName = (n) => nameIn(CHECK_STATUS_NAMES, n);

/** What a channel product's state reads as in plans and read-backs: the page's own two shelf states, or a parenthesised note (never a value to write back). */
export const ON_SALE = 'on-sale';
export const OFFLINE = 'offline';
export function shelfText(status) {
    if (status === 2) return ON_SALE;
    if (status === 0) return OFFLINE;
    return `(status ${status}${statusName(status) === null ? '' : ` ${statusName(status)}`})`;
}

/** The status filter of the list: the platform's numbers (the page's search form) or a word for each. */
export const STATUS_FILTERS = Object.freeze({
    all: -1, offline: 0, 'on-sale': 2, banned: 3, 'in-review': 4, rejected: 5,
});

// -------------------------------------------------------------------------------------------------------------------------
// Values: ids, money, time

const kind = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isWhole = (v) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const DIGITS = /^[1-9]\d{0,31}$/;

/** An id of the platform's as the digit text it is: a digit string, or a safe positive integer (a number above 2^53 has been rounded by JSON, so it names nothing); null otherwise. */
export function idText(v) {
    if (typeof v === 'string' && DIGITS.test(v)) return v;
    if (typeof v === 'number' && Number.isSafeInteger(v) && v > 0) return String(v);
    return null;
}
/** `idText` or SCHEMA_MISMATCH naming the part. */
function requireId(v, what, part) {
    const id = idText(v);
    if (id === null) throw schemaMismatch(what, `${part} is ${kind(v)}${typeof v === 'number' || typeof v === 'string' ? ` (${JSON.stringify(v).slice(0, 40)})` : ''}, not an id (digits; a number above 2^53 is not exact)`);
    return id;
}

/** The most the page's number input takes (precision 2): 0.01 to 9999999.99 yuan. */
const PRICE_TEXT = /^(0|[1-9]\d{0,6})(?:\.(\d{1,2}))?$/;
export const MIN_FEN = 1;
export const MAX_FEN = 999999999;

/**
 * A price typed in yuan as the whole number of fen it is, by exact decimal arithmetic on the text (never a float): 0.01 to 9999999.99, at most two decimals, no sign, exponent, space or leading
 * zero (the page's input: `Q8({min:.01,max:9999999.99,precision:2})`). A JSON number from an agreement is taken through its own shortest text (12.34 is "12.34"; 1e21 is refused).
 */
export function yuanToFen(value, label = 'the price') {
    const text = typeof value === 'number' ? (Number.isFinite(value) ? String(value) : '') : typeof value === 'string' ? value : '';
    const m = PRICE_TEXT.exec(text);
    if (m === null) throw usageError(`${label} must be an amount in yuan from 0.01 to 9999999.99 with at most two decimals (got ${JSON.stringify(String(value)).slice(0, 44)})`);
    const fen = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
    if (fen < MIN_FEN || fen > MAX_FEN) throw usageError(`${label} must be an amount in yuan from 0.01 to 9999999.99 with at most two decimals (got ${JSON.stringify(String(value)).slice(0, 44)})`);
    return fen;
}
/** fen as the yuan text with two decimals ("1999" → "19.99"). */
export const fenText = (fen) => `${Math.floor(fen / 100)}.${String(fen % 100).padStart(2, '0')}`;

const STOCK_TEXT = /^(0|[1-9]\d{0,9})$/;
/** A whole number of items (0 and up) from an option or an agreement (text or number); a usage error otherwise. */
export function stockNumber(value, label = 'the stock') {
    let n = Number.NaN;
    if (typeof value === 'number') n = Number.isSafeInteger(value) ? value : Number.NaN;
    else if (typeof value === 'string' && STOCK_TEXT.test(value)) n = Number(value);
    if (!Number.isSafeInteger(n) || n < 0 || n > 9_999_999_999) throw usageError(`${label} must be a whole number of items, 0 or more (got ${JSON.stringify(String(value)).slice(0, 44)})`);
    return n;
}

const TIME = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;
/** "YYYY-MM-DD HH:mm:ss" read as Beijing time (UTC+8): { text, sec } (unix seconds); a usage error for another shape or a date or time that does not exist. */
export function parseBeijingTime(value, label) {
    const m = typeof value === 'string' ? TIME.exec(value) : null;
    if (m === null) throw usageError(`${label} must look like "2026-11-01 10:00:00" (Beijing time, got ${JSON.stringify(String(value)).slice(0, 44)})`);
    const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
    const ms = Date.UTC(y, mo - 1, d, h - 8, mi, s);
    const back = new Date(ms + 8 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
    if (back !== value) throw usageError(`${label} is not a real date and time (${JSON.stringify(value)})`);
    return { text: value, sec: ms / 1000 };
}
/** The page's rules for a fixed period (the 生效时间 component): the start is not before now (its picker disables earlier dates, and on today earlier times) and is before the end. */
export function checkPeriod(start, end, nowSec) {
    if (start.sec < nowSec) throw usageError(`--start ${start.text} is before now: the page's picker offers neither an earlier day nor, on today, an earlier time`);
    if (end.sec <= start.sec) throw usageError(`--end ${end.text} is not after --start ${start.text} (the page: 「开始时间不能大于等于结束时间」)`);
}

// -------------------------------------------------------------------------------------------------------------------------
// The requests

const q = (query) => ({ ...query, ...GOODS_QUERY });
const get = (site, path, query) => buildRequest({ site, path, query: q(query) });
/** A JSON POST: the body is exactly the one a body builder made (each ends with the common fields appid and _bid, as the page's request class puts them), the query is the common one. */
const post = (site, path, body) => buildRequest({ site, path, method: 'POST', query: GOODS_QUERY, body });

/** GET the shop's feature flags with the page's own list_name (all 78 names). */
export const allowlistRequest = (site) => get(site, PATH.allowlist, { list_name: ALLOWLIST_NAMES.join(',') });

/** The drawer's own list request for ONE product: its search box (id_name_code), page 0, the page size 10 and the fixed filter of its formatRequest. */
export const mainRowRequest = (site, productId) => get(site, PATH.mainList, {
    id_name_code: productId, page: '0', pageSize: '10', is_online: '1', draft_status: '0', business_type: '4', status: '0', check_status: '3', not_for_sale_search_type: '1',
});

export const configRequest = (site, productId) => get(site, PATH.config, { main_product_id: productId });

/**
 * The 渠道商品管理 list: the filters that were given, the page and its size (pages count from 1), and the three keys the page adds. The status is always sent: the page's search form starts on 全部 (-1) and
 * 0 is itself a status (已下架), so a request without one is not a request the page makes and what the platform then answers is not known.
 */
export function channelListRequest(site, filters, page, pageSize) {
    const query = {};
    if (filters.mainProductId !== undefined) query.main_product_id = filters.mainProductId;
    if (filters.channelId !== undefined) query.channel_id = filters.channelId;
    query.status = String(filters.status ?? STATUS_FILTERS.all);
    if (filters.kolId !== undefined) query.kol_id = filters.kolId;
    return get(site, PATH.channelList, { ...query, page: String(page), pageSize: String(pageSize), adapter_status: 'true', need_query_gift_activity: 'true', needMainProductStockDetail: 'true' });
}

/** The detail page's own read of one channel product (what the edit loader reads the saved form from). */
export const previewRequest = (site, { productId, channelId, channelType }) => get(site, PATH.preview, {
    main_product_id: productId, channel_id: channelId, channel_type: String(channelType), preview_online: 'true', copy_op: 'false', need_operation: 'true', need_audit_info: 'true', query_kol: 'true',
});

/** The same detail as the list's quick-edit modals load it (编辑库存 / 编辑价格 / 编辑标题): the latest version, not the one on sale — no preview_online, no operation or audit parts. */
export const editDetailRequest = (site, { productId, channelId, channelType }) => get(site, PATH.preview, {
    main_product_id: productId, channel_id: channelId, channel_type: String(channelType), copy_op: 'false',
});

const authorsKey = ({ channelId, productId, channelType }) => ({ channelID: channelId, productID: productId, channelType: String(channelType) });
export const authorsDetailRequest = (site, ids) => get(site, PATH.authorsDetail, authorsKey(ids));
/** The bound talents: page 1, page size -1 (all), as the binding step asks. */
export const authorsBoundRequest = (site, ids) => get(site, PATH.authorsBound, { page: '1', pageSize: '-1', ...authorsKey(ids) });
export const authorsByIdsRequest = (site, ids, uids) => get(site, PATH.authorsByIds, { ...authorsKey(ids), IDs: uids.join(',') });
/** The 专属达人 dropdown's search: page 1, 20 a page, the UID as the keyword. */
export const authorsSpecialRequest = (site, ids, keyword) => get(site, PATH.authorsSpecial, { page: '1', pageSize: '20', keyword, ...authorsKey(ids) });

export const verifyPriceRequest = (site, body) => post(site, PATH.verifyPrice, body);
export const createRequest = (site, body) => post(site, PATH.add, body);
export const bindRequest = (site, body) => post(site, PATH.bind, body);
export const statusRequest = (site, body) => post(site, PATH.status, body);
export const removeRequest = (site, body) => post(site, PATH.remove, body);
export const partialUpdateRequest = (site, body) => post(site, PATH.partialUpdate, body);

// -------------------------------------------------------------------------------------------------------------------------
// The bodies

/** The page's spec_detail on its way out: each value's image goes from the loaded one-element list back to its first element, or null (a text stays a text; nothing is invented). */
export function collapseSpecDetail(specDetail) {
    return (specDetail ?? []).map((item) => ({
        ...item,
        spec_values: (item.spec_values ?? []).map((value) => ({ ...value, img_url: value.img_url ? value.img_url : null })),
    }));
}

/**
 * The body of POST add_channel_product for this case, built the way `_B` builds it (the key order of the code above; `appid` / `_bid` are the request class's common fields). `config` is
 * parseConfig's result; `entries` are the chosen SKUs in the config's order: { sku, priceFen (null: follows the main product), increment (0 when stock is shared) }. `namePrefix` is the custom title prefix ("" when none was given, as the page sends an empty input).
 */
export function createBody({ config, sale, entries, priceFollowMain, shareMainStock, period, namePrefix = '' }) {
    const { exclusive, channelType } = SALE_CHANNELS[sale];
    return {
        pass_through_extra: { main_product_id: config.productIdText, from_page: FROM_PAGE },
        main_product_id: config.productId,
        channel_type: channelType,
        name: config.name,
        name_prefix: namePrefix,
        platform_prefix: config.platformPrefix,
        price_follow_main: priceFollowMain,
        share_main_stock: shareMainStock,
        is_kol_exclusive: exclusive,
        sku_code_follow_main: true,
        channel_buy_limit: {},
        sku_channel: entries.map(({ sku, priceFen, increment }) => {
            // the page: price = wg(price) — "no value" for 0 or absent, which JSON leaves out; following the main product keeps the loaded channel price (÷100 on load and ×100 on save are exact)
            const price = priceFollowMain ? sku.channelPriceFen : priceFen;
            return {
                sku_id: sku.skuId,
                ...(price ? { price } : {}),
                stock_num: sku.channelStockNum || 0,
                code: sku.code || '',
                incremental_stock_num: increment ? Number(increment) : 0,
            };
        }),
        start_time: period === null ? '' : period.start,
        end_time: period === null ? '' : period.end,
        main_img: config.imgUrlList,
        detail_brief_img: config.detailBriefImgList,
        incremental_stock_mode: true,
        img_follow_main: true,
        spec_img_not_follow_main: config.specImgNotFollowMain,
        spec_remark_not_follow_main: false,
        spec_seq_not_follow_main: false,
        spec_detail: collapseSpecDetail(config.specDetail),
        detail_brief_follow_main: true,
        freight_follow_main: true,
        ...(config.freightId === undefined ? {} : { freight_id: config.freightId }),
        gift_activity: {},
        sell_num_comment_not_follow_main: false,
        schedule_return_stock: false,
        ...GOODS_COMMON,
    };
}

/** The body of POST verify_channel_sku_price (`tM`): the SKUs that are chosen, each with the loaded and the target channel price in fen (a key is left out for 0 or absent). */
export function verifyBody({ config, sale, entries, priceFollowMain }) {
    return {
        product_id: config.productId,
        channel_type: SALE_CHANNELS[sale].channelType,
        channel_id: 0,
        category_id: config.categoryId || 0,
        sku_channel_price_verify_items: entries.map(({ sku, priceFen }) => {
            const target = priceFollowMain ? sku.channelPriceFen : priceFen;
            return {
                sku_id: sku.skuId,
                ...(sku.channelPriceFen ? { origin_price: sku.channelPriceFen } : {}),
                ...(target ? { target_price: target } : {}),
                spec_value_names: sku.name.split('/'),
            };
        }),
        price_follow_main: priceFollowMain,
        ...GOODS_COMMON,
    };
}

/**
 * The body of POST authors/bind for a channel of type 4 (the page's block `T`: custom talents or 全部达人): authorIDs is every talent bound AFTER the change, the two lists are what changed
 * (empty under isSelfAll), is_new is true for a channel that is not 专属. `exclusive` is the channel's own is_kol_exclusive.
 */
export function bindBody({ productId, channelId, authorIds, exclusive, isSelfAll, added, removed }) {
    return {
        productID: productId,
        channelID: String(channelId),
        channelType: KOL_CHANNEL_TYPE,
        authorIDs: authorIds,
        isSpecial: !!exclusive,
        isSelfAll,
        addAuthorIDs: isSelfAll ? [] : added,
        delAuthorIDs: isSelfAll ? [] : removed,
        is_new: !exclusive,
        ...GOODS_COMMON,
    };
}
/** The page's block `w` (the product has an exclusive plan in 联盟, so talents are chosen from the 专属达人 list): the whole selection, no add / del lists, is_new false. */
export function bindBodySpecial({ productId, channelId, authorIds, exclusive }) {
    return { productID: productId, channelID: String(channelId), channelType: KOL_CHANNEL_TYPE, authorIDs: authorIds, isSpecial: exclusive, isSelfAll: false, is_new: false, ...GOODS_COMMON };
}

/** The page sends `Number(channel_id)` in the status and delete bodies: only an id a number carries exactly can be sent. */
export function channelIdNumber(channelId) {
    const n = Number(channelId);
    return Number.isSafeInteger(n) && n > 0 && String(n) === channelId ? n : null;
}
export const statusBody = ({ productId, channelNumber, channelType, to }) => ({
    main_product_id: productId, channel_id: channelNumber, channel_type: channelType, status: to === 'offline' ? 0 : 2, ...GOODS_COMMON,
});
export const removeBody = ({ productId, channelNumber, channelType }) => ({ main_product_id: productId, channel_id: channelNumber, channel_type: channelType, ...GOODS_COMMON });

// -------------------------------------------------------------------------------------------------------------------------
// The answers

const listOfObjects = (v, what, part) => {
    if (!Array.isArray(v)) throw schemaMismatch(what, `${part} is ${kind(v)}, not a list`);
    v.forEach((x, i) => { if (!isObject(x)) throw schemaMismatch(what, `${part}[${i}] is ${kind(x)}, not an object`); });
    return v;
};
const optionalText = (obj, field, what) => {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') throw schemaMismatch(what, `"${field}" is ${kind(v)}, not text`);
    return v;
};
const optionalWhole = (obj, field, what) => {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (!isWhole(v)) throw schemaMismatch(what, `"${field}" is ${kind(v)}${typeof v === 'number' ? ` (${v})` : ''}, not a whole number of 0 or more`);
    return v;
};
const optionalBool = (obj, field, what) => {
    const v = obj[field];
    if (v === undefined || v === null) return null;
    if (typeof v !== 'boolean') throw schemaMismatch(what, `"${field}" is ${kind(v)}, not true or false`);
    return v;
};

/** The shop's flags: Map(name → boolean). Every row is { list_name: text, is_allow: true / false (a 1 or a 0 is read the same: the page only asks whether it is true) }. */
export function parseAllowlist(json, what = '店铺功能白名单') {
    const rows = rowsField(json, 'data', what);
    const flags = new Map();
    rows.forEach((row, i) => {
        if (!isObject(row)) throw schemaMismatch(what, `row ${i} of "data" is ${kind(row)}, not an object`);
        if (typeof row.list_name !== 'string' || row.list_name === '') throw schemaMismatch(what, `row ${i} of "data" has no list_name text`);
        if (typeof row.is_allow !== 'boolean' && row.is_allow !== 0 && row.is_allow !== 1) throw schemaMismatch(what, `"${row.list_name}": is_allow is ${kind(row.is_allow)}${typeof row.is_allow === 'number' ? ` (${row.is_allow})` : ''}, not true or false`);
        flags.set(row.list_name, row.is_allow === true || row.is_allow === 1);
    });
    return flags;
}

/** What the platform says about one operation of a row: null when the row has none of that key. */
function operationAnswer(operations, key) {
    const op = operations.find((o) => o.key === key);
    if (op === undefined) return null;
    return { status: typeof op.status === 'string' ? op.status : null, reason: typeof op.reason === 'string' ? op.reason : '' };
}

/** `operations` of a row: a list of objects with a text key (each with a status and a reason as text when it has them). */
function parseOperations(row, what) {
    const ops = listOfObjects(row.operations, what, '"operations"');
    ops.forEach((o, i) => {
        if (typeof o.key !== 'string' || o.key === '') throw schemaMismatch(what, `operations[${i}] has no key text`);
        for (const f of ['status', 'reason', 'name']) if (o[f] !== undefined && o[f] !== null && typeof o[f] !== 'string') throw schemaMismatch(what, `operations[${i}].${f} is ${kind(o[f])}, not text`);
    });
    return ops;
}

/**
 * The row of ONE product in the drawer's list (null when the list is empty with total 0 — the product is not in the drawer's on-sale list). A row that is not the product's, a repeated one, a
 * total that disagrees with the rows, or a row without a list of operations is SCHEMA_MISMATCH: a filter that was not honoured must not read as "no such product".
 */
export function parseMainRow(json, productId, what = '商品列表') {
    const list = rowsField(json, 'data', what, { id: 'product_id' });
    const total = totalField(json, 'total', what);
    if (total < list.length) throw schemaMismatch(what, `the answer lists ${list.length} product(s) but reports a total of only ${total}`);
    if (list.length === 0) {
        if (total !== 0) throw schemaMismatch(what, `the list is empty but the answer reports a total of ${total}`);
        return null;
    }
    const mine = list.filter((row) => idText(row.product_id) === productId);
    if (mine.length === 0) throw schemaMismatch(what, `the answer lists ${list.length} product(s) (total ${total}) but not the one asked for; the id_name_code filter may not have been honoured`);
    if (mine.length > 1) throw schemaMismatch(what, 'the answer lists the product more than once');
    const row = mine[0];
    const operations = parseOperations(row, what);
    for (const f of ['status', 'check_status']) {
        if (row[f] !== undefined && row[f] !== null && !Number.isInteger(row[f])) throw schemaMismatch(what, `"${f}" is ${kind(row[f])}, not a whole number`);
    }
    const num = row.channel_product_num;
    if (num !== undefined && num !== null && !isWhole(num)) throw schemaMismatch(what, `"channel_product_num" is ${kind(num)}, not a whole number`);
    return {
        productId, status: row.status ?? null, checkStatus: row.check_status ?? null, channelProductNum: num ?? null,
        saleChannel: operationAnswer(operations, 'sale_channel'), operationKeys: operations.map((o) => o.key),
    };
}

/**
 * A part of a SKU as the number the page's conversion makes of it: a whole number, or a text of digits (the page divides whatever it is given with a decimal library, so "1999" is 1999); `signed`: a minus
 * sign is a value too (a remaining stock below 0). null: the part is not there; undefined: it is something else.
 */
function pageWhole(v, { signed = false } = {}) {
    if (v === undefined || v === null) return null;
    if (typeof v === 'number') return Number.isSafeInteger(v) && (signed || v >= 0) ? v : undefined;
    if (typeof v === 'string' && (signed ? /^-?\d{1,15}$/ : /^\d{1,15}$/).test(v)) return Number(v);
    return undefined;
}

/**
 * One SKU of the config's answer, as the body needs it. `strict` is true for a SKU the run chooses: a part of it that is not what the page reads is SCHEMA_MISMATCH. A SKU that is not chosen is read leniently
 * (the part reads as null / empty): its odd parts decide nothing. Its id and its status are strict for every SKU (the id names it, the status decides whether the page preselects it).
 */
function parseConfigSku(sku, i, what, strict = true) {
    const part = `main_product_info.sku[${i}]`;
    if (!isObject(sku)) throw schemaMismatch(what, `${part} is ${kind(sku)}, not an object`);
    const skuText = requireId(sku.sku_id, what, `${part}.sku_id`);
    const status = sku.status;
    if (status !== undefined && status !== null && typeof status !== 'number' && typeof status !== 'boolean') throw schemaMismatch(what, `${part}.status is ${kind(status)}, not a number or true / false`);
    if (strict && typeof sku.name !== 'string') throw schemaMismatch(what, `${part}.name is ${kind(sku.name)}, not text (the price check splits it into spec value names)`);
    if (strict && sku.code !== undefined && sku.code !== null && typeof sku.code !== 'string') throw schemaMismatch(what, `${part}.code is ${kind(sku.code)}, not text`);
    const object = (name) => {
        const v = sku[name];
        if (v === undefined || v === null) return null;
        if (isObject(v)) return v;
        if (strict) throw schemaMismatch(what, `${part}.${name} is ${kind(v)}, not an object`);
        return null;
    };
    const whole = (obj, name, label, opts) => {
        if (obj === null) return null;
        const n = pageWhole(obj[name], opts);
        if (n === undefined) {
            if (strict) throw schemaMismatch(what, `${part}.${label}.${name} is ${kind(obj[name])}${typeof obj[name] === 'number' || typeof obj[name] === 'string' ? ` (${JSON.stringify(obj[name]).slice(0, 40)})` : ''}, not ${opts?.signed ? 'a whole number' : 'a whole number of 0 or more'}`);
            return null;
        }
        return n;
    };
    const main = object('sku_main');
    const remain = whole(main, 'remain_assignable_stock', 'sku_main', { signed: true });
    const mainPrice = whole(main, 'price', 'sku_main');
    const channel = object('sku_channel');
    const channelPriceFen = whole(channel, 'price', 'sku_channel');
    const channelStockNum = whole(channel, 'stock_num', 'sku_channel');
    return {
        skuId: sku.sku_id, id: skuText, status: Boolean(status), name: typeof sku.name === 'string' ? sku.name : '', code: typeof sku.code === 'string' ? sku.code : '', mainPriceFen: mainPrice, remainAssignable: remain,
        channelPriceFen: channelPriceFen || null, channelStockNum: channelStockNum || null,
    };
}

/**
 * The config answer (`get_channel_config`) as the form's loader reads it. Parts the page requires — the product and its SKUs, the image lists, can_create_kol_channel — are checked and a missing
 * or retyped one is SCHEMA_MISMATCH; the parts the page itself guards (title_rule, platform_prefix, freight_id, spec_detail, the SKUs' sku_main / sku_channel) may be absent and are read the way the page reads them.
 * `chosen(rawSku)` says which SKUs the run chooses (default: all): those are read strictly, the other SKUs leniently (an odd part of a SKU that is not chosen decides nothing).
 */
export function parseConfig(json, productId, what = '渠道品配置', { chosen = () => true } = {}) {
    const data = objectField(json, 'data', what);
    const info = objectField(data, 'main_product_info', what);
    const product = objectField(info, 'product', `${what} main_product_info`);
    const productIdText = requireId(product.product_id, what, 'main_product_info.product.product_id');
    if (productIdText !== productId) throw schemaMismatch(what, `the config is for product ${productIdText}, not the one asked for`);
    for (const f of ['name', 'name_subject']) if (product[f] !== undefined && product[f] !== null && typeof product[f] !== 'string') throw schemaMismatch(what, `product.${f} is ${kind(product[f])}, not text`);
    const textList = (field) => {
        const v = product[field];
        if (!Array.isArray(v)) throw schemaMismatch(what, `product.${field} is ${kind(v)}, not a list`);
        v.forEach((x, i) => { if (typeof x !== 'string' || x === '') throw schemaMismatch(what, `product.${field}[${i}] is ${kind(x)}, not a non-empty text`); });
        return [...v];
    };
    const imgUrlList = textList('img_url_list');
    const detailBriefImgList = textList('detail_brief_img_list');
    let freightId;
    if (product.freight_id !== undefined) {
        // "0" is a template of its own: the 包邮 (free shipping) entry of the config's freight_template list has the value "0", and a main product that uses it answers freight_id "0"
        // (seen on the first real answer, 2026-10-20); the page copies it into the body as it is
        const freeShipping = product.freight_id === '0' || product.freight_id === 0;
        if (product.freight_id !== null && !freeShipping && idText(product.freight_id) === null && !(typeof product.freight_id === 'number' && Number.isSafeInteger(product.freight_id))) {
            throw schemaMismatch(what, `product.freight_id is ${kind(product.freight_id)}, not an id`);
        }
        freightId = product.freight_id;
    }
    if (product.category_id !== undefined && product.category_id !== null && typeof product.category_id !== 'string' && !(typeof product.category_id === 'number' && Number.isSafeInteger(product.category_id))) {
        throw schemaMismatch(what, `product.category_id is ${kind(product.category_id)}, not an id`);
    }
    let specDetail = [];
    if (product.spec_detail !== undefined && product.spec_detail !== null) {
        specDetail = listOfObjects(product.spec_detail, what, 'product.spec_detail');
        specDetail.forEach((item, i) => {
            if (item.spec_values === undefined || item.spec_values === null) return;
            listOfObjects(item.spec_values, what, `product.spec_detail[${i}].spec_values`).forEach((value, j) => {
                if (value.img_url !== undefined && value.img_url !== null && typeof value.img_url !== 'string') {
                    throw schemaMismatch(what, `product.spec_detail[${i}].spec_values[${j}].img_url is ${kind(value.img_url)}, not text (the page turns a text into a one-element list and back)`);
                }
            });
        });
    }
    if (!Array.isArray(info.sku)) throw schemaMismatch(what, `main_product_info.sku is ${kind(info.sku)}, not a list`);
    // `chosen(rawSku)`: the SKUs the run chooses are read strictly, the others leniently (their odd parts decide nothing)
    const skus = info.sku.map((sku, i) => parseConfigSku(sku, i, what, !isObject(sku) || chosen(sku) === true));
    if (new Set(skus.map((s) => s.id)).size !== skus.length) throw schemaMismatch(what, 'main_product_info.sku names a SKU twice');
    if (typeof data.can_create_kol_channel !== 'boolean') throw schemaMismatch(what, `"can_create_kol_channel" is ${kind(data.can_create_kol_channel)}, not true or false`);
    optionalText(data, 'cannot_kol_reason', what);
    let rule = {};
    if (data.title_rule !== undefined && data.title_rule !== null) {
        if (!isObject(data.title_rule)) throw schemaMismatch(what, `"title_rule" is ${kind(data.title_rule)}, not an object`);
        rule = {
            max: optionalWhole(data.title_rule, 'max_length', `${what} title_rule`), min: optionalWhole(data.title_rule, 'min_length', `${what} title_rule`),
            prefixRequired: optionalBool(data.title_rule, 'name_prefix_required', `${what} title_rule`),
            prefixMax: optionalWhole(data.title_rule, 'name_prefix_max_length', `${what} title_rule`),
        };
    }
    // the page's own switches the config carries: the freight template is a required field when show_freight_template is true; the spec images follow the main product unless the config says they do not
    const showFreightTemplate = optionalBool(data, 'show_freight_template', what);
    const specImgNotFollowMain = optionalBool(data, 'spec_img_not_follow_main', what);
    const limit = data.platform_chan_prod_limit;
    return {
        productId: product.product_id, productIdText, categoryId: product.category_id ?? 0,
        // the page: `name: name_subject || name || ""`, and the prefix is the config's only when it is text
        name: product.name_subject || product.name || '', platformPrefix: typeof data.platform_prefix === 'string' ? data.platform_prefix : '',
        imgUrlList, detailBriefImgList, freightId, specDetail, skus,
        canCreateKol: data.can_create_kol_channel, cannotKolReason: typeof data.cannot_kol_reason === 'string' ? data.cannot_kol_reason : '',
        redirect: typeof data.redirect === 'string' && data.redirect !== '' ? data.redirect : null,
        titleMax: rule.max ?? 60, titleMin: rule.min ?? 0, namePrefixRequired: rule.prefixRequired === true, namePrefixMax: rule.prefixMax ?? NAME_PREFIX_MAX_DEFAULT,
        showFreightTemplate: showFreightTemplate === true, specImgNotFollowMain: specImgNotFollowMain === true,
        perProductLimit: typeof limit === 'string' || typeof limit === 'number' ? String(limit) : null,
    };
}

/** The page's title counter: every Han character counts two (`\p{sc=Han}` → "xx"), anything else its UTF-16 length. */
export const titleLength = (text) => (text ? text.replace(/\p{sc=Han}/gu, 'xx').length : 0);

/**
 * The longest custom title prefix (标题前缀) the page saves when the config's title_rule names none (name_prefix_max_length): 12, counted like the title (a Han character counts two). It is the
 * prefix's own limit: the title's limit counts the platform's fixed prefix and the title, not this one. The page's validator says 「前缀不能超过」 the limit 「个字符」 (read 2026-11-09).
 */
// CITE 92020.51ccd339.js @95051 f=null!=(n=null==_?void 0:_.name_prefix_max_length)?n:b.zR,p=null==_?void 0:_.name_prefix_required;return(0,i.jsx)(c.A,{form:l,validateTrigger:["onBlur"],rules:(0,g._)(p?[(0,x.z)("\u6807\u9898\u524D\u7F00")]:[]).concat([{validator:function(e,n,t){if(n&&(0,h.U0)("".concat(n))>f)return void t("\u524D\u7F00\u4E0D\u80FD\u8D85\u8FC7"
// CITE 38492.e3b4103c.js @3789 zR:function(){return f}
// CITE 38492.e3b4103c.js @5974 d=s,f=12,m=5,p="has_batch_created"
export const NAME_PREFIX_MAX_DEFAULT = 12;

/**
 * The price check's answer: its verdict word and the platform's reasons (the texts it carries; none is needed for a verdict). The page reads `n.data || {}` and acts only on "block" and "warn", so an
 * answer without data, or without a verdict, is a pass for it too (verdict ""); a data that is not an object, or a verdict that is not text, is SCHEMA_MISMATCH.
 */
export function parseVerify(json, what = '渠道品价格校验') {
    const raw = isObject(json) ? json.data : undefined;
    if (raw !== undefined && raw !== null && !isObject(raw)) throw schemaMismatch(what, `"data" is ${kind(raw)}, not an object`);
    const data = raw ?? {};
    if (data.verify_result !== undefined && data.verify_result !== null && typeof data.verify_result !== 'string') throw schemaMismatch(what, `"verify_result" is ${kind(data.verify_result)}, not text`);
    const texts = [];
    const items = data.hit_price_verify_rule_items;
    if (Array.isArray(items)) {
        for (const item of items) {
            if (!isObject(item)) continue;
            if (typeof item.tip_text === 'string' && item.tip_text.trim() !== '') texts.push(item.tip_text.trim());
            if (Array.isArray(item.price_verify_detail_items)) {
                for (const d of item.price_verify_detail_items) if (isObject(d) && typeof d.verify_detail_desc === 'string' && d.verify_detail_desc.trim() !== '') texts.push(d.verify_detail_desc.trim());
            }
        }
    }
    return {
        verdict: data.verify_result ?? '', texts: [...new Set(texts)].slice(0, 10),
        existPriceLowerThanMain: typeof data.exist_price_lower_than_main === 'boolean' ? data.exist_price_lower_than_main : null,
    };
}

/** The verdict the page acts on: `block` stops it, `warn` asks the operator, anything else passes. */
export const verdictKind = (verdict) => (verdict === 'block' ? 'block' : verdict === 'warn' ? 'warn' : 'pass');

/**
 * A row of the 渠道商品管理 list. `need` names what the command decides on (a missing one is SCHEMA_MISMATCH): by default the ids, the channel type and the status; the bind command adds is_kol_exclusive (it
 * picks the page's block by it), the status and delete commands add operations. Every other part is typed when present and `null` when absent (a platform that leaves a false flag out of a row is read the way the page
 * reads it: the flag is not true).
 * start_time / end_time absent, null or "" are an empty period (长期有效), as the page reads them.
 */
export function parseChannelRow(row, what, { need = ['main_product_id', 'channel_id', 'channel_type', 'status'] } = {}) {
    if (!isObject(row)) throw schemaMismatch(what, `a row is ${kind(row)}, not an object`);
    const missing = need.filter((f) => row[f] === undefined || row[f] === null);
    if (missing.length) throw schemaMismatch(what, `a row has no ${missing.join(', ')}`);
    const mainText = requireId(row.main_product_id, what, 'main_product_id');
    const channelText = requireId(row.channel_id, what, 'channel_id');
    const whole = (f) => optionalWhole(row, f, what);
    const bool = (f) => optionalBool(row, f, what);
    const text = (f) => optionalText(row, f, what);
    const channelType = row.channel_type;
    if (channelType !== undefined && channelType !== null && !Number.isInteger(channelType)) throw schemaMismatch(what, `"channel_type" is ${kind(channelType)}, not a whole number`);
    if (row.status !== undefined && row.status !== null && !Number.isInteger(row.status)) throw schemaMismatch(what, `"status" is ${kind(row.status)}, not a whole number`);
    if (row.check_status !== undefined && row.check_status !== null && !Number.isInteger(row.check_status)) throw schemaMismatch(what, `"check_status" is ${kind(row.check_status)}, not a whole number`);
    let operations = null;
    if (row.operations !== undefined && row.operations !== null) operations = parseOperations(row, what);
    else if (need.includes('operations')) throw schemaMismatch(what, 'a row has no operations');
    const price = (f) => {
        const v = row[f];
        if (v === undefined || v === null) return null;
        if (typeof v !== 'number' && typeof v !== 'string') throw schemaMismatch(what, `"${f}" is ${kind(v)}, not a number or text`);
        return v;
    };
    const startTime = text('start_time');
    const endTime = text('end_time');
    const link = text('product_url_for_copy') || text('product_url') || null;
    return {
        mainProductIdRaw: row.main_product_id, channelIdRaw: row.channel_id, mainProductId: mainText, channelId: channelText,
        channelType: channelType ?? null, kolExclusive: bool('is_kol_exclusive'),
        status: row.status ?? null, checkStatus: row.check_status ?? null,
        startTime: startTime || null, endTime: endTime || null, longTerm: !startTime && !endTime, namePrefix: text('name_prefix'),
        shareMainStock: bool('share_main_stock'), priceFollowMain: bool('price_follow_main'),
        stock: whole('stock'), remainStock: whole('remain_stock'), minPrice: price('min_price'), maxPrice: price('max_price'),
        mustEditBeforeOnline: bool('must_edit_before_online'), channelNotConsistent: bool('channel_not_consistent'),
        reason: text('reason'), operations: operations === null ? null : operations.map((o) => ({ key: o.key, status: typeof o.status === 'string' ? o.status : null, reason: typeof o.reason === 'string' ? o.reason : '' })),
        link, raw: row,
    };
}

/** One page of the 渠道商品管理 list (rows and the answer's own total). */
export function channelListPage(json, what = '渠道品管理') {
    return { list: rowsField(json, 'data', what, { id: 'channel_id' }), total: totalField(json, 'total', what) };
}

/**
 * The row of ONE channel product in a list answer asked with main_product_id and channel_id: null when the answer is empty with total 0 (a COMPLETE answer that does not hold it), the row when it
 * is there. Rows that are not the one asked for, a repeated row or a total that disagrees with the rows are SCHEMA_MISMATCH — a filter that was not honoured must not read as "gone".
 */
export function lookupChannelRow(json, { productId, channelId }, what, parts) {
    const { list, total } = channelListPage(json, what);
    if (total < list.length) throw schemaMismatch(what, `the answer lists ${list.length} row(s) but reports a total of only ${total}`);
    if (list.length === 0) {
        if (total !== 0) throw schemaMismatch(what, `the list is empty but the answer reports a total of ${total}`);
        return null;
    }
    const rows = list.map((row) => parseChannelRow(row, what, parts));
    const mine = rows.filter((r) => r.channelId === channelId && r.mainProductId === productId);
    if (mine.length === 0) throw schemaMismatch(what, `the answer lists ${rows.length} row(s) (total ${total}) but not the channel product asked for; the main_product_id / channel_id filter may not have been honoured`);
    if (mine.length > 1) throw schemaMismatch(what, 'the answer lists the channel product more than once');
    return mine[0];
}

/**
 * The detail answer (`preview_channel_product`) as the read-back needs it: the SKU rows with their channel price (fen) and stock — `selected` as the page's edit loader reads it (a row with a falsy status is in
 * its select_sku_list, the SKUs the channel product holds) — and the flags and times.
 */
export function parsePreview(json, what = '渠道品详情') {
    const data = objectField(json, 'data', what);
    const rows = listOfObjects(data.sku_channel, what, '"sku_channel"');
    const skus = new Map();
    rows.forEach((row, i) => {
        const id = requireId(row.sku_id, what, `sku_channel[${i}].sku_id`);
        if (skus.has(id)) throw schemaMismatch(what, `sku_channel names SKU ${id} twice`);
        // the edit loader selects the rows whose `status` is falsy (select_sku_list) and keeps all of them as options (sku_options): a row with a status is listed, not selected
        if (row.status !== undefined && row.status !== null && typeof row.status !== 'number' && typeof row.status !== 'boolean') throw schemaMismatch(what, `sku_channel[${i}].status is ${kind(row.status)}, not a number or true / false`);
        let priceFen = null;
        let stockNum = null;
        if (row.sku_channel !== undefined && row.sku_channel !== null) {
            if (!isObject(row.sku_channel)) throw schemaMismatch(what, `sku_channel[${i}].sku_channel is ${kind(row.sku_channel)}, not an object`);
            priceFen = optionalWhole(row.sku_channel, 'price', `${what} sku_channel[${i}]`);
            stockNum = optionalWhole(row.sku_channel, 'stock_num', `${what} sku_channel[${i}]`);
        }
        skus.set(id, { priceFen, stockNum, selected: !row.status });
    });
    return {
        skus, priceFollowMain: optionalBool(data, 'price_follow_main', what), shareMainStock: optionalBool(data, 'share_main_stock', what),
        startTime: optionalText(data, 'start_time', what) || null, endTime: optionalText(data, 'end_time', what) || null,
    };
}

/**
 * The detail as the list's quick-edit modals load it (`editDetailRequest`) and as `fxg channel-goods-update` decides on it: the ids the edit bodies carry back as the platform gave them (channel_id,
 * channel_type), the state the page's stock warning reads (status, channel_config), the flags, the title parts, and every SKU row: its raw id, whether the channel product holds it (a falsy status: the
 * modal's select_sku_list), its name, its channel price and stock (sku_channel) and what the main product can still give it (sku_main.remain_assignable_stock, a whole number that may be below 0).
 * One real channel product's answer (2026-11-09, GET only) carried every one of these parts.
 */
export function parseEditDetail(json, what = '渠道品详情（编辑）') {
    const data = objectField(json, 'data', what);
    const channelId = requireId(data.channel_id, what, 'channel_id');
    const whole = (obj, field, label, opts) => {
        const n = pageWhole(obj[field], opts);
        if (n === undefined) throw schemaMismatch(what, `${label}.${field} is ${kind(obj[field])}, not a whole number`);
        return n;
    };
    if (!Number.isInteger(data.channel_type)) throw schemaMismatch(what, `"channel_type" is ${kind(data.channel_type)}, not a whole number`);
    const rows = listOfObjects(data.sku_channel, what, '"sku_channel"');
    const seen = new Set();
    const skus = rows.map((row, i) => {
        const part = `sku_channel[${i}]`;
        const id = requireId(row.sku_id, what, `${part}.sku_id`);
        if (seen.has(id)) throw schemaMismatch(what, `sku_channel names SKU ${id} twice`);
        seen.add(id);
        if (row.status !== undefined && row.status !== null && typeof row.status !== 'number' && typeof row.status !== 'boolean') throw schemaMismatch(what, `${part}.status is ${kind(row.status)}, not a number or true / false`);
        const object = (name) => {
            const v = row[name];
            if (v === undefined || v === null) return {};
            if (!isObject(v)) throw schemaMismatch(what, `${part}.${name} is ${kind(v)}, not an object`);
            return v;
        };
        const channel = object('sku_channel');
        const main = object('sku_main');
        return {
            id, idRaw: row.sku_id, selected: !row.status, name: typeof row.name === 'string' ? row.name : '',
            priceFen: whole(channel, 'price', `${part}.sku_channel`), stockNum: whole(channel, 'stock_num', `${part}.sku_channel`),
            mainPriceFen: whole(main, 'price', `${part}.sku_main`), remainAssignable: whole(main, 'remain_assignable_stock', `${part}.sku_main`, { signed: true }),
        };
    });
    const int = (field) => {
        const v = data[field];
        if (v === undefined || v === null) return null;
        if (!Number.isInteger(v)) throw schemaMismatch(what, `"${field}" is ${kind(v)}, not a whole number`);
        return v;
    };
    return {
        channelId, channelIdRaw: data.channel_id, channelTypeRaw: data.channel_type,
        mainProductId: data.main_product_id === undefined || data.main_product_id === null ? null : requireId(data.main_product_id, what, 'main_product_id'),
        status: int('status'), checkStatus: int('check_status'), channelConfig: int('channel_config'),
        shareMainStock: optionalBool(data, 'share_main_stock', what) === true, priceFollowMain: optionalBool(data, 'price_follow_main', what) === true,
        kolExclusive: optionalBool(data, 'is_kol_exclusive', what),
        name: optionalText(data, 'name', what) ?? '', namePrefix: optionalText(data, 'name_prefix', what) ?? '', platformPrefix: optionalText(data, 'platform_prefix', what) ?? '',
        startTime: optionalText(data, 'start_time', what) || null, endTime: optionalText(data, 'end_time', what) || null,
        skus,
    };
}

/** An author object of the binding answers: it must carry an id the page can send back (authorID). */
function parseAuthor(a, what, part) {
    if (!isObject(a)) throw schemaMismatch(what, `${part} is ${kind(a)}, not an object`);
    const id = requireId(a.authorID, what, `${part}.authorID`);
    return { raw: a.authorID, id };
}

/** authors/detail: the page reads isSpecial, scope, channels and isCreated; each is typed when present (the page treats an absent isSpecial as false). */
export function parseAuthorsDetail(json, what = '达人绑定详情') {
    const data = objectField(json, 'data', what);
    const { scope } = data;
    if (scope !== undefined && scope !== null && !Number.isInteger(scope)) throw schemaMismatch(what, `"scope" is ${kind(scope)}, not a whole number`);
    return {
        isSpecial: optionalBool(data, 'isSpecial', what) === true, isCreated: optionalBool(data, 'isCreated', what),
        scope: scope ?? null, channels: optionalWhole(data, 'channels', what),
    };
}

/** authors/bind (GET): the talents bound now. The page treats an absent or empty `authors` as none, and so does this — unless the answer's total says there are more than the rows it holds (SCHEMA_MISMATCH). */
export function parseBoundAuthors(json, what = '已绑定达人') {
    const data = objectField(json, 'data', what);
    const list = data.authors === undefined || data.authors === null ? [] : listOfObjects(data.authors, what, '"authors"');
    const seen = new Set();
    const authors = list.map((a, i) => {
        const author = parseAuthor(a, what, `authors[${i}]`);
        if (seen.has(author.id)) throw schemaMismatch(what, `authors names talent ${author.id} twice`);
        seen.add(author.id);
        return author;
    });
    // The bind request carries the WHOLE list of talents bound after the change, so a list that is short would unbind talents this tool never saw: where the answer says how many there are (data.total, or the
    // answer's own total) and that is more than the rows it holds, the list is not complete and nothing is sent. (The page reads data.authors only.)
    // A count given as a text of digits is the same count (the shared list readers take one too): the guard must not let it pass.
    const countOf = (v) => (isWhole(v) ? v : typeof v === 'string' && /^\d{1,15}$/.test(v) ? Number(v) : null);
    for (const [where, given] of [['data.total', data.total], ['total', json.total]]) {
        const total = countOf(given);
        if (total !== null && total > authors.length) throw schemaMismatch(what, `the answer lists ${authors.length} talent(s) but reports ${where} ${total}: the list is not complete, and a bind request names the whole list, so nothing is sent`);
    }
    return authors;
}

/**
 * authors/byIds: `failed` maps a UID to the platform's reason (a falsy reason is no failure, as the page reads it) and `legal` maps a UID to its author object. Every UID asked for must
 * be in one of them — the page drops one that is in neither without a word, and so must not this.
 */
export function parseByIds(json, uids, what = '达人UID校验') {
    const data = objectField(json, 'data', what);
    const failed = data.failed ?? {};
    const legal = data.legal ?? {};
    if (!isObject(failed)) throw schemaMismatch(what, `"failed" is ${kind(data.failed)}, not an object`);
    if (!isObject(legal)) throw schemaMismatch(what, `"legal" is ${kind(data.legal)}, not an object`);
    const reasons = new Map();
    const accepted = new Map();
    for (const [uid, reason] of Object.entries(failed)) {
        if (!reason) continue;
        if (typeof reason !== 'string' && typeof reason !== 'object') throw schemaMismatch(what, `the reason for ${uid} is ${kind(reason)}, not text`);
        reasons.set(uid, typeof reason === 'string' ? reason : JSON.stringify(reason).slice(0, 200));
    }
    for (const [uid, author] of Object.entries(legal)) {
        const a = parseAuthor(author, what, `legal[${uid}]`);
        if (a.id !== uid) throw schemaMismatch(what, `legal[${uid}] names another talent (${a.id})`);
        accepted.set(uid, a);
    }
    for (const uid of uids) {
        if (!reasons.has(uid) && !accepted.has(uid)) throw schemaMismatch(what, `the answer does not say anything about UID ${uid} (neither failed nor legal)`);
        if (reasons.has(uid) && accepted.has(uid)) throw schemaMismatch(what, `the answer calls UID ${uid} both failed and legal`);
    }
    return { reasons, accepted };
}

/** authors/special (search by UID): the authors that came back, as ids. */
export function parseSpecialAuthors(json, what = '专属达人候选') {
    const data = objectField(json, 'data', what);
    if (data.authors === undefined || data.authors === null) return [];
    return listOfObjects(data.authors, what, '"authors"').map((a, i) => parseAuthor(a, what, `authors[${i}]`));
}

// -------------------------------------------------------------------------------------------------------------------------
// The links, and the waits of a read-back

/**
 * The link of a channel product the page offers (`product_url_for_copy || product_url`) and the 主品链接 it derives (the same URL without channel_id and channel_type, as the copy modal does
 * with URL / URLSearchParams); mainLink is null for text that is not a URL.
 */
export function linksOf({ productUrl, productUrlForCopy }) {
    const link = productUrlForCopy || productUrl || null;
    if (link === null) return { link: null, mainLink: null };
    let mainLink = null;
    try {
        const url = new URL(link);
        const params = new URLSearchParams(url.search);
        for (const key of ['channel_id', 'channel_type']) params.delete(key);
        url.search = params.toString();
        mainLink = url.toString();
    } catch { /* not a URL: there is no main-product link to derive */ }
    return { link, mainLink };
}

/** How long a read-back waits before it asks again (ms): the shared waits of the other write commands' read-backs — reads only, the write is never repeated. */
export const READ_BACK_WAITS_MS = Object.freeze([2500, 4000, 6000]);

/** `read()` until `settled(result)` or the waits are used up; the last result is the answer. `pause` is ctx.sleep where a test gives one. */
export async function readPatiently(read, settled, { waits = READ_BACK_WAITS_MS, pause = sleep } = {}) {
    for (let reads = 1; ; reads += 1) {
        const result = await read();
        if (settled(result) || reads > waits.length) return { result, reads };
        await pause(waits[reads - 1]);
    }
}

/** One channel product's row through `t` (null: a complete answer without it). A read: a refusal, a wall or a login answer is thrown. */
export async function readChannelRow(t, site, { productId, channelId }, parts) {
    const what = `渠道品 ${channelId}`;
    return lookupChannelRow(await readJson(t, site, channelListRequest(site, { mainProductId: productId, channelId }, 1, 10), { what }), { productId, channelId }, what, parts);
}

// -------------------------------------------------------------------------------------------------------------------------
// The written agreement of a command that takes one (a JSON file the operator wrote)

/**
 * The first key an object of valid JSON `text` names twice (JSON.parse keeps the LAST of a repeated key silently: a repeated "stock" would change what the operator approved), or null.
 * A scanner, not a parser: the text has been parsed already, so it only walks strings, objects and arrays.
 */
export function repeatedKey(text) {
    let i = 0;
    const space = () => { while (i < text.length && ' \t\n\r'.includes(text[i])) i += 1; };
    const string = () => {
        let j = i + 1;
        while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
        const s = JSON.parse(text.slice(i, j + 1));
        i = j + 1;
        return s;
    };
    const value = () => {
        space();
        const c = text[i];
        if (c === '"') { string(); return null; }
        if (c === '{') {
            i += 1;
            space();
            if (text[i] === '}') { i += 1; return null; }
            const keys = new Set();
            for (;;) {
                space();
                const key = string();
                space();
                i += 1; // ':'
                if (keys.has(key)) return key;
                keys.add(key);
                const again = value();
                if (again !== null) return again;
                space();
                if (text[i] === ',') { i += 1; continue; }
                i += 1; // '}'
                return null;
            }
        }
        if (c === '[') {
            i += 1;
            space();
            if (text[i] === ']') { i += 1; return null; }
            for (;;) {
                const again = value();
                if (again !== null) return again;
                space();
                if (text[i] === ',') { i += 1; continue; }
                i += 1; // ']'
                return null;
            }
        }
        while (i < text.length && !',]} \t\n\r'.includes(text[i])) i += 1; // a number, true, false or null
        return null;
    };
    return value();
}

/**
 * The JSON object of an agreement file: a regular file of at most 1 MB that is valid JSON, an object, with no key written twice anywhere in it. `topKeys` are the keys it may have; another is a
 * usage error (a typo must not drop a part of what was approved). The content of the file is never echoed in an error.
 */
export function readAgreementObject(file, topKeys, flag = '--agreement') {
    let text;
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > 1_000_000) throw usageError(`${flag} ${file}: not a regular file of at most 1 MB`);
        text = fs.readFileSync(file, 'utf8');
    } catch (err) {
        if (err?.exitCode === 2) throw err;
        throw usageError(`cannot read ${flag} ${file} (${err?.code ?? 'error'})`);
    }
    let data;
    try {
        data = JSON.parse(text);
    } catch {
        throw usageError(`${flag} ${file} is not valid JSON`);
    }
    let again;
    try {
        again = repeatedKey(text);
    } catch {
        throw usageError(`${flag} ${file} is nested more deeply than an agreement can be, so it cannot be checked for repeated keys`);
    }
    if (again !== null) throw usageError(`${flag} ${file} names the key ${JSON.stringify(again.length > 40 ? `${again.slice(0, 40)}…` : again)} twice in one object (JSON keeps only the last one)`);
    if (!isObject(data)) throw usageError(`${flag} ${file} must be a JSON object`);
    const unknown = Object.keys(data).filter((k) => !topKeys.includes(k));
    if (unknown.length) throw usageError(`${flag} has unknown key(s): ${unknown.slice(0, 3).map((k) => (k.length > 40 ? `${k.slice(0, 40)}…` : k)).join(', ')}${unknown.length > 3 ? ` (and ${unknown.length - 3} more)` : ''} (allowed: ${topKeys.join(', ')})`);
    return data;
}

/**
 * Wraps a command's send(): whether the platform REFUSED the write (WriteSendError kind 'refused' — a definite "nothing applied") is remembered in `flag.refused`, so that the read-back of a
 * refused write is one read and not a wait. The error passes on.
 */
export function watchRefusal(send) {
    const flag = { refused: false };
    return {
        flag,
        send: async (...args) => {
            try { return await send(...args); } catch (err) { flag.refused = err?.kind === 'refused'; throw err; }
        },
    };
}

/** The refusal of the page's own operation list for `key` (null when it does not refuse): an entry that is not enabled refuses, and so does a list that has no entry for the key. */
export function operationProblem(row, key) {
    if (row.operations === null) return `the row carries no list of operations, so the platform's word on "${key}" cannot be read`;
    const op = row.operations.find((o) => o.key === key);
    if (op === undefined) return `the platform's own operation list for this channel product does not offer "${key}" (it lists: ${row.operations.map((o) => o.key.slice(0, 30)).slice(0, 10).join(', ') || 'nothing'})`;
    if (op.status === 'enable') return null;
    return `the platform's own operation list marks "${key}" as ${op.status ?? 'not enabled'} for this channel product${op.reason.trim() !== '' ? ` (${op.reason.trim().slice(0, 200)})` : ''}`;
}

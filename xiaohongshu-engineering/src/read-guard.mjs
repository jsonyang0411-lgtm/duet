// What a READ is allowed to send.
//
// A read command must not be able to change the platform because someone picked the wrong endpoint. GET is always a
// read here. Anything else (POST is how many ark lists are queried) is sent by a read only when it is on this list:
// a query whose real page request was captured, checked as read-only. The list is deliberately short and explicit — a new
// read POST is added HERE, in the same change as its command, with the evidence for it. PUT, PATCH and DELETE are never
// reads.
//
// Why it exists (2026-09-29): POST /api/edith/coupon/templates/v2 looks like the list the coupon pages query, and is the
// coupon CREATE call (it answers "required param check: essential_info" to a body that has none). A path that merely
// looks like a read is not evidence; a captured page request is. See docs/VALIDATION.md §二十二.
//
// A few endpoints are a query or a write by what the body says (POST shopping_fans_group/switch_type queries with is_query: true and SWITCHES the fan group
// otherwise): those are listed in CONDITIONAL_READ_POSTS with the exact body values a read must carry, and anything else sent to them is refused like an
// unregistered POST.
//
// This guards readPlatform (src/platform.mjs). `api` and the write commands are not readers and do not pass through it.

import { EXIT, XhsError } from './errors.mjs';
import { isSiteUrl } from './sites.mjs';

/** `*` matches exactly one path segment. Paths are the URL pathname as sent. */
export const READ_POSTS = Object.freeze([
    // 乘风 (ads-cf): list / detail / report / suggest queries the pages POST
    ['/api/edith/ad/campaign/list', '推广管理列表；抓包 2026-09-28'],
    ['/api/edith/ad/r2/ad/detail', '全域推广详情，写后读回也用；抓包 2026-09-28'],
    ['/api/edith/ad/data/report', '数据报表；抓包 2026-09-28'],
    ['/api/edith/ad/r2/suggest', '新客试投页的建议；抓包 2026-09-28'],
    ['/api/edith/ad/roi/suggest', '新客试投页的 ROI 建议；抓包 2026-09-28'],
    ['/api/edith/ad/new/customer/v2', '新客状态；抓包 2026-09-28'],
    ['/api/edith/ad/coupon/querylist_new_cust', '新客券列表；抓包 2026-09-28'],
    ['/api/edith/ad/common/whitelist/userid', '白名单查询；抓包 2026-09-28'],
    ['/api/edith/ad/note/query_recommend_note', '推荐笔记查询；抓包 2026-09-28'],
    ['/api/edith/ad/spu/note_relate_spu', '乘风「选择笔记」选择器的笔记 → 关联商品查询（体 {noteIdList}，transform:false，答 relateSpuInfos[{noteId, spuId, hasValidSku}]，页面的包装只留 hasValidSku 的）：页面代码 ads-cf index 模块 82256 `CD`（@3658857）；调用方是选择器在列出笔记后对买手笔记与购物笔记行发的（模块 67598 @1325270、93884 @2900137、68193 @3234276，结果合并成行的 spuInfo，只决定「已绑定其他商品」置灰与显示），以及 `trial-create --note-id` / `ad-notes` 在发送前对每篇指定的笔记问它是否关联所给 SPU；没有抓到实时请求。受保护的 probe 读 2026-10-14（页面与 HTTP 逐项相同）：账号没有笔记，一个不存在的笔记 ID、51 个不存在的 ID 都答 {relateSpuInfos: []}（一次 51 个被接受）；有行时的形状只来自页面代码'],
    ['/api/edith/ad/note/batch_note', '乘风按笔记 ID 取笔记详情（体 {noteIdList[, campaignId]}，答 {notes: […]}）：页面代码 ads-cf index 模块 82256 `mz`（@3659024）；调用方是全域推广页取排除笔记与编辑页取 manualNoteIds 的笔记详情（模块 98625 `K` @3400470、`Z` @3400706）、URL 预填的笔记（模块 83613 `a8` @1550667）与选择器的「ID 批量添加」第二步（BatchAddNote 模块 35609 @1306312、模块 68193 @3237717、93884 @2903102），只展示 / 取 noteSourceType 与 noteType，不改任何东西；没有抓到实时请求。受保护的 probe 读 2026-10-14：账号没有笔记，一个不存在的笔记 ID 答 {notes: [], total: 0}（键都在、列表为空）；有行时的形状只来自页面代码'],
    ['/api/edith/ad/note/batch-check', '乘风「批量添加笔记」对一批笔记 ID 的可投放校验（体 {marketingTarget, optimizeTarget, promotionTarget, placement, noteIdList, ecomBizSpuId?, spuType?, liveUserId?, campaignId?}，答 {succNoteIdList, failNoteIdMap}）：页面代码 ads-cf index 模块 82256 `cE`（@3659794）；调用方是批量添加弹窗的「搜索」按钮（BatchAddNoteModal：模块 29430 @1179821、93884 `R` @2842766，弹窗说明「您可以批量进行笔记ID搜索，搜索后可以一键添加搜索结果」，失败原因逐个显示）与全域推广页 URL 预填（模块 83613 `a5` @1552459，按商品逐组发），结果只决定哪些笔记可以加进来，不创建、不绑定任何东西；没有抓到实时请求。受保护的 probe 读 2026-10-14（页面与 HTTP 逐项相同）：一个真实的在售商品 + 一个不存在的笔记 ID 答 {succNoteIdList: [], failNoteIdMap: {<id>: "笔记id不合法，没查到笔记信息"}}（两个键都在）；通过的笔记的形状只来自页面代码'],
    // 标准投创建（standard-create）发送前读的四个查询：页面代码 ads-cf index.97c05c49.js 的创编页自己发的（没有抓到实时请求，账号没有笔记也没有标准投计划），用受保护的 probe 读第一次（2026-10-14）
    ['/api/edith/ad/note_relate_comment', '笔记在商品上已有的置顶评论区文案（体 {noteIdList}，答 relateCommentMap）；页面代码：模块 65863 的 q（@3297724），添加商品组件笔记时预填 comment，只读文案'],
    ['/api/edith/ad/campaign/base/list', '计划名称查重（体 {name, marketingTargetList, page: {pageIndex, pageSize}}，答 dataList 与 totalPage）；页面代码：创编页「计划信息」CampaignInfo 的名称校验（模块 79309 @594412，函数是模块 47331 的 _y @3671867），只比较名称'],
    // 同一次改动里的两个账号状态查询：页面把「立即投放」包在 PermissionVerification（模块 59397）里，账号异常（userAccountAbnormalArr，模块 23167）时点击只弹提示；笔记加热的卡片、启停开关与提交前校验读同一份数据
    ['/api/edith/ad/resource/info', '账号资源信息（无体，答 secondHandLuxuryLimit、paidIndustryOnlySecondHandLuxury、hitHiddenMarketingTrade、isFinancialUser、excludeNoteIds 等）；页面代码：用户库 fetchUserResourceInfo（模块 23167，请求函数 u 在模块 85218 @3786661），每个页面加载时发；创编页用它判断笔记加热的账号限制和自动优化的行业限制；只读'],
    ['/api/edith/ad/user/apply/status_v2', '广告账号的申请 / 资质状态（无体，答 subjectStatus、certStatus、professionalStatus、roleType 等）；页面代码：用户库 fetchUserApplyInfoV2（模块 23167，请求函数 d 在模块 85218 @3786661），页面加载时发；创编页的账号异常门读它；只读'],
    // 商品 / 订单 / 数据中心
    ['/api/edith/product/search_item_v2', '商品管理列表；抓包 2026-09-28'],
    ['/api/edith/product/get_skus_by_item_ids', '商品 SKU；抓包 2026-09-28'],
    ['/api/edith/product/check_freeze', '店铺是否被冻结（体 {}，答 sellerFreeze）；商品管理页加载时发，抓包 2026-09-28（app-item/list/shelf）；改价与上下架在发送前读它；【2026-10-13 审计】名字带 check，页面只当「店铺是否冻结」开关取 sellerFreeze，只读状态'],
    ['/api/edith/product/get_common_config', '商品管理页的平台配置（体 {configName: [25]}，答 configInfo，其中 SYNC_BATCH_THRESHOLD 是同步 / 异步批量的分界）；商品管理页加载时发，抓包 2026-09-28（app-item/list/shelf）；只读配置，不写'],
    ['/api/edith/product/get_product_template_list', '商品模板列表（体 {categoryId, templateTypeList}，答 productTemplateInfoMap）；发布商品页的「模板」下拉与批量设置尺码表读它（页面代码 itemark 分块 5022@152246、3187@17318，函数只取列表）；没有抓到实时请求，探查用 probe（2026-10-09）；写是 create / update / delete_product_template，不登记'],
    ['/api/edith/product/stock/search_sku', '库存管理页三个标签（普通 / 渠道 / 活动）的 SKU 库存列表；抓包 2026-09-29（app-item/stock/common、channel、activity）。注意：不是 product/search_sku（商品侧通用 SKU 明细检索，优惠券详情等的调用方）'],
    ['/api/edith/product/query_warehouse', '库存管理页「仓库信息」下拉的仓库列表（按名称查询）；抓包 2026-09-29（app-item/stock/common、channel）'],
    ['/api/edith/inventory/get_rollback_strategy_gray', '库存回补设置页的灰度开关（无请求体的 POST，答 inGray）；抓包 2026-09-29（app-item/stock/common、backflow）'],
    ['/api/edith/inventory/query_rollback_strategy', '库存回补设置的当前值（无请求体的 POST，答 rollbackStrategy.rollbackQuantityBeforeShip）；抓包 2026-09-29（app-item/stock/backflow）。写是 inventory/set_rollback_strategy，不登记'],
    ['/api/edith/query_inventory_log', '库存变更记录抽屉的查询（体 warehouseCode、skuId、channelType）；页面代码 StockChangeRecordDrawer（itemark 分块 4953 / 模块 88580，由普通、渠道、活动库存三页的行操作打开，只展示结果），没有抓到实时请求（要点击行操作）。导出是另一个接口 product/export_stock_log，不登记'],
    ['/api/edith/product/query_history_task', '商品管理「批量操作记录」页的任务列表（路由 /app-item/tools/task_result_list；体 {pageNo, pageSize, toolsType: [] | [类型], taskStatus?, timeFrom?, timeTo?}，答 {total, historyTaskInfo: [...]}）；页面代码 itemark 分块 744 / 模块 99921（TaskResultList，函数 D：页面加载与「查询」「重置」按钮时发，只展示列表与下载链接），没有抓到实时请求（要打开该页），用受保护的 probe 读第一次（2026-10-13）。批量写与导出（batch_*、export_*、long_task/task/submit）不登记；轮询单个任务是 GET product/query_task_status，不用登记'],
    ['/api/edith/fulfillment/order/page', '订单列表；抓包 2026-09-28'],
    ['/api/edith/fulfillment/order/detail', '订单详情；抓包 2026-09-28'],
    ['/api/edith/fulfillment/order/count', '发货管理页各标签的计数（体 {scene}）；抓包 2026-09-29（app-order/partner/dispatching → app-fulfillment-order/order/shipping/online-send）'],
    ['/api/edith/fulfillment/merge/page', '发货管理页的合并订单列表（体 {request_from, page_no, page_size}）；抓包 2026-09-29（发货管理页）'],
    ['/api/edith/fulfillment/order_stats', '订单页与发货异常页的按条件计数（体 {conditions:[…]}，答一列数字）；抓包 2026-09-28（订单管理）、2026-09-29（发货异常页）'],
    ['/api/edith/pickup/order/list', '发货管理页的上门取件订单列表与状态计数；抓包 2026-09-29（发货管理页）'],
    ['/api/edith/logistics/abnormal/count', '物流异常页各类型的计数；抓包 2026-09-29（app-order/abnormal/order/logistics）。写是 logistics/abnormal/mark，不登记'],
    ['/api/edith/logistics/abnormal/query', '物流异常页的异常列表；抓包 2026-09-29（物流异常页）'],
    ['/api/edith/logistics/abnormal/delaytime/query', '物流异常页的异常类型与时效阈值（分钟）；抓包 2026-09-29（物流异常页）'],
    ['/api/edith/package/logistics/companies', '物流公司字典（无请求体的 POST）；抓包 2026-09-29（物流异常页）'],
    ['/api/edith/v1/electronic_bill/account/info', '电子面单页的账号状态（无请求体的 POST，答 need_subscribe、need_template）；抓包 2026-09-29（app-order/waybill/apply）'],
    ['/api/edith/after-sales/available_returns_status/list', '售后状态字典（请求体 {}，答 {status, status_name} 列表）；售后详情页加载时发；抓包 2026-09-29（app-order/aftersale/detail）'],
    ['/api/edith/v1/electronic_bill/switchgray', '电子面单灰度开关（请求体 {}，答 new_ebill 等标志位；页面每次加载都调，页面代码 getSwitchGray 只存标志、不改任何东西）；抓包 2026-09-29（订单各页、电子面单页）；【2026-10-13 审计】名字带 switch，页面只把应答写进 localStorage（newEbillInfoKey、isNewVersion），不改服务端'],
    ['/api/edith/butterfly/data', '数据中心数据块网关；抓包 2026-09-28；【2026-10-13 审计】按路径整条放行的数据块网关：体里的 blockKey 与 ?type 决定读什么块，页面代码里 67 个 blockKey 字面值与 389 个枚举值的动作词只有 CLICK/DELETE（UI / HTTP 常量）与趋势块；下载块（sellerShopPageFlow…Download）不经本网关。体与查询串目前不受约束'],
    ['/api/edith/business_data/seller/core/page/flow', '数据中心「店铺主页」的进店转化漏斗（体 {dateSelectType, dateType, userType, cycle}，答各环节人数与转化率）；抓包 2026-10-08（app-datacenter/homepage 加载时发）；页面代码模块 19485 `cx`（BUSINESS_DATA_SELLER_CORE_PAGE_FLOW），只用于展示漏斗'],
    ['/api/edith/business_data/seller/page/source/advice', '数据中心「店铺主页」各入口页的支付金额卡片（体同上，答 personalPageGmv / orderPageGmv / extraPageGmv）；抓包 2026-10-08（店铺主页加载时发）；页面代码模块 19485 `_d`，只用于展示卡片'],
    ['/api/edith/business/data/live/tops/filter', '数据中心「市场 / 直播榜」的类目筛选项（无请求体的 POST，答 category 树）；抓包 2026-10-08（app-datacenter/market/live-rank 加载时发）；页面代码分块 8960（LIVE_TOPS_FILTER）'],
    ['/api/edith/business/data/top/live/data/search', '数据中心「市场 / 直播榜」的榜单（体 {searchName, topsType, timeWindow, sellerType, isSimilar, page, size}，答 topDatatList 与 total）；抓包 2026-10-08（直播榜加载时发）；页面代码分块 8960（TOP_LIVE_DATA_SEARCH，表格数据）'],
    ['/api/edith/business/data/top/live/self/data', '数据中心「市场 / 直播榜」表格上方本店的一行（体同榜单、不带 page/size，答 selfData，本账号没有）；抓包 2026-10-08（直播榜加载时发）；页面代码分块 8960（TOP_LIVE_SELF_DATA）'],
    ['/api/edith/product/query_product_draft_list_v3', '草稿箱（商品管理 → 草稿箱，/app-item/list/draft）的草稿列表（体 {pageNo, pageSize, searchParam?, sortField?, order?}，答 total 与 productDrafts）；页面加载、搜索、排序与翻页时发，只展示列表（页面代码 itemark 分块 8591@5101，DraftGoodPage 的 fetchList）；没有抓到实时请求，探查用 probe（2026-10-13）。写是 create_product_drafts、save_product_drafts、batch_delete_draft，不登记'],
    ['/api/edith/product/get_delivery_time_rules', '商品管理「设置物流模板和发货时间」弹窗里选了物流模板后问的发货时间规则（体 {logisticsPlanId, itemIds, skuIds}，transform:false，答 rules[{existing[{timeType 3|4, value 小时, isDefault, desc}], presale[{timeType 4|5, min, max 小时, desc}]}]、skuReason[]、itemReason[]：code 2 = 不支持预售 + notSupportPreSaleMsg）；页面代码 itemark 分块 2604 模块 64534（EditLogisticsAndDeliveryModal，@84773，watch 物流模板时发，只用来算可选的发货时间）；没有抓到实时请求，用受保护的 probe 读（2026-10-13）。弹窗的确认按钮发的是 batch_update_logistic_and_delivery_v3（写），不登记；单数的 get_delivery_time_rule 是店铺级特殊日期配置，是另一个接口'],
    ['/api/edith/product/get_sku_price', '商品管理「设置会员价」弹窗打开时读的这个 SKU 的价格明细（体 {skuId}，transform:false，答 price{preTax, postTax, tax, taxRate}：前三项是分、taxRate 原样）；页面代码 itemark 分块 2604 模块 64534（EditMembershipPriceModal，@145528，弹窗打开时发，只用来预填会员价与带回保存体里不改的几项）；没有抓到实时请求，用受保护的 probe 读（2026-10-13）。同弹窗的 create_sku_price / delete_sku_price 是写，get_tax_detail 是跨境税计算器，都不登记'],
    // 首页 (/app-system/home, systemark): the key-data card, the advice cards and the message centre's latest group messages — each is what the page POSTs on load (or when the card's date switch is
    // pressed), and answers a view; none changes anything
    ['/edith/api/seller/home/key_metric_realtime', '首页「关键数据」实时（体 {date_type: -1}，答 realtime_view）；抓包 2026-10-09（app-system/home 加载时发）；页面代码 DataOverview（systemark index 分块）'],
    ['/edith/api/seller/home/key_metric', '首页「关键数据」近 1 / 7 / 30 日（体 {date_type: 1|2|3}，答 home_page_metric_view）；页面代码 DataOverview：日期切换按钮选了非「实时」时发，只展示卡片与趋势；没有抓到实时请求（要点击日期切换），用受保护的 probe 读第一次'],
    ['/api/edith/seller/query_management_advice', '首页「经营建议」（无请求体的 POST，答 diagnosis_advice_list 与 management_recommendation_list）；抓包 2026-10-09（首页加载时发）；页面代码 SuggestionCard，卡片点击才跳转'],
    ['/api/edith/open/message/latest_group_mgs', '首页「消息中心」每组最新一条（体 {channel: 1}，答 group_messages）；抓包 2026-10-09（首页加载时发）；页面代码 message-center（systemark index）。读消息（open/message/msg/read、msgs/read）会标记已读，不登记；【2026-10-13 审计】接口目录把它标成 write? 是按名字误标：页面的调用只发 {channel:1}、把 msg.status===0 显示成未读，读本身不置已读（置已读是 open/message/msg/read 与 msgs/read，不登记）；服务端不改状态只能由两次读对比证实'],
    // 首页补全 (home-extras; systemark index chunk, module 52045 / 28256 / 38355 — each is what the page POSTs on load and only shows; the cards' actions — claim_activity_traffic_card,
    // star_partner/claim_activity_traffic_card, the popups' CTA, the CRM card's contact — are not registered, and neither is the shell's own set (home/get_shop_score, message/query_pop_window*,
    // deliver/resource/data, agentplatform/ark/mio/showbanner: a fatigue counter, list_quick_point) whose page code is not in the downloaded bundles)
    ['/api/edith/get_new_sail_plan_task_info', '首页「新帆计划」卡片的任务与阶段（体 {channel: "pc"}，页面的 scene 缺省不发；答 phases、meta）；抓包 2026-09-28（home.capture.json，首页加载时发；X-t 为该日）；页面代码 systemark index 模块 28256 fetchNewSailPlanTaskInfo（只把答案放进 store，卡片的「开心收下」领取流量卡是 seller/incentive/claim_activity_traffic_card，不登记）'],
    ['/edith/api/seller/query_merchant_apply_status', '首页审核横幅的入驻审核状态（无请求体的 POST，答 in_enter_process 与 enter_process_status）；抓包 2026-09-28（home.capture.json，首页加载时发；X-t 为该日）；页面代码 systemark index 模块 52045 AuditBanner（只决定横幅显示什么）'],
    ['/edith/api/seller/query_hit_new_guide', '首页是否显示新商引导页（体 {}，答 show）；抓包 2026-09-28（home.capture.json，首页加载时发；X-t 为该日）；页面代码 systemark index 模块 52045（首页根组件挂载时调用，只决定显示引导页还是工作台）'],
    ['/edith/api/seller/query_new_seller_task', '新商引导页的「新人必做」任务列表（体 {}，答 task_list、can_publish、traffic_card_count、today_publish_data；task_status TODO / FINISHED / FAIL / PROCESSING）；页面代码 systemark index 模块 52045 新商引导页挂载时调用（只在 query_hit_new_guide 答 show: true 时渲染，账号上从没发过），只展示；没有抓到实时请求，用受保护的 probe 读第一次（2026-10-13）'],
    ['/api/edith/seller/get_new_sail_plan_card_content', '新商引导页的新帆计划故事卡（体 {channel: "PC"}，答 card_content；response.success 可有可无）；页面代码 systemark index 模块 52045 新商引导页挂载时与 query_new_seller_task 并发调用，response.success 为 false 时页面抛错，只展示；没有抓到实时请求，用受保护的 probe 读第一次（2026-10-13）'],
    ['/api/edith/seller/query_seller_crm_result', '首页「加入社群」卡片（体 {}，答 buttons[0]：text 与 ext{avatar, desc, url, key}，是客户经理的联系方式，默认不输出）；抓包 2026-09-28（home.capture.json，首页加载时发；X-t 为该日）；页面代码 systemark index 模块 52045 JoinGroupCard（只展示）'],
    ['/edith/api/seller/query_quality_merchant_type', '友好商家（优质商家）身份与权益（体 {}，答 forbiddenIndustryFlag、specialInviteSellerFlag、qualitySellerFlag、boostHitFlag、quality_benefit_list、activity_benefit_list、b3_below_flag、gray…）；抓包 2026-09-28（首页壳加载时发，没有 X-S-Common）；2026-10-13 用受保护的 probe 读过（答案里 camelCase 的标志与 snake_case 的列表混在一起）；页面代码 sellerark 分块 1019 模块 90091 friendlyMerchant store（取答案算身份与权益列表，只展示）。同模块的 query_quality_standard 等不在此登记'],
    ['/api/edith/business/data/note/user/rank/v2/list', '首页「优质商家」卡片与数据中心「市场 / 笔记榜 → 达人榜」的榜单（首页的体 {noteType: 0, sortBy: 4, isSelf: false, pageNo: 1, pageSize: 3}，transform:false 即线上驼峰，答 dataList 与 total；行是第三方达人，默认不输出）；抓包 2026-09-28（home.capture.json，首页加载时发；X-t 为该日）；页面代码 systemark index 模块 38355 MerchantCard 与 datacenterark index 的 DATA_NOTE_USER_RANK_LIST，只展示'],
    // 营销
    ['/api/edith/campaign/activity', '营销活动列表（报名 / 报名管理两种视图）；抓包 2026-09-28、09-29'],
    ['/api/edith/campaign/data_analyze/get_mix_coupon_activity_list', '混资活动列表；抓包 2026-09-29'],
    ['/api/edith/marketing-center/v2/tool/effective', '价格优惠查询页加载时发的查询；抓包 2026-09-29'],
    ['/api/edith/mkt/marketing_act_detail', '营销数据的活动明细表；抓包 2026-09-29'],
    ['/api/edith/campaign/sub_activity/*/pool-item', '活动报名页的可报名商品；抓包 2026-09-29（itemV2 页）'],
    ['/api/edith/campaign/search-signup-target', '活动报名管理页的已报名商品；抓包 2026-09-29（activity-registeredV2 页）'],
    ['/api/edith/campaign/seller/todolist', '营销活动页的「我的待办」；抓包 2026-09-29（activity 页）'],
    ['/api/edith/campaign/recommend/activitylist/arkmain', '营销活动页的「推荐报名」（无请求体的 POST）；抓包 2026-09-29（activity 页）'],
    ['/api/edith/campaign/delegate/info/detail', '大促长周期报名的计划详情；抓包 2026-09-29（long-term-signup 页）'],
    ['/api/edith/campaign/delegate/protocal/sign/check', '大促长周期报名的协议是否已签（只查询，平台拼写 protocal）；抓包 2026-09-29（long-term-signup 页）；【2026-10-13 审计】名字带 sign，只读「是否已签」状态；真正签署是同包另一路径 delegate/protocal/sign（不登记）'],
    ['/api/edith/campaign/delegate/plan/pool-item', '大促长周期报名的可报名商品；抓包 2026-09-29（long-term-signup 页）'],
    // 活动报名的后续动作与买贵必赔（hubble；activityark /app-promotion/goodPrice/*）：W12 包的写（activity.item.carry、hubble.*）发送前的读与写后读回。报名本身、签协议、好价设置长任务、领奖、
    // hubble/activity/seller/*、hubble/activity/item/submit（只在接口表里、没有调用点）都不登记。hubble 的请求都是 transform:false（线上驼峰）。
    ['/api/edith/is_enrolled', '活动报名成功页的「一键延期」前置查询（页面体 {subActivityId}，transform:true，线上 {sub_activity_id}；答 {isEnrolled}）：页面代码 activityark 分块 5696 模块 30449 的 ActivityEnroll:AfterSubmit 钩子（@54593-55630），只用 isEnrolled 决定是否弹「一键延期」确认，不改任何东西；没有抓到实时请求。真实读 2026-10-13（受保护的 probe，app activityark）：对页面的体（两个写死的 id、一个当前子活动 ID、一个活动 ID、驼峰写法）都答 HTTP 500 code -1「java.lang.IllegalArgumentException: pls set activity or subActivity id」（campaigncenter-service），没见过正常答案'],
    ['/api/edith/hubble/mgbp/query_auto_submit_status', '买贵必赔「自动报名」开关的当前状态（体 {}，transform:false；答 {response: {success}, hasAutoSubmitted}）：页面代码 activityark 分块 9209 模块 44722（@2955-3126，useAutoRegister 挂载时发，只设置开关的显示状态）；没有抓到实时请求。真实读 2026-10-13：{code 200, success, data: {response: {success, code, msg}, hasAutoSubmitted: 布尔}}'],
    ['/api/edith/hubble/mgbp/activity/sku/search', '买贵必赔「已报名管理」列表（体 {pageNo, pageSize, searchFilter: {onlyRectification, itemName | itemId | skuName | skuId, states?, reasons?}}，transform:false；答 {total, data: [{itemId, …, skus: [{skuId, state, stateName, stateDesc, submitSource, isAuditFree, latestSubmitTime, …}]}]}）：页面代码 activityark 分块 106 模块 19682（RegisteredGoods，@2969 请求函数、@9526 取数），只展示列表，退出与重新报名是另外的调用；没有抓到实时请求。真实读 2026-10-13：账号没有报名，答 data {response, data: [], total: 0}；行结构来自页面代码'],
    ['/api/edith/hubble/search_price_compete_sku', '买贵必赔「价优权益」页的价格竞争力差 / 中等 SKU 列表（体 {scenarioType: 1, pageNo, pageSize, priceCompetitiveType, keyword}，transform:false；答 {data: [{skuId, itemId, currentPriceCent, currentDiscountPriceCent, baseTargetDiscountPriceCent, finalTargetDiscountPriceCent, displayChangePrice, …}], pageInfo: {total}}）：页面代码 activityark 分块 886 模块 38372（ChangePriceTable，@13434 取数函数），改价是同页另一个调用 batch_change_price；没有抓到实时请求。真实读 2026-10-13：差（3）有行，一行 {skuId, itemId, itemName, imageUrl, variantTexts, currentPriceCent, currentDiscountPriceCent, baseTargetDiscountPriceCent, finalTargetDiscountPriceCent, displayChangePrice 布尔}，另有 data.pageInfo {pageNo, pageSize, total} 与 priceTimestamp；中等（2）空列表 {data: []}、没有 pageInfo；keyword 按 SKU ID 过滤（命中答该行、不存在的 ID 答空）'],
    ['/api/edith/hubble/search_mgbp_pre_activity_items', '买贵必赔报名页的「可报名商品 / 不可报名商品」两个页签的商品列表（体 {pageNo, pageSize, searchFilter: {keywords}, scene}，scene "1" 可报名 / "2" 不可报名，keywords 是商品 ID 或名称，transform:false；答 {data: [{itemId, itemName, minSkuPrice, maxSkuPrice, qualificationState, qualificationDesc, tags, …}], total}）：页面代码 activityark 分块 3469 模块 41363（ChooseGoods，@5507 取数函数 B）；报名是另一个调用 batch_submit_sku_activity；没有抓到实时请求。真实读 2026-10-13：scene "1" 答出行 {quantity, qualificationState, qualificationDesc, itemId, itemName, itemImage, minSkuPrice, maxSkuPrice} 与 total'],
    ['/api/edith/hubble/search_mgbp_pre_activity_skus', '买贵必赔报名页展开一个商品时读它的规格与报名资格（体 {searchFilter: {itemId}, scene}，scene "1" 可报名 / "2" 不可报名，transform:false；答 {data: [{skuId, qualificationState, qualificationDesc, price, …}], total}）：页面代码 activityark 分块 3469 模块 41363（ChooseGoods，@5507 取数函数 P），报名是另一个调用 batch_submit_sku_activity；没有抓到实时请求。真实读 2026-10-13：对两个商品（一个可报名、一个在价格列表里）、scene 1 与 2 都答 HTTP 500 code -1「规格校验异常，请稍后重试」（6000005，thrift 的 Required field data was not present），没见过正常答案'],
    ['/api/edith/hubble/mgbp/can_special_invitated', '买贵必赔「平台特邀」一键报名弹窗的前置查询（体 {}，transform:false；答 {result}）：页面代码 activityark 分块 5292 模块 79671（GoodsAuditFreeEnrollModal 挂载时发，@4400 附近），只决定弹窗显不显示；没有抓到实时请求。真实读 2026-10-13：{response, result: false}'],
    ['/api/edith/hubble/mgbp/query_special_invitated_item_list', '买贵必赔「平台特邀」弹窗里被特邀的商品与规格（体 {}，transform:false；答 {totalItems, totalSkus, data: [{itemId, skus: [{skuId, …}], …}]}）：页面代码 activityark 分块 5292 模块 79671（GoodsAuditFreeEnrollModal，同上），一键报名是 batch_submit_sku_activity 带 submitSource 2；没有抓到实时请求。真实读 2026-10-13：{response, data: [], totalItems: 0, totalSkus: 0}'],
    ['/api/edith/campaign/protocol_info', '活动协议是否已签（体 {activity_id, sub_activity_id}，transform:true 即线上 snake_case，答 {hasSigned, signTime, protocolInfo: {protocolContent}}）：页面代码 activityark 分块 5387 模块 67873（请求封装）、分块 5696 的 checkPriceProtectProtocol（进入报名向导的价保协议步骤时发，只用 hasSigned 决定弹不弹协议）与分块 3469（买贵必赔「签署服务协议」步骤）；只查询，签署是 campaign/sign_protocol（不登记）；没有抓到实时请求，用受保护的 probe 读第一次（2026-10-13）'],
    ['/api/edith/campaign/delegate/enroll/record/list', '大促长周期托管的「已报名记录」（体 {planId, subActivityId?, targetId?, delegateState?: 1 托管成功 | 2 已撤销 | 3 驳回, filterPriceWarning?: true, pageNum, pageSize}，transform:false 即线上驼峰，答 {records[], total}）：页面代码 activityark 分块 1689 模块 95397 的 RegisteredRecords（加载、筛选、翻页与「价格预警」计数时发，只展示）；撤销托管 delegate/withdraw、改价 delegate/price/edit、批量任务 batch_cancel_delegate_item 是写，不登记；没有抓到实时请求，用受保护的 probe 读第一次（2026-10-13）'],
    // 资金（只读；提现、充值、绑卡解绑、导出、canWithdraw / depositCanWithdraw 不登记）
    ['/api/suez/finance/accountforweb/listAccountRecord', '货款资金页的动账明细（体 {startTime?, endTime?, debitType?, businessNo?, types?, pageNum, pageSize}）；抓包 2026-10-08（app-merchant/third-settle/account 加载时发，前端 ark-app-merchant）。导出是 exportAccountRecord，不登记'],
    ['/api/edith/settlebill/query_settle_bill_list', '结算账单的明细列表（体 {timeType, startTime, endTime, settleStatus, pageNum, pageSize}，待结算另带 sortBy / sortOrder）；抓包 2026-10-08（app-finance/bill/settle、bill/to-settle 加载时发，前端 biz-finance）。导出是 export_bill，不登记'],
    ['/api/edith/settlebill/query_seller_pre_income', '待结算页上方的待结算金额（体同待结算列表，答 allAmount 与各账户金额）；抓包 2026-10-08（app-finance/bill/to-settle 加载时发）'],
    ['/api/edith/settlebill/query_bill_page_config_info', '结算账单页的列配置（请求体 {}，答 configInfo.settleBillDisplayConfigs）；抓包 2026-10-08（保证金、已结算、待结算三页加载时都发）'],
    ['/api/edith/settlebill/query_store_info', '店铺的结算设置（体 {transform: false}，答 settlePeriod 与新账单开关）；抓包 2026-10-08（保证金、已结算、待结算三页加载时都发）'],
    ['/api/edith/settlebill/query_period_settle_bill_list', '结算账单的日账单与月度汇总单（体 {periodType: DAY | MONTH, timeType: SETTLE_TIME, startTime, endTime, pageNum, pageSize}）；抓包 2026-10-08（app-finance/bill/settle/daily、/monthly 加载时发；旧菜单入口 /ark/finance/settle 落在 /monthly）。下载账单文件是 generate_bill_download_url / get_bill_download_url，不登记'],
    // 评价管理（只读；回复 create_reply / seller/reply / seller_reply、申诉 create_appeal、置顶 topping/operator、加精 selected/operator、回复模板的 add / update / delete 不登记）
    ['/api/edith/review/v2/seller/review_manager', '评价管理页的评价列表（体 {page_size, page, source: 0, …筛选}，答 review_info_list 与 total）；抓包 2026-10-09（app-item/comment/analysis 加载时发，前端 ark-app-item）；页面代码 ark-app-item 分块 4196（REVIEW_MANAGER，只展示）'],
    ['/api/edith/review/get_review_data_overview', '评价管理页上方四张待处理卡片（待处理差评、待互动好评、待处理负向晒单、待加精置顶晒单；空体 {}）；抓包 2026-10-09（评价管理页加载时发两次）'],
    ['/api/edith/review/seller/review_list_count_detail', '评价管理页快捷筛选的计数（体 {source: 0}，答好中差评、有图有文、已回复未回复的数量）；抓包 2026-10-09（评价管理页加载时发）'],
    ['/api/edith/review/v2/seller/show_note_manager', '评价管理「晒单笔记」标签的笔记列表（体 {source: 0, page, page_size, …筛选}，缺省 transform 即线上 snake_case，答 note_info_list 与 total，行带 sku_info、note_info、button_list）与行刷新（体 {source: 0, search_id_list: [id]}，置顶 / 精选之后页面用它重读这一行的按钮）：页面代码 ark-app-item 分块 4196（Bn @100637 列表、Kn @100747 行刷新、Kr @143922 取 noteInfoList[0].buttonList），只展示列表与按钮状态；置顶 topping/operator 与精选 selected/operator 是写，不登记；没有抓到实时请求（账号没有晒单笔记），用受保护的 probe 读第一次（2026-10-14）'],
    // 用户（只读；新建人群 POST crm/crowd、删除人群、新建运营计划 POST crm/activity、取消计划、新建与删除短信模板、短信试发、新建洞察、人群计算不登记）
    ['/api/edith/crm/user_crowd_asset_overview', '用户资产页各用户类型的人数卡片（体 {dtm, diff_length: 30}）；抓包 2026-10-08（app-promotion/user-assets 加载时发，前端 promotionark）'],
    ['/api/edith/crm/user_crowd_scene_detail', '用户资产页一个用户类型的趋势、场景、成交与支付卡片（体 {seller_user_type, dtm, date_period, ads_type, diff_length, rebuy_period?}）；抓包 2026-10-08（用户资产页加载时对每个类型都发）；页面代码 promotionark 分块 384 函数 aB'],
    ['/api/edith/crm/user_crowd_content_detail', '用户资产页的内容来源明细（体 {dtm, diff_length, seller_user_type, date_period, ads_type, selected_key, page_no, page_size, query_all}）；抓包 2026-10-08（用户资产页加载时发）'],
    ['/api/edith/display', '购物粉丝团页的「能否展示」检查（体 {create_source: ARK, type: EARLY_BIRD_ACTIVITY | EXCLUSIVE_DISCOUNT}，答 can_display）；抓包 2026-10-08（app-promotion/shopping-fan-group 加载时发）；页面代码 promotionark 分块 6212 只取 canDisplay 与提示语。同一模块的 earlybird/upsert 是写，不登记；【2026-10-13 审计】通用「能否展示」网关：页面只取 canDisplay 与 result.message；体的 type 取 EARLY_BIRD_ACTIVITY / EXCLUSIVE_DISCOUNT 之类，与同表的 earlybird/upsert（写）相邻、不登记'],
    ['/api/edith/v1/fans_group/benefit/display', '购物粉丝团页的权益与增长活动展示开关（请求体 {}）；抓包 2026-10-08（购物粉丝团页加载时发）'],
    // 店铺（themisark：店铺体检 / 举报用户 / 发货负反馈；只读。违规的标记已读 ark/violation/read_mark、申诉 violation/appeal、批量申诉 governance/traction/batch_appeal、确认处罚 violation/punish（名字像读，页面里是 CONFIRM_PUNISHMENT）、
    // 整改反馈 add/violation/record/advice、举报提交 gov/complaint/submit、解除拉黑 solution/block_user/cancel、导出 long_task/task/submit 不登记）
    ['/api/edith/ark/violation/check_grey_status', '店铺体检页的灰度检查（体 {scene: [...]}，答 greyStatus.<scene> 布尔值：showRiskviolation 决定页面是新版「店铺体检」标签页还是旧版违规列表，showViolationDetailactionStatus 等只影响详情抽屉）；抓包 2026-10-13（app-violation/violation-manage/list 加载时发 2 次）；页面代码 themisark index 分块（GrayHOCRiskViolation）、分块 8899 与 5138'],
    ['/api/edith/ark/violation/user_tag', '违规管理列表「违规原因」下拉的选项（体 {violationEntityType}，答 tags[{tagName, tagIds}]）；抓包 2026-10-13（违规管理页加载时发）；页面代码 themisark 分块 1342（函数 ts 只取 tags 做选项）'],
    ['/api/edith/ark/violation/list', '违规管理列表（体 {dataFlag: true, warnFlag: 0, pageNo, pageSize, readMark?, filterStatus?, …筛选}，答 dtos 与 counts）；抓包 2026-10-13（违规管理页加载时发 3 次：未读数 readMark 0、待处理数 filterStatus COMPOSITE、列表本身）；页面代码 themisark 分块 1342（fetchList、q、K）：readMark / filterStatus / warnFlag 都是筛选，标记已读是另一个接口 ark/violation/read_mark（不登记）'],
    ['/api/edith/governance/memt/health/check_detail', '店铺体检页顶部的店铺状态（无请求体，答 healthDetail：healthStatus、严重违规与高危预警的有无与个数）；抓包 2026-10-13（违规管理页加载时发）；页面代码 themisark 分块 5618（店铺体检头部组件）'],
    ['/api/edith/ark/violation/risk/list', '店铺体检（新版页面的「店铺体检」标签）的违规风险（体与违规列表同形 {dataFlag: true, warnFlag: 0, pageNo: 1, pageSize: 100}，答 dtos 与 counts）；抓包 2026-10-09（店铺体检页加载时发，只留了路径名）；页面代码 themisark 分块 5138（postRiskList）'],
    ['/api/edith/shop/score/item/quality/negative/badcase/list', '店铺体检（新版）的品质负反馈商品（体 {controlFlowSearch, negativePayPkgCntAsc, pageNo, pageSize, rectifySearch, timeWindowCode: "30"}，答 count 与 badCaseList）；抓包 2026-10-09（店铺体检页加载时发）；页面代码 themisark 分块 5138（postBadcaseList，一次问需整改、一次问控流）'],
    ['/api/edith/shop/score/logistics/negative/badcase/list', '店铺体检（新版）的发货物流负反馈商品（体 {controlFlowSearch, pageNo, pageSize, rectifySearch, shipLogisticsNegativeCountOrderField, showNeedSolve, timeWindowCode: 30}，答 count 与 badCaseList）；抓包 2026-10-09（店铺体检页加载时发）；页面代码 themisark 分块 5138（postBadcaseLogisticsList）'],
    ['/api/edith/product/query_seller_high_price_info', '店铺体检（新版）的高价商品提示（无请求体，答 sellerHighPriceInfo.highPriceItemNum）；抓包 2026-10-09（店铺体检页加载时发）；页面代码 themisark 分块 5138（postQuerySellerHighPriceInfo）；同一前缀下的商品写与其它读不因此放行'],
    ['/api/edith/violation/risk/advice', '店铺体检（新版）的经营建议（无请求体，答 stats[{tagCode, count, …}]）；抓包 2026-10-09（店铺体检页加载时发）；页面代码 themisark 分块 5138（postRiskAdvice，抽屉里的 risk/advice/detail 要点击才发，不登记）'],
    ['/api/edith/gov/complaint/scene', '举报用户页的举报场景与原因字典（体 {}，答 scenes[{scene, isLimit, complaintTag[]}]：isLimit 是该场景今日是否已达举报上限）；抓包 2026-10-13（app-violation/reporting-center 加载时发）；页面代码 themisark 分块 8981（CMOPLAINT_SCENE）。举报提交 gov/complaint/submit 不登记'],
    ['/api/edith/gov/complaint/query_list', '举报用户页的举报单列表（体 {status, complaintTag, pageSize, pageNo, complaintId?, likeTargetIds?, startCreateTime?, endCreateTime?}，答 dtos 与 total）；抓包 2026-10-13（举报用户页加载时发）；页面代码 themisark 分块 8807（fetchList）、8981（CMOPLAINT_LIST）'],
    ['/api/edith/get/shop/score/version', '发货负反馈页加载时问的店铺分版本（体 {}，答 sellerVersion；1 时页面提示发货物流负反馈将下线、改看店铺分页）；抓包 2026-10-13（deliver-goods-negative-feedback 加载时发）；页面代码 themisark 分块 7853（index）、index 分块（GrayHOCSellerScore）'],
    ['/api/edith/governance/memt/ship_overall_data', '发货负反馈页的「数据总览」（体 {timeWindowCode: 1 | 2}，答 overallData：统计周期、发货负反馈率、行业均值、负反馈与支付订单数、问题分布）；抓包 2026-10-13（发货负反馈页加载时发）；页面代码 themisark 分块 7853（DataOverviewCard：上一个自然周 = 1、上上个自然周 = 2）'],
    ['/api/edith/governance/memt/ship_improve_overall', '发货负反馈页「问题诊断」的优化总览（体 {timeWindowCode}，答 overallData：重点关注 / 建议关注商品数、已优化数、预测发货负反馈率）；抓包 2026-10-13（发货负反馈页加载时发）；页面代码 themisark 分块 7853（ItemDetail 函数 J）'],
    ['/api/edith/governance/memt/ship_item_list', '发货负反馈页「问题诊断」的商品列表（体 {timeWindowCode, suggestType: 1 重点关注 | 2 建议关注, pageNo, pageSize, sort: 1 降序 | 2 升序}，答 itemList 与 total）；抓包 2026-10-13（发货负反馈页加载时发 2 次）；页面代码 themisark 分块 7853（ItemDetail 函数 W）'],
    ['/api/edith/fulfilllment/encourage/listitem', '发货负反馈页的「可获得奖励商品」列表（平台拼写三个 l；线上体 {page_index, page_size, selected_date: "SEVEN_DAYS"}，页面代码写驼峰、由请求层转成 snake_case，答 itemInfos 与 total）；抓包 2026-10-13（发货负反馈页加载时发）；页面代码 themisark 分块 7853（函数 X）、1328（transform: true）'],
    // 买点洞察（/app-seller/product-demand-insight，前端 sellerark；路径没有 /api 前缀。只读：类目树、类目搜索、需求列表 / 详情 / 关联笔记 都是 GET 或下面三个 POST；「智能创作笔记」的 note/* 与建品不登记）
    ['/edith/api/seller/get_category_tree_for_buy_point', '买点洞察页的类目树（体 {category_id}，根是空串，答该类目的下一级）；抓包 2026-10-13（买点洞察页加载时发 3 次，逐级展开到叶子）；页面代码 sellerark 分块 782 模块 42611 CategorySelect 的 k()，只填充类目下拉'],
    ['/edith/api/seller/search_leaf_category_nodes_for_buy_point', '买点洞察页类目下拉里的类目搜索（体 {search_key}，答匹配的叶子类目与各自的路径）；页面代码 sellerark 分块 782 模块 42611 CategorySelect 的 filter-load 函数，只返回类目节点；没有抓到实时请求（要在下拉里输入搜索词），用受保护的 probe 读第一次'],
    ['/edith/api/seller/search_items_by_leaf_category', '买点洞察页「本店有 N 个在架商品」抽屉的商品列表（体 {leaf_category_id, page_no, page_size}，答 items 与 total）；页面代码 sellerark 分块 8527 ProductDrawer 与 5697 的商品选择抽屉都只用它列出本店在架商品供查看 / 选择；没有抓到实时请求（要点击抽屉），用受保护的 probe 读第一次'],
    // 商品素材（/app-item/material/management，itemark）：素材页自己的商品检索——「直播切片」页签与两个诊断计数之一；其余读取（search_item_v2、get_common_config、live/auth）是已登记的或 GET
    ['/api/edith/product/search_item_v3', '商品素材管理页的商品检索（体 {page_no, page_size, card_type: 13 直播切片, search_filter: {whole_keywords?, has_valid_live_replay?}, search_orders: [{sort_field, order}]}，答 items 与 total）；抓包 2026-10-13（app-item/material/management 加载时发两次：诊断计数与列表）；页面代码 itemark 分块 4059（模块 17767：DiagnosisList 取 total、fetchList 取 items，只展示）。写是同页的 edit_live_replay_switch / bind_live_replay，不登记'],
    // 商品素材：一个商品的详情读取（行操作打开抽屉时才发，加载时没有）；每个都只把答案放进抽屉展示。绑定与开关（bind_live_replay、edit_live_replay_switch）、
    // 关联与解绑精选笔记（batch_save_featured_note、batch_delete_featured_note）是写，不登记
    ['/api/edith/product/search_live_replay_list', '商品素材「直播切片」页签：一个商品可选的直播切片（体 {itemId, replayTypes: [1, 2], startDate?, endDate?}，camelCase，transform:false；答 liveReplayList）；页面代码 itemark 分块 4059（LivePlayBackSelect 的 F()：选「设置切片」抽屉打开与日期筛选变化时发，只填抽屉列表）；没有抓到实时请求（要点击行操作）'],
    ['/api/edith/product/get_featured_notes_by_item_id', '一个商品当前关联的精选笔记（体 {item_id}，transform:true 即线上 snake_case，答 note_list）：商品素材「精选笔记」页签与商品管理「设置精选笔记」抽屉右侧「已关联的笔记」共用；抽屉打开时发，只展示，失败时页面回退空列表；页面代码 itemark 分块 3922（NoteRelateDrawer，模块 45673），没有抓到实时请求（要点击行操作）'],
    ['/api/edith/product/search_note', '精选笔记抽屉的候选笔记库（体 {item_id, note_type: 1 商品笔记 | 2 晒单笔记 | 3 普通笔记, search_orders?}，transform:true 即线上 snake_case，答 note_list 与 total）：商品素材页与商品管理「设置精选笔记」抽屉共用；抽屉打开与切换类型 / 排序时发，只展示；页面代码 itemark 分块 3922（NoteRelateDrawer，模块 45673），没有抓到实时请求'],
    // 店铺装修（/app-barley/store-decoration，ark-app-barley）：页面容器与「设置商品分类」页签的读取。AI 生成（classification/ai/button、ai/close/generate）、草稿（classfication/init_draft、commit_draft）、
    // 分类的增删改与清空（classification/modify、classification_info/add|del|move、classification_items/clear）都是写，不登记；页面在「设置商品分类」页签没有分类、可售商品 ≥ 6 时会自己发 ai/button {enable: true}，所以不点击页签
    ['/edith/api/seller/pc/seller_tab_infos/get', '店铺装修页两个页签的状态（无请求体的 POST，答 storeNewUserCouponStatus 与 productCategoryStatus）；抓包 2026-10-13（app-barley/store-decoration 加载时发）；页面代码 ark-app-barley 分块 5538（模块 54898 的 Index.setup 只把两个状态写进 ref，决定页签标签与默认页签）'],
    ['/edith/api/seller/pc/on_shelf_item_info/get', '店铺装修「设置商品分类」页签：在售商品数（体 {}，答 on_shelf_item_cnt，页面用 6 - 它算还差几件）；页面代码 ark-app-barley 分块 5538（模块 54898 的 Index 组件挂载时发，只算差额），没有抓到实时请求（默认页签是新人券）'],
    ['/edith/api/seller/pc/classification_info/tips', '店铺装修「设置商品分类」页签的提示信息（体 {need_series_data_migration_info, need_seller_buyable_info, need_show2c_limit_goods_count_info, edit_status}，答 result、ai_status、has_classification、seller_buyable_info…）；页面代码 ark-app-barley 分块 5538（Index 挂载时发，AI 生成中每隔一会儿再发一次当状态轮询，只读状态）；没有抓到实时请求'],
    ['/edith/api/seller/pc/classification_infos/get', '店铺装修「设置商品分类」页签的分类树（体 {edit_status, item_page_param: {page_no, page_size}}，答 result、ai_status、preview_link、classification_infos）；页面代码 ark-app-barley 分块 5538（Index 与 Detail 的加载函数，非编辑模式不先发 init_draft），没有抓到实时请求'],
    // 搜索运营（只读；noteark 的 /app-note/hot-word/v2。同一前端里 keyword/list_by_item 属别的页面「商品笔记推荐」、goods-note/topic/create 是创建话题、search-note/* 属「搜索词发笔记」页，都不登记）
    ['/api/edith/keyword/list/v2', '搜索运营页的热词列表（体 {pageSource: 5, firstCategoryId, secondCategoryIdList, onlyRelatedItemOwn, queryGroup, pageNo, pageSize, sortOrders, keywordCrowd?, keywordIntentGroup?}，答 data.dataList 与 total）；抓包 2026-10-13（app-note/hot-word/v2 加载时发）；页面代码 noteark index 模块 38134（getApiPayload）与 71800，只展示'],
    ['/api/edith/keyword/filter', '搜索运营页「搜索人群」「搜索词类型」两个筛选的字典（空体 {}，答 data.filterMap.KEYWORD_CROWD / KEYWORD_INTENT_GROUP）；抓包 2026-10-13（搜索运营页加载时发）；页面代码 noteark 分块 8970 onBeforeMount'],
    ['/api/edith/keyword/get_seller_note_data', '搜索运营页顶部「近7日笔记搜索曝光」等六个数字与说明（空体 {}，答 data.data 与 data.slogan）；抓包 2026-10-13（搜索运营页加载时发）；页面代码 noteark 分块 8970 组件 Title'],
    ['/api/edith/kairos/get_seller_first_cateinfo', '搜索运营页「商品类目」的一级类目（空体 {}，答 data.categoryList）；抓包 2026-10-13（搜索运营页加载时发）；页面代码 noteark 分块 8970 组件 CategoryTag'],
    ['/api/edith/category/cascader_find_category', '类目级联选择器的下一级类目，两个前端各问一种体：搜索运营（noteark）悬停一级类目时取二级类目（体 {categoryBizTypes: [1], parentCategoryId}，答 data.categories；页面代码 noteark 分块 8970 的 CategoryTag mouseenter，用受保护的 probe 读过）；商品机会（itemark）类目级联（体 {level, categoryBizTypes: [1], parentCategoryId?}，transform:false，答 categories；抓包 2026-10-13，中心页加载时发三次；页面代码 itemark index 模块 24472）；发布商品等页同样用它。一个前端的体签成另一个前端的档案会被签成 itemark（XYS），命令都显式给 app'],
    ['/api/edith/keyword/note/list', '搜索运营页热词详情抽屉「笔记灵感」的笔记列表（体 {keywordId, noteQueryGroup, isOnlyCurSeller, pageSize, pageNo}，答 data.dataList 与 total，行是第三方笔记）；页面代码 noteark 分块 8970 组件 RelatedNote，抽屉打开时发，只展示；没有抓到实时请求（要点击行操作），用受保护的 probe 读第一次'],
    ['/api/edith/keyword/item/list', '搜索运营页热词详情抽屉「热门商品」的商品列表（体 {keywordId, itemQueryGroup, sortOrders, pageSize, pageNo}，答 data.dataList 与 total）；页面代码 noteark 分块 8970 组件 RelatedItem，抽屉打开时发，只展示（「发布笔记」按钮是跳转）；没有抓到实时请求（要点击行操作），用受保护的 probe 读第一次'],
    // 商品机会（只读；/app-item/opportunity/center，前端 itemark；收藏 favorite / unfavorite、关联商品 batch_relate、奖励 activity_reward_item、商机详情 detail / hottrenddetail / hotitemdetail 与发布笔记的各接口不登记）
    ['/api/edith/itemopportunity/newhitgray', '商品机会页的灰度与榜单顺序（体 {}，答 fullOpenNewOpportunity、hit、rankOrder、defaultRecommendEnabled、visibleRankOrder、disabledOpportunityTypes）；抓包 2026-10-13（app-item/opportunity/center 加载时发）；页面代码 itemark 分块 4152（模块 77418 eM，答案只用来决定新旧版与榜单顺序）'],
    ['/api/edith/itemopportunity/list', '商品机会的商机列表（页面代码体 {source, type, keyword?, categoryIds?, tags?, onlyCanRelate?, hasFavorite?, pageNo, pageSize, sortOrders:[{field, sortOrder}]}，transform:true，线上蛇形）；抓包 2026-10-13（中心页加载时由外壳预取两次：type 4 与 5、source 5）；页面代码 itemark index 模块 11265、分块 4152 eT / eG（旧版列表）与分块 343（我的收藏：source 3、hasFavorite true）。收藏与取消收藏是 favorite / unfavorite，不登记'],
    ['/api/edith/itemopportunity/hottrendlist', '商品机会新版的「热门趋势」榜（体 {pageNo, pageSize, sortType, keywords?, isRecommend?, onlyHasRelativeItem, categoryType, categoryId1?, categoryId2?}，transform:false，线上驼峰，答 total 与 dataList）；抓包 2026-10-13（中心页加载时发一次）；页面代码 itemark 分块 4152（模块 77418 eN，列表只展示）'],
    ['/api/edith/itemopportunity/hotitemlist', '商品机会新版的「热门款」榜（体 {pageNo, pageSize, sortType, categoryType, categoryId1..5?, categoryId?, keywords?, onlyHasRelativeItem}，transform:false，答 total 与 dataList）；页面代码 itemark 分块 4152（模块 77418 ew，切到「热门款」标签时发，卡片只展示），没有抓到实时请求（要点击标签），用受保护的 probe 读第一次'],
    ['/api/edith/itemopportunity/category', '商品机会「热门趋势」类目筛选的一级类目（体 {}，答 category:[{category1:{categoryId, categoryName}, category2?}]）；抓包 2026-10-13（中心页加载时发）；页面代码 itemark 分块 4152（模块 77418 S，级联选择器的 init-load）'],
    ['/api/edith/itemopportunity/checkrelativeitem', '商品机会页的「店铺是否有同款」检查（体 {}，答 hasHotTrendRelativeItem、hasHotItemRelativeItem，决定「只看店铺有同款」复选框是否出现）；抓包 2026-10-13（中心页加载时发）；页面代码 itemark 分块 4152（模块 77418 setup 里的立即执行函数，无用户动作即发，答案只赋给一个变量）'],
    ['/api/edith/itemopportunity/activity_basic_config', '商品机会页顶部「榜单竞赛」横幅的活动配置（体 {}，答 themeList、activity.isEntryVisible / inProgress / bannerImage、theme）；抓包 2026-10-13（中心页加载时发两次）；页面代码 itemark 分块 4152（RankCompeteBanner，只展示）与分块 2884（榜单竞赛页）。奖励申领 activity_reward_item、报名不登记'],
    ['/api/edith/itemopportunity/registered/listv2', '「我的商机 / 我的报名」的已报名商品列表（页面代码体 {searchType, itemName?, opportunityIds?, categoryIds?, trafficWeightingState?, onlyExpireSoon, pageNo, pageSize, toImproveTaskType?}，transform:true，线上蛇形，答 dataList 与 total）；页面代码 itemark 分块 343（模块 87779 eh，路由 opportunity/mine，菜单 Opportunity_Center 的子页，进入即发、表格只展示），没有抓到实时请求，用受保护的 probe 读第一次'],
    // 商品 · 精选笔记（商品管理列表「设置精选笔记」抽屉；写是 batch_save_featured_note、product/batch_delete_featured_note，讲解笔记的 relate_note_to_item 也是写，都不登记）
    // 买手合作 (ark-distribution, /app-distribution/*): the page asks some routes under /api/edith/ and others under /app_api/edith/ (same host, its own gateway prefix); each is registered with the base path the page uses
    ['/api/edith/guide/open/sample/query_goods_list', '商品合作页「建议设置先买后退的商品」提示条（体 {limit, page}，页面只取 total）；抓包 2026-10-13（app-distribution/create-promotion 加载时发）；页面代码 ark-distribution index 模块 53373 的 BuyAfterReturnGuide（u()，挂载时调用，只设提示条）。同一页的 sample_order/audit、suspend/audit、release-order 是写，不登记'],
    ['/app_api/edith/distribution/recommend/distributionrate', '推荐佣金率与建议拿样门槛（无请求体的 POST，答 recommendedDistributionRate、recommendSampleThresholdNum）；买手合作四页的外壳（AppLayout）挂载时发，只写进 store；抓包 2026-10-13（四页都有）；页面代码 ark-distribution index 模块 57301 @1059966'],
    ['/app_api/edith/distribution/commoncheck/byuser', '灰度开关查询（体 {check_names: [8 个名字]}，答 data.{defaultNotNeedReturn, commissionRate, guideSampleSwitch, openSampleSwitch, similarBuyer, kRecruitment, findBuyerAgentGray, tBrandActivitySpec}）；买手合作四页的外壳挂载时发，只写进 store；抓包 2026-10-13（四页都有，体键 check_names）；页面代码 ark-distribution index 模块 57301 @1060473'],
    ['/app_api/edith/distribution/selection-center/get_role_permission', '卖家的菜单权限码（无请求体的 POST，答 sellerPermissionCodes）；买手合作四页的外壳在 dracoInfo.seller.hasPermission 时发，只写进 store；抓包 2026-10-13（四页都有）；页面代码 ark-distribution index 模块 57301 @1456755（MENU_PERMISSIONS）'],
    ['/app_api/edith/get/shop/plan', '店铺的通用分销计划（体 {}，答 planInfo：状态、佣金率、拿样方式、计划 ID）；商品合作页加载时发两次；抓包 2026-10-13（app-distribution/create-promotion）；页面代码 ark-distribution index 模块 53373 函数 eX（只读取并显示；新建是 buyer/ark/plans/shop_common_plan/create，不登记）；【2026-10-13 审计】服务端是否「无计划则建」没能确认（页面代码只读 planInfo，创建是另一路径 buyer/ark/plans/shop_common_plan/create）；只能靠一次「无计划账号」的真实读对照'],
    ['/app_api/edith/buyer/ark/get/cooperation/data', '商品合作页「分销合作数据」卡片（体 {data_type: 1 昨日 | 2 近7天 | 3 近1个月, plan_type: [1, 2], scene: ARK_ALLIANCE}，答 liveCooperationInfos）；抓包 2026-10-13（create-promotion 加载时发，体键 data_type / plan_type / scene）；页面代码 ark-distribution index 模块 71782 的 Overview（@1851948，只展示）'],
    ['/app_api/edith/distribution/distributor-square/selected-relationship', '买手广场「精选关系」模块（体 {}，scene 缺省不发，答 buyerPackResult，一段 JSON 文本）；抓包 2026-10-13（app-distribution/live-broadcast/kol 加载时发）；页面代码 ark-distribution index @1935358（只展示精选买手；曝光上报是别的接口，不登记）；【2026-10-13 审计】服务端是否记曝光没能确认（曝光上报由页面另发 distributor-square/report/exposure，不登记）'],
    ['/app_api/edith/distribution/invite/invitations/v2/query/new_invitation_num', '买手广场外壳的「新邀约数」角标（体 {recently_visit_time: 毫秒时间戳}，答 newInvitationNum，只写进 store）；抓包 2026-10-13（live-broadcast/kol 加载时发）；页面代码 ark-distribution index 模块 57301 @1458207（getInvitationNoticeData，recentlyVisitTime 只从 localStorage 读、此包里没有写入点）'],
    ['/app_api/edith/distribution/distributor-square/live/buyers', '买手广场的买手列表（体 {page_size, query_param: {page, limit, sort?, asc?, seed}, nick_name?}，答买手行与总数）；抓包 2026-10-13（live-broadcast/kol 加载时发，体键 page_size / query_param）；页面代码 ark-distribution index @957998（D()，校验参数后查询并显示；行是第三方个人，默认不输出）。邀约、加购物车、联系方式授权不是它'],
    ['/app_api/edith/distribution/buyer-square/query/hight-value-matching/v2', '买手广场的「高价值匹配」买手（体 {}，答 newHighValueData）；抓包 2026-10-13（live-broadcast/kol 加载时发）；页面代码 ark-distribution index @963119（V()，只放进列表状态）。同一功能的上报 report/high-value-matching-filter 不登记；【2026-10-13 审计】服务端副作用没能确认（页面只放进列表状态；同功能的上报 report/high-value-matching-filter 不登记）'],
    // 买手合作 · 定向计划（商品合作页 type=direct 与 /app-distribution/plan/create；同一页的写 create_group_with_plan、update_group、batch_create_plan、batch_update_plan、batch-create-coupons、operate/coupon、carriage_insurance/enable|disable、save_seller_view_to_expire_group、coupon_template/upsert|delete 不登记，写在 src/write-guard.mjs）；页面代码 ark-distribution index.146d73ee.js（应用 1.10.67，1.10.69 逐项相同），没有抓到实时请求，用受保护的 probe 读第一次（2026-10-16）
    ['/app_api/edith/distribution/plans/query_plan_list', '定向计划组里的商品行（体 {group_id, page, limit, plan_type: 3, item_id?}，答 total 与 plan_infos[{item_info, plan_id, seller_point, coupons, rate, target_id, lock_status, item_has_contract, target_type, percent_rate}]；rate 是基点、percent_rate 是一位小数的百分数文本）；页面代码 index @233096（编辑 / 查看 / 复制计划的页面加载时发，@232901）；只展示。商品名、口播亮点是商家自己的，命令默认不输出'],
    ['/app_api/edith/buyer/ark/plans/query_seller_item_list', '创建 / 编辑定向计划「添加商品」弹窗的商品列表（体 {key_word, page, limit, param: {distributor_ids, start_time, end_time, plan_type: 3, group_id?}, buyable?, channel?}，答 total 与 item_infos[{item_id, name, image, price_min, price_max, stock, channel_item, carriage_insurance, buyable, validate_info{validate_mode, short_msgs, long_msgs, ban_validator_id}}]）；是否可选（validate_mode 2 不可选）由服务端按买手与推广时间算；页面代码 index @124184（弹窗挂载时发，@124079），只展示'],
    ['/api/edith/distributors/list', '定向计划的买手信息（体 {user_ids: […]}，答一个数组 [{user_id, nick_name, avatar, fan_cnt}]）；页面代码 index @122681（买手标签条在买手列表变化时发，@179821），只展示。答案是第三方个人（昵称、头像、粉丝数）：命令只数、不打印，--raw 才给'],
    ['/api/edith/distributor/search', '「添加买手」弹窗的买手搜索（体 {query: "昵称或小红书ID，多个用换行隔开"}，答一个数组 [{user_id, nick_name, avatar, fan_cnt}]；查无或没有买手带货权限答错误码 50070001）；页面代码 index @122820（搜索按钮，@122734），只展示，不邀请、不通知。答案是第三方个人：命令只数、不打印，--raw 才给'],
    // 商品补充读（itemark；商品管理列表的规格视图、页面加载时的店铺级读取、按类目的发布规则）。同一前缀下的写（batch_*、create_* / update_* / delete_*、publish_async_operate）与导出不登记
    ['/api/edith/product/search_sku', '商品管理列表「规格视图」的 SKU 列表（体 camelCase、transform:false：{pageNo, pageSize, searchOrder, searchFilter: {cardType, isChannel, …}, searchSkuDetailOption: {withSkuDetail, …}}，答 data.{total, skus, skuIds}）；页面代码 itemark 分块 480 模块 61747 goodTable 的 fetchList（切到规格视图与翻页、筛选、排序时发，只填表格）；同一路径也由优惠券详情抽屉读（体 searchFilter.itemIds），抓包 2026-09-29（app-promotion/promotion-tools/coupon/home，体键 searchFilter / searchSkuDetailOption）。不是库存管理的 product/stock/search_sku'],
    ['/api/edith/product/get_logistics_info', '商品管理页的物流方案列表（无请求体的 POST，答 logisticsInfos[{planId, planInfoName, logisticsName, logisticsDeclarationMode, planType, legal, logisticsMode, buyAgent}]）；抓包 2026-09-28（app-item/list/shelf 加载时发，体为空）；页面代码 itemark 分块 9403 模块 83371（列表公共状态，只填物流模板下拉）'],
    ['/api/edith/product/get_delivery_time_rule', '商品管理页的发货时效特殊日期配置（体 {paramList: [{}]}，答 data[0].specialDeliveryRuleConfig：showSpecialDateDelayDelivery、canSetSpecialDateDelayDeliveryStartTime / EndTime）；抓包 2026-09-28（商品管理页加载时发）；页面代码 itemark 分块 9403 模块 83371，只算「现在是否在特殊日期延迟发货的可设置时段内」。物流弹窗读的 get_delivery_time_rules（复数，体 {logisticsPlanId, itemIds, skuIds}）是另一个接口，不登记'],
    ['/api/edith/product/get_item_list_resource_card', '商品管理页顶部的资源位卡片（体 {source: 1}，答 itemListResourceCards[{card, cardTitle, cardContent, jumpText, jumpLink}]）；抓包 2026-09-28（商品管理页加载时发，体键 source）；页面代码 itemark 分块 9403 模块 83371 与 index 模块 8883，只展示卡片'],
    // 商品 · 发布助手 / 渠道商品表单的渲染读（itemark；写是 batch_create_item、batch_update_item、sync_channel_info、batch_delete_sku、publish_async_operate，都不登记）
    ['/api/edith/product/publish_render', '发布助手 / 渠道商品创建与编辑表单加载时的渲染读（体 {data: "<JSON 文本>"}，JSON 是 {publishType, sourceType, isChannelCreate?, itemId | draftId, similarItem?}，答 data 也是一段 JSON 文本：{errors?, seller, product{productDetail{item, skuList}, productTitle, …}, brand, category, fulfillmentInfo, price, stock, …}，页面自己 JSON.parse）；页面代码 itemark 分块 8091 getRenderData @910800（封装 @1468297，transform:false），渠道商品创建页 /app-item/good/channel/create?originItemId= 打开时发一次（从列表打开时由打开方预取并交给新标签页），编辑页发两次（渠道商品自己的与主商品的）；这个页面加载读没有已知副作用（页面每次开表单都发，不建草稿）；命令只发 {publishType: 2, sourceType: 1, [isChannelCreate: true,] itemId}，答案按字段严格读：商品标题与导购短标题是卖家自己的文字，显示给操作者（`channel-items --item-id`，同 `items`）、不入库，图片 / 描述不输出'],
    ['/api/edith/product/get_product_publish_rule', '按类目读发布规则（体 {categoryId}，transform:false，答 priceRule.{minPrice, maxPrice}（分）与 propertyRule.maxSalePropertySize）；页面代码 itemark 分块 832 模块 48723（改价弹窗为 SKU 的类目各读一次，只用来校验售价区间）与旧版 ark-app-item main 发布表单的 getProductPublishRule（只设价格与规格数上限）；没有抓到实时请求，用受保护的 probe 读第一次（2026-10-13）'],
    ['/api/edith/product/seller_item_count', '商品管理页加载时问的商品总数（体 {}，答 data.total，自营与渠道商品合计；页面只比较 total > 0 作 sellerHasItem）；抓包 2026-09-28（app-item/list/shelf 加载时发，体为空对象）；页面代码 itemark 分块 9403 模块 83371；与商品列表的非渠道 + 渠道总数对账过（VALIDATION §十七）'],
    // 履约保障与配置（S2；订单前端 fulfillmentorderark 的现货激励页 /app-fulfillment-order/order/incentive 与订单页的灰度查询；写是 fulfilllment/encourage/updateitem（批量设置发货时效）、fulfillment-data/set_sku_delivery_time、freight_insurance/switch、fake_one_compensate_four 的 SET、fast_refund/set_fast_refund，都不登记）
    ['/api/edith/fulfilllment/encourage/statistics', '现货激励页顶部的权益说明卡（无请求体的 POST，线上蛇形键答 title、guide_text、rules_link、preview_image_url、rights[]，并带 show_sku_view 决定列表默认看商品还是规格视图）；页面代码 fulfillmentorderark 分块 6937 模块 41536（函数 y，TopMind 与 index 加载时调用，只展示）；平台拼写三个 l；实机读 2026-10-13（页面与 HTTP 逐项相同）'],
    ['/api/edith/fulfilllment/encourage/shipinfo', '现货激励页「发货表现」卡片组（体 {selected_date?}：页面首次不带、之后带答案里的 selected_date，线上蛇形；答 title、sub_title、all_date[]、selected_date、data[]）；页面代码 fulfillmentorderark 分块 6937 模块 41536（CenterSection 的 o()，挂载时与 selleraward 一起发）；实机读 2026-10-13（SEVEN_DAYS 与 THIRTY_DAYS，答案回显所问窗口）'],
    ['/api/edith/fulfilllment/encourage/selleraward', '现货激励页「累计奖励」卡（体 {}，答 title、text、rewards_list[]）；页面代码 fulfillmentorderark 分块 6937 模块 41536（CenterSection 的 o()，挂载时发）；实机读 2026-10-13'],
    ['/api/edith/fulfilllment/encourage/itemaward', '现货激励页「累计奖励」弹窗的商品奖励明细（体 {page_index, page_size, start_time, end_time: 毫秒}，答在第二层 data 里：{data: {total, spot_ship_total, today_or24_h_ship_total, item_infos[]}}）；页面代码 fulfillmentorderark 分块 6937 模块 41536（DetailModal 的 fetchList，打开弹窗时发，只展示）；实机读 2026-10-13（账号没有奖励行：item_infos 为空）'],
    ['/api/edith/fulfilllment/encourage/listsku', '现货激励页「规格视图」的可优化规格列表（体 {page_index, page_size, selected_date: "SEVEN_DAYS"}，页面减 1 作页码；答在第二层 data 里：{data: {sku_infos[], total}}）；页面代码 fulfillmentorderark 分块 6937 模块 41536（GoodsList 的 y，与 listitem 二选一，由 statistics 的 show_sku_view 决定）；实机读 2026-10-13（SEVEN_DAYS 与 THIRTY_DAYS，总数随窗口变）'],
    ['/api/edith/fulfillment/gray_seller_config', '订单页的灰度配置（无请求体的 POST，答 {graySellerConfig: {开关: boolean…}}，键是驼峰）；抓包 2026-09-28、2026-09-29（订单管理、发货异常页加载时发）；页面代码 fulfillmentorderark index 的 GRAY_SELLER_CONFIG 包装（只取开关值）；实机读 2026-10-13'],
    ['/api/edith/fulfillment/seller_gray', '订单页的卖家灰度命中表（无请求体的 POST，答 {result, gray_results: [{gray_key, hit}]}）；抓包 2026-09-28、2026-09-29（订单管理、发货异常页加载时发）；页面代码 fulfillmentorderark 分块 1740 模块 35435（e.esFallback = hit 的读取，只取命中值）；实机读 2026-10-13'],
    ['/api/edith/fulfillment/delivery/revamp/gray', '发货中心改版的灰度（无请求体的 POST，答 {hit_gray}；页面把结果缓存到 localStorage fulfillmentCanaryVersion）；抓包 2026-09-28 起订单侧每页加载时发；页面代码 fulfillmentorderark index 模块 32782（useDeliveryRevampGray）；实机读 2026-10-13'],
    ['/api/edith/after-sales/get_unshipped_aftersale/v1', '发货前读订单上「未发货售后申请中」的售后单（页面体 {packageId, afterSaleTypes: [4, 5], afterSaleStatusList: [0, 1]}，transform 缺省为真，线上蛇形 {package_id, after_sale_types, after_sale_status_list}；答 after_sales 列表）：「发货」前与「订单改价」校验各读一次，页面只用它决定要不要弹「订单中包含未发货售后申请中商品，发货成功将拒绝退款申请」确认框，不改任何东西；页面代码 fulfillmentorderark index 模块 41316 的 D（GET_UNSHIPPED_AFTERSALE，API 表模块 22448）、模块 61426 的 checkAfterSale 与分块 5471 模块 16770 的 toDelivery；没有抓到实时请求，用受保护的 probe 读过（2026-10-13，带订单包装器的 bill-type: xhs）：答 {code: 0, success: true, msg: 成功, data: {after_sales: []}}（订单没有待处理的申请，带与不带 bill-type 逐项相同；行结构没见过），缺 package_id 时平台答 code -1「required param check: package_id」，证实线上键是蛇形的 package_id'],
    ['/api/edith/fulfillment/delivery/tab/route', '「发货」按钮在灰度命中时问的默认发货页签（页面体 {orderId}，transform:true，线上 {order_id}；答 defaultTab：ONLINE_ORDER / PRINT_BILL / SELF_DELIVERY）：页面只用它决定在新标签打开哪个发货中心页，不改任何东西；页面代码 fulfillmentorderark 分块 5471 模块 33673（postTabRoute）与模块 16770 的 toDelivery；没有抓到实时请求，用受保护的 probe 读过（2026-10-13，带 bill-type: xhs）：答 {code: 0, success: true, data: {default_tab: "ONLINE_ORDER"}}（线上键是蛇形的 default_tab；带与不带 bill-type 逐项相同）'],
    // 售后补充读（fulfillmentaftersaleark；S1 包）：灰度开关、协商与拒绝抽屉的读、运费报销弹窗的详情。审核 / 拒绝 / 协商创建与修改 / 拦截 / 举证提交 / 运费报销同意修改拒绝 / 助手策略的新建修改启停都是写，不登记
    ['/api/edith/after-sales/gray/config/get_by_scene_keys', '售后各页的灰度开关（体 {scene_keys: [键…]}，答 configs{键: 0|1}）；抓包 2026-09-29（售后工作台与售后详情加载时发，4 与 6 次，只留了体键名 scene_keys）；页面代码 fulfillmentaftersaleark index 模块 43689 getGrayConfig（每页只发自己用到的几个键，只存进 sceneGray 决定功能显不显示）'],
    ['/api/edith/after-sales/return_seller_reject_guidance/list', '售后详情「拒绝引导」抽屉的拒绝原因与引导（页面代码体 {afterSaleId, afterSaleType}，transform:true，线上蛇形；答列表，行有 rejectReasonId / rejectReasonName / promptText / promptType / recommendedNegotiateSceneTypes）；页面代码 fulfillmentaftersaleark 分块 43（RefuseDrawer：抽屉打开时 watchEffect 发，只展示）；没有抓到实时请求（要点击「拒绝」类按钮），用受保护的 probe 读第一次（2026-10-13）'],
    ['/api/edith/after-sales/seller/reject/recommend/solution', '售后详情「拒绝建议」抽屉的推荐方案（页面代码体 {afterSaleId}，transform:true、showError:false；答 title / recommendSolutionList / ddlTime / sellerOperation）；页面代码 fulfillmentaftersaleark 分块 43（openRejectRecommendDrawer：点 *_REJECT_RECOMMEND 按钮时发，有推荐方案才开抽屉，没有就进拒绝弹窗；拒绝本身是 audit_with_dialog，不登记）；没有抓到实时请求，用受保护的 probe 读第一次（2026-10-13）'],
    ['/api/edith/after-sales/ark_return_reasons', '协商抽屉里「售后原因」下拉的字典（页面代码体 {returnsId, packageId, returnTypes: [类型], cargoStatus}，transform:true，答 reasons[]，页面再按 receivedNeededV2 过滤）；页面代码 fulfillmentaftersaleark 分块 970（协商抽屉的 store：returnsId、packageId、类型或货物状态变化时发，并缓存）；没有抓到实时请求，用受保护的 probe 读第一次（2026-10-13）。提交协商是 create_negotiate / update_negotiate，不登记'],
    ['/api/edith/promiss/express/detail', '运费报销弹窗加载时读的报销申请详情（页面代码体 {includeOperationLogs: false, includeProofPhotos: true, returnsId}，transform:true，答 success 与 detailInfo：topNotice、negotiationConfig、凭证等）；页面代码 fulfillmentaftersaleark 分块 194 模块 88388（useRequest immediate：弹窗打开即发，只展示）；没有抓到实时请求，用受保护的 probe 读第一次（2026-10-13）。同弹窗的 promiss/express/agree、modify、reject 是写，不登记'],
    // 运费宝页（S6；第四个订单前端 fulfillmentserviceark 的 /app-order/freightService）：页面加载与点击时的读取里只有这一个 POST；开通 / 关闭（freight_insurance/switch）、商品维度开关（fulfillment-data/item/switch）、升级年框（upgrade_annual_frame）、坏损包赔开关（set_seller_damage_compensate）、假一赔四开关（fake_one_compensate_four 的 POST）与协议签署（POST /edith/api/seller）都是写，不登记
    ['/api/edith/fulfillment-data/list_seller_operation_log', '运费宝页「操作日志」弹窗的列表（页面代码体 {pageNum, pageSize, sellerId}，transform:true，线上蛇形 {page_num, page_size, seller_id}；extractData:false，答 {code, success, msg, total, data: [{id, porch_user_name, operation_time, operation_type, operation_content}]}，total 在外层）；页面代码 fulfillmentserviceark index 模块 95625 listSellerOperationLog 与分块 638 模块 39959（FreightOperationLog.fetchLogs：打开弹窗与翻页时发，只展示）；没有抓到实时请求（要点击「操作日志」），用受保护的 probe 读第一次（2026-10-13）'],
    // 激励中心 / 店铺工具（S7；前端 sellerark 的 /app-seller/incentive-center 与 /app-seller/shop-tools，不在千帆菜单里，2026-10-13 抓包）。不登记：领取 incentive/claim_activity_traffic_card、
    // 保存默认领用账号 incentive/save_default_reward_acount（页面在选了账号、或读到默认账号时自动发）、博主合作页的 solar/*（另一个主机 pgy.xiaohongshu.com，含 ark-login 与充值下单）。
    // 体都由命令发送前钉死（READ_POSTS 不约束体）：list_cards / list_reward_accounts / get_code_mapping / get_common_tools 是没有请求体的 POST，get_effect 的体只有 range_day，list_tasks 的体只有 channel
    ['/api/edith/seller/incentive/list_cards', '激励中心「流量卡」区（无请求体的 POST，transform:true；答 totalUnusedCount 与 cards[{cardType, unusedCount, cardLogoUrl, totalUnusedQuota}]，cardType 1 直播 / 2 笔记）；抓包 2026-10-13（app-seller/incentive-center 加载时发，体键为空）；页面代码 sellerark 分块 8371 模块 67054（FlowCardSection onMounted，只展示；「去使用」是页面跳转）。领取是 incentive/claim_activity_traffic_card，不登记'],
    ['/api/edith/seller/incentive/get_effect', '激励中心「激励效果」（体 {range_day: "1d" | "7d" | "30d"}，页面代码写 {rangeDay}、transform:true；答 effect.{startTime, endTime, metricList[{cardType, usedCardCount, extraExposure, extraVisitUser, extraGmv}]}）；抓包 2026-10-13（激励中心加载时发，体键 range_day）；页面代码 sellerark 分块 8371 模块 67054（IncentiveStats：加载与切换「近1日 / 近7日 / 近30日」时发，只展示）'],
    ['/api/edith/seller/incentive/list_reward_accounts', '激励中心「领用账号」下拉（无请求体的 POST；答 accounts[{name, cUserId}] 与 defaultCUserId，是领用流量卡的账号，默认不输出）；抓包 2026-10-13（激励中心加载时发，体键为空）；页面代码 sellerark 分块 8371 模块 67054（ActivitySection onMounted，只填下拉；选账号的 watch 另发 incentive/save_default_reward_acount，是写，不登记）'],
    ['/api/edith/seller/incentive/list_tasks', '激励中心「激励活动」任务卡（体 {channel: "pc"}；答 cards[{scene, title, taskCoverUrl, activityBrief, activityStartTime, activityEndTime, maxRewardQuota, claimedRewardQuota, claimableLiveCardCount, claimableNoteCardCount, claimableCardCount, actionInfo[{label, variant, action, target}]}]）；抓包 2026-10-13（激励中心加载时发，体键 channel）；页面代码 sellerark 分块 8371 模块 67054 index（onMounted 与领取成功后重读，只展示；卡片按钮 action: "claim" 才是 claim_activity_traffic_card，不登记）'],
    ['/edith/api/seller/qualification/get_code_mapping', '资质编码映射（无请求体的 POST，transform:true；答 codeMapping{码: {qualificationCode, qualificationName}}）：sellerark 外壳 AppLayout 加载时发，只存进资质表单用的 store；抓包 2026-10-13（激励中心、店铺工具加载时发，博主合作页的抓包里没有）；页面代码 sellerark 分块 1957 模块 29396'],
    ['/edith/api/seller/shop_info/get_common_tools', '店铺工具页（灰度命中的新版）与店铺信息页的工具卡片（无请求体的 POST，transform:true；答 commonTools[{cardCode, cardName, cardDesc, cardIcon, cardLink, isShow}]）；抓包 2026-10-13（app-seller/shop-tools 加载时发，体键为空）；页面代码 sellerark 分块 4633 模块 47718（接口函数）、分块 8724 模块 37115（店铺工具页 onMounted，只展示卡片；点卡片是 window.open）与分块 5480 模块 13543（店铺信息页）'],
    // 售后申诉（fulfillmentaftersaleark；W16 包）：申诉抽屉的两个读。提交申诉 governance/traction/batch_appeal 是写（登记在 write-guard），不在这里
    ['/api/edith/governance/traction/query_dutys', '售后详情「售后申诉」抽屉的责任列表（页面体 {entityId: 售后单号, orderId: 包裹号}，transform:false 即线上驼峰；答 dutyDtos[]：bizId、status、tagReason、appealDeadline、punishActions、platformRuleName、dutyTime、orderId、skuIds，页面也兼容 data.dutyDtos）；页面代码 fulfillmentaftersaleark 分块 43 模块 74240 的 AppealList（@269239：抽屉可见时发，只把结果放进列表展示；行上的「发起申诉」才是写，登记在 write-guard 的 aftersale.appeal.submit）；没有抓到实时请求'],
    ['/api/edith/governance/traction/query_guidance', '售后申诉表单与申诉详情的引导读取（页面体 {compensateId: 责任行的 bizId, channel: 2, orderId: 包裹号}，transform:false 即线上驼峰；答 preAppealGuidanceDTO {reasonList, appealGuidance, statusName, tips}、appealCompensate {tagId}、appealDetails[{appealStatus, summaryReason, appealReason, appealTime}]）；页面代码 fulfillmentaftersaleark 分块 43 模块 74240 的 s$（@251546：AppealSubmit 与 AppealDetail 挂载时发 fetchAppealDetail，只展示与做下拉选项）；没有抓到实时请求'],
    // 用户运营的写前 / 写后读（W19：运营计划新建 / 终止、购物粉丝团早鸟购 / 专属折扣 / 粉丝团券 / 到期设置 / 改名 / 亲密度任务）。每个都是页面加载或打开表单时发的查询，只展示；
    // 同一前缀下的写（crm/activity 的 POST、earlybird/upsert、earlybird/invalid、v1/fans_group/benefit/create、benefit/invalid、fans_group/benefit/ability/*、tier/update、task/user/*、group/create、
    // breakcircle/submit、sms_test_send）都不登记；crm/sms_message_count 是「短信条数」的计算，页面选好模板与链接后自动发，不是发送
    ['/api/edith/crm/sms_message_count', '运营计划表单的「短信条数」计算（线上体 {sms_p_o: {content, template_id, shop_name, link_id, render_template_type}, seller_id}：页面写 {smsPO, sellerId}、默认 transform 即蛇形，转换器把 smsPO 转成 sms_p_o；答 data.count）；页面代码 ark-app-circle 分块 8454（OperateStrategy 的 watch @66479：选了模板与链接目标后自动发，只用来算「预估花销」= 人数 × count × 0.03），请求封装分块 9424 模块 87644 的 x0；没有抓到实时请求，也没读过（账号没有短信模板，没有可问的内容；2026-10-14 的预算用在别的读上）：线上体的键名按页面的转换器算出，形状只来自页面代码。同前缀的 sms_test_send 是真实发短信，永不登记'],
    ['/api/edith/shopping_fans_group/tier/list', '购物粉丝团的等级与名称（无请求体的 POST，答 tierList[{tier, name, honor, minIntimate}]、shoppingFansGroupName、remainUpdateNum）；购物粉丝团首页、配置页、早鸟购 / 专属折扣 / 粉丝团券表单加载时发，只展示；页面代码 promotionark 分块 6212 模块 24457（http.post(path, undefined, {transform: true})）、4352 @20037；实机读 2026-10-14（fan-group-items，页面与 HTTP 逐项相同）：答 6 个等级 {tier, name, minIntimate…}、shoppingFansGroupName、remainUpdateNum 3。改名是 tier/update，不登记'],
    ['/api/edith/shopping_fans_group/task/list', '购物粉丝团的亲密度任务列表（无请求体的 POST，答 taskList[{taskId, taskName, ruleDesc, dailyLimit, description, isInitTask, status, category, isRequired}]）；配置页加载时发，只展示；页面代码 promotionark 分块 2880 模块 4507 的 V、4352 @20037；实机读 2026-10-14（fan-group-items）：答 10 个任务 {taskId, taskName, status, isRequired…}，只有必选的「购买商品」是开的。开 / 关任务是 task/user/create 与 delete，不登记'],
    ['/api/edith/v1/fans_group/benefit/list', '购物粉丝团「权益管理」粉丝团券列表（体 {currentPage, pageSize, benefitRuleType?, benefitRuleName?, benefitStatus?, claimStartTsSecond?, claimEndTsSecond?}，线上蛇形，答 benefitList 与 totalCount）；页面加载、搜索、翻页与每次写之后重读时发，只展示；页面代码 promotionark 分块 4352（@56700 的 postBenefitList）、2880 模块 4507 的 X；实机读 2026-10-14（fan-group-items）：账号没有粉丝团券（total 0），行结构只来自页面代码。创建 / 结束是 benefit/create 与 benefit/invalid，不登记'],
    ['/api/edith/earlybird/query', '购物粉丝团「权益管理」早鸟购 / 专属折扣列表（体 {currentPage, pageSize, claimStartTsSecond?, claimEndTsSecond?, ruleType, ruleName?, ruleId?, ruleStatus?, roleType: "SELLER"}，线上蛇形，答 benefitRuleItemList 与 totalCount）；页面加载、搜索与翻页时发，只展示；页面代码 promotionark 分块 6021（EarlyBirdList.x @5200 的 postEarlybirdQuery）、1.0aca 的 I_；受保护的 probe 读 2026-10-14：账号没有早鸟购，答 {current_page, page_size, total_count: 0, result: {success, code, message}}，**空列表的键整个省略**（总数为 0 才算空）。同前缀的 earlybird/upsert 与 earlybird/invalid 是写，不登记'],
    ['/api/edith/earlybird/get', '一个早鸟购 / 专属折扣的详情（体 {benefitRuleId, ruleType[, roleType: "SELLER"]}，线上蛇形，答 benefitRuleItem）；编辑页 / 查看页加载时发，只展示（页面把它填进表单）；页面代码 promotionark 分块 3010（@27487 附近的 postEarlybirdGet）、5271（loadDetail @3600）、1.0aca 的 a1；实机读 2026-10-14（dry-execute 的结束命令问一个不存在的 ID）：HTTP 200、code 0，data.result 是 {success: false, message: 查询规则不存在}——平台自己的「没有」；存在的活动的应答没见过（账号没有）'],
    ['/api/edith/earlybird/product/list', '早鸟购表单的商品选择器（体 {currentPage, pageSize, keywords?}，线上蛇形，答 result、earlyBirdInfoItemList[{itemId, name, imageLink, minPrice, maxPrice, totalStock, msg, canShow}]、totalCount）；打开选择器与搜索时发，只展示（canShow 为 false 或库存为 0 的行置灰）；页面代码 promotionark 分块 3010（@10005 的 postProductList）、6212 模块 29906；受保护的 probe 读 2026-10-14：不带 keywords 答店铺全部商品（总数在一百以上，page_size 100 被接受），行键 {item_id, name, image_link, min_price, max_price, total_stock, can_show, msg?}，已售罄的行 can_show false、msg 「商品已售罄，无法选择」；**搜索框按名称搜、按商品 ID 搜不到**（keywords 取商品 ID 答 0 条，取名称里的一个词答 932 条），所以按 ID 找商品要翻列表'],
    ['/api/edith/product/query', '专属折扣表单的商品选择器（体 {currentPage, pageSize, keywords?, source: "EXCLUSIVE_DISCOUNT"}，线上蛇形，答 productInfoItemList[{itemId, name, imageLink, minPrice, maxPrice, totalStock, msg, canShow}]、totalCount；canShow 为 false 的行置灰）；打开选择器与搜索时发，只展示；页面代码 promotionark 分块 5271（ExclusiveDiscountGoodsSelector @0 的 h()）、1.0aca 的 Nl；受保护的 probe 读 2026-10-14：keywords 取商品 ID 答 {current_page, page_size, total_count: 0, product_info_item_list: [], source, result}（与早鸟购选择器同样按名称搜）；不带 keywords 的行没读过。路径是整条登记的；同一前缀（product/）下的商品写（create_* / update_* / batch_*）都不是它'],
    ['/api/edith/exclusive/product/list', '一个专属折扣的商品列表（体 {currentPage, pageSize, benefitRuleId}，线上蛇形，答 exclusiveDiscountInfoItemList 与 totalCount）；编辑页加载（pageSize 500）与列表「查看商品」抽屉（pageSize 10）时发，只展示；页面代码 promotionark 分块 5271（loadDetail @3600）、4352（@31800 的 Lb）、1.0aca 的 Lb；没有抓到实时请求，也没读过（账号没有专属折扣，没有可问的 ID）：形状只来自页面代码'],
]);

/**
 * POSTs that are a read only when the body is EXACTLY this — every key, every value, nothing else — and the request has no query string: the same path is a write otherwise.
 * [path, the body, evidence]. Not "a body that contains this": an extra key is something the server may read differently (is_query beside isQuery, a second group type), and a
 * body text with a repeated key ({"is_query":false,"is_query":true}) parses one way here and may parse the other on the platform — so a body given as text must be the
 * compact JSON of its own parse. A GET is never a read of such a path: it has no body to carry the condition.
 */
export const CONDITIONAL_READ_POSTS = Object.freeze([
    ['/api/edith/shopping_fans_group/switch_type', Object.freeze({ group_type: 3, source: 5, is_query: true }),
        '购物粉丝团页的「是否已切换新粉丝团」查询：页面代码 promotionark 分块 6761 的常量 {groupType: 3, source: 5, isQuery: true}（线上 {group_type: 3, source: 5, is_query: true}）；抓包 2026-10-08（购物粉丝团页加载时发）。is_query 不是 true 时这个接口就是切换粉丝团（写），不放行'],
    ['/api/edith/seller/checkinpool', Object.freeze({ pool_config_id: 27302 }),
        '首页「商品是否在活动池」检查（体 {pool_config_id: 27302}，答 item_in_pool 与 result）：名字像「报名入池」，但页面代码 systemark index 模块 52045 loadConfig 只在首页加载时用常量 poolConfigId 27302 调它、取 itemInPool 决定平台活动卡是否显示，没有任何用户动作；抓包 2026-09-28（home.capture.json，首页加载时发，答 item_in_pool: false；2026-10-13 用 probe 再读一次仍是 false，没有任何变化）。只放行页面的这一个池号，别的体不当作读'],
]);

/**
 * GET is a read by method, and the platform's own pages use it that way — but a GET to a path that NAMES a change is not waved through just for its method: a path whose last
 * segment starts with a verb of change (create_x, delete_x, cancel_x, save_x, submit, export_x, …), or one that is known to change something on a GET (a message marked read),
 * is refused. Only unambiguous verbs: "update", "set", "apply", "ship", "print" also begin read names (update_time, apply_status, ship_item_list) and are not on the list. "batch", "bulk" and "copy" are on it:
 * the tool's own bulk writes are named that way (batch_delete_sku, batch_create_item, batch_update_item, batch_create_plan, batch_update_plan, copy_channel_sku). A name rule cannot be complete — most
 * registered write paths do not begin with a verb on this list (an independent review of 2026-10-19 counted 109 of 136), and a GET to a path the registry knows as a write path may also be
 * a list on a SHARED path (coupon/templates/v2, low_inventory_alarm …) — so the real fix is a whitelist of GET reads, which is not built (VALIDATION F15 lists it as open).
 * A GET read that this catches by its name is exempted by listing its pathname in GET_READ_EXEMPT, with the page code that shows it only reads.
 */
const GET_WRITE_VERB = /^(create|delete|remove|cancel|save|upsert|submit|confirm|approve|audit|publish|upload|import|bind|unbind|claim|draw|punish|export|async-export|batch|bulk|copy)([_-][A-Za-z0-9_-]*)?$/i;
const GET_WRITE_PATHS = Object.freeze([/\/msgs?\/read$/, /\/read_mark$/, /\/mark_read$/, /\/abnormal\/mark$/]);
export const GET_READ_EXEMPT = Object.freeze([
    // [pathname, why it is a read]
]);
/** Does a GET to this pathname name a change? (`exempt` is a test seam: the list of [pathname, why] pairs that are reads by decision.) */
export const getLooksLikeWrite = (pathname, exempt = GET_READ_EXEMPT) => {
    if (exempt.some(([p]) => p === pathname)) return false;
    const last = pathname.split('/').filter(Boolean).at(-1) ?? '';
    return GET_WRITE_VERB.test(last) || GET_WRITE_PATHS.some((re) => re.test(pathname));
};

const pattern = (path) => new RegExp(`^${path.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]+')}$`);
const compiled = READ_POSTS.map(([path, evidence]) => ({ path, evidence, re: pattern(path) }));
const conditional = CONDITIONAL_READ_POSTS.map(([path, body, evidence]) => ({ path, body, evidence, re: pattern(path) }));

/**
 * The JSON object a request body is, or null (no body, not JSON, not an object). A body text counts only when it is the compact JSON of its own parse: JSON.parse keeps the
 * LAST of a repeated key, a server may keep the first, and what the guard cannot tell apart it must not wave through.
 */
function bodyObject(body) {
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
    if (typeof body !== 'string' || !body.trim()) return null;
    try {
        const v = JSON.parse(body);
        if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
        return JSON.stringify(v) === body.trim() ? v : null;
    } catch {
        return null;
    }
}

const sameBody = (a, b) => {
    const ka = Object.keys(a).sort();
    const kb = Object.keys(b).sort();
    return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]);
};

/** Is a request with this method, URL pathname and body something a read may send? (The body matters only for the conditional entries.) */
export function isReadRequest(method, pathname, body = null, search = '') {
    const m = String(method).toUpperCase();
    const hit = conditional.find((e) => e.re.test(pathname));
    if (m === 'GET') return !hit && !getLooksLikeWrite(pathname);   // a path whose meaning the body decides is not read with a GET: there is no body to say which it is
    if (m !== 'POST') return false;
    if (compiled.some((e) => e.re.test(pathname))) return true;
    if (!hit) return false;
    if (search) return false;       // …and a query string is one more place a flag can hide ("?is_query=false" beside a body that says true)
    const b = bodyObject(body);
    return Boolean(b) && sameBody(b, hit.body);
}

/** The body values a conditional read path requires, or null when the path is not conditional. */
export function readCondition(pathname) {
    return conditional.find((e) => e.re.test(pathname))?.body ?? null;
}

/** Throw before anything is sent when a read is about to send something that is not a registered read. */
export function assertReadRequest(request) {
    const method = String(request?.method ?? 'GET').toUpperCase();
    // Where it goes comes first: the cookies and the signing headers go with it. Only a covered site's own origin is a place a read of this tool sends to.
    if (!isSiteUrl(request?.url)) {
        let origin = '(unreadable url)';
        try { origin = new URL(request.url).origin; } catch { /* keep the placeholder */ }
        throw new XhsError('READ_GUARD', `a read command was about to send ${method} to ${origin}, which is not an origin of a covered site; nothing was sent`,
            { exitCode: EXIT.USAGE, hint: 'Requests go to the site\'s own origin only (src/sites.mjs); a path that starts with "//" or a backslash names a host.' });
    }
    let pathname = '';
    let search = '';
    try { const u = new URL(request.url); pathname = u.pathname; search = u.search; } catch { /* refused below */ }
    if (isReadRequest(method, pathname, request?.body ?? null, search)) return;
    const condition = readCondition(pathname);
    if (condition) {
        throw new XhsError('READ_GUARD',
            `a read command was about to send ${method} ${pathname} ${method === 'POST' ? `without exactly ${JSON.stringify(condition)} as its body (and no query string)` : 'which is a path whose body decides read or write'}: on this path that is a write, not a query; nothing was sent`,
            { exitCode: EXIT.USAGE, hint: 'The same endpoint queries with this exact body and changes something otherwise (src/read-guard.mjs CONDITIONAL_READ_POSTS).' });
    }
    throw new XhsError('READ_GUARD',
        `a read command was about to send ${method} ${pathname || '(unreadable url)'}, which is not a registered read query; nothing was sent`,
        { exitCode: EXIT.USAGE, hint: 'A GET is allowed unless its path names a change (create_x, delete_x, … — exempt a read by name in GET_READ_EXEMPT). A POST read must be registered in src/read-guard.mjs with the captured page request it copies; PUT/PATCH/DELETE are never reads. '
            + 'A path that only looks like a list is not evidence (POST coupon/templates/v2 creates a coupon).' });
}

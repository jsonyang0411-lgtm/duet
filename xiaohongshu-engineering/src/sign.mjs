// Request signing, as the ark pages do it. Pure: no browser, no network.
//
// Where this comes from (docs/REVERSE-ENGINEERING.md §二): every 千帆 micro-frontend signs in the axios request
// interceptor of its own copy of the launcher library (library-launcher.*.js), not in a rewritten
// XMLHttpRequest. A request made with the page's own XHR goes out unsigned (checked live 2026-09-28), so this
// tool adds the headers itself. The launcher differs per app, so the signing is kept per app (SIGN_PROFILES):
//
//   format "md5" (launcher 4.1.x: 乘风 ads-cf, 订单 fulfillmentorderark, 仓库 fulfillmentlogisticsark, 售后 fulfillmentaftersaleark, 投诉纠纷 app-merchant-ticket, 数据中心 datacenterark)
//     X-t   Date.now()
//     X-s   custom-base64( md5hex( X-t + "test" + path?query + JSON body ) )
//   format "xys" (launcher 4.4.x: 商品 itemark, 首页 systemark)
//     X-s   "XYS_" + base64( JSON {x0: version, x1: app, x2: platform, x3, x4: typeof body, x5: md5(path+body)} )   (launcher 4.3.1 leaves x5 out: profile xysX5 false)
//           x3 = window.mnsv2(path+body, md5(path+body), md5(path)) — a VM function of the page's security SDK,
//           so the transport computes x3 in the tab and passes it in; everything else is computed here.
//     X-t   Date.now()
//   both
//     X-S-Common   base64( JSON {s0 … x11[, x12]} ) with the a1 cookie and the b1 fingerprint
//     Authorization  localStorage "ark-access-token", only on /api/edith/* and /edith/*
//     x-b3-traceid / x-xray-traceid  random hex (tracing only)
//
// Evidence covers the requests captured on 2026-09-28 for the apps and versions in SIGN_PROFILES, reads only.
// The values that come from the page (a1, b1, b1b1, dsllt, _dsl, the sign count, the access token, the
// platform, x3) are read from the tab by the transport and passed in; nothing here touches the browser.

import crypto from 'node:crypto';

/** Alphabet of X-s: base64 with a shuffled table and "=" moved to index 41; index 64 is the pad character. */
export const XS_ALPHABET = 'A4NjFqYu5wPHsO0XTdDgMa2r1ZQocVte9UJBvk6/7=yRnhISGKblCWi+LpfE8xzm3';
/** Alphabet of X-S-Common: base64 with a shuffled table, "=" padding. */
export const XSC_ALPHABET = 'ZmserbBoHQtNP+wOcza/LpngG8yJq42KWYj0DSfdikx3VT16IlUAFM97hECvuRX5';

/**
 * Per-app signing, from each app's launcher and its captured headers (2026-09-28). `seenOn` is where the app was
 * captured. The salt of the md5 format is "iamspam" outside a browser and "test" inside one.
 */
export const SIGN_PROFILES = Object.freeze({
    'ads-cf': Object.freeze({ appId: 'ads-cf', label: '乘风', format: 'md5', signVersion: '4.1.4', appVersion: '1.211.0', mode: 'lite', seenOn: '/app-ad/*' }),
    fulfillmentorderark: Object.freeze({ appId: 'fulfillmentorderark', label: '订单', format: 'md5', signVersion: '4.1.5-2', appVersion: '4.1.30', mode: 'lite', seenOn: '/app-order/order/query' }),
    datacenterark: Object.freeze({ appId: 'datacenterark', label: '数据中心', format: 'md5', signVersion: '4.1.5-2', appVersion: '5.5.0', mode: 'lite', seenOn: '/app-datacenter/*' }),
    // 售后工作台 (/app-order/aftersale/*): the third launcher app under the app-order route (订单, 仓库, 售后) — the same md5 algorithm and sign version, its
    // own app id and version. Captured 2026-09-29: X-S-Common on its business requests (after-sales/*, and the butterfly/data blocks it asks for its
    // service indicators); the shell's own requests (home, bench, message …) carry none.
    fulfillmentaftersaleark: Object.freeze({ appId: 'fulfillmentaftersaleark', label: '售后', format: 'md5', signVersion: '4.1.5-2', appVersion: '1.0.36', mode: 'lite', seenOn: '/app-order/aftersale/list' }),
    // 投诉纠纷 (/app-merchant/cs/appeal/list 我被投诉, /app-merchant/cs/arbitration/list 售后纠纷): the frontend is `app-merchant-ticket` (its entry page is served from
    // formula-static/ark-app-merchant-ticket, its scripts from formula-static/app-merchant-ticket) — the same md5 algorithm and sign version, its own X-S-Common.
    // Captured 2026-09-29: X-S-Common on its ticket requests (ticket_center/tab_texts, cs/ticket/list/seller, cs/ticket/issues); the seller shell's own calls
    // (/edith/api/seller/*, home, bench, message, the customer-service widget's cs/im_token, cs/pc/tools …) carry none.
    'app-merchant-ticket': Object.freeze({ appId: 'app-merchant-ticket', label: '投诉纠纷(客服工单)', format: 'md5', signVersion: '4.1.5-2', appVersion: '1.0.4', mode: 'lite', seenOn: '/app-merchant/cs/appeal/list, /app-merchant/cs/arbitration/list' }),
    // 仓库管理 / 仓库优先级 (/app-order/warehouse/*): the route sits under app-order but the frontend is its own launcher app, not the 订单 one —
    // the same md5 algorithm and sign version, a different X-S-Common (x3 app id, x4 app version). Captured 2026-09-29: X-S-Common on its
    // business requests (logistics/warehouse/*, its gray-flag calls); the shell's own requests (home, bench, message …) carry no X-S-Common.
    fulfillmentlogisticsark: Object.freeze({ appId: 'fulfillmentlogisticsark', label: '仓库/物流', format: 'md5', signVersion: '4.1.5-2', appVersion: '3.1.7', mode: 'lite', seenOn: '/app-order/warehouse/manage, /app-order/warehouse/priority' }),
    itemark: Object.freeze({ appId: 'itemark', label: '商品', format: 'xys', signVersion: '4.4.4', appVersion: '4.0.58', mode: 'normal', seenOn: '/app-item/list/shelf, /app-item/good/create, /app-item/opportunity/center, /app-item/material/management' }),
    systemark: Object.freeze({ appId: 'systemark', label: '首页', format: 'xys', signVersion: '4.4.4', appVersion: '0.2.42', mode: 'normal', seenOn: '/app-system/home' }),
    activityark: Object.freeze({ appId: 'activityark', label: '营销活动', format: 'md5', signVersion: '4.1.5-2', appVersion: '1.6.24', mode: 'lite', seenOn: '/app-promotion/activity' }),
    // 营销工具 / 优惠券 / 优惠风险 / 营销数据 (launcher 2.2.0). Its business requests on ark.xiaohongshu.com carry
    // X-s (md5, the same algorithm), X-t and Authorization and NO X-S-Common — checked 2026-09-29 on 19 captured
    // requests, X-s reproduced 19/19, X-S-Common on 0. The X-S-Common with s0=0/x6/x7 that this launcher does write
    // goes to www.xiaohongshu.com/fe_api/burdock (the security SDK's own report), which this tool never calls.
    // `common: false` therefore means "sign X-s/X-t/Authorization, send no X-S-Common". (The 2026-09-28 profile was
    // 'unsigned' on the belief that the X-S-Common was needed and not reversed; the business requests never had it.)
    // 晒单有礼 (/app-promotion/share/*) and the legacy 营销工具 pages (/ark/promotion/*: 分期免息, 满减/打折, 赠品) are two more
    // md5 launchers with an X-S-Common, captured 2026-09-29 (X-s reproduced 24/24 and 25/25). Both are 4.1.5-2 / lite.
    'ark-app-promotion': Object.freeze({ appId: 'ark-app-promotion', label: '晒单有礼', format: 'md5', signVersion: '4.1.5-2', appVersion: '0.39.133', mode: 'lite', seenOn: '/app-promotion/share/list' }),
    ark: Object.freeze({ appId: 'ark', label: '老版营销工具/短信管理', format: 'md5', signVersion: '4.1.5-2', appVersion: '1.337.195', mode: 'lite', seenOn: '/ark/promotion/fenqi/index/2, /ark/promotion/group/seller_v2/discount, …/gift, /ark/ecrm/short_messages' }),
    // 人群运营 (/app-circle/crm-crowd-operation) and 运营计划 (/app-circle/operation-plan): the frontend `ark-app-circle` (entry page formula-static/ark-app-circle; the
    // coupon list on the coupon page is a remote component of it). md5, captured 2026-10-08: X-S-Common on crm/crowd_v2 and crm/activity, X-s reproduced 22/22 and 20/20.
    'ark-app-circle': Object.freeze({ appId: 'ark-app-circle', label: '人群运营/运营计划', format: 'md5', signVersion: '4.1.5-2', appVersion: '0.48.23', mode: 'lite', seenOn: '/app-circle/crm-crowd-operation, /app-circle/operation-plan' }),
    // 评价管理 (/app-item/comment/analysis): a second frontend of the 商品 menu group — `ark-app-item`, md5 (the product list, stock, publish … are `itemark`, XYS). Captured 2026-10-09: X-S-Common
    // on /api/edith/review/* and product/get_common_config, X-s reproduced 29/29. /api/edith/review/ is shared with 晒单有礼 (ark-app-promotion), so the path table lists this page's endpoints one by one.
    'ark-app-item': Object.freeze({ appId: 'ark-app-item', label: '评价管理', format: 'md5', signVersion: '4.1.5-2', appVersion: '1.74.25', mode: 'lite', seenOn: '/app-item/comment/analysis' }),
    // 搜索运营 (/app-note/hot-word): the frontend `noteark` (md5), captured 2026-10-09 (X-s 21/21).
    noteark: Object.freeze({ appId: 'noteark', label: '搜索运营', format: 'md5', signVersion: '4.1.5-2', appVersion: '1.1.99', mode: 'lite', seenOn: '/app-note/hot-word/v2' }),
    // 店铺体检 / 举报用户 / 发货负反馈 (/app-violation/*): the frontend `themisark` (md5), captured 2026-10-09 (X-s 27/27, 17/17, 24/24).
    themisark: Object.freeze({ appId: 'themisark', label: '店铺体检/举报/发货负反馈', format: 'md5', signVersion: '4.1.5-2', appVersion: '4.0.55', mode: 'lite', seenOn: '/app-violation/violation-manage/list, /reporting-center, /deliver-goods-negative-feedback' }),
    // 买手合作 (/app-distribution/*): the frontend `ark-distribution` (md5) on an OLDER launcher, 4.1.3 (not 4.1.5-2), captured 2026-10-09 (X-s 28/28 … 33/33).
    'ark-distribution': Object.freeze({ appId: 'ark-distribution', label: '买手合作', format: 'md5', signVersion: '4.1.3', appVersion: '1.10.69', mode: 'lite', seenOn: '/app-distribution/dataView, /sample-manage, /live-broadcast/kol, /create-promotion' }),
    // 群聊经营 (/app-chatgroup/*, which lands on /create on an account with no group) and 私信组件 (/message/setting/*): two more md5 frontends, captured 2026-10-08 with
    // their X-S-Common on requests to ANOTHER host, edith.xiaohongshu.com (/api/preorder/*, /ads/api/clue/*). No command reads them yet (the site table does not admit that
    // host): the profiles let `capture` judge their signing. Both call /api/preorder/*, so no path default is set for it.
    'ark-app-chatgroup': Object.freeze({ appId: 'ark-app-chatgroup', label: '群聊经营', format: 'md5', signVersion: '4.1.5-2', appVersion: '1.0.42', mode: 'lite', seenOn: '/app-chatgroup/create, /app-chatgroup/member' }),
    'share-modules': Object.freeze({ appId: 'share-modules', label: '私信组件', format: 'md5', signVersion: '4.1.4', appVersion: '1.21.9', mode: 'lite', seenOn: '/message/setting/welcome' }),
    // 货款资金 (/app-merchant/third-settle → /account) and 国补订单结算 (/app-merchant/subsidy-settle): the frontend `ark-app-merchant`, md5 like the others of its
    // launcher. Captured 2026-10-08: X-S-Common on its business requests (/api/suez/finance/accountforweb/*, /api/suez/common/*, /rfsettlemng/*), X-s reproduced.
    'ark-app-merchant': Object.freeze({ appId: 'ark-app-merchant', label: '货款资金/国补结算', format: 'md5', signVersion: '4.1.5-2', appVersion: '0.68.111', mode: 'lite', seenOn: '/app-merchant/third-settle/account, /app-merchant/subsidy-settle' }),
    // 店铺保证金 (/app-finance/deposit) and 结算账单 (/app-finance/bill/settle, /bill/to-settle): the frontend `biz-finance` (entry page formula-static/biz-finance), an XYS
    // launcher (4.3.1, X-s "XYS_…", x12 "<dsllt>;undefined"). Captured 2026-10-08 on its business requests (/api/edith/settlebill/*, /api/suez/finance/accountforweb/deposit*,
    // getAggregateAccount, getDepositAccount). Like the other XYS apps its x3 is the page VM's (window.mnsv2): over HTTP it is sent unsigned.
    // Its XYS payload has NO x5 (launcher 4.3.1, function J: {x0 version, x1 app, x2 platform, x3 mnsv2(a, md5(a), md5(path)), x4 typeof body}) — 4.4.4 adds x5 = md5(a).
    'biz-finance': Object.freeze({ appId: 'biz-finance', label: '保证金/结算账单', format: 'xys', signVersion: '4.3.1', appVersion: '0.0.5', mode: 'normal', xysX5: false, seenOn: '/app-finance/deposit, /app-finance/bill/settle, /app-finance/bill/to-settle' }),
    promotionark: Object.freeze({ appId: 'promotionark', label: '营销工具/优惠券/用户资产', format: 'md5', signVersion: '2.2.0', appVersion: '1.3.81', mode: null, common: false, seenOn: '/app-promotion/coupon/index, pricing/risk, marketing-rules-query-tool, promotion-tools/analysis-index, mixed-coupon-dashboard, user-assets, shopping-fan-group' }),
    // 买点洞察 (/app-seller/product-demand-insight) and 出海领航's agreement page (/app-seller/red-shop/agreement): the frontend `sellerark` (the /app-seller route), md5 on
    // launcher 4.1.5-2 / lite like the other md5 frontends. Captured 2026-10-13: X-S-Common on /edith/api/seller/* (get_category_tree_for_buy_point, get_category_demand_list,
    // get_demand_detail, query_note_for_selling_point, check_seller_is_in_gray, agreement/getagreement), X-s reproduced on every captured request.
    'sellerark': Object.freeze({ appId: 'sellerark', label: '买点洞察/出海领航协议页', format: 'md5', signVersion: '4.1.5-2', appVersion: '2.1.3', mode: 'lite', seenOn: '/app-seller/product-demand-insight, /app-seller/red-shop/agreement' }),
    // 店铺装修 (/app-barley/store-decoration): the frontend `ark-app-barley`, md5 on launcher 4.1.5-2 like sellerark (X-S-Common carries x11). Captured 2026-10-13: the page's load sends the shell's
    // requests and POST /edith/api/seller/pc/seller_tab_infos/get; X-s reproduced 20/20. Its own decoration requests (custom_category, series, topic_goods, pc/classification*) have not been seen.
    'ark-app-barley': Object.freeze({ appId: 'ark-app-barley', label: '店铺装修', format: 'md5', signVersion: '4.1.5-2', appVersion: '0.9.48', mode: 'lite', seenOn: '/app-barley/store-decoration' }),
    // 履约服务 (/app-order/freightService 运费宝, /app-order/relieved/shopping 安心购, /app-order/compensate/four 假一赔四, …): the FOURTH launcher app under the app-order route (订单, 仓库, 售后,
    // and this one) — md5 on launcher 4.1.5-2 like the others, its own app id and version, X-S-Common up to x11. Captured 2026-10-13: X-s reproduced 29/29, 19/19, 21/21 on three pages; its
    // entry is formula-static/fulfillmentserviceark/public/index.html. The business paths are shared with the order apps (/api/edith/fulfillment-data/*), so commands name the app.
    fulfillmentserviceark: Object.freeze({ appId: 'fulfillmentserviceark', label: '履约服务(运费宝/安心购/假一赔四)', format: 'md5', signVersion: '4.1.5-2', appVersion: '6.0.7', mode: 'lite', seenOn: '/app-order/freightService' }),
});
export const DEFAULT_PROFILE = 'ads-cf';
export const MD5_SALT = 'test';

export function getProfile(appId = DEFAULT_PROFILE) {
    const p = SIGN_PROFILES[appId];
    if (!p) throw new Error(`no signing profile for app "${appId}"; known: ${Object.keys(SIGN_PROFILES).join(', ')}`);
    return p;
}

/**
 * Which app's signing a path gets when the caller does not say (api without --app). From the captures: each
 * prefix below was only seen signed by that app. Anything else falls back to the 乘风 profile, and says so.
 */
export const PATH_PROFILES = Object.freeze([
    ['/api/edith/ad/', 'ads-cf'],
    // asked by the 店铺体检 page (themisark) although it sits under the product prefix; listed before it
    ['/api/edith/product/query_seller_high_price_info', 'themisark'],
    ['/api/edith/product/', 'itemark'],
    ['/api/edith/itemopportunity/', 'itemark'],               // 商品机会, captured 2026-10-09
    ['/api/edith/category/', 'itemark'],
    ['/api/edith/inventory/', 'itemark'],
    // The stock pages also call two edith paths with no service segment. low_inventory_alarm was captured on app-item/stock/common
    // (2026-09-29) signed by itemark (X-S-Common appId itemark, reproduced); query_inventory_log is the same frontend and request layer
    // but was not captured (the row action that opens it was not clicked). Unlisted, both would fall to the 乘风 profile.
    ['/api/edith/low_inventory_alarm', 'itemark'],
    ['/api/edith/query_inventory_log', 'itemark'],
    // asked by the order frontend's 发货 drawer although the first sits under the after-sales prefix (listed before it, first match wins); package/logistics/companies is also asked by the
    // after-sale frontend's express dialog — that frontend's commands name their app
    ['/api/edith/after-sales/get_unshipped_aftersale', 'fulfillmentorderark'],
    ['/api/edith/package/logistics/companies', 'fulfillmentorderark'],
    ['/api/edith/supplement/', 'fulfillmentorderark'],            // 补发 (supplement/package/add), read from the order frontend's bundle 2026-10-13
    ['/api/edith/fulfillment/', 'fulfillmentorderark'],
    ['/api/edith/logistics/', 'fulfillmentlogisticsark'],       // 仓库管理 / 仓库优先级, captured 2026-09-29
    ['/api/edith/after-sales/', 'fulfillmentaftersaleark'],     // 售后工作台, captured 2026-09-29
    ['/api/edith/after-sale/', 'fulfillmentaftersaleark'],      // the same frontend's singular prefix: after-sale/tracking, after-sale/arbitrate (售后详情页, captured 2026-09-29, X-S-Common 23/23)
    ['/api/edith/cs/ticket/', 'app-merchant-ticket'],           // 投诉纠纷 (工单), captured 2026-09-29; the widget's own cs/im_token, cs/pc/tools … are not signed by this app
    ['/api/edith/settlebill/', 'biz-finance'],                  // 结算账单 (and the 保证金 page's store info), captured 2026-10-08
    ['/rfsettlemng/', 'ark-app-merchant'],                      // 国补订单结算: a service with no /api prefix, captured 2026-10-08
    // /api/suez/finance/accountforweb/* is called by BOTH ark-app-merchant (货款资金) and biz-finance (保证金): no default here — the commands name the app
    ['/api/edith/ticket_center/', 'app-merchant-ticket'],

    // 首页 (/app-system/home): the frontend `systemark` (XYS). Its own requests either have no service segment (/edith/api/seller/*: home/key_metric*, todolist, query_hit_gray …) or carry the
    // component's name under /api/edith/ (query_management_advice, the platform-activity and new-sail-plan cards). Captured 2026-10-09: X-S-Common systemark 21/21, drift false. The
    // message centre's /api/edith/open/message/* is the shell's, asked from every frontend: no default here, the commands name the app.
    // 买点洞察 (sellerark) calls these under the same prefix as the home page's: listed before the prefix default below
    ['/edith/api/seller/get_category_tree_for_buy_point', 'sellerark'],
    ['/edith/api/seller/get_category_demand_list', 'sellerark'],
    ['/edith/api/seller/get_demand_detail', 'sellerark'],
    ['/edith/api/seller/query_note_for_selling_point', 'sellerark'],
    ['/edith/api/seller/check_seller_is_in_gray', 'sellerark'],
    ['/edith/api/seller/search_leaf_category_nodes_for_buy_point', 'sellerark'],     // the category dropdown's search (sellerark chunk 782; read 2026-10-13)
    ['/edith/api/seller/search_items_by_leaf_category', 'sellerark'],               // the 「本店有 N 个在架商品」drawer (sellerark chunk 8527; read 2026-10-13)
    ['/edith/api/seller/agreement/', 'sellerark'],
    // 店铺装修 (ark-app-barley) asks these under the same prefixes as the home page's and the shell's: listed before the prefix defaults
    ['/edith/api/seller/pc/', 'ark-app-barley'],
    ['/edith/api/seller/topic_goods', 'ark-app-barley'],
    ['/edith/api/seller/item_list', 'ark-app-barley'],
    ['/api/edith/seller/custom_category', 'ark-app-barley'],
    ['/api/edith/seller/series/', 'ark-app-barley'],
    ['/api/edith/seller/topic_goods/', 'ark-app-barley'],
    // 激励中心 / 店铺工具 / 博主合作 (sellerark, captured 2026-10-13: X-S-Common x3 sellerark 23/23, 20/20, 17/17). The first two sit under the home page's prefix; the incentive reads share
    // /api/edith/seller/incentive/ with the claim writes of three other frontends (systemark, activityark, noteark), so only sellerark's own reads are listed — list_tasks is also activityark's
    // and its commands name the app.
    ['/edith/api/seller/qualification/', 'sellerark'],
    ['/edith/api/seller/shop_info/', 'sellerark'],
    ['/api/edith/seller/incentive/list_cards', 'sellerark'],
    ['/api/edith/seller/incentive/get_effect', 'sellerark'],
    ['/api/edith/seller/incentive/list_reward_accounts', 'sellerark'],
    ['/api/edith/seller/delayshipping/', 'sellerark'],
    ['/api/edith/crowd/', 'sellerark'],
    ['/edith/api/seller/', 'systemark'],
    ['/api/edith/seller/query_management_advice', 'systemark'],
    ['/api/edith/get_seller_ark_home_platform_activities', 'systemark'],
    ['/api/edith/get_new_sail_plan_task_info', 'systemark'],

    ['/api/edith/business_data/', 'datacenterark'],
    ['/api/edith/butterfly/', 'datacenterark'],
    ['/api/edith/business/data/', 'datacenterark'],
    // promotionark (launcher 2.2.0): pages pricing/risk, marketing-rules-query-tool, promotion-tools/analysis-index and
    // mixed-coupon-dashboard, captured 2026-09-29. data_analyze sits under /campaign/ but was signed as promotionark
    // (no X-S-Common), so it must precede the activityark /campaign/ prefix.
    ['/api/edith/campaign/data_analyze/', 'promotionark'],
    ['/api/edith/campaign/', 'activityark'],
    ['/api/edith/coupon/', 'promotionark'],
    ['/api/edith/pricing/', 'promotionark'],
    ['/api/edith/marketing-center/', 'promotionark'],
    ['/api/edith/mkt/', 'promotionark'],
    ['/api/edith/live-flash/', 'promotionark'],      // 直播间秒杀 (live-seckill/manage), captured 2026-09-29
    // /api/edith/review/ is asked by two frontends: 评价管理 (ark-app-item; captured 2026-10-09) and 晒单有礼 (ark-app-promotion). The first's endpoints are listed here, the rest of the prefix is 晒单有礼's.
    ['/api/edith/review/v2/seller/', 'ark-app-item'],
    ['/api/edith/review/seller/', 'ark-app-item'],
    ['/api/edith/review/get_review_data_overview', 'ark-app-item'],
    ['/api/edith/review/analysis/', 'ark-app-item'],
    ['/api/edith/review/review_list_v2', 'ark-app-item'],
    ['/api/edith/review/seller_reply', 'ark-app-item'],     // 回复评价 (a write: src/write-guard.mjs review.reply.create); without this line it would be signed as 晒单有礼
    ['/api/edith/review/topping/', 'ark-app-item'],        // 晒单笔记置顶 (a write: src/write-guard.mjs review.note.topping; called by the 评价管理 page, chunk 4196 — NOTE_MATERIAL true takes it offline)
    ['/api/edith/review/selected/', 'ark-app-item'],       // 晒单笔记精选 (writes review.note.selected / .selected_batch; same page)
    ['/api/edith/review/', 'ark-app-promotion'],     // 晒单有礼, captured 2026-09-29
    // promotion/groups is asked by two frontends: promotionark (单品特价, no X-S-Common) and the legacy `ark` (满减/打折, 赠品,
    // with one). A path cannot tell them apart, so this default is promotionark's; the commands name the app explicitly.
    ['/api/edith/promotion/', 'promotionark'],
    // /api/edith/crm/* is shared by three frontends (captured 2026-10-08): 用户资产 (promotionark, no X-S-Common), 人群运营 and 运营计划 (ark-app-circle) and 短信管理 (the
    // legacy ark). Each endpoint is listed by its own prefix; an unlisted crm path falls to the 乘风 profile and says so.
    ['/api/edith/keyword/', 'noteark'],                          // 搜索运营, captured 2026-10-09
    ['/api/edith/kairos/', 'noteark'],
    ['/api/edith/ark/violation/', 'themisark'],                  // 店铺体检 / 举报用户 / 发货负反馈, captured 2026-10-09
    ['/api/edith/violation/', 'themisark'],
    ['/api/edith/shop/score/', 'themisark'],
    ['/api/edith/get/shop/score/', 'themisark'],
    ['/api/edith/gov/complaint/', 'themisark'],
    ['/api/edith/governance/', 'themisark'],
    ['/api/edith/fulfilllment/', 'themisark'],                   // the platform's spelling (three l)
    ['/api/edith/distribution/', 'ark-distribution'],            // 买手合作, captured 2026-10-09 (a second base path, /app_api/edith/, on the same host)
    ['/app_api/edith/distribution/', 'ark-distribution'],
    ['/app_api/edith/buyer/', 'ark-distribution'],
    ['/api/edith/buyer/', 'ark-distribution'],
    ['/api/edith/guide/open/sample/', 'ark-distribution'],
    ['/app_api/edith/get/shop/plan', 'ark-distribution'],
    ['/api/edith/crm/user_crowd_', 'promotionark'],
    ['/api/edith/crm/crowd/insight_result', 'promotionark'],
    ['/api/edith/crm/crowd', 'ark-app-circle'],            // 人群运营: crowd_v2 (list), crowd (create / delete a custom crowd), crowd_estimate, crowd_insight — written 2026-10-09 from the page code
    ['/api/edith/crm/crowd_v2', 'ark-app-circle'],
    ['/api/edith/crm/activity', 'ark-app-circle'],
    ['/api/edith/crm/sms_', 'ark'],
    ['/api/edith/display', 'promotionark'],                       // 购物粉丝团, captured 2026-10-08
    ['/api/edith/v1/fans_group/', 'promotionark'],
    ['/api/edith/shopping_fans_group/', 'promotionark'],
]);
export function profileForPath(pathname) {
    const hit = PATH_PROFILES.find(([prefix]) => pathname.startsWith(prefix));
    return { appId: hit ? hit[1] : DEFAULT_PROFILE, guessed: !hit };
}

/** Paths that get the Authorization header, per the ark interceptor (prefix match for entries ending in *). */
export const AUTHORIZED_PATHS = Object.freeze(['/api/ark/chaos/permission/seller/login', '/ark/api/v1/logout', '/edith/*', '/api/edith/*']);

/** Platform code of X-S-Common s0. The launcher has no "Windows" case: Windows lands on other (5). */
const PLATFORM_CODE = Object.freeze({ Android: 2, iOS: 1, 'Mac OS': 3, Linux: 4 });
export function platformCode(platform) {
    return PLATFORM_CODE[platform] ?? 5;
}

/** The launcher's platform name from a user agent. */
export function platformFromUserAgent(ua = '') {
    if (/Android/i.test(ua)) return 'Android';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS';
    if (/Mac OS X|Macintosh/i.test(ua)) return 'Mac OS';
    if (/Windows/i.test(ua)) return 'Windows';
    if (/Linux/i.test(ua)) return 'Linux';
    return 'PC';
}

function utf8Bytes(text) {
    return [...Buffer.from(String(text), 'utf8')];
}

function base64With(alphabet, bytes, pad) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
        const a = bytes[i];
        const b = bytes[i + 1];
        const c = bytes[i + 2];
        out += alphabet[a >> 2];
        out += alphabet[((a & 3) << 4) | ((b ?? 0) >> 4)];
        out += b === undefined ? pad : alphabet[((b & 15) << 2) | ((c ?? 0) >> 6)];
        out += b === undefined || c === undefined ? pad : alphabet[c & 63];
    }
    return out;
}

function base64Decode(alphabet, text) {
    const idx = new Map([...alphabet].map((ch, i) => [ch, i]));
    const bytes = [];
    let buf = 0;
    let bits = 0;
    for (const ch of text) {
        const v = idx.get(ch);
        if (v === undefined || v > 63) break;
        buf = (buf << 6) | v;
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((buf >> bits) & 255);
        }
    }
    return Buffer.from(bytes).toString('utf8');
}

export function encodeXs(text) {
    return base64With(XS_ALPHABET, utf8Bytes(text), XS_ALPHABET[64]);
}

export function encodeXsCommon(text) {
    return base64With(XSC_ALPHABET, utf8Bytes(text), '=');
}

/** Decode an X-S-Common value back to its JSON object (for tests and for reading captures). */
export function decodeXsCommon(value) {
    return JSON.parse(base64Decode(XSC_ALPHABET, value));
}

/** The launcher's CRC-32 variant: standard table, but the result is -1 ^ crc ^ 0xedb88320 as a signed int. */
const CRC_TABLE = (() => {
    const t = [];
    for (let r = 0; r < 256; r += 1) {
        let c = r;
        for (let k = 0; k < 8; k += 1) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
        t[r] = c >>> 0;
    }
    return t;
})();
export function launcherCrc(text) {
    const s = String(text);
    let n = -1;
    for (let i = 0; i < s.length; i += 1) n = CRC_TABLE[(n ^ s.charCodeAt(i)) & 255] ^ (n >>> 8);
    return -1 ^ n ^ 0xedb88320;
}

/**
 * The text X-s covers for a body: the JSON of an object or array body, and nothing for any other body
 * (form, raw text, none) — the launcher only stringifies objects and arrays.
 */
export function signedBodyText(bodyText, bodyType) {
    if (bodyText === null || bodyText === undefined || bodyType !== 'json') return '';
    try {
        const v = JSON.parse(bodyText);
        return v !== null && typeof v === 'object' ? bodyText : '';
    } catch {
        return '';
    }
}

/** Path and query as the launcher signs them: origin stripped, single quotes as %27. */
export function signedPath(url) {
    const u = new URL(url);
    return (u.pathname + u.search).replace(/'/g, '%27');
}

export function xsSignature({ t, path, bodyText = '' }) {
    const digest = crypto.createHash('md5').update(`${t}${MD5_SALT}${path}${bodyText}`, 'utf8').digest('hex');
    return encodeXs(digest);
}

/**
 * X-S-Common. Key order matters (it is JSON). `a1` missing drops x5 like the launcher's JSON.stringify of
 * undefined; a missing b1 is JSON null and its checksum is taken of the text "null". Launcher 4.4.x (format
 * "xys") adds x12 = localStorage.dsllt + ";" + window._dsl.
 */
export function xsCommon({ platform = 'PC', a1, b1 = null, b1b1 = null, signCount = 0, dsllt = null, dsl, profile = SIGN_PROFILES[DEFAULT_PROFILE] }) {
    const h = {
        s0: platformCode(platform),
        s1: '',
        x0: b1b1 || '1',
        x1: profile.signVersion,
        x2: platform || 'PC',
        x3: profile.appId,
        x4: profile.appVersion,
        x5: a1 ?? undefined,
        x6: '',
        x7: '',
        x8: b1,
        x9: launcherCrc(`${b1}`),
        x10: signCount,
    };
    // Launcher 4.x adds x11 (mode); the older 2.2.0 (promotionark) stops at x10.
    if (profile.mode !== null && profile.mode !== undefined) h.x11 = profile.mode;
    if (profile.format === 'xys') h.x12 = `${dsllt};${dsl}`;
    return encodeXsCommon(JSON.stringify(h));
}

/**
 * The inputs of an "xys" X-s for a request: a = path?query + body (JSON of an object/array body, the text of a
 * string body), b = md5(a), d = md5(path?query), and the body's typeof as the page sees it.
 */
export function xysInputs(req) {
    const path = signedPath(req.url);
    let bodyPart = '';
    let bodyTypeof = '';
    if (req.body !== null && req.body !== undefined) {
        const json = signedBodyText(req.body, req.bodyType);
        bodyPart = json || String(req.body);
        bodyTypeof = json ? 'object' : 'string';
    }
    const a = path + bodyPart;
    const md5 = (x) => crypto.createHash('md5').update(x, 'utf8').digest('hex');
    return { a, b: md5(a), d: md5(path), bodyTypeof };
}

/** "XYS_" X-s from the page's x3. `platform` is window.xsecplatform, "PC" when the page has none. */
export function xysSignature({ profile, inputs, x3, platform }) {
    if (typeof x3 !== 'string' || x3 === '') throw new Error('an xys signature needs x3 from the page (window.mnsv2)');
    const n = { x0: profile.signVersion, x1: profile.appId, x2: platform || 'PC', x3, x4: inputs.bodyTypeof, ...(profile.xysX5 === false ? {} : { x5: inputs.b }) };
    return `XYS_${encodeXsCommon(JSON.stringify(n))}`;
}

/** Decode an "XYS_" X-s back to its JSON (for drift checks and tests). */
export function decodeXys(value) {
    return JSON.parse(base64Decode(XSC_ALPHABET, String(value).replace(/^XYS_/, '')));
}

export function needsAuthorization(pathname) {
    return AUTHORIZED_PATHS.some((p) => (p.endsWith('*') ? pathname.startsWith(p.slice(0, -1)) : pathname === p));
}

function randomHex(n) {
    return crypto.randomBytes(Math.ceil(n / 2)).toString('hex').slice(0, n);
}

/**
 * All headers the page would add to this request.
 *
 * @param {object} req  a built request ({ method, url, body, bodyType })
 * @param {object} ctx  read from the tab: { a1, b1, b1b1, dsllt, dsl, signCount, accessToken, platform, xsecplatform }
 * @param {object} [o]  { profile, x3 (xys only: window.mnsv2's answer for xysInputs(req)), now (tests) }
 * @returns {[string, string][]}
 */
export function signHeaders(req, ctx, { now = Date.now(), profile = SIGN_PROFILES[DEFAULT_PROFILE], x3 } = {}) {
    // 'unsigned': a launcher that is not reversed and has no profile with real evidence: nothing is signed (the
    // cookie carries auth). No profile uses it today; promotionark is md5 without X-S-Common (`common: false`).
    if (profile.format === 'unsigned') return [];
    const t = now;
    const xs = profile.format === 'xys'
        ? xysSignature({ profile, inputs: xysInputs(req), x3, platform: ctx.xsecplatform })
        : xsSignature({ t, path: signedPath(req.url), bodyText: signedBodyText(req.body, req.bodyType) });
    const headers = [
        ['X-s', xs],
        ['X-t', String(t)],
        // a profile with common:false is an app whose business requests carry no X-S-Common (promotionark)
        ...(profile.common === false ? [] : [['X-S-Common', xsCommon({ ...ctx, profile })]]),
        ['x-b3-traceid', randomHex(16)],
        ['x-xray-traceid', randomHex(32)],
    ];
    if (ctx.accessToken && needsAuthorization(new URL(req.url).pathname)) headers.push(['Authorization', ctx.accessToken]);
    return headers;
}

/** Header names this module adds; used to refuse a caller header that would collide with them. */
export const SIGNED_HEADER_NAMES = Object.freeze(['x-t', 'x-s', 'x-s-common', 'x-b3-traceid', 'x-xray-traceid', 'authorization']);

/** The headers that carry a signature or a login (lower case): an "unsigned" request must have none of them. */
export const SIGNING_HEADER_NAMES = Object.freeze(['x-s', 'x-t', 'x-s-common', 'authorization']);

/**
 * The headers `profile` signs a request with (lower case): what "went out signed" means for that app. An app whose
 * business requests carry no X-S-Common (`common: false`, promotionark) is fully signed without one, and an
 * 'unsigned' profile signs nothing. No profile means the default one, as in signHeaders.
 */
export function signingHeaderNames(profile) {
    const p = profile ?? SIGN_PROFILES[DEFAULT_PROFILE];
    if (p.format === 'unsigned') return [];
    return ['x-s', 'x-t', ...(p.common === false ? [] : ['x-s-common'])];
}

/**
 * What a request's header NAMES say about its signing, relative to the app's profile (never values):
 *   signed                 every header the profile signs with is present (and the profile signs at all)
 *   signingHeaders         which of X-s, X-t, X-S-Common, Authorization went out — none for an unsigned request,
 *                          some-but-not-all for a partly signed one
 *   expectedSigningHeaders what the profile would have sent
 */
export function wireSigning(headerNames, profile) {
    const names = new Set(headerNames.map((h) => h.toLowerCase()));
    const expected = signingHeaderNames(profile);
    return {
        signed: expected.length > 0 && expected.every((h) => names.has(h)),
        signingHeaders: SIGNING_HEADER_NAMES.filter((h) => names.has(h)),
        expectedSigningHeaders: expected,
    };
}

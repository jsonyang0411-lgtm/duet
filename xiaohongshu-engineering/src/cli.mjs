// Command dispatch, output and exit codes.

import fs from 'node:fs';
import { parseArgs } from './args.mjs';
import { XhsError, EXIT, usageError } from './errors.mjs';
import { redactString } from './redact.mjs';
import { writeOwnerOnly } from './secure-file.mjs';
import * as account from './commands/account.mjs';
import * as api from './commands/api.mjs';
import * as probe from './commands/probe.mjs';
import * as capture from './commands/capture.mjs';
import * as sessionExport from './commands/session-export.mjs';
import * as doctor from './commands/doctor.mjs';
import * as endpoints from './commands/endpoints.mjs';
import * as signCheck from './commands/sign-check.mjs';
import * as sites from './commands/sites.mjs';
import * as trialCreate from './commands/trial-create.mjs';
import * as trialNotes from './commands/trial-notes.mjs';
import * as adNotes from './commands/ad-notes.mjs';
import * as adOverview from './commands/ad-overview.mjs';
import * as trialSuggest from './commands/trial-suggest.mjs';
import * as items from './commands/items.mjs';
import * as reviews from './commands/reviews.mjs';
import * as taskHistory from './commands/task-history.mjs';
import * as itemOpportunity from './commands/item-opportunity.mjs';
import * as home from './commands/home.mjs';
import * as homeExtras from './commands/home-extras.mjs';
import * as homeNotices from './commands/home-notices.mjs';
import * as incentiveCenter from './commands/incentive-center.mjs';
import * as sellerTools from './commands/seller-tools.mjs';
import * as searchOps from './commands/search-ops.mjs';
import * as item from './commands/item.mjs';
import * as stock from './commands/stock.mjs';
import * as stockSettings from './commands/stock-settings.mjs';
import * as stockLog from './commands/stock-log.mjs';
import * as warehouses from './commands/warehouses.mjs';
import * as material from './commands/material.mjs';
import * as storeDecoration from './commands/store-decoration.mjs';
import * as aftersales from './commands/aftersales.mjs';
import * as aftersale from './commands/aftersale.mjs';
import * as aftersaleReasons from './commands/aftersale-reasons.mjs';
import * as aftersaleTracking from './commands/aftersale-tracking.mjs';
import * as aftersaleIndicators from './commands/aftersale-indicators.mjs';
import * as aftersaleDelay from './commands/aftersale-delay.mjs';
import * as aftersaleAgree from './commands/aftersale-agree.mjs';
import * as aftersaleReject from './commands/aftersale-reject.mjs';
import * as aftersaleExchange from './commands/aftersale-exchange.mjs';
import * as aftersaleAuto from './commands/aftersale-auto.mjs';
import * as aftersaleIntercept from './commands/aftersale-intercept.mjs';
import * as aftersaleNegotiate from './commands/aftersale-negotiate.mjs';
import * as aftersaleEvidence from './commands/aftersale-evidence.mjs';
import * as aftersaleFreightClaim from './commands/aftersale-freight-claim.mjs';
import * as aftersaleAppeal from './commands/aftersale-appeal.mjs';
import * as aftersaleAssistantSet from './commands/aftersale-assistant-set.mjs';
import * as aftersaleAssistant from './commands/aftersale-assistant.mjs';
import * as aftersaleNegotiation from './commands/aftersale-negotiation.mjs';
import * as aftersaleArbitration from './commands/aftersale-arbitration.mjs';
import * as logisticsAbnormal from './commands/logistics-abnormal.mjs';
import * as shipping from './commands/shipping.mjs';
import * as shippingAbnormal from './commands/shipping-abnormal.mjs';
import * as waybill from './commands/waybill.mjs';
import * as freightInsurance from './commands/freight-insurance.mjs';
import * as fulfillmentPrograms from './commands/fulfillment-programs.mjs';
import * as logisticsTools from './commands/logistics-tools.mjs';
import * as freightService from './commands/freight-service.mjs';
import * as guaranteePrograms from './commands/guarantee-programs.mjs';
import * as microRemittance from './commands/micro-remittance.mjs';
import * as disputes from './commands/disputes.mjs';
import * as shopHealth from './commands/shop-health.mjs';
import * as orders from './commands/orders.mjs';
import * as order from './commands/order.mjs';
import * as dataBlocks from './commands/data-blocks.mjs';
import * as data from './commands/data.mjs';
import * as shopData from './commands/shop-data.mjs';
import * as itemData from './commands/item-data.mjs';
import * as overviewProducts from './commands/overview-products.mjs';
import * as tradeData from './commands/trade-data.mjs';
import * as trafficData from './commands/traffic-data.mjs';
import * as searchData from './commands/search-data.mjs';
import * as serviceData from './commands/service-data.mjs';
import * as goodsData from './commands/goods-data.mjs';
import * as noteData from './commands/note-data.mjs';
import * as liveData from './commands/live-data.mjs';
import * as fairData from './commands/fair-data.mjs';
import * as storeData from './commands/store-data.mjs';
import * as marketData from './commands/market-data.mjs';
import * as downloadRecords from './commands/download-records.mjs';
import * as metricNotes from './commands/metric-notes.mjs';
import * as demandInsight from './commands/demand-insight.mjs';
import * as activities from './commands/activities.mjs';
import * as coupons from './commands/coupons.mjs';
import * as activity from './commands/activity.mjs';
import * as pricingRisk from './commands/pricing-risk.mjs';
import * as marketingTools from './commands/marketing-tools.mjs';
import * as marketingData from './commands/marketing-data.mjs';
import * as mixedCoupons from './commands/mixed-coupons.mjs';
import * as coupon from './commands/coupon.mjs';
import * as promotionTools from './commands/promotion-tools.mjs';
import * as promotions from './commands/promotions.mjs';
import * as promotionGroups from './commands/promotion-groups.mjs';
import * as liveFlash from './commands/live-flash.mjs';
import * as shareGift from './commands/share-gift.mjs';
import * as activitySignup from './commands/activity-signup.mjs';
import * as activityTodos from './commands/activity-todos.mjs';
import * as longTermSignup from './commands/long-term-signup.mjs';
import * as userAssets from './commands/user-assets.mjs';
import * as fanGroup from './commands/fan-group.mjs';
import * as crowds from './commands/crowds.mjs';
import * as operationPlans from './commands/operation-plans.mjs';
import * as smsTemplates from './commands/sms-templates.mjs';
import * as funds from './commands/funds.mjs';
import * as deposit from './commands/deposit.mjs';
import * as settleBills from './commands/settle-bills.mjs';
import * as buyerCoop from './commands/buyer-coop.mjs';
import * as directPlans from './commands/direct-plans.mjs';
import * as channelItems from './commands/channel-items.mjs';
import * as campaigns from './commands/campaigns.mjs';
import * as campaign from './commands/campaign.mjs';
import * as adReport from './commands/ad-report.mjs';
import * as campaignStatus from './commands/campaign-status.mjs';
import * as campaignEdit from './commands/campaign-edit.mjs';
import * as campaignBatchEdit from './commands/campaign-batch-edit.mjs';
import * as campaignBatchStatus from './commands/campaign-batch-status.mjs';
import * as standardCreate from './commands/standard-create.mjs';
import * as itemPrice from './commands/item-price.mjs';
import * as itemShelf from './commands/item-shelf.mjs';
import * as orderMark from './commands/order-mark.mjs';
import * as orderExpressSet from './commands/order-express-set.mjs';
import * as pickupCancel from './commands/pickup-cancel.mjs';
import * as orderShip from './commands/order-ship.mjs';
import * as promotionGroupState from './commands/promotion-group-state.mjs';
import * as liveFlashState from './commands/live-flash-state.mjs';
import * as activityWithdraw from './commands/activity-withdraw.mjs';
import * as activityEdit from './commands/activity-edit.mjs';
import * as activityCarry from './commands/activity-carry.mjs';
import * as priceGuarantee from './commands/price-guarantee.mjs';
import * as activityEnroll from './commands/activity-enroll.mjs';
import * as activitySign from './commands/activity-sign.mjs';
import * as activityDelegate from './commands/activity-delegate.mjs';
import * as orderShipVirtual from './commands/order-ship-virtual.mjs';
import * as orderShipMerge from './commands/order-ship-merge.mjs';
import * as orderSupplement from './commands/order-supplement.mjs';
import * as orderShipOnline from './commands/order-ship-online.mjs';
import * as orderReship from './commands/order-reship.mjs';
import * as productTemplates from './commands/product-templates.mjs';
import * as productTemplate from './commands/product-template.mjs';
import * as productDrafts from './commands/product-drafts.mjs';
import * as productDraft from './commands/product-draft.mjs';
import * as stockAdjust from './commands/stock-adjust.mjs';
import * as stockAlarmSet from './commands/stock-alarm-set.mjs';
import * as stockRollbackSet from './commands/stock-rollback-set.mjs';
import * as stockUnbind from './commands/stock-unbind.mjs';
import * as stockClear from './commands/stock-clear.mjs';
import * as warehouseSet from './commands/warehouse-set.mjs';
import * as warehousePriority from './commands/warehouse-priority.mjs';
import * as channelCopy from './commands/channel-copy.mjs';
import * as directPlan from './commands/direct-plan.mjs';
import * as channelItem from './commands/channel-item.mjs';
import * as reviewTemplates from './commands/review-templates.mjs';
import * as reviewTemplate from './commands/review-template.mjs';
import * as review from './commands/review.mjs';
import * as reviewReply from './commands/review-reply.mjs';
import * as reviewReplyBatch from './commands/review-reply-batch.mjs';
import * as reviewAppeal from './commands/review-appeal.mjs';
import * as reviewNoteOps from './commands/review-note-ops.mjs';
import * as customCrowd from './commands/custom-crowd.mjs';
import * as smsTemplate from './commands/sms-template.mjs';
import * as crowdInsight from './commands/crowd-insight.mjs';
import * as crowdOldCustomer from './commands/crowd-old-customer.mjs';
import * as pricingRiskSet from './commands/pricing-risk-set.mjs';
import * as couponEnd from './commands/coupon-end.mjs';
import * as couponEdit from './commands/coupon-edit.mjs';
import * as couponCreate from './commands/coupon-create.mjs';
import * as operationPlan from './commands/operation-plan.mjs';
import * as fanGroupItems from './commands/fan-group-items.mjs';
import * as fanGroupWrite from './commands/fan-group-write.mjs';
import * as itemNotes from './commands/item-notes.mjs';
import * as itemNoteSet from './commands/item-note-set.mjs';
import * as itemDelete from './commands/item-delete.mjs';
import * as itemMemberPrice from './commands/item-member-price.mjs';
import * as itemLogistics from './commands/item-logistics.mjs';
import * as itemSkus from './commands/item-skus.mjs';
import * as itemConfig from './commands/item-config.mjs';
import * as publishRule from './commands/publish-rule.mjs';
import * as signAudit from './commands/sign-audit.mjs';
import * as writes from './commands/writes.mjs';

export const COMMANDS = {
    sites,
    doctor,
    writes,
    endpoints,
    api,
    probe,
    'sign-check': signCheck,
    'sign-audit': signAudit,
    capture,
    'session-export': sessionExport,
    items,
    item,
    reviews,
    'task-history': taskHistory,
    'item-opportunity': itemOpportunity,
    home,
    'home-extras': homeExtras,
    'home-notices': homeNotices,
    'incentive-center': incentiveCenter,
    'seller-tools': sellerTools,
    'search-ops': searchOps,
    stock,
    'stock-settings': stockSettings,
    'stock-log': stockLog,
    warehouses,
    material,
    'store-decoration': storeDecoration,
    aftersales,
    aftersale,
    'aftersale-reasons': aftersaleReasons,
    'aftersale-tracking': aftersaleTracking,
    'aftersale-indicators': aftersaleIndicators,
    'aftersale-delay': aftersaleDelay,
    'aftersale-agree': aftersaleAgree,
    'aftersale-reject': aftersaleReject,
    'aftersale-exchange': aftersaleExchange,
    'aftersale-auto': aftersaleAuto,
    'aftersale-intercept': aftersaleIntercept,
    'aftersale-negotiate': aftersaleNegotiate,
    'aftersale-evidence': aftersaleEvidence,
    'aftersale-freight-claim': aftersaleFreightClaim,
    'aftersale-appeal': aftersaleAppeal,
    'aftersale-assistant-set': aftersaleAssistantSet,
    'aftersale-assistant': aftersaleAssistant,
    'aftersale-negotiation': aftersaleNegotiation,
    'aftersale-arbitration': aftersaleArbitration,
    'logistics-abnormal': logisticsAbnormal,
    shipping,
    'shipping-abnormal': shippingAbnormal,
    waybill,
    'freight-insurance': freightInsurance,
    'fulfillment-programs': fulfillmentPrograms,
    'logistics-tools': logisticsTools,
    'freight-service': freightService,
    'guarantee-programs': guaranteePrograms,
    'micro-remittance': microRemittance,
    disputes,
    'shop-health': shopHealth,
    orders,
    order,
    'data-blocks': dataBlocks,
    data,
    'shop-data': shopData,
    'item-data': itemData,
    'overview-products': overviewProducts,
    'trade-data': tradeData,
    'traffic-data': trafficData,
    'search-data': searchData,
    'service-data': serviceData,
    'goods-data': goodsData,
    'note-data': noteData,
    'live-data': liveData,
    'fair-data': fairData,
    'store-data': storeData,
    'market-data': marketData,
    'download-records': downloadRecords,
    'metric-notes': metricNotes,
    'demand-insight': demandInsight,
    activities,
    activity,
    'activity-signup': activitySignup,
    'activity-todos': activityTodos,
    'long-term-signup': longTermSignup,
    coupons,
    coupon,
    'promotion-tools': promotionTools,
    promotions,
    'promotion-groups': promotionGroups,
    'live-flash': liveFlash,
    'share-gift': shareGift,
    'pricing-risk': pricingRisk,
    'marketing-tools': marketingTools,
    'marketing-data': marketingData,
    'mixed-coupons': mixedCoupons,
    'user-assets': userAssets,
    'fan-group': fanGroup,
    crowds,
    'operation-plans': operationPlans,
    'sms-templates': smsTemplates,
    funds,
    deposit,
    'settle-bills': settleBills,
    'buyer-coop': buyerCoop,
    'direct-plans': directPlans,
    'channel-items': channelItems,
    campaigns,
    campaign,
    'ad-report': adReport,
    'ad-overview': adOverview,
    'campaign-status': campaignStatus,
    'campaign-edit': campaignEdit,
    'campaign-batch-edit': campaignBatchEdit,
    'campaign-batch-status': campaignBatchStatus,
    'standard-create': standardCreate,
    'item-price': itemPrice,
    'item-shelf': itemShelf,
    'order-mark': orderMark,
    'order-express-set': orderExpressSet,
    'pickup-cancel': pickupCancel,
    'order-ship': orderShip,
    'promotion-group-state': promotionGroupState,
    'live-flash-state': liveFlashState,
    'activity-withdraw': activityWithdraw,
    'activity-edit': activityEdit,
    'activity-carry': activityCarry,
    'price-guarantee': priceGuarantee,
    'activity-enroll': activityEnroll,
    'activity-sign': activitySign,
    'activity-delegate': activityDelegate,
    'order-ship-virtual': orderShipVirtual,
    'order-ship-merge': orderShipMerge,
    'order-supplement': orderSupplement,
    'order-ship-online': orderShipOnline,
    'order-reship': orderReship,
    'product-templates': productTemplates,
    'product-template': productTemplate,
    'product-drafts': productDrafts,
    'product-draft': productDraft,
    'stock-adjust': stockAdjust,
    'stock-alarm-set': stockAlarmSet,
    'stock-rollback-set': stockRollbackSet,
    'stock-unbind': stockUnbind,
    'stock-clear': stockClear,
    'warehouse-set': warehouseSet,
    'warehouse-priority': warehousePriority,
    'channel-copy': channelCopy,
    'direct-plan': directPlan,
    'channel-item': channelItem,
    'review-templates': reviewTemplates,
    'review-template': reviewTemplate,
    review,
    'review-reply': reviewReply,
    'review-reply-batch': reviewReplyBatch,
    'review-appeal': reviewAppeal,
    'review-note-ops': reviewNoteOps,
    'custom-crowd': customCrowd,
    'sms-template': smsTemplate,
    'crowd-insight': crowdInsight,
    'crowd-old-customer': crowdOldCustomer,
    'pricing-risk-set': pricingRiskSet,
    'coupon-end': couponEnd,
    'coupon-edit': couponEdit,
    'coupon-create': couponCreate,
    'operation-plan': operationPlan,
    'fan-group-items': fanGroupItems,
    'fan-group-write': fanGroupWrite,
    'item-notes': itemNotes,
    'item-note-set': itemNoteSet,
    'item-delete': itemDelete,
    'item-member-price': itemMemberPrice,
    'item-logistics': itemLogistics,
    'item-skus': itemSkus,
    'item-config': itemConfig,
    'publish-rule': publishRule,
    account,
    'trial-suggest': trialSuggest,
    'trial-notes': trialNotes,
    'ad-notes': adNotes,
    'trial-create': trialCreate,
};

export function usage() {
    return `xhs — Xiaohongshu platform tool layer (千帆: 商品 · 订单 · 数据中心 · 营销 · 用户 · 资金 · 乘风推广)

Usage: node bin/xhs.mjs <command> [options]

General:
  sites          list the covered sites (local)
  writes         the registered writes: what each changes, how far it reaches, how to undo it, what reads it back (local)
  doctor         check the debugged Chrome and whether a 千帆 tab is open and logged in
  endpoints      list the 乘风 endpoints extracted from the app's bundle (local)
  api            send one signed request from a 千帆 page (preview unless --execute); NOT read-only: it sends writes too
  probe          explore with ONE read request (GET or a registered read query), page or HTTP; refuses anything else before sending
  sign-check     send a read request signed and unsigned and compare the answers
  sign-audit     compare every signing profile with what its page sends now: which apps drifted, version only or the algorithm (read only)
  capture        record what a 千帆 page requests (names only by default) and check the signing
  session-export write the login state to a file for offline HTTP use (--transport http)

首页 · 商品 · 订单 · 数据中心 (read only):
  home           首页: the 关键数据 card (实时 / 近1 / 7 / 30日) with the page's definitions, 待办, 经营建议, the latest message of each group (nothing opened or read)
  home-extras    首页的其余卡片: 平台活动与横幅, 新帆计划, 友好商家权益, 入驻审核 / 新商引导 / 加入社群, 优秀账号榜 (nothing claimed, opened or dismissed)
  home-notices   首页的重要消息: the newest important messages (--limit, --days held to every row; the list is not a read)
  incentive-center 激励中心 (/app-seller/incentive-center): 流量卡, 激励效果 (--window 1 | 7 | 30 | all), 领用账号 (counts only), 激励活动 task cards (nothing claimed, no account saved)
  seller-tools   店铺工具 (/app-seller/shop-tools) cards, the shell's 资质编码映射, and 博主合作 (/app-seller/blogger-coop) permission (nothing created, applied for or paid)
  search-ops     内容 / 搜索运营: the hot-word page — the shop's 近7日 search block, the filter dictionaries and categories, the word list (tabs, filters, sort), one word's drawer (other users' notes only with --raw)
  items          商品管理 list (tabs, keyword, paging)
  product-templates  发布商品页的商品模板 (per leaf category and type: id, type, name; the content is not printed)
  product-drafts 商品管理 → 草稿箱 (id, status, type, times; a draft's name only when it starts with xhs-test, else --raw)
  item           given items with their SKUs
  item-skus      商品管理 规格视图: one SKU per row — price (分), stock per warehouse, state, category, logistics plan, sale counts; the page's filters and sort checked on the rows; --reconcile against get_skus_by_item_ids
  item-config    商品管理页的店铺级读取: item count and shop freeze, the per-shop switches (get_common_config), logistics plans, the special-date delivery window, 属性托管 status, the 缺货商品 banner (read against the list), the resource cards
  publish-rule   a category's 发布规则 (get_product_publish_rule): the 售卖价 range (分) and the most 规格 dimensions; by --category or by --item-id
  item-notes     one item's 精选笔记 / 讲解笔记: the table of linked notes, or the explainer switch and note (titles, covers and authors only with --raw)
  review-templates  评价管理的回复模板列表 (the seller's saved reply texts)
  review         one review: scores, the replies under it with their audit state, and whether it can be replied to (read only)
  task-history   商品管理 批量操作记录: the asynchronous batch tasks (批量上下架 / 删除 / 改价 / 改库存 …) with state and counts, or one task's status (--task-id); operator and file links only with --raw
  reviews        评价管理: the four pending cards, counts, the 90-day comment and 30-day share blocks, the review list with the page's filters (text and images only with --raw)
  item-opportunity 商品机会: gray flags and figures, 热门趋势 / 热门款 lists, the 商机列表, 我的报名, category options (other shops' notes and items only with --raw)
  stock          库存管理 lists (普通 / 渠道 / 活动库存): one SKU per row, stock per warehouse; --warehouses
  stock-settings 库存设置: the low-inventory alarm (低库存提醒设置) and the stock rollback strategy (库存回补设置)
  stock-log      库存变更记录 of one SKU, per warehouse, newest first (checked: running total, newest = stock now)
  warehouses     仓库管理 / 仓库优先级 lists of /app-order/warehouse/* (--kind manage | priority)
  material       商品素材: the 直播切片 and 精选笔记 tabs — gray switches, diagnosis counts, the on-shelf items with their material state, --item one item's replays and notes (links and notes only with --raw)
  store-decoration 店铺装修: the two tabs (新人券, 商品分类) with their states, the category tab's tips and tree, the new-user coupon rules, --view legacy the old series / topic / category pages (names only with --raw)
  aftersales     售后工作台 list: after-sales orders (status, type, keyword, application time, tabs); buyer data only with --raw
  logistics-abnormal 物流异常: abnormal-logistics records and the platform's counts by type; waybill number only with --raw
  shipping       发货管理 workbench: badges, priority shipping, merge orders, pickup; --list the tab's orders (online-send | self-contact)
  shipping-abnormal 发货异常: orders about to time out / timed out shipping, the five cards, --compensated (the 总罚款金额 orders)
  waybill        电子面单 application page: the shop's e-waybill state, applied carriers, available carriers
  freight-insurance 运费险 / 运费宝: whether the shop has it, the quote, the policy of given packages (--package; an unknown package is answered like one without a policy, so each order is read first)
  fulfillment-programs 履约保障与激励: 安心购 rights, 假一赔四, 极速退款, 发货激励 order shares, the 现货激励 page (--view incentive, --window, --awards) and the shop's fulfillment feature flags
  logistics-tools 物流工具: 店铺运费策略, 运费模板 (--check-usage), 地址库 (no contact or place without --raw), 物流模板, 多地址退货策略 (--strategy-id)
  freight-service 运费宝页 (/app-order/freightService): tabs, service state, quote and activities, 近1年 statistics, notice, close reasons, FAQ; --view records | items | checks | log (read only)
  guarantee-programs 假一赔四 / 坏损包赔 / 消费者权益 / 正品保障协议 pages (安心购 page is offline in the page code); --view fake-one | damage | agreement | equity
  micro-remittance 小额打款 page: the switch and the page's own words (open page, FAQ with the amount limits); --gray
  disputes       投诉纠纷: 我被投诉 / 售后纠纷 tickets by tab (--type appeal | arbitration); rows only with --raw (no ticket seen yet)
  aftersale      one after-sales order's detail: state, available actions (never pressed), progress, refund, audit; buyer data only with --raw
  aftersale-tracking  one return's package tracking: carrier, state, events (courier text, waybill number and phone only with --raw)
  aftersale-reasons   the platform's return-reason dictionary (--return-type and --name are applied on the rows: the platform ignores the parameter)
  aftersale-indicators the 售后服务指标: rejection / overdue / completion-time indicators, peers, thresholds, diagnosis (--date last1 | last7 | last30)
  aftersale-assistant  the 售后助手: strategies with their settings in the template's units, templates, summary, per-strategy detail and execution records (--view)
  aftersale-negotiation what the platform offers to answer a return: reject reasons and guidance, recommendation, negotiation scenes and reasons, express companies (--id | --all, --view)
  aftersale-arbitration a return's dispute and freight panels: arbitration records, proof photos (count), reimbursement, insurance, interception log (--id | --all, --view)
  orders         订单 list (status, time window, paging); buyer data only with --raw
  order          one package's detail; buyer data only with --raw
  data-blocks    the 数据中心 block catalog
  data           read any 数据中心 block
  shop-data      the shop's 经营总览 (or --realtime)
  item-data      数据中心 商品排行: per-item data
  overview-products 在售商品一张表: 商品管理 list × 数据中心 商品排行 of a window × published notes, checked against the 商品总览
  trade-data     数据中心 交易: 成交分析 / 账号分析 / 买手数据 / 订单明细 / 退款分析, each figure with its unit, statistics date and comparison window
  traffic-data   数据中心 流量: 流量总览
  search-data    数据中心 搜索: 搜索总览, 搜索词
  service-data   数据中心 服务: 评价 / 售后 / 物流 / 客服数据 (customer-service rows only with --raw)
  goods-data     数据中心 商品: 类目分析 / 实时商品 (today so far, the page's own endpoint)
  note-data      数据中心 笔记: 我的笔记 / 买手笔记 / 笔记蓝链
  live-data      数据中心 直播: 直播场次 (now by default) / 直播分析 / 主播分析 (--anchor)
  fair-data      数据中心 市集: figures, conversion by carrier, items, admission status, refunds
  store-data     数据中心 店铺: 店铺主页 (with the entry funnel) / 群聊数据
  market-data    数据中心 市场: 直播榜 (rows of other shops only with --raw)
  download-records 数据中心 下载中心: the export files already generated (nothing is created; operator name and file link only with --raw)
  metric-notes   数据中心 指标注释: the metric dictionary — definitions, modules, by keyword / module / id / block key
  activities     营销活动 list (--registered: 活动报名管理)
  activity       one 营销活动 with its sub-activities, requirements
  activity-signup one sub-activity's enrolment views: registrable / unregistrable / registered items, SKUs
  activity-todos 营销活动 我的待办 and 推荐报名 (the lists at the top of the activity page)
  long-term-signup one 大促长周期报名 plan: detail, timeline, protocol status, --items it offers
  coupons        优惠券 templates with the 券管理 filters (--tool, --channel, --status, --name, …)
  coupon         coupon templates by id: terms, covered items, effect data
  promotion-tools the 营销工具 page's tool cards and which share an interface
  promotions     促销 list (mkt/activity_search) with status counts
  promotion-groups 单品特价 / 满减·打折 / 赠品 lists
  live-flash     直播间秒杀 groups
  share-gift     晒单有礼 activities
  pricing-risk   优惠风险管理 counts and item list
  marketing-tools 价格优惠查询 tools and promotions
  marketing-data 营销数据 overview / tool / activities / sku-effect
  mixed-coupons  混资活动 dashboard list

店铺 (read only: nothing is marked read, appealed, rectified, reported or exported):
  shop-health    店铺体检 (state card, 风险 diagnosis, 违规管理 list with filters) · 举报用户 (scenes, reports, --blocklist) · 发货负反馈 (two natural weeks, items to fix, reward items); --view
内容 (read only: nothing is generated, published or tracked):
  demand-insight 买点洞察: the category tree (--view categories, --search), a leaf's demands, one demand's detail and its reference notes (third-party notes counted, not shown, without --raw)

用户 (read only: no crowd, plan or template is created, no message is sent, nothing is switched):
  user-assets    用户资产: the size of each user type (了解 / 兴趣 / 新客 / 老客 / 亲密) with its trend, scene, trade and pay cards; --contents the source list
  fan-group      购物粉丝团: the page's display checks and the fan-group type (asked only in its query form)
  crowds         人群运营: 官方推荐人群 / 自定义人群 with rule, estimate and insight state
  operation-plans 运营计划: the plans list (no plan seen yet: rows only with --raw)
  sms-templates  短信管理: the custom SMS templates (none seen yet: rows only with --raw)
  fan-group-items 购物粉丝团的等级 / 任务 / 早鸟购 / 专属折扣 / 粉丝团券 (the ids fan-group-write needs; levels and tasks read live, no activity or coupon row seen yet)

资金 (read only: nothing is withdrawn, recharged, bound or exported):
  funds          货款资金: balances (店铺余额 / 支付宝 / 微信), after-sale frozen amount, 动账明细; --view withdrawals | frozen
  deposit        店铺保证金: the deposit account, its parts and its records
  settle-bills   结算账单: 结算明细 (--view settled) or 待结算 (--view pending), each money column in 元 with its 分

买手 (read only: nothing is opened, invited, audited, ended or exported; the buyers of the square and the data report's anchors and packages are counted, rows only with --raw):
  buyer-coop     买手合作: --view shell | goods (商品合作) | square (买手广场) | samples (合作管理) | data (买手数据); all by default
  direct-plans   买手合作 → 定向计划: the plan groups, --group-id one group with its items and commissions, --task-id a task, --find-buyer a buyer (the buyers are third-party: counts, --raw shows them)
  channel-items  商品管理 → 渠道商品: the list, --pick the 创建渠道品 main-item picker (the drawer), --item-id one channel item (title, 导购短标题, customised fields, SKU prices), --main-item a main item's view (can a channel item be made from it, the rules of the three fields)

写入 (商品 · 评价 · 用户; preview unless --execute — each sends ONE registered request, never retried, and reads the result back; "xhs writes" lists what each can change):
  item-price     change the 售卖价 / 市场价 of SKUs of one item (write; buyer-visible; verified live 2026-10-09; clearing the 市场价 does not work)
  item-shelf     上架 / 下架 one item or some of its SKUs (write; buyer-visible; verified live 2026-10-09)
  item-note-set  change one item's 精选笔记 (the table is saved whole: --add / --remove / --replace / --clear) or 讲解笔记 (--enable / --disable / --note-id) (write; buyer-visible; not yet verified live)
  item-delete    DELETE one item or some SKUs of one item (write; buyer-visible; IRREVERSIBLE — no restore, ids are not reused; verified live for a 渠道商品 as a whole only, 2026-10-19)
  item-member-price  set (--set 元) or cancel (--cancel) the 会员价 of one SKU that already has one (write; buyer-visible; not yet verified live)
  item-logistics  set the 物流模板 + 发货时间 (--plan, --delivery) or the 运费模板 (--shipping-template, --weight-kg) of one item (write; buyer-visible; not yet verified live)
  product-template  create / rename / delete one product template of a leaf category (write; internal, only the seller sees it; verified live 2026-10-09)
  product-draft  create / retitle / delete one 草稿箱 draft named xhs-test… (write; internal, only the seller sees it; not yet verified live)
  stock-adjust   change the stock of one SKU in one warehouse by a ±n change, or to n (write; buyer-visible; verified live 2026-10-09)
  stock-alarm-set   the low-inventory alarm: on with a threshold, or off (write; shop setting; verified live 2026-10-09)
  stock-rollback-set  the stock rollback choice for orders closed before they ship (write; shop setting; verified live 2026-10-09)
  stock-unbind   take one warehouse off one multi-warehouse SKU (write; buyer-visible; the SKU is no longer sold from it; not yet verified live)
  stock-clear    clear the stock of one multi-warehouse SKU in one warehouse, or in all of them (write; buyer-visible; cannot be put back from here; not yet verified live)
  warehouse-set  create a seller warehouse (never deletable), edit one, or set its delivery areas (write; config; not yet verified live)
  warehouse-priority  set, re-order or delete the warehouse priority of one delivery area (write; config; not yet verified live)
  channel-copy   import main items (or SKUs) as new 渠道商品 — an asynchronous task, not idempotent (write; buyer-visible; not yet verified live)
  direct-plan    定向计划: create / update / stop / delete a plan group, add / re-rate / remove its items, --action coupon an item's 专属券 (MONEY; not yet sent for real) — BINDING commissions, create answers a task, stop cannot be undone (write; buyer-visible; all seven writes run for real on a test group 2026-10-20 and accepted over direct HTTP)
  channel-item   渠道商品: create one from a main item with its own 商品标题 / 导购短标题 / 售价, change those, or delete it — create answers a task and is NOT idempotent, delete cannot be undone (write; buyer-visible; page transport only; verified live 2026-10-19: create, price / title / 短标题 edits, delete)
  aftersale-delay  extend one after-sales order's handling time limit (write; buyer-visible; only when the platform offers the button; cannot be shortened; not yet verified live)
  aftersale-agree  agree to one after-sales order: refund it (3 forms, MONEY, cannot be undone) or accept its return / exchange with the seller's address (write; only when the platform offers the button; not yet verified live)
  aftersale-reject refuse one after-sales order with a reason and words (write; reaches the buyer at once, cannot be taken back; only when the platform offers the button and the reason needs no photos; not yet verified live)
  aftersale-exchange  the logistics steps of one after-sales order: receive / ship an exchange, edit its waybill, fill in the buyer's return waybill (write; reaches the buyer, a receipt cannot be taken back; only when the platform offers the button; not yet verified live)
  aftersale-auto  set an automatic action on one after-sales order: refund on sign, direct refund, refund after the parcel is back, auto-refuse (write; MONEY now or later, no page switches it off; only when the platform offers the button; not yet verified live)
  aftersale-intercept  ask the carrier to intercept the parcel of one shipped refund-only order (write; only with --intercept and when the platform offers the button; may cost a carrier fee, cannot be undone; not yet verified live)
  aftersale-negotiate offer the buyer of one after-sales order a changed plan, or change that offer once (write; reaches the buyer at once, cannot be taken back; --scene, only when the platform offers the way in; not yet verified live)
  aftersale-evidence write to the platform about an order it stepped into: a message or a supplementary proof (write; goes into the arbitration, cannot be taken back; only when the platform offers the button; not yet verified live)
  aftersale-freight-claim answer the buyer's claim for the return freight: agree = refund + pay the freight (write; MONEY, cannot be undone; modify / reject need a proof photo and are refused; not yet verified live)
  aftersale-appeal appeal a ruling the platform made on an after-sales order, --list reads the duties (write; to the platform, cannot be withdrawn; not yet verified live)
  aftersale-assistant-set switch one 售后助手 strategy on / off or delete it (write; an enabled strategy refunds by itself: MONEY, standing; enable / disable undo each other; not yet verified live)
  order-mark     set the colour / note of one package's seller mark (write; internal, the seller's own; overwrites what an ERP may have written; not yet verified live)
  order-express-set  change the carrier / waybill number of one shipped order's delivery package (write; reaches the buyer, who sees the waybill at once; not yet verified live)
  pickup-cancel  cancel one online pickup order before the courier takes the parcel (write; reaches the buyer, cannot be undone; not yet verified live)
  order-ship     ship one order by your own logistics: one waybill, several (拆包) or 无物流发货 (write; reaches the buyer at once, no page can revoke a shipment, rejects pending 未发货仅退款 applications; not yet verified live)
  promotion-group-state  暂停 / 继续 / 删除 one 单品特价 or 限时抢购, 结束 one 定金预售 (write; buyer-visible, delete / end cannot be undone; long task for pause / continue; not yet verified live)
  live-flash-state  暂停 / 继续 / 删除 one 直播间秒杀 (write; buyer-visible, delete cannot be undone; the page's rules by generation; not yet verified live)
  activity-withdraw  withdraw one registration of a sub-activity (撤销报名) (write; buyer-visible; a 活动中 registration goes under review; not yet verified live)
  activity-edit  change one registration's 活动价 / 活动库存 / form (修改设置; after approval price only down, stock only up) or send its 价格反馈 --appeal (write; money; not yet verified live)
  activity-carry  carry 双十一 registrations into the 返场 window (一键延期; the page's two sub-activities only) (write; buyer-visible; not yet verified live)
  price-guarantee  买贵必赔 / 价优: enroll / cancel SKUs, the standing 自动报名 switch, change one SKU's price to the 价优达标价; --action status reads (write; money; not yet verified live)
  activity-enroll  enrol one SKU (or item) into a 营销活动 sub-activity at a price and stock (write; money, buyer-visible once 活动中; the page's gates are read first; not yet verified live)
  activity-sign  sign an activity agreement / open the shop's service guarantees / sign the 长周期报名 agreement (write; money, NOT undoable; not yet verified live)
  activity-delegate  大促长周期报名 (托管): enrol a SKU for every later 大促, edit the preset prices, withdraw, list records (write; money, standing; not yet verified live)
  order-ship-virtual  ship one 虚拟充值 order with the fixed content 充值成功 after the page's confirm dialog (--confirm-recharged) (write; reaches the buyer at once, no page can revoke a shipment; not yet verified live)
  order-ship-merge  ship ONE merge group of the platform's 合并订单 (all its orders, 2 to 10) with one carrier and one waybill number (write; reaches every buyer at once, no page can revoke a shipment; not yet verified live)
  order-supplement  add new waybills to one shipped order without an after-sale: 补发 (write; the platform tells the buyer at once, no page takes it back; not yet verified live)
  order-ship-online  ship by 在线寄件: book a courier for one order (整单 / 拆单) or a merge group (write; a REAL pickup, the fee is taken from the shop balance after it, no page revokes the shipment; needs --agree-pickup-agreement; not yet verified live)
  order-reship   replace the waybill of an order shipped by 在线寄件: 取消并重发 / 重新发货 with a new booking (--online) or the seller's own waybill (write; the old waybill is cancelled for good, no page takes it back; not yet verified live)
  review-reply   reply to one review (write; buyer-visible once audited, cannot be edited or deleted; not yet verified live)
  review-reply-batch  reply to up to 10 reviews with one text (write; buyer-visible once audited, cannot be edited or deleted; the page shows no result per review, the read-back does; not yet verified live)
  review-appeal  appeal one review: create an ARK_EVALUATION_APPEAL ticket from the platform's template (write; buyer-visible if upheld, no way to withdraw; an image field is not built; not yet verified live)
  review-note-ops  置顶 / 精选 a 晒单笔记 of the 评价管理 page, or 批量精选 up to 10 (write; buyer-visible; the page has it offline when NOTE_MATERIAL is "true"; not yet verified live)
  review-template   add / update / delete one reply template (write; internal, nothing a buyer sees; verified live 2026-10-09)
  custom-crowd   create or delete a 自定义人群 (write; internal: a saved rule that reaches no buyer; verified live 2026-10-09)
  sms-template   create or delete one custom 短信模板 (write; internal: the platform reviews it and nothing is sent; delete only a 已拒绝 one; not yet verified live)
  crowd-insight  ask for the 画像 of one 自定义人群 (write; internal, for the seller's own eyes; about ten minutes, cannot be cancelled; not yet verified live)
  crowd-old-customer  edit ONE tier of the official 老客 tiers (write; shop setting: bound coupons follow; the account checked has no such tiers; not yet verified live)
  pricing-risk-set  the 优惠风险管理 settings that only move risk warnings: the shop-wide lowest discount, one SKU's red line, one SKU's warning off / on (write; shop setting, no price changes; not yet verified live)
  coupon-create  create one 全网自动推广券 (1001) or 店铺新客券 (48): live from the claim window, the seller bears the face value; the preview shows the maximum exposure (write; money; not yet verified live)
  operation-plan create or 终止 one 运营计划: an SMS (optionally with a 薯券) to every member of a crowd at the send time, billed per message per recipient — the preview cannot say who or how much, --execute reads it and refuses what is unknown (write; buyer contact + money; not yet verified live)
  fan-group-write change ONE thing of the 购物粉丝团: a 早鸟购 / 专属折扣 (create, edit, end), a 粉丝团券 (create, end, 自动续期 / 到期提醒), the names, an intimacy task (write; fan-visible prices and coupons the seller bears; not yet verified live)
  coupon-edit    change one 待领取 / 领取中 coupon template (the page saves the whole form; an ongoing one's stock may only go up) (write; money; not yet verified live)
  coupon-end     end one coupon template: buyers can no longer claim it, cannot be undone (write; buyer-visible; not yet verified live)

乘风推广 (reads run directly; writes need --execute):
  campaigns      推广管理 campaign list
  campaign       one 全域推广 campaign's settings
  ad-report      乘风 推广数据 reports by page (--report simple | standard | storewide | overall | live) and tab (--source), every figure typed by the page's metric dictionary
  ad-overview    乘风 推广数据 → 整体概览: the consumption cards (推广汇总 / 标准投 / 简单投 / 店铺托管) with their chain ratios
  campaign-status  pause / resume / delete campaigns (write; not yet verified live)
  campaign-edit  change one setting of one campaign: budget, ROI, dates, name, 新客快投, 智能优惠券 (write; money; not yet verified live)
  campaign-batch-edit  change the budget or the ROI of many campaigns in one run: grouped requests, a read-back per campaign, stops at the first bad group (write; money; not yet verified live)
  campaign-batch-status  pause many campaigns in one run: grouped requests, a read-back per campaign, a group that is not all paused does not end the run (write; money; not yet verified live)
  standard-create  create one 标准投 商品推广 campaign like the 创编 page (write; money, delivers at once; not yet verified live)
  account        ad account identity, balance and new-customer status
  trial-suggest  the 新客试投 page's ROI / budget suggestions
  trial-notes    recommended notes and the r2MaterialSetting a 全域推广 create needs
  ad-notes       the notes a campaign can be promoted with (the 选择笔记 picker) and the products each is related to
  trial-create   create a 全域推广 campaign like the 新客试投 page (write)

Requests are made inside a tab of the operator's Chrome-Debug (XHS_CDP_ENDPOINT, default
http://127.0.0.1:9222). Run "<command> --help" for its options.
Exit codes: 0 ok, 1 failure or risk control, 2 usage / refused before sending, 77 login problem, 130 interrupted.
`;
}

function emit(result, outFile, io, { sensitive = false } = {}) {
    const text = `${JSON.stringify(result, null, 2)}\n`;
    if (outFile) {
        // A result flagged sensitive (cookies, tokens, buyer data) is written owner-only, also over an existing file;
        // if that cannot be guaranteed the write is refused and the result is not printed anywhere else.
        if (sensitive) {
            const { mode } = writeOwnerOnly(outFile, text);
            io.stderr.write(`wrote ${outFile} (mode ${mode.toString(8)}: it holds credentials/personal data)\n`);
        } else {
            fs.writeFileSync(outFile, text);
            io.stderr.write(`wrote ${outFile}\n`);
        }
    } else {
        io.stdout.write(text);
    }
}

export async function main(argv, io = { stdout: process.stdout, stderr: process.stderr, env: process.env }) {
    const [name, ...rest] = argv;
    if (!name || name === 'help' || name === '--help' || name === '-h') {
        io.stdout.write(usage());
        return EXIT.OK;
    }
    const cmd = COMMANDS[name];
    try {
        if (!cmd) throw usageError(`unknown command "${name}"`, `Commands: ${Object.keys(COMMANDS).join(', ')}.`);
        const { opts, positionals } = parseArgs(rest, { help: { type: 'boolean' }, ...cmd.options });
        if (opts.help) {
            io.stdout.write(cmd.help);
            return EXIT.OK;
        }
        if (positionals.length > 0) throw usageError(`unexpected argument "${positionals[0]}"`);
        const ctx = { env: io.env, note: (m) => io.stderr.write(`${m}\n`) };
        const out = await cmd.run(opts, ctx);
        emit(out.result, opts.out, io, { sensitive: Boolean(out.sensitive) });
        return out.exitCode ?? EXIT.OK;
    } catch (err) {
        if (err instanceof XhsError) {
            io.stderr.write(`${redactString(err.message)}\n`);
            if (err.hint) io.stderr.write(`hint: ${redactString(err.hint)}\n`);
            return err.exitCode;
        }
        io.stderr.write(`[INTERNAL] ${redactString(String(err?.stack || err))}\n`);
        return EXIT.FAILURE;
    }
}

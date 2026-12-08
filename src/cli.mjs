// Command dispatch, output and exit codes.

import fs from 'node:fs';
import { parseArgs } from './args.mjs';
import { DyError, EXIT, usageError } from './errors.mjs';
import { LIST_OUTPUT, LIST_OUTPUT_OPTIONS, listOutputOf, openNdjson, shapeResult } from './list-output.mjs';
import { jsonSafe, writeMayHaveLeft } from './write-plan.mjs';
import { onInterrupt } from './interrupt.mjs';
import { declareInvocation } from './write-transports.mjs';
import * as api from './commands/api.mjs';
import * as capture from './commands/capture.mjs';
import * as doctor from './commands/doctor.mjs';
import * as signCheck from './commands/sign-check.mjs';
import * as sites from './commands/sites.mjs';
import * as qcUniCampaigns from './commands/qianchuan/uni-campaigns.mjs';
import * as qcCampaigns from './commands/qianchuan/campaigns.mjs';
import * as qcMaterials from './commands/qianchuan/materials.mjs';
import * as qcAudiencePackages from './commands/qianchuan/audience-packages.mjs';
import * as qcAutoRules from './commands/qianchuan/auto-rules.mjs';
import { toolsCommands as qcToolsCommands } from './commands/qianchuan/tools-commands.mjs';
import * as qcAwemeAccounts from './commands/qianchuan/aweme-accounts.mjs';
import * as qcAwemeAuthApply from './commands/qianchuan/aweme-auth-apply.mjs';
import * as qcBalance from './commands/qianchuan/balance.mjs';
import * as qcBatchTasks from './commands/qianchuan/batch-tasks.mjs';
import * as qcBoost from './commands/qianchuan/boost.mjs';
import * as qcBudget from './commands/qianchuan/budget.mjs';
import * as qcCampaignDetail from './commands/qianchuan/campaign-detail.mjs';
import * as qcDiagnosis from './commands/qianchuan/diagnosis.mjs';
import * as qcGuideProducts from './commands/qianchuan/guide-products.mjs';
import * as qcQuota from './commands/qianchuan/quota.mjs';
import * as qcReport from './commands/qianchuan/report.mjs';
import * as qcMaterialAtlases from './commands/qianchuan/material-atlases.mjs';
import * as qcMaterialDelete from './commands/qianchuan/material-delete.mjs';
import * as qcMaterialDetail from './commands/qianchuan/material-detail.mjs';
import * as qcMaterialRename from './commands/qianchuan/material-rename.mjs';
import * as qcMaterialTagCreate from './commands/qianchuan/material-tag-create.mjs';
import * as qcMaterialTagDelete from './commands/qianchuan/material-tag-delete.mjs';
import * as qcMaterialTags from './commands/qianchuan/material-tags.mjs';
import * as qcMaterialTagsSet from './commands/qianchuan/material-tags-set.mjs';
import * as compassCoreIndex from './commands/compass/core-index.mjs';
import * as compassRefund from './commands/compass/refund.mjs';
import * as compassCardList from './commands/compass/card-list.mjs';
import * as compassCardRank from './commands/compass/card-rank.mjs';
import * as compassContent from './commands/compass/content.mjs';
import * as compassProductFlowConversion from './commands/compass/product-flow-conversion.mjs';
import * as compassProductFlowFunnel from './commands/compass/product-flow-funnel.mjs';
import * as compassProductFlowOverview from './commands/compass/product-flow-overview.mjs';
import * as compassProductFlowSources from './commands/compass/product-flow-sources.mjs';
import * as compassProductList from './commands/compass/product-list.mjs';
import * as compassRankCategories from './commands/compass/rank-categories.mjs';
import * as compassRankLive from './commands/compass/rank-live.mjs';
import * as compassRankProduct from './commands/compass/rank-product.mjs';
import * as compassRankShop from './commands/compass/rank-shop.mjs';
import * as compassRankTalent from './commands/compass/rank-talent.mjs';
import * as compassRankVideo from './commands/compass/rank-video.mjs';
import * as compassRefundBreakdown from './commands/compass/refund-breakdown.mjs';
import * as compassRefundCarriers from './commands/compass/refund-carriers.mjs';
import * as compassRefundCompose from './commands/compass/refund-compose.mjs';
import * as compassRefundDirection from './commands/compass/refund-direction.mjs';
import * as compassRefundProducts from './commands/compass/refund-products.mjs';
import * as compassRefundRank from './commands/compass/refund-rank.mjs';
import * as compassRefundRealtime from './commands/compass/refund-realtime.mjs';
import * as compassRefundTrend from './commands/compass/refund-trend.mjs';
import * as compassSearchOverview from './commands/compass/search-overview.mjs';
import * as compassSearchShopRank from './commands/compass/search-shop-rank.mjs';
import * as compassSearchTerms from './commands/compass/search-terms.mjs';
import * as compassSearchTrend from './commands/compass/search-trend.mjs';
import * as compassSettlementAdItems from './commands/compass/settlement-ad-items.mjs';
import * as compassSettlementAds from './commands/compass/settlement-ads.mjs';
import * as compassSettlementBreakdown from './commands/compass/settlement-breakdown.mjs';
import * as compassSettlementOverview from './commands/compass/settlement-overview.mjs';
import * as compassSettlementSummary from './commands/compass/settlement-summary.mjs';
import * as compassSettlementTrend from './commands/compass/settlement-trend.mjs';
import * as compassSettlement from './commands/compass/settlement.mjs';
import * as compassTradeBreakdown from './commands/compass/trade-breakdown.mjs';
import * as compassTradeContent from './commands/compass/trade-content.mjs';
import * as compassTradeTerminals from './commands/compass/trade-terminals.mjs';
import * as compassTradeTrend from './commands/compass/trade-trend.mjs';
import * as compassTrade from './commands/compass/trade.mjs';
import * as compassTrend from './commands/compass/trend.mjs';
import * as compassAccountList from './commands/compass/account-list.mjs';
import * as compassAccountTrade from './commands/compass/account-trade.mjs';
import * as compassAccountTradeTrend from './commands/compass/account-trade-trend.mjs';
import * as compassActivityList from './commands/compass/activity-list.mjs';
import * as compassPromotionCoupons from './commands/compass/promotion-coupons.mjs';
import * as compassPromotionData from './commands/compass/promotion-data.mjs';
import * as compassPromotionReview from './commands/compass/promotion-review.mjs';
import * as compassPromotionTools from './commands/compass/promotion-tools.mjs';
import * as compassAftersalesCore from './commands/compass/aftersales-core.mjs';
import * as compassAftersalesHandling from './commands/compass/aftersales-handling.mjs';
import * as compassAftersalesOperators from './commands/compass/aftersales-operators.mjs';
import * as compassAftersalesProducts from './commands/compass/aftersales-products.mjs';
import * as compassAftersalesTips from './commands/compass/aftersales-tips.mjs';
import * as compassCustomerCore from './commands/compass/customer-core.mjs';
import * as compassCustomerIntent from './commands/compass/customer-intent.mjs';
import * as compassCustomerIntentDetail from './commands/compass/customer-intent-detail.mjs';
import * as compassCustomerStaff from './commands/compass/customer-staff.mjs';
import * as compassCustomerTips from './commands/compass/customer-tips.mjs';
import * as compassExperienceMetrics from './commands/compass/experience-metrics.mjs';
import * as compassExperienceRights from './commands/compass/experience-rights.mjs';
import * as compassExperienceScore from './commands/compass/experience-score.mjs';
import * as compassLogisticsOverview from './commands/compass/logistics-overview.mjs';
import * as compassLogisticsTrend from './commands/compass/logistics-trend.mjs';
import * as compassLogisticsBreakdown from './commands/compass/logistics-breakdown.mjs';
import * as compassLogisticsTimeout from './commands/compass/logistics-timeout.mjs';
import * as compassCardTrafficCore from './commands/compass/card-traffic-core.mjs';
import * as compassProductThresholds from './commands/compass/product-thresholds.mjs';
import * as compassProductFlowTrend from './commands/compass/product-flow-trend.mjs';
import * as compassProductFlowLossCard from './commands/compass/product-flow-loss-card.mjs';
import * as compassProductFlowLoss from './commands/compass/product-flow-loss.mjs';
import * as compassCategoryPriceBands from './commands/compass/category-price-bands.mjs';
import * as compassCategoryPriceProducts from './commands/compass/category-price-products.mjs';
import * as compassIndexConfig from './commands/compass/index-config.mjs';
import * as compassHomepageModules from './commands/compass/homepage-modules.mjs';
import * as compassCompetitorMine from './commands/compass/competitor-mine.mjs';
import * as compassCompetitors from './commands/compass/competitors.mjs';
import * as compassCategoryDigCards from './commands/compass/category-dig-cards.mjs';
import * as compassCoreCrowd from './commands/compass/core-crowd.mjs';
import * as compassCrowdCompare from './commands/compass/crowd-compare.mjs';
import * as compassTalentAudience from './commands/compass/talent-audience.mjs';
import * as compassTalentList from './commands/compass/talent-list.mjs';
import * as compassTalentOverview from './commands/compass/talent-overview.mjs';
import * as compassTalentSearch from './commands/compass/talent-search.mjs';
import * as compassLiveAccounts from './commands/compass/live-accounts.mjs';
import * as compassLiveReview from './commands/compass/live-review.mjs';
import * as compassVideoTrend from './commands/compass/video-trend.mjs';
import * as compassVideoCore from './commands/compass/video-core.mjs';
import * as compassVideoAuthors from './commands/compass/video-authors.mjs';
import * as compassVideoList from './commands/compass/video-list.mjs';
import * as compassVideoProducts from './commands/compass/video-products.mjs';
import * as compassVideoFlowSource from './commands/compass/video-flow-source.mjs';
import * as compassVideoDistribution from './commands/compass/video-distribution.mjs';
import * as compassVideoSupply from './commands/compass/video-supply.mjs';
import * as compassVideoTop from './commands/compass/video-top.mjs';
import * as compassVideoHotspot from './commands/compass/video-hotspot.mjs';
import * as compassVideoAfterWatch from './commands/compass/video-after-watch.mjs';
import * as compassVideoAfterWatchCounts from './commands/compass/video-after-watch-counts.mjs';
import * as compassFollowProduct from './commands/compass/follow-product.mjs';
import * as compassUnfollowProduct from './commands/compass/unfollow-product.mjs';
import * as compassTrackCompetitor from './commands/compass/track-competitor.mjs';
import * as compassCompetitorFeature from './commands/compass/competitor-feature.mjs';
import * as compassProductThresholdsSet from './commands/compass/product-thresholds-set.mjs';
import * as compassIndexConfigSet from './commands/compass/index-config-set.mjs';
import * as compassHomepageModulesSet from './commands/compass/homepage-modules-set.mjs';
import * as compassCardTrafficSources from './commands/compass/card-traffic-sources.mjs';
import * as compassHomeRank from './commands/compass/home-rank.mjs';
import * as compassHomeExperience from './commands/compass/home-experience.mjs';
import * as compassSearchEffect from './commands/compass/search-effect.mjs';
import * as compassDateWindows from './commands/compass/date-windows.mjs';
import * as compassSearchDiagnosis from './commands/compass/search-diagnosis.mjs';
import * as compassRefundComposeChart from './commands/compass/refund-compose-chart.mjs';
import * as compassAdMaterialRank from './commands/compass/ad-material-rank.mjs';
import * as compassRankShopBenchmark from './commands/compass/rank-shop-benchmark.mjs';
import * as fxgProducts from './commands/fxg/products.mjs';
import * as fxgOrders from './commands/fxg/orders.mjs';
import * as fxgStock from './commands/fxg/stock.mjs';
import * as fxgCategories from './commands/fxg/categories.mjs';
import * as fxgChanceCards from './commands/fxg/chance-cards.mjs';
import * as fxgChancePeerGoods from './commands/fxg/chance-peer-goods.mjs';
import * as fxgChanceRank from './commands/fxg/chance-rank.mjs';
import * as fxgChanceStatistics from './commands/fxg/chance-statistics.mjs';
import * as fxgChanceUserSelect from './commands/fxg/chance-user-select.mjs';
import * as fxgFreightTemplates from './commands/fxg/freight-templates.mjs';
import * as fxgMarketingData from './commands/fxg/marketing-data.mjs';
import * as fxgMarketingMoneyoff from './commands/fxg/marketing-moneyoff.mjs';
import * as fxgMarketingMultiDeduction from './commands/fxg/marketing-multi-deduction.mjs';
import * as fxgMarketingPrecisionTemplates from './commands/fxg/marketing-precision-templates.mjs';
import * as fxgMarketingProductActivities from './commands/fxg/marketing-product-activities.mjs';
import * as fxgMarketingTools from './commands/fxg/marketing-tools.mjs';
import * as fxgMenu from './commands/fxg/menu.mjs';
import * as fxgOrderCounts from './commands/fxg/order-counts.mjs';
import * as fxgProductCounts from './commands/fxg/product-counts.mjs';
import * as fxgStockDiagnose from './commands/fxg/stock-diagnose.mjs';
import * as fxgOrderRemark from './commands/fxg/order-remark.mjs';
import * as fxgOrderRemarks from './commands/fxg/order-remarks.mjs';
import * as fxgProductDelete from './commands/fxg/product-delete.mjs';
import * as fxgProductRecycleBin from './commands/fxg/product-delete-bin.mjs';
import * as fxgProductPurge from './commands/fxg/product-delete-purge.mjs';
import * as fxgProductRecover from './commands/fxg/product-delete-recover.mjs';
import * as fxgProductOffline from './commands/fxg/product-offline.mjs';
import * as fxgProductOnline from './commands/fxg/product-shelf-online.mjs';
import * as fxgProductStatus from './commands/fxg/product-status.mjs';
import * as fxgShipDelayRule from './commands/fxg/ship-delay-rule.mjs';
import * as fxgSkuList from './commands/fxg/sku-list.mjs';
import * as fxgSkuPrices from './commands/fxg/sku-prices.mjs';
import * as fxgStockSet from './commands/fxg/stock-set.mjs';
import * as fxgPriceSet from './commands/fxg/price-set.mjs';
import * as fxgStockRefill from './commands/fxg/stock-refill.mjs';
import * as fxgStockRefillExchange from './commands/fxg/stock-refill-exchange.mjs';
import * as fxgStockRefillFlow from './commands/fxg/stock-refill-flow.mjs';
import * as fxgStockAlarms from './commands/fxg/stock-alarms.mjs';
import * as fxgStockAlarmSet from './commands/fxg/stock-alarm-set.mjs';
import * as fxgStockAlarmDelete from './commands/fxg/stock-alarm-delete.mjs';
import * as fxgStockAlarmSwitch from './commands/fxg/stock-alarm-switch.mjs';
import * as fxgStockAlarmRecords from './commands/fxg/stock-alarm-records.mjs';
import * as fxgStockHotAlarms from './commands/fxg/stock-hot-alarms.mjs';
import * as fxgStockHotAlarmSet from './commands/fxg/stock-hot-alarm-set.mjs';
import * as fxgStockHotAlarmDelete from './commands/fxg/stock-hot-alarm-delete.mjs';
import * as fxgStockHotAlarmGlobal from './commands/fxg/stock-hot-alarm-global.mjs';
import * as fxgStockAlarmProducts from './commands/fxg/stock-alarm-products.mjs';
import * as fxgProductPublishCancel from './commands/fxg/product-shelf-cancel.mjs';
import * as fxgCanCreateGood from './commands/fxg/create-can-create-good.mjs';
import * as fxgCategoryDetail from './commands/fxg/create-category-detail.mjs';
import * as fxgCategorySearch from './commands/fxg/create-category-search.mjs';
import * as fxgProductDraftDelete from './commands/fxg/create-draft-delete.mjs';
import * as fxgProductEdit from './commands/fxg/create-edit-product.mjs';
import * as fxgProductImageUpload from './commands/fxg/create-image-upload.mjs';
import * as fxgProductCreate from './commands/fxg/product-create.mjs';
import * as fxgProductSchema from './commands/fxg/product-create-schema.mjs';
import * as fxgMoneyoffActivities from './commands/fxg/moneyoff-activities.mjs';
import * as fxgMoneyoffDetail from './commands/fxg/moneyoff-detail.mjs';
import * as fxgMoneyoffDisable from './commands/fxg/moneyoff-disable.mjs';
import * as fxgLimitsalesActivities from './commands/fxg/limitsales-activities.mjs';
import * as fxgLimitsalesDisable from './commands/fxg/limitsales-disable.mjs';
import * as fxgCoupons from './commands/fxg/coupons.mjs';
import * as fxgCouponDetail from './commands/fxg/coupon-detail.mjs';
import * as fxgCouponDisable from './commands/fxg/coupon-disable.mjs';
import * as fxgProductsTab from './commands/fxg/products-tab.mjs';
import * as fxgWarehouses from './commands/fxg/warehouses.mjs';
import * as fxgChannelGoodsList from './commands/fxg/channel-goods-list.mjs';
import * as fxgChannelGoodsCreate from './commands/fxg/channel-goods-create.mjs';
import * as fxgChannelGoodsBind from './commands/fxg/channel-goods-bind.mjs';
import * as fxgChannelGoodsStatus from './commands/fxg/channel-goods-status.mjs';
import * as fxgChannelGoodsDelete from './commands/fxg/channel-goods-delete.mjs';
import * as fxgChannelGoodsUpdate from './commands/fxg/channel-goods-update.mjs';
import * as buyinPromotions from './commands/buyin/promotions.mjs';
import * as buyinAuthorsLive from './commands/buyin/authors-live.mjs';
import * as buyinAuthorsRank from './commands/buyin/authors-rank.mjs';
import * as buyinAuthorsSearch from './commands/buyin/authors-search.mjs';
import * as buyinAuthorsSquare from './commands/buyin/authors-square.mjs';
import * as buyinCrmAuthors from './commands/buyin/crm-authors.mjs';
import * as buyinDataContent from './commands/buyin/data-content.mjs';
import * as buyinDataFinancialOrders from './commands/buyin/data-financial-orders.mjs';
import * as buyinDataOperating from './commands/buyin/data-operating.mjs';
import * as buyinDataSelection from './commands/buyin/data-selection.mjs';
import * as buyinDataUser from './commands/buyin/data-user.mjs';
import * as buyinDeliveredProducts from './commands/buyin/delivered-products.mjs';
import * as buyinInstitutions from './commands/buyin/institutions.mjs';
import * as buyinPeerCategories from './commands/buyin/peer-categories.mjs';
import * as buyinPeerShops from './commands/buyin/peer-shops.mjs';
import * as buyinSampleOrders from './commands/buyin/sample-orders.mjs';
import * as buyinSampleStatusCounts from './commands/buyin/sample-status-counts.mjs';
import * as buyinAutoLaunchConf from './commands/buyin/auto-launch-conf.mjs';
import * as buyinCosRatioLimits from './commands/buyin/cos-ratio-limits.mjs';
import * as buyinExclusivePlans from './commands/buyin/exclusive-plans.mjs';
import * as buyinLadderPlans from './commands/buyin/ladder-plans.mjs';
import * as buyinSteppedPlans from './commands/buyin/stepped-plans.mjs';
import * as buyinTargetingPlans from './commands/buyin/targeting-plans.mjs';
import * as buyinPromotionAutoLaunch from './commands/buyin/promotion-auto-launch.mjs';
import * as buyinPromotionAutoRecover from './commands/buyin/promotion-auto-recover.mjs';
import * as buyinPromotionCircleSuggestions from './commands/buyin/promotion-circle-suggestions.mjs';
import * as buyinPromotionClose from './commands/buyin/promotion-close.mjs';
import * as buyinPromotionCosRatio from './commands/buyin/promotion-cos-ratio.mjs';
import * as buyinPromotionCreate from './commands/buyin/promotion-create.mjs';
import * as buyinPromotionDelete from './commands/buyin/promotion-delete.mjs';
import * as buyinPromotionFeatures from './commands/buyin/promotion-features.mjs';
import * as buyinPromotionHighlights from './commands/buyin/promotion-highlights.mjs';
import * as buyinPromotionLowCosEdit from './commands/buyin/promotion-low-cos-edit.mjs';
import * as buyinPromotionLowCosNotice from './commands/buyin/promotion-low-cos-notice.mjs';
import * as buyinPromotionLowCosStrategies from './commands/buyin/promotion-low-cos-strategies.mjs';
import * as buyinPromotionMigrationProducts from './commands/buyin/promotion-migration-products.mjs';
import * as buyinPromotionMigrationResult from './commands/buyin/promotion-migration-result.mjs';
import * as buyinPromotionOpen from './commands/buyin/promotion-open.mjs';
import * as buyinPromotionOverview from './commands/buyin/promotion-overview.mjs';
import * as buyinPromotionRecover from './commands/buyin/promotion-recover.mjs';
import * as buyinPromotionRiskCreators from './commands/buyin/promotion-risk-creators.mjs';
import * as buyinPromotionRiskShield from './commands/buyin/promotion-risk-shield.mjs';
import * as buyinPromotionStrategies from './commands/buyin/promotion-strategies.mjs';
import * as buyinPromotionStrategyClose from './commands/buyin/promotion-strategy-close.mjs';
import * as buyinPromotionStrategyCosRatio from './commands/buyin/promotion-strategy-cos-ratio.mjs';
import * as buyinPromotionStrategyCreate from './commands/buyin/promotion-strategy-create.mjs';
import * as buyinPromotionStrategyDelete from './commands/buyin/promotion-strategy-delete.mjs';
import * as buyinPromotionStrategyRecover from './commands/buyin/promotion-strategy-recover.mjs';
import * as buyinPromotionStrategyState from './commands/buyin/promotion-strategy-state.mjs';
import * as buyinPromotionTips from './commands/buyin/promotion-tips.mjs';
import * as buyinPromotionUnpromoted from './commands/buyin/promotion-unpromoted.mjs';
import * as buyinSampleFreeRule from './commands/buyin/sample-free-rule.mjs';
import * as buyinSampleBuyRule from './commands/buyin/sample-buy-rule.mjs';
import * as buyinSampleAutoFreeClose from './commands/buyin/sample-auto-free-close.mjs';
import * as buyinSampleAuditApprove from './commands/buyin/sample-audit-approve.mjs';
import * as buyinSampleAuditReject from './commands/buyin/sample-audit-reject.mjs';
import * as buyinPlanTargetingStop from './commands/buyin/plan-targeting-stop.mjs';
import * as buyinPlanTargetingResume from './commands/buyin/plan-targeting-resume.mjs';
import * as buyinPlanTargetingDelete from './commands/buyin/plan-targeting-delete.mjs';
import * as buyinPlanTargetingEndTime from './commands/buyin/plan-targeting-end-time.mjs';
import * as buyinPlanSteppedDelete from './commands/buyin/plan-stepped-delete.mjs';
import * as buyinPlanSteppedSettings from './commands/buyin/plan-stepped-settings.mjs';
import * as buyinCoopExclusiveAuthorStatus from './commands/buyin/coop-exclusive-author-status.mjs';
import * as buyinCoopExclusiveAuthorDelete from './commands/buyin/coop-exclusive-author-delete.mjs';
import * as buyinPlanExclusiveCreate from './commands/buyin/plan-exclusive-create.mjs';
import * as buyinCoopCrmAutoEnter from './commands/buyin/coop-crm-auto-enter.mjs';
import * as buyinCoopCrmTagCreate from './commands/buyin/coop-crm-tag-create.mjs';
import * as buyinCoopCrmTagRename from './commands/buyin/coop-crm-tag-rename.mjs';
import * as buyinCoopCrmTagDelete from './commands/buyin/coop-crm-tag-delete.mjs';
import * as buyinCrmTags from './commands/buyin/crm-tags.mjs';
import * as buyinCoopCrmAuthorAdd from './commands/buyin/coop-crm-author-add.mjs';
import * as buyinAuthorInvite from './commands/buyin/author-invite.mjs';
import * as buyinImInbox from './commands/buyin/im-inbox.mjs';
import * as buyinCoopCrmAuthorRemove from './commands/buyin/coop-crm-author-remove.mjs';
import * as buyinCoopCrmAuthorFollower from './commands/buyin/coop-crm-author-follower.mjs';
import * as buyinCoopCrmAuthorTagsAdd from './commands/buyin/coop-crm-author-tags-add.mjs';
import * as buyinCoopCrmAuthorTagsSet from './commands/buyin/coop-crm-author-tags-set.mjs';
import * as buyinCrmFollowers from './commands/buyin/crm-followers.mjs';
import * as buyinCoopShopOrienStatus from './commands/buyin/coop-shop-orien-status.mjs';
import * as buyinCoopShopOrienDelete from './commands/buyin/coop-shop-orien-delete.mjs';
import * as buyinCoopShopOrienCosRatio from './commands/buyin/coop-shop-orien-cos-ratio.mjs';
import * as buyinShopOrienPlans from './commands/buyin/shop-orien-plans.mjs';
import * as buyinPlanTargetingEdit from './commands/buyin/plan-targeting-edit.mjs';
import * as buyinExclusiveAuthors from './commands/buyin/exclusive-authors.mjs';
import * as buyinPlanTargetingList from './commands/buyin/plan-targeting-list.mjs';
import * as buyinPlanSteppedList from './commands/buyin/plan-stepped-list.mjs';
import * as buyinSampleAuditList from './commands/buyin/sample-audit-list.mjs';
import * as buyinSettleRefunds from './commands/buyin/settle-refunds.mjs';
import * as buyinServiceFees from './commands/buyin/service-fees.mjs';
import * as buyinDistributionOrders from './commands/buyin/distribution-orders.mjs';
import * as buyinHomeOverview from './commands/buyin/home-overview.mjs';
import * as buyinHomeProducts from './commands/buyin/home-products.mjs';
import * as buyinDataAdvertising from './commands/buyin/data-advertising.mjs';
import * as buyinAuthorFilters from './commands/buyin/author-filters.mjs';
import * as buyinAuthorSquareConf from './commands/buyin/author-square-conf.mjs';
import * as buyinPeerFavorites from './commands/buyin/peer-favorites.mjs';
import * as buyinPeerFavoriteSet from './commands/buyin/peer-favorite-set.mjs';
import * as buyinPromotionStrategyCreateDesignated from './commands/buyin/promotion-strategy-create-designated.mjs';
import * as buyinPromotionStrategyEditDesignated from './commands/buyin/promotion-strategy-edit-designated.mjs';
import * as qcCustomCrowds from './commands/qianchuan/custom-crowds.mjs';
import * as qcDistricts from './commands/qianchuan/districts.mjs';
import * as qcIndustryTags from './commands/qianchuan/industry-tags.mjs';
import * as qcPlanBudget from './commands/qianchuan/plan-budget.mjs';
import * as qcPlanCreateLive from './commands/qianchuan/plan-create-uni-live.mjs';
import * as qcPlanCreateProduct from './commands/qianchuan/plan-create-uni-product.mjs';
import * as qcPlanDelete from './commands/qianchuan/plan-delete.mjs';
import * as qcPlanRename from './commands/qianchuan/plan-rename.mjs';
import * as qcPlanRoi from './commands/qianchuan/plan-roi.mjs';
import * as qcPlanRoiBatch from './commands/qianchuan/plan-roi-batch.mjs';
import * as qcPlanSwitch from './commands/qianchuan/plan-switch.mjs';
import * as qcAsyncTaskStatus from './commands/qianchuan/async-task-status.mjs';
import * as qcAsyncInefficientPlans from './commands/qianchuan/async-inefficient-plans.mjs';
import * as qcAsyncPlanPause from './commands/qianchuan/async-plan-pause.mjs';
import * as qcAsyncPlanDelete from './commands/qianchuan/async-plan-delete.mjs';
import * as qcAsyncPlanDeleteInefficient from './commands/qianchuan/async-plan-delete-inefficient.mjs';
import * as qcReportDownloads from './commands/qianchuan/report-downloads.mjs';
import * as qcReportDownloadTags from './commands/qianchuan/report-download-tags.mjs';
import * as qcReportDownloadStatus from './commands/qianchuan/report-download-status.mjs';
import * as qcReportDownloadDelete from './commands/qianchuan/report-download-delete.mjs';
import * as qcReportDownloadRegenerate from './commands/qianchuan/report-download-regenerate.mjs';
import * as qcReportExportConfig from './commands/qianchuan/report-export-config.mjs';
import * as qcReportExportSubmit from './commands/qianchuan/report-export-submit.mjs';
import * as qcReportDetail from './commands/qianchuan/report-detail.mjs';
import * as qcAccountInfo from './commands/qianchuan/account-info.mjs';
import * as qcAccountFeatures from './commands/qianchuan/account-features.mjs';
import * as qcAccountAdmission from './commands/qianchuan/account-admission.mjs';
import * as qcAccountAdGroups from './commands/qianchuan/account-ad-groups.mjs';
import * as qcAccountList from './commands/qianchuan/account-list.mjs';
import * as qcUniLiveCampaigns from './commands/qianchuan/live-campaigns.mjs';
import * as qcPlanEditSchedule from './commands/qianchuan/plan-edit-schedule.mjs';
import * as qcPlanEditHours from './commands/qianchuan/plan-edit-hours.mjs';
import * as qcPlanEditAigc from './commands/qianchuan/plan-edit-aigc.mjs';
import * as qcPlanCreateShop from './commands/qianchuan/plan-create-shop.mjs';
import { tools2Commands as qcTools2Commands } from './commands/qianchuan/tools2-commands.mjs';
import * as qcAssetCreateAtlas from './commands/qianchuan/asset-create-atlas.mjs';
import * as qcAssetUploadImage from './commands/qianchuan/asset-upload-image.mjs';
import * as qcAssetUploadVideo from './commands/qianchuan/asset-upload-video.mjs';
import * as qcAssetUploadAudio from './commands/qianchuan/asset-upload-audio.mjs';
import * as qcBoostPlans from './commands/qianchuan/boost-plans.mjs';
import * as qcBoostStart from './commands/qianchuan/boost-start.mjs';
import * as qcBoostStop from './commands/qianchuan/boost-stop.mjs';
import * as qcBoostEdit from './commands/qianchuan/boost-edit.mjs';
import * as qcHeatStart from './commands/qianchuan/heat-start.mjs';
import * as qcBoostTasks from './commands/qianchuan/boost-tasks.mjs';
import * as qcHeatTasks from './commands/qianchuan/heat-tasks.mjs';
import * as qcHeatStop from './commands/qianchuan/heat-stop.mjs';
import * as qcHeatBid from './commands/qianchuan/heat-bid.mjs';
import * as qcHeatSwitch from './commands/qianchuan/heat-switch.mjs';
import * as qcHeatEdit from './commands/qianchuan/heat-edit.mjs';
import * as qcPlanLiveVideoAdd from './commands/qianchuan/plan-live-video-add.mjs';
import * as qcPlanLiveVideoRemove from './commands/qianchuan/plan-live-video-remove.mjs';
import * as qcPlanLiveVideos from './commands/qianchuan/plan-live-videos.mjs';
import * as qcPlanLiveVideoCandidates from './commands/qianchuan/plan-live-video-candidates.mjs';
import * as qcSearchBoostTasks from './commands/qianchuan/search-boost-tasks.mjs';
import * as qcProductVideos from './commands/qianchuan/product-videos.mjs';
import * as qcSearchBoostStart from './commands/qianchuan/search-boost-start.mjs';
import * as qcSearchBoostEditRoi from './commands/qianchuan/search-boost-edit-roi.mjs';
import * as qcSearchBoostSwitch from './commands/qianchuan/search-boost-switch.mjs';
import * as qcHeatingList from './commands/qianchuan/heating-list.mjs';
import * as qcHeatingCreate from './commands/qianchuan/heating-create.mjs';
import * as qcHeatingSwitch from './commands/qianchuan/heating-switch.mjs';
import * as qcHeatingBid from './commands/qianchuan/heating-bid.mjs';
import * as qcHeatingEdit from './commands/qianchuan/heating-edit.mjs';
import * as qcDictAudienceEstimate from './commands/qianchuan/dict-audience-estimate.mjs';
import * as qcDictFanTargets from './commands/qianchuan/dict-fan-targets.mjs';
import * as qcPlanProductCandidates from './commands/qianchuan/plan-product-candidates.mjs';
import * as qcShopPlanExcluded from './commands/qianchuan/shop-plan-excluded.mjs';
import * as qcPlanEditDetail from './commands/qianchuan/plan-edit-detail.mjs';
import * as qcPlanEditProducts from './commands/qianchuan/plan-edit-products.mjs';
import * as qcPlanEditFormAigc from './commands/qianchuan/plan-edit-form-aigc.mjs';
import * as qcPlanEditQcpx from './commands/qianchuan/plan-edit-qcpx.mjs';
import * as qcPlanEditStart from './commands/qianchuan/plan-edit-start.mjs';
import * as qcPlanEditMaterials from './commands/qianchuan/plan-edit-materials.mjs';
import * as qcReportDownloadFetch from './commands/qianchuan/report-download-fetch.mjs';
import * as qcReportFileParse from './commands/qianchuan/report-file-parse.mjs';
import * as qcReportExport from './commands/qianchuan/report-export.mjs';
import * as qcPlanCreateBatch from './commands/qianchuan/plan-create-batch.mjs';
import * as qcBudgetMinLimits from './commands/qianchuan/budget-min-limits.mjs';
import * as qcPlanBrothers from './commands/qianchuan/plan-brothers.mjs';
import * as qcPlanRoiLog from './commands/qianchuan/plan-roi-log.mjs';
import * as qcAuditProgress from './commands/qianchuan/audit-progress.mjs';
import * as qcAuditSuggestions from './commands/qianchuan/audit-suggestions.mjs';
import * as qcAiRepairStatus from './commands/qianchuan/ai-repair-status.mjs';
import * as qcAiRepairTasks from './commands/qianchuan/ai-repair-tasks.mjs';
import * as qcPreAuditTasks from './commands/qianchuan/pre-audit-tasks.mjs';
import * as qcAccountBudgetSet from './commands/qianchuan/account-budget-set.mjs';
import * as qcAiRepairAutoApprove from './commands/qianchuan/ai-repair-auto-approve.mjs';
import * as qcPlanUpgradeOverall from './commands/qianchuan/plan-upgrade-overall.mjs';
import * as qcPlanDowngradeUni from './commands/qianchuan/plan-downgrade-uni.mjs';
import * as qcPlanCreateOverallProduct from './commands/qianchuan/plan-create-overall-product.mjs';
import * as sessionExport from './commands/session/export.mjs';
import * as sessionIdentity from './commands/session/identity.mjs';
import * as sessionStatus from './commands/session/status.mjs';
import * as overviewProducts from './commands/overview/products.mjs';

export const COMMANDS = {
    sites,
    doctor,
    api,
    'sign-check': signCheck,
    capture,
};

/** Named commands per site — `dy <site> <command>` — the `session` group (`dy session export|status`) and the cross-site `overview` group (`dy overview products`). */
export const SITE_COMMANDS = {
    session: { export: sessionExport, status: sessionStatus, identity: sessionIdentity },
    overview: { products: overviewProducts },
    qianchuan: {
        ...qcToolsCommands,
        ...qcTools2Commands,
        'uni-campaigns': qcUniCampaigns, campaigns: qcCampaigns, materials: qcMaterials,
        'audience-packages': qcAudiencePackages, 'auto-rules': qcAutoRules, 'aweme-accounts': qcAwemeAccounts, 'aweme-auth-apply': qcAwemeAuthApply,
        balance: qcBalance, 'batch-tasks': qcBatchTasks, boost: qcBoost, budget: qcBudget,
        'campaign-detail': qcCampaignDetail, diagnosis: qcDiagnosis, 'guide-products': qcGuideProducts, quota: qcQuota,
        report: qcReport, 'material-atlases': qcMaterialAtlases, 'material-delete': qcMaterialDelete,
        'material-detail': qcMaterialDetail, 'material-rename': qcMaterialRename,
        'material-tag-create': qcMaterialTagCreate, 'material-tag-delete': qcMaterialTagDelete,
        'material-tags': qcMaterialTags, 'material-tags-set': qcMaterialTagsSet,
        'custom-crowds': qcCustomCrowds, districts: qcDistricts, 'industry-tags': qcIndustryTags,
        'plan-budget': qcPlanBudget, 'plan-create-uni-live': qcPlanCreateLive, 'plan-create-uni-product': qcPlanCreateProduct,
        'plan-delete': qcPlanDelete, 'plan-rename': qcPlanRename, 'plan-roi': qcPlanRoi, 'plan-roi-batch': qcPlanRoiBatch, 'plan-switch': qcPlanSwitch,
        'async-task-status': qcAsyncTaskStatus, 'async-inefficient-plans': qcAsyncInefficientPlans, 'async-plan-pause': qcAsyncPlanPause,
        'async-plan-delete': qcAsyncPlanDelete, 'async-plan-delete-inefficient': qcAsyncPlanDeleteInefficient, 'report-downloads': qcReportDownloads,
        'report-download-tags': qcReportDownloadTags, 'report-download-status': qcReportDownloadStatus,
        'report-download-delete': qcReportDownloadDelete, 'report-download-regenerate': qcReportDownloadRegenerate,
        'report-export-config': qcReportExportConfig, 'report-export-submit': qcReportExportSubmit, 'report-detail': qcReportDetail,
        'account-info': qcAccountInfo, 'account-features': qcAccountFeatures, 'account-admission': qcAccountAdmission,
        'account-ad-groups': qcAccountAdGroups, 'account-list': qcAccountList,
        'uni-live-campaigns': qcUniLiveCampaigns, 'plan-edit-schedule': qcPlanEditSchedule,
        'plan-edit-hours': qcPlanEditHours, 'plan-edit-aigc': qcPlanEditAigc,
        'plan-create-shop': qcPlanCreateShop,
        'asset-create-atlas': qcAssetCreateAtlas, 'asset-upload-image': qcAssetUploadImage, 'asset-upload-video': qcAssetUploadVideo, 'asset-upload-audio': qcAssetUploadAudio,
        'boost-plans': qcBoostPlans,
        'boost-start': qcBoostStart, 'boost-stop': qcBoostStop, 'boost-edit': qcBoostEdit, 'boost-tasks': qcBoostTasks,
        'heat-start': qcHeatStart,
        'heat-tasks': qcHeatTasks,
        'heat-stop': qcHeatStop, 'heat-bid': qcHeatBid, 'heat-switch': qcHeatSwitch, 'heat-edit': qcHeatEdit,
        'plan-live-video-add': qcPlanLiveVideoAdd, 'plan-live-video-remove': qcPlanLiveVideoRemove, 'plan-live-videos': qcPlanLiveVideos, 'plan-live-video-candidates': qcPlanLiveVideoCandidates,
        'product-videos': qcProductVideos,
        'search-boost-tasks': qcSearchBoostTasks, 'search-boost-start': qcSearchBoostStart,
        'search-boost-edit-roi': qcSearchBoostEditRoi, 'search-boost-switch': qcSearchBoostSwitch,
        'heating-list': qcHeatingList, 'heating-create': qcHeatingCreate, 'heating-switch': qcHeatingSwitch,
        'heating-bid': qcHeatingBid, 'heating-edit': qcHeatingEdit,
        'dict-audience-estimate': qcDictAudienceEstimate, 'dict-fan-targets': qcDictFanTargets,
        'plan-product-candidates': qcPlanProductCandidates,
        'shop-plan-excluded': qcShopPlanExcluded,
        'plan-edit-detail': qcPlanEditDetail, 'plan-edit-products': qcPlanEditProducts,
        'plan-edit-form-aigc': qcPlanEditFormAigc, 'plan-edit-qcpx': qcPlanEditQcpx, 'plan-edit-start': qcPlanEditStart,
        'plan-edit-materials': qcPlanEditMaterials,
        'report-download-fetch': qcReportDownloadFetch, 'report-file-parse': qcReportFileParse,
        'report-export': qcReportExport,
        'plan-create-batch': qcPlanCreateBatch,
        'budget-min-limits': qcBudgetMinLimits, 'plan-brothers': qcPlanBrothers, 'plan-roi-log': qcPlanRoiLog,
        'audit-progress': qcAuditProgress, 'audit-suggestions': qcAuditSuggestions, 'ai-repair-status': qcAiRepairStatus,
        'ai-repair-tasks': qcAiRepairTasks, 'pre-audit-tasks': qcPreAuditTasks, 'account-budget-set': qcAccountBudgetSet,
        'ai-repair-auto-approve': qcAiRepairAutoApprove,
        'plan-upgrade-overall': qcPlanUpgradeOverall, 'plan-downgrade-uni': qcPlanDowngradeUni,
        'plan-create-overall-product': qcPlanCreateOverallProduct,
    },
    compass: {
        'core-index': compassCoreIndex, refund: compassRefund, 'card-list': compassCardList, 'card-rank': compassCardRank,
        content: compassContent, 'product-flow-conversion': compassProductFlowConversion,
        'product-flow-funnel': compassProductFlowFunnel, 'product-flow-overview': compassProductFlowOverview,
        'product-flow-sources': compassProductFlowSources, 'product-list': compassProductList,
        'rank-categories': compassRankCategories, 'rank-live': compassRankLive, 'rank-product': compassRankProduct,
        'rank-shop': compassRankShop, 'rank-talent': compassRankTalent, 'rank-video': compassRankVideo,
        'refund-breakdown': compassRefundBreakdown, 'refund-carriers': compassRefundCarriers,
        'refund-compose': compassRefundCompose, 'refund-direction': compassRefundDirection,
        'refund-products': compassRefundProducts, 'refund-rank': compassRefundRank,
        'refund-realtime': compassRefundRealtime, 'refund-trend': compassRefundTrend,
        'search-overview': compassSearchOverview, 'search-shop-rank': compassSearchShopRank,
        'search-terms': compassSearchTerms, 'search-trend': compassSearchTrend,
        'settlement-ad-items': compassSettlementAdItems, 'settlement-ads': compassSettlementAds,
        'settlement-breakdown': compassSettlementBreakdown, 'settlement-overview': compassSettlementOverview,
        'settlement-summary': compassSettlementSummary, 'settlement-trend': compassSettlementTrend,
        settlement: compassSettlement, 'trade-breakdown': compassTradeBreakdown, 'trade-content': compassTradeContent,
        'trade-terminals': compassTradeTerminals, 'trade-trend': compassTradeTrend, trade: compassTrade,
        trend: compassTrend,
        'account-list': compassAccountList, 'account-trade': compassAccountTrade,
        'account-trade-trend': compassAccountTradeTrend, 'activity-list': compassActivityList,
        'promotion-coupons': compassPromotionCoupons, 'promotion-data': compassPromotionData,
        'promotion-review': compassPromotionReview, 'promotion-tools': compassPromotionTools,
        'aftersales-core': compassAftersalesCore, 'aftersales-handling': compassAftersalesHandling,
        'aftersales-operators': compassAftersalesOperators, 'aftersales-products': compassAftersalesProducts,
        'aftersales-tips': compassAftersalesTips, 'customer-core': compassCustomerCore,
        'customer-intent': compassCustomerIntent, 'customer-intent-detail': compassCustomerIntentDetail,
        'customer-staff': compassCustomerStaff, 'customer-tips': compassCustomerTips,
        'experience-metrics': compassExperienceMetrics, 'experience-rights': compassExperienceRights,
        'experience-score': compassExperienceScore, 'logistics-overview': compassLogisticsOverview,
        'logistics-trend': compassLogisticsTrend, 'logistics-breakdown': compassLogisticsBreakdown,
        'logistics-timeout': compassLogisticsTimeout, 'card-traffic-core': compassCardTrafficCore,
        'product-thresholds': compassProductThresholds, 'product-flow-trend': compassProductFlowTrend,
        'product-flow-loss-card': compassProductFlowLossCard, 'product-flow-loss': compassProductFlowLoss,
        'category-price-bands': compassCategoryPriceBands, 'category-price-products': compassCategoryPriceProducts,
        'index-config': compassIndexConfig, 'homepage-modules': compassHomepageModules,
        'competitor-mine': compassCompetitorMine, competitors: compassCompetitors,
        'category-dig-cards': compassCategoryDigCards, 'core-crowd': compassCoreCrowd,
        'crowd-compare': compassCrowdCompare, 'talent-audience': compassTalentAudience, 'talent-list': compassTalentList,
        'talent-overview': compassTalentOverview, 'talent-search': compassTalentSearch,
        'live-accounts': compassLiveAccounts, 'live-review': compassLiveReview, 'video-trend': compassVideoTrend,
        'video-core': compassVideoCore, 'video-authors': compassVideoAuthors, 'video-list': compassVideoList,
        'video-products': compassVideoProducts, 'video-flow-source': compassVideoFlowSource,
        'video-distribution': compassVideoDistribution, 'video-supply': compassVideoSupply, 'video-top': compassVideoTop,
        'video-hotspot': compassVideoHotspot, 'video-after-watch': compassVideoAfterWatch,
        'video-after-watch-counts': compassVideoAfterWatchCounts, 'follow-product': compassFollowProduct,
        'unfollow-product': compassUnfollowProduct, 'track-competitor': compassTrackCompetitor,
        'competitor-feature': compassCompetitorFeature, 'product-thresholds-set': compassProductThresholdsSet,
        'index-config-set': compassIndexConfigSet, 'homepage-modules-set': compassHomepageModulesSet,
        'card-traffic-sources': compassCardTrafficSources, 'home-rank': compassHomeRank,
        'home-experience': compassHomeExperience, 'search-effect': compassSearchEffect, 'date-windows': compassDateWindows,
        'search-diagnosis': compassSearchDiagnosis, 'refund-compose-chart': compassRefundComposeChart,
        'ad-material-rank': compassAdMaterialRank, 'rank-shop-benchmark': compassRankShopBenchmark,
    },
    fxg: {
        products: fxgProducts, orders: fxgOrders, stock: fxgStock, categories: fxgCategories,
        'chance-cards': fxgChanceCards, 'chance-peer-goods': fxgChancePeerGoods, 'chance-rank': fxgChanceRank,
        'chance-statistics': fxgChanceStatistics, 'chance-user-select': fxgChanceUserSelect,
        'freight-templates': fxgFreightTemplates, 'marketing-data': fxgMarketingData,
        'marketing-moneyoff': fxgMarketingMoneyoff, 'marketing-multi-deduction': fxgMarketingMultiDeduction,
        'marketing-precision-templates': fxgMarketingPrecisionTemplates,
        'marketing-product-activities': fxgMarketingProductActivities, 'marketing-tools': fxgMarketingTools, menu: fxgMenu,
        'order-counts': fxgOrderCounts, 'product-counts': fxgProductCounts, 'stock-diagnose': fxgStockDiagnose,
        'order-remark': fxgOrderRemark, 'order-remarks': fxgOrderRemarks, 'product-delete': fxgProductDelete,
        'product-recycle-bin': fxgProductRecycleBin, 'product-purge': fxgProductPurge,
        'product-recover': fxgProductRecover, 'product-offline': fxgProductOffline, 'product-online': fxgProductOnline,
        'product-status': fxgProductStatus, 'ship-delay-rule': fxgShipDelayRule,
        'sku-list': fxgSkuList, 'sku-prices': fxgSkuPrices, 'stock-set': fxgStockSet, 'price-set': fxgPriceSet,
        'stock-refill': fxgStockRefill, 'stock-refill-exchange': fxgStockRefillExchange,
        'stock-refill-flow': fxgStockRefillFlow, 'stock-alarms': fxgStockAlarms, 'stock-alarm-set': fxgStockAlarmSet,
        'stock-alarm-delete': fxgStockAlarmDelete, 'stock-alarm-switch': fxgStockAlarmSwitch,
        'stock-alarm-records': fxgStockAlarmRecords, 'stock-hot-alarms': fxgStockHotAlarms,
        'stock-hot-alarm-set': fxgStockHotAlarmSet, 'stock-hot-alarm-delete': fxgStockHotAlarmDelete,
        'stock-hot-alarm-global': fxgStockHotAlarmGlobal, 'stock-alarm-products': fxgStockAlarmProducts,
        'product-publish-cancel': fxgProductPublishCancel,
        'can-create-good': fxgCanCreateGood, 'category-detail': fxgCategoryDetail, 'category-search': fxgCategorySearch,
        'product-create': fxgProductCreate, 'product-draft-delete': fxgProductDraftDelete, 'product-edit': fxgProductEdit,
        'product-image-upload': fxgProductImageUpload, 'product-schema': fxgProductSchema,
        'moneyoff-activities': fxgMoneyoffActivities, 'moneyoff-detail': fxgMoneyoffDetail,
        'moneyoff-disable': fxgMoneyoffDisable, 'limitsales-activities': fxgLimitsalesActivities,
        'limitsales-disable': fxgLimitsalesDisable, coupons: fxgCoupons, 'coupon-detail': fxgCouponDetail,
        'coupon-disable': fxgCouponDisable, 'products-tab': fxgProductsTab, warehouses: fxgWarehouses,
        'channel-goods-list': fxgChannelGoodsList, 'channel-goods-create': fxgChannelGoodsCreate,
        'channel-goods-bind': fxgChannelGoodsBind, 'channel-goods-status': fxgChannelGoodsStatus,
        'channel-goods-delete': fxgChannelGoodsDelete,
        'channel-goods-update': fxgChannelGoodsUpdate,
    },
    buyin: {
        promotions: buyinPromotions, 'authors-live': buyinAuthorsLive, 'authors-rank': buyinAuthorsRank,
        'authors-search': buyinAuthorsSearch, 'authors-square': buyinAuthorsSquare, 'crm-authors': buyinCrmAuthors,
        'data-content': buyinDataContent, 'data-financial-orders': buyinDataFinancialOrders,
        'data-operating': buyinDataOperating, 'data-selection': buyinDataSelection, 'data-user': buyinDataUser,
        'delivered-products': buyinDeliveredProducts, institutions: buyinInstitutions,
        'peer-categories': buyinPeerCategories, 'peer-shops': buyinPeerShops, 'sample-orders': buyinSampleOrders,
        'sample-status-counts': buyinSampleStatusCounts,
        'auto-launch-conf': buyinAutoLaunchConf, 'cos-ratio-limits': buyinCosRatioLimits,
        'exclusive-plans': buyinExclusivePlans, 'ladder-plans': buyinLadderPlans, 'stepped-plans': buyinSteppedPlans,
        'targeting-plans': buyinTargetingPlans, 'promotion-auto-launch': buyinPromotionAutoLaunch,
        'promotion-auto-recover': buyinPromotionAutoRecover,
        'promotion-circle-suggestions': buyinPromotionCircleSuggestions, 'promotion-close': buyinPromotionClose,
        'promotion-cos-ratio': buyinPromotionCosRatio, 'promotion-create': buyinPromotionCreate,
        'promotion-delete': buyinPromotionDelete, 'promotion-features': buyinPromotionFeatures,
        'promotion-highlights': buyinPromotionHighlights, 'promotion-low-cos-notice': buyinPromotionLowCosNotice,
        'promotion-low-cos-strategies': buyinPromotionLowCosStrategies,
        'promotion-migration-products': buyinPromotionMigrationProducts,
        'promotion-migration-result': buyinPromotionMigrationResult, 'promotion-open': buyinPromotionOpen,
        'promotion-overview': buyinPromotionOverview, 'promotion-recover': buyinPromotionRecover,
        'promotion-risk-creators': buyinPromotionRiskCreators, 'promotion-risk-shield': buyinPromotionRiskShield,
        'promotion-strategies': buyinPromotionStrategies, 'promotion-strategy-close': buyinPromotionStrategyClose,
        'promotion-strategy-create': buyinPromotionStrategyCreate,
        'promotion-strategy-delete': buyinPromotionStrategyDelete,
        'promotion-strategy-recover': buyinPromotionStrategyRecover,
        'promotion-strategy-state': buyinPromotionStrategyState, 'promotion-tips': buyinPromotionTips,
        'promotion-unpromoted': buyinPromotionUnpromoted, 'promotion-low-cos-edit': buyinPromotionLowCosEdit,
        'promotion-strategy-cos-ratio': buyinPromotionStrategyCosRatio, 'sample-free-rule': buyinSampleFreeRule,
        'sample-buy-rule': buyinSampleBuyRule, 'sample-auto-free-close': buyinSampleAutoFreeClose,
        'sample-audit-approve': buyinSampleAuditApprove, 'sample-audit-reject': buyinSampleAuditReject,
        'plan-targeting-stop': buyinPlanTargetingStop, 'plan-targeting-resume': buyinPlanTargetingResume,
        'plan-targeting-delete': buyinPlanTargetingDelete, 'plan-targeting-end-time': buyinPlanTargetingEndTime,
        'plan-stepped-delete': buyinPlanSteppedDelete, 'plan-stepped-settings': buyinPlanSteppedSettings,
        'coop-exclusive-author-status': buyinCoopExclusiveAuthorStatus,
        'coop-exclusive-author-delete': buyinCoopExclusiveAuthorDelete, 'plan-exclusive-create': buyinPlanExclusiveCreate,
        'coop-crm-auto-enter': buyinCoopCrmAutoEnter, 'coop-crm-tag-create': buyinCoopCrmTagCreate,
        'coop-crm-tag-rename': buyinCoopCrmTagRename, 'coop-crm-tag-delete': buyinCoopCrmTagDelete,
        'crm-tags': buyinCrmTags, 'coop-crm-author-add': buyinCoopCrmAuthorAdd, 'author-invite': buyinAuthorInvite,
        'im-inbox': buyinImInbox,
        'coop-crm-author-remove': buyinCoopCrmAuthorRemove, 'coop-crm-author-follower': buyinCoopCrmAuthorFollower,
        'coop-crm-author-tags-add': buyinCoopCrmAuthorTagsAdd, 'coop-crm-author-tags-set': buyinCoopCrmAuthorTagsSet,
        'crm-followers': buyinCrmFollowers, 'coop-shop-orien-status': buyinCoopShopOrienStatus,
        'coop-shop-orien-delete': buyinCoopShopOrienDelete, 'coop-shop-orien-cos-ratio': buyinCoopShopOrienCosRatio,
        'shop-orien-plans': buyinShopOrienPlans, 'plan-targeting-edit': buyinPlanTargetingEdit,
        'exclusive-authors': buyinExclusiveAuthors, 'plan-targeting-list': buyinPlanTargetingList,
        'plan-stepped-list': buyinPlanSteppedList, 'sample-audit-list': buyinSampleAuditList,
        'settle-refunds': buyinSettleRefunds, 'service-fees': buyinServiceFees,
        'distribution-orders': buyinDistributionOrders, 'home-overview': buyinHomeOverview,
        'home-products': buyinHomeProducts, 'data-advertising': buyinDataAdvertising, 'author-filters': buyinAuthorFilters,
        'author-square-conf': buyinAuthorSquareConf, 'peer-favorites': buyinPeerFavorites,
        'peer-favorite-set': buyinPeerFavoriteSet,
        'promotion-strategy-create-designated': buyinPromotionStrategyCreateDesignated,
        'promotion-strategy-edit-designated': buyinPromotionStrategyEditDesignated,
    },
};

function siteUsage(site, table = SITE_COMMANDS) {
    return `Commands for ${site}: ${Object.keys(table[site]).join(', ')}\n`
        + `Run "node bin/dy.mjs ${site} <command> --help" for its options.\n`;
}

/** SITE_COMMANDS plus `extra` ({ site: { name: module } }), which wins on a clash. Only tests pass `extra` (io.commands). */
function withExtraCommands(base, extra) {
    if (!extra) return base;
    const merged = { ...base };
    for (const [site, commands] of Object.entries(extra)) merged[site] = { ...(base[site] ?? {}), ...commands };
    return merged;
}

/**
 * One "site command  description" line per named command (the session group is listed on its own). The description is the
 * first line of the command's own help — "dy <site> <command> — <description> (read only)" — so this list cannot fall
 * behind the commands.
 */
export function namedCommandLines(table = SITE_COMMANDS) {
    const lines = [];
    for (const [site, commands] of Object.entries(table)) {
        if (site === 'session') continue;
        const width = Math.max(...Object.keys(commands).map((c) => c.length));
        for (const [name, mod] of Object.entries(commands)) {
            const first = String(mod.help ?? '').split('\n')[0];
            const m = first.match(/^dy \S+ \S+ — (.*?)(?: \(read only\))?$/);
            lines.push(`  ${site} ${name.padEnd(width)}  ${m ? m[1] : ''}`.trimEnd());
        }
    }
    return lines;
}

export function usage() {
    return `dy — Douyin-family platform tool layer (千川 · 罗盘 · 抖店 · 百应 · 好货)

Usage: node bin/dy.mjs <command> [options]

Commands:
  sites        list the covered sites (local)
  doctor       check the debugged Chrome and which site tabs are open / on a login page
  api          send one request from a site page (preview unless --execute)
  sign-check   send a read request signed and unsigned and compare the answers
  capture      record what a site page requests while it is used (names only by default)
  session      export | status | identity — the login of the Chrome-Debug site tabs, saved for --transport http;
               identity asks each site who it says the session is (read only)

Named commands (node bin/dy.mjs <site> <command>; "<site> --help" lists a site's commands; writes preview unless --execute):
${namedCommandLines().join('\n')}

By default requests are made inside a tab of the operator's Chrome-Debug (DY_CDP_ENDPOINT, default
http://127.0.0.1:9222). With --transport http they are sent by this process with the cookies of a session file
(dy session export) instead; nothing falls back from one to the other. Run "<command> --help" for its options.
Exit codes: 0 ok, 1 failure, 2 usage / refused before sending, 76 verification or rate-limit wall (stop, never
retry), 77 login problem, 79 the session is not the login expected (--expect-*), 130 interrupted.
`;
}

/**
 * Writes the JSON result to --out as a PRIVATE file (0600, whatever the umask): a result holds the account's data — product, plan and order rows, account identifiers, a write's request and its
 * way back. A file that is already there keeps its mode when it is opened for writing, so the mode is made private BEFORE anything is written (what out-file.mjs writePrivate does for a capture
 * and list-output.mjs openPrivate for the ndjson lines). `create`: the file is created, never written over (flag 'wx': EEXIST when it is there). Found 2026-10-10 on a fresh checkout: a list's
 * JSON result was 0644 where the ndjson form of the same list and `overview products` were 0600.
 */
function writeResultFile(file, text, { create = false } = {}) {
    const fd = fs.openSync(file, create ? 'wx' : 'w', 0o600);
    try {
        try { fs.fchmodSync(fd, 0o600); } catch { /* a file system that has no modes: nothing to make private */ }
        fs.writeFileSync(fd, text);
    } finally { fs.closeSync(fd); }
}

/**
 * Prints the result, or writes it to --out; says where it went: 'stdout' (no --out), 'file', 'stdout-instead' or 'lost'.
 *
 * A result that cannot be written to --out is printed instead ONLY for a command that says it may have changed the platform
 * (`printIfOutFails`: a write that executed): the platform has been changed and this JSON is what says how. Any other command's result
 * is not printed — a read, a preview or a local command sent nothing whose outcome would be lost, and what it returns can be values that
 * are promised to stay in the file (capture's raw URLs, bodies and answers: "values never go to stdout").
 * A value JSON cannot carry (a BigInt, a cycle) is replaced and said: a result is not lost to one bad field.
 */
function emit(result, outFile, io, { printIfOutFails = false } = {}) {
    let text;
    try {
        text = `${JSON.stringify(result, null, 2)}\n`;
    } catch {
        text = `${JSON.stringify(jsonSafe(result), null, 2)}\n`;
        io.stderr.write('note: the result held a value JSON cannot carry (a BigInt or a cycle); it is written with that value replaced\n');
    }
    if (outFile) {
        try {
            // The result of a run that may have written is CREATED, never written over (flag 'wx'): a file that appeared since the command checked --out is an earlier
            // result — for a write, where its way back lives — and this result is printed instead (below). Every other command's --out is overwritten as it always was.
            writeResultFile(outFile, text, { create: printIfOutFails });
            io.stderr.write(`wrote ${outFile}\n`);
            return 'file';
        } catch (err) {
            if (!printIfOutFails) {
                io.stderr.write(`could not write --out ${outFile} (${err?.code ?? 'error'}); the result is not printed here: it may hold values that are meant to stay in the file\n`);
                return 'lost';
            }
            io.stderr.write(`note: could not write --out ${outFile} (${err?.code ?? 'error'}); the result is printed here instead\n`);
            io.stdout.write(text);
            return 'stdout-instead';
        }
    }
    // A run that may have changed the platform has only this JSON to say how: when stdout cannot be written (the reader of the pipe is gone: EPIPE), the same
    // text goes to stderr. Any other result is not printed anywhere else (see above). A stand-in for stdout that ignores the callback loses nothing by it.
    io.stdout.write(text, printIfOutFails ? (err) => {
        if (err) io.stderr.write(`note: stdout could not be written (${err.code ?? 'error'}); the result is printed here instead\n${text}`);
    } : undefined);
    return 'stdout';
}

export async function main(argv, io = { stdout: process.stdout, stderr: process.stderr, env: process.env }) {
    let [name, ...rest] = argv;
    if (!name || name === 'help' || name === '--help' || name === '-h') {
        io.stdout.write(usage());
        return EXIT.OK;
    }
    let cmd = COMMANDS[name];
    let command = name;
    // Test hook: io.commands runs a command module that is not registered in SITE_COMMANDS (yet) through the real dispatch.
    const siteCommands = withExtraCommands(SITE_COMMANDS, io.commands);
    // The transports this run created (transports.mjs fills it), so results and errors can say what was sent.
    const ctx = {
        env: io.env, note: (m) => io.stderr.write(`${m}\n`), makeTransport: io.makeTransport, fetch: io.fetch, now: io.now,
        // Test hooks: a stand-in for reading Chrome-Debug, a replacement for the list of commands with no HTTP form, a
        // sleep (the patient read-back of the write commands and `capture` wait with it), the registry of what to finish on Ctrl-C (`capture` registers there) and how long capture
        // waits for the answers it has sent before it ends the interception (default 3 s), the quiet moment it leaves after narrowing the interception (default 40 ms), how long its
        // interrupt hook waits for the tab a --url run opened to be closed (default 1.2 s), the most the run takes to leave that tab for about:blank before it closes it (default 1.5 s) and
        // the quiet moment it waits after the page has gone (default 150 ms), and the directory of its per-tab lock files (default: ~/.douyin-engineering/locks; DY_LOCK_DIR for the
        // child-process tests); for `capture --script`: a stand-in over the page driver (what it lacks is the real driver's) and how long a stop of the driver is waited for (default 1.5 s).
        readChromeSession: io.readChromeSession, httpUnsupported: io.httpUnsupported, sleep: io.sleep, onInterrupt: io.onInterrupt, drainMs: io.drainMs,
        quietMs: io.quietMs, closeTabMs: io.closeTabMs, leaveMs: io.leaveMs, leaveQuietMs: io.leaveQuietMs, lockDir: io.lockDir ?? (io.env?.DY_LOCK_DIR || undefined),
        pageDriver: io.pageDriver, driverStopMs: io.driverStopMs, hookMs: io.hookMs,
        command, transports: [],
    };
    // The --format ndjson output of this run (list-output.mjs), once it is opened: the catch below ends it with a summary line that says what stopped the run.
    let stream = null;
    let offInterrupt = null;
    try {
        if (!cmd && siteCommands[name]) {
            const [sub, ...subRest] = rest;
            if (!sub || sub === '--help' || sub === '-h' || sub === 'help') {
                io.stdout.write(siteUsage(name, siteCommands));
                return EXIT.OK;
            }
            cmd = siteCommands[name][sub];
            if (!cmd) throw usageError(`unknown command "${name} ${sub}"`, siteUsage(name, siteCommands).trim());
            rest = subRest;
            command = `${name} ${sub}`;
            ctx.command = command;
        }
        if (!cmd) {
            throw usageError(`unknown command "${name}"`,
                `Commands: ${Object.keys(COMMANDS).join(', ')}; sites: ${Object.keys(siteCommands).join(', ')}.`);
        }
        const { opts, positionals } = parseArgs(rest, { help: { type: 'boolean' }, ...cmd.options });
        if (opts.help) {
            io.stdout.write(cmd.help);
            return EXIT.OK;
        }
        if (positionals.length > 0) throw usageError(`unexpected argument "${positionals[0]}"`);
        // What the operator's command line said about --execute, recorded here, once, from the parsed options and before any module code runs: makeWriteTransport brands the
        // transport of a write command with THIS (write-transports.mjs). The `opts` the module holds is a plain object it may default, normalise or copy.
        declareInvocation(ctx, { execute: opts.execute === true });
        // --fields / --format: only for a command that carries the shared options (a `--format` of a command's own is its own); checked before anything is opened or sent.
        const listOut = cmd.options?.format === LIST_OUTPUT_OPTIONS.format ? listOutputOf(opts, { namesListings: cmd.namesListings === true }) : null;
        if (listOut?.format === 'ndjson') {
            stream = openNdjson({ io, outFile: opts.out, fields: listOut.fields, safe: jsonSafe });
            opts[LIST_OUTPUT] = stream;
            // a signal ends the process (bin/dy.mjs): the lines must end with a summary that says so, and not in the middle of a line
            offInterrupt = (ctx.onInterrupt ?? onInterrupt)(() => stream.interrupted((summary) => withTransport(summary, ctx), ctx.command));
        }
        const out = await cmd.run(opts, ctx);
        // (a command that wrote --out itself — `capture` does, with a copy to fall back to and a mode of 0600 — says so: its recording is never printed, and what became of
        // the file is its own exit code's business: it is 1 when the recording could not be saved anywhere)
        let where;
        if (stream) where = stream.finish(out, (summary) => withTransport(summary, ctx), ctx.note);
        else {
            const result = listOut?.fields ? shapeResult(out.result, listOut.fields, ctx.note) : out.result;
            where = out.outWritten ? 'file' : emit(withTransport(result, ctx), opts.out, io, { printIfOutFails: out.printIfOutFails === true });
        }
        const code = out.exitCode ?? EXIT.OK;
        // A command that could not put its result where it was asked to did not do what it was asked, however good its own outcome: 0 is 1.
        // (A write keeps its own exit code: it printed the result instead, and the code says what happened at the platform.)
        return where === 'lost' && code === EXIT.OK ? EXIT.FAILURE : code;
    } catch (err) {
        stream?.fail(err, (summary) => withTransport(summary, ctx), ctx.command);
        // (--format ndjson: rows that were written before the error were returned, whatever a hint says about nothing having been)
        const rowsNote = stream?.stoppedNote(err) ?? null;
        if (err instanceof DyError) {
            io.stderr.write(`${err.message}\n`);
            if (err.hint) io.stderr.write(`hint: ${err.hint}\n`);
            if (rowsNote) io.stderr.write(`${rowsNote}\n`);
            for (const line of failureNotes(err, ctx)) io.stderr.write(`${line}\n`);
            return err.exitCode;
        }
        io.stderr.write(`[INTERNAL] ${err?.stack || err}\n`);
        if (rowsNote) io.stderr.write(`${rowsNote}\n`);
        // A crash of the command after a write may have been sent is not "nothing was sent": the notes say what this run had sent (and whether that included a write).
        for (const line of failureNotes(err, ctx)) io.stderr.write(`${line}\n`);
        return EXIT.FAILURE;
    } finally {
        stream?.close();
        // A page connection a command forgot to close keeps the process alive after the result was printed (and a scheduler waiting for the exit
        // code): it is closed here. Only one that is still open — a command that closed its transport is not asked twice.
        for (const t of ctx.transports) {
            if (t?.kind !== 'page' || !t.conn) continue;
            try {
                t.close();
            } catch { /* closing must never change what a command reported */ }
        }
        // The lines of a --format ndjson run may still be on their way to a reader that is slow: a signal that comes now must still find the interrupt hook, which waits for them, or the
        // process would exit in the middle of the last line. It is let go when they have left.
        if (stream) await stream.flushed();
        offInterrupt?.();
    }
}

const describes = (t) => typeof t?.describe === 'function';

/** The result with a `transport` block saying how the requests travelled (never a cookie or a session value). */
function withTransport(result, ctx) {
    const used = ctx.transports.filter(describes);
    if (used.length === 0 || !result || typeof result !== 'object' || Array.isArray(result)) return result;
    return { ...result, transport: used.length === 1 ? used[0].describe() : used.map((t) => t.describe()) };
}

/** Extra stderr lines for a failed run: what was sent before it failed, and how to read an HTTP run's odd answer. */
function failureNotes(err, ctx) {
    const used = ctx.transports.filter(describes);
    const notes = [];
    const sent = used.reduce((n, t) => n + (t.requests ?? 0), 0);
    const tokens = used.reduce((n, t) => n + (t.handshakes ?? 0), 0);
    if (sent > 0) {
        // An anti-forgery token request is a platform request, but it is not the request itself: say how many of each.
        const split = tokens > 0 ? ` (${tokens} of them ${tokens === 1 ? 'an anti-forgery token request' : 'anti-forgery token requests'})` : '';
        notes.push(`note: this run had sent ${sent} platform request${sent === 1 ? '' : 's'} when it stopped${split}`);
    }
    // `err` may be a crash, not a DyError (the [INTERNAL] branch asks too): what it says about a write does not depend on what it is.
    if (ctx.transports.some(writeMayHaveLeft)) {
        notes.push('note: a write request of this run may have reached the platform before it stopped; read the object back before acting or running it again — nothing was retried');
    }
    if (err?.code === 'SCHEMA_MISMATCH' && used.some((t) => t.kind === 'http')) {
        notes.push('note: over HTTP no page signature is sent, so a missing or changed field can also mean the endpoint '
            + 'or the session did not accept the request; run the same command with --transport page to compare');
    }
    return notes;
}

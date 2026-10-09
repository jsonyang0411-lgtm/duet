# 千川页面抓包（2026-09-28）

> 由 `tools/summarize-captures.mjs` 从 `dy capture --url` 的抓包生成，只含名字：路径、查询与请求体字段名、是否签名、HTTP 状态、业务码。页面加上的通用参数（`__token`、`_bid`、`_lid`、`appid`、`a_bogus`、`verifyFp`、`fp`）不列。「阿明」列：阿明查查 2026-06 参数表里有没有同一路径（没有即新出现或阿明没用到）。

每个页面都会调的外壳接口（出现在 ≥60% 的页面上，42 个）不在各页重复列出：

`GET /ad/api/creation/get-nobid-compensate-invalid-info`、`GET /ad/api/creation/v1/ad/get-libra-min-budget-limit`、`GET /ad/api/creation/v1/config-manage/get-oeconfig-creation-link`、`GET /ad/api/creation/v1/district/get-all-districts-by-develop`、`GET /ad/api/creation/v1/uni-prom-product/default-aweme-user`、`GET /ad/api/pmc/agw/ListRoi2ProductNotDeleted`、`GET /ad/api/pmc/v1/uni-promotion/ad/check-grab-first-screen-limit`、`GET /ad/api/pmc/v1/uni-promotion/get-uni-red-pocket-info`、`GET /ad/api/promotion/v1/redpacket/get_account_activity_info`、`GET /ad/api/tool/agw/material/check-copy-material`、`GET /ad/api/tool/v1/get-copilot-entry-config`、`GET /ad/api/v1/account/agw/notice/count`、`GET /ad/api/v1/account/deposit/query-goods-direct-deposit-info`、`GET /ad/api/v1/account/getForbidRoi1AdInfo`、`GET /ad/api/v1/account/shop/can-shop-use-goods-direct-deposit`、`GET /ad/api/v1/account/user/get-whitelist`、`GET /ad/api/v1/account/user/info`、`GET /ad/ecom/marketing/api/v1/user/user_info_v2`、`GET /ad/ocean/api/v1/promotion/getOngoingPromotionList`、`GET /copilot/api/v1/agw/session/human/latest`、`GET /createV2/uni-prom-live`、`GET /creation/feed-live-standard`、`GET /doudian/ai/get_banner_info`、`GET /doudian/ai/get_frontier_access_info`、`GET /home`、`GET /nbs/api/bm/brand_matrix/list`、`GET /promotion-v2/index`、`GET /promotion-v2/standard`、`GET /qc_main_mono/vmok/qc-runtime/manifest/vmok-manifest.json`、`GET /uni-creation/live`、`GET /uni-prom`、`GET /vmok-modules/qc-copilot/manifest/vmok-manifest.json`、`GET /vmok-modules/qc-douxiaoer/manifest/vmok-manifest.json`、`GET /vmok-modules/qc-runtime/manifest/vmok-manifest.json`、`POST /ad/api/pmc/v1/config/center`、`POST /ad/api/v1/account/agw/copilot/check-doudian-hit-libra`、`POST /copilot/api/v1/agw/commonPush/pull/data`、`POST /copilot/api/v1/agw/commonPush/tidy/queue`、`POST /copilot/api/v1/agw/commonPush/unread/query`、`POST /copilot/api/v1/agw/user/preinit`、`POST /copilot/api/v1/agw/whiteList`、`POST /nbs/api/bm/brand_matrix/record`

## qianchuan-home — `/home`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/account/api/v2/dcar/check_adv_pop_up` | accountId |  |  | 200 |  | — |
| GET | `/ad/api/creation/v1/account/get-creation-status-for-awaken-customer` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/get-overall-growth_traction` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/product/product-detail-info` | aavid, gfversion, productId |  | 是 | 200 | status_code 0 | 有 |
| GET | `/ad/api/creation/v1/shop-prom/get-config-v2` | aavid, checkHasAd, checkHasAvailableAd, checkIsNobidKeyAdvertiser, checkShowGuideForGeneral, checkShowGuideForTopPotentialProducts, gfversion, needAvailableAdInfo, needAvailableAdTopPotentialProducts, needCreateInfo, needCreateInfoWhenCannotCreate |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/shop-prom/get-option` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/getUserConfAndDataSet` | aavid, gfversion | FilterParams, ModuleId, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/common/metric/templates` | aavid, filterParams, gfversion, moduleId |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/statQuery` | aavid, gfversion, reqFrom | ComparisonParams, DataSetKey, Dimensions, EndTime, Extra, Filters, Metrics, StartTime, aavid, refer | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/diagnosis/account` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/material/get_source_list_new` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/newcomer/report/check-modal` | aavid, gfversion, reportPosition |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/overview/getAnalysisReport` | aavid, gfversion | comparison_date_range, date_range, platform | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/agw/QueryCommissionKeyProducts` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/agw/uni/get-uni-prom-has-pc-delivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/ad/get_coll_ad_ids` | MarGoal, aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/audit/get-repair-pack-info` | aavid, gfversion | NeedShowData, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/diagnosis/getAdvLiveAdsClean` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/uni-promotion/ad/list-summary` | aavid, gfversion | AdFilter, DiscardTotalNum, Metrics, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/get_charge_info` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/get_user_global_status` | aavid, gfversion |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/getSummaryForTrialDelivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/get_auto_auth_guide` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/growth/check-user` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/whitelisting/get_growth_libra_info_by_shopId` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/automatic-rules/get-ecp-warning-notice` | aavid, configType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/get-ai-data-briefing-upgrade-switch` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/account-info/get-customer-id` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/v1/account/agw/dongchedi-contract-resign/is-contract-resign-needed` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/finance/check-goods-direct-red-pocket` | RedPocketIds, Scene, aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/finance/verify-auto-charge-entrance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-aweme-auth-notice` | aavid, gfversion, onlyNeedSystemAuthCancelTotal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-change-subject-notice` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-self-sign-prompt-info` | aavid, accountId, contPlatform, customerId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/home/notices` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/get-need-resign-cont-customer` | aavid, gfversion, platform |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/need-remind` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/check_adv_need_update_no_end_cont` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/get-contract-notice` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/daily-budget/get-account-budget` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/deposit/verify-goods-direct-deposit-entrance` | aavid, caller, clientType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-adv-balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get_adv_deposit_notify` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get-awaken-customer` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get-expiration-soon-redpacket-info` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get-first-industry` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get-tcc-info` | aavid, gfversion, key, tccName |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get-welfare-center-info` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/home/tcc/waterfall` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/home/total-balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/newcomer-roi2/get-adv-label` | aavid, gfversion |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/notice/qualification-change-status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/transfer/get-account-transfer-status` | aavid, accountId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uni_prom_config` | aavid, gfversion, needActivityInfo, needAdvUserInfo, needAwemeUserInfo, objectId, objectType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uniprom_auth_popupinfo` | aavid, gfversion, needPopupType |  | 是 | 200 | status_code 0 | — |

## audience-pkg — `/tools/audience-package/package-manage/pkg-manage`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/account/api/v2/dcar/check_adv_pop_up` | accountId |  |  | 200 |  | — |
| GET | `/ad/api/creation/agw/targetPkg/getPkgList` | NeedRelatedAdCount, aavid, campaignType, gfversion, page, pageSize |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/shop-prom/get-config-v2` | aavid, checkHasAvailableAd, gfversion, needAvailableAdInfo, needCreateInfo, needCreateInfoWhenCannotCreate |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/material/get_source_list_new` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/audit/get-repair-pack-info` | aavid, gfversion | NeedShowData, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/qcpx/video_whitelist` | aavid, gfversion, key |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/uni-promotion/ad/list-summary` | aavid, gfversion | AdFilter, DiscardTotalNum, Metrics, aavid | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/activity/batch-get-activity-hit-info` | aavid, gfversion | aavid, ecpActivityTypeList | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/get_try_post_activity_config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/getSummaryForTrialDelivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/growth/check-user` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/new_comers/assurance_delivery/send-self-customer-award` | aavid, gfversion | aavid, activityGroupId, utmId | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/automatic-rules/get-ecp-warning-notice` | aavid, configType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/config/get-guide-offline-config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/account-info/get-customer-id` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-aweme-auth-notice` | aavid, gfversion, onlyNeedSystemAuthCancelTotal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-self-sign-prompt-info` | aavid, accountId, contPlatform, customerId, gfversion |  | 是 | 200 | status_code -1 | — |
| GET | `/ad/api/v1/account/agw/home/notices` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/get-need-resign-cont-customer` | aavid, gfversion, platform |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/need-remind` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/check_adv_need_update_no_end_cont` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/get-contract-notice` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/deposit/verify-goods-direct-deposit-entrance` | aavid, caller, clientType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-adv-balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get_adv_deposit_notify` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/notice/qualification-change-status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/transfer/get-account-transfer-status` | aavid, accountId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uni_prom_config` | aavid, gfversion, needActivityInfo, needAdvUserInfo, needAwemeUserInfo, objectId, objectType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uniprom_auth_popupinfo` | aavid, gfversion, needPopupType |  | 是 | 200 | status_code 0 | — |

## auto-rules — `/tools/automatic-rules/rule-management/rule-manage`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/account/api/v2/dcar/check_adv_pop_up` | accountId |  |  | 200 |  | — |
| GET | `/ad/api/creation/v1/shop-prom/get-config-v2` | aavid, checkHasAvailableAd, gfversion, needAvailableAdInfo, needCreateInfo, needCreateInfoWhenCannotCreate |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/material/get_source_list_new` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/audit/get-repair-pack-info` | aavid, gfversion | NeedShowData, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/qcpx/video_whitelist` | aavid, gfversion, key |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/uni-promotion/ad/list-summary` | aavid, gfversion | AdFilter, DiscardTotalNum, Metrics, aavid | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/activity/batch-get-activity-hit-info` | aavid, gfversion | aavid, ecpActivityTypeList | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/get_try_post_activity_config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/getSummaryForTrialDelivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/growth/check-user` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/new_comers/assurance_delivery/send-self-customer-award` | aavid, gfversion | aavid, activityGroupId, utmId | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/automatic-rules/get-ecp-warning-notice` | aavid, configType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/config/get-guide-offline-config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/account-info/get-customer-id` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-aweme-auth-notice` | aavid, gfversion, onlyNeedSystemAuthCancelTotal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-self-sign-prompt-info` | aavid, accountId, contPlatform, customerId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/home/notices` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/get-need-resign-cont-customer` | aavid, gfversion, platform |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/need-remind` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/check_adv_need_update_no_end_cont` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/get-contract-notice` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/deposit/verify-goods-direct-deposit-entrance` | aavid, caller, clientType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-adv-balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get_adv_deposit_notify` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/notice/qualification-change-status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/transfer/get-account-transfer-status` | aavid, accountId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uni_prom_config` | aavid, gfversion, needActivityInfo, needAdvUserInfo, needAwemeUserInfo, objectId, objectType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uniprom_auth_popupinfo` | aavid, gfversion, needPopupType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/ecom/marketing/api/v1/automaticRules/ruleList` | aavid, gfversion, page, pageSize |  | 是 | 200 | status_code 0 | — |

## boost — `/tools/smart-boost/smart-boost-tools/account-boost-manage`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/account/api/v2/dcar/check_adv_pop_up` | accountId |  |  | 200 |  | — |
| GET | `/ad/api/creation/v1/shop-prom/get-config-v2` | aavid, checkHasAvailableAd, gfversion, needAvailableAdInfo, needCreateInfo, needCreateInfoWhenCannotCreate |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/material/get_source_list_new` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/audit/get-repair-pack-info` | aavid, gfversion | NeedShowData, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/qcpx/video_whitelist` | aavid, gfversion, key |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/uni-promotion/ad/list-summary` | aavid, gfversion | AdFilter, DiscardTotalNum, Metrics, aavid | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/activity/batch-get-activity-hit-info` | aavid, gfversion | aavid, ecpActivityTypeList | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/get_try_post_activity_config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/getSummaryForTrialDelivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/growth/check-user` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/new_comers/assurance_delivery/send-self-customer-award` | aavid, gfversion | aavid, activityGroupId, utmId | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/agw/account/boost/list` | aavid, gfversion, page, pageSize |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/agw/account/boost/status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/automatic-rules/get-ecp-warning-notice` | aavid, configType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/config/get-guide-offline-config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/account-info/get-customer-id` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-aweme-auth-notice` | aavid, gfversion, onlyNeedSystemAuthCancelTotal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-self-sign-prompt-info` | aavid, accountId, contPlatform, customerId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/home/notices` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/get-need-resign-cont-customer` | aavid, gfversion, platform |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/need-remind` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/check_adv_need_update_no_end_cont` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/get-contract-notice` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/deposit/verify-goods-direct-deposit-entrance` | aavid, caller, clientType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-adv-balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get_adv_deposit_notify` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/notice/qualification-change-status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/transfer/get-account-transfer-status` | aavid, accountId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uni_prom_config` | aavid, gfversion, needActivityInfo, needAdvUserInfo, needAwemeUserInfo, objectId, objectType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uniprom_auth_popupinfo` | aavid, gfversion, needPopupType |  | 是 | 200 | status_code 0 | — |

## create-feed-live — `/creation/feed-live-standard`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| GET | `/ad/api/creation/agw/ad/get-custom-crowd` | aavid, awemeUserId, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/creation/agw/audience-estimate` | aavid, gfversion | Audience, ExternalAction, MarGoal | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/agw/creative/get-dynamic-pack` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/agw/targetPkg/getPkgList` | aavid, gfversion, marGoal, page, pageSize |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/material/get-scene-key-map` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/ad/search-ad-group` | aavid, campaignScene, campaignType, gfversion, keyword, marGoal, page, pageSize |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/aweme/get-account-risk-defense` | aavid, advInfo, event, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/aweme/get-aweme-list` | aavid, authTypes, gfversion, marGoal, needAwemePostPunish, needCommissionGray, needIsAwemeC, needIsExcellentLiveRoom, needLiveLimitInfo, needLiveUniPromAdInfo, needPagination, needProductRoi2Info, needProductUniPromApplyInfo, needPureBlockHitGray, needRoi2DeliveryLimit, needSingleVideoAuth, needUniPromPredictInfo, page, pageSize |  | 是 | 200 | status_code 0 | 有 |
| GET | `/ad/api/creation/v1/creative/get-creative-class-info` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/creation/v1/delivery-strategy/get-suggested-bid` | aavid, gfversion | campaignScene, campaignTypeView, externalAction, marGoal | 是 | 200 | status_code 2001 | — |
| GET | `/ad/api/creation/v1/material/get-source-list` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/uni-promotion/ad/get-roi2-migration-info` | aavid, gfversion, marGoal, scene |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/get_try_post_activity_config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/tag-library/get-material-tags` | aavid, gfversion, orderBy, page, pageSize |  | 是 | 200 | status_code 0 | — |

## create-uni-product — `/uni-creation/product`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| GET | `/ad/api/creation/material/enable-nobid-aigc` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/activity/get-roi2-product-redpacket-info-in-tab` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/aweme/get-account-risk-defense` | aavid, advInfo, event, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/aweme/get-aweme-list` | aavid, authTypes, awemeSourceMode, marGoal, needAllianceInfo, needAwemePostPunish, needCommissionGray, needIsAwemeC, needIsExcellentLiveRoom, needLiveLimitInfo, needPagination, needRoi2DeliveryLimit, needSingleVideoAuth, page, pageSize |  |  | 200 |  | 有 |
| GET | `/ad/api/creation/v1/aweme/get-aweme-list-v2` | aavid, action, entry, gfversion, marGoal, needCanApply, page, pageSize |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/get-qcpx-open-rate` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/shop-prom/get-ad-info` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/uni-prom-product/get-roi2-nobid-to-tc` | aavid |  |  | 200 |  | — |
| GET | `/ad/api/data/v1/promotion/uniPromHasPcDelivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | 有 |
| GET | `/ad/api/promotion/v1/activity/get_try_post_activity_config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/finance/check-goods-direct-red-pocket` | RedPocketIds, Scene, aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/finance/GetAdvCostLevelInfo` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get-is-sign-star-argeement` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/newcomer-roi2/get-creation-exp-group` | aavid |  |  | 200 |  | — |
| GET | `/ad/api/v1/account/shop/get-shop-limit-status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/allow_product_mall_uni_prom` | aavid, gfversion, userId |  | 是 | 200 | status_code 0 | — |

## crowd-list — `/dataV2/crowd/list`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/ad/api/data/v1/common/getUserConfAndDataSet` | aavid, gfversion | FilterParams, ModuleId, aavid |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/statQuery` | aavid, gfversion, reqFrom | DataSetKey, Dimensions, EndTime, Filters, Metrics, OrderBy, PageParams, StartTime, aavid, refer |  | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/qcpx/white-list` | aavid |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/getEcpAccountType` | aavid |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/v1/account/getRelatedShop` | aavid, gfversion | IsNeedShopDetail, IsNeedSpecificFlag, aavid |  | 200 | status_code 0 | — |

## data-goods — `/dataV2/goods-analyse`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/ad/api/data/v1/common/getUserConfAndDataSet` | aavid, gfversion | FilterParams, ModuleId, aavid |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/statQuery` | aavid, gfversion, reqFrom | DataSetKey, Dimensions, EndTime, Filters, Metrics, OrderBy, PageParams, StartTime, aavid, refer |  | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/qcpx/white-list` | aavid |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/getEcpAccountType` | aavid |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/v1/account/getRelatedShop` | aavid, gfversion | IsNeedShopDetail, IsNeedSpecificFlag, aavid |  | 200 | status_code 0 | — |

## data-live — `/dataV2/live-analysis`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| GET | `/ad/api/data/v1/board/pay_order_roi_block` | aavid, anchorID |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/getBindAwemeUsersByDateTime` | aavid, gfversion | AuthTypes, DataSetKey, EndTime, Metrics, OrderBys, PageParams, StartTime, aavid |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/common/getDataNotices` | aavid |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/getUserConfAndDataSet` | aavid, gfversion, reqFrom | FilterParams, ModuleId, aavid |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/common/metric/templates` | aavid, filterParams, gfversion, moduleId |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/statQuery` | aavid, gfversion, reqFrom | ComparisonParams, DataSetKey, Dimensions, EndTime, Filters, Metrics, OrderBy, PageParams, StartTime, aavid, refer |  | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/qcpx/white-list` | aavid |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/getEcpAccountType` | aavid |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/v1/account/getRelatedShop` | aavid, gfversion | IsNeedShopDetail, IsNeedSpecificFlag, aavid |  | 200 | status_code 0 | — |

## data-overview — `/dataV2/overview`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/ad/api/data/v1/common/getBindAwemeUsersByDateTime` | aavid, gfversion | EndTime, PageParams, StartTime, aavid |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/common/getDataNotices` | aavid |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/getUserConfAndDataSet` | aavid, gfversion, reqFrom | FilterParams, ModuleId, aavid |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/common/metric/templates` | aavid, filterParams, gfversion, moduleId |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/common/shopInfo` | aavid, shopId |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/statQuery` | aavid, gfversion, reqFrom | ComparisonParams, CruxHints, DataSetKey, Dimensions, EndTime, Filters, Metrics, OrderBy, PageParams, StartTime, aavid, refer |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/diagnosisConclusion/get_list_diagnosis_ads` | aavid, marGoal, metrics, orderField, orderType |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/dmp/industry_category` | aavid, type |  |  | 200 |  | — |
| POST | `/ad/api/data/v1/overview/crowd/list` | aavid, gfversion | MetricEndTime, MetricStartTime, PageParams, SortDesc, SortParam, StatusList, UseType, aavid |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/overview/data` | aavid, gfversion | ComparisonParams, DataSetKey, Dimensions, EndTime, Filters, Metrics, StartTime, aavid |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/overview/get_offical_class_list` | aavid |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/overview/getAnalysisReport` | aavid, gfversion | aavid, comparison_date_range, date_range |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/overview/notice/list` | aavid |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/overview/rank/list` | aavid |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/qcpx/white-list` | aavid |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/getEcpAccountType` | aavid |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/v1/account/getRelatedShop` | aavid, gfversion | IsNeedShopDetail, IsNeedSpecificFlag, aavid |  | 200 | status_code 0 | — |

## data-report — `/dataV2/report`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| GET | `/ad/api/data/v1/common/getDataNotices` | aavid |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/getUserConfAndDataSet` | aavid, gfversion | FilterParams, ModuleId, aavid |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/getUserConfAndDataSetByFrameId` | aavid, gfversion | FrameId, aavid |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/common/metric/templates` | aavid, filterParams, gfversion, moduleId |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/statQuery` | aavid, gfversion, reqFrom | ComparisonParams, DataSetKey, Dimensions, EndTime, Filters, Metrics, OrderBy, PageParams, StartTime, aavid, refer |  | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/qcpx/white-list` | aavid |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/getEcpAccountType` | aavid |  |  | 200 | status_code 0 | — |
| POST | `/ad/api/v1/account/getRelatedShop` | aavid, gfversion | IsNeedShopDetail, IsNeedSpecificFlag, aavid |  | 200 | status_code 0 | — |

## material-picture — `/tools/creative-management/picture-library`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/account/api/v2/dcar/check_adv_pop_up` | accountId |  |  | 200 |  | — |
| GET | `/ad/api/creation/material/image-list` | aavid, auditStatuses, field, from, gfversion, imageModes, materialDeliveryStatus, metrics, metricsEndTime, metricsStartTime, orderBy, page, pageSize, queryString, source, tags |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/shop-prom/get-config-v2` | aavid, checkHasAvailableAd, gfversion, needAvailableAdInfo, needCreateInfo, needCreateInfoWhenCannotCreate |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/getUserConfAndDataSet` | aavid, gfversion | FilterParams, ModuleId, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/material/get_source_list_new` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/audit/get-repair-pack-info` | aavid, gfversion | NeedShowData, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/qcpx/video_whitelist` | aavid, gfversion, key |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/uni-promotion/ad/list-summary` | aavid, gfversion | AdFilter, DiscardTotalNum, Metrics, aavid | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/activity/batch-get-activity-hit-info` | aavid, gfversion | aavid, ecpActivityTypeList | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/get_try_post_activity_config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/getSummaryForTrialDelivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/growth/check-user` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/new_comers/assurance_delivery/send-self-customer-award` | aavid, gfversion | aavid, activityGroupId, utmId | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/automatic-rules/get-ecp-warning-notice` | aavid, configType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/config/get-guide-offline-config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/creative/get-material-source-list` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/tag-library/get-material-tags` | aavid, gfversion, orderBy, page, pageSize |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/account-info/get-customer-id` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-aweme-auth-notice` | aavid, gfversion, onlyNeedSystemAuthCancelTotal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-self-sign-prompt-info` | aavid, accountId, contPlatform, customerId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/home/notices` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/get-need-resign-cont-customer` | aavid, gfversion, platform |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/need-remind` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/check_adv_need_update_no_end_cont` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/get-contract-notice` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/deposit/verify-goods-direct-deposit-entrance` | aavid, caller, clientType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-adv-balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get_adv_deposit_notify` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/notice/qualification-change-status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/transfer/get-account-transfer-status` | aavid, accountId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uni_prom_config` | aavid, gfversion, needActivityInfo, needAdvUserInfo, needAwemeUserInfo, objectId, objectType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uniprom_auth_popupinfo` | aavid, gfversion, needPopupType |  | 是 | 200 | status_code 0 | — |
| GET | `/sif/sif.js` |  |  |  | 200 |  | — |

## material-video — `/creative/material-management/video-library`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/account/api/v2/dcar/check_adv_pop_up` | accountId |  |  | 200 |  | — |
| GET | `/ad/api/creation/material/video-list` | aavid, analysisType, auditStatuses, field, from, gfversion, imageModes, materialDeliveryStatus, metrics, metricsEndTime, metricsStartTime, orderBy, page, pageSize, queryString, source, tags |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/shop-prom/get-config-v2` | aavid, checkHasAvailableAd, gfversion, needAvailableAdInfo, needCreateInfo, needCreateInfoWhenCannotCreate |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/getUserConfAndDataSet` | aavid, gfversion | FilterParams, ModuleId, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/material/get_source_list_new` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/audit/get-repair-pack-info` | aavid, gfversion | NeedShowData, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/qcpx/video_whitelist` | aavid, gfversion, key |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/uni-promotion/ad/list-summary` | aavid, gfversion | AdFilter, DiscardTotalNum, Metrics, aavid | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/activity/batch-get-activity-hit-info` | aavid, gfversion | aavid, ecpActivityTypeList | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/get_try_post_activity_config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/getSummaryForTrialDelivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/growth/check-user` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/new_comers/assurance_delivery/send-self-customer-award` | aavid, gfversion | aavid, activityGroupId, utmId | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/automatic-rules/get-ecp-warning-notice` | aavid, configType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/config/get-guide-offline-config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/creative/get-material-source-list` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/tag-library/get-material-tags` | aavid, gfversion, orderBy, page, pageSize |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/account-info/get-customer-id` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-aweme-auth-notice` | aavid, gfversion, onlyNeedSystemAuthCancelTotal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-self-sign-prompt-info` | aavid, accountId, contPlatform, customerId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/home/notices` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/get-need-resign-cont-customer` | aavid, gfversion, platform |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/need-remind` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/check_adv_need_update_no_end_cont` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/get-contract-notice` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/deposit/verify-goods-direct-deposit-entrance` | aavid, caller, clientType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-adv-balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get_adv_deposit_notify` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/notice/qualification-change-status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/transfer/get-account-transfer-status` | aavid, accountId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uni_prom_config` | aavid, gfversion, needActivityInfo, needAdvUserInfo, needAwemeUserInfo, objectId, objectType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uniprom_auth_popupinfo` | aavid, gfversion, needPopupType |  | 是 | 200 | status_code 0 | — |
| GET | `/sif/sif.js` |  |  |  | 200 |  | — |

## promo-standard — `/promotion-v2/standard`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/account/api/v2/dcar/check_adv_pop_up` | accountId |  |  | 200 |  | — |
| GET | `/ad/api/creation/agw/ad/get-custom-crowd` | aavid, awemeUserId |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/ad/ad-detail-plus` | aavid, adid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/district/get-all-districts` | aavid, level |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/redpacket/getBrandPromotionTaskStatus` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/shop-prom/get-config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/shop-prom/get-config-v2` | aavid, checkHasAvailableAd, checkIsNobidKeyAdvertiser, checkShowGuideForGeneral, gfversion, needAvailableAdInfo, needCreateInfo, needCreateInfoNobidOrTc, needCreateInfoWhenCannotCreate |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/common/getPayGmvChangeDate` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/getUserConfAndDataSet` | ModuleId, aavid, gfversion | FilterParams, ModuleId, _fetch_start_, _origin_ajax_, _preload_, aavid |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/common/metric/templates` | aavid, filterParams, gfversion, moduleId |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/statQuery` | aavid, gfversion, reqFrom | ComparisonParams, DataSetKey, Dimensions, EndTime, Filters, Metrics, OrderBy, StartTime, aavid, refer | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/diagnosis/get-optimization-info` | aavid, campaignType, gfversion, lowQualityType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/home/get-recently-stat` | aavid, adlabMode, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/material/get_source_list_new` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/agw/uni/get-uni-prom-has-pc-delivery` | _fetch_start_, aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/audit/get-repair-pack-info` | aavid, gfversion | NeedShowData, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/get_out_budget_campaign_info` | aavid, campaignType, dimension, gfversion, marGoal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/get_out_budget_plan_info` | aavid, campaignType, dimension, gfversion, marGoal |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/list_ads_required` | aavid, gfversion | _fetch_start_, _origin_ajax_, aavid, ad_cost_status, ad_iDs, ad_status_filter_type, auto_manage_filter, campaign_scene, campaign_type, dataSetKey, discardTotalNum, end_time, external_action_config, listAdsFromBusiness, mar_goal, metrics, modules, needHeatingTool, needRequestOptional, need_diagnosis, need_diagnosis_all, need_quota, optimize_period, order_by_type, page, page_size, smart_bid_type, start_time | 是 | 200 | status_code 0 | 有 |
| GET | `/ad/api/pmc/v1/mallProduct/getActivityCenterInfo` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/popup_frequency` | aavid, gfversion | aavid, actionID, dolphinKey | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/standard/get_summary_info` | aavid, gfversion | aavid, ad_cost_status, ad_iDs, ad_status_filter_type, auto_manage_filter, campaign_scene, campaign_type, dataSetKey, end_time, external_action_config, mar_goal, metrics, needHeatingTool, need_diagnosis, need_diagnosis_all, need_quota, optimize_period, order_by_type, page, page_size, smart_bid_type, start_time | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/uni-promotion/ad/batch_get_brother_ad` | aavid, gfversion, ids |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/uni-promotion/ad/get-roi2-migration-info` | aavid, gfversion, marGoal, roi2MigrationType, uni_live_2025_618_migration |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/uni-promotion/ad/list-summary` | aavid, gfversion | AdFilter, DiscardTotalNum, Metrics, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/get_try_post_activity_config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/getSummaryForTrialDelivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/growth/check-user` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/automatic-rules/get-ecp-warning-notice` | aavid, configType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/quota/check-adv-quota-data` | CampaignType, aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/account-info/get-customer-id` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/daily-budget/get-remain-update-times` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/v1/account/agw/dongchedi-contract-resign/resign-validation` | aavid, gfversion | aavid, customerId, platform | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/finance/verify-auto-charge-entrance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-aweme-auth-notice` | aavid, gfversion, onlyNeedSystemAuthCancelTotal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-self-sign-prompt-info` | aavid, accountId, contPlatform, customerId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/home/notices` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/get-need-resign-cont-customer` | aavid, gfversion, platform |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/need-remind` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/check_adv_need_update_no_end_cont` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/get-contract-notice` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/daily-budget/get-account-budget` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/deposit/verify-goods-direct-deposit-entrance` | aavid, caller, clientType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get_adv_balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-adv-balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-shared-budget` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get_adv_deposit_notify` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get-welfare-center-info` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/notice/qualification-change-status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/transfer/get-account-transfer-status` | aavid, accountId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uni_prom_config` | aavid, gfversion, needActivityInfo, needAdvUserInfo, needAwemeUserInfo, objectId, objectType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uniprom_auth_popupinfo` | aavid, gfversion, needPopupType |  | 是 | 200 | status_code 0 | — |
| HEAD | `/ad/marketing/data/api/v1/diagnosis/adv_quota_data` |  |  | 是 | 200 |  | — |
| GET | `/ad/marketing/data/api/v1/diagnosis/adv_quota_data` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |

## task-center — `/tools/task-center/batch-task`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/account/api/v2/dcar/check_adv_pop_up` | accountId |  |  | 200 |  | — |
| GET | `/ad/api/creation/v1/shop-prom/get-config-v2` | aavid, checkHasAvailableAd, gfversion, needAvailableAdInfo, needCreateInfo, needCreateInfoWhenCannotCreate |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/material/get_source_list_new` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/audit/get-repair-pack-info` | aavid, gfversion | NeedShowData, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/qcpx/video_whitelist` | aavid, gfversion, key |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/uni-promotion/ad/list-summary` | aavid, gfversion | AdFilter, DiscardTotalNum, Metrics, aavid | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/activity/batch-get-activity-hit-info` | aavid, gfversion | aavid, ecpActivityTypeList | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/get_try_post_activity_config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/getSummaryForTrialDelivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/growth/check-user` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/promotion/v1/new_comers/assurance_delivery/send-self-customer-award` | aavid, gfversion | aavid, activityGroupId, utmId | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/automatic-rules/get-ecp-warning-notice` | aavid, configType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/config/get-guide-offline-config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/task/center/get-batch-task-list` | aavid, gfversion, page, page_size |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/account-info/get-customer-id` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-aweme-auth-notice` | aavid, gfversion, onlyNeedSystemAuthCancelTotal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-self-sign-prompt-info` | aavid, accountId, contPlatform, customerId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/home/notices` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/get-need-resign-cont-customer` | aavid, gfversion, platform |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/need-remind` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/check_adv_need_update_no_end_cont` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/get-contract-notice` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/deposit/verify-goods-direct-deposit-entrance` | aavid, caller, clientType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-adv-balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get_adv_deposit_notify` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/notice/qualification-change-status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/transfer/get-account-transfer-status` | aavid, accountId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uni_prom_config` | aavid, gfversion, needActivityInfo, needAdvUserInfo, needAwemeUserInfo, objectId, objectType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uniprom_auth_popupinfo` | aavid, gfversion, needPopupType |  | 是 | 200 | status_code 0 | — |

## uni-prom-overall — `/overall-prom`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/account/api/v2/dcar/check_adv_pop_up` | accountId |  |  | 200 |  | — |
| GET | `/ad/api/creation/v1/shop-prom/get-config-v2` | aavid, checkHasAd, checkHasAvailableAd, checkHasUndeletedAd, checkIsNobidKeyAdvertiser, checkShowGuideForTopPotentialProducts, gfversion, needAvailableAdInfo, needAvailableAdTopPotentialProducts, needAvailableBrotherAd, needCreateInfo, needCreateInfoWhenCannotCreate, needGuideInfo, needHitPriorityGuidedGroup, needIncentiveInfo, needPcCreateInfoHint, needPriorityConfig |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/shop-prom/get-option` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/statQuery` | aavid, gfversion, reqFrom | DataSetKey, EndTime, Filters, Metrics, StartTime, aavid, refer | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/home/get-recently-stat` | aavid, adlabMode, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/material/get_source_list_new` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/agw/uni/get-uni-prom-has-pc-delivery` | AdlabScene, aavid, gfversion |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/ad/get_overall_marketing_upgrade_ad` | AdID, MarGoal, aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/ad/get_overall_upgrade_info` | aavid, gfversion, hitAwemeOpeimitze, hitCommissionFreeUpgrade, marGoal |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/audit/get-repair-pack-info` | aavid, gfversion | NeedShowData, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/uni-promotion/ad/batch_get_brother_ad` | aavid, gfversion, ids |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/uni-promotion/ad/list-summary` | aavid, gfversion | AdFilter, DiscardTotalNum, Metrics, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/agw/IsAdvHitGrandPromotion` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/getSummaryForTrialDelivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/growth/check-user` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/automatic-rules/get-ecp-warning-notice` | aavid, configType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/account-info/get-customer-id` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/daily-budget/get-remain-update-times` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/finance/verify-auto-charge-entrance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-aweme-auth-notice` | aavid, gfversion, onlyNeedSystemAuthCancelTotal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-self-sign-prompt-info` | aavid, accountId, contPlatform, customerId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/home/notices` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/get-need-resign-cont-customer` | aavid, gfversion, platform |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/need-remind` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/check_adv_need_update_no_end_cont` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/get-contract-notice` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/daily-budget/get-account-budget` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/deposit/verify-goods-direct-deposit-entrance` | aavid, caller, clientType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-adv-balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-shared-budget` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get_adv_deposit_notify` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get-welfare-center-info` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/notice/qualification-change-status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/transfer/get-account-transfer-status` | aavid, accountId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uni_prom_config` | aavid, gfversion, needActivityInfo, needAdvUserInfo, needAwemeUserInfo, objectId, objectType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uniprom_auth_popupinfo` | aavid, gfversion, needPopupType |  | 是 | 200 | status_code 0 | — |
| GET | `/qc_pmc/vmok/manifest/vmok-manifest.json` |  |  |  | 200 |  | — |

## uni-prom — `/uni-prom`

| 方法 | 路径 | 查询字段 | 请求体字段 | 签名 | HTTP | 业务码 | 阿明 |
|---|---|---|---|---|---|---|---|
| POST | `/account/api/v2/dcar/check_adv_pop_up` | accountId |  |  | 200 |  | — |
| POST | `/ad/api/creation/agw/aigc/get-account-aigc-creative-switch` | aavid, gfversion | NeedHomePageAigcSwitch | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/ad/ad-detail-plus` | aavid, adid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/aweme/get-aweme-list-v2` | aavid, action, entry, marGoal, needCanApply, page, pageSize |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/shop-prom/get-config-v2` | aavid, checkHasAd, checkHasAvailableAd, checkHasUndeletedAd, checkIsNobidKeyAdvertiser, checkShowGuideForGeneral, checkShowGuideForTopPotentialProducts, gfversion, needAvailableAdInfo, needAvailableAdTopPotentialProducts, needAvailableBrotherAd, needCreateInfo, needCreateInfoNobidOrTc, needCreateInfoWhenCannotCreate, needGuideInfo, needHitPriorityGuidedGroup, needIncentiveInfo, needPcCreateInfoHint, needPriorityConfig |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/creation/v1/shop-prom/get-option` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/batchGetUserConfAndDataSet` | aavid | aavid, data | 是 | 200 |  | — |
| GET | `/ad/api/data/v1/common/getPayGmvChangeDate` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/getUserConfAndDataSet` | ModuleId, aavid, gfversion, reqFrom | FilterParams, ModuleId, _origin_ajax_, aavid |  | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/common/metric/templates` | aavid, filterParams, gfversion, moduleId, queryCondition |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/data/v1/common/statQuery` | aavid, gfversion, reqFrom | DataSetKey, EndTime, Filters, Metrics, StartTime, aavid, refer | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/home/get-recently-stat` | aavid, adlabMode, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/material/get_source_list_new` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/data/v1/newcomer/report/check-modal` | aavid, gfversion, reportPosition |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/agw/getDarkWatermarkCount` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/agw/uni/get-uni-prom-has-pc-delivery` | AdlabScene, aavid, gfversion |  |  | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/ad/get_coll_ad_ids` | MarGoal, aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/ad/get_overall_marketing_upgrade_ad` | AdID, MarGoal, aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/audit/get-repair-pack-info` | aavid, gfversion | NeedShowData, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/diagnosis/getAdvLiveAdsClean` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/get_out_budget_campaign_info` | aavid, campaignType, dimension, gfversion, marGoal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/get_out_budget_plan_info` | aavid, campaignType, dimension, gfversion, marGoal |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/query_ad_ids_by_cond` | aavid, gfversion | NeedTotalNum, OrderBy, PageParams, QueryAdIdsFilter | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/pmc/v1/uni-promotion/ad/batch_get_brother_ad` | aavid, gfversion, ids |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/pmc/v1/uni-promotion/ad/list-required` | aavid, gfversion | Params, UseNewChain, _origin_ajax_, aavid | 是 | 200 | status_code 0 | 有 |
| POST | `/ad/api/pmc/v1/uni-promotion/ad/list-summary` | aavid, gfversion | AdFilter, DiscardTotalNum, Metrics, aavid | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/agw/IsAdvHitGrandPromotion` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/get_try_post_activity_config` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/activity/getSummaryForTrialDelivery` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/get_auto_auth_guide` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/promotion/v1/growth/check-user` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/tool/v1/automatic-rules/get-ecp-warning-notice` | aavid, configType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/account-info/get-customer-id` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/daily-budget/get-remain-update-times` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| POST | `/ad/api/v1/account/agw/dongchedi-contract-resign/resign-validation` | aavid, gfversion | customerId, platform | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/finance/verify-auto-charge-entrance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-aweme-auth-notice` | aavid, gfversion, onlyNeedSystemAuthCancelTotal |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/get-self-sign-prompt-info` | aavid, accountId, contPlatform, customerId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/home/notices` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/get-need-resign-cont-customer` | aavid, gfversion, platform |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/agw/service-agent/need-remind` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/check_adv_need_update_no_end_cont` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/contract/get-contract-notice` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/daily-budget/get-account-budget` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/deposit/verify-goods-direct-deposit-entrance` | aavid, caller, clientType, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get_adv_balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-adv-balance` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/finance/get-shared-budget` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get_adv_deposit_notify` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/get-welfare-center-info` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/newcomer-roi2/get-creation-exp-group` | aavid, gfversion, needCaptureError |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/notice/qualification-change-status` | aavid, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/transfer/get-account-transfer-status` | aavid, accountId, gfversion |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uni_prom_config` | aavid, gfversion, needActivityInfo, needAdvUserInfo, needAwemeUserInfo, objectId, objectType |  | 是 | 200 | status_code 0 | — |
| GET | `/ad/api/v1/account/uni_prom/get_uniprom_auth_popupinfo` | aavid, gfversion, needPopupType |  | 是 | 200 | status_code 0 | — |
| GET | `/qc_pmc/vmok/manifest/vmok-manifest.json` |  |  |  | 200 |  | — |


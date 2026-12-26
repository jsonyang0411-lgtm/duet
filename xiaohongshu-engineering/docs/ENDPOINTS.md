# 千帆接口目录（按微前端）

> 由 `tools/extract-bundle.mjs` 从各应用自己的公开 bundle 生成，不要手改。抽取于 2026-10-13。
> 「证据」：call = 代码里调用 HTTP 客户端（方法可信）；literal = 只是路径常量（方法未知）。「读/写」按路径用词推测（带 `?`），以抓包为准。「抓包」标出真实抓包里见过的接口。
> 这是接口目录，不代表完成度：命令实现与真实验证见 [FEATURE-MAP.md](FEATURE-MAP.md)。

| 应用 | 模块 | bundle | 接口（call / literal） | 抓包见过 |
|---|---|---|---|---|
| `ads-cf` | 乘风推广 | 6 个文件 | 245（218 / 27） | 32 |
| `itemark` | 商品 | 85 个文件 | 238（166 / 72） | 18 |
| `fulfillmentorderark` | 订单 | 117 个文件（另有 1 个分块在分块表里但 404） | 370（141 / 229） | 21 |
| `datacenterark` | 数据中心 | 95 个文件 | 76（5 / 71） | 9 |
| `systemark` | 首页 | 24 个文件 | 99（37 / 62） | 21 |
| `activityark` | 营销活动 | 110 个文件 | 208（95 / 113） | 20 |
| `promotionark` | 优惠券/营销工具/营销数据 | 180 个文件 | 262（0 / 262） | 34 |
| `ark-app-promotion` | 晒单有礼 | 36 个文件（另有 1 个分块在分块表里但 404） | 124（0 / 124） | 18 |
| `fulfillmentlogisticsark` | 仓库管理/仓库优先级 | 98 个文件 | 281（117 / 164） | 8 |
| `fulfillmentaftersaleark` | 售后 | 26 个文件 | 242（66 / 176） | 12 |
| `app-merchant-ticket` | 投诉纠纷（客服工单） | 3 个文件 | 90（26 / 64） | 3 |
| `ark-app-merchant` | 货款资金/国补订单结算 | 3 个文件 | 230（26 / 204） | 3 |
| `biz-finance` | 保证金/结算账单 | 3 个文件 | 141（0 / 141） | 2 |
| `ark-app-item` | 评价管理 | 129 个文件（另有 2 个分块在分块表里但 404） | 232（0 / 232） | 12 |
| `noteark` | 搜索运营 | 52 个文件 | 160（109 / 51） | 9 |
| `themisark` | 店铺体检/违规举报/发货负反馈 | 87 个文件 | 154（118 / 36） | 16 |
| `ark-distribution` | 买手合作 | 3 个文件 | 326（0 / 326） | 26 |
| `ark-app-circle` | 人群运营/运营计划 | 80 个文件 | 67（0 / 67） | 5 |
| `sellerark` | 买点洞察/出海领航协议页 | 137 个文件 | 384（253 / 131） | 9 |
| `ark-app-barley` | 店铺装修 | 58 个文件 | 59（6 / 53） | 5 |
| `fulfillmentserviceark` |  | 23 个文件 | 213（35 / 178） | 9 |

## ads-cf（乘风推广）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| POST | `/agent/shadow_login` | call | write? |  |
| POST | `/agent/shadow/list` | call | read? |  |
| ? | `/api/ark` | literal | read? |  |
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/ark/crm` | literal | read? |  |
| ? | `/api/cas/customer/web/pwd-reset-token` | literal | read? |  |
| ? | `/api/cas/customer/web/qr-code` | literal | read? |  |
| ? | `/api/cas/customer/web/service-ticket` | literal | read? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| ? | `/api/cas/customer/web/verify-code` | literal | read? |  |
| ? | `/api/cas/customer/web/zones` | literal | read? |  |
| ? | `/api/edith/ad` | literal | read? |  |
| POST | `/api/edith/ad/account/aio/diagnosis/detail` | call | read? |  |
| GET | `/api/edith/ad/account/tracking/get` | call | read |  |
| POST | `/api/edith/ad/account/tracking/update` | call | write? |  |
| POST | `/api/edith/ad/ad_biz_spu/query` | call | read? |  |
| GET | `/api/edith/ad/ad_material/upload/web/permit` | call | read |  |
| POST | `/api/edith/ad/ad/auth-account` | call | read? |  |
| POST | `/api/edith/ad/ad/create` | call | write? |  |
| GET | `/api/edith/ad/ad/detail` | call | read |  |
| POST | `/api/edith/ad/ad/edit` | call | write? |  |
| POST | `/api/edith/ad/advanceconfig/template` | call | read? |  |
| POST | `/api/edith/ad/advanceconfig/template/delete` | call | write? |  |
| POST | `/api/edith/ad/advanceconfig/template/get` | call | read? |  |
| GET | `/api/edith/ad/advertiser/balance` | call | read | 见过 |
| POST | `/api/edith/ad/advertiser/brand/shadow/list` | call | read? |  |
| POST | `/api/edith/ad/advertiser/budget` | call | read? |  |
| POST | `/api/edith/ad/advertiser/kol/shadow/list` | call | read? |  |
| POST | `/api/edith/ad/advertiser/schedule/budget/update` | call | write? |  |
| GET | `/api/edith/ad/advertiser/task/trigger` | call | read | 见过 |
| POST | `/api/edith/ad/ai/live/recommend` | call | read? |  |
| POST | `/api/edith/ad/ai/spu/recommend` | call | read? | 见过 |
| POST | `/api/edith/ad/apollo/config` | call | read? | 见过 |
| POST | `/api/edith/ad/authorize/r2/check` | call | read? |  |
| POST | `/api/edith/ad/authorize/r2/create` | call | write? |  |
| GET | `/api/edith/ad/authorize/r2/page` | call | read |  |
| GET | `/api/edith/ad/authorize/r2/shop/name` | call | read |  |
| GET | `/api/edith/ad/authorize/r2/user` | call | read | 见过 |
| POST | `/api/edith/ad/batch_query_aigc_pic_count` | call | read? |  |
| POST | `/api/edith/ad/batch/bind/cooperation_code` | call | write? |  |
| POST | `/api/edith/ad/batch/bind/cooperation_code/check` | call | read? |  |
| POST | `/api/edith/ad/batch/bind/cooperation_code/check/v2` | call | read? |  |
| POST | `/api/edith/ad/batch/bind/cooperation_code/v2` | call | write? |  |
| POST | `/api/edith/ad/batch/get/material/prefer/info` | call | read? |  |
| POST | `/api/edith/ad/bid/suggest` | call | read? |  |
| POST | `/api/edith/ad/brand/spu/list` | call | read? |  |
| POST | `/api/edith/ad/buyer/seller_info` | call | read? |  |
| POST | `/api/edith/ad/campaign_expand/list` | call | read? |  |
| POST | `/api/edith/ad/campaign/base/list` | call | read? |  |
| POST | `/api/edith/ad/campaign/diagnosis/overall` | call | read? |  |
| POST | `/api/edith/ad/campaign/joint` | call | write? |  |
| POST | `/api/edith/ad/campaign/joint/info` | call | read? | 见过 |
| POST | `/api/edith/ad/campaign/list` | call | read? |  |
| POST | `/api/edith/ad/campaign/name` | call | read? |  |
| POST | `/api/edith/ad/campaign/query/explore` | call | read? |  |
| POST | `/api/edith/ad/campaign/r1/diagnosis/detail` | call | read? |  |
| POST | `/api/edith/ad/campaign/r2/diagnosis/detail` | call | read? |  |
| POST | `/api/edith/ad/campaign/subsidized/tag` | call | read? |  |
| POST | `/api/edith/ad/campaign/update/budget` | call | write? |  |
| POST | `/api/edith/ad/campaign/update/constraint_value` | call | write? |  |
| POST | `/api/edith/ad/campaign/update/explore` | call | write? |  |
| POST | `/api/edith/ad/campaign/update/new_customer` | call | write? |  |
| POST | `/api/edith/ad/campaign/update/qcpx` | call | write? |  |
| POST | `/api/edith/ad/campaign/update/search_bid_ratio` | call | write? |  |
| POST | `/api/edith/ad/campaign/update/shallow_constraint_value` | call | write? |  |
| POST | `/api/edith/ad/campaign/update/status` | call | write? |  |
| POST | `/api/edith/ad/campaign/update/time-period` | call | write? |  |
| POST | `/api/edith/ad/campaign/update/time-type` | call | write? |  |
| POST | `/api/edith/ad/cdn/image/playback` | call | read? | 见过 |
| GET | `/api/edith/ad/common/banners` | call | read |  |
| POST | `/api/edith/ad/common/whitelist/userid` | call | read? | 见过 |
| POST | `/api/edith/ad/common/whitelist/vsellerid` | call | read? | 见过 |
| GET | `/api/edith/ad/config/monitor-url-type` | call | read |  |
| POST | `/api/edith/ad/confirm/shadow` | call | write? |  |
| POST | `/api/edith/ad/coupon/querylist_new_cust` | call | read? | 见过 |
| POST | `/api/edith/ad/creative/trigger/img/generate` | call | write? |  |
| POST | `/api/edith/ad/creativity_set/list` | call | read? |  |
| POST | `/api/edith/ad/creativity/appeal` | call | write? |  |
| POST | `/api/edith/ad/creativity/appealnfo` | call | read? |  |
| GET | `/api/edith/ad/creativity/audit_refuse_reason` | call | read |  |
| POST | `/api/edith/ad/creativity/delete/photo` | call | write? |  |
| POST | `/api/edith/ad/creativity/list` | call | read? |  |
| POST | `/api/edith/ad/creativity/name` | call | read? |  |
| POST | `/api/edith/ad/creativity/prefer/audit/list` | call | read? |  |
| POST | `/api/edith/ad/creativity/prefer/switch` | call | write? |  |
| POST | `/api/edith/ad/creativity/preview` | call | read? |  |
| POST | `/api/edith/ad/creativity/update/status` | call | write? |  |
| GET | `/api/edith/ad/crm_load/banner/show` | call | read |  |
| POST | `/api/edith/ad/data/choose_tree` | call | read? |  |
| POST | `/api/edith/ad/data/commercial_spu_list` | call | read? |  |
| DELETE | `/api/edith/ad/data/custom/delete` | call | write? |  |
| GET | `/api/edith/ad/data/custom/get` | call | read |  |
| POST | `/api/edith/ad/data/custom/save` | call | write? |  |
| PUT | `/api/edith/ad/data/custom/update` | call | write? |  |
| POST | `/api/edith/ad/data/report` | call | read? |  |
| POST | `/api/edith/ad/delete/cover` | call | write? |  |
| GET | `/api/edith/ad/dimension_upgraded/config` | call | read | 见过 |
| GET | `/api/edith/ad/dimension_upgraded/open/period` | call | read |  |
| POST | `/api/edith/ad/dimension_upgraded/status` | call | read? |  |
| GET | `/api/edith/ad/edith/upload/web/permit` | call | read |  |
| POST | `/api/edith/ad/find/potential/spu` | call | read? | 见过 |
| POST | `/api/edith/ad/get/live-screen/over-all/trend-data` | call | read? |  |
| POST | `/api/edith/ad/gongming/ecommerce_payment_auto_recharge_setup` | call | write? |  |
| POST | `/api/edith/ad/gongming/ecommerce_payment_recharge` | call | write? |  |
| POST | `/api/edith/ad/gongming/ecommerce_payment_recharge_setup` | call | write? |  |
| POST | `/api/edith/ad/gongming/financial_security_setup` | call | write? |  |
| GET | `/api/edith/ad/gongming/query_ecommerce_payment_recharge_entity` | call | read | 见过 |
| GET | `/api/edith/ad/gongming/query_ecommerce_payment_recharge_settings` | call | read | 见过 |
| GET | `/api/edith/ad/gongming/query_recharge_order_by_order_no` | call | read |  |
| POST | `/api/edith/ad/gongming/query_wallet_protocol_operate_logs` | call | read? |  |
| POST | `/api/edith/ad/gongming/send_ecommerce_sms_code` | call | read? |  |
| POST | `/api/edith/ad/image/upload` | call | write? |  |
| POST | `/api/edith/ad/keyword/forbidden_check` | call | read? |  |
| POST | `/api/edith/ad/keyword/suggest` | call | read? |  |
| POST | `/api/edith/ad/keyword/user/path/recommend` | call | read? |  |
| POST | `/api/edith/ad/kol/advertiser/create` | call | write? |  |
| POST | `/api/edith/ad/live_room/adv/info` | call | read? |  |
| POST | `/api/edith/ad/live_room/find_live_room` | call | read? |  |
| POST | `/api/edith/ad/live_room/find_live_trailer` | call | read? |  |
| POST | `/api/edith/ad/live_room/get` | call | read? |  |
| POST | `/api/edith/ad/live_room/kos/find_live_room` | call | read? |  |
| POST | `/api/edith/ad/live/trailer/create` | call | write? |  |
| GET | `/api/edith/ad/long_task/detail` | call | read |  |
| POST | `/api/edith/ad/long_task/submit` | call | write? |  |
| GET | `/api/edith/ad/monitor-url-param` | call | read |  |
| POST | `/api/edith/ad/new/customer` | call | read? | 见过 |
| POST | `/api/edith/ad/new/customer/v2` | call | read? | 见过 |
| POST | `/api/edith/ad/note_relate_comment` | call | read? |  |
| POST | `/api/edith/ad/note/batch_note` | call | read? |  |
| POST | `/api/edith/ad/note/batch-check` | call | read? |  |
| GET | `/api/edith/ad/note/find_notes` | call | read |  |
| POST | `/api/edith/ad/note/query_recommend_note` | call | read? |  |
| POST | `/api/edith/ad/note/token` | call | read? |  |
| GET | `/api/edith/ad/other/platform/entry/info` | call | read | 见过 |
| POST | `/api/edith/ad/percent/user/white/query` | call | read? | 见过 |
| POST | `/api/edith/ad/prefer/trigger/title/generate` | call | write? |  |
| POST | `/api/edith/ad/query_generate_aigc_pic` | call | write? |  |
| POST | `/api/edith/ad/r1_material/bind` | call | write? |  |
| POST | `/api/edith/ad/r2/ad/create` | call | write? |  |
| POST | `/api/edith/ad/r2/ad/detail` | call | read? |  |
| POST | `/api/edith/ad/r2/ad/edit` | call | write? |  |
| POST | `/api/edith/ad/r2/follow/ad/create` | call | write? |  |
| POST | `/api/edith/ad/r2/follow/ad/detail` | call | read? |  |
| POST | `/api/edith/ad/r2/follow/ad/edit` | call | write? |  |
| POST | `/api/edith/ad/r2/follow/config` | call | read? |  |
| POST | `/api/edith/ad/r2/live_room/info` | call | read? |  |
| POST | `/api/edith/ad/r2/suggest` | call | read? | 见过 |
| POST | `/api/edith/ad/resource/info` | call | read? | 见过 |
| POST | `/api/edith/ad/roi/suggest` | call | read? | 见过 |
| POST | `/api/edith/ad/rtb/history/create` | call | write? |  |
| POST | `/api/edith/ad/rtb/history/list` | call | read? |  |
| POST | `/api/edith/ad/save_aigc_material` | call | write? |  |
| POST | `/api/edith/ad/search/topic/ai/material/list` | call | read? |  |
| POST | `/api/edith/ad/search/topic/list` | call | read? |  |
| POST | `/api/edith/ad/search/window/activity/bind/spu/list` | call | read? |  |
| POST | `/api/edith/ad/search/window/activity/detail` | call | read? |  |
| POST | `/api/edith/ad/search/window/activity/list` | call | read? |  |
| POST | `/api/edith/ad/search/window/activity/sku/list` | call | read? |  |
| POST | `/api/edith/ad/search/window/bid/status/update` | call | write? |  |
| POST | `/api/edith/ad/search/window/charge/type/update` | call | write? |  |
| POST | `/api/edith/ad/search/window/create` | call | write? |  |
| POST | `/api/edith/ad/search/window/detail` | call | read? |  |
| POST | `/api/edith/ad/search/window/list` | call | read? |  |
| POST | `/api/edith/ad/search/window/preview` | call | read? |  |
| GET | `/api/edith/ad/search/window/switch` | call | read |  |
| POST | `/api/edith/ad/search/window/update` | call | write? |  |
| POST | `/api/edith/ad/search/window/update/status` | call | write? |  |
| GET | `/api/edith/ad/search/window/user/info` | call | read |  |
| POST | `/api/edith/ad/search/window/user/info/update` | call | write? |  |
| GET | `/api/edith/ad/shadow/confirm/info` | call | read |  |
| POST | `/api/edith/ad/shadow/login` | call | write? |  |
| GET | `/api/edith/ad/shadow/return` | call | read |  |
| POST | `/api/edith/ad/shop/campaign/check/eligibility` | call | read? |  |
| POST | `/api/edith/ad/shop/campaign/create` | call | write? |  |
| POST | `/api/edith/ad/shop/campaign/detail` | call | read? |  |
| POST | `/api/edith/ad/shop/campaign/edit` | call | write? |  |
| POST | `/api/edith/ad/shop/campaign/product/list` | call | read? |  |
| POST | `/api/edith/ad/spu/batch_find_spu` | call | read? |  |
| POST | `/api/edith/ad/spu/find_spu` | call | read? |  |
| POST | `/api/edith/ad/spu/note_relate_spu` | call | read? |  |
| POST | `/api/edith/ad/spu/potential_spu/judge` | call | read? | 见过 |
| POST | `/api/edith/ad/substituted-account` | call | read? | 见过 |
| POST | `/api/edith/ad/super/login` | call | write? |  |
| POST | `/api/edith/ad/target/blogger/list` | call | read? |  |
| POST | `/api/edith/ad/target/crowd/estimate` | call | read? |  |
| POST | `/api/edith/ad/target/industry` | call | read? |  |
| POST | `/api/edith/ad/target/keyword/judge` | call | read? |  |
| POST | `/api/edith/ad/target/keyword/recommend` | call | read? |  |
| POST | `/api/edith/ad/target/keyword/search` | call | read? |  |
| POST | `/api/edith/ad/target/qualify` | call | read? |  |
| POST | `/api/edith/ad/target/template/add` | call | write? |  |
| POST | `/api/edith/ad/target/template/apply` | call | write? |  |
| POST | `/api/edith/ad/target/template/delete` | call | write? |  |
| POST | `/api/edith/ad/target/template/query` | call | read? |  |
| POST | `/api/edith/ad/target/template/relations` | call | read? |  |
| POST | `/api/edith/ad/target/template/update` | call | write? |  |
| POST | `/api/edith/ad/task/claim` | call | write? |  |
| POST | `/api/edith/ad/task/claimall` | call | write? |  |
| GET | `/api/edith/ad/task/count` | call | read |  |
| POST | `/api/edith/ad/task/dispatch` | call | write? | 见过 |
| GET | `/api/edith/ad/task/incentive` | call | read | 见过 |
| POST | `/api/edith/ad/task/list` | call | read? | 见过 |
| GET | `/api/edith/ad/task/statistic` | call | read |  |
| GET | `/api/edith/ad/task/wecome` | call | read | 见过 |
| POST | `/api/edith/ad/tool/keyword/recommend` | call | read? |  |
| POST | `/api/edith/ad/tool/keyword/wordbag/add` | call | write? |  |
| POST | `/api/edith/ad/tool/keyword/wordbag/detail` | call | read? |  |
| POST | `/api/edith/ad/tool/keyword/wordbag/edit` | call | write? |  |
| POST | `/api/edith/ad/tool/keyword/wordbag/list` | call | read? |  |
| POST | `/api/edith/ad/touch/point/config` | call | read? | 见过 |
| POST | `/api/edith/ad/update_creativity_set_status` | call | write? |  |
| POST | `/api/edith/ad/update/bid_v2` | call | write? |  |
| POST | `/api/edith/ad/update/livequickflag` | call | write? |  |
| POST | `/api/edith/ad/user/apply/status` | call | write? |  |
| POST | `/api/edith/ad/user/apply/status_v2` | call | write? | 见过 |
| GET | `/api/edith/ad/user/info` | call | read | 见过 |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| ? | `/api/edith/seller/activity/register` | literal | write? |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| ? | `/api/edith/seller/ranking/get_ranking_page_info` | literal | read? |  |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/gongming/query_industry_qualification` | literal | read? | 见过 |
| POST | `/api/market/customer/consult/form_by_seller` `expr:(0,s.rW)("event")` | call | read? |  |
| POST | `/api/market/customer/consult/get_qr_code` `expr:T` | call | read? |  |
| POST | `/api/market/customer/consult/get_qr_code_by_seller` `expr:(0,s.rW)("event")` | call | read? |  |
| POST | `/api/market/customer/submitcontacttoofficialagent` `expr:T` | call | read? |  |
| ? | `/api/wind` | literal | read? |  |
| ? | `/api/wind/ark/mobile` | literal | read? |  |
| POST | `/api/wind/creativity/batch_audit_refuse_reason` | call | read? |  |
| ? | `/api/wind/gongming/query_industry_qualification` | literal | read? |  |
| ? | `/api/wind/m` | literal | read? |  |
| ? | `/api/wind/m/gongming/coupon/querylist_new_cust` | literal | read? |  |
| ? | `/app_api/edith/seller/activity/register` | literal | write? |  |
| ? | `/app_api/edith/seller/ranking/get_ranking_page_info` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/authorization` | literal | read? |  |
| GET | `/brand/list` | call | read |  |
| POST | `/finance/pay/url` `expr:n.LE?"/api/ark/crm":"/api/wind"` | call | read? |  |
| POST | `/gongming/coupon/query_coupon_list` `expr:null!=(t=[o.au&&"/api/wind/m",o.vm&&"/api/wind",o.LE&&"/api/ark"].filter(Boolean)[0])?t:"/api/wind"` | call | read? |  |
| POST | `/gongming/query_compensate_coupon_balance` `expr:i.LE?"/api/ark":i.YA` | call | read? |  |
| GET | `/gongming/query_credit_status` `expr:n.LE?"/api/ark":"/api/wind"` | call | read |  |
| POST | `/sso/customer_login` `expr:(0,n.kD)()` | call | write? |  |
| POST | `/sso/logout` `expr:(0,n.kD)()` | call | write? |  |

## itemark（商品）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/ark/poros/rnft/identity-verification/chain-identities` | literal | read? |  |
| ? | `/api/ark/poros/rnft/identity-verification/chain-identities/self` | literal | read? |  |
| ? | `/api/ark/poros/rnft/identity-verification/qr-code` | literal | read? |  |
| ? | `/api/ark/poros/rnft/permissions/sellers/self` | literal | read? |  |
| ? | `/api/ark/poros/rnft/series` | literal | read? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| POST | `/api/edith/address/gray` | call | read? | 见过 |
| POST | `/api/edith/batch_save_featured_note` | call | write? |  |
| ? | `/api/edith/business_data/data/offline_overview` | literal | read? |  |
| ? | `/api/edith/business_data/data/offline_trend` | literal | read? |  |
| ? | `/api/edith/business_data/metric_dictionary/batchsearch` | literal | read? | 见过 |
| ? | `/api/edith/business-strategy` | literal | read? |  |
| ? | `/api/edith/business-strategy/confirm` | literal | write? |  |
| ? | `/api/edith/business-strategy/stage-info` | literal | read? |  |
| POST | `/api/edith/category/cascader_find_category` | call | read? |  |
| POST | `/api/edith/find/audit/and/punish/violation/list` | call | read? |  |
| POST | `/api/edith/fulfillment/gray_seller_config` | call | read? | 见过 |
| GET | `/api/edith/fulfillment/meta/countries` | call | read |  |
| POST | `/api/edith/fulfillment/seller_gray` | call | read? | 见过 |
| POST | `/api/edith/get/seller/plan/messageinfo` | call | read? |  |
| POST | `/api/edith/inventory/get_rollback_strategy_gray` | call | read? |  |
| GET | `/api/edith/inventory/gray_config` | call | read | 见过 |
| POST | `/api/edith/inventory/query_rollback_strategy` | call | read? |  |
| POST | `/api/edith/inventory/set_rollback_strategy` | call | write? |  |
| POST | `/api/edith/itemopportunity/activity_basic_config` | call | read? |  |
| POST | `/api/edith/itemopportunity/activity_reward_item` | call | read? |  |
| POST | `/api/edith/itemopportunity/batch_relate` | call | read? |  |
| GET | `/api/edith/itemopportunity/can_relate_item` | call | read |  |
| POST | `/api/edith/itemopportunity/category` | call | read? |  |
| POST | `/api/edith/itemopportunity/checkrelativeitem` | call | read? |  |
| POST | `/api/edith/itemopportunity/detail` | call | read? |  |
| POST | `/api/edith/itemopportunity/favorite` | call | read? |  |
| GET | `/api/edith/itemopportunity/hitgray` | call | read |  |
| POST | `/api/edith/itemopportunity/hotitemdetail` | call | read? |  |
| POST | `/api/edith/itemopportunity/hotitemlist` | call | read? |  |
| POST | `/api/edith/itemopportunity/hotsearchdetail` | call | read? |  |
| POST | `/api/edith/itemopportunity/hottrenddetail` | call | read? |  |
| POST | `/api/edith/itemopportunity/hottrendlist` | call | read? |  |
| POST | `/api/edith/itemopportunity/list` | call | read? |  |
| POST | `/api/edith/itemopportunity/newhitgray` | call | read? |  |
| POST | `/api/edith/itemopportunity/publishnoteitemlist` | call | read? |  |
| POST | `/api/edith/itemopportunity/registered/listv2` | call | read? |  |
| GET | `/api/edith/itemopportunity/seller_overview` | call | read |  |
| POST | `/api/edith/itemopportunity/themeinfolist` | call | read? |  |
| POST | `/api/edith/itemopportunity/themeitemlist` | call | read? |  |
| POST | `/api/edith/itemopportunity/themenotelist` | call | read? |  |
| POST | `/api/edith/itemopportunity/unfavorite` | call | read? |  |
| ? | `/api/edith/kv/common` | literal | read? | 见过 |
| GET | `/api/edith/live/commerce/user/live/auth` | call | read |  |
| POST | `/api/edith/livesellerininfo` | call | read? |  |
| POST | `/api/edith/logistics_tool/customs` | call | read? |  |
| POST | `/api/edith/logistics_tool/plans` | call | read? |  |
| POST | `/api/edith/logistics/service/product/list/query` | call | read? |  |
| ? | `/api/edith/long_task/task/detail` | literal | read? |  |
| ? | `/api/edith/long_task/task/submit` | literal | write? |  |
| GET | `/api/edith/low_inventory_alarm` | call | read |  |
| POST | `/api/edith/low_inventory_alarm` | call | read? |  |
| POST | `/api/edith/merchant/add_seller_widget` | call | write? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| ? | `/api/edith/openapi/delete_access_token` | literal | write? |  |
| ? | `/api/edith/openapi/get_app_list` | literal | read? |  |
| ? | `/api/edith/openapi/get_case_list_v2` | literal | read? |  |
| ? | `/api/edith/openapi/get_fuwu_recommendation_v2` | literal | read? |  |
| ? | `/api/edith/openapi/get_fuwu_subscribition` | literal | read? |  |
| POST | `/api/edith/product/adjust_sku_stock` | call | read? |  |
| POST | `/api/edith/product/batch_clear_sku_stock` | call | read? |  |
| POST | `/api/edith/product/batch_create_item` | call | write? |  |
| ? | `/api/edith/product/batch_create_purchase_limit` | literal | write? |  |
| ? | `/api/edith/product/batch_create_purchase_limit_with_file` | literal | write? |  |
| POST | `/api/edith/product/batch_delete_draft` | call | write? |  |
| POST | `/api/edith/product/batch_delete_featured_note` | call | write? |  |
| POST | `/api/edith/product/batch_delete_sku` | call | write? |  |
| POST | `/api/edith/product/batch_incremental_update_item` | call | write? |  |
| POST | `/api/edith/product/batch_modify_item_by_file` | call | write? |  |
| POST | `/api/edith/product/batch_set_sale_type` | call | write? |  |
| POST | `/api/edith/product/batch_update_availability_v3` | call | write? |  |
| POST | `/api/edith/product/batch_update_item` | call | write? |  |
| ? | `/api/edith/product/batch_update_item_brand` | literal | write? |  |
| POST | `/api/edith/product/batch_update_logistic_and_delivery_v3` | call | write? |  |
| ? | `/api/edith/product/batch_update_purchase_limit` | literal | write? |  |
| POST | `/api/edith/product/batch_update_shipping_template_v3` | call | write? |  |
| POST | `/api/edith/product/batch_update_size_table` | call | write? |  |
| ? | `/api/edith/product/batch_update_sku_price_by_file` | literal | write? |  |
| ? | `/api/edith/product/batch_update_stock` | literal | write? |  |
| POST | `/api/edith/product/batch_update_stock_and_price` | call | write? |  |
| POST | `/api/edith/product/bind_live_replay` | call | write? |  |
| POST | `/api/edith/product/brand_appeal` | call | write? |  |
| POST | `/api/edith/product/category_appeal_v3` | call | write? |  |
| ? | `/api/edith/product/check_forbidden_keyword` | literal | read? |  |
| POST | `/api/edith/product/check_freeze` | call | read? | 见过 |
| POST | `/api/edith/product/copy_channel_sku` | call | read? |  |
| POST | `/api/edith/product/create_product_drafts` | call | write? |  |
| POST | `/api/edith/product/create_product_template` | call | write? |  |
| POST | `/api/edith/product/create_sku_price` | call | write? |  |
| POST | `/api/edith/product/delete_product_template` | call | write? |  |
| POST | `/api/edith/product/delete_sku_price` | call | write? |  |
| GET | `/api/edith/product/diagnosis/page` | call | read |  |
| GET | `/api/edith/product/diagnosis/search` | call | read |  |
| GET | `/api/edith/product/diagnosis/single_item/statistic` | call | read |  |
| POST | `/api/edith/product/edit_live_replay_switch` | call | write? |  |
| POST | `/api/edith/product/export_products` | call | read? |  |
| POST | `/api/edith/product/export_stock_details` | call | read? |  |
| POST | `/api/edith/product/export_stock_log` | call | read? |  |
| POST | `/api/edith/product/find_product_category_v2` | call | read? |  |
| POST | `/api/edith/product/generate_image` | call | write? |  |
| ? | `/api/edith/product/get_channel_item_by_item_ids` | literal | read? |  |
| POST | `/api/edith/product/get_common_config` | call | read? | 见过 |
| POST | `/api/edith/product/get_customer_consult_qrcode` | call | read? |  |
| POST | `/api/edith/product/get_delivery_time_rule` | call | read? | 见过 |
| POST | `/api/edith/product/get_delivery_time_rules` | call | read? |  |
| POST | `/api/edith/product/get_featured_notes_by_item_id` | call | read? |  |
| POST | `/api/edith/product/get_item_list_resource_card` | call | read? | 见过 |
| POST | `/api/edith/product/get_item_violation_info` | call | read? |  |
| ? | `/api/edith/product/get_logistic_rules` | literal | read? |  |
| POST | `/api/edith/product/get_logistics_info` | call | read? | 见过 |
| POST | `/api/edith/product/get_product_publish_rule` | call | read? |  |
| POST | `/api/edith/product/get_product_template_list` | call | read? |  |
| ? | `/api/edith/product/get_seller_marketable_categories` | literal | read? |  |
| POST | `/api/edith/product/get_sku_price` | call | read? |  |
| POST | `/api/edith/product/get_sku_price_tax` | call | read? |  |
| POST | `/api/edith/product/get_skus_by_item_ids` | call | read? |  |
| ? | `/api/edith/product/get_sync_channel_item_config` | literal | read? |  |
| POST | `/api/edith/product/get_tax_detail` | call | read? |  |
| ? | `/api/edith/product/get_violate_item_page_v3` | literal | read? |  |
| ? | `/api/edith/product/item_appeal_v3` | literal | write? |  |
| ? | `/api/edith/product/item_size_image_feedback` | literal | read? |  |
| GET | `/api/edith/product/list_item_notes` | call | read |  |
| POST | `/api/edith/product/material_space/batch_add_directory_manageable` | call | write? |  |
| POST | `/api/edith/product/material_space/get_directory` | call | read? |  |
| GET | `/api/edith/product/material_space/get_seller_space_usage` | call | read |  |
| POST | `/api/edith/product/material_space/search_directory_manageable` | call | read? |  |
| POST | `/api/edith/product/page_query_hot_items` | call | read? |  |
| ? | `/api/edith/product/product_info_center/sku_exam/overview` | literal | read? |  |
| POST | `/api/edith/product/publish_async` | call | read? |  |
| POST | `/api/edith/product/publish_async_operate` | call | read? |  |
| POST | `/api/edith/product/publish_render` | call | read? |  |
| POST | `/api/edith/product/publish/search_spu_list` | call | read? |  |
| POST | `/api/edith/product/query_generate_image_task_result` | call | write? |  |
| POST | `/api/edith/product/query_history_task` | call | read? |  |
| POST | `/api/edith/product/query_product_draft_list_v3` | call | read? |  |
| POST | `/api/edith/product/query_stock_by_warehouse` | call | read? |  |
| GET | `/api/edith/product/query_task_status` | call | read |  |
| POST | `/api/edith/product/query_warehouse` | call | read? |  |
| POST | `/api/edith/product/relate_live_seller_note` | call | read? |  |
| POST | `/api/edith/product/relate_note_to_item` | call | read? |  |
| POST | `/api/edith/product/remove_sku_whcodes` | call | write? |  |
| POST | `/api/edith/product/save_product_drafts` | call | write? |  |
| ? | `/api/edith/product/search_category` | literal | read? |  |
| ? | `/api/edith/product/search_item` | literal | read? |  |
| POST | `/api/edith/product/search_item_v2` | call | read? | 见过 |
| POST | `/api/edith/product/search_item_v3` | call | read? |  |
| POST | `/api/edith/product/search_live_replay_list` | call | read? |  |
| POST | `/api/edith/product/search_note` | call | read? |  |
| ? | `/api/edith/product/search_purchase_limit_item` | literal | read? |  |
| ? | `/api/edith/product/search_purchase_limit_sku` | literal | read? |  |
| POST | `/api/edith/product/search_sku` | call | read? | 见过 |
| POST | `/api/edith/product/seller_item_count` | call | read? | 见过 |
| GET | `/api/edith/product/seller_property_hosting_status` | call | read | 见过 |
| GET | `/api/edith/product/stock/getout_of_inventory_item` | call | read | 见过 |
| POST | `/api/edith/product/stock/search_sku` | call | read? |  |
| ? | `/api/edith/product/sync_channel_info` | literal | read? |  |
| POST | `/api/edith/product/update_item_cross_border_info` | call | read? |  |
| POST | `/api/edith/product/update_item_cross_border_status` | call | write? |  |
| POST | `/api/edith/product/update_product_template` | call | write? |  |
| POST | `/api/edith/product/update_seller_property_hosting_status` | call | write? |  |
| ? | `/api/edith/proudct/create_feedback` | literal | write? |  |
| POST | `/api/edith/query_inventory_log` | call | read? |  |
| ? | `/api/edith/review/selected/operator` | literal | read? |  |
| ? | `/api/edith/review/seller_reply` | literal | read? |  |
| ? | `/api/edith/review/seller/management_suggestion` | literal | read? |  |
| ? | `/api/edith/review/seller/reply` | literal | read? |  |
| ? | `/api/edith/review/seller/review_list_count_detail` | literal | read? |  |
| ? | `/api/edith/review/seller/review_manager` | literal | read? |  |
| ? | `/api/edith/review/seller/review_manager/legacy_review` | literal | read? |  |
| ? | `/api/edith/review/seller/review_manager/score_review` | literal | read? |  |
| ? | `/api/edith/review/seller/show_note_manager` | literal | read? |  |
| ? | `/api/edith/review/seller/show_note_manager/show_note_detail` | literal | read? |  |
| ? | `/api/edith/review/seller/show_note_manager/show_note_list` | literal | read? |  |
| ? | `/api/edith/review/topping/operator` | literal | read? |  |
| ? | `/api/edith/review/v2/seller/review_manager` | literal | read? |  |
| POST | `/api/edith/seller_address_records` | call | read? |  |
| GET | `/api/edith/seller/get_seller_info` | call | read | 见过 |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| GET | `/api/edith/seller/list_carriage_template` | call | read |  |
| POST | `/api/edith/seller/query_next_item_advice` | call | read? |  |
| ? | `/api/edith/service_market/get_review` | literal | read? |  |
| ? | `/api/edith/servicemarket/create_review` | literal | write? |  |
| ? | `/api/edith/sku_exam/item_categories` | literal | read? |  |
| ? | `/api/edith/upload/temppermit` | literal | write? |  |
| GET | `/api/edith/upload/web/permit` | call | read |  |
| POST | `/api/edith/violation/batch/appeal` | call | write? |  |
| GET | `/api/edith/zone_info/list_mobile_country_zone_code` | call | read |  |
| GET | `/api/edith/zone_info/zones` | call | read |  |
| POST | `/app_api/edith/agreement/getagreement` | call | read? |  |
| POST | `/app_api/edith/itemopportunity/detail` | call | read? |  |
| POST | `/app_api/edith/product/batch_create_item` | call | write? |  |
| POST | `/app_api/edith/product/batch_delete_sku` | call | write? |  |
| POST | `/app_api/edith/product/batch_incremental_update_item` | call | write? |  |
| POST | `/app_api/edith/product/batch_update_availability_v3` | call | write? |  |
| POST | `/app_api/edith/product/batch_update_item` | call | write? |  |
| POST | `/app_api/edith/product/batch_update_stock_and_price` | call | write? |  |
| GET | `/app_api/edith/product/diagnosis/page` | call | read |  |
| GET | `/app_api/edith/product/diagnosis/search` | call | read |  |
| POST | `/app_api/edith/product/generate_image` | call | write? |  |
| POST | `/app_api/edith/product/get_product_publish_rule` | call | read? |  |
| POST | `/app_api/edith/product/get_sku_price_tax` | call | read? |  |
| POST | `/app_api/edith/product/get_skus_by_item_ids` | call | read? |  |
| POST | `/app_api/edith/product/material_space/batch_add_directory_manageable` | call | write? |  |
| POST | `/app_api/edith/product/material_space/get_directory` | call | read? |  |
| POST | `/app_api/edith/product/material_space/get_seller_space_usage` | call | read? |  |
| POST | `/app_api/edith/product/publish_async` | call | read? |  |
| POST | `/app_api/edith/product/publish_async_operate` | call | read? |  |
| POST | `/app_api/edith/product/publish_render` | call | read? |  |
| POST | `/app_api/edith/product/query_generate_image_task_result` | call | write? |  |
| GET | `/app_api/edith/product/query_task_status` | call | read |  |
| POST | `/app_api/edith/product/search_item_v2` | call | read? |  |
| POST | `/app_api/edith/product/update_item_cross_border_info` | call | read? |  |
| POST | `/app_api/edith/product/update_item_cross_border_status` | call | write? |  |
| POST | `/app_api/edith/seller/agreement/edit` | call | write? |  |
| POST | `/app_api/edith/seller/query_next_item_advice` | call | read? |  |
| POST | `/app_api/edith/seller/redshop/get_exit_reason_config` | call | read? |  |
| POST | `/app_api/edith/seller/redshop/submit_exit_reason` | call | write? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/api/v1/new_product/items` | literal | read? |  |
| ? | `/ark/api/v1/product/spus_list` | literal | read? |  |
| ? | `/ark/api/v1/seller/low_stock_mark` | literal | read? |  |
| ? | `/ark/authorization` | literal | read? |  |
| ? | `/ark/goods/record` | literal | read? |  |
| ? | `/ark/product/items/combination/` | literal | read? |  |
| ? | `/ark/product/limit_purchase/list` | literal | read? |  |
| ? | `/ark/product/tools` | literal | read? |  |
| POST | `/edith/api/seller/agreement/edit` | call | write? |  |
| POST | `/edith/api/seller/agreement/getagreement` | call | read? |  |
| POST | `/edith/api/seller/redshop/get_exit_reason_config` | call | read? |  |
| POST | `/edith/api/seller/redshop/submit_exit_reason` | call | write? |  |

## fulfillmentorderark（订单）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| ? | `/api/cs/v3/inquiry/question` | literal | read? |  |
| POST | `/api/edith/address/gray` | call | read? | 见过 |
| ? | `/api/edith/after_sales/seller_address` | literal | read? |  |
| POST | `/api/edith/after-sales/ark_return_reasons` | call | read? |  |
| ? | `/api/edith/after-sales/assistant/create` | literal | write? |  |
| ? | `/api/edith/after-sales/assistant/update` | literal | write? |  |
| POST | `/api/edith/after-sales/audit/{param}` | call | read? |  |
| ? | `/api/edith/after-sales/audit/default-address/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/batch/audit` | literal | read? |  |
| POST | `/api/edith/after-sales/create_negotiate` | call | write? |  |
| ? | `/api/edith/after-sales/decrypt_user_info` | literal | read? |  |
| POST | `/api/edith/after-sales/delay/handle` | call | read? |  |
| ? | `/api/edith/after-sales/exchange/express` | literal | read? |  |
| ? | `/api/edith/after-sales/get_unshipped_aftersale/v1` | literal | read? |  |
| GET | `/api/edith/after-sales/query_negotiate_scene_template` | call | read |  |
| ? | `/api/edith/after-sales/receive_and_ship` | literal | read? |  |
| GET | `/api/edith/after-sales/reject-reasons/{param}` | call | read |  |
| GET | `/api/edith/after-sales/reject-reasons/{param}/v2` | call | read |  |
| POST | `/api/edith/after-sales/reject-warning-check` | call | read? |  |
| GET | `/api/edith/after-sales/returns_v3/{param}` | call | read |  |
| POST | `/api/edith/after-sales/returns/:returns_id/reception/delay` | call | read? |  |
| POST | `/api/edith/after-sales/returns/{param}/reception/reject` | call | read? |  |
| ? | `/api/edith/after-sales/returns/async-export/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/companies/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/export` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/return-reasons/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/transfer` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/v3` | literal | read? |  |
| ? | `/api/edith/after-sales/seller_tags` | literal | read? |  |
| ? | `/api/edith/after-sales/sign_auto_receive` | literal | read? |  |
| POST | `/api/edith/after-sales/update_negotiate` | call | write? |  |
| ? | `/api/edith/assistant/execute_summary` | literal | read? |  |
| ? | `/api/edith/assistant/query_assistant_strategy` | literal | read? |  |
| ? | `/api/edith/assistant/template` | literal | read? |  |
| POST | `/api/edith/batchbind/skuidentify` | call | read? |  |
| ? | `/api/edith/case/msg` | literal | read? |  |
| POST | `/api/edith/cc/idcard/protocol/sign` | call | read? |  |
| ? | `/api/edith/compensation` | literal | read? |  |
| ? | `/api/edith/compensation/operators` | literal | read? |  |
| ? | `/api/edith/compensation/pre_check` | literal | read? |  |
| ? | `/api/edith/compensation/reasons` | literal | read? |  |
| ? | `/api/edith/compensation/reminder` | literal | read? |  |
| ? | `/api/edith/compensations` | literal | read? |  |
| ? | `/api/edith/cs/app/business/lines/query` | literal | read? |  |
| ? | `/api/edith/cs/app/ticket/create` | literal | write? |  |
| ? | `/api/edith/cs/app/ticket/template/list` | literal | read? |  |
| GET | `/api/edith/cs/businessline/list` | call | read |  |
| POST | `/api/edith/cs/ticket/create` | call | write? |  |
| ? | `/api/edith/cs/ticket/detail` | literal | read? |  |
| POST | `/api/edith/cs/ticket/exec` | call | read? |  |
| ? | `/api/edith/cs/ticket/list/seller` | literal | read? |  |
| ? | `/api/edith/cs/ticket/message/create` | literal | write? |  |
| ? | `/api/edith/cs/ticket/node/finish` | literal | read? |  |
| ? | `/api/edith/cs/ticket/seller/stages` | literal | read? |  |
| GET | `/api/edith/cs/ticket/template` | call | read |  |
| GET | `/api/edith/cs/ticket/templates` | call | read |  |
| ? | `/api/edith/cs/ticket/tickettemplates` | literal | read? |  |
| POST | `/api/edith/delivery/negotiate/check/batch` | call | read? |  |
| POST | `/api/edith/delivery/negotiate/compensation/check` | call | read? |  |
| POST | `/api/edith/delivery/negotiate/compensation/coupontemplate/list` | call | read? |  |
| POST | `/api/edith/delivery/negotiate/create/batch` | call | write? |  |
| POST | `/api/edith/delivery/negotiate/record/page` | call | read? |  |
| ? | `/api/edith/entrypoint` | literal | read? |  |
| ? | `/api/edith/entrypoint/accounttype` | literal | read? |  |
| ? | `/api/edith/entrypoint/bizline` | literal | read? |  |
| ? | `/api/edith/entrypoint/entrytags` | literal | read? |  |
| ? | `/api/edith/entrypoint/query` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes/detail` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes/detail/v1` | literal | read? |  |
| ? | `/api/edith/entrypoint/serviceagent` | literal | read? |  |
| ? | `/api/edith/entrypoint/serviceagent/detail` | literal | read? |  |
| ? | `/api/edith/entrypoint/sys` | literal | read? |  |
| ? | `/api/edith/entrypoint/system/detail` | literal | read? |  |
| ? | `/api/edith/execeopenaftersale` | literal | read? |  |
| ? | `/api/edith/fast_refund/get_fast_refund` | literal | read? |  |
| ? | `/api/edith/fast_refund/set_fast_refund` | literal | write? |  |
| POST | `/api/edith/freight_insurance/switch` | call | write? |  |
| POST | `/api/edith/fulfilllment/encourage/itemaward` | call | read? |  |
| POST | `/api/edith/fulfilllment/encourage/listitem` | call | read? |  |
| POST | `/api/edith/fulfilllment/encourage/listsku` | call | read? |  |
| POST | `/api/edith/fulfilllment/encourage/selleraward` | call | read? |  |
| POST | `/api/edith/fulfilllment/encourage/shipinfo` | call | read? |  |
| POST | `/api/edith/fulfilllment/encourage/statistics` | call | read? |  |
| POST | `/api/edith/fulfilllment/encourage/updateitem` | call | read? |  |
| POST | `/api/edith/fulfillment-data/address_strategy/check_sku` | call | read? |  |
| POST | `/api/edith/fulfillment-data/address_strategy/count` | call | read? |  |
| POST | `/api/edith/fulfillment-data/address_strategy/create_strategy` | call | write? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/delete_strategy` | literal | write? |  |
| GET | `/api/edith/fulfillment-data/address_strategy/get_strategy` | call | read |  |
| GET | `/api/edith/fulfillment-data/address_strategy/page_strategy` | call | read |  |
| GET | `/api/edith/fulfillment-data/address_strategy/search_sku` | call | read |  |
| POST | `/api/edith/fulfillment-data/address_strategy/update_strategy` | call | write? |  |
| GET | `/api/edith/fulfillment-data/carraige_insurance` | call | read |  |
| DELETE | `/api/edith/fulfillment-data/carriage_template` | call | read? |  |
| GET | `/api/edith/fulfillment-data/carriage_template/used_item` | call | read |  |
| POST | `/api/edith/fulfillment-data/decrypt/apply_decrypt_quota` | call | write? |  |
| ? | `/api/edith/fulfillment-data/decrypt/page_decrypt_flow` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/decrypt/page_decrypt_withdraw_apply` | literal | write? |  |
| POST | `/api/edith/fulfillment-data/decrypt/querydelayrule` | call | read? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/get_seller_encourage_order_info` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/list_delivery_encourage_sku_info` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/set_sku_delivery_time` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/fake_one_compensate_four` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/fake_one_compensate_four/check` | literal | read? |  |
| GET | `/api/edith/fulfillment-data/freight_insurance/get_activity_data` | call | read |  |
| GET | `/api/edith/fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2` | call | read |  |
| ? | `/api/edith/fulfillment-data/insurance/list` | literal | read? |  |
| GET | `/api/edith/fulfillment-data/insurance/list_cancel_reason` | call | read |  |
| GET | `/api/edith/fulfillment-data/premium` | call | read |  |
| ? | `/api/edith/fulfillment-info/authentic/batch` | literal | read? |  |
| ? | `/api/edith/fulfillment-info/search_seller_sku` | literal | read? |  |
| ? | `/api/edith/fulfillment-info/secure_purchase_status` | literal | read? |  |
| ? | `/api/edith/fulfillment/abnormal_order/query` | literal | read? |  |
| ? | `/api/edith/fulfillment/abnormal/overview` | literal | read? |  |
| GET | `/api/edith/fulfillment/apolloconfig` | call | read | 见过 |
| POST | `/api/edith/fulfillment/banner/notice` | call | read? | 见过 |
| POST | `/api/edith/fulfillment/batch/online_delivery` | call | read? |  |
| GET | `/api/edith/fulfillment/biz/enum` | call | read | 见过 |
| ? | `/api/edith/fulfillment/change_order_price` | literal | read? |  |
| ? | `/api/edith/fulfillment/check_order_change_price_support` | literal | read? |  |
| ? | `/api/edith/fulfillment/coupon/order/list` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/get_loading_detail` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/get_loading_page` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/remove_loading` | literal | write? |  |
| ? | `/api/edith/fulfillment/cross_broder/ship_loading` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/upload_loading` | literal | write? |  |
| ? | `/api/edith/fulfillment/delivery_address` | literal | read? |  |
| POST | `/api/edith/fulfillment/delivery/record/detail` | call | read? |  |
| POST | `/api/edith/fulfillment/delivery/revamp/gray` | call | read? | 见过 |
| POST | `/api/edith/fulfillment/delivery/tab/route` | call | read? |  |
| ? | `/api/edith/fulfillment/electron_bill/cancel_electron_bill` | literal | write? |  |
| ? | `/api/edith/fulfillment/electron_bill/print_electron_bill` | literal | read? |  |
| ? | `/api/edith/fulfillment/electron_bill/reprint_electron_bill` | literal | read? |  |
| POST | `/api/edith/fulfillment/express_products` | call | read? |  |
| POST | `/api/edith/fulfillment/file/start_async` | call | read? |  |
| POST | `/api/edith/fulfillment/file/watch_async` | call | read? |  |
| ? | `/api/edith/fulfillment/gray_seller_config` | literal | read? | 见过 |
| ? | `/api/edith/fulfillment/mark/history` | literal | read? |  |
| ? | `/api/edith/fulfillment/merge_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/merge_online_delivery` | literal | read? |  |
| POST | `/api/edith/fulfillment/merge/page` | call | read? | 见过 |
| GET | `/api/edith/fulfillment/meta/countries` | call | read |  |
| POST | `/api/edith/fulfillment/modify/audit` | call | write? |  |
| POST | `/api/edith/fulfillment/modify/auditstrategy/query` | call | read? | 见过 |
| POST | `/api/edith/fulfillment/modify/auditstrategy/save` | call | write? |  |
| POST | `/api/edith/fulfillment/modify/erp/query` | call | read? |  |
| POST | `/api/edith/fulfillment/modify/pending/count` | call | write? | 见过 |
| POST | `/api/edith/fulfillment/modify/record/detail` | call | read? |  |
| POST | `/api/edith/fulfillment/modify/records/query` | call | read? |  |
| ? | `/api/edith/fulfillment/online_express_company` | literal | read? |  |
| POST | `/api/edith/fulfillment/online_express_route_price_list` | call | read? |  |
| ? | `/api/edith/fulfillment/operation_log` | literal | read? |  |
| POST | `/api/edith/fulfillment/order_delivering_api` | call | read? |  |
| ? | `/api/edith/fulfillment/order_merge_delivering_api` | literal | read? |  |
| ? | `/api/edith/fulfillment/order_modify_express_api` | literal | write? |  |
| POST | `/api/edith/fulfillment/order_stats` | call | read? | 见过 |
| ? | `/api/edith/fulfillment/order_unpack_delivering_api` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/add_manual_order` | literal | write? |  |
| ? | `/api/edith/fulfillment/order/allocate_express_delivering` | literal | read? |  |
| POST | `/api/edith/fulfillment/order/batch_mark` | call | read? |  |
| POST | `/api/edith/fulfillment/order/count` | call | read? |  |
| ? | `/api/edith/fulfillment/order/delete_manual_order` | literal | write? |  |
| POST | `/api/edith/fulfillment/order/detail` | call | read? |  |
| POST | `/api/edith/fulfillment/order/details` | call | read? |  |
| ? | `/api/edith/fulfillment/order/mark` | literal | read? |  |
| POST | `/api/edith/fulfillment/order/page` | call | read? | 见过 |
| POST | `/api/edith/fulfillment/order/parse_address` | call | read? |  |
| POST | `/api/edith/fulfillment/order/qic_page` | call | read? |  |
| POST | `/api/edith/fulfillment/order/resendallocatexpresselivery` | call | read? |  |
| ? | `/api/edith/fulfillment/order/update_manual_order_receiver_address` | literal | write? |  |
| ? | `/api/edith/fulfillment/order/update_multi_express` | literal | write? |  |
| GET | `/api/edith/fulfillment/over_due_report/reasons` | call | read |  |
| POST | `/api/edith/fulfillment/pre_check_before_delivery` | call | read? |  |
| ? | `/api/edith/fulfillment/priority/stats` | literal | read? |  |
| GET | `/api/edith/fulfillment/qic_subscribe` | call | read |  |
| POST | `/api/edith/fulfillment/seller_gray` | call | read? | 见过 |
| POST | `/api/edith/fulfillment/seller/banner` | call | read? |  |
| ? | `/api/edith/fulfillment/single_online_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/split_online_delivery` | literal | read? |  |
| POST | `/api/edith/fulfillment/tool/file/start_export` | call | read? |  |
| POST | `/api/edith/fulfillment/tool/file/watch_export` | call | read? |  |
| POST | `/api/edith/fulfillment/tools/consult/show` | call | read? | 见过 |
| POST | `/api/edith/fulfillment/update_address` | call | write? |  |
| ? | `/api/edith/fulfillment/work_order/merge_work_order` | literal | read? |  |
| ? | `/api/edith/fulfillment/work_order/split_work_order` | literal | read? |  |
| ? | `/api/edith/fulfillment/work_order/user_info_plaintext` | literal | read? |  |
| POST | `/api/edith/fulfillment/workorder/list` | call | read? |  |
| POST | `/api/edith/fulfillment/workorder/mergeable_list` | call | read? |  |
| ? | `/api/edith/fulfillment/workorder/work_order_ids` | literal | read? |  |
| POST | `/api/edith/get/seller/plan/messageinfo` | call | read? |  |
| POST | `/api/edith/governance/traction/query_compensate_list` | call | read? |  |
| ? | `/api/edith/kv/common` | literal | read? | 见过 |
| POST | `/api/edith/listsupplyorder` | call | read? |  |
| ? | `/api/edith/logistics_tool/cities` | literal | read? |  |
| ? | `/api/edith/logistics_tool/countries` | literal | read? |  |
| POST | `/api/edith/logistics_tool/customs` | call | read? |  |
| ? | `/api/edith/logistics_tool/plans` | literal | read? |  |
| ? | `/api/edith/logistics_tool/plans_v1` | literal | read? |  |
| ? | `/api/edith/logistics_tool/plans/detail` | literal | read? |  |
| ? | `/api/edith/logistics_tool/provinces` | literal | read? |  |
| ? | `/api/edith/logistics_tool/strategy/get` | literal | read? |  |
| ? | `/api/edith/logistics_tool/strategy/remove` | literal | write? |  |
| ? | `/api/edith/logistics_tool/strategy/upsert` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/create` | literal | write? |  |
| ? | `/api/edith/logistics_tool/template/get_list` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/get_one` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/update_v1` | literal | write? |  |
| ? | `/api/edith/logistics/abnormal/count` | literal | read? |  |
| ? | `/api/edith/logistics/abnormal/mark` | literal | read? |  |
| ? | `/api/edith/logistics/abnormal/query` | literal | read? |  |
| ? | `/api/edith/logistics/service/change/log/query` | literal | read? |  |
| ? | `/api/edith/logistics/service/fee/list/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/list/query/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/product/list/query` | literal | read? |  |
| ? | `/api/edith/logistics/service/quote/query/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/subscribe/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/subscribe/list/query/delivery` | literal | read? |  |
| ? | `/api/edith/merchant_tools/gray_seller_config` | literal | read? |  |
| ? | `/api/edith/micro_remittance/switch` | literal | write? |  |
| ? | `/api/edith/mojito/group/list` | literal | read? |  |
| ? | `/api/edith/mojito/group/users` | literal | read? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| ? | `/api/edith/order/predict_express_company` | literal | read? |  |
| POST | `/api/edith/overdue/declare/cancel` | call | write? |  |
| POST | `/api/edith/package/logistics/companies` | call | read? |  |
| ? | `/api/edith/pickup/effect_discount/list` | literal | read? | 见过 |
| POST | `/api/edith/pickup/estimateminfee` | call | read? | 见过 |
| ? | `/api/edith/pickup/order/cancel` | literal | write? |  |
| ? | `/api/edith/pickup/order/list` | literal | read? |  |
| ? | `/api/edith/product/seller_marketable_categories` | literal | read? |  |
| ? | `/api/edith/replacesupply` | literal | read? |  |
| ? | `/api/edith/save_multi_express_v2` | literal | write? |  |
| POST | `/api/edith/seller_address_records` | call | read? |  |
| PUT | `/api/edith/seller_address_records` | call | read? |  |
| GET | `/api/edith/seller_address_records/seller` | call | read |  |
| GET | `/api/edith/seller/default/address/risk/tips` | call | read | 见过 |
| GET | `/api/edith/seller/deliverygroup` | call | read |  |
| GET | `/api/edith/seller/detail` | call | read | 见过 |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| ? | `/api/edith/solution/block_user/cancel` | literal | write? |  |
| ? | `/api/edith/solution/block_user/check` | literal | read? |  |
| ? | `/api/edith/solution/block_user/query_limit_conf` | literal | read? |  |
| ? | `/api/edith/solution/block_user/submit` | literal | write? |  |
| POST | `/api/edith/supplement/package/add` | call | write? |  |
| POST | `/api/edith/supplyorderstatus` | call | read? |  |
| POST | `/api/edith/ticket_appeal_extra_info` | call | read? |  |
| POST | `/api/edith/ticket/appeal_info` | call | read? |  |
| GET | `/api/edith/upload/web/permit` | call | read |  |
| ? | `/api/edith/v1/electronic_bill/account/info` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/address_subscribe_check` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/apply_multibrand_partner_subscription` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/delivery_branch` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/delivery_company` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/list/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/partner_subscribe` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/partner_subscribe/cancle` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_account_balance_list` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_applied_partner_list` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_customer_code_contact` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_customer_code_valid` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/send_verify_code` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/service/apply` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/service/cancel` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/service/query` | literal | read? |  |
| POST | `/api/edith/v1/electronic_bill/switchgray` | call | read? | 见过 |
| ? | `/api/edith/v1/electronic_bill/template/config/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/template/cp/group` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/template/create` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/template/delete` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/template/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/template/update` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/verify_code` | literal | read? |  |
| POST | `/api/edith/v1/merchant/force-majeure/exemption/logistics/region/page` | call | read? |  |
| POST | `/api/edith/vendorplatform/tool/file/export` | call | read? |  |
| POST | `/api/edith/vendorplatform/watch/export` | call | read? |  |
| ? | `/api/edith/work_order/delivery` | literal | read? |  |
| ? | `/api/edith/zone_info/list_mobile_country_zone_code` | literal | read? |  |
| ? | `/api/edith/zone_info/zones` | literal | read? |  |
| POST | `/api/edithfulfillment-data/address_strategy/search_item` | call | read? |  |
| POST | `/api/rocking/tob/resource/plan/batch/get` | call | read? | 见过 |
| ? | `/api/v1/jingwei/category` | literal | read? |  |
| ? | `/api/v1/ticket/arbitration/number` | literal | read? |  |
| ? | `/api/v1/ticket/merchant/list` | literal | read? |  |
| ? | `/api/v1/ticket/merchant/list/case` | literal | read? |  |
| ? | `/api/v1/ticket/persissions` | literal | read? |  |
| ? | `/api/v1/ticket/queryFieldsByIssue` | literal | read? |  |
| ? | `/api/v1/ticket/queryIssuesByTemplateNo` | literal | read? |  |
| ? | `/api/v1/ticket/userstatus/list` | literal | read? |  |
| ? | `/api/v1/user/login` | literal | write? |  |
| ? | `/api/v1/user/logout` | literal | write? |  |
| ? | `/app_api/edith/cs/businessline/list` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/create` | literal | write? |  |
| ? | `/app_api/edith/cs/ticket/detail` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/detailnfo` | literal | read? |  |
| POST | `/app_api/edith/cs/ticket/exec` | call | read? |  |
| ? | `/app_api/edith/cs/ticket/message/create` | literal | write? |  |
| ? | `/app_api/edith/cs/ticket/node/finish` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/seller/stages` | literal | read? |  |
| ? | `/app_api/edith/issue/block/check` | literal | read? |  |
| ? | `/app_api/edith/message/create` | literal | write? |  |
| GET | `/app_api/edith/order/express_list` | call | read |  |
| ? | `/app_api/edith/redapp/arbitration/package/processed` | literal | read? |  |
| ? | `/app_api/edith/redapp/arbitration/packages/allowed` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/generate_redirect_link` | literal | write? |  |
| ? | `/app_api/edith/redapp/cs/ticket/close/force` | literal | write? |  |
| ? | `/app_api/edith/redapp/cs/ticket/detail/v2` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/ticket/progress/detail` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/ticket/progress/list` | literal | read? |  |
| ? | `/app_api/edith/redapp/ticket/multi/precheck` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/feedback` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/progress/detail` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/progress/list` | literal | read? |  |
| POST | `/app_api/edith/ticket_appeal_extra_info` | call | read? |  |
| POST | `/app_api/edith/ticket/appeal_info` | call | read? |  |
| ? | `/app_api/edith/ticket/list` | literal | read? |  |
| ? | `/app_api/edith/ticket/reddot` | literal | read? |  |
| ? | `/app_api/edith/ticket/urge` | literal | read? |  |
| ? | `/app_api/edith/v1/ticket/tickettemplates` | literal | read? |  |
| ? | `/app_api/edith/v1/translate` | literal | read? |  |
| ? | `/ark/api/v1/assistant/change_status` | literal | read? |  |
| ? | `/ark/api/v1/assistant/execute_record` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/api/v1/package/arbitration` | literal | read? |  |
| ? | `/ark/api/v1/package/auto/batch-delivery-async` | literal | read? |  |
| ? | `/ark/api/v1/package/auto/batch-pack-asynchronism/` | literal | read? |  |
| ? | `/ark/api/v1/package/auto/export/v2` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal/excel` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal/excel/watch` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/page/v2` | literal | read? |  |
| ? | `/ark/api/v1/package/order-package/page` | literal | read? |  |
| ? | `/ark/api/v1/package/page/export` | literal | read? |  |
| ? | `/ark/api/v1/package/page/export/task_status` | literal | read? |  |
| ? | `/ark/api/v1/package/page/get_all` | literal | read? |  |
| ? | `/ark/api/v1/package/seller/v3` | literal | read? |  |
| ? | `/ark/api/v1/package/tracking` | literal | read? |  |
| ? | `/ark/api/v1/zone/provinces` | literal | read? |  |
| ? | `/ark/authorization` | literal | read? |  |
| ? | `/ark/finance/settle` | literal | read? |  |
| ? | `/edith/api/seller` | literal | read? |  |
| ? | `/edith/api/seller/agreement/sealrecord` | literal | read? |  |
| ? | `/edith/api/seller/agreement/template` | literal | read? |  |
| POST | `/edith/api/seller/fulfillment/over_due_report/add/v2` | call | write? |  |
| POST | `/edith/api/seller/fulfillment/over_due_report/detail/v2` | call | read? |  |
| POST | `/edith/api/seller/fulfillment/over_due_report/page/v2` | call | read? |  |
| POST | `/edith/api/seller/fulfillment/over_due_report/update/v2` | call | write? |  |
| GET | `/edith/api/seller/fulfillment/over_due_report/zone_declare_change/v2` | call | read |  |
| POST | `/edith/api/seller/fulfillment/rule/decide/detail/batchget/v2` | call | read? |  |
| POST | `/edith/api/seller/fulfillment/shop/overdue/declare/add/v2` | call | write? |  |
| POST | `/edith/api/seller/fulfillment/shop/overdue/declare/update/v2` | call | write? |  |
| POST | `/edith/api/seller/overdue/platform/zone/batch/cancel/v2` | call | write? |  |
| GET | `/edith/api/seller/overdue/platform/zone/declarelist/v2` | call | read |  |
| POST | `/web_api/edith/cs/ticket/financial/apply` | call | write? |  |
| GET | `/web_api/edith/cs/ticket/financial/original_records` | call | read |  |
| GET | `/web_api/edith/cs/ticket/tickettemplates/ticketemplateno` | call | read |  |
| GET | `/web_api/edith/encrypt` | call | read |  |
| GET | `/web_api/edith/flowcenter/flow/optional` | call | read |  |
| GET | `/web_api/edith/get_sensitive_info_v2` | call | read |  |
| GET | `/web_api/edith/package/{param}/snapshot` | call | read |  |
| GET | `/web_api/edith/ticket/appeal/info` | call | read |  |
| POST | `/web_api/edith/ticket/appeal/submit` | call | write? |  |
| POST | `/web_api/edith/ticket/governanceduty/getinfo` | call | read? |  |
| POST | `/web_api/edith/ticket/governanceduty/gettagconfig` | call | read? |  |
| POST | `/web_api/edith/ticket/governanceduty/submit` | call | write? |  |
| POST | `/web_api/edith/v1/translate` | call | read? |  |

## datacenterark（数据中心）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/data/business/overall` | literal | read? |  |
| ? | `/api/ark/chaos/data/business/trend` | literal | read? |  |
| ? | `/api/ark/chaos/data/channel/goods_effect` | literal | read? |  |
| ? | `/api/ark/chaos/data/channel/search_word` | literal | read? |  |
| ? | `/api/ark/chaos/data/channel/search_word/trend` | literal | read? |  |
| ? | `/api/ark/chaos/data/channel/seller` | literal | read? |  |
| ? | `/api/ark/chaos/data/channel/seller/trend` | literal | read? |  |
| ? | `/api/ark/chaos/data/customerservice/list/export` | literal | read? |  |
| ? | `/api/ark/chaos/data/goods_note/list/export` | literal | read? |  |
| ? | `/api/ark/chaos/data/trade/list/export` | literal | read? |  |
| ? | `/api/ark/chaos/data/traffic/v3/channel/export` | literal | read? |  |
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/ark/chaos/trd/fetch/channels/keyword` | literal | read? |  |
| ? | `/api/ark/chaos/trd/realtime/overall` | literal | read? |  |
| ? | `/api/ark/chaos/trd/realtime/trend` | literal | read? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| ? | `/api/customer/business_data` | literal | read? |  |
| ? | `/api/edith` | literal | read? |  |
| ? | `/api/edith/ads/pro/note/token` | literal | read? |  |
| GET | `/api/edith/agentplatform/ark/mio/showbanner` | call | read | 见过 |
| ? | `/api/edith/bizdata/time` | literal | read? |  |
| ? | `/api/edith/business_data` | literal | read? |  |
| ? | `/api/edith/business_data/deal_realtime_overview` | literal | read? |  |
| ? | `/api/edith/business_data/deal_realtime_trend` | literal | read? |  |
| ? | `/api/edith/business_data/realtime_goods_overall` | literal | read? |  |
| ? | `/api/edith/business_data/realtime_goods_trend` | literal | read? |  |
| ? | `/api/edith/business_data/realtime_item_v2` | literal | read? |  |
| ? | `/api/edith/business_data/realtime_item/get_carrier_list` | literal | read? |  |
| ? | `/api/edith/business_data/realtime_overview_v2` | literal | read? | 见过 |
| ? | `/api/edith/business_data/realtime_trend_v2` | literal | read? | 见过 |
| ? | `/api/edith/business_data/realtime/get_sku_list` | literal | read? |  |
| ? | `/api/edith/business_data/seller/core/page/flow` | literal | read? |  |
| ? | `/api/edith/business_data/seller/page/source/advice` | literal | read? |  |
| ? | `/api/edith/business-strategy/stage-info` | literal | read? |  |
| ? | `/api/edith/business/data/live/tops/anchor/search` | literal | read? |  |
| ? | `/api/edith/business/data/live/tops/filter` | literal | read? |  |
| ? | `/api/edith/business/data/note/rank/v2/list` | literal | read? |  |
| ? | `/api/edith/business/data/note/user/rank/v2/list` | literal | read? | 见过 |
| ? | `/api/edith/business/data/seller/gray/controll` | literal | read? |  |
| ? | `/api/edith/business/data/slogan` | literal | read? | 见过 |
| ? | `/api/edith/business/data/top/live/data/search` | literal | read? |  |
| ? | `/api/edith/business/data/top/live/self/data` | literal | read? |  |
| ? | `/api/edith/butterfly/data` | literal | read? | 见过 |
| ? | `/api/edith/coupon/templates/v2` | literal | read? | 见过 |
| ? | `/api/edith/crm/user_crowd_asset_config_v2` | literal | read? |  |
| ? | `/api/edith/curation/anchor/detail/list` | literal | read? |  |
| ? | `/api/edith/curation/item/anchor/list` | literal | read? |  |
| ? | `/api/edith/curation/item/detail/list` | literal | read? |  |
| ? | `/api/edith/curation/order/detail/list` | literal | read? |  |
| ? | `/api/edith/data_center` | literal | read? |  |
| POST | `/api/edith/datacenter/distributor/basic/info` | call | read? |  |
| GET | `/api/edith/datacenter/distributor/overview` | call | read |  |
| ? | `/api/edith/livedata/realtime/channel/pie` | literal | read? |  |
| ? | `/api/edith/livedata/realtime/funnel/data` | literal | read? |  |
| ? | `/api/edith/livedata/realtime/overall` | literal | read? |  |
| ? | `/api/edith/long_task/task/list/keyword` | literal | read? |  |
| ? | `/api/edith/mkt/plan/info/get` | literal | read? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| ? | `/api/edith/recommend/data` | literal | read? | 见过 |
| ? | `/api/edith/report/analysis/info` | literal | read? |  |
| ? | `/api/edith/report/data` | literal | read? |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/eros/business_data` | literal | read? |  |
| GET | `/api/hawk/long_task/task/detail` | call | read |  |
| POST | `/api/hawk/long_task/task/submit` | call | write? |  |
| ? | `/app_api/edith/distribution/buyer/square/basic/info/v2` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/overview` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/api/v1/long_task/download_token` | literal | read? |  |
| ? | `/ark/api/v1/long_task/task/submit` | literal | write? |  |
| ? | `/ark/authorization` | literal | read? |  |
| ? | `/edith/api/seller/shop/pc/business` | literal | read? |  |
| ? | `/edith/api/seller/topic_goods/list` | literal | read? |  |

## systemark（首页）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/homepage/secondary/todo/list` | literal | read? |  |
| ? | `/api/ark/chaos/open_center/get_app_list` | literal | read? |  |
| ? | `/api/ark/chaos/open_center/getAppInAppMarket` | literal | write? |  |
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| GET | `/api/edith/agentplatform/ark/mio/showbanner` | call | read | 见过 |
| POST | `/api/edith/ark/xinfan/homepage-popup` | call | read? | 见过 |
| GET | `/api/edith/bench/sidebar` | call | read | 见过 |
| ? | `/api/edith/business_data/data/realtime_overview` | literal | read? |  |
| ? | `/api/edith/business_data/goods_note/manage/category/list` | literal | read? |  |
| ? | `/api/edith/business_data/goods_note/manage/top/list` | literal | read? |  |
| ? | `/api/edith/business_data/homepage/banner/message` | literal | read? |  |
| ? | `/api/edith/business_data/homepage/score_review/summary` | literal | read? |  |
| ? | `/api/edith/business_data/homepage/secondary/todo/list` | literal | read? |  |
| ? | `/api/edith/business_data/realtime_overview_v2` | literal | read? | 见过 |
| ? | `/api/edith/business-strategy` | literal | read? |  |
| ? | `/api/edith/business-strategy/acknowledge` | literal | read? |  |
| ? | `/api/edith/business-strategy/confirm` | literal | write? |  |
| ? | `/api/edith/business-strategy/task-list` | literal | read? |  |
| ? | `/api/edith/business-strategy/untop` | literal | read? |  |
| ? | `/api/edith/business-strategy/untopv3` | literal | read? |  |
| POST | `/api/edith/business/data/note/user/rank/v2/list` | call | read? | 见过 |
| ? | `/api/edith/butterfly/data` | literal | read? | 见过 |
| ? | `/api/edith/campaign/index/activities` | literal | read? |  |
| ? | `/api/edith/distribution/account/info` | literal | read? |  |
| ? | `/api/edith/distribution/init/permission` | literal | read? |  |
| ? | `/api/edith/distribution/permission/precheck` | literal | read? |  |
| POST | `/api/edith/get_assigned_notes` | call | read? |  |
| POST | `/api/edith/get_new_sail_plan_task_info` | call | read? | 见过 |
| GET | `/api/edith/get_seller_ark_home_platform_activities` | call | read | 见过 |
| POST | `/api/edith/get_star_seller_support_plan` | call | read? |  |
| ? | `/api/edith/get/home/page/shop/score` | literal | read? |  |
| GET | `/api/edith/growth/eleven/integrate/activity` | call | read |  |
| GET | `/api/edith/growth/eleven/integrate/activity/task/list` | call | read |  |
| GET | `/api/edith/growth/rights/plan/detail` | call | read |  |
| POST | `/api/edith/growth/rights/plan/distribute/user/set` | call | write? |  |
| GET | `/api/edith/growth/rights/plan/live/user/list` | call | read |  |
| ? | `/api/edith/hongyan/activity/container` | literal | read? |  |
| ? | `/api/edith/juliet/uno/get_menu_tree` | literal | read? | 见过 |
| ? | `/api/edith/keyword/get_seller_note_data` | literal | read? |  |
| ? | `/api/edith/keyword/list/v2` | literal | read? |  |
| POST | `/api/edith/merchant/banner/issue` | call | read? |  |
| ? | `/api/edith/multigetexamplerankingtopitembycategory` | literal | read? |  |
| POST | `/api/edith/open_star_seller_activity` | call | write? |  |
| POST | `/api/edith/open/message/latest_group_mgs` | call | write? | 见过 |
| ? | `/api/edith/open/message/msg/read` | literal | write? |  |
| ? | `/api/edith/open/message/msgs/read` | literal | write? |  |
| ? | `/api/edith/open/message/v2/categories` | literal | write? |  |
| ? | `/api/edith/open/message/v2/msgs` | literal | write? |  |
| ? | `/api/edith/open/message/v2/unread-count` | literal | write? | 见过 |
| ? | `/api/edith/open/seller/homepage/message` | literal | write? |  |
| ? | `/api/edith/open/seller/homepage/recommend` | literal | write? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| ? | `/api/edith/product/material_space/batch_add_directory_manageable` | literal | write? |  |
| ? | `/api/edith/product/material_space/batch_delete_directory_manageable` | literal | write? |  |
| ? | `/api/edith/product/material_space/batch_download_files` | literal | read? |  |
| ? | `/api/edith/product/material_space/batch_edit_directory_manageable` | literal | write? |  |
| POST | `/api/edith/product/material_space/check_resize_material_space` | call | read? |  |
| ? | `/api/edith/product/material_space/get_directory` | literal | read? |  |
| GET | `/api/edith/product/material_space/get_seller_space_usage` | call | read |  |
| POST | `/api/edith/product/material_space/resize_material_space` | call | read? |  |
| ? | `/api/edith/product/material_space/search_directory_manageable` | literal | read? |  |
| ? | `/api/edith/product/query_task_status` | literal | read? |  |
| POST | `/api/edith/promotion/recommend` | call | read? |  |
| GET | `/api/edith/query/selleram/info` | call | read | 见过 |
| ? | `/api/edith/school/recommend/list` | literal | read? |  |
| ? | `/api/edith/seller/adv_coupon/list` | literal | read? |  |
| ? | `/api/edith/seller/adv/list` | literal | read? |  |
| POST | `/api/edith/seller/checkinpool` | call | read? | 见过 |
| POST | `/api/edith/seller/get_new_sail_plan_card_content` | call | read? |  |
| ? | `/api/edith/seller/homepage/diamond` | literal | read? |  |
| POST | `/api/edith/seller/incentive/claim_activity_traffic_card` | call | write? |  |
| GET | `/api/edith/seller/info/v2` | call | read | 见过 |
| ? | `/api/edith/seller/pc/homepage/todolistv2` | literal | read? |  |
| ? | `/api/edith/seller/pc/warnnotices` | literal | read? |  |
| ? | `/api/edith/seller/pick/adv_coupon` | literal | read? |  |
| POST | `/api/edith/seller/publicinfov1` | call | read? |  |
| POST | `/api/edith/seller/query_management_advice` | call | read? | 见过 |
| POST | `/api/edith/seller/query_seller_crm_result` | call | read? | 见过 |
| POST | `/api/edith/seller/star_partner/claim_activity_traffic_card` | call | write? |  |
| GET | `/api/edith/selleram/qrcode/get` | call | read |  |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/edith/v3/business-strategy` | literal | read? |  |
| ? | `/api/edith/v3/business-strategy/stage-info` | literal | read? |  |
| ? | `/api/edith/v3/business-strategy/task-list` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/sellerInfo/checkSellerExpire` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/api/v1/new_message_note/top_message` | literal | read? |  |
| ? | `/ark/authorization` | literal | read? |  |
| ? | `/ark/promotion/group/multi/discount` | literal | read? |  |
| GET | `/edith/api/seller/get_homepage_banner_activities` | call | read | 见过 |
| POST | `/edith/api/seller/home/key_metric` | call | read? |  |
| POST | `/edith/api/seller/home/key_metric_realtime` | call | read? | 见过 |
| POST | `/edith/api/seller/query_hit_new_guide` | call | read? | 见过 |
| POST | `/edith/api/seller/query_merchant_apply_status` | call | write? | 见过 |
| POST | `/edith/api/seller/query_new_seller_task` | call | read? |  |
| GET | `/edith/api/seller/todolist` | call | read | 见过 |

## activityark（营销活动）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/ark/chaos/shop_score/analysis` | literal | read? |  |
| ? | `/api/ark/chaos/shop_score/analysis_detail` | literal | read? |  |
| ? | `/api/ark/chaos/shop_score/detail` | literal | read? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| ? | `/api/edith/bas/cny/activity_goods_note/task_info` | literal | read? |  |
| GET | `/api/edith/bas/cny/task_data` | call | read |  |
| ? | `/api/edith/bas/cny/topic_note/task_info` | literal | read? |  |
| ? | `/api/edith/business_data/homepage/banner/message` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/badcase/list` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/detail` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/overall` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/trend` | literal | read? |  |
| ? | `/api/edith/butterfly/data` | literal | read? | 见过 |
| GET | `/api/edith/campaign/{param}/sub_activity` | call | read |  |
| POST | `/api/edith/campaign/activity` | call | read? | 见过 |
| GET | `/api/edith/campaign/activity/{param}` | call | read |  |
| ? | `/api/edith/campaign/campaign-guidance` | literal | read? |  |
| POST | `/api/edith/campaign/data_analyze/get_business_advice` | call | read? |  |
| POST | `/api/edith/campaign/data_analyze/get_overview_data` | call | read? |  |
| ? | `/api/edith/campaign/data_center/get_single_seller_activity_basic_info` | literal | read? |  |
| ? | `/api/edith/campaign/data_center/get_single_seller_core_metrics` | literal | read? |  |
| ? | `/api/edith/campaign/data_center/get_single_seller_investment_data` | literal | read? |  |
| ? | `/api/edith/campaign/data_center/get_single_seller_item_detail` | literal | read? |  |
| ? | `/api/edith/campaign/data_center/get_single_seller_item_uv_trend_data` | literal | read? |  |
| POST | `/api/edith/campaign/delegate/enroll/detail` | call | read? |  |
| POST | `/api/edith/campaign/delegate/enroll/record/list` | call | read? |  |
| POST | `/api/edith/campaign/delegate/info/detail` | call | read? | 见过 |
| POST | `/api/edith/campaign/delegate/plan/pool-item` | call | read? |  |
| POST | `/api/edith/campaign/delegate/price/edit` | call | write? |  |
| POST | `/api/edith/campaign/delegate/protocal/sign` | call | read? |  |
| POST | `/api/edith/campaign/delegate/protocal/sign/check` | call | read? |  |
| POST | `/api/edith/campaign/delegate/requirement` | call | read? |  |
| POST | `/api/edith/campaign/delegate/risk/detail` | call | read? |  |
| POST | `/api/edith/campaign/delegate/top` | call | read? | 见过 |
| POST | `/api/edith/campaign/delegate/withdraw` | call | read? |  |
| POST | `/api/edith/campaign/enroll/item_price_appeal` | call | write? |  |
| POST | `/api/edith/campaign/hasnotfullyenrolledbigpromotionproduct` | call | read? |  |
| POST | `/api/edith/campaign/item/carry` | call | read? |  |
| POST | `/api/edith/campaign/pool-item/popup` | call | read? | 见过 |
| POST | `/api/edith/campaign/presale-config` | call | read? |  |
| ? | `/api/edith/campaign/product_item` | literal | read? |  |
| GET | `/api/edith/campaign/product_sku` | call | read | 见过 |
| POST | `/api/edith/campaign/protocol_info` | call | read? | 见过 |
| POST | `/api/edith/campaign/query-signup-target` | call | read? |  |
| GET | `/api/edith/campaign/querygroupbuyoneclick` | call | read |  |
| GET | `/api/edith/campaign/queryuidbyseller` | call | read |  |
| GET | `/api/edith/campaign/recommend_push_note_count` | call | read |  |
| POST | `/api/edith/campaign/recommend/activitylist/arkmain` | call | read? | 见过 |
| GET | `/api/edith/campaign/risk` | call | read |  |
| POST | `/api/edith/campaign/search-signup-target` | call | read? | 见过 |
| ? | `/api/edith/campaign/seller/activity_calendar` | literal | read? |  |
| ? | `/api/edith/campaign/seller/condition` | literal | read? |  |
| POST | `/api/edith/campaign/seller/enroll/check_subactivity_avaliable` | call | read? |  |
| ? | `/api/edith/campaign/seller/fulfillment` | literal | read? |  |
| POST | `/api/edith/campaign/seller/todolist` | call | read? | 见过 |
| ? | `/api/edith/campaign/shop/living/coupon` | literal | read? |  |
| ? | `/api/edith/campaign/shop/living/qualifation` | literal | read? |  |
| POST | `/api/edith/campaign/sign_protocol` | call | read? |  |
| ? | `/api/edith/campaign/sign_up/items` | literal | read? |  |
| POST | `/api/edith/campaign/starlight/bindstarlightactivity` | call | read? |  |
| POST | `/api/edith/campaign/starlight/exitstarlightactivity` | call | read? |  |
| POST | `/api/edith/campaign/starlight/querylivebindaccount` | call | read? |  |
| POST | `/api/edith/campaign/starlight/queryuidbyredno` | call | read? |  |
| GET | `/api/edith/campaign/sub_activity/{param}` | call | read |  |
| POST | `/api/edith/campaign/sub_activity/{param}/pool-item` | call | read? |  |
| GET | `/api/edith/campaign/sub_activity/{param}/requirement` | call | read |  |
| GET | `/api/edith/campaign/sub_activity/{param}/seller_guarantee` | call | read |  |
| POST | `/api/edith/campaign/sub_activity/{param}/seller_guarantee` | call | read? |  |
| GET | `/api/edith/campaign/sub_activity/{param}/sku/{param}/price_requirement` | call | read |  |
| DELETE | `/api/edith/campaign/sub_activity/{param}/target/{param}` | call | read? |  |
| GET | `/api/edith/campaign/sub_activity/{param}/template` | call | read |  |
| GET | `/api/edith/campaign/sub_activity/war-item` | call | read |  |
| ? | `/api/edith/campaign/target` | literal | read? |  |
| PUT | `/api/edith/campaign/v2/sub_activity/{param}/target/{param}` | call | read? |  |
| ? | `/api/edith/campaign/war/room/info` | literal | read? |  |
| ? | `/api/edith/coupon/accounts` | literal | read? |  |
| ? | `/api/edith/coupon/auto/min_discount_fans_exclusive` | literal | read? |  |
| ? | `/api/edith/coupon/curve_data` | literal | read? |  |
| ? | `/api/edith/coupon/data` | literal | read? |  |
| ? | `/api/edith/coupon/fans_exclusive/expire_notice` | literal | read? |  |
| ? | `/api/edith/coupon/fans_exclusive/intersection` | literal | read? |  |
| ? | `/api/edith/coupon/fans_exclusive/max_discount_auto` | literal | read? |  |
| ? | `/api/edith/coupon/good_item_recommend/notice` | literal | read? |  |
| ? | `/api/edith/coupon/o2o/templates` | literal | read? |  |
| ? | `/api/edith/coupon/option` | literal | read? |  |
| ? | `/api/edith/coupon/promotion_channels` | literal | read? | 见过 |
| ? | `/api/edith/coupon/templates/v2` | literal | read? | 见过 |
| ? | `/api/edith/equity_tool/change_red_envelope_plan` | literal | read? |  |
| ? | `/api/edith/equity_tool/red_envelope_plan` | literal | read? |  |
| ? | `/api/edith/equity_tool/terminate_red_envelope_plan` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/activity` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/config` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/create` | literal | write? |  |
| ? | `/api/edith/fashion-draw/activity/edit` | literal | write? |  |
| ? | `/api/edith/fashion-draw/activity/list` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/sku` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/stats` | literal | read? |  |
| GET | `/api/edith/goods-note/campaign/query-note-reward` | call | read |  |
| ? | `/api/edith/gov/score/iswhite` | literal | read? |  |
| POST | `/api/edith/growth/rights/plan/distribute/user/set` | call | write? |  |
| GET | `/api/edith/growth/rights/plan/live/user/list` | call | read |  |
| ? | `/api/edith/hubble/activity/applied/search_activity_item` | literal | read? |  |
| ? | `/api/edith/hubble/activity/feedback` | literal | read? |  |
| ? | `/api/edith/hubble/activity/get_seller_config` | literal | read? |  |
| ? | `/api/edith/hubble/activity/item/submit` | literal | write? |  |
| ? | `/api/edith/hubble/activity/modify_price/query_activity_item_detail` | literal | read? |  |
| ? | `/api/edith/hubble/activity/query_activity_item_detail` | literal | read? |  |
| ? | `/api/edith/hubble/activity/query_activity_states` | literal | read? |  |
| ? | `/api/edith/hubble/activity/seller_requirement` | literal | read? |  |
| ? | `/api/edith/hubble/activity/seller/cancel` | literal | write? |  |
| ? | `/api/edith/hubble/activity/seller/submit` | literal | write? |  |
| ? | `/api/edith/hubble/activity/to_apply/search_activity_item` | literal | write? |  |
| POST | `/api/edith/hubble/apply/seller/query` | call | read? |  |
| POST | `/api/edith/hubble/batch_submit_sku_activity` | call | write? |  |
| POST | `/api/edith/hubble/get_tab_detail` | call | read? |  |
| POST | `/api/edith/hubble/is_in_reward_activity` | call | read? |  |
| ? | `/api/edith/hubble/item/priceforce/calculate` | literal | read? |  |
| GET | `/api/edith/hubble/mgbp/activity/reasons/query` | call | read |  |
| POST | `/api/edith/hubble/mgbp/activity/sku_data/search` | call | read? |  |
| POST | `/api/edith/hubble/mgbp/activity/sku/cancel` | call | write? |  |
| POST | `/api/edith/hubble/mgbp/activity/sku/search` | call | read? |  |
| POST | `/api/edith/hubble/mgbp/can_apply_with_operator_info` | call | read? |  |
| POST | `/api/edith/hubble/mgbp/can_special_invitated` | call | read? |  |
| POST | `/api/edith/hubble/mgbp/change_auto_submit_status` | call | write? |  |
| POST | `/api/edith/hubble/mgbp/query_auto_submit_status` | call | write? |  |
| POST | `/api/edith/hubble/mgbp/query_special_invitated_item_list` | call | read? |  |
| POST | `/api/edith/hubble/price_compete/batch_change_price` | call | read? |  |
| POST | `/api/edith/hubble/query_good_price_level_reward` | call | read? |  |
| POST | `/api/edith/hubble/query_seller_good_price_level` | call | read? |  |
| POST | `/api/edith/hubble/receive_reward` | call | read? |  |
| POST | `/api/edith/hubble/search_boosted` | call | read? |  |
| POST | `/api/edith/hubble/search_mgbp_pre_activity_items` | call | read? |  |
| POST | `/api/edith/hubble/search_mgbp_pre_activity_skus` | call | read? |  |
| POST | `/api/edith/hubble/search_price_compete_sku` | call | read? |  |
| ? | `/api/edith/hubble/sku/query/promotion` | literal | read? |  |
| POST | `/api/edith/is_enrolled` | call | read? |  |
| POST | `/api/edith/keyword/list/v2` | call | read? |  |
| ? | `/api/edith/live-flash/group` | literal | read? | 见过 |
| GET | `/api/edith/live/seller/task_rights_list` | call | read |  |
| POST | `/api/edith/livemall/ark/shopping_map/stamp/delete` | call | write? |  |
| POST | `/api/edith/livemall/ark/shopping_map/stamp/query` | call | read? |  |
| GET | `/api/edith/long_task/task/detail` | call | read |  |
| POST | `/api/edith/long_task/task/submit` | call | write? |  |
| ? | `/api/edith/marketing-center/tool/mutex` | literal | read? |  |
| ? | `/api/edith/marketing-center/v2/tool/effective` | literal | read? | 见过 |
| ? | `/api/edith/marketing-center/v2/tools` | literal | read? | 见过 |
| GET | `/api/edith/marketing/discount/detail` | call | read |  |
| GET | `/api/edith/marketing/price-change/info` | call | read |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| GET | `/api/edith/pricing/risk/check/result` | call | read |  |
| ? | `/api/edith/product/batch_update_sku_price` | literal | write? |  |
| GET | `/api/edith/product/get_seller_marketable_categories` | call | read |  |
| ? | `/api/edith/product/get_tax_detail` | literal | read? |  |
| ? | `/api/edith/product/search_item` | literal | read? |  |
| ? | `/api/edith/product/search_sku` | literal | read? | 见过 |
| ? | `/api/edith/product/seller_marketable_categories` | literal | read? |  |
| ? | `/api/edith/product/tax_details` | literal | read? |  |
| ? | `/api/edith/product/tax_details_v3` | literal | read? |  |
| ? | `/api/edith/product/validate_seller_item_light` | literal | read? |  |
| POST | `/api/edith/relation/sub_activity` | call | read? |  |
| ? | `/api/edith/review/activity` | literal | read? |  |
| ? | `/api/edith/review/auth` | literal | read? |  |
| ? | `/api/edith/review/finish_activity` | literal | read? |  |
| ? | `/api/edith/review/seller/activity/show_note/index` | literal | read? |  |
| ? | `/api/edith/review/v2/activity` | literal | read? |  |
| ? | `/api/edith/review/v2/activity_list` | literal | read? | 见过 |
| ? | `/api/edith/seller/incentive/claim_activity_traffic_card` | literal | write? |  |
| ? | `/api/edith/seller/incentive/list_tasks` | literal | read? |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| GET | `/api/edith/seller/rights/get_ad_rebate_coupon_tasks` | call | read |  |
| GET | `/api/edith/seller/rights/get_live_task_rights_list` | call | read |  |
| GET | `/api/edith/seller/rights/get_seller_reward_data` | call | read |  |
| GET | `/api/edith/seller/rights/query_sub_account_reward_detail` | call | read |  |
| POST | `/api/edith/seller/rights/receive_sub_account_reward` | call | read? |  |
| GET | `/api/edith/shoplive/campain/task/list` | call | read |  |
| ? | `/api/edith/tianchi/result/query` | literal | read? |  |
| GET | `/api/edith/upload/web/permit` | call | read |  |
| POST | `/api/edith/yhsj_activities` | call | read? |  |
| GET | `/api/edith/yhsj_config` | call | read |  |
| GET | `/api/edith/yhsj_seller_enroll_state` | call | read |  |
| POST | `/api/rocking/tob/resource/plan/batch/get` | call | read? | 见过 |
| ? | `/api/tianchi/entity/pagesearch2` | literal | read? |  |
| ? | `/ark/api/v1/account` | literal | read? |  |
| ? | `/ark/api/v1/commons/user` | literal | read? |  |
| ? | `/ark/api/v1/coupon/fission/activity` | literal | read? |  |
| ? | `/ark/api/v1/coupon/fission/activity/status` | literal | read? |  |
| ? | `/ark/api/v1/coupon/o2o/consume` | literal | read? |  |
| ? | `/ark/api/v1/coupon/o2o/get_verified_record_list` | literal | read? |  |
| ? | `/ark/api/v1/fashion_draw/rule` | literal | read? |  |
| ? | `/ark/api/v1/fashion_draw/topic` | literal | read? |  |
| ? | `/ark/api/v1/live_flash/permission` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/api/v1/marketing/create_activity` | literal | write? |  |
| ? | `/ark/api/v1/marketing/review_activity` | literal | read? |  |
| ? | `/ark/api/v1/marketing/review_activity/state` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/create` | literal | write? |  |
| ? | `/ark/api/v1/note_item_binding/note` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/seller_proposal` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/spu` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/top` | literal | read? |  |
| ? | `/ark/api/v1/product/spus_seller` | literal | read? |  |
| ? | `/ark/api/v1/product/validate_spus` | literal | read? |  |
| ? | `/ark/authorization` | literal | read? |  |
| ? | `/ark/promotion/group/seller_v2/discount` | literal | read? | 见过 |
| ? | `/ark/promotion/portal` | literal | read? |  |

## promotionark（优惠券/营销工具/营销数据）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/ark/chaos/shop_score/analysis` | literal | read? |  |
| ? | `/api/ark/chaos/shop_score/analysis_detail` | literal | read? |  |
| ? | `/api/ark/chaos/shop_score/detail` | literal | read? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| ? | `/api/customer/business_data` | literal | read? |  |
| ? | `/api/edith/activity/list` | literal | read? |  |
| ? | `/api/edith/ark/fans_group/data/distribution` | literal | read? |  |
| ? | `/api/edith/ark/fans_group/data/overview` | literal | read? |  |
| ? | `/api/edith/brand_member` | literal | read? |  |
| ? | `/api/edith/brand_member/activity` | literal | read? |  |
| ? | `/api/edith/brand_member/contract` | literal | read? |  |
| ? | `/api/edith/brand_member/init` | literal | read? |  |
| ? | `/api/edith/brand_member/levels` | literal | read? |  |
| ? | `/api/edith/brand_member/open` | literal | write? |  |
| ? | `/api/edith/brand_member/whitelist` | literal | read? |  |
| ? | `/api/edith/breakcircle/submit/tiers` | literal | write? |  |
| ? | `/api/edith/breakcircle/tier/info` | literal | read? |  |
| ? | `/api/edith/business_data` | literal | read? |  |
| ? | `/api/edith/business_data/homepage/banner/message` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/badcase/list` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/detail` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/overall` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/trend` | literal | read? |  |
| ? | `/api/edith/butterfly/data` | literal | read? | 见过 |
| ? | `/api/edith/buyer/coupon/data` | literal | read? |  |
| ? | `/api/edith/buyer/v1/fans_group/benefit/activityeligibility` | literal | read? |  |
| ? | `/api/edith/campaign/activity` | literal | read? | 见过 |
| ? | `/api/edith/campaign/campaign-guidance` | literal | read? |  |
| ? | `/api/edith/campaign/data_analyze/get_activity_basic_info` | literal | read? |  |
| ? | `/api/edith/campaign/data_analyze/get_attribution_data` | literal | read? |  |
| ? | `/api/edith/campaign/data_analyze/get_business_advice` | literal | read? |  |
| ? | `/api/edith/campaign/data_analyze/get_mix_coupon_activity_list` | literal | read? | 见过 |
| ? | `/api/edith/campaign/data_analyze/get_overview_data` | literal | read? |  |
| ? | `/api/edith/campaign/data_analyze/get_product_detail_list` | literal | read? |  |
| ? | `/api/edith/campaign/data_analyze/get_trend_data` | literal | read? |  |
| ? | `/api/edith/campaign/presale-config` | literal | read? |  |
| ? | `/api/edith/campaign/product_item` | literal | read? |  |
| ? | `/api/edith/campaign/product_sku` | literal | read? | 见过 |
| ? | `/api/edith/campaign/recommend_push_note_count` | literal | read? |  |
| ? | `/api/edith/campaign/search-signup-target` | literal | read? | 见过 |
| ? | `/api/edith/campaign/seller/activity_calendar` | literal | read? |  |
| ? | `/api/edith/campaign/seller/condition` | literal | read? |  |
| ? | `/api/edith/campaign/seller/fulfillment` | literal | read? |  |
| ? | `/api/edith/campaign/shop/living/coupon` | literal | read? |  |
| ? | `/api/edith/campaign/shop/living/qualifation` | literal | read? |  |
| ? | `/api/edith/campaign/sign_up/items` | literal | read? |  |
| ? | `/api/edith/campaign/target` | literal | read? |  |
| ? | `/api/edith/close/break/circle/activity` | literal | write? |  |
| ? | `/api/edith/coupon/accounts` | literal | read? |  |
| ? | `/api/edith/coupon/auto/min_discount_fans_exclusive` | literal | read? |  |
| ? | `/api/edith/coupon/curve_data` | literal | read? |  |
| ? | `/api/edith/coupon/data` | literal | read? |  |
| ? | `/api/edith/coupon/fans_exclusive/expire_notice` | literal | read? |  |
| ? | `/api/edith/coupon/fans_exclusive/intersection` | literal | read? |  |
| ? | `/api/edith/coupon/fans_exclusive/max_discount_auto` | literal | read? |  |
| ? | `/api/edith/coupon/good_item_recommend/notice` | literal | read? |  |
| ? | `/api/edith/coupon/newcomer/min_discount` | literal | read? |  |
| ? | `/api/edith/coupon/newcomer/template` | literal | read? |  |
| ? | `/api/edith/coupon/o2o/templates` | literal | read? |  |
| ? | `/api/edith/coupon/option` | literal | read? |  |
| ? | `/api/edith/coupon/promotion_channels` | literal | read? | 见过 |
| ? | `/api/edith/coupon/sender_check` | literal | read? |  |
| ? | `/api/edith/coupon/templates/` | literal | read? |  |
| ? | `/api/edith/coupon/templates/edit` | literal | write? |  |
| ? | `/api/edith/coupon/templates/items` | literal | read? |  |
| ? | `/api/edith/coupon/templates/related_recommend` | literal | read? |  |
| ? | `/api/edith/coupon/templates/v2` | literal | read? | 见过 |
| ? | `/api/edith/crm/crowd_v2` | literal | read? |  |
| ? | `/api/edith/crm/crowd/insight_result` | literal | read? |  |
| ? | `/api/edith/crm/user_crowd_asset_config_v2` | literal | read? |  |
| ? | `/api/edith/crm/user_crowd_asset_overview` | literal | read? |  |
| ? | `/api/edith/crm/user_crowd_content_detail` | literal | read? |  |
| ? | `/api/edith/crm/user_crowd_scene_detail` | literal | read? |  |
| ? | `/api/edith/crm/user_info` | literal | read? |  |
| ? | `/api/edith/data_center` | literal | read? |  |
| ? | `/api/edith/discount/accumulate` | literal | read? |  |
| ? | `/api/edith/discount/analyze` | literal | read? |  |
| ? | `/api/edith/display` | literal | read? |  |
| ? | `/api/edith/earlybird/get` | literal | read? |  |
| ? | `/api/edith/earlybird/invalid` | literal | read? |  |
| ? | `/api/edith/earlybird/product/list` | literal | read? |  |
| ? | `/api/edith/earlybird/query` | literal | read? |  |
| ? | `/api/edith/earlybird/upsert` | literal | read? |  |
| ? | `/api/edith/equity_tool/change_red_envelope_plan` | literal | read? |  |
| ? | `/api/edith/equity_tool/red_envelope_plan` | literal | read? |  |
| ? | `/api/edith/equity_tool/terminate_red_envelope_plan` | literal | read? |  |
| ? | `/api/edith/exclusive/product/list` | literal | read? |  |
| ? | `/api/edith/fans_group/benefit/ability/close` | literal | write? |  |
| ? | `/api/edith/fans_group/benefit/ability/open` | literal | write? |  |
| ? | `/api/edith/fans/group/level/range/data` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/activity` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/config` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/create` | literal | write? |  |
| ? | `/api/edith/fashion-draw/activity/edit` | literal | write? |  |
| ? | `/api/edith/fashion-draw/activity/list` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/sku` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/stats` | literal | read? |  |
| ? | `/api/edith/finish/task` | literal | read? |  |
| ? | `/api/edith/gov/score/iswhite` | literal | read? |  |
| ? | `/api/edith/group/create` | literal | write? |  |
| ? | `/api/edith/host/coupon` | literal | read? |  |
| ? | `/api/edith/host/excel/upload/info` | literal | read? |  |
| ? | `/api/edith/host/finish` | literal | read? |  |
| ? | `/api/edith/host/finishplan` | literal | read? |  |
| ? | `/api/edith/host/item` | literal | read? |  |
| ? | `/api/edith/host/managementverview` | literal | read? |  |
| ? | `/api/edith/host/query` | literal | read? |  |
| ? | `/api/edith/host/select/item` | literal | read? |  |
| ? | `/api/edith/host/update` | literal | write? |  |
| ? | `/api/edith/host/updatetask` | literal | read? |  |
| ? | `/api/edith/hubble/activity/applied/search_activity_item` | literal | read? |  |
| ? | `/api/edith/hubble/activity/feedback` | literal | read? |  |
| ? | `/api/edith/hubble/activity/get_seller_config` | literal | read? |  |
| ? | `/api/edith/hubble/activity/item/submit` | literal | write? |  |
| ? | `/api/edith/hubble/activity/modify_price/query_activity_item_detail` | literal | read? |  |
| ? | `/api/edith/hubble/activity/query_activity_item_detail` | literal | read? |  |
| ? | `/api/edith/hubble/activity/query_activity_states` | literal | read? |  |
| ? | `/api/edith/hubble/activity/seller_requirement` | literal | read? |  |
| ? | `/api/edith/hubble/activity/seller/cancel` | literal | write? |  |
| ? | `/api/edith/hubble/activity/seller/submit` | literal | write? |  |
| ? | `/api/edith/hubble/activity/to_apply/search_activity_item` | literal | write? |  |
| ? | `/api/edith/hubble/item/priceforce/calculate` | literal | read? |  |
| ? | `/api/edith/hubble/sku/query/promotion` | literal | read? |  |
| ? | `/api/edith/liv-flash/target/add` | literal | write? |  |
| ? | `/api/edith/live-flash/cut_flow` | literal | read? | 见过 |
| ? | `/api/edith/live-flash/group` | literal | read? | 见过 |
| ? | `/api/edith/live-flash/group/` | literal | read? |  |
| ? | `/api/edith/live-flash/group/v2` | literal | read? |  |
| ? | `/api/edith/live-flash/group/v3/` | literal | read? |  |
| ? | `/api/edith/live-flash/target/check` | literal | read? |  |
| ? | `/api/edith/live-flash/targets` | literal | read? |  |
| ? | `/api/edith/long_task/task/detail` | literal | read? |  |
| ? | `/api/edith/long_task/task/submit` | literal | write? |  |
| ? | `/api/edith/marketing-center/tool/mutex` | literal | read? |  |
| ? | `/api/edith/marketing-center/v2/tool/effective` | literal | read? | 见过 |
| ? | `/api/edith/marketing-center/v2/tool/mutex` | literal | read? |  |
| ? | `/api/edith/marketing-center/v2/tools` | literal | read? | 见过 |
| ? | `/api/edith/marketing/coupon/templates` | literal | read? |  |
| ? | `/api/edith/marketing/coupon/templates/renewal_enable` | literal | read? |  |
| ? | `/api/edith/membercenter` | literal | read? |  |
| ? | `/api/edith/mkt/activity_search` | literal | read? | 见过 |
| ? | `/api/edith/mkt/activity_type_list` | literal | read? | 见过 |
| ? | `/api/edith/mkt/auto/remind` | literal | read? |  |
| ? | `/api/edith/mkt/auto/renew` | literal | read? |  |
| ? | `/api/edith/mkt/gray_access` | literal | read? | 见过 |
| ? | `/api/edith/mkt/host` | literal | read? |  |
| ? | `/api/edith/mkt/host/query_host_black_list_items` | literal | read? |  |
| ? | `/api/edith/mkt/item-promotion/query` | literal | read? |  |
| ? | `/api/edith/mkt/marketing_act_detail` | literal | read? | 见过 |
| ? | `/api/edith/mkt/marketing_overview_data` | literal | read? | 见过 |
| ? | `/api/edith/mkt/marketing_overview_data_config` | literal | read? | 见过 |
| ? | `/api/edith/mkt/marketing_tool_data` | literal | read? | 见过 |
| ? | `/api/edith/mkt/metric_config` | literal | read? |  |
| ? | `/api/edith/mkt/metric_config_list` | literal | read? | 见过 |
| ? | `/api/edith/mkt/portal/tools` | literal | read? | 见过 |
| ? | `/api/edith/mkt/promotion_tab_list` | literal | read? |  |
| ? | `/api/edith/mkt/query_activity_status_count` | literal | read? | 见过 |
| ? | `/api/edith/mkt/query_marketing_activity_analysis_data` | literal | read? | 见过 |
| ? | `/api/edith/mkt/query_marketing_activity_info` | literal | read? | 见过 |
| ? | `/api/edith/mkt/query_marketing_activity_sku_detail` | literal | read? |  |
| ? | `/api/edith/mkt/query_marketing_activity_total_data` | literal | read? | 见过 |
| ? | `/api/edith/mkt/query_marketing_tool_sku_effect` | literal | read? | 见过 |
| ? | `/api/edith/mkt/sellerqa` | literal | read? |  |
| ? | `/api/edith/mkt/tool_list` | literal | read? | 见过 |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| ? | `/api/edith/pricing/low/pricing/count` | literal | read? | 见过 |
| ? | `/api/edith/pricing/low/pricing/list` | literal | read? |  |
| ? | `/api/edith/pricing/risk/check/result` | literal | read? |  |
| ? | `/api/edith/pricing/risk/count/v2` | literal | read? | 见过 |
| ? | `/api/edith/pricing/risk/list/v2` | literal | read? | 见过 |
| ? | `/api/edith/pricing/risk/redline/price/batch/update` | literal | write? |  |
| ? | `/api/edith/pricing/risk/redline/price/query` | literal | read? |  |
| ? | `/api/edith/pricing/risk/refresh/seller` | literal | read? |  |
| ? | `/api/edith/pricing/risk/refresh/sku` | literal | read? |  |
| ? | `/api/edith/pricing/risk/remind` | literal | read? |  |
| ? | `/api/edith/pricing/risk/seller/lowest/discount/get` | literal | read? |  |
| ? | `/api/edith/pricing/risk/seller/lowest/discount/save` | literal | write? |  |
| ? | `/api/edith/pricing/risk/sku/activity/exit` | literal | read? |  |
| ? | `/api/edith/pricing/risk/sku/realtime/detail` | literal | read? |  |
| ? | `/api/edith/product/batch_update_sku_price` | literal | write? |  |
| ? | `/api/edith/product/get_seller_marketable_categories` | literal | read? |  |
| ? | `/api/edith/product/get_tax_detail` | literal | read? |  |
| ? | `/api/edith/product/query` | literal | read? |  |
| ? | `/api/edith/product/search_item` | literal | read? |  |
| ? | `/api/edith/product/search_sku` | literal | read? | 见过 |
| ? | `/api/edith/product/seller_marketable_categories` | literal | read? |  |
| ? | `/api/edith/product/tax_details` | literal | read? |  |
| ? | `/api/edith/product/tax_details_v3` | literal | read? |  |
| ? | `/api/edith/product/validate_seller_item_light` | literal | read? |  |
| ? | `/api/edith/promotion/agreement` | literal | read? |  |
| ? | `/api/edith/promotion/check_sku_price` | literal | read? |  |
| ? | `/api/edith/promotion/group/` | literal | read? |  |
| ? | `/api/edith/promotion/group/display` | literal | read? |  |
| ? | `/api/edith/promotion/groups` | literal | read? | 见过 |
| ? | `/api/edith/promotion/recommend` | literal | read? |  |
| ? | `/api/edith/promotion/selectable/items` | literal | read? |  |
| ? | `/api/edith/promotion/selected/items` | literal | read? |  |
| ? | `/api/edith/promotion/selected/skus` | literal | read? |  |
| ? | `/api/edith/promotion/user/get` | literal | read? |  |
| ? | `/api/edith/review/activity` | literal | read? |  |
| ? | `/api/edith/review/auth` | literal | read? |  |
| ? | `/api/edith/review/finish_activity` | literal | read? |  |
| ? | `/api/edith/review/seller/activity/show_note/index` | literal | read? |  |
| ? | `/api/edith/review/v2/activity` | literal | read? |  |
| ? | `/api/edith/review/v2/activity_list` | literal | read? | 见过 |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| ? | `/api/edith/shopping_fans_group/switch_type` | literal | write? |  |
| ? | `/api/edith/shopping_fans_group/task/list` | literal | read? |  |
| ? | `/api/edith/shopping_fans_group/task/user/create` | literal | write? |  |
| ? | `/api/edith/shopping_fans_group/task/user/delete` | literal | write? |  |
| ? | `/api/edith/shopping_fans_group/tier/list` | literal | read? |  |
| ? | `/api/edith/shopping_fans_group/tier/update` | literal | write? |  |
| ? | `/api/edith/smc/points_activity` | literal | read? |  |
| ? | `/api/edith/tiers/update` | literal | write? |  |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/edith/v1/fans_group/benefit/create` | literal | write? |  |
| ? | `/api/edith/v1/fans_group/benefit/display` | literal | read? |  |
| ? | `/api/edith/v1/fans_group/benefit/get` | literal | read? |  |
| ? | `/api/edith/v1/fans_group/benefit/invalid` | literal | read? |  |
| ? | `/api/edith/v1/fans_group/benefit/list` | literal | read? |  |
| ? | `/api/edith/v1/fans_group/data/fans` | literal | read? |  |
| ? | `/api/edith/v1/fans_group/data/level` | literal | read? |  |
| ? | `/api/edith/v1/fans_group/data/overview` | literal | read? |  |
| ? | `/api/edith/v1/fans_group/data/overview_graph` | literal | read? |  |
| ? | `/api/edith/v2/fans_group/activity/cashback` | literal | read? |  |
| ? | `/api/edith/v2/fans_group/activity/growth` | literal | read? |  |
| ? | `/api/edith/v2/fans_group/activity/list` | literal | read? |  |
| ? | `/api/edith/v2/fans_group/activity/overview` | literal | read? |  |
| ? | `/api/edith/v2/fans_group/activity/trend` | literal | read? |  |
| ? | `/api/edith/v2/fans_group/data/coupon_list` | literal | read? |  |
| ? | `/api/edith/v2/fans_group/data/level_detail` | literal | read? |  |
| ? | `/api/edith/v2/fans_group/data/max_dtm` | literal | read? |  |
| ? | `/api/edith/v2/fans_group/data/overview` | literal | read? |  |
| ? | `/api/edith/v2/fans_group/data/scale` | literal | read? |  |
| ? | `/api/rocking/tob/resource/plan/batch/get` | literal | read? | 见过 |
| ? | `/ark/api/v1/account` | literal | read? |  |
| ? | `/ark/api/v1/coupon/fission/activity` | literal | read? |  |
| ? | `/ark/api/v1/coupon/fission/activity/status` | literal | read? |  |
| ? | `/ark/api/v1/coupon/o2o/consume` | literal | read? |  |
| ? | `/ark/api/v1/coupon/o2o/get_verified_record_list` | literal | read? |  |
| ? | `/ark/api/v1/fashion_draw/rule` | literal | read? |  |
| ? | `/ark/api/v1/fashion_draw/topic` | literal | read? |  |
| ? | `/ark/api/v1/live_flash/permission` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/api/v1/marketing/create_activity` | literal | write? |  |
| ? | `/ark/api/v1/marketing/review_activity` | literal | read? |  |
| ? | `/ark/api/v1/marketing/review_activity/state` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/create` | literal | write? |  |
| ? | `/ark/api/v1/note_item_binding/note` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/seller_proposal` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/spu` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/top` | literal | read? |  |
| ? | `/ark/api/v1/product/seller/categories` | literal | read? |  |
| ? | `/ark/api/v1/product/spus_seller` | literal | read? |  |
| ? | `/ark/api/v1/product/validate_spus` | literal | read? |  |
| ? | `/ark/authorization` | literal | read? |  |
| ? | `/ark/promotion/group/multi/discount` | literal | read? |  |
| ? | `/ark/promotion/group/multi/gift` | literal | read? |  |
| ? | `/ark/promotion/portal` | literal | read? |  |

## ark-app-promotion（晒单有礼）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/ark/chaos/shop_score/analysis` | literal | read? |  |
| ? | `/api/ark/chaos/shop_score/analysis_detail` | literal | read? |  |
| ? | `/api/ark/chaos/shop_score/detail` | literal | read? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| ? | `/api/edith/account` | literal | read? | 见过 |
| ? | `/api/edith/business_data/homepage/banner/message` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/badcase/list` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/detail` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/overall` | literal | read? |  |
| ? | `/api/edith/business_data/seller_score/trend` | literal | read? |  |
| ? | `/api/edith/campaign/activity` | literal | read? | 见过 |
| ? | `/api/edith/campaign/campaign-guidance` | literal | read? |  |
| ? | `/api/edith/campaign/presale-config` | literal | read? |  |
| ? | `/api/edith/campaign/product_item` | literal | read? |  |
| ? | `/api/edith/campaign/product_sku` | literal | read? | 见过 |
| ? | `/api/edith/campaign/recommend_push_note_count` | literal | read? |  |
| ? | `/api/edith/campaign/search-signup-target` | literal | read? | 见过 |
| ? | `/api/edith/campaign/seller/activity_calendar` | literal | read? |  |
| ? | `/api/edith/campaign/seller/condition` | literal | read? |  |
| ? | `/api/edith/campaign/seller/fulfillment` | literal | read? |  |
| ? | `/api/edith/campaign/shop/living/coupon` | literal | read? |  |
| ? | `/api/edith/campaign/shop/living/qualifation` | literal | read? |  |
| ? | `/api/edith/campaign/sign_up/items` | literal | read? |  |
| ? | `/api/edith/campaign/target` | literal | read? |  |
| ? | `/api/edith/coupon/accounts` | literal | read? |  |
| ? | `/api/edith/coupon/auto/min_discount_fans_exclusive` | literal | read? |  |
| ? | `/api/edith/coupon/curve_data` | literal | read? |  |
| ? | `/api/edith/coupon/data` | literal | read? |  |
| ? | `/api/edith/coupon/fans_exclusive/expire_notice` | literal | read? |  |
| ? | `/api/edith/coupon/fans_exclusive/intersection` | literal | read? |  |
| ? | `/api/edith/coupon/fans_exclusive/max_discount_auto` | literal | read? |  |
| ? | `/api/edith/coupon/good_item_recommend/notice` | literal | read? |  |
| ? | `/api/edith/coupon/o2o/templates` | literal | read? |  |
| ? | `/api/edith/coupon/option` | literal | read? |  |
| ? | `/api/edith/coupon/promotion_channels` | literal | read? | 见过 |
| ? | `/api/edith/coupon/templates/v2` | literal | read? | 见过 |
| ? | `/api/edith/equity_tool/change_red_envelope_plan` | literal | read? |  |
| ? | `/api/edith/equity_tool/red_envelope_plan` | literal | read? |  |
| ? | `/api/edith/equity_tool/terminate_red_envelope_plan` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/activity` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/config` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/create` | literal | write? |  |
| ? | `/api/edith/fashion-draw/activity/edit` | literal | write? |  |
| ? | `/api/edith/fashion-draw/activity/list` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/sku` | literal | read? |  |
| ? | `/api/edith/fashion-draw/activity/stats` | literal | read? |  |
| ? | `/api/edith/gov/score/iswhite` | literal | read? |  |
| ? | `/api/edith/hubble/activity/applied/search_activity_item` | literal | read? |  |
| ? | `/api/edith/hubble/activity/feedback` | literal | read? |  |
| ? | `/api/edith/hubble/activity/get_seller_config` | literal | read? |  |
| ? | `/api/edith/hubble/activity/item/submit` | literal | write? |  |
| ? | `/api/edith/hubble/activity/modify_price/query_activity_item_detail` | literal | read? |  |
| ? | `/api/edith/hubble/activity/query_activity_item_detail` | literal | read? |  |
| ? | `/api/edith/hubble/activity/query_activity_states` | literal | read? |  |
| ? | `/api/edith/hubble/activity/seller_requirement` | literal | read? |  |
| ? | `/api/edith/hubble/activity/seller/cancel` | literal | write? |  |
| ? | `/api/edith/hubble/activity/seller/submit` | literal | write? |  |
| ? | `/api/edith/hubble/activity/to_apply/search_activity_item` | literal | write? |  |
| ? | `/api/edith/hubble/item/priceforce/calculate` | literal | read? |  |
| ? | `/api/edith/hubble/sku/query/promotion` | literal | read? |  |
| ? | `/api/edith/juliet/uno/get_menu_tree` | literal | read? | 见过 |
| ? | `/api/edith/live-flash/group` | literal | read? | 见过 |
| ? | `/api/edith/long_task/task/detail` | literal | read? |  |
| ? | `/api/edith/long_task/task/submit` | literal | write? |  |
| ? | `/api/edith/marketing-center/tool/mutex` | literal | read? |  |
| ? | `/api/edith/marketing-center/v2/tool/effective` | literal | read? | 见过 |
| ? | `/api/edith/marketing-center/v2/tools` | literal | read? | 见过 |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| ? | `/api/edith/product/batch_update_sku_price` | literal | write? |  |
| ? | `/api/edith/product/get_seller_marketable_categories` | literal | read? |  |
| ? | `/api/edith/product/get_tax_detail` | literal | read? |  |
| ? | `/api/edith/product/search_item` | literal | read? |  |
| ? | `/api/edith/product/search_sku` | literal | read? | 见过 |
| ? | `/api/edith/product/seller_marketable_categories` | literal | read? |  |
| ? | `/api/edith/product/tax_details` | literal | read? |  |
| ? | `/api/edith/product/tax_details_v3` | literal | read? |  |
| ? | `/api/edith/product/validate_seller_item_light` | literal | read? |  |
| ? | `/api/edith/review/activity` | literal | read? |  |
| ? | `/api/edith/review/activity/create_activity_option_list` | literal | read? | 见过 |
| ? | `/api/edith/review/activity/raffle_free_charge/check` | literal | read? |  |
| ? | `/api/edith/review/activity/raffle_free_charge/operator` | literal | read? |  |
| ? | `/api/edith/review/activity/raffle_free_charge/show_note_list` | literal | read? |  |
| ? | `/api/edith/review/auth` | literal | read? |  |
| ? | `/api/edith/review/finish_activity` | literal | read? |  |
| ? | `/api/edith/review/price_range` | literal | read? |  |
| ? | `/api/edith/review/seller/activity/show_note/index` | literal | read? |  |
| ? | `/api/edith/review/v2/activity` | literal | read? |  |
| ? | `/api/edith/review/v2/activity_list` | literal | read? | 见过 |
| ? | `/api/edith/seller/info` | literal | read? |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/redcaptcha` | literal | read? |  |
| ? | `/api/redcaptcha/v2/getconfig` | literal | read? | 见过 |
| ? | `/api/rocking/tob/resource/plan/batch/get` | literal | read? | 见过 |
| ? | `/api/sec/v1/sbtsource` | literal | read? | 见过 |
| ? | `/api/sec/v1/scripting` | literal | read? | 见过 |
| ? | `/api/sns/web` | literal | read? |  |
| ? | `/api/store/jpd/main` | literal | read? |  |
| ? | `/ark/api/v1/account` | literal | read? |  |
| ? | `/ark/api/v1/commons/user` | literal | read? |  |
| ? | `/ark/api/v1/coupon/fission/activity` | literal | read? |  |
| ? | `/ark/api/v1/coupon/fission/activity/status` | literal | read? |  |
| ? | `/ark/api/v1/coupon/o2o/consume` | literal | read? |  |
| ? | `/ark/api/v1/coupon/o2o/get_verified_record_list` | literal | read? |  |
| ? | `/ark/api/v1/fashion_draw/rule` | literal | read? |  |
| ? | `/ark/api/v1/fashion_draw/topic` | literal | read? |  |
| ? | `/ark/api/v1/live_flash/permission` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/api/v1/marketing/create_activity` | literal | write? |  |
| ? | `/ark/api/v1/marketing/review_activity` | literal | read? |  |
| ? | `/ark/api/v1/marketing/review_activity/state` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/create` | literal | write? |  |
| ? | `/ark/api/v1/note_item_binding/note` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/seller_proposal` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/spu` | literal | read? |  |
| ? | `/ark/api/v1/note_item_binding/top` | literal | read? |  |
| ? | `/ark/api/v1/product/spus_seller` | literal | read? |  |
| ? | `/ark/api/v1/product/validate_spus` | literal | read? |  |
| ? | `/ark/ecrm/short_messages` | literal | read? |  |
| ? | `/ark/partner/order/` | literal | read? |  |
| ? | `/ark/promotion/portal` | literal | read? |  |

## fulfillmentlogisticsark（仓库管理/仓库优先级）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| ? | `/api/edith/account` | literal | read? |  |
| POST | `/api/edith/address/gray` | call | read? | 见过 |
| ? | `/api/edith/after_sales/seller_address` | literal | read? |  |
| POST | `/api/edith/after-sales/ark_return_reasons` | call | read? |  |
| POST | `/api/edith/after-sales/assistant/create` | call | write? |  |
| POST | `/api/edith/after-sales/assistant/update` | call | write? |  |
| POST | `/api/edith/after-sales/audit/{param}` | call | read? |  |
| ? | `/api/edith/after-sales/audit/default-address/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/batch/audit` | literal | read? |  |
| POST | `/api/edith/after-sales/create_negotiate` | call | write? |  |
| ? | `/api/edith/after-sales/decrypt_user_info` | literal | read? |  |
| POST | `/api/edith/after-sales/delay/handle` | call | read? |  |
| ? | `/api/edith/after-sales/exchange/express` | literal | read? |  |
| ? | `/api/edith/after-sales/get_unshipped_aftersale/v1` | literal | read? |  |
| POST | `/api/edith/after-sales/gray_merchant/query` | call | read? |  |
| POST | `/api/edith/after-sales/gray/config/get_by_scene_keys` | call | read? |  |
| GET | `/api/edith/after-sales/query_negotiate_scene_template` | call | read |  |
| ? | `/api/edith/after-sales/receive_and_ship` | literal | read? |  |
| GET | `/api/edith/after-sales/reject-reasons/{param}` | call | read |  |
| GET | `/api/edith/after-sales/reject-reasons/{param}/v2` | call | read |  |
| POST | `/api/edith/after-sales/reject-warning-check` | call | read? |  |
| GET | `/api/edith/after-sales/returns_v3/{param}` | call | read |  |
| POST | `/api/edith/after-sales/returns/:returns_id/reception/delay` | call | read? |  |
| POST | `/api/edith/after-sales/returns/{param}/reception/reject` | call | read? |  |
| ? | `/api/edith/after-sales/returns/async-export/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/companies/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/export` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/return-reasons/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/transfer` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/v3` | literal | read? |  |
| ? | `/api/edith/after-sales/seller_tags` | literal | read? |  |
| ? | `/api/edith/after-sales/sign_auto_receive` | literal | read? |  |
| POST | `/api/edith/after-sales/update_negotiate` | call | write? |  |
| ? | `/api/edith/assistant/execute_summary` | literal | read? |  |
| GET | `/api/edith/assistant/query_assistant_strategy` | call | read |  |
| GET | `/api/edith/assistant/template` | call | read |  |
| ? | `/api/edith/compensation` | literal | read? |  |
| ? | `/api/edith/compensation/operators` | literal | read? |  |
| ? | `/api/edith/compensation/pre_check` | literal | read? |  |
| ? | `/api/edith/compensation/reasons` | literal | read? |  |
| ? | `/api/edith/compensation/reminder` | literal | read? |  |
| ? | `/api/edith/compensations` | literal | read? |  |
| ? | `/api/edith/execeopenaftersale` | literal | read? |  |
| ? | `/api/edith/fast_refund/get_fast_refund` | literal | read? |  |
| ? | `/api/edith/fast_refund/set_fast_refund` | literal | write? |  |
| POST | `/api/edith/freight_insurance/switch` | call | write? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/create_strategy` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/delete_strategy` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/get_strategy` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/page_strategy` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/search_sku` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/update_strategy` | literal | write? |  |
| POST | `/api/edith/fulfillment-data/decrypt/apply_decrypt_quota` | call | write? |  |
| ? | `/api/edith/fulfillment-data/decrypt/page_decrypt_flow` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/decrypt/page_decrypt_withdraw_apply` | literal | write? |  |
| GET | `/api/edith/fulfillment-data/decrypt/query_decrypt_quota` | call | read |  |
| POST | `/api/edith/fulfillment-data/decrypt/querydelayrule` | call | read? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/get_seller_encourage_order_info` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/list_delivery_encourage_sku_info` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/set_sku_delivery_time` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/fake_one_compensate_four` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/fake_one_compensate_four/check` | literal | read? |  |
| GET | `/api/edith/fulfillment-data/freight_insurance/get_activity_data` | call | read |  |
| GET | `/api/edith/fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2` | call | read |  |
| ? | `/api/edith/fulfillment-data/insurance/list` | literal | read? |  |
| GET | `/api/edith/fulfillment-data/insurance/list_cancel_reason` | call | read |  |
| GET | `/api/edith/fulfillment-data/premium` | call | read |  |
| ? | `/api/edith/fulfillment-info/authentic/batch` | literal | read? |  |
| ? | `/api/edith/fulfillment-info/search_seller_sku` | literal | read? |  |
| ? | `/api/edith/fulfillment-info/secure_purchase_status` | literal | read? |  |
| ? | `/api/edith/fulfillment/abnormal_order/query` | literal | read? |  |
| ? | `/api/edith/fulfillment/abnormal/overview` | literal | read? |  |
| GET | `/api/edith/fulfillment/biz/enum` | call | read |  |
| ? | `/api/edith/fulfillment/change_order_price` | literal | read? |  |
| ? | `/api/edith/fulfillment/check_order_change_price_support` | literal | read? |  |
| GET | `/api/edith/fulfillment/cross_broder/get_declared_order_page` | call | read |  |
| ? | `/api/edith/fulfillment/cross_broder/get_loading_detail` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/get_loading_page` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/remove_loading` | literal | write? |  |
| ? | `/api/edith/fulfillment/cross_broder/ship_loading` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/upload_loading` | literal | write? |  |
| ? | `/api/edith/fulfillment/delivery_address` | literal | read? |  |
| ? | `/api/edith/fulfillment/electron_bill/cancel_electron_bill` | literal | write? |  |
| ? | `/api/edith/fulfillment/electron_bill/print_electron_bill` | literal | read? |  |
| ? | `/api/edith/fulfillment/electron_bill/reprint_electron_bill` | literal | read? |  |
| POST | `/api/edith/fulfillment/file/start_async` | call | read? |  |
| POST | `/api/edith/fulfillment/file/watch_async` | call | read? |  |
| ? | `/api/edith/fulfillment/gray_seller_config` | literal | read? |  |
| ? | `/api/edith/fulfillment/mark/history` | literal | read? |  |
| ? | `/api/edith/fulfillment/merge_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/merge_online_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/merge/page` | literal | read? |  |
| GET | `/api/edith/fulfillment/meta/countries` | call | read |  |
| ? | `/api/edith/fulfillment/online_express_company` | literal | read? |  |
| ? | `/api/edith/fulfillment/operation_log` | literal | read? |  |
| ? | `/api/edith/fulfillment/order_delivering_api` | literal | read? |  |
| ? | `/api/edith/fulfillment/order_unpack_delivering_api` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/add_manual_order` | literal | write? |  |
| ? | `/api/edith/fulfillment/order/allocate_express_delivering` | literal | read? |  |
| POST | `/api/edith/fulfillment/order/authentication` | call | read? |  |
| ? | `/api/edith/fulfillment/order/count` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/delete_manual_order` | literal | write? |  |
| POST | `/api/edith/fulfillment/order/detail` | call | read? |  |
| ? | `/api/edith/fulfillment/order/mark` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/page` | literal | read? |  |
| POST | `/api/edith/fulfillment/order/parse_address` | call | read? |  |
| POST | `/api/edith/fulfillment/order/queryauthentication` | call | read? |  |
| ? | `/api/edith/fulfillment/order/update_manual_order_receiver_address` | literal | write? |  |
| ? | `/api/edith/fulfillment/order/update_multi_express` | literal | write? |  |
| POST | `/api/edith/fulfillment/pre_check_before_delivery` | call | read? |  |
| ? | `/api/edith/fulfillment/seller_gray` | literal | read? |  |
| ? | `/api/edith/fulfillment/single_online_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/split_online_delivery` | literal | read? |  |
| POST | `/api/edith/fulfillment/tool/file/start_export` | call | read? |  |
| POST | `/api/edith/fulfillment/tool/file/watch_export` | call | read? |  |
| POST | `/api/edith/fulfillment/update_address` | call | write? |  |
| ? | `/api/edith/fulfillment/work_order/merge_work_order` | literal | read? |  |
| ? | `/api/edith/fulfillment/work_order/split_work_order` | literal | read? |  |
| ? | `/api/edith/fulfillment/work_order/user_info_plaintext` | literal | read? |  |
| ? | `/api/edith/fulfillment/workorder/list` | literal | read? |  |
| ? | `/api/edith/fulfillment/workorder/mergeable_list` | literal | read? |  |
| ? | `/api/edith/fulfillment/workorder/work_order_ids` | literal | read? |  |
| GET | `/api/edith/inventory/download_cargo_inventory` | call | read |  |
| GET | `/api/edith/inventory/download_cargo_inventory_batch` | call | read |  |
| GET | `/api/edith/inventory/download_cargo_inventory_summary` | call | read |  |
| POST | `/api/edith/inventory/get_rollback_strategy_gray` | call | read? | 见过 |
| ? | `/api/edith/kv/common` | literal | read? |  |
| GET | `/api/edith/logistic/service_order/search` | call | read |  |
| ? | `/api/edith/logistics_tool/cities` | literal | read? |  |
| ? | `/api/edith/logistics_tool/countries` | literal | read? |  |
| ? | `/api/edith/logistics_tool/plans` | literal | read? |  |
| ? | `/api/edith/logistics_tool/plans_v1` | literal | read? |  |
| ? | `/api/edith/logistics_tool/plans/detail` | literal | read? |  |
| ? | `/api/edith/logistics_tool/provinces` | literal | read? |  |
| ? | `/api/edith/logistics_tool/strategy/get` | literal | read? |  |
| ? | `/api/edith/logistics_tool/strategy/remove` | literal | write? |  |
| ? | `/api/edith/logistics_tool/strategy/upsert` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/create` | literal | write? |  |
| ? | `/api/edith/logistics_tool/template/get_list` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/get_one` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/update_v1` | literal | write? |  |
| ? | `/api/edith/logistics/abnormal/count` | literal | read? |  |
| POST | `/api/edith/logistics/abnormal/delaytime/query` | call | read? |  |
| ? | `/api/edith/logistics/abnormal/mark` | literal | read? |  |
| ? | `/api/edith/logistics/abnormal/query` | literal | read? |  |
| POST | `/api/edith/logistics/cross/lading/create` | call | write? |  |
| GET | `/api/edith/logistics/cross/lading/get_by_po_no` | call | read |  |
| POST | `/api/edith/logistics/delivery_services/cancel_subscribe` | call | write? |  |
| GET | `/api/edith/logistics/delivery_services/cp_list` | call | read |  |
| POST | `/api/edith/logistics/delivery_services/multi_subscribe` | call | read? |  |
| POST | `/api/edith/logistics/delivery_services/order_list` | call | read? |  |
| POST | `/api/edith/logistics/delivery_services/statistics` | call | read? |  |
| GET | `/api/edith/logistics/delivery_services/subscribed_cp_list` | call | read |  |
| GET | `/api/edith/logistics/service/cargo/calculate` | call | read |  |
| POST | `/api/edith/logistics/service/cargo/create` | call | write? |  |
| POST | `/api/edith/logistics/service/cargo/detail` | call | read? |  |
| POST | `/api/edith/logistics/service/cargo/list` | call | read? |  |
| POST | `/api/edith/logistics/service/cargo/update` | call | write? |  |
| ? | `/api/edith/logistics/service/change/log/query` | literal | read? |  |
| GET | `/api/edith/logistics/service/fee/item/list/query` | call | read |  |
| POST | `/api/edith/logistics/service/fee/list/combine` | call | read? |  |
| ? | `/api/edith/logistics/service/fee/list/delivery` | literal | read? |  |
| POST | `/api/edith/logistics/service/fee/manage/confirm` | call | write? |  |
| GET | `/api/edith/logistics/service/inventory/search_cargo_inventory` | call | read |  |
| GET | `/api/edith/logistics/service/inventory/search_cargo_inventory_batch` | call | read |  |
| GET | `/api/edith/logistics/service/inventory/search_cargo_inventory_record` | call | read |  |
| GET | `/api/edith/logistics/service/inventory/search_cargo_inventory_record_summary` | call | read |  |
| POST | `/api/edith/logistics/service/item/rule/query` | call | read? |  |
| POST | `/api/edith/logistics/service/item/rule/update` | call | write? |  |
| POST | `/api/edith/logistics/service/list/query/combine` | call | read? |  |
| ? | `/api/edith/logistics/service/list/query/delivery` | literal | read? |  |
| POST | `/api/edith/logistics/service/operate-change-logs` | call | read? |  |
| POST | `/api/edith/logistics/service/product/create/check` | call | read? |  |
| POST | `/api/edith/logistics/service/product/list/query` | call | read? |  |
| POST | `/api/edith/logistics/service/product/re-approving-subscribe` | call | read? |  |
| POST | `/api/edith/logistics/service/product/subscribe` | call | read? |  |
| POST | `/api/edith/logistics/service/product/subscribe/delete` | call | write? |  |
| POST | `/api/edith/logistics/service/qualitytrace/contactinfo/query` | call | read? |  |
| POST | `/api/edith/logistics/service/qualitytrace/count` | call | read? |  |
| POST | `/api/edith/logistics/service/qualitytrace/create` | call | write? |  |
| POST | `/api/edith/logistics/service/qualitytrace/query` | call | read? |  |
| POST | `/api/edith/logistics/service/quote/query/combine` | call | read? |  |
| ? | `/api/edith/logistics/service/quote/query/delivery` | literal | read? |  |
| POST | `/api/edith/logistics/service/quote/query/vas` | call | read? |  |
| GET | `/api/edith/logistics/service/seller/sku/page/query` | call | read |  |
| POST | `/api/edith/logistics/service/subscribe/combine` | call | read? |  |
| ? | `/api/edith/logistics/service/subscribe/delivery` | literal | read? |  |
| POST | `/api/edith/logistics/service/subscribe/list/query/combine` | call | read? |  |
| ? | `/api/edith/logistics/service/subscribe/list/query/delivery` | literal | read? |  |
| POST | `/api/edith/logistics/service/subscribe/update/combine` | call | write? |  |
| POST | `/api/edith/logistics/service/warehouse/inbound/cargo/precheck` | call | read? |  |
| POST | `/api/edith/logistics/service/warehouse/inbound/create` | call | write? |  |
| GET | `/api/edith/logistics/service/warehouse/order/cargo/list` | call | read |  |
| GET | `/api/edith/logistics/service/warehouse/order/detail` | call | read |  |
| GET | `/api/edith/logistics/service/warehouse/order/list` | call | read |  |
| POST | `/api/edith/logistics/service/warehouse/outbound/cargo/precheck` | call | read? |  |
| POST | `/api/edith/logistics/service/warehouse/outbound/create` | call | write? |  |
| GET | `/api/edith/logistics/service/warehouse/outbound/result/cargo/list` | call | read |  |
| GET | `/api/edith/logistics/service/warehouse/tally/cargo/list` | call | read |  |
| POST | `/api/edith/logistics/service/warehouse/tally/confirm` | call | write? |  |
| POST | `/api/edith/logistics/warehouse/seller_warehouse/create` | call | write? |  |
| GET | `/api/edith/logistics/warehouse/seller_warehouse/list` | call | read | 见过 |
| GET | `/api/edith/logistics/warehouse/seller_warehouse/list_by_zone` | call | read |  |
| POST | `/api/edith/logistics/warehouse/seller_warehouse/update` | call | write? |  |
| POST | `/api/edith/logistics/warehouse/warehouse_coverage/update` | call | write? |  |
| POST | `/api/edith/logistics/warehouse/warehouse_priority/create` | call | write? |  |
| POST | `/api/edith/logistics/warehouse/warehouse_priority/delete` | call | write? |  |
| GET | `/api/edith/logistics/warehouse/warehouse_priority/list` | call | read | 见过 |
| POST | `/api/edith/logistics/warehouse/warehouse_priority/update` | call | write? |  |
| ? | `/api/edith/merchant_tools/gray_seller_config` | literal | read? |  |
| ? | `/api/edith/micro_remittance/switch` | literal | write? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| GET | `/api/edith/openapi/get_app_list` | call | read |  |
| ? | `/api/edith/openapi/getcode` | literal | read? |  |
| ? | `/api/edith/order/predict_express_company` | literal | read? |  |
| ? | `/api/edith/package/logistics/companies` | literal | read? |  |
| ? | `/api/edith/pickup/order/cancel` | literal | write? |  |
| ? | `/api/edith/pickup/order/list` | literal | read? |  |
| ? | `/api/edith/product/seller_marketable_categories` | literal | read? |  |
| GET | `/api/edith/product/service/items/query` | call | read |  |
| ? | `/api/edith/save_multi_express_v2` | literal | write? |  |
| ? | `/api/edith/seller_address_records` | literal | read? |  |
| ? | `/api/edith/seller_address_records/seller` | literal | read? |  |
| GET | `/api/edith/seller/detail` | call | read |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| GET | `/api/edith/settle/download_fee` | call | read |  |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/account/info` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/address_subscribe_check` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/apply_multibrand_partner_subscription` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/delivery_branch` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/delivery_company` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/list/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/partner_subscribe` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/partner_subscribe/cancle` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/partner_subscribe/update` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/query_account_balance_list` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_applied_partner_list` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_customer_code_contact` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_customer_code_valid` | literal | read? |  |
| GET | `/api/edith/v1/electronic_bill/query_privacy_settings` | call | read |  |
| ? | `/api/edith/v1/electronic_bill/send_verify_code` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/service/apply` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/service/cancel` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/service/query` | literal | read? |  |
| POST | `/api/edith/v1/electronic_bill/setting_privacy` | call | read? |  |
| POST | `/api/edith/v1/electronic_bill/switchgray` | call | read? | 见过 |
| POST | `/api/edith/v1/electronic_bill/template/config/query` | call | read? |  |
| POST | `/api/edith/v1/electronic_bill/template/cp/group` | call | read? |  |
| POST | `/api/edith/v1/electronic_bill/template/create` | call | write? |  |
| ? | `/api/edith/v1/electronic_bill/template/delete` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/template/query` | literal | read? |  |
| POST | `/api/edith/v1/electronic_bill/template/update` | call | write? |  |
| ? | `/api/edith/v1/electronic_bill/verify_code` | literal | read? |  |
| ? | `/api/edith/work_order/delivery` | literal | read? |  |
| ? | `/api/edith/zone_info/list_mobile_country_zone_code` | literal | read? |  |
| ? | `/api/edith/zone_info/zones` | literal | read? |  |
| POST | `/api/rocking/tob/resource/plan/batch/get` | call | read? | 见过 |
| ? | `/ark/api/v1/assistant/change_status` | literal | read? |  |
| ? | `/ark/api/v1/assistant/execute_record` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/api/v1/package/arbitration` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal/excel` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal/excel/watch` | literal | read? |  |
| ? | `/ark/api/v1/package/order-package/page` | literal | read? |  |
| ? | `/ark/api/v1/package/page/export` | literal | read? |  |
| ? | `/ark/api/v1/package/page/export/task_status` | literal | read? |  |
| ? | `/ark/api/v1/package/page/get_all` | literal | read? |  |
| ? | `/ark/api/v1/package/seller/v3` | literal | read? |  |
| ? | `/ark/api/v1/package/tracking` | literal | read? |  |
| ? | `/ark/api/v1/zone/provinces` | literal | read? |  |
| ? | `/ark/authorization` | literal | read? |  |
| ? | `/edith/api/seller` | literal | read? |  |
| ? | `/edith/api/seller/agreement/sealrecord` | literal | read? |  |
| ? | `/edith/api/seller/agreement/template` | literal | read? |  |
| GET | `/edith/api/seller/common/query_hit_gray` | call | read | 见过 |

## fulfillmentaftersaleark（售后）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| ? | `/api/customer/business_data` | literal | read? |  |
| GET | `/api/edith/after_sale/assistant/execute_record` | call | read |  |
| POST | `/api/edith/after_sale/gift_aftersale_info` | call | read? |  |
| GET | `/api/edith/after_sale/reach_seller/notify` | call | read |  |
| ? | `/api/edith/after_sales/seller_address` | literal | read? |  |
| GET | `/api/edith/after-sale/arbitrate/{param}/list` | call | read |  |
| POST | `/api/edith/after-sale/arbitrate/supply_proof` | call | read? |  |
| GET | `/api/edith/after-sale/arbitrate/supply_proof/config` | call | read |  |
| POST | `/api/edith/after-sales/agree_auto_refund_after_logistics_back` | call | read? |  |
| POST | `/api/edith/after-sales/agree_auto_reject_audit` | call | read? |  |
| POST | `/api/edith/after-sales/ark_return_reasons` | call | read? |  |
| GET | `/api/edith/after-sales/assistant/assistant_strategy_detail/{param}` | call | read |  |
| POST | `/api/edith/after-sales/assistant/change` | call | read? |  |
| POST | `/api/edith/after-sales/assistant/create` | call | write? |  |
| POST | `/api/edith/after-sales/assistant/update` | call | write? |  |
| POST | `/api/edith/after-sales/audit_with_dialog/{param}` | call | read? |  |
| ? | `/api/edith/after-sales/audit/default-address/v1` | literal | read? |  |
| POST | `/api/edith/after-sales/available_returns_status/list` | call | read? |  |
| ? | `/api/edith/after-sales/batch/audit` | literal | read? |  |
| POST | `/api/edith/after-sales/batch/reception` | call | read? |  |
| POST | `/api/edith/after-sales/create_negotiate` | call | write? |  |
| ? | `/api/edith/after-sales/decrypt_user_info` | literal | read? |  |
| POST | `/api/edith/after-sales/delay/handle` | call | read? |  |
| ? | `/api/edith/after-sales/exchange/express` | literal | read? |  |
| ? | `/api/edith/after-sales/get_unshipped_aftersale/v1` | literal | read? |  |
| POST | `/api/edith/after-sales/gray_merchant/query` | call | read? | 见过 |
| POST | `/api/edith/after-sales/gray/config/get_by_scene_keys` | call | read? | 见过 |
| GET | `/api/edith/after-sales/home/banner` | call | read | 见过 |
| GET | `/api/edith/after-sales/home/popup` | call | read | 见过 |
| POST | `/api/edith/after-sales/logistic_back_refund` | call | read? |  |
| POST | `/api/edith/after-sales/logistic_intercept/create` | call | write? |  |
| POST | `/api/edith/after-sales/logistic_intercept/validate` | call | read? |  |
| GET | `/api/edith/after-sales/logistic-status-logs` | call | read |  |
| GET | `/api/edith/after-sales/merchant_data_abnormal_standard` | call | read | 见过 |
| GET | `/api/edith/after-sales/merchant_data_diagnosis` | call | read | 见过 |
| POST | `/api/edith/after-sales/one/click/reception` | call | read? |  |
| GET | `/api/edith/after-sales/query_negotiate_scene_template` | call | read |  |
| ? | `/api/edith/after-sales/receive_and_ship` | literal | read? |  |
| GET | `/api/edith/after-sales/reimbursement` | call | read |  |
| GET | `/api/edith/after-sales/reject-reasons/{param}` | call | read |  |
| GET | `/api/edith/after-sales/reject-reasons/{param}/v2` | call | read |  |
| POST | `/api/edith/after-sales/reject-warning-check` | call | read? |  |
| POST | `/api/edith/after-sales/return_seller_reject_guidance/list` | call | read? |  |
| POST | `/api/edith/after-sales/return/direct_refund` | call | read? |  |
| GET | `/api/edith/after-sales/returns_v3/{param}` | call | read |  |
| POST | `/api/edith/after-sales/returns/:returns_id/reception/delay` | call | read? |  |
| GET | `/api/edith/after-sales/returns/{param}/proof-photos/v1` | call | read |  |
| POST | `/api/edith/after-sales/returns/{param}/reception/reject_with_dialog` | call | read? |  |
| ? | `/api/edith/after-sales/returns/async-export/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/companies/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/export` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/return-reasons/v1` | literal | read? | 见过 |
| ? | `/api/edith/after-sales/returns/transfer` | literal | read? |  |
| GET | `/api/edith/after-sales/returns/v3` | call | read | 见过 |
| ? | `/api/edith/after-sales/seller_tags` | literal | read? |  |
| POST | `/api/edith/after-sales/seller/reject/recommend/solution` | call | read? |  |
| ? | `/api/edith/after-sales/sign_auto_receive` | literal | read? |  |
| POST | `/api/edith/after-sales/update_negotiate` | call | write? |  |
| POST | `/api/edith/ark/detail/seller_behavior_suggestion` | call | read? |  |
| POST | `/api/edith/ark/violation/check_grey_status` | call | read? |  |
| GET | `/api/edith/assistant/execute_summary` | call | read |  |
| GET | `/api/edith/assistant/query_assistant_strategy` | call | read |  |
| GET | `/api/edith/assistant/template` | call | read |  |
| ? | `/api/edith/business_data` | literal | read? |  |
| ? | `/api/edith/butterfly/data` | literal | read? | 见过 |
| ? | `/api/edith/compensation` | literal | read? |  |
| ? | `/api/edith/compensation/operators` | literal | read? |  |
| ? | `/api/edith/compensation/pre_check` | literal | read? |  |
| ? | `/api/edith/compensation/reasons` | literal | read? |  |
| ? | `/api/edith/compensation/reminder` | literal | read? |  |
| ? | `/api/edith/compensations` | literal | read? |  |
| ? | `/api/edith/data_center` | literal | read? |  |
| ? | `/api/edith/execeopenaftersale` | literal | read? |  |
| ? | `/api/edith/fast_refund/get_fast_refund` | literal | read? |  |
| ? | `/api/edith/fast_refund/set_fast_refund` | literal | write? |  |
| ? | `/api/edith/freight_insurance/switch` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/create_strategy` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/delete_strategy` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/get_strategy` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/page_strategy` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/search_sku` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/update_strategy` | literal | write? |  |
| GET | `/api/edith/fulfillment-data/carraige_insurance` | call | read |  |
| POST | `/api/edith/fulfillment-data/decrypt/apply_decrypt_quota` | call | write? |  |
| ? | `/api/edith/fulfillment-data/decrypt/page_decrypt_flow` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/decrypt/page_decrypt_withdraw_apply` | literal | write? |  |
| POST | `/api/edith/fulfillment-data/decrypt/querydelayrule` | call | read? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/get_seller_encourage_order_info` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/list_delivery_encourage_sku_info` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/set_sku_delivery_time` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/fake_one_compensate_four` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/fake_one_compensate_four/check` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/freight_insurance/get_activity_data` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/insurance/list` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/insurance/list_cancel_reason` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/premium` | literal | read? |  |
| ? | `/api/edith/fulfillment-info/authentic/batch` | literal | read? |  |
| ? | `/api/edith/fulfillment-info/search_seller_sku` | literal | read? |  |
| ? | `/api/edith/fulfillment-info/secure_purchase_status` | literal | read? |  |
| ? | `/api/edith/fulfillment/abnormal_order/query` | literal | read? |  |
| ? | `/api/edith/fulfillment/abnormal/overview` | literal | read? |  |
| ? | `/api/edith/fulfillment/change_order_price` | literal | read? |  |
| ? | `/api/edith/fulfillment/check_order_change_price_support` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/get_loading_detail` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/get_loading_page` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/remove_loading` | literal | write? |  |
| ? | `/api/edith/fulfillment/cross_broder/ship_loading` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/upload_loading` | literal | write? |  |
| ? | `/api/edith/fulfillment/delivery_address` | literal | read? |  |
| ? | `/api/edith/fulfillment/electron_bill/cancel_electron_bill` | literal | write? |  |
| ? | `/api/edith/fulfillment/electron_bill/print_electron_bill` | literal | read? |  |
| ? | `/api/edith/fulfillment/electron_bill/reprint_electron_bill` | literal | read? |  |
| ? | `/api/edith/fulfillment/file/start_async` | literal | read? |  |
| ? | `/api/edith/fulfillment/file/watch_async` | literal | read? |  |
| ? | `/api/edith/fulfillment/gray_seller_config` | literal | read? |  |
| ? | `/api/edith/fulfillment/mark/history` | literal | read? |  |
| ? | `/api/edith/fulfillment/merge_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/merge_online_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/merge/page` | literal | read? |  |
| ? | `/api/edith/fulfillment/online_express_company` | literal | read? |  |
| ? | `/api/edith/fulfillment/operation_log` | literal | read? |  |
| ? | `/api/edith/fulfillment/order_delivering_api` | literal | read? |  |
| ? | `/api/edith/fulfillment/order_unpack_delivering_api` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/add_manual_order` | literal | write? |  |
| ? | `/api/edith/fulfillment/order/allocate_express_delivering` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/count` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/delete_manual_order` | literal | write? |  |
| POST | `/api/edith/fulfillment/order/detail` | call | read? |  |
| ? | `/api/edith/fulfillment/order/mark` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/page` | literal | read? |  |
| POST | `/api/edith/fulfillment/order/parse_address` | call | read? |  |
| ? | `/api/edith/fulfillment/order/update_manual_order_receiver_address` | literal | write? |  |
| ? | `/api/edith/fulfillment/order/update_multi_express` | literal | write? |  |
| POST | `/api/edith/fulfillment/pre_check_before_delivery` | call | read? |  |
| ? | `/api/edith/fulfillment/seller_gray` | literal | read? |  |
| ? | `/api/edith/fulfillment/single_online_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/split_online_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/tool/file/start_export` | literal | read? |  |
| ? | `/api/edith/fulfillment/tool/file/watch_export` | literal | read? |  |
| POST | `/api/edith/fulfillment/update_address` | call | write? |  |
| ? | `/api/edith/fulfillment/work_order/merge_work_order` | literal | read? |  |
| ? | `/api/edith/fulfillment/work_order/split_work_order` | literal | read? |  |
| ? | `/api/edith/fulfillment/work_order/user_info_plaintext` | literal | read? |  |
| ? | `/api/edith/fulfillment/workorder/list` | literal | read? |  |
| ? | `/api/edith/fulfillment/workorder/mergeable_list` | literal | read? |  |
| ? | `/api/edith/fulfillment/workorder/work_order_ids` | literal | read? |  |
| POST | `/api/edith/governance/traction/batch_appeal` | call | write? |  |
| POST | `/api/edith/governance/traction/query_dutys` | call | read? |  |
| POST | `/api/edith/governance/traction/query_guidance` | call | read? |  |
| ? | `/api/edith/kv/common` | literal | read? |  |
| ? | `/api/edith/logistics_tool/cities` | literal | read? |  |
| ? | `/api/edith/logistics_tool/countries` | literal | read? |  |
| ? | `/api/edith/logistics_tool/plans` | literal | read? |  |
| ? | `/api/edith/logistics_tool/plans_v1` | literal | read? |  |
| ? | `/api/edith/logistics_tool/plans/detail` | literal | read? |  |
| ? | `/api/edith/logistics_tool/provinces` | literal | read? |  |
| ? | `/api/edith/logistics_tool/strategy/get` | literal | read? |  |
| ? | `/api/edith/logistics_tool/strategy/remove` | literal | write? |  |
| ? | `/api/edith/logistics_tool/strategy/upsert` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/create` | literal | write? |  |
| ? | `/api/edith/logistics_tool/template/get_list` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/get_one` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/update_v1` | literal | write? |  |
| ? | `/api/edith/logistics/abnormal/count` | literal | read? |  |
| ? | `/api/edith/logistics/abnormal/mark` | literal | read? |  |
| ? | `/api/edith/logistics/abnormal/query` | literal | read? |  |
| GET | `/api/edith/logistics/delivery_services/subscribed_cp_list` | call | read | 见过 |
| ? | `/api/edith/logistics/service/change/log/query` | literal | read? |  |
| ? | `/api/edith/logistics/service/fee/list/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/list/query/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/product/list/query` | literal | read? |  |
| ? | `/api/edith/logistics/service/quote/query/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/subscribe/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/subscribe/list/query/delivery` | literal | read? |  |
| ? | `/api/edith/merchant_tools/gray_seller_config` | literal | read? |  |
| ? | `/api/edith/micro_remittance/switch` | literal | write? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| ? | `/api/edith/order/predict_express_company` | literal | read? |  |
| ? | `/api/edith/package/logistics/companies` | literal | read? |  |
| ? | `/api/edith/pickup/order/cancel` | literal | write? |  |
| ? | `/api/edith/pickup/order/list` | literal | read? |  |
| ? | `/api/edith/product/seller_marketable_categories` | literal | read? |  |
| POST | `/api/edith/promiss/express/agree` | call | read? |  |
| POST | `/api/edith/promiss/express/detail` | call | read? |  |
| POST | `/api/edith/promiss/express/modify` | call | write? |  |
| POST | `/api/edith/promiss/express/reject` | call | read? |  |
| GET | `/api/edith/rule_text/carriage_insurance_for_after_sale_detail` | call | read |  |
| ? | `/api/edith/save_multi_express_v2` | literal | write? |  |
| ? | `/api/edith/seller_address_records` | literal | read? |  |
| ? | `/api/edith/seller_address_records/seller` | literal | read? |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| GET | `/api/edith/upload/web/permit` | call | read |  |
| ? | `/api/edith/v1/electronic_bill/account/info` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/address_subscribe_check` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/apply_multibrand_partner_subscription` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/delivery_branch` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/delivery_company` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/list/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/partner_subscribe` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/partner_subscribe/cancle` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_account_balance_list` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_applied_partner_list` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_customer_code_contact` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_customer_code_valid` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/send_verify_code` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/service/apply` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/service/cancel` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/service/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/template/config/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/template/cp/group` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/template/create` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/template/delete` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/template/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/template/update` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/verify_code` | literal | read? |  |
| ? | `/api/edith/work_order/delivery` | literal | read? |  |
| ? | `/api/edith/zone_info/list_mobile_country_zone_code` | literal | read? |  |
| ? | `/api/edith/zone_info/zones` | literal | read? |  |
| POST | `/api/rocking/tob/resource/plan/batch/get` | call | read? | 见过 |
| ? | `/ark/api/v1/assistant/change_status` | literal | read? |  |
| ? | `/ark/api/v1/assistant/execute_record` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/api/v1/package/arbitration` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal/excel` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal/excel/watch` | literal | read? |  |
| ? | `/ark/api/v1/package/order-package/page` | literal | read? |  |
| ? | `/ark/api/v1/package/page/export` | literal | read? |  |
| ? | `/ark/api/v1/package/page/export/task_status` | literal | read? |  |
| ? | `/ark/api/v1/package/page/get_all` | literal | read? |  |
| ? | `/ark/api/v1/package/seller/v3` | literal | read? |  |
| ? | `/ark/api/v1/package/tracking` | literal | read? |  |
| ? | `/ark/api/v1/zone/provinces` | literal | read? |  |
| ? | `/ark/authorization` | literal | read? |  |
| ? | `/edith/api/seller` | literal | read? |  |
| ? | `/edith/api/seller/agreement/sealrecord` | literal | read? |  |
| ? | `/edith/api/seller/agreement/template` | literal | read? |  |

## app-merchant-ticket（投诉纠纷（客服工单））

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/cs/v3/inquiry/question` | literal | read? |  |
| ? | `/api/edith/case/msg` | literal | read? |  |
| ? | `/api/edith/cs/app/business/lines/query` | literal | read? |  |
| ? | `/api/edith/cs/app/ticket/create` | literal | write? |  |
| ? | `/api/edith/cs/app/ticket/template/list` | literal | read? |  |
| GET | `/api/edith/cs/businessline/list` | call | read |  |
| ? | `/api/edith/cs/task/status` | literal | read? |  |
| ? | `/api/edith/cs/task/types` | literal | read? |  |
| POST | `/api/edith/cs/ticket/create` | call | write? |  |
| ? | `/api/edith/cs/ticket/detail` | literal | read? |  |
| POST | `/api/edith/cs/ticket/exec` | call | read? |  |
| ? | `/api/edith/cs/ticket/issues` | literal | read? | 见过 |
| ? | `/api/edith/cs/ticket/list/seller` | literal | read? | 见过 |
| ? | `/api/edith/cs/ticket/message/create` | literal | write? |  |
| ? | `/api/edith/cs/ticket/node/finish` | literal | read? |  |
| ? | `/api/edith/cs/ticket/seller/stages` | literal | read? |  |
| GET | `/api/edith/cs/ticket/template` | call | read |  |
| GET | `/api/edith/cs/ticket/templates` | call | read |  |
| ? | `/api/edith/cs/ticket/tickettemplates` | literal | read? |  |
| ? | `/api/edith/entrypoint` | literal | read? |  |
| ? | `/api/edith/entrypoint/accounttype` | literal | read? |  |
| ? | `/api/edith/entrypoint/bizline` | literal | read? |  |
| ? | `/api/edith/entrypoint/entrytags` | literal | read? |  |
| ? | `/api/edith/entrypoint/query` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes/detail` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes/detail/v1` | literal | read? |  |
| ? | `/api/edith/entrypoint/serviceagent` | literal | read? |  |
| ? | `/api/edith/entrypoint/serviceagent/detail` | literal | read? |  |
| ? | `/api/edith/entrypoint/sys` | literal | read? |  |
| ? | `/api/edith/entrypoint/system/detail` | literal | read? |  |
| ? | `/api/edith/mojito/group/list` | literal | read? |  |
| ? | `/api/edith/mojito/group/users` | literal | read? |  |
| POST | `/api/edith/package/logistics/companies` | call | read? |  |
| POST | `/api/edith/ticket_appeal_extra_info` | call | read? |  |
| ? | `/api/edith/ticket_center/tab_texts` | literal | read? | 见过 |
| POST | `/api/edith/ticket/appeal_info` | call | read? |  |
| GET | `/api/edith/upload/web/permit` | call | read |  |
| ? | `/api/v1/jingwei/category` | literal | read? |  |
| ? | `/api/v1/ticket/arbitration/number` | literal | read? |  |
| ? | `/api/v1/ticket/merchant/list` | literal | read? |  |
| ? | `/api/v1/ticket/merchant/list/case` | literal | read? |  |
| ? | `/api/v1/ticket/persissions` | literal | read? |  |
| ? | `/api/v1/ticket/queryFieldsByIssue` | literal | read? |  |
| ? | `/api/v1/ticket/queryIssuesByTemplateNo` | literal | read? |  |
| ? | `/api/v1/ticket/userstatus/list` | literal | read? |  |
| ? | `/api/v1/user/login` | literal | write? |  |
| ? | `/api/v1/user/logout` | literal | write? |  |
| ? | `/app_api/edith/cs/businessline/list` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/create` | literal | write? |  |
| ? | `/app_api/edith/cs/ticket/detail` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/detailnfo` | literal | read? |  |
| POST | `/app_api/edith/cs/ticket/exec` | call | read? |  |
| ? | `/app_api/edith/cs/ticket/message/create` | literal | write? |  |
| ? | `/app_api/edith/cs/ticket/node/finish` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/seller/stages` | literal | read? |  |
| ? | `/app_api/edith/issue/block/check` | literal | read? |  |
| ? | `/app_api/edith/message/create` | literal | write? |  |
| GET | `/app_api/edith/order/express_list` | call | read |  |
| ? | `/app_api/edith/redapp/arbitration/package/processed` | literal | read? |  |
| ? | `/app_api/edith/redapp/arbitration/packages/allowed` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/generate_redirect_link` | literal | write? |  |
| ? | `/app_api/edith/redapp/cs/ticket/close/force` | literal | write? |  |
| ? | `/app_api/edith/redapp/cs/ticket/detail/v2` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/ticket/progress/detail` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/ticket/progress/list` | literal | read? |  |
| ? | `/app_api/edith/redapp/ticket/multi/precheck` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/feedback` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/progress/detail` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/progress/list` | literal | read? |  |
| POST | `/app_api/edith/ticket_appeal_extra_info` | call | read? |  |
| POST | `/app_api/edith/ticket/appeal_info` | call | read? |  |
| ? | `/app_api/edith/ticket/list` | literal | read? |  |
| ? | `/app_api/edith/ticket/reddot` | literal | read? |  |
| ? | `/app_api/edith/ticket/urge` | literal | read? |  |
| ? | `/app_api/edith/v1/ticket/tickettemplates` | literal | read? |  |
| ? | `/app_api/edith/v1/translate` | literal | read? |  |
| POST | `/web_api/edith/cs/ticket/financial/apply` | call | write? |  |
| GET | `/web_api/edith/cs/ticket/financial/original_records` | call | read |  |
| GET | `/web_api/edith/cs/ticket/tickettemplates/ticketemplateno` | call | read |  |
| GET | `/web_api/edith/encrypt` | call | read |  |
| GET | `/web_api/edith/flowcenter/flow/optional` | call | read |  |
| GET | `/web_api/edith/get_sensitive_info_v2` | call | read |  |
| GET | `/web_api/edith/package/{param}/snapshot` | call | read |  |
| GET | `/web_api/edith/ticket/appeal/info` | call | read |  |
| POST | `/web_api/edith/ticket/appeal/submit` | call | write? |  |
| POST | `/web_api/edith/ticket/governanceduty/getinfo` | call | read? |  |
| POST | `/web_api/edith/ticket/governanceduty/gettagconfig` | call | read? |  |
| POST | `/web_api/edith/ticket/governanceduty/submit` | call | write? |  |
| POST | `/web_api/edith/v1/translate` | call | read? |  |

## ark-app-merchant（货款资金/国补订单结算）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/cas/clearSsoCookie` | literal | read? |  |
| ? | `/api/cs/v3/inquiry/question` | literal | read? |  |
| ? | `/api/edith/case/msg` | literal | read? |  |
| ? | `/api/edith/cs/app/business/lines/query` | literal | read? |  |
| ? | `/api/edith/cs/app/ticket/create` | literal | write? |  |
| ? | `/api/edith/cs/app/ticket/template/list` | literal | read? |  |
| GET | `/api/edith/cs/businessline/list` | call | read |  |
| ? | `/api/edith/cs/task/status` | literal | read? |  |
| ? | `/api/edith/cs/task/types` | literal | read? |  |
| POST | `/api/edith/cs/ticket/create` | call | write? |  |
| ? | `/api/edith/cs/ticket/detail` | literal | read? |  |
| POST | `/api/edith/cs/ticket/exec` | call | read? |  |
| ? | `/api/edith/cs/ticket/issues` | literal | read? |  |
| ? | `/api/edith/cs/ticket/list/seller` | literal | read? |  |
| ? | `/api/edith/cs/ticket/message/create` | literal | write? |  |
| ? | `/api/edith/cs/ticket/node/finish` | literal | read? |  |
| ? | `/api/edith/cs/ticket/seller/stages` | literal | read? |  |
| GET | `/api/edith/cs/ticket/template` | call | read |  |
| GET | `/api/edith/cs/ticket/templates` | call | read |  |
| ? | `/api/edith/cs/ticket/tickettemplates` | literal | read? |  |
| ? | `/api/edith/entrypoint` | literal | read? |  |
| ? | `/api/edith/entrypoint/accounttype` | literal | read? |  |
| ? | `/api/edith/entrypoint/bizline` | literal | read? |  |
| ? | `/api/edith/entrypoint/entrytags` | literal | read? |  |
| ? | `/api/edith/entrypoint/query` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes/detail` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes/detail/v1` | literal | read? |  |
| ? | `/api/edith/entrypoint/serviceagent` | literal | read? |  |
| ? | `/api/edith/entrypoint/serviceagent/detail` | literal | read? |  |
| ? | `/api/edith/entrypoint/sys` | literal | read? |  |
| ? | `/api/edith/entrypoint/system/detail` | literal | read? |  |
| ? | `/api/edith/finance/regist/account/alipay/submit` | literal | write? |  |
| ? | `/api/edith/finance/regist/account/wechat/submit` | literal | write? |  |
| ? | `/api/edith/finance/regist/alipay/apply` | literal | write? |  |
| ? | `/api/edith/finance/regist/alipay/info` | literal | read? |  |
| ? | `/api/edith/finance/regist/alipay/save` | literal | write? |  |
| ? | `/api/edith/finance/regist/alipay/submit` | literal | write? |  |
| ? | `/api/edith/finance/regist/categories` | literal | read? |  |
| ? | `/api/edith/finance/regist/condition` | literal | read? |  |
| ? | `/api/edith/finance/regist/queryareas` | literal | read? |  |
| ? | `/api/edith/finance/regist/querybankbranches` | literal | read? |  |
| ? | `/api/edith/finance/regist/querybanks` | literal | read? |  |
| ? | `/api/edith/finance/regist/revoke` | literal | read? |  |
| ? | `/api/edith/finance/regist/wechat/agreement` | literal | read? |  |
| ? | `/api/edith/finance/regist/wechat/apply` | literal | write? |  |
| ? | `/api/edith/finance/regist/wechat/info` | literal | read? |  |
| ? | `/api/edith/finance/regist/wechat/save` | literal | write? |  |
| ? | `/api/edith/finance/regist/wechat/signstatus` | literal | read? |  |
| ? | `/api/edith/finance/regist/wechat/submit` | literal | write? |  |
| ? | `/api/edith/finance/verification/checkphonecode` | literal | read? |  |
| ? | `/api/edith/finance/verification/sendphonecode` | literal | read? |  |
| ? | `/api/edith/governance/traction/query_seller_margin_detail` | literal | read? |  |
| ? | `/api/edith/mojito/group/list` | literal | read? |  |
| ? | `/api/edith/mojito/group/users` | literal | read? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| POST | `/api/edith/package/logistics/companies` | call | read? |  |
| ? | `/api/edith/regist/alipay/config` | literal | read? |  |
| ? | `/api/edith/regist/getredirectlink` | literal | read? |  |
| ? | `/api/edith/regist/pay/status` | literal | read? |  |
| ? | `/api/edith/regist/wechat/config` | literal | read? |  |
| ? | `/api/edith/regist/wechat/openpayafteruse` | literal | read? |  |
| ? | `/api/edith/regist/wechat/payafteruse/update` | literal | write? |  |
| ? | `/api/edith/register/sign` | literal | write? |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| POST | `/api/edith/ticket_appeal_extra_info` | call | read? |  |
| ? | `/api/edith/ticket_center/tab_texts` | literal | read? |  |
| POST | `/api/edith/ticket/appeal_info` | call | read? |  |
| GET | `/api/edith/upload/web/permit` | call | read |  |
| ? | `/api/finance/account/invoice/return/queryReturnApplyInfo` | literal | read? |  |
| ? | `/api/finance/account/invoice/return/returnInvoice` | literal | read? |  |
| ? | `/api/gongming/check_before_ecommerce_rebate_recharge` | literal | write? |  |
| ? | `/api/gongming/ecommerce_rebate_recharge` | literal | write? |  |
| ? | `/api/gongming/query_ecommerce_payment_recharge_entity` | literal | write? |  |
| ? | `/api/gongming/query_ecommerce_rebate_balance` | literal | read? |  |
| ? | `/api/suez` | literal | read? |  |
| ? | `/api/suez/common/createTask` | literal | write? |  |
| ? | `/api/suez/common/export/getDownloadUrl` | literal | read? |  |
| ? | `/api/suez/common/export/page` | literal | read? |  |
| ? | `/api/suez/common/getTaskDetail` | literal | read? |  |
| ? | `/api/suez/common/isSellerDomestic` | literal | read? |  |
| ? | `/api/suez/common/queryAreas` | literal | read? |  |
| ? | `/api/suez/common/queryBankBranches` | literal | read? |  |
| ? | `/api/suez/common/queryBanks` | literal | read? |  |
| ? | `/api/suez/common/upload/temppermit` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/bindBankAccount` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/erqingSwtichInfo` | literal | read? | 见过 |
| ? | `/api/suez/finance/accountforweb/getBindStatus` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/getBindStatusInfo` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/getWechatRegistRedirectPath` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/getWithdrawInfoForAliWechat` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/isBindBankCard` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/otherSettle/preQuery` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/otherSettleApply` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/otherSettleProveFile/template/download` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/pageQueryLocalLifeAccount` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/queryAbroadBankAccount` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/queryStoreInfo` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/resendBindMsgCode` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/subimtAbroadBankAccount` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/unBindCard` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/verifyBindInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/order/web/batchConfirmInvoice` | literal | write? |  |
| ? | `/api/suez/finance/invoice/order/web/confirmInvoice` | literal | write? |  |
| ? | `/api/suez/finance/invoice/order/web/exportWaitInvoiceRecords` | literal | read? |  |
| ? | `/api/suez/finance/invoice/order/web/queryDoneInvoiceRecords` | literal | read? |  |
| ? | `/api/suez/finance/invoice/order/web/queryInvoiceRecordDetail` | literal | read? |  |
| ? | `/api/suez/finance/invoice/order/web/queryWaitCancelInvoiceRecords` | literal | write? |  |
| ? | `/api/suez/finance/invoice/order/web/queryWaitInvoiceRecords` | literal | read? |  |
| ? | `/api/suez/finance/invoice/order/web/reverseInvoice` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/applyInvoice` | literal | write? |  |
| ? | `/api/suez/finance/invoice/web/queryBackfillTaxInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryInvoiceDetail` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryInvoicePool` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryInvoiceSellerApplyList` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryInvoiceSubject` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryInvoiceTaxInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryTaxableServiceList` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryTaxInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/addExpress` | literal | write? |  |
| ? | `/api/suez/finance/invoice/web/receipt/apply` | literal | write? |  |
| ? | `/api/suez/finance/invoice/web/receipt/base` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/check` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/detail` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/expire` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/list` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/revoke` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/submit` | literal | write? |  |
| ? | `/api/suez/finance/invoice/web/resendEmail` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/saveTaxInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/searchExpressCompany` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/updateInvoiceInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/updateRecipientsInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/validateApplyInvoice` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/account/alipay/submit` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/account/wechat/submit` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/alipay/apply` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/alipay/info` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/alipay/save` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/alipay/submit` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/categories` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/condition` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/queryAreas` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/queryBankBranches` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/queryBanks` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/revoke` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/wechat/agreement` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/wechat/apply` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/wechat/info` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/wechat/save` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/wechat/signStatus` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/wechat/submit` | literal | write? |  |
| ? | `/api/suez/finance/tosettle/order/export` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice/ark/settle/expense/listExpenseBaseBizType` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice/ark/settle/export/getDownloadUrl` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice/ark/settle/export/page` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice/ark/tosettle/account` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice/ark/tosettle/order/page` | literal | read? |  |
| ? | `/api/suez/web/verification/checkPhoneCode` | literal | read? |  |
| ? | `/api/suez/web/verification/sendPhoneCode` | literal | read? |  |
| ? | `/api/v1/jingwei/category` | literal | read? |  |
| ? | `/api/v1/ticket/arbitration/number` | literal | read? |  |
| ? | `/api/v1/ticket/merchant/list` | literal | read? |  |
| ? | `/api/v1/ticket/merchant/list/case` | literal | read? |  |
| ? | `/api/v1/ticket/persissions` | literal | read? |  |
| ? | `/api/v1/ticket/queryFieldsByIssue` | literal | read? |  |
| ? | `/api/v1/ticket/queryIssuesByTemplateNo` | literal | read? |  |
| ? | `/api/v1/ticket/userstatus/list` | literal | read? |  |
| ? | `/api/v1/user/login` | literal | write? |  |
| ? | `/api/v1/user/logout` | literal | write? |  |
| ? | `/app_api/edith/cs/businessline/list` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/create` | literal | write? |  |
| ? | `/app_api/edith/cs/ticket/detail` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/detailnfo` | literal | read? |  |
| POST | `/app_api/edith/cs/ticket/exec` | call | read? |  |
| ? | `/app_api/edith/cs/ticket/message/create` | literal | write? |  |
| ? | `/app_api/edith/cs/ticket/node/finish` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/seller/stages` | literal | read? |  |
| ? | `/app_api/edith/issue/block/check` | literal | read? |  |
| ? | `/app_api/edith/message/create` | literal | write? |  |
| GET | `/app_api/edith/order/express_list` | call | read |  |
| ? | `/app_api/edith/redapp/arbitration/package/processed` | literal | read? |  |
| ? | `/app_api/edith/redapp/arbitration/packages/allowed` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/generate_redirect_link` | literal | write? |  |
| ? | `/app_api/edith/redapp/cs/ticket/close/force` | literal | write? |  |
| ? | `/app_api/edith/redapp/cs/ticket/detail/v2` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/ticket/progress/detail` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/ticket/progress/list` | literal | read? |  |
| ? | `/app_api/edith/redapp/ticket/multi/precheck` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/feedback` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/progress/detail` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/progress/list` | literal | read? |  |
| POST | `/app_api/edith/ticket_appeal_extra_info` | call | read? |  |
| POST | `/app_api/edith/ticket/appeal_info` | call | read? |  |
| ? | `/app_api/edith/ticket/list` | literal | read? |  |
| ? | `/app_api/edith/ticket/reddot` | literal | read? |  |
| ? | `/app_api/edith/ticket/urge` | literal | read? |  |
| ? | `/app_api/edith/v1/ticket/tickettemplates` | literal | read? |  |
| ? | `/app_api/edith/v1/translate` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/finance` | literal | read? |  |
| ? | `/ark/finance/merchant/chargeCenter` | literal | read? |  |
| ? | `/ark/finance/settle` | literal | read? |  |
| ? | `/ark/finance/settlePeriod` | literal | read? |  |
| ? | `/ark/finance/sub` | literal | read? |  |
| ? | `/ark/finance/sub/settle` | literal | read? |  |
| ? | `/ark/settle/expense/export` | literal | read? |  |
| ? | `/ark/settle/expense/page` | literal | read? |  |
| ? | `/ark/settle/goods/export` | literal | read? |  |
| ? | `/ark/settle/order/detail` | literal | read? |  |
| ? | `/ark/settle/order/export` | literal | read? |  |
| ? | `/ark/settle/order/page` | literal | read? |  |
| ? | `/edith/api/seller/common/query_hit_gray` | literal | read? | 见过 |
| POST | `/web_api/edith/cs/ticket/financial/apply` | call | write? |  |
| GET | `/web_api/edith/cs/ticket/financial/original_records` | call | read |  |
| GET | `/web_api/edith/cs/ticket/tickettemplates/ticketemplateno` | call | read |  |
| GET | `/web_api/edith/encrypt` | call | read |  |
| GET | `/web_api/edith/flowcenter/flow/optional` | call | read |  |
| GET | `/web_api/edith/get_sensitive_info_v2` | call | read |  |
| GET | `/web_api/edith/package/{param}/snapshot` | call | read |  |
| GET | `/web_api/edith/ticket/appeal/info` | call | read |  |
| POST | `/web_api/edith/ticket/appeal/submit` | call | write? |  |
| POST | `/web_api/edith/ticket/governanceduty/getinfo` | call | read? |  |
| POST | `/web_api/edith/ticket/governanceduty/gettagconfig` | call | read? |  |
| POST | `/web_api/edith/ticket/governanceduty/submit` | call | write? |  |
| POST | `/web_api/edith/v1/translate` | call | read? |  |

## biz-finance（保证金/结算账单）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/cas/clearSsoCookie` | literal | read? |  |
| ? | `/api/edith/cs/task/status` | literal | read? |  |
| ? | `/api/edith/cs/task/types` | literal | read? |  |
| ? | `/api/edith/cs/ticket/issues` | literal | read? |  |
| ? | `/api/edith/cs/ticket/list/seller` | literal | read? |  |
| ? | `/api/edith/finance/regist/account/alipay/submit` | literal | write? |  |
| ? | `/api/edith/finance/regist/account/wechat/submit` | literal | write? |  |
| ? | `/api/edith/finance/regist/alipay/apply` | literal | write? |  |
| ? | `/api/edith/finance/regist/alipay/info` | literal | read? |  |
| ? | `/api/edith/finance/regist/alipay/save` | literal | write? |  |
| ? | `/api/edith/finance/regist/alipay/submit` | literal | write? |  |
| ? | `/api/edith/finance/regist/categories` | literal | read? |  |
| ? | `/api/edith/finance/regist/condition` | literal | read? |  |
| ? | `/api/edith/finance/regist/queryareas` | literal | read? |  |
| ? | `/api/edith/finance/regist/querybankbranches` | literal | read? |  |
| ? | `/api/edith/finance/regist/querybanks` | literal | read? |  |
| ? | `/api/edith/finance/regist/revoke` | literal | read? |  |
| ? | `/api/edith/finance/regist/wechat/agreement` | literal | read? |  |
| ? | `/api/edith/finance/regist/wechat/apply` | literal | write? |  |
| ? | `/api/edith/finance/regist/wechat/info` | literal | read? |  |
| ? | `/api/edith/finance/regist/wechat/save` | literal | write? |  |
| ? | `/api/edith/finance/regist/wechat/signstatus` | literal | read? |  |
| ? | `/api/edith/finance/regist/wechat/submit` | literal | write? |  |
| ? | `/api/edith/finance/verification/checkphonecode` | literal | read? |  |
| ? | `/api/edith/finance/verification/sendphonecode` | literal | read? |  |
| ? | `/api/edith/governance/traction/query_seller_margin_detail` | literal | read? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| ? | `/api/edith/regist/alipay/config` | literal | read? |  |
| ? | `/api/edith/regist/getredirectlink` | literal | read? |  |
| ? | `/api/edith/regist/pay/status` | literal | read? |  |
| ? | `/api/edith/regist/wechat/config` | literal | read? |  |
| ? | `/api/edith/regist/wechat/openpayafteruse` | literal | read? |  |
| ? | `/api/edith/regist/wechat/payafteruse/update` | literal | write? |  |
| ? | `/api/edith/register/sign` | literal | write? |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| ? | `/api/edith/settlebill` | literal | read? |  |
| ? | `/api/edith/ticket_center/tab_texts` | literal | read? |  |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/edith/vendor/settlebill` | literal | read? |  |
| ? | `/api/finance/account/invoice/return/queryReturnApplyInfo` | literal | read? |  |
| ? | `/api/finance/account/invoice/return/returnInvoice` | literal | read? |  |
| ? | `/api/suez` | literal | read? |  |
| ? | `/api/suez/common/createTask` | literal | write? |  |
| ? | `/api/suez/common/export/getDownloadUrl` | literal | read? |  |
| ? | `/api/suez/common/export/page` | literal | read? |  |
| ? | `/api/suez/common/getTaskDetail` | literal | read? |  |
| ? | `/api/suez/common/isSellerDomestic` | literal | read? |  |
| ? | `/api/suez/common/queryAreas` | literal | read? |  |
| ? | `/api/suez/common/queryBankBranches` | literal | read? |  |
| ? | `/api/suez/common/queryBanks` | literal | read? |  |
| ? | `/api/suez/common/upload/temppermit` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/bindBankAccount` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/erqingSwtichInfo` | literal | read? | 见过 |
| ? | `/api/suez/finance/accountforweb/getBindStatus` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/getBindStatusInfo` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/getWechatRegistRedirectPath` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/getWithdrawInfoForAliWechat` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/isBindBankCard` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/otherSettle/preQuery` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/otherSettleApply` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/otherSettleProveFile/template/download` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/pageQueryLocalLifeAccount` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/queryAbroadBankAccount` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/queryStoreInfo` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/resendBindMsgCode` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/subimtAbroadBankAccount` | literal | read? |  |
| ? | `/api/suez/finance/accountforweb/unBindCard` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/verifyBindInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/order/web/batchConfirmInvoice` | literal | write? |  |
| ? | `/api/suez/finance/invoice/order/web/confirmInvoice` | literal | write? |  |
| ? | `/api/suez/finance/invoice/order/web/exportWaitInvoiceRecords` | literal | read? |  |
| ? | `/api/suez/finance/invoice/order/web/queryDoneInvoiceRecords` | literal | read? |  |
| ? | `/api/suez/finance/invoice/order/web/queryInvoiceRecordDetail` | literal | read? |  |
| ? | `/api/suez/finance/invoice/order/web/queryInvoiceRecords` | literal | read? |  |
| ? | `/api/suez/finance/invoice/order/web/queryWaitCancelInvoiceRecords` | literal | write? |  |
| ? | `/api/suez/finance/invoice/order/web/queryWaitInvoiceRecords` | literal | read? |  |
| ? | `/api/suez/finance/invoice/order/web/reverseInvoice` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/applyInvoice` | literal | write? |  |
| ? | `/api/suez/finance/invoice/web/getInvoiceCategoryOptions` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryBackfillTaxInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryInvoiceDetail` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryInvoicePool` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryInvoiceSellerApplyList` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryInvoiceSubject` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryInvoiceTaxInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryTaxableServiceList` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/queryTaxInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/addExpress` | literal | write? |  |
| ? | `/api/suez/finance/invoice/web/receipt/apply` | literal | write? |  |
| ? | `/api/suez/finance/invoice/web/receipt/base` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/check` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/detail` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/expire` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/list` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/revoke` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/receipt/submit` | literal | write? |  |
| ? | `/api/suez/finance/invoice/web/resendEmail` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/saveTaxInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/searchExpressCompany` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/updateInvoiceInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/updateRecipientsInfo` | literal | read? |  |
| ? | `/api/suez/finance/invoice/web/validateApplyInvoice` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/account/alipay/submit` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/account/wechat/submit` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/alipay/apply` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/alipay/info` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/alipay/save` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/alipay/submit` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/categories` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/condition` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/queryAreas` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/queryBankBranches` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/queryBanks` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/revoke` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/wechat/agreement` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/wechat/apply` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/wechat/info` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/wechat/save` | literal | write? |  |
| ? | `/api/suez/finance/regist/web/wechat/signStatus` | literal | read? |  |
| ? | `/api/suez/finance/regist/web/wechat/submit` | literal | write? |  |
| ? | `/api/suez/finance/tosettle/order/export` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice/ark/settle/expense/listExpenseBaseBizType` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice/ark/settle/export/getDownloadUrl` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice/ark/settle/export/page` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice/ark/tosettle/account` | literal | read? |  |
| ? | `/api/suez/sellerstatementservice/ark/tosettle/order/page` | literal | read? |  |
| ? | `/api/suez/web/verification/checkPhoneCode` | literal | read? |  |
| ? | `/api/suez/web/verification/sendPhoneCode` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/finance/merchant/chargeCenter` | literal | read? |  |
| ? | `/ark/finance/sub/settle` | literal | read? |  |
| ? | `/ark/settle/expense/export` | literal | read? |  |
| ? | `/ark/settle/expense/page` | literal | read? |  |
| ? | `/ark/settle/goods/export` | literal | read? |  |
| ? | `/ark/settle/order/detail` | literal | read? |  |
| ? | `/ark/settle/order/export` | literal | read? |  |
| ? | `/ark/settle/order/page` | literal | read? |  |

## ark-app-item（评价管理）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/comment/get_negative_review_top10_items` | literal | read? |  |
| ? | `/api/ark/chaos/comment/get_review_summary` | literal | read? |  |
| ? | `/api/ark/chaos/comment/get_review_trend` | literal | read? |  |
| ? | `/api/ark/poros/rnft/identity-verification/chain-identities` | literal | read? |  |
| ? | `/api/ark/poros/rnft/identity-verification/chain-identities/self` | literal | read? |  |
| ? | `/api/ark/poros/rnft/identity-verification/qr-code` | literal | read? |  |
| ? | `/api/ark/poros/rnft/permissions/categories` | literal | read? |  |
| ? | `/api/ark/poros/rnft/permissions/sellers/self` | literal | read? |  |
| ? | `/api/ark/poros/rnft/series` | literal | read? |  |
| ? | `/api/cs/v3/inquiry/question` | literal | read? |  |
| ? | `/api/edith/business_data/data/offline_overview` | literal | read? |  |
| ? | `/api/edith/business_data/data/offline_trend` | literal | read? |  |
| ? | `/api/edith/business_data/metric_dictionary/batchsearch` | literal | read? |  |
| ? | `/api/edith/business-strategy` | literal | read? |  |
| ? | `/api/edith/business-strategy/confirm` | literal | write? |  |
| ? | `/api/edith/business-strategy/stage-info` | literal | read? |  |
| ? | `/api/edith/butterfly/data` | literal | read? | 见过 |
| ? | `/api/edith/case/msg` | literal | read? |  |
| ? | `/api/edith/category/cascader_find_category` | literal | read? | 见过 |
| ? | `/api/edith/coupon/o2o/templates` | literal | read? |  |
| ? | `/api/edith/cs/app/business/lines/query` | literal | read? |  |
| ? | `/api/edith/cs/app/ticket/create` | literal | write? |  |
| ? | `/api/edith/cs/app/ticket/template/list` | literal | read? |  |
| ? | `/api/edith/cs/businessline/list` | literal | read? |  |
| ? | `/api/edith/cs/knowledge/related/list` | literal | read? |  |
| ? | `/api/edith/cs/ticket/create` | literal | write? |  |
| ? | `/api/edith/cs/ticket/detail` | literal | read? |  |
| ? | `/api/edith/cs/ticket/list/seller` | literal | read? |  |
| ? | `/api/edith/cs/ticket/message/create` | literal | write? |  |
| ? | `/api/edith/cs/ticket/node/finish` | literal | read? |  |
| ? | `/api/edith/cs/ticket/seller/stages` | literal | read? |  |
| ? | `/api/edith/cs/ticket/template` | literal | read? |  |
| ? | `/api/edith/cs/ticket/templates` | literal | read? |  |
| ? | `/api/edith/cs/ticket/tickettemplates` | literal | read? |  |
| ? | `/api/edith/entrypoint` | literal | read? |  |
| ? | `/api/edith/entrypoint/accounttype` | literal | read? |  |
| ? | `/api/edith/entrypoint/bizline` | literal | read? |  |
| ? | `/api/edith/entrypoint/entrytags` | literal | read? |  |
| ? | `/api/edith/entrypoint/query` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes/detail` | literal | read? |  |
| ? | `/api/edith/entrypoint/scenes/detail/v1` | literal | read? |  |
| ? | `/api/edith/entrypoint/serviceagent` | literal | read? |  |
| ? | `/api/edith/entrypoint/serviceagent/detail` | literal | read? |  |
| ? | `/api/edith/entrypoint/sys` | literal | read? |  |
| ? | `/api/edith/entrypoint/system/detail` | literal | read? |  |
| ? | `/api/edith/faq/search` | literal | read? |  |
| ? | `/api/edith/fulfillment/item/support_no_logistics` | literal | read? |  |
| ? | `/api/edith/get_playback` | literal | read? |  |
| ? | `/api/edith/itemopportunity/batch_relate` | literal | read? |  |
| ? | `/api/edith/itemopportunity/can_relate_item` | literal | read? |  |
| ? | `/api/edith/itemopportunity/detail` | literal | read? |  |
| ? | `/api/edith/itemopportunity/favorite` | literal | read? |  |
| ? | `/api/edith/itemopportunity/list` | literal | read? | 见过 |
| ? | `/api/edith/itemopportunity/registered/listv2` | literal | read? |  |
| ? | `/api/edith/itemopportunity/seller_overview` | literal | read? | 见过 |
| ? | `/api/edith/itemopportunity/unfavorite` | literal | read? |  |
| ? | `/api/edith/knowledge/quote_cnt/add` | literal | write? |  |
| ? | `/api/edith/logisticsplan/adress` | literal | read? |  |
| ? | `/api/edith/long_task/task/detail` | literal | read? |  |
| ? | `/api/edith/long_task/task/submit` | literal | write? |  |
| ? | `/api/edith/mojito/group/list` | literal | read? |  |
| ? | `/api/edith/mojito/group/users` | literal | read? |  |
| ? | `/api/edith/product/adjust_sku_stock` | literal | read? |  |
| ? | `/api/edith/product/batch_clear_sku_stock` | literal | read? |  |
| ? | `/api/edith/product/batch_create_item` | literal | write? |  |
| ? | `/api/edith/product/batch_create_purchase_limit` | literal | write? |  |
| ? | `/api/edith/product/batch_create_purchase_limit_with_file` | literal | write? |  |
| ? | `/api/edith/product/batch_modify_item_by_file` | literal | write? |  |
| ? | `/api/edith/product/batch_update_item` | literal | write? |  |
| ? | `/api/edith/product/batch_update_item_brand` | literal | write? |  |
| ? | `/api/edith/product/batch_update_purchase_limit` | literal | write? |  |
| ? | `/api/edith/product/batch_update_sku_price_by_file` | literal | write? |  |
| ? | `/api/edith/product/batch_update_stock` | literal | write? |  |
| ? | `/api/edith/product/brand_appeal` | literal | write? |  |
| ? | `/api/edith/product/calc_union_price` | literal | read? |  |
| ? | `/api/edith/product/category_appeal_v3` | literal | write? |  |
| ? | `/api/edith/product/check_category_marketable` | literal | read? |  |
| ? | `/api/edith/product/check_duplicated_item_by_name` | literal | read? |  |
| ? | `/api/edith/product/check_forbidden_keyword` | literal | read? |  |
| ? | `/api/edith/product/check_freeze` | literal | read? | 见过 |
| ? | `/api/edith/product/check_image_size_category_info` | literal | read? |  |
| ? | `/api/edith/product/check_main_image` | literal | read? |  |
| ? | `/api/edith/product/common/get_category_audit_result` | literal | read? |  |
| ? | `/api/edith/product/common/get_standard_attr_group` | literal | read? |  |
| ? | `/api/edith/product/create_product_drafts` | literal | write? |  |
| ? | `/api/edith/product/create_product_template` | literal | write? |  |
| ? | `/api/edith/product/delete_product_template` | literal | write? |  |
| ? | `/api/edith/product/export_products` | literal | read? |  |
| ? | `/api/edith/product/export_stock_details` | literal | read? |  |
| ? | `/api/edith/product/export_stock_log` | literal | read? |  |
| ? | `/api/edith/product/find_product_category_v2` | literal | read? |  |
| ? | `/api/edith/product/get_brand_audit_info` | literal | read? |  |
| ? | `/api/edith/product/get_calculate_brand` | literal | read? |  |
| ? | `/api/edith/product/get_category_property` | literal | read? |  |
| ? | `/api/edith/product/get_channel_item_by_item_ids` | literal | read? |  |
| ? | `/api/edith/product/get_common_config` | literal | read? | 见过 |
| ? | `/api/edith/product/get_delivery_time_rule` | literal | read? | 见过 |
| ? | `/api/edith/product/get_deposit_presale_product_info` | literal | read? |  |
| ? | `/api/edith/product/get_logistic_rules` | literal | read? |  |
| ? | `/api/edith/product/get_product_details` | literal | read? |  |
| ? | `/api/edith/product/get_product_draft_details` | literal | read? |  |
| ? | `/api/edith/product/get_product_publish_rule` | literal | read? |  |
| ? | `/api/edith/product/get_product_template_detail` | literal | read? |  |
| ? | `/api/edith/product/get_product_template_list` | literal | read? |  |
| ? | `/api/edith/product/get_recent_categories` | literal | read? |  |
| ? | `/api/edith/product/get_recommend_category` | literal | read? |  |
| ? | `/api/edith/product/get_recommend_trending_words` | literal | read? |  |
| ? | `/api/edith/product/get_seller_marketable_categories` | literal | read? |  |
| ? | `/api/edith/product/get_standard_attr_mappings` | literal | read? |  |
| ? | `/api/edith/product/get_sync_channel_item_config` | literal | read? |  |
| ? | `/api/edith/product/get_violate_item_page_v3` | literal | read? |  |
| ? | `/api/edith/product/is_brand_qualified` | literal | read? |  |
| ? | `/api/edith/product/item_appeal_v3` | literal | write? |  |
| ? | `/api/edith/product/item_illegal_info` | literal | read? |  |
| ? | `/api/edith/product/item_size_image_feedback` | literal | read? |  |
| ? | `/api/edith/product/material_space/batch_add_directory_manageable` | literal | write? |  |
| ? | `/api/edith/product/material_space/get_directory` | literal | read? |  |
| ? | `/api/edith/product/material_space/get_seller_space_usage` | literal | read? |  |
| ? | `/api/edith/product/material_space/search_directory_manageable` | literal | read? |  |
| ? | `/api/edith/product/need_brand` | literal | read? |  |
| ? | `/api/edith/product/nft/query_series` | literal | read? |  |
| ? | `/api/edith/product/product_info_center/sku_exam/detail` | literal | read? |  |
| ? | `/api/edith/product/product_info_center/sku_exam/overview` | literal | read? |  |
| ? | `/api/edith/product/qualification` | literal | read? |  |
| ? | `/api/edith/product/query_cargo_list` | literal | read? |  |
| ? | `/api/edith/product/query_history_task` | literal | read? |  |
| ? | `/api/edith/product/query_price_tax` | literal | read? |  |
| ? | `/api/edith/product/query_stock_by_warehouse` | literal | read? |  |
| ? | `/api/edith/product/query_stock_info` | literal | read? |  |
| ? | `/api/edith/product/query_stock_log` | literal | read? |  |
| ? | `/api/edith/product/query_task_status` | literal | read? |  |
| ? | `/api/edith/product/query_warehouse` | literal | read? |  |
| ? | `/api/edith/product/remove_sku_whcodes` | literal | write? |  |
| ? | `/api/edith/product/save_product_drafts` | literal | write? |  |
| ? | `/api/edith/product/search_category` | literal | read? |  |
| ? | `/api/edith/product/search_item` | literal | read? |  |
| ? | `/api/edith/product/search_marketable_brand_info` | literal | read? |  |
| ? | `/api/edith/product/search_purchase_limit_item` | literal | read? |  |
| ? | `/api/edith/product/search_purchase_limit_sku` | literal | read? |  |
| ? | `/api/edith/product/search_sku` | literal | read? |  |
| ? | `/api/edith/product/seller_qualification` | literal | read? |  |
| ? | `/api/edith/product/stock/search_sku` | literal | read? |  |
| ? | `/api/edith/product/sync_channel_info` | literal | read? |  |
| ? | `/api/edith/product/update_product_template` | literal | write? |  |
| ? | `/api/edith/proudct/create_feedback` | literal | write? |  |
| ? | `/api/edith/review/activity_list` | literal | read? |  |
| ? | `/api/edith/review/analysis/daily` | literal | read? |  |
| ? | `/api/edith/review/analysis/low_score_sku` | literal | read? |  |
| ? | `/api/edith/review/create_appeal` | literal | write? |  |
| ? | `/api/edith/review/create_reply` | literal | write? |  |
| ? | `/api/edith/review/get_appeal` | literal | write? |  |
| ? | `/api/edith/review/get_review_data_overview` | literal | read? | 见过 |
| ? | `/api/edith/review/review_list_v2` | literal | read? |  |
| ? | `/api/edith/review/selected/operator` | literal | read? |  |
| ? | `/api/edith/review/seller_reply` | literal | read? |  |
| ? | `/api/edith/review/seller/get_review_info_by_review_id` | literal | read? |  |
| ? | `/api/edith/review/seller/management_suggestion` | literal | read? |  |
| ? | `/api/edith/review/seller/reply` | literal | read? |  |
| ? | `/api/edith/review/seller/review_list_count_detail` | literal | read? | 见过 |
| ? | `/api/edith/review/seller/review_manager` | literal | read? |  |
| ? | `/api/edith/review/seller/review_manager/legacy_review` | literal | read? |  |
| ? | `/api/edith/review/seller/review_manager/score_review` | literal | read? |  |
| ? | `/api/edith/review/seller/show_note_list_count_detail` | literal | read? |  |
| ? | `/api/edith/review/seller/show_note_manager` | literal | read? |  |
| ? | `/api/edith/review/seller/show_note_manager/show_note_detail` | literal | read? |  |
| ? | `/api/edith/review/seller/show_note_manager/show_note_list` | literal | read? |  |
| ? | `/api/edith/review/topping/operator` | literal | read? |  |
| ? | `/api/edith/review/v2/seller/get_recommanded_tools` | literal | read? | 见过 |
| ? | `/api/edith/review/v2/seller/reply_template/add` | literal | write? |  |
| ? | `/api/edith/review/v2/seller/reply_template/delete` | literal | write? |  |
| ? | `/api/edith/review/v2/seller/reply_template/query` | literal | read? |  |
| ? | `/api/edith/review/v2/seller/reply_template/update` | literal | write? |  |
| ? | `/api/edith/review/v2/seller/review_manager` | literal | read? | 见过 |
| ? | `/api/edith/review/v2/seller/show_note_manager` | literal | read? |  |
| ? | `/api/edith/seller/get_seller_info` | literal | read? | 见过 |
| ? | `/api/edith/seller/list_carriage_template` | literal | read? |  |
| ? | `/api/edith/sku_exam/item_categories` | literal | read? |  |
| ? | `/api/edith/upload/temppermit` | literal | write? |  |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/eva/quick_knowledge/copy` | literal | read? |  |
| ? | `/api/monkeyking/csa_tools/ocean/comment/general` | literal | read? |  |
| ? | `/api/monkeyking/csa_tools/ocean/comment/knowledge/` | literal | read? |  |
| ? | `/api/monkeyking/csa_tools/ocean/common/favorite` | literal | read? |  |
| ? | `/api/monkeyking/csa_tools/ocean/common/knowledge/` | literal | read? |  |
| ? | `/api/monkeyking/csa_tools/ocean/common/search` | literal | read? |  |
| ? | `/api/v1/jingwei/category` | literal | read? |  |
| ? | `/api/v1/ticket/arbitration/number` | literal | read? |  |
| ? | `/api/v1/ticket/merchant/list` | literal | read? |  |
| ? | `/api/v1/ticket/merchant/list/case` | literal | read? |  |
| ? | `/api/v1/ticket/persissions` | literal | read? |  |
| ? | `/api/v1/ticket/queryFieldsByIssue` | literal | read? |  |
| ? | `/api/v1/ticket/queryIssuesByTemplateNo` | literal | read? |  |
| ? | `/api/v1/ticket/userstatus/list` | literal | read? |  |
| ? | `/api/v1/user/login` | literal | write? |  |
| ? | `/api/v1/user/logout` | literal | write? |  |
| ? | `/app_api/edith/cs/businessline/list` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/create` | literal | write? |  |
| ? | `/app_api/edith/cs/ticket/detail` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/detailnfo` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/message/create` | literal | write? |  |
| ? | `/app_api/edith/cs/ticket/node/finish` | literal | read? |  |
| ? | `/app_api/edith/cs/ticket/seller/stages` | literal | read? |  |
| ? | `/app_api/edith/issue/block/check` | literal | read? |  |
| ? | `/app_api/edith/message/create` | literal | write? |  |
| ? | `/app_api/edith/redapp/arbitration/package/processed` | literal | read? |  |
| ? | `/app_api/edith/redapp/arbitration/packages/allowed` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/generate_redirect_link` | literal | write? |  |
| ? | `/app_api/edith/redapp/cs/ticket/close/force` | literal | write? |  |
| ? | `/app_api/edith/redapp/cs/ticket/detail/v2` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/ticket/progress/detail` | literal | read? |  |
| ? | `/app_api/edith/redapp/cs/ticket/progress/list` | literal | read? |  |
| ? | `/app_api/edith/redapp/ticket/multi/precheck` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/feedback` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/progress/detail` | literal | read? |  |
| ? | `/app_api/edith/sellerapp/cs/ticket/progress/list` | literal | read? |  |
| ? | `/app_api/edith/ticket/list` | literal | read? |  |
| ? | `/app_api/edith/ticket/reddot` | literal | read? |  |
| ? | `/app_api/edith/ticket/urge` | literal | read? |  |
| ? | `/app_api/edith/v1/ticket/tickettemplates` | literal | read? |  |
| ? | `/app_api/edith/v1/translate` | literal | read? |  |
| ? | `/ark/api/v1/new_product/items` | literal | read? |  |
| ? | `/ark/api/v1/product/spus_list` | literal | read? |  |
| ? | `/ark/brand` | literal | read? |  |
| ? | `/ark/finance/contract/contract` | literal | read? |  |
| ? | `/ark/goods/record` | literal | read? |  |
| ? | `/ark/partner/logistics/template` | literal | read? |  |
| ? | `/ark/product/health/check/attributes` | literal | read? |  |
| ? | `/ark/product/items/combination/` | literal | read? |  |
| ? | `/ark/product/items/list` | literal | read? |  |
| ? | `/ark/product/limit_purchase/list` | literal | read? |  |
| ? | `/ark/product/tools` | literal | read? |  |

## noteark（搜索运营）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| POST | `/api/edith/aigc-publish/ai/content` | call | read? |  |
| POST | `/api/edith/aigc-publish/ai/regenerate_image` | call | read? |  |
| GET | `/api/edith/aigc-publish/attribute` | call | read |  |
| POST | `/api/edith/aigc-publish/attributes` | call | read? |  |
| GET | `/api/edith/aigc-publish/edit/font` | call | read |  |
| POST | `/api/edith/aigc-publish/edit/layer/position` | call | write? |  |
| POST | `/api/edith/aigc-publish/edit/template/layer` | call | write? |  |
| POST | `/api/edith/aigc-publish/regenerate_text` | call | read? |  |
| POST | `/api/edith/bridge/trade_note/permission` | call | read? |  |
| ? | `/api/edith/business_data/goods_note/manage/performance` | literal | read? |  |
| ? | `/api/edith/business_data/goods_note/manage/recommend` | literal | read? |  |
| ? | `/api/edith/business_data/goods_note/value/overall` | literal | read? |  |
| ? | `/api/edith/business_data/goods_note/value/trend` | literal | read? |  |
| POST | `/api/edith/butterfly/data` | call | read? | 见过 |
| POST | `/api/edith/category/cascader_find_category` | call | read? | 见过 |
| GET | `/api/edith/check_seller_point_gray` | call | read |  |
| POST | `/api/edith/draw_goods_note_task_reward` | call | read? |  |
| GET | `/api/edith/experiment_info` | call | read |  |
| POST | `/api/edith/friendly_seller/check_recommend_tab` | call | read? |  |
| POST | `/api/edith/friendly_seller/get_recommend_item_list` | call | read? |  |
| POST | `/api/edith/get_seller_live_clip_overview` | call | read? |  |
| ? | `/api/edith/getexamplerankingcategory` | literal | read? |  |
| ? | `/api/edith/goods-note-page` | literal | read? |  |
| ? | `/api/edith/goods-note-page/activity` | literal | read? |  |
| ? | `/api/edith/goods-note-page/topic` | literal | read? |  |
| ? | `/api/edith/goods-note-page/topic/category-v2` | literal | read? |  |
| GET | `/api/edith/goods-note/list` | call | read |  |
| GET | `/api/edith/goods-note/page_query_topic_activity_list` | call | read |  |
| GET | `/api/edith/goods-note/rank/highquality/notes` | call | read |  |
| GET | `/api/edith/goods-note/rank/list` | call | read |  |
| GET | `/api/edith/goods-note/rank/shop/industry/info` | call | read |  |
| POST | `/api/edith/goods-note/study/task/complete` | call | read? |  |
| GET | `/api/edith/goods-note/study/task/list` | call | read |  |
| GET | `/api/edith/goods-note/task_info/list` | call | read |  |
| POST | `/api/edith/goods-note/task/apply` | call | write? |  |
| GET | `/api/edith/goods-note/task/list` | call | read |  |
| GET | `/api/edith/goods-note/task/notify` | call | read |  |
| ? | `/api/edith/goods-note/task/rewards` | literal | read? |  |
| ? | `/api/edith/goods-note/topic` | literal | read? |  |
| POST | `/api/edith/goods-note/topic/create` | call | write? |  |
| ? | `/api/edith/goods-note/trending-topic/category` | literal | read? |  |
| ? | `/api/edith/goods-note/trending-topic/note-case` | literal | read? |  |
| ? | `/api/edith/goods-note/trending-topic/note-reward` | literal | read? |  |
| ? | `/api/edith/goods-note/trending-topic/topic-reward` | literal | read? |  |
| ? | `/api/edith/goods-note/trending-topics` | literal | read? |  |
| GET | `/api/edith/goodsnote/advisefinishpageinfo` | call | read |  |
| GET | `/api/edith/goodsnote/advisepageinfo` | call | read |  |
| POST | `/api/edith/image-bucket/change` | call | read? |  |
| POST | `/api/edith/item/batch_get_category` | call | read? |  |
| POST | `/api/edith/itemopportunity/batch_relate` | call | read? |  |
| POST | `/api/edith/itemopportunity/batchnoteinfo` | call | read? |  |
| POST | `/api/edith/itemopportunity/category` | call | read? | 见过 |
| POST | `/api/edith/itemopportunity/get_opportunity_info_note_publish` | call | read? |  |
| POST | `/api/edith/itemopportunity/hottrendlist` | call | read? | 见过 |
| POST | `/api/edith/itemopportunity/relation_note` | call | read? |  |
| POST | `/api/edith/kairos/get_seller_first_cateinfo` | call | read? | 见过 |
| POST | `/api/edith/keyword/filter` | call | read? | 见过 |
| POST | `/api/edith/keyword/get_seller_note_data` | call | read? | 见过 |
| POST | `/api/edith/keyword/item/list` | call | read? |  |
| POST | `/api/edith/keyword/list_by_item` | call | read? |  |
| POST | `/api/edith/keyword/list/v2` | call | read? | 见过 |
| POST | `/api/edith/keyword/note/list` | call | read? |  |
| ? | `/api/edith/listrankinggroup` | literal | read? |  |
| GET | `/api/edith/livemall/download/item/clips/item_id` | call | read |  |
| GET | `/api/edith/livemall/download/permission` | call | read |  |
| GET | `/api/edith/livemall/download/sku/clips/sku_id` | call | read |  |
| ? | `/api/edith/multigetexamplerankingtopitembycategory` | literal | read? |  |
| POST | `/api/edith/normal_note/list` | call | read? |  |
| POST | `/api/edith/note_convert/unbind_relation` | call | read? |  |
| POST | `/api/edith/note-operation/action-banner` | call | read? |  |
| POST | `/api/edith/note-operation/gray` | call | read? |  |
| GET | `/api/edith/note/aigctask/result` | call | read |  |
| POST | `/api/edith/note/batch_delete_note` | call | write? |  |
| POST | `/api/edith/note/batch_delete_note_material_space` | call | write? |  |
| POST | `/api/edith/note/batch_edit_note_privacy` | call | write? |  |
| POST | `/api/edith/note/close_note_material_upload_session` | call | write? |  |
| POST | `/api/edith/note/create_note_material_upload_session` | call | write? |  |
| POST | `/api/edith/note/demand_goods_list` | call | read? |  |
| POST | `/api/edith/note/execute_note_card_action` | call | read? |  |
| POST | `/api/edith/note/get_note_resource_cards` | call | read? |  |
| POST | `/api/edith/note/get_resource_card_list` | call | read? |  |
| POST | `/api/edith/note/get_seller_note_convert_num` | call | read? |  |
| POST | `/api/edith/note/get_seller_note_switch` | call | write? |  |
| POST | `/api/edith/note/judge_seller_in_note_gray` | call | read? |  |
| POST | `/api/edith/note/normal_note_match_list` | call | read? |  |
| POST | `/api/edith/note/page_query_note_material_space` | call | read? |  |
| POST | `/api/edith/note/preaudit` | call | read? |  |
| POST | `/api/edith/note/publish` | call | read? |  |
| POST | `/api/edith/note/query_note_material_upload_result` | call | write? |  |
| POST | `/api/edith/note/query_onsale_items` | call | read? |  |
| POST | `/api/edith/note/query_peer_note_rank` | call | read? |  |
| POST | `/api/edith/note/query_product_note_goods_list` | call | read? |  |
| POST | `/api/edith/note/record_note_source` | call | read? |  |
| POST | `/api/edith/note/search_seller_note_convert_records` | call | read? |  |
| POST | `/api/edith/note/sellerpoint/aigc` | call | read? |  |
| POST | `/api/edith/note/submit_note_convert_task` | call | write? |  |
| POST | `/api/edith/note/submit_note_material_upload_result` | call | write? |  |
| POST | `/api/edith/note/update_item_for_note` | call | write? |  |
| POST | `/api/edith/note/update_seller_note_switch` | call | write? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| POST | `/api/edith/product/find_product_category_v2` | call | read? |  |
| POST | `/api/edith/search-note/history` | call | read? |  |
| POST | `/api/edith/search-note/opportunity/detail` | call | read? |  |
| POST | `/api/edith/search-note/overview` | call | read? |  |
| POST | `/api/edith/seller/get_note_creation_home_cards` | call | read? |  |
| POST | `/api/edith/seller/get_seller_buying_point_demand` | call | read? |  |
| POST | `/api/edith/seller/incentive/claim_activity_traffic_card` | call | write? |  |
| POST | `/api/edith/seller/incentive/search_traffic_reward_info` | call | read? |  |
| GET | `/api/edith/seller/info/v2` | call | read | 见过 |
| POST | `/api/edith/seller/leapup/pre_assign_reward_traffic` | call | read? |  |
| POST | `/api/edith/seller/list_seller_goods_live_slip` | call | read? |  |
| POST | `/api/edith/seller/listbuy_point_crowd_scene` | call | read? |  |
| POST | `/api/edith/seller/reward/use_reward_traffic_for_notes` | call | read? |  |
| GET | `/api/edith/snsbridge/ark/goods_ai_publish_permission` | call | read |  |
| POST | `/api/edith/snsbridge/ark/goods_list_v2` | call | read? |  |
| GET | `/api/edith/snsbridge/ark/variants-cfg` | call | read |  |
| POST | `/api/edith/trade_note/sku_infos` | call | read? |  |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/galaxy/creator/home/personal_info` | literal | read? |  |
| ? | `/api/galaxy/user/my-info` | literal | read? |  |
| ? | `/api/galaxy/v2/creator/activity_center/list` | literal | read? |  |
| ? | `/api/galaxy/v2/creator/activity_favor` | literal | read? |  |
| ? | `/api/im/web/nns/group_list` | literal | read? |  |
| ? | `/api/media/v1/upload/creator/permit` | literal | write? |  |
| ? | `/api/pgy/note/orders` | literal | read? |  |
| ? | `/api/sns/` | literal | read? |  |
| ? | `/api/sns/capa/servicegw/note_privacy/search/user` | literal | read? |  |
| ? | `/api/sns/capa/servicegw/note_privacy/user_info` | literal | read? |  |
| ? | `/api/sns/capa/servicegw/note_privacy/user/friend_fans` | literal | read? |  |
| ? | `/api/sns/capa/servicegw/web/getpoilist` | literal | read? |  |
| ? | `/api/sns/red/live/manager/v1/mall/cps/goods/search` | literal | read? |  |
| ? | `/api/sns/red/live/manager/v1/mall/shop/goods/search` | literal | read? |  |
| ? | `/api/sns/red/livemall/manager/pc/v1/mall/goods_auth` | literal | read? |  |
| ? | `/api/sns/red/livemall/manager/pc/v1/mall/user/cps/goods/list` | literal | read? |  |
| ? | `/api/sns/red/livemall/manager/pc/v1/mall/user/shop/goods/list` | literal | read? |  |
| ? | `/api/sns/red/livemall/manager/pc/v1/trailer/create` | literal | write? |  |
| ? | `/api/sns/red/livemall/manager/pc/v1/trailer/note_bind_auth` | literal | write? |  |
| ? | `/api/sns/red/livemall/manager/pc/v1/trailer/trailer_complex_plan/info` | literal | read? |  |
| ? | `/api/sns/v1/note/collection/pc/list` | literal | read? |  |
| ? | `/api/web/athena-asset` | literal | read? |  |
| ? | `/api/web/athena-categories` | literal | read? |  |
| ? | `/api/web/get-all-web-fonts` | literal | read? |  |
| ? | `/api/web/list-athena-assets4category` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/authorization` | literal | read? |  |
| GET | `/edith/api/seller/get_category_demand_list` | call | read |  |
| POST | `/edith/api/seller/get_crowdinfo_list_by_inspiration` | call | read? |  |
| GET | `/edith/api/seller/get_demand_detail` | call | read |  |
| GET | `/edith/api/seller/query_seller_professional` | call | read |  |
| POST | `/web_api/sns/capa/postgw/note/delete` | call | write? |  |
| PUT | `/web_api/sns/capa/postgw/note/update` | call | write? |  |
| POST | `/web_api/sns/capa/postgw/permission/validate` | call | read? |  |
| POST | `/web_api/sns/v1/note/privacy` | call | read? |  |
| POST | `/web_api/sns/v1/search/topic` | call | read? |  |
| POST | `/web_api/sns/v1/search/user_info` | call | read? |  |
| POST | `/web_api/sns/v2/note` | call | read? |  |

## themisark（店铺体检/违规举报/发货负反馈）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/appeal/reord/` | literal | write? |  |
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| POST | `/api/cs/get/chat/msg/with/intercept` | call | read? |  |
| ? | `/api/cs/get/chat/msg/with/intercept/` | literal | read? |  |
| POST | `/api/cs/get/participant/info` | call | read? |  |
| ? | `/api/customer/business_data` | literal | read? |  |
| POST | `/api/edith/add/violation/record/advice` | call | write? |  |
| POST | `/api/edith/arbitration/detail` | call | read? |  |
| POST | `/api/edith/arbitration/list` | call | read? |  |
| POST | `/api/edith/arbitration/taglist` | call | read? |  |
| POST | `/api/edith/ark/violation/check_grey_status` | call | read? | 见过 |
| POST | `/api/edith/ark/violation/evidence` | call | read? |  |
| POST | `/api/edith/ark/violation/info` | call | read? |  |
| ? | `/api/edith/ark/violation/info/` | literal | read? |  |
| POST | `/api/edith/ark/violation/list` | call | read? |  |
| POST | `/api/edith/ark/violation/read_mark` | call | read? |  |
| POST | `/api/edith/ark/violation/risk/list` | call | read? | 见过 |
| GET | `/api/edith/ark/violation/score` | call | read |  |
| POST | `/api/edith/ark/violation/user_tag` | call | read? |  |
| ? | `/api/edith/business_data` | literal | read? |  |
| ? | `/api/edith/butterfly/data` | literal | read? | 见过 |
| POST | `/api/edith/buyer/live/tool/text_audit/create` | call | write? |  |
| POST | `/api/edith/buyer/live/tool/text_audit/delete` | call | write? |  |
| POST | `/api/edith/buyer/live/tool/text_audit/detail` | call | read? |  |
| POST | `/api/edith/buyer/live/tool/text_audit/file` | call | read? |  |
| POST | `/api/edith/buyer/live/tool/text_audit/list` | call | read? |  |
| POST | `/api/edith/buyer/violation/check_grey_status` | call | read? |  |
| POST | `/api/edith/buyer/violation/evidence` | call | read? |  |
| POST | `/api/edith/buyer/violation/grey` | call | read? |  |
| POST | `/api/edith/buyer/violation/info` | call | read? |  |
| POST | `/api/edith/buyer/violation/info/item` | call | read? |  |
| POST | `/api/edith/buyer/violation/list` | call | read? |  |
| POST | `/api/edith/buyer/violation/order/appeal` | call | write? |  |
| POST | `/api/edith/buyer/violation/user_tag` | call | read? |  |
| POST | `/api/edith/common/violation/detail` | call | read? |  |
| POST | `/api/edith/common/violation/list` | call | read? |  |
| POST | `/api/edith/compensate/sellerduty/relate` | call | read? |  |
| ? | `/api/edith/data_center` | literal | read? |  |
| POST | `/api/edith/deductible/item/index/detail` | call | read? |  |
| POST | `/api/edith/find/violation/record/advice` | call | read? |  |
| ? | `/api/edith/find/violation/record/advice/` | literal | read? |  |
| POST | `/api/edith/fulfilllment/encourage/listitem` | call | read? | 见过 |
| POST | `/api/edith/get/bad/case/item/index/detail` | call | read? |  |
| POST | `/api/edith/get/deductible/benefits/detail` | call | read? |  |
| POST | `/api/edith/get/deductible/benefits/list` | call | read? |  |
| POST | `/api/edith/get/deductible/benefits/overview` | call | read? |  |
| POST | `/api/edith/get/home/page/shop/score` | call | read? |  |
| POST | `/api/edith/get/packageids/by/sellerids` | call | read? |  |
| POST | `/api/edith/get/shop/score/bad/case` | call | read? |  |
| POST | `/api/edith/get/shop/score/extra/points` | call | read? |  |
| POST | `/api/edith/get/shop/score/index/for/fe` | call | read? |  |
| POST | `/api/edith/get/shop/score/index/trend` | call | read? |  |
| POST | `/api/edith/get/shop/score/interpretation` | call | read? |  |
| POST | `/api/edith/get/shop/score/overall` | call | read? |  |
| POST | `/api/edith/get/shop/score/right/for/fe` | call | read? |  |
| POST | `/api/edith/get/shop/score/suggestion` | call | read? |  |
| POST | `/api/edith/get/shop/score/version` | call | read? | 见过 |
| POST | `/api/edith/get/userid/by/customer` | call | read? |  |
| ? | `/api/edith/gov/complaint/query_info` | literal | read? |  |
| ? | `/api/edith/gov/complaint/query_list` | literal | read? | 见过 |
| ? | `/api/edith/gov/complaint/scene` | literal | read? | 见过 |
| ? | `/api/edith/gov/complaint/submit` | literal | write? |  |
| ? | `/api/edith/gov/score/badcase` | literal | read? |  |
| ? | `/api/edith/gov/score/index` | literal | read? |  |
| ? | `/api/edith/gov/score/iswhite` | literal | read? |  |
| ? | `/api/edith/gov/score/overall` | literal | read? |  |
| ? | `/api/edith/gov/score/trend` | literal | read? |  |
| GET | `/api/edith/governance/buyer/user_score` | call | read |  |
| GET | `/api/edith/governance/buyer/user_score/log` | call | read |  |
| POST | `/api/edith/governance/buyer/user_score/violation_list` | call | read? |  |
| POST | `/api/edith/governance/complaint/get/customer` | call | read? |  |
| POST | `/api/edith/governance/memt/health/check_detail` | call | read? |  |
| POST | `/api/edith/governance/memt/ship_improve_overall` | call | read? | 见过 |
| POST | `/api/edith/governance/memt/ship_item_list` | call | read? | 见过 |
| POST | `/api/edith/governance/memt/ship_overall_data` | call | read? | 见过 |
| POST | `/api/edith/governance/traction/batch_appeal` | call | write? |  |
| POST | `/api/edith/governance/traction/batchappealduty` | call | read? |  |
| POST | `/api/edith/governance/traction/grey` | call | read? |  |
| POST | `/api/edith/governance/traction/query_appeal_detail` | call | read? |  |
| POST | `/api/edith/governance/traction/query_compensate_list` | call | read? |  |
| POST | `/api/edith/governance/traction/query_deduct_tag` | call | read? |  |
| POST | `/api/edith/governance/traction/query_guidance` | call | read? |  |
| POST | `/api/edith/governance/traction/query_seller_category_amount_details` | call | read? |  |
| POST | `/api/edith/governance/traction/query_tag_detail_reasons` | call | read? |  |
| POST | `/api/edith/governance/traction/query_union_compensate_list` | call | read? |  |
| POST | `/api/edith/governance/traction/querydutyinfo` | call | read? |  |
| GET | `/api/edith/governance/user_score` | call | read |  |
| GET | `/api/edith/governance/user_score/log` | call | read |  |
| POST | `/api/edith/governance/user_score/violation_list` | call | read? |  |
| GET | `/api/edith/governance/violation/score` | call | read |  |
| POST | `/api/edith/list/item/bad/case` | call | read? |  |
| POST | `/api/edith/list/order/good/review/bad/case` | call | read? |  |
| POST | `/api/edith/list/top/quality/negative/item` | call | read? |  |
| POST | `/api/edith/live/tool/text_audit/create` | call | write? |  |
| POST | `/api/edith/live/tool/text_audit/delete` | call | write? |  |
| POST | `/api/edith/live/tool/text_audit/detail` | call | read? |  |
| POST | `/api/edith/live/tool/text_audit/file` | call | read? |  |
| POST | `/api/edith/live/tool/text_audit/list` | call | read? |  |
| ? | `/api/edith/long_task/task/detail` | literal | read? |  |
| ? | `/api/edith/long_task/task/submit` | literal | write? |  |
| POST | `/api/edith/negative/index/rectify/advice` | call | read? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| GET | `/api/edith/product/get_seller_marketable_categories` | call | read |  |
| POST | `/api/edith/product/query_seller_high_price_info` | call | read? | 见过 |
| POST | `/api/edith/query_high_price_item` | call | read? |  |
| POST | `/api/edith/query/corrective/inform/by/sellerid` | call | read? |  |
| POST | `/api/edith/query/explosive/spot/details` | call | read? |  |
| POST | `/api/edith/query/explosive/spot/total` | call | read? |  |
| POST | `/api/edith/query/shop/score/trend` | call | read? |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| POST | `/api/edith/shop/score/filter/option` | call | read? |  |
| POST | `/api/edith/shop/score/item/quality/negative/badcase/list` | call | read? | 见过 |
| POST | `/api/edith/shop/score/item/quality/negative/sound/list` | call | read? |  |
| POST | `/api/edith/shop/score/logistics/negative/badcase/list` | call | read? | 见过 |
| POST | `/api/edith/shop/score/logistics/negative/sound/list` | call | read? |  |
| POST | `/api/edith/shop/score/logistics/promised` | call | read? |  |
| POST | `/api/edith/shop/score/pay/to/pickup/hrs/negative/badcase/list` | call | read? |  |
| POST | `/api/edith/shop/score/service/customer/satisfied/detail` | call | read? |  |
| POST | `/api/edith/shop/score/service/customer/satisfied/rate/list` | call | read? |  |
| POST | `/api/edith/shop/score/service/platform/intervention/badcase/list` | call | read? |  |
| POST | `/api/edith/shop/score/service/replay/badcase/list` | call | read? |  |
| POST | `/api/edith/solution/block_user/cancel` | call | write? |  |
| GET | `/api/edith/solution/block_user/query_list` | call | read |  |
| POST | `/api/edith/sub/score/index/trend` | call | read? |  |
| GET | `/api/edith/upload/web/permit` | call | read |  |
| GET | `/api/edith/violation/action` | call | read |  |
| POST | `/api/edith/violation/appeal` | call | write? |  |
| GET | `/api/edith/violation/appeal/record` | call | read |  |
| GET | `/api/edith/violation/cnt` | call | read |  |
| GET | `/api/edith/violation/combined` | call | read |  |
| GET | `/api/edith/violation/entity_enum` | call | read |  |
| ? | `/api/edith/violation/info` | literal | read? |  |
| GET | `/api/edith/violation/info/item` | call | read |  |
| ? | `/api/edith/violation/list` | literal | read? |  |
| POST | `/api/edith/violation/order/appeal` | call | write? |  |
| POST | `/api/edith/violation/punish` | call | read? |  |
| POST | `/api/edith/violation/risk/advice` | call | read? | 见过 |
| POST | `/api/edith/violation/risk/advice/detail` | call | read? |  |
| POST | `/api/edith/violation/seller/grey` | call | read? |  |
| GET | `/api/edith/violation/status_enum` | call | read |  |
| POST | `/api/edith/violation/tag` | call | read? |  |
| POST | `/api/rocking/tob/resource/plan/batch/get` | call | read? | 见过 |
| ? | `/api/solar/user/info` | literal | read? |  |
| ? | `/api/violation/combined/` | literal | read? |  |
| ? | `/api/violation/evidence/` | literal | read? |  |
| ? | `/api/violations/` | literal | read? |  |
| ? | `/api/violations/arbitration/detail/` | literal | read? |  |
| ? | `/api/violations/feedback/` | literal | read? |  |
| ? | `/api/violations/items/` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/authorization` | literal | read? |  |

## ark-distribution（买手合作）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/draco/cooperation/cart/item/add` | literal | write? |  |
| ? | `/api/draco/cooperation/distribution/shop/list` | literal | read? |  |
| ? | `/api/draco/cooperation/kol/price/list` | literal | read? |  |
| ? | `/api/draco/coupons` | literal | read? |  |
| ? | `/api/draco/coupons/items/v2` | literal | read? |  |
| ? | `/api/draco/coupons/list` | literal | read? |  |
| ? | `/api/draco/coupons/template` | literal | read? |  |
| ? | `/api/draco/coupons/template/finish` | literal | read? |  |
| ? | `/api/draco/distribution/account/agent/info` | literal | read? |  |
| ? | `/api/draco/distribution/activity/item/list` | literal | read? |  |
| ? | `/api/draco/distribution/agent/open/buyer/agent/stream` | literal | write? |  |
| ? | `/api/draco/distribution/batch_update_distribution_plan` | literal | write? |  |
| ? | `/api/draco/distribution/batch_update_distribution_plan_with_task` | literal | write? |  |
| ? | `/api/draco/distribution/better/goods/list` | literal | read? |  |
| ? | `/api/draco/distribution/brand-special/b/v1` | literal | read? |  |
| ? | `/api/draco/distribution/buyer/activities` | literal | read? |  |
| ? | `/api/draco/distribution/buyer/agent/chat/history` | literal | read? |  |
| ? | `/api/draco/distribution/buyer/agent/chat/history/delete` | literal | write? |  |
| ? | `/api/draco/distribution/buyer/agent/chat/history/messages` | literal | read? |  |
| ? | `/api/draco/distribution/buyer/agent/chat/history/rename` | literal | read? |  |
| ? | `/api/draco/distribution/buyer/agent/invitation/ai_fill_invitation` | literal | read? |  |
| ? | `/api/draco/distribution/buyer/agent/session/cold_start` | literal | read? |  |
| ? | `/api/draco/distribution/buyer/agent/session/feedback_message` | literal | read? |  |
| ? | `/api/draco/distribution/buyer/agent/session/new` | literal | read? |  |
| ? | `/api/draco/distribution/captain/contact/info/update` | literal | write? |  |
| ? | `/api/draco/distribution/captain/info` | literal | read? |  |
| ? | `/api/draco/distribution/commission/rate/validate` | literal | read? |  |
| ? | `/api/draco/distribution/commoncheck/byuser` | literal | read? |  |
| ? | `/api/draco/distribution/create_common_plan/task/query` | literal | read? |  |
| ? | `/api/draco/distribution/data-report/sellers/anchor/data` | literal | read? |  |
| ? | `/api/draco/distribution/data-report/sellers/anchor/item/data` | literal | read? |  |
| ? | `/api/draco/distribution/data-report/sellers/cps/order/v2` | literal | read? |  |
| ? | `/api/draco/distribution/data-report/sellers/item/anchor/data` | literal | read? |  |
| ? | `/api/draco/distribution/data-report/sellers/item/data` | literal | read? |  |
| ? | `/api/draco/distribution/data-report/sellers/selection` | literal | read? |  |
| ? | `/api/draco/distribution/data-report/sellers/selection/plans/v2` | literal | read? |  |
| ? | `/api/draco/distribution/data-report/sellers/summaries/by_date` | literal | read? |  |
| ? | `/api/draco/distribution/data-report/sellers/summaries/v2` | literal | read? |  |
| ? | `/api/draco/distribution/data-report/update-time` | literal | write? |  |
| ? | `/api/draco/distribution/get/cooperation/data` | literal | read? |  |
| ? | `/api/draco/distribution/guide/open/sample/query_goods_list` | literal | read? |  |
| ? | `/api/draco/distribution/invite/kols/batch` | literal | read? |  |
| ? | `/api/draco/distribution/item/ai_reason` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detai/category_filter` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/board_info` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/commerce_transformation` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/commerce_transformation/cooperation_category` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/commerce_transformation/cooperation_goods` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/commerce_transformation/cooperation_shop` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/fans_buy` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/live_detail/detail` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/live_detail/goods_canvas` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/live_detail/overview` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/live_forecast/detail` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/live_forecast/overview` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/live_input` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/live_input/data_trend` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/live_order_fans_portrait/overview` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/live_perception` | literal | read? |  |
| ? | `/api/draco/distribution/kol_detail/overview` | literal | read? |  |
| ? | `/api/draco/distribution/plan/sample/release-order` | literal | read? |  |
| ? | `/api/draco/distribution/plan/sample/reviewing/count` | literal | read? |  |
| ? | `/api/draco/distribution/plans/` | literal | read? |  |
| ? | `/api/draco/distribution/plans/batch_create_plan` | literal | write? |  |
| ? | `/api/draco/distribution/plans/batch_update_plan` | literal | write? |  |
| ? | `/api/draco/distribution/plans/batch-create-coupons` | literal | write? |  |
| ? | `/api/draco/distribution/plans/batch-create-coupons/direct` | literal | write? |  |
| ? | `/api/draco/distribution/plans/carriage_insurance/disable` | literal | read? |  |
| ? | `/api/draco/distribution/plans/carriage_insurance/enable` | literal | read? |  |
| ? | `/api/draco/distribution/plans/carriage_insurance/material` | literal | read? |  |
| ? | `/api/draco/distribution/plans/carriage_insurance/premium` | literal | read? |  |
| ? | `/api/draco/distribution/plans/create_group_with_plan` | literal | write? |  |
| ? | `/api/draco/distribution/plans/get_task` | literal | read? |  |
| ? | `/api/draco/distribution/plans/lock_price_stock/query_locked_plan_list` | literal | read? |  |
| ? | `/api/draco/distribution/plans/lock_price_stock/query_plan_list` | literal | read? |  |
| ? | `/api/draco/distribution/plans/operate/coupon` | literal | read? |  |
| ? | `/api/draco/distribution/plans/query_captain_item_list` | literal | read? |  |
| ? | `/api/draco/distribution/plans/query_group` | literal | read? |  |
| ? | `/api/draco/distribution/plans/query_group_list` | literal | read? |  |
| ? | `/api/draco/distribution/plans/query_plan_group_distributor_list` | literal | read? |  |
| ? | `/api/draco/distribution/plans/query_plan_group_item_list` | literal | read? |  |
| ? | `/api/draco/distribution/plans/query_plan_list` | literal | read? |  |
| ? | `/api/draco/distribution/plans/query_seller_item` | literal | read? |  |
| ? | `/api/draco/distribution/plans/query_seller_item_list` | literal | read? |  |
| ? | `/api/draco/distribution/plans/query_seller_item_list/for/agent` | literal | read? |  |
| ? | `/api/draco/distribution/plans/query_to_expire_group` | literal | read? |  |
| ? | `/api/draco/distribution/plans/quickstart/distribution` | literal | read? |  |
| ? | `/api/draco/distribution/plans/sample_order/audit` | literal | read? |  |
| ? | `/api/draco/distribution/plans/sample_order/count` | literal | read? |  |
| ? | `/api/draco/distribution/plans/sample_order/data` | literal | read? |  |
| ? | `/api/draco/distribution/plans/sample_order/list` | literal | read? |  |
| ? | `/api/draco/distribution/plans/sample_order/list_by_plan_id` | literal | read? |  |
| ? | `/api/draco/distribution/plans/sample_order/suspend/audit` | literal | read? |  |
| ? | `/api/draco/distribution/plans/save_seller_view_to_expire_group` | literal | write? |  |
| ? | `/api/draco/distribution/plans/shop_common_plan/create` | literal | write? |  |
| ? | `/api/draco/distribution/plans/shop_common_plan/query` | literal | read? |  |
| ? | `/api/draco/distribution/plans/skus` | literal | read? |  |
| ? | `/api/draco/distribution/plans/update_group` | literal | write? |  |
| ? | `/api/draco/distribution/query_goods_list` | literal | read? |  |
| ? | `/api/draco/distribution/recommend/business/list` | literal | read? |  |
| ? | `/api/draco/distribution/recruit/activity/detail` | literal | read? |  |
| ? | `/api/draco/distribution/recruit/appliedactivity/detail` | literal | read? |  |
| ? | `/api/draco/distribution/recruit/appliedlist` | literal | read? |  |
| ? | `/api/draco/distribution/recruit/list` | literal | read? |  |
| ? | `/api/draco/distribution/recruit/market/apply` | literal | write? |  |
| ? | `/api/draco/distribution/recruit/query_goods_list` | literal | read? |  |
| ? | `/api/draco/distribution/recruit/seller_last_apply_info` | literal | read? |  |
| ? | `/api/draco/distribution/recruit/trackevent` | literal | read? |  |
| ? | `/api/draco/distribution/recruitfiltertags` | literal | read? |  |
| ? | `/api/draco/distribution/seller_last_invite_info` | literal | read? |  |
| ? | `/api/draco/distribution/similar/buyer/recommend` | literal | read? |  |
| ? | `/api/draco/distribution/similar/seedbuyers` | literal | read? |  |
| ? | `/api/draco/distribution/square/buyer/by/user` | literal | read? |  |
| ? | `/api/draco/distributor-square/chart/info` | literal | read? |  |
| ? | `/api/draco/distributor-square/distribuitor/detail/fans` | literal | read? |  |
| ? | `/api/draco/distributor-square/distributor/cooperative/item/v2` | literal | read? |  |
| ? | `/api/draco/distributor-square/distributor/detail/live/v2` | literal | read? |  |
| ? | `/api/draco/distributor-square/distributor/live/item/v2` | literal | read? |  |
| ? | `/api/draco/distributor-square/distributor/source/live/v2` | literal | read? |  |
| ? | `/api/draco/distributor-square/distributors-tags` | literal | read? |  |
| ? | `/api/draco/distributor-square/live/buyers` | literal | read? |  |
| ? | `/api/draco/distributor-square/nickname-match` | literal | read? |  |
| ? | `/api/draco/distributor-square/report/exposure` | literal | read? |  |
| ? | `/api/draco/distributor-square/selected-relationship` | literal | read? |  |
| ? | `/api/draco/distributors` | literal | read? |  |
| ? | `/api/draco/distributors/list` | literal | read? |  |
| ? | `/api/draco/ds/activity/threshold` | literal | read? |  |
| ? | `/api/draco/invite/invitations/v2` | literal | read? |  |
| ? | `/api/draco/invite/kols/` | literal | read? |  |
| ? | `/api/draco/invite/kols/invitations` | literal | read? |  |
| ? | `/api/draco/invite/kols/v3/invitations` | literal | read? |  |
| ? | `/api/draco/selection-center/batch-query-buyer-permission` | literal | read? |  |
| ? | `/api/draco/selection-center/buyer/contact/info` | literal | read? |  |
| ? | `/api/draco/selection-center/contact/info/query` | literal | read? |  |
| ? | `/api/draco/selection-center/query/buyer/contact/auth` | literal | read? |  |
| ? | `/api/draco/sellers/get/cooperation/list` | literal | read? |  |
| ? | `/api/draco/sellers/info` | literal | read? |  |
| ? | `/api/draco/sellers/info/edit/config` | literal | write? |  |
| ? | `/api/draco/sellers/pc/distributor/v1/activity_list` | literal | read? |  |
| ? | `/api/edith/account/agent/info` | literal | read? |  |
| ? | `/api/edith/ark/agent/biz/open/buyer/agent/stream` | literal | write? |  |
| ? | `/api/edith/buyer-square/query/hight-value-matching` | literal | read? |  |
| ? | `/api/edith/buyer/agent/chat/history` | literal | read? |  |
| ? | `/api/edith/buyer/agent/chat/history/delete` | literal | write? |  |
| ? | `/api/edith/buyer/agent/chat/history/messages` | literal | read? |  |
| ? | `/api/edith/buyer/agent/chat/history/rename` | literal | read? |  |
| ? | `/api/edith/buyer/agent/invitation/ai_fill_invitation` | literal | read? |  |
| ? | `/api/edith/buyer/agent/session/cold_start` | literal | read? | 见过 |
| ? | `/api/edith/buyer/agent/session/feedback_message` | literal | read? |  |
| ? | `/api/edith/buyer/agent/session/new` | literal | read? |  |
| ? | `/api/edith/buyer/square/basic/info` | literal | read? |  |
| ? | `/api/edith/campaign/search-signup-target` | literal | read? |  |
| ? | `/api/edith/coupon_template/delete` | literal | write? |  |
| ? | `/api/edith/coupon_template/list` | literal | read? |  |
| ? | `/api/edith/coupon_template/upsert` | literal | read? |  |
| ? | `/api/edith/distribution/account/info` | literal | read? | 见过 |
| ? | `/api/edith/distribution/brand-special/b/v1/merchant/cancel` | literal | write? |  |
| ? | `/api/edith/distribution/brand-special/b/v1/merchant/join` | literal | read? |  |
| ? | `/api/edith/distribution/brand-special/b/v1/merchant/join-status` | literal | read? |  |
| ? | `/api/edith/distribution/buyer/activities` | literal | read? |  |
| ? | `/api/edith/distribution/commission/rate/validate` | literal | read? |  |
| ? | `/api/edith/distribution/data-report/sellers/anchor/data` | literal | read? | 见过 |
| ? | `/api/edith/distribution/data-report/sellers/anchor/item/data` | literal | read? |  |
| ? | `/api/edith/distribution/data-report/sellers/cps/order/v2` | literal | read? | 见过 |
| ? | `/api/edith/distribution/data-report/sellers/item/anchor/data` | literal | read? |  |
| ? | `/api/edith/distribution/data-report/sellers/item/data` | literal | read? |  |
| ? | `/api/edith/distribution/data-report/sellers/selection` | literal | read? |  |
| ? | `/api/edith/distribution/data-report/sellers/selection/plans/v2` | literal | read? |  |
| ? | `/api/edith/distribution/data-report/sellers/summaries/by_date` | literal | read? | 见过 |
| ? | `/api/edith/distribution/data-report/sellers/summaries/v2` | literal | read? | 见过 |
| ? | `/api/edith/distribution/data-report/update-time` | literal | write? | 见过 |
| ? | `/api/edith/distribution/guide` | literal | read? |  |
| ? | `/api/edith/distribution/invite/kols/batch` | literal | read? |  |
| ? | `/api/edith/distribution/item/ai_reason` | literal | read? |  |
| ? | `/api/edith/distribution/plan/sample/release-order` | literal | read? |  |
| ? | `/api/edith/distribution/plan/sample/reviewing/count` | literal | read? | 见过 |
| ? | `/api/edith/distribution/plans/` | literal | read? |  |
| ? | `/api/edith/distribution/plans/batch-create-coupons` | literal | write? |  |
| ? | `/api/edith/distribution/plans/carriage_insurance/disable` | literal | read? |  |
| ? | `/api/edith/distribution/plans/carriage_insurance/enable` | literal | read? |  |
| ? | `/api/edith/distribution/plans/carriage_insurance/material` | literal | read? |  |
| ? | `/api/edith/distribution/plans/carriage_insurance/premium` | literal | read? |  |
| ? | `/api/edith/distribution/plans/create_group_with_plan` | literal | write? |  |
| ? | `/api/edith/distribution/plans/lock_price_stock/query_locked_plan_list` | literal | read? |  |
| ? | `/api/edith/distribution/plans/lock_price_stock/query_plan_list` | literal | read? |  |
| ? | `/api/edith/distribution/plans/query_group` | literal | read? |  |
| ? | `/api/edith/distribution/plans/query_group_list` | literal | read? |  |
| ? | `/api/edith/distribution/plans/query_plan_group_distributor_list` | literal | read? |  |
| ? | `/api/edith/distribution/plans/query_plan_group_item_list` | literal | read? |  |
| ? | `/api/edith/distribution/plans/query_to_expire_group` | literal | read? |  |
| ? | `/api/edith/distribution/plans/sample_order/audit` | literal | read? |  |
| ? | `/api/edith/distribution/plans/sample_order/count` | literal | read? | 见过 |
| ? | `/api/edith/distribution/plans/sample_order/data` | literal | read? |  |
| ? | `/api/edith/distribution/plans/sample_order/list` | literal | read? | 见过 |
| ? | `/api/edith/distribution/plans/sample_order/list_by_plan_id` | literal | read? |  |
| ? | `/api/edith/distribution/plans/sample_order/suspend/audit` | literal | read? |  |
| ? | `/api/edith/distribution/plans/save_seller_view_to_expire_group` | literal | write? |  |
| ? | `/api/edith/distribution/plans/skus` | literal | read? |  |
| ? | `/api/edith/distribution/plans/update_group` | literal | write? |  |
| ? | `/api/edith/distribution/recommend/business/list` | literal | read? |  |
| ? | `/api/edith/distribution/recruit/activity/detail` | literal | read? |  |
| ? | `/api/edith/distribution/recruit/appliedactivity/detail` | literal | read? |  |
| ? | `/api/edith/distribution/recruit/appliedlist` | literal | read? |  |
| ? | `/api/edith/distribution/recruit/list` | literal | read? |  |
| ? | `/api/edith/distribution/recruit/market/apply` | literal | write? |  |
| ? | `/api/edith/distribution/recruit/query_goods_list` | literal | read? |  |
| ? | `/api/edith/distribution/recruit/query_pending_seller_count` | literal | read? | 见过 |
| ? | `/api/edith/distribution/recruit/seller_last_apply_info` | literal | read? |  |
| ? | `/api/edith/distribution/recruit/trackevent` | literal | read? |  |
| ? | `/api/edith/distribution/recruitfiltertags` | literal | read? |  |
| ? | `/api/edith/distributor/search` | literal | read? |  |
| ? | `/api/edith/distributors/list` | literal | read? |  |
| ? | `/api/edith/ds/better/goods/list` | literal | read? |  |
| ? | `/api/edith/ds/warehouse/activities` | literal | read? |  |
| ? | `/api/edith/ds/warehouse/activity/detail` | literal | read? |  |
| ? | `/api/edith/fans_perks_list/allow_apply_buyer/query` | literal | read? |  |
| ? | `/api/edith/fans_perks_list/buyer/query` | literal | read? |  |
| ? | `/api/edith/fans_perks_list/item/query` | literal | read? |  |
| ? | `/api/edith/fans_perks_list/overview/data` | literal | read? |  |
| ? | `/api/edith/guide/open/sample/query_goods_list` | literal | read? | 见过 |
| ? | `/api/edith/long_task/task/detail` | literal | read? |  |
| ? | `/api/edith/long_task/task/detail/v2` | literal | read? |  |
| ? | `/api/edith/long_task/task/submit` | literal | write? |  |
| ? | `/api/edith/long_task/task/submit/v2` | literal | write? |  |
| ? | `/api/edith/report/high-value-matching-filter` | literal | read? |  |
| ? | `/api/edith/seller/biz/popup/info` | literal | read? | 见过 |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| ? | `/api/edith/seller/report/popup/action` | literal | read? |  |
| ? | `/api/edith/similar/buyer/recommend` | literal | read? |  |
| ? | `/api/edith/square/buyer/by/user` | literal | read? |  |
| ? | `/api/solar/cart/items/add_temp_item` | literal | write? |  |
| ? | `/api/solar/cart/items/update` | literal | write? |  |
| ? | `/api/solar/common/whitelist/logic_check_with_extend` | literal | read? |  |
| ? | `/api/solar/cooperator/collect` | literal | read? |  |
| ? | `/api/solar/cooperator/collect_query` | literal | read? |  |
| ? | `/api/solar/cooperator/user/blogger/` | literal | read? |  |
| ? | `/api/solar/invite/check_invite_permission` | literal | read? |  |
| ? | `/api/solar/kol/batch_is_kol` | literal | read? |  |
| ? | `/api/solar/kol/k_intention/live/card` | literal | read? |  |
| ? | `/api/solar/live/` | literal | read? |  |
| ? | `/api/solar/note/` | literal | read? |  |
| ? | `/app_api/edith/buyer/ark/coupons/items/v2` | literal | read? |  |
| ? | `/app_api/edith/buyer/ark/coupons/template` | literal | read? |  |
| ? | `/app_api/edith/buyer/ark/coupons/template/finish` | literal | read? |  |
| ? | `/app_api/edith/buyer/ark/create/buyer/permission` | literal | write? |  |
| ? | `/app_api/edith/buyer/ark/draco/coupons` | literal | read? |  |
| ? | `/app_api/edith/buyer/ark/get/cooperation/data` | literal | read? | 见过 |
| ? | `/app_api/edith/buyer/ark/get/cooperation/list` | literal | read? |  |
| ? | `/app_api/edith/buyer/ark/get/coupon/list` | literal | read? |  |
| ? | `/app_api/edith/buyer/ark/plans/query_seller_item_list` | literal | read? |  |
| ? | `/app_api/edith/buyer/ark/plans/shop_common_plan/create` | literal | write? |  |
| ? | `/app_api/edith/buyer/ark/query/permission` | literal | read? |  |
| ? | `/app_api/edith/buyer/ark/seller/biz/popup/info` | literal | read? | 见过 |
| ? | `/app_api/edith/buyer/ark/seller/report/popup/action` | literal | read? |  |
| ? | `/app_api/edith/buyer/ark/sellers/notifications` | literal | read? |  |
| ? | `/app_api/edith/distribute/seller/info` | literal | read? |  |
| ? | `/app_api/edith/distribution/batch_update_distribution_plan` | literal | write? |  |
| ? | `/app_api/edith/distribution/batch_update_distribution_plan_with_task` | literal | write? |  |
| ? | `/app_api/edith/distribution/brand-special/b/v1/buyer/list` | literal | read? |  |
| ? | `/app_api/edith/distribution/brand-special/b/v1/merchant/cancel` | literal | write? |  |
| ? | `/app_api/edith/distribution/brand-special/b/v1/merchant/join` | literal | read? |  |
| ? | `/app_api/edith/distribution/brand-special/b/v1/merchant/join-status` | literal | read? |  |
| ? | `/app_api/edith/distribution/buyer-square/query/hight-value-matching/v2` | literal | read? | 见过 |
| ? | `/app_api/edith/distribution/buyer/square/basic/info/v2` | literal | read? |  |
| ? | `/app_api/edith/distribution/common/whitelist/logic_check_with_extend` | literal | read? |  |
| ? | `/app_api/edith/distribution/commoncheck/byuser` | literal | read? | 见过 |
| ? | `/app_api/edith/distribution/coupon_template/delete` | literal | write? |  |
| ? | `/app_api/edith/distribution/coupon_template/list` | literal | read? |  |
| ? | `/app_api/edith/distribution/coupon_template/upsert` | literal | read? |  |
| ? | `/app_api/edith/distribution/distributor-square/chart/info` | literal | read? |  |
| ? | `/app_api/edith/distribution/distributor-square/distribuitor/detail/fans` | literal | read? |  |
| ? | `/app_api/edith/distribution/distributor-square/distributor/cooperative/item/v2` | literal | read? |  |
| ? | `/app_api/edith/distribution/distributor-square/distributor/detail/live/v2` | literal | read? |  |
| ? | `/app_api/edith/distribution/distributor-square/distributor/live/item/v2` | literal | read? |  |
| ? | `/app_api/edith/distribution/distributor-square/distributor/source/live/v2` | literal | read? |  |
| ? | `/app_api/edith/distribution/distributor-square/distributors-tags` | literal | read? | 见过 |
| ? | `/app_api/edith/distribution/distributor-square/live/buyers` | literal | read? | 见过 |
| ? | `/app_api/edith/distribution/distributor-square/nickname-match` | literal | read? |  |
| ? | `/app_api/edith/distribution/distributor-square/report/exposure` | literal | read? |  |
| ? | `/app_api/edith/distribution/distributor-square/selected-relationship` | literal | read? | 见过 |
| ? | `/app_api/edith/distribution/invite/invitations/v2` | literal | read? |  |
| ? | `/app_api/edith/distribution/invite/invitations/v2/query/new_invitation_num` | literal | read? | 见过 |
| ? | `/app_api/edith/distribution/invite/kols/` | literal | read? |  |
| ? | `/app_api/edith/distribution/invite/kols/invitations` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detai/category_filter` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/board_info` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/commerce_transformation` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/commerce_transformation/cooperation_category` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/commerce_transformation/cooperation_goods` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/commerce_transformation/cooperation_shop` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/fans_buy` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/live_detail/detail` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/live_detail/goods_canvas` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/live_detail/overview` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/live_forecast/detail` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/live_input` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/live_input/data_trend` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/live_order_fans_portrait/overview` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/live_perception` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol_detail/overview` | literal | read? |  |
| ? | `/app_api/edith/distribution/kol/k_intention/live/card/v2` | literal | read? |  |
| ? | `/app_api/edith/distribution/plans/batch_create_plan` | literal | write? |  |
| ? | `/app_api/edith/distribution/plans/batch_update_plan` | literal | write? |  |
| ? | `/app_api/edith/distribution/plans/batch-create-coupons` | literal | write? |  |
| ? | `/app_api/edith/distribution/plans/get_task` | literal | read? |  |
| ? | `/app_api/edith/distribution/plans/operate/coupon` | literal | read? |  |
| ? | `/app_api/edith/distribution/plans/query_plan_list` | literal | read? |  |
| ? | `/app_api/edith/distribution/plans/query_seller_item` | literal | read? |  |
| ? | `/app_api/edith/distribution/plans/quickstart/distribution` | literal | read? |  |
| ? | `/app_api/edith/distribution/query_goods_list` | literal | read? | 见过 |
| ? | `/app_api/edith/distribution/recommend/distributionrate` | literal | read? | 见过 |
| ? | `/app_api/edith/distribution/selection-center/batch-query-buyer-permission` | literal | read? |  |
| ? | `/app_api/edith/distribution/selection-center/buyer/contact/info` | literal | read? |  |
| ? | `/app_api/edith/distribution/selection-center/contact/info/query` | literal | read? |  |
| ? | `/app_api/edith/distribution/selection-center/get_role_permission` | literal | read? | 见过 |
| ? | `/app_api/edith/distribution/selection-center/query/buyer/contact/auth` | literal | read? |  |
| ? | `/app_api/edith/distribution/seller_last_invite_info` | literal | read? |  |
| ? | `/app_api/edith/distribution/sellers/info` | literal | read? |  |
| ? | `/app_api/edith/distribution/sellers/pc/distributor/v1/activity_list` | literal | read? |  |
| ? | `/app_api/edith/distribution/similar/seedbuyers` | literal | read? |  |
| ? | `/app_api/edith/ds/activity/item/list` | literal | read? |  |
| ? | `/app_api/edith/ds/activity/threshold` | literal | read? |  |
| ? | `/app_api/edith/ds/create_common_plan/task/query` | literal | read? |  |
| ? | `/app_api/edith/get/shop/plan` | literal | read? | 见过 |
| ? | `/ark/api/v1/logout` | literal | write? |  |

## ark-app-circle（人群运营/运营计划）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/ark/chaos/seller_member/overall` | literal | read? |  |
| ? | `/api/ark/chaos/seller_member/trend` | literal | read? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| ? | `/api/edith/account` | literal | read? |  |
| ? | `/api/edith/brand_member/coupon/template` | literal | read? |  |
| ? | `/api/edith/brand_member/levels` | literal | read? |  |
| ? | `/api/edith/brand_member/whitelist` | literal | read? |  |
| ? | `/api/edith/business_data` | literal | read? |  |
| ? | `/api/edith/business_data/metric_dictionary/batchsearch` | literal | read? |  |
| ? | `/api/edith/butterfly/data` | literal | read? | 见过 |
| ? | `/api/edith/coupon/curve_data` | literal | read? |  |
| ? | `/api/edith/coupon/data` | literal | read? |  |
| ? | `/api/edith/coupon/templates/v2` | literal | read? |  |
| ? | `/api/edith/crm/activity` | literal | read? |  |
| ? | `/api/edith/crm/activity_cancel` | literal | write? |  |
| ? | `/api/edith/crm/activity_remaining_count` | literal | read? |  |
| ? | `/api/edith/crm/assets/overall` | literal | read? |  |
| ? | `/api/edith/crm/assets/trend` | literal | read? |  |
| ? | `/api/edith/crm/crowd` | literal | read? |  |
| ? | `/api/edith/crm/crowd_estimate` | literal | read? |  |
| ? | `/api/edith/crm/crowd_insight` | literal | read? |  |
| ? | `/api/edith/crm/crowd_v2` | literal | read? |  |
| ? | `/api/edith/crm/crowd/insight` | literal | read? |  |
| ? | `/api/edith/crm/crowd/insight_result` | literal | read? |  |
| ? | `/api/edith/crm/get_vendor_events_serverless` | literal | read? |  |
| ? | `/api/edith/crm/shiva/operation_plans` | literal | read? |  |
| ? | `/api/edith/crm/sms_message_count` | literal | read? |  |
| ? | `/api/edith/crm/sms_template` | literal | read? |  |
| ? | `/api/edith/crm/sms_test_send` | literal | read? |  |
| ? | `/api/edith/crm/user_crowd_asset_config_v2` | literal | read? |  |
| ? | `/api/edith/crm/user_info` | literal | read? |  |
| ? | `/api/edith/data_center` | literal | read? |  |
| ? | `/api/edith/juliet/uno/get_menu_tree` | literal | read? |  |
| ? | `/api/edith/long_task/task/detail` | literal | read? |  |
| ? | `/api/edith/long_task/task/submit` | literal | write? |  |
| ? | `/api/edith/mc/product_activity` | literal | read? |  |
| ? | `/api/edith/mc/product_activity/batch_get` | literal | read? |  |
| ? | `/api/edith/mc/product_activity/finish` | literal | read? |  |
| ? | `/api/edith/mc/product_activity/get` | literal | read? |  |
| ? | `/api/edith/mc/product_activity/search` | literal | read? |  |
| ? | `/api/edith/mc/product_activity/valid` | literal | read? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| ? | `/api/edith/product/search_item` | literal | read? |  |
| ? | `/api/edith/product/search_sku` | literal | read? |  |
| ? | `/api/edith/product/validate_seller_item_light` | literal | read? |  |
| ? | `/api/edith/seller/info` | literal | read? |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| ? | `/api/edith/smc/membership` | literal | read? |  |
| ? | `/api/edith/smc/membership/batch` | literal | read? |  |
| ? | `/api/edith/smc/points_activity` | literal | read? |  |
| ? | `/api/edith/smc/points_activity/` | literal | read? |  |
| ? | `/api/edith/smc/setting/points` | literal | read? |  |
| ? | `/api/edith/smc/settings` | literal | read? |  |
| ? | `/api/edith/smc/templates` | literal | read? |  |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/redcaptcha` | literal | read? |  |
| ? | `/api/redcaptcha/v2/getconfig` | literal | read? | 见过 |
| ? | `/api/sec/v1/sbtsource` | literal | read? | 见过 |
| ? | `/api/sec/v1/scripting` | literal | read? | 见过 |
| ? | `/api/sns/web` | literal | read? |  |
| ? | `/api/store/jpd/main` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/api/v1/long_task/task/detail` | literal | read? |  |
| ? | `/ark/ecrm/operation_plans/` | literal | read? |  |

## sellerark（买点洞察/出海领航协议页）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/user/mobile_code` | literal | read? |  |
| ? | `/api/ark/poros/email/verification` | literal | read? |  |
| ? | `/api/edith/account` | literal | read? |  |
| ? | `/api/edith/account/email/verify_code` | literal | read? |  |
| POST | `/api/edith/ad/campaign/list` | call | read? |  |
| POST | `/api/edith/ad/user/apply/status_v2` | call | write? |  |
| GET | `/api/edith/aigc-publish/edit/font` | call | read |  |
| POST | `/api/edith/aigc-publish/edit/layer/position` | call | write? |  |
| POST | `/api/edith/aigc-publish/edit/template/layer` | call | write? |  |
| ? | `/api/edith/bench/phone-verify-code` | literal | read? |  |
| ? | `/api/edith/bench/system-perms` | literal | read? |  |
| POST | `/api/edith/butterfly/data` | call | read? |  |
| GET | `/api/edith/crowd/creation/check_seller_permission` | call | read |  |
| GET | `/api/edith/crowd/creation/query_create_param` | call | read |  |
| POST | `/api/edith/experiment/flagvalue` | call | read? |  |
| POST | `/api/edith/get_generate_item_content` | call | write? |  |
| POST | `/api/edith/goods-note/topic/create` | call | write? |  |
| POST | `/api/edith/itemopportunity/get_opportunity_info_note_publish` | call | read? |  |
| ? | `/api/edith/juliet/uno/get_menu_tree` | literal | read? |  |
| POST | `/api/edith/merchant/bind/bankaccount` | call | write? |  |
| GET | `/api/edith/merchant/bind/bankaccount/callback` | call | read |  |
| GET | `/api/edith/merchant/bind/payment/status` | call | read |  |
| GET | `/api/edith/merchant/businessletter/export` | call | read |  |
| POST | `/api/edith/merchant/dormant/query/subjectqualificationdraft` | call | read? |  |
| GET | `/api/edith/merchant/estimat/businessletter` | call | read |  |
| ? | `/api/edith/merchant/get/brandandtradequalification` | literal | read? |  |
| GET | `/api/edith/merchant/invitation/option` | call | read |  |
| POST | `/api/edith/merchant/invitation/submit` | call | write? |  |
| GET | `/api/edith/merchant/query/bank/area` | call | read |  |
| GET | `/api/edith/merchant/query/bank/branch` | call | read |  |
| GET | `/api/edith/merchant/query/bank/headquarters` | call | read |  |
| ? | `/api/edith/merchant/query/registerstatement` | literal | read? |  |
| GET | `/api/edith/merchant/query/reusesubjectqualification` | call | read |  |
| ? | `/api/edith/merchant/query/subjectqualificationdraft` | literal | read? |  |
| ? | `/api/edith/merchant/query/wechatuploadqual` | literal | read? |  |
| ? | `/api/edith/merchant/save/subjectqualificationdraft` | literal | write? |  |
| POST | `/api/edith/merchant/unlock/dormant` | call | read? |  |
| POST | `/api/edith/note/aigctask/cancel` | call | write? |  |
| GET | `/api/edith/note/aigctask/query` | call | read |  |
| GET | `/api/edith/note/aigctask/result` | call | read |  |
| POST | `/api/edith/note/batchpreaudit` | call | read? |  |
| POST | `/api/edith/note/get_resource_card_list` | call | read? |  |
| POST | `/api/edith/note/itemplan/images` | call | read? |  |
| POST | `/api/edith/note/opportunity_item_list` | call | read? |  |
| POST | `/api/edith/note/preaudit` | call | read? |  |
| POST | `/api/edith/note/publish` | call | read? |  |
| POST | `/api/edith/note/sellerpoint/aigc` | call | read? |  |
| POST | `/api/edith/note/switch` | call | write? |  |
| ? | `/api/edith/openapi/delete_access_token` | literal | write? |  |
| ? | `/api/edith/openapi/get_app_list` | literal | read? |  |
| ? | `/api/edith/openapi/get_case_list_v2` | literal | read? |  |
| ? | `/api/edith/openapi/get_fuwu_recommendation_v2` | literal | read? |  |
| ? | `/api/edith/openapi/get_fuwu_subscribition` | literal | read? |  |
| ? | `/api/edith/permission/menu/tree/list` | literal | read? |  |
| ? | `/api/edith/permission/role/add` | literal | write? |  |
| ? | `/api/edith/permission/role/delete` | literal | write? |  |
| ? | `/api/edith/permission/role/detail` | literal | read? |  |
| ? | `/api/edith/permission/role/list/seller` | literal | read? |  |
| ? | `/api/edith/permission/role/modify` | literal | write? |  |
| ? | `/api/edith/permission/user/add` | literal | write? |  |
| ? | `/api/edith/permission/user/detail` | literal | read? |  |
| ? | `/api/edith/permission/user/exist` | literal | read? |  |
| ? | `/api/edith/permission/user/list` | literal | read? |  |
| ? | `/api/edith/permission/user/modify` | literal | write? |  |
| ? | `/api/edith/permission/user/state` | literal | read? |  |
| ? | `/api/edith/permission/user/verify/email` | literal | read? |  |
| GET | `/api/edith/precious/liver/apply/get` | call | read |  |
| GET | `/api/edith/precious/liver/apply/option` | call | read |  |
| POST | `/api/edith/precious/liver/apply/submit` | call | write? |  |
| POST | `/api/edith/product/check_user_gray` | call | read? |  |
| POST | `/api/edith/qianfan/crowd/query_recommend_kol` | call | read? |  |
| POST | `/api/edith/qianfan/crowd/search_seller_items` | call | read? |  |
| POST | `/api/edith/qianfan/crowd/trigger_kol_recommend` | call | write? |  |
| POST | `/api/edith/query_crowd_creation_task` | call | read? |  |
| POST | `/api/edith/query_crowd_data_overall` | call | read? |  |
| POST | `/api/edith/query_kol_info_list` | call | read? |  |
| POST | `/api/edith/rights/plan/draw_task` | call | read? |  |
| POST | `/api/edith/save_seller_learning_result` | call | write? |  |
| POST | `/api/edith/seller/activity/register` | call | write? |  |
| GET | `/api/edith/seller/apply/rejectdetail` | call | read |  |
| ? | `/api/edith/seller/change/email` | literal | read? |  |
| POST | `/api/edith/seller/delayshipping/merchantdelayshipppingexcelprecheck` | call | read? |  |
| POST | `/api/edith/seller/delayshipping/querydelayshippingiteminfolist` | call | read? |  |
| GET | `/api/edith/seller/delayshipping/querymerchantdelayshippingconfig` | call | read |  |
| GET | `/api/edith/seller/delayshipping/querymerchantdelayshipppingexcelprecheckresult` | call | read |  |
| GET | `/api/edith/seller/delayshipping/querypromisedlatestshiptimerange` | call | read |  |
| GET | `/api/edith/seller/delayshipping/switch` | call | read |  |
| POST | `/api/edith/seller/delayshipping/updatemerchantdelayshippingconfig` | call | read? |  |
| GET | `/api/edith/seller/detail` | call | read |  |
| POST | `/api/edith/seller/dormant/getdormantapplyinfo` | call | read? |  |
| POST | `/api/edith/seller/dormant/query/baseandbrandcategorydraft` | call | read? |  |
| GET | `/api/edith/seller/editdemosticentrustcompanyapply` | call | read |  |
| POST | `/api/edith/seller/editdemosticentrustcompanyapply` | call | read? |  |
| GET | `/api/edith/seller/editsubjectapply` | call | read |  |
| POST | `/api/edith/seller/editsubjectapply` | call | read? |  |
| ? | `/api/edith/seller/get_all_prof_config` | literal | read? |  |
| GET | `/api/edith/seller/getinvitedlistbysellerid` | call | read |  |
| POST | `/api/edith/seller/incentive/claim_activity_traffic_card` | call | write? |  |
| POST | `/api/edith/seller/incentive/get_effect` | call | read? |  |
| POST | `/api/edith/seller/incentive/list_cards` | call | read? |  |
| POST | `/api/edith/seller/incentive/list_reward_accounts` | call | read? |  |
| POST | `/api/edith/seller/incentive/list_tasks` | call | read? |  |
| POST | `/api/edith/seller/incentive/save_default_reward_acount` | call | write? |  |
| ? | `/api/edith/seller/info` | literal | read? |  |
| ? | `/api/edith/seller/pc/updatepwd` | literal | read? |  |
| ? | `/api/edith/seller/phone/change` | literal | read? |  |
| ? | `/api/edith/seller/publicinfo/upsertv1` | literal | read? |  |
| ? | `/api/edith/seller/publicinfov1` | literal | read? |  |
| POST | `/api/edith/seller/query_friendly_growth_task` | call | read? |  |
| POST | `/api/edith/seller/query_seller_learning_knowledge` | call | read? |  |
| GET | `/api/edith/seller/ranking/get_ranking_page_info` | call | read |  |
| GET | `/api/edith/seller/ranking/page_query_rank` | call | read |  |
| ? | `/api/edith/seller/send/phone/code` | literal | read? |  |
| GET | `/api/edith/seller/subject` | call | read |  |
| GET | `/api/edith/seller/upgrade/query/finishtodo` | call | read |  |
| ? | `/api/edith/seller/verifycode` | literal | read? |  |
| ? | `/api/edith/sellerqms/sellerverification/fileurl` | literal | read? |  |
| ? | `/api/edith/service_market/get_review` | literal | read? |  |
| ? | `/api/edith/servicemarket/create_review` | literal | write? |  |
| POST | `/api/edith/start_generate_item_content` | call | write? |  |
| ? | `/api/edith/upgrade/get_contract` | literal | read? |  |
| ? | `/api/edith/upgrade/sign_contract` | literal | read? |  |
| ? | `/api/edith/upgradeseller/enter` | literal | read? |  |
| ? | `/api/edith/upgradeseller/info` | literal | read? |  |
| ? | `/api/edith/upgradeseller/query_seller_prompts` | literal | read? |  |
| ? | `/api/edith/upgradeseller/subject` | literal | read? |  |
| ? | `/api/edith/upgradeseller/switch` | literal | write? |  |
| ? | `/api/edith/upgradesellerapply/cancel` | literal | write? |  |
| ? | `/api/edith/upgradesellerapply/check` | literal | read? |  |
| ? | `/api/edith/upgradesellerapply/status` | literal | read? |  |
| ? | `/api/edith/upgradesellerapply/types` | literal | read? |  |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/edith/user/bind_phone` | literal | write? |  |
| ? | `/api/edith/zone_info/zones` | literal | read? |  |
| ? | `/api/eros/logout` | literal | write? |  |
| ? | `/api/eros/user/info` | literal | read? |  |
| ? | `/api/life/common/logout` | literal | write? |  |
| GET | `/api/life/common/user/info` | call | read |  |
| POST | `/api/market/customer/consult/by_seller` | call | read? |  |
| POST | `/api/market/customer/consult/get_qr_code/by_seller` | call | read? |  |
| POST | `/api/pgy/crowd/fee/calculate` | call | read? |  |
| ? | `/api/redlife/common/logout` | literal | write? |  |
| GET | `/api/redlife/common/seller/info` | call | read |  |
| ? | `/api/redlife/common/seller/login` | literal | write? |  |
| ? | `/api/redlife/common/ssologin` | literal | read? |  |
| ? | `/api/solar/account/createRechargeOrder` | literal | write? |  |
| ? | `/api/solar/account/getAccount` | literal | read? |  |
| ? | `/api/solar/ark-login` | literal | write? |  |
| POST | `/api/solar/common/sensitive_info_view` | call | read? |  |
| POST | `/api/solar/component/get_all_component` | call | read? |  |
| GET | `/api/solar/cooperator/content/tag_tree` | call | read |  |
| GET | `/api/solar/crowd_creation/` | call | read |  |
| POST | `/api/solar/crowd_creation/create_task_v2` | call | write? |  |
| POST | `/api/solar/crowd_creation/generate_task_no` | call | write? |  |
| GET | `/api/solar/crowd_creation/get_kol_num_levels` | call | read |  |
| GET | `/api/solar/crowd_creation/get_settle_info` | call | read |  |
| GET | `/api/solar/crowd_creation/target_config` | call | read |  |
| ? | `/api/solar/crowd_creation/task_state_counts` | literal | read? |  |
| POST | `/api/solar/crowd_creation/update_task` | call | write? |  |
| ? | `/api/solar/dandelion/index/to_do_and_un_read_msg` | literal | read? |  |
| ? | `/api/solar/kol/get/cooperate/sign` | literal | read? |  |
| GET | `/api/solar/upload/permit` | call | read |  |
| ? | `/api/suez/finance/accountforweb/applyWithdraw` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/createRechargeOrderV2` | literal | write? |  |
| ? | `/api/suez/finance/accountforweb/getAggregateAccount` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/brandCategory/cancelBrandApplyByApplyId` | literal | write? |  |
| ? | `/api/suez/sellerqms/ark/brandCategory/deleteBrandById` | literal | write? |  |
| ? | `/api/suez/sellerqms/ark/brandCategory/expectedCategoryQualification/v2` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/brandCategory/getBrandInfo` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/brandCategory/getDepositByAddedCategoryIds` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/brandCategory/getQualificationRequirement` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/brandCategory/searchBrand` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/brandCategory/searchCategory` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/brandCategory/withdrawBrandApplyByApplyId` | literal | write? |  |
| ? | `/api/suez/sellerqms/ark/ocr/getBuzLicenseInfo` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/qualificationmanage/config/getBrandRequiredQualification` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/sellerFinanceInfo/thirdpartyCompany/genIdentificationCode` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/sellerFinanceInfo/thirdpartyCompany/getCompanyInfoBySellerId` | literal | read? |  |
| ? | `/api/suez/sellerqms/ark/sellerFinanceInfo/thirdpartyCompany/getIdentificationResult` | literal | read? |  |
| ? | `/api/suez/shopClose/shopCloseCheck` | literal | read? |  |
| ? | `/api/suez/sso/account/getAccountInfo` | literal | read? |  |
| ? | `/api/suez/verification/sendPhoneCode` | literal | read? |  |
| ? | `/api/wario/accounts/ref/auth` | literal | read? |  |
| POST | `/api/wind/campaign/update/status` | call | write? |  |
| POST | `/api/wind/note/query_recommend_note` | call | read? |  |
| POST | `/api/wind/r1_material/bind` | call | write? |  |
| POST | `/api/wind/r2/ad/create` | call | write? |  |
| POST | `/api/wind/r2/suggest` | call | read? |  |
| ? | `/ark/brand` | literal | read? |  |
| ? | `/ark/brand/` | literal | read? |  |
| ? | `/ark/finance/company` | literal | read? |  |
| ? | `/ark/finance/company/close` | literal | write? |  |
| ? | `/ark/finance/company/company` | literal | read? |  |
| ? | `/ark/finance/company/delegate` | literal | read? |  |
| ? | `/ark/finance/contract/contract` | literal | read? |  |
| ? | `/ark/finance/invoice_manage` | literal | read? |  |
| ? | `/ark/product/tools` | literal | read? |  |
| GET | `/edith/api/seller` | call | read |  |
| POST | `/edith/api/seller/agreement/getagreement` | call | read? | 见过 |
| POST | `/edith/api/seller/agreement/operate` | call | read? |  |
| POST | `/edith/api/seller/authorization/query/ocr` | call | read? |  |
| POST | `/edith/api/seller/batch_support_traffic` | call | read? |  |
| POST | `/edith/api/seller/brand/add_category` | call | write? |  |
| POST | `/edith/api/seller/brand/brandchangeprecheck` | call | read? |  |
| POST | `/edith/api/seller/brand/cancelbrandcategoryapply` | call | read? |  |
| GET | `/edith/api/seller/brand/category_apply_list` | call | read |  |
| GET | `/edith/api/seller/brand/category_rectify` | call | read |  |
| POST | `/edith/api/seller/brand/delete_category` | call | write? |  |
| POST | `/edith/api/seller/brand/deletebrandbybrandid` | call | read? |  |
| POST | `/edith/api/seller/brand/getaddcategorydepositlist` | call | read? |  |
| POST | `/edith/api/seller/brand/getbrandspecialqualificaitongroupmap` | call | read? |  |
| POST | `/edith/api/seller/brand/getbrandspecialtype` | call | read? |  |
| POST | `/edith/api/seller/brand/getmerchantbrandapplyinfo` | call | read? |  |
| POST | `/edith/api/seller/brand/getmerchantbrandapplylist` | call | read? |  |
| POST | `/edith/api/seller/brand/getmerchantcategoryqualificationconfig` | call | read? |  |
| POST | `/edith/api/seller/brand/getmerchantdetailbrandinfo` | call | read? |  |
| POST | `/edith/api/seller/brand/getmerchantsimplebrandinfolist` | call | read? |  |
| POST | `/edith/api/seller/brand/getmodulequalificationconfig` | call | read? |  |
| GET | `/edith/api/seller/brand/query_catgeory_qualification_simple_list` | call | read |  |
| POST | `/edith/api/seller/brand/savebrandbaseinfo` | call | read? |  |
| POST | `/edith/api/seller/brand/savebrandqualification` | call | read? |  |
| POST | `/edith/api/seller/brand/savecategoryandqualification` | call | read? |  |
| GET | `/edith/api/seller/brand/search` | call | read |  |
| POST | `/edith/api/seller/brand/update_category_qualification` | call | write? |  |
| POST | `/edith/api/seller/brand/updatebrand` | call | read? |  |
| POST | `/edith/api/seller/brand/withdrawbrandcategoryapply` | call | read? |  |
| POST | `/edith/api/seller/businesslicense/ocr` | call | read? |  |
| POST | `/edith/api/seller/cancel_create_item_plan` | call | write? |  |
| ? | `/edith/api/seller/check_category` | literal | read? |  |
| GET | `/edith/api/seller/check_seller_is_in_gray` | call | read | 见过 |
| GET | `/edith/api/seller/check/has/risk` | call | read |  |
| ? | `/edith/api/seller/check/identityelements` | literal | read? |  |
| ? | `/edith/api/seller/check/sellername` | literal | read? |  |
| GET | `/edith/api/seller/checkhasdepositinfo` | call | read |  |
| ? | `/edith/api/seller/collapsecategoryselectinfo` | literal | read? |  |
| GET | `/edith/api/seller/common/query_hit_gray` | call | read | 见过 |
| POST | `/edith/api/seller/config/getsellertypeconfig` | call | read? |  |
| POST | `/edith/api/seller/confirm_create_item_plan` | call | write? |  |
| POST | `/edith/api/seller/create_item_plan` | call | write? |  |
| GET | `/edith/api/seller/create_item_plan_validation` | call | read |  |
| POST | `/edith/api/seller/create_item_simple_ads_plan` | call | write? |  |
| POST | `/edith/api/seller/dormant/save/baseandbrandcategoryraft` | call | write? |  |
| POST | `/edith/api/seller/dormant/withdraw` | call | read? |  |
| POST | `/edith/api/seller/end_item_plan` | call | read? |  |
| POST | `/edith/api/seller/fillinvitedcategoryapply` | call | read? |  |
| POST | `/edith/api/seller/finance/query_bind_card` | call | write? |  |
| POST | `/edith/api/seller/finance/return_deposit` | call | read? |  |
| POST | `/edith/api/seller/fuwushang/auth/grant_data_auth` | call | read? |  |
| POST | `/edith/api/seller/fuwushang/auth/reject_data_auth` | call | read? |  |
| POST | `/edith/api/seller/fuwushang/auth/revoke_data_auth` | call | read? |  |
| POST | `/edith/api/seller/fuwushang/invitation/accept` | call | read? |  |
| GET | `/edith/api/seller/fuwushang/invitation/query_detail` | call | read |  |
| POST | `/edith/api/seller/fuwushang/seller/agree_bind_relation_by_seller` | call | write? |  |
| POST | `/edith/api/seller/fuwushang/seller/apply_unbind_relation_by_seller` | call | write? |  |
| POST | `/edith/api/seller/fuwushang/seller/query_bind_relation_by_seller` | call | write? |  |
| POST | `/edith/api/seller/fuwushang/seller/query_bind_relation_log` | call | write? |  |
| POST | `/edith/api/seller/fuwushang/seller/reject_bind_relation_by_seller` | call | write? |  |
| POST | `/edith/api/seller/get_benchmark_seller_for_unfriendly_seller` | call | read? |  |
| POST | `/edith/api/seller/get_can_test_item_list` | call | read? |  |
| GET | `/edith/api/seller/get_category_demand_list` | call | read | 见过 |
| POST | `/edith/api/seller/get_category_tree_for_buy_point` | call | read? | 见过 |
| GET | `/edith/api/seller/get_creative_word_group_and_task_id` | call | read |  |
| POST | `/edith/api/seller/get_crowd_feature_by_crowd_id` | call | read? |  |
| GET | `/edith/api/seller/get_crowd_list_by_demand` | call | read |  |
| GET | `/edith/api/seller/get_crowd_profile_detail_result` | call | read |  |
| POST | `/edith/api/seller/get_crowdinfo_list_by_inspiration` | call | read? |  |
| GET | `/edith/api/seller/get_demand_detail` | call | read | 见过 |
| POST | `/edith/api/seller/get_item_info_list` | call | read? |  |
| GET | `/edith/api/seller/get_item_plan_list` | call | read |  |
| GET | `/edith/api/seller/get_item_plan_status_info` | call | read |  |
| GET | `/edith/api/seller/get_item_plan_status_statistics` | call | read |  |
| GET | `/edith/api/seller/get_note_list` | call | read |  |
| GET | `/edith/api/seller/get_popup_info` | call | read |  |
| GET | `/edith/api/seller/get_recommend_test_item` | call | read |  |
| ? | `/edith/api/seller/get/categoryqualificationconfig` | literal | read? |  |
| ? | `/edith/api/seller/get/modulequalificationconfig` | literal | read? |  |
| ? | `/edith/api/seller/get/professionalbycategory` | literal | read? |  |
| ? | `/edith/api/seller/get/professionalqualificationconfig` | literal | read? |  |
| ? | `/edith/api/seller/get/professionalscope` | literal | read? |  |
| GET | `/edith/api/seller/getconsultformbyseller` | call | read |  |
| GET | `/edith/api/seller/getconsultqrcodebyseller` | call | read |  |
| POST | `/edith/api/seller/getinvitedcategorydetailapply` | call | read? |  |
| ? | `/edith/api/seller/getprobrandqualification` | literal | read? |  |
| GET | `/edith/api/seller/nameavatar/apply` | call | read |  |
| POST | `/edith/api/seller/nameavatar/apply` | call | write? |  |
| POST | `/edith/api/seller/newmerchant/publicinfo` | call | read? |  |
| GET | `/edith/api/seller/newmerchant/tododetail` | call | read |  |
| GET | `/edith/api/seller/page_query_category` | call | read |  |
| GET | `/edith/api/seller/polling_note` | call | read |  |
| POST | `/edith/api/seller/qualification/get_code_mapping` | call | read? | 见过 |
| POST | `/edith/api/seller/query_boost_live_info` | call | read? |  |
| POST | `/edith/api/seller/query_boost_note_info` | call | read? |  |
| POST | `/edith/api/seller/query_business_diagnosis_info` | call | read? |  |
| POST | `/edith/api/seller/query_business_tip` | call | read? |  |
| GET | `/edith/api/seller/query_category_apply` | call | read |  |
| POST | `/edith/api/seller/query_commission_info_and_advice` | call | read? |  |
| POST | `/edith/api/seller/query_commission_reduction_order_list` | call | read? |  |
| POST | `/edith/api/seller/query_item_plan_data_after_ads_plan` | call | read? |  |
| GET | `/edith/api/seller/query_note_for_selling_point` | call | read | 见过 |
| POST | `/edith/api/seller/query_potential_items_by_item_plan` | call | read? |  |
| POST | `/edith/api/seller/query_quality_merchant_type` | call | read? | 见过 |
| POST | `/edith/api/seller/query_quality_seller_lesson` | call | read? |  |
| POST | `/edith/api/seller/query_quality_standard` | call | read? |  |
| GET | `/edith/api/seller/query_seller_prompt_feedback_config` | call | read |  |
| ? | `/edith/api/seller/query_seller_prompts` | literal | read? |  |
| POST | `/edith/api/seller/query/bank/branch` | call | read? |  |
| ? | `/edith/api/seller/query/baseandbrandcategorydraft` | literal | read? |  |
| ? | `/edith/api/seller/query/category` | literal | read? |  |
| GET | `/edith/api/seller/query/countrylist` | call | read |  |
| POST | `/edith/api/seller/query/depositcalculate` | call | read? |  |
| ? | `/edith/api/seller/query/faceverify/applyorder` | literal | read? |  |
| ? | `/edith/api/seller/query/faceverify/result` | literal | read? |  |
| ? | `/edith/api/seller/query/limited_category` | literal | read? |  |
| GET | `/edith/api/seller/query/searchcategory` | call | read |  |
| ? | `/edith/api/seller/query/user_name_options` | literal | read? |  |
| POST | `/edith/api/seller/realname/threeelements` | call | read? |  |
| POST | `/edith/api/seller/release_finance_statement` | call | read? |  |
| POST | `/edith/api/seller/resubmitcompanychange` | call | read? |  |
| ? | `/edith/api/seller/save/baseandbrandcategoryraft` | literal | write? |  |
| POST | `/edith/api/seller/search_items_by_leaf_category` | call | read? |  |
| POST | `/edith/api/seller/search_leaf_category_nodes_for_buy_point` | call | read? |  |
| ? | `/edith/api/seller/seller_company_change/check_new_company_valid` | literal | read? |  |
| ? | `/edith/api/seller/seller_company_change/confirm_company_change_agreement` | literal | write? |  |
| ? | `/edith/api/seller/seller_company_change/confirm_new_company_change_agreement` | literal | write? |  |
| ? | `/edith/api/seller/seller_company_change/confirm_seller_account` | literal | write? |  |
| ? | `/edith/api/seller/seller_company_change/is_company_change_access` | literal | read? |  |
| ? | `/edith/api/seller/seller_company_change/query_apply_status` | literal | write? |  |
| ? | `/edith/api/seller/seller_company_change/query_company_info` | literal | read? |  |
| ? | `/edith/api/seller/seller_company_change/query_pre_check_list` | literal | read? |  |
| ? | `/edith/api/seller/seller_company_change/refresh_apply_status` | literal | write? |  |
| ? | `/edith/api/seller/seller_company_change/submit_apply` | literal | write? |  |
| POST | `/edith/api/seller/seller_company_change/unbind_seller_regist` | call | read? |  |
| ? | `/edith/api/seller/seller_company_change/withdraw_apply` | literal | write? |  |
| POST | `/edith/api/seller/send/verificationcode` | call | read? |  |
| POST | `/edith/api/seller/sendmaskedverifycode` | call | read? |  |
| POST | `/edith/api/seller/shop_close/apply_refund` | call | write? |  |
| POST | `/edith/api/seller/shop_close/confirm_pre_check` | call | read? |  |
| POST | `/edith/api/seller/shop_close/get_seller_bussiness_data` | call | write? |  |
| POST | `/edith/api/seller/shop_close/get_shop_agreement` | call | write? |  |
| POST | `/edith/api/seller/shop_close/get_shop_close_reasons` | call | write? |  |
| POST | `/edith/api/seller/shop_close/query_finance_info` | call | read? |  |
| POST | `/edith/api/seller/shop_close/query_shop_close_apply` | call | write? |  |
| POST | `/edith/api/seller/shop_close/sign_shop_close_agreement` | call | write? |  |
| POST | `/edith/api/seller/shop_close/verify_identify` | call | write? |  |
| POST | `/edith/api/seller/shop_info/get_common_tools` | call | read? |  |
| POST | `/edith/api/seller/shop/query_banner_info` | call | read? |  |
| POST | `/edith/api/seller/shop/query_seller_base_info` | call | read? |  |
| POST | `/edith/api/seller/shopclose/cancel` | call | write? |  |
| POST | `/edith/api/seller/shopclose/sendphonecode` | call | read? |  |
| POST | `/edith/api/seller/shopclose/start` | call | read? |  |
| POST | `/edith/api/seller/shopclose/unbind_kos_relation` | call | read? |  |
| POST | `/edith/api/seller/submit_shop_close_apply` | call | write? |  |
| POST | `/edith/api/seller/support_traffic` | call | read? |  |
| GET | `/edith/api/seller/update/namecheck` | call | read |  |
| POST | `/edith/api/seller/upgrade/cancel` | call | write? |  |
| ? | `/edith/api/seller/upgrade/check/verificationcode` | literal | read? |  |
| POST | `/edith/api/seller/upgrade/confirm_account_info` | call | read? |  |
| GET | `/edith/api/seller/upgrade/contract/download` | call | read |  |
| GET | `/edith/api/seller/upgrade/contract/preview` | call | read |  |
| GET | `/edith/api/seller/upgrade/depositdetail` | call | read |  |
| GET | `/edith/api/seller/upgrade/getdepositinfo` | call | read |  |
| POST | `/edith/api/seller/upgrade/judgeinwhitelist` | call | read? |  |
| ? | `/edith/api/seller/upgrade/muti_first_category_entrance` | literal | read? |  |
| GET | `/edith/api/seller/upgrade/professional/pay/qrcode` | call | read |  |
| ? | `/edith/api/seller/upgrade/query_category_by_status` | literal | read? |  |
| GET | `/edith/api/seller/upgrade/query/pre_check_list` | call | read |  |
| GET | `/edith/api/seller/upgrade/query/probusinessletter` | call | read |  |
| ? | `/edith/api/seller/upgrade/query/sellertype` | literal | read? |  |
| GET | `/edith/api/seller/upgrade/query/subjectdraft` | call | read |  |
| POST | `/edith/api/seller/upgrade/reminder` | call | read? |  |
| POST | `/edith/api/seller/upgrade/resubmit` | call | read? |  |
| POST | `/edith/api/seller/upgrade/save/principletype` | call | write? |  |
| POST | `/edith/api/seller/upgrade/save/probusinessletter` | call | write? |  |
| POST | `/edith/api/seller/upgrade/save/subjectqualificationdraft` | call | write? |  |
| POST | `/edith/api/seller/upgrade/save/subjectransfernfo` | call | write? |  |
| POST | `/edith/api/seller/upgrade/sign/appicationform` | call | read? |  |
| POST | `/edith/api/seller/upgrade/sign/contract` | call | read? |  |
| POST | `/edith/api/seller/upgrade/submitapply` | call | read? |  |
| POST | `/edith/api/seller/upgrade/withdraw` | call | read? |  |
| GET | `/edith/api/seller/upgradepro/info` | call | read |  |
| GET | `/edith/api/seller/upgradev2/query/apply` | call | read |  |
| GET | `/edith/api/seller/user/info` | call | read |  |
| POST | `/web_api/sns/v1/search/topic` | call | read? |  |
| POST | `/web_api/sns/v1/search/user_info` | call | read? |  |

## ark-app-barley（店铺装修）

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| ? | `/api/edith/account` | literal | read? |  |
| ? | `/api/edith/campaign/red_label/seller` | literal | read? |  |
| ? | `/api/edith/campaign/red_label/seller/audit` | literal | read? |  |
| ? | `/api/edith/juliet/uno/get_menu_tree` | literal | read? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| GET | `/api/edith/product/get_seller_marketable_categories` | call | read |  |
| ? | `/api/edith/seller/custom_category` | literal | read? |  |
| POST | `/api/edith/seller/custom_category/item_list` | call | read? |  |
| GET | `/api/edith/seller/custom_category/v2` | call | read |  |
| PUT | `/api/edith/seller/custom_category/v2` | call | read? |  |
| ? | `/api/edith/seller/info` | literal | read? |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| ? | `/api/edith/seller/series/add` | literal | write? |  |
| ? | `/api/edith/seller/series/append` | literal | read? |  |
| ? | `/api/edith/seller/series/content` | literal | read? |  |
| ? | `/api/edith/seller/series/delete` | literal | write? |  |
| ? | `/api/edith/seller/series/list` | literal | read? |  |
| ? | `/api/edith/seller/series/order` | literal | read? |  |
| ? | `/api/edith/seller/series/update` | literal | write? |  |
| ? | `/api/edith/seller/topic_goods/swap_order` | literal | read? |  |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/redcaptcha` | literal | read? |  |
| ? | `/api/redcaptcha/v2/getconfig` | literal | read? | 见过 |
| ? | `/api/sec/v1/sbtsource` | literal | read? | 见过 |
| ? | `/api/sec/v1/scripting` | literal | read? | 见过 |
| ? | `/api/sns/web` | literal | read? |  |
| ? | `/api/store/jpd/main` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| GET | `/ark/api/v1/long_task/task/detail` | call | read |  |
| POST | `/ark/api/v1/long_task/task/submit` | call | write? |  |
| ? | `/ark/api/v1/product/spus_list` | literal | read? |  |
| ? | `/ark/promotion/portal` | literal | read? |  |
| ? | `/edith/api/seller/item_list` | literal | read? |  |
| ? | `/edith/api/seller/pc/classfication/commit_draft` | literal | read? |  |
| ? | `/edith/api/seller/pc/classfication/init_draft` | literal | read? |  |
| ? | `/edith/api/seller/pc/classification_info/add` | literal | write? |  |
| ? | `/edith/api/seller/pc/classification_info/del` | literal | write? |  |
| ? | `/edith/api/seller/pc/classification_info/move` | literal | read? |  |
| ? | `/edith/api/seller/pc/classification_info/tips` | literal | read? |  |
| ? | `/edith/api/seller/pc/classification_infos/get` | literal | read? |  |
| ? | `/edith/api/seller/pc/classification_items/clear` | literal | read? |  |
| ? | `/edith/api/seller/pc/classification/ai/button` | literal | read? |  |
| ? | `/edith/api/seller/pc/classification/ai/close/generate` | literal | write? |  |
| ? | `/edith/api/seller/pc/classification/modify` | literal | write? |  |
| ? | `/edith/api/seller/pc/items/search/v2` | literal | read? |  |
| ? | `/edith/api/seller/pc/on_shelf_item_info/get` | literal | read? |  |
| ? | `/edith/api/seller/pc/publish/categories/get` | literal | read? |  |
| ? | `/edith/api/seller/pc/seller_tab_infos/get` | literal | read? | 见过 |
| ? | `/edith/api/seller/topic_goods` | literal | read? |  |
| ? | `/edith/api/seller/topic_goods/` | literal | read? |  |
| ? | `/edith/api/seller/topic_goods/copy` | literal | read? |  |
| ? | `/edith/api/seller/topic_goods/disable` | literal | read? |  |
| ? | `/edith/api/seller/topic_goods/enable` | literal | read? |  |
| ? | `/edith/api/seller/topic_goods/list` | literal | read? |  |
| ? | `/edith/api/seller/topic_goods/priority` | literal | read? |  |

## fulfillmentserviceark

| 方法 | 路径 | 证据 | 读/写 | 抓包 |
|---|---|---|---|---|
| ? | `/api/ark/chaos/permission/seller/login` | literal | write? |  |
| ? | `/api/cas/customer/web/ticket-granting-ticket` | literal | read? |  |
| ? | `/api/edith/after_sales/seller_address` | literal | read? |  |
| POST | `/api/edith/after-sales/ark_return_reasons` | call | read? |  |
| ? | `/api/edith/after-sales/assistant/create` | literal | write? |  |
| ? | `/api/edith/after-sales/assistant/update` | literal | write? |  |
| POST | `/api/edith/after-sales/audit/{param}` | call | read? |  |
| ? | `/api/edith/after-sales/audit/default-address/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/batch/audit` | literal | read? |  |
| POST | `/api/edith/after-sales/create_negotiate` | call | write? |  |
| ? | `/api/edith/after-sales/decrypt_user_info` | literal | read? |  |
| POST | `/api/edith/after-sales/delay/handle` | call | read? |  |
| ? | `/api/edith/after-sales/exchange/express` | literal | read? |  |
| ? | `/api/edith/after-sales/get_unshipped_aftersale/v1` | literal | read? |  |
| GET | `/api/edith/after-sales/query_negotiate_scene_template` | call | read |  |
| ? | `/api/edith/after-sales/receive_and_ship` | literal | read? |  |
| GET | `/api/edith/after-sales/reject-reasons/{param}` | call | read |  |
| GET | `/api/edith/after-sales/reject-reasons/{param}/v2` | call | read |  |
| POST | `/api/edith/after-sales/reject-warning-check` | call | read? |  |
| GET | `/api/edith/after-sales/returns_v3/{param}` | call | read |  |
| POST | `/api/edith/after-sales/returns/:returns_id/reception/delay` | call | read? |  |
| POST | `/api/edith/after-sales/returns/{param}/reception/reject` | call | read? |  |
| ? | `/api/edith/after-sales/returns/async-export/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/companies/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/export` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/return-reasons/v1` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/transfer` | literal | read? |  |
| ? | `/api/edith/after-sales/returns/v3` | literal | read? |  |
| ? | `/api/edith/after-sales/seller_tags` | literal | read? |  |
| ? | `/api/edith/after-sales/sign_auto_receive` | literal | read? |  |
| POST | `/api/edith/after-sales/update_negotiate` | call | write? |  |
| ? | `/api/edith/assistant/execute_summary` | literal | read? |  |
| ? | `/api/edith/assistant/query_assistant_strategy` | literal | read? |  |
| ? | `/api/edith/assistant/template` | literal | read? |  |
| ? | `/api/edith/business_data` | literal | read? |  |
| ? | `/api/edith/compensation` | literal | read? |  |
| ? | `/api/edith/compensation/operators` | literal | read? |  |
| ? | `/api/edith/compensation/pre_check` | literal | read? |  |
| ? | `/api/edith/compensation/reasons` | literal | read? |  |
| ? | `/api/edith/compensation/reminder` | literal | read? |  |
| ? | `/api/edith/compensations` | literal | read? |  |
| ? | `/api/edith/data_center` | literal | read? |  |
| ? | `/api/edith/execeopenaftersale` | literal | read? |  |
| ? | `/api/edith/fast_refund/get_fast_refund` | literal | read? |  |
| ? | `/api/edith/fast_refund/set_fast_refund` | literal | write? |  |
| POST | `/api/edith/freight_insurance/switch` | call | write? |  |
| GET | `/api/edith/fulfillment_data/get_seller_guarantee_content` | call | read |  |
| ? | `/api/edith/fulfillment-data/address_strategy/create_strategy` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/delete_strategy` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/get_strategy` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/page_strategy` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/search_sku` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/address_strategy/update_strategy` | literal | write? |  |
| GET | `/api/edith/fulfillment-data/carraige_insurance/list` | call | read |  |
| GET | `/api/edith/fulfillment-data/carriage_insurance/check` | call | read |  |
| GET | `/api/edith/fulfillment-data/carriage_insurance/notice` | call | read | 见过 |
| GET | `/api/edith/fulfillment-data/carriage_insurance/paltform_statistics` | call | read | 见过 |
| GET | `/api/edith/fulfillment-data/carriage_insurance/seller_statistics` | call | read | 见过 |
| ? | `/api/edith/fulfillment-data/decrypt/apply_decrypt_quota` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/decrypt/page_decrypt_flow` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/decrypt/page_decrypt_withdraw_apply` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/get_seller_encourage_order_info` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/list_delivery_encourage_sku_info` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/delivery_encourage/set_sku_delivery_time` | literal | write? |  |
| ? | `/api/edith/fulfillment-data/fake_one_compensate_four` | literal | read? |  |
| ? | `/api/edith/fulfillment-data/fake_one_compensate_four/check` | literal | read? |  |
| GET | `/api/edith/fulfillment-data/freight_insurance/get_activity_data` | call | read |  |
| GET | `/api/edith/fulfillment-data/freight_insurance/get_seller_carriage_insurance_v2` | call | read | 见过 |
| GET | `/api/edith/fulfillment-data/get_seller_damage_compensate` | call | read |  |
| ? | `/api/edith/fulfillment-data/insurance/list` | literal | read? |  |
| GET | `/api/edith/fulfillment-data/insurance/list_cancel_reason` | call | read | 见过 |
| POST | `/api/edith/fulfillment-data/item/switch` | call | write? |  |
| GET | `/api/edith/fulfillment-data/items` | call | read |  |
| POST | `/api/edith/fulfillment-data/list_seller_operation_log` | call | read? |  |
| GET | `/api/edith/fulfillment-data/premium` | call | read |  |
| GET | `/api/edith/fulfillment-data/privilege_activity` | call | read | 见过 |
| POST | `/api/edith/fulfillment-data/set_seller_damage_compensate` | call | write? |  |
| GET | `/api/edith/fulfillment-data/tab` | call | read | 见过 |
| POST | `/api/edith/fulfillment-data/upgrade_annual_frame` | call | read? |  |
| ? | `/api/edith/fulfillment-info/authentic/batch` | literal | read? |  |
| ? | `/api/edith/fulfillment-info/search_seller_sku` | literal | read? |  |
| ? | `/api/edith/fulfillment-info/secure_purchase_status` | literal | read? |  |
| ? | `/api/edith/fulfillment/abnormal_order/query` | literal | read? |  |
| ? | `/api/edith/fulfillment/abnormal/overview` | literal | read? |  |
| ? | `/api/edith/fulfillment/change_order_price` | literal | read? |  |
| ? | `/api/edith/fulfillment/check_order_change_price_support` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/get_loading_detail` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/get_loading_page` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/remove_loading` | literal | write? |  |
| ? | `/api/edith/fulfillment/cross_broder/ship_loading` | literal | read? |  |
| ? | `/api/edith/fulfillment/cross_broder/upload_loading` | literal | write? |  |
| ? | `/api/edith/fulfillment/delivery_address` | literal | read? |  |
| ? | `/api/edith/fulfillment/electron_bill/cancel_electron_bill` | literal | write? |  |
| ? | `/api/edith/fulfillment/electron_bill/print_electron_bill` | literal | read? |  |
| ? | `/api/edith/fulfillment/electron_bill/reprint_electron_bill` | literal | read? |  |
| ? | `/api/edith/fulfillment/file/start_async` | literal | read? |  |
| ? | `/api/edith/fulfillment/file/watch_async` | literal | read? |  |
| ? | `/api/edith/fulfillment/gray_seller_config` | literal | read? |  |
| ? | `/api/edith/fulfillment/mark/history` | literal | read? |  |
| ? | `/api/edith/fulfillment/merge_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/merge_online_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/merge/page` | literal | read? |  |
| ? | `/api/edith/fulfillment/online_express_company` | literal | read? |  |
| ? | `/api/edith/fulfillment/operation_log` | literal | read? |  |
| ? | `/api/edith/fulfillment/order_delivering_api` | literal | read? |  |
| ? | `/api/edith/fulfillment/order_unpack_delivering_api` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/add_manual_order` | literal | write? |  |
| ? | `/api/edith/fulfillment/order/allocate_express_delivering` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/count` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/delete_manual_order` | literal | write? |  |
| ? | `/api/edith/fulfillment/order/detail` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/mark` | literal | read? |  |
| ? | `/api/edith/fulfillment/order/page` | literal | read? |  |
| POST | `/api/edith/fulfillment/order/parse_address` | call | read? |  |
| ? | `/api/edith/fulfillment/order/update_manual_order_receiver_address` | literal | write? |  |
| ? | `/api/edith/fulfillment/order/update_multi_express` | literal | write? |  |
| POST | `/api/edith/fulfillment/pre_check_before_delivery` | call | read? |  |
| ? | `/api/edith/fulfillment/seller_gray` | literal | read? |  |
| ? | `/api/edith/fulfillment/single_online_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/split_online_delivery` | literal | read? |  |
| ? | `/api/edith/fulfillment/tool/file/start_export` | literal | read? |  |
| ? | `/api/edith/fulfillment/tool/file/watch_export` | literal | read? |  |
| POST | `/api/edith/fulfillment/update_address` | call | write? |  |
| ? | `/api/edith/fulfillment/work_order/merge_work_order` | literal | read? |  |
| ? | `/api/edith/fulfillment/work_order/split_work_order` | literal | read? |  |
| ? | `/api/edith/fulfillment/work_order/user_info_plaintext` | literal | read? |  |
| ? | `/api/edith/fulfillment/workorder/list` | literal | read? |  |
| ? | `/api/edith/fulfillment/workorder/mergeable_list` | literal | read? |  |
| ? | `/api/edith/fulfillment/workorder/work_order_ids` | literal | read? |  |
| ? | `/api/edith/kv/common` | literal | read? | 见过 |
| ? | `/api/edith/logistics_tool/cities` | literal | read? |  |
| ? | `/api/edith/logistics_tool/countries` | literal | read? |  |
| ? | `/api/edith/logistics_tool/plans` | literal | read? |  |
| ? | `/api/edith/logistics_tool/plans_v1` | literal | read? |  |
| ? | `/api/edith/logistics_tool/plans/detail` | literal | read? |  |
| ? | `/api/edith/logistics_tool/provinces` | literal | read? |  |
| ? | `/api/edith/logistics_tool/strategy/get` | literal | read? |  |
| ? | `/api/edith/logistics_tool/strategy/remove` | literal | write? |  |
| ? | `/api/edith/logistics_tool/strategy/upsert` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/create` | literal | write? |  |
| ? | `/api/edith/logistics_tool/template/get_list` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/get_one` | literal | read? |  |
| ? | `/api/edith/logistics_tool/template/update_v1` | literal | write? |  |
| ? | `/api/edith/logistics/abnormal/count` | literal | read? |  |
| ? | `/api/edith/logistics/abnormal/mark` | literal | read? |  |
| ? | `/api/edith/logistics/abnormal/query` | literal | read? |  |
| ? | `/api/edith/logistics/service/change/log/query` | literal | read? |  |
| ? | `/api/edith/logistics/service/fee/list/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/list/query/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/product/list/query` | literal | read? |  |
| ? | `/api/edith/logistics/service/quote/query/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/subscribe/delivery` | literal | read? |  |
| ? | `/api/edith/logistics/service/subscribe/list/query/delivery` | literal | read? |  |
| ? | `/api/edith/merchant_tools/gray_seller_config` | literal | read? |  |
| ? | `/api/edith/micro_remittance/switch` | literal | write? |  |
| ? | `/api/edith/open/seller/login` | literal | write? |  |
| ? | `/api/edith/open/seller/logout` | literal | write? |  |
| ? | `/api/edith/open/ssologin` | literal | write? |  |
| ? | `/api/edith/order/predict_express_company` | literal | read? |  |
| ? | `/api/edith/package/logistics/companies` | literal | read? |  |
| ? | `/api/edith/pickup/order/cancel` | literal | write? |  |
| ? | `/api/edith/pickup/order/list` | literal | read? |  |
| ? | `/api/edith/product/seller_marketable_categories` | literal | read? |  |
| ? | `/api/edith/save_multi_express_v2` | literal | write? |  |
| ? | `/api/edith/seller_address_records` | literal | read? |  |
| ? | `/api/edith/seller_address_records/seller` | literal | read? |  |
| ? | `/api/edith/seller/info/v2` | literal | read? | 见过 |
| GET | `/api/edith/sltms/pre_check_open_carriage_insurance` | call | read |  |
| ? | `/api/edith/upload/web/permit` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/account/info` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/address_subscribe_check` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/apply_multibrand_partner_subscription` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/delivery_branch` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/delivery_company` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/list/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/partner_subscribe` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/partner_subscribe/cancle` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_account_balance_list` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_applied_partner_list` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_customer_code_contact` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/query_customer_code_valid` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/send_verify_code` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/service/apply` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/service/cancel` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/service/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/template/config/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/template/cp/group` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/template/create` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/template/delete` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/template/query` | literal | read? |  |
| ? | `/api/edith/v1/electronic_bill/template/update` | literal | write? |  |
| ? | `/api/edith/v1/electronic_bill/verify_code` | literal | read? |  |
| ? | `/api/edith/work_order/delivery` | literal | read? |  |
| ? | `/api/edith/zone_info/list_mobile_country_zone_code` | literal | read? |  |
| ? | `/api/edith/zone_info/zones` | literal | read? |  |
| ? | `/ark/api/v1/assistant/change_status` | literal | read? |  |
| ? | `/ark/api/v1/assistant/execute_record` | literal | read? |  |
| ? | `/ark/api/v1/logout` | literal | write? |  |
| ? | `/ark/api/v1/package/arbitration` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal/excel` | literal | read? |  |
| ? | `/ark/api/v1/package/fulfillment/abnormal/excel/watch` | literal | read? |  |
| ? | `/ark/api/v1/package/order-package/page` | literal | read? |  |
| ? | `/ark/api/v1/package/page/export` | literal | read? |  |
| ? | `/ark/api/v1/package/page/export/task_status` | literal | read? |  |
| ? | `/ark/api/v1/package/page/get_all` | literal | read? |  |
| ? | `/ark/api/v1/package/seller/v3` | literal | read? |  |
| ? | `/ark/api/v1/package/tracking` | literal | read? |  |
| ? | `/ark/api/v1/zone/provinces` | literal | read? |  |
| ? | `/ark/authorization` | literal | read? |  |
| ? | `/edith/api/seller` | literal | read? |  |
| ? | `/edith/api/seller/agreement/sealrecord` | literal | read? |  |
| ? | `/edith/api/seller/agreement/template` | literal | read? |  |


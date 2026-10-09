# 抖音系接口目录（由阿明参数表生成）

> 生成：`node tools/extract-aming.mjs`，来源 `阿明-全接口参数全榨表.md`（阿明查查扩展 v2.0.390 解混淆，2026-06-09 整理）。不要手改，改脚本后重新生成。
> 「读/写」按功能描述推测，「类别」按主机与描述推测；以真实抓包为准。参数与备注全文见 `reference/aming-dy-endpoints.json`。

类别：`platform` 平台接口；`aming` 阿明或知数查查自己的后端；`third-party` 第三方；`page-link` 页面跳转链接、不是接口。

| 模块 | 接口数 | platform（读 / 写） | aming | third-party | page-link |
|---|---|---|---|---|---|
| dy-ztc 千川 | 131 | 108（84 / 24） | 19 | 0 | 4 |
| dy-vue 罗盘数据 | 256 | 248（248 / 0） | 3 | 0 | 5 |
| dy-doudian 抖店 | 44 | 39（26 / 13） | 0 | 1 | 4 |
| dy-buyin 巨量百应 | 75 | 53（47 / 6） | 17 | 0 | 5 |
| dy-haohuo 抖音好货 | 13 | 6（6 / 0） | 4 | 1 | 2 |

## dy-ztc 千川（131）

| 方法 | 主机 | 路径 | 功能 | 读/写 | 类别 |
|---|---|---|---|---|---|
| POST | qianchuan.jinritemai.com | `/ad/api/creation/v1/ad/create` | 创建广告计划(千川 ad/create) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/creation/v1/roi2-goal/batch-get-suggestion` | ROI2.0目标批量获取出价建议 | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/data/v1/common/getRoomListByAwemeUserId` | 按抖音号uid获取直播间列表 | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/agw/bff/uni-promotion/material/get-material-heat-title` | 全域推广(uni-promotion)获取素材热度标题 | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/ad/delete/product` | 删除广告下的商品(pmc ad/delete/product) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/ad/product/list` | 查询广告关联商品列表(pmc ad/product/list) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/audit/suggestion-v3` | 广告审核建议v3(送审前合规建议) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/list_ads_required` | 查询广告计划列表(必填项 list_ads_required) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/uni-promotion/ad/create-uni-prom-assist-task` | 创建全域推广(uni-promotion)辅助任务 | write | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/ad/getSuggestedRoi` | 获取建议ROI(V0版,千川计划出价ROI建议) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/ad/recommend_key_word` | 搜索关键词推荐(投放计划推荐关键词) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/adGroup/searchAdGroup` | 搜索广告组(计划组列表查询) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/authUser/getBizUserListv2` | 获取授权业务用户列表v2(广告主/账户列表) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/campaign/campaignList` | 广告系列/计划列表查询(支持日期范围分页) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/create/creative/getCreativeClassInfo` | 获取创意分类信息(创意类目) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/creative/getOrSearchTitleLibrary` | 获取/搜索创意标题库 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/creative/getSuggestedCreativeTitle` | 获取建议创意标题(智能推荐标题) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/material/cover_image_list` | 获取视频封面图列表(智能封面建议) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/material/get_items_by_product` | 按商品获取可用素材视频(商品维度视频) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/material/get_user_availab_video` | 获取用户可用素材视频(抖音号视频,游标分页) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/material/get_video_tags` | 获取视频素材标签(用户标签) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/material/material_image_list_v2` | 创意图片素材列表v2(个人图片库) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/material/material_video_list_v2` | 创意视频素材列表v2(个人视频库,分页) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/product/get_shop_products` | 获取店铺商品列表(广告投放选品) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/ad/detail_plus` | 广告计划详情增强版(detail_plus) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/ad/list` | 广告计划列表(promotion/ad/list) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/creative/list` | 创意列表(promotion/creative/list) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/getAwemeAccountList` | 获取抖音号账户列表(达人/账户投放数据) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/getBpList` | 获取合作伙伴/BP协作方列表(投放数据) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/getProductsList` | 获取千川推广可选商品列表 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/get_pay_roi_suggest` | 获取支付ROI建议值(成交ROI出价建议) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/material/video_url` | 获取创意素材视频播放URL | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/one_key_boost/list` | 一键起量(one_key_boost)任务详情/列表 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/targetPkg/detail` | 定向包(targetPkg)详情 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/targetPkg/list` | 定向包(targetPkg)列表 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/task_center/get_task_by_ids` | 按任务id查询批量操作任务进度(task_center) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/user/user_info` | 获取千川广告主(B端)账户信息 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/user/user_info_v2` | 获取千川账户信息v2 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/util/get_product_info` | 获取商品基础信息(util.get_product_info) | read | platform |
| GET |  | `/api/login/wx/qrcode` | 获取微信登录二维码参数(阿明自有登录) |  | aming |
| POST |  | `/index/srule/del` | 删除模板规则(创意标签等模板),阿明后端知数查查模块 |  | aming |
| POST |  | `/index/srule/lists` | 获取模板规则列表(如创意标签模板列表) |  | aming |
| POST |  | `/index/srule/save` | 保存模板规则(ruleData 为 JSON 字符串,如 {tags,cate}) |  | aming |
| POST |  | `/index/tool/addtry` | 工具试用(addtry),知数查查模块发起试用 |  | aming |
| GET | qianchuan.jinritemai.com | `/ad/api/creation/v1/ad/adDetail` | 获取广告计划详情V2(巨量千川 creation 接口,用于计划复制) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/api/creation/v1/aweme/get-aweme-list` | 获取抖音号(达人/授权账号)列表 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/api/creation/v1/product/list-products` | 获取商品列表V2(按抖音号筛选可投商品) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/api/creation/v1/product/product-detail-info` | 获取商品详情信息V2 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/api/creation/v1/uni_prom/ad/api/creation/v1/uni-promotion/get-suggest-roi` | 全域推广(uni-promotion)获取建议ROI/投产比 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/api/creation/v1/uni_prom/get-suggested-budget` | 全域推广获取建议预算 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/api/creation/v1/uni_prom/get-suggested-estimate` | 全域推广获取预算下的预估效果(ROI/转化量预估) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/api/data/v1/promotion/uniPromHasPcDelivery` | 查询全域推广是否存在PC端投放 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/api/pmc/v1/list_ads_optional` | 获取广告计划可选模块数据(pmc 列表附加列) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/api/pmc/v1/product/list` | 获取推广商品列表V2(pmc promotion 模块) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/api/pmc/v1/uni-promotion/ad/pre-check-material-heat-task` | 全域推广素材加热任务前置校验(pre-check) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/api/v1/account/user/get-whitelist` | 获取账户用户白名单 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/ad/adDetail` | 获取广告计划详情(ecom marketing 旧接口) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/ad/getAwemeProductList` | 获取抖音号关联的商品列表(分页 cursor) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/ad/getBrandListForGrass` | 获取种草(达人种草)品牌列表 | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/ad/getCustomCrowd` | 获取自定义人群包(定向人群) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/uni-promotion/ad/list-optional` | 全域推广(UniPromotion)广告计划-可选指标数据查询(分页拉取计划列表的统计模块) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/uni-promotion/ad/list-required` | 全域推广广告计划-必选(主)列表查询，返回 pagination 与 sessionId 供 list-optional 续拉 | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi` | 全域推广-批量修改计划 ROI 出价目标(V2) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/uni-promotion/material/add-uni-prom-materials` | 全域推广-批量给计划/商品添加自选投放素材(视频/图片/标题) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/uni-promotion/material/list-optional` | 全域推广-素材可选模块数据查询(审核/删除/商品/屏蔽信息) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/uni-promotion/material/list-required` | 全域推广-素材必选(主)列表查询，按计划维度拉素材统计 | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/uni-promotion/material/set-opt` | 全域推广-素材批量操作(删除/改标题等 optType 操作) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/api/pmc/v1/uni_promotion/set_material_heat_task` | 全域推广-设置素材加热(智能起量)任务 | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/ad/audienceEstimate` | 广告定向人群覆盖/曝光量预估(audienceEstimate) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/ad/getSuggestedBid` | 获取建议出价(bidMin/bidMax，按转化目标 externalAction 逐个询价) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/ad/searchKeywordCheck` | 搜索推广-关键词合规校验(返回 errKeyMap) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/ad/update` | 编辑/更新广告计划(editPlan 提交) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/adGroup/createAdGroup` | 新建广告组(campaignGroup) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/audience/del` | 删除定向人群包(targetPkg) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/aweme-fans/get_category` | 抖音达人粉丝定向-获取行业/类目(categories) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/aweme-fans/get_target_details` | 抖音达人粉丝定向-获取定向详情(回填已选达人/类目明细) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/aweme-fans/get_target_general` | 抖音达人粉丝定向-通用查询(按 accounts 或 categories 回查明细) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/aweme-fans/search_category_account` | 抖音达人粉丝定向-按类目搜索达人账号(专家/达人列表) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/create/createLandingPage` | 创建/绑定落地页(LandingPage) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/creative/getRecommentSellingPoints` | 创意-获取推荐卖点(根据商品标题生成 sellingPoints) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/interest-action-v2/category` | 获取定向兴趣/行为的类目列表(二级定向v2) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/interest-action-v2/category/info` | 按类目ID批量查询兴趣/行为类目详情 | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/interest-action-v2/keyword/info` | 按关键词ID批量查询行为/兴趣词详情 | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/interest-action-v2/keyword/recommend` | 推荐定向关键词(兴趣/行为词推荐) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/interest-action-v2/keyword/suggest` | 联想/建议定向词(按类目或关键词联想) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/interest-action-v2/search` | 搜索定向兴趣/行为关键词 | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/material/stpward_image` | 图片素材上传/存储到素材库(stepward image,返回imageWebUrl/imageWebUri) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/ad/name/update` | 修改计划/广告名称 | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/batch_update_ad_bid` | 批量修改广告出价(任务版,异步task) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/batch_update_ad_budget` | 批量修改广告预算(任务版,异步task) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/batch_update_ad_opt_status` | 批量修改广告启停状态(任务版,异步task) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/batch_update_ad_roi` | 批量修改广告ROI出价目标(ecpRoiGoal) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/batch_update_adaudience_location` | 批量修改广告地域定向(投放地区) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/batch_update_bid` | 批量修改计划出价(bid) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/batch_update_budget` | 批量修改计划预算(budget) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/batch_update_operation` | 批量启停/操作计划(暂停、开启、删除等) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/getAdAuditRecords` | 获取广告(计划)审核记录/审核建议 | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/getAuditRecords` | 获取创意/素材审核记录 | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/get_custom_ad_info` | 批量获取自定义广告信息(如ecpRoiGoal等字段) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/one_key_boost` | 一键起量(开启/删除计划起量) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/qcpx/whitelistV2` | 千川全域推广(qcpx)白名单V2查询：按商品ID(pids)或抖音号(uuids)校验是否有授权/智能优惠券资格 | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/promotion/update_uni_promotion_roi` | 全域推广(uni-promotion)批量更新ROI出价(V1版) | write | platform |
| POST | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/targetPkg/create` | 创建定向人群包(targetPkg)：保存一套受众定向(地域/年龄/性别/达人粉丝/行为兴趣/重定向标签等)为模板 | write | platform |
| POST |  | `/api/login` | 阿明查查账号登录(账密/手机验证码) |  | aming |
| POST |  | `/api/login/wx/check` | 微信扫码登录轮询校验(配合 GET /api/login/wx/qrcode 拿二维码参数) |  | aming |
| POST |  | `/api/password` | 找回/重置密码(findPwd) |  | aming |
| POST |  | `/api/sms` | 发送短信验证码(登录/找回密码) |  | aming |
| POST |  | `/index/srule/del` | 删除指数查查(zhishuchacha)模板规则(templateRuleDel) |  | aming |
| POST |  | `/index/srule/lists` | 查询指数查查模板规则列表(templateRuleList) |  | aming |
| POST |  | `/index/srule/save` | 保存指数查查模板规则(templateRuleSave)，ruleData 为规则JSON(如创意标签 tags/cate) |  | aming |
| POST |  | `/index/tool/addtry` | 指数查查工具申请试用(trial/addtry) |  | aming |
| GET | p26.douyinpic.com | `/img/aweme-avatar/tos-cn-avt-0015_4ec6279612dc9b2a023f1ed9d4a11bc7` | 抖音头像图片静态资源URL(非API接口，为默认/示例头像图片地址) |  | page-link |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/liveAnalyse/getLiveRoomMainStatForLiveReview` | 直播复盘-直播间主要指标统计 (liveAnalyse) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/todayLive/getListRooms` | 今日直播-直播间列表 (todayLive getListRooms) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/todayLive/getLiveRoomData` | 今日直播-直播间数据 (todayLive getLiveRoomData) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/todayLive/getLiveRoomStatGraph` | 今日直播-直播间数据走势图 (todayLive getLiveRoomStatGraph) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/traffic_analysis/search_traffic/get_search_word_leader_board` | 流量分析-搜索词排行榜 (search_traffic leaderboard) | read | platform |
| GET | qianchuan.jinritemai.com | `/ad/ecom/marketing/api/v1/traffic_analysis/search_traffic/get_search_word_trend` | 流量分析-搜索词趋势 (search_traffic trend) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/marketing/data/api/v1/report/list` | 营销数据报表-明细列表 (报表 list) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/marketing/data/api/v1/report/stats` | 营销数据报表-汇总统计 (报表 stats) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/marketing/data/api/v1/todayLive/live_room` | 今日直播-直播间观看时长分布 (todayLive live_room) | read | platform |
| POST | qianchuan.jinritemai.com | `/ad/marketing/data/api/v1/todayLive/pie_table` | 今日直播-饼图/分布表数据 (todayLive pie_table) | read | platform |
| GET | qianchuan.jinritemai.com | `/create/live/lite` | 千川极速版直播推广创建页(前端页面跳转链接，非API接口) |  | page-link |
| GET | qianchuan.jinritemai.com | `/creative/material-management/picture-library` | 千川创意-素材管理-图片库页面(前端页面跳转链接，非API接口) |  | page-link |
| GET | qianchuan.jinritemai.com | `/creative/material-management/video-library` | 千川创意-素材管理-视频库页面(前端页面跳转链接，非API接口) |  | page-link |
| GET | service.amingchacha.com | `/index.php/dyds/v1/material/groups` | 获取素材分组列表 (materialGroup.getMaterialGroupList) |  | aming |
| PUT | service.amingchacha.com | `/index.php/dyds/v1/material/groups/${id}` | 编辑/更新素材分组 (materialGroup.materialGroupListUpdate) |  | aming |
| POST | service.amingchacha.com | `/index.php/dyds/v1/materials` | 将素材加入分组 (materialGroup.materialsAdd) |  | aming |
| PUT | service.amingchacha.com | `/index.php/dyds/v1/materials/${id}` | 更新单个素材所属分组 (materialGroup.materialsUpdate) |  | aming |
| POST | service.amingchacha.com | `/index.php/dyds/v1/materials/batch-delete` | 批量删除素材(移出分组) (materialGroup.materialsDelete) |  | aming |
| POST | service.amingchacha.com | `/index.php/dyds/v1/materials/groups` | 按素材ID批量查所属分组名 (materialGroup.getMaterialGroupListByMaterialIds) |  | aming |

## dy-vue 罗盘数据（256）

| 方法 | 主机 | 路径 | 功能 | 读/写 | 类别 |
|---|---|---|---|---|---|
| GET | buyin.jinritemai.com | `/connection/pc/im/product/card/list` | 精选联盟IM商品卡片列表（达人带货商品卡） | read | platform |
| GET | buyin.jinritemai.com | `/index/getUser` | 获取精选联盟(抖店买家)当前登录用户信息 |  | aming |
| GET | compass.jinritemai.com | `/business_api/author/core_data/core_index` | 达人(作者)核心数据指标(罗盘经营-达人核心指标) | read | platform |
| GET | compass.jinritemai.com | `/business_api/author/live_detail/live_room/base_info` | 直播间详情-基础信息 | read | platform |
| GET | compass.jinritemai.com | `/business_api/author/live_detail/live_room/dashboard_v2` | 直播间详情-整体数据看板(总览指标) | read | platform |
| GET | compass.jinritemai.com | `/business_api/author/live_detail/live_room/flow_source_v2` | 直播间详情-流量来源分析(v2) | read | platform |
| GET | compass.jinritemai.com | `/business_api/author/live_detail/live_room/product/list` | 直播间详情-商品列表(讲解商品) | read | platform |
| GET | compass.jinritemai.com | `/business_api/author/live_detail/live_room/trends` | 直播间详情-趋势数据(逐分钟/逐时段走势) | read | platform |
| GET | compass.jinritemai.com | `/business_api/author/live_detail/live_room/trends/download_v2` | 直播间详情-趋势数据导出(下载CSV/明细) | read | platform |
| GET | compass.jinritemai.com | `/business_api/author/live_overview/data_overview` | 作者直播总览-数据概览 | read | platform |
| GET | compass.jinritemai.com | `/business_api/author/video_overview/data_overview` | 作者短视频总览-数据概览 | read | platform |
| GET | compass.jinritemai.com | `/business_api/home/track` | 罗盘经营首页埋点/用户态获取(getUserInfoDy 借此判断登录态) | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop` | 店铺业务接口公共前缀(非独立接口，URL 基址) |  | page-link |
| GET | compass.jinritemai.com | `/business_api/shop/after_sale_analysis/core_data` | 店铺售后分析-核心数据 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/comments_analysis/core_data_v2` | 店铺评价分析-核心数据(v2) | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/core_data/core_index` | 店铺核心数据指标(罗盘经营-店铺核心指标) | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/crowd_insight/prod/package_list` | 店铺人群洞察-商品(货品)包列表 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/crowd_insight/prod/trend` | 店铺人群洞察-货品趋势(场景人群趋势) | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/customer_service_analysis/core_data` | 店铺客服分析-核心数据 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/finance/account_core_index` | 店铺财务-账户核心指标(成交概览) | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/homepage/gmv_author_detail` | 店铺首页-达人带货GMV明细（按达人维度的成交金额明细列表） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/homepage/gmv_author_info` | 店铺首页-达人带货GMV概览/达人列表（gmv_author_info） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/homepage/market_trend` | 店铺首页-市场/经营趋势（按所选指标的成交趋势图） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/homepage/realtime_overview` | 店铺首页-实时经营概览（实时大盘指标） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_analysis/search` | 店铺-直播分析检索（直播间列表搜索） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_leaderboard/board_list` | 电商直播排行榜-榜单列表（交易榜/流量榜分页） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_leaderboard/category_info` | 电商直播排行榜-类目/行业筛选项信息（行业 trade 与一级类目 first_categories） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_review/author_list` | 店铺-直播复盘-主播/达人列表（author_list） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_review/live_detail` | 店铺-直播复盘-直播间明细列表（按时间段分页拉取每场直播指标） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_room/content/trend_analysis` | 直播间-内容趋势分析（话术/内容维度趋势） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_room/flow/channel_detail` | 直播间-流量结构分析-单渠道明细（按渠道维度的指标明细） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_room/flow/channel_flow` | 直播间-流量结构分析-渠道流量列表（各渠道流量入口） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_room/flow/trend_analysis_v2` | 直播间-流量趋势分析v2（在线/观看/离开/成交人数等指标趋势图） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_room/flow_analysis/flow_source` | 直播间-流量来源分析（flow_source） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_room/product/room_trend` | 直播间-商品维度直播间趋势（trade_trend 与 flow_trend 双轴趋势图） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_room/products_explain_detail` | 直播间-商品讲解明细（每个商品的讲解时段与成交数据） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_room/room_base_info_v2` | 直播间-基础信息v2（room_base_info_v2） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_room/tab/core_index` | 直播间-核心指标tab（按 group_index 分组拉取核心指标列表） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_room/trend` | 直播间-指标趋势（按勾选指标拉取直播间趋势数据） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/live_room/video_source` | 直播间-视频引流来源（短视频引流进直播间的明细，分页） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/logistic_index/diagnosis` | 店铺物流体验指标诊断（物流分析-诊断数据） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/logistic_index/scores` | 店铺物流体验评分（物流分析-服务/物流得分） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/marketing/data_analysis` | 营销活动数据分析（趋势核心指标） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/marketing/product_list` | 营销活动商品列表（分页） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/marketing/tool/core_index` | 营销工具核心指标（趋势） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/prod_card/author_list` | 商品卡-带货达人列表 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/prod_card/total_info` | 商品卡-汇总信息（核心数据卡片） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/prod_card/trend_info` | 商品卡-趋势信息 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/product_category_detail/overview` | 类目详情-概览（核心指标卡） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/product_category_detail/price_zone_analysis` | 类目详情-价格带分析 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/product_category_detail/product_rank` | 类目详情-商品排行 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/product_detail/trend` | 商品详情-趋势 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/product_detail_v2/overview` | 商品详情V2-概览（商品表现） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/product_detail_v2/prod/trend` | 商品详情V2-人群/商品趋势 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/product_overview/all_rank` | 商品概览-全部排行 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/product_overview/cate` | 商品概览-类目分布 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/product_overview/core_index` | 商品概览-核心指标（商品目标） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/product_summary/query_summary` | 商品汇总-核心指标查询 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/rank/detail_list` | 店铺排行榜-明细列表（分页） | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/refund_analysis/refund_stats` | 退款分析-退款统计 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/service_analysis/comments_detail` | 店铺服务分析-评价明细列表 | read | platform |
| GET/POST(被捕获缓存) | compass.jinritemai.com | `/business_api/shop/service_analysis/core_data` | 店铺-客服分析-核心数据 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/trade/component` | 店铺交易-财务概览组件数据(财务概览弹窗) | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/trade/component_trend` | 店铺交易-财务概览组件趋势数据 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/user_ans/core_crowd` | 店铺用户分析-核心人群数据 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/video_analyse_cooperate/author_list` | 短视频分析-合作(达人)视频作者列表 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/video_analyse_cooperate/detail_core_data` | 短视频分析-合作视频详情核心数据(account_type!=2时调此url) | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/video_analyse_self/detail_core_data` | 短视频分析-自营视频详情核心数据(account_type==2时调此url) | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/video_analysis/search` | 短视频分析-视频搜索/列表(获取视频明细) | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/video_analysis_collaborate/core_data` | 短视频分析-合作视频核心数据 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/video_analysis_self/author_list` | 短视频分析-自营视频作者列表 | read | platform |
| GET | compass.jinritemai.com | `/business_api/shop/video_analysis_self/core_data` | 短视频分析-自营视频核心数据 | read | platform |
| GET | compass.jinritemai.com | `/compass/v2/governance/sellerScore/getCCRProblemByVersion` | 店铺治理-体验分 CCR 问题明细(按版本) | read | platform |
| GET | compass.jinritemai.com | `/compass/v2/governance/sellerScore/getCCRProductByVersion` | 店铺治理-体验分 CCR 问题商品列表(按版本) | read | platform |
| GET | compass.jinritemai.com | `/compass/v2/governance/sellerScore/getCCRScoreByVersion` | 店铺治理-体验分 CCR 得分趋势(按版本) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/app/homepage_ms/author_info` | 店铺首页-达人(账号)核心指标卡数据 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/app/homepage_ms/author_trend` | 店铺首页-达人(账号)趋势数据 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/app/homepage_ms/live_info` | 店铺首页-直播核心指标卡数据 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/app/homepage_ms/live_trend` | 店铺首页-直播趋势数据 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/app/homepage_ms/product_card_info` | 店铺首页-商品卡核心指标数据 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/app/homepage_ms/product_card_trend` | 店铺首页-商品卡趋势数据 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/app/homepage_ms/shop_core_index_data` | 小店首页-店铺核心指标卡片数据(成交/退款/订单等汇总) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/app/homepage_ms/shop_core_trend` | 小店首页-店铺核心指标趋势折线(按日期+display_name) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/app/homepage_ms/video_info` | 短视频带货首页-视频核心指标卡片(pay_amt/watch_rate等) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/app/homepage_ms/video_trend` | 短视频带货首页-视频指标按日趋势 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/cooperate_shop_recommend/shop_detail/product_list` | 达人合作店铺详情-推荐商品列表(分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/homepage/core_index` | 达人首页-核心指标(getCoreIndex,成交/退款/客单价等) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/live/live_leaderboard/board_list` | 达人直播-带货榜/直播间排行榜分页列表 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/live/live_leaderboard/industry_category_info` | 达人直播榜-行业/品类筛选项(industry_list+first_categories) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/live/live_room_detail/content/trend_analysis` | 直播间详情-内容互动指标趋势(在线/观看/评论/点赞/涨粉等) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/live/live_room_detail/flow/channel_detail` | 直播间详情-流量渠道明细(单渠道下钻) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/live/live_room_detail/flow/channel_flow` | 直播间详情-流量渠道汇总(各渠道流量构成) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/live/live_room_detail/flow/trend_analysis_v2` | 直播间详情-流量/交易指标分钟级趋势(在线/观看/成交金额等) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/live/live_screen/blend_trend_v2` | 达人直播大屏-混合趋势(融合趋势)v2 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/live/live_screen/flow_distribution` | 达人直播大屏-流量分布 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/live/live_screen/flow_video` | 达人直播大屏-流量视频(引流视频) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/live/room_diagnosis/flow_trend` | 直播间诊断-流量趋势/渠道指标比较 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/product/douyin_prod_rank/author_hot_rank` | 抖音商品榜-达人热推榜(HotProductsList) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/product/douyin_prod_rank/live_rank` | 抖音商品榜-直播榜(LiveProductList) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/product/douyin_prod_rank/market_hot_sale_rank` | 抖音商品榜-市场热卖榜(HotProductsList默认) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/product/douyin_prod_rank/short_video_rank` | 抖音商品榜-短视频榜(VideoProductList) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/trade/overview` | 达人交易分析-交易概览(按index逐指标拉取趋势) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/video_analysis/core_data` | 达人短视频分析-核心指标卡片(成交/GPM/退款等) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/video_analysis/core_trend` | 达人短视频分析-核心指标趋势折线 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/video_detail/core_trend` | 达人短视频详情-核心指标趋势图 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/video_list/detail_list` | 达人短视频列表-明细列表 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/author/video_rank/rank_list` | 达人短视频排行榜-榜单列表 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/content_live/author/live_detail/history_live` | 达人历史直播-直播明细列表 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/content_live/author/live_room_detail/flow_trend` | 达人单场直播间详情-流量趋势 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/content_live/author/live_room_detail/products_list_detail` | 达人单场直播间详情-商品列表明细 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/content_live/author/live_screen/flow_trend` | 达人直播大屏-流量趋势(content_live) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/content_live/shop/live_review/trend_analysis_table` | 店铺直播复盘-趋势分析表 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/content_live/shop/live_room_detail/flow_trend` | 店铺单场直播间详情-流量来源趋势 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/content_live/shop/live_screen/blend_trend_v3` | 店铺直播大屏-混合趋势v3 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/download_center/shop/download_file_sync` | 下载中心-同步导出文件(本店搜索流量概览核心数据) | read | platform |
| POST | compass.jinritemai.com | `/compass_api/graphic/lander/interface/27248` | 图文榜单-通用RPC接口(视频榜/图文榜 27248) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/author/cooperate/list` | 店铺-合作达人列表 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/compete_room/drainage_video_list` | 店铺直播-竞品直播间引流视频列表 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/compete_room/flow_trend_analysis` | 店铺直播-竞品直播间流量趋势分析 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/competition_comparison/channel_comparison` | 店铺直播-竞争对比-渠道对比 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/competition_comparison/overview_info` | 店铺直播-竞争对比-总览信息 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/competition_comparison/product_comparison` | 店铺直播-竞争对比-商品对比 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/live_list/overview` | 店铺直播-直播列表总览 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/live_rank/board_list` | 店铺直播-直播交易榜(内容排行)榜单列表v1 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/live_rank/board_list_v2` | 店铺直播-直播交易榜榜单列表v2 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/live_review/account_list` | 直播复盘-获取可选账号(主播)列表，返回 author_list | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/live_review/index_trend_v2` | 直播复盘-指标趋势(按账号/渠道的多指标日趋势) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/live_room/liveroom_base_info` | 直播间基础信息(开播/下播时间等)，用于派生流量趋势标题与起止时间 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/live_screen/flow_video` | 直播大屏-流量视频列表(引流短视频，分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/live/room_diagnosis/flow_trend` | 直播间诊断-流量趋势(按渠道/指标对比) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/competitor_analysis/channel_comparison` | 商城-竞对分析-渠道对比(多店铺按渠道的指标对比) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/competitor_analysis/overview_comparison_trend` | 商城-竞对分析-概览对比趋势(多店铺指标日趋势) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/competitor_analysis/product_rank_v2` | 商城-竞对分析-商品榜(竞品商品排行，分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/competitor_analysis/shop_rank_v3` | 商城-竞对分析-店铺榜(竞对店铺排行，分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/homepage/realtime_core_data` | 商城首页-实时核心数据(全店成交金额等实时大盘) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/mall_analysis/channel_live_list` | 商城分析-渠道直播列表(某渠道下直播间分页列表) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/mall_analysis/channel_prod_list` | 商城分析-渠道商品列表(某渠道下商品分页列表) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/mall_analysis/channel_total` | 商城分析-渠道汇总(渠道总览数据) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/mall_analysis/core_trend` | 商城分析-核心趋势(核心指标日趋势) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/mall_analysis/rcmd_conversion` | 商城分析-推荐(直播)转化漏斗/转化数据 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/mall_analysis/rcmd_prodcard_formula` | 商城分析-推荐商品卡公式(商品卡指标及benchmark) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/mall_analysis/shop_rank_list` | 商城分析-店铺排行榜(行业/类目店铺榜，分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/market/author_rank` | 商城-市场-达人榜单(总榜/成长榜，达人排行，分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/market/common_rank` | 商城-市场-账号排行(通用达人/账号榜，递归分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/market/shop_rank` | 商城-市场-店铺排行(市场机会店铺榜，分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/product_rank/product_card_hot` | 商品排行-商品卡热销榜(按类目),分页拉取 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/product_rank/product_card_hot_v2` | 商品榜单-商品卡榜 v2,分页拉取 | read | platform |
| UNKNOWN | compass.jinritemai.com | `/compass_api/shop/mall/product_rank/search` | 商品排行-搜索(疑似类目/商品搜索) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/recommend_analysis/core_data` | 推荐分析-核心数据指标卡 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/recommend_analysis/core_trend` | 推荐分析-核心趋势(按所选指标取趋势曲线) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/recommend_analysis/selected_product_v2` | 推荐分析-精选商品列表 v2,分页 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/after_watch/rank` | 搜索分析-看后(after_watch)榜单,分页 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/after_watch/source` | 搜索分析-看后流量来源,分页 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/after_watch/trend_card` | 搜索分析-看后趋势卡 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/competitor_comparison/trend` | 搜索分析-竞品对比趋势 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/competitor_comparison/words` | 搜索分析-竞品对比词(标签/词列表) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/competitor_rank` | 搜索分析-竞争对手排行,分页 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/core_data_v2` | 搜索分析-核心数据 v2 指标卡 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/core_trend_v2` | 搜索分析-核心趋势 v2(按选中指标) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/flow_attract/query_rank_v2` | 搜索分析-流量吸引-搜索词排行 v2,分页 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/flow_overview/attract_content` | 搜索分析-流量概览-吸引内容(达人/视频),分页 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/flow_overview/core_data_v2` | 搜索分析-流量概览-核心数据 v2 指标卡 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/flow_overview/trend_card_v2` | 搜索分析-流量概览-趋势卡 v2(商品卡/直播间/短视频) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/high_potential_words` | 搜索分析-高潜力搜索词,分页 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/industry_words` | 搜索分析-行业搜索词排行,分页 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/industry_words/after_watch_rank` | 搜索分析-行业搜索词看后榜单(搜索后观看商品排行) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/industry_words/rank_v2` | 搜索分析-行业热搜词/飙升词榜单v2(getSearchWordRank) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/query_data` | 搜索分析-搜索词数据列表(SearchWord弹窗,分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/search_query_rank_v2` | 搜索分析-搜索词排行榜v2(热搜/竞争指数榜,getSearchWordRank) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/word/industry_detail_list_v2` | 搜索分析-单词行业详情列表v2(分页表格) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/word/industry_detail_v2` | 搜索分析-单词行业详情v2(指标卡数据) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/search_analysis/word/industry_index_v2` | 搜索分析-单词行业指数趋势v2(getIndexData) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/shelves_analysis/enter_source` | 货架分析-流量来源(进店来源表格) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/shelves_analysis/loss_direction_product` | 货架分析-流失方向商品(流量流失去向商品列表,分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/shop_rank/product_card` | 商城榜-商品卡榜单(竞品商品排行,分页加载) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/shop_rank/search_v2` | 商城榜-搜索榜单v2(店铺/内容搜索排行,分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/shop_rank/trade_grow` | 商城榜-交易增长榜(店铺成交增长排行,分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/store_analysis/core_data` | 店铺分析-核心数据(核心指标卡getIndexData) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/store_analysis/core_data_trend` | 店铺分析-核心数据趋势(图表_getChartData) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/store_analysis/enter_source_trend` | 店铺分析-进店来源趋势(流量来源分析趋势) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/store_analysis/store_enter_source_v2` | 店铺分析-店铺进店来源v2(进店来源层级表) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/account_overview/detail` | 成交分析-达人/账号概览明细(account_overview带货账号明细) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/account_overview/trend` | 成交分析-账号概览趋势(getTrend,按query_id取趋势) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/carrier_overview` | 成交分析-渠道/载体概览(carrier_overview载体成交概览表) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/carrier_overview/detail` | 成交分析-渠道概览明细(carrier_overview载体成交明细,分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/category_overview` | 店铺交易分析-商品类目成交概览(支持下钻子类目) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/common_trend` | 店铺交易分析-通用趋势(类目/价格段/商品/人群等趋势弹窗复用) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/portrait_overview` | 店铺交易分析-人群画像成交概览 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/portrait_overview/trend` | 店铺交易分析-人群画像成交趋势 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/pricebin_overview` | 店铺交易分析-价格段成交概览 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/product_overview` | 店铺交易分析-商品成交概览(分页) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/terminal_overview` | 店铺交易分析-终端(端口)成交概览 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/transaction_overview` | 店铺交易分析-成交大盘概览 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/transaction_analysis/transaction_overview/trend` | 店铺交易分析-成交大盘趋势 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/mall/video_rank/after_watch` | 店铺-视频内容排行(看后成交 after_watch) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/category_overview/category_composition` | 商品-类目概览-类目构成(支持下钻子类目) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/douyin_prod_rank/author_hot_rank_v2` | 商品-抖音商品榜-达人热推榜 v2 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/douyin_prod_rank/live_rank_v2` | 商品-抖音商品榜-直播榜 v2 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/douyin_prod_rank/market_hot_sale_rank_v2` | 商品-抖音商品榜-大盘热销榜 v2 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/douyin_prod_rank/pay_rank_v2` | 商品-抖音商品榜-支付(销量)榜 v2 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/douyin_prod_rank/short_video_rank_v2` | 商品-抖音商品榜-短视频榜 v2 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_detail/core_data/index_data` | 商品详情-核心数据-指标卡数据 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_detail/core_data/sku` | 商品详情-核心数据-SKU 明细 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_detail/core_data/trend_v2` | 商品详情-核心数据-趋势图 v2 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_detail/flow_data` | 商品详情-流量数据 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_detail/flow_data_compare` | 商品详情-流量数据对比(趋势)：拉取单商品流量相关指标的对比趋势数据 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_flow_analysis/flow_conversion_product_list` | 商品流量分析-流量转化商品列表：分页拉取各商品的流量转化指标 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_flow_analysis/flow_overview_card` | 商品流量分析-流量概览指标卡：拉取流量概览各指标卡(含较上周期/超过同行/同行优秀) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_flow_analysis/flow_overview_trend` | 商品流量分析-流量概览趋势：按单指标拉取流量概览趋势曲线(轴数据) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_flow_analysis/flow_source_detail` | 商品流量分析-流量来源明细：分页拉取各流量来源(flow_source)对应指标明细 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_overview/core_data_card` | 商品概览-核心数据指标卡：拉取商品核心指标卡(昨日/较上周期/行业同层优秀对比) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_overview/core_data_trend` | 商品概览-核心数据趋势：按单指标拉取商品核心数据趋势曲线 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_rank/author_bring_good` | 商品排行榜-达人带货榜：分页拉取达人带货商品排行 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_rank/live_product` | 商品排行榜-直播商品榜：分页拉取直播带货商品排行 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_rank/market_hot_sale` | 商品排行榜-市场热销榜(总榜)：分页拉取市场热销商品排行 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/product_rank/video_bring_good` | 商品排行榜-视频带货榜：分页拉取短视频带货商品排行 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/search_analyse/index_data` | 搜索分析-指标数据：拉取单商品搜索相关指标(指标卡+表格列) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product/search_analyse/trend` | 搜索分析-趋势：拉取单商品搜索指标趋势曲线 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product_card/channel_product/channel_product_card_list` | 商品卡-渠道商品卡片列表：分页拉取各渠道商品卡数据(支持类目/搜索词/状态过滤) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product_card/competitive_product_analysis/channel_comparison` | 商品卡-竞品分析-渠道对比：按指标对比自有商品与竞品在各渠道的表现 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product_card/competitive_product_analysis/overview_trend_comparison` | 商品卡-竞品分析-概览趋势对比：对比自有商品与竞品的概览指标趋势 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product_card/competitive_product_analysis/top_word_comparision` | 商品卡-竞品分析-Top搜索词对比：对比自有商品与竞品的Top搜索词指标 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product_card/competitor_analysis/top_product_comparision` | 商品卡-竞店分析-Top商品对比：对比本店与竞店的Top商品指标 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product_card/competitor_analysis/top_word_comparision` | 商品卡-竞店分析-Top搜索词对比：对比本店与竞店的Top搜索词指标 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product_card/product_detail/flow_source` | 商品卡-商品详情-流量来源：拉取单商品流量来源树状明细(来源/搜索词/达人多级) | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product_card/product_detail/flow_source_trend` | 商品详情-流量来源分析趋势（按入口分渠道的曝光/点击/支付/加购/收藏等趋势） | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product_card/shelves_analysis/core_data` | 商品卡-货架分析-核心指标数据（指标头 index_head） | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product_card/shelves_analysis/core_data_trend` | 商品卡-货架分析-核心指标趋势图数据 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/product_card/shelves_analysis/enter_source_product_v2` | 商品卡-货架分析-进入来源商品明细列表（v2，分页） | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/promise/logistics_overview/core_data` | 服务/物流-物流概览-核心数据（getLogisticsOverview） | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/promise/logistics_overview/v2/level2_core_data` | 物流概览-二级核心指标数据（v2，弹窗里48小时发货率等趋势表） | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/promise/logistics_overview/v2/task_data` | 物流概览-当日应发货单量任务数据（v2） | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/trade/refund_analyse/account_analyse/list` | 退款分析-账号维度分析列表 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/trade/refund_analyse/attribution_list` | 退款分析-归因维度列表 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/trade/refund_analyse/content_analyse/list` | 退款分析-内容（直播/短视频/商品卡）维度明细列表 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/trade/refund_analyse/content_analyse/overview` | 退款分析-内容维度概览（meta+data 指标卡） | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/trade/refund_analyse/overview` | 退款分析-总览（核心指标卡+图表） | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/trade/refund_analyse/overview_trend` | 退款分析-总览趋势图（按选中指标） | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/trade/refund_analyse/sub_category_list` | 退款分析-子类目退款列表 | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/trade/refund_analyse_v2/rank_list` | 退款分析v2-商品榜单（退后购买榜等排行） | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/video/detail_list/query` | 短视频-视频明细列表查询（分页） | read | platform |
| GET | compass.jinritemai.com | `/compass_api/shop/video/video_rank/bring_good_flow_hot_v2` | 短视频-视频榜单-带货视频销量/流量热榜（v2） | read | platform |
| GET | compass.jinritemai.com | `/shop/live-detail` | 罗盘直播间明细页（页面 URL，非 XHR 接口） |  | page-link |
| GET | creator.douyin.com | `/aweme/v1/creator/data/live/anchor/option` | 抖音创作者中心-直播主播数据-筛选项/维度选项（getOverviewData） | read | platform |
| GET | creator.douyin.com | `/aweme/v1/creator/data/overview/option` | 抖音创作者中心-数据总览-筛选项/维度选项（getOverviewData） | read | platform |
| URL-TEMPLATE | detail.tmall.com | `/item.htm` | 拼接天猫商品详情页跳转链接(非接口请求) |  | page-link |
| POST | fxg.jinritemai.com | `/api/member/dashboard/v2/get_shop_dashboard_aggregate_data` | 抖店-用户资产/会员运营看板聚合数据(指标头部卡片) | read | platform |
| POST | fxg.jinritemai.com | `/api/member/dashboard/v2/get_shop_dashboard_daily_data` | 抖店-用户资产/会员运营看板每日趋势数据(折线图) | read | platform |
| GET | fxg.jinritemai.com | `/common/index/index` | 抖店-获取当前登录商家用户信息(FXG 登录态校验) | read | platform |
| GET | fxg.jinritemai.com | `/governance/shop/experiencescore/getDiagnosisInfoV5` | 抖店-店铺体验分诊断信息V5(体验分/治理诊断) | read | platform |
| GET | fxg.jinritemai.com | `/product/tproduct/get_high_quality_video_list` | 抖店-获取商品优质短视频列表 | read | platform |
| GET | fxg.jinritemai.com | `/product/tproduct/get_video_tabs` | 抖店-获取商品视频分类Tab列表 | read | platform |
| URL-TEMPLATE | haohuo.jinritemai.com | `/ecommerce/trade/detail/index.html` | 拼接抖音好货(haohuo)商品详情页跳转链接(非接口请求) |  | page-link |
| POST | service.amingtool.com | `/index.php/common/v1/ding-talk/message` | 阿明自有后端-钉钉告警消息上报 |  | aming |
| POST | service.amingtool.com | `/index.php/dyds/v1/transform/industry-shop-rank` | 阿明自有后端-抖店行业店铺榜数据转换(代理/上报) |  | aming |
| URL-TEMPLATE | www.douyin.com | `/video` | 拼接抖音视频/图文详情页跳转链接(非接口请求) |  | page-link |

## dy-doudian 抖店（44）

| 方法 | 主机 | 路径 | 功能 | 读/写 | 类别 |
|---|---|---|---|---|---|
| LINK | detail.tmall.com | `/item.htm` | 天猫商品详情页跳转链接(非接口,前端拼接 linkUrl=detail.tmall.com/item.htm?id=${itemId}) |  | page-link |
| POST | ec.yto.net.cn | `/api/order/smartEntering` | 智能地址解析——把一段中文地址字符串解析成省/市/区结构化字段(含 provinceCode/cityCode),用于抖店批量报备/售后报备录入收货地址 |  | third-party |
| GET | ecomuser.snssdk.com | `/area/getdivision` | 获取行政区划地址三级联动树(省/市/区)——抖店报备中心填写收货/发货地址时拉取区域节点列表 region_node_list | read | platform |
| POST | fxg.jinritemai.com | `/api/commop/business_chance_center/clue/auto_submit/open` | 商机中心-批量收藏当前页搜索词(自动提交/开启线索) | write | platform |
| POST | fxg.jinritemai.com | `/api/commop/business_chance_center/clue/common/real_time_list` | 商机中心-普通线索实时榜单(选品搜索词,非搜索页/小二热点时用此) | read | platform |
| POST | fxg.jinritemai.com | `/api/commop/business_chance_center/clue/mixed/real_time_list` | 商机中心-混合线索实时榜单(搜索页 isSearchPage 或小二热点 isXiaoErHot 时用此) | read | platform |
| POST | fxg.jinritemai.com | `/api/commop/business_chance_center/clue/rank` | 商机中心-线索排行榜(按类目/品牌/关键词排名查搜索词) | read | platform |
| POST | fxg.jinritemai.com | `/api/commop/business_chance_center/multiple_item_submit/submit` | 商机中心-批量为线索提交关联商品(加入计划) | write | platform |
| POST | fxg.jinritemai.com | `/api/commop/business_chance_center/product/list` | 商机中心-查询线索关联商品列表(querySelectItemList,带重试) | read | platform |
| POST | fxg.jinritemai.com | `/api/order/addremarks` | 订单-批量添加备注/旗帜(flagaddinfo) | write | platform |
| POST | fxg.jinritemai.com | `/byteshop/promotion/checkGroupBuy` | 营销-拼团活动创建前校验(批量拼团/批量重新生成拼团) | read | platform |
| POST | fxg.jinritemai.com | `/byteshop/promotion/createGroupBuy` | 营销-创建拼团活动(校验通过后调用) | write | platform |
| GET | fxg.jinritemai.com | `/byteshop/promotion/detailGroupBuy` | 营销-查询拼团活动详情(getActivityDetail,用于批量重新生成) | read | platform |
| POST | fxg.jinritemai.com | `/common/index/uploadImg/` | 通用-上传图片(el-upload 凭证图片上传,营销凭证用) | write | platform |
| GET | fxg.jinritemai.com | `/compass_api/shop/mall/product_rank/product_card_hot_v2` | 罗盘-商城商品卡热销榜 v2(商品排行) | read | platform |
| GET | fxg.jinritemai.com | `/compass_api/shop/product/product_chance_market/dig_cate_list` | 罗盘-商品机会市场-挖掘类目列表(蓝海类目/搜索词) | read | platform |
| GET | fxg.jinritemai.com | `/compass_api/shop/product/product_rank/live_product` | 罗盘-直播带货商品排行榜(live_product) | read | platform |
| GET | fxg.jinritemai.com | `/compass_api/shop/product/product_rank/market_hot_sale` | 罗盘-市场热销商品排行榜(market_hot_sale) | read | platform |
| GET | fxg.jinritemai.com | `/compass_api/shop/product/product_rank/video_bring_good` | 罗盘-视频带货商品排行榜(video_bring_good) | read | platform |
| LINK | fxg.jinritemai.com | `/ffa/marketing/group/list` | 营销-拼团活动列表页(页面跳转/路由匹配,非接口) |  | page-link |
| LINK | fxg.jinritemai.com | `/ffa/marketing/tools/limitsales` | 营销-限时限量(秒杀)工具页(页面跳转/路由匹配,非接口) |  | page-link |
| POST | fxg.jinritemai.com | `/marketing/activity/v1/check_full_discount_activity` | 营销-批量满减活动创建前校验(check_full_discount_activity) | read | platform |
| POST | fxg.jinritemai.com | `/marketing/activity/v1/create_full_discount_activity` | 创建满减活动(批量满减)。提交前先调 check_full_discount_activity 校验,通过后才真正创建。 | write | platform |
| POST | fxg.jinritemai.com | `/marketing/activity/v1/query_available_product_v2` | 查询活动可用商品列表(满减/限时购等可参与活动的商品)。 | read | platform |
| POST | fxg.jinritemai.com | `/marketing/coupons/v1/shopcoupons` | 创建店铺优惠券。 | write | platform |
| GET | fxg.jinritemai.com | `/marketing/precision_promotion/v1/precision_instance_data` | 查询精准营销(精选联盟/精准推广)活动实例数据,含券+商品信息。 | read | platform |
| POST | fxg.jinritemai.com | `/marketing/promotion/v1/batch_query_sku_list_v2` | 批量查询商品SKU列表(限时限量购选品后拉SKU)。 | read | platform |
| POST | fxg.jinritemai.com | `/marketing/promotion/v1/checkFlashAndGoods` | 限时限量购活动+商品的预校验(创建前置检查),通过后调 createFlashAndGoods。 | read | platform |
| POST | fxg.jinritemai.com | `/marketing/promotion/v1/createFlashAndGoods` | 创建限时限量购活动并绑定商品(checkFlashAndGoods通过后调用),与check共用同一data对象。 | write | platform |
| GET | fxg.jinritemai.com | `/marketing/promotion/v1/detailFlashAndGoods` | 查询限时限量购活动详情(含活动商品/SKU)。 | read | platform |
| GET | fxg.jinritemai.com | `/marketing/promotion/v1/listFlashWithTimeLimit` | 分页查询限时购活动列表(带时间限制),含状态/预热/活动时间映射。 | read | platform |
| POST | fxg.jinritemai.com | `/marketing/promotion/v1/setFlashStatus` | 设置限时限量购活动状态(启用/停用/重启)。 | write | platform |
| POST | fxg.jinritemai.com | `/marketing/shop_marketing_tools/v1/batch_query_sku_list` | 批量查询商品SKU列表(店铺营销工具,选品后拉SKU/原价/历史最低价/库存)。 | read | platform |
| GET | fxg.jinritemai.com | `/product/tproduct/list` | 查询商品列表(在售商品/可售商品搜索),按ID/名称/货号筛选。 | read | platform |
| POST | fxg.jinritemai.com | `/product/tproduct/modifySku` | 修改商品SKU(批量改价,提交spec_prices逐SKU新价格)。 | write | platform |
| GET | fxg.jinritemai.com | `/product/tproduct/previewOnline` | 获取在售商品SKU/规格预览信息(specs/spec_prices/spec_pics/req_token等)。 | read | platform |
| POST | fxg.jinritemai.com | `/product/tproduct/updateStock` | 更新商品库存(批量改库存/清零库存)。 | write | platform |
| GET | fxg.jinritemai.com | `/shop/promotion/listFlash` | 分页查询店铺秒杀/限时活动列表(shop维度,stype=120)。 | read | platform |
| POST | fxg.jinritemai.com | `/shop/promotion/setFlashStatus` | 设置店铺秒杀/限时活动状态(shop维度,用campaign_id)。 | write | platform |
| POST | fxg.jinritemai.com | `/shopuser/report/apply` | 提交报备申请(异常报备/物流时效报备,如疫情/天灾/会议等延迟发货报备)。 | write | platform |
| POST | fxg.jinritemai.com | `/shopuser/report/get_config` | 获取报备配置(物流公司枚举logistics_company_enum等)。 | read | platform |
| POST | fxg.jinritemai.com | `/shopuser/report/proof_templates` | 获取报备凭证模板(按场景返回需提交的证明材料模板title/tpl_id/type)。 | read | platform |
| POST | fxg.jinritemai.com | `/shopuser/report/report_rule/list?appid=1&__token=${t.token}&_bid=ffa_aftersale&aid=4272` | 查询抖店发货报备地址规则列表（售后/虚假发货治理场景，按地区码与生效时间查询可报备发货地址） | read | platform |
| GET | haohuo.jinritemai.com | `/ecommerce/trade/detail/index.html?id=${e.product_id}` | 抖店商品详情页跳转链接（按 product_id 拼接好货/精选联盟商品详情H5地址） |  | page-link |

## dy-buyin 巨量百应（75）

| 方法 | 主机 | 路径 | 功能 | 读/写 | 类别 |
|---|---|---|---|---|---|
| POST | buyin.jinritemai.com | `//pc/selection/decision/pack_detail` | 选品决策-商品全维度详情包(销售/评论/流量/趋势聚合接口) | read | platform |
| GET | buyin.jinritemai.com | `/api/anchor/livepc/data` | 达人直播间(场次)列表数据,带GMV/高质量直播评估 | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/authorFansV2` | 达人粉丝分析(粉丝/粉丝团切换) | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/authorLiveTraffic` | 达人直播间流量结构分析 | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/authorProfile` | 达人主页基础资料(返回抖音号account_douyin等) | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/authorRankList` | 达人排行榜列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/authorVideoDetailList` | 达人视频(作品)明细列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/authorWorksDetail` | 达人单条作品详情 | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/authorWorksDetailList` | 达人作品详情列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/contact/queryLastContactInfo` | 查询达人最近一次联系信息(姓名/电话/微信) | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/cooperateShop` | 达人合作店铺列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/favorite` | 收藏(关注)达人列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/productRelatedLives` | 商品相关直播列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/relatedProductList` | 达人(作品)关联商品列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/seekAuthor` | 达人广场-寻找达人(多条件筛选搜索) | read | platform |
| GET | buyin.jinritemai.com | `/api/authorStatData/sellProduct` | 达人带货(销售)商品列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/bidding/event` | 达人广场-限时招商活动(竞价/招商event)列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/bidding/event/applied` | 达人广场-已报名招商活动列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/bidding/event/promotion` | 达人广场-招商活动可推广商品列表 | read | platform |
| POST | buyin.jinritemai.com | `/api/bidding/event/promotion/apply` | 达人广场-报名招商活动推广(写操作) | write | platform |
| GET | buyin.jinritemai.com | `/api/contact/button` | 查询达人联系方式按钮配置(是否展示电话/微信) | read | platform |
| GET | buyin.jinritemai.com | `/api/contact/contact_info` | 获取达人具体联系方式(电话/微信值及剩余次数) | read | platform |
| GET | buyin.jinritemai.com | `/api/contact/cooperation_setting` | 获取店铺合作/招商默认设置(描述、佣金、折扣、寄样返还) | read | platform |
| GET | buyin.jinritemai.com | `/api/dataBoard/getShopPlanOverview` | 店铺推广计划数据看板总览(按tab/时间区间/商品) | read | platform |
| POST | buyin.jinritemai.com | `/api/exclusive/opExclusivePlan` | 批量将商品设为专属计划 | write | platform |
| GET | buyin.jinritemai.com | `/api/institution/getDarenInstitutionRank` | 达人机构排行榜 | read | platform |
| GET | buyin.jinritemai.com | `/api/institution/trade_rank/category` | 团长交易榜-行业类目列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/institution/trade_rank/list` | 团长(机构)交易榜单列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/kolSquare/invite/applyPromotionList` | 达人广场-可招商(可邀约推广)商品列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/kolSquare/invite/inviteTimes` | 查询店铺招商(邀约)剩余次数 | read | platform |
| POST | buyin.jinritemai.com | `/api/kolSquare/invite/shopApply` | 向达人发起店铺招商/邀约申请(批量发送商品) | write | platform |
| GET | buyin.jinritemai.com | `/api/kolSquare/invite/shopInviteList` | 店铺已发起的招商/邀约记录列表 | read | platform |
| GET | buyin.jinritemai.com | `/api/promotion/getList` | 店铺推广商品(计划)列表 | read | platform |
| POST | buyin.jinritemai.com | `/api/promotion/updateXdPromotionsCosRatio` | 批量修改推广商品佣金率 | write | platform |
| POST | buyin.jinritemai.com | `/api/promotion/updateXdPromotionsStatus` | 批量修改推广商品状态(开启/关闭/删除) | write | platform |
| GET | buyin.jinritemai.com | `/api/selectionSquareData/getSelectionSquareDataOverview` | 选品广场数据总览 | read | platform |
| GET | buyin.jinritemai.com | `/api/smart_remind/weekly_recommendation/index` | 智能提醒-每周达人推荐 | read | platform |
| POST | buyin.jinritemai.com | `/apply_sample_pc_api/merchant/configure` | 批量配置商品寄样/申样规则(结算订单量、省心推等) | write | platform |
| GET | buyin.jinritemai.com | `/connection/pc/im/account` | 获取达人IM(私信)连接账号信息 | read | platform |
| GET | buyin.jinritemai.com | `/connection/pc/im/product/card/list` | IM私信-可发送的商品卡片列表 | read | platform |
| GET | buyin.jinritemai.com | `/dashboard/institution/homepage` | 机构主页跳转链接（达人广场点击机构跳到百应机构主页） |  | page-link |
| GET | buyin.jinritemai.com | `/dashboard/servicehall/daren-profile` | 达人主页跳转链接（百应达人详情页） |  | page-link |
| GET | buyin.jinritemai.com | `/index/getUser` | 获取当前登录用户信息（抖店/电商身份 getUserInfoDS） |  | aming |
| GET | buyin.jinritemai.com | `/invite_pc_api/shop/daily/detail` | 查询达人邀约/申请状态及邀约门槛（min_cos_ratio/min_month_sale/min_expr_score） | read | platform |
| GET | buyin.jinritemai.com | `/mpa/pigeonIM` | 飞鸽 IM 聊天页 iframe 链接（与达人建立私信会话） |  | page-link |
| GET | buyin.jinritemai.com | `/pc/decision/promotion/data` | 选品决策-推广商品趋势数据（销售额/出单量/浏览量/出单达人数按日汇总） | read | platform |
| POST | buyin.jinritemai.com | `/pc/selection/decision/pack_detail` | 选品决策-商品详情包（评价统计/评论分页/内容与推广趋势/核心数据/非核心数据多模块） | read | platform |
| GET | buyin.jinritemai.com | `/square_pc_api/homePage/sale_analysis/sale_product_list` | 达人广场-销售分析-带货商品列表（分页全量拉取） | read | platform |
| GET | buyin.jinritemai.com | `/square_pc_api/homePage/scene_analysis/image_text_list` | 达人广场-场景分析-图文（短视频/图文）带货列表 | read | platform |
| GET | buyin.jinritemai.com | `/square_pc_api/homePage/scene_analysis/live_list` | 达人广场-场景分析-直播场次列表（带货直播分析） | read | platform |
| GET | buyin.jinritemai.com | `/square_pc_api/homePage/scene_analysis/overview` | 达人广场-场景分析-概览趋势图（按内容类型的转化漏斗/趋势） | read | platform |
| GET | buyin.jinritemai.com | `/square_pc_api/homePage/scene_analysis/window_product_list` | 达人广场-场景分析-橱窗商品列表 | read | platform |
| GET | buyin.jinritemai.com | `/square_pc_api/peer/shopCollectList` | 同行分析-收藏店铺列表（竞店收藏夹分页） | read | platform |
| GET | buyin.jinritemai.com | `/square_pc_api/peer/shopPeerList` | 同行分析-同行店铺列表（竞店对比，30日销售额/合作达人数/推广商品数排序） | read | platform |
| GET | buyin.jinritemai.com | `/square_pc_api/shop/shopProfileProductList` | 店铺主页-商品列表（店铺画像下带货商品，按售价/销售额/佣金率/达人数/好评率排序，近7/30/90天） | read | platform |
| GET | compass.jinritemai.com | `/business_api/home/track` | 罗盘首页埋点/获取抖音电商身份信息（getUserInfoDy） | read | platform |
| GET | detail.tmall.com | `/item.htm` | 天猫商品详情页链接（生成商品外链 linkUrl） |  | page-link |
| GET | fxg.jinritemai.com | `/common/index/index` | 获取放心购/商家后台(FXG)用户信息（getUserFXG） | read | platform |
| GET | haohuo.jinritemai.com | `/ecommerce/trade/detail/index.html` | 抖音商品(好货)详情页链接（生成商品外链） |  | page-link |
| GET/POST | pddapi.zhishuchacha.com | `/dy/dd/search` | 查询解码任务结果（getMessageResult，知数查查 pdd 后端） |  | aming |
| POST | pddapi.zhishuchacha.com | `/dy/dd/send` | 提交抖音解码/抓取任务（addMessage，知数查查 pdd 后端） |  | aming |
| POST | service.amingtool.com | `/index.php/common/v1/ding-talk/message` | 发送钉钉消息通知（sendDingMessage） |  | aming |
| GET | service.amingtool.com | `/index.php/common/v1/express-company` | 获取快递公司列表（getExpressCompany） |  | aming |
| GET/POST | service.amingtool.com | `/index.php/dyds/v1/daren` | 达人（CRM）列表/保存基础资源（daren） |  | aming |
| POST | service.amingtool.com | `/index.php/dyds/v1/daren/batch` | 批量保存/导入达人（batchDaren） |  | aming |
| POST | service.amingtool.com | `/index.php/dyds/v1/daren/batch-delete` | 批量删除达人（batchDelDaren） |  | aming |
| GET | service.amingtool.com | `/index.php/dyds/v1/daren/logistics` | 获取达人寄样物流信息（getLogistics） |  | aming |
| POST | service.amingtool.com | `/index.php/dyds/v1/daren/mark/batch` | 批量标记达人（batchMark） |  | aming |
| POST | service.amingtool.com | `/index.php/dyds/v1/daren/samples` | 批量寄样/样品记录（batchSample） |  | aming |
| GET/POST | service.amingtool.com | `/index.php/dyds/v1/daren/work-progress` | 达人合作进度（workProgress） |  | aming |
| GET | service.amingtool.com | `/index.php/dyds/v1/templates` | 获取达人联系/邀约模板列表（getTemplateList） |  | aming |
| PUT | service.amingtool.com | `/index.php/dyds/v1/templates/${id}` | 修改达人模板（updateTemplate / addTemplate 带 id） |  | aming |
| POST | service.amingtool.com | `/index.php/sycm/v1/transform/index` | 生意参谋数据转换/解码（index）——把抖音百应抓到的加密字段提交到阿明自家后端做转换 |  | aming |
| GET | service.amingtool.com | `/index.php/sycm/v1/transform/sign?code=${code}` | 生意参谋数据转换签名（sign）——按 code 换取签名/解码密钥 |  | aming |
| POST | wordcut.amingchacha.com | `/cut/group` | 文本分词（标题/评论分词，词云） |  | aming |

## dy-haohuo 抖音好货（13）

| 方法 | 主机 | 路径 | 功能 | 读/写 | 类别 |
|---|---|---|---|---|---|
| POST | api.amingtool.com | `/tdetail/img-search` | 按商品主图做跨平台同款/相似款图搜(1688/抖音/京东/淘宝) |  | aming |
| POST | api.amingtool.com | `/tikTok/rank-info` | 获取抖音商品带货榜单(日/周/月榜)排名数据 |  | aming |
| POST | api.amingtool.com | `/tikTok/rank-label` | 获取榜单类目筛选标签(分类树)与榜单时间节点 node_time |  | aming |
| GET | buyin.jinritemai.com | `/dashboard/merch-picking-library/merch-promoting` | 页面跳转链接(非API):跳转到抖音精选联盟达人版『选品库-商品推广』页面查看更多推广数据 |  | page-link |
| GET | ec.snssdk.com | `/advlp/v1/comment/summary` | 获取抖音商品评论聚合统计(好评/标签聚合 aggregation) | read | platform |
| GET | ec.snssdk.com | `/comment/listajax` | 分页拉取抖音商品评论列表 | read | platform |
| GET | ec.snssdk.com | `/product/getstock` | 获取抖音商品库存(各SKU stock) | read | platform |
| POST | ecom.ecombdapi.com | `/aweme/v2/shop/promotion/pack/detail/?is_h5=1` | 获取抖音商品推广包详情(detail_info)用于补充商品详情 | read | platform |
| POST | haohuo.jinritemai.com | `/ai/getGptGeneratedProductDesc` | 获取AI(GPT)生成的商品卖点/商品描述文案 | read | platform |
| POST | haohuo.jinritemai.com | `/aweme/v2/shop/promotion/pack/h5/` | 获取商品详情(H5 BFF 新版商品促销/详情数据包),抖音好货商品详情页核心接口 | read | platform |
| GET | haohuo.jinritemai.com | `/ecommerce/trade/detail/index.html` | 页面跳转/复制链接(非API):抖音好货商品详情页URL生成器 |  | page-link |
| GET | openapiv2.dataoke.com | `/tiktok/tiktok-materials-products-details` | 通过大淘客(dataoke)开放平台拉取抖音商品物料详情 |  | third-party |
| POST | wordcut.amingchacha.com | `/cut/group` | 评论文本分词聚合(词云/高频词分组统计) |  | aming |


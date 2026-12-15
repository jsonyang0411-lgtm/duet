# 推直播间能力与接口地图：全域推广（adlabScene 0）vs 千川乘方（adlabScene 1）

本文是「千川乘方 · 推直播间」适配的基准：逐项列出全域推直播间每条命令的接口、区分字段、响应映射和写操作的判定，同一行写乘方推直播间的实抓差异与当前状态。没有抓到真实请求的分支保持 `NOT_MODELLED`（或 blocked），在第 5 节集中列出，不按猜测补字段。

- **实抓时间与对象**：2026-12-15 22:20–23:30，计划 1883430945123383（当天 22:13 升级为乘方，直播间未开播）。
- **证据文件（仓库外）**：`~/.douyin-engineering/evidence-2026-12-15/`
  - `cap-overall-live-list.json`：乘方列表页加载，只读。
  - `cap-detail-taskcenter.json`：乘方详情页「调控」页签加载，只读。
  - `tabrec-1.json`：点一键调速 / 搜索抢首屏 / 素材子页签，只读。
  - `drv-*.json`、`drv2-*.json`：写操作。由驱动在工具自己开的后台标签页里点击，写请求被截下并在浏览器内失败。
- **写操作抓包的安全措施**：`drv-*` 用 `capture --block-writes --script`；`drv2-*` 在自开标签页里用白名单拦截，只放行千川主机上的已知读接口，其余非 GET 一律截下。抓完后用只读命令读回核对：计划 ROI 17.8、预算 300000、开关开；任务 1884633056947335 出价 55、手动暂停；任务 1884638882438428 出价 60。均与抓包前相同，**业务写 0**。
- **证据等级**：A = 真实请求与应答都在线上见过；A(req) = 请求体线上见过（被截下），应答没见过；B = 只读页面前端代码。
- **场景判定**：按计划操作的命令先 `GET /ad/api/creation/v1/ad/ad-detail-plus?adid=<计划>`（`plan-state.mjs readPlanState`），用 `adlabScene` 得出 `scene: 'uni' | 'overall'`；`marGoal 2` 为推直播间。乘方分流只看 `isOverallPlan(state)`，或者模块里的 `state.adlabScene === 1`。
- **账户级投放情况**：`GET /ad/api/pmc/agw/uni/get-uni-prom-has-pc-delivery`。不带参数是全域；带 `AdlabScene=1` 是乘方（实抓：乘方 marGoal 2 × smartBidType 0 为 true，7 为 false）。
- **请求形态的共同差异**：乘方页的请求 body **不带** `_origin_ajax_` 和 body 内的 `aavid`（账户只在 query 里）。全域 Vue 表的列表请求带这两项。工具对乘方计划一律按乘方页的形态发送。

## 1. 计划列表与核心数据

| 项 | 全域推直播间 | 千川乘方 · 推直播间 |
|---|---|---|
| CLI | `qianchuan uni-live-campaigns [--bid] [--status] [--search] [--start --end]` | `qianchuan uni-live-campaigns --scene overall`（`--scene all` 两表都读）；默认 `--scene uni`，请求逐字不变 |
| 页面 | `/uni-prom` 推直播间视图 | `/overall-prom#?marGoal=2`（React） |
| 总数 | `list-required` 应答的 `pagination.totalNum`（模块 254） | 先发 `POST /ad/api/pmc/v1/uni-promotion/ad/list-summary` 取 `data.totalNum`（字符串）；`list-required` 应答没有 totalNum |
| 列表请求 | `POST …/ad/list-required`，扁平体：`mar_goal:2, dataSetKey:"site_promotion_list", smartBidType 0\|7, adlabScene:0, metrics[35], listModules:[10,4,20,25,254,25,7]…` | 同路径，嵌套体：`{ Params:{ DiscardTotalNum, NeedRequestOptional:true, ListAdsModules:[10,4,20,7], OrderBy:{create_time,2}, PageParams, AdFilter:{ AdlabScene:1, MarGoal:2, SmartBidType:0, DataTimeRange, IsOverallRoi:1 }, Metrics[28+5], SophonxDataSetKey:"overall_roi_promotion_list_for_live_v2", Dimensions:["dynamic_external_action"] }, UseNewChain:true }` |
| 列配置 | 模块 uniPromLiveAdList → `site_promotion_list` | 模块 `7580267836992389158` → `overall_roi_promotion_list_for_live_v2`（49 个指标，选中 14 列） |
| 视图 / 过滤 | 控成本 0、放量 7；`--status`、`--search` | 只抓到控成本：`--bid nobid --scene overall` 是用法错误，`--bid all` 只读控成本并写入 `notes`；`--status` / `--search` 未抓，同用为用法错误 |
| 行 | `adInfos[]` + `adRoomInfoMap` + `adStatsMap`，`livePage / liveRow` | 同一行类型，同样投影；另要求每行 `adlabScene 1`（否则 SCHEMA_MISMATCH）。行上有 `overallRoiCostItems [3,4]`、`deepExternalAction 576` |
| stats.overall | costYuan `stat_cost_for_roi2`、payOrderCount `total_pay_order_count_for_roi2`、payOrderGmvYuan `total_pay_order_gmv_include_coupon_for_roi2`、payRoi `total_prepay_and_pay_order_roi2`、netRoi `total_prepay_and_pay_settle_roi2_1h` | 同字段、同指标名。页面默认不选的 `stat_cost_for_roi2`、支付 ROI、净成交 ROI 1h 由工具追加请求；只读复核时平台都作答（净成交 ROI 1h 不在数据集的 49 个指标里，平台照常返回） |
| stats.basic | 上述各项的 `_primary` | 同 |
| 乘方特有 | — | `stats.overallMarketing.{overall,basic}`：roi 综合营销ROI（ROI 目标对照的就是它）、costYuan 综合成本、settleAmountYuan 净成交金额 |
| 证据 / 实现 | B + 配置 A；`live-campaigns.mjs`、`live-common.mjs` | **A**；`live-overall-common.mjs`，测试 `test/qianchuan-live-overall-campaigns.test.mjs` |

计划升级为乘方后，乘方表的统计从升级时刻开始算：1883430945123383 在乘方表里 12-02~12-15 各项为 0，升级前的数据在全域表里也读不到它了。

## 2. 素材 / 人群追投（heat-*）

乘方详情页「调控 → 素材/人群追投」用的是全域同一个 Vue 组件（`main-vmok-plugin`，行内图标 `iconPlay` / `oc-icon-light-edit` / `oc-icon-delete`），写请求实抓与全域构造同形。

| 项 | 全域 | 乘方 | 乘方状态 |
|---|---|---|---|
| 列配置 | `{ ModuleId:"7396885770868359178" }` | `{ ModuleId:"7600300037932597298" }` → `overall_live_combine_heat`（34 个指标，全域默认 8 个都在） | A |
| 任务列表 | `list-required { _origin_ajax_, UseNewChain, Params:{ SophonxDataSetKey, AdFilter:{ MarGoal:2, [SmartBidType], [AdStatusFilterType], DataTimeRange, AssistTaskFilter:{ PrimaryAID, AssistTaskScene:2 } }, OrderBy, PageParams, Metrics, ListAdsModules:[10,31,9,30,7,36,44] }, aavid }` | 逐键同构，只换数据集，不带 `_origin_ajax_` 和 aavid；应答同形（`pagination.totalNum` 有值，任务行 adlabScene 0） | A |
| heat-tasks | 详情 → 配置 → 分页列表 | 按计划场景选模块（`heatModuleOf`）。实跑返回 441 个任务，列表完整 | **已支持** |
| heat-switch | `batch_update_operation { objects:[{objectID,type:1}], optType:1\|2 }` | 实抓 on：`{"objects":[{"objectID":"1884633056947335","type":1}],"optType":1}`，预览逐字一致；off 同构造（optType 2） | **已支持**（on A(req)） |
| heat-bid | `POST /ad/api/promotion/v1/batch_update_bid { updateBidInfos:[{ id, value }] }` | 实抓 `{"updateBidInfos":[{"id":"1884633056947335","value":5600000}]}`，预览逐字一致 | **已支持**（A(req)） |
| heat-edit | `POST …/ad/update-uni-prom-assist-task` | 实抓 `{ MarGoal:2, PrimaryAID, AssistTaskID, Scene:2, SmartBidType:0, Mids, VideoLegoMids, ExternalAction:169, DeepExternalAction:0, Budget, Bid, Name, Audience:{LocationType:0,AutoExtendEnabled:0,AudienceType:2} }`。预览（预算改 400）键序与结构一致，只有 Budget 不同 | **已支持**（控成本直播间成交 A(req)） |
| heat-stop | 同 `batch_update_operation`，optType 6 | 与开关同一个构造函数。当前任务都没有「结束调控」入口：预览按平台标志判 blocked，什么都不发 | 已放开；optType 6 的请求未在乘方上单独见过 |
| heat-start | `create-uni-prom-assist-task` | 乘方详情里没有新建入口；列表行「调控工具 → 素材/人群追投」浮层显示「直播间未开播」，不让新建 | **blocked**（第 5 节） |

## 3. 一键调速 / 一键起量（boost-*）

| 项 | 全域 | 乘方 | 乘方状态 |
|---|---|---|---|
| 列配置 | `7493424502594420774` → `live_roi2_onekeyspeed`，14 个指标 | `7664692111421243402` → `overall_live_roi2_onekeyspeed`（32 个指标，选中 17 个） | A |
| 任务列表 | `list-required { _origin_ajax_, UseNewChain, Params:{ SophonxDataSetKey:"live_roi2_onekeyspeed", AdFilter:{ MarGoal:2, DataTimeRange, AssistTaskFilter:{ PrimaryAID, AssistTaskScene:1 } }, OrderBy, PageParams(10), Metrics[14], ListAdsModules:[10,31] }, aavid }` | 逐键同构，数据集 `overall_live_roi2_onekeyspeed`，Metrics 为页面的 17 个（全域 14 个 + `stat_cost_for_overall_roi2_assist`、`total_prepay_and_pay_settle_overall_roi2_1h_assist`、`total_cost_per_pay_order_settle_for_overall_roi2_1h_assist`，顺序照抓包），不带 `_origin_ajax_` 和 aavid；应答同形 | A |
| boost-tasks | `runLiveBoostTasks` | 同一解析器，按场景换数据集与指标元数据。实跑返回 10 个任务，列表完整 | **已支持** |
| boost-start | `create-uni-prom-assist-task`（Scene 1） | 创建入口浮层「直播间未开播」 | **blocked** |
| boost-stop / boost-edit | `batch_update_operation` optType 6 / `batch_update_budget`、`batch_update_schedule_type` | 10 个任务都已结束（51 / 12），行上只有统计和删除，没有可结束或编辑的任务，请求抓不到 | **blocked** |

## 4. 其余计划级命令

| 命令 | 接口 | 乘方推直播间（1883430945123383） | 状态 |
|---|---|---|---|
| plan-roi | `POST …/ad/update_uni_promotion_roi` | 实抓 `{"UpdateRoi2Infos":[{"ID":"1883430945123383","value":17.9,"DeepExternalAction":576,"OverallROICostItems":[3,4]}]}`（React 列表单元格，有二次确认）。预览逐字一致，当前值 17.8 | **已支持**（A(req)） |
| plan-budget | `POST /ad/api/data/v1/creation/batch_update_budget` | 实抓 `{"UpdateBudgetInfos":[{"ID","AdId","Value","AdBudget","DeliveryExtra":null}],"ForceAsync":false}`，预览同构 | **已支持**（A(req)） |
| plan-switch | `POST …/batch_update_operation` | 实抓 `{"objects":[{"objectID":"1883430945123383","type":1}],"optType":2}`，预览同构 | **已支持**（A(req)） |
| search-boost-tasks | 配置 `7419092534330130459` → `live_roi2_grab_first_screen_list`，`ListAdsModules:[10,31,39,36]` | `7661915318016770074` → `overall_live_roi2_grab_first_screen_list`，逐键同构（不带 `_origin_ajax_` 和 aavid）。实跑返回 1 个任务 | **已支持** |
| search-boost-start / -edit-roi / -switch | create / `update_uni_promotion_roi` / `batch_update_operation` | 写请求未抓 | NOT_MODELLED |
| plan-live-videos / -add / -remove | `material/list-required`（全域数据集 `site_promotion_post_data_video`） | 乘方「素材」页签实抓：配置 `7580267836992487462` → `overall_roi_promotion_matrial_tab_live`，请求体 `{ DataSetKey, Metrics:[stat_cost_for_overall_roi2, …, *_fork, additional_delivery_*…] }`，应答键为 `statsData`，与全域结构不同，尚未建模 | NOT_MODELLED |
| plan-upgrade-overall | 升级乘方（推商品） | 推直播间升级入口未抓 | 保持拒绝 |

## 5. 仍未建模的分支（保持 NOT_MODELLED / blocked）

1. **heat-start、boost-start（新建）**：直播间未开播时平台不提供新建入口。下次开播时用同样的拦截方式抓「调控工具 → 素材/人群追投 / 一键调速 → 创建」的提交请求。
2. **boost-stop、boost-edit**：需要一个进行中的一键调速任务才能抓到。
3. **heat-switch off、heat-stop optType 6 在乘方上的单独实抓**：现在没有进行中的追投任务。两者与已实抓的 on 共用同一个构造函数，已放开，但还没有单独的实抓。
4. **search-boost 写操作、plan-live-videos 系列**：见第 4 节。
5. **乘方推直播间的放量视图（SmartBidType 7）与列表筛选**：未抓。

## 6. 向后兼容

- `uni-live-campaigns` 不带 `--scene` 时请求逐字不变。输出只新增 `scenes` 字段，每个 listing 新增 `scene: 'uni'`。
- 全域计划的 heat / boost / search-boost 读写请求不变：测试 `test/qianchuan-heat-tasks.test.mjs` 断言全域列表体仍带 `_origin_ajax_` 和 `aavid`、配置仍为 `7396885770868359178`。
- 商品乘方（`uni-campaigns --scene overall`、`plan-create-overall-product`、`plan-upgrade-overall`、`plan-downgrade-uni`）未改动。
- 乘方提示文案按 marGoal 区分：推直播间乘方计划指向 `uni-live-campaigns --scene overall`，推商品照旧。
- 下游 webot 直播投流引擎（`tools/live_ops/qc_engine.py`）调用的是 `uni-live-campaigns --bid all`，读不到乘方计划，要改成加 `--scene all`（不在本仓库范围内）。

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

## 2. 结论：乘方推直播间与全域的差别

- **列表读取**：结构相同，差 3 处——数据集 / 列配置模块换一套；乘方页（React）请求体不带 `_origin_ajax_` 与 body 内 aavid；指标多出综合营销几项。
- **调控任务的写**：乘方详情「调控」页签、乘方列表「调控工具」的新建弹窗（场景 1/2/3）、「素材」页签，都是全域同一套 Vue 组件（qc-pmc 包里 `uY → loadRemote("UniAssistTask")`，`inVueVmok: true`），实抓的请求体与全域构造逐字一致。乘方的「综合营销ROI」目标就是全域的 net-roi（169 + 576 + EcpRoi2Goal）。
- **计划级的写**（ROI / 预算 / 开关）：走 React 乘方表，之前按 React 代码建模，这次实抓核对一致。

## 3. 逐命令状态（2026-12-15 夜，计划 1883430945123383）

证据：A = 乘方上真实请求与应答都见过；A(req) = 乘方上请求在拦截下见过（未发到平台）；推断 = 乘方上未见，按同一组件的全域请求体，结果里带 `INFERRED…` 警告。

| 命令 | 乘方读取（数据集 / 模块） | 乘方写请求 | 证据 | 实跑 / 预览 |
|---|---|---|---|---|
| uni-live-campaigns `--scene overall\|all` | `overall_roi_promotion_list_for_live_v2`（7580267836992389158）+ list-summary | — | A | 读出计划，stats 齐全 |
| heat-tasks | `overall_live_combine_heat`（7600300037932597298） | — | A | 441 个任务 |
| heat-start | 计划行：乘方表 list-summary → list-required → list-optional `{SessionId, SessionID, ListAdsModules[22]}` | 放量 `{MarGoal,PrimaryAID,Scene:2,SmartBidType:7,AggregateCids,Budget,Duration,Name}`；综合营销ROI `{…SmartBidType:0,…,ExternalAction:169,DeepExternalAction:576,EcpRoi2Goal,Budget,Name}`；直播间成交 `{…,ExternalAction:169,DeepExternalAction:0,Budget,Bid,Name}` | A(req)，3 种组合 | 三种预览与实抓逐键一致 |
| heat-switch | 同 heat-tasks | `batch_update_operation {objects:[{objectID,type:1}],optType:1}` | A(req) | 预览逐字一致 |
| heat-bid | 同上 | `batch_update_bid {updateBidInfos:[{id,value}]}` | A(req) | 预览逐字一致 |
| heat-edit | 同上 | `update-uni-prom-assist-task {MarGoal,PrimaryAID,AssistTaskID,Scene:2,SmartBidType,Mids,VideoLegoMids,ExternalAction,DeepExternalAction,Budget,Bid,Name,Audience}` | A(req) | 键序一致 |
| heat-stop | 同上 | optType 6，与开关同一个构造 | 推断（同函数） | 当前任务无「结束调控」，按平台标志拦下 |
| boost-tasks | `overall_live_roi2_onekeyspeed`（7664692111421243402），17 个指标 | — | A | 10 个任务 |
| boost-start | 计划行同 heat-start | 全域 Scene 1 体 | **推断**（未开播不开放新建） | 按「仅在投放中状态下支持开启一键起量」拦下 |
| boost-stop / boost-edit | 同 boost-tasks | 全域 optType 6 / `batch_update_budget`、`batch_update_schedule_type` | **推断**（当晚无进行中任务） | 无进行中任务 |
| search-boost-tasks | `overall_live_roi2_grab_first_screen_list`（7661915318016770074） | — | A | 1 个任务 |
| search-boost-switch | 同上 | `batch_update_operation … optType:1` | A(req) | 同构 |
| search-boost-edit-roi | 同上 | `{"UpdateRoi2Infos":[{"ID","Value","DeepExternalAction":576}]}` | A(req) | 预览逐字一致 |
| search-boost-start | 计划行同 heat-start | 全域 Scene 3 体 | **推断**（计划已有任务，不开放新建） | 按「您已为当前计划创建搜索抢首屏调控」拦下 |
| plan-live-videos | 「素材 → 视频」`overall_roi_promotion_matrial_tab_video_live`，14 个指标，按综合成本排序；同样的 7 个过滤与 9 个维度，**无 aggregate_aid**；直播间画面行 `overall_roi_promotion_matrial_tab_live`（14 个指标，`roi2_material_type_v3=4`，带 aggregate_aid） | — | A | 15 条视频 + 直播间画面一行；基础消耗对账不做（乘方无基础口径） |
| plan-live-video-candidates | 计划视频同上 | — | A | 210 个候选 |
| plan-live-video-remove | 计划视频同上 | `batch_get_uni_porm_material_delete_notice` → `send-opt-log {AggregateAid,Entry:2,MaterialLogInfos,ObjectId,ObjectType:1,OptType:12}` → `set-opt {optType:"delete",params:{AdID,Vids,LegoMids,UseLegoMid:true}}` | A(req) | 预览三步逐键一致 |
| plan-live-video-add | 选择器读 `get-available-video` / `check-ad-material-usage`（GET，与全域同） | `add-uni-prom-materials {aggregateAID, proceduralCreative}`（无场景字段；页面先弹「确认添加并开始投放 N 个素材吗？」） | A(req)（2026-12-16） | 同一条视频的预览与实抓逐键一致 |
| plan-roi / plan-budget / plan-switch | — | React 乘方表体 | A(req) | 一致 |
| plan-upgrade-overall | — | 推直播间升级入口未抓 | — | 保持拒绝 |


## 4. 开播时要补抓的（推断项）

1. boost-start / boost-stop / boost-edit：计划投放中、有进行中的一键调速任务时，在乘方列表「调控工具 → 一键调速 → 创建」以及详情「调控 → 一键调速」行上各操作一次（拦截下）。
2. search-boost-start：删掉现有搜索抢首屏任务后才会开放新建（或换一个乘方计划）。
3. heat-stop / heat-switch off：有进行中的追投任务时各点一次。

抓包方法：在工具自开的后台标签页里，用只放行千川读接口的白名单拦截来驱动页面（证据文件 `drv2-*`、`drv3-*`）。抓完读回核对。

## 5. 抓包与读回（业务写 0）

每一轮抓完都用只读命令核对过：计划 ROI 17.8、预算 300000、开关开；追投任务 441 个（无新建）、任务 1884633056947335 出价 55；搜索抢首屏任务 ROI 3.6；视频 15 条（7719411660813139968 仍在）。

## 6. 向后兼容

- `uni-live-campaigns` 不带 `--scene` 时请求逐字不变。输出只新增 `scenes` 字段，每个 listing 新增 `scene: 'uni'`。
- 全域计划的 heat / boost / search-boost 读写请求不变：测试 `test/qianchuan-heat-tasks.test.mjs` 断言全域列表体仍带 `_origin_ajax_` 和 `aavid`、配置仍为 `7396885770868359178`。
- 商品乘方（`uni-campaigns --scene overall`、`plan-create-overall-product`、`plan-upgrade-overall`、`plan-downgrade-uni`）未改动。
- 乘方提示文案按 marGoal 区分：推直播间乘方计划指向 `uni-live-campaigns --scene overall`，推商品照旧。
- 下游 webot 直播投流引擎（`tools/live_ops/qc_engine.py`）调用的是 `uni-live-campaigns --bid all`，读不到乘方计划，要改成加 `--scene all`（不在本仓库范围内）。

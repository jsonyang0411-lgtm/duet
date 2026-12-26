# 千帆功能模块总图

> 自动生成：`npm run render:feature-map`。模块范围与待办维护在 `reference/module-plan.json`；菜单来自 `reference/ark-menu.json`；实现与验证证据维护在 `reference/feature-status.json`。不要手改此文件。

本图回答“整个工具有哪些模块、哪些入口还没做、下一步补什么”。逐命令证据见 [功能明细](FEATURE-MAP.md)，执行顺序和验收见 [路线图](ROADMAP.md)，真实验证记录见 VALIDATION.md（内部文档）。

当前菜单快照覆盖 **12 个业务模块、85 个菜单入口**。“数据”入口与“数据中心”合并归类；同名入口仍按菜单 code 分开。菜单是当前账号的一次快照，不代表平台所有角色、所有隐藏页面；详情、弹窗、批量操作、导出和新增菜单也要继续登记。

## 总图

```mermaid
flowchart LR
    root["千帆电商工具层"]
    root --> biz["业务模块"]
    biz --> home["首页 · 1 入口 / 1 个已关联命令"]
    biz --> items["商品 · 8 入口 / 6 个已关联命令"]
    biz --> content["内容 · 2 入口 / 2 个已关联命令"]
    biz --> users["用户 · 9 入口 / 5 个已关联命令"]
    biz --> marketing["营销 · 8 入口 / 8 个已关联命令"]
    biz --> shop["店铺 · 4 入口 / 4 个已关联命令"]
    biz --> buyers["买手 · 4 入口 / 4 个已关联命令"]
    biz --> ads["推广（乘风） · 6 入口 / 5 个已关联命令"]
    biz --> orders["订单 · 6 入口 / 5 个已关联命令"]
    biz --> aftersale["售后 · 3 入口 / 3 个已关联命令"]
    biz --> finance["资金 · 5 入口 / 4 个已关联命令"]
    biz --> data["数据中心 · 29 入口 / 29 个已关联命令"]
    root --> shared["公共能力"]
    shared --> shared0["站点与环境"]
    shared --> shared1["接口探查与签名"]
    shared --> shared2["写入登记与守卫"]
    shared --> shared3["会话与传输"]
    shared --> shared4["结果与核验"]
    shared --> shared5["文件与输出"]
    shared --> shared6["工程维护"]
    root -.-> outside["范围边界：其他站点 / 授权资金动作 / 调用方业务决策"]
```

图中的“关联命令”只表示某入口有命令映射，不是功能完成率。一个列表命令不能代表编辑、详情、筛选、导出都完成；某命令读到过数据，也不能替它的空结果子视图背书。

## 模块覆盖一览

| 模块 | 菜单入口 | 已探查 | 有命令关联 | 未关联命令 | 已实现读 / 写命令 | HTTP 有真实数据证据的命令 |
|---|---:|---:|---:|---:|---:|---:|
| [首页](#module-home) | 1 | 1 | 1 | 0 | 5 / 0 | 5 |
| [商品](#module-items) | 8 | 8 | 6 | 2 | 20 / 22 | 13 |
| [内容](#module-content) | 2 | 2 | 2 | 0 | 2 / 0 | 2 |
| [用户](#module-users) | 9 | 9 | 5 | 4 | 6 / 6 | 5 |
| [营销](#module-marketing) | 8 | 8 | 8 | 0 | 16 / 13 | 11 |
| [店铺](#module-shop) | 4 | 4 | 4 | 0 | 2 / 0 | 2 |
| [买手](#module-buyers) | 4 | 4 | 4 | 0 | 2 / 1 | 3 |
| [推广（乘风）](#module-ads) | 6 | 6 | 5 | 1 | 8 / 6 | 2 |
| [订单](#module-orders) | 6 | 6 | 5 | 1 | 12 / 9 | 10 |
| [售后](#module-aftersale) | 3 | 3 | 3 | 0 | 9 / 11 | 8 |
| [资金](#module-finance) | 5 | 5 | 4 | 1 | 3 / 0 | 3 |
| [数据中心](#module-data) | 29 | 29 | 29 | 0 | 16 / 0 | 12 |

“已探查”沿用 feature-status 中的接口探查记录，本次仅查看页面的补充单列在各模块下，不抬高该计数。“HTTP 有真实数据证据”统计命令而非入口，空结果、拒绝、离线测试不计入该列。它也不代表全部参数或子视图验证过。HTTP 独立运行还要求有效文件/env 会话；签名需能本地完成，或该只读接口已有免签名成功证据；CDP 获取会话仍依赖浏览器。

## 模块范围与开发缺口

<a id="module-home"></a>

### 首页

读取范围：菜单导航、实时经营指标与近 1/7/30 日关键数据（home）、首页待办（home）、经营建议（home）、消息中心每组最新一条与未读数（home）。

写入范围：暂无写入目标。

现有读命令：`home`、`home-extras`、`home-notices`、`incentive-center`、`seller-tools`。

现有写命令：—。

下一步：已做（只读）：home（第十八轮，见 VALIDATION §三十二）。关键数据近 1/7/30 日与数据中心总览同窗口逐项相同（24/24）、实时今日 13/13，可提现余额、待发货、待售后与货款资金、订单、售后计数一致；关键数据的两个接口强制 XYS 签名，只走页面传输，待办 / 建议 / 消息可 HTTP。待做：消息中心完整列表与分类（open/message/v2/msgs 与 categories，不用读消息的接口，它们会标记已读）；平台活动卡、新帆计划任务、优质商家权益（query_quality_merchant_type）、首页横幅。不做：点开卡片、标记已读、关闭弹窗、领取奖励。违规待处理的数与店铺体检页的对账待店铺体检命令做出之后。 第二批（第二十轮，VALIDATION §三十四 F17）：home-extras（平台活动 / 横幅 / 新帆计划 / 商家权益 / 入驻与引导 / 优秀账号榜）与 home-notices（重要消息）已做；`/edith/api/seller/*` 的四个读与榜单列表强制 XYS，HTTP 被拒、只走页面。壳的请求（get_shop_score、query_pop_window、deliver/resource/data、pagekeyword、mio、list_quick_point）的页面代码不在已下载的 bundle 里，用途没确认、不登记；要取 jarvis 壳的主分块再说。 第四批 S7（第二十轮）：激励中心 `incentive-center`（流量卡、激励效果 1 / 7 / 30 日整北京日止于昨天、领用账号个数、激励活动任务卡）与店铺工具 `seller-tools`（工具卡、资质编码映射、博主合作开通权限）已读；这三张页面不在千帆菜单里，命令挂在 `Ark_Home`。**页面自己会写**：激励中心选了领用账号后自动 POST `incentive/save_default_reward_acount`（读到默认账号放进下拉时同样触发，加载即写、幂等）与任务卡的「领取」都不登记不发；`list_reward_accounts` 是店铺自己的 C 端账号（昵称、用户 ID、头像），不是收款身份，默认只给个数；账号博主合作 `permitted: false`，通过之后的流程在 pgy.xiaohongshu.com（站点表之外）。没读到的：非零的流量卡张数与效果值文本、可领取的任务卡行、默认领用账号、`permitted: true` 之后的整条博主流程、店铺信息页（`/app-seller/shop-info`）。

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 首页 | `Ark_Home` | 2026-10-09 | `home`、`home-extras`、`home-notices`、`incentive-center`、`seller-tools` | 首页工作台（home）：关键数据（实时、近 1/7/30 日）、待办、经营建议、消息中心每组最新一条；home-extras：平台活动卡与首页横幅、新帆计划（含页面布局）、友好商家权益、入驻审核 / 新商引导 / 加入社群、新商引导页任务、优秀账号榜；home-notices：重要消息（毫秒窗口、逐行核验）。未做：消息中心完整列表与分类（open/message/v2/msgs、categories：页面代码在壳里不在已下载的 bundle，读消息会标记已读的接口不用）、壳的请求（home/get_shop_score 答 data: null、message/query_pop_window*、deliver/resource/data、search/pagekeyword、mio 的 showbanner 与 guide-config、ark/ai/list_quick_point：页面代码不在 bundle 里，不登记）、rocking/tob/resource/plan/batch/get（在 www.xiaohongshu.com，站点表只收 ark）、推荐营销工具弹窗的内容（弹窗队列没见过行）。首页请求签名：X-S-Common 的应用号 systemark，21/21 复现，drift false；菜单与指标来源 bench/sidebar |

页面补充（仅确认可见功能，不增加接口或命令验证计数）：

| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |
|---|---|---|
| 2026-09-29<br>`/app-system/home` | 关键数据与实时/近1日/近7日/近30日切换；待办事项：发货、售后、违规；新帆计划、笔记任务与流量卡；消息中心；功能/课程/规则搜索；顶栏服务市场 fuwu.xiaohongshu.com/serviceHome | 只记录功能名称，不保存店铺数字。服务市场是本次看到的额外外站入口；新帆计划可能受账号阶段影响。 |

<a id="module-items"></a>

### 商品

读取范围：商品列表与详情、一张表看全部在售商品（overview-products：商品管理 × 数据中心商品排行 × 笔记数，只调 items 与 item-data）、SKU 与库存（库存管理的普通/渠道/活动库存有 stock 命令；库存设置与记录有 stock-settings、stock-log；仓库管理与优先级有 warehouses）、商品机会（item-opportunity）、评价管理（reviews）、素材（material）、批量操作记录与异步任务状态（task-history）、精选 / 讲解笔记（item-notes）；商品工具与出海入口只探查了入口。

写入范围：已做并经书面约定做过真实验证（第十九轮，见 VALIDATION §三十三）：库存调整（`stock-adjust`）、改价（`item-price`：售卖价与市场价可设，清除市场价平台不生效）、上下架（`item-shelf`）、低库存提醒与库存回补（`stock-alarm-set`、`stock-rollback-set`）、评价回复模板的增改删（`review-template`，常设授权）。已做（离线，没发过真实写，第二十轮第三批 `item-delete` 删除不可恢复、`item-member-price`、`item-logistics` 物流模板与发货时间 / 运费模板，真实只读 `--read-current` 已验证）。草稿（`product-draft`，常设授权做过真实新建 → 修改 → 删除）、商品模板（`product-template`）、精选 / 讲解笔记（`item-note-set`，离线）已做。第四批 W17 已做（离线，对真实账号整条只读跑到发送前）：解除仓库绑定（`stock-unbind`，买家可见、没有撤销）、清空库存（`stock-clear`，只做单行同步形式、多仓必须明说仓库）、自建仓库新建 / 编辑 / 配送地区（`warehouse-set`，**新建后删不掉、编码不能改**）、仓库优先级（`warehouse-priority`，只能调顺序）、导入渠道品（`channel-copy`，异步、不幂等、没有删除渠道品的命令）。第二十三轮已做，2026-10-19 经书面约定 W42 与 W43 做过真实验证（创建 `--shelf off` / `--shelf on`、改标题、改短标题、改售价、三个 SKU 的主商品、删除，VALIDATION F64 与 F66；违禁词驳回与创建配额没有验证）：渠道商品的创建 / 改 / 删——写 `channel-item`（由主商品新建并调整商品标题 / 导购短标题 / 售价、改这三项、删除即 `item-delete --channel`；创建不幂等、买家可见、删除不可恢复，只走页面传输）与读 `channel-items`（列表、一个渠道商品、主商品的渠道视角）。第五批 W20 已做（离线，对真实账号整条跑到发送前）：评价批量回复（review-reply-batch，至多 10 条自设、每条要有文字）、评价申诉工单（review-appeal，模板驱动、签 ark-app-item、工单内容读不回所以最多 ACCEPTED_UNVERIFIED）、晒单笔记置顶 / 精选（review-note-ops；本账号 NOTE_MATERIAL 为 true，页面已下线这两项，命令 STATE_CONFLICT，真实写没有对象）。读完规格、没做命令：取消赠品、尺码表、Excel 导入、发布与整表编辑、批量清空库存的异步形式、库存 Excel 批量调整、笔记申诉与证据上传。规划：以上按风险逐项约定。

现有读命令：`items`、`item`、`stock`、`stock-settings`、`stock-log`、`warehouses`、`reviews`、`review-templates`、`product-templates`、`review`、`task-history`、`material`、`item-opportunity`、`item-notes`、`product-drafts`、`item-skus`、`item-config`、`publish-rule`、`overview-products`、`channel-items`。

现有写命令：`stock-adjust`、`stock-alarm-set`、`stock-rollback-set`、`review-template`、`item-price`、`item-shelf`、`product-template`、`review-reply`、`item-note-set`、`product-draft`、`item-delete`、`item-member-price`、`item-logistics`、`stock-unbind`、`stock-clear`、`warehouse-set`、`warehouse-priority`、`channel-copy`、`review-reply-batch`、`review-appeal`、`review-note-ops`、`channel-item`。

下一步：库存：普通与渠道库存已读并与商品列表对账；库存设置（低库存提醒、回补策略）与变更记录（页面与 HTTP 一致，日志的运行合计与最新库存逐条核对）已读；仓库管理与优先级已读但账号没有自建仓库，列表为空、行结构未验证。账号缺数据的保留待验证：活动库存（行结构、活动筛选、channel_type ACTIVITY 的日志）、多仓与阶梯库存口径、变更记录的 1000 条上限、独立库存渠道 SKU 的日志、低库存筛选在提醒开启且阈值非 0 时的口径。缺口（登记，不做）：库存明细与流水导出（export_*，会生成文件，不当作纯读）、批量调整与清空（写）、库存调整弹窗里读分仓库存（query_stock_by_warehouse）、商品页缺货商品数横幅（getout_of_inventory_item）、类目筛选（需类目树与层级）、优惠券覆盖商品的 SKU 查询（product/search_sku 是商品侧通用 SKU 检索，不属库存管理）。评价管理已读（reviews，第十八轮，见 VALIDATION §三十二）：待处理卡片、分级与回复计数、评价列表与全部筛选逐行核验、近 90 天评价与近 30 天晒单两个数据块；回复、申诉、置顶、精选与回复模板的增删改是写，不做；账号的评价都没有回复、图片、标签、追评、申诉和互动，这些字段的行结构（回复内容、追评、申诉进度）未验证，只验证了计数为 0 的情形。第二十轮：商品机会（item-opportunity：市场榜、热门趋势、热门款、商机列表、我的报名；页面另有奖励申领等写，不登记）、素材（material：直播切片与精选笔记两个页签的在售商品列表与筛选）、批量操作记录（task-history：异步批量写的读回依据）已读；商品工具是工具集合页（加载只有壳的请求），出海领航账号停在协议页（签署是写），都没有命令。列表已对账，不能代表详情下全部字段已核验。 第二批（第二十轮，F16）：item-skus（规格视图，强制 XYS 只走页面）、item-config（商品页店铺级读取）、publish-rule（类目发布规则）已做；get_skus_by_item_ids 每个请求至多 10 个商品 ID（item 命令已改）。账号全是普通商品 / 普通库存 / 无赠品，赠品、组合品、多包、多仓、预售的非空行没见过。

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 发布商品 | `Product_Release` | 2026-10-09 | `product-templates`、`product-template`、`product-drafts`、`product-draft` | 发布商品（/app-item/good/create）：做了页面里「模板」下拉的商品模板（读 product-templates，增改删 product-template）与底部栏「保存草稿」的草稿（读草稿箱 product-drafts；新建 / 改标题 / 删除 product-draft，只许名称以 xhs-test 开头的草稿，离线交付、没有真实写过）。不做：发布与整表编辑（batch_create_item / batch_update_item，不可逆、没有幂等键）、草稿 → 发布、修改类目时的自动存草稿、类目与属性的读取、素材 |
| 商品管理 | `Product_List` | 2026-09-28 | `items`、`item`、`item-price`、`item-shelf`、`task-history`、`item-notes`、`item-note-set`、`product-drafts`、`product-draft`、`item-skus`、`item-config`、`publish-rule`、`item-delete`、`item-member-price`、`item-logistics`、`channel-copy`、`channel-items`、`channel-item`、`overview-products` | 商品管理列表与 SKU：items / item 只读；item-price（改价）、item-shelf（上架 / 下架）是写，真实验证 2026-10-09（清除市场价平台不生效，页面自己清也清不掉，2026-10-13 抓包）；item-notes 读精选 / 讲解笔记，item-note-set 写（精选整表替换、讲解开关与指定笔记）只有离线、没有真实验证。第二十一轮第三批（W10，只有离线实现 + 真实只读验证，没发过真实写）：item-delete（删除，不可恢复）、item-member-price（会员价设置 / 取消）、item-logistics（物流模板与发货时间、运费模板）。不做：取消赠品、尺码表、Excel 导入、发布与整表编辑（见 REVERSE-ENGINEERING §第十九轮「商品」）。第二十一轮补充读（S4）：item-skus 读商品管理列表的「规格视图」（POST product/search_sku，页面代码 itemark 分块 480 模块 61747，体 camelCase）；item-config 读页面加载时的店铺级配置（商品总数、店铺冻结、get_common_config、物流方案、发货时效特殊日期、属性托管、缺货商品横幅与资源卡）；publish-rule 按类目读发布规则（get_product_publish_rule，售卖价区间与规格维度数上限）。均只读。W17：channel-copy（「渠道商品」页签的「导入渠道品」，异步任务、不幂等，只有离线实现 + 真实只读验证）。第二十二轮：channel-items（读：渠道商品列表、一个渠道商品、主商品的渠道视角）与 channel-item（写：创建渠道商品并调整商品标题 / 导购短标题 / 售价、改这三项、删除；只走页面传输，离线实现 + 整条只读跑到发送前，没发过真实写） |
| 商品机会 | `Opportunity_Center` | 2026-10-13 | `item-opportunity` | 商品机会（/app-item/opportunity/center，子页 我的商机 /opportunity/mine；前端 itemark，XYS）：命令 item-opportunity 只读覆盖概览（灰度与版本 / 榜单推导、同款检查、榜单竞赛横幅、我的商机十四个数字）、热门趋势、热门款、旧版商机列表（为你推荐 / 市场 / 我的收藏）、我的报名、类目。页面加载时发的两个 list 是外壳预取（type 4 与 5、source 5），不是「自己的 / 市场的」两份；账号自己的商机在 registered/listv2（我的报名，空）。奖励申领、收藏、关联商品、发笔记一律不做。命令本身还没在真实平台上跑过，接口用受保护的 probe 读过（见 commands.item-opportunity） |
| 评价管理 | `Product_CommentManage` | 2026-10-09 | `reviews`、`review`、`review-reply`、`review-templates`、`review-template`、`review-reply-batch`、`review-appeal`、`review-note-ops` | 评价管理（reviews）：待处理卡片、分级计数、评价列表与筛选、近 90 天评价与近 30 天晒单两个数据块；review 读单条评价（回复及其审核状态、回复按钮是否可用）；回复模板的增改删由 review-template 做（真实验证 2026-10-09）；review-reply 回复一条评价（离线，未发送过真实回复）。批量回复（review-reply-batch：同一段文字回复至多 10 条评价，逐条读回）、评价申诉（review-appeal：按平台的工单模板创建 ARK_EVALUATION_APPEAL 工单，必填的图片字段没有上传链路）、晒单笔记的置顶 / 精选与批量精选（review-note-ops：本账号的 NOTE_MATERIAL 为 "true"，页面自己已下线这两项）都只有离线实现与整条真实只读演练（2026-10-14），没发过真实写；不做：导出（长任务生成文件）、消息中心的已读与删除（规格拿不到调用点） |
| 商品素材 | `Material_Management` | 2026-10-13 | `material` | 商品素材管理（/app-item/material/management，itemark XYS，应用版本 4.0.57）：页面有两个页签——直播切片、精选笔记，由灰度开关 VIDEO_REPLAY / NOTE_MATERIAL 决定显示（POST product/get_common_config {} 的 configInfo，文本 "true" / "false"）。加载时发 5 个读：get_common_config、GET live/commerce/user/live/auth（答 has_live_auth；页面代码读的是 liveAuth，答案里没有这个键，所以页面恒视为有权限）、两个诊断计数（POST search_item_v2 {page_size: 1, search_filter: {card_type: 12, exist_featured_note: false}}；POST search_item_v3 {page_size: 1, card_type: 13, search_filter: {has_valid_live_replay: false}}）与当前页签的列表（直播切片：search_item_v3 {page_no, page_size, card_type: 13, search_filter: {whole_keywords, has_valid_live_replay?}, search_orders}；精选笔记：search_item_v2 card_type 12 + search_item_detail_option.with_featured_note_info）。两个列表都是在售商品（总数等于商品管理 card_type 2 在售总数；前 100 个商品 ID 两个列表同序相同）；行里有卖家 ID、图片、媒体记录，默认不输出。has_valid_live_replay / exist_featured_note 在行里没有对应字段，用平台自己的总数核对（筛选侧 + 另一侧 = 未筛选总数，部分核验）；关键词（whole_keywords）按商品 ID、商家编码精确、名称按词匹配，逗号分隔多个；page_size 100 可用。素材抽屉的读取（POST search_live_replay_list、get_featured_notes_by_item_id、search_note）只有页面代码、点击行操作才发，按单个商品读（--item）；写（edit_live_replay_switch、bind_live_replay、batch_save_featured_note、batch_delete_featured_note）不登记。素材空间（material_space/*，体带卖家 ID）是发布商品页的图片选择器，入口是 /app-system/pictureSpace，不属于这个页面，没做。账号没有直播切片、也没有精选笔记，这两类条目的行结构没见过。抓包 X-s 15/15、XYS 结构 12/12 |
| 商品工具 | `Product_Tools` | 2026-10-13 | — | 商品工具（/ark/product/tools，老 ark 前端，md5，应用版本 1.337.195）：入口是工具集合页，加载只发壳的请求与 sellerqms/whitelist/sellerid、ark/api/v1/distribution/permission 与 notification（business_types）、product/get_common_config、open/message/v2/important-msgs；各工具卡片的接口没有在加载时出现。抓包 X-s 22/22。未做命令 |
| 库存管理 | `Product_Stock` | 2026-09-29 | `stock`、`stock-settings`、`stock-log`、`warehouses`、`stock-adjust`、`stock-alarm-set`、`stock-rollback-set`、`stock-unbind`、`stock-clear`、`warehouse-set`、`warehouse-priority` | /app-item/stock 的三个标签：普通库存管理（/common）、渠道库存管理（/channel）、活动库存管理（/activity）已读；库存回补设置（/backflow，灰度：inGray 决定是否可见）与低库存提醒设置由 stock-settings 读取；库存变更记录由 stock-log 读取（页面是每个 SKU 行的抽屉）；仓库管理与仓库优先级（/app-order/warehouse/manage、/priority，app-order 路由下的 fulfillmentlogisticsark 前端）由 warehouses 读取，账号没有自建仓库，列表为空、行结构没见过。不做：库存明细与流水导出（export_*，会生成文件）、批量调整与清空、单个调整（写）、库存调整弹窗里读分仓库存（query_stock_by_warehouse）、商品页缺货商品数横幅（GET product/stock/getout_of_inventory_item）、类目筛选。账号缺数据的保留待验证：活动库存、多仓与阶梯库存、低库存筛选在提醒开启且阈值非 0 时的口径。product/search_sku 是商品侧通用 SKU 检索（优惠券详情等的调用方），不属库存管理，未做。第二十一轮第四批（W17，只有离线实现 + 真实只读验证，没发过真实写）：stock-unbind / stock-clear（库存管理列表行内的解除仓库绑定、清空在仓库存，只做单行同步形式，账号没有多仓区域库存 SKU）与 warehouse-set / warehouse-priority（仓库新建与编辑、配送地区、仓库优先级的增改删，账号没有自建仓库）；批量清空的异步形式与 Excel 批量调整不做 |
| 出海领航 | `Red_Shop` | 2026-10-13 | — | 出海领航（菜单 /app-item/redshop/list，账号被送到 /app-seller/red-shop/agreement：协议页，前端 sellerark）：加载时发 POST edith/api/seller/agreement/getagreement（两次）、POST edith/api/seller/qualification/get_code_mapping、POST product/search_item_v2（体键 page_no、page_size、search_filter、search_item_detail_option、search_order）、oacontract.xiaohongshu.com 的 contract/findContractContent（跨主机，站点表不收）。该账号没有出海领航的列表与商品，页面只到协议；协议签署（operate）是写，不做。抓包 X-s 19/19，X-S-Common 由 itemark 与 sellerark 两个应用发出 |

页面补充（仅确认可见功能，不增加接口或命令验证计数）：

| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |
|---|---|---|
| 2026-09-29<br>`/app-item/stock/common` | 普通库存管理；渠道库存管理；活动库存管理；库存回补设置；仓库管理；仓库优先级；低库存提醒、缺货/库存类型/仓库筛选；批量调整、批量清空、库存明细导出入口 | 确认普通库存页及其他标签名称，未逐个打开设置或执行库存更改/导出。2026-09-29 第十轮已确认：普通、渠道、活动三个标签共用 POST product/stock/search_sku（不是 product/search_sku），SKU 与库存口径见 VALIDATION §二十四；多仓、阶梯库存账号无实例，口径待确认。 |
| 2026-09-29<br>`/app-item/stock/channel、/app-item/stock/activity、/app-item/stock/backflow` | 渠道库存管理（库存模式：共享/独立）；活动库存管理（活动状态/类型/信息筛选）；库存回补设置（灰度：inventory/get_rollback_strategy_gray 决定是否可见，页面读 inventory/query_rollback_strategy） | 渠道与活动库存由 stock 命令读取；库存回补设置由 stock-settings 读取（灰度 inGray 在，策略值可读）；未点击任何调整、清空、导出或保存。 |
| 2026-09-29<br>`/app-order/warehouse/manage、/app-order/warehouse/priority` | 仓库管理（自建仓库列表）；仓库优先级（优先级列表） | 页面在 app-order 路由下，前端是 fulfillmentlogisticsark（不是订单前端），两页各只加载一个列表（GET logistics/warehouse/*/list）；账号没有自建仓库，列表为空。新增、编辑、删除、调整优先级等操作未点击。 |

<a id="module-content"></a>

### 内容

读取范围：买点洞察（demand-insight：类目树、需求列表、需求详情、关联笔记、本店商品）、搜索运营（search-ops：店铺 7 日搜索数据块、字典与类目、热词列表、词的抽屉）；笔记与直播分析归数据中心。

写入范围：不做：智能创作笔记（生成与发布）、两个页面上的关注 / 收藏 / 导出一类动作；真实操作逐项约定。

现有读命令：`demand-insight`、`search-ops`。

现有写命令：—。

下一步：已做（只读，第二十轮，VALIDATION §三十四 F4、F5）：demand-insight 与 search-ops，页面与 HTTP 逐项一致，筛选在真实行上逐行核验。缺口：买点洞察的人群详情抽屉（三个读要点击、请求带卖家与用户 ID）、搜索运营热门商品抽屉的行结构（账号答空）、多页真实翻页与 pageSource 的其它取值、--own-notes 的筛选效果、会话文件加不可达调试端口的独立运行；一次 capture --click 可把抽屉接口从页面代码升到抓包证据。

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 买点洞察 | `ProductDemandInsight` | 2026-10-13 | `demand-insight` | 买点洞察（/app-seller/product-demand-insight，前端 sellerark，md5，launcher 4.1.5-2、应用版本 2.1.0，lite；已建档案）。demand-insight 读：灰度检查、类目树（逐级、或按名称搜索叶子类目）、叶子类目的需求列表、需求详情、按曝光 / 点击 / 成交 / 互动排序的关联笔记（第三方笔记，默认只给笔记 ID、平台标签与点赞评论收藏数）、「本店有 N 个在架商品」抽屉的商品。读守卫登记 3 个 POST（get_category_tree_for_buy_point、search_leaf_category_nodes_for_buy_point、search_items_by_leaf_category：页面代码确认只用于展示，前者另有抓包）；加载时发的 GET check_seller_is_in_gray、get_category_demand_list、get_demand_detail、query_note_for_selling_point 是 GET。不做：智能创作笔记（note/*、get_crowdinfo_list_by_inspiration、AIGC 任务）、页面的埋点；人群详情抽屉的三个读（get_crowd_list_by_demand、get_crowd_feature_by_crowd_id、get_crowd_profile_detail_result，要点击、抓包里没有、请求带卖家 ID 与用户 ID）没做 |
| 搜索运营 | `Note_HotWord` | 2026-10-09 | `search-ops` | 搜索运营（/app-note/hot-word/v2）：命令 search-ops（--view overview \| filters \| words \| detail \| all）。页面加载时发 keyword/get_seller_note_data、keyword/filter、kairos/get_seller_first_cateinfo、keyword/list/v2；二级类目 category/cascader_find_category 与热词详情抽屉 keyword/note/list、keyword/item/list 来自页面代码（用 probe 读过）。热词行里的第三方笔记默认只给数量；有排序时答整个词池、没有排序时答平台为店铺挑的短列表 |

页面补充（仅确认可见功能，不增加接口或命令验证计数）：

| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |
|---|---|---|
| 2026-09-29<br>`/app-seller/product-demand-insight` | 类目热门趋势与站内买点；买点解读：具体场景、人群画像、关联卖点；创作参考：高曝光、高点击、高成交、高互动；智能创作笔记入口 | 仅页面读取，未触发生成或发布；人群详情、参考笔记接口及搜索运营另一入口待探查。 |

<a id="module-users"></a>

### 用户

读取范围：用户资产、购物粉丝团、群聊管理与运营、群用户、人群运营、运营计划、短信与私信配置。

写入范围：已做（第十九轮，常设授权下做过真实验证）：自定义人群的新建与删除（`custom-crowd`，只是一条保存的规则，不触达买家）。第四批 W18 已做（离线，对真实账号整条跑到发送前）：短信模板新建 / 删除（sms-template：新建待平台审核、**删除只对已拒绝的模板**，通过审核的删不掉）、人群画像生成（crowd-insight：只对自定义人群，约 10 分钟）、官方老客一档编辑（crowd-old-customer：**本账号的官方人群是五个用户资产类型、没有 ableEdit 与 overrideCrowdId，页面「编辑」置灰，命令对这个账号 STATE_CONFLICT**）。第四批 W19 已做（离线，对真实账号整条跑到发送前）：运营计划新建 / 终止（operation-plan：**给人群里每个成员发短信、按「人数 × 条数 × 0.03 元」记下月账单，人数与条数读不到就 STATE_CONFLICT、不估数**；发出后页面没法撤回，只有「初始化」状态能终止）、购物粉丝团的早鸟购 / 专属折扣 / 入团券 / 升级券 / 专享券 / 自动续期与到期提醒 / 改名 / 亲密度任务（fan-group-write 十个动作，读 fan-group-items；**账号的新购物粉丝团没有开启，写命令对它 STATE_CONFLICT**）。不做：创建粉丝群（公开群、没有删除调用、体里带账号 sns 用户 ID、效果在另一个主机）、限时满返（商家按红包分担、规格没读到封顶）、`sms_test_send`（真实发短信，永不调用）、`switch_type` 的切换形态（读守卫只放行 `is_query: true`）；买家信息解密不纳入。

现有读命令：`user-assets`、`fan-group`、`crowds`、`operation-plans`、`sms-templates`、`fan-group-items`。

现有写命令：`custom-crowd`、`sms-template`、`crowd-insight`、`crowd-old-customer`、`fan-group-write`、`operation-plan`。

下一步：已做（只读）：用户资产（user-assets）、购物粉丝团（fan-group）、人群运营（crowds）、运营计划（operation-plans）、短信模板（sms-templates），见 VALIDATION §三十一。待做：群聊管理、群聊运营、群用户管理与私信组件（接口在 edith.xiaohongshu.com，先做跨主机支持：站点表、页面跨源请求带凭据、HTTP 下的 Cookie 作用域、读守卫；群成员是个人信息，默认不输出）；短信扣费记录（请求带卖家 ID）；用户资产的投放口径与人群画像。建群、群消息、人群与计划的新建、短信发送与模板编辑不纳入

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 用户资产 | `User_Data` | 2026-10-08 | `user-assets` | 用户资产：五个用户类型的人数与变化、趋势、场景 / 成交 / 支付卡片、新客 LTV、内容来源（笔记、直播、商品、商品卡）。不做：投放口径 advOnly / commerceOnly（未测）、人群画像（17 个空维度）、各卡片的推广建议按钮（跳转千帆推广） |
| 购物粉丝团 | `ShoppingFanGroup` | 2026-10-08 | `fan-group`、`fan-group-items`、`fan-group-write` | 购物粉丝团：展示检查与是否已开启（fan-group）；等级、任务、早鸟购、专属折扣、粉丝团券的只读（fan-group-items，真实读过等级与任务，三个活动 / 券列表为空）；早鸟购、专属折扣、粉丝团券、改名、任务开关的写由 fan-group-write 做（只离线 + 真实只读验证，没发过真实写，逐项书面约定）。switch_type 只在查询形式下读（读守卫按体条件放行）。不做：创建粉丝群（没有删除接口）、限时满返、粉丝团切换 |
| 群聊经营 / 群聊管理 | `Chatgroup_Manage` | 2026-10-08 | — | 群聊管理：账号没有群聊，页面跳到 /app-chatgroup/create。前端 ark-app-chatgroup（md5、4.1.5-2、应用版本 1.0.42，X-S-Common 5/5，档案已建）；业务请求在另一个主机 edith.xiaohongshu.com（GET /api/preorder/group_list 答 total 0、GET /api/preorder/group/operate/role）。本工具的站点表还不允许这个主机，跨主机支持（站点、页面跨源请求带凭据、HTTP 下的 Cookie 作用域、读守卫）做好后再接；建群与群消息不做 |
| 群聊经营 / 群聊运营 | `Chatgroup_Operate` | 2026-10-08 | — | 群聊运营：账号没有群聊，页面跳到 /app-chatgroup/create。前端 ark-app-chatgroup（md5、4.1.5-2、应用版本 1.0.42，X-S-Common 5/5，档案已建）；业务请求在另一个主机 edith.xiaohongshu.com（GET /api/preorder/group_list 答 total 0、GET /api/preorder/group/operate/role）。本工具的站点表还不允许这个主机，跨主机支持（站点、页面跨源请求带凭据、HTTP 下的 Cookie 作用域、读守卫）做好后再接；建群与群消息不做 |
| 群聊经营 / 群用户管理 | `Chatgroup_Member` | 2026-10-08 | — | 群用户管理：前端 ark-app-chatgroup（X-S-Common 4/4）；加载时发 POST edith.xiaohongshu.com/api/preorder/biz/tag_query {biz_scene, page_size, cursor}（答空的标签列表）。群成员是用户的个人信息，接入时默认不输出。同上，待跨主机支持后再接 |
| 用户运营 / 人群运营 | `Ecrm_SmartOperations` | 2026-10-08 | `crowds`、`custom-crowd`、`crowd-insight`、`crowd-old-customer`、`operation-plan` | 人群运营：官方推荐人群与自定义人群两个标签；自定义人群的新建与删除由 custom-crowd 做（真实验证 2026-10-09）；自定义人群的生成画像由 crowd-insight、官方老客档位的编辑由 crowd-old-customer 做（只有离线实现 + 真实只读验证，没发过真实写；本账号的官方人群是五个用户资产类型、不是档位，crowd-old-customer 对它 STATE_CONFLICT）。人群卡片的「定向运营」抽屉里新建运营计划由 operation-plan 做（见运营计划入口；离线实现 + 真实只读验证，没发过真实写）。不做：人群计算（crowd_estimate） |
| 用户运营 / 运营计划 | `Ecrm_OperationPlan` | 2026-10-08 | `operation-plans`、`operation-plan` | 运营计划：列表（账号没有）。新建（POST crm/activity）与终止（PUT crm/activity_cancel）由 operation-plan 做（只离线 + 真实只读验证，没发过真实写；触达买家并按条计费，逐项书面约定）；sms_test_send 不做 |
| 用户运营 / 短信管理 | `Ecrm_ShortMessages` | 2026-10-08 | `sms-templates`、`sms-template` | 短信管理（老前端 ark）：自定义短信模板（账号没有）；新建与删除模板由 sms-template 做（只有离线实现 + 真实只读验证，没发过真实写；页面只对已拒绝的模板给删除）。扣费记录（crm/sms_order，请求带卖家 ID）未做；试发短信（sms_test_send，真实发短信）永不调用 |
| 私信组件 | `Message_Setting` | 2026-10-08 | — | 私信组件：落在 /message/setting/welcome，前端 share-modules（md5、4.1.4、应用版本 1.21.8，X-S-Common 30/30，档案已建）。欢迎语与常见问题（welcome_question_query）、菜单（menu_query，5 项）、开关（biz/switch_query）、留资卡片（ads/api/clue/meta/business_card/list）都在 edith.xiaohongshu.com，请求带 x-subsystem 头；页面还读卖家信息（含支付配置的令牌，不读）、两个 /api/sns/prof/* 答的是 HTML 页面，页面自己还发了一个 POST /ads/api/clue/menu/banner/switch（404，不碰）。待跨主机支持后再接；任何配置修改不做 |

页面补充（仅确认可见功能，不增加接口或命令验证计数）：

| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |
|---|---|---|
| 2026-09-29<br>`/app-promotion/user-assets` | 用户资产：按用户类型（新客、复购等）与统计周期看人群规模、趋势、场景与支付信息；内容来源明细（笔记）；人群洞察结果 | 只抓包看过请求形状（crm/user_crowd_*），应答是店铺人群统计，属经营数字，读取命令要默认只给调用方、文档不记数字；未做命令。 |
| 2026-09-29<br>`/app-promotion/shopping-fan-group` | 购物粉丝团：早鸟活动与专属优惠是否可展示、权益入口、是否已切换新粉丝团 | 只见几个开关类请求（display、benefit/display、switch_type），没有列表；未做命令。 |
| 2026-09-29<br>`/app-circle/crm-crowd-operation` | 人群运营、运营计划、短信管理导航；官方推荐人群；自定义人群 | 仅确认页面与分类；未创建人群、运营计划或发送消息。 |

<a id="module-marketing"></a>

### 营销

读取范围：活动列表、详情、子活动、报名要求、可报名商品与 SKU、已报名商品；我的待办、推荐报名、大促长周期报名（计划详情、协议状态、可报名商品）；优惠券列表（筛选、状态计数、渠道）、模板详情、覆盖商品、效果数据；新版营销工具聚合页的 14 张工具卡片（券类共用券列表，单品特价/满减/赠品、直播间秒杀、晒单有礼各自的列表）；优惠风险；价格优惠查询、营销数据、混资活动。

写入范围：已做（离线，没发过真实写）：优惠风险的三种预警设置（pricing-risk-set：全店最低折扣、单个 SKU 红线价、设为无风险 / 恢复预警，第二十轮）；优惠券结束 / 编辑 / 创建（coupon-end、coupon-edit、coupon-create，第二十轮第三批：创建只做店铺通用券 1001 与店铺新人券 48 的满减、整元，编辑做页面 z7 渠道集合去掉粉丝专享券、指定商品券的编辑拒绝，三个创建前校验读已在真实账号读过：两个答 data null 当「没有」）。促销组与直播间秒杀的状态类（promotion-group-state、live-flash-state，第二十轮第四批：单品特价 / 限时抢购的暂停、继续、删除，定金预售结束，直播间秒杀的暂停、继续、删除；长任务，账号没有这类活动所以行结构没见过）。活动报名的后续动作（activity-withdraw、activity-edit、activity-carry）与买贵必赔（price-guarantee：报名 / 自动报名开关 / 退出 / 改价，第二十轮第四批；账号没有已报名行，行结构没见过；`is_enrolled` 与 `search_mgbp_pre_activity_skus` 今天答 500）。活动报名的提交、协议与服务保障的开通、大促长周期托管（activity-enroll、activity-sign、activity-delegate，第二十轮第四批：报名只做选品或只有提报价列的表单类型，命令从不顺手签协议；`--check` 对真实限时特价子活动八个关卡全绿 `WOULD_SEND`，托管因协议未签 `STATE_CONFLICT`）。规划：优惠券复制与其它渠道的创建、各促销工具的创建与编辑；第十九轮已读完规格（券默认无限库存且自动续期、一个创建可带出三个模板；多数促销写是长任务，成功不在 HTTP 应答里），没有做命令。HTTP 写入的门已有（第二十轮，默认关闭），不把命令现在只走 page 当作最终架构。

现有读命令：`activities`、`coupons`、`activity`、`pricing-risk`、`marketing-tools`、`marketing-data`、`mixed-coupons`、`coupon`、`promotion-tools`、`promotions`、`promotion-groups`、`live-flash`、`share-gift`、`activity-signup`、`activity-todos`、`long-term-signup`。

现有写命令：`pricing-risk-set`、`coupon-create`、`coupon-edit`、`coupon-end`、`promotion-group-state`、`live-flash-state`、`activity-withdraw`、`activity-edit`、`activity-carry`、`price-guarantee`、`activity-enroll`、`activity-sign`、`activity-delegate`。

下一步：状态：主要只读能力已实现，仍有待验证缺口。只读缺口：促销/单品特价/满减/赠品/直播间秒杀/晒单有礼/已报名商品/不可报名商品的行结构；我的待办与推荐报名的空答案形状；长周期计划的其他 sceneType（只见 1）；促销作战室页（promotion-war-room：campaign/war/room/info、sub_activity/war-item、tianchi/result/query、bas/cny/*、shoplive/campain/task/list、seller/incentive/list_tasks）见过、未做（账号无数据，等有数据补行结构与筛选逐行核对）；分期免息列表（账号未签协议）；促销组详情 promotion/group/{id}、live-flash/group/{id}、limit_tasks、coupon/data、curve_data 未见真实请求；display_status 3 与 4 的区别、直播秒杀状态枚举、报名商品排序/筛选取值；老版 ark 前端未入接口目录。HTTP 写入（报名、发券、创建促销）需先约定对象与读回规则再做。回填抓包 seenLive。

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 营销活动 / 活动报名 | `Promotion_Activity` | 2026-09-29 | `activities`、`activity`、`activity-signup`、`activity-todos`、`long-term-signup`、`activity-carry`、`price-guarantee`、`activity-enroll`、`activity-sign`、`activity-delegate` | activityark，md5 签名逐字节复现；活动详情、子活动、报名要求、可报名商品与 SKU 读取通过（可报名商品为真实多页数据）；页面顶部的「我的待办」「推荐报名」与推荐里的「大促长周期报名」计划（long-term-signup/{plan}）可读，均为真实数据；促销作战室（promotion-war-room）页见过、未做；不执行报名、不签协议；报名本身与协议、保障、长周期托管的写命令（activity-enroll / activity-sign / activity-delegate，第二十一轮离线实现 + 真实只读核对，没有真实写过：每一项要逐项书面约定） |
| 营销活动 / 活动报名管理 | `Promotion_Activity_Registered` | 2026-09-29 | `activities`、`activity-signup`、`activity-withdraw`、`activity-edit` | activityark；活动报名管理列表（search_type 4）与已报名商品（search-signup-target）都只见空结果，行结构未见；未知子活动平台答错误，已报名列表对它会答空——命令先读子活动。已报名行上的动作（撤销报名 activity-withdraw、修改设置 / 价格反馈 activity-edit）只离线，行结构来自页面代码 |
| 营销工具 | `Promotion_Tools` | 2026-09-29 | `promotion-tools`、`promotions`、`promotion-groups`、`live-flash`、`share-gift`、`promotion-group-state`、`live-flash-state` | 侧栏实际进入新版聚合页 /app-promotion/promotion-tools（旧快照 /ark/promotion/portal 保留）。14 张工具卡片由 mkt/tool_list 读到：8 种券共用券列表（promotion_channels 区分）、单品特价与满减/赠品共用 promotion/groups、直播间秒杀与晒单有礼各有独立接口、分期免息只见协议状态（账号未签，无列表）。促销/直播秒杀/晒单/单品特价/满减/赠品在该账号都是空结果，行结构未见；卡片的创建与编辑不做；促销组 / 直播间秒杀的暂停、继续、结束、删除已离线实现（promotion-group-state、live-flash-state，第二十轮第四批） |
| 营销数据 / 营销工具 | `Promotion_Tools_data_analysis_index` | 2026-09-29 | `marketing-data` | promotionark；应答两层 success/code，信封读内层 |
| 营销数据 / 混资活动 | `Promotion_Marketing_Mixed_Coupon_Dashboard` | 2026-09-29 | `mixed-coupons` | 账号无混资活动，行结构未见 |
| 优惠券中心 | `Promotion_Coupon` | 2026-09-28 | `coupons`、`coupon`、`coupon-create`、`coupon-edit`、`coupon-end` | promotionark；券管理页的筛选、状态页签计数、渠道目录、模板详情（按 template_ids 读）、覆盖商品、效果数据均真实读取；平台会忽略非法 display_status，命令发送前拒绝并逐行核对；POST coupon/templates/v2 是创建接口，任何读命令都不发（读防护）；创建（只做渠道 1001 与 48）、编辑、结束的写命令 coupon-create / coupon-edit / coupon-end 只离线 + 页面代码（没发过真实写）；复制、自动续期的单独开关（C4–C7）、其余渠道的创建、商品的增删不做 |
| 优惠风险管理 | `Promotion_Pricing_Risk` | 2026-09-29 | `pricing-risk`、`pricing-risk-set` | promotionark；账号无风险项，行结构未见；页面代码：riskScene 1 资损风险、2 历史低价，remindType 1 风险列表、0 免预警列表。三种预警设置的写（全店最低折扣、单个 SKU 的红线价、免预警 / 恢复预警）由 pricing-risk-set 做，只离线 |
| 价格优惠查询 | `Promotion_Marketing_Rules_Query_Tool` | 2026-09-29 | `marketing-tools` | 逐命令证据见 FEATURE-MAP；不代表整个入口完成 |

页面补充（仅确认可见功能，不增加接口或命令验证计数）：

| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |
|---|---|---|
| 2026-09-29<br>`/app-promotion/activity` | 活动报名、活动报名管理；我的待办与推荐报名；大促长周期报名；全部活动按类型筛选 | 看到报名入口但未点击或提交；不能将活动详情命令视为已支持报名管理全部功能。 |
| 2026-09-29<br>`/app-promotion/promotion-tools` | 基础优惠券；单品特价；店铺新人券；复购券；直播间秒杀；直播间专属券；定向人群优惠券；晒单有礼；达人分销券；分期免息；购物车惊喜券；托管计划入口；促销工具/优惠券列表、状态与商品/活动/日期筛选；营销数据、指标配置、新老客与同期对比；价格优惠查询、优惠风险查询、返回旧版 | 从侧栏营销工具实际进入此新版路径；旧菜单快照保留 /ark/promotion/portal，不能假定二者功能相同。2026-09-29 第八轮已读到工具目录（mkt/tool_list）并逐卡标明接口：8 种券共用券列表，单品特价与满减/赠品共用 promotion/groups，直播间秒杀、晒单有礼各自独立，分期免息只见协议状态；marketing-tools 命令只对应其中的价格优惠查询页，不代表聚合页。卡片的创建、编辑、启停与配置未做。 |
| 2026-09-29<br>`/app-promotion/promotion-tools/coupon/home` | 优惠券创建、管理、数据三个页签；状态页签计数与渠道/状态/名称/模板 ID/领取时间/用券时间筛选；行操作：查看、数据、复制；券管理列表是远程微前端 ark-app-circle | 读取了列表、模板详情、覆盖商品与效果数据；未点击创建、复制或结束。POST coupon/templates/v2 是创建接口，读命令不发（读防护）。 |
| 2026-09-29<br>`/app-promotion/single-item-special-price/list` | 单品特价列表（promotionark，类型 100） | 该账号是空结果，行结构未见，筛选无法逐行核对；未创建或启停。 |
| 2026-09-29<br>`/app-promotion/live-seckill/manage` | 直播间秒杀管理列表（promotionark，live-flash/group） | 空结果，行结构与状态枚举未见；创建与启停接口（POST live-flash/group、PUT …/active）不发。 |
| 2026-09-29<br>`/app-promotion/share/list` | 晒单有礼列表（ark-app-promotion；seller_id 由 seller/info/v2 取得，页码从 0 起） | 空结果，行结构未见；未创建或启停。 |
| 2026-09-29<br>`/ark/promotion/group/seller_v2/discount、/ark/promotion/group/seller_v2/gift` | 满减/打折与赠品列表（老版 ark 前端，类型 200 + cb_types） | 空结果，行结构未见；老版前端的应用名是 ark（launcher 4.1.5-2），接口目录未收录。 |
| 2026-09-29<br>`/ark/promotion/fenqi/index/2` | 分期免息协议状态与入口 | 账号未签协议，页面不出列表，只见协议状态请求；旧的 /ark/api/v1 命名空间信封不同，读命令不使用；不签协议。 |
| 2026-09-29<br>`/app-promotion/activity/itemV2/{activityId}/{subActivityId}` | 活动可报名商品（pool-item，分页，报名场景）；商品 SKU 展开（product_sku） | 可报名商品读到真实多页数据；不可报名视图只见空结果；未报名、未提交任何商品。 |
| 2026-09-29<br>`/app-promotion/activity/long-term-signup/{planId}` | 大促长周期报名计划：详情与时间线、协议是否已签、可报名商品与 SKU（每页最多 20） | 从活动页的「推荐报名」链接进入；未签协议、未报名任何商品；未知计划平台答 ok 无数据。 |
| 2026-09-29<br>`/app-promotion/activity/promotion-war-room/double-eleven-2026` | 促销作战室：当前置顶长周期计划、作战室信息、待报名商品，以及天池结果、任务与激励等外部服务的读取 | 只抓包看到请求、未做命令；其中多数请求属别的后台服务（tianchi、bas/cny、shoplive、seller/incentive），是否纳入千帆范围待确认。 |
| 2026-09-29<br>`/app-promotion/activity-registeredV2/{subActivityId}` | 已报名商品（search-signup-target） | 空结果，行结构未见；未知子活动答空，命令先读子活动核对 ID。 |

<a id="module-shop"></a>

### 店铺

读取范围：店铺装修（store-decoration：标签状态、分类树、新人券表单读、旧页面三个列表）、店铺体检、举报用户、发货负反馈（shop-health）。

写入范围：不做：装修的保存与发布、AI 分类（页面在特定条件下打开分类页签就会自己发 classification/ai/button，所以任何点击式探查都不能碰这个页签）、违规的标记已读 / 申诉 / 整改反馈 / 确认处罚、举报提交、解除拉黑；逐项约定。

现有读命令：`shop-health`、`store-decoration`。

现有写命令：—。

下一步：已做（只读，第二十轮，VALIDATION §三十四 F3、F7）：shop-health 与 store-decoration，页面与 HTTP 一致。账号为空、行结构没见过：举报单、黑名单、问题商品、奖励商品、经营建议、装修的分类 / 系列 / 专题；名字像读的写（ark/violation/read_mark、violation/punish）不登记。

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 店铺装修 | `Store_Decoration` | 2026-10-13 | `store-decoration` | 店铺装修（/app-barley/store-decoration，前端 ark-app-barley，md5，launcher 4.1.5-2、应用版本 0.9.48；X-s 20/20 复现）：页面是两个页签——配置店铺新人券、设置商品分类，加载时只发一个自己的请求 POST pc/seller_tab_infos/get（无请求体，答两个页签的状态 store_new_user_coupon_status / product_category_status）。新人券页签是 promotionark 的两个远程组件：列表（= coupons --tool shop_new_customer_coupon，channel 48）与新建表单，表单加载时读 GET marketing/coupon/templates/renewal_enable 与 GET coupon/newcomer/min_discount（分：页面 ÷100 写「立减面额需高于 N 元」）。商品分类页签读 POST pc/on_shelf_item_info/get、classification_info/tips、classification_infos/get（edit_status：分类状态 unfinished 时 1，否则 0）。该页签在没有分类、没有进行中的 AI 任务、ai_generate_type 为 0 且可售商品 ≥ 6 时，页面自己会发 classification/ai/button {enable: true} 启动整店 AI 分类，所以不点击页签；命令只发这三个读并报告 pageWouldStartAiOnOpen。同一前端还有不在菜单里的旧页面：商品分类 category-manage（GET custom_category/v2）、商品合集 store-collections（GET series/list，已升级为商品分类）、装修管理 decorate-manage（GET topic_goods/list），--view legacy 只读计数。fe.xiaohongshu.com 的 faas json-to-proto 两次 400 是前端埋点（APM_JSON_TRACKER），不是业务读。写（AI 生成、草稿、保存与发布、系列与专题商品的增改删、旧分类的 PUT）一律不登记。账号没有商品分类、系列与专题商品，这些列表的行结构没见过 |
| 店铺体检 | `Shop_Irregular` | 2026-10-09 | `shop-health` | 店铺体检（/app-violation/violation-manage/list?source=menu，前端 themisark）：命令 shop-health --view health（店铺状态 check_detail + 新版页面的风险诊断）与 --view violations（违规管理列表、字典、筛选）。页面有两套，由 POST ark/violation/check_grey_status 的 showRiskviolation 决定（2026-10-13 账号为 true：「店铺体检」与「违规管理」两个标签；false 只有违规列表）；第十八轮记下的 ark/violation/risk/list、shop/score/{item/quality,logistics}/negative/badcase/list、violation/risk/advice、product/query_seller_high_price_info 是新版「店铺体检」标签的请求。账号：店铺状态正常、风险诊断各栏为空，违规列表有一条已取消的账号类违规（未读）。标记已读（ark/violation/read_mark）、申诉、整改反馈、确认处罚（violation/punish）不做 |
| 举报用户 | `ViolationReportCenter` | 2026-10-09 | `shop-health` | 举报用户（/app-violation/reporting-center）：命令 shop-health --view reports（举报场景与原因字典 gov/complaint/scene、举报单列表 gov/complaint/query_list，--blocklist 加「下单黑名单管理」标签 solution/block_user/query_list）。账号没有举报单与黑名单用户，行结构没见过，只计数并报字段名，行只在 --raw。举报提交（gov/complaint/submit）、解除拉黑（solution/block_user/cancel）不做 |
| 发货负反馈 | `DeliveryFeedback` | 2026-10-09 | `shop-health` | 发货负反馈（/app-violation/deliver-goods-negative-feedback）：命令 shop-health --view feedback（店铺分版本、两个自然周各自的数据总览 ship_overall_data 与优化总览 ship_improve_overall、重点关注 / 建议关注商品列表 ship_item_list、可获得奖励商品 fulfilllment/encourage/listitem）。账号两个窗口的商品列表与奖励商品都为空，行结构没见过。店铺分版本为 1 时页面提示该功能将下线、改看店铺分页 |

页面补充（仅确认可见功能，不增加接口或命令验证计数）：

| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |
|---|---|---|
| 2026-09-29<br>`/app-violation/violation-manage/list?source=menu` | 店铺体检与违规管理；违规风险；负反馈风险；经营建议；风险场景、风险影响、处理建议、操作列 | 默认体检页无风险项；仅确认页面范围，违规详情与处理接口待探查。 |

<a id="module-buyers"></a>

### 买手

读取范围：商品合作、买手广场、合作管理、买手数据。

写入范围：第二十二轮已做（离线，对真实账号整条只读跑到发送前；没发过真实写）：定向计划的增删改查——写 `direct-plan`（创建 / 改基础信息 / 终止 / 删除计划组，添加 / 改佣金率 / 删除商品；佣金是商家承担、对买手有约束力的承诺，创建只答 task_id、跟任务后按名字读回；终止不可撤销）与读 `direct-plans`（计划组列表、一个计划组与它的商品佣金、任务、买手搜索）。传输：ark-distribution 是 md5 应用，七个写各自要一次 HTTP 验收（--http-acceptance），验收前只走页面。不做：专属券、锁价锁库存、口播亮点、运费宝、Excel 导入、save_seller_view_to_expire_group；通用计划的开启 / 编辑 / 关闭、样品审核、邀约、联系方式仍不做。

现有读命令：`buyer-coop`、`direct-plans`。

现有写命令：`direct-plan`。

下一步：已做（只读）：买手合作四页的命令 buyer-coop（商品合作、买手广场、合作管理、买手数据；第二十轮，VALIDATION §三十四 F13）与定向计划的读 direct-plans（第二十二轮）。已做（写，离线）：direct-plan。待做：定向计划的真实验证（要书面约定买手、商品、佣金率与窗口）与 HTTP 验收；选品转化标签（页面点击后才发的读）、店铺通用计划行与样品订单行（账号没有）、--session-file 独立运行；样品审核、邀约、联系方式、优惠券一律不做（逐项约定后再议）。顶栏蒲公英站点单列范围外，不能算本站已覆盖。

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 商品合作 | `Goods_Distribution` | 2026-10-09 | `buyer-coop`、`direct-plans`、`direct-plan` | 商品合作（/app-distribution/create-promotion）：buyer-coop --view goods——店铺通用计划（get/shop/plan，无 plan_info = 店铺没有通用计划，页面此时让卖家设置）、分销合作数据卡片（buyer/ark/get/cooperation/data，9 项指标带页面定义）、先买后退建议（guide/open/sample/query_goods_list，页面只取 total）、商品列表推广中 / 未推广（distribution/query_goods_list）。页面是创建合作计划的入口（写），创建、编辑、关闭计划与优惠券不做 同一页的「定向计划」页签与创建计划页（/app-distribution/create-promotion?type=direct、/app-distribution/plan/create）：读 direct-plans（计划组列表、一个计划组与它的商品佣金、任务、买手搜索），写 direct-plan（创建 / 改基础信息 / 终止 / 删除计划组，添加 / 改佣金率 / 删除商品；离线实现 + 对真实账号整条只读跑到发送前，没发过真实写）。专属券、锁价锁库存、口播亮点、运费宝不做。 |
| 买手广场 | `Live_Broadcast_Kol` | 2026-10-09 | `buyer-coop` | 买手广场（/app-distribution/live-broadcast/kol）：buyer-coop --view square——精选买手、新邀约数、买手标签字典、高价值匹配、买手列表（distributor-square/live/buyers）。列表是第三方个人（名称、头像、小红书号、粉丝、联系电话字段），只给计数与字段路径，行只在 --raw；平台答百万级总数、page_total 只有 5000（命令报 reachableRows；之后的页没试过）。邀约、加购物车、联系方式、曝光与筛选上报不做 |
| 合作管理 | `Cooperation_Manage` | 2026-10-09 | `buyer-coop` | 合作管理（/app-distribution/sample-manage）：buyer-coop --view samples——四种拿样方式 × 状态页签的计数（plans/sample_order/count）、待审核徽标（plan/sample/reviewing/count）、样品订单列表（plans/sample_order/list，总数 0 时整个列表字段缺省，平台拼写 sampe_orders）。账号没有样品单（全零），行结构没见过；审核、暂停、放行不做 |
| 买手数据 | `Buyer_Data_Board` | 2026-10-09 | `buyer-coop` | 买手数据（/app-distribution/dataView）：buyer-coop --view data——数据更新日、总览 12 项（页面卡片带定义）、30 天趋势、买手维度表、订单明细，近 1 / 7 / 30 日与自定义窗口。账号当日有数据（买手表与订单明细都有行）：与总览、趋势逐项对账一致，金额是元（与订单列表对账）；商品维度表（--dimension item）已读；选品转化标签只在页面代码里，没读 |

页面补充（仅确认可见功能，不增加接口或命令验证计数）：

| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |
|---|---|---|
| 2026-09-29<br>`/app-distribution/sample-manage` | 合作管理落到样品管理；通用券管理；免费样品、先买后退、优惠买样、申请购买样品；审核、发货、履约、还样等状态；批量通过/拒绝入口；更多功能前往蒲公英的提示 | 只看默认样品管理页，其他标签内容与接口待探查；跨站功能与千帆站内分别登记。 |

<a id="module-ads"></a>

### 推广（乘风）

读取范围：账户、新客建议、投放笔记、计划列表与详情、整体概览、简单投、标准投报表、推广工具。

写入范围：已实现未真实写入：新建、暂停、恢复、删除，执行当前仅支持 page；HTTP 写入尚未验收且被命令拒绝。计划编辑（`campaign-edit`，第二十轮第三批，离线 + 只放行读的整条跑过，账号没有计划所以列表行与六个写的应答都没见过）：日预算、简单投 ROI（**计入赔付规则限制的出价次数，不可复原**）、新客快投、智能优惠券，标准投的投放日期与重命名；标准投的 ROI 与新客快投、旧 ROI 弹窗、整单编辑（`r2/ad/edit`、`ad/edit`）、账户级预算与钱包（永不实现）没做。**2026-10-14**：全域推广新建加了 `--auto-notes`（读推荐笔记）、`--pause-after-create`（应答点名计划后补发一次暂停）、`--note-id`（手选笔记，`enableManualSelectNote: 1`，配读命令 `ad-notes` 列出账号可选的笔记及其关联商品）；标准投创建（`standard-create`，商品推广×日常销售 / 笔记加热、托管通投；离线 + 整条只读跑到发送前，账号没有笔记所以停在 `note/batch_note` 答空）已做；**账号没有任何笔记（推荐 / 选择器 / 商品笔记数都是 0），页面自己也不让建，真实上架要等账号里有一件商品挂上笔记** **批量暂停（`campaign-batch-status`，2026-10-20 离线交付，2026-10-21 起一个计划的请求经真实验证；一个请求里有两个以上计划没验证）**：推广管理批量条的「暂停」——一个进程跑完整批，在跑的计划按每组至多 10 个、一个请求发出，每个计划逐个读回，一组不全成功不终止整个运行，批量形态只做暂停。**批量改预算 / ROI（`campaign-batch-edit`，2026-10-20 离线交付，2026-10-21 起一个计划的请求经真实验证；一个请求里有两个以上计划没验证）**：推广管理批量条的两个批量——一个进程跑完整批，计划列表 / 特性开关各读一次、每个计划读一次详情，需要改的按每组至多 10 个、一个请求发出（`campaign/update/budget` 的 budgetList、`update/bid_v2` 的 campaignList），每组写完逐个读回，任何一组不是全部读回成功就停；`--plan` 只读判定；登记 `ad.campaign.budget.batch_set` / `ad.campaign.bid.batch_set`，直连 HTTP 另行验收。。

现有读命令：`campaigns`、`campaign`、`ad-report`、`account`、`trial-suggest`、`trial-notes`、`ad-notes`、`ad-overview`。

现有写命令：`trial-create`、`campaign-batch-edit`、`campaign-batch-status`、`campaign-status`、`campaign-edit`、`standard-create`。

下一步：补真实计划与非零报表、标准投详情、素材读回；首次真实写入另行约定对象和预算。HTTP 写入作为后续传输能力单列验收：签名、请求体、只发一次、异常后的读回、逐字段核验及复原；当前拒绝不代表平台禁止 HTTP。删除核验需已删除列表正面证据，不能仅看原列表消失。

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 新建推广 | `Arkad_Create` | 2026-09-28 | `trial-suggest`、`trial-notes`、`ad-notes`、`trial-create`、`standard-create` | 新客账号被重定向到新客试投页；简单投（trial-create）与标准投（standard-create：商品推广×日常销售 / 笔记加热）的创建都在页面传输上真实验证过（2026-10-15，F44–F48：建 → 立即暂停 → 改数值 → 删除，没有花费）；创建行停在 ACCEPTED_UNVERIFIED（平台把 optimizeTarget 83 存成 96 等，F49 逐项解释）；商品推广的投放载体是笔记，账号要先有挂了商品的笔记；标准投创建（standard-create）2026-10-15 W38 / F52 已在直连 HTTP 上验收（创建 + 暂停 + 删除，会话文件、调试端口不可达）；简单投创建（trial-create）走 HTTP 未验收（写死只走页面） |
| 推广管理 | `Arkad_Manage` | 2026-09-28 | `campaigns`、`campaign`、`campaign-status`、`campaign-edit`、`campaign-batch-edit`、`campaign-batch-status` | 页面被新客试投重定向，接口按 bundle 调通；计划的暂停 / 启用 / 删除（campaign-status）与编辑（campaign-edit：日预算、ROI、起止日 / 长期、重命名）已在页面传输上对真实计划验证（2026-10-15，F44–F48，计划随后都已删除，账号现在没有计划）；新客快投联动出价、智能优惠券（--qcpx，本账号被拒）、不限预算、不暂停的真投放没验证；2026-10-15 W36 / F50：改名、日预算、起止日 / 长期三项已在直连 HTTP 上真实验收（登记表有 http 记录）；暂停 / 启用 / 删除（campaign-status）2026-10-15 W37 / F51 也已在直连 HTTP 上验收（删除用会话文件、调试端口不可达）；ROI 走 HTTP 未验收 |
| 推广数据 / 整体概览 | `Arkad_Data_home` | 2026-10-13 | `ad-overview` | 推广数据·整体概览（/app-ad/ark-data-home）：账号被重定向到 /app-ad/ad/new-customer-trial/create（乘风新客试投页，与 trial-suggest / trial-create 同一页），所见请求都是新客试投页的（ad/new/customer、ad/r2/suggest、ad/roi/suggest、ad/task/*、ad/coupon/querylist_new_cust 等），整体概览自己的数据接口没有出现。乘风档案版本 1.210.1，抓包 X-s 78/78。账号过了新客阶段后再抓；未做命令；2026-10-15：命令 ad-overview 读四张消费卡（接口来自页面代码与探查，页面自己的请求在这个账号上仍被重定向到新客试投页而没抓到） |
| 推广数据 / 简单投 | `Arkad_Data_Increment` | 2026-09-28 | `ad-report` | 页面被重定向，接口按 bundle 调通；2026-10-15：简单投报表由 ad-report --report simple 读（webModule roi2_report_page，账户 / 笔记 / 商品 / 主播 / 直播间五个标签都答 code 0，账号没有消费、没见过有数据的行；页面本身仍被重定向，请求形状来自页面代码） |
| 推广数据 / 标准投 | `Arkad_Data_Base` | 2026-09-28 | `ad-report` | 页面被新客试投重定向；2026-10-15：标准投报表由 ad-report --report standard 读（webModule base_report_page，八个标签的组合都答 code 0；页面本身仍被重定向）；--unit SUMMARY 是页面的汇总（一个商品一行，overview-products --with-ads 用它） |
| 推广工具 | `Arkad_Tools` | 2026-10-13 | — | 推广工具（/app-ad/ad/tools）：与整体概览同样被重定向到 /app-ad/ad/new-customer-trial/create，没有看到工具页自己的请求（见 Arkad_Data_home）。账号过了新客阶段后再抓；未做命令 |

<a id="module-orders"></a>

### 订单

读取范围：订单列表与详情、状态计数、发货管理、物流异常、订单工具、电子面单、发货异常。

写入范围：已做（离线，没发过真实写）：订单备注 / 插旗（order-mark，第十九轮）、修改运单与取消取件（order-express-set、pickup-cancel，第二十轮，买家可见，真实验证逐单约定）、自己联系物流的发货（order-ship：整单 / 拆包 / 无物流发货，第二十轮第三批，没有撤销发货，`--check` 与 `tools/dry-execute.mjs` 已对真实订单跑到发送前）；第四批 W14 已做（离线）：虚拟充值发货（order-ship-virtual）、合并发货（order-ship-merge：恰为平台列出的一整组）、在线寄件整单 / 拆单 / 合并（order-ship-online：服务 / 日 / 时段 / 重量对平台此刻的报价逐项核对，叫快递员上门、运费揽收后从店铺余额扣）、补发（order-supplement：驼峰体）、取消并重发（order-reship），对真实待发货订单整条跑到服务读 / 发送前，账号没有合并组、寄件单、虚拟订单与可补发订单；规格已读、没做：改价、改地址、QIC / Excel 批量发货、发货协商、小额打款（动店铺余额，资金动作不纳入）等。

现有读命令：`orders`、`order`、`logistics-abnormal`、`shipping`、`shipping-abnormal`、`waybill`、`freight-insurance`、`fulfillment-programs`、`logistics-tools`、`freight-service`、`guarantee-programs`、`micro-remittance`。

现有写命令：`order-mark`、`order-express-set`、`pickup-cancel`、`order-ship`、`order-ship-virtual`、`order-ship-merge`、`order-ship-online`、`order-supplement`、`order-reship`。

下一步：订单列表与详情、发货管理（在线发货、自行联系标签）、发货异常、物流异常、电子面单申请页已读（第十二轮，VALIDATION §二十六）；状态码名称表已补（页面标签分组＋行自带 statusDesc）；金额单位是元（§二十五）。缺口：面单发货、手动发货标签（工单列表，账号无数据、行结构未知）、订单工具页（加载时没有读取接口；报表与导出是写文件类）、物流异常九种类型只见一种、发货异常缺货类型与进行中订单无实例、已申请电子面单快递公司行结构、上门取件费用预估（是报价请求，不是读）、订单页 bill-type 头对有打单来源的订单是否有影响（本账号无差别）。发货、打印、合并发货、取件、标记为已处理、申报、导出等写入都不做，真实操作逐项约定。默认隐藏买家个人信息。 第二批（第二十轮，F18）：freight-insurance（运费险）、fulfillment-programs（安心购 / 假一赔四 / 极速退款 / 现货激励）、logistics-tools（运费策略 / 模板 / 地址库 / 物流模板）已做，页面与 HTTP 逐项相同；运费宝 / 安心购 / 假一赔四页面由第四个订单前端 `fulfillmentserviceark` 承载（第二十轮 F20：档案、bundle 与接口目录已补）；第四批 S6 读完页面代码做了 `freight-service`（运费宝页）、`guarantee-programs`（假一赔四、坏损包赔、正品保障条款、消费者权益；**安心购页只渲染「业务已下线」、不发请求**）、`micro-remittance`（小额打款开关，售后前端），页面与 HTTP 逐项相同；没读过的：保单记录与已加入活动的行、年框字段、开通前检查失败码 510 / 511 / 512 的真实应答（账号没开通运费宝）。极速退款的两个接口在四个订单前端的共用模块里，承载它的页面未确认。

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 订单管理 | `Order_Query` | 2026-09-28 | `orders`、`order`、`order-mark`、`order-express-set`、`order-ship`、`freight-insurance`、`micro-remittance`、`order-ship-virtual`、`order-ship-merge`、`order-ship-online`、`order-supplement` | 买家信息默认不输出；解密接口不做 |
| 发货管理 | `Order_Dispatching` | 2026-09-29 | `shipping`、`pickup-cancel`、`order-ship`、`fulfillment-programs`、`logistics-tools`、`order-ship-virtual`、`order-ship-merge`、`order-ship-online`、`order-reship` | 四个标签：在线发货与自行联系已读（角标、优先发货、合并订单、上门取件、订单列表）；面单发货、手动发货列工单（workorder/list、mergeable_list），账号无数据、行结构未知，未读；批量打单/发货/合并发货/取件、取件费用预估（报价请求）不做 |
| 物流异常 | `Logistics_Abnormal` | 2026-09-29 | `logistics-abnormal` | 列表、分类型计数、类型/时限表、物流公司字典已读；标记为已处理与导出不做；账号只有 1 条已结束记录 |
| 订单工具 | `Order_Report` | 2026-09-29 | — | 订单工具页（/app-order/report/list）加载时只有外壳与开关类请求（seller/detail、kv/common 文案配置、switchgray、delivery/revamp/gray），没有可读的数据接口；页面的报表与导出是点击后在服务端生成文件的操作（导出类不当作只读），不做。点击式探查未做（capture --click 不在本轮范围） |
| 电子面单 | `Order_ElectronicSurface` | 2026-09-29 | `waybill` | 灰度开关、账号状态、已申请与可用快递公司已读；bill-type: xhs 头对快递公司字典是必须的（不带答空列表）；申请、授权、模板、打印不做；账号未开通电子面单 |
| 发货异常 | `Order_Abnormal` | 2026-09-29 | `shipping-abnormal` | 五张卡片与异常订单列表已读（含总罚款金额视图，卡片 分 ↔ 行 元 已核对）；申报、发货、导出不做；账号无进行中的异常订单 |

页面补充（仅确认可见功能，不增加接口或命令验证计数）：

| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |
|---|---|---|
| 2026-09-29<br>`/app-order/partner/dispatching` | 发货管理：面单发货、手动发货、在线发货、自行联系四个标签；待发货/临期/已超时角标；优先发货统计；合并订单；上门取件汇总与优惠活动；批量打单、发货、合并发货（写） | 落地到 /app-fulfillment-order/order/shipping/online-send；四个标签各有路由，在线发货与自行联系列订单（场景 20、21），面单发货与手动发货列工单；只读，没有点击任何发货、打印或取件按钮。 |
| 2026-09-29<br>`/app-order/abnormal/order/package` | 发货异常五张卡片：待处理异常、发货即将超时、已超时未发货-未缺货、已超时未发货-缺货、总罚款金额；异常订单列表；申报 | 卡片与列表是订单列表组件的异常场景（requst_from 15）；只读，未点击申报。 |
| 2026-09-29<br>`/app-order/abnormal/order/logistics` | 物流异常按类型的计数与列表；状态、处理状态、类型、快递公司、订单号、运单号、发运时间筛选；标记为已处理；导出 | 九种异常类型与时限表来自页面接口；只读，未点击标记或导出。 |
| 2026-09-29<br>`/app-order/waybill/apply` | 电子面单开通状态与模板；已申请的快递公司；可申请的快递公司字典；申请与授权（写） | 新版电子面单店铺的请求带 bill-type: xhs 头；只读，未点击申请。 |
| 2026-09-29<br>`/app-order/report/list` | 订单工具：报表与导出 | 加载时没有可读的数据接口；点击后才生成文件的操作未做。 |

<a id="module-aftersale"></a>

### 售后

读取范围：售后工作台（列表、详情、状态标签与订单关联已有 aftersales、aftersale）、退货物流轨迹、原因与状态字典、服务指标、投诉纠纷（我被投诉、售后纠纷）。

写入范围：已做（离线，没发过真实写）：延长处理时间（aftersale-delay：仅退款的 handle 与待收货的 receive，第二十轮）、同意（aftersale-agree：三种退款动钱不可撤回、同意退货给退回地址）与拒绝（aftersale-reject：要凭证图片的原因不支持，平台二次确认只报告），第二十轮第三批；账号 19 个售后单全部已完成或已取消，按钮形状仍只来自页面代码；换货收发货与代填运单（aftersale-exchange）、自动类五种（aftersale-auto：物流签收自动退、直接退款、省心拦截退、拦拒自动退、自动拒绝）、快递拦截（aftersale-intercept，只发 create，`validate` 不登记）已做（离线，第二十轮第四批，对 19 个已完成单整条跑过，按钮真实形状没见过）；协商（aftersale-negotiate）、举证 / 留言（aftersale-evidence）、运费报销（aftersale-freight-claim：只有同意发送，修改与拒绝要凭证图片 → 一律拒绝）、申诉（aftersale-appeal：本账号灰度走仲裁页，站内申诉不存在）、助手策略启用 / 停用 / 删除（aftersale-assistant-set）已做（离线，第四批 W16，整条只读跑过）；**2026-10-14 账号出现第一个进行中的售后单（待商家审核的退货退款）**，同意退货路径整条跑到发送前、协商被平台置灰（多商品订单暂不支持协商工具）、拒绝的 7 个原因全部要凭证图片、延期与举证无按钮——真实按钮与表单形状第一次与页面代码对上；规格已读、没做：凭证图片上传（拒绝实际不可用）、助手策略的新建与修改、批量与一键动作一律不碰；退款、举证与纠纷提交需逐项约定。

现有读命令：`aftersales`、`aftersale`、`disputes`、`aftersale-reasons`、`aftersale-tracking`、`aftersale-indicators`、`aftersale-assistant`、`aftersale-negotiation`、`aftersale-arbitration`。

现有写命令：`aftersale-delay`、`aftersale-agree`、`aftersale-reject`、`aftersale-exchange`、`aftersale-auto`、`aftersale-intercept`、`aftersale-negotiate`、`aftersale-evidence`、`aftersale-freight-claim`、`aftersale-appeal`、`aftersale-assistant-set`。

下一步：列表与详情已读，页面与 HTTP 一致，与订单双向对账，个人信息默认不输出；第十二轮补退货物流轨迹（aftersale-tracking，16 单逐个读过）、退货原因字典（平台忽略页面发的 return_types，在行上应用）、状态字典、服务指标（aftersale-indicators，同行排名是推断的）与投诉纠纷两页（disputes：账号在所有页签下都没有工单，行结构与筛选效果待验证）。账号无实例、行为待验证：换货、已发货仅退款、平台介入中、待商家举证、快递拦截、极速退款、催处理、页大小上限；工单的行结构与筛选、诊断建议的条目。缺口：单个售后单的纠纷记录（after-sale/arbitrate/<id>/list）、运费凭证与运费报销、举证照片、快递公司字典、工单详情（cs/ticket/detail）、申请时间筛选的取值格式；所有处理类写入（审核、同意、拒绝、协商、转交、快递拦截、工单处理与创建、举证上传）不做，需逐项约定。 第二批（第二十轮，F19）：aftersale-assistant（售后助手）、aftersale-negotiation（拒绝 / 协商）、aftersale-arbitration（纠纷 / 举证 / 运费报销 / 运费险 / 拦截日志）已做，19 个售后单逐个读、页面与 HTTP 逐项相同；账号没有进行中的售后单，场景 / 推荐 / 纠纷 / 举证配置的行结构没见过。小额打款记录（compensations，资金页面、不在账号菜单）没读。

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 售后工作台 | `AfterSale_List` | 2026-09-29 | `aftersales`、`aftersale`、`aftersale-tracking`、`aftersale-reasons`、`aftersale-indicators`、`aftersale-delay`、`freight-insurance`、`fulfillment-programs`、`aftersale-assistant`、`aftersale-negotiation`、`aftersale-arbitration`、`aftersale-agree`、`aftersale-reject`、`freight-service`、`guarantee-programs`、`aftersale-exchange`、`aftersale-auto`、`aftersale-intercept`、`aftersale-negotiate`、`aftersale-evidence`、`aftersale-freight-claim`、`aftersale-appeal`、`aftersale-assistant-set` | 售后工作台列表与详情已读（只读；前端 fulfillmentaftersaleark，无买家信息输出）。第十二轮补：退货物流轨迹（aftersale-tracking）、退货原因字典（aftersale-reasons）、售后状态字典（aftersales --statuses）、服务指标与异常标准与诊断（aftersale-indicators）。不做：批量审核/退款/换货/确认收货、单个审核与同意/拒绝、协商、转交、快递拦截与自动退款设置、导出明细、售后助手（写或生成文件）、举证照片（用户上传的图）。标签未做：催处理与待商家举证（灰度后）、快递拦截三个（要先开通服务）、极速退款（带时间窗的标签）；平台介入中用 --status 14。未做的读：单个售后单的纠纷记录（after-sale/arbitrate/<id>/list，账号没有、应答不带 data）、快递公司字典（returns/companies/v1 只见于页面代码，subscribed_cp_list 账号为空且含义未定）、快递拦截日志（after-sales/logistic-status-logs 是拦截服务的日志、不是物流轨迹，账号未开通该服务）、运费凭证与运费报销（after-sales/reimbursement）。账号无实例：换货、已发货仅退款、平台介入、待举证、快递拦截、极速退款、催处理；诊断建议为空。写入：延长处理时间由 aftersale-delay 做（--kind handle \| receive，只在平台下发按钮且未置灰时发；离线交付，尚未真实验证）；其余处理类写入仍不做 S1 包（2026-10-13）补：售后助手（aftersale-assistant：助手页是列表页上的链接 /app-order/auto/aftersale，不是菜单入口）、协商与拒绝的预读（aftersale-negotiation）、详情页的纠纷与运费面板（aftersale-arbitration）。W7 包（2026-10-13，离线）补：同意与拒绝——aftersale-agree（三种退款：同意退款 / 换货转退款 / 确认收货并退款，动钱、不可撤回；与同意退货 / 同意换货）与 aftersale-reject（拒绝申请 / 拒绝收货），都只在服务端下发的按钮存在且未置灰时发，没有真实写过；批量、协商、直接退款、运费报销、拦截、举证仍不做。W15 包（2026-10-13，离线）补：物流类与自动类动作——aftersale-exchange（换货确认收货 / 确认收货并发货 / 发货 / 修改物流信息，与代买家填写退货 / 换货运单）、aftersale-auto（物流签收自动退、直接退款、省心拦截退、拦拒自动退、开启自动拒绝，四个动钱且没有页面能撤回）与 aftersale-intercept（快递拦截，只发 create、不问 validate，要 --intercept），都只在服务端下发的按钮存在且未置灰、订单类型与状态是页面的表所列时发，没有真实写过；批量、协商、举证、运费报销、助手策略的新建与修改仍不做。 |
| 投诉纠纷 / 我被投诉 | `My_Appeal` | 2026-09-29 | `disputes`、`aftersale-appeal` | 三个页签（待处理、已处理、平台处理）与筛选（订单号、工单号、投诉原因、投诉状态）已读；账号在三个页签下都没有工单，行结构未知，筛选无法逐行核对；申请时间筛选的取值格式未知，未做；处理与创建工单、留言、举证上传、工单详情不做 |
| 投诉纠纷 / 售后纠纷 | `After_Sale_Arbitration` | 2026-09-29 | `disputes`、`aftersale-evidence` | 三个页签与筛选（订单号、工单号、售后单号、处理状态）已读；账号在三个页签下都没有工单，行结构未知；处理纠纷、举证、工单详情不做 |

页面补充（仅确认可见功能，不增加接口或命令验证计数）：

| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |
|---|---|---|
| 2026-09-29<br>`/app-order/aftersale/list` | 售后服务指标；临期、催处理、平台介入、待举证筛选；仅退款、退货、换货、商家收货/发货；快递拦截状态与极速退款；批量退款/退货/换货/确认收货入口；导出明细；售后助手链接 /app-order/auto/aftersale?from=aftersale_list | 仅页面查看；批量操作、自动退款/拦截设置、详情及导出均未执行。助手链接已见但未打开。 |
| 2026-09-29<br>`/app-merchant/cs/appeal/list` | 我被投诉：待处理、已处理、平台处理三个页签；筛选：订单号、工单号、申请时间、投诉原因、投诉状态；各页签的规则说明文字；工单详情与处理（写） | 前端 app-merchant-ticket；只读，未点击任何工单；账号在三个页签下都没有工单。 |
| 2026-09-29<br>`/app-merchant/cs/arbitration/list` | 售后纠纷：待处理、已处理、平台处理三个页签；筛选：订单号、工单号、售后单号、处理状态、申请时间；纠纷单举证与处理（写） | 与我被投诉同一前端与同一列表接口，searchType 不同；只读；账号没有纠纷单。 |
| 2026-09-29<br>`/app-order/aftersale/detail` | 售后详情：状态与进度、退款与审核信息；退货物流轨迹；举证照片与运费凭证；该售后单的纠纷记录；协商场景模板；运费险与运费报销；审核、同意、拒绝、协商、拦截（写） | 详情命令（第十一轮）之外，本轮读了物流轨迹；其余只读接口多为空或含用户上传内容，未做；没有点击任何操作按钮。 |

<a id="module-finance"></a>

### 资金

读取范围：货款资金、店铺保证金、结算账单、国补订单结算；同名结算入口保留各自菜单 code。

写入范围：当前只读；充值、支付、提现等资金动作不纳入本期。

现有读命令：`funds`、`deposit`、`settle-bills`。

现有写命令：—。

下一步：已做（只读）：货款资金（funds）、店铺保证金（deposit）、结算账单四个视图（settle-bills：结算明细、待结算、日账单、月度汇总单），与订单、售后、动账明细对账见 VALIDATION §三十。待做：国补订单结算（rfsettlemng，需卖家 ID，账号无数据）、结算账户的入账与提现记录、欠款、保证金退还与变更记录、账单编号筛选与明细时间类型切换、单笔结算明细详情、其他结算单、资金账单；同名两个「结算账单」入口按菜单 code 分开（旧入口落在月度汇总单）。提现、充值、绑卡、发票、导出不纳入

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 账户管理 / 货款资金 | `Account_ThirdSettle` | 2026-10-08 | `funds` | 货款资金：落在 /app-merchant/third-settle/account（前端 ark-app-merchant）。读：余额与结算账户、售后冻结金额、动账明细（四个筛选）、提现记录、冻结与售后冻结记录。不做：提现、充值、绑卡解绑、导出动账明细、提现资格检查（canWithdraw）。只见于页面代码、未接：结算账户的结算入账与提现记录（queryStatementInRecords、queryWithdrawRecords、queryWechatWithdrawRecords）、欠款（pageQueryArrearsInfo）、提现咨询记录 |
| 账户管理 / 店铺保证金 | `Account_Deposit` | 2026-10-08 | `deposit` | 店铺保证金（前端 biz-finance）：账户与记录。不做：充值、提现、提现资格检查（depositCanWithdraw 答银行账户）。只见于页面代码、未接：保证金退还记录（deposit/refund/list）、变更记录（queryDepositChangeRecords） |
| 账单管理 / 结算账单 | `Account_Settlement` | 2026-10-08 | `settle-bills` | 同名「结算账单」的旧入口：/ark/finance/settle 跳到 /app-finance/bill/settle/monthly（月度汇总单，settle-bills --view monthly）；与 Bill_Settle 是同一前端的不同子标签，按菜单 code 分开登记、不去重 |
| 账单管理 / 结算账单 | `Bill_Settle` | 2026-10-08 | `settle-bills` | 结算账单（/app-finance/bill/settle 的结算明细、日账单、月度汇总单三个子标签）与待结算订单（/app-finance/bill/to-settle）。不做：导出、下载账单文件、发票申请 |
| 账单管理 / 国补订单结算 | `Account_SubsidyOrderSettle` | 2026-10-08 | — | 国补订单结算（/app-merchant/subsidy-settle，前端 ark-app-merchant，抓包 X-s 19/19、X-S-Common 5/5、drift false）：加载时发 POST /rfsettlemng/bill/query_summary_bill（体带 participantCode = 卖家 ID，页面先调 getSellerId）与退款决策计数。账号没有国补订单、行从没见过，未做命令（登记为缺口） |

页面补充（仅确认可见功能，不增加接口或命令验证计数）：

| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |
|---|---|---|
| 2026-09-29<br>`/app-merchant/third-settle/account` | 店铺余额、微信、支付宝账户；冻结记录；欠款记录；动账明细、提现记录；时间/资金流向/交易类型/业务编号筛选；银行卡管理、提现、充值、导出入口 | 默认页读取；资金动作与银行卡管理不执行。页面自 /app-merchant/third-settle 加载后转到 /account，不把短暂的占位标题当作最终不可访问。 |
| 2026-09-29<br>`/app-finance/bill/settle` | 结算明细；日账单；月度汇总单；订单结算款与其他服务款；待结算订单链接 /app-finance/bill/to-settle；结算详情入口；订单/商品明细导出；国补订单结算、切换旧版 | 页面提示结算明细不包含充值、提现等全部动账，不能直接作账户余额对账依据；各标签、链接详情与导出接口待确认。 |

<a id="module-data"></a>

### 数据中心

读取范围：总览；商品、流量、类目；笔记；直播；交易、退款与订单；搜索；市集；店铺与群聊；评价、售后、物流、客服；市场；营销；帮助与下载（下载记录、指标注释）。

写入范围：暂无业务写入目标；报表导出任务是否改变平台状态需单独确认。

现有读命令：`data-blocks`、`data`、`shop-data`、`item-data`、`trade-data`、`traffic-data`、`search-data`、`service-data`、`download-records`、`metric-notes`、`goods-data`、`note-data`、`live-data`、`fair-data`、`store-data`、`market-data`。

现有写命令：—。

下一步：第十三、十四轮：27 个菜单入口都有具名命令。第十三轮：交易（成交分析、账号分析、买手数据、订单明细、退款分析两种口径）、流量、搜索、服务（trade-data、traffic-data、search-data、service-data），下载记录与指标注释；第十四轮：商品（类目分析、实时商品）、笔记（我的笔记、买手笔记、笔记蓝链）、直播（场次、分析、主播）、市集、店铺（主页、群聊）、市场（goods-data、note-data、live-data、fair-data、store-data、market-data），以及 --check-missing（全零趋势行逐日读汇总，两种零都真实存在）。每块写明统计日期与窗口、北京时区、单位及来源、比较周期、缺失与零，与页面自己的应答逐块对账、页面与 HTTP 一致、独立运行。第十五轮：总览与商品总览（shop-data、item-data）按同一标准重做（服务雷达的聚合请求、实时卡片「昨日」是昨天全天、商品排行的载体与经营方式逐行核验）。剩余：页面有而没做成选项的筛选（笔记账号与发布时间窗、直播账号类型与按日 / 自然周月、进店来源的来源页与用户类型、市集各载体明细、实时商品规格视图与搜索、直播榜类目与金额区间）；账号无数据、保留待验证：客服数据、直播场次与正在开播、笔记列表与流量来源、买手笔记、群聊成交、市场直播榜的行、主账号主播的流量明细与漏斗、下载记录的行结构、客服周 / 月的比较周期；实时商品金额待有成交的日子同订单对账；ex 比较量的含义；日界线对支付时间没有用账号数据分开。「同行优秀」类块读作基准、标为推断，不据此作判断。

| 菜单入口 | code | 探查记录 | 关联命令 | 限制 / 待办 |
|---|---|---|---|---|
| 数据 | `DataCenter` | 2026-09-28 | `shop-data`、`data`、`data-blocks` | 逐命令证据见 FEATURE-MAP；不代表整个入口完成 |
| 总览 | `DataCenter_Overview` | 2026-10-08 | `shop-data`、`data`、`data-blocks` | 总览页（shop-data）：经营数据与趋势、服务雷达（聚合请求）、服务总览与趋势；--view realtime 实时卡片与分时段数据 |
| 商品 / 商品总览 | `DataCenter_Goods` | 2026-10-08 | `item-data`、`data`、`overview-products` | 商品总览页（item-data）：商品总览与趋势、商品排行（搜索、载体、经营方式、分页与排序） |
| 商品 / 实时商品 | `DataCenter_Goods_Real_Time` | 2026-10-08 | `goods-data` | 实时商品页（goods-data --view realtime）：页面自己的 GET business_data/realtime_item_v2（今日截至统计时刻，商品 SPU 视图，按支付金额降序） |
| 商品 / 流量分析 | `DataCenter_FlowOverview` | 2026-09-29 | `traffic-data` | 流量分析页（traffic-data）：流量总览、成交金额的载体构成、载体列表 |
| 商品 / 类目分析 | `DataCenter_Goods_Analysis` | 2026-10-08 | `goods-data` | 类目分析页（goods-data --view category）：交易类目树 arkSellerCategoryDataListV2（一级类目下挂二级类目，整表） |
| 笔记 / 我的笔记 | `DataCenter_GoodsNote` | 2026-10-08 | `note-data` | 我的笔记页的商品笔记标签（note-data --view goods）：账号列表、总览、核心数据与趋势、笔记列表、流量来源 |
| 笔记 / 买手笔记 | `DataCenter_NotCooperate` | 2026-10-08 | `note-data` | 买手笔记页（note-data --view cooperate）：合作作者、提及数、购物笔记总览与趋势、购物笔记明细 |
| 笔记 / 笔记蓝链 | `DataCenter_NoteBlueChain` | 2026-10-08 | `note-data` | 笔记蓝链页（note-data --view blue-link）：笔记作者与蓝链作者选择器、总览与趋势、笔记列表（--goods-type） |
| 直播 / 直播场次 | `DataCenter_LiveList` | 2026-10-08 | `live-data` | 直播场次页（live-data --view sessions，默认今日实时）：正在开播的直播间、场次列表、账号列表与总览、直播主账号 |
| 直播 / 直播分析 | `DataCenter_LiveOverview` | 2026-10-08 | `live-data` | 直播分析页（live-data --view overview）：直播数据总览与趋势、直播商品、直播账号 |
| 直播 / 主播分析 | `DataCenter_AnchorAnalysis` | 2026-10-08 | `live-data` | 主播分析页（live-data --view anchors）：主播列表、主播汇总、主播商品表现；--anchor 读所选主播的汇总、直播间与商品（主播类型取自列表行） |
| 交易 / 成交分析 | `DataCenter_Business` | 2026-09-29 | `trade-data`、`data` | 成交分析页（trade-data --view deal）：成交总览、载体构成、账号构成、人群构成；块 sellerDealCarrierOverall、sellerDealAccountList、sellerTrdPopCompOverallV2 第一版已读过 |
| 交易 / 账号分析 | `DataCenter_Account` | 2026-09-29 | `trade-data` | 账号分析页（trade-data --view account）：账号列表、全部账号或所选账号（--account，先对账号列表校验）的总览、载体、发现、商品构成 |
| 交易 / 买手分析 | `DataCenter_BuyerAnalysis` | 2026-09-29 | `trade-data` | 买手分析页（trade-data --view cps）：买手总览与趋势、按载体、买手列表 |
| 交易 / 退款分析 | `DataCenter_Refund` | 2026-09-29 | `trade-data` | 退款分析页（trade-data --view refund 退款时间口径、--view refund-pay 支付时间口径，支付时间口径可选账号类型、载体、退款类型） |
| 交易 / 订单明细 | `DataCenter_Order` | 2026-09-29 | `trade-data` | 订单明细页（trade-data --view orders）：默认近 1 日，行是买家级数据，默认不输出 |
| 搜索 / 搜索总览 | `DataCenter_Search` | 2026-09-29 | `search-data` | 搜索总览页（search-data --view overview） |
| 搜索 / 引流搜索词 | `DataCenter_Search_Words` | 2026-09-29 | `search-data` | 引流搜索词页（search-data --view words） |
| 市集 | `DataCenter_Fair` | 2026-10-08 | `fair-data` | 市集页（fair-data）：市集数据与趋势、转化分析各载体（逐个请求）、商品明细、店铺准入状态、市集退款 |
| 店铺 / 店铺主页 | `DataCenter_personalHome` | 2026-10-08 | `store-data` | 店铺主页（store-data --view homepage）：店铺页数据与趋势、进店来源与趋势、进店转化漏斗与各入口页的支付金额（页面自己的两个 POST） |
| 店铺 / 群聊数据 | `DataCenter_Group_Chat` | 2026-10-08 | `store-data` | 群聊数据页（store-data --view group-chat）：群聊数据总览与趋势、群聊成交分析 |
| 服务 / 评价数据 | `DataCenter_CommentOverview` | 2026-09-29 | `service-data` | 评价数据页（service-data --view comment） |
| 服务 / 售后数据 | `DataCenter_AfterSale` | 2026-09-29 | `service-data` | 售后数据页（service-data --view aftersale） |
| 服务 / 物流数据 | `DataCenter_Logistics` | 2026-09-29 | `service-data` | 物流数据页（service-data --view logistics） |
| 服务 / 客服数据 | `DataCenter_Customer` | 2026-09-29 | `service-data` | 客服数据页（service-data --view customer，按日历周或月）：账号没有客服数据 |
| 市场 | `DataCenter_Market` | 2026-10-08 | `market-data` | 市场 / 直播榜页（market-data）：直播榜、本店的一行、类目筛选项（页面自己的三个 POST）；账号所见的榜单为空 |
| 营销 | `Promotion_Tools_data_analysis` | 2026-09-29 | `marketing-data` | 数据中心下的「营销」页 /app-promotion/promotion-tools/analysis 与「营销数据」页发同样的 7 个 mkt 请求（方法、路径、查询键、体键逐一相同；promotionark，X-s 28/28 复现），由 marketing-data 读取；没有独立命令 |
| 帮助 | `DataCenter_Download` | 2026-09-29 | `download-records`、`metric-notes` | 数据中心 / 帮助（下载中心页）：下载记录（账号没有记录）与指标注释两个标签；常见问题标签是外链，不读 |

页面补充（仅确认可见功能，不增加接口或命令验证计数）：

| 查看日期 / 页面 | 页面可见的子功能 | 待确认 / 限制 |
|---|---|---|
| 2026-09-29<br>`/app-promotion/promotion-tools/analysis` | 数据中心下的「营销」页：与营销数据页同一组 mkt 请求（营销总览、工具数据、活动明细、SKU 效果） | 请求逐一与 analysis-index 页相同，由 marketing-data 读取；没有独立命令。 |
| 2026-09-29<br>`/app-datacenter/overview` | 数据中心菜单与现有快照分组一致；经营周报入口；实时总览、经营数据概览、服务数据概览；更多指标、自营/带货切换；下载页面数据、下载全部数据 | 确认页面及导航，没有逐页验证全部数据块；下载按钮只登记不执行。 |
| 2026-09-29<br>`/app-datacenter/download-center` | 帮助入口实际进入下载中心；下载记录；指标注释；常见问题；文件名称、创建时间、操作人员、状态、操作列 | 默认下载记录为空；指标注释与常见问题只看到标签，未执行下载。 |
| 2026-09-29<br>`/app-datacenter/download-center` | 下载记录（导出文件列表：文件名、创建时间、操作人、状态、下载）；指标注释（指标词典：标题、模块、说明）；常见问题（外链） | 只读已有记录与说明，没有点击导出或下载；账号没有下载记录，行结构来自页面代码。 |
| 2026-09-29<br>`/app-datacenter/customer-data` | 客服总览（按周或月）与趋势；客服行业优秀趋势（同行优秀基准）；会话列表、评价标签、客服人员 | 账号没有客服数据；周 / 月的比较周期未核对；会话列表与客服人员含个人信息，默认不输出。 |

## 公共能力

| 能力 | 通用命令 | 覆盖内容 |
|---|---|---|
| 站点与环境 | `sites`、`doctor` | 站点表、环境诊断、登录与调试端口状态 |
| 接口探查与签名 | `endpoints`、`api`、`probe`、`sign-check`、`capture`、`sign-audit` | 按档案判断实际签名头、接口目录与漂移检测；sign-check 不把相同失败当作免签名成功，首次登录/风控/无应答时停止第二次请求（第七轮，VALIDATION §二十一），且执行前先过读守卫、--read-only 不能放行已知创建接口；probe 是受读守卫保护的只读探查入口（GET 或登记过的查询型 POST，页面与 HTTP 两条传输，其余发送前拒绝），api 是通用读写工具、不受读守卫保护，不能当作只读探查入口；通用调用不代表对应业务功能已验收（第九轮，VALIDATION §二十三）；sign-audit 把每个签名档案的落地页逐个重抓并比对（一条命令代替逐个 capture），区分「只有版本变」与「算法变了」，没看到该应用自己的请求算未覆盖而不是通过（第二十轮：发版频繁，一次发现 3 个应用升了版本） |
| 写入登记与守卫 | `writes` | 写命令只能发 src/write-guard.mjs 里登记的请求（方法、路径、页面的体键与体形），发送前核对，未登记的写发送前拒绝（第十九轮）；登记表同时是「本工具能改什么」的地图：影响范围、撤销方式、读回命令、证据、是否做过真实验证；writes 命令（本地）列出它 |
| 会话与传输 | `session-export` | 读命令支持 HTTP，营销读命令已用有效会话文件＋不可达调试端口验证独立运行、无静默回退浏览器（第八轮，VALIDATION §二十二）；trial-create/campaign-status 执行目前实现只走 page，这是当前实现限制，不是最终架构：HTTP 写入是后续单独验收项（签名、请求体、只发一次、异常后先读回、逐字段核验、复原），未验收前不做；会话文件/env/CDP 来源，分别记录发送位置、签名依赖、会话依赖及登录过期 |
| 结果与核验 | — | 应答信封、退出码、分页与结构校验；现有分页读取逐页强制校验总数，仅已确认无总数的接口可显式 totalless；读防护：读命令只发 GET 或已登记的查询型 POST，创建/编辑/结束类请求发送前拒绝（src/read-guard.mjs，第八轮）；按 ID 核对、只发一次、写后读回与无法核验字段（第七轮，VALIDATION §二十一） |
| 文件与输出 | — | 敏感文件 0600、错误脱敏、个人信息默认隐藏、原始证据留在仓库外 |
| 工程维护 | — | 离线测试、bundle 抽取、抓包证据关联、功能地图生成、变更与验证记录 |

公共能力的命令不混入业务命令计数。当前 HTTP 的 XYS 接口以免签名方式发送；若服务端要求 XYS，浏览器辅助 HTTP 签名尚未实现，不得标成已支持。

## 范围边界

- 顶栏其他站点：乘风独立站、蒲公英、专业号、学习中心，以及本次页面看到的服务市场，仅登记入口，未纳入当前千帆站内实现。
- 聚光另属 ad.xiaohongshu.com，当前范围外。
- 代投与授权、影子登录、子账号授权、充值与支付、买家信息解密，按 ROADMAP 现有范围排除；范围变更另行记录。
- 运营策略、选品定价、预算决策、审批和调度由调用方负责。模块图中的写入规划不授权真实执行。

| 顶栏入口 | 地址 | 当前归属 |
|---|---|---|
| 数据 | http://ark.xiaohongshu.com/app-datacenter/overview | 千帆站内，见对应业务模块 |
| 买手合作 | https://pgy.xiaohongshu.com/microapp/distribution/home | 外部站点，未纳入本期 |
| 乘风推广 | https://chengfeng.xiaohongshu.com/cf/home | 外部站点，未纳入本期 |
| 专业号 | https://pro.xiaohongshu.com/enterprise/active-center/lucky-draw/manage | 外部站点，未纳入本期 |
| 学习中心 | https://school.xiaohongshu.com/newhome | 外部站点，未纳入本期 |

原站核对过程与覆盖限制见 [SITE-INVENTORY.md](SITE-INVENTORY.md)。页面补充存放在 `module-plan.json.observations`，与原始菜单快照分开；新增子功能必须归属某个模块。

## 后续开发必须同步的项目

1. 开始一项功能前，在上表定位菜单 code；详情、子视图和无菜单命令也要注明所属模块。新菜单组在 `module-plan.json` 归类，新业务命令在 `feature-status.json` 登记；通用命令在 `module-plan.json.shared` 登记。
2. 按功能分别核对列表、详情、筛选、分页、计数、导出和写后读回；尚未探查的动作标为待确认，不能用通用 `api` 或 `data` 的存在宣告完成。
3. 在 `VALIDATION.md` 记录证据；分清页面 / HTTP、会话 / 签名依赖、真实数据 / 空结果 / 拒绝 / 离线 / 真实写入。不同参数与子视图的限制写入菜单和命令 note。
4. 更新模块待办与 `ROADMAP.md`，运行 `npm run render:feature-map` 同时生成两张地图。未归类菜单组、未登记 CLI 命令、悬空菜单或命令引用会直接报错。
5. 菜单、角色权限或前端版本变化后重做范围核对；抓包证据标记的维护与接口目录抽取要保留已有证据，未回填时明确记录。


# 命令与结果契约

> 这是 [README](../README.md) 之前承担的「工具层契约」：每个命令的用法、传输与登录态、结果结构与退出码。项目概览、快速开始和安全模型见 [README](../README.md)；传输、签名与分层见 [ARCHITECTURE.md](ARCHITECTURE.md)；每个菜单入口对应的接口、命令与验证状态见 [FEATURE-MAP.md](FEATURE-MAP.md)（生成的，不要手改）。

小红书千帆商家后台（`https://ark.xiaohongshu.com`，入口 `/app-system/home`）的平台工具层：商品、订单、数据中心、营销、乘风推广，后续按菜单扩展到其余模块。调用方给定参数，工具发送请求并如实返回结果；选品、定价、预算、出价等决策、审批与调度放在调用方。淘系（生意参谋、万相台）在 `campaign-engineering`，抖音系在 `douyin-engineering`，三边不共用代码。

## 准备

- Node.js 22+（推荐 24），无第三方依赖；
- 以调试端口启动的 Chrome（本机是 Chrome-Debug）：

  ```bash
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
    --remote-debugging-port=9222 --remote-allow-origins='*' \
    --user-data-dir="$HOME/Library/Application Support/Google/Chrome-Debug"
  ```

- 在这个 Chrome 里登录千帆（商家账号）。

调试端口不是默认值时设 `XHS_CDP_ENDPOINT`（如 `http://127.0.0.1:9333`）。

## 请求怎么发、登录信息在哪里

默认（`page` 传输）：请求在千帆标签页里用页面自己的 XMLHttpRequest 发出，带着页面的 Cookie、Referer、Origin，与原生请求一致。读命令另可用 `--transport http` 由本进程直发（见下一节）。两条传输都**不读取、不解密 Chrome 磁盘上的 Cookie 数据库**。

千帆页面改写过的 XHR 不会自动签名（签名是各业务前端的 axios 拦截器加的），所以工具在每次请求前从标签页读出签名需要的输入——`a1` Cookie、`b1` 指纹、`ark-access-token`、签名计数等——放进本进程内存，按该前端的算法算出 `X-s`、`X-t`、`X-S-Common`、`Authorization`，再交给页面 XHR。这些输入默认**只在内存里用于这次请求，不打印、不写盘**；落盘只有两个入口，都是操作者显式要的：`session-export --file`（会话文件，含 Cookie 与 access token）和含凭据/买家信息的 `--out`（`capture --with-values`、`orders/order --raw`），都写成 0600，放仓库外、用完删除。商品等新版前端（`XYS_` 签名）的一部分（`x3`）由页面自己的安全 SDK 函数 `window.mnsv2` 在标签页里算出。

签名的证据范围：9 个前端应用（乘风、订单、数据中心、商品、首页、营销活动、优惠券/营销工具/优惠风险/营销数据、晒单有礼、老版营销）当前版本、2026-09-28 至 09-29 各页面加载时发出的请求，工具的算法与原生逐字节一致（XYS 的 `x3` 除外，它由页面算）。写接口的原生签名没有抓到过，其他模块没有覆盖。服务端在已测的只读接口上不校验签名（`sign-check`，见 VALIDATION（内部文档） 第四、十一、二十一节）；写接口未测。细节见 [docs/REVERSE-ENGINEERING.md](REVERSE-ENGINEERING.md) 第二节。

站点没有打开的标签页时，工具在后台打开一个（留着复用）；已有的标签页只读取、不导航、不关闭。

## 传输：页面（默认）与 HTTP 直连

只读命令支持 `--transport http`（或 `XHS_TRANSPORT=http`）：请求由本地程序 `node:https` 直发，不经页面。命令、结果结构都不变。**写命令**（`trial-create`、`campaign-status`、`item-price`、`item-shelf`、`stock-adjust`、`stock-alarm-set`、`stock-rollback-set`、`review-template`、`product-template`、`custom-crowd` 等，`xhs writes` 列全）默认只走页面传输：指定 `--transport http` 或设了 `XHS_TRANSPORT=http` 时在发送前就被拒（退出 2，不发任何请求）。HTTP 写路径逐个写验收：**目前只有乘风计划的七个写验收过**（2026-10-15 五个、2026-10-16 两个）——`ad.campaign.budget.set` 日预算、`ad.campaign.time_type.set` 起止日 / 长期、`ad.campaign.rename` 改名（VALIDATION F50）、`ad.campaign.status` 启用 / 暂停 / 删除（F51）、`ad.standard.create` 标准投创建（F52，创建 + 暂停 + 删除全程用会话文件、调试端口不可达）、`ad.r2.create` 简单投创建（F60，同样全程用会话文件、调试端口不可达）与 `ad.campaign.bid.set` 目标 ROI 修改（F61，同样全程用会话文件、调试端口不可达；占一次出价次数、不可复原），登记表有 `http` 记录；其余所有写仍只走页面；这是现阶段的实现限制，**不是最终架构**。放行的门（第二十轮，`httpWriteGate`）：XYS 应用（商品 `itemark` 等，`x3` 要页面自己的 `window.mnsv2`）**永远**只走页面；md5 应用的写，登记表有 `http` 验收记录才放行，没有记录时只有操作者显式加 `--http-acceptance`（并 `--transport http`）的那一次验收运行放行，结果写进 VALIDATION，成立后由人去登记表补记录（`campaign-status`、`standard-create` 与 `trial-create`（2026-10-16 起）走同一道门，F51 / F52 / F60 之后登记表都有它们的 `http` 记录）。验收要覆盖写接口签名、请求体、只发一次、无应答后先读回、逐字段核验、复原，逐个写另行约定。`api`、`sign-check`、`capture` 也只走页面。

- **完全独立 HTTP**：乘风 / 订单 / 数据中心 / 营销（activityark、promotionark、ark-app-promotion、老版 ark，本地 md5 签名），以及商品 / 首页的免签名只读。配合下面来源 1/2，Chrome 关闭也能跑（营销命令已实测：调试端口不可达 + 会话文件，全部读到；没有会话来源时报 `[CDP_UNREACHABLE]`，不静默换来源；会话被平台拒绝报 77，不转去用浏览器的会话）。
- **HTTP 发送、浏览器辅助签名**：商品 / 首页若某接口强制 XYS 签名，`x3` 需页面 `window.mnsv2`。商品与保证金、结算账单的读接口免签名即可；**首页的 `key_metric_realtime`、`key_metric`（关键数据）强制签名**——无签名 HTTP 得 406、code −1（第十八轮实测，假会话同样 406），所以 `home --view metrics` 只走页面传输，`--transport http` 时命令把 406 改写成明确的话；首页的待办、经营建议、消息中心只带 Cookie 就接受，可 HTTP、可用会话文件独立运行。这类强制签名的接口的 HTTP 直连需浏览器，**不算完全独立**。
- **仍依赖浏览器**：默认 `page` 传输；`api`、`sign-check`；以及 cdp 会话来源。

HTTP 传输的登录态（会话来源）：

```bash
# 1. 完全独立：先导出一次（用调试端口读运行中浏览器，不解密磁盘），之后可关闭 Chrome
node bin/xhs.mjs session-export --file ~/xhs-session.json
node bin/xhs.mjs items --transport http --session-file ~/xhs-session.json
# 2. 完全独立：环境变量
XHS_COOKIE='a1=…; access-token-ark.xiaohongshu.com=AT-…' node bin/xhs.mjs orders --transport http
# 3. 缺省：经调试端口读运行中浏览器（HTTP 发送，但会话依赖浏览器，不完全独立）
node bin/xhs.mjs items --transport http
```

会话文件含 Cookie 与 access token，放在仓库外、已入 `.gitignore`。**不实现**自动读取并解密 Chrome 磁盘配置（Cookies 库 + 系统钥匙串密钥）——那是凭据外泄，被安全策略拦截，本项目不做、不绕行。


## 命令

```bash
node bin/xhs.mjs --help

# 通用
node bin/xhs.mjs doctor                               # 调试端口、千帆标签页、是否登录（只看有无，不读值）
node bin/xhs.mjs endpoints --app itemark --grep item  # 接口目录（本地）
node bin/xhs.mjs probe --path edith:/coupon/templates/v2 --query '{"page":1,"page_size":10}' --execute   # 只读探查：受读守卫保护，GET 或登记过的查询型 POST，其余发送前拒绝；页面或 --transport http
node bin/xhs.mjs api --path edith:/product/seller_item_count --body '{}'            # 预览，不联网（api 是通用读写工具，不受读守卫保护，不要用来探查）
node bin/xhs.mjs api --path edith:/product/seller_item_count --body '{}' --execute  # 按路径选签名档案；POST/PUT/DELETE 照发
node bin/xhs.mjs sign-check --path ad:/advertiser/balance --execute                 # 带/不带签名对比（只读：发送前同样过读守卫）
node bin/xhs.mjs capture --url /app-item/list/shelf --seconds 20                    # 抓包 + 签名漂移检测
node bin/xhs.mjs capture --url /app-system/home --click 'text=近7日' --click 'text=近30日' [--click-wait 2500]   # 在新开的后台标签页里点击并记录（只在 --url 的标签页，不碰操作者的）：点击后页面发的每个请求在浏览器里先暂停，只放行 GET（路径不叫改变）与登记过的读 POST，其余在发出前被拦下、只按名字列在 blocked；确认框一律取消，WebSocket.send 与 window.open 不执行；每个接口带 afterClick；元素文字不返回；点不到退出 1（VALIDATION F56）
node bin/xhs.mjs sign-audit [--app itemark,ads-cf] [--seconds 10] [--list]           # 每个签名档案一个落地页（reference/sign-audit-pages.json）逐个重抓：ok / 只升版本 / 算法变（只读；发版后跑这一条）

# 商品 · 订单 · 数据中心（只读）
node bin/xhs.mjs items --tab shelf --page-size 20 --all
node bin/xhs.mjs overview-products [--tab shelf] [--date recent_7|recent_30|A..B] [--sort payGmv:desc] [--notes with|without] [--sold] [--limit 20] [--summary-only] [--with-ads]   # 在售商品一张表：商品管理的行 × 数据中心商品排行（某个窗口的支付金额、件数、浏览、访客、加购…）× 已发布笔记数；排行里没有行的商品 sales 为 null（不是 0）；只对可加的列求和，并与同窗口的商品总览核对；每行带由它自己的行派生的漏斗（访客 → 加购 → 支付、加购未支付，可 --sort cartedNotPaid 等）；--with-ads 再连上简单投 / 标准投按商品的推广消费（--sort adFeeSimple 等；某类没有行是 null）
node bin/xhs.mjs items --with-notes --all --page-size 100                     # 只列有已发布笔记的商品（列表的「商品笔记」列 product_note_num > 0；全域推广要求每个商品都有笔记）
node bin/xhs.mjs item --item-id <商品ID>
node bin/xhs.mjs reviews [--view overview|list|all] [--level bad,middle,good] [--content image,text] [--reply replied|unreplied] [--appeal none|appealing|failed] [--sku-score 1,2] [--logistics-score …] [--service-score …] [--from YYYY-MM-DD --to YYYY-MM-DD] [--search <订单号|商品ID|名称词>] [--page-size 20 --all]   # 评价管理：四张待处理卡片（带页面的定义）、等级/内容/回复计数、近 90 天评价与近 30 天晒单两块、评价列表；筛选逐行核验；正文与图片只在 --raw；不回复、不申诉、不置顶、不精选
node bin/xhs.mjs home [--view all|metrics|todos|advice|messages] [--period now|1|7|30] [--trend] [--check-yesterday]   # 首页：关键数据（实时 / 近 1、7、30 日，页面的定义与单位）、待办、经营建议、消息中心每组最新一条与未读数；关键数据只走页面传输；不点开卡片、不标记已读
node bin/xhs.mjs stock [--tab common|channel|activity] [--out-of-stock | --low] [--on-shelf true|false] [--warehouse <仓库码>] [--code <编码,…>] [--keyword <词>] [--sort stock:asc|stock:desc] [--warehouses]   # 库存管理：一行一个 SKU，每个仓库的库存（件）；只读，不调整、不清空、不导出
node bin/xhs.mjs stock-settings                              # 库存页的设置：低库存提醒（开关、阈值）与库存回补策略；只读，不改设置
node bin/xhs.mjs stock-log --sku <SKU ID> [--tab common|channel|activity] [--warehouse <仓库码>]   # 一个 SKU 的库存变更记录（最新在前，核对运行合计与当前库存）；只读
node bin/xhs.mjs warehouses [--kind manage|priority]         # 仓库管理 / 仓库优先级（账号没有自建仓库时为空）；只读
node bin/xhs.mjs orders --start 2026-09-01 --end 2026-09-27 --all
node bin/xhs.mjs order --package-id <包裹号>
node bin/xhs.mjs aftersales [--tab return-receive|pending|…] [--status 3,4] [--return-type 1] [--keyword <售后单号,订单号,商品名>] [--created 2026-09-01..2026-09-29] [--sort deadline:asc|time:desc] [--all]   # 售后工作台列表；买家信息默认不输出
node bin/xhs.mjs aftersale --id <售后单号>                    # 一条售后单：状态、页面上的操作按钮（只读取，从不点击）、进度、退款、审核；买家信息默认不输出
node bin/xhs.mjs aftersale-tracking --id <售后单号>            # 一条售后单的退货物流轨迹：公司、状态、事件（时间、城市、节点）；运单号、电话与事件文字（含快递员姓名电话）只在 --raw
node bin/xhs.mjs aftersale-reasons [--return-type 1..5] [--name <词>] [--full]   # 退货原因字典（平台忽略页面发的 return_types，筛选在返回的行上做）
node bin/xhs.mjs aftersale-indicators [--date last1|last7|last30]   # 售后服务指标：拒绝/逾期/完结时长、同行均值与排名、页面的异常阈值、平台诊断
node bin/xhs.mjs aftersales --statuses ...                   # 另读平台自己的售后状态字典
node bin/xhs.mjs disputes --type appeal|arbitration [--scope wait|handled|platform] [--counts] [--issues] [--texts]   # 投诉纠纷：我被投诉 / 售后纠纷（账号没有工单，行只在 --raw）
node bin/xhs.mjs shipping [--tab online-send|self-contact] [--list]   # 发货管理：待发货/临期/已超时角标、优先发货、合并订单、上门取件；只读
node bin/xhs.mjs shipping-abnormal [--type 1,2,3] [--status in-progress|finished] [--compensated]   # 发货异常：五张卡片与异常订单（总罚款金额 分 ↔ 行 元 核对）；只读
node bin/xhs.mjs logistics-abnormal [--status in-progress|finished|all] [--processed unprocessed|processed|all] [--type 42,104] [--company zto] [--config] [--companies]   # 物流异常：记录与平台的分类型计数；运单号只在 --raw
node bin/xhs.mjs waybill                                     # 电子面单：灰度开关、账号状态、已申请与可用快递公司（新版电子面单店铺会带 bill-type: xhs 头）
node bin/xhs.mjs data-blocks --grep 交易
node bin/xhs.mjs data --block sellerDealCarrierOverall --date recent_7
node bin/xhs.mjs shop-data [--view overview|realtime] [--date …] [--trend]   # 数据中心·总览：经营数据、服务雷达（平台把页面问的四个块合成一个答回）、服务总览与趋势；--view realtime（或 --realtime）：实时卡片与分时段数据，「昨日」是昨天全天
node bin/xhs.mjs item-data [--item <ID或名称>] [--carrier all|直播|笔记|商卡] [--manage-type all|自营|带货] [--category <一级类目> [--subcategory <二级类目>]] [--all]   # 数据中心·商品总览：总览与商品排行（载体、经营方式、类目逐行核验；类目先在页面的类目选项里查证；旧的 --pages 改为 --page / --all）
node bin/xhs.mjs trade-data [--view deal|account|cps|orders|refund|refund-pay] [--date recent_1|recent_7|recent_30|起..止] [--trend] [--sections <段>] [--account <账号ID>] [--check-comparison]   # 数据中心·交易：每块带统计日期、窗口、北京时区、金额（元）与比例的单位及来源、比较周期、缺失与零；订单明细的行（买家级）默认不输出
node bin/xhs.mjs traffic-data [--trend] [--sections carriers --all]      # 数据中心·流量分析（默认近 30 日，页面自己的默认）
node bin/xhs.mjs search-data [--view overview|words] [--word <搜索词>]   # 数据中心·搜索总览与引流搜索词
node bin/xhs.mjs service-data [--view comment|aftersale|logistics|customer] [--week <日期> | --month <YYYY-MM>]   # 数据中心·评价/售后/物流/客服（客服按日历周或月；客服的会话与人员行只在 --raw）；评价的商品列表可 --item <ID或名称>、--category / --subcategory，逐行核验
node bin/xhs.mjs download-records [--all]                                # 数据中心·下载中心的下载记录：只读已有记录，不创建报表；操作人与文件链接只在 --raw
node bin/xhs.mjs metric-notes [--modules | --title <词> | --module <模块[/子模块]> | --id <n,n> | --metric <列键>]   # 数据中心·指标注释：平台自己写的口径
node bin/xhs.mjs goods-data [--view category|realtime] [--item <ID或名称>]   # 数据中心·商品：类目分析（类目树）、实时商品（今日截至统计时刻，页面自有的 GET 接口，数字是文本读成数字；--item 是页面的搜索框：完整 ID、完整名称或名称的开头 / 结尾片段）
node bin/xhs.mjs note-data [--view goods|cooperate|blue-link] [--goods-type 全部|自营|带货]   # 数据中心·笔记：我的笔记（商品笔记）、买手笔记、笔记蓝链
node bin/xhs.mjs live-data [--view sessions|overview|anchors] [--date now|…] [--anchor <主播ID>] [--item <ID或名称>] [--contract-channel 全部|店播|K播]   # 数据中心·直播：直播场次（默认今日实时）、直播分析（直播商品可按商品与合约类型筛，逐行核验）、主播分析（主播类型取自列表行，所选主播逐行核验）
node bin/xhs.mjs fair-data [--manage-type 全部|自营|带货]                # 数据中心·市集：数据与趋势、各载体转化（逐个问）、商品明细、准入状态、退款
node bin/xhs.mjs store-data [--view homepage|group-chat]               # 数据中心·店铺：店铺主页（含进店漏斗与入口卡片，平台建议原文透传）、群聊数据
node bin/xhs.mjs market-data [--tops grow|gmv|liveView] [--window 30|90] [--seller-type 个人店|品牌店|其他店]   # 数据中心·市场直播榜：榜单行只在 --raw
node bin/xhs.mjs trade-data --trend --check-missing                  # 全零的趋势行逐日读当天汇总：null 是平台补的 0，有数字是测量的零（每个趋势至多 31 天）

# 营销（只读；营销活动=activityark，优惠券/营销工具=promotionark，晒单有礼=ark-app-promotion，满减/赠品=老 ark）
node bin/xhs.mjs activities --page-size 10        # 活动报名列表
node bin/xhs.mjs activities --registered          # 活动报名管理（该账号无记录，行结构未见）
node bin/xhs.mjs activity --activity-id <活动ID> [--sub-activity-id <子活动ID>]   # 活动详情、子活动、报名要求
node bin/xhs.mjs activity-signup --sub-activity-id <子活动ID> [--view registrable|unregistrable|registered] [--skus]   # 报名商品明细（只读，不报名）
node bin/xhs.mjs activity-todos [--only todo|recommended]   # 活动页顶部的「我的待办」与「推荐报名」
node bin/xhs.mjs long-term-signup --plan-id <计划号> [--items]   # 大促长周期报名计划：详情、协议是否已签、可报名商品（每页最多 20）；不报名、不签协议
node bin/xhs.mjs promotion-tools [--group conversion|basket|exposure] [--types --portal]   # 营销工具聚合页：14 张卡片，标明共用/独立接口
node bin/xhs.mjs coupons --tool base_coupon --status 3 --counts --catalog   # 券管理页：筛选、状态计数、渠道目录；--channel/--name/--template-id/--claim-*/--use-*
node bin/xhs.mjs coupon-create --channel 1001|48 --activity-name <名称> --claim-from <时间|now> --claim-to <时间>|--days <n> --discount <元> --total-stock <n|unlimited> [--threshold <元>] [--per-user <n>]   # 创建店铺通用券 / 店铺新人券（让利，预览给最大曝光）
node bin/xhs.mjs coupon-edit --template-id <ID> --total-stock 800 | --activity-name <名称> | --claim-to <时间> | --auto-renew on|off …   # 编辑券（整表单保存；进行中不能改领取时间、面额，限量只增不减）
node bin/xhs.mjs coupon-end --template-id <ID>                                              # 结束券（不能撤销；买家不能再领取）
node bin/xhs.mjs promotion-group-state --group-id <ID> --action pause|continue|delete|end [--show]   # 促销组（单品特价 / 限时抢购）暂停、继续、删除，定金预售结束（长任务；--show 只读说现在会怎样）
node bin/xhs.mjs live-flash-state --group-id <ID> --action pause|continue|delete [--show]            # 直播间秒杀暂停、继续、删除（按灰度读出的那一代页面的规则）
node bin/xhs.mjs activity-withdraw --sub-activity-id <子活动ID> --target-id <报名目标ID> --item-id <商品ID> [--read-current]   # 撤销一个活动报名（活动中的行进审核后不可复原）
node bin/xhs.mjs activity-edit --sub-activity-id <ID> --target-id <ID> [--price <元>] [--stock <件>]   # 修改已报名的活动价 / 库存（审核通过后价只降、库存只增）；--appeal 价格反馈
node bin/xhs.mjs activity-carry --sub-activity-id <ID>                                       # 双十一返场一键延期（页面钩子只认 2024 年两个写死的子活动，前置读今天答 500，实际发不出去）
node bin/xhs.mjs price-guarantee --action enroll|auto-on|auto-off|cancel|change-price|status --sku-id <ID>   # 买贵必赔：报名、自动报名开关、退出、改价到价优达标价（买家可见、不可撤销）；status 只读
node bin/xhs.mjs activity-enroll --activity-id <ID> --sub-activity-id <ID> --item-id <ID> [--sku-id <ID>] [--price <元>] [--stock <件>] [--check]   # 活动报名一个 SKU / 商品（长任务；承诺让利；--check 只读预检，全部关卡过了说会发什么）
node bin/xhs.mjs activity-sign --what protocol|guarantee|delegate-protocol ...               # 签子活动协议 / 开通店铺级保障 / 签长周期协议（都不可撤销；命令从不顺手签）
node bin/xhs.mjs activity-delegate --action enroll|edit-price|withdraw|records --plan-id <ID> ...   # 大促长周期托管（常驻指令：此后每一场大促按预设价自动报名）
node bin/xhs.mjs coupon --template-id <模板ID> [--items] [--data]           # 模板详情、覆盖商品、效果数据（未知 ID → NOT_FOUND）
node bin/xhs.mjs promotions --status started --counts --types              # 聚合页的促销列表（账号无数据，行结构未见）
node bin/xhs.mjs promotion-groups --tool single_price|full_discount|gift     # 单品特价、满减/打折、赠品（同上）
node bin/xhs.mjs live-flash                       # 直播间秒杀（同上）
node bin/xhs.mjs share-gift                       # 晒单有礼（同上）
node bin/xhs.mjs pricing-risk                     # 优惠风险管理：计数与列表
node bin/xhs.mjs marketing-tools --effective      # 价格优惠查询
node bin/xhs.mjs marketing-data --view overview --preset LAST_7_DAYS   # 营销数据；--view config|tool|activities|sku-effect
node bin/xhs.mjs mixed-coupons                    # 混资活动

# 用户（只读：不建人群、不建或取消运营计划、不建或删短信模板、不发短信、不切换粉丝团；用户资产/粉丝团=promotionark，人群/计划=ark-app-circle，短信=老 ark）
node bin/xhs.mjs user-assets [--type acknowledge,interest,new,repeat,lots] [--period 1|7|30|180|365] [--rebuy-period 30|60|90|180]   # 用户资产：五个用户类型的人数（较30日前）、趋势（至少 30 天）、场景/成交卡片（随周期）、支付卡片（固定近 365 天）、新客 LTV
node bin/xhs.mjs user-assets --type new --contents 笔记|直播|商品|商品卡 [--all]   # 一个类型的内容来源（作者只在 --raw）
node bin/xhs.mjs user-assets --type new --reconcile   # 用订单与售后单在内存里复算新客的 7 项数字（逐日趋势算一项、总览人数、年支付人数 / 金额、客单、当月首购人数与金额）并与平台逐项比对；规则是推断（写在结果里），不一致只报「未解释」、不判对错；输入没读完或有读不出的字段 / 没有买家 ID 的支付订单时说明比对不可靠；买家只在内存里数人、从不输出，也不落盘（VALIDATION F55）
node bin/xhs.mjs fan-group                         # 购物粉丝团：展示检查与是否已切换新粉丝团（switch_type 只发查询形式）
node bin/xhs.mjs crowds [--tab recommended|custom]  # 人群运营：官方推荐 / 自定义人群，规则、预估人数、洞察状态
node bin/xhs.mjs operation-plans                   # 运营计划列表（账号没有，行只在 --raw）
node bin/xhs.mjs sms-templates                     # 短信管理的自定义短信模板（账号没有，行只在 --raw）

# 资金（只读：不提现、不充值、不绑卡解绑、不导出、不下载账单、不申请发票；货款资金=ark-app-merchant，保证金/结算账单=biz-finance）
node bin/xhs.mjs funds [--type STATEMENT_IN,ADVERTISE_FEE] [--direction IN|OUT] [--business-no <包裹号>] [--from/--to YYYY-MM-DD] [--all]   # 货款资金：店铺余额与支付宝/微信结算账户、售后冻结金额（分，等于退款冻结）、动账明细（四个筛选逐行核验，余额逐行成链、最新余额 = 账户总额）
node bin/xhs.mjs funds --view withdrawals [--status PAY_SUCCESS] | --view frozen [--after-sale]   # 提现记录、冻结记录、售后冻结记录（账号无记录，行只在 --raw）
node bin/xhs.mjs deposit [--from/--to YYYY-MM-DD]   # 店铺保证金：账户（余额 = 可用 + 冻结，标准 = 类目 + 风险）与记录（默认近 6 个月，每行 前 + 收入 − 支出 = 后）
node bin/xhs.mjs settle-bills [--view settled|pending] [--from/--to YYYY-MM-DD] [--all]   # 结算明细（默认，按结算时间，默认此刻往前一个日历月）、待结算（按下单时间，带待结算金额）：每个金额格给元（带页面符号）与分
node bin/xhs.mjs settle-bills --view daily|monthly [--from/--to YYYY-MM-DD | YYYY-MM]    # 日账单（默认昨天及往前一个月）、月度汇总单（默认上月及往前 9 个月；旧菜单入口 /ark/finance/settle 就是它）：费用项元与分都带符号

# 写入（第十九轮；预览不连浏览器，--execute 才发：只发一次、不自动重试，写后读回再判定；node bin/xhs.mjs writes 列出每个登记的写——影响范围、撤销、读回、证据、真实验证）
node bin/xhs.mjs item-price --item-id <商品ID> --sku-id <SKU,…> [--price 19.9] [--original-price 39.9 | --clear-original-price]   # 改价（元，两位小数）：一个 SKU 一个请求；页面的校验（冻结、定金预售、营销活动、平台价格锁）发送前照做；清除市场价在真实平台上不生效（页面自己清也清不掉，平台侧静默不处理）
node bin/xhs.mjs item-shelf --item-id <商品ID> --shelf on|off [--sku-id <SKU,…>]   # 上架 / 下架：判定的是卖家的开关（available），buyable 只报告；不带 --sku-id 是商品形式（所有 SKU）
node bin/xhs.mjs stock-adjust --sku-id <SKU> --warehouse <仓库码> --change +5       # 改库存（带符号的增量，或 --set n 由现读的库存算增量）
node bin/xhs.mjs stock-alarm-set --enable true --threshold 5 | --enable false       # 低库存提醒（店铺设置）
node bin/xhs.mjs stock-rollback-set --rollback true|false                           # 库存回补：等待发货 → 订单关闭时是否回补（店铺设置）
node bin/xhs.mjs stock-unbind --sku-id <SKU> --warehouse <仓库码>                       # 库存管理 → 仓库信息 → 解除：把一个仓库从一个多仓区域库存 SKU 上解除（买家可见，没有撤销；本账号没有多仓 SKU，只离线 + 整条只读跑到发送前）
node bin/xhs.mjs stock-clear --sku-id <SKU> --warehouse <仓库码> | --all-warehouses   # 清空在仓库存：只做单行同步形式（多仓 SKU 不带仓库码就是清空全部，所以二选一必给）
node bin/xhs.mjs warehouse-set --action create|update|coverage --code <编码> [--name … --zone p/c/d/t --address … --contact-name … --contact-tel …] [--zones … | --add … --remove …]   # 自建仓库：新建后删不掉、编码不能改；配送地区整表替换
node bin/xhs.mjs warehouse-priority --action create|update|delete --zone <区域码> [--order a,b,c]   # 仓库优先级：只能调顺序、不能选子集；删除页面文案「操作不可返回」
node bin/xhs.mjs channel-copy --item-id <ID,…> | --sku-id <ID,…>                      # 导入渠道品（商品 / 规格维度，至多 30 个）：异步任务、不幂等、没有删除渠道品的命令
node bin/xhs.mjs review-template --action add --content "xhs-test …"                 # 评价回复模板：add | update --id | delete --id（只有卖家自己看得到）
node bin/xhs.mjs custom-crowd --action create --name "xhs-test …" --tag 新客,浏览商详:30 [--relation and|or]   # 自定义人群：create | delete --id（只是一条保存的规则，不触达买家）
node bin/xhs.mjs sms-template --action create --title <3～20字> --text "… {短链接}" --shop-name <店铺名> | --action delete --id <ID>   # 短信模板新建 / 删除（新建待平台审核，删除只对已拒绝的；常设授权只覆盖 xhs-test 前缀的自建对象）
node bin/xhs.mjs crowd-insight --id <自定义人群ID>                                           # 生成人群画像（约 10 分钟；官方人群只能查看，不能生成）
node bin/xhs.mjs crowd-old-customer --tier 1..5 --min <元> [--max <元>] [--cycle 30|90|180|365|all]   # 改官方老客的一档区间（改写官方人群定义、绑定的券跟着变，不在常设授权内；本账号没有档位行）
node bin/xhs.mjs operation-plan --action create --crowd-id <ID> --name <≤20字> --template-id <模板ID> --send-time "YYYY-MM-DD HH:mm:ss" (--sku-id <ID> --item-id <ID> | --event-uid <uid>) [--coupon-template-id <ID>] | --action cancel --plan-id <ID>   # 运营计划新建 / 终止：给人群成员发短信并按条计费（0.03 元/条/人，下月账单），人数与条数读不到不发
node bin/xhs.mjs fan-group-items [--view tiers|tasks|earlybird|discount|coupons|state|all]   # 购物粉丝团的等级、任务、早鸟购 / 专属折扣活动与券（fan-group-write 的写前找 ID、写后读回；只读）
node bin/xhs.mjs fan-group-write --action earlybird-create|earlybird-edit|discount-create|discount-edit|activity-end|coupon-create|coupon-end|coupon-ability|rename|task …   # 购物粉丝团的写（一次一个对象；让利由商家承担，结束不可恢复；新粉丝团没开启时拒绝）
node bin/xhs.mjs review --review-id <评价ID> --review-type <类型>                    # 一条评价：评分、回复及其审核状态、「回复评价」按钮是否可用（买家与文字不输出）
node bin/xhs.mjs review-reply --review-id <评价ID> --review-type <类型> --text "…"    # 回复一条评价：公开、过审后买家可见、页面内不可编辑或删除（还没发过真实回复）
node bin/xhs.mjs review-reply-batch --reviews <评价ID:评价类型,…> --text "…"        # 批量回复（至多 10 条自设；每条评价要有文字；逐条读回；seller_id 运行时取、不输出）
node bin/xhs.mjs review-appeal --review-id <评价ID> --review-type <类型> [--field <字段号>=<文本>] [--check]   # 评价申诉（工单 SDK，模板驱动；图片 / 文件证据没有上传链路；--check 只读显示整张表单）
node bin/xhs.mjs review-note-ops --op topping|selected --item-id <主商品ID> --note-id <笔记ID> [--cancel] | --batch <笔记ID:主商品ID,…>   # 晒单笔记置顶 / 精选（NOTE_MATERIAL 为 "true" 的账号页面已下线 → 拒绝）
node bin/xhs.mjs order-mark --package-id <包裹号> [--priority red] [--note "…"]       # 订单备注 / 插旗（商家侧可见；覆盖已有备注，撤销提示带旧值；还没发过真实写）
node bin/xhs.mjs product-templates --category <末级类目ID> [--type 1|all]            # 商品模板（发布商品页的「模板」）：只输出 id、类型、名称，内容不输出
node bin/xhs.mjs product-template --action create --category <末级类目ID> --name "xhs-test …"   # 商品模板：create（内容为空的基础信息模板）| rename --id --name | delete --id
node bin/xhs.mjs writes                                                             # 本地：写入登记表

# 内容 · 店铺 · 商品补充（第二十轮，只读；行里的第三方笔记、买手、买家默认不输出，--raw 才有并标敏感）
node bin/xhs.mjs search-ops [--view overview|filters|words|detail|all] [--tab recommend|hot|blue-ocean|surge] [--category <类目>] [--sort search-heat|deal-index --order desc|asc]   # 搜索运营：店铺 7 日搜索数据块、字典与类目、热词列表、词的抽屉（有无排序 total 的意思不同）
node bin/xhs.mjs demand-insight [--view categories|demands|detail|notes|items|all] [--leaf <叶子类目ID> | --category-path <一级,…,叶子>] [--order exposure|click|gmv|interaction]   # 买点洞察：类目树、需求列表与详情、关联笔记、本店商品
node bin/xhs.mjs item-opportunity [--view overview|trends|hot-items|list|registered|categories|all]   # 商品机会：市场榜、热门趋势、热门款、商机列表、我的报名
node bin/xhs.mjs shop-health [--view health|violations|reports|feedback|all] [--unread] [--status 0,2] [--window 1|2]   # 店铺体检、违规管理列表（页面全部筛选逐行核验）、举报用户、发货负反馈
node bin/xhs.mjs material [--tab playback|note] [--view overview|list|all] [--item <商品ID>]   # 商品素材：直播切片与精选笔记两个页签的在售商品列表与筛选
node bin/xhs.mjs store-decoration [--view tabs|category|coupon|legacy|all]   # 店铺装修：标签状态、分类树、新人券表单读、旧页面三个列表（不点击页签：分类页签打开就可能自启 AI 分类）
node bin/xhs.mjs task-history [--type shelf|delete|price|stock …] [--status processing|done|failed] [--from YYYY-MM-DD --to …] [--task-id <ID>]   # 批量操作记录与异步任务状态（异步批量写的读回依据）
node bin/xhs.mjs item-notes --item-id <商品ID> [--kind auto|featured|explainer|both]   # 商品详情页的精选笔记 / 讲解笔记（读；标题与作者不输出）
node bin/xhs.mjs buyer-coop [--view shell|goods|square|samples|data] [--period 1d|7d|30d|custom --from … --to …] [--dimension anchor|item] [--trend]   # 买手合作四页：商品合作、买手广场、合作管理、买手数据（买手与订单行默认只给计数与字段路径，--raw 才有并标敏感）
node bin/xhs.mjs direct-plans [--name … --status … --buyer-nick … --item-id …] | --group-id <计划组ID> | --task-id <任务ID> | --find-buyer <昵称或小红书ID>   # 买手 → 商品合作 → 定向计划（第二十三轮，只读）：计划组列表（筛选逐行核验到什么程度写在 filtersChecked）/ 一个计划组与它的商品佣金（rate 是基点文本，percent_rate 是一位小数的百分数）/ 创建与商品类写的任务 / 买手搜索；买手是第三方个人，默认只数，--raw 才有并标敏感
node bin/xhs.mjs channel-items [--tab … --keyword …] | --pick [--keyword …] | --item-id <渠道商品ID> | --main-item <主商品ID>   # 商品管理 → 渠道商品（第二十三轮，只读）：列表（页面与 HTTP 都行，每行带主商品 orig_item_id）/ 创建渠道品的「选择主商品」抽屉（`--pick`，页面与 HTTP 都行：账号的非渠道商品，新的在前，每行已建渠道品数量、主商品售价、库存、近 30 天销量，`--keyword` 即抽屉的搜索框；每行的 `next` 是读它的 `--main-item`，再去创建）/ 一个渠道商品读它自己的 publish_render（标题、导购短标题、哪些字段已定制——channelItemCustomFields 里有令牌的是卖家自己的、没有的随主商品同步——各 SKU 售价、审核状态、本工具能不能编辑它）/ 主商品的渠道视角（它已有的渠道商品、创建页放不放行——页面原话——、本工具造不造这种商品、三项字段的规则）；后两个只走页面传输（publish_render 无签名答 HTTP 406）。列表与 `--pick` 的结果带 `filtersChecked`（`is_channel` 逐行核验、`--tab` 按页面标签只到 `partial`、`--keyword` 按行文字、排序按 `create_time`；核验不了的行列出、不丢弃），读不完整时 stderr 报 `[INCOMPLETE]`（退出 0），`--raw` 的行带卖家 ID 与分享令牌、结果标敏感（`--out` 写 0600）
# 售后 · 履约 · 首页 · 商品补充（第二十轮第二批，只读；买家的话 / 照片 / 联系方式 / 地址默认不输出，--raw 才有并标敏感）
node bin/xhs.mjs aftersale-assistant [--view summary,strategies,templates,detail,records,gates|all] [--strategy <策略ID>]   # 售后助手：策略、模板、执行记录（数字的单位取模板自己的配置）
node bin/xhs.mjs aftersale-negotiation --id <售后单号,…> | --all [--view reasons,guidance,recommend,scenes,negotiate-reasons,companies,gates|all]   # 拒绝原因 / 引导 / 推荐方案 / 协商场景与原因 / 快递公司字典
node bin/xhs.mjs aftersale-arbitration --id <售后单号,…> | --all [--view records,photos,config,reimbursement,reimbursement-detail,insurance,intercept-log,gates|all]   # 纠纷记录、买家照片、运费报销（分）、运费险、拦截日志
node bin/xhs.mjs freight-insurance [--view shop|packages|all] [--package P…]               # 运费险 / 运费宝：服务状态与报价；包裹的保单（先读订单确认包裹存在）
node bin/xhs.mjs fulfillment-programs [--view overview|incentive|flags|all] [--window 7|30] [--awards]   # 安心购 / 假一赔四 / 极速退款 / 现货激励
node bin/xhs.mjs freight-service [--view overview|records|items|checks|log|all]              # 运费宝页现在显示什么：服务状态、报价与可加入的活动、统计、通知、取消原因、服务记录、商品维度（checks 与 log 只按名字读；只读，不开通）
node bin/xhs.mjs guarantee-programs [--view fake-one|damage|agreement|equity|all]            # 假一赔四 / 坏损包赔 / 正品保障条款 / 消费者权益页（安心购页业务已下线）；不改开关、不签协议
node bin/xhs.mjs micro-remittance [--gray]                                                  # 小额打款的开关与页面原话（只读；打款动店铺余额，不做）
node bin/xhs.mjs incentive-center [--view all|cards|effect|accounts|tasks] [--window 1|7|30|all]   # 激励中心（不在菜单里，/app-seller/incentive-center）：流量卡、激励效果、领用账号个数、激励活动任务卡；页面自己的「领取」「保存默认领用账号」不发
node bin/xhs.mjs seller-tools [--view all|tools|code-mapping|blogger-coop] [--legacy]        # 店铺工具卡、资质编码映射（按码排序）、博主合作开通权限（/app-seller/shop-tools、/app-seller/blogger-coop）
node bin/xhs.mjs logistics-tools [--view strategy|templates|addresses|plans|returns|all] [--check-usage]   # 运费策略、运费模板、地址库（不输出联系人与地址）、物流模板
node bin/xhs.mjs home-extras [--view all|activities|plan|benefits|status|guide|rank]       # 首页：平台活动 / 横幅 / 新帆计划 / 商家权益 / 入驻与引导 / 优秀账号榜
node bin/xhs.mjs home-notices [--limit n] [--days n]                                       # 首页的重要消息（读列表不置已读）
node bin/xhs.mjs item-skus [--tab all|shelf|unshelf|channel] [--item-id …] [--keyword …] [--sort price:asc] [--reconcile]   # 商品管理「规格视图」：一行一个 SKU（--reconcile 与 get_skus_by_item_ids 逐 SKU 对账；只走页面传输）
node bin/xhs.mjs item-config [--view shop|config|logistics|delivery|hosting|stockout|cards|all]   # 商品管理页加载时的店铺级读取（缺货横幅与列表计数对账）
node bin/xhs.mjs publish-rule --category <类目ID,…> | --item-id <商品ID,…>                    # 类目的发布规则：售价区间（分）、规格维度数

# 写入补充（第二十轮，离线交付：登记 + 命令 + 测试，没有发过任何真实写；预览不连浏览器，--execute 才发）
node bin/xhs.mjs aftersale-delay --id <售后单号> --kind handle|receive                  # 延长售后处理时限（只在详情 actions[] 里有该按钮且未置灰时才发；无撤销）
node bin/xhs.mjs order-express-set --package-id <包裹号> --express-company-code <码> --express-no <单号>   # 修改已发货订单的运单（买家可见；运单号只给末四位）
node bin/xhs.mjs pickup-cancel --business-no <订单号> [--pickup-order-no <寄件单号>]       # 取消在线寄件的取件单（不能撤销）
node bin/xhs.mjs pricing-risk-set --lowest-discount 5.5 | --sku-id <ID> --red-line 19.9 | --sku-id <ID> --warning off   # 优惠风险管理的预警阈值（不改价格）
node bin/xhs.mjs item-note-set --item-id <商品ID> --kind featured --add <笔记ID>:1 | --clear   # 精选笔记整表替换（先读再算整表，旧整表进撤销提示）；--kind explainer --enable|--disable
node bin/xhs.mjs order-ship --package-id <包裹号> --express-company-code <码> --express-no <单号> | --no-logistics --content "<发货内容>" | --split '<公司>/<单号>:<sku,sku>' …   # 订单发货：自己联系物流的整单 / 拆包 / 无物流发货（买家立刻可见、没有撤销；--check 只读预览会不会发）
node bin/xhs.mjs order-ship-virtual --package-id <包裹号> --confirm-recharged               # 虚拟充值订单发货（固定体：selfdelivery / 充值成功；买家立刻可见）
node bin/xhs.mjs order-ship-merge --package-ids <A,B> --express-company-code <码> --express-no <单号>   # 合并发货：恰为平台「合并订单」列出的一整组（2～10 单），不自建组
node bin/xhs.mjs order-ship-online --package-id <包裹号> --service <公司[#产品]> --pickup-date 明天 --pickup-hours 9-14 --weight 1 --agree-pickup-agreement [--skus a,b | --part a:1 --part b:1.5 | --package-ids A,B] [--check]   # 在线寄件（整单 / 拆单 / 合并；叫快递员上门，运费揽收后从店铺余额扣）
node bin/xhs.mjs order-supplement --package-id <包裹号> --waybill <承运商>/<单号>:<sku>x<n> …     # 补发（已发货订单追加新运单，不走售后；只对平台写 support_supplement 的订单）
node bin/xhs.mjs order-reship --package-id <包裹号> [--pickup-order-no <号>] --online … | --self-company-code <码> --self-express-no <单号>   # 取消并重发 / 重新发货（旧运单被平台取消，不可取回）
node bin/xhs.mjs aftersale-agree --id <售后单号> --kind refund|exchange-refund|receive-refund|return   # 售后同意：三种退款动钱且不可撤回，return 给买家退回地址（按钮是平台下发的，没有按钮就不发）
node bin/xhs.mjs aftersale-reject --id <售后单号> --kind audit|receive --reason <原因ID> --description <说明>   # 售后拒绝（原因要凭证图片的不支持；平台答二次确认只报告、不点继续）
node bin/xhs.mjs aftersale-negotiate --id <售后单号> --scene <1-27> [--update] [--type … --amount <元> --reason <原因ID> --delay-days <3-7> --comment <≤50字>]   # 协商修改售后（按场景复现页面表单；协商超时自动拒绝恒不开；要凭证的场景 28 不做）
node bin/xhs.mjs aftersale-evidence --id <售后单号> --kind message|evidence --text <≤200字>   # 平台介入中的单：留言 / 补充举证（只收文字，图片与文件恒为空）
node bin/xhs.mjs aftersale-freight-claim --id <售后单号> --kind agree                       # 运费报销：同意 = 退款并承担买家退货运费（分，不可撤回）；modify / reject 要凭证 → 一律拒绝
node bin/xhs.mjs aftersale-appeal --id <售后单号> [--list] [--duty <bizId> --reason <ID> --text <≤200字>]   # 对平台判责（赔付 / 处罚）申诉；账号灰度走仲裁页时站内申诉不存在
node bin/xhs.mjs aftersale-assistant-set --strategy <策略ID> --action enable|disable|delete   # 售后助手策略启用 / 停用 / 删除（启用会让它对符合条件的售后单自动执行，含自动退款）
node bin/xhs.mjs aftersale-exchange --id <售后单号> --kind receive|receive-and-ship|ship|express-edit|fill-express [--express-company-code <码> --express-no <单号>]   # 换货收发货与代填运单（触达买家；按钮是平台下发的）
node bin/xhs.mjs aftersale-auto --id <售后单号> --kind sign-receive|refund-direct|refund-after-back|back-refund|reject [--reason <ID> --description <说明>]   # 自动类：物流签收自动退、直接退款、省心拦截退、拦拒自动退、自动拒绝（动钱，没有页面能撤回）
node bin/xhs.mjs aftersale-intercept --id <售后单号> [--intercept]                           # 快递拦截（可能产生快递费，线下结算；只给 --execute 时只读报告平台是否提供）
node bin/xhs.mjs item-delete --item-id <商品ID> [--sku-id a,b | --channel]                               # 删除商品 / 规格（不可恢复，ID 不再可用；--read-current 只读预览；删前读到的主商品 ID 与 SKU 价格记在结果行的 `state.was`，平台答「不」时给复查命令；渠道商品的整个商品形式真实验证过 4 次，硬删）
node bin/xhs.mjs channel-item --action create --main-item <主商品ID> [--title <标题> --short-title <导购短标题> --sku-price <主SKU>:<元>,… --shelf on|off]   # 渠道商品创建（第二十三轮；2026-10-19 经书面约定真实验证过：创建 `--shelf off` 与 `--shelf on`、改标题、改短标题、改售价（单 SKU 与三个 SKU）、删除，VALIDATION F64 与 F66；改文字触发约 1.5 分钟的重新审核）：由主商品新建，只改商品标题 / 导购短标题 / 各 SKU 售价（图片、描述、属性、规格、库存与共享库存是主商品的，不动），--shelf 选开售时间；买家可见、不幂等（没有幂等键，结果不明先读列表、不重发），答 taskId 后命令跟 query_task_status，再读新商品自己的 render 逐字段读回；只走页面传输（XYS 应用无签名的写被平台拒绝）
node bin/xhs.mjs channel-item --action update --item-id <渠道商品ID> [--title … --short-title … --sku-price <SKU>:<元>,…]   # 改一个渠道商品的这三项（整份表单重发，已有定制令牌原样带上；SKU 可用渠道商品自己的 ID 或主 SKU 的 ID 指定）；同一个写再发旧值可改回。渠道商品自己的定制字段里有本工具不带的（图片、视频、发货时效、商家编码……）时拒绝编辑——服务端靠令牌从数组里消失得知「恢复同步」，发回去就把那些字段交还给主商品
node bin/xhs.mjs channel-item --action delete --item-id <渠道商品ID>   # 删除渠道商品 = item-delete --channel（同一个登记的写 item.sku.delete，不可恢复）
node bin/xhs.mjs direct-plan --action create --name <名称> --buyer-id <用户ID,…> --item <商品ID>:<佣金%>,… [--long-term | --start … --end …] | --action update|stop|delete|item-add|item-rate|item-remove --group-id <计划组ID> [--name … --buyer-id … --item …]   # 定向计划（第二十三轮，2026-10-20 七个写各经一次真实验证并在直连 HTTP 上验收过：F68；`--transport http` 不需要 `--http-acceptance`；另在推广中的计划组上验证过加商品 / 改佣金率 / 删商品（F69）；没验证：改买手 / 改时间、已有买手选品的计划）：创建 / 改基础信息 / 终止（不可撤销）/ 删除（只对已结束 / 已关闭）计划组，添加 / 改佣金率 / 删除商品；买手可见且对买手有约束力（佣金由商家承担）；创建答 task_id，命令用 get_task 跟任务后按名字读回
node bin/xhs.mjs direct-plan --action coupon --group-id <计划组ID> --item <商品ID> --threshold <元> --discount <元> --coupon-name <券面名> --name <活动名> --from "YYYY-MM-DD HH:mm" --to "YYYY-MM-DD HH:mm" [--read-current]   # 专属券（满减一档、直播+笔记、不限量；涉及资金；已有券的拒绝；--read-current 只读现价与券后价）
node bin/xhs.mjs item-member-price --item-id <商品ID> --sku-id <规格ID> --set 15.9 | --cancel   # 会员价（只对已有会员价的规格；元）
node bin/xhs.mjs item-logistics --item-id <商品ID> --plan <方案ID> --delivery 48h|today|5d|YYYY-MM-DD | --shipping-template <模板ID> [--weight-kg 0.35]   # 物流模板与发货时间 / 运费模板
# item-price 的 --try-zero-market-price 是 2026-10-13 的一次试验（发 originalPrice 0）：平台答 ok 不清除，不要再用（页面自己的清除请求也一样清不掉，2026-10-13）

# 乘风推广
node bin/xhs.mjs campaigns --kind r2
node bin/xhs.mjs campaign --campaign-id <计划ID>
node bin/xhs.mjs ad-report --source spu --pattern table
node bin/xhs.mjs account
node bin/xhs.mjs trial-suggest --spu-id <SPU>
node bin/xhs.mjs trial-notes --spu-id <SPU> --out setting.json
node bin/xhs.mjs trial-create --spu-id <SPU> --roi 3.5 --budget 300 --auto-notes [--pause-after-create]   # 预览；--execute 才发：建成即投放，--pause-after-create 在应答点名计划后、读回之前补发一次暂停（也可 --material-setting-file 代替 --auto-notes）
node bin/xhs.mjs ad-report [--report simple|standard|storewide|overall|live] [--source account|campaign|creativity|note|spu|keyword|live_room|shop] [--pattern summary|table|line_chart] [--unit DAY|HOUR|SUMMARY] [--columns fee,impression,click] [--all]   # 乘风推广数据报表（一个接口，页面是 webModule、标签是 dataSource；指标按页面字典带名称与单位，money 是元）；账号没有消费，没见过有数据的行
node bin/xhs.mjs ad-overview [--start <日> --end <日>]   # 推广数据 → 整体概览：推广汇总 / 标准投 / 简单投 / 店铺托管四张消费卡与环比
node bin/xhs.mjs ad-notes [--keyword <词>] [--source 我的笔记|…] [--spu-id <商品>] | --note-id <ID,…> [--spu-id <商品> --check]   # 乘风「选择笔记」选择器：账号可选的笔记及关联商品（标题 / 封面 / 作者默认不输出）；账号现在有 1 篇笔记（页面发布的商品笔记）
node bin/xhs.mjs trial-create --spu-id <SPU> --roi 4.5 --budget 300 --note-id <笔记ID,…> [--allow-unrelated-notes] [--pause-after-create]   # 手选笔记（enableManualSelectNote=1，每篇默认要关联所给商品）；直连 HTTP 已验收（F60：创建 + 暂停 + 删除全程会话文件、调试端口不可达），--pause-after-create 在 HTTP 上还要求 ad.campaign.status 已记 http（已记）
node bin/xhs.mjs campaign-status --campaign-id <计划ID> --action pause                                         # 预览
node bin/xhs.mjs campaign-edit --campaign-id <计划ID> [--kind r2|standard] --budget 350|unlimited | --roi 3.5 | --end 2026-12-31|--long-term | --name <名称> | --new-customer-roi 2.8|--new-customer off | --qcpx on|off   # 乘风计划编辑，一次一个字段（ROI 计入出价次数、不可复原）；直连 HTTP 已验收预算、ROI、起止日 / 长期、改名（F50 / F61），新客快投与 qcpx 没有
node bin/xhs.mjs campaign-batch-edit --campaign-id <ID,ID,…> --roi 4.6 | --budget 350|unlimited [--kind r2|standard] [--group-size 10] [--plan]   # 批量改日预算或 ROI（推广管理批量条）：一个进程跑完整批——计划列表 / 开关各读一次、每个计划一次详情，需要改的每组至多 10 个、一个请求发出（发出前该组每个计划的列表行与详情再读一次、重新判定），每个计划逐个读回；任何一组不是全部读回成功就停、后面的组不发；--plan 只读判定、什么都不发；--targets-file <json> 给每个计划各自的值；平台对批量的应答没有逐条结果；一个计划的请求 2026-10-21 经真实验证（F72）并在直连 HTTP 上验收（F74），一个请求里有多个计划没验证
node bin/xhs.mjs campaign-batch-status --action pause --campaign-id <ID,ID,…> [--kind r2|standard] [--group-size 10] [--plan]   # 批量暂停计划（推广管理批量条「暂停」，只做暂停：启用会重新开始花钱、删除不可撤销，都留在单条 campaign-status）：计划列表读一次、在跑的每组至多 10 个一个请求发出（发出前每个计划再读一次）、每个计划逐个读回（列表行 campaignEnable 0）；与批量改预算 / ROI 不同，一组读回不全成功**不**终止整个运行（紧急暂停先把别的组停掉），结果的 `summary.notPaused` 与 stderr 的 `[NOT_PAUSED]` 列出没确认暂停的计划；连续两个请求都没有读回成功则停（批量形态在这里不工作）；登录失效 / 风控 / 无应答且读回也读不了是硬停；一个计划的请求 2026-10-21 经真实验证（F73）并在直连 HTTP 上验收（F74），一个请求里有多个计划没验证
node bin/xhs.mjs standard-create --spu-id <商品> --note-id <笔记ID,…> --name <计划名> --budget 300 --roi 4.5 --qcpx on --comment <文案> [--marketing-target 3|4] [--pause-after-create]   # 标准投创建（商品推广 日常销售 / 笔记加热，托管通投；建成即投放，真实花钱；预览不读不发）
```

`--path` 的 `ad:/x` 是 `/api/edith/ad/x`（乘风），`edith:/x` 是 `/api/edith/x`。

## 使用规则

- 输出是 JSON（stdout），`--out` 写文件。提示与警告在 stderr。
- 读命令直接执行；`api` 与写命令不带 `--execute` 只打印将要发的请求，不连浏览器、不联网。没有接口白名单，也不自动重试。
- 订单命令默认只输出订单、金额（**元**，2026-09-29 更正：此前写成分，差 100 倍，见 VALIDATION §二十五）、SKU、物流公司字段，**不输出买家姓名、电话、地址、证件与运单号**；`--raw` 才原样返回平台应答（stderr 会警告）。买家信息的解密接口本工具不调用。
- `stock-settings`、`stock-log`、`warehouses`（第十一轮）：低库存提醒与回补策略先读灰度表再读设置，缺字段是 `SCHEMA_MISMATCH`（页面会把缺失读成关闭/不回补）；库存变更记录只问 SKU 有库存记录的仓库（平台把未知或空仓库答成 ok 加空日志），核对最新在前、逐条 `quantity` 等于库存差、最新一条等于库存列表的当前库存，渠道 SKU 的日志带的是普通库存里持有共享库存的那个 SKU 的 ID（命令逐个查证）。`stock --low` 先读提醒设置再核对，判定最多 `partial`（口径未证实，见 VALIDATION §二十五）。仓库两页在 `/app-order` 路由下但前端是 `fulfillmentlogisticsark`，账号没有自建仓库，列表为空、行结构没见过。
- `aftersales`、`aftersale`（第十一轮，前端 `fulfillmentaftersaleark`）：`--tab` 是七个纯状态/类型标签；平台静默忽略不认识的参数与只给一端的时间区间，状态/类型给没人用的数字答 ok 的空列表，所以发送前只收页面提供的值、返回的行逐条核对（含排序）；`--keyword` 命中在行里看不到的字段（快递单号、用户 ID、手机号）时如实列为未核验；列表行与详情填不同的金额与包裹字段（`units` 写明）。默认输出**不含买家 ID、昵称、电话、地址、买家描述与照片、运单号、店铺 ID**，`--raw` 才有；解密接口不调用；只读，不审核、不同意、不拒绝、不协商、不导出。金额是元。
- 订单侧五页（第十二轮）：`shipping`（发货管理：在线发货与自行联系两个标签；面单发货与手动发货列的是工单，账号无数据，未读）、`shipping-abnormal`、`logistics-abnormal`、`waybill`、订单工具页（加载时没有可读接口）。订单列表组件靠 `requst_from`（平台的拼写）分场景：不发是全部订单，20 在线发货、21 自行联系、15 发货异常——这是调用方看不见的筛选。**平台静默忽略不认识的异常类型并答出全部订单**，所以只发 1/2/3，返回的订单必须有**一条**异常记录同时满足所问类型与状态；物流异常的发运时间窗两端是开区间、公司码区分大小写、不认识的类型或公司答 ok 的空列表，命令按此发送前校验（公司码先对平台的公司字典）。总罚款金额卡片是**分**，订单行的补偿是**元**，读完整时按行求和 ×100 核对；订单行的时间是**北京时间字符串**。新版电子面单的店铺，页面在电子面单请求上带 `bill-type: xhs` 头，**不带它 `delivery_company` 答 ok 的空列表**（0 家，页面自己拿到 20 家）——`waybill` 先读 `switchgray` 再决定；请求头必须是 `[名, 值]` 对，`buildRequest` 现在拒绝裸字符串。运单号、店铺 ID、买家信息默认不输出，`--raw` 才有（敏感）。
- 售后补充与投诉纠纷（第十二轮）：`aftersale-tracking` 先在售后列表里查 ID（未知 ID 的轨迹是服务端错误），无退货物流的单平台答 code 0、success false、「无需获取轨迹」——`readPlatform` 的 `refusals` 只认这种形式并返回平台原话；事件文字含快递员姓名、电话与送达地址，默认不输出。`aftersale-reasons` 的 `return_types` 被平台忽略（任何取值都答同一份 184 条），所以筛选在行上做并说明。`aftersale-indicators` 用数据中心的 `butterfly/data` 网关但按**售后**档案签名，只收页面的近 1/7/30 日（别的周期是服务端错误）；「同行优秀」是排名分位（推断，越高越好）。`disputes`（我被投诉 / 售后纠纷，前端 `app-merchant-ticket`，新签名档案）：账号在所有页签下都没有工单，行结构与筛选效果待验证，行只在 `--raw`。
- 售后无轨迹分支的复核修正（第十三轮）：`aftersale-tracking` 先核对应答**属于这个售后单**（`trackingOwner`：`after_sale.returns_id` 与包裹号），再看它是不是「无需获取轨迹」——此前无轨迹分支直接返回，另一个售后单的「无需获取轨迹」会被当成这个单的、`complete: true`；`readPlatform` 的 `refusals` 现在只认**已验证的 HTTP 状态与业务应答的组合**（HTTP 200、code 0、success false、逐字相同的话），HTTP 500 说同样的话仍是 `PLATFORM_ERROR`，不能吞掉 HTTP 失败。
- 数据中心具名命令（第十三轮，`trade-data`、`traffic-data`、`search-data`、`service-data`）：每个**视图**是页面加载时发的请求（每个 section 一个请求，请求体与抓包逐个相同，多块请求带 `type`），趋势默认不读（`--trend`）；每块答案逐项检查（块类型、声明的列都在行里——缺了是 `SCHEMA_MISMATCH`、不当 0——、单元格 `{value}`、统计日期与窗口、趋势天数、`count` 与分页、排序），并把数字的含义写进结果：**统计日期**是回答覆盖的最后一天（滚动 N 日以它为止，今天不在内）；**时区**是北京，日界线对退款时间已用数据与 UTC 分开；**金额是元**、**比例是 1 = 100% 的小数**（`ratio` 环比与 `proportion` 也是），每列的单位带来源（平台 meta / 页面代码 / 对账 / 无——无单位的指标只给标为推断的名字提示）；**比较周期**是紧邻窗口之前同长度的窗口（较前 N 日），`--check-comparison` 读它逐格核对；**缺失（null）不是 0**：没有数据的窗口整块汇总是 null，而趋势把没有数据的日子补成 0（`zeroRows` 列出全零的行）；日历周与月含还没发生的日子，补 0 是补位不是测量。**滚动窗口与自定义窗口不是同一个口径**：访客、加购人数等去重指标自定义窗口是逐日相加（比滚动的大），金额、订单数、浏览量两者一样——所以比较也要同类对同类。客服数据的「行业优秀」趋势是同行优秀基准：平台没说明群体与统计量，读作基准、标为推断，工具不据此判断。订单明细的行带买家 ID，客服会话与人员行是个人信息，默认不输出（`--raw` 才有并标敏感）。`download-records` 只读取已有的下载记录（账号没有记录，行结构来自页面代码），不创建报表、不终止任务、不下载文件；`metric-notes` 读指标词典，说明文字原样返回。
- 数据中心其余各页（第十四轮，`goods-data`、`note-data`、`live-data`、`fair-data`、`store-data`、`market-data`）：同样的视图与语义，另有几处页面自己的做法照着做并写进结果：**直播列表不答统计日期**，在应答的 `extra` 里写它覆盖的日子（据此核对窗口）；直播场次默认是**今日实时**（统计时间是北京的时刻）；账号选择器、准入状态、市集退款等块用**页面固定的日期**，不随所选窗口变（结果标 `fixedDate`）；市集页一个请求里把同一块问四个载体、答案不标载体，命令**逐个载体各问一次**；笔记列表在筛选里重复一份分页与排序；实时商品与店铺主页走页面自有的接口，**数字是文本**、缺失是字面的 `"null"`（读成 null，不当 0），店铺主页的平台建议原文透传、工具不据此判断，漏斗与入口卡片只有近 1/7/30 日。`--check-missing` 对全零的趋势行逐日读当天汇总：实测买手笔记、群聊、笔记蓝链的全零日都是平台补的 0，直播分析与进店来源的全零日是测量的零。市场直播榜账号所见全空，榜单行与本店的一行从没见过，只在 `--raw` 原样返回并标敏感。
- 按 ID 读的命令会核对返回行确实是请求的 ID（商品列表会静默忽略写错的过滤字段而返回全部），不符就整单拒绝。优惠券、营销活动同理：平台会忽略不认识的 `display_status`、对未知 ID 答空或全零，所以筛选值发送前校验、返回行逐行核对，未知 ID 报 `[NOT_FOUND]`，不当作「没有」。
- 读命令的发送口有读防护（`src/read-guard.mjs`）：GET 放行；其余方法只放行登记过的查询型 POST（每条附页面抓包出处），创建、编辑、结束类请求在发送前就被拒（`[READ_GUARD]`，退出 2，不发送）。少数接口同一个 POST 由体决定读还是写（购物粉丝团的 `switch_type`：`is_query: true` 是查询，否则是切换），这类登记在 `CONDITIONAL_READ_POSTS`，只有体里带着登记的值才放行；列表与新建共用一个路径的（运营计划 `crm/activity`、短信模板 `crm/sms_template`）只读 GET。`POST coupon/templates/v2` 是**创建**优惠券，不是读取接口。**探查用 `xhs probe`**（或脚本里 `import { probeRead } from 'src/platform.mjs'`）：同一道守卫，没有关掉它的旗标，页面与 HTTP 两条传输都行；`sign-check` 发送前同样先过守卫，`--read-only` 放不过它。**`api` 是通用读写工具，不受读守卫保护**，只在明确要发写请求时用，不要当作探查入口。
- 带筛选的列表命令在结果里给 `filtersChecked`：每个被问到的筛选一条，写明核对了几行、结论（`verified` / `partial` / `unverified`）以及没核对的原因——空答案（分不清「筛选被忽略」与「真的没有」）、行缺字段、领券后 N 天的券没有固定用券窗口、长期有效、这个列表的行从没见过；时间窗只能核对「不整个落在窗口之外」，最多 `partial`；一个筛选发出去几个条件而行只能核验其中一部分时（`stock --stock-way normal`），也最多 `partial`。不要把它读成「筛选已生效」。
- `stock`（库存管理）读 SKU 的库存，单位是**件**，与商品列表的 `total_stock` 逐项相符。平台会静默丢弃不认识的排序方向（只认 `asc`/`desc`）、带排序的翻页会重复行和漏行、并列行的顺序因客户端而异，普通库存的 `total` 比行数多 1，超过 10000 行的检索被拒——命令只发 `asc`/`desc`、核对顺序、`complete: false` 时在 `problems` 写明原因；要排序读一页（`--page-size` 最大 2000），按 `skuId` 比较。库存是实时数据，相隔几秒的两次读可能不同。`product/search_sku`（商品侧通用 SKU 检索，优惠券详情、商品管理 SKU 视图调用）**不是**库存管理，命令不用它。
- 金额单位随接口不同：优惠券模板与商品是分，活动报名与优惠券效果数据是元；资金里货款资金与保证金账户是元文本、售后冻结金额是分、保证金记录是元数字、结算明细每格给无符号的分（`<列>__fen`）与带页面符号的元、日/月账单的费用项分与元都带符号。结果里的 `units`、`money_unit`、`unit` 写明，不要按数值大小猜。
- 资金命令（`funds`、`deposit`、`settle-bills`）只读：提现、充值、绑卡解绑、导出、账单文件下载、发票申请、提现资格检查（`canWithdraw`、`depositCanWithdraw`）一律不发。支付宝 / 微信结算账户的户名、银行账号、开户行、受益人，动账记录的卖家与账户 ID，保证金凭证链接，结算明细的卖家 ID，日/月账单的店铺名、公司名、统一社会信用代码、公司 ID、文件链接默认不输出（`--raw` 才有并标敏感；结算明细的商品图要 `--full`）。每条记录与账单都按平台自己的关系逐项核对（余额链、各部分之和、元与分），对不上的写进 `problems`、`complete: false`。
- 用户命令（`user-assets`、`crowds` 等）默认不输出内容作者（昵称、用户 ID、头像）、应答里的卖家 ID、人群的创建与更新人，以及从没见过行结构的列表（运营计划、短信模板）的行；`--raw` 才有并标敏感。用户资产的「同行」卡片按平台基准读，工具不据此判断；它的支付人数与金额不是订单净额，也不是数据中心的「支付金额」：含平台优惠、支付日之后的退款不冲减、支付当日全额退款的订单整单不计、「人」是订单 `userId`（一个小账号上推断的口径，边界与部分退款等没验证，见 VALIDATION §三十四 F12；结果里的 `payCards` 逐条写明），不要拿来直接加总订单。
- `reviews`（第十八轮，前端 `ark-app-item`，商品菜单下的第二个前端，`itemark` 是 XYS）：筛选键线上必须是 snake_case，页面代码里的驼峰**被平台静默忽略**（答出未筛选的整份列表、不报错），所以每个筛选发出去后都对返回的行逐条核验——评分、内容类型、时间窗在行上核；等级、回复、申诉状态行里没有字段，单独一个筛选时对照平台自己的计数（最多 `partial`），其余如实写未核验。时间窗平台按毫秒 `[start, end)` 算，而行里的时间是四舍五入到秒的显示值，所以窗口核验用闭区间。`sku_info.price` 是**分**（与订单行元价 ×100 对账），评分是星（1..5）。晒单块的 `noteRate` / `otherRate` 名字带 Rate、值是**个数**。评价正文与图片（买家写的）、追评与回复内容、标签、平台搜索 ID、商品图链接默认不输出，`--raw` 才有并标敏感；评价行不带评价人身份。账号的评价都没有回复、图片、标签、追评、申诉，这些字段的行结构没见过。
- `home`（第十八轮，前端 `systemark`）：每张关键数据卡片带页面自己的定义（tooltip 原话）、页面标签、单位与单位的来源（页面标成金额 / 计数、定义说明数的是什么；页面不显示的字段只有名字可依据，标为推断；比率类字段的单位平台没说，不猜）。**值的写法**：`"-"` 是页面显示成「***」的无权限标记（子账号），`"null"` 是平台的文本 null，没有 `value` 的卡片是缺失——三者都不是 0。实时的两条时段序列（今天、昨天）是**当天累计值**，卡片等于最近一个有数的小时、昨天最后一小时就是昨天全天；近 N 日的序列固定 30 天（不随周期），N 日卡片等于序列最后 N 天之和（按分相加）；统计日是平台答的（昨天）。近 1/7/30 日的卡片与数据中心总览同窗口逐项相同（24/24），所以金额是元。`asOf` 是本进程请求时的时钟，平台不说实时数字是几点的。待办的计数只在标题里（全角冒号 `待发货：N`）。经营建议是平台的推荐、不是本工具的发现；店铺级条目的 `biz_id` 是卖家 ID，不输出，链接里出现也遮盖。消息中心只读每组最新一条，不读消息（读消息会标记已读）。**关键数据的两个接口强制 XYS 签名，只能页面传输**；待办 / 建议 / 消息可 HTTP。
- 页面传输签 XYS 应用（商品、首页、保证金、结算账单）要标签页里有安全 SDK 的 `window.mnsv2`；当前的千帆标签页没有加载它时，工具改用同站另一个已加载的标签页签名并发送（不导航、不关闭任何标签页），一个都没有才报 `[SIGN_UNAVAILABLE]`。
- 请求交给页面之后没拿到应答时报 `[OUTCOME_UNKNOWN]`：请求可能已经到达平台，先读回对象再决定，不要直接重发。
- 平台风控（HTTP 461/471、验证码页）报 `[RISK_CONTROL]`：在 Chrome-Debug 里手动过完验证之前不要再发任何请求。
- 分页读取的每一页都要带可用的总数（非负整数，数字串也行）。总数缺失、为 null 或不是数字，是应答变了，报 `[SCHEMA_MISMATCH]`，不会当成「没有总数的列表」按短页/空页报「读取完整」（`complete`）。
- `sign-check` 带/不带签名各发一次同一个读请求并比较应答，只在**签名那次成功**时才下结论：两次都登录失败、都被风控、都是同一个业务错误，一律 `INCONCLUSIVE`，不是「无签名也被接受」。签名那次遇到登录失效（退出 77）、风控（退出 1）或根本没有应答，就不再发第二个请求。「已签名」按该应用的签名档案判断：promotionark 不发 `X-S-Common`，带 `X-s`、`X-t`、`Authorization` 即为已签名。
- **写入层**（第十九轮）：写命令只能发 `src/write-guard.mjs` 里登记过的请求（方法、路径、页面的体键与体形、查询键），发送前核对，未登记的发送前拒绝（`WRITE_GUARD`，退出 2，什么都没发）；登记表同时是「本工具能改什么」的地图（影响范围 internal / config / buyer-visible / buyer-contact / money，撤销，读回，证据，真实验证）。真实写入先书面约定对象、允许的变化、预期读回与复原（docs/WRITE-AGREEMENTS.md（内部文档））；只在自己后台可见、由工具自建并随即删除的测试对象（名称带 `xhs-test`）有常设授权。**读回会等一等**：读设置的缓存滞后写入几秒，读回在不等于要求时最多再读 4 次（只重读，从不重写）。**应答里的失败行（`failData`）之后也读回**：平台写「上架失败」时开关可能已经动了，读到所要求的状态判 `OBSERVED_DESIRED_STATE`，没读到判 `FAILED` 并附读回。
- 写入的每一行给出判定词（`VERIFIED_SUCCESS` / `ACCEPTED_UNVERIFIED` / `OBSERVED_DESIRED_STATE` / `CHANGED_WITH_SIDE_EFFECT` / `FAILED` / `INDETERMINATE` / `NO_CHANGE_NEEDED` / `STATE_CONFLICT`，与淘系项目同一套）。只有每个发送的字段都读回到请求值、且没有无法核验的字段，才是 `VERIFIED_SUCCESS`；预览里的 `cannotVerify` 事先列出读不回来的字段。

### 退出码

| 码 | 含义 |
|---|---|
| 0 | 成功：读命令拿到平台的 ok 应答；`api` 表示平台有应答（业务成败看 `envelope.ok`）；写命令表示预览、`VERIFIED` 或 `NO_CHANGE` |
| 1 | 失败、结果不确定或风控；**写命令的任何一行不是完整成功**（`FAILED`、`INDETERMINATE`、`ACCEPTED_UNVERIFIED`、`STATE_CONFLICT`…）；`capture` 发现签名漂移 |
| 2 | 参数错误，或发送前的本地拒绝（例如 `trial-create --execute` 缺 `r2MaterialSetting`，写命令指定了 `--transport http`，读命令要发未登记的请求 `[READ_GUARD]`） |
| 77 | 登录问题：标签页停在登录页，或平台 HTTP 401（`sign-check` 的签名那次遇到时也是 77） |
| 130 | 中断 |

**与淘系工具层的差异**：码值相同，但淘系的部分写命令在行结果是 `FAILED`、`INDETERMINATE`、`STATE_CONFLICT` 时仍退出 0，由调用方读每行的 `outcome`；本项目的写命令在这些情况下退出 1。两边的调用方都应**同时读退出码和每一行的 `outcome`**，不要只看其中一个。

## 覆盖范围与进度

[docs/MODULE-MAP.md](MODULE-MAP.md) 是开发总入口：12 个业务模块的关系图、全部菜单归属、读取与写入范围、现有命令和待办，以及公共能力与范围外站点。新增菜单组或命令未登记时，地图生成会报错，避免后续开发漏项。

[docs/FEATURE-MAP.md](FEATURE-MAP.md) 按千帆菜单列出每个入口的「页面 → 接口证据 → 命令 → 验证状态」，顶部分开统计接口目录、命令实现、真实读取、真实写入。阶段目标与验收条件见 [docs/ROADMAP.md](ROADMAP.md)，逐次验证记录见 docs/VALIDATION.md（内部文档），接口目录见 [docs/ENDPOINTS.md](ENDPOINTS.md)。

当前（2026-10-13）：商品（含评价管理，第十八轮）、首页（关键数据、待办、经营建议、消息中心，第十八轮）、订单、售后、数据中心、营销、用户、资金、乘风的读命令真实只读验证；第二十轮新增的读命令（搜索运营、商品机会、买点洞察、店铺体检 / 举报 / 发货负反馈、商品素材、店铺装修、批量操作记录、草稿箱、精选与讲解笔记、买手合作四页）都在主仓库对真实账号整条跑过，没见过的行结构与没做的核验逐条在 FEATURE-MAP 的「待复验清单」；第二十轮的写命令除草稿（新增 → 修改 → 删除）外只有离线实现与真实只读验证，没有发过真实写（VALIDATION §三十四）；第二批读命令（售后助手 / 协商 / 纠纷、运费险、履约保障、物流工具、首页补全、规格视图、商品页配置、发布规则）在主仓库整条跑过，售后三条对 19 个售后单逐个读、页面与 HTTP 逐项相同（F14–F19）；用户模块（第十七轮）：用户资产、购物粉丝团、人群运营、运营计划、短信模板只读，群聊三页与私信组件的接口在 `edith.xiaohongshu.com`、待跨主机支持；数据中心 27 个菜单入口都有具名命令，并都按同一标准（统计日期、单位来源、比较周期、缺失与零，视图对照抓包）实现（第十三至十五轮），行内回显所选值的筛选逐行核验（第十六轮）。资金：货款资金、店铺保证金、结算账单（结算明细、待结算、日账单、月度汇总单）只读，与订单、售后单、动账明细三方对账一致；国补订单结算账号无数据、登记为缺口（第十六轮）。商品库存（普通、渠道库存）已与商品列表逐项对账，活动库存账号无数据；库存设置（低库存提醒、回补策略）、变更记录、仓库管理与优先级已读（账号没有自建仓库，列表为空）；库存的导出、批量调整与清空、类目筛选登记为缺口，多仓与阶梯库存口径无实例、保留待验证。售后工作台列表与详情已读，与订单双向对账。营销的状态是**主要只读能力已实现，仍有待验证缺口**：优惠券（含模板详情、覆盖商品、效果数据）、活动可报名商品、我的待办与推荐报名、大促长周期报名计划（详情、协议状态、可报名商品）、工具目录是真实数据，页面与 HTTP 对账一致；促销、单品特价、满减/赠品、直播间秒杀、晒单有礼、已报名商品、活动报名管理、优惠风险、混资活动因账号无数据，只验证了空结果（行结构未见，筛选无法逐行核对）；分期免息账号未签协议，没有命令。**写入（第十九轮，经书面约定与常设授权做过真实验证，见 VALIDATION §三十三）**：改库存（`stock-adjust`）、改价（`item-price`：售卖价与市场价可设，**清除市场价在真实平台上不生效**）、上下架（`item-shelf`）、低库存提醒与库存回补（`stock-alarm-set`、`stock-rollback-set`，读设置的缓存滞后几秒，读回会等）、评价回复模板的增改删（`review-template`）、商品模板的增改删（`product-template`）、自定义人群的新建与删除（`custom-crowd`）；评价回复（`review-reply`）与订单备注（`order-mark`）只离线验证，没有发过真实写。乘风的写在 2026-10-15 经书面约定做过一次完整的真实往返（VALIDATION F44）：`trial-create --note-id`（手选一篇笔记，创建成功，行 `ACCEPTED_UNVERIFIED`）→ `--pause-after-create` 立即暂停 → `campaign-edit --budget` 300→350→300 元 → `campaign-status --action delete`，每一步读回一致、账号没有花费；第二个验证计划又真实验证了 `campaign-edit --roi`（4.56→4.60）与启用（resume）再暂停；标准投也做过一次完整往返：`standard-create`（商品推广×日常销售，手选一篇笔记）→ 立即暂停 → `campaign-edit --kind standard` 改名与改结束日 → `campaign-status --kind standard` 删除（VALIDATION F46）；笔记加热的标准投（`standard-create --marketing-target 4`）也做过一次，连同 `campaign-edit --end` 与 `--long-term`（VALIDATION F48）；其余的（新客快投联动、`--qcpx`、不暂停的真投放、HTTP 写入）没有真实写过；营销、订单与售后、评价回复、商品删除没有写命令（规格已读，见 REVERSE-ENGINEERING §第十九轮）。

## 开发

```bash
npm test                        # 离线测试，不连浏览器
npm run extract:bundle          # 下载各前端当前的公开 bundle，重新生成接口目录
node tools/extract-bundle.mjs --app itemark --seen <capture.json>   # 指定应用；标出抓包见过的接口
npm run extract:metrics        # 从数据中心 bundle 抽取指标的显示类型（reference/datacenter-metrics.json，单位表的来源）
npm run render:feature-map      # 校验菜单/命令归属，同时生成模块总图和功能明细
node tools/mutate.mjs --src src/ark/x.mjs,src/commands/x.mjs --test test/x.test.mjs --max 150   # 变异检验：在临时拷贝里逐处小改动源文件，测试没发现的就是幸存者（缺测试或等价变异）
node tools/dry-execute.mjs <写命令> <该命令的选项，不带 --execute>   # 把写命令带 --execute 整条跑一遍，但传输只放行读：真实读、真实判断，走到发送前（写被拒并报告它要发的请求）；不需要书面约定，因为什么都改不了
node tools/recheck-empty-reads.mjs [--full] [--list]   # 只读：重新问一遍从没见过有数据的读命令（消费、纠纷、促销、运营计划、运费险…），只打印条数，说出现在哪几个有数据了——账号的数据会变，见 VALIDATION F54
node tools/dry-execute.mjs <写命令> … --transport http --http-acceptance   # HTTP 写入验收的预检：读真的从本进程发出，被拒的写另外列出直连 HTTP 会放到线上的方法、路径、请求体、请求头的名字与签名方式（不含任何头的值）
node bin/xhs.mjs sign-audit     # 发版后逐个重抓所有签名档案的落地页
```

| 路径 | 内容 |
|---|---|
| `bin/xhs.mjs` | 入口 |
| `src/` | CDP 客户端、页面传输、按应用的签名、站点表、请求构造、应答信封、判定词、分页、写入流程 |
| `src/ark/` | 商品、订单、数据中心、营销（活动、优惠券、营销工具）：请求体、字段白名单、数据块展开 |
| `src/ad/` | 乘风：枚举、全域推广新建与读回核验、计划/报表/启停 |
| `src/commands/` | 各命令 |
| `tools/` | 接口目录抽取、功能地图生成、变异检验（`mutate.mjs`） |
| `reference/` | 菜单（`ark-menu.json`）、模块范围与待办（`module-plan.json`）、状态（`feature-status.json`，手工维护）、接口目录（`endpoints.json`） |
| `docs/` | 架构、逆向记录、功能地图、路线图、接口目录、验证记录 |

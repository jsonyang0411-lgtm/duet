# 助手命令行（`tools/assistant/assist.py`）

店里 Windows 电脑上的 Claude Code（跑在 DeepSeek 上）当「助手」用的命令行，人也能直接用。它查、预览，建单要人说「建」。
给 Claude Code 的工作目录（规矩、权限设置、给店主和装电脑的人的说明）在 `workfolder/`，装法见 `workfolder/安装.md`。

```
python -X utf8 tools/assistant/assist.py <命令> …
```

### 整批寄样与库存核对

- 同一达人、收件和批次只提一单。先核齐全部图片、尺码、数量和快递。按主图实际展示的款色去重，底部色卡不扩选。原图、模特图、该色单品图三栏并排。引用带编号的消息回「全对」，或回「对图单 #编号 全对」。过期或定位不唯一时重新指定，认款不批准建单。
- 同图多码每码一行。默认候选比对（含未标模式的旧单）回「全对」只认每图首选，缺首选时按编号选字母。明确齐色或同图多色都要时用 `compare_sheet(mode="all")` 或 `sheet --mode all`，仅列本批要寄的款色，请店主核对。回「全对」确认所列全部编码，按编码去重后整单预览。
- 新增、换色更新完整草稿并重新预览。同轮新增不同款色沿用原项和数量，提交前核实最新整单指纹。同店七天内有单即使款色完全不同也核实原单。待审核原单优先核实编辑权限和来源店支持情况，已审核原单到后台核实能否追加。不能追加且店主明确同意另开单才用 preview-again，仅列差额。allow_repeat 只用于明确的重寄或齐色。
- 省略 shop 的纯编码草稿，达人平台目录缺款时先查仓库。只有 sku-styles 完整返回 missing 才补查 shop-goods，有原链接或店铺和商品 ID 时优先直查商品，否则按编码查候选，再读每个商品的所有 SKU。同一来源店能唯一配齐才整单预览，保留达人平台、独立成本店和指定快递。可在每顶添加 reference 对象，用 link（已展开商品链接）、shop_id、item_id、sku_id、properties（完整规格）、pic（单品图地址）限定原选择。平台、店铺、编码、规格、原图需再次核对，不按标题替换，不回填目录。显式来源、停用、查询失败、预览拒绝不自动切换。
- goods-detail 逐编码列虚拟库存 virtualQty 与可用库存 availableStock，另列店铺 platformStock。虚拟有量且无停卖停补提示时，可用为零仍可走正常审批。虚拟为零保留并附询问老板的草稿，先核实还卖、补货和调库需求。查无编码、字段缺失、读取失败为未知。零、负数和未知都需要店主核实后明确批准整单，禁止自动提交、删款、拆单、调库或代发。调货通常需 2～3 天仅供内部估计，不能承诺现货或时效。
- 查重按单号、稳定总数、申请时间倒序验证。翻页标志提前结束时即使已见旧单也在预算内补读到总数。只有明确 SELF、达人 ID 和昵称齐备且无同人线索的线下单可排除。预览、锁内复查及提交后核对包括原单全部编码和数量。新增、变化或未能核实就先查原单，不重提。已建、已审核和已发货分别核实。

### 换款对图

第一次用聊天图片或切片出单时，在工作区的图片目录留存一份原始文件。店主可以在微信里说「第 5 顶换款」或「第 5、6 顶换掉」。同时有多张寄样对图单时，按提示指定对图单编号。沿用原图和原编号，未改的候选保留。快捷换款沿用最近 5 张、默认 24 小时的答复范围。

重读消息只有缩略图时，优先查找同一聊天、同一消息的原图并核对文件摘要。只有缩略图、原图被改动或聊天切片短边不足时，先找回原图。短边默认至少 128 像素，可用 agent.sheet_min_side 在 96 至 512 间设置。聊天图片缓存和索引按原来的 7 天周期清理。

| 命令 | 做什么 | 写不写 |
|---|---|---|
| `doctor [--offline] [--config 文件]` | 配置、各平台命令行、子账号核对、店铺和快递、商品目录多旧、帽子图库、机器人的数据库、执行台账；不带 `--offline` 再各读一行看登录，再「对图单试跑」一次（见下面「帽子图库的输出怎么读」） | 只读（试跑的灰图和对图单跑完就删） |
| `chats [字 …] [--limit N]` | 这个微信号最近的聊天（机器人的「读聊天」：`GET /relay/chats`，经 `tools/claude_relay/peek.py` 的客户端；只读）：`ref  群聊/私聊  时间  名字`，夹在两行标记中间，没有 wxid | 只写自己的文件夹 |
| `chat 名字\|ref [--last N] [--before 时间戳] [--no-images]` | 一个聊天最近的话（`GET /relay/chat`，最多 200 条，旧的在前；什么都不记成已读）：时间、谁说的（这个号的是 `我们`、微信自己的 `（微信）`，别人的名字一律在「」里）、话，转发的聊天记录一条一行；夹在带这次编号的两行标记中间；老板的名字换成 `PRM_BOSS_CALL`、`PRM_GROUP_OURS` 的名字换成「我们的同事」（机器人的 .env 和它数据库里认出的老板名字）；手机号是助手那一张号码表里的占位符（〈手机3〉：哪次读都是同一个号码，`numbers.json`），最后几行写每个占位符的号码是谁发的、在哪个聊天里；聊天里本来就有的「〈手机1〉」写成「[原文:手机1]」；证件号打码、不记；带标签的微信号打码；图片（和聊天记录里的图）存进工作目录的 `图片/<ref>-<时间>/NN.jpg`，路径写在那条下面；机器人中途不回答了：后面的图不再取 | 只写自己的文件夹和那个图片文件夹 |
| `returns [--creator X] [--waybill 运单号] [--limit N] [--json]` | 聚水潭「退样管理」（`jst returns`，`--lid` 按运单号；只读，读最近 250 张）：退样单号、状态（机器人的说法：`platforms.RETURN_STATES`）、谁的（号只写最后 4 位）、退回单号、哪天建的、仓库收到的商品、售后单；`--creator` 只认一模一样的号或昵称（按名字一张都没对上时再印她资料卡上的号）；一张都没有时说照 rules/退样.md 建 | 只读 |
| `plans [--days N] [--name 字] [--differs] [--limit N] [--json] [--rules]` | 机器人「大脑」（试运行 `PRM_PLAN=shadow`、正式版 `on`）记在它数据库 `plans` 表里的计划（经 `bot_db_open` 只读打开，名字从 `parties`）：第一行今天（`--days N`：从 N-1 天前的半夜起，最多 30）几个、一样 / 不一样 / 还没比 / 没出成各几个；一个计划一段，新的在前（`--limit`，默认 30），夹在带这次编号的两行标记中间：时间、谁、私聊 / 群、她的话（每句截到 60 字，最多最近 8 句，占位符照存的印）、大脑 / 会回 / 会做（机器人通知的说法）/ 要问你 / 把握、现在的流程（`old`）、对比；JSON 读不出的一条只写「（这一条读不出）」；没有这张表一句话、退出码 0；正式版的计划（`mode` 是 `on`、表里有 `done` 列）不比、没有「现在的流程」「对比」，多一行「办了：…」（`done`：开了寄样任务 T几、建链接：开始了 / 为什么没开始、去找她的平台号了、问了你一句、草稿 #几；`fallback` 时「没答上来，按老办法办的（超时 / 出错 / worker 不在）」），第一行多「大脑办的 N」，`--json` 带 `mode`、`done` 和 `summary.on`；没有 `done` 列的老库一字不差；`--differs` 只列不一样的（正式版的不列）；`--rules` 原样印 `tools/claude_relay/plan_rules.md`（机器人的「大脑」读的同一份；工作目录的窗口读不到文件夹外面） | 只读 |
| `card 名字 [--id N] [--full] [--json]` | 机器人给达人记的「资料卡」（`PRM_ACCOUNT_CARD`，约定 v1：它数据库的 `creator_facts`，经 `bot_db_open` 只读打开，名字从 `parties`）：先是机器人认定的（她核验过的寄样单上的号：`action_packets` 里的 `jst.sample_order`；`creator_links`，百应会话编号不当 UID；放进她合作单的手动建的单 `hand_samples`），一个号一行；再是资料卡上不是 `rejected` 的，好的在前（你确认过 / 聚水潭查到 / 聊天里说过、还没核，同一种里新说的在前）：种类、号（最后 4 位，`--full` 放开抖音号 / 小红书号，UID 照旧 4 位）、聚水潭查到的 UID 和昵称（`detail`）、在哪儿（私聊 / 群「…」（`boss_groups` 的群名，没有就是记下时的 `detail.chat_name`，都没有「群里」）/ 老板私聊转来的记录 / 图上认出来的 / 聚水潭的寄样单 …尾号 / 你在微信里告诉机器人的）、哪天、谁说的；说过不对的只数个数；同一种两个以上聊天里的说法、没有更好的：一行说机器人在等店主回「号 <名字> 1」；什么都没有：「机器人没有记下她的平台号」和机器人的「号 <名字> 抖音号 <号码>」（助手自己从不写）；没有这张表一句话、退出码 0、机器人认定的照印；`detail` 读不出的不带它；名字整个对上的那一位，不然名字里有这几个字的：几位就列出来、退出码 1（同名的用 `--id`） | 只读 |
| `orders [--creator X] [--limit N] [--json]` | `jst samples --mine`：我们子账号在公司最新 100 张里的寄样单，机器人 `<sample_status>` 的说法（只打了面单的「已出单号、还没发出」）；`--creator` 只认一模一样的号或昵称，只对上名字的一部分时列出那几个昵称、请人认；一张都没对上时再印她资料卡上的号（`card_offer`） | 只读 |
| `her-orders --creator X [--creator Y] [--days N] [--pages N] [--still-out [--back 编码 …]] [--json]` | 她的**每一张**寄样单（2026-12-04：助手只看了她最新的一张就说寄回的 5 顶「对不上」，其实都在她更早的那张里）：`jst samples` 不能按达人查，就一页一页读全公司的单（`--page=N --page-size=100`，不带 `--mine`、不带 `--raw`、带 `--expect-uid`，所有状态，每页各拿一次平台命令锁、中间停 `GAP_SEC`），读到 `--days`（默认 120，最多 365）以前、或者读完、或者读满 `--pages`（默认 10，最多 20）为止；她的号或完整的昵称一模一样才算（`--creator` 最多 3 个），只对上昵称一部分的列出来请人认；每张单：状态、她的号（最后 4 位）、申请 / 发出 / 签收、几顶、我们寄给她的运单号，每一顶一行「第 n 顶 编码「店里的叫法」颜色 × 件数（发出、签收）」（叫法从商品目录按编码来，没有就写聚水潭名并说一声）；没读全说读到哪天、怎么多读；一张都没有时说「没找到不等于没寄」，像 UID 的号指到 `card` / `find-creator --by uid`（寄样单上没有 UID）；第一页空的再问一次、还空就拒绝，后面的页读不了就停在那里并说为什么；每一页算一次读平台。`--still-out`（2026-12-04）：再读一次 `jst returns`（最近 250 张，按她的号或昵称、也按她单上聚水潭写的号和昵称认她的退样单），每张寄出过的单（`draft_context.SENT_STATES`）一顶一顶减掉仓库收到的（退样单的商品，按编码）和 `--back`（这次寄回、店主认过、还没入库的，一顶写一次），一张单一段：寄出几顶、仓库收到几、这次寄回几、还没退回的每一顶（第几顶、编码、叫法、颜色）；一共还没退回几顶；一个编码在她几张单里都有时先算进早的那张并说一句；还在路上的退样单写备注；对不上任何一张单的编码列出来；退样单读不了就说、只减 `--back`；`--back` 没有 `--still-out` 拒绝；借样（线下）单按借给的名字一样查 | 只读 |
| `return-match 图 … --creator X [--days N] [--pages N] [--json]` | 她寄回来的帽子的图 × 她的每一张寄样单：先照 `her-orders` 读她所有的单，再一次 `hat_match.py match <图…> --top 20 --no-stock --json --out 图片/认款-<时间>/`（照 `match` 的跑法）；每张图在图库排名里找她单里的款（编码在这一款的颜色里：这个颜色排第几、色差；只是同一款：颜色没比），话照排名说（第 1 名而且图库有把握 / 第 1 名但图库没把握 / 「排第 N，前面几款都不在她的单里」/ 前 20 名里一款都没有：不猜），从不说「就是这一顶」；每张图最像的两个她单里的编码做一张对图单（`hat_match.py sheet`，她的图 | 她单里那一顶），最后每张单一顶一行、像它的图标在后面；一张照片里摆着几顶的它分不开（第一段就这么说：先 `cut`）；最多 12 张，图不在工作目录里、图库没有：什么都不读；她一张单都没有：不认 | 只写 `图片/认款-<时间>/` 和对图单 |
| `order YP… [--json]` | 一张单：状态、几个包裹、每个运单号发没发出、帽子 | 只读 |
| `find-creator 名字 [--by name\|no\|uid] [--platform DY\|XHS\|both] [--full]` | 机器人自己找平台号的那一路（`platforms.daren_find`：`jst find`，只认一模一样的昵称 / 号码）；按名字找时先印她资料卡上的号（`card_offer`：机器人认定的、你确认过、聚水潭查到的「可以用」，聊天里说过的「还没核」），再照旧去聚水潭找 | 只读 |
| `products 编码\|款号\|字 [--shop dy\|xhs\|tb]` | 商品目录（`kb/products.json`）：编码、颜色、每家店的价和 9 折直播价，从不说库存 | 只读 |
| `shop-goods [编码\|款号\|标题] [--by item-code\|style-code\|title] [--platform all\|dy\|xhs\|tb\|tm\|ks\|wxsph] [--shop 来源店ID] [--product 商品ID] [--json]` | 聚水潭**实时店铺商品**：默认全部平台按商品 / SKU 编码精确查，也可按款式编码；每行明确来源平台、来源店、商品 ID、标题和编码。选中一款后带实际来源 `--platform`、来源 `--shop` 和 `--product` 看全部 SKU。搜索无结果不等于不能建单；成本店铺与达人平台都不随商品来源改变 | 只读 |
| `sheet 图=编码 … [--mode candidate\|all]` | 默认候选比对，多色整单用 all（她的图、店里这一款的模特图、这个颜色的图） | 只写自己的文件夹 |
| `match 图 … [--json]` | 看图认款（2026-12-02；店主：「按标题找我们以前已经犯过错误了，找得特别不准确」）：`hat_match.py match <图…> --top 5 --no-stock --json --out 图片/认款-<时间>/`，照 `sheet` 的跑法（图库的 Python、模型离线、平台命令锁、worker 的 `match_timeout_sec`，每 4 张一份、最多 900 秒），本地、不碰平台、不算进读平台的次数；每张图最多 3 款：名次、款号、店里的叫法、分数（和第 1 款分数一样 / 差不多的标出来）、颜色（最像的在前）和编码；判断是 worker 的 `draft_context.verdict` / `cell_verdict`，门槛是 `config.json` 的 `draft_context`（`photo_min_score`、`photo_min_margin`、`colour_max_de`、`colour_min_gap`）；截图的商品小图（`cells`）一格一行，小图路径相对工作目录、只认 `--out` 里的，`same` 写「和店里这一款自己的图是同一张」；「候选并排图」（图库的 match 图）；每张最后一行说只是候选、还要 `sheet` 和店主的眼睛；最多 12 张，不在、不在工作目录里、不是图片的一张一行、什么都不认；图库没有 / 出错 / 超时一行、退出码 1 | 只写 `图片/认款-<时间>/` |
| `cut 图 左,上,右,下 [--grid 列x行]` | 把 `图片/` 里一张图的一块（四个 0–1 的数：宽、高的几分之几；0 ≤ 左 < 右 ≤ 1、0 ≤ 上 < 下 ≤ 1、宽高至少 0.05）切下来，`--grid`（各 1–4）平分，存成原图旁边的 `<原名>-切-<n>.jpg`（从左到右、从上到下；原图从不写，再切一次盖掉自己的块、去掉上次多出来的块），一块一行：路径、第几行第几列、多大；要 Pillow（没有就一句话） | 只写 `图片/` |
| `preview 单子.json [--json]` | 寄样单（`hats` 按编码）或机器人的任何平台动作：`platforms.preview`（不带 `--execute`），寄样单还出对图单、查重；能建的给一个指纹（她 7 天内已经有寄样单时不给，指到 `preview-again`）。退样单：机器人的预览只在我们子账号最近的寄样单里找她，找不到时助手往前读全公司的单（照 `her-orders`）再预览一次（见下面「退样单往前找她」） | 只写自己的文件夹 |
| `preview 单子.json --loan [--json]` | 借样单（2026-12-04，见下面「借样单」）：单子里有 `loan`，命令带 `--loan`，缺一个都拒绝；`jst sample-create` 不带 `--execute`（线下达人、仓库的货、不带电话），对图单，能建的给一个指纹 | 只写自己的文件夹 |
| `preview-again 单子.json [--json]` | 她 7 天内已经有寄样单、老板 / 店主明说再寄一张：同样的预览，列出她已有的单，给 `create-again` 的指纹（指纹记着这几张单：之后她又多了单就不建） | 只写自己的文件夹 |
| `create 单子.json --yes-i-read-this 指纹` | 只有寄样单（建好接着审核、读回）和退样单；没有放宽的参数 | 写平台 |
| `create 单子.json --loan --yes-i-read-this 指纹` | 只认 `preview --loan` 的指纹；建一次、读回、**不审核** | 写平台 |
| `create-again 单子.json --yes-i-read-this 指纹` | 只认 `preview-again` 的指纹 | 写平台 |
| `settle 编号 made YP… \| settle 编号 not-made` | 结果不确定（或者「开始建」以后停了）的那一次：店主到聚水潭看过以后记下；`made` 先读聚水潭核对这张单在、是她的 | 只写自己的记录 |
| `template sample\|return\|loan\|commission\|link\|koulin` | 单子的样子（编的值） | 不写 |
| `doc info\|read\|check-empty\|verify <链接> …` | 机构的腾讯文档在线表（`tdocs.py`，照 Mac 的 `td_sheet.py`）：子表；这几行读得出什么、哪些被遮住（`*******`：空的和别人填的都这样读，「读不出」不等于「空」）；`check-empty` 有内容是退出码 1；`verify --plan` 逐格核对 | 只读 |
| `doc fill <链接> --plan 填表/x.json` | 演练：每一行每一格写什么（列字母、表头的名字、值、文字 / 数字、现在是什么）、这一行另外被遮住的列、样式；别家的行（品牌列是别的牌子）、品牌列空着 / 读不出而别的格子已经有字的行整份不写（退出码 2）；能写时给一个 12 位指纹（`assistant/docs/<指纹>.json`：文件、子表、plan 的哈希、那几行现在的样子的哈希，不存格子里的字）和那条 `--write` 命令。金山文档（kdocs / wps）的链接：「金山文档写不了：我把每一格列出来，你粘贴」和每一行一段 Tab 隔开的字，不连网 | 只写自己的文件夹 |
| `doc fill <链接> --plan … --write --page-checked --fingerprint <指纹>` | 写（见下面「写在线表」） | 写机构的在线表 |

## 它用的是机器人自己的东西

- `tools/claude_relay/worker.py`（按路径加载，和 worker 自己加载邻居一样）：`HOME_DIR`、`DEFAULTS`、`platform_ledger()`、`save_platform_log`、`invite_context`、`read_prm_db_marker`、`_cli_lock`，还有它加载好的 `platforms`（`src/prm/platforms.py`）和 `draft_context`。
- 平台命令行在哪、node：`platforms.config(settings)`（worker 的 `config.json` 的 `platforms`）。
- 助手使用 `platform/cli-jst.lock` 与 Agent 的聚水潭命令互斥，同时兼容旧 worker 的 `platform/cli.lock`。两把锁共用原等待时间，拿不到就停止。
- 预览：`platforms.preview`（寄样单带 `context["audit"]`：批准是「建好接着审核」）；电话在预览里是〈手机1〉（「预览不带电话」）。
- 执行：`platforms.execute`，`ledger=worker.platform_ledger()`：同一个执行台账；批准号由这张单本身算（检查过的动作的哈希：她、帽子、收件、快递；`create-again` 再加上预览时她已有的那几张单），同一张单不管预览几次只建一次。上一次确定什么都没写（`written_state` 是 not_done，或者 `settle … not-made`）才用下一个批准号再试。
- 结果怎么读：`platforms.written_state`（和机器人的 `service.written_state` 是同一个函数：ALREADY_RUN 也算不确定）。
- 寄样单的说法：`draft_context.order_entry` / `_order_lines` / `STATUS_WORDS` / `WINDOW`；对图单：`draft_context.options` / `tool_problem` / `_tool_env`；看图认款（`match`）：`draft_context.trimmed` / `trimmed_cells` / `_crop_of` / `verdict` / `cell_verdict` / `index_families`（import 来用，不抄一份：门槛和机器人的 worker 一样跟着 `config.json` 走）。
- 读聊天：`tools/claude_relay/peek.py`（按路径加载）的 `load_settings`（worker 的 `config.json` 的 `relay_url`、`token` / `token_file`）、`Bot`（`check`：`/relay/health` 要有 `chat_peek:1`；`json`；429 等一会儿再问）、`picture` / `record_picture` / `record_rows`；号码的打法是机器人交给自己起草模型的那一套：`src/prm/pii.py` 的 `mask`（〈手机1〉）和 `src/prm/contact.py` 的 `mask_contacts`（按路径加载，放在一个自己的包 `webot_assistant_prm` 里）。机器人说不（开关关着或旧版、名单外、同名、没有这个聊天、连不上、token 不对）各一句话，从不叫人改机器人的 `.env`。

## 线上达人整单按 ERP 编码寄样（P15.2）

保留原有 `creator_platform`、`creator_account` 或 `creator_uid`、`receiver` 和快递规则。下面是寄样模板中与选货有关的字段示例，收件和账号字段按当次核实结果填入。

```json
{
  "creator_platform": "xhs",
  "shop": "erp",
  "cost_shop": "xhs",
  "logistics": "ZTO",
  "hats": [
    {"code": "A72509032H", "qty": 1, "photo": "图片/1.jpg"},
    {"code": "A7260727003A-F", "qty": 1, "photo": "图片/2.jpg"},
    {"code": "A7261118006B-M", "qty": 1, "photo": "图片/3.jpg"}
  ]
}
```

- `shop=erp` 只接受商家编码、数量和可选原图。所有商品都交给聚水潭按 ERP 货品核验。成本店从 `platforms.jst_shops` 单独取 ID，省略 `cost_shop` 时取达人平台店，缺少对应 ID 就停止。
- 省略 `shop` 且全单仅按编码选货，先查达人平台的本地目录。遇到缺款，整单先核实 ERP 编码，明确缺码按上节补查。明确指定来源店或带有店铺商品信息时保留原选择。不要混用、拆单或改成借样。
- 小红书线上达人同一商品、同一编码仅发货时效不同（如 48 小时与 7 天），纯编码且未指定来源时，整单自动按 ERP 编码预览并标明原因。此路径任何一顶仓库缺码、明细未核实都暂停，不再切换来源。其他多 SKU 歧义、店铺实时选择不完整、登录故障、预览被拒均不自动切换。
- 预览核对线上身份、快递、归属成本店、每个编码和数量。逐个 SKU 按上节虚拟库存规则判断。图不全、图库过旧、分数接近、颜色证据不足均不能自动放行。沿用 7 天查重、独享款、重寄、审批和单次执行规则。成本店实际 ID 或默认快递变化后旧指纹失效。回执不一致时先查原单，停止审核和重试。
- 支持聚水潭 CLI `0217241` 的 `sample-create` 协议。线上寄样走原有申请、审核与读回流程。看到待发货时不能报成已发货。

## 跨平台店铺商品和独立成本店铺（2026-12-11）

- 旧单子仍完全可用：`hats` 只写编码时按本地目录找，根字段 `shop` 不写就随达人平台；不写 `cost_shop` 时成本店铺沿用商品来源店铺。
- 抖店目录 / 链接没有这款时，先 `shop-goods <编码> --by item-code --platform all`，选中一款再查 SKU。实时选择的每一顶写 `{"code", "item_id", "title", "sku_id", "photo"?}`，三项商品信息必须一起给，根字段 `shop` 是来源平台（助手建单收 dy / xhs / tb）；预览仍由聚水潭核验商品和 SKU，不凭标题猜。
- 独立成本店铺写根字段 `"cost_shop": "dy"`（或 xhs / tb），实际 ID 从 `config.json` 的 `platforms.jst_shops` 取。预览分别列「商品来源」和「归属成本店铺」；例如来源 tb、成本 dy、达人仍是 dy。按店选货时仍须全单同一来源店，保留对图、查重、指纹和单次执行读回。
- 旧起草模型的 `ACTION_SCHEMA` 没有 `cost_shop`，实时商品的 `title` 也只由助手 / Agent 的显式选择产生；这条能力不改变旧 worker 的模型协议。

## 借样单（`preview --loan` / `create --loan`，2026-12-04）

真实的那一回：老板私聊交代给一个明星的造型工作室借样（拍剧用：收件人、电话、地址、六张帽子的图、「建个单，顺丰空运」、哪天前寄回），
助手的 `preview` 不收没有平台号的单（给达人的规矩：没有线下单，先问她的平台和号，从不推断），是手建的。给达人的路一个字没改（线下照旧拒绝）；
借样是另一条路，只给老板亲口要借给造型工作室 / 明星的（`workfolder/rules/寄样.md`「借样」）：

- **两半都要**：单子里 `loan`（`studio` 借给谁、`asked_by` 谁要借的、`for` 借去做什么、`return_by` 哪天前寄回，YYYY-MM-DD、今天到一年内；
  可选 `same_name_ok`、`repeat_ok` 两个 true / false），命令带 `--loan`（窗口说「这是老板要的借样」）；缺一个都拒绝，`preview-again` / `create-again` 也拒绝。
- **单子**：`hats` 按编码（`{code, photo?, qty?}`，从不按名字；件数和编码个数照 `platforms` 的上限），`receiver` 六项（`phone` 可以写〈手机N〉），
  `logistics` 快递代码，没写就是 `ZTO`。
- **聚水潭的单**：`jst sample-create --spec`，`daren: {platform: "OFFLINE", name: <studio>, allowSameName?}`，`goods: [{platform: "ERP", sku: <编码>, qty}]`
  （仓库的货，不挂店铺），`receiver`（省写进 `state`），`logistics`，`allowRepeat?`；单子文件 0600 的临时文件，跑完就删；预览时 `phone` 是 null（CLI 预览不要电话）。
  预览里只说聚水潭认出的线下达人（已有 / 执行时新建）、收件（它打码的样子）、快递的名字、每一顶，**不说库存**（CLI 写的可用库存和没货的提醒都去掉）。
- **检查**：带图的那几顶出对图单，做不成不给指纹（和寄样单同一道闸）；助手自己的记录：借给同一位的上一张结果不确定就挡着到 `settle`
  （借过的只列出来、不挡：借样一批一批的）；执行台账：同一张单只建一次。不查机器人的数据库（借样不是达人的单）。
- **建**：指纹（`preview --loan` 给的、`preview_minutes` 内、单子没改）→ 在平台命令锁里再查一遍记录和台账 →「开始建」→ `platforms.claim` →
  `sample-create --execute` 一次 → 结果照机器人读 sample-create 的读法（`platforms._jst_outcome`）→ 台账 `settle` → 读回状态。**不审核**：
  印「待审核」、怎么审核（页面「审核通过」）、怎么换快递（待审核时页面「编辑」）、一行「借样登记」（单号、借给谁、几件和编码、快递、哪天建、
  哪天前寄回、谁要的）和「退样单这里建不了，请店主在页面手建」。`made.jsonl` 记 `kind` `jst.loan_order`、件数、`return_by`，借给的名字只记哈希；
  `settle … made YP…` 按聚水潭那张单的线下达人名字核对。
- 寄回来：`jst return-create` 只给平台达人建，借样（线下）的退样单请店主在页面手建；还剩几顶：`her-orders --creator <借给的名字> --still-out`。

## 退样单往前找她（2026-12-04）

机器人的退样单预览（`platforms._preview_return`）按她的号在**我们子账号**最近的寄样单（`samples --mine`，3 页）里找她在聚水潭里的昵称和平台；
她的单都是别的子账号建的、或者都很早，就停在「…请运营在聚水潭「退样管理」页面手动建」。助手看到这一句时，照 `her-orders` 往前读**全公司的单**
（`HER_DAYS_MAX` 天、`HER_PAGES` 页，按她的号），再用这些单预览一次（只在这一次预览里把 `platforms._mine_rows` 换成这些单）：机器人的预览别的一样不变
（线下达人照旧拒绝、我们寄给她的运单号照旧拒绝），给出的执行计划（她的平台、昵称、号码）照常交给 `platforms.execute`。预览里多一行说读了几页、找到几张；
全公司的单里也没有：照旧不能建，并说读到了哪儿。退样单的号写成了名字（线下单、借样）：「单子不对」后面说这里建不了、去页面手建。

## 双模型图库同步（P16.1）

安装 v2 发行包后，常驻微信助手默认每 12 小时逐页检查聚水潭新品，夜间逐款核对并按商家编码补店铺封面。只在本机增量构建 CLIP、DINOv2 和颜色索引，统一从 `.webot-v2/current` 选择已校验的版本。原包不改，未核实的结果保留人工复核。单独运行 `assist.py` 只读当前代。店主私聊可说「同步新品」「检查漏款」「最近新品」「重新识别」「图库状态」。低置信补认不改变已确认编码或单据。

- 配置及 Windows 验收、回退见 [Windows 手册第 15 节](../../windows-worker.md)。用图库 Python 跑 `hat_v2_check.py --index 图库目录` 在临时副本做离线自测。不要对 v2 运行 v1 的构建命令。
- 下列 v1 说明仅适用于单模型版本。

## 单模型识图索引自动刷新（P15.2）

`assist.py` 在 `match`、`return-match`、`sheet` 和寄样预览对图前检查配置的 v1 帽子图库。首次运行、`styles.json` 或 `skus.json` 有变化时，使用 `draft_context.hat_python` 启动后台增量更新。它消费本地目录，不抓取 ERP。模型只读现有缓存，图片优先用本地缓存和相邻 `hat-index-next/images` 的同 URL 图片，缺失时可从受支持的商品图片 CDN 下载。原图不会传给图库服务。多模型版 `hat-index-next` 单独配置为运行目录时，使用自身的向量和模型，跳过 v1 自动刷新。

- 新版结果放在图库的 `.webot-index`，通过 `current` 切换。原始四份索引保持不变。建索引中仍能看原有候选，失败可查 `.webot-index/refresh.log`。失败后按 `draft_context.breaker_min` 限制自动重试频率，也可以按 Windows 手册第 13 节手动检查或重新运行。
- `agent.hat_auto_refresh=false` 可关闭后台任务，已发布版本仍可用。图库发生变化时不会复用此前的候选，保留店主主动确认过的编码。v1 的三栏对图必须有该款的模特图和该色单品图，并通过款式得分、分差及颜色检验。尺码以聊天或店主明确要求为准。
- `doctor` 的旧图库试跑只验证工具可调用。当前索引的版本、向量和目标编码须用 `hat_refresh.py --status --check-code` 核验。

## 先核对单品图，再看相似款

`match` 在图库专用进程中逐张比较原图和本地 SKU 照片。按比例补白边后检查整张图的颜色、轮廓和局部差异，可识别部分被压缩、缩放或补白的商品照。候选图依次是原图、模特图和该色单品图。相似度检索仍负责没有同图候选的照片和截图。退样检索继续保留完整的历史订单候选。

- 只按 SKU 图片关联编码。整款主图、商品页拼图不能证明颜色或尺码。多码共图时需按聊天要求或店主确认选码。图像高度一致也只是候选，仍需对图确认。
- `sheet` 和寄样预览对图重新核对候选。选错时显示原图更接近的编码。缺图、共享照片、旧索引或与模型冲突时提示人工复核。保留原有审批与执行检查。
- 本地款色目录已收录但向量尚未更新时，可按商品图 URL 的散列名从本图库或相邻 `hat-index-next/images` 读取缓存。此步骤不联网，不复制其他图库的向量，也不保存客户照片的特征。没有 SKU 或照片时先同步资料。
- 指标适用于同一商品照片的不同导出版本。大幅裁剪、拼图、有遮挡或不同角度的实拍需单独判断，不能据未命中认定无货。

## 帽子图库的输出怎么读（`sheet`、`match`、`return-match`、预览的对图单，2026-12-04）

真实的那一回：店里电脑上 `sheet` 六张普通的图只说「对图单没做成：hat_match.py 出错（退出码 0）」，同样的图和编码在 Mac 上做得出。以前一句话盖住了所有情况。现在：

- 子进程带 `PYTHONUTF8=1`、`PYTHONIOENCODING=utf-8`（`HAT_ENV`：助手自己的 `-X utf8` 传不到子进程，中文 Windows 上子进程的 Python 往管道里写 GBK；
  worker 给自己整个进程设了这两个，所以机器人自己的对图单没碰到过）；
- 输出按字节读（`run_hat`：和 `platforms.run_cli` 一样的进程组、超时一样停），先按 UTF-8（去掉 BOM）、不行按 GBK（`decoded`）；
- JSON 前后多印的行（库的警告）跳过（`json_found`：整段、最后一行像 JSON 的、任何一个 `{` 起的）；
- `--out` 是绝对路径（`sheets_dir` 写成相对的「对图单」时，以前子进程在图库的文件夹里、助手在工作目录里各认各的，永远找不到）；它说的对图单路径打不开时
  （编码弄坏了、相对它自己的文件夹），用它写在这次新文件夹里的 `sheet-*.jpg`（`located`）；
- 剩下的每一种各一句（`hat_problem`、`sheet_answer`）：起不来；超时；退出码几（它的 JSON 里的 `error`、stderr 最后几行）；退出码 0 却什么都没印；
  印的不是 JSON（多少字节、是不是 GBK、开头是什么）；JSON 里的 `error`；没有 `rows`（有哪些键）；行数不对；没有 `sheet`；说的文件不在（路径里有解不开的字时说编码不对）。
  stderr 和 stdout 的字里用户文件夹换成 `<用户>`、手机号和证件号、带标签的微信号打码；做不成时这次的文件夹删掉。
- `doctor`（不带 `--offline`）跑一次真的 `sheet`：一张现做的灰色 PNG（不用 Pillow；在工作目录的 `图片/助手自检-<时间>/自检 灰图.png`，
  名字里有中文和空格，和真的图一样）配商品目录里的一个编码，`HAT_NO_JST=1`（不问聚水潭），放进 `sheets_dir`，照 `sheet` 的跑法；
  一行「对图单试跑（一张灰图）：能做（编码 …，N 秒）」（路上绕过了什么也写：GBK、JSON 前后的字、打不开的路径），或者「没做成（编码 …）：<上面那一种>」
  （结论变成「有的事做不了」）；灰图和这次的对图单跑完就删，不算读平台。
- `sheet` 的限时和本地简版（P8.5，2026-12-14；店里电脑上一次对图单跑了 137 秒）：慢的不是这个工具，是 `hat_match.py`（帽子图库，
  不在这个仓库里）对没爬过的编码一行一行去问聚水潭要 SKU 图，每款最多问 3 次、中间等 10 / 20 / 30 秒。现在图库只有
  `agent.sheet_fast_sec`（默认 60 秒，每 6 行算一份；0 = 跟以前一样，不限时也不出简版）；超时或者图库出错，就在本机拼一张
  「本地简版」：她的图 | 商品目录里这一款的主图。主图先用 `assets/products/` 里同步时存下的（`image_file`），没有的才去平台图片
  CDN 下，`agent.sheet_fetch_workers`（默认 4）张一起下、每张 `agent.sheet_fetch_timeout_sec`（默认 6 秒）到点就不等，
  下不来的那一行写「没有这款的图」，不拖住整张。简版**没有做图库核对**（主图是整款的、不分颜色）：每一行都是「！要再看」，
  第一行写明「本地简版」；一张主图都拿不到就不出简版，还是说图库那一句。只有 `sheet` 命令这样：建单预览（`preview` /
  `create`）的对图单仍然只认图库自己做的（没对过图不建单）。

## 建单的两把锁

第一把是 Claude Code 的权限确认（`workfolder/.claude/settings.json`：`create`、`create-again`、`settle` 在 `ask` 里，每次都弹框，人点「允许」= 说了「建」；PreToolUse 钩子 `assist_hook.py` 对这几条（和带 `--yes` 的任何一条）一律 ask，放到后台、时限不到 10 分钟的建单命令拒绝，不是照抄写法的助手命令和起解释器的命令拒绝）。第二把是这个工具自己：

1. **指纹**：`preview` 能建时才给 12 位指纹（`previews/<指纹>.json` 在助手自己的文件夹，0600，不存电话和地址，她的号只存哈希）；`create` 要 `--yes-i-read-this <指纹>`，预览在 `preview_minutes`（默认 30）分钟内、单子一个字没改（执行时用的动作和预览时的哈希一样）、预览是「可以执行」、指纹是同一种预览给的（`preview` 的给 `create`，`preview-again` 的给 `create-again`）。没有指纹只打印要建什么。
2. **写之前，在平台命令锁里，把每一道检查再做一遍**（审查 2026-12-01 #1：另一个窗口、放到后台的那一条、这中间批准的机器人草稿，这时都看得到），顺序是：
   1. 机器人的数据库（只读打开 `assistant.json` 的 `bot_db`：`mode=ro` + `query_only`，业务资料目录的 `.prm_db` 必须在、必须和它的 `db_id` 对得上，案卷编号不能比它的达人多（旧拷贝））：她（草稿动作里的号、`creator_links`、`hand_samples`）有同一种单的草稿在「待审批」里等、正在执行、结果不确定（`written_state`：ALREADY_RUN 也算），「做事」（`PRM_TASKS`）正在给她准备寄样单，一律不建；7 天内机器人建过、它看到的手动建的单，算她已有的单。读不了数据库就不建。
   2. 助手自己的记录（`made.jsonl`，她的号只记哈希）：7 天内结果不确定的、说了「开始建」却没写下结果的，一直挡着，直到 `settle`；建好的算她已有的单。
   3. 聚水潭：`samples`（不带 `--mine`：全公司每个子账号最新的单，一页 100 张，最多 3 页，到 7 天以前为止；`jst samples` 不能按达人查），逐单按平台、达人账号、店铺 ID 和全部款色码核对，含未审单。第一页空的再问一次。仍为空、缺关键字段、分页不全或读满三页仍不能覆盖最近七天就停。
   4. 她已有的单：`create` 一张都不许；`create-again` 只许预览时列出的那几张（之后多出来的不建）。
   5. 执行台账：这张单的批准号已经用过（建好了、结果不确定、开始了没结束）：不建；确定什么都没写的才用下一个。
   6. 说「开始建（只发一次，不重试）…」，记下「started」，`platforms.execute`。
   7. 拿到寄样单号后再次查全公司近期单。两台机器可能同时查空，提交后发现重合单、原单变化或查不全时保留本单号，标记结果待核对。只查原单，不要自动重试、撤单或发成功回复。明确补寄须重新预览、重新确认。
   等锁最多 `create_lock_wait_sec`（默认 45 秒，远小于 Claude Code 一条命令的 2 分钟默认时限）：等不到就「机器人那边正在用平台…过一分钟照原样再跑这一条 create，不要重新预览」，什么都没建。预览那一边每一步各拿一次锁、马上放开（平台预览、读聚水潭、对图单各一次）。
3. **号码占位符**：寄样单收件的 `phone` 可以写读聊天给的〈手机N〉（只有 phone 能写，只能是手机号的占位符）；预览、建单时从助手的号码表（`numbers.json`，0600）换回真号码，预览多一行「手机 139****2222（〈手机3〉）：<在哪个聊天、谁发的>」（只在我们自己或老板的话里见过的也说）。号码表里没有了（最后一次读到它超过 24 小时）、写在别的字段、写成〈证件N〉：不建。`from_chat` 还认，但什么都不靠它。
4. **对图单**：单子里写了她的图的那几顶，对图单做不成（图不在、图库出错）就不给指纹；没写图的编码算老板 / 店主亲口给的，预览里列出来。

结果：核验通过的说「建好了」；有单号而审核没做成（PARTIAL）的说「单已经建好（YP…），审核没做成：请店主到聚水潭点「审核通过」；不要再建一张」；什么都没写的说原因；别的（不确定）说「不要再建一张，先到聚水潭核对」和 `settle` 的两种写法。说了「开始建」以后出了任何 Python 异常（或者 Ctrl+C）：「可能已经建了」和 `settle` 的写法（退出码 2）。

## 写在线表（`doc`，2026-12-03）

店主 2026-12-03：「加」（像 Mac 上那样：每一格先预览、他说「写」、写、读回）。连的是腾讯文档的 MCP 服务（`https://docs.qq.com/openapi/mcp`），
`tdocs.py` 只用标准库：streamable HTTP（POST JSON-RPC；`Accept: application/json, text/event-stream`；答复是 JSON 或者 SSE 的 `data:` 行；
`initialize` → `notifications/initialized`，带着服务给的 `Mcp-Session-Id` 和谈好的 `MCP-Protocol-Version`；会话被忘了（404）重新 initialize 一次），
`tools/call` 的 `content[].text` 照 td_sheet 的 `_parse_json` 读。`Authorization` 是 token 文件里的那一行（`~/.claude-relay/tencent-docs.token`，
`assistant.json` 的 `tdocs_token_file` 可以改），从不打印、不进报错（报错里出现也换成 `<token>`）和记录；没有这个文件而 `mcporter` 在 PATH 上时走 mcporter（Mac 的连法）。
没有 token、token 不对（401 / 403）、答复不是 JSON：一句话，退出码 4。

- 只用六个工具：`sheet.get_sheet_info`、`sheet.get_cell_data`、`sheet.set_range_value`、`sheet.insert_image`、`sheet.set_link`、`sheet.set_cell_style`；
  别的在代码里拒绝；写的四个只在 `--write` 里、只碰 plan 里的格子（`Connector.allow`）；`set_cell_style` 五项一次给全（没给的会被重置）。
- 两把锁：Claude Code 的弹框（`doc fill … --write` 在 `ask` 里；钩子对带 `--write` 的 `doc fill` 一律 ask，别的 `doc` 带 `--write` 拒绝，放到后台、时限不到 10 分钟的拒绝）；
  这个工具自己：`--page-checked`（有人在页面上看过那几行：被遮住的格子只有页面看得出空没空）、演练的指纹（`preview_minutes` 分钟内、同一张表同一个子表、plan 一个字没改，
  用过一次就没了），然后在 `assistant/doc.lock` 里再读一次那几行：检查照样过（别家的行、已经有别人的字）、而且和演练时读到的一模一样，才写。
- 一行一行写（值一次 `set_range_value`、链接、图片、样式），每行读回逐格核对（我们写的格子读回是原样），第一行不对就停（退出码 3，后面的行不写）；
  写完再读一次上下的行，plan 以外变了的说一句。
- 图片：plan 里的图要在工作目录里，Pillow 缩成最长边 420 像素的 JPEG、400 KB 以下再 `insert_image`；没有 Pillow：一句话，不插。
- 记录：`assistant/docs.jsonl`（0600，30 天）：文件 ID、子表、哪几行、几格、`started` / `done` / `stopped`，从不记格子里的字。
- `tdocs.py` 也能单独跑只读的几条（给装电脑的人核对 token）：`python3 tdocs.py --token-file <文件> info|read|check-empty <链接> …`、`tools`。
- 退出码照 td_sheet：0 正常；1 核对不一致 / check-empty 有内容；2 拒绝（一格没写）；3 写到一半停下；4 连接。

## 屏幕上看得到什么

- 从不打印 `config.json` / `.env` 的内容、token、cookie。
- 达人的抖音号 / 小红书号 / UID 只写最后 4 位（`find-creator --full`、`card --full` 例外：只放开抖音号 / 小红书号）；手机号、身份证号打码（`src/prm/pii.py` 的 `mask_numbers`）；收件人照聚水潭自己预览的样子（姓的第一个字、手机打码、省市区、街道前 6 个字和字数）。
- 只读的命令只写助手自己的文件夹（`~/.claude-relay/assistant/`：`previews/`、`sheets/`、`made.jsonl`、`specs.json`、`reads.json`；`sheets_dir` 可以改到工作目录里）和那把共用的锁文件。
- 每次启动先清旧的：号码表里最后一次读到以后超过 24 小时的占位符（`numbers.json`：只有手机号和在哪儿见过的，计数从不往回退）、以前版本的 `chatreads/`、写到一半留下的 `.part`、读聊天存的图片文件夹（`chatpics.json` 记着的，只删 `NN.jpg` 这样的文件和从它们切出来的 `NN-切-N.jpg`，空了再删文件夹）7 天、`match` 的 `图片/认款-<时间>/`（也记在 `chatpics.json`，只删图库写的 `match-*.jpg` / `cell-*.png` 和从它们切出来的块）7 天、预览记录 1 天、对图单（每次一个时间命名的子文件夹）7 天、`made.jsonl` 的行 30 天、给过它的单子文件（`specs.json` 记着的、在名叫 `寄样单` 的文件夹里的 `*.json`）最后一次改动后 7 天、`reads.json` 只留 10 分钟。
- 聚水潭、抖店、小红书、微信小店、淘宝和腾讯文档各自按 10 分钟滚动计数，单个平台上限为 `reads_per_10min`（默认 150）。按实际运行的命令记录在 `reads.json`，通过聚水潭查其他店铺商品仍算聚水潭。旧版无平台的时间戳在原窗口内计入各平台，到期自动清除。触顶会提示平台和等待分钟数。离线图库不计，可能访问聚水潭的旧版图库出图计一次。chat、chats 仍用网关限频。写入后的读回核验不中断。

## 设置

`~/.claude-relay/assistant.json`（和 worker 的 `config.json` 放在一起；`CLAUDE_RELAY_HOME` 和 worker 一样）：`bot_db`（建单必须）、`preview_minutes`（5–240；`doc fill` 的指纹也照它）、`lock_wait_sec`（1–300，默认 60）、`create_lock_wait_sec`（1–90，默认 45）、`reads_per_10min`（5–300，默认 150）、`sheets_dir`、`tdocs_token_file`（默认 `~/.claude-relay/tencent-docs.token`）、`tdocs_url`（默认腾讯文档的；测试指到假服务）、`tdocs_timeout_sec`（5–300，默认 60）、`doc_lock_wait_sec`（1–90，默认 20）。只有 `doctor --config` 能另给一个 `config.json`；`doc` 不要 `config.json`。

## 没做的

- 给达人的线下单、直接 ERP 仓库货、专属佣金 / 专属链接 / 口令的执行：只预览或不做，交给机器人或人（线下单只有老板要的借样单能建：`--loan`）。淘宝店铺商品不是这项限制：按上面的实时店铺商品路径可以预览、批准后建单。
- 借样单的审核、改快递，借样（线下）单的退样单：店主在聚水潭页面上做。
- 写机构的 Excel、金山文档（只给粘贴的字）；读淘宝、现读链接上的最新标题和价。
- 测试：`tests/test_assistant_loan.py`（借样单：假 `node` 记下每个 `--spec` 文件和它的权限）、`tests/test_assistant_sheet.py`（帽子图库的输出：
  假 hat_match.py 照测试给的字节印：GBK、前后多的行、路径、退出码、stderr；`doctor` 的试跑）、`tests/test_assistant_returns.py`（`--still-out`、退样单往前找她）、
  `tests/test_assistant_doc.py`（`doc`：127.0.0.1 上的假腾讯文档 MCP 服务，JSON 和 SSE、会话、报错、被遮住的格子；系统 Python 3.9 冒烟），`tests/test_assistant_tool.py`（假 `node`、假 `hat_match.py`、真的 PrmStore；看图认款和切图在 `tests/test_assistant_match.py`，真的 Pillow 图；Windows 的锁和编码在 Mac 上模拟；钩子和权限规则照文档写的匹配法模拟，真的 Claude Code 怎么弹框只有在店里的电脑上试，见 `workfolder/安装.md` 第 6 步）。

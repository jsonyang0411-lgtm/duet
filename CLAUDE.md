# 项目开发入口

**最新现状（2026-10-10 02:50）**：先读 [docs/HANDOFF.md](docs/HANDOFF.md) 页首第一段和 [VALIDATION 第四十五、四十六节](docs/VALIDATION.md)。`capture-escape-fix`（`capture` 把预检失败、从没发出的写请求报成漏出的误报）与 `cp-product-list-window`（`compass product-list` 先读页面的日期配置）已并入 main；仍是 382 条平台命令加 `dy overview products`，整套离线测试在这一轮集成的干净导出上 9044 条（9043 通过、0 失败、1 跳过，418 个测试文件）。照 README 在干净导出加空的用户目录上从头走过一遍（写入一段真实执行，6 个业务写，全在一条工具自建的测试计划上；启动脚本第一次真实启动）。**要记住的新事实**：罗盘在凌晨有一段时间还没有昨天的数据，按时钟把窗口算到「昨天」的罗盘读命令这时会被平台拒绝（2026-10-10 02:38 的普查：107 条里 48 条 `st 100008`、17 条别的失败）；`product-list` 与 `overview products` 已修并线上复核，**其余命令的修复正在做、还没并入**（分支 `cpw-base` 与 `cpw-*` 六支），白天不受影响。下面「2026-10-10 凌晨」一段是这之前的状态，其中的测试条数和「正在做、还没并入的：`capture-escape-fix`」以这一段为准。

**最新现状（2026-10-10 凌晨）**：用户 2026-10-08 晚定下的目标——新电脑拿到项目后，识别全部商品和罗盘销售数据、给商品上架千川推广计划、计划的各项数值都能调整——做到了其中的主干，有缺口（识别商品和销售数据是只读；控成本商品自选计划从新建到逐项调整到删除、一次给很多个商品各建一条计划，真实写入并读回过；放量计划只有开关、预算、删除；商品乘方计划读得出——`uni-campaigns --scene overall|all`——升级 / 切回、日预算、ROI 目标、改名、删除也在工具自建的测试计划上真实执行过（2026-10-10，第四十四节），启停没有，日期、商品、智能优惠券、AIGC 和直接新建乘方计划还没有命令）：先读 [docs/PLAYBOOK.md](docs/PLAYBOOK.md)（新电脑上手手册：每一步的命令、期望输出、停止条件、真实跑过没有）、[docs/HANDOFF.md](docs/HANDOFF.md) 页首和 [VALIDATION 第三十一至四十四节](docs/VALIDATION.md)。`main` 接在 `449fc5b`（第四十四节）之后，本轮只改文字与文档（以 `git log` 为准；本仓库没有远端，快照见下面 23:55 一段）：**382 条平台业务命令（261 读、121 写；千川 107、罗盘 114、抖店 66、百应 95）加跨站的 `dy overview products`（一条读；数法：`SITE_COMMANDS` 里四个平台站点的命令，写＝`options` 里有 `execute`，`session` 的三条和 `overview products` 不在 380 里）**，整套离线测试在这一轮集成的干净导出上 8969 条（8968 通过、0 失败、1 跳过，413 个测试文件）；十一种时钟的日期扫描这一轮没有跑（要闲下来重跑，第三十七节）。2026-10-10 凌晨商品乘方的升级 / 切回和乘方计划上的调整第一次真实执行（第四十四节，12 个业务写，全部 `VERIFIED_SUCCESS`：`plan-upgrade-overall` 三次、`plan-downgrade-uni` 一次，乘方计划上的 `plan-budget`、`plan-roi`、`plan-rename`，一个请求删两条乘方计划；平台没有自己启动计划，计划在全域视图和乘方表之间移动；`plan-switch` 没有在乘方计划上执行过）；随后一轮只改文字与文档的集成（平台请求 0、业务写 0）：notes、证据块和帮助里「乘方计划上没有跑过」「只做过一次真实测试」「从没执行过」的说法，和被页面完整代码推翻的几句，改成第四十四节与页面代码调查记下的样子，逐条有测试钉着。2026-10-09 夜并入 `read-fast`（读命令的并发翻页：共用列表读取器的 `concurrency`，`compass product-list --all` 在页面传输上默认 4 个翻页请求在途，`--concurrency` 在 `fxg products` / `fxg products-tab` / `plan-product-candidates` 上，和新命令 `dy overview products`——抖店目录 × 罗盘成绩 × 千川选品器按商品 ID 全外连接；与 `read-output` 的 `onPage` 接在一起：`--format ndjson` 与并发翻页同用时行仍按页码顺序写，第四十二节；并入之前做过线上只读核对，第四十一节）；同晚此前并入 `qc-overall-scene`（`uni-campaigns --scene uni|overall|all` 读商品乘方计划表，计划行 / 状态 / 详情带 `adlabScene` 与 `scene`，三条只在全域表有入口的写命令挡下乘方计划）、`read-output`（所有列表命令的 `--fields` 与 `--format ndjson`，一处实现 `src/list-output.mjs`）和 `test-harden-load`（一个测试提交）；前两支在并入之前做过线上只读核对（第三十九节），并入本身是离线的（第四十节）；同晚此前并入 `w4-qc`（千川第四批十条：最低预算、兄弟计划、ROI 记录、审核进度与建议、AI一键过审的状态 / 记录 / 开关、素材预审、账户日预算，八读两写，**只有离线验证，两条写没有真实执行**）和 `docs-playbook`（上手手册与调试 Chrome 的启动脚本）；再此前并入的：`uni-campaigns` 的每一行带 `stats`（`cdaab42`，计划表里按计划的成绩，`value` 是元，第三十七节）、建计划先读选品器（`ce47f4f`）、批量建计划 `plan-create-batch`（`889f500`）。**真实只读**：罗盘商品列表（近 7 天和近 30 天整表，近 1 天只读了第一页，「投放商品」页签）、抖店三个页签、千川选品器（第三十一、三十四节）；并发翻页与 `dy overview products`（三个站同时读，每个来源的每一块与单命令的行逐字段相同；页面传输，第四十一节），HTTP 下的并发与整表读取没有跑。**真实写入都在千川，对象都是工具自建的测试对象、已清理，每次 `uni-campaigns` 列得出的现有计划的指纹逐条没变，没有观察到工具建的计划产生过消耗（第三十七节：一条放量测试计划开着投了三小时，读作「投放中」，消耗始终是 0；别的测试计划开始日都在将来、建后即暂停，没有读过它们的消耗）**：2026-09-30 与 10-01 的两批（第二十一、二十三节）；2026-10-08（第三十三节，13 个业务写）：控成本测试计划从新建到逐项调整（开关、改名、预算、ROI、结束日、改成长期、开 AIGC）再删除，第一条放量测试计划（创建、暂停、预算、删除）；2026-10-09（第三十五节，11 个业务写）：建后立即暂停 `--pause-after-create`、整计划更新（智能优惠券开 / 关、关 AIGC、改开始日、加 / 减商品）、`report-export` 一条命令导出；身份不符的退出 79 在四个站点各见过一次；2026-10-09 下午（第三十七节，9 个业务写）：放量测试计划开着三小时后暂停、删除，创建前读选品器和整计划更新读回改进的线上核对；2026-10-09 傍晚（第三十八节，8 个业务写）：`plan-create-batch` 一批三个目标逐个建成并暂停、`plan-delete --agreement` 一个请求删三条，和一次千川计划日预算（`plan-budget` 的请求，不是账户日预算）的 HTTP 写探针（不带页面签名、不带防伪令牌，被受理并生效；只说明这一个端点，写入底座仍拒绝 HTTP 写）；2026-10-10 凌晨（第四十四节，12 个业务写）：两条测试计划升级成商品乘方计划三次、切回一次，乘方计划上的日预算 300→400、ROI 目标 2.5→2.6、改名，一个请求删两条乘方计划。**要记住的平台行为**：给还没开始的计划改成长期，开始日被平台改成当天（开着会立刻投放，先暂停或用结束日）；放量计划没有 ROI 目标，它的结束日 / 长期 / AIGC / 智能优惠券 / 开始日 / 商品增删没有命令（命令挡下放量计划；「平台不允许编辑放量计划」只是第一次验收时从两条放量计划的 AIGC 权限标志推出来的，页面对放量商品自选计划开着编辑表单，2026-10-09 账户的放量计划读到的编辑权限是允许）；全店托管的排除名单读不出（`shop-plan-excluded` 在线上答 `SCHEMA_MISMATCH`）；`uni-campaigns` 默认只列全域表的四个视图，账户里的商品乘方计划（`adlabScene` 1，另一张表）用 `--scene overall|all` 读（第三十九节），占用商品仍以选品器为准，建计划的命令先读选品器（第三十七节：被乘方计划占用的商品，预览就被挡下）；这个账户上页面给乘方计划改预算用的是另一个包里的编辑器（React 远程的模块 97886），`plan-budget` 在账户的乘方表是 React 页（`pmc_overall_list_v2` 等六个开关之一为真）时发它的体，第四十四节在一条工具自建的乘方测试计划上真实改过一次预算（300→400，`VERIFIED_SUCCESS`）。**正在做、还没并入的**：其余罗盘读命令的日期窗口（见上一段）；`capture-escape-fix` 已并入（第四十五节）。**什么都没建、只有页面代码调查的**：商品乘方计划的直接新建（账户默认的乘方新建表单是多抖音号页）、乘方计划的整表编辑、乘方页的营销服务按钮、超过 10 个乘方计划的预算 / ROI、乘方计划的一键起量创建（HANDOFF 第四节第 6 项）；把全域控成本计划原地升级成乘方、再切回的两条命令（`plan-upgrade-overall`、`plan-downgrade-uni`）和现有四条写命令按账户的乘方表发体已并入 main，第四十四节真实执行过。**剩下的**：十一种时钟日期扫描的安静重跑、HTTP 下的并发与整表读取（第四十一节没跑的，约一百五十个罗盘列表请求，留到收尾）、历史清理（执行，和推送之前的审计）、你会提出并给出仓库的上传到 GitHub（建远端、推送、开 PR 以及 PR 的合并，每一步都要你当轮明确同意；已完成、复审过的分支并入本地 main 不需要，是你 2026-10-09 的常设同意）。**下一步**见 HANDOFF 页首（没验过的几种情形、未并入的分支）。 **2026-10-09 23:55**：main `aa4836c` 的一份**不带历史的快照**已推到私有 GitHub 仓库 `doupi-org/Douyin-engineering`（提交 `507bcde`；从单独的快照目录推送，本仓库不加远端；开发历史在清理那个抖音号 ID 之前不上传；经过与约定见 [docs/HANDOFF.md](docs/HANDOFF.md) 第一节开头）。

**2026-10-01 的状态（历史快照，Claude，千川第二批真实验收之后；其中的命令条数、测试条数、「真实执行过的写命令只有千川的两批」和「没有一条在真实平台上运行过」的说法已被上一段取代）**：先读 [docs/HANDOFF.md](docs/HANDOFF.md)（第零至六节已按第二批更新）和 [VALIDATION 第二十三节](docs/VALIDATION.md)。`main` 的代码基线以 `git log` 为准：`ad55d91`（`31184a1` 之后并入了 `w6-block-writes`，即 `capture --block-writes`）之后，依次并入了 `interrupt-snapshot`（写入底座的中断快照，[VALIDATION 第二十五节](docs/VALIDATION.md)）与 `driver-wiring`（页面驱动接进 `capture`：`capture --script`，[VALIDATION 第二十四节](docs/VALIDATION.md)），另有文档提交与一个测试修复（`fc2cae4`），全部本地、没有推送过。现有 369 条业务命令（253 读、116 写；千川 94、罗盘 114、抖店 66、百应 95；上面这几次并入没有改命令数，2026-10-08 登记了第四批：罗盘 +9 读，抖店 +7 读 +3 写，百应 +9 读 +1 写，同日晚又登记了千川读 `plan-product-candidates`、`shop-plan-excluded`，2026-10-09 又登记了千川整计划编辑五条 `plan-edit-detail`（读）、`plan-edit-products`、`plan-edit-form-aigc`、`plan-edit-qcpx`、`plan-edit-start`（写），同日又登记了千川导出文件三条 `report-download-fetch`、`report-file-parse`（读）和 `report-export`（写），没有一条在真实平台上运行过），离线测试 6871 条（6870 通过、0 失败、1 跳过，290 个测试文件；`ad55d91` 上是 6697 条、277 个文件，`31184a1` 上是 6376 条）。**真实执行过的写命令只有千川的两批**，对象都是工具自己新建、已清理：第一批（2026-09-30，[VALIDATION 第二十一节](docs/VALIDATION.md)）是测试计划 / 标签 / 基础定向包命令；第二批（2026-10-01，第二十三节）是 `plan-edit-aigc`（第一次真实发出）、定向包 `audience-package-create` / `-copy`（被平台拒绝）/ `-delete`、素材 `asset-upload-image` / `material-rename` / `material-tag-create` / `material-tags-set` / `asset-create-atlas` / `material-delete`（图文、图片）/ `material-tag-delete`、报表 `report-export-submit` / `report-download-delete`。第二批 11 次运行共发出 24 次业务写请求，约定是 22 次（其中删除复制品的一次用不上，约定的序列实际要 21 次）；多出的 3 次是 Claude 在第 7 次运行续跑时的失误（把已删除的图片 1 又上传、又删了一次），都是工具自己新建、名称在批准范围内的对象，已全部删除；结束时原有 26 条计划逐项没变，素材库、标签、图文、定向包、导出任务都回到基线。判词不全是 `VERIFIED_SUCCESS`：`material-rename`、`material-tags-set` 只到 `ACCEPTED_UNVERIFIED`（对象之后另行独立读到已生效），`asset-upload-image` 有两次也停在它，图片的 `material-delete` 三次只到 `OBSERVED_DESIRED_STATE`（解析器之后按抓包改过，没有再真实跑），`audience-package-copy` 被平台拒绝、原因未知。每条命令的判词和限制在 HANDOFF 第一节，新增的约定（续跑不重做对象、工具域写入前核对首个千川标签页、身份期望只来自有出处的基线文件、不把原始抓包带进仓库、验收脚本在测试运行器下拒绝 `--go`）在第五节；其余写命令仍只有离线验证，第二批之后的复验与缺口在第四节。提交前用 `tools/dev/gate.sh`（退出状态，不用 grep 管道），集成流程见 `tools/dev/README.md`。下面「最新接手（Codex）」里的数字是历史基线。

**最新接手（2026-09-30，Codex）**：先读 [HANDOFF-2026-09-30](docs/HANDOFF-2026-09-30.md)、[QIANCHUAN-CRUD](docs/QIANCHUAN-CRUD.md)、[QIANCHUAN-TOOLS](docs/QIANCHUAN-TOOLS.md)。千川 46 条（27 读、19 写）；测试计划和两个独立基础定向包均已真实验收并清理。新增规则开放检查、对象搜索、运行记录；当前账号原生不再允许新建自动规则，写入口遵守该状态。首页与 Tools 的 CSRF 初始化不同，受保护写入需已加载的工具页。最终测试与其余缺口看最新接手和索引，不把历史数字当当前状态。前任 dirty 基线与其他模块在制文件保留。

项目首页是 [README.md](README.md)（一百来行：是什么、怎么开始、常用命令、写入的规则、真实验收到哪一步）；工具层契约、全部命令的示例与逐命令表见 [docs/REFERENCE.md](docs/REFERENCE.md)（2026-10-10 之前它是 README，下面更早的记录里说的「README」指的是它），传输选择与证据见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)，功能与进度见 [docs/FEATURE-MAP.md](docs/FEATURE-MAP.md)。

**换窗口接手先读 [docs/HANDOFF.md](docs/HANDOFF.md)**：当前提交、真实验收范围、页面与 HTTP 的支持范围和限制、待办、可并行的分包和必须遵守的约定。

功能范围总入口见 [docs/MODULE-MAP.md](docs/MODULE-MAP.md)。新增能力先归到稳定功能编号；每轮同步总图的主要缺口、FEATURE-MAP 的接口进度、VALIDATION 的实际证据。实现、业务验收、页面/HTTP 传输验收分开，不以空列表或旧目录数量代表模块完成。

## 约定

- 本项目与 `~/Desktop/campaign-engineering`（淘系）分开：不共用代码、不共用仓库，不从那边 import。可以参考那边的写法（`runWritePlan`、`outcome.js`、`paging.js`），移植时改写成本项目的模块。
- 默认请求在站点页面里发（`src/transport.mjs`，页面 SDK 补签名）。`--transport http`（`src/http-transport.mjs`，2026-09-29 用户授权）是显式选择、不隐式回退、不重试：会话来自会话文件（`dy session export` 经 CDP `Network.getCookies` 只取站点自己的 Cookie，文件 0600、在仓库外）或 `--session-from chrome`；仍不读 Chrome 的 Cookie 库，不扫别的浏览器配置、账号或项目的凭据，Cookie 值不上终端、不入库。命令要有 HTTP 形态，先在同账号同参数下与页面链路对账（`tools/compare-outputs.mjs`），需要页面签名的列入 `HTTP_UNSUPPORTED`；遇到验证码 / 限流墙（退出 76）或登录失效（77）停止对该平台的探测，不自动重试。
- 调用方负责业务决策；不加预算/ROI 阈值、白名单、重复确认。写入要 `--execute`；只发一次、不自动重试（基座强制，写模块的契约见 [docs/WRITE-PLAN.md 第四节](docs/WRITE-PLAN.md)）；写后读回再判定；退出 1 不等于可以重试。回执不可信时先独立读回，不按回执重发。
- 平台的登录、协议错误和应答如实返回。只有明确证据（登录页、平台原话）才判登录失效（77）。
- 真实写入先书面约定对象、允许的变化、预期读回与复原，再在范围内执行。改价、改库存、营销活动、招商邀约、达人联系方式（按次扣额度）逐项约定。
- 记录与提交里：计划/单元/商品等数字 ID 可以明文；账号标识、店铺名、商品标题、品牌与经营数字不入库。抓包原始文件放在仓库外 `~/Desktop/douyin-engineering-evidence/`。
- 工具打开的后台标签页留着复用；不导航、不关闭操作者自己开的标签页。
- 页面驱动（`capture --script`，分支 `driver-wiring`，已并入 main，[LOCAL-04](docs/MODULE-MAP.md)）只在工具自己用 `--url` 开的后台标签页里按脚本点击 / 输入，不在操作者的标签页里点、不导航、不关标签页；**每个脚本——步骤只看还是点——都要 `--block-writes` 与 `--out`、不能 `--keep-tab`**（驱动替页面自己弹出的每个原生对话框作答，页面随后做它自己要做的事，只有拦截拦得住），并且只在拦截已武装并确认（`[ARMED]` 之后、标签页不在登录页、没有未覆盖项——打开的 WebSocket 除外，`--script-despite-uncovered` 可放开；只在武装的那一刻检查一次）才运行；路径含 `logout` 的请求和对本次运行站点 `LOGOUT_PAGES` 页面的导航由拦截层拦下（只覆盖被暂停的请求类型，只认浏览器写出来的路径），驱动的结果与日志不含页面文字，被打断时先叫停驱动再拆拦截、钩子带钟（关标签页的命令约在 `bin/dy.mjs` 给的 4 秒里的第 2.7 秒发出，页面没离开就先关标签页）——**发出不等于关上**：忙着的渲染进程在关闭之后还活约半秒，这期间它发的既没被拦也没被看见，被告知去 `about:blank` 的标签页还留着；它防不住页面自己的脚本导航 / 下载 / 开窗口，也不是零写入的保证，没有在任何真实站点上跑过。
- 账号、会话、请求、写入和多窗口协作的完整约定汇总在 [docs/HANDOFF.md 第五节](docs/HANDOFF.md)。身份一条要单独记住：会话里保存的 `aavid` 只是声称，不拿刚读到的身份当期望，脱敏后的末三位不能证明两个 ID 相同。
- 回复用中文；代码、路径、提交信息保持原样。

## 最近开发（2026-09-29 12:16，收尾与交接；不含新功能）

- **总图纳入版本库**：`docs/MODULE-MAP.md`、`docs/sources/` 和三处入口段落（CLAUDE.md、README、FEATURE-MAP）原样提交（`f274d70`），不再当作「其他写入者的文件」排除。提交前核对过：代码里的 10 条具名命令与总图第九节、README 表、帮助文字一致；99 个编号行无重复，所有被引用的编号都有对应行；97 条相对链接都能解析；没有账号标识、凭据或个人信息。
- **修正过期表述**：身份验证之后仍写着「从未对平台运行」「82 个请求」的句子（README、ARCHITECTURE、总图）已改；总图页首写明当前代码基线；PROBE-PLAN 标明已执行完。
- **交接**：新增 [docs/HANDOFF.md](docs/HANDOFF.md)——提交链、已实现功能与真实验收范围、页面与 HTTP 的支持范围和限制、已完成 / 进行中 / 未开始、下一轮可并行的分包（编号、依赖、文件范围）和必须遵守的约定。
- **数**：没有改代码；离线测试 196 条全过；本轮平台请求 0，业务写 0；本轮提交后工作区是干净的。

## 2026-09-29 11:30，身份接口真实只读验证

- **验证**：`dy session identity` 对四个站点各用页面传输和 HTTP 传输问一次（共 8 个只读身份 GET，全 200，没有验证码 / 限流 / 登录失效；页面自行产生的 24 个请求由被动监听单独记录，不是本工具发的）。HTTP 只用现有会话文件（导出后 83 分钟），`DY_CDP_ENDPOINT` 指向关闭的端口（同一变量下 `dy doctor` 立刻 `CDP_UNREACHABLE`）；页面阶段复用现有标签页，不新开不刷新。
- **结果**：四个身份接口在没有页面签名的 HTTP 下都答，包括页面会给它加 `a_bogus` / `fp` / `verifyFp` 的三个（抖店、千川、百应）；罗盘页面本来就不签。页面与 HTTP 返回的完整 ID 逐字段相同——在内存里比较，只输出布尔值，末三位不当证据；泄漏扫描 0 处。没有给期望，所以八个应答都只是 `OBSERVED`（不拿刚读到的当期望），`MATCH` / `MISMATCH` 没有在真实平台上跑过。千川的 `aavid` 证据限制不变（请求带着声称，平台答「同一个」是回显）。**百应的签名强制是按接口的**：`getUser` 答，`getList` 仍拒（200、0 字节），`buyin promotions` 仍 `HTTP_UNSUPPORTED`。
- **记录里的更正**：旁听器把签名参数名的字段名写错了（`observed` 只表示请求被匹配到，不表示被签名），参数名改用被动监听器抓到的浏览器实际请求还原；代理对照实验只留半个观察，两条传输的出口网络路径是否相同未确认。见验证记录第十一节第 6 点。
- **代码改动很小**：`IDENTITY_SOURCES[*].http` 由 `unverified` 改为 `answered`，帮助文字和一条测试断言随之更新；196 条测试全过。平台请求自 HTTP 直连验证起累计 90（页面 36、HTTP 54），业务写 0。
- **后续方案（只写方案，未实现，待你定）**：先 B 后 A。B＝具名命令与 `api` 的 `--expect-shop-id|--expect-user-id|--expect-aavid` 前置核对（给了期望才核对，失败即关：`MISMATCH` 退 79、`UNVERIFIABLE` 退 1，业务请求都不发；千川建议 `--expect-aavid` 配 `--expect-shop-id`）；A＝`session export --record-identity`（导出时用页面问一次，存摘要和末三位，之后 `session identity` 多一个 `sinceExport`，只给连续性、不产生 `MATCH`）。详见 [IDENTITY-PLAN 第九节](docs/IDENTITY-PLAN.md)。

## 2026-09-29 10:50，HTTP 收尾：发送状态、令牌步骤、身份方案；全部离线

- **发送状态按事实判**：拿到 Response 就算请求已送达；之后响应体读不完（连接被断、读体超时、解码失败、超大小上限）是 `ANSWER_INCOMPLETE`（`sent: true`，`api` 报 `[OUTCOME_UNKNOWN]`），不再因「无 `cause` 的 TypeError / RangeError」误报 `NOT_SENT`。响应头一到就计数、写账本（体读坏了再追加 `event: body-incomplete` 说明行），中断也不丢。「未发出」只用于发送前的本地拒绝（`localRefusal` 和照 `fetch` 构造 `Request`）和连接没建成。墙（429、验证头）从状态和头判，体读坏了也停（76）；重定向不读体。不重试、不回退。
- **令牌步骤是另一个请求**：它把请求拦下时，结果是 `sent: false, stage: 'csrf-handshake'`，令牌请求自己的结果在 `handshake`，`httpStatus` 为 null，报错写明「请求本身没有发出」；令牌请求计入 `platformRequests` 并单计 `csrfHandshakes`。
- **身份**：`src/identity.mjs`、`dy session identity`、每次运行 `transport.identity: NOT_CHECKED`。会话来源 / 声称（保存的 `aavid`）/ 平台返回 / 用户期望分开，只有返回对照期望才叫核对过；`MISMATCH` 退出 **79**（77 只给登录没了的明确证据），`UNVERIFIABLE` 退出 1（不当通过）；停在登录失效 / 风控墙时已收集的报告照常输出，退出码取最紧急的（76 > 79 > 77 > 1）；千川的身份请求带着声称的 `aavid`，平台答「同一个」不算独立证据。方案与抓包证据（7 个店铺 ID 字段在四站同值）见 [docs/IDENTITY-PLAN.md](docs/IDENTITY-PLAN.md)。当时 **`session identity` 从未对平台运行**（11:15 已跑，见上一条）。
- **数**：离线测试 196 条；本轮平台请求 0。「HTTP 已对账」都是抽样，只指所列筛选、日期和页数，空列表、千川诊断标签缺失、百应不支持等限制照旧。详见 [验证记录第十节](docs/VALIDATION.md)。
- **下一步（需点头）**：约 8 个只读 GET 的身份接口探测（页面 4 个、HTTP 4 个）——已获批，11:15 执行，见上一条。

## 2026-09-29 10:10，HTTP 直连与会话

- **`--transport http`**：本地进程带会话 Cookie 直接请求平台，页面传输保留为默认。新增 `src/http-transport.mjs`、`cookies.mjs`、`session.mjs`、`session-chrome.mjs`、`transports.mjs`、`risk.mjs`、`ledger.mjs`，命令 `dy session export|status`，每个具名命令与 `api` 有 `--transport page|http`。会话文件默认 `~/.douyin-engineering/session.json`（0600，仓库外）；`--session-from chrome` 现取；`DY_TRANSPORT`（只改具名读命令的默认）、`DY_SESSION_FILE`、`DY_HTTP_MIN_INTERVAL_MS`、`DY_REQUEST_LOG`（逐请求账本）。退出码新增 **76**（验证 / 限流墙：停下，不重试）；77 仍只认登录页与平台原话，裸 401 / 403 是 `HTTP_STATUS`。
- **真实验证**（同账号同参数，页面与 HTTP 各取一次，`DY_CDP_ENDPOINT` 指向关闭的端口）：九条命令用会话文件独立跑通并逐项对账——抖店商品 3 × 50 共 150 行、罗盘 2026-09-28 整个应答、千川全域四视图 26 个计划等。**千川 `list-optional`（诊断标签）和百应 `getList` 强制页面签名**：无签名得 HTTP 200、0 字节，浏览器内无签名 XHR 同样；HTTP 下前者不发（结果 `optional` 写明），`buyin promotions` 列入 `HTTP_UNSUPPORTED`。乱码会话：抖店 10008 判 77，罗盘 `st 100704`、千川 HTTP 403 不判 77。逐命令表见 README「HTTP 直连」，过程见 [验证记录第九节](docs/VALIDATION.md)。
- **数**：离线测试 148 条；平台请求 82 次（页面 32、HTTP 50），业务写 0，会话有效时没有验证码 / 风控 / 登录失效。`code-review` 的 9 条发现已按证据处理（含上面被改的约定）。
- **未做**：页面出签名、本地发送的混合方式；HTTP 上的写请求；账号身份核对；自然过期会话的应答。见验证记录第九节第 12 项。

## 2026-09-28 17:50，只读收尾与第二批只读命令

- **应答契约**：列表命令不再把缺失或变形的列表当空列表，按各接口已观察到的结构检查，不符报 `SCHEMA_MISMATCH`（`src/read.mjs` 的 `rowsField`/`totalField`/`objectField`）；跨页重复 ID 判为不完整。
- **千川**：24 个计划是「推商品 › 商品自选 › 控成本投放」；旧的嵌套请求体是推直播间「播前」小组件的。`uni-campaigns` 改为按页面四个视图（商品自选/全店托管 × 控成本/放量）读，ID 与页面逐视图一致。启停开关是 `adOptType`（0 开 1 关），计划状态是 `adDeliveryType`/`adDeliveryName`，诊断 `roi2EffectiveDelivery` 来自 `list-optional`、按 ID 合并；「关/审核/冻结」无实例。页面把视图偏好存在 localStorage，切页签会改它（已恢复）。
- **罗盘**：`date_type=1` 忽略日期、总答今天——旧命令的历史日期是错的；改为今天 1、过去某天 2（与页面「近1天」应答完全相同）。单位：3 分、4 小数、5 计数、6 无值；较上周期是 `out_period_ratio`。
- **抖店**：商品 702/702、订单 278/278 完整分页，与计数接口一致。
- **第二批只读**：`fxg stock`、`qianchuan materials`、`qianchuan audience-packages`、`compass refund`，都与页面核对过。
- **写入**：一条没做；`capture --block` 的表述已更正（只限一个标签页、匹配请求、运行期间），新增 `notBlocked`。准备与读回方案见 [docs/WRITE-PLAN.md](docs/WRITE-PLAN.md)，其中按方法拦截的改法待确认。

离线测试 73 条。业务写 0；读请求 90 次。[验证记录第八节](docs/VALIDATION.md)。

## 2026-09-28 傍晚，第一批只读命令

`dy <站点> <命令>`：`qianchuan uni-campaigns|campaigns`、`compass core-index`、`fxg products|orders`、`buyin promotions`，请求照抄原生页面；共用 `src/read.mjs`（`readJson` 判登录/平台拒绝/非 JSON，`readList` 分页，北京时间日期）。真实跑通：千川全域 24 个计划、罗盘 16 个指标、抖店在售 702（与计数接口一致）、订单 278；千川标准推广与百应推广计划为空。订单号在 `shop_order_id`（`order_id` 是空串），首跑发现后已修。千川计划投放状态字段仍未找到；`list-optional` 的会话要用页面同形的扁平 `list-required` 才有效。离线测试 52 条。[验证记录第七节](docs/VALIDATION.md)。平台写 0。

## 2026-09-28 下午，登录后

四个后台登录后全部抓了一遍原生页面（抖店 10、罗盘 37、千川 17、百应 19 页），逐页只含名字的清单在 [docs/captures/](docs/captures/)，[功能地图](docs/FEATURE-MAP.md)已换成平台当前接口——阿明 2026-06 表里的接口多数已不在页面里出现。签名：抖店、罗盘、千川各测一个读接口不强制；**百应强制**（不带签名得 HTTP 200 空正文）。新增 `capture --url`（后台新开标签抓整页）、`capture --block`（拦截并让请求失败，用来学写请求而不写；拦截点在签名之后，已验证）、登出检测（`[LOGOUT_CALLED]`，退出 77）、`LOGOUT_PAGES`（**抖店「订单报备」页打开即登出**，本轮因此重新登录过一次）、凭据头值在记录前丢掉。汇总工具 `tools/summarize-captures.mjs`。离线测试 44 条通过。平台写 0。验证记录第四到六节。

下一步：按功能地图做只读具名命令（千川计划列表、罗盘核心指标、抖店商品与订单列表、百应推广计划），写接口先用 `capture --block` 抓请求格式，再约定对象做真实写入。

## 项目建立（2026-09-28 上午）

项目建立。传输层（CDP、页面内 XHR、网络事件记签名参数名与网络失败原因）、`sites`/`doctor`/`api`/`sign-check`/`capture` 五条通用命令、应答信封、判定词、分页、接口目录抽取（519 个接口）。离线测试 37 条通过。真实只在公开页面上验证过（[验证记录第二、三节](docs/VALIDATION.md)，平台写 0）：页面内请求被页面 SDK 补上 `a_bogus`、`verifyFp`、`fp`，iframe 原生 XHR 不会；`sso_mode` 不校验签名；自动开后台标签页、抓包可用；一处登录页误判已修；好货页面跨源请求 `ec.snssdk.com` 被 CORS 拦下，待做好货时解决。各后台还没登录，具名命令未开始；下一步按 [docs/PROBE-PLAN.md](docs/PROBE-PLAN.md) 抓包与测签名，千川优先。

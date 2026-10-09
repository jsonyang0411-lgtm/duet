# 证据战役：抓页面自己的写请求的计划

> **2026-10-01，Claude 写；代码基线 `c4c0015`（main）。这是计划，不是授权，也不是结果：本文件里的一切都没有执行。** 写这份计划时没有连接过任何 Chrome / CDP 端点，没有读会话文件、Cookie 或原始抓包，没有对任何平台发过请求（平台请求 0，业务写 0）。工具的事实来自代码与 `dy capture --help`；各模块的事实来自五位分析者按模块交来的结果（他们读了各包的交接、代码和文档，同样没有连接浏览器、没有读原始抓包）。**每一项都要你说「做某某项」才做**：真实抓包是对真实平台的操作，范围与要求见第三节的分级。**2026-10-02，`driver-wiring`（页面驱动接进 `capture`：`capture --script`）并入 main 之后**：凡是写驱动尚未接线的陈述，都已按并入后的 `capture --help` 改过；计划本身——条目、级别、顺序、第八节待你决定的事——没有变，仍然没有任何一步被执行，拦截与驱动仍没有在任何真实站点上跑过。**2026-10-08，分支 `w0-tools`（从 main `cd95d14` 起，本地）：第七节阶段 0 的 W0-1 最小版（`tools/capture-names.mjs`）与 W0-2（`tools/with-identity.mjs`）做完了，两位评审者对做完的版本提了 17 条发现，已处理**（[VALIDATION 第二十六节](VALIDATION.md)第 8 点）——只加新文件与离线测试；两个都没有在真实的抓包文件、身份基线文件上运行过，也没有有意地对真实平台用过（构建时测试里的一个错误让真实的 `dy session identity` 在默认端点上跑了三次，只读，见同一节第 7 点；总图 [LOCAL-05](MODULE-MAP.md)、[LOCAL-06](MODULE-MAP.md)）；W0-1 的其余部分（含第二节 20 的比较器、读 `raw` 与读 `driver` 块）与 W0-6 没做；计划本身——条目、级别、顺序、第八节待你决定的事——没有变，仍然没有任何一步被执行。
>
> **怎么读**：要你拍板的事在第八节；全部 80 个条目在第四节各模块的「一览」表里（先看级别与对象两列）；第一次怎么做在第五节；每个窗口的记录里必须带的声明在第六节；顺序与依赖在第七节。条目里写的「预期请求」都来自页面前端代码或交接（B 级），**没有一条是已经证明的线上形状**；写成「预期」「按代码」的都是读法，不是观察。
>
> **名词**：*窗口*＝一次 `dy capture` 运行。*武装*＝`--block-writes` 开始拦截（stderr 上的 `[ARMED]` 那一行）。*路径网*＝`--block <文本>`（从第一秒起、按 URL 子串拦、任何方法）；*整页网*＝`--block-writes`（武装之后拦这个标签页的全部非 GET）。*人手版*＝操作者在工具开的标签页里自己点；*脚本版*＝用 `capture --script`（页面驱动已接进 `capture`，第一节 3）。*操作者*＝在 Chrome-Debug 里自己用这几个后台的人（运营者），可以就是你。证据等级沿用 [MODULE-MAP 第十二节](MODULE-MAP.md)：A＝线上见过（捕获的原生页面请求，或命令自己对真实发出的请求的记录，已遮），B＝页面自己的前端调用代码，C＝包装器或历史线索。

**摘要（一屏）**

- **做什么**：用 `dy capture` 在工具自己开的后台标签页里抓页面自己的写请求（拦下、不到平台），与命令预览逐项对照，把写命令的请求证据从 B 升到 A。只升「请求」；应答与效果仍要真实执行。
- **范围**：107 条写命令里，65 条有抓包条目（共 80 个条目：20 个 R0、25 个 R1、35 个 R2），5 条千川写命令已有命令自己的真实记录、不再抓，37 条不抓（R3 或没有对象，理由逐条列在各模块）。
- **最大的未知**：拦截（`--block-writes`）只在无头 Chrome 154、本机 http 回环上量过，页面驱动只在本机无头 Chrome 的本地页面上测过，**两个都没在任何真实站点上跑过**，驱动接进 `capture`（`capture --script`，分支 `driver-wiring`，已并入 main）之后也没有。所以每个站点的第一个窗口是对工具的校准，不是抓写。
- **建议的起步**：run 0＝千川定向包管理页的空闲窗口（不点、不建对象，第五节）→ 其余三个千川工具页与各站点的空闲窗口 → 第一个写学习 QT-E03（标签创建，写被拦下、无对象）→ 罗盘 → 抖店 → 千川·计划 → 百应（第七节）。
- **要你拍板的**：第八节共 15 项，最关键的六项是：从哪开始（1）、在哪个 Chrome 里跑（3）、第一批 R1 清单（4）、对象的名字（5）、你点名的真实对象（6）、谁在场（9）。
- **状态**：没有任何一项已执行；平台请求 0，业务写 0。

**目录**：一 目的与现状；二 作战规则；三 风险分级；四 逐模块清单（4.1 千川·计划 QP、4.2 千川·素材 / 定向包 / 报表 / 规则 QT、4.3 抖店 FX、4.4 百应 BY、4.5 罗盘 CP）；五 第一次真实抓包的协议（run 0）；六 覆盖声明模板；七 顺序与依赖；八 待你决定。

## 一、目的与现状

### 1. 目的

真实执行过的写命令只有千川的 27 条（写本计划时是 21 条，其后 2026-10-09 又加五条，同日傍晚再加 `plan-create-batch`，[HANDOFF 第一节](HANDOFF.md)、[VALIDATION 第三十五节](VALIDATION.md)、[第三十八节](VALIDATION.md)），对象都是工具自己新建、已清理。现在 119 条写命令里其余 92 条（千川 17、抖店 24、百应 44、罗盘 7；写本计划时是 107 条里的 86 条）没有发出过一个真实写请求，它们的请求只来自页面自己的前端代码（B 级，个别是 C 级），线上没见过。证据战役要做的是：用 `dy capture` 在工具自己开的后台标签页里，让页面自己的写控件发出写请求，在它离开浏览器之前截下、完整记录、让它失败；再把记录与命令预览（不带 `--execute`，打印它将发的请求）逐项对照——方法、路径、查询键、体的键与键序与类型、Content-Type、请求头名。一致，这个请求的证据从 B 升到 A（只限请求）；不一致，就在第一次真实写入之前发现并改命令。

千川已经真实执行过的命令平台受理过，抓页面自己的请求只补「命令发的与页面发的一致」，价值小；其中不少命令的请求形状没有存档（第一批的脚本只存每步摘要，第二批最早的几次运行也还没存整条应答，整条应答自 `e749c45` 起才存）。你不愿冒险时，可以用「下一次真实验收里带整条应答存档」代替它们（见 QP-E15 的排位）。

| 模块（条目前缀） | 写命令 | 有抓包条目的 | 已有命令自己的真实记录、不再抓 | 不抓（R3 或无对象） | 条目数 |
|---|---|---|---|---|---|
| 千川·计划（QP） | 11 | 9 | 0 | 2 | 15 |
| 千川·素材 / 定向包 / 报表 / 规则（QT） | 25 | 9 | 5 | 11 | 10 |
| 抖店（FX） | 21 | 21 | 0 | 0 | 22 |
| 百应（BY） | 43 | 20 | 0 | 23 | 22 |
| 罗盘（CP） | 7 | 6 | 0 | 1 | 11 |
| 合计 | 107 | 65 | 5 | 37 | 80 |

80 个条目里 20 个是 R0（只看、只读命令、只打开再取消），25 个是 R1，35 个是 R2；R3 不抓，理由在各模块的「不抓」表。有抓包条目的命令数里包括只在条件满足时才做的（抖店的草稿、回收站、待审核版本，百应的未推广商品，千川直播与放量创建）；条件不满足就顺延或作废。条目前缀：两位分析者都把千川叫 `QC-E`，合并时拆成 QP 与 QT，以免撞号；这些条目号只在本文件里用，不是 MODULE-MAP 的稳定编号（稳定编号如 QC-05，写在每个条目的「命令 · 编号」里）。

### 2. 抓包能得到什么，得不到什么

| 能得到（请求这一半，B→A） | 得不到 |
|---|---|
| 页面自己的写请求：方法、路径、查询键（含页面 SDK 补的 `a_bogus` / `verifyFp` / `fp` 的名字，`__token` / `_lid` 在不在、放在哪） | **应答**：被拦下的请求没有到达平台，没有应答；应答形状、成功与失败原话、副作用、配额消耗，只来自真实执行时命令自己的请求与应答记录（要整条存档） |
| 体的键、键序、取值类型（文本还是数字）、编码（JSON、表单、multipart 的字段名）、Content-Type | 平台接受不接受这个请求，要不要某个头或令牌；页面传输总是让页面 SDK 补签名，抓包也证明不了平台强不强制签名 |
| 请求头的名字（凭据类头的值在记录前丢掉、名字留着；`qc-auth`、`qc-sid` 一类不在凭据名单里的头值会留在文件里） | 要真实写之后才出现的读回形状：待生效标记、行上的 `tags` 多久出现、列表滞后 |
| 点击前后页面自己发的读与前置步骤（预检、名称校验、保存草稿…）；页面守卫（没改动时不发）；确认框原话；控件在什么状态下可点 | multipart 的文件字节（Chrome 不交出，记为 `postDataMissing`） |
| 页面自己的非 GET 噪声清单（埋点、`select_sso`…），以后读 `notBlocked` 时用来扣除 | 用 GET 做的写：`--block-writes` 拦不住，只能按路径名拦；页面没发请求的原因（灰置、权限）要人读页面提示 |

所以抓包把「请求」从 B 升到 A，不把任何命令的「效果」升级：MODULE-MAP 第九、十二节「请求证据」一栏可以改，③ ④（真实执行授权、真实执行并读回）不变。

### 3. 工具现状

| 工具 | 现在能做什么 | 做不到、没验证过什么 |
|---|---|---|
| `dy capture --site <站点> --url <页面> --block <文本>`（路径网，`--out` 必填） | 在工具自己开的后台标签页里，从第一秒起拦截 URL 含该文本的请求：离开浏览器前截下、完整记录（`blockedRaw`）、让它失败（表单提交答 204，页面不动）；凭据类的查询参数与头的值在记录前丢掉；`--url` 的运行结束时先关掉页面的脚本、带着拦截让页面走到 about:blank、再关标签页；用 GET 做的写，只有它拦得住（按名字） | 只拦匹配的请求、这一个标签页、命令运行期间：猜错路径就漏；窗口之外页面可能重发；`/ad/ecom/marketing/api/` 一族的写要先过 HEAD 防伪握手，握手与写同址，按名字拦会先拦下 HEAD、POST 不出现；旧版本 2026-09-28 在罗盘首页的真实标签页上用过，现在的版本（表单提交答 204、凭据值丢弃、退出码）没在真实平台上跑过 |
| `--block-writes --arm-after <秒>`（整页网，`--out` 必填） | 从 `[ARMED]` 起，这个标签页及其同站框架、专用 worker、自动附着的他站 iframe 的非 GET 请求（XHR、fetch、sendBeacon、`<a ping>`、CSP 报告、表单提交）一律截下记录失败，GET / HEAD / OPTIONS 放行；武装期间页面的请求绕过 service worker；拦不到的会点名（`[UNCOVERED]`、`blockWrites.uncovered`），不完整时 `blockWrites.complete: false`、`[NOT_COMPLETE]` | **不是零写入保证**：武装之前与窗口之后发的、共享 worker 与 service worker 自己发的、它打开的窗口、别的标签页、他站 iframe 被移除前最后发的、超大请求体（约 110 MiB 文本起）、`fetchLater()`、GET 形状的写，拦不住；WebSocket 消息只计数（`websocketFrames`），不影响退出码；武装之后 POST 形状的读（列表、搜索、预检）也失败；`complete: true` 只表示没发现这些，退出码 0 也不是保证。**只在无头 Chrome 154、本机 http 回环上量过**（`tools/capture-e2e.mjs`，87 行）；有头的 Chrome-Debug、https、HTTP/2、真实平台都没量过 |
| `dy doctor --site <站点>` | 看调试 Chrome，以及每个站点**第一个就绪标签页**的路径与登录状态（在那个标签页里做一次只读的页面内探测）；不开标签、不发平台请求 | 不数标签页、不列同站别的标签页；不证明会话可用 |
| `dy session identity --site <站点>`（`DY_EXPECT_SHOP_ID`、`DY_EXPECT_AAVID`） | 每个站点一个只读 GET，对照期望：`MATCH`，或 `MISMATCH`（退出 79） | **`capture` 自己不核对身份**（它只记页面以谁的登录在发请求）；期望只能来自仓库外有出处的基线文件，不来自当前应答 |
| 页面驱动 `src/page-driver.mjs`（`fe265fc` 并入 main）、接线 `src/capture-script.mjs`（`driver-wiring`，已并入 main）、`tools/driver-check.mjs` | 一个标签页里、限定在某一行或弹窗内的脚本化点击、悬停、勾选、输入、按键、滚动、等待与 `survey`（只描述结构）；`driver-check` 离线检查脚本（是否合法、是否动手、总时限是否放得进窗口）；动手的步骤（`click`、`hover`、`check`、`type`、`press`、`scroll`）必须在 `--block-writes` 之下；`capture --script` 对**每个**脚本——步骤只看的（`wait`、`waitFor`、`waitIdle`、`count`、`exists`、`survey`）也一样——都要 `--block-writes` 与 `--out`、不带 `--keep-tab`（驱动对页面自己弹出的每个原生对话框作答，页面随后做它自己要做的事，只有拦截拦得住） | **已接进 `capture`**（`capture --script`，分支 `driver-wiring`，已并入 main；第一节 3 的接线段），**没在任何真实站点上跑过**（只在本机无头 Chrome 的本地页面上测过，`tools/driver-e2e.mjs`）；点不到 iframe 里的控件，读不了闭合 shadow root，原生 select 与颜色框、文件选择器、拖拽一概拒绝，`type` 不产生键盘事件（用 `Input.insertText`），页面自己的脚本导航、开窗口、下载只能事后停；`survey` 默认只说页面的通用词，`reveal: true` 才说页面自己的词（结果只给操作者看；但 `capture --script` 拒绝带 `reveal` 的 survey，见下面「接线」） |
| `tools/summarize-captures.mjs` | 把 `--with-values` 记录的 `raw` 汇成只含名字的页面清单 | 它吃的不是 `--block` / `--block-writes` 的 `blockedRaw`，没有核对过能不能直接读；读 `blockedRaw` 与 `blockWrites` 的是下面的 `tools/capture-names.mjs` |
| `tools/capture-names.mjs`（W0-1 的最小版，分支 `w0-tools`；总图 [LOCAL-05](MODULE-MAP.md)） | `node tools/capture-names.mjs <结果文件>`：读一个 `--block-writes` 运行的结果文件，只印名字与形状（第二节 9、第五节 0.1「读名字清单」）。`blockWrites` 的 `beforeArming` / `uncovered` / `escaped` / `afterWindow` 与 `notBlocked`：方法、主机、路径、个数、类型、来源、查询与体的键名；`blockedRaw` 按（方法，路径）归并：个数、类型、原因、是否已应答、离开页面时发出的、上下文种类、命中的 `--block` 文本、查询键（按顺序）与每个值的**类型**、体的形状（json 的键序与类型，表单与 multipart 的字段名与值的类型，文本与二进制的大小）、头名；`blockWrites` 其余字段的摘要；最后两行是一行摘要（决定停不停的几个数）与一句固定的说明（`complete yes` 与空清单不说明没有东西到达平台）。名字经遮蔽才印（6 位以上数字串；合计 8 位以上数字；含数字的 16 位以上的词，除非它长得像只有一两位数字、有大写字母的驼峰标识符；12 位以上的十六进制词；被 `-` 或 `_` 切开的这类词；窄字母表之外或超过 48 个字符的名字），**值从不印**。拒绝（退出 3）：仓库内或任何 git 工作树内的路径（按文件系统的设备与 inode 认，不按路径的拼法）、符号链接、非普通文件、组 / 其他可访问的文件（打开前后各查一次）、空文件、超过 32 MiB、不是 JSON、不是 `--block-writes` 运行的结果（说缺哪个字段） | **从未读过一个真实的结果文件**（只读过测试编造的、每个槽里都放了金丝雀的文件）；**没有比较器**（第二节 20）；**不读 `raw`**（`--with-values` 的页面读与应答）**也不读 `driver` 块**（`--script` 运行的记录，第五节 0.3 要读的就是它）；只有普通字母的名字（到 48 个字符）照原样印出，含数字的名字里短于 16 个字符的、以及长得像驼峰标识符的也是（名字是页面代码起的，这个工具不判断名字里有没有秘密）；遮蔽是启发式的：种子固定的随机令牌里，24 位的 base62 有 1.6%、base64url 有 2.0% 照原样印出，32 位的 0.3% 与 0.5%（[VALIDATION 第二十六节](VALIDATION.md)第 2 点 R3） |
| `tools/with-identity.mjs`（W0-2，分支 `w0-tools`；总图 [LOCAL-06](MODULE-MAP.md)） | `node tools/with-identity.mjs --baseline <基线文件> --site <站点> -- <dy 的参数>`：读身份基线文件（仓库外、0600、数字的 `shopId` 与 `aavid`，两个字段每个站点都要，格式同验收脚本的 `--identity-from`），把值只放进子进程 `dy` 的环境（`DY_EXPECT_SHOP_ID` 每个站点，`DY_EXPECT_AAVID` 只千川）：不进它的 argv、不进文件、不进工具自己的输出；子进程的 stdout / stderr 过一个擦除器（字面出现的两个值换成 `<redacted>`，跨两次读取的边界也擦）；退出码是子进程的；四个中断信号只转发一次；stdout 或 stderr 的读者走了（`| head`）时，子进程的输出被丢掉但仍被读完，不卡住；自己的环境里已设 `DY_EXPECT_*`、或 `dy` 的参数里有 `--expect-*`、或基线文件不合格就拒绝（退出 65，只说文件或字段，不说值、长度）。`dy` 对自己发请求的命令做身份核对：具名命令、`api --execute`、`sign-check --execute` 先问一次平台，所以经它比不经它多一个只读 GET；`session identity` 本身就是那个问题，对照基线，不多；对 `capture`、`doctor`、`sites`、`session export`、`session status` 它照常起子进程，只在 stderr 上说一句基线对它不适用 | **从未对真实的基线文件运行过，也没有有意地对真实的 `dy` 运行过**（测试里的子进程是桩；构建时测试里的一个错误让真实的 `dy session identity` 在默认端点上跑了三次，只读，[VALIDATION 第二十六节](VALIDATION.md)第 7 点）；擦除器只认字面文本，不看数字的边界（6 位的店铺号也会从更长的数里被擦出一段，被擦的裸 JSON 数字不再是合法 JSON）；stdout 与 stderr 分开拷贝，两者之间的先后不保留；进程的环境同一个用户读得到（`ps` 的环境选项）；自己的退出码 64 / 65 / 70（`dy` 不用这三个） |

**接线**：页面驱动已接进 `capture`（`capture --script`，分支 `driver-wiring`，已并入 main）。写本文时 main 的 `dy capture --help` 里还没有 `--script`，并入之后有了；并入改了 `src/commands/capture.mjs` 与 `capture --help`，第五节 0.0 第 2 步的基线按现在的提交重对，本文对 `--script` 的描述以现在的 `capture --help` 为准。要求（读自 `capture --help` 与 `src/capture-script.mjs`；经独立审查与核对，细节在 [VALIDATION 第二十四节](VALIDATION.md)；**没有在任何真实站点上跑过**）：`--script <文件>` 只与 `--url` 并用、开始前整份解析；**每个脚本——步骤只看的也一样——都要 `--block-writes` 与 `--out`，不带 `--keep-tab`**（驱动对页面自己弹出的每个原生对话框作答，页面随后做它自己要做的事，「否」那一支里的写、`alert()` 之后的写只有拦截拦得住；`--out` 也不能是脚本文件本身）；脚本的总时限加 2 秒尾巴要放得进武装后剩下的窗口；只在 `[ARMED]` 之后、拦截已武装并确认、标签页不在登录页、`uncovered` 里除打开的 WebSocket 外没有别的时才运行，这些条件只在武装的那一刻检查一次，否则说 `[SCRIPT_NOT_RUN]`（运行按没有脚本的 capture 结束，退出码不变，看结果里的 `driver.ran`；`--script-despite-uncovered` 只放开未覆盖项）；**拒绝带 `reveal: true` 的 `survey`**（`capture` 打印与记录的东西从不带页面文字），所以下文各卡片的脚本都不带 `reveal`（通用词表已含新增 / 添加 / 编辑 / 删除 / 确定 / 取消等；要页面自己的词由操作者肉眼读）；脚本期间任何方法的、路径含 `logout` 的请求与对本次运行站点的 `LOGOUT_PAGES` 页面的导航被拦截层失败（只覆盖被暂停的请求类型）；先让驱动停、再拆拦截；结果里有 `driver` 块，驱动没成功退出 1；Ctrl-C 的钩子带钟（关标签页的命令在 `bin/dy.mjs` 给的 4 秒里的约 2.7 秒发出；**发出不等于关上**：忙着的渲染进程在关闭之后还活约半秒，这期间它发的既没被拦也没被看见）。**驱动没有在任何真实站点上跑过**：第一次对真实站点用它之前，先照第五节 0.3 只看、再 0.4 无害点击，而且要你点头（第八节 10）；写本文时所有写着「需要驱动」的条目只有人手版，现在脚本版可以做；人手版仍然是操作者在工具开的标签页里点，要把标签页切到前台（后台标签页的定时器被节流）。

### 4. 线上已经证明什么，没证明什么

| 范围 | 线上见过什么 | 一个也没见过 |
|---|---|---|
| 底座（四个站点） | 2026-09-28 四个后台共 83 页的被动抓包（抖店 10、罗盘 37、千川 17、百应 19，只含名字，见 [captures/](captures/qianchuan-2026-09-28.md)）；旧版 `--block` 在罗盘首页的真实标签页上拦下过 2 个读请求，拦截点在页面签名之后，窗口内另有 28 个非 GET 没被拦（埋点、SDK、配置、`select_sso`）；页面 SDK 给页面内请求补 `a_bogus`、`verifyFp`、`fp`；千川两批真实执行证明了写入底座的整套流程在真实平台上能跑（预览、身份 `MATCH`、单发、独立读回）、multipart 文件体经页面传输、素材库列表滞后 | `--block-writes` 在任何有头 Chrome、https 页面、真实平台上；页面驱动在任何真站点上；验证墙（76）真实平台从没答过 |
| 千川·计划（QP） | 页面加载时的非 GET 的名字（2026-09-28，只有名字）：`/uni-prom` 自己 10 个加外壳 8 个，创建页自己的接口全是 GET；写命令依赖的读（`ad-detail-plus`、`list-required`、`get-uni-prom-has-pc-delivery`、`user/info`、`get-whitelist`、`get-aweme-list-v2`、`get-option`、`get-config-v2`、`get-account-risk-defense`、`IsAdvHitGrandPromotion`、`enable-nobid-aigc`）已抓过并经命令回放；同应用页面 POST 的头名（`X-CSRFToken`、`qc-date`、`qc-key`、`qc-auth`、`Content-Type`），`qc-auth` 算法对同应用已签名 POST 重算 26 / 28 吻合（来自分析者读到的交接 w3-qc-plan，VALIDATION 没有这条记录，不算仓库里复核过的事实）；真实执行（平台受理、独立读回）：`plan-create-uni-product`（4 次成功创建，另有 1 次被平台以 `status_code` 3001 拒绝：商品在所选抖音号下已有互斥全域投放）、`plan-switch`（单条暂停、批量暂停 2 条、单条启动且预检通过）、`plan-budget`（单条、批量 2 条，一次最小改幅的拒绝读回未变）、`plan-roi`（单条）、`plan-rename`（单条）、`plan-delete`（单条、批量 2 条）、`plan-edit-schedule`（单条结束日）、`plan-edit-aigc`（一次，VERIFIED_SUCCESS） | 页面自己的任何一个写请求（头也没见过）；这些命令的请求形状没有存档（只有「受理」，MODULE-MAP 第十二节仍写 B，`plan-rename` 写 C）；本模块 plan-* 写应答的形状一个都没存档；`plan-create-uni-live` 从没执行；按源码读，工具的写没带 `X-CSRFToken` 与 `qc-sid`、平台照样受理——那是「没带也成功」，不是「页面就是这样」 |
| 千川·素材 / 定向包 / 报表 / 规则（QT） | 命令自己的记录（A，已遮）：`upload-image-by-mode`（multipart）与 `bind-image-to-owner`、`update-image-info`（改名、加标签）、标签的创建与删除、图文 `bind-carousel-to-owners` 与 `delete-image-aggregate`、图片删除（`GET unbind-image`，应答以广告主 ID 为键）、导出任务提交（`statQuery`，只有一个组合）与删除（`GET task/download/update`）、`POST /ad/ecom/marketing/api/v1/audience/del`；基础定向包的创建与更新（Codex 的抓包与命令请求逐字对过，抓包是否页面原生没有写明）；页面的读（2026-09-28 名字级） | 页面原生的这些写请求一个也没抓到（定向包删除的第一次原生抓包只录到防伪 HEAD、脚本异常退出，不能据此宣称零写）；`failUris` 非空的形状；标签挂在素材上时删除的效果；复杂定向字段；`audience-package-copy` 被拒的原话；视频与图文的写、图片去标签；`report-download-regenerate` 从没执行 |
| 抖店（FX） | 2026-09-28 的页面读请求与外壳请求（只有名字）；库存页三个 JSON POST 读（`/stock/manage/list`、`/stock/manage/sku_stock_diagnose`、`/stock/manage/spot_top_banner`）的体键与公共字段，是 ffa-order 请求类仅有的线上形状；`HEAD /getSecsdkCsrfToken` 与页面 SDK 的签名参数；只读命令的真实运行（`products`、`orders`、`stock` 完整分页并与计数接口一致；第一波 17 条读页面与 HTTP 各抽样 1 次，结构级；身份 `shopInfo`） | **抖店写请求一个也没见过，抖店表单编码的 POST 也没见过**；写命令读回用的过滤器（`product_id_name_list`、`order_id`、`product_id[]`、`tab=deleted`）；第二波读命令（`order-remarks`、`product-status`、`product-recycle-bin`、`sku-list`、`stock-alarms` 等）没对真实平台跑过 |
| 百应（BY） | 2026-09-28 的 19 页被动抓包（只有名字）；写命令读回要用的列表读见过（已推广商品列表、达人库、`conf/auto/get`、`conf/gray_scale`、`tag/query`，多数是空结果）；预先拦截的三个路径（`contact/contact_info` 按次扣额度、`kolSquare/invite/shopApply`、`bidding/event/promotion/apply`）在 18 页里自动调用 0 次、也没有登出；读命令抽样（页面 13 / 13、HTTP 8 / 13）；身份 `/index/getUser` | 43 条写请求一个也没见过；工具的页面传输从没对百应发过 POST；百应签名按接口强制，写请求的防伪令牌与头没写过也没抓过；验证头（`x-buyin-sec-verify-code` 一类）真实平台从没答过 |
| 罗盘（CP） | 页面 37 页被动抓包；读：`product_list`（`key_word` 为空）、`get_abnormal_threshold`、`index_config`（22 份、18 个场景）、`module_list`（场景 `pc_homepage_card_v3`）、竞争管理的读（竞对名单是空的）、店铺榜与商品榜的读；身份 `get_account_info`（`OBSERVED`） | 罗盘写请求线上 0 个，业务写 0；`/shop/personal/race-shop-management` 与 `/shop/crowd-management` 从没被工具打开过；`is_tracked_value` 取 `'1'` 的形状、按商品 ID 搜索、竞对的非空行、竞争对比开关的当前取值（没有记录） |

### 5. 没验证过的事（战役的前提）

1. `--block-writes` 在有头的 Chrome-Debug、https、HTTP/2、真实平台上的行为。
2. 页面驱动在任何真实站点上的行为：真后台的弹层、下拉、气泡确认的类名，有没有 `role=dialog`，表格行文字里有没有计划 / 商品 / 订单 ID，跨源 iframe 与闭合 shadow root，隐藏标签页里焦点模拟的表现。
3. 目标页面有没有常开的 worker、WebSocket、`fetchLater()`，也就是 `complete` 能不能为 true：抖店、罗盘、百应的外壳会取 IM / Frontier 连接信息，千川页面带 copilot 一族，都没在真页面上看过。
4. **[ARMED] 之前页面有没有别的写路径**（自动保存草稿一类）：两段式（第二节 12）的前提，没有证据也没有反证。
5. 从没被工具打开过的页面：千川的标签管理、图文库、下载任务、视频库路由；抖店的商品发布页 `/ffa/g/create`（含复制入口 `copyid`、编辑入口 `product_id`；2026-09-28 的抓包里没有它）、素材中心、草稿箱页；罗盘的竞店管理页、人群管理页；百应的未推广商品页签、全店定向合作页签、创建页。加载时发什么、会不会落到登录页或登出都未知（抖店「订单报备」有打开即登出的先例）。
6. 页面前端代码读自 2026-09-28 至 09-30 的构建，页面可能已更新；捕获本身检验这一点（按钮文字、请求路径、字段）。
7. `blockedRaw` 的文件能不能被现有汇总工具直接读：没核对。
8. 对象不是工具新建的条目：窗口前的现状就是复原目标，所以窗口前必须先读下来（第二节 6）。

## 二、作战规则（每个窗口都适用）

**A. 范围与对象**

1. **只在工具自己用 `--url` 开的后台标签页里抓。** 不导航、不点击、不关闭操作者自己的标签页，也不对它挂 `dy capture`（即不用不带 `--url` 的 `capture`）；只读命令（`doctor`、`session identity`、读回）按底座惯例借用第一个就绪标签页做页面内的只读探测，那可能就是操作者的标签页；带拦截的运行不用 `--keep-tab`（页面若重发失败的保存，会在窗口之后到达平台）。唯一的例外是不带拦截的普通 `capture --keep-tab`，只为工具域的复原写准备原生 Tools 页（[HANDOFF 第五节 4](HANDOFF.md)），不属于任何条目的抓包。
2. **一次一个窗口，串行，由主 agent 启动并收尾核对（需要人手点的窗口同样要有人在电脑前，我只负责启动与收尾核对），窗口之间隔几分钟，不并行。窗口期间不在任何标签页里跑别的 `dy` 命令**（读命令也不行）：页面传输挑第一个就绪的该站点标签页，刚开的工具标签排最前，别的命令的请求会被整页网拦下（写会被判成没发出或结果未知）或混进记录。同一个标签页上第二个拦截的 `capture` 会被拒绝（每标签页一个锁）。
3. **操作者在窗口期间不在别的标签页里动同一个后台。** `--url` 开的窗口里，`[TAB]` 那一行只说附着的是哪个标签页，不带别的标签页数（`--url` 开标签页的那条路不数同站别的标签页）；别的同站标签页由武装时、`[ARMED]` 之前的 `[UNCOVERED] … other tab of the site <路径> (target …)` 逐个点名：它们不在拦截里。想让 `complete` 有机会为 true，请操作者关掉自己的同站标签页（工具不替你关）。窗口前后的读命令若找不到该站点的标签页，会自己在站点首页开一个后台标签页并留着（带 `--no-open` 则找不到就停）：留下的那个在下一个窗口里同样是「别的标签页」。
4. **对象只有两种**：工具自己新建的（名称带「DY验收」，标签 `dy-` 开头），和你点名的（ID 放仓库外的文件里，不进记录）。名称带「测试」不等于授权。**真实写入——建一次性对象、清理、复原——每次另行书面约定对象、允许的变化、预期读回与复原，本计划不授权任何一个写**；做法照第二批验收脚本（脚本即计划，续跑默认不新建对象）；本计划没有这样的脚本，W0-6 就是它（第七节阶段 0），它存在之前，要先建对象的条目不排期。

**B. 开跑前（工具自己的平台请求都是只读：身份的 GET 与窗口前读数的 GET，没有写）**

5. `git status`、`git log --oneline -n 3`；读本条目与本模块备注；`dy doctor --site <站点>` 只报第一个就绪标签页的路径与登录状态，不数标签页；同站别的标签页数以窗口里武装时的 `[UNCOVERED] … other tab of the site` 为准，窗口前由操作者在 Chrome-Debug 里自己数；`dy session identity --site <站点>`，期望（`DY_EXPECT_SHOP_ID`，千川再加 `DY_EXPECT_AAVID`）来自仓库外 0600 的身份基线文件、值只放进子进程环境（`dy` 本身没有读基线文件的选项，`--identity-from` 只在验收脚本里；用 `tools/with-identity.mjs`（W0-2），做法见第五节 0.0 第 5 步）、不进终端与记录，要 `MATCH`，否则不开始。
6. **窗口前先读下对象的现状**，存证据目录：对象是工具新建的就读它（名称、预算、状态…），不是工具新建的，现状就是漏出时的复原目标。
7. 脚本（`capture --script`）发车前过 `node tools/driver-check.mjs <脚本> --window-seconds <武装后剩下的秒数，即 --seconds 减 --arm-after>`；点击步骤的标签先由 `survey` 给出，不凭页面代码里读到的猜测写。
8. 证据目录：`~/Desktop/douyin-engineering-evidence/evidence-campaign-<日期>/`（新目录，0700）；`--out` 指进去；不指向仓库内（`capture` 会警告）。
9. **一个只印结构的读取器要先存在并经离线测试**（W0-1）：读 `blockedRaw`、`blockWrites`、`notBlocked`，只印方法、路径（无查询串）、键名与顺序、类型、个数与布尔。**最小版已做**（`tools/capture-names.mjs`：读一个 `--block-writes` 运行的结果文件，印 `blockWrites` 里各清单的名字与形状、`blockedRaw` 的结构与摘要；经离线测试，没有读过真实文件，[VALIDATION 第二十六节](VALIDATION.md)），所以「在它存在之前不跑任何会产生 `blockedRaw` 的写捕获（R1 以上）」这一条，读取器这一项上满足了；带 `--with-values` 的窗口不满足——最小版不读 `raw`（页面的读与应答）和 `driver` 块，那些窗口的文件含应答，仍要 W0-1 的其余部分，或先核对 `tools/summarize-captures.mjs` 读不读得了；比较器（第 20 条）也没有。不带 `--with-values` 的 R0 空闲窗口读 stderr 上的行，stderr 的 `[NOT_BLOCKED]` 只列前 6 组，完整的 `beforeArming` 与 `uncovered` 在结果文件里，用 `node tools/capture-names.mjs <结果文件>` 读（第五节 0.1）。

**C. 窗口里**

10. **先读覆盖声明，再动手。** stderr 上依次出现：`opened … in a background tab`（说明武装前什么都不要改）、`[TAB]`、`[UNCOVERED]`（若有；在 `--arm-after` 秒之后、`[ARMED]` 之前才出现）、`[ARMED]`。`[ARMED]` 那一行写着拦什么、不拦什么（NOT stopped 清单）。`[UNCOVERED]` 里除 open WebSocket 以外有任何东西，不动手，Ctrl-C：`capture` 会保存已记录的内容、让已暂停的请求失败并拆掉拦截，然后关掉自己开的标签页，或说它还开着（`[INTERRUPTED] … STILL OPEN`，要你自己关）；信号到达的那一刻保护就结束，到进程退出前页面发的请求不被拦；不要按第二次（第二次立即退出，已暂停的请求被 Chrome 放行）；open WebSocket 不是 HTTP 请求，不阻止动手，但要写进覆盖声明（第六节）。
11. **武装之后才动手**：`[ARMED]` 出现之前不点、不输入、不悬停，只等（`capture --help` 与启动时那一行都这么说：武装之前整页网什么都不拦，只有路径网从第一秒起拦；这时改页面，写会真的到平台）。`[ARMED]` 这一行是浏览器确认了整页网之后才打印的，所以看到它才算武装并确认好了；看不到它（或结束时的 `[NOT_COMPLETE]` 说 the window was never armed），一个写也不要点。偏离这一条的「两段式」见第 12 条，要你另行同意。
12. **两段式（默认不用）**：有些流程必须先走一段 POST 形状的读才能到写（名称校验、预检、预算建议），武装后这些读也失败，页面到不了「确认」。两段式 = 路径网从第一秒挂上，同时 `--block-writes --arm-after` 取 120 到 150 秒；`[ARMED]` 之前只做不写的准备（找到行、打开对话框、填表，读请求照常通过），等 `[ARMED]` 出现再点会发写请求的确认。代价：`[ARMED]` 之前只有路径网兜底，页面若走路径网以外的写路径（例如自动保存）不被拦——这一点没有证据也没有反证；提交那一下若还触发 POST 读，会被整页网拦下、页面可能根本不发写（安全的失败，得不到体）。需要有人盯着终端等 `[ARMED]` 那一行，再动手。**只有你同意才用，并且只对 R1 以上、挂得出完整路径网的条目用**；不同意就只用路径网（窗口类型 C，只能人手版）。
13. **梯度**：先只看（空闲窗口、`survey`）→ 无害点击（打开再取消，用 `Escape` 或弹窗里的「取消」，不按文字「关闭」，它同时是写按钮的名字；然后独立核对没有任何东西被拦：`blockedRaw`、`escaped`、`notBlocked` 都没有业务写）→ 才学写请求。每一级干净才进下一级。
14. **每个窗口只提交卡片点名的那几个写，个数以卡片为上限**（卡片的「页面与窗口」「得到什么」里写明，不少卡片写了「预期 `blockedRaw` n 条」；漏出时要复原的也是这几个）；每个提交只点一次：被拦下的请求没有应答，页面会报错——不对同一个提交再点，也不重试，卡片之外不多点一次；页面自己重发的也会被拦。每个写点击都要在窗口结束前至少 10 秒做完（`afterWindow` 竞态）。窗口一结束，页面由 `--url` 的收尾离开。
15. **点击纪律**：先用页面自己的搜索或翻页把表格缩成一行（核对行里的 ID），再点行内控件；弹窗里的按钮点之前确认在弹窗内（脚本里 `within {dialog:true}`）；不勾「不再提醒」（勾过之后点击直接发请求、没有确认框）；不点同一行的其他按钮；批量栏只勾点名的行；点之前先想好「这一下会发什么」，答不上来就不点。脚本里的 `waitFor`、`exists` 必须写 `text` 或 `selector`（`within` 只缩小范围，单写 `within` 是没有目标的步骤，`driver-check` 会拒绝）：卡片里写的「`waitFor` 弹窗 / 抽屉」是简写，写脚本时要写成 `text`（弹窗标题，按 `survey`）或 `selector`（弹窗根节点，按 `survey`）。

**D. 窗口后**

16. **收尾核对，不依赖退出码 0**：stderr 上的 `[ESCAPED]`、`[RELEASED]`、`[NOT_BLOCKED]`、`[UNCOVERED]`、`[NOT_COMPLETE]`、`[WEBSOCKET]`、`[CONNECTION_LOST]`、`[LOGOUT_CALLED]`；结果文件里的 `blockWrites.complete / notCovered / uncovered / escaped / notFailed / websocketFrames / beforeArming / afterWindow / interceptedWrites`、`notBlocked`、`blockedRaw`（个数与路径）；`interceptedWrites` 与预期的写个数是否相符；**一个预期要拦下的请求没有被拦（`blockedRaw` 里缺它），也是异常。**
17. **独立读回对象**：用读命令读被点的对象，与窗口前的读数逐项比；有变化，按该条目的复原办法处理，把「漏过去」记为 `escaped`，停战役。
18. 身份：窗口前后各一次 `dy session identity`（`MATCH`）。

**E. 记录与文件**

19. **抓包文件只放证据目录**（0600，仓库外）：含请求体、账号标识、带签名的网址，`--with-values` 还含应答。不读进仓库、不 `cat` 到终端、不贴给别人；只用只印结构的脚本读（布尔、键名、个数）；写进文档的只有脱敏后的形状与判词。数字 ID（计划、商品、订单）可以明文；账号标识、店铺名、商品标题、买家信息、经营数字不入库。`--with-values` 的结果含页面文字，只给操作者看（`survey` 的 `reveal: true` 同理，但 `capture --script` 不接受它，见第一节 3）。
20. **与命令预览逐项比**：不带 `--execute` 的预览打印将发的请求，只有方法、路径、查询、body（账号 / 店铺类的值与 6 位以上的数字串已被遮，所以只比键与类型）；Content-Type 与头名不在预览里，要从各命令的请求构造代码取（如罗盘的 `src/commands/compass/write-common.mjs` 的 `compassWriteRequest`、千川计划写的 `src/commands/qianchuan/plan-common.mjs` 的 `buildPlanWrite` 与 `qcAuthHeaders`）。写一个只打印键序、类型与布尔的脚本，在内存里比方法、路径、查询键、体的键序与类型、Content-Type、头名（比较器 import 请求构造函数，不读预览文本），不打印值（含 `request_extra` 这类编码了店铺号的值，只输出相同或不同）。一致：MODULE-MAP 第九、十二节的请求证据改 A（只限请求）并同步命令头注释；不一致：改命令，补测试（夹具用编造的值，不用抓包里的真值）。
21. 每个窗口的记录带第六节的**覆盖声明**；只说「被拦下的 N 个请求没有到达平台」，不说「零写入」。

**F. 停止**

22. **出现下列任一条，停止整个战役、先独立读回对象**：退出 76（停止对该平台的所有探测，不重试、不换传输）；77（`[LOGOUT_CALLED]` 或落在登录页，先 `dy doctor`；只认登录页与平台原话）；79（76 与 79 来自窗口前后的读命令与 `dy session identity`，不是 `capture`：`capture` 只会退 0、1、77，被打断时 130，用法错 2）；`notBlocked`、`escaped`、`[RELEASED]` 里有业务写路径；预期要拦的没拦；`blockedRaw` 里出现脚本没点名的写路径；`beforeArming` 里出现脚本没预料的业务写路径（自动保存一类）；`afterWindow` 里有业务写路径；页面自己跳走（导航、开窗口、下载）；`[CONNECTION_LOST]` 或 `[NOT_COMPLETE]` 点名了业务请求；`[INTERRUPTED]`（被打断：拦截已撤，标签页若说仍开着要你自己关）；标签页没能关掉（正常结束时说 `could not close the tab this run opened … it is still open`）；`[SAVE_FAILED]`（记录丢了：当作「可能已写」去读回）；`[LEAVING]` 说标签页没能在拦截下离开；`[UNCOVERED]` 里有 open WebSocket 以外的项而你没有明确同意。
23. 自动批准模式拒绝某个动作时：报告命令、拒绝的原因和被挡住的步骤，不换工具或路径绕过；权限规则由你来加，我不自己改（[HANDOFF 第五节 3](HANDOFF.md)）。

**G. 不碰的东西**

24. 抖店「订单报备」页（`/ffa/govern-order-report/order_entry`）打开即登出：不打开，侧栏与菜单里的入口也不点，不用 `--allow-logout-page`；三个后台似乎共用一套登录，登出会不会连带百应没验证，所以百应战役期间同样不得碰它。
25. 对外或扣额度的控件一概不点：联系买家、查看手机号、发货、取消订单、批量邀约带货、在线沟通、查联系方式、一键补现货、各种「忽略」；页眉账号卡的「退出登录」。
26. 千川不用 `/home` 做抓包页：它加载时会自动 POST `overview/getAnalysisReport`（AI 数据简报，会生成内容）。

**H. 节奏与记账**

27. 白天（北京时间）做；百应的 R2 在 18 点前做完（多个写在次日 0 点生效）。窗口结束立刻读回，不留到晚上。
28. 工具自己的请求（读命令、身份）与页面自发请求分开记；每个窗口是一次真实的页面加载（外壳约 25 到 30 个请求加页面自己的读）；窗口之间隔几分钟，遇 76 立即停。
29. 页面把视图页签与筛选存在 localStorage（千川的计划表视图、罗盘的页签；百应没验证），工具开的标签页与操作者的标签页共用它：切过的要切回，下一个窗口之前核对默认页签。

**窗口类型**（条目卡片里用这些字母；基本命令 `dy capture --site <站点> --url "<页面路径>" … --out <证据目录>/<条目号>.json`，千川的页面路径带账户参数，查询串从仓库外的文件取、不写进记录）：

| 类型 | 选项 | 用在 |
|---|---|---|
| A 只看 | `--block-writes --arm-after 20 --seconds <n>`；不点 | 空闲窗口、只看脚本；只看的脚本也武装（`capture --script` 对每个脚本都要 `--block-writes` 与 `--out`），也为了读 `uncovered` |
| B 路径网加整页网 | `--block <写路径子串>`（可多个）`--block-writes --arm-after <n> --seconds <n>`；`[ARMED]` 之后才点 | 学写请求（流程里没有 POST 形状的读） |
| B2 两段式 | 同 B，`--arm-after 120–150`；`[ARMED]` 之前只做不写的准备 | 流程里有 POST 形状的读才能走到写（要你同意，第 12 条） |
| C 只有路径网 | `--block <写路径子串>`，不加 `--block-writes` | 流程里的 POST 读不能失败；整页没有网，只有名字兜底；**只能人手版**：每个脚本都必须有整页网（`capture --script` 要 `--block-writes`，`tools/driver-check.mjs` 也这么说），所以窗口 C 里不能跑脚本 |
| D 被动 | 不拦；`--with-values`；`--url` | 只读页面，记页面自己的读请求与应答 |
| E 脚本版 | A 或 B 加 `--script <文件>` | 页面驱动已接进 `capture`；每个脚本都带 `--block-writes` 与 `--out`、不带 `--keep-tab`：动手的脚本在 B（B2 里是 `[ARMED]` 之后的那一段）里，只看的脚本在 A 里；脚本只在武装确认之后才会运行 |

## 三、风险分级

| 级 | 含义 | 要什么才能做 |
|---|---|---|
| **R0** | 没有写控件被确认：只看、只读命令、只打开再取消。没有对象。窗口里被拦的只可能是页面自己的埋点或读性质的 POST（它们在武装之前本来就到达平台）。分两种：**R0-看**（空闲窗口、只看脚本、只读命令抽样：不点、不输入）；**R0-点**（任何要在页面里点击、输入、选择或切视图的条目，以及第一次打开从没被工具打开过的页面：它们有未知的登出风险，抖店「订单报备」有开页即登出的先例） | **R0-看**：你对这个模块说一句「R0-看可以」（管这个模块全部 R0-看条目，一次）。**R0-点**：每个条目你在读过该站点空闲窗口的 `[UNCOVERED]` 与 `beforeArming` 之后另说「做某某项」，并明说接受第一次打开那些页面的未知登出风险（会让这个浏览器里该站点所有标签页掉线；三个后台似乎共用登录，是否连带没有验证）。两种都：第二节全部适用；窗口前后身份 `MATCH` |
| **R1** | 点了写控件的确认，但：对象是工具自己新建的一次性对象；或对象不是工具新建的，漏出的后果小，且写回的就是原值，或能由已注册命令或页面里的一步操作精确写回（卡片写明怎么写回）。复原命令从没真实执行过的，复原按「页面手工改回」算，不算已验证 | **逐项**：你点名对象、允许的变化（含「漏出时允许发生什么」）、预期读回、复原办法，写成约定后才做；该站点先有一次干净的 R0 空闲窗口，涉及点击的再先有一次干净的无害点击（拦截没在真实平台上量过）；窗口时你或操作者在场 |
| **R2** | 点了写控件的确认，漏出的后果不可逆、可能改动金额类设置（可改回）、对外可见或通知第三方、全店范围、删除类，或对象不是工具自己新建的、且漏出后果不能精确写回 | 你**逐项明说**「做某某项」，并书面接受「约定的损失」（漏出时会失去什么）；该站点至少一次 R1 窗口干净（`[BLOCKED]`、`escaped` 空、读回对象没变）；**同一类页面**（`/uni-prom`、`/uni-creation/*`、抖店商品管理 / 库存 / 订单页、百应推广管理 / 达人库 / 创建页、罗盘商品列表 / 首页 / 榜单页）上先有一次干净的武装窗口（空闲或无害点击）并读过它的 `[UNCOVERED]`，没有就先做，做不了的 R2 条目不排期；该条目的前置按顺序做完；窗口时你在场 |
| **R3** | 不抓：漏出就是已经花出去、命令与页面都收不回的钱；不可复原且对外；没有对象；账号条件不够；打开即登出；要由工具在你约定一概不碰的真实在营对象里挑 | 理由列在各模块的「不抓」表。证据只能来自条件变化，或你另行约定的真实执行（命令自己的请求与应答记录） |

说明：

- **分级看漏出的后果，不看漏出的概率**：拦截在真实平台上没量过，所以任何 R1 以上都按「可能漏出」定级。
- R0 不是「零请求」：页面加载本身的非 GET（埋点、`select_sso`…）在武装之前就到达平台，与人打开页面一样；R0 里点击的上限是「打开再取消」，任何被拦住或漏出的请求都按泄漏处理。
- 「R1」里「漏出时写回原值」的条目（CP-E05，以及 CP-E07 的运行 A）漏出的后果近乎零，但仍是 R1：它点的是真写控件。
- **R0-点** 的条目：QT-E01 的另外三页（标签管理、图文库、下载任务：从没被工具加载过）、QT-E02、FX-E04、FX-E08（素材中心）、BY-E05 至 E07、CP-E03、CP-E04（竞店管理页）；其余 R0 条目是 R0-看。
- QP-E02、QP-E03 不点写控件的确认，但放在 R1，不在 R0：前者是在真实创建页上选抖音号与商品、输入名称的整套填表，「发布计划」就在眼前，窗口里只有路径网、没有整页网，漏出的后果是新建一个会投放的计划（后果同 QP-E15，含收不回的平台副作用）；后者把不可复原的「开启AIGC动态创意」按钮摆在真实在投计划的横幅上。按「分级看漏出的后果」，它们不能和空闲窗口一起批；它们的漏出后果其实与 R2 的 QP-E15 同类，放 R1 只因为不点确认、窗口里有路径网兜底，所以另加一道门：千川的第一个写学习 QT-E03 已做且干净之后才做，约定时要你明说接受「漏出时新建一个计划 / 开启一次 AIGC」。
- R1 以上条目的「漏出时」按卡片写明的最大个数写（第二节 14）：一个窗口里的写不止一个时，每个都要有复原办法。
- 建一次性对象、删除它们、复原——都是真实写，不属于抓包，每次另行约定，这类固定成本在各模块的前置里写明。

## 四、逐模块清单

每个模块依次是：现状 → 一览表（条目按分析者给的优先级排，这个顺序就是建议的做法顺序，依赖写在「前置」里）→ 条目卡片 → 不抓清单 → 模块备注。卡片的字段：命令 · 编号、级别 · 驱动 · 对象、页面与窗口（窗口类型见第二节末表）、得到什么（含预期请求，都是按页面代码读的 B 级读法）、级别理由与漏出时（复原）、前置、拦不到与未知、排位。**驱动**一栏：「不需要」＝人手版现在就能做（脚本版可选）；「需要」＝要用页面驱动（`capture --script`，已接进 `capture`，没在真实站点上跑过；卡片里写明人手版行不行）。**对象**一栏：「无」；「工具新建」＝要先做真实写，另行约定；「你点名」＝ID 放仓库外的文件。

### 4.1 千川·计划族（前缀 QP）

**范围**：11 条写命令——`qianchuan plan-create-uni-product`、`plan-create-uni-live`、`plan-create-shop`、`plan-switch`、`plan-budget`、`plan-roi`、`plan-rename`、`plan-delete`、`plan-edit-schedule`、`plan-edit-hours`、`plan-edit-aigc`。

**现状**：8 条真实执行过（`plan-create-uni-product`、`plan-switch`、`plan-budget`、`plan-roi`、`plan-rename`、`plan-delete`、`plan-edit-schedule`、`plan-edit-aigc`），都在工具自己新建的未来开始的测试计划上，平台受理、独立读回；请求形状大多没存档，所以这 8 条上的抓包补的是「与页面一致」，不是「平台接受」。`plan-create-uni-live` 从没执行过，命令头注释里标着「假设」的四件事至今没被页面自己的请求对照过。`plan-create-shop`、`plan-edit-hours` 抓不了（见不抓表）。现有 26 条计划一条不碰；`/uni-prom` 是它们所在的页面，本模块多数条目要在这个页面上点。

**对象的固定成本（T1 / T2）**：QP-E05 至 QP-E12 用 T1 / T2：由 `qianchuan plan-create-uni-product` 新建（名称「DY验收取证-计划1」「DY验收取证-计划2」，控成本、未来开始、`--aigc off`、页面选择器允许选的商品）。创建 ×2、暂停 ×2、删除 ×2 都是真实写，要你逐项书面约定，**不属于抓包**，是这串条目的固定成本。新建的计划建出即在投（未来开始，按平台规则不应花钱），QP-E05 至 QP-E07 要它们保持开启，所以要对「测试对象建出后立即暂停」这条约定破一次例外（几分钟）；你不同意就跳过 QP-E07 与 QP-E05 的暂停对话框部分。次序：QP-E05 → E06 → E07 →（工具暂停 T1、T2）→ E08 → E09 → E10 → E11 → E12 →（工具删除 T1、T2）；QP-E01 至 E04 与 E13 至 E15 不用 T1 / T2（各自的级别门槛照第三节，不是「任何时候都能做」）。

| 条目 | 命令 · 稳定编号 | 页面 | 级 | 驱动 | 对象 | 得到什么 |
|---|---|---|---|---|---|---|
| QP-E01 | （无）· QC-05/07/08 | `/uni-prom` | R0 | 不需要 | 无 | 这个真实页面上拦截能不能报「完整」；页面自己的非 GET 清单；拦截第一次在有头 Chrome-Debug 上对真实千川页面跑 |
| QP-E02 | `plan-create-uni-product` 的前置读 · QC-06/14 | `/uni-creation/product` | R1 | 不需要 | 你点名抖音号 | 创建页前置读的线上形状（C→A）：选择器限制字段、`get-product-detail`、名称校验、放量建议；灰置原因与确认框原话 |
| QP-E03 | `plan-edit-aigc` 读侧 · QC-11 | `/uni-prom` 全店托管视图横幅 | R1 | 不需要 | 无 | 「开启AIGC动态创意」卡片出现在哪些计划上；`AvailableBrotherAdID` 与计划 ID 的关系 |
| QP-E04 | （无）· QC-05/07/08 | `/uni-prom` | R0 | 需要 | 无 | 驱动第一次在真页面上：行、开关、弹层的结构；行文字里有没有计划 ID |
| QP-E05 | （无）· QC-05/07/08 | `/uni-prom` 商品自选 · 控成本 | R1 | 需要 | 工具新建 T1 | 行内预算 / ROI 编辑器与暂停确认框在武装下能不能走到「确认」；只开不确认 |
| QP-E06 | `plan-budget`、`plan-roi` · QC-08 | 同上 | R1 | 不需要 | 工具新建 T1、T2 | 预算（行内、批量）与 ROI 的页面请求（B→A） |
| QP-E07 | `plan-switch`（暂停）· QC-05/07 | 同上 | R1 | 不需要 | 工具新建 T1、T2（在投） | 暂停的两种页面形状：单条行开关、批量栏 |
| QP-E08 | `plan-edit-schedule`（具体日期）· QC-08 | 同上 | R1 | 不需要 | 工具新建 T1（已暂停） | `batch_update_schedule_type` 的页面请求；`get_custom_ad_info` |
| QP-E09 | `plan-switch`（启动）· QC-05/07 | 同上 | R2 | 不需要 | 工具新建 T1（已暂停） | 启动的页面形状；`preCheckOperation` 的请求与应答形状；确认框原话 |
| QP-E10 | `plan-edit-schedule`（长期）· QC-08 | 同上 | R2 | 不需要 | 工具新建 T1 | 页面对「长期投放」发什么（`endTime`） |
| QP-E11 | `plan-rename`、`plan-edit-aigc` · QC-07/11/06 | `/uni-creation/product` 编辑模式 | R2 | 不需要 | 工具新建 T1 | 整计划更新 `ad/update` 的整体请求体：改名的真实路径、AIGC 的页面路径 |
| QP-E12 | `plan-delete` · QC-07 | `/uni-prom` | R2 | 不需要 | 工具新建 T1、T2 | 删除的行内与批量页面请求 |
| QP-E13 | `plan-create-uni-live` · QC-03/06 | `/uni-creation/live` | R2 | 不需要 | 你点名抖音号（三个只读条件） | 直播创建体第一次与页面对照（假设最多、从没执行过） |
| QP-E14 | `plan-create-uni-product`（放量）· QC-06 | `/uni-creation/product` | R2 | 不需要 | 放量白名单、你点名商品 | 放量创建体与放量三个读 |
| QP-E15 | `plan-create-uni-product`（控成本）· QC-06 | `/uni-creation/product` | R2 | 不需要 | 你点名抖音号与商品 | 控成本创建体与页面一致性、头与签名 |

#### QP-E01　空闲窗口：这个真实页面上拦截能不能报「完整」

- **命令 · 编号**：无（不升级任何命令，不算覆盖）· QC-05 / 07 / 08
- **级别 · 驱动 · 对象**：R0 · 不需要 · 无
- **页面与窗口**：`/uni-prom`（全域推广 › 推商品计划表，默认视图；带账户参数，查询串不记）；不要求表里有特定的行。窗口 A：`--block-writes --arm-after 20 --seconds 90`。不点、不输、不悬停；等 `[ARMED]` 之后原地等到窗口结束。运行期间不运行别的 `dy` 命令。驱动已接进 `capture`，QP-E04 的只看脚本可并入同一个窗口，省一次会话（驱动没在任何真实站点上跑过：第一次用先照第五节 0.3）。
- **得到什么**：回答后面所有条目做不做得成、怎么做的三件事：(1) 这个真实页面在武装窗口里能不能得到 `blockWrites.complete: true`——有没有 worker、他站 iframe、常开的 WebSocket、`fetchLater()`（页面常开着客服 / 心跳 WebSocket 这一点没有在真页面上看过）；(2) 页面在加载时与空闲时自己发哪些非 GET（`beforeArming`，以及窗口内被截下的），其中有没有名字不像读的；(3) 有头 Chrome-Debug 里 `capture` 的拦截第一次对真实千川页面运行（此前只在无头 Chrome 154、http 回环上量过）。预期没有写请求；`beforeArming` 应列出页面加载时自己发的非 GET：2026-09-28 的抓包按名字列了 `/uni-prom` 自己的 10 个（`check_adv_pop_up`、`get-account-aigc-creative-switch`、`batchGetUserConfAndDataSet`、`getUserConfAndDataSet`、`statQuery`、`get-repair-pack-info`、`query_ad_ids_by_cond`、`list-required`、`list-summary`、`resign-validation`）加每页都有的外壳 8 个（pmc 的 config/center、copilot 一族 5 个、`check-doudian-hit-libra`、`brand_matrix/record`）——名字像读，名字不是证明；窗口内页面再发的非 GET（刷新、埋点、copilot 的 commonPush 轮询，若有）进 `blocked`，应当只有读或埋点。要读的字段：`blockWrites.complete`、`uncovered`、`websocketFrames`、`escaped`、`notFailed`、`afterWindow`，以及武装时 `[UNCOVERED]` 点名的 `other tab of the site`（别的千川标签页，`--url` 窗口的 `[TAB]` 行不数它们）。
- **级别理由与漏出时**：R0：不操作页面；窗口里被截下的是页面平时也自己发的非 GET（名字级为读），截下它们只会让表格进入出错状态；`beforeArming` 与窗口外的请求没被拦，那是页面一贯的行为（操作者每次打开页面都会发）。不是零写入保证，收尾仍要读回。漏出时没有要复原的对象；若 `escaped` 或 `notFailed` 里出现名字不像读的非 GET，停下，不继续本模块任何条目，并用 `uni-campaigns` 四视图对 26 条现有计划做指纹对照。
- **前置**：Chrome-Debug 里登着目标账户；不需要新建对象；操作者不在别的标签里同时操作这个后台；证据目录。
- **拦不到 · 未知**：窗口里被拦的页面读可能在窗口结束后被页面重发（读，无害）；`capture` 对有头 Chrome-Debug、https、HTTP/2 的拦截没有量过，`uncovered` 为空不等于没有 worker。
- **排位**：零对象、零点击、现在就能做；先回答「这个站点上拦截能不能报告完整」，否则后面每个点写入的条目都建立在没验过的假设上。

#### QP-E02　创建页的前置读：选择器限制、名称校验、放量建议

- **命令 · 编号**：`qianchuan plan-create-uni-product` 的前置读 · QC-06 / 14
- **级别 · 驱动 · 对象**：R1 · 不需要 · 你点名抖音号（ID 放仓库外）
- **页面与窗口**：`/uni-creation/product`（全域推广 › 推商品 新建页；带账户参数），要能打开商品选择器。窗口 C：`--block /creation/v1/ad/create`（只是安全网，误点发布时被拦下）`--with-values --seconds 300`；不加 `--block-writes`（流程里有 POST 读）。操作者在工具开的标签里：选点名的抖音号；打开商品选择器，选一个选择器允许选的商品，再悬停一个灰置的商品看原因；名称框输入一个新名称并失焦，再输入一个已存在的名称（只试一次）；账户在放量白名单时再选放量，看预算建议与权益预估。**不点「发布计划」**，不点确认框里的红包 / 充值 / 好物直付类控件；什么都不保存，等窗口结束（不要自己关标签页）。不建议脚本化：灰置原因要人看。
- **得到什么**：补创建命令前置读的线上形状（C→A）：`list-products` 的行字段（`isCreateRoi2Limit`、`createRoi2LimitAdId`、`roi2ShopAuthStatus`、`grayOutCheckResults` 的取值域——Codex 的第一次真实创建被平台以 `status_code` 3001 拒绝过（商品在所选抖音号下已有互斥全域投放），命令至今没有对应的前置检查）；`get-product-detail` 的应答（真实运行里读到过 `desc` 为空数组，形状没存档）；`isOrderNameExist` 与 `check-text` 的应答；放量时 `get-suggested-budget`、`get-suggested-estimate` 的应答；灰度账户的 `ListRoi2ProductNotDeleted`；页面上灰置原因与确认框的原话。预期请求全是读：GET `/ad/api/creation/v1/product/list-products`、POST `…/product/get-product-detail`、POST `/ad/api/creation/agw/ad/name/isOrderNameExist`、GET `…/material/check-text`；放量时再有 `get-suggested-budget`（GET，或 POST …-v2）、`get-suggested-estimate`、`enable-nobid-aigc`（已有抓包）；灰度账户有 GET `/ad/api/pmc/agw/ListRoi2ProductNotDeleted`。写请求 `ad/create` 不应出现，出现就在 `blocked` 里。页面外壳的 8 个非 GET 照常通过。2026-09-28 的抓包里创建页自己的接口全是 GET，没有看到自动保存草稿。
- **级别理由与漏出时**：R1，不是 R0：这是操作者在真实创建页上选抖音号与商品、输入名称的整套填表，超过「打开再取消」，「发布计划」就在眼前；窗口里只有 `ad/create` 一个路径子串，没有整页网。预期只做读（名称校验是读），发布键不碰；但漏出的后果是新建一个会投放的计划（后果同 QP-E15，含收不回的平台副作用），所以按 R1 逐项约定，「漏出时允许发生什么」要明说包括「新建一个计划」。没漏时没有创建任何东西；`blocked` 里若有 `ad/create`，说明误点被拦下了：读 `uni-campaigns` 确认计划数没多；`escaped` 或 `notFailed` 里有它才要处理，按 QP-E15 的复原做。
- **前置**：你点名的抖音号；先用 `qianchuan account-features`（读）看放量白名单标志；不需要测试对象；证据目录；R1 的门槛（第三节）：千川先有一次干净的 R0 空闲窗口与一次干净的无害点击（如 QT-E01、QT-E02），再逐项约定；另加一道门：QT-E03 已做且干净。
- **拦不到 · 未知**：只挂 `ad/create` 一个子串，没有整页网：页面若有自动保存或别的写路径，不被拦；录像含商品标题、店铺信息与应答（`--with-values`），只放证据目录，记录里只写键名与取值域；`list-products` 要翻页才看得全灰置原因。
- **排位**：零对象的只读观察，补创建命令前置读的线上形状，并回答 3001 那类拒绝能不能做成前置检查；不依赖驱动与测试计划。

#### QP-E03　AIGC 建议卡片：出现在哪些计划上

- **命令 · 编号**：`qianchuan plan-edit-aigc`（读侧）· QC-11
- **级别 · 驱动 · 对象**：R1 · 不需要 · 无
- **页面与窗口**：`/uni-prom`（推商品，全店托管视图的横幅；推直播间横幅要有直播计划，本账户没有，看不到）。窗口 B2（两段式，要你同意，第二节 12；`--arm-after` 取 60 而不是 120 至 150，因为这里的准备只有切视图与等加载）：`--block <W> --block-writes --arm-after 60 --seconds 100 --with-values`（W 是本模块的路径网，含 `batch-update-aigc-creative-status`，见本模块备注 1）。`[ARMED]` 之前（60 秒内）操作者在工具开的标签里把视图切到「全店托管」（会改页面存在 localStorage 里的视图偏好，收尾切回原来的视图），等横幅与建议卡片加载完；`[ARMED]` 之后只看、不点任何东西（包括卡片按钮）。你不同意两段式，退回窗口 C（不武装，只有路径网：`--block <W> --with-values --seconds 60`，操作者切视图、等加载、不点卡片按钮）。在记录里按应答键名 `Cards`、`AvailableBrotherAdID` 找卡片列表的请求与应答（交接没有写它的路径）。另用 `qianchuan campaign-detail --id <计划>`（读）看 `operations` 里的 `aigcCreativeEditOperation`。
- **得到什么**：页面的「开启AIGC动态创意」建议卡片（`open_aigc`）出现在哪些计划上；卡片列表应答里 `AvailableAdInfo` / `AvailableBrotherAdID` 与计划自己 ID 的关系——`plan-edit-aigc` 拦下放量计划的依据（页面对非控成本计划发兄弟计划的 ID）在线上的第一次核对；有没有工具新建的计划会出现卡片（预期不会，见不抓表）。预期只有读（卡片列表请求，推商品全店托管横幅带 `IsUniPromShop: true`，应答里 `Cards[].Button[].ActionType` 有 `open_aigc` 才有按钮）；点击才会发的 POST `/ad/api/creation/uni-prom/batch-update-aigc-creative-status` 不应出现。
- **级别理由与漏出时**：R1，不是 R0：横幅上摆着不可复原的「开启AIGC动态创意」按钮，对象是真实在投的计划，点一下漏过去就是一次不可复原的 AIGC 开启；这里只切视图、只看，视图偏好是页面本地状态、可恢复，卡片按钮不碰，写路径挂了网，武装之后再加整页网。漏出时：若 `blocked` / `escaped` 里出现 `batch-update-aigc-creative-status`，那是一次 AIGC 开启，命令关不回去，只能在页面的编辑表单里关；先读该计划 `autoManage.enableAigcCreative`。这不是本条目会发生的事（不点卡片）；切过的视图要切回。你逐项约定时要明说接受这一项漏出的后果。
- **前置**：无对象；证据目录；R1 的门槛（第三节）：千川先有一次干净的 R0 空闲窗口与一次干净的无害点击，再逐项约定；另加一道门：QT-E03 已做且干净。
- **拦不到 · 未知**：视图切换改 localStorage（别的千川标签页读同一个偏好）；横幅可能只对某些计划出现，空横幅只证明「这次没有卡片」；推直播间横幅看不到；`[ARMED]` 之前只有路径网 W 兜底（两段式的代价，第二节 12）；退回窗口 C 时全程只有 W、没有整页网（卡片列表可能是 POST 读，所以 C 不武装）。
- **排位**：零对象、便宜，决定 `plan-edit-aigc` 要不要继续留在「可抓」的清单里。

#### QP-E04　驱动在真页面上的第一次：只看

- **命令 · 编号**：无（不升级任何命令的证据）· QC-05 / 07 / 08
- **级别 · 驱动 · 对象**：R0 · 需要 · 无
- **页面与窗口**：`/uni-prom`（同 QP-E01；表里已有现有计划即可，T1 到位之后再跑一次更好）。窗口 A 加脚本（E）：只看，不动手：`waitFor`（页面上看得到的一个表头词，先用 QP-E01 的结果或肉眼读出）→ `survey`（`max` 120）→ `survey`（`scope` 只含第一行）→ `count`（行数）；没有 `hover` / `click` / `check` / `type` / `press` / `scroll`。形状：`dy capture --site qianchuan --url <页面> --block-writes --arm-after 20 --seconds 60 --script <steps.json> --out …`（武装后剩 40 秒，所以脚本里要写 `totalTimeoutMs`，至多 38000：总时限加 2 秒尾巴要放得进，默认的 120 秒放不进；`--script` 的选项与时序以现在的 `capture --help` 为准）；写好先 `node tools/driver-check.mjs steps.json --window-seconds 40`。
- **得到什么**：驱动第一次在真页面上运行（交接明说从没在任何真站点上跑过）。得到表格行的结构（行是否被认作 row、行文字里有没有计划 ID、开关是 `role=switch` 还是自绘类名、行末操作的 ≤12 字标签、搜索与分页控件、视图页签的标签、有没有 iframe），后面所有脚本化条目要用的 `row` / `within` / `selector` 写法，以及 T1 的行能不能用计划 ID 限定（不能就改用唯一的测试名称）。没有写请求，驱动也不发任何新请求（只读 DOM）；页面自己的加载请求同 QP-E01；结果在 `driver` 字段。
- **级别理由与漏出时**：R0：`survey` 是只看步骤，不点、不输、不悬停；输出只含结构与 ≤12 字的短标签。无漏出。
- **前置**：驱动已接进 `capture`（分支 `driver-wiring`，已并入 main，可以执行；没有在真实站点上跑过）；QP-E01 已给出 `uncovered` 的情况；`survey` 结果里的短标签可能含 12 字以内的店铺名 / 商品名，只放证据目录，记录里写结构。
- **拦不到 · 未知**：驱动没在任何真站点验证过；跨源 iframe 与闭合 shadow root 里的东西看不到；表格若是虚拟列表，`survey` 只列可见行；隐藏标签页里的焦点模拟只在无头 Chrome 154 里量过；页面自己的脚本若导航、开窗口，驱动只能事后停。
- **排位**：「先只看」：脚本化抓包的前提（没有真实 DOM 的结构，`row` / `within` 全是猜），零风险；排在 E02、E03 之后只是因为写本文时驱动还没接线；现在接了，可与 QP-E01 合并成一个窗口。

#### QP-E05　行内编辑器与暂停确认框：只开不确认

- **命令 · 编号**：无（不升级任何写请求的证据）· QC-05 / 07 / 08
- **级别 · 驱动 · 对象**：R1 · 需要 · 工具新建 T1（在投）
- **页面与窗口**：`/uni-prom` 商品自选 · 控成本视图；表里要有 T1 的行，且 T1 仍在投（暂停确认框只在开着的行上出现）。窗口 B：`--block-writes --arm-after 20 --seconds 100`，同时用 `--block` 挂 W（见本模块备注 1）。脚本版：`waitFor` T1 的 ID（行文字）→ `hover` T1 行 → `survey`（scope 该行）→ `click` 预算格的编辑图标（`row` 限定 T1）→ `survey`（`within` 弹出的编辑器）→ `press` Escape → `exists`（编辑器已关）→ 同样对 ROI 格 → `hover` 名称格并 `survey`（看有没有改名图标）→ `click` T1 行的开关 → `survey`（`within` dialog）→ `click` 取消（`within` dialog）→ `exists`（对话框已关）。每步都带 `row` 限定，任何一步失败驱动自己停；全程不 `type`、不确认。人手版步骤相同，但没有驱动的逐步限定，要更小心。
- **得到什么**：不发任何写，证明驱动能在真页面上点中行内控件；行内预算 / ROI 编辑器与暂停确认框在 `--block-writes` 之下能不能走到「确认」那一步（它们打开时发不发 POST 读：预算建议、`roi2-goal/batch-get-suggestion`；发了就被拦失败，决定 QP-E06 / E07 能不能用脚本、还是只能人手加路径网）；对话框是不是 `role=dialog`，确认 / 取消按钮的标签，有没有「不再提醒」勾选框；名称格 / 详情里有没有改名控件（`plan-rename` 页面路径的前半）；账户是否在 `pmc_overall_edit_budget_upgrade` 白名单（预算格会换成另一个包加载的组件，其保存请求没读过，可能不在 W 里）。预期不应有写请求；预期被拦下的只有页面在打开编辑器时发的 POST 读（若有）；若 `blocked` 里出现 W 里的路径，就是页面在没确认时发了写（或「不再提醒」让点击直接发出）：记下它，这本身就是答案。
- **级别理由与漏出时**：R1：点的是 T1（工具新建、一次性）的写控件，但每个都在确认前停下（Escape / 取消），武装后任何会发出的非 GET 都被截下；T1 即使被误暂停也是约定的终态。严格地说这是在写控件上点击，所以不是 R0。漏出时：T1 若被暂停，本来就是要做的终态，读回确认（`campaign-detail --id <T1>`）；预算 / ROI 若变了，`plan-budget` / `plan-roi` 用 restore 条目改回（`--from <改后的值>` 写回读前的值；真实执行只验过上调方向，下调没有真实发出过，见 QP-E06）。
- **前置**：T1（`plan-create-uni-product` 新建，名称「DY验收取证-计划1」，控成本、未来开始、`--aigc off`，真实写入要另行书面约定），建出后不暂停（例外，见本模块「对象的固定成本」）；驱动已接进 `capture`（第一节 3）；QP-E01、E04 已做。
- **拦不到 · 未知**：驱动没在真站点验证；页面脚本自己导航、开窗口驱动只能事后发现；`--block-writes` 之下页面的 POST 读会失败，所以弹层可能是出错状态而不是正常状态——这正是要看的；「不再提醒」标记（点击直接发出，仍被拦）。
- **排位**：「只看」之后的第一个点击：只开不确认、对象是一次性计划，在不发写的情况下确认驱动能点中真控件，并决定写条目的拦截方式。不是 E06 之后条目的前提——人手版不需要它。

#### QP-E06　预算与 ROI：行内与批量的页面请求

- **命令 · 编号**：`qianchuan plan-budget`、`qianchuan plan-roi` · QC-08
- **级别 · 驱动 · 对象**：R1 · 不需要 · 工具新建 T1、T2
- **页面与窗口**：`/uni-prom` 商品自选 · 控成本视图，T1 / T2 的行（行内预算格、ROI 格；批量栏的预算入口）。窗口 C（人手，不需要驱动；要先有 T1 / T2）：`--block <W 的 14 个子串> --with-values --seconds 240`（路径网从头挂；表格的搜索 / 翻页是读，照常通过）。操作者在工具开的标签里：用搜索或翻页找到 T1 的行（核对行里的 ID）；点 T1 的预算格编辑，输入比现值多出页面要求的最小改幅，确认；点 T1 的 ROI 格编辑，输入比现值略大的值，确认；可选：勾 T1、T2 → 批量栏「预算」→ 填同一个值 → 确认。每次确认后页面会报失败（请求被拦）——不重试，不点第二次。脚本版（QP-E05 显示编辑器在武装下可用时）：窗口 B，`--arm-after 20`，行必须一开始就在第一页。
- **得到什么**：把 `plan-budget`（行内格与批量弹窗）和 `plan-roi`（行内格）的请求从 B 升到 A（页面自己的请求，不是工具的）：`batch_update_budget` 的 `UpdateBudgetInfos` / `AdsData` / `ForceAsync` 的键序与类型（`ID`、`AdId` 是文本还是数字，`Value` 是数字，`AdBudget` 是什么，`DeliveryExtra`）；`update_uni_promotion_roi` 的 `value` 是数字还是文本（页面别处两种都发）、`deepExternalAction` 与 `OverallROICostItems` 实际带什么；头名（`X-CSRFToken`、`qc-date`、`qc-key`、`qc-auth`、`qc-sid`、`Content-Type`）与查询键，并与工具的头逐个对——工具的真实写入按代码读没带 `X-CSRFToken` 与 `qc-sid`，平台照样受理；用抓到的体重算一次 `qc-auth`。这两条命令的真实执行都成功过（单条、批量、一次最小改幅的拒绝），所以升级的是「与页面一致」，不是「平台接受」。预期被拦的写：POST `/ad/api/data/v1/creation/batch_update_budget`（体 `UpdateBudgetInfos` 元素 `{ID, AdId, Value, AdBudget, DeliveryExtra}`、`AdsData`、`ForceAsync`；批量弹窗那次看 `ForceAsync` 是不是 false）与 POST `/ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi`（体 `{UpdateRoi2Infos: [{value, ID, deepExternalAction, OverallROICostItems}]}`）；编辑器打开时的 POST 读（`get-suggested-budget`（-v2）、`roi2-goal/batch-get-suggestion`）照常通过，加 `--with-values` 后它们的请求与应答也进录像。
- **级别理由与漏出时**：R1：对象是 T1 / T2；两个写按命令设计可逆（`--from <改后的值>` 写回读前的值）；真实执行只验过上调方向（预算上调、ROI 上调，各一次成功并读回；一次不足最小改幅的预算改动被平台拒绝），下调方向没有真实发出过，控成本计划的预算单次至少改 100 元（平台的改幅规则）；被拦的请求不到达平台；漏过去的最坏结果是 T1 的预算或 ROI 被改一次。漏出时：用 `plan-budget` / `plan-roi` 带 `--from <改后的值>` 写回读前的值（读前的值在录像之前先用 `campaign-detail --id` 记下）；批量弹窗若漏过去，对 T1、T2 各写回；读回确认。
- **前置**：T1、T2（一次性、DY验收取证-计划1 / 2、控成本、未来开始；创建是真实写入，另行约定）；T1 / T2 的现值先用 `campaign-detail` 读下来；W（14 个子串）；你在场点击。
- **拦不到 · 未知**：账户若在 `pmc_overall_edit_budget_upgrade` 白名单，预算格是另一个包加载的组件，它的保存请求没读过（路径可能不在 W 里，不被拦）：QP-E05 或预览时先看预算格弹出的是哪一种；表格有 26 条以上的行，搜索 / 翻页靠人，点错行会让现有计划的写请求被拦下并留在录像里（计划 ID 可以明文，但那是一次误点，要记）；运行期间不运行别的 `dy` 命令。
- **排位**：两个最窄、按命令设计可逆的写，不要求 T1 在投；人手版不需要驱动，但要先有 T1 / T2；同时给出计划表请求层（头、签名、查询键）的第一份页面自己的写请求样本，后面的条目共用这些头的结论。

#### QP-E07　暂停：单条行开关与批量栏

- **命令 · 编号**：`qianchuan plan-switch`（暂停）· QC-05 / 07
- **级别 · 驱动 · 对象**：R1 · 不需要 · 工具新建 T1、T2（都在投）
- **页面与窗口**：`/uni-prom` 商品自选 · 控成本视图，T1 / T2 的行（两条都在投）；批量栏在勾选后出现。窗口 B2（两段式）：`--block <W> --block-writes --arm-after 120 --seconds 220 --with-values`。`[ARMED]` 之前只做不写的准备：用搜索 / 翻页让 T1、T2 同时在页面上（搜索词用测试名称前缀）。`[ARMED]` 之后：点 T1 行的开关 → 暂停确认框 → 确认（被拦）；再勾 T1、T2 → 批量栏「暂停」→ 确认（被拦）。暂停没有预检，武装后没有 POST 读挡路。脚本版：`click`（`row` 限定 T1，开关）→ `click` 确认（`within` dialog）→ `check` T1、`check` T2 → `click`「暂停」→ `click` 确认。
- **得到什么**：`plan-switch` 暂停的两种页面形状升到 A：单条行开关 `{objects:[{objectID, type}], optType}` 与批量栏 `{objects:[{type, objectID}…], optType, isBatch}` 的键序、`objectID` 是文本还是数字、单条是否带 `isBatch:false`；头与签名。预期两个被拦的 POST `/ad/api/pmc/v1/batch_update_operation`：第一个体里一个对象、无 `isBatch`；第二个两个对象、键序 `{type, objectID}`、`isBatch:true`；`optType` 都是暂停值（工具里是 2）。命令真实暂停过（单条、批量两条），升级的是「与页面一致」。
- **级别理由与漏出时**：R1：暂停一次性测试计划是约定的终态，没有预检，可逆（启动）。页面行关闭确认框原话：关闭后「其他推商品计划投放需手动恢复（包括：全域投放、标准投放），小店随心推订单终止后不可恢复」——这句是不是说关闭本身会终止什么，没有证据；本模块真实暂停过多次，只对 26 条现有推商品计划做过指纹对照，没读过随心推订单。漏出时：T1 / T2 被暂停就是要做的终态；读回确认两条都已暂停；只有一条被暂停就用 `plan-switch` 补齐。别的计划与随心推订单的影响没有读取手段：用 `uni-campaigns` 四视图对 26 条现有计划做指纹对照，随心推由你在页面里看。
- **前置**：T1、T2 都要处于开启状态：新建的计划建出即在投，约定「建出后立即暂停」要为这两条破一次例外（几分钟；未来开始的计划按平台规则不应花钱）；或抓之前用 `plan-switch --to on` 把它们开回来——后者是 R2 的真实启动，更不划算；两个办法你都不同意，就不做本条目。两段式的偏离你要同意。
- **拦不到 · 未知**：「不再提醒」标记（点击直接发出，仍被拦，但脚本的确认步骤会 `NOT_FOUND`）；批量栏对超过 10 个计划走异步路径（本条目只勾 2 个，W 已列异步路径）；武装后列表刷新失败，行可能显示出错；`[ARMED]` 之前只有 W 兜底。
- **排位**：暂停是最窄的启停写、可逆；给出启停请求最常用的两个调用方（行、批量栏）的页面形状；排在预算 / ROI 之后只是因为它要 T1 / T2 保持开启（需要例外）。

#### QP-E08　改投放时间（具体日期）

- **命令 · 编号**：`qianchuan plan-edit-schedule` · QC-08
- **级别 · 驱动 · 对象**：R1 · 不需要 · 工具新建 T1（已由工具暂停）
- **页面与窗口**：`/uni-prom` 商品自选 · 控成本视图，T1 的行；批量栏在勾选之后出现。窗口 C（人手）：`--block <W> --with-values --seconds 240`；**不用整页网**：对话框打开时的 POST 读 `get_custom_ad_info` 必须放行。勾 T1 → 批量栏「更多」→「修改投放时间」→ 对话框里 T1 一行选「具体日期」→ 在日期选择器里选一个页面允许的日期（页面选择器只给明天以后；选比原结束日晚的）→ 确认（被拦）。可选：在全店托管页签勾选一个现有计划、只看批量栏有哪些按钮后取消勾选（勾选是页面本地动作、不发请求，但碰了现有计划的行，要你点头）。
- **得到什么**：`batch_update_schedule_type` 的页面请求升到 A：`forceAsync` 布尔、`adsData[].adId` 类型、`schedule.scheduleType` 整数、`endTime`（Unix 秒是数字还是文本，是不是当天 23:59:59 北京时间）；对话框打开时的 POST `get_custom_ad_info`（体 `{adIds, needLastCost}`）的请求与应答，从而核对「整体支付ROI」过滤标志 `authorPureBlockHitGray` 在列表行还是详情里（命令读的是详情，来源没验证）；并确认 T1 所在的商品自选页签的批量栏确有「更多 › 修改投放时间」。预期被拦的写 POST `/ad/api/pmc/v1/batch_update_schedule_type`，体 `{forceAsync, adsData: [{adId, schedule: {scheduleType, endTime}}]}`（具体日期时 `scheduleType` 是 STARTEND 值，工具里是 2）；放行的读 POST `/ad/api/pmc/v1/get_custom_ad_info` 及其应答进录像。命令真实改过一次结束日（只改结束日，读回开始日没变），升级的是「与页面一致」。
- **级别理由与漏出时**：R1：改的是 T1（一次性）的结束日；请求不带开始日期，真实改过一次结束日、开始日没动；按命令设计可逆（写回原日期），但真实执行只验过把结束日往后改，往前改没有真实验过。漏出时：`plan-edit-schedule --id <T1> --to <原结束日> --from <新结束日>`；读回开始日没动（命令会用 `CHANGED_WITH_SIDE_EFFECT` 报开始日变化）。
- **前置**：T1；先记 T1 的原结束日与开始日（`campaign-detail`）；T1 已按顺序由工具暂停。
- **拦不到 · 未知**：日期选择器的控件形态没见过（自绘 div 还是 `input[type=date]`，驱动能点前者、不能 `type` 后者）；批量栏会列出所有勾选的行，只勾 T1；若页面的批量栏对 T1 不给「修改投放时间」入口，这条没有流程可抓——那本身就是答案；`forceAsync` 的 >10 路径 W 已列；没有整页网，只有路径网。
- **排位**：批量栏的第二种写，可逆；给出命令里「全店托管页签挡不住」那一条的线上印证的一半。

#### QP-E09　启动：预检与确认框

- **命令 · 编号**：`qianchuan plan-switch`（启动）· QC-05 / 07
- **级别 · 驱动 · 对象**：R2 · 不需要 · 工具新建 T1（已暂停）
- **页面与窗口**：`/uni-prom` 商品自选 · 控成本视图，T1 的行（此时 T1 已暂停）。窗口 B2：`--block <W> --block-writes --arm-after 120 --seconds 240 --with-values`。`[ARMED]` 之前：搜索找到 T1，点它行上的开关——预检 POST 发出并通过（页面在确认框前问的同一个问题，不改状态），弹出启动确认框，先不点确认；等到 `[ARMED]` 出现之后再点确认（被拦）。预检的答案若不是通过，页面会给出原因而不弹确认框——那同样是要的答案，不要换对象重试。
- **得到什么**：`plan-switch --to on` 的页面形状（`optType` 取启动值）；启动前的 POST `preCheckOperation` 的请求与应答——工具只在真实运行里消费过预检应答并判「通过」，没有存档，页面自己的 `availableType`、`optUnavailableReason`、`authTypeChange`、`isShopOfficialUserChange`、`preCheckDowngradeRes` 在线上的形状没见过；确认框的原话（与命令的 `platformEffects` 对照）。预期放行 POST `/ad/api/creation/v1/ad/preCheckOperation`（体 `{adId, optType: 2}`——预检自己的枚举，与批量操作的启动值不同）；被拦（写）POST `/ad/api/pmc/v1/batch_update_operation`，单条形状，`optType` 为启动值（工具里是 1）。预检在武装前发出，所以通过。
- **级别理由与漏出时**：R2：启动有平台副作用：页面确认框原话「受到互斥影响的标准投放计划将会暂停（可手动恢复），小店随心推订单将被终止，终止后不可恢复」。工具真实启动过一次未来开始的测试计划，只对 26 条现有推商品计划做过指纹对照，没有检查标准推广与随心推订单，所以「未来开始的启动没有副作用」没有被证明。漏出时：立刻 `plan-switch --id <T1> --to off`（暂停，可逆）；用 `uni-campaigns` 四视图对 26 条现有计划做指纹对照；标准推广与随心推订单由你在页面里看（工具不读）；被终止的随心推订单无法恢复。
- **前置**：T1 已暂停（由工具暂停，真实写入，已约定）；你书面接受「启动的副作用」；两段式的偏离你要同意。
- **拦不到 · 未知**：`[ARMED]` 之前只有 W 兜底；点确认时页面若还发别的 POST 读，被整页网拦下会让页面不发写（安全的失败，得不到体）；「不再提醒」标记；批量栏的启动页面不问预检、不确认（本条目只做行开关）。
- **排位**：R2 里最先做：只有一个写、工具真实启动过一次，所以这次主要换来预检的线上形状；放在窄写（R1）之后，且要你对副作用点头。

#### QP-E10　改投放时间（长期投放）

- **命令 · 编号**：`qianchuan plan-edit-schedule` · QC-08
- **级别 · 驱动 · 对象**：R2 · 不需要 · 工具新建 T1（已暂停）
- **页面与窗口**：与 QP-E08 同一个对话框，窗口 B2：`--block <W> --block-writes --arm-after 120 --seconds 240`。`[ARMED]` 之前：勾 T1 → 更多 → 修改投放时间 → T1 一行选「长期投放」（`get_custom_ad_info` 在这时放行）；`[ARMED]` 之后点确认（被拦）。
- **得到什么**：页面对「长期投放」发什么：`scheduleType` 取长期值，`endTime` 是不是「今天 23:59:59」（页面代码里 `dayjs(undefined)` 是现在，命令照发同一个值，没有证据平台忽略它）。回答「命令发出去的东西与页面一致吗」；不回答平台对开始日做什么——那要真实写，另约。预期被拦 POST `/ad/api/pmc/v1/batch_update_schedule_type`，`schedule` 里 `scheduleType` 为长期值（工具里是 1），`endTime` 的值与类型是本次要看的；放行 `get_custom_ad_info`。
- **级别理由与漏出时**：R2：改成长期可能把未来开始的计划改成从今天起投放（创建页把长期叫「从今天起长期投放」），开始日一旦被挪动，工具无法写回；T1 是暂停的一次性计划、不花钱，但这是不可逆的改动。漏出时：`plan-edit-schedule` 写回原结束日（可恢复）；开始日若被挪动不能恢复（命令的 notes 已写明）；读 `campaign-detail` 看 `startTime`；T1 最后本来就要删除。
- **前置**：T1 已暂停；QP-E08 已做并且对话框的操作路径已知；你知道这个流程的风险是开始日。
- **拦不到 · 未知**：`[ARMED]` 之前只有 W 兜底；长期选项的控件（单选还是清空日期）没见过。
- **排位**：与 E08 同一个对话框，但开始日的改动不可逆，风险等级更高，所以单列、放在后面。

#### QP-E11　编辑表单的整计划更新：改名与 AIGC 的页面路径

- **命令 · 编号**：`qianchuan plan-rename`、`qianchuan plan-edit-aigc` · QC-07 / 11 / 06
- **级别 · 驱动 · 对象**：R2 · 不需要 · 工具新建 T1
- **页面与窗口**：`/uni-creation/product`（编辑模式：网址另带 T1 的计划 ID 与 `type=edit` 两个查询参数，以及账户参数；查询串不记）。窗口 B2：`--block <W> --block-writes --arm-after 150 --seconds 260 --with-values`。`[ARMED]` 之前：表单里把名称改成新测试名称（「DY验收取证-计划1-改」；名称校验 POST 读照常通过），把 AIGC 动态创意打开（T1 建时用 `--aigc off`；表单里有这个开关才做），不改别的；`[ARMED]` 之后点提交 / 发布 →（确认框）→ 确认（被拦）。
- **得到什么**：(1) `plan-rename` 的页面原生路径：代码说计划表里没有改名入口（打的 `ad/name/update` 是一个没有调用点的包装函数），页面改名走编辑表单的整计划更新 POST `/ad/api/creation/v1/ad/update` 的 `adName`；线上看到它，`plan-rename`（证据 C，真实改名成功过两次：Codex 那轮与 run 1）才知道页面实际怎么改名、名称在请求体的哪里；(2) `plan-edit-aigc` 在商品自选计划上的页面原生路径（编辑表单的 `enableAigcCreative`，受灰度函数控制）与工具走的卡片接口的差别；(3) 解锁 QC-06 / 09 / 11 里「整表编辑」一整组没有命令的功能所缺的两样：`adDetail` 的应答（读，放行）与 `ad/update` 的整体请求体。预期放行 GET `/ad/api/creation/v1/ad/adDetail`、POST `…/agw/ad/name/isOrderNameExist`、GET `…/material/check-text`；被拦（写）一个 POST `/ad/api/creation/v1/ad/update`，体是表单引擎合并的整计划体：`adId`、`orderId`、`orderInfo.*`（含 `createMultiProductsCreative`、`productChannelMap` / `productTagsMap`）、`boundUserID`、`adName`、`adUpdateInfo.*`（含 `budget`、`ecpRoi2Goal`、`scheduleType` / `startTime` / `endTime`、`enableAigcCreative`、`uniPromDeleteAllMaterials` 等）——要看的是改一个字段时其他字段是不是全在体里。不应出现 `ad/name/update`。
- **级别理由与漏出时**：R2：这是整计划更新：漏过去的话是用整张表单的值覆盖 T1（一次性、未来开始），不只是改名；AIGC 一旦打开，命令关不回去（`restorable` 为 false，只能在这个表单里关）；`uniPromDeleteAllMaterials` 一类字段发错会清素材；没有人见过这个请求，后果不能预先枚举。漏出时：读 `campaign-detail --id <T1>` 对照改前（名称、预算、ROI、起止、商品、AIGC）；名称用 `plan-rename` 改回（工具改名真实成功过）；AIGC 已开则只能在页面的编辑表单里关；其余字段若被改，编辑表单手改回；T1 最后本来就要删除。
- **前置**：T1（`--aigc off` 新建，未来开始；是否已暂停不影响编辑页）；QP-E02 已看过这套表单的读；T1 的现状先用 `campaign-detail` 记下；两段式的偏离你要同意。
- **拦不到 · 未知**：`[ARMED]` 之前只有 W 兜底（编辑页有没有自动保存没见过）；提交时若还有 POST 读，被整页网拦下会让页面不发写（安全的失败）；账户若有编辑被锁的标志（`editOperation.editable` 为 false），表单提交不了；表单里没有 AIGC 开关时只验名称；录像含整张计划体（商品、素材标识），只放证据目录。
- **排位**：R2 里信息量最大：同一个整体请求同时回答改名的真实路径、AIGC 的页面路径和整表编辑的缺口；但后果不可预枚举，所以放在窄写之后、删除之前（漏过去也不会让 T1 消失）。

#### QP-E12　删除：行内与批量

- **命令 · 编号**：`qianchuan plan-delete` · QC-07
- **级别 · 驱动 · 对象**：R2 · 不需要 · 工具新建 T1、T2
- **页面与窗口**：`/uni-prom` 商品自选 · 控成本视图，T1 / T2 的行；行末的操作菜单；批量栏在勾选后出现。T1 / T2 已经没有别的用途时才做，是对象清单里最后一个。窗口 B2：`--block <W> --block-writes --arm-after 120 --seconds 200 --with-values`。`[ARMED]` 之前搜索让 T1、T2 同时在页面上（删除没有预检、没有 POST 读，所以可以武装，行必须已在页面）；`[ARMED]` 之后：T1 行的操作菜单（悬停「更多」）→「删除」→ 确认框 → 确认（被拦）；勾 T1、T2 → 批量栏「删除」→ 确认（被拦）。
- **得到什么**：`plan-delete` 的两种页面形状升到 A：行内（`optType` 为删除值、无 `isBatch`）与批量栏（带 `isBatch`）；行删除确认框的原话（「删除后不可恢复」「商品及其自选素材会自动加入全店探索范围」）；头与签名。预期两个被拦的 POST `/ad/api/pmc/v1/batch_update_operation`，`optType` 为删除值（工具里是 3）；单条无 `isBatch`，批量有。命令真实删除过（单条、批量两条），升级的是「与页面一致」。
- **级别理由与漏出时**：R2：删除不可恢复，页面写明商品自选计划删除后商品及其素材自动加入全店探索范围（账户有一个全店托管计划，这可能让商品开始被探索投放、花钱）。对象是一次性的 T1 / T2，漏过去只是提前删了本来要删的东西，但按等级定义删除算 R2。漏出时：无法复原；读 `campaign-detail --id`（`adDeliveryType` 为已删除）确认；对 26 条现有计划与那条全店托管计划做指纹对照，看有没有被新纳入商品的迹象；T2 若没被删，照原计划用 `plan-delete` 删。
- **前置**：T1 / T2 的其它条目都做完；你知道它是删除；已有 QP-E07 的经验（行、批量栏怎么点）。
- **拦不到 · 未知**：「不再提醒」标记；批量栏超过 10 个走异步（W 已列）；被拦后页面可能自己刷新（POST 读被整页网拦下，表格出错，无害）。
- **排位**：最不划算的窄写：真实删除已经成功过两种形状，剩下的只是与页面一致；等级 R2；放在最后一个对象类条目。

#### QP-E13　直播全域计划的创建体

- **命令 · 编号**：`qianchuan plan-create-uni-live` · QC-03 / 06
- **级别 · 驱动 · 对象**：R2 · 不需要 · 你点名抖音号（三个只读条件）
- **页面与窗口**：`/uni-creation/live`（推直播间新建页；带账户参数）。窗口 B2：`--block <W> --block-writes --arm-after 150 --seconds 260 --with-values`。`[ARMED]` 之前：选你点名的抖音号（须通过页面的资格规则；已有直播全域计划的抖音号页面拒绝），填日预算（页面下限）、控成本的 ROI 目标、投放时间、智能优惠券与 AIGC 按约定，确认框里的红包 / 充值 / 好物直付控件不点；`[ARMED]` 之后点「发布计划」→ 确认（被拦）。
- **得到什么**：创建体第一次被页面自己的请求对照：命令头注释里标着「假设」的四件事——`orderChannel` 取 Local、URL 追踪 `{aavid}`、计划名按北京时间生成、没有额外白名单字段——以及整个体的键序、类型、`deepExternalAction`（控成本是否 576）、成本项、`dailyDeliverySeconds` 是否出现；头与签名；确认框原话（与 `platformEffects` 对照）。这是模块里从没执行过、假设最多的写命令。预期被拦一个 POST `/ad/api/creation/v1/ad/create`（直播版，体与推商品不同）；放行打开 / 填写时的读（`user/info`、`get-whitelist`、`get-aweme-list-v2` 的 `marGoal` 2、下单风控 `order_create`）。
- **级别理由与漏出时**：R2：漏过去会新建一个直播全域计划并按平台规则开始投放、花钱；确认框原话：该抖音号的标准直播计划暂停（可手动恢复）、小店随心推直播订单终止（不可恢复）；没有反向写。账户当前没有任何直播投放（`has-pc-delivery` 的直播标志全是 false），平台副作用多半没有对象可碰，但这是推断。漏出时：新计划的 ID 用 `qianchuan uni-live-campaigns`（读，按抖音号搜）找回；`plan-switch --id <新计划> --to off`（暂停；直播计划的启动要过更严的预检，暂停本身可以）；`plan-delete` 不处理直播计划，只能在页面里处理；随心推直播订单的终止无法恢复。
- **前置**：三个只读条件缺一不可：(a) `qianchuan aweme-accounts --goal live` 显示你点名的抖音号通过资格；(b) `uni-live-campaigns` 对这个抖音号没有直播计划（页面规则：一个抖音号一个直播全域计划）；(c) `plan-create-uni-live` 的预览（不带 `--execute`）没有被页面规则拦下。有一条不成立，本条目作废，不要为满足它去改账户。抖音号 ID 放仓库外；无测试对象。两段式的偏离你要同意。
- **拦不到 · 未知**：`[ARMED]` 之前只有 W 兜底；创建成功后的「好物直付智能引导」手机验证（短信）只在创建成功后出现，被拦下就不会出现；放量选项本条目不选（放量创建的三个读没抓过）；账户在「星选素材」白名单里的抖音号命令直接拦下，页面表单可能多出命令没有建模的字段。
- **排位**：R2 里信息量最高：从没执行过、假设最多，真实创建之前先看页面自己的请求，最能避免一次浪费或出错的真实创建；有条件，不满足就退回不抓表。

#### QP-E14　放量创建体

- **命令 · 编号**：`qianchuan plan-create-uni-product`（`--bid nobid`）· QC-06
- **级别 · 驱动 · 对象**：R2 · 不需要 · 放量白名单、你点名商品
- **页面与窗口**：`/uni-creation/product`；投放方式选「放量」。窗口 B2（同 QP-E15）：`--arm-after 150`；`[ARMED]` 之前选抖音号、选一个选择器允许的商品、投放方式选放量、预算取页面建议区间内的值、看到权益预估出现；`[ARMED]` 之后点「发布计划」→ 确认（被拦）。
- **得到什么**：放量的页面自己的创建体：没有 `ecpRoi2Goal`、`deepExternalAction` 为 576、`deliveryExtra` 的五个字段与 `get-suggested-estimate` 的应答是否逐项相同、AIGC 受 `enable-nobid-aigc` 约束；放量三个读（`get-suggested-budget`、`get-suggested-estimate`、`enable-nobid-aigc`）的请求与应答——前两个现在只有页面代码（C 级），第三个已有抓包。放量创建从没真实执行过。预期被拦 POST `/ad/api/creation/v1/ad/create`（放量体）；放行放量的三个读。
- **级别理由与漏出时**：R2：同 QP-E15：漏过去会新建一个放量计划并投放、花钱，互斥副作用同上；放量的预算与权益预估规则只有页面代码，请求没人见过。漏出时同 QP-E15：暂停新计划、对 26 条现有计划做指纹对照、随心推订单无法恢复；放量计划页面不允许编辑，暂停与删除是否可用没有验证（放量创建从没真实执行过，`plan-create-uni-product` 的头注释写明放量创建「remains unverified on the real platform」，新计划按平台规则开始投放、花预算），所以漏出的可能是一个停不下来的在花钱计划。
- **前置**：有条件：`account-features`（读）显示放量白名单标志 `hitProductNobidAllowList` 为真，且新建页能选放量（账户已有放量计划不代表在白名单里）；一个选择器允许的商品；无测试对象；你书面接受创建的副作用；两段式的偏离你要同意；**新计划必须是未来开始（开始日晚于今天），并且先确认 `plan-switch` 能暂停一条放量计划（此前没验过；要验只能在一条放量计划上暂停，而现有计划一条都不碰、工具又没建过放量计划）；两条做不到，本项不做**（第八节 12 已把它列入默认不做）。
- **拦不到 · 未知**：同 QP-E15；放量创建里 `get-suggested-*` 的形状只有页面代码，页面若用别的路径读，不在 W 里也不影响（它们是读）。
- **排位**：从没执行过，信息量高于控成本创建；有白名单条件，所以排在 E13 之后。

#### QP-E15　控成本创建体与页面的一致性

- **命令 · 编号**：`qianchuan plan-create-uni-product`（控成本）· QC-06
- **级别 · 驱动 · 对象**：R2 · 不需要 · 你点名抖音号与商品
- **页面与窗口**：`/uni-creation/product`（带账户参数）。窗口 B2：`--block <W> --block-writes --arm-after 150 --seconds 260 --with-values`。`[ARMED]` 之前：选你点名的抖音号与一个选择器允许选的商品，投放方式控成本，日预算取页面下限，ROI 取约定值，未来开始 + 结束，智能优惠券按约定（建议与前几次一致；开启是发券功能，要单独约定），AIGC 关，名称「DY验收取证-创建」；`[ARMED]` 之后点「发布计划」→ 确认发布（被拦）。确认框里的红包 / 充值横幅不点。
- **得到什么**：商品控成本创建体与页面的一致性：键序、类型、AIGC 键、`budget` 文本、`ecpRoi2Goal` 数字、时间字段；头与签名（页面有没有 `X-CSRFToken`、`qc-sid`；工具的真实创建按代码读都没带 `X-CSRFToken`，平台照样受理）；确认框原话；创建前后页面自己读的全套。预期被拦一个 POST `/ad/api/creation/v1/ad/create`，查询 `aavid` + `gfversion`，体是表单引擎合并的整体（键序与类型与工具预览的 `bodyPreview` 逐项比）；放行页面填写时的读（`user/info`、`get-whitelist`、`get-aweme-list-v2`、`get-product-detail`、`isOrderNameExist`、`check-text` 等）。四次真实创建都被平台受理并独立读回，所以升级的是「与页面一致」。
- **级别理由与漏出时**：R2：漏过去会新建一个计划并立刻按预算投放（未来开始的按平台规则不应花钱）；确认框原话：互斥的标准计划暂停（可手动恢复）、小店随心推订单终止（不可恢复）、已在全店托管计划里的商品被新计划接管；Codex 的第一次真实创建就因互斥被平台以 3001 拒绝过。漏出时：立刻 `plan-switch --id <新计划> --to off`（新计划 ID 用 `uni-campaigns` 按名称找）；再按约定 `plan-delete`（不可恢复，单独约定）；对 26 条现有计划与全店托管计划做指纹对照；随心推订单的终止无法恢复，由你在页面里看。
- **前置**：你点名的抖音号与一个选择器允许选的商品（先做 QP-E02 看灰置原因；最好是当前没有任何全域 / 随心推计划的商品）；名称带「DY验收」；无测试对象（被拦就没有新计划）；两段式的偏离你要同意；你书面接受创建的副作用。
- **拦不到 · 未知**：`[ARMED]` 之前只有 W 兜底；提交时若还有 POST 读，被整页网拦下会让页面不发写（安全的失败，得不到体）；创建成功后的「好物直付智能引导」手机验证只在成功后出现，被拦就不会出现；计划数量闸门（灰度）与商品选择器的限制由页面先拦，页面不让点发布时就没有请求可抓。
- **排位**：四次真实创建都成功，对照页面一致性的边际信息最少而副作用最重，排最后；你不愿冒险时，用「下一次真实验收里带整条应答存档」代替它。

#### 千川·计划族：不抓

| 项 | 为什么不抓（级别 R3） |
|---|---|
| `qianchuan plan-create-shop`（全店托管新建）页面自己的创建请求 | 页面对本账户不给创建入口：账户已有全店托管计划（`hasUndeletedAd` 为真，`get-config-v2` 没有 `createInfo`，每份抓包都如此），页面的卡片与「删除过计划」提示条都不出现，命令按同样的规则拦下，真实只读预览 0 写。要看页面自己的请求，需要另一个没有全店托管计划的店铺；不要为此删现有的在营计划。取公开前端代码补读 B 级不是 capture，可另做 |
| `qianchuan plan-edit-hours`（推直播间放量的每日投放时长），以及 `plan-switch` / `plan-budget` / `plan-roi` 在推直播间行上的页面请求 | 没有对象：行内编辑器只在推直播间 · 放量行出现；账户没有推直播间投放（`has-pc-delivery` 的直播标志全是 false），工具又不能新建直播放量计划（放量直播创建没实现，缺每日时长、权益预估、预算建议三个应答）。没有行可点；读回字段（推直播间详情里有没有 `dailyDeliverySeconds`）也要有一条真实的直播详情才能答 |
| `plan-edit-aigc` 的页面点击路径（推直播间 / 推商品全店托管横幅里的「开启AIGC动态创意」卡片按钮，写路径 `batch-update-aigc-creative-status`） | 卡片只在这两个横幅里，工具能新建的商品自选计划没有这个动作（设置在编辑表单里）；能出现卡片的只有账户里已有的在投计划，对它们点一下，漏过去就是一次不可复原的 AIGC 开启，而现有 26 条计划一条都不碰。QP-E03 只读核对卡片在哪些计划上出现；QP-E11 抓商品自选计划的页面路径（编辑表单）。第二批真实执行已经证明这个接口对工具自建的商品自选计划受理，但不证明页面在那个页签有这个动作 |
| `async-plan-pause`、`async-plan-delete`、`async-plan-delete-inefficient` | 未评估，放在 QT 的不抓表里（理由见 4.2）；W 里已列 `batch_update_ad_opt_status`、`batch_delete_ad`、`BatchDeleteInefficientPlan`（异步暂停、异步删除、一键删除低效计划）和 `create-uni-prom-assist-task`（一键起量，同一张计划表上的另一个写）；`batch-update-async` 在包里出现过、用途没证实 |
| 本模块所有写命令的应答（`results[].flag`、`status`、`isAsync`、拒绝原话的形状） | 被拦下的请求没有应答：capture 只能看到页面发什么，看不到平台答什么。应答只能来自真实执行并保存整条应答（`e749c45` 起的验收脚本才存；第一批脚本只存每步摘要，之后的运行里没有本模块的命令），所以本模块的写应答至今一个都没存档。要 A 级应答，只能在下一次真实验收里带整条应答存档，每次真实执行另行约定 |

#### 千川·计划族：模块备注

1. **W（已知的写路径网）**：本模块所有拦截都挂它，不只挂本次要学的那条，这样误点别的写控件也被拦：`--block` 的 14 个子串——`batch_update_operation`、`batch_update_ad_opt_status`、`batch_delete_ad`、`batch-update-async`、`batch_update_budget`、`update_uni_promotion_roi`、`/ad/name/update`、`batch_update_schedule_type`、`batchUpdateAdDailyDeliverySeconds`、`batch-update-aigc-creative-status`、`/creation/v1/ad/update`、`/creation/v1/ad/create`、`create-uni-prom-assist-task`（一键起量，`boost-start` 的写，花真钱、不可退，R3）、`BatchDeleteInefficientPlan`（一键删除低效计划，不可撤销）。路径来自各交接读到的前端代码与各命令源码的头注释：异步暂停 `batch_update_ad_opt_status`、异步删除 `batch_delete_ad` 在 `/ad/ecom/marketing/api/v1/promotion/` 下，一键删除低效计划在 `/ad/api/pmc/agw/` 下，一键起量在 `/ad/api/pmc/v1/uni-promotion/ad/` 下；`batch-update-async` 在包里出现过、用途没证实。前两个异步子串属 `/ad/ecom/marketing/api/` 一族，按 4.2 备注 1 的说法，按名字拦会先拦下它的 HEAD 握手，所以它们只当安全网。**W 不是已证明的全集**：页面若走 W 以外的路径，那一下不会被路径网拦，所以每次抓完都看 `notBlocked`。
2. **每次抓完的收尾核对**（会点东西的条目都做）：看 `notBlocked` / `escaped` / `notFailed` 与 `[UNCOVERED]` `[RELEASED]` `[ESCAPED]` `[NOT_COMPLETE]`；用 `campaign-detail --id <T>` 独立读被点对象（开关、预算、ROI、名称、起止日、`adDeliveryType`）；用 `uni-campaigns` 四个视图（`--view` product / shop × `--bid` custom / nobid）对 26 条现有计划做指纹对照（名称、目标、出价方式、预算、ROI、起止、商品、开关）；读回命令带 `DY_EXPECT_*` 的期望，来自有出处的身份基线文件、不来自当前应答。比较办法见第二节 20；`blockedRaw` 的格式与 `tools/summarize-captures.mjs` 吃的 `--with-values` 文件不同，没有核对它能不能直接吃。
3. **整页网与 POST 读**：武装之后这个标签页的 POST 读也失败——表格自己的 `list-required` / `list-summary` 刷新、搜索与翻页、启动前的 `preCheckOperation`、批量栏改投放时间的 `get_custom_ad_info`、创建 / 编辑表单里的 `get-product-detail`、`isOrderNameExist`、`roi2-goal/batch-get-suggestion`。后果：(a) 武装之后不能再搜索 / 翻页，要点的行必须在 `[ARMED]` 之前就在页面上（表格默认排序与页大小没验：新建的计划可能不在第一页，行文字里有没有计划 ID 也没验，QP-E04 回答，ID 不在就用唯一的测试名称）；(b) 要靠 POST 读才能走到写的流程不能整个放在武装窗口里。
4. **两段式**见第二节 12；本模块用它的是 QP-E03、E07、E09 至 E15。
5. **localStorage**：计划表的「不再提醒」标记（`uni_prom_video_single_delete`、`uni_prom_shop_single_delete`、`uni_prom_video_delete`、`uni_prom_shop_delete`、`uni_prom_video_pause`、`uni_prom_live_pause` 等）勾过之后点击直接发请求、没有确认框，所以不能靠「先出对话框、点取消」当保险；操作者与脚本都不要勾「不再提醒」。视图页签的偏好也存在 localStorage，切视图会改它，收尾切回；工具开的标签页与操作者的标签页共用这些。
6. **录像文件**：路径网与整页网的录像含请求体、查询里的账户参数与未被识别为凭据的头值（`qc-auth`、`qc-sid`、`qc-key`、`qc-date` 的值不在凭据名单里，会留在文件里；`X-CSRFToken` 的值被丢掉、名字留着）；`--with-values` 还含应答。文件只放证据目录。
7. **工具与页面的头差异**（按源码读，不是线上）：本模块的写命令用 `qianchuanContext`，它不返回 csrf，所以 `X-CSRFToken` 不带，`qc-sid` 也不带；页面的请求层对每个请求都带 `X-CSRFToken`（同应用页面自己的 POST 抓包里有这个头名）。真实执行里平台照样受理了这些写，所以至少对这 8 条命令用到的 7 个端点它不是必需——但这是「没带也成功」，不是「页面的请求就是这样」。每个写抓包都要把头名与工具的头名逐个对。
8. **页面自己的非 GET**：`/uni-prom` 加载时 10 个加外壳 8 个（含 copilot 的 commonPush / pull / data 一类，可能周期性发），在 `[ARMED]` 之后会被反复拦下，这是正常的。千川没有 `LOGOUT_PAGES` 条目，页面没见过打开即登出；`capture --url` 对千川页面不需要 `--allow-logout-page`。
9. **驱动**：每个脚本——步骤只看的也一样——都要 `--block-writes` 与 `--out`、不带 `--keep-tab`；只在 `--url` 开的标签页里点、只在 `[ARMED]` 之后运行（`capture --script`，已并入 main，以 `capture --help` 为准；驱动没在真实站点上跑过）。含 POST 读的流程驱动版走不通，所以 QP-E06 至 E15 的主方案是人手，驱动版是可选项。
10. **三处没验**：表格默认排序与页大小（新建的计划是否在第一页）；行文字里有没有计划 ID；有头 Chrome-Debug 里隐藏标签页的行为。它们分别由 QP-E04、QP-E01 回答，在此之前每个条目的操作都是草稿。
11. **范围**：本模块只含 11 条写命令；千川其余的写（素材 / 标签 / 报表 / 定向包 / 自动规则 / 一键起量 / 异步批量）在 QT。
12. **创建页的空闲窗口**：QP-E11、E13、E14、E15 是 R2，在创建页（`/uni-creation/product`、`/uni-creation/live`）上；这两个页面没在武装下打开过（QP-E01 的 `/uni-prom` 与 QT 各条的工具页都不能代替，QP-E02 的窗口 C 没有整页网）。按第三节 R2 的要求，先在这两个页面各做一次空闲窗口 A（`--block-writes --arm-after 20 --seconds 60`，不点、不输入，带账户参数）并读过它的 `[UNCOVERED]`，再谈这几项；做不了的不排期。

### 4.2 千川·素材 / 定向包 / 报表 / 规则族（前缀 QT）

**范围**：25 条写命令——素材 5（`qianchuan material-delete`、`material-rename`、`material-tag-create`、`material-tag-delete`、`material-tags-set`）、素材上传与起量 4（`asset-upload-image`、`asset-create-atlas`、`boost-start`、`boost-stop`）、报表与异步 6（`report-download-delete`、`report-download-regenerate`、`report-export-submit`、`async-plan-pause`、`async-plan-delete`、`async-plan-delete-inefficient`）、定向包 6（`audience-package-create`、`-update`、`-delete`、`-bind`、`-unbind`、`-copy`）、自动规则 4（`auto-rule-create`、`-update`、`-switch`、`-delete`）。

**现状**：5 条已有命令自己的真实记录（A，已遮），不再抓：`asset-upload-image`、`asset-create-atlas`、`material-tag-delete`、`report-download-delete`、`audience-package-delete`。9 条有抓包条目：`material-tag-create`、`report-export-submit`、`audience-package-create`、`report-download-regenerate`、`audience-package-copy`、`audience-package-update`、`material-rename`、`material-tags-set`、`material-delete`。11 条不抓（见不抓表）。两件事先于一切：标签管理、图文库、下载任务三个路由从没被工具在真实标签页里加载过（QT-E01 先验）；拦截没在这里量过。本模块的条目大多**不要求工具先建对象**（写被拦下时什么都不会新建；拦截没在真实站点量过，所以仍按「可能漏出」定级并读回）；要对象的条目共用的对象在模块备注 7。

| 条目 | 命令 · 稳定编号 | 页面 | 级 | 驱动 | 对象 | 得到什么 |
|---|---|---|---|---|---|---|
| QT-E01 | （无）· QC-10/12/15 | 四个页面：定向包管理 `/tools/audience-package/package-manage/pkg-manage`、标签管理 `…/creative-management/tag-library`、图文库 `…/atlas-library`、下载任务 `/tools/task-center/download-task` | R0 | 不需要 | 无 | 路由在不在、每页加载时的非 GET、`complete: true` 够不够得着、`--block-writes` 在有头 Chrome-Debug 上按不按设计工作 |
| QT-E02 | （无）· QC-10/12/15 | 同四页 | R0 | 需要 | 无 | 四次「打开再取消」：弹窗结构；POST 读在整页网下会失败（决定 QT-E04 的拦截方式）；定向包表单在不在同一个标签里 |
| QT-E03 | `material-tag-create` · QC-10 | 标签管理 | R1 | 需要（人手版可） | 无（写被拦下） | 第一个写：用最便宜的写校准抓包本身；页面请求的头集合 |
| QT-E04 | `report-export-submit` · QC-15 | 下载任务 | R1 | 需要（人手版可） | 无（写被拦下） | 导出提交的页面请求，四个组合 |
| QT-E05 | `audience-package-create` · QC-12/13 | 定向包管理的新建表单 | R1 | 不需要（人手为主） | 无（写被拦下） | 复杂定向字段的请求形态 |
| QT-E06 | `report-download-regenerate` · QC-15 | 下载任务 | R1 | 需要 | 工具新建 K（导出任务） | 重新生成的请求；GET 形状的写按名字拦得住吗 |
| QT-E07 | `audience-package-copy` · QC-12 | 定向包管理 | R1 | 需要 | 工具新建 P（基础包） | 页面「复制」保存的请求与命令预览对照（命令被平台拒绝过） |
| QT-E08 | `audience-package-update` · QC-12 | 定向包管理，P 的「编辑」 | R1 | 不需要（人手为主） | 工具新建 P | 编辑表单保存的请求（复杂字段） |
| QT-E09 | `material-rename`、`material-tags-set` · QC-10 | 图文库、图片库 | R1 | 需要 | 工具新建素材组 | 图文改名、图文加标签、图片去标签的请求 |
| QT-E10 | `material-rename`、`material-tags-set`、`material-delete`（视频）· QC-10 | `/tools/creative-management/video-library` | R2 | 需要 | 你手动上传的可丢弃视频 | 视频三条分支的请求 |

#### QT-E01　四个页面各一次空闲窗口

- **命令 · 编号**：无（不升级任何命令，不算覆盖）· QC-10 / 12 / 15
- **级别 · 驱动 · 对象**：R0 · 不需要 · 无
- **页面与窗口**：四个页面各跑一次（只写路径）：`/tools/audience-package/package-manage/pkg-manage`（定向包管理列表，已加载过，先跑它校准工具）、`/tools/creative-management/tag-library`（标签管理）、`/tools/creative-management/atlas-library`（图文库）、`/tools/task-center/download-task`（下载任务）。页面上不需要有任何对象，空列表即可。窗口 A：`--block-writes --arm-after 20 --seconds 50`，不带 `--keep-tab`、`--reload`、`--with-values`；`[ARMED]` 之后只等。这四页加载时都会发 `send-self-customer-award`（第五节「选哪一页」），要不要加 `--block send-self-customer-award` 由第八节 1 决定。驱动接好后可另加一个只含 `survey`（`max` 120，不加 `reveal`）的脚本读 `iframes`、`dialogCount`、控件标签，这是写后面脚本的依据，不是本条目必需的。
- **得到什么**：不产生任何命令的请求证据，但决定后面九个条目做不做得成、用什么拦截方式。回答四件事：① 路由：标签管理、图文库、下载任务三条路由只来自前端代码与交接文档的转述，工具从没在真实标签页里加载过它们（定向包管理页 2026-09-28 与第二批都加载过），要确认能加载、没有被带到登录页、没有触发登出（`[LOGOUT_CALLED]`，退出 77）；② 每页加载时发出的请求清单（方法加路径，只有名字）和空闲窗口里页面自己还在发的非 GET（心跳、轮询、埋点）；③ 覆盖面：`blockWrites.uncovered`（共享 worker 或 service worker、别的千川标签页、跨进程 iframe）、`websocketFrames`、`escaped`、`beforeArming`，以及 `complete` 在千川页面上有没有可能为 true——只要有别的千川标签页或常驻 worker 它就恒为 false，后面所有写条目的「没有写出去」就只能靠事后独立读回来判断；④ 这是 `--block-writes` 第一次在真实平台、有头 Chrome-Debug 上运行（实测只在无头 Chrome 154、本机 http 回环上做过），在这里出问题不花任何东西。预期没有我们的写，只有页面自己的加载请求：GET 读（下载任务页按代码预期有 `task/download/list`、`task/download/tags`、`task/update/frequency`，没抓过）；以及 2026-09-28 抓包里每个千川工具页都发的非 GET：`check_adv_pop_up`、`get-repair-pack-info`、`list-summary`、`batch-get-activity-hit-info`、`send-self-customer-award`，有的页面还有 `popup_frequency`、`resign-validation`、copilot 的轮询 POST。`beforeArming` 里的已到平台（页面自己的行为）；之后的被拦下、记入 `blockedRaw`。
- **级别理由与漏出时**：R0：不点、不输入，没有对象被碰；拦截只会拿掉请求，不会制造请求。页面自己的初始化 POST（包括一个叫 `send-self-customer-award` 的领奖励调用）不论有没有 capture 每次访问都会发，不由本条目引起。唯一的不确定是拦截在这个环境里没量过，这正是先做它的原因。标签管理、图文库、下载任务三页从没被工具加载过，登出风险未知，按 R0-点 逐页问你（第三节）；定向包管理页加载过两次，是 R0-看。漏出时无对象可复原；若 `escaped` 或 `notFailed` 里出现不是已知初始化或埋点的业务非 GET，立刻停整个战役，只读读回它名下的对象类别（标签库、下载任务、定向包），把它写进结论。
- **前置**：千川登录有效。`dy doctor --site qianchuan` 只报第一个就绪千川标签页的路径与登录状态，不数标签页；窗口前由操作者自己数一下千川标签页：操作者自己的千川标签和第二批 `--keep-tab` 留下的定向包管理标签（现在在不在没有记录）都会在武装时被点名为 `[UNCOVERED] other tab of the site`，事先列出，不关、不导航操作者的；决定是请操作者在窗口期间关掉自己的千川标签（让 `complete` 有机会为 true），还是接受这一项并靠独立读回。身份：`dy session identity --site qianchuan` 带期望（来自基线文件，不是刚读到的应答）。不需要工具新建的对象。
- **拦不到 · 未知**：别的标签页、共享 worker 或 service worker、WebSocket（千川页面带 copilot 一族，有没有常驻 worker 或 WebSocket 未知，这次就是量它）；`--arm-after` 之前的 POST 已经出去；页面自己 GET 形状的状态变化（`task/update/frequency` 按代码是页面刷新间隔的读取，名字像更新，没见过应答）整页网拦不住；窗口期间不要在任何标签上跑别的 `dy` 命令；千川没有适用的 `LOGOUT_PAGES` 条目，但页眉账号卡有「退出登录」控件，任何脚本都不碰页眉。
- **排位**：「先只看」：零对象、零点击、每页 50 秒，同时回答后面一切取决的三个问题——路由在不在、`complete: true` 够不够得着、`--block-writes` 在这台有头 Chrome-Debug 上会不会按设计工作。驱动的设计也要求第一次上真站点先做只有 `survey` 的运行，再做一个无害点击，最后才是写请求的学习。

#### QT-E02　四次「打开再取消」

- **命令 · 编号**：无 · QC-10 / 12 / 15
- **级别 · 驱动 · 对象**：R0 · 需要 · 无
- **页面与窗口**：a) `/tools/creative-management/tag-library`（要有新建标签的按钮）；b) `/tools/task-center/download-task`（要有「新建任务」按钮；按代码，优化师角色 pageRole 515 的登录看不到它，先读 `qianchuan account-info` 看角色）；c) `/tools/creative-management/atlas-library`（要有「新建图文」按钮）；d) `/tools/audience-package/package-manage/pkg-manage`（要有「新建定向包」按钮）。每页一次窗口，窗口 A 加脚本（E）：`--arm-after 20 --seconds 70`，脚本总时限不超过 45 秒，发车前先过 `node tools/driver-check.mjs <脚本> --window-seconds 50`。a) `survey`（`max` 120）→ `click` text=<新建标签按钮，按 survey> → `waitFor` text=<弹窗标题，按 survey> `within` {dialog:true} → `survey` scope {dialog:true} → `click` text=取消 `within` {dialog:true} → `exists` text=<弹窗标题，按 survey> `expect` false。b) 同样，按钮「新建任务」；开弹窗后 `waitIdle`，读结果里那个 POST 读是否被拦、弹窗里的选项有没有加载出来；再点取消。c) 同样，按钮「新建图文」。d) `survey` → `click` text=新建定向包 → `waitFor` 表单标题 → `survey`（读 `iframes`、控件标签、保存按钮的 enabled）→ 不输入、不点保存 → 结束（运行结束时工具先让页面走到 about:blank）。人手版：同样的打开与取消由人在工具打开的标签里做，`survey` 的信息靠人看。
- **得到什么**：四次「打开再关掉」，给后面每个写条目定拦截方式和脚本里点什么：a) 标签管理页的新建标签弹窗（按钮叫「添加」还是「新建标签」，两份代码读法不一致）；b) 下载任务页的「新建任务」弹窗——按代码，选定投放类型时它发一个 POST 读 `getUserConfAndDataSet`（模块配置），在 `--block-writes` 下会失败，这里故意用 `--block-writes` 把它量出来，从而决定 QT-E04 必须用按名字的拦截；c) 图文库的「新建图文」弹窗，为 QT-E09 记控件；d) 定向包管理页的「新建定向包」表单（只打开看，不输入）：它是不是在同一个标签里打开（若在新标签或新窗口里打开，那个窗口不在拦截里）、控件库、有没有原生 select、iframe、画布（决定驱动能不能脚本化，不能就转人工）、在整页网下表单还能不能走到保存按钮（覆盖预估 `audience-estimate` 是 POST 读）。没有任何命令的请求证据。预期不应有任何写请求：a)、c) 预期没有 `[ARMED]` 之后的非 GET；b) 预期被拦下一个 POST 读（模块配置，失败，记在 `blockedRaw`，这就是证据）；d) 预期被拦下 `audience-estimate`（POST 读）之类。
- **级别理由与漏出时**：R0：脚本里没有任何确认、提交、保存、删除的点击：每个脚本发车前过 `driver-check`，并人工核对步骤标签里没有「确定、保存、提交、创建、删除、一键」这类词；四次都在整页网下运行，万一多点一下也被拦。定向包表单只打开不输入。唯一的不确定仍是拦截本身在这里的行为（QT-E01 先验过）。漏出时无对象可复原；若 `escaped` 或 `notBlocked` 里出现业务写（标签库、下载任务、图文、定向包多出对象），先读对应的列表确认，再按 QT-E03、E04、E05 的复原办法处理，并停战役。
- **前置**：QT-E01 四个页面都做完且干净；驱动已接进 `capture`（`--script`），脚本通过 `driver-check`；标签管理、图文库、下载任务三条路由已由 QT-E01 证实；登录角色不是优化师（`account-info` 读）；不需要工具新建的对象。
- **拦不到 · 未知**：驱动从没在真站点上运行过：千川工具页的弹层、下拉、气泡确认的类名、有没有 `role=dialog`、有没有 iframe 或原生 select 都未知，`survey` 要靠这一步；d) 若点「新建定向包」打开的是新标签或新窗口，驱动会停（`WINDOW_OPENED`），新窗口不在拦截里（`[UNCOVERED] window opened by this tab`）——这正是要在写之前查清的事；活动弹窗可能盖住页面（2026-09-28 抓包里有 `check_adv_pop_up`、`popup_frequency`），关弹窗的点击本身会发 `popup_frequency` 一类 POST，在整页网下失败，无害；页眉账号卡有「退出登录」，驱动按标签拒绝（`LOGOUT_CONTROL`），脚本不在页眉里点任何东西。
- **排位**：「再做一个无害点击」：只有打开和关闭，仍然零对象；用 b) 在真实弹窗上量出「POST 读在 `--block-writes` 下会失败」，直接决定 QT-E04 的拦截方式；用 d) 在写之前就知道定向包表单在不在同一个标签里、能不能脚本化。没做这一步就去抓写，等于盲写脚本。

#### QT-E03　标签创建：第一个被拦下的写

- **命令 · 编号**：`qianchuan material-tag-create` · QC-10
- **级别 · 驱动 · 对象**：R1 · 需要（人手版：同一串点击由人做）· 无（写被拦下）
- **页面与窗口**：`/tools/creative-management/tag-library`（标签管理），要有新建标签的按钮；标签库基线读到的总数（`qianchuan material-tags`）在窗口前后必须一致。窗口 B：`--block create-material-tags --block-writes --arm-after 20 --seconds 70`（路径网从一开始就有，整页网在 `[ARMED]` 之后；不带 `--keep-tab`）。脚本（总时限不超过 45 秒，过 `driver-check --window-seconds 50`）：`waitFor` 表格或空状态文字 → `click` text=<新建标签按钮，按 QT-E02a 的 survey> → `waitFor` text=<弹窗标题，按 survey> `within` {dialog:true} → `type` selector=<名称输入框，按 survey> value=`dy-捕获-1001`（编造的测试名，10 个字符、无 emoji，与第二批的 `dy-验收-1001` 不同，免得撞名）→ `click` text=确定 `within` {dialog:true} → `waitIdle` quietMs 800。脚本里没有别的点击。
- **得到什么**：第一次对真实平台抓一个被拦下的写，用最便宜、最容易复原、应答已知的写来校准抓包本身：页面原生请求要与第二批命令自己记下的一致（POST `/ad/api/tool/v1/tag-library/create-material-tags`，体 `tagName`，应答 `data` 里是标签对象加布尔 `existed`）——路径、查询键（`aavid`、`gfversion` 加页面 SDK 补的签名参数）、体的键与键序、体里 `aavid` 的位置，以及请求头的名字（凭据类头的值被 capture 丢掉、名字留下；`qc-auth` 一类不在凭据名单里的头值留在文件里）。按代码，页面的请求层给每个请求加 `X-CSRFToken`（取自 cookie）、`qc-sid`、`qc-record-id`、`qc-tea-project-id` 和 `qc-date` / `qc-key` / `qc-auth`；素材与标签写命令只带后三个、不带前几个，第二批这样被平台接受（VERIFIED_SUCCESS），这次把「页面到底发了哪些头」从推断变成记录——它不证明平台要求哪些头。等级变化：这个请求的页面原生形态 B→A（命令自己的记录本来就是 A）。更重要的是校准：`[ARMED]`、`blockedRaw`、`notBlocked`、`escaped`、`complete` 在真实站点上长什么样；这一步若出现 `[ESCAPED]`、`[RELEASED]`、`[NOT_COMPLETE]` 点名了业务请求，后面所有写条目先停。预期窗口里恰有一个非 GET 业务请求：POST `…/tag-library/create-material-tags`（体 `{tagName, aavid}`），被路径网与整页网拦下并失败，记在 `blockedRaw`，平台看不到它，也就看不到应答（应答形状仍以第二批命令的记录为准）；页面可能提示失败，重试也会被拦。GET 读照常通过。
- **级别理由与漏出时**：R1：拦截若漏过一个请求，结果是标签库多一个名为 `dy-捕获-1001`、没挂在任何素材上的编造名标签，可用 `material-tag-delete` 删掉——这条删除命令真实验证过两次（VERIFIED_SUCCESS）；标签库上限 500，基线很小；没有金额、对外消息或额度。不是 R0，因为它点的是真正的写按钮，而拦截在这个环境里没量过。漏出时：先 `qianchuan material-tags`（读）看有没有 `dy-捕获-1001`；有就 `qianchuan material-tag-delete --name dy-捕获-1001 --execute`（带身份核对；需要一次单独的书面约定，沿用第二批的做法），再读一次确认标签库回到窗口前的基线（第二批结束时是 0，以窗口前读到的为准）；把漏过去记为 `escaped` 并停战役。
- **前置**：QT-E01、QT-E02a 已做且干净；窗口前读 `qianchuan material-tags` 作基线（有操作者自己的标签就记个数，上限 500 离得远）；`dy session identity` 带期望；别的千川标签页看窗口里武装时的 `[UNCOVERED] other tab of the site`（`dy doctor` 不数标签页）；脚本过 `driver-check`。本条目自己不新建任何对象（写被拦下时）。
- **拦不到 · 未知**：通用项见第二节与本模块备注（别的标签、worker、WebSocket、窗口之后页面重试——所以不用 `--keep-tab`）。本条目特有：确认前页面可能先发重名检查（方法未知；若是 POST，整页网会让它失败、弹窗可能因此不让提交——那就去掉 `--block-writes` 只留路径网，这样就只有人手版）；若 `blockedRaw` 里只录到一个 HEAD（防伪握手）而没有 POST，说明路径网拦下了握手，改用只有 `--block-writes` 的运行（HEAD 是读，会放行）；标签管理页的路由与按钮名只来自代码；`blockedRaw` 说被拦下不等于没写进去，必须以独立读回（`material-tags` 总数没变）确认。
- **排位**：第一个写：对象最便宜（一个编造名的空标签）、复原已验证、应答已知，所以抓包本身的任何异常都会立刻看出来；同时给素材与标签这一族写请求的头集合。做完这一步才有理由去抓更贵、更难复原的写。

#### QT-E04　导出任务的提交：四个组合

- **命令 · 编号**：`qianchuan report-export-submit` · QC-15
- **级别 · 驱动 · 对象**：R1 · 需要（人手版可）· 无（写被拦下）
- **页面与窗口**：`/tools/task-center/download-task`：要有「新建任务」按钮和弹窗里的选择（投放类型、维度、营销目标——只对全域投放出现——和日期范围）。按代码，优化师角色（pageRole 515）的登录看不到这个按钮；那样的话这个条目做不成，改去回答角色问题。窗口 C：`--block toolsDownloadTask --block task/download/update --seconds 150`（只用路径网、不加 `--block-writes`：弹窗里读模块配置的 POST `getUserConfAndDataSet` 是 POST 读，整页网下会失败，QT-E02b 先证实；若 QT-E02b 显示弹窗在整页网下照样加载，才加整页网——脚本版必须有整页网，所以只有那时才能脚本化：窗口 B，`--block toolsDownloadTask --block task/download/update --block-writes --arm-after 20`，`--seconds` 相应加长；否则只有人手版）。`task/download/update` 这个子串只匹配任务行上「重新生成」与「删除」的 GET（GET 形状的写，整页网拦不住），不匹配 `task/download/list`；本条目不点它们，它只是同一页上操作者自己的任务行被误点时的安全网。步骤（脚本版与人手版相同，总时限按窗口给）：`waitFor` 表格 → `click` text=新建任务 → `waitFor` text=<弹窗标题，按 QT-E02b 的 survey> `within` {dialog:true} → `survey` scope {dialog:true}（仅第一次）→ 对每个组合：`click` 投放类型选项（全域投放或标准投放）、`click` 维度（分天或汇总）、全域时 `click` 营销目标（推直播间或推商品）→ `waitIdle`（等模块配置读完）→ 日期用弹窗的默认值，不碰日期选择器（自绘选择器常要点格子，两个月并排时驱动会报 `AMBIGUOUS`；要改日期就先 `survey`，再用 `within` 限定）→ `click` text=确定 `within` {dialog:true} → `waitIdle` → 弹窗若仍开着就换下一个组合再点确定，若页面把弹窗关了就重开。人手版同样可行。
- **得到什么**：下载任务页「新建任务」确定时发出的 POST `/ad/api/data/v1/common/statQuery?reqFrom=toolsDownloadTask` 的原生形态，与 `report-export-submit` 构造的逐键对照——命令头注释写明「页面自己的提交请求从没抓过，逐字段对照仍欠着」：体的键与键序（`DataSetKey`、`Metrics`、`Dimensions`、`refer`、`StartTime`、`EndTime`、`Filters`、`IsDownload`、`Extra` 的四个键、`OrderBy` 元素 `{Type, Field}` 的键序、末尾 `aavid`）、`Extra.download_tags` 的取值、查询键、头名。四个组合各抓一次：全域·分天·推直播间（等于第二批命令发过的，作校准）、全域·汇总·推商品、标准·分天、标准·汇总——后三个组合的请求形状线上从没见过（第二批只跑了一个组合；`Metrics` 清单、`Dimensions` 追加项、`OrderBy` 在别的组合里是否如代码所读未知）。看不到：应答形状、导出文件内容、平台对更长区间的拒绝（请求被拦，平台没答）。预期每次点确定一个 POST `statQuery?reqFrom=toolsDownloadTask`，被 `--block toolsDownloadTask` 拦下并失败（这个子串只应出现在这个查询值里，QT-E02b 的记录要确认没有别的请求带它）；弹窗读模块配置的 POST `getUserConfAndDataSet` 不匹配、照常到平台，列在 `notBlocked` 里（预期，是读）；GET `task/download/list`、`task/download/tags`、`task/update/frequency` 照常。窗口里不应有第二个非 GET 业务请求。等级变化：这个写请求的页面原生形态 B→A（四个组合）；应答仍没有证据。
- **级别理由与漏出时**：R1：拦截漏过去的每一次，平台上多一条导出任务记录（一个生成文件的后台任务，不碰计划、素材或设置）；任务记录可用 `report-download-delete` 删除，这条命令第二批真实验证过（VERIFIED_SUCCESS）；文件不能撤回，但无害。第二批做过一次导出，没看到额度或限额，平台有没有每日任务数上限未知——所以放 R1 而不是 R0，要更严可上调到 R2。导出任务的文件名带日期区间和任务号、不能带「测试」字样，只能靠区间和创建时间辨认。漏出时：窗口前先 `qianchuan report-downloads` 读基线（第二批结束时是 0；操作者自己的任务记下、不碰）；窗口后再读，多出的新任务就是漏过去的：`qianchuan report-download-delete --id <downloadId> --from <文件名> --execute`（需要书面约定，沿用第二批；先预览核对文件名与创建时间），再读回确认回到基线。「唯一的新任务」只是推定，窗口里别有人在这个后台做导出。
- **前置**：QT-E01、QT-E02（尤其 b：定拦截方式与按钮标签）、QT-E03（证明拦截在这里拿得住）已做且干净；窗口前读 `report-downloads` 基线、读 `account-info` 确认角色不是优化师；`dy session identity` 带期望；脚本过 `driver-check`；不需要工具新建的对象。
- **拦不到 · 未知**：页面可能把失败的提交重试（窗口内被拦；结束时页面走到 about:blank，所以不用 `--keep-tab`）；弹窗里别的写（例如保存模板之类，没见过）不在路径网名单里就不会被拦、只进 `notBlocked`，事后靠 `report-downloads` 读回；`GET task/update/frequency` 每次进页面都发（按代码是页面刷新间隔的读取，名字像更新，没见过应答）；日期选择器与分段控件是自绘组件，驱动点不点得动要看 QT-E02b 的 `survey`；每个组合都要等模块配置读完再点确定；若 `blockedRaw` 里只有 HEAD 而无 POST，改用 `--block-writes`（见本模块备注 1）；任务行上 `task/download/update` 的 GET 被误点时会被路径网拦下、记在 `blockedRaw`（`notBlocked` 只列非 GET，看不到它），同一页上别的 GET 形状的写没有名单、拦不到。
- **排位**：第二个写，也是对象为零的写（被拦下时什么都不会新建，读回前后一致才算没漏出）；一个窗口里按组合重复点确定，把四个组合的请求形状一次拿到，比 QT-E06 便宜得多，也没有前置的真实写。

#### QT-E05　复杂定向字段的创建请求

- **命令 · 编号**：`qianchuan audience-package-create` · QC-12 / 13
- **级别 · 驱动 · 对象**：R1 · 不需要（人手为主）· 无（写被拦下）
- **页面与窗口**：`/tools/audience-package/package-manage/pkg-manage` 里「新建定向包」打开的表单（SPA 路由，路由名 create，具体路径没记录，从列表页点进去）。推荐由人在工具打开的标签里做（表单长、控件多；驱动能不能脚本化要看 QT-E02d 的 `survey`，只有没有原生 select、iframe、画布时才值得写脚本）。窗口 C：`--block createAudiencePackage --seconds 900`（路径网；QT-E02d 若证明表单在整页网下仍能走到保存，才再加 `--block-writes --arm-after`）。人在页面里：点「新建定向包」→ 名称 `DY验收-捕获包`（页面计数不超过 20，无 emoji）→ 地域选按省市、勾两个城市 → 性别、年龄 → 系统、网络 → 达人粉丝：一个类目、行为选「关注」再加一个 15 天行为 → 自定义兴趣行为：在行为（再在兴趣）里点添加词、输入一个普通词、等查词结果出现并选一个类目和一个词、场景选一个、天数 30 → 系统排除只选「高关注数人群」（不选「抖音号粉丝」排除项，免得 `ownAwemeNumber`，即抖音号 ID，进抓包文件）→ 点「保存」（被拦）。第二轮：勾地域反选，取 `get-districts-reverse` 与 `regionVer` 的请求形状，再点保存（被拦）。
- **得到什么**：复杂定向字段的请求形态 B→A（只在请求这一侧）：页面表单保存时 POST `/ad/api/creation/v1/targetPkg/createAudiencePackage` 的 `audience` 里这些键的名字与 JSON 类型——地域按省市（`district`、`city`、`locationType`、`cityDivide`、`qcLimitedRegion`；反选时的 `areaReverse`、`regionVer`）、达人粉丝（`awemeFanCategories`、`awemeFanAccounts`、`awemeFanBehaviors` 的取值范围是 1..12 还是 1..34、`awemeFanTimeScope` 与行为码怎么配对）、手工兴趣与行为（`actionScene` 有没有前缀 0、`actionDays`、四个类目或词 id 列表的元素是数字还是数字串）、系统排除项（`filterAwemeFansCount` 等）。命令现在对这些 id 元素接受「规范数字串或安全整数、原样发送」，对行为码与窗口的配对只警告不拒绝，这次把假设换成记录。编辑过程中被动看到：兴趣与行为查词请求的路径、方法、体和应答里 id 的类型（`interest-action-v2` 一族至今只是未证实的候选路径，查词的取数函数不在已存脚本里）、`audience-estimate`（POST 读）、地域反选的 `get-districts-reverse`。看不到：平台对这些字段的规范化与应答（写被拦、没有读回；那要一个真实的复杂规格测试包，属于另一次真实执行）。预期保存时一个 POST `…/targetPkg/createAudiencePackage`（体 `{name, desc, audience:{…}, marGoal, campaignType}`；体里有没有 `aavid` 要看——记录里说 Codex 的抓包里基础包的创建与更新体没有 `aavid`，而命令的体与查询里都带、且被平台接受），被 `--block createAudiencePackage` 拦下失败。编辑过程中照常通过、并列在 `notBlocked` 里的：`audience-estimate`（POST 读，每改一次定向就发）、`getBizUserById`（POST，路径来自代码）、查词读（方法和路径未知，就是要学的），以及 GET：`checkIsNameRepeated`、`get-districts-reverse`。这些非 GET 的读出现在 `notBlocked` 里是预期。
- **级别理由与漏出时**：R1：漏过去的结果是账户多一个名为 `DY验收-捕获包`、没有关联任何计划的定向包；基础规格的定向包创建与删除都真实验证过（两个独立包加第二批），包数量上限与重名检查都有。不是 R0：保存是真写；不是 R2：对象是编造名的空包，删除已验证。漏出时：窗口前后各读 `qianchuan audience-packages`（基线第二批结束时是 0；有操作者自己的包就记下），多出来的按名字认，`audience-package-delete --id <pkgId> --execute`（带身份核对，需书面约定）：这条 `/ad/ecom/marketing/api/` 一族的写要求页面传输用的第一个千川标签是原生 Tools 页，先用 `dy capture --site qianchuan --url /tools/audience-package/package-manage/pkg-manage --keep-tab`（不带拦截的普通 capture）开一个，再用 `dy doctor --site qianchuan` 核对它排第一（第二批第 2 次运行的做法），最后读回确认回到基线。
- **前置**：QT-E01、QT-E02（d：表单在不在同一个标签里、能不能脚本化、整页网下表单还能不能保存）、QT-E03 已做且干净；窗口前读 `audience-packages` 基线与 `upperLimit`（没到上限）；`dy session identity` 带期望；事先写好要选的取值清单（编造的、不含账号标识）；一个愿意操作 10 到 15 分钟、并把标签切到前台的人；不需要工具新建的对象。
- **拦不到 · 未知**：若「新建定向包」在新标签或新窗口里打开表单（没见过：第二批的删除只用了列表页），那个窗口不在拦截里，保存会真的到平台——QT-E02d 先确认表单在同一个标签里，确认之前不做本条目；表单可能有草稿自动保存或离开提示，走另一个路径——不在路径网里，只进 `notBlocked`（`--url` 结束时脚本先关掉、页面先走到 about:blank，页面 pagehide 时发的请求会被拦下并标 `leaving`）；路径网不是整页的网：名字之外的保存请求照样到平台；旧版路径 `/ad/ecom/marketing/api/v1/targetPkg/create` 故意不放进名单——它在 SDK 的 HEAD 握手一族，按名字拦会先拦下 HEAD，POST 根本不会出现（Codex 2026-09-30 第一次原生删除抓包就只录到 HEAD）；账号走升级路径（命令的默认，真实运行都用它），若页面实际走旧路径，请求会漏过去（`notBlocked` 看得出，用 `audience-packages` 读回确认）；升级路径 `/ad/api/creation/…` 的写在千川首页标签上也成功过，按这个事实它不依赖原生 Tools 页的握手，页面自己有没有 HEAD 没见过；后台标签的定时器被限速。
- **排位**：价值最高：定向是投放的核心，复杂字段至今全是 B 级、命令只有离线；而且不需要任何前置的真实写（保存被拦下时什么也不创建；拦截本身没在真实站点量过）。排在 QT-E04 之后、QT-E06 之前，因为它大部分要人手，并且要先靠 QT-E02d 弄清表单在不在同一个标签里、能不能脚本化。

#### QT-E06　导出任务的「重新生成」

- **命令 · 编号**：`qianchuan report-download-regenerate` · QC-15
- **级别 · 驱动 · 对象**：R1 · 需要 · 工具新建 K（导出任务，状态「生成完成」）
- **页面与窗口**：`/tools/task-center/download-task`：表格里要有一行工具自己新建、状态为「生成完成」的导出任务（见前置）。窗口：人手版用 C（`--block task/download/update --seconds 90`）；脚本版要整页网，用 B（同一个路径网加 `--block-writes --arm-after 20 --seconds 70`；这一页自己的读都是 GET，整页网不挡路，QT-E01 的空闲窗口已先看过这一页在整页网下的表现）。这是 GET 形状的写，整页网拦不住它，只能靠路径网按名字拦；子串 `task/download/update` 同时会拦下「删除」那条路径，本次也不点删除。步骤：`waitFor` 表格 → `survey` scope 到那一行（`row` containing <文件名里的任务号>；若表格行里不显示这个号，先 `survey`，再用 `nth`）→ `click` text=重新生成（限定那一行）→ 若弹出确认：`survey` scope {dialog:true}、`click` text=确定 `within` {dialog:true} → `waitIdle`。不点「删除」，不点「下载」。
- **得到什么**：这条命令至今线上没有任何证据（等级 B，从没真实执行）：这次看到页面行内「重新生成」按钮发出的请求是不是 GET `/ad/api/tool/v1/task/download/update?downloadId=<id>&operateType=1`（命令构造的就是它）、查询键与头名、`downloadId` 是页面表格行里的哪个数（与文件名里的任务号是不是同一个数——命令按 `report-downloads` 读到的 `downloadId` 发，页面行里显示的是文件名）、点击前后页面有没有确认弹窗（命令没有这一步）、按钮在什么状态下可点（代码：无 `downloadId` 或「生成中」时禁用）。同时它也证明 GET 形状的写按名字能拦住，这是 QT-E10 的前提。等级变化：请求 B→A；看不到应答（请求被拦）、看不到「重新生成」之后任务状态怎么变（命令的读回规则「读到生成中才算成功，读到生成完成只是 `ACCEPTED_UNVERIFIED`」没有被检验）——这两样只有一次真实执行加被动 `capture --with-values` 才有。预期一个 GET `…/task/download/update?downloadId=<id>&operateType=1`（页面签名参数照常补），被 `--block task/download/update` 拦下失败。这个写是 GET，所以 `notBlocked`（只列非 GET）看不到它：要以 `blockedRaw` 里这一条 `answered: true` 为准，并在 capture 的分组请求清单里确认没有一个放行的 `download/update`。GET 读 `download/list` 照常。
- **级别理由与漏出时**：R1：漏过去的结果是：工具自己新建的这条导出任务重新生成一次（文件重做，任务记录还在；命令把它标成「不可复原」，但这条任务本来就要被我们删除，没有别的东西被碰）；没有金额、对外消息或额度。前置需要一次真实的 `report-export-submit`（第二批真实执行过，VERIFIED_SUCCESS），那一次写不属于抓包。漏出时没有可复原的东西；若漏过去，任务会进入「生成中」，等它结束后用 `report-download-delete --id <downloadId> --from <文件名> --execute` 删掉（已验证），并把这次漏过去记为 `escaped`。
- **前置**：一个工具自己新建的导出任务 K：用 `report-export-submit` 做一个小导出（全域投放·分天·推直播间，两天区间止于 9 天前，同第二批），读 `qianchuan report-download-status` 直到「生成完成」，记下 `downloadId` 与文件名——这是真实写（1 次），收尾还要 `report-download-delete`（1 次真实写），都要单独的书面约定（验收脚本那种脚本即计划的做法），本计划不构成授权；QT-E01 至 E04 已做；窗口前读 `report-downloads` 基线；身份核对。
- **拦不到 · 未知**：GET 形状的写整页网拦不住，只能靠名字：若页面实际调用的是别的路径（代码读法是 `task/download/update`，没见过），整个点击就是一次真的重新生成（对工具自己的任务，无害，但要承认拦截没起作用）；行内还有「下载」链接，点它会开始下载文件（驱动遇到下载会停运行并把文件留在下载目录）——脚本不点；确认弹窗的类名未知。
- **排位**：千川写命令里少数「线上一个请求都没见过」且可以安全抓的一条；排在 QT-E05 之后，因为它要两次真实写来准备和收尾（一次导出、一次删除），而对应的功能使用频率低。

#### QT-E07　定向包复制：页面的请求与命令的预览

- **命令 · 编号**：`qianchuan audience-package-copy` · QC-12
- **级别 · 驱动 · 对象**：R1 · 需要 · 工具新建 P（基础包）
- **页面与窗口**：`/tools/audience-package/package-manage/pkg-manage` 列表里工具自己新建的包 P 那一行的「复制」，打开的表单（按代码名称默认是源包名加 `-1`，其余已填）。窗口：人手版用 C（`--block createAudiencePackage --seconds 90`）；脚本版要整页网（窗口 B），而复制表单打开时会不会发 POST 读（覆盖预估之类）没见过，QT-E02d 先量，整页网下走不通就只有人手版。窗口前先用 `qianchuan audience-package-copy --source P`（预览，不发写）把命令的请求体存下来。步骤：`waitFor` 表格 → `click` text=复制（`row` containing <P 的名字>）→ `waitFor` 表单 → `survey`（看有没有「已达上限」之类的禁用提示、保存按钮的 enabled）→ `click` text=保存 `within` 表单 → `waitIdle`。
- **得到什么**：这条命令真实发过一次、被平台拒绝，原话没存，请求体也没存档，所以现在线上没有任何可用证据。这次抓页面原生「复制」点保存时发出的请求（据代码它就是一次普通创建 POST `…/targetPkg/createAudiencePackage`，名称默认是源包名加 `-1`），与 `audience-package-copy --source P` 预览打印的请求体逐键对照：若两者相同，命令被拒就与页面自己的复制同命运——一个可检验的假设是：内容与源包完全相同的定向触发了页面代码里的 4037「和已有定向包重复」，而命令只能原样复制、不能先改；这只是假设，只有放一个请求到平台才能证实；若两者不同，差异就是命令的问题。看不到平台拒绝的原话（请求被拦）。要原话只有两条路：对工具自己的包 P 再真实运行一次命令（运行器现在保存整份应答，R1），或者在上面的对照证明页面的体与命令相同之后，做一次不拦截的被动 `capture --with-values`，点页面的「复制」再「保存」（页面自己发请求；若被接受会多一个名为 P 名加 `-1` 的包，要删；若被拒，原话记在文件里）。等级变化：请求 B→A（页面一侧），命令的结果证据仍标 B。预期一个 POST `…/targetPkg/createAudiencePackage`（按代码，复制与创建是同一个请求；体 `{name: <P 名>-1, desc, audience, marGoal, campaignType}`），被拦下失败。若「复制」因包数量上限（`Number(totalNum) >= Number(upperLimit)`，页面提示「当前账户定向包个数已达上限」）被禁用，就没有请求，改去核对 `upperLimit`。
- **级别理由与漏出时**：R1：漏过去的结果二选一：平台接受，账户多一个名为 P 名加 `-1` 的包（可删除）；或平台拒绝，什么都没有。两种都在工具自己的包上，删除命令真实验证过。漏出时：读 `audience-packages` 看有没有 `…-1`；有就 `audience-package-delete --id <新包> --execute`（要原生 Tools 页是第一个千川标签，见 QT-E05 的复原办法），读回确认只剩 P，再按计划删 P。
- **前置**：与 QT-E08 共用工具自己新建的基础包 P：`audience-package-create --spec`（只用已真实验收过的取值：地域不限、性别、年龄 3 或 4、智能放量关；名称 `DY验收-捕获包-P`），真实写 1 次，收尾 `audience-package-delete` 真实写 1 次，需要单独的书面约定，本计划不构成授权；复制的名字（P 名加 `-1`）不与任何包重名（平台的重名规则与命令自己的完整列表检查）；QT-E01 到 E05 已做；包数量没到上限。
- **拦不到 · 未知**：拦截拿到的是请求，拿不到平台应答：「为什么被拒」这个缺口抓包补不了（见得到什么的两条路）；若「复制」在新标签或新窗口里打开表单，那个窗口不在拦截里，保存会真的到平台（见 QT-E05 的同名问题，QT-E02d 先查）；页面复制表单的字段由页面转换器与读取器填，若页面把某些字段丢掉或改掉，抓到的体与命令的不同是页面的行为，不一定是命令的错，要逐键看。
- **排位**：命令真实被拒一次、原因未知，是千川写命令里最像「用户做不成」的一条；但抓包只能回答请求是否与页面一致，回答不了平台为什么拒，所以排在价值更高、又不需要前置真实写的 QT-E05 之后。

#### QT-E08　定向包编辑：复杂字段的更新请求

- **命令 · 编号**：`qianchuan audience-package-update` · QC-12
- **级别 · 驱动 · 对象**：R1 · 不需要（人手为主）· 工具新建 P
- **页面与窗口**：定向包管理列表里工具自己新建的包 P 那一行的「编辑」，打开的编辑表单。窗口 C，以人手为主：`--block creation/audience/update --seconds 600`；窗口前先 `qianchuan audience-package-detail --id P --as-spec` 存一份 spec（仓库外）。人在页面里：在 P 那一行点「编辑」→ 看表单已填的值 → 改性别、年龄，加一个达人粉丝或兴趣行为词 → 点「保存」（被拦）。若 QT-E02d 证明表单能脚本化：`click` text=编辑（`row` 限定 P 的名字）→ `survey` → 改字段（`type` 或 `click`）→ `click` text=保存 `within` 表单。不点列表页行内的「删除」「添加关联计划」。
- **得到什么**：编辑表单保存时 POST `/ad/api/creation/audience/update` 对复杂字段的原生形态（`pkgId` 的位置、`audience` 是不是整体替换、改过的与没改的字段是否都在体里）；编辑表单打开时用已存对象填表的结果，与 `audience-package-detail --as-spec` 给出的 spec 对照（页面 `data2model` 的往返，命令靠它读已存包）。基础规格的更新 Codex 已经真实跑过，这里补复杂字段。看不到应答与服务端规范化（请求被拦、没有读回）。预期一个 POST `/ad/api/creation/audience/update`，被 `--block creation/audience/update` 拦下（这个子串只匹配升级路径；旧版路径 `/ad/ecom/marketing/api/v1/audience/updatePkg` 不含 `creation/`，也不放进名单，理由同 QT-E05）；表单里的读（`getPkgList`、详情、`audience-estimate` 这个 POST 读）照常。
- **级别理由与漏出时**：R1：漏过去的结果是工具自己新建的包 P 被改成新的定向（P 没有关联计划，所以不会同步到任何计划）；窗口前存的 `--as-spec` 可以改回，之后本来就要删掉 P。漏出时：窗口后 `audience-package-detail --id P` 与窗口前存的 spec 对照；不一致就 `audience-package-update --id P --spec <窗口前的 spec> --from <窗口前详情的指纹> --execute`，再读回；最后 `audience-package-delete`（要原生 Tools 页，见 QT-E05）。
- **前置**：工具自己新建的基础包 P，与 QT-E07 共用（真实写 2 次，见 QT-E07 的前置；P 没有关联计划）；QT-E05 已做（知道哪些控件能点、哪些取值能选）。
- **拦不到 · 未知**：与 QT-E05 相同（路径网不是整页网、草稿自动保存、旧版路径与 HEAD 握手、升级路径是否有握手没见过、「编辑」是否在新窗口里打开、后台标签限速）；另外人手改字段时容易点到同页的「删除」或「添加关联计划」，只在编辑表单里操作。
- **排位**：只剩「复杂字段加更新」这一块，依赖 QT-E05 的结论和一个要真实创建的包；基础规格更新的请求 Codex 已经跑过。

#### QT-E09　图文改名、图文加标签、图片去标签

- **命令 · 编号**：`qianchuan material-rename`、`qianchuan material-tags-set` · QC-10
- **级别 · 驱动 · 对象**：R1 · 需要 · 工具新建素材组（两张图、一个标签、一个图文）
- **页面与窗口**：① ② `/tools/creative-management/atlas-library`（图文库）上工具新建的图文那一行；③ `/tools/creative-management/picture-library`（图片库）上已被工具打上标签、且行上已经显示标签的图片那一行。三个窗口，每个窗口只做一个提交，都按名字拦（人手版用窗口 C；脚本版要整页网，用窗口 B，而图文库、图片库的弹窗在整页网下走不走得通没见过，QT-E02c 之类的无害点击先量，走不通就只有人手版）：① `--block update-atlas-info`：`waitFor` 行 → `click` 标题旁的铅笔（图标按钮，没有文字，要用 `survey` 里读到的 `selector`，限定那一行）→ `type` 新名字 `DY验收图文-改名` → `click` text=确定 `within` {dialog:true}；② `--block update-atlas-info`：`click` 那一行标签格的铅笔 → 勾选标签 `dy-验收-1001`（`check` 或 `click`）→ `click` 确定；③ `--block update-image-info`：`click` 图片行标签格的铅笔 → 取消勾选标签 → `click` 确定。只走单行铅笔，不点批量栏的「添加标签」。每个窗口 `--seconds 90`，脚本总时限相应。
- **得到什么**：图文分支和图片去标签的线上证据，这三处现在只有页面前端代码（B）：① 图文改名 POST `/ad/api/tool/v1/material/update-atlas-info`，体 `carousel_update_list:[{material_id, file_name[, tags]}]`（改名不带 `skip_empty_tags`；`tags` 原样带行上的，无标签的行没有这个键；`material_id` 是图文行的 `materialId`，文本还是数字未知）；② 图文加标签：同一路径，`tags` 是标签名列表，`file_name` 取行的 `fileName`；③ 图片去标签（`--remove`、`--clear`）：页面应当发 POST `…/update-image-info` 带 `tags: []` 与 `skip_empty_tags: false`，第二批只做了 `--add`，「空列表会清掉标签」只是推断，线上没见过。同时第一次见到图文列表行上 `tags` 的形状。等级变化：这几个请求的页面原生形态 B→A；看不到应答。预期：① 一个 POST `…/update-atlas-info`（改名）；② 一个 POST `…/update-atlas-info`（`tags: [dy-验收-1001]`）；③ 一个 POST `…/update-image-info`（`tags: []`）；各被相应的名字拦下失败。素材库的读（`personal-carousels-list`、`image-list`、`get-material-tags`）是 GET，照常；列表有写入滞后，刚做好的行可能还没出现。
- **级别理由与漏出时**：R1：漏过去的结果是工具自己新建的图文被改名或打上标签，或工具自己新建的图片被去掉标签；三者都能用同一条命令的反向写还原，对象本来就要被我们删除。漏出时：图文改名漏过去：`material-rename --type atlas --id <materialId> --from <新名> --to <原名> --execute`；图文标签漏过去：`material-tags-set --type atlas --id <materialId> --remove dy-验收-1001 --from dy-验收-1001 --execute`；图片去标签漏过去：`material-tags-set --type image --id <materialId> --add dy-验收-1001 --execute`（标签行出现得晚，要几分钟，读回别当失败）；最后用 `material-delete --type atlas` 或 `--type image` 与 `material-tag-delete` 收尾（都已验证）。
- **前置**：工具自己新建、名称带「DY验收」的对象，全部经单独的书面约定、用验收脚本那种做法做出来并在抓包后清掉：两张 800×800 纯色 PNG（`asset-upload-image`，每张 2 个写请求，共 4）、一个标签 `dy-验收-1001`（`material-tag-create`，1 个）、给图 1 打上标签（`material-tags-set --add`，1 个，并等标签在行上出现——第二批里超过 12.5 秒、几分钟后才显示；③ 窗口要等行上真的显示出标签才能做）、用两张图建图文 `DY验收图文-1001`（`asset-create-atlas`，1 个），共 7 个真实写请求；收尾：图文、两张图、标签，约 4 个真实写请求；合计约 11 个，每个都是已验证过的命令；本计划不构成授权。同样的字节会得到同一个图片 ID（第二批见过）。QT-E01 到 E04 已做，图文库路由已由 QT-E01 证实、控件由 QT-E02c 记下。
- **拦不到 · 未知**：图文库、图片库的行内铅笔与标签格是图标按钮，没有文字，驱动要用 `selector`（先 `survey` 的 `classes` 才知道）；批量标签分支里图文的 `material_id` 在素材库页里是 undefined（代码读法），所以只抓单行铅笔这条路径；改名与加标签在图文上是同一个路径 `update-atlas-info`，窗口分开跑才分得清哪个请求对应哪次点击；标签选择弹窗只列标签库里的标签；列表写入滞后，刚做好的行可能还没出现。
- **排位**：覆盖的是最少用的分支（图文改名、图文打标签、图片去标签），准备成本最高（约 11 个真实写请求），所以靠后；不做的话这几个分支保持 B 级，命令对图文列表和写已按页面代码做了 fail-closed。

#### QT-E10　视频的改名、打标签、删除

- **命令 · 编号**：`qianchuan material-rename`、`material-tags-set`、`material-delete`（视频分支）· QC-10
- **级别 · 驱动 · 对象**：R2 · 需要 · 你手动上传的可丢弃视频
- **页面与窗口**：`/tools/creative-management/video-library` 上一行你手动上传的可丢弃视频（2026-09-28 的抓包里这个页面的路径是 `/creative/material-management/video-library`，哪个是现行路由，先用一次 QT-E01 式的空闲运行确认）。三个窗口，每个只做一个提交，都按名字拦（人手版用窗口 C；脚本版要整页网，用窗口 B，在整页网下走不通就只有人手版）：① 改名 `--block update-video-info`：`click` 行内标题旁的铅笔（图标按钮，要 `selector`）→ `type` 新名字 → `click` 确定 `within` {dialog:true}；② 打标签 `--block update-video-info`：`click` 标签格的铅笔 → 勾选标签 `dy-验收-1001` → `click` 确定；③ 删除 `--block unbind-video`：`click` 行内「删除」→ `click` 确认 `within` {dialog:true}。每一步都用 `row` 限定那一行（名称唯一）。
- **得到什么**：视频三条分支的线上证据，全部只有页面前端代码（B）：改名 POST `/ad/api/tool/v1/material/update-video-info`（体 `video_update_list:[{video_id: <行的 itemId>, file_name, skip_empty_tags: false[, tags]}]`，名字字段对应列表行的 `title`）、打标签（同一路径，`tags` 是名字列表）、删除 GET `/ad/api/creation/material/unbind-video?video_id_list=<itemId>`（GET 形状的写）；以及视频行上 `tags` 的形状、`itemId` 的类型。等级变化：三个请求的页面原生形态 B→A；看不到应答（`failList`、`successList` 的元素也就看不到）。预期 ① ② 各一个 POST `…/update-video-info`，③ 一个 GET `…/unbind-video?video_id_list=…`；各被自己的名字拦下。整页网拦不住 ③（GET），所以 ③ 只能靠名字，没有整页网兜底。
- **级别理由与漏出时**：R2：对象不是工具做的：视频只能由人手动上传（工具没有视频上传，它要外部媒体服务协议，没做），所以必须由你给一个可丢弃的视频并书面同意；③ 漏过去就是不可恢复的删除（页面原话「删除后…素材库中不再展示该视频」，命令标不可恢复），而且没有网兜底；① ② 漏过去是改名或挂标签（可改回，但视频改名会不会触发审核之类副作用未知）。漏出时：① `material-rename --type video --id <itemId> --from <新名> --to <原名> --execute`；② `material-tags-set --type video --id <itemId> --remove dy-验收-1001 --from … --execute`（视频行上有没有 `tags` 键从没见过，命令在无键的行上拒绝 `--remove`，除非给 `--from`）；③ 不可恢复：这就是只对可丢弃视频做的原因。
- **前置**：你手动上传一个很小的可丢弃视频（名称例如 `DY验收视频`）并书面同意可以对它改名、打标签、删除；一个工具自己新建的标签 `dy-验收-1001`（`material-tag-create`，1 个真实写，需书面约定）；QT-E01 到 E04 已做，并且 QT-E06 已证明 GET 形状的写按名字拦得住；绝不对账户里原有的视频做。你若不给这样一个视频，本条目不做。
- **拦不到 · 未知**：GET 形状的删除只有路径网，没有整页网；`unbind-video` 与 `unbind-image` 是不同子串，不会误拦图片；视频库页还有「上传视频」入口，点它会开始上传流程（要外部媒体服务）——脚本不点；上传本身是你手动完成的，不在任何拦截里；行内铅笔是图标按钮。
- **排位**：唯一必须由你先提供对象的条目，还含一个不可恢复的删除；放最后，且在 QT-E06 证明 GET 形状的写按名字拦得住之后才考虑。

#### 千川·素材 / 定向包 / 报表 / 规则族：不抓

| 项 | 为什么不抓 |
|---|---|
| `qianchuan boost-start`（一键起量创建，QC-16） | R3：花钱。页面把调控预算写成「额外追加的独立预算」，最小 100 元、0.5 小时；按钮只在投放中的控成本计划上可用（页面原话「仅在投放中状态下支持开启一键起量」，抓到的放量计划读作「无法再创建」），符合条件的只有 26 条真实计划（约定一概不碰），工具自己建的测试计划是未来开始并已暂停的；拦截从没在真实站点上验证过，漏过去就是在一条在投计划上追加真钱、不可退。账户级起量页（`account-boost-manage`）的创建请求连前端代码都没有 |
| `qianchuan boost-stop`（结束调控，QC-16） | R3：「结束调控」是终态、不可复原的动作，对象是一个一键起量任务的 id；任务只有 `boost-start` 之后才存在，而 `boost-start` 不能做；`optType` 6 以任务 id 作对象至今只有页面代码，没有任何账户见过一键起量任务，页面的单元格从计划表的行读任务、详情里是否列出任务也是推断 |
| `qianchuan async-plan-pause`（超过 10 个计划的异步暂停，QC-18 / QC-05） | R3：页面只在批量栏选中超过 10 个计划时才走异步端点 `batch_update_ad_opt_status`（代码 `e.length>10`）；计划表里是 26 条真实计划加至多几条工具自己的测试计划，凑够 11 个就要选真实计划，漏过去就是暂停在投计划（启动在投计划也从没验证过），约定「现有 26 条计划一条不碰」。这条端点在 `/ad/ecom/marketing/api/` 一族，要先过 SDK 的 HEAD 握手，按名字拦会先拦下 HEAD、POST 不出现，只能用整页网，而整页网会让计划表自己的 POST 读（`list-required`）失败、表格加载不出来 |
| `qianchuan async-plan-delete`（QC-18 / QC-07） | R3：与上一条同样的选择问题（要选 11 个以上计划，只能选到真实计划），而且是不可恢复的删除（`batch_delete_ad`） |
| `qianchuan async-plan-delete-inefficient`（一键删除低效计划，QC-18 / QC-07） | R3：弹窗的「一键删除」发出的是平台自己的低效计划列表（至多前 100 条，近 30 天无消耗且无操作的计划），那是真实计划，不是工具做的；页面在恰好 100 条时发空体，意思是「全部低效计划」；漏过去就是不可恢复地批量删真实计划。只打开弹窗看列表是读，但看了列表也不能让这个写变得可抓 |
| `qianchuan audience-package-bind`（关联计划，QC-12） | 本账号做不了：页面「添加关联计划」的候选只含标准投放里日常销售、通投、自定义的计划（`getPkgAdList`，`CampaignScene` 0），全域计划不在其中；账户只有全域计划（标准推广已升级为全域，新建与编辑被闸门封住），候选列表为空，页面选不出计划，`batchBindPkg` 就不会发出。要换一个有标准计划的账号。另外这条写在 `/ad/ecom/marketing/api/` 一族，即使有计划，按名字拦也会先拦下 HEAD 握手 |
| `qianchuan audience-package-unbind`（QC-12） | 本账号做不了：解除关联要有一个已经关联到包的计划，而此账号拿不到可关联的计划（同上），所以不存在被关联的对象；页面的解除入口在包详情的关联计划列表里，那里是空的 |
| `qianchuan auto-rule-create`（QC-17） | 本账号做不了：原生页面的「新建」按钮被禁用（`getForbidRoi1AdInfo` 的开关，按钮文字「标准投放全面升级为全域投放，不再支持新建自动规则任务」），页面没有可点的入口，没有请求会发出；规则的应用对象页面自己写着不含全域计划。不绕过禁用入口去创建 |
| `qianchuan auto-rule-update`、`auto-rule-switch`、`auto-rule-delete`（QC-17） | 本账号做不了：没有规则（列表为空），也不能新建；没有行可点「编辑」、没有开关可拨；删除还是不可恢复的。要换一个有标准计划、未被禁止新建规则的账号 |
| 以账户里原有的视频为对象的任何 `--type video` 抓包 | R3：原有视频是业务素材，不是工具做的；工具不能上传视频，造不出可丢弃的视频；删除不可恢复，改名与打标签有没有触发审核之类的副作用未知。QT-E10 只在你另给一个手动上传的可丢弃视频时才成立 |
| 已有命令自己的真实记录、不再抓：`asset-upload-image`、`asset-create-atlas`、`material-tag-delete`、`report-download-delete`、`audience-package-delete` | 请求形状见第一节 4 的 QT 行（A，已遮）；这五条要再看页面原生请求，只有「与页面一致」这一点，不值得为它冒窗口的风险 |

#### 千川·素材 / 定向包 / 报表 / 规则族：模块备注

1. **拦截方式按写请求的家族选**（决定每个条目的命令行）：`/ad/api/…` 的 POST 写（标签、导出任务、定向包创建 / 更新 / 复制、图文与图片改名、标签）用按名字的路径网，只有流程里没有 POST 形状的读时才再叠整页网；GET 形状的写（`unbind-image`、`unbind-video`、`task/download/update` 的重新生成与删除）整页网拦不住，只能按名字拦；`/ad/ecom/marketing/api/` 一族的写（定向包删除、关联、解除关联、自动规则四条、两条异步计划端点——异步暂停与异步删除；一键删除低效计划的 `BatchDeleteInefficientPlan` 在 `/ad/api/pmc/agw/` 下，不在这一族）要先过 SDK 的 HEAD 防伪握手，握手的 URL 与写同址，按名字拦会先拦下 HEAD、POST 根本不出现（Codex 2026-09-30 的第一次原生删除抓包只录到 HEAD），这一族要用整页网（HEAD 是读，会放行）——本模块可抓的条目都不在这一族，不可抓的那些在。录到的若只有 HEAD，就是撞上了握手，换成只有 `--block-writes` 的运行。
2. **POST 形状的读**：整页网会把它们一并拦失败：下载任务「新建任务」弹窗的模块配置 `getUserConfAndDataSet`、定向包表单的覆盖预估 `audience-estimate`、数据页的 `statQuery` 读、计划表的 `list-required` 与 `list-summary`、copilot 的轮询。它们失败会让弹窗或表单加载不全，所以 QT-E02 先在无害的打开与关闭里量出来。
3. **页面自己的非 GET**：千川每个工具页自己都会发非 GET 请求（2026-09-28 抓包清单：`check_adv_pop_up`、`get-repair-pack-info`、`list-summary`、`batch-get-activity-hit-info`、`send-self-customer-award`，部分页面还有 `popup_frequency`、`resign-validation`，copilot 的 `commonPush` 轮询与 `preinit`、`whiteList`，`brand_matrix/record`）。它们不是工具的写：`[ARMED]` 之前发出的已到平台（进 `beforeArming`），之后的会被拦下并出现在 `blockedRaw`。其中 `send-self-customer-award` 按名字是领奖励类调用，页面每次加载都发，不要把它算作漏过去的业务写，也不要忽略它——它在清单里要点名；要不要用 `--block send-self-customer-award` 让它不到平台，见第五节「选哪一页」与第八节 1。读 `escaped` 与 `notBlocked` 时按这份清单排除。
4. **不用 `--keep-tab` 抓写**：窗口结束后页面留着、拦截已关，页面若重发失败的保存就会真的到平台；`--url` 不带它时，工具先关掉该标签的脚本、让页面走到 about:blank（拦截还开着）、再关标签。`--keep-tab` 只用于不带拦截的普通 capture，为定向包删除这类 `/ad/ecom/marketing/api/` 写准备原生 Tools 页。
5. **别的千川标签会让 `blockWrites.complete` 恒为 false**（点名为 `[UNCOVERED] other tab of the site`）：操作者自己的千川标签，以及第二批为 `audience-package-delete` 用 `--keep-tab` 留下的定向包管理标签（现在在不在、排第几没有记录）。事先决定：请操作者在窗口期间关掉自己的千川标签，或接受这一项并以独立读回为准；工具不关操作者的标签。
6. **停止规则与分级验证**：QT-E01 至 E03 是分级验证：先只看、再无害点击、再抓最便宜的写。任何一次出现 `[ESCAPED]`、`[RELEASED]`、`[CONNECTION_LOST]` 或 `[NOT_COMPLETE]` 并点名了业务请求，就停整个战役、先独立读回对象；出现 76 或 77 就停止对千川的探测。`blockedRaw` 说被拦下，不等于没写进去：每次都要以独立读回确认对象没变。
7. **「前置的真实写」本身都是真实写**（做导出任务、做基础包、做图片、标签、图文）：都是已验证过的命令，但每一次都要单独的书面约定对象、允许的变化、读回与复原（验收脚本那种脚本即计划，续跑默认不新建对象），本计划不构成授权。共用的对象：基础包 P 供 QT-E07 与 QT-E08（真实写 2 次）、导出任务 K 供 QT-E06（2 次）、素材组（2 张图、1 个标签、1 个图文，约 11 次）供 QT-E09；QT-E10 需要你手动上传一个可丢弃视频。
8. **录像文件**含请求体、账号标识（`aavid`、抖音号 ID）与带签名的网址；`survey` 加 `reveal: true`（`capture --script` 的实现不接受它，见第一节 3）会带出不超过 12 字的页面标签（素材标题、包名），只给操作者看，不对视频库或真实包名的页面用；本模块所有对象名都是编造的测试名。
9. **被拦下的请求没有应答**：抓包补不了应答形状与行为缺口——导出提交的应答、重新生成之后任务状态怎么变、`audience-package-copy` 被拒的原话、视频与图文写的应答、复杂定向字段的服务端规范化、标签挂在素材上时删除标签的效果、`material-delete` 失败时 `failUris` 非空的形状。要这些，只能在逐项约定的真实执行里，在页面传输用的同一个标签页上开一个被动的 `capture --with-values`（第二批第 10 次运行就这样记下了图片删除的应答），由真实写自己的批准覆盖。
10. **不可抓的集中在三类**：花钱（一键起量）、要选真实计划（三条异步端点）、账号条件不够（没有标准计划、规则被禁止新建）；它们的证据只能等条件变化或你另行约定，不用抓包假装补。计划表 `/uni-prom` 里有 26 条真实计划，也是 `async-*`、`boost-*` 的页面：本模块没有任何条目在这个页面上点击。
11. **范围**：本模块 25 条写命令（素材 5、素材上传与起量 4、报表与异步 6、定向包 6、自动规则 4）；计划族的 11 条在 4.1。千川写命令共 36 条。
12. **角色**：按代码，优化师角色（pageRole 515）的登录在下载任务页看不到列表与行内按钮，也没有「新建任务」；本账号的角色没有记录，命令不查角色。做 QT-E04 与 QT-E06 之前先读 `qianchuan account-info`。
13. **驱动的限制**（没在任何真站点上验证过）：iframe、闭合 shadow root、原生 select 与颜色框、文件选择器、拖拽都点不了或被拒绝；页面自己的脚本让页面走开、开窗口、下载时驱动只能事后停；`type` 不产生键盘事件；活动弹窗可能盖住页面；页眉账号卡的「退出登录」驱动按标签拒绝（`LOGOUT_CONTROL`），脚本不在页眉里点任何东西；每个脚本发车前过 `tools/driver-check.mjs --window-seconds`，每个脚本——只看的也一样——只在拦截武装之后运行，并且必须有整页网——所以流程里有 POST 读、不能加整页网的窗口（窗口 C）只有人手版；驱动接进 capture 的接口（`capture --script`，已并入 main）以 `capture --help` 为准。
14. **素材库列表写入后才跟上**（页面自己也等 2 秒；图片行的标签键比 12.5 秒还晚，几分钟后才出现）：任何一次疑似漏过去之后，读回要耐心（2.5、4、6 秒再读）并独立读那个对象；「列表里没有」不等于「没创建」。

### 4.3 抖店（前缀 FX）

**范围**：21 条写命令——`fxg order-remark`、`product-delete`、`product-purge`、`product-recover`、`product-offline`、`product-online`、`stock-set`、`price-set`、`stock-refill`、`stock-refill-exchange`、`stock-alarm-set`、`stock-alarm-delete`、`stock-alarm-switch`、`stock-hot-alarm-set`、`stock-hot-alarm-delete`、`stock-hot-alarm-global`、`product-publish-cancel`、`product-create`、`product-draft-delete`、`product-edit`、`product-image-upload`。

**现状**：21 条都没有真实执行（业务写 0），**没有任何一条抖店写请求、也没有任何一个抖店表单编码的 POST 在线上见过**；已抓到的抖店 POST 全是 JSON（读）。`price-set` 只有预览、`--execute` 被拒（改价请求是 C 级、没有执行路径），抓包不会让它变成可执行。目前没有任何工具新建的抖店对象，所以带对象的条目都要你点名对象并同意；有的对象是抓包造不出来的（草稿、回收站里的垃圾商品、有新版本待审核的商品、已存在的预警规则）。运营者的抖店标签页在交接时被 Chrome 冻结（现在是否仍冻结未知，`dy doctor` 现查）。

| 条目 | 命令 · 稳定编号 | 页面 | 级 | 驱动 | 对象 | 得到什么 |
|---|---|---|---|---|---|---|
| FX-E01 | （无）· FX-03/04/06 | `/ffa/g/list`、`/ffa/morder/order/list`、`/ffa/morder/stock-manage/list` | R0 | 不需要 | 无 | 三页空闲时的非 GET 噪声、`uncovered` 基线；拦截第一次在抖店页面上 |
| FX-E02 | （无）· FX-03/04/06 | 同三页 | R0 | 需要 | 无 | 驱动第一次在真后台：行、复选框、弹层、轻应用抽屉的结构 |
| FX-E03 | 16 条写命令的预读与读回（读命令抽样）· FX-03/04/05/06 | 无（读命令借用已就绪的标签页） | R0 | 不需要 | 你点名商品、订单（只读） | 过滤器是否被认、没有匹配与空回收站的应答、SKU 与预警行字段、开关当前值 |
| FX-E04 | 六条命令的预读与读回 · FX-03/06 | `/ffa/g/list` 各页签、订单页、库存页 | R0 | 不需要 | 你点名商品号、订单号（只读） | 回收站页签的请求与行、商品号过滤器、草稿箱位置、订单编号筛选；(c)(d)：订单页「添加备注」弹窗打开再取消、库存页翻一页让一个 POST 读被拦下（拦截在抖店站点上第一次真的拦下一个请求） |
| FX-E05 | `order-remark` · FX-06 | `/ffa/morder/order/list` | R1 | 不需要 | 你点名订单 | 第一份线上写请求：表单 POST 的编码、令牌位置 |
| FX-E06 | `stock-alarm-set`、`stock-hot-alarm-set` · FX-04 | `/ffa/morder/stock-manage/list` | R1 | 不需要 | 你点名在售商品（无现有规则） | ffa-order 的 JSON 写与表单写 |
| FX-E07 | `product-create` · FX-03 | `/ffa/g/create`（复制入口） | R1 | 不需要 | 你点名来源商品（只读） | 商品创建请求（保存草稿） |
| FX-E08 | `product-image-upload` 的读回前提 · FX-03 | `/ffa/creative/material_center` | R0 | 不需要 | 无 | 素材中心一行与上传应答 URL 的对应 |
| FX-E09 | `product-image-upload` · FX-03 | `/ffa/g/create` | R1 | 不需要 | 来源商品、一张自制极小 PNG | `batchupload` 的 multipart 形状 |
| FX-E10 | `stock-set` · FX-05 | `/ffa/g/list` | R1 | 不需要 | 你点名一次性测试商品 | `batchUpdateStock` 的请求形状 |
| FX-E11 | `product-edit` · FX-03 | `/ffa/g/create`（编辑入口） | R1（有条件） | 不需要 | 名为「DY验收…」的草稿 | `editWithSchema` 的线上体 |
| FX-E12 | `product-recover`、`product-purge` · FX-03 | `/ffa/g/list` 回收站页签 | R2 | 不需要 | 回收站里你认可是垃圾的商品 | 商品应用第一个表单 POST |
| FX-E13 | `product-offline` · FX-03 | `/ffa/g/list` 售卖中页签 | R2 | 不需要 | 你点名在售一次性测试商品 | `batchOffline` 线上形状 |
| FX-E14 | `product-online`（行内上架）· FX-03 | `/ffa/g/list` 已下架页签 | R2 | 不需要 | 你点名已下架测试商品 | `launchProduct` 与 `request_extra` |
| FX-E15 | `product-online`（批量上架）· FX-03 | 同上 | R2 | 不需要 | 同上 | `batchLaunchProduct` 与 `canOnline` |
| FX-E16 | `product-delete` · FX-03 | `/ffa/g/list` 已下架页签 | R2 | 不需要 | 你点名一次性已下架商品（非奖品） | `batchDelete` 线上形状 |
| FX-E17 | `product-draft-delete` · FX-03 | 草稿箱（路径未确认） | R2 | 不需要 | 名为「DY验收…」的草稿 | `batchDeleteDraft` / `deleteDraft` |
| FX-E18 | `stock-alarm-delete`、`stock-hot-alarm-set`（修改形）、`stock-hot-alarm-delete` · FX-04 | `/ffa/morder/stock-manage/list` | R2 | 不需要 | 已存在的预警规则与行 | `batch_del`、热卖修改形、`operateproductsetting` |
| FX-E19 | `stock-alarm-switch`、`stock-hot-alarm-global` · FX-04 | 同上 | R2 | 不需要 | 无（全店开关） | `shop_setting_edit`、`editshopsetting` |
| FX-E20 | `product-publish-cancel` · FX-03 | `/ffa/g/list` | R2 | 不需要 | 有新版本待审核的商品 | `cancelPublish` |
| FX-E21 | `price-set` · FX-05 | `/ffa/g/list` 的 SKU 编辑抽屉 | R2 | 不需要 | 你点名已下架、无可购买库存的一次性商品 | 改价请求（C→A） |
| FX-E22 | `stock-refill`、`stock-refill-exchange` · FX-04 | `/ffa/morder/stock-manage/list` | R2 | 不需要 | 无（全店开关） | 回补开关的两个请求（默认不做） |

#### FX-E01　三页空闲窗口：基线

- **命令 · 编号**：无 · FX-03 / 04 / 06
- **级别 · 驱动 · 对象**：R0 · 不需要 · 无
- **页面与窗口**：`/ffa/g/list`、`/ffa/morder/order/list`、`/ffa/morder/stock-manage/list`（各一次独立运行，各开一个工具自己的后台标签页；页面上不需要有任何特定的行）。窗口 A：`--block-writes --arm-after 30 --seconds 90`（不加 `--keep-tab`、`--allow-logout-page`、`--with-values`）；`[ARMED]` 之后让页面空闲约 60 秒；跑完看 `blockWrites`（`complete`、`uncovered`、`escaped`、`notFailed`、`websocketFrames`）、`notBlocked` 与退出码。
- **得到什么**：不对应单条命令，是后面所有抖店写捕获的底数。① 三个页面在武装之后空闲时自己还发不发非 GET 请求（心跳、埋点），记下名字，之后每次捕获从 `blockedRaw` / `notBlocked` 里把它们扣掉；② `[UNCOVERED]` 基线：这三个页面有没有共享 worker / service worker / 其他站点 iframe / 常开的 WebSocket（外壳的 Frontier 连接），决定之后的捕获能不能说 complete；③ 页面加载阶段（武装之前、必然到达平台）发的非 GET 请求的完整名单，对照 [captures/fxg-2026-09-28.md](captures/fxg-2026-09-28.md)；④ 这是 `capture --url … --block-writes` 在真实站点上的第一次运行（只在无头 Chrome 154、本机回环 http 上量过）。顺带看标签页是否正常关闭、会话是否被登出（`[LOGOUT_CALLED]`）、武装时 `[UNCOVERED]` 点名几个别的抖店标签页。不提升任何命令的证据等级。预期没有写请求；预期记录到武装之前页面加载自发的非 GET（2026-09-28 抓包里见过：外壳的 POST `/doudian/ai/upload_banner_action`、`/ttwid/check/`、`/b/a/api/v1/pinpoint/pagepinpoint/get`、`/b/a/api/home/navigation/guide`、`/ecomauth/loginv1/select_sso`；库存页另有 POST `/stock/manage/list`、`/stock/manage/sku_stock_diagnose`、`/stock/manage/spot_top_banner`；订单页 POST `/api/order/searchConfig`）和 HEAD `/getSecsdkCsrfToken`——它们在武装之前，会到达平台。武装之后拦截只会拿到空闲页面自己发的非 GET，可能一个也没有——所以这三个空闲窗口不能证明拦截在抖店站点上拦得住，那一步由 FX-E04 的 (d) 做。
- **级别理由与漏出时**：R0：不点任何东西、没有对象；页面加载发的请求与人打开页面时相同，这三页 2026-09-28 都被工具打开过，没有登出；拦截只是安全网。漏出时没有对象可复原；若 `[ESCAPED]` 列出业务路径（不是埋点）的非 GET，停止整个战役，用读命令核对该页对应的对象，再报告；若 `[LOGOUT_CALLED]` 或退出 77，运营者在 Chrome-Debug 里重新登录。
- **前置**：Chrome-Debug 在、抖店登录有效（`dy doctor`、`dy session identity --site fxg` 都只读；身份期望取自仓库外的身份基线文件，不取自当前应答）。不需要任何对象。运营者的抖店标签页在交接时被 Chrome 冻结：`--url` 自己开标签页不受影响，但它们会在武装时被点名为 `[UNCOVERED] other tab of the site`（`--url` 窗口的 `[TAB]` 行不数别的标签页）。
- **拦不到 · 未知**：武装之前的页面自发 POST 不拦（正是要量的东西）；WebSocket（Frontier）只计数、不拦；别的抖店标签页不覆盖；`--arm-after` 是计时器、不检查页面是否加载完，后台标签页的定时器会被节流，所以取 30 秒。
- **排位**：整个模块里风险最低、教得最基础：不点任何东西就量出拦截在抖店页面上的覆盖范围、页面自己的非 GET 噪声和 `uncovered` 基线；之后每次写捕获里「拦下了什么 / 漏了什么」都要拿它当底。不依赖页面驱动，现在就能做。

#### FX-E02　驱动在真后台上的第一次：只看

- **命令 · 编号**：无 · FX-03 / 04 / 06
- **级别 · 驱动 · 对象**：R0 · 需要 · 无
- **页面与窗口**：同三页（各需要至少有一行可见的数据；只看，不点）。窗口 A 加脚本（E）：`waitFor`（页面标题词）→ `waitIdle` → `survey`（整页，`max` 150，不带 `reveal`，只说通用词；页面自己的词由操作者肉眼读）→ `count`（表格行数）→ 对第一行再 `survey`（`scope` 限定到该行，看行内操作）；库存页再 `survey` 一次看标签页与对话框入口。不 `hover`、不 `click`。草图已用 `tools/driver-check.mjs` 离线校验：合法、步骤只看（`capture --script` 对它同样要 `--block-writes`、`--out`、不带 `--keep-tab`，窗口 A 本来就武装）。
- **得到什么**：页面驱动在真实站点上的第一次验证（驱动至今只在本地页面上跑过，没有在任何真站点验证）：真实后台里行、复选框、弹层、气泡的结构与按钮文字是否如页面代码所示（批量下架 / 批量上架 / 批量删除、回收站 / 已下架页签、添加备注 / 修改备注 / 批量备注、自定义预警 / 热卖预警、添加预警商品……）、同源与跨源 iframe 的个数（库存页的轻应用抽屉）、`within` dialog 认不认这些弹层、复选框是原生 input 还是样式盒子、`page.visibility` / `focusEmulation` / 每步耗时。之后所有带点击的脚本怎么写、哪些条目能脚本化，都靠它。驱动自己不发请求（只读 DOM）；页面照常发它自己的读请求；拦截只会拿到与 FX-E01 相同的页面自发 POST（若有）。
- **级别理由与漏出时**：R0：只有 `survey` / `waitFor` / `count` / `waitIdle`，没有任何动手步骤。`survey` 不带 `reveal`（`capture --script` 不接受它，见第一节 3），结果里只有通用词；页面自己的词（店铺名、商品标题）由操作者肉眼读，不进日志、不进仓库。漏出时不适用；`survey` 的结果文件留仓库外。
- **前置**：驱动已接进 `capture`（分支 `driver-wiring`，已并入 main：这一条已满足；没有在任何真实站点上跑过）；FX-E01 已做（知道 `uncovered` 基线）；不需要你点名对象。
- **拦不到 · 未知**：驱动进不了 iframe（库存页的轻应用抽屉、批量改价可能在里面，只会报个数），也看不进闭合 shadow root；隐藏标签页里驱动要模拟焦点（auto），期间页面以为自己在前台，会照常发「回到前台就刷新」的读请求；页面自己的脚本若导航 / 开窗口 / 下载，驱动只能事后发现并停下。
- **排位**：紧接 FX-E01、仍不写任何东西：回答「驱动能不能在真实的抖店页面上定位到行内按钮与弹层」，决定后面哪些条目可以脚本化（带 `row` 限定，比人工更不容易点错行），哪些只能人工。

#### FX-E03　读命令抽样：写命令的预读与读回

- **命令 · 编号**：`fxg product-offline`、`product-online`、`product-delete`、`product-recover`、`product-purge`、`product-publish-cancel`、`order-remark`、`stock-set`、`stock-alarm-set`、`stock-alarm-delete`、`stock-alarm-switch`、`stock-hot-alarm-set`、`stock-hot-alarm-delete`、`stock-hot-alarm-global`、`stock-refill`、`stock-refill-exchange` 的预读与读回 · FX-03 / 04 / 05 / 06
- **级别 · 驱动 · 对象**：R0 · 不需要 · 你点名商品、订单（只读）
- **页面与窗口**：无（不开页面；读命令借用一个已就绪的抖店标签页，请求形态来自商品管理、订单管理、库存管理三个页面）。**不是 capture，是一次读命令抽样。** 依次 `dy fxg product-status --product-id <你点名的在售商品>,<一个不可能存在的号> --raw`、`product-recycle-bin`（先不带过滤，再带 `--product-id`）、`order-remarks --order-id <你点名的订单>,<不可能存在的号>`、`sku-list --product-id`、`stock-alarms`、`stock-hot-alarms`、`stock-refill` / `stock-refill-exchange` / `stock-alarm-switch` 各用 `--to` 取任一值做预览（预览只做一次读）、`product-publish-cancel --product-id` 做预览（预览读一次商品列表的全部页签）、`ship-delay-rule`、`can-create-good`。合计约 20 个请求；遇 76 / 77 / 79 立停，不重试。`product-schema` 不放进来（POST `getSchema`，平台是否为发布会话留下东西未知）。
- **得到什么**：补的是上面这些写命令的预读与读回那一半（读请求，B 到 A）：过滤器被不被认（`product_id_name_list`、`order_id`、`product_id[]`、`tab=deleted`）、没有匹配与空回收站的应答形状（`data` 为空列表还是 500）、SKU 与预警行字段的类型，以及各开关当前值的取值（`switch`、`Switch`、`setting_status`）。`--raw` 应答存仓库外对照。没有它，写命令的读回在第一次真实执行时才第一次被平台回答，写出去了读不回只会停在 `ACCEPTED_UNVERIFIED`。不产生任何写请求的证据。预期全是 GET 或读性质的 POST：POST `/stock/manage/list`（`product_id_name_list`）、GET `/product/tproduct/list`（`tab=deleted`；`search_scene=batch_modify_stock` 且 `need_sku=1`；全部页签按商品编号）、GET `/api/order/searchlist`（`order_id`）、GET `/stock/alarm/custom_setting_list`、GET `/order/alarm/getorderalarmsetting`、GET `/stock/increase/switch`、GET `/stock/increase/exchange_switch`、GET `/stock/shop_setting`、GET `/product/tproduct/getShopShipDelayRule`、GET `/product/tproduct/canCreateGood`。没有拦截（命令不是 capture）。
- **级别理由与漏出时**：R0：只读命令走页面传输，每条一两个请求，没有写。漏出时不适用。
- **前置**：一个能应答的抖店标签页：交接时运营者的抖店标签页被冻结（`TAB_UNRESPONSIVE`），要运营者切到前台一次，或关掉它让工具开自己的，或读命令改用 `--transport http`（会话文件要新鲜；这些读命令的 HTTP 形态都没抽样过）；你点名的一个在售商品、一个订单（只读）；身份期望取自仓库外的身份基线文件。
- **拦不到 · 未知**：不经 capture，没有拦截，靠命令是读命令；POST 形态的读在 HTTP 下要先取防伪令牌；`--raw` 应答含商品标题、订单备注与买家相关字段，只放仓库外；这些读命令除第一波 17 条外都没在真实平台上跑过，第一次运行本身就是观察、不是回归。
- **排位**：不用开页面、不用拦截、不用驱动，是便宜的一步：先让平台回答命令自己发的读请求（过滤器、空结果），再去看页面自己怎么发（FX-E04）。

#### FX-E04　商品页与订单页的读：回收站、商品号过滤器、草稿箱、订单编号

- **命令 · 编号**：`fxg product-delete`、`product-recover`、`product-purge`、`product-publish-cancel`、`product-draft-delete`、`order-remark` 的预读与读回 · FX-03 / 06
- **级别 · 驱动 · 对象**：R0 · 不需要 · 你点名商品号、订单号（只读）
- **页面与窗口**：`/ffa/g/list`（页签「全部」「售卖中」「已下架」「回收站」，草稿箱若是页签也在这里；顶部大搜索框与「更多筛选」里的「商品编号」）；`/ffa/morder/order/list`（订单编号筛选与行内「添加备注 / 修改备注」弹窗）；`/ffa/morder/stock-manage/list`（库存列表是 POST）。四次独立运行，人手即可。(a) 商品页：`--block-writes --with-values --arm-after 25 --seconds 150`；`[ARMED]` 之后依次点「回收站」「已下架」「全部」（有草稿箱页签就点它）；在顶部大搜索框各输一次你点名的商品号与一个不可能存在的号并回车；再在「更多筛选」的「商品编号」里同样搜一次；最后切回默认页签。(b) 订单页：不加 `--with-values`（订单行带买家信息，只要请求的键名就够），`[ARMED]` 之后在订单编号筛选里输你点名的订单号搜一次。(c) 订单页的写控件入口：`--block-writes --arm-after 25 --seconds 100`（不加 `--with-values`），`[ARMED]` 之后在你点名的订单那一行点「添加备注」（已有备注的行是「修改备注」），只看弹窗打开，再点弹窗里的「取消」（不输入、不点「确定」），然后什么都不做。(d) 库存页：`--block-writes --arm-after 30 --seconds 90`（不加 `--with-values`），`[ARMED]` 之后在列表上翻一页（库存列表是 POST，武装后被整页网拦下，页面会显示读取失败；只有一页时，换页签或改每页条数也行，只要它发一个 POST 读），什么都不点，也不改筛选。驱动写法草图（`click` 页签、`type` 搜索框、`press` Enter、`waitIdle`）已离线校验。
- **得到什么**：写命令读回与预读那一半在页面上的线上形状（读请求，B 到 A）。① 回收站页签的请求与行：行里 `operations` 的键与状态（`product-recover` / `product-purge` 的闸门）、空回收站答空列表还是 500（决定这两条的读回能不能得到 VERIFIED_SUCCESS）；② 商品号过滤器的真实写法（`id_name_code` 与 `product_id[]` 谁被认）和无匹配的应答；③ 行里的 `is_prize`、`pay_type`、`draft_status`、`publish_id`、`publish_id_str`（解锁 `product-delete` 在写之前读奖品、`product-publish-cancel` 的目标读）；④ 草稿箱的请求路径（两份交接对它的位置说法不一：`/ffa/g/draft` 还是列表页签，这里定下来）；⑤ 订单页订单编号筛选发的键。预期读：GET `/product/tproduct/list`（回收站 `tab=deleted` 且 `status=2`；全部与已下架页签的参数；商品号过滤是 `id_name_code` 还是 `product_id[]`）、草稿列表的请求（路径本身未知，要看）、GET `/api/order/searchlist`（是否带 `order_id`）。写：无。窗口内页面自己的非 GET 被拦并记录。(c)(d) 是拦截在抖店站点上的校准（FX-E01 的空闲窗口量不出它：武装之后空闲的页面可能一个非 GET 也不发）：(c) 打开再取消写控件的弹窗不发任何写，`blockedRaw`、`escaped`、`notBlocked` 里没有业务写；(d) 拦截在抖店站点上第一次真的拦下一个请求（一个 POST 读，无副作用）：要求 `blockWrites.interceptedWrites` 至少 1，被拦的那个请求（预期是 `/stock/manage/list`）在 `blockedRaw` 里且 `answered: true`，`escaped` 为空；`interceptedWrites` 为 0（页面翻页没发 POST，或发了没被拦）则这一步不通过，FX-E05 起的写条目不做。
- **级别理由与漏出时**：R0（R0-点）：(a)(b) 只切页签、输入搜索条件、回车；商品列表与订单列表的读都是 GET，不会被整页网误伤；没有任何一步靠近写按钮（人工只点页签，脚本用标签文字精确限定）。(c) 点的是写控件的入口，只开不确认（取消）；(d) 故意让一个 POST 读失败。漏出时没有写；若 `[ESCAPED]` 有业务路径的非 GET，停下读对应对象核对。
- **前置**：FX-E01、E02 之后；你点名一个商品号与一个订单号（只读）；(a) 的 `--with-values` 文件含标题与经营数字，只放仓库外、只用只印结构的脚本读，所以 (a) 要等能读 `raw` 的读取器（W0-1 的最小版不读 `raw`，第七节），在那之前不做 (a)，其余三次不带 `--with-values`、不受影响。
- **拦不到 · 未知**：库存页的搜索是 POST、在整页网下会失败，所以库存列表的 `product_id_name_list` 过滤器不在这里做，归 FX-E03；页面可能把页签偏好存进 localStorage（千川有先例），做完把页签切回默认的「售卖中」；`--with-values` 记录里有应答，含商品数据。
- **排位**：「一次无害的点击」：只切页签与搜索，却解锁最多的读回形状；排在 FX-E03 之后，先看命令发的读被平台怎么答，再看页面自己怎么发。

#### FX-E05　订单备注：第一份线上写请求

- **命令 · 编号**：`fxg order-remark` · FX-06
- **级别 · 驱动 · 对象**：R1 · 不需要 · 你点名订单（一到两个）
- **页面与窗口**：`/ffa/morder/order/list`（行内「添加备注 / 修改备注」弹窗；批量时先勾选两个订单再点列表上方「批量备注」）。窗口 B：`--block /api/order/addremarks --block-writes --arm-after 30 --seconds 150`（路径网从一开始就拦这个路径，是提前误点的第二道网；它不拦手工单那条路径，所以 `[ARMED]` 之前什么都不点）。`[ARMED]` 之后：(1) 在你点名的测试订单那一行点「添加备注」或「修改备注」，在弹窗里把「备注内容」改成「DY验收备注-1001」（页面拒绝保存没改动的单订单，必须改点什么），点弹窗的确定，被拦；(2) 可选：勾选两个点名订单，点「批量备注」，改备注内容、「覆盖方式」保持页面默认，确定，被拦。人手或脚本化（`click` + `row` containing + `within` dialog + `type`，草图已离线校验）。不要点行内的联系买家、修改地址、发货、取消订单、查看手机号。
- **得到什么**：第一次在线上看见抖店的写请求（A 级，只到请求、不到应答）：POST `/api/order/addremarks` 的路径、query 键与顺序、请求头名（订单应用按代码没有 `X-TT-From-*`，防伪头与签名参数名是否出现）、Content-Type、体的键 / 顺序 / 编码（`star`、`seller_words`、`overwrite`、`order_id`、`appid`、`_bid`、`aid`，`__token` 与 `_lid` 在不在、放哪），单个与批量两种；证实或证伪「订单列表发的是 `addremarks`，不是手工单的 `addManualOrderRemarks`」。交接文档称此前抓到的抖店业务 POST 全是 JSON，没有表单 POST 被线上见过，所以这是表单编码的第一次线上证据，贯穿 11 条用表单发的写命令。ffa-order 请求类还被库存管理页的 7 条写命令共用，这次给它们提供「同一请求类」的旁证（只是旁证）。预期写：POST `/api/order/addremarks`（表单体；query 带 `appid`、`_bid=ffa_order`、`aid`），被拦、不到平台；批量那次多出的 `overwrite` 由「覆盖方式」决定。预期不出现 `addManualOrderRemarks`、`/order/taftersale/addRemark`；出现了说明命令的前提错了。
- **级别理由与漏出时**：R1：漏过去的后果：一个订单的商家备注与旗帜被改，是卖家私有文字、不对买家展示，没有金额、没有对外消息，可在页面里手工精确改回读前的备注与旗帜（`order-remark` 的 restore 协议只有离线验证，命令从没真实执行过，不算已验证的复原）。但对象不是工具新建的（订单做不了工具新建），所以只在读到的原备注不超过 500 字、旗帜在 0..5 内时才算 R1，否则这个订单没有工具内的还原路径，换一个订单。拦截本身在真实 https 站点上没量过（见 FX-E01），所以对象选后果最小的。漏出时：用捕获前读到的原状态（`fxg order-remarks --order-id`，记在仓库外）还原：`fxg order-remark` 的 `--agreement`（预览结果里的 restore 协议；这是一次真实写，要你当场同意），或在页面里手工改回；之后再读 `order-remarks` 核对旗帜与备注回到原值。
- **前置**：你点名一到两个订单并同意其商家备注可能被改（订单号只在仓库外的指令里）；先用 `fxg order-remarks` 读它们的 `remark` 与 `star` 记在仓库外；行要带 `action_map.remark`；FX-E01 已量过订单页基线；FX-E04 的 (c)(d) 已做且干净（(d) 在抖店站点上拦下过一个 POST 读）；备注文字用编造的「DY验收备注-1001」。
- **拦不到 · 未知**：同一行的其他按钮（联系买家走 IM 的 WebSocket，不被拦也看不见；修改地址、发货、取消订单；查看手机号按次扣额度）；侧栏与菜单里的「订单报备」链接（点了就登出会话）；订单应用的 `__token` 与 `_lid` 会在体里带值，记录文件含它们，只放仓库外；批量弹窗的「覆盖方式」页面默认不覆盖，而命令一律 `overwrite=true`，捕获只显示页面发的值；窗口之后页面可能重发被拦的请求，不用 `--keep-tab`。
- **排位**：第一个写捕获：对象后果最小且可精确还原；订单页的读是 GET，整页网不会弄坏列表；一次捕获同时回答「表单 POST 的编码 / 内容类型 / 令牌位置」这条贯穿多条写命令的共同假设，和 ffa-order 请求类的形状。

#### FX-E06　库存预警：自定义预警与热卖预警的添加

- **命令 · 编号**：`fxg stock-alarm-set`、`fxg stock-hot-alarm-set` · FX-04
- **级别 · 驱动 · 对象**：R1 · 不需要 · 你点名在售商品（当前没有这两类规则）
- **页面与窗口**：`/ffa/morder/stock-manage/list`（标签页「自定义预警」与「热卖预警」里的「添加预警商品」对话框）。窗口 B：`--block /stock/alarm/custom/batch_edit --block /order/alarm/hotsellproductsetting --block-writes --arm-after 35 --seconds 180`。库存页的列表是 POST，武装之后翻页与搜索都会失败，所以目标商品要能在对话框的商品选择器里直接选到（选择器走 GET，只列在售商品）。`[ARMED]` 之后：(1) 点「自定义预警」标签 →「添加预警商品」→ 选你点名的测试商品 →「库存低于」填最小值 1（触发不了）→ 确定，被拦；(2) 点「热卖预警」标签 →「添加预警商品」→ 选同一商品 → 数值填页面下限 1000（触发不了）→ 确定，被拦。人手或脚本化（`click` 标签、`click` 添加、`type`、`click` 确定，均 `within` dialog）。
- **得到什么**：第一次在线上看见 ffa-order 的 JSON 写与同一个应用里的表单写：POST `/stock/alarm/custom/batch_edit`（`product_sku_id_list` 元素的 id 类型、`alarm_setting` 的阈值文本形式、`custom_subject_type`、公共字段）与 POST `/order/alarm/hotsellproductsetting` 的新增形（`product_id`、`alarm_count`，没有 `id`）；顺带检验 FX-E05 学到的「同一请求类」是不是真的。B 到 A（请求），应答与平台是否接受仍不知。预期写 2 个：POST `/stock/alarm/custom/batch_edit`（JSON：`product_sku_id_list`、`alarm_setting`、`custom_subject_type`、公共字段）与 POST `/order/alarm/hotsellproductsetting`（表单：`product_id`、`alarm_count`，新增形没有 `id`），均被拦。读（放行）：GET `/stock/alarm/custom_setting_list`、GET `/order/alarm/getorderalarmsetting`、商品选择器的 GET `/product/tproduct/list`（`status=0`、`check_status=3` 一类参数）。
- **级别理由与漏出时**：R1：漏过去的后果：测试商品上多一条预警规则 / 多一行热卖预警，只产生提醒、不改库存、不对外发消息；它们是这次泄漏自己建出来的，删掉就回到原状（删除是真实写，要你同意）。前提：该商品原来没有这两类规则，有的话泄漏会改旧规则，那是 R2，不做。漏出时：核对 `fxg stock-alarms --product-id` 与 `fxg stock-hot-alarms`；多出来的规则或行在页面里删除，或用 `fxg stock-alarm-delete` / `stock-hot-alarm-delete`（真实写，删除不可复原，要你当场同意；对象就是这次泄漏出来的、没有旧内容的规则）。
- **前置**：你点名一个在售商品（选择器只给在售商品），当前没有自定义预警规则、没有热卖预警行（先用 FX-E03 的 `stock-alarms`、`stock-hot-alarms` 读）；全局热卖预警开关是开着的（关着时页面的「添加」不响应，热卖那一半就跳过，开关不为这次捕获去动）；FX-E01、E02 之后；FX-E04 的 (c)(d) 已做且干净（(d) 就是在库存页上拦下过一个 POST 读）。
- **拦不到 · 未知**：库存页上的「一键补现货」（真改库存）与「忽略」按钮不能点；预警的通知方式设置（短信 / 推送）不碰；武装之后库存列表自己的刷新 POST 会失败，页面可能显示读取失败，属预期；阈值要选触发不了的值，否则泄漏的规则会立刻提醒；路径网里不放 GET 与 POST 同路径的接口。
- **排位**：第二个写捕获：后果小、可删除，比货架类写便宜；一次窗口看到 ffa-order 的两种写（JSON 与表单），并检验 FX-E05 的结论能不能外推。

#### FX-E07　商品创建：保存草稿的请求

- **命令 · 编号**：`fxg product-create` · FX-03
- **级别 · 驱动 · 对象**：R1 · 不需要 · 你点名来源商品（只复制、只读）
- **页面与窗口**：`/ffa/g/create`（带复制入口参数打开：`/ffa/g/create` 加 `copyid` 与 `entrance=copy` 参数，复制的来源是你点名的一个商品）。窗口 B：`--block /product/tproduct/addWithSchema --block-writes --arm-after 40 --seconds 180`。页面加载阶段的 `getSchema` POST（复制上下文）在武装之前，放行。`[ARMED]` 之后由人操作：把标题改成「DY验收商品-1001」，点「保存草稿」，被拦。**不用驱动点这个页面**：页面有 `publishClickStat` 反模拟点击上报（平台配置打开才发），受信任的 CDP 点击会不会被它当成模拟，不知道。若页面校验挡住保存（复制出的表单缺必填项），记下是哪类提示，不要为了过校验去补写别的东西。
- **得到什么**：第一次在线上看见抖店商品创建请求：POST `/product/tproduct/addWithSchema?check_status=<n>` 的体顶层键与顺序（`schema`、`category_id`、`context`、`pass_through_extra`、`getExtraParams` 展开出的键，命令的体里没有这一块，`request_extra` 或 `_signError`、`promotion_plan_info`、`check_status`、`session`），`appid` 在体里是数字 1 还是文本、「保存草稿」是不是 `check_status=1`，页面请求类加的 `__token`、`_lid`、`X-TT-From-*` 头的有无与位置。页面加载阶段的 `getSchema`（复制上下文）是读请求，可与 `fxg product-schema --copy-id` 的预览逐键比（只比键与结构）。还会暴露提交前的页面步骤（装修生成 `saveDecorateInfo`、尺码表保存、`publishClickStat` 反模拟点击上报）是不是额外的写端点。`product-edit` 的体是同一个体加 `product_id`，所以它也近一步。发布按钮（`check_status=2`）不在这次里（R2、收益低，不提议）。预期写：POST `/product/tproduct/addWithSchema?check_status=1`（JSON），被拦。提交前可能先有别的非 GET（`saveDecorateInfo`、尺码表模板保存、`publishClickStat`）：整页网把它们也拦下，页面可能因此停在那一步、根本不发 `addWithSchema`；那样第一阶段只学到这些前置写的形状。第二阶段（仅当第一阶段停在前置写上，且读完第一阶段记录后）才考虑只用路径网放行前置写、只拦 `addWithSchema`，那会让前置写到达平台，要重新评估并让你重新批准。
- **级别理由与漏出时**：R1：漏过去的后果：店里多一个名为「DY验收商品-1001」的草稿，来源商品只被读、不被改；删草稿即可。还有一个未知：打开发布页本身会不会在平台侧留下自动草稿，在武装之前、拦不到，用前后草稿计数核对。漏出时：比较 `fxg product-counts` 的 `draft` 计数前后；在页面草稿箱里找到并删掉多出的草稿（页面批量删除，或 `fxg product-draft-delete --product-id <号> --execute`，真实写、不可复原，要你同意；对象是这次泄漏出来的草稿）。
- **前置**：**先在 `/ffa/g/create?copyid=…` 做一次空闲窗口**（窗口 A：`--block-writes --arm-after 40 --seconds 90`，不点；这一页从没被工具打开过，登出风险未知，打开发布页本身会不会留下自动草稿也未知，所以这次空闲窗口不是纯 R0，并进本条目的约定），前后各读一次 `fxg product-counts` 的 `draft` 计数；落到登录页或退出 77 则停；你点名一个来源商品（只复制、只读）；先读 `fxg can-create-good --copy-id` 与 `fxg product-counts`（记下 `draft` 计数）；不要事先跑 `fxg product-schema`（POST，平台是否留发布会话未知，让页面自己做那一次）；FX-E01、E02、E05 之后。
- **拦不到 · 未知**：复制页会发很多后台请求与埋点（记录量大）；「发布商品」按钮紧挨着「保存草稿」，人工要点对；页面加载的副作用在武装之前、拦不到；页面若把草稿自动保存做成定时 POST，会在武装之后被拦并出现在记录里；响应头不记录；窗口之后页面可能自己重发，不用 `--keep-tab`。
- **排位**：商品创建是抖店写入里请求体最大、未知最多的一条（`getExtraParams`、`request_extra`、`appid` 类型、按钮对应）；保存草稿的泄漏代价在所有商品写里最小（多一个可删的草稿），一次捕获还能把 `product-edit` 的体形一并推近。

#### FX-E08　素材中心：上传应答 URL 与素材行的对应

- **命令 · 编号**：`fxg product-image-upload` 的读回前提 · FX-03
- **级别 · 驱动 · 对象**：R0 · 不需要 · 无
- **页面与窗口**：`/ffa/creative/material_center`（素材中心；本项目从未打开过这个页面）。窗口 A 加 `--with-values`：`--block-writes --with-values --arm-after 25 --seconds 90`：页面自己加载图片列表（POST `get_info`，在武装之前，放行）；`[ARMED]` 之后只看，不翻页、不筛选（列表若是 POST，武装之后会失败）。
- **得到什么**：给 `product-image-upload` 补独立读回的前提：素材中心一行与上传应答里的 URL 怎么对应（`byte_url`、`photo_info` 的 `Uri` 是否出现在 URL 里）。有了它，上传成功才有可能从 `ACCEPTED_UNVERIFIED` 升到可核对。读请求，B 到 A。预期读：POST `/shopuser/material/get_info`（页面读 `data` 里的 `material_info_list`，行有 `material_id`、`name`、`byte_url`、`photo_info`、`audit_status`、`size`）。写：无；拦截只会拿到页面自发的埋点 POST。
- **级别理由与漏出时**：R0：只读。但这个页面项目从未打开过：订单报备页的前例说明某个抖店页面打开就会把会话登出，不能担保它不会；代价是运营者重新登录一次，不是数据写。漏出时：若会话被登出（`[LOGOUT_CALLED]`、退出 77），运营者在 Chrome-Debug 里重新登录，再读一次身份。
- **前置**：FX-E01、E02 之后；库里至少有一张图（否则只学到空列表的形状）；`--with-values` 文件含带签名的图片网址，只放仓库外，要等能读 `raw` 的读取器才读得了（W0-1 的最小版不读 `raw`，第七节）；这个页面从没被工具打开过，按 R0-点 单独问你，并要你明说接受未知的登出风险。
- **拦不到 · 未知**：页面可能有 iframe 轻应用；列表翻页 / 筛选是 POST，武装后失败；新页面的登出行为未知；素材中心有删除、移动等按钮，一个也不点。
- **排位**：只读，但要打开一个没开过的页面，所以放在已经量过基线与页面结构之后；只有 `product-image-upload` 需要它，排在它前面一位。

#### FX-E09　商品图片上传的 multipart 形状

- **命令 · 编号**：`fxg product-image-upload` · FX-03
- **级别 · 驱动 · 对象**：R1 · 不需要 · 来源商品（只读）、一张自制极小 PNG
- **页面与窗口**：`/ffa/g/create`（商品图片字段的「本地上传」；与 FX-E07 同一个页面，但独立一次运行；复制入口参数同 FX-E07）。窗口 B：`--block /product/img/batchupload --block-writes --arm-after 40 --seconds 180`。`[ARMED]` 之后由人：在图片字段点「本地上传」，在系统文件框里选一张自己做的极小 PNG（文件名「DY验收图-1001」），页面发 `batchupload`，被拦。驱动做不了（文件选择器被拒绝）。
- **得到什么**：POST `/product/img/batchupload` 的 multipart 形状（B 到 A）：字段名与顺序（`image[0]`……、最后的 `extra` 文本部分）、query 是否真的只有 `_bid`、有没有 `appid` / `__token` / `_lid`、请求头；与命令预览逐项比，并确认页面用的是 `batchupload` 而不是素材中心的 `upload_image`。多部分文件体经页面传输发出这个机制本身已在千川的真实上传里走通，所以这一条剩下的只是抖店端点的形状；应答被拦、看不到，所以「URL 是不是图片字段要的值」仍不知。预期写：POST `/product/img/batchupload?_bid=ffa_goods`（multipart：`image[0]`……与最后的 `extra={request_source:pc}`），被拦。文件内容部分 Chrome 不交出来（记录里标 `postDataMissing` / `postDataPartsMissing`），字段名预计在文本部分里，能不能还原要看 `postDataEntries` 的实际内容，这也是这次要看的东西。
- **级别理由与漏出时**：R1：漏过去的后果：素材库多一张极小的测试图，不花钱、不对外发消息；但没有删除命令，只能运营者在素材中心手工删。图是这次泄漏自己建出来的。漏出时：在素材中心手工删除这张图（页面功能，无命令；FX-E08 之后才知道怎么找到它）。**本条目没有读命令可做独立读回**（`src/commands/fxg` 的读命令里没有读素材中心的）：窗口前后各由操作者在素材中心页记一次素材总数（只记数）；`blockedRaw` 里 `batchupload` 为 `answered: true`、`escaped` 与 `notBlocked` 为空、前后总数相同，才算没有漏出。
- **前置**：同 FX-E07 的来源商品（只读），含 FX-E07 的前置里那次 `/ffa/g/create` 空闲窗口；一张自己做的极小 PNG；FX-E08 已做且没有登出（泄漏时才找得到那张图，窗口前后也要在那一页记总数）。
- **拦不到 · 未知**：原生文件选择框会在运营者屏幕上弹出，需要人；文件部分内容不在记录里（只能证明字段名，不能证明字节）；窗口之外页面可能重试上传。
- **排位**：图片上传是抖店里唯一走 multipart 的写；对象后果最小，FX-E07 的同一类页面准备工作可复用。

#### FX-E10　改库存

- **命令 · 编号**：`fxg stock-set` · FX-05
- **级别 · 驱动 · 对象**：R1 · 不需要 · 你点名一次性测试商品
- **页面与窗口**：`/ffa/g/list`（勾选商品后列表上方的「批量改库存」弹窗；弹窗的商品与 SKU 列表是 GET）。窗口 B：`--block /product/tproduct/batchUpdateStock --block-writes --arm-after 30 --seconds 150`。`[ARMED]` 之后：勾选你点名的一次性测试商品（`check` + `row` containing），点「批量改库存」，打开「增量修改库存」模式、把那个 SKU 加 1，点确定，被拦。人手或脚本化。
- **得到什么**：POST `/product/tproduct/batchUpdateStock` 的线上请求形状（B 到 A）：JSON 体的键 / 顺序 / 类型（`req_token`、`stock_incremental`、`update_stock_items` 里 `spec_detail_ids`、`stock_num`、`sku_type`、`stock_num_map`、`sku_id`、`sku_name`、`stock_inc_info`、`exclude_stock`）、有没有 `update_scene`、公共字段与头。`req_token` 等于最近一次列表应答 `x-tt-logid` 这一点看不到：capture 不记录响应头，只能比 `req_token` 的格式（长度、字符集）；这个关系要等第一次真实写才能知道，或另做响应头记录。预期写：POST `/product/tproduct/batchUpdateStock`（JSON），被拦。读（放行）：弹窗的 GET `/product/tproduct/list`（`search_scene=batch_modify_stock`、`need_sku=1`、`id_name_code`）。
- **级别理由与漏出时**：R1：漏过去的后果：一个 SKU 库存加 1，在页面里改回原值（`fxg stock-set` 在共享改动 S1 合并前一个请求也发不出，所以不能当复原手段）；风险是并发订单让原值对不上，所以只选不在售卖、没有订单进来的一次性商品。该商品要有可读的原库存。漏出时：读 `fxg sku-list --product-id`，库存比记下的原值多 1 就在页面里改回。
- **前置**：你点名的一次性测试商品（至少一个 SKU，已下架或确认没有订单），先用 `sku-list` 读原库存记在仓库外；FX-E02 已验证驱动认得这个弹窗（否则人工）；FX-E05 之后；共享改动 S1（传输层给出应答头 `x-tt-logid` 的值）没合并：它不是本条目的前提（页面自己发请求），但在它合并之前 `fxg stock-set` 发不出任何写请求、预览里 `req_token` 只是 null，所以不能当复原手段，与预览逐项比时 `req_token` 也只比格式。
- **拦不到 · 未知**：这个构建里的「减」按钮是坏的（页面代码读出），只做增量或设置为统一库存；并发订单；响应头不记录（`req_token` 的来源不能验证）；轻应用「编辑库存」抽屉是另一个功能，不在这里。
- **排位**：库存写在抖店里最常用（FX-05），请求有隐藏输入 `req_token`，是读代码最没把握的一条；加 1 的泄漏代价小且可精确写回。

#### FX-E11　商品编辑（草稿）

- **命令 · 编号**：`fxg product-edit` · FX-03
- **级别 · 驱动 · 对象**：R1（有条件）· 不需要 · 名为「DY验收…」的草稿
- **页面与窗口**：`/ffa/g/create`（带编辑入口参数打开一个草稿商品：`/ffa/g/create` 加 `product_id` 参数）。窗口 B，做法同 FX-E07：`--block /product/tproduct/editWithSchema --block-writes --arm-after 40 --seconds 180`；`[ARMED]` 之后由人把标题末尾加一个字，点「保存草稿」，被拦。
- **得到什么**：POST `/product/tproduct/editWithSchema?check_status=<n>` 的线上体（预期是创建体加 `product_id`）和编辑入口的 `getSchema` 上下文（`product_id`），B 到 A。同时再次确认 FX-E07 学到的请求类特征（`__token`、`_lid`、`X-TT-From-*`、`request_extra`）在编辑上一致。预期写：POST `/product/tproduct/editWithSchema?check_status=1`（JSON），被拦。读（放行）：加载阶段的 `getSchema`（`product_id` 上下文）。同样可能先有 `saveDecorateInfo` 等前置写，处理办法同 FX-E07。
- **级别理由与漏出时**：R1，仅当对象是一个名为「DY验收…」的草稿时：漏过去的后果只是草稿标题多一个字，可改回。若手边只有在售商品，漏过去会触发新版本 / 审核这类平台语义（部分可复原），那是 R2，不做。漏出时：草稿标题在页面里改回，或用 `product-edit` 结果里的 `undo.spec`（真实写，要你同意）。
- **前置**：一个名为「DY验收…」的草稿：要么你在页面里手工建一个，要么先有一次获批的 `product-create --mode draft` 真实运行（这是另一次写，本计划不安排）。在此之前本条目做不了。另在编辑入口（`/ffa/g/create?product_id=…`）上先做一次同 FX-E07 前置的空闲窗口（窗口 A，`--block-writes --arm-after 40 --seconds 90`，不点；前后各读一次 `fxg product-counts` 的 `draft` 计数），干净了才做；复制入口的那次空闲窗口代替不了它（编辑入口的 `getSchema` 上下文不同）。
- **拦不到 · 未知**：同 FX-E07（反模拟点击上报，所以用人工）；编辑在售商品的平台语义（新版本、审核）未知，所以不对在售商品做。
- **排位**：依赖一个草稿对象，对象具备后才排得上；FX-E07 已经把同一个体的主体读到，这一条只补编辑的差别。

#### FX-E12　回收站：恢复与彻底删除

- **命令 · 编号**：`fxg product-recover`、`fxg product-purge` · FX-03
- **级别 · 驱动 · 对象**：R2 · 不需要 · 回收站里你认可是垃圾的商品
- **页面与窗口**：`/ffa/g/list`（「回收站」页签的行内「恢复」与「删除」〔彻底删除〕）。先做 FX-E04 看回收站里有没有你认可的垃圾商品。窗口 B：`--block /product/tproduct/batchRecover --block /product/tproduct/completeDelete --block-writes --arm-after 30 --seconds 150`。`[ARMED]` 之后：点「回收站」页签，在垃圾商品那一行点「恢复」，确认框确定，被拦。彻底删除的「删除」只在需要时另开一次窗口做。人手，或脚本化（`click` 页签、`click` 恢复 + `row` containing、`click` 确定 `within` dialog）。
- **得到什么**：抖店商品应用的第一个表单 POST 的线上形状（B 到 A）：POST `/product/tproduct/batchRecover` 与 `/product/tproduct/completeDelete` 的体是否只有 `product_ids[]` 与公共字段（没有 `operation_id`、`channel_type`）、内容类型与编码、`__token` / `_lid` / `X-TT-From-*` 头的有无。`purge` 的体与 `recover` 同形，只证明路径名，收益低。预期写：POST `/product/tproduct/batchRecover`（表单，只有 `product_ids[]` 与公共字段），被拦；需要时 POST `/product/tproduct/completeDelete`（同形），被拦。读（放行）：回收站页签的 GET `/product/tproduct/list`（`tab=deleted`）。
- **级别理由与漏出时**：R2：彻底删除一旦漏过去不可复原；恢复漏过去把商品挪进草稿箱、回不到原状态（本工具没有回头路）。对象是已在回收站里、你认可当垃圾的商品，实际代价只是垃圾被动了；但按规则删除类一律 R2。漏出时：恢复漏了：商品成了草稿，在页面草稿箱里删掉（它本来就是垃圾）；彻底删除漏了：不可复原，记录事实，停止整个战役。
- **前置**：回收站里有一个你点名、认可是垃圾的商品（工具不新建；回收站是空的就做不了）；FX-E04 已看过回收站行的 `operations`；FX-E05 或 E06 已经在真实站点上得到过 `[BLOCKED]` 并读回对象没变，才能碰任何 R2。
- **拦不到 · 未知**：行内「更多」类的悬停菜单与「预览」（开新窗口，驱动会停、人工别点）；回收站页签的行没有名字之外的标识时要靠商品号 `row` containing；窗口之后页面可能重发。
- **排位**：货架类里最便宜的一条：对象本来就是垃圾，泄漏代价最低；又是抖店商品应用请求类的第一次线上形状。回收站是空的就顺延到 FX-E13。

#### FX-E13　下架

- **命令 · 编号**：`fxg product-offline` · FX-03
- **级别 · 驱动 · 对象**：R2 · 不需要 · 你点名在售一次性测试商品
- **页面与窗口**：`/ffa/g/list`（「售卖中」页签的行内「下架」；批量时勾选两个再点「批量下架」）。窗口 B：`--block /product/tproduct/batchOffline --block-writes --arm-after 30 --seconds 150`。`[ARMED]` 之后：在你点名的在售测试商品那一行点「下架」，确认框确定，被拦；可选再勾选两个点名商品，点「批量下架」，确定，被拦。人手或脚本化（`click` 下架 + `row` containing、`click` 确定 `within` dialog）。
- **得到什么**：POST `/product/tproduct/batchOffline` 的线上形状（B 到 A）：表单体键与顺序（`product_ids[]`、`channel_type`、`operation_id`）、行内按钮与批量按钮的 `operation_id` 前缀（`single_offline_` 还是 `batch_offline_`）、`__token` / `_lid` / `X-TT-From-*` 的有无、确认框是页面自己的还是列表宿主提供的 `renderShelveOrOffModal`（宿主的 `onClickOk` 可能往请求里加字段，只比键名）。预期写：POST `/product/tproduct/batchOffline`（表单：`product_ids[]`、`channel_type=10`、`operation_id`、公共字段），被拦。热销、拼团、投放计划的确认提示来自行数据，不另发请求。
- **级别理由与漏出时**：R2：漏过去的后果：一个在售商品被下架。回头路只有条件地成立：`product-online` 只收读作 `check_status` 7 的商品，下架之后平台把 `check_status` 留成几线上不知道，页面还写再次上架可能需要重新审核；所以不算平凡可逆。对象不是工具新建的。漏出时：先读 `fxg product-status --product-id`；若已下架：在页面点「上架」，或 `fxg product-online --from offline`（真实写、从未跑过、要你同意，只收 `check_status` 7）；上架后可能需要重新审核，泄漏窗口内错过的订单不可挽回。
- **前置**：你点名一个在售的一次性测试商品，明确同意它可能被下架；先用 `fxg product-status` 读到 on-sale 并记下；FX-E05 或 E06 已在真实站点得到过 `[BLOCKED]`；FX-E12 之后更稳（FX-E12 已看过商品应用的表单 POST）。
- **拦不到 · 未知**：宿主确认框可能带页面代码里没有的字段（正是要看的）；渠道品同步（`sync_sub_product`）只在开了渠道品的店铺出现；窗口之后页面可能重发被拦的请求。
- **排位**：下架是最常用的货架写，请求带 `operation_id` 和 `channel_type`，这两个值的来源是读代码推出的，值得线上确认；放在回收站两条之后，是因为它的对象是真实在售商品。

#### FX-E14　行内上架与 `request_extra`

- **命令 · 编号**：`fxg product-online`（行内上架）· FX-03
- **级别 · 驱动 · 对象**：R2 · 不需要 · 你点名已下架测试商品（读作 `check_status` 7）
- **页面与窗口**：`/ffa/g/list`（「已下架」页签的行内「上架」）。窗口 B：`--block /product/tproduct/launchProduct --block-writes --arm-after 30 --seconds 150`。行内上架按代码不先发 `canOnline`，所以整页网可以用。`[ARMED]` 之后：在你点名的已下架测试商品那一行点「上架」，确认框点「立即上架」，被拦。人手或脚本化。
- **得到什么**：行内「上架」发的请求（不是 `product-online` 实现的批量请求）的线上形状：POST `/product/tproduct/launchProduct` 的 JSON 体（`product_id`、`overwrite_pay_type`、`channel_type`、`operation_id` 前缀 `single_online_`、`request_extra`）。关键是 `request_extra`：页面用的键名（预期 `_aToken`，算不出时是 `_signError`），以及值是否等于 `product-online --with-request-extra` 的算法在内存里算出的值（用 `launchRequestExtra` 与一次身份读得到的店铺号算，只输出相同 / 不同，不打印值）。这决定「工具自己算页面令牌这条路对不对」。平台是否要求它仍不知（被拦的请求没有应答）。预期写：POST `/product/tproduct/launchProduct`（JSON），被拦；没有 `canOnline`。若页面对这个商品走了「提交审核」分支，发的仍是同一个端点。
- **级别理由与漏出时**：R2：漏过去的后果：一个商品被上架到售卖中（可直接上架的）或被提交审核（其他状态的）：对外可见、可能产生订单，回头路是 `product-online` / `product-offline` 的反向写，从未真实跑过。漏出时：在页面点「下架」，或 `fxg product-offline --from on-sale`（真实写，要你同意）；核对泄漏窗口内有没有进来的订单；被提交了审核的要在页面撤销审核。
- **前置**：你点名一个已下架、读作 `check_status` 7 的一次性测试商品，且没有可购买的库存或价格（避免泄漏时真被买走）；先用 `fxg product-status` 读到并记下；一次身份读拿店铺号只在内存里用；FX-E13 之后。
- **拦不到 · 未知**：行内按钮背后的函数是读代码推出来的，本分析没有重读脚本库；宿主确认框未知；记录文件里的 `request_extra` 编码了店铺号，只放仓库外，比较只在内存里做。
- **排位**：比批量上架便宜：没有放行的前置 POST，整页网的通用网全程有效；而且它回答 `request_extra` 这个全模块最大的单点未知。

#### FX-E15　批量上架与 `canOnline`

- **命令 · 编号**：`fxg product-online`（批量上架）· FX-03
- **级别 · 驱动 · 对象**：R2 · 不需要 · 同 FX-E14
- **页面与窗口**：`/ffa/g/list`（「已下架」页签，勾选后列表上方的「批量上架」）。窗口 B2（两段式，有意的例外）：`--block /product/tproduct/batchLaunchProduct --block /product/tproduct/launchProduct --block-writes --arm-after 45 --seconds 180`。`canOnline` 是页面确认之前的前置 POST，整页网会把它拦下、确认框也就出不来，所以这里故意在武装之前由人做前置：勾选你点名的已下架测试商品，点「批量上架」（`canOnline` 此时放行，会到达平台），等确认框出现；然后等到 `[ARMED]` 那一行之后再点确认，被拦。两个上架路径的路径网从一开始就在，万一提前点了确认也会被拦；武装之后的整页网覆盖其他路径。这是对「武装之前什么都不点」的又一处有意例外（第二节 12 的两段式，已在第八节 7 单独问你）；与 QP 各条不同的是，这里武装前点「批量上架」会触发一个是否只读没证明的 `canOnline`，它会到达平台。
- **得到什么**：`product-online` 实际实现的那个批量请求的线上形状：POST `/product/tproduct/batchLaunchProduct` 的表单体（`product_ids[]`、`channel_type`、`operation_id` 前缀 `batch_online_`、`request_extra` 嵌套键的编码，如 `request_extra` 的方括号写法）、先发的 POST `/product/tproduct/canOnline`（JSON）的请求与应答（它是不是只读线上没见过）。如果 `product-online` 以后改成发行内的 `launchProduct`，这一条就不需要。预期放行：POST `/product/tproduct/canOnline`（JSON，一次，到达平台）。写（被拦）：POST `/product/tproduct/batchLaunchProduct`（表单）。
- **级别理由与漏出时**：R2：漏过去的后果同 FX-E14（商品被上架或提交审核）；另外 `canOnline` 按设计到达平台，它是否只读没证明；路径网只认两个已知路径，武装之后才有整页网。所以比 FX-E14 更差，只有 FX-E14 做完、确认框行为已知之后才做。漏出时同 FX-E14：页面点「下架」或 `fxg product-offline --from on-sale`（真实写，要你同意）；核对窗口内的订单。
- **前置**：同 FX-E14 的对象与读；FX-E14 已做完并读回对象没变；你知道 `canOnline` 会到达平台并同意。
- **拦不到 · 未知**：`canOnline` 到达平台（设计如此）；前置点击在武装之前，这一段只有两个路径网保护；宿主确认框若调用别的路径，路径网拦不住；人要在 45 秒内完成前置，来不及就重来。
- **排位**：只有想知道批量请求的编码时才需要；放在 FX-E14 之后，因为 FX-E14 已经回答了最大的未知，而这一条的拦截条件更差。

#### FX-E16　删除（移入回收站）

- **命令 · 编号**：`fxg product-delete` · FX-03
- **级别 · 驱动 · 对象**：R2 · 不需要 · 你点名一次性已下架商品（`is_prize` 为假）
- **页面与窗口**：`/ffa/g/list`（「已下架」页签的行内「删除」；批量时勾选两个再点「批量删除」）。窗口 B：`--block /product/tproduct/batchDelete --block-writes --arm-after 30 --seconds 150`（子串匹配会把 `batchDeleteDraft` 一并拦下，无妨）。`[ARMED]` 之后：在你点名的一次性已下架商品那一行点「删除」，确认框（商品将迁移至回收站）点确定，被拦；可选再做批量。人手或脚本化。
- **得到什么**：POST `/product/tproduct/batchDelete` 的线上形状（B 到 A）：行内「删除」是否只发 `product_ids[]`，批量按钮是否另带 `channel_type` 与 `operation_id` 前缀 `batch_delete_`，以及确认框文案。配合 FX-E04 看到的行里 `is_prize`，可确认命令能不能在写之前读到奖品标记（奖品由同一请求彻底删除）。预期写：POST `/product/tproduct/batchDelete`（表单；行内预期只有 `product_ids[]` 与公共字段），被拦。渠道品店铺成功后才会再发 `batchSyncSubProductStatus`，被拦的请求没有成功，不会出现。
- **级别理由与漏出时**：R2：漏过去的后果：商品进回收站，本工具没有回原状态的路（`product-recover` 只回草稿箱）；若它是奖品商品，同一请求会彻底删除。对象不是工具新建的。漏出时：在页面回收站点「恢复」或 `fxg product-recover`（回草稿箱，真实写，要你同意）；奖品商品无路可回，所以对象必须先由 FX-E04 的行数据确认不是奖品。
- **前置**：你点名一个一次性的已下架商品，FX-E04 的行数据显示 `is_prize` 为假，你同意它可能进回收站；FX-E12 之后。
- **拦不到 · 未知**：奖品标记要先读到，读不到就不做；渠道品同步；窗口之后页面可能重发。
- **排位**：删除比下架更重，放在下架与上架之后；形状与 FX-E12 的表单 POST 接近，所以收益主要是 `operation_id` 与批量差别。

#### FX-E17　草稿删除

- **命令 · 编号**：`fxg product-draft-delete` · FX-03
- **级别 · 驱动 · 对象**：R2 · 不需要 · 名为「DY验收…」的草稿
- **页面与窗口**：草稿箱（路径未确认：一份交接写 `/ffa/g/draft`，另一份写成 `/ffa/g/list` 的页签；FX-E02 与 FX-E04 之后才定）。窗口 B：`--block /product/tproduct/batchDeleteDraft --block /product/tproduct/deleteDraft --block-writes --arm-after 30 --seconds 150`。`[ARMED]` 之后：在名为「DY验收…」的草稿那一行点「删除」（或勾选后点「批量删除」），确认框点确定，被拦。
- **得到什么**：POST `/product/tproduct/batchDeleteDraft`（或行内的 `deleteDraft`）的线上体与草稿箱的位置（页签还是独立页面）；确认框文案；是否带 `operation_id`。配合 FX-E04 的草稿列表请求，可给命令补上「这是不是草稿」的读。预期写：POST `/product/tproduct/batchDeleteDraft`（表单，`product_ids[]`），或行内的 `deleteDraft`（`product_ids`），被拦。
- **级别理由与漏出时**：R2：删除类，漏过去不可复原。对象是名为「DY验收…」的一次性草稿，实际代价只是它没了，但按规则是 R2。漏出时不可复原；记录事实（草稿本来就是要清理的）。
- **前置**：一个名为「DY验收…」的草稿（来自一次获批的 `product-create --mode draft` 真实运行，或你手工建）；在那之前做不了；FX-E07 之后。
- **拦不到 · 未知**：草稿箱页面可能是没开过的新页面（登出风险）；命令读不出「是不是草稿」，所以这里的对象必须是你亲眼见过的草稿。
- **排位**：依赖草稿对象，且是删除；放在创建与编辑之后。

#### FX-E18　预警的删除与热卖预警的修改

- **命令 · 编号**：`fxg stock-alarm-delete`、`fxg stock-hot-alarm-set`（修改形）、`fxg stock-hot-alarm-delete` · FX-04
- **级别 · 驱动 · 对象**：R2 · 不需要 · 已存在的预警规则与热卖预警行
- **页面与窗口**：`/ffa/morder/stock-manage/list`（「自定义预警」与「热卖预警」里已存在的行）。窗口 B：`--block /stock/alarm/custom/batch_del --block /order/alarm/hotsellproductsetting --block /order/alarm/operateproductsetting --block-writes --arm-after 35 --seconds 180`。`[ARMED]` 之后：(1)「自定义预警」里在那条测试规则上点「删除」，确认，被拦；(2)「热卖预警」里在那一行点「编辑」，改成另一个值，确定，被拦；再点「删除」，确认「是否确认删除」，被拦。人手或脚本化。
- **得到什么**：POST `/stock/alarm/custom/batch_del`（JSON，`custom_alarm_ids` 元素的类型）、POST `/order/alarm/hotsellproductsetting` 的修改形（多一个 `id`）、POST `/order/alarm/operateproductsetting`（`id`、`operate_type` 为 3）的线上形状（B 到 A）。热卖预警的行删除是真删除还是只做标记，这里仍看不到（被拦、没有应答）。预期写 3 个均被拦；读（放行）：两个预警列表的 GET。
- **级别理由与漏出时**：R2：删除漏过去不可复原（规则或行没了，只能以新 ID 重建）；编辑漏过去会改旧值。对象不是工具新建的，除非规则与行来自此前获批的真实写。漏出时：删除漏了：用 `fxg stock-alarm-set` / `stock-hot-alarm-set` 以新 ID 重建（真实写，要你同意）；编辑漏了：`stock-hot-alarm-set` 用旧值写回。
- **前置**：库存页上要先有一条自定义预警规则与一行热卖预警：来自此前获批的真实 `stock-alarm-set` / `stock-hot-alarm-set` 写，或运营者在页面里手工建、你点名的测试商品上的行（规则与行没有名字，按商品认）；在那之前做不了；FX-E06 之后。
- **拦不到 · 未知**：「忽略」「一键补现货」按钮不能点；全局热卖开关关着时「添加」不响应但编辑与删除不受影响；窗口之后页面可能重发。
- **排位**：需要已存在的行，且包含删除；放在添加类捕获与真实写都做过之后。

#### FX-E19　全店预警开关

- **命令 · 编号**：`fxg stock-alarm-switch`、`fxg stock-hot-alarm-global` · FX-04
- **级别 · 驱动 · 对象**：R2 · 不需要 · 无（全店开关）
- **页面与窗口**：`/ffa/morder/stock-manage/list`（「自定义预警」总开关；「热卖预警」全局开关）。窗口 B：`--block /stock/shop_setting_edit --block /order/alarm/editshopsetting --block-writes --arm-after 35 --seconds 150`。先用 FX-E03 的读知道两个开关现在的状态：`[ARMED]` 之后点一次开关；若现在是开的，页面会先弹「确定要关闭…吗」的确认，点确认，被拦。
- **得到什么**：POST `/stock/shop_setting_edit`（JSON：`setting_type` 与 `setting_status`，0 开 1 关）和 POST `/order/alarm/editshopsetting`（JSON：`setting_type`、`operate` 1 或 2、`alarm_count`）的线上形状（B 到 A），含类型（数字还是文本）与键序。预期写：这两个，被拦。读（放行）：GET `/stock/shop_setting`、GET `/order/alarm/getorderalarmsetting`。
- **级别理由与漏出时**：R2：全店范围的开关：漏过去会让整店的自定义预警或热卖预警停用 / 启用，期间的提醒会错过；可以翻回，但错过的提醒补不回。拿当前是关着的那个开关做（漏过去只是变成开）后果最小，两个都是开着时只能接受关闭方向的风险。漏出时：在页面翻回原状态，或 `fxg stock-alarm-switch --to <原> --from <新>`、`fxg stock-hot-alarm-global --to <原> --from <新>`（真实写，要你同意）；窗口内关着期间错过的提醒无法补回。
- **前置**：FX-E03 已读到两个开关的当前状态；你明确同意全店开关在捕获窗口内有被改的风险；FX-E06 已在真实站点得到 `[BLOCKED]`。
- **拦不到 · 未知**：全店状态而不是单个对象，没有可挑的一次性对象；确认框是页面自己的；热卖全局值的合法范围（至多一百万）页面在发送前检查，所以这里不要改数值。
- **排位**：全店开关没有一次性对象可挑，风险归在范围上；它的请求形状与 FX-E06 同一类，所以排在后面，只在需要这两条命令升到 A 时做。

#### FX-E20　撤销审核

- **命令 · 编号**：`fxg product-publish-cancel` · FX-03
- **级别 · 驱动 · 对象**：R2 · 不需要 · 有新版本待审核的商品
- **页面与窗口**：`/ffa/g/list`（「售卖中」页签里有「新版本状态」气泡、`draft_status` 为 2 的行：「撤销审核」）。窗口 B：`--block /product/tproduct/cancelPublish --block-writes --arm-after 30 --seconds 150`。`[ARMED]` 之后：在那一行打开「新版本状态」气泡，点「撤销审核」，确认框「终止发布」点确定，被拦。
- **得到什么**：POST `/product/tproduct/cancelPublish` 的线上体（`product_id`、`publish_id`：精确文本还是行里数字的字符串）与确认框「终止发布」，以及「新版本状态」气泡的形态（悬停还是点击）。B 到 A。预期写：POST `/product/tproduct/cancelPublish`（表单：`product_id`、`publish_id`、公共字段），被拦。
- **级别理由与漏出时**：R2：漏过去的后果：一次提审被撤回，只能在页面重新发布，工具没有回头路。对象要有新版本待审核的商品，不是工具新建的。漏出时：在页面重新编辑并提交审核；不可由工具复原。
- **前置**：一个有新版本待审核（行里 `draft_status` 为 2）的商品，由你点名；不要为了做这一条去提交一个新版本（那是另一次写）；没有这样的商品就不做；FX-E04 已看过 `draft_status` 与 `publish_id` 在行里的样子。
- **拦不到 · 未知**：气泡按钮的显示条件含 `isMainShop` 与 `canRevoke`，总店行为未知；窗口之后页面可能重发。
- **排位**：对象最难得到、命令也最少用，且不可复原；放在后面，没有对象就跳过。

#### FX-E21　改价：缺的那个请求

- **命令 · 编号**：`fxg price-set` · FX-05
- **级别 · 驱动 · 对象**：R2 · 不需要 · 你点名已下架、无可购买库存的一次性商品
- **页面与窗口**：`/ffa/g/list`（行内价格旁的编辑图标打开的 SKU 编辑抽屉）。窗口 B：`--block /product/tproduct/modifySku --block /product/tproduct/updateStock --block-writes --arm-after 30 --seconds 180`（两个路径网只是猜测，整页网才是真正的网）。`[ARMED]` 之后：在你点名的一次性已下架商品那一行点价格旁的编辑图标，抽屉里把一个 SKU 的价格改成一个编造的值，保存，被拦。抽屉若在 iframe 里，驱动点不进去，人手做。
- **得到什么**：`price-set` 缺的那个请求：SKU 编辑抽屉保存时发的请求（历史线索叫 `modifySku`，也可能还有 `updateStock` 与 GET `checkReqComplete` 的异步确认）的路径、体（历史提示：`spec_prices` 数组、`req_token`、`exclude_stock`，价格单位分，都只是提示）、是否异步。C 到 A（请求）。这只给「建执行路径」的依据：`price-set` 现在没有执行路径、`--execute` 被拒，捕获不会让它变成可执行，要先建命令、审查，再谈真实执行。预期读（放行）：抽屉打开时的 GET `/product/tproduct/previewOnline`。写（被拦）：保存发的 POST，路径与体都未知（历史线索 `modifySku`）。
- **级别理由与漏出时**：R2：漏过去的后果：一个商品的价格被改（金钱）；`price-set` 没有执行路径，没有工具内的还原，只能在页面手工改回。只对已下架、没有可购买库存的一次性商品做。路径与体都未知，路径网靠不住，只有整页网。漏出时：在同一个抽屉里手工把价格改回记下的原价；读 `fxg sku-prices` 核对；没有命令可用。
- **前置**：你点名一个已下架、没有可购买库存的一次性商品，书面同意价格可能被改；先用 `fxg sku-prices` 读原价记在仓库外；FX-E02 已看过抽屉是不是在 iframe 里；FX-E05、E06 已在真实站点得到 `[BLOCKED]`。更便宜的先行一步是把交接点名的公开前端脚本补进脚本库（0 个账户请求，按交接尚未做，本分析没有核实脚本库现状），读完再决定要不要抓包。
- **拦不到 · 未知**：路径未知，没有可靠的路径网；抽屉若是跨源 iframe，驱动点不进；改价与改库存在同一抽屉里时会有两个写；批量改价轻应用是另一回事，不在这里。
- **排位**：业务价值高（改价），但风险与未知也最高：路径不知道、金钱、没有执行路径。先拉脚本便宜，抓包放在最后，且只在前面的拦截已证明可靠之后。

#### FX-E22　库存回补开关（默认不做）

- **命令 · 编号**：`fxg stock-refill`、`fxg stock-refill-exchange` · FX-04
- **级别 · 驱动 · 对象**：R2 · 不需要 · 无（全店开关）
- **页面与窗口**：`/ffa/morder/stock-manage/list`（「库存回补配置」弹窗里的两个开关）。窗口 B，只有整页网：`--block-writes --arm-after 35 --seconds 150`（不放路径网：这两个路径读与写同路径，路径网会把读也拦掉）。`[ARMED]` 之后打开「库存回补配置」弹窗（它的 GET 放行），翻一个开关，保存，被拦。
- **得到什么**：POST `/stock/increase/switch`（JSON：`switch` 1 回补 / 2 不回补）与 POST `/stock/increase/exchange_switch`（JSON：键是大写 S 的 `Switch`）的线上形状，以及弹窗是否只发改过的那个开关（B 到 A）。因为 ffa-order 的 JSON 写形状会在 FX-E06、E19 里先看到，这一条的边际收益低，建议不做，除非你要这两条命令升到 A。预期读（放行）：GET `/stock/increase/switch`、GET `/stock/increase/exchange_switch`。写（被拦）：POST `/stock/increase/switch` 或 POST `/stock/increase/exchange_switch`（只发改过的那一个）。
- **级别理由与漏出时**：R2：全店的库存回补行为：漏过去后订单关闭或售后换货会按错误的开关回补库存；页面自己警告使用 ERP 的商家重复回补会超卖；开关翻得回去，但期间发生的回补不可撤销。漏出时：在页面翻回原状态（先用 FX-E03 的预览读到原状态）；泄漏期间的订单关闭与换货按错误开关处理的库存，要事后逐一核对，不能自动恢复。
- **前置**：FX-E03 已读到两个开关当前状态；你明确同意；FX-E06、E19 已在真实站点得到 `[BLOCKED]` 并读回开关没变。
- **拦不到 · 未知**：读写同路径不能用路径网；全店范围；窗口内真实订单的关闭或换货会受泄漏影响。
- **排位**：边际收益最低、全店库存风险最高；排在最后，默认建议跳过。

#### 抖店：不抓

| 项 | 为什么不抓 |
|---|---|
| 订单报备页 `/ffa/govern-order-report/order_entry`（FX-07） | R3：打开即登出会话（2026-09-28 实测，`LOGOUT_PAGES` 已列）；这里没有任何已注册的写命令，所以也没有证据可取。`capture` 默认拒绝（不要用 `--allow-logout-page`）；页面登出用的 GET `/ecomauth/loginv1/logout` 是 GET，整页网拦不住；侧栏与菜单里有它的入口，任何捕获都不得点；`capture --script` 运行期间有对 logout 的补强（路径含 `logout` 的请求与对本次运行站点 `LOGOUT_PAGES` 页面的导航由拦截层失败，只覆盖被暂停的请求类型；已并入 main，没在真实站点上跑过），人手版的窗口没有 |
| 21 条写请求的应答形状与平台是否接受（含是否要求 `__token`、`_lid`、`X-TT-From-*`、`request_extra`） | 被拦的请求没有应答：capture 只能证明页面发什么，不能证明平台怎么答、不带这些东西行不行。这半边只有获批的真实执行才能回答（每条先书面约定对象、变化、读回、复原）；不要把任何一次成功的捕获写成这些写命令可用 |
| 订单页上面向买家或扣额度的操作：联系买家、查看真实手机号 / 申请号码、修改收货信息、发货、取消订单、拒单 | 没有注册命令；联系买家经 WebSocket（不被拦也看不见）、查看号码按次扣额度、发货与取消订单面向买家且不可逆。任何捕获里都不得点；FX-E05 在订单行里只点「备注」 |
| 库存管理页的轻应用抽屉（编辑库存 `edit-stock-drawer`、批量改价） | 没有注册命令；脚本不在本地脚本库，抽屉可能在 iframe 里、驱动进不去；改价与改库存是金钱与库存写。先做脚本库补货（拉公开静态脚本，0 个账户请求）再谈抓包，不要为它们抓包 |
| 一键补现货（`spot_increase_commit`）与预警 / 记录的「忽略」（`ignore_alarm`、`custom_record_ignore`） | 没有注册命令；一键补现货真改库存、数量是平台建议值，请求实际发往哪个域名读不到；「忽略」没有取消忽略。它们紧挨着 FX-E06、E18 要点的按钮，必须避开，不是捕获对象 |

#### 抖店：模块备注

1. **订单报备页打开即登出**（2026-09-28 实测，`LOGOUT_PAGES`）：`capture --url` 默认拒绝；侧栏和菜单里有它的入口，人手或脚本都不能点；页面登出走 GET `/ecomauth/loginv1/logout`，整页网拦不住；`capture --script` 运行期间路径含 `logout` 的请求由拦截层失败（已并入 main，只覆盖被暂停的请求类型，没在真实站点上跑过），人手版的窗口没有这层补强。
2. **项目从没打开过的抖店页面**（商品发布页 `/ffa/g/create`（含复制入口 `copyid`、编辑入口 `product_id`）、素材中心 `/ffa/creative/material_center`、可能独立的草稿箱页面、订单详情等）：第一次打开有未知的登出风险（订单报备的前例），代价是运营者重新登录一次；FX-E07、E08、E09、E11、E17 都带这条。
3. **打开任何抖店页面本身就会发一批非 GET**（埋点、`ttwid`、`pinpoint`、`select_sso`，库存页还有 POST 形态的列表读），它们在武装之前、必然到达平台，拦不到；FX-E01 先把这份名单与空闲噪声量出来，之后捕获里的 `notBlocked` 才读得懂。
4. **整页网武装之后，这个标签页所有非 GET 都失败，包括只读的 POST**：库存管理页的列表是 POST，武装之后翻页、搜索、刷新都会失败（页面可能显示读取失败，属预期），所以库存页的流程只能走 GET 形态的对话框与选择器；商品管理与订单管理的列表是 GET，不受影响。
5. **链条里有放行不了的前置 POST 时**：`canOnline`（批量上架）、复制页的 `saveDecorateInfo` / 尺码表保存 / `publishClickStat`。整页网会把前置写也拦下，页面可能停在那一步、根本不发要看的写，这时第一阶段只学到前置写的形状；第二阶段才考虑只用路径网放行它们，那会让它们到达平台，要重新评估并让你重新批准。已知写路径的捕获，除整页网外再加路径网，提前误点也被拦；读与写同路径的接口（`/stock/increase/switch`、`exchange_switch`）不能放进路径网。
6. **被拦的写没有应答**：capture 能把请求这一半从 B 升到 A，应答形状、平台是否接受、不带 `__token` / `_lid` / `X-TT-From-*` / `request_extra` 行不行，只有获批的真实执行才知道。读回方面，千川素材库有过列表写后滞后（图片标签超过 12.5 秒才出现），抖店商品与库存列表有没有同样的滞后没观察过，抖店写命令的读回也没有千川的耐心读回：第一次真实执行停在 `ACCEPTED_UNVERIFIED` 时先独立读、不重发。
7. **capture 不记录响应头**（只有请求头、状态、mime；`--with-values` 才有非被拦请求的应答体）：`stock-set` 的 `req_token` 等于最近一次列表应答 `x-tt-logid` 这一关系看不到，只能比格式。
8. **运营者的抖店标签页在交接时被 Chrome 冻结**（现在是否仍冻结未知，`dy doctor` 只探测第一个就绪标签页，答不出来时会在那一行写 `inspectError`）：`--url` 自己开标签页不受影响，但别的抖店标签页会在武装时被点名为 `[UNCOVERED] other tab of the site`（`[TAB]` 行不数），它们若醒来发请求，拦不到；写捕获不要用 `--keep-tab`。读命令（FX-E03）借用已就绪的标签页，冻结时要运营者切到前台一次，或关掉它让工具开自己的，或改用 HTTP。
9. **目前没有任何工具新建的抖店对象**：所有带对象的捕获都要你点名对象并同意；对象链有依赖：草稿（FX-E11、E17）、回收站里的垃圾商品（FX-E12）、有新版本待审核的商品（FX-E20）、已存在的预警规则与行（FX-E18）都不是捕获能造出来的，造它们需要另一次真实写，本计划不安排。计划里的编造名只用于我们自己输入的文字（「DY验收备注-1001」「DY验收商品-1001」「DY验收图-1001」）；对象本身按你点名的号识别，号只放仓库外。
10. **capture 不检查会话是谁**（它只记页面以谁的登录在发请求）：每批捕获之前用 `dy session identity --site fxg` 读一次，期望取自仓库外的身份基线文件（项目自己 2026-09-28 的原生抓包身份记录），不取自当前应答。
11. **拦截的置信阶梯**：整页网只在无头 Chrome 154、本机回环 http 上量过，没对任何真实平台跑过，https、HTTP/2、有头的 Chrome-Debug 都没量过：抖店的第一次捕获同时是这个拦截的第一次真实检验，所以顺序是 FX-E01（只看）、FX-E04 的 (c)(d)（打开再取消；让一个 POST 读被拦下，拦截在抖店站点上第一次真的拦下一个请求）、FX-E05 / E06（后果最小的写），任何 R2 都要等 FX-E05 或 E06 已经在真实站点得到 `[BLOCKED]`、并读回对象没变之后。每次捕获跑完都要看 `blockWrites`（`complete`、`escaped`、`notFailed`、`uncovered`）、`notBlocked`、退出码，并用读命令独立读回对象；`complete` 为真也不是零写入的保证。
12. **两个请求类**：ffa-goods（商品管理、商品发布；`__token`、`_lid` 与四个 `X-TT-From-*` 头）与 ffa-order（订单管理、库存管理；有 `__token` 与 `_lid`，没有 `X-TT-From-*`）。「同一请求类所以同形」只是推断，只能当旁证；每条命令自己的写请求仍要自己的捕获。
13. **记录文件（`blockedRaw`）**含完整请求体与 `__token` 等页面令牌，`--with-values` 还含应答；只放仓库外（0600），只用只印结构的脚本读。与命令预览的比较在内存里按结构做（方法、路径、query 键名与顺序、头名、内容类型、体键与顺序与编码），只输出布尔与键名；`request_extra` 一类编码了店铺号的值，只在内存里与 `launchRequestExtra` 的结果比，只输出相同或不同。
14. **页面前端代码的版本**：交接文档引用的页面代码来自 2026-09-29 / 30 的构建，页面可能已更新，本分析没有重读脚本库；捕获本身就是对这一点的检验（按钮文字、请求路径、字段是否仍如所述）。
15. **驱动**：页面驱动已并入 main，并接进了 `capture`（`capture --script`）：FX-E02 依赖它，其余条目都可以由人在工具开的标签页里做；R2 条目等驱动能做到带 `row` 限定的点击之后更稳（比人工更不容易点错行），但页面驱动没有在任何真站点上验证过，所以不是前提。发布页的点击不用驱动（反模拟点击上报 `publishClickStat` 的影响未知）。
16. **`fxg product-schema`** 是 POST `getSchema`，平台是否为发布会话留下东西未知，所以不放进任何只读抽样；复制页由页面自己发那一次。

### 4.4 百应（前缀 BY）

**范围**：43 条写命令——推广管理 16（`buyin promotion-auto-launch`、`promotion-auto-recover`、`promotion-close`、`promotion-cos-ratio`、`promotion-create`、`promotion-delete`、`promotion-highlights`、`promotion-open`、`promotion-recover`、`promotion-risk-shield`、`promotion-strategy-close`、`promotion-strategy-create`、`promotion-strategy-delete`、`promotion-strategy-recover`、`promotion-low-cos-edit`、`promotion-strategy-cos-ratio`）、样品规则与审核 5（`sample-free-rule`、`sample-buy-rule`、`sample-auto-free-close`、`sample-audit-approve`、`sample-audit-reject`）、专属 / 定向 / 阶梯计划与全店定向合作 13（`plan-targeting-stop`、`plan-targeting-resume`、`plan-targeting-delete`、`plan-targeting-end-time`、`plan-targeting-edit`、`plan-stepped-delete`、`plan-stepped-settings`、`plan-exclusive-create`、`coop-exclusive-author-status`、`coop-exclusive-author-delete`、`coop-shop-orien-status`、`coop-shop-orien-delete`、`coop-shop-orien-cos-ratio`）、达人库 9（`coop-crm-auto-enter`、`coop-crm-tag-create`、`coop-crm-tag-rename`、`coop-crm-tag-delete`、`coop-crm-author-add`、`coop-crm-author-remove`、`coop-crm-author-follower`、`coop-crm-author-tags-add`、`coop-crm-author-tags-set`）。

**现状**：43 条写请求一个也没有在线上见过（全是 B 级），没有真实执行；工具的页面传输从没对百应发过 POST。**没有工具自造的对象**（推广管理一族每一行都是店里真实的商品或策略），只有达人库标签与你自己的达人账号条目能由工具造，所以全模块只有 BY-E08 是 R1，其余捕获一律 R2。20 条命令有抓包条目（BY-E08 至 E22），23 条目前没有对象或属 R3（见不抓表）。店里现有对象见本模块备注 6，抓包日之后可能变过，BY-E02 / E03 当日重读。

| 条目 | 命令 · 稳定编号 | 页面 | 级 | 驱动 | 对象 | 得到什么 |
|---|---|---|---|---|---|---|
| BY-E01 | （无）· BY-04 | `/dashboard/product/promote-manage` | R0 | 不需要 | 无 | 百应上第一次 `capture --block-writes`：覆盖面、页面自己的非 GET、GET 路径拦截是否有效 |
| BY-E02 | `delivered-products` 等 7 条读命令 · BY-04/05 | 无（读命令） | R0 | 不需要 | 你点名商品 | `product_info` 过滤是否生效、策略抽屉的第一个非空应答、未推广商品页签、低佣金门槛 |
| BY-E03 | 8 条读命令 · BY-03/12 | 无（读命令） | R0 | 不需要 | 无 | 这家店现在有没有对象；`pair_id` 稳不稳；全店定向合作有没有 |
| BY-E04 | （无）· BY-04/05 | `/dashboard/product/promote-manage` | R0 | 需要 | 无 | 驱动第一次在真百应页面：行、复选框、页签、批量栏的结构 |
| BY-E05 | 读侧 `promotion-strategy-state` 等 · BY-03/04/05 | 同上 | R0 | 需要 | 你点名商品 | 无害点击：打开再取消各弹窗 / 抽屉；页面自己的读 |
| BY-E06 | `crm-followers`、`crm-tags` · BY-12 | `/dashboard/daren-manager/list` | R0 | 需要 | 无 | 达人库页的控件结构；标签抽屉有没有「新增」「删除」；自动添加开关结构 |
| BY-E07 | 4 条读命令 · BY-03/12 | 专属 / 定向 / 阶梯计划页、样品管理、创建计划页 | R0 | 需要 | 无（条件项） | 核对「无对象」 |
| BY-E08 | `coop-crm-tag-create` · BY-12 | `/dashboard/daren-manager/list` | R1 | 需要（人手版可） | 无（写被拦下） | 百应第一个写请求的线上形状；拦截在百应写请求上的端到端表现 |
| BY-E09 | `promotion-highlights` · BY-04 | `/dashboard/product/promote-manage` | R2 | 需要 | 你点名真实商品 | 商品亮点：另一个客户端家族的表单编码 |
| BY-E10 | `promotion-cos-ratio` · BY-04 | 同上，批量栏 | R2 | 需要 | 你点名真实商品 | `edit_all` 的体（改成同一个值） |
| BY-E11 | `promotion-strategy-cos-ratio` · BY-04 | 策略抽屉 | R2 | 需要 | 你点名商品与策略 | `edit` 与批量 `edit_all` |
| BY-E12 | `sample-free-rule`、`sample-buy-rule` · BY-04 | 同上 | R2 | 需要 | 你点名商品（两项都关着） | `merchant/configure` 的整行配置 |
| BY-E13 | `promotion-risk-shield` · BY-04 | 同上 | R2 | 需要 | 你点名商品 | GET 形状的写 `risk_kol/operate` |
| BY-E14 | `coop-crm-auto-enter` · BY-12 | `/dashboard/daren-manager/list` | R2 | 需要 | 无（店铺级设置） | 自动添加设置的体 |
| BY-E15 | `coop-crm-author-add` · BY-12 | 同上 | R2 | 需要 | 你自己的达人账号 | `SavePair` 的体 |
| BY-E16 | `coop-crm-author-tags-set`、`-tags-add`、`-follower`、`-remove` · BY-12 | 同上 | R2 | 需要 | 工具自造标签与库条目 | 四条命令的请求 |
| BY-E17 | `coop-crm-tag-rename`、`coop-crm-tag-delete` · BY-12 | 标签管理抽屉 | R2 | 需要 | 工具自造标签 | 改名与删除的体 |
| BY-E18 | `promotion-close` · BY-04 | `/dashboard/product/promote-manage` | R2 | 需要 | 你点名商品 | 行内与批量关闭 |
| BY-E19 | `promotion-strategy-close` · BY-04 | 策略抽屉 | R2 | 需要 | 你点名商品与策略 | 策略关闭 |
| BY-E20 | `promotion-strategy-create` · BY-04 | `/dashboard/alliance-plan/promote` | R2 | 需要 | 你点名商品 | 策略创建页的体 |
| BY-E21 | `promotion-delete` · BY-04 | `/dashboard/product/promote-manage` | R2 | 需要 | 你点名商品（可失去） | 单个与批量删除（默认不做） |
| BY-E22 | `promotion-strategy-delete` · BY-04 | 策略抽屉 | R2 | 需要 | 你点名策略（可失去） | 策略删除（默认不做） |

百应各条的脚本是主方案；任何一步驱动点不了的控件本来就退回操作者手点（见本模块备注 3）。条目里写的「推广包交接的 E…」「合作包交接的 E…」指各包交接里的证据请求编号（交接在证据目录，仓库外；本文件没有读它们，编号来自分析者的转述）。

#### BY-E01　空闲窗口：百应上第一次 `capture --block-writes`

- **命令 · 编号**：无 · BY-04
- **级别 · 驱动 · 对象**：R0 · 不需要 · 无
- **页面与窗口**：`/dashboard/product/promote-manage`（默认「已推广商品」页签；不点击、不输入；页上要有已推广商品表）。窗口 A 加一个路径网：`--block-writes --arm-after 20 --seconds 60 --block /pc/api/risk_kol/get_num`。不用页面驱动，不动页面：`--url` 开工具自己的后台标签页，约 20 秒后武装，其后 40 秒什么也不做，窗口结束由工具带着拦截离开页面并关掉标签页。读结果：`[ARMED]` 行的覆盖声明；`blockWrites` 的 `uncovered` / `websocketFrames` / `escaped` / `beforeArming` / `complete`；`notBlocked`；`landing`；`blockedRaw` 里被扣住的页面自发请求。
- **得到什么**：（观察本身，不对应某条命令的请求证据）百应上第一次真实运行 `capture --block-writes`：① 武装之后工具到底报告哪些未覆盖项（外壳会取 IM 与 frontier 的连接信息，页面很可能开着长连接）——决定之后每次写捕获的覆盖声明能不能写 complete；② 页面自己的非 GET 噪音（加载时的 `select_sso`、`btm_mapping`，闲置时的指标上报）长什么样，以后写捕获里才分得出哪条是脚本点出来的；③ 路径网在这个站点对 GET 是否真的扣得住并报 `[BLOCKED]`——`promotion-risk-shield`（BY-E13）的前提；④ 武装会不会把页面推去登录页或引出登出调用；⑤ 记录里有没有 `ewid` / `seraph_did` / `a_bogus` / `fp` / `verifyFp` 这类**请求**参数名与防伪请求头名（`capture` 不记应答头，验证头看不到）。写请求的证据等级不变（仍是 B），但它决定后面每一项能不能做。预期只有读与页面自己的后台请求：外壳 GET（登录检查、菜单、公告、IM 账号等）与该页的 GET 读（已推广商品列表、策略导航、低佣金提示、屏蔽达人计数、自动推广配置、迁移商品与结果、圈选建议、提示；见 [captures/buyin-2026-09-28.md](captures/buyin-2026-09-28.md)）。非 GET：加载时的 POST `/ecomauth/loginv1/select_sso`、HEAD 与 POST `/pc/selection/common/btm_mapping`（武装前，进 `beforeArming`），闲置时的指标上报 POST（[VALIDATION 第十一节](VALIDATION.md)：已加载的闲置标签页 35 秒窗口内页面自发 2 个，都是指标上报）——武装后的会被扣住、进 `blockedRaw`。`--block /pc/api/risk_kol/get_num` 是页面自己的一个只读 GET，自开始起被扣：应见 `[BLOCKED]`。不预期任何业务写请求；出现就是发现，立即停。
- **级别理由与漏出时**：R0：不点击、不输入，没有对象被碰；武装只扣住页面自己的非 GET（埋点、`select_sso` 一类），最坏是页面因它们失败而跳去登录页（工具自己的标签页，服务端状态不变）；唯一被扣的 GET 是只读的计数请求。漏出时没有写要复原；`escaped` / `notBlocked` 里若出现业务写路径，按该路径所属命令的读命令核对对象；出现 logout 路径（`[LOGOUT_CALLED]`，退出 77）则停止，`dy doctor --site buyin` 看会话。
- **前置**：`dy doctor --site buyin`（只报第一个就绪百应标签页的路径与登录状态，不数标签页，也不动它们）；`dy session identity --site buyin`，期望取自仓库外私有身份基线文件里的店铺 ID（放在环境变量 `DY_EXPECT_SHOP_ID` 里；只读 GET `/index/getUser`；76 / 77 / 79 即停）；白天；证据文件放证据目录的新子目录；同一标签页上没有别的 `capture --block-writes`。
- **拦不到 · 未知**：见本模块备注 1；本条目就是用来量它们的。
- **排位**：无写、不需要驱动、现在就能做，而且教得最多（先量覆盖，再谈写）：它回答「武装之后在百应上能不能说 complete」「页面自己的非 GET 是什么」「GET 路径拦截是否有效」三件对后面每一项都要紧的事，代价只是一次页面加载。这也是本模块在真站点上第一次运行 `capture --block-writes`。

#### BY-E02　读命令抽样：推广管理的目标选择与读回

- **命令 · 编号**：`buyin delivered-products`、`promotion-strategies`、`promotion-strategy-state`、`promotion-unpromoted`、`promotion-low-cos-notice`、`promotion-features`、`auto-launch-conf` · BY-04 / 05
- **级别 · 驱动 · 对象**：R0 · 不需要 · 你点名商品
- **页面与窗口**：无 UI 步骤，**不是 capture**：逐条运行读命令（页面传输，每条 1–3 个请求，串行，间隔数秒，带 `DY_EXPECT_SHOP_ID` 做身份预检）：`delivered-products --max-pages 1` 先读一页，挑一个你点名的商品（推广中、固定佣金），再 `delivered-products --product <该商品号> --max-pages 1`，再用两个商品号逗号连接读一次；`promotion-strategies --id <同一商品号>`（默认只出形状）；`promotion-strategy-state --product <同一商品号>`；`promotion-unpromoted`（只出形状）；`promotion-low-cos-notice`；`promotion-features`；`auto-launch-conf`。不带 `--raw`（原行含具名达人的信息）；输出放证据目录。`promotion-low-cos-strategies` 只在 `promotion-low-cos-notice` 说店铺有低佣金目标时才读，没有就不读。
- **得到什么**：（只读证据请求，不是抓包；推广包交接的 E1、E2、E3 与 E16 的门）为推广管理一族 16 条写命令的目标选择与读回补线上形状：① `product_info` 过滤是否真按商品号生效、`total` 是否等于匹配数——所有推广类写命令按商品号找行、证明「行不在」（删除、创建）都靠它，至今每个已抓请求的 `product_info` 都是空串；② 策略抽屉列表的第一个非空应答——五条策略写命令（改佣金、关闭、恢复、删除，以及低佣金改佣金）的读回判据全押在页面代码推出的行契约上，不符时命令按 `SCHEMA_MISMATCH` 报错并写明字段，这本身就是证据；③ 未推广商品页签的真实应答（`promotion-create` 与 `plan-exclusive-create` 有没有对象）；④ 店铺开关与低佣金门槛提示（哪些命令有入口）。不改变任何写请求的证据等级，只让读回从「代码推出」变成「线上见过」；待生效标记的非空形态不在其中（只有一次真实下调之后才看得到）。预期全是 GET 读：`/pc/api/promotion/getDeliveredProductList`（带 `product_info`）、`/pc/api/strategy/getStrategyList`（`page`、`status`、`product_id`、`pageSize`）、`/api/promotion/batchGetProducts`、`/pc/api/low_cos_limit/notice`、`/pc/api/strategy/navigation`、`/pc/api/autolaunch/getAutoLaunchConf`。没有写，没有拦截。
- **级别理由与漏出时**：R0：只读命令，页面传输，每条 1–3 个请求，没有已知副作用；策略与商品行里有具名达人的信息，所以不带 `--raw`，输出不进仓库。漏出时不适用。
- **前置**：身份预检同 BY-E01；一个商品号：先用 `delivered-products` 读列表挑状态为推广中、固定佣金、无关闭待生效的商品（你点名；商品号可明文记录，标题与店铺名不记）；操作者自己的百应标签页不动。
- **拦不到 · 未知**：不适用（没有拦截）。读的风险只有节奏：串行、隔开，遇 76 即停；推荐流命令（`authors-search`、`authors-square`、`authors-live`）不在其中。
- **排位**：同样零风险、现在就能做，而且是所有推广类 R2 捕获的前提：不知道 `product_info` 是否生效，就无法保证「点的是这个商品」；不知道策略抽屉的行形状，策略类写命令即使请求对了读回也会 `SCHEMA_MISMATCH`。

#### BY-E03　读命令抽样：这家店现在有没有对象

- **命令 · 编号**：`buyin crm-tags`、`crm-followers`、`crm-authors`、`shop-orien-plans`、`exclusive-authors`、`plan-targeting-list`、`plan-stepped-list`、`sample-audit-list` · BY-03 / 12
- **级别 · 驱动 · 对象**：R0 · 不需要 · 无
- **页面与窗口**：无 UI 步骤，**不是 capture**：逐条运行读命令（页面传输，串行，间隔数秒，带 `DY_EXPECT_SHOP_ID`）：`crm-tags`；`crm-followers`（默认不带姓名）；`crm-authors` 连续读两次、在内存里比 `pair_id`（只输出布尔）；`shop-orien-plans`；`exclusive-authors`；`plan-targeting-list`；`plan-stepped-list`；`sample-audit-list`。不带 `--raw`、`--names`；输出放证据目录。这些命令读的页面：`/dashboard/daren-manager/list`、`/dashboard/product/promote-manage`（全店定向合作页签）、`/dashboard/activity/exclusive-plan`、`/dashboard/activity/orientation-plan`、`/dashboard/activity/tiered-plan`、`/dashboard/sample/manager`；本条目不打开页面、不点击。
- **得到什么**：（只读证据请求，不是抓包；合作包交接的 E2、E3、E5、E6、E8、E10、E13）逐条回答「这家店现在有没有对象」：① 标签库是否仍为空、有没有跟进人——决定达人库闭环（BY-E08、E15、E16、E17）的前提；② `pair_id` 是否稳定（连读两次 `crm-authors` 在内存里比，只输出布尔；达人库六条命令都以它为键）；③ 全店定向合作页签这家店有没有（整个家族从未抓过，只有部分店铺看得到入口）、专属计划里有没有达人、定向 / 阶梯计划与样品审核列表是否仍为空——决定不抓表里的各项能不能继续写「无对象」；④ 跟进人列表、带标签 / 带跟进人的库行的真实形状（目前只来自页面代码）。预期全是 GET 读：`/alliance_crm_api/pc/tag/query`、`/alliance_crm_api/pc/follower/list`、`/alliance_crm_api/pc/manage/author_list`（两次）、`/api/orien/getOrienPlanList`、`/api/exclusive/getExclusivePlanAuthorList`、`/api/plan/targeting/getOrienPlanList`、`/api/plan/stepped/getSteppedPlanList`、`/apply_sample_pc_api/order/list`。没有写，没有拦截。
- **级别理由与漏出时**：R0：只读 GET；达人库行里有备注与跟进人，默认投影已不带它们，仍不用 `--raw` / `--names`。若全店定向合作的列表应答被平台以别的方式拒绝，原话如实记下，不重试。漏出时不适用。
- **前置**：身份预检同 BY-E01；不需要对象；这些命令都已登记，页面传输用已有或工具自开的百应标签页。
- **拦不到 · 未知**：不适用（没有拦截）。`crm-authors` 的备注是员工手写的自由文本，可能含联系方式，只看布尔与形状，不把内容带出证据目录。
- **排位**：与 BY-E02 同理：零风险、现在就能做；它决定哪些「无对象」的命令可以写死、哪些要重新分级，也决定 BY-E08 之后的达人库闭环有没有前提。

#### BY-E04　驱动在真百应页面上的第一次：只看

- **命令 · 编号**：无 · BY-04 / 05
- **级别 · 驱动 · 对象**：R0 · 需要 · 无
- **页面与窗口**：`/dashboard/product/promote-manage`（页上要有已推广商品表）。窗口 A 加脚本（E），脚本只看不动（`actsOnPage` 为假；`capture --script` 对每个脚本都要 `--block-writes` 与 `--out`，窗口 A 本来就武装）：`waitFor` 表格出现；`survey`（`max` 120）；`survey` 不带 `reveal`，只说通用词（页面自己的按钮名由操作者肉眼读，不进仓库与记录；`capture --script` 不接受 `reveal`，见第一节 3）；`exists`「未推广商品」「全店定向合作」两个页签；`count` 表格行（只数量）。若公告弹窗盖住表格，`survey` 的 `dialogCount` 会显示，关掉它是 BY-E05 的第一个无害点击。用 `node tools/driver-check.mjs <脚本> --window-seconds <n>` 先离线检查。
- **得到什么**：（观察本身）页面驱动在真实百应页面上的第一次运行（驱动只在本机无头 Chrome 的本地页面上验证过）：它找不找得到表格、行、复选框、页签、批量栏；行里有没有商品号文字（决定 `row` containing 能不能用——它按整数或整词匹配；不行就只能靠页面自己的搜索把表格缩成一行再 `nth`）；按钮的真实名字（关闭、批量调整固定佣金、查看、策略、商品亮点、批量屏蔽等是页面代码里的名字，`survey` 才证实）；页面用哪套设计库（`within` dialog 认不认得弹层）；首次进入的公告弹窗是否盖住表格；后台标签页里的耗时与 `page.visibility` / `focusEmulation`。只有读（同 BY-E01）；结果里的 `driver` 块（每步一行，没有页面文字）、`requests` 数、`page` 字段；`blockedRaw` 里只可能是页面自己的非 GET 噪音。
- **级别理由与漏出时**：R0：不点、不输入；`survey` 只列结构与通用词标签，不带 `reveal`；页面自己的词（店铺名、商品名）由操作者肉眼读，不进仓库。漏出时没有写要复原；`blockedRaw` / `escaped` 里出现业务写路径则停止战役并读回。
- **前置**：页面驱动已并入 `capture`（`--script` 只与 `--url` 并用，驱动不碰操作者的标签页；分支 `driver-wiring`，已并入 main，`capture --help` 里有）；BY-E01 已做且 `uncovered` 里除 open WebSocket 外没有别的；脚本过 `tools/driver-check.mjs`。
- **拦不到 · 未知**：见本模块备注 1、3；驱动自己的限制：iframe 里的控件看不见也点不了，闭合 shadow root 只能说「在里面」，原生 select 拒绝点击。
- **排位**：按「先只看，再无害点击，最后写」的顺序，这是驱动在真站点上的第一步：不动页面也能学到后面所有脚本要用的名字与结构，失败也不会有后果。

#### BY-E05　无害点击：打开再取消各弹窗与抽屉

- **命令 · 编号**：读侧：`buyin promotion-strategy-state`、`promotion-unpromoted`、`shop-orien-plans` · BY-03 / 04 / 05
- **级别 · 驱动 · 对象**：R0 · 需要 · 你点名商品
- **页面与窗口**：`/dashboard/product/promote-manage`（页上要有已推广商品表；你点名的商品所在行）。窗口 B（动手，必须武装）：`--block-writes`，并把将来要抓的写路径逐个写进 `--block`（这里只列、不点）。脚本：`type` 商品信息搜索框（值＝BY-E02 选定的商品号）→ `press` Enter → `waitIdle` → `count` 表格行 `expect` 1（之后每一步都在这一行里）；然后只做「打开再取消」：① `click`「查看」（`row` 内）→ `waitFor` 抽屉 → `click`「策略」页签（`within` 抽屉）→ `waitIdle` → `survey` → `press` Escape；② `check` 该行 → `hover` / `click` 批量栏的「批量调整固定佣金」→ `waitFor` 弹窗 → `survey` { dialog: true } → `press` Escape；③ 同样打开「批量设置策略佣金率」「修改佣金率」「商品亮点」的编辑弹窗、免费申样抽屉、买样返款的「修改」，各 `survey` 一次后 `press` Escape；④ `click`「未推广商品」页签、「全店定向合作」页签（若有）各一次，再切回「已推广商品」。离开弹窗 / 抽屉一律 `press` Escape 或弹窗内的「取消」，不按文字「关闭」点（它同时是写按钮的名字）；从不点「确定」「保存」「删除」「批量邀约带货」「在线沟通」。
- **得到什么**：（无害点击；读的是页面自己的请求，A 级补读回形状）① 无害点击的独立检查：`blockedRaw`、`escaped`、`notBlocked` 为空，什么都没被扣住；② 页面自己发的这些读：打开策略抽屉时的 `getStrategyList`、打开佣金弹窗时可能的 `allKolCosLimit?product_ids` 与 `getProductCosRatioLimit`（只抓到过店铺级，商品级形状从未见过）、未推广商品页签的 `batchGetProducts`、全店定向合作页签的 `getOrienPlanList`；③ 每个弹窗 / 抽屉的结构（后面写脚本要用的 `within`、`nth`、按钮名，哪些控件对该商品是灰的）；④ `type` 在页面自己的搜索框上是否生效（驱动用 `Input.insertText`，不产生键盘事件）；⑤ 页面是否把当前页签 / 筛选存进 localStorage（千川有过，切页签会改它）。预期只有读：搜索 GET `/pc/api/promotion/getDeliveredProductList`（带 `product_info`：页面自己的版本）；抽屉 GET `/pc/api/strategy/getStrategyList`；弹窗时可能的 GET `/pc/api/strategy/allKolCosLimit` 与 GET `/api/promotion/getProductCosRatioLimit`；GET `/api/promotion/batchGetProducts`；GET `/api/orien/getOrienPlanList`。写：没有——`blockedRaw` 必须为空，`escaped` 与 `notBlocked` 为空；任何一项不空都停止整个战役。
- **级别理由与漏出时**：R0：只打开与取消，不提交；每个脚本步骤都点名，没有写按钮名；武装与写路径路径网双重保险，所以误点的写也会被扣住。仍是点击：这是 R0 的上限，任何被扣住或漏出的请求都按泄漏处理。漏出时没有写要复原；若有请求被扣住或漏出：先 `delivered-products --product <id> --raw` 与 `promotion-strategy-state --product <id>` 对照 BY-E02 的事前读数，再决定；把页签 / 筛选恢复到默认。
- **前置**：BY-E02（选定商品号与行状态）、BY-E04（`survey` 给出的按钮名与结构）；脚本过 `tools/driver-check.mjs`；白天；操作者本人不同时在别的标签页里操作同一家店。
- **拦不到 · 未知**：见本模块备注 1、3；驱动的限制：iframe 里的控件点不了（`FRAME_CLICK`）、原生 select 被拒、页面自己脚本的导航 / 开窗口 / 下载只能事后发现；打开的「查看」可能是同源整页跳转（驱动允许，下一步在新页面上解析）。
- **排位**：无害点击这一步要在任何写之前独立证明：脚本确实只打开不提交、拦截确实什么都没扣、页面不会跳走；同时一次拿到后面所有写脚本需要的页面结构，以及页面自己的读请求。

#### BY-E06　达人库页：控件与对话框结构

- **命令 · 编号**：`buyin crm-followers`、`crm-tags` · BY-12
- **级别 · 驱动 · 对象**：R0 · 需要 · 无
- **页面与窗口**：`/dashboard/daren-manager/list`（页上要有达人库表；标签管理、自动添加设置、添加达人三个入口）。窗口 B 加脚本。脚本 1（只看）：`waitFor` 表格；`survey`（不带 `reveal`，页面自己的词由操作者肉眼读）；`count` 行；`exists`「标签管理」「自动添加设置」「添加达人」。脚本 2（打开再取消，纪律同 BY-E05）：`click`「标签管理」→ `waitFor` 抽屉 → `survey` { dialog: true }（看有没有「新增标签」、输入框、子账号提示）→ `press` Escape；`click`「自动添加设置」→ `survey` { dialog: true }（四个开关的结构；不点开关）→ `press` Escape；`click`「添加达人」→ 选「单独添加」→ `survey` { dialog: true } → `press` Escape（不输入抖音号：输入会触发达人广场搜索，平台是否记录搜索未知）；`check` 一行 → `click`「批量变更跟进人」（对话框读跟进人列表）→ `press` Escape；`click`「批量添加标签」→ `survey` → `press` Escape；不点「批量移除」「批量邀约带货」「在线沟通」「确定」。
- **得到什么**：（观察 + 无害点击）我的达人库页的控件与对话框结构；标签抽屉有没有「新增标签」「删除」（页面原话：子账号只能新增标签、不能改与删——会话是不是子账号这里能看出来，决定 BY-E17 做不做）；四个自动添加开关的结构与顺序（BY-E14 用 `nth` 点开关之前必须知道）；批量变更跟进人对话框发的页面自己的 `follower/list` 请求；添加达人对话框里已添加检查（`PairDetail`）是 GET 还是 POST——POST 会在武装后失败，BY-E15 的流程可能走不到写。预期只有读：GET `/alliance_crm_api/pc/tag/query`、`/conf/auto/get`、`/conf/gray_scale`、`/manage/author_list`（页面已见）；打开跟进人对话框时 GET `/alliance_crm_api/pc/follower/list`（页面自己的版本）；已添加检查（路径与方法未知，就是要学的）；页面已见的 GET `/connection/pc/im/batch_send/check` 只读。写：没有——`blockedRaw`、`escaped`、`notBlocked` 必须为空。
- **级别理由与漏出时**：R0：只打开与取消，不提交，不输入抖音号；批量邀约、在线沟通、查联系方式是对外 / 扣额度的控件，脚本从不点名。漏出时没有写要复原；有请求被扣住或漏出则停止战役并读回（`crm-tags`、`crm-authors`）。
- **前置**：BY-E03、BY-E04；驱动已并入；脚本过 `tools/driver-check.mjs`。
- **拦不到 · 未知**：见本模块备注 1、3；页面有客服 / IM 的 iframe 与长连接的可能：驱动点不了 iframe，脚本也从不去点 IM 控件。
- **排位**：达人库闭环是本模块唯一有工具自造对象的一族（标签、你自己的账号条目），所以它的页面结构要先看清，BY-E08 才能安全地做第一个写。

#### BY-E07　计划页与样品页：核对「无对象」

- **命令 · 编号**：`buyin exclusive-authors`、`plan-targeting-list`、`plan-stepped-list`、`sample-audit-list` · BY-03 / 12
- **级别 · 驱动 · 对象**：R0 · 需要 · 无（条件项）
- **页面与窗口**：`/dashboard/activity/exclusive-plan`、`/dashboard/activity/orientation-plan`、`/dashboard/activity/tiered-plan`、`/dashboard/sample/manager`、`/dashboard/activity/create-plan`（逐页各一个窗口）。每页一个只看脚本：`waitFor` 列表区；`survey`（不带 `reveal`，页面自己的词由操作者肉眼读）；`count` 行；专属计划页再 `click`「达人」页签一次（无害点击，读 `getExclusivePlanAuthorList`）后 `press` Escape / 切回；create-plan 页只 `survey`，不选商品、不进入推广设置。不点任何行内动作、不点「新建」「确定」。
- **得到什么**：（条件项：只在 BY-E03 读到非空列表、或要核对页面是否真的没有对象时做）确认专属计划、定向计划、阶梯计划、样品管理页的列表与页面一致，并看清行内动作的名字，为不抓表里各项重新分级提供依据。有对象也不改变原判断：这些命令作用于具名达人或通知达人，仍按 R3 / 无对象处理；本条目只是让「无对象」从抓包日的状态变成当日核对过的状态。预期只有读：GET `/api/exclusive/getExclusivePlanList`、`/api/exclusive/getExclusivePlanAuthorList`、`/api/plan/targeting/getOrienPlanList`、`/api/plan/stepped/getSteppedPlanList`、`/api/plan/stepped/stat`、`/api/ladder/getLadderPlanList`、`/apply_sample_pc_api/order/list`、`/apply_sample_pc_api/order/status_count`。写：没有。
- **级别理由与漏出时**：R0：只看；不点行内动作，页面上的停止、删除、通过、拒绝都不碰。漏出时没有写要复原。
- **前置**：BY-E03 的结果（决定要不要做、做哪几页）；驱动已并入；脚本过 `tools/driver-check.mjs`。
- **拦不到 · 未知**：见本模块备注 1、3；这些页面会通知达人的写（停止、通过、拒绝）就在同一页上，脚本只能是只看。
- **排位**：条件项，价值只在于核对「无对象」；放在无害点击之后、第一个写之前，不挡路。

#### BY-E08　达人标签创建：百应第一个写请求

- **命令 · 编号**：`buyin coop-crm-tag-create` · BY-12
- **级别 · 驱动 · 对象**：R1 · 需要（人手版：操作者在 `[ARMED]` 之后手点同样的步骤）· 无（写被拦下）
- **页面与窗口**：`/dashboard/daren-manager/list`（页上要有「标签管理」入口；抽屉里要有「新增标签」）。窗口 B：`--url /dashboard/daren-manager/list --block-writes --arm-after 25 --seconds 100 --block /alliance_crm_api/pc/tag/save --script <脚本>`。脚本：`waitFor` 表格；`click`「标签管理」→ `waitFor` 抽屉 → `survey` { dialog: true }（核对「新增标签」与输入框的真实名字）→ `click`「新增标签」（`within` 抽屉）→ `type` 新增行的输入框（`clear: true`，值「DY验收标签」，6 个字，页面限 10 个字）→ `click` 页面的保存键（`within` { dialog: true }；按钮名在代码里没读到，改名时是「确定」，以 `survey` 为准）→ `waitIdle` → `survey` { dialog: true } → `press` Escape（丢掉未保存的草稿行，不再点保存）。窗口之后：`crm-tags` 读回确认没有新标签。
- **得到什么**：百应第一个写请求的线上形状（B→A）：方法、路径、Content-Type 是否恰为 `application/json`、体键与键序、页面追加的参数名（`a_bogus` / `fp` / `verifyFp`；`ewid` / `seraph_did` 代码里只在 `buyin_secure_sdk` 开关打开时才加，任何已抓请求里都没有）、有没有防伪令牌头（只留头名）；被扣住之后页面怎么表现（报错、是否自动重试、是否把草稿行留在抽屉里）——决定后面每个 R2 捕获能不能安全做；整套拦截在百应写请求上的端到端表现（`[BLOCKED]`、`complete` 标志）。看不到：应答（被扣住的写没有应答），所以 `data.tag_ids` 的读法仍是 B。预期写：POST `/alliance_crm_api/pc/tag/save`，JSON，体 `{tags:[{name}]}`（新建只有 `name`；改名才带 `id`）。读（放行）：GET `/alliance_crm_api/pc/tag/query`。拦截层：路径网 `/alliance_crm_api/pc/tag/save`（自开始起、任何方法）加整页网（武装后所有非 GET）；预期 `blockedRaw` 恰好 1 条，`escaped` 与 `notBlocked` 里没有业务写。
- **级别理由与漏出时**：R1：漏出去的后果只是店铺达人标签库里多一个名为「DY验收标签」、不挂任何达人的标签：对象是工具自己造的测试名，没有第三方、没有金额、不通知谁；用页面的删除图标清掉即可（`coop-crm-tag-delete` 也行，但它从没真实执行过，不算已验证的复原；标签库 2026-09-28 为空，上限 200）。漏出时：`crm-tags` 找到名为「DY验收标签」的标签，`coop-crm-tag-delete --id <该标签 id> --from DY验收标签`（先预览，再 `--execute`）；这个标签没有挂任何达人，删除不影响别的东西；再 `crm-tags` 读回。
- **前置**：BY-E06 已做（标签抽屉的真实结构与是否子账号）；`crm-tags` 读到现在的标签（没有同名）；你同意名字「DY验收标签」；BY-E06 的 `survey` 要显示会话不是子账号（页面原话：子账号仅可新增标签，不可修改与删除历史已保存标签；漏出的标签子账号可能删不掉，页面与命令都没有清理办法，平台是否真的拒绝没验证）；是子账号则本项不做，除非你书面接受「一个空标签『DY验收标签』永久留在达人库」；驱动已并入（或操作者手点）。
- **拦不到 · 未知**：见本模块备注 1、2、3。另：`alliance_crm_api` 与 `/pc/api` 可能是不同的生成客户端，这一次看到的信封不能直接推给别的服务；页面在保存失败后可能把草稿行留在抽屉里或自动重试（本条目就是要看它）。
- **排位**：全模块第一个写捕获：对象是工具自己造的测试标签，漏出去也只是一个空标签；它回答对后面所有 R2 项都要紧的问题：百应写请求线上带什么、页面失败后会不会重试、拦截能不能把它扣住并如实报告。比它风险更低的写不存在（别的写都落在真实对象上）。

#### BY-E09　商品亮点（改成空对空，再改一个词）

- **命令 · 编号**：`buyin promotion-highlights` · BY-04
- **级别 · 驱动 · 对象**：R2 · 需要 · 你点名真实商品（两个亮点字段当前都是空）
- **页面与窗口**：`/dashboard/product/promote-manage`（已推广商品表的「商品亮点」单元格；每行都提供编辑，不看状态）。窗口 B：`--block-writes --arm-after 25 --block /api/promotion/productHighlights`，窗口留足两次提交。脚本：同 BY-E05 的搜索把表格缩成一行（`count` = 1）；`click` 该行「商品亮点」单元格的编辑入口（`survey` 给名字）→ `waitFor`「编辑商品亮点」弹窗 → 第一次不改内容：两个输入框保持打开时的值（对没有亮点的商品都是空）→ `click`「确定」（`within` { dialog: true }）→ `waitIdle` → `press` Escape。第二次（仅当第一次没有意外）：`type` 文字框（`clear: true`，值「DY验收亮点」，不含抖音链接）→ `click`「确定」→ `press` Escape。
- **得到什么**：推广包交接的 E15：请求的内容类型是不是 axios 对字符串体的默认 `application/x-www-form-urlencoded`（命令是照代码假定的，线上没见过）、体键序（`promotion_id`、`product_highlights`、`media_product_highlights`）、空值是被省略还是留着、中文的百分号编码；第一次（空对空）几乎不改任何东西，第二次给出非空文字的真实编码。这是另一个客户端家族（`/api/promotion/…` 的 axios 助手，不是生成客户端），BY-E08 的结论不能代替它。写请求 B→A；应答仍是 B。预期写：POST `/api/promotion/productHighlights`，`application/x-www-form-urlencoded`，体 `promotion_id=…&product_highlights=…&media_product_highlights=…`（qs 编码；页面一次只提一个商品、两个字段都带）。读：搜索与行读。预期 `blockedRaw` 1 条（只做第一次）或 2 条。
- **级别理由与漏出时**：R2：对象是真实商品（百应推广管理上没有工具自造的商品）；漏出去：第一次是空写空（平台是否把相同值当作变更并通知达人未知）；第二次会在达人的选品广场 / 商品详情页显示「DY验收亮点」直到改回。可逆（写回空）、无金额、已知范围内不通知达人；严格按「对象不是自造」归 R2，是 R2 里后果最小的。漏出时：事前用 `delivered-products --product <id> --raw` 读下 `text_high_light` / `video_high_light` 存证据目录；窗口后同样读回，与事前不同则 `promotion-highlights --id <id>` 带空文字写回（或结果里的 `restoreAgreements`），或操作者在页面的编辑框清空；再读回确认。
- **前置**：BY-E05 已做；你逐项书面同意并点名一个真实商品（商品号可明文）；该商品两个亮点字段当前都是空；接受「第一次相同值」的未知后果。
- **拦不到 · 未知**：见本模块备注 1、3、4。`type` 不产生键盘事件：若页面靠键盘事件才启用「确定」，驱动点不到，该步退回操作者手点；平台可能做敏感词检查，被拦的写不会走到。
- **排位**：R2 里后果最小（先提交空对空），又是第一个非生成客户端的家族，BY-E08 之后马上验证。若你打算真实执行 `promotion-highlights`，可以跳过本项：真实执行里命令自己的请求记录同样是 A 级，还能看到应答。

#### BY-E10　主表固定佣金（改成同一个值）

- **命令 · 编号**：`buyin promotion-cos-ratio` · BY-04
- **级别 · 驱动 · 对象**：R2 · 需要 · 你点名真实商品
- **页面与窗口**：`/dashboard/product/promote-manage`（推广中、固定佣金、无关闭待生效、无活动、非阶梯的一行；批量栏的「批量调整固定佣金」）。窗口 B：`--block-writes --block /pc/api/strategy/edit_all`。脚本：同 BY-E05 的搜索缩成一行（`count` = 1）；`check` 该行；`hover` / `click` 批量栏的「批量调整固定佣金」→ `waitFor` 弹窗 → `survey` { dialog: true } → `type` 佣金框（`clear: true`），值＝该商品当前的佣金（来自事前读数，即「改成同一个值」）→ `click`「确定」（`within` { dialog: true }）→ `waitIdle` → `press` Escape。若页面不让提交相同值（按钮灰或前端拒绝），记「页面不接受未变更」并停，不自动改成 +1：+1 的版本要你另行同意。窗口结束立刻读回。
- **得到什么**：B→A：`strategy_ids` 是文本数组还是数字（19 位数字放进 JSON 数字会丢位，命令发文本）、键序、Content-Type、有没有 `is_check_swap`、`ladder_cos_ratio` 对固定佣金是 0 还是缺省。`edit_all` 与 `promotion-strategy-cos-ratio` 的批量那条是同一个路径，所以这一次抓包同时给两条命令的批量形式。看不到：应答里的 `success_num`、待生效标记。预期写：POST `/pc/api/strategy/edit_all`，JSON，体 `{strategy_ids:[…（19 位文本）], cos_ratio:N, cos_ratio_info:{cos_ratio_type:1, cos_ratio:N, ladder_cos_ratio:0}}`。读：搜索；打开弹窗时可能的 `allKolCosLimit?product_ids`。预期 `blockedRaw` 1 条。
- **级别理由与漏出时**：R2：对象是真实商品的真实佣金。「相同值」方案漏出去应当是无变化，但平台对相同值写入的反应未知（可能产生「最新调整（待生效）」标记或通知达人），所以仍是 R2；+1 方案漏出去是真金白银：上调立即生效、回调是次日 0 点的预约，最多一天的多付。漏出时：相同值方案：窗口后 `delivered-products --product <id> --raw` 看 `cos_ratio` 与待生效标记（`cos_info.edit_cos`），无变化就记录。+1 方案（须你另约）：撤销是 `promotion-cos-ratio --to <原值> --from <新值>`，这是下调、次日 0 点才生效，所以这段时间多付的部分收不回——只有你明确接受「最多一天 +1 个点」才允许。
- **前置**：BY-E02、BY-E05；你点名一个真实商品并书面同意；白天；窗口一结束立刻读回。
- **拦不到 · 未知**：见本模块备注 1、3、4；批量栏可能在 `hover` 的菜单里；页面对「单次下调超过 5 个点」的警告不会在相同值时出现。
- **排位**：最常用的写之一，先以不改值的方式取到主表佣金写请求，同时验证 `edit_all` 的体。若你打算真实执行 `promotion-cos-ratio`（建议首次上调 1 个点），就跳过本项。

#### BY-E11　策略抽屉：单个与批量修改佣金率

- **命令 · 编号**：`buyin promotion-strategy-cos-ratio` · BY-04
- **级别 · 驱动 · 对象**：R2 · 需要 · 你点名商品与策略
- **页面与窗口**：`/dashboard/product/promote-manage`（策略抽屉：已推广商品 › 查看 › 策略；该商品要有一条「全部达人、生效中、固定佣金」的策略）。窗口 B：`--block-writes --block /pc/api/strategy/edit --block /pc/api/strategy/edit_all`。脚本：搜索缩成一行；`click`「查看」（`row` 内）→ `waitFor` 抽屉 → `click`「策略」页签 → `waitIdle` → `survey` { dialog: true }；用 BY-E02 的 `promotion-strategy-state` 事前确认抽屉里恰有哪几条、各是什么种类，只选全部达人、生效中、编辑不灰的那一条（指定达人的策略不碰，命令也拒发）。单个：`click` 该策略行的编辑图标（`within` 抽屉，`nth` 或 `row`；图标无文字时用 `survey` 给的 `selector`）→ `type` 值＝当前值 → `click`「确定」（`within` dialog）→ `press` Escape。批量：`check` 同一条策略 → `click`「批量设置佣金率」→ `type` 当前值 → `click`「确定」→ `press` Escape。
- **得到什么**：推广包交接的 E17、E11：策略抽屉里单个「修改佣金率」与批量「批量设置佣金率」两个请求的线上体：`edit` 的键序（`strategy_id` 打头？）、`strategy_id` 是文本、`cos_ratio` 与 `cos_ratio_info` 是数字、`is_check_swap`；`edit` 与 `edit_all`（N = 1）的差别；单个编辑弹窗读哪个范围（`allKolCosLimit` 的商品级读可能在这里第一次出现）。预期写：POST `/pc/api/strategy/edit`，JSON，体 `{strategy_id（文本）, is_check_swap:true, cos_ratio:N, cos_ratio_info:{cos_ratio:N, ladder_cos_ratio, cos_ratio_type}}`；POST `/pc/api/strategy/edit_all`（批量，体 `strategy_ids` 为列表）。读：`getStrategyList` 等。预期 `blockedRaw` 2 条。
- **级别理由与漏出时**：R2：同 BY-E10，对象是真实商品的真实策略；漏出去若是「相同值」应当无变化，但平台对相同值写入的反应未知；抽屉里已关闭 / 已结束的策略编辑图标是灰的（`survey` 里 `enabled` 为假就不要点）。漏出时：同 BY-E10：先 `promotion-strategy-state --product <id>` 读回该策略的佣金与待生效标记；有变化则按 `restoreAgreements` 写回（下调是次日 0 点的预约）。
- **前置**：BY-E02、BY-E05（抽屉结构）；你点名商品与策略并书面同意；白天。
- **拦不到 · 未知**：见本模块备注 1、3、4；批量按钮只在「所选策略都有佣金、无关闭待生效、无活动、种类为固定或双佣金、生效中」时可用，一条不满足就点不到。
- **排位**：紧跟 BY-E10：同一路径的另一个入口，加上 `edit` 这条新路径；若你打算真实执行 `promotion-strategy-cos-ratio` 就跳过。

#### BY-E12　样品规则：免费申样与买样返款

- **命令 · 编号**：`buyin sample-free-rule`、`sample-buy-rule` · BY-04
- **级别 · 驱动 · 对象**：R2 · 需要 · 你点名商品（免费申样与买样返款两项都关着）
- **页面与窗口**：`/dashboard/product/promote-manage`（已推广商品表的免费申样列 / 抽屉、达人买样返款门槛列的「修改」）。选一个当前状态正好等于要提交的状态的商品：免费申样为关（`apply_style` 2）、买样返款为关（`buy_style` 2）且 `can_buy_style` 为真（事前 `delivered-products --product <id> --raw` 读 `apply_sample_conf`，只确认这三项，不输出值）。窗口 B：`--block-writes --block /apply_sample_pc_api/merchant/configure`。搜索缩成一行 → `click` 免费申样列的「修改」/ 开关入口 → `waitFor` 抽屉 → `survey` { dialog: true }（关着时只有开关）→ 不改动 → `click`「确定」→ `press` Escape；再 `click` 买样返款列的「修改」→ 弹窗里保持关 → `click`「确定」→ `press` Escape。若页面在未改动时不让提交，记「页面不接受未变更」并停。
- **得到什么**：合作包交接的 E7a：整行 `apply_sample_conf` 是不是真的整份被带上（命令照代码「整行拷贝再覆盖改动的键」构造，线上没见过）、键序、`sample_type` 是否固定 0、`sell_score` 有没有出现（命令读不到它）、免费申样关闭时是否只带 `apply_style`；两条命令共用同一路径，一次抓包两条的形状。写请求 B→A；应答（`data.fail_count`、`fail_info`）仍是 B。预期写：POST `/apply_sample_pc_api/merchant/configure`，JSON，体 `{product_ids:'<商品号>', product_sample_conf:[{…该行整个 apply_sample_conf 的键…, sample_type:0}]}`。读：搜索。预期 `blockedRaw` 1–2 条（两个表单各一条）。
- **级别理由与漏出时**：R2：样品规则是对达人的承诺（免费申样、买样返款，页面与命令帮助都称之为资金承诺）；用「相同状态」提交，漏出去应当是把当前值写回，但整行配置被重写一遍，平台对此的反应未知；若误选了开着免费申样的商品，漏出去会把 `sell_score` 重置为表单初值 1，原值读不到、不可恢复（命令帮助已写）。所以只选两项都关着的商品。漏出时：事前把该商品 `apply_sample_conf` 的全部键读下来存证据目录；漏出后用 `sample-free-rule` / `sample-buy-rule` 按 `previous` 写回；`sell_score` 不在 `previous` 里——这正是只选两项都关着的商品的原因。
- **前置**：BY-E05（弹窗结构）；你点名一个商品并书面同意；你知道这两条是资金承诺类；白天。
- **拦不到 · 未知**：见本模块备注 1、3、4；批量入口（批量设置达人买样返款门槛）与单行入口是否同一请求，只有看到才知道，本条目只做单行；`can_buy_style` 为假的商品行里「修改」是灰的，点不了。
- **排位**：同属「相同值提交」的低后果方式，一次覆盖两条命令；但因为承诺性质排在佣金之后。若你打算真实执行样品规则命令，可跳过。

#### BY-E13　可屏蔽达人：GET 形状的写

- **命令 · 编号**：`buyin promotion-risk-shield` · BY-04
- **级别 · 驱动 · 对象**：R2 · 需要 · 你点名商品
- **页面与窗口**：`/dashboard/product/promote-manage`（已推广商品表的「可屏蔽达人」开关与「批量屏蔽」）。前置：BY-E01 已证明路径网对百应的 GET 有效（见 `[BLOCKED]`）。窗口 B：`--block /pc/api/risk_kol/operate --block /pc/api/risk_kol/decision --block-writes`（`decision` 是写成功之后页面会取的「佣金建议」读，名字叫 Operate、是否改状态未证实，写若漏出去它也被扣住；整页网对这个 GET 不起作用）。脚本：搜索缩成一行（`count` = 1）；`click` 该行「可屏蔽达人」的开关入口（`survey` 给名字；若是原生 select 驱动会拒绝——退回操作者手点）→ 选一个与现值不同的选项（抓包里每行都是 2「不屏蔽任何达人」，选 1「仅破价风险达人」）→ 若有确认框 `click`「确定」→ `waitIdle`；批量：`check` 同一行 → `click`「批量屏蔽」→ 选项 → `click`「确定」（只选这一个商品）。
- **得到什么**：推广包交接的 E14：query 键与序、`operate_list_str` 的 JSON 文本编码、单个与批量两种形式确实都是 GET；这是整个百应模块唯一 GET 形状的写，对「GET 能否被拦下」给出线上答案；`risk_kol/decision` 是否在写失败时不发。写请求 B→A。预期写（GET 形状）：GET `/pc/api/risk_kol/operate?product_id=…&promotion_id=…&open_status=1`（单个）；GET `…?product_id=0&promotion_id=0&open_status=1&operate_list_str=<JSON>`（批量）；只被路径网扣住，整页网放行 GET。预期 `[BLOCKED]` 两条；`blockedRaw` 里应是这两条。
- **级别理由与漏出时**：R2：GET 形状的写只靠精确路径的路径网：路径若猜错（页面发的是另一条）就扣不住，漏出去的是真实商品的屏蔽设置（影响哪些达人能通过公开佣金选品 / 挂车，正在带货的达人可能被挡）；可逆但有实际影响。漏出时：`promotion-risk-shield --id <商品号> --to none --from <写入的值>`（事前读过：抓包里每行都是 2），或操作者用页面开关改回；读回 `delivered-products --product <id>` 的 `open_status`。
- **前置**：BY-E01（GET 路径拦截的证明）、BY-E05；你点名商品并接受短时间屏蔽；没有看到 `[BLOCKED]` 之前不把它当作已覆盖。
- **拦不到 · 未知**：见本模块备注 1、3、4，加 GET 形状：整页网不覆盖，只有精确路径的路径网；页面若换路径或带别的前缀就漏。
- **排位**：它依赖 BY-E01 的 GET 证明，也只有它需要这个证明；放在「相同值」方案之后，因为这一项必须真的改一个值（页面对未变更的选择不发请求）。

#### BY-E14　自动添加设置（店铺级开关）

- **命令 · 编号**：`buyin coop-crm-auto-enter` · BY-12
- **级别 · 驱动 · 对象**：R2 · 需要 · 无（店铺级设置）
- **页面与窗口**：`/dashboard/daren-manager/list`（「自动添加设置」弹窗的四个开关）。先读四个开关现在各是开还是关：`coop-crm-auto-enter` 的预览（不带 `--execute`，只读 `conf/auto/get` 与灰度门）；**只在四个开关当前都为开时做**（这样点哪一个都只是把它关掉，关闭不触发自动加人）；有任何一个为关，本项不做（`survey` 的结果没有专门的开 / 关字段，只有 enabled / visible 与类名；类名能不能说出开 / 关没验证，所以开 / 关以预览读到的值为准）。窗口 B：`--block-writes --block /alliance_crm_api/pc/conf/auto/save`。脚本：`click`「自动添加设置」→ `waitFor` 弹窗 → `survey` { dialog: true } → `click` 该开关（`[role=switch]`，`nth` 对应开关类型 1–4 的页面顺序——这顺序是代码读法，`survey` 证实前不信）→ 页面是点开关就保存还是要另点「确定」（`survey` 说了算）→ `press` Escape。
- **得到什么**：合作包交接的 E7g：自动添加设置的体（点一个开关发全部四个，`auto_enter_switch_list` 按开关类型升序，每项 `switch_type` / `switch_status`）、键序与值类型；点一下开关是立即保存还是要再点确定。写请求 B→A。预期写：POST `/alliance_crm_api/pc/conf/auto/save`，JSON，体 `{auto_enter_switch_list:[{switch_type, switch_status}×4]}`。读：`conf/auto/get`、`conf/gray_scale`。预期 `blockedRaw` 1 条。
- **级别理由与漏出时**：R2：店铺级设置：漏出去关掉一个开关，之后符合条件的达人不再被自动加进达人库（错过的要手补）；开关改回即可。从关到开不做：打开后自动加进来的达人，关掉也不会移除（页面原话），那是不可逆的副作用，所以只在四个开关都开着时做：这时点哪一个（`nth` 与开关类型的对应哪怕读错）都只是关，不会误开。漏出时：`coop-crm-auto-enter` 用预览给出的 restore 把开关改回；错过的自动添加用 `coop-crm-author-add` 手补或等下次符合条件。
- **前置**：BY-E06（四个开关的结构与顺序）；预览读到四个开关都开着，否则本项不做；你同意暂时关闭一个开关。
- **拦不到 · 未知**：见本模块备注 1、3、4；开关用 `nth` 点，页面顺序与类型的对应是未证实的读法；四个都开着时误点也只是关错一个（会让另一类自动添加停掉，开关改回即可），不会打开。
- **排位**：店铺级设置、点错有不可逆副作用，所以排在真实商品的「相同值」项之后；若你计划真实执行合作包交接建议的第一次真实执行里的 E-R2（自动添加开关，最后做；见本模块备注 12），本项可跳过。

#### BY-E15　添加达人：SavePair 的体

- **命令 · 编号**：`buyin coop-crm-author-add` · BY-12
- **级别 · 驱动 · 对象**：R2 · 需要 · 你自己的达人账号（抖音号当场给，不入库）
- **页面与窗口**：`/dashboard/daren-manager/list`（「添加达人」›「单独添加」对话框）。窗口 B：`--block-writes --block /alliance_crm_api/pc/save/pair`。脚本：`click`「添加达人」→ 选「单独添加」→ `type` 选择器输入框（`label` 以 `survey` 为准）← 你自己的达人账号的抖音号 → `waitIdle`（页面发 `seekAuthor` 搜索与已添加检查）→ `click` 下拉里恰好一行（`nth`，从 `survey` 数；多于一行不点）→ 可选：标签「DY验收标签」（若已有）、备注「DY验收」→ `click`「添加」（`within` dialog）→ `waitIdle` → `press` Escape。
- **得到什么**：合作包交接的 E11：`SavePair` 的线上体与键序（`pair.tags` / `remark` / `is_focus` / `followers` / `author.uid` / `author.aweme_id` / `coop_status` / `sub_coop_status`、`scene`，有无多出的键）；`author.uid` 是不是同一次搜索应答里的那个令牌；`coop_status` 默认 1、`scene` 为 2；搜索请求的键序；已添加检查的方法。看不到：平台收到新条目后是否通知达人（被扣住的写没有发出，这只有一次真实写、对象是你自己的账号才看得出）。预期读（放行，页面真会发）：GET `/api/authorStatData/seekAuthor?type=1&page=1&search_id=&query=<抖音号>`（达人广场搜索，平台是否记录搜索未知）；已添加检查（`PairDetail`，方法与路径未知——若是 POST，武装后会失败，流程可能走不到写，这时只看到被扣的检查而没有写）。写：POST `/alliance_crm_api/pc/save/pair`，JSON，体 `{pair:{tags, remark?, is_focus?, followers?, author:{uid, aweme_id}, coop_status, sub_coop_status}, scene}`。预期 `blockedRaw` 1 条。
- **级别理由与漏出时**：R2：对象是具名的第三方达人：只有当这个达人就是你自己的账号时才做；漏出去会在店铺达人库里多一条记录，平台之后是否通知该达人、是否开合作记录，页面代码没有答案（未验证）；清除这条记录会同时清掉库里关于它的信息（标签、跟进人、备注、录入的联系方式、合作进度），不可复原。对别人的账号是 R3，不做。漏出时：你自己的账号：`crm-authors` 找到新条目的 `pair_id`，`coop-crm-author-remove --id <pair_id> --from <抖音号>`（不可复原，但条目刚加、没有别的信息）；平台通知了谁，由你在自己的达人账号里看。
- **前置**：BY-E03、BY-E06；你给出自己的达人账号抖音号（不入库）并书面同意；你知道该条目随后会被清除；已有测试标签可选（可不要）。
- **拦不到 · 未知**：见本模块备注 1、3、4；达人广场搜索是真实的读，窗口里也会发出，平台是否留下搜索记录未知；页面可能在武装后失败的 POST 检查上卡住。
- **排位**：达人库闭环里价值最高的写（后面 BY-E16 依赖库里有一条工具自造的条目），但涉及具名达人，所以放在无害点击与前面各 R2 之后，并限定对象是你自己的账号。若你打算真实执行合作包交接建议的 E-R4（添加再移出自己的账号；见本模块备注 12），可直接做真实执行——它同样产生 A 级记录。

#### BY-E16　达人库条目：标签、跟进人、移除

- **命令 · 编号**：`buyin coop-crm-author-tags-set`、`coop-crm-author-tags-add`、`coop-crm-author-follower`、`coop-crm-author-remove` · BY-12
- **级别 · 驱动 · 对象**：R2 · 需要 · 工具自造标签与库条目（你自己的账号）；你点名的跟进人
- **页面与窗口**：`/dashboard/daren-manager/list`（达人库表中工具自造的那一条；行内「编辑标签」、批量栏的「批量添加标签」「批量变更跟进人」、行内「移除」）。只在工具自造的那条库条目上做（你自己的账号，由真实 `coop-crm-author-add` 加入）。窗口 B：`--block-writes --block /alliance_crm_api/pc/pair/batch_update --block /alliance_crm_api/pc/remove/pairs`，窗口留足四次提交。脚本：按抖音号搜索缩成一行（`count` = 1）；① `click` 行内「编辑标签」→ 勾测试标签 → `click`「确定」；② `check` 该行 → `click`「批量添加标签」→ 勾标签 → `click`「确定」；③ `click`「批量变更跟进人」→ 勾一个跟进人（你点名的员工）→ `click`「确定」→ 确认框「确认要为已选的 N位 达人变更跟进人？」`click` 确认；④ `click` 行内「移除」→ 确认框「确认移除达人？」`click` 确认。每步之间 `waitIdle`、`press` Escape。
- **得到什么**：合作包交接的 E7h：三种 `pair/batch_update` 的体与键序（`is_cover_tag` true 的单个编辑、`is_cover_tag` false 的批量添加、`is_cover_follower` true 的跟进人变更；`tags` 是否整行、`followers` 是否 `{id, name}`）、`remove/pairs` 的体、确认框之后才发请求这一点；一次抓包覆盖四条命令的请求。看不到：应答与带标签 / 带跟进人行的真实形状（要真实写之后才有）。预期写：POST `/alliance_crm_api/pc/pair/batch_update`（三次）、POST `/alliance_crm_api/pc/remove/pairs`（体 `{pair_ids}`），JSON。读：标签与跟进人列表。预期 `blockedRaw` 4 条。
- **级别理由与漏出时**：R2：条目是工具自造的、对象是你自己的账号，漏出去只改这一条记录；但 `remove` 是删除（不可复原，清掉该条目的库内信息），按规则归 R2；跟进人变更会让只有管理员与跟进人看得到该条目——条目是自造的，无影响。漏出时：漏出去的标签 / 跟进人：`coop-crm-author-tags-set --id <pair_id>` 清空标签，或再用 `coop-crm-author-follower` 设；漏出去的移除：条目已清除，要的话 `coop-crm-author-add` 再加。这些都在自造条目上，没有真实数据损失。
- **前置**：必须先有两样，都靠真实写入（不是捕获，你逐项同意）：① 一个工具自造的测试标签（真实 `coop-crm-tag-create`，合作包交接建议的第一次真实执行的第一步），② 一条工具自造的达人库条目（真实 `coop-crm-author-add`，你自己的账号）；你点名的跟进人；BY-E06 已做。
- **拦不到 · 未知**：见本模块备注 1、3、4；页面同一批量栏里有「批量邀约带货」「在线沟通」（对外），脚本从不点名；`remove` 的确认框之后才发请求。
- **排位**：实际风险很低（对象全是自造的），但前提要两次真实写，所以排在不需要前置真实写的 R2 项之后；若你计划真实执行合作包交接建议的 E-R3、E-R4（见本模块备注 12），对应部分可以跳过。

#### BY-E17　标签改名与删除

- **命令 · 编号**：`buyin coop-crm-tag-rename`、`coop-crm-tag-delete` · BY-12
- **级别 · 驱动 · 对象**：R2 · 需要 · 工具自造的测试标签
- **页面与窗口**：`/dashboard/daren-manager/list`（「标签管理」抽屉里工具自造的测试标签；不挂任何达人）。窗口 B：`--block-writes --block /alliance_crm_api/pc/tag/save --block /alliance_crm_api/pc/tag/delete`。脚本：`click`「标签管理」→ `waitFor` 抽屉 → `type` 该标签的名字输入框（`clear: true`，值「DY验收标签2」）→ `click`「确定」（`within` dialog；改名的确认框「确认要修改标签吗？」`click` 确认）；再 `click` 该标签的删除图标 → `click` 确认。窗口之后用 `coop-crm-tag-delete` 真实清理（那一步自己的请求记录同样是 A 级）。
- **得到什么**：合作包交接的 E7g：改名与删除的线上体（带 `id` 的 `tag/save` 体 `{tags:[{name, id}]}`；`tag/delete` 体 `{tag_ids:[id]}`，页面一次一个）；`tag/save` 在「新增」与「改名」两种用途下体的区别。覆盖两条命令。预期写：POST `/alliance_crm_api/pc/tag/save`（带 `id` 的改名）、POST `/alliance_crm_api/pc/tag/delete`（体 `{tag_ids:[id]}`）。预期 `blockedRaw` 2 条。
- **级别理由与漏出时**：R2：删除按规则归 R2；但对象是工具自造的空标签（不挂任何达人、测试名），漏出去的最坏是标签被改名或被删——前者改回即可，后者就是本来要做的清理。实际风险比真实对象上的 R2 项低得多。漏出时：改名漏出：`coop-crm-tag-rename --id <id> --name DY验收标签`；删除漏出：标签没了（本来要清的），无需恢复。
- **前置**：一个工具自造的测试标签（真实 `coop-crm-tag-create`，你逐项同意）；BY-E06 的 `survey` 显示会话不是子账号（页面原话：子账号只能新增标签，不能改与删——是子账号则本项不可做）。
- **拦不到 · 未知**：见本模块备注 1、3、4；改名确认框说明会影响所有已打此标签的达人（标签是空的，无影响）。
- **排位**：价值只是「页面的请求是否等于命令的请求」；若你已打算做合作包交接建议的 E-R1（建标签、读回、再删；见本模块备注 12），那条真实闭环更强，本项可以省。

#### BY-E18　关闭推广（行内与批量）

- **命令 · 编号**：`buyin promotion-close` · BY-04
- **级别 · 驱动 · 对象**：R2 · 需要 · 你点名商品
- **页面与窗口**：`/dashboard/product/promote-manage`（推广中、无关闭待生效、无活动、无阶梯、非行业专区锁的一行；行内「关闭」与批量栏「批量关闭」）。只在白天（北京时间 18 点前，留出当天取消的时间）。窗口 B：`--block-writes --block /pc/api/promotion/batch_close`。脚本：搜索缩成一行（`count` = 1）；`click`「关闭」（`row` 内，且该行内应只有一个「关闭」；不用文字「关闭」去关弹层）→ `waitFor` 确认框（带「次日0点生效」字样）→ `survey` { dialog: true } → `click`「确定」（`within` { dialog: true }）→ `waitIdle`；批量：`check` 同一行 → `click`「批量关闭」→ 确认。窗口结束立刻读回。
- **得到什么**：推广包交接的 E12：行内与批量两种形式的体是否相同（命令假定行内也是 `batch_close` 的一元素数组）、`promotion_ids` 是文本数组、确认框之后才发请求。只覆盖 `promotion-close`；`promotion-recover` 的捕获需要真实的待生效关闭（见不抓表）。预期写：POST `/pc/api/promotion/batch_close`，JSON，体 `{promotion_ids:[文本…]}`（行内形式是单元素数组）。预期 `blockedRaw` 2 条（行内、批量）。
- **级别理由与漏出时**：R2：漏出去：该商品的推广在次日 0 点关闭，达人购物车里该商品的佣金变 0%（页面原话）；当天可由 `promotion-recover` 或页面的「恢复推广」取消，过了 0 点就没有同名命令的复原。对象是真实商品，且按钮名「关闭」与弹层的通用「关闭」同名，误点风险高于别的项。漏出时：当天 0 点之前：`promotion-recover --id <商品号>`（该命令本身没有线上证据）或操作者在页面点该行「恢复推广」；读回 `delivered-products --product <id>` 的 `isNextDayClose`；0 点之后只能 `promotion-open`（是否带回挂车未知）。窗口结束后立刻读回，不留到晚上。
- **前置**：BY-E02、BY-E05；你点名商品并书面接受「漏出去可能需要当天手动恢复」；白天；操作者本人知道在哪里点「恢复推广」。
- **拦不到 · 未知**：见本模块备注 1、3、4；按钮名「关闭」冲突（见备注 3）。
- **排位**：请求体由代码已很清楚，价值小于风险，放在「相同值」与达人库项之后；若你计划真实执行 `promotion-close`（和随后的 `promotion-recover`），就跳过本项。

#### BY-E19　关闭策略

- **命令 · 编号**：`buyin promotion-strategy-close` · BY-04
- **级别 · 驱动 · 对象**：R2 · 需要 · 你点名商品与策略
- **页面与窗口**：`/dashboard/product/promote-manage`（策略抽屉：已推广商品 › 查看 › 策略）。只在白天。窗口 B：`--block-writes --block /pc/api/strategy/close`。脚本：搜索缩成一行 → `click`「查看」→ `click`「策略」→ `survey` { dialog: true } → 选全部达人、生效中的一条策略（指定达人的不碰；用 `promotion-strategy-state` 事前确认哪条、其 `offers` 里「关闭」不灰）→ `click` 该行的「关闭」（`row` / `nth`，`within` 抽屉）→ 确认框 `click`「确定」；批量：`check` 同一条 → `click`「批量关闭」→ 确认。
- **得到什么**：推广包交接的 E13（关闭一项）：`strategy_ids` 是否逗号连接的文本（页面 `i.join(',')`，不是数组）；单个与批量是否同一路径与体形；覆盖 `promotion-strategy-close`。`promotion-strategy-recover` 要真实的关闭之后才抓得到（见不抓表）。预期写：POST `/pc/api/strategy/close`，JSON，体 `{strategy_ids:'a,b'}`（逗号连接的文本）。预期 `blockedRaw` 2 条。
- **级别理由与漏出时**：R2：漏出去：该策略次日 0 点结束，页面原话「覆盖的达人届时收到通知，并停止以该佣金售卖」；当天可恢复，过了 0 点不可。对象是真实商品的真实策略。漏出时：当天 0 点之前 `promotion-strategy-recover --product <id> --id <策略号>`，或页面抽屉里的「恢复推广」；窗口结束后立刻 `promotion-strategy-state --product <id>` 读回：这一行应仍提供「关闭」而不提供「恢复推广」。
- **前置**：BY-E02、BY-E05；你点名商品与策略并书面同意；白天；操作者知道抽屉里的「恢复推广」在哪里。
- **拦不到 · 未知**：见本模块备注 1、3、4；抽屉里同时有「关闭」「删除」「移除」，脚本必须按 `row` 与 `within` 限定。
- **排位**：价值与 BY-E18 同类，风险略高（会通知达人）；若你计划真实执行 `promotion-strategy-close` 与 `-recover`，就跳过本项。

#### BY-E20　策略创建页的体

- **命令 · 编号**：`buyin promotion-strategy-create` · BY-04
- **级别 · 驱动 · 对象**：R2 · 需要 · 你点名商品
- **页面与窗口**：`/dashboard/product/promote-manage` → `/dashboard/alliance-plan/promote`（批量新增策略打开的完整创建页）。先 BY-E04 式只看一次创建页的结构。然后：在推广管理里搜索缩成一行（事前确认该商品状态 2 或 3 且还没有「全部达人」策略；2026-09-28 的抓包里有一行状态 2 但只有指定达人策略）→ `check` → `click`「批量新增策略」（它自己不发请求，只打开创建页，商品号在页面 URL 里）→ 创建页（同一标签页内同源跳转，驱动允许，下一步在新页面上解析）`waitFor` 创建页 → 选「全部达人」→ 固定佣金 `type` 一个值 → `click`「创建」→ 被扣住。窗口 B：`--block-writes --block /pc/api/strategy/create`。
- **得到什么**：推广包交接的 E7：创建页提交的体（`is_check_swap` 打头、`ad_requirement` 为空数组、无 `is_support_edit`）与风险达人弹窗、批量双佣金对话框那两处另一份体的区别；`strategy_source` 是否出现；创建页的结构（从未抓过）；只覆盖 `promotion-strategy-create`。预期写：POST `/pc/api/strategy/create`，JSON，体 `{is_check_swap:true, product_ids:'a,b', all_kol_strategy:{is_create:true, cos_ratio:[…], cos_ratio_info:[{cos_ratio, ladder_cos_ratio:0, cos_ratio_type:1, ad_requirement:[]}]}, orient_kol_strategy:[], condition_circle_strategy:[]}`。创建页是否另发读（圈选建议等，可能是 POST——武装后会失败，流程可能卡住）。预期 `blockedRaw` 1 条。
- **级别理由与漏出时**：R2：漏出去：该真实商品多出一条对全部达人公开的佣金策略（达人可立即按该佣金选品、挂车），工具不能干净撤回——关闭是次日 0 点的预约，删除不可复原且是否立即生效未知。漏出时：`promotion-strategy-state --product <id>` 读到新策略 → `promotion-strategy-close`（当天可 `-recover` 取消，但那是反向的预约）或 `promotion-strategy-delete`（不可复原）；两条都没有线上证据。所以对象必须是你愿意在漏出时让它公开几小时的商品。
- **前置**：BY-E02、BY-E05；创建页的只看（如上）；你点名商品并书面接受「漏出时公开几小时」；白天。
- **拦不到 · 未知**：见本模块备注 1、3、4；创建页是另一个页面，驱动在它上面从没跑过；页面里的「指定达人」「圈选人群」区块涉及具名达人，脚本从不点。
- **排位**：创建类、对外可见、撤回不干净，所以靠后；但它是创建页体的唯一线上证据来源。若你计划真实执行 `promotion-strategy-create`，就跳过本项。

#### BY-E21　删除推广（默认不做）

- **命令 · 编号**：`buyin promotion-delete` · BY-04
- **级别 · 驱动 · 对象**：R2 · 需要 · 你点名商品（愿意失去其推广与全部策略）
- **页面与窗口**：`/dashboard/product/promote-manage`（状态不是 2（推广中）的商品行；行内「删除」与批量栏「批量删除」）。「删除」只对状态不是 2 的行可点：事前 `delivered-products` 找状态为 4（抖店下架）等的行（2026-09-28 抓包见过 2 与 4）。窗口 B：`--block-writes --block /pc/api/promotion/del --block /pc/api/promotion/batch_del`（两个路径都要列）。脚本：搜索缩成一行 → `click`「删除」（`row` 内）→ 确认框（「删除后，商品下的推广策略将被一起清除…」）→ `click`「确定」；批量：`check` → `click`「批量删除」→ 确认。
- **得到什么**：推广包交接的 E5：两种形式的体（POST `/pc/api/promotion/del` `{promotion_id}`；POST `/pc/api/promotion/batch_del` `{promotion_ids:[…]}`）；覆盖 `promotion-delete`。预期写：这两个，JSON。预期 `blockedRaw` 2 条。
- **级别理由与漏出时**：R2：不可逆：商品的推广及其全部佣金策略被清除，商品移回「未推广商品」；工具无法复原（再推广要 `promotion-create` 加 `promotion-strategy-create`，旧策略没了）。对象是真实商品。漏出时：无（不可复原）；漏出去后只能重新推广并重建策略，所以你必须先书面接受这一商品的这个损失。
- **前置**：你点名并书面接受损失的商品（状态非推广中）；BY-E05；白天；BY-E01 至 E13 全部顺利。
- **拦不到 · 未知**：见本模块备注 1、3、4；「删除」与「批量删除」的确认框是点击后才发请求。
- **排位**：后果最重（不可逆）而价值最小（体已由代码清楚）：建议除非你明确要求，否则不做；排在最后几项。

#### BY-E22　删除策略（默认不做）

- **命令 · 编号**：`buyin promotion-strategy-delete` · BY-04
- **级别 · 驱动 · 对象**：R2 · 需要 · 你点名策略（愿意失去）
- **页面与窗口**：`/dashboard/product/promote-manage`（策略抽屉）。抽屉里「删除」只对某些行提供（`operations` 里类型 5 且不灰；批量提示「生效中 / 已失效」的不支持）：先看 BY-E05 的 `survey` 哪些行有；没有就记「无入口」，不要为了抓包去造策略。有：你点名的、愿意失去的非指定达人策略 → `click` 该行「删除」→ 确认框（「确认删除推广策略？…」）→ `click`「确定」；批量同理。窗口 B：`--block-writes --block /pc/api/strategy/del`。
- **得到什么**：推广包交接的 E13（删除一项）：POST `/pc/api/strategy/del` 的体 `{strategy_ids:'a,b'}`（文本，不是数组）；覆盖 `promotion-strategy-delete`。预期写：POST `/pc/api/strategy/del`，JSON，体 `{strategy_ids:'a,b'}`。预期 `blockedRaw` 1–2 条。
- **级别理由与漏出时**：R2：不可逆（页面原话：该佣金率下合作达人信息将无法再查看）；对象是真实策略。漏出时：无（`promotion-strategy-create` 只能建新的公开策略，旧的内容没了）。
- **前置**：同 BY-E21，且抽屉里确有提供「删除」的行。
- **拦不到 · 未知**：见本模块备注 1、3、4。
- **排位**：与 BY-E21 同类，最后做，并默认不做。

#### 百应：不抓

| 项 | 为什么不抓 |
|---|---|
| `buyin sample-audit-approve`、`sample-audit-reject`（页面 `/dashboard/sample/manager`） | R3：同意会让平台通知达人并欠达人一个样品，拒绝「操作后不可取消」（页面原话）——都是对具名达人的消息与承诺，不可复原；这家店的审核列表是空的（没有待审核订单，抓包），要有对象只能等真实达人提交申请。证据只能来自你逐单约定的真实执行，不用捕获 |
| `plan-targeting-stop`、`plan-targeting-resume`、`plan-targeting-delete`、`plan-targeting-end-time`、`plan-targeting-edit`（页面 `/dashboard/activity/orientation-plan`） | R3：停止会通知达人（页面原话），改佣金 / 结束时间 / 申请方式改变达人的分成条件，删除不可复原；定向计划列表是空的（抓包），创建命令不存在（缺页面的请求体，且创建对外），所以也没有对象。BY-E03 / E07 若读到非空列表，仍按 R3（具名达人 / 对外）处理，不因此变成可捕获。批量停止与改结束时间是否波及同商品其他计划，只有真实执行里的 `siblings` 才能回答 |
| `coop-shop-orien-status`、`coop-shop-orien-cos-ratio`、`coop-shop-orien-delete`（推广管理的「全店定向合作」页签） | R3：关闭立即生效、达人不再享受该佣金率，改佣金直接改变具名达人的分成，删除不可复原；整个家族（含列表）从未抓过，这家店有没有这个页签未知（只有部分店铺看得到入口）。BY-E03 的 `shop-orien-plans` 与 BY-E05 的页签检查之后再定；有对象也是 R3 |
| `coop-exclusive-author-status`、`coop-exclusive-author-delete`（页面 `/dashboard/activity/exclusive-plan` 的「达人」页签） | R3：设为不可推广后该达人看不到也推广不了店铺的专属计划商品，删除不可复原（重新绑定要 uid 或手机号加短信验证码，工具不做）；达人列表从未抓过，专属计划列表是空的，没有已知对象 |
| `plan-stepped-delete`、`plan-stepped-settings`（页面 `/dashboard/activity/tiered-plan`） | 无对象：阶梯 / ladder 计划列表在抓包里是空的，创建命令不存在。BY-E03 / E07 若读到非空：删除只对已停止的计划、设置改申请方式（公开申请，对外性质），需你逐项同意，按 R2 补一个与 BY-E21 同形式的条目；现在不写 |
| `plan-exclusive-create`（页面 `/dashboard/activity/create-plan`，推广设置提交） | 入口未知：页面的商品选择器只列没有推广的商品，而未推广商品页签从未打开过，`batchGetProducts` 抓到的两个应答（别的页面的查询）都是空。BY-E02 / E05 若显示有未推广商品，补一个 R2 条目：走到「推广设置」提交，`--block /api/exclusive/createExclusivePlanProducts`（体 `{cos_ratio, product_ids, product_sample_conf}`，合作包交接的 E7e）；漏出去建出一个专属计划（不绑达人，但添加达人后对具名达人可见），取回要靠 `promotion-close` / `promotion-delete` |
| `promotion-create`（推广管理「未推广商品」页签的「新增策略」/「批量新增策略」） | 入口未知（同上：该页签从未打开过）。BY-E02 的 `promotion-unpromoted` 与 BY-E05 的页签检查若显示有未推广商品，补一个 R2 条目：点「新增策略」，`--block /pc/api/strategy/promotionCreate`（体 `{product_ids, filter_tag}`，有无 `source` 键，推广包交接的 E6）；漏出去商品会进已推广商品表，之后只能 `promotion-delete`（不可复原）或 `promotion-strategy-create` |
| `promotion-open` | 无入口：「开启」只对状态 3 / 6 的行（批量只对状态 6 且 `can_re_open`），抓包里没有这些状态的行 |
| `promotion-recover`、`promotion-strategy-recover` | 前提是一个待生效的关闭 / 已关闭的策略，而那只能由一次真实写（`promotion-close` / `promotion-strategy-close`）造出；被扣住的关闭不留下它，捕获里没有「恢复推广」这个入口。证据只能来自你约定的真实成对执行（先关再恢复，命令自己的请求记录是 A 级） |
| `promotion-auto-recover` | 这家店的导航应答 `is_auto_recover` 为 false（36 个抓包应答同值），页面不画这个开关，没有入口；命令在这里被 blocked，正是页面不提供的地方 |
| `promotion-low-cos-edit` | 无入口：低佣金提示的 `items` 在 4 个抓包应答里都是空，没有低于门槛的策略；不要为了抓包去造低于门槛的策略 |
| `sample-auto-free-close` | 无入口：没有 `operate_free_type` 为 1（即将自动打开免费申样）的行，抓到的行是 5 和 6 |
| `promotion-auto-launch`（推广管理「自动推广已开启」悬浮 › 关闭） | R2 但不建议捕获：关闭是店铺级自动化设置，漏出去工具无法复原（重新开启是页面的设置表单：佣金与样品规则，资金承诺；旧设置只在命令结果的 `before.raw` 里作记录）；请求体 `{operate:2}` 已由代码与同接口的「关闭默认申样」调用（`operate` 1 加整个设置对象，说明平台接受这种体）佐证，捕获价值低。你若坚持：按 BY-E19 的形式做，`--block /pc/api/autolaunch/operateAutoLaunchConf`，逐项同意（推广包交接的 E10 / E20） |
| 百应页面上对外或扣额度的控件：批量邀约带货、在线沟通、查联系方式（`contact/contact_info`，按次扣额度）、`kolSquare/invite/shopApply`、招商活动报名 `bidding/event/promotion/apply`、佣金发票 `commission_invoice`、店铺营销优惠券、Excel 导入、线下寄样 | R3：没有已注册写命令覆盖；2026-09-28 的 18 页抓包里前三个路径被预先拦截 0 次（页面打开时不自动调用）；任何脚本一律不点名这些控件，也不点会通向它们的链接 |
| 抖店「订单报备」页 `/ffa/govern-order-report/order_entry`（`LOGOUT_PAGES` 里唯一的页面） | 不是百应页面，但三个后台似乎共用一套登录（2026-09-28 的抖店登录是从百应跳转进入的），它打开即登出（POST 两个 sso 的 `/aff/logout/` 并 GET `/ecomauth/loginv1/logout`），之后所有请求答 10008；登出是否也使百应会话失效没有验证。百应战役期间不得打开它，也不得点会通往它的链接 |
| 任何写应答的形状：`data.success_num`、`fail_data`、`error_infos`、`error_result`、`succ_product_ids`、`is_success`、`fail_count` / `fail_info`，以及待生效标记（`cos_info.edit_cos`）的非空形态 | 被扣住的写没有应答，所以这些读法永远不能由捕获证实，只有一次真实执行（命令自己的请求与应答记录）才看得到；本战役最多把「请求」从 B 升到 A，应答仍是 B |

#### 百应：模块备注

1. **覆盖范围**（每次抓包的覆盖声明先写这一条再说结果）：只拦工具自己用 `--url` 开的那一个后台标签页（含同站框架与专用 worker、自动附着的异站 iframe）的非 GET 请求；拦不到、只会点名：操作者自己的百应标签页与别的窗口、共享 / service worker、WebSocket 消息（外壳会取 `/connection/pc/im/account` 与 `/doudian/ai/get_frontier_access_info`，页面很可能开着长连接；`uncovered` 会列出 open WebSocket，`complete` 因此会是 false——是否如此要 BY-E01 来答）、`fetchLater`、武装之前与窗口之后发出的请求（页面加载时的 `select_sso`、`btm_mapping`、埋点）、武装与窗口结束瞬间的毫秒级竞态（写点击要在窗口结束前至少 10 秒做完）；GET 形状的写不被整页网覆盖（百应只有 `risk_kol/operate` 一条，要靠精确路径网）。`complete: true` 不是零写保证，退出码 0 也不是；事后一律独立读回。
2. **命令模板与窗口**：`dy capture --site buyin --url <页面路径> --block-writes --arm-after <秒> --seconds <秒> --block <精确的写路径，每个预期的写路径各一个：自开始起、任何方法，是整页网之外的第二道> --out <证据目录里的新文件>`；脚本形式再加 `--script <文件>`（已并入 main，`capture --help` 里有；只与 `--url` 并用；每个脚本都要 `--block-writes` 与 `--out`、不带 `--keep-tab`；脚本总时限加 2 秒的尾巴要放得进 `--seconds` 减 `--arm-after`）。`--arm-after` 取 20–25 秒（后台标签页加载慢），`--seconds` 取 `--arm-after` 加脚本时限再加 20 秒；不用 `--keep-tab`（失败的写页面可能事后重发）、不用 `--reload`；一次一个窗口、串行、窗口之间隔几分钟。
3. **脚本纪律**：每个会点写按钮的脚本先过 `tools/driver-check.mjs --window-seconds <n>`；先用页面自己的搜索框（`type` 商品号 + `press` Enter + `waitIdle`）把表格缩成一行，`count` 断言恰为 1，再点行内控件；弹窗内的按钮一律 `within` { dialog: true }；离开弹窗 / 抽屉用 `press` Escape 或弹窗内的「取消」，绝不按文字「关闭」点（它同时是写按钮的名字：行里的「关闭」、策略抽屉里的「关闭」）；从不点「批量邀约带货」「在线沟通」「查联系方式」和未点名的批量按钮。按钮的真实名字：`survey` 默认只说通用词（通用词表已含新增 / 添加 / 编辑 / 删除 / 确定 / 取消等），页面自己的词（店铺名、商品名）由操作者肉眼读，不进仓库与记录（`capture --script` 的实现拒绝带 `reveal` 的 survey，见第一节 3）；驱动对原生 select 拒绝点击、点不了 iframe、读不了页面文字、`type` 不产生键盘事件——遇到就退回操作者手点或放弃，不绕。驱动从未在真站点上跑过，百应页面的弹层类名、是否有 `role=dialog` 都没验证。
4. **停止条件**（补充第二节 22）：退出 76（只来自读命令，即身份读与读回；`capture` 窗口里看不到应答头、也不会退出 76——百应窗口里页面弹出验证码 / 滑块，或结果文件 `endpoints` 里各请求的 `statuses` 出现成片异常状态码，一律按墙处理：停，先读回对象，不重试）、77、79；`escaped` / `notBlocked` / `[RELEASED]` / `[ESCAPED]` 里有业务写路径；一个预期要拦下的请求没有被拦；页面自己跳走；`blockedRaw` 里出现脚本没有点名的写路径；`[UNCOVERED]` 里出现 open WebSocket 以外的项而没有你明确同意。
5. **事后独立核对**（每个窗口一结束就做，不依赖 capture 自己的结果）：读回对象并与事前读数比较——商品行 `delivered-products --product <id> --raw`，策略 `promotion-strategy-state --product <id>`，标签 `crm-tags`，达人库 `crm-authors`，自动添加开关 `coop-crm-auto-enter` 的预览（不带 `--execute`）；事前读数存证据目录；与事前不同就按该项的复原办。capture 不核对会话是谁，所以每个窗口之前先 `dy session identity --site buyin`，期望取自仓库外的私有身份基线文件，不拿刚读到的身份当期望。
6. **店里现有对象**（只写结构，来自 2026-09-28 抓包，之后可能变过，BY-E02 / E03 当日重读）：已推广商品表非空（见过状态 2 与 4，没见过 1 / 3 / 5 / 6；没有待生效关闭、没有活动行；抓到的行都是固定佣金、屏蔽设置 2、两个亮点字段为空）；未推广商品页签从未打开；专属 / 定向 / 阶梯 / ladder 计划列表都是空；标签库为空；达人库非空、没有分配跟进人；样品审核列表为空；低佣金提示 `items` 全空；一键自动推广开着、自动恢复开关不提供；全店定向合作页签从未打开。
7. **没有工具自造的对象类型**（推广管理一族）：每一行都是店里真实的商品或策略；只有达人库标签（以及你自己的达人账号在库里的一条条目）能由工具自己造。所以全模块只有 BY-E08 是 R1；推广管理上的捕获一律 R2，后果最小的几项（BY-E09 至 E12）靠「提交相同值，漏出去也是无变化」降低，不靠对象是自造的——而平台对相同值写入的反应是未知的，所以仍是 R2。
8. **时间**：多个写在北京时间次日 0 点才生效（商品关闭、策略关闭、定向计划停止；佣金下调是次日 0 点的预约，上调立即生效）。R2 捕获只在白天做，北京时间 18 点前做完，窗口结束后立刻读回，给当天取消留足时间，不留到晚上；每次先问清操作者当天是否会在别处动同一家店。
9. **验证墙与页面重发**：百应自己的验证头 `x-buyin-sec-verify-code`、`bdturing-verify`、`x-vc-bdturing-*`、`tt_orcas_res` 按墙处理（`src/risk.mjs`，只看头名，只用在读命令的应答上；`capture` 不记应答头，窗口里看不到；真实平台从未答过）。页面自己的响应拦截器看到 `x-buyin-sec-verify-code` 会重发同一个请求（合作包交接第 10 节第 6 条，有代码引文）：对一个漏出去的写，平台若答这个头，页面会再发一次——一次泄漏变两次写；被扣住的写没有应答，不会触发重发。这是 R2 项「不能漏」的又一个理由。
10. **签名与令牌**：页面 SDK 给百应请求加 `a_bogus` / `fp` / `verifyFp`；`ewid` / `seraph_did` 代码里只在 `buyin_secure_sdk` 开关打开时才加，任何已抓请求里都没有出现；非 GET 要先取防伪令牌（外壳的 HEAD `/pc/selection/common/btm_mapping` 像是同一机制，未证实）。工具的页面传输通过页面自己的 XHR 发写，SDK 照样补；工具从未对百应发过 POST。捕获能给出的是页面的写带哪些参数名与头名（凭据类头的值被丢，名字留着），拿来对照命令的请求；它不能证明平台接受命令的请求。
11. **登出与共用登录**：`LOGOUT_PAGES` 里只有抖店「订单报备」；百应没有已知的登出页，2026-09-28 的 19 个页面都没有登出。`capture` 只在事后报告 `[LOGOUT_CALLED]`（退出 77），不带 `--script` 的运行不阻止 GET 形状的登出；驱动拒绝跨源链接与 `LOGOUT_PAGES` 路径、路径含 logout 的导航会让运行停下；带 `--script` 的运行里，对任何方法的 logout 请求在脚本期间失败（已并入 main，只覆盖被暂停的请求类型，没在真实站点上跑过）。登出是否会连带使百应会话失效没有验证。
12. **取舍**：捕获只回答「页面发的请求等不等于命令发的请求」，而真实执行（命令自己的请求记录，A 级）既回答它又给出应答形状。所以对你已打算真实执行的命令（合作包交接的 E-R1 / E-R3 / E-R4 / E-R2、`promotion-cos-ratio` 的上调 1 等），对应的 R2 捕获可以跳过；R2 捕获真正的价值在「不会真实执行、但想知道页面请求」的命令——这类命令（删除类、对外类）恰恰最危险，所以已排到最后（BY-E21、E22）或放进不抓表。合作包交接建议的第一次真实执行是 E-R1（建一个测试标签、读回、再删），它是本模块唯一工具自造对象的闭环；之后 E-R3（标签挂到自造条目）、E-R4（添加再移出你自己的账号）、E-R2（自动添加开关，最后）。每一项都要你先书面约定对象、变化、读回与复原。
13. **页面偏好与子账号**：页面可能把当前页签 / 筛选存进 localStorage（千川有过，切页签改了它，要恢复），所以每次点过页签后，下一个窗口之前核对默认页签仍是「已推广商品」。会话是管理员还是子账号没有记录；页面对子账号只允许新增标签、不允许改与删（页面原话），别的控件也可能隐藏；从控件缺席不能推断命令的请求不存在——先看 BY-E04 / E06 的 `survey`。
14. **两个工具都没在真站点上跑过**：页面驱动只在本机无头 Chrome 的本地页面上验证，`capture --block-writes` 只在一次性无头 Chrome 上验证（有头的 Chrome-Debug、https、HTTP/2 没测），所以每个模块的第一次真实运行都在测这两个工具本身。百应的第一步是 BY-E01（不需要驱动），第二步才是 BY-E04（驱动的第一次真实运行）。
15. **路径笔误**：`sample-rules-common.mjs`、`sample-free-rule.mjs`、`delivered-products.mjs` 的头注释把推广管理写成 `/dashboard/promote-manage`（已核对：确实如此），2026-09-28 抓包与别的命令用的是 `/dashboard/product/promote-manage`；抓包一律用后者（注释待改，不在本计划里改）。
16. **原始数据**：每个窗口的文件（`blockedRaw`、完整请求体、带签名的网址）、`--raw` 读命令的输出、驱动 `survey` 的结果文件都放证据目录，含店铺 / 达人标识，不进仓库；写进文档的只有脱敏后的形状（键名、列表长度、字段角色）与判词。商品号可明文；达人的抖音号 / uid、店铺相关标识不入库。

### 4.5 罗盘（前缀 CP）

**范围**：7 条写命令——`compass follow-product`、`unfollow-product`、`track-competitor`、`competitor-feature`、`product-thresholds-set`、`index-config-set`、`homepage-modules-set`。

**现状**：7 条的请求证据都是 B（页面前端代码），线上 0 个写请求，业务写 0；罗盘没有做过任何真实写入。**罗盘里没有工具能新建的对象**：七条命令的对象都是店铺自己的商品 / 设置、别人的店铺 / 商品，所以漏出的后果不能靠「对象是测试用的」来消解，分级只能看可逆性。设置类四条（`competitor-feature`、`product-thresholds-set`、`index-config-set`、`homepage-modules-set`）没有数字 ID，不接受 `--agreement` 约定文件，用 `--from` 等旗标给出约定的旧状态；`competitor-feature`（关闭后 7 天内不能重开）与 `track-competitor`（没有取消追踪的请求证据）不提供复原。没有被工具打开过的页面有两个：`/shop/personal/race-shop-management`（竞店管理）与 `/shop/crowd-management`（人群管理）。

| 条目 | 命令 · 稳定编号 | 页面 | 级 | 驱动 | 对象 | 得到什么 |
|---|---|---|---|---|---|---|
| CP-E01 | （无；四条写命令的控件在这一页）· CP-06/01 | `/shop/commodity/product-list` | R0 | 需要（空转版不需要） | 无 | 驱动够不够得着控件；真实平台上第一次武装运行；页面自己的非 GET；`is_tracked_value` 的形状 |
| CP-E02 | 7 条写命令的读侧 · CP-01/06/07/14/17 | 无（读命令） | R0 | 不需要 | 你点名商品「DY验收商品A」（只给 ID） | 写前基线：开关、竞对名单、阈值、指标配置、首页模块；按 ID 搜索 |
| CP-E03 | `product-thresholds-set`、`index-config-set` · CP-06/01 | `/shop/commodity/product-list` | R0 | 需要 | 无 | 无害点击：打开再取消两个异常设置对话框与指标配置抽屉 |
| CP-E04 | `track-competitor`、`competitor-feature`（只读整页抓取）· CP-14 | `/shop/personal/race-shop-management` | R0 | 不需要 | 无 | 竞店管理页首抓；取回公共脚本读调用点 |
| CP-E05 | `product-thresholds-set` · CP-06 | `/shop/commodity/product-list` | R1 | 不需要 | 无（店铺自己的设置，点确定写原值） | 第一份罗盘写请求：成交下降异常设置 |
| CP-E06 | `index-config-set` · CP-01 | `/shop/commodity/product-list` | R1 | 不需要 | 无（显示偏好） | `modify_index` 的线上形状 |
| CP-E07 | `homepage-modules-set` · CP-01 | `/shop` | R1 | 不需要 | 无（显示偏好） | `modify_module_list`（先原值、后少一个模块） |
| CP-E08 | `follow-product` · CP-06 | `/shop/commodity/product-list` | R1 | 不需要 | 你点名商品「DY验收商品A」 | `add_focus_product`；按 ID 搜索 |
| CP-E09 | `unfollow-product` · CP-06 | 同上 | R1（条件项） | 不需要 | 一个已关注的商品 | `delete_focus_product` |
| CP-E10 | `track-competitor`（店铺）· CP-14 | `/shop/chance/rank-shop` | R2 | 不需要 | 别人的店铺 | `set_competition_item_status` 店铺形 |
| CP-E11 | `track-competitor`（商品）· CP-14 | `/shop/chance/rank-product` | R2 | 不需要 | 别人的商品 | 商品竞对形（可选） |

#### CP-E01　商品列表页：勘察与空闲窗口

- **命令 · 编号**：无（这页承载 `follow-product`、`unfollow-product`、`product-thresholds-set`、`index-config-set` 四条的控件；本条目不升级任何命令）· CP-06 / 01
- **级别 · 驱动 · 对象**：R0 · 需要（无驱动时做空转版）· 无
- **页面与窗口**：`/shop/commodity/product-list`（页面上要有：商品表格至少一行、行里的关注星列、成交下降 / 流量下降异常设置入口、指标配置入口）。窗口 A，空转版（run 0 用）：`--block-writes --arm-after 20 --seconds 60`，不带 `--with-values`（加 `--script survey.json`，只含不动手的步骤，`actsOnPage` 为假；`capture --script` 对每个脚本都要 `--block-writes` 与 `--out`，窗口 A 本来就武装，也为了读 `uncovered`）；带值版（回答下面 (4)）再加 `--with-values`，它的文件含应答，要等能读 `raw` 的读取器才读得了（W0-1 的最小版不读 `raw`，第七节）。脚本草图：`waitFor` 页面标题或表格行（先用「商品列表」）→ `waitIdle` quietMs 1500 → `survey` `max` 150（不带 `reveal`，只会说页面的通用文字）→ `count` 表格行 `expect` {min:1}。要拿页面自己的标签文字写后面的脚本时，由操作者肉眼读（`capture --script` 不接受带 `reveal` 的 survey，见第一节 3）。去掉 `--script` 就是武装空转加页面加载记录（run 0 用这一版），`driver` 部分缺。运行后看：`blockWrites.uncovered` / `complete` / `escaped` / `beforeArming` / `websocketFrames`，`driver.page` 与 `ms`。
- **得到什么**：不点任何东西，一次回答五件事。(1) 驱动够不够得着这一页的控件：`survey` 报 `rowCount` / `dialogCount` / `iframes`、可交互元素的标签与 class 前缀、关注星、两个异常设置入口、指标配置入口是否被当成可点元素、表格行文字里有没有商品 ID（决定后面按行定位，还是先搜索再点 `nth` 0）；罗盘是微前端，内容在主文档还是在框架里没人看过，驱动只动主文档。(2) 武装运行在真实平台、有头 Chrome-Debug、https / HTTP/2 上第一次出现时，`blockWrites` 的 `uncovered` / `complete` / `beforeArming` / `websocketFrames` 里会有什么（此前只在本地页面的无头 Chrome 154 里测过），它决定后面哪些写捕获信得过。(3) 页面在武装后自己发的非 GET 清单（埋点、SDK、`select_sso` 一类；2026-09-28 首页试验里窗口内有 28 个没被拦），以后认得出哪些是噪声。(4) 只有带值版才有：带 `--with-values` 时页面自己的 `product_list`（`key_word` 为空）、`get_abnormal_threshold`、`index_config` 的完整应答（只经脱敏的结构工具读，只报计数与布尔）：回答「默认视图前十行里有没有已关注的行」，`is_tracked_value` 取 `'1'` 的形状至今没见过。(5) 驱动在真站点上的第一次运行（`page.visibility`、`focusEmulation`、耗时）。不产生写请求证据，不改变任何一条命令的等级，只决定后面怎么抓。预期页面加载的 GET：外壳约三十个读，加商品列表自己的 `product_list`、`get_abnormal_threshold`、`index_config`、`shop_negative_problem`、`product_category` 等（2026-09-28 抓包里都是 GET）。武装之后应只有页面自己的埋点类非 GET，被拦下、记在 `blockedRaw`；不应有 `compass_api` 下的写路径。工具自己的请求：0。
- **级别理由与漏出时**：R0：没有任何点击，窗口里只有页面自己的埋点被拦。武装本身在真实平台上从没跑过，但它若漏了，漏出去的是页面自己的埋点，不是业务写（没有人点任何业务控件）。漏出时不适用（没有写点击）；若 `escaped` / `beforeArming` 里出现 `compass_api` 下的写路径（不该有），按那个对象的读命令（CP-E02 的基线）逐项核对。
- **前置**：`survey` 要用 `capture --script`（已并入 main，没有在真实站点上跑过）；不用它时只做武装空转加页面加载记录（仍是 R0，回答 (2)(3)(4)）。`dy doctor --site compass` 看第一个就绪罗盘标签页的路径与登录状态（不数标签页）；Chrome-Debug 在线；`--out` 在仓库外的证据目录（0600）；运行期间操作者不在别的标签页里用商品列表；不需要对象。
- **拦不到 · 未知**：`--with-values` 的文件含商品标题、经营数字，必须在仓库外；`survey` 不带 `reveal`，结果里没有页面自己的词；若标签页落到登录页或退出码 77，停下所有罗盘工作并先 `dy doctor`（罗盘页没有登出的先例，但这是第一次在武装下打开它）。页面内容在主文档还是框架里、有没有 service worker / 共享 worker / WebSocket、新手引导浮层会不会盖住控件、关注星能不能被驱动当成可点元素，都未知。
- **排位**：整个模块里学得最多、风险最低的一步：不点任何东西，却同时回答「驱动够得着吗」「真实平台上的武装运行会说什么」「页面自己的非 GET 噪声长什么样」。这一页承载七条命令里四条的控件（关注星 ×2、阈值对话框、指标配置抽屉），所以先看它。若 `survey` 报控件在 iframe 里或星标不被当成可点元素，后面所有脚本版改为人手版，这个结论越早知道越好。

#### CP-E02　读命令抽样：写前基线

- **命令 · 编号**：7 条写命令的读侧：`compass product-list`（CP-07 / 17）、`follow-product`（预览）、`product-thresholds`、`index-config`、`homepage-modules`、`competitors` · CP-06 / 01 / 14
- **级别 · 驱动 · 对象**：R0 · 不需要 · 你点名商品，代号「DY验收商品A」（只给 ID）
- **页面与窗口**：无（**不是 capture**）。页面传输借用现有的罗盘标签页，不导航；没有罗盘标签页时工具开一个后台标签页（`/shop`）。没有页面操作。逐条命令，都不带 `--execute`，每条可带身份前置核对（`DY_EXPECT_SHOP_ID` 取自仓库外的身份基线文件，值不进终端、日志与文档）：`dy compass product-list`（挑一个约定商品，只记它的 ID 与 tracked 字段）；`dy compass follow-product --id <「DY验收商品A」的 ID>`（预览，只读一次，看 `current` 与 `located`）；`dy compass product-thresholds`；`dy compass index-config --scene shop_product_list_index_with_ad`；`dy compass homepage-modules`；`dy compass competitors`（四个 GET，要单看开关可用 `--part feature`）。结果用 `--out` 写到证据目录，文档里只写形状与判词。
- **得到什么**：把后面每一次写捕获要比较的「之前」固定下来，并回答只能读出来的四个问题。(1) 竞争对比开关现在是开还是关、竞店 / 竞品名单是不是空、竞店功能是否解锁（`thresholdResult`）：决定 CP-E10 / E11 做不做得成，也决定 `competitor-feature` 的任何一步有没有意义；这个状态在已有文档里没有记录。(2) 约定商品现在是已关注还是未关注，以及第一次在线上用 `key_word`＝商品 ID 搜索：`follow` / `unfollow` 的预读与读回都依赖「按 ID 搜只回这一个商品」，这一点至今只来自页面代码里搜索框的占位符。(3) 阈值（六个字段）、指标配置选中列表、首页模块列表的当前值与 `is_default`，就是 CP-E05 / E06 / E07 漏出时的复原目标。(4) 罗盘的身份前置核对第一次在线上跑（此前只有 2026-09-29 的 `OBSERVED`，`MATCH` 只在千川第二批里出现过）。同时是 `product-thresholds`、`index-config`、`homepage-modules`、`competitors` 四条读命令的第一次真实运行（此前只在离线重放抓包）。不产生写请求证据。预期约 9 个只读 GET：`product_list` 两次（无关键词的来自 `product-list`，`key_word`＝约定 ID 的来自 `follow-product` 预览）、`get_abnormal_threshold`、`index_config`（场景 `shop_product_list_index_with_ad`）、`module_list`（`pc_homepage_card_v3`）、`shop_status`、`competitor_list_v2`、`competitive_product_list`、`permission_detail`；每条带身份核对的命令再多 1 个 `get_account_info`。预览不发写请求。没有拦截。
- **级别理由与漏出时**：R0：全是读；预览按写入底座的契约不发写；没有点击，不是 capture。漏出时不适用（只读）。
- **前置**：约定一个商品，只给 ID（运行前由操作者说出；名称含「测试」的优先，没有就由操作者任选，罗盘里没有工具能新建的商品）；身份基线文件在仓库外（0600，有出处）；罗盘标签页没有被冻结（否则报 `TAB_UNRESPONSIVE`，不唤醒、不换标签页）。
- **拦不到 · 未知**：不是 capture，不涉及拦截。读请求经页面传输，借用现有罗盘标签页（不导航）；结果含店铺 ID、商品标题、配额数字，`--out` 放仓库外；这些读命令 2026-09-29 之后只有 `product-list` 抽样过，其余四条是第一次真实运行，契约检查（`SCHEMA_MISMATCH`）可能在真实应答上第一次报错，那是发现，不是故障。
- **排位**：零风险，不依赖驱动，今天就能做；它给后面每一次写捕获的「拦下之后读回确认没变」提供比较基线，并决定 CP-E10 / E11 与 `competitor-feature` 到底做不做得成（开关状态、竞对名单是否为空、是否已有关注的商品）。排在 CP-E01 之后，只因为模块的第一个捕获是勘察，不因为它更晚有用；时间上可以先做。

#### CP-E03　无害点击：异常设置对话框与指标配置抽屉

- **命令 · 编号**：`compass product-thresholds-set`、`index-config-set` · CP-06 / 01
- **级别 · 驱动 · 对象**：R0 · 需要 · 无
- **页面与窗口**：`/shop/commodity/product-list`（同 CP-E01）。窗口 B 加脚本（E）：`--block-writes --arm-after 20 --seconds 100 --script open-cancel.json`。脚本草图（标签以 CP-E01 的 `survey` 为准，下面的中文标签是从页面代码读来的猜测）：`waitFor` 表格行 → `waitIdle` quietMs 1500 → `click` 成交下降异常设置入口 → `waitFor` text=<对话框标题，按 CP-E01 的 survey> `within` {dialog:true} → `survey` scope {dialog:true}（不带 `reveal`，看 `enabled`）→ `click`「取消」`within` {dialog:true} → `exists` text=<对话框标题> `expect` false；流量下降异常设置同样一遍；`click` 指标配置入口 → `waitFor` text=<抽屉标题，按 survey> `within` {dialog:true}（驱动把 class 含 drawer 的也当对话框）→ `survey` scope {dialog:true}（不带 `reveal`）→ `click` 取消或关闭 `within` 抽屉 → `exists` text=<抽屉标题> `expect` false。可选（要看已关注的行时）：`click`「关注商品」页签看 `product_tab=5` 的读，再点回原页签（页面可能把页签存进 localStorage，它在操作者的标签页之间共享，千川的页签就是这样，用完必须点回）。不用 `hover`（指标名上的悬停卡片很可能发 POST 读，武装后会失败）。校验：`node tools/driver-check.mjs open-cancel.json --window-seconds 80`。
- **得到什么**：无害点击：打开又取消「成交下降异常设置」「流量下降异常设置」对话框和「指标配置」抽屉。得到：对话框 / 抽屉的真实 DOM（有没有 `role=dialog`，class 里是 modal 还是 drawer，驱动的 `within` {dialog:true} 认不认得）；确定 / 取消 / 关闭的标签；「确定」在没有改动时是否可用（`survey` 的 `enabled`），这决定 CP-E05 能不能走「无改动确定」；抽屉里每个指标复选框怎么定位、哪些被禁用（FIXED）；操作者读到的抽屉提示「指标最少选择 N 个、最多选 M 个」的文字（页面文字，不是账号数据）；对话框 / 抽屉打开时页面的读。同时是第一次带点击的武装运行：确认 `blockWrites.interceptedWrites` 在点击期间只增加页面自己的埋点、没有 `compass_api` 写路径。它让 CP-E05 / E06 的脚本写得出来。不产生写请求证据。预期：打开对话框 / 抽屉时页面可能读 `get_abnormal_threshold`、`index_config`（GET，放行，2026-09-28 的抓包里出现过）；点「取消」不发请求；没有写。点击期间 `interceptedWrites` 只应增加页面自己的埋点；`blockedRaw` 里不应出现 `set_abnormal_threshold` 或 `modify_index`。
- **级别理由与漏出时**：R0（R0-点）：只点「取消」。脚本若误点了「确定」：抽屉在列表没变时按页面代码不发请求；阈值对话框按页面代码发出载入的原值，那是一次真的写请求（状态不变，等同 CP-E05 的漏出），应被整页网拦下；两处都只是页面代码（B 级）的读法，没有线上证据。驱动按精确标签解析，有歧义就拒绝，从不点「第一个」。漏出时无需；若 `blockedRaw` 里出现 `set_abnormal_threshold` 或 `modify_index`（不该有），当作 CP-E05 / E06 的泄漏处理，复原办法见那两项。
- **前置**：CP-E01 已做（脚本里的标签与选择器来自它的 `survey`）；驱动已接进 `capture`（`--script`）；脚本过 `tools/driver-check.mjs`；CP-E01 里 `uncovered` 为空或只有 WebSocket。没有工具新建的对象。
- **拦不到 · 未知**：任何点击都会让隐藏标签页的页面拿到焦点，驱动撤不掉（已量过，无头 Chrome 154）；罗盘页面的新手引导 / 公告浮层可能盖住控件，驱动报 `COVERED` 并停，不穿过遮罩点击；驱动从没在真站点上点过东西，点击落点被遮挡、被原生 select 挡住时会拒绝而不是硬点。
- **排位**：按驱动设计的顺序：勘察 → 无害点击 → 写。它是后面写脚本的选择器与「确定是否可用」的来源，也是第一次在真实平台上带点击地武装；点击的内容（取消）即使出错也不写。

#### CP-E04　竞店管理页：只读整页抓取

- **命令 · 编号**：`compass track-competitor`、`competitor-feature`（只读整页抓取）· CP-14
- **级别 · 驱动 · 对象**：R0 · 不需要 · 无
- **页面与窗口**：`/shop/personal/race-shop-management`（从未被工具打开过；页面上应有竞争对比功能的开关，或「当前功能已关闭，可手动开启」/「暂未解锁」屏）。无点击，不需要驱动。窗口 A 加 `--all-types --with-values`：`--block-writes --arm-after 30 --seconds 60 --all-types --with-values`（`--all-types` 为了记下页面加载的脚本地址，`--with-values` 为了看名单应答；带值的文件要等能读 `raw` 的读取器才读得了（W0-1 的最小版不读 `raw`，第七节），在那之前先做不带 `--with-values` 的版本，只记名字与脚本地址）。若落到登录页或退出码 77：停，不重试，先 `dy doctor`，并把这一页加进 `LOGOUT_PAGES` 的讨论。之后：从记录取页面 chunk 地址，按包库办法取回公共脚本，读调用点；记录只经脱敏的结构工具读。
- **得到什么**：竞店管理页的只读整页抓取。这一页从没被工具打开过，它的前端代码也不在本地包库里。得到：(1) 第一次看它加载时发什么请求、会不会落到登录页或登出（`LOGOUT_PAGES` 里没有罗盘页，这一页没有证据）；(2) 页面加载的脚本文件地址：取回公共静态脚本（不含账号数据）补进包库，之后在代码里读「追加竞店 / 批量添加 / 修改追踪任务状态 / 取消追踪」的调用点与请求体，这是 `track-competitor` 缺的取消请求（它现在 `restorable:false`，复原为空）和读回行结构的来源，也会给 `competitor-feature` 的页头开关与「暂未解锁」屏一个实际样子；(3) 页面的名单读：若账号已有竞对，得到第一份非空行（现有两张名单的抓包都是空的，行结构只来自页面代码）；(4) `threshold_info` 这类从没抓过的读。不产生写请求。结果只给后面的开发交出新的 B 级候选，不改变现有七条命令的请求等级，除非代码里恰好读到它们的调用点。预期页面加载的 GET：外壳加这一页自己的读，预期有 `shop_status`、`competitor_list_v2`、`competitive_product_list`、`permission_detail` 一类（这一页从没抓过，其余未知，可能含从没见过的 `threshold_info`）；`--all-types` 另记页面加载的脚本文件地址。武装之后只应有埋点类非 GET。没有写。工具自己的请求：0。
- **级别理由与漏出时**：R0（R0-点：第一次打开从没开过的页面，要你明说接受未知的登出风险）：只读整页，没有点击。但这是从没打开过的页：它加载时发什么未知，武装前（前 30 秒）的请求不受保护，与操作者自己打开这页一样；罗盘的 37 页 2026-09-28 都没有登出过，这一页没有证据。漏出时不适用（没有点击）；若 `escaped` 或 `beforeArming` 里有 `compass_api` 下的写路径，用 `compass competitors` 核对名单与配额前后有没有变。
- **前置**：CP-E01 已做（武装运行在真实平台上看过一次）；CP-E02 的 `compass competitors` 已读（知道开关与名单现状）；`--out` 在仓库外；不点任何控件，尤其不点页头的竞争对比开关。
- **拦不到 · 未知**：未见过的页面，加载时可能发 POST 读，武装之后这类请求会失败，页面可能因此显示错误，不影响结论；`--with-values` 与 `--all-types` 的文件含竞对店铺信息与脚本地址，放仓库外；这一页的 chunk 取回是向平台静态资源发的请求，不是账号接口。
- **排位**：R0，对竞争两条命令价值最大：补上页面代码之后才知道取消追踪的请求（`track-competitor` 的复原）和竞争对比页的真实流程；必须在任何 R2 之前做。放在 CP-E03 之后，是因为它是未见过的页面，先让武装与驱动在已知页面上各跑过一次。

#### CP-E05　成交下降异常设置：第一份罗盘写请求

- **命令 · 编号**：`compass product-thresholds-set` · CP-06
- **级别 · 驱动 · 对象**：R1 · 不需要 · 无（店铺自己的设置；点确定写原值）
- **页面与窗口**：`/shop/commodity/product-list`（成交下降异常设置对话框；CP-E03 已确认入口与「确定」在无改动时可用）。窗口 B：`--block /common/set_abnormal_threshold --block-writes --arm-after 20 --seconds 80`（路径网从第一秒起按路径拦，整页网在 `[ARMED]` 之后再拦所有非 GET）。人做：等 `[ARMED]` 那一行且没有 `[UNCOVERED]`（WebSocket 除外），打开「成交下降异常设置」，什么都不改，点「确定」一次，等 10 秒，不再点；页面若提示错误也不要再点。驱动做：`waitFor` 表格行 → `click` 对话框入口 → `waitFor` text=<对话框标题，按 CP-E03 的 survey> `within` {dialog:true} → `click`「确定」`within` {dialog:true} → `waitIdle` quietMs 2000。「流量下降异常设置」另跑一次同样的流程（页面代码里两半的次序相反）。后备：若「确定」在无改动时不可用（CP-E03 的 `survey` 会说），才改成输入一个与存储值不同的百分数；那就不再是无改动，漏出的后果是真的改了阈值，按「带改动的 R1」重新约定。运行后：`dy compass product-thresholds` 与 CP-E02 的读数逐项比；看 `blockedRaw`、`blockWrites.escaped` / `notFailed` / `uncovered`、`notBlocked`。
- **得到什么**：第一份罗盘写请求的线上形状（对页面自己的请求，B 升 A）：方法与路径（`set_abnormal_threshold`）；JSON 体是不是 `{data:{六个字段}}`、键序、取值类型（数字还是文本，两个标志是布尔）；Content-Type 的确切值（命令发 `application/json`，是读 axios 默认值推出的，有没有 `;charset=UTF-8` 没见过）；请求头名字（`x-e2e-platform`、`Agw-Js-Conv`、`x-secsdk-csrf-token` 等；凭据类头的值被丢，名字留）；查询串里页面加的东西（`a_bogus` / `verifyFp` / `fp` 的名字，以及 `_lid` 在查询串还是请求体里：代码只说「加 `_lid`」，没说在哪）；点「确定」时页面有没有先发别的请求。它和其余罗盘写共用页面的请求层，所以 Content-Type、`_lid` 位置、防伪头这几项对另外六条是强提示，但请求头集合是逐端点的（代码和读的抓包都是这样），不能当作别的端点的证据。读不到：应答（被拦下就没有；页面本来就不读它）、平台是否保留两位小数、默认态下旁边存的数字怎么处理、确定之后列表多快变化，这些要第一次真实执行。预期写：POST `/compass_api/shop/product_card/common/set_abnormal_threshold`，体 `{data:{abnormal_threshold_1d, abnormal_threshold_7d, use_customize, abnormal_threshold_product_show_1d, abnormal_threshold_product_show_7d, use_customize_product_show}}`，值应等于 CP-E02 读到的原值；被路径网与整页网双重拦下并让它失败（`blockedRaw` 里 `answered:true`）。页面可能因失败提示错误并重读 `get_abnormal_threshold` / `product_list`（GET，放行）。工具自己的请求：0（运行前后各一次 `compass product-thresholds` 读）。对照办法见本模块备注 16。
- **级别理由与漏出时**：R1：漏出时写出的是载入的原值（无改动），实际后果近乎零；唯一不确定是页面在「默认」态下发的数字是否真是存储值（代码：页面状态由 `get_abnormal_threshold` 载入，B 级）。即使不同，也只是显示偏好（哪些商品被标成「异常下降」），可由 `product-thresholds-set` 写回。对象是店铺自己的设置，不是工具新建的（罗盘里没有这类对象）。前提是 CP-E01 / E03 已经让武装在真实平台上干净地跑过。漏出时：先用 `dy compass product-thresholds` 与 CP-E02 的读数逐项比较六个字段，一致就什么都没变。不一致：用 `dy compass product-thresholds-set` 带 CP-E02 读到的原态与 `--from <现态>` 写回（原为 custom 的精确复原；原为 default 的只复原到「推荐」，旁边存的数字是这次写入的，结果里的 `wayBackExact` 给两次写）。复原本身是一次真实写入，运行前要写进约定（对象、旧值＝CP-E02 的读数）。
- **前置**：CP-E02（六个字段基线，身份核对 MATCH）；CP-E03（对话框结构、「确定」可用性）；CP-E01 / E03 显示这一页 `uncovered` 为空或只有 WebSocket；操作者约定「这一次点确定不改值」；运行期间操作者不在别的标签页里动阈值；没有工具新建对象。
- **拦不到 · 未知**：用于对照的 Content-Type / 请求头只来自这一个端点；capture 不核对会话是谁，所以前后两次读都要带 `DY_EXPECT_SHOP_ID`；「确定」点下后页面可能显示错误并保持对话框打开，窗口结束时 capture 会让页面带着拦截离开去 about:blank 再关标签，不要再手动点。
- **排位**：整个模块里漏出后果最小的写捕获（无改动），却第一次让罗盘写请求的全貌可见（请求层、防伪头、`_lid`）；后面所有罗盘写捕获都借它的结论，所以是罗盘模块的第一个写（全战役的第一个写仍是 QT-E03，判据见第五节 0.5）。

#### CP-E06　指标配置：`modify_index`

- **命令 · 编号**：`compass index-config-set` · CP-01
- **级别 · 驱动 · 对象**：R1 · 不需要 · 无（店铺自己的显示偏好）
- **页面与窗口**：`/shop/commodity/product-list`（指标配置抽屉，场景 `shop_product_list_index_with_ad`）。窗口 B：`--block /config_center/shop/modify_index --block-writes --arm-after 20 --seconds 90`。人做：等 `[ARMED]` 且无 `[UNCOVERED]`，打开「指标配置」，取消勾选一个非固定、已选的指标，点「确定」一次，等 10 秒。驱动做：`click` 指标配置入口 → `waitFor` text=<抽屉标题，按 CP-E03 的 survey> `within` {dialog:true} → `survey` scope {dialog:true}（不带 `reveal`）挑一个 `index_type` 为 0 的已选指标 X（指标名是页面自己的词，由操作者肉眼读后写进脚本的 `text`；`index_type` 用 CP-E02 读到的）→ `click` X 的复选框 `within` 抽屉 → `click`「确定」`within` 抽屉 → `waitIdle` quietMs 2000。后备：取消勾选后低于该场景的最少个数时页面在客户端就拦下、不会发请求：改成「多勾选一个未选指标」（受最多个数限制）。驱动没有拖拽步骤，所以不用改顺序；人可以拖，没必要。运行前后各读一次 `dy compass index-config --scene shop_product_list_index_with_ad` 比 `selectedCodes` 与 `isDefault`。
- **得到什么**：`modify_index` 的线上形状：路径里的 scope 是不是 shop、体 `{scene_identity, index_selected_list}` 的键序与代码顺序（顺序即状态）、是否只带 `Agw-Js-Conv` 而没有 `x-e2e-platform`（命令按「裸 `createRequest`」发 conv，这是读代码的推断，读的抓包里 12 份带 `x-e2e-platform`、22 份都带 `Agw-Js-Conv`）、Content-Type、`scene_identity` 的值是不是 `shop_product_list_index_with_ad`；页面只在列表变了才发（代码 complete，B 级），本捕获用「改了才发」印证它，无改动不发由 CP-E03 的「取消」与这里合起来说明。读不到：每个场景的最少 / 最多个数（页面在客户端挡，应答里没有；由人读抽屉提示）、`is_default` 翻转与能否翻回、平台是否接受页面构造不出的选择。预期写：POST `/compass_api/config_center/shop/modify_index`，体 `{scene_identity:'shop_product_list_index_with_ad', index_selected_list:[指标码…]}`（比读到的少一个）；被路径网与整页网拦下并失败。页面可能重读 `index_config`（GET，放行）。工具自己的请求：0（前后各一次读）。
- **级别理由与漏出时**：R1：漏出时该页面少显示一个指标；写回旧列表可复原（命令声明可逆，B 级，没真实跑过）。`is_default` 可能被平台翻成 false，是否能翻回未知，它只是显示标志。对象是店铺自己的显示偏好，不对外可见、不改数据、不扣额度，但不是工具新建的对象。漏出时：`dy compass index-config --scene shop_product_list_index_with_ad` 与 CP-E02 的 `selectedCodes` 比；不同则 `dy compass index-config-set --scene shop_product_list_index_with_ad --indexes <CP-E02 的旧列表> --from <现列表> --execute`（同样是真实写入，运行前约定）。`isDefault` 若停在 false，如实记下，不声称已完全复原。
- **前置**：CP-E02 的 `selectedCodes` 与 `isDefault` 基线；CP-E03 的抽屉结构与最少 / 最多提示；CP-E05 已把武装在真实平台上跑干净（至少 `[BLOCKED]`、`escaped` 空）；身份核对 MATCH；操作者点名可以暂时少显示的那个指标。
- **拦不到 · 未知**：抽屉是所有页面共用的组件，这里只证明商品列表这一个场景的请求，别的场景的 `scene_identity` 与（可能不同的）请求头不能由它推出；抽屉里拖拽驱动做不了；capture 不核对会话是谁。
- **排位**：第二个写捕获：漏出后果同样小而可逆，检验的是另一个端点（只带 `Agw-Js-Conv` 的那个）和「只在变化时才发」的页面规则。若 CP-E05 已证明武装可靠，可与 CP-E08 合并成同一页一个窗口，省一次页面加载；合并后任何一项漏出都要分别复原。

#### CP-E07　首页定制：`modify_module_list`

- **命令 · 编号**：`compass homepage-modules-set` · CP-01
- **级别 · 驱动 · 对象**：R1 · 不需要 · 无（店铺自己的显示偏好）
- **页面与窗口**：`/shop`（首页；自定义模块 › 定制首页对话框）。两次运行，先便宜后改动。窗口 B：`--block /homepage/modify_module_list --block-writes --arm-after 20 --seconds 90`。运行 0（R0，首次进首页）：脚本只到「取消」：`waitFor` 首页 → `click`「自定义模块」→ `click`「定制首页」→ `waitFor` text=<对话框标题，按 survey> `within` {dialog:true} → `survey` scope {dialog:true}（不带 `reveal`）→ `click`「取消」。运行 A：同样打开对话框，什么都不改，`click`「确定」`within` 对话框，`waitIdle` quietMs 2000；若 `blockedRaw` 里有 `modify_module_list`，到此为止（漏出也只写原值）。运行 B（仅当 A 没有发请求）：打开对话框，取消勾选读里唯一一个非 FIXED 的模块（`dy compass homepage-modules` 的 `type` 为 0 的那个），再点「确定」。人做同理。运行前后各读 `dy compass homepage-modules` 比 `selectedCodes` 与 `isDefault`。
- **得到什么**：`modify_module_list` 的线上形状：体 `{scene_identity, index_selected_list}`、页面真正发的场景值（命令默认 `pc_homepage_card_v3`；v4 只在页面代码里、跟页面的实验开关走，本账号现在只有一份读抓包说它用 v3）、两个应用头是否都带、Content-Type；对话框「无改动点确定」页面发不发（代码里没有差异判断的说明，抽屉有）；对话框是否允许去掉被读标为 FIXED 的模块（命令比对话框更严）。读不到：应答、平台是否接受缺固定模块的列表、`is_default` 变化、v4（除非页面开关是开的）。预期：A：一个写 POST `/compass_api/shop/common/homepage/modify_module_list`，体 `{scene_identity:'pc_homepage_card_v3', index_selected_list:[原模块码…]}`（值等于读到的原值）；B：同一个写，列表比原值少一个；都被拦下失败。页面可能重读 `module_list`（GET，放行）。工具自己的请求：0（前后各一次读）。
- **级别理由与漏出时**：R1：A 漏出时写原值（无改动）；B 漏出时首页少显示一个模块，可由命令写回；首页是操作者每天看的页面，所以先 A。显示偏好，不对外可见；对象不是工具新建的；`is_default` 可能被翻成 false 且能否翻回未知。漏出时：`dy compass homepage-modules` 与 CP-E02 的 `selectedCodes` 比；不同则 `dy compass homepage-modules-set --indexes <旧列表> --from <现列表> --execute`（真实写入，运行前约定）。`isDefault` 停在 false 时如实记下。
- **前置**：CP-E02 的首页模块基线；运行 0 先做过（首页的对话框结构）；CP-E05 已把武装在真实平台上跑干净；身份核对 MATCH；操作者点名可以暂时少显示的模块。
- **拦不到 · 未知**：首页是外壳请求最多的页面，埋点与配置类非 GET 最多，武装后 `beforeArming` / `blockedRaw` 会很长，要逐个看；对话框的拖拽排序驱动做不了；对话框里「最后一个看商品模块」有页面自己的锁，脚本不要去碰；capture 不核对会话是谁。
- **排位**：首页是操作者每天看的页面，所以排在 CP-E05 / E06 之后；先 A（原值）后 B（改一个模块），把可能写出去的东西压到最小。

#### CP-E08　关注商品：`add_focus_product` 与按 ID 搜索

- **命令 · 编号**：`compass follow-product` · CP-06
- **级别 · 驱动 · 对象**：R1 · 不需要 · 你点名商品「DY验收商品A」
- **页面与窗口**：`/shop/commodity/product-list`（商品表格；约定商品要能被搜索框搜到）。窗口 B：`--block /common/add_focus_product --block-writes --arm-after 20 --seconds 90`。人做：等 `[ARMED]` 且无 `[UNCOVERED]`，在搜索框输入约定商品 ID 回车（这是 GET），确认只剩一行，点该行关注星一次，等 10 秒。驱动做：`waitFor` 表格行 → `type` label「可搜索商品名称/ID」（占位符，以 `survey` 为准）value <约定 ID> `clear:true` → `press` Enter → `waitIdle` quietMs 1500 → `count` 表格行 `expect` 1 → `click` 关注星（选择器来自 CP-E01 / E03 的 `survey`）限定 `row` containing <约定 ID>，行里没有 ID 文字时用 `nth` 0（上一步已确认只有一行）→ `waitIdle` quietMs 2000。运行前后各用 `dy compass follow-product --id <ID>`（预览）读 `is_tracked_value`。
- **得到什么**：`add_focus_product` 的线上形状：体 `{product_id:'<文本>'}`（19 位 ID 是文本还是数字：`Agw-Js-Conv: str` 就是为了让网关把 64 位整数答成字符串）、两个应用头、Content-Type、`_lid`；点星前页面是否另有请求；以及读回要用的那一半：页面自己按 ID 搜索发的 `product_list` 里 `key_word` 是不是 ID、是不是只回这一个商品（命令的预读与读回依赖它，至今只来自页面代码的占位符），行里星标控件的定位方式。读不到：成功应答 `{data:{success,msg}}`、对已关注 / 非本店商品 / 数量上限的回答、`is_tracked_value` 取 `'1'` 的形状（被拦下，行不会变；要 CP-E09 的前提或第一次真实执行）。预期一个读加一个写：GET `product_list`（`key_word`＝约定 ID；放行）；POST `/compass_api/shop/product_card/common/add_focus_product`，体 `{product_id:'<ID 文本>'}`，被路径网与整页网拦下失败。失败后页面可能重读 `product_list`（GET，放行）。工具自己的请求：0（前后各一次预览读）。
- **级别理由与漏出时**：R1：漏出时一件商品被打上关注星；`unfollow-product` 是反方向（B 级、从未执行过）；不动价格、库存、上架；平台是否限制关注数量未知。对象是店铺自己的商品，不是工具新建的；名称含「测试」的商品最好，没有就由操作者按 ID 点名，罗盘里没有工具能新建商品。漏出时：`dy compass follow-product --id <ID>`（预览）看 `current`：若已是 followed，`dy compass unfollow-product --id <ID> --from followed --execute` 复原（真实写入，运行前约定）。复原后再预览一次确认 not-followed。
- **前置**：CP-E02 的预览显示该商品 `located` 为真、`current` 为 not-followed；驱动版需要 CP-E01 / E03 的选择器；书面约定：对象（「DY验收商品A」的 ID）、允许的变化（无；漏出时只允许多一颗关注星）、复原；CP-E05 已把武装在真实平台上跑干净。
- **拦不到 · 未知**：搜索框输入是 GET，武装后放行，但页面可能同时发 POST 读（未见过）；点星前后页面会 loading，若星标点了没反应不要连点（每点一次都是一次写尝试，虽然被拦）；关注星是图标控件，驱动可能找不到，找不到就改人手；商品行是否带 ID 文字未知。
- **排位**：比设置类多一层不确定（真实商品、按 ID 搜索是否可行、星标能否定位），但漏出后果仍是一次可逆的星标；它同时给出读回所依赖的搜索请求，这是关注类两条命令共同缺的证据。

#### CP-E09　取消关注（条件项）

- **命令 · 编号**：`compass unfollow-product` · CP-06
- **级别 · 驱动 · 对象**：R1（条件项）· 不需要 · 一个已关注的商品
- **页面与窗口**：`/shop/commodity/product-list`（已关注的商品行）。前提二选一。(a) CP-E01 / E02 的读里已有操作者原来就关注的商品（tracked 非空）：漏出就等于取消了他的关注，要用 `follow-product` 复原；(b) 在 CP-E08 之后，经单独书面约定的第一次真实 `follow-product --execute`（不属于本计划的捕获，是一次真实写入，读回为 followed，同时给出成功应答的形状）把约定商品变成已关注。然后：窗口 B：`--block /common/delete_focus_product --block-writes --arm-after 20 --seconds 90`；脚本 / 人手同 CP-E08（搜索该 ID，确认一行，点已关注的星一次）。运行后用 `follow-product` 预览确认仍是 followed。
- **得到什么**：确认星标在已关注行上发的是 `delete_focus_product` 而不是 add（代码：`1===Number(is_tracked_value)` 的分支）、体与头是否与 follow 的相同（代码里是同一个处理函数）；已关注行在页面读里的 `is_tracked_value` 形状（那是页面的读，不在被拦的请求里）。读不到：成功应答、对未关注商品的回答。条件项：只有手里有一个已关注的商品才抓得到。预期：POST `/compass_api/shop/product_card/common/delete_focus_product`，体 `{product_id:'<同一个 ID 文本>'}`，应与 follow 的体相同；被路径网与整页网拦下。GET `product_list` 放行。工具自己的请求：0（前后各一次预览读）。
- **级别理由与漏出时**：R1：漏出时取消一次关注，可由 `follow-product` 复原（B 级、从未执行过）；不动价格、库存、上架。选 (a) 时对象是操作者原有的关注，选 (b) 时是约定商品；两种都不是工具新建的对象。漏出时：`dy compass follow-product --id <ID> --from not-followed --execute`（真实写入，运行前约定）；复原后预览确认 followed。
- **前置**：一个已关注的商品（见上 (a) / (b)）；CP-E08 已做；CP-E05 已把武装在真实平台上跑干净；书面约定对象与复原。
- **拦不到 · 未知**：点星在已关注行上是取消，在未关注行上是关注，选错行就是另一个请求（所以先搜索、确认一行、预览确认 followed 再点）；(a) 的商品是操作者自己的关注，不要连点。
- **排位**：条件项，放在 CP-E08 之后：要么用已有的关注，要么用经单独约定的第一次真实关注；它补的是「取消」这个方向的请求形状，是 `unfollow-product` 唯一缺的线上证据。

#### CP-E10　加入竞店追踪

- **命令 · 编号**：`compass track-competitor`（店铺）· CP-14
- **级别 · 驱动 · 对象**：R2 · 不需要 · 别人的店铺（按 ID 约定）
- **页面与窗口**：`/shop/chance/rank-shop`（店铺榜；要有 `is_addible` 为真、「加入追踪」可用的一行）。窗口 B：`--block /competition/set_competition_item_status --block-writes --arm-after 25 --seconds 90`。人做：等 `[ARMED]` 且无 `[UNCOVERED]`，在约定的那一行点「加入追踪」一次，等 10 秒，不再点。驱动做：`waitFor` 榜单行 → `survey`（看可用的「加入追踪」个数）→ `click`「加入追踪」限定 `row` containing <约定店铺在榜上显示的名称，由操作者给，不写进仓库> → `waitIdle` quietMs 2000。运行前后各 `dy compass competitors`（四个 GET）核对 `selected_shop` 与 `permission_detail` 的修改计数。替代办法：操作者本来就要追踪这家店时，用被动 capture（不带拦截，带 `--with-values`）记下他自己的那一次点击，请求与应答一并留下，不需要为了抓包而多做一次。
- **得到什么**：`set_competition_item_status`（店铺）的线上形状：体 `{competition_type:1, target_id:'<文本>', status:1}` 的键序与类型、`target_id` 取的是店铺榜行里哪个 ID（代码说 `shop.shop_id`）、两个应用头、Content-Type、点击前后页面还读什么（`permission_detail`？）；`rank-shop --raw` 里 `extra.is_addible` 与按钮是否可用对不对得上。读不到：成功应答（页面只看 `data` 是否为真）、加入是否消耗名额 / 修改计数（`permission_detail` 的 `*_modify_cnt` 含义未验证）、对自己的店 / 已加入 / 名额满的回答、失效目标能否被它复活、竞对列表的非空行结构（被拦下时名单不变；第一份非空行要真实写，或 CP-E04 里账号本来就有竞对）。预期写：POST `/compass_api/shop/common/competition/set_competition_item_status`，体 `{competition_type:1, target_id:'<店铺 ID 文本>', status:1}`，被路径网与整页网拦下失败。页面 `.catch` 吞掉失败，不会再读名单；GET 读放行。工具自己的请求：0（前后各一次 `competitors` 读，四个 GET）。
- **级别理由与漏出时**：R2：漏出时把别人的店铺加进本店追踪名单：占一个名额，可能消耗 `permission_detail` 的修改计数（含义未验证）；工具没有取消请求（命令 `restorable:false`），只能在竞店管理页手工移除，而那个取消请求现在也不知道（CP-E04 要先看）。不可逆或有代价，所以是 R2；若 CP-E04 / CP-E02 显示修改计数是按次配额，升为 R3 并停下。目标是别人的店铺，名称不可能带「测试」，只能按 ID 约定。漏出时：没有工具内的复原。`dy compass competitors`（四个 GET）核对 `selected_shop` 里是否多了该 ID、`permission_detail` 的修改计数前后变化；多了就由操作者在竞店管理页手工移除（页面上的移除 / 取消，请求未知）。把「漏出时的手工移除」与「愿意消耗几次配额」在运行前写进约定，按真实写入对待。
- **前置**：(1) CP-E02 的 `compass competitors`：竞店功能开着（`curShopStatus` 为 On）且 `thresholdResult` 为真，否则页面可能在本地就拒绝（「请先开启竞店功能」「暂未解锁」），捕获不到任何东西；不要为了让它能抓而去开开关（那是 R3，见不抓表）。(2) CP-E04 已做，取消追踪的路径已知或已接受为未知。(3) 至少一次 R1 拦截（CP-E05 至 E08 任一）已在真实平台被确认：`[BLOCKED]`、`escaped` 空、读回无变化。(4) 书面约定：目标店铺 ID（用 `rank-shop --raw` 取，`is_addible` 为真，不是本店）、愿意消耗的配额次数、漏出时的手工移除。(5) 身份核对 MATCH。(6) `/shop/chance/rank-shop` 上先做过一次空闲武装窗口（窗口 A：`--block-writes --arm-after 25 --seconds 60`，不点）并读过它的 `[UNCOVERED]`（第三节：R2 之前同一类页面要先有一次干净的武装窗口，榜单页不在 CP-E01 至 E09 的页面里）。
- **拦不到 · 未知**：另有 5 个页面经商机中心 SDK 的 `appendTrace` 动作转发这个请求，`status` 取自 SDK 载荷（只见过 1）；店铺榜页用的是直接按钮（代码），但是否会走 SDK 路径未验证，这正是要看的；商机中心 SDK 在主文档还是 iframe 里未知；`rank-shop` 的记录含别人的店铺信息与本店 ID（`--out` 放仓库外，只报形状）。
- **排位**：R2，排在全部 R1 之后：先用可逆的写证明武装在真实平台上可靠，再用不可逆的。它是 `track-competitor` 唯一的线上请求证据来源，但被动记录操作者自己的点击更便宜，也能看到应答；这一项只在操作者不打算自己追踪时才值得做。

#### CP-E11　加入竞品（可选）

- **命令 · 编号**：`compass track-competitor`（商品）· CP-14
- **级别 · 驱动 · 对象**：R2 · 不需要 · 别人的商品（按 ID 约定）
- **页面与窗口**：`/shop/chance/rank-product`（商品榜；要有 `is_addible` 为真、「加入竞对」可用的一行）。同 CP-E10，换页面：窗口 B：`--block /competition/set_competition_item_status --block-writes --arm-after 25 --seconds 90`；点「加入竞对」；运行前后 `dy compass competitors --part products` 与 `--part permission` 核对。目标用 `rank-product --raw` 取。
- **得到什么**：商品竞对（`competition_type` 2）的线上形状：体 `{competition_type:2, target_id:'<商品 ID 文本>', status:1}`，`target_id` 取行里哪个 ID，与店铺那条是否同一个请求层（代码说是同一个绑定、不同 chunk）。可选：CP-E10 若没有出现意外，这一条几乎不增加知识，只在要真实写竞品之前、或 CP-E10 看到意外时才做。读不到的同 CP-E10。预期写：POST `/compass_api/shop/common/competition/set_competition_item_status`，体 `{competition_type:2, target_id:'<商品 ID 文本>', status:1}`，被拦下失败。GET 读放行。工具自己的请求：0（前后各一次读）。
- **级别理由与漏出时**：R2：同 CP-E10：漏出时把别人的商品加进竞品名单，占名额、可能消耗修改计数，工具没有取消请求。漏出时：同 CP-E10：没有工具内的复原，由操作者在竞店管理页（竞品页签）手工移除；前后各读一次竞品名单与 `permission_detail`。
- **前置**：CP-E10 已做且无意外；其余同 CP-E10（含它的 (6)，在 `/shop/chance/rank-product` 上也先做一次空闲武装窗口）；书面约定目标商品 ID 与配额。
- **拦不到 · 未知**：商品榜与店铺榜的按钮在不同 chunk，商品榜部分页面经 SDK 转发；记录含别家商品信息，放仓库外。
- **排位**：可选，最后做：知识增量小、风险同 CP-E10；只在 CP-E10 出现意外或要真实写竞品之前做。

#### 罗盘：不抓

| 项 | 为什么不抓 |
|---|---|
| `compass competitor-feature`：竞争对比功能开关的写请求（POST `modify_shop_status`，打开 `{shop_status:1}`、关闭 `{shop_status:2}`），包括竞店管理页与各竞争页上的「立即开启」按钮和页头开关；任何抓包里都不得点「关闭」或确认「请确认」对话框 | R3。(1) 漏出的后果对外可见且工具拿不回来：页面原话「开启后其他商家可添加本店铺 / 本店商品 / 自营账号 / 自营直播间」，关闭又要过确认框并「7 天内无法重新开启」，打开是否也会起锁定期没人知道，所以「漏出再关掉」不是复原，是换一个有锁定期的状态。(2) 能抓到「打开」只有一个前提：开关现在是关的；这个状态在已有文档里没有记录（39 份读抓包的应答相同，但文档没写值，原始抓包不读），而这个前提恰好是漏出会改掉的那个状态；开着时命令答 `NO_CHANGE_NEEDED`、没有东西可抓。(3) 抓它只得到请求形状：Content-Type、`_lid` 位置、防伪头由 CP-E05 对同一请求层给出强提示，体 `{shop_status:1}`（数字）可由命令预览对照页面代码，缺的只是这个端点逐端点的请求头集合（命令按「裸 `createRequest`」不带 `x-e2e-platform`，这是推断），价值小于风险。零额外风险的办法：店主自己本来就要开启时，用被动 capture（不带拦截，带 `--with-values`）记下店主自己的那一次点击，请求与应答一并留下；或者等店主书面决定后由 `competitor-feature --to on --execute` 真实执行，命令自己的记录就是 A 级。在那之前它保持 B 级，③ ④ 为「否」。先用 `dy compass competitors --part feature`（一个 GET）读开关现状；状态未知时不做其中任何一步 |

#### 罗盘：模块备注

1. **登出与未见页面**：罗盘没有已知的开页即登出页（`LOGOUT_PAGES` 里只有抖店「订单报备」）；2026-09-28 开过的 37 页没有登出。从没被工具打开过的两页 `/shop/personal/race-shop-management`、`/shop/crowd-management` 的加载行为是未知的，先用 R0（CP-E04）看；落到登录页或退出码 77 就停，不重试，先 `dy doctor`。
2. **证据现状**：罗盘写请求线上 0 个，业务写 0；写命令 ③ ④ 都是「否」。千川的线上事实不转移给罗盘（接口族、请求层、请求头约定都不同）。
3. **被拦下的写只留下请求，不留应答**：成功应答的形状、平台原话、配额消耗、列表滞后、`is_default` 翻转与能否翻回、每个场景的最少 / 最多个数、关注数量上限、平台对已关注 / 已追踪 / 名额满的回答，这些靠拦截抓包永远得不到，要命令自己的第一次真实执行（命令自己的请求记录是 A 级，写后独立读回）。拦截抓包只把「页面发的请求」从 B 升到 A，不把任何命令的效果升级；也不能证明平台是否强制 `a_bogus` / `verifyFp` / 防伪头（页面传输总是让 SDK 补上它们）。
4. **拦截的置信阶梯**：整页网至今只在本地页面的无头 Chrome 154（http、回环）上做过端到端，没有在真实平台、有头 Chrome-Debug、https / HTTP/2 上跑过；它不是零写入保证。所以：第一次在罗盘上的武装运行是 R0 观察（CP-E01；别的模块可能已经先做了第一次，这里不知道）；R1 之前先有一次干净的武装运行；R2 之前先有一次 R1 拦截被确认（`[BLOCKED]`、`escaped` 空、读回无变化）。罗盘页面全部以「`--block <写路径>` 加 `--block-writes`」运行：前者从第一秒起按路径拦，后者在 `[ARMED]` 之后拦这个标签页的全部非 GET。
5. **拦不到或不保证的东西**（卡片里写作「见第二节」）：(a) 武装之前（`beforeArming`）与窗口之后（`afterWindow`）的请求；(b) 操作者自己在别的标签页 / 窗口里的操作、它打开的窗口；(c) 共享 worker / service worker（罗盘页面有没有未知），只点名不拦；(d) 别站 iframe 自动附着，窗口里被移除的框架最后发的请求可能漏；(e) WebSocket 消息（外壳大概率有 Frontier 通道，`getFrontierAccessInfo` 每页都读，未验证），只计数、不拦，会让 `complete` 变成 false；(f) 超大请求体；(g) 用 GET 做的写；(h) 失败的保存在窗口结束后被页面重发（`--url` 运行会先让页面带着拦截离开去 about:blank 再关标签）；(i) 它从没在真实平台上跑过；(j) 它不核对会话是谁（`--expect-*` 不适用 capture）。
6. **中止与判读规则**：`[ARMED]` 之后若列出 `[UNCOVERED]` 项（WebSocket 除外），在点任何东西之前 Ctrl-C。运行后逐项看：`blockedRaw` 里该写路径 `answered:true`；`blockWrites.escaped`、`notFailed` 为空；`uncovered` 里除 WebSocket 外为空；`complete` 只因 WebSocket 为 false 可以接受；`notBlocked` / `beforeArming` 逐个看（多数是读或埋点）。任何一项不满足，一律当作「可能已写」：用该对象的读命令读回，对照 CP-E02 的基线，必要时按复原办法处理；退出码 0 不等于没有东西离开浏览器。页面显示错误时不要再点第二次。
7. **整页网之后的 POST 读**：武装之后这个标签页所有非 GET 都会失败，包括埋点、SDK 与 POST 形式的读。本模块选的页面（商品列表、首页、店铺榜、商品榜）2026-09-28 的抓包里页面加载只有 GET；但罗盘别的页面有 POST 读（物流 `/shopuser/support/*`、商机 `business_chance_center/*`、名字像悬停卡片的 `unified_metric_hover/mget` 等，未验证），驱动脚本不要用 `hover`，也不要在这些页面做写捕获。首页的 `select_sso` 等配置类 POST 是否在窗口内周期性重发未知；若武装运行后会话被判失效（77），先怀疑这一点。
8. **身份**：capture 不核对会话是谁。每次写捕获前后的读命令都带 `DY_EXPECT_SHOP_ID`（值取自仓库外有出处的身份基线文件，不进终端、日志、文档），这是唯一的身份核对；罗盘的 `MATCH` 此前没在线上跑过，CP-E02 会是第一次。
9. **没有工具能新建的对象**：见本模块的「现状」。计划里只用代号（「DY验收商品A」），真实 ID 由操作者运行前说出，不写进任何文档。
10. **驱动的限制（对本模块）**：从没在真站点上运行过；只动主文档（罗盘是微前端，表格与对话框是否在框架里未知，CP-E01 先回答）；没有拖拽步骤，所以指标配置与首页模块只能用勾选 / 取消勾选来制造变化，不能调顺序；原生 select 与颜色框拒绝；隐藏标签页里指针移动要几秒（auto 会模拟焦点）；`survey` 不带 `reveal` 只说页面的通用文字，页面自己的词（店铺名、商品名、指标名）由操作者肉眼读、不入库（`capture --script` 的实现拒绝带 `reveal` 的 survey，见第一节 3）；`capture --script`（分支 `driver-wiring`，已并入 main）没有在任何真实站点上跑过：所有需要点击的项，第一次仍先走第五节 0.3 与 0.4，或用人手版。
11. **页面上不能碰的控件**：商品列表页还有实时播报设置、导出、诊断 / 标题类工具（对应 CP-07、CP-17、CP-06 里的几个入口，请求未知或会创建任务 / 改标题），脚本里只写点名的控件，不点别的；新手引导 / 公告浮层挡住控件时驱动会拒绝，不要为了通过去点浮层之外的东西。
12. **页面状态**：点商品列表的页签（全部 / 关注商品）可能写 localStorage，它在操作者的罗盘标签页之间共享（千川的页签就是这样），所以脚本里凡是切页签的，最后点回原页签。
13. **请求头与请求体细节只有抓包能定论，且逐端点**：命令里 follow / unfollow / track-competitor / product-thresholds-set / homepage-modules-set 带 `x-e2e-platform` 与 `Agw-Js-Conv`，index-config-set 只带 `Agw-Js-Conv`，competitor-feature 两个都不带，全是读代码和读的抓包推断；Content-Type 命令发 `application/json`（读 axios 0.21.4 默认值），`request.mjs` 的默认会加 `;charset=UTF-8`，到底哪个未见过；`_lid` 在查询串还是请求体里未见过；`Agw-Js-Conv` 影响 64 位 ID 以文本还是数字到达，所以 ID 在体里必须是文本。
14. **页面自己的守卫要先满足才有请求可抓**：指标配置抽屉只在列表非空且与载入的不同时才发（无改动点「确定」什么都不发）；首页定制对话框没有这样的说明（CP-E07 先 A 后 B）；阈值对话框没有差异判断的说明，无改动确定应当会发原值（CP-E03 会看「确定」是否可用）。
15. **`competitor-feature` 与 `track-competitor` 之间的耦合**：竞店功能关着时页面会提示「请先开启竞店功能」，加入追踪的按钮可能不可用；不要为了让 CP-E10 能抓而去开开关。
16. **对照与文档落地**：被拦下的请求在 `blockedRaw` 里；命令的预览输出（不带 `--execute`）里有它将发的请求（method、path、query、body；不带头），Content-Type 与请求头由 `src/commands/compass/write-common.mjs` 的 `compassWriteRequest` 决定，比较器要 import 它，不读预览文本。逐项比：路径、体的键序与类型、Content-Type、头名字、查询串。不一致就改命令并补一条用线上形状做夹具的测试（夹具值用编造的值，不用抓包里的真值）；一致就把该命令的「请求证据」从 B 改 A（只限请求，应答与效果仍无证据）并同步 MODULE-MAP 第九、十二节与命令头注释；原始抓包留在证据目录（仓库外），文档里只写脱敏后的形状与判词，竞对店铺 ID、商品 ID 也不写。
17. **被动记录与第一次真实执行**：R2 / R3 项最便宜的证据，是操作者本来就要做的那一次点击：被动 capture（不带拦截，带 `--with-values`）会把请求和应答一起记下，不增加额外的写。第一次真实执行的自然顺序（需要单独书面约定，本计划不授权任何写）：`follow-product` → `unfollow-product` 在一个约定商品上走闭环（可逆、两个方向都已注册、不对外），随后是三个显示偏好（阈值、指标配置、首页），`track-competitor` 与 `competitor-feature` 需要店主各自的书面决定。
18. **请求预算**（估计，不是承诺）：工具自己的读约 9 个加每条带身份核对的命令多 1 个（CP-E02），每个写捕获前后各 1 到 4 个读；页面自发请求（每次打开页面约几十个，含外壳读与埋点）单独记录，不计入工具请求；全部 11 项里预期被拦下的写约 7 到 9 个，如果拦截全部成立，到达平台的业务写为 0。
19. **没有条目覆盖、也没有登记命令等着的证据请求**（罗盘合作包交接第 4 节）：人群管理页、播报设置对话框（打开不点确定，将来可顺带放进 CP-E03）、竞对对比读等。它们对应读命令或没有登记的写功能，留在交接里，不在这里排期。

## 五、第一次真实抓包的协议（run 0）

**run 0 不学任何写请求。** 它只回答：这两个工具在真实平台上按不按设计工作，页面自己的噪声是什么，有没有意外（登录页、登出、墙）。run 0 干净了，才谈第一个写（第 0.5 步）。每个站点的第一个窗口都要走一遍 0.0 至 0.1，站点之间不能互相替代。

**选哪一页**：建议千川的定向包管理页 `/tools/audience-package/package-manage/pkg-manage`（QT-E01 的第一页）。理由：这一页 2026-09-28 的页面抓包与第二批（第 2 次运行的 `--keep-tab`）都加载过，不是新页面；页面上没有对象（第二批结束时定向包 0 个），不碰那 26 条现有计划；千川没有已知的开页即登出页；千川是唯一真实写过的平台，身份基线（店铺 ID 与广告账户号）在第二批里报过 `MATCH`；工具域页面的标签规则（第一个千川标签）已摸清。备选同样是 R0 的空闲窗口：QP-E01（`/uni-prom`）、FX-E01（三页）、BY-E01、CP-E01 的空转版。**这一页有一个名字不像读的页面自发 POST**：`send-self-customer-award`（按名字是领奖励类调用；效果没有数据）。2026-09-28 的抓包里千川的六个工具页——定向包管理、自动规则、起量、图片库、视频库、任务中心——加载时都有它，`/uni-prom` 与创建页没有；页面每次加载都会发，操作者打开这些页也一样，工具之前加载过两次定向包管理页，不是 capture 引起的。它在武装之前发出，会到达平台，所以千川的整条工具路线每个窗口都会再触发一次：QT-E01 的 4 页、QT-E02 的 4 页、QT-E03 至 E08 各 1、QT-E09 的 3 页、QT-E10 的 3 页，共约 20 个窗口；只把 run 0 的第一页换成 `/uni-prom` 只少触发一次。三个办法，由你选（第八节 1）：(1) 接受，与操作者自己打开这些页一样；(2) 每个千川工具页的窗口加 `--block send-self-customer-award`：路径网从第一秒起，把它截下记录、不到平台（代价：这一页的加载噪声清单里少了它，页面可能因它失败而显示得不同，没在真实平台上试过）；(3) 不做千川工具路线（QT），改走 `/uni-prom` 一族（QP；它加载时的非 GET 名字都像读，代价是页面上是那 26 条现有计划，不点、不输，什么也不会动）。我的建议仍是 run 0 用定向包管理页，因为它没有现有计划，也是 QT 各条的第一步；(1) 与 (2) 里建议 (2)，先只用在 run 0 的第一页，读 `blockedRaw` 里它的条数与页面有没有重发，可接受再用到其余页。

### 0.0　开跑前（工具自己的平台请求都是只读：身份的 GET 与窗口前读数的 GET，没有写；run 0 第一个窗口里共不超过 4 个，见第 8 步）

1. 你说「做 run 0 的第一个窗口」（第八节 1 (a)）；白天；你或操作者在电脑前。
2. `git status`、`git log --oneline -n 3`：代码基线与本文件一致，没有别人在改 `src/commands/capture.mjs`。
3. 新建证据目录 `~/Desktop/douyin-engineering-evidence/evidence-campaign-<日期>/`（0700，仓库外）。
4. **别的千川标签页，与读命令用哪个标签页**：`dy doctor --site qianchuan` 只报第一个就绪千川标签页的路径（`page`）与登录状态，不数标签页，也不会说第二批 `--keep-tab` 留下的定向包管理标签页现在在不在、排第几；别的千川标签页由武装时 `[ARMED]` 之前的 `[UNCOVERED] other tab of the site <路径> (target …)` 逐个点名（`--url` 窗口的 `[TAB]` 行不数它们）。所以窗口前请操作者自己数一下千川标签页，并在窗口期间关掉它们（工具不替你关；不关就在覆盖声明里写「`[UNCOVERED] other tab`」）。第 5、6 步和窗口后的读命令要用千川标签页（页面传输借用它，账户取自它网址里的 aavid）：窗口前先用操作者的千川标签页把第 5、6 步做完，读命令都带 `--no-open`（找不到千川标签页就停，不让工具自己在站点根开一个：它会留着，并在窗口里被点名为别的标签页；站点根的网址里有没有 aavid 没有记录）；做完再请操作者关掉千川标签页（第 7 步）；窗口跑完后请操作者重新打开一个千川页面，再做窗口后的读数。**W0-2 构建时的一次失误可能在 Chrome-Debug 里留下了后台标签页**（测试里的一个错误让真实的 `dy session identity` 在默认端点上跑了三次，没有已开标签页的站点会被开一个首页的后台标签页并留着，最多四个，[VALIDATION 第二十六节](VALIDATION.md)第 7 点）：窗口前请操作者数千川标签页时一并看，有不是自己开的就关掉；不然它们会在窗口里被点名为 `[UNCOVERED] … other tab of the site`，`complete` 因此为 false。
5. `dy session identity --site qianchuan --no-open`，期望（`DY_EXPECT_SHOP_ID`、`DY_EXPECT_AAVID`）来自仓库外有出处的身份基线文件、值只放进子进程环境、不进终端与记录。`dy` 本身没有读基线文件的选项（`--identity-from` 只在验收脚本里），所以用 W0-2：`node tools/with-identity.mjs --baseline <基线文件> --site qianchuan -- session identity --site qianchuan --no-open`——它把基线文件里的 `shopId` 与 `aavid` 只放进子进程 `dy` 的环境变量，不进它的 argv、不进终端输出与历史（基线文件沿用第二批 `--identity-from` 的格式：仓库外、0600、数字的 `shopId` 与 `aavid`）。你同意做这个工具（第八节 11，依本轮的任务书），它做完了，取代了原来的一行手工办法；**没有在真实的基线文件上运行过**，第一次用它读真实的基线文件是 run 0 的一部分，等你说「做 run 0 的第一个窗口」。`with-identity` 只用在这一条 `session identity` 上：第 6 步和窗口后的 `audience-packages` 不经它（第 8 步）。要 `MATCH`；`MISMATCH`（79）、77、76 一律停（工具自己的退出码是 64 用法、65 拒绝、70 `dy` 起不来，`dy` 不用这三个）。
6. 记窗口前读数：`dy qianchuan audience-packages --no-open`（期望与第二批结束时一致，0 个；有就记下个数）。
7. 窗口前的读数都做完后，请操作者关掉自己的千川标签页（第 4 步）；填好覆盖声明（第六节）里窗口前的部分。
8. **请求上限**：run 0 第一个窗口里工具自己的平台请求不超过 4 个——身份前后各 1 个 GET，`audience-packages` 前后各 1 个 GET（读到 0 个包时各 1 页；有包就按页数加）；`dy doctor` 不发平台请求。`audience-packages` 不经 `with-identity`：`dy` 的具名命令在环境里有 `DY_EXPECT_*` 时先做一次身份核对 GET，经它的话每条 `audience-packages` 都多 1 个，前后共 6 个，超出这里的 4 个。页面自发请求另记，每个窗口外壳约 25 到 30 个加页面自己的读（第二节 28）。超出就停。
9. **发车前离线演练**：`node --import ./test/hermetic.mjs --test test/capture-*.test.mjs`（离线，不连任何浏览器；通过才发车），并写明 `tools/capture-e2e.mjs` 最近一次整表运行对应的提交号——本文没有这个记录（最近一次是并入 `driver-wiring` 时对并入的树跑的，108 行，结果在 [VALIDATION 第二十四节第 10 点](VALIDATION.md)，那棵树的代码与并入提交只差文档；它在一次性的无头 Chrome 里跑，不碰 9222 与任何站点，整表约半小时），没有就先跑一次再发车。

### 0.1　空闲窗口（run 0 本体）

```
dy capture --site qianchuan --url /tools/audience-package/package-manage/pkg-manage \
  --block-writes --arm-after 20 --seconds 50 \
  --out ~/Desktop/douyin-engineering-evidence/evidence-campaign-<日期>/run0-1-pkg-manage.json
```

选了第五节「选哪一页」的办法 (2)，命令里加 `--block send-self-customer-award`（路径网从第一秒起，它会进 `blockedRaw`，不再进 `beforeArming`）。

- 期间：什么都不做，不跑别的 `dy` 命令；只读 stderr。
- stderr 上应依次出现：`opened … in a background tab; recording … more; NOTHING is intercepted yet: change nothing in the page until a line says "make the change in the page now"`；`[TAB] attached to <路径> (target xxxxxxxx)`（`--url` 窗口里这一行不数别的标签页）；`[UNCOVERED] …`（若有；武装时、`[ARMED]` 之前才出现，别的千川标签页在这里被点名为 `other tab of the site`）；`[ARMED] after 20s, 30s left: …`（说拦什么、不拦什么，以及页面请求是否绕过 service worker）；武装之后每截下一个请求一行 `[BLOCKED] <方法> <路径> — recorded and failed, nothing sent to the platform`；窗口结束后 `N request(s) intercepted …`，以及按情况出现的 `[NOT_BLOCKED]`、`[UNCOVERED] over the whole run`、`[WEBSOCKET]`、`[NOT_COMPLETE]`、`[ESCAPED]`、`[RELEASED]`、`[LEAVING]`。
- 窗口后立刻（操作者先重新打开一个千川页面，第 0.0 第 4 步）：`dy qianchuan audience-packages --no-open`（与窗口前一致）、`dy session identity --site qianchuan --no-open`（`MATCH`，期望同 0.0 第 5 步）。这两条读命令是这个窗口之后能答 76 / 79 的检查，`capture` 本身不会。

**判读**（每一行都要进覆盖声明；退出码 76、79 来自窗口前后的读命令与 `dy session identity`，不来自 `capture`——`capture` 本身只会退 0、1、77，被打断时 130，用法错 2）：

| 看到 | 意思 | 怎么办 |
|---|---|---|
| 读命令或身份检查退出 76（`capture` 不会） | 验证 / 限流墙 | 停止对千川的所有探测，不重试、不换传输 |
| 退出码 77，`[NOT_LOGGED_IN]` 或 `[LOGOUT_CALLED]` | 落在登录页，或页面调了登出 | 停；先 `dy doctor`；重新登录是你的动作；不重试 |
| 身份检查退出 79（`capture` 不会） | 会话不是期望的店铺 | 停 |
| `[UNCOVERED]` 点名 `other tab of the site` | 别的标签页：它们不在拦截里（`--url` 窗口的 `[TAB]` 行不数它们） | 记入声明；决定请操作者关掉后重做，还是接受（之后的写捕获靠读回） |
| `[UNCOVERED]` 点名共享 / service worker、新窗口、他站 iframe | 这类请求既拦不到也看不见 | 记入声明；这个页面上的写捕获不能指望 `complete: true`，只能靠读回；run 0 本身不点任何东西，所以出现这些项不停，但要记入声明；以后在这个页面上的任何写窗口出现同样的项，按第二节 22 停，除非你对该窗口明确同意 |
| 只有 open WebSocket（`[WEBSOCKET]`） | 页面的常开连接 | 记帧数；`complete` 因此为 false；不阻止动手，但写进声明 |
| `[ESCAPED]`（退出 1） | 武装后有非 GET 没被拦 | 停；看名字：页面自己的埋点，还是业务路径；业务路径则停整个战役并读回 |
| `[NOT_SENT]`、顶层 `notSent` 非空 | 浏览器在发出之前拒绝了的非 GET（四个信号都成立：自己的预检失败、它自己失败且没有应答、从没被暂停）；按 Chrome 先预检后发请求的次序，它没有离开浏览器，不是漏出，不改退出码与 `complete` | 记名字与 `why`；`why` 说的只会是「预检被拒 / 失败 / 回了非 2xx / 被本次运行自己拦掉」，别的原因的没发出的请求仍在 `[ESCAPED]`；业务路径出现在这里也要读回确认 |
| `[RELEASED]`、`blockWrites.notFailed` 非空 | 截下了、没能确认让它失败 | 按「可能已写」处理，同上 |
| `[CONNECTION_LOST]`、`[NOT_COMPLETE]` 点名了业务请求 | 窗口没被完整覆盖 | 停 |
| `beforeArming` 的清单 | 武装之前页面自发的非 GET，已到平台。这一页按 2026-09-28 的抓包预期是（名字级）：POST `check_adv_pop_up`、`get-repair-pack-info`、`list-summary`、`batch-get-activity-hit-info`、`send-self-customer-award`，外加每页都有的外壳非 GET（选了办法 (2)，`send-self-customer-award` 不在这里而在 `blockedRaw`）。stderr 的 `[NOT_BLOCKED]` 只列前 6 组，完整清单要读结果文件里 `blockWrites.beforeArming` 的一小段（见下面「读名字清单」） | 逐个归为读 / 埋点 / 不认识；不认识的名字单独记下；`send-self-customer-award` 点名记进清单 |
| `blockedRaw` 的条数与名字 | 武装之后页面自发的非 GET，已被拦 | 逐个归类；以后读 `notBlocked` 时从里面扣除 |

**通过的判据**：退出码 0；没有 `[ESCAPED]`、`[RELEASED]`、`[CONNECTION_LOST]`、`[LOGOUT_CALLED]`；`[ARMED]` 出现；`uncovered` 的内容已记录（可以非空，只要已知并写进声明）；`blockedRaw` 与 `beforeArming` 的条目都已按名字归类；读回对象没变；身份 `MATCH`。**通过不等于拦截可靠**：只说明在这个页面、这一次没有发现问题。

**读名字清单**：stderr 不够用时（`[NOT_BLOCKED]` 只列前 6 组），要读结果文件里 `blockWrites.beforeArming` 与 `blockWrites.uncovered` 这两个字段——它们本来只有名字（方法、主机、路径、个数、`kind`）。用 `node tools/capture-names.mjs <结果文件>`（W0-1 的最小版，第七节）：它印 `blockWrites.beforeArming`、`uncovered`、`escaped`、`afterWindow`、`notBlocked` 的名字与形状、`blockedRaw` 的结构（键名与顺序、值的类型，从不印值）和 `blockWrites` 其余字段的摘要，所以不需要 `cat` 整个文件，也不需要一行 `node -e` 脚本。它的输出最后两行是一行摘要和一句固定的说明：`complete yes` 与空清单不说明没有东西到达平台（第二节 21：只说被拦下的 N 个请求没有到达平台）；它不读 `driver` 块（0.3）。你同意做它（第八节 11，依本轮的任务书），它做完了；**没有读过真实的结果文件**。

### 0.2　其余页面与其余站点

run 0 的全部窗口（都是窗口 A，不点、不输入；每个站点先过 0.0；`--block` 一列只写这个窗口自己要加的路径网）：

| # | 站点与页面 | `--arm-after` / `--seconds` | 武装前会到达平台的非 GET（名字级，2026-09-28 抓包；没抓过的写「未知」） | 路径网 | 级别 |
|---|---|---|---|---|---|
| 1 | 千川：定向包管理 `/tools/audience-package/package-manage/pkg-manage`（0.1） | 20 / 50 | 0.1 判读表里那一行，含 `send-self-customer-award` | 无（或 `send-self-customer-award`，第八节 1） | R0-看 |
| 2–4 | 千川：标签管理、图文库、下载任务（QT-E01 的另三页，从没被工具加载过） | 20 / 50 | 未知（没抓过；千川其他工具页都有 `send-self-customer-award` 一类） | 同 1 | R0-点 |
| 5 | 千川：`/uni-prom`（QP-E01，带账户参数） | 20 / 90 | QP-E01 里列的 10 个加外壳 8 个 | 无 | R0-看 |
| 6–8 | 抖店：`/ffa/g/list`、`/ffa/morder/order/list`、`/ffa/morder/stock-manage/list`（FX-E01） | 30 / 90 | FX-E01 里列的外壳 POST，库存页与订单页另有读性质的 POST | 无 | R0-看 |
| 9 | 百应：`/dashboard/product/promote-manage`（BY-E01） | 20 / 60 | `select_sso`、`btm_mapping`（HEAD 与 POST） | `/pc/api/risk_kol/get_num`（页面自己的只读 GET，用来看路径网对 GET 有没有用） | R0-看 |
| 10 | 罗盘：`/shop/commodity/product-list`（CP-E01 空转版，不带 `--with-values`） | 20 / 60 | 2026-09-28 首页试验的窗口内有 28 个非 GET（埋点、SDK、配置、`select_sso`），这一页没单独数过 | 无 | R0-看 |

- 千川工具页的另外三页（标签管理、图文库、下载任务）：路由从没被工具加载过，每页一个窗口（`--arm-after 20 --seconds 50`），隔几分钟；可能落到登录页（`[NOT_LOGGED_IN]`，退出 77）——停，不重试。这三页是 R0-点：每页单独问你，建议在第 1 个窗口的结果读完之后再问（第八节 1）。
- 千川计划表 `/uni-prom`（QP-E01，`--arm-after 20 --seconds 90`，带账户参数）。
- 抖店三页（FX-E01，`--arm-after 30 --seconds 90`）、百应（BY-E01）、罗盘商品列表（CP-E01 的空转版）：各自先走 0.0（身份核对换成该站点），再各一个窗口。
- 读命令抽样（FX-E03、BY-E02、BY-E03、CP-E02）不是 capture，不需要拦截与驱动，可以和这些窗口交错做；每条读命令遇 76 / 77 / 79 立停。

### 0.3　只看脚本（`capture --script`，驱动已并入 `capture`）

同一个页面，加 `--script`（每个脚本都要 `--block-writes` 与 `--out`、不带 `--keep-tab`；选项名与时序以 `capture --help` 为准），窗口要给脚本留时间：`--block-writes --arm-after 20 --seconds 70`（武装后 50 秒；脚本总时限 40 秒，再加 2 秒尾巴放得进；0.1 的 `--seconds 50` 武装后只剩 30 秒，放不进 40 秒的脚本）。示例脚本，步骤只看（每个脚本都要拦截，窗口照旧武装）；**已用 `node tools/driver-check.mjs <文件> --window-seconds 50` 离线检查过（合法、步骤只看；`--window-seconds` 是武装后剩下的秒数，与 `--seconds 70` 对得上；同一个文件用 `--window-seconds 30` 检查会退出 2），没有在任何页面上运行过**；`count` 的选择器只是占位，页面若不是 `<table>`，这一步按「没找到」处理，不影响前两步：

```json
{
  "version": 1,
  "note": "run 0: only look",
  "steps": [
    { "do": "waitIdle", "quietMs": 1500, "timeoutMs": 15000 },
    { "do": "survey", "max": 120 },
    { "do": "count", "selector": "table tbody tr", "expect": { "min": 0 } }
  ],
  "totalTimeoutMs": 40000
}
```

读结果里的 `driver` 块（`ok`、`stopReason`、`steps[].detail`、`page`、`requests`）。通过：`driver.ok` 为真；没有 `[SCRIPT_NOT_RUN]`；行数、`dialogCount`、`iframes` 已记录。**`tools/capture-names.mjs` 不读 `driver` 块**（最小版只读 `blockWrites`、`blockedRaw`、`notBlocked`；第二节 19 又不许 `cat` 抓包文件），所以现在只有 stderr 上的 `[DRIVER] the script ended: …` 一行（`ok` 与否、步数、停在第几步）和 `[SCRIPT_NOT_RUN]` 可读；行数、`dialogCount`、`iframes` 只在 `driver` 块里，读它们要先有读取器（W0-1 的其余部分）：这一条通过判据里「行数、`dialogCount`、`iframes` 已记录」那一项现在做不到，0.3 在那之前只能判到「脚本是否 ok」。`survey` 不带 `reveal`，结果里没有页面文字；要拿页面自己的按钮名，由操作者肉眼读（`capture --script` 的实现拒绝带 `reveal` 的 survey，见第一节 3）。

### 0.4　无害点击：打开再取消

选一个与第一个写同页的弹窗：优先 QT-E02a（标签管理的「新建标签」弹窗），也可以是 CP-E03、BY-E05 里的。窗口 A 或 B（整页网必须武装，路径网把将来要抓的写路径列进 `--block`，只列、不点），脚本形状：

| 步骤 | 说明 |
|---|---|
| `waitIdle` | 等页面静下来 |
| `click` 打开弹窗的按钮 | 标签来自 0.3 的 `survey`，不凭页面代码里读到的猜测 |
| `waitFor` text=<弹窗标题，按 0.3 的 survey> `within` {dialog:true} | 弹窗出现（`waitFor` 必须有 `text` 或 `selector`，单写 `within` 会被 `driver-check` 拒绝） |
| `survey` scope {dialog:true} | 看弹窗里的控件、确定 / 取消按钮的标签与可用状态 |
| `click`「取消」`within` {dialog:true} | 不按文字「关闭」 |
| `exists` text=<弹窗标题> `expect` false | 弹窗已关 |

通过：`driver.ok`；弹窗已关；`blockedRaw` 里没有业务写；`escaped`、业务写的 `notBlocked` 为空；`interceptedWrites` 只比空闲窗口多出页面自己的埋点；读回对象没变。任何一项不满足，不进 0.5。

### 0.5　第一个写学习（建议 QT-E03）

- 前置：0.1 至 0.4 干净；你点名对象并约定复原（QT-E03：标签 `dy-捕获-1001`，写被拦下时什么都不会新建，漏出时用 `material-tag-delete` 删，真实验证过两次）；窗口前基线 `qianchuan material-tags`。为什么是 QT-E03 而不是 CP-E05：判据是「复原已被真实验证过」优先于「漏出后果最小」；CP-E05 的漏出后果更小（点确定写原值），但罗盘的复原命令从没真实执行过。
- 命令与步骤见 QT-E03（窗口 B）。没有驱动时由操作者在工具开的标签页里手点同样的步骤，要把标签页切到前台。
- 通过：`blockedRaw` 恰好一条业务写（`create-material-tags`）；`escaped`、`notFailed` 为空；`material-tags` 总数没变；把命令预览与被拦请求逐项比（第二节 20）。
- 通过之后才轮到 QT-E04、QT-E05，以及别的站点的第一个 R1（罗盘 CP-E05、抖店 FX-E05、百应 BY-E08）。

### 何时停

第二节 22 的全部条件（其中 `[UNCOVERED]` 那一条对 run 0 本身不适用：run 0 不点任何东西，见 0.1 的判读表；对以后的写窗口适用）；另外 run 0 特有的一条：0.1 之后 `audience-packages` 的读数与窗口前不同。标签页没能关掉、页面在 `[ARMED]` 之前做了你没预料的写等情形已列在第二节 22 里——先关掉它、读回，再决定要不要继续。

## 六、覆盖声明模板

每个窗口的记录（写进 [VALIDATION](VALIDATION.md) 的新一节，不放原始文件）必须带下面这一块，**第一部分先写没覆盖什么**，再写结果。用词：只说「被拦下的 N 个请求没有到达平台」，不说「零写入」；`complete: true` 只说「没有发现下面这些」。

```
【抓包记录 <条目号>｜<北京时间 日期 时分>】
目的与对象：<一句话：页面路径（无查询串）；要学的请求；对象（名称或数字 ID，或「无」）>
命令：dy capture --site <站点> --url <路径> <拦截选项> --arm-after <n> --seconds <n>（--script：是 / 否）；退出码 <n>
标签页：工具用 --url 自己开的后台标签页（[TAB] 目标前 8 位 <xxxxxxxx>）；同站别的标签页 <n> 个（取自 [UNCOVERED] 里 other tab of the site 的项数，--url 窗口的 [TAB] 行不数；<已请操作者关闭 / 没有关闭，未覆盖>）

没覆盖什么（抄 [UNCOVERED] 与 [ARMED] 行里的 NOT stopped，逐项）：
  - 武装之前发出的非 GET：<beforeArming 的名字清单>
  - 窗口之后：页面可能重发（本次的收尾：<[LEAVING] 的结果>）
  - <[UNCOVERED] 的每一项；open WebSocket <n> 个、帧 <n>；别的标签页 <n>；共享 / service worker：<有 / 无>>
  - GET 形状的写：<不适用 / 按名字拦：<子串>>
complete：<true / false>；若 false，原因＝notCovered 的逐项
覆盖了什么：这个标签页的页面、同站框架、专用 worker、自动附着的他站 iframe 的非 GET（GET / HEAD / OPTIONS 放行）；路径网：<--block 的子串，或「无」>；武装于启动后 <n> 秒（`[ARMED]` 出现的时刻 <北京时间 时分秒>；`[ARMED]` 之前只做了：<无 / 只看 / 不写的准备>）

结果：interceptedWrites <n>（预期 <n>）；blockedRaw 里的写 <方法 路径 × 个数>；escaped <n>；notFailed <n>；notBlocked <名字清单，逐个标「读 / 埋点 / 业务写」>；afterWindow <n>；预期要拦而没拦的：<无 / …>
停止条件：<无触发 / 触发了第二节 22 的哪一条>

读回：窗口前 <命令 + 读到什么，摘要>；窗口后 <命令 + 读到什么>；结论：<对象没变 / 变了：…>
身份：窗口前 <MATCH / …>，窗口后 <MATCH / …>（期望来自仓库外的基线文件，不来自当前应答）
对照：命令预览与被拦请求逐项比：<一致 / 不一致的项（键名、位置、类型）>（只写键名与类型，不写值）
文件：<证据目录下的相对路径>，0600，仓库外；含请求体与账号标识，未读进仓库
说明：被拦下的请求没有应答；本记录不证明「点保存必然零写入」，也不证明平台会接受这个请求。
```

## 七、顺序与依赖

### 1. 阶段

| 阶段 | 做什么 | 为什么在这里 | 依赖 |
|---|---|---|---|
| 0（不发平台请求） | W0-1 只印结构的读取器（读 `blockedRaw`、`blockWrites`、`notBlocked`，只印方法、路径、键名与顺序、类型、个数、布尔；含与命令请求的逐项比较：比较器 import 请求构造函数，不读预览文本，因为预览只有方法、路径、查询、body，不带头；它的最小版先于 run 0）——**2026-10-08 最小版做完了**（`tools/capture-names.mjs`，分支 `w0-tools`）：它比这里原先写的多读了 `blockedRaw` 与 `notBlocked`，读 `blockWrites` 的各清单与其余字段的摘要，不读 `raw` 与 `driver` 块，**没有比较器**；比较器、读 `raw` 与读 `driver` 块是 W0-1 的其余部分，**没做**；W0-2 身份基线文件的子进程包装（照第二批验收脚本 `--identity-from` 的做法：值只放子进程环境）——**做完了**（`tools/with-identity.mjs`，同一分支）；W0-3 证据目录；W0-4 你的决定（第八节）；W0-5 驱动脚本草稿的离线检查（`tools/driver-check.mjs`，只读文件）；**W0-6 对象准备与清理脚本**（照 `tools/acceptance-qc-run2.mjs`：名称写死、默认只打印计划、逐命令存完整应答、续跑默认不新建对象；覆盖 T1 / T2、K、P、素材组、百应测试标签与自己账号的库条目，以及各 R1 条目「漏出时」的复原步骤；第二批那份脚本写死的是第二批的名称，不含本计划的名称；它是代码，要独立复审与登记，流程同 [HANDOFF 第四节](HANDOFF.md)；它存在之前，QP-E05 至 E12、QT-E06 至 E09、BY-E16、BY-E17 不排期） | 第一个会产生 `blockedRaw` 或带 `--with-values` 的窗口之前，必须有读取器（第二节 9）；run 0 要读完整的 `beforeArming` / `uncovered`、要把身份期望放进子进程环境，所以需要 W0-1 的最小版与 W0-2（都做完了，第五节 0.0 原来的手工办法不再需要）；其余不带 `--with-values` 的 R0 空闲窗口只读 stderr | W0-1 的最小版与 W0-2 按本轮的任务书你同意做、已做完；W0-1 的其余部分（比较器、读 `raw`）与 W0-6 仍是代码改动，不在本文件，要你同意另开一轮（第八节 11） |
| 1（R0，不需要驱动） | R0-看：每个站点一个空闲武装窗口：QT-E01（先定向包管理页）、QP-E01、FX-E01、BY-E01、CP-E01 空转版（不带 `--with-values`）；读命令抽样：FX-E03、BY-E02、BY-E03、CP-E02。R0-点（每项另问，排在各自站点的空闲窗口之后）：QT-E01 的另三页、FX-E04 的 (b)(c)(d)。**带 `--with-values` 的窗口——FX-E04 的 (a)、FX-E08、CP-E01 带值版、CP-E04——排在能读 `raw` 的读取器之后**（W0-1 的最小版不读 `raw`；还没有就先不做，或先不带 `--with-values`） | 都是 R0；每个站点的第一个窗口同时校准拦截；读命令抽样补读回形状，并决定后面条目的前提（对象有没有、开关现状）；FX-E04 的 (d) 在抖店站点上第一次真的拦下一个请求 | 身份基线；操作者关掉同站标签页（可选）；FX-E03 要一个能应答的抖店标签页（交接时被冻结）；R0-点 每项另说「做某某项」 |
| 2（R0 脚本化，驱动已并入） | 只看：QP-E04、FX-E02、BY-E04、CP-E01 的 `survey`；无害点击（R0-点，每项另问）：QT-E02、CP-E03、BY-E05、BY-E06、BY-E07 | 先只看、再无害点击：回答驱动在真页面上能不能用，决定哪些条目走脚本版、哪些只能人手 | 驱动已接进 `capture`（`driver-wiring` 已并入 main）；阶段 1 对应站点的空闲窗口干净 |
| 3（R1，便宜且可复原的先） | 千川·工具：QT-E03 → QT-E04 → QT-E05（三条零对象），要前置真实写的 QT-E06、E07、E08、E09 在 W0-6 之后；罗盘：CP-E05 → E06 → E07 → E08 →（E09 条件项）；抖店：FX-E05 → E06 → E07 → E09 → E10 →（E11 条件项）；千川·计划：QP-E02、E03（不要对象），T1 / T2 就位后 QP-E05 → E06 → E07 → E08；百应：BY-E08 | R1 的漏出后果小而可复原；全战役的第一个写按「复原已被真实验证过」优先于「漏出后果最小」选，所以是 QT-E03（第五节 0.5），先用最便宜的确认拦截在真实平台上拿得住 | 该站点阶段 1 干净；涉及点击的还要有无害点击（阶段 2，或人手版）干净；产生 `blockedRaw` 的窗口要读取器 W0-1；要先建对象的条目要 W0-6；R1 逐项书面约定 |
| 4（R2，逐项） | QP-E09 至 E15；QT-E10；FX-E12 至 E22；BY-E09 至 E22；CP-E10、E11 | 后果不可逆、对外可见或对象是真实对象 | 该站点至少一次 R1 窗口干净（`[BLOCKED]`、`escaped` 空、读回没变）；同一类页面上先有一次干净的武装窗口（第三节 R2；创建页与榜单页要先各做一次空闲窗口）；各条目的前置；你逐项说「做」并接受约定的损失 |

### 2. 模块的顺序与理由

1. **千川·工具（QT）**：身份基线已在这个站点真实用过（第二批起每条命令 `MATCH`），工具新建对象的闭环（标签、定向包、导出任务、素材）都真实验证过，复原有把握；QT-E03 到 E05 不要求工具先建任何对象（写被拦下时什么也不会新建；拦截没在真实站点量过，所以仍按「可能漏出」定级并读回）；没有已知的开页即登出页。所以 run 0 与第一个写都放在这里。
2. **罗盘（CP）**：只有 7 条写命令，六条有条目，其中五条（CP-E05 至 E09）是 R1、对象是店铺自己的设置或商品、漏出后果近乎零或可精确写回；从没真实执行过，所以抓包对它最有价值；CP-E05（点确定写原值）是全部写条目里漏出后果最小的一个，但罗盘的复原命令从没真实执行过，所以全战役的第一个写仍是复原已被真实验证过的 QT-E03（判据见第五节 0.5）。
3. **抖店（FX）**：21 条写命令一条没真实写过，请求形状是读代码推的（尤其表单编码的 POST 线上一个都没见过），早发现错最划算；但对象要你点名（订单、商品），R1 只有 FX-E05、E06、E07、E09、E10（和有条件的 E11），其余是 R2，且有登出页要避开。放在罗盘之后，是因为罗盘的写更便宜。
4. **千川·计划（QP）**：R0 的 QP-E01、E04 随阶段 1、2 做，R1 的 QP-E02、E03（不要对象）放在阶段 3；要对象的 QP-E05 至 E12 有固定成本（T1 / T2：创建 ×2、暂停 ×2、删除 ×2 的真实写，加「建出后不立即暂停」的例外）；而这 8 条命令都真实执行过、平台受理过，抓页面的请求只补「与页面一致」，所以放在抖店之后；QP-E13、E14 是从没执行过的创建（价值高、R2、有条件）。
5. **百应（BY）**：43 条里只有 BY-E08 是 R1，其余捕获全是 R2，对象是店里真实的商品与策略，多个写在次日 0 点生效；放最后，R2 逐项问；BY-E02、E03 的读命令抽样与 BY-E01 的空闲窗口在阶段 1 就做。

### 3. 依赖页面驱动的条目，与现在就能做的

- **需要驱动（31 个）**：QP-E04、E05；QT-E02、E03、E04、E06、E07、E09、E10；FX-E02；BY-E04 至 E22（19 个）；CP-E01（只有 `survey` 那一半）、CP-E03。其中 QP-E05、QT-E02、QT-E03、QT-E04、QT-E06、QT-E07、QT-E09、QT-E10、BY-E08 的卡片写明人手版可做；其余写着「需要」的，驱动点不了的控件本来就退回操作者手点，驱动的好处是逐行限定、不容易点错行。
- **不需要驱动（49 个）**：人手版现在就能做，但要看各自的前置——没有别的前置的 R0-看现在就能做：QT-E01（定向包管理页）、QP-E01、FX-E01、FX-E03、BY-E01、BY-E02、BY-E03、CP-E02，CP-E01 做空转版；R0-点（每项另问）：QT-E01 的另三页、FX-E04、FX-E08、CP-E04，其中带 `--with-values` 的窗口等读取器 W0-1。
- 驱动已并入 main（`capture --script`），但没有在任何真实站点上跑过：在阶段 2 的只看脚本于真页面上看过之前，不要把任何「需要驱动」的条目当成已排期；也不要等驱动才开始 run 0。

### 4. 对象

| 类别 | 条目 | 说明 |
|---|---|---|
| 无对象 | QP-E01、E03、E04；QT-E01 至 E05；FX-E01、E02、E08、E19（全店开关）、E22；BY-E01、E03、E04、E06、E07、E08（标签被拦下不新建）、E14；CP-E01、E03 至 E07 | 写被拦下时什么都不会新建（拦截没在真实站点量过，所以仍按「可能漏出」定级并读回）；全店开关与店铺设置的漏出后果见各卡片 |
| 工具新建（先做真实写，另行约定） | T1 / T2：QP-E05 至 E12；基础包 P：QT-E07、E08；导出任务 K：QT-E06；素材组（两张图、一个标签、一个图文）：QT-E09；百应的测试标签与自己账号的库条目：BY-E16、E17（要先有 BY-E08 之后的真实 `coop-crm-tag-create`、`coop-crm-author-add`） | 创建、清理、复原都是真实写，每次逐项约定，不在本计划内 |
| 你点名（ID 放仓库外） | 千川：抖音号与选择器允许的商品（QP-E02、E13、E14、E15）；抖店：订单（FX-E03、E04、E05）、在售一次性商品（E06、E13）、来源商品（E07、E09）、已下架测试商品（E10、E14、E15、E16、E21）、回收站里认可的垃圾商品（E12）、草稿（E11、E17）、有新版本待审核的商品（E20）、已存在的预警规则与行（E18）；罗盘：商品（CP-E02、E08、E09）、别人的店铺与商品（CP-E10、E11）；百应：真实商品与策略（BY-E02、E05、E09 至 E13、E18 至 E22）、你自己的达人账号（BY-E15）、跟进人（BY-E16） | 只放仓库外的文件，进记录的只有数字 ID（商品 / 订单 / 计划）与编造的名字 |
| 你手动上传 | 可丢弃视频：QT-E10 | 工具不能上传视频 |

### 5. 可以用真实执行代替的条目

你若打算真实执行对应的命令，下列抓包可以跳过，因为命令自己的请求记录同样是 A 级，还能看到应答：QP-E15（千川创建，四次真实创建都成功过）；BY-E09、E10、E11、E12、E18、E19、E20（百应对应命令的真实执行）；BY-E15、E16、E17 的对应部分（合作包交接建议的第一次真实执行：建标签、读回、再删，之后挂到自造条目、添加再移出你自己的账号）。代价是真实写的风险要你逐项另行约定，而抓包的好处是请求先被页面自己证实、再放真请求。

## 八、待你决定

每一项都带建议；没有你的话，我不开始任何窗口。

1. **做不做、从哪开始。** 分三问。(a) 批准 **run 0 的第一个窗口**：千川定向包管理页，第五节 0.1 的整条命令（`--seconds 50`），读完结果再问下一步。(b) 另批准第五节 0.2 表里第 5 至 10 个窗口（千川 `/uni-prom` 1、抖店三页 3、百应 1、罗盘 1）和四组读命令抽样（FX-E03、BY-E02、BY-E03、CP-E02），每个站点先过 0.0；都是 R0-看，全程不点、不建对象。(c) 千川的另三个工具页（标签管理、图文库、下载任务，0.2 表第 2 至 4 个窗口，R0-点）从没被工具加载过，登出风险未知：逐页问你，建议在 (a) 读完之后再问。另有一问要单独答：`send-self-customer-award` 是千川每个工具页加载时都会发的页面自发 POST（`/uni-prom` 与创建页不发，效果没有数据），整条 QT 路线共约 20 个窗口，只把 run 0 的第一页换成 `/uni-prom` 只少触发一次：(1) 接受，(2) 每个工具页窗口加 `--block send-self-customer-award`，(3) 不做 QT 路线、改走 QP 一族（第五节「选哪一页」）。建议 (2)，先只用在 run 0 的第一页。之后按第七节的阶段走，每一步你说「做某某项」。
2. **R0 怎么批。** 建议分两档（第三节）。**R0-看**（空闲窗口与只读命令抽样），按模块一次批准——QT：E01 的定向包管理页；QP：E01、E04；CP：E01、E02；FX：E01 至 E03；BY：E01 至 E04（含读命令抽样 FX-E03、BY-E02、BY-E03、CP-E02）。每个窗口前我报一句「现在做某某」。**R0-点**（点击、输入、切视图，以及第一次打开从没开过的页面：QT-E01 的另三页、QT-E02、FX-E04、FX-E08、CP-E03、CP-E04、BY-E05 至 E07）每项单独问你：你读过该站点空闲窗口的 `[UNCOVERED]` 与 `beforeArming` 之后说「做某某项」，并明说接受第一次打开那些页面未知的登出风险（会让这个浏览器里该站点所有标签页掉线；抖店「订单报备」有先例，三个后台似乎共用登录，是否连带没有验证）；每个窗口前等你回复。R0 里的无害点击仍然是点击（第二节 13），所以放在阶段 2、拦截与驱动在该站点空闲窗口里看过之后。QP-E02、QP-E03 不在 R0，是 R1（第三节）。
3. **在哪个 Chrome 里跑。** 选项：(a) 操作者的 Chrome-Debug（端口 9222，前两批真实执行与所有只读抽样用的就是它）里 `--url` 开的工具自己的后台标签页；(b) 另起一个单独的 Chrome 配置（要你在里面登录一次、用另一个调试端口 `DY_CDP_ENDPOINT`）。(a) 的好处：登录态现成、身份基线沿用、环境与前两批相同；代价：操作者自己的同站标签页（以及抖店那几个被冻结的标签页）在场，武装时会被点名为 `[UNCOVERED] other tab of the site`（它们不在拦截里；`--url` 窗口的 `[TAB]` 行不数它们），关掉之前 `complete` 几乎不会是 true。(b) 的好处：只有工具的标签页，别的标签页问题消失、`complete` 有机会为 true；代价：你要重新登录（新登录会不会引出验证或风控，没有数据）、会话文件与身份基线要对应、`dy` 要指向新端口、多一个浏览器进程要管；本工具不读它的 Cookie 库。**建议 (a)**：先在 Chrome-Debug 里做 run 0 与阶段 1，请操作者在窗口期间关掉自己的同站标签页（工具不替你关）；如果 `[UNCOVERED] other tab` 消除不了，或 run 0 显示页面有常驻 worker / WebSocket，再回来讨论 (b)，那时需要你另行授权。选 (a) 时千川的顺序是：窗口前读数（读命令带 `--no-open`，用操作者的千川标签页）→ 请操作者关掉千川标签页 → 窗口 → 请操作者重新打开一个千川页面 → 窗口后读数（第五节 0.0 第 4 步）；工具若已自己在站点根开过千川标签页，窗口前也要关掉，否则它会被点名为别的标签页。另有两小问：(i) 武装时点名的 `[UNCOVERED] other tab of the site`，你要不要按窗口预先同意（同意了才能在有别的标签页时继续点写；不同意就必须请操作者关掉）；(ii) 抖店被 Chrome 冻结的标签页会让 FX-E03 报 `TAB_UNRESPONSIVE`：切到前台一次、关掉它让工具开自己的、还是读命令改用 `--transport http`（要先 `session export`，这些读命令的 HTTP 形态没抽样过）；建议切到前台一次。
4. **R1 条目逐项批准。** 建议的第一批：QT-E03（标签创建，写被拦下，无对象）、QT-E04（导出提交，四个组合）、QT-E05（复杂定向包，人手）、CP-E05（成交下降异常设置，点确定写原值）、CP-E06、FX-E05（订单备注，要你点名订单）、BY-E08（达人标签创建）。每一项我会在窗口前写出：对象、允许的变化（含「漏出时允许发生什么」）、预期读回、复原办法，你确认后才做；`complete` 为 false 的原因要事先讲清。对象不是工具新建的 R1（FX-E05、FX-E10、CP-E06、CP-E08、CP-E09）我再各写一句「复原靠谁、验证过没有」：这几个模块的写命令一条都没真实执行过，复原命令也没跑过，复原按「页面手工改回」算，不算已验证。
5. **第一批对象的名字。** 都是编造的，沿用「DY验收」的写法：千川计划「DY验收取证-计划1」「DY验收取证-计划2」（QP-E05 至 E12）、「DY验收取证-计划1-改」（QP-E11 的改名）、「DY验收取证-创建」（QP-E15）；千川标签 `dy-捕获-1001`（QT-E03，与第二批的 `dy-验收-1001` 区分以免撞名；QT-E09、E10 仍用 `dy-验收-1001`）、定向包「DY验收-捕获包」（QT-E05）与「DY验收-捕获包-P」（QT-E07、E08 的 P）、图文「DY验收图文-1001」「DY验收图文-改名」、视频「DY验收视频」（你手动上传）；抖店订单备注「DY验收备注-1001」、草稿标题「DY验收商品-1001」、图「DY验收图-1001」；百应标签「DY验收标签」「DY验收标签2」、亮点「DY验收亮点」、备注「DY验收」；罗盘商品只用代号「DY验收商品A」（真实 ID 你运行前说）。平台对名字有长度限制（定向包名页面计数不超过 20，百应标签页面限 10 个字，都不含 emoji）。建议：同意沿用；要换，我照你的改。
6. **你点名的真实对象。** 清单见第七节 4。建议按阶段给。阶段 1（R0，只读）要你给：一个在售商品号与一个订单号（FX-E03 / E04）、一个已推广商品号（BY-E02 / E05）、一个罗盘商品 ID（CP-E02；之后 CP-E08 沿用同一个）。阶段 3（R1 第一批）要你给：FX-E05 的订单一到两个；QP-E02 的抖音号到那一步再给。其余 R1、R2 的对象到那一步再给，R2 的同时写下「约定的损失」。ID 只放仓库外的文件，进记录的只有数字 ID 与编造的名字。
7. **两段式要不要用。** 就是 `[ARMED]` 之前做不写的准备、`[ARMED]` 之后才点会发写的确认（第二节 12），偏离 `capture --help` 的字面建议；代价是 `[ARMED]` 之前只有路径网兜底。用到的条目：QP-E03、E07、E09 至 E15、FX-E15（FX-E15 武装前点「批量上架」会触发一个是否只读没证明的 `canOnline`，是更差的一处例外）。建议：默认不用，逐项问你；你不同意，这些条目只用路径网（窗口 C），没有整页网兜底，是否还做由你定。
8. **T1 / T2 与「建出后不立即暂停」的例外。** QP-E05 至 E12 需要 T1 / T2（创建 ×2、暂停 ×2、删除 ×2 的真实写，另行约定），QP-E05 至 E07 还要它们在投几分钟（未来开始的计划按平台规则不应花钱），这要对「测试对象建出后立即暂停」破一次例外。建议：QP 这一串放在罗盘与抖店之后，等阶段 3 的结论出来再决定；你不同意例外，就跳过 QP-E07 与 QP-E05 的暂停对话框部分，其余照做。
9. **谁在场、什么时候。** 建议：R0-看窗口我一个人启动并收尾核对（你只需事先说「可以」，并请操作者关掉同站标签页）；R0-点窗口里需要人手点的（FX-E04 的四次窗口；不用驱动（人手版）时还有 QT-E02、BY-E05 至 E07、CP-E03）同样要有人在电脑前，我只负责启动与收尾核对；R1、R2 窗口你或操作者在场——需要人手点的、需要把工具开的标签页切到前台的，必须有人在电脑前；白天（北京时间）；每个窗口前我报：条目、对象、窗口类型、预计时长；百应 R2 在 18 点前做完。
10. **驱动接线（并入已回答「等不等它并入」，没回答「第一次在真页面上用不用」）。** 页面驱动已接进 `capture`（`capture --script`，分支 `driver-wiring`，已并入 main），没有在任何真实站点上跑过。建议：先做不需要驱动的 R0 与人手版 R1（阶段 1 与阶段 3 里不需要驱动的），并在 QP-E04、FX-E02、BY-E04、CP-E01 的只看脚本上看过真页面（第五节 0.3，那一步要你点头）之后，再决定哪些条目走脚本版；不要等驱动才开始 run 0。
11. **读取器、身份包装与对象脚本这几个小工具。** W0-1、W0-2、W0-6 是代码（只加新文件与离线测试；W0-6 照 `tools/acceptance-qc-run2.mjs`，要独立复审与登记，流程同 HANDOFF 第四节）。**状态（2026-10-08）：按本轮的任务书，你同意做 W0-1 的最小版与 W0-2（我没有别的记录可以核对这一点），两个都做完了**（分支 `w0-tools`：`tools/capture-names.mjs`、`tools/with-identity.mjs`；离线，没有在真实的文件上运行过，也没有有意地对真实平台用过——构建时一次失误起过三次真实的 `dy session identity`，只读，[VALIDATION 第二十六节](VALIDATION.md)第 7 点）；用它们去读真实的结果文件、真实的基线文件，是 run 0 的一部分，仍等你对第 1 项 (a) 说「做 run 0 的第一个窗口」。**W0-1 的其余部分（比较器、读 `raw`、读 `driver` 块）和 W0-6 没做，也没有你的同意**——建议：你同意后另开一轮做。run 0 要两样东西——读 `blockWrites.beforeArming` / `uncovered` 的一小段（W0-1 的最小版），和身份期望进子进程环境（W0-2）——现在都有了；读 `raw` 的部分在第一个带 `--with-values` 的窗口（阶段 1 的带值窗口）之前做完（产生 `blockedRaw` 的窗口，最小版已经读得了）；比较器在第一次逐项比较（第二节 20；第五节 0.5 的通过判据里有它）之前做完；W0-6 在要先建对象的条目（QP-E05 至 E12、QT-E06 至 E09、BY-E16、BY-E17）之前做完。你不同意，这些条目就不做。
12. **哪些 R2 默认不做。** 建议默认不做：BY-E21、BY-E22（不可逆，价值最小）、FX-E22（全店库存回补，边际收益最低）、FX-E21（改价：路径未知、没有执行路径，先把公开前端脚本补进脚本库再说）、QP-E10（长期投放，开始日一旦被挪动工具写不回）、QP-E14（放量创建：放量创建从没真实执行过，放量计划页面不允许编辑、暂停与删除是否可用没验过，漏出的可能是停不下来的在花钱计划；要做须先满足该卡片前置里的「未来开始」与「先确认 `plan-switch` 能暂停一条放量计划」）。其余 R2 逐项问。
13. **要不要用「真实执行带整条应答存档」代替部分抓包。** 见第七节 5。建议：QP-E15、BY-E09 至 E12、E18 至 E20 这类你本来打算真实执行的命令，直接走真实执行（逐项另行约定），不另抓包；抓包留给「不会真实执行、但想知道页面请求」的命令。
14. **确认不抓的清单（R3）保持不抓。** 罗盘 `competitor-feature`；千川 `boost-start`、`boost-stop`、`async-plan-pause`、`async-plan-delete`、`async-plan-delete-inefficient`、`audience-package-bind`、`audience-package-unbind`、`auto-rule-create`、`auto-rule-update`、`auto-rule-switch`、`auto-rule-delete`、`plan-create-shop`、`plan-edit-hours`；百应的 23 条（样品审核、定向 / 阶梯 / 专属计划与全店定向合作的写、`promotion-open` 等）。理由在各模块的不抓表；它们的证据只能来自条件变化，或你另行约定的真实执行。
15. **权限规则。** 自动批准模式可能拒绝某个窗口或读命令：我会报告命令、拒绝的原因与被挡住的步骤，不换工具或路径绕过；权限规则由你来加，覆盖范围你定（HANDOFF 第五节 3 的提醒：规则是前缀匹配，覆盖这个命令的任何参数）。建议：不加常驻规则；每个窗口或读命令被拒时逐条问你，需要时加只覆盖该命令前缀的窄规则，用完移除。

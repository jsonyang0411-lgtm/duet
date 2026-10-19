# 架构与传输选择

本项目是抖音系的平台工具层，与 `~/Desktop/campaign-engineering`（淘系：生意参谋、万相台、创意中心）分开维护，不共用代码、不共用 Git 仓库。设计思路参考那个项目，代码不依赖它。

## 一、覆盖范围

按阿明查查功能地图的抖音系五个模块划分，五个都要实现（功能与状态见 [FEATURE-MAP.md](FEATURE-MAP.md)，逐个接口见 [ENDPOINTS.md](ENDPOINTS.md)）：

| 本项目站点 | 阿明模块 | 请求所在页面 | 说明 |
|---|---|---|---|
| `qianchuan` | dy-ztc（千川） | qianchuan.jinritemai.com | 商家后台，需登录 |
| `compass` | dy-vue（罗盘数据） | compass.jinritemai.com | 商家后台，需登录 |
| `fxg` | dy-doudian（抖店） | fxg.jinritemai.com | 商家后台，需登录 |
| `buyin` | dy-buyin（巨量百应） | buyin.jinritemai.com | 商家后台，需登录 |
| `haohuo` | dy-haohuo（抖音好货） | haohuo.jinritemai.com | 消费端商品页，页面还会调 ec.snssdk.com 与 ecom.ecombdapi.com；阿明的榜单与以图搜同款在阿明自己的后端，另找平台来源 |

## 二、为什么默认走「页面内请求」，以及 HTTP 直连做到哪一步

淘系项目的 HTTP 链路是：从 Chrome 的 Cookie 库读登录态，在 Python 里补齐 csrf 等令牌后直接发请求，页面脚本一行都不运行。这条路在抖音系上有一个前提没满足。

**证据（2026-09-28，罗盘与抖店的公开登录页，未登录，平台写 0）**：

- 页面加载了字节的安全 SDK：`rc-client-security/web/stable/1.0.1.20/bdms.js` 与 `glue/1.0.0.66/sdk-glue.js`，全局有 `bdms`、`_SdkGlueInit`；`doctor` 在罗盘与抖店登录页上都读到 `bdms`、`glue` 存在、`fetch` 被改写。
- 页面的 `window.fetch` 不是原生函数；`XMLHttpRequest.prototype.open/send` 的 `toString` 调用直接抛错（被代理或改写过）。
- 页面自己发往 `compass.jinritemai.com/ecomauth/loginv1/*`、`fxg-sso.jinritemai.com`、`doudian-sso.jinritemai.com` 的请求都带 `a_bogus`，compass 的还带 `_lid`、`verifyFp`、`fp`。不是所有请求都带：`business_api/home/unify_track` 没有查询参数。
- 本工具在页面里发的请求同样被补上签名：`sign-check` 对 `sso_mode` 的带签名请求，线上多出 `verifyFp`、`fp`、`a_bogus`（`_lid` 是页面业务代码自己加的，不是 SDK）；iframe 原生 XHR 发的那次一个参数都没多（[VALIDATION.md 第二节](VALIDATION.md)）。

**阿明为什么「只要 cookie」**：阿明的抖音模块在 `mv3/<模块>/config.js` 的 `js.in` 里，由 `content.js` 以 `<script src>` 注入页面主世界，请求走的是页面自己（已被 SDK 改写）的 fetch/XHR。五个抖音模块的解混淆源码里搜不到 `a_bogus`、`msToken`、`X-Bogus`，签名是页面 SDK 自动补的，阿明自己不算。所以阿明文档里「商家后台走 cookie、无需签名」不能证明纯 HTTP 可行。

**业务接口是否强制校验**（登录后各测一个读接口，[VALIDATION.md 第四、六节](VALIDATION.md)）：抖店商品列表、罗盘首页核心指标、千川计划列表不带签名照样应答；**百应推广商品列表不带签名时 HTTP 200、正文为空**，即强制校验（同一站点的身份接口 `getUser` 不带签名照答：强制是按接口的，[VALIDATION 第十一节](VALIDATION.md)）。站点之间不一致，同一站点内各接口也可能不同，所以页面内请求仍是唯一的默认方式。

**结论**：默认传输是页面内请求——通过 Chrome 调试端口（CDP）在站点标签页里执行请求，签名由页面 SDK 自己补。好处：

1. 不需要自己实现 `a_bogus`（在 Node 里复现不了，上游 opencli 的 douyin 适配器与其技能文档也是这个结论）。
2. 不读 Cookie 库：登录态留在浏览器里，工具只拿到接口应答。
3. 和原生页面发的请求最接近，风控差异最小。

代价：需要 Chrome-Debug 在跑（`--remote-debugging-port=9222`），并且在其中登录了对应后台。

### 2026-09-29：外部 HTTP 直连（`--transport http`）

上面第四、六节的「不带签名也成功」是在浏览器里用 iframe 原生 XHR 测的，不算外部 HTTP 的验收。2026-09-29 在用户授权下加了第二种传输：本地 Node 进程带会话 Cookie 直接请求平台（[VALIDATION 第九节](VALIDATION.md)），并且在**调试端口不可达**时逐个接口与页面链路对账。结果：

| 接口 | 外部 HTTP（无页面签名） |
|---|---|
| 抖店 `GET /product/tproduct/list`、`GET /api/order/searchlist`、`POST /stock/manage/list` | 接受，与页面链路逐项一致（`POST` 先取防伪令牌，抖店会发令牌） |
| 罗盘 `GET core_index_v3`、`refund_analyse_v2/{analyse,code_map_name,reason_compose_list}` | 接受，与页面链路逐项一致（`core_index_v3` 的整个应答逐节点一致） |
| 千川 `POST …/uni-promotion/ad/list-required` | 接受，四个视图 26 个计划与页面链路一致；防伪令牌握手答 200 但不发令牌，不带令牌照常 |
| 千川 `POST …/uni-promotion/ad/list-optional` | **拒绝：HTTP 200、0 字节**。页面自己的无签名原生 XHR 同样如此，所以是强制页面签名，不是 Node 客户端的差异 |
| 千川 `POST list_ads_required`（标准推广）、`GET material/{image,video}-list`、`GET targetPkg/getPkgList` | 接受（标准推广与定向包在本账户上是空列表，证据弱） |
| 百应 `GET /api/promotion/getList` | **拒绝：HTTP 200、0 字节**，与浏览器内无签名请求相同 |
| 身份接口：抖店 `GET /shopuser/cb/price/shopInfo`、罗盘 `GET /ecomauth/loginv1/get_account_info`、千川 `GET /ad/api/v1/account/user/info`、百应 `GET /index/getUser` | 接受，返回的 ID 与页面传输逐字段一致（各 1 次；页面给其中三个加签名，服务端不强制；罗盘页面本来就不签；[VALIDATION 第十一节](VALIDATION.md)） |

所以「站点之间不一致，同一站点内各接口也可能不同」这个判断成立（千川的 `list-required` 与 `list-optional` 就不同）。结论：

- **页面内请求仍是默认**，也是需要页面签名的接口的唯一方式（百应推广计划、千川诊断标签）。
- **HTTP 直连是显式选择**，只给已经逐个对账过的命令；需要页面签名的部分不发请求，结果里写明缺什么（千川 `optional` 字段），整条命令不能用的直接在发送前拒绝（`HTTP_UNSUPPORTED`）。
- 不复现签名：本项目不实现 `a_bogus`，也没有「页面出签名、本地发送」的混合方式。这是下一步的选项，不是本轮的范围。
- 不强制签名不是永久的：平台改成强制时，形态是空正文或拒绝，命令按下面的规则如实报出，不当成「没有数据」。

## 三、分层

| 层 | 文件 | 说明 |
|---|---|---|
| CDP 客户端 | `src/cdp.mjs` | Node 内置 WebSocket 与 fetch，无第三方依赖 |
| 页面传输 | `src/transport.mjs` | 找到或新建站点标签页（后台打开、留着复用）、登录页检测、在页面里用 XHR 发请求；用 DevTools 网络事件记下页面实际发出的查询参数**名**与请求头**名**（看签名有没有补上，不记录值）；请求交给页面之后的任何失败都标 `outcomeUnknown`；记应答头名字（风控判定用）与请求计数 |
| 站点表 | `src/sites.mjs` | 每个站点的页面源、首页、允许请求的源、登录页判定 |
| 请求构造 | `src/request.mjs` | 路径、查询、JSON/表单体、请求头；纯函数 |
| 应答信封 | `src/envelope.mjs` | 按字段名找业务码（`code`/`st`/`status_code`…）与消息；只有明确的登录证据才判登录失效；结构指纹（键与列表长度，不含值） |
| 判定词 | `src/outcome.mjs` | 与淘系项目同一套写入判定词 |
| 分页 | `src/paging.mjs` | 与淘系项目同一套规则：没有总数不当 0、重复页拒绝、短页不提前结束；选项 `confirmEnd`（默认关；千川的三个计划表读取器开着）：行数到了总数、而这一页是满的，就再要下一页——空页确认到头，有行说明总数滞后（平台的总数在刚写完后会比行数小，总数恰好是页大小的整数倍时，从前读到这里就停，最后一行被漏掉，两次读的对比会把那个计划说成被删了；第六十四节）；别的列表仍是「行数到了总数就结束」；`concurrency`（1…8）让几个翻页请求同时在途：第 1 页单独读，其余页按页码顺序进同一个检查簿，所以行、总数、`complete` 和不完整的每条原因与一页接一页读出的相同；失败时不再起新请求、通知传输丢掉队列里等着发的（`onHalt`，在失败的那个回合就通知）、在途的等完、报最紧急的错（墙 76 > 另一个登录 79 > 登录失效 77 > 其余，同级取页码最小的页）；每个被检查簿接受的页按页码顺序、一次一页交给 `onPage` 并 `await`（读者慢就不再起新页；被拒的写按一个被拒的页结束读取，排在结束读取的页之后的页一页也不交） |
| 只读命令共用 | `src/read.mjs` | 一次读取的判定（登录、平台拒绝、非 JSON）、应答契约检查（列表字段、总数、行 ID，不符报 `SCHEMA_MISMATCH`）、分页与跨页查重、北京时间日期；`readList` 带 `concurrency`、`onHalt` 和 `--format ndjson` 的流，`concurrencyOption` / `listOptions(opts, { …, concurrency: { max, fallback } })` 只给量过或按页码就能证明安全的命令提供 `--concurrency`（`test/concurrency-option-guard.test.mjs` 核对帮助里写了范围、默认值、量没量过、失败规则） |
| 列表输出 | `src/list-output.mjs` | 列表命令共用的 `--fields`（点路径切列）与 `--format ndjson`（读完一页写一页，最后一行是汇总；出错、信号、读者走了、`--out` 文件的规则），一处实现，经 `src/read.mjs` 的 `readList` 和百应的 has_more 读取器接到命令；结果里行在 `rows` 的命令才提供（`test/list-output-contract.test.mjs` 核对）；与并发翻页同用时行仍按页码顺序、一页一页写，一页的行在路上时不再请求新的页 |
| HTTP 传输 | `src/http-transport.mjs` | 与页面传输同一个 `request()` 结果形状，命令、应答契约、分页原样复用。本地进程用 `fetch` 直发：Cookie 按域名 / 路径 / Secure 匹配，重定向不跟随，非 GET 先取防伪令牌，一次运行内节流（`halt(reason)`：读取失败后队列里等着发的请求答「没发出」、不计数、不再一个个等轮次），应答体有大小上限；「没发出」（发送前的本地拒绝、连接没建成）与「可能已到达」（重置、超时、有 Response 但体读不完）分开，前者不计数；令牌步骤把请求拦下时结果明说请求本身没有发出 |
| Cookie 罐 | `src/cookies.mjs` | Set-Cookie 解析、域名 / 路径匹配（长得像的域名不收）、内存罐；纯函数，不读盘、不联网、不输出值 |
| 会话文件 | `src/session.mjs`、`src/session-chrome.mjs` | 文件格式与读写（0600、`O_NOFOLLOW` 打开后用描述符校验类型 / 属主 / 权限、原子写、外来 Cookie 导出格式导入、摘要不含值）；导出只经 `Network.getCookies` 按站点自己的地址取 Cookie |
| 传输选择 | `src/transports.mjs` | `--transport page\|http`、会话来源（文件 / 现取）、页面专有选项与 HTTP 的冲突检查、`HTTP_UNSUPPORTED`；`api` 的预览也走同一套校验 |
| 身份模型 | `src/identity.mjs` | 会话来源 / 声称 / 平台返回 / 用户期望 / 裁决，按站点的只读身份接口与读取方式（来自页面抓包；2026-09-29 在页面与 HTTP 下各问过一次，都答，[VALIDATION 第十一节](VALIDATION.md)），`compareIdentity`、跨站一致性；见 [IDENTITY-PLAN](IDENTITY-PLAN.md) |
| 身份前置核对 | `src/identity-guard.mjs` | 命令给了 `--expect-*`（或 `DY_EXPECT_*`）且该站点能核对时，在命令自己的请求之前先发一个只读身份 GET，对照期望：`MATCH` 才继续，不符退出 79、问不出来退出 1，命令的请求都不发；挂在 `makeTransport` 上，千川 + `api` 问的是请求里的 `aavid`；见 [IDENTITY-PLAN](IDENTITY-PLAN.md) 第九节 B |
| 风控判定 | `src/risk.mjs` | 验证 / 限流墙：HTTP 429、字节验证头、验证域名跳转（HTTP 传输看保留的 `Location`；页面的 XHR 自己跟随重定向，看最终 `responseURL` 的路径，由 `redirectedTo` 一处给出）、信封 message 的请求级话术。命中即停（退出 76）。跨域的验证跳转在页面里多半被 CORS 变成网络错误、没有 `responseURL`，所以这一支对跨域跳转仍可能看不见（同站的路径规则可见） |
| 请求账本 | `src/ledger.mjs` | `DY_REQUEST_LOG`：每个平台请求一行（路径不含查询串），用于计数 |
| 页面驱动 | `src/page-driver.mjs`、`src/page-driver-page.mjs`、`src/page-driver-labels.mjs`；接线 `src/capture-script.mjs` | 传输层之上的另一个东西：在一个标签页里按脚本点击 / 悬停 / 输入 / 等待，**自己不发任何平台请求**（请求是页面自己发的），也不拦截；`capture --script` 只在 `capture --url` 自己开的后台标签页里调用它，**对每个脚本——步骤只看还是点——都要求 `--block-writes` 已经武装并确认的拦截**（[LOCAL-04](MODULE-MAP.md)；原因：它替页面自己弹出的每个原生对话框作答，页面随后做它自己要做的事，「否」那一支里的写、`alert()` 之后的写只有拦截拦得住），先于拆拦截被叫停（Ctrl-C 的钩子有钟：关标签页的命令约在 `bin/dy.mjs` 给的 4 秒里的第 2.7 秒发出；发出不等于关上：忙着的渲染进程在关闭之后还活约半秒，这期间它发的既没被拦也没被看见）；输出只有计数与固定词，不含页面文字 |
| 命令 | `src/commands/` | `sites`、`doctor`、`api`、`sign-check`、`capture`、`session`（`export`、`status`、`identity`）、`overview`（`products`：跨站只读汇总，见下一行）；具名命令按站点放在子目录（2026-10-08 登记第四批与千川两条读 `plan-product-candidates`、`shop-plan-excluded`、2026-10-09 登记千川整计划编辑五条（`plan-edit-detail`、`plan-edit-products`、`plan-edit-form-aigc`、`plan-edit-qcpx`、`plan-edit-start`）、千川导出文件三条（`report-download-fetch`、`report-file-parse`、`report-export`）、2026-10-09 傍晚登记的批量建计划 `plan-create-batch` 和千川第四批十条（审核与 AI 修复、素材预审、ROI 记录、兄弟计划、最低预算、账户日预算，八读两写）之后共 380 条平台业务命令：261 读、119 写（数法：`SITE_COMMANDS` 里四个平台站点的命令，写＝`options` 里有 `execute`；`session` 的三条和跨站的 `overview products` 不在其中）；写命令默认预览，真实执行过的都在千川：2026-09-30 的测试计划 / 标签 / 基础定向包命令，2026-10-01 第二批的 AIGC、定向包、素材、图文、标签、导出任务命令，和 2026-10-08 至 10-09 的控成本 / 放量计划创建与逐项调整、建后暂停、整计划更新、一条命令导出、批量建计划（对象都是工具自己新建、已清理），见 MODULE-MAP 第十二节） |
| 跨站汇总 | `src/commands/overview/` | `dy overview products`（伪站点 `overview`，与 `session` 并列；[MODULE-MAP BASE-14](MODULE-MAP.md)）：抖店目录 × 罗盘成绩 × 千川选品器按商品 ID（文本）全外连接，三个来源同时读；每个来源就是对应单命令的 `run(opts, ctx, { transport })`，所以行与单命令逐字段相同。文件：`products.mjs`（命令本体：选项、准备、门、停止逻辑、输出）、`products-sources.mjs`（三个来源：用什么选项运行单命令、页大小、不完整的原因）、`products-join.mjs`（连接）。准备阶段先点名缺标签页 / 登录页 / 非期望登录（身份每站一次），再读；每个来源的传输过一个门，看每一个答复，墙 / 登录失效立刻让整个运行停下（每个已准备的传输都 `halt`）、没有结果；行是经营数字，只进 `--out`（0600、仓库外）或 `--print`。页面传输下线上只读运行过（[VALIDATION 第四十一节](VALIDATION.md)）；HTTP 下没跑过 |
| 千川账户上下文 | `src/qianchuan-account.mjs` | 请求以哪个广告账户（`aavid`）和页面版本（`gfversion`）发出、`--aavid` 校验；核心层（身份前置核对）与千川命令共用，命令通过 `commands/qianchuan/common.mjs` 取用 |
| 写入底座 | `src/write-plan.mjs`、`src/write-command.mjs` | 写入的共用流程：预览、比对后再写、**只发一次（基座强制）**、逐目标归因、独立读回、判定与复原信息（`runWritePlan`、`sendWrite`、`writeAttempts`）；写命令的共用件（`makeWriteTransport`、`parseIdList`、`readAgreement`、`identityAdvice`、`mapLimit`、`finishWrite`）。参考实现是 `test/write-reference.test.mjs`；由淘系项目的 `runWritePlan` 改写，四轮独立审查（第四轮及二次修复 R4R-01 以 `b24cd58` 并入）见 [VALIDATION 第十四节](VALIDATION.md) |
| 真实抽样工具 | `tools/live-sample.mjs` | 把已注册的读命令逐条在页面与 HTTP 上各跑一次的串行执行器；默认只打印计划，`--go` 才发请求；只报退出码与请求数，不输出值 |
| 接口目录 | `tools/extract-aming.mjs` | 从阿明参数表生成 `reference/aming-dy-endpoints.json` 与 `docs/ENDPOINTS.md` |

写入的共用流程（预览、发送前复核、只发一次、写后读回、判定）已经在 `src/write-plan.mjs`（2026-09-29 合并）：由淘系项目的 `runWritePlan` 的流程与判定规则改写成本项目的模块，不 import 那边。具名写命令都建在它上面，并随实现注册（2026-09-29 起：不再因为「请求还没在线上抓到」而把写命令留在未注册目录里）：注册只表示选项、帮助和预览可用；请求证据分级（A 线上见过、B 页面前端代码、C 只有路径或猜测）写在每条命令的结果和帮助里，C 级的命令只能预览（`--execute` 被拒），B 级的命令在第一次真实执行前要有用户逐项约定的对象、变化、读回与复原。每条命令的可用程度分四级（已注册可预览 / 执行路径离线验证 / 真实执行授权 / 真实执行并独立读回），见 [MODULE-MAP 第十二节](MODULE-MAP.md)。异步任务的读取与失败后对账（BASE-09）还没有。

## 四、沿用的工具层原则（来自淘系项目）

- 调用方负责业务决策；工具不加预算/ROI 阈值、白名单、重复确认。
- 写入必须带 `--execute`。不带时**不发写请求**：`api` 只打印将要发出的请求，不连浏览器、不联网；基于写入底座的具名写命令的预览会连传输去**读**每个目标的现状（带 `--expect-*` 还会先发一个身份 GET）才能给出「现在是什么、将变成什么」，并在结果的 `request` 里给出将要发出的请求，但不发写请求。
- 每个写请求只发一次，不自动重试；**这由基座强制而不是约定**（2026-09-30 第三轮后）：`sendWrite` 只能在 `runWritePlan` 的 `send()` 里调用，一次运行最多一个写请求（第二个在发送前被拒、整次运行读成 `INDETERMINATE`），`send()` 必须原样返回 `sendWrite` 给它的那个对象，绕过 `sendWrite` 经同一传输发出的请求被记录、读成「可能已发出」，`sendWrite` 的结果是冻结的、发出的请求与 `describeRequest` 的描述逐键比较；模块作者要遵守的全部契约见 [WRITE-PLAN 第四节](WRITE-PLAN.md)。发出后读不懂应答是 `INDETERMINATE`，不是失败。回执不可信时先独立读回再决定，**不按回执重发**。
- 写后读回才下结论：`VERIFIED_SUCCESS` / `ACCEPTED_UNVERIFIED` / `OBSERVED_DESIRED_STATE` / `CHANGED_WITH_SIDE_EFFECT` / `FAILED` / `INDETERMINATE` / `NO_CHANGE_NEEDED` / `STATE_CONFLICT`。
- HTTP 200 不等于业务成功；平台的原话原样返回。
- 退出码：0 成功，1 失败，2 参数错误或发送前本地拒绝，**76 验证 / 限流墙（本项目自己的：停下，不重试）**，77 登录问题（页面停在登录页、重定向到登录页、应答明确说未登录），**79 身份不符（本项目自己的：会话有效，但不是期望的店铺 / 账户；`session identity` 或带 `--expect-*` 的命令的前置核对）**，130 中断。
- 记录脱敏：计划/单元/商品等数字 ID 可以明文；账号标识、店铺名、商品标题、品牌与经营数字不入库。

## 五、真实平台操作的约定

- 抓包与只读探查：已获授权，可以直接做。
- 真实写入：先书面约定对象（ID）、允许的变化、预期读回与复原方式，再在该范围内执行；超出范围才再问。改价、改库存、营销活动、招商邀约、达人联系方式（按次扣额度）属于高风险或对外动作，必须逐项约定。
- 工具打开的后台标签页留着复用；工具不导航、不关闭操作者自己开的标签页。

## 六、HTTP 传输与会话的设计规则

参考淘系项目的 HTTP 传输（不选传输、不回退、不重试、Cookie 作用域、只认拦截结构的风控判定、缺字段不断言原因），本项目独立实现，没有引用那个仓库的代码；淘系用 Python 助手读 Chrome 的 Cookie 库，本项目不这么做。

1. **不隐式回退、不重试**：HTTP 失败按原样报出；页面传输不会顶上来。`DY_TRANSPORT` 只改具名读命令的默认，`api` 要在命令行上写，写命令一律忽略它（`--transport http` 在没有显式 `allowHttp` 的写命令上是用法错误：没有一条命令有 HTTP 写入形态；[VALIDATION 第三十八节](VALIDATION.md)用 `tools/http-write-probe.mjs`（不是 `dy` 命令）对千川计划日预算（`plan-budget` 的请求）这一个写发过一次 HTTP 请求，平台受理并生效，只说明那一个端点）；页面专有的选项（`--no-open`、`--login-page`、`--credentials`）和 HTTP 专有的选项（`--session-file`、`--session-from`）互相拒绝，`--transport` 写错值连 `api` 的预览也报错。
2. **会话来源明确**：会话文件（导出后无需浏览器）或 `--session-from chrome`（这次运行现取）。没有默认的浏览器读取；没有文件也没写 `--session-from` 就是用法错误（2），不悄悄去连浏览器。
3. **凭据边界**：导出只用 `Network.getCookies`，URL 限定为站点自己的源和标签页地址；不读 Cookie 数据库、不读浏览器整库 Cookie。值只存在于会话文件（0600）和运行中的进程内存，只出现在 `Cookie` 请求头里；错误、结果、日志、账本、帮助都不带值（fetch 对非法头值的报错会引用原值，所以传输层从不转述它的报错文字，只取错误码）。文件属主、权限、符号链接在**打开的描述符上**校验，检查与读取之间没有窗口。
4. **Cookie 只发给对的地方**：请求 URL 必须在站点的源（好货另有两个）内，否则发送前拒绝；Cookie 罐按域名 / 路径 / Secure 匹配，重定向不跟随，所以不会因为跳转把 Cookie 带到别处。运行中的 `Set-Cookie` 只更新内存（同名 + 域 + 路径替换，`Max-Age=0` 删除，跨域名的 Domain 属性拒绝），不写回文件。
5. **应答不放宽**：HTTP 200、空正文、缺字段都不是成功，也不是「没有数据」；应答契约与分页完整性检查是命令层的，HTTP 与页面共用。缺字段不断言原因：HTTP 下多一条提示，说明这也可能是接口或会话没接受请求，建议用页面传输对比。
6. **登录判定只认明确证据**：重定向到登录页、平台原话（含已知码，抖店 10008）。裸 401 / 403 不判 77，报 `HTTP_STATUS`（附平台短文本，HTML 和长文本不引）。
7. **风控判定只认拦截结构**：见 `src/risk.mjs`。单对象的业务拒绝（「该商品因风控被拦截」「当前商品已限流」）不算；HTML 页面不按字判（登录页里也有「验证码」）。**命中后本次运行立即停止，调用方不应再对该平台发探测请求。** 这些平台至今没有应答过验证 / 限流（2026-09-29，HTTP 验证 82 个请求，身份验证另有 8 个），标记来自 HTTP 语义和字节验证组件的已知形态，没有观察样本。
8. **不伪装浏览器**：User-Agent 用导出时那个浏览器的，其余是普通 API 客户端的头（`Accept`、`Accept-Language`、`Referer` 为站点根、非 GET 加 `Origin`）；TLS 指纹和 HTTP 版本是 Node 自己的；不发 `sec-ch-ua*`、`sec-fetch-site`、`sec-fetch-dest` 这些浏览器才有的头，Node 的 `fetch` 自带的 `sec-fetch-mode: cors` 和 `Accept-Encoding: gzip, deflate` 照旧发出。风控是否会区分，未知（HTTP 验证的 82 个请求和身份验证的 8 个请求里没有出现过任何拦截）。
9. **计数**：`transport.platformRequests` 是本次运行发出的请求数（含令牌握手），`DY_REQUEST_LOG` 逐个记录；没发出去的（连接被拒、本地拒绝）不计。
10. **发送状态按事实判**：`sent` 只有三个来源——发送前被本地拒绝（非法头、GET 带体，以及照 `fetch` 的做法构造 `Request` 时被拒：`false`）、连接没建成（`ECONNREFUSED` / `ENOTFOUND` / 证书错误：`false`）、其余（`true`，结果未知）。**只要拿到 Response，请求就已送达**，之后响应体读不完是 `incomplete`（`sent: true`，命令报 `ANSWER_INCOMPLETE`，`api` 报 `[OUTCOME_UNKNOWN]`），不能倒回去说「没发出」。计数和账本在**响应头到达时**就写，不等体读完——体读期间被打断的运行也已经发出过这个请求；体读坏了再追加一条 `event: body-incomplete` 的说明行。不从错误的形状（有没有 `cause`）推断，因为对写入说「没发出」比说「可能发出了」危险得多。墙（429、验证头）从状态和头判，体读坏了也照样停。
11. **令牌步骤是另一个请求**：非 GET 请求先取防伪令牌。令牌步骤把请求拦下时，结果是 `sent: false, stage: 'csrf-handshake'`，令牌请求自己的结果放在 `handshake` 里；令牌请求的状态永远不是业务请求的状态。它计入平台请求数并单计 `csrfHandshakes`，账本里 `purpose` 不同；业务请求没发出就没有账本行。
12. **身份不是会话的属性**：会话里保存的 `aavid` 只是声称；工具默认不知道会话属于谁，没给期望的运行 `transport.identity` 写 `NOT_CHECKED`。只有「平台对一个只读身份请求的应答」对照「调用方给的期望」才叫核对过（`dy session identity`，或命令上的 `--expect-*` 前置核对，通过时 `transport.identity` 写 `MATCH` 和核对了哪些字段，不写值），无法核对绝不当通过。期望不从会话文件读。见 [IDENTITY-PLAN](IDENTITY-PLAN.md)。

已知边界与未验证：会话文件能活多久（Cookie 最早到期约 2 天后，但服务端会话可能更短，没有观察过自然过期的应答）；抖店防伪令牌是否必需（发了，没试不发）；`Set-Cookie` 轮换是否会让旧 Cookie 失效（没有观察到）；千川页面版本大改后 `list-required` 请求体是否还接受；期望核对（`session identity --expect-*` 与命令上的前置核对）：`MATCH` 只在 2026-10-01 千川第二批真实执行里跑过（从 02:01 的运行起每条命令都带，期望取自项目自己 2026-09-28 原生抓包里的历史基线，不是用户手给的），`MISMATCH` 从未在真实平台上跑过；四个身份接口在页面与 HTTP 下各只观察过一次；用 HTTP 发写请求（没有设计、没有验证，见 [WRITE-PLAN](WRITE-PLAN.md)）。


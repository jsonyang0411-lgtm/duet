# 写入准备

写命令按业务闭环陆续注册（默认预览，`--execute` 才写；注册不等于可用，每条的可用程度分四级，见 [MODULE-MAP 第十二节](MODULE-MAP.md)）；**真实执行过的写命令只有千川的一部分**——计划、定向包、素材、标签和报表导出任务的命令，在 2026-09-30 与 2026-10-01 的几轮验收里执行，对象都是工具自己新建、已清理；每次都先书面约定对象、允许的变化和复原，经你同意才执行，没有常设授权（清单与证据见 [QIANCHUAN-CRUD](QIANCHUAN-CRUD.md) 和 [HANDOFF 第一节](HANDOFF.md)）；其余的写命令只有离线验证，没有获得真实执行授权。请求证据大多是页面自己的前端代码（B 级）；2026-10-01 的第二批真实执行过的命令另有自己记下的所发请求与应答形状（A 级，已遮，见 QIANCHUAN-CRUD 的「线上形状」）。第二批发出的业务写是 24 个，约定的是 22 个（其中删除复制出的包的 1 个用不上，批准的序列实际要 21 个）：比 21 个多出的 3 个是第 7 次运行的续跑失误造成的（同一张图第二次上传和第二次删除），都是工具自己新建的、带约定名称的对象，都已删除（经过见 QIANCHUAN-CRUD 最后一节）。这里记每个候选写入已经知道什么、还缺什么、怎么预览、怎么独立读回、怎么复原。真实写入前，按 [ARCHITECTURE 第五节](ARCHITECTURE.md) 书面约定对象（ID）、允许的变化、预期读回与复原，再在范围内执行；只发一次，写后独立读回再判定，回执不可信时先读回、不按回执重发。

## 一、`capture --block` 能证明什么

`capture --block <文本>` 在请求离开浏览器前把它截下、完整记录、让它失败。它的范围只有三样：

1. **一个标签页**：命令连着的那一个（`--url` 时是工具自己开的后台标签）。别的标签页、别的窗口发出的请求不拦。
2. **匹配的请求**：URL 含该文本（子串匹配，会多拦：`core_index_v3` 同时拦下了 `summary_core_index_v3`）。页面点保存时如果先调预检、或走另一个路径（例如批量异步接口），不匹配的那些照常发出。
3. **命令运行期间**：命令结束（`--seconds` 到时）后不再拦。

跨进程 iframe 与 worker 发出的请求是否也会被拦，没有验证过。

所以能下的结论只有「被拦下的那些请求没有到达平台」，不能概括成「点保存必然零写入」。为了看清漏过去的请求，`--block` 时输出里有 `notBlocked`：窗口内这个标签页发出、没有被拦的全部非 GET 请求（只列方法与路径）。2026-09-28 在罗盘首页试过：只是打开页面就有 28 个没被拦的非 GET 请求（字节的埋点、SDK、配置与 `select_sso`），所以 `notBlocked` 需要逐个看，里面多数是读或埋点。

用法：期间不在别的标签操作同一后台；结束后逐个看 `notBlocked`，并**独立读回对象**确认它没变。

**还没解决的一点**：写请求的路径不知道时，模式怎么取两头为难。取窄（猜的路径名）可能漏掉真正的写请求——漏掉就是一次真实写入；取宽（整个模块路径，如 `/ad/api/pmc/`）会把页面自己的读也拦下，千川计划表格本身就是 POST `list-required`，表格加载不出来，操作者找不到要拨的开关。拟改为「按方法拦」：页面加载完、表格出来之后才开始拦，这个标签页发出的非 GET 请求一律截下并失败，GET 放行。这样能保证的是「窗口内这个标签页没有非 GET 请求离开浏览器」；用 GET 做写的接口仍拦不住。**这一条已实现（`capture --block-writes`，分支 `w6-block-writes`，已并入 main：`ad55d91`）**：`--arm-after` 秒之后（`[ARMED]` 那一行）才开始拦，这个标签页及其同站框架、专用 worker、自动附着的其他站点 iframe 发出的非 GET 请求一律在离开浏览器前截下、完整记录、让它失败（表单提交答 204），GET 放行。拦不到的会说出来，不会悄悄漏：共享 worker 与 service worker（含窗口内启动又结束的，由浏览器的发现事件逐个记下；origin 是标签页到过的页面、它的框架或与它们同站的都点名）、它打开的窗口、别的标签页、超大请求体、WebSocket 消息进 `blockWrites.uncovered`、`[UNCOVERED]`、`[NOT_COMPLETE]`，漏过去的请求进 `escaped`（退出 1）；`complete: true` 只表示没发现这些，不是保证，用 GET 做写的接口照旧拦不住。不能与 `--reload` 同用（重载会把标签页正显示着结果的表单 POST 原样再发一次）；`--url` 在工具自己开的标签页里抓，结束或被中断时都会关掉它——关之前先让页面带着拦截离开去 about:blank（它的 pagehide / unload 处理函数发的请求被截下、记录），否则这些请求在拦截结束之后才发出去。真实浏览器证据：`tools/capture-e2e.mjs`（自己起一次性的无头 Chrome，不碰 9222；本机回环、http），各行的预期与结果见该分支的提交信息；有头的 Chrome-Debug、https、HTTP/2 没有测过。

**页面驱动接进来之后（`capture --script`，分支 `driver-wiring`，已并入 main）**：驱动让「自己点」成为可能——在工具自己用 `--url` 开的后台标签页里、`[ARMED]` 之后（拦截已武装并确认、没有除打开的 WebSocket 以外的未覆盖项、标签页不在登录页）按脚本点击，被点的按钮发出的写请求照样被截下、记录、让它失败。**对 logout 的补强**（脚本开始运行的那一刻起到拦截结束）：任何方法、路径含 `logout`（不分大小写）的请求，和对本次运行 `--site` 的 `LOGOUT_PAGES` 里页面（抖店「订单报备」，只认浏览器写出来的路径）的导航，在离开浏览器前失败（导航答 204、页面不动）——驱动只拒绝自己认得出的链接、表单与「退出登录」类控件，**防不住一个按钮自己的脚本把标签页送去登出地址**，而 `--block-writes` 放行 GET。这条规则只覆盖 `--block-writes` 暂停的那几类请求（XHR、fetch、ping、other、导航）：从登出地址以别的类型加载的东西（图片、脚本、样式表、字体、媒体、EventSource、prefetch）不在其内（图片真实浏览器里量过：它到达服务器，运行不报告）。驱动还会替页面自己弹出的每个原生对话框作答（默认 `stop` 与 `fail` 答「否」并结束运行；`accept` / `dismiss` 作答并继续），页面随后做它自己要做的事（「否」那一支里的写、`alert()` 之后的写，是页面发的写），所以**每个脚本**——步骤只看的也一样——都要 `--block-writes` 与 `--out`、不能 `--keep-tab`。被打断时，钩子约在 `bin/dy.mjs` 给的 4 秒里的第 2.7 秒把关标签页的命令发出；页面没有离开（浏览器仍把标签页列在原页面上或列成空地址）就先关标签页、拦截仍开着——**发出不等于关上**：忙着的渲染进程在 `Target.closeTarget` 之后还活浏览器的卸载超时那么久（约半秒），这期间它发的既没被拦也没被看见，被告知去 `about:blank` 的标签页事后还留着。这仍不是「零写入」的保证：页面自己的脚本导航、开窗口、下载，驱动只能事后发现并停下；用 GET 做写的接口照旧拦不住；对象有没有变要独立读回。没有对任何真实站点跑过。

## 二、候选写入

**2026-10-01 补记**：下面三个候选是 2026-09-28 的准备记录，「现状」列写的是当时知道的，没有改。千川的启停和预算后来做成了命令 `plan-switch`（`POST /ad/api/pmc/v1/batch_update_operation`）与 `plan-budget`（`POST /ad/api/data/v1/creation/batch_update_budget`），2026-09-30 在工具自己新建的未来开始的测试计划上真实执行并独立读回（[VALIDATION 第二十一节](VALIDATION.md)）。所以表里的「路径不明」「哪个是全域计划的未证实」对这两项已经过时：路径是后来从页面前端代码读到的（B 级），平台接受了工具发的请求，但这不证明页面今天还有那个调用点。抖店库存的写命令（如 `stock-set`）已注册，只有离线验证，没有真实执行过。

### 1. 千川全域计划启停

| 项 | 现状 |
|---|---|
| 读到的状态 | `adOptType`：计划自己的开关，0 开、1 关、-1 未知（前端开关的值就是 `adOptType === 0`）；`operation.optStatusOperation.editable` 为 false 时页面开关锁定，`msg` 是原因。计划状态另看 `adDeliveryType` / `adDeliveryName`（投放中、审核、冻结、预算不足……），不能拿它当开关。见 [VALIDATION 第八节](VALIDATION.md) |
| 写请求 | **未抓到**。前端开关回调走共享 API 模块，包里没有找到明文路径；包里出现过 `/ad/api/pmc/v1/uni-promotion/ad/batch-update-async`，用途未证实。路径不明，所以按路径拦截有漏掉的风险（见第一节「还没解决的一点」）；抓它之前先定拦截方式与约定对象 |
| 预览 | 不带 `--execute` 不发写请求；写入底座的预览会读每个目标的现状（带 `--expect-*` 先发身份 GET），结果里的 `request` 是将要发出的请求，里面的标识（`aavid`、店铺 / 用户 ID 类键的值、文字里 ≥ 6 位的数字串）被遮掉，金额、库存、预算的数字不遮，也没有请求头和 Cookie（见 [ARCHITECTURE 第四节](ARCHITECTURE.md)）；`api` 的预览仍是只打印、不连浏览器 |
| 独立读回 | `qianchuan uni-campaigns --view <product/shop> --bid <custom/nobid>` 中该计划的 `status.switch`、`status.adOptType`、`status.delivery`；页面拨开关后自己会重新拉该计划的详情（前端调用 `{adid, needCanDeliveryVerticalImage}`，路径未定） |
| 复原 | 反向拨回，再读回 |
| 缺的证据 | 本账户所有计划都是开着的（`adOptType` 0、`投放中`），「关」「审核」「冻结」在应答里长什么样只有前端枚举，没有实例 |

### 2. 千川全域计划预算

| 项 | 现状 |
|---|---|
| 读到的值 | `budget`（单位十万分之一元：页面「每日预算」的元数 × 100000，只核对过一个计划），`budgetMode`；`operation.budgetEditOperation.editable` |
| 写请求 | 未抓到。包里出现 `/ad/api/pmc/v1/ad/batch-update-budget`、`/ad/api/data/v1/creation/batch_update_budget`，哪个是全域计划的未证实 |
| 独立读回 | `uni-campaigns` 该计划的 `budget` / `budgetYuan` |
| 复原 | 改回原值，再读回 |

### 3. 抖店库存（高风险，逐项约定）

| 项 | 现状 |
|---|---|
| 读到的值 | `fxg stock` 每个商品与 SKU 的 `totalStock`、`spotStock`、`futureStock`、占用与未占用；SKU 的 `editable`（`forbid_edit` 取反） |
| 写请求 | 未抓到（页面「编辑库存」；阿明 2026-06 表里是 `updateStock` / `modifySku`，当前页面是否仍用未证实） |
| 独立读回 | `fxg stock` 中该商品的 SKU 行 |
| 复原 | 改回原库存，再读回；期间真实下单会改变库存，约定时要写明怎么判定 |

百应（改佣金、启停推广、招商邀约）与抖店营销活动还没有做到这一步。

## 三、HTTP 传输与写入

2026-09-29 起有 `--transport http`（[README](../README.md)、[VALIDATION 第九节](VALIDATION.md)），但**只有读请求在上面验证过**。写入要另议：

**2026-10-09 补记（[VALIDATION 第三十八节](VALIDATION.md)）**：下面「没有任何证据」「从没做过」的句子，读作「除这一次外」——一个探针工具（`tools/http-write-probe.mjs`，不是 `dy` 命令）对千川计划表的改计划日预算这一个写（`plan-budget` 的那个请求）发过**一次** HTTP 请求，不带页面签名、不带防伪令牌（令牌那一步答 200、没有发令牌），平台答 200、`status_code 0`，读到新预算，页面传输的独立读回证实。它只说明这一个端点、这个账户、那一刻；别的写接口、别的账户、以后是否照旧、反复不带签名地写会不会招来验证墙，都没有说明。写入底座照旧拒绝 `--transport http`，没有任何命令有 HTTP 写入形态。

- 上面三个候选的写请求路径都还没抓到，所以谈不上哪种传输能发；抓包仍走页面（`capture --block`）。（这是 2026-09-28 的情形：千川两项的路径后来知道了，见第二节开头的补记；写命令只走页面，HTTP 上的写至今没有任何证据。）
- 页面写请求带页面签名和 `x-secsdk-csrf-token`。HTTP 传输会为非 GET 请求先取防伪令牌，读接口（抖店库存、千川列表）上这样做过；写接口是否接受「无页面签名 + 本地取的令牌」没有任何证据，千川的令牌握手甚至不发令牌。
- `api --transport http` 技术上能发任何请求，但没有任何写接口在 HTTP 上做过，也没有为 HTTP 写入设计「发送前复核、只发一次、结果不明先读回」的流程；这个流程现在有了（`src/write-plan.mjs`，见 [ARCHITECTURE](ARCHITECTURE.md) 与 [VALIDATION 第十四节](VALIDATION.md)）。写入所用的传输：写命令一律不听 `DY_TRANSPORT`，默认只走页面，`--transport http` 是用法错误，除非某条命令在有 HTTP 写入证据之后显式 `allowHttp`；HTTP 上的写至今没有任何证据。传输不进 `--agreement` 文件，结果里的 `transport` 块记着实际用了哪个。
- 写请求上的发送状态规则（2026-09-29 为它准备，不是它的验收）：令牌步骤把请求拦下时，结果是「请求本身没有发出」，令牌请求的状态不是写入的状态；拿到 Response 但体读不完，是「已送达、结果未知」（`ANSWER_INCOMPLETE` / `[OUTCOME_UNKNOWN]`），先独立读回，不重发；只有发送前被本地拒绝、或连接没建成，才是「没发出」。见 [ARCHITECTURE 第六节](ARCHITECTURE.md)第 10、11 条。
- 写入前的身份：会话里保存的 `aavid` 不能当作「以这个账户在操作」的依据。第一条写命令之前，要先用 `dy session identity --expect-shop-id …`（和 `--expect-aavid`）核对。这个命令 2026-09-29 已对四个站点在页面与 HTTP 下各跑过一次（只有 `OBSERVED`，当时没有独立的店铺 ID）。写命令上的前置核对（具名命令与 `api --execute` 的 `--expect-*`，失败即关）2026-09-29 已实现（[VALIDATION 第十二节](VALIDATION.md)、[IDENTITY-PLAN 第九节](IDENTITY-PLAN.md)）；**`MATCH` 在真实平台上的第一次是 2026-10-01 的第二批真实执行**：从 02:01 那次运行起每条命令都带 `--identity-from`（期望取自项目自己 2026-09-28 原生抓包里的历史基线，不是刚读到的应答），带了核对的命令都是 `MATCH`，`MISMATCH` 当时没有在真实平台上见过（2026-10-09 在四个站点各见过一次，退出 79，[VALIDATION 第三十五节](VALIDATION.md)）；02:01 之前的运行（01:20、01:34 启动的）和 2026-09-30 的验收都是 `identity: NOT_CHECKED`（见 [QIANCHUAN-CRUD](QIANCHUAN-CRUD.md)）。核对与写入是两个请求，不是原子的，写后读回仍是判定依据。
- HTTP 的读取可以当独立读回用：写入后用 `--transport http` 读回，对象是否变化不依赖写入所用的页面标签。但两条链路读到同一个账号要靠会话来源保证；工具默认不核对身份，`dy session identity` 已实现，2026-09-29 在四个站点上各用页面与 HTTP 跑过一次，返回的 ID 相同（[VALIDATION 第十一节](VALIDATION.md)、[IDENTITY-PLAN](IDENTITY-PLAN.md)）。

## 四、写模块要遵守的底座契约（2026-10-01 第四轮独立审查之后；写新模块或改旧模块的人逐条对照）

下面每条都由基座的测试强制；main 上的写命令都已经符合。**第四轮起，最要紧的几条不再靠模块接线或自觉，而由运行时保证**（第 5、11 条）：写只能通过 `makeWriteTransport` 造的传输、且只有这次调用的命令行带了 `--execute`（调度器记下的，不是模块手里的 `opts`）才发；读回和发送前重读有没有真的问过平台，基座自己找得到是哪条传输。细节与理由见 [VALIDATION 第十四节](VALIDATION.md) 和评审报告。

1. **`send()` 只做写，且只返回 `sendWrite(…)` 本身**：`send: (accepted) => sendWrite(t, site, request(accepted))`。不要取 `.data`、不要拷贝、不要自己编答案；要把业务拒绝转成逐目标错误，catch 之后转（结果读成 `INDETERMINATE` 并读回，除非只有一个请求且是业务拒绝）。**转换后的答案没有点名的目标不会被读成「已受理」**：基座认定平台拒绝了整个请求，这些目标用平台原话判 `FAILED`（读回与拒绝矛盾则 `INDETERMINATE`），并给一条 anomaly（SV-02）。`send()` 里不要做别的请求（连 POST 形状的读也不要：会被当作写记下，后面的 `sendWrite` 被拒；记下靠的是只有 `sendWrite` 持有的私有标记，不是 `purpose: 'write'` 这个公开的账本标签，F-01）；读放在 `preSendCheck` 里或 `send()` 之外。`send()` 忘了 `await` / `return` 时，运行会等那个请求结束（最长是它自己的超时加 5 秒）再判，所以晚到的墙仍是这次运行的停止（F-05）。
2. **一次运行一个写请求**：要分块就分成多次 `runWritePlan`；同一传输上前一次遇到墙 / 登录后，后面的写在询问传输之前被拒。

   **要在读回之前发的第二个写**（`--pause-after-create`，`src/commands/qianchuan/pause-after-create.mjs`）：第二次 `runWritePlan` 从第一次运行的 `verify` 钩子里起——`verify` 在写应答解析之后、同一事件循环回合里被调用，且在发送的作用域之外，所以允许。代价：第二次运行的请求会推动传输的请求计数，基座「读回问过平台」的检查对第一次运行的读回就不再有牙，命令自己在读回前后比较计数补上（没问过平台的读回不被采用）。第二次运行的 `execute` 取命令的选项值，不写字面 `true`（静态扫描）。
3. **计划**：`desired` 必须给（删除写 `null` 或 `'deleted'`）；`located` 只能是 `true` / `false` / 不给（没找到写 `false`，`row?.found` 这种会给 undefined 的写法入口被拒）；`noChange` 只能是 `true` / `false` / 不给；数必须有限；`previewDetail` 是文字；`idInRequest: true` 表示请求里必须逐位出现这个目标的 ID。
4. **hook 拿到的是冻结的副本**：`accepted` 里的对象不是模块自己的计划对象（按 `p.id` 比较，不要按对象身份）；在 hook 里赋值会抛 TypeError。
5. **读回要真的问平台**：`verify` / `conflictCheck` 要通过 `t` 读（`readJson(t, …)`）；返回缓存或「原样返回 desired」的读回不被采用。**不再要求模块接线**（第四轮，G4-01 / F-02）：`makeWriteTransport` 造的传输登记为「独立」传输，`sendWrite` 把这次写用的那条交给运行，读回前基座把它加进要检查的传输，所以忘了传 `transport: t` / `attempts` 的命令也一样被检查（读回没问过它：`ACCEPTED_UNVERIFIED` 加一条 anomaly）；`conflictCheck` 在发送之前跑，那时还不知道传输，所以 `sendWrite` 发现这次运行依赖了重读、而重读没有走过它要发的这条传输时，在询问传输之前拒发（整批 `FAILED` / `notSent`）。`transport: t` / `attempts: () => writeAttempts(t)` 仍可用（读回走另一条传输时用它，发送前就按老规则判 `STATE_CONFLICT`）。

   **读回可以等一等再读（耐心读回；2026-10-01 第二批真实执行过程中陆续加的（`0c48cbe` 起，见 VALIDATION 第二十三节第 8 点），是千川素材与报表命令共用的模块约定，不是基座强制的）**：真实平台的列表会落后于写入。第二批里这几种写的第一次读回都还是旧状态：图片上传、图片改名、图文新建、图文删除、图片删除（页面自己刷新列表前也等 2 秒）；图片行上的标签 12.5 秒（4 次读）后仍没出现，几分钟后才读到。基座本身不等待（`verify()` 读到什么就判什么），所以证明可能滞后的命令用共享模块 `src/commands/qianchuan/read-back.mjs`（`readPatiently`、`patientVerify`、`watchRefusal`、`READ_BACK_WAITS_MS`）：读回里目标仍是写之前的状态（新建则是新对象的行还没出现）时，等 2.5、4、6 秒再读，**只重复读，写永远不重发**，最多读 4 次（`material-tags-set` 例外：它把自己的 `TAGS_READ_BACK_WAITS_MS`——2.5、4、6、10、15、20、30、30 秒——作为 `patientVerify` 的 `waits` 传入，最多读 9 次、共等 117.5 秒，开始第 4 次等待时在 stderr 说一次，结果另有 `tagsSeen`；只有离线测试）；读回里已经看到变化、或看到的是写之前以外的状态，立刻结束；**平台拒绝了的写**（`send()` 抛出的错误 `kind` 是 `refused`：确定没有东西生效，由 `watchRefusal` 记下）不等；读不了判的目标（`verify()` 的结果里没有它的条目）也不等；读本身抛错（墙、登录、列表变形）就在那里结束，由命令报告。等完之后读到的最后一个结果就是答案：仍是 `ACCEPTED_UNVERIFIED` 的写可能已经生效，要独立读那个对象，不要重跑。结果里的 `reads` 只在读了不止一次时才有。

   等待经 `ctx.sleep` 做，它是测试钩子，与 `ctx.now` 并列（`main(argv, io)` 的 `io.sleep`，没给就是真的等待）；测试的共用运行器 `runCommand` 把命令要求的等待记进返回值的 `waits`、从不真的等。九条命令用它：`asset-upload-image`、`asset-create-atlas`、`material-rename`、`material-delete`、`material-tags-set`、`material-tag-create`、`material-tag-delete`、`report-export-submit`、`report-download-delete`（标签新建、标签删除和报表任务的新建、删除在第二批里各 1 次读就看到了变化，没观察到滞后；它们的等待在变化立刻可见时不花时间）。模块和各命令的测试（`test/qianchuan-read-back.test.mjs` 等）固定这些行为。

   读回说了算的另一面：应答归不到目标上时，判词由读回给。第二批的图片删除三次都是 `OBSERVED_DESIRED_STATE`：应答的 `data.successUris` 以广告主 ID 为键、列表里放 uri，当时的解析没有这样读，应答没能归到那张图上，读回看到图已不在才判；解析后来按抓包改对（`5a52049`），之后没有再真实重跑。
6. **结果**：`platformWrites` 是 0 或 1；`sentAsDescribed`（命令描述了请求、且有请求可能发出时才有）为 `false` 时 `anomalies` 写明哪几处不同（只有键名），**两者现在都在命令的结果里**，`responseUnreadable` 也是（F-07）；`stop.writeSent` 说这次运行里可能已经发出过写（墙由读回遇到时 `requestSent` 是 `false`，`writeSent` 仍是 `true`，SV-06）；`finishWrite` 的 `extra` 里与基座字段同名的键放进 `moduleFields`；命令要把 `finishWrite` 的整个返回值交给 `main`（`printIfOutFails`）。运行的 `anomalies` 也打到 stderr（前 5 条加一行计数，结果里有全部）；目标的 `detail`、每条 anomaly、每条 note 最长 2000 字，每个列表最多 50 条（`currentValue` / `desiredValue` / `restore` 是数据，不截）（SV-12、F-10）；一次预览里没有任何目标会被写（都是没找到或被挡）时，警告行会说出来，退出码仍是 0（SV-07）。
7. **`sendWrite(t, site, req, { nested, okCodes })`** 读 `{ data: { status, msg } }` 或 `{ code: 200 }` 形状的成功应答，与 `readJson` 一样。
8. **`describeRequest`** 是要发的请求本身（`{ method, path, query?, body? }`）；不想印出的值（令牌、签名 URL、店铺相关的值）写占位符（以 `<` 开头、以 `>` 结尾的文字）或整个 body 写 `{ outline: true, … }`；基座只报键名地比较它与发出的请求，文件上传（multipart）不比较。
9. **千川写请求**：带身份核对（`--expect-*`）时，请求里每一处提到账户的地方都必须等于核对问的那个，且至少一处带 `aavid`；`api --execute` 同（第四轮起 `api` 也真的要求至少一处，G4-07）。「每一处」现在包括 query / 表单值 / JSON 字符串值里**本身是 JSON** 的（`filter` 这类字段，最多读四层，更深的算读不懂，G4-06）；URL 路径和请求头里的账户仍然看不见（已知缺口）。**没有 `--aavid` 时，同一个浏览器里有两个以上千川标签对应不同账户，写命令（预览也是）被拒**（用法错误，退出 2）：账户由浏览器列表里第一个标签决定，不能让顺序替人选；同一账户的多个标签、`--aavid` 都不受影响；只读命令照常，并在 stderr 说一次标签数与账户数（只有个数，从不打印账户）（G4-02）。
10. **`mapLimit` 的 `limit` 最多 8**（默认 4）。
11. **运行时记号与静态扫描**：**运行时**：`makeWriteTransport` 把它造的传输登记成「写传输」（`src/write-transports.mjs` 里的 WeakMap，不是传输上的属性，模块设不出来；对外给的登记是冻结的副本，改不了），登记里带着这次调用有没有 `--execute`——**取自调度器记下的命令行，不取自模块手里的 `opts`**（第四轮复审 R4R-01）：`main()` 在模块运行之前，按解析后的选项给这次调用的 `ctx` 记一次（`declareInvocation`，冻结、只写一次，`execute` 必须正好是 `true`），`makeWriteTransport` 读的是这条记录。所以模块给 `execute` 设默认值（`opts.execute ??= true`、`{ execute = true } = opts`）、重建 `opts`（`{ ...opts, execute: true }`）、自己算一个 `execute` 同时交给 `makeWriteTransport` 和 `runWritePlan`，都改变不了「这条传输是为没带 `--execute` 的调用造的」：写在询问传输之前被拒，判为「没发出」（有证据），命令退出 1，`finishWrite` 另给一条 anomaly（结果和 stderr）说命令在没带 `--execute` 的调用里自己决定执行。**`makeWriteTransport` 收到的 `ctx` 不是调度器造的**（手造的，或复制的 `{ ...ctx }`）时，在造传输、读任何东西之前拒绝（`WRITE_PLAN_INVALID`，退出 2）：没有记录就没有命令行可问，不猜。写命令把 `run(opts, ctx)` 收到的 `opts` 和 `ctx` 原样交给 `makeWriteTransport`；自己手造 `ctx` 来测命令的测试用 `test/write-helpers.mjs` 的 `dispatched(ctx, opts)`，它做的是 `main()` 做的那一步。`recordDirectRequests(t)` 不带选项登记的是给预览用的传输（不能写；只有明说 `{ execute: true }` 的才能写，读回独立性照旧默认要求）。`sendWrite` 不是写传输、或这条传输是为没带 `--execute` 的调用造的，就在询问传输之前拒绝，判为「没发出」（有证据）——自建传输、`execute: opts.execute !== false` 这类写法在运行时照样发不出去，不管源码长什么样（F-04）。**绕过 `sendWrite` 的写也一样**：为没带 `--execute` 的调用造的传输，在 `send()` 运行期间也拒绝会改东西的请求（`t.request` 发 POST 之类），在它到达传输之前拒绝、判为「没发出」；只在 `send()` 运行期间，读（GET / HEAD）和 `send()` 之外的 POST 形状的读不受影响。`finishWrite` 只要命令交了 `execute` 这个键（哪怕值是 `undefined`）就对照，不一致写进结果和 stderr。**静态扫描是第二道防线**：写命令（导出 `run` 与 `execute` 选项的模块）以及所有调 `runWritePlan(` 的模块（工厂造的命令也在内，顺着 import 进 `src/` 里除写底座与传输层以外的辅助模块）不得自己造传输、不得自己登记写传输或声明调用（`recordDirectRequests`、`markWriteTransport`、`declareInvocation` 这些名字）、`makeWriteTransport` 的第二、第三个参数必须就是 `opts` 和 `ctx` 本身（不复制、不重建、不折进默认值），也不得换名字或拿着引用用（`import { makeWriteTransport as open }`、`const open = makeWriteTransport`：别名发出的调用没人看得见形状）、不得给 `execute` 赋值或设默认值（`opts.execute = …`、`??=`、`||=`、`&&=`、`{ execute = true } = …`、后来对局部 `execute` 的赋值；给局部 `execute` 或解构默认值写 `false` 不算，给 `.execute` 赋任何值都算）、局部 `execute` 声明只能是选项本身、必须有 `finishWrite(`、`execute` 只能是选项本身或 `false`（字面 `true` 只在模块先读过选项之后、即两步命令的第二步）、不得调网络（`fetch` / `XMLHttpRequest` / `WebSocket`、`http` `https` `http2` `net` `tls` `dgram` `child_process`，带不带 `node:` 都算）。注释由词法分析器剥掉（字符串、模板、正则里的 `/*` 不是注释）。
12. **`sendWrite` 的选项**：`timeoutMs` 是 1 到 2^31-1-5000 的整数毫秒，别的值是 TypeError，在询问传输之前（SV-10 / F-09）。
13. **`--out` 与选项**：写命令（预览也是）拒绝已经存在的文件和与 `--agreement` 同一个的文件（用法错误，退出 2，什么都没做）；`api --execute` 也拒绝已存在的 `--out`；写结果用 `wx` 创建，检查之后才出现的文件不会被覆盖，结果改打到 stdout（F-11 / G4-14）。**选项解析**（所有命令，G4-14）：同一个选项给两次且值不同（`--id A --id B`、`--execute --execute=false`，两种顺序）是用法错误，不再由后一个悄悄取胜；值是这个命令自己的另一个选项（`--out --execute`）也是用法错误，不再把 `--execute` 当文件名、也不再漏掉执行；要给一个长得像选项的值，写 `--out=--execute`。同值重复等于一次，列表选项照旧可重复。
14. **命令崩溃在写之后**：`main()` 在 `[INTERNAL]` 之后也打印失败说明，记过「写请求已交给传输」的运行会多一行「可能已经到达平台，先读回再行动，没有重试」（SV-03）。stdout / stderr 的管道被对方关掉（EPIPE）不再把退出码改成 1；写过的运行的结果改打到 stderr（SV-01 / G4-10）。

**已知限制**：写入发出之后进程被信号结束（SIGINT / SIGTERM / SIGHUP / SIGQUIT）时仍然没有结果 JSON。但写请求在途的那一段有一个中断钩子（第四轮的 SV-04 / G4-16；分支 `interrupt-snapshot`，从 main `c4c0015` 起，**已并入 main**；做法、测试与变异检查见 [VALIDATION 第二十五节](VALIDATION.md)；**这一行从未在真实平台或真实 Chrome 上见过**，只在假传输上被信号触发过）：`sendWrite`（以及绕过 `sendWrite`、经写传输发出的会改东西的请求）在请求交给传输的那一刻往 `src/interrupt.mjs` 的登记里加一个钩子，这次发送结束时取下——应答、超时、墙、登录、抛错、`send()` 忘了 `await` 都一样；一个永远不结束的请求还在途，它的钩子也一直在，请求结束时才取下；发送前就被拒绝、证明没发出的请求不登记。信号落在这一段里，stderr 上 `bin/dy.mjs` 原有的那句 `[INTERRUPTED] stopped; …` 之后多一行快照（只多这一行，退出码仍是 130）：以 `[INTERRUPTED]` 开头，说这次运行有一个写请求在途、可能已被平台应用也可能没有，点名端点（`endpointName`，≥ 6 位的数字串照其他文字一样遮掉）和这一批的目标（发送前被 `preSendCheck` 逐目标拒绝的、被重读挡下的都不在内；计划 ID，平台用另一个 ID 认它时括号里一并写出；最多前 20 个，加总数），说 `This tool made no retry.`、在把这些目标读回之前不要再发（命令自己的读命令，或该对象的列表），并要求读回之后隔几秒再读一次、仍没变就过一阵再读——平台的列表会滞后于写，有的超过十秒（千川素材库就是，见 `src/commands/qianchuan/read-back.mjs`），写后立刻读到没变化不能证明没生效。钩子只打印：不发请求、不读、不碰传输、不写文件，行里没有请求的 URL、体、请求头、Cookie、令牌或页面文字；**ID 是原样印的，不遮**：计划 ID 和平台用来认目标的 ID 按运行持有的样子印出（只清理、截断，不遮数字串；平台的 ID 是平台来的文字），它们是被写对象的 ID（计划、商品、SKU、素材、订单、策略、达人，或命令自己的固定名字、标签名）：计划 ID 在结果 JSON 的逐目标条目里本来就有（`targetId`）；平台 ID 不在条目里（条目没有这一项；只有 `platformIdOf` 与计划 ID 不同的命令才有，如 `fxg stock-set` 里 SKU 所属的商品 ID、千川素材的接口 ID、标签的 `tagId`、加推任务的任务 ID），这一行是它第一次印出来的地方，但它同样是被写对象的 ID。平台来的 ID 是平台写的文字，照样印出（只清理、截断，不加引号）：平台的应答可以在这一行里放进一段话，「这一行没说写入发生过或没发生」只对固定的那几句成立，对 ID 不成立。没有任何已注册的命令把账户、店铺或登录用户自己的标识当作计划 ID（读过调用 `runWritePlan(` 的 55 个模块——共用模块在内——里计划 `id` 与 `platformIdOf` 的来源），**但代码不保证这一点**：底座看不出一个 ID 是不是账户的，以后的命令这样用，快照就会把它印出来。ID 与端点名里的一串连续的控制字符、换行、转义、双向控制符和行 / 段分隔符变成一个空格（CRLF 是一个空格），两端去掉，空白的写 `(blank)`；ID 最长 64 个字符、端点最长 80 个字符，超出的截断并加 `…`（按码点数，不按字形簇：国旗、带肤色的 emoji、带组合符号的字母仍可能被从中间切开；ZWJ 这类格式字符本来就变成空格，ZWJ 连起来的 emoji 序列不会保留）；整行有界，最坏情形（200 个目标，计划 ID 与平台 ID 各 300 个字符，端点 500 个字符）实测 3588 个字符，测试钉的上限是 4000；终端已经没了也不会抛出；`capture` 的钩子和别的命令的钩子一起跑，顺序无关，第二个信号照旧立刻退出。`--pause-after-create` 为它的计划自己登记一个钩子，覆盖从创建请求交出到有一次读回显示计划已关这一段（含创建应答到手、暂停还没交出的那一刻、暂停在途、暂停已答而读回还没显示关），打的是计划可能在开、暂停不会由这个进程发出的那一行。**还缺的**：没有结果 JSON；信号落在这一段**之外**没有快照，只有那句通用的话——写请求交出去之前（预览、重读、发送前的检查）和这次发送的答案到手之后（读回——千川素材一类命令的耐心读回最长等 12.5 秒，`material-tags-set` 的最长 117.5 秒；`asset-upload-image` 的两次运行之间：上传的答案判完、读素材库、绑定请求还没交出；出结果的时候）都是；退出码 130 仍然既盖「写之前停下」也盖「写在途中停下」，所以**没看到这一行不等于没有发出，创建 / 上传类的写在把对象读回之前不要重发**（SAF-1：窗口到答案到手就关；把窗口延到整次运行结束是下一步，没有做）；`api --execute` 不经过写入底座，没有这一行；SIGKILL 无法处理。其余限制：退出 1 既盖「肯定失败」也盖「可能已写」（没有单独的退出码；第四轮在 stderr 与 `stop.writeSent` 里补了说明）；`send()` 之外的「准备步骤」里做的写请求基座分不出来，GET 形状的写（`material-delete` 的 unbind 就是）和绕过传输的页面求值同样不在记录里（F-13）；一次运行只保证一个写请求，同一条传输上按顺序分块时墙会挡住后面的块，并发的多次运行不会（F-14）；`platformWrites` 在 `send()` 没做任何请求就返回时仍保守地记 1（F-15）；「删除」的哨兵是字符串 `deleted`（或 `null`），所以把某个对象改名成字面「deleted」时，读回若查不到该对象会被当成「删除已生效」——要消除得给计划一个显式的删除标记并改动每条删除命令（SV-08，第四轮没做）；词法扫描仍然是词法扫描，运行时记号才是依据；运行时记号防的是「写得松的模块」，不是「存心伪造的模块」——一个模块若自己 import `declareInvocation` 对自造的 ctx 声明、或对传输调 `recordDirectRequests(t, { execute: true })`，运行时拦不住（这两个函数要导出给测试用），只靠扫描点名；`--out` 文件用默认权限创建。

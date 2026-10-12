# 新电脑上手手册

写给在一台**新电脑**上拿到这个项目、要按顺序做完下面这件事的操作者：**识别全部商品和销售数据 → 找出能上计划的商品 → 给选定的商品建千川推广计划 → 逐项调整计划的数值 → 看结果 → 删除**。

写于 2026-10-09，2026-10-10 按第四十三、四十四、四十九节补了 6.10、6.11 与第 11 节（商品乘方的升级 / 切回、乘方计划上的写和直接新建一条乘方计划，现在 383 条平台命令）。对应代码基线：并入 `read-fast` 之后（当时 380 条平台命令，另有跨站的 `dy overview products`，见 3.0；以 `git log` 为准；`read-fast` 起 `compass product-list --all` 在页面传输上默认 4 个页面请求同时在途、新命令 `dy overview products`，见 3.0、3.2；`cdaab42` 起 `qianchuan uni-campaigns` 的每一行带 `stats`，见 4.2、7.1；`ce47f4f` 起建计划和 `plan-edit-products --add` 先读选品器、整计划更新的读回把平台自补的键分开，见 4.3、6.8、6.9；`889f500` 起 `qianchuan plan-create-batch` 给很多个商品一个接一个建计划，见 5.5；`ac67a33` 起 `qianchuan uni-campaigns --scene overall|all` 读商品乘方计划表、列表命令有 `--fields` 与 `--format ndjson`，见 3.1、3.2、4.2），读到 VALIDATION 第四十二节为止（0 节的对账一条、4.2、6.10、6.11 与第 11 节读到第五十一节）。命令行和选项都取自各命令的 `--help`（离线跑的）；「真实跑过」只取自 [VALIDATION](VALIDATION.md)，每条标节号。本文不写店铺的经营数字：商品数、计划数、金额都在你自己的结果文件里，不入库。

## 0. 先读这一节

**每一步写四样**：① 命令行（`<…>` 是要你换成自己的值的占位符）；② 期望输出（用话说）；③ 停止条件；④ 真实跑过吗。

本文每条 `node bin/dy.mjs …` 命令行都由 `test/playbook-commands.test.mjs` 过一遍参数解析（换上编造的值，用一个会报错的传输，什么都不发；第 3.3 节的合并脚本和第 11 节表里的命令名也在其中）：命令的选项一改，这个测试先红，本文跟着改。它**不检查**命令做什么，也不检查数值（预算够不够、日期要在将来）对真实的计划对不对。

**「真实跑过」是什么意思，边界在哪**

- 「线上跑过」是在真实平台上跑过并有记录，后面跟 VALIDATION 的节号。「只离线」是只有离线测试（假平台），没有对真实平台发过。
- 所有线上观察来自**同一个账号**（2026-09-28 至 10-09，登录态中途重新登过几次），每个只是一次观察，不是保证；你的店铺可能不同（例如 放量 要账户在平台的白名单里，改开始日要账户有 `uni_modify_delivery_date`）。
- 所有真实写入的对象都是**工具自己新建的测试对象**：测试计划（名称带「测试」或「DY验收」，用完删除；除第三十七节的一条外，开始日都在将来、建后立即暂停），以及定向包、图片、图文、标签、导出任务（用完也都删了，[第二十三节](VALIDATION.md)）。对象之外：`uni-campaigns` 列得出的 26 条现有计划前后的指纹字段（见 4.2）逐条相同，素材库、标签、图文、定向包、导出任务的总数回到基线；标准推广计划除第四十九、五十一节外没有做过前后对照（那两次前后各读到 0 条，账户里本来就没有）、随心推订单读不到也没有做过前后对照，**不能说它们没动**；商品乘方计划只在第三十七、三十八节比过前后的 ID 清单（都是同一组），第三十九节用 `--scene all` 又读了一次（乘方计划同一组 ID，没有多、没有少）；第四十四节（2026-10-10，两条测试计划升级成乘方又删除）前后各读了一遍 `--scene all`：98 条（全域 24 / 1 / 0 / 1 加乘方 72 / 0）逐条相同（成绩格子不比），没有多、没有少；第四十九节（2026-10-10 早晨，直接新建一条乘方测试计划又删除）前后又各读了 `--scene all`，同样 98 条逐条相同，没有多、没有少；第五十一节（下午，同一种形状的第二次新建又删除）前后同样各读了六个计划列表，98 条逐条相同，没有多、没有少。**一条工具建的放量测试计划开着投了三小时，读作「投放中」、消耗始终是 0，之后暂停、删除（[第三十七节](VALIDATION.md)）；没有观察到工具建的计划产生过消耗**（那条放量计划是唯一开着被量过的；别的测试计划建后即暂停，没有读过它们的消耗），所以「真的投出量」没有被观察到。
- 有几条命令的 `--help` 曾在末尾写着「线上没验过」「从未真实运行」，写的是写帮助时的状态；之后跑过的，帮助现在照 VALIDATION 改过了：`fxg products-tab`（三个页签，第三十一节；页大小 100 在「全部」页签，第三十六、四十一节）、`fxg products`（页大小 100 经 `products-tab --tab all` 量到）、`compass product-list` 的窗口与页签（近 30 天整表和投放商品页签读完整、近 1 天读了第一页，第三十四节；`--all` 四个在途，第四十一节）、`qianchuan plan-product-candidates`（平台照请求应答，第三十四、三十六、四十一节）、`qianchuan uni-campaigns` 帮助里 `stats` 的单位那一段（第三十七节：有消耗的计划上消耗格子的 `value` 与 `valueStr` 之比是 1.000，是元；别的指标没比）、`report-export`（一条命令走完一次，第三十五节）、`report-download-fetch`（取文件的那一步在 `report-export` 里真实跑过一次，单独运行没有）、`tools/with-identity.mjs`（第二十七、三十一、三十四节）、`dy overview products`（页面传输下读过，第四十一节）；这一轮是在并入 `read-fast` 时改的（[VALIDATION 第四十二节](VALIDATION.md)）。`qianchuan plan-create-batch` 与 `tools/http-write-probe.mjs` 里同类的说明在 `ac67a33` 改过。帮助与本文冲突时，以本文和 VALIDATION 为准。

**写命令的共同规则**（源自 [CLAUDE.md](../CLAUDE.md) 和 [WRITE-PLAN](WRITE-PLAN.md) 第四节）

1. **先预览**：不加 `--execute` 的写命令只读、不写，打印「将要写入什么」（结果里 `executed` 为假、`overall` 是 `PREVIEW_ONLY`、每个目标的 `outcome` 是 `PREVIEW`）。读完预览、确认没有被阻断（`blocked`）、身份是 `MATCH` 再加 `--execute`。
2. **只发一次，不重试**：写请求发出后读回再判定，每个目标有自己的 `outcome`。**结果不是 `VERIFIED_SUCCESS` 时先读、不重发**（第 9 节）。退出 1 不等于可以重试。
3. **先约定再写**：真实写入之前，先写下（给你自己或你的负责人）**对象的 ID、允许的变化、预期的读回、怎么复原**。工具不替你做业务决策，不加预算 / ROI 的阈值，也不另外确认；`--from` 可以把「我批准的现状」写进命令，现状变了就不写（`STATE_CONFLICT`）。
4. **每次的 `--out` 要用新文件名**：写命令（预览也算）拒绝一个已经存在的 `--out` 文件。读命令会覆盖。
5. **结果文件放仓库之外**：里面有商品名、销售数字和 ID。建议 `mkdir -p ~/dy-work && chmod 700 ~/dy-work`，并在这个终端里先 `umask 077`，新文件就是 0600。下面的 `--out` 都写 `~/dy-work/…`。
6. **不碰你自己的标签页**：工具只读你已经打开的标签页，需要时在后台自己开一个并留着复用；不导航、不关你的。**不要打开抖店的「订单报备」页：打开它会把抖店会话登出**（[第四节](VALIDATION.md)，工具默认拒绝打开它）。
7. **千川命令要知道广告账户号**：默认取自已打开的千川标签页地址里的 `aavid=…`；那个标签页的地址里没有它就是用法错误，加 `--aavid <广告账户号>`。开着几个不同广告账户的千川标签页时，读命令照旧（stderr 会说一声取了哪个），**写命令被拒绝**，除非用 `--aavid` 指明。下面的千川命令都省略 `--aavid`，需要时自己加。

### 退出码与停止条件（所有步骤通用）

| 退出码 | 意思 | 你做什么 |
|---|---|---|
| 0 | 命令跑完。写命令还要看每个目标的 `outcome` | 读 `overall` 和 `items` |
| 1 | 失败，或请求已交出但没拿到应答，或读不完整 | 先看错误里的 `[代码]` 和结果；**不按退出码重发** |
| 2 | 参数错误，或发送前本地拒绝（什么都没发） | 照错误提示改命令 |
| **76** | **验证码 / 限流墙**（平台说「当前环境存在风险」之类，或页面的验证头） | **立刻停止对该平台的所有请求**，不重试、不换传输；到浏览器里处理验证，过一阵再决定 |
| **77** | **登录失效**（停在登录页，或平台明说未登录） | 在调试 Chrome 里重新登录该站点，`doctor` 看到 `on-site` 再继续；不要重试到成功 |
| **79** | **身份不符**（带 `--expect-*` 时，会话登录的不是你要的店铺 / 广告账户） | 命令自己的请求**没有发出**（只发了那个只读身份请求）。弄清是哪个登录，换成对的登录；**不要改期望去「让它通过」** |
| 130 | 被信号打断 | 写命令先**独立读回**，隔几秒再读，不重发 |

HTTP 200、空正文、缺字段既不是成功，也不是「没有数据」；工具会报 `SCHEMA_MISMATCH` 或 `complete: false`，如实照读。

## 1. 准备（一次性）

### 1.1 项目和 Node

```bash
node --version                 # 要 v22 以上（这套命令在 v24 上跑的）
cd <项目目录>
node bin/dy.mjs --help         # 打印命令清单，说明项目拿对了
```

- 没有第三方依赖，**不需要 `npm install`**。
- 项目的本地仓库没有远端，开发历史没有推送过。把它带到新电脑有两条路，都不带 Git 历史（历史里有一个账号标识，见 [HANDOFF](HANDOFF.md) 第一节 1）：① 2026-10-09 起，私有 GitHub 仓库 `doupi-org/Douyin-engineering` 里有一份**不带历史的快照**（一次快照是主线某个提交的完整文件树，对应哪个主线提交写在快照提交的说明里）；有权限就直接 `git clone` 它，但它可能比原电脑上的主线旧。② 要原电脑上最新的内容：在原电脑的仓库里 `git archive HEAD | tar -x -C <目标目录>`，再拷过去，第三十一节的「新电脑模拟」就是这样做的。**不要把原电脑的 `~/.douyin-engineering/`（会话文件）拷过来**：新电脑重新登录。
- 想先确认项目本身没问题：`npm test`（纯离线，不连浏览器，有防护挡住对 9222 端口和外网的连接；整套八千八百多条测试在这台机器上跑了三分钟上下，别的运行同时在跑时会慢）。
- 期望：`--help` 列出 `sites`、`doctor`、`api`、`sign-check`、`capture`、`session` 和各站点的具名命令，退出 0。
- 真实跑过：第三十一节（`git archive` 出的副本，配空的 HOME，`doctor`、`compass product-list`、`qianchuan aweme-accounts`、`fxg product-counts` 都成功，跑完 HOME 仍是空的）。

### 1.2 启动调试 Chrome

工具通过 Chrome 的调试端口在**你登录好的站点标签页里**发请求（页面 SDK 补签名，登录态不出浏览器），所以要有一个带调试端口的 Chrome，且用**它自己的用户数据目录**（不能是日常用的那个：它是你的日常配置，而且较新版本的 Chrome 在默认数据目录下不认调试端口参数：Chrome 136 起，见 Chrome 开发者博客 2025-03 的《Changes to remote debugging switches to improve security》；这条出自本仓库之外的资料，离线没有再核对）。

```bash
tools/start-debug-chrome.sh --print        # 排练：做全部检查，印出会启动什么，什么都不启动、不创建
tools/start-debug-chrome.sh                # 真的启动（后台，不占终端）
```

- 期望（`--print`）：退出 0，印出 Chrome 路径、`port : 9222 (free)`、用户数据目录（macOS 默认 `~/Library/Application Support/Google/Chrome-Debug`，不存在就写「will be created, mode 0700」）、等端口的时间（`wait : 20 s`）和完整命令行（`--remote-debugging-port=9222 --remote-allow-origins='*' --user-data-dir=… --no-first-run --no-default-browser-check`），最后一行是下一步 `doctor`。真启动后印出 pid，并等端口有人监听才返回（默认最多等 20 秒，`--wait <秒数>` 可改，1 到 600）。
- 它**不会**关掉、停止或碰任何别的 Chrome，不拷贝任何配置目录，不读 Cookie，只创建它被要求的那个空目录（权限 0700；它上面缺的上级目录也会一并建出来）。可用 `--port <n>`、`--user-data-dir <绝对路径>`、`--chrome <可执行文件>`、`--wait <秒数>` 改（端口不是 9222 时，另外 `export DY_CDP_ENDPOINT=http://127.0.0.1:<n>`，脚本会提醒）。
- 停止条件：退出 1＝端口已有监听（输出写明是谁占着：进程名、pid、用户——如果那就是你的调试 Chrome，直接用，不用再启动）或这个目录已被一个在运行的 Chrome 打开；退出 2＝参数错、找不到 Chrome，或目录是 Chrome 自己的默认数据目录（或把它包在里面；符号链接和还不存在的路径都照磁盘解析，**字母大小写不分**：macOS 的磁盘默认不分大小写，`library/application support/google/chrome` 也是 Chrome 自己的目录；Linux 上同样不分，所以一个叫 `Google-Chrome` 的目录也会被拒绝，换个名字即可）；退出 3＝启动了但 `--wait`（默认 20）秒内端口没起来（Chrome 留着），或者 Chrome 一启动就结束了（输出两种情况不同；都给了手动运行的完整命令）。
- 真实跑过：**真实启动过一次**（2026-10-10 02:03，macOS，`--port 9333 --user-data-dir <临时目录>`：退出 0，端口应答（Chrome 154.0.8037.99），用户数据目录建成 0700，随后按进程号结束；同一时刻不带参数的排练因 9222 上已有调试 Chrome 被拒绝——应有的行为；[验证记录第四十六节](VALIDATION.md)）。那个 Chrome 里没有登录，也没有对它跑过 `dy` 命令。离线测试（`test/start-debug-chrome.test.mjs`）有三类：`--print` 排练、各种拒绝，和用**替身程序**（几行 node：记下收到的参数，然后开端口、不开端口或立刻结束，不是浏览器）走一遍真实启动路径——验的是脚本自己的启动参数、文件夹权限、等待与退出码，不说明真实的 Chrome 怎么处理这些参数。它启动的参数和 [参考](REFERENCE.md)「准备」一节的手写命令相同（加了 `--no-first-run --no-default-browser-check`，让新目录不停在 Chrome 的首次运行页）；VALIDATION 里的真实运行是在按那条手写命令启动的 Chrome-Debug（调试端口 9222、单独的用户数据目录）上做的。脚本只在 macOS 上启动过（就上面那一次）；Linux 的路径写了，没在 Linux 上试过（测试里用假的 `uname` 跑过 Linux 那一支的路径判断）；Windows 不支持。

**或者：不另开浏览器，用已经开着的日常 Chrome**（2026-10-10 起）。在它的地址栏打开 `chrome://inspect/#remote-debugging`，打开远程调试（Chrome 144 起有这个开关；Chrome 问是否允许连接时点允许），然后：

```bash
nohup node tools/cdp-relay.mjs >> ~/dy-work/relay.log 2>&1 &   # 常驻中继：它连 Chrome 时 Chrome 弹一次「允许远程调试」，点允许
node tools/cdp-relay.mjs --status                               # "connected": true 就是连上了
export DY_CDP_ENDPOINT=ws://127.0.0.1:9223/devtools/browser     # 之后每条命令经中继走，Chrome 不再弹窗
node bin/dy.mjs doctor --site qianchuan,compass,fxg
```

- **为什么要中继**：这种 Chrome 对**每一条新连接**都弹窗要你点「允许」（Chrome 的设计，没有「总是允许」），而每条 dy 命令都是一条新连接。中继只连一次 Chrome，命令都连中继。Chrome 重启、中继重启（或你在弹窗里点了拒绝）之后，中继会再连一次，你再点一次；`--status` 里 `waitingForChrome: true` 就是在等你点。中继没连上时命令报 `[CDP_UNREACHABLE]`，提示里写着先看 `--status`。
- 也可以不用中继、直接 `export DY_CDP_ENDPOINT=ws://127.0.0.1:9222/devtools/browser`：每条命令弹一次窗。这种 Chrome 不答 `/json/*`（HTTP 404）、不让单独连标签页，所以要用 `ws://…/devtools/browser` 这个写法；还写 `http://127.0.0.1:9222` 时 `doctor` 报 `[CDP_UNREACHABLE] … HTTP 404`，提示里写着该设什么。
- 代价：dy 能操作这个 Chrome 里的**全部**标签页和登录（它只用千川、罗盘、抖店、百应的标签页；缺的站点会在这个窗口里后台新开一个并留着）。不愿意这样，就用上面的启动脚本另开一个。 中继开着时，本机上的其他程序也都能经它连这个 Chrome（Chrome 的弹窗原本挡的就是它们）；网页发起的连接（握手带 `Origin`）和非本机 `Host` 的请求中继会拒绝（[第五十五节](VALIDATION.md)）。**不用时停掉中继。**
- 真实跑过：2026-10-10 在 Chrome 154（macOS）上，直连：`doctor`、`session identity --site qianchuan`（1 个只读请求）、`uni-campaigns --scene all`；经中继：`doctor`、改计划的四条写命令（[第五十三、五十四节](VALIDATION.md)）。手册里其余命令在这种方式下只有离线测试。

### 1.3 在这个 Chrome 里登录

在刚打开的 Chrome 窗口里，登录你要用的后台：**千川**（`https://qianchuan.jinritemai.com/`）、**罗盘**（`https://compass.jinritemai.com/shop`）、**抖店**（`https://fxg.jinritemai.com/ffa/mshop/homepage/index`）。本手册用不到百应。登录一次即可，这个用户数据目录会记住（会话过期时再登）。千川要登进你的**广告账户页**：地址里带 `aavid=…`（广告账户号），千川命令默认用它（见第 0 节第 7 条）；也不要在这个窗口里打开抖店「订单报备」。

### 1.4 `doctor`

```bash
node bin/dy.mjs doctor --site qianchuan,compass,fxg
```

- 期望：JSON，`endpoint`（默认 `http://127.0.0.1:9222`）、`browser`（Chrome 版本），`sites` 里每个站点一行：`tab` 是 `on-site`（有标签页且不在登录页）、`login-page`（停在登录页）或 `none`（没有标签页）；`page` 只有路径（不含查询）；`sdk` 里 `bdms`、`glue`、`fetchPatched` 都应是真。登录过的三个站点应都是 `on-site`。**`on-site` 不证明会话有效**，只有平台的一个应答能证明（第 2 节的身份核对就是）。
- 停止条件：Chrome 没起来或端口不对 → 退出 1 `[CDP_UNREACHABLE]`（回 1.2）；`login-page` → 回 1.3 登录；`none` → 没有该站点的标签页，需要时工具会在后台自己开一个（登录过就直接可用，没登录会停在登录页，命令退出 77）。`doctor` 自己不发任何平台请求，不开标签页。
- 真实跑过：线上跑过（只读本机 Chrome）：[第二、三节](VALIDATION.md)首次，[第二十七、二十九至三十一节](VALIDATION.md)。

### 1.5 开工时常见的几个情况

- **`[TAB_UNRESPONSIVE]`**：Chrome 冻结了一个闲置的、已打开的站点标签页，它没在限定时间内回答读自己地址的请求。工具不唤醒它、不关它、不换别的标签页、也不替你另开。出路：把那个标签页切到前台一次；或关掉**工具自己开的**那个后台标签页，让它重新开一个；或读命令改用 `--transport http`（需要 `node bin/dy.mjs session export` 导出的会话文件；写命令没有 HTTP 形态）。
- **退出 77**：标签页在登录页，或平台明说未登录。到调试 Chrome 里重新登录，`doctor` 看到 `on-site` 再继续。
- **`no advertiser account`**（用法错误，什么都没发）：第 0 节第 7 条。
- 工具默认拒绝打开抖店的「订单报备」页（会登出）；别用别的办法去打开它。

## 2. 绑定账号（每次开工都做）

**为什么**：工具不知道这份登录是谁的。会话里存的 `aavid` 只是声称；平台回答「你是谁」只能当观察，不能当期望。所以**期望值要来自你自己的记录**（你亲眼在后台核对过、记在别处的店铺 ID 和千川广告账户号），**不要把 `session identity` 刚读到的结果拿来当期望**：那样核对永远通过，什么也证明不了。

**做法 A（环境变量，本手册后面的命令都假定做了它）**

```bash
export DY_EXPECT_SHOP_ID=<店铺ID>        # 数字
export DY_EXPECT_AAVID=<千川广告账户号>    # 数字；只有千川命令用它，别的站点会略过并说一声
```

之后每条会发请求的具名命令，都会**先发一个只读 GET 问平台「这份会话是谁」**，对上才发它自己的请求（每次运行多 1 个只读请求）。没设期望的命令什么都不问。也可以逐条用 `--expect-shop-id <n>`、`--expect-aavid <n>`、`--expect-user-id <n>`。千川的广告账户号是平台回显的，所以千川命令要**连店铺 ID 一起给**才有独立证据。

**做法 B（值不进命令行和环境）**：把 `{"shopId":"<店铺ID>","aavid":"<aavid>"}` 写进仓库外、权限 0600 的 JSON 文件（两个字段每个站点都要），用包装器：

```bash
node tools/with-identity.mjs --baseline <基线文件> --site qianchuan -- qianchuan uni-campaigns
```

（做法 A 与做法 B 不要同时用：包装器发现环境里已经有 `DY_EXPECT_*` 会拒绝。）

**先看一眼四个站点各说你是谁（可选，只是观察）**

```bash
node bin/dy.mjs session identity --site qianchuan,compass,fxg
```

- 期望：每个站点一个判词。没给期望时全是 `OBSERVED`（回答了，没拿它对照任何东西）；给了期望：`MATCH`＝对上；`MISMATCH`＝不符；`UNVERIFIABLE`＝没拿到可用的回答或读不到要核对的字段（**绝不当通过**，退出 1）。ID 只显示末三位。
- **79 是什么意思**：会话有效，但登录的不是你期望的店铺 / 广告账户，或各站点互相不一致，或千川回的广告账户不是命令声称的那个。命令自己的请求没有发出。处理：到调试 Chrome 里看登录的是谁，换对；期望值错了就改你的记录，不要「让它通过」。
- 停止条件：76、77、79 立停（`session identity` 停在 76 / 77 时，已问到的站点照常印出）。
- 真实跑过：`session identity` 的 `OBSERVED`：[第十一节](VALIDATION.md)（四个站点，页面与 HTTP 各一次）。`MATCH`：[第二十三节](VALIDATION.md)第 4 次运行起（千川，期望来自历史基线文件），之后第二十七、三十一、三十三至三十五节里带了期望的命令全部是 `MATCH`。**`MISMATCH` / 79**：[第三十五节](VALIDATION.md)，四个站点各跑一条读命令，`--expect-shop-id` 给一个编造的数字，四次都退出 79（`[IDENTITY_MISMATCH] … the request itself was not sent`），请求账本里各只有那一个只读身份 GET，没有回显任何 ID。`tools/with-identity.mjs` 的真实使用：第二十七、三十一、三十四节。

## 3. 识别全部商品和销售数据

目标：一份「抖店里全部商品」加一份「罗盘里每个商品的销售数字」，按商品 ID 合并。**罗盘的商品列表不是商品目录**：哪些商品出现在里面是平台的选择（一次观察里它比抖店「全部」页签少一些，同时又有几个不在「全部」里的商品，[第三十一节](VALIDATION.md)，口径没有核实）。所以必须两边都读，再合并；没有罗盘行的商品没有销售数据，**不能当作销售为 0**（罗盘列表的口径没有核实）。

### 3.0 一条命令读三个来源：`dy overview products`

```bash
node bin/dy.mjs overview products --aweme <抖音号userId> --out ~/dy-work/overview.json
node bin/dy.mjs overview products --window 30d --out ~/dy-work/overview-two-sources-30d.json     # 不给 --aweme：只读抖店和罗盘两个来源，罗盘取近 30 天
```

- 它做什么：三个站点**同时**读——抖店全部商品（`fxg products-tab --tab all`，页大小 100）、罗盘商品列表（`compass product-list --all`，页面传输上 4 个页面请求在途；`--window 7d|1d|30d`，默认 7d；窗口是页面日期选择器给的：截至平台有数据的最后一天，通常是昨天，凌晨平台还没有昨天的数据时是前天；列表先读一次页面的日期配置，这一次读也算在罗盘来源的 `requests` 里）、千川选品器（`qianchuan plan-product-candidates --include-delivered`，页大小 50，**只有给了 `--aweme` 才读**）——在内存里按商品 ID（19 位数字，当文本比）做全外连接。每个来源的块就是那条单命令的行，原样；某个来源读过、没有这个商品，那一块是 `null`（**不是 0**）；没读的来源在行里整个没有这个键。不筛选、不排名、不丢商品。所以一行就回答「这个商品在抖店目录里吗（状态）、罗盘给了它什么销售数字（没有罗盘行不能当销售为 0）、千川选品器说它能不能选、被哪条计划占着」（4.3 的选品器行就在 `qianchuan` 块里）。
- 期望：行是经营数字，所以默认只在终端印表头，行写进 `--out` 文件（0600，仓库外，已有文件不覆盖，`--force` 才覆盖），或加 `--print` 印到终端。表头：`complete`（每个被要求读的来源都 `complete`）、`window`（`kind`、`label`、`dateType`，读了罗盘之后还有罗盘列表实际发的 `begin`、`end`、`latestDate`（平台有数据的最后一天）、`endsYesterday`）、`sources.<站>`（`status` ok / incomplete / failed，`total`、`returned`、`pages`、`ms`、`incomplete` 的原因；千川来源的 `detail.summary` 有 `available`、`unavailable`、`unavailableBecause`、`inShopPlan` 的计数）、`join`（`products`、`inAll`、`pairs`、`onlyIn`、`bySources`，以及同一来源里重复的 ID：`duplicateIds`）、`identity`、`requests`、`ms`。
- 停止条件：墙（76）或登录失效（77）在任何一个站点出现，整个运行立刻停下、**没有结果**（不写 `--out`，已读完的来源也不给；HTTP 下各站传输队列里等着发的请求也不发）；准备阶段先点名没有标签页、停在登录页、`--expect-*` 的身份不符（79），读任何一个列表之前；一个来源普通失败，别的来源的行照给，退出 1；某个来源 `incomplete` 退出 0，看它的原因。加 `--expect-shop-id <店铺ID>`（来自你自己的基线）才核对三个登录是不是同一家店。
- 选项：`--fxg-concurrency`、`--qianchuan-concurrency`（1…4，默认 1，线上没量过）和 `--compass-concurrency`（1…8，页面传输上默认 4，`--transport http` 下默认 1）；`--transport page|http`、`--no-open`；`--out`、`--print`（二者不能同用）。
- 真实跑过：**线上跑过，[第四十一节](VALIDATION.md)**（页面传输，只读，期望来自基线文件，三站身份 `MATCH`）：三个站同时读，一次运行读完并连接，用时是最慢那个来源的（选品器一页接一页约 17 秒，罗盘 8 秒，抖店 10 秒）；每个来源的 `total` / `returned` / 页数与各自单命令相同，**每一块与单命令对同一商品的那一行逐字段相同**；不给 `--aweme` 的两站版也读过。边界：`--transport http` 没跑过（约一百五十个不带页面签名的罗盘列表请求，留到收尾时再定）；墙 / 登录失效的停止行为只有离线证据（线上不能也不该按需触发）；抖店列表与选品器的并行没量过。
- 下面的 3.1 至 3.3 是同一件事的分步做法：单条命令各有自己的选项和边界（罗盘的类目、关键词、其他页签等筛选只有 `compass product-list` 有，总表命令没有）。

### 3.1 抖店：全部商品

```bash
node bin/dy.mjs fxg product-counts --out ~/dy-work/counts.json
node bin/dy.mjs fxg products-tab --tab all --page-size 50 --out ~/dy-work/catalogue-all.json
node bin/dy.mjs fxg products-tab --tab offline --page-size 50 --out ~/dy-work/catalogue-offline.json     # 可选：已下架
node bin/dy.mjs fxg products-tab --tab forbidden --page-size 50 --out ~/dy-work/catalogue-forbidden.json   # 可选：封禁中
node bin/dy.mjs fxg products-tab --tab all --page-size 100 --fields productId,statusName,stockNum --format ndjson --out ~/dy-work/catalogue-columns.ndjson   # 可选：只留 3 列，读完一页写一页
```

- 页大小：上面用 50（`fxg products` 在第九节用 50 页大小读过）；`--page-size 100` 在「全部」页签线上读过整个页签（第三十六、四十一节；命令的上限就是 100，另外两个页签用 100 和更大的页没问过）。`--concurrency <1…4>`（默认 1：一页接一页）让几个翻页请求同时在途，线上没量过，所以默认不开。
- 长列表的 `--format ndjson`（所有列表命令都有；实现、规则在 [参考](REFERENCE.md)「命令」一节）：每读完一页就把这页的行一行一个 JSON 写出去（stdout，或 `--out`——文件 0600），最后一行 `{"_summary": …}` 是结果里除 `rows` 以外的全部（`total`、`returned`、`complete` ……）；读的一方走了（`| head`）读取就停，出错时已写的行留着、最后一行写明失败。不带它时输出和以前逐字节相同。线上：第三十九节读过 `fxg products-tab --tab all --page-size 100 --fields productId,statusName,stockNum --format ndjson | head -n 1`——读的一方收下一行就走，账本里 2 个列表请求，stderr `[OUTPUT_CLOSED]`，退出 1；Ctrl-C 的收尾只有离线测试。
- 期望（`product-counts`）：商品管理页各页签的计数器，用平台自己的名字；`onsale` 是「在售中」页签的数；缺的计数器是 `null` 并列在 `missing`。（其余计数器的含义和单位没有核实，名字原样给出。）
- 期望（`products-tab`）：`tab`、`total`（平台的总数）、`returned`、`pages`、**`complete`**（读完了才是真）、`rows`；每行 `productId`、`name`、`status` / `statusName`（0 在线、1 下线、2 删除）、`checkStatus` / `checkStatusName`（3 审核通过、5 封禁、7 可直接上架……）、价格（平台原值，不换算）、库存、销量。能被选品器选的商品，要求是 `status` 0 且 `checkStatus` 3（在线且审核通过）。
- 停止条件：`complete` 不是真（看 `incomplete` 写的原因，常见的是页数不够：加 `--max-pages`）；`[SCHEMA_MISMATCH]`（已下架 / 封禁中页签里读到「售卖中」的行：页签过滤可能没生效，如实报）；76 / 77 / 79。每页之间不重试。默认每次最多 50 页（`--max-pages`）。
- 真实跑过：`fxg products`（在售页签）：[第七至九节](VALIDATION.md)；`product-counts`：[第二十九、三十一节](VALIDATION.md)；`products-tab` 的 `all` / `offline` / `forbidden` 三个页签：**线上跑过，第三十一节**（三个页签都读完整、没有重复，与计数接口逐项一致）。边界：封禁中页签的计数是 0、读完整（第三十一节），记录没有单独写这个页签读到几行，是否算观察过空页签没有核对；没有测 HTTP 形态；已售罄 / 仓库中 / 草稿箱页签命令不提供。

### 3.2 罗盘：商品列表与销售数据

```bash
node bin/dy.mjs compass product-list --all --out ~/dy-work/sales-7d.json                    # 近 7 天（默认窗口，截至平台有数据的最后一天：通常是昨天，凌晨是前天）
node bin/dy.mjs compass product-list --all --window 30d --out ~/dy-work/sales-30d.json      # 近 30 天
node bin/dy.mjs compass product-list --all --window 1d --out ~/dy-work/sales-1d.json        # 那最后一天（通常是昨天）
node bin/dy.mjs compass product-list --all --tab advertised --out ~/dy-work/sales-advertised-7d.json   # 罗盘页面的「投放商品」页签
node bin/dy.mjs compass product-list --all --fields productId,name,metrics.pay_amt.value,metrics.pay_cnt.value --out ~/dy-work/sales-7d-columns.json   # 只留这 4 列（整表每行有 14 个指标，各带单位、上期值和变化）
```

- 期望：`total`（平台的数）、`returned`、`pages`、**`complete`**、`rows`，另有 `thresholds`（读取时发的异常阈值是抓包值 `captured` 还是店铺值 `shop`）和 `sortedBy`。每行：`productId`、`name`、`tags`、`abnormalStatus`、`tracked`、`fluctuationAnalysis`，和 `metrics`：每个指标 `{ unit, unitCode, value, lastValue, changeRatio }`。**单位**：`fen`＝分（页面显示元，`value / 100`）、`count`、`ratio`＝小数（页面显示 ×100 %）；`changeRatio` 是较上周期的变化（小数），没有时为 `null`；没有数时 `value` 是 `null`（不是 0）。主要指标：`pay_amt_exclude_refund`（退款后用户支付金额，默认排序）、`pay_amt`、`trans_amt`、`pay_cnt`（成交订单数）、`ad_costed_amt`（投放消耗，店铺被投）、`qc_ad_cost`（投放消耗，推商品）、`product_show_ucnt` / `product_click_ucnt`（曝光 / 点击人数）等 14 个。
- 只要几列：`--fields a,b.c` 把每一行切成这些点路径（上面的 `metrics.pay_amt.value` 是指标的值；ID 仍是文字；没有的是 `null`），结果里 `fields` 写出要了哪些列；JSON 输出和 `--format ndjson` 都可以。线上：第三十九节读过 `compass product-list --all --fields productId,name,metrics.pay_amt.value,metrics.pay_cnt.value --format ndjson --out <文件>`——整表一行一个商品，最后一行汇总（`complete` 真），每行恰好这四个键（平铺的名字），文件权限 0600。
- 页大小与并发翻页：罗盘的列表只能 10 一页（第三十六节：20、50、100、200 都被平台拒绝，`st 602`「分页参数错误」），所以整表靠并发翻页变快：**`--all` 在页面传输上默认让 4 个页面请求同时在途**（先读第 1 页拿总数，其余页按页码顺序合并，结果与一个接一个读出的相同）——第三十六节用临时脚本量过 4 个在途 9.4 秒、8 个在途 6.4 秒，逐页串行约 39 秒；并入后的命令本身第四十一节线上读过：整表读完整（`--concurrency 1` 一个接一个读出同样的行、同样的顺序，逐行逐字节相同）。`--concurrency <1…8>` 改并行数；`--transport http` 下默认一个接一个（HTTP 下并行没量过，传输自己的请求间隔仍起作用）。某一页出错时不再起新请求（HTTP 传输队列里等着发的也不发），在途的等完，报最紧急的错（墙 > 另一个登录 > 登录失效 > 其余）。
- 窗口：`7d`＝近 7 天（`date_type` 21，默认）、`1d`＝最后一天（20）、`30d`＝近 30 天（23）；都**截至平台有数据的最后一天**（通常是昨天；凌晨平台还没有昨天的数据时是前天）。命令先读一次页面日期选择器的配置（`GET /compass_api/config_center/data_range_v2`，`data_type shop_product_list`，路径 `/shop/commodity/product-list`；一个请求，先于任何别的请求），窗口按选择器自己的规则取：配置给了该类型的区间（`min_date` … `max_date`，两头都有且不是 0）就用它，否则就是截至配置的 `max_date` 的 1 / 7 / 30 天。结果的 `window` 写 `begin`、`end`、`latestDate`、`endsYesterday`、`from`；窗口不在昨天结束时 stderr 多一行 `[WINDOW_NOT_YESTERDAY]`，这不是故障，是平台还没有昨天的数据。（2026-10-10 凌晨 02:04 一次真实运行暴露了旧版的假设：旧版把窗口一律算到昨天、不读配置，平台答 `st 100008`「日期校验失败」；现在的读法同一个凌晨 02:34 在线上跑过一次：近 7 天整表，窗口 2026-10-02 … 2026-10-08，完整，[第四十六节](VALIDATION.md)。）日期配置读不出来（错误、墙、登录失效、结构变了）时整次运行在发任何列表请求之前结束，带它自己的错误，**不会退回「昨天」**，也不重试。不加 `--all` 只读第 1 页（10 个商品）。`--all` 一页接一页读到平台的总数，**一次运行最多 500 页**（5000 行）；读不全时 `complete` 为假，`incomplete` 写明原因，并在 stderr 打一行 `[INCOMPLETE]`。任何一页出错（拒绝、墙、登录、结构变了）整次运行以无行结束，不重试。
- 「投放商品」页签（`--tab advertised`，罗盘页面上的页签名）：它列出的商品和千川计划占用的商品不是一回事（第三十四节一次对照：这个页签的商品里只有一部分在现有千川计划里），见第 4 节。
- 停止条件：`complete` 不是真；`[SCHEMA_MISMATCH]`（包括日期配置既没有 `max_date` 也没有该类型自己的区间：页面那时没有日期可问，命令也不问）；76 / 77 / 79（日期配置的读上也可能是它们）。整表读完需要的时间随商品数而定：4 个在途时第三十六、四十一节观察是十秒上下，一个接一个是半分钟量级（第三十一节约 39 秒，第四十一节约 31 秒）。
- 真实跑过：**线上跑过**。默认近 7 天整表 `--max-pages` 读完（不同商品 ID 数等于总数、`complete` 真）：[第三十一节](VALIDATION.md)；`--window 30d --all`、`--window 1d`、`--tab advertised --all`：[第三十四节](VALIDATION.md)；先读日期配置的窗口（凌晨平台还没有昨天的数据时）：02:34 近 7 天整表（[第四十六节](VALIDATION.md)），05:22 在整套罗盘读命令的抽样里又读了一次，默认参数、只读第 1 页（日期配置，再第 1 页），退出 0，窗口 2026-10-02 … 2026-10-08（[第四十八节](VALIDATION.md)）。边界：罗盘其余页签（全店成交 TOP20、商品卡 TOP20、近 7 天上架、关注商品……）、其余筛选（类目、关键词、售卖类型、载体、异常筛选）、排序、HTTP 形态都没有在线上跑过。

### 3.3 合并

**`overview products`（3.0）已经做了这件事**：按商品 ID 文本合并，缺的来源是 `null`、不是 0，同一来源里重复的 ID 留第一行并写在 `join.duplicateIds` 里，任何一个被要求读的来源不 `complete` 时表头的 `complete` 就是假（行仍然给，原因在 `sources.<站>.incomplete`）。这一节原来有一个手写的小脚本，只合并 3.1 与 3.2 各自存下的两份文件；有了这条命令（线上读过，第四十一节），那个脚本去掉了。要自己合并时记住三条：ID 是 19 位数字，必须按文本处理（被 JSON 当成数字读进来会丢位）；没有罗盘行的商品**没有销售数据，不能当作销售为 0**；两边都 `complete` 才合并。


## 4. 哪些商品能上计划

建计划前先弄清四件事：用哪个抖音号、哪些商品已经被现有计划占着、选品器认为哪些商品能选、有什么副作用。

### 4.1 抖音号

```bash
node bin/dy.mjs qianchuan aweme-accounts --out ~/dy-work/awemes.json
```

- 期望：这个广告账户的创建页提供的抖音号（是不是所有绑定的抖音号，命令的帮助写着没有核实），每行 `userId`（**建计划的 `--aweme` 用它**）、`name`、`uniqueId` / `showId`、授权类型（官方 / 自运营 / 合作达人……）和授权状态、起止时间。多个抖音号时 `--aweme` 选哪个由你定。
- 停止条件：76 / 77 / 79；某个抖音号的授权不够，后面的选品器和建计划会把原因写出来。
- 真实跑过：线上跑过：[第十六节](VALIDATION.md)（抽样），[第三十一节](VALIDATION.md)（真实账户读到了绑定的抖音号）。

### 4.2 现有计划占着哪些商品（`uni-campaigns` 默认只列全域表，`--scene` 选表）

```bash
node bin/dy.mjs qianchuan uni-campaigns --out ~/dy-work/plans-before.json
node bin/dy.mjs qianchuan uni-campaigns --scene overall --out ~/dy-work/plans-overall.json   # 商品乘方计划表（另一张表）；--scene all 两张表一次读出
```

- 期望：四个视图各一个 `listings` 项——商品自选 × 控成本、商品自选 × 放量、全店托管 × 控成本、全店托管 × 放量，每项有 `total`、`returned`、`complete`、`rows`。每行一个计划：`id`、`name`、`marGoal`、`smartBidType`（7＝放量）、`status`（`switch` 是计划自己的开关，`delivery` 是平台的投放状态，`diagnosis` 是投放诊断）、`budget` / `budgetYuan`、`budgetMode`、`roi2Goal`（放量没有）、`startTime` / `endTime`、`products`（`id`、`name`），和从 `cdaab42` 起的 `stats`（计划表里按计划的消耗、成交等数字，见 7.1）。把它存下来：它是你的**基线**，建、改、删之后用它对账。
- **对账比的是指纹字段，不是整行**：`name`、`marGoal`、`smartBidType`、`budget`、`budgetMode`、`roi2Goal`、`startTime`、`endTime`、`products`（只比商品 ID）和 `status.switch`——验收运行器（`tools/acceptance-qc-run1.mjs` 的 `fingerprint`，第二十一节）比的就是这些，即名称、类型、出价方式、预算、预算模式、ROI、起止日期、商品、开关（后几节的记录列字段时有的少列了预算模式，以运行器为准）。`stats` 随消耗变化，`modifyTime`、`status.delivery`、`status.diagnosis` 平台自己会变，**都不比**。下文说「与基线逐条相同」，指的就是这些字段。
- 要点：同一个抖音号下，同一个商品不能同时在两个同类的全域推商品计划里；全店托管计划里的商品，新计划会把它**接管**过来。
- **`uni-campaigns` 默认只列全域计划表里的计划（上面四个视图）。** 账户里可能还有「商品乘方」计划（页面叫「综合营销」，`adlabScene` 为 1，在另一张表、另一个页面里）：`--scene overall` 读那张表，`--scene all` 两张表都读（先全域的四个、再乘方的两个）。第三十九节在线上读过：页面与 HTTP 都答；每行 `adlabScene` 读作 1、`scene` 是 `overall`；乘方表只有控成本计划（`--bid nobid` 与乘方是用法错误）、每页最多 100 行；`list-optional` 不问，所以 `status.diagnosis` 是空，`stats` 默认是乘方页自己的列（商品自选 30、全店托管 14：综合营销ROI `total_prepay_and_pay_settle_overall_roi2_1h`、综合成本、净成交金额等；乘方计划的目标是和综合营销ROI 比的，[第五十八节](VALIDATION.md)），`--overall-columns cost` 才是只有一个成绩 `stat_cost_for_roi2` 的原请求；`complete` 是对那张表 `list-summary` 的总数而言（结果的 `completeMeans` 写明）。乘方计划照样占着商品（`existingPlans.overall`，[第三十六节](VALIDATION.md)），所以对账分两种：默认的四个视图只覆盖「列得出的全域计划」；要把乘方计划也比，基线用 `--scene all`。**哪个商品被占用了，仍以 4.3 的选品器为准。** 乘方计划上真实执行过的写，有两次：第四十四节（2026-10-10 凌晨，在两条工具自建、升级成乘方的测试计划上；账户的乘方表是 React 页）：`plan-budget`（300→400）、`plan-roi`（2.5→2.6）、`plan-rename` 各在一条乘方计划上一次，`plan-delete` 一个请求删两条乘方计划，都是 `VERIFIED_SUCCESS`；第四十九节（2026-10-10 早晨，在一条用 `plan-create-overall-product` 直接新建的乘方测试计划上，6.11）：同样的 `plan-budget`、`plan-roi`、`plan-rename` 各一次，`plan-delete` 单独删这一条，都是 `VERIFIED_SUCCESS`（第五十一节下午又一条这样新建的乘方测试计划上，`plan-delete` 单独删了一次，`VERIFIED_SUCCESS`）；**`plan-switch` 没有在乘方计划上执行过**（约定里故意不做；第四十九、五十一节 `--pause-after-create` 两次发的暂停是它「关」的那个体，平台受理并生效，「开」没有）。`plan-switch`、`plan-budget`、`plan-roi`、`plan-delete` 对乘方计划按**账户的乘方表**发请求体（6.10：这个账户的 `pmc_overall_list_v2` 为真，发的是 React 乘方表的体，包括 `plan-budget` 没有 `AdsData` 的体——账户的开关 `pmc_overall_edit_budget_upgrade` 为真时页面用的另一个包里的编辑器，它的请求在 React 远程的代码里找到了），`plan-rename` 发同一个体并多一条说明，`boost-start` / `boost-stop` 发同一个请求并多一条说明（页面入口对到了页面代码）；`plan-edit-schedule`、`plan-edit-aigc`、`plan-edit-hours` 挡下乘方计划（乘方表没有这些入口）。**除第四十四、四十九节那几条外，这些都只有离线验证**（`boost-start` / `boost-stop`、2–10 个乘方计划的预算 / 开关都没跑过），第一次真实写入先对一条工具自建的乘方测试计划做（6.10）；把一条全域 · 控成本计划升级成乘方、再切回的两条命令也在 6.10，第四十四节真实执行过。
- 页大小：`--page-size` 是每个请求的行数，默认 20（页面自己的），命令最多收 100；第三十六节试过 50 和 100，平台都答了（各是一个只读请求）。
- 停止条件：`complete` 为假；`[SCHEMA_MISMATCH]`；76 / 77 / 79。
- 真实跑过：线上跑过，四个视图的页面传输：[第七、八节](VALIDATION.md)，之后几乎每次真实写入前后都读（[第二十三、二十八、三十一、三十三、三十五节](VALIDATION.md)）；`--scene overall|all`（页面与 HTTP）：[第三十九节](VALIDATION.md)。`--transport http` 下诊断标签读不到（`list-optional` 要页面签名）。

### 4.3 选品器：哪些商品能选

```bash
node bin/dy.mjs qianchuan plan-product-candidates --aweme <抖音号userId> --out ~/dy-work/candidates.json
node bin/dy.mjs qianchuan plan-product-candidates --aweme <抖音号userId> --keyword <商品ID或名称> --include-delivered   # 查某一个商品
```

- 期望：推商品全域创建页「添加商品」抽屉的内容，一页一页读（`--page-size` 只能是 10 / 20 / 30，默认 30；第三十六节在平台上试过 50 可用、100 和 200 被拒，`status_code 90001`，命令目前只收页面自己的这三个值）。每行：`productId`、`name`、价格、库存、`available`（页面自己的规则判定能不能选）、`unavailableBecause`（`gray-out` / `existing-plan` / `roi2-limit` / `channel-unavailable` / `shop-authorization`）、`reason`（页面写在这一行下面的原话）、`inShopPlan`（真＝选它会把它从店铺的全店托管计划里接管过来，那个计划随后停止投放它）、`existingPlans`……。**默认只列「未投放」的商品**（页面上「只看未投放商品」是勾上的）；`--include-delivered` 取消勾选，`--keyword` 按名称或商品 ID 搜。
- **一次看全部**：3.0 的 `overview products --aweme <抖音号userId>` 给每个商品一块 `qianchuan`（就是这里的行，`--include-delivered` 整库、页大小 50），所以「哪些商品能选、哪些被哪类计划占着」可以和抖店状态、罗盘销售数字放在同一张表里看（表头 `sources.qianchuan.detail.summary` 有计数）；下面的命令用来查某一个商品、或只要选品器这一个来源。
- 选商品：要 `available` 为真；不想动全店托管计划，再要 `inShopPlan` 为假。**`--include-delivered` 整库读一遍**（每个不可选的商品带 `existingPlans`：哪一类计划占着它，乘方计划是 `overall`，第三十六节整库读完过一次）是知道「哪些商品被占着」的办法。
- **建计划的命令现在自己先读选品器**（`qc-create-precheck`，`ce47f4f`；预览也读）：`plan-create-uni-product` 对计划里的每个商品各读一次选品器的标记，决定之前一次、发送之前再一次（N 个商品，预览多 N 个只读请求，发送的运行多 2N 个）。选品器标为不可选的商品**阻断**这个计划：写着页面的原话和占着它的计划（控成本 / 放量 / 乘方），什么都不发；选品器里找不到商品、应答形状不对、这个账户或抖音号的抽屉是另一套请求，都**停下**，不当作没问题；被全店托管计划占着的商品**不阻断**（页面允许选），页面那句「…全店托管计划将停止投放该商品」写在 `platformEffects` 和发送前的 stderr 里（发送前的第二轮才发现被它占着、而第一轮没标出的，停下，`STATE_CONFLICT`，什么都没发，重跑）。`plan-edit-products --add` 对要加的每个商品同样先读；`plan-create-batch`（5.5）的每个目标就是这样的一次运行，每个目标的预览都读（[第三十八节](VALIDATION.md)：三个目标的选品器读数都是可选）。线上：[第三十七节](VALIDATION.md)的两次预览——一个可选的测试商品 `PREVIEW`、没有阻断；一个被乘方计划占着的商品（第三十六节那一个）预览行 `blocked`，原话「商品选择器不可选 …：当前商品在该抖音号下已存在商品乘方计划」，什么都不会发。**没有在线上见过**：被全店托管计划占着的商品、店铺授权缺失的商品。此前对被同类全域计划占用的商品，一次真实创建曾被平台以 `3001` 拒绝（同抖音号 × 商品已有互斥的计划；记在[证据明细](QIANCHUAN-EVIDENCE-2026-09-30.md)的表里，[第十七节](VALIDATION.md)只写了「2 次明确拒绝」）——这个检查就是在发送前回答它。你仍然可以用上面的命令事先挑商品。
- 停止条件：`[SCHEMA_MISMATCH]`（应答缺页面需要的字段，不当空列表）；`NOT_MODELLED`（不是抖店账号的广告账户，或这个抖音号只是联盟达人：页面走另一套，命令不建模）；76 / 77 / 79。
- 真实跑过：**线上跑过，[第三十四节](VALIDATION.md)**（一个抖音号，前三页，每页 30 行；另外按商品 ID 搜了两个测试商品，都找到、可选、没有已有计划、没有置灰原因、有库存）。这个请求此前只有页面代码证据，这次平台照此应答。边界：只读了一个抖音号；「只看未投放商品」滤掉什么是推断；达人账户和联盟达人抖音号没做。

### 4.4 全店托管计划的排除商品

```bash
node bin/dy.mjs qianchuan shop-plan-excluded
```

- 期望：照第三十四节，在那个账号上这条命令**退出 1，`[SCHEMA_MISMATCH]`**：全店托管计划的详情和列表行里都没有 `blockedProductIds` 这个键（5 个请求之后停下），命令如实说「排除情况未知，不当作没有」。也就是：**现在读不出全店托管的排除名单**。
- 要点：选品器不知道哪些商品被你从全店托管里排除了；挑商品前，自己在千川后台看一眼全店托管计划的排除商品。
- 真实跑过：线上跑过一次，结果就是上面这个（[第三十四节](VALIDATION.md)）；没有看到过带这个键的应答。

### 4.5 平台推荐的商品（可选）

```bash
node bin/dy.mjs qianchuan guide-products --out ~/dy-work/guide-products.json
```

- 期望：千川引导页推荐的商品，每行带平台建议的 ROI 目标（下限、上限、代码）。只是平台的建议，工具不会替你应用。
- 真实跑过：[第十六节](VALIDATION.md)（抽样）、[第三十一节](VALIDATION.md)（读到一批推荐商品，其中一部分已在现有计划里）。

### 4.6 建计划会动到别的东西（先想清楚）

这是页面自己对话框的话，命令的 `platformEffects` 会重复：**全域计划会让平台暂停与它互斥的标准推广计划；会终止小店随心推订单，终止后不可恢复；全店托管计划里的商品会被新计划接管**。工具**读不到**小店随心推订单（四个 PC 后台都读不到，只在抖音 App 里）。所以第一次练习，选一个**不在任何现有计划里、罗盘近 7 天投放消耗（`ad_costed_amt`、`qc_ad_cost`）为 0、没有成交、在售且审核通过、选品器可选**的商品。这个筛是验收时的做法；命令本身只替你做选品器那一项（4.3），罗盘消耗、成交和现有计划的筛要你自己做。

## 5. 建计划

**创建命令（`plan-create-uni-product`）一次一个计划**。新计划按平台自己的规则开始投放，**会花预算**。第一次练习：名称带「测试」、开始日放在将来、`--pause-after-create`、用完删除。

### 5.1 控成本计划

先预览：

```bash
node bin/dy.mjs qianchuan plan-create-uni-product \
  --name "<测试计划名>" --aweme <抖音号userId> --product <商品ID> \
  --bid custom --budget <日预算，至少 300> --roi <ROI目标> \
  --start <开始日 YYYY-MM-DD，将来> --end <结束日 YYYY-MM-DD> \
  --qcpx off --aigc off --pause-after-create \
  --out ~/dy-work/create-preview-1.json
```

- 选项：`--product` 可以给最多 30 个，逗号分隔；`--bid custom` 是控成本（默认）；`--budget` 控成本 300 起、放量 30 起，最多两位小数；`--roi` 控成本必填（0.01 到 10000，最多两位小数）；平台对账户给了 ROI 上限时，超过上限的目标在发送前被挡（结果的 `caveats` 会说上限有没有查到）；`--start` / `--end` 必须**同时给或同时不给**，日期单独写时开始是当天 00:00:00、结束是当天 23:59:59（`--end 2026-10-07` 含 7 号）；`--qcpx on|off` **必填**（智能优惠券；`off` 是放弃平台补贴）；`--aigc auto|off`（默认 `auto`＝页面给这个账户设的，新建的控成本计划通常 AIGC 本来就开着；`off` 建成就关）。名称最多 50 个汉字，创建前会做页面自己的重名和敏感词检查。
- 期望（预览）：**读了、没写**。结果里 `executed` 为假、`overall: PREVIEW_ONLY`、`platformWrites: 0`、目标 `outcome: PREVIEW`；有 `request` / `bodyPreview`（将要发的请求，账号被遮）、`platformEffects`（第 4.6 节那些副作用）和检查结果。预览会发若干只读请求（账户信息、白名单、抖音号、商品详情、选品器、重名检查、风控检查）；一次完整的创建运行总共十几个平台请求（第二十一节量到 12 个，第二十三节 14 个，含读回），加上选品器之后每个商品再多 2 个（决定之前一个、发送之前一个；第三十七节一次预览是 11 个只读请求）。被页面规则挡下的目标是 `blocked`，写着页面的原话（例如账户不在 放量 白名单、ROI 超上限、名称重复、选品器不可选）。
- 停止条件：预览读成 `blocked` 就别加 `--execute`，先解决原因；选品器标为不可选的商品，预览就是 `blocked`（4.3）；被全店托管计划占着的商品不阻断，只在 `platformEffects` 和发送前的 stderr 里告诉你它会被接管（4.6）；风控检查被拒 → 退出 76（没有创建计划），**停止对千川的所有请求**。

确认没问题，同一条命令加 `--execute`（`--out` 换一个新文件名）：

```bash
node bin/dy.mjs qianchuan plan-create-uni-product … --pause-after-create --execute --out ~/dy-work/create-run-1.json
```

- 期望：**两个写**——创建，然后在创建应答一点名新计划时**立刻**发一次暂停（就是 `plan-switch --to off` 发的那个请求，在任何读回之前），然后读回。`platformWrites: 2`，`items` 里先是创建、后是暂停，各有判词；`overall: VERIFIED`，退出 0；`created.adId` 是新计划的 ID（**记下来，后面都用它**）；`wayBack` 给了暂停和删除这个计划的现成命令；`pauseAfterCreate.planState` 是 `off`，`pauseAfterCreate.timings` 是毫秒（创建请求到应答、应答到暂停被平台应答、应答到读回显示已关）。
- 停止条件：
  - 退出 1，stderr 出现 `[PLAN_IS_ON]` 或 `[PLAN_MAY_BE_ON]`：计划可能在开着。**不要重发创建**；按输出给的确切命令用 `plan-switch --id <计划ID> --to off` 暂停（暂停不是重发创建）；创建应答没点名计划 ID 的，先用计划名在 `uni-campaigns` 里找。
  - `[PAUSE_NOT_CLEAN]`：暂停的应答不清楚，但读回显示已关；这个写**没有被证实**，退出 1。
  - 创建丢了应答（`INDETERMINATE`）：计划可能已建成，先 `uni-campaigns` 按名字找，**不要再创建一次**。
  - 76 / 77 / 79。
  - 创建被平台拒绝：`FAILED`，如实带平台的话，不重试。
- 真实跑过：**线上跑过**。控成本创建：[第二十一节](VALIDATION.md)（两条）、[第二十三节](VALIDATION.md)（`--aigc off`）、[第三十三节](VALIDATION.md)、[第三十五节](VALIDATION.md)、[第三十七节](VALIDATION.md)（带选品器检查），这些节里的创建都是 `VERIFIED_SUCCESS`（2026-09-30 另有一次被平台以 3001 拒绝：同抖音号 × 商品已有互斥的计划，记在[证据明细](QIANCHUAN-EVIDENCE-2026-09-30.md)的表里，[第十七节](VALIDATION.md)只写了「2 次明确拒绝」）；[第三十八节](VALIDATION.md)又用 `plan-create-batch`（5.5）一次建了三条。**`--pause-after-create`：第三十五节、第三十七节各一次，第三十八节三次（批量里的三个目标）**，都是开始日在将来的控成本计划：创建与暂停两行都 `VERIFIED_SUCCESS`，`planState` 是 `off`。本机时钟量到的时间：创建请求到应答 2036 毫秒、应答到暂停被平台应答 343 毫秒、应答到读回显示已关 1277 毫秒（第三十五节）；应答到暂停被平台应答 524 毫秒（第三十七节）；385、477、527 毫秒（第三十八节的三个目标）。也就是说，计划从创建应答到暂停被应答之间（五次观察，343 到 527 毫秒）开关是开着的；开始日在将来时平台预期不会在这段时间投放，这是预期，不是观察（5.3）。边界：开始日在将来的计划上才跑过；这个选项在 放量、直播、全店托管上只有离线验证。

### 5.2 放量计划

```bash
node bin/dy.mjs qianchuan plan-create-uni-product \
  --name "<测试计划名>" --aweme <抖音号userId> --product <商品ID> \
  --bid nobid --budget <日预算，至少 30> \
  --start <开始日> --end <结束日> --qcpx off --aigc off --pause-after-create \
  --out ~/dy-work/create-nobid-preview-1.json
```

- 区别：**不给 `--roi`**（放量没有 ROI 目标，给了是用法错误）；`--bid nobid` 只对平台白名单里的账户可用（`get-whitelist` 的 `hitProductNobidAllowList`），别的账户这个目标被挡；放量会多读 `get-suggested-budget`、`get-suggested-estimate`（权益预估）。预览与执行的输出同 5.1。
- 真实跑过：**线上跑过，[第三十三节](VALIDATION.md)**：一条放量计划，预算、无 ROI、开始日在将来、智能优惠券关、AIGC 关，创建 `VERIFIED_SUCCESS`，随后暂停、改预算、删除也都是（暂停用的是单独的 `plan-switch --to off`）。账户在放量白名单里。又一条（[第三十七节](VALIDATION.md)，2026-10-09 下午）：日预算 30（平台最低）、开始日当天、`--qcpx off --aigc auto`（放量在这个账户上不允许 AIGC，预览读到 `aigcAllowed` 为假），创建 `VERIFIED_SUCCESS` 之后**保持开启**：读作「投放中」，消耗始终是 0（三小时、142 次读取），之后暂停、删除都是 `VERIFIED_SUCCESS`。边界：`--pause-after-create` 在放量计划上没有跑过。

### 5.3 不给 `--start` / `--end` 会怎样

两个都不给＝**从现在起长期投放**。计划一建成就在平台规则下开始花钱。`--pause-after-create` 会在创建应答之后立刻发暂停，但计划从被建出来到暂停落地之间的投放没有被排除：命令读不到平台的创建时间和停止投放的时刻，读回显示开关是关，说明的只是开关是关，不说明没有出过一个曝光。**这种用法（从现在起、加 `--pause-after-create`）从没有真实跑过**（第三十五节边界：那会真的投放）。开始日在将来的计划，预期平台按排期不会在开始日之前投放——这是预期，不是观察：此前的真实测试计划（第十七、二十一、二十三、三十三、三十五、三十七、三十八节）里，除第三十七节那条放量计划外，建成时开始日都在将来、建后立即暂停（第二十一节的 A 还短暂启动过；第三十八节批量建的三条带着 `--pause-after-create`），记录里没有读过它们的消耗或成交，所以「没有投放」没有被量过。第三十七节的放量测试计划开始日是当天、**开着**：读作「投放中」，三小时里消耗始终是 0——这只是一个没花钱的观察（商品没有成交历史，分不出是不起量还是别的原因），不能当成「开着也不会花钱」。命令不依赖也不检查这一点。只给其中一个是用法错误。

### 5.4 建完读一遍

```bash
node bin/dy.mjs qianchuan uni-campaigns --view product --bid custom --out ~/dy-work/plans-after-create.json    # 放量计划用 --bid nobid
node bin/dy.mjs qianchuan plan-edit-detail --id <计划ID> --out ~/dy-work/edit-detail-1.json
```

- 期望：`uni-campaigns` 里多出新计划一行（名称、预算、ROI、起止日、商品、`status.switch` 为 `off`）；其余计划的指纹字段（见 4.2）与基线逐条相同。`plan-edit-detail` 读这条计划在编辑表单里的样子：设置、商品和创意个数、16 个权限标志，和 **`editForm.rebuildable`**（后面「整表」类的调整命令能不能重建这条计划的表单）及 `reasons`（不能的原因：放量、全店托管、自选素材……）。
- 真实跑过：`uni-campaigns`：同 4.2；`plan-edit-detail`：**线上跑过，[第三十五节](VALIDATION.md)**（一条控成本测试计划，可重建，平台允许编辑）。

### 5.5 一次建很多个：每个商品一条计划（`plan-create-batch`）

要给很多个商品各建一条计划时，不必把 5.1 一条条敲一遍：`plan-create-batch` 把 `plan-create-uni-product` 对每个目标各跑一次。**每个目标就是那条命令的整个运行**——同样的读、同样的页面规则（选品器检查也在里面）、同样的请求、同样的读回，什么都没有加、没有改、没有放松；批量只管次序、节奏和停在哪里。

```bash
node bin/dy.mjs qianchuan plan-create-batch \
  --products-each <商品ID>,<商品ID>[,<商品ID>…] --name-template "<测试计划名>{n}" \
  --aweme <抖音号userId> --bid custom --budget <日预算，至少 300> --roi <ROI目标> \
  --start <开始日 YYYY-MM-DD，将来> --end <结束日 YYYY-MM-DD> \
  --qcpx off --aigc off --pause-after-create \
  --out ~/dy-work/batch-preview-1.json
```

不加 `--execute` 是预览：读完每个目标的预览、确认都能建、身份是 `MATCH`，再同一条命令加 `--execute`（`--out` 换新文件名）。

- 目标有两种写法，可以并用（计划文件里的目标在前，展开出来的在后），**一次至多 20 个**（这个上限是判断，不是平台的限制：每个目标都是一次真实创建，回头路只有删除，而删除不可恢复；要建更多就跑更多批）。① `--products-each` 加 `--name-template`：每个商品一个目标；名称模板里 `{productId}` 是商品 ID、`{n}` 是它在列表里的序号（二者至少要有一个）；`--aweme`、`--budget`、`--qcpx` 必填，控成本要 `--roi`，`--start` 与 `--end` 同时给或同时不给——就是 `plan-create-uni-product` 同名选项的规则。② `--agreement <文件>`：`{ "targets": [ { "name", "aweme", "products", "bid", "budget", "roi", "start", "end", "qcpx", "aigc", "note" }, … ] }`（也可以是 JSON 数组），每个目标有自己的值，ID 写成文本。名称在整批里不能重复，一个商品只能在一个目标里；名称在平台上是否已被占用，由每个目标自己的检查去读。
- 一次运行怎么走：参数先查，错了什么都不发（退出 2）；广告账户只解析一次，所有目标都用它；读一次账户的计划配额；**先把每一个目标都预览一遍**（什么都不发；选品器、重名、风控的检查都在里面），预览到这里为止；加了 `--execute` 时，只有每个目标都能建、配额又不拦才开始，否则**什么都不发**，把每个原因说清（`[BATCH_REFUSED]`，退出 1）；开始之后一个接一个地建（间隔 `--wait-between` 秒，默认 2.5，0 到 60，最后一个之后不等），每个目标把自己的检查再做一遍，只发一次、不重试，读回，带了 `--pause-after-create` 就紧接着暂停并读回。
- **停在第一个不是已验证成功的目标**（创建或暂停没读回成，或发出的请求和预览的不一样，或这次运行报告了异常）：它后面的目标是 `NOT_ATTEMPTED`（一个请求也没发），退出码非零，总判词不会是 `VERIFIED`（最好也只是 `UNCERTAIN`）。墙（76）、登录失效（77）、身份不符（79）立刻停，退出码就是它们。退出 0 只在每个目标都是已验证成功（`CREATED` 或带暂停的 `CREATED_AND_PAUSED`）时。
- **`--pause-after-create` 是强烈建议的**：不带它，没有将来开始日的目标从计划存在的那一刻起就按平台规则投放，批量里没有任何东西会去暂停它（预览和执行都会说是哪几个目标）。
- **什么都不会自动清理**。结果里：`exists`（已经有的计划和各自的状态）、`wayBack`（暂停、读、删除的现成命令，和给 `plan-delete --agreement` 的约定文件内容 `deleteAgreements`：每个计划的名称作守卫，每个文件至多 10 个）、`goOn`（没做的目标，已写成可以存成计划文件、用 `--agreement` 接着跑的内容——**用它，不要再用原来的文件**，已经建出来的名称被占了。接着跑时，原来带了 `--pause-after-create` 的要再带上（计划文件里没有这个选项，不带就没人暂停那些没有将来开始日的目标），**不要**再带 `--products-each`、`--aweme`、`--budget` 这一族描述目标的选项：目标的值已经在文件里，没有 `--products-each` 时这些选项是用法错误（结果里 `goOn.how` 从 `ac67a33` 起就是这样写的：计划文件加不描述目标的选项，不带 `--products-each`、`--name-template` 和紧凑写法的取值选项））、`batchSummary`（建了几个、暂停了几个、没试几个、停在哪个），每个目标一块（`targets`），里面是单条命令对它的整个结果。批量被打断时，stderr 多一行：到现在建成了什么、没试什么、该用什么命令。
- 配额：命令读账户的计划配额（`qianchuan quota` 的两个请求），在两个读数一致、总数不是 0、目标数超过剩余时拒绝整批；**这是标准推广计划的配额，全域计划占不占它没有确立**（2026-09-28 的抓包里账户有全域计划而已用配额读 0），所以读不出或读数对不上时不拦，只记在结果的 `batch.quota`。
- 只走页面传输（`--transport http` 是用法错误）。
- 停止条件：同 5.1；`[BATCH_REFUSED]`＝整批没开始；停在中间的批量按 `exists` / `wayBack` / `goOn` 处理，先读已有的计划，**不要把整批原样再跑一遍**。
- 真实跑过：**线上跑过一次，[第三十八节](VALIDATION.md)**：三个目标（两个批准过的测试商品和一个选品器确认可选、没有任何已有计划的商品），控成本、开始日在将来、`--qcpx off --aigc off --pause-after-create`。预览：三个目标都是 `WOULD_CREATE`，选品器读数都是可选，身份 `MATCH`，配额读数只作说明、没有拦。执行 57 秒，写 6 个：三条计划逐个建成并暂停，三个目标都是 `CREATED_AND_PAUSED`，6 行全是 `VERIFIED_SUCCESS`；创建应答到暂停被应答 385 / 477 / 527 毫秒；七次身份核对全是 `MATCH`。清理：`plan-delete --agreement`（三个目标、各带名称守卫）**一个请求删了三条**，三行都是 `VERIFIED_SUCCESS`（`--id` 给两个 ID 的批量删除在第二十一节做过）。对账：列得出的现有计划的指纹逐条相同，商品乘方计划是同一组 ID，没有残留的测试计划。边界：只跑过这一批三个目标，全是控成本、开始日在将来、带 `--pause-after-create`；**中途停下的路径（`NOT_ATTEMPTED`、`goOn`）、放量的批量、没有开始日的目标、`plan-create-batch --agreement` 的目标文件、超过三个目标的批量，都只有离线验证**。`--help` 末尾和文件头原来写着从没在真实平台上运行过，`ac67a33` 已改成这一条里的边界。


- **乘方计划的批量（`qianchuan plan-create-batch --scene overall`，[第五十九节](VALIDATION.md)）**：和上面同一个命令、同一套规则（先预览全部、逐个建、遇到第一个没成功的就停、不自动清理、至多 20 个），每个目标是 `plan-create-overall-product` 原样跑一遍。紧凑形式：`node bin/dy.mjs qianchuan plan-create-batch --scene overall --products-each <商品,商品> --aweme <抖音号> --name-template '<名称{n}>' --budget 300 --roi 2.5 --qcpx off --aigc off --start <日期> --end <日期> --pause-after-create`（先不带 `--execute` 看预览）；计划文件形式 `--agreement plans.json`，每个目标 `{ "name", "pairs": ["<商品>:<抖音号>", …] 或 "product"＋"aweme", "budget", "roi", "qcpx", "aigc", "start", "end" }`。**不读配额**。每个目标的读回要等新计划出现在乘方表里、总数追上来，一个目标可能要一两分钟，N 个目标就是 N 倍。**真实跑过**（[第五十九、六十节](VALIDATION.md)）：紧凑形式两个目标、各一个组合、建后暂停；计划文件两个目标（`pairs` 与 `product`＋`aweme` 两种写法）；计划文件一个目标两个组合；两个目标之间的 Ctrl-C / SIGINT（0.1 秒内退出 130，结果里说清目标 1 已建、目标 2 没开始，什么都不自动清理）；**没跑过**：两个以上目标、中途被平台拒绝、创建进行中的中断。批量停下时看结果里的 `exists` 和 `wayBack`：可能在开着的计划会写明「可能开着」和怎么找、怎么暂停。
## 6. 调整每一个数值

一条计划的各项数值，各有各的命令。下表一次看全；「放量」一列说放量计划有没有这个值的命令。

| 数值 | 命令 | 控成本 | 放量 | 线上 |
|---|---|---|---|---|
| 开关（启动 / 暂停） | `plan-switch` | 有 | 有（暂停跑过） | 第二十一、三十三节 |
| 名称 | `plan-rename` | 有 | 命令不拒绝；放量上没跑过 | 第二十一、三十三节（控成本） |
| 日预算 | `plan-budget` | 有 | 有（最低 30） | 第二十一、三十三节 |
| ROI 目标 | `plan-roi` | 有 | **没有**（放量没有 ROI 目标，命令挡下） | 第二十一、三十三节（控成本） |
| 结束日 | `plan-edit-schedule --to <日期>` | 有 | **没有命令**（命令挡下放量计划） | 第二十一、三十三节（控成本） |
| 改成长期 | `plan-edit-schedule --to long-term` | 有（有副作用，见 6.6） | **没有命令** | 第三十三节（控成本） |
| AIGC 开 | `plan-edit-aigc --to on` | 有（只开不关） | **没有命令**（被挡） | 第二十三、三十三节（控成本） |
| AIGC 关 / 开 | `plan-edit-form-aigc --to off` / `on` | 有 | **没有命令**（被挡） | 第三十五节（只跑了关） |
| 智能优惠券 | `plan-edit-qcpx --to on` / `off` | 有 | **没有命令**（被挡） | 第三十五节 |
| 开始日 | `plan-edit-start` | 有（要白名单） | **没有命令**（被挡） | 第三十五节 |
| 商品增删 | `plan-edit-products --add` / `--remove` | 有 | **没有命令**（被挡） | 第三十五节 |
| 删除 | `plan-delete` | 有 | 有 | 第二十一、二十三、三十三、三十五节 |

放量计划因此只有：开关、名称（没验过）、预算、删除。结束日、长期、AIGC、智能优惠券、开始日、商品增删，放量计划都没有命令路径（[第三十三节](VALIDATION.md) 2026-10-09 更正过原来把两种计划写成同样范围的句子）：第一次验收时读 26 条现有计划的详情，2 条放量计划的 AIGC 权限标志读作不可编辑（[VALIDATION](VALIDATION.md) 第二十二节；第二十三节第 5 点的表里 `plan-edit-aigc` 一行写成了「平台又不让放量计划被编辑」，另见 [QIANCHUAN-CRUD](QIANCHUAN-CRUD.md) 第二批的表和 [HANDOFF](HANDOFF.md) 第四节第 2 项）——**那是从 AIGC 这一个标志推出来的，不是平台对放量计划的规则**：页面对放量商品自选计划是开着编辑表单的，2026-10-09 读到账户的放量计划 `operation.editOperation` 允许编辑（只有会话笔记，VALIDATION 没有单独记）；编辑表单类的命令照旧挡下放量计划，原因是这个工具没有造放量那条表单路径（权益预估、`deliveryExtra`），不是平台不让；预算这类行内编辑可以（第三十三节在放量计划上改过预算）。全店托管计划、推直播间计划、乘方计划也不在这些命令的范围里。

每条写命令都先不加 `--execute` 预览；`--from` 写上你批准的现状，现状变了就不写。下面每条只写加 `--execute` 之前的命令行，预览读成「将要写入」再加。几个计划要各自不同的值时，用 `--agreement <文件>`（格式在每条写命令的 `--help` 里）。

### 6.1 开关

```bash
node bin/dy.mjs qianchuan plan-switch --id <计划ID>[,<计划ID>…] --from on --to off --out ~/dy-work/switch-1.json    # 暂停
node bin/dy.mjs qianchuan plan-switch --id <计划ID> --from off --to on --out ~/dy-work/switch-2.json              # 启动
```

- 一次最多 10 个计划（一个请求，平台按目标给判词，工具逐目标读回）；超过 10 个是异步命令 `async-plan-pause`，没真实用过。一次只能一个方向。
- 期望：`overall: VERIFIED`，每个目标 `VERIFIED_SUCCESS`；读回里 `status.switch` 是 `off` / `on`。
- **启动前**平台自己的预检会被问一次：预检不是通过的计划不启动（`STATE_CONFLICT`，带平台的话），因为页面会让运营确认「启动会改变什么」（可能删掉计划里的商品和素材），要到页面里确认。启动一个全域计划会让平台暂停同抖音号下互斥的标准计划、终止小店随心推订单（不可恢复）；**暂停**也有页面警告，暂停不会恢复被启动暂停掉的计划。**开着的、开始日已到的计划，启动就是花钱**。
- 真实跑过：第二十一节（单条暂停、批量暂停两条、单条启动——启动的是未来开始的测试计划，预检通过，读回为开，随后又暂停）；第二十三节；第三十三节（控成本与放量的暂停）；第三十七节暂停过一条开了三小时、读作「投放中」的放量测试计划（消耗 0）。对有消耗的在投计划没写过。

### 6.2 名称

```bash
node bin/dy.mjs qianchuan plan-rename --id <计划ID> --from "<现名称>" --to "<新名称>" --out ~/dy-work/rename-1.json
```

- 一次一个计划；最多 100 个加权字符（一个汉字算 2）、不能有表情符号、首尾不能有空格。重名和敏感词由平台判，答案原样带回。
- 期望：`VERIFIED_SUCCESS`，读回名称是新的，预算 / 模式 / 出价方式 / ROI / 开关没变。
- 真实跑过：第二十一节、第三十三节（控成本）。放量计划上没跑过。

### 6.3 日预算

```bash
node bin/dy.mjs qianchuan plan-budget --id <计划ID>[,<计划ID>…] --from <现预算> --to <新预算> --out ~/dy-work/budget-1.json
```

- 一次最多 10 个；`--to` 是元，最多两位小数。页面的规则只作参考，由平台判：控成本不低于 300 元、放量不低于 30 元，改动幅度控成本不低于 100 元、放量不低于 10 元（Codex 那一轮真实运行里，300 改 301 被平台拒绝，「单次修改预算幅度不能低于100.00元」，读回没变，见 [QIANCHUAN-EVIDENCE](QIANCHUAN-EVIDENCE-2026-09-30.md)）。每日预算模式以外（总预算、7 日周期预算）的计划被挡。
- 期望：`VERIFIED_SUCCESS`，读回预算是新的；应答若说「异步处理」（`isAsync`），读回可能还是旧值，隔一阵再读，不重发。
- 真实跑过：第二十一节（单条、批量两条）、第三十三节（控成本与放量各一条，都改了一次）。

### 6.4 ROI 目标

```bash
node bin/dy.mjs qianchuan plan-roi --id <计划ID> --from <现ROI> --to <新ROI> --out ~/dy-work/roi-1.json
```

- 一次一个计划；`--to` 不低于 0.01、低于 10000，最多两位小数。放量计划没有 ROI 目标，被挡（`FAILED`，什么都没发）。页面按平台建议的上限校验，这条命令不校验，平台判。
- 真实跑过：第二十一节、第三十三节（控成本）。

### 6.5 结束日

```bash
node bin/dy.mjs qianchuan plan-edit-schedule --id <计划ID> --from <现结束日> --to <新结束日> --out ~/dy-work/schedule-1.json
```

- `--to` 是 `YYYY-MM-DD`（北京时间，不早于今天，要晚于计划的开始日），写入的是那天的 23:59:59。一次最多 10 个。只对商品自选的控成本计划；放量、推直播间计划被挡。读回比的是日期。全店托管页签的计划命令分不出来（页面那个页签没有这个入口），**只给商品自选计划的 ID**。
- 真实跑过：第二十一节（测试计划的结束日改一天）、第三十三节。

### 6.6 改成长期，以及它对「还没开始」的计划做什么

```bash
node bin/dy.mjs qianchuan plan-edit-schedule --id <计划ID> --to long-term --out ~/dy-work/schedule-2.json
```

- **对一条还没开始的计划改成长期，平台会把它的开始日改成写入的那一天**（页面把长期叫「从今天起长期投放」）。第三十三节的真实运行：一条暂停着的、开始日在 10 天后的控成本测试计划，改成长期后，长期生效，开始日同时变成了当天；判词是 `CHANGED_WITH_SIDE_EFFECT`（预览先给了警告），读详情：开关仍是关，预算、长期、名称都对。**如果那条计划的开关是开着的，它会立刻开始投放（花钱）**（这是 VALIDATION 的推断：那条测试计划当时是暂停的，没有试过开着的）。所以：先暂停，或者干脆用结束日而不是长期。
- 复原：`restore` 里只写回结束 / 长期，**开始日被挪了不会还原**，要还原开始日用 6.8 的 `plan-edit-start`（要白名单）。
- 真实跑过：线上跑过一次，[第三十三节](VALIDATION.md)（上面这条）。

### 6.7 AIGC 动态创意

```bash
node bin/dy.mjs qianchuan plan-edit-aigc --id <计划ID> --to on --out ~/dy-work/aigc-1.json                       # 开（旧路径，只能开）
node bin/dy.mjs qianchuan plan-edit-form-aigc --id <计划ID> --from on --to off --out ~/dy-work/aigc-2.json       # 关（经编辑表单，也能再开）
```

- `plan-edit-aigc` 只能开，只对控成本计划；新建的控成本计划通常 AIGC 本来就开着，这时命令是 `NO_CHANGE_NEEDED`、一个写请求都不发。`plan-edit-form-aigc` 经编辑表单的整计划更新请求，开或关都行，要先 `plan-edit-detail` 看 `editForm.rebuildable` 为真；只对商品自选的控成本计划（放量、乘方、全店托管、自选素材 / 标题、排除素材都被挡），账户要在 AB 参数 `qianchuan-product-roi2-aigc-default-open` 的版本 1。合作达人、政媒号等抖音号的 AIGC 开关被页面锁住，命令照页面挡下。
- 页面自己的怪事：运营每次在页面里打开 AIGC 关着的计划的编辑表单，页面都会自动把它打开（直到运营放弃）；这里关掉的计划在页面里会显示为开。
- 期望：读回 AIGC 是新状态。`plan-edit-form-aigc` 的读回比 adDetail 的每个字段：平台自己会变的路径单列（`readBack.derived`，见 6.9），其余变了的才是 `CHANGED_WITH_SIDE_EFFECT`（`readBack.unexpected` 点名；见第 9 节）。
- 真实跑过：`plan-edit-aigc --to on`：第二十三节（`VERIFIED_SUCCESS`，第一次真实发出）、第三十三节；第二十一节那次是 `NO_CHANGE_NEEDED`。`plan-edit-form-aigc --to off`：**第三十五节**，读回为关，判词 `CHANGED_WITH_SIDE_EFFECT`（写后那一次读回里多出 `audience.age / audienceType / district / locationType` 四个键，约 20 秒后另行读取已不在，其余没变）。读回改进（`qc-edit-readback`，`ce47f4f`）之后，**第三十七节**在另一条计划上又关了一次：`VERIFIED_SUCCESS`，这次写后的读回里没有出现第三十五节那组 `audience.*` 临时键。`--to on` 这个方向没有跑过。

### 6.8 智能优惠券、开始日、商品增删（编辑表单的整计划更新）

这三条加 AIGC 的 `plan-edit-form-aigc` 走同一个请求 `POST /ad/api/creation/v1/ad/update`：命令先按页面的做法**重建整张编辑表单**（读 adDetail 和页面的其他读），先不改再改，比较两份请求体只差在要改的键上，才发出。发送前再读一次计划，必须与建表单时一样。**写前先 `plan-edit-detail`**：`editForm.rebuildable` 为假（放量、全店托管、自选素材、权限标志为假……）就别往下做，`reasons` 写着原因。

```bash
node bin/dy.mjs qianchuan plan-edit-qcpx --id <计划ID> --from off --to on --out ~/dy-work/qcpx-1.json           # 智能优惠券 开
node bin/dy.mjs qianchuan plan-edit-qcpx --id <计划ID> --from on --to off --out ~/dy-work/qcpx-2.json           # 智能优惠券 关
node bin/dy.mjs qianchuan plan-edit-start --id <计划ID> --from <现开始日> --to <新开始日> --out ~/dy-work/start-1.json
node bin/dy.mjs qianchuan plan-edit-products --id <计划ID> --add <商品ID>[,<商品ID>…] --out ~/dy-work/products-1.json
node bin/dy.mjs qianchuan plan-edit-products --id <计划ID> --remove <商品ID>[,<商品ID>…] --out ~/dy-work/products-2.json
```

- **智能优惠券**：`off` 就是页面问的「确定放弃智能优惠券专属的平台补贴吗？」，加 `--execute` 就是确认。优惠券由平台出资。页面每次打开表单会把关着的优惠券自动打开，这里关掉的计划在页面里会显示为开。
- **开始日**：只在账户白名单有 `uni_modify_delivery_date` 的账户可用（页面在别的账户上把开始日锁住，命令照挡）；`--to` 从今天起到 2038-01-01，不晚于计划的结束日；写入的是当天 00:00:00（北京时间）；长期计划没有开始日，被挡；读回比到秒。
- **商品增删**：计划里要保留 1 到 30 个商品；加的商品要能被 `get-product-detail` 找到，平台标为不可投放的不加；**对每个要加的商品还会先读一次选品器**（决定之前、发送之前各一次，N 个商品多 2N 个只读请求；选品器标为不可选的商品阻断，原话照写，什么都不发；见 4.3）；**加商品可能把它从店铺的全店托管计划里接管过来（那个计划随后不再投放它，命令不读那个标志也不读回那个计划）**；账户在放量白名单里时，页面会提示控成本计划的**兄弟放量计划**的商品同步改（`--execute` 就是确认，兄弟计划不读回，用 `campaign-detail` 自己读）；删商品会清空这个商品的创意，删掉再加回的商品得到表单造的智能优选空创意。
- 期望：`VERIFIED_SUCCESS`；`bodyDiff` 只在要改的键路径上不同。写后读回比 adDetail 的**每个字段**：平台自己会变的派生字段单列（`readBack.derived`，有出处：已知的两个键 `audienceCoverageCount`、空的 `creativeSetting.creativeKeywords`；短命的新键会等过去再读，最多 2.5、4、6、10 秒，只读，见 6.9），别的设置变了就是 `CHANGED_WITH_SIDE_EFFECT`。
- 真实跑过（全部是同一条工具自建的控成本测试计划，**[第三十五节](VALIDATION.md)**）：智能优惠券**开**——这是整计划更新请求**第一次真实发出，平台接受**，判词 `CHANGED_WITH_SIDE_EFFECT`（详情里多出 `audienceCoverageCount` 与 `creativeSetting.creativeKeywords` 两个原来没有的键，之后一直在、不再变，其余设置逐项没变）；智能优惠券**关**——`VERIFIED_SUCCESS`；开始日后移一天——`VERIFIED_SUCCESS`；加第二个测试商品——`VERIFIED_SUCCESS`（另用 `campaign-detail` 读到两个商品、开关仍是关）；再移除它——`VERIFIED_SUCCESS`。**第三十七节**（读回改进并入之后，另一条工具自建的控成本测试计划）：智能优惠券开——`VERIFIED_SUCCESS`，读回一次，`readBack.derived` 列出上面那两个键、`unexpected` 为空（第三十五节同一步是 `CHANGED_WITH_SIDE_EFFECT`）；智能优惠券关——`VERIFIED_SUCCESS`。开始日、加 / 减商品在读回改进之后没有再跑。边界：只在控成本、商品自选、智能优选素材、单抖音号的计划上跑过；放量、全店托管、推直播间、自选素材的计划命令直接拒绝。

### 6.9 两个读回里常见的现象

- 第三十五节的两次 `CHANGED_WITH_SIDE_EFFECT` 都不是计划被多改了：一次是**平台自己补进详情的派生字段**（`audienceCoverageCount`、空的 `creativeSetting.creativeKeywords`），一次是**写后那一瞬间应答里的临时字段**（`audience.*` 四个键）。读回改进（`qc-edit-readback`，`ce47f4f`）之后命令自己分开它们：已知的两个派生键进 `readBack.derived`（带理由）；只有别的新键时，计划隔 2.5、4、6、10 秒最多再读几次（只读，写不重发，拒绝之后不等），后来消失的是 `readBack.transient`，不算副作用；值变了、键没了、或键出现了并且到最后一次读还在，仍是 `CHANGED_WITH_SIDE_EFFECT`，`readBack.unexpected` 点名是哪些路径。`readBack.reads` 和 `readBack.readsAfterSeconds` 写读了几次、什么时候读的。所以第三十五节那两次现在应当是 `VERIFIED_SUCCESS`（第三十七节在另一条计划上见到了其中的一次：派生键进了 `derived`；临时键那一次没有再出现）。拿到 `CHANGED_WITH_SIDE_EFFECT`，**隔几秒再读一次**（`plan-edit-detail` / `campaign-detail`），对照基线：`unexpected` 里的才是真的变了的路径，到页面里看。读回等待期间按 Ctrl-C：写已经发出，结果不会印出，先读计划（`plan-edit-detail`）再决定。
- `ACCEPTED_UNVERIFIED` 见第 9 节。

### 6.10 如果你的计划是商品乘方计划（`adlabScene` 1）：读它们、升级与切回，以及现有写命令对它们发什么

账户里除了全域计划，可能还有「商品乘方」计划（页面叫「综合营销」，在另一张表、另一个页面里；4.2 说怎么读）。这一节说工具对它们能做什么。**这一节里的写入，升级、切回，和乘方计划上的日预算 / ROI 目标 / 改名 / 删除，2026-10-10 在两条工具自建的测试计划上真实执行并读回过（[第四十四节](VALIDATION.md)，12 个业务写，全部 `VERIFIED_SUCCESS`），其中日预算 / ROI 目标 / 改名 / 删除后来又在一条直接新建的乘方测试计划上各跑了一次（[第四十九节](VALIDATION.md)，6.11；删除第五十一节又单独跑了一次）；启停（`plan-switch`）没有在乘方计划上执行过（第四十九、五十一节的建后暂停两次发过它「关」的体，「开」没有）。** 你的第一次仍要先约定对象——一条工具自己新建、暂停着、开始日在将来、商品不在任何计划里的测试计划——预览读成「将要写入」再加 `--execute`。

```bash
node bin/dy.mjs qianchuan uni-campaigns --scene all --out ~/dy-work/plans-all.json                                              # 先看清哪些是乘方计划（行里的 scene 是 overall、adlabScene 是 1）
node bin/dy.mjs qianchuan plan-upgrade-overall --id <计划ID> --from uni --out ~/dy-work/upgrade-1.json                          # 预览：把一条全域 · 控成本计划原地升级成乘方计划（页面的「升级乘方」）
node bin/dy.mjs qianchuan plan-downgrade-uni --id <计划ID> --roi <净成交 ROI 目标> --from overall --out ~/dy-work/downgrade-1.json   # 预览：把一条乘方计划原地切回全域（页面的「切换为全域投放」）
```

- **`plan-switch` / `plan-budget` / `plan-roi` / `plan-delete` 对乘方计划**：运行里有乘方计划时，命令先读账户的乘方表（一次运行只读一次：`get-whitelist`；六个开关都不为真时再读一次 `user/info`，只带 `aavid`），按**账户的乘方表**发请求体——页面自己的跳转测七样：A/B 变量 `qianchuan-chengfang-education-survey` 为版本 1（在 `user/info` 的 `abInfo.parameters` 里，页面先测它）和六个开关（`pmc_overall_list_v2`、`isHitPreventAccountStop`、`isHitOverallProductView`、`Hit24PurPayROI`、`create_ad_migrate_product`、`create_ad_migrate_live`），任一为真（这个账户是 `pmc_overall_list_v2` 为真，不多读）是 React 乘方表发的，七样都不为真是 Vue 表发的（也就是命令一直发的那个）。只凭变量走 React 的那条路来自保存的页面代码，没有在真实账户上见过。全域计划的请求体一个字节都没变（差分测试对 184 个场景逐字节比过；另 195 个乘方场景：一个开关为真的账户逐请求不变，六个开关都不为真的账户多读一次 `user/info`、体不变）。预览和结果里的 `overallTable` 说是哪张表、哪几样为真（`via`）、哪一样决定（`decidedBy`）、A/B 变量读到什么（`abVariable`）、为什么、请求体是不是 React 的。`plan-roi` 对详情里没有费用项列表的乘方计划拦下（乘方计划总有一个费用范围，缺失不当作空，免得 `[]` 清掉它）。两张表对 2–10 个计划发的批量体不同（React 表：每个对象 `objectID` 在前、没有 `isBatch`；预算没有 `AdsData`；ROI 的键名大小写不同），所以**一次运行里既有乘方计划又有别的计划，在 React 表下被拒绝（用法错误，什么都没发，预览也一样）：分开跑**。开关表或 `user/info` 读不出来、这六个开关里有不是真/假的、或 `abInfo.parameters` 是页面会当成空表的东西（空串、不是 JSON、不是对象——比页面严），运行在任何写之前停下。线上（第四十四节，账户的乘方表是 React 页）：`plan-budget` 在一条乘方计划上 300→400（体 `{"UpdateBudgetInfos":[…],"ForceAsync":false}`，没有 `AdsData`）、`plan-roi` 2.5→2.6（React 表的形状）、`plan-rename` 各一次，`plan-delete` 一个请求删两条乘方计划（`objectID` 在前、没有 `isBatch`），平台都受理并生效；`plan-switch` 没有在乘方计划上执行过（第四十九、五十一节的建后暂停两次发过它「关」的体，「开」没有），2–10 个乘方计划的预算 / 开关也没跑过；第四十九节在一条直接新建的乘方测试计划上，`plan-budget` 300→400、`plan-roi` 2.5→2.6、`plan-rename` 和单独的 `plan-delete`（删这一条）又各跑了一次，都是 `VERIFIED_SUCCESS`；第五十一节在另一条直接新建的乘方测试计划上，单独的 `plan-delete` 又跑了一次，`VERIFIED_SUCCESS`。
- **`plan-upgrade-overall`**：一个请求（`update_uni_promotion_roi`，`AdlabScene: 1`），`OverallROICostItems` 取自平台自己的「升级信息」读（`get_overall_marketing_upgrade_ad`），从不取自详情、从不用默认值；目标默认是计划自己的，`--roi` 可改。页面的前提——账户白名单、控成本推商品计划、详情没点名店铺（`uniPromShopId`：全店托管）、没有乘方兄弟计划、平台没有锁编辑（详情**没有声明**编辑权限也算锁：页面按 `!get(…editable)` 读，缺了按钮就是灰的）、目标不是空或 0、升级信息有这条计划和费用项、费用项都在页面的枚举 1–4 里——一条一条是阻断，原因写在结果里；命令说到的白名单开关在发请求之前全部检查，不是真/假就停下。**它不启动计划**：页面升级后会另发一个启动请求，这条命令不发，暂停着的计划升级后仍然暂停；读回发现计划升级后变成开着，判词是 `CHANGED_WITH_SIDE_EFFECT`，结果里有暂停它的命令，命令不会自己再发第二个写；读回发现计划读作已删除也不算成功（`ACCEPTED_UNVERIFIED`）。预览和执行是两次运行：不给 `--roi` 时目标、还有费用项都在执行时重读，要钉住目标就给 `--roi`。**页面自己的确认框说：升级会让平台暂停同商品上互斥的计划，并终止小店随心推订单，终止后不可恢复**——工具读不到这些，所以第一次只对一条商品不在任何计划里的测试计划做。
- **`plan-downgrade-uni`**：`--roi`（净成交 ROI 目标）必填，因为页面切回时清空目标让你重输；多个抖音号在投的计划、平台锁了编辑的计划（详情没有声明编辑权限也算）被拦；页面说切回后千川星选素材会被删除、乘方数据积累同步继承、计划开关不变。线上（第四十四节）一次：`--roi 2.5`，读回乘方场景变回全域、费用项为空、目标按所发、开关仍是关；乘方计划的 `ad-detail-plus` 创意带抖音号，多抖音号的判断从第一次读就判得出（一个创意、一个抖音号），第二个读（编辑表单的详情）只是兜底。
- 两条都不自动复原任何东西：`restore` 是空的，结果里的 `wayBack` 写另一条命令；判词要等读回（详情里的 `adlabScene`、费用项、目标、名称、预算、开关、起止日），回执不算。
- **第四十四节真实跑过的**（2026-10-10 00:56–01:01，一个账户，页面传输，身份每次 `MATCH`；对象是两条工具自建的全域 · 商品自选 · 控成本测试计划：ROI 2.5、日预算 300、开始 2026-10-20、建后立即暂停）：`plan-upgrade-overall` 三次（第一条计划按计划自己的目标；第二条计划带 `--roi 2.5`；第一条计划切回之后再升一次）、`plan-downgrade-uni --roi 2.5` 一次、乘方计划上的 `plan-budget`、`plan-roi`、`plan-rename` 各一次、`plan-delete` 一个请求删两条乘方计划，全是 `VERIFIED_SUCCESS`。看到的：升级的应答不异步、`taskId` 是 "0"、一条结果；**平台没有自己启动计划**（两条全程读作关）；升级后计划离开全域视图、进入乘方表，切回后回到全域视图，切回过的计划可以再升级；在一条原有的全域计划上只预览升级，页面的各道门在真实数据上都过；一次运行里既有乘方计划又有全域计划的删除预览被拒（退出 2，什么都没发）。
- **第四十四节没有说明的**：一次开 / 关两条以上乘方计划、商品上有互斥计划时的启动（单条乘方计划的「开」「关」2026-10-11 真实执行过，[第五十七节](VALIDATION.md)：开始日在将来，开着时读作「不在投放时段」，别的计划没变）；开着的计划的升级；放量、全店托管、推直播间计划的升级；一次 2–10 个乘方计划的预算 / 开关，一条乘方计划单独的删除（第四十九、五十一节跑过两次），超过 10 个；升级对互斥计划与小店随心推订单的影响（这两个商品上没有这样的对象，工具也读不到订单）；直接新建乘方计划有命令（6.11），第四十九、五十一节跑过一个组合两次；只有一个账户、每个动作一到三次。
- **乘方计划的表单编辑（2026-10-11，[第五十二节](VALIDATION.md)）**：`plan-edit-detail --id <乘方计划>` 先看（`scene: overall`、`pairs`、`editForm.rebuildable` 与理由）；改结束日 / 长期 `plan-edit-schedule --id <一条乘方计划> --to <日期>|long-term`（一次一条）、开始日 `plan-edit-start`、智能优惠券 `plan-edit-qcpx --to on|off`、AIGC `plan-edit-form-aigc --to on|off`、商品 `plan-edit-products --add|--remove <商品>`（计划只有一个抖音号时；多个抖音号用 `--pair <商品>:<抖音号>`）。都是先预览、加 `--execute` 才写、写后逐字段读回。在工具自建、暂停着的测试计划上各真实执行过；**停止条件**：预览被挡（读理由，不绕）；`CHANGED_WITH_SIDE_EFFECT`（读它点名的路径——计划第一次经表单保存时平台自己加键是见过的；改成长期时平台把没开始的计划的开始日挪到当天，开着的计划会立刻投放，先暂停）。已是长期的计划上的编辑、长期改回日期也真实跑过（[第五十六节](VALIDATION.md)）；没真实跑过：`--pair`、`--to`。

### 6.11 新建一条商品乘方计划（多抖音号新建表单）——线上跑过一个组合两次（第四十九、五十一节）

`plan-create-overall-product` 建一条「商品乘方 · 商品自选 · 控成本」计划（`adlabScene` 1），一条计划可以有一个或多个「商品 + 抖音号」组合。它发的是账户的乘方「新建」按钮打开的**多抖音号新建表单**自己合并出的体（页面代码，B 级，没有原生抓包）。**这条命令 2026-10-10 在线上跑过两次（同一种形状：一个组合，页面传输，身份每次 `MATCH`）。早晨的第一次（[第四十九节](VALIDATION.md)）：平台受理了这个体，应答带 `adId`、`orderId`；建后暂停一行 `VERIFIED_SUCCESS`；新建一行 `ACCEPTED_UNVERIFIED`（读回时乘方表的总数比行晚，命令因此不对「别的计划一条没少」下结论，见下），约一分钟后独立对比是完整的，原有 98 条计划逐条没变；之后的预算 300→400、ROI 目标 2.5→2.6、改名、单独删除这一条乘方计划都是 `VERIFIED_SUCCESS`。下午读回改成耐心地读之后的第二次（[第五十一节](VALIDATION.md)，15:38–15:42）：平台又受理，新建一行 `VERIFIED_SUCCESS`（退出 0；同样的总数滞后等过去了，见下），建后暂停一行与单独删除这一条乘方计划也是 `VERIFIED_SUCCESS`，原有 98 条计划逐条没变。你的第一次仍照下面的约定做：只选没有任何计划的组合，加 `--pause-after-create`，开始日放在将来，前后各读一遍计划列表对比。**

```bash
node bin/dy.mjs qianchuan plan-create-overall-product --name "<测试计划名>" --product <商品ID> --aweme <抖音号userId> --budget 300 --roi 2.5 --qcpx off \
  --start <开始日> --end <结束日> --pause-after-create --out ~/dy-work/overall-create-1.json     # 预览：读页面读的那些、选品器两次的第一次，不写
```

- **多个组合**：用 `--pair <商品ID>:<抖音号userId>`，可以重复；同一个商品下最多 30 个抖音号，一条计划最多 30 个商品。
- **它拒绝任何已被计划占用的组合**（全域 · 控成本、全域 · 放量、乘方），也拒绝全店托管计划里的商品：页面的确认框说发布会删除同商品同抖音号上互斥的全域计划、终止小店随心推订单，不可恢复，而多抖音号表单自己的抖音号行并不挡住一个被全域计划占用的组合。选品器在判词之前读一次、在发送之前紧挨着再读一次。被全域 · 控成本计划占用的组合，页面自己的办法是 `plan-upgrade-overall`（6.10）。
- **选品器只认（商品，抖音号）一对的占用，所以命令发送前后各读一遍账户的六个计划列表（乘方表的商品自选与全店托管视图、全域表的四个视图）逐条对比**：别的计划少了、变了（开关、预算、ROI、名称、日期、商品）、换了表，读回就是 `ACCEPTED_UNVERIFIED`，stderr 先说 `[OTHER_PLANS_CHANGED]`；这只能保证删了不会没人知道，不能阻止删除；小店随心推订单和标准推广计划不在任何一个列表里，它看不到。第一次用只选**没有任何计划的商品**。
- **建成就是开着的**（表单没有「暂停」选项，推断；第四十九、五十一节也没有读到：暂停在新建应答后 4 毫秒和 3 毫秒就交给传输，之前没有读开关，所以「建成那一刻是开着还是关着」仍没见过）：开始日在将来的计划等到开始日，开始日是今天（或没给开始日）的会立刻投放、花预算（命令对这样的计划会在 `caveats` 里说；开始日是今天的计划没有跑过，不带 `--pause-after-create` 的新建也没有跑过）。**建议总是加 `--pause-after-create`**（紧接着发一个和 `plan-switch --to off` 一样的暂停；第四十九、五十一节在乘方计划上跑过两次：暂停 338 毫秒与 467 毫秒应答、1560 毫秒与 1699 毫秒时读到计划是关，都是 `VERIFIED_SUCCESS`；暂停的读回会比较被暂停的计划的名字和发出去的名字，不同就是 `[PAUSED_OTHER_PLAN]`）。
- 条件键（AIGC、自动拉取抖音号、素材开关、运费险、分期、渠道）都由这次运行自己的读决定，写在结果的 `decisions` 里；`--aigc auto|on|off|omit` 说明见 `--help`。
- 读回按乘方计划的形状：场景 1、多抖音号标记、费用项 [3, 4]、每个组合都在创意里点名抖音号、预算、目标、日程、智能优惠券、AIGC、自动拉取没被打开，并且计划**列在商品乘方表里、不在全域四个视图里**（列表和它们的总数都有滞后，所以耐心地读：行数与总数对不上的列表、或还没列出新计划的乘方表，隔 2.5、4、6、10、15、20、30 秒再读，最多 8 轮、87.5 秒，等待超过 12.5 秒时 stderr 说一次；读了不止一轮，就把最后一轮没读的列表立刻再读一遍，比对用的是每个列表最后那次读数；只读，从不重发），**再把六个计划列表和发送前读的逐条对比（`readBack.otherPlans`）**；任何不符都是 `ACCEPTED_UNVERIFIED`，`readBack.advice` 说下一步读什么。**第四十九节看到的滞后**：新建之后乘方表的行里已有新计划，平台自己的总数晚一分钟上下才跟上（读回时 73 行 / 总数 72，约一分钟后 73 / 73），命令因此把这个列表算「没读到底」、不对「别的计划一条没少」下结论，新建一行判成 `ACCEPTED_UNVERIFIED`（退出 1），而比对结果本身是少 0、变 0；遇到这种情形不要重发，过一分钟上下再独立读 `uni-campaigns --scene all` 自己对比。**之后的修复（[第五十节](VALIDATION.md)，已并入；[第五十一节](VALIDATION.md)第二次真实新建时在线上生效）**：总数追上就是 `VERIFIED_SUCCESS`，等完 87.5 秒还没追上才是 `ACCEPTED_UNVERIFIED`；`readBack.listingReads` 记读了几轮、等了几秒、哪个列表在第几轮没读完（行数与总数）、收尾那一遍读了哪些；读回中途某次读失败，判词和退出码照旧，已读到的（计划详情、各轮读数、对别的计划的比对、下一步读什么）留在结果里。**第五十一节第二次真实新建（改后第一次）看到的**：同样的滞后（乘方表 73 行、总数 72）等了 7 轮、共 57.5 秒（2.5、4、6、10、15、20 秒），在第 7 轮追上（73 / 73），随后收尾补读其余五个列表，全部完整，比对少 0、变 0、未确认 0，新建一行 `VERIFIED_SUCCESS`、退出 0；等待超过 12.5 秒时 stderr 的那句话出现了一次，没有报警行。滞后超过 87.5 秒、读回中途读失败、收尾补读发现变化这几种情形在真实平台上没有发生过，只有离线测试。同一条计划在一次快照里同时列在两张表里（两次读之间被挪了表）也算发现：建后是「变了」、不判成功，发送前的基线里出现就不发。发送前的那一次基线仍只读一次：它没读完就不发（刚建过一条乘方计划的一分钟内再建，会因为基线里的总数还没追上而被挡下，过一分钟再跑）。
- 要停住或删掉：`qianchuan plan-switch --id <adId> --to off`、`qianchuan plan-delete --id <adId> --from "<计划名>"`（结果里的 `wayBack` 写好了）。创建没有「复原」：不能靠反向的写撤销。

## 7. 看结果

### 7.1 计划的状态

```bash
node bin/dy.mjs qianchuan uni-campaigns --out ~/dy-work/plans-now.json
node bin/dy.mjs qianchuan campaign-detail --id <计划ID> --out ~/dy-work/detail-1.json
```

- `uni-campaigns`（同 4.2）给每个计划的开关、投放状态、预算、ROI 目标、起止日、商品，**从 `cdaab42` 起每一行还带 `stats`**：计划表自己的按计划数字（消耗、成交订单数、成交金额、ROI 等），窗口是 `--start..--end`（缺省是今天，北京时间；每个视图的 `statsWindow` 写明），每个指标 `{ value, valueStr, controlType }`，原样照平台给的；这一行平台没有给数字时是 `null`，不是 0。**第三十七节在线上读过（页面传输、只读）**：`--view product --bid custom` 读过去的一个整天，24 行都有 `stats`，每行 28 个指标，14 个 `_primary` 指标都有值，672 个格子的 `controlType` 都是 1；有消耗的计划上，消耗格子的 `value` 与 `valueStr` 的数值之比是 1.000，即 **`value` 是元**（只核对了消耗那一格；别的指标的单位没有单独核对，读 `valueStr`，页面表格显示的就是它）。HTTP 没读过。`uni-campaigns --help` 里 `stats` 单位那一段还写着「没有确立」，以第三十七节为准。`campaign-detail` 给一个计划的详情（状态、排期、预算、目标、商品、平台允许的操作及原因），不含消耗和成交。按计划**按天**的历史用 7.3 的导出。
- 真实跑过：`uni-campaigns` 同 4.2，`stats` 见上；`campaign-detail`：[第十六节](VALIDATION.md)（抽样，页面一次）、[第二十节](VALIDATION.md)、[第三十五节](VALIDATION.md)（读回用）。`--transport http` 读不了它（200 空正文）。

### 7.2 账户级的数字

```bash
node bin/dy.mjs qianchuan report --view uni-product-goal --out ~/dy-work/report-uni-product.json
node bin/dy.mjs qianchuan report --view products --out ~/dy-work/report-products.json
```

- `report` 是千川数据页和全域推广概览的数字，一个 `--view` 一个页面请求：`uni-product-goal`（全域推广 · 推商品概览，今日对昨日）、`uni-product-hourly`（推商品分时）、`products`（商品消耗排行，近 7 天，分页）、`awemes`（抖音号消耗排行）、`daily-trend`（分日趋势，近 7 天对前 7 天）、`overview-cost` 等共 13 个视图。每个指标 `{ value, text, comparison? }`，`value` 是平台的数（单位以它自己的文字为准），没有数时是 `null`（不是 0）。**没有按计划拆分的视图**；按计划的数字：一个窗口（缺省是今天）的合计看 `uni-campaigns` 行里的 `stats`（7.1，第三十七节读过），按天的历史用 7.3。
- 真实跑过：[第十六节](VALIDATION.md)（千川读命令的抽样，页面一次，结构级）。各视图的单位没有与页面显示对照。

### 7.3 一步导出：每个计划、每一天的消耗和 ROI

```bash
node bin/dy.mjs qianchuan report-export --type overall --grain day --goal product \
  --start <起 YYYY-MM-DD> --end <止 YYYY-MM-DD，最晚昨天> --to ~/dy-work/export-1.xlsx \
  --parse --rows-out ~/dy-work/export-1-rows.json --wait 300      # 先这样预览；确认后加 --execute
```

- 参数：`--type overall`（全域投放）或 `standard`；`--grain day`（分天）或 `total`；`--goal product`（推商品）或 `live`（`overall` 时必给）；`--start` 最早两年前、`--end` 最晚昨天、区间最多 180 天；`--to` 是保存文件的路径（必须在任何 git 工作树和本工具目录之外，权限 0600，已存在不覆盖，除非 `--force`）；`--wait` 是等平台生成文件的秒数（默认 120，最多 900）；`--parse` 读回文件；`--rows-out` 把表头和行写成 JSON（0600）；`--keep-task` 不删平台上的导出任务。
- 它一条命令走完：**提交导出任务（写）→ 等到「生成完成」→ 对文件链接做一次不带登录态的普通 GET 取回 → 读文件 → 删任务（写）**。整条链的参数（包括目标文件）在创建任务之前先查完，目标放不下就不会留下一个任务。停在第一个没成功的步骤，`remaining` 写着从那里接着做的命令；只有提交 `VERIFIED_SUCCESS`、文件取回（用了 `--parse` 时还要读成功）之后才删任务。文件链接从不打印；结果里没有行，只有表头名和计数。
- 期望（执行）：约一分钟；提交 `VERIFIED_SUCCESS`（下载任务从 0 变 1）；等待时每隔几秒读一次任务列表直到生成完成；取回一个 `.xlsx`（记了大小和 sha256）；解析出一张表、表头 14 列、若干行；删任务 `VERIFIED_SUCCESS`；之后下载任务回到 0。**这份导出是按计划、按天的**：表头有「下单平台、日期、营销目标、计划ID、整体消耗、整体支付ROI、整体成交金额、整体成交订单数、整体成交订单成本、用户实际支付金额、智能优惠券金额、整体预售订单数、整体预售订单金额、整体未完结预售订单预估金额」，所以每个计划每一天的消耗和 ROI 都在里面；用「计划ID」列和 `uni-campaigns` 的 `id` 对上。数据只到**昨天**；今天按计划的数字看 `uni-campaigns` 的 `stats`（7.1，窗口缺省是今天；第三十七节读过），账户级的今天用 7.2。
- 停止条件：退出码是**停下来的那一步**的（76 墙、77 登录、79 身份、1 其他）；`DOWNLOAD_HOST_NOT_ALLOWED`（文件链接的主机不在默认名单里；错误里写出确切的主机名，确认可信后用 `--download-host` 指定）；`remaining` 非空时，按它给的命令接着做，**不要重新提交一个导出**；提交成功但没取到文件时任务留在平台上，用 `qianchuan report-downloads` 看，`report-download-delete` 删。
- 真实跑过：**线上跑过，[第三十五节](VALIDATION.md)**：`report-export --type overall --grain day --goal product --start <7 天前> --end <昨天> --to <文件> --parse --rows-out <文件> --wait 300 --execute`，57 秒，上面这些步骤全部通过。提交与删除两步更早在[第二十三节](VALIDATION.md)跑过（`report-export-submit`、`report-download-status`、`report-download-delete`，那次是全域 · 分天 · 推直播间）。边界：文件取回与解析只在这一种导出（全域 · 分天 · 推商品）上跑过一次。

## 8. 删除

```bash
node bin/dy.mjs qianchuan plan-delete --id <计划ID> --from "<计划现名>" --out ~/dy-work/delete-1.json
```

- **删除不可恢复**（页面也这么说）。一次最多 10 个（超过的是异步命令，没真实用过）；只删推商品计划（放量的推商品计划可以）；推直播间计划被挡。`--from` 只能配一个 `--id`，写计划此刻应有的名字，名字不符就不删（防输错 ID）。页面对商品自选计划警告：计划的商品和素材会进入全店托管的探索范围，除非在那里排除。
- 期望：`VERIFIED_SUCCESS`，读回计划详情的 `adDeliveryType` 是 4（已删除）；之后 `uni-campaigns` 不再列它，其余计划的指纹字段（见 4.2）与基线逐条相同。
- 一次删几个：`--id` 可以给最多 10 个 ID（一个请求，各有判词），要给每个计划各带一个名称守卫就用 `--agreement <文件>`：`{ "targets": [ { "id": "…", "to": "deleted", "from": "<预期的名称>" } ] }`。`plan-create-batch` 的结果里 `wayBack.deleteAgreements` 就是按这个格式写好的内容（5.5）。
- 真实跑过：第二十一节（单条、批量两条）、第二十三、三十三（控成本与放量）、三十五节；[第三十八节](VALIDATION.md)用 `--agreement`（三个目标、各带名称守卫）一个请求删了批量建出的三条，三行都是 `VERIFIED_SUCCESS`。

## 9. 结果不是 `VERIFIED_SUCCESS` 时

**原则：先独立读，不重发。** 读就是 `uni-campaigns` / `campaign-detail` / `plan-edit-detail`；要再读一次就隔几秒到几十秒（平台的列表会滞后，有的超过十秒；立刻读到「没变」不能证明没生效）。

| 判词 | 意思 | 下一步 |
|---|---|---|
| `PREVIEW` | 预览，什么都没发 | 读预览，确认再加 `--execute` |
| `VERIFIED_SUCCESS` | 已写，读回见到新值，应答干净 | 完成 |
| `NO_CHANGE_NEEDED` | 现状已经是要的值，没发写请求 | 完成（例：AIGC 本来就开着） |
| `STATE_CONFLICT` | 现状和你批准的 `--from` 不符，或发送前的某个检查拒绝了，什么都没发 | 读现状，决定是否改批准的值；启动被预检拒绝的，到页面里确认 |
| `FAILED` | 平台报了业务失败，或请求根本没发出 | 看带回的原话和 `notSent`；解决原因后再命令，**先读确认对象没变** |
| `ACCEPTED_UNVERIFIED` | 平台受理了，读回没确认（常是列表滞后，**写可能已经生效**） | 独立读那个对象，隔一阵再读；**不重发**。有的列表要几十秒到几分钟才跟上写入（素材库是已知的例子） |
| `OBSERVED_DESIRED_STATE` | 读回见到了要的状态，但写的应答不干净、归不到这次写上 | 不算成功；独立读确认，并说明靠什么证实 |
| `CHANGED_WITH_SIDE_EFFECT` | 要的改动生效了，另有一个没要求改的字段也动了 | 隔几秒再读，对照基线；常是平台补进的派生字段（6.9）；真的动了别的设置，到页面里看 |
| `INDETERMINATE` | 已发出，结果未知（超时、应答丢了或读不出） | **读对象再决定**；创建类的先按名字找，不再创建一次 |

- 创建类的写（`plan-create-uni-product`）：不论哪种异常，**先 `uni-campaigns` 按名字找有没有这条计划，再决定**。创建应答里点名了计划 ID 但读回对不上，也先读。
- 被信号打断（130）：stderr 在 `[INTERRUPTED]` 之后可能多一行快照（目标、「可能已被平台应用也可能没有」、「本工具没有重试」）。**没有这一行不等于没有发出**；读回之前不要重发。这一行没有在真实平台上见过。
- 76 / 77 / 79 见开头的表。**遇到 76，停止对该平台的所有请求。**

## 10. 完整示例（第三十三、三十五、三十八节的真实顺序，ID 换成占位符）

三个示例的对象都是工具自己建的测试计划，开始日在将来（示例一的两条是建成后用单独的命令暂停，示例二、三是 `--pause-after-create`），用完删除，开工前后各读一次四个视图对账（四个视图列得出的其余计划的指纹逐条没变；商品乘方计划不在这四个视图里，见 4.2）。下面每步的判词是当时的记录。命令行里的 `--out`、`--expect-*` 省略（见第 0、2 节），每条先预览再加 `--execute`。

### 示例一：一条控成本计划从新建到逐项调整再删除，和一条放量计划（[第三十三节](VALIDATION.md)，2026-10-08）

```bash
# 0. 基线
node bin/dy.mjs qianchuan uni-campaigns --out ~/dy-work/plans-before.json

# 1. 控成本：新建（开始日在 10 天后，智能优惠券关，AIGC 关）           VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-create-uni-product --name "<测试计划名>" --aweme <抖音号userId> --product <商品A> \
  --bid custom --budget <日预算，300 起> --roi <ROI> --start <将来> --end <结束日> --qcpx off --aigc off --execute
# 2. 立即暂停                                                           VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-switch --id <计划ID> --from on --to off --execute
# 3. 改名                                                               VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-rename --id <计划ID> --from "<名>" --to "<新名>" --execute
# 4. 日预算 → 加 100                                                    VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-budget --id <计划ID> --from <预算> --to <预算加 100> --execute
# 5. ROI 目标 → 略高一点                                                VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-roi --id <计划ID> --from <ROI> --to <新ROI> --execute
# 6. 结束日 → 后移一天                                                  VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-edit-schedule --id <计划ID> --from <结束日> --to <新结束日> --execute
# 7. 改成长期（第一次在线上用）                                         CHANGED_WITH_SIDE_EFFECT：长期生效，平台同时把开始日改成了当天
node bin/dy.mjs qianchuan plan-edit-schedule --id <计划ID> --to long-term --execute
# 8. 开 AIGC                                                            VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-edit-aigc --id <计划ID> --to on --execute
# 9. 删除（带名称守卫）                                                 VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-delete --id <计划ID> --from "<新名>" --execute

# 放量计划：新建（日预算、无 ROI、同样的日期、优惠券关、AIGC 关）       VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-create-uni-product --name "<测试计划名>" --aweme <抖音号userId> --product <商品B> \
  --bid nobid --budget <日预算，30 起> --start <将来> --end <结束日> --qcpx off --aigc off --execute
node bin/dy.mjs qianchuan plan-switch --id <放量计划ID> --from on --to off --execute            # 暂停              VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-budget --id <放量计划ID> --from <预算> --to <预算加 100> --execute    # 日预算加 100      VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-delete --id <放量计划ID> --from "<名>" --execute                 # 删除              VERIFIED_SUCCESS

# 对账：删除之后再读一次四个视图，指纹字段（见 4.2）与基线逐条相同，没有残留的测试计划
node bin/dy.mjs qianchuan uni-campaigns --out ~/dy-work/plans-after.json
```

这一次的结论（第三十三节）：控成本计划的新建、开关、改名、预算、ROI、结束日、长期、开 AIGC、删除，和放量计划的新建、暂停、预算、删除，由工具完成并独立读回。要记住的平台行为是第 6.6 节那一条。

### 示例二：整计划更新的几个值，建后立即暂停，和一步导出（[第三十五节](VALIDATION.md)，2026-10-09）

```bash
# 1. 新建并立即暂停（智能优惠券关、AIGC 开、开始日在将来）            两个写：新建 VERIFIED_SUCCESS，暂停 VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-create-uni-product --name "<测试计划名>" --aweme <抖音号userId> --product <商品A> \
  --bid custom --budget 300 --roi <ROI> --start <将来> --end <结束日> --qcpx off --pause-after-create --execute
# 2. 读编辑表单：可重建，平台允许编辑                                   editForm.rebuildable 真
node bin/dy.mjs qianchuan plan-edit-detail --id <计划ID>
# 3. 智能优惠券 开（整计划更新请求第一次真实发出）                      CHANGED_WITH_SIDE_EFFECT（详情多出两个派生键，之后不再变；读回改进之后同一步是 VERIFIED_SUCCESS，第三十七节）
node bin/dy.mjs qianchuan plan-edit-qcpx --id <计划ID> --from off --to on --execute
# 4. 智能优惠券 关                                                      VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-edit-qcpx --id <计划ID> --from on --to off --execute
# 5. 关 AIGC                                                            CHANGED_WITH_SIDE_EFFECT（写后那一次读回里多出四个键，约 20 秒后另读已不在；读回改进之后会等这组键过去，第三十七节同一步是 VERIFIED_SUCCESS，那组键没有再出现）
node bin/dy.mjs qianchuan plan-edit-form-aigc --id <计划ID> --from on --to off --execute
# 6. 开始日后移一天                                                     VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-edit-start --id <计划ID> --from <开始日> --to <新开始日> --execute
# 7. 加第二个测试商品，另用 campaign-detail 读到两个商品                 VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-edit-products --id <计划ID> --add <商品B> --execute
node bin/dy.mjs qianchuan campaign-detail --id <计划ID>
# 8. 移除它                                                             VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-edit-products --id <计划ID> --remove <商品B> --execute
# 9. 删除                                                               VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-delete --id <计划ID> --from "<名>" --execute

# 10. 一步导出（57 秒）：提交 VERIFIED → 等 49 秒、读 12 次到「生成完成」→ 取回一个 xlsx → 解析 → 删任务 VERIFIED
node bin/dy.mjs qianchuan report-export --type overall --grain day --goal product --start <7 天前> --end <昨天> \
  --to ~/dy-work/export-1.xlsx --parse --rows-out ~/dy-work/export-1-rows.json --wait 300 --execute
```

这一次的结论（第三十五节）：写 11 个（新建 1、暂停 1、整计划更新 6、删除计划 1、提交导出 1、删除导出任务 1），全在工具自建的对象上；两个 `CHANGED_WITH_SIDE_EFFECT` 都不是计划被多改了（一处是第一次经编辑表单保存后平台补进详情的派生字段，一处是写后那一瞬间应答里的临时字段；读回改进之后见 6.9）；四个视图列得出的现有计划的指纹前后逐条相同。

### 示例三：一批三条计划，建成即暂停，一个请求删除（[第三十八节](VALIDATION.md)，2026-10-09）

```bash
# 0. 基线
node bin/dy.mjs qianchuan uni-campaigns --out ~/dy-work/plans-before.json

# 1. 预览整批（三个商品，每个一条；名称模板里的 {n} 是序号）               三个目标都是 WOULD_CREATE，选品器读数都是可选
node bin/dy.mjs qianchuan plan-create-batch --products-each <商品A>,<商品B>,<商品C> --name-template "<测试计划名>{n}" \
  --aweme <抖音号userId> --bid custom --budget 300 --roi <ROI> --start <将来> --end <结束日> \
  --qcpx off --aigc off --pause-after-create --out ~/dy-work/batch-preview-1.json
# 2. 同一条加 --execute（57 秒，--out 换新文件名）                           三条逐个建成并暂停：CREATED_AND_PAUSED ×3，写 6 个，全是 VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-create-batch --products-each <商品A>,<商品B>,<商品C> --name-template "<测试计划名>{n}" \
  --aweme <抖音号userId> --bid custom --budget 300 --roi <ROI> --start <将来> --end <结束日> \
  --qcpx off --aigc off --pause-after-create --execute --out ~/dy-work/batch-run-1.json

# 3. 把结果里的 wayBack.deleteAgreements[0] 存成文件（~/dy-work/batch-delete.json），一个请求删三条    三行都是 VERIFIED_SUCCESS
node bin/dy.mjs qianchuan plan-delete --agreement ~/dy-work/batch-delete.json --execute --out ~/dy-work/batch-delete-run-1.json

# 4. 对账：指纹字段（见 4.2）与基线逐条相同，没有残留的测试计划
node bin/dy.mjs qianchuan uni-campaigns --out ~/dy-work/plans-after.json
```

这个示例里的写是 7 个（建 3、暂停 3、删除 1——一个请求删三条）；批量那一次运行里的七次身份核对全是 `MATCH`；列得出的现有计划的指纹前后逐条相同，商品乘方计划是同一组 ID。第三十八节的第八个写是一次千川计划日预算的 HTTP 写探针，不是这份手册里的命令，见本文末尾。

## 11. 附：这份手册里的命令，哪些真实跑过

「线上」＝在真实平台上跑过（节号见 [VALIDATION](VALIDATION.md)）；「只离线」＝只有离线测试。

| 命令 | 读 / 写 | 线上？ | 边界 |
|---|---|---|---|
| `tools/start-debug-chrome.sh` | 本地 | 真实启动过一次（2026-10-10，另一个端口、一次性的用户数据目录，第四十六节）；其余是离线（`--print`、拒绝，和用替身程序走真实启动路径的测试） | 没有在它起的 Chrome 里登录过、跑过命令；只在 macOS 上启动过 |
| `dy doctor` | 本地读 | 是：二、三、二十七、二十九至三十一 | 不发平台请求 |
| `dy session identity` | 读 | 是：十一（`OBSERVED`）；79：三十五 | 每站每接口一次观察 |
| `--expect-*` / `DY_EXPECT_*` | 前置核对 | 是：`MATCH` 二十三起；79 三十五 | 79 在四个站点各一次 |
| `tools/with-identity.mjs` | 包装器 | 是：二十七、三十一、三十四 | — |
| `fxg product-counts` / `products` | 读 | 是：十六、二十九、三十一 / 七至九 | `products` 的页大小 100 经 `products-tab --tab all` 量到，没有对售卖中页签本身问过 |
| `fxg products-tab` | 读 | 是：三十一（全部 / 已下架 / 封禁中）；页大小 100 在「全部」页签：三十六、四十一 | 封禁中的计数是 0 而读完整，记录没写它的行数；HTTP 没测；`--concurrency` 没量过 |
| `compass product-list` | 读 | 是：三十一（近 7 天整表）、三十四（30d、1d、投放商品）、三十六与四十一（`--all` 四个在途：整表读完整，与一个接一个读出同样的行）；四十六（凌晨平台还没有昨天的数据时先读日期配置：02:34 近 7 天整表）、四十八（05:22，第 1 页）、四十九（07:47，白天：窗口止于昨天、没有提示行，第 1 页） | 其余筛选与排序没跑过；HTTP 下的多页读取（含并行）没跑过 |
| `qianchuan aweme-accounts` / `guide-products` | 读 | 是：十六、三十一 | — |
| `qianchuan uni-campaigns` / `campaign-detail` | 读 | 是：七、八、二十三、三十一、三十三、三十五、三十七（`stats`） / 十六、二十、三十五 | 诊断标签和 `stats` 只有页面传输；默认不含商品乘方计划，`--scene overall|all` 读它（第三十九节：页面与 HTTP） |
| `qianchuan plan-product-candidates` | 读 | 是：三十四（前三页、两次按 ID 搜）、三十六（`--include-delivered` 整库读完一次）、四十一（页大小 50，整库读完） | 一个抖音号；`--concurrency` 没量过 |
| `qianchuan shop-plan-excluded` | 读 | 是：三十四，结果 `SCHEMA_MISMATCH` | 排除名单读不出 |
| `overview products` | 读 | 是：四十一（页面传输，三站同时读；不给 `--aweme` 的两站版） | `--transport http` 没跑过；墙 / 登录失效的停止行为只有离线证据 |
| `plan-create-uni-product` 控成本 | 写 | 是：二十一、二十三、三十三、三十五、三十七（带选品器检查）；三十八（经 `plan-create-batch`，三条） | 开始日在将来 |
| `plan-create-uni-product` 放量 | 写 | 是：三十三、三十七（各一条；三十七的开着三小时，消耗 0） | 账户在放量白名单里 |
| `--pause-after-create` | 写 | 是：三十五、三十七（各一次）、三十八（批量里的三次），都是控成本、开始日在将来 | 放量 / 直播 / 全店托管 / 「从现在起」的计划没跑过 |
| `qianchuan plan-create-batch` | 写 | 是：三十八（一次，三个目标） | 控成本、开始日在将来、带 `--pause-after-create` 的一批三个；停下的路径（`NOT_ATTEMPTED`、`goOn`）、放量的批量、`plan-create-batch --agreement` 的目标文件没跑过 |
| `plan-switch` | 写 | 是：二十一、二十三、三十三、三十七 | 启动只对未来开始的测试计划跑过；暂停跑过一条开着的（消耗 0）；**没有在乘方计划上执行过**（第四十四节故意不做） |
| `plan-rename` | 写 | 是：二十一、三十三（控成本）、四十四（一条乘方计划） | 放量上没跑过 |
| `plan-budget` / `plan-roi` | 写 | 是：二十一、三十三；四十四（一条乘方计划上各一次，React 表的体） | ROI 只有控成本和乘方（放量没有 ROI 目标）；2–10 个乘方计划的预算没跑过 |
| `plan-edit-schedule` | 写 | 是：二十一（结束日）、三十三（结束日与长期） | 仅控成本 |
| `plan-edit-aigc` | 写 | 是：二十三、三十三 | 只开不关 |
| `plan-edit-detail` | 读 | 是：三十五 | 一条控成本计划 |
| `plan-edit-qcpx` / `plan-edit-start` / `plan-edit-products` | 写 | 是：三十五（`plan-edit-qcpx` 另有三十七） | 一条控成本、商品自选计划 |
| `plan-edit-form-aigc` | 写 | 是：三十五、三十七（关） | `--to on` 没跑过 |
| `plan-delete` | 写 | 是：二十一、二十三、三十三、三十五、三十七、三十八、四十四 | 单条；`--id` 给两个的批量（二十一）；`--agreement` 三个目标一个请求（三十八）；两条乘方计划一个请求（四十四，React 批量体）；一条乘方计划单独删除（四十九）；3–10 条乘方计划没跑过 |
| `plan-upgrade-overall` | 写 | 是：四十四（三次，都是 `VERIFIED_SUCCESS`） | 一条全域 · 控成本计划原地升级成商品乘方计划（6.10）；在两条工具自建、暂停着、开始日在将来的测试计划上：计划自己的目标、`--roi 2.5`、切回之后再升；应答不异步、`taskId` "0"、一条结果；平台没有自己启动计划；计划离开全域视图、进入乘方表。请求体仍是页面代码里读出来的（B 级，没有原生抓包）。没有跑过：开着的计划、放量 / 全店托管 / 推直播间计划的升级；平台会暂停同商品上互斥的计划、终止小店随心推订单（页面的话），这两个商品上没有这样的对象，工具也读不到 |
| `plan-downgrade-uni` | 写 | 是：四十四（一次，`VERIFIED_SUCCESS`） | 一条商品乘方计划原地切回全域（6.10）；`--roi` 必填，跑的是 `--roi 2.5`；读回场景变回全域、费用项为空、开关仍是关；乘方计划的 `ad-detail-plus` 创意带抖音号，第一次读就判得出。没有跑过：开着的计划、多个抖音号的计划（被拦）、全店托管计划；千川星选素材与别的计划受到的影响没有观察 |
| `plan-budget` / `plan-roi` / `plan-rename` / `plan-delete` 对商品乘方计划 | 写 | 是：四十四 | 按账户的乘方表建请求体（6.10，账户的乘方表是 React 页）：预算 300→400（没有 `AdsData`）、ROI 2.5→2.6（React 表的形状）、改名各一条乘方计划一次，两条乘方计划一个请求删除（`objectID` 在前、没有 `isBatch`），都是 `VERIFIED_SUCCESS`。第四十九节在一条直接新建的乘方计划上又各跑一次（预算、ROI、改名、单独删除，都是 `VERIFIED_SUCCESS`），第五十一节的第二条直接新建的乘方计划上单独删除又跑了一次。没有跑过：2–10 个乘方计划的预算、Vue 乘方表 |
| `plan-switch` 对商品乘方计划 | 写 | 只离线（预览读过，第三十九节） | 第四十四节故意不做：开着的乘方计划可能投放，启动还会让平台暂停同商品上互斥的计划 |
| `plan-create-overall-product` | 写 | 是：四十九、五十一（两次，同一种形状的一个组合；第一次新建一行 `ACCEPTED_UNVERIFIED`，读回改过之后的第二次 `VERIFIED_SUCCESS`；暂停一行两次都是 `VERIFIED_SUCCESS`） | 新建一条商品乘方 · 商品自选 · 控成本计划（6.11）；一条工具自建的测试计划，批准过的测试商品与抖音号，ROI 2.5、日预算 300、开始日在将来、`--pause-after-create`：平台受理页面代码里读出来的体，应答带 `adId`、`orderId`；读回的各项与所发相符，列在乘方表、不在全域四个视图里；第一次新建一行 `ACCEPTED_UNVERIFIED` 只因为乘方表的总数比行晚（命令不对没读到底的列表下结论），独立对比原有 98 条计划逐条相同；随后 `plan-budget` / `plan-roi` / `plan-rename` / 单独的 `plan-delete` 各 `VERIFIED_SUCCESS`；第二次（第五十一节）同样的滞后等了 7 轮 57.5 秒，收尾补读其余五个列表后新建一行 `VERIFIED_SUCCESS`，单独的 `plan-delete` 又一次 `VERIFIED_SUCCESS`。没有跑过：新计划建成那一刻是开着还是关着、乘方计划上的「开」、两个及以上组合、`--aigc on` / `auto`、`--agreement`、开始日是今天的计划、不带 `--pause-after-create` 的新建；请求体没有原生抓包（B 级） |
| `qianchuan report` | 读 | 是：十六（抽样） | 单位没与页面对照 |
| `qianchuan report-export` | 写 | 是：三十五（一次） | 只有全域 · 分天 · 推商品 |
| `qianchuan report-downloads` / `report-download-status` / `report-download-delete` | 读 / 读 / 写 | 是：二十三 | — |

**这份手册没有覆盖、也没有线上验证过的**：全店托管计划的新建（`plan-create-shop`，账户已有一个，在这个账号上跑不了）、推直播间计划、超过 10 个计划的异步批量（`async-plan-pause`、`async-plan-delete`）、放量计划的结束日 / 长期 / AIGC / 智能优惠券 / 开始日 / 商品增删（没有命令）、对商品乘方计划的写中第四十四、四十九、五十一节没有跑的（`plan-switch`、2–10 个乘方计划的预算 / 开关、开着的计划与放量 / 全店托管 / 推直播间计划的升级；日期、商品、智能优惠券、AIGC 的整表编辑还没有命令；直接新建乘方计划只跑过同一种形状的一个组合，两次，两个及以上组合、`--aigc on` / `auto`、`--agreement`、`plan-create-batch --scene overall` 没有）、随心推和一键起量、让一条工具建的计划真的投出量并观察成绩（第三十七节开了三小时，消耗 0）。

**同样不在这条主线上、也没有对真实平台运行过的**：2026-10-09 登记的十条千川命令——读 `budget-min-limits`（平台给本账户的最低计划预算）、`plan-brothers`（全域计划的兄弟计划）、`plan-roi-log`（ROI 目标的修改记录）、`audit-progress` 与 `audit-suggestions`（计划的审核进度、计划为什么被拒）、`ai-repair-status` 与 `ai-repair-tasks`（AI一键过审卡片、近 7 日修复记录）、`pre-audit-tasks`（素材预审任务与每日额度），写 `account-budget-set`（账户日预算，卡住账户里所有计划的日消耗；改动和复原各用掉当日 20 次修改次数中的一次）与 `ai-repair-auto-approve`（开 / 关 AI 修复的自动采纳；开着期间平台自己采纳进计划的修复和 `--original delete` 删掉的原素材都复原不了）。请求证据多数是页面前端代码（B 级）；`budget-min-limits` 的请求与应答形状、`plan-brothers` 的请求、`ai-repair-status` 的请求与 status 0 在抓包里见过（A 级）；这十条命令自己都没有对真实平台运行过，两条写只有进程内的假平台测试；真要用，先书面约定对象、允许的变化和复原（第 0 节第 3 条），并读 MODULE-MAP 第九、十二节里它们的行。

**写命令走 HTTP**：写入底座照旧拒绝 `--transport http`（用法错误）。第三十八节用一个单独的探针工具（`tools/http-write-probe.mjs`，不是 `dy` 命令）对一条已暂停的测试计划发过**一次**改计划日预算的写（`plan-budget` 的那个请求；不涉及账户日预算 `account-budget-set`），不带页面签名、不带防伪令牌：千川答 200、`status_code 0`，随后的读和页面传输的独立读回都证实了新预算。这只说明千川对计划表的改预算这一个写、在那个账户、那个时刻不强制页面签名和防伪令牌；别的写接口、别的账户、以后是否照旧、反复不带签名地写会不会招来验证墙，都没有说明。

**正在开发、还没并入的：没有。**（直接新建商品乘方计划的命令 `plan-create-overall-product` 已并入，第四十九、五十一节在线上跑过一个组合两次；它建后耐心地读计划列表的修复也已并入，第五十节，第五十一节第二次真实新建时在线上生效，见 6.11。罗盘读命令按页面的日期配置取窗口已并入：凌晨平台还没出昨天的数据时窗口止于前天、stderr 一行 `[WINDOW_NOT_YESTERDAY]`，2026-10-10 05:22 除 `index-config` 外的每条罗盘读命令在线上各成功跑过一次，[第四十八节](VALIDATION.md)；07:47 又整表读了一遍，商品卡列表、商品流量、商品列表、直播榜、直播复盘这些命令的选择器那时已有昨天的数据，窗口止于昨天、没有提示行，其余命令仍止于前天，[第四十九节](VALIDATION.md)；09:14 第三次整表时 79 条里 42 条已止于昨天，售后、客服、短视频、达人、搜索、人群等 37 条仍止于前天，[第五十节](VALIDATION.md)；15:34 把这 37 条又各跑一次，全部成功、窗口止于昨天、没有提示行，79 条在白天都见过，[第五十一节](VALIDATION.md)；`capture` 拦截漏出的修复 `capture-escape-fix` 已并入，第四十五节；读命令的并发翻页和跨站商品总表 `dy overview products` 已经并入，见 3.0、3.2。）还只是页面代码调查、什么都没建的：乘方计划的整表编辑（日期、商品、智能优惠券、AIGC、费用项）、乘方页的营销服务按钮、超过 10 个乘方计划的预算 / ROI、乘方计划的一键起量创建；`plan-create-batch --scene overall` 也还没做。（把全域控成本计划原地升级成乘方、再切回的两条命令已并入，第四十四节真实执行过，见 6.10。）

**下次接着做之前**：读 [HANDOFF](HANDOFF.md) 页首（当前合并了什么、下一步），再读 [MODULE-MAP](MODULE-MAP.md) 第九、十二节（逐命令的证据与可用程度）。

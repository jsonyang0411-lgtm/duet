# Douyin Engineering · 抖音系后台命令行工具

把千川、电商罗盘、抖店、巨量百应后台里的「读数据」和「改设置」做成命令：`node bin/dy.mjs <站点> <命令>`。
调用方给参数，工具照页面自己的请求发出去，把平台的回答如实带回来；选品、预算、出价这些决定不在工具里。

- **419 条平台命令**（269 读、150 写）：千川 134、罗盘 114、抖店 72、百应 99，另有一条跨站的 `overview products`。多数命令只有离线测试，真实验证到哪一步见下文。
- Node.js 22 以上，没有第三方依赖，不需要 `npm install`。
- 默认在你已经登录的后台标签页里发请求：签名由页面补，登录态不离开浏览器。

## 能做什么

| 想做的事 | 用哪条命令 |
|---|---|
| 一份结果看全部商品：抖店状态 × 罗盘销售数据（默认近 7 天，截至平台有数据的最后一天）× 千川能不能建计划 | `overview products` |
| 看「推商品」计划（全域与商品乘方）：开关、预算、ROI 目标、当天消耗；不含推直播间和标准推广 | `qianchuan uni-campaigns --scene all` |
| 查某个抖音号下哪些商品能建计划；加 `--include-delivered` 连已被占用的商品和占着它的计划一起列出 | `qianchuan plan-product-candidates` |
| 给商品建计划：单条，或每个商品一条。**建成就是开着的**，加 `--pause-after-create` 才接着暂停 | `qianchuan plan-create-uni-product`、`plan-create-batch`（乘方计划加 `--scene overall`，也是每个商品一条） |
| 调整计划：启停（含开启「系统暂停」计划并标明原状态）、改名、日预算、ROI 目标、投放日期、增删商品、智能优惠券、AIGC | `qianchuan plan-switch`、`plan-rename`、`plan-budget`、`plan-roi`（很多条乘方计划一起改 ROI 用 `plan-roi-batch`：一个请求 10 条，只有离线验证）、`plan-edit-schedule`、`plan-edit-start`、`plan-edit-products`、`plan-edit-qcpx`、`plan-edit-form-aigc` |
| 全域 · 控成本计划原地升级成商品乘方计划（页面的「升级乘方」），或乘方计划切回全域（「切换为全域投放」）：计划 ID 不变，升级不启动计划；页面说升级会让平台暂停同商品上互斥的计划、终止小店随心推订单（不可恢复） | `qianchuan plan-upgrade-overall`、`plan-downgrade-uni` |
| 新建一条商品乘方 · 商品自选 · 控成本计划（支持新版 `/create-ad/overall-product` 与 `--alliance-cost auto\|on\|off`，加 `--pause-after-create` 建完暂停；拒绝已被占用的组合，并在发送前后对比全部计划列表） | `qianchuan plan-create-overall-product` |
| 商品乘方计划挂车视频与素材管理：读挂车视频列表；全域控成本商品卡加抖音号主页视频（`plan-edit-materials --add-aweme-video`）；删商品卡达人主页视频（乘方加达人视频未录包不做）；给素材库或计划内达人主页视频打标签（严格写后读回校验，未落库如实报失败） | `qianchuan product-videos`、`plan-edit-materials`（`--card-video --remove-video`）、`material-tags-set`（计划内视频加 `--plan`） |
| 向非官方抖音号提交直播全域投放授权申请（**对外发站内信、不可撤回**；默认预览，已授权/待确认不重发） | `qianchuan aweme-auth-apply` |
| 「推直播间」计划、追投、视频与起量：看/建计划；追投（建含净成交ROI/新客/排粉、列/启停/结束/改价/编辑）；视频（列含画面与消耗核对/候选/增/删）；起量（列/建/改/停）。**控成本追投是日预算** | `qianchuan uni-live-campaigns`、`plan-create-uni-live`、`heat-start`、`heat-tasks`、`heat-switch`、`heat-stop`、`heat-bid`、`heat-edit`、`plan-live-videos`、`plan-live-video-candidates`、`plan-live-video-add`、`plan-live-video-remove`、`boost-tasks`、`boost-start`、`boost-edit`、`boost-stop` |
| 「推直播间」搜索抢首屏（与素材追投控成本共用每日 2400 调控额度、单计划限 1 条；频繁改 ROI 失去保障资格）：列表、新建、改 ROI、暂停 / 继续 | `qianchuan search-boost-tasks`、`search-boost-start`、`search-boost-edit-roi`、`search-boost-switch` |
| 「直播加热」（品牌竞价 · `feed-live-heating`；出价一天最多改 2 次）：列表（含有效看播指标）、新建（控成本 / 放量）、开关、改出价、整体编辑（换视频 / 改价 / 改预算，其余原样带回） | `qianchuan heating-list`、`heating-create`、`heating-switch`、`heating-bid`、`heating-edit` |
| 导出报表并解析成行 | `qianchuan report-export` |
| 删除计划（不可恢复） | `qianchuan plan-delete` |
| 其余读数与操作：商品、订单、库存、退款、达人、联盟计划…… | `node bin/dy.mjs <站点> --help` 列出该站点的全部命令 |

站点名是 `qianchuan`（千川）、`compass`（罗盘）、`fxg`（抖店）、`buyin`（百应）。每条命令都有 `--help`（英文），写明选项、发出的请求、判定方式和已知限制。

## 上手

克隆仓库后，在仓库根目录：

```bash
node bin/dy.mjs --help               # 命令清单；能打印出来就说明项目拿对了
tools/start-debug-chrome.sh          # macOS / Linux：起一个带调试端口的 Chrome，用单独的用户数据目录，不碰你日常用的
```

**也可以不另开浏览器，用你已经开着的日常 Chrome**：在它的 `chrome://inspect/#remote-debugging` 打开远程调试（Chrome 144 起），跳过上面的启动脚本。
这种 Chrome **每来一个新连接都要你点一次「允许」**（Chrome 的设计，没有「总是允许」），所以先起一个常驻中继：它只连一次，你只点一次。

```bash
nohup node tools/cdp-relay.mjs >> ~/dy-work/relay.log 2>&1 &   # Chrome 弹「允许远程调试」时点允许；Chrome 或中继重启后再点一次
node tools/cdp-relay.mjs --status                               # "connected": true
export DY_CDP_ENDPOINT=ws://127.0.0.1:9223/devtools/browser     # 之后每条命令经中继走，不再弹窗
```

这样 dy 能操作那个 Chrome 里的全部标签页和登录（它只用这几个后台的标签页，缺的会在后台新开一个）。
2026-10-10 在 Chrome 154 上真实跑过 `doctor`、`uni-campaigns`、素材库与一个千川只读身份请求，并在测试计划上真实写入过（[验证记录第五十三、五十四节](docs/VALIDATION.md)），其余命令在这种方式下只有离线测试。

在这个新开的 Chrome 里登录**同一家店**的千川（要进到广告账户页，地址里带 `aavid=`）、罗盘、抖店。调试端口能完整操作这个 Chrome 里已登录的账号，所以只用它登录这几个后台；不要在里面打开抖店的「订单报备」页，打开即登出。

```bash
node bin/dy.mjs doctor --site qianchuan,compass,fxg      # 每个站点的 tab 都应是 on-site（开着该站点、不在登录页）；needsLogin 不是状态
mkdir -p ~/dy-work && chmod 700 ~/dy-work                # 结果文件放这里：里面有商品与销售数据，不要放进仓库

export DY_EXPECT_SHOP_ID=<店铺ID>                         # 建议设：每条命令先核对「这份登录是谁」，不符就不发请求（退出 79）
export DY_EXPECT_AAVID=<千川广告账户号>                    # 千川地址里 aavid= 后面的数字；店铺 ID 用你自己核对过的记录

node bin/dy.mjs qianchuan aweme-accounts --out ~/dy-work/awemes.json                     # 其中的 userId 就是下面的 <抖音号userId>
node bin/dy.mjs overview products --aweme <抖音号userId> --out ~/dy-work/overview.json   # 全部商品 × 销售数据 × 可否建计划
node bin/dy.mjs qianchuan uni-campaigns --scene all --out ~/dy-work/plans.json           # 全域与商品乘方计划
```

建一条测试计划再调整。**写命令不加 `--execute` 只是预览**：会读平台，什么都不写；看过预览，再在同一条命令末尾加上它。新计划一建成就是开着的，所以开始日放在将来、带上 `--pause-after-create`；第一次练习请选一个没有任何计划的商品，因为建全域计划会让平台暂停与它互斥的标准推广计划、终止小店随心推订单（不可恢复）。

```bash
node bin/dy.mjs qianchuan plan-create-uni-product \
  --name "<测试计划名>" --aweme <抖音号userId> --product <商品ID> \
  --bid custom --budget 300 --roi <ROI目标> --start <开始日，将来> --end <结束日> \
  --qcpx off --aigc off --pause-after-create          # 加 --execute 后，结果里的 created.adId 就是 <计划ID>
node bin/dy.mjs qianchuan plan-budget --id <计划ID> --from 300 --to 400
node bin/dy.mjs qianchuan plan-roi --id <计划ID> --from <现ROI> --to <新ROI>
node bin/dy.mjs qianchuan plan-rename --id <计划ID> --from "<测试计划名>" --to "<新名>"
node bin/dy.mjs qianchuan plan-delete --id <计划ID> --from "<新名>"           # 删除不可恢复
```

完整的顺序——每一步的命令、期望输出、停止条件、真实跑过没有——在 [新电脑上手手册](docs/PLAYBOOK.md)。
Windows 上请手动带参数启动 Chrome，写法在 [参考](docs/REFERENCE.md) 的「准备」一节。启动脚本在 macOS 上真实启动过一次（另一个端口、一次性的用户数据目录，没有在它起的 Chrome 里登录过）；真实验收用的是手动启动的 Chrome（参数相同）。

## 写入的规则

- **先预览**：不加 `--execute` 的写命令只读不写，打印将要写入什么；预览结果里的 `platformEffects` 写着这次写入会连带影响什么，先读它。
- **只发一次，不自动重试**。写完读回，每个对象各有结论（`VERIFIED_SUCCESS` 是写了且读回确认；其余结论怎么办见 [手册](docs/PLAYBOOK.md) 第 9 节）。结果不确定或命令被打断时，先读、不重发。
- **批量写必须串行**：平台不允许并发写，同时发多条会报 `8063 存在正在处理的全域投放项目, 请稍后重试`，批量操作务必一条一条串行执行。
- **`--from` 写明你认可的现状**：现状变了就不写。
- 工具不替你设预算或 ROI 的上限，也不另外确认；只有页面自己的规则（最低预算、重名、ROI 上限……）会拦下。

| 退出码 | 意思 | 怎么办 |
|---|---|---|
| `0` | 跑完。预览也是 `0` | 写命令看每个对象的结论；读命令看 `complete` |
| `1` | 失败，或结果未知 | 先读平台上现在是什么，不按退出码重发 |
| `2` | 参数错误或发送前被拒绝，什么都没发 | 照提示改命令 |
| `76` | 验证码或限流 | 立刻停止对该平台的请求，到浏览器里处理，不要重试 |
| `77` | 登录失效 | 回调试 Chrome 重新登录，`doctor` 显示 `on-site` 再继续 |
| `79` | 登录的不是你指定的账号，命令自己的请求没发 | 换成对的登录，不要改期望去「让它通过」 |
| `130` | 被打断，写命令可能已经发出 | 先读，不要重跑 |

## 真实验收到哪一步

| 范围 | 状态 |
|---|---|
| 四个站点的读命令 | 在线上跑通过的：罗盘 107 条里 106 条（默认参数各一次），千川 61 条里 34 条，抖店 42 条里 21 条，百应 51 条里 14 条；应答符合结构检查，多数没有与页面逐字段对账。其余只有离线测试 |
| 千川「推商品 · 商品自选 · 控成本」全域计划：新建、批量新建、暂停、改名、预算、ROI、结束日与长期、开始日、增删商品、智能优惠券、AIGC、删除 | 真实执行并读回；改动只落在工具自己新建的测试计划上（开始日都在将来），用后删除 |
| 千川「放量」全域计划 | 新建、暂停、改预算、删除真实执行过；日期、商品、智能优惠券、AIGC 的命令不接受放量计划 |
| 千川「商品乘方」计划 | 能读（`--scene overall`）。升级/切回、日预算、ROI、改名、删除、表单编辑、启停及旧页直接新建两次曾在测试计划上真实执行。2026-12-03 `plan-create-overall-product` 已升级支持新版 `/create-ad/overall-product` 与 `--alliance-cost`（B 级，仅离线与线上只读预览，未实盘新建）。见手册 6.11 |
| 千川「推直播间」与直播加热 | 2026-12-02 真实执行过 `heat-start` / `heat-switch` / `heat-stop` / `heat-edit`（放量）/ `plan-roi` / `boost-start`（94 写）。2026-12-03 新增 `boost-edit`、`plan-live-video-remove`、`search-boost-*`（4 条）、`heating-*`（5 条）并修复 `boost-start` / `heat-stop` / `heat-start`；这批新增与修复均已完成离线测试与线上只读预览，尚未实盘 `--execute`（[第八十七节](docs/VALIDATION.md)） |
| 千川素材追投的净成交ROI 与店铺新客、商品挂车视频 | 2026-12-04 `heat-start` 加 `--goal net-roi` 与 `--new-customers shop`（请求体与页面真实建成的一条逐字节相同），新读命令 `product-videos`；离线 + 线上只读，工具自己没写过（[第八十八节](docs/VALIDATION.md)） |
| 千川直播计划 2026-12-07/08 补齐（3 项） | `heat-edit` 补净成交ROI 控成本追投改预算（A 级）与改 `--roi`（B 级）；`boost-tasks` 直播计划改读一键调速列表（A 级）；`plan-live-videos` 输出视频+直播间画面三口径并与大计划基础消耗核对（2026-12-08 线上只读实测通过，前两项仅离线验证） |
| 千川 2026-12-07 晚离线补齐（4 项） | ① `plan-switch` / `heat-switch` / `search-boost-switch` 允许开启「系统暂停」（`adOptType: 4`）计划/追投并明确标明原状态；② 新写命令 `aweme-auth-apply`（提交直播全域授权申请，会给达人发站内信，默认仅预览）；③ `material-tags-set --plan` 支持计划内达人主页视频打标签并做严格读回校验（未落库如实报 `FAILED`）；④ `plan-edit-materials` 补商品卡删达人主页视频（`Vids` + `LegoMids`；加达人视频未录包不做）。四项均纯离线验证，未线上跑过（[第九十节](docs/VALIDATION.md)） |
| 千川的报表导出、定向包、素材、标签、图文 | 一部分真实执行过，结论不全是读回确认；逐条见验证记录 |
| 千川素材库的视频和音频上传 | 视频：上传、公开、绑定进视频库，以及详情、改名、标签、移除，在合成的测试视频上真实执行并读回过（2026-10-14）；音频只到提交（没公开、没绑定：绑定删不掉），音频库读过三次、都是空的；大于 5 MiB 的分片路径和 mov 没跑过（[第六十一节](docs/VALIDATION.md)） |
| 抖店、罗盘、百应的写命令，千川其余写命令 | 只有离线测试，没有对真实平台执行过：第一次用请先预览，拿一个改坏了也无妨的对象 |

以上都来自同一个账号、每项只有少数几次观察，你的账号可能不同（例如放量要账户在平台白名单里）。没有观察到工具建的计划产生过消耗，「真的投出量」没有被验证。
**凌晨的数据窗口**：平台在凌晨有一段时间还没有昨天的数据（2026-10-10 凌晨见到）。罗盘的读命令先读页面日期选择器的配置，默认窗口止于平台有数据的最后一天——通常是昨天，凌晨是前天，这时 stderr 多一行 `[WINDOW_NOT_YESTERDAY]`，不是故障。那一晚除 `index-config` 外的每条罗盘读命令都在线上成功跑过一次（验证记录第四十八节）。各页面的选择器不是同时出昨天的数据：2026-10-10 07:47 商品卡列表、商品流量、商品列表、直播榜、直播复盘这些命令的窗口已止于昨天、没有提示行，其余命令仍止于前天、带提示行（第四十九节）；09:14 再跑，交易、结算、退款、商品卡、类目这些也已止于昨天（79 条里 42 条），售后、客服、短视频、达人、搜索、人群等 37 条仍止于前天（第五十节），15:34 已全部止于昨天（第五十一节）。
每一条的证据在 [验证记录](docs/VALIDATION.md)，逐命令的状态在 [功能总图](docs/MODULE-MAP.md) 第九、十二节。

## 文档

| 文档 | 内容 |
|---|---|
| [docs/PLAYBOOK.md](docs/PLAYBOOK.md) | 新电脑上手手册：从启动浏览器到建计划、调整、删除，一步一条命令 |
| [docs/REFERENCE.md](docs/REFERENCE.md) | 完整参考：准备、常用命令的示例、会话文件直连（HTTP）、全部命令的逐命令表 |
| [docs/HANDOFF.md](docs/HANDOFF.md) | 当前状态、缺口、约定——接手开发先读这一份 |
| [docs/VALIDATION.md](docs/VALIDATION.md) | 验证记录：每次真实读写做了什么、结论与边界 |
| [docs/MODULE-MAP.md](docs/MODULE-MAP.md)、[docs/FEATURE-MAP.md](docs/FEATURE-MAP.md) | 功能总图与接口进度 |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)、[docs/WRITE-PLAN.md](docs/WRITE-PLAN.md)、[CLAUDE.md](CLAUDE.md) | 两种传输的取舍与证据；写命令的契约；开发约定 |

## 开发

- `npm test`：全部离线，不连浏览器、不碰平台，几分钟内跑完。
- 账号标识、店铺名、商品标题、经营数字不进仓库；抓包和结果文件放在仓库之外。
- 提交前的检查与合并流程见 [tools/dev/README.md](tools/dev/README.md)。
- 这个仓库是一份不带开发历史的快照。

# 千川 CRUD 交付与剩余范围（2026-09-30）

本轮接通的是**计划生命周期、素材标签、基础定向包与自动规则的具名命令**，不是功能地图所有子项的完成声明。千川现有 105 条注册命令：61 条读取、44 条写入（2026-10-09 傍晚；那天下午是 94 条，傍晚先登记了批量建计划 `plan-create-batch`，再登记了第四批十条——八读两写，见「可用入口」表后的一段；2026-10-01 是 84 条，之后登记了选品抽屉 `plan-product-candidates` 与全店托管计划的排除商品 `shop-plan-excluded`，再之后是编辑表单的整计划更新五条 `plan-edit-detail`、`plan-edit-products`、`plan-edit-form-aigc`、`plan-edit-qcpx`、`plan-edit-start`，和导出文件三条 `report-download-fetch`、`report-file-parse`、`report-export`；Codex 交接时是 46 条，之后 tools2、全店托管新建、素材与起量、报表 / 账号 / 异步批量和直播 / 计划编辑的命令登记进来，见 [VALIDATION 第二十二节](VALIDATION.md)）。下面区分代码能力、离线验证和真实平台证据；接手现场及其他模块遗留问题见 [接手记录](HANDOFF-2026-09-30.md)。

**2026-10-01 补记**：当天的第二批真实执行（用户「同意第二批」；脚本 `tools/acceptance-qc-run2.mjs`；对象都是工具自己新建、名称带「DY验收」、全部清理）补上了 `plan-edit-aigc`、定向包的再一次创建 / 删除与第一次复制、素材（图片上传、改名、打标签、删除，图文新建与删除）和报表导出任务的真实执行；经过、计数和一处失误见本文最后一节「第二批真实执行（2026-10-01）」。下面被它改变的格子（可用入口表的计划、素材、定向包与报表行，功能地图的 QC-10 / 11 / 12 / 15）已按那一节改写；QC-07 的「启动与批量写入仍待验」另按 2026-09-30 夜的验收改了；其余格子仍是 2026-09-30 的写法。

## 可用入口

| 对象 | 新建 | 查询 | 修改 | 删除 |
|---|---|---|---|---|
| 全域推商品计划 | `plan-create-uni-product`：商品自选，控成本 / 放量（可加 `--pause-after-create`） | `uni-campaigns` 四视图、`campaign-detail`；新建前的选品抽屉 `plan-product-candidates`（每个商品页面自己的可选判断 `available` 与行下原因，`inShopPlan` 为真的商品选了会被新计划从全店托管里接走；命令文件加共用件 `product-picker.mjs`；B 级，2026-10-09 线上读过，[第三十四节](VALIDATION.md)）；全店托管计划的排除商品 `shop-plan-excluded`（请求 A，键 `blockedProductIds` B；2026-10-09 线上读到的就是缺这个键：答 SCHEMA_MISMATCH，排除名单现在读不出；只走页面） | `plan-switch`、`plan-budget`、`plan-roi`、`plan-rename`；`plan-edit-aigc`（只开不关；关用 `plan-edit-form-aigc --to off`）；整计划编辑（编辑表单的 `ad/update`，B 级，2026-10-09 在一条控成本测试计划上都真实执行过，[第三十五节](VALIDATION.md)；先 `plan-edit-detail` 看 `editForm.rebuildable`）：`plan-edit-products`（增删商品）、`plan-edit-form-aigc`（AIGC 开 / 关）、`plan-edit-qcpx`（智能优惠券）、`plan-edit-start`（开始日期，要白名单 `uni_modify_delivery_date`）；共用件 `edit-form-body.mjs`（纯构造与核对）、`edit-form-detail.mjs`（adDetail 请求与契约）、`edit-form-reads.mjs`（编辑页的其他读）、`edit-form-write.mjs`（共用的写运行） | `plan-delete`，仅推商品，最多 10 个目标 |
| 全域推直播间计划 | `plan-create-uni-live`：控成本 / 放量（`--mode custom|nobid`；放量含每日时长与权益预估，可加 `--pause-after-create`）；2026-12-15 原始 chunk + 离线 fake + 真实只读 preview，未真实创建 | 已知 ID 可用 `campaign-detail`，直播详情形状仍待实证；直播列表尚无命令 | 生命周期命令按计划字段及操作许可判断支持范围 | 未实现直播删除，暂停用 `plan-switch --to off` |
| 素材库 | 图片：`asset-upload-image`（上传并入库，两次写）；图文：`asset-create-atlas`（用库里已有的图片）；视频上传未实现 | `materials`、`material-atlases`、`material-detail` | `material-rename`、`material-tags-set` | `material-delete`（`--type` 视频 / 图片 / 图文三种） |
| 素材标签 | `material-tag-create` | `material-tags` | `material-tags-set` 修改素材关联；标签本身重命名未实现 | `material-tag-delete` |
| 基础定向包 | `audience-package-create` | `audience-packages`、`audience-package-detail`、`audience-package-ads` | `audience-package-update` | `audience-package-delete`（要已加载的原生 Tools 页，见工具交付） |
| 自动规则 | `auto-rule-create` | `auto-rules`、`auto-rule-detail`、`auto-rule-availability`、`auto-rule-targets`、`auto-rule-records` | `auto-rule-update`、`auto-rule-switch` | `auto-rule-delete` |
| 定向辅助 | — | `custom-crowds`、`districts`、`industry-tags` | — | — |
| 报表导出任务 | `report-export-submit`：新建一个导出任务；`report-export`：提交 → 等 → 取回 → 读 → 删任务一条命令走完（默认预览；2026-10-09 线上跑过一整条链，[第三十五节](VALIDATION.md)） | `report-downloads`、`report-download-status`（读状态与下载链接，不下载文件）；`report-download-fetch`（取回已完成任务的文件）、`report-file-parse`（本地读 .xlsx / CSV / ZIP）（2026-10-09 作为 `report-export` 链的步骤线上跑过，第三十五节） | `report-download-regenerate`（重新生成，没有真实执行） | `report-download-delete` |
| 批量新建全域推商品计划 | `plan-create-batch`：每个商品一条计划，把 `plan-create-uni-product` 对每个目标各跑一次（至多 20 个目标；先预览全部、逐个建、遇到第一个没成功的就停，不自动清理；2026-10-09 傍晚线上跑过一批三个目标，[第三十八节](VALIDATION.md)） | 结果的 `exists`、`wayBack`、`goOn` | — | `plan-delete --agreement`（结果的 `wayBack.deleteAgreements` 是现成的文件内容） |
| 账户日预算 | — | `budget`、`budget-min-limits`（平台给本账户的最低计划预算） | `account-budget-set`（账户日预算，B 级，只有离线验证） | — |
| 审核与 AI 修复 | — | `audit-progress`、`audit-suggestions`（计划为什么被拒）、`ai-repair-status`、`ai-repair-tasks`（AI一键过审卡片、近 7 日修复记录）、`pre-audit-tasks`（素材预审）、`plan-brothers`、`plan-roi-log` | `ai-repair-auto-approve`（开 / 关 AI 修复的自动采纳，B 级，只有离线验证） | — |

**千川第四批十条（2026-10-09 傍晚登记，只有离线验证）**：文件在 `src/commands/qianchuan/`，读 `budget-min-limits.mjs`（请求与应答形状 A）、`plan-brothers.mjs`（请求 A、条目 B）、`plan-roi-log.mjs`（B）、`audit-progress.mjs`（B）、`audit-suggestions.mjs`（B）、`ai-repair-status.mjs`（请求 A、含义 B）、`ai-repair-tasks.mjs`（B）、`pre-audit-tasks.mjs`（B），写 `account-budget-set.mjs`（B）、`ai-repair-auto-approve.mjs`（B）；两个共用件：`audit-common.mjs`（审核的 URL 表、码表与页面文字）和 `record-fields.mjs`（字段读取器：缺或 null 是 null，别的类型是点名记录与字段的 `SCHEMA_MISMATCH`）。两条写命令默认预览、`--execute` 才写、只走页面传输、身份前置核对、单目标固定名（`account-daily-budget`、`ai-repair-auto-approve`，从不用账户 ID 当目标 ID）、独立读回、复原：账户日预算的改动与复原各用掉当日 20 次修改次数中的一次；AI 自动采纳的复原只复原开关，开着期间平台已采纳进计划的修复和 `--original delete` 删掉的原素材都复原不了。读命令允许 `--transport http`，HTTP 形态都没抽样。**没有一条在真实平台上运行过。**

新工具命令的类型化规格、示例、来源和限制见 [工具交付](QIANCHUAN-TOOLS.md)；基础定向包已完成真实 CRUD 与清理（第二批又新建、删除了一个，复制被平台拒绝，见最后一节与工具交付）；规则新建受当前账号原生升级策略限制，规则写入尚未真实验收。

所有写命令默认预览，预览会读取平台但不发送业务写请求；`--execute` 才进入写入路径，只发送一次，独立读回后裁决。HTTP 写入一律在发送前拒绝。真实操作约定仍适用，示例中的参数必须由调用方提供。

**建后暂停**：三条创建命令（`plan-create-uni-product`、`plan-create-uni-live`、`plan-create-shop`）带可选的 `--pause-after-create`：创建的应答一点名新计划的 adId，命令就在任何读回之前自己发一次暂停（`plan-switch --to off` 的那个请求），不必再用第二条命令；两个写各自读回、各有判词（`items` 两行，`platformWrites` 2，两个都 VERIFIED 才算整体成功，结果的 `pauseAfterCreate` 有两个写各自的毫秒数）。暂停不成（应答没点名 adId、被拒、读回仍是开、碰到墙或登录失效）会在 stderr 大声说计划在开 / 可能在开（`[PLAN_IS_ON]`、`[PLAN_MAY_BE_ON]`、`[PAUSE_NOT_CLEAN]`），退出码非零，并给出 `plan-switch --id <adId> --to off`；不重试，也不替应答没点名的计划暂停。不带选项时三条命令与以前逐字节相同。商品自选控成本这一条 2026-10-09 真实跑过一次（[第三十五节](VALIDATION.md)：创建与暂停都 VERIFIED_SUCCESS，创建应答到暂停被平台应答 343 毫秒）；放量计划上的这个选项、推直播间与全店托管计划的暂停、这两类计划的创建本身、不给开始日和结束日（「从现在起」）的创建都没有真实执行过。

## 使用示例

先用本地帮助确认选项（不连接浏览器）：

```bash
node bin/dy.mjs qianchuan --help
node bin/dy.mjs qianchuan plan-create-uni-product --help
node bin/dy.mjs qianchuan plan-delete --help
```

以下读取和预览需要已登录的千川页面；变量由操作者填写，不从刚读到的身份生成期望身份：

```bash
# 查询计划、授权抖音号与详情
node bin/dy.mjs qianchuan uni-campaigns --view product --bid custom --max-pages 1
node bin/dy.mjs qianchuan aweme-accounts --goal product
node bin/dy.mjs qianchuan campaign-detail --id "$PLAN_ID"

# 修改预览；--from 是上一次确认的值，变化后拒绝该目标
node bin/dy.mjs qianchuan plan-switch --id "$PLAN_ID" --from on --to off
node bin/dy.mjs qianchuan plan-budget --id "$PLAN_ID" --from 300 --to 400
node bin/dy.mjs qianchuan plan-roi --id "$PLAN_ID" --from 2.5 --to 2.6
node bin/dy.mjs qianchuan plan-rename --id "$PLAN_ID" --from "$OLD_NAME" --to "$NEW_NAME"

# 新建预览：金额为元；下列参数只是演示，不代表投放建议
node bin/dy.mjs qianchuan plan-create-uni-product \
  --name "$NEW_NAME" --aweme "$AWEME_ID" --product "$PRODUCT_ID" \
  --budget 300 --roi 2.5 --qcpx off \
  --expect-shop-id "$SHOP_ID" --expect-aavid "$AAVID"

# 删除预览：不可恢复，仅支持推商品计划
node bin/dy.mjs qianchuan plan-delete --id "$PLAN_ID" --from "$OLD_NAME"
```

确认对象及变化后，在同一调用上加 `--execute`。结果为 `ACCEPTED_UNVERIFIED` / `INDETERMINATE` 时先查详情，不能凭未成功退出重发。素材库的列表比写入慢（页面自己也等 2 秒再刷新），所以素材、标签和报表导出任务命令的读回，在还看不到变化时会等 2.5、4、6 秒再读（`material-tags-set` 再加 10、15、20、30、30 秒，最多读 9 次、共 117.5 秒，只有离线测试；只重复读，写不重发，被平台拒绝的写不等；契约见 [WRITE-PLAN 第四节](WRITE-PLAN.md)）；等过之后仍是 `ACCEPTED_UNVERIFIED` 的写**可能已经生效**：先独立读那个对象，不要重跑（重跑是第二次上传并入库；删除之后重传同样的字节，平台还回过同一个图片 ID，图片还在库里时再传会怎样没试过）。新建可能改变同一抖音号下其他投放状态；逐命令帮助和 `platformEffects` 列出前端已知副作用，当前读回不会核查所有被影响计划。创建不是可逆改值，恢复只提供可支持的暂停路径；直播创建不再输出一个会被 `plan-delete` 拒绝的删除命令。

## 本轮修复与验证重点

1. `create-reads` 引用了未导出的 `ADVERTISER_ROLE_INTERNAL_ACCOUNT`。按前端 `uni-creation/index~95.ad45bf2f.js @58787` 的 `InternalAccount=104` 补齐常量，恢复创建模块加载。
2. 账户启动请求测试仍要求 `gfversion`，而已保留实现和抓包说明是仅带 `aavid`；同步测试，并检查新增的 `advertiserRole` / `isDouyinRetail` 字段。
3. 接通前任已写但未调用的 `readSubmitGates`：创建读取店铺限制（推商品、非内部账户）和 `order_create` 风控；发送前重新检查。`ShopForbid=2` 按页面规则阻止非零售账户创建；不自行增加预算、ROI 或体验分阈值。明确的 `decision.reject=true` 即停止（76），即使缺显示文案也不会发送创建请求。
4. 产品和直播的预览、请求顺序、写前变更、拒绝、异常结构、内部账户/零售例外、单次发送及独立读回均有离线测试。`qianchuan-cli-crud.test.mjs` 特别通过生产注册表运行，**不注入命令表**，防止再次出现文件测试全过但 CLI 没入口。
5. 真实商品详情的 `desc[productId]` 可为数组；接受空数组为可投，非空数组仍阻止，标量仍报结构错误，并补回归。
6. 接入前任 10 个未注册命令。`tools/live-sample.mjs` 继续自动排除所有声明 `--execute` 的命令；不会因为注册而把写命令纳入真实抽样。

## 功能地图逐项状态

| 编号 | 本轮后已有能力 | 仍未完成 / 所需证据 |
|---|---|---|
| QC-01 | 身份、余额、账户预算读取；创建读取账户角色/能力 | 可用广告账户切换与完整权限表；真实期望身份核对 |
| QC-02 | 推商品四视图查询、详情、新建与生命周期修改；全店托管计划的排除商品 `shop-plan-excluded`（读，2026-10-08 登记，2026-10-09 线上读过一次，答 SCHEMA_MISMATCH） | 更多筛选、状态实例、全店托管新建；排除商品的键 `blockedProductIds` 线上读到的每一处都没有（第三十四节），改排除商品的写（`batch-block-product`）没有请求体证据、没做 |
| QC-03 | 直播控成本/放量创建路径（真实写未做）；按 ID 详情读回 | 完整直播列表请求、播前/在播视图、直播真实详情、直播删除 |
| QC-04 | 标准推广列表 | 非空应答、标准推广的创建/复制/完整编辑契约 |
| QC-05 | 开关、详情状态/操作许可、诊断、锁定原因 | 关闭/审核/冻结真实样本、审核记录 |
| QC-06 | 商品控成本/放量、直播控成本/放量创建；整计划编辑（编辑表单的 `ad/update`：商品、AIGC、智能优惠券、开始日期，`plan-edit-*`，B 级、离线） | 复制、素材 / 标题 / 排除素材 / 抖音号的编辑；整计划编辑的请求从没抓到过、未真实执行；前端 ROI 上限建议只记录限制，尚未完整建模 |
| QC-07 | 启停、推商品删除、单计划改名 | 改名原生 UI 来源仍为 C 级，但工具已真实改名并读回；直播删除仍待验。启动与批量写入已在 2026-09-30 夜的验收里真实执行并逐目标读回（只在工具新建的未来开始的测试计划上做过，没有对在投计划写过；[VALIDATION 第二十一节](VALIDATION.md)） |
| QC-08 | 日预算、ROI 修改及冲突保护 | 出价、地域、投放时间修改的调用体、限制条件和读回字段 |
| QC-09 | 列表/详情中的关联商品，新建时选商品；选品抽屉 `plan-product-candidates`（页面的可选规则与原因：同抖音号已有全域计划即互斥、全店托管接管、店铺授权、灰置；B 级，2026-10-08 登记、2026-10-09 线上读过，第三十四节） | 在已有计划添加/移除商品（`plan-edit-products`，B 级，2026-10-09 在测试计划上加减过一个商品，第三十五节）的副作用；`plan-create-uni-product` 没有接选品抽屉 |
| QC-10 | 视频/图片/图文查询、改名、标签 CRUD/关联、删除；图片上传（`asset-upload-image`）、用库内图片新建图文（`asset-create-atlas`）；写入后的读回会等列表追上 | 视频上传与媒体文件处理、图文音频。第二批在真实账户上做过：图片上传、改名、打标签、删除，图文新建与删除，标签新建与删除，结果都有独立读取佐证（改名、打标签是读回当场没看到、之后独立读到的）；没有真实执行：视频删除，视频与图文的改名和打标签（改名、打标签只在图片上做过）；`material-delete` 的失败条目从没见过 |
| QC-11 | 创建使用页面默认智能素材；详情中已有创意字段；`plan-edit-aigc` 开启 AIGC 动态创意（只开不关；第二批在工具新建的 `--aigc off` 测试计划上真实执行并读回，计划随后删除） | 独立计划创意列表、增删关联、标题封面与审核效果；AIGC 的关闭（`plan-edit-form-aigc --to off`，B 级、离线、未执行）；放量计划（命令挡下）；原有 26 条计划的 AIGC 都是关着的，没有动 |
| QC-12 | 两个独立基础包真实 CRUD 与清理、非空详情/无关联读取；并发与完整读回；第二批又真实新建并删除了一个基础包（删除要原生 Tools 页，见工具交付） | 完整 audience 转换、legacy、有绑定的逐计划同步验证；复制：第二批真实运行一次，被平台拒绝，原因未知（原话没保存），还没有被接受过的复制 |
| QC-13 | 自定义人群包、地域、行业类目字典 | 兴趣行为/达人粉丝/关键词、覆盖预估 |
| QC-14 | 授权抖音号、配额、引导商品；创建准入与放量建议；可投商品（选品抽屉 `plan-product-candidates`，B 级，2026-10-09 线上读过） | 其余建议/准入、真实接受范围；选品抽屉的达人账户与推荐页签 |
| QC-15 | 13 个报表视图；导出任务 `report-export-submit`、`report-download-status`、`report-download-delete`（第二批各真实执行一次：一个小导出、读状态、删除） | 素材/搜索词/人群等明细、`report-download-regenerate`（没有真实执行）、导出文件内容核对（`report-download-fetch`、`report-file-parse`、`report-export` 已有，2026-10-09 在线上跑过一整条链，第三十五节；别的导出种类没跑过）、异步任务续取 |
| QC-16 | 一键起量列表 | 创建/停止起量、素材加热 |
| QC-17 | 列表、详情、CRUD、启停；新增开放检查、对象搜索、运行记录，后两者真实为空 | 当前账号禁止规则新建；有开放账号后验真实写、部分成功、复杂 ROI、非空记录 |
| QC-18 | 批量任务列表、同步写逐目标裁决 | 计划组；超过 10 个目标的异步提交/轮询/对账 |

以上缺口仍未完成。2026-09-30 后续已取得自动规则和定向包的表单懒加载代码及调用体，不再只是旧路径表；详见 [补采证据](QIANCHUAN-EVIDENCE-2026-09-30.md)。本轮已据此实现基础规格、10 条具名命令及读回；剩余字段与真实验证见 [工具交付](QIANCHUAN-TOOLS.md)。

## 本轮工具域增量

两个独立基础定向包已真实创建、修改并删除，无关联计划；修复请求层与服务端格式，最终完整三步均读回通过。新增规则开放检查、对象搜索、运行记录查询。当前账号原生禁止规则新建，命令按原生策略拦截；不是待填参数就能验收。异常与范围见 [工具交付](QIANCHUAN-TOOLS.md)。

## 第一阶段计划真实验收与边界

用户确认具体方案后，工具对新建测试计划 `1877723005380652` 完成 **创建 → 暂停 → 改名 → 改预算 → 改 ROI → 删除**，每步均独立读回为 `VERIFIED_SUCCESS`。最终已删除，原有 26 条全域推商品计划的已比较列表字段未变。8 次业务写请求中另有 2 次明确拒绝：首个候选商品互斥、预算修改幅度不足 100 元；均读回后才形成新的请求，没有自动重试。

此验收仅覆盖一条未来开始的商品控成本计划。未验证放量、直播、启动、批量、素材标签和 HTTP 写入；未逐项核对标准推广/随心推，也未对账消费报表。原生请求来源等级（B，改名 C）与工具真实执行证据分开，成功执行不证明存在原生 UI 调用点。运行身份为 `NOT_CHECKED`，没有伪造期望身份核对。

以上「未验证」只指这一次验收，之后有两次真实执行：2026-09-30 夜的验收做了启动、批量写和空素材标签的新建与删除（[VALIDATION 第二十一节](VALIDATION.md)）；2026-10-01 的第二批见下一节，它从 02:01 那次运行起带了取自历史基线（项目自己 2026-09-28 的原生抓包，不是用户手给的）的期望身份，并得到 `MATCH`。

最新专项/全库测试见 [接手记录](HANDOFF-2026-09-30.md)；之前计划阶段为 766/766，全库 3344 通过、25 个原有抖店/百应失败；2026-10-01 的 `ad55d91` 上整套离线测试是 6697 条（6696 通过、0 失败、1 跳过，277 个测试文件；`31184a1` 上是 6376 条、258 个文件）；`interrupt-snapshot` 与 `driver-wiring` 并入之后（2026-10-02）是 6871 条（6870 通过、0 失败、1 跳过，290 个测试文件，见 [VALIDATION 第二十四节第 10 点](VALIDATION.md)）。真实协议、请求计数、清理比较、商品选择器及自动规则/定向包证据索引见 [完整验收记录](QIANCHUAN-EVIDENCE-2026-09-30.md)。三个新增字典读取未做本轮页面/HTTP 抽样；旧读取抽样见 [VALIDATION 第十六节](VALIDATION.md)。

## 第二批真实执行（2026-10-01）

**约定**：用户看过预览后同意第二批（「同意第二批」，2026-10-01）：计划、定向包、素材、报表四组，只动运行自己新建的对象，名称带「DY验收」前缀（标签 `dy-验收-1001`）；计划里是 **20 条写命令、22 个写请求**（图片上传算两个请求），全部由运行自己清理；原有 26 条计划一条都不碰。执行脚本 `tools/acceptance-qc-run2.mjs`（`4bfe3f8`，之后又扩展）只调已注册的命令（`dy … --execute`，每条命令一个写、不重试），先读每一类对象的基线、结束时对账，遇到第一个意外结果就停下、自己不清理。

**身份**：02:01 之前的运行（01:20、01:34 启动的）没有独立的店铺 ID，`identity: NOT_CHECKED`；从 02:01 那次起每条命令都带身份核对（`--identity-from`，值只放进子进程的环境变量，不进日志和步骤文件）。期望取自历史基线里的店铺 ID 与广告主 ID：项目自己 2026-09-28 的原生抓包（18 条身份记录，三个站点指向同一家店），2026-10-01 由 Codex 只读找到并复核；不是用户手给的，也从不拿当次应答当自己的期望。带了核对的命令都得到 `MATCH`，`MISMATCH` 没有在真实平台上见过。

**经过**（脚本分 11 次启动，有的停在意外结果上、有的续跑；时间为 2026-10-01 北京时间）：

| 次 | 开始 | 做了什么 | 结果 |
|---|---|---|---|
| 1 | 01:20 | 读基线（26 条计划、0 个定向包、201 张图片、0 个图文、0 个标签、0 个报表任务）；计划组；定向包组 | 新建测试计划（商品控成本、未来开始、AIGC 关；14 个请求含读）、暂停（`plan-switch`）、`plan-edit-aigc --to on`（**第一次真实的 AIGC 写**）、删除，都 `VERIFIED_SUCCESS`；`audience-package-create`（基础包）`VERIFIED_SUCCESS`；`audience-package-copy` 被平台拒绝（outcome `FAILED`，1 个写请求，没有创建任何东西，平台原话没保存）；`audience-package-delete` 删那个包：`STATE_CONFLICT`、0 个写（发送前检查没能完成），运行停下，包留着 |
| 2 | 01:34 | 清理第 1 次的账本 | 工具自己开的原生「定向包管理」后台标签页成为第一个千川标签页之后，`audience-package-delete` `VERIFIED_SUCCESS`（1 个写） |
| 3 | 01:34 | 素材组（基线 201 张图片） | `asset-upload-image` 第一张：上传与入库两个写都发出，两个判词都是 `ACCEPTED_UNVERIFIED`（立刻读回，新行还没出现），运行停下；独立读到图片已经在库里（排第 0 位） |
| 4 | 02:01 | 续跑，接管第一张图 | `asset-upload-image` 第二张 `VERIFIED_SUCCESS` ×2（2 次读，等一次 2.5 秒：第一次带耐心读回）；`material-rename` 给第一张改名：`ACCEPTED_UNVERIFIED`（1 个写；立刻读回仍是旧名），独立读到新名随后出现 |
| 5 | 03:24 | 续跑，接管两张图 | `material-tag-create` `VERIFIED_SUCCESS`；`material-tags-set --add` `ACCEPTED_UNVERIFIED`（1 个写；4 次读、三次等待用完，标签没出现），之后独立读原始行，带着 `tags: ["<标签名>"]` |
| 6 | 03:28 | 续跑，接管两张图与标签 | `material-tags-set` 再来一次：`NO_CHANGE_NEEDED`、0 个写（已经打上，等于独立确认）；`asset-create-atlas`（用那两张图）`VERIFIED_SUCCESS`（3 次读）；`material-delete --type atlas` `VERIFIED_SUCCESS`（3 次读）；`material-delete --type image` 第一张：`OBSERVED_DESIRED_STATE`（1 个写；应答归不到那张图上，图已不在） |
| 7 | 03:32 | 续跑，接管第二张图与标签（**续跑失误**） | 第一张图在第 6 次已删除、没有被接管，创建它的那一步于是又跑了一遍：`asset-upload-image` 第一张（2 个写），`ACCEPTED_UNVERIFIED` ×2（4 次读，12.5 秒内没出现）；平台把同一份 PNG 的旧素材号又给了回来；事后图片在库里 |
| 8 | 03:39 | 再次接管第一张图，按选项跳步 | `material-delete --type image` 第一张：`OBSERVED_DESIRED_STATE`（1 个写） |
| 9 | 03:40 | 检验 | 新加的续跑闸门在那一步的命令发出之前停下运行（0 个写；它前面的基线读和接管时的独立读已经发出）：「img-up-1 would make a new object」 |
| 10 | 03:41 | 第二张图 | `material-delete --type image` 第二张 `OBSERVED_DESIRED_STATE`（1 个写）；同一标签页上被动的 `dy capture --with-values` 记下了原始应答（见「线上形状」） |
| 11 | 03:44 | 接管标签，跳过图片步 | `material-tag-delete` `VERIFIED_SUCCESS`；`report-export-submit` `VERIFIED_SUCCESS`（5 个请求）；`report-download-status` 读取正常；`report-download-delete` `VERIFIED_SUCCESS`；最后对账 `{}`：`ok: true`，一样不剩 |

**数与一处失误**：业务写请求实际发出 **24 个**（计划组 4；定向包 3——新建、被拒绝的复制、删除；素材 15；报表 2），约定的是 22 个。约定的 22 个里有一个（删除复制出来的包）没有发生：复制被拒绝、没有副本，按约定的序列只需要 21 个。**比 21 个多出的 3 个是第 7 次运行的续跑失误造成的**（操作上的失误，不是脚本按设计做的事）：第 6 次已经删掉第一张图，续跑没有把它列入接管，创建它的那一步于是又跑了一遍，即第二次上传同一张图（2 个写请求）和随后第二次删除它（第 8 次，1 个写请求）。多出来的对象都是工具自己做的、名称是约定的「DY验收图1-1001」、没有超出约定的对象范围，也都已删除。脚本因此加了续跑闸门：续跑（`--adopt`）时会做出新对象的步骤，除非用 `--create` 点名（或用 `--skip` 跳过），否则在那一步的命令发出之前停下（第 9 次运行验证了这一点：0 个写）。各次运行的写请求数：1：6、2：1、3：2、4：3、5：2、6：3、7：2、8：1、9：0、10：1、11：3。

**终态**（第 11 次之后另行核对，不靠运行器的结论）：原有 26 条计划按指纹（名称、目标、出价方式、预算、ROI 目标、起止日期、商品、开关）与第 1 次的基线逐条相同，没有多出的计划；定向包 0 个；图片库总数 201（等于基线）；标签 0 个；图文 0 个；报表任务 0 个；运行器自己的对账是 `{}`。工具新建的对象：测试计划一个（已删）、定向包一个（已删）、图片两张（其中一张做了两次，已删）、标签一个（已删）、图文一个（已删）、报表任务一个（已删）。

**逐命令结果**（判词是写入底座的：`VERIFIED_SUCCESS` = 应答已受理且独立读回确认；`OBSERVED_DESIRED_STATE` = 应答归不到目标上，但之后的读看到了要的状态；`ACCEPTED_UNVERIFIED` = 已受理，读回还没看到）：

| 命令 | 运行 | 判词 | 说明 |
|---|---|---|---|
| `plan-edit-aigc --to on` | 第 1 次（在 `--aigc off` 新建的测试计划上） | `VERIFIED_SUCCESS` | 2026-09-30 夜发不出的那个写（原有计划的 AIGC 全是关、平台不允许编辑放量计划，新建的计划默认开着）；命令关不回去，计划随后删除；第 1 次运行早于运行器保存整份结果的改动（`e749c45`），请求细节没有归档 |
| `audience-package-create` | 第 1 次 | `VERIFIED_SUCCESS` | 基础包，`--spec` 文件；规格内容与请求细节没有归档 |
| `audience-package-copy` | 第 1 次 | 被平台拒绝（`FAILED`，1 个写） | 运行器事先声明过的已知结果；平台原话没保存，原因未知；没有创建任何东西 |
| `audience-package-delete` | 第 1、2 次 | 第 1 次 `STATE_CONFLICT`、0 个写；第 2 次 `VERIFIED_SUCCESS` | 要原生 Tools 页（见「平台行为」第 4 点）；`POST /ad/ecom/marketing/api/v1/audience/del`，请求体键 `pkgId`、`aavid` |
| `asset-upload-image` | 第 3、4、7 次 | 第 3 次 `ACCEPTED_UNVERIFIED` ×2（立刻读回）；第 4 次 `VERIFIED_SUCCESS` ×2（2 次读）；第 7 次 `ACCEPTED_UNVERIFIED` ×2（4 次读，12.5 秒内没出现） | 经真实页面传输的 multipart 上传（共享改动 SC-1）在真实平台上可用；每次两个请求（`upload-image-by-mode`、`bind-image-to-owner`）；两次未证实的图片事后都在库里 |
| `material-rename` | 第 4 次 | `ACCEPTED_UNVERIFIED`（已生效；立刻读回仍是旧名，之后独立读到新名） | 耐心读回是这次之后才加的，改名没有再真实跑过 |
| `material-tag-create` | 第 5 次 | `VERIFIED_SUCCESS`（1 次读，没看到滞后） | 2026-09-30 夜已用空标签做过一次 |
| `material-tags-set` | 第 5 次（`--add`）、第 6 次（0 个写） | 第 5 次 `ACCEPTED_UNVERIFIED`（已生效；4 次读、三次等待用完，标签没出现）；第 6 次 `NO_CHANGE_NEEDED`（已经打上，等于独立确认） | 列表里的标签比等待覆盖的 12.5 秒出现得更晚，所以这条命令在真实平台上的耐心读回没能看到结果，独立读原始行才确认 |
| `asset-create-atlas` | 第 6 次 | `VERIFIED_SUCCESS`（3 次读） | 比较了图片数量和按顺序的图片 uri，没有比较音频 |
| `material-delete` | 图文：第 6 次；图片：第 6、8、10 次 | 图文 `VERIFIED_SUCCESS`（3 次读）；图片 `OBSERVED_DESIRED_STATE` ×3 | 图片删除的应答当时解析错了（见「线上形状」），后来按抓包改对（`5a52049`），**没有再真实重跑**；视频删除没跑 |
| `material-tag-delete` | 第 11 次 | `VERIFIED_SUCCESS` | 2026-09-30 夜已用空标签做过一次 |
| `report-export-submit` | 第 11 次 | `VERIFIED_SUCCESS`（5 个请求） | 一个小导出：全域投放、分天、推直播间，两天的范围、止于 9 天前 |
| `report-download-status` | 第 11 次 | 读取正常 | 读命令 |
| `report-download-delete` | 第 11 次 | `VERIFIED_SUCCESS`（1 次读，没看到滞后） | |

计划组里的 `plan-create-uni-product`、`plan-switch`（暂停）、`plan-delete` 在 2026-09-30 已真实执行过，这次又做了一遍，都 `VERIFIED_SUCCESS`。运行器读基线和对账用的注册读命令（`uni-campaigns`、`audience-packages`、`materials`、`material-atlases`、`material-tags`、`report-downloads`；前两个也用了 `--limit` / `--max-pages` 窗口）在真实账户上都正常。

**线上形状**（A 级：命令自己记下的所发请求与应答的形状，已遮。整份应答存在仓库外的步骤文件里，运行器从 `e749c45` 起才每条命令都存；第 1 次运行在它之前，所以那次的请求细节与平台原话没有归档）：

- `asset-upload-image`：`POST /ad/api/creation/v1/material/upload-image-by-mode`，multipart（`fileName`、`imageMode` = "3,16,2,155,216"、`Filedata`、`aavid`）；应答 `data`：`originWidth`、`originHeight`、`originRatio`，`images` 是 **6 个变体**的列表（每个有 `materialId`、`width`、`height`、`size`、`usedImageMode`、`imageWebUri`（52 个字符）、`imageWebUrl`、`signUrl`（2 个键））。入库：`POST /ad/api/creation/material/bind-image-to-owner`，请求体 `vids: [{file_name, web_uri, original_image_uri}]`；应答 `data.results` 是 1 个元素的列表（`materialId`、`width`、`height`、`size`、`statusCode`），`message` 为 "success"。800×800 的 PNG 落在模式 155（商品卡方图）。
- `material-rename` 与 `material-tags-set` 用同一个请求：`POST /ad/api/tool/v1/material/update-image-info`，请求体 `images_update_list: [{image_uri, file_name, skip_empty_tags}]`；应答 `data.results` 是 1 个元素的列表（`materialId`、`statusCode`）。
- `material-tag-create`：`POST /ad/api/tool/v1/tag-library/create-material-tags`，请求体 `tagName`；应答 `data` 里一个键下是标签对象（`tagId`、`tagName`），另有布尔的 `existed`。`material-tag-delete`：`POST /ad/api/tool/v1/tag-library/delete-material-tags`，请求体 `tagIDs`；应答 `data` 为 `{}`。
- `asset-create-atlas`：`POST /ad/api/creation/v1/material/bind-carousel-to-owners`，请求体 `fileName`、`description`、`images: [{uri}]`；应答 `data.carousel`（`materialId`、`images` 列表、`audio: {uri}`、`fileName`、`description`）。**图文列表的行带 `images` 列表，每个元素带 `webUri`**——代码里一直写着「从未抓到」的图文行形状；读回比较的就是名称、图片数量和按顺序的 uri。
- `material-delete`：图文 `POST /ad/api/tool/agw/bff/delete-image-aggregate`，请求体 `materialIds`；应答 `data.updateResults` 是 1 个元素的列表（`statusCode`、一个 `carousel` 对象、另一个列表）。图片 `GET /ad/api/creation/material/unbind-image?image_id_list=<uri>`；**应答 `data: { successUris: { "<广告主 ID>": ["<uri>"] }, failUris: {} }`：键是广告主（所有者）的 ID，uri 在列表里**（第 10 次运行里在同一个标签页上被动的 `capture --with-values` 看到；页面代码曾暗示键就是 id，中间一个「键是素材号」的猜测〔`80c3aa9`〕也是错的，`5a52049` 改对）。失败条目从没见过。
- `report-export-submit`：`POST /ad/api/data/v1/common/statQuery`（query 带 `reqFrom`；请求体 `DataSetKey`、`Metrics`、`Dimensions`、`refer`、`StartTime`、`EndTime`、`Filters`、`IsDownload`、`Extra`、`OrderBy`）；建出的任务文件名形如「近两年数据下载-全域推广-<起>-<止>-<任务号>.xlsx」。`report-download-delete`：`GET /ad/api/tool/v1/task/download/update?downloadId=…&operateType=…`。
- `audience-package-delete`：`POST /ad/ecom/marketing/api/v1/audience/del`，请求体键 `pkgId`、`aavid`。

**平台行为**（用这些命令时要知道的）：

1. **列表滞后**。素材库的列表落后于写入（页面自己刷新列表前也等 2 秒）。读回需要的读次数：图片上传 2 次（等一次）、图文新建 3 次、图文删除 3 次、图片删除 3 次；图片行上的标签键 12.5 秒内（4 次读）始终没有出现，几分钟后才读到；第 7 次运行里同一份 PNG 重新入库的行 12.5 秒内也没出现。标签新建 / 删除、报表任务新建 / 删除各 1 次读，没看到滞后。等过之后仍是 `ACCEPTED_UNVERIFIED` 的写可能已经生效：独立读那个对象，不要重跑。读回怎么等，见 [WRITE-PLAN 第四节](WRITE-PLAN.md)。
2. **没有标签的行根本没有 `tags` 键**；打了标签的行带 `tags: ["<标签名>"]`（是名字，不是 id）。此前代码里一直把「带标签的行」写作没见过。
3. **同样的图片字节得到同样的图片号**：重新上传一张已删除的图片的同一份 PNG，平台把旧的 `materialId` 又给了回来，库里的行以新的创建时间重新出现。
4. **Tools 应用的写需要原生 Tools 页**。`audience-package-delete`（`/ad/ecom/marketing/api/` 下的写）在页面传输选中的标签页是千川首页时，发送前就被拒绝（`STATE_CONFLICT`、0 个写）；工具自己开的原生「定向包管理」后台标签页成为第一个千川页面之后才成功。页面传输取浏览器列表里第一个就绪的千川标签页，而列表顺序跟着最近的使用走、不稳定：这类写之前马上确认。第一次拒绝的原因当时没有记录：「选中的标签页没有原生 Tools 的 SDK」与证据一致，没有被证明。怎么开那个标签页、怎么确认，见 [工具交付](QIANCHUAN-TOOLS.md)。
5. `audience-package-copy` 被平台拒绝，原话未知。
6. 素材、标签、报表的写走升级 / 工具接口（`/ad/api/…`），不需要 Tools 的 CSRF 页；这份记录没有写明这些运行用的是哪个标签页。

**没有做，以及没有重验的**：第二批里仍没有真实执行：`plan-create-shop`（本账号已有全店托管计划，跑不了）、工具域的其他计划 / 自动规则 / 定向包修改 / 关联 / 解除关联命令、`material-delete` 删视频、`report-download-regenerate`，以及千川其余和抖店、罗盘、百应的写命令。修复之后没有在真实平台上重验：图片删除（解析按抓包改对，之后只有测试）、`material-rename` 带耐心读回的版本；`material-tags-set` 的标签在列表里出现得比等待覆盖的 12.5 秒更晚。`audience-package-copy` 被拒绝的原因未知，`plan-edit-aigc` 与 `audience-package-create` 的请求细节没有归档。整批的逐次记录见 [VALIDATION 第二十三节](VALIDATION.md)。

## 商品乘方计划的原地升级与切回，以及现有写命令对乘方计划（2026-10-09 登记，离线；2026-10-10 真实执行，第四十四节）

账户里除了全域计划还有商品乘方计划（`adlabScene` 1，另一张表；`uni-campaigns --scene overall|all` 读）。此前工具对乘方计划只会读。这一节记两件事，登记时**都只有离线验证**；2026-10-10 凌晨在两条工具自建的测试计划上真实执行过，见本节最后的「真实执行」。

**原地升级与切回（两条新写命令）**。页面有「升级乘方」（全域 · 控成本计划，计划 ID 不变）和反向的「切换为全域投放」，各是**一个请求**，打在同一个端点 `POST /ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi`，元素里带 `AdlabScene`：

- `qianchuan plan-upgrade-overall --id <计划ID> [--roi <目标>] [--from uni]`：`{"UpdateRoi2Infos":[{"ID":"<id>","value":<目标>,"AdlabScene":1,"DeepExternalAction":576,"OverallROICostItems":[<费用项>]}]}`。费用项**只**取自升级对话框自己的读 `GET /ad/api/pmc/v1/ad/get_overall_marketing_upgrade_ad?MarGoal=1&AdID=<id>`（从不取自详情，从不用默认值；乘方计划读到的是空映射，条目没有费用项也是平台在说「不能升级」，命令阻断）。目标默认是计划自己的（账户有 `hitCommissionFreeUpgrade` 时页面也这样），`--roi` 可改。页面的前提逐条是阻断（账户白名单 `inOverallMarketingWhiteList`、控成本推商品计划、详情没点名店铺（`uniPromShopId`，全店托管）、没有乘方兄弟计划、平台没锁编辑——详情没有声明编辑权限也算锁，页面按 `!get(…editable)` 读——、没有 AnchorForbid 限制、目标不为空或 0、升级信息有这条计划和费用项、费用项都在页面的枚举 1–4 里），原因写在结果里；命令说到的白名单开关在发请求之前全部检查，不是真/假就停下，不会等写发出去之后才失败。**它不启动计划**（页面升级后会另发一个启动请求，命令不发）：暂停着的计划升级后仍是暂停；读回发现计划升级后变成开着是 `CHANGED_WITH_SIDE_EFFECT`，结果给出暂停它的命令，命令不会自己再发第二个写（理由和没有做 `--pause-if-started` 的取舍在命令源码的文件头）。
- `qianchuan plan-downgrade-uni --id <计划ID> --roi <净成交 ROI 目标> [--from overall]`：`{"UpdateRoi2Infos":[{"ID":"<id>","value":<目标>,"AdlabScene":0,"DeepExternalAction":576,"OverallROICostItems":[]}]}`。`--roi` 必填（页面切回时清空目标让操作者重输）。阻断：不是乘方计划、多个抖音号在投（页面按 `createMultiProductsCreative` 里 `awemeUid` 的个数判；计划详情的创意没有该字段时再读编辑表单的 `adDetail`，两处都判不了就阻断，结果只说读了哪个、几个，从不印号）、平台锁了编辑（详情没有声明也算）。页面说切回后千川星选素材会被删除，乘方数据积累同步继承，计划开关不变。
- 判词是「回执 + 读回」：回执 `results[0].flag === true`，并且耐心的读回（读回里详情可能滞后，2.5 / 4 / 6 秒各再读一次，只读、从不重发）见到 `adlabScene`（升级 1，切回 0）、费用项（升级非空，切回为空）、目标按所发，名称、预算、预算模式、出价方式、开关、起止日**没变**，计划不读作已删除；回执缺 `results` 或条数不对是异常，至多 `OBSERVED_DESIRED_STATE`；回执具名 `flag false` 的读回仍等 2.5 / 4 / 6 秒（只有错误状态的拒绝不等）。`restorable: false`，`wayBack` 写另一条命令。
- 升级的后果（页面自己的确认框）：平台会暂停同商品上互斥的计划（放量 · 全域、标准推广），并终止小店随心推订单，终止后不可恢复；工具读不到这些，也不能撤销。

**现有写命令对乘方计划**。乘方计划表有两套实现（Vue 与 React 页），页面自己的跳转测七样：六个白名单开关（`pmc_overall_list_v2`、`isHitPreventAccountStop`、`isHitOverallProductView`、`Hit24PurPayROI`、`create_ad_migrate_product`、`create_ad_migrate_live`）和 A/B 变量 `qianchuan-chengfang-education-survey` 为版本 1（白名单里没有，在 `user/info` 的 `abInfo.parameters` 里），任一为真选 React；两套对四条命令发的体不同（React：2–10 个计划的开关 / 删除每个对象 `objectID` 在前、没有 `isBatch`，预算没有 `AdsData`，ROI 是 `{ID, value, DeepExternalAction, OverallROICostItems}` 且费用项升序）。`plan-switch` / `plan-budget` / `plan-roi` / `plan-delete` 现在在运行里有乘方计划时先读一次 `get-whitelist`、六个开关都不为真时再读一次 `user/info`（只带 `aavid`），按账户的乘方表建体（2026-10-10 起七样都看，之前只看六个开关；只凭变量走 React 的那条路没有在真实账户上见过）；全域计划的体一个字节没变（差分测试 184 个场景，另 195 个乘方场景）。React 表下一次运行里既有乘方计划又有别的计划是用法错误（读之后、发之前）：两张表的体不同，一个请求不可能同时是两边页面自己的；分开跑。`plan-rename` 的体两张表相同（入口在计划详情的头部），不读开关表。结果的 `overallTable` 说明哪张表、哪几样为真（`via`）、哪一样决定（`decidedBy`）、A/B 变量读到什么（`abVariable`）、请求体是不是 React 的。`plan-roi` 对详情里没有费用项列表的乘方计划拦下。

**真实执行（2026-10-10 00:56–01:01，[VALIDATION 第四十四节](VALIDATION.md)）**。对象：两条工具自建的全域 · 商品自选 · 控成本测试计划（ROI 目标 2.5、日预算 300、开始 2026-10-20、结束 2026-10-21、智能优惠券与 AIGC 关，建后立即暂停），账户的乘方表是 React 页；页面传输，身份每次 `MATCH`；每个写先预览、再执行一次、不重试。12 个业务写（新建 2、暂停 2、升级 3、预算 1、ROI 1、改名 1、切回 1、删除 1），全部 `VERIFIED_SUCCESS`，两条计划全程读作关，原有 98 条计划（全域 26 加乘方 72）逐条没变。

| 步骤 | 命令 | 结果 |
|---|---|---|
| 升级 | `plan-upgrade-overall` 三次：计划自己的目标；第二条计划带 `--roi 2.5`；第一条计划切回之后再升一次 | 体 `{"UpdateRoi2Infos":[{"ID":…,"value":2.5,"AdlabScene":1,"DeepExternalAction":576,"OverallROICostItems":[3,4]}]}`；应答不异步、`taskId` "0"、一条结果；读回乘方场景、费用项 [3, 4]、目标按所发、名称 / 预算 / 出价方式 / 日程不变、开关仍是关 |
| 乘方计划上的写 | `plan-budget` 300→400；`plan-roi` 2.5→2.6；`plan-rename` | React 表的体：预算 `{"UpdateBudgetInfos":[…],"ForceAsync":false}` 没有 `AdsData`；ROI `{"UpdateRoi2Infos":[{"ID":…,"value":2.6,"DeepExternalAction":576,"OverallROICostItems":[3,4]}]}`（`ID` 在前、D 大写）；改名同一个体；平台都受理并生效 |
| 切回 | `plan-downgrade-uni --roi 2.5` | 多个抖音号的判断从第一次读（`ad-detail-plus`：一个创意、一个抖音号）就判得出，没有读第二个；读回场景变回全域、费用项为空、目标按所发、开关仍是关 |
| 删除 | `plan-delete`（两条乘方计划，各带名称守卫） | 一个请求，React 批量体 `{"objects":[{"objectID":…,"type":1},{"objectID":…,"type":1}],"optType":3}`（`objectID` 在前、没有 `isBatch`）；两行都 `VERIFIED_SUCCESS` |

另看到：升级不会让平台自己启动计划（页面的对话框是另发一个启动请求，工具不发）；升级后计划离开全域四个视图、进入乘方表（73 行；全域商品自选 · 控成本视图 25 行），切回后回到全域视图，切回过的计划可以再升；在一条原有的全域 · 控成本计划上只预览升级，页面的各道门在真实数据上都过（升级信息一个条目、费用项 [3, 4]）；一次运行里既有乘方计划又有全域计划的删除预览被拒（退出 2，什么都没发）。

**没有做 / 不知道**：`plan-switch` 在乘方计划上（约定里故意不做：开着的乘方计划可能投放，启动还会让平台暂停同商品上互斥的计划）；升级对别的对象的影响（暂停同商品上互斥的全域 / 标准计划、终止小店随心推订单：这两个商品上没有这样的对象，没有观察到，工具读不到订单）；开着的计划的升级；放量、全店托管、推直播间计划的升级；一次 2–10 个乘方计划的预算 / 开关，超过 10 个；Vue 乘方表；乘方计划的整表编辑（日期、商品、智能优惠券、AIGC、费用项）——这些还没有命令；只有一个账户、每个动作一到三次。（2026-10-10，[VALIDATION 第四十九、五十一节](VALIDATION.md)：一条乘方计划单独的删除跑过两次；`plan-switch` 的「关」由新命令 `plan-create-overall-product --pause-after-create` 的暂停发过两次，「开」没有；直接新建乘方计划有命令 `plan-create-overall-product`，在工具自建的测试计划上真实执行了一个组合两次：平台两次都受理页面代码里读出来的体；早晨的第一次（第四十九节）建后暂停、预算 300→400、ROI 2.5→2.6、改名、单独删这一条都读回通过，新建一行的判词是 `ACCEPTED_UNVERIFIED`（乘方表的总数比行晚）；读回改成耐心地读之后的第二次（第五十一节）新建一行 `VERIFIED_SUCCESS`，建后暂停、单独删除也读回通过；两次原有 98 条计划都逐条没变；建成那一刻是开着还是关着、两个及以上组合没有观察。）

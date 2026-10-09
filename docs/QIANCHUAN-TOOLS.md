# 千川定向包与自动规则（2026-09-30）

工具域现有本阶段新增的 **20 条命令（10 读、10 写）**，对应 QC-01/12/17：基础包 13 条（6 读、7 写），续做包 7 条（4 读、3 写；源码在 `tools2-*.mjs`）——关联计划、解除关联、复制定向包和四个只读检查，并扩展了已有命令的复杂定向字段与规则的页面表单校验。两条独立基础定向包已完成真实创建、修改、删除及清理；最终一条三步均 `VERIFIED_SUCCESS`。规则对象搜索、运行记录和新建开放状态已真实读取。**当前账号原生页面不再允许新建自动规则，规则写入尚未真实验收**。**续做包交付时只做了离线开发与验证：平台请求 0、业务写 0**，依据是页面前端公开脚本（B 级）和基础包真实读写里见到的六个键、三条请求（A 级，只限那几项）；到 2026-09-30 为止，关联/解除关联/复制、复杂定向字段、规则写入都没有真实执行过。**之后，2026-10-01 的第二批真实执行**在工具自己新建的包上做了 `audience-package-create` 与 `audience-package-delete`（都 `VERIFIED_SUCCESS`），并把 `audience-package-copy` 真实执行了一次：被平台拒绝，没有创建任何包，原因未知（见「第二批真实执行里的定向包」）；关联/解除关联、复杂定向字段、规则写入仍没有真实执行过。详见 [本轮真实索引](sources/qianchuan-tools-live-verification-2026-09-30.json)（2026-09-30 的部分）。

此前一轮仅 2 次 GET、0 写的记录是历史，不再代表本轮证据。

## 命令与范围

| 对象 | 查询 | 创建 | 修改 | 删除 |
|---|---|---|---|---|
| 定向包 | 原 `audience-packages`；新增 `audience-package-detail`、`audience-package-ads`；续做包新增 `audience-districts-reverse`、`audience-package-name-check` | `audience-package-create --spec`；续做包新增 `audience-package-copy --source` | `audience-package-update --id --spec` | `audience-package-delete --id` |
| 定向包的关联计划 | `audience-package-ads`；续做包新增 `audience-package-bindable-ads`、`audience-package-inactive-crowds` | `audience-package-bind --id --ads`（关联计划） | — | `audience-package-unbind --id --ad`（解除一个计划的关联，不删除包） |
| 自动规则 | `auto-rules`、`auto-rule-detail`；新增 `auto-rule-availability`、`auto-rule-targets`、`auto-rule-records` | `auto-rule-create --spec` | `auto-rule-update --id --spec`；`auto-rule-switch --id --to on/off` | `auto-rule-delete --id` |

所有写命令默认读取并预览，只有 `--execute` 才发送一次 POST；HTTP 写入发送前拒绝。没有重试、自动回滚或自动删除。新建规则可能立即生效，不能假定初始暂停。定向包修改会同步到关联计划，删除会解除关联；预览列出关联计划 ID，**当前仅核对包本身及关联集合，没有逐计划核对同步后的定向字段**；关联与解除关联同样只读回包的关联集合，不核对计划自身的定向（见「关联计划」一节）。路径在 `/ad/ecom/marketing/api/` 下的写（删除包、关联、解除关联和规则的写命令）执行前要已加载的原生 Tools 标签页，预览不检查这一点（见「第二批真实执行里的定向包」）。

更新使用**完整定义替换**，不是 JSON 局部补丁。先保存详情；`--from` 可给出详情/预览的 SHA-256 指纹，约束本次执行时的定义、状态及关联集合。即使没有给 `--from`，执行前也会重新读取本次操作的初始快照，出现并发变化则不发送。指纹不代替账户核对，继续使用 `--expect-shop-id` / `--expect-aavid`。

## 使用方法

以下文件都是虚构示例，不是已批准的真实操作协议（都已用 `readSpec` 验证过，校验器接受；区域码是公共区域码，类目、词、账号、人群和计划 ID 是虚构的）：

- [定向包示例](examples/qianchuan-audience-spec.json)：不限地域、指定性别/年龄，关闭智能放量。
- [自动规则示例](examples/qianchuan-rule-spec.json)：绑定虚构计划 ID；今日消耗到指定金额时暂停该计划。金额只是文件示例，不是建议或平台下限。
- [复杂定向包示例](examples/qianchuan-audience-spec-complex.json)：按省市选地域，加性别年龄、系统网络、智能放量、达人粉丝、手工兴趣行为、自定义人群与系统排除项。
- [地域反选示例](examples/qianchuan-audience-spec-reversed-region.json)：`areaReverse: true` 加 `regionVer`，`city` 是平台给出的补集（用 `audience-districts-reverse` 取得）。
- [账户低效计划规则示例](examples/qianchuan-rule-spec-account.json)：账户规则，条件是「低效计划数」，动作是暂停低效计划。
- [ROI 规则示例](examples/qianchuan-rule-spec-roi.json)：计划规则，转化数带支付ROI 转化目标并叠加消耗条件，动作是按元降低日预算并设下限，同时发通知。
- 页面六个「常用规则模版」的完整示例（模版只预置表单值，对象和多数阈值留给操作员；示例里页面预置的数值保持原样，其余由示例补齐）：[提升竞价日预算](examples/qianchuan-rule-spec-template-1-account-daily-budget-raise.json)、[提升优质计划预算](examples/qianchuan-rule-spec-template-2-plan-budget-raise.json)、[超成本计划关停](examples/qianchuan-rule-spec-template-3-plan-over-cost-stop.json)、[低效计划关停](examples/qianchuan-rule-spec-template-4-plan-low-efficiency-stop.json)、[自动盯盘通知](examples/qianchuan-rule-spec-template-5-plan-notify.json)、[账户余额不足预警](examples/qianchuan-rule-spec-template-6-account-balance-warning.json)。

```bash
# 本地帮助
node bin/dy.mjs qianchuan auto-rule-create --help

# 真实页面只读/预览；ID 和文件内容由调用方填写
node bin/dy.mjs qianchuan audience-package-detail --id "$PACKAGE_ID"
node bin/dy.mjs qianchuan audience-package-ads --id "$PACKAGE_ID"
node bin/dy.mjs qianchuan audience-package-create --spec ./package.json
node bin/dy.mjs qianchuan audience-package-update --id "$PACKAGE_ID" --spec ./package.json --from "$FINGERPRINT"
node bin/dy.mjs qianchuan auto-rule-detail --id "$RULE_ID"
node bin/dy.mjs qianchuan auto-rule-create --spec ./rule.json
node bin/dy.mjs qianchuan auto-rule-switch --id "$RULE_ID" --to off
node bin/dy.mjs qianchuan auto-rule-delete --id "$RULE_ID"
```

写入结果保存 `before`、`after`、`createdId`、`objectApplyResult`、`impact`；定向包与规则的创建/更新另有 `readBack`（读回逐字段的差异与被视为相同的表示），规则另有逐对象的 `applyReport`，更新另有 `restoreSpec`（见「更新的起点」）；成功定位新对象后提供删除**预览**命令 `cleanup`，不会自动运行。丢答或部分成功时也应检查这些字段，不能因为退出非零就再次创建。

定向包详情、失效人群检查、重名检查及写命令可选 `--api upgraded|legacy`，默认 upgraded，与已抽样的列表路径一致。两组 API 来自原生页面白名单分支；工具不猜当前账户白名单、不遇错回退。原 `audience-packages` 仍只使用 upgraded 路径。legacy 分支仅离线验证。

## 类型化规格与明确限制

JSON 文件至多 100 KB；拒绝重复键、未知字段、过深嵌套和非规范 ID。ID 必须是十进制**字符串**，不接受 JSON 大整数（唯一的例外是下文定向包新增字段里的 id 元素）。名称/描述不自动裁剪。长度按页面自己的 `E_` 计数（CJK 汉字与全角的 `！，。；：（）？` 计 1，其他字符计 0.5，整体向上取整）：包名 ≤ 20、描述 ≤ 50、规则名 ≤ 50，英文等文本不再比页面更严。**包名与描述都保守拒绝 emoji**（页面对两者都拒绝，提示「不支持输入 emoji 字符」；工具的判断比页面保守，可能多拒绝几个普通符号；规则名不检查 emoji）；复制时源包的描述含 emoji 会被点名拒绝，要求 `--desc`。

自动规则顶层字段严格为 `Name`、`ObjectType`、可选 `ObjectIds`、`ExecuteLogic`、`Conditions`、小写 `actions`、`ExecuteTime`、`NoticeType`、`NoticeTerminals`、`NoticeFrequencyRule`：

- `ObjectType`：账户 1、计划组 2、计划 3；账户规则省略 `ObjectIds`，其他类型必须明确列出非空 ID 集合，至多 100 个（页面的对象选择器，计划、计划组各自上限 100）。没有通过搜索接口验证这些 ID 的可绑定权限，平台拒绝与部分绑定结果会保留。
- 条件的 `Subject`、`TimeScope`、`ConditionType`、`ValueType` 按原生枚举；`Value` 为十进制字符串。消耗指标 `Subject:1` 的 `Options:1` 表示比例、`Options:2` 表示金额，对应 `ValueType:1/0`。转换器计算类型时临时使用指标 0，**并不把发送体的 Subject 改成 0**。
- 条件取值按页面的指标表（默认两位小数）：展示次数（2）、点击次数（3）、转化数（6）、下单订单数（10）、成交订单数（13）为整数，下单订单金额（9）、成交订单金额（12）两位小数；**这七个指标页面表里无上限，必须大于 0、不接受 0**（页面的数字校验器在没有上限时拒绝不大于下限 0 的值）。其余指标：消耗按预算（`Options:1`）0～100、按金额（`Options:2`）0～9999999.99；点击率（4）、转化率（7）0～100；平均千次展示费用（5）、转化成本（8）、竞价投放账户可用余额（16）0～9999999.99；下单ROI（11）、支付ROI（14）0.01～100；低效计划数（15）固定为 1、比较固定 `>=`，只属账户规则，并且必须是该规则唯一的条件。
- 预算操作 Subject 1（日）/2（总），ActionType 1 增、2 减、3 设定；状态 Subject 3，ActionType 4 暂停/6 开启；低效计划 Subject 4 + ActionType 4；仅通知 Subject 5 + ActionType 0。能选的动作随对象类型，与页面一致：计划组、计划可改日预算、暂停/开启或仅通知；**账户规则只有**改日预算、暂停低效计划和仅通知，**没有 Subject 3**；Subject 4 只配「低效计划数」这一个指标；总预算（Subject 2）只有计划规则；仅通知必须至少选一个通知渠道，且 `NoticeType` 为 0/false。
- 预算值、限额为十进制字符串，两位小数，数值范围按页面的动作表单：「修改为」（ActionType 3，单位只能是元）账户规则 1000～10000000、计划组/计划规则 300～10000000；提高/降低按百分比取大于 0 至 100 的值（页面放行 0，本工具拒绝）、按元取不小于 100 的值；上限/下限（`LimitType` 取 0 表示不设，否则取动作自己的类型：提高为上限、降低为下限）账户规则 1000～9999999.99、其余 300～9999999.99，只有**按元提高**时页面才拿上限与幅度比较；`FrequencyScope` 固定为 1（每日），`FrequencyCount` 为整数 1～20（页面上限；总预算的次数页面写的是 `min:0`，本工具按页面自己的提示语要求至少 1），原生转换器明确调用 `Number`。
- 时间类型 1 半小时、2 每小时、3 固定时刻、4 每十分钟；星期日为 0，其余 1～6。固定时间使用 `FixedTime` 单元素数组，周期使用 `PeriodTime` 的起止时间；不支持跨日时间段。
- ROI 深度出价：支持页面自己产出的四个三元组（`ExternalAction` / `DeepExternalAction` / `DeepBidType`）——支付ROI（169 / 326 / 省略）、商品支付ROI（96 / 326 / 省略）、佣金ROI（169 / 326 / 21）、结算ROI（481 / 326 / 1），其余组合拒绝（依页面代码，佣金ROI、结算ROI 只对带白名单标志的账号显示，工具看不到，由平台裁决）。转化目标只出现在**计划规则**的转化数、转化率、转化成本三个指标上，且必填（`ExternalAction: 0` 表示不限）；一个指标在一条规则里只出现一次（页面会禁用已选指标），条件 1～5 条，「全部条件」（`ExecuteLogic: 1`）下几个条件的转化目标互不相同会被拒绝（页面报「规则条件设置不合理」）。未知扩展指标、删除低效计划等不会透传。通知字段按原生复选框接受 0/1 或布尔值，通知渠道仅 1 站内、2 App；页面把不适用的通知字段隐藏并发 0 / `[]`，所以账户规则或没有渠道时 `NoticeFrequencyRule` 必须为 0/false，只发通知的规则 `NoticeType` 必须为 0/false。

定向包规格为 `{name, desc, audience}`。支持已确认的基础字段：`audienceType:0/2`、地域 all/select/county、地域代码、locationType 1～4、`cityDivide:0`、`areaReverse:false`、`qcLimitedRegion`、regionVer、性别、年龄、操作系统、网络、智能放量及其维度、自定义人群包含/排除、智能兴趣行为。`all` 地域省略 city/locationType 等区域字段。未知字段会被拒绝。

基础字段之外，续做包把页面的表单转换器整套移植，并把下列字段作为类型化线上字段开放（B 级：只来自页面脚本，**没有真实读回**）：地域反选（`areaReverse: true`，须带 `regionVer`；`city` 按提交值，即页面向平台取回的补集，用 `audience-districts-reverse` 取得，平台不答就拒绝，没有本地区划回退）、达人粉丝（`awemeFanCategories`、`awemeFanAccounts`、`awemeFanBehaviors`、`awemeFanTimeScope` 四个字段一起给，分类加账号共 1～30 个）、手工兴趣/行为（`smartInterestAction: 0`，加 `actionScene`、`actionDays` 和四个类目/词的 id 列表，id 由调用方给出）、新客（`ecomGuestType`，页面只对白名单账号显示）、三个系统排除人群（高关注数 `filterAwemeFansCount`、高活跃 `filterAwemeAbnormalActive`、抖音号粉丝 `ownAwemeNumber` 与 `filterOwnAwemeFansVTwo`，都要在 `customCrowdEnabled: 1` 之内；`ownAwemeNumber` 页面取自授权抖音号的用户信息，确切来源待证实，工具不读取，要由 spec 直接给出）。类目、词、达人粉丝和 `ownAwemeNumber` 的 id 元素页面发的是数字还是数字串没见过，所以接受规范数字串或安全整数，原样发送，读回严格比较（类型不同就是差异）。仍未开放：`cityDivide` 的其他取值（只接受 0）、电子围栏（页面转换器读了它却不使用）、按文字输入关键词（词→id 的查询接口不在脚本库里）。不能把读取到的任意 audience 原样透传为写入规格；要改已有的包，从 `--as-spec` 取起点（见「更新的起点」）。

读回对完整 audience 做比较。真实非空样本（两个独立基础包）只见到以下规范化（A 级）：audienceType 0→2、gender "1"/"2"→数字、district all 时忽略 locationType 0 和 qcLimitedRegion 1。此外读回还接受页面 `data2model` 视为同一的表示（B 级，逐条列在结果的 `readBack.normalizations`，A/B 分开）；平台加在详情里的只读提示 `regionDiffInfo`（页面只读其中的 `hasDiffToLatestVer` 做「地域列表比最新版本旧」的提示，不发回）在读回一侧不算差异（B 级，同样列出；请求一侧与 spec 里不接受它）；规则读回对缺失的三个通知字段（`NoticeType`、`NoticeTerminals`、`NoticeFrequencyRule`）按页面读法取默认值（B 级，同样列出）。其他未知字段或启用状态仍导致未确认；不为通过而丢弃字段。

结果的 `fieldEvidence` 按**键和取值**说明这份规格里哪些是真实读回验收过的（`audienceType` 0、`district` all（配 `qcLimitedRegion` 1）、`gender` 1 或 2、`age` 取自 3 和 4、`autoExtendEnabled` 0）、哪些只来自页面代码。结果的顶层 `evidence`：规格全由这些取值构成时保持 A+B，否则为 B 级、`nativeWriteCaptured` 与 `liveWriteVerified` 为 false；**复制永远为 B 级、false**（复制只真实运行过一次，被平台拒绝；从没有一次复制被平台接受过）。作者粉丝的行为码与时间范围的窗口配对不交叉校验（页面的状态模块不校验，按窗口提供行为的组件不在已存脚本里）：行为码属于另一个窗口的配对写进 `fieldEvidence.warnings`，不拒绝；只有「唯一的行为是关注（1）时，时间范围必须为 1」照页面转换器的做法强制。

## 更新的起点

更新是完整定义替换，从零写一份完整 spec 容易漏字段。页面的编辑表单是用已存对象填好、再由表单整体保存的；`--as-spec` 在工具一侧做同样的事：

```bash
node bin/dy.mjs qianchuan audience-package-detail --id "$PACKAGE_ID" --as-spec
node bin/dy.mjs qianchuan auto-rule-detail --id "$RULE_ID" --as-spec
```

- 结果多一个 `asSpec`：`asSpec.spec` 是「原样保存会发出的 spec」，即 `audience-package-update` / `auto-rule-update` 的起点，改一个字段即可；`--from` 用同一次结果里的指纹（`state.fingerprint`）。`spec` 为 null 时看 `problems`（校验器的原话）；工具不静默丢任何东西。
- 规则：已存规则里页面表单不读的字段列在 `ignored`（只有路径，没有值），页面保存时会自己改写的（清掉页面隐藏的字段、不属于四个 ROI 选项的深度出价不写回等）列在 `rewrites`；另带 `comparison`（已存规则与这份 spec 的读回比较）。
- 定向包：已存的 audience 经页面自己的读取器和转换器往返（与 `audience-package-copy` 是同一条转换），再与已存的比较（`conversion`）；往返后不一致或页面读不了的形状只在 `problems` 里报告、不强转，`candidate` 仍给出。这些转换都是 B 级：来自页面代码，从未在真实的规则或复杂定向包上见过。
- 更新（定向包与规则）的结果带 `restoreSpec` 与 `restoreNote`：`restoreSpec` 是改前的对象按「原样保存的 spec」给出的一份，可作为回改的起点。**它不是回滚**：平台可能在这期间把新定义同步到了关联计划或跑过规则；共享引擎的 `restore` 仍为空，`currentValue` 只是指纹，说明见 `restoreNote`。`restoreSpec` 只是信息，算不出来时 `problems` 写明原因，不影响写入本身；用它回改就是一次普通的更新。创建和删除没有 `restoreSpec`。
- 删除前同样先存一份：两条删除命令（`audience-package-delete`、`auto-rule-delete`）有各自的帮助，写明删除不可逆（页面没有撤销，`restorable` 为 false）、先用 `--as-spec` 存 spec；再创建出来的是**新 ID**，定向包原有的关联不会随之恢复（要用 `audience-package-bind`）。定向包删除会解除关联但不改计划已有的定向（见「关联计划」）；规则删除不受新建开放标志的门控（见「规则种类」）。

## 关联计划

`audience-package-bind`、`audience-package-unbind` 对应页面「定向包管理 › 添加关联计划」和「定向包详情 › 关联计划 › 解除关联」，`audience-package-bindable-ads`、`audience-package-inactive-crowds` 是它们用到的两个只读检查。这四条都只做了离线开发与验证，请求来自页面脚本（B 级）；应答形状线上没见过，也没有真实执行。本账号没有标准计划（只有全域计划），关联、解除关联和同步在本账号拿不到真实样本。

- `audience-package-bind --id --ads <计划ID,…>`：`POST audience/batchBindPkg { AudiencePackageID, AdIds }`。页面单次至多关联 50 个计划（命令每次运行同样至多 50 个），一个包合计至多 1500 个关联计划（「单次可关联50个计划，最多支持关联1500个计划」）。预览读取包、完整关联列表、平台给出的可关联计划与失效人群；可关联列表最多读 10 页（每页 10 条），读完了才凭它拒绝不在其中的计划，没读完的交给平台裁决；已关联的计划是 `NO_CHANGE_NEEDED`。`--from` 可钉住包的指纹（定义与关联），变了就不发送。含「平台精选-抖音号粉丝」排除的包，结果的 `impact.warnings` 带页面的一行警告（页面文字里计划类型是空白，工具无从判断是哪一类）。发送后读回包的完整关联列表、定义和其他关联，逐计划给结果：`VERIFIED_SUCCESS` 是应答已收到且该计划列为已关联，包的定义或别的计划的关联变了是 `CHANGED_WITH_SIDE_EFFECT`。
- `audience-package-unbind --id --ad <计划ID>`：`POST audience/adUnBindPkg { adId, pkgId }`，一次一个计划（页面没有批量）；未关联的计划是 `NO_CHANGE_NEEDED`。**不是关联的逆操作**：解除后计划保持它此刻的定向，只是不再同步；`restorable` 为 false，再关联对计划定向的确切影响也没有验证。
- `audience-package-bindable-ads --id`：`GET audience/getPkgAdList`（`CampaignScene` 固定 0，页面每页 10 条），`--keyword`、`--campaign-id` 对应页面的搜索与计划组筛选。候选只含标准投放里「日常销售 · 通投 · 自定义」的计划，**全域计划不在其中**，没有这类计划的账号答空列表；空结果只表示「这个包在 `CampaignScene` 0 下没有可关联的计划」。行的字段除 ID 外没见过，按平台原样返回并补一个 `adId`。
- `audience-package-inactive-crowds --id`：`GET getInActiveCrowdOnAudiencePackage`（升级与旧版的路径、参数各自不同）。页面在关联计划时自动过滤包里已失效的人群，「此操作将影响绑定该定向包的所有计划」。读法照页面：应答**没有 `data`** 就是「没有失效人群」，给显式空结果并标 `answeredWithoutData`；否则 `existInActiveCrowd` 有则必须是布尔、`inActiveRetargetingTags` 有则必须是对象列表（或 null），不符报 `SCHEMA_MISMATCH`；结果带 `exists` 与 `crowds`（`id`、`name`、`type`）。

页面自己的同步规则（B 级文案）决定了这些命令的含义：更新定向包时「本次更新的内容将自动同步至已关联计划中」；解除关联时「解除关联后计划中的定向设置保持不变，后续定向包的更新不会同步至计划中」；删除定向包时「删除后会自动解除和已关联计划的关联关系，但不影响计划中已有的定向设置」。工具读不到计划自身的定向（标准计划详情是另一个应用），所以**只核对包的关联集合、定义和其他关联，不核对计划的定向**；关联与解除关联的应答页面以 `status_code 0` 为成功、不给逐计划结果，逐计划的判定全靠读回。

关联与解除关联的路径在 `/ad/ecom/marketing/api/` 下，受旧接口的 CSRF 配置保护，执行前需要已加载的原生 Tools 标签页（首页没有相应配置，工具在 POST 之前拒绝）；创建、复制走的升级路径在 `/ad/api/creation/` 下，不检查该标签页（基础包的真实流程也是如此）。删除包的路径（`/ad/ecom/marketing/api/v1/audience/del`，两种 `--api` 变体相同）同样在旧接口下、同样要原生 Tools 页：2026-10-01 的第二批真实执行里，选中的标签页是千川首页时删除被拒绝，换成原生「定向包管理」页后成功（拒绝的原因当时没有记录，见「第二批真实执行里的定向包」）。`--api` 只决定读取路径（包列表、详情、失效人群检查），关联与解除关联的写请求两种变体相同。

```bash
node bin/dy.mjs qianchuan audience-package-bind --id "$PACKAGE_ID" --ads "$AD_ID_1,$AD_ID_2"
node bin/dy.mjs qianchuan audience-package-unbind --id "$PACKAGE_ID" --ad "$AD_ID"
```

## 复制定向包

`audience-package-copy --source <包ID>`：页面的「复制」没有独立接口，它打开新建表单、填入源包的定义（名称默认加 `-1`），保存时就是一次普通创建。命令照此做：读源包（完整列表、详情、关联），把它的 audience 过页面自己的读取器（`data2model`）和转换器（`Ko`），再与源包比较；转换后与源包不一致（页面的转换会丢或改东西）就拒绝并列出差异，不静默丢字段。复制出来的包是独立的，源包的关联计划不复制；之后走与创建相同的读回、同名保护、包数量上限和 `cleanup`（删除副本的预览命令），撤销就是删除副本，不碰源包。

- `--source-from <sha256>`：预览打印的 `copy.sourceFingerprint`（与 `audience-package-detail` 的指纹同一个数，含定义与关联）。源包的定义或关联变了就拒绝、不发送（用法错误，退出 2），要重新预览；格式不对的值在任何传输之前就被拒；结果的 `copy.sourceFingerprintChecked` 说明有没有核对。不给它时，复制的是本次运行读到的源包。
- `--name` 默认源包名加 `-1`，`--desc` 默认源包的描述；两者都按页面的计数与 emoji 规则检查，源包名加 `-1` 超长或源包描述含 emoji 时，会点名拒绝并要求给 `--name` / `--desc`。
- 同名包会被挡。页面对与已有定向包内容相同的定向有代码 4037（「和已有定向包【…】重复」），2026-10-01 之前从未见过它出现在复制上，所以一次原样的复制是否被平台接受，当时不知道；平台的原话留在结果里。
- **真实运行过一次，被平台拒绝**（2026-10-01 的第二批：源包是同一次运行新建的基础包；outcome `FAILED`、1 个写请求，没有创建任何包；运行器事先把它声明为已知结果，没有因此停下）。那次运行早于运行器保存整份结果的改动（`e749c45`），平台的原话没有记下，请求细节也没有归档，所以拒绝的**原因未知**：是不是上面的 4037（内容与源包重复）没有证据。要查原因只能再真实复制一次，要先约定对象；运行器现在把每条命令的整份结果存进步骤文件（保存失败只记一行、不停运行），再复制时平台的原话会在那里。
- 复制没有被平台接受过：结果的 `evidence` 永远是 B 级、`liveWriteVerified` 为 false，不论复制的 audience 里是什么。

```bash
node bin/dy.mjs qianchuan audience-package-copy --source "$PACKAGE_ID"
node bin/dy.mjs qianchuan audience-package-copy --source "$PACKAGE_ID" --source-from "$SOURCE_FINGERPRINT"
```

## 包数量上限

定向包列表的应答带账户的 `upperLimit`（真实抓包里是数字串，读取为 A 级）。页面在 `Number(totalNum) >= Number(upperLimit)` 时禁用「新建定向包」并把「复制」置灰，提示「当前账户定向包个数已达上限」；编辑、删除、关联不受此限。`audience-package-create` 与 `audience-package-copy` 照此办理：包的个数（完整列表的条数）已达 `upperLimit` 时预览就拒绝，发送前再读一次完整列表复查，仍达到就不发送。`upperLimit` 不是整数（数字或数字串）时不拦任何操作，结果的 `packageLimit.known` 为 false 并写明；`packageLimit` 另给出 `upperLimit`、`count`、`reached`。

自动规则有对应的数量上限：页面在 `Number(advRuleCount) >= Number(allowMaxCount)` 时禁用「新建」，`auto-rule-create` 同样在预览和发送前各查一次，结果的 `ruleLimit` 给出这两个数。两个上限的含义都来自页面读数（B 级），平台是否另有业务规则不知道。

## 规则种类

- **已有规则不受开放标志门控**（`kinds.existingRules`）：页面代码里只有规则列表的「新建」按钮（`showCreateBtn = !isLiveForbid || !isForbid`）和表单里的营销目标选择读这些标志，对已有规则的编辑、启停、删除没有门控。所以本账号不能新建任何规则，但已有规则（若有）仍可编辑、启停、删除；`auto-rule-update`、`auto-rule-switch`、`auto-rule-delete` 也不看 `canCreate`。
- **新建按目标分开**（`kinds.newRules`）：表单在只有一侧被禁时置灰对应的营销目标——只有 `isForbid` 时「推商品」和「全部」不可选，只有直播一侧被禁时「推直播间」和「全部」不可选，两侧都禁则三项都不可选。`auto-rule-availability` 的 `perGoal`（`product`、`live`、`all`）与 `restrictedGoals` 如实报告，`kinds` 按种类写明适用范围。**只报告、不强制**（`kinds.perGoalEnforcement`）：`auto-rule-create` 只在 `canCreate` 为 false（页面整个「新建」按钮被禁）时拒绝；它不读所选计划、计划组属于哪个营销目标（搜索接口没有按 ID 查询的入口，要读全分页才能证明，且本账号没有标准计划，无法验证），所以受限目标的计划照样预览与发送，由平台逐对象回答（`applyReport`）。规则写命令的帮助里有同样的一句。
- **没有全域规则这一种**（`kinds.uniPromotion`）：规则的对象类型选择自己写着「选择你的规则所应用的对象，暂不包括全域投放计划、品牌投放计划」，被禁账户的按钮文字是「标准投放全面升级为全域投放，不再支持新建自动规则任务」。本账号没有标准计划（只有全域计划），规则的绑定对象和非空的运行记录在本账号拿不到真实样本，规则创建因此只做了离线验证。
- **30 天无对象的规则会被暂停**：规则列表的横幅写着「系统将每天校验自动规则运行情况，自动暂停自创建之日起30日内无执行对象的无效规则」。
- **更新不能改对象类型**：页面编辑时禁用对象类型的选择；`auto-rule-update` 在 spec 的 `ObjectType` 与已存的不同时拒绝，要换类型请新建一条规则。页面的更新确认框还写着「周期内应用对象已经执行的规则次数仍然生效；剩余执行次数 = 周期内设置的执行次数 - 当前已执行的次数」，规则写命令的帮助转述了这句话。

## 结果判定

创建前读取完整列表，防止同名重复创建；发送前再次检查。写后必须恰好找到一个原列表没有的新同名对象，并读取详情和绑定集合。规则绑定必须与规格中的 ID 集合完全相同；`objectApplyResult` 缺失、部分失败或形状不明时，即使后来观察到目标状态也不判 `VERIFIED_SUCCESS`。

删除必须在完整列表里确认对象消失；不能把一页空结果当作删除证明。读取上限为每个列表 100 页、每页 50 条，这是工具读取边界，不是平台业务上限。总数变化、ID 重复/不精确、中间空页或超出上限都报错。启停同时检查定义和绑定不变；规则更新检查状态不变；定向包更新检查关联集合不变。

创建无法确认时保留 `createdId`（若已找到）及错误；响应丢失只读回一次，不重发。风控 76/登录 77 立即停止后续请求。以上均由真实 CLI 分发和真实 PageTransport 的离线假连接测试验证。

## 原生证据索引

完整脚本 URL、SHA-256、临时路径见 [静态脚本清单](sources/qianchuan-tools-evidence-2026-09-30.json)。以下偏移是 UTF-8 解码后字符偏移；静态代码来源为 B 级，非原生写请求抓包。

| 文件 / 模块 | 字符偏移 | 契约 |
|---|---:|---|
| `index.8e997325.js` / 50323 | 58930 | automaticRules GET/POST 包装器 |
| `async_RuleDetail.f55d90a8.js` | 137703、138507、138734、139115 | 动作、时间、条件与总提交体；更新追加 `RuleId` |
| 同上 | 37999、140504、141614、143000 | `applySuccess` 部分失败、绑定对象、创建结果、详情反解 |
| `7860.54a0d702.js` / 47860 | 3000 起 | 规则枚举、动作/时间/单位 |
| `async_Create.e50fa825.js` | 202180、214489、217422 | 关联列表字段 `adId`、包详情 `{name,desc,audience}`、创建/编辑调用 |
| `8145.471ddc12.js` / 94215 | 455000 附近、458090、460073 | 地域与 audience 序列化，性别/年龄/网络等字段 |
| 同上 / 62497、96057 | 448113、451861 | 兴趣行为、达人粉丝转换（续做包已整套移植，B 级，没有真实读回） |
| 同上 | 541769、547900、549136 | 地域默认值，包名与描述校验 |
| `5808.1031394b.js` / 63183 | 11970、13896 | audience 关联读取、删除、更新；创建追加 marGoal / campaignType |
| `async_PkgManage.7452e3a3.js` | 34252、42026 | 删除 `{pkgId}`、分页列表与计数 |
| `8145.471ddc12.js` / 3449 | 182597 | POST 请求层：aavid/gfversion 在 query，JSON、qc-auth、X-CSRFToken |
| `async_Create.e50fa825.js` | 261900、270477、271044、280771、290293 | 关联计划页：50 / 1500 上限、`getPkgAdList`、计划组检索 `campaign/search`、`onSave`（`batchBindPkg` 请求体）、上限文案 |
| 同上 | 263003、289298 | `regionDiffInfo` 提示；失效人群的读法（无 `data` 即无失效人群） |
| `async_PkgDetail.4c7b2566.js` | 14232、25340 | `regionDiffInfo` 提示；解除关联 `adUnBindPkg { adId, pkgId }` |
| `async_PkgManage.7452e3a3.js` | 29479、33010、42066、44648 | 包数量上限（`upperLimit`）与删除话术 |
| `5808.1031394b.js` / 63183 | 11500 | 关联计划的路径表（`batchBindPkg`、`adUnBindPkg`、`getPkgAdList`） |
| `8145.471ddc12.js` / 74558、31701 | 206470、207957 | 失效人群与重名检查；地域反选 `get-districts-reverse`（调用在 208504） |
| 同上 / 82863、50017 | 28037、698371 | `E_` 计数与 emoji 判断 `jW`；本地区划表（工具不用，不做本地回退） |
| 同上 | 548704、549801 | 包名、描述校验（描述同样拒绝 emoji） |
| `async_RuleDetail.f55d90a8.js` | 39733、135408、145365、156008、159287 | 数字校验器 `le`、已选指标禁用、`validateConditionsActions`、日预算与总预算动作字段 |
| `7860.54a0d702.js` / 47860 | 13514 | 各指标的取值表 `z`（条件取值范围） |
| `async_RuleManage.08a53029.js` | 28766、32645、34477 | 规则列表横幅（30 日无执行对象自动暂停）、被禁账户的按钮文字、规则数量上限读数 |
| `8928.6955771d.js` | 6965、7109、11137 | 运行记录的枚举、状态与指标标签 |

续做包的运行记录文字另读了 `async_RunRecord.cb601838.js`（2512、10657）、`async_RuleRunRecord.d012d753.js`（7448）和 `9068.3ffb58cc.js`（8665），这三个脚本尚未列入上面的静态脚本清单；续做包各源码文件的头注释里引了更多逐处偏移。续做包核对页面代码用的是 Tools 应用的公共前端脚本副本，存放在仓库外 `~/Desktop/douyin-engineering-evidence/codex-2026-09-30/scripts/`。

创建 `marGoal:0`、`campaignType:1` 的数值交叉对照既有 `create-body.mjs`（Unknown / FEED）。**更正上一轮请求层判断**：module 3449 的 `ZP` 在调用 axios 之前向 POST body 追加 `aavid`（约 188797），随后拦截器把账号/gfversion 放入 query 并对最终 JSON 签名；Tools 与计划列表的 body 不同。原生拦截抓包见到 `{pkgId,aavid}`。签名算法复用，不能因此丢掉 Tools 的 body 账号。

普通上下文仍不读令牌；`qianchuanWriteContext` 只在千川同源页面取名为 csrftoken 的 cookie，作为不可枚举属性传给签名器。受旧接口 CSRF 配置保护的请求依赖原生工具页 SDK 自动握手。首页没有相应配置，执行会在 POST 之前拒绝，需打开已加载的工具页；工具不从缓存提取 SDK 令牌、不重发。2026-10-01 的第二批真实执行里，`audience-package-delete` 在首页标签页上被发送前拒绝（`STATE_CONFLICT`、0 个写），换成原生工具页后同一条命令成功；那次拒绝的原因当时没有记录，与这个检查一致，但没有被证明。见「第二批真实执行里的定向包」。

## 下一步接续

1. 两条基础定向包已验收并清理；继续验证复杂定向、legacy 和有关联计划的传播。规则先查 `auto-rule-availability`，当前账号原生禁止新建，不对禁用入口绕行创建。
2. 基础包的非空详情和默认值已补；继续补复杂包与规则 `objectApplyResult` 的逐对象字段和部分成功样本；保持保守读回，不能删除检查来掩盖契约差异。
3. 再补仍未开放的定向字段（`cityDivide` 其他取值、电子围栏、按文字查词）、规则搜索/运行记录的非空样本。续做包离线开放的复杂定向字段、复杂 ROI 条件、关联/解除关联和规则写入都还没有真实执行与读回（复制 2026-10-01 真实执行过一次，被平台拒绝，原因未知）；做之前逐项约定对象、允许的变化和复原，关联计划逐项同步验证还需要有标准计划的账号。
4. 全千川剩余工作按 [功能地图](MODULE-MAP.md) 和 [交付范围](QIANCHUAN-CRUD.md)，不要把 10 条入口增加解释成 18 项全部完成。
5. 续做包留下的证据请求（只读的先做；需要拦截或写入的逐项约定）：四个新读命令（可关联计划、失效人群、地域反选、名称检查）的真实应答形状；手工兴趣/行为的类目与词 id 的查询接口（页面里调用它的模块不在已存脚本里，[接口目录](ENDPOINTS.md)里的 `interest-action-v2` 只是未证实的候选路径）；`getBizUserById` 与 `ownAwemeNumber` 的来源；达人粉丝行为码的取值范围与窗口配对、各 id 元素的 JSON 类型（需要在新建页拦截一次提交，拦截点在签名之后、只匹配该路径，不写入）；复杂规格的测试包（未关联计划，名称含「测试」，读回即删，需要用户同意）是复杂字段唯一能拿到 A 级证据的路。绑定/解除关联、非空运行记录、真实规则写入要换一个有标准计划、未被禁止新建规则的账号才拿得到。

## 本轮新增查询

```bash
node bin/dy.mjs qianchuan auto-rule-availability
node bin/dy.mjs qianchuan auto-rule-targets --type ad --goal all --max-pages 1
node bin/dy.mjs qianchuan auto-rule-targets --type campaign --goal product --max-pages 1
node bin/dy.mjs qianchuan auto-rule-records --start 2026-09-24 --end 2026-09-30
node bin/dy.mjs qianchuan auto-rule-records --id "$RULE_ID"
node bin/dy.mjs qianchuan audience-package-bindable-ads --id "$PACKAGE_ID"
node bin/dy.mjs qianchuan audience-package-inactive-crowds --id "$PACKAGE_ID"
node bin/dy.mjs qianchuan audience-districts-reverse --codes "$REGION_CODES" --region-ver "$REGION_VER"
node bin/dy.mjs qianchuan audience-package-name-check --name "$PACKAGE_NAME"
```

- 开放检查使用 `isForbid`、`isHitLiveR1GrayList`、`isHitLiveR1UgWhiteList`、`isHitLiveR1AwemeWhiteList`。与页面 `showCreateBtn` 同式，拒绝缺字段/非布尔；它不是账户身份或用户权限核对。按目标与按种类的情形（`perGoal`、`restrictedGoals`、`kinds`）见「规则种类」。
- 对象搜索使用 `searchAds` / `searchCampaigns`；固定原生“不限” CampaignType 0 / CampaignScene -1，MarGoal all=10/product=1/live=2，计划状态用原生初始 `[13]`。其他状态、转化目标筛选仍待扩展。HTTP 尚不开放。
- 运行记录使用账户 `runRecordList`（默认北京时间近 7 天；支持对象维度/关键词），或 `runRecordByRuleId`（仅 ID，不混入该接口没有的日期筛选）。保留原生字段，非空行/单位和稳定记录 ID 未验证，不能以空列表证明执行引擎工作。原生行原样留在 `rows`；`records` 另按页面记录表读的字段投影（`ruleId`、`ruleName`、`runTime`、`objectType`、`objectName`、`conditions`、`actions`、`status`、`message`），并给出页面的两句文字 `conditionsText`（满足条件）与 `actionsText`（执行操作），用记录表自己的标签（如指标 14 在记录表里写「支付 ROI」，规则表单里写「支付ROI」）；遇到表不认识的码一律为 null，不猜。状态按页面的枚举：Success 1、Failed 2、NotRun 3。这些形状和文字从未见过非空行，依据是页面代码。
- 续做包的四个读命令都只发页面自己会发的 GET：`audience-package-bindable-ads`、`audience-package-inactive-crowds` 见「关联计划」。`audience-districts-reverse`（`GET district/get-districts-reverse`）返回平台对一组所选区域的补集：`--codes` 是操作员勾选的区域码，`--region-ver` 是这些码所属的区域版本（`qianchuan districts` 报告的 `version`）；结果的 `reversed` 可以直接放进 spec 的 `city`，同时 `areaReverse: true`、`regionVer` 用同一个版本。页面在这个调用失败时退回本地区划表，本工具不退回：失败或答的不是区域码列表就报错（`SCHEMA_MISMATCH`）。页面里反选是它自己的逆（再调一次还原勾选），可以用 `--codes <返回的列表>` 自查。`audience-package-name-check` 是包名输入框的重名检查（`GET checkIsNameRepeated`，`isExisted` 必须是布尔）；写命令不依赖它，它们读完整列表比较。四个读命令的应答形状线上都没见过，HTTP 形式没有抽样（可关联计划的 HTTP 形式只做了离线测试）。

## 真实测试与异常记录

- 第一包 `7690897338142933032`：创建回执成功，但原判定因服务端规范化差异为 `ACCEPTED_UNVERIFIED`；独立非空读取后修复。修改读回成功。删除先后有 3 次空 403：原请求、补 cookie CSRF 后、补 body 账号但仍从首页发送。每次都读回包仍在，未自动重发；后续请求分别基于新证据修正。
- 首次原生删除捕获只记录到防伪 HEAD，被拦截后临时捕获脚本异常退出；不能据此宣称后续 POST 为零。后续原生 POST 明确在 CDP 请求阶段拦截，字段/请求头已观察；另一次 CLI POST 也被拦截用于比对。上述拦截计数不等于平台业务写入数。
- 修复请求体、X-CSRFToken 与原生 SDK 前置检查后，第一包删除 `VERIFIED_SUCCESS`。第二包 `7690937413564284954` 在最终协议上新建、修改名称/性别/年龄、删除均 `VERIFIED_SUCCESS`；创建回执 ID 与独立新行 ID 一致。
- 可枚举的工具结果共 9 次非拦截业务 POST：2 次创建、2 次修改、5 次删除尝试；其中 3 次空 403、首创建旧判定未确认，其余 5 次 `VERIFIED_SUCCESS`。首次原生捕获异常的潜在后续请求另计为未知，不伪造总量。所有对象最终均不存在；全程包关联集合为空。
- 真实规则新增 0；原生策略禁止创建，预览零写。搜索两类空列表、近 7 日运行记录空列表、开放状态与原生页面一致。没有生成规则通知，也未操作现有业务计划。身份仍为 `NOT_CHECKED`。
- 原始输出、私有规格和捕获存放在仓库外 `~/Desktop/douyin-engineering-evidence/codex-tools-20260930/`；仓库只保存脱敏结构、测试对象 ID 与证据哈希。完整定向、legacy、关联传播、HTTP 写入、真实规则写入仍未覆盖。

## 第二批真实执行里的定向包（2026-10-01）

2026-10-01 的第二批真实执行里，定向包这一组只动运行自己新建的对象（名称带「DY验收」）：新建一个基础包、复制它、删除它，共 3 个写请求。整批发出 24 个业务写、约定的是 22 个（其中删除复制出的包的 1 个用不上，批准的序列实际要 21 个），比 21 个多出的 3 个是素材组第 7 次运行的续跑失误造成的（同一张图第二次上传和第二次删除，都是工具自己新建、带约定名称的对象，都已删除），与定向包无关；范围、计数、失误的经过与账户终态见 [QIANCHUAN-CRUD 最后一节](QIANCHUAN-CRUD.md)。这三个写都发生在 02:01 之前的运行里，`identity: NOT_CHECKED`（当时没有独立的店铺 ID；从 02:01 那次运行起才带身份核对，之后的运行都是 `MATCH`）。

| 命令 | 运行（北京时间） | 结果 | 说明 |
|---|---|---|---|
| `audience-package-create`（基础规格，`--spec` 文件） | 第 1 次，01:20 | `VERIFIED_SUCCESS` | 规格内容与请求细节没有归档（第 1 次运行早于运行器保存整份结果的改动 `e749c45`），所以上文 `fieldEvidence` 里 A 级取值的清单没有因此增加 |
| `audience-package-copy`（源包是刚建的那个） | 第 1 次 | 平台拒绝：outcome `FAILED`、1 个写请求，没有创建任何包 | 运行器事先声明的已知结果；平台原话没有保存，原因未知（见「复制定向包」） |
| `audience-package-delete` | 第 1 次 | `STATE_CONFLICT`、0 个写 | 页面传输选中的是千川首页；发送前检查没能完成，运行停下，包留着 |
| `audience-package-delete` | 第 2 次，01:34 | `VERIFIED_SUCCESS`、1 个写 | 工具自己开的原生「定向包管理」标签页成为第一个千川标签页之后；`POST /ad/ecom/marketing/api/v1/audience/del`，请求体键 `pkgId`、`aavid` |

运行结束后定向包为 0 个，与基线相同；没有碰任何原有对象。

**Tools 页的要求，这次的证据**：第一次删除发出时，页面传输选中的是千川首页，工具在发送前拒绝（`STATE_CONFLICT`、0 个写）。按代码，原生 Tools 检查（`requireQianchuanToolsSdk`，在 `preSendCheck` 里）抛出的错误，写入底座就判成这样（「发送前检查没能完成」）；这个检查在 `--execute` 的发送前才跑，预览不跑，所以预览不会提醒标签页不对。但那次拒绝的原因当时**没有记录**（运行器还没有保存整份结果）：「选中的标签页没有原生 Tools 的 SDK」与证据一致，没有被证明。随后让工具自己开一个后台标签页、打开原生「定向包管理」页并留着：

```bash
node bin/dy.mjs capture --site qianchuan --url /tools/audience-package/package-manage/pkg-manage --keep-tab
```

它成为第一个千川页面之后，同一条删除命令 `VERIFIED_SUCCESS`。页面传输（`pickTab`）取浏览器列表里第一个就绪的千川标签页，而列表顺序跟着最近的使用走、**不稳定**：这类写之前马上确认第一个千川标签页是原生 Tools 页（`node bin/dy.mjs doctor --site qianchuan` 报它的页面路径，用的是同一个 `pickTab`，不开标签、不发平台请求）。同一次验收里素材、标签、报表的写走 `/ad/api/…` 的升级 / 工具接口，工具不要求原生 Tools 页；这份记录没有写明那些运行用的是哪个标签页。

**没有做**：第二批没有跑 `audience-package-update`、关联、解除关联和自动规则的命令。复制被拒绝的原因、创建用的规格和请求细节，只能再约定一次真实执行才能补上。整批运行的逐次记录见 [VALIDATION 第二十三节](VALIDATION.md)。

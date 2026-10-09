# 千川补采证据与真实 CRUD 验收（2026-09-30）

本文件是 [接手记录](HANDOFF-2026-09-30.md) 的证据补充，供 Claude Code 继续开发。只有下面明确列出的场景经过真实验证；不能扩展为整个功能地图完成。

## 测试计划已清理

用户先回复“你来新建”，随后明确接受未来开始、创建后立即暂停、修改验证后删除，以及可能影响同商品现有投放的方案。实际只操作本轮新建的计划 `1877723005380652`。名称由 `Codex-CRUD-测试-20260930` 改为 `Codex-CRUD-验收-20260930`；开始日 2026-10-07、结束日 2026-10-08，控成本，初始日预算 300 元、ROI 2.5，优惠券关闭。未提供独立期望身份，运行记录如实为 `NOT_CHECKED`。

| 操作 | 结果与独立读回 | 写请求数 |
|---|---|---|
| 首个商品创建 | 平台明确拒绝，`status_code 3001`：商品在所选抖音号下已有互斥全域投放；按名称查询未找到测试计划；没有重发该请求 | 1 |
| 换成商品选择器返回的可创建商品 | 新建成功，详情的计划名、预算、ROI、时间、商品等预期通过 | 1 |
| 暂停 | `on → off`，投放状态“不在投放时段 → 已暂停” | 1 |
| 改名 | 读回为新名；被监测的预算、ROI、开关等未变 | 1 |
| 预算 `300 → 301` | 平台拒绝：“单次修改预算幅度不能低于100.00元”；读回仍为 300 | 1 |
| 预算 `300 → 400` | 成功，读回 400；开关保持关闭 | 1 |
| ROI `2.5 → 2.6` | 成功，读回 2.6；开关保持关闭 | 1 |
| 删除 | 成功，详情 `adDeliveryType=4`，裁决 `VERIFIED_SUCCESS`；后续完整列表已无此计划 | 1 |

合计 **8 次业务写请求：6 次成功且独立读回，2 次明确拒绝**。每次调用只发送一次；替换候选商品及改变预算增量是在明确失败、读回后形成的新请求，工具没有自动重试。两次成功预览加上述八次执行共 10 份命令结果、65 个命令计数内的平台请求；这不是本轮所有请求的总数，不含前期查询、首次结构报错的预览、辅助只读请求与页面自动请求。

删除后，将前后四个全域推商品视图逐 ID 对照：原有 26 条都在，名称、目标、出价类型、状态、预算/模式、ROI、起止时间、关联商品均未变，列表两端均完整。**未逐项核对标准推广、随心推和所有关联对象，也未做消费报表对账**。不要据此声称所有副作用均不存在。

脱敏结果、具体比较字段、每份原始结果的 SHA-256 见 [验收 JSON](sources/qianchuan-crud-verification-2026-09-30.json)。原始结果与协议在本机 `/tmp/douyin-qc-test-*.json`，含真实业务信息，不入库；临时目录可能被清理。永久记录保留的是验收结论及指纹，而非原始应答备份。未来接手不得重新创建这个测试计划或照抄协议再次执行。

## 真实预览发现的解析问题

`get-product-detail` 的 `data.desc[productId]` 实际可以是空数组 `[]`。原实现只接受对象，使预览报 `SCHEMA_MISMATCH`。页面 `uni-creation/index~94.902dbf29.js` 模块 88089（约 @49818）直接把它作为 `productDeliveryTypeMap`；模块 15598（约 @59601）用 `Object.keys(...).length > 0` 判断不可投。

本轮改为接受对象或数组：空数组可投，非空数组仍阻止创建，标量仍报结构错误；增加对应回归用例。此判断不替代商品选择器的互斥检查——首个候选商品详情 `desc=[]`，真实创建仍被互斥拒绝。

商品选择器依据 `index~94` 模块 88089 的 `GET /ad/api/creation/v1/product/list-products`。关键参数为 `awemeId`、`tab=1`、`createRoi2LimitProduct`、`filterNotDeliveryProduct`、`needCreateRoi2LimitStatus=true`；返回 `data.productListInfos[*].productInfo.isCreateRoi2Limit` 及 `grayOutCheckResults`。本轮以只读辅助脚本查询并选出不互斥商品，没有注册该查询命令；后续应将选择器和创建前检查接入正式代码。不能仅以推荐商品或现有列表中未出现判断“可创建”。

## 自动规则与定向包：已补齐部分前端调用证据

此前只搜旧 tools 共用脚本没有找到表单实现。本轮打开工具自建后台页 `/tools/automatic-rules/rule-management/rule-manage`，保留标签页复用；没有点击保存或调用规则/定向包写接口。页面 `ruleList` 返回空列表。捕获含 856 个请求记录（含脚本、第三方和页面自动请求），**不能称为 856 个业务读取**。页面初始化还自动发出若干 POST（含 record、send-self-customer-award 等），没有把它们计为工具业务写入，也没有审计其全部副作用。原始捕获 `/tmp/douyin-qc-rules-evidence-20260930.json` 不入库。

从捕获和 runtime 分块映射定位 `ecom_marketing_fe/cn` 公共脚本；截断的脚本已下载完整版本。11 份关键文件的 URL、SHA-256 与本机位置见 [脚本索引](sources/qianchuan-tools-evidence-2026-09-30.json)。下面偏移为原始 JS 字符位置，模块名与函数名更适合后续定位。

| 证据 | 已确认内容 | 仍不能据此声称 |
|---|---|---|
| `8145.471ddc12.js` 模块 3449 @182597 | 公共 POST 使用 JSON，签名串为 `key + X&Y + [body,POST,path,date].join(M#N) + X&Y + key` 转大写后 MD5；查询带 aavid/gfversion，CSRF 取 csrftoken；此层不往 body 追加 aavid | 不同 tools 应用的 `tk` 包装不能直接套用 |
| `index.8e997325.js` @58930 / `8928.6955771d.js` 模块 50323 | `/ad/ecom/marketing/api/v1/automaticRules` 下 GET ruleList/getRuleDetail/getRuleBindObjects/isRuleNameExist，POST createRule/updateRuleInfo/updateRuleStatus/deleteRule | 写入应答、非空详情尚未真实验证 |
| `async_RuleManage.08a53029.js` @9771 / @15301 | 启停 `{ruleId,status}`（1 运行、2 停止）；删除 `{ruleId}`；成功后刷新列表 | 不能把规则停止与广告计划暂停混为一谈 |
| `async_RuleDetail.f55d90a8.js` @139115 | 创建字段 `Name,ObjectType,ExecuteLogic,Conditions,actions,ExecuteTime,NoticeType,NoticeTerminals,NoticeFrequencyRule,ObjectIds?`；编辑加 `RuleId`；详情请求 `{RuleId}` 返回 `data.ruleInfo`；成功处理 `objectApplyResult` | 大小写混合，不能按字段名称自行规范化；部分成功归因仍缺真实样本 |
| 同脚本 @137219～138739；`7860.54a0d702.js` 模块 47860 | 条件/动作/执行时间转换；对象 Adv=1/Campaign=2/Ad=3，时间枚举及 ActionSubject/ActionType | 完整可写表单与回读比较仍需逐分支实现 |
| `8145` 模块 84542 / @207046 | 定向包旧接口 `/ad/ecom/marketing/api/v1/targetPkg/{detail,list,create}`；按 `qc_audience_district_upgrade` 切至 creation 的详情/列表/创建；详情 `{id}` | 不能把新旧接口响应和字段混用 |
| `async_Create.e50fa825.js` 表单提交 | 创建 `{name,desc,audience}`；编辑增加 `pkgId`；完整 audience 由表单转换器 `Ko` 构建 | audience 转换器尚未完整追踪，不能原样接受任意 JSON 冒充具名 CRUD |
| `5808.1031394b.js` 模块 63183 | 包删除 `/ad/ecom/marketing/api/v1/audience/del` `{pkgId}`；关联计划 `audience/adList`；旧编辑 `audience/updatePkg`、新编辑 `/ad/api/creation/audience/update`；创建合并 marGoal/campaignType | 包编辑会同步关联计划、删除会解除关联，真实验收需另定对象 |

这些是后续开发材料，**定向包和自动规则的写命令尚未实现**。下一步应追踪完整转换器、按真实字段建立读回及部分失败归因，再注册命令和做隔离对象验收。


## 后续实现状态：基础工具 CRUD

本文件前述懒加载脚本已用于实现 QC-12 / QC-17 的 10 条新命令；调用体、类型化规格、读回和保守限制见 [工具交付](QIANCHUAN-TOOLS.md)。最新千川专项 800/800，全库 3378 通过、25 个原有其他模块失败。本轮只在真实页面做了定向包创建预览和空规则列表读取（工具发起 2 GET，0 业务写）；没有新增真实工具对象。机器可读摘要见 [工具验证索引](sources/qianchuan-tools-verification-2026-09-30.json)。旧段落中“命令待实现”是当时的采证状态，当前以此续记录为准。

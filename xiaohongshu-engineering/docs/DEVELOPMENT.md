# 千帆接口开发

先按开发入口（内部文档）核对任务权限，只读所改模块对应的章节。

## 读命令与接口登记

- 从所属前端组件和实际请求核对触发动作、方法、主机、路径、请求体和业务头。页面导出会生成服务端文件，不能当读。即使名为查询、返回成功或目录标成 `read?`，也要先确认用途。
- 新读 POST 在同次改动里加到 [read-guard](../src/read-guard.mjs)，写明页面请求出处。按体值区分读写的路径用 `CONDITIONAL_READ_POSTS` 严格匹配，例如仅 `is_query: true` 可读。列表 GET 和新建 POST 共用路径时只放行 GET，并测 POST 被拒。
- 探查用 `xhs probe` 或 [probeRead](../src/platform.mjs)，不另写自判只读的发送脚本。`sign-check` 同样经过读守卫，`--read-only` 不能放宽检查。新直接发送者须在静态测试显式登记。
- 比对页面与命令的完整请求，包括 `[名, 值]` 形式的业务头。缺头可能返回成功空表。仅对已确认的读请求做有无某字段的对照，按键排序比对应答，证实无效才省略。返回值按[数据口径](DATA-CONTRACTS.md)核验。
- 合法的业务否定由 `readPlatform` 的 `refusals` 处理。先确认所属对象，再严格匹配实测 HTTP 状态、业务码、成功字段和原话。其他异常照常报错，登录失效和风控仍须停下。

## 写命令验收

先读写入约定（内部文档）第 1 至 4 节。用 `xhs writes` 查当前登记，真实执行记录查 `live`，HTTP 验收查 `http`。任一历史验收都不能代替本次业务授权。

1. 同次改动登记[方法、路径、请求体、影响、撤销、读回和证据](../src/write-guard.mjs)，实现命令并补测试，加入 [WRITE_COMMANDS](../test/write-guard.test.mjs)。走 [runWriteCommand](../src/commands/write-run.mjs)。保留实际发送的请求、`undo` 和 `recheck` 提示，输出须脱敏。
2. 一次发送后逐字段读回。缓存滞后只用 `settle` 重读。平台回执正常但结果不符记 `ACCEPTED_UNVERIFIED`，未核实字段列入 `cannotVerify`，不得报 `VERIFIED_SUCCESS`。未经确认不改用页面未发送过的写法。
3. `data.failData` 非空也要读回。实际已达目标记 `OBSERVED_DESIRED_STATE`，否则记 `FAILED` 并附读回。失败行仅保留 ID、平台提示和错误码，隐去商品、规格名和敏感金额。

## 传输与发版

- 命令与传输解耦。默认 `page`，读取可选 `--transport http`。通用 `api`、`sign-check`、`capture` 只走页面。HTTP 写入含环境变量 `XHS_TRANSPORT=http`，由 `httpWriteGate` 逐项检查。未登记 HTTP 验收的写，只能在单独授权的验收中显式使用 `--transport http --http-acceptance`，逐项核对请求、读回及复原。XYS 写的直连验收曾被平台拒绝，正常走页面。
- 新应用与版本漂移按[发版后怎么核对](REVERSE-ENGINEERING.md#发版后怎么核对)操作。以实际主机、请求头、应用号和版本为准，不能从共用路由推断。共用前缀和无服务段的特殊路径逐项登记。有有效样本且同页复核 `drift: false` 后，运行 `node tools/extract-bundle.mjs --merge --app <应用>`，省略 `--merge` 会覆盖其他应用的目录与抓包标记。
- 发版后用 `xhs sign-audit` 逐个复查所有档案。结论限本应用、版本和实测请求。只有版本变化时仅改版本。遇 `SIGNATURE_DRIFT` 或常量变化先核实。XYS 直连读是否可用逐接口验证，要求页面能力时只复用已加载的同站标签页，否则报 `SIGN_UNAVAILABLE`。
- `sign-check` 首次请求遇登录失效、风控或无应答就不发第二次。两份相同的失败不能证明验证通过。按[命令契约](COMMANDS.md)解释退出码，勿套用淘系写命令的用法。假会话要替换 `session` 内部全部凭据，预期退出 77 却不符时先检查测试输入。

## 并行与验收

- 并发最多 5 个子代理，各用完整副本、独立请求预算和共同节流。传输层限守卫允许的读，禁用 `api`、`capture`、`session-export`，写命令只做离线实现。三方合并共享登记，写守卫按完整条目合并，禁止行级 union。按路径核对重复项，保留有不同条件的有效登记。
- 合回主仓后在已授权账号补验完整命令和子代理未覆盖的应答。写命令用 `node tools/dry-execute.mjs <命令> <选项>`，不另加 `--execute`。工具真实读取但拦截写入，不能替代真实写验收，不用于自建传输的命令。
- 新命令发布前逐个核验账号内的实例，把真实出现的形状和反例用虚构数据补进测试。跑 `npm test`，变异检查用 [mutate.mjs](../tools/mutate.mjs)，一次一个进程，幸存项补反例或说明等价。每轮做[隐私核查](DATA-CONTRACTS.md#输出与隐私)。
- 菜单、业务模块、通用命令和待办更新 [module-plan.json](../reference/module-plan.json)。先在 VALIDATION（内部文档） 记实测，再改 [feature-status.json](../reference/feature-status.json) 的验证级别。每轮运行 `npm run render:feature-map` 更新模块与功能地图，解决未归类项。

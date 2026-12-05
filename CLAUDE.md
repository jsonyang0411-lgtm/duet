# 项目开发入口

项目首页是 [README.md](README.md)（一百来行：是什么、怎么开始、常用命令、写入的规则、真实验收到哪一步）；工具层契约、全部命令的示例与逐命令表见 [docs/REFERENCE.md](docs/REFERENCE.md)，传输选择与证据见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)，功能与进度见 [docs/FEATURE-MAP.md](docs/FEATURE-MAP.md)。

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
- 每轮进展写在 [docs/HANDOFF.md](docs/HANDOFF.md) 页首和 VALIDATION，不写进本文件。
- 回复用中文；代码、路径、提交信息保持原样。

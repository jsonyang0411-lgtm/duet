# tools/dev：集成命令包用的开发辅助脚本

开发工具，不是 `dy` 命令，不发任何平台请求。它们来自 2026-09-30 至 10-01 的那一轮集成（千川 4 个包、抖店 1 个、百应 2 个、罗盘 1 个登记进主线）。

| 脚本 | 用途 |
|---|---|
| `apply-registration.mjs <repoDir> <handoff.md>[,…] [--dry] [--only a,b]` | 按交接文件里的粘贴块登记命令：`src/cli.mjs` 的 `import` 行与 `SITE_COMMANDS` 条目（只追加）、`test/identity-guard.test.mjs` 的 `MIN_ARGS`、`docs/REFERENCE.md` 的逐命令表行（7 格；2026-10-10 之前在 README，交接文件里仍叫「README 行」）、MODULE-MAP 第九节行（5 格）、README 示例行。幂等，不碰 `<repoDir>` 以外的东西。永远先 `--dry`。**登记之后手动改一处**：首页 `README.md` 里那句命令数（「N 条平台命令（R 读、W 写）：千川 …」）——`test/playbook-commands.test.mjs` 拿它和注册表对数，登记了新命令而没改它，这条测试就红。 |
| `closure.mjs "<正则>,<正则>"` | 一组文件在**未跟踪文件**上的 import 闭包：哪些没提交的文件必须和这组文件一起提交（在仓库根目录运行）。 |
| `gate.sh <目录> <测试文件…>` | 用隔离加载器跑测试文件；只有运行报 `fail 0` **并且** Node 退出 0 才退出 0。按 `gate.sh … && git commit` 的方式用。用 `grep … \| head` 当闸门会放过红测试（2026-10-01 发生过，提交 918bdea）。zsh 下文件清单要用 `${=清单}` 拆词。 |
| `fake-now.mjs` | `--import` 预加载：把时钟设到环境变量 `DY_FAKE_NOW`（ISO 文本）并从那里继续走（`Date.now()` 与无参 `new Date()`）。 |
| `date-sweep-future.sh <目录> ./tools/dev/fake-now.mjs` | 在**干净导出**（`git archive HEAD \| tar -x -C <目录>`）里，用十一种时钟与时区各跑一遍整套测试（月初 1 号、7 号、跨年、闰日、UTC 与北京不同日、洛杉矶）。只扫未来日期：测试里写死的过去日期在早于其写成日的时钟下必然失败，那不是发现。第二个参数要写成 `./tools/dev/fake-now.mjs`（或绝对路径）：Node 的 `--import` 把不带 `./` 的相对路径当成包名，写成 `tools/dev/fake-now.mjs` 时每个测试文件都在加载时失败（2026-10-01 在 `driver-wiring` 上踩到：十一次扫描各 284 个文件全红，不是代码的问题）。 |

每个包的流程（这一轮就是这样做的）：交接文件里的文件清单 → `closure.mjs` → 对包自己的测试跑 `gate.sh` → 只提交这个包的文件（显式路径）→ `apply-registration.mjs --dry`，再正式登记 → 对文档、身份前置、抽样器、CLI 用法的测试和包自己的测试跑 `gate.sh` → 对新增行做泄漏扫描（10 位以上数字串、邮箱、Cookie）→ 提交登记 → 对 HEAD 做干净导出，跑整套和 `date-sweep-future.sh`。

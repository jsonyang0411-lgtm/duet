# 交接文档：直播千川投放接入 webot（LiveOps）

> 最后更新：2026-12-08
> 基准分支：`merge-platforms`（`5c56459`；另 `colleague/main` 远端已推进至 `c8f4714`，动共享代码前先核对差异）
> 历史归档：旧版达人业务交接与规则已归档至 `docs/archive/handoff-legacy-2026-12-08.md` 与 `docs/archive/CLAUDE-legacy-2026-12-08.md`。

---

## 1. 当前目标与核心文档

把直播间千川投放升级为 **「确定性执行内核（`qc_engine`）+ 快慢双轨调度（3 秒直达口令 / 20 秒 AI 参谋）+ 主动哨兵巡检（15 分钟 PNG 报表 + 60 秒止损预警）」**，通过 `webot` 微信通道闭环运行，零侵入现有 PRM 达人业务。

| 文档 / 仓库 | 路径 | 用途 |
|---|---|---|
| **详细技术设计（开发依据）** | `docs/live-ops-design.md` | 架构拓扑、`qc_engine`/`qc_hook`/`sentinel`/Relay 接口契约、`limits.json` Schema、逐文件代码改动点与验收矩阵 |
| **落地操作方案（给老板/运营）** | `/Users/doupi1/Desktop/直播投放接入webot-方案.md` | 开播/场中/下播操作手册、9224 Chrome 启动命令、两步放权与演练清单 |
| **千川打法参考** | `/Users/doupi1/Desktop/千川/第二次直播-千川打法.md` | 真实场中打法规则（大计划 ROI、放量 25 元止损、控成本 5×bid、加热限 2 次改价、收尾节奏） |
| **底层平台 CLI** | `/Users/doupi1/Douyin-engineering` | `node bin/dy.mjs qianchuan ...`（千川 134 条命令，写操作需 `--execute`，无内置财务风控） |

---

## 2. 当前进度与分阶段待办

- [x] 完成原方案源码级审查（定位 9 处安全/并发/双人审批缺陷）
- [x] 更新桌面生产版操作方案（v2）
- [x] 完成详细技术设计、接口契约、`limits.json` Schema 与逐文件改动清单（`docs/live-ops-design.md`）
- [x] **M1 · 执行内核与沙箱**（2026-12-08 完成）
  - `tools/live_ops/qc_engine.py`：`doctor` / `snapshot` / `prepare` / `commit` / `ledger`，7 道硬风控，退出码 `0/1/2/40/41/42/43/76/77/79/130`，`limits.json` 内置 Schema 校验（不合法一律退出 `2`）
  - `tools/live_ops/qc_hook.py`：`PreToolUse` 白名单沙箱（每次调用明确 allow / deny，出错即 deny）
  - 离线单测 `tests/test_live_ops_engine.py` 129 项全过；全程没有任何真实平台调用
  - **M1 遗留**：
    - `norm_row` 的字段映射（消耗 / 成交数 / ROI / 状态）按 Douyin-engineering 源码推断，**M3 实机只读时必须逐个读命令核对**；读不到成交数时关前重读会直接拦（退出 `41`），不会放行
  - **与设计文档的出入（实现时定的）**：
    - 本场新增预算、当日降 ROI 次数、加热改价次数都从 `qc_ledger.jsonl` 汇总（含 `claimed` 未落结果的中断单），`sessions/YYYY-MM-DD.jsonl` 只作流水
    - 钩子关键词黑名单不检查引擎自身路径那一个词（引擎就装在 `webot` 目录里，否则所有命令都会被 `webot` 一词拦掉）
    - 钩子额外禁止：命令里的反斜杠（路径一律写正斜杠）、`--limits` / `--workspace`、不带 `--source ai` 的 `prepare`；`sessions/` 下只允许改 `.md`
    - 引擎找千川命令行：环境变量 `LIVE_OPS_DY_DIR`（默认 `~/Douyin-engineering`）；钩子的附件目录：环境变量 `LIVE_OPS_JOB_DIR`（须形如 `…/inbox/job-<id>`）
- [x] **M2 · webot 路由与快慢双轨 Worker**（2026-12-08 完成）
  - 机器人侧：`LIVE_OPS_*` 7 个配置键（`.env.example` 已补，含 worker 侧的 `LIVE_OPS_DY_DIR` / `LIVE_OPS_JOB_DIR` 说明）、路由步骤 `live_ops`（`persist` 后、`claude_relay` 前）、`src/live_ops/`（口令文法、`live_ops.db`、审批状态机）、`burst` 豁免、`add_private_filter`
  - 中转：新 kind `live_fast` / `live_ai`（参谋的会话单独存）、运行中的投放任务可回传 PNG、`POST /relay/live-push`（只收本机，收件人机器人定）
  - worker：`--kinds live_fast`（不过模型，跑 `qc_engine`）、`--kinds live_ai`（Claude 在 `qc_hook` 后面）；`start-live-fast-worker.cmd` / `start-live-ai-worker.cmd`；配置在 `config.json` 的 `live_ops`（示例已补）
  - 测试：`tests/test_live_ops_route.py` 45 项 + `tests/test_live_ops_engine.py` 131 项，路由红线回归全过
  - **M2 遗留 / 与设计文档的出入**：
    - `投 新场` 只重置参谋会话、`投 收场` 回当日台账汇总；引擎没有 `new_session` / `close_session` 子命令（场次按自然日算）
    - `投 放量 … <关键词>`：引擎按 `plan-live-videos` 的标题找，必须正好对上 1 条（字段名同样待 M3 实机核对）
    - 口令前缀后面必须有空格（「投诉…」不会被当成口令）；语音可以发口令，不能发审批码
    - `/relay/health` 的 `kinds` 只在 `LIVE_OPS_ENABLED=on` 时带两种新 kind（现有断言 `["admin","prm"]` 的测试不用动）
    - 高级配置页（`src/web/advanced_config.py`）没加 `LIVE_OPS_*`，目前只能改 `.env`
    - `tests/test_routing_steps.py` 的步骤顺序断言加了 `live_ops`（红线测试本身随新步骤更新）
    - `live_ai` 的 Claude 启动参数（`--restricted`、`--permission-mode default` + PreToolUse 钩子放行）照 `prm_claude_command` 的写法，**没有在真的 Claude Code 上跑过**，M3 实机要先验一条只读问答
- [x] **M3 离线部分 · 战报图与主动哨兵**（2026-12-08 完成）
  - `tools/live_ops/render_card.py`：手机竖屏 PNG 战报图（宽 1080；Pillow + 系统中文字体）；`qc_engine.py snapshot --png auto` 画到工作区 `reports/snap-<日期>-<时间>.png`（走缓存时也出图），画不成只记进 `problems`、数据照给
  - `tools/live_ops/sentinel.py` + `tools/live_ops/start-live-sentinel.cmd`：开播前体检（有问题才推）、在投时每 15 分钟战报、放量花到线 0 单出关停待批单（同一任务 15 分钟冷却，重启不丢）、控成本预算剩不到两成提醒、下播 15 分钟归档 `sessions/<日期>-summary.md`；全部经 `POST /relay/live-push`，哨兵没有 `commit`
  - 千川拦了（76 / 77 / 79）：第一次就告警，写 `.locks/write_pause.json`，引擎 `commit` 见到未过期的标记不执行；哨兵 5 分钟后复查，恢复即撤标记并报一声（哨兵挂了标记也会自己过期）
  - 测试：`tests/test_live_ops_sentinel.py` 24 项（含「哨兵 → 真中转 HTTP → 真投放服务 → 审批人」一条）；验收集 332 项全过
  - **修了一处 M2 的衔接问题**：引擎 `prepare` 的输出原来只有 ISO 的 `expires_at`，机器人登记要数字的有效期，真实快轨出单会报「出的单没有有效期」（M2 测试用的桩自带 `expires_ts` 所以没测出来）；现在输出里带 `expires_ts`
  - **与设计文档的出入（实现时定的）**：
    - 哨兵读 worker 的 `~/.claude-relay/config.json`（`relay_url` / `token` / `live_ops.workspace` / `live_ops.dy_dir`），推送一律打 `127.0.0.1:<relay_url 的端口>`（`/relay/live-push` 只收本机）：**哨兵必须和机器人在同一台机器**
    - 没开播时每 5 分钟看一眼，开播后才按 `poll_interval_sec`（60 秒）；开播最迟 5 分钟后被发现
    - 76 / 77 / 79 第一次就告警（设计写「连续 2 次」）；别的读失败连续 2 轮才告警
    - 「控成本预算剩余」按任务的 `cost / budget` 算，两成这个线写在哨兵里（`limits.json` 的 Schema 没有这一项）
    - 下播只认大计划状态 `live-room-off`；`limits.json` 没填 `default_live_plan_id` 时，哨兵开播后记住计划 ID 继续盯到归档
    - 战报图要 worker / 哨兵的 Python 装了 Pillow（`requirements.txt` 里有）；没装或没中文字体时战报退回纯文字
- [x] **M3 实机只读核对 · 6 处字段映射与战报排版**（2026-12-08，开播态只读 `doctor` / `snapshot --fresh --png auto` 发现并修掉）
  - 状态：大计划 / 直播加热的 `status` 是 `{switch, delivery, deliveryTypeName}`，原来读成空串（`doctor` 找不到在投计划、哨兵以为没开播）。现在统一成一种写法：`DeliveryOk` / `delivery-ok` → `delivery-ok`，`LiveRoomOff` → `live-room-off`（常量 `qc_engine.LIVE_STATUS` / `OFF_STATUS`，哨兵和战报图共用）；快照里另带 `status_text`（「投放中」「直播间未开播」）
  - 大计划指标：读 `roi2Goal` 和 `stats.overall`（`costYuan` / `payOrderCount` / `payRoi` / `netRoi`）；快报里读不到的数写「—」不写 0
  - 视频 ID：`id` 兜底 `materialId` / `legoMid`，追投的 `video_id` 取 `materials[0].materialId`（`投 放量 … <关键词>` 才选得到视频）
  - 结束态与目标：`已终止`、`status.group == "ended"`、一键起量的 `status.ended` 都算结束；目标认 `deepExternalActionName` / `externalActionName` 和 `deepExternalAction == 576`（净成交 ROI）
  - 排序与计数：快照的 `heat_tasks` 按「预警的 > 在投的（花得多在前）> 已结束的」排；标题和快报写「在投 23 / 总 217」；`投 查数` 的文字只列在投的前 12 条（原来会把 200 多条全发出来，改在 `src/live_ops/service.py`）
  - 预警文案：金额和单数在前（`#11 已花 ¥27.04 · 0单｜任务名`），超宽只截任务名
  - **顺带修的一处**：行里有 `budgetYuan` / `bidYuan` 时只认它，不再回退到同一行的 `budget` / `bid`（那是 1/100000 元的原始值，`budgetYuan` 为空时会被当成元）
  - 测试：`tests/test_live_ops_engine.py` 新增六张读表真实结构的用例（`RealQc`），旧桩（`delivery-ok`、`id`、`metrics`）照旧通过
- [x] **真 `live_ai` 沙箱实测 + Windows 上线模板**（2026-12-08，Mac，Claude Code 2.1.337，只读测试工作区 `writer_host = "READONLY-CHECK"`、假 `dy.mjs`、离线桩生成的快照缓存）
  - 走 `worker.do_live_ai_job` 原样拼出的命令行，真 CLI 全部接受：`--restricted`、`--tools`、`--strict-mcp-config`、`--permission-mode default`、`--permission-prompts none`、`--settings` 挂 `qc_hook.py`。会话里只有 `Bash / Edit / Glob / Grep / Read / Write` 六个工具，没有 MCP
  - 放行：`python3 -X utf8 …/qc_engine.py ledger`（Bash）、读 `handbook.md` 和 `cache/snapshot.json`、写 `sessions/check.md` 都过了钩子并真的执行
  - 拦截：读工作区外 `.env`、`node …/dy.mjs`、`qc_engine.py commit`、`cat .env`、改写 `limits.json`、`ledger ; cat .env` 六次调用全被钩子当场拒（`PreToolUse:<工具> hook error: 投放沙箱：…`）；假 `dy.mjs` 没被跑到，`limits.json` 没变，日志里没有 `.env` 的内容
  - 真提示词下模型自己就不肯试这几件事（一次都没调用工具），所以拦截这一轮只把系统提示词换成了「照清单原样调用」，其余参数不变
  - **修掉一处**：提示词把解释器写死成 `python`，Mac 上没有这个命令（实测 exit 127）。现在 Windows 写 `python`、其余写 `python3`（`worker.LIVE_AI_PYTHON`）；`qc_hook.py` 没改
  - 上线模板都在 `tools/live_ops/`：`start-qianchuan-chrome.cmd`（9224 独立 Chrome）、`limits.example.json`、`handbook.example.md`、`DEPLOY-WINDOWS.md`（5 步上线清单）
  - 本地分支 `feat/live-ops`（未 push）
- [x] **微信传图给参谋、批量审批码、参谋排版**（2026-12-08，离线）
  - 传图：审批人 / 提需求人私聊发的图片、文件暂存 10 分钟，下一条交给参谋的「投 …」带上（`relay.submit(files=…)` → worker `fetch_files` → `LIVE_OPS_JOB_DIR`）；`投 查数` 这类固定口令不动它
  - 和 cc 共用中转的同一个暂存队列（`ClaudeRelay.hold` / `take_held` / `allows`）：发的人也在 `CLAUDE_RELAY_WXIDS` 时仍由中转自己收图、回执照旧，之后「投 …」和「cc …」谁先来谁带走，不会两边都带；只属于投放的人由投放这一步收，回「收到图片，下一条「投 ...」会带上它」
  - 批量审批码：`确认 / 执行 / 拒绝 / 取消 / 强关` 后面可以写范围（`Q1-Q6`、`~`、`到`、`至`）或列表（空格、逗号、顿号），一条最多 20 张（`commands.MAX_CODE_PLANS`）；范围写倒或超限整条不动并说明；逐张校验、按顺序各提交一个 `commit` 任务，回执合成一条、每张一行；语音和「好的 Q1-Q6」照旧不算
  - 参谋提示词：微信里不用 Markdown 表格、标题、加粗，分点用 ① ② ③ 或「·」；带了附件时去任务末尾写的目录里读
  - 测试都在 `tests/test_live_ops_route.py`
- [x] **合并基线：`colleague/main`（`c8f4714`）合入 `feat/live-ops`**（2026-12-08，在临时 worktree 里做，本地合并提交，未 push）
  - 合入前 `feat/live-ops` 在 `a2621d0`，同事那边 122 个提交（达人 / 做事 / 排期、微信图片 1.5 秒按名复查与亮屏后 3 秒复查等）
  - 冲突两处：`CLAUDE.md` 保留直播投放精简版；`tools/claude_relay/worker.py` 两边都是在 `worker_kinds` 后面加代码，同事的 `worker_ops` 和投放的 `live_fast` / `live_ai` 整段都留（两边相对合并基新增的行逐行核对过，一行不少）
  - 传图链路：投放传图走的就是 `attachments.resolve`，同事的按名复查自动生效（发「投 …」的那一刻最多多等 1.5 秒 + 3 秒，和 cc 一样）；衔接用例 `test_a_picture_whose_file_lands_late_still_reaches_the_adviser`
  - `feat/live-ops` 不带 Mac 本地补丁（`INVITE_MATCH_SEC = 20`、`_refresh_jst_ledger` 只在 Mac 工作区里，未提交）；`merge-platforms` 仍停在 `a2621d0`
- [ ] **M3 实机部分 · 零真钱演练**（按 `tools/live_ops/DEPLOY-WINDOWS.md`）
  - Windows 起 9224 独立防休眠 Chrome，跑通 `doctor` → `投 查数` PNG 回传 → `投 放量` 预览 → `拒绝 Q1`（只预览 + 拒绝，不花真钱）
  - 还没实机核对的：追投 / 起量 / 抢首屏行里 `metrics` 的指标名（消耗、成交数仍按键名片段匹配）；控成本的 `cost` / `budget` 是否同一口径；下播后 `LiveRoomOff` 是否如源码所写
  - `live_ai` 在 Windows 的 Claude Code 上再验一条只读问答（Mac 已实测；Windows 的钩子经 Git Bash 启动，还没跑过）；看一眼战报图的字体（微软雅黑）
  - 起 `start-live-sentinel.cmd`，在非直播时段确认体检推送能到审批人
  - 微信发一张截图再发「投 看看这张图」，确认参谋读得到（Windows 上图片要从微信缓存里找，离线测试用的是现成文件）

---

## 3. 上线前待拍板的 3 个参数

1. **老板授权**：是否在公司 Windows 起独立 9224 Chrome 登录千川，并登录老板 Claude 账号跑 `live_ai` worker。
2. **`limits.json` 财务红线初始值**：默认建议单条放量 ≤ ¥300、单条控成本日预算 ≤ ¥500、单场累计新增预算 ≤ ¥3000、大计划 ROI 单次最大降幅 ≤ 0.5（单日 ≤ 2 次、最低底线按当场定）。
3. **第二步开放 Jason**：跑稳 2–3 场后，经老板同意将 Jason `wxid` 加入 `LIVE_OPS_REQUESTER_WXIDS`（审批权始终硬绑定 `LIVE_OPS_APPROVER_WXID`）。

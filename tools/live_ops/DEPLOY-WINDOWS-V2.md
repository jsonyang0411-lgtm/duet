# LiveOps v2（直播 2）Windows 拎包上线清单

> 适用基线：分支 `feat/live-ops-v2`（含 `tools/live_ops/qc_engine.py` v2、`src/live_ops/` 独立守护门、主动哨兵与全平台只读体检）。
> 红线：与达人 `src.agent.watch` 分进程、分群、分锁运行；共用模型客户端的分段计时；模型只读 + `prepare` 提案，绝不持有 `commit` 或 Bash。

---

## 一、上线前检查（约 10 分钟）

1. **代码与运行目录就位**
   - 在 `C:\webot` 拉取并切到 `feat/live-ops-v2`（或合并后的发布分支）。
   - 确认 `C:\eng\douyin-engineering` 已就位（`@ 72eacd6` 或更新），`node bin/dy.mjs --help` 可运行。
   - 确认 `C:\qc-chrome` 专用 Chrome 配置目录可用，启动 `tools\live_ops\start-qianchuan-chrome.cmd`（独立 9224 端口 + 防休眠三参数），在打开的窗口里登录千川并停留在带 `aavid=` 的广告后台页。
2. **创建工作区与限额文件**
   - 新建目录 `C:\live-ops-workspace`，复制 `tools\live_ops\limits.example.json` 为 `C:\live-ops-workspace\limits.json`，把 `<填真实千川aavid>`、`<填真实抖店shop_id>`、`<Windows计算机名>`、`<填你的wxid>` 替换为真实值。
   - `runtime.business_day_start_hour`（可选，默认 `6`，范围 `0–12` 的整数）：业务日几点切换。「本场新增预算」、每日降 ROI 次数和 `#编号` 按业务日算，夜场过 0 点不清零；填一个不会有直播的钟点，`0` 即按自然日。旧的 `limits.json` 不写这个键按 6 点算。
   - 复制 `tools\live_ops\handbook.example.md` 为 `C:\live-ops-workspace\handbook.md`（可后续让参谋在 `sessions/` 下累积复盘）。
3. **配置 `~/.claude-relay/config.json`**
   在顶层新增 `live_ops` 段（与 `agent`、`platforms` 平级）：
   ```json
   {
     "live_ops": {
       "workspace": "C:/live-ops-workspace",
       "dy_dir": "C:/eng/douyin-engineering",
       "chat_name": "直播投放专群",
       "chat_ref": "",
       "dashboard_snapshot_path": "",
       "dashboard_max_age_sec": 150,
       "require_admin_flag": false,
       "health_check_minutes": 60,
       "health_notify_target": "admin",
       "provider": null
     }
   }
   ```
   - `provider: null` 时直接复用 `agent.provider`；如需直播专用模型（Claude / Kimi / DeepSeek），按 `agent.provider` 相同结构填写。默认流式输出。首包、首次正文和首次工具调用按实际收到事件的时间计。关闭流式或整包返回时只记录请求总耗时及重试等待。
   - 选模型（2026-12-14 在参谋真链路上 A/B，各 2 遍）：`deepseek-flash`（开思考）一问 5～11 秒，Kimi `k3.1-pro` 20～82 秒、`k3.1-pro-highspeed` 30～63 秒，结论一样；直播参谋建议 `{"protocol": "openai", "base_url": "https://api.deepseek.com", "model": "deepseek-flash"}`，`key_file` 不写就用 `prm_provider` 的。不要关思考（`thinking: off` 快一半，但会算错账）；Kimi 的 K3.1 不认关思考的写法。
   - 参谋收到问题马上在群里回「收到，参谋在看数，稍等～」（前面还有问题在答时回「收到，前面还有问题在答…」）；多档口语叠投只预读大计划、素材与账本，普通问题预读快照和账本（日志「参谋预读快照和账本 N s」），口头建议从回复末尾的「〔记账｜类别〕」行摘进台账，一问通常只和模型来回 1～2 次。
   - `advisor_budget_sec`（可选，默认 `120`，范围 `30–1800`）：参谋答一问的总时间预算，超了先把已有分析发出并说明没查完。
   - 若 Windows 上 `node` 不在 PATH，在 `platforms.node_bin` 填 `node.exe` 全路径；若配置了 `C:/eng/qianchuan-dashboard` 的 2 分钟快照 JSON，把路径填进 `dashboard_snapshot_path`（`prepare` / `commit` 关前重读与 `--fresh` 仍强制直连千川）。

## 二、五步上线

1. **建 2 人直播专属群并让达人助手忽略**
   - 在微信里建一个仅「你 + 机器人」的群，群名例如「直播投放专群」。
   - 在管理员私聊给达人助手发一句：`忽略『直播投放专群』`，确认达人 `watch.json` 的 `marks` 中该群 `scope` 为 `ignore`（30 天有效；到期前 3 天全平台体检会提前提醒续期）。
2. **跑 `--check` 全绿验收**
   ```bat
   cd /d C:\webot
   python -X utf8 -m src.live_ops --check
   ```
   确认以下 5 项全部 ✅：机器人 `chat_peek:1` / `agent_send:1` / `agent_events:1`、直播群唯一解析、达人 `watch.json` 已忽略（含剩余天数）、千川 `doctor`、模型密钥可读。若提示同名群不止一个，把 `--check` 打印的精确 `ref` 填入 `live_ops.chat_ref`。
3. **启动 LiveOps 守护门**
   - 双击运行 `tools\live_ops\start-live-ops.cmd`（内部执行 `python -X utf8 -m src.live_ops`，异常退出 5 秒自动重启，配置错误退出码 2 停下等待处理）。
   - 如需开机自启，用任务计划程序新建任务 `WB-Webot-LiveOps`：触发器「登录时」，操作 `C:\webot\tools\live_ops\start-live-ops.cmd`，勾选「使用最高权限运行」。
4. **零真钱 4 步微信演练（在「直播投放专群」里发）**
   1. `体检` → 几秒内回报 Chrome 端口、账号归属尾号、写主机与在投大计划数。
   2. `查数` → 回报快报摘要 + 1080px 三表竖屏 PNG 战报（总览 / 口径拆解含增量 / 素材明细 / 五分组追投）。
   3. `改ROI 21.5` → 出一张 `Q1` 待批卡；回 `拒绝 Q1` → 回报已拒绝，千川零写入。
   4. 甩一张千川后台截图，再发一句「只读分析一下，不要出单」→ 参谋结合截图只读分析，不出待批卡、不执行写操作。
5. **核对隔离与日志**
   - 确认达人私聊/达人群仍由 `src.agent.watch` 正常处理，两个窗口互不串话；直播审批编号 `Q1..Qn` 与达人 `#5001+` 互不干扰。
   - 工作区状态文件：`live_ops.db`（审批单）、`live_watch.json` / `sentinel_state.json` / `health_state.json`（0600）、`.locks\write_pause.json`（风控暂停标记）。

## 三、日常使用与维护备忘

### 消息与审批

- 在直播专群先发图，再发 `150-1.5 200-2 250-2.5` 和 `补3条`。这类数字或指代短句会等同一发言人补充，静默 3 秒、共 6 条或满 9 秒就交给参谋。群消息优先按发送者标识区分，中继只返回昵称时按昵称区分，请避免群成员重名。
- 也可直接发 `乘方 叠投 150-1.5 200-2 250-2.5 帽子选这顶`。按顺序生成 3 张卡，合计 600 元。标题必须唯一，重名时改用视频 ID。完整口令和确认不等拼句。审批只对本批收到时已存在、摘要相符且仍待批的卡有效。

### 离线查耗时

在 Windows 仓库目录运行以下命令。第一条按北京时间自然日汇总，第二条按审批号展开，第三条可查没有出卡的慢回复。省略 `--day` 默认查今天。可传 `--workspace` 指定工作区。

```powershell
.\.venv\Scripts\python.exe -X utf8 -m src.live_ops.review --day 2026-12-18
.\.venv\Scripts\python.exe -X utf8 -m src.live_ops.review --id Q123
.\.venv\Scripts\python.exe -X utf8 -m src.live_ops.review --id '替换为链路号'
```

追踪写入工作区 `logs\live_trace.jsonl`，每份 20 MiB，保留 3 份轮转备份。只记阶段、内部编号、用量、时间和结果，不写消息正文、截图、工具参数或推理内容。模型、工具与子命令区间会重叠，不能把各项直接相加。`reasoning_ms` 只统计连续推理片段可观测的间隔，缺失表示测不到。`first_chunk_ms` 包括心跳，`first_text_ms` 表示首次收到正文。等审批从发卡成功计到收到审批消息，故障或记录缺失时不推算。


- **计划选择**  可在查数或投放口令前加 `乘方` 或 `全域`。同场景多条在投时写 `乘方 <大计划 ID> 改ROI 17.6`。省略前缀时沿用配置的默认计划，未配置时要求唯一在投。单卡和叠投合卡显示场景与计划 ID。升级前缺少绑定的待批卡需要重出。
- **乘方**  支持大计划改 ROI 和追投的新建、修改、启停及结束。控本 ROI 指综合营销 ROI，按成交出价用 `控本 200 出价 30 画面`。试用权限仍由既有配置限制。一键起量默认购买目标，修改和结束只在唯一一条调控中时可省略任务 ID。起量预算每次至少调整 10 元，合改时先改预算再改时长。单独出价用 `heat-bid`，合改预算与出价用 `heat-edit`。乘方搜索仅接入新建。人气起量与搜索新建仍按 CLI 推断警告降为试用。
- **快轨口令**：`帮助` / `体检` / `查数`（`查数 实时`）/ `状态` / `放量 100 1.5 短檐` / `铺底 100 6 画面` / `叠投 100 2,2.5,3 短檐`（最多 6 条）/ `重建 #15` / `控本 100 4.5 短檐` / `起量 200 2` / `改起量 300 3` / `改起量预算 300` / `改起量时长 3` / `结束起量` / `单独出价 #24 30` / `搜索抢首屏 200 4.5` / `结束 #15`（也可用 `关 #15`）/ `暂停 #15` / `开启 #15` / `加预算 #24 200` / `改预算 #24 100` / `改时长 #15 2` / `改出价 #24 30` / `改ROI #24 4.5` / `改ROI 21.5`。
- **审批**：只认整行 `确认 Q1` / `确认 Q1-Q3` / `确认 Q1 Q3` / `拒绝 Q1` / `取消 Q1` / `强关 Q1`；语音、`好的`、`行`、裸 `执行` 一律不执行。
- **止损观察期**：放量首次过线（叠投默认 ¥25、铺底默认 ¥30）且 0 单先观察 `nobid_confirm_sec`（默认 300 秒），仍 0 单才出关停待批卡；期间出单自动清零。同一任务已经有关停单（参谋、快轨、哨兵谁出的都算）：还在等批、或者 10 分钟内刚执行过，哨兵不再出第二张、也不告警；执行过 10 分钟后现读仍在投，只提醒「请到千川核对」，绝不再出单。关停预览说「无需变更」时先现读一次：已结束就不吭声，仍在投才提醒核对。
- **商品目录与看板同步**：若使用选款网站 / 直播手卡或 `qianchuan-dashboard`，保持原有商品目录同步计划任务不变；LiveOps 只读复用看板快照，不改动同步任务。

### 下播合并 GPT、机器人和后台操作

Mac 和 Windows 都使用包含 `src/live-actions.mjs` 的千川 CLI。Windows 更新 LiveOps 和采集器，SSH 登录用户需与运行 LiveOps 的用户一致。先确认该用户在 `C:\webot` 能用 `.venv\Scripts\python.exe -m tools.live_ops.sync_actions --help`，再在 Mac 上为已有的 Windows SSH 目标加载同步任务。Mac 端使用可供后台任务访问的仓库目录和 Python 环境，在仓库根目录操作。

```sh
job="$HOME/Library/LaunchAgents/local.liveops.actions.plist"
python3 -m tools.live_ops.sync_actions --target "$LIVEOPS_SSH_TARGET" --plist > "$job" &&
  plutil -lint "$job" && launchctl bootstrap "gui/$(id -u)" "$job"
```

CLI 对主计划 ROI、预算、开关、直播素材增删、追投、起量、搜索抢首屏和直播加热的执行命令，异步写入用户目录 `.dy/live-ops/北京时间日期/`。Codex 环境中的调用标为 GPT，其他直调保留 CLI 来源。机器人按 Q 单记录。发单无需额外参数，同一次工具调用按标识分组。跨调用同批追加可指定相同的 `DY_LIVE_OPS_BATCH`，可用 `DY_LIVE_OPS_REASON` 传简短中文目的。未提供的目的不推测。

Mac 每 30 秒检查未确认的记录，断线后保留到后续调度。失败查看 `~/Library/Logs/LiveOps同步.log`。核对同一编号在两端各有开始和回执文件，Windows 的接收记录带有 `received`。不将操作日志上传共享看板。仅开始、回执异常和部分成功需要逐目标核对。

下播后按原有 15 分钟规则归档，额外只读一次主计划 ROI 修改日志。仅有快照时保留变动区间。操作人确认和迟到回执通过 Windows 离线复核另存版本，原报告保留。确认本人操作时在以下命令末尾追加 `--manual OBS编号`，可重复指定。

```cmd
.venv\Scripts\python.exe -m tools.live_ops.replay C:\live-ops-workspace --session 场次编号 --review --at 北京时间
```

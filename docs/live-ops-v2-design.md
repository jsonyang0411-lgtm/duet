# LiveOps v2（直播 2）：接入纯 Agent 版 webot 技术设计与实施里程碑

> **适用基线**：`webot-main` 分支 `duet-colleague-main`（`e747b83`，含 `src/agent/` 纯 Agent 体系与 `AGENT_MODE` / `AGENT_SEND` 网关）+ `douyin-engineering`（`72eacd6`，含千川 134 条命令、直播视频候选与净成交 ROI 双口径统计）+ 复用旧版 `origin/feat/live-ops`（`7cf97a9`）已实机验证的执行内核。
> **核心原则**：
> 1. **对同事现有代码 0 行侵入**：不修改 `src/bot.py`、`src/config.py`、`src/router.py`、`src/routing/`、`src/relay/`、`src/prm/`、`src/agent/`、`tools/claude_relay/worker.py` 与根目录 `CLAUDE.md`，后续同步 `colleague/main` 保持零文件冲突。
> 2. **物理隔离，零队头阻塞**：独立常驻进程 `python -X utf8 -m src.live_ops` + 独立 2 人「直播投放专属群」；与达人 `src.agent.watch` 分进程、分窗口并行，内部快轨/审批与慢轨 AI 参谋线程分离。
> 3. **金融级风控 100% 代码化**：模型仅持有只读工具与 `prepare` 提案工具，物理上不存在 `commit` 与 Bash 工具；预算上限、5 倍出价、ROI 降幅/次数、关前重读、幂等账本、写锁与显式审批码全部由确定性代码强制执行。
> 4. **首场实战 10 项优化一次落盘**：完整吸收 2026-12-09 首场真直播实盘跑通后总结的 10 项改进，并合并全平台（千川 + 抖店 + 小红书千帆 + 聚水潭）每小时只读掉线微信提醒。

---

## 一、总体架构与物理隔离

### 1.1 运行拓扑图

```text
Windows 生产机（单一微信主控节点）
│
├── [Chrome-9222] ─── 供达人 Agent / 平台 CLI（聚水潭/抖店/小红书）使用，保持不变
├── [Chrome-9333 / 9224] ─── 供千川直播与看板采集使用（独立端口 + 防休眠 3 参数）
│
├── [进程 1] C:\webot\desktop.py（同事原版，0 改动）
│     ├── WECHAT_BACKEND=wcdb, CLAUDE_RELAY=on, CLAUDE_RELAY_READ_CHATS=*
│     ├── AGENT_MODE=on（GET /relay/events 事件流）
│     └── AGENT_SEND=on（POST /relay/send & /uploads 发送门，60条/h、3s间隔、单条≤1500字）
│
├── [进程 2] python -X utf8 -m src.agent.watch（同事达人 Agent，0 改动）
│     ├── 监听达人私聊/达人群 + 管理员私聊（admin_ref）
│     └── 在 watch.json 中将「直播投放专属群」标为 ignore，永不触碰直播群
│
├── [进程 3 · NEW] python -X utf8 -m src.live_ops（LiveOps v2 唯一常驻进程）
│     ├── 只监听「直播投放专属群」（live_chat_ref），经 src.agent.wechat.Relay + Outbox 收发
│     ├── [主循环 · 毫秒响应] 轮询事件 + 识别快轨口令 & 显式审批码（确认/执行/拒绝/取消/强关 Qxx）
│     │     └── 快轨执行（1–4s，零 LLM）：直接调 qc_engine（doctor / snapshot / prepare / commit）
│     ├── [参谋线程 · 独立串行] 复用 src.agent.llm.Client（Anthropic/OpenAI 协议无关，可热切 Claude API / Kimi / DeepSeek）
│     │     ├── 天然支持微信多模态截图输入（Relay.image -> <workspace>/inbox/）
│     │     └── 仅挂只读工具 + prepare 提案工具（无 Bash、无 commit、无 Claude Code CLI）
│     ├── [哨兵线程 · 30s 巡检] 5 分钟止损观察期 + 叠投¥25/铺底¥30 + 15m 三表 PNG 战报 + 76/77/79 写暂停 + 下播归档
│     └── [全平台体检 · 60m 只读] 千川 / 抖店 / 小红书千帆 / 聚水潭掉线检测（经 POST /relay/send 发管理员私聊）
│
└── [可选共享数据源] C:\eng\qianchuan-dashboard（2 分钟采集快照 JSON）
      └── qc_engine snapshot 非 --fresh 读数优先命中新鲜看板 JSON，避免双倍打千川触发 76 验证码
```

### 1.2 资源与权限隔离矩阵

| 维度 | 达人 Agent（现有） | LiveOps v2（新增） | 隔离机制 |
|---|---|---|---|
| **微信对话窗口** | 管理员私聊 + 达人私聊/群 | 仅「你 + 机器人」2 人直播专属群 | 达人 `watch.py` 将直播群标 `ignore`；图片、确认卡与战报彻底分窗口 |
| **进程与锁** | `~/.claude-relay/agent/watch.lock` | `C:\live-ops-workspace\.locks\live_watch.lock` | 双进程物理隔离，达人对图/写 PPT 永不阻塞直播 3 秒止损 |
| **平台写锁** | `~/.claude-relay/platform/cli.lock` | `C:\live-ops-workspace\.locks\qc_write.lock` | 千川串行写（防 `8063`）与达人业务零互锁；全平台体检读抖店/千帆/聚水潭时复用 `cli.lock` |
| **数据库与状态** | `agent.db` + `watch.json` | `<workspace>/live_ops.db` + `live_watch.json` + `sentinel_state.json` | 审批编号 `Q1..Qn` 与达人 `#5001+` 彻底分离，互不串号 |
| **审批安全红线** | 支持裸单字/引用快捷审批 | **严禁裸单字、严禁模糊词、严禁语音** | 只认整行显式审批码 `确认/执行/拒绝/取消/强关 Qxx`（支持批量范围/列表） |
| **模型配置** | `config.json -> agent.provider` | `config.json -> live_ops.provider`（可选，缺省复用 `agent.provider`） | 改配置即可热切 Claude 官方/中转 API、Kimi 或 DeepSeek，不改代码 |

### 1.3 未来扩展到多人（运营 / Jason 进群）预留位
- 当前 2 人专属群中，除机器人（`who == "me"`）与系统行（`who == ""`）外全部为本人操作，**对 `src/relay/peek.py` 零改动即可安全运行**。
- `src/live_ops/watch.py` 预留审批人校验钩子 `_is_approver(line, config)`：当 `live_ops.require_admin_flag` 为 `false`（默认，2 人专属群）时接受非 `me`/非系统消息；未来若拉运营进群，只需在 `src/relay/peek.py` 补 3 行返回 `"is_admin": sender == admin_wxid` 并将 `require_admin_flag` 设为 `true`，即可硬锁定只有管理员可发 `确认/强关 Qxx`，群内其他人仅可看战报与提需求。

---

## 二、配置文件契约

### 2.1 `~/.claude-relay/config.json` 的顶层 `live_ops` 段

> 说明：`src/agent/settings.py` 仅校验 `config["agent"]` 内部未知键，对顶层 `config["live_ops"]` 不做限制，因此零改动 `settings.py`。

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

字段说明：
- `workspace`（必填）：投放工作区根目录（存 `limits.json`、`handbook.md`、`live_ops.db`、`live_watch.json`、`sentinel_state.json`、`plans/`、`reports/`、`sessions/`、`inbox/`、`.locks/`）。
- `dy_dir`（可选，默认回退 `platforms.dy`）：独立千川 CLI 目录 `C:/eng/douyin-engineering`。
- `chat_name` / `chat_ref`（二选一，推荐填 `chat_name` 或 `--check` 解析出的 `chat_ref`）：直播投放专属群定位标识；若 `chat_name` 匹配到多个群，`--check` 报错拒绝启动并要求改填精确 `chat_ref`。
- `dashboard_snapshot_path`（可选）：`C:/eng/qianchuan-dashboard` 落盘的实时快照 JSON 路径；留空则全走 `qc_engine` 原生缓存与千川直读。
- `dashboard_max_age_sec`（默认 `150`，范围 `15–600`）：看板快照有效期（适配 2 分钟采集周期 + 落盘余量）；超过此秒数自动回退直连千川。
- `advisor_budget_sec`（默认 `120`，范围 `30–1800`）：参谋答一问的总时间预算；超了不再继续查，先把已有分析发出并说明没查完。
- `health_check_minutes`（默认 `60`，`0` 为关闭）：全平台只读掉线体检周期；`health_notify_target` 可选 `"admin"`（发管理员私聊，默认）或 `"live"`（发直播专属群）。
- `provider`（可选，默认 `null`）：留空复用 `config.json` 的 `agent.provider`；填写时结构与 `src/agent/settings.py` 的 `agent.provider` 完全一致（`protocol`: `"anthropic" | "openai"`、`base_url`、`key_file`、`model`、`vision`、`thinking`、`proxy`、`timeout_sec`、`max_tokens`），直接传入 `src.agent.llm.Client`。

### 2.2 `<workspace>/limits.json` Schema 增量（向后兼容旧版）

在 `origin/feat/live-ops:tools/live_ops/limits.example.json` 基础上仅做**向后兼容的可选字段扩展**（旧版生产 `limits.json` 不新增任何字段也能 100% 通过 `schema_problems()`）：

| 字段路径 | 原值 / 原上限 | v2 默认值 / 新范围 | 说明 |
|---|---|---|---|
| `fresh_read.max_age_sec` | 默认 `5` / 上限 `15` | **默认 `15` / 上限 `30`** | 适配 200–300 条追投翻页真实耗时（4–6s），消除误拦 |
| `sentinel.poll_interval_sec` | 默认 `60` | **默认 `30`**（范围 `15–300`） | 压低止损与低预算通知延迟 |
| `sentinel.nobid_confirm_sec` | 无 | **可选，默认 `300`**（范围 `0–1800`） | 放量首次过线 0 单后的二次确认观察期（5 分钟防归因延迟误杀；`0` 为立刻出单） |
| `sentinel.pudi_stop_cost_yuan` | 无 | **可选，默认 `30.0`**（范围 `5–500`） | 任务名含「铺底」的放量止损线；其余放量（含叠投）走 `nobid_stop_cost_yuan`（默认 `25.0`） |
| `runtime.business_day_start_hour` | 无（按自然日 0 点） | **可选，默认 `6`**（范围 `0–12` 整数） | 业务日切换钟点：本场新增预算、每日降 ROI / 改价次数、`#编号` 按业务日算，夜场跨 0 点不清零；0 点到切换钟点之间的写操作前后两个业务日都算（不比按自然日更松）；新业务日编号跳过上一场用过的号，上一场的 `#n` 一律拒绝 |

---

## 三、核心模块接口契约

### 3.1 `tools/live_ops/qc_engine.py`（v2 升级契约）

完整保留旧版 11 个退出码（`0/1/2/40/41/42/43/76/77/79/130`）、7 道硬风控、`qc_write.lock`、`qc_ledger.jsonl` 与全部实机验证过的字段映射（`DeliveryOk`/`LiveRoomOff`/`Disable`、`stats.overall`、`roi2Goal`、`materialId`、`budgetYuan`/`bidYuan` 优先、`已终止`、`deepExternalAction: 576`），在此基础上升级 5 处：

1. **退出码 `41`（`EXIT_FRESH_READ_ABORTED`）精准原因结构化**：
   - `commit` 被关前重读拦截时，stdout JSON 必须显式包含 `abort_reason` 字段，取值限定为：
     - `"new_orders"`：重读发现订单数较预览基线增长（附 `baseline_orders`、`current_orders`）；
     - `"read_too_slow"`：重读耗时超过 `fresh_read.max_age_sec`（附 `elapsed_sec`、`max_age_sec`）；
     - `"status_changed"`：任务状态已非在投/已结束（附 `current_status`）；
     - `"read_failed"`：重读无法取得最新订单数（附 `detail`）。
   - 上层一律按 `abort_reason` 渲染中文提示，严禁再将超时误报为「刚新出单」。

2. **看板热快照优先复用（防 `76` 验证码）**：
   - `snapshot`（非 `--fresh`）检查顺序：① 本地 `cache/snapshot.json`（`snapshot_cache_ttl_sec` 内） → ② 可选 `dashboard_snapshot_path`（通过独立适配器 `_load_dashboard_snapshot(path, max_age_sec)` 校验文件 mtime 与结构完整性，命中时 `from_cache: true`, `cache_source: "dashboard"`） → ③ 直连千川 Chrome 聚合 6 路只读命令。
   - **硬规则**：`prepare`、`commit` 的关前重读以及显式 `--fresh` **永远直连千川 Chrome，绝不使用看板缓存**。

3. **三表 `snapshot` 聚合字段补齐**：
   - 在 `plan` 中补齐主计划自身口径 `basic`（`basic_cost`、`basic_orders`、`basic_gmv`、`basic_net_roi`、`basic_cost_share`），以及较上一轮持久化快照的增量 `deltas`（`overall_cost_delta`、`overall_orders_delta`、`basic_cost_delta`、各分组消耗增量，`prev_snapshot_at`）。
   - 在 `videos` 中补齐每条大计划素材明细：`material_id`、`title`、`cost`、`impressions`、`cpm`、`ctr`、`orders`、`net_roi`。
   - 新增 `heat_groups` 分组视图：按规则将 `heat_tasks` 归类为 `叠投` / `放量·画面` / `铺底` / `控本` / `搜索` 五组；每组保留 `running`（在跑/调控中逐条明细，含短编号 `#N`、任务名、预算、已花、剩余、CTR、到期时间、订单、净 ROI、是否预警）和 `inactive_summary`（已暂停/已结束合并小计：`count`、`cost`、`orders`、`net_roi`）。
   - 止损阈值辅助判定：任务名包含 `"铺底"` 时采用 `pudi_stop_cost_yuan`（默认 30），其余放量采用 `nobid_stop_cost_yuan`（默认 25）。

4. **重建与叠投查询辅助能力**：
   - 新增只读子命令 `qc_engine.py task-spec --ref <#N或任务ID>`（或同等功能函数 `inspect_task_for_rebuild()`）：从最近快照/实时列表定位原追投任务，提取重建所需参数（`task_id`、`short_id`、`name`、`mode`: `"nobid" | "custom_net_roi" | "custom_deal"`、`budget_yuan`、`duration_hours`、`target_roi`、`video_id`、`video_title`、`status`），缺失必填重建字段时返回退出码 `2` 并说明原因。
   - `prepare` 动作列表保持与旧版一致，覆盖 `heat_start`（放量/控本）、`heat_stop`、`heat_switch`、`heat_edit`、`heat_bid`、`plan_roi`、`boost_start`、`boost_edit`、`boost_stop`、`search_boost_*`、`heating_*`。

5. **三表竖屏长图 `tools/live_ops/render_card.py`（v2）**：
   - 保持 1080px 宽手机竖屏 PNG（优先微软雅黑 / 苹方，缺字回退），结构升级为三块：
     - **顶部状态栏 + 6 宫格总览**：大计划名、状态胶囊（投放中/未开播/暂停）、日预算进度条、总消耗/成交/净 ROI/支付 ROI/ROI 目标。
     - **表 1 · 口径拆解表（含本轮增量）**：总达成、主计划自己（含占整体消耗%）、叠投、铺底、控本、一键起量，每行展示消耗（+增量）、成交、净 ROI。
     - **表 2 · 大计划素材明细表**：按消耗降序列出各素材基础消耗、展现、CPM、CTR、成交、净 ROI。
     - **表 3 · 分组追投明细表**：红色预警置顶（金额与 `0单` 放最前不截断），其下按「叠投 / 放量·画面 / 铺底 / 控本 / 搜索」分组——在跑任务逐条列，已暂停/已结束折叠为每组末尾一行小计。

### 3.2 快轨口令与显式审批协议（`src/live_ops/commands.py`）

在直播专属群内**前缀 `投 ` 可省略**（写 `查数` 和 `投 查数` 等价；保留兼容避免旧肌肉记忆出错）。

#### A. 快轨固定口令（1–4 秒，零 LLM）

| 口令 | 示例 | 动作 |
|---|---|---|
| 帮助 | `帮助` / `投` | 返回精简口令清单（无 Markdown 表格） |
| 体检 | `体检` | `qc_engine doctor`，回报端口、账号归属、写主机、在投大计划数 |
| 查数 | `查数` / `查数 实时` | `qc_engine snapshot --png auto`（带「实时」加 `--fresh`），发摘要 + 三表 PNG 战报图 |
| 状态 | `状态` | 查询待审批单 `Qxx`、本场已用新增预算/降 ROI 次数、哨兵观察队列、写暂停状态 |
| 放量 | `放量 100 1.5 短檐` | 单条放量追投 `prepare` → 1 张审批卡 `Q1` |
| **叠投（新增）** | `叠投 100 2,2.5,3 短檐` | 按逗号/顿号/斜杠拆时长列表（上限 6 条），依次 `prepare` → 合成 1 条消息发出 `Q1-Q3` |
| **重建（新增）** | `重建 #15` | 读 `#15` 原参数，依次 `prepare` 生成 `Q1`（关停原任务）+ `Q2`（按原档位新建），合成 1 条消息提示回 `确认 Q1-Q2` 顺序执行 |
| **控本（新增）** | `控本 100 4.5 短檐` | 控成本净 ROI 追投 `prepare`（预算 + 目标净 ROI + 视频 ID/关键词） |
| **起量（新增）** | `起量 200 2` | 一键起量 `boost_start` `prepare`（预算 + 时长 h） |
| 关停 / 暂停 / 开启 | `关 #15` / `暂停 #15` / `开启 #15` | 结束用 `heat_stop`，暂停和开启用 `heat_switch`。任务未提供结束操作时不出卡，预览明确可暂停才提示暂停口令，需单独申请审批。 |
| 加/改预算 | `加预算 #24 200` / `改预算 #24 100` | 对应 `heat_edit` `prepare` |
| 改大计划 ROI | `改ROI 21.5` | 对应 `plan_roi` `prepare` |

#### B. 显式审批码（纯代码拦截，绝不进模型）
- 合法格式（整行精确匹配，允许全角数字与句末句号）：
  - `确认 Q1` / `执行 Q1` / `拒绝 Q1` / `取消 Q1` / `强关 Q1`
  - 批量范围：`确认 Q1-Q6`（支持 `-`、`~`、`到`、`至`，单次上限 20 张，逆序或超限整条拒绝）
  - 批量列表：`确认 Q1 Q3 Q5`（支持空格、逗号、顿号及范围混写）
- **硬拦截红线**：
  - 语音消息（`kind == "voice"`）发任何内容均**不能审批**（若文本含审批词或语音直接拒并提示打字发送）；
  - 模糊词（`好的`、`行`、`ok`，以及不带编号的 `同意`、`执行`）**永远不触发审批**；`同意 / 批准 / 通过` 带 Q 编号时等同 `确认`；
  - 批量确认按编号顺序**串行**调用 `qc_engine commit`（`重建` 的 `Q1` 关停若失败或被 `41` 拦截，自动中止后续同组新建或按状态逐行回报），结果合成 **1 条微信回执**（节省每小时 60 条发送配额）。

### 3.3 AI 参谋（`src/live_ops/advisor.py`）

完全复用 `src.agent.llm.Client` 与 `src.agent.base.Registry`（不依赖 Claude Code CLI）：
- **会话与上下文**：按天/场次维护会话历史（闲置 4 小时或新场自动刷新），系统提示词加载 `src/live_ops/playbook.md`（含「叠投 / 铺底 / 控本 / 重建」术语词典、任务命名规范、手机微信排版铁律：**禁用 Markdown 表格、标题和加粗，改用 `① ② ③` 与 `·`**）+ `<workspace>/handbook.md`（若存在）。
- **多模态微信传图**：直播专属群发来的图片经 `Relay.image` 落盘到 `<workspace>/inbox/<日期>/`，同一人连发「2条放量，150-1.5 200-2小时」和截图时，优先合并同批图文再发回执。后续 3 秒合并窗口扣除发送回执的阻塞时间，整组最多等待 9 秒。按可区分的标题片段核对计划内唯一视频，再交给叠投工具出待批卡（支持「先甩 2 张图 + 下一条文字」10 分钟内暂存带走，与旧版体验一致）。
- **工具白名单（仅 9 个工具，物理无写执行权）**：
  - 只读（`READ`/`LOCAL`）：`live_doctor`、`live_snapshot`、`live_dashboard_trend`（读看板/历史快照趋势）、`live_videos`、`live_ledger`、`live_read_note`（限读 `<workspace>/handbook.md` 与 `sessions/*.md`）、`live_write_note`（限写 `<workspace>/sessions/*.md` 复盘/计划笔记）。
  - 提案（`WRITE`，只调 `prepare`，永不调 `commit`）：`live_prepare_action`（单条动作）、`live_prepare_stack`（一键叠投多条）、`live_prepare_rebuild`（一键重建两步）。每次成功提案自动登记进 `live_ops.db`，最终回复末尾由**代码**拼接真实待批卡（模型无法伪造 `Qxx`）。
- **错误透明透出**：捕获 `ModelError` 或子进程异常时，将脱敏且截断至 120 字以内的真实错误摘要（如认证失败/超时/429/退出码）直接回群。

### 3.4 主动哨兵与全平台掉线体检（`src/live_ops/sentinel.py` & `health_watch.py`）

1. **直播哨兵（内嵌于 `src.live_ops` 后台定时循环，同时保留单次运行入口供测试）**：
   - **开播前体检**：每天 `pre_live_check_time`（默认 `09:30`）跑一次 `qc_engine doctor`，异常才告警。
   - **30 秒止损与余额巡检**：
     - 放量止损（**5 分钟二次确认观察期**）：消耗 ≥ 阈值（任务名含「铺底」用 `pudi_stop_cost_yuan` 默认 ¥30，其余用 `nobid_stop_cost_yuan` 默认 ¥25）且 `orders == 0` 时，首次仅在 `sentinel_state.json` 的 `nobid_watch[task_id]` 记录首次过线时间戳；满 `nobid_confirm_sec`（默认 300s）复查仍 0 单且仍在投，再调 `qc_engine prepare heat_stop` 登记进 `live_ops.db` 并推送待批卡 `Qxx`；期间出单或任务结束立即清除观察记录；同一任务 `alert_cooldown_min`（默认 15m）内不重复推。
     - 控成本低预算提醒：**仅扫描状态为 `调控中` 的任务，跳过 `已暂停` 与已结束**；剩余预算 < 20% 推送提醒（带冷却）。
   - **15 分钟三表战报推送**：大计划 `delivery-ok` 时每 `report_interval_min` 分钟推 1 条「摘要 + 三表 PNG 长图」（合并单次 `Outbox.add(text, [png])`）。
   - **76 / 77 / 79 风控熔断**：立即写 `<workspace>/.locks/write_pause.json` 阻断 `commit`，5 分钟后复查，恢复即撤标记并通知。
   - **下播归档**：转 `live-room-off` 满 15 分钟，写入 `<workspace>/sessions/<日期>-summary.md` 并推终版战报图。

2. **全平台只读掉线体检（`src/live_ops/health_watch.py`）**：
   - 每 `health_check_minutes`（默认 60 分钟）执行一次极轻只读探测，覆盖 4 个平台：
     - **千川**（`qc_engine doctor`，复用 9333/9224 Chrome）；
     - **抖店 / 小红书千帆 / 聚水潭**（按 `config.json -> platforms` 已配置项，通过 `src/prm/platforms.py` 只读探测 1 行数据，探测时获取 `~/.claude-relay/platform/cli.lock` 避免与达人 Agent 撞锁，锁忙则跳过本轮不误报）。
   - 仅在状态转换（正常 → 掉线/验证码/账号错/Chrome 断连）及每 4 小时未恢复时发送微信提醒（夜间 23:00–08:00 静默），恢复时发一句「已恢复」，绝不刷屏。

---

## 四、分阶段实施里程碑（M1 / M2 / M3）

> 所有开发均在基于 `duet-colleague-main`（`e747b83`）的新分支 `feat/live-ops-v2` 上进行；每个里程碑完成后执行对应离线 pytest 全绿并本地 commit（不 push，不执行真实 `--execute`）。

### M1：确定性执行内核 `qc_engine.py` v2 + 三表竖屏战报 `render_card.py` v2
- **目标范围**：
  - 从 `origin/feat/live-ops` 迁入并升级：`tools/live_ops/qc_engine.py`、`tools/live_ops/render_card.py`、`tools/live_ops/limits.example.json`、`tools/live_ops/handbook.example.md`、`tools/live_ops/start-qianchuan-chrome.cmd`、`tests/test_live_ops_engine.py`。
  - 完成 5 项引擎与渲染升级：`fresh_read` 放宽 15/30s 与 `41` `abort_reason` 区分、`pudi_stop_cost_yuan`（¥30）/ `nobid_confirm_sec`（300s）/ `poll_interval_sec`（30s）向后兼容 Schema、看板热快照只读适配器 `_load_dashboard_snapshot`、三表 `snapshot` 口径/增量/素材/分组数据 + `render_card.py` 三表竖屏长图、`task-spec` 重建参数读取、以及 `handbook.example.md` 术语词典（叠投/铺底/控本/重建，不写死业务阈值）。
- **约束红线**：零修改同事任何现有文件；旧版 `limits.json` 向后兼容；不引入额外第三方依赖（仅标准库 + 现有 Pillow）。
- **验收标准**：
  - `.venv/bin/python -m pytest tests/test_live_ops_engine.py -v` 全绿（含旧版 129+ 项及本次新增的 41 原因区分、铺底/叠投阈值、看板缓存命中与过期回退、三表数据与 PNG 渲染、`task-spec` 重建提取、旧版 `limits.json` 兼容断言）。
  - `git diff --name-only duet-colleague-main` 仅包含 `docs/`、`tools/live_ops/`、`tests/test_live_ops_engine.py`。

### M2：独立直播守护门 `src/live_ops/`（零侵入微信收发 + 快慢分离 + AI 参谋）
- **目标范围**：
  - 新建独立包 `src/live_ops/`：
    - `__init__.py`、`__main__.py`（支持 `--check`、`--config`）
    - `settings.py`（解析 `config.json` 顶层 `live_ops` 段、可选独立 `provider`、直播群定位与达人 `watch.json` `ignore` 冲突校验）
    - `store.py`（`<workspace>/live_ops.db` 审批卡/操作账本与 `live_watch.json` 状态）
    - `commands.py`（免前缀/兼容 `投 ` 前缀的全量快轨口令：体检/查数/状态/帮助/放量/叠投/重建/控本/起量/关/暂停/开启/加预算/改预算/改ROI + 显式单条/批量审批码与强关，硬拒语音与模糊词）
    - `advisor.py` + `playbook.md`（复用 `src.agent.llm.Client` 与 `Registry`，纯只读 + `prepare` 提案工具、微信多模态截图输入、报错脱敏透出、无 Markdown 表格排版）
    - `watch.py`（复用 `src.agent.wechat.Relay`、`Outbox`、`Ages`、`TryLock`；主循环快轨/审批 1–4s 直通 + 单后台线程串行跑 AI 参谋互不阻塞；>1500 字自动分段；预留 `require_admin_flag` 多人扩展位）
  - 新建完整离线测试：`tests/test_live_ops_v2_watch.py`。
- **约束红线**：**对同事 `src/bot.py`、`src/relay/`、`src/agent/`、`src/prm/`、`tools/claude_relay/` 0 行改动**；严禁模型持有 `commit` 或 Bash 权限；`live_watch.json` 与日志脱敏不落敏感值。
- **验收标准**：
  - `.venv/bin/python -m pytest tests/test_live_ops_engine.py tests/test_live_ops_v2_watch.py -v` 全绿（覆盖全部快轨口令、叠投/重建、批量确认/强关、退出码 41 精准文案、禁语音/禁裸单字、快轨不被慢轨阻塞的并发测试、AI 参谋看图/提案/报错透出、Outbox 分段与重试、`--check` 冲突提醒）。
  - 确认同事 `src/agent/` 相关回归测试不受影响（`.venv/bin/python -m pytest tests/test_agent_watch_cards.py` 等通过），且 `git diff --name-only duet-colleague-main` 无任何同事文件被修改。

### M3：主动哨兵（5 分钟观察期 + 30 秒巡检）+ 全平台登录体检 + Windows 拎包上线包
- **目标范围**：
  - 新建 `src/live_ops/sentinel.py`（嵌入 `watch.py` 后台调度 + 支持 `--once` 单轮测试）：5 分钟放量观察期、叠投 ¥25 / 铺底 ¥30、30 秒巡检、控成本低预算跳过 `已暂停`、15 分钟三表 PNG 战报、76/77/79 写暂停与恢复、下播 15 分钟归档，全部走 `Outbox` 经 `POST /relay/send`。
  - 新建 `src/live_ops/health_watch.py`：每小时只读探测千川/抖店/小红书千帆/聚水潭（复用 `cli.lock` 防撞锁），掉线/验证码发微信告警、恢复发一句恢复、23:00–08:00 静默。
  - 新建 Windows 上线脚本与清单：`tools/live_ops/start-live-ops.cmd`（CRLF，一键起 `python -X utf8 -m src.live_ops`）、`tools/live_ops/DEPLOY-WINDOWS-V2.md`（5 步拎包上线 + 零真钱 4 步微信演练）。
  - 新建完整离线测试：`tests/test_live_ops_v2_sentinel.py`。
- **约束红线**：零修改同事任何现有文件；`start-live-ops.cmd` 使用 CRLF 换行；不写入任何真实账号/密钥/wxid。
- **验收标准**：
  - `.venv/bin/python -m pytest tests/test_live_ops_engine.py tests/test_live_ops_v2_watch.py tests/test_live_ops_v2_sentinel.py -v` 全绿。
  - 校验 `tools/live_ops/limits.example.json` 替换占位符后 `qc_engine.schema_problems()` 返回 `[]`，`start-live-ops.cmd` 与 `start-qianchuan-chrome.cmd` 均为 CRLF。

---

## 五、Windows 上线切换步骤摘要（供 M3 完成后执行）

1. 在 `C:\webot` 拉取 `feat/live-ops-v2`（或合并后的发布分支），确认 `C:\eng\douyin-engineering`（`@ 72eacd6`）和 `C:\live-ops-workspace\limits.json` 就位。
2. 在微信建一个仅「你 + 机器人」的专属群（例如「直播投放专群」），并在管理员私聊给达人助手发一句「忽略『直播投放专群』」，确保达人 `watch.py` 永不干预该群。
3. 在 `~/.claude-relay/config.json` 的 `live_ops` 段补上 `chat_name`（及可选 `dashboard_snapshot_path`、`provider`）。
4. 运行 `python -X utf8 -m src.live_ops --check` 确认全部绿灯（机器人 3 项特性 + 直播群唯一解析 + 达人已忽略该群 + 千川体检 + 模型密钥可读）。
5. 启动 `tools\live_ops\start-live-ops.cmd`（并可配开机计划任务 `WB-Webot-LiveOps`），在直播专属群做零真钱 4 步演练：`体检` → `查数` → `改ROI 21.5` 并回 `拒绝 Q1` → 甩一张截图让参谋只读分析不出单。

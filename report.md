# webot 调度层改造：代码审查与改造方案报告

> **审查基线**：`/Users/doupi1/Downloads/webot-main` 分支 `merge-platforms`，已拉取至 `origin/merge-platforms = 5c56459`（已合入 `colleague/main = cfa50be`，`origin` 与 `colleague` 远端均无更高新提交）。
> **对照方案**：`/Users/doupi1/Desktop/webot调度层改造-给审查Agent的说明.md`（84 行）、`/Users/doupi1/Desktop/webot近期badcase.md`（46 行）。
> **只读边界声明**：本报告为纯代码审查与改造方案输出，未改动调度层业务源码、未运行任何带 `--execute` 的写操作、未登录或调用真实平台，也未打印 token、密钥、达人手机号或详细地址。
> **本地环境附注**：当前工作区额外保留了 2 处 Mac 生产本地补丁（不入仓库，供本地联调与跑测）：① `src/prm/platforms.py:6737` `INVITE_MATCH_SEC = 20`（及配套 `tests/test_prm_buyin_worker.py` 窗口适配，30/30 用例通过）；② `tools/claude_relay/worker.py:5316-5329,5354` `JST_LEDGER_CONVERTER` / `_refresh_jst_ledger()`。后续合入或切回 Windows 部署时注意保留/隔离。

---

## 零、一句话结论与规模核验

当前仓库（`5c56459`）经过过去三周高频补丁演进，底层**平台写操作安全底座已经非常扎实**（`src/prm/platforms.py` 8 大动作两阶段 `preview/execute` + `tools/assistant/assist.py` 指纹锁与查重 + 15 条生产 Bad Case 守卫），但**上层调度与审批呈网状膨胀**：
- 一条达人消息在 `PrmService._take()` 中同时喂给「回复起草」「做事 `PRM_TASKS`」「找号 `PRM_ACCOUNT_FIND`」等多条通道，再靠 32 步 `PrmService.tick()` 轮询接力；
- 管理员私聊要穿越 `ROUTE_STEPS` 8 步链路、在 `wechat_review`（入库前）与 `AdminCommandHandler._command()`（9 组串联解析器）之间靠关键词前缀互相避让。

因此，**完全具备条件按桌面方案方向进行渐进改造，且绝对不能推倒重来**：
- **核心策略**：**先收口管理员审批面（「执行 / 改 / 不办」）→ 再建「达人统一案卷 + 单模型调度入口（`shadow` 先行）」→ 再把现有能力按风险从低到高逐个工具化（`sample_order` 放最后）**；所有 15 条边界守卫全部保留在工具内部与发送门禁中强执行。

| 实测维度 | 桌面说明文档提及 | 当前本地拉取后实测（`5c56459` + Mac 补丁） |
|---|---:|---|
| `src/prm/*.py` 模块与行数 | 37 个模块 / 约 5.2 万行 | **37** 个模块 / **52,013** 行 |
| `PRM_*` 标识符 | 111 个 | **111** 个（跨 `src/`、`tools/`、`.env.example`、`ui/`） |
| 配置模型与面板 | — | `src/config.py` `BotConfig` **151** 个字段；`src/web/advanced_config.py` 5 组共 **95** 个配置项 |
| SQLite 数据表 | — | 共 **39** 张表（`DB_PATH` 11 + `PRM_DB` 21 + `CLAUDE_RELAY_DB` 7） |
| Worker `meta.op` 分派 | 23 种 | `do_prm_job` **12** 个显式 `meta.op` + `site_order` 字典分支 + **5** 种子路径空 `op` + `kind="admin"`（另含 `platforms.ACTIONS` 8 动作、`WORDS_OPS` 10 子操作、`tasks.KINDS` 8 种） |
| `PrmService.tick()` | — | **32** 个独立 sweep/send 调用（`src/prm/service.py:11786-11840`） |

---

## 一、现状地图（入口、定时循环与调用关系）

### 1.1 全部消息与事件入口清单

| 入口层 | 文件与符号 | 触发机制与分发去向 |
|---|---|---|
| **Windows 微信收发** | `src/wechat/wcdb_backend.py`<br>`src/wechat/burst.py` (`MessageBurstBuffer`) | `_poll_cycle` -> `_poll_group` -> `_standardize` -> `burst.push` / `flush_due`（气泡合并写 `_burst_count`）-> `_dispatch_message` 经 4 线程 `ThreadPoolExecutor` 调 `router.handle`。钩子回流 PRM：`set_private_filter`、`set_own_message_hook`、`set_sent_hook`、`set_read_back_hook`、`set_unconfirmed_hook(UnshownTeller.tell)`（`SEND_CONFIRM`）。 |
| **Mac 边缘微信收发** | `src/wechat/edge_backend.py` (L341, L492, L504)<br>`src/bot.py:773-805` (`_wire_edge_prm`) | 拉取 `/edge/events`：内部按 `P.CREATOR_MESSAGE` (L492) -> `router.handle`、`P.OWN_MESSAGE` -> `prm.on_own_message`、`P.SEND_FAILED` -> `prm.on_send_failed`、`P.FRIEND_ADDED` (L504) -> `prm.edge_new_friend` 分发；`chat_notice` (`src/edge/protocol.py:24`) 由 `Bot._wire_edge_prm` 经 `add_event_hook` (L341) 绑定至 `prm.on_chat_notice`。 |
| **微信健康/好友/在线** | `src/bot.py:166` (`HealthMonitor._run`)<br>`src/wechat/new_friends.py`<br>`src/wechat/presence.py`<br>`src/wechat/friend_manager.py` | `HealthMonitor` 每 30s 推实时计数/300s 写 `data/bot_status.json`；`NewFriendService` 扫描新好友触发 `prm.new_friend_found` / `adds.on_new_friend`；`WechatPresence` 掉线恢复触发 `catch_up_after_gap`；`AutoFriendService` 自动通过好友申请。 |
| **统一路由 8 步链路** | `src/routing/steps.py:201-223` (`ROUTE_STEPS`, `run_route`) | 任一步返回 `Stop` 即终止：<br>1. `self_message`（跳过自身）<br>2. `edge`（`PRM_EDGE=on`，转 Mac 队列，不落库）<br>3. `wechat_review`（`PRM_WECHAT_REVIEW=on`，**入库前**拦截 `#N 草稿` 与引用「任务 T」回复；若气泡含 `rest` 则替换 `content` 继续向下）<br>4. `persist`（`MessageStore.insert_message` 写 `messages`）<br>5. `claude_relay`（`CLAUDE_RELAY=on`，处理 `cc ...` 与 `同意/拒绝`）<br>6. `prm`（`PRM_COPILOT=on`，调 `PrmService.handle`，静默接管达人私聊/已接管群/三方群）<br>7. `admin_command`（`src/admin.py:196` `AdminCommandHandler._command` 串联 9 组命令）<br>8. `silence`（兜底静默） |
| **PRM 消息接收入口** | `src/prm/service.py:4020` (`PrmService.handle`)<br>`src/prm/service.py:5121` (`_take`)<br>`src/prm/service.py:5299` (`_submit`) | **群消息 (`_group_message`)**：三方群只读记录；`boss_groups` 接管群识别老板 `@我们`/转发记录，同步喂给 `boss_at_tell.heard`、`owed_tell`、`tasks.heard`。<br>**私聊 (`_take`)**：同时喂给 `card_waybill`、`recent_chat`、`account_find.heard`、`takeover_tell.heard`、`tasks.heard`（**接管期也认事**）、`picture_text`、`record_files`、`premise`，未接管时再进 `_submit` 排起草任务。 |
| **PRM 定时主循环** | `src/prm/service.py:11786-11840` (`PrmService.tick`) | `prm-sender` 后台线程按 `SEND_TICK_SEC` 驱动 **32 个**独立调用：先催 `send_boss_ask_acks` / `register_found` / `sweep_card_waits`，再扫 4 个告警（`alerts`/`takeover_tell`/`boss_at_tell`/`owed_tell`），再跑 `account_find`/`tasks`/`boss_dm`/`friend_add_wechat`/`friend_adds.auto_sweep`/`boss_groups`，再跑核心发信（`sweep_executing`/`send_due_openings`/`send_approved`/`wechat_review.sweep`/`send_holding_replies`），最后跑链条与同步（`sweep_owed_steps`/`link_cmd.sweep`/`sweep_deliveries`/`sweep_sample_status`/`sweep_signed_hellos`/`followup_daily.sweep`/`sweep_buyin`/`sample_site.sweep`/`sweep_tiers`/`alerts.sweep_login`/`purge_due`）。 |
| **Worker 任务分发与结果回传** | `tools/claude_relay/worker.py:4074` (`do_prm_job`)<br>`src/prm/service.py:6460` (`on_result`) | Worker 长轮询 `GET /relay/next?wait=25`，按 `meta.op` / `meta` 跑对应函数；结果经 `POST /relay/jobs/<id>/result` 触发 `PrmService.on_result`（注册于 `relay.register_kind(PRM, ...)`）写库/起草。 |
| **Web 控制台 & Edge Sync** | `src/web/server.py` (11 个 `/api/prm*` 路由)<br>`src/influencer/prm_bridge.py` (`PartyListSync`) | `GET /api/prm`（`snapshot` L1512/11745）、`POST /api/prm/packets`（含 `version` 乐观锁）、`/api/prm/deals` 等；`PartyListSync` 同步 `influencer_contacts` 与 `parties` 及达人档位。 |

### 1.2 现状调用关系 vs 目标调度层架构图

```text
【现状架构：多流水线网状竞争（5c56459）】
微信消息 (WcdbBackend / EdgeBackend)
  └─▶ MessageRouter.run_route (ROUTE_STEPS 8 步顺序截胡)
        ├─[3] wechat_review (入库前截胡：#N 草稿 / 引用任务 T / 裸 1或2)
        ├─[5] claude_relay (cc ... / 同意 / 拒绝)
        ├─[6] prm ──▶ PrmService.handle()
        │       ├─ 私聊 _take() ──▶ 同时喂给: account_find.heard + tasks.heard + _submit(起草)
        │       └─ 群 _group_message() ──▶ 同时喂给: boss_at_tell + owed_tell + tasks.heard + boss_groups
        └─[7] admin_command ──▶ AdminCommandHandler._command() (9 组口令串联避让)

后台定时 PrmService.tick() (32 步轮询) ──▶ 各自入队 relay_jobs ──▶ Worker (do_prm_job 12+5+1 种分派)
  └─▶ 回传 PrmService.on_result() ──▶ 分散写入 action_packets / tasks / prm_meta / creator_links

====================================================================================

【目标架构：达人统一案卷 + 单模型规划 + prepare/execute 工具层】
微信消息 / 定时事件（发货、分包、签收、到期、选款单）
  │
  ▼ ① 聚合更新「达人统一案卷（Dossier）」
      （资料、平台号、合作单、在途物流/对图、历史动作、唯一 open 待办计划）
  │
  ▼ ② 调度层（tools/claude_relay/planner.py，meta.op = "plan"）
      单模型读「新消息 + 案卷」，仅输出结构化计划（不执行任何写操作）：
      { reply: "...", actions: [{tool: "sample_order", args: {...}}], ask_admin: "..." }
  │
  ▼ ③ 工具层（9 个核心工具，统一 prepare / execute 契约）
      prepare(案卷, 参数) ──▶ 预览 + 缺口清单（内部执行对图门/7天查重/佣金25%/编号校验）
      execute(预览 id)    ──▶ 真实写操作（_cli_lock + 幂等账本 claim + 读回核验）
  │
  ▼ ④ 统一审批（每位达人同一时间只有 1 份「待办计划」）
      微信通知 / Web 控制台统一视图，管理员仅回：执行 / 改 + 内容 / 不办
  │
  ▼ ⑤ 执行成功后回填占位符并发送，结果写回案卷；后续物流/签收事件回到 ①
```

### 1.3 Windows / Mac (`edge`) 运行分叉边界

目前仓库中有 **16 个模块**显式判断 `wechat_backend != "edge"`（在 Mac `edge` 端关闭）：
- `src/prm/tasks.py:391`、`src/prm/account_find.py:134`、`src/prm/followup_daily.py:252`、`src/prm/wechat_review.py:743`、`src/prm/admin_commands.py:379`、`src/prm/boss_dm.py:166`、`src/prm/boss_at_tell.py:149`、`src/prm/owed_tell.py:135`、`src/prm/takeover_tell.py:88`、`src/prm/page_alerts.py:137`、`src/prm/card_waybill.py:98`、`src/prm/boss_groups.py:771,777`、`src/prm/friend_adds.py:339,348`、`src/prm/group_link.py:115`、`src/relay/peek.py:95`、`src/relay/service.py:242`。
- **改造约束**：新调度层灰度初期（`PRM_SCHEDULER_MODE=on`）应首先在 **Windows 主控端（非 `edge`）** 启用，保持 Mac 端仅作 Worker 执行节点或与现有 `EdgeBackend` 兼容，避免审批链路在 `edge` 端悬空。

### 1.4 Worker `do_prm_job` 全量任务分发清单（`tools/claude_relay/worker.py:4074`）

| # | `meta.op` / 分派条件 | 常量与来源 | Worker 处理函数（及最新行号） | Bot 回调 (`service.py:6460`) | 模型 |
|---:|---|---|---|---|---|
| 1 | `"sample_status"` | `SAMPLE_OP` (`service.py:280`) | `do_sample_status_job` (L4954) | `_on_sample_status` | ❌ (`jst`) |
| 2 | `"buyin_inbox"` | `BUYIN_OP` (`service.py:348`) | `do_buyin_inbox_job` (L5332, `MEMORY_ONLY_OPS`) | `_on_buyin_inbox` | ❌ (`dy`) |
| 3 | `"site_pull"` | `PULL_OP` (`sample_site.py:61`) | `do_site_pull_job` (L5387, `MEMORY_ONLY_OPS`) | `sample_site.on_pull` | ❌ |
| 4 | `"tier_lookup"` | `LOOKUP_OP` (`platforms.py:6391`) | `do_tier_lookup_job` (L4990) | `sample_site.on_lookup` | ❌ (`jst`) |
| 5 | `"account_find"` | `OP` (`account_find.py:69`) / `FIND_OP` (`platforms.py:6498`) | `do_account_find_job` (L5033) | `account_find.on_result` | ❌ (`jst`) |
| 6 | `"login_check"` | `LOGIN_OP` (`page_alerts.py:78`, `platforms.py:7223`) | `do_login_check_job` (L5289) | `alerts.on_login` | ❌ (`dy`/`xhs`) |
| 7 | `"task_spot"` | `SPOT_OP` (`tasks.py:125`, `task_stage.py:63`) | `do_task_spot_job` (L5098) | `tasks.on_result` | ✅ (DeepSeek) |
| 8 | `"task_prepare"` | `PREPARE_OP` (`tasks.py:125`, `task_stage.py:64`) | `do_task_prepare_job` (L5121) | `tasks.on_result` | ✅ (DeepSeek + `jst` preview) |
| 9 | `"task_words"` | `WORDS_OP` (`task_words.py:67`, `task_stage.py:1989`) | `do_task_words_job` (L5251) | `tasks.on_result` | ✅ (DeepSeek) |
| 10 | `"purge"` | 字面量 (`service.py:12491`, `worker.py:4108`) | `purge_case_file` (L3987) | 记录 `purge_case` | ❌ |
| 11 | `"platform_preview"` | `PLATFORM_OPS` (`service.py:198`) | `do_platform_job` (L4883) | `_on_platform_job` | ❌ |
| 12 | `"platform_execute"` | `PLATFORM_OPS` (`service.py:198`) | `do_platform_job` (L4883, 唯一 `--execute`) | `_on_platform_job` | ❌ |
| 13 | `isinstance(meta.get("site_order"), dict)` | `ORDER_OP="site_order"` (`sample_site.py:62`) | `do_site_order_job` (L5424) | `sample_site.on_order` | ❌ |
| 14 | 缺省空 `op`（4 种子路径） | `worker.py:4112-4165` | ① `meta.site_link`: `do_site_link_job` (L5408)<br>② `channel=="buyin"` / ③ `meta.boss_dm` / ④ `handcards` & 普通起草: `run_claude` / `provider_settings` | `on_result` -> `action_packets` / `_boss_dm_result` | ① ❌<br>②–④ ✅ |
| 额外 | `kind == "admin"` | `ADMIN` (`relay/service.py`) | `do_job` -> `run_claude` | 管理员微信转发 | ✅ |

---

## 二、流水线清单与 SQLite 存储全景

### 2.1 全量 16 条业务与调度子流水线

| # | 流水线（核心模块） | 触发条件 | 状态存储（表 / 字段） | 管理员通知与口令 | 关键开关 |
|---:|---|---|---|---|---|
| 1 | **回复草稿与平台链条**<br>(`src/prm/service.py`) | `_take`、签收 `sweep_deliveries`、物流/百应同步、开场白/托底定时 | `parties`, `deals`, `action_packets`, `sample_orders`, `hand_samples`, `shipments`, `send_gates`, `deal_events`, `buyin_threads` | 控制台或进 `wechat_review`；回填 `{链接}/{口令}` | `PRM_COPILOT`, `PRM_OPENING_AUTO_MIN`, `PRM_HOLDING_MIN`, `PRM_BUYIN_SYNC_MIN`, `PRM_SAMPLE_SYNC_MIN`, `PRM_COMMISSION_AFTER` |
| 2 | **微信里审批草稿**<br>(`src/prm/wechat_review.py`) | `wechat_review.sweep()` + `ROUTE_STEPS[3]` 入库前截胡 | `wechat_reviews`, `prm_meta["wechat_review_on_at"]` | `#N 草稿`；`1/发/好的/2/不发/改/执行/对过图 [1 2|全部]`、`发 N/不发 N/执行 N/改 N`、`执行了吗`、引用任务透传 | `PRM_WECHAT_REVIEW` |
| 3 | **合作单微信指令**<br>(`src/prm/admin_commands.py`) | `AdminCommandHandler._command` -> `DealCommands` | 直接写 `deals`/`action_packets`；内存 `_asked`/`_undo` | `做手卡/补发货盘/选款链接/写开场白/建链接/签收/备注[清空|撤销]/接管/副驾驶/恢复副驾驶/合作单/不用提醒/选 N/指令` | `PRM_WECHAT_COMMANDS` |
| 4 | **「建链接」流水线**<br>(`src/prm/link_cmd.py`) | `DealCommands` (`建链接`) + `link_cmd.sweep()` | `prm_meta["link_runs"]`, `prm_meta["link_run:{deal_id}"]` | `action_packets` -> 走 `wechat_review` 回 `执行` | `PRM_WECHAT_COMMANDS` |
| 5 | **「做事」寄样准备**<br>(`src/prm/tasks.py`) | `Tasks.heard` + `Tasks.sweep()` (`SPOT_OP`/`PREPARE_OP`) + `Tasks.drafted` | `tasks`, `prm_meta["tasks"]`, `prm_meta["tasks_pics"]`, `photo_confirmations` | `任务 T ...` 问题/预览（含 `shadow`）；`任务 T <N|平台 号|线下|不办|好了|执行|去掉|加|图号 a/编码|快递>` 及引用裸回 | `PRM_TASKS` (`off/shadow/on`), `PRM_DRAFT_CONTEXT` |
| 6 | **大白话改任务**<br>(`src/prm/task_words.py`) | 引用任务/草稿或 `任务 T <大白话>` -> `WORDS_OP` | `prm_meta["task_words"]`, `prm_meta["task_words_told"]` | `任务 T 我理解为：...`；引用回 `确认 [1 3]` / `不对` | `PRM_TASK_WORDS` |
| 7 | **找平台号**<br>(`src/prm/account_find.py`) | `account_find.heard` + `account_find.sweep()` (`account_find`) | `prm_meta["account_find"]`, `creator_links` | 候选编号提问；`是这个号 <N...>` / `不是这个号 <N...>` | `PRM_ACCOUNT_FIND` |
| 8 | **每日到样跟进**<br>(`src/prm/followup_daily.py`) | `followup_daily.sweep()` 到点触发 | `prm_meta["followup_daily"]` | 早间编号名单；`跟进` / `跟进 <N...>` / `跟进 <N> 改 <话术>` / `跟进 <N...> 不用`（支持引用） | `PRM_FOLLOWUP_DAILY`, `PRM_FOLLOWUP_DAILY_AT` |
| 9 | **分包发货 & 签收问候**<br>(`src/prm/parcels.py`, `signed_hellos`) | `_on_sample_status` + `sweep_signed_hellos()` | `hand_samples.parcels`, `signed_hellos` | 生成单包发货通知/签收问候 `action_packets` | `PRM_SHIP_EACH_PACKAGE`, `PRM_SIGNED_HELLO` |
| 10 | **老板群 / 接群 / 三方群**<br>(`boss_groups.py`, `group_link.py`, `three_party.py`) | `boss_groups.sweep()` + `GroupLinks` + 控制台拉三方群 | `boss_groups`, `deals.three_party`, `deals.last_by_chat` | `接群 [N|群名]` / `不接群` / `确认接群` / `是 N` / `不接` | `PRM_BOSS_GROUPS`, `PRM_GROUP_WITH`, `PRM_GROUP_OURS`, `PRM_GROUPS_WECHAT_PICK`, `PRM_GROUP_KEEP_COPILOT` |
| 11 | **百应加微信与确认**<br>(`friend_adds.py`, `friend_add_wechat.py`) | `offer_from_buyin` + `on_new_friend` + `auto_sweep` + `friend_add_wechat.sweep()` | `friend_adds`, `friend_add_attempts`, `creator_links` | `待加达人/加达人 N/不加达人 N/是她 N/不是她 N` | `PRM_FRIEND_ADD`, `PRM_FRIEND_ADD_WECHAT`, `PRM_FRIEND_ADD_AUTO` |
| 12 | **选款网站与档位**<br>(`src/prm/sample_site.py`) | `sample_site.sweep()` + `sweep_tiers()` | `site_orders`, `creator_tiers`, `prm_meta` | 网站提交自动出 `site_order` 预览卡片 | `PRM_SAMPLE_SITE_MIN`, `PRM_SAMPLE_SITE_AUTO`, `PRM_SAMPLE_SITE_TIERS` |
| 13 | **老板私聊与前提**<br>(`boss_dm.py`, `premise.py`) | `boss_dm.sweep()` 只读轮询老板私聊 | `prm_meta["boss_dm"]`, `deals.premise` | 回执 `PRM_BOSS_DM_ACK` + `_boss_dm_submit` | `PRM_BOSS_DM`, `PRM_BOSS_DM_ACK`, `PRM_BOSS_PREMISE` |
| 14 | **4 个监控提醒**<br>(`takeover_tell.py`, `owed_tell.py`, `boss_at_tell.py`, `page_alerts.py`) | `heard` + `tick` 4 个 `sweep` + `sweep_login()` | `prm_meta["takeover_tell"|"owed_tell"|"boss_at_tell"|"page_alerts"]` | 私聊告警 `ADMIN_WXID`；`不用提醒 <名字>` | `PRM_TAKEOVER_TELL`, `PRM_OWED_TELL`, `PRM_BOSS_AT_TELL`, `PRM_WECHAT_ALERTS` |
| 15 | **4 个感知与上下文增强**<br>(`card_waybill.py`, `picture_text.py`, `record_files.py`, `recent_chat.py`) | `_take()` + `sweep_card_waits()` | 注入 `relay_jobs.meta`（`picture_words`, `record_pictures`, `recent_chat`） | 无独立通知 | `PRM_CARD_WAYBILL`, `PRM_PICTURE_TEXT`, `PRM_RECORD_PICTURES`, `PRM_DRAFT_RECENT_CHAT` |
| 16 | **系统运维 & Claude 中转**<br>(`src/admin.py`, `src/relay/commands.py`) | `ROUTE_STEPS[5]` (`claude_relay`) / `[7]` (`admin_command`) | `relay_jobs`, `relay_asks`, `relay_sessions` | `查状态/添加好友/同意好友/自动同意好友/帮助/cc .../同意/拒绝` | `CLAUDE_RELAY`, `CLAUDE_RELAY_ONLY`, `AUTO_ACCEPT_FRIENDS` |

### 2.2 全仓 39 张 SQLite 存储表清单

- **核心消息库（`src/db/schema.py`，4 张）**：`messages` (L17)、`message_media` (L38)、`user_last_message` (L60)、`chat_read_marks` (L72)。
- **达人名单库（`src/influencer/store.py`，与 `DB_PATH` 同库，7 张）**：`influencer_contacts` (L33，含 `platform, platform_no, platform_uid, tier, sales_label, profile_note, profile_checked_at`)、`influencer_drafts` (L47)、`influencer_approvals` (L54)、`influencer_events` (L90)、`influencer_inbox` (L105)、`influencer_dialog` (L120)、`influencer_outbox` (L132)。
- **中转队列库（`src/relay/store.py`，7 张）**：`relay_jobs` (L66)、`relay_files` (L87)、`relay_followups` (L95)、`relay_asks` (L102)、`relay_sessions` (L116)、`relay_outfiles` (L122)、`relay_operator_files` (L134)。
- **PRM 业务库（`src/prm/store.py`，21 张）**：`parties` (L146)、`deals` (L156)、`action_packets` (L169)、`pii_tokens` (L196)、`shipments` (L204)、`send_gates` (L214)、`deal_events` (L223)、`sample_orders` (L234)、`hand_samples` (L258，含 `parcels`)、`signed_hellos` (L280)、`buyin_threads` (L292)、`prm_meta` (L308，KV 状态仓，含 `db_id`)、`creator_tiers` (L317)、`site_orders` (L335)、`friend_adds` (L353)、`friend_add_attempts` (L385)、`creator_links` (L395)、`boss_groups` (L408)、`wechat_reviews` (L447)、`photo_confirmations` (L471)、`tasks` (L483)。

---

## 三、重叠、冲突与「必须保留」的同事边界守卫

### 3.1 为什么现状靠「挡板」避让必然撞车（结合近期提交分析）

1. **管理员私聊多头截胡，口令彼此让路**：
   - `wechat_review`（`src/prm/wechat_review.py:2186`）在 `persist` **之前**抢先解析，`admin_command`（`src/admin.py:196`）则在入库后按固定顺序串联 9 套解析器。
   - **`f9cd3ae`**：管理员引用「到样跟进」日报只回「1 3」时，因没带「跟进」二字，在链路中被当成草稿数字或直接落空。
   - **`0fe3100`**：达人连发新消息使旧草稿标为 `SUPERSEDED`（过时）后，管理员引用旧通知回「改 + 话」被 `wechat_review` 拦截拒绝，运营手打的话完全发不出去。
   - **`18f46ef` / `f921a35`**：为了不和 `是 N`（接群）、`是她 N`（加好友）、`选 N`（重名）、`发 N`/`执行 N`（审批）冲突，`account_find` 被迫造出「是这个号 N / 不是这个号 N」。
2. **达人同一条消息同时触发「起草」与「做事（`PRM_TASKS`）」，异步写竞争频繁**：
   - `PrmService._take` / `_submit` 跑普通起草，同时 `Tasks.heard` -> `task_spot` -> `task_prepare` 独立识别并建单；`account_find` 又独立维护 `wanted` 状态。
   - **`d68ebff`**：达人说完款式地址后补一句「谢谢」，`task_spot` 再次触发，把已准备好的寄样单重新 `task_prepare` 一遍并重复推通知；不得不补「纯致谢过滤 + 内容未变不重通知」。
   - **`0eed6c6`**：达人问「能帮忙加急发货不」（针对已下单货品），`task_spot` 误开新寄样任务；被迫新增 `tasks.order_question` 词表挡板（`src/prm/tasks.py:419`）。
   - **`714fcb9` & `996739c`**：管理员刚发「任务 T 去掉 编码」触发 `task_prepare` 重跑，旧单却还在待审批；若同时点「执行」就会把改前旧单建进聚水潭！此外，准备中管理员回「任务 T 快递 中通」，旧准备回写会覆盖新回答——逼出了 `fields.again` + `Tasks.execute_stop` + `Tasks._current` 代数锁 + `draft_version` + 预览 `goods[].skus[]` 全一致校验。
   - **`f921a35`**：`account_find` 与 `reply_draft` 状态不通，出现「一个名字在等管理员确认号，起草模型却还在问达人要号」。
3. **群聊人工接管与自己人识别冲突**：
   - **`f6f9273`**：`PRM_GROUP_HER_SIDE` 开启后，群里未入名单的我方同事被当成达人那边的人而触发起草回复。
   - **`63dd502` / `f62b220`**：运营在群里顺手回一句导致整群切人工接管、机器人草稿作废；引入 `PRM_GROUP_KEEP_COPILOT` 后，又必须靠 `KEPT_UNHEARD_HELD` 阻断「未听到运营插话的在写任务」自动放行。

> **新调度层能解决什么 / 不能替代什么**：
> 统一「案卷 + 单模型输出结构化计划 + 唯一待办计划」能**根除多通道同时认事打架、多套口令互相避让、状态孤岛**问题；但异步准备期间管理员插话改单、工具执行幂等、以及下面 15 条物理/业务边界，**必须继续由代码守卫兜底，绝不能交给模型判断**。

### 3.2 「必须保留」的 15 条同事边界守卫清单

| # | 守卫名称 | 必须保留的核心不变量 | 精确代码定位（文件与符号） |
|---:|---|---|---|
| 1 | **对图门** | 非选款网站 `jst.sample_order` 必须经图库比对；模型比图（`model_pick`）、截图定款（`text_pick`）及无把握款一律扣留并出对图单，须经 `photo_confirmations` 明确确认后才允许 `execute`；「撤销」立即锁回。 | `src/prm/draft_context.py` (`held_out`, `held_unconfirmed`, `withdrawn`)；`src/prm/service.py` (`_approve_execute`, `photo_confirm`)；`tools/claude_relay/task_stage.py` (`prepare`, `text_pick`, `SALE_FLOOR`) |
| 2 | **7 天四源查重（含手工单）** | 跨 `creator_links`、`hand_samples`、`sample_orders`、`action_packets` 及聚水潭公司最近 100 单 `company_rows`，7 天内同达人有在途/已建/不确定单禁止直接再建，除非点「我已处理」（`_released`）或 `create-again`。 | `src/prm/service.py` (`_second_order`, `_hand_orders`, `SECOND_ORDER_DAYS`, `_released`)；`tools/assistant/assist.py` (`bot_checks`, `tool_checks`, `jst_recent`) |
| 3 | **佣金上限 25% & `FORM_LIMITS`** | 抖店/小红书专属佣金硬上限 `COMMISSION_CAP = 25`；`config.json` 只降不升；Bot 侧 `FORM_LIMITS` 二次独立核验，防 Worker 被篡改。 | `src/prm/platforms.py` (`COMMISSION_CAP = 25`, `FORM_LIMITS`, `check_action`, `check_block`) |
| 4 | **单次幂等账本 & 读回核验** | 写操作先 `preview` 算唯一 `key`；`execute` 前 `claim(ledger, key)` 永不重试（防重返回 `ALREADY_RUN`）；非 `VERIFIED_SUCCESS`（`ACCEPTED_UNVERIFIED` / `INDETERMINATE`）严禁自动发链接/口令/单号，且锁住查重直到人工结算。 | `src/prm/platforms.py` (`preview`, `execute`, `claim`, `written_state`, `fill_reply`)；`tools/assistant/assist.py` (`cmd_create`, `cmd_settle`) |
| 5 | **手机号脱敏 & 占位符拦截** | 预览阶段手机号/身份证永远替换为 `〈手机N〉` / `〈证件N〉`；真实号仅在 `execute` 前由 `action_for_mac`（`pii.unmask`）在受控本地还原；回复含 `{链接}` / `{口令}` / `{款数}` 等未回填占位符禁止发出。 | `src/prm/pii.py` (`mask`, `unmask`)；`src/prm/service.py` (`action_for_mac`, `unfilled_placeholders`) |
| 6 | **读图编号不变性 & 逐图交代** | 图片首进任务固定编号（`number_pictures`、`place_photos`），同款不同色算两顶；没对上/没下载/超限（`left_out`）/GIF 必须单列「认不准」并写原因；`PRM_PICTURE_TEXT` 仅认商品自身 ¥ 价（`price_of`/`price_backed`）与紧邻尺码的规格色（`chip_colour`），目录过期严禁猜款。 | `src/prm/tasks.py` (`number_pictures`, `order_codes`)；`tools/claude_relay/task_stage.py` (`picture_places`, `shop_page`, `chip_colour`, `price_of`, `price_backed`) |
| 7 | **重准备并发锁 & 预览一致性** | `fields.again` 重准备期间全面禁点执行（`Tasks.execute_stop`）；`Tasks._current` 与 `draft_version` 防过期覆盖；通知帽子与预览 `goods[].skus[]` 全一致且 ≤24 顶才给「执行」；空回复建单（`blank_reply`）不算已回复达人（`QUIET_OUTBOUND`）。 | `src/prm/tasks.py` (`execute_stop`, `_current`, `order_codes`)；`src/prm/wechat_review.py` (`draft_version`)；`src/prm/service.py` (`QUIET_OUTBOUND`)；`src/prm/platforms.py` (`blank_reply`) |
| 8 | **分包发货 & 打面单不算寄出** | `PRM_SHIP_EACH_PACKAGE` 按真实发货时间 + 运单号逐包起草；仅打面单不算已寄出（`c3d0e6a`）；已签收但仍有未发包裹或未签收帽子时单独提醒。 | `src/prm/parcels.py` (`state`, `items_of`, `cut_note`, `swapped_note`, `signed_due`)；`src/prm/service.py` (`_on_sample_status`) |
| 9 | **签收前 24h 发言认定** | 运营标已签收前 `HEARD_SEC`（1 天）内达人侧发言视同已确认收货，防止日报误发「收到了吗」。 | `src/prm/followup_daily.py` (`HEARD_SEC`, `SIGNED_DAYS`, `FollowupDaily.admin_command`) |
| 10 | **投诉强制转人工** | `kind == "complaint"` 时 `DEFAULT_GATES["complaint"]` (L48) 与 `plain_reason` (L94) / `night_reason` (L274) 拦截自动发，`send_holding_replies` (L12200) 跳过「稍等」。 | `src/prm/gates.py` (`DEFAULT_GATES`, `plain_reason`, `night_reason`)；`src/prm/service.py:12200` (`send_holding_replies`) |
| 11 | **没下文提醒：字面承诺 & 独立安静时段** | 仅托底/ack/字面匹配 `promise_words` 开启轮次；安静时段独立受 `PRM_OWED_TELL_QUIET`（默认 `23:00-08:00`）控制，不与下班时段混淆。 | `src/prm/owed_tell.py` (`promise_words`, `quiet_of`, `DEFAULT_QUIET`) |
| 12 | **发送读回核对 & 管理员防错配** | `SEND_CONFIRM` 45s 读回未见：管理员通知重试 ≤2 次，**发给达人/群绝不重发**；`admin_chat_ok()` 拦截 `ADMIN_WXID` 误填为已登记达人。 | `src/wechat/send_confirm.py` (`SendConfirm`, `UnshownTeller`)；`src/prm/service.py:4342` (`admin_chat_ok`) |
| 13 | **管理员通知保序重试 & 晚到标注** | 微信未收下时 60s 重试、2h 放弃；延迟 >10 分钟首行标「晚了 N 分钟」；单条阻塞保序。 | `src/relay/service.py` (`NOTIFY_RETRY_SEC=60`, `NOTIFY_KEEP_SEC=7200`, `NOTIFY_LATE_SEC=600`, `_send_notices`) |
| 14 | **过时草稿「改+话」照发 & 群保持副驾驶** | `SUPERSEDED` 草稿引用回「改 + 话」经 `send_outdated` 照发；`PRM_GROUP_KEEP_COPILOT` 下运营插话不切接管，对未听到该句的在写任务设 `KEPT_UNHEARD_HELD`。 | `src/prm/wechat_review.py` (`OUTDATED_EDIT`, `_outdated_edit`)；`src/prm/service.py:8801` (`send_outdated`, `_redraft_kept`, `_redraft_unheard`) |
| 15 | **自己人名单、指令消歧、链接抽离 & 防串库** | `PRM_GROUP_OURS` 认出同事防入候选（`ours_warning`）；片段名指令列「选 N」；`src/edge/profile_links.py` (`classify`/`line`/`title_name`) 只抽用户 ID；`.prm_db` + `PRM_DB_BEYOND` 防跨库误操作。 | `src/prm/boss_groups.py` (`group_ours`, `ours_warning`)；`src/prm/admin_commands.py` (`DealCommands`)；`src/edge/profile_links.py`；`tools/claude_relay/worker.py:2278,2376` (`PRM_DB_MARKER`, `prm_db_check`) |

---

## 四、工具化评估与初稿工具清单补全

### 4.1 核心工具层统一协议

在 `src/prm/` 与 `tools/claude_relay/` 下抽象统一接口（除 `reply_draft`、`send_assets` 外，平台工具均须在 `worker._cli_lock(beat)` `worker.py:4500` 单命令行锁内执行）：
- `prepare(dossier, args) -> PrepareResult(status, preview, gaps, digest, preview_id)`：只读校验 + 预览 + 缺口清单（不走 `--execute`）。
- `execute(preview_id, dossier) -> ExecuteResult(verdict, written_state, fill_values)`：校验版本与指纹后单次幂等执行并读回核验。

### 4.2 桌面初稿 9 个工具逐项评估

| # | 工具名 | 现有代码基础 | 适配度 | 需拆出 / 改造内容 | 主要阻碍与必须保留守卫 |
|---:|---|---|---|---|---|
| 1 | `reply_draft` | `service.py` (`_deliver`, `gates.py`), `worker.py` (`run_claude`) | 部分可包装 | 剥离耦合在起草里的平台动作触发与 `tasks` 副投票，专注生成纯文本 + 附件；兼容微信与 `channel="buyin"` | `DEFAULT_GATES` / `plain_reason` / `night_reason`、`unfilled_placeholders`、`SEND_CONFIRM`、`send_outdated` |
| 2 | `find_account` | `account_find.py`, `platforms.py` (`daren_find`), `worker.py:5033` | 易包装 | `prepare` 调 `jst find` 查候选并尾号 4 位脱敏、排除 `_taken` 占用号；无唯一号写入 `ask_admin`；`execute` 写 `creator_links` (`confirmed_by="admin"`) | 精确匹配（`check_find_result`）、`_taken` 不询问、7 天冷却防重复询问、`_cli_lock` |
| 3 | `sample_order` | `platforms.py` (`jst.sample_order`), `tasks.py`, `task_stage.py`, `assist.py` | **雏形已齐，组装最复杂** | 整合 `task_stage.prepare`（读图/OCR/抽地址/出对图单）+ `platforms.preview("jst.sample_order")` 为统一 `prepare`；收编重准备进统一计划；`execute` 复用 `platforms.execute` | **对图门**、**7 天四源查重**（含 `assist.py` 公司 100 单）、`pii.unmask` 本地还原、重准备锁、逐图编号不变、预览 `skus[]` 全一致、`blank_reply`、`_cli_lock` |
| 4 | `sample_status` | `service.py` (`_on_sample_status`), `platforms.py` (`sample_statuses`), `parcels.py`, `followup_daily.py` | **拆为只读查询 + 事件触发** | 拆为：① 只读 `prepare` 查 `sample_statuses` 与 `parcels` 喂给案卷；② 分包通知、签收问候、到样跟进作为事件触发器生成待办计划 | `parcels.py` 单包真实发货时间校验（**打面单不算寄出**）、拆包/换品提醒、`HEARD_SEC` 签收前 24h 发言认定、`_cli_lock` |
| 5 | `exclusive_commission` | `platforms.py` (`dy.designated_commission`, `dy.channel_goods`, `xhs.channel_item`, `tb.campaign`), `link_cmd.py`, `service.py` | 已具两阶段接口 | 包装 `platforms.preview/execute`，把 `link_cmd.py` 参数抽取与 `service.py` 两步链式推进收编进工具编排 | `COMMISSION_CAP = 25`、`FORM_LIMITS`、`leftover_of` (L12966) 半状态解锁、`_opened_before` (L9160) 防重、非 `VERIFIED_SUCCESS` 禁发 `{链接}`、`_cli_lock` |
| 6 | `xhs_direct_plan` | `platforms.py` (`xhs.direct_plan`, `xhs_plan_coupons`), `service.py` (`coupons_unsure`) | 已具两阶段接口 | 统一 `items_from="samples"` 与指定 `item_id` 入参，复用 `platforms.preview/execute` | 买手专属直播价券（`"9"`/`"8.5"`）逐券读回、`coupons_unsure` (L12828) 幂等重入、`{口令}`/`{款数}`/`{直播价}` 回填校验、`_cli_lock` |
| 7 | `return_order` | `platforms.py` (`jst.return_order`), `assist.py` (`RETURN`) | 极易包装 | `prepare` 反查寄样单与运单号，`execute` 调 `platforms.execute` | 共用 `_cli_lock`、单次幂等账本 `claim` 不重试、退样单号不发给达人 |
| 8 | `send_assets` | `handcards.py`, `tools/claude_relay/sample_site.py` (`site_link`), `assets/` | 需补 `prepare/execute` | 补齐做手卡与发选款链接的显式 `prepare`（出预览/短链、校目录时效与端能力）和 `execute`（写入待发附件/文本） | `catalogue_problem` 目录过期阻断、`site_has_link` 回复必含 URL、`OPERATOR_OPS` 权限隔离 |
| 9 | `invite` | `platforms.py` (`dy.creator_invite`), `tools/creator_invite/` | 需对齐批量台账 | 单人邀约包装 `dy.creator_invite`，与 `invite-day` 批量台账共享防重检查 | 每周额度不可撤回提示、`ACCEPTED_UNVERIFIED` 禁自动发、保留 `invite-day` 批量台账与匹配窗口、`_cli_lock` |

### 4.3 初稿工具清单补全审查（未覆盖能力怎么归属）

对照当前 16 条流水线，桌面初稿 9 个工具之外还有以下业务能力，建议明确归属（**切勿硬塞进模型 tool-call**）：
1. **应归入「事件触发器 / 案卷内部操作」（不作为模型主动写工具）**：
   - `followup_daily`（每日到样跟进）、`parcels`（分包发货通知）、`signed_hellos`（签收问候）→ 定时/状态事件直接向案卷投递待审批回复计划；
   - `sample_site`（选款网站提交单 `site_orders` 与档位同步 `creator_tiers`）→ 作为事件源自动调用 `sample_order.prepare` 生成待办计划；
   - `friend_adds` / `friend_add_wechat`（加百应达人好友与「是她 N」确认）→ 关联在建档前/刚加好友阶段，绑定 `party_id` 后注入案卷；
   - 合作单快捷动作（`备注`、`签收`、`接管/副驾驶`、`不用提醒`）→ 直接走统一状态命令或独立 `deal_state` 轻工具（仅修改本地 `deals` 状态，不走平台 CLI）。
2. **应明确保留在「调度层之外」（基础设施/系统级旁路）**：
   - `group_link`（绑群前尚无 `party_id`，无法建案卷）；
   - `boss_dm` / `premise`（老板私聊前置交代与回执，作为上下文/事件注入案卷）；
   - 4 个监控提醒（`takeover_tell`、`owed_tell`、`boss_at_tell`、`page_alerts`）；
   - 系统运维（`src/admin.py` 加/同意好友/查状态）与 `cc ...` 中转任务（`src/relay/commands.py`）。

---

## 五、达人统一案卷（Dossier）与调度接口设计

### 5.1 达人统一案卷 Schema 与字段来源

拟新建 `src/prm/dossier.py` 与 `src/prm/store.py` 新表 **`plans`**（强制 `party_id` 上同一时间至多存在 1 条 `state='open'` 待办计划）：

| 案卷分区 | 关键字段 | 现有数据来源（表 / 模块） | 注入模型前的隐私/裁剪处理 |
|---|---|---|---|
| **1. 基本资料** | `party_id`, `name`, `wxid`(仅索引不出模型), `note`, `tier`, `sales_label`, `profile_note` | `parties`、`influencer_contacts`、`creator_tiers`、`deals.draft_note` | 人名/群名必要时按 `task_words.anonymize` (L201) 替换 |
| **2. 平台身份** | `links[]` (`platform`, `account_tail`, `uid`, `confirmed_by`), `account_find_candidates[]`, `premise` | `creator_links`、`friend_adds`、`prm_meta["account_find"]`、`deals.premise` | 账号给模型可见尾号（`TAIL`）或已脱敏标识 |
| **3. 合作与群态** | `deal_id`, `stage`, `mode` (`copilot`/`manual`), `mode_until`, `boss_groups[]`, `three_party`, `buyin_thread` | `deals`、`boss_groups`、`buyin_threads`、`deals.three_party` | 保留 `PRM_GROUP_OURS` 与 `PRM_GROUP_KEEP_COPILOT` 状态 |
| **4. 履约与对图** | `sample_orders[]`, `hand_samples[]` (`parcels`), `site_orders[]`, `shipments[]`, `photo_confirmations[]`, `held_codes[]`, `recent_7d_guard` | `sample_orders`、`hand_samples`、`site_orders`、`shipments`、`photo_confirmations`、`signed_hellos` | 7 天查重标记直接给布尔+摘要，不由模型算日期 |
| **5. 唯一待办计划** | `plan_id`, `plan_version`, `state`, `reply_text`, `actions[]` (`tool`, `args`, `preview_id`, `preview_stamp`, `status`, `gaps`), `ask_admin`, `previewing`, `kept_unheard_held` | 新表 `plans`（过渡期兼容聚合 `action_packets`、`tasks`、`wechat_reviews`） | `preview` 内收件手机号用 `〈手机N〉` 占位 |
| **6. 近期对话与历史** | `recent_messages[]`, `profile_links[]`, `picture_words[]`, `card_waybills[]`, `recent_events[]` | `messages` / `recent_chat`、`edge/profile_links.py`、`picture_text`、`card_waybill`、`deal_events` | **仅传 `profile_links` 抽出的用户 ID**；手机号/证件用 `pii.mask` 替换 |

### 5.2 调度层单模型入口设计（`tools/claude_relay/planner.py`）

- 在 `worker.py:do_prm_job` 新增 `meta.op == "plan"`，调用 `planner.py`：
  - **输入**：`dossier` 快照 + 本批新消息（`MessageBurstBuffer` / `recent_chat` / `picture_words` / `card_waybills`）或触发事件（如 `parcel_shipped`、`signed`、`site_order`）。
  - **输出（严格结构化 JSON，模型不触碰 `--execute`）**：
    ```json
    {
      "reply": "给达人的建议回复（可为空，如需链接/口令则留 {链接}/{口令} 占位）",
      "actions": [
        {"tool": "sample_order", "args": {"items": [...], "courier": "中通"}}
      ],
      "ask_admin": "若存在缺口或需人工确认时给管理员的一句话提问",
      "needs_attention": false,
      "kind": "normal | complaint | urgent | follow_up"
    }
    ```
  - **模型可热切换**：复用 `worker.py:1767` `provider_settings` / `provider_key`（先用 `deepseek-flash`，必要时切换强模型）及 `HOLD_HEALTH_KEY` (`"hold"`, L1737) / `provider_hold_problem` (L1870) 处理带图消息能力协商。

### 5.3 三条高危实现红线（开发与审查必查）

1. **脱敏与地址校验边界（纠正潜在认知误区）**：
   - `src/prm/pii.py:8-9` 明确注释 `Addresses are NOT masked`，`pii.py` 只脱敏手机号/身份证；省市截断和人名匿名化是在 `src/prm/tasks.py:37` 和 `src/prm/task_words.py:20-23` 中针对外部模型做的额外裁剪。
   - **设计要求**：要么沿用 `tasks.py` 省市截断进调度模型 + **把街道门牌完整度校验下沉到本地规则 / `sample_order.prepare`（受控本地/Worker）**，要么明确由 `pii` 仅脱敏电话/证件；**严禁让模型对着省市截断文本猜街道缺口，且含完整收件信息的 `prepare` 任务不得在 `MEMORY_ONLY_OPS` 之外落盘 outbox**。
2. **并发锁序与防误批机制**：
   - 严格保持现有锁序：**`Plan/Tasks._lock -> BossGroups._lock`**（见 `boss_groups.py:744`、`task_words.py:37`），重图片 I/O 放锁外（沿用 `_handle_lock` `service.py:5124` 模式）。
   - 继承 `service.py:9001-9027` `_approve_execute` 混合防误批锁：`plan_version` 乐观锁 + `preview_stamp` 内容指纹 + `_same_json` 执行前二次比对 + `previewing` 重准备期阻断执行（覆盖 `714fcb9`/`996739c` 竞态）。
3. **修复 `meta.op = "plan"` 防串库漏洞**：
   - 现有 `task_spot`/`task_prepare` 因为某些情况下不传 `party_id`，在 `worker.py:4105` 有时绕过 `prm_db_check`（`.prm_db`）。新 `meta.op = "plan"` **必须强制携带 `party_id` 并落到 `prm_db_check` 之后**，彻底杜绝旧库/测试库误操作线上账号。

---

## 六、管理员口令全量清单与合并方案

### 6.1 现有 9 处解析器口令全盘点

1. `src/prm/wechat_review.py`：`1`/`发`/`好的`/`是`、`2`/`不发`/`算了`、`改 <内容>`、`执行`、`执行了吗`、`发 N`/`不发 N`/`执行 N`/`改 N`、`对过图 [1 2|全部]`/`对过图了`/`对过图了吗`、引用 `任务 T` 透传
2. `src/prm/admin_commands.py` (`DealCommands.VERBS` L127)：`做手卡`、`补发货盘`、`选款链接`、`写开场白`、`建链接`、`签收`、`备注 [内容|清空|撤销]`、`接管`、`副驾驶`/`恢复副驾驶`、`合作单`、`不用提醒`、`选 N`、`指令`
3. `src/prm/tasks.py`：`任务 T <N>`、`任务 T <平台> <号>`、`任务 T 线下|不办|好了|执行`、`任务 T 去掉|加 <编码>`、`任务 T <图号> <a|b|编码>`、`任务 T <快递>`及引用裸回 (`parse_bare`)
4. `src/prm/task_words.py`：`任务 T <大白话>`、引用回 `确认 [1 3]` / `不对`
5. `src/prm/account_find.py`：`是这个号 <N...>` / `不是这个号 <N...>`
6. `src/prm/followup_daily.py`：`跟进`、`跟进 <N...>`、`跟进 <N> 改 <话术>`、`跟进 <N...> 不用`
7. `src/prm/friend_add_wechat.py`：`是她 <N>` / `不是她 <N>`
8. `src/prm/group_link.py`：`接群 [N|群名]`、`不接群`、`确认接群`、`是 <N>`、`不接`
9. `src/admin.py` & `src/relay/commands.py`：`查状态`/`账号状态`、`添加好友`、`同意好友`、`自动同意好友 开/关`、`待加达人`/`加达人 N`/`不加达人 N`、`帮助`；以及 `cc <任务>`、`cc @项目`、`cc 状态`、`cc 新对话`、`cc 项目`、`cc 切到`、`cc 取消/重试 [N]`、`同意/拒绝 [N]`

### 6.2 收敛为「执行 / 改 + 内容 / 不办」方案

- **统一通知样式**（一个达人只推一条最新待办计划）：
  > `「#12 小美：回复：好的亲这就帮您寄出 ＋ 寄样单 3 顶（小红书 …7731 · 中通）〔若有缺口：缺第 2 张图选款 a/b〕」`
- **三口令映射与兼容规则**：
  - **`执行`**（兼容旧习惯 `1` / `发` / `好的` / `确认`；多条并行时支持 `执行 #12` 或微信**引用通知**回 `执行`）：
    - 当 `actions[]` 全部就绪（无缺口、`previewing == False`、无未确认对图扣留、且 `plan_version` 与 `preview_stamp` 一致）时：按序调用工具 `execute(preview_id)`，全部 `VERIFIED_SUCCESS` 并回填 `{链接}/{口令}/{单号}` 后发出 `reply`；
    - 仍有未确认对图或版本刚变化时，明确拒绝并给出当前缺口/新版本提示（继承 `execute_stop` 与 `version_changed`）。
  - **`改 + 内容`**（含引用通知或 `改 #12 <内容>`）：
    - 若是纯改回复文案或对旧过时（`SUPERSEDED`）计划的文案改写：保留 **`send_outdated`** 语义直接按运营改后文案发出，不吞运营打好的话；
    - 若是改动作参数（如「改 去掉米色渔夫帽 换顺丰」「改 用候选 b」「改 平台号用小红书 xxx」）：吸收 `task_words.py` 能力解析改动 → 重新 `prepare` 并刷新 `plan_version` 和预览通知（不再需要「任务 T 我理解为…」二次引用确认，除非解析存在高风险歧义）。
  - **`不办`**（兼容 `2` / `不发` / `算了`）：关闭当前 `open` 待办计划并清理在途预览（若正在重新准备中同步取消准备）。
- **明确不纳入三口令合并的例外清单**：
  1. `src/admin.py` 系统运维命令（`查状态`/`添加好友`/`同意好友`/`自动同意好友`/`待加达人`）与 `src/relay/commands.py` 全部 `cc ...` 远控指令；
  2. `group_link.py`（群未绑定达人前尚无 `party_id`）；
  3. 发送底线保留：`SEND_CONFIRM` 45s 读回核对（达人/群绝不重发）与 `src/admin.py:175` `redaction` 决策日志脱敏原样保留。

---

## 七、配套外围改造（API / Web UI / Relay / 配置灰度）

| 外围模块 | 现状与行号 | 改造内容 | 关键约束 |
|---|---|---|---|
| **HTTP API**<br>`src/web/server.py`、`src/prm/service.py:snapshot` | 11 个 `/api/prm*` 路由；`GET /api/prm` + `POST /api/prm/packets`（含 `version`）；`tasks`/`account_find`/`followup_daily` 无 Web 视图 | 扩展 `/api/prm` 返回每位达人的唯一 `open` 计划（`reply` + `actions[]` + `ask_admin` + `plan_version`）；新增 `POST /api/prm/plans`（兼容 `/api/prm/packets`）支持整份计划 `execute`/`edit`/`drop`/对图确认 | 共享 `plan_version`、`previewing` 与 `draft_version` 防误批锁 |
| **前端控制台**<br>`ui/src/components/ReviewPanel.jsx` (894 行)<br>`DealsPanel.jsx` (818 行) | 按独立 `action_packets` 渲染单张卡片 | 改为「每位达人一张复合待办计划卡」，同卡展示拟发话术、工具预览明细（帽子编码/件数/佣金）、对图附件与缺口操作项 | 重准备期间「执行」按钮置灰并显示 `task_stop` 提示 |
| **Relay 协议**<br>`src/relay/service.py`、`src/relay/http.py` | `PRM_DB_FEATURE = "prm_db:1"` (L57)、`OPERATOR_OPS = ("", "platform_preview", "site_order", "task_prepare")` (L75) | 在 `/relay/health` `features` 新增 `PRM_PLAN_FEATURE = "prm_plan:1"` 与继续校验 `HOLD_HEALTH_KEY`；`OPERATOR_OPS` 可纳入 `plan`/`prepare` 只读附件上传 | **严禁把任何 `execute` 类 op 加入 `OPERATOR_OPS`**；保留 `NOTIFY_RETRY_SEC=60` 等通知重试机制 |
| **配置与灰度**<br>`src/config.py` (151 字段)<br>`src/web/advanced_config.py` (95 项) | 111 个 `PRM_*` 标识符耦合到独立模块 | 新增 `PRM_SCHEDULER_MODE`（`off` 默认 / `shadow` 仅记录对比日志 / `on` 接管）与 `PRM_PLAN_TOOLS`（工具白名单，支持逐个灰度与单点回退） | `PRM_SCHEDULER_MODE=off` 时现有回归测试行为一字不差；旧开关在 P4 前保持兼容 |

---

## 八、分阶段迁移计划与工作量估算

> **估算口径**：按 **1 名熟悉本仓库的工程师** 稳健开发 + 单测 + Mock 联调估算（不含线下人工使用观察期；每个工具切 `on` 前均建议在 `shadow` 或单工具白名单观察 1–2 天）。

### 8.1 四阶段路线图（渐进迁移，每步可灰度、可秒回退）

| 阶段 | 改造范围与关键文件 | 核心风险 | 验证方式（不跑真实 `--execute`） | 回退方式 | 估算人天 |
|---|---|---|---|---|---|
| **P1. 统一审批面（先收口令）** | `src/prm/store.py`（`plans` 兼容视图/表）、`src/prm/wechat_review.py`、`src/routing/steps.py`、`src/admin.py`、`src/web/server.py`、`ui/src/components/ReviewPanel.jsx` / `DealsPanel.jsx`：<br>先将现有 `action_packets` + `tasks` + `account_find` + `followup_daily` 的管理员通知与入口统一收拢为「待办计划」卡片与 **`执行 / 改 / 不办`**（兼容旧 `1/2`） | 旧口令习惯兼容冲突；`draft_version` 与 `SUPERSEDED` 并发竞态；控制台与微信双端状态同步 | Mock 单测 + 集成测试覆盖：统一审批、`send_outdated` 过时草稿改发、`execute_stop` 重准备期禁执行、版本错配拒绝、`SEND_CONFIRM` 及 `cc`/运维例外零回归 | 审批层独立灰度开关，关掉即回退原分流 | **3 – 4 人天**<br>（开发 2–2.5 + 联调测试 1–1.5） |
| **P2. 达人统一案卷与调度入口（`shadow` 试跑）** | 新增 `src/prm/dossier.py`、`tools/claude_relay/planner.py`；改造 `src/prm/service.py`（`_take`/`on_result`）、`tools/claude_relay/worker.py`（`meta.op="plan"`）、`src/relay/service.py`（`PRM_PLAN_FEATURE`）、`src/config.py`（`PRM_SCHEDULER_MODE=shadow`） | 锁序反转死锁（`Plan/Tasks -> BossGroups`）；`party_id` 漏传绕过 `prm_db_check`；地址或手机号在案卷拼装时误泄漏给模型或进 outbox | 开 `shadow` 跑真实历史回放与回归测试：核查模型只出 JSON 不碰 `--execute`、无真实手机号/证件号进 prompt、不让模型猜截断地址、带 `party_id` 过 `.prm_db`、旧流程零回归 | `PRM_SCHEDULER_MODE=off` 秒级回退 | **4 – 5 人天**<br>（开发 2.5–3 + 回放测试 1.5–2） |
| **P3. 逐个工具化切换（按风险从低到高）** | 按顺序封装 `prepare / execute` 并逐个加入 `PRM_PLAN_TOOLS`：<br>① `find_account` + `return_order`（1–1.5 天）<br>② `reply_draft` + `send_assets`（1.5–2 天）<br>③ `exclusive_commission` + `xhs_direct_plan`（2–2.5 天）<br>④ **`sample_order`（最复杂，放最后，3–4 天）**<br>⑤ `sample_status` 事件触发 + `invite`（1.5–2 天） | `sample_order` 对图门 / 7 天四源查重 / 读图固定编号 / 截图价格校对 / 重准备锁遗漏；`parcels` 打面单误判；`exclusive_commission` 半状态 `leftover_of` 遗漏 | 每切一个工具跑完对应回归集 + 15 条边界守卫专项桩测试（重点验证 `0eed6c6`/`714fcb9`/`996739c`/`c3d0e6a`/`f9cd3ae`/`cfa50be` 对应 Bad Case 不复现） | 从 `PRM_PLAN_TOOLS` 剔除对应工具名即切回旧流水线 | **9 – 12 人天**<br>（开发 6–8 + 专项测试 3–4） |
| **P4. 清理旧流水线与开关收敛** | 精简 `PrmService.tick()` 冗余轮询、下线 `tasks.py`/`task_words.py`/`account_find.py` 私有解析器与重复触发路径、收敛 `src/config.py` 与 `advanced_config.py` 旧开关、写一次性未结案旧任务迁移脚本 | 历史 `prm_meta` / `tasks` 中尚未结案数据兼容丢失；Windows 端旧配置 `.env` 键失效 | 全量端到端（Mock Worker/Platform）集成测试通过；确认 `PRM_*` 旧键平滑迁移或保留只读兼容提示 | 保留迁移前 DB 备份与过渡期兼容开关 | **2 – 3 人天**<br>（开发 1.5–2 + 回归 0.5–1） |
| **合计** | 全周期渐进式改造（可分 4 个独立上线里程碑） | — | 全程只读验证 + Mock Worker/Platform 测试，上线前在 Windows 非 `edge` 端灰度 | 任一里程碑均可独立回退 | **18 – 24 人天** |

---

## 九、发给同事讨论前建议先对齐的 4 个问题

1. **当前线上最痛问题的优先级排序**：是先做 **P1（先把管理员 9 套口令收成「执行 / 改 / 不办」，马上减运营记忆负担）**，还是直接进 **P2（案卷 + `shadow` 模式跑单模型对比，看模型决策准确率是否稳）**？
2. **「改 + 内容」的二次确认边界**：`task_words.py` 现行做法是先回「我理解为……回确认才改」；收成统一审批后，对于“加/减帽子编码、换快递”这类改动，是否改为**直接重跑 `prepare` 出新版待办卡片（带 `plan_version`），不再发中间「我理解为」**，仅当高歧义时才进 `ask_admin`？
3. **案卷中地址的脱敏策略统一**：`pii.py` 目前不脱敏地址（给普通起草模型看完整地址以判断缺口），而 `tasks.py` 截断到省市。统一成一份案卷后，**是统一保留完整地址给调度模型并靠 `MEMORY_ONLY_OPS`/不落盘控制，还是统一截断省市、把街道完整度校验收进本地/Worker 规则函数？**
4. **选款网站（`sample_site`）与 `invite-day` 的对接深度**：两者本轮都维持既有自动化主循环、仅通过事件向案卷投递计划，还是希望也把 `invite-day` 的单人复邀统一走调度层 `invite` 工具？

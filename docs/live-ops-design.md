# LiveOps：直播千川投放接入 webot 详细技术设计

> **适用代码基线**：`webot-main` 分支 `merge-platforms`（`5c56459`；另请注意 `colleague/main` 远端已更新至 `c8f4714`，编码前先核对远端差异）与 `Douyin-engineering`（千川 134 条命令，Node ≥ 22）。
> **配套操作方案**：`/Users/doupi1/Desktop/直播投放接入webot-方案.md`（v2 生产版）。
> **设计原则**：零侵入现有 PRM 达人业务；模型只做参谋与 `prepare`，永不直触 `--execute`；金融级风控 100% 代码化；快慢双轨彻底消灭队头阻塞；双人审批权责分离一步到位。

---

## 一、总体架构与进程/资源物理隔离

### 1.1 运行拓扑图

```text
Windows 生产机（单一微信主控节点）
│
├── [Chrome-9222] ─── 仅供 PRM worker（百应/抖店/聚水潭/选款/邀约），保持不变
├── [Chrome-9224] ─── 仅供 LiveOps（千川专户 + 防休眠参数），与 9222 完全物理隔离
│
├── webot.exe (主进程)
│   ├── WcdbBackend (add_private_filter 放行 approver + requesters；burst 快轨免等)
│   ├── ROUTE_STEPS: self_message → edge → wechat_review → persist
│   │                  → [NEW] live_ops → claude_relay → prm → admin_command → silence
│   ├── LiveOpsService (src/live_ops/) ── SQLite: data/live_ops.db
│   │     ├── 显式审批状态机（requester ≠ approver 权责分离；仅认「确认 Q17」）
│   │     ├── 快轨固定口令解析 → relay.submit(kind="live_fast")
│   │     └── 慢轨策略咨询 → relay.submit(kind="live_ai")
│   └── Relay HTTP Server (127.0.0.1:8790)
│         ├── X-Relay-Kinds: admin, prm, live_fast, live_ai
│         ├── POST /relay/jobs/<id>/outfiles (允许 live_fast/live_ai 回传 PNG 报表图)
│         └── [NEW] POST /relay/live-push (仅限本机 sentinel 推审批卡/PNG/告警)
│
├── [Worker 1] start-prm-worker.cmd       (--kinds prm，DeepSeek，保持不动)
├── [Worker 2] start-live-fast-worker.cmd (--kinds live_fast，纯 Python 调 qc_engine，零 LLM，1~4s)
├── [Worker 3] start-live-ai-worker.cmd   (--kinds live_ai，Claude 账号 + qc_hook.py 沙箱，15~25s)
└── [Daemon 4] start-live-sentinel.cmd    (sentinel.py：开播体检 + 60s 止损巡检 + 15m PNG 播报)
```

### 1.2 资源与安全隔离矩阵

| 隔离维度 | PRM（现有） | LiveOps（新增） | 隔离保障 |
|---|---|---|---|
| **浏览器实例** | Chrome `127.0.0.1:9222` | Chrome `127.0.0.1:9224` (`C:\qc-chrome`) | 独立端口 + 独立 `user-data-dir` + 防休眠 3 参数 |
| **写并发锁** | `~/.claude-relay/platform/cli.lock` | `C:\live-ops-workspace\.locks\qc_write.lock` | 千川串行写（防 `8063`）与 PRM 零互锁 |
| **Worker 进程锁** | `worker-prm.lock` | `worker-live-fast.lock` / `worker-live-ai.lock` | 快慢双轨互不阻塞，与 PRM 独立重启 |
| **工作目录与数据** | `prm_workspace` + `data/prm.db` | `C:\live-ops-workspace` + `data/live_ops.db` | `qc_hook.py` 强制禁止访问工作区外任何路径 |
| **模型账号** | DeepSeek (`prm_provider.config_dir`) | 老板 Claude 账号（`live_ai` 专用） | `live_fast` 和 `sentinel` 零 LLM 消耗 |
| **微信路由与口令** | `PRM_WECHAT_REVIEW` / `cc` | 独立前缀 `投` + 显式审批码 `确认 Qxx` | 零冲突，绝不接受 `ALLOW_WORDS`（「好的/行」） |

---

## 二、核心接口契约（Interface Contracts）

### 2.1 `tools/live_ops/qc_engine.py` CLI 契约

所有子命令遵循统一协议：
- **标准输出（stdout）**：唯一一个 UTF-8 JSON 对象（不混杂日志）；日志一律输出到 stderr 与 `logs/qc_engine.log`。
- **全局必选/默认参数**：`--workspace <dir>`（默认读 `LIVE_OPS_WORKSPACE` 环境变量）、`--limits <file>`（默认 `<workspace>/limits.json`）。

#### 统一退出码规范（兼容 `Douyin-engineering` 退出码）

| 退出码 | 常量名 | 含义 | 上层处理 |
|---:|---|---|---|
| `0` | `OK` | 读成功 / 预览成功 / 写操作 `VERIFIED_SUCCESS` | 正常展示/回写台账 |
| `1` | `ERROR_OR_UNCERTAIN` | 平台失败或写后状态不确定（`ACCEPTED_UNVERIFIED` / `INDETERMINATE`） | **严禁自动重试**；提示人工去千川页核对 |
| `2` | `USAGE_ERROR` | 参数非法、对象不存在、未通过 CLI 前置校验 | 拒绝并给出修改提示 |
| `40` | `LIMIT_REJECTED` | 被 `limits.json` 硬风控拦截（超预算、低于 5×bid、ROI 超降幅/次数、beta 未解锁、非写主机） | 拒绝生成/执行计划，明确列出违反的规则码 |
| `41` | `FRESH_READ_ABORTED` | **关停/降价前 3 秒重读成交熔断**（发现订单数已增长或状态已变化） | 自动中止写入，推送「刚新出单已拦截，强关请发 `强关 Qxx`」 |
| `42` | `ALREADY_COMMITTED` | 幂等账本 `qc_ledger.jsonl` 命中（该 `plan_id`/`digest` 已执行过） | 拒绝重放，直接返回历史执行结果 |
| `43` | `LOCK_TIMEOUT` | 等待 `qc_write.lock` 超时（默认 30s） | 提示有另一条写操作在途，请稍后重试 |
| `76` | `RISK_WALL` | 千川验证码或限流 | 立即暂停哨兵与写操作，秒推微信告警 |
| `77` | `LOGIN_EXPIRED` | 千川登录失效 | 立即暂停哨兵与写操作，通知到 9224 Chrome 重登 |
| `79` | `ACCOUNT_MISMATCH` | 9224 Chrome 登录账号与 `expect_aavid` / `expect_shop_id` 不一致 | 硬熔断，绝不发出业务请求 |
| `130` | `INTERRUPTED` | 执行被中断（写请求可能已发出） | 标为 `uncertain`，先读不重发 |

#### 子命令 1：`qc_engine.py doctor`
检查 9224 Chrome、`on-site` 状态、`aavid` + `shop_id` 归属、写入主机权限、`limits.json` 合法性。

```json
{
  "ok": true,
  "checked_at": "2026-12-08T09:30:05+08:00",
  "cdp_endpoint": "http://127.0.0.1:9224",
  "tab_status": "on-site",
  "account_verified": true,
  "aavid_tail": "4821",
  "writer_host_ok": true,
  "live_plans_found": 1,
  "problems": []
}
```

#### 子命令 2：`qc_engine.py snapshot [--fresh] [--png <out.png>] [--plan-id <id>]`
一次聚合 6 路只读数据，优先命中 20 秒本地热缓存（`--fresh` 强制直读）。

- **内部聚合命令**（全部透传 `--aavid`、`--expect-shop-id`、`--expect-aavid`、`--no-open`）：
  1. `node bin/dy.mjs qianchuan uni-live-campaigns --bid all`
  2. `node bin/dy.mjs qianchuan plan-live-videos --id <plan_id>`
  3. `node bin/dy.mjs qianchuan heat-tasks --id <plan_id>`
  4. `node bin/dy.mjs qianchuan boost-tasks --id <plan_id>`
  5. `node bin/dy.mjs qianchuan search-boost-tasks --id <plan_id>`
  6. `node bin/dy.mjs qianchuan heating-list`
- **输出 JSON Schema**：

```json
{
  "ok": true,
  "snapshot_at": "2026-12-08T16:15:02+08:00",
  "from_cache": false,
  "plan": {
    "id": "1823456789",
    "name": "辰星一叶-全域直播",
    "status": "delivery-ok",
    "roi_goal": 16.58,
    "budget": 3000.0,
    "overall_cost": 2410.50,
    "overall_orders": 112,
    "overall_pay_roi": 11.42,
    "overall_net_roi": 9.88,
    "basic_cost": 980.20,
    "basic_orders": 68,
    "basic_net_roi": 16.12
  },
  "heat_tasks": [
    {
      "short_no": 1,
      "task_id": "90123456",
      "mode": "nobid",
      "goal": null,
      "status": "running",
      "video_label": "短檐爵士帽",
      "video_id": "74123456789",
      "budget": 100.0,
      "duration_h": 1.5,
      "cost": 26.40,
      "orders": 0,
      "net_roi": 0.0
    }
  ],
  "boost_tasks": [],
  "search_boost_tasks": [],
  "heating_plans": [],
  "videos": [],
  "alerts": [
    {
      "rule": "nobid_spend_zero_orders",
      "severity": "warn",
      "target_type": "heat_task",
      "short_no": 1,
      "task_id": "90123456",
      "summary": "放量 #1（短檐爵士帽）已消耗 ¥26.40 且 0 单"
    }
  ],
  "summary_text": "16:15 直播快报｜整体消耗 ¥2410 / 112单 / 净ROI 9.88（大计划占61%，净ROI 16.12）...",
  "png_path": "C:/live-ops-workspace/reports/snap-20261208-161502.png"
}
```

> **短编号映射规则**：每次 `snapshot` 为当前活跃任务生成稳定的会话内短号 `#1, #2, ...`（映射持久化在 `sessions/YYYY-MM-DD-index.json`，只增不复用），运营在微信里可直接发 `投 关 #1` / `投 加预算 #2 100`，不必手动抄 19 位任务 ID。

#### 子命令 3：`qc_engine.py prepare --action <action> --params <json_or_@file> [--requester <wxid>] [--source fast|ai|sentinel]`
只读风控校验 + 调用 `dy.mjs` 不带 `--execute` 预览 → 落盘待执行计划 `<workspace>/plans/<plan_id>.json`。

```json
{
  "ok": true,
  "plan_id": "Q17",
  "digest": "sha256:9f84c2...",
  "action": "heat_start",
  "maturity": "ga",
  "requires_page_verify": false,
  "requires_fresh_read": false,
  "expires_at": "2026-12-08T16:20:05+08:00",
  "baseline_metrics": { "cost": 26.40, "orders": 0 },
  "budget_delta_yuan": 100.0,
  "checks": [
    { "rule": "account_bound", "passed": true, "detail": "aavid 尾号 4821" },
    { "rule": "single_budget_cap", "passed": true, "detail": "¥100 <= ¥300" },
    { "rule": "session_budget_cap", "passed": true, "detail": "累计 ¥500 / ¥3000" }
  ],
  "dy_argv_preview": ["node", "bin/dy.mjs", "qianchuan", "heat-start", "..."],
  "card_text": "【待审批 Q17｜新建放量追投】\n对象：大计划 → 短檐爵士帽\n参数：总预算 ¥100｜时长 1.5h\n风控：单条≤¥300 ✅｜本场 ¥500/¥3000 ✅\n回复「确认 Q17」执行，回复「拒绝 Q17」取消（5分钟有效，语音无效）"
}
```

#### 子命令 4：`qc_engine.py commit --plan-id <Qxx> --digest <sha256> --approved-by <wxid> [--force-close]`
唯一允许附加 `--execute` 的入口（**仅由 `live_fast` worker 在收到审批人 `确认 Qxx` 后调用，禁止 AI 参谋调用**）：
1. 校验计划未过期、状态为 `pending`、`digest` 完全一致；
2. 校验 `approved_by == limits.approver_wxid`、`socket.gethostname() == limits.writer_host`；
3. 获取 `qc_write.lock`（串行防 `8063`）；
4. 校验幂等账本 `qc_ledger.jsonl` 未包含该 `plan_id`/`digest`；
5. 若 `requires_fresh_read == true` 且未传 `--force-close`：实时重读目标最新指标，若 `orders_now > baseline_metrics.orders`，立刻返回退出码 `41` (`FRESH_READ_ABORTED`)；
6. 写入 `qc_ledger.jsonl` 状态 `claimed`（先落盘占位，崩溃永不重发）；
7. 追加 `--execute` 执行 `dy.mjs`（带 `--from` 乐观并发参数，遇漂移自动 `STATE_CONFLICT` 拒写）；
8. 解析结果写回 `qc_ledger.jsonl`（`verified_success` / `uncertain` / `failed`）并追加到当日 `sessions/YYYY-MM-DD.jsonl` 台账；
9. 返回完整中文回执（若 `requires_page_verify == true`，末尾附带「⚠️ 本命令属 beta 首次/观察期写命令，请到千川页面核对一眼」）。

---

### 2.2 `qc_engine` ↔ `Douyin-engineering` 精确命令映射表

以下全部命令名与参数均直接核验自 `node bin/dy.mjs qianchuan <cmd> --help`（所有调用自动注入 `--aavid <id> --expect-shop-id <shop_id> --expect-aavid <id> --no-open`）：

| `qc_engine` Action | 底层 `dy.mjs qianchuan` 命令 | 核心参数映射 | 成熟度 (`maturity`) | 关前重读 (`fresh_read`) | 特殊平台/风控约束 |
|---|---|---|---|---|---|
| `heat_start` (放量) | `heat-start` | `--id --mode nobid --material video --videos --budget --duration` | `ga` | ❌ | `budget >= 100` 且 `<= single_nobid_max`；`duration` 0.5 步进 |
| `heat_start` (控成本成交) | `heat-start` | `--id --mode custom --goal deal --material video\|live --budget --bid` | `ga` | ❌ | 日预算；硬校验 **`budget >= 5 * bid`** |
| `heat_start` (控成本净ROI) | `heat-start` | `--id --mode custom --goal net-roi --material video\|live --budget --roi` | `beta` | ❌ | 12-04 新增仅预览未实盘 |
| `heat_stop` | `heat-stop` | `--id --task <id>` | `ga` | **✅ 强制** | 结束调控不可恢复；单次最多 10 个，**强制逐条串行** |
| `heat_switch` | `heat-switch` | `--id --task <id> --to on\|off` | `ga` | **`off` 时 ✅** | 支持开启「系统暂停」计划（12-07 补齐，开系统暂停标 `beta`） |
| `heat_edit` | `heat-edit` | `--id --task <id> [--budget] [--duration\|--bid\|--roi]` | 放量 `ga` / 控成本 `beta` | **降价/降ROI 时 ✅** | 预算变动至少 ¥10；`--duration`/`--bid`/`--roi` 互斥 |
| `heat_bid` | `heat-bid` | `--id --task <id> --to <yuan> --from <cur>` | `ga` | **降出价时 ✅** | 强制带 `--from` 防漂移 |
| `plan_roi` | `plan-roi` | `--id <plan_id> --to <roi> --from <cur>` | `ga` | **降 ROI 时 ✅** | 单次降幅 `<= 0.5`、单日降幅 `<= 2` 次、不可破底线 |
| `boost_start` | `boost-start` | `--id --budget --duration --name --target buy\|popularity` | `ga` | ❌ | 预算额外独立，不得高于大计划日预算 |
| `boost_edit` | `boost-edit` | `--id [--task] [--budget] [--duration]` | `beta` | ❌ | 预算+时长同改由 CLI 内部串行防 `8063` |
| `boost_stop` | `boost-stop` | `--id --from <task_id>` | `beta` | **✅ 强制** | 强制带 `--from` 校验当前运行任务 |
| `search_boost_start` | `search-boost-start` | `--id --budget --roi --name` | `beta` | ❌ | 与控成本追投共用每日 2400 调控额度 |
| `search_boost_edit_roi` | `search-boost-edit-roi` | `--id --task --to --from` | `beta` | **降 ROI 时 ✅** | 频繁改 ROI 会失去保障资格 |
| `search_boost_switch` | `search-boost-switch` | `--id --task --to on\|off` | `beta` | **`off` 时 ✅** | 暂停/继续 |
| `heating_create` | `heating-create` | `--mode --name --aweme --budget [--bid] --videos [--spec]` | `beta` | ❌ | 未实盘，首跑强制页面复核 |
| `heating_switch` | `heating-switch` | `--id --to on\|off` | `beta` | **`off` 时 ✅** | — |
| `heating_bid` | `heating-bid` | `--id --to --from` | `beta` | **降出价时 ✅** | **平台规则：单计划每天最多改 2 次出价**（由 `qc_engine` 本地计数硬拦！） |
| `heating_edit` | `heating-edit` | `--id [--videos\|--add-videos\|--remove-videos] [--bid] [--budget]` | `beta` | **降出价时 ✅** | 同上，含 `--bid` 计入当日改价次数 |

---

### 2.3 `tools/live_ops/qc_hook.py`（`PreToolUse` 铁桶沙箱契约）

供 `live_ai` worker 启动 Claude Code 时通过 `--settings` 强制注入（`onFailure: "block"`，参考 `tools/assistant/assist_hook.py`）：

1. **工具白名单**：
   - `Read` / `Grep` / `Glob` / `Edit` / `Write`：将 `file_path` 规范化（防 `../`、大小写、Windows `~1` 短名、`::$DATA` ADS 流、符号链接/目录联接 `oscompat.is_link`）：
     - `Read`/`Grep`/`Glob`：仅允许在 `C:\live-ops-workspace\` 与本任务附件目录 `inbox/job-<id>/` 内；**越界一律 `deny`**；
     - `Edit`/`Write`：仅允许修改 `handbook.md` 与 `sessions/` 下的笔记文件；**严禁修改 `limits.json`、`plans/`、`.locks/`、`qc_ledger.jsonl`（一律 `deny`）**。
   - `Bash` / `PowerShell`：
     - **严禁命令连接符**（`; & | < > $ ( ) \` % ^ \r \n`）；
     - **严禁黑名单关键词**（`.claude-relay`, `.env`, `prm.db`, `webot`, `deepseek.key`, `token`, `dy.mjs`, `--execute`, `commit`, `taskkill`, `schtasks`, `qc_hook`, `limits.json`）；
     - **仅放行精确形式**：`python -X utf8 <绝对路径>/qc_engine.py <subcmd> ...`，且 `<subcmd>` 仅限 `("doctor", "snapshot", "prepare", "ledger")`——**绝对禁止 `commit`**；
     - 其余一切 `python`/`node`/`powershell`/`cmd`/`bash` 调用一律 `deny`。
   - `WebFetch` / `WebSearch` / `Agent`：一律 `deny`（通过 `--disallowedTools` 双重禁用）。
2. **启动参数**：`live_ai` worker 启动 Claude Code 时**禁止使用 `--permission-mode auto`**，改为 `--permission-mode default` + 显式 `--settings` 挂 `PreToolUse: qc_hook.py` + 放行上述白名单工具，确保**零隐式自动审批**。

---

### 2.4 `tools/live_ops/sentinel.py`（主动哨兵契约）

独立常驻/开播期运行进程（不依赖 Claude 进程），状态保存在 `<workspace>/sentinel_state.json`：

| 巡检项 | 周期 / 触发 | 逻辑与防骚扰机制 | 推送方式 |
|---|---|---|---|
| **开播前体检** | 每日 `09:30`（可配）或手动触发 | 调 `qc_engine.py doctor`；通过静默（或发 1 行绿灯），异常立即推送详细原因（含 76/77/79） | `POST /relay/live-push` |
| **15 分钟战报** | 直播中每 15 分钟（仅当主计划状态为 `delivery-ok` 时触发，下播自动停推！） | 调 `qc_engine.py snapshot --fresh --png` 生成竖屏 PNG 战报图 + 200 字精炼摘要 | `POST /relay/live-push`（带 `image_path`） |
| **60 秒止损哨兵** | 直播中每 60 秒 | 扫 `snapshot`：`①` 放量 `cost >= limits.sentinel.nobid_stop_cost_yuan (25)` 且 `orders == 0` → 自动调 `qc_engine.py prepare --action heat_stop` 生成待批卡 `Qxx`；`②` 控成本余额 `< 20%` → 提示补流速；`③` 连续 2 次 76/77/TAB_UNRESPONSIVE → 立刻发告警。同一 `(rule, task_id)` 冷却 **15 分钟**不重复弹卡 | `POST /relay/live-push`（带 `plan_id` 注册进 `live_ops_plans`） |
| **下播自动归档** | 检测到主计划从 `delivery-ok` 转为 `live-room-off` 持续 15 分钟后 | 拉取终版快照，写入 `sessions/YYYY-MM-DD-summary.md` 并推送终版复盘战报图 | `POST /relay/live-push` |

---

### 2.5 Relay HTTP 扩展契约（`src/relay/http.py`）

1. **扩展 `X-Relay-Kinds`**：支持 `admin, prm, live_fast, live_ai`（兼容旧 worker，无影响）。
2. **复用 `POST /relay/jobs/<id>/outfiles?name=<name>`**：放开 `kind in ("prm", "live_fast", "live_ai")` 上传 PNG 报表图（最大 `MAX_OUTFILES = 9`）。
3. **新增 `POST /relay/live-push`**（Bearer Token 鉴权，仅在 `LIVE_OPS_ENABLED=on` 且非 `edge` 端启用）：
   ```json
   // Request
   {
     "source": "sentinel",
     "kind": "report | alert | approval_card",
     "text": "16:15 直播战报摘要（无 1000 字截断，最大 4000 字）",
     "image_path": "C:/live-ops-workspace/reports/snap-20261208-161502.png",
     "plan": { "plan_id": "Q17", "digest": "sha256:...", "action": "heat_stop", "expires_at": 1765182000 }
   }
   ```
   - **硬安全约束**：请求体**不接受任意 `to` / `chat_id` 字段**；收件人由 Bot 侧强制写死：
     - `approval_card` / `alert`：**只发给 `LIVE_OPS_APPROVER_WXID`**（且拒绝发给已登记达人或群）；
     - `report`：发给 `LIVE_OPS_APPROVER_WXID`（当开启 `LIVE_OPS_REPORT_TO_REQUESTERS=on` 时才同步抄送 `LIVE_OPS_REQUESTER_WXIDS`）；
     - `image_path` 强制校验在配置的 `LIVE_OPS_WORKSPACE/reports/` 目录下且后缀为 `.png`/`.jpg`，防止任意文件外发。

---

## 三、`limits.json` 完整 Schema 与 7 道硬代码风控

### 3.1 JSON Schema（Draft 2020-12）

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://webot.local/schemas/live-ops-limits.v1.json",
  "title": "LiveOps Hard Risk Limits",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "version", "account", "runtime", "approval", "budgets",
    "roi_guards", "heating_guards", "fresh_read", "sentinel", "action_maturity"
  ],
  "properties": {
    "version": { "const": 1 },
    "account": {
      "type": "object",
      "additionalProperties": false,
      "required": ["expect_aavid", "expect_shop_id", "cdp_endpoint", "default_live_plan_id"],
      "properties": {
        "expect_aavid": { "type": "string", "pattern": "^[0-9]{6,24}$" },
        "expect_shop_id": { "type": "string", "pattern": "^[0-9]{4,24}$" },
        "cdp_endpoint": { "type": "string", "pattern": "^(http|ws)://127\\.0\\.0\\.1:[0-9]{2,5}(/.*)?$" },
        "default_live_plan_id": { "type": "string", "pattern": "^(|[0-9]{6,24})$" }
      }
    },
    "runtime": {
      "type": "object",
      "additionalProperties": false,
      "required": ["writer_host", "allow_beta_execute", "snapshot_cache_ttl_sec", "write_lock_timeout_sec"],
      "properties": {
        "writer_host": { "type": "string", "minLength": 1 },
        "allow_beta_execute": { "type": "boolean" },
        "snapshot_cache_ttl_sec": { "type": "integer", "minimum": 5, "maximum": 120 },
        "write_lock_timeout_sec": { "type": "integer", "minimum": 5, "maximum": 120 }
      }
    },
    "approval": {
      "type": "object",
      "additionalProperties": false,
      "required": ["approver_wxid", "plan_ttl_sec"],
      "properties": {
        "approver_wxid": { "type": "string", "minLength": 3 },
        "plan_ttl_sec": { "type": "integer", "minimum": 60, "maximum": 900 }
      }
    },
    "budgets": {
      "type": "object",
      "additionalProperties": false,
      "required": [
        "single_nobid_max_yuan", "single_custom_daily_max_yuan",
        "single_boost_max_yuan", "single_search_boost_max_yuan",
        "single_heating_max_yuan", "session_added_budget_cap_yuan",
        "min_custom_budget_to_bid_ratio"
      ],
      "properties": {
        "single_nobid_max_yuan": { "type": "number", "minimum": 100, "maximum": 5000 },
        "single_custom_daily_max_yuan": { "type": "number", "minimum": 100, "maximum": 5000 },
        "single_boost_max_yuan": { "type": "number", "minimum": 100, "maximum": 5000 },
        "single_search_boost_max_yuan": { "type": "number", "minimum": 100, "maximum": 2400 },
        "single_heating_max_yuan": { "type": "number", "minimum": 100, "maximum": 3000 },
        "session_added_budget_cap_yuan": { "type": "number", "minimum": 100, "maximum": 50000 },
        "min_custom_budget_to_bid_ratio": { "type": "number", "minimum": 5.0 }
      }
    },
    "roi_guards": {
      "type": "object",
      "additionalProperties": false,
      "required": ["main_plan_max_drop_per_step", "main_plan_max_drops_per_day", "main_plan_min_roi_floor", "main_plan_max_raise_pct"],
      "properties": {
        "main_plan_max_drop_per_step": { "type": "number", "minimum": 0.05, "maximum": 2.0 },
        "main_plan_max_drops_per_day": { "type": "integer", "minimum": 1, "maximum": 5 },
        "main_plan_min_roi_floor": { "type": "number", "minimum": 1.0 },
        "main_plan_max_raise_pct": { "type": "number", "minimum": 0.01, "maximum": 0.5 }
      }
    },
    "heating_guards": {
      "type": "object",
      "additionalProperties": false,
      "required": ["max_bid_edits_per_plan_per_day", "max_bid_yuan"],
      "properties": {
        "max_bid_edits_per_plan_per_day": { "type": "integer", "minimum": 1, "maximum": 2 },
        "max_bid_yuan": { "type": "number", "minimum": 0.1, "maximum": 20.0 }
      }
    },
    "fresh_read": {
      "type": "object",
      "additionalProperties": false,
      "required": ["enabled", "max_age_sec", "abort_on_new_orders"],
      "properties": {
        "enabled": { "type": "boolean" },
        "max_age_sec": { "type": "integer", "minimum": 1, "maximum": 15 },
        "abort_on_new_orders": { "type": "boolean" }
      }
    },
    "sentinel": {
      "type": "object",
      "additionalProperties": false,
      "required": ["pre_live_check_time", "report_interval_min", "poll_interval_sec", "nobid_stop_cost_yuan", "alert_cooldown_min"],
      "properties": {
        "pre_live_check_time": { "type": "string", "pattern": "^[0-2][0-9]:[0-5][0-9]$" },
        "report_interval_min": { "type": "integer", "minimum": 5, "maximum": 60 },
        "poll_interval_sec": { "type": "integer", "minimum": 30, "maximum": 300 },
        "nobid_stop_cost_yuan": { "type": "number", "minimum": 10, "maximum": 200 },
        "alert_cooldown_min": { "type": "integer", "minimum": 5, "maximum": 60 }
      }
    },
    "action_maturity": {
      "type": "object",
      "additionalProperties": { "enum": ["ga", "beta", "disabled"] }
    }
  }
}
```

### 3.2 推荐生产初始配置（`C:\live-ops-workspace\limits.json`）

```json
{
  "version": 1,
  "account": {
    "expect_aavid": "<填真实千川aavid>",
    "expect_shop_id": "<填真实抖店shop_id>",
    "cdp_endpoint": "http://127.0.0.1:9224",
    "default_live_plan_id": ""
  },
  "runtime": {
    "writer_host": "<Windows计算机名>",
    "allow_beta_execute": false,
    "snapshot_cache_ttl_sec": 20,
    "write_lock_timeout_sec": 30
  },
  "approval": {
    "approver_wxid": "<填你的wxid>",
    "plan_ttl_sec": 300
  },
  "budgets": {
    "single_nobid_max_yuan": 300,
    "single_custom_daily_max_yuan": 500,
    "single_boost_max_yuan": 500,
    "single_search_boost_max_yuan": 300,
    "single_heating_max_yuan": 300,
    "session_added_budget_cap_yuan": 3000,
    "min_custom_budget_to_bid_ratio": 5.0
  },
  "roi_guards": {
    "main_plan_max_drop_per_step": 0.5,
    "main_plan_max_drops_per_day": 2,
    "main_plan_min_roi_floor": 14.0,
    "main_plan_max_raise_pct": 0.10
  },
  "heating_guards": {
    "max_bid_edits_per_plan_per_day": 2,
    "max_bid_yuan": 5.0
  },
  "fresh_read": {
    "enabled": true,
    "max_age_sec": 5,
    "abort_on_new_orders": true
  },
  "sentinel": {
    "pre_live_check_time": "09:30",
    "report_interval_min": 15,
    "poll_interval_sec": 60,
    "nobid_stop_cost_yuan": 25.0,
    "alert_cooldown_min": 15
  },
  "action_maturity": {
    "heat_start_nobid": "ga",
    "heat_start_custom_deal": "ga",
    "heat_start_custom_net_roi": "beta",
    "heat_stop": "ga",
    "heat_switch": "ga",
    "heat_edit_nobid": "ga",
    "heat_edit_custom": "beta",
    "heat_bid": "ga",
    "plan_roi": "ga",
    "boost_start": "ga",
    "boost_edit": "beta",
    "boost_stop": "beta",
    "search_boost_start": "beta",
    "search_boost_edit_roi": "beta",
    "search_boost_switch": "beta",
    "heating_create": "beta",
    "heating_switch": "beta",
    "heating_bid": "beta",
    "heating_edit": "beta"
  }
}
```

### 3.3 7 道硬代码风控判定顺序（`qc_engine.py`）

1. **主机锁与身份校验**：`hostname == writer_host`（非写主机直接退出 `40`）；透传 `--aavid`/`--expect-shop-id`/`--expect-aavid`（不匹配退出 `79`）。
2. **动作成熟度门禁**：查 `action_maturity[action_key]`；`disabled` 退出 `40`；`beta` 且 `allow_beta_execute == false` 时仅允许 `prepare` 预览、拒绝 `commit`（退出 `40`）；放开后强制在回执打标 `requires_page_verify=true`。
3. **财务红线硬检**：
   - 单条预算 `<= single_*_max_yuan`；
   - 本场已执行新增预算 + 本次 `budget_delta_yuan <= session_added_budget_cap_yuan`（从当天 `sessions/YYYY-MM-DD.jsonl` 实时汇总，重启不丢）；
   - 控成本成交追投强制 `budget >= bid * min_custom_budget_to_bid_ratio`（`≥ 5×bid`）；
   - 大计划 `plan_roi` 降幅：`0 < (from - to) <= main_plan_max_drop_per_step`、`to >= main_plan_min_roi_floor`、当日已降次数 `< main_plan_max_drops_per_day`；提幅 `(to - from) / from <= main_plan_max_raise_pct`；
   - 直播加热改出价：`to <= max_bid_yuan` 且该 `plan_id` 当日已改出价次数 `< max_bid_edits_per_plan_per_day (2)`。
4. **乐观并发校验**：带 `--from` 传给 `dy.mjs`；现状已变更由 CLI 返回 `STATE_CONFLICT` 中止。
5. **串行写锁**：独占 `qc_write.lock`（Windows 用 `msvcrt.locking` / 复用 `src/prm/oscompat.py` 文件锁），彻底杜绝 `8063`。
6. **关前实时重读熔断（`pre_close_fresh_read`）**：对 `heat_stop`、`heat_switch(off)`、`boost_stop`、`heating_switch(off)` 及所有降 ROI / 降出价操作，在持有写锁后立刻执行一次单对象直读；若 `orders_now > baseline_metrics.orders`，释放锁并退出 `41`（除非管理员显式发 `强关 Qxx` 带 `--force-close`）。
7. **单次幂等账本**：以 `(plan_id, digest)` 写入 `qc_ledger.jsonl` `claimed` 行后才调用 `--execute`；重复提交直接退出 `42`；非 `VERIFIED_SUCCESS` 绝不重试，标 `uncertain` 交人工核对。

---

## 四、`webot-main` 精确路由与源码改动点

### 4.1 改动总清单（对照当前 `5c56459` 基线）

| 文件 | 改动性质 | 精确位置（当前基线） | 改动摘要 |
|---|---|---|---|
| `src/config.py` & `.env.example` & `src/web/advanced_config.py` | 修改 | `src/config.py:318` 之后 | 新增 `LIVE_OPS_*` 6 个配置字段及校验规则 |
| `src/wechat/burst.py` | 修改 | `MessageBurstBuffer.__init__` (L23)、`_can_buffer` (L123) | 新增可选 `bypass_predicate`，快轨口令与审批码跳过 2.2s 合并 |
| `src/wechat/wcdb_backend.py` | 修改 | `set_private_filter` (L1519)、`_wants_private` (L3043) | 支持叠加多个过滤器 `add_private_filter`，放行 `approver` + `requesters` |
| `src/routing/steps.py` | 修改 | `ROUTE_STEPS` (L201-210) | 在 `persist` 与 `claude_relay` 之间新增 `live_ops` 路由步骤 |
| `src/router.py` & `src/bot.py` | 修改 | `MessageRouter.__init__` (L24)、`Bot.run` (L229-236) | 注入 `LiveOpsService`，装配 `add_private_filter` 与 `burst` 豁免 |
| `src/live_ops/__init__.py`, `store.py`, `commands.py`, `service.py` | **新增** | 新建模块目录 | 投放快慢口令解析、显式审批状态机、双人权责分离、`live_ops.db` |
| `src/relay/store.py` | 修改 | `KINDS` (L51-53)、`add_outfile` (L452)、`claim_next` (L778)、`finish` (L854) | 新增 `LIVE_FAST="live_fast"` / `LIVE_AI="live_ai"`；放行 PNG `outfile`；为 `LIVE_AI` 提供独立 session 键 |
| `src/relay/service.py` & `src/relay/http.py` | 修改 | `outfile` (L589)、`http.py` `do_POST` | 放行 `live_*` 上传 PNG；新增 `POST /relay/live-push` 供哨兵推送图文与审批卡 |
| `tools/claude_relay/worker.py` | 修改 | `ALL_KINDS` (L218)、`LOCK_FILES` (L220)、`do_job` (L1558) | 新增 `do_live_fast_job`（纯 Python）与 `do_live_ai_job`（独立 prompt + `qc_hook.py` 沙箱） |
| `tools/claude_relay/start-live-fast-worker.cmd`, `start-live-ai-worker.cmd` | **新增** | 新建启动脚本 | Windows 独立启动快/慢轨 worker |
| `tools/live_ops/qc_engine.py`, `qc_hook.py`, `sentinel.py`, `render_card.py` | **新增** | 新建核心引擎目录 | 聚合快照、PNG 渲染、7 道硬风控、沙箱钩子、主动哨兵 |

### 4.2 关键路由与状态机细节

#### 1. `src/config.py` 新增配置键
- `LIVE_OPS_ENABLED`：`off`（默认）/ `on`（依赖 `CLAUDE_RELAY=on` 且 `WECHAT_BACKEND != "edge"`）
- `LIVE_OPS_PREFIX`：默认 `"投"`（1–6 字符，无空格，不可与 `CLAUDE_RELAY_PREFIX` 相同）
- `LIVE_OPS_APPROVER_WXID`：审批人唯一 `wxid`（必填，不可为群、不可为已登记达人）
- `LIVE_OPS_REQUESTER_WXIDS`：逗号分隔允许提需求的 `wxid` 列表（默认包含 `LIVE_OPS_APPROVER_WXID`；第二步在此加入 Jason）
- `LIVE_OPS_REPORT_TO_REQUESTERS`：`off`（默认，战报只发我）/ `on`（15 分钟战报同步抄送提需求人）
- `LIVE_OPS_DB`：默认 `"data/live_ops.db"`
- `LIVE_OPS_WORKSPACE`：投放工作区绝对路径（供 `/relay/live-push` 校验 `image_path` 边界）

#### 2. `ROUTE_STEPS` 精确插入点（`src/routing/steps.py:201-210`）
```python
ROUTE_STEPS: tuple[RouteStep, ...] = (
    RouteStep("self_message", self_message, "..."),
    RouteStep("edge", edge, "..."),
    RouteStep("wechat_review", wechat_review, "..."),   # 管理员引用达人草稿/任务 T 仍在最前，零影响
    RouteStep("persist", persist, "..."),               # 投放指令正常入库留痕
    RouteStep("live_ops", live_ops, "直播千川投放快慢双轨与显式审批码（LIVE_OPS_ENABLED=on）"),
    RouteStep("claude_relay", claude_relay, "..."),
    RouteStep("prm", prm, "..."),
    RouteStep("admin_command", admin_command, "..."),
    RouteStep("silence", silence, "..."),
)
```
- **为什么插在这里**：
  - 在 `wechat_review` 之后：管理员引用达人草稿回 `1`/`改`/`执行` 绝不会被 `live_ops` 抢走；
  - 在 `claude_relay` 之前：即使开了 `CLAUDE_RELAY_ONLY=on`，`投 ...` 和 `确认 Q17` 也不会被通用 `cc` 抢走；同时 Jason 若**未加入** `CLAUDE_RELAY_WXIDS`（只加在 `LIVE_OPS_REQUESTER_WXIDS`），他发非投放内容会自动落到 `silence`，**彻底杜绝 Jason 接触 `cc` 或其他任何项目**！

#### 3. `src/live_ops/commands.py` 严格口令文法
- **显式审批码（无需前缀，优先匹配）**：
  - 同意执行：`^(?:确认|执行)\s*#?(Q\d+)$` → 仅 `sender == LIVE_OPS_APPROVER_WXID` 且非语音 (`msg_type != 34`) 放行；
  - 强关复核：`^强关\s*#?(Q\d+)$` → 仅对刚触发退出码 `41` (`FRESH_READ_ABORTED`) 且未过期的关停单放行，透传 `--force-close`；
  - 拒绝取消：`^(?:拒绝|取消)\s*#?(Q\d+)$` → 仅 `approver`（或该单原 `requester`）可取消。
  - **显式拒绝模糊词**：`好的` / `行` / `可以` / `同意`（不带 `Q编号`）一律不匹配，绝不误批。
- **快轨固定口令（须以 `LIVE_OPS_PREFIX` 开头，如 `投 ...`）**：
  - `投 查数` / `投 看数` → `live_fast: snapshot --fresh --png`
  - `投 体检` → `live_fast: doctor`
  - `投 状态` / `投 待批` → Bot 本地查 `live_ops.db` 秒回（不进 worker）
  - `投 新场 [场次名]` → 重置 `live_ai` 会话 + `live_fast: new_session`
  - `投 收场` → `live_fast: close_session`
  - `投 放量 <预算> <时长h> <视频关键词>` → `live_fast: prepare(heat_start_nobid)`
  - `投 关 <#编号|任务ID>` → `live_fast: prepare(heat_stop)`
  - `投 暂停 <#编号|任务ID>` / `投 开启 <#编号|任务ID>` → `live_fast: prepare(heat_switch)`
  - `投 加预算 <#编号|任务ID> <增加额>` → `live_fast: prepare(heat_edit)`
  - `投 改ROI <目标值>` → `live_fast: prepare(plan_roi)`
- **慢轨 AI 参谋**：其余任意以 `LIVE_OPS_PREFIX` 开头的自然语言（如 `投 帮我看下刚才掉流速的原因并出调整单`）→ 投递 `relay.submit(..., kind="live_ai")`，进入独立 AI 参谋通道。

#### 4. `src/live_ops/store.py` SQLite DDL（`data/live_ops.db`）
```sql
CREATE TABLE IF NOT EXISTS live_ops_plans (
    plan_id TEXT PRIMARY KEY,          -- 'Q1', 'Q2', ...
    action TEXT NOT NULL,              -- heat_start / heat_stop / plan_roi ...
    digest TEXT NOT NULL,              -- sha256:...
    requester_chat_id TEXT NOT NULL,   -- 提需求人私聊（如 Jason 或我）
    approver_chat_id TEXT NOT NULL,    -- 审批人私聊（硬绑定 LIVE_OPS_APPROVER_WXID）
    source TEXT NOT NULL,              -- fast | ai | sentinel
    status TEXT NOT NULL,              -- pending | committing | fresh_aborted | done | rejected | expired | failed | uncertain
    card_text TEXT NOT NULL,
    budget_delta REAL NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    expires_at REAL NOT NULL,
    decided_at REAL,
    decided_by TEXT,
    commit_job_id INTEGER,
    result_text TEXT
);
CREATE INDEX IF NOT EXISTS idx_live_plans_status ON live_ops_plans(status, expires_at);

CREATE TABLE IF NOT EXISTS live_ops_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    plan_id TEXT,
    kind TEXT NOT NULL,                -- prepare | approve | reject | fresh_abort | commit_ok | commit_fail | sentinel_alert
    actor TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at REAL NOT NULL
);
```

#### 5. `WcdbBackend` 私聊放行与焦点协同
- `src/wechat/wcdb_backend.py`: 将 `self._private_filter` 升级为列表 `self._private_filters: list[Callable[[str], bool]]`，新增 `add_private_filter(fn)`（保留 `set_private_filter(fn)` 内部追加兼容旧测试），`_wants_private(username)` 返回 `any(fn(username) for fn in self._private_filters)`。
- `src/wechat/burst.py`: `MessageBurstBuffer.__init__` 新增 `bypass: Optional[Callable[[dict], bool]] = None`；在 `_can_buffer` 中若 `self._bypass and self._bypass(message)` 直接返回 `False`，让 `投 ...` 和 `确认 Qxx` **0 毫秒直通**，省去 2.2s 等待。
- **桌面焦点协同**：9224 Chrome 带防休眠参数默认后台静默执行 fetch；若未来个别页面驱动命令需短暂前置窗口，写锁前检查并持有轻量锁文件 `<workspace>/.locks/desktop_focus.lock`，`QuietSend` 检测到该锁时延后 1–2 秒发送普通微信消息，避免抢焦点写错聊天窗口。

---

## 五、分阶段开发与零真钱验收测试矩阵

| 阶段 | 工作内容 | 估算 | 核心验收测试（100% 离线/Mock 或只读，零真钱） |
|---|---|---:|---|
| **M1. 执行内核与沙箱** | `tools/live_ops/qc_engine.py`、`render_card.py`、`qc_hook.py`、`limits.json` 校验器 | 2.5 天 | 单元测试覆盖：① 7 道风控全拦截（超预算、`<5×bid`、ROI 降 `>0.5`、单日第 3 次降 ROI、加热第 3 次改价、`beta` 拒写、非 `writer_host` 拒写 → 全返退出码 `40`）；② 关前重读发现新出单返回 `41`、`--force-close` 放行；③ 重复 `commit` 返回 `42`；④ `qc_hook.py` 拦截 `../.env`、`prm.db`、`dy.mjs --execute`、`python -c`、`qc_engine.py commit` |
| **M2. webot 路由与双轨 Worker** | `src/live_ops/*`、`src/routing/steps.py`、`src/wechat/burst.py`、`wcdb_backend.py`、`src/relay/*`、`worker.py`、两个 `.cmd` 脚本 | 2 天 | 集成测试覆盖：① `投 查数` 跳过 2.2s burst 走 `live_fast` 并回传 PNG；② `确认 Q1` 仅认 `approver` 且拒语音，非 `approver`（模拟 Jason）回 `确认 Q1` 拒绝；③ 回「好的/同意」不误批；④ Jason 仅在 `LIVE_OPS_REQUESTER_WXIDS` 时无法触发 `cc` 或切换项目；⑤ `live_ai` 运行中发 `live_fast` 零阻塞；⑥ 现有 `PRM_WECHAT_REVIEW` 与 `cc` 测试零回归 |
| **M3. 主动哨兵与实机演练** | `tools/live_ops/sentinel.py`、`start-live-sentinel.cmd`、Windows 9224 Chrome 配置与非直播演练 | 1.5 天 | ① 模拟放量 `cost=26, orders=0` 触发 1 次审批卡推送且 15 分钟冷却内不重复推；② 模拟退出码 `76/77/79` 秒级告警并暂停写；③ Windows 实机跑通 9224 `doctor` → `投 查数` PNG 回传 → `投 放量` 预览 → `拒绝 Q1` |
| **合计** | 完整生产级交付（含全套单测与演练） | **6 天** | 全程不跑真实 `--execute`；首场直播仅对 `ga` 命令开放，Mac 电脑同步只读兜底 |

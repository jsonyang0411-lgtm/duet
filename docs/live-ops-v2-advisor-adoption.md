# LiveOps v2 参谋思考框架与大模型采用率统计方案

> **适用基线**：`feat/live-ops-v2`（`e6f0c3d` 之后），建立在 `docs/live-ops-v2-design.md` 之上。
> **核心原则**：
> 1. **不写死固定打法与业务阈值**：运营打法与经验教训继续由团队在 `<workspace>/handbook.md` 与每场复盘里持续沉淀；钱的硬红线只在 `<workspace>/limits.json`。参谋按**通用千川全域直播投放分析逻辑**给诊断与建议，并优先参考 `<workspace>/handbook.md` 中已沉淀的经验。
> 2. **零侵入与向后兼容**：对 `duet-colleague-main` 上同事全部现有文件保持 0 行改动；新增 `advice` 表在既有 `live_ops.db` 上通过 `CREATE TABLE IF NOT EXISTS` 无损升级，不破坏已有 `approvals` 记录与 `live_watch.json`。
> 3. **编号与权限物理隔离**：参谋建议编号为 `A1..An`，审批待批卡编号仍为 `Q1..Qn`；新增的记录/标记建议工具全部属于本地只读/记账级（`LOCAL`），绝不触碰千川写操作，也不改变显式审批红线。
> 4. **客观可对比**：所有建议均记录当时使用的 `model`（来自 `live_ops.provider` / `agent.provider`），支持横向对比 Kimi、Claude 等不同模型的真实采用率。

---

## 一、需求背景与目标

当前实机已打通微信高清看图、快轨口令、硬风控与千川查数，但在运营日常使用中仍有两块短板：
1. **参谋偏被动“念数”**：当运营发截图或问盘面（尤其是附带「先不要出单 / 只读分析」）时，模型往往只复述消耗和 ROI，缺乏**盘面诊断 → 原因思考 → 下一步可执行建议**的主动推演。
2. **缺少大模型采用率量化闭环**：运营无法统计模型一共给了多少条建议、自己实际采纳了多少条、拒绝原因是什么，也难以用数据对比 Kimi 与 Claude 哪个更适合做直播参谋。

本方案拆分为 **Phase 1（参谋思考与建议输出框架）** 与 **Phase 2（自动建议台账、采用率查询与下播复盘归档）** 两步实施，每步独立可测、可上线。

---

## 二、Phase 1：参谋主动思考与建议框架

### 2.1 目标行为
每次运营在直播专群看盘、甩截图、问状态或咨询策略时（**即使明确说了「只读分析 / 先不要出单」**），参谋都不再只念原始数字，而是固定按三段给出有主见的参谋回复：
1. **① 盘面诊断**：先给核心结论——整体消耗/成交/净 ROI 走势，主计划自身与追投的贡献结构，谁在拉高效率、谁在空烧预算。
2. **② 原因思考**：基于通用千川全域投放逻辑推断背后原因（例如：主计划消耗占比偏弱/过强、单条素材点击或转化断层、放量空烧拖累整体净 ROI、控本限流跑不动、大计划 ROI 目标与当前转化脱节、刚起量尚需观察等）；若 `<workspace>/handbook.md` 里已有过往场次记录或经验，结合引用，**但不自行编造未写入的死阈值**。
3. **③ 下一步建议**：明确给出 **1–3 条具体可执行的动作建议**（包括明确建议「先观望不动」也算一条有效建议），写清「建议做什么 + 为什么 + 预期效果/风险」：
   - 若运营说了「只读 / 先不出单 / 别建单」：**不调用** `live_prepare_*` 工具，仅用文字给出建议（待 Phase 2 接入后可调用 `live_record_advice` 记入台账）；
   - 若运营明确要求操作或执行提案：先调用 `live_prepare_*` 出真实 `Qxx` 待批卡，由程序附在末尾。

### 2.2 改动范围（Phase 1）
- **`src/live_ops/playbook.md`**：
  - 新增「## 看盘思考与建议框架」章节，明确上述三段式输出结构与「通用千川全域分析视角」（结构拆解、增量变化、素材效率、追投分组健康度、观望 vs 调整权衡），严禁写死固定业务阈值（如“低于 30% 必停”这类经验阈值留给运营后续写入 `handbook.md`）。
  - 保留既有权限红线、术语词典（叠投 / 铺底 / 控本 / 重建）与手机微信排版铁律（禁用 Markdown 表格、`#` 标题、`**` 加粗与代码块；单条建议简短精炼）。
  - 明确「只读分析 ≠ 不给建议」：禁止因为用户说「不要出单」就只念数不给判断。
- **`src/live_ops/advisor.py`**：
  - `RULES` 与 `system_prompt()` 对齐上述三段式要求；
  - `system_prompt()` 读取 `<workspace>/handbook.md` 之外，若 `<workspace>/sessions/` 下存在最近 1 份 `*-summary.md` 复盘，按长度截断（如 ≤1500 字）作为只读参考上下文提示给参谋（或提示参谋按需调用 `live_read_note` 查阅），避免塞爆上下文；
  - 不改变现有工具集、不改动 `scrub_model_text()` 伪造卡防线。
- **`tests/test_live_ops_v2_watch.py`**：
  - 补充 `system_prompt()` 断言：包含三段式思考框架要求、不包含硬编码业务打法阈值、正确拼入 `handbook.md` 与最近复盘摘要且安全截断。

---

## 三、Phase 2：自动建议台账与大模型采用率统计

### 3.1 核心口径设计（防失真、零歧义）

#### 1. 计数粒度：按「1 次建议动作」计，不按卡片张数膨胀
- 单条提案 `live_prepare_action`（如 `plan_roi`、`heat_stop`、`heat_edit`）→ 记 **1 条**建议，关联 `plan_ids = ["Q1"]`。
- 组合叠投 `live_prepare_stack`（同 `group_id = "stack-Q1"`，含 2–6 张卡）→ 合并记 **1 条**建议，关联 `group_id` 与全部 `plan_ids`。
- 组合重建 `live_prepare_rebuild`（同 `group_id = "rebuild-Q1"`，含关停 + 新建 2 张卡）→ 合并记 **1 条**建议，关联 `group_id` 与 `[stop_id, start_id]`。
- 纯口头文字建议（未出 `Qxx` 卡，如只读看图建议、观望建议）→ 参谋调 `live_record_advice` 记 **1 条**建议（`plan_ids = []`）。

#### 2. 状态定义与自动同步规则
每条建议的 `status` 取值严格限定为 5 种：

| 状态 | 含义 | 带 `Qxx` 卡的自动判定规则（以 `approvals` 实况为准） | 纯口头建议的判定方式 |
|---|---|---|---|
| `adopted` | 已采纳 | 单卡 `executed`；重建组关停与新建均 `executed`；叠投组至少 1 张 `executed`（部分执行时 `note` 自动标注 `部分采纳 m/n`） | 运营发 `采纳 A1 [原因]` 或口语反馈由参谋调 `live_mark_advice` |
| `rejected` | 明确未采纳 | 单卡 `rejected`/`cancelled`；重建组任一张被 `rejected`/`cancelled`；叠投组全部 `rejected`/`cancelled` | 运营发 `不采纳 A1 [原因]` 或口语反馈由参谋调 `live_mark_advice` |
| `expired` | 超时未处理 | 无任何 `executed`/`rejected`/`cancelled`/`failed`，且全部关联卡均已超过 `expires_ts` 仍为 `pending` | 隔日或超过 24 小时仍未反馈（统计口径可单独列 `pending` / `expired`，不与主动拒绝混淆） |
| `failed` | 已确认但执行未成 | 运营确认了但平台返回 `failed`（或重建关停成功但新建失败/被拦），单独列示，不冤枉成「运营不采纳」 | — |
| `pending` | 待批 / 待反馈 | 仍在有效期内待批，或口头建议尚未收到运营反馈 | 刚登记尚未标记 |

#### 3. 采用率公式（双口径同时展示）
- **净采用率**（核心质量指标，反映运营明确表态时的认可度）：
  $$\text{净采用率} = \frac{\text{adopted}}{\text{adopted} + \text{rejected}}$$
- **综合采用率**（含超时未理会，反映实际落地转化）：
  $$\text{综合采用率} = \frac{\text{adopted}}{\text{adopted} + \text{rejected} + \text{expired}}$$
- 分母为 0 时显示 `—`（绝不除零或显示 `0%` 误导）。
- 统计同时给出 **总计**、**按来源拆解（出卡提案 vs 口头建议）**、**按模型拆解（`model` 字段，如 `kimi-k3.1-pro` vs `claude-*`）** 与 **按分类拆解**。

### 3.2 数据库 Schema（`src/live_ops/store.py`）

在 `<workspace>/live_ops.db` 的 `_SCHEMA` 中新增 `advice` 表（兼容老库自动建表）：

```sql
CREATE TABLE IF NOT EXISTS advice (
    advice_id TEXT PRIMARY KEY,           -- A1, A2, ...（按自增序号生成，与 Q1..Qn 物理隔离）
    day TEXT NOT NULL,                    -- 北京时间 YYYY-MM-DD
    created_at TEXT NOT NULL,             -- ISO 8601 (+08:00)
    updated_at TEXT NOT NULL,             -- 最近状态更新时间
    model TEXT NOT NULL DEFAULT '',       -- 记录当时 settings.provider["model"]
    kind TEXT NOT NULL DEFAULT 'verbal',  -- 'proposal'（带 Qxx 卡）| 'verbal'（纯口头建议）
    category TEXT NOT NULL DEFAULT '其他', -- 止损 / 叠投 / 铺底 / 控本 / 调ROI / 起量 / 搜索 / 观望 / 其他
    summary TEXT NOT NULL,                -- 一句话建议摘要（≤120 字）
    rationale TEXT NOT NULL DEFAULT '',   -- 核心依据/思考理由（≤300 字）
    group_id TEXT NOT NULL DEFAULT '',    -- 关联 approvals.group_id（叠投/重建组）
    plan_ids_json TEXT NOT NULL DEFAULT '[]', -- JSON 数组，如 ["Q1"] 或 ["Q1","Q2"]
    status TEXT NOT NULL DEFAULT 'pending',   -- pending / adopted / rejected / expired / failed
    note TEXT NOT NULL DEFAULT ''         -- 运营采纳/拒绝原因或自动同步说明
);
CREATE INDEX IF NOT EXISTS advice_day ON advice(day);
CREATE INDEX IF NOT EXISTS advice_model ON advice(model);
```

`LiveStore` 新增方法（全部复用 `self._lock` 与 `self._closed` 安全防护）：
- `next_advice_id() -> str`：原子生成递增 `A1`、`A2`…（按已有最大数字 + 1）。
- `record_advice(*, day, model, kind, category, summary, rationale="", group_id="", plan_ids=()) -> dict`：写入并返回新记录。
- `get_advice(advice_id: str) -> Optional[dict]`：按 `A<n>`（大小写不敏感归一为 `A<n>`）读取单条建议。
- `mark_advice(advice_id: str, status: str, note: str = "") -> Optional[dict]`：更新 `status`（仅允许 `adopted` / `rejected` / `expired` / `failed` / `pending`）与 `note`、`updated_at`；若记录不存在返回 `None`。
- `sync_proposal_advice(now_ts: Optional[float] = None) -> int`：扫描 `kind='proposal'` 且 `status='pending'` 的记录，对照 `approvals` 表与 `expires_ts` 自动同步最终状态（`adopted` / `rejected` / `expired` / `failed`）。每次审批执行后及查询采用率前调用，保证状态实时准确且幂等。
- `list_advice(day: Optional[str] = None, limit: int = 50) -> List[dict]`：列出某日或最近建议（自动先跑 `sync_proposal_advice()`）。
- `adoption_stats(day: Optional[str] = None) -> dict`：先跑 `sync_proposal_advice()`，返回结构化统计：
  - `scope`（当日日期或 `"all"`）、`total`、`adopted`、`rejected`、`expired`、`failed`、`pending`、`net_rate`、`overall_rate`；
  - `by_kind`（`proposal` / `verbal`）；
  - `by_model`（每个模型名各自的计数与双采用率）；
  - `by_category`（每个建议分类各自的计数与双采用率）。

### 3.3 参谋接入（`src/live_ops/advisor.py` + `src/live_ops/playbook.md`）

1. **带 `Qxx` 卡提案自动登记（代码强制，防模型漏记）**：
   - `_prepare_one()`、`_stack()`、`_rebuild()` 在登记 `approvals` 成功后，由代码自动调用 `self.store.record_advice(...)`：
     - `model = str(self.settings.provider.get("model") or "")`；
     - `kind = "proposal"`；
     - `category` 按 `action` / 名称自动映射（`heat_stop` → `止损`、`stack` → `叠投`、`rebuild` → `重建`、`plan_roi` → `调ROI`、`boost_*` → `起量`、`search_boost_*` → `搜索`、`heat_start` 控本 → `控本` / 铺底 → `铺底` / 放量 → `叠投` 等）；
     - `summary` 取待批卡核心对象与参数摘要；
     - `group_id` 与 `plan_ids` 准确关联。
   - 注意：仅对 `source == "ai"` 的提案登记（快轨运营自己手敲的指令和哨兵机械触发的止损不计入大模型采用率，避免污染 AI 统计！）。
2. **纯口头建议新增 2 个 `LOCAL` 工具（无千川写权限）**：
   - `live_record_advice`：参数 `category`（枚举）、`summary`（必填）、`rationale`（可选）。仅当本轮给出了明确口头建议且**未**为该建议出 `Qxx` 待批卡时调用；返回 `{"advice_id": "A3", ...}`。程序同时将本轮新建的纯口头 `advice_id` 简短提示在末尾（如 `📝 已记入参谋建议台账：A3（采纳回「采纳 A3」，未采纳回「不采纳 A3 原因」）`），不伪造也不混淆 `Qxx` 卡。
   - `live_mark_advice`：参数 `advice_id`（如 `A3`）、`outcome`（`adopted` | `rejected`）、`note`（可选，记录运营给出的原因）。当运营口语反馈某条口头建议采纳与否时调用。
   - 补充守卫：对已有 `Qxx` 卡的 `kind='proposal'` 建议，禁止模型通过 `live_mark_advice` 篡改其状态（必须以真实审批结果为准）。
3. **更新 `TOOL_NAMES` 与 `playbook.md`**：
   - 在 `playbook.md` 写明两条极简规则：① 给了明确但未出卡的建议时调 `live_record_advice` 记一笔（同一轮最多记 3 条核心建议，不把寒暄和纯数据复述记成建议）；② 运营口语说某条建议采纳/不采纳时调 `live_mark_advice` 回填结果和原因。

### 3.4 快轨口令与隔离（`src/live_ops/commands.py` + `src/live_ops/watch.py`）

新增纯代码快轨口令（零 LLM、毫秒响应，兼容 `投 ` 前缀与空格容错）：
- **`采用率`**（默认展示「今日 + 累计」两段汇总，以及按模型拆分对比）；
- **`采用率 全部`**（只看全周期汇总 + 按模型 + 按分类拆解）；
- **`采用率 <YYYY-MM-DD>`**（看指定日期的汇总与明细）；
- **`采纳 A<n> [原因]`** / **`不采纳 A<n> [原因]`**：直接标记纯口头建议为 `adopted` / `rejected` 并记录原因（若目标 `A<n>` 是 `kind='proposal'` 带卡建议，提示「A<n> 关联待批单 Qx，状态以实际审批结果为准」而不允许手工覆盖）。

安全隔离红线：
- `parse_approval()` 继续**只认 `Q<n>`**，严禁让 `A<n>` 进入 `execute_approval()`；
- `execute_approval()` 每次处理完审批后顺手调用 `store.sync_proposal_advice()` 实时刷新建议台账；
- `handle_fast_command_is_known()` 同步纳入 `采用率`、`采纳`、`不采纳`；
- `HELP_TEXT` 增补一行：`· 采用率 / 采纳 A1 [原因] / 不采纳 A1 [原因]`。

### 3.5 下播自动复盘归档（`src/live_ops/sentinel.py`）

在 `Sentinel._summary_md()` 末尾追加 `## 大模型建议与采用率` 章节：
1. **当日汇总**：总建议数、已采纳、已拒绝、已过期、执行未成、待反馈、净采用率、综合采用率（并分 `出卡提案` / `口头建议` 展示）。
2. **累计按模型对比**（直接从 `store.adoption_stats(day=None)["by_model"]` 读取）：一张 Markdown 表列出每个 `model` 的累计建议数、采纳数、拒绝数、过期数、净采用率、综合采用率。
3. **当日建议明细表**：`| 编号 | 时间 | 模型 | 类型 | 分类 | 关联单号 | 摘要 | 结果 | 备注 |`，直接作为运营团队复盘沉淀打法的原始记录。

---

## 四、实施里程碑与验收标准

### Phase 1：参谋主动思考与建议框架
- **修改文件**：`src/live_ops/playbook.md`、`src/live_ops/advisor.py`、`tests/test_live_ops_v2_watch.py`（共 3 个文件）。
- **验收标准**：
  1. `Advisor.system_prompt()` 包含「① 盘面诊断 → ② 原因思考 → ③ 下一步建议」三段框架与「只读分析也须给思考和建议」要求，且不含硬编码业务打法阈值。
  2. `<workspace>/sessions/` 下存在近期 `*-summary.md` 时，安全截断注入参考（缺文件或超长均不报错）。
  3. 既有防伪造卡清洗与工具白名单（10 个工具，无 `commit` / Bash）100% 保持通过。
  4. `.venv/bin/python -m pytest tests/test_live_ops_engine.py tests/test_live_ops_v2_watch.py tests/test_live_ops_v2_sentinel.py tests/test_agent_watch_cards.py -q` 全量通过。

### Phase 2：自动建议台账、采用率查询与下播复盘归档
- **修改文件**：`src/live_ops/store.py`、`src/live_ops/advisor.py`、`src/live_ops/playbook.md`、`src/live_ops/commands.py`、`src/live_ops/watch.py`、`src/live_ops/sentinel.py`、新增 `tests/test_live_ops_v2_adoption.py`（并按需补 `tests/test_live_ops_v2_watch.py` / `tests/test_live_ops_v2_sentinel.py`）。
- **验收标准**：
  1. **老库无损升级**：对仅有 `approvals` 表的既有 `live_ops.db` 打开 `LiveStore`，自动建 `advice` 表且旧审批单 0 丢失。
  2. **提案自动记账与组合合并**：`advisor` 调单条提案、3 条叠投、2 张重建各只记 1 条 `advice`（`source='fast'` / `sentinel` 绝不混入）；单卡/重建/叠投（含部分采纳、全拒、超时过期、平台执行失败）状态自动同步 100% 准确。
  3. **口头建议与快轨闭环**：`live_record_advice` / `live_mark_advice` 正常工作，禁止篡改带卡提案；快轨 `采用率` / `采用率 全部` / `采用率 YYYY-MM-DD` / `采纳 A1 理由` / `不采纳 A1 理由` 零 LLM 正常响应；`A1` 绝不进入 `Qxx` 审批执行。
  4. **按模型拆解**：向 `live_ops.db` 写入 `kimi-k3.1-pro` 与 `claude-sonnet` 两个模型的建议记录，`采用率` 输出与下播 `sessions/<日期>-summary.md` 均能准确分别算出两个模型的净采用率与综合采用率。
  5. 全套 `pytest` 含新增 `tests/test_live_ops_v2_adoption.py` 全部通过；`git diff --name-only duet-colleague-main` 同事现有文件仍为 0 改动；不执行任何真实千川 `--execute`。

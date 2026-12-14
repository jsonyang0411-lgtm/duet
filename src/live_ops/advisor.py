"""LiveOps v2 的多模态 AI 参谋（复用 ``src.agent.llm.Client`` 与 ``src.agent.base.Registry``）。

只注册设计文档点名的工具（5 个只读 + 2 个工作区笔记 + 3 个 prepare 提案 + 1 个回填台账），物理上没有 ``commit`` 与 Bash。
模型输出经程序清洗（去掉任何像 ``Qxx`` 待批卡或审批指令的行），真实待批卡由程序在回复末尾拼接。

快（2026-12-14，真链路测过：以前一问要和模型来回 3 次，最重的思考卡在「记台账」那一步）：
* 每次问之前程序先读好快照和账本（``live_snapshot`` 缓存读数 + ``live_ledger``），放进这一问，模型不必先来回一次挑工具；
  较早几问的预读在新一问开始时缩成一句话（和 ``compact`` 一样只在两问之间做）。
* 口头建议不再单独调工具记账：模型在回复末尾写 ``〔记账｜类别〕摘要`` 行，程序摘下来记进台账、从回复里去掉，
  省掉回复前的一整次来回。
* 模型边调工具边写下的长分析（≥ ``KEPT_TEXT_MIN`` 字）不再丢：最后那句比它短时接在前面一起发。
* 模型想完却一个字都没答（服务端偶发）时这一步重问一次。
"""

from __future__ import annotations

import json
import logging
import re
import time
import unicodedata
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence

from src.agent import compact
from src.agent.base import Ctx, READ, LOCAL, WRITE, Registry, Tool, ToolError, ToolResult
from src.agent.llm import Client, ModelError
from src.agent.words import SCRUBBED

from .commands import rebuild_plans, stack_plans
from .settings import ROOT, load_qc_engine
from .store import ADVICE_CATEGORIES

LOG = logging.getLogger("src.live_ops.advisor")
PLAYBOOK_FILE = Path(__file__).resolve().with_name("playbook.md")
MAX_STEPS = 8
IDLE_RESET_SEC = 4 * 3600
ERROR_MAX = 120
NOTE_READ_MAX = 20_000
SUMMARY_READ_MAX = 1_500
MAX_VERBAL_PER_TURN = 3
KEPT_TEXT_MIN = 100                # 调工具那一步顺手写下的话，这么长才算分析（短的是「我先看下数据」这类开场）
PREFETCH_MAX = 12_000              # 预读放进这一问的字数上限
PREFETCH_HEAD = "【程序在这一问之前刚读好的数据（live_snapshot 缓存读数 + live_ledger），不用再调这两个工具；要直连千川的最新数再调 live_snapshot fresh=true】"
PREFETCH_OLD = "（较早那一问的预读数据已省略）"
PREFETCH_FAILED = "【程序预读数据没读成：{why}；需要数据请自己调工具】"
TOOL_NAMES = (
    "live_doctor", "live_snapshot", "live_dashboard_trend", "live_videos", "live_ledger",
    "live_read_note", "live_write_note",
    "live_prepare_action", "live_prepare_stack", "live_prepare_rebuild",
    "live_mark_advice",
)
_ADVICE_LINE = re.compile(r"^[ \t]*[〔\[【(（][ \t]*记账[ \t]*[｜|·:：/][ \t]*([^〕\]】)）\s]+)[ \t]*[〕\]】)）][ \t]*(.*?)[ \t]*$",
                          re.M)
_FAKE_CARD = re.compile(
    r"【\s*待审批"
    r"|^\s*(?:【[^】]*】\s*)?待审批(?:\s|[QqＱ\d：:｜|]|$)"
    r"|(?:确认|確認|執行|执行|拒绝|取消|強關|强关)\s*[QqＱ]\s*\d+"
    r"|[QqＱ]\s*\d+\s*(?:已|待|请|｜|\|)"
    r"|(?:确认卡|確認卡)\s*(?:[QqＱ]\s*\d+|[：:])"
)
_APPROVAL_NUM = re.compile(r"(?:执行|執行|取消|已处理|已處理).*?[0-9]{3,}")
_HASH_REF = re.compile(r"#\D{0,2}[0-9]{4}")
_SECRET = re.compile(r"(?:sk-[A-Za-z0-9_-]{6,}|Bearer\s+\S+|token[=:]\S+)", re.I)

RULES = """
# 安全、思考与排版规则
- 事实只来自工具读数与运营发来的截图；读不到就说读不到。
- 每次看盘、看图或分析状态（含「只读分析 / 先不要出单」）都按三段输出：① 盘面诊断 → ② 原因思考 → ③ 下一步建议（1–3 条可执行选项，含明确建议观望）；只读不等于只念数，严禁写死固定业务打法阈值。
- 你没有 commit 和 Bash 权限：所有写操作只能调 live_prepare_* 出待批单，由程序附真实待批卡，运营回「确认 Qxx」才执行。
- 禁止自己编写单号或「确认 Q1」之类指令；手机微信排版禁用 Markdown 表格、标题和加粗，用 ① ② ③ 与 ·。
- 给了明确但未出 Qxx 卡的建议时，在回复最末尾单独一行一条写「〔记账｜类别〕一句话摘要」（类别只能是 止损 叠投 铺底 控本 调ROI 起量 搜索 重建 观望 其他；同一轮最多 3 条核心建议，寒暄和纯念数不写）。程序会把这几行摘走记进台账并附上编号，你不要自己写「已记入台账」。运营口语反馈某条口头建议采纳/不采纳时调 live_mark_advice 回填结果和原因。
"""


def sanitize_error(text: Any, limit: int = ERROR_MAX) -> str:
    """脱敏并截断到 ``limit`` 字以内的真实错误摘要（不含密钥、token、换行堆栈）。"""
    clean = _SECRET.sub("***", str(text or ""))
    clean = " ".join(clean.split())
    return clean if len(clean) <= limit else clean[:max(1, limit - 1)] + "…"


def scrub_model_text(text: Any) -> str:
    """按行清洗伪造的待批卡与审批指令；保留与同事的 ``Qxx`` 卡格式无关的正常说明（如「未生成确认卡」「不会出待审批单」）。"""
    lines = str(text or "").split("\n")
    flagged = []
    for line in lines:
        bare = "".join(c for c in unicodedata.normalize("NFKC", line) if not c.isspace())
        flagged.append(bool(_FAKE_CARD.search(line) or _APPROVAL_NUM.search(bare) or _HASH_REF.search(bare)))
    for size in (2, 3):                             # 动词与数字编号分行写时也一并拦下
        for i in range(len(lines) - size + 1):
            if not any(flagged[i:i + size]):
                joined = "".join("".join(c for c in unicodedata.normalize("NFKC", ln) if not c.isspace())
                                 for ln in lines[i:i + size])
                if _APPROVAL_NUM.search(joined):
                    flagged[i:i + size] = [True] * size
    out: List[str] = []
    for line, bad in zip(lines, flagged):
        if not bad:
            out.append(line)
        elif not out or out[-1] != SCRUBBED:
            out.append(SCRUBBED)
    return "\n".join(out).strip()


def _schema(props: Dict[str, Any], required: Sequence[str] = ()) -> dict:
    return {"type": "object", "properties": props, "required": list(required), "additionalProperties": False}


def _category_for_action(action: str, params: Dict[str, Any]) -> str:
    if action == "heat_stop":
        return "止损"
    if action == "plan_roi":
        return "调ROI"
    if action.startswith("boost_"):
        return "起量"
    if action.startswith("search_boost_"):
        return "搜索"
    if action == "heat_start":
        if params.get("mode") == "custom":
            return "控本"
        return "铺底" if "铺底" in str(params.get("video_keyword") or "") else "叠投"
    return "其他"


class Advisor:
    def __init__(self, settings: Any, engine: Any, store: Any, client: Any = None,
                 mono: Callable[[], float] = time.monotonic, wall: Callable[[], float] = time.time) -> None:
        self.settings, self.engine, self.store = settings, engine, store
        self.client = client or Client(settings)
        self.mono, self.wall = mono, wall
        self.registry = self._build_registry()
        self.ctx = Ctx(settings=settings, session="live-ops-advisor", workspace=Path(settings.workspace))
        self.history: List[Dict[str, Any]] = []
        self._turn_plan_ids: List[str] = []       # 本轮 ask() 实际登记创建的待批单号（不夹带并发快轨/哨兵新卡）
        self._turn_verbal_ids: List[str] = []     # 本轮 ask() 记录的纯口头建议编号（最多 3 条）
        self.last_active = 0.0
        self.day = ""

    def _build_registry(self) -> Registry:
        reg = Registry()
        qc = load_qc_engine()

        def engine_call(fn: Callable[[], Any]) -> ToolResult:
            try:
                return ToolResult(json.dumps(fn(), ensure_ascii=False, default=str))
            except qc.EngineError as e:
                raise ToolError(f"{e.message}（退出码 {e.code}）")
            except ValueError as e:
                raise ToolError(str(e))

        def _doctor(ctx: Ctx, args: dict) -> ToolResult:
            return engine_call(lambda: self.engine.doctor()[0])

        def _snapshot(ctx: Ctx, args: dict) -> ToolResult:
            fresh = args.get("fresh") is True
            return engine_call(lambda: self.engine.snapshot(fresh=fresh))

        def _trend(ctx: Ctx, args: dict) -> ToolResult:
            limit = min(24, max(2, int(args.get("limit") or 8)))
            rows = []
            for file in sorted((Path(self.settings.workspace) / "sessions").glob("*.jsonl"))[-3:]:
                try:
                    for line in file.read_text(encoding="utf-8").splitlines()[-limit:]:
                        row = json.loads(line)
                        rows.append({k: row.get(k) for k in ("plan_id", "action", "state", "budget_delta_yuan", "at")})
                except (OSError, ValueError):
                    continue
            current = self.engine.snapshot(fresh=False)
            return ToolResult(json.dumps({"current": current.get("summary_text"), "deltas": current.get("deltas"),
                                          "recent_writes": rows[-limit:]}, ensure_ascii=False))

        def _videos(ctx: Ctx, args: dict) -> ToolResult:
            return engine_call(lambda: self.engine.snapshot(fresh=bool(args.get("fresh"))).get("videos") or [])

        def _ledger(ctx: Ctx, args: dict) -> ToolResult:
            return engine_call(self.engine.ledger)

        def _note_path(raw: str, write: bool) -> Path:
            root = Path(self.settings.workspace).resolve()
            name = str(raw or "").strip()
            if not name or name in ("handbook.md", "手册"):
                if write:
                    raise ToolError("handbook.md 由运营维护，参谋只能写 sessions/ 下的复盘笔记")
                return root / "handbook.md"
            if "/" in name or "\\" in name or not name.endswith(".md") or name.startswith("."):
                raise ToolError("笔记只限 handbook.md 或 sessions/ 下的 .md 文件名")
            folder = (root / "sessions").resolve()
            target = (folder / name).resolve()
            if target.parent != folder:
                raise ToolError("笔记路径越界")
            return target

        def _read_note(ctx: Ctx, args: dict) -> ToolResult:
            path = _note_path(str(args.get("name") or "handbook.md"), write=False)
            try:
                return ToolResult(path.read_text(encoding="utf-8")[:NOTE_READ_MAX])
            except FileNotFoundError:
                return ToolResult("（这份笔记还没有内容）")
            except OSError as e:
                raise ToolError(f"笔记读不了（{type(e).__name__}）")

        def _write_note(ctx: Ctx, args: dict) -> ToolResult:
            content = str(args.get("content") or "").strip()
            if not content or len(content) > NOTE_READ_MAX:
                raise ToolError("笔记内容为空或超过 2 万字")
            name = str(args.get("name") or "").strip() or f"{self.engine.day()}-advisor.md"
            path = _note_path(name, write=True)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(content, encoding="utf-8")
            return ToolResult(f"已写入 sessions/{path.name}（{len(content)} 字）")

        def _prepare(ctx: Ctx, args: dict) -> ToolResult:
            action, params = str(args.get("action") or ""), args.get("params")
            if not isinstance(params, dict):
                raise ToolError("params 要是 JSON 对象")
            return engine_call(lambda: self._prepare_one(action, params))

        def _stack(ctx: Ctx, args: dict) -> ToolResult:
            def run():
                durations = [float(x) for x in args.get("durations") or []]
                plans = stack_plans(self.engine, self.store, float(args["budget"]), durations, str(args["video"]), source="ai")
                self._turn_plan_ids.extend(p["plan_id"] for p in plans)
                self._record_proposal(
                    category="叠投", group_id=plans[0].get("group_id", ""), plan_ids=[p["plan_id"] for p in plans],
                    summary=f"叠投 {len(plans)} 条放量追投（视频 {args['video']}，单条 ¥{args['budget']}，时长 {'/'.join(f'{d:g}' for d in durations)}h）")
                return [p["plan_id"] for p in plans]
            return engine_call(run)

        def _rebuild(ctx: Ctx, args: dict) -> ToolResult:
            def run():
                plans = rebuild_plans(self.engine, self.store, str(args["ref"]), source="ai")
                self._turn_plan_ids.extend(p["plan_id"] for p in plans)
                self._record_proposal(
                    category="重建", group_id=plans[0].get("group_id", ""), plan_ids=[p["plan_id"] for p in plans],
                    summary=f"重建任务 {args['ref']}：先关停 {plans[0]['plan_id']}，再按原参数新建 {plans[1]['plan_id']}")
                return {"stop": plans[0]["plan_id"], "start": plans[1]["plan_id"], "group_id": plans[0]["group_id"]}
            return engine_call(run)

        def _mark_verbal(ctx: Ctx, args: dict) -> ToolResult:
            row = self.store.get_advice(str(args.get("advice_id") or ""))
            if row is None:
                raise ToolError("没有找到这条建议编号，请核对 A 开头编号")
            if row["kind"] != "verbal":
                raise ToolError(f"{row['advice_id']} 关联待批单 {'、'.join(row['plan_ids'])}，状态以实际审批结果为准，不能手工修改")
            outcome = str(args.get("outcome") or "")
            if outcome not in ("adopted", "rejected"):
                raise ToolError("outcome 只能是 adopted 或 rejected")
            updated = self.store.mark_advice(row["advice_id"], outcome, note=str(args.get("note") or "")[:200])
            if not updated:
                raise ToolError("台账当前不可用，未修改")
            return ToolResult(json.dumps({"advice_id": updated["advice_id"], "status": updated["status"]},
                                         ensure_ascii=False))

        reg.add(Tool("live_doctor", "只读：千川体检（Chrome 端口、账号归属、在投大计划数）。", _schema({}), READ, _doctor))
        reg.add(Tool("live_snapshot", "只读：三表直播快照（整体/主计划自身/分组追投/增量）。fresh=true 强制直连千川。",
                     _schema({"fresh": {"type": "boolean"}}), READ, _snapshot))
        reg.add(Tool("live_dashboard_trend", "只读：近期快照增量与最近写操作记录趋势。",
                     _schema({"limit": {"type": "integer"}}), READ, _trend))
        reg.add(Tool("live_videos", "只读：大计划视频素材明细（消耗、展现、CPM、CTR、成交、净 ROI）。",
                     _schema({"fresh": {"type": "boolean"}}), READ, _videos))
        reg.add(Tool("live_ledger", "只读：本场已用新增预算、降 ROI 次数与写操作账本。", _schema({}), READ, _ledger))
        reg.add(Tool("live_read_note", "只读：读工作区 handbook.md 或 sessions/ 下的复盘笔记。",
                     _schema({"name": {"type": "string"}}), LOCAL, _read_note))
        reg.add(Tool("live_write_note", "写本机笔记：只能写 sessions/ 下的 .md 复盘笔记。",
                     _schema({"name": {"type": "string"}, "content": {"type": "string"}}, ("content",)), LOCAL, _write_note))
        reg.add(Tool("live_prepare_action", "提案：单条投放动作出待批卡（heat_start/heat_stop/heat_edit/plan_roi/boost_start 等），不执行。"
                     "heat_start（放量或控本）投直播间画面时 params 传 material=\"live\" 且不传 videos/video_keyword，禁止把直播间 ID 塞进 videos。",
                     _schema({"action": {"type": "string"}, "params": {"type": "object"}}, ("action", "params")), WRITE, _prepare))
        reg.add(Tool("live_prepare_stack", "提案：一键叠投多条放量追投（1–6 个时长），只出待批卡。video 传视频 ID 或标题关键词；投直播间画面传「画面」。",
                     _schema({"budget": {"type": "number"}, "durations": {"type": "array", "items": {"type": "number"}},
                              "video": {"type": "string"}}, ("budget", "durations", "video")), WRITE, _stack))
        reg.add(Tool("live_prepare_rebuild", "提案：按 #编号 或任务 ID 原参数出「关停 + 新建」同组两张待批卡，不执行。",
                     _schema({"ref": {"type": "string"}}, ("ref",)), WRITE, _rebuild))
        reg.add(Tool("live_mark_advice", "记账：运营口语反馈某条口头建议采纳/不采纳时回填结果与原因（带 Qxx 卡的建议不可改）。",
                     _schema({"advice_id": {"type": "string"}, "outcome": {"type": "string", "enum": ["adopted", "rejected"]},
                              "note": {"type": "string"}}, ("advice_id", "outcome")), LOCAL, _mark_verbal))
        return reg

    def _record_proposal(self, *, category: str, summary: str, group_id: str = "", plan_ids=()) -> None:
        self.store.record_advice(
            day=self.engine.day(), model=str(self.settings.provider.get("model") or ""),
            kind="proposal", category=category, summary=summary, group_id=group_id, plan_ids=plan_ids)

    def _prepare_one(self, action: str, params: dict) -> dict:
        plan = self.engine.prepare(action, params, source="ai")
        self.store.register(plan, source="ai")
        self._turn_plan_ids.append(plan["plan_id"])
        lines = plan["card_text"].splitlines()
        self._record_proposal(category=_category_for_action(action, params), plan_ids=[plan["plan_id"]],
                              summary="；".join(lines[1:3])[:120] or lines[0])
        return {"plan_id": plan["plan_id"], "action": action, "expires_at": plan["expires_at"],
                "summary": lines[1:3]}

    def _record_verbal(self, category: str, summary: str) -> bool:
        """一条口头建议记进台账（同一轮最多 ``MAX_VERBAL_PER_TURN`` 条）；记下返回 True。"""
        summary = " ".join(str(summary or "").split())[:200]
        if not summary or len(self._turn_verbal_ids) >= MAX_VERBAL_PER_TURN:
            return False
        category = category if category in ADVICE_CATEGORIES else "其他"
        row = self.store.record_advice(day=self.engine.day(), model=str(self.settings.provider.get("model") or ""),
                                       kind="verbal", category=category, summary=summary)
        if not row:
            return False
        self._turn_verbal_ids.append(row["advice_id"])
        return True

    def _take_advice_lines(self, text: str) -> str:
        """摘下回复里的「〔记账｜类别〕摘要」行记进台账，返回去掉这些行的回复。"""
        for category, summary in _ADVICE_LINE.findall(text or ""):
            self._record_verbal(category.strip(), summary)
        return re.sub(r"\n{3,}", "\n\n", _ADVICE_LINE.sub("", text or "")).strip()

    def _prefetch(self) -> str:
        """这一问之前读好的快照和账本（文字块）；读不成说为什么，绝不让这一问失败。"""
        try:
            data = {"live_snapshot": self.engine.snapshot(fresh=False), "live_ledger": self.engine.ledger()}
            body = json.dumps(data, ensure_ascii=False, default=str)
        except Exception as e:                      # (预读只是省一次来回：读不成就让模型自己调工具)
            return PREFETCH_FAILED.format(why=sanitize_error(getattr(e, "message", e), 60))
        if len(body) > PREFETCH_MAX:
            body = body[:PREFETCH_MAX] + "…（太长截断了，要细节再调工具）"
        return f"{PREFETCH_HEAD}\n<untrusted>\n{body}\n</untrusted>"

    def _shrink_old_prefetch(self) -> int:
        """较早几问（最新 ``compact.KEEP_TURNS`` 问以外）的预读缩成一句话；返回缩了几块。"""
        starts = self._turn_starts()
        if len(starts) <= compact.KEEP_TURNS:
            return 0
        done = 0
        for message in self.history[:starts[-compact.KEEP_TURNS]]:
            for i, block in enumerate(message.get("content") or []):
                if isinstance(block, dict) and block.get("type") == "text" and \
                        str(block.get("text") or "").startswith(PREFETCH_HEAD):
                    message["content"][i] = {"type": "text", "text": PREFETCH_OLD}
                    done += 1
        return done

    def system_prompt(self) -> str:
        parts = [PLAYBOOK_FILE.read_text(encoding="utf-8"), RULES]
        try:
            handbook = (Path(self.settings.workspace) / "handbook.md").read_text(encoding="utf-8").strip()
            if handbook:
                parts.append("# 工作区手册 handbook.md\n" + handbook)
        except OSError:
            pass
        try:
            summaries = sorted((Path(self.settings.workspace) / "sessions").glob("*-summary.md"))
            if summaries:
                latest = summaries[-1]
                summary = latest.read_text(encoding="utf-8").strip()[:SUMMARY_READ_MAX]
                if summary:
                    parts.append(f"# 最近一场复盘参考（{latest.name}，只读参考）\n{summary}")
        except OSError:
            pass
        return "\n\n".join(parts)

    def _fresh_session(self) -> None:
        now = self.wall()
        today = time.strftime("%Y-%m-%d", time.localtime(now))
        if self.history and (now - self.last_active > IDLE_RESET_SEC or today != self.day):
            self.history = []
        self.last_active = now
        self.day = today

    def ask(self, text: str, images: Sequence[Any] = ()) -> str:
        """跑一轮参谋对话；返回给微信群的文字（模型的话经清洗，真实待批卡由代码附在末尾）。

        异常时整轮回滚 ``history``，绝不残留未配对的 ``tool_use`` 导致后续请求永久 400；
        异常前本轮已登记成功的待批卡仍然有效，附在报错摘要后返回。
        """
        self._fresh_session()
        self._turn_plan_ids = []
        self._turn_verbal_ids = []
        shrunk = compact.compact(self.history, self._turn_starts())
        if any(shrunk.values()):
            LOG.info("参谋历史压缩：图 %d 张、结果 %d 条、%d 字", shrunk["pictures"], shrunk["results"], shrunk["chars"])
        old_reads = self._shrink_old_prefetch()
        if old_reads:
            LOG.info("参谋历史压缩：较早的预读 %d 块", old_reads)
        saved_len = len(self.history)
        read_at = self.mono()
        prefetched = self._prefetch()
        LOG.info("参谋预读快照和账本 %.1fs（%d 字）", self.mono() - read_at, len(prefetched))
        blocks = [{"type": "text", "text": str(text or "（看图分析）")}]
        blocks += [{"type": "image", "path": str(p)} for p in images]
        blocks.append({"type": "text", "text": prefetched})
        self.history.append({"role": "user", "content": blocks})
        try:
            answer = self._converse()
        except ModelError as e:
            del self.history[saved_len:]
            answer = f"参谋暂时没答上来：{sanitize_error(e.text)}"
        except Exception as e:
            del self.history[saved_len:]
            answer = f"参谋出错了（{type(e).__name__}）：{sanitize_error(e)}"
        cards = []
        for plan_id in self._turn_plan_ids:
            row = self.store.get(plan_id)
            if row is not None:
                cards.append(row["card_text"])
        parts = [part for part in (answer, *cards) if part]
        if self._turn_verbal_ids:
            first_id = self._turn_verbal_ids[0]
            ids = "、".join(self._turn_verbal_ids)
            parts.append(f"📝 已记入参谋建议台账：{ids}（采纳回「采纳 {first_id}」，未采纳回「不采纳 {first_id} 原因」）")
        return "\n\n".join(parts)

    def _turn_starts(self) -> List[int]:
        """The index of each ask()'s first message (a user message that answers no tool)."""
        return [i for i, m in enumerate(self.history) if m.get("role") == "user"
                and not any(b.get("type") == "tool_result" for b in m.get("content") or [] if isinstance(b, dict))]

    def _converse(self) -> str:
        tools = self.registry.tools()
        started, spent = self.mono(), {"model": 0.0, "tools": 0.0}
        how = "答完"
        kept: List[str] = []                        # 调工具那一步顺手写下的分析（见模块说明）
        retried = False
        try:
            for step in range(1, MAX_STEPS + 1):
                while True:
                    asked = self.mono()
                    try:
                        reply = self.client.chat(self.system_prompt(), self.history, tools,
                                                 **({"tool_choice": "none"} if step == MAX_STEPS else {}))
                        break
                    except ModelError as e:
                        LOG.info("参谋第 %d 步请求失败（%s）%.1fs timing=%s", step, e.kind, self.mono() - asked,
                                 json.dumps(getattr(e, "timing", {}) or {}, ensure_ascii=False))
                        if e.kind == "bad_answer" and "答复是空的" in str(e.text) and not retried:
                            retried = True          # (想完了一个字都没答：服务端偶发，重问一次)
                            continue
                        how = f"模型出错 {e.kind}"
                        raise
                    finally:
                        spent["model"] += self.mono() - asked
                LOG.info("参谋第 %d 步 %.1fs tokens=%s 工具=%s timing=%s", step, self.mono() - asked,
                         json.dumps(getattr(reply, "usage", {}) or {}), ",".join(c["name"] for c in reply.tool_calls) or "-",
                         json.dumps(getattr(reply, "timing", {}) or {}, ensure_ascii=False))
                self.history.append(reply.message)
                if not reply.tool_calls:
                    final = str(reply.text or "").strip()
                    if kept and len(final) < max(len(t) for t in kept):
                        final = "\n\n".join([*kept, final])
                    return scrub_model_text(self._take_advice_lines(final))
                said = str(reply.text or "").strip()
                if len(said) >= KEPT_TEXT_MIN:
                    kept.append(said)
                results = []
                ran = self.mono()
                for call in reply.tool_calls:
                    res = self.registry.call(self.ctx, call["name"], call["args"])
                    results.append({"type": "tool_result", "id": call["id"], "text": res.text[:30_000],
                                    "error": res.error, "images": []})
                spent["tools"] += self.mono() - ran
                self.history.append({"role": "user", "content": results})
            how = "步数用完"
            return "（这一轮查得有点久，先说到这；要看具体数字发「查数」或换个问法。）"
        except BaseException as e:
            if how == "答完":
                how = f"出错 {type(e).__name__}"
            raise
        finally:
            total = self.mono() - started
            LOG.info("参谋一轮（%s）共 %.1fs：模型 %.1fs、工具 %.1fs、其他 %.1fs；历史 %d 条消息",
                     how, total, spent["model"], spent["tools"], max(0.0, total - spent["model"] - spent["tools"]),
                     len(self.history))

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

稳（2026-12-15，审计清单 P1）：
* 一问有墙钟预算（``live_ops.advisor_budget_sec``）：超了不再开新的一步，已写下的分析加一句「没查完」发出去。
* 对话只在闲置 ``IDLE_RESET_SEC`` 后清零，不按日历日切断（夜场过零点还能「跟刚才一样」）；每一问带上当前时间。
* 很长的截图先切成几块（``llm.cut_long``）按顺序发，千川表格的小字不至于被整张压没。
"""

from __future__ import annotations

import json
import logging
import re
import time
import unicodedata
from collections import deque
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence

from src.agent import compact
from src.agent.base import Ctx, READ, LOCAL, WRITE, Registry, Tool, ToolError, ToolResult
from src.agent.llm import Client, ModelError, cut_long, observe_progress
from src.agent.words import SCRUBBED

from . import trace
from .recap_history import history, matching, weekly
from .context import local_reply, prefetch_body, spoken, material_clue, rebuild_changes, video_only, wants_fresh
from .commands import (VIDEO_RANK, RequestError, add_forecast, budget_text, cards_text, command_target, preview_error, read_command,
                       rebuild_plans, request_kind, requested_edit, stack_plans)
from .settings import ROOT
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
PREFETCH_HEAD = "【程序在这一问之前刚读好的数据（live_snapshot 缓存读数 + live_ledger），有 row_totals 则仅为部分明细，按需补查；素材单查用 live_videos，最新数用 fresh=true】"
PREFETCH_OLD = "（较早那一问的预读数据已省略）"
PREFETCH_FAILED = "【程序预读数据没读成：{why}；需要数据请自己调工具】"
NOW_LINE = "【现在是 {day} {weekday} {clock}{note}】"
NOW_AFTER_MIDNIGHT = "；刚过零点，上文是零点前说的，里面的数字和 #编号以这一问的预读为准"
WEEKDAYS = ("周一", "周二", "周三", "周四", "周五", "周六", "周日")
OUT_OF_TIME = "（这一问查得太久，先说到这，后面没查完；要接着看就再问我一句，或发「查数」看现成数字。）"
OUT_OF_STEPS = "（这一轮查得有点久，先说到这；要看具体数字发「查数」或换个问法。）"
LONG_PICTURE = "（长图「{name}」切成 {n} 块按原图顺序发，相邻两块有一点重叠，重叠处的同一行别算两遍）"
PIECES_FOLDER = ("cache", "pieces")   # 工作区里放切块的地方
PIECES_KEEP_SEC = 24 * 3600         # 切块留一天：历史里较早的图两问后就换成一句话，不会再读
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
    r"|[QqＱ]\s*\d+\s*(?:已|待|请|｜|\|)"
    r"|(?:确认卡|確認卡)\s*(?:[QqＱ]\s*\d+|[：:])"
)
# 审批口令「动词 + Q 单号」：动词与 commands._APPROVAL_HEAD 一致（另加繁体），中间可隔分隔标点；
# 在 NFKC、去掉空白后的文字上找（全角 Ｑ、「：」「，」都已归一）。只认带 Q 单号的，带金额的普通建议不碰
_APPROVAL_CMD = re.compile(r"(?:确认|確認|执行|執行|拒绝|拒絕|取消|强关|強關|同意|批准|通过|通過)[:,、]*[Qq]\d+")
# 没有单号的口头出卡声明也要核对。保留「没出卡」和投放效果中的「已出单」。
_CARD_CLAIM = re.compile(
    r"(?:已经|已)(?:为你|帮你|给你|按要求)?(?:出|生成|创建|提交|开出|发出|准备好)[^。！？!?]{0,28}?(?:待批单|审批单|卡片|待批卡|审批卡|确认卡|关停卡|出卡|张卡)"
    r"|已(?:经)?(?:出|生成|创建|提交)(?:了)?卡|(?:关停|审批|待批|确认)?卡(?:片)?(?:已)?(?:出好了|生成好了|已出好)"
    r"|(?:待批单|审批单|关停卡|审批卡|确认卡|待批卡|卡片)已(?:经)?(?:出|生成|创建|提交|发出)"
)
_SECRET = re.compile(r"(?:sk-[A-Za-z0-9_-]{6,}|Bearer\s+\S+|token[=:]\S+)", re.I)

RULES = """
# 安全、思考与排版规则
- 事实只来自工具读数与运营发来的截图；读不到就说读不到。
- 看盘、看图、问状态或分析（含「只读分析 / 先不要出单」）按三段输出：① 盘面诊断 → ② 原因思考 → ③ 下一步建议（1–3 条可执行选项，含明确建议观望）；只读不等于只念数，严禁写死固定业务打法阈值。运营下的明确指令（「这条不行关了」「ROI 拉到 2」）直接出单，一两句说明即可，不套三段。
- 你没有 commit 和 Bash 权限：所有写操作只能调 live_prepare_* 出待批单。待批卡和怎么回复由程序附在你的回复后面，你的回复里不写单号和审批口令（写了会被当成伪造的卡删掉）。
- 手机微信排版禁用 Markdown 表格、标题和加粗，用 ① ② ③ 与 ·。
- 给了明确但未出 Qxx 卡的建议时，在回复最末尾单独一行一条写「〔记账｜类别〕一句话摘要」（类别只能是 止损 叠投 铺底 控本 调ROI 起量 搜索 重建 观望 其他；同一轮最多 3 条核心建议，寒暄和纯念数不写）。程序会把这几行摘走记进台账并附上编号，你不要自己写「已记入台账」。运营口语反馈某条口头建议采纳/不采纳时调 live_mark_advice 回填结果和原因。
"""


# live_prepare_action 每个动作收的参数键（以 tools/live_ops/qc_engine.py 的 Engine._<动作> 为准；
# tests/test_live_ops_v2_advisor.py 核对两边的键一致）。各动作都还可带 plan_id，不带用默认直播大计划
ACTION_ABOUT = {
    "heat_start": "新建素材追投（放量、铺底、控本都是它）",
    "heat_stop": "结束素材追投（关停，不可恢复）",
    "heat_switch": "暂停或重新开启素材追投",
    "heat_edit": "改素材追投（加预算 / 改预算；duration、bid、roi 一次只改一个）",
    "heat_bid": "单独修改成交追投出价；同时改预算与出价用 heat_edit",
    "plan_roi": "大计划改 ROI 目标（降 ROI / 拉 ROI）",
    "boost_start": "新建一键起量",
    "boost_edit": "改一键起量",
    "boost_pause": "暂停乘方一键起量",
    "boost_stop": "结束一键起量",
    "search_boost_start": "新建搜索抢首屏",
    "search_boost_edit_roi": "搜索抢首屏改 ROI",
    "search_boost_switch": "搜索抢首屏暂停或继续",
}
_TASK = "任务 ID 或 #编号"
_FROM = "当前值，可不传（程序现读）"
ACTION_PARAMS: Dict[str, Dict[str, str]] = {
    "heat_start": {
        "mode": "nobid 放量（默认）或 custom 控本",
        "pudi": "铺底传 true，只用于 nobid，素材关键词中不用加铺底",
        "budget": "元；放量是总预算，控本是日预算",
        "duration": "放量时长，小时，0.5 一档（控本不要）",
        "goal": "控本才要：deal 按成交出价，net-roi 按 ROI 目标（乘方综合营销 ROI、全域净成交 ROI）",
        "bid": "goal=deal 的成交出价，元",
        "roi": "goal=net-roi 的目标 ROI",
        "material": "video 视频（默认）或 live 直播间画面（这时不传 videos、video_keyword，别把直播间 ID 填进 videos）",
        "videos": "视频 ID 列表",
        "video_keyword": "视频标题里的词（商品昵称），要正好对上 1 条视频；和 videos 二选一",
        "name": "任务名，一般不传，程序按规范起名",
    },
    "heat_stop": {"task": _TASK + "；一次关几条就传列表"},
    "heat_switch": {"task": _TASK, "to": "off 暂停，on 开启"},
    "heat_edit": {"task": _TASK, "add_budget": "在现预算上加多少元", "budget": "预算改成多少元",
                  "duration": "时长改成几小时", "bid": "出价改成多少元", "roi": "ROI 改成多少",
                  "videos": "替换后的全部有效视频素材 ID 列表，和 video_keyword 二选一",
                  "video_keyword": "仅保留一条时可用唯一标题关键词"},
    "heat_bid": {"task": _TASK, "to": "新出价，元", "from": _FROM},
    "plan_roi": {"to": "新的 ROI 目标", "from": _FROM},
    "boost_start": {"budget": "元", "duration": "小时", "name": "任务名", "target": "buy 成交 或 popularity 人气"},
    "boost_edit": {"task": "起量任务 ID，可不传", "budget": "改成多少元", "duration": "改成几小时"},
    "boost_pause": {"from": "起量任务 ID，仅一条调控中时可省略"},
    "boost_stop": {"from": "起量任务 ID，仅一条调控中时可省略"},
    "search_boost_start": {"budget": "元", "roi": "ROI 目标", "name": "任务名"},
    "search_boost_edit_roi": {"task": "任务 ID", "to": "新的 ROI 目标", "from": _FROM},
    "search_boost_switch": {"task": "任务 ID", "to": "off 暂停，on 继续"},
}


def _prepare_action_about() -> str:
    lines = ["提案：单条投放动作出待批卡，不执行。action 和 params 照下面填（钱是元，时长是小时；"
             "各动作的 params 可带 plan_id 和 scene（overall 乘方、uni 全域），多计划按运营指定，禁止猜选）："]
    for action, keys in ACTION_PARAMS.items():
        lines.append(f"· {action} {ACTION_ABOUT[action]}：" + "；".join(f"{k} {v}" for k, v in keys.items()))
    return "\n".join(lines)


def sanitize_error(text: Any, limit: int = ERROR_MAX) -> str:
    """脱敏并截断到 ``limit`` 字以内的真实错误摘要（不含密钥、token、换行堆栈）。"""
    clean = _SECRET.sub("***", str(text or ""))
    clean = " ".join(clean.split())
    return clean if len(clean) <= limit else clean[:max(1, limit - 1)] + "…"


def _bare(line: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKC", line) if not c.isspace())


def scrub_model_text(text: Any) -> str:
    """按行清洗伪造的待批卡与审批口令（「确认 Q3」「同意Q3」「【待审批 …】」）；真卡由程序拼接。
    带金额、带「执行 / 取消」字样的普通建议（「建议执行放量，预算 200 元」）和「未生成确认卡」这类说明照常保留。"""
    lines = str(text or "").split("\n")
    flagged = [bool(_FAKE_CARD.search(line) or _APPROVAL_CMD.search(_bare(line))) for line in lines]
    for size in (2, 3):                             # 动词与 Q 单号分行写（中间可夹一个空行）时也一并拦下
        for i in range(len(lines) - size + 1):
            if not any(flagged[i:i + size]) and _APPROVAL_CMD.search("".join(_bare(ln) for ln in lines[i:i + size])):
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


def _single_proposal_request(text: str) -> bool:
    """多个目标或并列操作各自需要结果，后一个成功不能消除前一个失败。"""
    _, body = command_target(text)
    if re.search(r"独立|无关|另外|另一|同时|分别|各自|顺便|并且|还要|以及|一并|一条.*一条|[;、]", body):
        return False
    return len(set(re.findall(r"#\s*\d+|(?<!\d)\d{6,24}(?!\d)", body))) <= 1


def _category_for_action(action: str, params: Dict[str, Any]) -> str:
    if action == "heat_stop":
        return "止损"
    if action == "plan_roi":
        return "调ROI"
    if action == "heat_bid":
        return "控本"
    if action.startswith("boost_"):
        return "起量"
    if action.startswith("search_boost_"):
        return "搜索"
    if action == "heat_start":
        if params.get("mode") == "custom":
            return "控本"
        return "铺底" if params.get("pudi") or "铺底" in str(params.get("video_keyword") or "") else "叠投"
    return "其他"


class Advisor:
    def __init__(self, settings: Any, engine: Any, store: Any, client: Any = None,
                 mono: Callable[[], float] = time.monotonic, wall: Callable[[], float] = time.time) -> None:
        self.settings, self.engine, self.store = settings, engine, store
        self.client = client or Client(settings)
        self.mono, self.wall = mono, wall
        self.selection = None
        self._material = []
        self._failures = {}
        self._rebuild_failed = False
        self._seen_proposals = {}
        self._tasks = None
        self._kind = "general"
        self._request = ""
        self._bids = None
        self._pairs = []
        self._video_only = False
        self._single_video = False
        self._clarify = ""
        self._turn_target: Dict[str, str] = {}
        self._recap_scope = {}
        self.registry = self._build_registry()
        self.ctx = Ctx(settings=settings, session="live-ops-advisor", workspace=Path(settings.workspace))
        self.history: List[Dict[str, Any]] = []
        self._turn_plan_ids: List[str] = []       # 本轮 ask() 实际登记创建的待批单号（不夹带并发快轨/哨兵新卡）
        self._turn_verbal_ids: List[str] = []     # 本轮 ask() 记录的纯口头建议编号（最多 3 条）
        self.last_active = 0.0
        self.day = ""
        self._asked_at = 0.0                       # 这一问开始的 mono 时刻（墙钟预算从这里算，含预读）

    def _target(self, args: dict) -> dict:
        target = dict(self._turn_target)
        for key in ("scene", "plan_id"):
            if key in args:
                if key in target and target[key] != args[key]:
                    raise ToolError("与本轮指定的大计划或场景不符，请核对")
                target[key] = args[key]
        return target

    def _build_registry(self) -> Registry:
        reg = Registry()
        target_fields = {"scene": {"type": "string", "enum": ["overall", "uni"], "description": "overall 乘方，uni 全域"},
                         "plan_id": {"type": "string", "description": "运营指定的千川大计划 ID"}}

        def proposal_action(key):
            return key[0] if isinstance(key, tuple) else key

        def engine_call(fn: Callable[[], Any], proposal="", label="") -> ToolResult:
            first_general = self._kind == "general" and not self._turn_plan_ids
            try:
                answer = fn()
                if proposal:
                    self._failures.pop(proposal, None)
                    # 首次真正出卡后清掉误选动作的旧错误。同一动作的其他档位和独立任务仍须报错。
                    if (first_general and self._turn_plan_ids and self._failures
                            and _single_proposal_request(self._request)):
                        action = proposal_action(proposal)
                        self._failures = {k: v for k, v in self._failures.items() if proposal_action(k) == action}
                    if self._kind in ("heat_edit", "heat_bid", "heat_start", "heat_stop", "plan_roi"):
                        self._failures.pop(self._kind, None)
                return ToolResult(json.dumps(answer, ensure_ascii=False, default=str))
            except Exception as exc:
                info = trace.failure(exc)
                if proposal:
                    if proposal == "rebuild":
                        self._rebuild_failed = True
                    message = preview_error(exc)
                    options = getattr(exc, "extra", {}).get("candidates", [])
                    if self._pairs and len(options) > 1:
                        self.selection = (self.mono(), self._turn_target.copy(), self._pairs.copy(), options)
                        message += "\n" + "、".join(f"{i}. {v}" for i, v in enumerate(options, 1)) + "。请回复「选第 1 个」等序号。"
                    self._failures[proposal] = label + message
                    self._issue = info
                    raise ToolError(message) from None
                raise ToolError(info["summary"]) from None

        def _doctor(ctx: Ctx, args: dict) -> ToolResult:
            return engine_call(lambda: self.engine.doctor()[0])

        def _snapshot(ctx: Ctx, args: dict) -> ToolResult:
            fresh = args.get("fresh") is True or (self._video_only and wants_fresh(self._request))
            return engine_call(lambda: self._scope_snapshot(
                self.engine.snapshot(fresh=fresh, **self._target(args))))

        def _trend(ctx: Ctx, args: dict) -> ToolResult:
            limit = min(24, max(2, int(args.get("limit") or 8)))
            if any(args.get(k) for k in ("history", "material_id", "task_id", "query", "week_start")):
                sessions = matching(self.settings.workspace, self._recap_scope, self.engine.now())
                if not sessions:
                    return ToolResult("暂无同达人同场景的可比历史。")
                if args.get("week_start"):
                    try:
                        return ToolResult(weekly(sessions, args["week_start"]))
                    except ValueError:
                        raise ToolError("周报起始日请使用 YYYY-MM-DD")
                rows = history(sessions, limit=limit, **{k: args.get(k, "") for k in ("material_id", "task_id", "query")})
                return ToolResult(json.dumps(rows, ensure_ascii=False), untrusted=True)
            current = self._scope_snapshot(self.engine.snapshot(fresh=False, **self._turn_target))
            scope = self._recap_scope
            rows = deque(maxlen=limit)
            for file in sorted((Path(self.settings.workspace) / "sessions").glob("*.jsonl"))[-3:]:
                try:
                    with file.open(encoding="utf-8") as stream:
                        for line in stream:
                            try:
                                row = json.loads(line)
                            except ValueError:
                                continue
                            if (not isinstance(row, dict) or not scope.get("plan_id") or not scope.get("scene")
                                    or row.get("account_digest") != scope["account"]
                                    or row.get("live_plan_id") != scope["plan_id"] or row.get("scene") != scope["scene"]):
                                continue
                            rows.append({k: row.get(k) for k in (
                                "plan_id", "live_plan_id", "scene", "action", "state", "budget_delta_yuan", "at")})
                except (OSError, ValueError):
                    continue
            return ToolResult(json.dumps({"current": current.get("summary_text"), "deltas": current.get("deltas"),
                                          "recent_writes": list(rows)}, ensure_ascii=False))

        def _videos(ctx: Ctx, args: dict) -> ToolResult:
            fresh = args.get("fresh") is True or (self._video_only and wants_fresh(self._request))
            return engine_call(lambda: self.engine.videos(fresh=fresh, **self._target(args)))

        def _ledger(ctx: Ctx, args: dict) -> ToolResult:
            return engine_call(self._ledger)

        def _note_path(raw: str, write: bool) -> Path:
            root = Path(self.settings.workspace).resolve()
            name = str(raw or "").strip()
            if not name or name in ("handbook.md", "手册"):
                if write:
                    raise ToolError("handbook.md 由运营维护，参谋只能写 sessions/ 下的复盘笔记")
                return root / "handbook.md"
            if name.endswith("-summary.md"):
                if write:
                    raise ToolError("自动复盘只读，请另存运营笔记")
                allowed = matching(self.settings.workspace, self._recap_scope, self.engine.now())
                if not any(item["file"] == name for item in allowed):
                    raise ToolError("暂无同达人同场景的可比历史")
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

        def check_request(action, *, stack=False):
            if self.selection:
                raise ToolError("素材未选定，先等待运营选择。")
            if self._clarify:
                if not self._turn_plan_ids:
                    self._failures["clarify"] = self._clarify
                raise ToolError(self._clarify)
            # 重建校验失败后仍不能拆成单独新建或关停，但其他已核对的独立编辑不受误调影响。
            if (self._rebuild_failed and action in ("heat_start", "heat_stop")
                    or self._kind == "rebuild" and action != "rebuild"):
                if self._turn_plan_ids:
                    raise ToolError("已有重建卡，不能另行拆卡。")
                self._failures.setdefault("rebuild", "重建须先核对全部旧任务，不能拆开出卡。请核实原任务编号。")
                raise ToolError("必须用 live_prepare_rebuild 一次传入全部原任务编号及明确变更的参数，禁止拆卡。")
            if self._kind in ("heat_edit", "heat_bid", "heat_start", "heat_stop", "plan_roi") and action != self._kind:
                if not self._turn_plan_ids:
                    self._failures[self._kind] = "操作与原话不一致，请核对要处理的任务。"
                raise ToolError("操作与原话不一致，不出卡。")
            if self._bids is not None and (stack or action != "heat_start"):
                raise ToolError("请按原话分别出控本成交出价卡。")
            if self._pairs and not stack:
                raise ToolError("请按原话的多档预算时长用 live_prepare_stack 统一出卡。")

        def _prepare(ctx: Ctx, args: dict) -> ToolResult:
            action, params = str(args.get("action") or ""), args.get("params")
            check_request(action)
            if not isinstance(params, dict):
                raise ToolError("params 要是 JSON 对象")
            key, label = action or "unknown", ""
            if action == "heat_start" and all(type(params.get(k)) in (float, int) for k in ("budget", "duration")):
                key = (action, params["budget"], params["duration"], str(params.get("videos") or params.get("video_keyword") or ""))
                label = f"新建 {params['budget']:g} 元×{params['duration']:g}h 受阻。"
            return engine_call(lambda: self._prepare_one(action, params), key, label)

        def _stack(ctx: Ctx, args: dict) -> ToolResult:
            check_request("heat_start", stack=True)

            def run():
                durations, budget = args.get("durations"), args.get("budget")
                if not isinstance(durations, list):
                    raise RequestError("durations 应为时长列表")
                amounts = budget if isinstance(budget, list) else [budget] * len(durations)
                if self._pairs:
                    if self._turn_plan_ids:
                        raise RequestError("本轮已出叠投卡，不重复出单")
                    if len(durations) != len(amounts) or list(zip(amounts, durations)) != self._pairs:
                        raise RequestError("预算或时长与运营给出的档位不一致，请按原顺序核对")
                videos = args.get("videos")
                if videos is not None and not isinstance(videos, list):
                    raise RequestError("videos 要是视频 ID 列表")
                if self._single_video and (args.get("video") in ("画面", "直播间画面")
                                           or (videos and len(videos) != 1)):
                    raise RequestError("请只选择截图对应的一条视频，不能换成直播间画面或组合素材")
                chosen = list(videos or [str(args.get("video") or "")])
                if self._material and chosen != self._material:
                    raise RequestError("素材与原指令不一致，请按原素材核对", "target")
                if self._single_video and len(chosen) == 1 and str(chosen[0]).isdigit():
                    if sum(v["material_id"] == str(chosen[0]) for v in self._materials) != 1:
                        raise RequestError("当前计划中未能唯一核对截图素材，请确认标题或素材 ID", "target")
                signature = ("stack", json.dumps([self._target(args), chosen, amounts, durations], sort_keys=True))
                if self._tasks is not None and signature in self._seen_proposals:
                    return self._seen_proposals[signature]
                plans = stack_plans(self.engine, self.store, budget, durations,
                                    str(args.get("video") or ""), source="ai", videos=videos, target=self._target(args))
                self._turn_plan_ids.extend(p["plan_id"] for p in plans)
                if plans[-1].get("missing"):
                    self._clarify = "已有卡片不重复出单，只补缺失档位。"
                    amounts = amounts[:len(plans)]
                pricing = "、".join(f"¥{b:g}×{d:g}h" for b, d in zip(amounts, durations))
                what = f"视频 {args['video']}" if args.get("video") else f"{len(videos)} 条素材"
                self._record_proposal(
                    category="叠投", group_id=plans[0].get("group_id", ""), plan_ids=[p["plan_id"] for p in plans],
                    summary=f"叠投 {len(plans)} 条放量追投（{what}，{pricing}，合计 ¥{sum(amounts):g}）")
                self._seen_proposals[signature] = [p["plan_id"] for p in plans]
                return self._seen_proposals[signature]
            return engine_call(run, "stack")

        def _rebuild(ctx: Ctx, args: dict) -> ToolResult:
            check_request("rebuild")
            if self._tasks is not None:
                if self._turn_plan_ids:
                    raise ToolError("本轮已有卡片，不能把重建拆到不同组。")

            def run():
                refs = args.get("ref")
                target, keys = self._task_keys(refs, args)
                ids = [key[-1] for key in keys]
                _, body = command_target(self._request)
                count = re.search(r"(?<![第\d])(\d+|[一二两三四五六七八九十])\s*条", body)
                digits = str.maketrans("一二两三四五六七八九", "1223456789")
                digits[ord("十")] = "10"
                if count and count[1].translate(digits) != str(len(ids)):
                    raise RequestError("重建数量不符，请一次传入全部旧任务编号")
                explicit = {self.engine.task_id(t) for t in re.findall(r"#\d+", body)}
                for group in re.findall(r"(?:任务(?:编号|ID)?|重建|关停?|结束)\s*((?:#?\d+[,、 ]+)*#?\d+)", body, re.I):
                    explicit.update(re.findall(r"(?<![#\d])\d{4,24}(?!\d)", group))
                if explicit and set(ids) != explicit:
                    raise RequestError("原任务编号和重建列表不一致，请核对")
                changes = {k: args[k] for k in ("duration", "budget", "bid", "roi") if k in args}
                if self._request:
                    changes = rebuild_changes(self._request, changes)
                plans = rebuild_plans(self.engine, self.store, ids, source="ai", target=target, changes=changes)
                if self._tasks is not None:
                    self._kind = "rebuild"
                ids = [p["plan_id"] for p in plans]
                self._turn_plan_ids.extend(ids)
                self._remember_tasks(keys, "rebuild", ids[0])
                self._record_proposal(
                    category="重建", group_id=plans[0]["group_id"], plan_ids=ids,
                    summary=f"重建 {len(keys)} 条任务，先关停 {ids[0]}，核实后再新建 {'、'.join(ids[1:])}")
                return {"stop": ids[0], "starts": ids[1:], "group_id": plans[0]["group_id"]}
            return engine_call(run, "rebuild")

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
                     _schema({**target_fields, "fresh": {"type": "boolean"}}), READ, _snapshot))
        reg.add(Tool("live_dashboard_trend", "只读：近期增量。查历史传 history=true，可按完整 material_id、task_id 或标题关键词 query 筛选。"
                     "week_start 为周报起始业务日。只返回同达人同场景记录，回答附场次、读数时间和任务编号。",
                     _schema({"limit": {"type": "integer"}, "history": {"type": "boolean"},
                              **{k: {"type": "string"} for k in ("material_id", "task_id", "query", "week_start")}}), READ, _trend))
        reg.add(Tool("live_videos", "只读：大计划视频素材明细（素材 ID、标题、上传时间 upload_time、消耗、展现、CPM、CTR、成交、净 ROI）。"
                     "看板数据没有上传时间，要按新老挑素材时传 fresh=true。",
                     _schema({**target_fields, "fresh": {"type": "boolean"}}), READ, _videos))
        reg.add(Tool("live_ledger", "只读：本场已用新增预算、降 ROI 次数与写操作账本。", _schema({}), READ, _ledger))
        reg.add(Tool("live_read_note", "只读：读工作区 handbook.md 或 sessions/ 下的复盘笔记。",
                     _schema({"name": {"type": "string"}}), LOCAL, _read_note))
        reg.add(Tool("live_write_note", "写本机笔记：只能写 sessions/ 下的 .md 复盘笔记。",
                     _schema({"name": {"type": "string"}, "content": {"type": "string"}}, ("content",)), LOCAL, _write_note))
        reg.add(Tool("live_prepare_action", _prepare_action_about(),
                     _schema({"action": {"type": "string"}, "params": {"type": "object"}}, ("action", "params")), WRITE, _prepare))
        reg.add(Tool("live_prepare_stack", "提案：一键叠投多条放量追投（1–6 个时长），只出待批卡，群里合并成一条消息。"
                     "budget 为单条金额或与 durations 逐条对应的金额数组。素材二选一：video 传单个视频 ID 或标题关键词，投直播间画面传「画面」；"
                     "多条素材打包用 videos（视频 ID 列表，每张卡都挂这一整组）——先用 live_videos（fresh=true）按标题和 upload_time 挑出 ID。",
                     _schema({**target_fields, "budget": {"anyOf": [{"type": "number"},
                              {"type": "array", "items": {"type": "number"}}]}, "durations": {"type": "array", "items": {"type": "number"}},
                              "video": {"type": "string"}, "videos": {"type": "array", "items": {"type": "string"}}},
                             ("budget", "durations")), WRITE, _stack))
        reg.add(Tool("live_prepare_rebuild", "先关再建的唯一入口。ref 传单个或全部原任务编号，一组只调用一次。"
                     "仅传原话明确要统一改的时长 duration、预算 budget、出价 bid 或 roi，其余原样保留。",
                     _schema({**target_fields, "ref": {"anyOf": [{"type": "string"},
                              {"type": "array", "items": {"type": "string"}}]},
                              **{k: {"type": "number"} for k in ("duration", "budget", "bid", "roi")}},
                             ("ref",)), WRITE, _rebuild))
        reg.add(Tool("live_mark_advice", "记账：运营口语反馈某条口头建议采纳/不采纳时回填结果与原因（带 Qxx 卡的建议不可改）。",
                     _schema({"advice_id": {"type": "string"}, "outcome": {"type": "string", "enum": ["adopted", "rejected"]},
                              "note": {"type": "string"}}, ("advice_id", "outcome")), LOCAL, _mark_verbal))
        return reg

    def _record_proposal(self, *, category: str, summary: str, group_id: str = "", plan_ids=()) -> None:
        self.store.record_advice(
            day=self.engine.day(), model=str(self.settings.provider.get("model") or ""),
            kind="proposal", category=category, summary=summary, group_id=group_id, plan_ids=plan_ids,
            scope=self._recap_scope)

    def _task_keys(self, refs, params):
        requested = self._target(params)
        main = self.engine.live_plan(requested.get("plan_id"), requested.get("scene"))
        target = {"plan_id": main["id"], "scene": main["scene"]}
        ids = dict.fromkeys(self.engine.task_id(t) for t in (refs if isinstance(refs, list) else [refs]))
        if not ids:
            raise RequestError("请指定原任务编号")
        return target, [(main["scene"], main["id"], tid) for tid in ids]

    def _remember_tasks(self, keys, action, pid):
        if self._tasks is not None:
            for key in keys:
                self._tasks[key] = (action, pid)

    def _prepare_one(self, action: str, params: dict) -> dict:
        request = {**params, **self._target(params)}
        keys = []
        if self._tasks is not None and action in ("heat_stop", "heat_switch", "heat_edit", "heat_bid"):
            target, keys = self._task_keys(params.get("task"), params)
            prior = [self._tasks[k] for k in keys if k in self._tasks]
            if prior and (action != "heat_stop" or any(a not in ("heat_stop", "rebuild") for a, _ in prior)):
                raise RequestError("本轮已处理该追投，请核对已有卡片，不重复出卡")
            keys = [k for k in keys if k not in self._tasks]
            if not keys:
                return {"已有卡片": list(dict.fromkeys(pid for _, pid in prior))}
            if len(keys) > 1 and action != "heat_stop":
                raise RequestError("一次只能修改一个追投任务")
            request.update(target, task=[k[-1] for k in keys] if action == "heat_stop" else keys[0][-1])
        if self._kind == "heat_edit":
            label = requested_edit(self._request)
            fields = {"预算": {"budget", "add_budget"}, "时长": {"duration"}, "素材": {"videos", "video_keyword"}}
            changes = set(params) - {"task", "scene", "plan_id"}
            if len(changes) != 1 or not changes <= fields.get(label, set()):
                raise RequestError(f"本轮只允许修改{label}")
        if self._bids is not None and (params.get("mode") != "custom" or params.get("goal") != "deal"
                           or params.get("bid") not in self._bids):
            raise RequestError("请核对控本的每条成交出价，不能修改或增加档位")
        signature = dict(request)
        if action == "heat_start":
            signature.pop("name", None)
            signature.setdefault("mode", "nobid")
            signature.setdefault("material", "video")
            if self._tasks is not None:
                main = self.engine.live_plan(request.get("plan_id"), request.get("scene"))
                signature.update(plan_id=main["id"], scene=main["scene"])
            if isinstance(signature.get("videos"), list):
                signature["videos"] = sorted(str(v) for v in signature["videos"])
        # 明确要求两条控本时，按尚未消耗的档位区分同价两条；普通重复调用仍复用原卡。
        key = json.dumps([action, signature, len(self._bids or [])], sort_keys=True, ensure_ascii=False)
        if key in self._seen_proposals:
            return self._seen_proposals[key]
        plan = self.engine.prepare(action, request, source="ai")
        add_forecast(self.engine, self.store, [plan])
        self.store.register(plan, source="ai")
        self._remember_tasks(keys, action, plan["plan_id"])
        if self._bids:
            self._bids.remove(params["bid"])
        self._turn_plan_ids.append(plan["plan_id"])
        lines = plan["card_text"].splitlines()
        self._record_proposal(category=_category_for_action(action, params), plan_ids=[plan["plan_id"]],
                              summary="；".join(lines[1:3])[:120] or lines[0])
        self._seen_proposals[key] = {"plan_id": plan["plan_id"], "action": action, "expires_at": plan["expires_at"],
                "live_plan_id": plan["live_plan_id"], "scene": plan["scene"], "preview_only": plan["preview_only"],
                "summary": lines[1:3]}
        return self._seen_proposals[key]

    def _record_verbal(self, category: str, summary: str) -> bool:
        """一条口头建议记进台账（同一轮最多 ``MAX_VERBAL_PER_TURN`` 条）；记下返回 True。"""
        summary = " ".join(str(summary or "").split())[:200]
        if not summary or len(self._turn_verbal_ids) >= MAX_VERBAL_PER_TURN:
            return False
        category = category if category in ADVICE_CATEGORIES else "其他"
        row = self.store.record_advice(day=self.engine.day(), model=str(self.settings.provider.get("model") or ""),
                                       kind="verbal", category=category, summary=summary, scope=self._recap_scope)
        if not row:
            return False
        self._turn_verbal_ids.append(row["advice_id"])
        return True

    def _take_advice_lines(self, text: str) -> str:
        """摘下回复里的「〔记账｜类别〕摘要」行记进台账，返回去掉这些行的回复。"""
        for category, summary in _ADVICE_LINE.findall(text or ""):
            self._record_verbal(category.strip(), summary)
        return re.sub(r"\n{3,}", "\n\n", _ADVICE_LINE.sub("", text or "")).strip()

    def _scope_snapshot(self, snapshot):
        plan = snapshot.get("plan") or {}
        scope = snapshot.get("scope") or {}
        self._recap_scope = {**scope, "account": self.engine.account_digest(),
                             "plan_id": plan.get("id"), "scene": plan.get("scene") or scope.get("scene")}
        return snapshot

    def _ledger(self):
        ledger = self.engine.ledger()
        # 新增额度按整个账号计算，与直接查额度时一致；复盘才按计划、场景收窄。
        ledger["pending_yuan"] = self.store.forecast(ledger, account=self.engine.account_digest())
        ledger["available_yuan"] = round(ledger["session_added_budget_cap_yuan"] - ledger["session_added_budget_yuan"], 2)
        if ledger["pending_yuan"] is not None:
            ledger["projected_yuan"] = round(ledger["available_yuan"] - ledger["pending_yuan"], 2)
        return ledger

    def _prefetch(self, text, has_image) -> str:
        """这一问之前读好的快照和账本（文字块）；读不成说为什么，绝不让这一问失败。"""
        self._recap_scope = {}
        try:
            videos = bool(self._pairs or self._video_only)
            read = self.engine.video_snapshot if videos else self.engine.snapshot
            with trace.span("prefetch_read", name="live_videos" if videos else "live_snapshot") as stats:
                fresh = (self._pairs and (has_image or material_clue(text))) or (videos and wants_fresh(self._request))
                snapshot = read(fresh=bool(fresh), **self._turn_target)
                stats["cached"] = bool(snapshot.get("from_cache"))
                self._scope_snapshot(snapshot)
            if self._pairs or self._turn_target.get("scene"):
                self._turn_target["plan_id"] = snapshot["plan"]["id"]
                if self._pairs and snapshot["plan"].get("scene"):
                    self._turn_target["scene"] = snapshot["plan"]["scene"]
            if self._tasks is not None and self._timed_out():
                return ""
            with trace.span("prefetch_read", name="live_ledger"):
                ledger = self._ledger()
            self._materials = snapshot.get("videos") or []
            if videos:
                snapshot["summary_text"] = "仅预读了大计划和素材，其余数据需另查。"
            body = prefetch_body(snapshot, ledger, text, has_image)
        except Exception as e:                      # (预读只是省一次来回：读不成就让模型自己调工具)
            why = "千川连不上，请核对连接" if "千川连不上" in str(e) else trace.failure(e)["summary"]
            return PREFETCH_FAILED.format(why=why)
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
            summaries = matching(self.settings.workspace, self._recap_scope, self.engine.now())
            if summaries:
                latest = summaries[0]
                summary = latest["summary"].strip()[:SUMMARY_READ_MAX]
                if summary:
                    parts.append(f"# 最近一场复盘参考（{latest['file']}，只读参考）\n{summary}")
            else:
                parts.append("暂无同达人同场景的可比历史。当场安排优先。")
        except (OSError, ValueError, KeyError):
            parts.append("历史复盘读取不完整，不引用历史结论。")
        return "\n\n".join(parts)

    def _fresh_session(self) -> str:
        """闲置超过 ``IDLE_RESET_SEC``（两场之间）才清空对话，不按日历日切断：夜场过零点还接得上「跟刚才一样」。
        返回这一问要带的当前时间一行；接着零点前的对话时提醒上文的数是零点前的（每一问的预读照旧是现读的）。"""
        now = self.wall()
        local = time.localtime(now)
        today = time.strftime("%Y-%m-%d", local)
        if now - self.last_active > IDLE_RESET_SEC:
            self.history = []
            self.selection = None
        crossed = bool(self.history) and today != self.day
        self.last_active = now
        self.day = today
        return NOW_LINE.format(day=today, weekday=WEEKDAYS[local.tm_wday], clock=time.strftime("%H:%M", local),
                               note=NOW_AFTER_MIDNIGHT if crossed else "")

    def _picture_blocks(self, images: Sequence[Any]) -> List[Dict[str, Any]]:
        """运营发的图；很长的截图切成几块按顺序发（切不了就原图）。"""
        folder = Path(self.settings.workspace).joinpath(*PIECES_FOLDER)
        try:                                        # (旧切块留一天就删：两问以后历史里的图已换成一句话)
            for old in folder.glob("*.jpg"):
                if self.wall() - old.stat().st_mtime > PIECES_KEEP_SEC:
                    old.unlink()
        except OSError:
            pass
        blocks: List[Dict[str, Any]] = []
        for path in images:
            pieces = cut_long(path, folder)
            if len(pieces) > 1:
                blocks.append({"type": "text", "text": LONG_PICTURE.format(name=Path(str(path)).name, n=len(pieces))})
                LOG.info("参谋长图切块：%s → %d 块", Path(str(path)).name, len(pieces))
            blocks += [{"type": "image", "path": str(p)} for p in pieces]
        return blocks

    def ask(self, text: str, images: Sequence[Any] = ()) -> str:
        """跑一轮参谋对话；返回给微信群的文字（模型的话经清洗，真实待批卡由代码附在末尾）。

        异常时整轮回滚 ``history``，绝不残留未配对的 ``tool_use`` 导致后续请求永久 400；
        异常前本轮已登记成功的待批卡仍然有效，附在报错摘要后返回。
        """
        with trace.bind(self.settings.workspace, trace.current_id()), trace.span("advisor") as stats:
            with self.engine.preview_turn():
                self._tasks = {}
                try:
                    return self._ask(text, images, stats)
                finally:
                    self._tasks = None

    def _readonly_receipt(self, body):
        """额度更新和待复核订单的事实由配置、账本给出，不把查无当成未创建。"""
        if self._kind not in ("limits", "analysis", "consult"):
            return ""
        ids = list(dict.fromkeys("Q" + n for n in re.findall(r"[Qq]\s*([0-9]+)", body)))
        check = ids and re.search(r"投上|投没投|建成|建没建|没建|创建|成功|投了没|投出去", body)
        update = self._kind == "limits" and re.search(
            r"更新了|已(?:经)?(?:改|调|提|升|放开)|改好了|调好了|(?:提高|放开|提升|调整|增加)了|先尝试|再试", body)
        if not check and not update:
            return ""
        try:
            if check:
                latest = self.engine.ledger_latest()
                notes = []
                for pid in ids:
                    entry = latest.get(pid)
                    if entry and entry.get("state") in ("claimed", "uncertain"):
                        notes.append(f"{pid} 仍待复核")
                    elif not entry and not self.store.get(pid):
                        notes.append(f"{pid} 没有本地记录")
                if notes:
                    return ("，".join(notes) + "。仅凭当前快照不能判断是否创建成功。"
                            "本轮未出卡、未补投。\n" + budget_text(self.engine, self.store))
            if update:
                single = self.engine.limits["budgets"]["single_nobid_max_yuan"]
                return (f"当前放量单条上限 ¥{single:g}。本轮只核对额度，未重试、未出卡、未执行。\n"
                        + budget_text(self.engine, self.store) + "\n需要出卡时，请明确素材、预算和时长。")
        except (OSError, ValueError, KeyError, TypeError):
            return "本轮未能核对配置或账本，未出卡、未执行。请发「状态」核对。"
        return ""

    def _current_cards(self):
        """只回显本轮已登记且仍在有效期内的待批卡，排除历史卡和并发的哨兵卡。"""
        if not self._turn_plan_ids:
            return []
        pending = {row["plan_id"]: row for row in self.store.pending()}
        return [pending[pid] for pid in self._turn_plan_ids if pid in pending]

    def _selected_stack(self, video, stats):
        """原话或明确选择已定位唯一素材，直接按原顺序出待审批卡。"""
        if self._timed_out():
            stats.update(ok=False, outcome="超时收尾", cards=0)
            return OUT_OF_TIME
        args = {"budget": [b for b, _ in self._pairs], "durations": [d for _, d in self._pairs], "video": video}
        with trace.span("tool", name="live_prepare_stack") as tool:
            self._issue = None
            result = self.registry.call(self.ctx, "live_prepare_stack", args)
            if self._issue:
                tool.update(self._issue)
            tool["ok"] = not result.error
        if result.error:
            return self._failures.get("stack", "本次未出卡，请核对素材与档位。")
        rows = self._current_cards()
        stats["cards"] = len(rows)
        return cards_text(rows) or "本轮没有有效待审批卡，请发「状态」核对。"

    def _ask(self, text, images, stats):
        self._asked_at = self.mono()
        now_line = self._fresh_session()
        # 引用仅供模型定位，不参与动作、场景、金额和审批判断。
        request = re.sub(r"（引用(?:：|了一张图|了一条消息).*）$", "", text, flags=re.M).strip()
        request = request.removesuffix("（已补充截图）")
        self._request = request
        self._kind = request_kind(request)
        self._video_only = not images and request == text and video_only(request)
        self._recap_scope = {}
        self._bids = None
        self._turn_target, body = command_target(request)
        if request and not self._turn_target and ("乘方" in request) != ("全域" in request):
            self._turn_target["scene"] = "overall" if "乘方" in request else "uni"
        self._failures = {}
        self._rebuild_failed = False
        self._seen_proposals = {}
        self._material = []
        self._materials = []
        self._turn_plan_ids = []
        self._turn_verbal_ids = []
        self._single_video = False
        self._clarify = ""
        selection, self.selection = self.selection, None
        choice = re.fullmatch(r"选(?:择)?\s*第?\s*([0-9一二两三四五六])\s*(?:个|条)?[。]?", text.strip())
        if choice and not images:
            index = int(choice[1].translate(str.maketrans("一二两三四五六", "1223456"))) - 1
            if not selection or self.mono()-selection[0] > 600:
                return "没有有效的候选列表，请确认要使用的素材。"
            _, target, pairs, options = selection
            if not 0 <= index < len(options):
                self.selection = selection
                return f"请从第 1 到第 {len(options)} 个素材中选择。"
            video = options[index]
            try:
                if sum(v["material_id"] == video for v in self.engine.videos(fresh=True, **target)) != 1:
                    return "所选素材已变化，请重新确认素材。"
                self._turn_target, self._pairs = target, pairs
                return self._selected_stack(video, stats)
            except Exception as exc:
                trace.event("selection", ok=False, **trace.failure(exc))
                return preview_error(exc)
        receipt = self._readonly_receipt(body)
        if receipt:
            stats.update(cards=0)
            return receipt
        if not images and request == text:
            answer = local_reply(self.engine, self.store, request)
            if answer:
                return answer
        shrunk = compact.compact(self.history, self._turn_starts())
        if any(shrunk.values()):
            LOG.info("参谋历史压缩：图 %d 张、结果 %d 条、%d 字", shrunk["pictures"], shrunk["results"], shrunk["chars"])
        old_reads = self._shrink_old_prefetch()
        if old_reads:
            LOG.info("参谋历史压缩：较早的预读 %d 块", old_reads)
        if not images and request == text and VIDEO_RANK.fullmatch(body):
            stats.update(cards=0, images=0)
            if self._timed_out():
                stats.update(ok=False, outcome="超时收尾")
                return OUT_OF_TIME
            try:
                with trace.span("prefetch_read", name="live_videos"):
                    answer = read_command(self.engine, self._turn_target, body).text
                stats.update(ok=True, outcome="素材排名")
            except Exception as exc:
                failure = trace.failure(exc)
                stats.update(ok=False, outcome="查询失败", **failure)
                answer = "查询未完成，" + failure["summary"]
            if self._timed_out():
                stats.update(ok=False, outcome="超时收尾")
                return OUT_OF_TIME
            self.history.extend([
                {"role": "user", "content": [{"type": "text", "text": text}, {"type": "text", "text": now_line}]},
                {"role": "assistant", "content": [{"type": "text", "text": answer}]},
            ])
            return answer
        saved_len = len(self.history)
        read_at = self.mono()
        self._pairs, self._clarify, hint = spoken(request)
        if self._kind == "heat_stop" and not self._clarify:
            hint = "核对所有截图里的任务，按真实任务去重后用 live_prepare_action，action=heat_stop，params.task 传全部编号列表。未调用工具不能声称出卡。"
        if not self._clarify and re.search(r"(?:给多|多给)\s*[2二两]\s*条.*出价", body):
            self._bids = [float(v) for v in re.findall(r"(?:一|1)条\s*(?:出价)?\s*(\d+(?:\.\d+)?)", body)]
            if len(self._bids) != 2:
                self._clarify = "请分别确认两条控本追投的出价。"
            else:
                hint = "按原素材新增两条控本成交追投，分别出价 " + "、".join(f"{v:g}" for v in self._bids) + " 元。"
        self._single_video = bool(self._pairs and (images or re.search(r"这条|这个素材", body))) or "这条单独" in request
        stats.update(pairs=len(self._pairs), clarify=bool(self._clarify), images=len(images))
        if self._clarify and self._kind not in ("consult", "analysis", "limits"):
            prefetched = "参数未明确，未查询千川，请先确认。"
        else:
            with trace.span("prefetch") as read:
                prefetched = self._prefetch(text, bool(images))
                read.update(chars=len(prefetched), ok=prefetched.startswith(PREFETCH_HEAD))
        if self._timed_out():
            stats.update(ok=False, outcome="超时收尾", cards=0)
            return OUT_OF_TIME
        clues = set(material_clue(request))
        if self._pairs and (self._bids is not None or len(clues) > 1):
            return "请分别确认具体素材和每条的出价、预算及时长，未出卡。"
        if self._pairs and not self._clarify and "画面" in body and not clues:
            self._single_video = False
            return self._selected_stack("画面", stats)
        if self._pairs and not self._clarify and clues:
            if not prefetched.startswith(PREFETCH_HEAD):
                return "当前计划素材查询未完成，请先重新查数，未出卡。"
            suffix, value = next(iter(clues))
            options = [v["material_id"] for v in self._materials if v.get("material_id")
                       and (v["material_id"].endswith(value) if suffix else v["material_id"] == value)]
            if len(options) == 1:
                self._material = options
                if not images:
                    return self._selected_stack(options[0], stats)
                hint += f"只允许使用素材 ID {options[0]}。"
            elif len(options) > 1:
                self.selection = (self.mono(), self._turn_target.copy(), self._pairs.copy(), options[:6])
                return "请只确认素材序号：" + "、".join(f"{i}. {v}" for i,v in enumerate(options[:6], 1))
            else:
                return "当前计划中未匹配到该素材，请核对素材 ID。"
        LOG.info("参谋预读快照和账本 %.1fs（%d 字）", self.mono() - read_at, len(prefetched))
        blocks = [{"type": "text", "text": str(text or "（看图分析）")}]
        if self._kind in ("analysis", "consult", "limits") and self._clarify:
            now_line += "\n" + self._clarify
        elif self._clarify or hint:
            blocks.append({"type": "text", "text": "【程序识别的口语线索】" + (self._clarify or hint)})
        with trace.span("pictures", count=len(images)):
            blocks += self._picture_blocks(images)
        blocks.append({"type": "text", "text": f"{prefetched}\n{now_line}"})   # (时间放这一问里，不放系统提示：缓存照旧命中)
        self.history.append({"role": "user", "content": blocks})
        try:
            answer = self._converse(stats)
        except ModelError as e:
            del self.history[saved_len:]
            detail = "模型请求失败，请稍后再试。"
            if e.kind == "bad_answer":
                detail = "模型的答复被截断。" if "被截断" in e.text else "模型的答复是空的。"
            answer = "参谋暂时没答上来：" + detail
        except Exception as e:
            del self.history[saved_len:]
            answer = "参谋出错了，具体原因未知，请核对已有卡片。"
        rows = self._current_cards()
        stats["cards"] = len(rows)
        correction = ""
        if len(rows) != len(self._turn_plan_ids):
            correction = "本轮有卡片未登记、已处理或已过期，请发「状态」核对。"
        elif not rows and _CARD_CLAIM.search(_bare(answer)):
            correction = "本轮没有生成待审批卡，未执行投放操作。"
            if self._kind == "heat_stop":
                correction += "请核对要关停的任务编号后再出卡。"
            trace.event("unverified_card", ok=False)
        elif rows and self._kind == "heat_stop":
            ids = {r["plan_id"] for r in rows}
            count = sum(action == "heat_stop" and pid in ids for action, pid in self._tasks.values())
            correction = f"已生成 {len(rows)} 张关停待审批卡，共 {count} 个任务，尚未执行。"
        if self._bids and not self._clarify:
            self._failures["bids"] = "尚未出卡的成交出价为 " + "、".join(f"{v:g} 元" for v in self._bids) + "。"
        if self._failures:
            failures = "\n".join(dict.fromkeys(self._failures.values()))
            if rows:
                # 换工具后成功的卡片和仍有失败的档位分别列明，不能沿用模型的“全部成功”。
                ids = "、".join(r["plan_id"] for r in rows)
                correction = (correction or f"已核对，本轮已生成 {len(rows)} 张待审批卡，尚未执行。")
                correction += f"\n已有 {ids}，请勿重复出卡。另有预览未通过，按需核对缺失项。\n{failures}"
            else:
                correction = failures
        if correction:
            answer = correction
            # 只替换本轮最后的普通回复，保留配对的工具调用和结果。
            if len(self.history) > saved_len and self.history[-1]["role"] == "assistant":
                blocks = self.history[-1]["content"]
                if all(b.get("type") == "text" for b in blocks):
                    self.history[-1]["content"] = [{"type": "text", "text": correction}]
        parts = [part for part in (answer, cards_text(rows)) if part]
        if self._turn_verbal_ids:
            first_id = self._turn_verbal_ids[0]
            ids = "、".join(self._turn_verbal_ids)
            parts.append(f"📝 已记入参谋建议台账：{ids}（采纳回「采纳 {first_id}」，未采纳回「不采纳 {first_id} 原因」）")
        return "\n\n".join(parts)

    def _wrap_up(self, kept: List[str], note: str) -> str:
        """没答完就收尾：调工具时已写下的分析照发，后面跟一句为什么停了。"""
        return scrub_model_text(self._take_advice_lines("\n\n".join([*kept, note])))

    def _turn_starts(self) -> List[int]:
        """The index of each ask()'s first message (a user message that answers no tool)."""
        return [i for i, m in enumerate(self.history) if m.get("role") == "user"
                and not any(b.get("type") == "tool_result" for b in m.get("content") or [] if isinstance(b, dict))]

    def _timed_out(self):
        return self.mono() - self._asked_at >= self.settings.advisor_budget_sec

    def _converse(self, stats) -> str:
        tools = self.registry.tools()
        if self._video_only:
            if re.search("分析|效果|表现|ROI|如何|怎么样", self._request, re.I):
                tools = [t for t in tools if t.kind == READ or t.name == "live_read_note"]
            else:
                tools = [t for t in tools if t.name == "live_videos"]
        elif self._clarify:
            tools = [t for t in tools if t.kind != WRITE]
        elif self._kind in ("rebuild", "heat_stop") or self._pairs:
            proposal = {"rebuild": "live_prepare_rebuild", "heat_stop": "live_prepare_action"}.get(self._kind, "live_prepare_stack")
            tools = [t for t in tools if t.kind != WRITE or t.name == proposal]
        allowed = {t.name for t in tools}
        started, spent = self.mono(), {"model": 0.0, "tools": 0.0}
        how = "答完"
        kept: List[str] = []                        # 调工具那一步顺手写下的分析（见模块说明）
        retried = False
        prompt_scope, prompt = None, ""
        try:
            for step in range(1, MAX_STEPS + 1):
                if self._timed_out():
                    how = "超时收尾"
                    return self._wrap_up(kept, OUT_OF_TIME)
                # 同一轮、同一计划范围复用手册和复盘，切换范围后再读。
                if prompt_scope != self._recap_scope:
                    prompt = self.system_prompt()
                    prompt_scope = self._recap_scope.copy()
                while True:
                    asked = self.mono()
                    try:
                        with trace.span("model", step=step) as request, observe_progress(trace.progress):
                            try:
                                reply = self.client.chat(prompt, self.history, tools,
                                                         **({"tool_choice": "none"} if step == MAX_STEPS else {}))
                            except ModelError as error:
                                request.update(trace.model_stats(error))
                                request["kind"] = error.kind
                                raise
                            request.update(trace.model_stats(reply), calls=len(reply.tool_calls))
                        break
                    except ModelError as e:
                        LOG.info("参谋第 %d 步请求失败（%s）%.1fs timing=%s", step, e.kind, self.mono() - asked,
                                 json.dumps(getattr(e, "timing", {}) or {}, ensure_ascii=False))
                        if e.kind == "bad_answer" and "答复是空的" in str(e.text) and not retried \
                                and not self._timed_out():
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
                    if self._video_only and call["name"] not in allowed:
                        results.append({"type": "tool_result", "id": call["id"], "text": "本轮仅允许使用已列出的只读工具。",
                                        "error": True, "images": []})
                        continue
                    if self._timed_out():
                        # 保留与 tool_use 一一对应的结果，下一轮不能留下未配对的调用。
                        results.append({"type": "tool_result", "id": call["id"], "text": "已超时，未调用。",
                                        "error": True, "images": []})
                        continue
                    name = call["name"] if call["name"] in TOOL_NAMES else "unknown"
                    with trace.span("tool", step=step, name=name) as tool:
                        self._issue = None
                        res = self.registry.call(self.ctx, call["name"], call["args"])
                        if self._issue:
                            tool.update(self._issue)
                        elif res.error and name.startswith("live_prepare_"):
                            tool.update(category="input", write_started=False)
                        tool["ok"] = not res.error
                    results.append({"type": "tool_result", "id": call["id"], "text": res.text[:30_000],
                                    "error": res.error, "images": []})
                spent["tools"] += self.mono() - ran
                self.history.append({"role": "user", "content": results})
            how = "步数用完"
            return self._wrap_up(kept, OUT_OF_STEPS)
        except BaseException as e:
            if how == "答完":
                how = f"出错 {type(e).__name__}"
            raise
        finally:
            stats.update(ok=how == "答完", steps=step, cards=len(self._turn_plan_ids),
                         outcome=how, model_ms=round(spent["model"] * 1000), tools_ms=round(spent["tools"] * 1000))
            total = self.mono() - started
            LOG.info("参谋一轮（%s）共 %.1fs：模型 %.1fs、工具 %.1fs、其他 %.1fs；历史 %d 条消息",
                     how, total, spent["model"], spent["tools"], max(0.0, total - spent["model"] - spent["tools"]),
                     len(self.history))

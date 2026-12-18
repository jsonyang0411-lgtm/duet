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
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Sequence

from src.agent import compact
from src.agent.base import Ctx, READ, LOCAL, WRITE, Registry, Tool, ToolError, ToolResult
from src.agent.llm import Client, ModelError, cut_long, observe_progress
from src.agent.words import SCRUBBED

from . import trace
from .context import prefetch_body, spoken
from .commands import cards_text, command_target, rebuild_plans, stack_plans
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
        self._pairs = []
        self._single_video = False
        self._clarify = ""
        self._turn_target: Dict[str, str] = {}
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
            return engine_call(lambda: self.engine.snapshot(fresh=fresh, **self._target(args)))

        def _trend(ctx: Ctx, args: dict) -> ToolResult:
            limit = min(24, max(2, int(args.get("limit") or 8)))
            rows = []
            for file in sorted((Path(self.settings.workspace) / "sessions").glob("*.jsonl"))[-3:]:
                try:
                    for line in file.read_text(encoding="utf-8").splitlines()[-limit:]:
                        row = json.loads(line)
                        rows.append({k: row.get(k) for k in ("plan_id", "live_plan_id", "scene", "action", "state", "budget_delta_yuan", "at")})
                except (OSError, ValueError):
                    continue
            current = self.engine.snapshot(fresh=False, **self._turn_target)
            return ToolResult(json.dumps({"current": current.get("summary_text"), "deltas": current.get("deltas"),
                                          "recent_writes": rows[-limit:]}, ensure_ascii=False))

        def _videos(ctx: Ctx, args: dict) -> ToolResult:
            return engine_call(lambda: self.engine.videos(fresh=args.get("fresh") is True, **self._target(args)))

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

        def check_request(stack=False):
            if self._clarify:
                raise ToolError(self._clarify)
            if self._pairs and not stack:
                raise ToolError("请按原话的多档预算时长用 live_prepare_stack 统一出卡。")

        def _prepare(ctx: Ctx, args: dict) -> ToolResult:
            check_request()
            action, params = str(args.get("action") or ""), args.get("params")
            if not isinstance(params, dict):
                raise ToolError("params 要是 JSON 对象")
            return engine_call(lambda: self._prepare_one(action, params))

        def _stack(ctx: Ctx, args: dict) -> ToolResult:
            check_request(stack=True)

            def run():
                durations, budget = args.get("durations"), args.get("budget")
                if not isinstance(durations, list):
                    raise ValueError("durations 应为时长列表")
                amounts = budget if isinstance(budget, list) else [budget] * len(durations)
                if self._pairs:
                    if self._turn_plan_ids:
                        raise ValueError("本轮已出叠投卡，不重复出单")
                    if len(durations) != len(amounts) or list(zip(amounts, durations)) != self._pairs:
                        raise ValueError("预算或时长与运营给出的档位不一致，请按原顺序核对")
                videos = args.get("videos")
                if videos is not None and not isinstance(videos, list):
                    raise ValueError("videos 要是视频 ID 列表")
                if self._single_video and (args.get("video") in ("画面", "直播间画面")
                                           or (videos and len(videos) != 1)):
                    raise ValueError("请只选择截图对应的一条视频，不能换成直播间画面或组合素材")
                plans = stack_plans(self.engine, self.store, budget, durations,
                                    str(args.get("video") or ""), source="ai", videos=videos, target=self._target(args))
                self._turn_plan_ids.extend(p["plan_id"] for p in plans)
                pricing = "、".join(f"¥{b:g}×{d:g}h" for b, d in zip(amounts, durations))
                what = f"视频 {args['video']}" if args.get("video") else f"{len(videos)} 条素材"
                self._record_proposal(
                    category="叠投", group_id=plans[0].get("group_id", ""), plan_ids=[p["plan_id"] for p in plans],
                    summary=f"叠投 {len(plans)} 条放量追投（{what}，{pricing}，合计 ¥{sum(amounts):g}）")
                return [p["plan_id"] for p in plans]
            return engine_call(run)

        def _rebuild(ctx: Ctx, args: dict) -> ToolResult:
            check_request()

            def run():
                plans = rebuild_plans(self.engine, self.store, str(args["ref"]), source="ai", target=self._target(args))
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
                     _schema({**target_fields, "fresh": {"type": "boolean"}}), READ, _snapshot))
        reg.add(Tool("live_dashboard_trend", "只读：近期快照增量与最近写操作记录趋势。",
                     _schema({"limit": {"type": "integer"}}), READ, _trend))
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
        reg.add(Tool("live_prepare_rebuild", "提案：按 #编号 或任务 ID 原参数出「关停 + 新建」同组两张待批卡，不执行。",
                     _schema({**target_fields, "ref": {"type": "string"}}, ("ref",)), WRITE, _rebuild))
        reg.add(Tool("live_mark_advice", "记账：运营口语反馈某条口头建议采纳/不采纳时回填结果与原因（带 Qxx 卡的建议不可改）。",
                     _schema({"advice_id": {"type": "string"}, "outcome": {"type": "string", "enum": ["adopted", "rejected"]},
                              "note": {"type": "string"}}, ("advice_id", "outcome")), LOCAL, _mark_verbal))
        return reg

    def _record_proposal(self, *, category: str, summary: str, group_id: str = "", plan_ids=()) -> None:
        self.store.record_advice(
            day=self.engine.day(), model=str(self.settings.provider.get("model") or ""),
            kind="proposal", category=category, summary=summary, group_id=group_id, plan_ids=plan_ids)

    def _prepare_one(self, action: str, params: dict) -> dict:
        plan = self.engine.prepare(action, {**params, **self._target(params)}, source="ai")
        self.store.register(plan, source="ai")
        self._turn_plan_ids.append(plan["plan_id"])
        lines = plan["card_text"].splitlines()
        self._record_proposal(category=_category_for_action(action, params), plan_ids=[plan["plan_id"]],
                              summary="；".join(lines[1:3])[:120] or lines[0])
        return {"plan_id": plan["plan_id"], "action": action, "expires_at": plan["expires_at"],
                "live_plan_id": plan["live_plan_id"], "scene": plan["scene"], "preview_only": plan["preview_only"],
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

    def _prefetch(self, text, has_image) -> str:
        """这一问之前读好的快照和账本（文字块）；读不成说为什么，绝不让这一问失败。"""
        try:
            read = self.engine.video_snapshot if self._pairs else self.engine.snapshot
            with trace.span("prefetch_read", name="live_videos" if self._pairs else "live_snapshot") as stats:
                snapshot = read(fresh=False, **self._turn_target)
                stats["cached"] = bool(snapshot.get("from_cache"))
            if self._pairs or self._turn_target.get("scene"):
                self._turn_target["plan_id"] = snapshot["plan"]["id"]
            with trace.span("prefetch_read", name="live_ledger"):
                ledger = self.engine.ledger()
            if self._pairs:
                snapshot["summary_text"] = "仅预读了大计划和素材，其余数据需另查。"
            body = prefetch_body(snapshot, ledger, text, has_image)
        except Exception as e:                      # (预读只是省一次来回：读不成就让模型自己调工具)
            return PREFETCH_FAILED.format(why=sanitize_error(getattr(e, "message", e), 60))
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

    def _fresh_session(self) -> str:
        """闲置超过 ``IDLE_RESET_SEC``（两场之间）才清空对话，不按日历日切断：夜场过零点还接得上「跟刚才一样」。
        返回这一问要带的当前时间一行；接着零点前的对话时提醒上文的数是零点前的（每一问的预读照旧是现读的）。"""
        now = self.wall()
        local = time.localtime(now)
        today = time.strftime("%Y-%m-%d", local)
        if self.history and now - self.last_active > IDLE_RESET_SEC:
            self.history = []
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
            return self._ask(text, images, stats)

    def _ask(self, text, images, stats):
        self._asked_at = self.mono()
        now_line = self._fresh_session()
        self._turn_target, _ = command_target(text)
        if text and not self._turn_target and ("乘方" in text) != ("全域" in text):
            self._turn_target["scene"] = "overall" if "乘方" in text else "uni"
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
        self._pairs, self._clarify, hint = spoken(text)
        self._single_video = bool(self._pairs and images) or "这条单独" in text
        stats.update(pairs=len(self._pairs), clarify=bool(self._clarify), images=len(images))
        with trace.span("prefetch") as read:
            prefetched = self._prefetch(text, bool(images))
            read.update(chars=len(prefetched), ok=prefetched.startswith(PREFETCH_HEAD))
        LOG.info("参谋预读快照和账本 %.1fs（%d 字）", self.mono() - read_at, len(prefetched))
        blocks = [{"type": "text", "text": str(text or "（看图分析）")}]
        if self._clarify or hint:
            blocks.append({"type": "text", "text": "【程序识别的口语线索】" + (self._clarify or hint)})
        with trace.span("pictures", count=len(images)):
            blocks += self._picture_blocks(images)
        blocks.append({"type": "text", "text": f"{prefetched}\n{now_line}"})   # (时间放这一问里，不放系统提示：缓存照旧命中)
        self.history.append({"role": "user", "content": blocks})
        try:
            answer = self._converse(stats)
        except ModelError as e:
            del self.history[saved_len:]
            answer = f"参谋暂时没答上来：{sanitize_error(e.text)}"
        except Exception as e:
            del self.history[saved_len:]
            answer = f"参谋出错了（{type(e).__name__}）：{sanitize_error(e)}"
        rows = [row for row in (self.store.get(plan_id) for plan_id in self._turn_plan_ids) if row is not None]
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

    def _converse(self, stats) -> str:
        tools = self.registry.tools()
        started, spent = self.mono(), {"model": 0.0, "tools": 0.0}
        how = "答完"
        kept: List[str] = []                        # 调工具那一步顺手写下的分析（见模块说明）
        retried = False
        budget = float(self.settings.advisor_budget_sec)
        try:
            for step in range(1, MAX_STEPS + 1):
                if step > 1 and self.mono() - self._asked_at >= budget:
                    how = "超时收尾"                # (第一步总要问；之后超了预算不再开新的一步)
                    return self._wrap_up(kept, OUT_OF_TIME)
                while True:
                    asked = self.mono()
                    try:
                        with trace.span("model", step=step) as request, observe_progress(trace.progress):
                            try:
                                reply = self.client.chat(self.system_prompt(), self.history, tools,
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
                                and self.mono() - self._asked_at < budget:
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
                    name = call["name"] if call["name"] in TOOL_NAMES else "unknown"
                    with trace.span("tool", step=step, name=name) as tool:
                        res = self.registry.call(self.ctx, call["name"], call["args"])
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

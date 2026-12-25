"""Fast and deep tracks for a look at one chat (P13: 快慢脑分工).

Most of what creators write needs a short answer from the 标准答案: a greeting, 「有货吗」, 「什么尺码」, 「佣金多少」, 「有货盘吗」,
「单号多少」.  A look like that runs on the FAST track: the model asks with ``agent.router.fast_thinking`` (``low`` by default),
optionally another model of the same provider (``fast_model``), and at most ``fast_max_steps`` round trips; the answer is ready
in seconds.  Everything else stays on the DEEP track, exactly as before P13: pictures, files, links, forms, cards, decks,
returns, prices, disputes, a long or many-line burst, a first look, a look asked for by hand, a resumed one, and anything the
rules are not sure about (``classify``).

The fast track is only a guess, so it can always give up: when the model on it reaches for a deep tool (``DEEP_TOOLS``: the
fill tools, the hand cards, the comparison sheet, the online sheets and decks, an order, a platform action, a picture...) or
runs out of its steps, the look is ESCALATED: ``FastRegistry`` answers that tool with a short refusal and ``FastClient`` ends
the conversation without another request; the door (``watch.py``) voids what the fast session proposed (stale, never shown),
drops its notices and runs the whole look again in a fresh deep session.  Nothing a fast look does reaches anyone before it
is over: replies are proposals and notices are queued, as on the deep track; the approval gates are the same code.

The classification reads only the new lines (``kind``, ``has_image``, the text); the reason it gives is a code word of ours
(never a word of the chat), so it can go to the log and the metrics.  Standard library only; Python 3.9 floor.
"""

from __future__ import annotations

import copy
import re
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Sequence

from .base import LOCAL, Tool, ToolResult
from .llm import Reply
from .settings import router_of

FAST, DEEP, ESCALATED = "fast", "deep", "escalated"
FAST_LINES_MAX = 3                      # a burst of more new lines than this is never fast
ESCALATE_TEXT = "这件事要换成完整处理：停下，不要再调用工具，也不用回答（程序会马上重新完整地看一遍这个聊天）。"
ESCALATE_WHY = "快速处理转为完整处理，这一轮作废，重新看"

DEEP_TOOLS = frozenset({
    "readonly_browser", "readonly_sandbox", "wechat_chat_screenshot",
    "chat_file", "xlsx_read", "xlsx_fill", "pptx_read", "pptx_fill", "pptx_preview", "handcard_make", "view_image",
    "compare_sheet", "return_match", "hat_match", "picture_cut", "her_orders",
    "deck_info", "deck_page", "propose_deck_fill", "doc_info", "doc_read", "doc_check_empty", "propose_doc_fill",
    "stock_scan", "propose_stock", "propose_sample_order", "propose_return_order", "propose_platform_action", "propose_scheduled_send"})

DEEP_WORDS = ("手卡", "表格", "填表", "提报", "报名", "清单", "PPT", "ppt", "链接", "口令", "专属", "寄样", "样品", "补寄", "齐色",
              "退样", "退货", "退款", "寄回", "比价", "便宜", "差价", "投诉", "保价", "坑位", "排期", "选款", "合同", "发票",
              "价格", "多少钱", "直播价", "价", "机制", "折", "优惠", "券", "半价", "加抽", "赠品", "地址", "对图", "图片", "视频",
              "文件", "截图", "定向", "大促", "活动", "直播时间", "几号播")
_LINK = re.compile(r"https?://|www\.|docs\.qq|kdocs|v\.douyin|xhslink|e\.tb\.cn|m\.tb\.cn|[¥￥$][0-9A-Za-z]{6,}[¥￥$]", re.I)
_TAIL = r"[呀啊啦哈的嘞哦噢喔嗯～~！!。.，,、?？\s]*"
_GREETING_WORDS = (r"你好|您好|在吗|在不在|在么|在嘛|哈喽|hello|hi|嗨|早上好|早安|早|上午好|下午好|晚上好|晚安|午安|谢谢|谢啦|"
                   r"多谢|感谢|辛苦了|辛苦|好的|好滴|好哒|好嘞|好吧|收到|了解|明白|知道了|嗯+|哦+|噢+|ok|okk|好|行|麻烦了|老师|亲|"
                   r"[\U0001F300-\U0001FAFF☀-➿]+")
GREETING = re.compile(r"^(?:(?:" + _GREETING_WORDS + r")" + _TAIL + r")+$", re.I)     # (one or more of them: 「好的谢谢～」)
TOPICS = (                                                       # (first match wins: 「有货盘吗」 is the 货盘, not the stock)
    ("palette", re.compile(r"货盘|款式|新款|有什么款|哪些款|选品|图册|上新")),
    ("size", re.compile(r"尺码|头围|码数|均码|几码|多大|大小|尺寸|帽围|帽檐|帽深|适合.{0,4}头")),
    ("material", re.compile(r"材质|面料|什么料|成分|含量|羊毛|保暖|扎不扎|起球")),
    ("stock", re.compile(r"有货|有没有货|库存|现货|还有吗|还有没有|断货|缺货|补货|卖完")),
    ("commission", re.compile(r"佣金|几个点|多少个点|分成|比例")),
    ("shipping", re.compile(r"单号|快递|物流|发货了|发了吗|寄了吗|寄出|到哪|什么时候到|几天到|到了吗")),
)


@dataclass
class Route:
    """Where a look goes: ``track`` (``FAST`` / ``DEEP``) and ``why`` (a code word of ours: never a word of the chat)."""

    track: str
    why: str


def _others(lines: Iterable[Any], since: float) -> List[dict]:
    """The lines other people wrote at ``since`` or later (``me`` / ``agent`` / system lines left out)."""
    out = []
    for line in lines or ():
        if not isinstance(line, dict) or line.get("who") in ("me", "agent", None, "") or line.get("kind") == "system":
            continue
        try:
            at = float(line.get("at") or 0)
        except (TypeError, ValueError):
            continue
        if at >= since - 1.0:
            out.append(line)
    return out


def classify(settings: Any, lines: Sequence[Any], since: float, *, first: bool = False, manual: bool = False,
             resume: bool = False) -> Route:
    """The track of a look at the new lines ``lines`` (``relay.chat``'s, newest last) since ``since``."""
    conf = router_of(settings)
    if not conf.get("enabled", True):
        return Route(DEEP, "off")
    if first:
        return Route(DEEP, "first")
    if manual:
        return Route(DEEP, "manual")
    if resume:
        return Route(DEEP, "resume")
    fresh = _others(lines, since)
    if not fresh:
        return Route(DEEP, "empty")
    if len(fresh) > FAST_LINES_MAX:
        return Route(DEEP, "many")
    texts = []
    for line in fresh:
        kind = str(line.get("kind") or "text")
        if line.get("has_image") or line.get("quoted_image_id") or kind != "text":
            return Route(DEEP, "media")
        texts.append(" ".join(str(line.get("text") or "").split()))
    text = " ".join(t for t in texts if t)
    if not text:
        return Route(DEEP, "empty")
    if len(text) > int(conf.get("fast_max_chars", 40)):
        return Route(DEEP, "long")
    if _LINK.search(text):
        return Route(DEEP, "link")
    if any(w in text for w in DEEP_WORDS + tuple(str(w).strip() for w in conf.get("deep_words") or [] if str(w).strip())):
        return Route(DEEP, "deep_word")
    if all(GREETING.match(t) for t in texts if t):
        return Route(FAST, "greeting")
    for why, pattern in TOPICS:
        if pattern.search(text):
            return Route(FAST, why)
    if any(w in text for w in (str(w).strip() for w in conf.get("fast_words") or []) if w):
        return Route(FAST, "fast_word")
    return Route(DEEP, "unsure")


# ── the fast session ─────────────────────────────────────────────────────────────────────────────────────────────

def fast_client(client: Any, settings: Any) -> Any:
    """The client of a fast look: ``fast_thinking`` (``llm.Client.variant``) and ``fast_model`` when it names one; a client
    without those (a test's) is used as it is.  The copies share what the client learnt about the server."""
    conf = router_of(settings)
    out = client
    variant = getattr(client, "variant", None)
    if callable(variant):
        out = variant(conf["fast_thinking"])
    model = str(conf.get("fast_model") or "")
    provider = getattr(out, "provider", None)
    if model and isinstance(provider, dict) and provider.get("model") != model:
        out = copy.copy(out)
        out.provider = {**provider, "model": model}
    return out


ESCALATE = "escalate_to_deep"


class FastRegistry:
    """Publish a stable subset, but block even hallucinated calls to hidden tools."""

    def __init__(self, registry: Any, deep: Iterable[str] = DEEP_TOOLS, *, prune_tools: bool = True) -> None:
        self._registry, self._deep = registry, frozenset(deep)
        self.escalated, self.why = False, ""
        self._route = Tool(
            ESCALATE, "认款对图、寄退样建单、改佣建链、调库、填表手卡、读文件链接或复杂比价纠纷时调用，立即切完整模式重办。",
            {"type": "object", "properties": {"reason": {"type": "string"}}, "required": ["reason"]},
            LOCAL, self._escalate, parallel_safe=False) if prune_tools else None

    def tools(self) -> List[Tool]:
        tools = self._registry.tools()
        if self._route is None:
            return tools
        return [t for t in tools if t.name not in self._deep] + [self._route]

    def get(self, name):
        if name == ESCALATE and self._route is not None:
            return self._route
        return self._registry.get(name)

    def _escalate(self, ctx, args):
        reason = args.get("reason") if isinstance(args, dict) else ""
        return self._stop("model:" + (reason[:40] if isinstance(reason, str) else ""))

    def _stop(self, why):
        if not self.escalated:
            self.escalated, self.why = True, why
        return ToolResult(ESCALATE_TEXT, error=True, issue="route")

    def call(self, ctx: Any, name: str, args: Any) -> ToolResult:
        if name in self._deep or (self.escalated and self._route is not None):
            return self._stop(f"tool:{name}")
        if name == ESCALATE and self._route is not None:
            return self._escalate(ctx, args)
        return self._registry.call(ctx, name, args)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._registry, name)


class FastClient:
    """The model of a fast look: after an escalation it answers the session's next request itself, with nothing (no request
    goes out), so the session ends at once."""

    def __init__(self, client: Any, registry: FastRegistry) -> None:
        self._client, self._registry = client, registry

    def chat(self, system: str, messages: List[Dict[str, Any]], tools: List[Any], **options: Any) -> Reply:
        if self._registry.escalated:
            return Reply(text="", message={"role": "assistant", "content": [{"type": "text", "text": "（转为完整处理）"}]})
        return self._client.chat(system, messages, tools, **options)

    def __getattr__(self, name: str) -> Any:
        return getattr(self._client, name)


def escalation(session: Any) -> str:
    """Why a fast look must run again on the deep track ("" when it need not): a deep tool, or its steps ran out."""
    registry = getattr(session, "registry", None)
    if isinstance(registry, FastRegistry) and registry.escalated:
        return registry.why or "tool"
    if getattr(session, "capped", False):
        return "capped"
    return ""

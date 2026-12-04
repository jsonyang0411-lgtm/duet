"""建链接 (2026-12-01; 合作单指令, PRM_WECHAT_COMMANDS: src/prm/admin_commands.py): the admin starts her 专属佣金 and 专属链接
(抖音) or her 口令 plan (小红书) from WeChat, without waiting for her to say something.

The owner (2026-12-01): 「要加一条微信指令（或控制台按钮），比如「建链接 名字」，照起草备注里写的款和前缀出预览，你回「执行」才建。」  On
2026-11-30 an agency asked for links, nothing more was written in her group that drafted one, and the links were built by
hand from another machine.

「建链接 <名字> [编码 / 货盘序号 / 抖店商品 ID …] [【前缀】] [抖音|小红书]」 starts a RUN (``LinkCommand.ask``): the products
the admin asked for, in order, each its 专属佣金 step and then its 专属链接 step (抖音), or one 口令 step (小红书).  A step is
a draft job of the chain's own kind (``PrmService._dispatch_step``: the system lane, ``meta.system_note``; a reply draft to
her message neither puts it out of date nor is put out of date by it), previewed read-only by the worker, waiting for a
person whatever its gate, run only on 「执行 N」 / 「批准并执行」: nothing here writes to a platform or sends her anything.

The run is its own sequence (review 2026-12-01 #1, #2), independent of any round of the chain: its record is the deal's
``prm_meta`` row ``link_run:<deal>`` (``_load`` / ``_save``; nothing deal-wide: the deal's 「专属链接前缀」 slot is never
written, the prefix travels with the run's steps); each step's note ends with the run's mark 〔建链接 <run>·<step>〕
(``MARK``), so the job the bot drafts again by itself (人工接管 while it was written, the Mac not able to ask the bot:
``_owe_step`` → ``sweep_owed_steps``) is still the run's (``_adopt``).  ``advance`` moves it on: from the platform's result
(``after_platform``: never handed to ``_chain_next``), a person's decision (``decided``: 「不发」 ends it), a draft back
(``drafted``) and the sender thread (``sweep``, which also dispatches a step that had to wait: a takeover, another step of
hers under way).  It ends (``_end``) on 「不发」, a red result, a step that brought no action, a failed job; done when
every product is opened and built (the bot's record: products already opened / built are skipped).  The next 「建链接」
says where the last one stopped.  A restart reads the record and goes on from the jobs and packets.

- 抖音: her UID (``_uid``: the 起草备注's 「UID …」 (refused when the bot knows it as another creator's), her verified 抖店
  sample order's, a link's, the 达人名单's, a boss's forwarded record's; then her 资料卡's, PRM_ACCOUNT_CARD, the answer
  saying where it is from, refused as the note's; a card with her 抖音号 and no UID yet says so, one with two sayings
  of her 抖音 account says the owner settles them first); the products (``_products``): the ones typed
  after her name, else the ones her 起草备注 names (``read_note``: read conservatively; a negation near a code, a number
  after 货盘 that reads as a date, a version or a count, two prefixes or one taken back: nothing is guessed, the answer
  says what was read and asks for them typed), else her newest sample order the bot knows (one it made: its products by
  id; one made by hand and synced into her deal: the worker reads its codes, PRM_DRAFT_CONTEXT on).  Codes are resolved by
  the drafting worker through the catalogue (kb/products.md's 「编码」), never by a name; its action's ``note`` says
  「对应：<编码> → <商品 ID>」 and the bot checks it (``asked``): the notice shows 「你要的 <编码>：<商品名>」, a mismatch or
  no mapping is 要注意.  The prefix: typed 【…】, else the note's, else the deal's own (her words), else the Mac's case
  file or her (two different ones: asked).
- 小红书: her 口令 plan, xhs.direct_plan's ``items_from`` shape (the worker takes her sample orders' products by code, reuses
  a plan she has, reads the 口令 back); her 小红书号 needed (her 资料卡's last, as the UID).  Codes typed after her name
  (2026-12-03; codes only, NAMED_MAX at most): the 口令 of those styles, xhs.direct_plan's named shape (``styles``: each
  one 小红书 product of the catalogue, a plan she has gets the lacking ones added); the step's ``meta.step.styles`` are
  the admin's codes, which the worker takes without a photo (a person typed them); codes typed with no 「小红书」, her
  抖音 UID unknown and her 小红书号 known: 小红书.

Her ids appear in the admin's chat by their last TAIL characters only; the log has deal ids and counts.
"""

from __future__ import annotations

import json
import logging
import re
import time
import unicodedata
from typing import Callable, Optional

from . import card_use, contact, platforms, premise
from .store import (APPROVED, DROPPED, EXECUTING, FAILED, LANE_SYSTEM, NO_REPLY, PENDING, SENDING, SENT, SUPERSEDED)

logger = logging.getLogger(__name__)

WORD = "建链接"
EVENT, END_EVENT = "link_cmd", "link_cmd_end"     # the deal's record: a run started (actor admin) / ended (system)
ASKED = "link_asked"                    # a step's packet meta: 「你要的 <编码>：<商品名>」 (the review's notice shows it)
RUN_KEY = "link_run:{}"                 # prm_meta: a deal's run (JSON)
RUNS_KEY = "link_runs"                  # prm_meta: the deals that have one (JSON list)
RUNNING, DONE, ENDED = "running", "done", "ended"
TAIL = 4
CLOSED = ("closed",)                    # stages at which nothing is made (结案)
DY_TOOLS = ("dy.designated_commission", "dy.channel_goods")
XHS_TOOLS = ("xhs.direct_plan",)
TYPED, NOTED, ORDER, HAND, SAMPLES = "typed", "note", "order", "hand", "samples"
SOURCE_WORDS = {TYPED: "你给的编码", NOTED: "起草备注", ORDER: "她最近的寄样单", HAND: "她最近的寄样单",
                SAMPLES: "她最近的寄样单"}
COMMISSION, LINK, ANY, NEXT, PLAN = "commission", "link", "any", "next", "plan"     # what a step asks for
REFS_MAX = 20                           # products one command names at most
HAND_MAX = 30                           # steps a run of a hand-made order takes at most
SWEEP_SEC = 60                          # the sender thread looks at the runs at most this often
RUN_MAX_SEC = 7 * 86400                 # a run waiting longer than this ends
KEEP_SEC = 7 * 86400                    # a run's record is kept this long after it ended (then removed: her ids in it)
TELL_TRIES = 6                          # a line WeChat did not take: tried again this many rounds
MARK = re.compile(r"〔建链接 (\d+)·(\d+)〕")
MAPPING = re.compile(r"对应\s*[:：]\s*([^\s→]+?)\s*(?:→|->|=>)\s*(\d{6,25})")

# ── what is typed after her name ──────────────────────────────────────────

_CODE = r"A7\d{6,}[A-Z]?(?:-[A-Z0-9]+)?"
_TOKEN = re.compile(rf"^(?:(?P<code>{_CODE})|(?P<item>\d{{18,20}})|(?:货盘)?(?P<no>0?[1-9]|[1-9]\d)(?:号|款)?)$")
_PREFIX_TOKEN = re.compile(r"^【[^【】]{1,20}】$")
PLATFORM_WORDS = {"抖音": "dy", "抖店": "dy", "小红书": "xhs"}
_SPLIT = re.compile(r"[^\s,，、;；/]+")
_UID = re.compile(r"^[0-9]{6,25}$")
_HEX24 = re.compile(r"^[0-9a-fA-F]{24}$")
_DIGITS = re.compile(r"\d{6,}")


def ref_of(token) -> Optional[tuple]:
    """A word typed after her name: ``("code", "A7…")`` (an ERP style or SKU code), ``("item", "…")`` (a 抖店 product
    id: 18–20 digits, so a UID is none), ``("huopan", "02")`` (a 货盘 number, 1–99), ``("prefix", "【…】")`` (the 专属链接
    prefix), ``("platform", "dy" | "xhs")``; None for anything else (a part of her name)."""
    text = unicodedata.normalize("NFKC", str(token or "")).strip()
    if text in PLATFORM_WORDS:
        return ("platform", PLATFORM_WORDS[text])
    raw = str(token or "").strip()
    if _PREFIX_TOKEN.match(raw):
        return ("prefix", raw)
    m = _TOKEN.match(text.upper())
    if m is None:
        return None
    if m.group("code"):
        return ("code", m.group("code"))
    if m.group("item"):
        return ("item", m.group("item"))
    return ("huopan", f"{int(m.group('no')):02d}")


def readings(rest: str) -> tuple:
    """Every way 「建链接 <rest>」 reads: ``((name, refs), …)``, the longest name first, the words after it all refs
    (``ref_of``); the name keeps at least its first word.  The admin's command takes the longest name that matches a
    creator (src/prm/admin_commands.py ``_links_reading``)."""
    rest = str(rest or "").strip()
    tokens = list(_SPLIT.finditer(rest))
    if not tokens:
        return ((rest, ()),)
    tail_ = 0
    for t in reversed(tokens[1:]):
        if ref_of(t.group(0)) is None:
            break
        tail_ += 1
    out = []
    for cut in range(len(tokens), len(tokens) - tail_ - 1, -1):
        out.append((rest[:tokens[cut - 1].end()].strip(), tuple(t.group(0) for t in tokens[cut:])))
    return tuple(out)


# ── what a 起草备注 says (read conservatively: review 2026-12-01 #3, #4) ──────

_NOTE_CODE = re.compile(rf"(?<![0-9A-Za-z]){_CODE}(?![0-9A-Za-z])")
_CLAUSE = re.compile(r"[\n。；;！!？?，,]+")
_SENTENCE = re.compile(r"[\n。；;！!？?]+")
NEGATIONS = ("不要", "不开", "不建", "不做", "不用", "不需要", "不想", "别", "取消", "换掉", "去掉", "删掉", "算了")
_HUOPAN = re.compile(r"货盘\s*(?:的)?\s*(?:序号|编号)?\s*[:：]?\s*")
_HUOPAN_NO = re.compile(r"(\d+)(\s*(?:号)?)")
_HUOPAN_SEP = re.compile(r"\s*(?:[、,，/]|和)\s*")
# what right after a number makes it no 货盘 number: a date / a version (11-16, 11.16, 11月), a count (24 款, 2 次 …)
_NOT_NUMBER = re.compile(r"^\s*(?:[-－/.．~～至到]\s*\d|[月日年版款次个顶件张天条份周期轮%])")
_NOT_NUMBER_SHOWN = re.compile(r"\s*(?:[-－/.．~～至到]\s*\d+|[月日年版款次个顶件张天条份周期轮%])")
_BRACKET = re.compile(r"【[^【】]*专属[^【】]*】")
RETRACT = ("不要前缀", "不用前缀", "不加前缀", "去掉前缀", "前缀不要", "前缀不用", "前缀去掉", "改成", "换成", "改为", "改了")


def read_note(note) -> dict:
    """What a 起草备注 names for 建链接: ``{"refs": [(kind, value)], "found": [what the answer lists], "prefix": "",
    "prefixes": [every one read], "doubts": [why it cannot be taken as it is]}``.  A code (A7…) anywhere; a 货盘 number
    only right after 「货盘」 (「货盘 02、05」), never a bare number; a clause (between 「，」「。」, lines) with a negation
    (``NEGATIONS``) makes its codes and numbers doubts, so does a number after 货盘 that reads as a date, a version or a
    count (``_NOT_NUMBER``: 「货盘 11-16 版」「货盘 24 款」「货盘 2 次」), or that is 0 / three digits; the prefix: the 【…专属】
    of the note and a sentence that says 「前缀」 (``_link_read``), two different ones, or one with a sentence that takes it
    back or changes it (``RETRACT``), are doubts.  Nothing is guessed: with a doubt the command makes nothing."""
    from .service import _link_read                  # (the service imports this module)
    text = unicodedata.normalize("NFKC", str(note or ""))
    refs, found, doubts, prefix_doubts = [], [], [], []

    def add(ref: tuple, shown: str) -> None:
        if ref not in refs:
            refs.append(ref)
            found.append(shown)

    for clause in _CLAUSE.split(text):
        neg = next((w for w in NEGATIONS if w in clause), "")
        for m in _NOTE_CODE.finditer(clause.upper()):
            if neg:
                doubts.append(f"{m.group(0)} 那句里有「{neg}」")
                found.append(f"{m.group(0)}（那句里有「{neg}」）")
            else:
                add(("code", m.group(0)), m.group(0))
        for m in _HUOPAN.finditer(clause):
            at = m.end()
            while True:
                n = _HUOPAN_NO.match(clause, at)
                if n is None:
                    break
                number, after = n.group(1), clause[n.end():]
                if len(number) > 2 or int(number) == 0 or _NOT_NUMBER.match(after):
                    extra = _NOT_NUMBER_SHOWN.match(after)
                    shown = f"货盘 {number}{extra.group(0).strip() if extra else ''}"
                    doubts.append(f"「{shown}」像日期、版本或数量")
                    found.append(f"{shown}（像日期、版本或数量）")
                    break
                if neg:
                    doubts.append(f"货盘 {int(number):02d} 那句里有「{neg}」")
                    found.append(f"货盘 {int(number):02d}（那句里有「{neg}」）")
                else:
                    add(("huopan", f"{int(number):02d}"), f"货盘 {int(number):02d}")
                sep = _HUOPAN_SEP.match(clause, n.end())
                if sep is None:
                    break
                at = sep.end()
    prefixes: list = []
    sentences = [s for s in _SENTENCE.split(text) if "专属" in s or "前缀" in s]
    for sentence in sentences:
        parts = _BRACKET.findall(sentence) or ([sentence] if "前缀" in sentence else [])
        for part in parts:
            reading, wish = _link_read(part)
            value = (wish or {}).get("prefix") or (wish or {}).get("long") or ""
            if reading == "yes" and value and value not in prefixes:
                prefixes.append(value)
    taken_back = next((w for w in RETRACT if w in text), "") if prefixes else ""
    if len(prefixes) > 1:
        prefix_doubts.append("有两个前缀：" + "、".join(prefixes))
    elif prefixes and taken_back:
        prefix_doubts.append(f"写了前缀{prefixes[0]}，又写了「{taken_back}」")
    elif prefixes:
        sentence = next(s for s in sentences if prefixes[0] in s or "前缀" in s)
        if _link_read(sentence)[0] == "no":
            prefix_doubts.append(f"前缀{prefixes[0]}那句说不要了")
    return {"refs": refs, "found": found, "prefix": prefixes[0] if len(prefixes) == 1 and not prefix_doubts else "",
            "prefixes": prefixes, "ref_doubts": doubts, "prefix_doubts": prefix_doubts,
            "doubts": doubts + prefix_doubts}


def note_refs(note) -> list:
    """The products a 起草备注 names when it is plain (``read_note`` without a doubt about them), else []."""
    read = read_note(note)
    return [] if read["ref_doubts"] else read["refs"]


def note_prefix(note) -> str:
    """The one prefix a 起草备注 names, taken back by nothing (``read_note``); "" else."""
    return read_note(note)["prefix"]


def tail(value) -> str:
    """An id as the admin's chat shows it: 「…」 and its last TAIL characters."""
    value = str(value or "").strip()
    return value if len(value) <= TAIL else "…" + value[-TAIL:]


def ref_text(ref: tuple) -> str:
    kind, value = ref
    return f"货盘 {value}" if kind == "huopan" else value


def _ref_key(text) -> str:
    """A product reference as it is compared (the Mac's 「对应：02 → …」 with 「货盘 02」): NFKC, upper case, no 货盘 / 号 /
    spaces, a number as two digits."""
    value = re.sub(r"\s|货盘|号", "", unicodedata.normalize("NFKC", str(text or "")).upper())
    return f"{int(value):02d}" if value.isdigit() and len(value) <= 2 else value


def masked(text) -> str:
    """A text for the admin's chat: every run of 6 or more digits by its last TAIL (a UID, a phone number, an id), a
    labelled 微信号 masked (``contact.mask_contacts``)."""
    return contact.mask_contacts(_DIGITS.sub(lambda m: tail(m.group(0)), " ".join(str(text or "").split())))


def _clip(text, limit: int = 60) -> str:
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[:limit - 1] + "…"


# ── the answers ───────────────────────────────────────────────────────────

CLOSED_TEXT = "合作单已经「结案」，没起草：要建请先在控制台把阶段改回来"
BOTH_TEXT = "她有抖音 UID 也有小红书号，不知道建哪个，没起草：发「建链接 名字 抖音」或「建链接 名字 小红书」"
NO_ACCOUNT_TEXT = ("不知道她的抖音 UID，也不知道她的小红书号，没起草：用「备注 名字：UID 一串数字」或「备注 名字：小红书号 …」"
                   "把号写进起草备注（或者在达人名单里填上）再发「建链接 名字」")
NO_UID_TEXT = ("不知道她的抖音 UID（开专属佣金、绑专属链接要它）{known}，没起草：用「备注 名字：UID 一串数字」写进起草备注"
               "（或者在达人名单里填她的平台 UID）再发「建链接 名字」")
# (review 2026-12-04 L-h) her card holds two trusted accounts of one platform: never the first of them silently
TWO_XHS_TEXT = "她有 {n} 个小红书号（{tails}），不知道用哪个，没起草：用「备注 名字：小红书号 …」写进起草备注定下用哪个，再发「建链接」"
TWO_UID_TEXT = "她有 {n} 个抖音 UID（{tails}），不知道用哪个，没起草：用「备注 名字：UID 一串数字」写进起草备注定下用哪个，再发「建链接」"
NO_XHS_TEXT = ("不知道她的小红书号（建口令计划要它）{known}，没起草：用「备注 名字：小红书号 …」写进起草备注"
               "（或者在达人名单里填上）再发「建链接 名字」")
FOREIGN_UID_TEXT = "备注里的 UID {uid} 机器人记在另一位达人名下，没起草：核对后再发"
# PRM_ACCOUNT_CARD (2026-12-02): her card holds a 抖音号 but no UID yet (the owner is not sent to type it); a UID off her
# card the bot knows as another creator's
NO_UID_CARD_TEXT = ("不知道她的抖音 UID（开专属佣金、绑专属链接要它）：记着她的抖音号 {no}，UID 还没查到，没起草："
                    "查到以后再发「建链接 名字」")
FOREIGN_CARD_UID_TEXT = "机器人记着的 UID {uid}（{said}）记在另一位达人名下，没起草：核对后再发"
# ... and her card holds two sayings of her 抖音号 / UID (the owner is asked which, never sent to type one into the note)
NO_UID_CLASH_TEXT = ("她的抖音号 / 抖音 UID 资料卡上记着两个说法，机器人先不用，没起草：先定是哪个（回机器人问的「号 名字 编号」，"
                     "或者发「号 名字 UID 号码」），再发「建链接 名字」")
NO_PRODUCTS_TEXT = ("不知道建哪几款，没起草：她没有机器人知道的抖店寄样单，起草备注里也没写款的编码。发「建链接 名字 编码…」"
                    "（A7 开头的编码、货盘序号），或者用「备注 名字：…」写上款的编码再发")
HAND_UNKNOWN_TEXT = ("她最近的寄样单 {order} 是手动建的，机器人不知道上面是哪几款，没起草：发「建链接 名字 编码…」，"
                     "或者用「备注 名字：…」写上款的编码再发")
NOTE_DOUBT_TEXT = ("起草备注里读到：{found}。看不准（{why}），没起草：请在名字后面写上要建的款（编码或货盘序号）和前缀，"
                   "比如「建链接 名字 A7… 【某某专属】」")
PREFIX_CLASH_TEXT = ("起草备注写的前缀{note}和她说过的{hers}不一样，没起草：在名字后面写上用哪个，比如「建链接 名字 {hers}」")
# 小红书 with codes (2026-12-03): the 口令 of the styles named (xhs.direct_plan's ``items_from`` "named"); only codes
XHS_REFS_TEXT = ("小红书的口令只认款的编码（A7 开头的编码）：货盘序号、抖店商品 ID、【前缀】都用不了，没起草；"
                 "发「建链接 名字 编码… 小红书」，或者「建链接 名字」按她的寄样单建")
XHS_TOO_MANY_TEXT = f"小红书的口令一次最多点名 {platforms.NAMED_MAX} 款，没起草：分几次发"
TOO_MANY_TEXT = f"一次最多 {REFS_MAX} 个编码，没起草：分几次发"
ALL_DONE_TEXT = "{what}的专属佣金都开好、专属链接都建好了（机器人的记录），没再起草"
WAITING_TEXT = "已经有一份在等：#{id}（{label}），先处理它：没再起草"
RUNNING_TEXT = "#{id}（{label}）正在平台上执行：等它的结果，没再起草"
DRAFTING_TEXT = "Mac 正在写她「{what}」那一步的草稿，写好进「待审批」：没再起草"
OWED_TEXT = "她有一步还欠着（{why}）：没再起草"
IN_RUN_TEXT = "这次的建链接还在做（{where}）：没再起草"
LAST_TEXT = "上一次的建链接停在：{why}。"
FOLLOW_REVIEW = "预览好了微信里发通知，回「执行 N」才在平台上建"
FOLLOW_CONSOLE = "预览好了在控制台「待审批」，点「批准并执行」才在平台上建"
OFFLINE_TEXT = "（Mac 现在不在线：它上线以后才写）"
# The lines ``sweep`` tells the admin when a run stops at a step that brought no preview of what it asked for (review
# 2026-12-01 #5: 「worker 旧了」 only on evidence of it: an action the bot's check refused, an error that says so)
FAILED_LINE = "建链接 {who}：Mac 没写成这一步（{why}），没有预览，平台上什么都没做；这一次的建链接停在这里。{hint}"
REFUSED_LINE = ("建链接 {who}：Mac 交回的平台动作没过机器人这边的检查（{why}），草稿里去掉了它，平台上什么都不会做；"
                "这一次的建链接停在这里。多半是 Mac 的 worker 旧了：更新代码、重启 worker 以后再发一次「建链接」{drop}")
NO_ACTION_LINE = ("建链接 {who}：#{id} 这一步 Mac 没填平台动作（Mac 说：{why}），平台上什么都不会做；这一次的建链接停在这里"
                  "{drop}")
STALE_LINE = "建链接 {who}：#{id} 这一步的草稿没进待审批（她那边又有了新的一步，或者人工接管了），这一次的建链接停在这里：要的话再发一次"
OLD_HINT = "多半是 Mac 的 worker 旧了：更新代码、重启 worker 以后再发一次「建链接」"
CHECK_HINT = "看一下 Mac 的 worker，再发一次「建链接」"
OLD_WORDS = ("unknown action", "unknown_action", "不认识的平台动作", "items_from", "不接受这些参数", "extra_param")
REFUSED_MARK = "平台动作没过机器人这边的检查"

# ── what a step's draft is told (``meta.system_note``) ────────────────────

HEAD = "运营在微信里发了「建链接」，要给这位达人{what}（没等她开口：这一次没有她的新消息）。"
# 大脑 (PRM_PLAN=on, src/prm/plan.py, 2026-12-02): a run the deciding step started (``ask``'s ``by``): its steps are told
# the brain read her asking for it (her burst has its own reply draft), its answer names the codes as the brain's
BY_PLAN = "plan"
PLAN_HEAD = ("机器人的「大脑」读了她这一轮的话，她在要{asked}：要给这位达人{what}（她这一轮的话另有一份回复草稿回她，"
             "这一份只管这一步）。")
PLAN_ASKED = {"dy": "专属链接", "xhs": "口令"}
PLAN_CODES = "大脑从她的话里读到的编码"         # (SOURCE_WORDS[TYPED] of a run the brain started)
PLAN_PREFIX_FROM = "大脑从她的话里读到的"       # (the 【prefix】 the brain read, instead of 「你写的」)
RESOLVE = ("商品只按编码在 kb/products.md 里找（SKU 后面写的「编码」；A7 开头、后面没有颜色字母的是一整款；货盘序号先按 kb/ 里"
           "「货盘（11-16 版）的序号」那张表找到是哪一款；一串数字的是抖店商品 ID，照目录核对），只认抖店的商品，不要按标题、名字猜；"
           "编码对不上、或者一个编码对上两个抖店商品的，不填平台动作，在 reason 里写出来并把 needs_attention 设为 true。")
MAP_RULE = ("platform_action 的 note 开头写「对应：<这一款的编码，照上面写的> → <你填的商品 ID>」（系统按它核对是不是这一款），"
            "后面再写依据。")
LINK_HOW = "价格、库存不用填，系统按店里的做法算：日常价 9 折取整、每个颜色 100 件"
REPLY_RULE = ("开专属佣金那一份的 reply_draft 照 kb/ 写开好以后发给她的话，不写佣金比例（比例是老板谈的）；不用说就空着。"
              "建专属链接那一份的 reply_draft 写建好以后发给她的话，链接用 {链接}。")
RECORD_TAIL = "把这几个商品记进案卷：系统会一款一款接着派（先专属佣金、再专属链接）。"
MARK_TAIL = "（系统用的编号：〔建链接 {run}·{n}〕，不用管）"


class LinkCommand:
    """「建链接」 of one PRM service (see the module's doc).  ``service``: the PrmService (its store, relay, the chain's
    methods); on while its 合作单指令 are (PRM_WECHAT_COMMANDS)."""

    def __init__(self, service, *, clock: Callable[[], float] = time.time):
        self._service = service
        self._clock = clock
        self._looked = 0.0
        self._tries: dict = {}

    @property
    def on(self) -> bool:
        return bool(getattr(getattr(self._service, "deal_commands", None), "on", False))

    # ── the run's record ─────────────────────────────────────────────────

    def _load(self, deal_id) -> Optional[dict]:
        try:
            value = json.loads(self._service.store.meta_value(RUN_KEY.format(int(deal_id))) or "null")
        except (TypeError, ValueError):
            return None
        return value if isinstance(value, dict) else None

    def _save(self, run: dict) -> None:
        store = self._service.store
        store.set_meta_value(RUN_KEY.format(int(run["deal"])), json.dumps(run, ensure_ascii=False))
        deals = self._deals()
        if int(run["deal"]) not in deals:
            store.set_meta_value(RUNS_KEY, json.dumps([*deals, int(run["deal"])]))

    def _deals(self) -> list:
        try:
            value = json.loads(self._service.store.meta_value(RUNS_KEY) or "[]")
        except ValueError:
            value = []
        return [int(v) for v in value if isinstance(v, int)] if isinstance(value, list) else []

    def _forget(self, deal_id: int) -> None:
        store = self._service.store
        store.set_meta_value(RUN_KEY.format(int(deal_id)), "null")
        store.set_meta_value(RUNS_KEY, json.dumps([d for d in self._deals() if d != int(deal_id)]))

    @staticmethod
    def owns(note) -> bool:
        """Is this a 建链接 step's note (its mark)?  ``sweep_owed_steps`` sends such an owed step as it was (never the
        chain's 「stale」 rewrite: the run, not the deal, says whether links are wanted)."""
        return MARK.search(str(note or "")) is not None

    def _mark_of(self, job: Optional[dict]) -> Optional[tuple]:
        from ..relay.service import job_meta
        if not job:
            return None
        m = MARK.search(str(job_meta(job).get("system_note") or ""))
        return (int(m.group(1)), int(m.group(2))) if m else None

    def owns_job(self, job: Optional[dict]) -> bool:
        return self._mark_of(job) is not None

    def _mark_of_packet(self, packet: dict) -> Optional[tuple]:
        if not packet or not packet.get("job_id"):
            return None
        return self._mark_of(self._service._relay.store.get(int(packet["job_id"])))

    # ── the command ──────────────────────────────────────────────────────

    def ask(self, deal_id, refs=(), actor: str = "admin", by: str = "") -> dict:
        """「建链接」 for her deal: ``{"ok", "text", "code"}`` (``text``: the admin's answer after her name; ``code``
        prepared, waiting (the first step waits: a takeover, another step of hers), done, in_run, or why nothing was
        made).  ``by`` BY_PLAN (大脑, PRM_PLAN=on): the deciding step started it from her words, its ``refs`` the codes
        and 【prefix】 it read: the steps' notes and the answer say so (PLAN_HEAD, PLAN_CODES, PLAN_PREFIX_FROM); ""
        (the admin's command): today's words, byte for byte."""
        s = self._service
        store = s.store
        now = self._clock()
        deal = store.deal(int(deal_id))
        party = store.party(deal["party_id"]) if deal else None
        if deal is None or party is None or not party.get("active") or deal.get("purged_at"):
            return self._no("gone", "合作单不在了（停用了，或者收件信息清过了）：请到控制台看")
        self.advance(deal["id"], now)                    # (the run as it stands now)
        last = self._load(deal["id"])
        if last and last.get("state") == RUNNING:
            return self._no("in_run", IN_RUN_TEXT.format(where=self._where(last)))
        said_before = (LAST_TEXT.format(why=last.get("why") or "")
                       if last and last.get("state") == ENDED and not last.get("said") else "")
        if said_before:
            last["said"] = True
            self._save(last)
        out = self._ask(deal, party, list(refs or ()), now, actor, by)
        if said_before:
            out["text"] = said_before + out["text"]
        return out

    def _ask(self, deal: dict, party: dict, refs: list, now: float, actor: str, by: str = "") -> dict:
        s = self._service
        if deal.get("stage") in CLOSED:
            return self._no("closed", CLOSED_TEXT)
        words = [ref_of(r) for r in refs]
        if any(w is None for w in words):
            return self._no("refs", "名字后面只能写编码、货盘序号、抖店商品 ID、【前缀】（和「抖音」「小红书」）：没起草")
        products = [w for w in words if w[0] in ("code", "item", "huopan")]
        said = {w[1] for w in words if w[0] == "platform"}
        typed_prefixes = [w[1] for w in words if w[0] == "prefix"]
        if len(said) > 1:
            return self._no("platform", "「抖音」「小红书」只能写一个：没起草")
        if len(typed_prefixes) > 1:
            return self._no("prefix", "【前缀】只能写一个：没起草")
        if len(products) > REFS_MAX:
            return self._no("refs", TOO_MANY_TEXT)
        note = str(deal.get("draft_note") or "")
        read = read_note(note)
        # (review of 8f453df #6: only codes may be a 小红书 口令's styles; a 货盘序号 or a 抖店商品 ID is 抖店's, as before)
        codes = bool(products) and all(w[0] == "code" for w in products)
        platform, problem = self._platform(next(iter(said), ""), bool(products), deal, party, note, read, codes=codes)
        if problem:
            return self._no("account", problem)
        if platform == "dy":
            uid, where = self._uid(deal, party, note)
            if where == "起草备注里写的" and self._uid_elsewhere(uid, party):
                return self._no("foreign_uid", FOREIGN_UID_TEXT.format(uid=tail(uid)))
            if self._carded(deal, party, note) and self._uid_elsewhere(uid, party):
                return self._no("foreign_uid", FOREIGN_CARD_UID_TEXT.format(uid=tail(uid), said=where))
        with s._chain_lock:
            busy = self._busy(deal, party, platform)
            if busy:
                return busy
            if platform == "xhs":
                return self._xhs(deal, party, note, products, typed_prefixes, now, actor, by)
            return self._dy(deal, party, note, read, products, typed_prefixes[0] if typed_prefixes else "", now,
                            actor, by)

    @staticmethod
    def _no(code: str, text: str) -> dict:
        return {"ok": False, "code": code, "text": text}

    def _follow(self) -> str:
        s = self._service
        follow = FOLLOW_REVIEW if getattr(s.wechat_review, "on", False) else FOLLOW_CONSOLE
        return follow + ("" if s._worker_online() else OFFLINE_TEXT)

    # her accounts

    def _uid(self, deal: dict, party: dict, note: str) -> tuple:
        """Her 抖音 UID and where it came from (``(uid, words)``; ``("", "")`` none): her deal's (``_deal_uid``), else
        her card's (PRM_ACCOUNT_CARD: ``account_card.uid``, its entry's ``from``; none of a platform in conflict)."""
        uid, where = self._deal_uid(deal, party, note)
        if uid:
            return uid, where
        uid, where = card_use.card_uid(self._service, party["id"], "dy")
        return (uid, where) if _UID.match(uid) else ("", "")

    def _carded(self, deal: dict, party: dict, note: str) -> bool:
        """Is her 抖音 UID her card's (her deal knows none)?  False while PRM_ACCOUNT_CARD is off (nothing read)."""
        if card_use.reader(self._service) is None:
            return False
        return not self._deal_uid(deal, party, note)[0] and bool(self._uid(deal, party, note)[0])

    def _deal_uid(self, deal: dict, party: dict, note: str) -> tuple:
        """Her 抖音 UID as her deal knows it: the 起草备注's 「UID …」 (the admin's own word), her verified 抖店 sample
        order's (the chain's), a link's (not a 百应 conversation id), the 达人名单's, a boss's forwarded record's
        (PRM_BOSS_PREMISE)."""
        s = self._service
        for value in premise.accounts_in(note).get("uid") or []:
            if _UID.match(value):
                return value, "起草备注里写的"
        uid = str((s._creator_ids(deal["id"]) or {}).get("uid") or "")
        if _UID.match(uid):
            return uid, "聚水潭建单时查到的"
        for link in s.store.creator_links(party["id"]):
            if link.get("platform") == "dy" and link.get("uid_source") != "buyin_im" and _UID.match(str(link.get("uid") or "")):
                return str(link["uid"]), "合作单上关联的"
        for row in self._directory(party):
            if str(row.get("platform") or "").strip().upper() == "DY" and _UID.match(str(row.get("platform_uid") or "").strip()):
                return str(row["platform_uid"]).strip(), "达人名单上的"
        for account in s._premise_told(deal["id"]) if getattr(s, "_premise_on", False) else []:
            if account.get("kind") == "uid" and _UID.match(str(account.get("no") or "")):
                return str(account["no"]), "老板转来的聊天记录里的"
        return "", ""

    def _uid_elsewhere(self, uid: str, party: dict) -> bool:
        """Does the bot know this UID as another registered creator's (review 2026-12-01 #8): a verified 抖店 sample order
        of another deal, another creator's link, another wxid's row of the 达人名单?"""
        from .service import sample_creator_ids          # (the service imports this module)
        store = self._service.store
        for deal in store.deals():
            if int(deal["party_id"]) != int(party["id"]) and sample_creator_ids(store, deal["id"])[1] == uid:
                return True
        for link in store.creator_links():
            if int(link["party_id"]) != int(party["id"]) and str(link.get("uid") or "") == uid:
                return True
        directory = getattr(self._service, "creator_directory", None)
        try:
            rows = list(directory() or []) if directory is not None else []
        except Exception:
            logger.exception("PRM: 建链接: the creator list could not be read")
            rows = []
        return any(isinstance(r, dict) and str(r.get("wxid") or "") != str(party.get("wxid") or "")
                   and str(r.get("platform_uid") or "").strip() == uid for r in rows)

    def _xhs_no(self, deal: dict, party: dict, note: str, card: bool = True) -> tuple:
        """Her 小红书号 and where it came from: the 起草备注's 「小红书号 …」, her verified 小红书 sample order's, a link's, the
        达人名单's, a hand-made order synced into her deal, a boss's forwarded record's; then (``card``) her card's
        (PRM_ACCOUNT_CARD: its entry's ``from``; none of a platform in conflict)."""
        s = self._service
        ok = lambda v: bool(v) and platforms.creator_account_ok(v) and not _HEX24.match(v)     # noqa: E731
        for value in premise.accounts_in(note).get("xhs") or []:
            if ok(value):
                return value, "起草备注里写的"
        for packet in s.store.deal_packets(deal["id"], tools=("jst.sample_order",), statuses=(APPROVED, SENDING, SENT, FAILED)):
            data = packet.get("platform") or {}
            action, execution = data.get("action") or {}, data.get("execution") or {}
            if execution.get("outcome") == platforms.VERIFIED and action.get("creator_platform") == "xhs":
                value = str((execution.get("created") or {}).get("creator_account") or action.get("creator_account") or "")
                if ok(value.strip()):
                    return value.strip(), "她的寄样单上的"
        for link in s.store.creator_links(party["id"]):
            if link.get("platform") == "xhs" and ok(str(link.get("account") or "").strip()):
                return str(link["account"]).strip(), "合作单上关联的"
        for row in self._directory(party):
            if str(row.get("platform") or "").strip().upper() == "XHS" and ok(str(row.get("platform_no") or "").strip()):
                return str(row["platform_no"]).strip(), "达人名单上的"
        for row in self._hand_rows(deal):
            if str(row.get("platform") or "").upper() == "XHS" and ok(str(row.get("account") or "").strip()):
                return str(row["account"]).strip(), "她的寄样单上的"
        for account in s._premise_told(deal["id"]) if getattr(s, "_premise_on", False) else []:
            if account.get("kind") == "xhs" and ok(str(account.get("no") or "")):
                return str(account["no"]), "老板转来的聊天记录里的"
        number, where = card_use.card_no(s, party["id"], "xhs") if card else ("", "")
        return (number, where) if ok(number) else ("", "")

    def _xhs_carded(self, deal: dict, party: dict, note: str) -> bool:
        """Is her 小红书号 her card's (her deal knows none)?  False while PRM_ACCOUNT_CARD is off (nothing read)."""
        if card_use.reader(self._service) is None:
            return False
        return not self._xhs_no(deal, party, note, card=False)[0] and bool(self._xhs_no(deal, party, note)[0])

    def _douyin_no(self, deal: dict, party: dict, note: str) -> str:
        """Her 抖音号 (only for saying that the UID is what is missing)."""
        s = self._service
        for value in [*(premise.accounts_in(note).get("douyin") or []),
                      *((s._creator_ids(deal["id"]) or {}).get("douyin_ids") or []),
                      *(str(r.get("account") or "") for r in self._hand_rows(deal) if str(r.get("platform")).upper() == "DY"),
                      *(str(r.get("platform_no") or "") for r in self._directory(party)
                        if str(r.get("platform") or "").strip().upper() == "DY")]:
            if str(value or "").strip():
                return str(value).strip()
        return ""

    def _two(self, party: dict, platform: str, uid: str, xhs: str) -> str:
        """The line when the account this run needs is not known otherwise and her card holds two trusted ones of that
        platform (review 2026-12-04 L-h: never the first of them silently); "" else."""
        for want, missing, field, text in (("xhs", not xhs, "no", TWO_XHS_TEXT), ("dy", not uid, "uid", TWO_UID_TEXT)):
            if missing and platform in (want, ""):
                values = card_use.trusted(self._service, party["id"], want, field)
                if len(values) > 1:
                    return text.format(n=len(values), tails="、".join("尾号 " + tail(v) for v in values[:3]))
        return ""

    def _directory(self, party: dict) -> list:
        """The 达人名单's rows of her wxid (none when it cannot be read)."""
        directory = getattr(self._service, "creator_directory", None)
        if directory is None:
            return []
        try:
            rows = list(directory() or [])
        except Exception:
            logger.exception("PRM: 建链接: the creator list could not be read")
            return []
        return [r for r in rows if isinstance(r, dict) and str(r.get("wxid") or "") == str(party.get("wxid") or "")]

    def _hand_rows(self, deal: dict) -> list:
        """Our hand-made sample orders synced into her deal, the newest first."""
        rows = [r for r in self._service.store.hand_samples(limit=500) if r.get("deal_id") == deal["id"]]
        return sorted(rows, key=lambda r: float(r.get("applied_at") or r.get("created_at") or 0), reverse=True)

    def _newest_order(self, deal: dict, shop: str = "") -> Optional[dict]:
        """Her newest sample order the bot knows (of ``shop`` when given, review 2026-12-01 #7): ``{"kind": ORDER,
        "shop", "packet", "number", "items", "at"}`` (one the bot made, verified in 聚水潭: its products by id) or
        ``{"kind": HAND, "shop", "number", "at"}`` (one made by hand whose waybill went into her deal); None."""
        from .service import _order_at, order_items       # (the service imports this module)
        made = None
        for packet in self._service.store.deal_packets(deal["id"], tools=("jst.sample_order",),
                                                       statuses=(APPROVED, SENDING, SENT, FAILED)):
            data = packet.get("platform") or {}
            execution = data.get("execution") or {}
            action = data.get("action") or {}
            if execution.get("outcome") != platforms.VERIFIED or (shop and str(action.get("shop") or "") != shop):
                continue
            made = {"kind": ORDER, "shop": str(action.get("shop") or ""), "packet": packet,
                    "number": str((execution.get("created") or {}).get("sample_order_no") or ""),
                    "items": order_items(action), "at": _order_at(packet)}
            break
        for hand in self._hand_rows(deal):
            hand_shop = {"DY": "dy", "XHS": "xhs"}.get(str(hand.get("platform") or "").upper(), "")
            if shop and hand_shop != shop:
                continue
            at = float(hand.get("applied_at") or hand.get("created_at") or 0)
            if made is None or at > float(made["at"]):
                return {"kind": HAND, "shop": hand_shop, "number": str(hand.get("order_no") or ""), "at": at}
            break
        return made

    def _platform(self, said: str, typed: bool, deal: dict, party: dict, note: str, read: dict,
                  codes: bool = False) -> tuple:
        """``(platform, problem)``: the one typed; else 抖音 when products were typed or the note names products and her
        UID is known (codes are 抖店 products); else her newest sample order's shop; else the one account of hers the bot
        knows (two: asked); ``problem`` the line that says what is missing ("" when nothing is).  ``codes``: what was
        typed is codes only (2026-12-03: with her 抖音 UID unknown and her 小红书号 known, the 口令 of those styles; a
        货盘序号 or a 抖店商品 ID among them: 抖音, as before)."""
        uid, _ = self._uid(deal, party, note)
        xhs, _ = self._xhs_no(deal, party, note)
        platform = said or ("dy" if (typed and (uid or not xhs or not codes)) or (read["refs"] and uid) else "")
        if not platform:
            newest = self._newest_order(deal)
            platform = (newest or {}).get("shop") or ""
            if platform == "xhs" and not xhs and uid:
                platform = "dy"
            elif platform == "dy" and not uid and xhs:
                platform = "xhs"
        if platform not in ("dy", "xhs"):
            if uid and xhs:
                return "", BOTH_TEXT
            platform = "dy" if uid else "xhs" if xhs else ""
        carded, _ = card_use.card_no(self._service, party["id"], "dy", without_uid=True)
        # (PRM_ACCOUNT_CARD: two sayings of her 抖音 account on her card: the owner settles them, 「号 名字 …」)
        clash = any(e["platform"] == "dy" and e["conflict"] for e in card_use.entries(self._service, party["id"]) or [])
        two = self._two(party, platform, uid, xhs)
        if two:
            return "", two
        if not platform:
            if clash:
                return "", NO_UID_CLASH_TEXT
            if carded:                                 # (PRM_ACCOUNT_CARD: her 抖音号 is on her card, its UID not yet)
                return "", NO_UID_CARD_TEXT.format(no=tail(carded))
            douyin = self._douyin_no(deal, party, note)
            return "", NO_UID_TEXT.format(known=f"（只知道她的抖音号 {tail(douyin)}）") if douyin else NO_ACCOUNT_TEXT
        if platform == "dy" and not uid:
            if clash:
                return "", NO_UID_CLASH_TEXT
            if carded:
                return "", NO_UID_CARD_TEXT.format(no=tail(carded))
            douyin = self._douyin_no(deal, party, note)
            return "", NO_UID_TEXT.format(known=f"（只知道她的抖音号 {tail(douyin)}）" if douyin else "")
        if platform == "xhs" and not xhs:
            return "", NO_XHS_TEXT.format(known="")
        return platform, ""

    # what of hers is under way

    def _busy(self, deal: dict, party: dict, platform: str) -> Optional[dict]:
        """Something of hers under way that a new run would double or put out of date: a 专属 draft of the platform's
        (any lane) or a step's draft waiting or running, a step being drafted (her system-lane job), a step owed."""
        why = self._under_way(deal, party, XHS_TOOLS if platform == "xhs" else DY_TOOLS, answer=True)
        return why if isinstance(why, dict) else None

    def _under_way(self, deal: dict, party: dict, tools: tuple, answer: bool = False):
        """What of hers is under way (``answer``: as the command's answer, a dict; else a short why, "" for none)."""
        from .service import step_word                     # (the service imports this module)
        from ..relay.service import job_meta
        s = self._service
        for packet in s.store.deal_packets(deal["id"], statuses=(PENDING, EXECUTING)):
            if packet.get("tool") in tools or (packet.get("meta") or {}).get("lane") == LANE_SYSTEM:
                spec = platforms.ACTIONS.get(packet.get("tool") or "")
                label = str(spec["label"]).split(" · ")[-1] if spec else "上一步的草稿"
                running = packet["status"] == EXECUTING
                if not answer:
                    return f"#{packet['id']}（{label}）{'正在平台上执行' if running else '在待审批'}"
                return {"ok": False, "code": "running" if running else "waiting", "packet": packet["id"],
                        "text": (RUNNING_TEXT if running else WAITING_TEXT).format(id=packet["id"], label=label)}
        job = s._step_job(party)
        if job is not None:
            what = step_word(job_meta(job))
            return ({"ok": False, "code": "drafting", "text": DRAFTING_TEXT.format(what=what)} if answer
                    else f"Mac 正在写她「{what}」那一步")
        owed = next((n for n in deal.get("notices") or [] if n["key"] == "step"), None)
        if owed is not None:
            why = str(owed.get("text") or "")[:80]
            return {"ok": False, "code": "owed", "text": OWED_TEXT.format(why=why)} if answer else f"她有一步欠着（{why}）"
        return None if answer else ""

    # 小红书

    def _xhs(self, deal: dict, party: dict, note: str, named: list, prefixes: list, now: float, actor: str,
             by: str = "") -> dict:
        """Her 口令 plan: of her sample orders (no codes typed: as before), or of the styles the admin typed (2026-12-03:
        xhs.direct_plan's named shape, each code one 小红书 product the worker finds in the catalogue; codes only, at
        most NAMED_MAX)."""
        if named or prefixes:
            return self._xhs_named(deal, party, note, named, prefixes, now, actor, by)
        number, where = self._xhs_no(deal, party, note)
        run = self._new_run(deal, party, "xhs", SAMPLES, [], now, xhs=number, xhs_from=where,
                            unused=bool(read_note(note)["refs"]), **({"by": by} if by else {}))
        shown = tail(number) + (f"（{where}）" if self._xhs_carded(deal, party, note) else "")
        what = f"准备小红书口令计划（小红书号 {shown}）：按「{SOURCE_WORDS[SAMPLES]}」（聚水潭里她发出去过的全部款，几款看预览）"
        return self._start(run, deal, party, what, now, actor)

    def _xhs_named(self, deal: dict, party: dict, note: str, named: list, prefixes: list, now: float, actor: str,
                   by: str = "") -> dict:
        if prefixes or any(kind != "code" for kind, _ in named):
            return self._no("xhs_codes", XHS_REFS_TEXT)
        codes = list(dict.fromkeys(code.upper() for _, code in named))
        if len(codes) > platforms.NAMED_MAX:
            return self._no("refs", XHS_TOO_MANY_TEXT)
        number, where = self._xhs_no(deal, party, note)
        entries = [{"ref": code, "label": code, "item": "", "phase": PLAN} for code in codes]
        run = self._new_run(deal, party, "xhs", TYPED, entries, now, xhs=number, xhs_from=where, styles=codes,
                            **({"by": by} if by else {}))
        shown = tail(number) + (f"（{where}）" if self._xhs_carded(deal, party, note) else "")
        what = (f"准备小红书口令计划（小红书号 {shown}）：按「{SOURCE_WORDS[TYPED]}」：{'、'.join(codes)}"
                "（每个编码对上小红书的一个商品；她已经有在跑的计划就把缺的加进去，几款看预览）")
        return self._start(run, deal, party, what, now, actor)

    # 抖音

    def _dy(self, deal: dict, party: dict, note: str, read: dict, typed: list, typed_prefix: str, now: float,
            actor: str, by: str = "") -> dict:
        from .service import link_wish                     # (the service imports this module)
        uid, where = self._uid(deal, party, note)
        refs, source, order = list(typed), TYPED if typed else "", None
        if not refs:
            if read["ref_doubts"]:
                return self._no("note", NOTE_DOUBT_TEXT.format(found=self._found(read), why="；".join(read["doubts"])))
            refs, source = list(read["refs"]), NOTED if read["refs"] else ""
        if not refs:
            order = self._newest_order(deal, "dy")
            if order is None:
                return self._no("products", NO_PRODUCTS_TEXT)
            if order["kind"] == HAND and not getattr(self._service, "_draft_context", False):
                return self._no("products", HAND_UNKNOWN_TEXT.format(order=tail(order["number"])))
            source = order["kind"]
        # the prefix: typed, else the note's (one, taken back by nothing), else the deal's own (her words); two
        # different ones: asked (review 2026-12-01 #4)
        hers = link_wish(deal.get("slots")) or {}
        hers_prefix = hers.get("prefix") or hers.get("long") or ""
        if typed_prefix:
            prefix, prefix_from = self._prefix_value(typed_prefix), PLAN_PREFIX_FROM if by == BY_PLAN else "你写的"
            if not prefix:
                return self._no("prefix", f"前缀{typed_prefix}不能用（要写成「【某某专属】」，不带联系方式）：没起草")
        elif read["prefix_doubts"]:
            return self._no("note", NOTE_DOUBT_TEXT.format(found=self._found(read), why="；".join(read["prefix_doubts"])))
        elif read["prefix"] and hers_prefix and read["prefix"] != hers_prefix:
            return self._no("prefix", PREFIX_CLASH_TEXT.format(note=read["prefix"], hers=hers_prefix))
        elif read["prefix"]:
            prefix, prefix_from = read["prefix"], "起草备注写的"
        elif hers_prefix:
            prefix, prefix_from = hers_prefix, "她说过的"
        else:
            prefix, prefix_from = "", ""
        if source == ORDER:
            entries = [{"ref": item, "label": f"商品 {tail(item)}", "item": item, "phase": COMMISSION}
                       for item in order["items"]]
            for entry in entries:
                self._phase_known(deal, entry)
            if all(e["phase"] == DONE for e in entries):
                return {"ok": True, "code": "done", "text": ALL_DONE_TEXT.format(
                    what=f"她最近的寄样单 {tail(order['number'])} 的 {len(entries)} 款")}
        elif source == HAND:
            entries = []
        else:
            entries = [{"ref": ref_text(r), "label": ref_text(r), "item": r[1] if r[0] == "item" else "",
                        "phase": COMMISSION if r[0] == "item" else ANY} for r in refs]
            for entry in entries:
                if entry["item"]:
                    self._phase_known(deal, entry)
        run = self._new_run(deal, party, "dy", source, entries, now, uid=uid, uid_from=where, prefix=prefix,
                            prefix_from=prefix_from, order=(order or {}).get("number", ""), **({"by": by} if by else {}))
        if source == ORDER:
            listing = f"{tail(order['number'])}：" + "、".join(e["label"] for e in entries)
            done = sum(1 for e in entries if e["phase"] == DONE)
            listing += f"（其中 {done} 款已经开好、建好）" if done else ""
        elif source == HAND:
            listing = f"{tail(order['number'])}（手动建的，款由 Mac 照聚水潭里这张单认）"
        else:
            listing = "：" + "、".join(e["label"] for e in entries)
        prefix_words = (f"前缀{prefix}（{prefix_from}）" if prefix else "前缀还不知道（Mac 照案卷，或者问她）")
        shown = tail(uid) + (f"（{where}）" if self._carded(deal, party, note) else "")   # (PRM_ACCOUNT_CARD: from where)
        words = PLAN_CODES if by == BY_PLAN and source == TYPED else SOURCE_WORDS[source]
        what = (f"准备开专属佣金、建专属链接（抖音 UID {shown}）：按「{words}」{listing}，{prefix_words}，"
                "一次一款（先开专属佣金、再建链接）")
        return self._start(run, deal, party, what, now, actor)

    @staticmethod
    def _found(read: dict) -> str:
        shown = list(read["found"]) + [f"前缀{p}" for p in read["prefixes"]]
        return "、".join(shown) or "（没有编码和前缀）"

    @staticmethod
    def _prefix_value(text: str) -> str:
        """A typed 【…】 as the shop writes it (``platforms.title_prefix_of``), "" when it cannot be one."""
        try:
            return platforms.title_prefix_of(text)
        except platforms.ActionError:
            return ""

    def _phase_known(self, deal: dict, entry: dict) -> None:
        """A product known by id: its phase from the bot's record (专属佣金 open: its link; both: done)."""
        opened, made = self._opened(deal, entry["item"]), self._service._link_made(deal["id"], entry["item"])
        entry["phase"] = DONE if opened and made else LINK if opened else COMMISSION

    def _opened(self, deal: dict, item: str) -> bool:
        """Is this product's 专属佣金 open for her (a dy.designated_commission draft of it verified or running, or the
        invite card's)?"""
        from .service import COMMISSION_ACTIONS, _covered, action_target, platform_state
        return any(action_target((p["platform"] or {}).get("action") or {}, p["platform"])[0] == item
                   and (platform_state(p) in ("verified", "running") or _covered(p) is not None)
                   for p in self._service.store.deal_packets(deal["id"], tools=(COMMISSION_ACTIONS["dy"],)))

    def _record(self, deal: dict) -> str:
        """The bot's record of her 抖店 专属佣金 and 专属链接 (what is open, what is made), for the Mac to skip them."""
        from .service import COMMISSION_ACTIONS, LINK_ACTION, _covered, action_target, platform_state
        store = self._service.store
        opened, made = [], []
        for p in reversed(store.deal_packets(deal["id"], tools=(COMMISSION_ACTIONS["dy"], LINK_ACTION))):
            item = action_target((p["platform"] or {}).get("action") or {}, p["platform"])[0]
            if not item:
                continue
            if p["tool"] == LINK_ACTION:
                if platform_state(p) in ("verified", "running") and item not in made:
                    made.append(item)
            elif (platform_state(p) in ("verified", "running") or _covered(p) is not None) and item not in opened:
                opened.append(item)
        if not opened and not made:
            return "机器人的记录：她还没有开好的专属佣金、建好的专属链接。"
        return ("机器人的记录（以它为准，开过的不要再开、建过的不要再建）：专属佣金已开好 " + ("、".join(opened[:20]) or "无")
                + "；专属链接已建好 " + ("、".join(made[:20]) or "无") + "。")

    def _new_run(self, deal: dict, party: dict, platform: str, source: str, entries: list, now: float, **more) -> dict:
        return {"v": 1, "id": 0, "deal": int(deal["id"]), "party": int(party["id"]), "platform": platform,
                "source": source, "refs": entries, "state": RUNNING, "why": "", "at": now, "n": 0, "step": None,
                "tell": [], **more}

    def _start(self, run: dict, deal: dict, party: dict, what: str, now: float, actor: str) -> dict:
        """The run recorded (its event: what was asked, never her ids) and its first step asked for (``advance``)."""
        s = self._service
        run["id"] = s.store.add_event(deal["id"], party["id"], EVENT, {
            "platform": run["platform"], "source": run["source"], "count": len(run["refs"]),
            "refs": [e["label"] for e in run["refs"] if not e.get("item")][:REFS_MAX],
            **({"prefix": True} if run.get("prefix") else {})}, actor=actor, now=now)
        self._save(run)
        self.advance(deal["id"], now)
        run = self._load(deal["id"]) or run
        step = run.get("step") or {}
        logger.info("PRM: 建链接: deal %d: run %d (%s, %s, %d product(s)) started", deal["id"], run["id"], run["platform"],
                    run["source"], len(run["refs"]))
        if run.get("state") == DONE:
            return {"ok": True, "code": "done", "text": f"{what}；都已经开好、建好了（机器人的记录），没再起草"}
        if step.get("wait"):
            return {"ok": True, "code": "waiting", "text": f"{what}；这一步先等着：{step['wait']}（好了系统自动派）"}
        return {"ok": True, "code": "prepared", "text": f"{what}；{self._follow()}", "job": step.get("job")}

    def _where(self, run: dict) -> str:
        """Where a running run is, for the admin: which product of how many, and what it waits for."""
        refs = run.get("refs") or []
        step = run.get("step") or {}
        idx = step.get("ref")
        count = f"第 {idx + 1}/{len(refs)} 款" if isinstance(idx, int) and refs else "口令计划" \
            if run.get("platform") == "xhs" else "寄样单上的下一款"
        packet = (self._service.store.packet_for_job(int(step["job"])) if step.get("job") else None)
        if step.get("wait"):
            return f"{count}：等着：{step['wait']}"
        if packet is not None and packet["status"] == PENDING:
            return f"{count}：#{packet['id']} 在待审批"
        if packet is not None and packet["status"] == EXECUTING:
            return f"{count}：#{packet['id']} 正在平台上执行"
        return f"{count}：Mac 在写这一步"

    # ── the run goes on ──────────────────────────────────────────────────

    def after_platform(self, packet: dict, record: dict, now: float, late: bool = False) -> bool:
        """``PrmService._after_platform``: a platform result of a 建链接 step goes to its run (``advance``), never to the
        chain's round (review 2026-12-01 #1).  True when the packet is a run's step."""
        mark = self._mark_of_packet(packet)
        if mark is None:
            return False
        if not late:
            self.advance(packet["deal_id"], now)
        return True

    def decided(self, packet: dict, now: float) -> bool:
        """``PrmService._chain_decided``: a person's decision on a 建链接 step (「不发」 ends its run) goes to its run.
        True when the packet is a run's step (the chain's round is not told)."""
        if self._mark_of_packet(packet) is None:
            return False
        self.advance(packet["deal_id"], now)
        return True

    def drafted(self, job: dict, deal_id: int, now: float) -> bool:
        """``PrmService.on_result``: a 建链接 step's draft came back: its run looks at it now (a draft without an action
        ends it), never the chain's round.  True when the job is a run's step."""
        if not self.owns_job(job):
            return False
        self.advance(deal_id, now)
        return True

    def advance(self, deal_id, now: Optional[float] = None) -> None:
        """Move the deal's run on (under the chain's lock): look at its step (``_look``: the job the bot drafts again by
        itself followed, ``_adopt``), then ask for the next one (``_next``, ``_dispatch``) or end it.  Never raises."""
        s = self._service
        now = self._clock() if now is None else now
        try:
            with s._chain_lock:
                run = self._load(deal_id)
                if not run or run.get("state") != RUNNING:
                    return
                deal = s.store.deal(int(deal_id))
                party = s.store.party(deal["party_id"]) if deal else None
                if (deal is None or party is None or not party.get("active") or deal.get("purged_at")
                        or deal.get("stage") in CLOSED):
                    self._end(run, "合作单停用了、清理过或者结案了", now)
                    return
                if now - float(run.get("at") or now) > RUN_MAX_SEC:
                    self._end(run, f"等了 {RUN_MAX_SEC // 86400} 天还没做完", now)
                    return
                for _ in range(len(run["refs"]) * 2 + 4):
                    step = run.get("step")
                    if step and step.get("job"):
                        verdict = self._look(run, step, deal, party, now)
                        if verdict == "wait":
                            self._save(run)
                            return
                        if verdict == "end":
                            return
                    target = self._next(run, deal)
                    if target is None:
                        self._finish(run, now)
                        return
                    self._dispatch(run, deal, party, target, now)
                    self._save(run)
                    return
                self._save(run)
        except Exception:
            logger.exception("PRM: 建链接: the run of deal %s could not go on", deal_id)

    def _adopt(self, run: dict, step: dict, deal: dict, party: dict) -> None:
        """The job of this step the bot asked for again by itself (an owed step sent by ``sweep_owed_steps``: the same note,
        the same mark), newest: the step follows it."""
        relay = self._service._relay.store
        open_job = self._service._step_job(party)
        if open_job is not None and self._mark_of(open_job) == (run["id"], step["n"]):
            step["job"] = int(open_job["id"])
            return
        for event in self._service.store.events(deal["id"], limit=20, kinds=("next_step",),
                                                since=float(step.get("at") or 0)):
            job_id = event["detail"].get("job")
            if isinstance(job_id, int) and job_id > int(step["job"]) \
                    and self._mark_of(relay.get(job_id)) == (run["id"], step["n"]):
                step["job"] = job_id
                return

    def _look(self, run: dict, step: dict, deal: dict, party: dict, now: float) -> str:
        """What became of the run's step: "wait" (being written, waiting for a person or the platform, owed by the bot
        itself), "next" (its action verified: the run's products move on) or "end" (ended here)."""
        from .service import _covered, platform_state, written_state
        s = self._service
        self._adopt(run, step, deal, party)
        job = s._relay.store.get(int(step["job"]))
        packet = s.store.packet_for_job(int(step["job"])) if job is not None else None
        if job is not None and (job["status"] in ("pending", "running")
                                or (packet is None and not job.get("delivered"))):
            return "wait"                              # (being written, or its answer not taken in yet)
        who = s.wechat_review.creator_name(party, deal["id"])
        if packet is None:
            if self._owed_here(deal, run, step):
                return "wait"                          # (the bot drafts it again by itself: no word)
            if job is None:
                self._end(run, "这一步的草稿任务不见了", now)
            elif job["status"] == "cancelled":
                self._end(run, "这一步的草稿任务被取消了", now)
            else:
                from .service import _job_error
                why = "Mac 失联了" if job["status"] == "lost" else (_job_error(job) if job["status"] == "failed"
                                                                 else "交回的草稿用不了")
                hint = OLD_HINT if any(w in why for w in OLD_WORDS) else CHECK_HINT
                self._end(run, f"Mac 没写成这一步（{_clip(masked(why), 40)}）", now,
                          FAILED_LINE.format(who=who, why=_clip(masked(why)), hint=hint))
            return "end"
        tools = XHS_TOOLS if run["platform"] == "xhs" else DY_TOOLS
        action = ((packet.get("platform") or {}).get("action") or {})
        status = packet["status"]
        if packet.get("tool") not in tools:
            # (no action: the Mac did as it was told — no prefix known, nothing left — or declined; or the bot's check
            # took it out)
            if status == SUPERSEDED and self._owed_here(deal, run, step):
                return "wait"
            if status == SUPERSEDED:
                self._end(run, f"#{packet['id']} 没进待审批", now, STALE_LINE.format(who=who, id=packet["id"]))
                return "end"
            reason = str(packet.get("reason") or "")
            drop = f"；草稿 #{packet['id']} 在「待审批」里，不要就「不发 {packet['id']}」" if status == PENDING else ""
            if REFUSED_MARK in reason:
                why = reason.split(REFUSED_MARK, 1)[1].split("）", 1)[0].lstrip("（")
                self._end(run, f"#{packet['id']} 的平台动作没过机器人这边的检查", now,
                          REFUSED_LINE.format(who=who, why=_clip(masked(why)), drop=drop))
            elif run["platform"] == "dy" and self._may_skip(run, step, deal):
                # (as told: a link with no prefix known asks her; a hand-made order with nothing left; a code the Mac
                # found opened and built)
                if step.get("kind") == NEXT:
                    self._finish(run, now)
                elif step.get("kind") == ANY:
                    run["refs"][step["ref"]]["phase"] = DONE
                    run["step"] = None
                    return "next"
                else:
                    self._end(run, f"#{packet['id']} 没建链接：前缀还不知道，草稿问她前缀", now)
            else:
                hidden = s.wechat_review._hide({"party_id": party["id"], "deal_id": deal["id"], "meta": {}},
                                               str(packet.get("reason") or "Mac 没说为什么"))
                self._end(run, f"#{packet['id']} 这一步没填平台动作", now,
                          NO_ACTION_LINE.format(who=who, id=packet["id"], why=_clip(masked(hidden)), drop=drop))
            return "end"
        if status in (PENDING, EXECUTING):
            return "wait"
        if status == SUPERSEDED:
            if self._owed_here(deal, run, step):
                return "wait"
            self._end(run, f"#{packet['id']} 没进待审批", now, STALE_LINE.format(who=who, id=packet["id"]))
            return "end"
        if status == DROPPED and _covered(packet) is None:
            self._end(run, f"运营点了「不发」#{packet['id']}", now)
            return "end"
        state = platform_state(packet)
        if state == "verified" or _covered(packet) is not None:
            self._moved_on(run, step, action, packet)
            run["step"] = None
            return "next"
        if status == FAILED:
            outcome = written_state((packet.get("platform") or {}).get("execution"), packet.get("outcome", ""))
            self._end(run, f"#{packet['id']} 没核验成功（{'结果不确定' if outcome == 'uncertain' else '没做成'}）", now)
            return "end"
        self._end(run, f"#{packet['id']} 没走到平台上", now)
        return "end"

    def _may_skip(self, run: dict, step: dict, deal: dict) -> bool:
        """May this step's draft rightly have no action (its note said so)?  A link with no prefix known (the draft asks
        her), a step of a hand-made order (nothing left), a code while the bot's record has a product opened and built
        (the Mac may have found it done); never otherwise (a 专属佣金 nothing of hers was opened for)."""
        from .service import LINK_ACTION, platform_state
        if step.get("kind") == LINK:
            return not run.get("prefix")
        if step.get("kind") == NEXT:
            return True
        return step.get("kind") == ANY and any(
            platform_state(p) == "verified" for p in self._service.store.deal_packets(deal["id"], tools=(LINK_ACTION,)))

    def _owed_here(self, deal: dict, run: dict, step: dict) -> bool:
        """Is the step owed by the bot itself (the deal's ``step`` notice with its note: ``_unasked``, a takeover while it
        was written): it drafts it again with the same mark."""
        deal = self._service.store.deal(deal["id"]) or deal
        mark = f"〔建链接 {run['id']}·{step['n']}〕"
        return any(n["key"] == "step" and mark in str(n.get("note") or "") for n in deal.get("notices") or [])

    def _moved_on(self, run: dict, step: dict, action: dict, packet: dict) -> None:
        """A verified action of the step: its product's phase moves on (专属佣金 → its link → done; a 口令: done); a step
        of a hand-made order adds the product it found (the Mac's 「对应」)."""
        tool = action.get("action")
        item = str(action.get("item_id") or "")
        if run["platform"] == "xhs":
            run["plan_done"] = True
            return
        idx = step.get("ref")
        if idx is None:                                # (a hand-made order's next product)
            m = MAPPING.search(str(action.get("note") or ""))
            run["refs"].append({"ref": m.group(1) if m else f"商品 {tail(item)}",
                                "label": m.group(1) if m else f"商品 {tail(item)}", "item": item, "phase": COMMISSION})
            idx = len(run["refs"]) - 1
        entry = run["refs"][idx]
        entry["item"] = entry.get("item") or item
        entry["phase"] = LINK if tool == "dy.designated_commission" else DONE

    def _next(self, run: dict, deal: dict) -> Optional[dict]:
        """The run's next step: ``{"ref": index | None, "kind"}``; None when nothing is left."""
        if run["platform"] == "xhs":
            return None if run.get("plan_done") or run.get("n") else {"ref": None, "kind": PLAN}
        for idx, entry in enumerate(run["refs"]):
            if entry["phase"] == DONE:
                continue
            if entry.get("item"):
                self._phase_known(deal, entry)         # (opened or built meanwhile, by another draft: skipped)
                if entry["phase"] == DONE:
                    continue
                return {"ref": idx, "kind": entry["phase"]}
            return {"ref": idx, "kind": ANY}
        if run["source"] == HAND and not run.get("hand_done") and int(run.get("n") or 0) < HAND_MAX:
            return {"ref": None, "kind": NEXT}
        return None

    def _dispatch(self, run: dict, deal: dict, party: dict, target: dict, now: float) -> None:
        """Ask for the step (``_dispatch_step``: the system lane), unless it has to wait: a takeover, she cannot be
        reached (``_step_blocked``), or another step of hers is under way; then ``sweep`` asks again."""
        from .service import LINK_ACTION                   # (the service imports this module)
        s = self._service
        why = s._step_blocked(deal, party, now) or self._under_way(
            deal, party, XHS_TOOLS if run["platform"] == "xhs" else DY_TOOLS)
        if why:
            run["step"] = {**target, "job": None, "wait": why}
            return
        n = int(run.get("n") or 0) + 1
        run["n"] = n
        entry = run["refs"][target["ref"]] if target["ref"] is not None else {}
        note = self._note(run, deal, target, entry) + MARK_TAIL.format(run=run["id"], n=n)
        link = target["kind"] == LINK
        job_id = s._dispatch_step(deal, party, note, None, False, now, item=str(entry.get("item") or ""),
                                  action=LINK_ACTION if link else "", prefix=run.get("prefix", "") if link else "",
                                  styles=run.get("styles") or ())
        run["step"] = {**target, "n": n, "job": int(job_id), "at": now}
        logger.info("PRM: 建链接: deal %d: run %d step %d asked for (job #%d)", deal["id"], run["id"], n, job_id)

    def _note(self, run: dict, deal: dict, target: dict, entry: dict) -> str:
        """What the step's draft is told."""
        from .service import LINK_ACTION, link_prefix_hint
        head = (lambda what: PLAN_HEAD.format(asked=PLAN_ASKED[run["platform"]], what=what)) \
            if run.get("by") == BY_PLAN else (lambda what: HEAD.format(what=what))
        if run["platform"] == "xhs" and run.get("styles"):
            styles = json.dumps(run["styles"], ensure_ascii=False)
            return (head("建小红书定向计划、发口令")
                    + f"照 xhs.direct_plan 的「点名的款」写法填平台动作：creator_platform_id = 她的小红书号 {run['xhs']}"
                    f"（{run['xhs_from']}），items_from = \"named\"，styles = {styles}（就是运营给的这几个编码，照抄，"
                    "不加、不减、不改），别的都不填：系统按编码在商品目录里找到小红书的商品，她还没有在跑的计划就新建一个，"
                    "已经有就把缺的加进去，再读出口令。reply_draft 写执行成功以后发给她的话：口令写 {口令}、款数写 {款数}，"
                    "不报佣金比例，不要回「好的稍等」。")
        if run["platform"] == "xhs":
            return (head("建小红书定向计划、发口令")
                    + f"照 xhs.direct_plan 的 ① 写法填平台动作：creator_platform_id = 她的小红书号 {run['xhs']}（{run['xhs_from']}），"
                    "items_from = \"samples\"，别的都不填：系统按她在聚水潭发出去过的小红书寄样单挑出全部商品放进一个计划，"
                    "她已经有在跑的计划就不新建、只读出口令。reply_draft 写执行成功以后发给她的话：口令写 {口令}、款数写 {款数}，"
                    "不报佣金比例，不要回「好的稍等」。"
                    + ("（起草备注里写的款不用：小红书一位达人一个计划，系统自己挑。）" if run.get("unused") else ""))
        links = {"prefix": run.get("prefix", ""), "said": run.get("prefix") or "要"}
        if run.get("prefix") and platforms.title_length(run["prefix"]) > platforms.TITLE_PREFIX_MAX:
            links = {"prefix": "", "long": run["prefix"], "said": run["prefix"]}
        hint = link_prefix_hint(links)
        lines = [head("开专属佣金、建专属链接（抖音）")]
        if run["source"] == ORDER:
            lines.append(f"要建的是她最近的寄样单 {run.get('order')}（机器人建的、聚水潭里核验过）上的商品（按顺序）："
                         f"{'、'.join(e['item'] for e in run['refs'])}。")
        elif run["source"] == HAND:
            done = [e["label"] for e in run["refs"]]
            lines.append(f"要建的是她最近的寄样单 {run.get('order')}（手动建的）上的款：照 <sample_status> 里这张单的商品编码。"
                         + (f"这一次已经弄完的：{'、'.join(done)}。" if done else "") + RESOLVE)
        else:
            typed = PLAN_CODES if run.get("by") == BY_PLAN else "运营给的编码"
            lines.append(f"要建的是{typed if run['source'] == TYPED else '起草备注里写的款'}（按顺序）："
                         f"{'、'.join(e['label'] for e in run['refs'])}。" + RESOLVE)
        lines.append(f"达人的抖音 UID 是 {run['uid']}（{run['uid_from']}），creator_platform_id 就填它。")
        lines.append(self._record(deal))
        kind, item = target["kind"], str(entry.get("item") or "")
        if kind == LINK:
            lines.append(f"按 kb/合作政策.md 的「专属链接」：这一份草稿只填商品 {item} 的 {LINK_ACTION}（它的专属佣金已经开好了；"
                         f"{hint}；{LINK_HOW}）；reply_draft 写建好以后发给她的话，链接用 {{链接}}。")
        elif kind == COMMISSION:
            lines.append(f"按 kb/合作政策.md 的「开专属佣金」「专属链接」，一次一个商品：这一份草稿只填商品 {item} 的 "
                         "dy.designated_commission（佣金率照 kb/）；它开好以后系统会再派一步建它的专属链接，"
                         "这一份不要填 dy.channel_goods。")
        elif kind == ANY:
            lines.append(f"这一份草稿只管「{entry['label']}」这一款：按编码找到它的抖店商品；它的专属佣金还没开（看机器人的记录）就只填它的 "
                         "dy.designated_commission（佣金率照 kb/；开好以后系统会再派一步建它的专属链接，这一份不要填 "
                         f"dy.channel_goods）；专属佣金已经开好、链接还没建，就填它的 {LINK_ACTION}（{hint}；{LINK_HOW}）；"
                         "都开好、建好了就不要填平台动作。" + MAP_RULE)
        else:
            lines.append("这一份草稿只管这张单上还没弄完的下一款：它的专属佣金还没开就只填它的 dy.designated_commission（佣金率照 kb/；"
                         f"开好以后系统会再派一步建它的专属链接）；专属佣金已经开好、链接还没建，就填它的 {LINK_ACTION}（{hint}；"
                         f"{LINK_HOW}）；这张单上的都开好、建好了就不要填平台动作。" + MAP_RULE)
        lines.append(REPLY_RULE + RECORD_TAIL)
        return "".join(lines)

    def _finish(self, run: dict, now: float) -> None:
        run["state"], run["step"], run["ended_at"] = DONE, None, now
        self._closed(run, "done", now)

    def _end(self, run: dict, why: str, now: float, line: str = "") -> None:
        """The run stops here (``why`` for the next 「建链接」 and the deal's record; ``line`` told to the admin's chat by
        ``sweep``)."""
        run["state"], run["why"], run["ended_at"] = ENDED, why, now
        if line:
            run["tell"] = [*run.get("tell", []), line]
        self._closed(run, "ended", now)

    def _closed(self, run: dict, state: str, now: float) -> None:
        s = self._service
        self._save(run)
        s.store.add_event(run["deal"], run["party"], END_EVENT, {"run": run["id"], "state": state,
                                                                **({"why": _clip(masked(run["why"]), 60)}
                                                                   if run.get("why") else {})},
                          actor="system", now=now)
        logger.info("PRM: 建链接: deal %d: run %d %s", run["deal"], run["id"], state)
        deal = s.store.deal(run["deal"])
        if deal is not None:
            s._chain_go(deal, now)                     # (a round of the chain that waited on it may go on: its own work)

    # ── what a step's draft is checked for (``PrmService.on_result``) ──────

    def asked(self, job: dict, meta: dict, draft) -> tuple:
        """A 建链接 step's draft (review 2026-12-01 #8): ``(line, doubt)``: the line the notice shows, 「你要的 <编码>：<商品名>」
        (the product asked for next to the one drafted: the preview's title), and why a person must look (the product is
        not the one asked for, or the Mac's 「对应：<编码> → <商品 ID>」 is missing or names another); ``("", "")`` for any
        other draft."""
        try:
            mark = MARK.search(str(meta.get("system_note") or ""))
            run = self._load(meta.get("deal_id")) if mark else None
            step = (run or {}).get("step") or {}
            if not mark or not run or run.get("id") != int(mark.group(1)) or step.get("n") != int(mark.group(2)):
                return "", ""
            data = getattr(draft, "platform", None) or {}
            action = data.get("action") or {}
            if run["platform"] == "xhs" and run.get("styles") and action.get("action") in XHS_TOOLS:
                # (the 口令 of the codes the admin typed, 2026-12-03: the draft's styles are exactly those)
                asked_codes = [str(c) for c in run["styles"]]
                drafted = [str(c) for c in action.get("styles") or []] if platforms.plan_named(action) else []
                line = f"你要的 {'、'.join(asked_codes)}：小红书口令（点名的款）"
                if set(drafted) == set(asked_codes):
                    return line, ""
                return line, (f"这一步要的是 {'、'.join(asked_codes)}（运营给的编码），草稿填的是"
                              + ("、".join(drafted) if drafted else "她寄样拿过的款") + "：核对后再批，不对就「不发」")
            if run["platform"] != "dy" or action.get("action") not in DY_TOOLS:
                return "", ""
            item = str(action.get("item_id") or "")
            title = " ".join(str((data.get("catalog") or {}).get("title") or "").split())[:40]
            shown = title or f"商品 {tail(item)}"
            idx = step.get("ref")
            entry = run["refs"][idx] if isinstance(idx, int) and idx < len(run["refs"]) else None
            m = MAPPING.search(str(action.get("note") or ""))
            if entry is not None and entry.get("item"):
                line = f"你要的 {entry['label']}：{shown}"
                doubt = "" if item == entry["item"] else (
                    f"这一步要的是{entry['label']}（商品 {tail(entry['item'])}），草稿填的是商品 {tail(item)}：核对后再批，不对就「不发」")
                return line, doubt
            asked = entry["label"] if entry is not None else ""
            line = f"你要的 {asked or (m.group(1) if m else '寄样单上的下一款')}：{shown}"
            if m is None:
                return line, (f"Mac 没写这一份对应你要的哪一款（「对应：编码 → 商品 ID」）：核对上面的商品是不是"
                              f"{asked or '寄样单上的'}那一款")
            said_ref, said_item = m.group(1), m.group(2)
            others = [e["label"] for i, e in enumerate(run["refs"]) if i != idx and e.get("item") == item]
            if (asked and _ref_key(said_ref) != _ref_key(asked)) or said_item != item or others:
                return line, (f"这一步要的是{asked or '寄样单上的下一款'}，Mac 写的对应是「{said_ref} → {tail(said_item)}」、"
                              f"填的商品是 {tail(item)}" + (f"（{'、'.join(others)} 已经对上这个商品）" if others else "")
                              + "：核对后再批，不对就「不发」")
            return line, ""
        except Exception:
            logger.exception("PRM: 建链接: a step's draft could not be checked")
            return "", ""

    # ── the sender thread ────────────────────────────────────────────────

    def sweep(self) -> int:
        """Every SWEEP_SEC: each run goes on (``advance``: a step that had to wait is asked for now; a step's end is
        seen), its lines for the admin are told (``_tell_admin``; WeChat not taking one: again next round, TELL_TRIES
        times), and a run's record is removed KEEP_SEC after it ended (or once its deal is cleaned up: her ids are in
        it).  Returns how many lines went."""
        if not self.on and not self._deals():          # (a run started while on goes on to its end)
            return 0
        now = self._clock()
        if self._looked and now - self._looked < SWEEP_SEC:
            return 0
        self._looked = now
        s = self._service
        went = 0
        for deal_id in self._deals():
            try:
                self.advance(deal_id, now)
                run = self._load(deal_id)
                if run is None:
                    self._forget(deal_id)
                    continue
                kept = []
                for line in run.get("tell") or []:
                    said = s._tell_admin(line)
                    key = (deal_id, line)
                    if said is False:
                        self._tries[key] = self._tries.get(key, 0) + 1
                        if self._tries[key] < TELL_TRIES:
                            kept.append(line)
                            continue
                    self._tries.pop(key, None)
                    went += int(bool(said))
                if kept != (run.get("tell") or []):
                    run["tell"] = kept
                    self._save(run)
                deal = s.store.deal(deal_id)
                if (deal is None or deal.get("purged_at")) or (
                        run.get("state") != RUNNING and not kept and now - float(run.get("ended_at") or now) > KEEP_SEC):
                    self._forget(deal_id)
            except Exception:
                logger.exception("PRM: 建链接: the run of deal %s could not be looked at; again next round", deal_id)
        return went

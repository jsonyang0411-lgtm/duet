"""建链接 (2026-12-01; 合作单指令, PRM_WECHAT_COMMANDS: src/prm/admin_commands.py): the admin starts her 专属佣金 and 专属链接
(抖音) or her 口令 plan (小红书) from WeChat, without waiting for her to say something.

The owner (2026-12-01): 「要加一条微信指令（或控制台按钮），比如「建链接 名字」，照起草备注里写的款和前缀出预览，你回「执行」才建。」  On
2026-11-30 an agency asked for links, nothing more was written in her group that drafted one, and the links were built by
hand from another machine: until now the chain's steps came only after a sample order the bot made was signed for
(``PrmService._ask_next_step``), or inside a reply draft to her message.

「建链接 <名字> [编码 / 货盘序号 / 抖店商品 ID …] [抖音|小红书]」 (``LinkCommand.ask``) asks for ONE step of the chain's
own kind: a draft job of the system lane (``PrmService._dispatch_step``: ``meta.system_note`` says what to fill; a reply
draft to her message neither puts it out of date nor is put out of date by it), previewed read-only by the worker, waiting
for a person whatever its gate, run only on 「执行 N」 / 「批准并执行」.  Nothing here writes to a platform or sends her
anything: what happens after is the chain's (a verified 专属佣金 asks for its product's 专属链接, ``_after_platform``;
a round of a sample order goes on by ``_chain_next``).

- 抖音: per product its 专属佣金, then its 专属链接 (dy.channel_goods: price, stock and title the shop's way, platforms.py),
  one product a step.  The deal is marked as asking for links (its slot 「专属链接前缀」: the 起草备注's prefix, else what it
  had, else 「要」), as a draft does when she asks: that is what makes the chain ask for each link after its 专属佣金.  Her
  UID (``_uid``): the 起草备注's 「UID …」, her verified 抖店 sample order's (the chain's), a link's, the 达人名单's, a boss's
  forwarded record's.  None: one line, nothing made.
- 小红书: her 口令 plan, xhs.direct_plan's ``items_from`` shape (the worker takes the products of her 小红书 sample orders by
  code, reuses a plan she has, reads the 口令 back); her 小红书号 needed.  No products can be named (one plan a creator).
- The products (抖音): the codes typed after her name (``TYPED``), else the ones her 起草备注 names (``NOTED``: A7 codes and
  「货盘」 numbers; the prefix too), else her newest sample order the bot knows (``ORDER``: one the bot made, its products
  by id; one made by hand and synced into her deal, ``HAND``: the worker reads its codes, PRM_DRAFT_CONTEXT on only).
  Codes are resolved by the drafting worker through the catalogue (kb/products.md's 「编码」, the kb's 货盘 table), never by a
  name; the preview names the product it found.  None: one line, nothing made.
- A round of the chain for that very order (``PrmService._chain``): a new round of it (``chain.since`` now, as a second
  signature starts one) and its own next step (``_chain_next``): exactly the chain.
- Something of hers under way (a 专属佣金 / 专属链接 / 口令 draft waiting or running, a step being drafted or owed): nothing
  new, the answer names it.  人工接管 / not reachable: the step is owed as the chain owes one (``_owe_step``) and asked for
  when that ends.  A deal at 「结案」: nothing.
- A step that came back without the action asked for (a worker too old, an action refused, the job failed): one line to
  the admin's chat (``sweep``; once a job).

Her ids appear in the answers by their last TAIL characters only; the log has deal ids and counts.
"""

from __future__ import annotations

import json
import logging
import re
import time
import unicodedata
from typing import Callable, Optional

from . import platforms, premise
from .store import APPROVED, EXECUTING, FAILED, LANE_SYSTEM, PENDING, SENDING, SENT

logger = logging.getLogger(__name__)

WORD = "建链接"
EVENT = "link_cmd"                      # the deal's record of a 建链接 (actor admin): {platform, source, count, job | owed}
TAIL = 4
CLOSED = ("closed",)                    # stages at which nothing is made (结案)
DY_TOOLS = ("dy.designated_commission", "dy.channel_goods")
XHS_TOOLS = ("xhs.direct_plan",)
TYPED, NOTED, ORDER, HAND, SAMPLES = "typed", "note", "order", "hand", "samples"
SOURCE_WORDS = {TYPED: "你给的编码", NOTED: "起草备注", ORDER: "她最近的寄样单", HAND: "她最近的寄样单",
                SAMPLES: "她最近的寄样单"}
REFS_MAX = 20                           # products one command names at most
SWEEP_SEC = 60                          # the old-worker check, at most this often ...
LOOK_SEC = 2 * 86400                    # ... over the commands of this long back
TOLD_KEY = "link_cmd_told"              # prm_meta: the jobs looked at (a JSON list, the newest TOLD_KEEP)
TOLD_KEEP = 100
TELL_TRIES = 6                          # a line WeChat did not take: tried again this many rounds

# ── what is typed after her name ──────────────────────────────────────────

_CODE = r"A7\d{6,}[A-Z]?(?:-[A-Z0-9]+)?"
_TOKEN = re.compile(rf"^(?:(?P<code>{_CODE})|(?P<item>\d{{12,20}})|(?:货盘)?(?P<no>\d{{1,2}})(?:号|款)?)$")
PLATFORM_WORDS = {"抖音": "dy", "抖店": "dy", "小红书": "xhs"}
_SPLIT = re.compile(r"[^\s,，、;；/]+")
_NOTE_CODE = re.compile(rf"(?<![0-9A-Za-z]){_CODE}(?![0-9A-Za-z])")
_NOTE_HUOPAN = re.compile(r"货盘\s*(?:序号|编号)?\s*[:：]?\s*(\d{1,2}(?:\s*[、,，和/]\s*\d{1,2})*)(?!\d)")
_UID = re.compile(r"^[0-9]{6,25}$")
_HEX24 = re.compile(r"^[0-9a-fA-F]{24}$")


def ref_of(token) -> Optional[tuple]:
    """A word typed after her name: ``("code", "A7…")`` (an ERP style or SKU code), ``("item", "…")`` (a 抖店 product id),
    ``("huopan", "02")`` (a 货盘 number), ``("platform", "dy" | "xhs")``; None for anything else (a part of her name)."""
    text = unicodedata.normalize("NFKC", str(token or "")).strip()
    if text in PLATFORM_WORDS:
        return ("platform", PLATFORM_WORDS[text])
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
    tail = 0
    for t in reversed(tokens[1:]):
        if ref_of(t.group(0)) is None:
            break
        tail += 1
    out = []
    for cut in range(len(tokens), len(tokens) - tail - 1, -1):
        out.append((rest[:tokens[cut - 1].end()].strip(), tuple(t.group(0) for t in tokens[cut:])))
    return tuple(out)


def note_refs(note) -> list:
    """The products a 起草备注 names, in order, each once: A7 codes and 「货盘 02」 numbers (``("code", …)`` /
    ``("huopan", "02")``).  Bare numbers are never products (a 「3 顶」, a UID)."""
    text = unicodedata.normalize("NFKC", str(note or ""))
    found = []
    for m in _NOTE_CODE.finditer(text.upper()):
        found.append((m.start(), ("code", m.group(0))))
    for m in _NOTE_HUOPAN.finditer(text):
        for n in re.findall(r"\d{1,2}", m.group(1)):
            found.append((m.start(), ("huopan", f"{int(n):02d}")))
    out = []
    for _, ref in sorted(found, key=lambda x: x[0]):
        if ref not in out:
            out.append(ref)
    return out


_SENTENCES = re.compile(r"[\n。；;！!？?]+")


def note_prefix(note) -> str:
    """The 专属链接 prefix a 起草备注 names, read as the deal's slot is (``_link_read``) in one sentence of it: a 「【…专属】」
    anywhere first, else a sentence that says 「前缀」 (「前缀：小美专属」); never a bare 「…专属」 (「给她开的专属」).  The
    shop's 「【某某专属】」, or hers as written when it is longer than the limit (the step's note tells the Mac to cut it
    short); "" for none, or a sentence that takes it back (「【小美专属】不要了」)."""
    from .service import _link_read                 # (the service imports this module)
    sentences = [s for s in _SENTENCES.split(str(note or "")) if "专属" in s]
    for wanted in (lambda s: re.search(r"【[^】]*专属[^】]*】", s), lambda s: "前缀" in s):
        for sentence in sentences:
            if not wanted(sentence):
                continue
            reading, wish = _link_read(sentence)
            if reading == "yes" and wish and (wish.get("prefix") or wish.get("long")):
                return wish.get("prefix") or wish.get("long")
    return ""


def tail(value) -> str:
    """An id as the admin's chat shows it: 「…」 and its last TAIL characters."""
    value = str(value or "").strip()
    return value if len(value) <= TAIL else "…" + value[-TAIL:]


def ref_text(ref: tuple) -> str:
    kind, value = ref
    return f"货盘 {value}" if kind == "huopan" else value


# ── the answers ───────────────────────────────────────────────────────────

CLOSED_TEXT = "合作单已经「结案」，没起草：要建请先在控制台把阶段改回来"
BOTH_TEXT = "她有抖音 UID 也有小红书号，不知道建哪个，没起草：发「建链接 名字 抖音」或「建链接 名字 小红书」"
NO_ACCOUNT_TEXT = ("不知道她的抖音 UID，也不知道她的小红书号，没起草：用「备注 名字：UID 一串数字」或「备注 名字：小红书号 …」"
                   "把号写进起草备注（或者在达人名单里填上）再发「建链接 名字」")
NO_UID_TEXT = ("不知道她的抖音 UID（开专属佣金、绑专属链接要它）{known}，没起草：用「备注 名字：UID 一串数字」写进起草备注"
               "（或者在达人名单里填她的平台 UID）再发「建链接 名字」")
NO_XHS_TEXT = ("不知道她的小红书号（建口令计划要它）{known}，没起草：用「备注 名字：小红书号 …」写进起草备注"
               "（或者在达人名单里填上）再发「建链接 名字」")
NO_PRODUCTS_TEXT = ("不知道建哪几款，没起草：她没有机器人知道的抖店寄样单，起草备注里也没写款的编码。发「建链接 名字 编码…」"
                    "（A7 开头的编码、货盘序号），或者用「备注 名字：…」写上款的编码再发")
HAND_UNKNOWN_TEXT = ("她最近的寄样单 {order} 是手动建的，机器人不知道上面是哪几款，没起草：发「建链接 名字 编码…」，"
                     "或者用「备注 名字：…」写上款的编码再发")
XHS_CODES_TEXT = ("小红书的口令计划按她发出去过的小红书寄样单建（一位达人一个计划，系统自己挑款），不能指定款，没起草："
                  "发「建链接 名字」就行")
TOO_MANY_TEXT = f"一次最多 {REFS_MAX} 个编码，没起草：分几次发"
NOT_SIGNED_TEXT = ("合作单不在「已签收」：她这张寄样单的专属佣金照设置等她签收以后才开，没起草；签收了在控制台标「已签收」"
                   "（或者「签收 名字」），系统就接着开")
ALL_DONE_TEXT = "{what}的专属佣金都开好、专属链接都建好了（机器人的记录），没再起草"
WAITING_TEXT = "已经有一份在等：#{id}（{label}），先处理它：没再起草"
RUNNING_TEXT = "#{id}（{label}）正在平台上执行：等它的结果，没再起草"
DRAFTING_TEXT = "Mac 正在写她「{what}」那一步的草稿，写好进「待审批」：没再起草"
OWED_TEXT = "她有一步还欠着（{why}）：没再起草"
FOLLOW_REVIEW = "预览好了微信里发通知，回「执行 N」才在平台上建"
FOLLOW_CONSOLE = "预览好了在控制台「待审批」，点「批准并执行」才在平台上建"
OFFLINE_TEXT = "（Mac 现在不在线：它上线以后才写）"
# The lines ``sweep`` tells the admin: a step of a 建链接 that brought no preview of what it asked for
FAILED_LINE = ("建链接 {who}：Mac 没写成这一步（{why}），没有预览，平台上什么都没做。看一下 Mac 的 worker（旧了就更新代码、"
               "重启），再发一次「建链接」")
NO_ACTION_LINE = ("建链接 {who}：Mac 交回的草稿 #{id} 没带{what}的平台动作（{why}），平台上什么都不会做；多半是 Mac 的 worker "
                  "旧了：更新代码、重启 worker 以后再发一次「建链接」，这份草稿不要就「不发 {id}」")

# ── what the step's draft is told (``meta.system_note``) ──────────────────

HEAD = "运营在微信里发了「建链接」，要给这位达人{what}（没等她开口：这一次没有她的新消息）。"
# a round of her sample order's chain started again by it (``_chain_next``'s note starts with this)
ROUND_WHY = "运营在微信里发了「建链接」（没等她开口），"
RESOLVE = ("商品只按编码在 kb/products.md 里找（SKU 后面写的「编码」；A7 开头、后面没有颜色字母的是一整款；货盘序号先按 kb/ 里"
           "「货盘（11-16 版）的序号」那张表找到是哪一款；一串数字的是抖店商品 ID，照目录核对），只认抖店的商品，不要按标题、名字猜；"
           "编码对不上、或者一个编码对上两个抖店商品的，不填它，在 reason 里写出来并把 needs_attention 设为 true。")
LINK_HOW = "价格、库存不用填，系统按店里的做法算：日常价 9 折取整、每个颜色 100 件"
REPLY_RULE = ("开专属佣金那一份的 reply_draft 照 kb/ 写开好以后发给她的话，不写佣金比例（比例是老板谈的）；不用说就空着。"
              "建专属链接那一份的 reply_draft 写建好以后发给她的话，链接用 {链接}。")
RECORD_TAIL = "把这几个商品记进案卷，后面的一步一步来：系统会接着派。"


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

    # ── the command ──────────────────────────────────────────────────────

    def ask(self, deal_id, refs=(), actor: str = "admin") -> dict:
        """「建链接」 for her deal: ``{"ok", "text", "code"}`` (``text``: the admin's answer after her name; ``code``
        prepared, round, owed, waiting, running, drafting, done, or why nothing was made)."""
        s = self._service
        store = s.store
        now = self._clock()
        deal = store.deal(int(deal_id))
        party = store.party(deal["party_id"]) if deal else None
        if deal is None or party is None or not party.get("active") or deal.get("purged_at"):
            return self._no("gone", "合作单不在了（停用了，或者收件信息清过了）：请到控制台看")
        if deal.get("stage") in CLOSED:
            return self._no("closed", CLOSED_TEXT)
        words = [ref_of(r) for r in refs or ()]
        if any(w is None for w in words):
            return self._no("refs", "名字后面只能写编码、货盘序号或抖店商品 ID（和「抖音」「小红书」）：没起草")
        products = [w for w in words if w[0] != "platform"]
        said = [w[1] for w in words if w[0] == "platform"]
        if len(set(said)) > 1:
            return self._no("platform", "「抖音」「小红书」只能写一个：没起草")
        if len(products) > REFS_MAX:
            return self._no("refs", TOO_MANY_TEXT)
        note = str(deal.get("draft_note") or "")
        newest = self._newest_order(deal)
        platform, problem = self._platform(said[0] if said else "", deal, party, note, newest)
        if problem:
            return self._no("account", problem)
        with s._chain_lock:
            busy = self._busy(deal, party, platform)
            if busy:
                return busy
            if platform == "xhs":
                return self._xhs(deal, party, note, products, newest, now, actor)
            return self._dy(deal, party, note, products, newest, now, actor)

    @staticmethod
    def _no(code: str, text: str) -> dict:
        return {"ok": False, "code": code, "text": text}

    def _follow(self) -> str:
        s = self._service
        follow = FOLLOW_REVIEW if getattr(s.wechat_review, "on", False) else FOLLOW_CONSOLE
        return follow + ("" if s._worker_online() else OFFLINE_TEXT)

    # her accounts

    def _uid(self, deal: dict, party: dict, note: str) -> tuple:
        """Her 抖音 UID and where it came from (``(uid, words)``; ``("", "")`` none): the 起草备注's 「UID …」 (the admin's
        own word), her verified 抖店 sample order's (the chain's), a link's (not a 百应 conversation id), the 达人名单's, a
        boss's forwarded record's (PRM_BOSS_PREMISE)."""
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

    def _xhs_no(self, deal: dict, party: dict, note: str) -> tuple:
        """Her 小红书号 and where it came from: the 起草备注's 「小红书号 …」, her verified 小红书 sample order's, a link's, the
        达人名单's, a hand-made order synced into her deal, a boss's forwarded record's."""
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
        return "", ""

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

    def _newest_order(self, deal: dict) -> Optional[dict]:
        """Her newest sample order the bot knows: ``{"kind": ORDER, "shop", "packet", "number", "items", "at"}`` (one the
        bot made, verified in 聚水潭: its products by id) or ``{"kind": HAND, "shop", "number", "at"}`` (one made by hand
        whose waybill went into her deal); None."""
        from .service import _order_at, order_items       # (the service imports this module)
        made = None
        for packet in self._service.store.deal_packets(deal["id"], tools=("jst.sample_order",),
                                                       statuses=(APPROVED, SENDING, SENT, FAILED)):
            data = packet.get("platform") or {}
            execution = data.get("execution") or {}
            if execution.get("outcome") != platforms.VERIFIED:
                continue
            action = data.get("action") or {}
            made = {"kind": ORDER, "shop": str(action.get("shop") or ""), "packet": packet,
                    "number": str((execution.get("created") or {}).get("sample_order_no") or ""),
                    "items": order_items(action), "at": _order_at(packet)}
            break
        hand = next(iter(self._hand_rows(deal)), None)
        if hand is not None:
            at = float(hand.get("applied_at") or hand.get("created_at") or 0)
            shop = {"DY": "dy", "XHS": "xhs"}.get(str(hand.get("platform") or "").upper(), "")
            if made is None or at > float(made["at"]):
                return {"kind": HAND, "shop": shop, "number": str(hand.get("order_no") or ""), "at": at}
        return made

    def _platform(self, said: str, deal: dict, party: dict, note: str, newest: Optional[dict]) -> tuple:
        """``(platform, problem)``: the one typed, else her newest sample order's shop, else the one account of hers the
        bot knows; ``problem`` the line that says what is missing ("" when nothing is)."""
        uid, _ = self._uid(deal, party, note)
        xhs, _ = self._xhs_no(deal, party, note)
        platform = said or (newest or {}).get("shop") or ""
        if platform not in ("dy", "xhs"):
            if uid and xhs:
                return "", BOTH_TEXT
            platform = "dy" if uid else "xhs" if xhs else ""
        if not platform:
            douyin = self._douyin_no(deal, party, note)
            return "", NO_UID_TEXT.format(known=f"（只知道她的抖音号 {tail(douyin)}）" if douyin else "") if douyin \
                else NO_ACCOUNT_TEXT
        if platform == "dy" and not uid:
            douyin = self._douyin_no(deal, party, note)
            return "", NO_UID_TEXT.format(known=f"（只知道她的抖音号 {tail(douyin)}）" if douyin else "")
        if platform == "xhs" and not xhs:
            return "", NO_XHS_TEXT.format(known="")
        return platform, ""

    # what of hers is under way

    def _busy(self, deal: dict, party: dict, platform: str) -> Optional[dict]:
        """Something of hers under way that a new step would double or put out of date: a 专属 draft of the platform's
        (any lane) or a step's draft waiting or running, a step being drafted (her system-lane job), a step owed."""
        from .service import step_word                     # (the service imports this module)
        s = self._service
        tools = XHS_TOOLS if platform == "xhs" else DY_TOOLS
        for packet in s.store.deal_packets(deal["id"], statuses=(PENDING, EXECUTING)):
            if packet.get("tool") in tools or (packet.get("meta") or {}).get("lane") == LANE_SYSTEM:
                spec = platforms.ACTIONS.get(packet.get("tool") or "")
                label = str(spec["label"]).split(" · ")[-1] if spec else "上一步的草稿"
                text = (RUNNING_TEXT if packet["status"] == EXECUTING else WAITING_TEXT).format(id=packet["id"], label=label)
                return {"ok": False, "code": "running" if packet["status"] == EXECUTING else "waiting", "text": text,
                        "packet": packet["id"]}
        job = s._step_job(party)
        if job is not None:
            from ..relay.service import job_meta
            return {"ok": False, "code": "drafting", "text": DRAFTING_TEXT.format(what=step_word(job_meta(job)))}
        owed = next((n for n in deal.get("notices") or [] if n["key"] == "step"), None)
        if owed is not None:
            return {"ok": False, "code": "owed", "text": OWED_TEXT.format(why=str(owed.get("text") or "")[:80])}
        return None

    # 小红书

    def _xhs(self, deal: dict, party: dict, note: str, products: list, newest: Optional[dict], now: float,
             actor: str) -> dict:
        if products:
            return self._no("xhs_codes", XHS_CODES_TEXT)
        number, where = self._xhs_no(deal, party, note)
        text = (HEAD.format(what="建小红书定向计划、发口令")
                + f"照 xhs.direct_plan 的 ① 写法填平台动作：creator_platform_id = 她的小红书号 {number}（{where}），"
                "items_from = \"samples\"，别的都不填：系统按她在聚水潭发出去过的小红书寄样单挑出全部商品放进一个计划，"
                "她已经有在跑的计划就不新建、只读出口令。reply_draft 写执行成功以后发给她的话：口令写 {口令}、款数写 {款数}，"
                "不报佣金比例，不要回「好的稍等」。"
                + ("（起草备注里写的款不用：小红书一位达人一个计划，系统自己挑。）" if note_refs(note) else ""))
        what = f"准备小红书口令计划（小红书号 {tail(number)}）：按「{SOURCE_WORDS[SAMPLES]}」（聚水潭里她发出去过的全部款，几款看预览）"
        return self._step(deal, party, text, None, now, actor, platform="xhs", source=SAMPLES, count=0, what=what)

    # 抖音

    def _dy(self, deal: dict, party: dict, note: str, products: list, newest: Optional[dict], now: float,
            actor: str) -> dict:
        from .service import LINK_ACTION, LINK_SLOT, link_prefix_hint, link_wish    # (the service imports this module)
        s = self._service
        uid, where = self._uid(deal, party, note)
        refs = products or note_refs(note)
        source = TYPED if products else NOTED if refs else ""
        order = newest if newest is not None and newest.get("shop") == "dy" else None
        if not refs:
            if order is None:
                return self._no("products", NO_PRODUCTS_TEXT)
            if order["kind"] == HAND and not getattr(s, "_draft_context", False):
                return self._no("products", HAND_UNKNOWN_TEXT.format(order=tail(order["number"])))
            source = order["kind"]
        if len(refs) > REFS_MAX:
            return self._no("refs", TOO_MANY_TEXT)
        slot = self._wish(deal, note)                   # (written only when a step is asked for: ``_write_wish``)
        slots = {**(deal.get("slots") or {}), **({LINK_SLOT: slot} if slot else {})}
        links = link_wish(slots) or {"prefix": "", "said": "要"}
        prefix = self._prefix_words(links)
        follow = self._follow()
        if source == ORDER:
            round_ = self._round(deal, party, order, now, actor, slot, slots, prefix, follow)
            if round_ is not None:
                return round_
        # the step of its own: the first product's 专属佣金 (or, open, its link); codes: the Mac finds them
        lines = [HEAD.format(what="开专属佣金、建专属链接（抖音）")]
        item, action, done = "", "", 0
        if source == ORDER:
            states = [(i, self._opened(deal, i), s._link_made(deal["id"], i)) for i in order["items"]]
            todo = [(i, o, m) for i, o, m in states if not (o and m)]
            if not todo:
                return {"ok": True, "code": "done",
                        "text": ALL_DONE_TEXT.format(what=f"她最近的寄样单 {tail(order['number'])} 的 {len(states)} 款")}
            item, opened, _ = todo[0]
            action = LINK_ACTION if opened else ""
            done = len(states) - len(todo)
            lines.append(f"要建的是她最近的寄样单 {order['number']}（机器人建的、聚水潭里核验过）上的商品（按顺序）："
                         f"{'、'.join(order['items'])}。")
        elif source == HAND:
            lines.append(f"要建的是她最近的寄样单 {order['number']}（手动建的）上的款：照 <sample_status> 里这张单的商品编码。"
                         + RESOLVE)
        else:
            lines.append(f"要建的是{'运营给的编码' if source == TYPED else '起草备注里写的款'}（按顺序）："
                         f"{'、'.join(ref_text(r) for r in refs)}。" + RESOLVE)
        lines.append(f"达人的抖音 UID 是 {uid}（{where}），creator_platform_id 就填它。")
        lines.append(self._record(deal))
        hint = link_prefix_hint(links)
        if action == LINK_ACTION:
            lines.append(f"这位达人要专属链接（{links['said']}）。按 kb/合作政策.md 的「专属链接」：这一份草稿只填商品 {item} 的 "
                         f"{LINK_ACTION}（它的专属佣金已经开好了；{hint}；{LINK_HOW}）；reply_draft 写建好以后发给她的话，"
                         "链接用 {链接}。")
        elif item:
            lines.append(f"按 kb/合作政策.md 的「开专属佣金」「专属链接」，一次一个商品：这一份草稿只填商品 {item} 的 "
                         "dy.designated_commission（开过的不要再开；佣金率照 kb/）；它开好以后系统会再派一步建它的专属链接，"
                         "这一份不要填 dy.channel_goods。")
        else:
            lines.append("按 kb/合作政策.md 的「开专属佣金」「专属链接」，一次一个商品：这一份草稿只填第一个对得上、专属佣金还没开的"
                         "商品的 dy.designated_commission（佣金率照 kb/；它开好以后系统会再派一步建它的专属链接，这一份不要填 "
                         f"dy.channel_goods）；对得上的商品专属佣金都开好了，就填第一个专属链接还没建的商品的 {LINK_ACTION}（{hint}；"
                         f"{LINK_HOW}）；都开好、建好了就不要填平台动作。")
        lines.append(REPLY_RULE + RECORD_TAIL)
        count = len(order["items"]) if source == ORDER else len(refs)
        which = (f"按「{SOURCE_WORDS[source]}」{tail(order['number'])} 的 {count} 款"
                 + (f"（其中 {done} 款已经开好、建好）" if done else "") if source == ORDER
                 else f"按「{SOURCE_WORDS[source]}」{tail(order['number'])}（手动建的，款由 Mac 照聚水潭里这张单认）"
                 if source == HAND else f"按「{SOURCE_WORDS[source]}」（{count} 个编码）")
        what = f"准备开专属佣金、建专属链接（抖音 UID {tail(uid)}）：{which}{prefix}，一次一款"
        self._write_wish(deal, slot)
        return self._step(deal, party, "".join(lines), order["packet"]["id"] if source == ORDER else None, now, actor,
                          platform="dy", source=source, count=count, what=what, item=item, action=action,
                          prefix=links.get("prefix", "") if action == LINK_ACTION else "", slot=bool(slot),
                          follow=follow)

    @staticmethod
    def _wish(deal: dict, note: str) -> str:
        """What the deal's slot 「专属链接前缀」 is to say from now on, so that it asks for 专属链接 (as a draft writes it
        when she asks: the chain asks for each product's link after its 专属佣金): the 起草备注's prefix when it names one
        (another than the deal's), else nothing when the deal asks for links already, else 「要」.  "": nothing to write."""
        from .service import link_wish                   # (the service imports this module)
        wish = link_wish(deal.get("slots"))
        given = note_prefix(note)
        if given:
            return "" if wish is not None and given in (wish.get("prefix"), wish.get("long")) else given
        return "" if wish is not None else "要"

    def _write_wish(self, deal: dict, value: str) -> None:
        from .service import LINK_SLOT                   # (the service imports this module)
        if value:
            self._service.store.update_deal(deal["id"], self._clock(), merge_slots={LINK_SLOT: value})

    @staticmethod
    def _prefix_words(links: dict) -> str:
        if links.get("prefix"):
            return f"，前缀{links['prefix']}"
        if links.get("long"):
            return f"，她要的前缀{links['long']}太长（Mac 会改短，或者问她）"
        return "，前缀还不知道（Mac 照案卷，或者问她）"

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

    def _round(self, deal: dict, party: dict, order: dict, now: float, actor: str, slot: str, slots: dict, prefix: str,
               follow: str) -> Optional[dict]:
        """Her newest order is the one a round of the chain follows (``PrmService._chain``): a new round of it (as a second
        signature starts one, ``chain.since`` now) and the chain's own next step (``_chain_next``), the deal asking for
        links (``slots``: as it will say).  None: no such round (the caller asks for a step of its own)."""
        s = self._service
        progress = s._chain(deal)
        if progress is None or int(progress["order"]["id"]) != int(order["packet"]["id"]):
            return None
        if s._commission_after == "delivered" and not deal.get("delivered_at"):
            return self._no("not_signed", NOT_SIGNED_TEXT)
        chain = {**(deal.get("chain") or {}), "since": now}
        fresh = s._chain({**deal, "chain": chain, "slots": slots})
        if fresh is None or not fresh["next"]:
            return {"ok": True, "code": "done", "text": ALL_DONE_TEXT.format(
                what=f"她最近的寄样单 {tail(order['number'])} 的 {len(progress['items'])} 款")}
        self._write_wish(deal, slot)
        s.store.update_deal(deal["id"], now, chain=chain)
        s._chain_next(s.store.deal(deal["id"]) or deal, now, why=ROUND_WHY)
        deal = s.store.deal(deal["id"]) or deal
        job = s._step_job(party)
        owed = next((n for n in deal.get("notices") or [] if n["key"] == "step"), None)
        count = len(progress["items"])
        what = (f"准备开专属佣金、建专属链接（抖音 UID {tail(fresh['uid'] or self._uid(deal, party, '')[0])}）："
                f"按「{SOURCE_WORDS[ORDER]}」{tail(order['number'])} 的 {count} 款{prefix}，一次一款")
        detail = {"platform": "dy", "source": ORDER, "count": count, "round": True, **({"slot": True} if slot else {})}
        if job is not None:
            s.store.add_event(deal["id"], party["id"], EVENT, {**detail, "job": int(job["id"])}, actor=actor, now=now)
            logger.info("PRM: 建链接: deal %d: a new round of its sample order's chain; job #%d", deal["id"], job["id"])
            return {"ok": True, "code": "round", "text": f"{what}；{follow}", "job": int(job["id"])}
        if owed is not None:
            s.store.add_event(deal["id"], party["id"], EVENT, {**detail, "owed": True}, actor=actor, now=now)
            return {"ok": True, "code": "owed", "text": f"{what}；这一步先欠着：{str(owed.get('text') or '')[:80]}"}
        return {"ok": False, "code": "done", "text": "她寄样单的这一轮没有要开、要建的了（机器人的记录），没再起草"}

    def _step(self, deal: dict, party: dict, note: str, packet_id, now: float, actor: str, *, platform: str,
              source: str, count: int, what: str, item: str = "", action: str = "", prefix: str = "",
              slot: bool = False, follow: str = "") -> dict:
        """The step itself, as the chain asks for one (``_dispatch_step``: the system lane), or owed as the chain owes
        one while a person has the deal or she cannot be reached (``_owe_step``); the deal's record says the admin did it."""
        s = self._service
        follow = follow or self._follow()
        detail = {"platform": platform, "source": source, "count": count, **({"slot": True} if slot else {})}
        why = s._step_blocked(deal, party, now)
        if why:
            s._owe_step(deal, f"管理员在微信里发了「{WORD}」", note, packet_id, False, now, item=item, action=action,
                        prefix=prefix)
            s.store.add_event(deal["id"], party["id"], EVENT, {**detail, "owed": True}, actor=actor, now=now)
            logger.info("PRM: 建链接: deal %d: the step is owed (a person has the deal, or she cannot be reached)",
                        deal["id"])
            return {"ok": True, "code": "owed", "text": f"{what}；这一步先欠着：{why}"}
        job_id = s._dispatch_step(deal, party, note, packet_id, False, now, item=item, action=action, prefix=prefix)
        s.store.add_event(deal["id"], party["id"], EVENT, {**detail, "job": int(job_id)}, actor=actor, now=now)
        logger.info("PRM: 建链接: deal %d: %s step asked for (job #%d, %d product(s))", deal["id"], platform, job_id,
                    count)
        return {"ok": True, "code": "prepared", "text": f"{what}；{follow}", "job": int(job_id)}

    # ── a step that brought no preview of what it asked for (the sender thread) ──

    def sweep(self) -> int:
        """Each 建链接 step job of the last LOOK_SEC, once it is over: failed, or its draft without the action asked for
        (no platform action: a worker too old to know it, an action the bot's check refused, the model left it out): one
        line to the admin's chat (``_tell_admin``), once a job; WeChat not taking it: again next round, TELL_TRIES times.
        A draft with the action: nothing here (the usual notice of the draft).  Returns how many lines went."""
        if not self.on:
            return 0
        now = self._clock()
        if self._looked and now - self._looked < SWEEP_SEC:
            return 0
        self._looked = now
        s = self._service
        went = 0
        try:
            told = self._told()
            changed = False
            for event in s.store.events(None, limit=50, kinds=(EVENT,), since=now - LOOK_SEC):
                detail = event.get("detail") or {}
                job_id = detail.get("job")
                if not isinstance(job_id, int) or job_id in told:
                    continue
                line = self._heard(event, job_id, now)
                if line is None:
                    continue
                if line:
                    said = s._tell_admin(line)
                    if said is False:
                        self._tries[job_id] = self._tries.get(job_id, 0) + 1
                        if self._tries[job_id] < TELL_TRIES:
                            continue
                    went += int(bool(said))
                    logger.info("PRM: 建链接: deal %d: job #%d brought no preview of what it asked for (told: %s)",
                                event["deal_id"], job_id, said)
                told.append(job_id)
                self._tries.pop(job_id, None)
                changed = True
            if changed:
                s.store.set_meta_value(TOLD_KEY, json.dumps(told[-TOLD_KEEP:]))
        except Exception:
            logger.exception("PRM: 建链接: the steps' results could not be looked at; again next round")
        return went

    def _told(self) -> list:
        try:
            value = json.loads(self._service.store.meta_value(TOLD_KEY) or "[]")
        except ValueError:
            value = []
        return [v for v in value if isinstance(v, int)] if isinstance(value, list) else []

    def _heard(self, event: dict, job_id: int, now: float) -> Optional[str]:
        """The admin's line for this step's job: None not over yet, "" nothing to say, else the line."""
        from .service import _job_error                    # (the service imports this module)
        s = self._service
        job = s._relay.store.get(job_id)
        if job is None or job["status"] == "cancelled":
            return ""
        if job["status"] in ("pending", "running") or not job.get("delivered"):
            return None
        store = s.store
        deal = store.deal(event["deal_id"]) or {"id": event["deal_id"]}
        party = store.party(event["party_id"]) or {"id": event["party_id"]}
        who = s.wechat_review.creator_name(party, deal.get("id"))
        if job["status"] in ("failed", "lost"):
            why = "Mac 失联了" if job["status"] == "lost" else _job_error(job)
            return FAILED_LINE.format(who=who, why=_clip(why))
        packet = store.packet_for_job(job_id)
        if packet is None:
            return FAILED_LINE.format(who=who, why="交回的草稿用不了")
        tools = XHS_TOOLS if (event.get("detail") or {}).get("platform") == "xhs" else DY_TOOLS
        if packet.get("tool") in tools:
            return ""
        what = "口令计划" if tools == XHS_TOOLS else "专属佣金 / 专属链接"
        reason = s.wechat_review._hide({"party_id": party["id"], "deal_id": deal.get("id"), "meta": {}},
                                       packet.get("reason") or "Mac 没说为什么")
        return NO_ACTION_LINE.format(who=who, id=packet["id"], what=what, why=_clip(reason))


def _clip(text, limit: int = 60) -> str:
    text = " ".join(str(text or "").split())
    return text if len(text) <= limit else text[:limit - 1] + "…"

"""「做事」：管理员在微信里说大白话改任务 (PRM_TASK_WORDS, default off; 2026-12-01; only while PRM_TASKS is shadow / on).

Why (the owner, 2026-11-28): when DeepSeek builds a sample order wrong, the admin is on a phone in front of the Windows
PC, and the fixed answers (「任务 T 3 a」, 「任务 T 1 编码」 …) need picture numbers and codes he does not have at hand:
「在微信里说话就能改：你引用任务或草稿通知，直接说「1、2、3 是同一款贝雷帽，白、咖啡、黑；漏了第 8 张米色」。DeepSeek 把这句话翻成
具体改动，先回你「我理解为……，回 1 确认」，你回 1 才改、重新准备。规矩和安全检查照旧在代码里。」  The confirming word is 「确认」, not
1: in this chat a bare 「1」 sends a draft (wechat_review), and quoting a 「任务 T」 line 「1」 picks candidate 1.

1. What starts it (``Tasks.quoted``, ``Tasks.admin_command``, ``WechatReview._on_quote``; ``takes``): in the admin's own
   chat, a message quoting a 「任务 T」 notice (any line of the stage that starts so, but this feature's own 「我理解为」)
   or the 「#N 草稿」 notice of an order a task prepared, whose words none of the existing forms takes: not a fixed answer
   (they are parsed first, as ever), not a draft answer (1 / 2 / 发 / 不发 / 执行 / 改 … / 对过图 …:
   ``WechatReview._on_quote`` tries them all before this), not a cc line, an admin command (``is_command``) or the help,
   not nothing but yes words, a no, a lone number or emoji, no question about 执行; at least WORDS_MIN letters and
   something a correction is made of (``SIGNAL``); at most WORDS_CHARS.  Or the admin types 「任务 T <such words>」
   himself (no quote needed: the line names its task).  Free words that quote nothing never start it, nor anything with
   the switch off.
2. The understanding: ONE worker job (WORDS_OP, chat WORDS_CHAT; like the spot and prepare jobs no ``party_id``: a worker
   older than this op fails it with 「任务里没有达人编号」, the admin hears that once and the feature rests PAUSE_SEC) with
   the sentence (masked: phones as the bot's 〈手机N〉, a street address cut to its province and city, her platform ids by
   their last characters, and every name the bot knows for her deal 「她」 / 「她那边」 / 「她的群」: ``_names``,
   ``anonymize``) and what the task knows as it will be once the admin's answers given so far are prepared (``_meta``):
   each picture by its number with its hats, a style he picked or its lettered candidates, the hats tied to no picture,
   the codes he took out, the courier, the couriers this PC has, the platform; no name, no phone, no address, no account.
   The worker (tools/claude_relay/task_stage.py ``understand``) asks DeepSeek once to translate the sentence into the
   operations of a fixed vocabulary and checks every one against real data before it leaves the worker.
3. The answer (``on_result``), checked again here (``_checked``), is told to the admin (``render``): 「任务 T 我理解为：」,
   one numbered line a change (each code with its short title; a picture line says what becomes of what it sends now),
   「没看懂：…」 for what it could not do (the admin's own words, names and all: ``restore``), how many more were cut,
   how to confirm.  Nothing changes.  The task moved while it was understood: it says so; the task ended (not by his
   「不办」): it says so too.
4. A reply quoting a 「我理解为」 message is the understanding's alone (``on_mine``; never a fixed answer, a number or new
   words): 「确认」 / 「确认 1 3」 (spaces, 「和」 「、」 commas, 「及」 between the numbers) applies it, 「不对」 / 「算了」 /
   「取消」 … drops it (one already applied says it cannot be taken back from here), anything else one line saying the
   two.  Applying: the changes stored, exactly those shown, go through ``Tasks._answer`` one by one, the fixed answers'
   own verbs (``_fixed``), so every guard, the settle time, ``gen``, the ``again`` mark and the refill behave as for
   typed answers; re-checked first under the Tasks lock (the order round 2 set: Tasks lock → BossGroups lock): the task
   live and not being made, its ``gen`` and what it showed (``_snap``: its hats, its pictures' candidates, the admin's
   answers so far, its waiting order and that order's previews) the same as when it was understood, told to the admin
   (``told``) and at most TTL_SEC since; else it is out of date (EXPIRED) and nothing changes.
5. Honest failure: the worker away (WAIT_SEC nobody took it, RUN_SEC running), too old, not set up, the model's error,
   nothing understood, an exception here: one line saying so and the fixed answers that fit (``hint``), never silence,
   never a guess.

The log has ids, counts and verbs, never the admin's words, a name or a code.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import threading
import unicodedata
import uuid
from typing import Callable, Optional

from ..admin import HELP_COMMANDS
from ..relay.commands import prefix_pattern

logger = logging.getLogger(__name__)

SWITCH = "prm_task_words"
STATE = "task_words"                  # prm_meta: the jobs in flight, the understandings told, the pause
TOLD_STATE = "task_words_told"        # prm_meta: when each understanding reached the admin's chat (``told``)
WORDS_OP = "task_words"               # the worker's op (worker.TASK_WORDS_OP, task_stage.WORDS_OP: a test keeps them)
WORDS_CHAT = "prm:task-words"         # its chat id: no WeChat chat, no creator, never a draft
CONFIRM = "确认"                      # the confirming word (``confirm_of``: alone, or with line numbers)
WORDS_MIN = 3                         # letters a correction has at least (punctuation, emoji and spaces left out)
WORDS_CHARS = 300                     # ... and characters at most (more: WORDS_LONG)
WAIT_SEC = 300                        # a job nobody took this long: cancelled, the admin told (the worker away or busy)
RUN_SEC = 180                         # ... one taken that has not answered this long: the same
TTL_SEC = 600                         # an understanding is confirmed within this of when it reached his chat
PAUSE_SEC = 600                       # a worker without the op (or not set up for 「做事」): no job this long, said at once
CHANGES_MAX = 12                      # changes one understanding holds at most (the worker's WORDS_MAX)
UNCLEAR_MAX = 6                       # not-understood lines it shows at most (more: UNCLEAR_MORE)
KEPT_TOLD = 4                         # understandings told a task remembers (its newest is the live one)
KEPT_SEC = 86400                      # ... for this long (an older one quoted: TOO_OLD_MINE)
SEEN_KEPT = 50
HATS_MAX = 20                         # codes one picture's answer takes (tasks.CODES_MAX)
# Something a correction is made of (``takes``): a picture number, a code, a colour, the words of the fixed answers'
# things.  A reaction quoting a notice (「就按这个」「没毛病」「安排」) has none: it stays what it was before.
SIGNAL = re.compile(r"\d|A7|[白黑灰红粉蓝绿黄紫棕咖米杏驼橙橘青褐金银色]|卡其|款|顶|张|图|帽|加|去掉|不要|不寄|别寄|漏|少了|多了|换|改|"
                    r"快递|顺丰|中通|圆通|申通|韵达|极兔|京东|邮政|德邦|EMS|地址|电话|价|寄|删|同一|一样|重新|不办|候选",
                    re.I)
# The changes and the fixed answers' verbs they go through (``Tasks._answer``, ``_fixed``): ``code`` picture N is exactly
# these, ``also`` picture N gets these too (its hats as they are stay: ``code`` with them all)
VERBS = ("code", "also", "mark", "drop", "remove", "add", "courier", "again", "stop")
_HAT = re.compile(r"^A7\d{6,14}[A-Z](?:-[A-Z0-9]{1,10})?$")
_STYLE = re.compile(r"^(A7\d+?)[A-Z]")
_LETTER = re.compile(r"^[a-z]$")
_COURIERS = {"SF": "顺丰", "ZTO": "中通", "YTO": "圆通", "STO": "申通", "YUNDA": "韵达", "JTSD": "极兔", "JD": "京东",
             "EMS": "邮政", "DBL": "德邦"}
_TYPED = re.compile(r"^\s*任务\s*(\d{1,6})\s+(\S.*)$", re.S)
_MINE_HEAD = re.compile(r"^\s*(?:（试运行）)?任务\s*(\d{1,6})\s*我理解为：")
_WORDS_KEY = re.compile(r"^task:\d+:words:\d+$")      # an understanding's line in the admin's queue (``on_result``)
_CONFIRM = re.compile(r"^确认(.*)$", re.S)
_CONFIRM_SPLIT = re.compile(r"[\s、,，;；和及跟与]+")
_ENDING = re.compile(r"[。！!～~]+$")
DROP_WORDS = ("不对", "不是", "算了", "取消", "不改", "不用", "不要", "错了")
_NOT_LETTERS = re.compile(r"[\W_]+")
_EMOJI_TAG = re.compile(r"\[[^\[\]\s]{1,8}\]")
# Names the bot knows for a deal that go to the worker as these (``_names``); words no name may be
GENERIC = {"老师", "老板", "我们", "她", "运营", "客服", "达人", "助理", "商务", "群主", "宝宝", "亲", "小姐姐", "美女"}
HER_WORD, SIDE_WORD, GROUP_WORD, BOSS_WORD = "她", "她那边", "她的群", "老板"
_PLATFORM_PREFIX = re.compile(r"^\s*(?:抖音|小红书|淘宝|快手|视频号)\s*[-－_—:：·]+\s*")

HELP_LINE = ("\n  （引用「任务 T」或那一单的草稿通知直接说怎么改：我先回「我理解为……」，引用那条回「确认」才改）")
ACK = "任务 {task} 这句我先理解一下，一会儿回你「我理解为……」：引用那条回「确认」才改"
HEAD = "{trial}任务 {task} 我理解为："
CONFIRM_LINE = "引用这条回「确认」就照这样改、重新准备｜不回就不改"
CONFIRM_STOP = "引用这条回「确认」就不办了｜不回就不改"
UNCLEAR_LINE = "没看懂：{what}"
UNCLEAR_MORE = "还有 {n} 条没看懂的没列出来：确认或者不改以后再说一次"
CUT_LINE = "另外 {n} 处这次没放进来（一次最多改 {most} 处）：确认这些以后再说一次"
NOTHING = "{trial}任务 {task} 这句我没看懂，什么都没改：{hint}"
CANNOT_ONLY = "{trial}任务 {task} 这句里没有我能在这里改的，什么都没改：{what}。{hint}"
FAILED = "{trial}任务 {task} 这句我没能理解（{why}），什么都没改：{hint}"
MOVED = "{trial}任务 {task} 在我理解这句的时候又有了变化（{why}），什么都没改：看最新的通知再说一次"
TASK_OVER = "{trial}任务 {task} 已经{over}了，你那句我没往下理解，什么都没改"
EXPIRED = "任务 {task} 那条「我理解为」已经过时了（{why}），什么都没改：要改请再说一次"
DONE = "好的，任务 {task} 照那条改了 {n} 处"
DONE_AGAIN = "（{what}）"
NOT_DONE = "没改成：{what}"
APPLIED = "任务 {task} 那条 {at} 已经照着改过了"
APPLIED_NO_UNDO = ("任务 {task} 那条 {at} 已经照着改过了，从这里撤不回：要改回去请再说一次怎么改（引用「任务 {task}」那条通知），"
                   "或者用固定的回法（比如「任务 {task} 1 编码」）")
DROPPED = "好的，任务 {task} 那条不改了"
STALE_MINE = "任务 {task} 这条不是最新的「我理解为」：要改请引用最新那条回「确认」"
TOO_OLD_MINE = "任务 {task} 那条「我理解为」太久了，我已经记不得了，什么都没改：要改请引用「任务 {task}」那条通知再说一次"
UNTOLD = "任务 {task} 那条「我理解为」没能发到你的微信里，不能照它改：要改请引用「任务 {task}」那条通知再说一次"
MINE_ONLY = ("这条是「我理解为」：要照这条改回「确认」，只改几条回「确认 1 3」，不改回「不对」（回别的都不算）。要用固定的回法请引用"
             "「任务 {task}」那条通知，或者直接打「任务 {task} …」")
CONFIRM_GLUED = "数字连在一起分不清：只改几条请用空格隔开，比如「确认 1 3」；照全部改回「确认」"
CONFIRM_WHERE = "要照「我理解为」那条改，请引用那一条回「确认」"
NO_LINE = "任务 {task} 那条没有第 {no} 条，什么都没改：照全部改回「确认」，只改几条回「确认 1 3」这样"
WORDS_LONG = "任务 {task} 这段话太长了（{n} 字）：请分几句说，每句一两件事（每句最多 {most} 字）"
HINT = "可以照固定的回法回：{forms}"
WHY_OLD = "Windows 上的 worker 是旧版，还不会理解大白话"
WHY_WAIT = "Windows 上的 worker {minutes} 分钟没接这句（可能在忙别的，或者没在跑）"
WHY_RUN = "Windows 上的 worker {minutes} 分钟没理解完"
WHY_MOVED = "后来又有了新的回答或新的准备结果"
WHY_TTL = "发给你 {minutes} 分钟了"
WHY_ENDED = "这件事已经结束了"
WHY_MAKING = "寄样单已经批准在建了"
CHECK_WHY = "这一条没通过核对"
# A picture line of an understanding (``change_line``): what becomes of what the picture sends now
PIC_NEW = "第 {no} 张图：寄 {hats}"
PIC_SWAP = "第 {no} 张图：换成 {hats}（原来的 {was} 不寄了）"
PIC_SWAP_KEEP = "第 {no} 张图：寄 {hats}（原来的 {was} 照寄）"
PIC_ADD = "第 {no} 张图：加 {hats}（原来的 {was} 照寄）"
# (a hat of the order still held for a look that 「加」 / 「寄」 keeps: confirming makes it one he gave, checked by him)
WAS_HELD = "（原来那顶还没对过图：确认就算你看过了）"
PIC_MARK = "第 {no} 张图：候选 {mark}，{style}{title}（颜色照规矩定）"
PIC_DROP = "第 {no} 张图的都不寄了"
WAS_PICK = "你挑的 {style} 那款"


def switch_on(config) -> bool:
    return str(getattr(config, SWITCH, "off") or "off").strip().lower() == "on"


def _letters(text) -> str:
    return _NOT_LETTERS.sub("", _EMOJI_TAG.sub("", unicodedata.normalize("NFKC", str(text or "")))).lower()


def flat(text) -> str:
    """Words with no white space (a quote and the message it is of compared: WeChat may change line breaks)."""
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(text or "")))


def typed(text) -> Optional[tuple]:
    """``(task, words)`` of a typed 「任务 T <words>」 (its first line starts so), or None."""
    m = _TYPED.match(str(text or "").replace("　", " "))
    return (int(m.group(1)), m.group(2).strip()) if m else None


def confirm_of(text) -> Optional[tuple]:
    """The confirmation a word is: ``()`` for 「确认」 (all lines), ``("1", "3")`` for 「确认 1 3」 (between the numbers
    spaces, 「和」 「、」 commas, 「及」; full-width digits too); None for anything else (a 「。」 or 「！」 after it is
    fine; 「确认吗」「确认？」「确认…」, two lines are none).  A number may be glued (「确认123」: ``("123",)``): ``confirm``
    refuses what it cannot tell."""
    if "\n" in str(text or "").strip():
        return None
    line = unicodedata.normalize("NFKC", str(text or "")).strip()
    m = _CONFIRM.fullmatch(_ENDING.sub("", line).strip())
    if not m:
        return None
    rest = m.group(1).strip()
    if not rest:
        return ()
    tokens = [t for t in _CONFIRM_SPLIT.split(rest) if t]
    return tuple(tokens) if tokens and all(t.isascii() and t.isdigit() for t in tokens) else None


def drop_word(text) -> bool:
    return _ENDING.sub("", "".join(unicodedata.normalize("NFKC", str(text or "")).split())) in DROP_WORDS


def anonymize(text: str, subs: list) -> tuple:
    """``text`` with each name of ``subs`` (``[(name, placeholder)]``, the longest first, a Latin one in any case) put as
    its placeholder: ``(text, spans)``, ``spans`` ``[[start, end, original]]`` in the new text (``restore``)."""
    taken = [False] * len(text)
    marks = []
    for name, word in sorted(subs, key=lambda x: -len(x[0])):
        for m in re.finditer(re.escape(name), text, re.I if name.isascii() else 0):
            if any(taken[m.start():m.end()]):
                continue
            for k in range(m.start(), m.end()):
                taken[k] = True
            marks.append((m.start(), m.end(), word, m.group(0)))
    out, spans, pos, length = [], [], 0, 0
    for start, end, word, original in sorted(marks):
        out.append(text[pos:start])
        length += start - pos
        spans.append([length, length + len(word), original])
        out.append(word)
        length += len(word)
        pos = end
    out.append(text[pos:])
    return "".join(out), spans


def restore(fragment: str, masked: str, spans: list) -> str:
    """The admin's own words of ``fragment`` (a piece of ``masked``, ``anonymize``'s): the names it hides put back;
    ``fragment`` as it is when it is not a piece of it."""
    fragment = str(fragment or "")
    i = masked.find(fragment) if fragment else -1
    if i < 0:
        return fragment
    j, out, pos = i + len(fragment), [], i
    for start, end, original in spans:
        if start >= i and end <= j:
            out.append(masked[pos:start])
            out.append(str(original))
            pos = end
    out.append(masked[pos:j])
    return "".join(out)


def _style_of(code: str) -> str:
    m = _STYLE.match(str(code or ""))
    return m.group(1) if m else ""


class TaskWords:
    """The understandings of one ``Tasks`` (see the module's doc).  Its state is under the Tasks lock (``tasks._lock``);
    when each understanding reached the admin's chat is under a lock of its own (``_told_lock``: ``told`` may run under
    the BossGroups lock, it takes no other); it tells the admin through ``Tasks._tell`` (BossGroups ``owe``: Tasks lock →
    BossGroups lock) and changes a task only through ``Tasks._answer``."""

    def __init__(self, tasks, config, clock: Callable[[], float]):
        self._tasks = tasks
        self._clock = clock
        self.on = bool(tasks.on) and switch_on(config)
        self._cc = prefix_pattern(str(getattr(config, "claude_relay_prefix", "cc") or "cc"))
        self._state: Optional[dict] = None
        self._told_lock = threading.Lock()
        self._told_state: Optional[dict] = None
        if not self.on:
            self._switched_off()

    def _switched_off(self) -> None:
        """Off at start-up: what an earlier run kept goes, and a job of it still queued or running is cancelled, its
        words cut from the relay (review of c7d7fe9 #12: one queued stayed pending with the sentence for good)."""
        store = self._tasks._service.store
        try:
            relay = self._tasks._service._relay.store
            jobs = [j for j in relay.list_jobs(limit=500)
                    if j.get("status") in ("pending", "running") and _job_op(j) == WORDS_OP]
        except Exception:
            logger.exception("PRM: 「做事」: the jobs of the admin's words could not be read")
            jobs = []
        for job in jobs:
            self._cancel(int(job["id"]), self._clock())
        if jobs:
            logger.info("PRM: 「做事」: switched off: %d job(s) of the admin's words cancelled", len(jobs))
        for key in (STATE, TOLD_STATE):
            if store.meta_value(key):
                store.set_meta_value(key, "")

    # ── the state (prm_meta, under the Tasks lock) ───────────────────────

    def _load(self) -> dict:
        if self._state is not None:
            return self._state
        try:
            raw = json.loads(self._tasks._service.store.meta_value(STATE) or "{}")
        except ValueError:
            raw = {}
        raw = raw if isinstance(raw, dict) else {}

        def table(key):
            value = raw.get(key)
            return {str(k): v for k, v in value.items() if isinstance(v, (dict, list))} if isinstance(value, dict) else {}

        self._state = {"jobs": table("jobs"), "told": table("told"), "pause": float(raw.get("pause") or 0),
                       "why": str(raw.get("why") or ""),
                       "seen": [str(s) for s in raw.get("seen") or [] if isinstance(s, str)][-SEEN_KEPT:]}
        return self._state

    def _save(self) -> None:
        state = self._state or {}
        empty = not state.get("jobs") and not state.get("told") and not state.get("pause")
        self._tasks._service.store.set_meta_value(STATE, "" if empty else json.dumps(state, ensure_ascii=False,
                                                                                     sort_keys=True))

    def _told_map(self) -> dict:
        """``{key: [at, went]}`` of the understandings told (only under ``_told_lock``)."""
        if self._told_state is None:
            try:
                raw = json.loads(self._tasks._service.store.meta_value(TOLD_STATE) or "{}")
            except ValueError:
                raw = {}
            self._told_state = {str(k): v for k, v in raw.items() if isinstance(v, list) and len(v) == 2} \
                if isinstance(raw, dict) else {}
        return self._told_state

    def told(self, key: str, went: bool) -> None:
        """``Tasks.told`` (BossGroups' ``told_hook``) for an understanding's line: when it reached the admin's chat (the
        10 minutes count from then), or that it never did (not confirmable).  Any other line: nothing.  Takes
        ``_told_lock`` alone.  Never raises."""
        if not self.on or not _WORDS_KEY.match(str(key or "")):
            return
        try:
            with self._told_lock:
                self._told_map()[str(key)] = [self._clock(), bool(went)]
                self._told_save()
        except Exception:
            logger.exception("PRM: 「做事」: when an understanding was told could not be kept")

    def _told_save(self) -> None:
        state = self._told_state or {}
        self._tasks._service.store.set_meta_value(TOLD_STATE, json.dumps(state, sort_keys=True) if state else "")

    def _told_rec(self, key: str) -> Optional[list]:
        with self._told_lock:
            rec = self._told_map().get(str(key))
            return list(rec) if rec else None

    # ── what starts it ────────────────────────────────────────────────────

    def takes(self, text, is_command=None) -> bool:
        """Are these words a correction to understand (the module's doc, 1)?  Never a cc line, an admin command or the
        help, a fixed answer of the stage's (where it went before, quoting anything), nothing but yes words (「好的」
        「是的」「好好好」), a relay approval word, a number, emoji, a draft answer's shape, a question about 执行, 对过图,
        确认 / 不对; at least WORDS_MIN letters and a SIGNAL.  (Longer than WORDS_CHARS: taken, ``start`` says so.)"""
        if not self.on:
            return False
        from . import wechat_review as wr                # (wechat_review imports the stage: never at import time)
        raw = str(text or "").strip()
        rows = [r.strip() for r in raw.split("\n") if r.strip()]
        if not rows:
            return False
        for row in rows:
            if self._cc.match(row) or row in HELP_COMMANDS:
                return False
            try:
                if is_command is not None and is_command(row):
                    return False
            except Exception:
                logger.exception("PRM: 「做事」: whether a line is an admin command could not be told")
                return False
        if len(_letters(raw)) < WORDS_MIN or typed(raw) is not None:
            return False
        from .tasks import parse_answer, parse_bare     # (a fixed answer's words: where they went, quoting anything)
        if parse_bare(raw) is not None or parse_answer(raw) is not None:
            return False
        if (wr._YES_ONLY.fullmatch(wr._letters(raw)) or wr._not_words(raw) or wr._definite(raw)
                or wr._execute_parts(raw) is not None
                or wr._photo_parts(raw) is not None or confirm_of(raw) is not None or drop_word(raw)):
            return False
        return bool(SIGNAL.search(unicodedata.normalize("NFKC", raw)))

    def on_mine(self, task_id: int, quote: str, content: str, msg: Optional[dict]) -> Optional[str]:
        """A message quoting a 「我理解为」 line of this feature (None for any other quote) is the understanding's alone
        (review of c7d7fe9 #2: a bare 「3」 there picked her account candidate 3 for good): 「确认」 / 「确认 1 3」 applies it,
        「不对」 / 「算了」 … drops it, anything else (a fixed answer, a number, new words, a command) one line saying the
        two (MINE_ONLY).  One the bot no longer keeps: TOO_OLD_MINE.  Never raises."""
        if not self.on or not _MINE_HEAD.match(str(quote or "")):
            return None
        return self._tasks._run(lambda: self._on_mine(task_id, quote, content, msg))

    def _on_mine(self, task_id: int, quote: str, content: str, msg: Optional[dict]) -> str:
        old = self._tasks._too_old(msg, task_id)
        if old:
            return old
        q = flat(quote)
        with self._tasks._lock:
            told = self._load()["told"].get(str(int(task_id))) or []
            hits = [dict(t) for t in told if isinstance(t, dict) and t.get("flat")
                    and (t["flat"].startswith(q) or q.startswith(t["flat"]))]
        if not hits:
            return TOO_OLD_MINE.format(task=task_id)
        confirm = confirm_of(content)
        dropping = confirm is None and drop_word(content)
        if confirm is None and not dropping:
            return MINE_ONLY.format(task=task_id)
        exact = [t for t in hits if t["flat"] == q]
        mine = exact[-1] if exact else hits[-1] if len({t["id"] for t in hits}) == 1 else None
        if mine is None:
            return STALE_MINE.format(task=task_id)
        if dropping:
            return self._drop(task_id, mine)
        return self.confirm(task_id, mine["id"], confirm)

    def on_notice(self, task_id: int, content: str, msg: Optional[dict], is_command=None) -> Optional[str]:
        """A message quoting a 「任务 T」 notice (not one of ours) whose words no fixed answer took: 「确认」 says which
        message to quote (CONFIRM_WHERE); a correction (``takes``) is understood (``start``; 「任务 T' …」 typed whole
        names its own task); else None (QUOTED_HELP, as before).  Never raises."""
        if not self.on:
            return None
        return self._tasks._run(lambda: self._on_notice(task_id, content, msg, is_command))

    def _on_notice(self, task_id: int, content: str, msg: Optional[dict], is_command=None) -> Optional[str]:
        if confirm_of(content) is not None:
            return CONFIRM_WHERE
        named = typed(content)
        if named is not None:
            task_id, content = named
        if not self.takes(content, is_command):
            return None
        return self._tasks._too_old(msg, task_id) or self.start(task_id, content, msg)

    def on_draft(self, packet: dict, text: str) -> Optional[str]:
        """``WechatReview._on_quote``: words quoting the 「#N 草稿」 notice of an order a task prepared that no draft answer
        took (every one was tried before): understood for its task (``start``); None for any other draft, any other
        words (the platform hint, as before).  The review checked the message's age already.  Never raises."""
        if not self.on or packet.get("tool") != "jst.sample_order":
            return None
        return self._tasks._run(lambda: self._on_draft(packet, text))

    def _on_draft(self, packet: dict, text: str) -> Optional[str]:
        from .tasks import PACKET_KEY
        mine = (packet.get("meta") or {}).get(PACKET_KEY)
        if not isinstance(mine, dict) or mine.get("ask") or not isinstance(mine.get("id"), int):
            return None
        return self.start(int(mine["id"]), text, None) if self.takes(text) else None

    def on_typed(self, text) -> Optional[tuple]:
        """``(task, words)`` of a typed 「任务 T <words>」 that is a correction (``takes``), else None."""
        if not self.on:
            return None
        named = typed(text)
        if named is None or not self.takes(named[1]):
            return None
        return named

    # ── the job ───────────────────────────────────────────────────────────

    def start(self, task_id: int, text: str, msg: Optional[dict]) -> str:
        """The admin's words for task ``task_id``: one worker job (an older one of the task cancelled, an understanding
        of it told before out of date); the reply says to wait for 「我理解为」.  Not a live task, one being executed,
        too long, the feature resting (an older worker): one line, no job."""
        from .tasks import LIVE
        tasks, store, now = self._tasks, self._tasks._service.store, self._clock()
        task = store.task(int(task_id))
        if task is None:
            return f"没有任务 {task_id}"
        if task["state"] not in LIVE:
            return f"任务 {task_id} 已经{'办完' if task['state'] in ('done', 'done_by_hand') else '结束'}了"
        if task["state"] == "executing":
            return f"任务 {task_id} 的寄样单 #{task.get('packet_id')} 已经在建了，这一单不再改：{tasks._change_note(task)}"
        text = str(text or "").strip()
        if len(text) > WORDS_CHARS:
            return WORDS_LONG.format(task=task_id, n=len(text), most=WORDS_CHARS)
        msg_id = str((msg or {}).get("message_id") or "")
        with tasks._lock:
            state = self._load()
            if msg_id and msg_id in state["seen"]:
                return ACK.format(task=task_id)       # (WeChat handed it over twice: one job)
            if now < float(state.get("pause") or 0):
                return FAILED.format(trial=tasks._trial(), task=task_id, why=state.get("why") or WHY_OLD,
                                     hint=self.hint(task))
            if msg_id:
                state["seen"] = [*state["seen"], msg_id][-SEEN_KEPT:]
            for key, job in list(state["jobs"].items()):
                if int(job.get("task") or 0) == int(task_id):
                    self._cancel(int(key), now)       # (a newer sentence of the admin's: the older one is not his now)
                    state["jobs"].pop(key, None)
            self._outdate(state, task_id)
            party = store.party(task["party_id"]) or {}
            plain = tasks._quote(tasks._service._mask(task["party_id"], text, now), task, party, limit=WORDS_CHARS)
            said, spans = anonymize(" ".join(plain.split()), self._names(task, party))   # (as the worker reads it)
            meta, view = self._meta(task, said)
            _, job_id = tasks._service._relay.submit(WORDS_CHAT, WORDS_CHAT, f"理解任务 {task_id} 的话", kind="prm",
                                                     meta=meta, fresh=True, input_closed=True)
            state["jobs"][str(int(job_id))] = {
                "task": int(task_id), "deal": int(task["deal_id"]), "at": now, "gen": self._gen(task),
                "snap": self._snap(task), "said": said, "spans": spans, **view}
            self._save()
        logger.info("PRM: 「做事」: job #%d understands the admin's words for task %d", job_id, int(task_id))
        return ACK.format(task=task_id)

    def _names(self, task: dict, party: dict) -> list:
        """The names the bot knows for this deal, as they go to the worker (review of c7d7fe9 #11): her 称呼 (with and
        without a 「抖音-」 head), the nicknames of her linked accounts, the names her groups' titles give her and her
        member names there → 「她」; the other members of her groups but the bosses and our own people → 「她那边」; her
        groups' names → 「她的群」; the bosses' names there → 「老板」 (a boss's name never leaves this PC either).
        ``[(name, word)]``, two characters at least, never a generic word."""
        svc, store = self._tasks._service, self._tasks._service.store
        hers, side, groups, bosses = [], [], [], []
        name = " ".join(str(party.get("name") or "").split())
        hers += [name, _PLATFORM_PREFIX.sub("", name)]
        try:
            hers += [str(link.get("nickname") or "") for link in store.creator_links(party["id"])] if party else []
            hers += list(svc.boss_groups.title_names(task["deal_id"]))
            from .boss_groups import BOSS, US
            for row in store.boss_groups(deal_id=int(task["deal_id"])):
                groups.append(str(row.get("name") or ""))
                bosses += [str(b.get("name") or "") for b in row.get("boss") or [] if isinstance(b, dict)]
                for m in row.get("members") or []:
                    wxid, member = str(m.get("wxid") or ""), str(m.get("name") or "")
                    who = svc.boss_groups.who(row, wxid, member)
                    if wxid and wxid == str(party.get("wxid") or ""):
                        hers.append(member)
                    elif who == BOSS:
                        bosses.append(member)
                    elif who != US:
                        side.append(member)
        except Exception:
            logger.exception("PRM: 「做事」: the names of deal %s could not be read", task.get("deal_id"))
        out, seen = [], set()
        for names, word in ((hers, HER_WORD), (groups, GROUP_WORD), (side, SIDE_WORD), (bosses, BOSS_WORD)):
            for n in names:
                n = " ".join(str(n or "").split())
                key = n.casefold()
                if (len(n) < 2 or key in seen or n in GENERIC or n.isdigit()
                        or (re.fullmatch(r"[A-Za-z0-9_\-]+", n) and len(n) <= 3)):
                    continue
                seen.add(key)
                out.append((n, word))
        return out

    def _meta(self, task: dict, said: str) -> tuple:
        """What the worker is told (no name, no phone, no address, no account), the task as it will be once the admin's
        answers so far are prepared (review of c7d7fe9 #5: an answer given a minute before was replaced, the worker never
        saw it): each picture by its number (the codes he gave it, or the style he picked, or its hats; its candidates'
        letters; why it is not sure; that he dropped it; ``answered`` where he answered), the hats tied to no picture
        (his added ones too), the codes he took out, the courier (his, else the waiting order's), the couriers this PC
        has, the platform, the styles' titles the task knows.  ``(meta, view)``: ``view`` what the bot keeps to check the
        answer and to say what was there (``pics``, ``marks``, ``now``, ``order``, ``titles``)."""
        fields = task.get("fields") or {}
        answered = fields.get("answered") if isinstance(fields.get("answered"), dict) else {}
        removed = {str(c).upper() for c in answered.get("removed") or [] if isinstance(c, str)}
        every = [i for i in task.get("items") or [] if isinstance(i, dict) and i.get("code") and not i.get("missing")]
        items = [i for i in every if str(i["code"]).upper() not in removed]
        colours = {str(i["code"]).upper(): " ".join(str(i.get("colour_name") or "").split())[:10] for i in every}
        unresolved = [u for u in fields.get("unresolved") or [] if isinstance(u, dict)]
        marks = fields.get("marks") if isinstance(fields.get("marks"), dict) else {}
        given = {str(k): [str(c).upper() for c in (v if isinstance(v, list) else [v]) if isinstance(c, str)]
                 for k, v in (answered.get("codes") or {}).items()} if isinstance(answered.get("codes"), dict) else {}
        picks = {str(k): str(v) for k, v in (answered.get("styles") or {}).items() if isinstance(v, str)} \
            if isinstance(answered.get("styles"), dict) else {}
        dropped = {int(x) for x in answered.get("drop") or [] if isinstance(x, int) or str(x).isdigit()}
        nos = set()
        for x in task.get("lines") or []:
            nos.update(p for p in x.get("pics") or [] if isinstance(p, int) and not isinstance(p, bool) and p > 0)
        for i in every + unresolved:                  # (a picture whose hat he took out is still there: 「单里没有它」)
            if isinstance(i.get("no"), int) and not isinstance(i.get("no"), bool) and i["no"] > 0:
                nos.add(i["no"])
        nos.update(int(k) for k in [*given, *picks] if str(k).isdigit() and int(k) > 0)

        def hat(code: str, style: str = "") -> dict:
            return {"code": code, "colour": colours.get(code, ""), "style": style or _style_of(code)}

        # (a picture whose hat is the very one another picture's is: the worker's ``also``, sent once)
        same = {int(n): i for i in items for n in i.get("also") or [] if isinstance(n, int) and not isinstance(n, bool)}
        nos.update(int(n) for i in every for n in i.get("also") or [] if isinstance(n, int) and not isinstance(n, bool)
                   and n > 0)
        pictures, now = [], {}
        for no in sorted(nos):
            u = next((x for x in unresolved if x.get("no") == no), {})
            choices = {str(m): str(s) for m, s in (marks.get(str(no)) or {}).items()} \
                if isinstance(marks.get(str(no)), dict) else {}
            entry: dict = {"no": no}
            if str(no) in given:
                entry.update(hats=[hat(c) for c in given[str(no)] if c not in removed], answered=True)
            elif str(no) in picks:
                entry.update(hats=[], pick=picks[str(no)], answered=True)
            elif no in dropped:
                entry.update(hats=[], dropped=True, answered=True)
            else:
                entry["hats"] = [hat(str(i["code"]).upper(), str(i.get("style") or "")) for i in items
                                 if i.get("no") == no]
                twin = same.get(no) if not entry["hats"] else None
                if twin:
                    entry.update(same=str(twin["code"]).upper(), style=str(twin.get("style") or "")
                                 or _style_of(str(twin["code"]).upper()))
                if u:
                    entry.update(unsure=True, why=" ".join(str(u.get("why") or "").split())[:40])
            if choices:
                entry["choices"] = choices
            pictures.append(entry)
            now[str(no)] = {"codes": [h["code"] for h in entry["hats"]], "colours": {h["code"]: h["colour"] for h in
                                                                                      entry["hats"]},
                            "pick": entry.get("pick", ""),
                            # (its hats of the order still held for a look: kept by 「加」 they become his, ``WAS_HELD``)
                            "held": [] if entry.get("answered") else sorted(
                                str(i["code"]).upper() for i in items if i.get("no") == no and i.get("held"))}
        in_pictures = {h["code"] for p in pictures for h in p["hats"]}
        extra = [hat(str(i["code"]).upper(), str(i.get("style") or "")) for i in items if i.get("no") not in nos
                 and str(i["code"]).upper() not in in_pictures]
        known = {h["code"] for h in extra}
        extra += [{**hat(c), "answered": True} for c in [str(x).upper() for x in answered.get("added") or []
                                                         if isinstance(x, str)]
                  if c not in known and c not in in_pictures and c not in removed]
        titles = {str(k): str(v)[:30] for k, v in (fields.get("titles") or {}).items()} \
            if isinstance(fields.get("titles"), dict) else {}
        for u in unresolved:
            for t in u.get("top") or []:
                if isinstance(t, dict) and t.get("style") and t.get("name"):
                    titles.setdefault(str(t["style"]), str(t["name"])[:30])
        account = task.get("account") or {}
        courier = str(answered.get("courier") or "").upper()
        meta = {"op": WORDS_OP, "task": {"id": int(task["id"])}, "said": said, "pictures": pictures, "extra": extra,
                "removed": sorted(removed), "courier": courier or self._courier_now(task),
                **({"courier_answered": True} if courier else {}),
                "couriers": [str(c).upper() for c in fields.get("couriers") or [] if isinstance(c, str)][:10],
                "platform": str(account.get("platform") or "") if account.get("platform") in ("XHS", "DY") else "",
                "titles": titles, **({"brand": self._tasks._brand} if self._tasks._brand else {})}
        view = {"pics": [p["no"] for p in pictures],
                "marks": {str(p["no"]): p["choices"] for p in pictures if p.get("choices")},
                "now": now, "order": sorted(in_pictures | {h["code"] for h in extra}), "titles": titles}
        return meta, view

    def _courier_now(self, task: dict) -> str:
        """The courier of the order that waits, else ""."""
        from .tasks import ASK_KEY, PENDING
        packet = self._tasks._service.store.packet(int(task["packet_id"])) if task.get("packet_id") else None
        if packet is not None and packet["status"] == PENDING and not (packet.get("meta") or {}).get(ASK_KEY):
            return str((((packet.get("platform") or {}).get("action") or {}).get("logistics")) or "").upper()
        return ""

    @staticmethod
    def _gen(task: dict) -> int:
        return int((task.get("fields") or {}).get("gen") or 0)

    def _snap(self, task: dict) -> str:
        """What an understanding is made against, as a fingerprint: the order's hats, the pictures' candidates and the
        letters offered, every answer of the admin's so far (review of c7d7fe9 #8: a courier answer moves no ``gen``),
        the waiting order (its number, status and how many previews: a new preparation refills it)."""
        fields = task.get("fields") or {}
        packet = self._tasks._service.store.packet(int(task["packet_id"])) if task.get("packet_id") else None
        blob = json.dumps({
            "i": [[i.get("code"), i.get("no"), bool(i.get("held")), bool(i.get("missing"))]
                  for i in task.get("items") or [] if isinstance(i, dict)],
            "u": [[u.get("no"), [[t.get("mark"), t.get("style")] for t in u.get("top") or [] if isinstance(t, dict)]]
                  for u in fields.get("unresolved") or [] if isinstance(u, dict)],
            "m": fields.get("marks") or {}, "a": fields.get("answered") or {}, "p": task.get("packet_id"),
            "s": (packet or {}).get("status"), "n": int(((packet or {}).get("platform") or {}).get("previews") or 0)},
            sort_keys=True, ensure_ascii=False, default=str)
        return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]

    def _cancel(self, job_id: int, now: float) -> None:
        """A words job no longer wanted: cancelled (queued: at once; running: asked to stop, its answer, if one comes, is
        no one's) and its words cut from the relay either way."""
        relay = self._tasks._service._relay.store
        try:
            relay.cancel(int(job_id), now)
        except Exception:
            logger.exception("PRM: 「做事」: job #%s could not be cancelled", job_id)
        try:
            relay.replace_meta(int(job_id), {"op": WORDS_OP, "summary": {"cancelled": True}})
        except Exception:
            logger.exception("PRM: 「做事」: what job #%s held could not be cut", job_id)

    @staticmethod
    def _outdate(state: dict, task_id: int) -> None:
        """The understanding of the task told last is out of date (a newer sentence came): kept only to say so."""
        for t in state["told"].get(str(int(task_id))) or []:
            if isinstance(t, dict) and not t.get("used"):
                t["stale"] = True

    # ── the worker's answer (Tasks.on_result) ─────────────────────────────

    def on_result(self, job: dict, status: str) -> None:
        from .tasks import LIVE
        tasks, store, now = self._tasks, self._tasks._service.store, self._clock()
        with tasks._lock:
            state = self._load()
            mine = state["jobs"].pop(str(int(job["id"])), None)
            if mine is None:
                return                                 # (cancelled for a newer sentence, timed out: no one's now)
            self._save()
        task = store.task(int(mine["task"]))
        if task is None:
            return
        if task["state"] not in LIVE:
            self._over(task)
            return
        if status != "done":
            why, pause = tasks._failed(job, status)
            if pause:
                with tasks._lock:
                    state = self._load()
                    state["pause"], state["why"] = now + PAUSE_SEC, WHY_OLD if "达人编号" in why else why[:60]
                    self._save()
                why = state["why"]
            self._fail(task, why[:60])
            return
        try:
            answer = json.loads(job.get("result_text") or "")
        except ValueError:
            answer = None
        if not isinstance(answer, dict) or answer.get("op") != WORDS_OP or int(answer.get("task") or 0) != task["id"]:
            self._fail(task, "Windows 交回的结果读不懂")
            return
        if answer.get("ok") is not True:
            self._fail(task, "DeepSeek 没答上来" + (f"（{str(answer.get('why'))[:20]}）" if answer.get("why") else ""))
            return
        changes, unclear, cut, more = self._checked(answer, mine)
        for u in unclear:                              # (the admin's own words, names and all)
            u["said"] = restore(u.get("said") or "", str(mine.get("said") or ""), mine.get("spans") or [])[:30]
        with tasks._lock:
            task = store.task(task["id"])
            if task is None or task["state"] not in LIVE:
                over = task
            else:
                over = None
                moved = self._moved(task, mine, now, ttl=False)
                key = f"task:{task['id']}:words:{int(job['id'])}"
                if moved:
                    tell = MOVED.format(trial=tasks._trial(), task=task["id"], why=moved)
                elif not changes:
                    hint = self.hint(task)
                    what = "；".join(self._unclear_text(u) for u in unclear[:3])
                    tell = (CANNOT_ONLY.format(trial=tasks._trial(), task=task["id"], what=what, hint=hint) if what
                            else NOTHING.format(trial=tasks._trial(), task=task["id"], hint=hint))
                else:
                    tell = render(task["id"], changes, unclear, tasks._trial(), mine.get("now") or {}, cut, more)
                    state = self._load()
                    kept = [t for t in state["told"].get(str(task["id"])) or [] if isinstance(t, dict)]
                    for t in kept:
                        if not t.get("used"):
                            t["stale"] = True
                    entry = {"id": uuid.uuid4().hex[:8], "at": now, "key": key, "gen": mine["gen"],
                             "snap": mine["snap"], "deal": int(mine.get("deal") or 0), "flat": flat(tell)[:2000],
                             "changes": changes, "now": mine.get("now") or {}}
                    state["told"][str(task["id"])] = [*kept, entry][-KEPT_TOLD:]
                    self._save()
                tasks._tell(key, tell)
        if over is not None:
            self._over(over)
            return
        logger.info("PRM: 「做事」: task %d: the admin's words understood as %d change(s), %d not (%s)", task["id"],
                    len(changes), len(unclear), ",".join(c["verb"] for c in changes) or "nothing")

    def _over(self, task: dict) -> None:
        """The words' result came after the task ended (review of c7d7fe9 #13: silence after 「一会儿回你」): one line,
        unless the admin ended it himself (「任务 T 不办」)."""
        if str(task.get("close_why") or "") == "admin":
            return
        over = "办完" if task["state"] in ("done", "done_by_hand") else "结束"
        self._tasks._tell(f"task:{task['id']}:words-over:{uuid.uuid4().hex[:8]}",
                          TASK_OVER.format(trial=self._tasks._trial(), task=task["id"], over=over))

    def _fail(self, task: dict, why: str) -> None:
        """One honest line: the words were not understood, nothing changed, the fixed answers that fit."""
        tasks = self._tasks
        tasks._tell(f"task:{task['id']}:words-failed:{uuid.uuid4().hex[:8]}",
                    FAILED.format(trial=tasks._trial(), task=task["id"], why=why or "没说原因", hint=self.hint(task)))
        logger.warning("PRM: 「做事」: task %d: the admin's words were not understood (%s)", task["id"], why)

    def _moved(self, task: dict, mine: dict, now: float, ttl: bool = True) -> str:
        """Why an understanding no longer fits the task ("" when it does): over, being made, never told, TTL_SEC since
        it reached his chat (``told``; not reported yet: since it was made), its ``gen`` or what it showed (``snap``)
        moved."""
        from .tasks import LIVE, APPROVED, EXECUTING, SENDING, SENT
        if task is None or task["state"] not in LIVE:
            return WHY_ENDED
        packet = self._tasks._service.store.packet(int(task["packet_id"])) if task.get("packet_id") else None
        if task["state"] == "executing" or (packet is not None and packet["status"] in (APPROVED, EXECUTING, SENDING,
                                                                                       SENT)):
            return WHY_MAKING
        if ttl:
            rec = self._told_rec(mine.get("key") or "")
            if rec is not None and not rec[1]:
                return UNTOLD
            since = float(rec[0]) if rec is not None else float(mine.get("at") or 0)
            if now - since > TTL_SEC:
                return WHY_TTL.format(minutes=TTL_SEC // 60)
        if self._gen(task) != int(mine.get("gen") or 0) or self._snap(task) != mine.get("snap"):
            return WHY_MOVED
        return ""

    def _checked(self, answer: dict, mine: dict) -> tuple:
        """The worker's changes checked again against what the bot sent it (``mine``): a picture the task has, codes of
        a hat's shape (each with its listing's short title, else the task's), a letter that picture was offered, a code
        added (to a picture or not) that the order does not have yet, a code removed that it has, a courier the stage
        knows, a picture's hats HATS_MAX at most; each change once, a picture once (the last one), 「不办」 only alone,
        「重新准备」 last, CHANGES_MAX at most.  ``(changes, unclear, cut, more)``: what fails is unclear (CHECK_WHY), the
        worker's unclear first (review of c7d7fe9 #7), UNCLEAR_MAX shown, ``more`` how many others there are, ``cut``
        how many changes did not fit (the worker's and these)."""
        pics = {int(n) for n in mine.get("pics") or [] if isinstance(n, int)}
        marks = mine.get("marks") if isinstance(mine.get("marks"), dict) else {}
        order = {str(c).upper() for c in mine.get("order") or []}
        now = mine.get("now") if isinstance(mine.get("now"), dict) else {}
        titles = mine.get("titles") if isinstance(mine.get("titles"), dict) else {}
        changes, failed, seen_pics, added = [], [], {}, set()
        for c in answer.get("changes") or []:
            if not isinstance(c, dict) or c.get("verb") not in VERBS:
                continue
            verb = c["verb"]
            no = c.get("no") if isinstance(c.get("no"), int) and not isinstance(c.get("no"), bool) else None
            hats = [h for h in c.get("codes") or [] if isinstance(h, dict)]
            codes = [str(h.get("code") or "").strip().upper() for h in hats]
            out = {"verb": verb}
            ok = True
            if verb in ("code", "also", "mark", "drop"):
                ok = no in pics
                out["no"] = no
            if verb in ("code", "also", "add", "remove"):
                ok = ok and bool(codes) and len(codes) <= HATS_MAX and all(_HAT.match(x) for x in codes) and \
                    len(set(codes)) == len(codes)
                out["codes"] = [{"code": x, "colour": " ".join(str(h.get("colour") or "").split())[:10],
                                 "title": " ".join(str(h.get("title") or titles.get(_style_of(x)) or "").split())[:14]}
                                for x, h in zip(codes, hats)]
            if verb in ("add", "also"):
                ok = ok and not (set(codes) & (order | added))
                added.update(codes)
            if verb == "also":
                was = (now.get(str(no)) or {}) if no is not None else {}
                ok = ok and not (was.get("pick") and not was.get("codes")) and \
                    len(was.get("codes") or []) + len(codes) <= HATS_MAX
            if verb == "remove":
                ok = ok and set(codes) <= order
            if verb == "mark":
                letter = str(c.get("mark") or "")
                ok = ok and bool(_LETTER.match(letter)) and letter in (marks.get(str(no)) or {})
                out["mark"] = letter
                out["style"] = str((marks.get(str(no)) or {}).get(letter) or "")
            if verb == "courier":
                code = str(c.get("courier") or "").upper()
                ok = code in _COURIERS
                out["courier"] = code
            for key, most in (("title", 14), ("note", 20)):
                if isinstance(c.get(key), str) and c[key].strip():
                    out[key] = " ".join(c[key].split())[:most]
            if verb == "mark" and not out.get("title"):
                out["title"] = " ".join(str(titles.get(out.get("style")) or "").split())[:14]
            if not ok:
                logger.warning("PRM: 「做事」: a change the worker understood failed the bot's check (%s)", verb)
                failed.append({"said": "", "why": CHECK_WHY})
                continue
            if verb in ("code", "also", "mark", "drop"):
                if no in seen_pics:
                    changes[seen_pics[no]] = None     # (one picture once: the last of what was said wins)
                seen_pics[no] = len(changes)
            changes.append(out)
        changes = [c for c in changes if c is not None]
        if any(c["verb"] == "stop" for c in changes) and len(changes) > 1:
            changes = [c for c in changes if c["verb"] != "stop"]
            failed.append({"said": "", "why": "「不办」和别的改动一起说了：要不办请单独回「任务 T 不办」"})
        again = [c for c in changes if c["verb"] == "again"][:1]
        changes = [c for c in changes if c["verb"] != "again"] + again
        cut = max(0, int(answer.get("cut") or 0) if isinstance(answer.get("cut"), int) else 0)
        if len(changes) > CHANGES_MAX:
            cut += len(changes) - CHANGES_MAX
            changes = changes[:CHANGES_MAX]
        theirs = [{"said": " ".join(str(u.get("said") or "").split())[:30],
                   "why": " ".join(str(u.get("why") or "").split())[:60]}
                  for u in answer.get("unclear") or [] if isinstance(u, dict)
                  and (str(u.get("said") or "").strip() or str(u.get("why") or "").strip())]
        unclear = theirs + failed
        more = max(0, len(unclear) - UNCLEAR_MAX)
        more += int(answer.get("unclear_cut") or 0) if isinstance(answer.get("unclear_cut"), int) else 0
        return changes, unclear[:UNCLEAR_MAX], cut, more

    @staticmethod
    def _unclear_text(u: dict) -> str:
        said, why = str(u.get("said") or ""), str(u.get("why") or "")
        return (f"「{said}」" if said else "") + (f"（{why}）" if said and why else why)

    # ── confirming ────────────────────────────────────────────────────────

    def confirm(self, task_id: int, uid: str, lines: tuple = ()) -> str:
        """「确认」 quoting understanding ``uid`` of the task (``lines``: only those, ``confirm_of``'s tokens): re-checked
        under the Tasks lock (``_moved``), then its changes, exactly those shown, go through ``Tasks._answer`` in order,
        the lock held across them (one answer at a time; 「不办」 alone, after the lock: it drops the draft through the
        service).  The reply says how many it changed and what did not take."""
        tasks, store, now = self._tasks, self._tasks._service.store, self._clock()
        stop = False
        replies: list = []
        with tasks._lock:
            state = self._load()
            told = state["told"].get(str(int(task_id))) or []
            entry = next((t for t in told if isinstance(t, dict) and t.get("id") == uid), None)
            if entry is None:
                return TOO_OLD_MINE.format(task=task_id)
            if entry.get("used"):
                return APPLIED.format(task=task_id, at=_hm(entry.get("used")))
            if entry.get("stale"):
                return STALE_MINE.format(task=task_id)
            changes = [c for c in entry.get("changes") or [] if isinstance(c, dict)]
            numbers = []
            for token in lines:
                n = int(token)
                if len(token) > 1 and not (len(changes) >= 10 and 1 <= n <= len(changes)):
                    return CONFIRM_GLUED
                numbers.append(n)
            numbers = list(dict.fromkeys(numbers))
            wrong = [n for n in numbers if not 1 <= n <= len(changes)]
            if wrong:
                return NO_LINE.format(task=task_id, no="、".join(str(n) for n in wrong))
            chosen = [changes[n - 1] for n in numbers] if numbers else changes
            task = store.task(int(task_id))
            why = self._moved(task, entry, now)
            if why == UNTOLD:
                return UNTOLD.format(task=task_id)
            if why:
                entry["stale"] = True
                self._save()
                return EXPIRED.format(task=task_id, why=why)
            entry["used"] = now
            self._save()
            if [c["verb"] for c in chosen] == ["stop"]:
                stop = True
            else:
                was = entry.get("now") if isinstance(entry.get("now"), dict) else {}
                for c in [c for c in chosen if c["verb"] != "again"] + [c for c in chosen if c["verb"] == "again"]:
                    if c["verb"] == "stop":
                        continue
                    verb, args = _fixed(c, was)
                    replies.append(str(tasks._answer(int(task_id), verb, args) or ""))
        if stop:
            reply = str(tasks._answer(int(task_id), "word", ("不办",)) or "")
            logger.info("PRM: 「做事」: task %d: the admin confirmed 「不办」 by his words", int(task_id))
            return reply
        took = [r for r in replies if r.startswith("好的")]
        refused = [r for r in replies if r and not r.startswith("好的")]
        tail = next((r[r.index("。还要改"):] for r in took if "。还要改" in r), "")
        out = DONE.format(task=task_id, n=len(took)) if took else f"任务 {task_id} 那条什么都没改成"
        if any(c["verb"] == "again" for c in chosen) and took:
            out += DONE_AGAIN.format(what="马上重新准备")       # (「好了」 last: at once, no settle time to tell)
        else:
            out += tail
        if refused:
            out += "\n" + NOT_DONE.format(what="；".join(refused[:3]))
        logger.info("PRM: 「做事」: task %d: the admin confirmed %d change(s) of his words (%d refused)", int(task_id),
                    len(took), len(refused))
        return out

    def _drop(self, task_id: int, mine: dict) -> str:
        """「不对」 / 「算了」 … quoting an understanding: it is not applied any more; one applied already cannot be taken
        back from here (review of c7d7fe9 #1: 「那条不改了」 while every change stayed), the reply says so and how."""
        with self._tasks._lock:
            for t in self._load()["told"].get(str(int(task_id))) or []:
                if isinstance(t, dict) and t.get("id") == mine.get("id"):
                    if t.get("used"):
                        return APPLIED_NO_UNDO.format(task=task_id, at=_hm(t["used"]))
                    t["stale"] = True
            self._save()
        return DROPPED.format(task=task_id)

    # ── the sweep (Tasks.sweep) ───────────────────────────────────────────

    def sweep(self, now: float) -> None:
        """Jobs nobody took in WAIT_SEC, or taken and not answered in RUN_SEC: cancelled, the admin told once (FAILED);
        understandings older than KEPT_SEC forgotten (and when they were told).  Never raises."""
        if not self.on:
            return
        tasks = self._tasks
        late: list = []
        try:
            with tasks._lock:
                state = self._load()
                changed = False
                for key, job in list(state["jobs"].items()):
                    taken = tasks._taken_at({"id": int(key)})
                    if taken is None and now - float(job.get("at") or now) >= WAIT_SEC:
                        late.append((job, WHY_WAIT.format(minutes=WAIT_SEC // 60)))
                    elif taken is not None and now - taken >= RUN_SEC:
                        late.append((job, WHY_RUN.format(minutes=RUN_SEC // 60)))
                    else:
                        continue
                    self._cancel(int(key), now)
                    state["jobs"].pop(key, None)
                    changed = True
                for key, told in list(state["told"].items()):
                    kept = [t for t in told if isinstance(t, dict) and now - float(t.get("at") or 0) < KEPT_SEC]
                    if kept != told:
                        changed = True
                        if kept:
                            state["told"][key] = kept
                        else:
                            state["told"].pop(key, None)
                if state.get("pause") and now >= float(state["pause"]):
                    state["pause"], state["why"], changed = 0.0, "", True
                if changed:
                    self._save()
            with self._told_lock:
                told_map = self._told_map()
                old = [k for k, v in told_map.items() if now - float(v[0] or 0) >= KEPT_SEC]
                for k in old:
                    told_map.pop(k, None)
                if old:
                    self._told_save()
            for job, why in late:
                task = tasks._service.store.task(int(job["task"]))
                if task is not None:
                    self._fail(task, why)
        except Exception:
            logger.exception("PRM: 「做事」: the round of the admin's words failed")

    # ── the rest ──────────────────────────────────────────────────────────

    def hint(self, task: Optional[dict]) -> str:
        """The fixed answers that fit the task, as one line (HINT): a letter for a picture it asked about with
        candidates, a picture's code, a hat added / removed, the courier."""
        n = (task or {}).get("id", "T")
        fields = (task or {}).get("fields") or {}
        forms = []
        offered = fields.get("offered") if isinstance(fields.get("offered"), dict) else {}
        for no, letters in sorted(offered.items(), key=lambda kv: int(kv[0]) if str(kv[0]).isdigit() else 0):
            if isinstance(letters, list) and letters:
                forms.append(f"「任务 {n} {no} {letters[0]}」（第 {no} 张图挑候选 {letters[0]}）")
                break
        nos = sorted(i.get("no") for i in (task or {}).get("items") or [] if isinstance(i, dict)
                     and isinstance(i.get("no"), int) and not isinstance(i.get("no"), bool) and i["no"] > 0)
        j = nos[0] if nos else 1
        forms += [f"「任务 {n} {j} 编码」", f"「任务 {n} 加 编码」", f"「任务 {n} 去掉 编码」", f"「任务 {n} 顺丰」"]
        return HINT.format(forms="".join(forms))

    def purge(self, deal_id: int) -> None:
        """8.2 clean-up of a deal: its understandings (they quote the admin's words) and its jobs in flight."""
        if not self._tasks._service.store.meta_value(STATE):
            return
        with self._tasks._lock:
            state = self._load()
            for key, told in list(state["told"].items()):
                if any(isinstance(t, dict) and int(t.get("deal") or 0) == int(deal_id) for t in told):
                    state["told"].pop(key, None)
            for key, job in list(state["jobs"].items()):
                if int(job.get("deal") or 0) == int(deal_id):
                    self._cancel(int(key), self._clock())
                    state["jobs"].pop(key, None)
            self._save()


def _job_op(job: dict) -> str:
    meta = job.get("meta")
    if isinstance(meta, str):
        try:
            meta = json.loads(meta or "{}")
        except ValueError:
            meta = {}
    return str((meta or {}).get("op") or "") if isinstance(meta, dict) else ""


def _hm(at) -> str:
    from .tasks import hm
    return hm(at)[6:] or "--"


def _fixed(change: dict, was: dict) -> tuple:
    """``(verb, args)`` of ``Tasks._answer`` for a change: the fixed answers' own (``also``: ``code`` with the picture's
    hats as they were when it was understood, ``was``, and the new ones)."""
    verb = change["verb"]
    codes = tuple(h["code"] for h in change.get("codes") or [])
    if verb == "code":
        return "code", (str(change["no"]), *codes)
    if verb == "also":
        kept = tuple(str(c) for c in ((was.get(str(change["no"])) or {}).get("codes") or []))
        return "code", (str(change["no"]), *kept, *[c for c in codes if c not in kept])
    if verb == "mark":
        return "mark", ((str(change["no"]), change["mark"]),)
    if verb == "drop":
        return "drop", (str(change["no"]),)
    if verb in ("add", "remove"):
        return verb, codes
    if verb == "courier":
        return "courier", (change["courier"],)
    return "word", ("好了",) if verb == "again" else ("不办",)


def _hats_text(hats: list) -> str:
    """「A7…D-F 米色「测试渔夫帽」、…」: each code, its colour and its listing's short title (review of c7d7fe9 #3: the
    title is the admin's only check that the right hat was understood)."""
    return "、".join(" ".join(x for x in (h.get("code"), h.get("colour")) if x) + (f"「{h['title']}」" if h.get("title")
                                                                                    else "")
                     for h in hats)


def _was_text(was: dict, keep: Optional[set] = None) -> str:
    """What a picture sends now as a line says it: its codes and colours (``keep``: only these), or the style the admin
    picked for it (its colour not settled yet)."""
    codes = [c for c in was.get("codes") or [] if keep is None or c in keep]
    if codes:
        colours = was.get("colours") or {}
        return "、".join(" ".join(x for x in (c, colours.get(c, "")) if x) for c in codes)
    return WAS_PICK.format(style=was["pick"]) if was.get("pick") and keep is None else ""


def change_line(change: dict, was: Optional[dict] = None) -> str:
    """One numbered line of an understanding, in plain words with the codes and their short titles; a picture's line
    says what becomes of what it sends now (``was``: ``{"codes", "colours", "pick", "held"}``; a hat kept that was still
    held for a look is said so, ``WAS_HELD``: the fixed answer it becomes makes it his own): 寄 (it sends nothing yet), 换成
    (「原来的 … 不寄了」), 加 (「原来的 … 照寄」); an added hat where it comes from (``note``)."""
    was = was or {}
    verb = change["verb"]
    hats = change.get("codes") or []
    note = f"（{change['note']}）" if change.get("note") else ""
    if verb in ("code", "also"):
        no, new = change["no"], {h["code"] for h in hats}
        old = set(was.get("codes") or [])
        held = WAS_HELD if set(was.get("held") or []) & old else ""
        if verb == "also":
            if old or was.get("pick"):
                return PIC_ADD.format(no=no, hats=_hats_text(hats), was=_was_text(was)) + held + note
            return PIC_NEW.format(no=no, hats=_hats_text(hats)) + note
        if not old and not was.get("pick"):
            return PIC_NEW.format(no=no, hats=_hats_text(hats)) + note
        gone = old - new
        if gone or was.get("pick") and not old:
            return PIC_SWAP.format(no=no, hats=_hats_text(hats), was=_was_text(was, gone if old else None)) + note
        return PIC_SWAP_KEEP.format(no=no, hats=_hats_text(hats), was=_was_text(was)) + (
            WAS_HELD if set(was.get("held") or []) & old & new else "") + note
    if verb == "mark":
        line = PIC_MARK.format(no=change["no"], mark=change["mark"], style=change.get("style") or "",
                               title=f"「{change['title']}」" if change.get("title") else "")
        gone = _was_text(was)
        return line + (f"（原来的 {gone} 不寄了）" if gone and (was.get("codes") or was.get("pick")) else "")
    if verb == "add":
        return f"加：{_hats_text(hats)}{note}"
    if verb == "remove":
        return f"去掉：{_hats_text(hats)}"
    if verb == "drop":
        gone = _was_text(was)
        return PIC_DROP.format(no=change["no"]) + (f"（{gone}）" if gone else "")
    if verb == "courier":
        return f"快递改成{_COURIERS.get(change.get('courier'), change.get('courier'))}"
    if verb == "again":
        return "重新准备一次（再认一次图）"
    return "这件事不办了（草稿不发，任务结束）"


def render(task_id: int, changes: list, unclear: list, trial: str = "", now: Optional[dict] = None, cut: int = 0,
           more: int = 0) -> str:
    """The understanding as the admin's chat shows it: its head, one numbered line a change (``now``: what each picture
    sends now, by its number), how many changes did not fit (``cut``), 「没看懂：…」 for each thing it could not do and
    how many more there are (``more``), how to confirm."""
    now = now or {}
    rows = [HEAD.format(trial=trial, task=task_id)]
    rows += [f"{n}. {change_line(c, now.get(str(c.get('no'))) if c.get('no') is not None else None)}"
             for n, c in enumerate(changes, 1)]
    if cut:
        rows.append(CUT_LINE.format(n=cut, most=CHANGES_MAX))
    rows += [UNCLEAR_LINE.format(what=TaskWords._unclear_text(u)) for u in unclear if TaskWords._unclear_text(u)]
    if more:
        rows.append(UNCLEAR_MORE.format(n=more))
    rows.append(CONFIRM_STOP if [c["verb"] for c in changes] == ["stop"] else CONFIRM_LINE)
    return "\n".join(rows)

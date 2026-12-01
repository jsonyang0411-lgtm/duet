"""「做事」：管理员在微信里说大白话改任务 (PRM_TASK_WORDS, default off; 2026-12-01; only while PRM_TASKS is shadow / on).

Why (the owner, 2026-11-28): when DeepSeek builds a sample order wrong, the admin is on a phone in front of the Windows
PC, and the fixed answers (「任务 T 3 a」, 「任务 T 1 编码」 …) need picture numbers and codes he does not have at hand:
「在微信里说话就能改：你引用任务或草稿通知，直接说「1、2、3 是同一款贝雷帽，白、咖啡、黑；漏了第 8 张米色」。DeepSeek 把这句话翻成
具体改动，先回你「我理解为……，回 1 确认」，你回 1 才改、重新准备。规矩和安全检查照旧在代码里。」  The confirming word is 「确认」, not
1: in this chat a bare 「1」 sends a draft (wechat_review), and quoting a 「任务 T」 line 「1」 picks candidate 1.

1. What starts it (``Tasks.quoted``, ``Tasks.admin_command``, ``WechatReview._on_quote``; ``takes``): in the admin's own
   chat, a message quoting a 「任务 T」 notice (any line of the stage that starts so, this feature's own included) or the
   「#N 草稿」 notice of an order a task prepared, whose words none of the existing forms takes: not a fixed answer (they
   are parsed first, as ever), not a draft answer (1 / 2 / 发 / 不发 / 执行 / 改 … / 对过图 …: ``WechatReview._on_quote``
   tries them all before this), not a cc line, an admin command (``is_command``) or the help, not a yes, a no, a lone
   number or emoji, no question about 执行; at least WORDS_MIN letters and something a correction is made of
   (``SIGNAL``: a number, a code, a colour, 款 / 顶 / 张 / 图 / 加 / 去掉 / 漏 / 换 / 快递 …); at most WORDS_CHARS.  Or the
   admin types 「任务 T <such words>」 himself (no quote needed: the line names its task).  Free words that quote nothing
   never start it (the bot would not know which task is meant), nor anything with the switch off.
2. The understanding: ONE worker job (WORDS_OP, chat WORDS_CHAT; like the spot and prepare jobs no ``party_id``: a worker
   older than this op fails it with 「任务里没有达人编号」, the admin hears that once and the feature rests PAUSE_SEC) with
   the sentence (masked: phones as the bot's 〈手机N〉, a street address cut to its province and city, her platform ids by
   their last characters) and what the task knows, no name, no phone, no address, no account (``_meta``): each picture
   by its number with its hats or its lettered candidates, the hats tied to no picture, the courier, the couriers this
   PC has, the platform.  The worker (tools/claude_relay/task_stage.py ``understand``) asks DeepSeek once to translate the
   sentence into operations of a fixed vocabulary and checks every one against real data before it leaves the worker.
3. The answer (``_on_result``), checked again here (``_checked``: a picture the task has, a code of the right shape, a
   letter that picture was offered, a code not added twice, a code removed that the order has, a courier we know), is
   told to the admin (``render``): 「任务 T 我理解为：」, one numbered line a change, 「没看懂：…」 for what it could not do,
   how to confirm.  Nothing changes.  The task moved while it was understood (another answer, a new preparation): it says
   so instead.
4. Confirming (``on_mine``): only a quote of THAT message with 「确认」 (or 「确认 1 3」: those lines) applies it, never an
   unquoted word, never a bare 1 (it says so: CONFIRM_NOT_ONE).  The changes stored, exactly those shown, go through
   ``Tasks._answer`` one by one, the verbs of the fixed answers (``VERBS``), so every guard, the settle time, ``gen``, the
   ``again`` mark and the refill behave as for typed answers.  Re-checked first under the Tasks lock (the order round 2
   set: Tasks lock → BossGroups lock): the task live and not being executed, its ``gen`` and what it showed (``snap``:
   its hats, its pictures' candidates, its waiting order and that order's previews) the same as when it was understood,
   at most TTL_SEC old; else it is out of date (EXPIRED) and nothing changes.  「不对」 / 「算了」 / 「2」 quoting it drop it.
5. Honest failure: the worker away (WAIT_SEC nobody took it, RUN_SEC running), too old, not set up, the model's error,
   nothing understood: one line saying so and the fixed answers that fit (``hint``), never silence, never a guess.

The log has ids, counts and verbs, never the admin's words or a code.
"""

from __future__ import annotations

import hashlib
import json
import logging
import re
import unicodedata
import uuid
from typing import Callable, Optional

from ..admin import HELP_COMMANDS
from ..relay.commands import prefix_pattern

logger = logging.getLogger(__name__)

SWITCH = "prm_task_words"
STATE = "task_words"                  # prm_meta: the jobs in flight, the understandings told, the pause
WORDS_OP = "task_words"               # the worker's op (worker.TASK_WORDS_OP, task_stage.WORDS_OP: a test keeps them)
WORDS_CHAT = "prm:task-words"         # its chat id: no WeChat chat, no creator, never a draft
CONFIRM = "确认"                      # the confirming word (``confirm_of``: alone, or with line numbers)
WORDS_MIN = 3                         # letters a correction has at least (punctuation, emoji and spaces left out)
WORDS_CHARS = 300                     # ... and characters at most (more: WORDS_LONG)
WAIT_SEC = 300                        # a job nobody took this long: cancelled, the admin told (the worker away or busy)
RUN_SEC = 180                         # ... one taken that has not answered this long: the same
TTL_SEC = 600                         # an understanding told is confirmed within this, else it is out of date
PAUSE_SEC = 600                       # a worker without the op (or not set up for 「做事」): no job this long, said at once
CHANGES_MAX = 12                      # changes one understanding holds at most (the worker's WORDS_MAX)
UNCLEAR_MAX = 6
KEPT_TOLD = 4                         # understandings told a task remembers (its newest is the live one)
SEEN_KEPT = 50
# Something a correction is made of (``takes``): a picture number, a code, a colour, the words of the fixed answers'
# things.  A reaction quoting a notice (「就按这个」「没毛病」「安排」) has none: it stays what it was before.
SIGNAL = re.compile(r"\d|A7|[白黑灰红粉蓝绿黄紫棕咖米杏驼橙橘青褐金银色]|卡其|款|顶|张|图|帽|加|去掉|不要|不寄|别寄|漏|少了|多了|换|改|"
                    r"快递|顺丰|中通|圆通|申通|韵达|极兔|京东|邮政|德邦|EMS|地址|电话|价|寄|删|同一|一样|重新|不办|候选",
                    re.I)
# The changes and the fixed answers' verbs they go through (``Tasks._answer``)
VERBS = ("code", "mark", "drop", "remove", "add", "courier", "again", "stop")
_HAT = re.compile(r"^A7\d{6,14}[A-Z](?:-[A-Z0-9]{1,10})?$")
_LETTER = re.compile(r"^[a-z]$")
_COURIERS = {"SF": "顺丰", "ZTO": "中通", "YTO": "圆通", "STO": "申通", "YUNDA": "韵达", "JTSD": "极兔", "JD": "京东",
             "EMS": "邮政", "DBL": "德邦"}
_TYPED = re.compile(r"^\s*任务\s*(\d{1,6})\s+(\S.*)$", re.S)
_CONFIRM = re.compile(r"^确认(?:\s*([0-9][0-9\s、,，]*))?$")
_ENDING = re.compile(r"[。！!～~]+$")
DROP_WORDS = ("不对", "不是", "算了", "取消", "不改", "不用", "不要", "2")
_NOT_LETTERS = re.compile(r"[\W_]+")
_EMOJI_TAG = re.compile(r"\[[^\[\]\s]{1,8}\]")

HELP_LINE = ("\n  （引用「任务 T」或那一单的草稿通知直接说怎么改：我先回「我理解为……」，引用那条回「确认」才改）")
ACK = "任务 {task} 这句我先理解一下，一会儿回你「我理解为……」：引用那条回「确认」才改"
HEAD = "{trial}任务 {task} 我理解为："
CONFIRM_LINE = "引用这条回「确认」就照这样改、重新准备｜不回就不改"
CONFIRM_STOP = "引用这条回「确认」就不办了｜不回就不改"
UNCLEAR_LINE = "没看懂：{what}"
NOTHING = "{trial}任务 {task} 这句我没看懂，什么都没改：{hint}"
CANNOT_ONLY = "{trial}任务 {task} 这句里没有我能在这里改的，什么都没改：{what}。{hint}"
FAILED = "{trial}任务 {task} 这句我没能理解（{why}），什么都没改：{hint}"
MOVED = "{trial}任务 {task} 在我理解这句的时候又有了变化（{why}），什么都没改：看最新的通知再说一次"
EXPIRED = "任务 {task} 那条「我理解为」已经过时了（{why}），什么都没改：要改请再说一次"
DONE = "好的，任务 {task} 照那条改了 {n} 处"
DONE_AGAIN = "（{what}）"
NOT_DONE = "没改成：{what}"
APPLIED = "任务 {task} 那条 {at} 已经照着改过了"
DROPPED = "好的，任务 {task} 那条不改了"
STALE_MINE = "任务 {task} 这条不是最新的「我理解为」：要改请引用最新那条回「确认」"
CONFIRM_NOT_ONE = "要照这条改请引用它回「确认」（回 1 不算）；不改就不用回"
CONFIRM_WHERE = "要照「我理解为」那条改，请引用那一条回「确认」"
NO_LINE = "任务 {task} 那条没有第 {no} 条，什么都没改：照全部改回「确认」，只改几条回「确认 1 3」这样"
WORDS_LONG = "任务 {task} 这段话太长了（{n} 字）：请分几句说，每句一两件事（每句最多 {most} 字）"
HINT = "可以照固定的回法回：{forms}"
WHY_OLD = "Windows 上的 worker 是旧版，还不会理解大白话"
WHY_WAIT = "Windows 上的 worker {minutes} 分钟没接这句（可能在忙别的，或者没在跑）"
WHY_RUN = "Windows 上的 worker {minutes} 分钟没理解完"
WHY_MOVED = "后来又有了新的回答或新的准备结果"
WHY_TTL = "过了 {minutes} 分钟"
WHY_ENDED = "这件事已经结束了"
WHY_MAKING = "寄样单已经批准在建了"
CHECK_WHY = "这一条没通过核对"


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
    """The confirmation a word is: ``()`` for 「确认」 (all lines), ``(1, 3)`` for 「确认 1 3」; None for anything else
    (a 「。」 or 「！」 after it is fine; 「确认吗」「确认？」「确认…」 are none)."""
    line = " ".join(unicodedata.normalize("NFKC", str(text or "")).split())
    if "\n" in str(text or "").strip():
        return None
    m = _CONFIRM.fullmatch(_ENDING.sub("", line).strip())
    if not m:
        return None
    return tuple(dict.fromkeys(int(n) for n in re.findall(r"\d{1,2}", m.group(1) or "")))


def drop_word(text) -> bool:
    return _ENDING.sub("", "".join(unicodedata.normalize("NFKC", str(text or "")).split())) in DROP_WORDS


class TaskWords:
    """The understandings of one ``Tasks`` (see the module's doc).  Its state is under the Tasks lock (``tasks._lock``);
    it tells the admin through ``Tasks._tell`` (BossGroups ``owe``: Tasks lock → BossGroups lock) and changes a task only
    through ``Tasks._answer``."""

    def __init__(self, tasks, config, clock: Callable[[], float]):
        self._tasks = tasks
        self._clock = clock
        self.on = bool(tasks.on) and switch_on(config)
        self._cc = prefix_pattern(str(getattr(config, "claude_relay_prefix", "cc") or "cc"))
        self._state: Optional[dict] = None
        store = tasks._service.store
        if store.meta_value(STATE) and not self.on:
            store.set_meta_value(STATE, "")             # (switched off: what an earlier run kept goes)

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
        """A message quoting one of the understandings this feature told (None for any other quote): 「确认」 / 「确认 1 3」
        applies it, 「不对」 / 「算了」 / 「2」… drops it, a bare 「1」 says how (CONFIRM_NOT_ONE); anything else goes on
        (a fixed answer, more words)."""
        if not self.on:
            return None
        q = flat(quote)
        if not q:
            return None
        with self._tasks._lock:
            told = self._load()["told"].get(str(int(task_id))) or []
            hits = [t for t in told if isinstance(t, dict) and t.get("flat")
                    and (t["flat"].startswith(q) or q.startswith(t["flat"]))]
        if not hits:
            return None
        confirm = confirm_of(content)
        one = "".join(unicodedata.normalize("NFKC", str(content or "")).split()).rstrip("。！!～~") == "1"
        if confirm is None and not drop_word(content) and not one:
            return None
        old = self._tasks._too_old(msg, task_id)
        if old:
            return old
        if one:
            return CONFIRM_NOT_ONE
        exact = [t for t in hits if t["flat"] == q]
        mine = exact[-1] if exact else hits[-1] if len({t["id"] for t in hits}) == 1 else None
        if mine is None:
            return STALE_MINE.format(task=task_id)
        if confirm is None:
            return self._drop(task_id, mine)
        return self.confirm(task_id, mine["id"], confirm)

    def on_notice(self, task_id: int, content: str, msg: Optional[dict], is_command=None) -> Optional[str]:
        """A message quoting a 「任务 T」 notice (not one of ours) whose words no fixed answer took: 「确认」 says which
        message to quote (CONFIRM_WHERE); a correction (``takes``) is understood (``start``; 「任务 T' …」 typed whole
        names its own task); else None (QUOTED_HELP, as before)."""
        if not self.on:
            return None
        if confirm_of(content) is not None:
            return CONFIRM_WHERE
        named = typed(content)
        if named is not None:
            task_id, content = named
        if not self.takes(content, is_command):
            return None
        old = self._tasks._too_old(msg, task_id)
        return old or self.start(task_id, content, msg)

    def on_draft(self, packet: dict, text: str) -> Optional[str]:
        """``WechatReview._on_quote``: words quoting the 「#N 草稿」 notice of an order a task prepared that no draft answer
        took (every one was tried before): understood for its task (``start``); None for any other draft, any other
        words (the platform hint, as before).  The review checked the message's age already."""
        if not self.on or packet.get("tool") != "jst.sample_order":
            return None
        from .tasks import PACKET_KEY
        mine = (packet.get("meta") or {}).get(PACKET_KEY)
        if not isinstance(mine, dict) or mine.get("ask") or not isinstance(mine.get("id"), int):
            return None
        if not self.takes(text):
            return None
        return self.start(int(mine["id"]), text, None)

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
            said = tasks._quote(tasks._service._mask(task["party_id"], text, now), task, party, limit=WORDS_CHARS)
            meta = self._meta(task, said)
            _, job_id = tasks._service._relay.submit(WORDS_CHAT, WORDS_CHAT, f"理解任务 {task_id} 的话", kind="prm",
                                                     meta=meta, fresh=True, input_closed=True)
            state["jobs"][str(int(job_id))] = {
                "task": int(task_id), "deal": int(task["deal_id"]), "at": now, "gen": self._gen(task),
                "snap": self._snap(task), "pics": [p["no"] for p in meta["pictures"]],
                "marks": {str(p["no"]): p["choices"] for p in meta["pictures"] if p.get("choices")},
                "order": [h["code"] for p in meta["pictures"] for h in p["hats"]] + [h["code"] for h in meta["extra"]]}
            self._save()
        logger.info("PRM: 「做事」: job #%d understands the admin's words for task %d", job_id, int(task_id))
        return ACK.format(task=task_id)

    def _meta(self, task: dict, said: str) -> dict:
        """What the worker is told (no name, no phone, no address, no account): the words, each picture by its number
        (its hats, its candidates' letters, why it is not sure, whether the admin dropped it), the hats tied to no
        picture, the courier, the couriers this PC has, the platform, the styles' titles the task knows."""
        fields = task.get("fields") or {}
        answered = fields.get("answered") if isinstance(fields.get("answered"), dict) else {}
        items = [i for i in task.get("items") or [] if isinstance(i, dict) and i.get("code") and not i.get("missing")]
        unresolved = [u for u in fields.get("unresolved") or [] if isinstance(u, dict)]
        marks = fields.get("marks") if isinstance(fields.get("marks"), dict) else {}
        nos = set()
        for x in task.get("lines") or []:
            nos.update(p for p in x.get("pics") or [] if isinstance(p, int) and not isinstance(p, bool) and p > 0)
        for i in items + unresolved:
            if isinstance(i.get("no"), int) and not isinstance(i.get("no"), bool) and i["no"] > 0:
                nos.add(i["no"])
        dropped = {int(x) for x in answered.get("drop") or [] if isinstance(x, int) or str(x).isdigit()}

        def hat(i: dict) -> dict:
            return {"code": str(i["code"]).upper(), "colour": " ".join(str(i.get("colour_name") or "").split())[:10],
                    "style": str(i.get("style") or "")[:20]}

        # (a picture whose hat is the very one another picture's is: the worker's ``also``, sent once)
        same = {int(n): i for i in items for n in i.get("also") or [] if isinstance(n, int) and not isinstance(n, bool)}
        nos.update(same)
        pictures = []
        for no in sorted(nos)[:60]:
            u = next((x for x in unresolved if x.get("no") == no), {})
            choices = {str(m): str(s) for m, s in (marks.get(str(no)) or {}).items()} \
                if isinstance(marks.get(str(no)), dict) else {}
            twin = same.get(no) if not any(i.get("no") == no for i in items) else None
            pictures.append({"no": no, "hats": [hat(i) for i in items if i.get("no") == no],
                             **({"same": hat(twin)["code"], "style": hat(twin)["style"]} if twin else {}),
                             **({"choices": choices} if choices else {}),
                             **({"unsure": True, "why": " ".join(str(u.get("why") or "").split())[:40]} if u else {}),
                             **({"dropped": True} if no in dropped else {})})
        titles = {str(k): str(v)[:30] for k, v in (fields.get("titles") or {}).items()} \
            if isinstance(fields.get("titles"), dict) else {}
        for u in unresolved:
            for t in u.get("top") or []:
                if isinstance(t, dict) and t.get("style") and t.get("name"):
                    titles.setdefault(str(t["style"]), str(t["name"])[:30])
        account = task.get("account") or {}
        return {"op": WORDS_OP, "task": {"id": int(task["id"])}, "said": said, "pictures": pictures,
                "extra": [hat(i) for i in items if i.get("no") not in nos][:30],
                "removed": [str(c).upper() for c in answered.get("removed") or [] if isinstance(c, str)][:30],
                "courier": self._courier_now(task), "couriers": [str(c).upper() for c in fields.get("couriers") or []
                                                                 if isinstance(c, str)][:10],
                "platform": str(account.get("platform") or "") if account.get("platform") in ("XHS", "DY") else "",
                "titles": dict(list(titles.items())[:40]),
                **({"brand": self._tasks._brand} if self._tasks._brand else {})}

    def _courier_now(self, task: dict) -> str:
        """The courier of the order that waits, else the one the admin asked for, else ""."""
        from .tasks import ASK_KEY, PENDING
        packet = self._tasks._service.store.packet(int(task["packet_id"])) if task.get("packet_id") else None
        if packet is not None and packet["status"] == PENDING and not (packet.get("meta") or {}).get(ASK_KEY):
            got = str((((packet.get("platform") or {}).get("action") or {}).get("logistics")) or "").upper()
            if got:
                return got
        return str((((task.get("fields") or {}).get("answered") or {}).get("courier")) or "").upper()

    @staticmethod
    def _gen(task: dict) -> int:
        return int((task.get("fields") or {}).get("gen") or 0)

    def _snap(self, task: dict) -> str:
        """What an understanding is made against, as a fingerprint: the order's hats, the pictures' candidates and the
        letters offered, the waiting order (its number, status and how many previews: a new preparation refills it)."""
        fields = task.get("fields") or {}
        packet = self._tasks._service.store.packet(int(task["packet_id"])) if task.get("packet_id") else None
        blob = json.dumps({
            "i": [[i.get("code"), i.get("no"), bool(i.get("held")), bool(i.get("missing"))]
                  for i in task.get("items") or [] if isinstance(i, dict)],
            "u": [[u.get("no"), [[t.get("mark"), t.get("style")] for t in u.get("top") or [] if isinstance(t, dict)]]
                  for u in fields.get("unresolved") or [] if isinstance(u, dict)],
            "m": fields.get("marks") or {}, "p": task.get("packet_id"),
            "s": (packet or {}).get("status"), "n": int(((packet or {}).get("platform") or {}).get("previews") or 0)},
            sort_keys=True, ensure_ascii=False, default=str)
        return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]

    def _cancel(self, job_id: int, now: float) -> None:
        """A words job no longer wanted: cancelled (queued: at once, its words cut from the relay; running: asked to stop,
        its answer, if one comes, is no one's)."""
        relay = self._tasks._service._relay.store
        try:
            what = relay.cancel(int(job_id), now)
        except Exception:
            logger.exception("PRM: 「做事」: job #%s could not be cancelled", job_id)
            return
        if what == "cancelled":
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
        if task is None or task["state"] not in LIVE:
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
        changes, unclear = self._checked(answer, mine)
        tell = None
        with tasks._lock:
            task = store.task(task["id"])
            if task is None or task["state"] not in LIVE:
                return
            moved = self._moved(task, mine, now, ttl=False)
            if moved:
                tell = MOVED.format(trial=tasks._trial(), task=task["id"], why=moved)
            elif not changes:
                hint = self.hint(task)
                what = "；".join(self._unclear_text(u) for u in unclear[:3])
                tell = (CANNOT_ONLY.format(trial=tasks._trial(), task=task["id"], what=what, hint=hint) if what
                        else NOTHING.format(trial=tasks._trial(), task=task["id"], hint=hint))
            else:
                text = render(task["id"], changes, unclear, tasks._trial())
                state = self._load()
                kept = [t for t in state["told"].get(str(task["id"])) or [] if isinstance(t, dict)]
                for t in kept:
                    if not t.get("used"):
                        t["stale"] = True
                entry = {"id": uuid.uuid4().hex[:8], "at": now, "gen": mine["gen"], "snap": mine["snap"],
                         "deal": int(mine.get("deal") or 0), "flat": flat(text)[:2000], "changes": changes}
                state["told"][str(task["id"])] = [*kept, entry][-KEPT_TOLD:]
                self._save()
                tell = text
            tasks._tell(f"task:{task['id']}:words:{int(job['id'])}", tell)
        logger.info("PRM: 「做事」: task %d: the admin's words understood as %d change(s), %d not (%s)", task["id"],
                    len(changes), len(unclear), ",".join(c["verb"] for c in changes) or "nothing")

    def _fail(self, task: dict, why: str) -> None:
        """One honest line: the words were not understood, nothing changed, the fixed answers that fit."""
        tasks = self._tasks
        tasks._tell(f"task:{task['id']}:words-failed:{uuid.uuid4().hex[:8]}",
                    FAILED.format(trial=tasks._trial(), task=task["id"], why=why or "没说原因", hint=self.hint(task)))
        logger.warning("PRM: 「做事」: task %d: the admin's words were not understood (%s)", task["id"], why)

    def _moved(self, task: dict, mine: dict, now: float, ttl: bool = True) -> str:
        """Why an understanding no longer fits the task ("" when it does): over, being made, older than TTL_SEC, its
        ``gen`` or what it showed (``snap``) moved."""
        from .tasks import LIVE, APPROVED, EXECUTING, SENDING, SENT
        if task is None or task["state"] not in LIVE:
            return WHY_ENDED
        packet = self._tasks._service.store.packet(int(task["packet_id"])) if task.get("packet_id") else None
        if task["state"] == "executing" or (packet is not None and packet["status"] in (APPROVED, EXECUTING, SENDING,
                                                                                       SENT)):
            return WHY_MAKING
        if ttl and now - float(mine.get("at") or 0) > TTL_SEC:
            return WHY_TTL.format(minutes=TTL_SEC // 60)
        if self._gen(task) != int(mine.get("gen") or 0) or self._snap(task) != mine.get("snap"):
            return WHY_MOVED
        return ""

    def _checked(self, answer: dict, mine: dict) -> tuple:
        """The worker's changes checked again against what the bot sent it (``mine``): a picture the task has, codes of
        a hat's shape, a letter that picture was offered, a code added that the order does not have yet, a code removed
        that it has, a courier the stage knows; each change once, a picture once (the last one), 「不办」 only alone,
        「重新准备」 last, CHANGES_MAX at most.  ``(changes, unclear)``: what fails is unclear (CHECK_WHY)."""
        pics = {int(n) for n in mine.get("pics") or [] if isinstance(n, int)}
        marks = mine.get("marks") if isinstance(mine.get("marks"), dict) else {}
        order = {str(c).upper() for c in mine.get("order") or []}
        changes, unclear, seen_pics, added = [], [], {}, set()
        for c in answer.get("changes") or []:
            if not isinstance(c, dict) or c.get("verb") not in VERBS:
                continue
            verb = c["verb"]
            no = c.get("no") if isinstance(c.get("no"), int) and not isinstance(c.get("no"), bool) else None
            hats = [h for h in c.get("codes") or [] if isinstance(h, dict)]
            codes = [str(h.get("code") or "").strip().upper() for h in hats]
            out = {"verb": verb}
            ok = True
            if verb in ("code", "mark", "drop"):
                ok = no in pics
                out["no"] = no
            if verb in ("code", "add", "remove"):
                ok = ok and bool(codes) and len(codes) <= 20 and all(_HAT.match(x) for x in codes) and \
                    len(set(codes)) == len(codes)
                out["codes"] = [{"code": x, "colour": " ".join(str(h.get("colour") or "").split())[:10]}
                                for x, h in zip(codes, hats)]
            if verb == "add":
                ok = ok and not (set(codes) & (order | added))
                added.update(codes)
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
            if not ok:
                logger.warning("PRM: 「做事」: a change the worker understood failed the bot's check (%s)", verb)
                unclear.append({"said": "", "why": CHECK_WHY})
                continue
            if verb in ("code", "mark", "drop"):
                if no in seen_pics:
                    changes[seen_pics[no]] = None     # (one picture once: the last of what was said wins)
                seen_pics[no] = len(changes)
            changes.append(out)
        changes = [c for c in changes if c is not None]
        if any(c["verb"] == "stop" for c in changes) and len(changes) > 1:
            changes = [c for c in changes if c["verb"] != "stop"]
            unclear.append({"said": "", "why": "「不办」和别的改动一起说了：要不办请单独回「任务 T 不办」"})
        again = [c for c in changes if c["verb"] == "again"][:1]
        changes = [c for c in changes if c["verb"] != "again"] + again
        if len(changes) > CHANGES_MAX:
            unclear.append({"said": "", "why": f"一次最多改 {CHANGES_MAX} 处，后面的请再说一次"})
            changes = changes[:CHANGES_MAX]
        for u in answer.get("unclear") or []:
            if isinstance(u, dict) and (str(u.get("said") or "").strip() or str(u.get("why") or "").strip()):
                unclear.append({"said": " ".join(str(u.get("said") or "").split())[:30],
                                "why": " ".join(str(u.get("why") or "").split())[:60]})
        return changes, unclear[:UNCLEAR_MAX]

    @staticmethod
    def _unclear_text(u: dict) -> str:
        said, why = str(u.get("said") or ""), str(u.get("why") or "")
        return (f"「{said}」" if said else "") + (f"（{why}）" if said and why else why)

    # ── confirming ────────────────────────────────────────────────────────

    def confirm(self, task_id: int, uid: str, lines: tuple = ()) -> str:
        """「确认」 quoting understanding ``uid`` of the task (``lines``: only those): re-checked under the Tasks lock
        (``_moved``), then its changes, exactly those shown, go through ``Tasks._answer`` in order, the lock held across
        them (one answer at a time; 「不办」 alone, after the lock: it drops the draft through the service).  The reply
        says how many it changed and what did not take."""
        tasks, store, now = self._tasks, self._tasks._service.store, self._clock()
        stop = False
        replies: list = []
        with tasks._lock:
            state = self._load()
            told = state["told"].get(str(int(task_id))) or []
            entry = next((t for t in told if isinstance(t, dict) and t.get("id") == uid), None)
            if entry is None:
                return EXPIRED.format(task=task_id, why=WHY_MOVED)
            if entry.get("used"):
                return APPLIED.format(task=task_id, at=_hm(entry.get("used")))
            if entry.get("stale"):
                return STALE_MINE.format(task=task_id)
            changes = [c for c in entry.get("changes") or [] if isinstance(c, dict)]
            wrong = [n for n in lines if not 1 <= n <= len(changes)]
            if wrong:
                return NO_LINE.format(task=task_id, no="、".join(str(n) for n in wrong))
            chosen = [changes[n - 1] for n in lines] if lines else changes
            task = store.task(int(task_id))
            why = self._moved(task, entry, now)
            if why:
                entry["stale"] = True
                self._save()
                return EXPIRED.format(task=task_id, why=why)
            entry["used"] = now
            self._save()
            if [c["verb"] for c in chosen] == ["stop"]:
                stop = True
            else:
                for c in [c for c in chosen if c["verb"] != "again"] + [c for c in chosen if c["verb"] == "again"]:
                    if c["verb"] == "stop":
                        continue
                    verb, args = _fixed(c)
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
        with self._tasks._lock:
            for t in self._load()["told"].get(str(int(task_id))) or []:
                if isinstance(t, dict) and t.get("id") == mine.get("id") and not t.get("used"):
                    t["stale"] = True
            self._save()
        return DROPPED.format(task=task_id)

    # ── the sweep (Tasks.sweep) ───────────────────────────────────────────

    def sweep(self, now: float) -> None:
        """Jobs nobody took in WAIT_SEC, or taken and not answered in RUN_SEC: cancelled, the admin told once (FAILED);
        understandings older than a day forgotten.  Never raises."""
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
                    kept = [t for t in told if isinstance(t, dict) and now - float(t.get("at") or 0) < 86400]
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


def _hm(at) -> str:
    from .tasks import hm
    return hm(at)[6:] or "--"


def _fixed(change: dict) -> tuple:
    """``(verb, args)`` of ``Tasks._answer`` for a change: the fixed answers' own."""
    verb = change["verb"]
    codes = tuple(h["code"] for h in change.get("codes") or [])
    if verb == "code":
        return "code", (str(change["no"]), *codes)
    if verb == "mark":
        return "mark", ((str(change["no"]), change["mark"]),)
    if verb == "drop":
        return "drop", (str(change["no"]),)
    if verb in ("add", "remove"):
        return verb, codes
    if verb == "courier":
        return "courier", (change["courier"],)
    return "word", ("好了",) if verb == "again" else ("不办",)


def change_line(change: dict, shown: Optional[set] = None) -> str:
    """One numbered line of an understanding, in plain words with the codes (a style's short title once, where the
    style is new: ``title``; where an added hat comes from: ``note``)."""
    shown = set() if shown is None else shown
    verb = change["verb"]
    hats = "、".join(f"{h['code']} {h.get('colour') or ''}".strip() for h in change.get("codes") or [])
    title = str(change.get("title") or "")
    extra = ""
    if change.get("note"):
        extra = f"（{change['note']}）"
    elif title and title not in shown:
        extra = f"（{title}）"
    if title:
        shown.add(title)
    if verb == "code":
        return f"第 {change['no']} 张图：{hats}{extra}"
    if verb == "mark":
        return (f"第 {change['no']} 张图：候选 {change['mark']}，{change.get('style') or ''}"
                + (f"「{title}」" if title else "") + "（颜色照规矩定）")
    if verb == "add":
        return f"加：{hats}{extra}"
    if verb == "remove":
        return f"去掉：{hats}"
    if verb == "drop":
        return f"第 {change['no']} 张图的都不寄"
    if verb == "courier":
        return f"快递改成{_COURIERS.get(change.get('courier'), change.get('courier'))}"
    if verb == "again":
        return "重新准备一次（再认一次图）"
    return "这件事不办了（草稿不发，任务结束）"


def render(task_id: int, changes: list, unclear: list, trial: str = "") -> str:
    """The understanding as the admin's chat shows it: its head, one numbered line a change, 「没看懂：…」 for each thing
    it could not do, how to confirm."""
    shown: set = set()
    rows = [HEAD.format(trial=trial, task=task_id)]
    rows += [f"{n}. {change_line(c, shown)}" for n, c in enumerate(changes, 1)]
    rows += [UNCLEAR_LINE.format(what=TaskWords._unclear_text(u)) for u in unclear if TaskWords._unclear_text(u)]
    rows.append(CONFIRM_STOP if [c["verb"] for c in changes] == ["stop"] else CONFIRM_LINE)
    return "\n".join(rows)

"""「做事」这一段, the worker's side (the bot's PRM_TASKS, src/prm/tasks.py; 2026-11-26).

Why: four weeks of production held 156 drafts and not one platform action; after the bot's 「好的稍等~」 nothing did the
work, a person made all 56 real orders by hand.  The owner decided: a "do the work" stage whose STEPS are fixed in code,
with DeepSeek used only for narrow one-shot judgements (design: ~/.claude-relay/platform/task-stage/design.md; the
measured replay behind every rule here: replay.md).  This module holds those judgements and the steps of a sample order;
worker.py runs its two job ops (``SPOT_OP``, ``PREPARE_OP``) and hands it the platform module, draft_context and the
platform CLI calls, so it imports nothing of the code base itself (and runs on the Mac's system Python 3.9).

Every request is ``draft_context._ask``'s kind (DeepSeek chat/completions, the configured small model, temperature 0,
thinking disabled, no proxy, the key only in the Authorization header) and asks ONE closed question for one line of JSON.
An answer that cannot be read, a timeout or an HTTP error is a failed judgement, never a guessed one: the spot sees
nothing, the extraction is asked once more and then counts as nothing found (the gaps say what is missing).

What the replay measured and the code does instead of trusting the model:
- bare account numbers (DeepSeek missed 3/3): ``typed_accounts`` (a line of hers that is only an account-like token, or
  「小红书号 / 抖音号 / UID：…」), the model's accounts only for a profile link;
- the colour of a one-colour picture (2/2 wrong): the hat index's colour; the model only says whether a picture is a grid
  of several colours (``picture_colours``, used only when both answers say grid with two colours or more);
- picture comparison prefers the first candidate: the worker's own ``draft_context.pick_picture`` (its prompt word for
  word, two shuffled orders), candidates only the hats the shop sells, accepted only when both answers name the same hat,
  and such a hat is still held for a person's 「对过图」 (the existing photo gate, never changed here);
- a receiver: each of name, phone and address must be a piece of the lines (white space and punctuation aside), else that
  piece counts as missing (measured: 21/21 verbatim, 0 invented; this makes an invention impossible to use).

2026-11-28 (the PC, a burst of 8 pictures, 7 of them screenshots of our own 小红书 item pages; picture 8, the beige one of
picture 7's style, was in neither the notice nor the order): ``prepare`` left out, without a word, every picture whose
style an earlier picture had put in, and every picture the index could not match.  Now every picture of hers is a hat of
the order or a line of the notice: two pictures of one style in two colours are two hats, the very same hat twice is
sent once (a note says so), a picture the index could not match, the worker could not fetch, or the bot could not fit in
the job (``meta.left_out``) is a 「认不准」 of its own that says why, and a picture's number is its place among the job's
pictures (``picture_places``, ``place_photos``).  A screenshot of a shop page is read from the words the bot read off it
(its PRM_PICTURE_TEXT 「（图里的字：…）」: no request of ours): its ¥ prices and the SKU chip's colour next to a size
(「均码 白色」: ``shop_page``, ``chip_colour``).  They settle a picture the index is not sure of (``text_pick``: no model
pick, not 「认不准」, held for 「对过图」 as any such hat) only when exactly one of its candidates the shop sells has the
chip's colour and sells at one of the page's prices, and no other one with that colour sells at a price the page's could
be a sale of (SALE_FLOOR); the chip's colour wins over the photo's (``colours_for``).  A colour or a style the extraction
found only in such words, never in what was typed, is none she named (``only_read``).

2026-12-01 (the review of the above): the pictures' numbers are the bot's (``meta.pictures``: each numbered once, when
the task first had it, kept for its life; a picture fetched later moves no other's), a picture not on that PC or a GIF is
a 「认不准」 of its own by its number (``absent_pictures``, ``place_photos``); a price is an item's own (``shop_page``:
never 实付 / 到手 / 券后), a guess from it is said as one (TEXT_GUESS) and never made on a stale catalogue
(``Catalog.stale``, STALE_HOURS); a model pick is overruled only by another candidate's very price (``price_backed``);
pictures are compared within the worker's budget (``prepare``'s ``time_left``: NO_TIME_WHY); lines of theirs the bot had
to leave out (``meta.cut``) hold every hat and say so (``caution``); what was typed counts ours too.
"""

from __future__ import annotations

import json
import random
import re
import socket
import time
import unicodedata
import urllib.error
import urllib.request
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Callable, Optional

SPOT_OP = "task_spot"
PREPARE_OP = "task_prepare"
KINDS = ("sample_order", "koulin", "live_price", "commission_link", "form", "price_check", "return_order", "other_work")
WHO = {"her": "她", "her_side": "她那边", "boss": "老板", "us": "我们"}
ASK_URL: Optional[str] = None       # tests only (a fake server): the whole URL in place of https://<host>/chat/completions
ASK_TIMEOUT_SEC = 30.0
ANSWER_MAX = 1 << 20
SPOT_TOKENS, EXTRACT_TOKENS, SMALL_TOKENS = 600, 1200, 120
SPOT_LINES = 40                     # lines of one spot request at most (the bot sends ≤ 12 of context + the new ones)
PREPARE_LINES = 400                 # (the bot's TASK_LINES: it keeps a task's lines by their words, 2026-12-01)
LINE_CHARS = 600
NAMES_SEARCHED = 3                  # names looked up in 聚水潭 by one preparation at most (each on its platforms)
DEFAULT_COURIER = "ZTO"             # the hand-made orders' courier (the owner: 中通 unless she names another)
COURIERS = {"顺丰": "SF", "中通": "ZTO", "圆通": "YTO", "申通": "STO", "韵达": "YUNDA", "极兔": "JTSD", "京东": "JD",
            "邮政": "EMS", "EMS": "EMS", "德邦": "DBL"}
REPLY_READY = "谢谢老师～已经给老师安排上啦，审核后尽快安排寄出，寄出后第一时间把物流单号发您～"   # kb 1.3 第 3 条、场景 C3
ASK_RECEIVER_ALL = "好的老师～麻烦发一下收件人、手机和地址哈～"
ASK_DISTRICT = "老师，地址是哪个区呀？"
ASK_COLOUR = "老师，{name}要哪个颜色呀？有{colours}～"
PICTURE_WORDS = ("图片色", "图片上的颜色", "图上的颜色", "同图", "图片同款色", "照片色", "图里的颜色", "图片颜色")
RECEIVER_KEYS = ("name", "phone", "province", "city", "district", "address")
# The bot's notes in a line (src/prm/picture_text.py HER_NOTE / RECORD_NOTE_HEAD; a test keeps them in step): the words it
# read off her picture, 「[图片]（图里的字：…）」 at the end of the picture's line, and a 聊天记录's pictures' notes after the
# record's line.  Neither is her typing (``typed_text``).
PICTURE_NOTE = "（图里的字："
RECORD_NOTE_HEAD = "（聊天记录里第 "
IMAGE_SUFFIXES = (".jpg", ".jpeg", ".png", ".webp", ".bmp")     # (draft_context.IMAGE_SUFFIXES: what the index matches)
# A picture of hers (the bot's tasks.PICTURE_SUFFIXES): a GIF too, which the index cannot read (2026-12-01: it had no
# number and no question; now it is one 「读不了」)
PICTURE_SUFFIXES = IMAGE_SUFFIXES + (".gif",)
# A picture that could not be matched keeps its number and is asked about (2026-11-28): its line of the notice says why
UNMATCHED_WHY = "图库没对成（{why}）"
NOT_MATCHED = "没对图"               # (a picture of the job without an entry of the index's: ``place_photos``)
NOT_FETCHED_WHY = "worker 没把这张图下载下来（下一次准备再试）"
LEFT_OUT_WHY = "这次没带上（一次最多认 {n} 张图）"
LEFT_OUT_MAX = 20                   # pictures the bot left out asked about one by one, at most (the last says the rest)
# A picture the bot numbered that is not on this PC (2026-12-01: it was a note the on-mode notices never showed), one the
# index cannot read (a GIF), one there was no time to compare (the worker's budget; 「认不准」 with its candidates)
LOST_WHY = "没到这台电脑上：在电脑微信里点开它（聊天记录里的要点开那份记录），再回「任务 {task} 好了」"
# ... one the bot opened in the WeChat window itself before the preparation and whose file still did not come (the bot's
# ``tried``, PRM_OPEN_PICTURES on, 2026-12-04)
LOST_TRIED_WHY = "没到这台电脑上，机器人在微信窗口里点开过也没下载下来：请在电脑微信里点开它，再回「任务 {task} 好了」"
UNREADABLE_WHY = "这种图（{suffix}）读不了"
NO_TIME = "没来得及比"
NO_TIME_WHY = "认不准（没来得及比）"
PICK_LEFT_SEC = 30.0                # less time left than this: a picture is not compared (``prepare``'s ``time_left``)
# Lines of theirs the bot had to leave out of the preparation (its ``meta.cut``, 2026-12-01): its hats are held and the
# draft says so (``caution``: the 要注意 of the draft the bot makes of it)
CUT_CAUTION = "她那边说的话太多，最早的 {n} 句没交给这次准备：每一顶都要你看一眼，对一下聊天再执行"
# A screenshot's price is no proof against a candidate whose listing sells higher by no more than a sale takes off (9折
# 直播价, the boss's 8.5折 at most, a 双11 0.9 × 0.9): such a page price may be that one's on sale (``text_pick``)
SALE_FLOOR = Decimal("0.8")
# A catalogue part synced longer ago than this (or whose last sync failed, or not known when) settles nothing by its prices
# (draft_context.STALE_HOURS, the screenshot cells' rule: a test keeps them in step)
STALE_HOURS = 48
# How a hat a screenshot's words chose is said (2026-12-01): a guess the admin must look at, never a certainty
TEXT_GUESS = "按截图上的价格和颜色猜的"
# 2026-12-01 (r2): the admin answers an unsure picture with a candidate's letter (「任务 T 3 a」).  Each candidate of each
# unsure picture has a letter (``mark_candidates``; the bot's ``meta.marks`` keeps every letter a picture was ever
# offered, so a letter never names another style later); the sheet says them as the notice does.  A picked candidate
# fixes the STYLE only (``answered.styles``; review of b737566 #5): its hat is ``PICK_HOW``, its colours by the rules of
# any hat (``colours_for``) and held exactly as a photo-sure match's are: the colour her picture shows of that style (the
# index's best colour of it for her picture) goes, any other (one she named, 齐色's others, a chip's) is held for
# 「对过图」.  The ones that go are this order's only (``picked_codes``: let go by this job's gate, kept on the draft by
# the bot; never a confirmation of the deal's)
PICK_HOW = "你挑的款"
MARKS = "abcdefghijklmnopqrstuvwxyz"

# ── the prompts (proto/steps.py, the ones the replay measured; the brand is the configured one or none) ───────────

SPOT_HEAD = ("你在帮{brand}商务团队看微信。下面是和一位达人的聊天（私聊或群里）。「她」是达人本人，「她那边」是她的助理、商务或机构的人，"
             "「老板」是我们老板，「我们」是我们的运营号。标着【新】的是刚来的几句，前面的只是背景。")
# 2026-11-28 (the PC: her side sent a long order number and 「能帮忙加急发货不」 about goods they had bought, the boss
# answered that the warehouse was shipping it by air; the spot opened a sample order and the admin had to answer 不办): the
# one line this prompt has more than the measured one (proto/steps.py's SPOT_PROMPT; the test compares them with this
# line taken out), right before its 「寒暄、道谢…」 line.  The bot's code-side guard (src/prm/tasks.py ``order_question``)
# catches the plainest of these besides.
SPOT_ORDER_LINE = ("问已经下好的单（她们买的货、建好的寄样单）发没发货、物流到哪了、能不能加急、改快递：都不是 sample_order"
                   "（没有要新寄的样品、款式或颜色）；要我们去催仓库、改快递的写 other_work。\n")
SPOT_BODY = """

只判断一件事：【新】这几句里，有没有人要我们去后台办一件具体的事。可选的事（kind）：
- sample_order：要寄样、补寄、换款寄、借样，或者老板说「建寄样单」「给她寄」「按图建单」
- koulin：要小红书口令（邀请码）、续口令、说口令搜不到
- live_price：说直播价没了、要设直播价或券
- commission_link：要开专属佣金、做专属链接（常带 UID、前缀）
- form：要我们填表、填提报表、做手卡、填腾讯文档、逐条确认直播机制
- price_check：问某款价格或库存有没有变、要锁库存
- return_order：发来寄回样品的运单号、要退样地址
- other_work：别的要我们去后台办的事（在 asked 里写清楚）
""" + SPOT_ORDER_LINE + """寒暄、道谢、只回「好的」、只是在问一个回一句话就够的问题、在跟老板或她自己那边说话：都不算，返回空列表。同一件事只写一次。

只输出一行 JSON，不要别的文字：
{"tasks": [{"kind": "sample_order", "who": "她", "asked": "不超过20字：要我们办什么", "quote": "【新】里最能说明的原话，不超过15字"}]}

聊天：
"""

EXTRACT_PROMPT = """下面是一件「给达人寄样」的事从开始到现在的微信聊天（「她」是达人本人，「她那边」是她的助理或机构的人，「老板」是我们老板，「我们」是我们的运营号）。只从这些话里摘出建寄样单要用的字段，不要猜、不要补，没说的留空。

- receiver：收件信息。name 收件人，phone 电话（原样照抄，可能是〈手机1〉这样的占位符），province 省（直辖市写「上海市」这样），city 市，district 区县（东莞、中山这类不设区县的市写镇或街道），address 详细地址（街道、门牌、楼号，不含省市区），line 摘自哪一句（原话前 15 个字）。给了几次以最后一次为准。没有收件信息就写 null。
- same_address：她说「还是原来的地址」「按之前的地址寄」这类时为 true，否则 false。
- colours：她点名要的颜色，照原话（如「白色」「棕色」），每个颜色一项 {"colour": "...", "of": "说的是哪一款（原话里的款名、第几张图、货盘序号；不清楚就空字符串）"}。
- all_colours：说「齐色」「全色」「每个颜色都要」时为 true，否则 false。
- picks_text：文字里点名要的款（货盘序号如「02」「3号」、款名、商品编码），每个一项 {"ref": "原话", "colour": "这一款点名的颜色，没有就空"}。只靠图片说的不算。
- exclude：明说不要的款，照原话，没有就空列表。
- accounts：对话里出现的她的平台账号，每个一项 {"platform": "xhs|dy|unknown", "kind": "account|uid|profile_link", "value": "原样照抄"}。昵称、微信名、电话不算账号。
- offline：{"loan": 借样（明星造型、剧组、活动要用、用完归还）时 true，"boss_offline": 老板明说建线下单时 true，"no_account": 明说没有抖音或小红书带货账号时 true，"return_date": 归还日期的原话，没有就空}
- courier：指定的快递（如「顺丰」），没说就空字符串。
- count：说了一共寄几件就写数字，没说写 null。

只输出一个 JSON 对象，键就是上面这些，不要别的文字。

聊天：
"""

TITLE_PROMPT = """帽子店的寄样单。聊天里说要的款是「{phrase}」。下面是店里标题最接近的几款：
{options}
说的是哪一款？只有一款明显对得上才选它；对不上、或者两款都可能，pick 填 0。只输出一行 JSON：{{"pick": 0, "sure": false}}"""

COLOUR_PROMPT = """帽子店的寄样单。达人说要「{word}」这个颜色。下面是这一款在店里的全部颜色名：{options}。
她说的是其中哪一个？只能从这些名字里选一个原样写出；对不上任何一个、或者有两个都可能，pick 写空字符串。
只输出一行 JSON：{{"pick": "颜色名", "sure": true}}"""

PICTURE_COLOURS_PROMPT = """图里是我们店的一款帽子（{name}）。这款在店里的颜色有：{options}。
图里出现了这一款的哪几个颜色？只从上面的名字里选，原样写出；图里同一款摆了几个颜色（拼图、色卡）就都写上，只有一顶就写一个。grid：图里是不是同一款的几个颜色放在一起（拼图、色卡）。
只输出一行 JSON：{{"colours": ["颜色名"], "grid": false}}"""


def spot_prompt(brand: str = "") -> str:
    """The spotting prompt (SPOT_PROMPT of proto/steps.py, measured): its first sentence names the configured brand (the
    bot's PRM_FRIEND_ADD_BRAND), or a hat brand without a name; the rest word for word, one line more (SPOT_ORDER_LINE,
    2026-11-28: a question about an order placed already is no sample order)."""
    brand = " ".join(str(brand or "").split())[:20]
    return SPOT_HEAD.format(brand=f"帽子品牌 {brand} 的" if brand else "一个帽子品牌的") + SPOT_BODY


# ── one request ────────────────────────────────────────────────────────────────────────────────────────────────

def ask(asker: dict, content, max_tokens: int, timeout: float = ASK_TIMEOUT_SEC) -> tuple:
    """One request (``draft_context._ask``'s kind): ``(text, "")`` or ``(None, why)`` (an HTTP status, a timeout, no
    connection, an answer without a message).  ``why`` never holds the key or the URL; no proxy."""
    body = json.dumps({"model": asker["model"], "messages": [{"role": "user", "content": content}], "temperature": 0,
                       "max_tokens": int(max_tokens), "thinking": {"type": "disabled"}}, ensure_ascii=False)
    url = ASK_URL or f"https://{asker['host']}/chat/completions"
    request = urllib.request.Request(url, data=body.encode("utf-8"), method="POST", headers={
        "Authorization": "Bearer " + asker["key"], "Content-Type": "application/json"})
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=max(1.0, float(timeout))) as answer:
            raw = answer.read(ANSWER_MAX + 1)
    except urllib.error.HTTPError as e:
        e.close()
        return None, f"HTTP {e.code}"
    except urllib.error.URLError as e:
        return None, "超时" if isinstance(e.reason, (socket.timeout, TimeoutError)) else (
            f"连不上（{type(e.reason).__name__}）")
    except (socket.timeout, TimeoutError):
        return None, "超时"
    except Exception as e:                           # (a dropped connection, a broken answer: http.client's)
        return None, f"出错（{type(e).__name__}）"
    try:
        data = json.loads(raw.decode("utf-8")) if len(raw) <= ANSWER_MAX else None
        text = data["choices"][0]["message"]["content"]
    except (ValueError, TypeError, KeyError, IndexError, AttributeError):
        return None, "答复读不懂"
    return (text, "") if isinstance(text, str) else (None, "答复读不懂")


def parse_json(text) -> Optional[dict]:
    """The first ``{...}`` object of an answer (a code fence allowed), or None."""
    if not isinstance(text, str) or not text.strip():
        return None
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip())
    for candidate in (t, (re.search(r"\{.*\}", t, re.S) or [None])[0] if re.search(r"\{.*\}", t, re.S) else None):
        if not candidate:
            continue
        try:
            value = json.loads(candidate)
        except ValueError:
            continue
        if isinstance(value, dict):
            return value
    return None


def judged(asker: dict, content, check: Callable, max_tokens: int, timeout: float = ASK_TIMEOUT_SEC) -> tuple:
    """One request read by ``check`` (the parsed object -> a value, or None when it does not fit): ``(value, "")`` or
    ``(None, why)``."""
    text, why = ask(asker, content, max_tokens, timeout)
    if text is None:
        return None, why
    obj = parse_json(text)
    value = check(obj) if obj is not None else None
    return (value, "") if value is not None else (None, "答复读不懂")


# ── the lines ─────────────────────────────────────────────────────────────────────────────────────────────────

def _hm(at) -> str:
    try:
        return time.strftime("%m-%d %H:%M", time.localtime(float(at)))
    except (TypeError, ValueError, OverflowError, OSError):
        return "--"


def clean_lines(value, limit: int) -> list:
    """The bot's lines as this module uses them: ``[{"at", "who", "text", "new"}]`` (``who`` one of WHO, the text one
    line, LINE_CHARS at most), the newest ``limit``; anything else left out."""
    out = []
    for line in value if isinstance(value, list) else []:
        if not isinstance(line, dict) or line.get("who") not in WHO:
            continue
        text = " ".join(str(line.get("text") or "").split())[:LINE_CHARS]
        if not text:
            continue
        try:
            at = float(line.get("at") or 0)
        except (TypeError, ValueError):
            at = 0.0
        out.append({"at": at, "who": line["who"], "text": text, "new": line.get("new") is True})
    return out[-limit:]


def render(lines: list, mark_new: bool = True) -> str:
    """The chat as the prompts show it: 「【新】[MM-DD HH:MM] 她：…」 (the phones are the bot's 〈手机N〉 already)."""
    return "\n".join(f"{'【新】' if mark_new and line['new'] else ''}[{_hm(line['at'])}] {WHO[line['who']]}：{line['text']}"
                     for line in lines)


# ── 2.3 认事 (spot) ───────────────────────────────────────────────────────────────────────────────────────────

def check_spot(obj) -> Optional[dict]:
    if not isinstance(obj, dict) or not isinstance(obj.get("tasks"), list):
        return None
    tasks, seen = [], set()
    for t in obj["tasks"]:
        if not isinstance(t, dict) or t.get("kind") not in KINDS or t["kind"] in seen:
            continue
        seen.add(t["kind"])
        tasks.append({"kind": t["kind"], "who": " ".join(str(t.get("who") or "").split())[:6],
                      "asked": " ".join(str(t.get("asked") or "").split())[:40],
                      "quote": " ".join(str(t.get("quote") or "").split())[:30]})
    return {"tasks": tasks}


def spot(asker: dict, lines, brand: str = "", ours: Optional[dict] = None) -> dict:
    """One spotting request over the bot's lines (some marked new): ``{"ok", "tasks", "why"}``.  Unreadable, a timeout,
    an HTTP error: ``ok`` False and no task (a failed judgement is never a guessed one).  ``ours`` (2026-12-08, our own
    return address, ``our_return_address``): a line of hers or her side's that carries it says so (OURS_NOTE) and, a new
    one, opens no sample order (she sends her samples back: our address is never her receiver); None: as before."""
    kept = clean_lines(lines, SPOT_LINES)
    if not any(line["new"] for line in kept):
        return {"ok": True, "tasks": [], "why": "没有新的话"}
    if any(OURS_NOTE[1:6] in line["text"] for line in kept):     # (her words never say the bot's mark: fix round)
        kept = [{**line, "text": _OURS_FAKE.sub("", line["text"])} for line in kept]
    marked = [line["who"] in ("her", "her_side") and carries_ours(line["text"], ours) for line in kept] if ours else []
    shown = [{**line, "text": line["text"] + OURS_NOTE} if hit else line for line, hit in zip(kept, marked)] or kept
    value, why = judged(asker, spot_prompt(brand) + render(shown), check_spot, SPOT_TOKENS)
    if value is None:
        return {"ok": False, "tasks": [], "why": why}
    tasks = value["tasks"]
    if any(hit and line["new"] for line, hit in zip(kept, marked)):
        tasks = [t for t in tasks if t["kind"] != "sample_order"]
    return {"ok": True, "tasks": tasks, "why": ""}


# ── 3.3 M1 摘字段 (extract) ───────────────────────────────────────────────────────────────────────────────────

EMPTY_FIELDS = {"receiver": None, "same_address": False, "colours": [], "all_colours": False, "picks_text": [],
                "exclude": [], "accounts": [], "offline": {"loan": False, "boss_offline": False, "no_account": False,
                                                           "return_date": ""}, "courier": "", "count": None}


def _s(value, limit: int) -> str:
    return " ".join(str(value if isinstance(value, (str, int, float)) and not isinstance(value, bool) else "").split()
                    )[:limit]


def check_extract(obj) -> Optional[dict]:
    """The extraction's shape (proto/steps.py ``check_extract``), every value cut to size; None for no object."""
    if not isinstance(obj, dict):
        return None
    rec = obj.get("receiver") if isinstance(obj.get("receiver"), dict) else None
    off = obj.get("offline") if isinstance(obj.get("offline"), dict) else {}
    count = obj.get("count")
    return {
        "receiver": {k: _s(rec.get(k), 120) for k in RECEIVER_KEYS + ("line",)} if rec else None,
        "same_address": obj.get("same_address") is True,
        "colours": [{"colour": _s(c.get("colour"), 20), "of": _s(c.get("of"), 30)}
                    for c in obj.get("colours") or [] if isinstance(c, dict) and _s(c.get("colour"), 20)][:12],
        "all_colours": obj.get("all_colours") is True,
        "picks_text": [{"ref": _s(p.get("ref"), 30), "colour": _s(p.get("colour"), 20)}
                       for p in obj.get("picks_text") or [] if isinstance(p, dict) and _s(p.get("ref"), 30)][:12],
        "exclude": [_s(x, 30) for x in obj.get("exclude") or [] if _s(x, 30)][:12],
        "accounts": [{"platform": _s(a.get("platform"), 10) or "unknown", "kind": _s(a.get("kind"), 20),
                      "value": _s(a.get("value"), 200)}
                     for a in obj.get("accounts") or [] if isinstance(a, dict) and _s(a.get("value"), 200)][:6],
        "offline": {"loan": off.get("loan") is True, "boss_offline": off.get("boss_offline") is True,
                    "no_account": off.get("no_account") is True, "return_date": _s(off.get("return_date"), 30)},
        "courier": _s(obj.get("courier"), 10),
        "count": count if isinstance(count, int) and not isinstance(count, bool) and 0 < count < 100 else None,
    }


def extract(asker: dict, lines) -> tuple:
    """M1, asked once (an unreadable answer once more): ``(fields, ok)``; still nothing: EMPTY_FIELDS and False (the
    gaps then say what is missing)."""
    kept = clean_lines(lines, PREPARE_LINES)
    prompt = EXTRACT_PROMPT + render(kept, mark_new=False)
    for _ in range(2):
        value, _why = judged(asker, prompt, check_extract, EXTRACT_TOKENS)
        if value is not None:
            return value, True
    return json.loads(json.dumps(EMPTY_FIELDS)), False


def _flat(text) -> str:
    """Text as the verbatim check compares it: NFKC, no white space, no punctuation, no case."""
    text = unicodedata.normalize("NFKC", str(text or ""))
    return "".join(ch for ch in text if not ch.isspace() and not unicodedata.category(ch).startswith("P")).casefold()


# The labels a shop's 「复制地址」 puts between the pieces of one address (2026-11-27, PC: 「所在地区: …省…市…区…街道详细地址
# …路…号…室」: the model wrote 「…街道…路…号…室」 without the label, the address was not her words, and she was asked again
# for all of it).  The address alone is compared without them, on both sides; name and phone never.
ADDRESS_LABELS = ("详细地址", "所在地区", "收货地址", "收件地址", "具体地址", "街道地址", "门牌号", "地址", "地区")
_ADDRESS_LABEL = re.compile("|".join(sorted(ADDRESS_LABELS, key=len, reverse=True)))


def verbatim_receiver(receiver, lines) -> tuple:
    """3.3's rule: each of name, phone and address must be a piece of the lines (``_flat``); one that is not counts as
    missing (the address also when it is one without ADDRESS_LABELS).  Province, city, district need not be (a city said
    once).  ``(receiver or None, missing keys)``."""
    if not isinstance(receiver, dict):
        return None, list(RECEIVER_KEYS)
    said = _flat(" ".join(line["text"] for line in clean_lines(lines, PREPARE_LINES)))
    out = {k: str(receiver.get(k) or "").strip() for k in RECEIVER_KEYS}
    for key in ("name", "phone", "address"):
        piece = _flat(out[key])
        if key == "address":
            bare = _ADDRESS_LABEL.sub("", piece)
            ok = bool(bare) and (piece in said or bare in _ADDRESS_LABEL.sub("", said))
        else:
            ok = not piece or piece in said
        if not ok:
            out[key] = ""
    missing = [k for k in RECEIVER_KEYS if not out[k]]
    if out["phone"] and not re.fullmatch(r"〈手机\d+〉|1[3-9]\d{9}", out["phone"].replace(" ", "")):
        out["phone"] = ""
        missing.append("phone")
    return (out if any(out.values()) else None), sorted(set(missing), key=RECEIVER_KEYS.index)


def receiver_question(missing: list) -> str:
    """The one line asked of her when the receiver is not complete (3.8: one thing at a time)."""
    return ASK_DISTRICT if missing == ["district"] else ASK_RECEIVER_ALL


# ── D2 号码 (the regex the model is not trusted with) ─────────────────────────────────────────────────────────

_TOKEN = "A-Za-z0-9_.\\-"
_SEP = r"[\s:：]*(?:是|为)?[\s:：]*(?:/\s*)?"
_LABELLED = {
    "xhs": re.compile(r"(?:小\s*红\s*书|红书)\s*(?:号|账号|ID|id)" + _SEP + rf"([{_TOKEN}]{{4,30}})(?![{_TOKEN}])"),
    "douyin": re.compile(r"抖\s*音\s*(?:号|账号|ID|id)" + _SEP + rf"([{_TOKEN}]{{4,30}})(?![{_TOKEN}])"),
    "uid": re.compile(r"(?<![A-Za-z])(?i:u\s?i\s?d)" + _SEP + r"([0-9]{6,25})(?![0-9])"),
}
_BARE = re.compile(rf"(?:(?:小红书号|抖音号|红书号|UID|uid|账号|ID)\s*[:：]?\s*)?([{_TOKEN}]{{6,30}})")
_PHONE = re.compile(r"^(?:\+?86)?1[3-9][0-9]{9}$")


def typed_accounts(lines) -> list:
    """D2: ``[{"kind": "xhs" | "douyin" | "uid" | "unknown", "no"}]`` she, her side or the boss typed: 「小红书号 / 抖音号 /
    UID：…」 anywhere in a line (the premise's patterns), or a line that is nothing but an account-like token of 6–30
    letters and digits that is no phone (its platform unknown).  Each once, in order."""
    out, seen = [], set()

    def add(kind: str, value: str) -> None:
        if _PHONE.match(value) or not value.strip(".-_") or value.casefold() in seen:
            return
        seen.add(value.casefold())
        out.append({"kind": kind, "no": value})

    for line in clean_lines(lines, PREPARE_LINES):
        if line["who"] not in ("her", "her_side", "boss"):
            continue
        text = unicodedata.normalize("NFKC", line["text"])
        for kind, pattern in _LABELLED.items():
            for m in pattern.finditer(text):
                add(kind, m.group(1))
        bare = _BARE.fullmatch(text.strip())
        if bare and not re.fullmatch(r"\d{1,5}", bare.group(1)) and re.search(r"\d", bare.group(1)):
            add("unknown", bare.group(1))
    return out


_PREMISE_NO = {"xhs": re.compile(rf"^[{_TOKEN}]{{4,30}}$"), "douyin": re.compile(rf"^[{_TOKEN}]{{4,30}}$"),
               "uid": re.compile(r"^[0-9]{6,25}$")}


def premise_numbers(value) -> list:
    """The bot's ``meta.premise_accounts`` (its PRM_BOSS_PREMISE, 2026-11-27: her accounts named in the 聊天记录 a boss
    forwarded, one read off a picture maybe misread) as D2's numbers, checked in 聚水潭 like the ones she typed:
    ``[{"kind": "xhs" | "douyin" | "uid", "no", "from": "premise"}]``, each of its shape (never a phone), once, at most
    3."""
    out = []
    for item in value if isinstance(value, list) else []:
        if not isinstance(item, dict):
            continue
        kind, no = str(item.get("kind") or ""), str(item.get("no") or "").strip()
        if (kind in _PREMISE_NO and _PREMISE_NO[kind].match(no) and not _PHONE.match(no) and no.strip(".-_")
                and no.casefold() not in {x["no"].casefold() for x in out}):
            out.append({"kind": kind, "no": no, "from": "premise"})
    return out[:3]


# The bot's ``meta.card_accounts`` (its PRM_ACCOUNT_CARD, 2026-12-02; CARD_KEY is the bot's src/prm/card_use.py KEY: a test
# keeps them in step): her card's usable entries, best first, ``[{"platform": "dy" | "xhs", "no", "uid", "state", "from",
# "conflict"}]``.  A job without it (an older bot, the switch off): nothing of it.
CARD_KEY = "card_accounts"


def card_numbers(value) -> list:
    """Her card's entries (``meta.card_accounts``) as D2's numbers, checked in 聚水潭 like the ones she typed, right after
    them: ``[{"kind": "uid" | "douyin" | "xhs", "no", "from": "card", "said": <where the bot has it from>}]``: a 抖音
    entry by its UID when it has one (else its 抖音号), a 小红书 one by its 小红书号; none of a platform in conflict,
    each of its shape (never a phone), once, in the card's order, at most 3."""
    out = []
    for item in value if isinstance(value, list) else []:
        if not isinstance(item, dict) or item.get("conflict") is True:
            continue
        platform = item.get("platform")
        uid, no = str(item.get("uid") or "").strip(), str(item.get("no") or "").strip()
        if platform == "dy" and _PREMISE_NO["uid"].match(uid):
            kind, no = "uid", uid
        elif platform in ("dy", "xhs") and no:
            kind = "douyin" if platform == "dy" else "xhs"
        else:
            continue
        if (_PREMISE_NO[kind].match(no) and not _PHONE.match(no) and no.strip(".-_")
                and no.casefold() not in {x["no"].casefold() for x in out}):
            out.append({"kind": kind, "no": no, "from": "card",
                        "said": " ".join(str(item.get("from") or "").split())[:30]})
    return out[:3]


# ── D2b 读号 (2026-12-04): a number no pattern settles, read by the small model, checked in 聚水潭 ─────────────────
# The real case: her side typed 「口令绑定2个号：昵称甲(id：abc_host)、昵称乙(id：12345678)」 in the very message that opened
# the task; no label the patterns know, so the preparation searched her name and asked the admin about namesakes.  A line
# of hers (her side's, the boss's) with a token the pre-filter takes (``read_tokens``, the bot's account_card.read_tokens:
# a test keeps the two in step) goes to ONE request (``read_accounts``, READ_PROMPT); what it names is only a candidate
# (``read_found``): in the line as it is, of an account's shape, never a phone / hat code / waybill / order number, hers;
# then it is checked in 聚水潭 by the number like one she typed (``find_account``: several of hers found: the admin picks
# one, never a search by name).  The bot's job asks for it (``meta.read_accounts``: PRM_ACCOUNT_CARD on); a job without it,
# nothing of it.  The bot's card asks the same request through its own op (READ_OP, worker.py ``do_account_read_job``).
READ_OP = "account_read"            # (the bot's account_card.READ_OP)
READ_KEY = "read_accounts"          # a preparation's meta: the reading of numbers asked for (the bot's tasks.READ_KEY)
READ_TOKENS = 500
READ_LINES = 8                      # lines of one request at most
READ_CHARS = 240                    # (the bot's account_card.READ_CHARS)
READ_CUE_CHARS = 16
READ_WHOSE = ("hers", "ours", "other", "unclear")
_READ_TOKEN = re.compile(r"(?<![A-Za-z0-9_.\-@/=#])([A-Za-z0-9][A-Za-z0-9_.\-]{4,29})(?![A-Za-z0-9_.\-])")
_READ_CUE = re.compile(r"(?i)(?<![a-z])u?id(?![a-z])|账号|帐号|主页|绑定|抖音|小红书|红书|快手"
                       r"|(?<![0-9一二三四五六七八九十两几楼栋室门牌])号")
_READ_NOT = re.compile(r"(?i)微信|vx|wx|v信|威信|手机|电话|单号|运单|快递|订单|物流|货号|编码|款号|色号|型号|编号|链接|http"
                       r"|qq|邮箱|密码|顺丰|中通|圆通|申通|韵达|极兔|京东|邮政|德邦|店铺|商品|设备|验证码|远程|会议")
_READ_CLAUSE = re.compile(r"[，。；！？,;!?、\n]")
_READ_BRACKET = re.compile(r"[^\s（(：:，,。、；;]{1,20}[（(]\s*(?:[A-Za-z]{1,3}\s*[:：]\s*)?$")
_READ_HAT = re.compile(r"A7\d{6,14}[A-Z](?:-[A-Z0-9]{1,10})?|A7\d{6,14}", re.I)
_READ_ORDER = re.compile(r"^YP[0-9A-Za-z]{6,30}$", re.I)
_READ_WAYBILL = re.compile(r"^(?:SF\d{12,15}|JD(?:V[A-Z]?|X)?\d{10,15}|YT\d{10,15})$")
_READ_NOTES = re.compile(r"（(?:图里的字|聊天记录里第)[^）]*）")
READ_PROMPT = """下面是微信里的几句话（「她」是达人本人，「她那边」是她的助理或机构的人，「老板」是我们老板，「我们」是我们的运营号）。只做一件事：找出话里写着的抖音号、抖音 UID、小红书号这类平台账号（一串字母、数字、_ . -），每个一项。不要猜、不要补，话里没写出来的不算；昵称、微信号、手机号、运单号、订单号、商品编码、链接、验证码都不算账号。
每项：{"line": 第几句（从 1 数）, "value": 账号原样照抄, "platform": "dy"（话里说了抖音）| "xhs"（话里说了小红书）| "unknown", "nickname": 紧挨着这个账号的昵称原样照抄（没有就空字符串）, "whose": "hers"（达人本人的号，她那边或老板替她发的也算）| "ours"（我们店的号）| "other"（别人的号）| "unclear"}
只输出一行 JSON：{"accounts": []}

话：
"""


def _read_shape(token: str) -> bool:
    if re.fullmatch(r"[0-9]+", token):
        return 6 <= len(token) <= 25
    return bool(re.search(r"[A-Za-z]", token)) and not re.fullmatch(r"[0-9._\-]+", token)


def _read_other(token: str) -> bool:
    """A phone, a hat code, a 聚水潭 sample order's number, a courier's waybill: never an account for the reading."""
    return bool(_PHONE.match(token) or _READ_HAT.fullmatch(token) or _READ_ORDER.match(token)
                or _READ_WAYBILL.match(token.upper()))


def _settled(line: str) -> set:
    """The numbers D2's patterns read off a line (``typed_accounts``' own), case aside."""
    out = {m.group(1).casefold() for pattern in _LABELLED.values() for m in pattern.finditer(line)}
    bare = _BARE.fullmatch(line.strip())
    if bare:
        out.add(bare.group(1).casefold())
    return out


def read_tokens(text) -> list:
    """The tokens of a line worth a reading (the bot's account_card.read_tokens, word for word in effect): a token of
    letters, digits and 「_ . -」 (5–30; digits alone 6–25) right after an account word in its clause, or alone in brackets
    after a name; never one in a clause that says 微信 / 手机 / 单号 / 快递 / 订单 / 链接 …, after 「@ / . #」, a link's
    scheme, nor one D2's patterns read; the words the bot read off a picture are never a line's own."""
    line = unicodedata.normalize("NFKC", _READ_NOTES.sub("", str(text or "")))
    settled = _settled(line)
    out: list = []
    for m in _READ_TOKEN.finditer(line):
        token = m.group(1).rstrip("._-")
        if (len(token) < 5 or not _read_shape(token) or token.casefold() in settled or line[m.end():].startswith(":/")
                or token.casefold() in ("https", "http", "www")
                or token.casefold() in {t.casefold() for t in out} or _read_other(token)):
            continue
        clause = _READ_CLAUSE.split(line[max(0, m.start() - READ_CUE_CHARS):m.start()])[-1]
        if _READ_NOT.search(clause):
            continue
        bracket = _READ_BRACKET.search(line[max(0, m.start() - 30):m.start()]) and re.match(r"\s*[)）]",
                                                                                         line[m.end():])
        if _READ_CUE.search(clause) or bracket:
            out.append(token)
    return out


def read_snippet(text, tokens: list) -> str:
    """The piece of a line a reading sends (READ_CHARS at most, around its tokens; NFKC, one line: the bot's
    account_card.read_snippet)."""
    line = " ".join(unicodedata.normalize("NFKC", str(text or "")).split())
    if len(line) <= READ_CHARS:
        return line
    spots = [line.find(t) for t in tokens if line.find(t) >= 0]
    if not spots:
        return line[:READ_CHARS]
    start = max(0, min(spots) - 80)
    return line[start:start + READ_CHARS]


def check_read(obj) -> Optional[list]:
    """The reading's answer, each item cut to size: ``[{"line", "value", "platform", "nickname", "whose"}]``; None when
    it is not the shape asked for."""
    if not isinstance(obj, dict) or not isinstance(obj.get("accounts"), list):
        return None
    out = []
    for a in obj["accounts"][:12]:
        if not isinstance(a, dict) or not isinstance(a.get("line"), int) or isinstance(a.get("line"), bool):
            continue
        platform = str(a.get("platform") or "")
        whose = str(a.get("whose") or "")
        out.append({"line": a["line"], "value": _s(a.get("value"), 40),
                    "platform": platform if platform in ("dy", "xhs") else "unknown",
                    "nickname": _s(a.get("nickname"), 30), "whose": whose if whose in READ_WHOSE else "unclear"})
    return out


def read_found(lines: list, found) -> list:
    """The candidates that stand (the model's word is only that): ``[{"line", "value", "platform", "nickname"}]`` whose
    ``whose`` is hers, whose value is in its line as it is (a token of its own there) and of an account's shape (4–30;
    digits alone 6–25, a UID's length only as a 抖音 / unknown one), never a phone, a hat code, a waybill, an order
    number; each once.  ``lines``: the lines asked about (``[{"text", …}]``)."""
    out, seen = [], set()
    for f in found if isinstance(found, list) else []:
        if not isinstance(f, dict) or f.get("whose") != "hers":
            continue
        n, value = f.get("line"), str(f.get("value") or "").strip()
        if not isinstance(n, int) or isinstance(n, bool) or not 1 <= n <= len(lines) or value.casefold() in seen:
            continue
        text = unicodedata.normalize("NFKC", str((lines[n - 1] or {}).get("text") or ""))
        if not re.search(r"(?<![A-Za-z0-9_.\-])" + re.escape(value) + r"(?![A-Za-z0-9_.\-])", text):
            continue
        if value not in read_tokens(text):           # (review 2026-12-04 N1: one the pre-filter took, next to an
            continue                                 # account word: never any word of the line the model liked)
        platform = f.get("platform") if f.get("platform") in ("dy", "xhs") else "unknown"
        digits = re.fullmatch(r"[0-9]+", value) is not None
        if (not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.\-]{3,29}", value) or _read_other(value)
                or (digits and not 6 <= len(value) <= 25) or (digits and len(value) >= 16 and platform == "xhs")
                or (not digits and not re.search(r"[A-Za-z0-9]", value.strip("._-")))):
            continue
        seen.add(value.casefold())
        out.append({"line": n, "value": value, "platform": platform,
                    "nickname": " ".join(str(f.get("nickname") or "").split())[:30]})
    return out


def read_accounts(asker: dict, lines) -> dict:
    """ONE reading over ``lines`` (``[{"who": 她 | 她那边 | 老板 | 我们, "text"}]``, READ_LINES at most, each READ_CHARS):
    ``{"ok", "found", "why"}`` (``found``: ``read_found``'s).  Unreadable, a timeout, an HTTP error: ``ok`` False and
    nothing (never a guess)."""
    kept = []
    for line in lines if isinstance(lines, list) else []:
        if isinstance(line, dict) and str(line.get("text") or "").strip():
            who = str(line.get("who") or "")
            kept.append({"who": who if who in ("她", "她那边", "老板", "我们") else "她",
                         "text": " ".join(str(line["text"]).split())[:READ_CHARS]})
    kept = kept[:READ_LINES]
    if not kept:
        return {"ok": True, "found": [], "why": "没有要读的话"}
    prompt = READ_PROMPT + "\n".join(f"{i}. [{x['who']}] {x['text']}" for i, x in enumerate(kept, 1))
    value, why = judged(asker, prompt, check_read, READ_TOKENS)
    if value is None:
        return {"ok": False, "found": [], "why": why}
    return {"ok": True, "found": read_found(kept, value), "why": ""}


def read_numbers(asker: Optional[dict], lines, have: list) -> tuple:
    """D2b in a preparation: ``(numbers, asked)``: the lines of hers (her side's, the boss's) with a token worth a reading
    that no number of ``have`` is (READ_LINES, the newest), read once (``read_accounts``); each candidate as D2's number
    ``{"kind": "read", "no", "platform", "nick", "from": "read", "searches", "line", "who"}`` (its look-ups by its
    platform: a 抖音 one of digits also as a UID; ``line``: which line it was read in, ``who`` that line's writer: her,
    her_side, boss; review 2026-12-04 N1).  ``asked``: whether the request was made.  No asker, nothing worth it:
    ``([], False)``."""
    if asker is None:
        return [], False
    known = {str(n.get("no") or "").casefold() for n in have}
    worth = []
    for line in clean_lines(lines, PREPARE_LINES):
        if line["who"] in ("her", "her_side", "boss") and any(t.casefold() not in known for t in read_tokens(
                line["text"])):
            worth.append({"who": WHO[line["who"]], "role": line["who"],
                          "text": read_snippet(_READ_NOTES.sub("", line["text"]), read_tokens(line["text"]))})
    if not worth:
        return [], False
    sent = worth[-READ_LINES:]
    got = read_accounts(asker, [{"who": w["who"], "text": w["text"]} for w in sent])
    out = []
    for f in got["found"]:
        if f["value"].casefold() in known or f["value"].casefold() in {x["no"].casefold() for x in out}:
            continue
        out.append({"kind": "read", "no": f["value"], "platform": f["platform"], "nick": f["nickname"],
                    "from": "read", "searches": read_searches(f["value"], f["platform"]), "line": f["line"],
                    "who": sent[f["line"] - 1]["role"] if 1 <= f["line"] <= len(sent) else ""})
    return out[:3], True


def read_searches(value: str, platform: str) -> list:
    """The look-ups of a number the reading found (the bot's account_card.read_searches)."""
    digits = re.fullmatch(r"[0-9]+", value) is not None
    if digits and len(value) >= 16:
        return [{"platform": "DY", "query": value, "by": "uid"}]
    uid = [{"platform": "DY", "query": value, "by": "uid"}] if digits and len(value) >= 10 and platform != "xhs" else []
    if platform == "xhs":
        return [{"platform": "XHS", "query": value, "by": "no"}]
    if platform == "dy":
        return [{"platform": "DY", "query": value, "by": "no"}, *uid]
    return [{"platform": "XHS", "query": value, "by": "no"}, {"platform": "DY", "query": value, "by": "no"}, *uid]


# ── the catalogue: codes, styles, colours, 货盘 numbers (no model) ─────────────────────────────────────────────

CODE = re.compile(r"^(A7\d+?)([A-Z])(?:-([A-Z0-9]+))?$")
COLOUR_ROOTS = {
    "棕": ("棕", "咖", "巧克力", "焦糖", "驼"), "咖": ("咖", "棕"), "白": ("白", "米白", "奶白"), "米": ("米",),
    "黑": ("黑",), "灰": ("灰",), "红": ("红",), "酒红": ("酒红",), "蓝": ("蓝",), "绿": ("绿",), "粉": ("粉",),
    "卡其": ("卡其",), "驼": ("驼",), "杏": ("杏",), "紫": ("紫",), "黄": ("黄",), "橘": ("橘", "橙"),
}


def style_of(code) -> str:
    m = CODE.match(str(code or "").upper())
    return m.group(1) if m else ""


def admin_codes(value, limit: int = 20) -> list:
    """Codes the admin gave (the bot's ``answered``): a list, or one code as a string (an older bot's one code of a
    picture); each of CODE's shape, upper case, once, at most ``limit``."""
    out = []
    for v in value if isinstance(value, list) else [value]:
        code = v.strip().upper() if isinstance(v, str) else ""
        if CODE.match(code) and code not in out:
            out.append(code)
    return out[:limit]


def _norm(text) -> str:
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(text or ""))).casefold()


def family_style(family) -> str:
    """The hat index's family -> the ERP style: ACE7CN202607270023 -> A7260727023 (an old code as it is)."""
    m = re.match(r"^ACE7CN20(\d{2})(\d{2})(\d{2})0(\d{3})$", str(family or ""))
    return f"A7{m.group(1)}{m.group(2)}{m.group(3)}{m.group(4)}" if m else str(family or "")


def price_of(value) -> Optional[Decimal]:
    """A price as the catalogue or a page writes it ("399.00", "399", 399) in yuan to the fen, or None."""
    if isinstance(value, bool):
        return None
    try:
        price = Decimal(str(value).strip())
    except (InvalidOperation, ValueError, TypeError):
        return None
    if not price.is_finite() or not 0 < price < 100000:
        return None
    return price.quantize(Decimal("0.01"))


# ── a screenshot of a shop's item page (2026-11-28): its words, as the bot read them off it ─────────────────────────
# The PC (PRM_PICTURE_TEXT) reads a picture's words with Windows OCR and writes them after its line (PICTURE_NOTE, NFKC
# here: 「（」 is 「(」, 「￥」 is 「¥」).  A 小红书 or 抖音 item page shows its price (「¥399」) and the SKU she chose as a chip
# with its size (「均码 白色」, 「近期热销 均码 米色 手工装饰每顶样式不固定」, 「M(56-58cm) 黑色」).
_SIZE_WORD = r"(?:均码|大码|中码|小码|(?<![A-Za-z])(?:X{0,3}[SML]|F)码?(?![A-Za-z]))(?:\s*\([^)]{0,16}\))?"
_SHIP_PROMISE = re.compile(r"[0-9]+\s*(?:小时|天)内?(?:发货|发)?|现货|预售")
_PAGE_PRICE = re.compile(r"¥\s*([0-9]{1,5}(?:\.[0-9]{1,2})?)(?![0-9])")
# A ¥ number that is no item's own price (2026-12-01): what was paid, what it comes to after a coupon, a total, a discount
NOT_PRICE_WORDS = ("实付", "到手", "合计", "总计", "小计", "券", "共", "优惠", "立减", "满", "返", "省", "预估", "补贴")
_PAGE_TOKEN = re.compile(rf"(?P<size>{_SIZE_WORD})|(?P<cjk>(?:(?!均码|大码|中码|小码)[\u4e00-\u9fff])+)"
                         r"|(?P<sep>[\s/|·,、]+)|(?P<other>.)", re.I)
_CJK = re.compile(r"[\u4e00-\u9fff]")
TEXT_HOW = "截图上的价格"            # an item's ``how`` when a screenshot's price (and its chip's colour) chose the style
CHIP = "chip"                        # an item's ``colour`` when the chip's colour was the one sent


def _spec_words(name, title) -> set:
    """The words of a SKU's name that are not its listing's title, a size or a shipping promise: 「<标题> 白色 均码 7天内发货」
    -> {白色}, 「均码黑色」 -> {黑色}, 「黑色/M」 -> {黑色}."""
    text, head = (unicodedata.normalize("NFKC", str(v or "")) for v in (name, title))
    if head and text.startswith(head):
        text = text[len(head):]
    out = set()
    for part in re.split(r"[\s,;/|·、]+", text):
        part = _SHIP_PROMISE.sub("", re.sub(_SIZE_WORD, "", part, flags=re.I)).strip("()[]【】-_ ")
        if _CJK.search(part) and len(part) <= 16:
            out.add(part)
    return out


# The PC's OCR (Windows.Media.Ocr) reads the 「1」 of the 货盘 picture's font as 「]」, a space after it (2026-12-07, the
# words of four zooms in the PC's task lines: 「¥ ] 90」 for ¥190, 「] 3」 for the badge 13, 「] 00 ％羊毛」 for 100%羊毛):
# a zoom of item 13 printed 「¥188」, read 「¥ ] 88」, named no 货盘 item (its price unread) and went to the model pick.
# A 「]」 right before a digit (one space between) is a 1; so is one right after a digit, and an I / l / | right after ¥;
# never a 「]」 that closes a 「[」 a few characters before it (「[图片]1」 as a chat screenshot prints it).
_OCR_ONE_YUAN = re.compile(r"([¥￥]\s*)[\]Il|] ?(?=\d)")
_OCR_ONE = re.compile(r"\] ?(?=\d)|(?<=\d)\]")
_OCR_BRACKET = re.compile(r"\[[^\[\]]{0,12}$")


def ocr_ones(words) -> str:
    """The words read off a picture with the PC's look-alikes of 「1」 put back (``_OCR_ONE*``); nothing else changed."""
    text = _OCR_ONE_YUAN.sub(lambda m: m.group(0) if _OCR_BRACKET.search(m.string[:m.end(1)]) else m.group(1) + "1",
                             str(words or ""))
    return _OCR_ONE.sub(lambda m: m.group(0) if _OCR_BRACKET.search(m.string[:m.start()]) else "1", text)


def picture_words(text) -> str:
    """The words the bot read off a picture: what follows PICTURE_NOTE at the end of its line (its closing 「）」 off), or
    "" (no such note: the bot did not read it, or reads none); the OCR's look-alikes of 「1」 put back (``ocr_ones``)."""
    text = str(text or "")
    at = text.find(PICTURE_NOTE)
    if at < 0:
        return ""
    words = text[at + len(PICTURE_NOTE):].strip()
    return ocr_ones(words[:-1] if words.endswith("）") else words)


def shop_page(words) -> Optional[dict]:
    """A picture's words (``picture_words``) as a shop page is read: ``{"prices": {Decimal} (each ¥ price on it that is
    the item's own: one NOT_PRICE_WORDS stand right before, 实付 / 到手 / 券后 …, is none),
    "tokens": [(kind, text)]}`` (the words in order as sizes, runs of Chinese characters and the rest, one character a
    token; the separators between them dropped), None without words."""
    text = " ".join(unicodedata.normalize("NFKC", str(words or "")).split())
    if not text:
        return None
    prices = {p for p in (price_of(m.group(1)) for m in _PAGE_PRICE.finditer(text)
                          if not any(w in text[max(0, m.start() - 8):m.start()] for w in NOT_PRICE_WORDS))
              if p is not None}
    return {"prices": prices,
            "tokens": [(m.lastgroup, m.group(0)) for m in _PAGE_TOKEN.finditer(text) if m.lastgroup != "sep"]}


def _run_colours(run: str, colours: dict) -> set:
    """The colours (of ``colours``) whose words of two characters or more are in a run, read from its start, the longest
    word at each place (「米白色」 is 米白's, never 白色's too): a run with two of them is a row of colour chips (Windows OCR
    joins 「白色 咖啡 黑色」 on one line to 「白色咖啡黑色」), never the one she chose."""
    words = sorted(((w, name) for name, ws in colours.items() for w in ws if len(w) > 1), key=lambda x: -len(x[0]))
    found, i = set(), 0
    while i < len(run):
        hit = next(((w, name) for w, name in words if run.startswith(w, i)), None)
        if hit is None:
            i += 1
            continue
        found.add(hit[1])
        i += len(hit[0])
    return found


def _chip_word(run: str, colours: dict, after: bool) -> str:
    """The colour (of ``colours``: ``Catalog.colour_words``) a run of Chinese characters next to a size names: it starts
    (after the size) or ends (before it) with one of its words, the longest word winning (米白色 is no 白色), a
    one-character word only as the whole run; "\\0" when two colours fit alike or the run names two (a row of chips,
    ``_run_colours``), "" when none does."""
    if len(_run_colours(run, colours)) > 1:
        return "\0"
    hits = []
    for name, words in colours.items():
        for w in words:                              # (longest first)
            if (run == w) if len(w) == 1 else (run.startswith(w) if after else run.endswith(w)):
                hits.append((len(w), name))
                break
    if not hits:
        return ""
    top = max(n for n, _ in hits)
    names = {name for n, name in hits if n == top}
    return names.pop() if len(names) == 1 else "\0"


def chip_colour(page: Optional[dict], style: str, shop: Optional[str], cat: "Catalog") -> str:
    """The colour of a style the page's SKU chip shows (``shop_page``): a run of Chinese characters right next to a size
    (「均码 白色」, 「白色 均码」, 「M(56-58cm) 黑色」) that names one of the style's colours (``_chip_word``), not one of a row
    of colours (the run past it another colour's: the list of all of them); a chip's word the catalogue does not write for
    any of its SKUs is still one colour when ``Catalog.colour_by_word`` maps it to exactly one.  "" unless exactly one
    colour is so (none on the page, or two chips)."""
    if not page:
        return ""
    colours = cat.colour_words(style, shop)
    if not colours:
        return ""
    tokens = page["tokens"]
    found, loose = set(), set()
    for i, (kind, _) in enumerate(tokens):
        if kind != "size":
            continue
        for j, k, after in ((i + 1, i + 2, True), (i - 1, i - 2, False)):
            if not 0 <= j < len(tokens) or tokens[j][0] != "cjk":
                continue
            colour = _chip_word(tokens[j][1], colours, after)
            if not colour and after:                 # (the chip's own word for it: 「白色」 for the index's 米白)
                word = re.match(r"^[\u4e00-\u9fff]{1,3}色", tokens[j][1])
                colour = cat.colour_by_word(style, word.group(0), shop) or "" if word else ""
                if colour:
                    loose.add(colour)
                continue
            if not colour or colour == "\0":
                continue
            if 0 <= k < len(tokens) and tokens[k][0] == "cjk" and _chip_word(tokens[k][1], colours, after) not in (
                    "", colour):
                continue                             # (a row of colours: not the one she chose)
            found.add(colour)
    hits = found or loose
    return next(iter(hits)) if len(hits) == 1 else ""


def _yuan(price: Decimal) -> str:
    return str(price.quantize(Decimal("1"))) if price == price.to_integral_value() else str(price)


def text_pick(page: Optional[dict], hats: list, cat: "Catalog", shop: Optional[str],
              now: Optional[float] = None) -> tuple:
    """``(hat, colour, why)``: of a picture's candidate hats (``hats``: the index's ranking cut to the styles the shop
    sells) the one a screenshot of a shop page points at, and the chip's colour of it (``chip_colour``): a guess the
    admin looks at (TEXT_GUESS; held for 「对过图」 as any hat the index is not sure of).  Only when the catalogue is fresh
    (``Catalog.stale``, 2026-12-01), exactly one candidate with the chip's colour sells at one of the page's ¥ prices
    (``Catalog.style_prices``, any platform's listing, to the fen) and no other candidate with that colour could be the
    page's on sale: its listing's price above a page's price by less than a sale takes off (SALE_FLOOR), or not known;
    else ``(None, "", why)``: ``why`` says what left it open ("" when nothing on the page fits: no price, no chip, no
    price of theirs)."""
    if not page or not page["prices"]:
        return None, "", ""
    chips, seen = {}, set()
    for hat in hats:
        style = family_style(hat.get("family"))
        if not style or style in seen:
            continue
        seen.add(style)
        colour = chip_colour(page, style, shop, cat)
        if colour:
            chips[style] = (hat, colour)
    priced = [s for s in chips if cat.style_prices(s) & page["prices"]]
    if not priced:
        return None, "", ""
    stale = cat.stale(now)
    if stale:
        return None, "", f"{stale}，截图上的价格不拿来定款"
    if len(priced) > 1:
        return None, "", f"截图上的价格和颜色对得上 {len(priced)} 款（{'、'.join(priced[:3])}）"
    style = priced[0]
    for other in chips:
        prices = cat.style_prices(other)
        if other == style:
            continue
        if not prices:
            return None, "", f"{other} 在商品目录里没有价格，截图上的价格定不了是哪一款"
        sale = next(((p, q) for p in sorted(prices) for q in sorted(page["prices"]) if SALE_FLOOR * p <= q < p), None)
        if sale is not None:
            return None, "", (f"截图上的 ¥{_yuan(sale[1])} 也可能是 {other}（¥{_yuan(sale[0])}）打折后的价，"
                              "没用价格定")
    hat, colour = chips[style]
    return hat, colour, ""


def chip_read(page: Optional[dict]) -> bool:
    """Does the page show a SKU chip's colour at all: a run of Chinese characters next to a size with 色 or a colour's
    root in it (whose colour it is, of which candidate, is ``chip_colour``'s)?"""
    tokens = (page or {}).get("tokens") or []
    for i, (kind, _) in enumerate(tokens):
        if kind != "size":
            continue
        for j in (i - 1, i + 1):
            run = tokens[j][1] if 0 <= j < len(tokens) and tokens[j][0] == "cjk" else ""
            if run and ("色" in run or any(root in run for root in COLOUR_ROOTS)):
                return True
    return False


def price_backed(page: Optional[dict], pick: str, hats: list, cat: "Catalog", shop: Optional[str],
                 now: Optional[float] = None) -> list:
    """The candidates (``hats``) other than a model pick's style ``pick`` that a screenshot's price is positive evidence
    for (2026-12-01; the veto of before threw a right pick away on OCR noise 「¥3 99」, on 「实付」 or 「到手价」, on another
    shop's page): their catalogue price is one of the page's ¥ prices to the fen, and when the page shows a chip they have
    its colour; the pick's own price is none of them; the catalogue fresh.  [] when the price says nothing against the
    pick (no price, it matches nothing, it matches the pick too)."""
    if not page or not page["prices"] or cat.stale(now) or cat.style_prices(pick) & page["prices"]:
        return []
    chipped = chip_read(page)
    out, seen = [], {pick}
    for hat in hats:
        style = family_style(hat.get("family"))
        if not style or style in seen:
            continue
        seen.add(style)
        if cat.style_prices(style) & page["prices"] and (not chipped or chip_colour(page, style, shop, cat)):
            out.append(hat)
    return out


# ── pictures that are no hat of hers (2026-12-03, a real case: our 货盘 screenshot with two cells circled went to the hat
# index, a screenshot of the 独享款 got three look-alikes, her 抖音 settings screenshot got pillbox hats, our own listing
# picture she answered 「这款也可以」 was never counted) ──────────────────────────────────────────────────────────────

# What the notices say of such a picture (the bot shows ``picture_notes``: 「第 N 张<text>」)
HUOPAN_WHY = "是我们发的货盘截图，她圈的是哪几款我认不准"
HUOPAN_BY_HER = "是我们发的货盘截图：照她说的 {refs}"
HUOPAN_BY_ADMIN = "是我们发的货盘截图：照你回的 {nos}"
ACCOUNT_SHOT = "是她的账号截图（{ids}），不是帽子：号交给找号那一步"
RESERVED_SHOT = "是独享款的截图：{line}，没找像的款替它"
RESERVED_LIKE = "像独享款：{line}，没找像的款替它"
OURS_TAKEN = "是我们发的图，她说「{said}」：照寄"
OURS_REFUSED = "是我们发的图，她说「{said}」：不寄"
OURS_UNSAID = "是我们发的图，她引用了没说要不要：不寄（要寄回「任务 {task} {no} 编码」）"
WE_REFUSED = "我们回了她「{said}」：不寄"
# Her words quoting our picture (or ours quoting hers), review 2026-12-03: when in doubt no verdict (the notice line then
# asks the admin).  A question is none (「这款也可以吗？」「这顶有黑色吗」「这款行吗」); a weak word (好的 / 收到 / 行 / 嗯 /
# ok) only as the whole message; the main statement is the first clause (「这款可以，不要白色」 takes it: the rest is a
# colour remark); a refusal only at its start (「不要」「这款不要了」「这期安排不了」「算了」), and a clause with both a
# refusal and an acceptance in it (「可以不要」「算了还是要这个吧」) is none.
REFUSE_WORDS = re.compile(r"安排不了|安排不上|不能|不行|不可以|不要|不用|算了|没法|没办法|不考虑|不喜欢|放不出|不合适|不太")
REFUSE_MAIN = re.compile(r"^(?:这款|这个|这顶|那款|那个|那顶|这)?(?:这期|这次|暂时|先|就|还是)?"
                         r"(?:不要|不用|安排不了|安排不上|不行|不可以|算了|不考虑|不喜欢|没法|没办法|放不出|不合适)")
ACCEPT_WORDS = re.compile(r"(?<!不)可以|(?<!不)要这|就这|这个吧|这款吧|(?<!不)要了|没问题|(?<!不)要的|(?<!不)想要|也要|选这"
                          r"|(?<!不)喜欢", re.I)
WEAK_ACCEPT = ("好的", "好", "好呀", "好滴", "好哒", "好嘞", "收到", "行", "嗯", "嗯嗯", "ok", "okk", "可")
QUESTION = re.compile(r"[吗？?呢么]|要不要|行不行|可不可以|能不能|有没有|是不是")
_PARTICLES = re.compile(r"[哈呀啊啦嘛哦噢喔~～!！。.…\s]+$")
_CLAUSE = re.compile(r"[，,。；;！!\s]+")
_QUOTE_NOTES = ("（她引用", "（她那边的人引用", PICTURE_NOTE, RECORD_NOTE_HEAD)
_MARK_HEAD = re.compile(r"^(?:〔[^〕]{1,8}〕)+")
# A 货盘 cell's number as it is read off the picture: two digits standing alone, never one a price, a count or a size
# stands by (「¥399」「满30减10」「已售 23」「2件」「56cm」「12:30」「85%」, review 2026-12-03)
_HUOPAN_NO = re.compile(r"(?<![0-9.:：])(\d{2})(?![0-9.:：])")
_NOT_LABEL_BEFORE = "¥￥满减售价约共第券送"
_NOT_LABEL_AFTER = "件元个顶色折万+%cCmM号"
# A picture file a kb line names (「assets/货盘/ACE7CN秋冬货盘.jpg」, 「`ACE7CN秋冬上新.jpg`」)
_KB_PICTURE = re.compile(r"([^\s`'\"“”「」（）()<>|,，、]+\.(?:jpe?g|png|webp))", re.I)
HUOPAN_SHOWN = 12                   # 货盘 numbers a notice names at most
RESERVED_SCORE, RESERVED_PRICED, RESERVED_MARGIN = 0.6, 0.4, 0.1


def said_words(text) -> str:
    """What a line typed, as a quote's verdict reads it: its first line (the bot's quote note 「（她引用了…）」 and the
    words read off a picture off), the 〔…〕 marks before it off, 40 characters."""
    text = str(text or "").split("\n")[0]
    for head in _QUOTE_NOTES:
        at = text.find(head)
        if at >= 0:
            text = text[:at]
    return " ".join(_MARK_HEAD.sub("", text.strip()).split())[:40]


def said_verdict(text) -> str:
    """"no", "yes" or "" (no verdict: the notice asks the admin) of what a line says of the picture it quotes (its first
    line only, ``said_words``): a question none; a weak word (WEAK_ACCEPT) only as the whole message; else its first
    clause: a refusal at its start (REFUSE_MAIN) with no acceptance in it "no", an acceptance (ACCEPT_WORDS) with no
    refusal in it "yes", both or neither none."""
    said = said_words(text)
    if not said or QUESTION.search(said):
        return ""
    whole = _PARTICLES.sub("", said).casefold()
    if whole in WEAK_ACCEPT:
        return "yes"
    first = _PARTICLES.sub("", next((c for c in _CLAUSE.split(said.strip()) if c), ""))
    if not first:
        return ""
    accepts = bool(ACCEPT_WORDS.search(first))
    if REFUSE_MAIN.match(first) and not accepts:
        return "no"
    if accepts and not REFUSE_WORDS.search(first):
        return "yes"
    return ""


def quote_verdicts(lines) -> dict:
    """``{picture number: [(who, verdict, said)]}``: the bot's lines that quote a picture (``quotes``: the numbers of the
    pictures of the line they quote, the bot's ``Tasks._quoted_line``), in order, each with what it says of it."""
    out: dict = {}
    for line in lines if isinstance(lines, list) else []:
        if not isinstance(line, dict) or line.get("who") not in WHO:
            continue
        for no in line.get("quotes") or []:
            if isinstance(no, int) and not isinstance(no, bool) and no > 0:
                out.setdefault(no, []).append((line["who"], said_verdict(line.get("text")), said_words(line.get("text"))))
    return out


def her_word(verdicts: dict, no: int) -> tuple:
    """``(verdict, said)``: her (her side's) last word on picture ``no`` quoting it (``quote_verdicts``), ("", "") for
    none."""
    theirs = [q for q in verdicts.get(no) or [] if q[0] in ("her", "her_side")]
    return (theirs[-1][1], theirs[-1][2]) if theirs else ("", "")


def account_shot(words) -> list:
    """The platform ids a picture's words show with their labels (「抖音号：…」, 「UID …」, 「小红书号 …」: the D2 patterns),
    when the picture is no shop page (no ¥ price on it): ``[(kind, no)]``, a phone never; [] for any other picture.  An
    account or settings screenshot, a profile, a QR card: no hat (her ids go to the account look-up, ``typed_accounts``
    reads them off the same line)."""
    page = shop_page(words)
    if page is None or page["prices"]:
        return []
    text = unicodedata.normalize("NFKC", str(words or ""))
    out = []
    for kind, pattern in _LABELLED.items():
        for m in pattern.finditer(text):
            if not _PHONE.match(m.group(1)) and (kind, m.group(1)) not in out:
                out.append((kind, m.group(1)))
    return out


def ids_said(found: list) -> str:
    """「抖音号 …1234、UID …5678」: ids by their last four characters, never whole."""
    labels = {"xhs": "小红书号", "douyin": "抖音号", "uid": "UID"}
    return "、".join(f"{labels.get(k, '号')} …{str(no)[-4:]}" for k, no in found[:3])


def _huopan_numbers(text: str, table: set) -> list:
    """The two-digit numbers of the 货盘 table in ``text`` that stand as a cell's label: nothing of a price, a count or a
    size right before or after (spaces skipped), in the order read."""
    out = []
    for m in _HUOPAN_NO.finditer(text):
        before = text[:m.start()].rstrip()[-1:]
        after = text[m.end():].lstrip()[:1]
        if before and before in _NOT_LABEL_BEFORE or after and after in _NOT_LABEL_AFTER:
            continue
        no = f"{int(m.group(1)):02d}"
        if no in table and no not in out:
            out.append(no)
    return out


def huopan_shot(words, cat: "Catalog") -> list:
    """The 货盘 numbers a picture's words show when it is (a screenshot of) our 货盘 picture (the kb's 「货盘（11-16 版）的
    序号」 and 「上新图」 tables, ``Catalog.huopan``), review 2026-12-03: labels (a cell's number followed within a few
    characters by THAT number's short name) two of them, or one and another short name; or three short names and the page
    no single listing (a ¥ price or two and one title is a listing screenshot, never a 货盘).  ``[number]`` (the
    labels', the names', the clean numbers'), [] for any other picture."""
    if not cat.huopan or not str(words or "").strip():
        return []
    text = unicodedata.normalize("NFKC", str(words))
    flat = _norm(text)
    named = [no for no, name in sorted(cat.huopan_names.items()) if len(_norm(name)) >= 2 and _norm(name) in flat]
    labelled = [no for no in named
                if re.search(rf"(?<![0-9]){no}(?![0-9])\D{{0,6}}?{re.escape(_norm(cat.huopan_names[no]))}", flat)]
    prices = len(re.findall(r"[¥￥]\s*\d", text))
    listing = 1 <= prices <= 2
    if not (len(labelled) >= 2 or (labelled and len(named) >= 2) or (len(named) >= 3 and not listing)):
        return []
    return sorted(set(named) | set(labelled) | set(_huopan_numbers(text, set(cat.huopan))))


# ── a zoomed screenshot of ONE item of our 货盘 picture (2026-12-04, a real case; every name here is made up) ─────────
# Her side sent four phone screenshots, each a zoom of one item of the 货盘 picture the bot had sent the day before: its
# photo (or a 2×2 collage of its colours), its printed short name 「南洋某某麂皮褶边八角帽」, 「¥290 佣金 25%」, its
# colours, its size, with cut-off pieces of the neighbours (the item above's colour and style lines, the badge of the item
# below).  The OCR read the words; ``huopan_shot`` wants two 「序号 短名」 and missed it; the index guessed three wrong
# styles for two of them and the admin got 「a 像 …，b 也像 …，c 也像 …」 twice.  Now a picture whose words print exactly
# one 货盘 item's name and its price IS that item (``huopan_item``; HUOPAN_HOW, held for 「对过图」 as a 货盘 number she
# typed); the index's sure verdict that names another style is no certainty then (HUOPAN_INDEX_OFF: both asked).
HUOPAN_HOW = "货盘上的款名和价格"      # an item's ``how`` when a 货盘 item's printed name and price named its style
HUOPAN_ONE = "是我们货盘的截图：{no}「{name}」，照货盘上的款名和价格"
HUOPAN_PRICE_OFF = "截图上的款名像货盘 {no}「{name}」，价格却是 ¥{read}（货盘上是 ¥{price}），没按款名定"
HUOPAN_INDEX_OFF = "图库认成 {index}，截图上货盘的款名和价格是 {no}「{name}」"
# ... (review 2026-12-04, M3) its whole name alone, the words holding no ¥ price at all (the OCR lost it): said so, held
# the same; a name alone with a price elsewhere in the words (another shop's page whose title holds our short name) names
# nothing (NAME_ONLY: ``huopan_item``'s ``how`` then)
HUOPAN_NAME_HOW = "货盘上的款名（价格没读到）"
HUOPAN_NAME_ONE = "是我们货盘的截图：{no}「{name}」，照货盘上的款名（价格没读到）"
HUOPAN_NAME_INDEX_OFF = "图库认成 {index}，截图上货盘的款名是 {no}「{name}」（价格没读到）"
NAME_ONLY = "name only"
NAME_PART_MIN = 6                   # a part of a 货盘 name counts from this many characters (and two thirds of it) ...
NAME_NEAR_MIN = 8                   # ... one character read wrong or missed, in a name this long at least
PRICE_AFTER = 12                    # a name's price: the first ¥ price starting within this many characters after it
# (what a name and the words lose before they are compared: spaces, the separators a 货盘 line or the OCR puts in)
_NAME_DROP = re.compile(r"[\s·・•‧∙、,，。:：;；|｜/\\_\"'“”‘’()（）\[\]【】<>《》「」]+")
_WORD_PRICE = re.compile(r"¥\s*(\d{1,5}(?:\.\d{1,2})?)(?![0-9])")


def _flat_map(text) -> tuple:
    """``(flat, spaced, places)``: the words NFKC (「￥」 is 「¥」, 「％」 is 「%」) and case-folded, each run of spaces and
    separators (_NAME_DROP) one space (``spaced``: a price is read there, never glued to the next number, 「¥220 / 06」),
    and without them (``flat``: names are compared there), ``places`` each flat character's place in ``spaced``."""
    spaced = _NAME_DROP.sub(" ", unicodedata.normalize("NFKC", str(text or "")).casefold())
    places = [i for i, ch in enumerate(spaced) if ch != " "]
    return "".join(spaced[i] for i in places), spaced, places


def _name_norm(text) -> str:
    """A 货盘 name or a picture's words as they are compared (``_flat_map``'s ``flat``)."""
    return _flat_map(text)[0]


def _occurrences(needle: str, text: str) -> list:
    out, at = [], text.find(needle) if needle else -1
    while at >= 0:
        out.append(at)
        at = text.find(needle, at + 1)
    return out


def _name_spans(name: str, text: str, others: list) -> list:
    """``[(start, end, how)]`` where a 货盘 name (``_name_norm``) stands in a picture's words (``_name_norm``), the
    careful fuzzy rule of 2026-12-04: ``whole``, the whole name; else ``part``, a piece of it that keeps its start or
    its end (the screenshot cut it at an edge, the OCR lost its first or last characters), NAME_PART_MIN characters and two
    thirds of the name at least, and in NO other name of the table (the shop's names share long beginnings, 「北欧某某
    毛呢…」: such a piece names none of them); else ``near``, the whole name with one character read wrong or missed
    (NAME_NEAR_MIN characters at least).  The longest piece found wins; a name shorter than NAME_PART_MIN only whole."""
    n = len(name)
    if n < 2:
        return []
    found = [(at, at + n, "whole") for at in _occurrences(name, text)]
    if found:
        return found
    if n >= NAME_PART_MIN:
        least = max(NAME_PART_MIN, -(-2 * n // 3))
        for size in range(n - 1, least - 1, -1):
            for piece in dict.fromkeys((name[n - size:], name[:size])):
                if any(piece in other for other in others):
                    continue
                spans = [(at, at + size, "part") for at in _occurrences(piece, text)]
                if spans:
                    return spans
    if n < NAME_NEAR_MIN:
        return []
    half = n // 2
    heads, tails = _occurrences(name[:half], text), _occurrences(name[half:], text)
    out = []
    for start in sorted({*heads, *(q - half for q in tails), *(q - half + 1 for q in tails)}):
        if start < 0:
            continue
        window = text[start:start + n]
        if len(window) == n and sum(a != b for a, b in zip(window, name)) == 1:
            out.append((start, start + n, "near"))
            continue
        short = text[start:start + n - 1]
        if len(short) == n - 1 and any(name[:k] + name[k + 1:] == short for k in range(n)):
            out.append((start, start + n - 1, "near"))
    return out


def huopan_item(words, cat: "Catalog") -> dict:
    """What a picture's words say of the 货盘 items printed on it (2026-12-04): ``{"no": the one item it shows ("" for
    none), "how": how its name was read (whole / part / near; NAME_ONLY: its whole name alone), "two": [the numbers of
    two items or more], "off": [(no, the price read, its price)]}``.  An item is WHOLE when its name stands in the words
    (``_name_spans``; never a match inside another name's longer one) and the first ¥ price starting within PRICE_AFTER
    characters after it (no other name between) is its own: the table's 「售价」, else one of its style's catalogue
    prices; a name with no price read after it (or whose price nothing knows) is named only, with another price it is
    ``off``.  The item: the one item named when it is WHOLE; else, it is not ``off`` and the words hold no ¥ price at
    all (the OCR missed it), when its whole name stands there (NAME_ONLY).  Review 2026-12-04 (M3): two items named or
    more (whole, cut or one character off, priced or not): ``two`` (our 货盘 screenshot, asked as on 12-03), never one of
    them decided; a name alone with a price elsewhere in the words (another shop's page whose title holds our short
    name) names nothing.  The neighbours' fragments a zoom shows (their colour and style lines, their number badge) name
    nothing: they never count.  No 货盘 table, no words: nothing."""
    out: dict = {"no": "", "how": "", "two": [], "off": []}
    if not cat.huopan or not str(words or "").strip():
        return out
    text, spaced, places = _flat_map(words)
    names = {no: _name_norm(name) for no, name in cat.huopan_names.items() if no in cat.huopan and _name_norm(name)}
    hits = []
    for no, name in sorted(names.items()):
        others = [v for k, v in names.items() if k != no]
        hits += [(start, end, how, no) for start, end, how in _name_spans(name, text, others)]
    hits = [h for h in hits if not any(o[3] != h[3] and o[0] <= h[0] and h[1] <= o[1] and o[1] - o[0] > h[1] - h[0]
                                       for o in hits)]
    rank = {"whole": 3, "named": 2, "off": 1}
    best: dict = {}
    for start, end, how, no in hits:
        known = ({cat.huopan_prices[no]} if no in cat.huopan_prices else cat.style_prices(cat.huopan[no]))
        after = places[end - 1] + 1                  # (right after the name, in the spaced words)
        m = _WORD_PRICE.search(spaced[after:after + PRICE_AFTER + 12])
        read = price_of(m.group(1)) if m and m.start() <= PRICE_AFTER else None
        if read is not None and any(after <= places[o[0]] < after + m.start() for o in hits if o[3] != no):
            read = None                              # (another name stands between: its price)
        state = "whole" if read is not None and read in known else "off" if read is not None and known else "named"
        had = best.get(no)
        if had is None or rank[state] > rank[had["state"]] or (rank[state] == rank[had["state"]] and how == "whole"):
            best[no] = {"state": state, "how": how, "read": read, "price": min(known) if known else None}
    if len(best) >= 2:
        out["two"] = sorted(best)                    # (two items or more: which one she means is a person's, M3)
        return out
    out["off"] = [(no, b["read"], b["price"]) for no, b in sorted(best.items()) if b["state"] == "off"]
    for no, b in best.items():
        if b["state"] == "whole":
            out["no"], out["how"] = no, b["how"]
        elif b["state"] == "named" and b["how"] == "whole" and not _WORD_PRICE.search(spaced):
            out["no"], out["how"] = no, NAME_ONLY     # (no ¥ price anywhere: the OCR lost it; said so, held)
    return out


# ── a screenshot of a courier's waybill (2026-12-04, the owner: 「运单号 / 账号截图当信息读」): no hat ───────────────────
# The words read off it (PRM_PICTURE_TEXT) show a waybill as src/prm/card_waybill.py ``in_words`` reads one off a card's
# picture (a test keeps the two in step): a courier's prefix and its digits anywhere (SF + 12–15, JD / JDV… / JDX + 10–15,
# YT + 10–15), other numbers (12–15 digits, or 2–4 letters and 9–16 digits) only right after a label (运单号, 快递单号,
# 物流单号, 面单号, 单号 alone: never 订单号); never a mobile number.  A shop page (a ¥ price on it) is never one.
WAYBILL_SHOT = "是快递单的截图（{nos}），不是帽子：单号当信息记着，退样时用"
_WAYBILL_PREFIXED = re.compile(r"(?<![0-9A-Za-z])(?:SF\d{12,15}|JD(?:V[A-Za-z]?|X)?\d{10,15}|YT\d{10,15})"
                               r"(?![0-9A-Za-z])", re.I)
_WAYBILL_LABEL = re.compile(
    r"(?:(?:运|快递|物流|面)单(?:编号|号码|号)?|(?:快递|物流)(?:编号|号码|号)|(?<![一-鿿])单号)"
    r"[\s:：#＃=＝/|｜]*(?:(?:是|为)[\s:：]*)?(?:[（(][^（）()]{1,8}[）)][\s:：]*)?"
    r"(?P<v>[A-Za-z0-9](?:[ \-]?[A-Za-z0-9]){7,40})")
_WAYBILL_KNOWN = re.compile(r"^(?:SF|JD|YT)")
_WAYBILL_SHAPE = re.compile(r"^(?:SF\d{12,15}|JD(?:V[A-Z]?|X)?\d{10,15}|YT\d{10,15})$")
_WAYBILL_OTHER = re.compile(r"^(?:[A-Z]{2,4}\d{9,16}|\d{12,15})$")
_WAYBILL_PHONE = re.compile(r"^[A-Z]{0,4}(?:86)?1[3-9]\d{9}$")


def _waybill(value) -> str:
    text = re.sub(r"[\s\-]", "", str(value or "")).upper()
    if not text or _WAYBILL_PHONE.match(text):
        return ""
    return text if (_WAYBILL_SHAPE if _WAYBILL_KNOWN.match(text) else _WAYBILL_OTHER).match(text) else ""


def waybills_in(words) -> list:
    """The waybills in a picture's words, in order of their place, each once, three at most (``WAYBILL_SHOT``)."""
    text = unicodedata.normalize("NFKC", str(words or ""))
    hits = [(m.start(), _waybill(m.group(0))) for m in _WAYBILL_PREFIXED.finditer(text)]
    for m in _WAYBILL_LABEL.finditer(text):
        value = m.group("v")
        hits.append((m.start("v"), _waybill(value) or _waybill(re.split(r"[ \-]", value)[0])))
    out: list = []
    for _, got in sorted(hits, key=lambda h: h[0]):
        if got and got not in out:
            out.append(got)
    return out[:3]


def waybill_shot(words) -> list:
    """The waybills a picture's words show when it is no shop page (no ¥ price on it): a courier's screenshot, its
    numbers information (the notice says them by their last four), never a hat; [] for any other picture."""
    page = shop_page(words)
    if page is None or page["prices"]:
        return []
    return waybills_in(words)


def waybills_said(numbers: list) -> str:
    """「运单号 SF…1234」: each by its letters and its last four digits."""
    return "、".join("运单号 " + re.sub(r"\d+$", "", n)[:4] + "…" + n[-4:] for n in numbers[:3])


# ── 我们自己的退样地址 (2026-12-08, no switch: a wrong reading fixed) ─────────────────────────────────────────────
# The real case (2026-12-08): a creator's agency wrote in her group a photo of the hats, then a line with OUR OWN return
# address (the kb's 「样品要退回吗」 entry: 收件人 / 电话 / 地址, what the shop gives creators to send samples back) and an SF
# waybill: she was returning the samples.  The brain read the address as her receiver (a sample order) and 「做事」 took it
# as the receiver.  The worker knows the address (it reads the kb: ``our_return_address``); a line of hers or her side's
# that carries it (``carries_ours``) is marked for the brain (OURS_NOTE), is never a sample order's receiver
# (``prepare``), never opens a sample task (``spot``), and with a waybill of her side's is a return (plan_stage
# ``settle_ours``).  A kb without the entry (or with it reworded beyond RETURN_HEADS, or without an address): nothing is
# known, nothing changes.  The address itself is never logged, never put in an answer to the bot.
# Fix round (review 2026-12-08): the live kb has it as a LIST ITEM of 「## 6. 常见问答」 (「- **问：样品要退回吗？ / …**」, its
# nested items under it), 「地址 <…>」 with a space and 「地址：<…>」 in its example sentence: an item whose bold text names
# a RETURN_HEADS word runs to the next item of its indent or a heading; every address in it must be the same street
# (two different ones: none, ``return_address_reading`` says why).  A line carries ours only when its address IS ours:
# our street (the province, the city and the town in front taken off: ``ours_core``) followed by nothing that makes
# another place of it (a room, a door number: ``_ours_tail``), so a neighbour on our floor (「…6楼608室」) is not ours;
# spaces between the words and 「六楼」 for 「6楼」 are the same.
RETURN_HEADS = ("样品要退回", "退样", "样品退回", "退回样品", "寄回样品")
OURS_NOTE = "（这一句是我们自己的退样地址：她那边在说把样品寄回来）"
_OURS_FAKE = re.compile(r"[（(]这一句是我们自己的退样地址[^（）()]{0,40}[）)]")
OURS_STREET_MIN = 6                    # a street (``ours_core``) shorter than this is no address to go by
OURS_TEXT_MAX = 3000                   # characters of a line compared at most
OURS_TWO = "kb 里退样那一条写了两个不一样的地址，机器人不认哪一个是我们的退样地址"
_KB_HEADING = re.compile(r"^\s{0,3}(#{1,6})\s*(.+?)\s*#*\s*$")
_KB_BOLD = re.compile(r"^\s*\*\*(.+?)\*\*\s*$")
_KB_ITEM = re.compile(r"^(\s*)[-*+]\s+(.*)$")
_KB_BOLD_IN = re.compile(r"\*\*(.+?)\*\*")
_OURS_FIELDS = {
    "name": re.compile(r"收件人\s*[:：]?\s*「?([^」\n，,；;。|「]{1,30})」?"),
    "phone": re.compile(r"(?:电话|手机)(?:号码)?\s*[:：]?\s*([0-9０-９+＋\-－ ]{7,20})"),
}
_OURS_ADDRESS = re.compile(r"地址(?:\s*[:：]\s*|\s+)([^\n，,；;。|」「“”\"]{4,80})")
_OURS_PLACE = re.compile(r"\d|[省市区县镇乡路街道巷村栋幢楼层号座]")
_PROVINCES = ("北京", "天津", "上海", "重庆", "河北", "山西", "辽宁", "吉林", "黑龙江", "江苏", "浙江", "安徽", "福建",
              "江西", "山东", "河南", "湖北", "湖南", "广东", "海南", "四川", "贵州", "云南", "陕西", "甘肃", "青海",
              "台湾", "内蒙古", "广西", "西藏", "宁夏", "新疆", "香港", "澳门")
# (src/prm/retention.py's _REGION: a province with or without 省, then a city without a district, road or number in it)
_OURS_REGION = re.compile(r"^\s*(?:(?:[一-龥]{2,7}?(?:省|自治区|特别行政区)|(?:" + "|".join(_PROVINCES) + r")(?![省市]))"
                          r"(?:\s*(?:(?![区县旗路街巷号])[一-龥]){2,7}?(?:市|自治州|地区|盟))?"
                          r"|(?:(?![区县旗路街巷号])[一-龥]){2,7}?(?:市|自治州|地区|盟))?")
_OURS_AREA = re.compile(r"^[一-龥]{1,8}?(?:区|县|旗|镇|乡|街道)")
_CN_DIGITS = {"零": 0, "〇": 0, "一": 1, "二": 2, "两": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
_CN_NUMBER = re.compile(r"[零〇一二两三四五六七八九十]{1,3}(?=[楼栋号层座幢单室])")
_OURS_ROOM = re.compile(r"\d|[室号房]|单元")


def _cn_number(m: re.Match) -> str:
    """「六」 → 6, 「十二」 → 12, 「二十」 → 20 (before 楼 / 栋 / 号 …); anything else as it was."""
    text = m.group(0)
    if "十" not in text:
        return "".join(str(_CN_DIGITS[c]) for c in text) if all(c in _CN_DIGITS for c in text) else text
    tens, _, ones = text.partition("十")
    if (tens and tens not in _CN_DIGITS) or (ones and ones not in _CN_DIGITS):
        return text
    return str((_CN_DIGITS[tens] if tens else 1) * 10 + (_CN_DIGITS[ones] if ones else 0))


def _ours_norm(text) -> str:
    """Text as an address is compared: NFKC, no case, Chinese numerals before 楼 / 栋 / 号 … as digits."""
    return _CN_NUMBER.sub(_cn_number, unicodedata.normalize("NFKC", str(text or "")).casefold())


def ours_core(address) -> str:
    """Our street as ``carries_ours`` looks for it: the province, the city and the town / district in front taken off
    (the town only when enough is left), no white space, no punctuation, ``_ours_norm``."""
    text = _ours_norm(address).strip()
    text = text[_OURS_REGION.match(text).end():].strip()
    flat = "".join(ch for ch in text if not ch.isspace() and not unicodedata.category(ch).startswith("P"))
    area = _OURS_AREA.match(flat)
    if area and len(flat) - area.end() >= OURS_STREET_MIN:
        flat = flat[area.end():]
    return flat


def ours_street(address) -> str:
    """(the name of before) ``ours_core``."""
    return ours_core(address)


def _return_sections(text: str) -> list:
    """The kb's parts about sending samples back: a heading (markdown, or a bold line) that names one of RETURN_HEADS,
    to the next heading of its level or higher; a list item whose bold text names one (the live kb: 「- **问：样品要退回吗？
    …**」 under 「## 6. 常见问答」), with its nested items, to the next item of its indent or less, or a heading."""
    lines, out = str(text or "").split("\n"), []
    current, level, indent = None, 0, -1
    for line in lines:
        m = _KB_HEADING.match(line)
        bold = None if m else _KB_BOLD.match(line)
        title, depth = (m.group(2), len(m.group(1))) if m else ((bold.group(1), 7) if bold else (None, 0))
        item = _KB_ITEM.match(line)
        if current is not None:
            ends = (title is not None and (indent >= 0 or depth <= level)) or (
                indent >= 0 and item is not None and len(item.group(1).expandtabs()) <= indent)
            if not ends:
                current.append(line)
                continue
            out.append("\n".join(current))
            current = None
        if title is not None and any(word in title for word in RETURN_HEADS):
            current, level, indent = [], depth, -1
        elif item is not None and any(any(word in b for word in RETURN_HEADS) for b in _KB_BOLD_IN.findall(item.group(2))):
            current, level, indent = [item.group(2)], 0, len(item.group(1).expandtabs())
    if current is not None:
        out.append("\n".join(current))
    return out


def return_address_reading(texts) -> tuple:
    """``(ours, "")`` from the kb's texts (``kb_texts``): ``{"name", "phone", "address", "street"}`` of the first part about
    sending samples back that writes an address (「地址：…」 or 「地址 …」; ``street``: ``ours_core``), every address it
    writes the same street; ``(None, why)``: two different ones (OURS_TWO); ``(None, "")``: no such part, no address in
    it, a street too short to go by."""
    for text in texts or ():
        for section in _return_sections(text):
            values = [v.strip() for v in _OURS_ADDRESS.findall(section) if _OURS_PLACE.search(v)]
            cores = [ours_core(v) for v in values]
            kept = [(v, c) for v, c in zip(values, cores) if len(c) >= OURS_STREET_MIN]
            if not kept:
                continue
            if len({c for _, c in kept}) > 1:
                return None, OURS_TWO
            got = {key: (rx.search(section).group(1).strip() if rx.search(section) else "")
                   for key, rx in _OURS_FIELDS.items()}
            return {**got, "address": kept[0][0], "street": kept[0][1]}, ""
    return None, ""


def our_return_address(texts) -> Optional[dict]:
    """Our own return address from the kb's texts (``return_address_reading``), or None."""
    return return_address_reading(texts)[0]


def _run(text: str) -> str:
    """The characters of ``text`` up to white space or punctuation."""
    out = []
    for ch in text:
        if ch.isspace() or unicodedata.category(ch)[0] in "PS":
            break
        out.append(ch)
    return "".join(out)


def _ours_tail(after: str) -> bool:
    """Does what follows our street in a line make another place of it (``carries_ours``)?  The run of characters right
    after it (to white space or punctuation) with a digit or 室 / 号 / 房 / 单元 (「6楼608室」), or, after a space, a word
    that is a room (「6楼 608室」, 「6楼 608」); punctuation, a name, 「电梯口左边」, 「（麻烦送上楼）」: no."""
    attached = _run(after)
    if attached:
        return bool(_OURS_ROOM.search(attached))
    if not after[:1].isspace():
        return False
    word = _run(after.lstrip())
    return bool(re.fullmatch(r"[a-z]?\d{1,4}(?:室|房|号|单元)?|.*(?:室|房|单元)", word))


def carries_ours(text, ours) -> bool:
    """Does ``text`` (a line, an address piece, a receiver written out) carry our return address
    (``our_return_address``)?  Our street (``ours_core``) is in it, white space between its words allowed, and is not
    followed by a room or door number that makes another place of it (``_ours_tail``: a neighbour on our floor).  The
    province, the city and the town in front never decide; 「六楼」 is 「6楼」."""
    core = str((ours or {}).get("street") or "") if isinstance(ours, dict) else ""
    if len(core) < OURS_STREET_MIN or not text:
        return False
    norm = _ours_norm(str(text)[:OURS_TEXT_MAX])
    keep = [(i, ch) for i, ch in enumerate(norm) if not ch.isspace()]
    compact = "".join(ch for _, ch in keep)
    at = compact.find(core)
    while at >= 0:
        end = keep[at + len(core) - 1][0] + 1
        if not _ours_tail(norm[end:]):
            return True
        at = compact.find(core, at + 1)
    return False


OURS_RECEIVER_NOTE = "收件：她那边发的是我们自己的退样地址（kb 里写的寄回地址），不是她的收件人：收件还缺"


def ours_receiver(receiver, lines, ours) -> bool:
    """Is the receiver the extraction found our own return address (``prepare``, 2026-12-08): the receiver written out
    (province, city, district, address) carries it, or the line it was taken from (``line``: its first characters,
    the extraction's) is a line of hers or her side's that does?  False without ``ours`` or a receiver."""
    if not ours or not isinstance(receiver, dict):
        return False
    whole = "".join(str(receiver.get(k) or "") for k in ("province", "city", "district", "address"))
    if carries_ours(whole, ours):
        return True
    start = _flat(receiver.get("line"))[:8]
    return bool(start) and any(line["who"] in ("her", "her_side") and start in _flat(line["text"])
                               and carries_ours(line["text"], ours) for line in clean_lines(lines, PREPARE_LINES))


# (fix round 2026-12-08: a waybill of hers for the brain's return is only a courier's prefix or a number after a waybill
# label, as ``waybills_in`` reads them: never a bare number (her UID, an ID), never one right after these words)
_NOT_WAYBILL = re.compile(r"(?:uid|id|抖音号|小红书号|账号|订单)\s*[:：#=]?\s*(?:是|为)?\s*$", re.I)


def waybills_typed(text, ours_out=()) -> list:
    """The waybills of a line (the brain's return, plan_stage ``settle_ours``): ``waybills_in``'s kind only (a courier's
    prefix: SF / JD / YT; a number right after 运单号 / 快递单号 / 物流单号 / 面单号 / 单号), never one right after UID / ID /
    抖音号 / 小红书号 / 账号 / 订单, never one of ``ours_out`` (our own waybills to her); each once, five at most."""
    text = unicodedata.normalize("NFKC", str(text or ""))
    hits = [(m.start(), _waybill(m.group(0))) for m in _WAYBILL_PREFIXED.finditer(text)]
    for m in _WAYBILL_LABEL.finditer(text):
        value = m.group("v")
        hits.append((m.start("v"), _waybill(value) or _waybill(re.split(r"[ \-]", value)[0])))
    ours_out = {str(w).upper() for w in ours_out or ()}
    out: list = []
    for at, got in sorted(hits, key=lambda h: h[0]):
        if got and got not in out and got not in ours_out and not _NOT_WAYBILL.search(text[max(0, at - 12):at]):
            out.append(got)
    return out[:5]


def _grams(text) -> set:
    t = _norm(text).replace("ace7cn", "")
    return {t[i:i + 2] for i in range(len(t) - 1)}


def reserved_listings(cat: "Catalog", reserved: Optional[Callable], ids: list) -> tuple:
    """``(kept, others)``: the catalogue's listings whose every SKU (or the product itself) is a 独享款 she may not have
    (``reserved``: the worker's ``platforms.reserved_hat``), each ``{"title", "line", "prices"}``; ``others`` the titles of
    the rest (``[(title grams)]``).  ``([], [])`` without ``reserved``."""
    if reserved is None:
        return [], []
    kept, others = [], []
    for (shop, item_id), it in cat.items.items():
        title = str(it.get("title") or "")
        codes = [str(s.get("code") or "").upper() for s in it.get("skus") or [] if isinstance(s, dict)]
        codes = [c for c in codes if CODE.match(c)]
        lines = [reserved(c, style_of(c), item_id, ids) for c in codes] or [reserved("", "", item_id, ids)]
        if lines and all(lines):
            prices = {price_of(s.get("price")) for s in it.get("skus") or [] if isinstance(s, dict)}
            prices = {p for p in prices | {price_of(it.get("price"))} if p is not None}
            styles = {style_of(c) for c in codes}
            # (said by its style when the entry keeps the whole style: a screenshot shows one colour, the lock is all)
            line = (reserved("", styles.pop(), item_id, ids) if len(styles) == 1 else "") or lines[0]
            kept.append({"title": title, "line": line, "prices": prices, "grams": _grams(title)})
        elif title:
            others.append(_grams(title))
    return kept, others


def reserved_shot(words, kept: list, others: list) -> str:
    """The 独享款 line (``reserved_hat``'s) of a screenshot of a reserved listing (its title read off the picture, the
    price on it said too), "" for any other.  A title counts by its character pairs found in the words: RESERVED_SCORE of
    them (RESERVED_PRICED when the page's ¥ price is that listing's), and RESERVED_MARGIN more than any listing that is not
    reserved (the shop's titles look alike: a near tie is no proof)."""
    page = shop_page(words)
    if page is None or not kept:
        return ""
    have = _grams(words)
    best, best_score = None, 0.0
    for k in kept:
        if len(k["grams"]) < 4:
            continue
        score = len(k["grams"] & have) / len(k["grams"])
        need = RESERVED_PRICED if k["prices"] & page["prices"] else RESERVED_SCORE
        if score >= need and score > best_score:
            best, best_score = k, score
    if best is None:
        return ""
    rival = max((len(g & have) / len(g) for g in others if len(g) >= 4), default=0.0)
    return best["line"] if best_score >= rival + RESERVED_MARGIN else ""


# 2026-12-07 (the owner: on the PC about half of the pictures came out right, Claude on the Mac nearly all of them).
# Measured over the PC's 16 tasks: every style the stage decided was right; what it missed was pictures not on the PC and
# screenshots of our own item pages whose style was not among the index's candidates, though the item's title was printed
# on them (Claude reads that title).  The title of one of our listings read off a picture names its style
# (``title_shot``): checked on five real 淘宝 screenshots read by OCR, the title's pairs found 0.89–0.96 of them, the
# next style's at most 0.48.  Held for 「对过图」 as any hat the index is not sure of; the index sure of another style is
# no certainty (both for a person); a style her shop does not sell is said.
TITLE_HOW = "截图上的商品标题"          # an item's ``how`` when the title printed on a screenshot named its style
TITLE_SCORE = 0.75                    # the share of a title's character pairs (the brand aside) found in the words
TITLE_MARGIN = 0.3                    # ... and this much more than any other style's best title
TITLE_MIN_GRAMS = 8                   # a title of fewer pairs never names a style
TITLE_INDEX_OFF = "截图上的商品标题是 {style}「{name}」，图库却认成 {index}"
TITLE_NOT_SOLD = "截图上的商品标题是 {style}「{name}」，可她那个平台的店里没在卖这一款"
TITLE_TWO = "截图上有两款的标题（{styles}），认不准是哪一款"
_TITLES: dict = {}                    # {"key": (entries.json, mtime, size), "rows": [(style, title)]}


def read_titles(hat_index) -> list:
    """The hat index's listing titles of one style each (entries.json's ``shop`` rows: 抖店, 小红书 and 淘宝): ``[(style,
    title)]``, the style by the listing's codes (``style_of``); read again when the file changes; [] without one."""
    try:
        path = Path(str(hat_index)) / "entries.json"
        st = path.stat()
        key = (str(path), st.st_mtime, st.st_size)
        if _TITLES.get("key") == key:
            return _TITLES["rows"]
        rows = []
        for r in json.loads(path.read_text(encoding="utf-8")):
            if not isinstance(r, dict) or r.get("kind") != "shop" or not r.get("title"):
                continue
            styles = {style_of(c) for c in r.get("codes") or [] if isinstance(c, str)}
            styles.discard("")
            if len(styles) == 1:
                rows.append((styles.pop(), " ".join(str(r["title"]).split())))
        _TITLES.update(key=key, rows=rows)
        return rows
    except (OSError, ValueError, TypeError):
        return []


def title_shot(words, cat: "Catalog") -> dict:
    """The title of one of our listings read off a picture (``words``: the bot's 「图里的字」): ``{"style", "name",
    "score"}`` when exactly one style's title has TITLE_SCORE of its character pairs in the words and TITLE_MARGIN more
    than any other style's; ``{"two": [styles]}`` when two styles' titles both reach TITLE_SCORE (a screenshot of a list:
    no style); ``{}`` else (no words, no title of ours, a near tie)."""
    if not str(words or "").strip():
        return {}
    have = _grams(words)
    scores = []
    for style, titles in cat.title_rows().items():
        best = max(((len(g & have) / len(g), t) for g, t in titles if len(g) >= TITLE_MIN_GRAMS),
                   default=(0.0, ""))
        if best[0] > 0:
            scores.append((best[0], style, best[1]))
    scores.sort(key=lambda s: -s[0])
    over = [s for s in scores if s[0] >= TITLE_SCORE]
    if len(over) >= 2:
        return {"two": [s[1] for s in over[:3]]}
    if not over:
        return {}
    second = scores[1][0] if len(scores) > 1 else 0.0
    if over[0][0] - second < TITLE_MARGIN:
        return {}
    score, style, title = over[0]
    return {"style": style, "name": _title_name(title), "score": round(score, 2)}


def _title_name(title: str) -> str:
    """A listing title said short: its first part without the brand (「ACE7CN 日本小众慵懒翻檐信封帽 灯芯绒…」 ->
    「日本小众慵懒翻檐信封帽」), at most 16 characters."""
    parts = [p for p in re.sub(r"ace7cn", " ", unicodedata.normalize("NFKC", str(title or "")), flags=re.I).split() if p]
    return (parts[0] if parts else str(title or ""))[:16]


def huopan_pictures(workspace, cat: "Catalog") -> set:
    """The sha256 of the kb's 货盘 / 上新 pictures on this PC (review 2026-12-03): the files under the workspace's
    ``assets/`` the kb names (``Catalog.huopan_files``) and every picture in ``assets/货盘/``; set() when none."""
    import hashlib
    out: set = set()
    root = Path(str(workspace)) / "assets"
    try:
        found = [p for p in root.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_SUFFIXES
                 and (p.name.casefold() in cat.huopan_files or p.parent.name == "货盘")]
    except OSError:
        return out
    for p in found[:50]:
        try:
            out.add(hashlib.sha256(p.read_bytes()).hexdigest())
        except OSError:
            continue
    return out


def picture_places(rels: list, lines, pictures=None) -> dict:
    """The job's pictures (``rels``: where the worker saved each of the job's files, in the job's order; a picture by its
    suffix, PICTURE_SUFFIXES) as ``{rel: {"no": its number, "words": what the bot read off it}}``.  ``pictures`` (the
    bot's ``meta.pictures``, 2026-12-01): each picture's number for the task's life (``no``) and where it is: ``file``
    its place among the job's files, ``line`` the line that brought it; the bot's numbers are the only ones then (a
    picture fetched later never moves another's).  Without it (an older bot) a picture's number is its place among the
    job's pictures.  The words: a line that brought one picture has that picture's words (``picture_words``; the bot's
    ``meta.lines`` say how many of the job's files each line brought, ``files``); a job whose lines do not add up to its
    files has none."""
    lines = lines if isinstance(lines, list) else []
    if isinstance(pictures, list):
        slots = [p for p in pictures if isinstance(p, dict) and isinstance(p.get("no"), int)
                 and not isinstance(p.get("no"), bool) and p["no"] > 0]
        per_line: dict = {}
        for p in slots:
            per_line[p.get("line")] = per_line.get(p.get("line"), 0) + 1
        out = {}
        for p in slots:
            f, i = p.get("file"), p.get("line")
            if not isinstance(f, int) or isinstance(f, bool) or not 0 <= f < len(rels):
                continue
            line = lines[i] if isinstance(i, int) and not isinstance(i, bool) and 0 <= i < len(lines) else {}
            text = str(line.get("text") or "") if isinstance(line, dict) and per_line.get(i) == 1 else ""
            out[str(rels[f])] = {"no": p["no"], "words": picture_words(text), **picture_flags(p)}
        return out
    owners: list = []
    for line in lines:
        n = line.get("files") if isinstance(line, dict) else None
        if isinstance(n, int) and not isinstance(n, bool) and n > 0:
            owners += [str(line.get("text") or "") if n == 1 else ""] * n
    if len(owners) != len(rels):
        owners = [""] * len(rels)
    out, no = {}, 0
    for rel, text in zip(rels, owners):
        if Path(str(rel)).suffix.lower() not in PICTURE_SUFFIXES:
            continue
        no += 1
        out[str(rel)] = {"no": no, "words": picture_words(text)}
    return out


def absent_pictures(pictures, task: int, cap: int) -> list:
    """The bot's numbered pictures (``meta.pictures``) that are no file of the job, each a photo entry ``prepare`` asks
    about by its number (2026-12-01): one not on this PC (``lost``: LOST_WHY, 「任务 T 好了」 once it is opened in the PC's
    WeChat), one past the job's files (``left``: LEFT_OUT_WHY, ``cap`` the job's files)."""
    out = []
    for p in pictures if isinstance(pictures, list) else []:
        if not isinstance(p, dict) or not isinstance(p.get("no"), int) or isinstance(p.get("no"), bool) or p["no"] <= 0:
            continue
        if p.get("lost") is True:
            out.append({"no": p["no"], "name": "", "hats": [], "error": "lost", "lost": True,
                        "why": (LOST_TRIED_WHY if p.get("tried") is True else LOST_WHY).format(task=task),
                        **picture_flags(p)})
        elif p.get("left") is True:
            out.append({"no": p["no"], "name": "", "hats": [], "error": "left out", "why": LEFT_OUT_WHY.format(n=cap),
                        **picture_flags(p)})
    return out


def picture_flags(p: dict) -> dict:
    """What the bot's picture table says of a picture besides its number and place (2026-12-03): ``ours`` (a picture we
    sent, by the bot or by hand; only one she quoted comes), ``huopan`` (the bot sent it as its 货盘 picture).  {} for a
    picture of theirs (as before)."""
    out = {}
    if p.get("ours") is True:
        out["ours"] = True
    if p.get("huopan") is True:
        out["huopan"] = True
    return out


def place_photos(photos: list, places: dict, failed: list, left, cap: int, absent: Optional[list] = None) -> list:
    """This job's photo entries (draft_context's, ``now``) as ``prepare`` takes them (2026-11-28): each with its number
    and its words (``places``: ``picture_places``), by number.  A picture of the job with no entry is one all the same,
    never left out: the worker did not fetch its file (``failed``: its place), the index cannot read its kind (a GIF:
    UNREADABLE_WHY, 2026-12-01) or did not get it (NOT_MATCHED).  ``absent`` (``absent_pictures``: the bot numbered
    them) are the pictures that are no file of the job; without it (an older bot) the pictures the bot could not fit in
    the job (``left``: its ``meta.left_out``; ``cap``: how many files the job had) come after the last one, LEFT_OUT_MAX
    at most (the last one says how many more).  An entry the places do not know (none should be) is numbered after
    them."""
    rest = [e for e in photos or [] if isinstance(e, dict)]
    out = []
    for rel, place in sorted(places.items(), key=lambda kv: kv[1]["no"]):
        entry = next((e for e in rest if str(e.get("rel")) == rel), None)
        suffix = Path(rel).suffix.lower()
        if entry is not None:
            rest.remove(entry)
        elif rel in failed:
            entry = {"rel": rel, "name": Path(rel).name, "hats": [], "error": "not fetched", "why": NOT_FETCHED_WHY}
        elif suffix not in IMAGE_SUFFIXES:
            entry = {"rel": rel, "name": Path(rel).name, "hats": [], "error": "unreadable",
                     "why": UNREADABLE_WHY.format(suffix=suffix or "没有后缀")}
        else:
            entry = {"rel": rel, "name": Path(rel).name, "hats": [], "error": NOT_MATCHED}
        out.append({**entry, **place})
    no = max([p["no"] for p in places.values()] + [int(a["no"]) for a in absent or []], default=0)
    for entry in rest:
        no += 1
        out.append({**entry, "no": no})
    if absent is not None:
        return sorted(out + [dict(a) for a in absent], key=lambda e: e["no"])
    left = left if isinstance(left, int) and not isinstance(left, bool) and left > 0 else 0
    for k in range(min(left, LEFT_OUT_MAX)):
        more = left - LEFT_OUT_MAX if k == LEFT_OUT_MAX - 1 and left > LEFT_OUT_MAX else 0
        out.append({"no": no + k + 1, "name": "", "hats": [], "error": "left out",
                    "why": LEFT_OUT_WHY.format(n=cap) + (f"，后面还有 {more} 张也没带上" if more else "")})
    return out


def typed_text(lines) -> str:
    """What was typed in the lines, ours too (2026-12-01: 「老师要米色吗」 → 「要的」 named 米色 though she typed no colour):
    each line up to the first note the bot added to it (PICTURE_NOTE, RECORD_NOTE_HEAD): what it read off a picture is
    no word typed."""
    out = []
    for line in clean_lines(lines, PREPARE_LINES):
        text = line["text"]
        for head in (PICTURE_NOTE, RECORD_NOTE_HEAD):
            at = text.find(head)
            if at >= 0:
                text = text[:at]
        out.append(text)
    return " ".join(out)


def read_text(lines) -> str:
    """The words the bot read off the pictures in the lines: each line from the first note it added (PICTURE_NOTE,
    RECORD_NOTE_HEAD) on; "" when it read none (PRM_PICTURE_TEXT off, on the Mac, nothing on them)."""
    out = []
    for line in clean_lines(lines, PREPARE_LINES):
        at = min((i for i in (line["text"].find(h) for h in (PICTURE_NOTE, RECORD_NOTE_HEAD)) if i >= 0), default=-1)
        if at >= 0:
            out.append(line["text"][at:])
    return " ".join(out)


def only_read(word, lines) -> bool:
    """Did the extraction take ``word`` (a colour or a style she named, as it copied it) only from the words the bot read
    off her pictures (2026-11-28: a screenshot's 「均码 米色」 is the colour of that picture's hat, never of every one)?
    Its letters (a trailing 色 / 的 aside) are in those words (``read_text``) and in nothing typed in the conversation,
    ours included (``typed_text``).  Lines with no such words: never (the extraction as before)."""
    flat = _flat(word)
    stem = re.sub(r"[色的]+$", "", flat) or flat
    read = _flat(read_text(lines))
    return bool(stem and read) and stem in read and stem not in _flat(typed_text(lines))


class Catalog:
    """The shop's products (kb/products.json, ``platforms.load_catalog``): code -> its listings; the colour names (the hat
    index's skus.json when there is one, else the 小红书 SKU names, else the SKU name's first word); the 货盘 numbers of
    the kb tables 「货盘（11-16 版）的序号」 / 「上新图（11-16 版）的序号」."""

    def __init__(self, catalog: Optional[dict], skus: Optional[dict] = None, kb_texts: tuple = (),
                 titles: Optional[list] = None):
        self.by_code: dict = {}
        self.items: dict = {}
        # (2026-12-07: listing titles of one style each the hat index keeps, ``read_titles``: its 淘宝 listings too, which
        # the catalogue has not; ``title_rows`` reads them with the catalogue's own)
        self.index_titles: list = [(str(s), str(t)) for s, t in titles or () if s and t]
        self._title_rows: Optional[dict] = None
        parts = (catalog or {}).get("platforms") if isinstance(catalog, dict) else None
        for shop in ("xhs", "dy"):
            part = parts.get(shop) if isinstance(parts, dict) else None
            for it in (part or {}).get("items") or [] if isinstance(part, dict) else []:
                if not isinstance(it, dict):
                    continue
                self.items[(shop, str(it.get("id")))] = it
                for s in it.get("skus") or []:
                    code = str((s or {}).get("code") or "").upper() if isinstance(s, dict) else ""
                    if CODE.match(code):
                        self.by_code.setdefault(code, []).append(
                            {"shop": shop, "item_id": str(it.get("id")), "sku_id": str(s.get("id")),
                             "name": str(s.get("name") or ""), "title": str(it.get("title") or ""),
                             # (the SKU's price as the catalogue writes it, yuan, else its product's: a shop page
                             # screenshot's ¥ price is compared with it, ``style_prices``)
                             "price": price_of(s.get("price")) or price_of(it.get("price"))})
        self.colour: dict = {}
        for rows in (skus or {}).values() if isinstance(skus, dict) else []:
            for r in rows if isinstance(rows, list) else []:
                if isinstance(r, dict) and r.get("code"):
                    c = re.sub(r"^颜色[:：]", "", str(r.get("colour") or "")).strip()
                    if c:
                        self.colour[str(r["code"]).upper()] = c
        for code, rows in self.by_code.items():
            if code in self.colour:
                continue
            for r in rows:
                name = r["name"]
                if r["title"] and name.startswith(r["title"]):
                    name = name[len(r["title"]):]
                word = re.split(r"[\s,，;；/]+", name.strip())[0] if name.strip() else ""
                word = re.sub(r"^颜色[:：]", "", word)
                if word and not re.fullmatch(r"[A-Za-z0-9\-]+", word):
                    self.colour[code] = word
                    break
        # (each part's last sync, ``stale``: when it was, if it went; the whole catalogue's time when a part has none)
        whole = catalog.get("synced_at") if isinstance(catalog, dict) else None
        self.synced = {}
        for shop in ("xhs", "dy"):
            part = parts.get(shop) if isinstance(parts, dict) else None
            if isinstance(part, dict):
                at = next((t for t in (part.get("synced_at"), whole)
                           if isinstance(t, (int, float)) and not isinstance(t, bool) and t > 0), None)
                self.synced[shop] = (at, part.get("ok") is not False)
        self.huopan: dict = {}
        self.huopan_names: dict = {}
        # (the price the table's 4th column 「售价（元）」 prints for a number, as on the 货盘 picture: 2026-12-04, a zoomed
        # screenshot of one 货盘 item names it by its printed name and price, ``huopan_item``; an older table has none)
        self.huopan_prices: dict = {}
        # (the kb's 货盘 / 上新 picture files, by their names as a kb line about them writes them: the bot's own picture of
        # one she quotes is our 货盘, review 2026-12-03)
        self.huopan_files: set = set()
        for text in kb_texts:
            self._read_kb(text)

    def sells(self, style: str, shop: Optional[str] = None) -> bool:
        return bool(self.style_codes(style, shop))

    def title_rows(self) -> dict:
        """{style: [(the title's character pairs, the title)]}: every listing title that names ONE style (a listing that
        sells two styles names neither), the catalogue's (its SKUs' codes) and the hat index's (``index_titles``), each
        title once a style; read once."""
        if self._title_rows is None:
            rows: dict = {}
            pairs = []
            for it in self.items.values():
                styles = {style_of(s.get("code")) for s in it.get("skus") or [] if isinstance(s, dict)}
                styles.discard("")
                if len(styles) == 1:
                    pairs.append((styles.pop(), str(it.get("title") or "")))
            for style, title in [*pairs, *self.index_titles]:
                title = " ".join(title.split())
                if not title or any(t == title for _, t in rows.get(style, [])):
                    continue
                rows.setdefault(style, []).append((_grams(title), title))
            self._title_rows = rows
        return self._title_rows

    def style_codes(self, style: str, shop: Optional[str] = None) -> list:
        out = {c for c, rows in self.by_code.items()
               if style_of(c) == style and (shop is None or any(r["shop"] == shop for r in rows))}
        return sorted(out, key=lambda c: (CODE.match(c).group(2), c))

    def style_colours(self, style: str, shop: Optional[str] = None) -> dict:
        """{colour name: [codes]} of a style a shop sells (one colour's sizes together)."""
        out: dict = {}
        for code in self.style_codes(style, shop):
            out.setdefault(self.colour.get(code) or f"颜色{CODE.match(code).group(2)}", []).append(code)
        return out

    def colour_by_word(self, style: str, word: str, shop: Optional[str] = None) -> Optional[str]:
        """3.5 rule 1: her colour word -> exactly one catalogue colour of the style (the name itself, else one root of
        COLOUR_ROOTS: 「棕」 -> 咖啡 / 棕 / 巧克力 / 焦糖 / 驼 when only one of them is there), else None."""
        options = self.style_colours(style, shop)
        w = _norm(word).replace("色", "")
        if not w:
            return None
        exact = [c for c in options if _norm(c).replace("色", "") == w]
        if len(exact) == 1:
            return exact[0]
        roots = COLOUR_ROOTS.get(w) or next((v for k, v in COLOUR_ROOTS.items() if k in w), (w,))
        hits = [c for c in options if any(r in c for r in roots)]
        return hits[0] if len(hits) == 1 else None

    def listing(self, code: str, shop: str) -> Optional[dict]:
        rows = [r for r in self.by_code.get(str(code).upper(), []) if r["shop"] == shop]
        return rows[0] if rows else None

    def stale(self, now: Optional[float] = None) -> str:
        """Why the catalogue's prices settle nothing now (2026-12-01, the screenshot cells' rule, STALE_HOURS): a part
        whose last sync failed, not known when, or longer ago than that; "" when every part is fresh (or none read)."""
        now = time.time() if now is None else float(now)
        for shop, (at, ok) in sorted(self.synced.items()):
            name = "小红书" if shop == "xhs" else "抖店"
            if not ok:
                return f"商品目录的{name}上次没同步成功"
            if at is None:
                return f"不知道商品目录的{name}哪天同步的"
            if now - float(at) > STALE_HOURS * 3600:
                return f"商品目录的{name}{int((now - float(at)) // 86400)} 天没同步了"
        return ""

    def style_prices(self, style: str) -> set:
        """The prices the shop's listings of a style sell its SKUs at, on any platform (a screenshot of a 小红书 page and
        her 抖音 account: the 小红书 listing's price): ``{Decimal}``."""
        return {r["price"] for code in self.style_codes(style) for r in self.by_code.get(code) or [] if r.get("price")}

    def colour_words(self, style: str, shop: Optional[str] = None) -> dict:
        """{colour name: words} of a style's colours (``style_colours``), each colour's words the ones that tell it from
        the style's other colours: its name with and without 色, and the words of its SKUs' names in the catalogue with
        the listing's title, the sizes and the shipping promises taken out (「<标题> 白色 均码 7天内发货」 -> 白色, 「均码黑色」
        -> 黑色).  A word two colours share (「手工装饰每顶样式不固定」 on all of them) is neither's."""
        words: dict = {}
        for name, codes in self.style_colours(style, shop).items():
            mine = {name, name[:-1] if name.endswith("色") and len(name) > 1 else name + "色"}
            for code in codes:
                for r in self.by_code.get(code) or []:
                    mine.update(_spec_words(r["name"], r["title"]))
            words[name] = {w for w in mine if w}
        shared = {w for name in words for w in words[name] if sum(w in other for other in words.values()) > 1}
        return {name: sorted(ws - shared, key=lambda w: (-len(w), w)) for name, ws in words.items()}

    def title_of(self, style: str) -> str:
        for code in self.style_codes(style):
            rows = self.by_code.get(code) or []
            if rows and rows[0]["title"]:
                return " ".join(rows[0]["title"].split())[:30]
        return style

    def _read_kb(self, text: str) -> None:
        for line in text.splitlines():
            if "货盘" in line or "上新" in line:
                for m in _KB_PICTURE.finditer(line):
                    self.huopan_files.add(Path(m.group(1)).name.casefold())
        sec_ids: dict = {}
        for m in re.finditer(r"^### (3\.\d+) .*?$(.*?)(?=^### |^## |\Z)", text, re.S | re.M):
            sec_ids[m.group(1)] = re.findall(r"(?:抖店商品|小红书商品) `([0-9A-Za-z]+)`", m.group(2))
        for block in re.finditer(r"\*\*(货盘（11-16 版）的序号|上新图（11-16 版）的序号)[：:]?\*\*.*?\n\n(.*?)(?:\n\n|\Z)",
                                 text, re.S):
            for row in re.finditer(r"^\| (\d{2}) \| (3\.\d+) \| ([^|]+) \|(?: *([0-9]{1,5}(?:\.[0-9]{1,2})?) *\|)?",
                                   block.group(2), re.M):
                no, sec, name, price = row.groups()
                for item_id in sec_ids.get(sec, []):
                    style = ""
                    for shop in ("dy", "xhs"):
                        it = self.items.get((shop, item_id))
                        styles = {style_of(s.get("code")) for s in (it or {}).get("skus") or [] if isinstance(s, dict)}
                        styles.discard("")
                        if len(styles) == 1:
                            style = styles.pop()
                            break
                    if style:
                        self.huopan[no] = style
                        self.huopan_names[no] = name.strip()
                        if price_of(price) is not None:
                            self.huopan_prices[no] = price_of(price)
                        break

    def huopan_no(self, ref: str) -> str:
        """The 货盘 number a reference of hers names (its number, else the short name it is), "" for none."""
        m = re.search(r"(?<!\d)(\d{1,2})(?!\d)", unicodedata.normalize("NFKC", str(ref or "")))
        if m and f"{int(m.group(1)):02d}" in self.huopan:
            return f"{int(m.group(1)):02d}"
        r = _norm(ref)
        hits = [no for no, name in self.huopan_names.items()
                if r and (_norm(name) == r or (len(r) >= 6 and r in _norm(name)))]
        return hits[0] if len(hits) == 1 else ""

    def huopan_ref(self, ref: str) -> str:
        """「02」「2号」「第 3 款」「货盘02」 -> the style of that 货盘 number (11-16 numbering), else ""."""
        m = re.search(r"(?<!\d)(\d{1,2})(?!\d)", unicodedata.normalize("NFKC", str(ref or "")))
        return self.huopan.get(f"{int(m.group(1)):02d}", "") if m else ""

    def name_ref(self, ref: str) -> str:
        r = _norm(ref)
        hits = [no for no, name in self.huopan_names.items() if r and (_norm(name) == r or (len(r) >= 6 and r in _norm(name)))]
        return self.huopan.get(hits[0], "") if len(hits) == 1 else ""

    def code_ref(self, ref: str) -> str:
        """A product code in her words (「A7260727023」, 「A7260727023C-F」) -> its style when the shop sells it."""
        m = re.search(r"A7\d{6,}[A-Z]?(?:-[A-Z0-9]+)?", unicodedata.normalize("NFKC", str(ref or "")).upper())
        if not m:
            return ""
        token = m.group(0)
        style = style_of(token) or token
        return style if self.sells(style) else ""

    def title_candidates(self, phrase: str, k: int = 5) -> list:
        """A style said in words -> the k styles whose listing titles share most character pairs: ``[(style, title)]``."""
        def grams(t):
            t = _norm(t).replace("ace7cn", "")
            return {t[i:i + 2] for i in range(len(t) - 1)}
        want = grams(phrase)
        if len(want) < 3:
            return []
        best: dict = {}
        for (_shop, _id), it in self.items.items():
            styles = {style_of(s.get("code")) for s in it.get("skus") or [] if isinstance(s, dict)}
            styles.discard("")
            if len(styles) != 1:
                continue
            st = styles.pop()
            score = len(want & grams(it.get("title", ""))) / len(want)
            if score > best.get(st, (0, ""))[0]:
                best[st] = (score, " ".join(str(it.get("title") or "").split())[:40])
        ranked = sorted(best.items(), key=lambda kv: -kv[1][0])[:k]
        return [(st, title) for st, (score, title) in ranked if score >= 0.3]


def read_skus(hat_index) -> Optional[dict]:
    try:
        return json.loads((Path(str(hat_index)) / "skus.json").read_text(encoding="utf-8"))
    except (OSError, ValueError, TypeError):
        return None


def kb_texts(workspace) -> tuple:
    out = []
    for path in sorted((Path(workspace) / "kb").glob("*.md")) if workspace else []:
        try:
            out.append(path.read_text(encoding="utf-8"))
        except OSError:
            continue
    return tuple(out)


# ── the narrow questions M3 / M4 / M5 (each asked twice, used only when both agree) ────────────────────────────

def twice(fn: Callable[[], tuple]) -> Optional[object]:
    """A judgement asked twice: the value when both answers are the same (and not empty), else None."""
    a, _ = fn()
    if a in (None, "", 0, ()):
        return None
    b, _ = fn()
    return a if a == b else None


def title_pick(asker: dict, phrase: str, titles: list) -> int:
    prompt = TITLE_PROMPT.format(phrase=phrase, options="\n".join(f"{i}. {t}" for i, t in enumerate(titles, 1)))

    def check(obj):
        try:
            n = int(obj.get("pick"))
        except (TypeError, ValueError, AttributeError):
            return None
        return n if 0 <= n <= len(titles) else None
    got = twice(lambda: judged(asker, prompt, check, SMALL_TOKENS))
    return int(got) if isinstance(got, int) else 0


def colour_pick(asker: dict, word: str, options: list) -> str:
    prompt = COLOUR_PROMPT.format(word=word, options="、".join(options))

    def check(obj):
        pick = str(obj.get("pick") or "") if isinstance(obj, dict) else None
        return pick if pick is not None and (pick in options or pick == "") else None
    got = twice(lambda: judged(asker, prompt, check, SMALL_TOKENS))
    return got if isinstance(got, str) else ""


def picture_colours(asker: dict, url: str, name: str, options: list) -> list:
    """M5: the colours a picture shows when it is a grid of one style: both answers say ``grid`` and name two colours or
    more alike (the colours both name); [] otherwise (a one-colour picture's colour is the index's: the model named it
    wrongly 2/2).  2026-12-07 (the real case: her zoom of a 货盘 item, a 2×2 collage of four colours): the question goes
    BEFORE the picture, as the model pick's (draft_context ``pick_content``); with the picture first DeepSeek described it
    and never answered (no JSON: the rule fell to the index's one colour, every time).  Asked so, it named a collage's
    grey, brown and black alike each time and its olive one 摩卡 or 奶茶 by turns: the colours both answers name count
    (``colours_for`` adds the index's colour of her picture: the olive one there)."""
    content = [{"type": "text", "text": PICTURE_COLOURS_PROMPT.format(name=name, options="、".join(options))},
               {"type": "image_url", "image_url": {"url": url}}]

    def check(obj):
        if not isinstance(obj, dict) or not isinstance(obj.get("colours"), list):
            return None
        return (tuple(sorted({c for c in obj["colours"] if c in options})), obj.get("grid") is True)
    first, _ = judged(asker, content, check, SMALL_TOKENS)
    if not first or not first[1] or len(first[0]) < 2:
        return []
    second, _ = judged(asker, content, check, SMALL_TOKENS)
    if not second or not second[1]:
        return []
    both = [c for c in first[0] if c in second[0]]
    return both if len(both) >= 2 else []


# ── 3.5 the colour rule (the owner's, 2026-11-26) ─────────────────────────────────────────────────────────────

NO_FILE_ERRORS = ("not fetched", "lost", "left out")     # (``place_photos`` / ``absent_pictures``: no file of it here)


def has_picture(entry) -> bool:
    """Is there a picture of hers to go by for a hat's colours (``colours_for``'s ``pictured``): an entry of one whose
    file is here (the index may have failed on it); none for a hat with no picture ({}: a 货盘 number, a style named in
    words, a picture the admin picked a style for that is not here), one not fetched, not on this PC, left out, or a
    picture of ours she took (``ours``: the colour it shows is the one we showed, never one she chose)."""
    return (isinstance(entry, dict) and bool(entry) and str(entry.get("error") or "") not in NO_FILE_ERRORS
            and not entry.get("ours"))


def colours_for(style: str, shop: Optional[str], named: list, all_colours: bool, grid: Callable[[], list], index_code: str,
                cat: Catalog, asker: Optional[dict], notes: list, chip: str = "", pictured: bool = False) -> tuple:
    """``(codes, how)``: 1. the colours she (her side, the boss) named win (a word to exactly one catalogue colour, else
    M4 asked twice); 2. 齐色 = every colour the shop sells of it, only for a hat no picture of hers goes with
    (``pictured`` False: a 货盘 number, a code, a name in words); 3. the colour a screenshot of the shop page shows on
    its SKU chip (``chip``, a colour name of the style: ``chip_colour``; 2026-11-28, it wins over the photo's colour);
    4. a grid picture (M5, ``grid()``) its colours, the index's colour of it besides (2026-12-07); 5. one colour: the hat
    index's (``index_code``); 6. nothing:
    ``([], "gap")``.  One code a colour (its first size).  Stock is never a condition.
    2026-12-05 (the shop's rule, the boss's: she picks the colours, no 齐色 by default; the real case: 「尽量齐色」 in an
    agency's template and her collage of four colours, the order took all six the shop sells, 「只要记图中 4 个颜色就行」):
    for a hat of a picture of hers (``pictured``) what the picture shows wins over 齐色 (3, 4, 5), a grid not decided
    (the two answers differ) included: then 5 as with no 齐色 said; 齐色 there only makes the bot's notice say how many
    of the shop's colours went and how to add one (src/prm/tasks.py ``_colour_point``).  Only when her picture tells no
    colour at all (no chip, no grid, no colour of the index's) is 齐色 every colour again, in place of the gap (review
    2026-12-05: she said it; asking her which colours would be a question she answered already)."""
    options = cat.style_colours(style, shop)
    if not options:
        return [], "no_sku"
    words = [w for w in named if w and not any(p in w for p in PICTURE_WORDS)]
    if words:
        codes = []
        for word in words:
            hit = cat.colour_by_word(style, word, shop)
            how = "规则"
            if hit is None and asker is not None:
                hit, how = colour_pick(asker, word, list(options)) or None, "模型两次一致"
            if hit:
                codes.append(options[hit][0])
                notes.append(f"{style}：她说「{word}」→ {hit}（{how}）")
            else:
                notes.append(f"{style}：她说的「{word}」对不上这一款的颜色")
        if codes:
            return list(dict.fromkeys(codes)), "named"
    if all_colours and not pictured:
        return [codes[0] for codes in options.values()], "all"
    if chip and chip in options:
        return [options[chip][0]], CHIP
    shown = grid() if grid is not None else []
    if shown:
        # (2026-12-07: the index's colour of her picture goes too when none of the grid's colours is it: the model names
        # a brownish / olive hat wrongly, the index matched it; the colours beyond the index's are held for a look)
        codes = [options[c][0] for c in shown if c in options]
        same = next((cs for cs in options.values() if index_code and index_code in cs), None)
        if same and not any(c in same for c in codes):
            codes.append(index_code)
        return codes, "grid"
    if index_code and index_code in [c for cs in options.values() for c in cs]:
        return [index_code], "index"
    if index_code:
        same = [cs[0] for cs in options.values() if index_code in cs]
        if same:
            return same, "index"
    if all_colours:               # (review 2026-12-05: her picture tells no colour and she said 齐色: what she said,
        return [codes[0] for codes in options.values()], "all"   # rather than a question to her about colours)
    return [], "gap"


# ── D3 账号 ───────────────────────────────────────────────────────────────────────────────────────────────────

PLATFORM_OF = {"xhs": "XHS", "douyin": "DY", "dy": "DY", "uid": "DY"}
SHOP_OF = {"XHS": "xhs", "DY": "dy"}


def name_words(title: str, brand: str = "") -> list:
    """The words of a group's name a creator may go by (「12.01 某牌 x 某某」 -> 「某某」): split at signs, ``x`` and dates,
    the brand left out, two characters or more."""
    text = unicodedata.normalize("NFKC", str(title or ""))
    if brand:
        text = re.sub(re.escape(brand), " ", text, flags=re.I)
    out = []
    for part in re.split(r"[\s×xX&+＋\-_|｜、,，/（）()·•]+|\d{1,2}[.月]\d{1,2}日?|合作群?|寄样群?|群", text):
        part = part.strip()
        if len(_norm(part)) >= 2 and not part.isdigit() and part not in out:
            out.append(part)
    return out


def account_searches(numbers: list, names: list) -> list:
    """The look-ups of D3 in order: the numbers she typed (by no / uid; an unknown platform on both), then each name on
    both platforms (NAMES_SEARCHED names at most)."""
    out = []
    for n in numbers:
        if isinstance(n.get("searches"), list) and n["searches"]:     # (D2b: a number read, by its platform)
            out.append([dict(s) for s in n["searches"]])
        elif n["kind"] == "uid":
            out.append([{"platform": "DY", "query": n["no"], "by": "uid"}])
        elif n["kind"] in PLATFORM_OF:
            out.append([{"platform": PLATFORM_OF[n["kind"]], "query": n["no"], "by": "no"}])
        else:
            out.append([{"platform": "XHS", "query": n["no"], "by": "no"},
                        {"platform": "DY", "query": n["no"], "by": "no"}])
    for name in names[:NAMES_SEARCHED]:
        out.append([{"platform": "XHS", "query": name, "by": "name"}, {"platform": "DY", "query": name, "by": "name"}])
    return out


def courier_code(word: str, allowed: list) -> tuple:
    """17: the courier code: the one she named when this PC allows it, else 中通 (ZTO) when allowed, else the first
    allowed one (the preview names it).  ``(code, note)``."""
    allowed = [str(a).upper() for a in allowed or []]
    named = next((code for name, code in COURIERS.items() if name in str(word or "")), "")
    if named and named in allowed:
        return named, ""
    note = f"她说的快递「{word}」这台电脑没配，用了默认的" if named or str(word or "").strip() else ""
    if DEFAULT_COURIER in allowed:
        return DEFAULT_COURIER, note
    return (allowed[0] if allowed else ""), (note or ("这台电脑的快递里没有中通，用了" + allowed[0] if allowed else ""))


def courier_word(code: str) -> str:
    return next((name for name, c in COURIERS.items() if c == code and name != "EMS"), code)


def admin_courier(want: str, allowed: list) -> tuple:
    """The courier the admin set for the task (``answered.courier``, 「任务 T 顺丰」, 2026-12-01): his code when this PC
    allows it, it wins over her words; else the default one (``courier_code``) and a note saying so.  ``(code, note)``."""
    want = str(want or "").strip().upper()
    if want in [str(a).upper() for a in allowed or []]:
        return want, ""
    code, _ = courier_code("", allowed)
    return code, f"你要的{courier_word(want)}这台电脑没配，用了{courier_word(code) if code else '默认的'}"


# ── 3.2 the preparation of a sample order (D1–D13; worker.py's ``do_task_prepare_job`` runs it) ────────────────

_PROFILE_LINE = re.compile(r"\[链接：(小红书|抖音)主页「([^」]{1,40})」\]")
_XHS_ID = re.compile(r"^[0-9a-f]{24}$")             # a 小红书 user id as a profile address has it (src/edge/profile_links)
BOSS_LINK_SOURCE = "boss_link"                       # an account the boss's profile link in her group proves


def boss_links(value) -> list:
    """``meta.boss_links`` (the bot's, 2026-12-04: her profile links the boss posted in her group, whatever this task's
    window of lines) as ``[{"name", "ids", "sure"}]``: a name of 2 to 40 characters or "", each id a 小红书 user id (lower
    case), ``sure`` (review of 0fc1231: the bot's word that its name is her nickname as the group's name writes it: only
    then is its id proof of her account; else it only orders the search); an item with neither, or of another shape,
    left out; at most 5."""
    out = []
    for item in value if isinstance(value, list) else []:
        if not isinstance(item, dict):
            continue
        name = " ".join(str(item.get("name") or "").split())
        name = name if 2 <= len(name) <= 40 else ""
        ids = [str(i).lower() for i in item.get("ids") or [] if isinstance(i, str) and _XHS_ID.match(str(i).lower())]
        if name or ids:
            out.append({"name": name, "ids": list(dict.fromkeys(ids)), "sure": item.get("sure") is True})
    return out[:5]


def refused_of(value) -> tuple:
    """``meta.refused`` (the bot's, review of 0fc1231: the accounts the admin said are not hers, 「不是这个号 N」, and an
    account a boss's link recorded and taken off again) as ``(keys, uids)``: keys 「XHS:<号>」 case folded, UIDs lower
    case; never a candidate of hers."""
    value = value if isinstance(value, dict) else {}
    keys = {str(k).casefold() for k in value.get("keys") or [] if isinstance(k, str) and ":" in k}
    uids = {str(u).strip().lower() for u in value.get("uids") or [] if isinstance(u, str) and u.strip()}
    return keys, uids


def profile_names(lines) -> list:
    """The names of the creator-profile links in the lines (the bot writes such a link 「[链接：小红书主页「名字」]」,
    src/edge/profile_links.py): ``[(platform, name)]``."""
    out = []
    for line in clean_lines(lines, PREPARE_LINES):
        for m in _PROFILE_LINE.finditer(line["text"]):
            item = ("XHS" if m.group(1) == "小红书" else "DY", m.group(2).strip())
            if item[1] and item not in out:
                out.append(item)
    return out


def _cand(c: dict) -> dict:
    return {k: c.get(k) for k in ("platform", "account", "uid", "nickname", "fans", "level", "band", "added", "rider")
            if c.get(k) not in (None, "")}


# Review 2026-12-04 N1: a number the model read is hers only when 聚水潭's nickname of it is the nickname written next to
# it and that is one of her names (another number of the same line of hers only rides along in the question: ``_read_found``,
# 第四次复查 2026-12-05).  Her names (review 2026-12-05 H1): the bot's ``meta.her_names`` ONLY (达人资料卡's ``_ties``: her
# 称呼, the one name of a group's name her deal was hung on by that name, the accounts a person confirmed or a verified
# order of the bot's was built on, a sure boss profile link's; a UID ties only by a sure boss link's id), never ``meta.names``
# (every piece of every group's name: another creator of her agency's too) nor the profile links in the task's lines (one
# her side shares may be another creator's): those are names to SEARCH by.  An older bot (no ``her_names``): nothing ties
# by name, every number read is a question.  Names compare as the bot's platforms.find_key does (NFKC, a 「抖音-」 head
# off, no blank nor format character, case folded).
_NICK_PREFIX = re.compile(r"^(?:抖音|小红书|红书|快手|视频号|douyin|dy|xhs)\s*[-_—–~:·•|/]+\s*", re.IGNORECASE)
READ_UNTIED_WHY = "{who}在聊天里发的号，聚水潭里的昵称和她的名字对不上，不一定是她"
BOSS_NAME_WHY = "按老板在群里发的主页的名字「{name}」查到 {n} 位，可主页的名字和群名对不上，不一定是她"


def nick_key(text) -> str:
    """A nickname as two are compared (the bot's ``platforms.find_key``, word for word in effect: a test keeps them in
    step); "" for nothing left."""
    text = _NICK_PREFIX.sub("", unicodedata.normalize("NFKC", str(text or "")).strip(), count=1)
    return "".join(ch for ch in text if not ch.isspace() and unicodedata.category(ch) != "Cf").casefold()


def her_names(meta: dict, lines=None) -> set:
    """Her names that tie a number to her as ``nick_key``s (two characters at least): the bot's ``meta.her_names`` only
    (see above; ``lines`` is no source of them any more, review 2026-12-05 H1)."""
    names = [n for n in meta.get("her_names") or [] if isinstance(n, str)]
    return {k for k in (nick_key(n) for n in names) if len(k) >= 2}


def find_account(find: Callable, meta: dict, numbers: list, names: list, mine: Optional[set] = None) -> dict:
    """D3: ``{"account": {"platform", "account", "uid", "source", "name"} | None, "candidates": [...], "how", "why",
    "searched": [names]}``.  In order, stopping at the first that answers: the admin's answer (checked in 聚水潭 by its
    number: one match only), the accounts on her deal (one platform), the numbers typed in the chat (D2; then her card's,
    ``card_numbers``, then a boss's forwarded ones: the bot says where it has them from), each name
    (exact nicknames only, ``platforms.find_matches``).  Several: no account, the candidates for the admin.  A look-up
    that stopped (login, risk wall …): no account, ``why`` says so (``stopped`` True).  Never "no account": nothing found
    is the gap.  ``meta.looked`` (the bot's: ``{"names", "candidates", "why"}`` of this task's earlier preparations that
    found no account): those names are not looked up again (every line of hers prepares again; 聚水潭's search has its
    limits and the invitations use it too), what they found then stands; a name that is new is looked up.
    ``meta.boss_links`` (2026-12-04, the bot's PRM_ACCOUNT_FIND: her profile links the boss posted in her group,
    ``boss_links``): after her deal's accounts and the numbers, a 小红书 candidate (of the question that stands, or of any
    search by name) whose UID is one of their ids is her account outright (source BOSS_LINK_SOURCE); their names are
    searched first, before the question that stands; such a name's 小红书 namesakes whose UIDs are all of the id's shape
    and none of them its id are other people (left out).  Review 2026-12-04: a number the reading found is hers only when
    tied to her (``_read_found``, ``mine``: her names, ``her_names``); a name of a boss's link that is NOT ``sure`` (N2:
    maybe another creator he recommends) never makes an account: what it finds is a question (``how`` "boss_name"),
    also when a later preparation finds it as the question that stands."""
    mine = her_names(meta, []) if mine is None else mine
    answered = meta.get("answered") if isinstance(meta.get("answered"), dict) else {}
    given = answered.get("account") if isinstance(answered.get("account"), dict) else None
    refused_keys, refused_uids = refused_of(meta.get("refused"))
    asked = find                                     # (review 2026-12-04 L-a: the admin's own answer is checked as is:
    if refused_keys or refused_uids:                 # it wins over an earlier refusal, the bot clears that one)
        find = _without(find, refused_keys, refused_uids)   # (review of 0fc1231: what the admin said is not hers
    if given and given.get("no"):                           # never comes back from anywhere else)
        kind = str(given.get("kind") or "")
        by = "uid" if kind == "uid" else "no"
        plat = "DY" if kind in ("uid", "douyin") else "XHS"
        got = _run_find(asked, [{"platform": plat, "query": str(given["no"]), "by": by}])
        if got["stopped"]:
            return {"account": None, "candidates": [], "how": "admin", "why": got["stopped"], "searched": [],
                    "stopped": True}
        if len(got["candidates"]) == 1:
            c = got["candidates"][0]
            return {"account": {**_cand(c), "source": "admin"}, "candidates": [], "how": "admin", "why": "",
                    "searched": []}
        return {"account": None, "candidates": got["candidates"], "how": "admin",
                "why": "你给的号在聚水潭里没查到" if not got["candidates"] else "你给的号在聚水潭里对上了几位", "searched": []}
    picked = answered.get("candidate") if isinstance(answered.get("candidate"), dict) else None
    if picked and picked.get("account"):
        return {"account": {**_cand(picked), "source": "admin"}, "candidates": [], "how": "admin", "why": "",
                "searched": []}
    # (第四次复查 2026-12-05 M4: an account the admin refused is never hers from her deal either, whatever an older bot
    # handed on; the bot leaves out one linked again after the refusal)
    have = [a for a in meta.get("deal_accounts") or [] if isinstance(a, dict) and a.get("platform") in SHOP_OF
            and (a.get("account") or a.get("uid"))
            and f"{a.get('platform')}:{a.get('account') or ''}".casefold() not in refused_keys
            and str(a.get("uid") or "").strip().lower() not in refused_uids]
    platforms_had = sorted({a["platform"] for a in have})
    if len(platforms_had) == 1:
        best = sorted(have, key=lambda a: (not a.get("uid"), not a.get("account")))[0]
        # (review of 0fc1231: one a boss's link recorded by itself says so all the way to the notice)
        source = BOSS_LINK_SOURCE if best.get("source") == BOSS_LINK_SOURCE else "deal"
        return {"account": {"platform": best["platform"], "account": str(best.get("account") or ""),
                            "uid": str(best.get("uid") or ""), "source": source,
                            **({"nickname": str(best["nickname"])[:40]} if best.get("nickname") else {})},
                "candidates": [], "how": "deal", "why": "", "searched": []}
    if len(platforms_had) > 1:
        return {"account": None, "candidates": [{"platform": a["platform"], "account": a.get("account") or "",
                                                 "uid": a.get("uid") or ""} for a in have][:5],
                "how": "deal", "why": "合作单上她有两个平台的号", "searched": []}
    looked = meta.get("looked") if isinstance(meta.get("looked"), dict) else {}
    before = [n for n in looked.get("names") or [] if isinstance(n, str) and n.strip()]
    # (第四次复查 2026-12-05 M4: a candidate of the question that stands the admin refused since is in it no more)
    kept = [_cand(c) for c in looked.get("candidates") or [] if isinstance(c, dict) and (c.get("account") or c.get("uid"))
            and f"{c.get('platform')}:{c.get('account') or ''}".casefold() not in refused_keys
            and str(c.get("uid") or "").strip().lower() not in refused_uids]
    searched = list(before)
    # (2026-12-04: the boss's profile links in her group, ``meta.boss_links``: a 小红书 candidate whose UID is one of
    # their ids is hers outright, however many were found; their names are searched before the question that stands)
    links = boss_links(meta.get("boss_links"))
    # (review of 0fc1231: only a ``sure`` link's id proves her account; another link of his (a creator he recommends in
    # her group) only orders the search; an id whose account the admin refused never proves anything)
    boss_ids = {i for link in links if link["sure"] for i in link["ids"]} - refused_uids
    link_ids = {link["name"]: set(link["ids"]) - refused_uids for link in links if link["name"] and link["sure"]}
    # (review 2026-12-04 N2: a boss's link whose name is not ``sure`` and none of hers: what its name finds is asked)
    unsure = {link["name"] for link in links if link["name"] and not link["sure"]
              and nick_key(link["name"]) not in mine}

    def proven(cands: list, query: str = "") -> dict:
        hit = [c for c in cands if c.get("platform") == "XHS" and str(c.get("uid") or "").strip().lower() in boss_ids]
        if len(hit) == 1:
            return {"account": {**_cand(hit[0]), "source": BOSS_LINK_SOURCE, **({"name": query} if query else {})},
                    "candidates": [], "how": "name", "why": "", "searched": searched}
        return {}

    # (each number's group with where it came from: she typed it, a boss's forwarded record named it, her card holds it
    # (``said``: where the bot has it from), ``from``; D2b: the numbers the reading found, ``read``, looked up together)
    typed = [(g, n.get("from") or "typed", str(n.get("said") or ""))
             for g, n in zip(account_searches(numbers, []), numbers) if n.get("from") != "read"]
    reads = [(g, n) for g, n in zip(account_searches(numbers, []), numbers) if n.get("from") == "read"]
    platform_of = {id(g): (g[0]["platform"] if len({s["platform"] for s in g}) == 1 else "")
                   for g, _, _ in typed}
    fresh = [n for n in names if n not in before]
    fresh = [n for n in fresh if n in link_ids] + [n for n in fresh if n not in link_ids]   # (the boss's first)
    by_name = [(g, "name", "") for g in account_searches([], fresh)]
    first = len([n for n in fresh[:NAMES_SEARCHED] if n in link_ids])
    for group, source, said in [*typed, ("read", "", ""), *by_name[:first], (None, "", ""), *by_name[first:]]:
        if group == "read":                          # (D2b: after the numbers typed, the card's and a boss's, before any
            got = _read_found(find, reads, searched, mine, boss_ids)   # name: the numbers read, all looked up)
            if got:
                return got
            if proven(kept):                         # (review of 0fc1231: after the numbers she typed, never before)
                return proven(kept)
            if looked.get("how") == HERS and kept:   # (the question that stands: which of her accounts)
                return {"account": None, "candidates": kept[:5], "how": HERS, "why": str(looked.get("why") or "")[:80],
                        "searched": searched}
            continue
        if group is None:                            # (the numbers she typed first, as ever; then, before any new name:)
            if kept:                                 # the candidates an earlier look-up found are the question that stands
                # (review 2026-12-05 L6: one another active creator has keeps its reason too, ``taken``)
                how = looked.get("how") if looked.get("how") in ("boss_name", "read", "taken") else "name"
                return {"account": None, "candidates": kept[:5], "how": how, "why": str(looked.get("why") or "")[:80],
                        "searched": searched}
            continue
        got = _run_find(find, group)
        query = group[0]["query"]
        if group[0]["by"] == "name":
            searched.append(query)
        if got["stopped"]:
            return {"account": None, "candidates": [], "how": group[0]["by"], "why": got["stopped"],
                    "searched": searched, "stopped": True}
        if group[0]["by"] == "name" and boss_ids:
            if proven(got["candidates"], query):
                return proven(got["candidates"], query)
            xhs = [c for c in got["candidates"] if c.get("platform") == "XHS"]
            if (link_ids.get(query) and xhs
                    and all(_XHS_ID.match(str(c.get("uid") or "").strip().lower()) for c in xhs)):
                # (a name of the boss's link: same-name 小红书 accounts whose UID is not its id are other people)
                got["candidates"] = [c for c in got["candidates"] if c.get("platform") != "XHS"]
                if not got["candidates"]:
                    continue
        if group[0]["by"] == "name" and query in unsure and got["candidates"]:
            # (review 2026-12-04 N2: found only by the name of a boss's card that the group's name does not give her:
            # never her account, a question that says why)
            return {"account": None, "candidates": got["candidates"], "how": "boss_name",
                    "why": BOSS_NAME_WHY.format(name=query[:20], n=len(got["candidates"])), "searched": searched}
        if len(got["candidates"]) == 1:
            c = got["candidates"][0]
            if source == "card" and platform_of.get(id(group)):
                # (two accounts of hers on one platform on her card, 2026-12-04: a sample order needs ONE: the admin
                # picks, never the first one silently; another platform's entry is no second account of this one)
                more = _card_more(find, typed, group, platform_of, c)
                if more:
                    return {"account": None, "candidates": [_cand(c), *more][:5], "how": HERS,
                            "why": f"机器人记着她 {1 + len(more)} 个{_PLATFORM_WORD[platform_of[id(group)]]}号，在聚水潭都核过",
                            "searched": searched}
            return {"account": {**_cand(c), "source": source, **({"name": query} if source == "name" else {}),
                                **({"said": said} if source == "card" and said else {})},
                    "candidates": [], "how": group[0]["by"], "why": "", "searched": searched}
        if got["candidates"]:
            return {"account": None, "candidates": got["candidates"], "how": group[0]["by"],
                    "why": f"按「{query}」查到 {len(got['candidates'])} 位" if source == "name" else
                    "老板转来的号对上了几位" if source == "premise" else
                    "机器人记着的号对上了几位" if source == "card" else "她打的号对上了几位", "searched": searched}
    return {"account": None, "candidates": [], "how": "none", "why": "没查到", "searched": searched}


HERS = "hers"                       # ``find_account``'s ``how``: several accounts, each hers (the admin picks one)
_PLATFORM_WORD = {"XHS": "小红书", "DY": "抖音"}


def _read_found(find: Callable, reads: list, searched: list, mine: frozenset = frozenset(),
                ids: frozenset = frozenset()) -> dict:
    """D2b: the numbers the reading found, each looked up by its own searches (each found once, another account), and
    whether each is hers (review 2026-12-04 N1: the model's 「hers」 is no proof): tied when 聚水潭's nickname of it is
    the nickname written next to it and one of her names (``mine``), or, in a line of hers / her side's, another number
    of that same line is tied so (a line listing her accounts).  Exactly one tied → her account (source ``read``,
    ``said_nick``, ``said_by``: who wrote the line); two or more → the candidates for the admin to pick (``how`` HERS);
    found but none tied → the candidates as a question (``how`` "read", READ_UNTIED_WHY), never an account; a stop →
    the stop; else {}."""
    hits: list = []
    for group, n in reads:
        got = _run_find(find, group)
        if got["stopped"]:
            return {"account": None, "candidates": [], "how": "read", "why": got["stopped"], "searched": searched,
                    "stopped": True}
        if len(got["candidates"]) != 1:
            continue
        c = got["candidates"][0]
        if all((h.get("platform"), str(h.get("account") or "").casefold())
               != (c.get("platform"), str(c.get("account") or "").casefold()) for h, _ in hits):
            hits.append((c, n))

    def same(c: dict, n: dict) -> bool:
        said = nick_key(n.get("nick"))
        return bool(said) and said == nick_key(c.get("nickname"))

    # (``ids``: the user ids of a boss's ``sure`` link: a 小红书 account whose UID is one is tied to her as well)
    def tie(c: dict) -> str:
        if nick_key(c.get("nickname")) in mine:
            return "name"
        return "uid" if c.get("platform") == "XHS" and str(c.get("uid") or "").strip().lower() in ids else ""

    tied = [(c, n) for c, n in hits if same(c, n) and tie(c)]
    lines = {n.get("line") for _, n in tied if n.get("line") is not None}
    # (第四次复查 2026-12-05: another number of a line whose number her name ties is no proof of hers (her 商务 may list
    # another creator's beside hers): it rides along in the question only, said so, ``rider``; never an account)
    riders = [(c, n) for c, n in hits if all(c is not t for t, _ in tied) and same(c, n)
              and n.get("line") in lines and n.get("who") in ("her", "her_side")]
    if len(tied) == 1 and not riders:
        c, n = tied[0]
        # (review 2026-12-05 L3: ``tie`` says how it is tied to her; the bot takes no read account without it)
        return {"account": {**_cand(c), "source": "read", **({"said_nick": n["nick"]} if n.get("nick") else {}),
                            **({"said_by": WHO[n["who"]]} if n.get("who") in WHO else {}), "tie": tie(c)},
                "candidates": [], "how": "read", "why": "", "searched": searched}
    if tied:
        who = WHO.get((tied + riders)[0][1].get("who"), "她那边")
        return {"account": None, "candidates": ([_cand(c) for c, _ in tied]
                                                + [{**_cand(c), "rider": True} for c, _ in riders])[:5],
                "how": HERS, "why": (f"{who}同一句里发了 {len(tied) + len(riders)} 个号，在聚水潭都核过" if riders
                                     else f"{who}发了 {len(tied)} 个号，在聚水潭都核过"), "searched": searched}
    if hits:
        who = WHO.get(hits[0][1].get("who"), "她那边")
        return {"account": None, "candidates": [_cand(c) for c, _ in hits][:5], "how": "read",
                "why": READ_UNTIED_WHY.format(who=who), "searched": searched}
    return {}


def _card_more(find: Callable, typed: list, group: list, platform_of: dict, first: dict) -> list:
    """The other accounts of hers on the same platform her card holds (the groups after ``group`` of source card on
    that platform), each found once in 聚水潭 and another account than ``first``: ``[candidate]``."""
    platform = platform_of[id(group)]
    seen = {str(first.get("account") or "").casefold()}
    after = False
    out = []
    for g, source, _ in typed:
        if g is group:
            after = True
            continue
        if not after or source != "card" or platform_of.get(id(g)) != platform:
            continue
        got = _run_find(find, g)
        if got["stopped"] or len(got["candidates"]) != 1:
            continue
        c = got["candidates"][0]
        if str(c.get("account") or "").casefold() not in seen:
            seen.add(str(c.get("account") or "").casefold())
            out.append(_cand(c))
    return out


def _without(find: Callable, keys: set, uids: set) -> Callable:
    """``find`` whose answers never hold a candidate of ``keys`` (「XHS:<号>」, case folded) or ``uids``."""
    def wrapped(searches):
        result = find(searches)
        for s in (result or {}).get("searches") or []:
            if isinstance(s, dict) and isinstance(s.get("candidates"), list):
                s["candidates"] = [c for c in s["candidates"] if not isinstance(c, dict) or (
                    f"{c.get('platform')}:{c.get('account') or ''}".casefold() not in keys
                    and str(c.get("uid") or "").strip().lower() not in uids)]
        return result
    return wrapped


def _run_find(find: Callable, searches: list) -> dict:
    try:
        result = find(searches)
    except Exception as e:                           # (never the end of a preparation: the gap says it)
        return {"candidates": [], "stopped": f"查聚水潭出错（{type(e).__name__}）"}
    cands, stopped = [], ""
    for s in (result or {}).get("searches") or []:
        if s.get("stopped"):
            stopped = stopped or str((s["stopped"] or {}).get("message") or (s["stopped"] or {}).get("verdict")
                                     or "查不了")
            continue
        for c in s.get("candidates") or []:
            key = (c.get("platform"), str(c.get("account") or "").casefold())
            if key not in {(x.get("platform"), str(x.get("account") or "").casefold()) for x in cands}:
                cands.append(_cand(c))
    return {"candidates": cands[:5], "stopped": stopped[:80] if not cands else ""}


def _grid(asker: dict, picture_url: Callable, entry: dict, name: str, options: list) -> list:
    """M5 for one picture of hers, or [] when it cannot be asked (fewer than two colours, a picture Pillow cannot
    open): then the index's colour (rule 4)."""
    if len(options) < 2:
        return []
    try:
        url = picture_url(entry)
    except Exception:
        return []
    return picture_colours(asker, url, name, options)


# A loan (2026-12-04, the real case: the boss forwarded a magazine cover shoot's record to his group with the creator's
# side, then asked privately 「这个借拍建下单」; no selling account exists, the task asked the admin for one): the boss's own
# word for a loan, or a shoot / styling word with a shoot or return date in the lines (and the records the boss forwarded
# to her groups, the bot's ``meta.boss_records``), the boss among the lines' writers.  Only a guess the admin answers.
LOAN_GUESS = "看着是借样（拍摄用、要归还）"
LOAN_BOSS_WORDS = ("借样", "借拍", "借穿", "借几顶", "拍完还", "用完还", "拍完寄回", "用完寄回")
LOAN_WORDS = ("借样", "借拍", "借穿", "拍摄", "封面", "造型", "杂志", "剧组", "片场", "试装", "fitting", "明星", "艺人",
              "演员", "归还")
# (review 2026-12-04 N3: 「借用她的图做主图」 is no loan: 「借用」 only right before a hat / a sample, 「借用两顶帽子」)
_LOAN_BORROW = re.compile(r"借用(?:[一两二三四五六七八九十几\d]+\s*[顶个件款])?\s*(?:的)?\s*(?:帽|样|款|顶)")
_LOAN_DATE = re.compile(r"(?:归还|还样|寄回|返还|拍摄|拍|试装|fitting|露出)(?:时间|日期)?\s*[:：]?\s*"
                        r"(?:\d{1,4}\s*[./年月-]\s*\d{1,2}|\d{1,2}\s*[号日]|周[一二三四五六日天]|明天|后天|今天|当天)", re.I)
# (N3: her own selling words: a creator who goes live with it is no loan, whatever else is said)
LOAN_SELLING_WORDS = ("直播", "带货", "佣金", "口令", "链接", "开播", "上播", "挂车")
# (review 2026-12-05 L4: the bot's own renderings in a line are none of her words: 「[链接：小红书主页「…」]」 of any link card,
# a 聊天记录's head, 「[图片]」 …, the words it read off a picture (``_READ_NOTES``); taken out before her selling words are
# looked for)
_RENDERED = re.compile(r"\[(?:链接|聊天记录|图片|视频|文件|语音|表情|名片|位置|小程序|消息|引用消息|笔记|音乐)[^\[\]]*\]")
RECORDS_MAX = 3


def loan_said(lines, records=None) -> bool:
    """Does the task look like a styling / shoot loan the boss asked for: a line of the boss's (his private ask too) and
    either his own word for a loan (LOAN_BOSS_WORDS; 「借用」 only for a hat / a sample, ``_LOAN_BORROW``) or, in HIS lines
    or a record he forwarded (``records``: the bot's ``meta.boss_records``, at most RECORDS_MAX), a loan word with a
    shoot or return date (``_LOAN_DATE``)?  Review 2026-12-04 N3: never when she (her side) speaks of selling it
    (LOAN_SELLING_WORDS: 直播, 带货, 佣金, 口令, 链接 …): a selling creator's shoot date is no loan; her own words never
    make one."""
    kept = clean_lines(lines, PREPARE_LINES)
    if not any(line["who"] == "boss" for line in kept):
        return False
    if any(line["who"] in ("her", "her_side") and any(w in _READ_NOTES.sub(" ", _RENDERED.sub(" ", line["text"]))
                                                      for w in LOAN_SELLING_WORDS) for line in kept):
        return False
    boss = [unicodedata.normalize("NFKC", line["text"]) for line in kept if line["who"] == "boss"]
    if any(any(w in text for w in LOAN_BOSS_WORDS) or _LOAN_BORROW.search(text) for text in boss):
        return True
    texts = boss + [" ".join(str(r).split())[:2000] for r in (records if isinstance(records, list) else [])[:RECORDS_MAX]
                    if isinstance(r, str)]
    said = unicodedata.normalize("NFKC", "\n".join(texts))
    return any(w in said.lower() for w in LOAN_WORDS) and bool(_LOAN_DATE.search(said))


def last_receiver(value) -> Optional[dict]:
    """The receiver of her last order the bot sends (``meta.last_receiver``, PRM_ACCOUNT_CARD): each of RECEIVER_KEYS
    a non-empty string, the phone one of the bot's placeholders; None for anything else.  (Review 2026-12-04 L-g, known
    and left so: only the TASK's lines are read for a newer receiver; one she gave elsewhere before this task's window is
    not seen.  The bot's notice says the receiver went again by its province and city and to have her send it again.)"""
    if not isinstance(value, dict):
        return None
    out = {k: " ".join(str(value.get(k) or "").split())[:120] for k in RECEIVER_KEYS}
    if not all(out.values()) or not re.fullmatch(r"〈手机\d+〉", out["phone"]) or "已清除" in out["address"]:
        return None
    return out


def boss_said_offline(lines) -> str:
    """5.1 (2): a line of the boss's with the two characters 「线下」 (「建个先下单」 has none): its words, else ""."""
    for line in clean_lines(lines, PREPARE_LINES):
        if line["who"] == "boss" and "线下" in line["text"]:
            return line["text"][:40]
    return ""


def prepare(meta: dict, *, asker: Optional[dict], find: Callable, photos: list, sure: Callable, sure_codes: Callable,
            pick: Optional[Callable], picture_url: Optional[Callable], cat: Catalog, couriers: list,
            brand: str = "", time_left: Optional[Callable[[], float]] = None,
            reserved: Optional[Callable] = None, ours: Optional[dict] = None) -> dict:
    """D1–D10 of a sample order (no preview: the worker does D11 with the existing preview and photo gate).

    ``meta``: the bot's job (``lines``, ``pictures`` lost count, ``deal_accounts``, ``names``, ``answered``,
    ``same_address_ok``, ``premise_accounts``, ``card_accounts``); ``photos``: draft_context's entries of this task's pictures
    (``match_photos``); ``sure`` / ``sure_codes``: draft_context's verdict and its codes; ``pick(entry)``: the model pick of
    one entry whose hats were cut to the ones the shop sells (``draft_context.pick_picture``: two shuffled orders;
    ``(pick, why)``); ``picture_url`` (entry -> a data URL, M5).  The admin's answers (2026-11-27): ``answered.codes``
    {picture number: [codes]} (one code as a string too) are that picture's hats exactly, ``added`` hats tied to no
    picture, ``removed`` codes never go, ``drop`` picture numbers; none of the admin's is held (one an earlier picture
    put in the order already becomes his).  2026-11-28: every picture is a hat of the order (two pictures of one style in
    two colours two hats; the very same hat twice once, with a note) or one of ``unresolved`` (one with an ``error``:
    not matched, not fetched, left out of the job, with its ``why``); a photo entry's ``no`` (``place_photos``) is its
    number; its ``words`` (the bot's 「图里的字」) read as a shop page point at a hat the index is not sure of (``text_pick``,
    how TEXT_HOW: a guess, held), give a hat's colour (``chip_colour``, colour CHIP); colours and styles the extraction
    found only in such words are not hers (``only_read``).  2026-12-01: a model pick another candidate's price backs
    (``price_backed``) is 「认不准」 with both; a picture not on this PC (an entry ``lost``, the bot's number) is one of
    ``unresolved`` too (``lost``: only such ones and nothing else, the ``picture_lost`` gap of before); ``time_left()``
    (seconds; the worker's budget) below PICK_LEFT_SEC: a picture is not compared (NO_TIME_WHY with its candidates);
    ``meta.cut`` (lines of theirs the bot had to leave out): every hat held, ``caution`` says so (the draft's 要注意).
    ``reserved(code, style, item_id, ids)`` (the worker's ``platforms.reserved``, 独享款, 2026-12-03; None: none): a hat
    kept for another creator (her account known, ``ids`` hers) is not put in the order, whoever gave it; its line
    (「<编码> 是独享款（…），不能寄给她」) is the first of ``notes`` and of ``caution`` (the draft's 要注意), the rest goes on.
    2026-12-03, pictures that are no hat of hers, each one line of ``picture_notes`` (``{"no", "text", "kept"}``): a
    picture we sent (``ours``, the bot's table) is a hat only when her last quote of it took it (``quote_verdicts``: the
    lines' ``quotes``), one of hers we refused quoting it is not sent; by its words, her account screenshot
    (``account_shot``) and a screenshot of a 独享款 she may not have (``reserved_shot``: also in ``caution``) are not
    sent, our 货盘 screenshot (``huopan_shot``) goes by her 货盘 numbers or the admin's (``answered.huopan``), else it is
    one of ``unresolved`` with the numbers it shows (``huopan``); a 独享款 is never a candidate.
    2026-12-04: a zoomed screenshot of ONE 货盘 item is that item by its printed name and price (``huopan_item``: no index
    guess, no model pick, never 「认不准」; HUOPAN_HOW, held as a 货盘 number she typed, colours by the rules of any
    picture's hat; a 独享款 said; two whole items our 货盘 screenshot as above); the index sure of another style is no
    certainty then (HUOPAN_INDEX_OFF, both candidates); a name whose price is another's is said and offered first; a
    courier's screenshot (``waybill_shot``) is one line of ``picture_notes``, no hat.
    Returns ``{"fields", "extracted", "account", "candidates", "account_why",
    "account_how", "searched", "items", "unresolved", "lost", "gaps", "notes", "action", "receiver_missing", "ask_her",
    "offline", "sold", "caution"}`` (``account_how``: where the look-up for her account ended, ``find_account``'s
    ``how``): each
    item with its ``colour_name`` (the catalogue's),
    ``sold`` the colours the shop sells of each style; ``action`` is the jst.sample_order to preview, None while a gap
    stays."""
    lines = clean_lines(meta.get("lines"), PREPARE_LINES)
    answered = meta.get("answered") if isinstance(meta.get("answered"), dict) else {}
    notes: list = []
    fields, extracted = extract(asker, lines) if asker is not None else (json.loads(json.dumps(EMPTY_FIELDS)), False)
    if not extracted:
        notes.append("摘字段没成功（DeepSeek 两次的答复都读不懂）：当作什么都没摘到")
    receiver, missing = verbatim_receiver(fields.get("receiver"), lines)
    reused = {}
    # (2026-12-08, ``ours``: our own return address is never her receiver; it stays a gap, her last one does not go again)
    theirs = ours_receiver(fields.get("receiver"), lines, ours)
    if theirs:
        receiver, missing = None, list(RECEIVER_KEYS)
        notes.append(OURS_RECEIVER_NOTE)
    if fields.get("same_address") and missing and meta.get("same_address_ok") is True:
        receiver, missing = None, []
        notes.append("收件：她说照原来的地址：用聚水潭里她名下的地址")
    elif receiver is None and missing == list(RECEIVER_KEYS) and not answered.get("receiver_ask") and not theirs:
        # (2026-12-04, the bot's PRM_ACCOUNT_CARD: nothing of a receiver in the lines; her last order's, still kept by the
        # bot, goes again: the admin is told its province and city and how to say no)
        last = last_receiver(meta.get("last_receiver"))
        if last is not None:
            receiver, missing = last, []
            reused = {"province": last["province"], "city": last["city"]}
    # D2 + D3 (the accounts a boss's forwarded records named after hers: checked in 聚水潭 the same way)
    numbers = typed_accounts(lines)
    # (her card's numbers, the bot's PRM_ACCOUNT_CARD: after the ones typed in this task, before any name)
    numbers += [n for n in card_numbers(meta.get(CARD_KEY))
                if n["no"].casefold() not in {x["no"].casefold() for x in numbers}]
    numbers += [n for n in premise_numbers(meta.get("premise_accounts"))
                if n["no"].casefold() not in {x["no"].casefold() for x in numbers}]
    # (D2b, 2026-12-04: the bot's PRM_ACCOUNT_CARD asks for it: a number no pattern settles, read by the small model,
    # checked in 聚水潭 after these and before any name; the question that stands about which of hers is not read again)
    looked_how = (meta.get("looked") or {}).get("how") if isinstance(meta.get("looked"), dict) else None
    if meta.get(READ_KEY) is True and looked_how != HERS:
        read, _ = read_numbers(asker, lines, numbers)
        numbers += read
    # (2026-12-04: the names of the boss's profile links in her group first, then the links in this task's lines, then
    # her groups' names and her 称呼)
    names = [link["name"] for link in boss_links(meta.get("boss_links")) if link["name"] and link["sure"]]
    names += [n for _, n in profile_names(lines) if n not in names]
    for n in meta.get("names") or []:
        if isinstance(n, str) and n.strip() and n.strip() not in names:
            names.append(n.strip())
    # (review of 0fc1231: a boss's link that is not ``sure`` (another creator he recommends?) after her own names: never
    # one that uses up the names searched)
    names += [link["name"] for link in boss_links(meta.get("boss_links"))
              if link["name"] and not link["sure"] and link["name"] not in names]
    if receiver and receiver.get("name") and receiver["name"] not in names:
        names.append(receiver["name"])
    found = find_account(find, meta, numbers, names, her_names(meta, lines))
    account = found["account"]
    # 5.1, phase 1: no offline order is ever built; a loan with no account, or the boss's 「线下」: a person makes it
    offline = ""
    if account is None:
        boss = boss_said_offline(lines)
        if boss:
            offline = f"老板说「{boss}」"
        elif (fields.get("offline") or {}).get("loan") and found["how"] != "admin" and not found["candidates"] \
                and not found.get("stopped"):        # (a look-up that could not run found nothing out: the account gap)
            offline = "借样" + (f"，{fields['offline']['return_date']}还" if fields["offline"].get("return_date") else "")
        elif (not numbers and not meta.get("deal_accounts") and found["how"] not in ("admin", HERS)
              and not found["candidates"]               # (review 2026-12-04 N3: namesakes found are the question, as ever)
              and not found.get("stopped") and loan_said(lines, meta.get("boss_records"))):
            # (2026-12-04: a styling / shoot loan the boss asked for, no selling account anywhere: not 「只差她的平台号」;
            # the bot's notice says it looks like a loan and how to answer; nothing is built)
            offline = LOAN_GUESS
    shop = SHOP_OF.get((account or {}).get("platform") or "", "")
    # D5–D9: the pictures
    items, unresolved, styles = [], [], []
    drop = {int(x) for x in answered.get("drop") or [] if isinstance(x, int) and not isinstance(x, bool)}
    # the admin's hats (2026-11-27): picture N's are exactly ``codes[N]`` (a list; one code as a string from an older
    # bot), ``added`` ones are tied to no picture, ``removed`` ones never go; none of them is held (a person named it)
    codes_in = answered.get("codes") if isinstance(answered.get("codes"), dict) else {}
    given = {int(k): v for k, v in ((k, admin_codes(v)) for k, v in codes_in.items() if str(k).isdigit()) if v}
    added, removed = admin_codes(answered.get("added"), 30), set(admin_codes(answered.get("removed"), 30))
    # the candidates the admin picked (2026-12-01, 「任务 T N a」: the bot sends the style the letter named)
    styles_in = answered.get("styles") if isinstance(answered.get("styles"), dict) else {}
    chosen = {int(k): str(v).strip().upper() for k, v in styles_in.items()
              if str(k).isdigit() and isinstance(v, str) and re.fullmatch(r"[A-Za-z0-9]{4,24}", v.strip())}
    # (2026-11-28: a colour the extraction found only in the words the bot read off her pictures, 「（图里的字：…）」, is
    # none she named: a screenshot's chip says the colour of that picture's hat, never of every picture's)
    said = [c for c in fields.get("colours") or [] if not only_read(c.get("colour"), lines)]
    for c in fields.get("colours") or []:
        if c not in said:
            notes.append(f"「{c.get('colour')}」只在她的图上的字里，不当她点名的颜色")
    named = [c["colour"] for c in said if not c.get("of")]
    hat_no = 0
    numbered: set = set()                            # (the picture numbers of this job: an admin's code for another one)
    # (2026-12-03: pictures that are no hat of hers.  ``picture_notes``: a picture not in the order and why, or one of
    # ours she took; the 独享款 she may not have (her ids as the order's check takes them); what a quote says of a
    # picture; our 货盘 screenshots, settled after the words (her numbers) and the admin's 「任务 T 货盘 …」)
    picture_notes: list = []
    her_ids = ([account.get("account"), account.get("uid")] if account else []) + [
        a.get(k) for a in meta.get("deal_accounts") or [] if isinstance(a, dict) for k in ("account", "uid")]
    kept_listings, other_titles = reserved_listings(cat, reserved, her_ids)
    style_kept: dict = {}

    def style_reserved(style: str) -> str:
        """The 独享款 line of a style every code of which she may not have ("" when she may have one of it)."""
        if reserved is None or not style:
            return ""
        if style not in style_kept:
            lines_ = [reserved(c, style, r["item_id"], her_ids) for c in cat.style_codes(style)
                      for r in cat.by_code.get(c) or []]
            # (said by the style when the entry keeps the whole style, else by its first code)
            style_kept[style] = ((reserved("", style, "", her_ids) or lines_[0]) if lines_ and all(lines_) else "")
        return style_kept[style]

    verdicts = quote_verdicts(meta.get("lines"))
    huopan_pics: list = []                           # ([(picture number, its name, the numbers it shows)])
    reserved_seen: list = []                         # (the 独享款 lines of her screenshots: the draft's 要注意)
    ours_taken: dict = {}                            # (picture number of ours she took: what she said)

    def aside(no: int, text: str) -> None:
        picture_notes.append({"no": no, "text": text, "kept": False})
        notes.append(f"第 {no} 张图{text}")

    def admin_hat(code: str, how: str, colour: str) -> bool:
        """A hat the admin named that an earlier picture put in the order already: his now (never held, never left out
        as a style she did not want; review 2026-11-27).  True when there was one."""
        had = next((i for i in items if i.get("code") == code), None)
        if had is not None and had.get("colour") not in ("admin", "added"):
            had.update(how=how, colour=colour, held=False)
        return had is not None

    def take_given(no: int, codes: list, picture: str) -> None:
        for code in codes:
            if code in removed or admin_hat(code, "你给的编码", "admin"):
                continue                             # (never; or in the order already: his now)
            items.append({"no": no, "code": code, "style": style_of(code), "how": "你给的编码", "colour": "admin",
                          "held": False, "picture": picture})
            if style_of(code) not in styles:
                styles.append(style_of(code))

    def put(hat_no: int, entry: dict, picture: str, hat: dict, how: str, held: bool, chip: str, page,
            seen_note: bool = True) -> None:
        """A picture's hat (the index's, a pick's, a screenshot's, the admin's picked style) in the order: its colours
        by the rules (``colours_for``), each a hat of its own, the very hat of an earlier picture once."""
        style = family_style(hat.get("family"))
        new_style = style not in styles
        if new_style:
            styles.append(style)                     # (another picture of a style already in: its own colour, 2026-11-28)
        if how != TEXT_HOW:
            chip = chip_colour(page, style, shop or None, cat)       # (the chip's colour wins over the photo's)
        index_code = ""
        if how == "对图有把握":
            codes = sure_codes(entry)
            index_code = codes[0] if codes else ""
        else:
            first = ((hat.get("colours") or [{}])[0].get("codes") or [""])
            index_code = str(first[0] or "").upper()
        mine = named + [c["colour"] for c in said if c.get("of") and c["of"] in (
            str(hat.get("name") or ""), style, f"第{hat_no}张", f"第 {hat_no} 张")]
        grid = None
        # (2026-12-05: 齐色 asks the grid too: what her picture shows wins over it, ``colours_for``)
        if (not mine and not chip and picture_url is not None and asker is not None
                and entry and not (time_left is not None and time_left() < PICK_LEFT_SEC)):   # (no time: the index's)
            options = list(cat.style_colours(style, shop or None))
            grid = (lambda e=entry, o=options, s=style: _grid(asker, picture_url, e, cat.title_of(s), o))
        codes, chow = colours_for(style, shop or None, mine, bool(fields.get("all_colours")), grid, index_code, cat,
                                  asker, notes, chip=chip, pictured=has_picture(entry))
        if how == PICK_HOW and chow == "no_sku":
            # (the admin picked a style her shop does not sell: asked again with why, never in the order, and never a
            # style taken that a style she named in words would then not be; review of b737566)
            if new_style:
                styles.remove(style)
            unresolved.append({"no": hat_no, "picture": picture, "top": [],
                               "why": f"你挑的 {style} 在{'小红书' if shop == 'xhs' else '抖音' if shop else ''}店里没在卖"})
            return
        if not codes:
            items.append({"no": hat_no, "code": None, "style": style, "how": how, "held": True, "colour": chow,
                          "picture": picture})
            return
        if how == "对图有把握":
            sure_set = set(sure_codes(entry))
        elif how == PICK_HOW:
            # (the admin's style, held as a photo-sure match's: the colour her picture shows of it goes, any other is
            # held for a look; review of b737566 #5)
            first = (hat.get("colours") or [{}])[0].get("codes") or []
            sure_set = {str(c).upper() for c in first if c}
            unseen = [c for c in codes if c not in sure_set]
            if unseen and seen_note:                 # (a 货盘 number the admin answered: no picture of it, 12-03)
                notes.append(f"第 {hat_no} 张图：你挑的 {style}，"
                             f"{'、'.join(cat.colour.get(c, c) for c in unseen[:3])}她的图上看不出来，要你看一眼")
        else:
            sure_set = set()
        fresh = [code for code in codes if all(i.get("code") != code for i in items)]
        for had in (i for i in items if i.get("code") in codes and i.get("code") not in fresh):
            had.setdefault("also", []).append(hat_no)     # (the very hat an earlier picture put in: once in the order,
        if not fresh:                                     # this picture's number with it)
            notes.append(f"第 {hat_no} 张图和前面的图是同一顶（{codes[0]}），寄一顶")
        for code in fresh:
            items.append({"no": hat_no, "code": code, "style": style, "how": how, "colour": chow,
                          "held": held or code not in sure_set, "picture": picture,
                          **({"guess": TEXT_GUESS} if how == TEXT_HOW else {})})   # (a sheet's words for it, 12-01)

    for entry in photos:
        if entry.get("record"):
            continue
        # (its place among the job's pictures, the worker's ``picture_places``: a picture whose file did not come keeps
        # the others' numbers; without one, counted as before)
        no = entry.get("no")
        hat_no = no if isinstance(no, int) and not isinstance(no, bool) and no > 0 else hat_no + 1
        numbered.add(hat_no)
        picture = entry.get("name") or ""
        if hat_no in drop:
            notes.append(f"第 {hat_no} 顶：你说去掉")
            continue
        if hat_no in given:
            take_given(hat_no, given[hat_no], picture)
            continue
        if hat_no in chosen:
            # (the admin picked one of its candidates: its style, the index's colours of that style for her picture)
            style = chosen[hat_no]
            hat = next((h for h in entry.get("hats") or [] if family_style(h.get("family")).upper() == style), None)
            put(hat_no, entry, picture, hat or {"family": style}, PICK_HOW, False, "", shop_page(entry.get("words")))
            continue
        quotes = verdicts.get(hat_no) or []
        word_style = ""                              # (a 货盘 name read off it whose price was not its own: 12-04)
        if entry.get("ours"):
            # (a picture we sent: a hat of the order only when she (her side) quoted it and took it, 「这款也可以」; her
            # last word on it counts)
            verdict, words_ = her_word(verdicts, hat_no)
            if verdict == "no":
                aside(hat_no, OURS_REFUSED.format(said=words_[:20]))
                continue
            if entry.get("huopan"):                  # (our 货盘 picture she quoted, 「这两个款」: its numbers asked for)
                huopan_pics.append((hat_no, picture, []))
                continue
            if verdict != "yes":
                aside(hat_no, OURS_UNSAID.format(task=int((meta.get("task") or {}).get("id") or 0), no=hat_no))
                continue
            ours_taken[hat_no] = words_[:20]
        else:
            # (a picture of hers we answered 「这款这期安排不了」 quoting it: not sent; our last word on it counts)
            ours = [q for q in quotes if q[0] == "us"]
            if ours and ours[-1][1] == "no":
                held_line = reserved_shot(entry.get("words"), kept_listings, other_titles)
                aside(hat_no, WE_REFUSED.format(said=ours[-1][2][:20]) + (f"（{held_line}）" if held_line else ""))
                if held_line:
                    reserved_seen.append(held_line)
                continue
            shown_ids = account_shot(entry.get("words"))
            if shown_ids:
                aside(hat_no, ACCOUNT_SHOT.format(ids=ids_said(shown_ids)))
                continue
            bills = waybill_shot(entry.get("words"))        # (a courier's screenshot: information, no hat; 12-04)
            if bills:
                aside(hat_no, WAYBILL_SHOT.format(nos=waybills_said(bills)))
                continue
            # (2026-12-04: one 货盘 item's printed name and price name it; two whole items are our 货盘 screenshot)
            # (review 2026-12-04, M3: the 货盘-screenshot reader showing numbers other than the item's wins over it)
            printed = huopan_item(entry.get("words"), cat)
            seen = huopan_shot(entry.get("words"), cat)
            if printed["two"] or (seen and (not printed["no"] or set(seen) - {printed["no"]})):
                huopan_pics.append((hat_no, picture, sorted(set(seen) | set(printed["two"]))))
                continue
            if printed["no"]:
                hp_style = cat.huopan[printed["no"]]
                hp_name = cat.huopan_names.get(printed["no"], "")[:12]
                name_only = printed["how"] == NAME_ONLY  # (no price read: the notes say so, M3)
                hp_how = HUOPAN_NAME_HOW if name_only else HUOPAN_HOW
                kept_line = style_reserved(hp_style)
                if kept_line:                        # (a 独享款 of the 货盘: said, nothing in its place)
                    aside(hat_no, RESERVED_SHOT.format(line=kept_line))
                    reserved_seen.append(kept_line)
                    continue
                index_hats = entry.get("hats") or []
                index_style = family_style(index_hats[0].get("family")) if index_hats else ""
                index_sure = bool(index_style) and not entry.get("error") and sure(entry)
                if index_sure and index_style != hp_style:
                    # (the index is sure of another style: no certainty then, both for a person)
                    why = (HUOPAN_NAME_INDEX_OFF if name_only else HUOPAN_INDEX_OFF).format(
                        index=index_style, no=printed["no"], name=hp_name)
                    notes.append(f"第 {hat_no} 张图：{why}")
                    top = [{"style": hp_style, "name": hp_name}]
                    if not style_reserved(index_style):
                        top.append({"style": index_style, "name": str(index_hats[0].get("name") or "")[:20]})
                    unresolved.append({"no": hat_no, "picture": picture, "top": top, "why": why})
                    continue
                if not index_sure:                   # (the index sure of the same style: as ever, below)
                    hat = next((h for h in index_hats if family_style(h.get("family")) == hp_style), None)
                    put(hat_no, entry, picture, hat or {"family": hp_style}, hp_how, True, "",
                        shop_page(entry.get("words")))
                    one = HUOPAN_NAME_ONE if name_only else HUOPAN_ONE
                    picture_notes.append({"no": hat_no, "text": one.format(no=printed["no"], name=hp_name),
                                          "kept": True})
                    notes.append(f"第 {hat_no} 张图：{hp_how}（{printed['no']}「{hp_name}」），要你看一眼")
                    continue
            # (a 货盘 item named, not kept, the index sure of it too: no 独享款 by its title's look-alike)
            held_line = "" if printed["no"] else reserved_shot(entry.get("words"), kept_listings, other_titles)
            if held_line:
                aside(hat_no, RESERVED_SHOT.format(line=held_line))
                reserved_seen.append(held_line)
                continue
            for no_, read, price in printed["off"][:1]:
                off_style = cat.huopan.get(no_, "")
                notes.append(f"第 {hat_no} 张图：" + HUOPAN_PRICE_OFF.format(
                    no=no_, name=cat.huopan_names.get(no_, "")[:12], read=_yuan(read), price=_yuan(price)))
                if off_style and not style_reserved(off_style):
                    word_style = off_style
            # (2026-12-07: the title of one of our listings printed on it names its style, ``title_shot``; held for
            # 「对过图」 as any hat the index is not sure of)
            titled = {} if printed["no"] else title_shot(entry.get("words"), cat)
            if titled.get("two"):
                notes.append(f"第 {hat_no} 张图：" + TITLE_TWO.format(styles="、".join(titled["two"])))
            elif titled.get("style"):
                t_style, t_name = titled["style"], titled["name"]
                kept_line = style_reserved(t_style)
                if kept_line:                        # (a 独享款's page: said, nothing in its place)
                    aside(hat_no, RESERVED_SHOT.format(line=kept_line))
                    reserved_seen.append(kept_line)
                    continue
                index_hats = entry.get("hats") or []
                index_style = family_style(index_hats[0].get("family")) if index_hats else ""
                index_sure = bool(index_style) and not entry.get("error") and sure(entry)
                if index_sure and index_style != t_style:
                    # (the index sure of another style: no certainty then, both for a person, the title's first)
                    why = TITLE_INDEX_OFF.format(style=t_style, name=t_name, index=index_style)
                    notes.append(f"第 {hat_no} 张图：{why}")
                    top = [{"style": t_style, "name": t_name}]
                    if not style_reserved(index_style):
                        top.append({"style": index_style, "name": str(index_hats[0].get("name") or "")[:20]})
                    unresolved.append({"no": hat_no, "picture": picture, "top": top, "why": why})
                    continue
                if not index_sure and not cat.sells(t_style, shop or None):
                    why = TITLE_NOT_SOLD.format(style=t_style, name=t_name)
                    notes.append(f"第 {hat_no} 张图：{why}")
                    unresolved.append({"no": hat_no, "picture": picture, "top": [{"style": t_style, "name": t_name}],
                                       "why": why})
                    continue
                if not index_sure:                   # (the index sure of that very style: as ever, below)
                    hat = next((h for h in index_hats if family_style(h.get("family")) == t_style), None)
                    put(hat_no, entry, picture, hat or {"family": t_style}, TITLE_HOW, True, "",
                        shop_page(entry.get("words")))
                    continue
        if entry.get("error"):
            # (the index did not match it, or the bot left it out of the job: asked about, never left out; 2026-11-28)
            unresolved.append({"no": hat_no, "picture": picture, "top": [],
                               "why": str(entry.get("why") or UNMATCHED_WHY.format(why=str(entry["error"])[:40])),
                               **({"lost": True} if entry.get("lost") is True else {})})
            continue
        hats = entry.get("hats") or []
        certain = sure(entry)
        if not certain:                              # (a sure one that is a 独享款: the order's check below says it)
            # (a 独享款 she may not have is never a candidate offered, picked or guessed: 2026-12-03; the index's best
            # candidate one, or every one: the picture is said to look like it, nothing offered in its place)
            kept_line = style_reserved(family_style(hats[0].get("family"))) if hats else ""
            if kept_line:
                aside(hat_no, RESERVED_LIKE.format(line=kept_line))
                reserved_seen.append(kept_line)
                continue
            hats = [h for h in hats if not style_reserved(family_style(h.get("family")))]
        sold = [h for h in hats if cat.sells(family_style(h.get("family")), shop or None)]
        page = shop_page(entry.get("words"))         # (a screenshot of a shop page: the words the bot read off it)
        how, held, hat, chip = "", True, None, ""
        if certain:
            hat, how, held = hats[0], "对图有把握", False
        else:
            top = sold or hats
            hat, chip, why = text_pick(page, sold, cat, shop or None)
            if hat is not None:
                how = TEXT_HOW                       # (its price and its chip's colour: a guess, held)
                notes.append(f"第 {hat_no} 张图：{TEXT_GUESS}，要你看一眼")
            elif pick is not None and len(sold) >= 2 and time_left is not None and time_left() < PICK_LEFT_SEC:
                why = NO_TIME_WHY                    # (the worker's budget is spent: its candidates for a person)
            elif pick is not None and len(sold) >= 2:
                got, _why = pick({**entry, "hats": sold})
                picks = (got or {}).get("picks") or []
                if len(picks) == 2 and picks[0] and picks[1] and picks[0].get("family") == picks[1].get("family"):
                    hat = next((h for h in sold if h.get("family") == picks[0]["family"]), None)
                    how = "模型比图两次一致"
                elif _why == NO_TIME:
                    why = NO_TIME_WHY
                backed = price_backed(page, family_style(hat.get("family")), sold, cat, shop or None) if hat else []
                if backed:
                    # (the screenshot's own price backs another candidate: both for a person, the price's first, 12-01)
                    why = (f"模型比图挑的 {family_style(hat.get('family'))}，截图上的价格却是 "
                           f"{'、'.join(family_style(h.get('family')) for h in backed[:2])} 的")
                    top = [*backed[:2], hat, *(h for h in sold if h is not hat and h not in backed)]
                    hat, how = None, ""
            if why:
                notes.append(f"第 {hat_no} 张图：{why}")
        if hat is None:
            named_top = [{"style": family_style(h.get("family")), "name": str(h.get("name") or "")[:20]} for h in top]
            if word_style:                           # (the 货盘 name it shows, first: its price was not the 货盘's)
                named_top = [{"style": word_style, "name": next((cat.huopan_names[k][:20] for k, v in cat.huopan.items()
                                                                if v == word_style), "")},
                             *(t for t in named_top if t["style"] != word_style)]
            unresolved.append({"no": hat_no, "picture": picture, "top": named_top[:3],
                               **({"why": why} if why in (NO_TIME_WHY,) or why.startswith("模型比图挑的") else {})})
            continue
        put(hat_no, entry, picture, hat, how, held, chip, page)
    for no in sorted(k for k in given if k not in numbered):
        # (codes the admin gave for a picture that is not here: a lost one, or 「任务 T 1 编码」 with no picture at all;
        # sent all the same, tied to no picture)
        notes.append(f"第 {no} 张图不在这台电脑上：你给的编码照寄")
        take_given(0, given[no], "")
    for no in sorted(k for k in chosen if k not in numbered and k not in given and k not in drop):
        # (a candidate the admin picked for a picture that is not here now: its style all the same, no photo's colour)
        notes.append(f"第 {no} 张图不在这台电脑上：你挑的款照寄")
        put(no, {}, "", {"family": chosen[no]}, PICK_HOW, False, "", None)
    # D7 / M3: styles named in the words
    excluded = set()
    for ref in fields.get("exclude") or []:
        st = cat.code_ref(ref) or cat.huopan_ref(ref) or cat.name_ref(ref)
        if st:
            excluded.add(st)
    typed_picks: list = []
    for p in fields.get("picks_text") or []:
        ref = p["ref"]
        if only_read(ref, lines):                    # (a title, a 货盘 number read off one of her pictures: 2026-11-28)
            notes.append(f"「{ref[:12]}」只在她的图上的字里，不当她点名的款")
            continue
        style = cat.code_ref(ref) or (cat.huopan_ref(ref) if re.search(r"\d", ref) else "") or cat.name_ref(ref)
        how = "货盘序号或款名"
        if not style and asker is not None:
            options = cat.title_candidates(ref)
            if options:
                n = title_pick(asker, ref, [t for _, t in options])
                if n:
                    style, how = options[n - 1][0], "款名对标题（模型两次一致）"
        if not style:
            notes.append(f"她说的「{ref[:12]}」没认出来")
            continue
        # (a 货盘 number or short name of hers: the 货盘 screenshot that shows it needs no more, 12-03; a code, a title
        # never settles a 货盘 screenshot)
        no_ = cat.huopan_no(ref) if not cat.code_ref(ref) and how == "货盘序号或款名" else ""
        if no_:
            typed_picks.append((ref[:12], no_))
        if style in styles or style in excluded:
            continue
        styles.append(style)
        mine = [p["colour"]] if p.get("colour") else named
        codes, chow = colours_for(style, shop or None, mine, bool(fields.get("all_colours")), None, "", cat, asker,
                                  notes)
        if not codes:
            items.append({"no": 0, "code": None, "style": style, "how": how, "held": True, "colour": chow, "picture": ""})
        for code in codes:
            items.append({"no": 0, "code": code, "style": style, "how": how, "held": True, "colour": chow,
                          "picture": ""})
    # our 货盘 screenshots (2026-12-03): the 货盘 numbers the admin answered (「任务 T 货盘 01 04」: those styles, the
    # admin's, their colours by the rules), else the styles she named in words (her 「01 04」 above), else each one asks
    # which of the numbers it shows she circled; never a hat of the index
    huopan_nos = [n for n in dict.fromkeys(answered.get("huopan") or [])
                  if isinstance(n, str) and re.fullmatch(r"\d{2}", n)][:24]
    if huopan_nos:
        first_no, first_pic = (huopan_pics[0][0], huopan_pics[0][1]) if huopan_pics else (0, "")
        for nn in huopan_nos:
            style = cat.huopan.get(nn, "")
            if not style:
                notes.append(f"货盘上没有 {nn}")
                continue
            put(first_no, {}, first_pic, {"family": style}, PICK_HOW, False, "", None, seen_note=False)
        for no, _, _ in huopan_pics:
            picture_notes.append({"no": no, "text": HUOPAN_BY_ADMIN.format(nos="、".join(huopan_nos)), "kept": True})
    else:
        for no, pic, seen in huopan_pics:
            hers = [ref for ref, n in typed_picks if not seen or n in seen]
            if hers:
                picture_notes.append({"no": no, "text": HUOPAN_BY_HER.format(refs="、".join(hers[:6])), "kept": True})
                continue
            shown = [n for n in seen if not style_reserved(cat.huopan.get(n, ""))]   # (a 独享款's number never)
            unresolved.append({"no": no, "picture": pic, "top": [], "why": HUOPAN_WHY,
                               "huopan": [{"no": n, "name": cat.huopan_names.get(n, "")[:12]}
                                          for n in shown[:HUOPAN_SHOWN]]})
    for item in items:                               # (our picture she took: said with its hats, 12-03)
        if item.get("no") in ours_taken and item.get("picture"):
            item["ours"] = True
    for no, words_ in ours_taken.items():
        picture_notes.append({"no": no, "text": OURS_TAKEN.format(said=words_), "kept": True})
    for code in added:                               # (the admin's 「任务 T 加 编码」: tied to no picture)
        if code not in removed and not admin_hat(code, "你加的", "added"):
            items.append({"no": 0, "code": code, "style": style_of(code), "how": "你加的", "colour": "added",
                          "held": False, "picture": ""})
    have = {i.get("code") for i in items}
    for code in sorted(removed & have):
        notes.append(f"{code}：你说去掉")
    # (a style she said she does not want goes; never a hat the admin named; never one the admin removed.  A style he
    # picked by its letter stays his and is marked ``excluded``: the ready notice says she did not want it, review of
    # b737566)
    def admins(i) -> bool:
        return i.get("colour") in ("admin", "added") or i.get("how") == PICK_HOW

    for style in dict.fromkeys(i["style"] for i in items if i["style"] in excluded and not admins(i)):
        nos = sorted({int(n) for i in items if i["style"] == style and not admins(i)
                      for n in [i.get("no"), *(i.get("also") or [])] if n})
        notes.append(f"{style}：她说不要这款，不寄" + (f"（第 {'、'.join(map(str, nos))} 张图）" if nos else ""))
    for i in items:
        if i["style"] in excluded and i.get("how") == PICK_HOW:
            i["excluded"] = True
    for style in dict.fromkeys(i["style"] for i in items if i.get("excluded")):
        notes.append(f"{style}：她说过不要这款，你挑了它，照寄")
    items = [i for i in items if (i["style"] not in excluded or admins(i))
             and not (i.get("code") and i["code"] in removed)]
    for item in items:                               # (each hat's colour as the shop names it: the notice says it)
        if item.get("code"):
            item["colour_name"] = cat.colour.get(item["code"], "")
    # (独享款, 2026-12-03: a hat the boss keeps for another creator never goes into her order, whoever gave it; its line
    # is told, the rest of the order goes on.  Her account not known yet: nothing is built anyway, nothing said)
    kept_from: list = []
    if reserved is not None and account is not None:
        ids = [account.get("account"), account.get("uid"),
               *(a.get(k) for a in meta.get("deal_accounts") or [] if isinstance(a, dict) for k in ("account", "uid"))]
        kept = []
        for item in items:
            listing = cat.listing(item["code"], shop) if shop and item.get("code") else None
            line = reserved(item.get("code") or "", item.get("style") or "", (listing or {}).get("item_id") or "", ids)
            if not line:
                kept.append(item)
            elif line not in kept_from:
                kept_from.append(line)
        items = kept
    # D10: the codes -> the shop's product and SKU ids, one each
    lost = int(meta.get("lost") or 0)
    gaps = []
    if account is None:
        gaps.append("boss_word" if offline else "account")
    if receiver is None and missing:
        gaps.append("receiver")
    elif missing:
        gaps.append("receiver")
    # (2026-12-01: a picture the bot numbered that is not on this PC is one of ``unresolved``, by its number, so a ready
    # order never leaves it out unsaid; only such pictures and nothing else: the ``picture_lost`` notice of before.  An
    # older bot's ones have no number: a note, as before)
    away = [u for u in unresolved if u.get("lost")]
    unnumbered = max(0, lost - len(away))
    if (away or unnumbered) and not any(i.get("code") for i in items) and len(away) == len(unresolved):
        gaps.append("picture_lost")
    elif unnumbered:
        notes.append(f"还有 {unnumbered} 张图没到电脑上")
    if unresolved and "picture_lost" not in gaps:
        gaps.append("pictures")
    if any(i.get("code") is None and i.get("colour") == "gap" for i in items):
        gaps.append("colour")
    if not items and not unresolved and "picture_lost" not in gaps:
        gaps.append("items")
    entries = []
    if shop:
        for item in items:
            if not item.get("code"):
                continue
            listing = cat.listing(item["code"], shop)
            if listing is None:
                item["missing"] = True
                notes.append(f"{item['code']} 在{'小红书' if shop == 'xhs' else '抖音'}店里没在卖")
                continue
            entries.append((item, listing))
        if items and not entries and "items" not in gaps:
            gaps.append("items")
    count = sum(1 for i in items if i.get("code") and not i.get("missing"))
    if count > 5:
        notes.append(f"一共 {count} 顶，超过日常达人的 3–5 顶")
    ask_her = ""
    if "receiver" in gaps and "account" not in gaps:
        ask_her = receiver_question(missing)
    elif "colour" in gaps and shop:
        gap_item = next(i for i in items if i.get("colour") == "gap")
        options = list(cat.style_colours(gap_item["style"], shop))
        ask_name = cat.title_of(gap_item["style"])
        if gap_item.get("how") in (HUOPAN_HOW, HUOPAN_NAME_HOW):   # (her screenshot of our 货盘: its printed name)
            ask_name = next((cat.huopan_names[k] for k, v in sorted(cat.huopan.items()) if v == gap_item["style"]),
                            ask_name)
        ask_her = ASK_COLOUR.format(name=ask_name, colours="、".join(options[:4]))
    action = None
    if not gaps and entries:
        by_item: dict = {}
        for item, listing in entries:
            by_item.setdefault(listing["item_id"], [])
            if listing["sku_id"] not in [s["sku_id"] for s in by_item[listing["item_id"]]]:
                by_item[listing["item_id"]].append({"sku_id": listing["sku_id"], "qty": 1})
        # (the admin's courier, 「任务 T 顺丰」, wins over hers and stays: 2026-12-01)
        code, note = (admin_courier(answered["courier"], couriers) if answered.get("courier")
                      else courier_code(fields.get("courier"), couriers))
        if note:
            notes.append(note)
        action = {"action": "jst.sample_order", "shop": shop, "creator_platform": shop,
                  "items": [{"item_id": k, "skus": v} for k, v in by_item.items()]}
        if account.get("uid"):
            action["creator_uid"] = str(account["uid"])
        else:
            action["creator_account"] = str(account.get("account") or "")
        if receiver is not None:
            action["receiver"] = {k: receiver[k] for k in RECEIVER_KEYS}
        if code:
            action["logistics"] = code
    # (2026-12-01: lines of theirs the bot had to leave out, ``meta.cut``: not certain, every hat held, the draft says it)
    cut = meta.get("cut")
    caution = CUT_CAUTION.format(n=cut) if isinstance(cut, int) and not isinstance(cut, bool) and cut > 0 else ""
    if caution:
        for item in items:
            item["held"] = True
        notes.insert(0, caution)
    if kept_from:                                    # (独享款: first in the notes, and the draft's 要注意)
        notes[:0] = kept_from
    # (a screenshot of a 独享款 she may not have, 2026-12-03: its line in the draft's 要注意 too, once)
    kept_from += [line for line in dict.fromkeys(reserved_seen) if line not in kept_from]
    if kept_from:
        caution = "；".join([*kept_from, *([caution] if caution else [])])
    # (how many colours the shop sells of each style the order has: the notice says 「寄了 4/13 色」 when she asked 齐色)
    sold = {}
    for item in items:
        if item.get("style") and item["style"] not in sold:
            sold[item["style"]] = len(cat.style_colours(item["style"], shop or None))
    mark_candidates(unresolved, meta.get("marks"))   # (each candidate its letter, as the notice and the sheet say it)
    return {"fields": fields, "extracted": extracted, "account": account, "candidates": found["candidates"],
            "account_why": found["why"], "account_how": found["how"], "searched": found["searched"],
            "find_stopped": found.get("stopped") is True,
            "items": items, "unresolved": unresolved,
            "lost": lost, "gaps": gaps, "notes": notes[:20], "action": action, "receiver_missing": missing,
            "ask_her": ask_her, "offline": offline, "sold": sold, **({"caution": caution} if caution else {}),
            **({"receiver_reused": reused} if reused else {}),
            **({"picture_notes": picture_notes[:20]} if picture_notes else {})}


# ── the pictures the admin is shown (2026-11-28: the question came as words only, the held sheet showed one picture for
# three colours the admin had given three pictures for) ────────────────────────────────────────────────────────────

QUESTION_TOP = 3                    # a picture's candidates the question names (``prepare``'s unresolved ``top``)
# The gaps the bot tells before 「认不准的帽子」 (src/prm/tasks.py ``_gaps``: the first of ADMIN_GAPS in ``prepare``'s order;
# a test keeps the two in step): only with none of them is the question about her pictures the one the admin gets
TOLD_BEFORE_PICTURES = ("account", "boss_word", "picture_lost")


def mark_candidates(unresolved: list, table) -> None:
    """Each candidate of each unsure picture its letter (2026-12-01: 「任务 T 3 a」 answers it), in place (``top[].mark``):
    a style the picture was offered under a letter before keeps it (``table``, the bot's ``meta.marks``: ``{"N":
    {letter: style}}``, every letter a picture was ever offered), a new one the first letter that picture never had, so an
    old notice's letter never names another style.  No letter left (26 a picture): none of that picture's has one."""
    table = table if isinstance(table, dict) else {}
    for u in unresolved or []:
        tops = [t for t in u.get("top") or [] if isinstance(t, dict)] if isinstance(u, dict) else []
        if not tops:
            continue
        had = table.get(str(u.get("no")))
        had = {k: str(v) for k, v in had.items() if isinstance(k, str) and len(k) == 1 and k in MARKS} \
            if isinstance(had, dict) else {}
        by_style = {v: k for k, v in had.items()}
        used = set(had)
        letters = []
        for t in tops:
            letter = by_style.get(str(t.get("style") or "")) or next((m for m in MARKS if m not in used), "")
            used.add(letter)
            letters.append(letter)
        if all(letters) and len(set(letters)) == len(letters):
            for t, letter in zip(tops, letters):
                t["mark"] = letter


def picked_codes(items) -> list:
    """The hats of the candidates the admin picked that go without a look (``PICK_HOW``, not held: the colour her picture
    shows of the style he picked): this job's photo gate lets them go, the bot keeps them with the draft (its
    ``meta.task.picked``) for that order only, never as a confirmation of the deal's (review of b737566 #5)."""
    return list(dict.fromkeys(str(i["code"]).upper() for i in items or [] if isinstance(i, dict)
                              and i.get("how") == PICK_HOW and not i.get("held") and CODE.match(str(i.get("code") or ""))))


def numbered_pictures(photos) -> list:
    """Her picture N as the admin's answers (``admin_pictures``: the held hats' sheet's left picture) and the question's
    sheet (``question_rows``) read it, ``[(N, entry)]`` in the job's order (2026-12-01).  The numbers are not made here:
    each entry's ``no`` (``picture_places`` / ``place_photos``, the one place they come from) is its number; an entry with
    none (none should be) counts on from the one before it, an errored one included, as ``prepare`` does; a forwarded
    聊天记录's picture is none of hers.  ``prepare`` numbers them by the same rule (a test holds the two together)."""
    out: list = []
    n = 0
    for entry in photos or []:
        if not isinstance(entry, dict) or entry.get("record"):
            continue
        no = entry.get("no")
        n = no if isinstance(no, int) and not isinstance(no, bool) and no > 0 else n + 1
        out.append((n, entry))
    return out


def picture_numbers(photos) -> dict:
    """``{N: entry}`` of ``numbered_pictures`` (two entries of one number: the first, as ``prepare`` gives the admin's
    codes for N to the first and the second finds them in the order already)."""
    out: dict = {}
    for n, entry in numbered_pictures(photos):
        out.setdefault(n, entry)
    return out


def admin_pictures(answered, photos, items=()) -> dict:
    """The hats the admin named (the bot's ``answered``), each with the picture of hers he named it for: ``{code: {"no",
    "rel", "sha"}}``, ``rel`` her picture N's place in the job's inbox (``picture_numbers``) and ``sha`` its bytes'
    sha256 (the photo memory's key: a later job that fetched the same picture again moves its ``rel``, 2026-12-01), ""
    when there is none (「任务 T 加 编码」: ``no`` 0; a picture N not on this PC).  The photo gate shows that picture next
    to the code on the held hats' sheet (draft_context ``Context.given``), never the one whose ranking has the code; a
    code he removed is none of them.  ``items`` (``prepare``'s): the hats of the candidates he picked with a certain
    colour (``picked_codes``) are his too, with the picture he picked them for."""
    answered = answered if isinstance(answered, dict) else {}
    shown = picture_numbers(photos)
    removed = set(admin_codes(answered.get("removed"), 30))
    out: dict = {}
    codes = answered.get("codes") if isinstance(answered.get("codes"), dict) else {}
    for key in sorted((k for k in codes if str(k).isdigit()), key=lambda k: int(k)):
        no = int(key)
        entry = shown.get(no)
        for code in admin_codes(codes[key]):
            if code not in removed:
                out.setdefault(code, {"no": no, "rel": str((entry or {}).get("rel") or ""), "sha": _sha_of(entry)})
    for code in admin_codes(answered.get("added"), 30):
        if code not in removed:
            out.setdefault(code, {"no": 0, "rel": "", "sha": ""})
    picked = set(picked_codes(items))
    for item in items or []:
        code = str((item or {}).get("code") or "").upper() if isinstance(item, dict) else ""
        if code in picked and code not in removed:
            no = item.get("no")
            no = no if isinstance(no, int) and not isinstance(no, bool) and 0 <= no <= 99 else 0
            entry = shown.get(no) if no else None
            out.setdefault(code, {"no": no, "rel": str((entry or {}).get("rel") or ""), "sha": _sha_of(entry)})
    return out


_SHA = re.compile(r"^[0-9a-f]{64}$")


def _sha_of(entry) -> str:
    sha = str((entry or {}).get("sha256") or "").lower()
    return sha if _SHA.match(sha) else ""


def given_of(value) -> dict:
    """``admin_pictures``' mapping as it comes back with a new preview of the order (the bot keeps the draft's
    ``photo_given`` and sends it as the job's ``meta.photo_given``): each code of CODE's shape, ``no`` 0–99, ``rel`` a plain
    path inside inbox/ or "", ``sha`` a sha256 or "" (an older draft's: none); anything else left out."""
    out: dict = {}
    for key, entry in (value.items() if isinstance(value, dict) else []):
        code = str(key or "").strip().upper()
        if not CODE.match(code) or not isinstance(entry, dict) or code in out or len(out) >= 50:
            continue
        no, rel = entry.get("no"), entry.get("rel")
        if not isinstance(no, int) or isinstance(no, bool) or not 0 <= no <= 99 or not isinstance(rel, str):
            continue
        if rel and (not rel.startswith("inbox/") or ".." in rel.split("/") or re.search(r"[\x00-\x1f\x7f]", rel)):
            continue
        sha = entry.get("sha")
        out[code] = {"no": no, "rel": rel, "sha": sha if isinstance(sha, str) and _SHA.match(sha) else ""}
    return out


# 2026-12-05 (a real case: two screenshots of hers, each a collage of ONE style, both unsure to the index; the stage took
# style X from her picture 1 and style Y from her picture 2, and the held hats' sheet put her picture 1 next to every
# hat of Y, 「不是她的图最像的那一款（这一款排第 6）」: the gate picked the picture whose ranking had the code best).  The
# stage knows which picture each hat of its order came from and how it was decided: ``stage_pictures`` hands that to the
# gate (draft_context ``Context.stage``), kept with the draft (``photo_from``, apart from the admin's ``photo_given``: an
# older bot drops a key it does not know, its new preview then shows today's picture, never the admin's words) and sent
# back with a new preview.  The gate holds exactly what it held before; only the picture and the reason a held row shows
# change.  The words are the task notices' (the bot's src/prm/tasks.py HOW_WORDS / COLOUR_WORDS: a test keeps them alike)
HOW_WORDS = {"对图有把握": "对图有把握", "模型比图两次一致": "模型比图", "你给的编码": "你给的编码", "你加的": "你加的",
             "货盘序号或款名": "她说的款", "款名对标题（模型两次一致）": "她说的款名", TEXT_HOW: TEXT_GUESS, PICK_HOW: PICK_HOW,
             HUOPAN_HOW: HUOPAN_HOW, HUOPAN_NAME_HOW: HUOPAN_NAME_HOW, TITLE_HOW: TITLE_HOW}
COLOUR_WORDS = {"named": "她点名的颜色", "all": "她要齐色", "grid": "拼图上的颜色", "index": "颜色照图", CHIP: "截图上选的颜色"}
PHOTO_FROM = "photo_from"            # (the draft's key; worker.PHOTO_FROM, the bot's draft_context.PHOTO_FROM)
STAGE_HOW_CHARS = 40                 # how a hat was decided, as the gate says it, at most


def stage_how(item: dict) -> str:
    """How the stage decided a hat of its order, as the task notices say it (the bot's ``_hat_line`` without the
    picture's number and 「要你看一眼」, which the gate adds): 「模型比图，拼图上的颜色」, 「她说的款，她要齐色」 …"""
    how = str(item.get("how") or "")
    words = [HOW_WORDS.get(how, how[:12])]
    words.append(COLOUR_WORDS.get(str(item.get("colour") or ""), ""))
    if item.get("ours"):
        words.append("我们发的图，她说要")
    return " ".join("，".join(w for w in words if w).split())[:STAGE_HOW_CHARS]


def stage_pictures(items, photos, given=None) -> dict:
    """The picture of hers each hat of the stage's order came from, and how it was decided: ``{code: {"no", "rel", "sha",
    "how"}}`` (``no`` its picture's number, 0 for a hat tied to no picture (a style she named in words); ``rel`` / ``sha``
    the picture by its place and its bytes, as ``admin_pictures`` gives them, "" when it is not here; ``how``
    ``stage_how``).  The picture is the one the question's sheet shows for the same hat (``_picture_of``, by number and
    file name: ``question_rows``).  The admin's own hats (``given``, ``admin_pictures``; 「你给的编码」 / 「你加的」) are his
    and none of these; a hat the shop does not sell is in no order."""
    shown = numbered_pictures(photos)
    given = given if isinstance(given, dict) else {}
    out: dict = {}
    for item in items or []:
        if not isinstance(item, dict) or item.get("missing"):
            continue
        code = str(item.get("code") or "").upper()
        if not CODE.match(code) or code in out or code in given or item.get("colour") in ("admin", "added"):
            continue
        no = item.get("no")
        no = no if isinstance(no, int) and not isinstance(no, bool) and 0 <= no <= 99 else 0
        entry = _picture_of(shown, no, item.get("picture")) if no else None
        out[code] = {"no": no, "rel": str((entry or {}).get("rel") or ""), "sha": _sha_of(entry),
                     "how": stage_how(item)}
    return out


def from_of(value) -> dict:
    """``stage_pictures``' mapping as it comes back with a new preview of the order (the bot keeps the draft's
    ``photo_from`` and sends it as the job's ``meta.photo_from``): ``given_of``'s checks, and ``how`` one short line
    (anything else: "")."""
    out = given_of(value)
    for code, entry in out.items():
        how = next((v.get("how") for k, v in value.items() if str(k or "").strip().upper() == code
                    and isinstance(v, dict)), "")
        how = " ".join(str(how).split()) if isinstance(how, str) else ""
        entry["how"] = "" if re.search(r"[\x00-\x1f\x7f]", how) else how[:STAGE_HOW_CHARS]
    return out


def asks_pictures(gaps) -> bool:
    """Is the admin's question of this preparation the one about her pictures (「认不准的帽子」, the bot's ``pictures``
    gap told first): then its sheet is made (``question_rows``)."""
    gaps = [str(g) for g in gaps or []]
    return "pictures" in gaps and not any(g in gaps for g in TOLD_BEFORE_PICTURES)


def _candidate_code(entry: dict, style: str, cat: Optional["Catalog"], shop: Optional[str]) -> str:
    """The code whose photo stands for a candidate style next to her picture: the colour the index ranks first for her
    picture among that style's (its best colour), else the first code the shop sells of it; "" for none."""
    for hat in entry.get("hats") or []:
        if family_style(hat.get("family")) == style:
            for colour in hat.get("colours") or []:
                for code in colour.get("codes") or []:
                    if CODE.match(str(code or "").upper()):
                        return str(code).upper()
            break
    codes = cat.style_codes(style, shop) if cat is not None and style else []
    return codes[0] if codes else ""


def question_rows(prepared: dict, photos, cat: Optional["Catalog"] = None) -> list:
    """The rows of the sheet that goes with the question about her pictures (``asks_pictures``), in the notice's order:
    each picture the task could not tell (``unresolved``) next to each hat the notice names for it, labelled as it says
    them (「第 3 张图：像 A7…「名字」」, 「第 3 张图：也像 B…」), then each hat it chose from a picture that the notice says
    要你看一眼 (``held``, never one the admin named).  ``[{"entry", "code", "label"}]``: her picture (the one the line
    names: its number in ``numbered_pictures``, its file name between two of one number), the code whose photo goes on
    the right (``_candidate_code``), the row's red words (at most 80 characters).  A candidate with no code to show is
    left out.  2026-12-04: each row says which it is (``kind``: ``candidate`` of an unsure picture, ``held`` a hat to
    look at) and its picture's number (``no``): the worker draws the candidates of one picture on one row of its own
    sheet (``candidate_groups``) and hands only the rest to the index's sheet."""
    shown = numbered_pictures(photos)
    shop = SHOP_OF.get(((prepared.get("account") or {}).get("platform") or ""), "") or None
    rows = []
    for group in candidate_groups(prepared, photos, cat):
        for k, c in enumerate(group["cands"]):
            mark = f"{c['mark']} " if c["mark"] else ""     # (its letter as the notice says it: 「第 3 张图：a 像 …」)
            rows.append({"entry": group["entry"], "code": c["code"], "kind": "candidate", "no": group["no"],
                         "label": f"第 {group['no']} 张图：{mark}{'像' if k == 0 else '也像'} {c['style']}"
                                  + (f"「{c['name']}」" if c["name"] else "")})
    for item in prepared.get("items") or []:
        if (not isinstance(item, dict) or not item.get("held") or not item.get("code") or item.get("missing")
                or item.get("colour") in ("admin", "added")):
            continue
        entry = _picture_of(shown, item.get("no"), item.get("picture"))
        if entry is None:
            continue
        colour = " ".join(str(item.get("colour_name") or "").split())[:10]
        rows.append({"entry": entry, "code": str(item["code"]), "kind": "held", "no": item.get("no"),
                     "label": f"第 {item['no']} 张图：{item['code']}" + (f" {colour}" if colour else "") + "（要你看一眼）"})
    for row in rows:
        row["label"] = row["label"][:80]
    return rows


def _picture_of(shown: list, no, name="") -> Optional[dict]:
    """Her picture N of ``numbered_pictures`` (``shown``), the one of that file name between two of one number."""
    try:
        n = int(no)
    except (TypeError, ValueError):
        return None
    these = [e for k, e in shown if k == n and n > 0]
    return next((e for e in these if name and str(e.get("name") or "") == str(name)), these[0] if these else None)


def candidate_groups(prepared: dict, photos, cat: Optional["Catalog"] = None) -> list:
    """The unsure pictures of the question about her pictures, each ONCE with its candidates (2026-12-04: the sheet had
    her picture again on a row of its own for every candidate, which the owner read as 「两张图放大成了 7 张，全都一样」):
    ``[{"entry", "no", "why", "cands": [{"mark", "style", "name", "code"}]}]`` in the notice's order, QUESTION_TOP
    candidates a picture at most, each with its letter (``mark_candidates``; "" without one), its short name and the code
    whose shop photo stands for it (``_candidate_code``); a candidate with no code to show is left out, a picture with
    none left is none."""
    shown = numbered_pictures(photos)
    shop = SHOP_OF.get((((prepared or {}).get("account") or {}).get("platform") or ""), "") or None
    out = []
    for u in (prepared or {}).get("unresolved") or []:
        entry = _picture_of(shown, u.get("no"), u.get("picture")) if isinstance(u, dict) else None
        if entry is None:
            continue
        cands = []
        for top in [t for t in u.get("top") or [] if isinstance(t, dict)][:QUESTION_TOP]:
            style = str(top.get("style") or "")
            code = _candidate_code(entry, style, cat, shop)
            if code:
                mark = str(top.get("mark") or "")
                cands.append({"mark": mark if len(mark) == 1 and mark in MARKS else "", "style": style,
                              "name": " ".join(str(top.get("name") or "").split())[:20], "code": code})
        if cands:
            out.append({"entry": entry, "no": u["no"], "why": " ".join(str(u.get("why") or "").split())[:60],
                        "cands": cands})
    return out


def jpeg_url(path, short: int = 448) -> str:
    """A picture as M5's request carries it (proto/steps.py ``jpeg_url``): upright, RGB, ``short`` px on its short side at
    most, JPEG, a data URL.  Raises when Pillow cannot open it (the caller then asks nothing)."""
    import base64
    import io
    from PIL import Image, ImageOps
    with Image.open(path) as opened:
        try:
            im = ImageOps.exif_transpose(opened)
        except Exception:
            im = opened
        im = im.convert("RGB")
    if min(im.size) > short:
        f = short / min(im.size)
        im = im.resize((max(1, round(im.width * f)), max(1, round(im.height * f))))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=85)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def ready_draft(block: dict, files: list, marks: dict, intent: str) -> dict:
    """D12–D13: the answer's draft in the shape of a draft job's (src/prm/result.py ``parse_draft`` reads it): the fixed
    reply (sent only after the order is made and verified), the preview, the operator-only sheets, the photo gate's
    marks.  Not ready: it says so (a person looks)."""
    ready = isinstance(block, dict) and block.get("verdict") == "ready"
    return {"intent": intent[:200], "slots": {}, "stage_proposal": "", "message_kind": "other",
            "reply_draft": REPLY_READY, "attachments_to_send": [], "attachments_named": [],
            "needs_attention": not ready, "reason": "" if ready else "寄样单预览还没通过（见平台动作）", "platform": block,
            **({"operator_files": files} if files else {}), **marks}


# ── 2026-12-01: the admin's own words (the bot's PRM_TASK_WORDS, src/prm/task_words.py) ──────────────────────────
# The owner: 「在微信里说话就能改…DeepSeek 把这句话翻成具体改动，先回你「我理解为……」…规矩和安全检查照旧在代码里。」
# ONE request translates the admin's sentence into operations of a fixed vocabulary (WORDS_OPS: the things the fixed answers
# do), and the code checks every one against the task the bot sent (its pictures by number as they will be once the
# admin's answers given so far are prepared: their hats, a style he picked, the lettered candidates; the hats tied to no
# picture; the codes he took out) and the catalogue before it leaves here (``resolve_words``): a picture it has, a letter
# that picture was offered, a style named in words that matches exactly one style (the picture's own and its candidates
# first, the task's, then the whole catalogue: several are never guessed between; a listing that sells two styles names
# neither), a picture 「第K张」 names only when it is one style, a code only when the admin typed it, a colour the style is
# sold in under exactly that name (「白」 is never 米白), one code for it in the right shop, a hat added that the order does
# not have, one removed that it has, a courier this PC has.  The model never gives a code: the codes here are the task's,
# the admin's own typing, or the catalogue's for a style and colour found here; each carries its listing's short title.
# Whatever else the sentence asks (an address, a price, a message to her…) comes back as ``unclear`` with a short why.
# 2026-12-01 (review of c7d7fe9): a picture's hats are replaced (「是」「换成」: ``picture``) or added to (「再加」「还要」:
# ``picture_add``, verb ``also``); what is cut is counted (``cut``, ``unclear_cut``), never dropped without a word.

WORDS_OP = "task_words"             # (the bot's task_words.WORDS_OP; a test keeps them in step)
WORDS_TOKENS = 900
WORDS_CHARS = 300                   # (the bot's task_words.WORDS_CHARS)
WORDS_MAX = 12                      # changes at most (the bot's CHANGES_MAX); more: ``cut`` says how many
UNCLEAR_KEPT = 10                   # not-understood items sent back at most; more: ``unclear_cut``
WORDS_OPS = ("picture", "picture_add", "colour", "pick", "add", "remove", "courier", "again", "stop", "nothing")
OPS_READ = 40                       # ops of one answer read at most (more: counted in ``ops_cut``)
CANNOT_MAX = 20                     # cannot items read at most (more: counted in ``cannot_cut``)
_FILLER = re.compile(r"同一款|同款|一样的|这一款|这款|那一款|那款|的款|款式|款|的帽子|帽子的|的")
_LETTER_REF = re.compile(r"^(?:候选)?\s*([a-zA-Z])\s*(?:款|那款|那个)?$")
_PICTURE_REF = re.compile(r"第?\s*(\d{1,2})\s*(?:张|号图|个图)")
_CODE_REF = re.compile(r"A7\d{6,14}")
_TYPED_CODE = re.compile(r"A7\d{6,14}[A-Z](?:-[A-Z0-9]{1,10})?")

WORDS_PROMPT = """你在帮帽子店的运营改一张给达人的寄样单。运营在微信里说了一句话，你只做一件事：把它翻成下面这几种固定的改动。不要猜，不要补，不要编编码。

运营说的：「{said}」

这张单现在是这样（图按编号；「候选」是机器人认不准那张图时给的几款，字母是它们的记号；「运营回过的」是他已经答过、还没重新准备的）：
{view}

能用的改动（一项一个 JSON 对象，只能用这些）：
- {{"op": "picture", "no": 图号, "style": "款", "colours": ["颜色"], "codes": []}}：第 N 张图就寄这些，原来的不寄了（运营说「第 N 张是…」「换成…」「改成…」）。
- {{"op": "picture_add", "no": 图号, "style": "款", "colours": ["颜色"], "codes": []}}：第 N 张图再加这些，原来的照寄（运营说「再加」「还要」「也要」「多寄一顶」）。
- {{"op": "pick", "no": 图号, "mark": "a"}}：第 N 张图就是候选 a 那一款（运营没说颜色时用这个）
- {{"op": "add", "style": "款", "colours": ["颜色"], "codes": []}}：再加几顶，不跟哪张图（说了是第几张图的就用 picture_add）
- {{"op": "remove", "no": 图号}}：这张图的都不寄；{{"op": "remove", "code": "编码"}} 或 {{"op": "remove", "style": "款", "colours": ["颜色"]}}：不寄单里的这一顶
- {{"op": "courier", "name": "顺丰"}}：改快递
- {{"op": "again"}}：重新准备一次（比如运营说图都点开了、再认一次）
- {{"op": "stop"}}：这件事不办了

style 只能写：候选字母（「a」）、「第K张」（和第 K 张图同一款）、空字符串（这张图现在的那一款）、或者运营原话里说的款名（照抄）。上面列出来的编码不要写进 style；只有运营原话里一字不差写了编码，才写那个编码。colours 照运营原话写颜色（「白」「咖啡」「米色」）。codes 只放运营原话里一字不差写出来的编码。
不属于上面这些的（改地址、改电话、改价格、改件数、给她发消息、建链接、改备注、查物流……）和看不懂的，一项一个写进 cannot：{{"said": "运营原话里的那几个字（照抄，不超过20字）", "why": "为什么这里改不了（不超过12字）"}}。
同一张图只写一项；几张图是同一款就每张图各写一项。

只输出一行 JSON，不要别的文字：{{"ops": [...], "cannot": [...]}}"""


def _int(value) -> Optional[int]:
    if isinstance(value, bool):
        return None
    try:
        n = int(str(value).strip())
    except (TypeError, ValueError):
        return None
    return n if 0 < n < 100 else None


def check_words(obj) -> Optional[dict]:
    """The model's answer as the code reads it: ``{"ops": [...], "cannot": [...], "ops_cut", "cannot_cut"}``, each op of
    WORDS_OPS with its fields cut to shape (a 「colour」 op is a picture's colour: ``colours``), anything else left out;
    OPS_READ ops and CANNOT_MAX cannot items read, how many more there were counted (never dropped without a word); None
    when it is no such object."""
    if not isinstance(obj, dict) or not isinstance(obj.get("ops"), list):
        return None
    ops = []
    for o in obj["ops"][:OPS_READ]:
        if not isinstance(o, dict) or o.get("op") not in WORDS_OPS:
            continue
        colours = o.get("colours")
        colours = [colours] if isinstance(colours, str) else colours if isinstance(colours, list) else []
        if o.get("colour"):
            colours = [*colours, o.get("colour")]
        codes = o.get("codes")
        codes = [codes] if isinstance(codes, str) else codes if isinstance(codes, list) else []
        ops.append({"op": o["op"], "no": _int(o.get("no")), "style": _s(o.get("style"), 40),
                    "mark": _s(o.get("mark"), 3).lower(), "colours": [c for c in (_s(x, 12) for x in colours) if c][:20],
                    "codes": [c for c in (_s(x, 30).upper() for x in codes) if c][:20], "code": _s(o.get("code"), 30).upper(),
                    "name": _s(o.get("name"), 10)})
    cannot = [{"said": _s(c.get("said"), 30), "why": _s(c.get("why"), 24)} for c in obj.get("cannot") or []
              if isinstance(c, dict)] if isinstance(obj.get("cannot"), list) else []
    cannot = [c for c in cannot if c["said"] or c["why"]]
    return {"ops": ops, "cannot": cannot[:CANNOT_MAX], "ops_cut": max(0, len(obj["ops"]) - OPS_READ),
            "cannot_cut": max(0, len(cannot) - CANNOT_MAX)}


def _hat_of(h) -> Optional[dict]:
    code = str((h or {}).get("code") or "").upper() if isinstance(h, dict) else ""
    if not CODE.match(code):
        return None
    return {"code": code, "colour": _s(h.get("colour"), 10), "style": _s(h.get("style"), 20) or style_of(code)}


def _pictures_of(meta: dict) -> dict:
    """The bot's pictures (``meta.pictures``) by number: ``{no: {"hats": [{"code", "colour", "style"}], "choices":
    {letter: style}, "styles": [its hats' styles, or the one the admin picked], "pick", "why", "dropped", "same",
    "answered"}}``; ``style`` is its one style ("" for none or several)."""
    out = {}
    for p in meta.get("pictures") or []:
        if not isinstance(p, dict) or _int(p.get("no")) is None:
            continue
        hats = [h for h in (_hat_of(x) for x in p.get("hats") or []) if h]
        choices = {str(m).lower(): str(s) for m, s in (p.get("choices") or {}).items()
                   if re.fullmatch(r"[a-zA-Z]", str(m)) and isinstance(s, str) and s} \
            if isinstance(p.get("choices"), dict) else {}
        pick = _s(p.get("pick"), 20)
        styles = list(dict.fromkeys(h["style"] for h in hats)) or ([pick] if pick else []) or \
            ([_s(p.get("style"), 20)] if _s(p.get("style"), 20) else [])
        out[_int(p["no"])] = {"hats": hats, "choices": choices, "styles": styles,
                              "style": styles[0] if len(styles) == 1 else "", "pick": pick,
                              "why": _s(p.get("why"), 40), "dropped": p.get("dropped") is True,
                              "same": _s(p.get("same"), 30).upper(), "answered": p.get("answered") is True}
    return out


def _extra_of(meta: dict) -> list:
    return [{**h, "answered": x.get("answered") is True} for x in meta.get("extra") or []
            for h in [_hat_of(x)] if h]


def _style_titles(cat: "Catalog", meta: dict) -> dict:
    """{style: {titles}}: every listing title of each style the catalogue sells (a listing that sells several styles, a
    merged link, names none of them), and the titles the bot knows."""
    out: dict = {}
    for (_shop, _id), it in cat.items.items():
        styles = {style_of(s.get("code")) for s in it.get("skus") or [] if isinstance(s, dict)}
        styles.discard("")
        if len(styles) == 1 and it.get("title"):
            out.setdefault(styles.pop(), set()).add(str(it["title"]))
    for st, title in (meta.get("titles") or {}).items() if isinstance(meta.get("titles"), dict) else ():
        if isinstance(title, str) and title.strip():
            out.setdefault(str(st), set()).add(title)
    return out


def _short_title(style: str, titles: dict) -> str:
    names = sorted(titles.get(style) or [], key=len)
    return " ".join(names[0].split())[:14] if names else ""


def words_view(meta: dict, cat: "Catalog") -> str:
    """The task as the prompt shows it, as it will be once the admin's answers given so far are prepared: each picture by
    its number (what it sends, the style he picked, its candidates by letter, that it is the same hat as another, that
    the order has nothing of it; 「运营回过的」 where he answered), the hats tied to no picture, the codes he took out,
    the courier.  Codes and titles only: nothing of hers."""
    titles = _style_titles(cat, meta)
    rows = []
    for no, p in sorted(_pictures_of(meta).items()):
        said = "（运营回过的）" if p["answered"] else ""
        if p["dropped"]:
            rows.append(f"- 第 {no} 张图：运营说过这张不寄")
            continue
        if p["hats"]:
            rows.append(f"- 第 {no} 张图：现在寄 " + "、".join(
                f"{h['code']} {h['colour']}".strip() + f"（款 {h['style']}「{_short_title(h['style'], titles)}」）"
                for h in p["hats"]) + said)
        elif p["pick"]:
            rows.append(f"- 第 {no} 张图：寄 {p['pick']}「{_short_title(p['pick'], titles)}」那款，颜色还没定" + said)
        elif p["same"]:
            rows.append(f"- 第 {no} 张图：和单里的 {p['same']} 是同一顶，没有单独寄")
        if p["choices"] and not p["hats"] and not p["pick"]:
            rows.append(f"- 第 {no} 张图：认不准，候选 " + "，".join(
                f"{m} = {s}「{_short_title(s, titles)}」" for m, s in sorted(p["choices"].items())))
        elif p["choices"]:
            rows.append(f"- 第 {no} 张图的候选：" + "，".join(
                f"{m} = {s}「{_short_title(s, titles)}」" for m, s in sorted(p["choices"].items())))
        elif not p["hats"] and not p["pick"] and not p["same"]:
            rows.append(f"- 第 {no} 张图：单里没有它" + (f"（{p['why']}）" if p["why"] else ""))
    extra = _extra_of(meta)
    if extra:
        rows.append("- 不跟图的：" + "、".join(f"{h['code']} {h['colour']}".strip() + ("（运营回过的）" if h["answered"]
                                                                                      else "") for h in extra))
    removed = [str(c).upper() for c in meta.get("removed") or [] if CODE.match(str(c).upper())]
    if removed:
        rows.append("- 运营去掉过的：" + "、".join(removed))
    if meta.get("courier"):
        rows.append(f"- 快递：{courier_word(str(meta['courier']).upper())}" + ("（运营回过的）" if meta.get("courier_answered")
                                                                              else ""))
    return "\n".join(rows) or "- （还没有图，也还没有帽子）"


def _one_style(no: int, p: dict) -> tuple:
    """``(style, why)`` of picture ``no`` as a reference (its own style, 「第K张」): its one style, or why none (none yet,
    several: named)."""
    if len(p["styles"]) > 1:
        return "", f"第 {no} 张图有 {len(p['styles'])} 款（{'、'.join(p['styles'][:3])}）：说是哪一款"
    if not p["styles"]:
        return "", f"第 {no} 张图还没定是哪一款"
    return p["styles"][0], ""


def _style_for(phrase: str, no: Optional[int], pics: dict, meta: dict, cat: "Catalog", titles: dict,
               typed_styles: set = frozenset()) -> tuple:
    """The style a phrase of the model's names, for picture ``no`` (None: an added hat): ``(style, note, why)``, ``why``
    saying why none (never a guess).  Empty: the picture's own one style (an added hat: the order's one style); a letter:
    that picture's candidate; 「第K张」: picture K's one style; a code: only one the admin typed (``typed_styles``) that
    the shop sells or the task has; words: the styles whose listing titles hold them, the picture's own and its
    candidates first, then the task's, then the catalogue's (several at a level: not guessed), else the one title the
    catalogue's bigrams find."""
    phrase = " ".join(str(phrase or "").split())
    task_styles = [s for p in pics.values() for s in [*p["styles"], *p["choices"].values()] if s]
    task_styles += [h["style"] for h in _extra_of(meta) if h["style"]]
    if not phrase:
        if no is not None:
            style, why = _one_style(no, pics[no])
            return (style, "", "") if style else ("", "", why + ("：说款名或者候选字母" if "说" not in why else ""))
        order = list(dict.fromkeys(h["style"] for p in pics.values() for h in p["hats"]))
        order += [h["style"] for h in _extra_of(meta) if h["style"] not in order]
        return (order[0], "", "") if len(order) == 1 else ("", "", "没说加哪一款")
    letter = _LETTER_REF.match(phrase)
    if letter:
        mark = letter.group(1).lower()
        if no is not None and mark in pics[no]["choices"]:
            return pics[no]["choices"][mark], "", ""
        return "", "", f"第 {no} 张图没有候选 {mark}" if no is not None else f"候选 {mark} 是哪张图的没说"
    ref = _PICTURE_REF.search(unicodedata.normalize("NFKC", phrase))
    if ref:
        k = int(ref.group(1))
        if k not in pics:
            return "", "", f"没有第 {k} 张图"
        style, why = _one_style(k, pics[k])
        return (style, f"第 {k} 张图那款", "") if style else ("", "", why)
    code = _CODE_REF.search(unicodedata.normalize("NFKC", phrase).upper())
    if code:
        style = code.group(0)                        # (A7 and its digits: the style of any of its codes)
        if style not in typed_styles:
            return "", "", f"「{phrase}」不是你写的编码：说款名或者候选字母"
        if cat.sells(style) or style in task_styles:
            return style, "", ""
        return "", "", f"店里没有 {code.group(0)} 这一款"
    words = _norm(_FILLER.sub("", phrase)).replace("ace7cn", "") or _norm(phrase)
    if len(words) < 2:
        return "", "", f"「{phrase}」是哪一款没看懂"
    own = [s for s in ([*pics[no]["styles"], *pics[no]["choices"].values()] if no is not None else []) if s]
    every = sorted({style_of(c) for c in cat.by_code} - {""})
    for level in (own, task_styles, every):
        hits = list(dict.fromkeys(s for s in level if any(words in _norm(t) for t in titles.get(s) or ())))
        if len(hits) == 1:
            return hits[0], "", ""
        if len(hits) > 1:
            return "", "", f"「{phrase}」对上了好几款（{'、'.join(hits[:3])}）：写编码或者候选字母"
    found = cat.title_candidates(phrase)
    if len(found) == 1:
        return found[0][0], "", ""
    if found:
        return "", "", f"「{phrase}」对上了好几款（{'、'.join(s for s, _ in found[:3])}）：写编码或者候选字母"
    return "", "", f"店里找不到「{phrase}」这一款：写编码或者候选字母"


def words_colour(options: dict, word: str) -> Optional[str]:
    """The colour name of ``options`` (``{name: codes}``) the admin's word names: exactly that name, 「色」 or not, and
    only one (2026-12-01, review of c7d7fe9: 「白」 is never 米白, 「棕」 never 咖啡); None otherwise."""
    w = _norm(word).replace("色", "")
    hits = [c for c in options if w and _norm(c).replace("色", "") == w]
    return hits[0] if len(hits) == 1 else None


def _codes_for(style: str, op: dict, typed: set, order: dict, cat: "Catalog", shop: Optional[str],
               titles: dict) -> tuple:
    """The hats an op names in ``style``: the codes the admin typed himself (each a real SKU of the shop, or one the order
    has) and one code a colour word names (``words_colour``: the style sells exactly that colour in the shop, one code for
    it).  ``([{"code", "colour", "title"}], why)``."""
    out = []
    for code in op["codes"]:
        if code not in typed:
            return [], f"{code} 不是你写的编码"
        known = code in order or (CODE.match(code) and (cat.listing(code, shop) if shop else cat.by_code.get(code)))
        if not known:
            return [], f"店里没有 {code} 这个编码" + ("（这个平台的店）" if shop else "")
        if style and style_of(code) != style:
            return [], f"{code} 不是 {style} 这一款的"
        out.append({"code": code, "colour": order.get(code) or cat.colour.get(code) or ""})
    for word in op["colours"]:
        options = cat.style_colours(style, shop) if style else {}
        if not options:
            return [], f"店里没在卖 {style}" if style else "没说是哪一款"
        name = words_colour(options, word)
        if name is None:
            return [], f"{style} 没有叫「{word}」的颜色（有：{'、'.join(list(options)[:6])}）"
        codes = options[name]
        if len(codes) != 1:
            return [], f"{name}有 {len(codes)} 个编码（尺码不一样）：写编码"
        out.append({"code": codes[0], "colour": name})
    seen, kept = set(), []
    for h in out:
        if h["code"] not in seen:
            seen.add(h["code"])
            kept.append({**h, "title": _short_title(style_of(h["code"]), titles)})
    return kept, ""


def resolve_words(ops: list, meta: dict, cat: "Catalog", couriers=(), said: str = "") -> tuple:
    """The model's ops checked and turned into the bot's changes (src/prm/task_words.py ``VERBS``): ``(changes,
    unclear)``, every change there is (``understand`` cuts them to WORDS_MAX and counts the rest).  Each change carries
    codes the task has, the admin typed, or this code found in the catalogue (never the model's), each with its listing's
    short title; an op that fails a check is one ``unclear`` with its why."""
    pics = _pictures_of(meta)
    titles = _style_titles(cat, meta)
    shop = SHOP_OF.get(str(meta.get("platform") or "").upper())
    order = {h["code"]: h["colour"] for p in pics.values() for h in p["hats"]}
    order.update({h["code"]: h["colour"] for h in _extra_of(meta)})
    removed = {str(c).upper() for c in meta.get("removed") or []}
    text = unicodedata.normalize("NFKC", str(said or "")).upper()
    typed = {c.upper() for c in _TYPED_CODE.findall(text)}
    typed_styles = set(_CODE_REF.findall(text))
    allowed = [str(c).upper() for c in couriers or []]
    changes, unclear, added = [], [], set()

    def no_good(why: str) -> None:
        unclear.append({"said": "", "why": why[:60]})

    def titled(hats: list) -> list:
        return [{**h, "title": h.get("title") or _short_title(style_of(h["code"]), titles)} for h in hats]

    for op in ops:
        kind, no = op["op"], op["no"]
        if kind == "nothing":
            continue
        if kind in ("again", "stop"):
            changes.append({"verb": kind})
            continue
        if kind == "courier":
            name = op["name"]
            code = COURIERS.get(name) or COURIERS.get(name.upper()) or (name.upper() if name.upper() in
                                                                         COURIERS.values() else "")
            if not code:
                no_good(f"快递「{name}」认不出")
            elif allowed and code not in allowed:
                no_good(f"这台电脑寄样没配{courier_word(code)}")
            else:
                changes.append({"verb": "courier", "courier": code})
            continue
        if kind in ("picture", "picture_add", "colour", "pick") or (kind == "remove" and no is not None
                                                                     and not op["code"] and not op["colours"]):
            if no is None or no not in pics:
                no_good(f"没有第 {no} 张图" if no is not None else "没说第几张图")
                continue
        if kind == "pick":
            style = pics[no]["choices"].get(op["mark"])
            if not style:
                no_good(f"第 {no} 张图没有候选 {op['mark']}")
                continue
            changes.append({"verb": "mark", "no": no, "mark": op["mark"], "title": _short_title(style, titles)})
            continue
        if kind == "remove":
            if no is not None and not op["code"] and not op["colours"]:
                changes.append({"verb": "drop", "no": no})
                continue
            if op["code"]:
                code = op["code"]
                if code not in order:
                    no_good(f"{code} 已经去掉了" if code in removed else f"单里没有 {code}")
                    continue
                changes.append({"verb": "remove", "codes": titled([{"code": code, "colour": order[code]}])})
                continue
            style, _, why = (_style_for(op["style"], None, pics, meta, cat, titles, typed_styles) if op["style"]
                             else ("", "", ""))
            if why:
                no_good(why)
                continue
            hats = []
            for word in op["colours"]:
                w = _norm(word).replace("色", "")
                hit = [c for c, colour in order.items() if w and _norm(colour).replace("色", "") == w
                       and (not style or style_of(c) == style)]
                if len(hit) != 1:
                    there = "、".join(sorted({colour for colour in order.values() if colour}))[:40]
                    no_good(f"单里有 {len(hit)} 顶「{word}」的：写编码" if hit else
                            f"单里没有叫「{word}」的帽子" + (f"（有：{there}）" if there else ""))
                    hats = []
                    break
                hats.append({"code": hit[0], "colour": order[hit[0]]})
            if hats:
                changes.append({"verb": "remove", "codes": titled(hats)})
            elif not op["colours"]:
                no_good("没说去掉哪一顶")
            continue
        # a picture's hats ("picture", "colour": replaced; "picture_add": added to) or hats added ("add"); codes and no
        # style: the codes' own style
        if not op["style"] and op["codes"] and CODE.match(op["codes"][0]):
            style, note, why = style_of(op["codes"][0]), "", ""
        else:
            style, note, why = _style_for(op["style"], no if kind != "add" else None, pics, meta, cat, titles,
                                          typed_styles)
        if why:
            no_good(why)
            continue
        hats, why = _codes_for(style, op, typed, order, cat, shop, titles)
        if why:
            no_good(why)
            continue
        if kind in ("add", "picture_add"):
            if kind == "picture_add" and pics[no]["pick"] and not pics[no]["hats"]:
                no_good(f"第 {no} 张图刚挑了款、颜色还没定：等准备好了再加")
                continue
            fresh = [h for h in hats if h["code"] not in order and h["code"] not in added]
            for h in hats:
                if h not in fresh:
                    no_good(f"{h['code']} 已经在单里了")
            if not hats:
                no_good("没说加哪个颜色")
            if fresh:
                added.update(h["code"] for h in fresh)
                if kind == "add":
                    changes.append({"verb": "add", "codes": fresh, **({"note": note} if note else {})})
                else:
                    changes.append({"verb": "also", "no": no, "codes": fresh})
            continue
        if not hats:
            mark = next((m for m, s in pics[no]["choices"].items() if s == style), "")
            if mark:
                changes.append({"verb": "mark", "no": no, "mark": mark, "title": _short_title(style, titles)})
            else:
                no_good(f"第 {no} 张图要哪个颜色没说")
            continue
        if {h["code"] for h in hats} == {h["code"] for h in pics[no]["hats"]}:
            no_good(f"第 {no} 张图本来就是这样")
            continue
        changes.append({"verb": "code", "no": no, "codes": hats,
                        **({"note": note} if note and style not in pics[no]["styles"] else {})})
    return changes, unclear


def understand(asker: dict, meta: dict, cat: "Catalog", couriers=()) -> dict:
    """The admin's words (``meta.said``) translated once (WORDS_PROMPT over ``words_view``), checked
    (``resolve_words``): ``{"ok", "changes", "unclear", "cut", "unclear_cut", "why"}``: WORDS_MAX changes at most and
    how many more (``cut``), UNCLEAR_KEPT not-understood items and how many more (``unclear_cut``): nothing goes without
    a word.  The model's 「cannot」 come first, their quoted words kept only when they are the admin's own.  Unreadable, a
    timeout, an HTTP error: ``ok`` False, nothing (never a guessed change)."""
    said = " ".join(str(meta.get("said") or "").split())[:WORDS_CHARS]
    if not said:
        return {"ok": True, "changes": [], "unclear": [], "cut": 0, "unclear_cut": 0, "why": "没有话"}
    value, why = judged(asker, WORDS_PROMPT.format(said=said, view=words_view(meta, cat)), check_words, WORDS_TOKENS)
    if value is None:
        return {"ok": False, "changes": [], "unclear": [], "cut": 0, "unclear_cut": 0, "why": why}
    changes, unclear = resolve_words(value["ops"], meta, cat, couriers, said)
    cannot = []
    for c in value["cannot"]:
        quoted = c["said"] if c["said"] and _flat(c["said"]) and _flat(c["said"]) in _flat(said) else ""
        cannot.append({"said": quoted, "why": c["why"] or "这里改不了"})
    unclear = cannot + unclear
    return {"ok": True, "changes": changes[:WORDS_MAX], "unclear": unclear[:UNCLEAR_KEPT],
            "cut": max(0, len(changes) - WORDS_MAX) + value["ops_cut"],
            "unclear_cut": max(0, len(unclear) - UNCLEAR_KEPT) + value["cannot_cut"], "why": ""}

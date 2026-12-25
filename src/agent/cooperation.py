"""Current cooperation per dossier. Interpret dialogue in the session, count styles here.

A selection is editable. Styles reserved before an ERP write survive a crash or an
uncertain receipt. Only an explicit new round from the owner clears those styles.
"""
from __future__ import annotations

import json
import re
import secrets
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

from . import dossier
from .base import ToolError

LIMIT = 3
CHANGED = "本次合作、选款或达人归属已变化，请重新核对"
OVER = "本次置换累计最多三款，等达人自己重选，不挑款、不拆单、不承诺多寄。"
RULE = "老师，公司规定每次置换合作最多可以安排三款哦～"
PROMPT = RULE + "麻烦您从这些款里挑出最喜欢的三款告诉我呀～"
ROUTINE = ("达人寄样先核本次档案、聊天、合并转发和后续确认。普通选款寄样无置换约定或特殊条件，默认按直播带货办理，"
           "即使没写直播或选了四五款，也不问店主或达人合作方式，不记成已谈定。已定置换仍累计限三款。"
           "新提置换、借样、付费或约定冲突另核实。对图、补色、换说法不重问，账号等必要问题单独核实。")


def style(raw):
    if not isinstance(raw, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]{2,63}", raw.strip()):
        raise ToolError("选款请写核实的款号或商家编码，不按图片张数猜。")
    code = raw.strip().upper()
    if dossier.has_numbers(code):
        raise ToolError("编码疑似个人信息，请重新核对。")
    # Same dated catalogue alias as products(), then the shop's 11-character style.
    dated = re.fullmatch(r"[A-Z][A-Z0-9_-]*?20(\d{6})0(\d{3})(?:[A-Z]-[A-Z0-9]+)?", code)
    if dated:
        return "A7" + dated[1] + dated[2]
    return code[:11] if re.fullmatch(r"[A-Z]\d{10}(?:[A-Z]+[-_][A-Z0-9_-]+|[-_][A-Z0-9_-]+)?", code) else code


def current(db, cid):
    row = db.execute("SELECT data FROM creator_cooperation WHERE creator_id=?", (cid,)).fetchone()
    return json.loads(row[0]) if row else None


def save(db, cid, state):
    state["version"] = secrets.token_hex(12)
    db.execute("INSERT OR REPLACE INTO creator_cooperation VALUES (?,?)", (cid, json.dumps(state, ensure_ascii=False)))


def merge(db, keep, drop):
    """Preserve both sets of occupied styles when duplicate profiles are merged."""
    other = current(db, drop)
    if not other:
        return
    state = current(db, keep)
    if state:
        if state["mode"] != other["mode"]:
            raise dossier.DossierError("两份档案的合作方式冲突，先核实、统一本次合作再合并。")
        for key in ("choices", "fixed"):
            state[key] = sorted(set(state[key]) | set(other[key]))
        state["over"] = state["over"] or other["over"]
        state["round"] = max(state["round"], other["round"])
    save(db, keep, state or other)
    db.execute("DELETE FROM creator_cooperation WHERE creator_id=?", (drop,))


def describe(state):
    label = f"本次合作（第{state['round']}轮，{state['source']}）：" + state["mode"]
    if state["mode"] != "置换":
        return label
    fixed = set(state["fixed"])
    choices = set(state["choices"]) - fixed

    def shown(codes):
        return "、".join(sorted(codes)[:15]) or "无"

    return (f"{label}，累计最多三款。已占用（含结果待核实）{shown(fixed)}，待选 {shown(choices)}。"
            + (OVER if exceeded(state) else f"共 {len(fixed | choices)}/3 款。"))


def exceeded(state):
    return state["mode"] == "置换" and (state["over"] or len(set(state["fixed"] + state["choices"])) > LIMIT)


def wording(state):
    used = len(state["fixed"])
    if not used:
        return PROMPT
    if used >= LIMIT:
        return RULE + "这次的三款名额已经用完啦，暂时没法再加款了，谢谢理解～"
    return RULE + f"这次已经选定了{used}款，麻烦您再挑{LIMIT - used}款最喜欢的告诉我呀～"


def linked(db, ref):
    return {r[0] for r in db.execute("SELECT creator_id FROM links WHERE ref=?", (ref,))}


def _proof(ctx, op, mode):
    owner = ctx.by in ("operator", "") and ctx.shared_request
    data = owner or (ctx.cooperation_chat if ctx.by == "look" else "")
    quote = str(op.get("source") or "").strip()
    if not data or not 2 <= len(quote) <= 120 or quote not in data:
        raise ToolError("请从本聊天 chat_read 或本次店主原话中摘录合作依据，不猜。")
    # Check the whole clause. A cropped 置换 inside 不做置换 or a question is not evidence.
    lines = [s for s in data.splitlines() if quote in s]
    if mode:
        key = "置换" if mode == "置换" else "直播"
        doubtful = r"[?？]|吗|么|是否|还是|或者|考虑|想问|如果|暂不|没有|不.{0,5}" + key + "|" + key + r"(?:不了|不行|不做)"
        agreed = any(not re.search(doubtful, s) and not ("置换" in s and "直播" in s)
                     and not re.search(r"哪|怎么|几款|多少|能否|希望|想做|打算|倾向|待定|不确定|选一|取消|拒绝|不接", s)
                     for s in lines)
        # A forwarded question counts only with a quoted, adjacent positive answer.
        answer = str(op.get("answer") or "")
        if answer and re.fullmatch(r"(?:是的|对的|对|是|可以的|没错)[哦呀哈～~。！!，,]*", answer):
            rows = data.splitlines()
            agreed |= any(quote in line and re.search("只能?" + key + "[吗么?？]", line)
                          and re.search(r"(?:^|[：: ]+)" + re.escape(answer) + r"(?:$|[，,。！!])", rows[i+1])
                          for i, line in enumerate(rows[:-1]))
        if key not in quote or not agreed:
            raise ToolError("未看到明确谈定的合作方式，不能按提问、否定或备选方案认定。")
    return quote


def _prior_styles(db, cid, ctx, orders):
    """Only actual results of this turn's read. Resolve even masked accounts uniquely."""
    if not isinstance(orders, list) or len(orders) > 20:
        raise ToolError("prior_orders 请写本次已有寄样单的单号列表。")
    styles = set()
    for no in orders:
        account, status, codes = ctx.prior_samples.get(str(no), (None, None, None))
        if (not codes or status not in ("INIT", "WAITING_SEND", "SENT", "SIGNED")
                or dossier._the_creator(db, account) != cid):
            raise ToolError("限本轮 her_orders 查到、账号唯一对应她且有效的寄样单。")
        styles.update(style(code) for code in codes)
    return styles


def _owner_change(store, cid, request, new, mode):
    """An unambiguous owner instruction may use a name instead of a number."""
    target = rf"#?{cid}"
    name = store.get(cid)["name"]
    if [h["id"] for h in store.find(name) if h["score"] >= 70] == [cid]:
        target = rf"(?:{target}|{re.escape(name)})"
    action = r"(?:开始|开启|开)?新一轮(?:合作)?" if new else r"(?:这次|本次)?(?:合作)?改(?:为|成)"
    return re.fullmatch(rf"\s*(?:请)?(?:把|给)?{target}[，, ]*{action}[，, ]*(?:是|做|按|走)?{mode}[。！!]?\s*", request)


def remember(store, cid, ctx, op):
    """The model may cite a concluded agreement, never turn a creator's request into a reset."""
    owner = ctx.by in ("", "operator") and bool(ctx.shared_request)
    mode = op.get("mode")
    if mode not in (None, "置换", "直播带货"):
        raise ToolError("mode 写置换或直播带货。")
    if any(type(op.get(k, False)) is not bool for k in ("new_round", "replace", "over")):
        raise ToolError("new_round、replace、over 只能写 true 或 false。")
    codes = op.get("styles", [])
    if not isinstance(codes, list) or len(codes) > 100:
        raise ToolError("styles 写核实的款号列表。")
    selected = {style(c) for c in codes}
    new, replace = op.get("new_round"), op.get("replace")
    if op.get("over") and (not ctx.focus or ctx.by != "look"):
        raise ToolError("仅本聊天明确说超出三款时可标 over。")
    with store._mutex, store.db as db:
        db.execute("BEGIN IMMEDIATE")
        if store.get(cid)["id"] != cid:
            raise ToolError(CHANGED)
        if not owner and (ctx.by != "look" or not ctx.focus or linked(db, ctx.focus) != {cid}):
            raise ToolError("只记本聊天唯一绑定的达人。多人或归属不清先核实。")
        old = current(db, cid)
        if old and new and old.get("started") == [ctx.session, ctx.turn]:
            raise ToolError("本条店主指令已开过新一轮，不重复清零。")
        if not old and not mode:
            raise ToolError("未记合作方式。" + ROUTINE)
        if new or (old and mode and old["mode"] != mode):
            if not owner or not mode:
                raise ToolError("不能凭对方换说法换合作或清零，须店主明确确认。")
            verb = "新一轮" if new else "改为"
            if not _owner_change(store, cid, ctx.shared_request, new, mode):
                raise ToolError(f"请店主单独明确发「#{cid} {verb}{mode}」。")
        if not old or new or (mode and mode != old["mode"]):
            try:
                _proof(ctx, op, mode)
            except ToolError as exc:
                if not old and not new and mode == "直播带货":
                    raise ToolError(f"{exc} 默认流程不用写 cooperation。{ROUTINE}") from None
                raise
            state = dict(mode=mode, source="店主" if owner else "聊天 " + ctx.focus,
                         started=[ctx.session, ctx.turn] if new else (old or {}).get("started"),
                         round=(old["round"] + int(bool(new))) if old else 1,
                         fixed=[] if not old or new else old["fixed"], choices=[], over=False)
        else:
            state = dict(old)
        if state["mode"] == "置换":
            occupied = _prior_styles(db, cid, ctx, op.get("prior_orders", []))
            state["fixed"] = sorted(set(state["fixed"]) | occupied)
            if replace or op.get("over"):
                quote = _proof(ctx, op, None)
                if op.get("over") and (not re.search(r"(?:[四五六七八九十]|[4-9]|[1-9]\d+)款", quote)
                                       or re.search(r"[?？]|不[选要]|不要|图片|张图", quote)):
                    raise ToolError("未明确要四款或以上，先去重认款，不按图片数判断。")
                if replace and (not selected or op.get("over") or not re.search(r"改成|换成|重选|就[要选定这那]|只[要选]|最终|最后|去掉|不要", quote)
                                or re.search(r"[?？]|追加|再加|再要|另加|不换|没换|不改|暂不|不是", quote)):
                    raise ToolError("让她明确重选后再用 replace 写完整清单，不替她删款。")
            state["choices"] = sorted((set() if replace else set(state["choices"])) | selected)
            state["over"] = bool(op.get("over") or (state["over"] and not replace))
        if state != old:
            save(db, cid, state)
    if selected or op.get("over") or (op.get("prior_orders") and state["mode"] == "置换" and state["choices"]):
        queue(ctx, state)
    return describe(state)


def queue(ctx, state):
    if ctx.by == "look":
        ctx.exchange_reply = wording(state) if exceeded(state) else ""


@contextmanager
def database(settings, write=False):
    path = Path(settings.agent_home) / "dossiers.db"
    if not path.exists():
        yield None
        return
    mode = "rw" if write else "ro"
    with closing(sqlite3.connect(path.resolve().as_uri() + "?mode=" + mode, uri=True, timeout=10)) as db, db:
        if write:
            db.execute("BEGIN IMMEDIATE")
        if not db.execute("SELECT 1 FROM sqlite_master WHERE name='creator_cooperation'").fetchone():
            yield None
        else:
            yield db


_CHOICE = re.compile(r"(?:这次|本次)?(?:合作方式|合作)?(?:是|按|走)?"
                     r"(?:置换(?:还是|或|/)按?直播(?:带货|寄样)?|直播(?:带货|寄样)?(?:还是|或|/)置换)"
                     r"(?:也?还?没谈定|未定|还没定)?(?:，请一并定)?[？?。！!；]?")
_SPECIAL = re.compile(r"借样|借拍|付费|坑位|保底|推广费|特批|自留|送拍|冲突|矛盾|改为|改成|抵扣|换笔记|换推广")


def mentions_exchange(chat):
    """An isolated, explicit refusal is not a negotiation. Keep questions and mixed evidence."""
    if "置换" not in chat:
        return False
    return "置换" in re.sub(r"(?:^|[：:\n])\s*(?:这次|本次)?(?:我们)?不做置换[。！!]?[ \t]*(?=\n|$)", "", chat)


def routine_report(ctx, text):
    """Omit only a standalone choice in a routine look.

    Never discard an accompanying question, a special deal, or an ambiguous chat.
    The default is not a persisted agreement or permission to send.
    """
    if ctx.by != "look" or not ctx.focus or "置换" not in text or not _CHOICE.search(text):
        return text
    chat = ctx.cooperation_chat
    if (mentions_exchange(chat) or not re.search(r"选款|寄样|选品|样品|货盘", chat)
            or _SPECIAL.search(chat) or _SPECIAL.search(text)):
        return text
    try:
        with database(ctx.settings) as db:
            ids = linked(db, ctx.focus) if db else set()
            if len(ids) != 1 or (current(db, ids.pop()) or {}).get("mode") == "置换":
                return text
    except (OSError, ValueError, sqlite3.Error):
        return text
    # Keep the account decision when two pending questions share one predicate.
    text = re.sub(r"(?<=用哪个)、(?:本次|这次)?是?置换还是直播(?:带货)?都还没定", "还没定", text)
    pieces = re.split(r"(?<=[。！？?；\n])|(?=[①②③④])", text)
    kept = [p for p in pieces if not _CHOICE.fullmatch(p.strip().lstrip("-•①②③④ "))]
    return "".join(kept).strip() if len(kept) < len(pieces) else text


def _identity(db, account, focus):
    if db is None:
        return None
    cid = dossier._the_creator(db, account)
    ids = linked(db, focus) if focus else set()
    if focus and cid not in ids and (any(current(db, i) for i in ids) or current(db, cid)):
        raise ToolError("寄样账号与本聊天合作档案未对齐，请先核实绑定。")
    if cid is None and db.execute("SELECT 1 FROM facts JOIN creator_cooperation USING(creator_id) "
                                  "WHERE vkey=? AND state!='rejected'", (dossier.akey(account),)).fetchone():
        raise ToolError("账号对应多份合作档案，请先核实。")
    return cid


def prepare(ctx, account, hats):
    """Accumulate even if an attempted order exceeds three. Never silently trim a draft."""
    focus = ctx.focus if ctx.by == "look" else ""
    with database(ctx.settings, write=True) as db:
        cid = _identity(db, account, focus)
        state = cid and current(db, cid)
        if not state:
            if focus and mentions_exchange(ctx.cooperation_chat):
                raise ToolError("聊天涉及置换，请先核实本次合作并绑定账号、记 cooperation 后整单预览。")
            return {}
        if state["mode"] == "置换":
            if focus and linked(db, focus) != {cid}:
                raise ToolError("多人共用聊天，先核实本次置换对象，不自动计款或回复。")
            codes = {style(h["code"]) for h in hats}
            choices = sorted(set(state["choices"]) | codes)
            if state["choices"] != choices:
                state["choices"] = choices
                save(db, cid, state)
            incomplete = set(choices) - set(state["fixed"]) - codes
    if exceeded(state):
        queue(ctx, state)
        raise ToolError(OVER)
    if state["mode"] == "置换" and incomplete:
        raise ToolError("还有待选款未列入整单，不拆单。确已重选先更新合作档案。")
    return {"cooperation": [cid, state["version"]]}


def check_order(settings, payload, reservation=None):
    if payload.get("action") != "jst.sample_order":
        return ""
    try:
        with database(settings, write=reservation is not None) as db:
            cid = _identity(db, payload.get("creator"), "")
            state = cid and current(db, cid)
            if not state:
                return CHANGED if payload.get("cooperation") else ""
            if exceeded(state):
                return OVER
            if payload.get("cooperation") != [cid, state["version"]]:
                return CHANGED
            if state["mode"] == "置换":
                spec = json.loads((Path(settings.workspace) / payload["spec"]).read_text("utf-8"))
                codes = {style(h if isinstance(h, str) else h["code"]) for h in spec["hats"]}
                if (not codes or codes | set(state["fixed"]) != set(state["choices"] + state["fixed"])
                        or len(codes | set(state["fixed"])) > LIMIT):
                    return CHANGED
                if reservation is not None:
                    reservation.update(cid=cid, previous=dict(state))
                    state["fixed"] = sorted(codes | set(state["fixed"]))
                    state["choices"] = []
                    save(db, cid, state)
                    reservation["version"] = state["version"]
    except (ToolError, OSError, ValueError, KeyError, TypeError, sqlite3.Error):
        return "无法核对合作和选款，暂不建单"
    return ""


def release(settings, reservation):
    """Only a definite non-write can undo a reservation. Never overwrite a concurrent edit."""
    with database(settings, write=True) as db:
        if db is None:
            return False
        cid = reservation["cid"]
        state = current(db, cid)
        if state and state["version"] == reservation["version"]:
            save(db, cid, reservation["previous"])
            return True
    return False


def is_promise(messages):
    return re.search(r"(?:都|全部|一起|全给|都给您|都给你|已|已经|多|再加|额外|给您|给你).{0,5}(?:安排|寄|发货|建单)|"
                     r"(?:[四五六七八九十]|[4-9]|[1-9]\d+)款.{0,6}(?:可以|没问题|行|安排|寄)", "".join(messages)) is not None


def promise_guard(settings, ref):
    """Reject an outstanding promise even if it was drafted before a fourth style arrived."""
    with database(settings) as db:
        if db:
            for cid in linked(db, ref):
                state = current(db, cid)
                if state and exceeded(state):
                    return OVER
    return ""


def reply_token(settings, ref, text):
    with database(settings) as db:
        ids = linked(db, ref) if db else set()
        if len(ids) == 1:
            cid = ids.pop()
            state = current(db, cid)
            if state and exceeded(state) and wording(state) == text:
                return [cid, state["version"]]
    raise ToolError(CHANGED)


def check_reply(settings, payload):
    try:
        if payload.get("selection_reply"):
            return promise_guard(settings, payload["ref"])
        if "exchange" in payload and reply_token(settings, payload["ref"], payload["messages"][0]) != payload["exchange"]:
            return CHANGED
    except (ToolError, OSError, sqlite3.Error, ValueError):
        return CHANGED
    return ""

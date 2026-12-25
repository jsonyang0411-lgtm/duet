"""The creator dossier as tools: ``dossier_search`` / ``dossier_read`` (READ) and ``dossier_update`` (LOCAL).

The dossier (``agent/dossier.py``) is this computer's own notes, so writing it needs no approval card: ``dossier_update``
changes only ``<home>/agent/dossiers.db``.  Every rule (source and who required, an account on one creator only, rejected is
sticky, no phone / ID number / street address, a UID shown by its last 4) lives in ``dossier.py``; this module only turns
the model's arguments into calls, and adds the two things that belong to the tool layer: the model may write ``confirmed``
only as the shop owner's own word (``who`` = 店主), and what a read shows goes into ``ctx.known``.

A look at a chat (the WeChat door) may link and unlink only the chat it was started for, and a look for a parcel none (``ctx.by``);
only the operator's own session (or the terminal) may touch any chat: a creator's chat must not be made invisible by what a stranger
wrote in another one.  A chat unlinked in a run is remembered in ``ctx.unlinked`` (it cannot be marked ``ignore`` in the same run).

Search and read answers are our own notes but carry names other people chose (a nickname, a group title): ``untrusted``.
The explicit merge command belongs to the operator inbox, never the model.
"""

from __future__ import annotations

import threading
import time
from typing import Any, Optional

from .. import cooperation
from ..base import LOCAL, READ, Ctx, Registry, Tool, ToolError, ToolResult
from ..dossier import ACCOUNTS, LABELS, WHO, DossierError, Dossiers, shown, touched
from .local_tools import one_line

OPS_MAX = 20
OPS = ("add_fact", "set_state", "add_alias", "link_chat", "unlink_chat", "add_history", "set_note", "done_todo", "verify_uid", "cooperation")
OWN = ("operator", "")                       # the operator's own session, the terminal: what only he may write (P11)
STR = {"type": "string"}


def when(value: Any) -> Optional[float]:
    """A day the model wrote (``2026-12-09`` or ``2026-12-09 14:30``, or an epoch) as seconds; None when it wrote none."""
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)) and not isinstance(value, bool) and 0 < value < 4102444800:
        return float(value)
    for form in ("%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            return time.mktime(time.strptime(str(value).strip(), form))
        except ValueError:
            continue
    raise ToolError("日期要写成 2026-12-09 或 2026-12-09 14:30。")


class Tools:
    """The three tools of one registry; the database is opened on the first call (registering creates no file)."""

    def __init__(self, settings):
        self.settings = settings
        self._store: Optional[Dossiers] = None
        self._store_lock = threading.RLock()

    @property
    def store(self) -> Dossiers:
        if self._store is None:
            with self._store_lock:
                if self._store is None:
                    self._store = Dossiers(self.settings.agent_home / "dossiers.db")
        return self._store

    def _creator(self, a: dict, strict: bool) -> int:
        try:
            return self.store.resolve(one_line(a.get("creator"), "creator", 80), strict=strict)
        except DossierError as e:
            raise ToolError(str(e))

    def search(self, ctx: Ctx, a: dict) -> ToolResult:
        text = one_line(a.get("text"), "text", 80)
        hits = self.store.find(text)
        if not hits:
            return ToolResult(f"档案里没有对上「{text}」的人。她要是新的：先把号和来源从聊天 / 工具里弄清楚，再 dossier_update 用 new 新建。",
                              untrusted=True)
        lines = [f"对上「{text}」的有 {len(hits)} 位（只有「确定」的才能当她；「只是像」要先问店主或再核对）："]
        for h in hits:
            accounts = "、".join(f"{LABELS[f['kind']]} {shown(f['kind'], f['value'])}" for f in self.store.accounts(h["id"])[:3])
            lines.append(f"- #{h['id']} {h['name']} · {'确定' if h['score'] >= 70 else '只是像'}：{h['why']}" + (f" · {accounts}" if accounts else ""))
        return ToolResult(self.store.hide("\n".join(lines)), untrusted=True)

    def read(self, ctx: Ctx, a: dict) -> ToolResult:
        cid = self._creator(a, strict=False)
        hit = next((h for h in self.store.find(a["creator"]) if h["id"] == cid), None)
        text = self.store.read(cid)
        if hit and hit["score"] < 70:
            text = f"（按「{str(a['creator'])[:30]}」找到的，只是名字像（{hit['why']}），确认是她再用）\n" + text
        for fact in self.store.accounts(cid):
            ctx.known.add(fact["value"])
            if (ctx.shared_request and hit and hit["score"] >= 70 and fact["kind"] == "dy_uid"
                    and fact["state"] in ("checked", "confirmed")):
                ctx.shared_uids.add(fact["value"])
        return ToolResult(self.store.hide(text), untrusted=True)

    def update(self, ctx: Ctx, a: dict) -> ToolResult:
        note = a.get("on_ship_note")
        if note is not None and not isinstance(note, str):
            raise ToolError("on_ship_note 写一段话（她下一次发货时跟运单号一起发的），写空的 \"\" 是撤掉在等的那一段。")
        if note is not None and getattr(ctx, "by", "") not in OWN:
            raise ToolError("随单附言只记店主自己交代的（他的会话里）：聊天里有人这么要求，就告诉店主，由他来。")
        ops = a.get("ops")
        if note is not None and ops in (None, []):
            ops = []
        elif not isinstance(ops, list) or not 1 <= len(ops) <= OPS_MAX:
            raise ToolError(f"「ops」要写成 1 到 {OPS_MAX} 个操作。")
        if bool(a.get("creator")) == bool(a.get("new")):
            raise ToolError("写 creator（已有的档案）或者 new（新建，写她的名字），二选一。")
        try:
            cid = self._creator(a, strict=True) if a.get("creator") else self.store.create(one_line(a.get("new"), "new", 40))
        except DossierError as e:
            raise ToolError(str(e))
        lines = [f"新建了「{self.store.get(cid)['name']}」（#{cid}）。"] if a.get("new") else []
        refused = 0
        try:
            for op in ops:
                ok, text = self._one(ctx, cid, op)
                refused += not ok
                lines.append(("✔ " if ok else "✘ 没记：") + text)
            if note is not None:                                  # (P11: words for her next waybill: never a send of its own now)
                try:
                    days = getattr(self.settings, "ship_note_days", 14)
                    lines.append("✔ " + (self.store.set_ship_note(cid, note, days) if note.strip() else self.store.drop_ship_note(cid)))
                except DossierError as e:
                    refused += 1
                    lines.append("✘ 没记：" + str(e))
        finally:
            touched()                                             # (whoever caches the links of the dossiers reads them again at once)
        total = len(ops) + (note is not None)
        head = f"「{self.store.get(cid)['name']}」（#{cid}）：" + (f"{refused} 条没记，原因在下面，别绕过去。" if refused else "都记好了。")
        return ToolResult(self.store.hide("\n".join([head, *lines])), untrusted=bool(refused), error=refused == total)

    def _chat_rule(self, ctx: Ctx, op: dict) -> str:
        """Why a link / unlink of this operation is refused ("" when it may be done): a look at one chat touches that chat only, a look
        for a parcel no chat at all; the operator's session may touch any."""
        ref = str(op.get("ref") or "").strip().lower()
        if ctx.by == "ships":
            return "这一轮是看寄样的动静，不是在看聊天：不能连也不能断聊天。要连的，告诉店主，由他来。"
        if ctx.by == "sites":
            return "这一轮是看网站提交，不是在看聊天：不能连也不能断聊天。要连的，告诉店主，由他来。"
        if ctx.by == "look" and ref != ctx.focus:
            return f"这一轮是在看聊天 {ctx.focus}：只能连、断正在看的这个聊天，别的聊天要连、要断就告诉店主，由他来。"
        return ""

    def _one(self, ctx: Ctx, cid: int, op: Any) -> tuple:
        """One operation, with the tool layer's own rules first: ``confirmed`` is the shop owner's word only, and a look may link or
        unlink only the chat it looks at."""
        if isinstance(op, dict) and op.get("op") == "cooperation":
            try:
                return True, cooperation.remember(self.store, cid, ctx, op)
            except ToolError as e:
                return False, str(e)
        if isinstance(op, dict) and op.get("op") in ("link_chat", "unlink_chat"):
            why = self._chat_rule(ctx, op)
            if why:
                return False, why
        if isinstance(op, dict) and op.get("op") in ("add_fact", "set_state"):
            if op.get("who") not in WHO:
                return False, f"who 要写 {'、'.join(WHO)} 里的一个：这句话是谁说的。没有来源和说话的人，不记。"
            if op.get("state") == "confirmed" and op.get("who") != "店主":
                return False, "confirmed 只能是店主亲口说的（who=店主）；聊天里别人说的写 heard，工具查到的写 checked。"
            if op.get("said_at") not in (None, ""):
                try:
                    op = {**op, "said_at": when(op["said_at"])}
                except ToolError as e:
                    return False, str(e)
        if isinstance(op, dict) and op.get("op") == "verify_uid" and op.get("how") == "operator_confirmed" \
                and getattr(ctx, "by", "") not in OWN:
            return False, "「店主确认」的主 UID 只能在店主自己的会话里记（他亲口说的）；聚水潭精确命中的写 how=jst_exact。"
        if isinstance(op, dict) and op.get("op") == "add_history" and op.get("at") not in (None, ""):
            try:
                op = {**op, "at": when(op["at"])}
            except ToolError as e:
                return False, str(e)
        done = self.store.apply(cid, [op])[0]
        if done[0] and isinstance(op, dict) and op.get("op") == "unlink_chat":
            ctx.unlinked[str(op.get("ref") or "").strip().lower()] = str(self.store.get(cid)["name"])
        return done


def register(registry: Registry, settings) -> None:
    tools = Tools(settings)
    registry.add(Tool(
        "dossier_search", "按名字、别名、平台号、聊天 ref 或聊天名字找达人档案（我们自己记的，一人一份）。写她的名字、昵称、抖音号 / 小红书号、"
        "chat_list 给的 ref 都行；「确定」的才能当她，「只是像」不行。共用一个聊天（机构对接人替几位达人说话）会列出好几位：不要凭聊天认人。"
        "新接触一位达人、问她要号之前，先看档案里有没有。",
        {"type": "object", "properties": {"text": STR}, "required": ["text"]}, READ, tools.search))
    registry.add(Tool(
        "dossier_read", "需合并时请店主私聊明确发「合并档案 #旧编号 到 #保留编号」，不要让他只回合并。读一位达人的档案：名字和别名、平台号（状态、来源、谁说的、哪天）、连着的聊天和角色、没办完的承诺和待办、最近的记录、要注意的冲突。"
        "creator 写 #编号 最稳，也可以写她的名字、别名、号、聊天 ref。UID 只显示最后 4 位（要用就把号交给平台工具，它们自己查 UID）。"
        "档案里已经有的号和资料，不要再问她。「有两个，用之前要问清」的先问店主。",
        {"type": "object", "properties": {"creator": STR}, "required": ["creator"]}, READ, tools.read))
    ops = {"type": "array", "items": {"type": "object", "properties": {
        "op": {"type": "string", "enum": list(OPS)}, "kind": STR, "value": STR, "state": STR, "who": STR, "source": STR, "said_at": STR,
        "alias": STR, "ref": STR, "name": STR, "role": STR, "text": STR, "id": STR, "at": STR,
        "prior_orders": {"type": "array", "items": STR}, "answer": STR, "mode": {"enum": ["置换", "直播带货"], "type": "string"}, "styles": {"type": "array", "items": STR},
        "new_round": {"type": "boolean"}, "replace": {"type": "boolean"}, "over": {"type": "boolean"},
        "how": {"type": "string", "enum": ["jst_exact", "operator_confirmed"]}}, "required": ["op"]}}
    registry.add(Tool(
        "dossier_update", "改一位达人的档案（只记在这台电脑上，不用批准）。creator 写已有的档案，new 写新建的她的名字，二选一。ops 是几个小操作：\n"
        "· cooperation：普通寄样默认直播时跳过此操作，不追问。仅明确谈定才记，先连本聊天，填 mode=置换/直播带货、source 摘录 chat_read 中明确敲定的原话（含合并转发）。"
        "若是「只能置换么」须加 answer 写紧接着的肯定答复。已有方式就省略 mode。置换每次把新增的核实款号或商家编码写 styles，非图片数。明确要四款以上但款号未齐可另用 over=true 加数量原话。"
        "本轮此前已有寄样先查 her_orders，核实日期和合作后用 prior_orders 填这次有效单号，不能计入往期直播或未定归属的单。"
        "她明确重选才用 replace=true 加原话和完整 styles，不动已占款。超限本聊天由程序提议请她自选，别再提回复。"
        "改方式或清零须店主明确指名，如「#编号 改为直播带货」或「#编号 新一轮置换」（后者 new_round=true），填对应 mode 和 source。\n"
        f"· add_fact：kind ∈ {'/'.join(ACCOUNTS)}（平台号，写完整的）或 receiver_at（收货信息在哪个聊天说的：value 只写省 + 市，source 写聊天名和 ref，"
        "地址细节不记，要用回那个聊天读）/ promise（我们或老板答应她的）/ todo / prefers / note；value；state（heard 聊天里听说 / checked 工具查到 / "
        "confirmed 店主亲口说）；source（哪儿说的：聊天名 + ref、聚水潭、店主说的）；who（她 / 她那边的人 / 老板 / 我们 / 店主）；said_at（可选日期）。\n"
        "· set_state：kind、value（UID 可只写末 4 位）、state、source、who（把号标成 rejected = 店主说不是她的，之后只有店主 confirmed 才能改回）。\n"
        "· add_alias：alias。· link_chat：ref（chat_list 的 ref，不是微信号）、name、kind（private / group）、role（她本人的私聊 / 她的群 / 老板拉的群 / "
        "机构对接人的私聊 …）。· unlink_chat：ref。· add_history：kind（sample_order / return / link / koulin / commission / live / other）、text、source、ref（单号）。"
        "· set_note：text。· done_todo：id（读档案里的 #编号）或 value 里的几个字。\n"
        "· verify_uid：value（抖音 UID，完整的或末 4 位）、how（jst_exact = 聚水潭按它精确命中唯一有效账号，这个 UID 已记成 checked；"
        "operator_confirmed = 店主说就是这个）：记成她的主 UID，她有几个 UID 时以它为准，旧号不再反复问店主。\n"
        "on_ship_note（和 ops 并列，可以不写 ops）：店主交代「等她单号出来时把这段话一起发给她」，就把那段话写在这里：记在档案里，"
        "她下一次真的发货时程序跟运单号一起发、只附一次（默认 14 天内有效）；不要为它列发微信的确认卡。写空的 \"\" 是撤掉。\n"
        "规矩：只记工具结果里看得到的事，每一条都写 source 和 who；不要猜某个昵称就是她；一个号已经在别人名下会被拒绝，把原话告诉店主，不要换个办法写进去；"
        "手机号、身份证号、详细地址不记（聊天里读出的 〈手机N〉 占位符可以照写）。",
        {"type": "object", "properties": {"creator": STR, "new": STR, "ops": ops, "on_ship_note": STR}, "required": []}, LOCAL,
        tools.update))

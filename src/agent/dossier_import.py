"""One-time import of what the old system already knows into the agent's dossiers (``python -X utf8 -m src.agent.dossier_import``).

Read-only on the old data: the bot's ``prm.db`` is opened ``mode=ro`` + ``query_only`` (the path from ``assistant.json``
``bot_db`` as assist.py does, or ``--bot-db``) and the old workspace's case files are only read.  One dossier per ACTIVE
party with a deal that is not purged.  What is carried over (nothing else):

  creator_links    -> dy_no / xhs_no / wx_id (+ dy_uid), ``confirmed`` when a person confirmed it, else ``checked``
  creator_facts    -> the same kinds, state / source / who / said_at carried over, ``rejected`` ones as rejected
  her chats        -> links by ``ref`` (HMAC of the chat id under the relay token, as src/relay/peek.py) and name; the
                      wxid / chat id is NEVER stored: her private chat, and her ``boss_groups`` rows in state ``linked``
  sample_orders, hand_samples -> history lines (order number, status, days; no receiver, no waybill)
  deal stage, draft_note       -> the dossier's note (numbers masked, street addresses cut to province + city)
  deals/<party>.md             -> 「已确认信息」 note, 「待确认 / 待答复」 todo, 「承诺过的事」 promise (source 旧系统案卷)

Two parties that share an account confirmed on both (or the same name) become ONE dossier with both chats; an account on
two parties of different names, not confirmed on both, is imported on neither and each dossier gets a ``conflict`` note.
Every imported unit has a stable key in the dossier database: a re-run adds nothing twice and never overwrites what the
agent wrote since.  The summary is COUNTS only.  ``--dry-run`` runs against a copy of the dossier database and writes nothing.
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import json
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

from . import settings as agent_settings
from .dossier import ACCOUNTS, IMPORT_WHO, LABELS, STATES, RANK, DossierError, Dossiers, akey, day, has_numbers, norm, prm

REF_CHARS = 12                                   # src/relay/peek.py
SECTIONS = {"已确认信息": "note", "待确认/待答复": "todo", "承诺过的事": "promise"}
KIND_OF = {"dy": "dy_no", "xhs": "xhs_no", "wx": "wx_id"}
SOURCE_WORDS = {"private": "私聊", "group": "群", "boss_dm": "老板私聊", "picture": "图片", "jst": "聚水潭", "admin": "店主在微信里说的"}
WHO_OF = {"她": "她", "她那边": "她那边的人", "老板": "老板", "我们": "我们"}
ROLE_OF_GROUP = {0: "老板拉的群", 1: "她的群", 2: "她的群（机器人自己接上的）"}
_BULLET = re.compile(r"^\s*(?:[-*•]|\d+[.、)])\s*")
_RECEIVER = re.compile(r"收件人|收货人|收件姓名|收货姓名|联系人")
_EMPTY = ("无", "暂无", "没有", "（无）", "(无)", "（暂无）", "待补充", "-")
NOTE_CHARS = 600


def chat_ref(token: str, chat: str) -> str:
    """A chat's opaque handle, exactly src/relay/peek.py ``chat_ref``."""
    return hmac.new(str(token or "").encode("utf-8"), str(chat or "").encode("utf-8"), hashlib.sha256).hexdigest()[:REF_CHARS]


def token_of(config: dict) -> str:
    """The relay token as tools/claude_relay/peek.py ``load_settings`` reads it (RELAY_TOKEN wins, else token_file, else token)."""
    token = str(config.get("token") or "")
    if config.get("token_file") and not os.environ.get("RELAY_TOKEN"):
        try:
            token = Path(os.path.expanduser(str(config["token_file"]))).read_text(encoding="utf-8").strip()
        except OSError:
            token = ""
    return os.environ.get("RELAY_TOKEN") or token


def table(db, name: str, cols: List[str]) -> List[dict]:
    """Rows of ``name`` with these columns; a column an old database lacks is None, a missing table is no rows."""
    have = [r[1] for r in db.execute(f"PRAGMA table_info({name})")]
    if not have:
        return []
    return [dict(r) for r in db.execute(f"SELECT {', '.join(c if c in have else 'NULL AS ' + c for c in cols)} FROM {name}")]


def open_old(path: Path, workspace: Optional[Path]):
    """The bot's database read-only; refused when the workspace's ``.prm_db`` marker names another database."""
    db = sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True, timeout=5)
    db.execute("PRAGMA query_only = 1")
    db.row_factory = sqlite3.Row
    marker = workspace / ".prm_db" if workspace else None
    if marker is not None and marker.is_file():
        row = db.execute("SELECT value FROM prm_meta WHERE key = 'db_id'").fetchone() if table(db, "prm_meta", ["key"]) else None
        wanted = marker.read_text(encoding="utf-8-sig").strip().splitlines()[:1]
        if not row or not wanted or str(row[0]).lower() != wanted[0].strip().lower():
            db.close()
            raise ValueError("这不是业务资料目录里 .prm_db 说的那个数据库（bot_db 写错了？）")
    return db


def clean(text: Any, limit: int = 60) -> str:
    """A name or a status as kept: one line, phone / ID numbers masked, cut."""
    return " ".join(prm("pii").mask_numbers(str(text or "")).split())[:limit]


def safe_text(text: Any, limit: int = NOTE_CHARS) -> str:
    """Free text as the bot's own clean-up keeps it: street addresses cut to province + city, numbers masked."""
    return " ".join(prm("retention").scrub(str(text or ""), []).split())[:limit]


def case_lines(path: Path) -> Dict[str, List[str]]:
    """The bullet lines of the three sections of a case file: ``{kind: [line]}`` (a missing file: nothing)."""
    out: Dict[str, List[str]] = {"note": [], "todo": [], "promise": []}
    try:
        text = path.read_text(encoding="utf-8-sig")
    except OSError:
        return out
    kind = None
    for line in text.splitlines():
        if line.startswith("#"):
            kind = SECTIONS.get(line.lstrip("# ").replace(" ", "")) if line.startswith("## ") else None
        elif kind and line.strip():
            item = _BULLET.sub("", line).strip()
            if item and item not in _EMPTY:
                out[kind].append(item)
    return out


def fact_of(rows: List[dict]) -> Optional[dict]:
    """One account's candidates on one party -> the one kept: a refusal at least as new as the best live row wins."""
    live = [r for r in rows if r["state"] != "rejected"]
    best = max(live, key=lambda r: (RANK[r["state"]], r["at"] or 0)) if live else None
    refused = max((r for r in rows if r["state"] == "rejected"), key=lambda r: r["at"] or 0, default=None)
    return refused if refused and (best is None or (refused["at"] or 0) >= (best["at"] or 0)) else best


def collect(db, workspace: Optional[Path], token: str) -> List[dict]:
    """Every eligible party as plain data (nothing of it is a wxid or a chat id): facts, links, history, note, case lines."""
    deals = {}
    for d in table(db, "deals", ["id", "party_id", "stage", "draft_note", "purged_at"]):
        if d["id"] > deals.get(d["party_id"], {"id": -1})["id"]:
            deals[d["party_id"]] = d
    links_ = table(db, "creator_links", ["party_id", "platform", "account", "uid", "uid_source", "nickname", "source", "confirmed_by", "created_at"])
    facts_ = table(db, "creator_facts", ["party_id", "kind", "value", "state", "source", "who", "chat_id", "said_at", "detail"])
    groups = [g for g in table(db, "boss_groups", ["chat", "name", "state", "party_id", "deal_id", "manual"]) if g["state"] == "linked"]
    orders = table(db, "sample_orders", ["order_no", "party_id", "made_at", "status", "sent_at", "signed_at"])
    hands = table(db, "hand_samples", ["order_no", "party_id", "nickname", "applied_at", "status", "sent_at"])
    parties = []
    for p in table(db, "parties", ["id", "wxid", "name", "active"]):
        deal = deals.get(p["id"])
        if not p["active"] or deal is None or deal["purged_at"]:
            continue
        name = clean(p["name"], 40)
        name = name if norm(name) and str(p["wxid"]) not in name else f"达人 {p['id']}"
        names = {str(p["wxid"]): (chat_ref(token, p["wxid"]) if token else "", name)}
        mine = [g for g in groups if g["party_id"] == p["id"] or (g["deal_id"] and g["deal_id"] == deal["id"])]
        for g in mine:
            names[str(g["chat"])] = (chat_ref(token, g["chat"]) if token else "", clean(g["name"]) or "（没有群名）")
        facts: Dict[tuple, List[dict]] = {}

        def put(kind, value, state, source, who, at):
            value = str(value or "").strip()
            if value and kind in ACCOUNTS and state in STATES:
                facts.setdefault((kind, akey(value)), []).append({"kind": kind, "value": value, "state": state, "source": source,
                                                                   "who": who, "at": at})
        aliases = set()
        for r in (r for r in links_ if r["party_id"] == p["id"] and r["platform"] in KIND_OF):
            who, state = ("店主", "confirmed") if r["confirmed_by"] else ("我们", "checked")
            put(KIND_OF[r["platform"]], r["account"], state, f"旧系统·关联（{clean(r['source'], 20)}）", who, r["created_at"])
            if r["platform"] == "dy":
                put("dy_uid", r["uid"], state, f"旧系统·关联（{clean(r['uid_source'] or r['source'], 20)}）", who, r["created_at"])
            aliases.add(clean(r["nickname"], 40))
        for r in (r for r in facts_ if r["party_id"] == p["id"]):
            ref, where = names.get(str(r["chat_id"]), (chat_ref(token, r["chat_id"]) if token and r["chat_id"] else "", ""))
            source = "旧系统·" + SOURCE_WORDS.get(r["source"], "记录") + (f"「{where}」" if where else "") + (f" ref {ref}" if ref else "")
            who = WHO_OF.get(r["who"]) or {"admin": "店主", "jst": "我们"}.get(r["source"], IMPORT_WHO)
            put(r["kind"], r["value"], r["state"], source, who, r["said_at"])
            try:
                aliases.add(clean((json.loads(r["detail"] or "{}") or {}).get("nickname"), 40))
            except (ValueError, AttributeError, TypeError):
                pass
        history = []
        for o in (o for o in orders if o["party_id"] == p["id"]):
            text = f"寄样单 {clean(o['order_no'], 30)}：{clean(o['status'], 20) or '已建'}；{day(o['made_at'])} 建" + \
                (f"，{day(o['sent_at'])} 发出" if o["sent_at"] else "") + (f"，{day(o['signed_at'])} 签收" if o["signed_at"] else "")
            history.append(("sample_order", text, str(o["order_no"]), o["made_at"]))
        for h in (h for h in hands if h["party_id"] == p["id"]):
            text = f"手建寄样单 {clean(h['order_no'], 30)}：{clean(h['status'], 20) or '已建'}；{day(h['applied_at'])} 申请" + \
                (f"，{day(h['sent_at'])} 发出" if h["sent_at"] else "")
            history.append(("sample_order", text, str(h["order_no"]), h["applied_at"]))
            aliases.add(clean(h["nickname"], 40))
        note = "旧系统阶段：" + clean(deal["stage"], 20) + ("；起草备注：" + safe_text(deal["draft_note"], 400) if str(deal["draft_note"] or "").strip() else "")
        chats = [(names[str(p["wxid"])][0], name, "private", "她本人的私聊")] + \
            [(names[str(g["chat"])][0], names[str(g["chat"])][1], "group", ROLE_OF_GROUP.get(g["manual"] or 0, "她的群")) for g in mine]
        parties.append({"id": p["id"], "name": name, "aliases": {a for a in aliases if a and norm(a) != norm(name)}, "note": note,
                        "facts": {k: fact_of(v) for k, v in facts.items()}, "chats": [c for c in chats if c[0]], "history": history,
                        "case": case_lines(workspace / "deals" / f"{p['id']}.md") if workspace else {}, "case_at": _mtime(workspace, p["id"])})
    return parties


def _mtime(workspace: Optional[Path], party_id: int) -> float:
    try:
        return (workspace / "deals" / f"{party_id}.md").stat().st_mtime
    except (OSError, AttributeError):
        return time.time()


def cluster(parties: List[dict]) -> Dict[int, int]:
    """party id -> its dossier's label: parties holding the same account confirmed on both, or the same account under the
    same name, are one person (one dossier, both chats)."""
    lead = {p["id"]: p["id"] for p in parties}

    def root(i):
        while lead[i] != i:
            i = lead[i]
        return i
    holders: Dict[tuple, List[tuple]] = {}
    for p in parties:
        for key, f in p["facts"].items():
            if f and f["state"] != "rejected":
                holders.setdefault(key, []).append((p, f))
    for rows in holders.values():
        for a, fa in rows:
            for b, fb in rows:
                if a["id"] < b["id"] and ((fa["state"] == fb["state"] == "confirmed") or norm(a["name"]) == norm(b["name"])):
                    lead[root(b["id"])] = root(a["id"])
    return {i: root(i) for i in lead}


def run_import(settings, bot_db: Path, workspace: Optional[Path], dry_run: bool = False) -> Dict[str, Any]:
    """Import into ``<home>/agent/dossiers.db`` (a copy of it when ``dry_run``); returns the counts."""
    db = open_old(bot_db, workspace)
    token = token_of(settings.config)
    target = settings.agent_home / "dossiers.db"
    tmp = None
    if dry_run:
        tmp = Path(tempfile.mkdtemp())
        if target.exists():
            shutil.copyfile(target, tmp / "dossiers.db")
        target = tmp / "dossiers.db"
    store = Dossiers(target)
    n = {"parties": 0, "creators_new": 0, "creators_known": 0, "merged_groups": 0, "merged_parties": 0, "facts": {}, "links": 0,
         "history": 0, "case_lines": 0, "case_skipped": 0, "refused": 0, "conflicts": 0, "no_token": not token}
    try:
        parties = collect(db, workspace, token)
        n["parties"] = len(parties)
        by_id = {p["id"]: p for p in parties}
        leads = cluster(parties)
        owners: Dict[tuple, set] = {}
        for p in parties:
            for key, f in p["facts"].items():
                if f and f["state"] != "rejected":
                    owners.setdefault(key, set()).add(leads[p["id"]])
        conflicted = {k for k, v in owners.items() if len(v) > 1}
        n["conflicts"] = len(conflicted)
        made: Dict[int, int] = {}
        for lead in sorted(set(leads.values())):
            members = [by_id[i] for i in sorted(leads) if leads[i] == lead]
            known = [store.imported(f"p:{m['id']}") for m in members]
            cid = next((c for c in known if c), None)
            if cid is None:
                aliases = sorted({a for m in members for a in m["aliases"]} | {m["name"] for m in members[1:]})
                try:
                    cid = store.create(members[0]["name"], aliases, members[0]["note"], allow_same_name=True)
                except DossierError:
                    cid = store.create(members[0]["name"], aliases, "", allow_same_name=True)
                n["creators_new"] += 1
                n["merged_groups"] += len(members) > 1
                n["merged_parties"] += len(members) if len(members) > 1 else 0
            else:
                n["creators_known"] += 1
            for m, c in zip(members, known):
                made[m["id"]] = c or cid
                if not c:
                    store.mark_imported(f"p:{m['id']}", cid)
        for p in parties:
            cid = made[p["id"]]

            def unit(key, bucket, run, *args, **kw):
                """One imported unit: written once (its key is kept), counted when it really added something."""
                if store.imported(key):
                    return
                try:
                    done = run(cid, *args, **kw)
                except DossierError:
                    n["case_skipped" if bucket == "case" else "refused"] += 1
                    return
                store.mark_imported(key, cid)
                if str(done).startswith(("记下了", "连上了")):
                    if bucket in ("links", "history", "case"):
                        n["links" if bucket == "links" else "history" if bucket == "history" else "case_lines"] += 1
                    else:
                        n["facts"][bucket] = n["facts"].get(bucket, 0) + 1
            for (kind, vkey), f in p["facts"].items():
                if f and f["state"] != "rejected" and (kind, vkey) in conflicted:
                    unit(f"x:{p['id']}:{kind}:{vkey}", "note", store.add_fact, "note",
                         f"旧系统里{LABELS[kind]} {f['value']} 同时挂在名字不一样的几位名下、没有都确认过，没有导入：要店主说是哪一位的。",
                         source="旧系统", who=IMPORT_WHO, detail={"conflict": True})
                elif f:
                    unit(f"f:{p['id']}:{kind}:{vkey}", kind, store.add_fact, f["kind"], f["value"], source=f["source"], who=f["who"],
                         state=f["state"], said_at=f["at"])
            for ref, name, kind, role in p["chats"]:
                if not store.has_link(cid, ref):
                    unit(f"l:{p['id']}:{ref}", "links", store.link_chat, ref, name, kind, role)
            for kind, text, ref, at in p["history"]:
                unit(f"h:{p['id']}:{ref}", "history", store.add_history, kind, text, source="旧系统", ref=ref, at=at)
            for kind, lines in p["case"].items():
                for line in lines:
                    text = safe_text(line, 300)
                    if _RECEIVER.search(line) or not text or has_numbers(text):
                        n["case_skipped"] += 1
                        continue
                    unit(f"c:{p['id']}:{kind}:{hashlib.sha1(line.encode('utf-8')).hexdigest()[:12]}", "case", store.add_fact, kind, text,
                         source="旧系统案卷", who=IMPORT_WHO, said_at=p["case_at"])
    finally:
        db.close()
        store.close()
        if tmp is not None:
            shutil.rmtree(tmp, ignore_errors=True)
    return n


def format_summary(n: Dict[str, Any], dry_run: bool = False) -> str:
    """The summary: counts only (no names, ids or text)."""
    facts = "、".join(f"{LABELS.get(k, k)} {v}" for k, v in sorted(n["facts"].items())) or "无"
    lines = [("（试运行，什么都没写）" if dry_run else "导入完成") + f"：旧系统里在用的达人 {n['parties']} 位",
             f"档案：新建 {n['creators_new']}，已经有的 {n['creators_known']}；并成一份的 {n['merged_groups']} 组（共 {n['merged_parties']} 个联系人）",
             f"新记的内容：{facts}；聊天 {n['links']}；记录 {n['history']}；案卷里的话 {n['case_lines']}",
             f"跳过：案卷里的话 {n['case_skipped']} 行；写不进去的 {n['refused']} 条（号已在别人名下、或带手机号 / 地址）",
             f"冲突：{n['conflicts']} 个号挂在名字不一样的几位名下，没导入，每份档案留了一条 conflict 备注，要店主定"]
    if n["no_token"]:
        lines.append("没有 relay token：聊天一个都没连上（config.json 的 token / token_file）。")
    return "\n".join(lines)


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(prog="python -X utf8 -m src.agent.dossier_import", description=__doc__.split("\n")[0])
    ap.add_argument("--config", help="config.json (default <home>/config.json)")
    ap.add_argument("--bot-db", help="the bot's prm.db (default: assistant.json bot_db)")
    ap.add_argument("--workspace", help="the old workspace with deals/<id>.md (default: config prm_workspace)")
    ap.add_argument("--dry-run", action="store_true", help="count only, write nothing")
    args = ap.parse_args(argv)
    try:
        st = agent_settings.load(Path(args.config) if args.config else None)
        bot_db = args.bot_db
        if not bot_db:
            bot_db = (json.loads((st.home / "assistant.json").read_text(encoding="utf-8-sig")) or {}).get("bot_db")
        workspace = args.workspace or st.config.get("prm_workspace")
        if not bot_db or not Path(os.path.expanduser(str(bot_db))).is_file():
            print("找不到机器人的数据库：用 --bot-db，或者在 assistant.json 里写 bot_db。")
            return 2
        summary = run_import(st, Path(os.path.expanduser(str(bot_db))), Path(os.path.expanduser(str(workspace))) if workspace else None, args.dry_run)
    except (agent_settings.SettingsError, ValueError, OSError, sqlite3.Error) as e:
        print(f"没导入：{e}" if isinstance(e, (agent_settings.SettingsError, ValueError)) else f"没导入（{type(e).__name__}）。")
        return 2
    print(format_summary(summary, args.dry_run))
    return 0


if __name__ == "__main__":
    sys.exit(main())

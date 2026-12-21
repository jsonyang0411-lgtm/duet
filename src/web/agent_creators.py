"""Read-only desktop directory. No chat archive, account lookup, schema setup or migrations."""
from __future__ import annotations

import math
import re
import time
import unicodedata

from src.agent.dossier import ACCOUNTS, LABELS, OPEN_KINDS, RANK, VERIFIED, _detail
from src.agent.pipeline import STAGES
from src.agent.phones import mask_phones
from .agent_views import array, db, safe

PLATFORM = {"dy_no": "抖音", "dy_uid": "抖音", "xhs_no": "小红书", "wx_id": "视频号", "ks_no": "快手"}
EVENTS = {"sample_order": "寄样", "return": "退样", "live": "直播", "link": "链接",
          "koulin": "口令", "commission": "佣金", "other": "其他"}
PROOF = {"heard": "待核实", "checked": "已核查", "confirmed": "店主确认"}


def text(value, size=100):
    # Dossier fields can include pasted text from earlier imports. Never expose
    # long IDs, contact details, links, order references or attachment paths.
    value = unicodedata.normalize("NFKC", " ".join(str(value or "").split()))
    value = mask_phones(value)
    if re.search(r"电话|地址|收件|收货|口令|验证码|@|://|[\\]|(?:省|市|区|街|镇|村).{0,20}(?:路|号|弄|栋|室)", value):
        return "敏感信息已隐藏"
    value = re.sub(r"(?i)\bwx[0-9a-f]{16}|[0-9a-f]{12,}|[a-z._-]*\d[a-z0-9._-]{4,}|\d{5,}", "…", safe(value))
    return value[:size]


def account_tail(value):
    raw = str(value or "")
    return "…" + raw[-4:] if len(raw) > 4 and re.fullmatch(r"[A-Za-z0-9_.-]+", raw) else "已隐藏"


def stamp(value):
    return int(value) if type(value) in (int, float) and 0 < value < 10**11 else 0


def amount(value):
    return round(value, 2) if type(value) in (int, float) and math.isfinite(value) else None


def directory(home):
    path = home / "dossiers.db"
    if not path.is_file():
        return dict(available=False, records=[])
    with db(path) as conn:
        conn.execute("BEGIN")
        tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if "creators" not in tables:
            return dict(available=False, records=[])
        rows = {i: dict(id=i, name=text(name, 48), aliases=[], chats=[], platforms=[], tails=[],
                        todo=0, risk=False, vip=False, active=0, stage="", due=False, updated=stamp(at))
                for i, name, at in conn.execute("SELECT id,name,updated_at FROM creators WHERE merged_into IS NULL")}
        for table, column, key in (("aliases", "alias", "aliases"), ("links", "name", "chats")):
            for i, name in conn.execute(f"SELECT creator_id,{column} FROM {table}"):
                if i in rows:
                    rows[i][key].append(text(name, 48))
        for i, kind, val, done in conn.execute(
                "SELECT creator_id,kind,CASE WHEN kind IN ('todo','promise') THEN '' ELSE value END,done_at "
                "FROM facts WHERE state!='rejected' AND kind IN ('dy_no','dy_uid','xhs_no','wx_id','ks_no','todo','promise')"):
            if i not in rows:
                continue
            row = rows[i]
            if kind in OPEN_KINDS and done is None:
                row["todo"] += 1
            if kind in PLATFORM:
                if PLATFORM[kind] not in row["platforms"]:
                    row["platforms"].append(PLATFORM[kind])
                row["tails"].append(account_tail(val))
        if "deal_labels" in tables:
            for i, risk, vip in conn.execute("SELECT creator,risk,vip FROM deal_labels"):
                if i in rows:
                    rows[i].update(risk=bool(risk), vip=bool(vip))
        if "deals" in tables:
            now = time.time()
            for i, stage, changed, due, overdue, issues in conn.execute(
                    "SELECT creator_id,stage,updated_at,next_action_at,overdue,issues FROM deals "
                    "ORDER BY stage='closed', updated_at DESC,id DESC"):
                if i not in rows:
                    continue
                row = rows[i]
                if not row["stage"]:
                    row["stage"] = STAGES.get(stage, "待核实")
                row["updated"] = max(row["updated"], stamp(changed))
                if stage != "closed":
                    row["active"] += 1
                    row["due"] |= bool(overdue or 0 < stamp(due) <= now or issues)
        return dict(available=True, records=sorted(rows.values(), key=lambda r: (-r["updated"], r["id"])))


def deal(row):
    raw = dict(row)
    def codes(key):
        return [x for x in array(raw.get(key)) if isinstance(x, str)
                and re.fullmatch(r"[A-Za-z0-9._-]{1,32}", x) and safe(x) == x and not re.search(r"\d{8,}", x)][:30]
    date = raw.get("live_date") or ""
    return dict(id=row["id"], stage=STAGES.get(row["stage"], "待核实"),
                platform={"dy": "抖音", "xhs": "小红书"}.get(row["platform"], "其他"),
                date=date if re.fullmatch(r"\d{4}-\d\d-\d\d", date) else "",
                selected=codes("selected_codes"), shipped=codes("shipped_codes"),
                orders=len(array(raw.get("order_nos"))), updated=stamp(row["updated_at"]),
                signed=stamp(raw.get("signed_at")), next=stamp(raw.get("next_action_at")),
                returning=bool(raw.get("return_pending")), overdue=bool(raw.get("overdue")),
                issue=text(raw.get("issues")), tag=text(raw.get("tag")), note=text(raw.get("owner_notes")),
                net=amount(raw.get("net")), commission=amount(raw.get("commission")),
                reviewed=stamp(raw.get("reviewed_at")), scene=amount(raw.get("scene_net")), cost=amount(raw.get("cost")))


def detail(home, cid):
    path = home / "dossiers.db"
    if not path.is_file():
        raise LookupError()
    with db(path) as conn:
        conn.execute("BEGIN")
        creator = conn.execute("SELECT note,created_at FROM creators WHERE id=? AND merged_into IS NULL", (cid,)).fetchone()
        if not creator:
            raise LookupError()
        accounts, notes, tasks = [], [], []
        for f in conn.execute("SELECT kind,value,state,detail,said_at,done_at FROM facts "
                              "WHERE creator_id=? AND state!='rejected' ORDER BY said_at DESC,id DESC", (cid,)):
            kind = f["kind"]
            if kind in ACCOUNTS:
                main = kind == "dy_uid" and _detail(f).get("verified") in VERIFIED
                accounts.append(dict(kind=LABELS[kind], tail=account_tail(f["value"]), main=main,
                                     proof=PROOF.get(f["state"], "待核实"), rank=RANK.get(f["state"], 0)))
            elif kind in ("note", "prefers") or kind in OPEN_KINDS and f["done_at"] is None:
                dest = tasks if kind in OPEN_KINDS else notes
                dest.append(dict(kind=LABELS[kind], text=text(f["value"], 180), at=stamp(f["said_at"])))
        accounts.sort(key=lambda a: (a["kind"], not a["main"], -a["rank"]))
        conflicts = [kind for kind in sorted({a["kind"] for a in accounts})
                     if sum(a["kind"] == kind for a in accounts) > 1 and not any(
                         a["kind"] == kind and a["main"] for a in accounts)]
        links = [dict(name=text(r["name"], 48), kind="群聊" if r["kind"] == "group" else "私聊",
                      role=text(r["role"], 30), shared=bool(r["shared"]))
                 for r in conn.execute("""SELECT l.name,l.kind,l.role,EXISTS(
                 SELECT 1 FROM links x JOIN creators c ON x.creator_id=c.id
                 WHERE x.ref=l.ref AND x.creator_id!=l.creator_id AND c.merged_into IS NULL) shared
                 FROM links l WHERE l.creator_id=? ORDER BY l.since DESC""", (cid,))]
        history = [dict(kind=EVENTS.get(k, "其他"), at=stamp(at),
                        text="口令内容已隐藏" if k == "koulin" else text(s, 160))
                   for k, at, s in conn.execute("SELECT kind,at,text FROM history WHERE creator_id=? "
                                                 "ORDER BY at DESC,id DESC LIMIT 50", (cid,))]
        has_deals = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='deals'").fetchone()
        deals = []
        if has_deals:
            # Older stores may not have the two most recent pipeline columns.
            columns = {r[1] for r in conn.execute("PRAGMA table_info(deals)")}
            fields = ("id stage platform live_date selected_codes shipped_codes order_nos updated_at signed_at "
                      "next_action_at return_pending overdue issues tag owner_notes net commission reviewed_at scene_net cost")
            selected = ",".join(k for k in fields.split() if k in columns)
            deals = [deal(r) for r in conn.execute(f"SELECT {selected} FROM deals WHERE creator_id=? "
                                                   "ORDER BY stage='closed',updated_at DESC,id DESC", (cid,))]
        return dict(id=cid, created=stamp(creator["created_at"]), note=text(creator["note"], 180),
                    accounts=accounts, conflicts=conflicts, tasks=tasks, notes=notes, links=links,
                    history=history, deals=deals, pipeline=bool(has_deals))

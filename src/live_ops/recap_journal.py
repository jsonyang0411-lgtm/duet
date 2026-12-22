"""读取 CLI 的本地操作凭据，按账户、计划、场次和当时可见的结果筛选。"""
import hashlib
import json
import re
from datetime import date, timedelta
from pathlib import Path

from .recap_data import stamp


def journal_dir():
    return Path.home() / ".dy" / "live-ops"


def advertiser_key(value):
    return hashlib.sha256(str(value).encode("ascii")).hexdigest()


def event_path(row):
    """同步时由接收方生成固定相对路径，不使用来源机器的路径。"""
    ident = row["id"]
    if not re.fullmatch(r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}", ident):
        raise ValueError("无效操作编号")
    day = stamp(row["start"] / 1000)[:10]
    phase = "end" if "end" in row else "start"
    return Path(day) / f"{ident}.{phase}.json"


COMMANDS = {"plan-roi", "plan-roi-batch", "plan-switch", "plan-budget", "plan-live-video-add", "plan-live-video-remove",
            "heat-start", "heat-bid", "heat-edit", "heat-switch", "heat-stop", "boost-start", "boost-edit",
            "boost-pause", "boost-stop", "search-boost-start", "search-boost-switch", "search-boost-edit-roi",
            "heating-create", "heating-bid", "heating-edit", "heating-switch"}
PARAMS = {"--from", "--to", "--bid", "--budget", "--duration", "--roi", "--mode", "--material", "--goal",
          "--target", "--videos", "--add-videos", "--remove-videos", "--item", "--lego-mid"}
SCALAR = r"(?:[0-9]{1,18}(?:\.[0-9]{1,8})?|on|off|ended|nobid|custom|video|live|room|deal|net-roi|buy|popularity)"
IDENT = r"[1-9][0-9]{0,31}"
OUTCOME = r"[A-Z_]{2,36}"


def check_event(row):
    """发送、接收和复盘都只认 CLI 的投放字段，不转发额外内容。"""
    fields = {"id", "start", "command", "source", "plans", "anchor", "targets", "params",
              "scene", "reason", "batch", "account"}
    if "end" in row:
        fields.update(("end", "writes", "code", "executed", "anomalous", "overall"))
        if (type(row["end"]) is not int or row["end"] < row["start"] or type(row["code"]) is not int
                or type(row["anomalous"]) is not bool or type(row["executed"]) is not bool
                or (row["writes"] is not None and (type(row["writes"]) is not int or row["writes"] < 0))
                or not re.fullmatch(OUTCOME, row["overall"])):
            raise ValueError("无效 CLI 执行结果")
    if (set(row) - fields or row["source"] not in ("gpt", "cli") or row["command"] not in COMMANDS
            or type(row["start"]) is not int or row.get("scene", "uni") not in ("uni", "overall")
            or "account" in row and not re.fullmatch("[0-9a-f]{64}", row["account"])
            or "batch" in row and not re.fullmatch("[0-9a-f]{24}", row["batch"])
            or row.get("anchor") and not re.fullmatch(IDENT, row["anchor"])
            or not isinstance(row["plans"], list) or not all(re.fullmatch(IDENT, i) for i in row["plans"])):
        raise ValueError("无效 CLI 操作")
    reason = row.get("reason", "")
    if len(reason) > 100 or re.search(r"\d{7}", reason) or not re.fullmatch(
            r"(?:[\u3400-\u9fff0-9 .，、。？%+-]|ROI|GMV|CPA)*", reason):
        raise ValueError("无效操作目的")
    for k, v in row["params"].items():
        pattern = rf"{IDENT}(?:,{IDENT})*" if k in ("--videos", "--add-videos", "--remove-videos", "--item", "--lego-mid") else SCALAR
        if k not in PARAMS or not re.fullmatch(pattern, v):
            raise ValueError("无效投放参数")
    if not isinstance(row["targets"], list) or not row["targets"]:
        raise ValueError("无操作对象")
    for t in row["targets"]:
        if (set(t) - {"id", "outcome", "before", "after", "requested", "field"}
                or "field" in t and (row["command"] != "boost-edit" or t["field"] not in ("budget", "duration"))
                or t["id"] != "" and not re.fullmatch(IDENT, t["id"]) or not re.fullmatch(OUTCOME, t["outcome"])
                or any(not re.fullmatch(SCALAR, t[k]) for k in ("before", "after", "requested") if k in t)):
            raise ValueError("无效操作对象")
    return event_path(row)


def _scope(event, session, frames):
    if event.get("account") != session["advertiser_key"]:
        return False
    if session.get("scene") and event.get("scene", session["scene"]) != session["scene"]:
        return False
    if not event["command"].startswith("heating-"):
        return session["plan_id"] in event["plans"]
    # 加热没有主计划 ID，必须按本场主播或明确属于他的加热计划 ID 核对。
    anchors = {f[k] for f in frames if f["kind"] == "main" for k in ("anchor", "anchor_key") if f.get(k)}
    if session.get("anchor"):
        anchors.add(session["anchor"])
    if event.get("anchor"):
        return event["anchor"] in anchors
    owned = {row["id"] for f in frames if f["kind"] == "heating" for row in f["rows"]
             if row.get("id") and anchors.intersection((row.get("anchor"), row.get("anchor_key")))}
    return any(t["id"] in owned for t in event["targets"])


def _row(event, session, at, known):
    cmd = event["command"]
    complete = "end" in event
    writes = event.get("writes") or 0
    valid_count = writes == 1 or (cmd == "plan-roi-batch" and writes > 0) or (
        cmd in ("boost-edit", "plan-live-video-remove") and writes == 2)
    targets = event["targets"]
    if cmd.startswith("plan-"):
        targets = [t for t in targets if t["id"] == session["plan_id"]]
        if not targets:
            targets = [{"id": session["plan_id"], "outcome": "UNKNOWN"}]
    children = []
    for t in targets:
        status = t["outcome"]
        if not complete or event.get("anomalous"):
            outcome = "UNCERTAIN"
        elif status == "NOT_SENT":
            outcome = "未执行"
        elif status in ("NO_CHANGE_NEEDED", "NO_CHANGE"):
            outcome = "NO_CHANGE"
        elif status in ("VERIFIED_SUCCESS", "VERIFIED") and t["id"] and event["executed"] and valid_count:
            outcome = "VERIFIED"
        elif status in ("FAILED", "REFUSED", "STATE_CONFLICT") or event["writes"] == 0:
            outcome = "FAILED"
        else:
            outcome = "UNCERTAIN"
        children.append(dict(t, outcome=outcome))
    outcomes = {t["outcome"] for t in children}
    if outcomes == {"NO_CHANGE"}:
        state = "no_change"
    elif outcomes <= {"FAILED", "未执行"}:
        state = "failed"
    elif outcomes == {"VERIFIED"}:
        state = "verified_success"
    elif "VERIFIED" in outcomes:
        state = "partial"
    else:
        state = "uncertain"
    code = "CLI-" + event["id"]
    batch = event.get("batch")
    return {"q": code, "source": event["source"], "action": cmd.replace("-", "_"), "at": at,
            "known": known, "state": state, "children": children, "params": event["params"],
            "group": "CLI-" + batch if batch else "", "stop": None,
            "reason": event.get("reason") or "", "complete": complete,
            "returned": stamp(event["end"] / 1000) if complete else None,
            "overall": event.get("overall"), "writes": event.get("writes"), "code": event.get("code")}


def cli_actions(session, frames, cutoff, previous=()):
    """开始与回执共享编号。同步迟到时保留首次可见时间，早期回放不引用未来回执。"""
    key = session.get("advertiser_key")
    if not key:
        return [], 0
    first, stop = session["first"], min(session.get("end", cutoff), cutoff)
    day = date.fromisoformat(first[:10])
    latest, gaps = {}, 0
    for a in previous:
        if a.get("source") in ("cli", "gpt") and a["known"] <= cutoff:
            latest[a["q"]] = {**a, "children": [{k: t[k] for k in ("id", "outcome", "before", "after", "requested", "field")
                                                if k in t} for t in a["children"]]}
    while day.isoformat() <= stop[:10]:
        paths = (journal_dir() / day.isoformat()).glob("*.json")
        for path in paths:
            try:
                event = json.loads(path.read_text(encoding="utf-8"))
                received = event.pop("received", 0)
                if check_event(event) != Path(day.isoformat()) / path.name:
                    raise ValueError("记录路径与内容不一致")
                at = stamp(event["start"] / 1000)
                known = stamp(max(received, event.get("end", event["start"])) / 1000)
                if not first[:19] <= at <= stop or known > cutoff or not _scope(event, session, frames):
                    continue
                a = _row(event, session, at, known)
                if a["q"] not in latest or a["complete"]:
                    latest[a["q"]] = a
            except (ValueError, OSError, TypeError, KeyError, AttributeError, OverflowError):
                gaps += 1
        day += timedelta(days=1)
    return sorted(latest.values(), key=lambda a: (a["at"], a["q"])), gaps

"""补齐千川后台可见的变化。平台不给操作人时保留来源不明，不把自动结束归给运营。"""
from collections import defaultdict
from datetime import datetime
from hashlib import sha256

from .recap_data import number, stamp
from .recap_journal import cli_actions

FAMILY = {"main": "plan", "tasks": "heat", "boost": "boost", "search": "search_boost", "heating": "heating"}
FIELDS = {"target": "目标 ROI", "budget": "预算", "bid": "出价", "switch": "开关",
          "materials": "素材", "end": "结束时间", "status": "投放状态", "created": "新建"}
SOURCES = {"robot": "机器人", "gpt": "GPT 直调", "cli": "直接 CLI", "manual": "本人确认手动",
           "external": "平台标记手动（操作人待确认）", "system": "系统调控", "observed": "平台变化（来源待确认）"}


def _value(obj, key):
    v = obj.get(key)
    if key == "materials":
        return ",".join(sorted(v)) if obj.get("material_known") and v else None
    if key == "switch":
        return v if v in ("on", "off") else None
    if key == "status":
        if not v or not obj.get("status_group") and obj.get("ended") is None:
            return None
        return obj.get("status_detail") or v
    return v if v != "" else None


def _effects(a):
    cmd = a["action"]
    op = cmd.split("_")[-1]
    if op in ("start", "create"):
        return {"created"}
    if op == "edit":
        return {name for flag, name in [("--budget", "budget"), ("--duration", "end"), ("--bid", "bid"),
                                         ("--roi", "target"), ("--to", "switch"), ("--videos", "materials"),
                                         ("--add-videos", "materials"), ("--remove-videos", "materials")]
                if flag in a["params"]}
    if op in ("stop", "pause", "switch"):
        return {"status", "switch"}
    return {"target" if op in ("roi", "batch") else op}


def _matches_change(action, key, old, value, row):
    """已核实的动作只解释同方向、同目标的新值，其他变化仍保留独立证据。"""
    params = action["params"]
    if key == "switch":
        desired = "off" if action["action"].endswith(("_pause", "_stop")) else params.get("--to")
        return value == desired
    if key == "status":
        if action["action"].endswith("_stop"):
            return value in ("手动关停", "已终止", "已结束", "调控结束", "ended")
        if action["action"].endswith("_pause") or params.get("--to") == "off":
            return value in ("手动暂停", "已暂停", "paused")
        return params.get("--to") == "on" and value in ("投放中", "调控中", "进行中", "running")
    if key == "materials":
        def ids(param):
            return set(str(params.get(param) or "").split(",")) - {""}

        expected = ids("--videos") or set(old.split(","))
        expected = (expected | ids("--add-videos")) - ids("--remove-videos")
        return bool(expected) and set(value.split(",")) == expected
    if key == "end":
        duration = number(params.get("--duration"))
        if duration is None or not row.get("start"):
            return False
        try:
            start, end = (datetime.fromisoformat(stamp(v)) for v in (row["start"], value))
        except (ValueError, TypeError, AttributeError):
            return False
        return (end - start).total_seconds() == round(duration * 3600)
    return True


def observed_actions(frames, session, known):
    # 只按同一个目标、对应字段和时间区间核对。不把出价变化当成同一任务的预算变化。
    evidence = defaultdict(list)
    for a in known:
        for c in a["children"]:
            if c["outcome"] == "VERIFIED":
                keys = _effects(a)
                if c.get("field"):
                    keys = {"end" if c["field"] == "duration" else "budget"}
                for key in keys:
                    evidence[a["action"].split("_")[0], c["id"], key].append(a)

    matched_logs = set()

    def covered(family, tid, key, lo, hi, value=None, log=None, old=None, row=None):
        for a in evidence[family.split("_")[0], tid, key]:
            if log is not None:
                if a["q"] in matched_logs:
                    continue
                before = number(a["params"].get("--from"))
                if before is not None and log["before"] is not None and before != log["before"]:
                    continue
            if not _matches_change(a, key, old, value, row):
                continue
            if value is not None and key in ("bid", "target", "budget", "switch"):
                desired = a["params"].get({"target": "--roi"}.get(key, "--" + key), a["params"].get("--to"))
                if desired is not None and (str(value) != str(desired) if key == "switch" else
                                            number(value) != number(desired)):
                    continue
            if ((key == "created" and session["first"][:19] <= a["at"][:19] <= lo[:19] <= hi[:19])
                    or (key != "created" and a["at"][:19] <= hi[:19] and
                        (a.get("returned") or a["known"])[:19] >= lo[:19])):
                if log is not None:
                    matched_logs.add(a["q"])
                return True
        return False

    result, roi_logs, system = [], [], {}

    def add(family, tid, op, at, f, params, since=None, source="observed"):
        # 一次主计划联动可能同时暂停数十条追投。归为一组，保留每条受影响的任务编号。
        key = (family, op, since, at, tuple(params.items()))
        if source == "system" and key in system:
            system[key]["children"].append({"id": tid, "outcome": "OBSERVED"})
            return
        ident = sha256(f"{family}:{tid}:{op}:{at}:{params}".encode()).hexdigest()[:16]
        result.append({"q": "OBS-" + ident, "source": source, "action": family + "_" + op,
                       "at": at, "known": max(f.get("seen_at", ""), f["at"]), "params": params,
                       "state": "observed", "children": [{"id": tid, "outcome": "OBSERVED"}],
                       "group": "", "stop": None, "since": since, "evidence": f["source"]})
        if source == "system":
            system[key] = result[-1]

    ordered = sorted(frames, key=lambda f: f["at"])
    for f in reversed(ordered):
        if f["kind"] != "roi_log" or not f["complete"]:
            continue
        until = min(f["at"], session.get("end", f["at"]))
        changes = [r for r in f["rows"] if session["first"][:19] <= r["at"] <= until]
        for i, row in enumerate(changes):
            when = row["at"]
            roi_logs.append(when)
            if covered("plan", session["plan_id"], "target", when, when, log=row):
                continue
            values = {"变更前目标": row["before"] if row["before"] is not None else "未知"}
            if i + 1 < len(changes) and changes[i + 1]["before"] is not None and changes[i + 1]["at"] > when:
                values["下次修改前目标"] = changes[i + 1]["before"]
            add("plan", session["plan_id"], "roi", when, f, values)
        break
    anchors = {f[k] for f in ordered if f["kind"] == "main" for k in ("anchor", "anchor_key") if f.get(k)}
    prev, seen = {}, set()
    for f in ordered:
        kind = f["kind"]
        if kind not in FAMILY or f.get("partial"):
            continue
        family = FAMILY[kind]
        for row in ([f] if kind == "main" else f["rows"]):
            tid = f["plan"] if kind == "main" else row["id"]
            if not tid or (kind == "heating" and not anchors.intersection((row.get("anchor"), row.get("anchor_key")))):
                continue
            ref = kind, tid
            created = row.get("created")
            new = ref not in seen and created and session["first"][:19] <= created <= min(f["at"], session.get("end", f["at"]))
            if new and not covered(family, tid, "created", created, f["at"]):
                add(family, tid, "start", created, f, {"平台创建时间": created})
            seen.add(ref)
            changes = defaultdict(dict)
            for key, label in FIELDS.items():
                if key == "created":
                    continue
                val = _value(row, key)
                if val is None:
                    continue
                old, lo = prev.get((ref, key), (val, f["at"]))
                prev[ref, key] = val, f["at"]
                if key == "status" and new and row.get("status_detail") in ("手动暂停", "手动关停"):
                    old, lo = "创建", created
                if old == val or lo >= f["at"] or covered(family, tid, key, lo, f["at"], val, old=old, row=row):
                    continue
                if kind == "main" and key == "target" and any(lo[:19] <= at[:19] <= f["at"][:19] for at in roi_logs):
                    continue
                source = "observed"
                if key == "status" and val in ("手动暂停", "手动关停"):
                    source = "external"
                elif key == "status" and val in ("系统暂停", "到达投放时间", "任务预算不足", "账户预算不足",
                                                "关联直播间未开播", "账户余额不足", "全域投放已暂停"):
                    source = "system"
                changes[lo, source][label] = f"{old} → {val}"
            for (lo, source), values in changes.items():
                add(family, tid, "change", f["at"], f, values, lo, source)
    return result


def unified_actions(frames, session, cutoff, actions, previous=(), manual=()):
    cli, gaps = cli_actions(session, frames, stamp(cutoff), previous)
    for row in actions:
        row["source"] = "robot"
    known = [*actions, *cli]
    observed = observed_actions(frames, session, known)
    # 复核时只能认领已有的未知变化，不能改写机器人、CLI 或明确的系统调控。
    confirmed = {a["q"]: a["confirmed"] for a in previous if a.get("source") == "manual"
                 and a["confirmed"] <= stamp(cutoff)}
    candidates = {a["q"] for a in observed if a["source"] in ("external", "observed")}
    if set(manual) - (candidates - confirmed.keys()):
        raise ValueError("只能确认本场尚未认领的平台变化")
    confirmed.update(dict.fromkeys(manual, stamp(cutoff)))
    for a in observed:
        if a["q"] in candidates and a["q"] in confirmed:
            a.update(source="manual", confirmed=confirmed[a["q"]])
    return sorted([*known, *observed], key=lambda a: (a["at"], a["q"])), gaps

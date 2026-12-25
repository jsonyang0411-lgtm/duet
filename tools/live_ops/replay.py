"""离线回放。运行 python -m tools.live_ops.replay 收盘数据目录 [--at 北京时间]。"""
import argparse
import json
import re
from pathlib import Path

from src.live_ops.recap import analyze
from src.live_ops.recap_actions import evaluate, fold_actions, verified_creations
from src.live_ops.recap_archive import archive, assign_actions, build_reports, read_samples, report_actions, session_dir, versions
from src.live_ops.recap_data import archive_inputs, stamp
from src.live_ops.recap_history import weekly
from src.live_ops.recap_observed import unified_actions
from src.live_ops.recap_report import render


def replay_session(root, key, cutoff=None, review=False, manual=()):
    """从已归档场次重放采样及账本。复核可另存一版，不能扩大原场的动作时间范围。"""
    latest = next((r for r in versions(root) if r["key"] == key), None)
    if not latest:
        raise ValueError("没有这场复盘")
    session = {k: latest[k] for k in ("key", "account", "plan_id", "room", "anchor", "scene", "first", "day", "end", "advertiser_key")
               if k in latest}
    session.setdefault("end", latest["closed"])
    directory = session_dir(root, session)
    limit = stamp(cutoff or latest["closed"])
    frames = list(read_samples(directory, limit))
    if not frames:
        raise ValueError("截止时刻前没有场次采样")
    rows = []
    ledger = root / "qc_ledger.jsonl"
    prior = report_actions(latest["reports"])
    original = {a["q"]: a for a in prior if a.get("source", "robot") == "robot"}
    if ledger.is_file():
        for line in ledger.read_text(encoding="utf-8").splitlines():
            if line.strip():
                row = json.loads(line)
                # 老归档可沿用已核过的编号。补入的卡必须能证明账号，再由 fold_actions 校验计划、场景与时间。
                q = row.get("plan_id")
                if q in original or (isinstance(q, str) and re.fullmatch(r"Q[0-9]+", q)
                                     and row.get("account_digest") and row["account_digest"] == session["account"]):
                    rows.append(row)
    cards = {q: {"group_id": a["group"]} for q, a in original.items()}
    actions = fold_actions(rows, session, limit, {}, cards, frames=frames)
    for a in actions:
        old = original.get(a["q"])
        if old is None:
            continue
        for k in ("params", "stop", "old_ids", "replaces"):
            a[k] = old[k]
        if a["known"] >= old["known"] and a["state"] == old["state"]:
            a["children"] = [{"id": c["id"], "outcome": c["outcome"]} for c in old["children"]]
    advice = [dict(item, status=item["status"] if stamp(item["updated_at"]) <= limit else "pending")
              for item in latest["advice"] if stamp(item["created_at"]) <= limit]
    for item in advice:
        if item.get("approvals_at") and stamp(item["approvals_at"]) > limit:
            item["approvals"] = {}
            item.pop("approvals_at")
        else:
            item["approvals"] = {q: card for q, card in item.get("approvals", {}).items()
                                 if stamp(card["created_at"]) <= limit}
    combined, _ = unified_actions(frames, session, limit, actions, prior)
    if manual and not review:
        raise ValueError("确认操作人需另存复核版")
    if review:
        present = {a["q"] for a in actions}
        if limit <= latest["closed"] or not original.keys() <= present:
            raise ValueError("复核需要更晚的截止时刻和完整的原始账本")
        added = present - original.keys()
        if not manual and not added and not any(f["seen_at"] > latest["closed"] for f in frames) and not any(
                a["known"] > latest["closed"] for a in combined):
            raise ValueError("没有新增采样或补核结果，保留当前版本")
        update = archive(root, session, frames, limit, actions=actions, advice=advice, manual=manual,
                         appendix=f"原分组、写操作和建议采用率见 {latest['file']}。")
        return (root / "sessions" / update["file"]).read_text(encoding="utf-8")
    reports = build_reports(frames, session, list(versions(root, limit)), verified_creations(combined))
    assign_actions(reports, combined)
    return "\n".join([*(render(r) for r in reports), evaluate(combined, advice, frames)])


def main():
    parser = argparse.ArgumentParser(description="本地归档复盘，不连接千川、模型或微信")
    parser.add_argument("directory", type=Path, help="旧场收盘数据目录，或指定场次、周报时使用 LiveOps 工作区")
    parser.add_argument("--at", help="北京时间，如 2026-12-17T17:36:20.989339")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--json", action="store_true", help="输出旧场逐时读数的结构化结果")
    mode.add_argument("--week", help="按起始业务日汇总七天，如 2026-12-14")
    mode.add_argument("--session", help="按归档场次编号重放")
    parser.add_argument("--review", action="store_true", help="有新增证据时，按 --session 和 --at 另存复核版")
    parser.add_argument("--manual", action="append", default=[], metavar="OBS编号", help="复核时确认本人手动操作，可重复指定")
    args = parser.parse_args()
    if args.manual and not args.review:
        parser.error("确认操作人需另存复核版")
    if args.review and not (args.session and args.at):
        parser.error("另存复核版需指定场次和截止时刻")
    try:
        if args.week:
            print(weekly(versions(args.directory, args.at), args.week))
        elif args.session:
            print(replay_session(args.directory, args.session, args.at, args.review, args.manual))
        else:
            report = analyze(archive_inputs(args.directory, args.at))
            print(json.dumps(report, ensure_ascii=False) if args.json else render(report))
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()

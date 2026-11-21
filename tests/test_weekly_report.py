"""tools/report/weekly.py (每周周报, 2026-11-20), offline.

Everything lives in tmp_path: the invite ledger and plans, a prm.db made through the real ``PrmStore``, the worker's
config.json with its platform folders, the reports folder.  The two platform CLIs are a fake runner that answers with
the shapes of their own fixtures (douyin-engineering test/compass-talent.test.mjs ``listAnswer`` → the projected rows;
xiaohongshu-engineering's data-view result with the ``sellerDistributorList`` block of
test/fixtures/datacenter-block-meta.json); no command ever runs.  Every name, 抖音号, 小红书号, UID, order number,
shop id and figure here is made up.
"""

import hashlib
import importlib.util
import json
import os
import re
import sqlite3
import stat
import subprocess
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from src.prm.store import APPROVED, DROPPED, FAILED, NO_REPLY, PENDING, SENT, SUPERSEDED, PrmStore

ROOT = Path(__file__).resolve().parents[1]
_spec = importlib.util.spec_from_file_location("webot_weekly_report", ROOT / "tools" / "report" / "weekly.py")
weekly = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(weekly)
plat = weekly.platforms_module()

BJT = weekly.BJT
NOW = datetime(2026, 11, 16, 9, 30, tzinfo=BJT)            # a Monday: the report is of 11-09 … 11-15
T0 = datetime(2026, 11, 9, tzinfo=BJT)
T1 = T0 + timedelta(days=7)
IN = T0 + timedelta(days=2, hours=10)                      # a Wednesday of the week
BEFORE = T0 - timedelta(seconds=1)
LAST = T1 - timedelta(seconds=1)
SHOP = "7700112233"


def ts(moment: datetime) -> float:
    return moment.timestamp()


def iso(moment: datetime) -> str:
    return moment.isoformat(timespec="seconds")


# ── the world ──────────────────────────────────────────────────────────────

class World:
    def __init__(self, tmp_path: Path):
        self.root = tmp_path
        self.relay = tmp_path / "relay"
        self.invites = self.relay / "platform" / "creator-invites"
        self.invites.mkdir(parents=True)
        self.bot = tmp_path / "bot"
        (self.bot / "data").mkdir(parents=True)
        self.db_path = self.bot / "data" / "prm.db"
        self.store = PrmStore(self.db_path)
        self.dest = tmp_path / "reports"
        self.clis = {}
        for name, cli in (("dy", "bin/dy.mjs"), ("xhs", "bin/xhs.mjs")):
            folder = tmp_path / f"{name}-engineering"
            (folder / "bin").mkdir(parents=True)
            (folder / cli).write_text("// a stand-in: never run\n", encoding="utf-8")
            self.clis[name] = folder
        self.token = "tok-" + "q" * 40
        self.worker = self.relay / "config.json"
        self.write_worker()
        self.told = []

    def write_worker(self, platforms=None, **over):
        settings = {"relay_url": "http://127.0.0.1:9", "token": self.token,
                    "platforms": platforms if platforms is not None else {
                        "node_bin": sys.executable, "dy": str(self.clis["dy"]), "xhs": str(self.clis["xhs"]),
                        "dy_expect_shop_id": SHOP}}
        settings.update(over)
        self.worker.write_text(json.dumps(settings), encoding="utf-8")

    def config(self, **over) -> Path:
        cfg = {"bot_dir": str(self.bot), "relay_home": str(self.relay), "dest": str(self.dest),
               "cli_lock_wait_seconds": 1}
        cfg.update(over)
        path = self.root / "weekly.json"
        path.write_text(json.dumps(cfg, ensure_ascii=False), encoding="utf-8")
        return path

    def ledger(self, records):
        with open(self.invites / "invites.jsonl", "w", encoding="utf-8") as f:
            for rec in records:
                f.write(json.dumps(rec, ensure_ascii=False) + "\n")

    def follow(self, changes=(), state=None):
        if changes:
            with open(self.invites / "follow.jsonl", "w", encoding="utf-8") as f:
                for c in changes:
                    f.write(json.dumps(c, ensure_ascii=False) + "\n")
        if state is not None:
            (self.invites / "follow-state.json").write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")

    def plan(self, pid, creators):
        (self.invites / "plans").mkdir(exist_ok=True)
        (self.invites / "plans" / f"plan-{pid}.json").write_text(json.dumps(
            {"kind": "creator-invite-plan", "version": 1, "plan_id": pid, "creators": creators, "spare": []},
            ensure_ascii=False), encoding="utf-8")

    def teller_for(self, worker_config):
        self.teller_asked = worker_config

        def tell(text):
            self.told.append(text)
            return True, ""
        return tell

    def run(self, *args, runner=None, config=None, teller_for=None, sections=None):
        if config is None:
            config = self.config(**({"sections": sections} if sections is not None else {}))
        out, err = Capture(), Capture()
        code = weekly.main(["run", "--config", str(config), *args], now=NOW, runner=runner or FakeCli(),
                           teller_for=teller_for or self.teller_for, sleep=lambda s: None, out=out, err=err)
        return code, out.text, err.text

    def report(self, name="weekly-2026-W46.md") -> str:
        return (self.dest / name).read_text(encoding="utf-8")


class Capture:
    def __init__(self):
        self.text = ""

    def write(self, s):
        self.text += s

    def flush(self):
        pass


@pytest.fixture
def world(tmp_path):
    w = World(tmp_path)
    yield w
    w.store.close()


# ── the fake platform CLIs (their own fixtures' shapes, every value made up) ──

def money(fen):
    return {"text": f"¥{fen / 100:,.2f}", "value": fen, "unit": "fen"}


def count(n):
    return {"text": f"{n:,}", "value": n, "unit": "count"}


def dy_row(i, name, aweme, gmv_fen, orders, refund_fen):
    return {"authorId": str(5000000000001 + i), "awemeId": aweme, "name": name, "recSelfSupport": False,
            "metrics": {"pay_product_nums": count(3 + i), "pay_gmv": money(gmv_fen) if isinstance(gmv_fen, int) else
                        {"text": gmv_fen, "value": None, "unit": None},
                        "pay_user_nums": count(10 + i), "pay_combo_nums": count(orders), "purchase_ucnt": count(100 + i),
                        "refund_success_gmv": money(refund_fen)}}


DY_COLUMNS = [{"indicator": "author", "label": "测试达人列", "sorted": None},
              {"indicator": "pay_product_nums", "label": "测试件数", "sorted": None},
              {"indicator": "pay_gmv", "label": "测试成交金额", "sorted": -1},
              {"indicator": "pay_user_nums", "label": "测试人数", "sorted": None},
              {"indicator": "pay_combo_nums", "label": "测试订单数", "sorted": None},
              {"indicator": "purchase_ucnt", "label": "测试购买", "sorted": None},
              {"indicator": "refund_success_gmv", "label": "测试退款金额", "sorted": None},
              {"indicator": "operation", "label": "测试操作", "sorted": None}]


def dy_answer(rows, complete=True):
    return {"site": "compass", "command": "talent-list",
            "window": {"dateType": "21", "dateTypeName": "近7天", "begin": "2026-11-09", "end": "2026-11-15",
                       "latestDate": "2026-11-15", "endsYesterday": True, "from": "data_range_map"},
            "columns": DY_COLUMNS, "total": len(rows) + (0 if complete else 5), "returned": len(rows),
            "complete": complete, "pages": 1, "rows": rows}


def xhs_row(i, name, red, gmv_yuan, orders, refund_yuan):
    return {"userId": f"{0x6a1b2c3d4e5f6071829300 + i:024x}", "nickName": name, "redId": red, "grade": "测试等级",
            "payGmv": gmv_yuan, "payPkgCnt": orders, "goodsTotal": orders + 1, "payUserNum": orders,
            "payRefundAmt": refund_yuan, "payRefundPkgCnt": 0, "fansNum": 1000 + i}


def xhs_answer(rows):
    n = len(rows)
    return {"site": "ark", "command": "trade-data", "view": "cps", "label": "买手（分销）数据",
            "date": {"asked": "recent_7", "mode": "recent_7", "window": {"start": "2026-11-09", "end": "2026-11-15"},
                     "days": 7, "statisticsDates": ["20261115"], "timezone": "Asia/Shanghai"},
            "complete": True, "problems": [], "incomplete": [],
            "sections": [{"name": "distributors", "label": "买手列表", "kind": "table",
                          "blocks": [{"blockKey": "sellerDistributorList", "blockType": "flat_table", "rows": rows,
                                      "paging": {"page": 1, "pageSize": 200, "read": n, "count": n, "pages": 1,
                                                 "complete": True, "stop": "total-reached", "problems": []}}]}],
            "withheld": [], "gaps": []}


class FakeCli:
    """Stands in for ``platforms.run_cli``: ``answers[platform]`` is (exit code, JSON or text, stderr)."""

    def __init__(self, dy=None, xhs=None):
        self.answers = {"dy": dy if dy is not None else (0, dy_answer([]), ""),
                        "xhs": xhs if xhs is not None else (0, xhs_answer([]), "")}
        self.calls = []

    def __call__(self, argv, cwd, *, timeout, env=None, **kw):
        platform = "dy" if argv[1] == plat.CLI_FILES["dy"] else "xhs"
        self.calls.append({"platform": platform, "argv": list(argv), "cwd": str(cwd), "timeout": timeout, "env": env})
        code, body, stderr = self.answers[platform]
        stdout = json.dumps(body, ensure_ascii=False) if isinstance(body, (dict, list)) else str(body)
        return plat.CliRun(argv, code, stdout, stderr, 0.1)


# ── prm.db helpers ──────────────────────────────────────────────────────────

def party(store, n, at, **over):
    p = store.add_party(f"wxid_test{n:03d}", over.pop("name", f"测试达人{n}"), now=ts(at))
    deal = store.deal_of(p["id"], ts(at))
    if over:
        store.update_deal(deal["id"], ts(at), **over)
    return p["id"], deal["id"]


LONG_TEXT = "好的老师，这款我们有现货，今天下午就给您安排寄出哈～"


def packet(store, deal_id, party_id, at, *, kind="greeting", status=SENT, route="review", edited=False, text=LONG_TEXT,
           meta=None, tool="message.send", platform=None, attachments=None):
    pid = store.add_packet(deal_id=deal_id, party_id=party_id, job_id=None, chat_id=f"wxid_test{party_id:03d}",
                           kind=kind, text=text, attachments=attachments or [], intent="", slots={}, stage_proposal="",
                           needs_attention=False, reason="", status=PENDING, route=route, meta=meta, tool=tool,
                           platform=platform, now=ts(at))
    if status != PENDING:
        assert store.move(pid, (PENDING,), status, decided_at=ts(at) + 60, edited=int(edited),
                          final_text=text + ("（改）" if edited else ""))
    return pid


def verified(action, created, at, outcome="VERIFIED_SUCCESS", **extra):
    return {"action": action, "preview": {"verdict": "ready", **extra},
            "execution": {"op": "platform_execute", "outcome": outcome, "created": created, "finished_at": ts(at),
                          "steps": []}}


def section(sections, name):
    return next(s for s in sections if s.name == name)


def build(world, now=NOW, runner=None, **over):
    cfg = weekly.load_config(str(world.config(**over)))
    ctx = weekly.Ctx(cfg, weekly.period_of(now), now, runner=runner or FakeCli(), sleep=lambda s: None)
    try:
        return weekly.build_sections(ctx), ctx
    finally:
        ctx.close()


# ── the period ──────────────────────────────────────────────────────────────

def test_the_week_is_monday_to_sunday_in_beijing_time_whatever_the_zone_of_now():
    p = weekly.period_of(NOW)
    assert (p.start, p.end, p.key, p.label) == (T0, T1, "2026-W46", "11-09～11-15")
    utc = timezone.utc
    # Monday 00:30 in Beijing is Sunday 16:30 UTC: the week just ended is the report's
    assert weekly.period_of(datetime(2026, 11, 15, 16, 30, tzinfo=utc)).key == "2026-W46"
    # Sunday 23:59 in Beijing (15:59 UTC): that week has not ended, the one before it is reported
    assert weekly.period_of(datetime(2026, 11, 15, 15, 59, tzinfo=utc)).key == "2026-W45"
    assert weekly.period_of(datetime(2026, 11, 16, 0, 0, tzinfo=BJT)).key == "2026-W46"
    assert weekly.period_of(NOW, week="2026-W45").start == T0 - timedelta(days=7)
    assert weekly.period_of(NOW, week="2026-w46").end == T1
    current = weekly.period_of(NOW, week="2026-W47")
    assert current.label.endswith("（还没过完）")
    days = weekly.period_of(NOW, days=7)
    assert (days.start, days.end, days.key) == (NOW - timedelta(days=7), NOW, "7d-2026-11-16-0930")
    for bad in ({"week": "2026-46"}, {"week": "2026-W54"}, {"week": "2026-W48"}, {"days": 0}, {"days": 400}):
        with pytest.raises(weekly.ConfigError):
            weekly.period_of(NOW, **bad)
    # the edges: Monday 00:00 is in, the next Monday 00:00 is not, in epoch seconds and in ISO times of any zone
    assert p.has(ts(T0)) and p.has(ts(LAST)) and not p.has(ts(BEFORE)) and not p.has(ts(T1))
    assert p.has_dt(weekly.when("2026-11-08T16:00:00+00:00")) and not p.has_dt(weekly.when("2026-11-08T15:59:59+00:00"))
    assert p.has_dt(weekly.when("2026-11-15T23:59:59")) and not p.has_dt(weekly.when("2026-11-16T00:00:00"))
    assert p.has_dt(weekly.when("2026-11-15T15:59:59Z"))


def test_a_card_on_the_edges_of_the_week_counts_only_inside_it(world):
    def card(aid, aweme, at):
        return [{"at": iso(at), "event": "attempt", "attempt": aid, "aweme_id": aweme},
                {"at": iso(at), "event": "result", "attempt": aid, "aweme_id": aweme, "sent": True,
                 "outcome": "VERIFIED_SUCCESS"}]
    world.ledger(card("e1", "edge_a1", BEFORE) + card("e2", "edge_a2", T0) + card("e3", "edge_a3", LAST)
                 + card("e4", "edge_a4", T1)
                 + card("e5", "edge_a5", datetime(2026, 11, 15, 16, 0, tzinfo=timezone.utc)))   # = T1, written in UTC
    sections, _ = build(world, sections=["invites"])
    inv = section(sections, "invites").data
    assert inv["week"]["sent"] == 2 and inv["total"]["cards"] == 3


# ── 1 邀约卡 ────────────────────────────────────────────────────────────────

def invite_world(world):
    def attempt(aid, aweme, at, category="small"):
        return {"at": iso(at), "event": "attempt", "attempt": aid, "plan_id": "P20261101-0900-abcd", "aweme_id": aweme,
                "category": category}

    def result(aid, aweme, at, sent, outcome):
        return {"at": iso(at), "event": "result", "attempt": aid, "aweme_id": aweme, "sent": sent, "outcome": outcome}
    world.ledger([
        attempt("a1", "inv_aa01", IN), result("a1", "inv_aa01", IN, True, "VERIFIED_SUCCESS"),
        attempt("a2", "inv_aa02", IN, "mid"), result("a2", "inv_aa02", IN, True, "INDETERMINATE"),
        result("a2", "inv_aa02", IN, False, "NOT_DELIVERED"),                    # (the later look: no card)
        attempt("a3", "inv_aa03", IN),                                           # (no result: not known)
        attempt("a4", "inv_aa04", BEFORE, "big"), result("a4", "inv_aa04", BEFORE, True, "VERIFIED_SUCCESS"),
        attempt("a5", "inv_aa05", IN), result("a5", "inv_aa05", IN, False, "FAILED"),
        attempt("a6", "inv_aa06", T1), result("a6", "inv_aa06", T1, True, "VERIFIED_SUCCESS"),
        attempt("a8", "inv_aa08", BEFORE - timedelta(days=3)),
        result("a8", "inv_aa08", BEFORE - timedelta(days=3), True, "OBSERVED_DESIRED_STATE"),
        "not json at all",
    ])
    (world.invites / "invites.jsonl").write_text(
        (world.invites / "invites.jsonl").read_text(encoding="utf-8").replace('"not json at all"', '{"cut": '),
        encoding="utf-8")
    world.follow(changes=[
        {"at": iso(IN + timedelta(hours=2)), "aweme_id": "inv_aa01", "nickname": "测试甲", "from": 2, "to": 4},
        {"at": iso(BEFORE), "aweme_id": "inv_aa04", "nickname": "测试丁", "from": 2, "to": 3},
        {"at": iso(T1 + timedelta(hours=1)), "aweme_id": "inv_aa03", "nickname": "测试丙", "from": 2, "to": 4},
    ], state={"creators": {
        "inv_aa04": {"status": 3, "checked_at": iso(BEFORE)},
        "inv_aa08": {"status": 4, "changed_at": iso(IN), "checked_at": iso(IN)},     # (no log line: the state says when)
        "inv_aa02": {"status": 1, "checked_at": iso(IN)},
    }, "problem": None})
    world.plan("P20261101-0900-abcd", [{"aweme_id": "inv_aa01", "level": 3}, {"aweme_id": "inv_aa04", "level": 4},
                                       {"aweme_id": "inv_aa08", "level": 3}, {"aweme_id": "inv_aa09", "level": "x"}])


def test_invite_cards_replies_refusals_totals_and_the_rate_by_level(world):
    invite_world(world)
    sections, _ = build(world, sections=["invites"])
    s = section(sections, "invites")
    assert s.ok, s.why
    assert s.data["week"] == {"sent": 2, "verified": 1, "not_delivered": 1, "unknown": 1, "replies": 2, "refusals": 0,
                              "other_changes": 0}
    assert s.data["total"] == {"cards": 4, "creators": 4, "replies": 2, "refusals": 1, "rate": "50.0%"}
    assert s.data["levels"] == {"LV3": (2, 2, 0), "LV4": (1, 0, 1), "不知道等级": (1, 0, 0)}
    assert s.data["categories"]["小达人"] == (3, 2, 0) and s.data["categories"]["大主播/专场型"] == (1, 0, 1)
    assert s.lines[0][0] == ("邀约卡：发出 2 张（核实到了 1、没送到 1、不知道 1）；回复 2、拒绝 0；"
                             "累计 4 张 / 4 位，回复 2 位（50.0%）")
    md = "\n".join(s.md)
    assert "| LV3 | 2 | 2 | 100.0% | 0 |" in md and "| LV4 | 1 | 0 | 0.0% | 1 |" in md
    assert "1 行读不懂" in md


def test_invites_without_the_follow_files_still_count_the_cards(world):
    invite_world(world)
    (world.invites / "follow.jsonl").unlink()
    (world.invites / "follow-state.json").unlink()
    (world.invites / "follow.log").write_text(json.dumps({"at": iso(BEFORE), "skipped": "测试"}) + "\n",
                                               encoding="utf-8")      # (runs, but no follow data: as before)
    sections, _ = build(world, sections=["invites"])
    s = section(sections, "invites")
    assert s.ok and s.data["week"]["sent"] == 2
    assert "回复没读到" in s.lines[0][0] and "回复和拒绝没读到" in "\n".join(s.md)
    assert s.data["follow"] == {"last_run": None, "stale": False} and "没跑" not in "\n".join([*s.md, *s.lines[0]])


def follow_ran(world, checked_at, problem_at="2026-11-15T11:27:00"):
    """invite_world's follow files, its state written by a round at ``checked_at`` whose check failed at ``problem_at``."""
    invite_world(world)
    path = world.invites / "follow-state.json"
    state = json.loads(path.read_text(encoding="utf-8"))
    state.update(checked_at=iso(checked_at), problem={"why": "调试 Chrome 连不上", "at": problem_at})
    path.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")


def test_invites_say_when_follow_last_ran_by_its_own_files_never_their_times(world):
    """2026-11-20 on the production PC: no follow round had run for 22 hours (the ledger was copied from another
    computer, the files' times stood still), and the report only showed the last failure with a raw ISO time.  When follow
    last ran is the newest time of follow.log's lines (one a run, a round skipped at night too) and follow-state.json's
    ``checked_at``; more than FOLLOW_STALE_SEC before the report's now: one plain line in section 1 (Beijing time) and a
    short form in the message's cards line.  The files' modification times count for nothing."""
    last = NOW - timedelta(hours=22)                                    # 11-15 11:30, Beijing time
    follow_ran(world, last - timedelta(minutes=20))
    with open(world.invites / "follow.log", "w", encoding="utf-8") as f:
        f.write("x" * (weekly.FOLLOW_TAIL_BYTES + 10) + "\n")            # (a long line far up: the tail cuts it)
        for h in range(400, 0, -1):
            f.write(json.dumps({"at": iso(last - timedelta(hours=h)), "checked": 0, "changes": []}) + "\n")
        f.write(json.dumps({"at": last.astimezone(timezone.utc).isoformat(timespec="seconds"),     # (written in UTC)
                            "skipped": "北京时间 9～23 点之外不查"}, ensure_ascii=False) + "\n")
    for name in ("follow.log", "follow-state.json", "follow.jsonl"):
        os.utime(world.invites / name, (ts(NOW), ts(NOW)))              # (copied just now: their times say nothing)
    s = section(build(world, sections=["invites"])[0], "invites")
    assert s.ok, s.why
    assert s.data["follow"] == {"last_run": "2026-11-15T11:30:00+08:00", "stale": True}
    md = "\n".join(s.md)
    assert "- **follow 从 11-15 11:30 起没跑过（22 小时）：回复和拒绝只记到那时候，这一周的回复数会偏少**" in md
    assert "- follow 最近一次查不了（11-15 11:27）：调试 Chrome 连不上" in md and "2026-11-15T" not in md
    assert all("回复 2、拒绝 0（follow 22 小时没跑）" in v for v in s.lines[0]), "every form of the cards line"
    world.run(sections=["invites"])
    assert "回复 2、拒绝 0（follow 22 小时没跑）" in world.told[-1]


def test_follow_that_ran_lately_says_nothing_a_round_skipped_at_night_counts_and_days_are_days(world):
    follow_ran(world, NOW - timedelta(hours=11), problem_at="not a time")        # (its last round inside the hours)
    (world.invites / "follow.log").write_text(json.dumps({"at": iso(NOW - timedelta(minutes=25)),
                                                          "skipped": "北京时间 9～23 点之外不查"}, ensure_ascii=False)
                                              + "\n", encoding="utf-8")
    s = section(build(world, sections=["invites"])[0], "invites")
    md = "\n".join(s.md)
    assert s.data["follow"]["stale"] is False and "没跑过" not in md and "没跑" not in s.lines[0][0]
    assert "- follow 最近一次查不了：调试 Chrome 连不上" in md                   # (a time it cannot read: none shown)
    (world.invites / "follow.log").unlink()                             # (follow-state.json alone: 11 hours ago)
    s = section(build(world, sections=["invites"])[0], "invites")
    assert s.data["follow"]["stale"] is True and "（follow 11 小时没跑）" in s.lines[0][0]
    follow_ran(world, NOW - timedelta(days=3, hours=2))
    s = section(build(world, sections=["invites"])[0], "invites")
    assert "follow 从 11-13 07:30 起没跑过（3 天）" in "\n".join(s.md) and "（follow 3 天没跑）" in s.lines[0][0]


# ── 2 加微信 ────────────────────────────────────────────────────────────────

def test_friend_adds_made_requested_linked_waiting_and_blocked(world):
    st = world.store
    a1, _ = st.add_friend_add(state="requested", now=ts(IN), source="buyin_card", aweme_id="fr_aa01",
                              requested_at=ts(IN))
    st.add_friend_add(state="linked", now=ts(IN), source="buyin_text", aweme_id="fr_aa02", requested_at=ts(IN),
                      linked_at=ts(IN + timedelta(hours=3)), reason="auto_linked")
    st.add_friend_add(state="waiting", now=ts(BEFORE), source="paste", aweme_id="fr_aa03")
    st.add_friend_add(state="blocked", now=ts(BEFORE), source="paste", aweme_id="fr_aa04")
    st.add_friend_add(state="offered", now=ts(IN), source="buyin_card", aweme_id="fr_aa05",
                      candidate={"wxid": "wxid_testcand", "sure": "likely"})
    st.add_friend_add(state="linked", now=ts(BEFORE), source="paste", aweme_id="fr_aa06", linked_at=ts(BEFORE))
    for at, reason in ((IN, "ok"), (IN, "risk"), (BEFORE, "ok")):
        st.finish_friend_attempt(st.add_friend_attempt(a1["id"], by="console", kind="wechat", now=ts(at)), reason,
                                 now=ts(at))
    sections, _ = build(world, sections=["friends"])
    s = section(sections, "friends")
    assert s.ok, s.why
    assert s.data == {"made": 3, "requested": 2, "linked": 1, "auto_linked": 1, "waiting_accept": 1, "waiting_her": 1,
                      "blocked": 1, "accepted_unlinked": 1, "tries": 2, "risk": 1}
    assert s.lines[0][0] == "加微信：新记录 3、发申请 2、关联 1；现在 等她通过 1、等她加我们 1、通过了没关联 1、被微信限制 1"
    assert "微信提示「操作过于频繁」1 次" in "\n".join(s.md)


# ── 3 合作单 ────────────────────────────────────────────────────────────────

def test_deals_new_this_week_and_how_many_sit_in_each_stage_now(world):
    st = world.store
    party(st, 1, BEFORE, stage="talk")
    party(st, 2, IN, stage="to_ship")
    p3, d3 = party(st, 3, IN, stage="delivered")
    st.add_event(d3, p3, "stage", {"from": "transit", "to": "delivered"}, actor="system", now=ts(IN))
    st.add_event(d3, p3, "stage", {"from": "talk", "to": "transit"}, actor="system", now=ts(BEFORE))
    p4, _ = party(st, 4, BEFORE, stage="address")
    st.update_party(p4, active=False)
    party(st, 5, LAST, mode="human", mode_until=ts(NOW) + 3600)
    sections, _ = build(world, sections=["deals"])
    s = section(sections, "deals")
    assert s.ok, s.why
    assert s.data == {"new": 3, "max": 5, "stages": {"talk": 2, "to_ship": 1, "delivered": 1}, "stopped": 1, "human": 1,
                      "paused": 0, "moves": {"delivered": 1}}
    assert s.lines[0][0] == "合作单：新 3 张（到 #5）；现在 意向沟通 2、待寄出 1、已签收 1（停用 1）"
    md = "\n".join(s.md)
    assert "| 意向沟通 | 2 |" in md and "这一周进到：已签收 1" in md and "人工接管 1 张" in md


# ── 4 寄样 ──────────────────────────────────────────────────────────────────

def test_sample_orders_made_sent_signed_by_hand_and_returned(world):
    st = world.store
    p2, d2 = party(st, 2, BEFORE)
    p3, d3 = party(st, 3, BEFORE)
    sample = {"action": "jst.sample_order", "shop": "dy", "creator_platform": "dy", "creator_account": "smp_dy_0001"}
    k1 = packet(st, d2, p2, IN, kind="other", tool="jst.sample_order",
                platform=verified(sample, {"sample_order_no": "YP90001"}, IN))
    packet(st, d3, p3, IN, kind="other", tool="jst.sample_order",
           platform=verified({**sample, "creator_platform": "xhs", "creator_account": "55667788"},
                             {"sample_order_no": "YP90002"}, IN))
    k0 = packet(st, d2, p2, BEFORE, kind="other", tool="jst.sample_order",
                platform=verified(sample, {"sample_order_no": "YP90000"}, BEFORE))
    packet(st, d2, p2, IN, kind="other", tool="jst.sample_order", status=FAILED,
           platform=verified(sample, {}, IN, outcome="FAILED"))
    packet(st, d2, p2, IN, kind="other", tool="jst.return_order", text="收到",
           platform=verified({"action": "jst.return_order", "creator_platform_id": "smp_dy_0001"},
                             {"return_order_no": "TY80001", "return_status": "退回中"}, IN))
    st.add_sample_order("YP90001", packet_id=k1, deal_id=d2, party_id=p2, made_at=ts(IN), now=ts(IN))
    st.update_sample_order("YP90001", ts(IN), status="SENT", sent_at=ts(IN + timedelta(hours=5)))
    st.add_sample_order("YP90000", packet_id=k0, deal_id=d2, party_id=p2, made_at=ts(BEFORE), now=ts(BEFORE))
    st.update_sample_order("YP90000", ts(IN), status="SIGNED", sent_at=ts(BEFORE), signed_at=ts(IN), done="signed")
    st.add_sample_order("YP90003", packet_id=k0, deal_id=d2, party_id=p2, made_at=ts(IN), now=ts(IN))
    st.update_sample_order("YP90003", ts(IN), status="DELETED", done="deleted", applied={"dead": "DELETED|测试原因"})
    st.add_hand_sample("YP70001", platform="DY", account="hand_dy_01", nickname="测试手动", applied_at=ts(IN),
                       status="SENT", state="waiting", now=ts(IN))
    st.update_hand_sample("YP70001", ts(IN), sent_at=ts(IN))
    st.add_hand_sample("YP70000", platform="XHS", account="hand_xhs_1", nickname="测试手动二", applied_at=ts(BEFORE),
                       status="WAITING_SEND", state="waiting", now=ts(BEFORE))
    sections, _ = build(world, sections=["samples"])
    s = section(sections, "samples")
    assert s.ok, s.why
    assert s.data == {"made": 2, "made_by_platform": {"dy": 1, "xhs": 1}, "sent": 1, "signed": 1, "dead": {"删除": 1},
                      "on_way": 1, "hand_made": 1, "hand_sent": 1, "returns": 1, "orders": 3,
                      "orders_split": "（机器人建 2、手动建 1）", "sync_runs": True}
    assert s.lines[0][0] == "寄样：寄样单 3（机器人建 2：抖音 1、小红书 1；手动建 1）、寄出 2、签收 1；退样 1；在路上 1"
    md = "\n".join(s.md)
    assert "退回中 1" in md and "这一周的寄样单 **3** 张：机器人建的 2 张（抖音 1、小红书 1）、手动建的 1 张" in md
    assert "寄出 **2** 张（机器人建的 1、手动建的 1）" in md and "sample_orders 里一张都没有" not in md


def test_the_funnels_last_step_is_the_weeks_sample_orders_of_both_kinds_and_the_sync_is_blamed_only_when_it_does_not_run(
        world):
    """The funnel's last step and section 4 counted only the sample orders the bot made itself; a week of orders made by
    hand read 「建寄样单 0」, and section 4 blamed the 聚水潭 sync although it was what read them."""
    st = world.store
    for n in range(6):
        st.add_hand_sample(f"YP7100{n}", platform="DY", account=f"hand_dy_{n:02d}", nickname="测试手动",
                           applied_at=ts(IN), status="SENT", state="waiting", now=ts(IN))
    st.update_hand_sample("YP71000", ts(IN), sent_at=ts(IN))
    sections, _ = build(world, sections=["samples"])
    s = section(sections, "samples")
    assert weekly.funnel(sections) == "漏斗：寄样单 6（都是手动建的）"
    assert s.lines[0][0] == "寄样：寄样单 6（都是手动建的）、寄出 1、签收 0；在路上 0"
    md = "\n".join(s.md)
    assert "- 机器人自己还没建过寄样单（sample_orders 里一张都没有）；下面手动建的单是机器人的聚水潭同步读到的" in md
    assert "PRM_SAMPLE_SYNC_MIN）才有" not in md
    assert md.index("机器人自己还没建过") < md.index("这一周手动建的单 6 张")
    p, d = party(st, 1, BEFORE)
    packet(st, d, p, IN, kind="other", tool="jst.sample_order", platform=verified(
        {"action": "jst.sample_order", "shop": "dy", "creator_platform": "dy", "creator_account": "smp_dy_0009"},
        {"sample_order_no": "YP90009"}, IN))
    sections, _ = build(world, sections=["samples"])
    assert weekly.funnel(sections) == "漏斗：寄样单 7（机器人建 1、手动建 6）"
    md = "\n".join(section(sections, "samples").md)
    assert "聚水潭同步在跑，但机器人建过的单一张都没进它的单子" in md and "还没建过" not in md


def test_with_no_order_made_by_hand_a_recent_sync_round_still_tells_the_sync_runs(world):
    st = world.store
    sections, _ = build(world, sections=["samples"])
    assert weekly.funnel(sections) == "漏斗：寄样单 0"
    assert "- sample_orders 里一张都没有：寄出、签收要开着机器人的聚水潭同步（PRM_SAMPLE_SYNC_MIN）才有" in \
        "\n".join(section(sections, "samples").md)                     # (no sign of it: the sync is blamed)
    st.set_meta_value(weekly.SAMPLE_SYNC_AT, ts(NOW) - 8 * 86400)    # (a round long ago: no sign either)
    assert "PRM_SAMPLE_SYNC_MIN）才有" in "\n".join(section(build(world, sections=["samples"])[0], "samples").md)
    st.set_meta_value(weekly.SAMPLE_SYNC_AT, ts(NOW) - 1800)         # (the bot asked 聚水潭 half an hour ago)
    md = "\n".join(section(build(world, sections=["samples"])[0], "samples").md)
    assert "机器人自己还没建过寄样单" in md and "PRM_SAMPLE_SYNC_MIN）才有" not in md
    p, d = party(st, 1, BEFORE)
    packet(st, d, p, IN, kind="other", tool="jst.sample_order", platform=verified(
        {"action": "jst.sample_order", "shop": "dy", "creator_platform": "dy", "creator_account": "smp_dy_0008"},
        {"sample_order_no": "YP90008"}, IN))
    sections, _ = build(world, sections=["samples"])
    assert weekly.funnel(sections) == "漏斗：寄样单 1"                  # (all the bot's: no split to say)
    assert section(sections, "samples").lines[0][0] == "寄样：寄样单 1、寄出 0、签收 0；在路上 0"


# ── 6 草稿 ──────────────────────────────────────────────────────────────────

def test_drafts_unchanged_edited_dropped_automatic_and_the_share_per_kind(world):
    st = world.store
    p, d = party(st, 1, BEFORE)
    for _ in range(3):
        packet(st, d, p, IN, kind="greeting")
    packet(st, d, p, IN, kind="greeting", text="好的收到", edited=False)                 # (a 短句)
    packet(st, d, p, IN, kind="greeting", edited=True)
    packet(st, d, p, IN, kind="faq", status=DROPPED)
    packet(st, d, p, IN, kind="other", status=SENT, route="night", meta={"auto_mode": True})
    packet(st, d, p, IN, kind="other", status=SENT, route="night")
    packet(st, d, p, IN, kind="greeting", status=APPROVED, route="auto")
    packet(st, d, p, IN, kind="greeting", status=SENT, route="opening", meta={"opening": True})
    packet(st, d, p, IN, kind="greeting", status=DROPPED, meta={"opening": True})
    packet(st, d, p, IN, kind="shipping_notice", status=SUPERSEDED)
    packet(st, d, p, IN, kind="faq", status=PENDING)
    packet(st, d, p, IN, kind="faq", status=FAILED)
    packet(st, d, p, IN, kind="other", status=NO_REPLY)
    packet(st, d, p, IN, kind="other", tool="jst.sample_order", text="好的", platform={"action": {}})
    packet(st, d, p, IN, kind="other", meta={"channel": "group", "huopan": True}, edited=True)
    packet(st, d, p, IN, kind="other", tool="buyin.reply", status=SENT)                  # (百应: apart)
    packet(st, d, p, BEFORE, kind="greeting")                                             # (another week)
    sections, _ = build(world, sections=["drafts"])
    s = section(sections, "drafts")
    assert s.ok, s.why
    o = s.data["outcomes"]
    assert (s.data["made"], s.data["buyin"]) == (17, 1)
    assert (o["unchanged"], o["edited"], o["dropped"]) == (5, 2, 2)
    assert (o["auto_auto_mode"], o["auto_night"], o["auto_gate"], o["auto_opening"]) == (1, 1, 1, 1)
    assert (o["superseded"], o["waiting"], o["failed"], o["no_reply"]) == (1, 1, 1, 1)
    assert s.data["decided"] == 9 and s.data["share"] == "55.6%" and s.data["auto"] == 4
    g = s.data["groups"]
    assert g["寒暄、确认收到"] == {"unchanged": 4, "edited": 1, "auto_gate": 1, "auto_opening": 1, "dropped": 1}
    assert g["开场白"] == {"auto_opening": 1, "dropped": 1}
    assert g["带平台动作"] == {"unchanged": 1} and g["群里"] == {"edited": 1} and g["补发货盘"] == {"edited": 1}
    assert g["短句（20 字以内）"] == {"unchanged": 1}
    assert s.lines[0][0] == ("草稿：17 份；人决定的 9 份里原样发 5（55.6%）、改了 2、不发 2；自动发 4；"
                             "原样率高的：寒暄、确认收到 4/6")
    md = "\n".join(s.md)
    assert "| 寒暄、确认收到 | 8 | 6 | 4 | 1 | 1 | 66.7% | 2 |" in md
    assert "下班时段 1、自动模式 1" in md and "门槛自动 1" in md and "开场白到点 1" in md
    # the drafts are the worker's, on whatever computer it runs: no 「Mac 写了」
    assert "- 这一周写了 **17** 份草稿（另有百应私信的 1 份）" in md and "worker 给的 kind" in s.source
    assert "Mac" not in md + s.source


# ── 5 销量 ──────────────────────────────────────────────────────────────────

DY_ROWS = [dy_row(i, f"测试抖音达人{i:02d}", f"dy_seller_{i:02d}", 100000 - i * 7000, 20 - i, i * 100)
           for i in range(12)]
DY_ROWS[5] = dy_row(5, "测试写万的", "dy_seller_05", "1.2万", 3, 0)
DY_ROWS[7]["awemeId"] = "TESTDYOURS07"                    # ours by her sample order's 抖音号 (another case)
XHS_ROWS = [xhs_row(0, "测试买手甲", "66001122", 1234.5, 3, 100.0), xhs_row(1, "测试买手乙", "66003344", 99.9, 1, None),
            xhs_row(2, "测试买手丙", "66005566", 3000, 7, 0)]


def ours_world(world):
    st = world.store
    p1, d1 = party(st, 1, BEFORE)
    packet(st, d1, p1, BEFORE, kind="other", tool="jst.sample_order", platform=verified(
        {"action": "jst.sample_order", "shop": "dy", "creator_platform": "dy", "creator_account": "testdyours07"},
        {"sample_order_no": "YP60001"}, BEFORE))
    p2, d2 = party(st, 2, BEFORE)
    st.add_creator_link(p2, "dy_seller_02", source="paste", now=ts(BEFORE))
    p3, d3 = party(st, 3, BEFORE)                              # by her UID: a 专属佣金 opened for it
    packet(st, d3, p3, BEFORE, kind="other", tool="dy.designated_commission", platform=verified(
        {"action": "dy.designated_commission", "item_id": "3000000001", "creator_platform_id": DY_ROWS[9]["authorId"],
         "commission_rate": 25}, {}, BEFORE))
    p4, d4 = party(st, 4, BEFORE)                              # a 小红书 sample order of hers
    packet(st, d4, p4, BEFORE, kind="other", tool="jst.sample_order", platform=verified(
        {"action": "jst.sample_order", "shop": "xhs", "creator_platform": "xhs", "creator_account": "66005566"},
        {"sample_order_no": "YP60002"}, BEFORE))
    p5, d5 = party(st, 5, BEFORE)                              # a sample order that was never verified: not hers
    packet(st, d5, p5, BEFORE, kind="other", tool="jst.sample_order", status=FAILED, platform=verified(
        {"action": "jst.sample_order", "shop": "dy", "creator_platform": "dy", "creator_account": "dy_seller_00"},
        {}, BEFORE, outcome="FAILED"))
    return {"d1": d1, "d2": d2, "d3": d3, "d4": d4}


def test_sales_top_sellers_totals_refunds_and_which_are_ours(world):
    deals = ours_world(world)
    cli = FakeCli(dy=(0, dy_answer(DY_ROWS), ""), xhs=(0, xhs_answer(XHS_ROWS), ""))
    sections, ctx = build(world, sections=["sales"], runner=cli)
    s = section(sections, "sales")
    assert s.ok, s.why
    dy, xhs = s.data["dy"], s.data["xhs"]
    valued = [r["metrics"]["pay_gmv"]["value"] for r in DY_ROWS if r["metrics"]["pay_gmv"]["value"] is not None]
    assert (dy["people"], dy["total"], dy["unvalued"]) == (12, sum(valued), 1)
    assert dy["refunds"] == sum(i * 100 for i in range(12) if i != 5)
    assert dy["ours_people"] == 3 and dy["ours_total"] == sum(100000 - i * 7000 for i in (2, 7, 9))
    top = s.data["top"]["dy"]
    assert len(top) == 10 and [r["name"] for r in top[:2]] == ["测试抖音达人00", "测试抖音达人01"]
    assert all(top[i]["gmv"] >= top[i + 1]["gmv"] for i in range(9))
    assert {r["name"]: r["deals"] for r in top if r["deals"]} == {
        "测试抖音达人02": [deals["d2"]], "测试抖音达人07": [deals["d1"]], "测试抖音达人09": [deals["d3"]]}
    assert top[0]["deals"] == []                             # (her failed sample order does not make her ours)
    assert (xhs["people"], xhs["total"], xhs["ours_people"], xhs["ours_total"]) == (3, 433440, 1, 300000)
    assert xhs["refunds"] == 10000 and s.data["top"]["xhs"][0]["name"] == "测试买手丙"
    assert s.lines[0][0].startswith("抖音近7天（11-09～11-15）：12 位成交 ¥")
    assert "我们的 3 位" in s.lines[0][0] and "前 3：测试抖音达人00" in s.lines[0][0]
    assert s.lines[1][0].startswith("小红书近7天（11-09～11-15）：3 位成交 ¥4,334；我们的 1 位 ¥3,000（69.2%）；"
                                    "前 3：测试买手丙 ¥3,000（我们）")
    md = "\n".join(s.md)
    assert f"| 7 | 测试抖音达人07 | …RS07 | ¥510.00 | 13 | ¥7.00 | #{deals['d1']} |" in md
    assert "| 1 | 测试抖音达人00 | …r_00 | ¥1,000.00 | 20 | ¥0.00 | 老板那边的 |" in md
    assert "测试写万的" not in md                             # (no value: last, outside the top 10)
    assert "1 位的金额是平台写成的文字" in md and "| 测试订单数 |" in md
    # how the commands ran: the worker's way, read only, the shop checked, under the platform CLI lock
    assert [c["platform"] for c in cli.calls] == ["dy", "xhs"]
    dy_call, xhs_call = cli.calls
    assert dy_call["argv"][1:] == ["bin/dy.mjs", "compass", "talent-list", "--max-pages=30", f"--expect-shop-id={SHOP}"]
    assert xhs_call["argv"][1:] == ["bin/xhs.mjs", *weekly.XHS_ARGS]
    assert xhs_call["argv"][2:6] == ["trade-data", "--view=cps", "--sections=distributors", "--date=recent_7"]
    assert all("--execute" not in c["argv"] for c in cli.calls)
    assert dy_call["argv"][0] == sys.executable and dy_call["cwd"] == os.path.realpath(world.clis["dy"])
    assert dy_call["timeout"] == plat.PREVIEW_TIMEOUT_SEC and Path(sys.executable).parent.as_posix() in \
        dy_call["env"]["PATH"].replace(os.sep, "/")
    assert (world.relay / "platform" / "cli.lock").exists()


def test_sales_a_list_not_read_whole_says_the_platforms_count_of_rows_never_the_money(world):
    """The line printed the money total (in fen) where the platform's count of rows belongs; in production it came out
    as 「平台说一共 〈数字〉 位」 after the digit scrub.  The readers keep the platform's own count (抖音's ``total``,
    小红书's ``paging.count``); a platform that gives none: no number."""
    dy = dy_answer(DY_ROWS[:3], complete=False)                         # (the platform counts 8, 3 were read)
    xa = xhs_answer(XHS_ROWS)
    xa["sections"][0]["blocks"][0]["paging"].update(complete=False, count=None)
    s = section(build(world, sections=["sales"], runner=FakeCli(dy=(0, dy, ""), xhs=(0, xa, "")))[0], "sales")
    assert s.ok, s.why
    assert (s.data["dy"]["count"], s.data["xhs"]["count"]) == (8, None)
    md = "\n".join(s.md)
    assert "- 列表没读全（平台说一共 8 位）：合计只是读到的那些" in md
    assert "- 列表没读全：合计只是读到的那些" in md                       # (小红书 gave no count)
    assert f"一共 {s.data['dy']['total']} 位" not in md and "〈数字〉" not in md
    complete = section(build(world, sections=["sales"], runner=FakeCli(
        dy=(0, dy_answer(DY_ROWS[:3]), ""), xhs=(0, xhs_answer(XHS_ROWS), "")))[0], "sales")
    assert complete.data["dy"]["count"] == 3 and complete.data["xhs"]["count"] == 3
    assert "列表没读全" not in "\n".join(complete.md)


def test_sales_a_list_whose_rows_read_are_the_platforms_count_is_complete_whatever_the_flag_says(world):
    """2026-11-21: 「列表没读全（平台说一共 22 位）」 while 22 rows were read (the command line's ``complete`` was false).
    The platform's own count known and that many rows read (or more): complete, no such line; fewer rows, or no count:
    the line stays."""
    dy = dy_answer(DY_ROWS[:4], complete=False)
    dy["total"] = 4                                                     # (the platform counts the 4 that were read)
    xa = xhs_answer(XHS_ROWS)
    xa["complete"] = False
    xa["sections"][0]["blocks"][0]["paging"].update(complete=False)     # (its count is the rows read)
    s = section(build(world, sections=["sales"], runner=FakeCli(dy=(0, dy, ""), xhs=(0, xa, "")))[0], "sales")
    assert s.ok, s.why
    assert (s.data["dy"]["complete"], s.data["xhs"]["complete"]) == (True, True)
    assert "列表没读全" not in "\n".join(s.md)
    dy["total"] = 3                                                     # (more rows than the platform counted: whole)
    xa["sections"][0]["blocks"][0]["paging"].update(count=len(XHS_ROWS) + 1)   # (one row short: not whole)
    s = section(build(world, sections=["sales"], runner=FakeCli(dy=(0, dy, ""), xhs=(0, xa, "")))[0], "sales")
    assert (s.data["dy"]["complete"], s.data["xhs"]["complete"]) == (True, False)
    md = "\n".join(s.md)
    assert md.count("列表没读全") == 1 and f"- 列表没读全（平台说一共 {len(XHS_ROWS) + 1} 位）：合计只是读到的那些" in md
    dy["total"] = None                                                  # (no count: the flag as it is)
    s = section(build(world, sections=["sales"], runner=FakeCli(dy=(0, dy, ""), xhs=(0, xhs_answer(XHS_ROWS), "")))[0],
                "sales")
    assert s.data["dy"]["complete"] is False and "- 列表没读全：合计只是读到的那些" in "\n".join(s.md)


def test_sales_of_one_platform_that_stops_and_the_other_still_goes_out(world):
    cases = [
        ((77, "", "[NOT_LOGGED_IN] the compass page asked to log in"), "平台没登录或登录失效（退出码 77）"),
        ((76, "", "[RISK] verification"), "平台要验证码或限流（退出码 76）"),
        ((79, "", "[MISMATCH] shop"), "登录的不是指定的账号（退出码 79）"),
        ((1, "", "[CDP_UNREACHABLE] cannot reach the Chrome debugging endpoint http://127.0.0.1:9222"), "调试 Chrome 连不上"),
        ((1, "", "[IDENTITY_UNVERIFIABLE] no shop id"), "核对不了调试 Chrome 里登录的是哪家店"),
        ((2, "", "[USAGE] unknown command talent-list"), "命令行太旧"),
        ((1, "", "[PLATFORM_ERROR] st 621000601 参数校验失败 for account 123456789"), "退出码 1（失败或结果未知）"),
        ((0, {"site": "compass", "command": "talent-list"}, ""), "格式不对"),
        ((0, "not json", ""), "命令没有输出 JSON"),
    ]
    for answer, said in cases:
        cli = FakeCli(dy=answer, xhs=(0, xhs_answer(XHS_ROWS), ""))
        sections, _ = build(world, sections=["sales"], runner=cli)
        s = section(sections, "sales")
        assert s.ok and s.lines[0][0].startswith("抖音没读到："), answer
        assert said in s.lines[0][0] + "\n".join(s.md), (answer, s.lines[0][0])
        assert "123456789" not in s.lines[0][0] + "\n".join(s.md)
        assert s.lines[1][0].startswith("小红书近7天"), answer


def test_sales_not_read_without_the_worker_config_a_platform_folder_or_the_lock(world):
    cli = FakeCli()
    sections, _ = build(world, sections=["sales"], runner=cli, worker_config="")
    s = section(sections, "sales")
    assert not s.ok and s.why.startswith("抖音：没配 worker 的 config.json") and "小红书：没配" in s.why
    assert cli.calls == []
    world.write_worker(platforms={"node_bin": sys.executable, "dy": str(world.clis["dy"])})
    sections, _ = build(world, sections=["sales"], runner=cli)
    s = section(sections, "sales")
    assert s.ok and s.lines[1][0] == "小红书没读到：这台电脑没配小红书命令行（worker 的 config.json 的 platforms.xhs）"
    assert "--expect-shop-id" not in " ".join(cli.calls[-1]["argv"])
    assert "没配 dy_expect_shop_id" in "\n".join(s.md)
    world.write_worker()
    cli = FakeCli()
    with plat.CliLock(world.relay / "platform" / "cli.lock", wait=1):            # a worker job holds it all along
        sections, _ = build(world, sections=["sales"], runner=cli)
    s = section(sections, "sales")
    assert not s.ok and "平台命令行的锁 1 秒没等到" in s.why and cli.calls == []


def test_sales_without_the_database_cannot_tell_ours_but_still_lists(world):
    cli = FakeCli(dy=(0, dy_answer(DY_ROWS[:3]), ""), xhs=(0, xhs_answer(XHS_ROWS), ""))
    sections, _ = build(world, sections=["sales"], runner=cli, bot_dir="")
    s = section(sections, "sales")
    assert s.ok and "分不出哪些是我们的（数据库没读到）" in s.lines[0][0]
    assert "| 1 | 测试抖音达人00 | …r_00 | ¥1,000.00 | 20 | ¥0.00 | ? |" in "\n".join(s.md)


# ── every source missing or unreadable, one section at a time ────────────────

def test_each_section_says_what_it_could_not_read_and_the_others_still_go_out(world, monkeypatch):
    invite_world(world)
    party(world.store, 1, IN)
    # no prm.db where bot_dir says: the four database sections say so, the ledger's still goes out
    code, out, _ = world.run("--no-tell", config=world.config(bot_dir=str(world.root / "elsewhere")),
                             runner=FakeCli())
    text = world.report()
    for title in ("加微信", "合作单", "寄样", "草稿"):
        assert f"{title}没读到：bot_dir 的 data 里没有 prm.db" in text
    assert "发出 **2** 张" in text and code == 0 and "4 段" not in out
    # bot_dir not written at all
    world.run("--no-tell", config=world.config(bot_dir=""))
    assert "合作单没读到：没配 bot_dir" in world.report()
    # a prm.db that is no database
    garbage = world.root / "bad"
    (garbage / "data").mkdir(parents=True)
    (garbage / "data" / "prm.db").write_bytes(b"this is not sqlite" * 100)
    world.run("--no-tell", config=world.config(bot_dir=str(garbage)))
    assert "草稿没读到：prm.db 打不开" in world.report()
    # an older prm.db without friend_adds: only 加微信 is not read
    old = world.root / "old"
    (old / "data").mkdir(parents=True)
    PrmStore(old / "data" / "prm.db").close()
    conn = sqlite3.connect(str(old / "data" / "prm.db"))
    conn.execute("DROP TABLE friend_adds")
    conn.commit()
    conn.close()
    world.run("--no-tell", config=world.config(bot_dir=str(old)))
    text = world.report()
    assert "加微信没读到：数据库里没有 friend_adds" in text and "合作单没读到" not in text
    # no ledger
    (world.invites / "invites.jsonl").unlink()
    world.run("--no-tell")
    assert "邀约卡没读到：没有邀约台账 invites.jsonl" in world.report()
    # a ledger that cannot be read
    (world.invites / "invites.jsonl").mkdir()
    world.run("--no-tell")
    assert "邀约卡没读到：invites.jsonl 读不了" in world.report()
    # a section that breaks for another reason: it alone is not read
    monkeypatch.setitem(weekly.BUILDERS, "deals", lambda ctx: 1 / 0)
    world.run()
    assert "合作单没读到：出错了（ZeroDivisionError）" in world.told[-1] and "加微信：" in world.told[-1]
    assert "\n漏斗：发卡 ? → 回复 ? → 关联微信 0 → 新合作单 ? → 寄样单 0\n" in world.told[-1]   # (no ledger now)


# ── privacy, the message, telling ───────────────────────────────────────────

def test_no_phone_wechat_id_full_account_uid_or_token_leaves_this_computer(world):
    invite_world(world)
    ours_world(world)
    rows = [dy_row(0, "小美13812345678", "dy_full_account_0001", 500000, 9, 0),
            dy_row(1, "微信: abc_xy12345 找我", "dy_full_account_0002", 400000, 8, 0),
            dy_row(2, "dy_full_account_0003", "dy_full_account_0003", 300000, 7, 0),
            dy_row(3, "测试\n换行|管道`号", "TESTDYOURS07", 200000, 6, 0)]
    cli = FakeCli(dy=(0, dy_answer(rows), ""), xhs=(0, xhs_answer(XHS_ROWS), ""))
    code, out, err = world.run(runner=cli)
    assert code == 0
    texts = [world.told[-1], world.report()]
    for text in texts:
        for secret in ("13812345678", "abc_xy12345", "dy_full_account_000", "TESTDYOURS07", "testdyours07", SHOP,
                       world.token, "66001122", "66005566", *(r["authorId"] for r in rows),
                       *(r["userId"] for r in XHS_ROWS), "wxid_test"):
            assert secret.lower() not in text.lower(), secret
        assert "Mac" not in text                                       # (the worker writes the drafts, on any computer)
    assert "小美〈手机〉" in texts[1] and "微信〈已隐去〉" in texts[1] and "…0003" in texts[1] and "…RS07" in texts[1]
    assert "测试 换行｜管道'号" in texts[1]
    for stream in (out, err):                                # counts only on the console
        assert "测试" not in stream and "小美" not in stream and "dy_full" not in stream
    assert re.search(r"6/6 段读到了；写在 .*weekly-2026-W46\.md；微信那条 \d+ 字", out)


def test_the_message_stays_short_however_long_the_names_and_lists(world):
    invite_world(world)
    st = world.store
    for n, stage in enumerate(("talk", "agreed", "hold", "address", "to_ship", "shipped", "transit", "delivered",
                               "ship_error", "brief", "draft", "revise", "published", "closed"), 1):
        party(st, n, IN, stage=stage)
    p, d = party(st, 99, BEFORE)
    for kind in ("greeting", "faq", "address_confirm", "shipping_notice", "material", "other"):
        for _ in range(4):
            packet(st, d, p, IN, kind=kind)
    long = "测试一个特别特别特别长的达人名字" * 3
    rows = [dy_row(i, long + str(i), f"dy_long_{i:03d}", 900000 - i, 5, 5) for i in range(40)]
    xrows = [xhs_row(i, long + str(i), f"7700{i:04d}", 9000 - i, 5, 0) for i in range(40)]
    code, _, _ = world.run(runner=FakeCli(dy=(0, dy_answer(rows), ""), xhs=(0, xhs_answer(xrows), "")))
    msg = world.told[-1]
    assert code == 0 and len(msg) <= weekly.MESSAGE_MAX
    assert msg.startswith("周报 11-09～11-15（北京时间）\n") and msg.endswith("详细见 weekly-2026-W46.md")
    for head in ("邀约卡：", "加微信：", "合作单：", "寄样：", "抖音近7天", "小红书近7天", "草稿："):
        assert head in msg
    report = world.report()
    assert report.count("测试一个特别") >= 20 and "| 结案 | 1 |" in report
    # however long, never past the limit (the end is cut last)
    s = weekly.Section("deals")
    s.line("合作单：" + "很长" * 500)
    period = weekly.period_of(NOW)
    assert len(weekly.message([s] * 3, period, "weekly-2026-W46.md")) == weekly.MESSAGE_MAX


def test_the_teller_is_called_once_with_the_short_form_and_never_with_no_tell(world):
    invite_world(world)
    code, out, _ = world.run()
    assert code == 0 and len(world.told) == 1 and "已发到管理员微信" in out
    assert world.teller_asked == str(world.worker)
    assert world.told[0].startswith("周报 11-09～11-15（北京时间）\n漏斗：发卡 2 → 回复 2 → 关联微信 0 → 新合作单 0 → "
                                    "寄样单 0\n邀约卡：发出 2 张")
    assert "**漏斗：发卡 2 → 回复 2 → 关联微信 0 → 新合作单 0 → 寄样单 0**（这一周：发出的卡、回复的达人、登记并关联的微信、" \
           "新开的合作单、寄样单（机器人建的和手动建的））" in world.report()
    # only the sections the config names: only their steps
    world.run("--no-tell", config=world.config(sections=["deals", "drafts"]))
    assert "漏斗：新合作单 0\n" not in world.report() and "**漏斗：新合作单 0**" in world.report()
    path = world.dest / "weekly-2026-W46.md"
    assert path.is_file() and stat.S_IMODE(path.stat().st_mode) == 0o600
    assert world.report().startswith("# 周报 2026-W46（2026-11-09 00:00 ～ 2026-11-16 00:00，北京时间）")
    asked = []
    code, out, _ = world.run("--no-tell", teller_for=lambda path: asked.append(path) or world.teller_for(path))
    assert code == 0 and asked == [] and len(world.told) == 1 and "没发微信（--no-tell）" in out
    # --week, --days: their own files
    world.run("--week", "2026-W45", "--no-tell")
    world.run("--days", "3", "--no-tell")
    assert (world.dest / "weekly-2026-W45.md").is_file() and (world.dest / "weekly-3d-2026-11-16-0930.md").is_file()
    # the bot did not take it: written, not told (exit 3, stderr says why); no worker config: the same
    code, _, err = world.run(teller_for=lambda path: (lambda text: (False, "机器人没打开管理员通知")))
    assert code == weekly.EXIT_NOT_TOLD and "没告诉管理员：机器人没打开管理员通知" in err
    code, _, err = world.run(config=world.config(worker_config=""), teller_for=weekly.default_teller)
    assert code == weekly.EXIT_NOT_TOLD and "没配 worker 的 config.json" in err
    # the file cannot be written: exit 1, the message says so
    blocked = world.root / "not-a-folder"
    blocked.write_text("x", encoding="utf-8")
    code, _, err = world.run(config=world.config(dest=str(blocked)))
    assert code == weekly.EXIT_FAILED and "周报文件没写成" in err and world.told[-1].endswith("详细见 （报告文件没写成）")
    # usage and config errors: exit 2, nothing told
    told = len(world.told)
    assert world.run("--week", "2026-46")[0] == weekly.EXIT_USAGE
    assert world.run(config=world.config(sections=["invites", "sales2"]))[0] == weekly.EXIT_USAGE
    assert world.run(config=world.config(top=0))[0] == weekly.EXIT_USAGE
    assert world.run(config=world.config(surprise=1))[0] == weekly.EXIT_USAGE
    assert len(world.told) == told


def test_the_default_teller_goes_through_the_invite_tools_admin_teller(world, monkeypatch):
    inv = weekly.invite_module()
    seen = []
    monkeypatch.setattr(inv, "tell_admin", lambda relay, text, source="invite", timeout=20:
                        seen.append((relay, text, source)) or (True, ""))
    tell = weekly.default_teller(str(world.worker))
    assert tell("周报 测试") == (True, "")
    assert seen == [({"url": "http://127.0.0.1:9", "token": world.token}, "周报 测试", "weekly")]
    assert weekly.default_teller("") is None


# ── the database: read only, while the bot writes ───────────────────────────

def test_prm_db_is_opened_read_only_and_read_while_the_bot_holds_a_write(world):
    p, d = party(world.store, 1, IN)
    packet(world.store, d, p, IN)
    before = hashlib.sha256(world.db_path.read_bytes()).hexdigest()
    writer = sqlite3.connect(str(world.db_path), timeout=1)
    writer.execute("BEGIN IMMEDIATE")
    writer.execute("INSERT INTO prm_meta (key, value) VALUES ('test_writing', 'x')")
    try:
        sections, _ = build(world, sections=["deals", "drafts", "friends"])
    finally:
        writer.rollback()
        writer.close()
    assert all(s.ok for s in sections), [s.why for s in sections]
    assert section(sections, "deals").data["new"] == 1 and section(sections, "drafts").data["made"] == 1
    assert hashlib.sha256(world.db_path.read_bytes()).hexdigest() == before
    conn = weekly.open_db(str(world.bot))
    with pytest.raises(sqlite3.OperationalError):
        conn.execute("INSERT INTO prm_meta (key, value) VALUES ('nope', 'x')")
    conn.close()


# ── what the report relies on of the bot's code ─────────────────────────────

def test_the_bots_words_the_report_copies_are_still_the_bots():
    from src.prm import friend_adds, gates, platforms, sample_site, service, store
    assert (weekly.ROUTE_AUTO, weekly.ROUTE_NIGHT, weekly.ROUTE_REVIEW) == (gates.AUTO, gates.NIGHT, gates.REVIEW)
    assert weekly.ROUTE_OPENING == service.OPENING_ROUTE and weekly.META_AUTO_MODE == service.AUTO_MODE
    assert weekly.GROUP_CHANNEL == service.GROUP_CHANNEL and weekly.LANE_SYSTEM == store.LANE_SYSTEM
    assert [k for k, _ in weekly.DRAFT_TAGS] == [service.OPENING, service.HUOPAN, service.HANDCARDS, service.SIGNED,
                                                 sample_site.LINK]
    assert weekly.FRIEND_STATES == friend_adds.STATES and weekly.FRIEND_OPEN == friend_adds.OPEN
    assert set(weekly.FRIEND_SOURCES) == set(friend_adds.SOURCES)
    assert weekly.FRIEND_AUTO_REASON == friend_adds.AUTO_REASON
    assert weekly.DONE_OUTCOMES == platforms._DONE
    assert (weekly.SAMPLE_TOOL, weekly.RETURN_TOOL) == ("jst.sample_order", platforms.RETURN_ACTION)
    assert set(weekly.ID_TOOLS) <= set(platforms.ACTIONS)
    assert set(weekly.HAND_PLATFORMS) <= set(service.HAND_PLATFORM_LABELS)
    assert weekly.message_kinds() == __import__("src.prm.result", fromlist=["x"]).MESSAGE_KINDS
    assert weekly.store_module().STAGES == store.STAGES


def test_the_follow_runs_file_is_the_one_the_invite_tool_writes(tmp_path):
    inv = weekly.invite_module()
    ledger = inv.Ledger(tmp_path / "ledger")
    inv.follow_log(ledger, {"at": iso(NOW), "checked": 0, "changes": []})
    assert (tmp_path / "ledger" / weekly.FOLLOW_RUNS).is_file()
    assert weekly.last_follow_run(tmp_path / "ledger", {}) == NOW
    assert weekly.last_follow_run(tmp_path / "nowhere", {"checked_at": "not a time"}) is None


def test_the_scheduler_wrapper_and_the_documented_line():
    cmd = (ROOT / "tools" / "report" / "weekly-report.cmd").read_bytes()
    assert all(b < 128 for b in cmd) and b"-X utf8 tools\\report\\weekly.py run --config" in cmd
    doc = (ROOT / "windows-worker.md").read_text(encoding="utf-8")
    line = next(x for x in doc.splitlines() if "schtasks /create" in x and "weekly-report.cmd" in x)
    assert "/sc weekly /d MON /st 09:30" in line
    tr = re.search(r'/tr ("(?:[^"\\]|\\.)*")', line).group(1)
    assert len(tr) < 261


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python here")
def test_macos_system_python_39_runs_the_report(world):
    invite_world(world)
    party(world.store, 1, IN)
    cfg = world.config(sections=["invites", "friends", "deals", "samples", "drafts"])
    done = subprocess.run(["/usr/bin/python3", str(ROOT / "tools" / "report" / "weekly.py"), "run", "--config", str(cfg),
                           "--week", "2026-W46", "--no-tell"], capture_output=True, text=True, timeout=120,
                          env={**os.environ, "PYTHONIOENCODING": "utf-8"})
    assert done.returncode == 0, done.stderr
    assert "5/5 段读到了" in done.stdout and "发出 **2** 张" in world.report()

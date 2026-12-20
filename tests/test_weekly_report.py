"""tools/report/weekly.py (每周周报, 2026-11-20), offline.

Everything lives in tmp_path: the invite ledger and plans, a prm.db made through the real ``PrmStore``, the worker's
config.json with its platform folders, the reports folder.  The two platform CLIs are a fake runner that answers with
the shapes of their own fixtures (douyin-engineering test/compass-talent.test.mjs ``listAnswer`` → the projected rows;
xiaohongshu-engineering's data-view result with the ``sellerDistributorList`` block of
test/fixtures/datacenter-block-meta.json); no command ever runs.  Every name, 抖音号, 小红书号, UID, order number,
shop id and figure here is made up.
"""

import functools
import hashlib
import importlib.util
import json
import os
import re
import sqlite3
import stat
import subprocess
import sys
import types
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pytest
from platform_fakes import jst_mine

from src.db.schema import initialize_db
from src.db.store import MessageStore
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
JST_SUB = "900012"                                          # the 聚水潭 sub-account the worker's config checks (79)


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
        # the bot's message archive, as the bot makes it (src/db/schema.py): empty until a test says something
        self.archive_path = self.bot / "data" / "messages.db"
        initialize_db(str(self.archive_path)).close()
        self._archive = None
        self._said = 0
        self.dest = tmp_path / "reports"
        self.clis = {}
        for name, cli in (("dy", "bin/dy.mjs"), ("xhs", "bin/xhs.mjs"), ("jst", "bin/jst.mjs")):
            folder = tmp_path / f"{name}-engineering"
            (folder / "bin").mkdir(parents=True)
            (folder / cli).write_text("// a stand-in: never run\n", encoding="utf-8")
            self.clis[name] = folder
        self.token = "tok-" + "q" * 40
        self.worker = self.relay / "config.json"
        self.write_worker()
        self.told = []

    def write_worker(self, platforms=None, jst=False, **over):
        settings = {"relay_url": "http://127.0.0.1:9", "token": self.token,
                    "platforms": platforms if platforms is not None else {
                        "node_bin": sys.executable, "dy": str(self.clis["dy"]), "xhs": str(self.clis["xhs"]),
                        "dy_expect_shop_id": SHOP}}
        if jst:                                                  # (聚水潭: only when a test asks for it)
            settings["platforms"].update(jst=str(self.clis["jst"]), jst_expect_uid=JST_SUB)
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

    def run(self, *args, runner=None, config=None, teller_for=None, sections=None, now=NOW):
        if config is None:
            config = self.config(**({"sections": sections} if sections is not None else {}))
        out, err = Capture(), Capture()
        code = weekly.main(["run", "--config", str(config), *args], now=now, runner=runner or FakeCli(),
                           teller_for=teller_for or self.teller_for, sleep=lambda s: None, out=out, err=err)
        return code, out.text, err.text

    def report(self, name="weekly-2026-W46.md") -> str:
        return (self.dest / name).read_text(encoding="utf-8")

    def say(self, chat, sender, content, at, msg_type=1, name="测试成员"):
        """One line in the bot's archive, stored the way the route stores it (``MessageStore.insert_message``)."""
        if self._archive is None:
            self._archive = MessageStore(initialize_db(str(self.archive_path)))
        self._said += 1
        assert self._archive.insert_message({"message_id": f"testmsg{self._said:05d}", "chat_id": chat,
                                             "sender_id": sender, "sender_name": name, "content": content,
                                             "msg_type": msg_type, "timestamp": int(ts(at))})

    def close_archive(self):
        if self._archive is not None:
            self._archive.conn.close()
            self._archive = None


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
    w.close_archive()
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
    """Stands in for ``platforms.run_cli``: ``answers[platform]`` is (exit code, JSON or text, stderr), or a list of
    them, one a call (the last again after that); a callable answer raises or gives one."""

    def __init__(self, dy=None, xhs=None, jst=None):
        self.answers = {"dy": dy if dy is not None else (0, dy_answer([]), ""),
                        "xhs": xhs if xhs is not None else (0, xhs_answer([]), ""),
                        "jst": jst if jst is not None else (0, jst_mine(), "")}
        self.calls = []

    def __call__(self, argv, cwd, *, timeout, env=None, **kw):
        platform = {plat.CLI_FILES["dy"]: "dy", plat.CLI_FILES["jst"]: "jst"}.get(argv[1], "xhs")
        n = sum(1 for c in self.calls if c["platform"] == platform)
        self.calls.append({"platform": platform, "argv": list(argv), "cwd": str(cwd), "timeout": timeout, "env": env})
        answer = self.answers[platform]
        answer = answer[min(n, len(answer) - 1)] if isinstance(answer, list) else answer
        if callable(answer):
            answer = answer()
        code, body, stderr = answer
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
    packet(st, d, p, IN, kind="greeting", status=SENT, route="followup",                 # (到样跟进: no draft)
           meta={"source": "system", "followup": {"list": 1, "n": 1, "state": "not_confirmed"}})
    packet(st, d, p, IN, kind="greeting", status=SENT, route="followup", edited=True,
           meta={"source": "system", "followup": {"list": 1, "n": 2, "state": "quiet", "edited": True}})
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


# ── 寄样后跟进 (2026-11-24) ─────────────────────────────────────────────────

END = T1                                                    # the week's end: the days are counted to it


def day(k):
    """Noon, ``k`` days before the week's end (Beijing time): signed then, she is on day ``k`` at the end."""
    return END - timedelta(days=k) + timedelta(hours=12)


def bot_order(world, p, d, no, *, signed=None, sent=None, platform="dy", account=None, uid=None, **fields):
    """One verified sample order the bot made (its packet, its ``sample_orders`` row as the 聚水潭 sync keeps it)."""
    st = world.store
    made = min(t for t in (sent, signed) if t) - timedelta(days=2)
    action = {"action": "jst.sample_order", "shop": platform, "creator_platform": platform}
    action.update({k: v for k, v in (("creator_account", account), ("creator_uid", uid)) if v})
    k = packet(st, d, p, made, kind="other", tool="jst.sample_order",
               platform=verified(action, {"sample_order_no": no}, made))
    st.add_sample_order(no, packet_id=k, deal_id=d, party_id=p, made_at=ts(made), now=ts(made))
    if sent:
        fields.update(status=fields.get("status", "SENT"), sent_at=ts(sent))
    if signed:
        fields.update(status="SIGNED", signed_at=ts(signed), done="signed")
    if fields:
        st.update_sample_order(no, ts(made), **fields)
    return k


def holder(world, n, name, *, account=None, **order):
    """Creator ``n`` (deal #n when made in order) with one bot sample order ``YP5<n, 5 digits>`` (聚水潭's order numbers
    have 6 characters or more after YP); her 抖音号 ``fu_dy_<n>`` unless given."""
    p, d = party(world.store, n, BEFORE - timedelta(days=120), name=name)
    bot_order(world, p, d, f"YP5{n:05d}", account=account if account is not None else f"fu_dy_{n:02d}", **order)
    return p, d


def return_order(world, p, d, at, status="退回中"):
    packet(world.store, d, p, at, kind="other", tool="jst.return_order", text="收到", platform=verified(
        {"action": "jst.return_order", "creator_platform_id": f"fu_dy_{p:02d}"},
        {"return_order_no": f"TY8{p:04d}", "return_status": status}, at))


def weeks_before(n, first=T0.date()):
    """The 近7天 windows of the ``n`` weekly runs before this one (each Monday's: the week before it)."""
    return [(first - timedelta(days=7 * i), first - timedelta(days=7 * i - 6)) for i in range(n, 0, -1)]


def write_state(world, read=None, sold=None, raw=None):
    world.dest.mkdir(parents=True, exist_ok=True)
    path = world.dest / weekly.FOLLOWUP_STATE
    if raw is not None:
        path.write_bytes(raw if isinstance(raw, bytes) else json.dumps(raw).encode("utf-8"))
        return path

    def pairs(ws):
        return [[a.isoformat(), b.isoformat()] for a, b in ws]
    path.write_text(json.dumps({"kind": weekly.FOLLOWUP_KIND, "version": weekly.FOLLOWUP_VERSION,
                                "read": {p: pairs(ws) for p, ws in (read or {}).items()},
                                "sold": {k: pairs(ws) for k, ws in (sold or {}).items()}}), encoding="utf-8")
    return path


def read_state(world):
    return json.loads((world.dest / weekly.FOLLOWUP_STATE).read_text(encoding="utf-8"))


def key(account, kind="dy"):
    return weekly.followup_key(kind, account)


def week_cli(monday, dy_rows=(), xhs_rows=(), dy_complete=True):
    """The two CLIs as a weekly run on ``monday`` reads them: 近7天 = the seven days before it."""
    end = (monday.astimezone(BJT) - timedelta(days=1)).date()
    begin = end - timedelta(days=6)
    dy = dy_answer(list(dy_rows), complete=dy_complete)
    dy["window"].update(begin=begin.isoformat(), end=end.isoformat(), latestDate=end.isoformat())
    xa = xhs_answer(list(xhs_rows))
    xa["date"]["window"] = {"start": begin.isoformat(), "end": end.isoformat()}
    return FakeCli(dy=(0, dy, ""), xhs=(0, xa, ""))


def followup(world, now=NOW, runner=None, **over):
    sections, ctx = build(world, now=now, runner=runner, sections=["followup"], **over)
    s = section(sections, "followup")
    assert s.ok, s.why
    return s, ctx


def states(s):
    return [(r["deal"], r["state"]) for r in s.data["rows"]]


def table_row(s, deal):
    return next(line for line in s.md if line.startswith("| ") and f"| #{deal} |" in line)


def test_followup_each_state_in_the_tables_order(world):
    """Every state the boss's rule gives (``FOLLOWUP_STATES``): sold since (this week's window, an older one kept in
    the state file; one before her latest samples does not count), before the warning day, on it, past the return day,
    a 退样单 after her samples (one before a newer batch does not count), no id to match her sales by, a platform read
    for one week only; the estimate from the shipped day; two orders of one creator.  Sorted by state, then days."""
    st = world.store
    holder(world, 1, "测试已出单", signed=day(40))
    holder(world, 2, "测试正常", signed=day(10))
    holder(world, 3, "测试该问", signed=day(35))
    holder(world, 4, "测试该退", signed=day(50))
    p5, d5 = holder(world, 5, "测试已退", signed=day(50))
    return_order(world, p5, d5, day(5))
    holder(world, 6, "测试没号码", signed=day(50), account="")
    holder(world, 7, "测试估的", sent=day(52))
    p8, d8 = holder(world, 8, "测试两张", signed=day(60))
    bot_order(world, p8, d8, "YP58002", signed=day(20), account="fu_dy_08")
    holder(world, 9, "测试早出单", signed=day(48))
    holder(world, 10, "测试零单", signed=day(46))
    holder(world, 11, "测试小红书", signed=day(47), platform="xhs", account="66001100")
    p12, d12 = holder(world, 12, "测试又寄", signed=day(80))
    return_order(world, p12, d12, day(70))                             # (the first batch came back)
    bot_order(world, p12, d12, "YP51202", signed=day(15), account="fu_dy_12")
    write_state(world, read={"dy": weeks_before(10)},
                sold={key("fu_dy_08"): [(date(2026, 9, 21), date(2026, 9, 27))],     # (before her second batch)
                      key("fu_dy_09"): [(date(2026, 10, 5), date(2026, 10, 11))]})
    cli = FakeCli(dy=(0, dy_answer([dy_row(0, "测试已出单", "fu_dy_01", 30000, 2, 0),
                                    dy_row(1, "测试零单", "FU_DY_10", 0, 0, 0),           # (listed, nothing sold)
                                    dy_row(2, "测试老板那边的", "boss_side_01", 90000, 5, 0)]), ""))
    s, ctx = followup(world, runner=cli)
    assert states(s) == [(4, "该退样"), (7, "该退样"), (10, "该退样"), (3, "该问一句"), (6, "不知道"), (11, "不知道"),
                         (8, "正常"), (12, "正常"), (2, "正常"), (9, "已出单"), (1, "已出单"), (5, "已退样")]
    assert s.data["counts"] == {"该退样": 3, "该问一句": 1, "不知道": 2, "正常": 3, "已出单": 2, "已退样": 1}
    assert s.data["held"] == 11
    md = "\n".join(s.md)
    assert s.md[0] == ("- 拿着我们样品的 **11** 位（另有已退样 1 位）：该退样 **3**、该问一句 **1**、不知道 2、正常 3、已出单 2"
                       "（签收后第 30 天该问一句、第 45 天该退样；天数算到 11-16 00:00）")
    assert "| 状态 | 达人 | 合作单 | 平台 | 寄样单 | 签收 | 签收后 | 退样日 | 出单 | 说明 |" in md
    assert table_row(s, 4) == "| 该退样 | 测试该退 | #4 | 抖音 | 1 | 09-27 | 50 天 | 11-11 | 没有 |  |"
    assert table_row(s, 7) == ("| 该退样 | 测试估的 | #7 | 抖音 | 1 | 09-28（估） | 49 天 | 11-12 | 没有 | "
                               "签收日是估的：09-25 寄出 + 3 天 |")
    assert table_row(s, 3) == "| 该问一句 | 测试该问 | #3 | 抖音 | 1 | 10-12 | 35 天 | 11-26 | 没有 |  |"
    assert table_row(s, 6) == ("| 不知道 | 测试没号码 | #6 | 抖音 | 1 | 09-27 | 50 天 | 11-11 | 没看到 | "
                               "过了退样日，但没有她的抖音号 / UID：对不上抖音的销量：不能说她没出单 |")
    assert table_row(s, 11) == ("| 不知道 | 测试小红书 | #11 | 小红书 | 1 | 09-30 | 47 天 | 11-14 | 没看到 | 过了退样日，但"
                                "周报从 11-09 起才记小红书的销量，09-30～11-08 的不知道：不能说她没出单 |")
    assert table_row(s, 8) == "| 正常 | 测试两张 | #8 | 抖音 | 2 | 10-27 | 20 天 | 12-11 | 没有 |  |"
    assert table_row(s, 12) == "| 正常 | 测试又寄 | #12 | 抖音 | 2 | 11-01 | 15 天 | 12-16 | 没有 |  |"
    assert table_row(s, 9) == "| 已出单 | 测试早出单 | #9 | 抖音 | 1 | 09-29 | 48 天 | 11-13 | 有（10-05～10-11） |  |"
    assert table_row(s, 1) == "| 已出单 | 测试已出单 | #1 | 抖音 | 1 | 10-07 | 40 天 | 11-21 | 有（11-09～11-15） |  |"
    assert table_row(s, 5) == "| 已退样 | 测试已退 | #5 | 抖音 | 1 | 09-27 | 50 天 | 11-11 | 没有 | 退样单 11-11（退回中） |"
    assert "老板那边的" not in md
    assert len([x for x in s.md if x.startswith("| ")]) == 1 + 12              # (the head and one row each)
    assert s.lines == [["寄样跟进：持样 11 位；该退样 3 位（测试该退、测试估的、测试零单）；该问一句 1 位（测试该问）",
                        "寄样跟进：持样 11 位；该退样 3 位（测试该退、测试估的、测试零单）；该问一句 1 位",
                        "寄样跟进：持样 11 位；该退样 3 位；该问一句 1 位"]]
    assert "followup-state.json" in s.source and "jst.return_order" in s.source


def test_followup_hand_made_orders_waybills_typed_in_and_what_is_not_held(world):
    """Hand-made orders (``hand_samples``: no signed time, so shipped + 3 days, or the time 签收后问一句 noted), one the
    bot forgot after 30 days (only the waybill in her deal is left: marked 已签收 there), a bot order sent without a
    waybill and one typed in later (one order), a waybill typed in for nobody known, a 快手 order (no sales read);
    not held: a deleted order, a hand-made one tied to nobody, one not shipped yet."""
    st = world.store
    write_state(world, read={"dy": weeks_before(10)})
    p1, d1 = party(st, 1, BEFORE - timedelta(days=120), name="测试手动")
    st.add_hand_sample("YP71021", platform="DY", account="hand_fu_21", nickname="测试", applied_at=ts(day(42)),
                       status="SENT", state="waiting", now=ts(day(42)))
    st.update_hand_sample("YP71021", ts(day(40)), state="filled", sent_at=ts(day(40)), party_id=p1, deal_id=d1,
                          carrier="顺丰", waybill="SF100021")
    st.add_shipment(d1, "顺丰", "SF100021", ts(day(40)))                # (the sync filled it in: the same order)
    p2, d2 = party(st, 2, BEFORE - timedelta(days=120), name="测试忘了的单")
    st.add_creator_link(p2, "link_fu_22", source="paste", now=ts(day(90)))
    shipment = st.add_shipment(d2, "顺丰", "SF100022", ts(day(50)))      # (its hand_samples row is gone after 30 days)
    st.set_shipment_status(shipment["id"], "delivered", ts(day(47)))
    p3, d3 = party(st, 3, BEFORE - timedelta(days=120), name="测试问过一句")
    st.add_hand_sample("YP71023", platform="DY", account="hand_fu_23", nickname="测试", applied_at=ts(day(51)),
                       status="SIGNED", state="waiting", now=ts(day(51)))
    st.update_hand_sample("YP71023", ts(day(49)), state="filled", sent_at=ts(day(49)), party_id=p3, deal_id=d3,
                          waybill="SF100023")
    st.add_signed_hello("YP71023", deal_id=d3, party_id=p3, signed_at=ts(day(46)), hand=True, state="skipped",
                        now=ts(day(46)))
    p4, d4 = party(st, 4, BEFORE - timedelta(days=120), name="测试补填运单")
    bot_order(world, p4, d4, "YP52400", sent=day(45), account="fu_dy_24")      # (sent, no waybill from 聚水潭)
    typed = st.add_shipment(d4, "圆通", "YT2400000024", ts(day(44)))
    st.set_shipment_status(typed["id"], "delivered", ts(day(41)))
    p5, d5 = party(st, 5, BEFORE - timedelta(days=120), name="测试只有运单")
    st.add_shipment(d5, "中通", "ZT2500000025", ts(day(60)))
    p6, d6 = party(st, 6, BEFORE - timedelta(days=120), name="测试快手")
    st.add_hand_sample("YP71026", platform="KS", account="ks_fu_26", nickname="测试", applied_at=ts(day(62)),
                       status="SENT", state="waiting", now=ts(day(62)))
    st.update_hand_sample("YP71026", ts(day(60)), state="listed", sent_at=ts(day(60)), party_id=p6, deal_id=d6,
                          waybill="SF100026")
    p7, d7 = party(st, 7, BEFORE - timedelta(days=120), name="测试删了的单")
    bot_order(world, p7, d7, "YP52700", sent=day(50), account="fu_dy_27", status="DELETED", done="deleted")
    st.add_hand_sample("YP71028", platform="DY", account="hand_nobody", nickname="测试", applied_at=ts(day(50)),
                       status="SENT", state="listed", now=ts(day(50)))
    st.update_hand_sample("YP71028", ts(day(48)), sent_at=ts(day(48)))           # (tied to nobody)
    p9, d9 = party(st, 9, BEFORE - timedelta(days=120), name="测试还没寄")
    bot_order(world, p9, d9, "YP52900", sent=END + timedelta(hours=3), account="fu_dy_29")   # (after the end)
    s, _ = followup(world)
    assert states(s) == [(2, "该退样"), (3, "该退样"), (4, "该问一句"), (1, "该问一句"), (5, "不知道"), (6, "不知道")]
    assert table_row(s, 1) == ("| 该问一句 | 测试手动 | #1 | 抖音 | 1 | 10-10（估） | 37 天 | 11-24 | 没有 | "
                                "签收日是估的：10-07 寄出 + 3 天 |")
    assert table_row(s, 2) == "| 该退样 | 测试忘了的单 | #2 | 抖音 | 1 | 09-30 | 47 天 | 11-14 | 没有 |  |"
    assert table_row(s, 3) == "| 该退样 | 测试问过一句 | #3 | 抖音 | 1 | 10-01 | 46 天 | 11-15 | 没有 |  |"
    assert table_row(s, 4) == "| 该问一句 | 测试补填运单 | #4 | 抖音 | 1 | 10-06 | 41 天 | 11-20 | 没有 |  |"
    assert table_row(s, 5) == ("| 不知道 | 测试只有运单 | #5 | ? | 1 | 09-20（估） | 57 天 | 11-04 | 没看到 | "
                                "签收日是估的：09-17 寄出 + 3 天；过了退样日，但不知道样品是哪个平台的（合作单上只有运单号），"
                                "也没有她的抖音号 / 小红书号：对不上销量：不能说她没出单 |")
    assert table_row(s, 6) == ("| 不知道 | 测试快手 | #6 | 快手 | 1 | 09-20（估） | 57 天 | 11-04 | 没看到 | "
                                "签收日是估的：09-17 寄出 + 3 天；过了退样日，但快手的销量周报读不到：不能说她没出单 |")


def test_followup_gap_rule_first_runs_and_a_missed_week(world):
    """The windows read have to cover every day since she signed before the report says she sold nothing: the first
    runs (the report watches from its first window on) and a week whose run never happened leave gaps; the row says
    since which day the report watches / which days were not read; before the return day she is 正常 / 该问一句 with
    that note, past it 不知道 (never 该退样).  The state file keeps the windows from run to run."""
    st = world.store
    a_p, a_d = party(st, 1, BEFORE - timedelta(days=120), name="测试早签")
    bot_order(world, a_p, a_d, "YP53100", signed=datetime(2026, 9, 15, 12, tzinfo=BJT), account="fu_dy_31")
    c_p, c_d = party(st, 2, BEFORE - timedelta(days=120), name="测试缺一周")
    bot_order(world, c_p, c_d, "YP53200", signed=datetime(2026, 9, 22, 12, tzinfo=BJT), account="fu_dy_32")
    e_p, e_d = party(st, 3, BEFORE - timedelta(days=120), name="测试缺的那周签")
    bot_order(world, e_p, e_d, "YP53300", signed=datetime(2026, 10, 14, 12, tzinfo=BJT), account="fu_dy_33")
    d_p, d_d = party(st, 4, BEFORE - timedelta(days=120), name="测试后签")
    bot_order(world, d_p, d_d, "YP53400", signed=datetime(2026, 10, 20, 12, tzinfo=BJT), account="fu_dy_34")
    first = datetime(2026, 9, 28, 9, 30, tzinfo=BJT)
    s, _ = followup(world, now=first, runner=week_cli(first))
    assert states(s) == [(1, "正常"), (2, "正常")]                     # (the other two got nothing yet)
    assert [r["why"] for r in s.data["rows"]] == [["周报从 09-21 起才记抖音的销量，09-15～09-20 的不知道"], []]
    for week in (0, 1, 2, 4, 5, 6, 7):                                   # (the run of 10-19 never happened)
        monday = first + timedelta(days=7 * week)
        code, _, _ = world.run("--no-tell", runner=week_cli(monday), sections=["followup"], now=monday)
        assert code == 0
        if week == 2:
            s, _ = followup(world, now=monday + timedelta(minutes=1), runner=week_cli(monday))
            row = next(r for r in s.data["rows"] if r["deal"] == 2)
            assert (row["state"], row["why"]) == ("正常", [])                   # (09-22: covered so far)
    assert [w for w in read_state(world)["read"]["dy"]] == [
        [(first.date() + timedelta(days=7 * w - 7)).isoformat(), (first.date() + timedelta(days=7 * w - 1)).isoformat()]
        for w in (0, 1, 2, 4, 5, 6, 7)]
    s, _ = followup(world, runner=week_cli(NOW))
    assert states(s) == [(3, "该问一句"), (1, "不知道"), (2, "不知道"), (4, "正常")]
    rows = {r["deal"]: r for r in s.data["rows"]}
    assert rows[1]["why"] == ["过了退样日，但周报从 09-21 起才记抖音的销量，09-15～09-20 的不知道；10-12～10-18 的抖音销量没读到"
                               "：不能说她没出单"]
    assert rows[2]["why"] == ["过了退样日，但10-12～10-18 的抖音销量没读到：不能说她没出单"]
    assert rows[3]["why"] == ["10-14～10-18 的抖音销量没读到"] and rows[4]["why"] == []
    assert s.lines == [["寄样跟进：持样 4 位；该问一句 1 位（测试缺的那周签）", "寄样跟进：持样 4 位；该问一句 1 位",
                        "寄样跟进：持样 4 位；该问一句 1 位"]]
    # the next week's dy list not read whole: what was read counts as sold, the rest of those days is not known
    later = NOW + timedelta(days=7)
    s, _ = followup(world, now=later, runner=week_cli(later, dy_rows=[dy_row(0, "测试后签", "fu_dy_34", 100, 1, 0)],
                                                       dy_complete=False))
    assert dict(states(s))[4] == "已出单"
    assert "- 抖音 11-16～11-22 的列表没读全：读到的出单记下了，没读到的人这几天算不知道" in s.md
    assert table_row(s, 3).endswith("| 没看到 | 10-14～10-18、11-16～11-21 的抖音销量没读到 |")
    # a platform that stops this week: said so; nothing it gave is kept
    s, _ = followup(world, runner=FakeCli(dy=(77, "", "[NOT_LOGGED_IN] x")))
    assert "- 这次抖音的销量没读到（平台没登录或登录失效（退出码 77））：出单只看以前记下的" in s.md


def test_followup_thresholds_come_from_the_config_and_are_checked(world):
    write_state(world, read={"dy": weeks_before(4)})
    holder(world, 1, "测试五天", signed=day(5))
    holder(world, 2, "测试十二天", signed=day(12))
    holder(world, 3, "测试二十五天", signed=day(25))
    s, _ = followup(world, followup_warn_days=10, followup_return_days=20)
    assert states(s) == [(3, "该退样"), (2, "该问一句"), (1, "正常")]
    assert "（签收后第 10 天该问一句、第 20 天该退样；" in s.md[0] and table_row(s, 3).endswith("| 11-11 | 没有 |  |")
    s, _ = followup(world)                                              # (the defaults: 30 and 45)
    assert [st for _, st in states(s)] == ["正常"] * 3
    cfg = weekly.load_config(str(world.config()))
    assert (cfg["followup_warn_days"], cfg["followup_return_days"]) == (30, 45)
    example = weekly.load_config(str(ROOT / "tools" / "report" / "config.example.json"))
    assert (example["followup_warn_days"], example["followup_return_days"]) == (30, 45)
    assert "followup" in example["sections"]
    for over, said in (({"followup_warn_days": 0}, "followup_warn_days 要是 1 到 89 的整数"),
                       ({"followup_warn_days": 90}, "followup_warn_days 要是 1 到 89 的整数"),
                       ({"followup_warn_days": "30"}, "followup_warn_days 要是 1 到 89 的整数"),
                       ({"followup_warn_days": True}, "followup_warn_days 要是 1 到 89 的整数"),
                       ({"followup_warn_days": 30.5}, "followup_warn_days 要是 1 到 89 的整数"),
                       ({"followup_return_days": 91}, "followup_return_days 要是 2 到 90 的整数"),
                       ({"followup_return_days": None}, "followup_return_days 要是 2 到 90 的整数"),
                       ({"followup_warn_days": 45, "followup_return_days": 45},
                        "followup_warn_days（该问一句）要比 followup_return_days（该退样）小"),
                       ({"followup_warn_days": 20}, None),
                       ({"followup_warn_days": 40, "followup_return_days": 30},
                        "followup_warn_days（该问一句）要比 followup_return_days（该退样）小")):
        if said is None:
            assert weekly.load_config(str(world.config(**over)))["followup_warn_days"] == 20
            continue
        code, out, err = world.run(config=world.config(**over))
        assert code == weekly.EXIT_USAGE and err.strip() == f"周报的配置不对：{said}", over
    assert world.told == [] and not list(world.dest.glob("weekly-*.md"))


def test_followup_state_file_written_pruned_and_never_a_name_or_an_id(world):
    """Written after every run that read prm.db (0600, next to the report): the windows read whole per platform, and
    per creator key (the kind and a hash of the id the report matches her by) the windows she had orders in.  Pruned:
    windows that ended over FOLLOWUP_KEEP_DAYS ago, keys of creators who hold no samples (never had, returned), keys
    not of its shape.  No name, phone, wxid, 抖音号 / 小红书号 / UID in it."""
    st = world.store
    holder(world, 1, "小美13812345678", signed=day(20), account="fu_dy_secret01", uid="5000000000999")
    p2, d2 = holder(world, 2, "测试退了", signed=day(50), account="fu_dy_secret02")
    return_order(world, p2, d2, day(3))
    old = (date(2026, 6, 1), date(2026, 6, 7))                          # (ended over 120 days before 11-16)
    write_state(world, read={"dy": [old, *weeks_before(2)], "xhs": [old]},
                sold={key("fu_dy_secret01"): [old, (date(2026, 11, 2), date(2026, 11, 8))],
                      key("fu_dy_secret02"): [(date(2026, 11, 2), date(2026, 11, 8))],    # (returned: dropped)
                      key("someone_gone"): [(date(2026, 11, 2), date(2026, 11, 8))],      # (holds nothing: dropped)
                      "dy:fu_dy_secret01": [(date(2026, 11, 2), date(2026, 11, 8))]})     # (not its shape: dropped)
    rows = [dy_row(0, "小美13812345678", "FU_DY_SECRET01", 30000, 2, 0)]
    rows[0]["authorId"] = "5000000000999"
    code, _, _ = world.run("--no-tell", runner=FakeCli(dy=(0, dy_answer(rows), ""), xhs=(0, xhs_answer(XHS_ROWS), "")))
    assert code == 0
    path = world.dest / weekly.FOLLOWUP_STATE
    assert stat.S_IMODE(path.stat().st_mode) == 0o600 and not path.with_name(path.name + ".part").exists()
    state = json.loads(path.read_text(encoding="utf-8"))
    window = ["2026-11-09", "2026-11-15"]
    assert state == {"kind": "webot-weekly-followup", "version": 1,
                     "read": {"dy": [["2026-10-26", "2026-11-01"], ["2026-11-02", "2026-11-08"], window],
                              "xhs": [window]},
                     "sold": {key("fu_dy_secret01"): [["2026-11-02", "2026-11-08"], window],
                              key("5000000000999", "dy_uid"): [window]}}
    text = path.read_text(encoding="utf-8")
    for secret in ("小美", "13812345678", "fu_dy_secret", "FU_DY_SECRET", "5000000000999", "wxid_test", "测试",
                   *(r["redId"] for r in XHS_ROWS), *(r["userId"] for r in XHS_ROWS)):
        assert secret not in text, secret
    assert all(re.fullmatch(r"(dy|dy_uid|xhs|xhs_uid):[0-9a-f]{24}", k) for k in state["sold"])
    report = world.report()
    assert "小美〈手机〉" in report and "fu_dy_secret01" not in report.lower()
    # the report could not read prm.db: the state file is left as it was (who holds samples is not known)
    before = path.read_bytes()
    code, _, _ = world.run("--no-tell", config=world.config(bot_dir=str(world.root / "elsewhere")))
    assert code == 0 and path.read_bytes() == before
    assert "寄样后跟进没读到：bot_dir 的 data 里没有 prm.db" in world.report()


def test_followup_state_file_unreadable_or_of_another_shape_is_empty_and_written_anew(world):
    holder(world, 1, "测试达人甲", signed=day(20))
    for raw, why in ((b"\xff\xfe not json", "不是 JSON"), ([], "不是周报写的样子"),
                     ({"kind": "something-else", "version": 1, "read": {}, "sold": {}}, "不是周报写的样子"),
                     ({"kind": weekly.FOLLOWUP_KIND, "version": 2, "read": {}, "sold": {}}, "不是周报写的样子"),
                     ({"kind": weekly.FOLLOWUP_KIND, "version": 1, "read": [], "sold": {}}, "不是周报写的样子")):
        write_state(world, raw=raw)
        code, _, err = world.run("--no-tell")
        assert code == 0 and err == "", raw
        assert f"- 以前的跟进记录（followup-state.json）{why}：当作没有，这次重新记" in world.report(), raw
        assert read_state(world)["read"] == {"dy": [["2026-11-09", "2026-11-15"]], "xhs": [["2026-11-09", "2026-11-15"]]}
    # windows not of its shape inside a good file: left out, the rest used
    write_state(world, raw={"kind": weekly.FOLLOWUP_KIND, "version": 1, "sold": {},
                            "read": {"dy": [["2026-11-02", "2026-11-08"], ["2026-11-08", "2026-11-02"], ["x", "y"],
                                            ["2026-01-01", "2026-11-08"], "2026-11-02", ["2026-11-02"]],
                                     "ks": [["2026-11-02", "2026-11-08"]]}})
    world.run("--no-tell")
    assert read_state(world)["read"]["dy"] == [["2026-11-02", "2026-11-08"], ["2026-11-09", "2026-11-15"]]
    assert "以前的跟进记录" not in world.report()
    # a folder where the file should be: the report still goes out, the state is said not written
    (world.dest / weekly.FOLLOWUP_STATE).unlink()
    (world.dest / weekly.FOLLOWUP_STATE).mkdir()
    code, out, err = world.run()
    assert code == 0 and "寄样跟进的记录没写成" in err and "已发到管理员微信" in out
    assert "- 以前的跟进记录（followup-state.json）读不了" in world.report()


def test_followup_flag_prints_only_the_section_counted_to_now_and_writes_nothing(world):
    holder(world, 1, "测试该问", signed=day(40))
    holder(world, 2, "测试正常", signed=day(3))
    path = write_state(world, read={"dy": weeks_before(8, first=END.date())})    # (Monday's run read 11-09～11-15)
    before = path.read_bytes()
    thursday = NOW + timedelta(days=3)                                  # (on demand: the days to now, 11-19)
    cli = week_cli(thursday)
    code, out, err = world.run("--followup", runner=cli, now=thursday)
    assert code == 0 and err == ""
    assert out.startswith("## 寄样后跟进（截至 2026-11-19 09:30，北京时间）\n")
    assert "| 该问一句 | 测试该问 | #1 | 抖音 | 1 | 10-07 | 43 天 | 11-21 | 没有 |  |" in out
    assert "## 1. 邀约卡" not in out and "周报" not in out.split("\n")[0]
    assert out.rstrip().endswith("只看了一眼：跟进记录没改，没告诉管理员。")
    assert path.read_bytes() == before and world.told == [] and not list(world.dest.glob("weekly-*.md"))
    assert [c["platform"] for c in cli.calls] == ["dy", "xhs"] and all("--execute" not in c["argv"] for c in cli.calls)
    # --week counts to that week's end; nothing written either
    code, out, _ = world.run("--followup", "--week", "2026-W46", runner=week_cli(NOW))
    assert code == 0 and "（截至 2026-11-16 00:00，北京时间）" in out and "| 40 天 |" in out
    assert path.read_bytes() == before
    # no state file at all: none is made
    path.unlink()
    world.run("--followup")
    assert not path.exists()
    # prm.db not read: it says so, still 0
    code, out, _ = world.run("--followup", config=world.config(bot_dir=str(world.root / "elsewhere")))
    assert code == 0 and "寄样后跟进没读到：bot_dir 的 data 里没有 prm.db" in out


def test_followup_message_line_only_when_due_masked_and_cut_before_the_funnel(world):
    write_state(world, read={"dy": weeks_before(10)})
    holder(world, 1, "测试正常", signed=day(3))
    world.run()
    assert "寄样跟进" not in world.told[-1]                               # (nothing to do: no line)
    names = ["小美13812345678", "抖音-fu_dy_03", "微信: abc_xy12345 找我", "新好友 wxid_ab12cd", "测试第五位"]
    for n, name in enumerate(names, 2):                                 # (the 2nd one's 抖音号 is fu_dy_03)
        holder(world, n, name, signed=day(52 - n))
    holder(world, 9, "测试该问", signed=day(35))
    world.run()
    msg = world.told[-1]
    line = next(x for x in msg.split("\n") if x.startswith("寄样跟进："))
    assert line == "寄样跟进：持样 7 位；该退样 5 位（小美〈手机〉、抖音-…y_03、微信〈已隐去〉 找我等 5 位）；该问一句 1 位（测试该问）"
    report = world.report()
    for secret in ("13812345678", "fu_dy_03", "abc_xy12345", "wxid_ab12cd"):
        assert secret not in msg and secret not in report, secret
    assert "| 新好友 〈微信id〉 |" in report and "| 抖音-…y_03 |" in report
    assert msg.split("\n")[1].startswith("漏斗：") and msg.index("寄样：") < msg.index("寄样跟进：") < msg.index("草稿：")
    # however long everything is: at most 600 characters, the funnel line kept, the follow-up line cut first
    invite_world(world)
    long = "测试一个特别特别特别长的达人名字" * 3
    for n in range(10, 40):
        holder(world, n, long + str(n), signed=day(46))
    rows = [dy_row(i, long + str(i), f"dy_long_{i:03d}", 900000 - i, 5, 5) for i in range(40)]
    xrows = [xhs_row(i, long + str(i), f"7700{i:04d}", 9000 - i, 5, 0) for i in range(40)]
    world.run(runner=FakeCli(dy=(0, dy_answer(rows), ""), xhs=(0, xhs_answer(xrows), "")))
    msg = world.told[-1]
    assert len(msg) <= weekly.MESSAGE_MAX and msg.split("\n")[1].startswith("漏斗：发卡 2 → 回复 2")
    follow = [x for x in msg.split("\n") if x.startswith("寄样跟进：")]
    head = "寄样跟进：持样 37 位；该退样 35 位"
    whole = (f"{head}（小美〈手机〉、抖音-…y_03、微信〈已隐去〉 找我等 35 位）；该问一句 1 位（测试该问）",
             f"{head}（小美〈手机〉、抖音-…y_03、微信〈已隐去〉 找我等 35 位）；该问一句 1 位", f"{head}；该问一句 1 位")
    assert follow == [] or follow[0] in whole                           # (one of its forms, never cut inside)
    # a message whose other lines cannot shrink: the follow-up line goes, the funnel stays, then the end is cut
    period = weekly.period_of(NOW)
    samples = weekly.Section("samples")
    samples.data = {"orders": 3, "orders_split": ""}
    big = weekly.Section("drafts")
    big.line("草稿：" + "很长" * 270)
    due = weekly.Section("followup")
    due.line("寄样跟进：持样 9 位；该退样 2 位（测试甲、测试乙）", "寄样跟进：持样 9 位；该退样 2 位")
    text = weekly.message([samples, due, big], period, "weekly-2026-W46.md")
    assert len(text) <= weekly.MESSAGE_MAX and "寄样跟进" not in text and text.split("\n")[1] == "漏斗：寄样单 3"
    big.lines = [["草稿：" + "很长" * 240]]
    text = weekly.message([samples, due, big], period, "weekly-2026-W46.md")
    assert "寄样跟进：持样 9 位；该退样 2 位" in text and len(text) <= weekly.MESSAGE_MAX
    # a follow-up that could not read prm.db: no line in the message (the file says so)
    gone = weekly.Section("followup").unread("bot_dir 的 data 里没有 prm.db")
    assert "寄样后跟进" not in weekly.message([samples, gone], period, "weekly-2026-W46.md")


def test_followup_leaves_every_other_section_as_it_was_and_the_platforms_run_once(world):
    """Added after 寄样 (section 5), it changes no other section's words: the other sections' lines, file text and
    numbers are the same with and without it, the file only gains its block (the later sections' numbers move up by
    one), and the message only its line when something is due.  The sales section's 近 7 天 run once a report either
    way; the follow-up's 近 30 天 (followup_window_days 30, the default) read each platform once more, before them, and
    with followup_window_days 7 the follow-up runs no command of its own, as before."""
    invite_world(world)
    ours_world(world)
    holder(world, 9, "测试正常", signed=day(5))
    without = [s for s in weekly.SECTIONS if s != "followup"]

    def make(names, **over):
        cli = FakeCli(dy=(0, dy_answer(DY_ROWS), ""), xhs=(0, xhs_answer(XHS_ROWS), ""))
        sections, ctx = build(world, runner=cli, sections=names, **over)
        return sections, ctx, cli
    with_f, ctx_w, cli_w = make(list(weekly.SECTIONS))
    plain, ctx_p, cli_p = make(without)
    assert [c["argv"][2:] for c in cli_w.calls] == [
        ["compass", "talent-list", "--max-pages=30", f"--expect-shop-id={SHOP}", "--window=last30"], weekly.XHS_ARGS_30,
        ["compass", "talent-list", "--max-pages=30", f"--expect-shop-id={SHOP}"], weekly.XHS_ARGS]
    assert [c["argv"][2:] for c in cli_p.calls] == [c["argv"][2:] for c in cli_w.calls[2:]]
    _, _, cli_7 = make(list(weekly.SECTIONS), followup_window_days=7)
    assert [c["argv"] for c in cli_7.calls] == [c["argv"] for c in cli_p.calls]
    others = [s for s in with_f if s.name != "followup"]
    for a, b in zip(others, plain):
        assert (a.name, a.ok, a.lines, a.md, a.source, a.data) == (b.name, b.ok, b.lines, b.md, b.source, b.data)
    period = weekly.period_of(NOW)
    text_w = weekly.markdown(with_f, period, NOW, ctx_w.ids)
    text_p = weekly.markdown(plain, period, NOW, ctx_p.ids)
    head, rest = text_w.split("## 5. 寄样后跟进\n", 1)
    block, tail_text = rest.split("## 6. 销量\n", 1)
    assert "- 拿着我们样品的 **1** 位：正常 1" in block
    assert head + "## 5. 销量\n" + tail_text.replace("## 7. 草稿\n", "## 6. 草稿\n") == text_p
    assert weekly.message(with_f, period, "x.md", ctx_w.ids) == weekly.message(plain, period, "x.md", ctx_p.ids)
    # nobody holds samples: the section is its heading and one sentence
    empty = World(world.root / "empty")
    try:
        s = section(build(empty, sections=["followup"])[0], "followup")
        assert s.ok and s.md == ["- 现在没有达人拿着我们的样品（机器人建的寄样单、手动建的单、合作单上的运单号，都没有寄出去的）",
                                 "- 聚水潭的寄样单这次没读到（这台电脑没配聚水潭命令行（worker 的 config.json 的 "
                                 "platforms.jst））：下面只有机器人自己知道的"]
        assert s.source == "" and s.lines == []
        assert "## 1. 寄样后跟进\n\n- 现在没有达人拿着我们的样品" in weekly.markdown([s], period, NOW)
    finally:
        empty.store.close()


# ── 寄样后跟进 from 聚水潭 itself (2026-11-24, second round) ────────────────
# The first real table had 3 creators, 聚水潭 20 sample orders of the sub-account: most are made by hand for creators
# the bot does not know.  Rows below have the shape of `jst samples --mine` (tests/platform_fakes.py, projectSample:
# no receiver); every nickname, number, id and waybill is made up.

def jt(moment):
    """A time as 聚水潭 writes it (Beijing time text)."""
    return moment.astimezone(BJT).strftime("%Y-%m-%d %H:%M:%S") if moment is not None else None


def jst_row(order, nick, no, *, platform="DY", status="SIGNED", sent=None, signed=None, applied=None, bills=("SF1",),
            daren="D100", reject=None):
    applied = applied or (sent or signed) - timedelta(days=2)
    return {"orderNo": order, "status": status, "orderType": "SALES_APPLY", "platform": platform,
            "applyTime": jt(applied), "sendTime": jt(sent), "signTime": jt(signed),
            "daren": {"darenId": daren, "platform": platform, "platformNo": no, "nickName": nick},
            "shop": {"shopId": "30000001", "shopName": "测试抖店"},
            "items": [{"itemCode": "T100-RED-M", "styleCode": "T100", "name": "测试帽子", "sku": "红色/M", "count": 1,
                       "sent": 1, "signed": 1 if status == "SIGNED" else 0, "price": 1, "status": status}],
            "totalCount": 1,
            "erpOrders": [{"erpOrderNo": f"E{n}", "logisticsCompany": "顺丰", "logisticsNo": b, "sendTime": jt(sent)}
                          for n, b in enumerate(bills)],
            "rejectReason": reject}


def jst_world(world):
    """The 20-orders case in small: one registered creator (her bot order is in 聚水潭 too), unregistered ones on 抖音 and
    小红书, one who sold, an offline (SELF) one, one only partly sent; deleted, rejected and waiting orders."""
    world.write_worker(jst=True)
    write_state(world, read={"dy": weeks_before(10), "xhs": weeks_before(10)})
    holder(world, 1, "测试登记的微信名", sent=day(52), account="fu_dy_01")
    rows = [
        jst_row("YP500001", "测试聚水潭里的她", "FU_DY_01", sent=day(52), signed=day(48)),        # (the bot's order: one)
        jst_row("YP6000202", "测试没登记甲", "jst_dy_02", sent=day(50), signed=day(47), bills=("SF2000021", "SF2000022")),
        jst_row("YP6000201", "测试没登记甲", "jst_dy_02", sent=day(63), signed=day(60)),
        jst_row("YP6000300", "测试没登记乙", "77000003", platform="XHS", sent=day(38), signed=day(35)),
        jst_row("YP6000400", "测试没登记丙", "jst_dy_04", sent=day(43), signed=day(40)),
        jst_row("YP6000500", "测试工作室", "", platform="SELF", sent=day(53), signed=day(50), daren="D500"),
        jst_row("YP6000600", "测试先发了一包", "jst_dy_06", status="WAITING_SEND", sent=day(10), bills=("SF2000061", "")),
        jst_row("YP6000700", "测试删了的", "jst_dy_07", status="DELETED", sent=day(30)),
        jst_row("YP6000800", "测试驳回的", "jst_dy_08", status="WAITING_SEND", applied=day(20), bills=(),
                reject="测试原因"),
        jst_row("YP6000900", "测试还没发的", "jst_dy_09", status="WAITING_SEND", applied=day(5), bills=()),
    ]
    cli = FakeCli(jst=(0, jst_mine(*rows), ""), dy=(0, dy_answer([dy_row(0, "测试没登记丙", "JST_DY_04", 8800, 1, 0)]), ""))
    return rows, cli


def test_followup_lists_every_creator_jst_sent_samples_to_registered_or_not(world):
    """聚水潭's own sample orders of this sub-account are the first source: one row a creator (platform + number), her
    several orders one row (an order in two packages is one order), registered ones with their deal number and the others
    「未登记」, an offline (SELF) creator 不知道 with its reason; deleted, rejected and not-yet-sent orders left out; sales
    matched by her number whether she is registered or not; the summary says how many are not in the bot."""
    rows, cli = jst_world(world)
    s, ctx = followup(world, runner=cli)
    names = {r["name"]: r for r in s.data["rows"]}
    assert [(r["name"], r["state"]) for r in s.data["rows"]] == [
        ("测试聚水潭里的她", "该退样"), ("测试没登记甲", "该退样"), ("测试没登记乙", "该问一句"), ("测试工作室", "不知道"),
        ("测试先发了一包", "正常"), ("测试没登记丙", "已出单")]
    assert s.data["held"] == 6 and s.data["unregistered"] == 5
    assert s.md[0] == ("- 拿着我们样品的 **6** 位（其中 5 位没在机器人里登记）：该退样 **2**、该问一句 **1**、不知道 1、正常 1、"
                       "已出单 1（签收后第 30 天该问一句、第 45 天该退样；天数算到 11-16 00:00）")
    md = "\n".join(s.md)
    assert "| 该退样 | 测试聚水潭里的她 | #1 | 抖音 | 1 | 09-29 | 48 天 | 11-13 | 没有 |  |" in md   # (聚水潭's signTime)
    assert "| 该退样 | 测试没登记甲 | 未登记 | 抖音 | 2 | 09-30 | 47 天 | 11-14 | 没有 |  |" in md
    assert "| 该问一句 | 测试没登记乙 | 未登记 | 小红书 | 1 | 10-12 | 35 天 | 11-26 | 没有 |  |" in md
    assert "| 不知道 | 测试工作室 | 未登记 | 线下 | 1 | 09-27 | 50 天 | 11-11 | 没看到 | 线下单：没有平台号，出单读不到 |" in md
    assert ("| 正常 | 测试先发了一包 | 未登记 | 抖音 | 1 | 11-09（估） | 7 天 | 12-24 | 没有 | "
            "签收日是估的：11-06 寄出 + 3 天 |") in md
    assert "| 已出单 | 测试没登记丙 | 未登记 | 抖音 | 1 | 10-07 | 40 天 | 11-21 | 有（11-09～11-15） |  |" in md
    for gone in ("测试删了的", "测试驳回的", "测试还没发的", "测试登记的微信名"):
        assert gone not in md, gone
    assert s.lines[0][0] == "寄样跟进：持样 6 位；该退样 2 位（测试聚水潭里的她、测试没登记甲）；该问一句 1 位（测试没登记乙）"
    assert "jst samples --mine" in s.source and "未登记" in s.source
    # the command lines: 聚水潭 once (read only, the sub-account checked), each shop once, never --execute
    jst_calls = [c for c in cli.calls if c["platform"] == "jst"]
    assert [c["platform"] for c in cli.calls] == ["jst", "dy", "xhs"]
    assert jst_calls[0]["argv"][1:] == ["bin/jst.mjs", "samples", "--mine", "--status=WAITING_SEND,SENT,SIGNED",
                                        "--page-size=100", f"--expect-uid={JST_SUB}"]
    assert all("--execute" not in c["argv"] for c in cli.calls)
    assert jst_calls[0]["cwd"] == os.path.realpath(world.clis["jst"])
    # the unregistered creator who sold is kept in the state file by a hash of her number, never the number
    state = ctx.followup_state
    assert state["sold"] == {key("jst_dy_04"): [["2026-11-09", "2026-11-15"]]}
    assert "jst_dy_04" not in json.dumps(state) and "测试" not in json.dumps(state)


def test_followup_reads_jst_once_a_report_and_its_text_goes_out_masked(world):
    rows, cli = jst_world(world)
    rows[1]["daren"]["nickName"] = "小美13812345678"                    # (a phone in her 聚水潭 nickname)
    rows[2]["daren"]["nickName"] = "小美13812345678"
    rows[3]["daren"]["nickName"] = "抖音-77000003 微信: abc_xy12345"    # (her own 小红书号, a labelled WeChat id)
    cli.answers["jst"] = (0, jst_mine(*rows), "")
    code, out, err = world.run(runner=cli)
    assert code == 0 and err == ""
    assert [c["platform"] for c in cli.calls].count("jst") == 1
    # each shop once for the follow-up's 近 30 天 and once for the sales section's 近 7 天
    assert [c["platform"] for c in cli.calls] == ["jst", "dy", "xhs", "dy", "xhs"]
    assert [weekly.DY_WINDOW_30 in c["argv"] or "--date=recent_30" in c["argv"] for c in cli.calls] == [
        False, True, True, False, False]
    msg, report = world.told[-1], world.report()
    assert "寄样跟进：持样 6 位；该退样 2 位（测试聚水潭里的她、小美〈手机〉）；该问一句 1 位（抖音-…0003 微信〈已隐去〉）" in msg
    for text in (msg, report, (world.dest / weekly.FOLLOWUP_STATE).read_text(encoding="utf-8"), out):
        for secret in ("13812345678", "77000003", "abc_xy12345", "jst_dy_02", "JST_DY_04", JST_SUB, "D500"):
            assert secret not in text, secret
    assert "| 小美〈手机〉 | 未登记 |" in report and "6/7 段读到了；没读到：邀约卡" in out      # (no invite ledger here)


def test_followup_jst_pages_while_it_says_there_are_more(world):
    """Up to ``jst_max_pages`` pages (each the company's newest 100), the worker's pause before each call, an empty
    first page (nobody's order at all: 聚水潭 answers so when called too fast) asked once more after a longer pause; a
    later page that cannot be read leaves what was read and says so; still more after the last page: said."""
    world.write_worker(jst=True)
    write_state(world, read={"dy": weeks_before(10)})
    pages = [jst_mine(jst_row(f"YP61{n:05d}", f"测试第{n}页", f"jst_dy_p{n}", sent=day(20 + n), signed=day(17 + n)),
                      has_next=n < 3) for n in (1, 2, 3)]
    cli = FakeCli(jst=[(0, jst_mine(others=0), ""), *[(0, p, "") for p in pages]])
    sleeps = []
    cfg = weekly.load_config(str(world.config(sections=["followup"])))
    ctx = weekly.Ctx(cfg, weekly.period_of(NOW), NOW, runner=cli, sleep=sleeps.append)
    try:
        s = weekly.build_section(ctx, "followup")
    finally:
        ctx.close()
    assert s.ok and {r["name"] for r in s.data["rows"]} == {"测试第1页", "测试第2页", "测试第3页"}
    argvs = [c["argv"][2:] for c in cli.calls if c["platform"] == "jst"]
    base = ["samples", "--mine", "--status=WAITING_SEND,SENT,SIGNED", "--page-size=100", f"--expect-uid={JST_SUB}"]
    assert argvs == [base, base, base + ["--page=2"], base + ["--page=3"]]
    assert sleeps[:4] == [plat.PLAN_SAMPLES_GAP_SEC, plat.PLAN_SAMPLES_EMPTY_SEC, plat.PLAN_SAMPLES_GAP_SEC,
                          plat.PLAN_SAMPLES_GAP_SEC]
    assert not any(n.startswith("聚水潭") for n in s.data["notes"])
    # two pages at most, and there are more: what was read, and a note
    cli = FakeCli(jst=[(0, p, "") for p in pages])
    s, _ = followup(world, runner=cli, jst_max_pages=2)
    assert {r["name"] for r in s.data["rows"]} == {"测试第1页", "测试第2页"}
    assert "- 聚水潭的寄样单只读了 2 页（jst_max_pages），更早的还有：更早寄的单这次没有" in s.md
    # page 2 stops (login): page 1's rows stay, the note says so
    cli = FakeCli(jst=[(0, pages[0], ""), (77, "", "[NOT_LOGGED_IN] x")])
    s, _ = followup(world, runner=cli)
    assert {r["name"] for r in s.data["rows"]} == {"测试第1页"}
    assert "- 聚水潭的寄样单第 2 页没读到（平台没登录或登录失效（退出码 77））：更早的单这次没有" in s.md
    # empty twice: 聚水潭 not read at all
    cli = FakeCli(jst=(0, jst_mine(others=0), ""))
    s, _ = followup(world, runner=cli)
    assert "- 聚水潭的寄样单这次没读到（聚水潭给的寄样单列表是空的（可能是调得太快了））：下面只有机器人自己知道的" in s.md
    assert len([c for c in cli.calls if c["platform"] == "jst"]) == 2
    for bad, n in (({"jst_max_pages": 0}, "jst_max_pages 要是 1 到 20 的整数"), ({"jst_max_pages": 21}, None)):
        assert world.run(config=world.config(**bad))[0] == weekly.EXIT_USAGE


def test_followup_merges_jst_with_prm_db_and_never_counts_an_order_twice(world):
    """The same order number is one order (聚水潭's times win); an order only prm.db knows stays; a waybill-only shipment
    of a deal (the hand-made order the bot forgot) whose waybill is on one of her 聚水潭 orders is that order, and she is
    that deal's creator even though her number is no longer known to the bot."""
    st = world.store
    world.write_worker(jst=True)
    write_state(world, read={"dy": weeks_before(10)})
    holder(world, 1, "测试一", sent=day(52), account="fu_dy_01")                 # (sent, not signed: an estimate)
    holder(world, 2, "测试二", signed=day(46), account="fu_dy_02")               # (only prm.db knows it)
    p3, d3 = party(st, 3, BEFORE - timedelta(days=120), name="测试三的微信名")
    shipment = st.add_shipment(d3, "顺丰", "SF3000000003", ts(day(51)))
    st.set_shipment_status(shipment["id"], "delivered", ts(day(49)))
    p4, d4 = party(st, 4, BEFORE - timedelta(days=120), name="测试四")
    st.add_hand_sample("YP710004", platform="DY", account="hand_fu_04", nickname="测试", applied_at=ts(day(40)),
                       status="SENT", state="waiting", now=ts(day(40)))
    st.update_hand_sample("YP710004", ts(day(38)), state="filled", sent_at=ts(day(38)), party_id=p4, deal_id=d4,
                          waybill="SF4000000004")
    cli = FakeCli(jst=(0, jst_mine(
        jst_row("YP500001", "测试一在聚水潭", "fu_dy_01", sent=day(52), signed=day(49)),
        jst_row("YP7000003", "测试三在聚水潭", "gone_dy_03", sent=day(51), signed=None, bills=("SF3000000003",)),
        jst_row("YP710004", "测试四在聚水潭", "hand_fu_04", status="SENT", sent=day(38), bills=("SF4000000004",))), ""))
    s, _ = followup(world, runner=cli)
    rows = {r["deal"]: r for r in s.data["rows"]}
    assert sorted(rows) == [1, 2, 3, 4] and s.data["unregistered"] == 0
    assert (rows[1]["name"], rows[1]["orders"], rows[1]["estimate"], rows[1]["elapsed"]) == ("测试一在聚水潭", 1, False, 49)
    assert (rows[2]["name"], rows[2]["orders"], rows[2]["state"]) == ("测试二", 1, "该退样")
    assert (rows[3]["name"], rows[3]["orders"], rows[3]["elapsed"], rows[3]["estimate"]) == ("测试三在聚水潭", 1, 49, False)
    assert (rows[4]["name"], rows[4]["orders"], rows[4]["estimate"]) == ("测试四在聚水潭", 1, True)
    assert "| 测试三在聚水潭 | #3 | 抖音 | 1 | 09-28 | 49 天 |" in "\n".join(s.md)


def her_three_orders(nick="测试小红书她 66770001"):
    """One 小红书 creator's three orders in 聚水潭 under one number (newest first, as 聚水潭 lists them)."""
    return [jst_row("YP7100003", nick, "66770001", platform="XHS", sent=day(23), signed=day(20), bills=("SF8800000003",)),
            jst_row("YP7100002", nick, "66770001", platform="XHS", sent=day(43), signed=day(40), bills=("SF8800000002",)),
            jst_row("YP7100001", nick, "66770001", platform="XHS", sent=day(60), signed=day(58), bills=("SF8800000001",))]


def test_followup_one_creator_is_one_row_when_one_of_her_orders_ties_her_to_a_deal(world):
    """2026-11-24 dry run on real data: a 小红书 creator with three orders under one number the bot does not know
    (registered under another name, only a waybill on her deal); her first order's waybill is that one.  The one order
    joined the deal's row, the other two made a second 「未登记」 row with the same nickname, and both clocks were wrong.
    Now every order of that (platform, number) is the deal's: one row, its deal number, three orders, the clock of the
    newest, her number hers for the sales and the masking; the deal shows no bot-only row besides."""
    st = world.store
    world.write_worker(jst=True)
    p1, d1 = party(st, 1, BEFORE - timedelta(days=120), name="测试她在微信里的名字")
    st.add_shipment(d1, "顺丰", "SF8800000001", ts(day(60)))       # (her first order's waybill, typed into her deal)
    write_state(world, read={"dy": weeks_before(10), "xhs": weeks_before(10)})
    cli = FakeCli(jst=(0, jst_mine(*her_three_orders()), ""))
    s, ctx = followup(world, runner=cli)
    assert [(r["deal"], r["registered"], r["orders"], r["state"]) for r in s.data["rows"]] == [(1, True, 3, "正常")]
    assert s.data["unregistered"] == 0 and s.data["held"] == 1
    assert ("| 正常 | 测试小红书她 …0001 | #1 | 小红书 | 3 | 10-27 | 20 天 | 12-11 | 没有 |  |"
            in s.md)                                         # (聚水潭's nickname, her number masked in it)
    assert "66770001" not in "\n".join(s.md) and "测试她在微信里的名字" not in "\n".join(s.md)
    assert [line for line in s.md if line.startswith("| ") and "未登记" in line] == []
    # her 小红书号 is hers on that deal's row: a window of hers with orders after her newest samples makes it 已出单
    write_state(world, read={"dy": weeks_before(10), "xhs": weeks_before(10)},
                sold={key("66770001", "xhs"): [(date(2026, 11, 2), date(2026, 11, 8))]})
    s, ctx = followup(world, runner=FakeCli(jst=(0, jst_mine(*her_three_orders()), "")))
    assert [(r["deal"], r["state"], r["sold"]) for r in s.data["rows"]] == [(1, "已出单", "有（11-02～11-08）")]
    assert key("66770001", "xhs") in ctx.followup_state["sold"]
    # tied by an order number instead of a waybill (her hand-made order the bot read): the same one row
    world2 = World(world.root / "by-number")
    try:
        world2.write_worker(jst=True)
        p, d = party(world2.store, 1, BEFORE - timedelta(days=120), name="测试另一个名字")
        world2.store.add_hand_sample("YP7100002", platform="XHS", account="hand_xhs_9", nickname="测试", applied_at=ts(day(45)),
                                     status="SENT", state="waiting", now=ts(day(45)))
        world2.store.update_hand_sample("YP7100002", ts(day(43)), state="filled", sent_at=ts(day(43)), party_id=p,
                                        deal_id=d, waybill="SF8800000002")
        s, _ = followup(world2, runner=FakeCli(jst=(0, jst_mine(*her_three_orders()), "")))
        assert [(r["deal"], r["orders"], r["elapsed"]) for r in s.data["rows"]] == [(1, 3, 20)]
    finally:
        world2.store.close()


def test_followup_her_orders_tied_to_two_deals_stay_apart_and_each_row_says_both(world):
    """Her orders under one number tie to two different deals (one by a waybill, one by an order number): not merged,
    not guessed; each order stays with the deal it ties to, the untied one is 「未登记」, and every one of those rows says
    both deal numbers."""
    st = world.store
    world.write_worker(jst=True)
    pa, da = party(st, 1, BEFORE - timedelta(days=120), name="测试甲")
    st.add_shipment(da, "顺丰", "SF8800000001", ts(day(60)))
    pb, db = party(st, 2, BEFORE - timedelta(days=120), name="测试乙")
    st.add_hand_sample("YP7100002", platform="XHS", account="hand_xhs_8", nickname="测试", applied_at=ts(day(45)),
                       status="SENT", state="waiting", now=ts(day(45)))
    st.update_hand_sample("YP7100002", ts(day(43)), state="filled", sent_at=ts(day(43)), party_id=pb, deal_id=db,
                          waybill="SF8800000002")
    write_state(world, read={"xhs": weeks_before(10)})
    s, _ = followup(world, runner=FakeCli(jst=(0, jst_mine(*her_three_orders("测试小红书她")), "")))
    rows = sorted(s.data["rows"], key=lambda r: r["deal"] or 99)
    assert [(r["deal"], r["registered"], r["orders"]) for r in rows] == [(1, True, 1), (2, True, 1), (None, False, 1)]
    note = "聚水潭里她同一个号码的单连着 #1、#2 几张合作单：没有合在一起，请核对"
    assert all(note in r["why"] for r in rows)
    md = "\n".join(s.md)
    assert md.count(note) == 3 and md.count("| 测试小红书她 |") == 3


def test_followup_without_jst_falls_back_to_the_bots_own_table_with_one_note(world, monkeypatch):
    """Whatever stops the 聚水潭 read (not configured, no worker config, login, risk, wrong sub-account, an old command
    line, the lock, no JSON, no rows, a surprise): one note, and the table the bot alone knows, row for row."""
    holder(world, 1, "测试登记的", signed=day(50))
    write_state(world, read={"dy": weeks_before(10)})
    base, _ = followup(world)
    table = [line for line in base.md if line.startswith("| ")]
    assert "这台电脑没配聚水潭命令行" in base.md[1]
    world.write_worker(jst=True)
    cases = [((77, "", "[NOT_LOGGED_IN] x"), "平台没登录或登录失效（退出码 77）"),
             ((76, "", "[RISK] x"), "平台要验证码或限流（退出码 76）"),
             ((79, "", f"[MISMATCH] logged in as 900099, expected {JST_SUB}"), "登录的不是指定的账号（退出码 79）"),
             ((2, "", "[USAGE] unknown option --mine"), "命令行太旧"),
             ((0, "not json", ""), "命令没有输出 JSON"),
             ((0, {"total": 0}, ""), "聚水潭命令行的回答格式不对（没有 rows）"),
             ((1, "", f"[PLATFORM_ERROR] uid {JST_SUB} st 6210006"), "退出码 1")]
    for answer, said in cases:
        s, _ = followup(world, runner=FakeCli(jst=answer))
        note = next(n for n in s.data["notes"] if n.startswith("聚水潭的寄样单这次没读到（"))
        assert said in note and note.endswith("：下面只有机器人自己知道的"), (answer, note)
        assert JST_SUB not in "\n".join(s.md), answer
        assert [line for line in s.md if line.startswith("| ")] == table, answer

    def boom():
        raise RuntimeError("test")
    s, _ = followup(world, runner=FakeCli(jst=boom))
    assert "- 聚水潭的寄样单这次没读到（出错了：RuntimeError）：下面只有机器人自己知道的" in s.md
    with plat.CliLock(world.relay / "platform" / "cli.lock", wait=1):   # (the shops' reads wait for it too)
        s, _ = followup(world)
    assert "- 聚水潭的寄样单这次没读到（平台命令行的锁 1 秒没等到（worker 的平台命令在跑））：下面只有机器人自己知道的" in s.md
    s, _ = followup(world, worker_config="")
    assert "- 聚水潭的寄样单这次没读到（没配 worker 的 config.json：不知道平台命令行在哪）：下面只有机器人自己知道的" in s.md


def test_followup_flag_reads_jst_too_and_still_writes_nothing(world):
    rows, cli = jst_world(world)
    before = (world.dest / weekly.FOLLOWUP_STATE).read_bytes()
    code, out, _ = world.run("--followup", runner=cli)
    assert code == 0 and "| 该退样 | 测试没登记甲 | 未登记 |" in out and "其中 5 位没在机器人里登记" in out
    assert [c["platform"] for c in cli.calls] == ["jst", "dy", "xhs"]
    assert (world.dest / weekly.FOLLOWUP_STATE).read_bytes() == before and world.told == []


def test_followup_a_returned_creator_is_found_by_her_party_or_her_number(world):
    """Returns stay the bot's verified 退样单 (the 聚水潭 command line lists them only by return waybill): one made for
    her number after her latest samples makes her 已退样; one before a newer batch does not."""
    world.write_worker(jst=True)
    write_state(world, read={"dy": weeks_before(10)})
    p1, d1 = holder(world, 1, "测试一", signed=day(50), account="fu_dy_01")
    return_order(world, p1, d1, day(30))                                # (after her first batch, before the second)
    first = jst_row("YP500001", "测试一在聚水潭", "fu_dy_01", sent=day(52), signed=day(50))
    cli = FakeCli(jst=(0, jst_mine(first, jst_row("YP6100002", "测试一在聚水潭", "fu_dy_01", sent=day(9), signed=day(6))),
                       ""))
    s, _ = followup(world, runner=cli)
    assert [(r["name"], r["state"], r["orders"]) for r in s.data["rows"]] == [("测试一在聚水潭", "正常", 2)]
    s, _ = followup(world, runner=FakeCli(jst=(0, jst_mine(first), "")))
    assert [(r["name"], r["state"]) for r in s.data["rows"]] == [("测试一在聚水潭", "已退样")]
    assert "| 已退样 | 测试一在聚水潭 | #1 |" in "\n".join(s.md) and "退样单 10-17（退回中）" in "\n".join(s.md)
    # registered in the bot, her number never verified there (no sample order of the bot's): 聚水潭 lists her as not
    # registered, and the 退样单 the bot made for that number still makes her 已退样
    p2, d2 = party(world.store, 2, BEFORE - timedelta(days=120), name="测试二")
    packet(world.store, d2, p2, day(3), kind="other", tool="jst.return_order", text="收到", platform=verified(
        {"action": "jst.return_order", "creator_platform_id": "JST_DY_77", "waybills": ["SF7700000077"]},
        {"return_order_no": "TY8000077", "return_status": "退回中"}, day(3)))
    s, _ = followup(world, runner=FakeCli(jst=(0, jst_mine(first, jst_row("YP6100077", "测试七七", "jst_dy_77",
                                                                           sent=day(52), signed=day(50))), "")))
    assert [(r["name"], r["state"], r["registered"]) for r in s.data["rows"]] == [
        ("测试一在聚水潭", "已退样", True), ("测试七七", "已退样", False)]


# ── 借样 in 寄样后跟进 (2026-11-25) ──────────────────────────────────────────
# A celebrity styling studio borrows pieces for an artist's shoot and sends them back.  Its request is a text in a chat
# of the deal (her private chat, a group linked to the deal); the archive is the bot's own messages.db (World.say).
# Every name, wxid, chat id, date and number below is made up.

OUR_BOT = "wxid_testourbot9"          # this account, as its own lines carry it (the bot never keeps it among the members)
BOSS = "wxid_testboss01"
SF = "SF4477001122334"                # a waybill as a studio would type it (made up)
BEFORE_LOANS = "d25e67f"              # weekly.py before 借样: a report with no loan in it reads the same as it did


def on(day_text, hour=12, minute=0, second=0, year=2026):
    month, day_ = (int(x) for x in day_text.split("-"))
    return datetime(year, month, day_, hour, minute, second, tzinfo=BJT)


def ask_text(shoot=None, back=None, *, shoot_label="拍摄时间", back_label="归还时间", sep="："):
    """A studio's request as it looks in the chat: several lines, the dates among them (made up)."""
    lines = ["测试艺人 测试杂志拍摄借样", f"Sample Arrival{sep}11/02", f"fitting时间{sep}11/03"]
    if shoot:
        lines.append(f"{shoot_label}{sep}{shoot}")
    if back:
        lines.append(f"{back_label}{sep}{back}")
    lines.append("地址：测试市测试区测试路 8 号 测试工作室")
    return "\n".join(lines)


def lender(world, n, name, *, shoot=None, back=None, asked="11-01", pictures=(), texts=()):
    """Creator ``n`` (deal #n when made in order) who asked in her private chat on ``asked``, then her pictures and
    texts (``(time, text)``) there."""
    p, d = party(world.store, n, BEFORE - timedelta(days=120), name=name)
    chat = f"wxid_test{n:03d}"
    if shoot or back:
        world.say(chat, chat, ask_text(shoot, back), on(asked))
    for at in pictures:
        world.say(chat, chat, "[图片]", at, msg_type=3)
    for at, text in texts:
        world.say(chat, chat, text, at)
    return p, d, chat


def linked_group(world, chat, name, p, d, members, boss=()):
    """A group the bot linked to deal ``d`` (``boss_groups``: its members as the bot keeps them, never this account)."""
    world.store.add_boss_group(chat, name=name, found_at=ts(on("10-20")), state="linked", members=members,
                               boss=list(boss), now=ts(on("10-20")))
    world.store.update_boss_group(chat, ts(on("10-20")), party_id=p, deal_id=d)


def loans(s):
    return [(r["deal"], r["state"]) for r in s.data["loans"]]


def loan_row(s, deal, n=0):
    return [line for line in s.md if line.startswith("| ") and f"| #{deal} | 借样 |" in line][n]


@functools.lru_cache(maxsize=None)
def weekly_before_loans():
    """weekly.py as it was before 借样 (git ``BEFORE_LOANS``), loaded as if it stood where it stands."""
    try:
        done = subprocess.run(["git", "-C", str(ROOT), "show", f"{BEFORE_LOANS}:tools/report/weekly.py"],
                              capture_output=True, timeout=60)
    except (OSError, subprocess.SubprocessError):
        done = None
    if done is None or done.returncode != 0:
        pytest.skip("git cannot give weekly.py before 借样")
    module = types.ModuleType("webot_weekly_report_before_loans")
    module.__file__ = str(ROOT / "tools" / "report" / "weekly.py")
    exec(compile(done.stdout.decode("utf-8"), module.__file__, "exec"), module.__dict__)
    return module


def both(world, cli, now=NOW, **over):
    """``(markdown, message, sections)`` of this code and of the code before 借样, for the same data (``cli()``: a new
    fake platform runner for each).  This code runs with followup_window_days 7 (the code before knows no such key, and
    its follow-up read the 近 7 天): the 近 30 天 are tested on their own."""
    out = []
    for mod in (weekly, weekly_before_loans()):
        cfg = mod.load_config(str(world.config(**over, **({"followup_window_days": 7} if mod is weekly else {}))))
        period = mod.period_of(now)
        ctx = mod.Ctx(cfg, period, now, runner=cli(), sleep=lambda s: None)
        try:
            sections = mod.build_sections(ctx)
        finally:
            ctx.close()
        out.append((mod.markdown(sections, period, now, ctx.ids), mod.message(sections, period, "x.md", ctx.ids),
                    sections))
    return out


def test_loans_each_state_on_both_sides_of_each_boundary(world):
    """Counted to the report's end (11-16 00:00: its day is 11-16).  还没到拍摄日 on the shoot day, 该返图 the day after
    with no picture of hers since the shoot day began (one a second before does not count), 已返图 with one (from that
    00:00; one at the report's end does not count); 该寄回 the day after the return date (it outranks the pictures, the
    note says them), not on it; with no shoot date 还没到拍摄日 to the return date; 已寄回 by a verified 退样单 after her
    request (one before it does not count) or a waybill she typed from the shoot day on (one a second before does not;
    a phone number is none); pieces back, no picture: still 该返图.  Never the waybill, never a sale."""
    lender(world, 1, "测试拍摄当天", shoot="11/16", back="11/20")
    lender(world, 2, "测试拍完没图", shoot="11/15", back="11/20", pictures=[on("11-14", 23, 59, 59)])
    lender(world, 3, "测试拍完有图", shoot="11/15", back="11/20", pictures=[on("11-15", 0)])
    lender(world, 4, "测试今天归还", shoot="11/10", back="11/16", pictures=[on("11-12")])
    lender(world, 5, "测试过了归还", shoot="11/10", back="11/15", pictures=[on("11-11"), on("11-12")],
           texts=[(on("11-12"), "有事打我电话 13912345670")])
    lender(world, 6, "测试没写拍摄", back="11/16")
    lender(world, 7, "测试没写拍摄过了", back="11/15")
    p8, d8, _ = lender(world, 8, "测试退样单", shoot="11/10", back="11/14", pictures=[on("11-11")])
    return_order(world, p8, d8, on("11-13"))
    p9, d9, _ = lender(world, 9, "测试退样单太早", shoot="11/10", back="11/14", pictures=[on("11-11")])
    return_order(world, p9, d9, on("10-31"))                            # (before her request: not this loan's)
    lender(world, 10, "测试发了运单", shoot="11/10", back="11/14", pictures=[on("11-12")],
           texts=[(on("11-10", 0), f"已寄回 {SF}")])
    lender(world, 11, "测试运单太早", shoot="11/10", back="11/14", pictures=[on("11-12")],
           texts=[(on("11-09", 23, 59, 59), f"已寄回 {SF}")])
    lender(world, 12, "测试寄回没图", shoot="11/10", back="11/20", texts=[(on("11-12"), f"顺丰 {SF} 已经寄回了")])
    lender(world, 13, "测试最后一秒", shoot="11/14", back="11/20", pictures=[LAST, END])
    s, _ = followup(world)
    assert loans(s) == [(9, "该寄回"), (11, "该寄回"), (5, "该寄回"), (7, "该寄回"), (12, "该返图"), (2, "该返图"),
                        (4, "已返图"), (13, "已返图"), (3, "已返图"), (1, "还没到拍摄日"), (6, "还没到拍摄日"),
                        (8, "已寄回"), (10, "已寄回")]
    assert s.data["loan_counts"] == {"该寄回": 4, "该返图": 2, "已返图": 3, "还没到拍摄日": 2, "已寄回": 2}
    assert s.data["rows"] == [] and s.data["held"] == 0                 # (no sale to follow: no holder's row)
    looked = "返图 1 张：要人看一眼是不是这次拍摄的图"
    not_back = "没看到寄回（没有退样单，她那边也没发运单号）"
    assert loan_row(s, 9) == f"| 该寄回 | 测试退样单太早 | #9 | 借样 | 11-01 | 11-10 | 11-14 | 1 张 | 没有 | 过了归还日 2 天，{not_back}；{looked} |"
    assert loan_row(s, 11) == f"| 该寄回 | 测试运单太早 | #11 | 借样 | 11-01 | 11-10 | 11-14 | 1 张 | 没有 | 过了归还日 2 天，{not_back}；{looked} |"
    assert loan_row(s, 5) == (f"| 该寄回 | 测试过了归还 | #5 | 借样 | 11-01 | 11-10 | 11-15 | 2 张 | 没有 | 过了归还日 1 天，"
                              f"{not_back}；返图 2 张：要人看一眼是不是这次拍摄的图 |")
    assert loan_row(s, 7) == f"| 该寄回 | 测试没写拍摄过了 | #7 | 借样 | 11-01 | — | 11-15 | 没有 | 没有 | 过了归还日 1 天，{not_back}；也还没返图 |"
    assert loan_row(s, 12) == ("| 该返图 | 测试寄回没图 | #12 | 借样 | 11-01 | 11-10 | 11-20 | 没有 | 运单号 11-12 | "
                               "拍摄日过了 6 天，她那边还没发过图；寄回：她那边 11-12 在聊天里发了运单号 |")
    assert loan_row(s, 2) == "| 该返图 | 测试拍完没图 | #2 | 借样 | 11-01 | 11-15 | 11-20 | 没有 | — | 拍摄日过了 1 天，她那边还没发过图 |"
    assert loan_row(s, 4) == f"| 已返图 | 测试今天归还 | #4 | 借样 | 11-01 | 11-10 | 11-16 | 1 张 | — | {looked} |"
    assert loan_row(s, 13) == f"| 已返图 | 测试最后一秒 | #13 | 借样 | 11-01 | 11-14 | 11-20 | 1 张 | — | {looked} |"
    assert loan_row(s, 3) == f"| 已返图 | 测试拍完有图 | #3 | 借样 | 11-01 | 11-15 | 11-20 | 1 张 | — | {looked} |"
    assert loan_row(s, 1) == "| 还没到拍摄日 | 测试拍摄当天 | #1 | 借样 | 11-01 | 11-16 | 11-20 | — | — |  |"
    assert loan_row(s, 6) == "| 还没到拍摄日 | 测试没写拍摄 | #6 | 借样 | 11-01 | — | 11-16 | — | — |  |"
    assert loan_row(s, 8) == (f"| 已寄回 | 测试退样单 | #8 | 借样 | 11-01 | 11-10 | 11-14 | 1 张 | 退样单 11-13 | {looked}；"
                              "寄回：11-13 核验成功的退样单（退回中） |")
    assert loan_row(s, 10) == (f"| 已寄回 | 测试发了运单 | #10 | 借样 | 11-01 | 11-10 | 11-14 | 1 张 | 运单号 11-10 | {looked}；"
                               "寄回：她那边 11-10 在聊天里发了运单号 |")
    md = "\n".join(s.md)
    assert s.md[0] == ("- 除了借样，现在没有达人拿着我们的样品（机器人建的寄样单、手动建的单、合作单上的运单号，都没有寄出去的）")
    assert s.md[1] == ("- 借样 **13** 笔：该寄回 **4**、该返图 **2**、已返图 3、还没到拍摄日 2、已寄回 2（明星工作室借去给艺人拍摄、"
                       "拍完寄回，不卖货：看拍摄日以后返图没有、过了归还日寄回没有，不看出单；天数算到 11-16 00:00）")
    assert "| 状态 | 达人 | 合作单 | 类型 | 提的那天 | 拍摄 | 归还 | 返图 | 寄回 | 说明 |" in md
    assert "| 状态 | 达人 | 合作单 | 平台 |" not in md                       # (no holder: no holders' table)
    for never in (SF, "13912345670", "出单", "退样日", "测试市"):
        assert never not in md.replace("不看出单", ""), never
    assert s.source.startswith("借样（") and "messages.db" in s.source
    assert s.lines == [["借样：该寄回 4 笔（测试退样单太早、测试运单太早、测试过了归还等 4 位）；该返图 2 笔（测试寄回没图、测试拍完没图）",
                        "借样：该寄回 4 笔（测试退样单太早、测试运单太早、测试过了归还等 4 位）；该返图 2 笔",
                        "借样：该寄回 4 笔；该返图 2 笔"]]
    # a weekly report: the same table in the file, the line in the message, nothing about sales
    code, _, _ = world.run()
    assert code == 0 and "| 该寄回 | 测试退样单太早 | #9 | 借样 |" in world.report()
    assert "\n借样：该寄回 4 笔（测试退样单太早、测试运单太早、测试过了归还等 4 位）；该返图 2 笔（测试寄回没图、测试拍完没图）\n" in world.told[-1]


def test_loan_requests_their_date_forms_labels_and_the_year_rule():
    """The labels (归还时间 / 归还日期 / 还样时间 / 还样日期; 拍摄时间 / 拍摄日期) and their separators, the date forms,
    a few words between a label and its date but never a line, the other dates of a request (Sample Arrival, fitting)
    never its shoot date.  A date without a year: the first such day on or after the message's day minus 30 days."""
    nov = date(2026, 11, 1)
    shoot, back = date(2026, 12, 5), date(2026, 12, 8)
    for text, want in ((ask_text("12/5", "12/8"), (shoot, back)),
                       (ask_text("12.5", "12.8", sep=":"), (shoot, back)),
                       (ask_text("12月5日", "12月8日", shoot_label="拍摄日期", back_label="归还日期", sep=" "), (shoot, back)),
                       (ask_text("2026-12-05", "2026-12-08", back_label="还样时间", sep="： "), (shoot, back)),
                       (ask_text("2026年12月5日", "12月8号", back_label="还样日期"), (shoot, back)),
                       (ask_text("2026/12/5", "12-8", sep=""), (shoot, back)),
                       ("拍摄时间：预计 12/5 14:00 开拍\n归还时间：12/8 前寄回", (shoot, back)),
                       ("拍摄时间：12/5-12/6\n归还时间：12/8", (shoot, back)),
                       ("归还时间：12/8", (None, back)),
                       (ask_text(None, "12/8"), (None, back)),
                       ("拍摄时间：待定\n归还时间：12/8", (None, back)),
                       ("拍摄时间：\n12/5\n归还时间：12/8", (None, back)),
                       ("归还时间：13/40\n还样时间：12/8", (None, back)),          # (no such day: the next label's)
                       ("归还时间：2027-12-08", (None, date(2027, 12, 8)))):
        assert weekly.loan_request(text, nov) == want, text
    for text in ("拍摄时间：12/5", ask_text("12/5"), "归还时间：待定", "归还时间：\n12/8", "归还时间：13/40",
                 "归还时间是哪天？", "还样 12/8", "Sample Arrival：12/8\nfitting时间：12/5", "", None):
        assert weekly.loan_request(text, nov) is None, text
    # the year rule: across New Year both ways, and its boundary (30 days back)
    assert weekly.loan_request("拍摄时间：1/2\n归还时间：1/5", date(2026, 12, 28)) == (date(2027, 1, 2), date(2027, 1, 5))
    assert weekly.loan_request("归还时间：12/30", date(2027, 1, 3)) == (None, date(2026, 12, 30))
    assert weekly.loan_request("归还时间：11/28", date(2026, 12, 28)) == (None, date(2026, 11, 28))
    assert weekly.loan_request("归还时间：11/27", date(2026, 12, 28)) == (None, date(2027, 11, 27))
    assert weekly.loan_request("归还时间：2/29", date(2026, 12, 1)) == (None, date(2028, 2, 29))
    # a waybill she types: letters and 10 digits or more, never a phone number, a postcode or a date
    for text, said in ((f"已寄回 {SF}", True), ("中通 7730012345678", True), ("JT 0012345678", True),
                       ("13912345670", False), ("+86 139 1234 5670", False), ("邮编 100020", False),
                       ("20261205 寄的", False), ("单号还没有", False)):
        assert weekly.waybill_said(text) is said, text
    # the names an offline order is matched by
    assert weekly.names_meet("ＭＯＳＳ Atelier", "测试帽子&moss atelier") and weekly.names_meet("测试工作室A", "测试工作室a")
    assert not weekly.names_meet("测试工", "测试工作室") and not weekly.names_meet("", "")


def test_loans_across_new_year_from_the_archive(world):
    """A request written 12-28 for 「1/2」 and 「1/5」 means next January's: on the report of 2027-W02 it is overdue."""
    lender(world, 1, "测试跨年借样", shoot="1/2", back="1/5", asked="12-28")
    monday = datetime(2027, 1, 11, 9, 30, tzinfo=BJT)
    s, _ = followup(world, now=monday)
    assert loans(s) == [(1, "该寄回")]
    assert loan_row(s, 1).startswith("| 该寄回 | 测试跨年借样 | #1 | 借样 | 12-28 | 01-02 | 01-05 | 没有 | 没有 | 过了归还日 6 天，")
    # on demand the day before the shoot (counted to now, 2027-01-01): not yet
    code, out, _ = world.run("--followup", now=datetime(2027, 1, 1, 9, 30, tzinfo=BJT))
    assert code == 0 and "| 还没到拍摄日 | 测试跨年借样 | #1 | 借样 | 12-28 | 01-02 | 01-05 | — | — |  |" in out


def test_loans_our_own_and_the_bosss_lines_are_never_a_request_or_a_picture_back(world):
    """In a linked group her side is the members the bot keeps (never this account) and her: this account's lines, the
    boss's (``boss_groups.boss``) and a member named like him are never a request, a picture back or a waybill; nor are
    this account's lines in her private chat.  Her assistant's request is hers; the pictures counted are of that chat."""
    p, d = party(world.store, 1, BEFORE - timedelta(days=120), name="测试工作室联系人")
    her, aide, boss_two = "wxid_test001", "wxid_testaide01", "wxid_testboss02"
    chat = "60000000001@chatroom"
    linked_group(world, chat, "测试帽子&测试工作室", p, d,
                 [{"wxid": her, "name": "测试工作室联系人"}, {"wxid": aide, "name": "测试助理"},
                  {"wxid": BOSS, "name": "测试老板"}, {"wxid": boss_two, "name": "测试老板"}],
                 boss=[{"wxid": BOSS, "name": "测试老板"}])
    for sender, dates in ((OUR_BOT, ("11/08", "11/12")), (BOSS, ("11/09", "11/13")), (boss_two, ("11/09", "11/14"))):
        world.say(chat, sender, ask_text(*dates), on("11-01"))
    world.say(her, OUR_BOT, ask_text("11/10", "11/15"), on("11-01"))       # (ours, in her private chat)
    world.say(chat, aide, ask_text("11/11", "11/20"), on("11-02"))         # (her side: her assistant)
    for sender in (OUR_BOT, BOSS, boss_two):
        world.say(chat, sender, "[图片]", on("11-12"), msg_type=3)
        world.say(chat, sender, f"寄回了 {SF}", on("11-12"))
    world.say(her, OUR_BOT, "[图片]", on("11-12"), msg_type=3)
    world.say(her, OUR_BOT, f"寄回了 {SF}", on("11-12"))
    s, _ = followup(world)
    assert loans(s) == [(1, "该返图")]
    x = s.data["loans"][0]
    assert (x["asked"], x["shoot"], x["ret"], x["pictures"], x["back"]) == (
        date(2026, 11, 2), date(2026, 11, 11), date(2026, 11, 20), 0, None)
    world.say(chat, her, "[图片]", on("11-13"), msg_type=3)               # (hers, in that group)
    world.say(her, her, "[图片]", on("11-14"), msg_type=3)                # (hers, in another chat: not counted)
    s, _ = followup(world)
    assert loans(s) == [(1, "已返图")] and s.data["loans"][0]["pictures"] == 1


def test_loans_two_requests_in_one_chat_are_two_and_the_same_one_asked_again_is_one(world):
    """Several requests in one chat are several loans, each its own dates; the same dates asked again within 3 days are
    one loan (3 days and a second later: two).  What shows the pieces came back is the oldest loan's still out."""
    p, d, chat = lender(world, 1, "测试借两回", shoot="10/20", back="10/25", asked="10-10")
    world.say(chat, chat, ask_text("10/20", "10/25"), on("10-13"))        # (asked again 3 days later: the same)
    world.say(chat, chat, "[图片]", on("10-21"), msg_type=3)
    return_order(world, p, d, on("10-24"))
    world.say(chat, chat, ask_text("11/20", "11/25"), on("11-08"))        # (another shoot)
    _, _, chat2 = lender(world, 2, "测试又问一遍", shoot="10/20", back="10/25", asked="10-10")
    world.say(chat2, chat2, ask_text("10/20", "10/25"), on("10-13", 12, 0, 1))
    s, _ = followup(world)
    assert [(r["deal"], r["state"], r["asked"]) for r in s.data["loans"]] == [
        (2, "该寄回", date(2026, 10, 10)), (2, "该寄回", date(2026, 10, 13)), (1, "还没到拍摄日", date(2026, 11, 8)),
        (1, "已寄回", date(2026, 10, 10))]
    assert loan_row(s, 1, 1) == ("| 已寄回 | 测试借两回 | #1 | 借样 | 10-10 | 10-20 | 10-25 | 1 张 | 退样单 10-24 | "
                                 "返图 1 张：要人看一眼是不是这次拍摄的图；寄回：10-24 核验成功的退样单（退回中） |")
    assert s.lines == [["借样：该寄回 2 笔（测试又问一遍）", "借样：该寄回 2 笔（测试又问一遍）", "借样：该寄回 2 笔"]]


def moss_world(world, *, group=True):
    """A studio's loan in its linked group, 聚水潭's offline orders under its name, another studio arranged by phone,
    offline orders that match no one (and one that matches two creators), and a creator who sells."""
    world.write_worker(jst=True)
    write_state(world, read={"dy": weeks_before(10)})
    st = world.store
    p1, d1 = party(st, 1, BEFORE - timedelta(days=120), name="测试小林")
    chat = "60000000041@chatroom"
    if group:
        linked_group(world, chat, "测试帽子&MOSS ATELIER", p1, d1, [{"wxid": "wxid_test001", "name": "测试小林"}])
        world.say(chat, "wxid_test001", ask_text("11/12", "11/18"), on("11-03"))
    party(st, 2, BEFORE - timedelta(days=120), name="测试打电话借的工作室")
    party(st, 3, BEFORE - timedelta(days=120), name="测试双胞胎工作室")
    party(st, 4, BEFORE - timedelta(days=120), name="测试双胞胎工作室二号")
    rows = [jst_row("YP6400002", "Moss Atelier", "", platform="SELF", status="SENT", sent=on("11-08"),
                    bills=("SF6400000002",), daren="D640"),
            jst_row("YP6400001", "Moss Atelier", "", platform="SELF", status="SENT", sent=on("11-05"),
                    bills=("SF6400000001",), daren="D640"),
            jst_row("YP6410001", "测试 打电话借的工作室！", "", platform="SELF", sent=on("10-25"), signed=on("10-27"),
                    bills=("SF6410000001",), daren="D641"),
            jst_row("YP6420001", "测试别的工作室", "", platform="SELF", sent=on("10-20"), signed=on("10-22"),
                    bills=("SF6420000001",), daren="D642"),
            jst_row("YP6430001", "测试双胞胎工作室二号", "", platform="SELF", sent=on("10-18"), signed=on("10-20"),
                    bills=("SF6430000001",), daren="D643"),
            jst_row("YP6440001", "测试抖音达人", "jst_dy_44", sent=day(12), signed=day(10), bills=("SF6440000001",),
                    daren="D644")]
    return rows, (lambda: FakeCli(jst=(0, jst_mine(*rows), "")))


def test_loans_take_the_offline_orders_of_the_same_studio_and_leave_the_others_as_they_were(world):
    """聚水潭's offline (SELF) orders whose nickname meets the creator's name or her group's name (letters, digits and
    Chinese characters, lower case, one containing the other, 4 at least) are her loan's: gone from the holders' table,
    the loan row says how many and when the latest went out.  A creator with such orders and no request in her chats
    (arranged by phone): one 不知道 row.  Offline orders that meet no one, or two creators, stay exactly as they were."""
    rows, cli = moss_world(world)
    s, _ = followup(world, runner=cli())
    assert loans(s) == [(1, "该返图"), (2, "不知道")]
    assert loan_row(s, 1) == ("| 该返图 | 测试小林 | #1 | 借样 | 11-03 | 11-12 | 11-18 | 没有 | — | "
                              "拍摄日过了 4 天，她那边还没发过图；线下单 2 张，最新一张 11-08 寄出 |")
    assert loan_row(s, 2) == ("| 不知道 | 测试打电话借的工作室 | #2 | 借样 | — | — | — | — | — | "
                              "聊天记录里没找到拍摄 / 归还时间；线下单 1 张，最新一张 10-25 寄出 |")
    assert [(r["name"], r["state"]) for r in s.data["rows"]] == [
        ("测试双胞胎工作室二号", "不知道"), ("测试别的工作室", "不知道"), ("测试抖音达人", "正常")]
    assert s.md[0] == ("- 拿着我们样品的 **3** 位（其中 3 位没在机器人里登记）：不知道 2、正常 1"
                       "（签收后第 30 天该问一句、第 45 天该退样；天数算到 11-16 00:00）")
    assert s.md[1].startswith("- 借样 **2** 笔：该返图 **1**、不知道 1（")
    md = "\n".join(s.md)
    assert "Moss" not in md and "打电话借" not in md.split("**借样**")[0]
    # the holders' table: the rows that stay are the rows the code before 借样 gave, word for word
    (_, _, new), (_, _, old) = both(world, cli, sections=["followup"])
    table = [line for line in section(old, "followup").md if line.startswith("| ") and "| 线下 |" in line]
    assert len(table) == 4 and [line for line in table if "Moss" not in line and "打电话借" not in line] == [
        line for line in section(new, "followup").md if line.startswith("| ") and "| 线下 |" in line]
    assert s.lines == [["借样：该返图 1 笔（测试小林）", "借样：该返图 1 笔", "借样：该返图 1 笔"]]
    # the 聚水潭 offline orders not read (no 聚水潭 here): the loan alone, from the chat
    s, _ = followup(world, worker_config="")
    assert loans(s) == [(1, "该返图")] and "线下单" not in loan_row(s, 1)
    # an offline order tied to a deal by its waybill (typed into her deal): that deal's loan, whatever its nickname;
    # tied to a deal with no loan and a nickname that meets nothing: a holder as before
    world.store.add_shipment(1, "顺丰", "SF6460000001", ts(on("11-06")))
    world.store.add_shipment(3, "顺丰", "SF6470000001", ts(on("10-16")))
    rows += [jst_row("YP6460001", "测试另一个叫法", "", platform="SELF", status="SENT", sent=on("11-06"),
                     bills=("SF6460000001",), daren="D646"),
             jst_row("YP6470001", "测试另一个工作室", "", platform="SELF", sent=on("10-16"), signed=on("10-18"),
                     bills=("SF6470000001",), daren="D647")]
    s, _ = followup(world, runner=cli())
    assert loans(s) == [(1, "该返图"), (2, "不知道")] and loan_row(s, 1).endswith("线下单 3 张，最新一张 11-08 寄出 |")
    assert ("| 不知道 | 测试另一个工作室 | #3 | 线下 | 1 | 10-18 | 29 天 | 12-02 | 没看到 | 线下单：没有平台号，出单读不到 |"
            in s.md)


def test_loans_masked_like_the_holders_and_the_message_line_only_when_due(world):
    """The creator's name in a loan row and in the message: masked by the holders' rules (a phone number, her own id,
    a labelled WeChat id, a wxid); the message line only when one is due (该寄回 / 该返图), 600 characters at most, the
    funnel line kept, the loans' line given up with the holders' one."""
    st = world.store
    write_state(world, read={"dy": weeks_before(10)})
    lender(world, 1, "测试小林13912345670", shoot="11/10", back="11/14")
    p2, _, _ = lender(world, 2, "抖音-fu_dy_loan2", shoot="11/10", back="11/20")
    st.add_creator_link(p2, "fu_dy_loan2", source="paste", now=ts(on("10-01")))
    lender(world, 3, "新好友 wxid_testab12cd", shoot="11/20", back="11/25")
    s, _ = followup(world)
    assert loans(s) == [(1, "该寄回"), (2, "该返图"), (3, "还没到拍摄日")]
    assert "| 测试小林〈手机〉 | #1 |" in loan_row(s, 1) and "| 抖音-…oan2 | #2 |" in loan_row(s, 2)
    assert "| 新好友 〈微信id〉 | #3 |" in loan_row(s, 3)
    code, _, _ = world.run()
    msg, report = world.told[-1], world.report()
    assert "\n借样：该寄回 1 笔（测试小林〈手机〉）；该返图 1 笔（抖音-…oan2）\n" in msg
    for secret in ("13912345670", "fu_dy_loan2", "wxid_testab12cd"):
        assert secret not in msg and secret not in report, secret
    # nothing due: no line
    world2 = World(world.root / "not-due")
    try:
        lender(world2, 1, "测试还早", shoot="11/20", back="11/25")
        world2.run(runner=FakeCli())
        assert "借样" not in world2.told[-1] and "| 还没到拍摄日 | 测试还早 |" in world2.report()
    finally:
        world2.close_archive()
        world2.store.close()
    # however long: at most 600 characters, the funnel kept; the loans' line one of its forms or gone
    invite_world(world)
    long = "测试一个特别特别特别长的工作室名字" * 3
    for n in range(10, 40):
        lender(world, n, long + str(n), shoot="11/01", back="11/05")
        holder(world, n + 100, long + str(n), signed=day(46))
    rows = [dy_row(i, long + str(i), f"dy_long_{i:03d}", 900000 - i, 5, 5) for i in range(40)]
    xrows = [xhs_row(i, long + str(i), f"7700{i:04d}", 9000 - i, 5, 0) for i in range(40)]

    def cli():
        return FakeCli(dy=(0, dy_answer(rows), ""), xhs=(0, xhs_answer(xrows), ""))
    world.run(runner=cli())
    msg = world.told[-1]
    assert len(msg) <= weekly.MESSAGE_MAX and msg.split("\n")[1].startswith("漏斗：发卡 2 → 回复 2")
    sections, ctx = build(world, runner=cli())
    forms = [weekly.scrub(f, ctx.ids) for f in section(sections, "followup").lines[-1]]
    assert forms[0].startswith("借样：该寄回 31 笔（") and forms[-1] == "借样：该寄回 31 笔；该返图 1 笔"
    line = [x for x in msg.split("\n") if x.startswith("借样：")]
    assert line == [] or line[0] in forms                              # (one of its forms, never cut inside)
    period = weekly.period_of(NOW)
    samples = weekly.Section("samples")
    samples.data = {"orders": 3, "orders_split": ""}
    big = weekly.Section("drafts")
    big.line("草稿：" + "很长" * 270)
    due = weekly.Section("followup")
    due.line("借样：该寄回 2 笔（测试甲、测试乙）", "借样：该寄回 2 笔")
    text = weekly.message([samples, due, big], period, "weekly-2026-W46.md")
    assert len(text) <= weekly.MESSAGE_MAX and "借样" not in text and text.split("\n")[1] == "漏斗：寄样单 3"


def test_a_report_without_a_loan_is_byte_for_byte_what_it_was(world):
    """No loan in the archive (lines in her chats and her group but no request of her side; this account's request in her
    chat; her request written too long ago or after the report's end), offline orders that meet no one: the whole
    file, the message and --followup are what the code before 借样 gives for the same data."""
    invite_world(world)
    ours_world(world)
    world.write_worker(jst=True)
    write_state(world, read={"dy": weeks_before(10)})
    holder(world, 9, "测试正常", signed=day(5))
    holder(world, 10, "测试该退", signed=day(50))
    p, d, chat = lender(world, 11, "测试只聊天", pictures=[on("11-12")], texts=[(on("11-10"), f"寄出了 {SF}"),
                                                                               (on("11-11"), "归还时间还没定")])
    world.say(chat, OUR_BOT, ask_text("11/10", "11/12"), on("11-01"))       # (ours: no loan)
    world.say(chat, chat, ask_text("07/10", "07/12"), on("07-01"))          # (written over 120 days before the end)
    world.say(chat, chat, ask_text("11/20", "11/22"), NOW + timedelta(hours=1))   # (after the report's end)
    group_chat = "60000000011@chatroom"
    linked_group(world, group_chat, "测试帽子&测试只聊天", p, d, [{"wxid": chat, "name": "测试只聊天"},
                                                               {"wxid": BOSS, "name": "测试老板"}],
                 boss=[{"wxid": BOSS, "name": "测试老板"}])
    world.say(group_chat, BOSS, ask_text("11/10", "11/12"), on("11-01"))     # (the boss's: no loan)
    world.say(group_chat, chat, "[图片]", on("11-12"), msg_type=3)
    rows = [jst_row("YP6500001", "测试没人认识的工作室", "", platform="SELF", sent=day(30), signed=day(28), daren="D650"),
            jst_row("YP6500002", "测试抖音别人", "jst_dy_65", sent=day(40), signed=day(38), daren="D651")]

    def cli():
        return FakeCli(jst=(0, jst_mine(*rows), ""), dy=(0, dy_answer(DY_ROWS), ""), xhs=(0, xhs_answer(XHS_ROWS), ""))
    (md_new, msg_new, new), (md_old, msg_old, _) = both(world, cli)
    assert section(new, "followup").data["loans"] == []
    assert md_new == md_old and msg_new == msg_old
    assert "| 不知道 | 测试没人认识的工作室 | 未登记 | 线下 |" in md_new and "借样" not in md_new
    code, out_new, _ = world.run("--followup", runner=cli(), config=world.config(followup_window_days=7))
    old = weekly_before_loans()
    out = Capture()
    assert old.main(["run", "--config", str(world.config()), "--followup"], now=NOW, runner=cli(),
                    teller_for=world.teller_for, sleep=lambda s: None, out=out, err=Capture()) == 0
    assert code == 0 and out_new == out.text


def test_loans_with_the_archive_unreadable_one_note_and_the_section_as_it_was(world, monkeypatch):
    """No messages.db, one that is no database, one without its messages table, a surprise: one note, and the section
    is what the code before 借样 gives (the studio's offline orders stay offline holders), the message too; --followup
    says the same and writes nothing.  Without bot_dir the section is not read at all, as before."""
    rows, cli = moss_world(world)
    s, _ = followup(world, runner=cli())
    assert loans(s) == [(1, "该返图"), (2, "不知道")]
    world.close_archive()

    def check(why):
        (md_new, msg_new, new), (md_old, msg_old, old) = both(world, cli)
        note = f"- 机器人的消息存档这次没读到（{why}）：借样的拍摄 / 返图没法看"
        fresh, before = section(new, "followup"), section(old, "followup")
        assert fresh.data["loans"] == [] and note in fresh.md, why
        assert [line for line in fresh.md if line != note] == before.md, why
        assert md_new.replace(note + "\n", "") == md_old and msg_new == msg_old, why
        return fresh
    archive = world.archive_path
    kept = archive.read_bytes()
    archive.unlink()
    fresh = check("bot_dir 的 data 里没有 messages.db")
    assert "| 不知道 | Moss Atelier | 未登记 | 线下 |" in "\n".join(fresh.md)
    archive.write_bytes(b"this is not sqlite" * 100)
    check("messages.db 打不开：file is not a database")
    archive.unlink()
    conn = sqlite3.connect(str(archive))
    conn.execute("CREATE TABLE something_else (x)")
    conn.commit()
    conn.close()
    check("messages.db 里没有 messages")
    archive.unlink()
    archive.write_bytes(kept)
    monkeypatch.setattr(weekly, "find_loans", lambda ctx, chats: 1 / 0)
    check("出错了：ZeroDivisionError")
    before = (world.dest / weekly.FOLLOWUP_STATE).read_bytes()
    code, out, _ = world.run("--followup", runner=cli())
    assert code == 0 and "- 机器人的消息存档这次没读到（出错了：ZeroDivisionError）" in out
    assert (world.dest / weekly.FOLLOWUP_STATE).read_bytes() == before and world.told == []
    monkeypatch.undo()
    s = section(build(world, runner=cli(), sections=["followup"], bot_dir="")[0], "followup")
    assert not s.ok and s.why.startswith("没配 bot_dir")


def test_followup_flag_shows_the_loans_and_still_writes_nothing(world):
    lender(world, 1, "测试该寄回的", shoot="11/10", back="11/14")
    path = write_state(world, read={"dy": weeks_before(8)})
    before = path.read_bytes()
    code, out, err = world.run("--followup", "--week", "2026-W46")
    assert code == 0 and err == ""
    assert "| 该寄回 | 测试该寄回的 | #1 | 借样 | 11-01 | 11-10 | 11-14 | 没有 | 没有 |" in out
    assert "- 借样 **1** 笔：该寄回 **1**（" in out
    assert path.read_bytes() == before and world.told == [] and not list(world.dest.glob("weekly-*.md"))


# ── 寄样后跟进 reads 近 30 天 (2026-11-25, followup_window_days) ─────────────────
# The record of 近 7 天 windows began after the earliest samples were signed: those rows could only say 不知道 at the
# return day.  The follow-up now reads each platform's 近 30 天 once more (抖音 ``--window=last30``, douyin-engineering
# 197cead; 小红书 ``--date=recent_30``) and records THAT window; the sales section keeps its 近 7 天.  Every name, 抖音号,
# 小红书号 and figure below is made up.

BEFORE_30 = "bcc2153"                 # weekly.py before the follow-up read 近 30 天: followup_window_days 7 reads the same
DY_30 = ["compass", "talent-list", "--max-pages=30", f"--expect-shop-id={SHOP}", "--window=last30"]
DY_7 = ["compass", "talent-list", "--max-pages=30", f"--expect-shop-id={SHOP}"]
OLD_DY = (2, "", "[USAGE] unknown option --window\nhint: Run the command with --help for its options.")
OLD_XHS = (2, "", "[USAGE] --date must be recent_7, yesterday or a day (got \"recent_30\")")


def month_window(monday):
    """The 近 30 天 a weekly run on ``monday`` reads: the thirty days before it."""
    end = (monday.astimezone(BJT) - timedelta(days=1)).date()
    return end - timedelta(days=29), end


def month_dy(monday, rows=(), complete=True):
    begin, end = month_window(monday)
    answer = dy_answer(list(rows), complete=complete)
    answer["window"].update({"dateType": "23", "dateTypeName": "近30天", "begin": begin.isoformat(),
                             "end": end.isoformat(), "latestDate": end.isoformat(), "from": "data_range_map 23"})
    return answer


def month_xhs(monday, rows=(), complete=True):
    begin, end = month_window(monday)
    answer = xhs_answer(list(rows))
    answer["date"].update(asked="recent_30", mode="recent_30", days=30,
                          window={"start": begin.isoformat(), "end": end.isoformat()})
    if not complete:
        answer["complete"] = False
        answer["sections"][0]["blocks"][0]["paging"].update(complete=False, count=len(rows) + 4)
    return answer


def thirty(call):
    return weekly.DY_WINDOW_30 in call["argv"] or "--date=recent_30" in call["argv"]


class MonthCli(FakeCli):
    """``FakeCli`` with each platform's 近 30 天 answered apart: a call that carries ``--window=last30`` (抖音) or
    ``--date=recent_30`` (小红书) gets ``dy30`` / ``xhs30`` ((exit code, JSON or text, stderr), or "timeout": the
    command stopped at its time limit); the others what ``FakeCli`` gives."""

    def __init__(self, dy30=None, xhs30=None, **answers):
        super().__init__(**answers)
        self.month = {"dy": dy30, "xhs": xhs30}

    def __call__(self, argv, cwd, *, timeout, env=None, **kw):
        platform = {plat.CLI_FILES["dy"]: "dy", plat.CLI_FILES["jst"]: "jst"}.get(argv[1], "xhs")
        answer = self.month.get(platform)
        if answer is None or not (weekly.DY_WINDOW_30 in argv or "--date=recent_30" in argv):
            return super().__call__(argv, cwd, timeout=timeout, env=env, **kw)
        self.calls.append({"platform": platform, "argv": list(argv), "cwd": str(cwd), "timeout": timeout, "env": env})
        if answer == "timeout":
            return plat.CliRun(argv, None, "", "", float(timeout), stopped="timeout")
        code, body, stderr = answer
        stdout = json.dumps(body, ensure_ascii=False) if isinstance(body, (dict, list)) else str(body)
        return plat.CliRun(argv, code, stdout, stderr, 0.1)


def month_cli(monday, dy30=(), xhs30=(), dy7=(), xhs7=()):
    """The weekly run on ``monday``: its 近 30 天 (``dy30`` / ``xhs30`` rows) and its 近 7 天 (``week_cli``)."""
    seven = week_cli(monday, dy7, xhs7)
    return MonthCli(dy30=(0, month_dy(monday, dy30), ""), xhs30=(0, month_xhs(monday, xhs30), ""),
                    dy=seven.answers["dy"], xhs=seven.answers["xhs"])


def md_line(text, deal):
    return next(line for line in text.splitlines() if line.startswith("| ") and f"| #{deal} |" in line)


def test_followup_reads_the_30_days_records_that_window_and_the_sales_section_keeps_its_7(world):
    """followup_window_days 30, the default: each platform's 近 30 天 read once more for the follow-up, before the sales
    section (the same arguments and ``--window=last30`` / ``--date=recent_30``, read only); THAT window is recorded in
    the state file and gives the rows (a creator in the 30 days only is 已出单; the 7 days' list is not looked at by the
    follow-up); the sales section is the 7 days' and word for word what followup_window_days 7 gives; --followup reads
    the 30 days too and writes nothing."""
    holder(world, 1, "测试三十天里卖了", signed=day(20))
    holder(world, 2, "测试七天里卖了", signed=day(20))
    holder(world, 3, "测试小红书三十天", signed=day(20), platform="xhs", account="66770011")
    write_state(world, read={"dy": weeks_before(4), "xhs": weeks_before(4)})

    def cli():
        return month_cli(NOW, dy30=[dy_row(0, "测试三十天里卖了", "fu_dy_01", 50000, 3, 0)],
                         xhs30=[xhs_row(0, "测试小红书三十天", "66770011", 120.0, 1, 0)],
                         dy7=[dy_row(1, "测试七天里卖了", "fu_dy_02", 30000, 2, 0)])
    assert weekly.load_config(str(world.config()))["followup_window_days"] == 30
    run = cli()
    code, _, err = world.run("--no-tell", runner=run)
    assert code == 0 and err == ""
    assert [c["argv"][2:] for c in run.calls] == [DY_30, weekly.XHS_ARGS_30, DY_7, weekly.XHS_ARGS]
    assert weekly.XHS_ARGS_30 == [("--date=recent_30" if a == "--date=recent_7" else a) for a in weekly.XHS_ARGS]
    assert all("--execute" not in c["argv"] for c in run.calls)
    month, week = ["2026-10-17", "2026-11-15"], ["2026-11-09", "2026-11-15"]
    state = read_state(world)
    for platform in ("dy", "xhs"):
        assert month in state["read"][platform] and week not in state["read"][platform], platform
    assert state["sold"] == {key("fu_dy_01"): [month], key("66770011", "xhs"): [month]}
    report = world.report()
    early = "出单的那段 10-17～11-15 从签收前 10 天就开始了：可能是寄样以前卖的"
    assert md_line(report, 1) == f"| 已出单 | 测试三十天里卖了 | #1 | 抖音 | 1 | 10-27 | 20 天 | 12-11 | 有（10-17～11-15） | {early} |"
    assert md_line(report, 2) == "| 正常 | 测试七天里卖了 | #2 | 抖音 | 1 | 10-27 | 20 天 | 12-11 | 没有 |  |"
    assert md_line(report, 3) == (f"| 已出单 | 测试小红书三十天 | #3 | 小红书 | 1 | 10-27 | 20 天 | 12-11 | 有（10-17～11-15） | "
                                   f"{early} |")
    follow = report.split("## 5. 寄样后跟进\n", 1)[1].split("## 6. 销量\n", 1)[0]
    assert "两个平台命令行「近 30 天」的销量里有她" in follow and "近 7 天" in follow and "followup-state.json" in follow
    assert [line for line in follow.splitlines() if line.startswith("- ") and "近 30 天" in line] == []
    # the sales section: the 7 days' rows only, the same as with followup_window_days 7
    sales = report.split("## 6. 销量\n", 1)[1].split("## 7. 草稿\n", 1)[0]
    assert "测试七天里卖了" in sales and "测试三十天里卖了" not in sales and "近 30 天" not in sales
    new, _ = build(world, runner=cli())
    old, _ = build(world, runner=cli(), followup_window_days=7)
    a, b = section(new, "sales"), section(old, "sales")
    assert (a.ok, a.lines, a.md, a.source, a.data) == (b.ok, b.lines, b.md, b.source, b.data)
    # --followup: the 30 days, read only, nothing written
    before = (world.dest / weekly.FOLLOWUP_STATE).read_bytes()
    look = cli()
    code, out, _ = world.run("--followup", runner=look)
    assert code == 0 and [c["argv"][2:] for c in look.calls] == [DY_30, weekly.XHS_ARGS_30]
    assert "| 已出单 | 测试三十天里卖了 | #1 |" in out and "「近 30 天」" in out
    assert (world.dest / weekly.FOLLOWUP_STATE).read_bytes() == before and world.told == []


def test_followup_a_creator_signed_before_the_7_day_record_began_is_known_by_the_30_days(world):
    """The case that asked for it: the 近 7 天 record began (11-16) after the earliest samples were signed (11-04).  With 7
    those rows say the days before 11-16 are not known, and at the return day 不知道.  The 近 30 天 of the Mondays from
    11-30 on cover every day since she signed: 正常 then with no gap words, 该退样 / 已出单 at the return day.  A sale in
    a 30-day window that began more than 6 days before she signed is 已出单 with the note; the note goes once a later
    window that has her begins at most 6 days before she signed."""
    holder(world, 1, "测试早签没卖", signed=datetime(2026, 11, 4, 12, tzinfo=BJT))
    holder(world, 2, "测试早签卖了", signed=datetime(2026, 11, 4, 12, tzinfo=BJT))
    holder(world, 3, "测试后签", signed=datetime(2026, 11, 20, 12, tzinfo=BJT))
    write_state(world, read={"dy": [(date(2026, 11, 16), date(2026, 11, 22))]})
    mondays = [datetime(2026, 11, 30, 9, 30, tzinfo=BJT) + timedelta(days=7 * i) for i in range(4)]
    sold_early = [dy_row(0, "测试早签卖了", "fu_dy_02", 40000, 2, 0), dy_row(1, "测试后签", "fu_dy_03", 20000, 1, 0)]
    first = mondays[0]
    # the first Monday: with 7 the days before the record are not known; with 30 every day since she signed is read
    s7, _ = followup(world, now=first, runner=week_cli(first), followup_window_days=7)
    assert [r["why"] for r in s7.data["rows"] if r["deal"] == 1] == [["周报从 11-16 起才记抖音的销量，11-04～11-15 的不知道"]]
    s30, _ = followup(world, now=first, runner=month_cli(first, dy30=sold_early))
    assert states(s30) == [(1, "正常"), (2, "已出单"), (3, "已出单")]
    rows = {r["deal"]: r for r in s30.data["rows"]}
    assert rows[1]["why"] == [] and rows[1]["sold"] == "没有"
    assert rows[2]["why"] == [] and rows[2]["sold"] == "有（10-31～11-29）"   # (that window began 4 days before: no note)
    assert rows[3]["sold"] == "有（10-31～11-29）"
    assert rows[3]["why"] == ["出单的那段 10-31～11-29 从签收前 20 天就开始了：可能是寄样以前卖的"]
    # the weekly runs (the third Monday's 30 days have her again, from 6 days before she signed)
    for i, monday in enumerate(mondays[:3]):
        dy30 = sold_early if i == 0 else ([dy_row(1, "测试后签", "fu_dy_03", 9000, 1, 0)] if i == 2 else [])
        code, _, _ = world.run("--no-tell", runner=month_cli(monday, dy30=dy30), sections=["followup"], now=monday)
        assert code == 0
    assert read_state(world)["read"]["dy"] == [["2026-10-31", "2026-11-29"], ["2026-11-07", "2026-12-06"],
                                               ["2026-11-14", "2026-12-13"], ["2026-11-16", "2026-11-22"]]
    last = mondays[3]
    s, _ = followup(world, now=last, runner=month_cli(last))
    assert states(s) == [(1, "该退样"), (2, "已出单"), (3, "已出单")]
    assert table_row(s, 1) == "| 该退样 | 测试早签没卖 | #1 | 抖音 | 1 | 11-04 | 47 天 | 12-19 | 没有 |  |"
    assert table_row(s, 2) == "| 已出单 | 测试早签卖了 | #2 | 抖音 | 1 | 11-04 | 47 天 | 12-19 | 有（10-31～11-29） |  |"
    assert table_row(s, 3) == "| 已出单 | 测试后签 | #3 | 抖音 | 1 | 11-20 | 31 天 | 01-04 | 有（11-14～12-13） |  |"
    assert s.lines[0][0] == "寄样跟进：持样 3 位；该退样 1 位（测试早签没卖）"
    # the same Monday with only the 近 7 天 ever read (followup_window_days 7 all along): she is 不知道
    write_state(world, read={"dy": [(date(2026, 11, 16) + timedelta(days=7 * i), date(2026, 11, 22) + timedelta(days=7 * i))
                                    for i in range(4)]})
    s, _ = followup(world, now=last, runner=week_cli(last), followup_window_days=7)
    assert dict(states(s))[1] == "不知道"
    assert table_row(s, 1) == ("| 不知道 | 测试早签没卖 | #1 | 抖音 | 1 | 11-04 | 47 天 | 12-19 | 没看到 | 过了退样日，但"
                                "周报从 11-16 起才记抖音的销量，11-04～11-15 的不知道：不能说她没出单 |")


def test_followup_a_7_day_window_that_reaches_the_signed_day_carries_no_note(world):
    """The note is for windows that began more than 6 days before she signed: a 近7天 window that ends on her signed day
    began 6 days before it, and says nothing, as before (both settings); a 30-day one that began 6 days before neither."""
    holder(world, 1, "测试当天签", signed=day(1))                                 # clock 11-15: the window's last day
    write_state(world, read={"dy": weeks_before(2)})
    seller = [dy_row(0, "测试当天签", "fu_dy_01", 100, 1, 0)]
    for over in ({"followup_window_days": 7}, {}):
        cli = FakeCli(dy=(0, dy_answer(seller), ""))                          # (the 7 days' window, 11-09～11-15)
        s, _ = followup(world, runner=cli, **over)
        assert table_row(s, 1) == "| 已出单 | 测试当天签 | #1 | 抖音 | 1 | 11-15 | 1 天 | 12-30 | 有（11-09～11-15） |  |", over
    window = month_dy(NOW, seller)
    window["window"].update(begin="2026-11-09")                               # (a 30 days' answer that began 6 days before)
    s, _ = followup(world, runner=MonthCli(dy30=(0, window, "")))
    assert table_row(s, 1).endswith("| 有（11-09～11-15） |  |")


def test_followup_falls_back_to_the_7_days_per_platform_and_says_so_under_the_table(world):
    """A platform whose 近 30 天 cannot be used - the command line on this computer is older and does not know the
    argument (exit code 2), it timed out, it stopped, its list was not read whole, it named no window - gives the
    follow-up its 近 7 天 instead (the sales section's read: once), with one plain note above the table; the other
    platform still uses its 30 days; the table is there whatever happens."""
    holder(world, 1, "测试抖音的她", signed=day(20))
    holder(world, 2, "测试小红书的她", signed=day(20), platform="xhs", account="66770022")
    write_state(world, read={"dy": weeks_before(4), "xhs": weeks_before(4)})
    dy7 = [dy_row(0, "测试抖音的她", "fu_dy_01", 100, 1, 0)]
    xhs7 = [xhs_row(0, "测试小红书的她", "66770022", 1.0, 1, 0)]
    month, week = ("2026-10-17", "2026-11-15"), ("2026-11-09", "2026-11-15")
    no_window = month_dy(NOW)
    no_window["window"].update(begin="", end="")
    cases = [
        ("dy", OLD_DY, "这台电脑上的抖音命令行是旧版本（不认 --window=last30，读不了近 30 天）：这次抖音只读了近 7 天"),
        ("dy", "timeout", "抖音近 30 天的销量没读到（命令超时，被停下了）：这次抖音用的是近 7 天"),
        ("dy", (77, "", "[NOT_LOGGED_IN] x"), "抖音近 30 天的销量没读到（平台没登录或登录失效（退出码 77））：这次抖音用的是近 7 天"),
        ("dy", (0, month_dy(NOW, [dy_row(i, f"测试别人{i}", f"dy_other_{i:02d}", 100, 1, 0) for i in range(3)],
                             complete=False), ""),
         "抖音近 30 天的列表没读全（平台说一共 8 位，读到 3 位）：这次抖音用的是近 7 天"),
        ("dy", (0, no_window, ""), "抖音近 30 天的销量没读到（命令行没说近 30 天是哪几天）：这次抖音用的是近 7 天"),
        ("dy", (0, "not json", ""), "抖音近 30 天的销量没读到（命令没有输出 JSON）：这次抖音用的是近 7 天"),
        ("xhs", OLD_XHS, "这台电脑上的小红书命令行是旧版本（不认 --date=recent_30，读不了近 30 天）：这次小红书只读了近 7 天"),
        ("xhs", "timeout", "小红书近 30 天的销量没读到（命令超时，被停下了）：这次小红书用的是近 7 天"),
        ("xhs", (0, month_xhs(NOW, [xhs_row(5, "测试别的买手", "66005500", 3.0, 1, 0)], complete=False), ""),
         "小红书近 30 天的列表没读全（平台说一共 5 位，读到 1 位）：这次小红书用的是近 7 天"),
    ]
    for platform, answer, note in cases:
        cli = month_cli(NOW, dy30=dy7, xhs30=xhs7, dy7=dy7, xhs7=xhs7)      # (the other platform: its 30 days have her)
        cli.month[platform] = answer
        s, ctx = followup(world, runner=cli)
        assert [line for line in s.md if line.startswith("- ") and not line.startswith(("- 拿着", "- 聚水潭"))] == [
            f"- {note}"], (platform, s.md[:4])                                # (one note: no 聚水潭 here)
        assert table_row(s, 1).endswith("| 有（11-09～11-15） |  |" if platform == "dy" else "| 有（10-17～11-15） | "
                                        "出单的那段 10-17～11-15 从签收前 10 天就开始了：可能是寄样以前卖的 |"), note
        assert ("有（11-09～11-15）" if platform == "xhs" else "有（10-17～11-15）") in table_row(s, 2), note
        read = ctx.followup_state["read"]
        other = "xhs" if platform == "dy" else "dy"
        assert list(week) in read[platform] and list(month) not in read[platform], note
        assert list(month) in read[other] and list(week) not in read[other], note
        assert [(c["platform"], thirty(c)) for c in cli.calls] == (
            [("dy", True), ("dy", False), ("xhs", True)] if platform == "dy" else [("dy", True), ("xhs", True), ("xhs", False)])
    # a whole report with the older 抖音 command line: the note in the file, the sales section's 7 days read once
    cli = month_cli(NOW, dy7=dy7, xhs7=xhs7)
    cli.month["dy"] = OLD_DY
    code, _, err = world.run("--no-tell", runner=cli)
    assert code == 0 and err == ""
    assert [(c["platform"], thirty(c)) for c in cli.calls] == [("dy", True), ("dy", False), ("xhs", True), ("xhs", False)]
    report = world.report()
    assert "- 这台电脑上的抖音命令行是旧版本（不认 --window=last30，读不了近 30 天）：这次抖音只读了近 7 天" in report
    assert "| 已出单 | 测试抖音的她 | #1 |" in report and "| 1 | 测试抖音的她 |" in report       # (the table; the sales top)


def test_followup_when_the_7_days_cannot_be_read_either(world):
    """The 30 days not usable and the 7 days not read: one note as before - both reasons when they differ - and only
    what was kept counts; the 30 days' list read in part is used then (its sellers count, its days do not)."""
    holder(world, 1, "测试抖音的她", signed=day(20))
    write_state(world, read={"dy": weeks_before(4)})
    login = (77, "", "[NOT_LOGGED_IN] x")
    cli = month_cli(NOW)
    cli.month["dy"], cli.answers["dy"] = OLD_DY, login
    s, ctx = followup(world, runner=cli)
    assert ("- 这次抖音的销量没读到（平台没登录或登录失效（退出码 77）；近 30 天的：命令行是旧版本，不认 --window=last30）"
            "：出单只看以前记下的") in s.md
    assert table_row(s, 1) == "| 正常 | 测试抖音的她 | #1 | 抖音 | 1 | 10-27 | 20 天 | 12-11 | 没看到 | 11-09～11-14 的抖音销量没读到 |"
    cli = month_cli(NOW)
    cli.month["dy"], cli.answers["dy"] = login, login
    s, _ = followup(world, runner=cli)
    assert "- 这次抖音的销量没读到（平台没登录或登录失效（退出码 77））：出单只看以前记下的" in s.md   # (the words of before)
    cli = month_cli(NOW)
    cli.month["dy"] = (0, month_dy(NOW, [dy_row(0, "测试抖音的她", "fu_dy_01", 100, 1, 0)], complete=False), "")
    cli.answers["dy"] = login
    s, ctx = followup(world, runner=cli)
    assert "- 抖音近 30 天的列表没读全，近 7 天的也没读到（平台没登录或登录失效（退出码 77））：用读到的近 30 天" in s.md
    assert "- 抖音 10-17～11-15 的列表没读全：读到的出单记下了，没读到的人这几天算不知道" in s.md
    assert dict(states(s))[1] == "已出单"
    assert ["2026-10-17", "2026-11-15"] not in ctx.followup_state["read"]["dy"]
    assert ctx.followup_state["sold"] == {key("fu_dy_01"): [["2026-10-17", "2026-11-15"]]}


@functools.lru_cache(maxsize=None)
def weekly_before_30():
    """weekly.py as it was before the follow-up read 近 30 天 (git ``BEFORE_30``), loaded as if it stood where it stands."""
    try:
        done = subprocess.run(["git", "-C", str(ROOT), "show", f"{BEFORE_30}:tools/report/weekly.py"],
                              capture_output=True, timeout=60)
    except (OSError, subprocess.SubprocessError):
        done = None
    if done is None or done.returncode != 0:
        pytest.skip("git cannot give weekly.py before 近 30 天")
    module = types.ModuleType("webot_weekly_report_before_30")
    module.__file__ = str(ROOT / "tools" / "report" / "weekly.py")
    exec(compile(done.stdout.decode("utf-8"), module.__file__, "exec"), module.__dict__)
    return module


def test_followup_window_days_7_is_the_report_as_it_was(world):
    """followup_window_days 7: the whole file, the message, the state file, --followup and every command line are what
    the code before (``BEFORE_30``) gives for the same data - and no 近 30 天 is asked.  The setting is 7 or 30 only."""
    invite_world(world)
    ours_world(world)
    world.write_worker(jst=True)
    holder(world, 11, "测试已出单", signed=day(40))                          # (ours_world has creators 1 to 5)
    holder(world, 12, "测试正常", signed=day(10))
    holder(world, 13, "测试该退", signed=day(50))
    holder(world, 14, "测试小红书", signed=day(47), platform="xhs", account="66001100")
    write_state(world, read={"dy": weeks_before(10), "xhs": weeks_before(1)},
                sold={key("fu_dy_13"): [(date(2026, 11, 2), date(2026, 11, 8))]})
    state = (world.dest / weekly.FOLLOWUP_STATE).read_bytes()
    jst = [jst_row("YP6600001", "测试聚水潭的她", "jst_dy_66", sent=day(42), signed=day(40), daren="D660")]

    def cli():
        return MonthCli(dy30=(0, month_dy(NOW, [dy_row(9, "测试不该看到", "fu_dy_12", 100, 1, 0)]), ""),
                        xhs30=(0, month_xhs(NOW), ""), jst=(0, jst_mine(*jst), ""),
                        dy=(0, dy_answer(DY_ROWS + [dy_row(20, "测试已出单", "fu_dy_11", 30000, 2, 0)]), ""),
                        xhs=(0, xhs_answer(XHS_ROWS), ""))
    old = weekly_before_30()
    got = {}
    for name, mod, over in (("new", weekly, {"followup_window_days": 7}), ("old", old, {})):
        dest = world.root / f"dest-{name}"
        dest.mkdir()
        (dest / weekly.FOLLOWUP_STATE).write_bytes(state)
        run, told = cli(), []
        config = world.config(dest=str(dest), **over)

        def teller_for(_worker_config, told=told):
            return lambda text: (told.append(text), (True, ""))[1]
        code = mod.main(["run", "--config", str(config)], now=NOW, runner=run, teller_for=teller_for,
                        sleep=lambda s: None, out=Capture(), err=Capture())
        look = cli()
        out = Capture()
        assert mod.main(["run", "--config", str(config), "--followup"], now=NOW, runner=look, teller_for=teller_for,
                        sleep=lambda s: None, out=out, err=Capture()) == 0
        got[name] = (code, (dest / "weekly-2026-W46.md").read_text(encoding="utf-8"), told,
                     (dest / weekly.FOLLOWUP_STATE).read_bytes(), [c["argv"] for c in run.calls], out.text,
                     [c["argv"] for c in look.calls])
    assert got["new"] == got["old"]
    assert got["new"][0] == 0 and "| 已出单 | 测试已出单 | #" in got["new"][1] and "测试不该看到" not in got["new"][1]
    assert not any(weekly.DY_WINDOW_30 in a or "--date=recent_30" in a for a in got["new"][4] + got["new"][6])
    # the setting: 7 or 30, nothing else
    assert weekly.load_config(str(ROOT / "tools" / "report" / "config.example.json"))["followup_window_days"] == 30
    for value in (7, 30):
        assert weekly.load_config(str(world.config(followup_window_days=value)))["followup_window_days"] == value
    for value in (14, 0, 31, "30", True, 30.0, None, [30]):
        code, _, err = world.run(config=world.config(followup_window_days=value))
        assert code == weekly.EXIT_USAGE and err.strip() == "周报的配置不对：followup_window_days（寄样后跟进读平台的近几天）要是 7 或 30", value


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
    assert re.search(r"7/7 段读到了；写在 .*weekly-2026-W46\.md；微信那条 \d+ 字", out)   # (寄样后跟进 is the 7th)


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
    from src.prm import followup_daily
    assert weekly.ROUTE_FOLLOWUP == followup_daily.ROUTE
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
    # 寄样后跟进: the hand-made orders' platforms, a waybill marked 已签收, and why the deals' waybills are read too (the
    # bot forgets a hand-made order HAND_KEEP_DAYS after it first saw it: before the return day)
    labels = {**{k: weekly.PLATFORM_NAMES[v] for k, v in weekly.HAND_PLATFORMS.items()}, **weekly.OTHER_PLATFORMS}
    assert labels == service.HAND_PLATFORM_LABELS
    assert "delivered" in store.SHIPMENT_STATES
    assert service.HAND_KEEP_DAYS < weekly.DEFAULTS["followup_return_days"]
    # 聚水潭's sample orders: read exactly as the worker reads them for a 口令 or a 退样单 (platforms._mine_rows)
    cfg = {"node": "node", "jst_expect_uid": JST_SUB}
    assert platforms.plan_samples_argv(cfg, 1) == platforms.samples_mine_argv(cfg)
    assert platforms.plan_samples_argv(cfg, 2) == platforms.samples_mine_argv(cfg) + ["--page=2"]
    assert weekly.OFFLINE == platforms.RETURN_OFFLINE and set(weekly.JST_PLATFORMS) <= set(platforms.SAMPLE_PLATFORMS)
    assert callable(platforms._samples_empty) and callable(platforms.mine_sample_info) and callable(platforms._hide_uid)
    assert platforms.PLAN_SAMPLES_GAP_SEC > 0 and platforms.PLAN_SAMPLES_EMPTY_SEC > 0
    # 借样: the archive is the bot's default one, its text and picture types; the members the bot keeps of a group are
    # never this account (how the report tells our own lines from hers there)
    from src.config import BotConfig
    from src.prm.boss_groups import clean_members
    from src.wechat.helpers import MSG_TYPE_MAP
    assert Path(BotConfig().db_path).parts == ("data", weekly.ARCHIVE)
    assert (weekly.TEXT_TYPE, weekly.PICTURE_TYPE) == (MSG_TYPE_MAP["text"], MSG_TYPE_MAP["image"])
    assert clean_members([{"wxid": "wxid_testme", "name": "我们"}, {"wxid": "wxid_testher", "name": "她"}],
                         "wxid_testme") == [{"wxid": "wxid_testher", "name": "她"}]
    assert weekly.RETURN_TOOL == platforms.RETURN_ACTION and weekly.OFFLINE == platforms.RETURN_OFFLINE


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
    doc = (ROOT / "docs" / "windows-worker.md").read_text(encoding="utf-8")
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


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python here")
def test_macos_system_python_39_prints_the_followup_in_utf8_and_keeps_its_state(world):
    """``--followup`` under the Mac's own Python 3.9, its console told to be ASCII (as a Windows console that is no
    UTF-8): the tool makes its output UTF-8; it writes no state file, a ``run`` does (no platform CLI runs here: no
    worker config.json)."""
    holder(world, 1, "测试达人甲", signed=day(40))
    # 聚水潭 is a stand-in program here (the worker config's node_bin is this Python, bin/jst.mjs a script that notes its
    # arguments and prints a `jst samples --mine` answer): the report's real run_cli path under Python 3.9
    fake = world.clis["jst"] / "bin" / "jst.mjs"
    fake.write_text("import json, sys, pathlib\nhere = pathlib.Path(__file__).resolve().parent\n"
                    "with open(str(here / 'calls.txt'), 'a', encoding='utf-8') as f:\n"
                    "    f.write(json.dumps(sys.argv[1:]) + '\\n')\n"
                    "sys.stdout.buffer.write((here / 'answer.json').read_bytes())\n", encoding="utf-8")
    (fake.parent / "answer.json").write_text(json.dumps(jst_mine(
        jst_row("YP500001", "测试达人甲在聚水潭", "fu_dy_01", sent=day(42), signed=day(40)),
        jst_row("YP6390001", "测试三九", "jst_dy_39", platform="XHS", sent=day(50), signed=day(47))),
        ensure_ascii=False), encoding="utf-8")
    world.write_worker(platforms={"node_bin": "/usr/bin/python3", "jst": str(world.clis["jst"]),
                                  "jst_expect_uid": JST_SUB})
    cfg = world.config(sections=["samples", "followup"])
    env = {**os.environ, "PYTHONIOENCODING": "ascii"}
    tool = str(ROOT / "tools" / "report" / "weekly.py")
    done = subprocess.run(["/usr/bin/python3", tool, "run", "--config", str(cfg), "--followup", "--week", "2026-W46"],
                          capture_output=True, timeout=120, env=env)
    assert done.returncode == 0, done.stderr.decode("utf-8", "replace")
    out = done.stdout.decode("utf-8")
    assert out.startswith("## 寄样后跟进（截至 2026-11-16 00:00，北京时间）")
    assert ("| 该问一句 | 测试达人甲在聚水潭 | #1 | 抖音 | 1 | 10-07 | 40 天 | 11-21 | 没看到 | 还没读到过抖音的销量 |"
            in out)
    assert "| 不知道 | 测试三九 | 未登记 | 小红书 | 1 | 09-30 | 47 天 | 11-14 | 没看到 |" in out
    calls = [json.loads(line) for line in (fake.parent / "calls.txt").read_text(encoding="utf-8").splitlines()]
    assert calls == [["samples", "--mine", "--status=WAITING_SEND,SENT,SIGNED", "--page-size=100",
                      f"--expect-uid={JST_SUB}"]]
    assert not (world.dest / weekly.FOLLOWUP_STATE).exists()
    cfg = world.config(worker_config="", sections=["samples", "followup"])
    done = subprocess.run(["/usr/bin/python3", tool, "run", "--config", str(cfg), "--week", "2026-W46", "--no-tell"],
                          capture_output=True, timeout=120, env=env)
    assert done.returncode == 0, done.stderr.decode("utf-8", "replace")
    assert "2/2 段读到了" in done.stdout.decode("utf-8")
    path = world.dest / weekly.FOLLOWUP_STATE
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert json.loads(path.read_text(encoding="utf-8")) == {"kind": weekly.FOLLOWUP_KIND,
                                                             "version": weekly.FOLLOWUP_VERSION, "read": {}, "sold": {}}


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python here")
def test_macos_system_python_39_reads_the_loans_from_the_archive(world):
    """借样 under the Mac's own Python 3.9: the archive read only, the request's dates, a picture back, a 12-28 request
    for next January's days; the console told to be ASCII."""
    lender(world, 1, "测试三九借样", shoot="11/10", back="11/20", pictures=[on("11-11")])
    lender(world, 2, "测试三九跨年", shoot="1/2", back="1/5", asked="12-28")
    world.close_archive()
    before = hashlib.sha256(world.archive_path.read_bytes()).hexdigest()
    cfg = world.config(worker_config="", sections=["followup"])
    tool = str(ROOT / "tools" / "report" / "weekly.py")
    done = subprocess.run(["/usr/bin/python3", tool, "run", "--config", str(cfg), "--followup", "--week", "2026-W46"],
                          capture_output=True, timeout=120, env={**os.environ, "PYTHONIOENCODING": "ascii"})
    assert done.returncode == 0, done.stderr.decode("utf-8", "replace")
    out = done.stdout.decode("utf-8")
    assert ("| 已返图 | 测试三九借样 | #1 | 借样 | 11-01 | 11-10 | 11-20 | 1 张 | — | 返图 1 张：要人看一眼是不是这次拍摄的图 |"
            in out)
    assert "测试三九跨年" not in out                                       # (written after that week's end)
    assert hashlib.sha256(world.archive_path.read_bytes()).hexdigest() == before
    # the year rule and a loan's state across New Year (the week of 2027-01-11 has not begun: asked of the functions)
    script = (f"import importlib.util, datetime\nspec = importlib.util.spec_from_file_location('w', {tool!a})\n"
              "m = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(m)\n"
              f"got = m.loan_request({'拍摄时间：1/2 归还时间：1/5'!a}, datetime.date(2026, 12, 28))\n"
              "x = {'shoot': got[0], 'ret': got[1], 'back': None, 'pictures': 0}\n"
              "print(got[0].isoformat(), got[1].isoformat(), ascii(m.loan_state(x, datetime.date(2027, 1, 11))))\n")
    done = subprocess.run(["/usr/bin/python3", "-c", script], capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr
    assert done.stdout.strip() == "2027-01-02 2027-01-05 " + ascii(weekly.LOAN_BACK)

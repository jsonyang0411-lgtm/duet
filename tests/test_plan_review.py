"""大脑复盘 (tools/report/plan_review.py, 2026-12-02): what the brain (PRM_PLAN=on) decided and what a person did after,
read from the bot's own database, read only.  The database is made by the real ``PrmStore`` (its schema, its own
writers where there is one), so a change of the ``plans`` / ``action_packets`` / ``tasks`` shapes shows here.  Every
name, number and line is invented."""
import importlib.util
import json
import sqlite3
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

from src.prm.store import PrmStore

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "tools" / "report" / "plan_review.py"
_spec = importlib.util.spec_from_file_location("webot_plan_review", TOOL)
review = importlib.util.module_from_spec(_spec)
sys.modules["webot_plan_review"] = review
_spec.loader.exec_module(review)

T0 = 1_796_000_000.0                 # (a real day: the report prints clock times)
GROUP = "12345678@chatroom"


class World:
    """A prm.db with one creator, written through the store."""

    def __init__(self, tmp_path):
        self.path = tmp_path / "data" / "prm.db"
        self.store = PrmStore(self.path)
        self.party = self.store.add_party("wxid_creator01", "测试达人", now=T0 - 5000)
        self.deal = self.store.deal_of(self.party["id"], T0 - 5000)
        self.at = T0

    def plan(self, lines=("老师这里辛苦安排寄样",), *, actions=(), sure="high", ask="", reply="好的老师，在安排了",
             read="她要寄样", chat=None, state="planned", done=None, problem="", seconds=1.5, who="她"):
        self.at += 600
        told = [{"at": self.at - 5, "who": who, "text": t} for t in lines]
        plan_id = self.store.add_plan(party_id=self.party["id"], deal_id=self.deal["id"],
                                      chat_id=chat or "wxid_creator01", mode="on", lines=told, now=self.at)
        fields = {"state": state, "problem": problem}
        if state == "planned":
            fields.update(planned_at=self.at + seconds, plan={
                "read": read, "reply": reply, "ask_admin": ask, "sure": sure,
                "actions": [{"tool": t, "args": {"what": w}, "why": "她说了"} for t, w in actions]})
        if done is not None:
            fields["done"] = {"task": None, "link": None, "find": False, "asked": False, "draft": None,
                              "fallback": "", **done}
        self.store.update_plan(plan_id, **fields)
        return plan_id

    def packet(self, text="好的老师，在安排了", *, status="pending", edited=False, final="", route="review",
               chat="wxid_creator01", tool=None):
        self.at += 5
        extra = {"tool": tool} if tool else {}
        packet_id = self.store.add_packet(
            deal_id=self.deal["id"], party_id=self.party["id"], job_id=None, chat_id=chat, kind="other", text=text,
            attachments=[], intent="", slots={}, stage_proposal="", needs_attention=False, reason="", route=route,
            now=self.at, **extra)
        self.sql("UPDATE action_packets SET status = ?, edited = ?, final_text = ? WHERE id = ?",
                 (status, int(edited), final, packet_id))
        return packet_id

    def task(self, *, state="waiting_admin", why="", packet=None):
        self.at += 5
        task_id = self.store.add_task(deal_id=self.deal["id"], party_id=self.party["id"], kind="sample_order",
                                      opened_by="plan", chat_id="wxid_creator01", window_from=self.at - 60, now=self.at)
        self.store.update_task(task_id, self.at, state=state, close_why=why,
                               **({"packet_id": packet} if packet else {}))
        return task_id

    def event(self, kind, detail, actor, after=30.0):
        self.at += after
        self.store.add_event(self.deal["id"], self.party["id"], kind, detail, actor=actor, now=self.at)

    def hand_sample(self, order_no="SO20261202000123", after=3600.0):
        self.sql("INSERT INTO hand_samples (order_no, deal_id, party_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
                 (order_no, self.deal["id"], self.party["id"], self.at + after, self.at + after))

    def sql(self, text, args=()):
        db = sqlite3.connect(str(self.path))
        try:
            db.execute(text, args)
            db.commit()
        finally:
            db.close()

    def result(self, **kw):
        with review.opened(self.path) as (db, _label):
            return review.review(db, **kw)

    def verdicts(self):
        return [r["verdict"] for r in self.result()["plans"]]


@pytest.fixture
def world(tmp_path):
    w = World(tmp_path)
    yield w
    w.store.close()


def test_a_draft_sent_as_written_and_a_task_executed_is_agreed(world):
    order = world.packet("", status="sent", tool="jst.sample_order")
    task = world.task(state="done", why="executed", packet=order)
    draft = world.packet(status="sent")
    world.plan(actions=[("sample_order", "图上的七款")], done={"task": task, "draft": draft})
    got = world.result()
    assert [r["verdict"] for r in got["plans"]] == [review.OK]
    assert got["counts"][review.OK] == 1 and got["seconds"] == {"median": 1.5, "max": 1.5, "n": 1}
    text = "\n".join(review.report(got, "prm.db"))
    assert "大脑定了 1 次" in text and "照办了 1" in text and "没有要看的。" in text
    assert "测试达人" not in text                      # (an agreed plan is only counted)
    full = "\n".join(review.report(got, "prm.db", everything=True))
    assert "计划 1" in full and "测试达人（私聊，合作单 %d）· 照办了" % world.deal["id"] in full
    assert "要办：寄样（图上的七款）；把握高" in full and f"任务 {task}：执行了（寄样单草稿 #{order}：发出去了）" in full
    assert f"草稿 #{draft}：你发的（照原样）：好的老师，在安排了" in full


def test_what_a_person_refused_counts_as_overruled(world):
    # the task the brain opened: 「任务 T 不办」
    task = world.task(state="dropped", why="admin")
    world.plan(actions=[("sample_order", "两款")], done={"task": task, "draft": world.packet(status="sent")})
    # its draft: 「不发」
    world.plan(lines=("在吗",), done={"draft": world.packet(status="dropped")})
    # the prepared sample order: 「不发」
    order = world.packet("", status="dropped", tool="jst.sample_order")
    world.plan(actions=[("sample_order", "一款")], done={"task": world.task(state="dropped", why="admin", packet=order)})
    # 「建链接」 could not start
    world.plan(actions=[("exclusive_link", "A7 那款")], done={"link": "她的抖音 UID 还不知道：没起草"})
    assert world.verdicts() == [review.OVERRULED] * 4
    text = "\n".join(review.report(world.result(), "prm.db"))
    assert "你没照它办 4" in text and "要看的 4 个：" in text
    assert "：你回了不办" in text and "你点了不发" in text and "建链接：没起：她的抖音 UID 还不知道：没起草" in text


def test_a_hand_reply_instead_of_the_draft_and_an_edited_draft(world):
    draft = world.packet("老师好~这是我们的货盘", status="superseded")
    world.plan(lines=("图一这款", "寄这个"), done={"draft": draft})
    world.event("operator_message", {"text": "好的 我安排", "at": world.at, "chat": "wxid_creator01", "kept": False},
                "operator")
    edited = world.packet("老师，这款米色有的", status="sent", edited=True, final="有的")
    world.plan(lines=("米色有吗",), done={"draft": edited})
    # she spoke again and replaced the draft, nobody typed: nobody's disagreement, the draft was just never used
    world.plan(lines=("在吗",), done={"draft": world.packet(status="superseded")})
    assert world.verdicts() == [review.HAND, review.EDITED, review.VOID]
    text = "\n".join(review.report(world.result(), "prm.db"))
    assert "亲手回的：好的 我安排" in text and f"草稿 #{draft}：被顶掉、没发：老师好~这是我们的货盘" in text
    assert f"草稿 #{edited}：你发的（改过）：老师，这款米色有的" in text and "发出去的是：有的" in text


def test_a_hand_reply_in_another_chat_of_hers_or_after_her_next_plan_does_not_count(world):
    world.plan(done={"draft": world.packet(status="superseded")})
    world.event("operator_message", {"text": "群里说", "at": world.at, "chat": GROUP}, "operator")
    world.plan(lines=("第二轮",), done={"draft": world.packet(status="sent")})
    world.event("operator_message", {"text": "第二轮以后", "at": world.at, "chat": "wxid_creator01"}, "operator")
    first, second = world.result()["plans"]
    assert first["hand"] == [] and first["verdict"] == review.VOID
    assert [h["text"] for h in second["hand"]] == ["第二轮以后"] and second["verdict"] == review.OK   # (sent AND typed)


def test_what_the_brain_did_not_propose_and_a_person_then_did_is_missed(world):
    world.plan(lines=("老师帮忙加急",), reply="收到，帮您催一下", done={"draft": world.packet(status="sent")})
    world.hand_sample("SO20261202000123")
    world.plan(lines=("链接弄一下",), reply="好的", done={"draft": world.packet(status="sent")})
    world.event("link_cmd", {"platform": "dy", "count": 1}, "admin", after=7200)
    # the brain did propose them: nothing missed
    order = world.packet("", status="sent", tool="jst.sample_order")
    world.plan(actions=[("sample_order", "两款"), ("exclusive_link", "一款")],
               done={"task": world.task(state="done", why="executed", packet=order), "link": "started",
                     "draft": world.packet(status="sent")})
    world.hand_sample("SO20261202000999", after=60)
    world.event("link_cmd", {"platform": "dy", "count": 1}, "admin")
    got = world.result()["plans"]
    assert [r["verdict"] for r in got] == [review.MISSED, review.MISSED, review.OK]
    # (the first plan sees the order made by hand within 48 hours; the later 「建链接」 too, both after it)
    assert {m["what"] for m in got[0]["missed"]} == {"sample_order", "exclusive_link"}
    text = "\n".join(review.said(got[0]))
    assert "有人手动建了她的寄样单（尾号 0123）：大脑没提寄样" in text and "SO20261202000123" not in text


def test_not_sure_fallbacks_recorded_only_and_still_open(world):
    world.plan(sure="low", ask="她要再寄两顶，给不给？", actions=[("sample_order", "再寄两顶")],
               done={"asked": True, "draft": world.packet(status="pending")})
    world.plan(state="failed", problem="模型答得不是 JSON", done={"fallback": "failed"})
    world.plan(done={"fallback": "timeout"})                               # (answered after the 40 s wait)
    world.plan(done={})                                                    # (a takeover: recorded, nothing started)
    world.plan(done={"draft": world.packet(status="pending")})
    world.plan(state="asked")                                              # (just asked: no answer yet)
    assert world.verdicts() == [review.LOW, review.FALLBACK, review.FALLBACK, review.RECORDED, review.OPEN,
                                review.OPEN]
    world.event("creator_message", {"text": "…"}, "creator", after=review.LATE_SEC + 60)
    assert world.verdicts()[-1] == review.FALLBACK                         # (never answered)
    text = "\n".join(review.report(world.result(), "prm.db"))
    assert "它没把握 1" in text and "没答上 3" in text and "只记了 1" in text and "还没结果 1" in text
    assert "要问你：她要再寄两顶，给不给？" in text and "把握低" in text
    assert "大脑答不了：模型答得不是 JSON；这一批照老办法走的" in text and "大脑40 秒没答；这一批照老办法走的" in text


def test_only_plans_of_the_live_mode_and_of_the_last_days(world):
    old = world.store.add_plan(party_id=world.party["id"], deal_id=world.deal["id"], chat_id="wxid_creator01",
                               mode="on", lines=[], now=T0 - 5 * 86400)
    world.store.update_plan(old, state="planned", done={"fallback": ""})
    shadow = world.store.add_plan(party_id=world.party["id"], deal_id=world.deal["id"], chat_id="wxid_creator01",
                                  mode="shadow", lines=[], now=T0 + 10)
    world.store.update_plan(shadow, state="planned")
    mine = world.plan(chat=GROUP, who="她那边", done={"draft": world.packet(status="sent", chat=GROUP)})
    got = world.result()
    assert [r["id"] for r in got["plans"]] == [mine] and got["plans"][0]["group"] is True
    assert [r["id"] for r in world.result(days=30)["plans"]] == [old, mine]
    assert "她那边：老师这里辛苦安排寄样" in "\n".join(review.said(got["plans"][0]))


def test_a_database_without_the_live_mode_says_so(tmp_path, world):
    assert "没有大脑正式版的计划" in "\n".join(review.report(world.result(), "prm.db"))
    bare = tmp_path / "old.db"
    db = sqlite3.connect(str(bare))
    db.executescript("CREATE TABLE plans (id INTEGER PRIMARY KEY, mode TEXT, created_at REAL);"
                     "CREATE TABLE deal_events (id INTEGER PRIMARY KEY, at REAL);")
    db.commit()
    db.close()
    with review.opened(bare) as (conn, label):
        assert review.report(review.review(conn), label) == [f"大脑复盘（old.db）：{review.NO_PLANS}"]


def test_it_reads_a_backup_zip_the_newest_of_a_folder_and_writes_nothing(tmp_path, world):
    world.plan(done={"draft": world.packet(status="dropped")})
    world.store.close()
    before = world.path.read_bytes()
    folder = tmp_path / "backups"
    folder.mkdir()
    for name in ("webot-backup-20261201-103002.zip", "webot-backup-20261202-103002.zip"):
        with zipfile.ZipFile(folder / name, "w") as z:
            z.write(world.path, "bot/data/prm.db")
            z.writestr("bot/data/messages.db", b"not this one")
    with review.opened(folder) as (db, label):
        assert label == "webot-backup-20261202-103002.zip"
        assert [r["verdict"] for r in review.review(db)["plans"]] == [review.OVERRULED]
        with pytest.raises(sqlite3.OperationalError):
            db.execute("DELETE FROM plans")
    assert world.path.read_bytes() == before
    assert not list(Path(review.tempfile.gettempdir()).glob("plan-review-*/prm.db"))
    world.store = PrmStore(world.path)                 # (the fixture closes it)


def test_the_command_line_on_the_system_python(tmp_path, world):
    world.plan(done={"draft": world.packet(status="dropped")})
    world.store.close()
    python = "/usr/bin/python3" if Path("/usr/bin/python3").exists() else sys.executable   # (the Mac's own 3.9)
    done = subprocess.run([python, "-I", str(TOOL), str(world.path)], capture_output=True, timeout=60)
    assert done.returncode == 0, done.stderr.decode("utf-8", "replace")
    out = done.stdout.decode("utf-8")
    assert "大脑复盘（prm.db）" in out and "你没照它办 1" in out and "计划 1" in out
    as_json = subprocess.run([python, "-I", str(TOOL), str(world.path), "--json"], capture_output=True, timeout=60)
    assert json.loads(as_json.stdout.decode("utf-8"))["counts"][review.OVERRULED] == 1
    for bad in ([str(tmp_path / "nothing.db")], [str(tmp_path)], [str(world.path), "--days", "0"]):
        failed = subprocess.run([python, "-I", str(TOOL), *bad], capture_output=True, timeout=60)
        assert failed.returncode == 2 and failed.stdout == b"" and failed.stderr
    world.store = PrmStore(world.path)

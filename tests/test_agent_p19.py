"""P19 offline acceptance, fixtures adapted from the 2026-12-18 replay."""
from __future__ import annotations

import json
import os
from contextlib import ExitStack, contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace

import pytest

from agent_wechat_support import ADMIN, GROUP, HER, OTHER
from test_agent_autonomy import AutoDoor, NIGHT, reply
from test_agent_loop import rep
from test_agent_p10_races import probes
from test_agent_p17 import ACCOUNT, FakeReads, NOW, ship
from test_agent_watch import Door
from src.agent import courier, critic, memory, proposals, requirements as req, settings, watch
from src.agent.base import ToolResult
from src.agent.words import CARD_MARK


def close_watcher(w):
    # shutdown waits for the workers and closes the pipeline. The other three
    # connections are owned by this test instance, including on each restart.
    with ExitStack() as handles:
        handles.callback(w.proposals._db.close)
        if w.sched is not None:
            handles.callback(w.sched._db.close)
        if w.ops_store is not None:
            handles.callback(w.ops_store.close)
        w.shutdown(wait=True)


@contextmanager
def fake_door(factory=Door, *, pipeline=False):
    with TemporaryDirectory() as home, pytest.MonkeyPatch.context() as mp:
        mp.setenv("CLAUDE_RELAY_HOME", home)
        mp.setenv("NO_PROXY", "127.0.0.1,localhost,::1")
        mp.setenv("no_proxy", os.environ["NO_PROXY"])
        door = factory(Path(home), mp, begin=False) if pipeline else factory(Path(home), mp)
        try:
            if pipeline:
                door.settings.pipeline = settings.pipeline_config({"enabled": True})
                door.clock.t = NOW
                door.begin()
                door.p = door.w.pipeline
                door.p.reads = FakeReads()
                door.book = door.p.deals
                store = door.book.store
                cid = store.create("测试达人")
                store.add_fact(cid, "dy_no", ACCOUNT, state="confirmed", source="测试", who="店主")
                store.link_chat(cid, HER, "测试达人")
            yield door, mp
        finally:
            try:
                if door.w:
                    close_watcher(door.w)
            finally:
                door.stop()


def test_01_quote():
    quote = CARD_MARK + "\n确认卡 #5123（6 项）"
    for text in ["执行 5123", "执行 5124", "执行"]:
        cmd = watch.resolve_quoted_approval(text, quote)
        parsed = proposals.parse_line(cmd)
        if parsed and parsed[2] is not None:
            result = proposals.read_items(parsed[2].tokens, set(range(1, 7)))
        else:
            result = "整卡" if parsed else "未解析为引用审批"
        if text == "执行 5124":
            assert parsed is None
        else:
            assert result == "整卡" and parsed[1] == 5123


def test_02_revision():
    with fake_door(AutoDoor) as (door, mp):
        probes(door)
        door.operator_says("托管模式 全自动")
        door.client.replies += [rep("", ("propose_platform_action", {"rate": 20})),
                                rep("", ("probe_again", {})), rep("已列提议")]
        door.now_look()
        assert HER in door.w.state["pending"]
        assert not door.platform.ran


def test_03_pruning():
    with fake_door() as (door, mp):
        door.w.state.update(cursor=5, alive_at=door.clock() - 300)
        door.relay.last = 100
        door.relay.first = 101
        door.relay.flags["dropped"] = True
        for _ in range(200):
            door.relay.event(GROUP)
        door.relay.event(HER, at=door.clock() - 80)
        door.relay.chats[HER]["last_at"] = door.clock() - 80
        door.relay.chats[OTHER]["last_at"] = door.clock() - 100
        door.step()
        cursor = door.w.state["cursor"]
        door.relay.flags["dropped"] = False
        door.step()
        assert cursor == 301 and door.w.state["received"] == 201
        assert HER in door.w.state["pending"]
        assert door.w.state["cursor"] == 301
        assert [6, 100, "pruned"] in door.w.state["gaps"]


def test_04_missing_service(tmp_path):
    st = SimpleNamespace(agent_home=tmp_path, config={"platforms": {"jst_logistics": ["ZTO", "SF"]}})
    code, why = courier.choose(st, "dy")
    assert not code and "SF.DIANSHNAG" in why


def test_05_stock(tmp_path):
    table = {"columns": {"A": "现货库存"}, "rows": {str(i): {"A": v} for i, v in enumerate(["0", "20", "20", "未知"], 2)}}
    issues = [i["say"] for i in critic.table_issues(table, settings.critic_of(SimpleNamespace()))]
    assert any("0" in s and "风险" in s for s in issues)
    assert any("未知" in s for s in issues)
    assert all("20" not in s for s in issues)


def test_06_decimal(tmp_path):
    s = SimpleNamespace(agent_home=tmp_path, config={})
    mem = memory.Memory(s, clock=lambda: NOW)
    first = mem.suggest("brand_policy", "全场到手价 19.9 元", ["活动"], "演练", expires_at=NOW+86400)
    mem.review("记住", [first])
    second = mem.suggest("brand_policy", "全场到手价 199 元", ["活动"], "演练", expires_at=NOW+172800)
    assert first != second
    assert [r["id"] for r in mem.rows("active")] == [first]
    mem.review("记住", [second])
    assert [r["id"] for r in memory.Memory(s, clock=lambda: NOW).rows("active")] == [second]


def test_07_partial():
    with fake_door(pipeline=True) as (door, mp):
        with door.book.db:
            door.book.site(dict(id="demo", platform="dy", account=ACCOUNT, codes=["A", "B"]))
        before = door.book.get(1)["selected_codes"]
        ship(door, codes=["A"])
        row = door.book.get(1)
        assert json.loads(before) == json.loads(row["selected_codes"]) == ["A", "B"]
        assert json.loads(row["shipped_codes"]) == ["A"]
        assert "B" in door.p.report("morning")


def test_08_unknown_return():
    with fake_door(pipeline=True) as (door, mp):
        ship(door)
        door.p.reply("排期", (1, "2026-12-19"))
        ship(door, no="YP00002")
        with door.book.db:
            door.book.returned(ACCOUNT, NOW)
        assert door.book.get(1)["next_action_at"] > 0
        assert door.book.get(1)["stage"] == "scheduled"
        assert all(row["return_pending"] for row in door.book.rows("1"))


def test_09_alert():
    with fake_door(pipeline=True) as (door, mp):
        ship(door)
        door.p.reply("排期", (1, "2026-12-19"))
        messages = []
        mp.setattr(door.w, "tell", messages.append)
        for issue in ["缺手卡", "链接已下架"]:
            door.p.reads.issues = [issue]
            door.p.check(door.book.get(1))
            door.clock.advance(21600)
        door.p.check(door.book.get(1))
        assert sum("已下架" in m for m in messages) == 1
        assert len(messages) == 2


def test_10_closed():
    with fake_door(pipeline=True) as (door, mp):
        ship(door)
        for cmd, value in [("下播", ""), ("复盘", "3500 200"), ("结案", "")]:
            door.p.reply(cmd, (1, value))
        door.clock.advance(86400 + 11 * 3600)
        report = door.p.report("evening")
        assert "3500" in next(line for line in report.splitlines() if "昨日净成交" in line).replace(",", "")


def test_deferred_revocation():
    with fake_door(AutoDoor) as (door, mp):
        door.operator_says("托管模式 全自动")
        door.at(NIGHT)
        reply(door)
        door.now_look()
        scheduled, = door.schedule()
        door.operator_says("降级 send.routine_ack")
        door.at(scheduled["deliver_at"] + 1)
        door.step()
        assert door.schedule()[0]["state"] == "cancelled"
        assert not door.relay.sends_to(HER)


def test_snapshot_rehearsal(tmp_path):
    import sqlite3
    from contextlib import closing
    from tools.agent_snapshot import snapshot, restore, DATABASES, STATE, readonly, digest
    home, snap, check = (tmp_path / n for n in ("home", "copy", "review"))
    agent = home / "agent"
    (agent / "workspace/outbox").mkdir(parents=True)
    (agent / "workspace/outbox/demo").write_bytes(b"demo")
    spec = agent / "workspace/order.json"
    spec.write_bytes(b"{}")
    picture = tmp_path / "sheets/demo.png"
    picture.parent.mkdir()
    picture.write_bytes(b"comparison")
    asset = tmp_path / "assets/demo.pdf"
    asset.parent.mkdir()
    asset.write_bytes(b"official")
    (home / "platform/ledger").mkdir(parents=True)
    (home / "platform/ledger/test.json").write_text("{}")
    for name in STATE:
        (agent / name).write_text('{"cursor":5}')
    for name in DATABASES:
        with closing(sqlite3.connect(agent / name)) as db, db:
            db.executescript("""
            CREATE TABLE items(id, state, payload, images, digest);
            INSERT INTO items VALUES(1,'done','{}','[]','a'),(2,'proposed','{}','["outbox/demo"]','b'),
                                    (3,'unknown','{}','[]','c');
            CREATE TABLE trust_levels(unit, level);
            INSERT INTO trust_levels VALUES('demo','L2');
            CREATE TABLE scheduled_sends(state, files);
            INSERT INTO scheduled_sends VALUES('pending','[]');
            """)
            db.executescript("""
            ALTER TABLE items ADD COLUMN bundle INTEGER DEFAULT 5001;
            CREATE TABLE card_files(bundle, files);
            """)
            db.execute("INSERT INTO card_files VALUES(5001,?)", (json.dumps([str(picture), str(asset)]),))
            db.execute("UPDATE scheduled_sends SET files=?",
                       (json.dumps([dict(path="assets/demo.pdf", sha256=digest(asset))]),))
            db.execute("UPDATE items SET payload=? WHERE id=2",
                       (json.dumps(dict(spec="order.json", spec_sha256=digest(spec))),))
    assert snapshot(home, snap, assets=asset.parent, sheets=picture.parent) == restore(snap, check) == dict(done=1, proposed=1, unknown=1)
    assert (check / "agent/sheets/demo.png").read_bytes() == b"comparison"
    assert (check / "agent/assets/demo.pdf").read_bytes() == b"official"
    assert digest(check / "agent/workspace/order.json") == digest(spec)
    assert (check / "platform/ledger/test.json").read_bytes() == b"{}"
    # A release rehearsal also requires the gateway databases, uploads and this machine's configuration.
    gateway = tmp_path / "relay"
    gateway.mkdir()
    uploads = gateway / "agent_send_uploads"
    uploads.mkdir()
    (uploads / "demo").write_bytes(b"upload")
    for name in ("primary.db", "agent_events.db", "agent_send.db"):
        with closing(sqlite3.connect(gateway / name)) as db, db:
            db.execute("CREATE TABLE agent_sends(id)")
            db.execute("CREATE TABLE relay_jobs(id)")
            db.execute("CREATE TABLE agent_events(id)")
            db.execute("INSERT INTO agent_events VALUES(7)")
    (home / "config.json").write_text('{"machine":"demo"}')
    settings_dir = tmp_path / "local"
    settings_dir.mkdir()
    (settings_dir / "prefs.json").write_text("{}")
    full = tmp_path / "full"
    args = dict(assets=asset.parent, sheets=picture.parent, relay_db=gateway / "primary.db", local_settings=settings_dir)
    with closing(sqlite3.connect(gateway / "agent_events.db")) as writer:
        writer.execute("BEGIN IMMEDIATE")
        with pytest.raises(sqlite3.OperationalError):
            snapshot(home, full, **args)
    snapshot(home, full, **args)
    restored = tmp_path / "restored"
    restore(full, restored, full=True)
    assert (restored / "machine/config.json").read_bytes() == (home / "config.json").read_bytes()
    assert (restored / "machine/settings/prefs.json").read_text() == "{}"
    assert (restored / "gateway/agent_send_uploads/demo").read_bytes() == b"upload"
    for name in ("relay.db", "agent_events.db", "agent_send.db"):
        with readonly(restored / "gateway" / name) as gateway_db:
            assert gateway_db.execute("SELECT id FROM agent_events").fetchone() == (7,)
    with pytest.raises(ValueError):
        restore(snap, tmp_path / "missing", full=True)
    (full / "machine/config.json").write_text("{}")
    with pytest.raises(ValueError):
        restore(full, tmp_path / "changed", full=True)
    spec.write_bytes(b"changed")
    with pytest.raises(ValueError, match="附件与预览不一致"):
        snapshot(home, tmp_path / "stale", assets=asset.parent, sheets=picture.parent)
    with readonly(check / "agent/agent.db") as db:
        assert db.execute("SELECT * FROM trust_levels").fetchall() == [("demo", "L2")]
        assert db.execute("SELECT id,digest FROM items").fetchall() == [(1, "a"), (2, "b"), (3, "c")]
        assert db.execute("SELECT state FROM scheduled_sends").fetchone() == ("pending",)
    assert (check / "agent/workspace/outbox/demo").read_bytes() == b"demo"
    (snap / "agent/watch.json").write_text("{}")
    with pytest.raises(ValueError):
        restore(snap, tmp_path / "bad")


@pytest.mark.parametrize("text,items", [
    ("执行", range(1, 7)), ("执行 5001", range(1, 7)), ("执行 5001 全部", range(1, 7)),
    ("执行 2", [2]), ("执行第 2 项", [2]), ("执行 1、3", [1, 3]), ("执行 1-3", [1, 2, 3]),
    ("执行 5124", []), ("取消 5124", []), ("改 5124：重新做", []), ("执行 #5124 的 1", [])])
def test_six_items_through_wechat(text, items):
    from test_agent_p86_fixes import card_of
    with fake_door() as (d, _):
        words = card_of(d, 6)
        quote = CARD_MARK + "\n" + d.proposals.card("x1", 1)
        d.operator_says(text, quote=quote)
        assert d.relay.sends_to(HER) == [words[n-1] for n in items]
        assert not d.client.calls
        if not items:
            assert len(d.proposals.waiting()) == 6 and len(d.told()) == 1


def test_short_open_card_and_stale_scope():
    with fake_door() as (d, mp):
        d.propose(text="第一项")
        d.propose(text="第二项")
        quote = CARD_MARK + "\n" + d.proposals.card("x1", 1)
        mp.setattr(d.proposals, "_open_bundles", lambda: [(2, d.clock())])
        d.operator_says("执行 2", quote=quote)
        assert not d.relay.sends_to(HER) and "执行第 2 项" in d.told()[-1]
        d.operator_says("执行第 2 项", quote=quote)
        d.operator_says("执行", quote=quote)
        assert d.relay.sends_to(HER) == ["第二项"]
        assert "范围已变" in d.told()[-1]
        assert not d.client.calls


def test_console_and_wechat_simultaneous_approval(tmp_path, monkeypatch):
    from agent_ops_support import Console
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    c = Console(tmp_path, monkeypatch)
    try:
        c.login()
        c.d.propose(text="只发一次")
        job = c.job_of(c.act(5001, [1]))
        barrier = Barrier(2)

        def race(fn, arg):
            barrier.wait(timeout=5)
            fn(arg)
        with ThreadPoolExecutor(2) as pool:
            futures = [pool.submit(race, c.w._ops_run, job),
                       pool.submit(race, c.w._operator_turn, dict(kind="text", text="执行 5001"))]
            for f in futures:
                f.result(timeout=10)
        assert c.d.relay.sends_to(HER) == ["只发一次"]
        assert len(c.w.ops_store.feedback()) == 1
    finally:
        close_watcher(c.w)
        c.stop()


@pytest.mark.parametrize("change", ["改成蓝色", "早安", "未知", "接管"])
def test_after_restart_requirements_checked(change):
    with fake_door() as (d, mp):
        d.propose(text="寄红色")
        close_watcher(d.w)
        d.restart()
        if change == "未知":
            mp.setattr(watch.req, "chat", lambda *a: None)
        elif change == "接管":
            d.relay.event(HER, "me")
        else:
            d.relay.say(HER, change)
            d.relay.event(HER)
        d.operator_says("执行 5001")
        assert d.relay.sends_to(HER) == (["寄红色"] if change == "早安" else [])


def test_change_after_platform_call_is_not_rollback_or_retry():
    with fake_door(AutoDoor) as (d, mp):
        d.operator_says("托管模式 全自动")
        execute = d.platform.execute

        def changed(*args):
            result = execute(*args)
            d.relay.say(HER, "佣金改成25%")
            return result
        mp.setattr(d.platform, "execute", changed)
        d.client.replies += [rep("", ("propose_platform_action", {"rate": 20})), rep("列好")]
        d.now_look()
        assert d.item()["state"] == "proposed" and not d.platform.ran
        d.operator_says("执行 5001")
        assert d.item()["state"] == "unknown" and "已提交，正在核实" in d.item()["result"]
        d.operator_says("执行 5001")
        assert len(d.platform.ran) == 1


def test_gap_recovery_restart_and_quarantine():
    from agent_wechat_support import ADMIN
    with fake_door() as (d, _):
        d.propose()
        d.relay.event(GROUP)
        d.relay.last += 2
        d.operator_says("执行 5001")
        assert d.w.state["gaps"] == [[2, 3, "unverified"]]
        assert d.w.state["recovery_seen"][-1][1] and not d.relay.sends_to(HER)
        close_watcher(d.w)
        d.restart()
        d.step()
        assert d.w.state["received"] == 2 and not d.relay.sends_to(HER)
        assert d.w.state["admin"]["ref"] == ADMIN


def test_replaced_source_restarts_even_with_higher_ids():
    with fake_door() as (d, _):
        d.relay.event(GROUP)
        d.step()
        d.relay.source_id = "b" * 32
        d.relay.events.clear()
        d.relay.last = 0
        d.relay.event(HER)
        d.relay.event(OTHER)
        d.step()
        assert d.w.state["recovery"] and d.w.state["received"] == 2
        assert HER in d.w.state["pending"] and OTHER in d.w.state["pending"]
        d.step()
        assert d.w.state["received"] == 2


def test_legacy_gateway_and_corruption_do_not_boot_as_new():
    with fake_door() as (d, _):
        close_watcher(d.w)
        d.w.path.write_text("{", encoding="utf-8")
        d.restart()
        assert d.w.state["recovery"] == "状态损坏"
        d.relay.event(HER)
        d.step()
        assert HER in d.w.state["pending"] and not d.client.calls
    with fake_door() as (d, _):
        d.relay.source_id = ""
        d.propose()
        d.operator_says("执行 5001")
        assert "旧网关" in d.w.state["recovery"] and not d.relay.sends_to(HER)


def test_received_page_survives_crash_before_json(monkeypatch):
    with fake_door() as (d, _):
        d.relay.event(HER)
        with monkeypatch.context() as mp:
            mp.setattr(d.w, "_event", lambda e: pytest.fail("模拟断电"))
            with pytest.raises(pytest.fail.Exception):
                d.step()
        d.relay.events.clear()
        d.relay.first = 2
        d.relay.flags["dropped"] = True
        close_watcher(d.w)
        d.restart()
        d.step()
        assert d.w.state["received"] == 1 and HER in d.w.state["pending"]


def test_quiet_risk_is_durable_and_escalation_is_new():
    with fake_door(pipeline=True) as (d, mp):
        ship(d)
        d.p.reply("排期", (1, "2026-12-19"))
        messages = []
        mp.setattr(d.w, "tell", messages.append)
        with mp.context() as quiet:
            quiet.setattr(d.p, "paused", lambda: True)
            d.p.reads.issues = ["A 可售 2"]
            d.p.check(d.book.get(1))
            assert not messages
        d.p.flush_alerts()
        for n in (1, 0, 0):
            d.p.reads.issues = [f"A 可售 {n}"]
            d.p.check(d.book.get(1))
        assert len(messages) == 2 and "可售 0" in messages[-1]


def test_revised_scene_net_counted_once():
    with fake_door(pipeline=True) as (d, _):
        ship(d)
        d.p.reply("下播", (1, ""))
        d.p.reply("复盘", (1, "2000 100"))
        d.p.reply("结案", (1, ""))
        d.clock.advance(86400)
        for _ in range(2):
            d.p.reply("复盘", (1, "3500 100"))
        assert [r[0] for r in d.book.db.execute("SELECT net FROM scene_revisions ORDER BY rowid")] == [2000, 3500]
        assert "3,500.00（1/1" in d.p.report("evening")


def test_offline_reconciliation_stales_old_approvals_and_never_restores_auto():
    from tools.agent_recovery import review
    with fake_door(AutoDoor) as (d, _):
        d.operator_says("托管模式 全自动")
        d.propose(text="旧版消息")
        d.relay.last += 2
        d.operator_says("执行 5001")
        close_watcher(d.w)
        home = Path(d.settings.agent_home).parent
        before = review(home)
        assert before["source_known"] and before["would_invalidate"] == 1 and before["would_cancel"] == 0
        assert before["approvals"] and before["review"] == [[5001, 1, "proposed"]]
        with pytest.raises(ValueError, match="重新核对"):
            review(home, "0" * 64)
        after = review(home, before["token"])
        assert after["items"] == {"stale": 1} and not after["reason"]
        assert set(after["trust"].values()) == {"manual"}
        d.restart()
        d.step()
        assert d.w.state["autonomy"]["mode"] == "manual" and not d.relay.sends_to(HER)


def test_loss_of_state_and_unverified_gap_between_pages():
    with fake_door() as (d, _):
        for _ in range(200):
            d.relay.event(GROUP)
        d.relay.last += 3
        d.relay.event(HER)
        d.step()
        assert d.w.state["received"] == 201 and [201, 203, "unverified"] in d.w.state["gaps"]
        close_watcher(d.w)
        d.w.path.unlink()
        assert "缺失" in watch._source_problem(d.relay.source_id, d.w.path)
        assert not d.w.path.exists()
        d.restart()
        assert d.w.state["recovery"] == "状态文件丢失"
        d.step()
        assert d.w.state["received"] == 201 and not d.client.calls


def test_memory_legacy_identity_and_effective_window(tmp_path):
    import sqlite3
    from contextlib import closing
    s = SimpleNamespace(agent_home=tmp_path, config={})
    with closing(sqlite3.connect(tmp_path / "memory.db")) as db, db:
        db.executescript(memory.SCHEMA)
        db.execute("INSERT INTO memories(id,created,kind,rule,tags,evidence,expires_at,fingerprint,state,reviewed_at) "
                   "VALUES(42,?,'brand_policy','全场到手价 19.9 元',?,'模拟',?,'legacy','active',?)",
                   (NOW-1, json.dumps(["活动"]), NOW+5000, NOW))
    for _ in range(2):
        mem = memory.Memory(s, clock=lambda: NOW)
        row, = mem.rows("active")
        assert row["id"] == 42 and row["reviewed_at"] == NOW and "请复核" in memory.describe(row)
    n = mem.suggest("brand_policy", "全场到手价 199 元", ["活动"], "模拟", starts_at=NOW+100, expires_at=NOW+200)
    desc = memory.describe(mem.rows("pending_review")[0])
    assert "替代 M42" in desc and "19.9 元" in desc and "199 元" in desc
    assert mem.review("记住", [n]) == [n]
    for elapsed, expected in [(50, [42]), (100, [n]), (201, [])]:
        reopened = memory.Memory(s, clock=lambda: NOW+elapsed)
        assert [r["id"] for r in reopened.rows("active")] == expected


def test_code_and_service_name_must_agree():
    from tools.assistant.assist import service_problem
    cfg = {"jst_logistics": ["SF", "SF.DIANSHNAG", "ZTO"]}
    assert service_problem("SF", cfg, ("SF", "顺丰速运电商"))
    assert service_problem("SF", cfg, ("ZTO", "顺丰配送"))
    assert not service_problem("SF.DIANSHNAG", cfg, ("SF.DIANSHNAG", "顺丰速运电商"))
    code = "SF.DIANSHNAG"
    reported = (code, "顺丰速运_电商")
    assert not service_problem(code, cfg, reported)
    assert service_problem(code, {"jst_logistics": ["SF", "ZTO"]}, reported)
    assert service_problem("SF", cfg, ("SF", reported[1]))
    assert service_problem(code, cfg, ("SF", reported[1]))
    for other in ("顺丰配送", "顺丰速运_电商特快", "顺丰速运电商退货", "顺丰速运", "", None):
        assert service_problem(code, cfg, (code, other))


def test_unread_owner_change_stops_claim():
    with fake_door() as (d, _):
        d.propose()
        d.relay.say(ADMIN, "刚才那款先别寄", who="店主")
        d.w.admin_dirty = True
        got = d.proposals.operator_line("x1", "执行 5001")
        assert "未核实" in got.text and not d.relay.sends_to(HER)


@pytest.mark.parametrize("changed", [False, True])
def test_operator_reads_own_chat_then_quotes_item_one(changed):
    with fake_door() as (d, _):
        d.registry.get("chat_read").run = lambda ctx, args: ToolResult(f"店主（私聊，ref {ADMIN}）", untrusted=True)
        d.client.replies += [rep("", ("chat_read", {"target": ADMIN})),
                             rep("", ("propose_wechat_send", {"chat": HER, "text": "很高兴认识你"})), rep("已列")]
        d.operator_says("给新加的好友起草开场白")
        session = d.w._operator()
        assert ADMIN not in session.ctx.input_versions
        assert req.reading(d.proposals, session.ctx, d.relay.chats[ADMIN]["name"]) is None
        assert set(json.loads(d.proposals._q("SELECT evidence FROM item_inputs")[0][0])) == {"owner", HER}
        quote = CARD_MARK + "\n" + d.proposals.card(session.id, session.ctx.turn)
        assert watch._quoted_card(quote) == 5001 and not d.relay.sends_to(HER)
        if changed:
            d.relay.say(HER, "先别发了")
        d.operator_says("执行 1", quote=quote)
        assert d.relay.sends_to(HER) == ([] if changed else ["很高兴认识你"]), d.told()
        assert d.item()["state"] == ("stale" if changed else "done")


def test_owner_identity_refresh_and_legacy_card_lock():
    with fake_door() as (d, _):
        book = d.proposals
        assert book._admin_ref == ADMIN
        d.propose()
        item = d.item()
        evidence = {ADMIN: req.capture(book, ADMIN), HER: req.capture(book, HER)}
        book._q("UPDATE item_inputs SET evidence=?", json.dumps(evidence))
        d.relay.say(ADMIN, "执行 1", who="店主")
        assert req.CHANGED in req.check(book, item)  # No owner version: keep the original check.
        evidence["owner"] = [req.version(book._db, "owner"), None]
        book._q("UPDATE item_inputs SET evidence=?", json.dumps(evidence))
        assert not req.check(book, item)
        assert set(item["checked"]) == {"owner", HER}
        req.observe(book._db, ADMIN)
        assert req.locked(book._db, item)
        req.observe_owner(book._db, {"kind": "text", "text": "先别发"})
        assert not req.locked(book._db, item)
        assert req.CHANGED in req.check(book, item)
        for ref in (OTHER, ""):
            d.relay.admin_ref = ref
            d.clock.advance(watch.HEALTH_EVERY_SEC + 1)
            d.w._admin_check()
            assert book._admin_ref == d.w.admin_ref == ref


def test_filing_strips_raw_owner_without_rebasing_the_turn():
    with fake_door() as (d, _):
        ctx = d.w._operator().ctx
        ctx.input_versions = {"owner": [0, None], ADMIN: [0, None]}
        req.observe_owner(d.proposals._db, {"kind": "text", "text": "先别发"})
        d.proposals.propose(ctx, "send", "回复", ["你好"], {"ref": HER, "messages": ["你好"]})
        saved = json.loads(d.proposals._q("SELECT evidence FROM item_inputs")[0][0])
        assert set(saved) == {"owner", HER} and saved["owner"] == [0, None]
        assert req.CHANGED in req.check(d.proposals, d.item())


@pytest.mark.parametrize("words,approval,caption,order_ok,send_ok", [
    ("全对", "批准", "", True, True), ("确认无误", "批准", "", True, True),
    ("全对，改一下话术", "批准", "", True, False), ("只改回复", "批准", "", True, False),
    ("全对，改一下话术", "执行 5001", "", True, False),
    ("全对，改一下话术", "执行 5001", "测试达人", True, False),
    ("全对，换成蓝色", "批准", "", False, False), ("确认无误，先别发", "批准", "", False, False),
    ("全对，换成蓝色", "执行 5001", "", False, False),
    ("全对，换成蓝色", "执行 5001", "小美测试", False, False),
])
def test_quoted_photo_reply_then_approval(words, approval, caption, order_ok, send_ok):
    from test_agent_p12_picks import SAMPLE, picks
    with fake_door(AutoDoor) as (d, _):
        d.client.replies += [rep("", ("propose_sample_order", {}))]
        reply(d, text="这批已安排")
        d.now_look()
        d.clock.advance(1)
        picks.remember(d.w.state, picks.clean_map(SAMPLE), chat_ref=HER, now=d.clock())
        sheet = d.w.state["pending_picks"][-1]
        d.client.replies.append(rep("收到"))
        d.operator_says(words, quote=caption + "对图单 #" + sheet["id"])
        if words == "全对":
            assert d.w.state["pending_picks"][-1]["done"]
        assert not d.order.ran and not d.relay.sends_to(HER)
        d.operator_says(approval)
        assert len(d.order.ran) == int(order_ok), d.told()
        assert d.relay.sends_to(HER) == (["这批已安排"] if send_ok else []), d.told()
        assert d.item(n=1)["state"] == ("done" if order_ok else "stale")
        if order_ok:
            assert d.item(n=2)["state"] == ("done" if send_ok else "stale")


def test_photo_exception_rejects_attachments_and_mixed_batches():
    with fake_door() as (d, _):
        db = d.proposals._db
        ack = dict(kind="text", text="全对", quote="对图单 #1234abcd")
        for extra in (dict(has_image=True), dict(image="x"), dict(files=["x"]), dict(file="x"),
                      dict(record={}), dict(batch=[ack, dict(kind="text", text="再加一顶")])):
            old = req.version(db, "owner")
            req.observe_owner(db, dict(ack, **extra))
            assert not req.only_wording(db, old, old + 1), extra


@pytest.mark.parametrize("case", ["bare", "quoted_image", "other_chat", "non_sheet", "rewrite_then_ack", "standalone"])
def test_photo_confirmation_scope(case):
    from test_agent_p12_picks import SAMPLE, picks
    with fake_door(AutoDoor) as (d, _):
        if case != "standalone":
            d.client.replies.append(rep("", ("propose_sample_order", {})))
        reply(d, text="你好")
        d.now_look()
        d.clock.advance(1)
        if case == "rewrite_then_ack":
            req.observe_owner(d.proposals._db, {"kind": "text", "text": "改话术"})
        quote = {}
        if case == "other_chat":
            pid = picks.remember(d.w.state, picks.clean_map(SAMPLE), chat_ref=OTHER, now=d.clock())
            quote = {"quote": "对图单 #" + pid}
        elif case == "quoted_image":
            pid = picks.remember(d.w.state, picks.clean_map(SAMPLE), chat_ref=HER, now=d.clock(), sheet="sheet.jpg")
            assert picks.delivered(d.w.state, {"files": ["sheet.jpg"], "text": pid}, ADMIN, d.clock())
            d.w.state["pending_picks"][-1]["receipt"]["image_id"] = "9002"
            quote = {"quote": "[消息]", "quoted_kind": "image", "quoted_server_id": "9002"}
        elif case == "non_sheet":
            quote = {"quote": "另一个问题"}
        d.client.replies.append(rep("收到"))
        d.operator_says("全对", **quote)
        assert not d.order.ran and not d.relay.sends_to(HER)
        if case != "standalone":
            assert req.CHANGED in req.check(d.proposals, d.item(n=2))  # No automatic release.
        d.operator_says("批准")
        assert len(d.order.ran) == int(case in ("bare", "quoted_image", "rewrite_then_ack"))
        assert d.relay.sends_to(HER) == (["你好"] if case in ("bare", "quoted_image") else [])


def test_chat_read_binds_operator_proposal_to_creator_message():
    with fake_door() as (d, _):
        d.client.replies += [rep("", ("chat_read", {"target": OTHER})),
                             rep("", ("propose_wechat_send", {"chat": HER, "text": "按原清单准备"})), rep("已列")]
        d.operator_says("查聊天准备回复")
        assert len(d.proposals.waiting()) == 1
        d.relay.say(OTHER, "改成蓝色")
        d.operator_says("执行 5001")
        assert not d.relay.sends_to(HER) and "需求已变" in d.told()[-1]


def test_commission_hard_limit_and_unverified_terms(tmp_path):
    from src.agent.base import ToolError
    settings_ = SimpleNamespace(agent_home=tmp_path)
    ctx = SimpleNamespace(settings=settings_)
    issues = critic.words_issues({"1": "佣金 31% 活动叠加、最低价及退差"}, settings.critic_of(settings_))
    assert {i["code"] for i in issues} == {"commission_limit", "terms"}
    verdict = critic._verdict("pptx", "demo", "demo", "", issues, [], "")
    assert critic.save(settings_, verdict, ["a"*64])
    with pytest.raises(ToolError, match="硬上限"):
        critic.gate(ctx, [{"path": "outbox/demo.pptx", "sha256": "a"*64}])


def test_fixture_releases_all_sqlite_handles_before_windows_cleanup():
    import sqlite3

    with fake_door(pipeline=True) as (door, _):
        w = door.w
        held = [w.proposals._db, w.sched._db, w.ops_store._db, w.pipeline.db]
        for db in held:
            db.execute("SELECT 1")
    # On POSIX an open database can be unlinked. Keep strong references and check the handles directly.
    for db in held:
        with pytest.raises(sqlite3.ProgrammingError, match="closed"):
            db.execute("SELECT 1")


@pytest.mark.parametrize("words,kind,safe", [
    ("你修改群名为“ACE7CN x 测试”", "system", True), ("甲邀请乙加入了群聊", "system", True),
    ("甲拍了拍我", "system", True), ("甲撤回了一条消息", "system", False),
    ("好滴✌", "text", True), ("收到宝", "text", True), ("[表情]", "other", True),
    ("好的，不过换黑色", "text", False), ("收到，先别发", "text", False), ("[图片]", "image", False),
    ("OK 2", "text", False), ("等一下", "text", False), ("谢谢", "file", False),
])
def test_only_courtesies_leave_the_card_valid(words, kind, safe):
    with fake_door() as (d, _):
        d.propose(text="寄红色")
        old = watch.req.version(d.proposals._db, HER)
        d.relay.say(HER, words, kind=kind, at=int(d.clock()))
        d.relay.event(HER, "system" if kind == "system" else "other", at=d.clock())
        d.operator_says("执行 5001")
        assert d.relay.sends_to(HER) == (["寄红色"] if safe else [])
        assert (watch.req.version(d.proposals._db, HER) == old) == safe
        if not safe:
            assert "需求已变" in d.told()[-1]


def test_attachment_or_quote_is_not_polite_even_with_ok():
    for evidence in (dict(quote=""), dict(quoted_server_id="42"), dict(has_image=True), dict(files=["x"]),
                     dict(link="https://example.com"), dict(record={"id": "x"})):
        assert not watch.req.greeting(dict(kind="text", text="ok", **evidence))

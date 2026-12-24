"""Scripted model, isolated phone ledger, real CLI and a loopback-only fake gateway."""

import json
import re
import sqlite3
from dataclasses import FrozenInstanceError
from pathlib import Path

import pytest

from agent_wechat_support import GROUP, HER, OTHER, PNG
from src.agent import assist, requirements as req, settings
from src.agent.base import Ctx
from src.agent.loop import Session
from src.agent.tools import assist_tools
from src.agent.wechat import RelayError
from test_agent_loop import rep
from test_agent_p19 import fake_door
from test_agent_watch import T0


@pytest.fixture
def door(monkeypatch):
    for key in ("RELAY_URL", "RELAY_TOKEN"):
        monkeypatch.delenv(key, raising=False)
    with fake_door() as (d, mp):
        # Keep the other stand-ins, use the native reader, including its real CLI on explicit reads.
        native = next(spec for spec in assist_tools.specs() if spec.name == "chat_read")
        mp.setattr(d.registry.get("chat_read"), "run", native.tool().run)
        d.relay.log.clear()
        d.cli = []
        run = assist.run

        def counted(settings, workspace, argv, **kw):
            d.cli.append(argv)
            assert argv[0] == "chat"
            return run(settings, workspace, argv, **kw)

        mp.setattr(assist, "run", counted)
        d.sessions = []
        turn = Session.turn

        def capture(session, *a, **kw):
            d.sessions.append(session)
            return turn(session, *a, **kw)

        mp.setattr(Session, "turn", capture)
        yield d


def reads(d):
    return d.relay.log.count(("GET", "/relay/chat"))


@pytest.mark.parametrize("reuse, expected", [(False, (4, 1)), (True, (1, 0))])
def test_to_first_model_request(door, monkeypatch, reuse, expected):
    d = door
    d.settings.reuse_chat_snapshot = reuse
    d.relay.say(HER, "在吗")
    d.client.replies.append(rep("不用做什么"))
    asked, chat = [], d.client.chat

    def count(*args, **kw):
        asked.append((reads(d), len(d.cli)))
        return chat(*args, **kw)

    monkeypatch.setattr(d.client, "chat", count)
    d.w.run(HER, {"since": T0})
    assert asked == [expected]
    assert "「某某」: 在吗" in d.first_text()
    assert d.sessions[0].ctx.input_versions[HER][1]


def test_windows_pipe_and_prefetch_have_identical_chat_lines(tmp_path, monkeypatch):
    reader = next(s for s in assist_tools.specs() if s.name == "chat_read").tool().run
    args = {"target": GROUP, "last": 20}
    header = json.dumps({"covers": [], "ref": GROUP})
    body = "标题\n\n抖音号: sample_123\n引用：〈手机1〉"
    rendered = header + "\n" + body
    wire = (rendered + "\n").replace("\n", "\r\n").encode("utf-8")
    monkeypatch.setattr(assist, "run", lambda *a, **kw: (0, assist._text(wire), ""))
    cli, local = Ctx(None, "cli", tmp_path), Ctx(None, "local", tmp_path)
    result = reader(cli, args)
    assert result == reader.prefetched(local, args, rendered)
    assert result.text == body and result.untrusted
    assert cli.known == local.known == {"sample_123"}


def test_masking_provenance_and_cli_compatibility(door):
    d = door
    d.settings.readonly_browser = {"allowed_domains": ["example.invalid"]}
    env = d.settings.workspace / "names.env"
    env.write_text("PRM_GROUP_WITH=测试甲\nPRM_BOSS_CALL=老板\nPRM_GROUP_OURS=测试乙\n", encoding="utf-8")
    (d.settings.home / "assistant.json").write_text(json.dumps({"bot_env": env.name}), encoding="utf-8")
    phone, document = "138" "0013" "8000", "110101" "19900101" "123X"
    d.relay.say(GROUP, "抖音号: creator_abc，UID 987654321 https://example.invalid/inbox", who="测试乙",
                quoted_preview="测试甲的答复，微信号 ABCdef123", quote="原始引用")
    d.relay.say(GROUP, "[聊天记录]", who="测试甲", record={"entries": [
        {"who": "测试乙", "text": "电话 " + phone, "record": {"entries": [
            {"who": "测试甲", "text": "证件 " + document + " 〈手机9〉"}]}}], "count": 2})
    d.client.replies.append(rep("不用做什么"))
    d.w.run(GROUP, {"since": T0})
    ctx = d.sessions[0].ctx
    assert reads(d) == 1 and not d.cli
    assert GROUP in ctx.screenshot_reads and "creator_abc" in ctx.known and "987654321" not in ctx.known
    assert "https://example.invalid/inbox" in ctx.read_links
    text = ctx.cooperation_chat
    assert all(s in text for s in ("引用：老板的答复", "「我们的同事」", "〈手机1〉", "1101**********123X",
                                   "[原文:手机9]", "共 2 条", "…4321"))
    assert not any(s in text for s in ("测试甲", "测试乙", document, phone, "ABCdef123", "987654321"))
    ledger = d.settings.home / "assistant" / "numbers.json"
    record = json.loads(ledger.read_text(encoding="utf-8"))["tokens"]["〈手机1〉"]
    assert record["value"] == phone and record["seen"][0]["via"] == "老板"
    assert document not in ledger.read_text(encoding="utf-8")
    cli_ctx = Ctx(d.settings, "cli", d.settings.workspace)
    cli = d.registry.call(cli_ctx, "chat_read", {"target": GROUP, "last": 20})
    assert not cli.error and cli.untrusted and cli_ctx.known == ctx.known
    assert re.sub("编号 [0-9a-f]{8}", "编号", cli.text) == re.sub("编号 [0-9a-f]{8}", "编号", text)


def test_boss_from_read_only_verified_database(door):
    d = door
    home, workspace = d.settings.home, d.settings.workspace
    path = workspace / "fake.db"
    db = sqlite3.connect(path)
    try:
        with db:
            db.executescript("""
                CREATE TABLE parties(id INTEGER PRIMARY KEY AUTOINCREMENT);
                CREATE TABLE prm_meta(key TEXT, value TEXT);
                INSERT INTO prm_meta VALUES ('db_id','fake');
                CREATE TABLE boss_groups(boss TEXT);
            """)
            db.execute("INSERT INTO boss_groups VALUES (?)", (json.dumps([{"name": "某老板原名"}]),))
    finally:
        db.close()
    (workspace / "kb").mkdir(exist_ok=True)
    (workspace / ".prm_db").write_text("fake", encoding="utf-8")
    (workspace / ".env").write_text("PRM_GROUP_OURS=测试同事\n", encoding="utf-8")
    (home / "assistant.json").write_text(json.dumps({"bot_db": path.name}), encoding="utf-8")
    (home / "config.json").write_text(json.dumps({"prm_workspace": "."}), encoding="utf-8")
    title = "某老板原名 测试同事 " + "138" + "0013" + "8000"
    d.relay.chats[GROUP]["name"] = title
    d.relay.say(GROUP, "某老板原名您好", who="某老板原名")
    d.client.replies.append(rep("不用做什么"))
    d.w.run(GROUP, {"since": T0})
    assert reads(d) == 1 and not d.cli and "「老板」: 老板您好" in d.first_text()
    assert all(value not in d.first_text() for value in title.split())
    assert "老板 我们的同事" in d.first_text()
    assert d.sessions[0].ctx.focus_name == title


def test_twenty_visible_thirty_for_evidence_and_no_stale_explicit_read(door):
    d = door
    d.relay.say(HER, "别发了", at=T0-22)
    for i in range(21):
        d.relay.say(HER, "收到", at=T0-20+i)
    d.client.replies.append(rep("不用做什么"))
    d.w.run(HER, {"since": T0})
    ctx = d.sessions[0].ctx
    assert "别发了" not in d.first_text() and "最近 20 条" in d.first_text()
    assert f"--before {T0-19}" in d.first_text()
    old = ctx.input_versions[HER]
    assert reads(d) == 1 and old[1][1] == 21
    assert old == req.capture(d.proposals, HER)
    d.relay.say(HER, "补充消息")
    for opts in ({}, {"before": T0+10}):
        out = d.registry.call(ctx, "chat_read", {"target": HER, **opts})
        assert "补充消息" in out.text
    assert len(d.cli) == 2 and "--before" in d.cli[1] and reads(d) == 4


def test_images_card_and_quotes_fetch_each_identity_once(door, monkeypatch):
    d = door
    original = d.relay.say(HER, "[图片]", kind="image")
    d.relay.images[HER, original["id"]] = (PNG, "image/png", "original")
    d.relay.say(HER, "看这个", quoted_kind="image", quoted_image_id=original["id"])
    card = {"title": "顺丰速运", "courier": True, "has_card_image": True}
    ident = d.relay.say(HER, "[卡片]", card=card)["id"]
    d.relay.say(HER, "已退", quoted_card=card, quoted_image_id=ident)
    d.relay.say(HER, "[卡片]", card=dict(card, xml_waybills=["SF12345678901"]))
    d.relay.say(HER, "封面图：图片/1.jpg")
    route = d.relay.route

    def fake(method, path, query, body):
        if path == "/relay/image":
            assert query == {"ref": [HER], "kind": ["card"], "id": [ident]}
            return 200, None, PNG + b"cover", [("Content-Type", "image/png")]
        return route(method, path, query, body)

    monkeypatch.setattr(d.relay, "route", fake)
    d.client.replies.extend([rep("不用做什么"), rep("不用做什么")])
    d.w.run(HER, {"since": T0})
    assert reads(d) == 1 and not d.cli
    assert d.relay.log.count(("GET", "/relay/image")) == d.relay.log.count(("GET", "/relay/chat/image")) == 1
    assert "引用图片：" in d.first_text() and "引用卡片" in d.first_text() and "SF12345678901" in d.first_text()
    [cover] = [b for b in d.client.calls[0]["messages"][0]["content"] if b["type"] == "image"]
    assert Path(cover["path"]).read_bytes() == PNG + b"cover"
    d.relay.images[HER, original["id"]] = (b"thumb", "image/png", "thumbnail")
    d.w.run(HER, {"since": T0})
    assert "已找回这条消息的原图" in d.first_text(1)
    assert reads(d) == 2 and not d.cli


def test_escalation_takes_new_snapshot(door, monkeypatch):
    d = door
    d.relay.say(GROUP, "黑色还有货吗")
    d.client.replies.extend([rep("", ("compare_sheet", {})), rep("不用做什么")])
    chat = d.client.chat

    def change(*args, **kw):
        response = chat(*args, **kw)
        if len(d.client.calls) == 1:
            d.relay.say(GROUP, "等等，先别发了")
            d.relay.chats[GROUP]["name"] = "测试新群名 " + "138" + "0013" + "8000"
        return response

    monkeypatch.setattr(d.client, "chat", change)
    d.w.run(GROUP, {"since": T0})
    assert reads(d) == 2 and not d.cli
    assert "先别发了" not in d.first_text() and "先别发了" in d.first_text(1)
    title = d.relay.chats[GROUP]["name"]
    assert d.sessions[1].ctx.focus_name == title and "测试新群名" in d.first_text(1)
    assert title.split()[-1] not in d.first_text(1)
    assert d.sessions[0].ctx.input_versions[GROUP] != d.sessions[1].ctx.input_versions[GROUP]


def test_approval_and_target_verification_always_see_new_data(door):
    d = door
    d.relay.say(GROUP, "尺码多大")
    d.client.replies.extend([rep("", ("propose_wechat_send", {"chat": GROUP, "text": "我核对一下"})), rep("待确认")])
    d.w.run(GROUP, {"since": T0})
    item = d.item()
    assert item["state"] == "proposed"
    before = reads(d)
    d.relay.say(GROUP, "请先不要寄")
    assert req.CHANGED in req.check(d.proposals, item)
    assert reads(d) == before + 1
    d.relay.chats[GROUP]["name"] = "另一个群"
    kind = d.proposals.kinds["send"]
    assert "改名" in kind.verify(item["payload"])
    after_verify = reads(d)
    assert after_verify > before + 1
    d.relay.chats[GROUP]["name"] = "再改一个名字"
    assert "再改一个名字" in kind.guard(item)
    assert reads(d) > after_verify and not d.relay.sends_to(GROUP)


def test_snapshot_is_immutable_and_bound_before_racing_event(door, monkeypatch):
    d = door
    d.relay.say(HER, "私密测试文字")
    db = d.proposals._db
    rev = req.version(db, HER)
    chat = d.w.relay.chat

    def racing(ref, last):
        result = chat(ref, last)
        with d.proposals._mutex, db:
            req.observe(db, ref)
        return result

    monkeypatch.setattr(d.w.relay, "chat", racing)
    snap = req.ChatSnapshot.read(d.proposals, d.w.relay, HER)
    snap.page()["lines"].clear()
    with pytest.raises(FrozenInstanceError):
        snap.rev = 99
    seen = {}
    value = req.capture(d.proposals, HER, observe_page=seen.update, prefetched_page=snap)
    assert value[0] == rev and req.version(db, HER) == rev + 1
    assert seen["lines"][0]["text"] == "私密测试文字" and "私密测试文字" not in repr(snap)
    assert req.capture(d.proposals, OTHER, prefetched_page=snap)[1] is None
    assert reads(d) == 1


@pytest.mark.parametrize("status", [403, 404, 429, 503])
def test_forbidden_removed_or_retry_queued(door, status):
    d = door
    pending = d.w.state["pending"][HER] = {"since": T0}
    d.relay.reject["/relay/chat"] = (status, {})
    if status == 429:
        d.relay.too_many = 2
    d.w.run(HER, pending)
    assert not d.client.calls and not d.cli
    if status in (403, 404):
        assert HER not in d.w.state["pending"]
    else:
        assert pending["tries"] == 1 and pending["due"] > d.clock()


def test_invalid_or_disconnected_page_never_prepares_a_turn(door, monkeypatch):
    d = door
    monkeypatch.setattr(d.w.relay, "chat", lambda *_: {"chat": {"ref": OTHER}, "lines": []})
    with pytest.raises(RelayError):
        d.w.run(HER, {"since": T0})
    assert not d.client.calls and not d.cli


def test_config_rejects_non_boolean(door):
    d = door
    path = d.settings.config_file
    path.write_text(json.dumps({"agent": {"reuse_chat_snapshot": "yes"}}), encoding="utf-8")
    with pytest.raises(settings.SettingsError, match="reuse_chat_snapshot"):
        settings.load(path)

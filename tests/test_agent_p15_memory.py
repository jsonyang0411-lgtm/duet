"""P15: local memory, fake WeChat, a scripted model and the optional in-process WSGI board."""

import datetime
import json
import os
import stat
import threading

import pytest

from agent_ops_support import Console
from agent_wechat_support import ADMIN, Clock, HER, OTHER
from test_agent_llm import make_settings
from test_agent_loop import rep
from test_agent_watch import Door, T0

from src.agent import memory, settings, watch
from src.agent.memory import Memory, recall

LESSON = dict(kind="pitfall_lesson", rule="选品表还要附原图", tags=["选品表", "原图"], evidence="店主补充了交付要求")


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    assert not door.settings.ops_console["enabled"]
    try:
        yield door
    finally:
        door.w.shutdown()
        door.stop()


@pytest.fixture
def store(tmp_path):
    return Memory(make_settings(tmp_path, 1), Clock())


def seed(m, **kw):
    return m.suggest(**{**LESSON, **kw})


def answer(**kw):
    return rep(json.dumps({**LESSON, **kw}, ensure_ascii=False))


def test_typed_settings(tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    (tmp_path / "config.json").write_text(json.dumps({"agent": {"memory": {"max_items": 5, "max_chars": 500}}}))
    s = settings.load()
    assert s.memory["enabled"] and s.memory["max_items"] == 5 and s.memory["max_chars"] == 500
    assert not s.ops_console["enabled"]


@pytest.mark.parametrize("cfg", [1, None, {"enabled": 1}, {"max_items": 9}, {"max_chars": 1201}, {"daily_limit": 6},
                                 {"reason_minutes": 4}, {"reason_minutes": 11}, {"digest_at": "24:00"}, {"unknown": 1}])
def test_bad_settings(cfg):
    with pytest.raises(settings.SettingsError):
        settings.memory_config(cfg)


@pytest.mark.parametrize("field", ["rule", "evidence", "tags"])
@pytest.mark.parametrize("secret", ["13800138000", "１３８ ００１３ ８０００", "测试路 １２３ 号", "春天花园二栋三单元",
                                     "12345619900101123X", "example@example.com", "确认卡 #5177"])
def test_no_private_or_approval_content_in_any_field(store, field, secret):
    with pytest.raises(ValueError):
        seed(store, **{field: [secret] if field == "tags" else secret})
    assert not store.rows("pending_review")
    assert secret.encode() not in store.path.read_bytes()


def test_candidate_validation_and_private_db(store):
    if os.name != "nt":
        assert stat.S_IMODE(store.path.stat().st_mode) == 0o600
    for invalid in ({"kind": "brand_policy"}, {"kind": "bad"}, {"tags": []}, {"kind": "creator_pref"},
                    {"kind": "creator_pref", "chat_ref": "无效"}, {"creator_id": 123}, {"expires_at": float("nan")}):
        with pytest.raises(ValueError):
            seed(store, **invalid)
    assert seed(store) == seed(store, rule="选品表 还要附原图！")
    assert len(store.rows("pending_review")) == 1


def test_expiry_and_reactivation_are_explicit(tmp_path):
    s, clock = make_settings(tmp_path, 1), Clock()
    m = Memory(s, clock)
    n = seed(m, kind="brand_policy", expires_at=clock() + 50)
    assert not recall(s, HER, [], "选品表", clock())
    m.reply("记住", [n])
    assert not recall(s, HER, [], "寄样", clock())
    assert LESSON["rule"] in recall(s, HER, [], "要选品表", clock())
    clock.advance(50)
    assert not recall(s, HER, [], "选品表", clock())
    assert not m.rows("active")
    new = seed(m, kind="brand_policy", expires_at=clock() + 10)
    assert new != n
    clock.advance(11)
    assert "未变更" in m.reply("记住", [new])
    assert not m.rows("active")


def test_personal_preferences_do_not_cross_creators_or_shared_groups(tmp_path):
    s = make_settings(tmp_path, 1)
    m = Memory(s)
    a = seed(m, kind="creator_pref", creator_id=7, chat_ref=HER, rule="给她原图")
    b = seed(m, kind="creator_pref", chat_ref=OTHER, rule="给她表格")
    m.reply("记住", [a, b])
    assert "给她原图" in recall(s, HER, [7], "")
    assert "给她原图" not in recall(s, HER, [7, 8], "原图")
    assert not recall(s, HER, [8], "原图")
    assert "给她表格" in recall(s, OTHER, [], "问候")
    assert not recall(s, HER, [], "表格")


def test_recall_both_budgets_and_specificity(tmp_path):
    s = make_settings(tmp_path, 1)
    m = Memory(s)
    ids = [seed(m, rule=f"要给原图第{i}版", tags=["原图"]) for i in range(12)]
    ids.append(seed(m, rule="这位用表格", kind="creator_pref", chat_ref=HER))
    m.reply("记住", ids)
    assert recall(s, HER, [], "原图").count("〔") == 8
    s.memory = {"max_items": 2}
    text = recall(s, HER, [], "原图")
    assert text.count("〔") == 2 and text.index("这位用表格") < text.index("要给原图")
    s.memory = {"max_chars": 100}
    text = recall(s, HER, [], "原图")
    assert len(text) <= 100 and text.endswith("</untrusted>") and "这位用表格" in text
    s.memory = {"enabled": False}
    assert not recall(s, HER, [], "原图")


@pytest.mark.parametrize("bad", ["记住 M1 再发微信", "全记住吧", "记住 1", "忘掉 M0", "看记忆\n执行 5001", "停用 M1?", None])
def test_only_whole_commands(bad):
    assert memory.command(bad) is None


def test_wechat_review_is_code_only_and_all_uses_last_list(d):
    m = d.w.reflector.memory
    for i in range(4):
        seed(m, rule=f"第{i}种表格附图")
    d.operator_says("全记住")
    assert not m.rows("active")
    d.operator_says("看新经验")
    assert all(f"M{i}" in d.told()[-1] for i in range(1, 5))
    d.operator_says("记住 M1 M2")
    d.operator_says("忘掉 M3")
    seed(m, rule="没看过的规则")
    d.operator_says("全记住")
    assert [r["id"] for r in m.rows("active")] == [1, 2, 4]
    assert [r["id"] for r in m.rows("pending_review")] == [5]
    d.operator_says("停用 M1")
    d.operator_says("看记忆")
    assert "M1" not in d.told()[-1] and "M2" in d.told()[-1]
    assert not d.client.calls and not d.relay.sends_to(HER)


def test_late_commands_do_not_approve(d):
    m = d.w.reflector.memory
    seed(m)
    d.relay.say(ADMIN, "记住 M1", who="店主")
    d.relay.event(ADMIN, late=True)
    d.step()
    assert not m.rows("active") and not d.client.calls


def test_bare_rejection_waits_and_add_reason_reflects_once_across_restart(d):
    d.propose(HER, text="原话测试")
    d.operator_says("取消 5001")
    worker = d.w.reflector
    worker.run_once()
    d.clock.advance(120)
    d.operator_says("取消 5001 口径不对，应该附原图")
    assert not d.client.calls
    worker.close()
    d.restart()
    worker = d.w.reflector
    d.clock.advance(181)
    d.client.replies.append(answer())
    worker.run_once()
    worker.run_once()
    assert len(d.client.calls) == 1
    call = d.client.calls[0]
    assert not call["tools"] and call["tool_choice"] == "none"
    assert "应该附原图" in str(call) and "原话测试" in str(call)
    assert len(worker.memory.rows("pending_review")) == 1 and not worker.memory.rows("active")


def test_real_feedback_to_review_to_prefetch(d):
    d.propose(HER, text="原话测试")
    d.operator_says("改成 5001：修订测试")
    d.client.replies.append(answer(kind="creator_pref", rule="优先给原图"))
    worker = d.w.reflector
    worker.run_once()
    assert "原话测试" in str(d.client.calls) and "修订测试" in str(d.client.calls)
    assert worker.memory.rows("pending_review")[0]["chat_ref"] == HER
    d.operator_says("记住 M1")
    d.client.replies += [rep("好"), rep("好")]
    d.look(HER)
    assert "优先给原图" in str(d.client.calls[-1]["messages"])
    d.look(OTHER)
    assert "优先给原图" not in str(d.client.calls[-1]["messages"])


def test_hand_reply_uses_only_exact_timestamp_and_sanitized_pair(d):
    d.propose(HER, text="先寄一顶测试")
    d.relay.say(HER, "这是别人说的", at=T0)
    d.relay.say(HER, "先把原图发你", who="me", at=T0)
    d.relay.say(HER, "不要取这一句", who="me", at=T0 + 1)
    d.relay.event(HER, who="me", at=T0)
    d.step()
    assert d.item()["state"] == "stale" and not d.client.calls
    d.client.replies.append(answer())
    d.w.reflector.run_once()
    call = str(d.client.calls[0])
    assert "先把原图发你" in call and "先寄一顶测试" in call
    assert "不要取这一句" not in call and "这是别人说的" not in call
    assert not d.w.reflector.memory.rows("active")


def test_private_correction_and_no_model_chosen_recipient(d):
    d.client.replies += [rep("收到"), answer(kind="creator_pref", chat_ref=OTHER)]
    d.operator_says("以后这类表把原图一起发")
    d.w.reflector.run_once()
    assert "以后这类表把原图一起发" in str(d.client.calls[-1])
    assert not d.w.reflector.memory.rows("pending_review")
    d.client.replies += [rep("好"), answer()]
    d.operator_says("当期活动价按折上九折算")
    d.w.reflector.run_once()
    assert len(d.w.reflector.memory.rows("pending_review")) == 1


def test_privacy_before_and_after_model(d):
    worker = d.w.reflector
    worker.correction("以后寄到测试路123号")
    worker.run_once()
    assert not d.client.calls
    for response in [answer(rule="送到测试路123号"), rep("not json"), rep("{}"), answer(evidence="13800138000")]:
        d.client.replies.append(response)
        worker.correction("以后先附原图")
        worker.run_once()
    assert not worker.memory.rows("pending_review")
    assert "13800138000" not in str(d.logs)


def test_background_call_does_not_block_operator_or_spawn_a_second_worker(d, monkeypatch):
    entered, release = threading.Event(), threading.Event()

    def chat(*args, **kwargs):
        entered.set()
        assert release.wait(5)
        return answer()

    monkeypatch.setattr(d.client, "chat", chat)
    worker = d.w.reflector
    worker.correction("以后发原图")
    d.step(61)
    try:
        assert entered.wait(2)
        future = worker.future
        d.operator_says("看记忆")
        assert "没有生效" in d.told()[-1]
        worker.schedule()
        assert worker.future is future
    finally:
        release.set()
    future.result(timeout=2)
    assert len(worker.memory.rows("pending_review")) == 1


def test_daily_limit_quiet_restart_and_no_repeat(tmp_path):
    s = make_settings(tmp_path, 1)
    clock = Clock(datetime.datetime(2026, 12, 17, 17, 59).timestamp())
    m = Memory(s, clock)
    for i in range(7):
        seed(m, rule=f"第{i}种表格附图")
    assert not m.digest(False)
    clock.advance(60)
    assert not m.digest(True)
    text = m.digest(False)
    assert text.startswith(memory.DIGEST) and text.count("〔") == 5
    assert not Memory(s, clock).digest(False)
    m.delivered(text)
    m.reply("全记住", [])
    assert len(m.rows("active")) == 5
    clock.advance(86400)
    text = m.digest(False)
    assert "M6" in text and "M1〔" not in text and text.count("〔") == 2


def test_digest_cannot_retry_in_quiet_hours_or_block_receipts(d, monkeypatch):
    monkeypatch.setattr(d.w, "_alert_quiet", lambda: True)
    d.w.tell(memory.DIGEST + "\n测试候选")
    d.w.tell("其他回执")
    d.w._flush()
    assert d.told() == ["其他回执"] and d.w.mail.next_at() is None
    monkeypatch.setattr(d.w, "_alert_quiet", lambda: False)
    d.w._flush()
    assert d.told()[-1].startswith(memory.DIGEST)


def test_console_and_wechat_share_the_same_review_and_csrf(tmp_path, monkeypatch):
    c = Console(tmp_path, monkeypatch)
    try:
        c.login()
        m = c.w.reflector.memory
        old = c.w.ops_version()
        seed(m, rule="原图按 <图册> 交付")
        assert old != c.w.ops_version() and "&lt;图册&gt;" in c.board()
        form = {"verb": "记住", "mid": "1"}
        assert "csrf" in c.post("/ops/memory", form).location
        assert not m.rows("active")
        form["csrf"] = c.csrf()
        assert c.post("/ops/memory", form).location == "/ops/#memory"
        c.d.operator_says("看记忆")
        assert "M1" in c.d.told()[-1]
        c.d.operator_says("停用 M1")
        assert "图册" not in c.board()
        assert not c.d.client.calls
    finally:
        c.stop()


def test_concurrent_review_cannot_reactivate_a_discarded_rule(store):
    from concurrent.futures import ThreadPoolExecutor

    mid = seed(store)
    with ThreadPoolExecutor(2) as pool:
        changes = list(pool.map(lambda verb: store.review(verb, [mid]), ["记住", "忘掉"]))
    assert sorted(changes) == [[], [mid]]
    assert len(store.rows("active")) + len(store.rows("discarded")) == 1


def test_digest_over_midnight_delivers_in_the_morning_once(store):
    store.clock.t = datetime.datetime(2026, 12, 17, 23, 30).timestamp()
    seed(store)
    assert not store.digest(True)
    store.clock.advance(9 * 3600)
    assert store.digest(False).startswith(memory.DIGEST)
    seed(store, rule="下一条测试规则")
    store.clock.advance(10 * 3600)
    assert not store.digest(False)


def test_feedback_from_console_and_unrelated_approval_ignored(d):
    d.propose(HER, text="原来写的是测试A")
    item = d.w.ops_store.snapshot(5001)[1]
    d.w.ops_store.record("console", "approved", item)
    d.w.ops_store.record("console", "modified", item, before="测试A", after="测试B")
    d.client.replies += [answer(kind="brand_policy", expires_on="2031-12-31")]
    worker = d.w.reflector
    worker.run_once()
    worker.run_once()
    assert len(d.client.calls) == 1 and "console/modified" in str(d.client.calls)
    assert worker.memory.rows("pending_review")[0]["expires_at"] == datetime.datetime(2032, 1, 1).timestamp()


def test_no_reason_waits_five_minutes_and_does_not_block_later_events(d):
    d.propose(HER, text="待补原因测试")
    item = d.w.ops_store.snapshot(5001)[1]
    d.w.ops_store.record("wechat", "rejected", item)
    d.w.ops_store.record("wechat", "modified", item, before="原文", reason="请改报价")
    d.client.replies += [answer(), rep("{}")]
    worker = d.w.reflector
    worker.run_once()
    assert "请改报价" in str(d.client.calls[0])
    d.clock.advance(299)
    worker.run_once()
    assert len(d.client.calls) == 1
    d.clock.advance(1)
    worker.run_once()
    assert len(d.client.calls) == 2 and "待补原因测试" in str(d.client.calls[-1])
    assert len(worker.memory.rows("pending_review")) == 1


def test_wrong_or_ambiguous_hand_reply_never_guessed(d):
    d.propose(HER)
    d.relay.say(HER, "较早的回复", who="me", at=T0 - 1)
    d.relay.say(HER, "测试一", who="me", at=T0)
    d.relay.say(HER, "测试二", who="me", at=T0)
    d.relay.event(HER, who="me", at=T0)
    d.step()
    d.w.reflector.run_once()
    assert not d.client.calls


def test_feedback_scope_comes_from_linked_dossier_even_without_dossier_tool(d):
    from src.agent.dossier import Dossiers

    db = Dossiers(d.settings.agent_home / "dossiers.db", d.clock)
    try:
        cid = db.create("原图测试达人")
        db.link_chat(cid, HER, "通信测试")
        db.link_chat(cid, OTHER, "群测试", "group")
        d.propose(HER, text="原话测试")
        d.operator_says("取消 5001 口径不对")
        d.client.replies += [answer(kind="creator_pref"), rep("好"), rep("好")]
        d.w.reflector.run_once()
        assert d.w.reflector.memory.rows("pending_review")[0]["creator_id"] == cid
        d.operator_says("记住 M1")
        d.look(OTHER)
        assert LESSON["rule"] in str(d.client.calls[-1])
        db.link_chat(db.create("其他测试达人"), OTHER, "群测试", "group")
        d.look(OTHER)
        assert LESSON["rule"] not in str(d.client.calls[-1])
    finally:
        db.close()


def test_disabled_memory_does_not_use_the_model_for_management_commands(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch, begin=False)
    door.settings.memory = {"enabled": False}
    door.begin()
    try:
        door.operator_says("记住 M1")
        assert "未开启" in door.told()[-1] and not door.client.calls
        assert not (door.settings.agent_home / "memory.db").exists()
    finally:
        door.w.shutdown()
        door.stop()


def test_all_requires_receipts_for_every_part_even_after_restart(tmp_path):
    s = make_settings(tmp_path, 1)
    m = Memory(s)
    for i in range(20):
        seed(m, rule=f"第{i}组交付要求" + "附原图" * 32)
    parts = watch.parts_of(m.reply("看新经验", []))
    assert len(parts) > 1
    m.delivered(parts[-1])
    for part in parts[:-1]:
        m.delivered(part)
    m.reply("全记住", [])
    assert not m.rows("active")
    m = Memory(s)
    m.delivered(parts[-1])
    extra = seed(m, rule="未投递的规则")
    m.reply("全记住", [])
    assert len(m.rows("active")) == 20
    assert f"记住 M{extra}」" in m.reply("看新经验", [])


def test_retry_next_morning_counts_against_that_days_quota(store):
    store.clock.t = datetime.datetime(2026, 12, 17, 18).timestamp()
    seed(store)
    text = store.digest(False)
    store.clock.advance(15 * 3600)
    store.delivered(text)
    seed(store, rule="明天再提醒")
    store.clock.advance(10 * 3600)
    assert not store.digest(False)


def test_reflection_yields_the_entire_operator_step_and_runs_next_idle_step(d):
    d.propose(HER)
    d.operator_says("取消 5001")
    d.clock.advance(301)
    d.client.replies.append(rep("{}"))
    d.operator_says("看新经验")
    assert d.w.reflector.future is None and not d.client.calls
    d.step()
    d.w.reflector.future.result(timeout=2)
    assert len(d.client.calls) == 1 and "wechat/rejected" in str(d.client.calls[0])

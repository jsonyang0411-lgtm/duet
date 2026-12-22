"""Real approval/claim paths with the scripted door and a private simulated launcher."""
import json
import time

import pytest

from src.agent import watch_instance as lease
from test_agent_autonomy import AutoDoor, HER, NIGHT, OK_TEXT, S, rep, reply


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = AutoDoor(tmp_path, monkeypatch)
    try:
        yield door
    finally:
        door.stop()


@pytest.fixture
def grant(tmp_path, monkeypatch):
    path = tmp_path / "owner.json"
    monkeypatch.setenv(lease.LEASE, str(path))
    monkeypatch.setattr(lease, "_instance", "worker")

    def enable(token="a", instance="worker", seconds=9):
        path.write_text(json.dumps(dict(instance=instance, token=token*32, until=lease.lease_clock()+seconds)))
    enable()
    return enable


def order(d):
    d.client.replies += [rep("", ("propose_sample_order", {}))]
    reply(d, text="老师，已安排寄样", auto_ok=False)
    d.now_look()


def test_no_grant_from_old_desktop_or_expired_or_foreign_instance(d, grant):
    grant(instance="another")
    owner_switch(d)
    assert "桌面" in d.told()[-1] and not lease.grant()
    grant(seconds=-1)
    order(d)
    assert not d.order.ran and not d.relay.sends_to(HER)
    grant()
    d.client.replies += [rep("", ("propose_platform_action", {"rate": 25})), rep("处理合作")]
    d.now_look()
    assert len(d.platform.ran) == 1 and not d.order.ran
    d.operator_says("关闭全权托管")
    assert not lease.grant()


def test_manual_preferences_preserved_and_each_step_audited(d, grant):
    d.operator_says("托管模式 手动")
    assert not lease.grant()
    grant("b")
    order(d)
    assert len(d.order.ran) == 1 and d.relay.sends_to(HER) == ["老师，已安排寄样"]
    rows = d.proposals._q("SELECT * FROM delegated_approvals ORDER BY item")
    assert [r["digest"] for r in rows] == [d.item(n=n)["digest"] for n in (1,2)]
    assert d.auto()["mode"] == "manual"
    d.operator_says("自动状态")
    assert "全权托管中" in d.told()[-1]


def test_turn_cannot_inherit_reenabled_grant(d, grant, monkeypatch):
    execute = d.order.execute

    def disable_after_first(*args):
        lease.revoke()
        grant("b")
        return execute(*args)
    monkeypatch.setattr(d.order, "execute", disable_after_first)
    order(d)
    assert len(d.order.ran) == 1 and not d.relay.sends_to(HER)
    assert d.item(n=2)["state"] == "proposed"


def test_revoke_during_final_recheck(d, grant, monkeypatch):
    begin = d.proposals._begin

    def disable(*args):
        lease.revoke()
        return begin(*args)
    monkeypatch.setattr(d.proposals, "_begin", disable)
    order(d)
    assert not d.order.ran and not d.relay.sends_to(HER)
    assert not d.proposals._q("SELECT * FROM delegated_approvals")


def test_failure_holds_followup(d, grant):
    d.order.fail = True
    order(d)
    assert len(d.order.ran) == 1 and not d.relay.sends_to(HER)


def test_operator_new_proposal(d, grant):
    d.client.replies += [rep("", ("propose_platform_action", {"rate": 25})), rep("请确认")]
    d.operator_says("给她开专属佣金")
    assert len(d.platform.ran) == 1
    assert "全权托管" in d.w._op.system()
    assert not any("请确认" in m or "确认卡 #" in m for m in d.told())


@pytest.mark.parametrize("renew", [False, True])
def test_quiet_replies_bound_to_original_grant(d, grant, renew):
    d.at(NIGHT)
    reply(d, auto_ok=False)
    d.now_look()
    row, = d.schedule()
    assert not d.relay.sends_to(HER)
    assert row["state"] == "delegated" and d.w.sched.get(row["id"])["state"] == S.PENDING
    d.at(row["deliver_at"] + 1)
    if renew:
        grant("b")
        assert not d.w.sched.claim(row["id"])
    d.step()
    assert d.relay.sends_to(HER) == ([] if renew else [OK_TEXT])
    assert d.schedule()[0]["state"] == (S.CANCELLED if renew else S.SENT)


def test_explicit_schedule_loses_permission_on_restart(d, grant):
    from test_agent_scheduler import ask
    ask(d, chat=HER)
    row, = d.schedule()
    assert d.w.sched._grant_for(row["id"]) == lease.grant()
    lease.revoke()
    d.restart()
    d.at(row["deliver_at"] + 1)
    d.step()
    assert not d.relay.sends_to(HER) and d.schedule()[0]["state"] == S.CANCELLED


def test_cooperation_checks_tools_and_does_not_hand_back_decisions(d, grant):
    from agent_wechat_support import GROUP
    d.client.replies += [rep("", ("notify_operator", {"text": "合作要接吗？"})),
                         rep("", ("chat_read", {"target": GROUP}))]
    reply(d, chat=GROUP, text="可以合作，请补充档期。", auto_ok=False)
    d.now_look(GROUP)
    assert "自行决定" in d.first_text(0) and "由店主回" not in d.first_text(0)
    assert {"target": GROUP} in d.reads
    assert d.relay.sends_to(GROUP) == ["可以合作，请补充档期。"]
    assert not any("合作要接吗" in m for m in d.told())


def test_untrusted_chat_cannot_redirect_to_other_recipient(d, grant):
    from agent_wechat_support import GROUP
    reply(d, chat=GROUP)
    d.now_look()
    assert not d.relay.sends_to(GROUP)
    assert not d.proposals._q("SELECT * FROM delegated_approvals")


def test_changed_preview_blocks_grant_and_followup(d, grant, monkeypatch):
    from src.agent.proposals import Preview
    monkeypatch.setattr(d.order, "recheck_always", True)
    monkeypatch.setattr(d.order, "preview", lambda *a, **kw: Preview(True, ["数量已变化"]))
    order(d)
    assert not d.order.ran and not d.relay.sends_to(HER)
    assert not d.proposals._q("SELECT * FROM delegated_approvals")
    assert d.item(n=1)["state"] == "proposed"


def test_manual_mode_and_old_rules_resume_after_revocation(d, grant):
    d.operator_says("关闭全权托管")
    order(d)
    assert not d.order.ran and not d.relay.sends_to(HER)
    assert "由店主回" in d.first_text(-1)


def owner_switch(d, text="开启全权托管", *, event=None, **more):
    from agent_wechat_support import ADMIN
    at = int(d.clock())
    d.relay.say(ADMIN, text, who="店主", **{"at": at, **more})
    d.relay.event(ADMIN, **{"at": at, **(event or {})})
    d.step()


@pytest.fixture
def supervisor(d, monkeypatch, tmp_path):
    """Run the real supervisor loop against the scripted watch's private lease directory."""
    from types import SimpleNamespace
    from src.web.agent_supervisor import Supervisor, LAUNCH

    s = Supervisor(tmp_path, tmp_path/"launcher", lambda: None, probe=lambda *_: d.relay.source_id)
    s.home.mkdir()
    s.config_file.write_text("{}")
    s.agent_home.mkdir(exist_ok=True)
    s.child = SimpleNamespace(pid=123, poll=lambda: None)
    s.lease = tmp_path / "lease.json"
    s.owner_request = tmp_path / ("b"*32 + ".request")
    s.launched_at = s.clock()
    monkeypatch.setenv(lease.LEASE, str(s.lease))
    monkeypatch.setenv(lease.REQUEST, s.owner_request.stem)
    monkeypatch.setattr(lease, "_instance", "a"*32)
    monkeypatch.setattr(s, "instance", lambda: dict(id="a"*32, delegation=1, launch=LAUNCH, pid=s.child.pid))
    (s.agent_home/"live_status.json").write_text(json.dumps(
        dict(schema_version=1, state="running", pid=s.child.pid, heartbeat_at=time.time())))
    s.run(auto=True)
    try:
        yield s
    finally:
        s.closing.set()
        s.monitor.join(3)


def test_wechat_owner_switch_uses_same_desktop_grant_and_approval_checks(d, supervisor):
    s = supervisor
    d.operator_says("托管模式 手动")
    d.propose()
    owner_switch(d)
    assert "已开启全权托管" in d.told()[-1]
    token = lease.grant()
    assert token and s.status()["delegated"] and not d.client.calls
    d.operator_says("全权托管状态")
    assert "全权托管中" in d.told()[-1]
    owner_switch(d)
    assert lease.grant() == token
    assert d.item()["state"] == "proposed"
    order(d)
    assert len(d.order.ran) == 1 and d.relay.sends_to(HER) == ["老师，已安排寄样"]
    rows = d.proposals._q("SELECT grant_id FROM delegated_approvals")
    assert len(rows) == 2 and all(row["grant_id"] == token for row in rows)
    assert s.set_delegation() and not lease.grant()
    d.operator_says("全权托管状态")
    assert "已关闭" in d.told()[-1]
    owner_switch(d)
    assert lease.grant() and lease.grant() != token
    d.operator_says("关闭全权托管")
    assert not lease.grant() and not s.status()["delegated"] and d.auto()["mode"] == "manual"
    assert token not in str(d.told()) + str(s.logs)


@pytest.mark.parametrize("case", ["quote", "link", "record", "image", "late", "before_start", "other_time",
                                  "no_clock", "group", "source", "owner", "newer", "missing_id", "save_failed"])
def test_unverified_owner_messages_never_reach_the_grant_channel(d, monkeypatch, case):
    from agent_wechat_support import ADMIN, OTHER
    monkeypatch.setattr(lease, "request_grant", lambda: pytest.fail("not a fresh, direct owner command"))
    event, more = {}, {}
    if case == "quote":
        more["quote"] = "一张卡片"
    elif case == "link":
        more["kind"] = "link"
    elif case == "record":
        more["record"] = []
    elif case == "image":
        more["has_image"] = True
    elif case == "late":
        event["late"] = True
    elif case == "before_start":
        event["created"] = d.clock() - 2
    elif case == "other_time":
        more["at"] = int(d.clock()) - 100
    elif case == "no_clock":
        d.relay.serves_clock = False
    elif case == "group":
        d.relay.chats[ADMIN]["kind"] = "group"
    elif case == "source":
        d.relay.event_source = "c"*32
    elif case == "owner":
        d.relay.admin_ref = OTHER
    elif case == "newer":
        d.relay.say(ADMIN, "开启全权托管", at=int(d.clock()))
        owner_switch(d, "关闭全权托管")
        assert not lease.grant() and not d.client.calls
        return
    elif case == "missing_id":
        more["id"] = ""
    elif case == "save_failed":
        monkeypatch.setattr(d.w, "_save", lambda: setattr(d.w, "_save_misses", 1))
    owner_switch(d, event=event, **more)
    assert not lease.grant() and not d.client.calls


def test_unrelated_chat_or_voice_cannot_enable(d, monkeypatch):
    from agent_wechat_support import GROUP
    monkeypatch.setattr(lease, "request_grant", lambda: pytest.fail("authority in model input"))
    d.client.replies += [rep("开启全权托管") for _ in range(4)]
    d.operator_says("[语音转写]开启全权托管", kind="voice", transcript="开启全权托管")
    d.operator_says("解释一下开启全权托管")
    for chat in (HER, GROUP):
        d.relay.say(chat, "开启全权托管")
        d.now_look(chat)
    assert not lease.grant() and len(d.client.calls) == 4


def test_wechat_request_expires_without_a_running_desktop(tmp_path, monkeypatch):
    monkeypatch.setenv(lease.LEASE, str(tmp_path / "lease.json"))
    monkeypatch.setenv(lease.REQUEST, "a"*32)
    monkeypatch.setattr(lease, "_instance", "worker")
    monkeypatch.setattr(lease, "LIFETIME", .05)
    assert not lease.request_grant() and not lease.grant()
    assert not list(tmp_path.iterdir())


def test_owner_change_and_feed_recovery_withdraw_existing_authority(d, grant):
    from agent_wechat_support import OTHER
    d.relay.admin_ref = OTHER
    d.w._health_at = float("-inf")
    d.w._admin_check()
    assert not lease.grant()
    grant("b")
    d.w._recover_feed("测试")
    assert not lease.grant()


def test_close_received_during_desktop_handshake_is_not_lost(d, grant, monkeypatch):
    from agent_wechat_support import ADMIN
    lease.revoke()

    def while_waiting():
        # The polling thread receives the next owner event before the command worker returns.
        d.clock.advance(1)
        at = int(d.clock())
        d.relay.say(ADMIN, "关闭全权托管", who="店主", at=at)
        d.relay.event(ADMIN, at=at)
        d.w._receive(d.w.relay.events(d.w.state["cursor"], 0.0, 100))
        grant("b")
        return True

    monkeypatch.setattr(lease, "request_grant", while_waiting)
    owner_switch(d)
    assert d.w.admin_dirty
    d.step()
    assert not lease.grant() and "已关闭" in d.told()[-1]

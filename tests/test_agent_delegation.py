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
        path.write_text(json.dumps(dict(instance=instance, token=token*32, until=time.monotonic()+seconds)))
    enable()
    return enable


def order(d):
    d.client.replies += [rep("", ("propose_sample_order", {}))]
    reply(d, text="老师，已安排寄样", auto_ok=False)
    d.now_look()


def test_no_grant_from_chat_or_expired_or_foreign_instance(d, grant):
    grant(instance="another")
    d.operator_says("开启全权托管")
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

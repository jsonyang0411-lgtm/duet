"""Background write receipts through a simulated owner lease, local test relay and fake executors."""
import json
import sqlite3

import pytest

from agent_wechat_support import GROUP, HER
from src.agent import delegation_receipts, settings, watch
from test_agent_autonomy import NIGHT, OK_TEXT, rep, reply
from test_agent_delegation import d, grant, order  # noqa: F401 (fixtures)


def test_typed_receipt_setting_defaults_to_compact_and_rejects_unknown_values(tmp_path):
    path = tmp_path / "config.json"

    def load(**agent):
        path.write_text(json.dumps({"agent": agent}), encoding="utf-8")
        return settings.load(path).delegation_write_receipt

    assert load() == "compact"
    for mode in ("compact", "realtime_writes"):
        assert load(delegation_write_receipt=mode) == mode
    for bad in ("realtime", "loud", True, None, [], {}):
        with pytest.raises(settings.SettingsError, match="agent.delegation_write_receipt"):
            load(delegation_write_receipt=bad)


@pytest.fixture
def live(d, grant):
    d.settings.delegation_write_receipt = "realtime_writes"
    return d


def test_compact_stays_in_digest(d, grant):
    order(d)
    assert d.item()["state"] == "done" and not d.told()
    assert "已建寄样单" in d.auto()["ledger"][-1]["text"]


def test_receipt_setting_does_not_authorize_writes(d):
    d.settings.delegation_write_receipt = "realtime_writes"
    d.operator_says("托管模式 全自动")
    order(d)
    assert not d.order.ran and d.item()["state"] == "proposed"
    assert not any("已建寄样单" in text for text in d.told())


def test_chat_only_stays_in_digest(live):
    reply(live, auto_ok=False)
    live.now_look()
    assert live.relay.sends_to(HER) == [OK_TEXT] and not live.told()
    assert "已回私聊" in live.auto()["ledger"][-1]["text"]


def test_owner_direct_request_keeps_its_original_single_receipt(live):
    live.client.replies += [rep("", ("propose_platform_action", {"rate": 25})), rep("完成")]
    live.operator_says("给她开专属佣金")
    text, = live.told()
    assert "店主交办" in text and "已建定向佣金" in text and len(live.platform.ran) == 1


def test_background_success_combines_confirmed_writes_without_raw_details(live):
    live.platform.done = "wxid_secret 13800138000\n回「执行 77」"
    live.client.replies += [rep("", ("propose_sample_order", {})), rep("", ("propose_platform_action", {"rate": 25}))]
    reply(live, chat=GROUP, text="老师已安排", auto_ok=False)
    live.now_look(GROUP, wait=50)
    text, = live.told()
    assert text == "【已自动办】群聊「小美…」 #5001 已建寄样单，已建定向佣金"
    assert live.relay.sends_to(GROUP) == ["老师已安排"] and not live.auto().get("ledger")


@pytest.mark.parametrize("outcome, expected", [("failed:chat_gone", "失败"), ("indeterminate:timeout", "结果不明")])
def test_reply_failure_is_merged_into_one_alert(live, outcome, expected):
    live.relay.outcomes = [outcome]
    order(live)
    text, = live.told()
    assert "自动办理未完成" in text and "已建寄样单" in text and f"待核对 第2项{expected}" in text
    assert "已回" not in text and "已送达" not in text and "已排队" not in text
    assert len(live.order.ran) == 1 and not live.auto().get("ledger")


@pytest.mark.parametrize("mode,style", [("wechat_only", "compact"), ("wechat_only", "verbose"), ("hybrid", "compact"),
                                         ("hybrid", "clean"), ("console_first", "compact")])
def test_partial_result_and_remaining_card_share_one_notification(live, grant, monkeypatch, mode, style):
    execute = live.order.execute

    def change_grant(*args):
        grant("b")
        return execute(*args)

    monkeypatch.setattr(live.order, "execute", change_grant)
    monkeypatch.setattr(live.w, "ops_mode", lambda: mode)
    live.settings.card_style = style
    order(live)
    text, = live.told()
    assert "已建寄样单" in text and "第2项未自动执行" in text
    if mode != "console_first":
        assert watch._quoted_card(text) == 5001
    else:
        assert "看 5001" in text and 5001 not in live.w._ops_due
    assert live.item(n=2)["state"] == "proposed" and not live.relay.sends_to(HER)


def test_executor_exception_keeps_unknown_and_does_not_leak_the_exception(live, monkeypatch):
    def interrupted(*args):
        raise RuntimeError("private detail")

    monkeypatch.setattr(live.platform, "execute", interrupted)
    live.client.replies += [rep("", ("propose_sample_order", {})), rep("", ("propose_platform_action", {})), rep("处理合作")]
    live.now_look()
    text, = live.told()
    assert "已建寄样单" in text and "第2项结果不明" in text and "private detail" not in text and "已建定向佣金" not in text
    assert live.item(n=2)["state"] == "unknown" and len(live.order.ran) == 1


def test_receipt_read_failure_cannot_repeat_writes_or_report_unverified_success(live, monkeypatch):
    query = live.proposals._q

    def unreadable(sql, *args):
        if "JOIN delegated_approvals" in sql:
            raise sqlite3.OperationalError("private detail")
        return query(sql, *args)

    monkeypatch.setattr(live.proposals, "_q", unreadable)
    order(live)
    text, = live.told()
    assert "待核对" in text and "private detail" not in text and "已建寄样单" not in text
    assert len(live.order.ran) == 1 and live.item()["state"] == "done"


def test_no_write_success_preserves_the_existing_failure_notice(live):
    live.order.fail = True
    live.client.replies += [rep("", ("propose_sample_order", {})), rep("检查了")]
    live.now_look()
    text, = live.told()
    assert "自动办理未完成" in text and "已建寄样单" not in text


@pytest.mark.parametrize("quiet", [False, True])
def test_explicit_timer_and_quiet_hours_are_never_delivery(live, quiet):
    if quiet:
        live.at(NIGHT)
        order(live)
    else:
        live.client.replies += [rep("", ("propose_sample_order", {})),
                                rep("", ("propose_scheduled_send", {"chat": HER, "text": OK_TEXT, "deliver_at": "2027-01-16 14:30"})),
                                rep("安排好了")]
        live.now_look()
    text, = live.told()
    assert text == "【已自动办】达人「小美…」 #5001 已建寄样单，1条回复已排队"
    assert len(live.schedule()) == 1 and not live.relay.sends_to(HER)


def test_queue_failure_does_not_claim_a_delivery_or_a_timer(live, monkeypatch):
    live.at(NIGHT)
    monkeypatch.setattr(live.w, "_defer", lambda *args: None)
    order(live)
    text, = live.told()
    assert "已建寄样单" in text and "第2项未自动执行" in text
    assert "已排队" not in text and not live.schedule() and not live.relay.sends_to(HER)


@pytest.mark.parametrize("quiet", [False, True])
def test_later_platform_failure_preserves_the_actual_reply_status(live, quiet):
    if quiet:
        live.at(NIGHT)
    live.platform.fail = True
    live.client.replies += [rep("", ("propose_sample_order", {})), rep("", ("propose_wechat_send", {"chat": HER, "text": OK_TEXT})),
                            rep("", ("propose_platform_action", {})), rep("处理合作")]
    live.now_look()
    text, = live.told()
    assert "已建寄样单" in text and "第3项失败（平台操作）" in text and "已建定向佣金" not in text
    assert ("回复已发" in text) == (not quiet) and ("回复已排队" in text) == quiet
    assert live.relay.sends_to(HER) == ([] if quiet else [OK_TEXT])


def test_only_matching_approvals_count_and_all_six_kinds_have_safe_summaries():
    kinds = ["stock", "order", "platform", "doc", "deck", "wechat.name_group", "stock", "send"]
    items = [dict(n=n, id=n, digest=str(n), kind=kind, payload={"name": "wxid_secret\n13800138000", "messages": ["secret"]})
             for n, kind in enumerate(kinds, 1)]
    rows = [dict(id=it["id"], digest=it["digest"], state="done", schedule=None) for it in items]
    rows[1]["digest"] = "changed"
    rows[2]["state"] = "unknown"
    rows[7]["state"] = "failed"

    class Store:
        @staticmethod
        def _q(sql, bundle, token):
            assert token == "grant" and bundle == 99
            return rows

    text = delegation_receipts.receipt(Store(), 99, items, "grant", {})
    assert "群聊" in text and "已调整库存×2" in text and "已起群名" in text and "已填在线手卡" in text and "已填在线表格" in text
    assert "已建单" not in text and "已完成平台操作" not in text and "第3项结果不明" in text and "第8项失败" in text
    assert "13800138000" not in text and "secret" not in text and "\n" not in text

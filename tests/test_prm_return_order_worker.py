"""聚水潭 退样单 (jst.return_order, 2026-11-20) end to end on the worker's side (tools/claude_relay/worker.py) against the
real relay and PRM service: the drafting note says when and how to fill it, the draft names her number and the
waybill, the preview finds her in 聚水潭 by her sample orders, one approval makes the 退样单 once and reads it back, the
reply goes out; a bot that does not know the action gets none of it and the draft waits for a person with the waybill
in its reason.  A fake ``claude`` drafts; a fake ``node`` answers like the CLI.  Every name, number, id and waybill is
invented."""

import json
from types import SimpleNamespace

import pytest

from test_prm_worker import CREATOR, TOKEN, bot, creator_says, run_one, settings, worker, workspace  # noqa: F401
from test_prm_platform_worker import fake_claude, node  # noqa: F401

from platform_fakes import (
    JST_UID, RET_NICK, RET_NO, RET_ORDER, RET_WAYBILL, catalog, jst_mine, ret_done, ret_list, ret_preview, ret_row,
    ret_sample_row, rule,
)
from src.prm import platforms

ASK = {"action": "jst.return_order", "creator_platform_id": RET_NO, "waybills": [RET_WAYBILL],
       "comments": "2件：药盒帽蓝、贝雷帽黑", "note": "kb：她发来退回运单号"}


@pytest.fixture
def pc(bot, fake_claude, node, tmp_path, workspace, worker, monkeypatch):   # noqa: F811
    monkeypatch.setattr(worker.platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    monkeypatch.setattr(worker.platforms, "RETURN_READBACK_GAP_SEC", 0)
    (workspace / "kb" / "products.json").write_text(json.dumps(catalog(), ensure_ascii=False), encoding="utf-8")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), **node.settings(jst_expect_uid=JST_UID))
    node.rules([rule(["samples", "--mine"], jst_mine(ret_sample_row())),
                rule(["return-create"], ret_preview(comments=ASK["comments"]), execute=False),
                rule(["return-create"], ret_done(), execute=True),
                rule(["returns"], ret_list(ret_row()))])
    fake_claude.answers(platform_action=ASK, reply_draft="收到", intent="寄回样品", slots={}, stage_proposal="",
                        message_kind="other", reason="kb：她发来退回运单号")
    return SimpleNamespace(settings=s, node=node, claude=fake_claude, workspace=workspace)


def test_the_drafting_note_says_when_and_how(worker):  # noqa: F811
    note = worker.PRM_PLATFORM_NOTE
    assert "jst.return_order" in note and "waybills" in note and "comments" in note
    assert "不是 UID" in note and "照抄" in note and "一般就是「收到」" in note
    assert "dy.designated_commission、dy.creator_invite 和 jst.return_order 没有" in note
    schema = json.dumps(worker.PRM_SCHEMA["properties"]["platform_action"])
    assert "jst.return_order" in schema and "waybills" in schema


def test_the_return_end_to_end(worker, bot, pc):  # noqa: F811
    creator_says(bot, f"老师样品寄回去了，顺丰 {RET_WAYBILL}")
    run_one(worker, bot, pc.settings)
    [packet] = bot.prm.store.packets()
    preview = packet["platform"]["preview"]
    assert packet["status"] == "pending" and packet["tool"] == "jst.return_order" and preview["verdict"] == "ready", preview
    assert preview["run"] == {"steps": ["create"], "platform": "DY", "nick": RET_NICK, "account": RET_NO}
    assert JST_UID not in json.dumps(preview, ensure_ascii=False)              # (the sub-account is never kept)
    assert not any("--execute" in c["argv"] for c in pc.node.calls())
    out = bot.prm.decide(packet["id"], "execute")
    assert out["ok"], out
    run_one(worker, bot, pc.settings)
    [made] = [c["argv"] for c in pc.node.calls() if "--execute" in c["argv"]]
    assert f"--daren={RET_NICK}" in made and f"--lid={RET_WAYBILL}" in made and f"--comments={ASK['comments']}" in made
    done = bot.prm.store.packet(packet["id"])
    assert done["status"] == "approved", done["error"]
    assert done["platform"]["execution"]["created"] == {"return_order_no": RET_ORDER, "return_status": "退回中"}
    sent = []
    bot.prm._send = lambda chat, text: sent.append((chat, text)) or True
    bot.prm.send_approved()
    assert sent == [(CREATOR, "收到")]


def test_a_bot_that_does_not_know_it_gets_none_and_a_person_registers_the_waybill(worker, bot, pc, monkeypatch):  # noqa: F811
    client = worker.RelayClient(bot.url, TOKEN)
    assert platforms.RETURN_FEATURE in client.bot_features()
    monkeypatch.setattr(worker.RelayClient, "bot_features",
                        lambda self, **kw: [platforms.CHANNEL_FEATURE, platforms.PLAN_FEATURE])
    creator_says(bot, f"寄回了 {RET_WAYBILL}")
    run_one(worker, bot, pc.settings)
    [packet] = bot.prm.store.packets()
    assert packet["tool"] == "message.send" and not packet["platform"] and packet["text"] == "收到"
    assert packet["reason"].startswith("Windows 上的机器人比这个 worker 旧，还不认识退样单（jst.return_order）")
    assert f"她寄回的运单号：{RET_WAYBILL}，请运营在聚水潭「退样管理」手动建退样单" in packet["reason"]
    assert pc.node.calls() == []                                                # (nothing previewed)

    def down(self=None, **kw):
        raise OSError("connection refused")
    assert worker.older_bot(SimpleNamespace(bot_features=down), ASK) == worker.UNASKED_RETURN_NOTE.format(
        waybills=RET_WAYBILL)
    assert worker.return_waybills({**ASK, "waybills": ["她说明天寄"]}) == "她说明天寄"     # (as written when not one)

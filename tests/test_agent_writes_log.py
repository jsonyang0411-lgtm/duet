"""What the trajectory log keeps (review F12): no 口令 or link of an execution, no receiver's name, address or phone."""

import json

import pytest

from src.agent import assist as agent_assist
from src.agent import proposals as P
from src.agent.loop import Session, log_args

from agent_writes_support import Env
from platform_fakes import FakeNode
from test_agent_loop import ScriptClient, rep
from test_agent_writes_orders import RECEIVER, SAMPLE, FakeAssist
from test_agent_writes_platform import _canned


class NoClient:
    def chat(self, *a, **k):
        raise AssertionError("an approval line never reaches the model")


def log_text(session):
    return session.steps_file.read_text(encoding="utf-8")


def test_the_koulin_and_the_links_of_an_execution_are_not_in_the_trajectory(tmp_path, monkeypatch):
    node = FakeNode(tmp_path / "mac", monkeypatch, python_cli=True)
    env = Env(tmp_path, monkeypatch, node.settings()["platforms"])
    plan = {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01", "items_from": "samples", "commission_rate": "25"}
    rec = env.platforms.record("VERIFIED_SUCCESS")
    rec["steps"] = [{"name": "create", "execute": True, "outcome": "VERIFIED_SUCCESS"}]
    rec["created"] = {"invite_code": "KOULIN8899", "item_count": "3", "group_id": "77001", "plan_name": "达人合作7-x",
                      "link": "https://www.xiaohongshu.com/x?token=SECRETLINK"}
    _canned(env, monkeypatch, plan, {"steps": ["create", "code"]}, rec)
    session = Session(env.settings, env.registry, NoClient(), env.proposals)
    session.ctx.known.add("xhs_creator_01")
    out = env.registry.call(session.ctx, "propose_platform_action",
                            {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01", "items_from": "samples"})
    assert not out.error, out.text
    shown = session.turn("执行 1")
    assert "KOULIN8899" in shown and "SECRETLINK" in shown                     # the operator has them
    told = json.dumps(session.history, ensure_ascii=False)                     # (2026-12-16: the model reads them too,
    assert "口令 KOULIN8899" in told and "token=SECRETLINK" in told             #  to fill a form or write her reply;
    assert "达人合作7-x" not in told and "77001" not in told                    #  the plan's name and id stay his)
    log = log_text(session)
    assert "KOULIN8899" not in log and "SECRETLINK" not in log and "达人合作7-x" not in log
    event = [json.loads(l) for l in log.splitlines() if '"handled"' in l][0]
    assert event["event"] == "handled" and "text" not in event and "款数 3" in event["note"]
    assert "口令（不记）" in event["note"] and "专属链接（不记）" in event["note"]


def test_a_receivers_name_address_and_phone_are_masked_in_every_logged_call(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    fake = FakeAssist()
    monkeypatch.setattr(agent_assist, "run", fake)
    args = {**SAMPLE, "receiver": {**RECEIVER, "phone": "13912345678"}}
    client = ScriptClient(rep("", ("propose_sample_order", args)), rep("列好了"))
    session = Session(env.settings, env.registry, client, env.proposals)
    session.ctx.known.add("mei.test01")
    session.turn("给她寄两顶")
    log = log_text(session)
    assert "张三" not in log and "某某路 100 号" not in log and "13912345678" not in log and "139****5678" not in log
    rows = [json.loads(l) for l in log.splitlines()]
    tool = [r for r in rows if r["event"] == "tool"][0]
    assert tool["args"]["receiver"] == {"name": "张*", "phone": "（号码已打码）", "province": "广东省", "city": "佛山市",
                                        "district": "南海区", "address": "某某路…（19 字）"}
    asked = [r for r in rows if r["event"] == "model"][0]["tool_calls"][0]["args"]
    assert asked["receiver"]["name"] == "张*" and asked["receiver"]["phone"] == "（号码已打码）"
    # the order file in the work folder is what the write uses: untouched
    spec = json.loads(next((env.settings.workspace / "寄样单").glob("*.json")).read_text(encoding="utf-8"))
    assert spec["receiver"]["name"] == "张三" and spec["receiver"]["address"].startswith("某某路 100 号")


def test_the_placeholder_stays_and_a_phone_in_any_text_is_masked():
    out = log_args({"receiver": {"name": "李", "phone": "〈手机1〉", "address": ""}, "text": "打 13800001111 找我，或 138 0000 1111",
                    "plan": {"rows": [{"cells": {"A": "13900002222", "B": 5}}]}, "n": 3})
    assert out["receiver"] == {"name": "李*", "phone": "〈手机1〉", "address": ""}
    assert out["text"] == "打 138****1111 找我，或 138 0000 1111" and out["plan"]["rows"][0]["cells"] == {"A": "139****2222", "B": 5}
    assert out["n"] == 3 and log_args(None) is None and log_args("x") == "x"


def test_a_name_that_is_only_a_key_elsewhere_is_not_touched():
    assert log_args({"name": "张三", "address": "某某路", "phone": "13900002222"}) == {"name": "张三", "address": "某某路", "phone": "139****2222"}

"""P8.5: the model's seconds and the visual tools' round trips (规划书 §4.16).

What was measured on the PC (steps.jsonl): a 59-character closing answer that cost 2,222 output tokens and 61 s because
the messages endpoint was told nothing about thinking; a 40k–58k token context computed afresh by every request; four
``picture_cut`` that took eight model requests (a cut, then a ``view_image`` for it); a ``compare_sheet`` of 137 s;
``her_orders`` / ``returns`` walking the same pages again within a minute.

① thinking on the messages endpoint: off / a budget / low, and what a server that refuses one of them gets instead;
② the prompt-cache breakpoints, and a gateway that does not take them;
③ the door's own looks on ``background_thinking``, the operator's session on the main level;
④ ``picture_cut`` hands its pieces back, ``view_image`` takes several ``paths``;
⑤ ``compare_sheet``: the hat index on a budget, then a plain local sheet whose missing pictures come side by side, a
   dead link costing its own tile only;
⑥ the short memory of the page-walking reads: a hit, ``ctx.known`` on a hit, expiry, and nothing kept past a write.

The model server, the relay, hat_match.py and every picture address are fakes; every name, id, code and number is made
up (``demo_01``, ``小美测试``, ``example.test``).
"""

import copy
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import pytest

from portable_fs import make_link

from src.agent import assist as agent_assist
from src.agent import llm, loop, readcache
from src.agent import settings as agent_settings
from src.agent import tools as agent_tools
from src.agent.base import Ctx, Registry
from src.agent.llm import Client, ModelError
from src.agent.loop import Session
from src.agent.tools import assist_tools, local_tools

from agent_wechat_support import HER
from test_agent_llm import FakeServer, Step, an, client_for, make_settings, oa, png_bytes, text, user
from test_agent_llm import tool as model_tool
from test_agent_loop import ScriptClient, rep
from test_agent_watch import Door, d, proposing_run  # noqa: F401
from test_assistant_sheet import failed, hat, sheet, sheets  # noqa: F401
from test_assistant_tool import pc, tool  # noqa: F401  (fixtures: ``tool`` is assist.py loaded as a module)
from test_prm_draft_context_worker import CODE_A, CODE_B, CODE_C

CREATOR = "demo_01"
MARK = {"type": "ephemeral"}
REFUSED_THINKING = {"type": "error", "error": {"type": "invalid_request_error",
                                               "message": "thinking.type: this model does not support this value"}}
REFUSED_BUDGET = {"type": "error", "error": {"type": "invalid_request_error",
                                             "message": "thinking.enabled.budget_tokens is not supported for this model"}}
REFUSED_EFFORT = {"type": "error", "error": {"type": "invalid_request_error", "message": "output_config: Extra inputs are not permitted"}}
REFUSED_CACHE = {"type": "error", "error": {"type": "invalid_request_error",
                                            "message": "system.0.cache_control: Extra inputs are not permitted"}}
REFUSED_PLAIN = {"type": "error", "error": {"type": "invalid_request_error", "message": "bad request"}}


@pytest.fixture
def server():
    s = FakeServer()
    yield s
    s.close()


@pytest.fixture(autouse=True)
def fresh_memory():
    """The reads' short memory is one for the process: every test starts and ends with it empty."""
    readcache.SHARED.clear()
    readcache.SHARED.hits = 0
    yield
    readcache.SHARED.clear()


@pytest.fixture
def assist_tool(tool):
    """tools/assistant/assist.py as a module (test_assistant_tool's fixture, under a name that says what it is)."""
    return tool


def anthropic(tmp_path, server, **provider):
    return client_for(tmp_path, server, "anthropic", **{"prompt_cache": False, **provider})


def ask(client, tools=(), system="系统话", words="在吗"):
    return client.chat(system, [user(text(words))], list(tools))


def body(server, n=-1):
    return server.requests[n]["body"]


def marks(request_body):
    """Every block of a messages request that carries a cache breakpoint: ``[(where, block)]``."""
    found = []
    system = request_body.get("system")
    for b in system if isinstance(system, list) else []:
        if "cache_control" in b:
            found.append(("system", b))
    for b in request_body.get("tools") or []:
        if "cache_control" in b:
            found.append(("tools", b))
    for m in request_body["messages"]:
        for b in m["content"] if isinstance(m["content"], list) else []:
            if isinstance(b, dict) and "cache_control" in b:
                found.append(("messages", b))
    return found


# ═══ ① thinking on the messages endpoint ═══════════════════════════════════════════════════════════════════════

def test_off_asks_the_messages_endpoint_for_no_thinking(tmp_path, server):
    """The measured case: the request named no ``thinking`` at all, so the server thought as long as it liked."""
    server.add(Step(an("好")))
    assert ask(anthropic(tmp_path, server, thinking="off")).text == "好"
    assert body(server)["thinking"] == {"type": "disabled"}
    assert "temperature" not in body(server) and "output_config" not in body(server)


def test_a_configured_temperature_goes_with_a_request_that_does_not_think(tmp_path, server):
    server.add(Step(an("好")), Step(an("好")))
    ask(anthropic(tmp_path, server, thinking="off", temperature=0.2))
    assert body(server)["temperature"] == 0.2 and body(server)["thinking"] == {"type": "disabled"}
    ask(anthropic(tmp_path, server, thinking="default", temperature=0.7))
    assert body(server)["temperature"] == 0.7 and "thinking" not in body(server)


def test_a_thinking_budget_is_asked_for_and_never_with_a_temperature(tmp_path, server):
    server.add(Step(an("好")))
    ask(anthropic(tmp_path, server, thinking="default", thinking_budget=2048, temperature=0.2))
    assert body(server)["thinking"] == {"type": "enabled", "budget_tokens": 2048}
    assert "temperature" not in body(server)                 # (that mode takes no temperature of ours)
    assert body(server)["max_tokens"] > body(server)["thinking"]["budget_tokens"]


def test_low_is_the_smallest_budget_whatever_budget_is_written(tmp_path, server):
    server.add(Step(an("好")), Step(an("好")))
    ask(anthropic(tmp_path, server, thinking="low"))
    assert body(server)["thinking"] == {"type": "enabled", "budget_tokens": 1024} == {"type": "enabled", "budget_tokens": llm.LOW_BUDGET}
    ask(anthropic(tmp_path, server, thinking="low", thinking_budget=8000))
    assert body(server)["thinking"]["budget_tokens"] == 1024


def test_default_without_a_budget_names_nothing(tmp_path, server):
    server.add(Step(an("好")))
    ask(anthropic(tmp_path, server, thinking="default"))
    assert not {"thinking", "temperature", "output_config"} & set(body(server))


def test_off_ignores_a_budget(tmp_path, server):
    server.add(Step(an("好")))
    ask(anthropic(tmp_path, server, thinking="off", thinking_budget=4096))
    assert body(server)["thinking"] == {"type": "disabled"}


def test_a_budget_that_does_not_fit_under_max_tokens_is_not_sent(tmp_path, server):
    """settings.py refuses such a config; a provider somebody built by hand never sends a request the endpoint must refuse."""
    server.add(Step(an("好")))
    ask(anthropic(tmp_path, server, thinking="default", thinking_budget=4096, max_tokens=4096))
    assert "thinking" not in body(server)


def test_a_server_that_refuses_disabled_gets_low_effort_instead_and_that_is_remembered(tmp_path, server):
    """The vendor's newest models answer 400 to ``{"type": "disabled"}``: dropped, and ``off`` asks with the one word
    those models know for "think little"."""
    server.add(Step(REFUSED_THINKING, 400), Step(an("好")), Step(an("又好")))
    c = anthropic(tmp_path, server, thinking="off")
    assert ask(c).text == "好"
    assert body(server, 0)["thinking"] == {"type": "disabled"}
    assert "thinking" not in body(server, 1) and body(server, 1)["output_config"] == {"effort": "low"}
    assert ask(c).text == "又好" and len(server.requests) == 3   # (remembered: no 400 the second time)
    assert "thinking" not in body(server, 2) and body(server, 2)["output_config"] == {"effort": "low"}


def test_a_server_that_refuses_the_budget_gets_low_effort_for_low(tmp_path, server):
    server.add(Step(REFUSED_BUDGET, 400), Step(an("好")))
    assert ask(anthropic(tmp_path, server, thinking="low")).text == "好"
    assert body(server, 0)["thinking"]["type"] == "enabled"
    assert "thinking" not in body(server, 1) and body(server, 1)["output_config"] == {"effort": "low"}


def test_a_gateway_that_knows_neither_ends_with_the_plain_request(tmp_path, server):
    server.add(Step(REFUSED_THINKING, 400), Step(REFUSED_EFFORT, 400), Step(an("好")), Step(an("又好")))
    c = anthropic(tmp_path, server, thinking="off")
    assert ask(c).text == "好"
    assert not {"thinking", "output_config", "temperature"} & set(body(server, 2))
    assert ask(c).text == "又好" and not {"thinking", "output_config"} & set(body(server, 3))
    assert c._dropped == {"thinking.disabled", "output_config"}


def test_a_refused_budget_on_default_is_only_dropped(tmp_path, server):
    """``default`` with a budget did not ask for "little": when the budget is refused the server's own thinking stays."""
    server.add(Step(REFUSED_BUDGET, 400), Step(an("好")))
    assert ask(anthropic(tmp_path, server, thinking="default", thinking_budget=2048)).text == "好"
    assert not {"thinking", "output_config"} & set(body(server, 1))


def test_a_refused_temperature_is_dropped_on_the_messages_endpoint_too(tmp_path, server):
    server.add(Step({"type": "error", "error": {"message": "temperature is deprecated for this model"}}, 400), Step(an("好")))
    c = anthropic(tmp_path, server, thinking="off", temperature=0)
    assert ask(c).text == "好"
    assert body(server, 0)["temperature"] == 0 and "temperature" not in body(server, 1)
    assert body(server, 1)["thinking"] == {"type": "disabled"} and c._dropped == {"temperature"}


def test_one_refused_shape_does_not_cost_the_other_one(tmp_path, server):
    """``disabled`` refused by this server says nothing about a budget: the two shapes are remembered apart."""
    server.add(Step(REFUSED_THINKING, 400), Step(an("好")), Step(an("想过了")))
    quick = anthropic(tmp_path, server, thinking="off")
    ask(quick)
    deep = quick.variant("low")
    assert ask(deep).text == "想过了" and body(server)["thinking"] == {"type": "enabled", "budget_tokens": 1024}


def test_a_gateway_that_refuses_thinking_without_naming_it_is_asked_once_without_it(tmp_path, server):
    """Before P8.5 a messages request carried no ``thinking``: a gateway that worked then and only says "bad request"
    to the new field must go on working."""
    server.add(Step(REFUSED_PLAIN, 400), Step(an("好")), Step(REFUSED_PLAIN, 400), Step(an("又好")), Step(an("还好")))
    c = anthropic(tmp_path, server, thinking="off", temperature=0)
    optional = {"thinking", "temperature", "output_config"}
    assert ask(c).text == "好"
    assert body(server, 0)["thinking"] == {"type": "disabled"} and body(server, 0)["temperature"] == 0
    assert not optional & set(body(server, 1))                 # (the one request with no optional field at all)
    assert c._dropped == {"thinking.disabled", "temperature"}
    assert ask(c).text == "又好"                               # (its other word for "little" is tried once, and refused too)
    assert body(server, 2)["output_config"] == {"effort": "low"} and not optional & set(body(server, 3))
    assert ask(c).text == "还好" and not optional & set(body(server, 4)) and len(server.requests) == 5
    assert c._dropped == {"thinking.disabled", "temperature", "output_config"}


def test_a_400_that_is_about_something_else_is_still_the_callers(tmp_path, server):
    """Not about our fields: the request without them is refused as well, the first reason is said, nothing is dropped."""
    refusal = {"type": "error", "error": {"message": "max_tokens: too large"}}
    server.add(Step(refusal, 400), Step(refusal, 400), Step(an("好")), Step(refusal, 400))
    c = anthropic(tmp_path, server, thinking="off")
    with pytest.raises(ModelError) as e:
        ask(c)
    assert e.value.kind == "refused" and "max_tokens" in e.value.text and len(server.requests) == 2
    assert c._dropped == set()
    assert ask(c).text == "好" and body(server)["thinking"] == {"type": "disabled"}
    with pytest.raises(ModelError):                           # (answered once with the field: an ordinary 400 from now on)
        ask(c)
    assert len(server.requests) == 4


def test_the_openai_protocol_keeps_its_habits(tmp_path, server):
    """off = disabled and temperature 0 as before; ``low`` has no common word there and names nothing; a configured
    temperature is sent as written."""
    server.add(Step(oa("好")), Step(oa("好")), Step(oa("好")))
    ask(client_for(tmp_path, server, thinking="off"))
    assert body(server)["thinking"] == {"type": "disabled"} and body(server)["temperature"] == 0
    ask(client_for(tmp_path, server, thinking="low", temperature=0.3))
    assert "thinking" not in body(server) and body(server)["temperature"] == 0.3
    ask(client_for(tmp_path, server, thinking="default"))
    assert "thinking" not in body(server) and "cache_control" not in json.dumps(body(server))


def test_what_a_server_refuses_is_learnt_safely_from_many_threads(tmp_path, monkeypatch):
    """Sixteen looks ask at once a server that refuses ``thinking``: every one is answered, none crashes on the shared
    set, and after the first lesson nobody sends the field again."""
    client = Client(make_settings(tmp_path, 1, "anthropic", thinking="off"), sleep=lambda s: None)
    posted, lock = [], threading.Lock()

    def post(url, headers, request_body, key):
        with lock:
            posted.append(request_body)
        time.sleep(0.01)
        if "thinking" in request_body:
            raise ModelError("refused", "模型不接受这次请求。", detail="thinking: not supported", status=400)
        return an("好")

    monkeypatch.setattr(client, "_post", post)
    lanes = [client, client.background(), client.variant("low")]
    answers, errors = [], []

    def one(n):
        try:
            answers.append(lanes[n % 3].chat("s", [user(text(f"q{n}"))], []).text)
        except Exception as e:                                # (a test thread: whatever it is, the test says it)
            errors.append(e)

    threads = [threading.Thread(target=one, args=(n,)) for n in range(16)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(20)
    assert errors == [] and answers == ["好"] * 16
    assert {"thinking.disabled", "thinking.enabled"} <= client._dropped
    before = len(posted)
    client.chat("s", [user(text("再问"))], [])
    assert len(posted) == before + 1 and "thinking" not in posted[-1]


@pytest.mark.parametrize("provider, word", [
    ({"thinking": "fast"}, "thinking"), ({"thinking_budget": 512}, "thinking_budget"), ({"thinking_budget": "2048"}, "thinking_budget"),
    ({"thinking_budget": True}, "thinking_budget"), ({"thinking_budget": 16000}, "max_tokens"),
    ({"thinking_budget": 4096, "max_tokens": 4096}, "max_tokens"), ({"thinking": "low", "max_tokens": 1024}, "max_tokens"),
    ({"background_thinking": "low", "max_tokens": 800}, "max_tokens"), ({"temperature": 3}, "temperature"),
    ({"temperature": "0"}, "temperature"), ({"temperature": True}, "temperature"), ({"prompt_cache": "yes"}, "prompt_cache"),
    ({"prompt_cache": 1}, "prompt_cache"), ({"background_thinking": "fast"}, "background_thinking"),
    ({"thinking_effort": "low"}, "不认识"),
], ids=lambda v: json.dumps(v) if isinstance(v, dict) else v)
def test_settings_refuse_a_provider_that_cannot_work(provider, word):
    with pytest.raises(agent_settings.SettingsError) as e:
        agent_settings.provider_of({"agent": {"provider": {"key_file": "k.txt", **provider}}})
    assert word in str(e.value)


def test_settings_take_the_new_provider_keys_and_default_them_safely():
    plain = agent_settings.provider_of({"agent": {"provider": {"key_file": "k.txt"}}})
    assert (plain["thinking"], plain["thinking_budget"], plain["temperature"], plain["prompt_cache"],
            plain["background_thinking"]) == ("default", 0, None, True, "")
    got = agent_settings.provider_of({"agent": {"provider": {
        "key_file": "k.txt", "protocol": "anthropic", "thinking": "low", "thinking_budget": 2048, "temperature": 0,
        "prompt_cache": False, "background_thinking": "off", "max_tokens": 4096}}})
    assert (got["thinking"], got["thinking_budget"], got["temperature"], got["prompt_cache"], got["background_thinking"]) == (
        "low", 2048, 0, False, "off")
    assert agent_settings.provider_of({"agent": {"provider": {"key_file": "k.txt", "background_thinking": None,
                                                              "thinking_budget": None}}})["background_thinking"] == ""


# ═══ ② the prompt-cache breakpoints ════════════════════════════════════════════════════════════════════════════

def cached(tmp_path, server, **provider):
    return client_for(tmp_path, server, "anthropic", **{"thinking": "default", **provider})


def test_three_breakpoints_system_last_tool_and_the_newest_messages_last_block(tmp_path, server):
    server.add(Step(an("好")))
    assert agent_settings.DEFAULT_PROVIDER["prompt_cache"] is True
    history = [user(text("第一句")), {"role": "assistant", "content": [text("我查")]}, user(text("第二句"), text("最后一句"))]
    cached(tmp_path, server).chat("系统话", history, [model_tool("lookup"), model_tool("orders"), model_tool("returns")])
    b = body(server)
    assert b["system"] == [{"type": "text", "text": "系统话", "cache_control": MARK}]
    assert [("cache_control" in t) for t in b["tools"]] == [False, False, True] and b["tools"][-1]["name"] == "returns"
    assert b["messages"][-1]["content"] == [{"type": "text", "text": "第二句"},
                                            {"type": "text", "text": "最后一句", "cache_control": MARK}]
    assert [where for where, _ in marks(b)] == ["system", "tools", "messages"]      # three: the endpoint allows four
    assert all("cache_control" not in blk for m in b["messages"][:-1] for blk in m["content"])


def test_the_breakpoint_sits_on_a_tool_result_and_the_history_is_never_changed(tmp_path, server):
    server.add(Step(an("好")))
    history = [user(text("查一下")),
               {"role": "assistant", "content": [{"type": "tool_use", "id": "c1", "name": "lookup", "args": {"q": "x"}}]},
               user({"type": "tool_result", "id": "c1", "text": "三张单"})]
    before = copy.deepcopy(history)
    tools = [model_tool()]
    cached(tmp_path, server).chat("系统话", history, tools)
    last = body(server)["messages"][-1]["content"]
    assert last == [{"type": "tool_result", "tool_use_id": "c1", "content": "三张单", "cache_control": MARK}]
    assert history == before and "cache_control" not in json.dumps(tools[0].schema)
    assert len(marks(body(server))) == 3


def test_thinking_blocks_that_go_back_as_they_came_are_never_marked_or_touched(tmp_path, server):
    """A message that ends with what the model sent (kept verbatim in ``extra``): the mark goes on a copy of its last
    block that may carry one, never on a thinking block, never into the stored message."""
    server.add(Step(an("好")))
    raw = [{"type": "text", "text": "我想好了"}, {"type": "thinking", "thinking": "……", "signature": "sig"}]
    history = [user(text("在吗")), {"role": "assistant", "content": [text("我想好了")], "extra": {"anthropic_content": raw}}]
    before = copy.deepcopy(history)
    cached(tmp_path, server).chat("系统话", history, [])
    sent = body(server)["messages"][-1]["content"]
    assert sent[0] == {"type": "text", "text": "我想好了", "cache_control": MARK} and sent[1] == raw[1]
    assert history == before and "cache_control" not in raw[0]


def test_no_tools_and_an_empty_system_make_fewer_breakpoints_never_an_empty_block(tmp_path, server):
    server.add(Step(an("好")), Step(an("好")))
    c = cached(tmp_path, server)
    c.chat("系统话", [user(text("在吗"))], [])
    assert [where for where, _ in marks(body(server))] == ["system", "messages"] and "tools" not in body(server)
    c.chat("", [user(text("在吗"))], [model_tool()])
    assert body(server)["system"] == "" and [where for where, _ in marks(body(server))] == ["tools", "messages"]


def test_prompt_cache_off_is_the_plain_request(tmp_path, server):
    server.add(Step(an("好")))
    cached(tmp_path, server, prompt_cache=False).chat("系统话", [user(text("在吗"))], [model_tool()])
    assert body(server)["system"] == "系统话" and marks(body(server)) == []


def test_a_gateway_that_names_cache_control_in_its_400_gets_the_plain_request_from_then_on(tmp_path, server):
    server.add(Step(REFUSED_CACHE, 400), Step(an("好")), Step(an("又好")))
    c = cached(tmp_path, server, thinking="off")
    assert c.chat("系统话", [user(text("在吗"))], [model_tool()]).text == "好"
    assert len(marks(body(server, 0))) == 3
    assert marks(body(server, 1)) == [] and body(server, 1)["system"] == "系统话"
    assert body(server, 1)["thinking"] == {"type": "disabled"}          # (only what was named is dropped)
    assert c.chat("系统话", [user(text("在吗"))], [model_tool()]).text == "又好" and marks(body(server, 2)) == []
    assert c._dropped == {"cache_control"} and len(server.requests) == 3


def test_a_gateway_that_only_says_bad_request_is_asked_once_without_the_extras(tmp_path, server):
    """It names nothing: the request goes once more without the optional fields; answered, they are dropped for good."""
    server.add(Step(REFUSED_PLAIN, 400), Step(an("好")), Step(an("又好")))
    c = cached(tmp_path, server)
    assert c.chat("系统话", [user(text("在吗"))], [model_tool()]).text == "好"
    assert len(marks(body(server, 0))) == 3 and marks(body(server, 1)) == []
    assert c.chat("系统话", [user(text("在吗"))], [model_tool()]).text == "又好"
    assert marks(body(server, 2)) == [] and "cache_control" in c._dropped and len(server.requests) == 3


def test_a_request_that_is_refused_without_the_extras_as_well_keeps_them_and_says_the_first_reason(tmp_path, server):
    server.add(Step({"type": "error", "error": {"message": "prompt is too long"}}, 400), Step(REFUSED_PLAIN, 400), Step(an("好")))
    c = cached(tmp_path, server)
    with pytest.raises(ModelError) as e:
        c.chat("系统话", [user(text("在吗"))], [model_tool()])
    assert e.value.kind == "refused" and "prompt is too long" in e.value.text and len(server.requests) == 2
    assert c._dropped == set()
    assert c.chat("系统话", [user(text("在吗"))], [model_tool()]).text == "好" and len(marks(body(server))) == 3


def test_extras_a_server_has_answered_are_not_doubted_by_a_later_400(tmp_path, server):
    """Once a request with the breakpoints was answered, an ordinary 400 costs no second request."""
    server.add(Step(an("好")), Step(REFUSED_PLAIN, 400), Step(an("又好")))
    c = cached(tmp_path, server)
    c.chat("系统话", [user(text("在吗"))], [model_tool()])
    with pytest.raises(ModelError):
        c.chat("系统话", [user(text("在吗"))], [model_tool()])
    assert len(server.requests) == 2 and c._dropped == set()
    assert c.chat("系统话", [user(text("在吗"))], [model_tool()]).text == "又好" and len(marks(body(server))) == 3


def test_the_trajectory_shows_whether_the_cache_was_read(tmp_path, server):
    answer = an("好")
    answer["usage"] = {"input_tokens": 12, "output_tokens": 5, "cache_read_input_tokens": 41000, "cache_creation_input_tokens": 300}
    server.add(Step(answer), Step(an("好", tokens=(9, 2))))
    c = cached(tmp_path, server)
    assert ask(c).usage == {"in": 41312, "out": 5, "cache_read": 41000, "cache_write": 300}
    assert ask(c).usage == {"in": 9, "out": 2}


def test_a_turn_of_several_requests_moves_the_last_breakpoint_and_keeps_three(tmp_path, server):
    """A real loop: each request marks the newest message's end, so the next one reads what this one wrote."""
    server.add(Step(an("", [("lookup", {"q": "甲"})])), Step(an("查到了")))
    s = make_settings(tmp_path, server.port, "anthropic", thinking="default")
    agent_settings.prepare(s)
    registry = Registry()
    registry.add(model_tool())
    session = Session(s, registry, Client(s, sleep=lambda x: None), say=lambda x: None)
    session.turn("帮我查甲")
    first, second = body(server, 0), body(server, 1)
    assert len(marks(first)) == len(marks(second)) == 3
    assert first["system"] == second["system"] and first["tools"] == second["tools"]      # (the prefix is the same bytes)
    assert second["messages"][-1]["content"][-1]["type"] == "tool_result"
    assert "cache_control" in second["messages"][-1]["content"][-1]
    assert all("cache_control" not in blk for m in second["messages"][:-1] for blk in m["content"])
    assert "cache_control" not in json.dumps(session.history, ensure_ascii=False)


# ═══ ③ the looks on background_thinking ════════════════════════════════════════════════════════════════════════

def test_background_is_the_same_client_with_the_lighter_level_and_shares_what_was_learnt(tmp_path, server):
    main = client_for(tmp_path, server, "anthropic", thinking="default", thinking_budget=4096, background_thinking="off")
    light = main.background()
    assert light is not main and light.provider["thinking"] == "off" and main.provider["thinking"] == "default"
    assert light._dropped is main._dropped and light._lock is main._lock and light._taken is main._taken
    assert {k: v for k, v in light.provider.items() if k != "thinking"} == {k: v for k, v in main.provider.items() if k != "thinking"}
    server.add(Step(an("轻")), Step(an("重")))
    assert ask(light).text == "轻" and body(server)["thinking"] == {"type": "disabled"}
    assert ask(main).text == "重" and body(server)["thinking"] == {"type": "enabled", "budget_tokens": 4096}


@pytest.mark.parametrize("main, background, same", [("default", "", True), ("off", "off", True), ("default", None, True),
                                                    ("default", "low", False), ("off", "default", False), ("default", "weird", True)])
def test_background_inherits_unless_it_names_another_level(tmp_path, main, background, same):
    client = Client(make_settings(tmp_path, 1, "anthropic", thinking=main, background_thinking=background))
    light = client.background()
    assert (light is client) is same
    assert light.provider["thinking"] == (main if same else background)


def test_a_lesson_learnt_by_a_look_is_the_operators_too(tmp_path, server):
    server.add(Step(REFUSED_CACHE, 400), Step(an("好")), Step(an("好")))
    main = client_for(tmp_path, server, "anthropic", thinking="default", background_thinking="off")
    ask(main.background())
    ask(main)
    assert marks(body(server)) == [] and len(server.requests) == 3


class Lanes(ScriptClient):
    """A model client with a fast lane of its own, as ``llm.Client`` has one."""

    def __init__(self):
        super().__init__()
        self.light = ScriptClient()

    def background(self):
        return self.light


def test_a_look_runs_on_the_background_client_and_the_operators_session_on_the_main_one(d):
    lanes = Lanes()
    d.w.client = lanes
    lanes.light.replies.append(rep("不用做什么"))
    d.look()
    assert len(lanes.light.calls) == 1 and lanes.calls == []
    lanes.replies.append(rep("今天没有要你定的事"))
    d.operator_says("今天有什么要我定的")
    assert len(lanes.calls) == 1 and len(lanes.light.calls) == 1
    assert "今天有什么要我定的" in json.dumps(lanes.calls[0]["messages"], ensure_ascii=False)


def test_a_client_without_a_fast_lane_is_used_as_it_is(d):
    assert d.w._background_client() is d.w.client is d.client
    d.client.replies.append(rep("不用做什么"))
    d.look()
    assert len(d.client.calls) == 1


def test_the_real_client_gives_the_door_its_fast_lane(d, tmp_path):
    (tmp_path / "m").mkdir()
    real = Client(make_settings(tmp_path / "m", 1, "anthropic", thinking="default", background_thinking="low"))
    d.w.client = real
    assert d.w._background_client().provider["thinking"] == "low" and d.w.client.provider["thinking"] == "default"


# ═══ ④ picture_cut hands its pieces back; view_image takes several ═════════════════════════════════════════════

def read_settings(tmp_path, **more):
    home = tmp_path / "home"
    home.mkdir(parents=True, exist_ok=True)
    settings = agent_settings.Settings(home=home, config={}, config_file=home / "config.json", provider={}, max_steps=40,
                                       preview_minutes=30, keep_days=14, workspace=home / "agent" / "workspace", **more)
    agent_settings.prepare(settings)
    return settings


class Recorder:
    """Stands in for ``agent.assist.run``: remembers argv, answers what a test queued (or what ``answer`` works out)."""

    def __init__(self):
        self.calls, self.answer, self.work = [], (0, "", ""), None

    def __call__(self, settings, workspace, argv, timeout=None):
        self.calls.append(list(argv))
        if self.work is not None:
            self.work(argv)
        return self.answer(argv) if callable(self.answer) else self.answer


@pytest.fixture
def st(tmp_path):
    return read_settings(tmp_path)


@pytest.fixture
def ctx(st):
    return Ctx(settings=st, session="s-p85", workspace=st.workspace)


@pytest.fixture
def registry(st):
    return agent_tools.all_tools(st)


@pytest.fixture
def run(monkeypatch):
    recorder = Recorder()
    monkeypatch.setattr(agent_assist, "run", recorder)
    return recorder


def picture(ctx, name, data=None):
    path = Path(ctx.workspace) / "图片" / name
    path.write_bytes(data or png_bytes())
    return path


def cut_text(names):
    return "\n".join(["切好了：图片/拼图.png（800×800 像素）左 0、上 0、右 1、下 1 这一块，分成几格：",
                      *[f"  图片/{n}：第 {k} 格（400×400 像素）" for k, n in enumerate(names, 1)],
                      "（先看一眼切出来的图，切歪了就改数字再切）"])


def test_one_result_shows_as_many_pictures_as_the_loop_lets_through():
    assert local_tools.PICTURES_PER_RESULT == loop.IMAGES_PER_RESULT == 4


def test_picture_cut_hands_back_the_pieces_it_made(registry, ctx, run):
    picture(ctx, "拼图.png")
    names = ["拼图-切-1.jpg", "拼图-切-2.jpg"]
    for n in names:
        picture(ctx, n)
    run.answer = (0, cut_text(names), "")
    got = registry.call(ctx, "picture_cut", {"picture": "图片/拼图.png", "box": [0, 0, 1, 0.5], "grid": "2x1"})
    assert not got.error and [p.name for p in got.images] == names
    assert "已经附在这条结果里" in got.text and "不用再 view_image" in got.text and "切好了" in got.text
    assert run.calls == [["cut", "图片/拼图.png", "0.0,0.0,1.0,0.5", "--grid", "2x1"]]


def test_a_cut_into_more_than_four_shows_four_and_names_the_rest_for_one_view(registry, ctx, run):
    picture(ctx, "拼图.png")
    names = [f"拼图-切-{n}.jpg" for n in range(1, 7)]
    for n in names:
        picture(ctx, n)
    run.answer = (0, cut_text(names), "")
    got = registry.call(ctx, "picture_cut", {"picture": "图片/拼图.png", "box": [0, 0, 1, 1], "grid": "3x2"})
    assert [p.name for p in got.images] == names[:4]
    assert "还有 2 张没附上" in got.text and "图片/拼图-切-5.jpg、图片/拼图-切-6.jpg" in got.text and "paths" in got.text
    rest = registry.call(ctx, "view_image", {"paths": ["图片/拼图-切-5.jpg", "图片/拼图-切-6.jpg"]})
    assert [p.name for p in rest.images] == names[4:]


@pytest.mark.parametrize("with_link", [False, True])
def test_only_real_pieces_inside_the_work_folder_are_attached(registry, ctx, run, tmp_path, with_link):
    picture(ctx, "拼图.png")
    picture(ctx, "拼图-切-1.jpg")
    outside = tmp_path / "别处-切-1.jpg"
    outside.write_bytes(png_bytes())
    if with_link:
        make_link(Path(ctx.workspace) / "图片" / "连出去-切-1.jpg", outside)
    run.answer = (0, cut_text(["拼图-切-1.jpg", "没有这张-切-2.jpg", "../../../别处-切-1.jpg", "连出去-切-1.jpg"]), "")
    got = registry.call(ctx, "picture_cut", {"picture": "图片/拼图.png", "box": [0, 0, 1, 1]})
    assert [p.name for p in got.images] == ["拼图-切-1.jpg"]


def test_a_cut_that_was_refused_is_an_error_without_pictures(registry, ctx, run):
    picture(ctx, "拼图.png")
    picture(ctx, "拼图-切-1.jpg")                          # (an earlier cut's piece: not this call's)
    run.answer = (1, "切出来的每一块太小了（10×10 像素，至少 20）：框大一点或者格子少一点", "")
    got = registry.call(ctx, "picture_cut", {"picture": "图片/拼图.png", "box": [0, 0, 1, 1], "grid": "4x4"})
    assert got.error and got.images == [] and "太小" in got.text


def test_picture_cut_no_longer_tells_the_model_to_view_every_piece(registry):
    about = registry.get("picture_cut").about
    assert "切完用 view_image 看一眼" not in about and "直接附在结果里" in about and "不用再 view_image" in about


def test_the_real_cut_through_the_real_subprocess_shows_its_four_pieces(registry, ctx):
    """Nothing faked: assist.py cuts a 2x2 picture in the work folder and the tool result carries the four pieces."""
    image = pytest.importorskip("PIL.Image")
    Path(ctx.settings.config_file).write_text("{}", encoding="utf-8")     # (assist.py wants a config.json it can read)
    image.new("RGB", (240, 240), "white").save(str(Path(ctx.workspace) / "图片" / "四宫格.png"))
    got = registry.call(ctx, "picture_cut", {"picture": "图片/四宫格.png", "box": [0, 0, 1, 1], "grid": "2x2"})
    assert not got.error, got.text
    assert [p.name for p in got.images] == [f"四宫格-切-{n}.jpg" for n in range(1, 5)]
    assert all(p.is_file() and p.stat().st_size > 0 for p in got.images)


def test_four_cuts_cost_four_requests_not_eight(st, registry, run):
    """The measured ping-pong: a cut, a view, a cut, a view …  Now the cut's own result carries the picture: the model
    asks for the next cut straight away, and the history shows each piece where it was made."""
    ctx_pictures = Path(st.workspace) / "图片"
    for n in range(1, 5):
        (ctx_pictures / f"图{n}.png").write_bytes(png_bytes())
        (ctx_pictures / f"图{n}-切-1.jpg").write_bytes(png_bytes())
    run.answer = lambda argv: (0, cut_text([Path(argv[1]).stem + "-切-1.jpg"]), "")
    client = ScriptClient(*[rep("", ("picture_cut", {"picture": f"图片/图{n}.png", "box": [0, 0, 1, 1]})) for n in range(1, 5)],
                          rep("四张都切好了"))
    session = Session(st, registry, client, say=lambda x: None)
    session.turn("把这四张图各切一块")
    assert len(client.calls) == 5 and len(run.calls) == 4          # (four cuts and the closing answer: no view_image)
    results = [b for m in session.history for b in m["content"] if isinstance(b, dict) and b.get("type") == "tool_result"]
    assert [Path(b["images"][0]).name for b in results] == [f"图{n}-切-1.jpg" for n in range(1, 5)]


def test_view_image_shows_several_pictures_in_one_call(registry, ctx):
    names = ["a.png", "b.png", "c.png", "d.png"]
    for n in names:
        picture(ctx, n)
    got = registry.call(ctx, "view_image", {"paths": [f"图片/{n}" for n in names]})
    assert not got.error and [p.name for p in got.images] == names
    assert "4 张图放给你看了" in got.text and all(f"图片/{n}" in got.text for n in names)
    assert got.text.index("图片/a.png") < got.text.index("图片/d.png")


def test_view_image_with_one_path_is_as_it_was(registry, ctx):
    picture(ctx, "a.png")
    got = registry.call(ctx, "view_image", {"path": "图片/a.png"})
    assert not got.error and [p.name for p in got.images] == ["a.png"]
    assert got.text.startswith("图 图片/a.png（") and got.text.endswith("放给你看了。")
    for empty in ([], None, ""):
        assert registry.call(ctx, "view_image", {"path": "图片/a.png", "paths": empty}).text == got.text
    assert registry.call(ctx, "view_image", {}).error and registry.call(ctx, "view_image", {"path": "图片/没有.png"}).error


def test_path_and_paths_together_are_one_list_without_repeats(registry, ctx):
    for n in ("a.png", "b.png"):
        picture(ctx, n)
    got = registry.call(ctx, "view_image", {"path": "图片/a.png", "paths": ["图片/b.png", "图片/a.png", "图片/b.png"]})
    assert [p.name for p in got.images] == ["a.png", "b.png"]
    one = registry.call(ctx, "view_image", {"paths": "图片/b.png"})          # (a single path written as text)
    assert [p.name for p in one.images] == ["b.png"]


def test_more_than_four_pictures_at_once_is_refused_in_plain_words(registry, ctx):
    for n in range(5):
        picture(ctx, f"{n}.png")
    got = registry.call(ctx, "view_image", {"paths": [f"图片/{n}.png" for n in range(5)]})
    assert got.error and got.images == [] and "一次最多看 4 张" in got.text
    assert registry.call(ctx, "view_image", {"paths": {"a": 1}}).error


def test_one_picture_that_cannot_be_shown_does_not_cost_the_others(registry, ctx, tmp_path):
    picture(ctx, "a.png")
    picture(ctx, "b.png")
    (Path(ctx.workspace) / "图片" / "字.txt").write_text("x", encoding="utf-8")
    outside = tmp_path / "x.png"
    outside.write_bytes(png_bytes())
    got = registry.call(ctx, "view_image", {"paths": ["图片/a.png", "图片/没有.png", str(outside), "图片/b.png"]})
    assert not got.error and [p.name for p in got.images] == ["a.png", "b.png"]
    assert got.text.count("没放：") == 2 and "没有这张图" in got.text and "第 2 张：图片/b.png" in got.text
    none = registry.call(ctx, "view_image", {"paths": ["图片/没有.png", "图片/字.txt"]})
    assert none.error and none.images == [] and "一张都没放成" in none.text and "不是图片" in none.text


def test_the_schema_offers_paths_and_requires_neither(registry):
    schema = registry.get("view_image").schema
    assert schema["properties"]["paths"] == {"type": "array", "items": {"type": "string"}, "maxItems": 4}
    assert schema["properties"]["path"] == {"type": "string"} and schema["required"] == []
    assert "paths" in registry.get("view_image").about and registry.get("view_image").parallel_safe is True


# ═══ ⑤ compare_sheet: the hat index on a budget, then a plain local sheet ══════════════════════════════════════

CDN = "https://p3-demo.ecombdimg.com/img/"


def with_pictures(pc, local=(), remote=()):
    """The catalogue's products that have ``local`` codes get a main picture under assets/products/ (the sync's
    ``image_file``); the ones with ``remote`` codes only an address on the platform's picture CDN."""
    image = pytest.importorskip("PIL.Image")
    path = pc.ws / "kb" / "products.json"
    catalog = json.loads(path.read_text(encoding="utf-8"))
    (pc.ws / "assets" / "products").mkdir(parents=True, exist_ok=True)
    for item in catalog["platforms"]["dy"]["items"]:
        codes = {str(s.get("code") or "") for s in item.get("skus") or []}
        if codes & set(local):
            name = f"dy-{item['id']}.png"
            image.new("RGB", (80, 60), "#cc8844").save(str(pc.ws / "assets" / "products" / name))
            item["image_file"] = f"assets/products/{name}"
        if codes & set(remote) or codes & set(local):
            item["image"] = f"{CDN}{item['id']}.png"
    path.write_text(json.dumps(catalog, ensure_ascii=False), encoding="utf-8")
    image.new("RGB", (120, 90), "#446688").save(str(pc.ws / "图片" / "1.jpg"), "JPEG")
    return catalog


def agent_config(pc, **agent):
    path = pc.home / "config.json"
    config = json.loads(path.read_text(encoding="utf-8"))
    config["agent"] = {**config.get("agent", {}), **agent}
    path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")


def no_fetch(*a, **k):
    raise AssertionError("no picture may be downloaded here")


def sheet_line(out):
    return next(l for l in out.splitlines() if l.startswith("对图单："))


def picture_bytes():
    import io
    image = pytest.importorskip("PIL.Image")
    buf = io.BytesIO()
    image.new("RGB", (64, 64), "#22aa66").save(buf, "PNG")
    return buf.getvalue()


def test_the_budget_is_sixty_seconds_for_every_six_rows_and_zero_turns_it_off(assist_tool, pc):
    env = assist_tool.load()
    assert (assist_tool.sheet_budget(env, 1), assist_tool.sheet_budget(env, 6), assist_tool.sheet_budget(env, 7),
            assist_tool.sheet_budget(env, 24)) == (60.0, 60.0, 120.0, 240.0)
    assert assist_tool.SHEET_FAST_SEC == agent_settings.DEFAULTS["sheet_fast_sec"]
    assert assist_tool.SHEET_FETCH_WORKERS == agent_settings.DEFAULTS["sheet_fetch_workers"]
    assert assist_tool.SHEET_FETCH_TIMEOUT_SEC == agent_settings.DEFAULTS["sheet_fetch_timeout_sec"]
    agent_config(pc, sheet_fast_sec=20)
    assert assist_tool.sheet_budget(assist_tool.load(), 13) == 60.0
    agent_config(pc, sheet_fast_sec=0)
    assert assist_tool.sheet_budget(assist_tool.load(), 3) == 0.0
    agent_config(pc, sheet_fast_sec="很快")                     # (not a number: the default, never a crash)
    assert assist_tool.sheet_budget(assist_tool.load(), 3) == 60.0


def test_a_slow_hat_index_is_stopped_at_the_budget_and_the_local_sheet_comes_from_the_cached_pictures(
        assist_tool, pc, hat, capsys, monkeypatch):
    """The 137 s case: the index is still asking the platform for a SKU photo.  It is stopped at the budget and the
    operator gets a sheet in seconds from the main pictures already under assets/products/: nothing is downloaded."""
    with_pictures(pc, local=(CODE_A, CODE_C))
    agent_config(pc, sheet_fast_sec=1)
    monkeypatch.setattr(assist_tool, "fetch_picture", no_fetch)
    hat.answers(sleep=30)
    started = time.monotonic()
    code, out = sheet(assist_tool, capsys, f"图片/1.jpg={CODE_A}", f"图片/1.jpg={CODE_C}")
    assert code == 0 and time.monotonic() - started < 15, out
    line = sheet_line(out)
    assert "本地简版" in line and "整款，不分颜色" in line and "只给运营看" in line
    made = Path(line[len("对图单："):line.index("（")])
    local = made.with_name(made.name.replace("-local-picks.jpg", "-local.jpg"))     # (P12: what he gets is it grouped by
    assert made.is_file() and made.name.endswith("-local-picks.jpg") and local.is_file()   #  her picture, the sheet beside it)
    assert made.read_bytes()[:3] == local.read_bytes()[:3] == b"\xff\xd8\xff"
    assert "帽子图库这次没出对图单（超时" in out and "没有做图库核对" in out and "建单预览还是要图库自己的对图单" in out
    assert out.count("！要再看：图库没核对") == 2 and "有「！要再看」的行" in out and "√" not in out
    assert [p.name for p in sheets(pc)] == [made.parent.name]    # (the stopped run's own folder is gone)
    image = pytest.importorskip("PIL.Image")
    with image.open(str(local)) as im:
        assert im.size == (360 * 2 + 520, 360 * 2)
        assert im.getpixel((360 + 180, 180))[0] > 150 and im.getpixel((360 + 180, 180))[2] < 120   # (the product's picture)


def test_missing_pictures_are_downloaded_side_by_side_within_the_bound(assist_tool, pc, hat, capsys, monkeypatch):
    """Three products without a local picture: three downloads of 0.5 s each run together (two at a time here), not
    one after the other, and never more than ``agent.sheet_fetch_workers`` at once."""
    with_pictures(pc, remote=(CODE_A, CODE_C))
    catalog = json.loads((pc.ws / "kb" / "products.json").read_text(encoding="utf-8"))
    items = catalog["platforms"]["dy"]["items"]
    extra = []
    for n, item in enumerate(i for i in items if not any(s.get("code") for s in i.get("skus") or [])):
        if len(extra) == 2 or not item.get("skus"):
            continue
        item["skus"][0]["code"] = f"A7269902{n:03d}A-F"
        item["image"] = f"{CDN}{item['id']}.png"
        extra.append(item["skus"][0]["code"])
    (pc.ws / "kb" / "products.json").write_text(json.dumps(catalog, ensure_ascii=False), encoding="utf-8")
    codes = [CODE_A, CODE_C, *extra]
    assert len(codes) >= 3
    agent_config(pc, sheet_fetch_workers=2, sheet_fetch_timeout_sec=5)
    state = {"now": 0, "most": 0, "urls": []}
    lock = threading.Lock()
    data = picture_bytes()

    def fetch(url, platform, timeout):
        with lock:
            state["now"] += 1
            state["most"] = max(state["most"], state["now"])
            state["urls"].append((url, platform, timeout))
        time.sleep(0.5)
        with lock:
            state["now"] -= 1
        return data

    monkeypatch.setattr(assist_tool, "fetch_picture", fetch)
    hat.answers(exit=3, stdout="", stderr="boom")
    started = time.monotonic()
    code, out = sheet(assist_tool, capsys, *[f"图片/1.jpg={c}" for c in codes])
    took = time.monotonic() - started
    assert code == 0, out
    assert state["most"] == 2 and len(state["urls"]) == len(codes)
    assert took < 0.5 * len(codes) + 2.0                        # (side by side: 2 rounds of 0.5 s, not one each)
    assert all(u.startswith(CDN) and p == "dy" and t == 5.0 for u, p, t in state["urls"])
    assert out.count("！要再看：图库没核对") == len(codes) and "出错（退出码 3）" in out


def test_a_picture_already_on_this_computer_is_never_downloaded(assist_tool, pc, hat, capsys, monkeypatch):
    with_pictures(pc, local=(CODE_A,), remote=(CODE_C,))
    asked = []
    data = picture_bytes()
    monkeypatch.setattr(assist_tool, "fetch_picture", lambda url, platform, timeout: asked.append(url) or data)
    hat.answers(exit=3, stdout="", stderr="boom")
    code, out = sheet(assist_tool, capsys, f"图片/1.jpg={CODE_A}", f"图片/1.jpg={CODE_C}")
    assert code == 0 and len(asked) == 1, out
    made = Path(sheet_line(out)[len("对图单："):sheet_line(out).index("（")])
    refs = sorted(p.name for p in made.parent.iterdir() if p.name.startswith("ref-"))
    assert len(refs) == 1 and refs[0].endswith(".png")           # (the download is kept in the run's own folder)
    assert not any(p.name.startswith("ref-") for p in (pc.ws / "assets" / "products").iterdir())


def test_a_dead_link_and_a_link_that_hangs_cost_their_own_tiles_only(assist_tool, pc, monkeypatch):
    """One picture is refused, one never comes: the sheet is made at the bound with the one that arrived, and the two
    rows say there is no picture of theirs."""
    pytest.importorskip("PIL.Image")
    with_pictures(pc, remote=(CODE_A, CODE_C))
    env = assist_tool.load()
    data, release = picture_bytes(), threading.Event()

    def fetch(url, platform, timeout):
        if "dead" in url:
            raise RuntimeError("下载不了（HTTPError）")
        if "hang" in url:
            release.wait(20)
            raise RuntimeError("太慢")
        return data

    out_dir = pc.tmp / "run"
    out_dir.mkdir()
    started = time.monotonic()
    got = assist_tool.fetch_missing({"好": ("dy", CDN + "ok.png"), "坏": ("dy", CDN + "dead.png"), "卡": ("dy", CDN + "hang.png"),
                                     "假": ("dy", CDN + "text.png")}, out_dir, workers=4, timeout=0.3,
                                    fetch=lambda u, p, t: b"not a picture" if "text" in u else fetch(u, p, t))
    took = time.monotonic() - started
    release.set()
    assert took < 0.3 * assist_tool.SHEET_FETCH_ROUNDS + 3.0      # (the hanging one is not waited for)
    assert isinstance(got["好"], Path) and got["好"].is_file() and got["好"].parent == out_dir
    assert got["坏"] == "下载不了（HTTPError）" and got["卡"] == "太慢，没等" and got["假"] == "下回来的不是图片"

    release.clear()
    agent_number = assist_tool.agent_number
    monkeypatch.setattr(assist_tool, "agent_number", lambda e, key, default, low, high:
                        0.3 if key == "sheet_fetch_timeout_sec" else agent_number(e, key, default, low, high))
    catalog = env["catalog"]
    by_code = {s.get("code"): item for item in catalog["platforms"]["dy"]["items"] for s in item.get("skus") or []}
    by_code[CODE_A]["image"], by_code[CODE_C]["image"] = CDN + "ok.png", CDN + "hang.png"
    path, rows, said = assist_tool.local_sheet(env, [("图片/1.jpg", CODE_A), ("图片/1.jpg", CODE_C), ("图片/1.jpg", "A7260000000Z-F")],
                                               "超时", fetch=fetch)
    release.set()
    assert path is not None and said == "" and path.is_file()
    assert [r["sku_photo"] for r in rows] == [True, False, False] and all(r["ok"] is False and r["local"] for r in rows)
    assert rows[0]["note"].startswith("！要再看：图库没核对")
    assert "没有这款的图（太慢，没等）" in rows[1]["note"] and rows[2]["note"] == "！要再看：商品目录里没有这个编码"
    assert all(len(r["note"]) <= 80 for r in rows)               # (``sheet_lines`` clips a note at 80 characters)


def test_no_local_sheet_when_nothing_could_stand_on_its_right_half(assist_tool, pc, hat, capsys, monkeypatch):
    """The catalogue has no picture of these codes, or none could be got: a sheet of her picture beside nothing would
    only look like a comparison.  The index's own failure is said, as before."""
    hat.answers(exit=3, stdout="", stderr="boom")
    code, out = sheet(assist_tool, capsys)                       # (the fixture's catalogue: no pictures at all)
    assert code == 1 and "出错（退出码 3）" in failed(out) and sheets(pc) == []
    with_pictures(pc, remote=(CODE_A,))

    def dead(url, platform, timeout):
        raise RuntimeError("下载不了（URLError）")

    monkeypatch.setattr(assist_tool, "fetch_picture", dead)
    code, out = sheet(assist_tool, capsys)
    assert code == 1 and "出错（退出码 3）" in failed(out) and "本地简版" not in out and sheets(pc) == []


def test_budget_zero_is_the_old_behaviour_no_local_sheet(assist_tool, pc, hat, capsys, monkeypatch):
    with_pictures(pc, local=(CODE_A,))
    agent_config(pc, sheet_fast_sec=0)
    monkeypatch.setattr(assist_tool, "fetch_picture", no_fetch)
    hat.answers(exit=3, stdout="", stderr="boom")
    code, out = sheet(assist_tool, capsys)
    assert code == 1 and "出错（退出码 3）" in failed(out) and "本地简版" not in out


def test_a_sheet_the_index_made_is_used_as_it_is(assist_tool, pc, hat, capsys, monkeypatch):
    with_pictures(pc, local=(CODE_A,))
    monkeypatch.setattr(assist_tool, "fetch_picture", no_fetch)
    code, out = sheet(assist_tool, capsys)
    assert code == 0 and "本地简版" not in out and "店里这一款的模特图" in sheet_line(out) and "√" in out


def test_her_picture_that_is_not_there_is_said_and_no_sheet_is_made(assist_tool, pc, hat, capsys, monkeypatch):
    with_pictures(pc, local=(CODE_A,))
    monkeypatch.setattr(assist_tool, "fetch_picture", no_fetch)
    code, out = sheet(assist_tool, capsys, f"图片/没有这张.jpg={CODE_A}")
    assert code == 1 and "这几张图找不到" in failed(out) and "本地简版" not in out


def test_the_order_previews_gate_still_asks_the_index_itself(assist_tool, pc, hat):
    """``make_sheet`` (what a sample order's preview calls: no sheet, no order) has no budget and no local sheet: a
    picture nobody compared never counts as 「对过图」."""
    with_pictures(pc, local=(CODE_A,))
    hat.answers(exit=3, stdout="", stderr="boom")
    path, rows, problem = assist_tool.make_sheet(assist_tool.load(), [(str(pc.ws / "图片" / "1.jpg"), CODE_A)])
    assert path is None and rows == [] and "出错（退出码 3）" in problem
    assert not any("local" in p.name for folder in sheets(pc) for p in folder.iterdir())


def test_the_agents_tool_finds_the_local_sheet_by_the_same_words(st, ctx, registry, run):
    made = Path(st.home) / "assistant" / "sheets" / "20261214-101010" / "sheet-20261214-101010-local.jpg"
    made.parent.mkdir(parents=True)
    made.write_bytes(b"\xff\xd8\xff local sheet")
    picture(ctx, "1.png")
    run.answer = (0, f"对图单：{made}（本地简版，只给运营看，不发给达人；每一行：她的图 | 商品目录里这一款的主图（整款，不分颜色）；"
                     f"7 天后自动删掉）\n  帽子图库这次没出对图单（超时）：这张没有做图库核对\n  第 1 行 {CODE_A}（左边 1.png）：！要再看：图库没核对", "")
    got = registry.call(ctx, "compare_sheet", {"pairs": [{"picture": "图片/1.png", "code": CODE_A}]})
    assert not got.error and got.images == [made.resolve()] and "本地简版" in got.text


class Drip(BaseHTTPRequestHandler):
    """A picture host of the tests: /ok a picture, /drip a byte every 0.2 s for ever, /big more than is kept,
    /hop a redirect to another host's address."""

    def log_message(self, *args):
        pass

    def do_GET(self):
        try:
            if self.path == "/hop":
                self.send_response(302)
                self.send_header("Location", f"http://127.0.0.1:{self.server.server_address[1]}/elsewhere")
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.end_headers()
            if self.path == "/drip":
                for _ in range(100):
                    self.wfile.write(b"x")
                    self.wfile.flush()
                    time.sleep(0.2)
            elif self.path == "/big":
                self.wfile.write(b"x" * 5000)
            else:
                self.wfile.write(b"\x89PNG\r\n\x1a\n picture")
        except OSError:
            pass


@pytest.fixture
def host():
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Drip)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{httpd.server_address[1]}"
    httpd.shutdown()
    httpd.server_close()


def test_one_download_ends_at_its_deadline_even_when_the_link_drips(assist_tool, host, monkeypatch):
    """A socket timeout is for each step: a host that sends a byte every 0.2 s would never trip it.  The whole
    download has ``timeout`` seconds."""
    monkeypatch.setattr(assist_tool.platforms, "image_url", lambda platform, raw: "" if "elsewhere" in str(raw) else str(raw))
    assert assist_tool.fetch_picture(host + "/ok", "dy", 2.0).startswith(b"\x89PNG")
    started = time.monotonic()
    with pytest.raises(RuntimeError) as e:
        assist_tool.fetch_picture(host + "/drip", "dy", 0.6)
    assert time.monotonic() - started < 3.0 and "没下完" in str(e.value)
    with pytest.raises(RuntimeError) as e:
        assist_tool.fetch_picture(host + "/hop", "dy", 2.0)
    assert "以外的地址" in str(e.value)
    monkeypatch.setattr(assist_tool.platforms, "IMAGE_MAX_BYTES", 1000)
    with pytest.raises(RuntimeError) as e:
        assist_tool.fetch_picture(host + "/big", "dy", 2.0)
    assert "太大" in str(e.value)
    with pytest.raises(RuntimeError) as e:
        assist_tool.fetch_picture("http://127.0.0.1:1/nobody", "dy", 1.0)
    assert "下载不了" in str(e.value)


def test_only_the_platforms_own_picture_hosts_are_ever_asked(assist_tool, pc):
    """An address in the catalogue that is not on the shop's picture CDN is not an address to this tool."""
    with_pictures(pc, remote=(CODE_A,))
    env = assist_tool.load()
    for item in env["catalog"]["platforms"]["dy"]["items"]:
        item["image"] = "https://pictures.example.test/a.png"
    found = assist_tool.catalog_pictures(env, [CODE_A, CODE_B])
    assert found[CODE_A]["url"] == "" and found[CODE_A]["file"] is None and found[CODE_A]["shop"] == "dy"
    path, rows, said = assist_tool.local_sheet(env, [("图片/1.jpg", CODE_A)], "超时", fetch=no_fetch)
    assert path is None and "没有这几个编码的主图" in said


# ═══ ⑥ the short memory of the page-walking reads ══════════════════════════════════════════════════════════════

FOUND = json.dumps({"orders": [{"order_no": "YP2612090000001", "state": "已发货"}], "count": 1}, ensure_ascii=False)
NOTHING = json.dumps({"orders": [], "count": 0})


class Clock:
    def __init__(self, t=1000.0):
        self.t = t

    def __call__(self):
        return self.t


def test_the_memory_keeps_an_answer_for_its_seconds_and_no_longer():
    clock = Clock()
    cache = readcache.ReadCache(clock=clock)
    assert cache.get("k", 45) is None
    assert cache.put("k", (0, "out", ""), cache.epoch()) is True
    clock.t += 44.9
    assert cache.get("k", 45) == (0, "out", "") and cache.hits == 1
    assert cache.get("k", 10) is None and cache.size() == 0       # (a shorter time asked: too old, and dropped)
    cache.put("k", "again", cache.epoch())
    clock.t += 45
    assert cache.get("k", 45) is None
    cache.put("k", "x", cache.epoch())
    clock.t -= 5                                                  # (a clock that went back is not trusted)
    assert cache.get("k", 45) is None
    assert cache.get("k", 0) is None and cache.get("k", -1) is None


def test_clear_forgets_everything_and_an_answer_that_was_on_its_way_is_not_kept():
    cache = readcache.ReadCache(clock=Clock())
    cache.put("a", 1, cache.epoch())
    before = cache.epoch()                                        # (a read starts …)
    cache.clear()                                                 # (… something is carried out …)
    assert cache.get("a", 45) is None and cache.size() == 0
    assert cache.put("b", 2, before) is False and cache.get("b", 45) is None   # (… and what it read is not kept)
    assert cache.put("b", 2, cache.epoch()) is True and cache.get("b", 45) == 2


def test_the_memory_is_bounded_the_oldest_goes_first():
    cache = readcache.ReadCache(clock=Clock(), limit=3)
    for n in range(5):
        cache.put(n, n, cache.epoch())
    assert cache.size() == 3 and cache.get(0, 45) is None and cache.get(1, 45) is None and cache.get(4, 45) == 4


def test_the_default_is_forty_five_seconds_and_settings_check_it(tmp_path):
    assert agent_settings.DEFAULTS["read_cache_sec"] == 45.0 and read_settings(tmp_path).read_cache_sec == 45.0

    def loaded(**agent):
        path = tmp_path / f"config-{len(list(tmp_path.iterdir()))}.json"
        path.write_text(json.dumps({"agent": agent}), encoding="utf-8")
        return agent_settings.load(path)

    plain = loaded()
    assert (plain.read_cache_sec, plain.sheet_fast_sec, plain.sheet_fetch_workers, plain.sheet_fetch_timeout_sec) == (45.0, 60.0, 4, 6.0)
    got = loaded(read_cache_sec=0, sheet_fast_sec=90, sheet_fetch_workers=8, sheet_fetch_timeout_sec=2.5)
    assert (got.read_cache_sec, got.sheet_fast_sec, got.sheet_fetch_workers, got.sheet_fetch_timeout_sec) == (0.0, 90.0, 8, 2.5)
    for bad in ({"read_cache_sec": -1}, {"read_cache_sec": 601}, {"read_cache_sec": "45"}, {"read_cache_sec": True},
                {"sheet_fast_sec": -5}, {"sheet_fast_sec": 901}, {"sheet_fetch_workers": 0}, {"sheet_fetch_workers": 9},
                {"sheet_fetch_workers": 2.5}, {"sheet_fetch_timeout_sec": 0}, {"sheet_fetch_timeout_sec": 31}):
        with pytest.raises(agent_settings.SettingsError) as e:
            loaded(**bad)
        assert next(iter(bad)) in str(e.value)


@pytest.mark.parametrize("name, args", [
    ("orders", {"creator": CREATOR}), ("her_orders", {"creators": [CREATOR, "小美测试"], "days": 90}),
    ("returns", {"creator": CREATOR}), ("products", {"query": "贝雷帽"}),
])
def test_the_same_question_within_the_seconds_is_asked_once(registry, ctx, run, name, args):
    run.answer = (0, FOUND, "")
    first = registry.call(ctx, name, dict(args))
    second = registry.call(ctx, name, dict(args))
    assert len(run.calls) == 1 and second.text == first.text and not second.error
    assert readcache.SHARED.hits == 1


def test_a_hit_still_vouches_for_her_ids_in_the_session_that_asked(st, registry, ctx, run):
    """``ctx.known`` is each session's own: a second chat's look that is answered from memory gets her ids too."""
    run.answer = (0, FOUND, "")
    registry.call(ctx, "orders", {"creator": CREATOR})
    assert ctx.known == {CREATOR}
    other = Ctx(settings=st, session="another-look", workspace=st.workspace)
    got = registry.call(other, "orders", {"creator": CREATOR})
    assert len(run.calls) == 1 and other.known == {CREATOR} and json.loads(got.text)["count"] == 1
    third = Ctx(settings=st, session="a-third", workspace=st.workspace)
    registry.call(third, "her_orders", {"creators": [CREATOR, "小美测试"]})
    registry.call(third, "her_orders", {"creators": [CREATOR, "小美测试"]})
    assert third.known == {CREATOR, "小美测试"} and len(run.calls) == 2


def test_an_answer_that_found_nothing_vouches_for_nothing_from_memory_either(registry, ctx, run):
    run.answer = (0, NOTHING, "")
    registry.call(ctx, "orders", {"creator": CREATOR})
    registry.call(ctx, "orders", {"creator": CREATOR})
    assert len(run.calls) == 1 and ctx.known == set()


def test_the_question_is_its_checked_arguments_not_how_they_were_typed(registry, ctx, run):
    run.answer = (0, FOUND, "")
    registry.call(ctx, "returns", {"waybill": "sf 1234-5678 90"})
    registry.call(ctx, "returns", {"waybill": "SF1234567890"})
    assert len(run.calls) == 1
    registry.call(ctx, "returns", {"waybill": "SF1234567891"})
    registry.call(ctx, "orders", {"creator": CREATOR})
    registry.call(ctx, "orders", {"creator": CREATOR, "limit": 5})
    registry.call(ctx, "orders", {})
    assert len(run.calls) == 5


def test_a_command_that_failed_is_asked_again(registry, ctx, run):
    run.answer = (1, "聚水潭登录失效了：请在调试 Chrome 里重新登录聚水潭", "")
    assert registry.call(ctx, "her_orders", {"creators": [CREATOR]}).error
    run.answer = (0, FOUND, "")
    got = registry.call(ctx, "her_orders", {"creators": [CREATOR]})
    assert not got.error and len(run.calls) == 2
    registry.call(ctx, "her_orders", {"creators": [CREATOR]})
    assert len(run.calls) == 2


def test_an_answer_is_asked_again_after_its_seconds(registry, ctx, run, monkeypatch):
    clock = Clock()
    monkeypatch.setattr(readcache, "SHARED", readcache.ReadCache(clock=clock))
    run.answer = (0, FOUND, "")
    registry.call(ctx, "orders", {"creator": CREATOR})
    clock.t += 44
    registry.call(ctx, "orders", {"creator": CREATOR})
    assert len(run.calls) == 1
    clock.t += 2
    run.answer = (0, NOTHING, "")
    got = registry.call(ctx, "orders", {"creator": CREATOR})
    assert len(run.calls) == 2 and json.loads(got.text)["count"] == 0


@pytest.mark.parametrize("seconds", [0, -3, None, "45", True, float("nan"), 5000])
def test_zero_or_a_value_that_is_no_time_turns_the_memory_off(tmp_path, run, seconds):
    st = read_settings(tmp_path, read_cache_sec=seconds)
    registry, ctx = agent_tools.all_tools(st), Ctx(settings=st, session="s", workspace=st.workspace)
    run.answer = (0, FOUND, "")
    registry.call(ctx, "orders", {"creator": CREATOR})
    registry.call(ctx, "orders", {"creator": CREATOR})
    assert len(run.calls) == 2 and readcache.SHARED.size() == 0


def test_the_other_reads_are_never_remembered(registry, ctx, run):
    """Only the four page-walking look-ups: a single order's state, a chat, a creator's card are asked every time."""
    run.answer = (0, json.dumps({"order_no": "YP2612090000001", "state": "已发货"}), "")
    for name, args in (("order", {"order_no": "YP2612090000001"}), ("find_creator", {"text": "小美测试"}),
                       ("chat_list", {}), ("creator_card", {"name": "小美测试"}), ("shop_goods", {"query": "A7260000000A-F"})):
        registry.call(ctx, name, dict(args))
        registry.call(ctx, name, dict(args))
    assert len(run.calls) == 10 and readcache.SHARED.size() == 0
    cached_specs = sorted(s.name for s in assist_tools.specs() if s.cache)
    assert cached_specs == ["her_orders", "orders", "products", "returns"]
    assert all(s.kind == "read" for s in assist_tools.specs() if s.cache)


def test_a_batch_of_products_is_remembered_query_by_query(registry, ctx, run):
    run.answer = lambda argv: (0, json.dumps({"query": argv[1], "items": [{"code": argv[1]}]}), "")
    first = registry.call(ctx, "products", {"queries": ["贝雷帽", "渔夫帽"]})
    again = registry.call(ctx, "products", {"queries": ["渔夫帽", "棒球帽"]})
    assert len(run.calls) == 3 and not first.error and not again.error
    assert [r["query"] for r in json.loads(again.text)["results"]] == ["渔夫帽", "棒球帽"]


def test_two_homes_never_share_an_answer(tmp_path, run):
    a, b = read_settings(tmp_path / "a"), read_settings(tmp_path / "b")
    run.answer = (0, FOUND, "")
    for st in (a, b):
        agent_tools.all_tools(st).call(Ctx(settings=st, session="s", workspace=st.workspace), "orders", {"creator": CREATOR})
    assert len(run.calls) == 2


def test_two_chats_that_ask_the_same_thing_at_once_walk_the_pages_once(st, registry, run):
    """Two looks side by side asked 聚水潭 for the same creator's orders: the second waits for the first one's answer."""
    started, release = threading.Event(), threading.Event()

    def slow(argv):
        started.set()
        release.wait(10)

    run.work, run.answer = slow, (0, FOUND, "")
    results, known = [], []

    def look(n):
        ctx = Ctx(settings=st, session=f"look-{n}", workspace=st.workspace)
        results.append(registry.call(ctx, "her_orders", {"creators": [CREATOR]}))
        known.append(set(ctx.known))

    threads = [threading.Thread(target=look, args=(n,)) for n in range(3)]
    threads[0].start()
    assert started.wait(5)
    for t in threads[1:]:
        t.start()
    time.sleep(0.2)
    release.set()
    for t in threads:
        t.join(10)
    assert len(run.calls) == 1 and len(results) == 3 and all(not r.error for r in results)
    assert known == [{CREATOR}] * 3 and readcache.SHARED._flights == {}


def test_whatever_is_carried_out_empties_the_memory(d, st, registry, run):
    """A send the operator approved went out through the proposals: every remembered answer is gone, so the next
    look-up walks the pages again instead of showing the state from before the write."""
    ctx = Ctx(settings=st, session="s", workspace=st.workspace)
    run.answer = (0, FOUND, "")
    registry.call(ctx, "orders", {"creator": CREATOR})
    registry.call(ctx, "returns", {"creator": CREATOR})
    assert readcache.SHARED.size() == 2 and len(run.calls) == 2
    on_its_way = readcache.SHARED.epoch()
    proposing_run(d)
    d.look()
    assert readcache.SHARED.size() == 2                          # (a proposal is not a write)
    d.operator_says("执行 5001")
    assert d.relay.sends_to(HER) and readcache.SHARED.size() == 0
    assert readcache.SHARED.put("late", "x", on_its_way) is False
    run.answer = (0, NOTHING, "")
    got = registry.call(ctx, "orders", {"creator": CREATOR})
    assert len(run.calls) == 3 and json.loads(got.text)["count"] == 0


def test_an_executor_that_crashed_empties_the_memory_too(d, st, registry, run, monkeypatch):
    """What it did on the platform is not known: nothing read before it may be shown as the state now."""
    ctx = Ctx(settings=st, session="s", workspace=st.workspace)
    run.answer = (0, FOUND, "")
    registry.call(ctx, "orders", {"creator": CREATOR})
    proposing_run(d)
    d.look()

    def boom(*a, **k):
        raise RuntimeError("线断了")

    monkeypatch.setattr(d.proposals.kinds["send"], "execute", boom)
    d.operator_says("执行 5001")
    assert "结果不确定" in d.told()[-1] and readcache.SHARED.size() == 0


def test_a_cancelled_card_is_not_a_write(d, st, registry, run):
    ctx = Ctx(settings=st, session="s", workspace=st.workspace)
    run.answer = (0, FOUND, "")
    registry.call(ctx, "orders", {"creator": CREATOR})
    proposing_run(d)
    d.look()
    d.operator_says("取消 5001")
    assert readcache.SHARED.size() == 1
    registry.call(ctx, "orders", {"creator": CREATOR})
    assert len(run.calls) == 1


def test_the_tools_layer_reads_through_the_memory_and_only_the_proposals_clear_it():
    """The red line of the tools layer stands: no tool reaches an executor; the memory is cleared where things are
    carried out (proposals.py), read where they are looked up (assist_tools.py)."""
    root = Path(agent_settings.ROOT) / "src" / "agent"
    assert "readcache.clear()" in (root / "proposals.py").read_text(encoding="utf-8")
    for path in (root / "tools").glob("*.py"):
        source = path.read_text(encoding="utf-8")
        assert "readcache.clear(" not in source and "SHARED.clear(" not in source, path.name

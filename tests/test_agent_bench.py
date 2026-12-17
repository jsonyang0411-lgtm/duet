"""P9.2: src/agent/bench.py, shadow looks.  The same fake bot (a real HTTP server), fake clock and scripted model the door's
own tests use.  Every name, key and number is made up (``小美测试``, ``demo_01``, ``sk-test``)."""

import json
import os
import sqlite3
import stat
import sys
from pathlib import Path

import pytest

from src.agent import bench, watchstate
from src.agent import proposals as P
from src.agent.base import LOCAL, READ, Registry, Tool, ToolResult
from src.agent.llm import ModelError, Reply
from src.agent.settings import SettingsError
from src.agent.tools import wechat_tools
from src.agent.wechat import Relay, RelayError

from agent_wechat_support import ADMIN, GROUP, HER, OTHER, FakeRelay, make_env
from test_agent_loop import ScriptClient, rep

T0 = 1_800_000_000
SAY = "好的老师，表格稍后发您"


@pytest.fixture(autouse=True)
def the_guard_ends_with_the_test(monkeypatch):
    """``no_sends`` closes every Relay of the process for good, ``as_of`` changes how each reads a chat: here both are
    taken back after each test."""
    monkeypatch.setattr(Relay, "_once", Relay._once)
    monkeypatch.setattr(Relay, "chat", Relay.chat)
    monkeypatch.setattr(bench.assist_mod, "run", bench.assist_mod.run)
    monkeypatch.setitem(bench._AS_OF, "at", None)


class Env:
    """This machine as a shadow look finds it: a bot, the real agent's folder with its state, a model that follows a script."""

    def __init__(self, tmp_path):
        self.tmp = tmp_path
        self.relay = FakeRelay().start()
        (tmp_path / "home").mkdir()
        self.settings, self.clock = make_env(tmp_path / "home", self.relay)
        self.clock.t = T0
        self.relay.clock = self.clock
        self.settings.config.setdefault("agent", {}).update(concurrency={"chat_workers": 1, "enable_async_operator": False},
                                                            operator_coalesce_sec=0.0)
        state = watchstate._fresh_state()
        state["auto"] = {"private": True, "group": True, "ack": True}       # (the real door answers routine lines by itself)
        for ref in (HER, GROUP):
            state["marks"][ref] = {"scope": "ours", "scope_at": T0}
        (self.settings.agent_home / "watch.json").write_text(json.dumps(state), encoding="utf-8")
        self.key = tmp_path / "key.txt"
        self.key.write_text("sk-test\n", encoding="utf-8")
        self.clients, self.kept = {}, {}
        self.registry = Registry()
        wechat_tools.register(self.registry, self.settings)
        obj = {"type": "object", "properties": {}}
        self.registry.add(Tool("chat_read", "读聊天", obj, READ, lambda ctx, a: ToolResult("小美测试: 麻烦填一下表格", untrusted=True)))
        self.registry.add(Tool("make_sheet", "做表", obj, LOCAL, self._sheet))

    @staticmethod
    def _sheet(ctx, args):
        path = Path(ctx.workspace) / "对图单" / "填好的表.xlsx"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"PK" + b"\x00" * 30)
        return ToolResult("表做好了：对图单/填好的表.xlsx")

    def candidate(self, name, **price):
        return {"name": name, "price": price,
                "provider": {"protocol": "openai", "base_url": "https://model.invalid", "key_file": str(self.key), "model": "model-" + name}}

    def script(self, name, *replies):
        self.clients.setdefault(name, ScriptClient()).replies += list(replies)

    def more(self):
        """What a run is given in place of the real bot, model, tools and store."""
        def client(settings):
            return self.clients[settings.provider["model"][len("model-"):]]

        def proposals(settings):
            self.kept[str(settings.agent_home)] = P.Proposals(settings, clock=self.clock)
            if getattr(self, "graduated", False):
                # Exercise each independent shadow safeguard with a pre-approved unit in the temporary home.
                from src.agent.trust import Trust
                Trust(settings, self.clock)
                self.kept[str(settings.agent_home)]._q("UPDATE trust_levels SET phase='auto' WHERE unit='send.routine_ack'")
            return self.kept[str(settings.agent_home)]

        return {"make_relay": lambda s: bench.DryRelay(s, sleep=self.clock.sleep, monotonic=self.clock), "make_client": client,
                "make_registry": lambda s: self.registry, "make_proposals": proposals,
                "watcher_more": {"clock": self.clock, "sleep": self.clock.sleep}}

    def run(self, name="a", chat=HER, n=1, **price):
        return bench.run_one(self.settings, self.candidate(name, **price), chat, self.tmp / "out" / f"{name}-{n}", n=n, **self.more())

    def stop(self):
        self.relay.stop()


@pytest.fixture
def e(tmp_path):
    env = Env(tmp_path)
    yield env
    env.stop()


def a_look_that_fills_the_sheet(text=SAY):
    return [rep("", ("chat_read", {"target": HER}), ("make_sheet", {})),
            rep("", ("propose_wechat_send", {"chat": HER, "text": text})), rep("表填好了，提议了一条回复")]


# ── nothing leaves ──

def test_a_shadow_look_sends_nothing_and_says_what_it_would_have_sent(e):
    e.script("a", *a_look_that_fills_the_sheet())
    got = e.run("a")
    assert e.relay.went == [] and e.relay.posts() == []                 # the bot was never asked to send
    assert got["ok"] and got["failed"] == "" and got["to_others"] == 0 and got["executions_refused"] == 0
    card, = got["to_operator"]                                          # the card alone, as the real door sends it (P12 compact:
    assert SAY in card["text"] and "5001" in card["text"] and "表填好了，提议了一条回复" not in card["text"]   # no summary)
    assert got["proposals"] == [{"kind": "send", "title": got["proposals"][0]["title"], "state": "proposed"}]
    assert got["said"] == "表填好了，提议了一条回复" and got["outcome"] == "card"
    assert got["model_calls"] == 3 and got["tokens_in"] == 9 and got["tokens_out"] == 12
    assert got["tools"] == {"chat_read": 1, "make_sheet": 1, "propose_wechat_send": 1} and got["tool_calls"] == 3
    assert got["files"] == [{"path": "对图单/填好的表.xlsx", "bytes": 32}]
    assert "店主手动叫你看一眼" in e.clients["a"].calls[0]["messages"][0]["content"][0]["text"]


def test_a_routine_reply_the_real_door_would_send_by_itself_stays_a_proposal(e):
    """``semi`` with the private switch on: the door itself would have typed this reply.  A shadow look never does."""
    e.settings.config["agent"]["autonomy"] = {"mode": "semi"}
    e.script("a", rep("", ("propose_wechat_send", {"chat": HER, "text": "好的稍等～", "auto_ok": True})), rep("接了一句"))
    got = e.run("a")
    assert e.relay.went == [] and got["to_others"] == 0 and got["executions_refused"] == 0
    assert [p["state"] for p in got["proposals"]] == ["proposed"] and got["outcome"] == "card"


def routine_reply_with_layers_off(e, monkeypatch, *names):
    """The look whose reply the real door sends by itself, with some of the shadow run's own precautions taken away."""
    if "mode" in names:
        real = bench.shadow_settings

        def as_configured(base, provider, run_home):
            s = real(base, provider, run_home)
            s.config["agent"]["autonomy"]["mode"] = "semi"
            return s
        monkeypatch.setattr(bench, "shadow_settings", as_configured)
    if "quieted" in names:
        e.graduated = True
        monkeypatch.setattr(bench, "QUIETED", ())
    if "closed" in names:
        monkeypatch.setattr(bench, "_close", lambda proposals, asked: None)
    if "guard" in names:
        monkeypatch.setattr(bench, "no_sends", lambda: None)
    e.script("a", rep("", ("propose_wechat_send", {"chat": HER, "text": "好的稍等～", "auto_ok": True})), rep("接了一句"))
    return e.run("a")


def test_each_precaution_holds_when_the_ones_before_it_are_gone(e, monkeypatch):
    got = routine_reply_with_layers_off(e, monkeypatch, "mode", "quieted")
    assert e.relay.went == [] and got["executions_refused"] == 1 and [p["state"] for p in got["proposals"]] == ["proposed"]


def test_the_last_precaution_stops_the_executors_own_relay(e, monkeypatch):
    got = routine_reply_with_layers_off(e, monkeypatch, "mode", "quieted", "closed")
    assert e.relay.went == [] and e.relay.posts() == [] and [p["state"] for p in got["proposals"]] == ["failed"]
    assert any("影子运行" in m["text"] for m in got["to_operator"])


def test_without_any_of_them_the_reply_would_really_have_gone(e, monkeypatch):
    """The control: this is the look the four precautions are there for (a DryRelay alone does not stop it)."""
    got = routine_reply_with_layers_off(e, monkeypatch, "mode", "quieted", "closed", "guard")
    assert e.relay.sends_to(HER) == ["好的稍等～"] and got["outcome"] == "auto_done"


def test_the_way_to_an_executor_is_closed_and_counted(e):
    e.script("a", *a_look_that_fills_the_sheet())
    got = e.run("a")
    store = e.kept[got["home"]]
    assert store.operator_line("anyone", "执行 5001") is None
    assert e.relay.went == [] and bench._proposed(Path(got["home"]) / "agent.db")[0]["state"] == "proposed"


def test_after_a_shadow_run_no_relay_of_the_process_can_send(e):
    e.script("a", rep("没什么要做的"))
    e.run("a")
    plain = Relay(e.settings)
    assert plain.chats("小美测试")                                       # reads go on
    with pytest.raises(RelayError) as err:
        plain.send("s-1", HER, "这句不该出去")
    assert "影子运行" in str(err.value) and e.relay.went == [] and e.relay.posts() == []
    sheet = e.tmp / "x.png"
    sheet.write_bytes(b"\x89PNG" + b"\x00" * 20)
    with pytest.raises(RelayError):
        plain.upload(sheet)
    bench.no_sends()                                                    # (twice is once)
    assert Relay._once.shadow_guard is True


def test_the_dry_relay_writes_down_files_and_refuses_one_that_cannot_be_read(e):
    dry = bench.DryRelay(e.settings)
    sheet = e.tmp / "表.xlsx"
    sheet.write_bytes(b"PK" + b"\x00" * 10)
    assert dry.deliver("s-1", ADMIN, "请看", [(sheet, None)], 5.0) == ("sent", "")
    assert dry.records == [{"ref": ADMIN, "text": "请看", "files": [str(sheet)]}] and dry.sent("s-1")["status"] == "sent"
    with pytest.raises(RelayError):
        dry.upload(e.tmp / "没有这个文件.xlsx")
    (e.tmp / "空.xlsx").write_bytes(b"")
    with pytest.raises(RelayError):
        dry.upload(e.tmp / "空.xlsx")
    assert e.relay.went == [] and e.relay.posts() == []


# ── a home of its own ──

def test_the_real_agent_folder_is_read_and_never_written(e):
    real = e.settings.agent_home
    con = sqlite3.connect(str(real / "dossiers.db"))
    con.execute("CREATE TABLE creators (id INTEGER PRIMARY KEY, name TEXT)")
    con.execute("INSERT INTO creators (name) VALUES ('测试达人')")
    con.commit()
    con.close()
    (real / "playbook").mkdir()
    (real / "playbook" / "退样地址.md").write_text("虚构的地址卡", encoding="utf-8")
    before = {p.relative_to(real).as_posix(): p.stat().st_mtime_ns for p in real.rglob("*") if p.is_file()}
    e.script("a", *a_look_that_fills_the_sheet())
    got = e.run("a")
    home = Path(got["home"])
    assert sorted(got["seeded"]) == ["dossiers.db", "playbook", "watch.json"] and home == e.tmp / "out" / "a-1"
    assert sqlite3.connect(str(home / "dossiers.db")).execute("SELECT name FROM creators").fetchall() == [("测试达人",)]
    assert (home / "playbook" / "退样地址.md").read_text(encoding="utf-8") == "虚构的地址卡"
    assert (home / "agent.db").is_file() and (home / "metrics.jsonl").is_file() and any((home / "runs").iterdir())
    after = {p.relative_to(real).as_posix(): p.stat().st_mtime_ns for p in real.rglob("*") if p.is_file()}
    assert after == before                                              # no agent.db, no metrics.jsonl, no run, no sheet there
    assert not (real / "agent.db").exists() and not (real / "metrics.jsonl").exists()


def test_every_run_starts_without_the_cards_of_the_one_before(e):
    e.script("a", *a_look_that_fills_the_sheet())
    e.script("b", *a_look_that_fills_the_sheet("老师，表格填好了"))
    first, second = e.run("a"), e.run("b")
    assert len(first["proposals"]) == len(second["proposals"]) == 1 and first["home"] != second["home"]
    assert "5001" in second["to_operator"][0]["text"]                   # (the first card of ITS store: nothing was waiting)
    assert "还在等" not in e.clients["b"].calls[0]["messages"][0]["content"][0]["text"]


def test_shadow_settings_move_the_agent_folder_only_and_leave_the_base_alone(e):
    e.settings.config["agent"]["autonomy"] = {"mode": "full"}
    s = bench.shadow_settings(e.settings, e.candidate("a")["provider"], e.tmp / "run")
    assert s.agent_home == e.tmp / "run" and s.db_file == e.tmp / "run" / "agent.db" and s.runs_dir == e.tmp / "run" / "runs"
    assert s.local_playbook == e.tmp / "run" / "playbook" and s.workspace == e.tmp / "run" / "workspace"
    assert s.home == e.settings.home and s.config_file == e.settings.config_file
    assert s.provider["model"] == "model-a" and s.config["agent"]["provider"]["model"] == "model-a"
    assert s.config["agent"]["autonomy"]["mode"] == "manual"
    assert e.settings.config["agent"]["autonomy"] == {"mode": "full"} and "provider" not in e.settings.config["agent"]
    assert e.settings.agent_home == e.settings.home / "agent"
    with pytest.raises(SettingsError):
        bench.shadow_settings(e.settings, {**e.candidate("a")["provider"], "no_such_key": 1}, e.tmp / "run2")


def test_seeding_goes_on_without_what_is_not_there(tmp_path):
    real = tmp_path / "real"
    real.mkdir()
    (real / "agent.db").write_bytes(b"not for a run")
    (real / "dossiers.db").write_text("这不是数据库", encoding="utf-8")
    said = []
    assert bench.seed(real, tmp_path / "run", said.append) == [] and len(said) == 1 and "dossiers.db" in said[0]
    assert not (tmp_path / "run" / "agent.db").exists()


# ── what a run took ──

def test_the_timed_client_writes_down_every_request(e):
    ticks = iter([0.0, 2.5, 10.0, 11.0, 20.0, 20.5])
    inner = ScriptClient(Reply("好", [], {"role": "assistant", "content": []}, {"in": 100, "out": 7, "cache_read": 60}, "end"),
                         ModelError("rate", "忙"), rep("行"))
    inner.background = lambda: inner
    client = bench.TimedClient(inner, mono=lambda: next(ticks))
    client.chat("s", [], [])
    with pytest.raises(ModelError):
        client.background().chat("s", [], [])
    client.chat("s", [], [])
    assert client.calls == [{"sec": 2.5, "usage": {"in": 100, "out": 7, "cache_read": 60, "cache_write": 0}},
                            {"sec": 1.0, "error": "rate"}, {"sec": 0.5, "usage": {"in": 3, "out": 4, "cache_read": 0, "cache_write": 0}}]
    assert client.replies == [] and client.background().calls is client.calls


def test_a_look_the_model_fails_is_a_result_not_a_crash(e):
    e.script("a", ModelError("auth", "密钥不对，或者没有权限。"))
    got = e.run("a")
    assert not got["ok"] and "ModelError" in got["failed"] and "密钥不对" in got["failed"]
    assert got["model_errors"] == ["auth"] and got["outcome"] == "error" and e.relay.went == []
    assert got["to_operator"] and "出错" in got["to_operator"][0]["text"]    # (what the operator would have been told)


def test_a_chat_that_does_not_exist_is_a_failed_run(e):
    e.script("a")
    got = e.run("a", chat="没有这个聊天")
    assert not got["ok"] and "RelayError" in got["failed"] and got["model_calls"] == 0


def test_the_cost_is_what_the_price_says_of_the_tokens(e):
    reply = Reply("好", [], {"role": "assistant", "content": [{"type": "text", "text": "好"}]},
                  {"in": 1_000_000, "out": 100_000, "cache_read": 600_000, "cache_write": 100_000}, "end")
    e.script("a", reply)
    got = e.run("a", **{"in": 2.0, "out": 10.0, "cache_read": 0.2, "cache_write": 2.5})
    assert got["cost"] == pytest.approx(300_000 * 2.0 / 1e6 + 600_000 * 0.2 / 1e6 + 100_000 * 2.5 / 1e6 + 100_000 * 10.0 / 1e6)
    e.script("b", rep("好"))
    assert e.run("b")["cost"] is None                                   # (no price given: nothing is made up)


# ── the comparison ──

def test_the_order_lets_nobody_always_go_first():
    assert bench.order_of(["a", "b"], 2) == [("a", 1), ("b", 1), ("b", 2), ("a", 2)]
    assert bench.order_of(["a", "b", "c"], 2) == [("a", 1), ("b", 1), ("c", 1), ("b", 2), ("c", 2), ("a", 2)]
    assert bench.order_of(["a"], 3) == [("a", 1), ("a", 2), ("a", 3)]


def test_two_candidates_twice_each_side_by_side(e):
    for _ in range(2):
        e.script("a", *a_look_that_fills_the_sheet())
        e.script("b", rep("", ("notify_operator", {"text": "图片看不到，请你发一下"})), rep("问了店主"))
    said = []
    out = e.tmp / "bench"
    results, summary = bench.compare(e.settings, [e.candidate("a"), e.candidate("b")], HER, out, 2, said.append, **e.more())
    assert [(r["name"], r["run"]) for r in results] == [("a", 1), ("b", 1), ("b", 2), ("a", 2)]
    assert e.relay.went == [] and all(r["ok"] for r in results)
    a, b = summary
    assert (a["name"], a["runs"], a["ok"], a["model_calls"], a["proposals"], a["files"]) == ("a", 2, 2, 3.0, 1.0, 1.0)
    assert (b["name"], b["model_calls"], b["proposals"], b["files"], b["asked_operator"]) == ("b", 2.0, 0.0, 0.0, 2)
    assert a["tokens_in"] == 18 and b["tokens_in"] == 12 and a["cache_hit"] == 0.0 and a["cost_per_run"] is None
    text = (out / "report.md").read_text(encoding="utf-8")
    assert "### a 第 1 次" in text and "### b 第 2 次" in text and SAY in text and "图片看不到" in text and "只在这台电脑上" in text
    saved = json.loads((out / "result.json").read_text(encoding="utf-8"))
    assert saved["summary"] == summary and len(saved["results"]) == 4
    if os.name == "posix":
        assert stat.S_IMODE((out / "report.md").stat().st_mode) == 0o600 and stat.S_IMODE((out / "result.json").stat().st_mode) == 0o600
        assert stat.S_IMODE(out.stat().st_mode) == 0o700
    table = bench.summary_table(summary)                                # what is printed: numbers, no word of the chat
    assert "model-a" in table and "model-b" in table and SAY not in table and "小美测试" not in table and "图片看不到" not in table
    assert not any(SAY in line or "图片看不到" in line for line in said)
    assert sorted(p.name for p in out.iterdir()) == ["a-1", "a-2", "b-1", "b-2", "report.md", "result.json"]


def test_the_summary_takes_the_median_of_the_runs_that_ended():
    def one(name, ok, wall, model, calls, **more):
        return {"name": name, "run": 1, "model": "m-" + name, "ok": ok, "failed": "" if ok else "x", "wall_sec": wall, "model_sec": model,
                "other_sec": wall - model, "model_calls": calls, "model_errors": more.get("errors", []), "tool_calls": 2, "tool_errors": 1,
                "tokens_in": 1000, "tokens_out": 50, "cache_read": more.get("cached", 0), "cost": more.get("cost"), "capped": False,
                "proposals": [], "files": [], "to_operator": []}
    s = bench.summarize([one("a", True, 30.0, 20.0, 4, cached=500, cost=0.02), one("a", True, 50.0, 40.0, 6, cached=900, cost=0.04),
                         one("a", False, 5.0, 5.0, 1, errors=["timeout"]), one("b", False, 9.0, 9.0, 1)])
    assert s[0]["wall_sec"] == 40.0 and s[0]["model_sec"] == 30.0 and s[0]["other_sec"] == 10.0 and s[0]["model_calls"] == 5.0
    assert s[0]["sec_per_call"] == 6.0 and s[0]["cache_hit"] == pytest.approx(1400 / 3000, abs=1e-3) and s[0]["cost_per_run"] == 0.03
    assert (s[0]["runs"], s[0]["ok"], s[0]["model_errors"], s[0]["tool_errors"]) == (3, 2, 1, 3)
    assert (s[1]["ok"], s[1]["wall_sec"], s[1]["cache_hit"], s[1]["cost_per_run"]) == (0, 0.0, 0.0, None)
    assert "0 / 1" in bench.summary_table(s) and "47%" in bench.summary_table(s)


# ── the candidates' file ──

def test_the_candidates_file_is_read_with_what_they_share(tmp_path):
    path = tmp_path / "candidates.json"
    path.write_text(json.dumps({"common": {"max_tokens": 8000, "stream": False}, "candidates": [
        {"name": "a", "provider": {"protocol": "openai", "base_url": "https://one.invalid", "key_file": "k1", "model": "m1"},
         "price": {"in": 2, "out": 8}},
        {"name": "b_2", "provider": {"protocol": "anthropic", "base_url": "https://two.invalid", "key_file": "k2", "model": "m2", "max_tokens": 4000}}]}),
        encoding="utf-8")
    common, rows = bench.read_candidates(path)
    assert common == {"max_tokens": 8000, "stream": False} and [r["name"] for r in rows] == ["a", "b_2"]
    assert rows[0]["provider"]["max_tokens"] == 8000 and rows[1]["provider"]["max_tokens"] == 4000 and rows[1]["provider"]["stream"] is False
    assert rows[0]["price"] == {"in": 2.0, "out": 8.0, "cache_read": 0.0, "cache_write": 0.0} and rows[1]["price"] == {}


@pytest.mark.parametrize("data,word", [
    ("不是 JSON", "不是 JSON"),
    ({"candidates": []}, "1 到"),
    ({"candidates": [{"name": "A 大写", "provider": {}}]}, "name"),
    ({"candidates": [{"name": "a", "provider": {"model": "m", "key_file": "k"}}, {"name": "a", "provider": {"model": "m", "key_file": "k"}}]}, "不重复"),
    ({"candidates": [{"name": "a"}]}, "没有 provider"),
    ({"candidates": [{"name": "a", "provider": {"model": "m", "key_file": "k", "speed": "fast"}}]}, "候选 a：provider 里有不认识的项"),
    ({"candidates": [{"name": "a", "provider": {"model": "m", "key_file": "k", "stream_idle_sec": 5}}]}, "stream_idle_sec"),
    ({"candidates": [{"name": "a", "provider": {"model": "m", "key_file": "k"}, "price": {"in": -1}}]}, "price"),
    ({"candidates": [{"name": "a", "provider": {"model": "m", "key_file": "k"}, "price": {"per_call": 1}}]}, "price"),
    ({"common": [], "candidates": [{"name": "a", "provider": {"model": "m", "key_file": "k"}}]}, "common"),
])
def test_the_candidates_file_says_what_to_change(tmp_path, data, word):
    path = tmp_path / "candidates.json"
    path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
    with pytest.raises(SettingsError) as err:
        bench.read_candidates(path)
    assert word in str(err.value)
    with pytest.raises(SettingsError):
        bench.read_candidates(tmp_path / "没有这个文件.json")


def test_main_refuses_a_bad_file_before_anything_runs(tmp_path, monkeypatch, capsys):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path / "home"))
    (tmp_path / "home").mkdir()
    (tmp_path / "home" / "config.json").write_text(json.dumps({"agent": {"provider": {"key_file": "k"}}}), encoding="utf-8")
    bad = tmp_path / "candidates.json"
    bad.write_text("{}", encoding="utf-8")
    assert bench.main(["--chat", "小美测试", "--candidates", str(bad)]) == 1
    assert "候选模型的文件" in capsys.readouterr().err and getattr(Relay._once, "shadow_guard", False) is False
    with pytest.raises(SystemExit):
        bench.main(["--chat", "小美测试", "--candidates", str(bad), "--runs", "9"])
    assert not (tmp_path / "home" / "agent" / "bench").exists()


def test_find_lists_the_chats_with_their_refs_and_runs_nothing(e, monkeypatch, capsys):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(e.settings.home))
    config = json.loads(Path(e.settings.config_file).read_text(encoding="utf-8"))
    Path(e.settings.config_file).write_text(json.dumps({**config, "agent": {"provider": {"key_file": str(e.key)}}}), encoding="utf-8")
    assert bench.main(["--find", "小美"]) == 0
    out = capsys.readouterr().out
    assert f"{HER}  私聊  小美测试" in out and f"{GROUP}  群聊  小美合作测试群" in out and ADMIN not in out
    assert bench.main(["--find", "没有这个聊天"]) == 1 and e.relay.went == [] and e.relay.posts() == []
    with pytest.raises(SystemExit):
        bench.main(["--chat", "小美测试"])                                # (no candidates: nothing to compare)
    assert not (e.settings.agent_home / "bench").exists()


# ── P9.3: the last days' real moments, looked at again ──

def knows_before(relay):
    """The fake bot made to answer ``before`` as the real one does (lines older than it only)."""
    plain = relay.route

    def route(method, path, query, body):
        status, answer, raw, headers = plain(method, path, query, body)
        if method == "GET" and path == "/relay/chat" and status == 200 and (query.get("before") or [""])[0]:
            relay.asked_before = float(query["before"][0])
            early = [ln for ln in relay.lines[query["ref"][0]] if ln["at"] < relay.asked_before]
            answer = {**answer, "lines": early[-int((query.get("last") or ["30"])[0]):]}
        return status, answer, raw, headers
    relay.route = route


def a_morning(e):
    """HER: two lines, our answer four minutes on, a line an hour later nobody answered; then what came after the moment."""
    for at, who, text in ((100, "小美测试", "老师在吗"), (160, "小美测试", "想问下帽子尺码"), (400, "me", "在的，M 码 56-58"),
                          (4000, "小美测试", "好的，那发货了吗"), (9000, "me", "今天发"), (9100, "小美测试", "收到谢谢")):
        e.relay.say(HER, text, who=who, at=T0 + at)


def test_the_moments_of_a_chat_are_the_runs_of_the_others_lines():
    def line(at, who, kind="text"):
        return {"id": f"m{at}", "at": at, "who": who, "kind": kind, "text": "x"}
    lines = [line(100, "她"), line(160, "她"), line(170, "", "system"), line(400, "me"), line(500, "me"), line(4000, "她"),
             line(4000 + bench.BURST_GAP_SEC + 1, "他"), {"at": "坏的"}, "不是一行", line(9000, "me"), line(9100, "她")]
    assert bench.bursts_of(lines) == [
        {"since": 100.0, "at": 160.0, "n": 2, "answered_sec": 240.0},
        {"since": 4000.0, "at": 4000.0, "n": 1, "answered_sec": None},              # (a long silence: the next line is a moment of its own)
        {"since": 4601.0, "at": 4601.0, "n": 1, "answered_sec": 4399.0},
        {"since": 9100.0, "at": 9100.0, "n": 1, "answered_sec": None}]
    assert bench.bursts_of([]) == [] and bench.bursts_of([line(5, "me")]) == []


@pytest.mark.parametrize("bot_knows_before", [True, False])
def test_a_chat_is_read_as_it_stood_then_by_every_relay_of_the_process(e, bot_knows_before):
    a_morning(e)
    if bot_knows_before:
        knows_before(e.relay)
    bench.as_of(T0 + 160)
    assert [ln["text"] for ln in Relay(e.settings).chat(HER, 30)["lines"]] == ["老师在吗", "想问下帽子尺码"]
    assert [ln["text"] for ln in bench.DryRelay(e.settings).chat(HER, 1)["lines"]] == ["想问下帽子尺码"]      # (the newest of THEN)
    assert Relay(e.settings).resolve(HER)["name"] == "小美测试"
    assert [ln["text"] for ln in Relay(e.settings).chat(HER, 30, before=T0 + 150)["lines"]] == ["老师在吗"]   # (an earlier page stays one)
    if bot_knows_before:
        assert e.relay.asked_before == T0 + 150
    bench.as_of(T0 + 4000)
    assert len(Relay(e.settings).chat(HER, 30)["lines"]) == 4
    bench.as_of(None)
    assert len(Relay(e.settings).chat(HER, 30)["lines"]) == 6 and Relay.chat.shadow_as_of is True
    bench.as_of(float("nan"))                                            # (no time at all: as it is)
    assert bench._AS_OF["at"] is None


def test_the_moments_are_found_in_our_chats_only_newest_first_and_slowly(e):
    a_morning(e)
    e.relay.say(GROUP, "群里问一句", who="小美测试", at=T0 + 5000)
    e.relay.say(ADMIN, "店主自己的话", who="店主测试", at=T0 + 6000)
    e.relay.say(OTHER, "路人的话", who="路人测试", at=T0 + 7000)
    for ref in e.relay.chats:
        e.relay.chats[ref]["last_at"] = T0 + 9100
    relay, slept = bench.DryRelay(e.settings), []
    found = bench.find_moments(relay, lambda ref: ref != OTHER, now=T0 + 10000, days=1, limit=10, per_chat=2, skip=(ADMIN,), sleep=slept.append)
    assert [(m["ref"], m["at"] - T0, m["n"], m["answered_sec"]) for m in found] == [
        (HER, 9100, 1, None), (GROUP, 5000, 1, None), (HER, 4000, 1, 5000.0)]       # (two of a chat at most: its oldest is left out)
    assert [m["kind"] for m in found] == ["private", "group", "private"] and slept == [bench.SCAN_PAUSE_SEC]
    assert [m["at"] - T0 for m in bench.find_moments(relay, lambda ref: True, now=T0 + 10000, days=1, limit=2, per_chat=5, sleep=slept.append)] \
        == [9100, 7000]
    assert bench.find_moments(relay, lambda ref: True, now=T0 + 10000, days=5000 / 86400, limit=9, per_chat=9, skip=(ADMIN, OTHER),
                              sleep=slept.append)[-1]["at"] == T0 + 5000                # (older than the days asked for: left out)
    e.relay.chats[HER]["last_at"] = T0 - 86400 * 9                                      # (a chat silent for days is not even read)
    before = len(e.relay.log)
    assert bench.find_moments(relay, lambda ref: ref == HER, now=T0 + 10000, days=1, sleep=slept.append) == []
    assert [path for _, path in e.relay.log[before:]] == ["/relay/chats"] and e.relay.posts() == []
    table = bench.moments_table(found)
    assert "一直没回" in table and "83 分钟" in table and "群聊 d1d1…" in table and "小美" not in table and "发货" not in table


def test_the_chat_reading_tool_is_started_with_the_moments_time():
    cut = float(T0 + 160)
    assert bench.capped(["chat", HER, "--last", "30"], cut) == ["chat", HER, "--last", "30", "--before", str(cut + 1)]
    assert bench.capped(["chat", HER, "--before", str(T0 + 100.0), "--no-images"], cut) == ["chat", HER, "--before", str(T0 + 100.0), "--no-images"]
    assert bench.capped(["chat", HER, "--before", str(T0 + 9000.0)], cut) == ["chat", HER, "--before", str(cut + 1)]   # (not past the moment)
    assert bench.capped(["chat", HER, "--before", "坏的", "--last", 5], cut) == ["chat", HER, "--before", str(cut + 1), "--last", "5"]
    assert bench.capped(["chats", "小美"], cut) == ["chats", "小美"] and bench.capped(["orders", "--before", "1"], cut) == ["orders", "--before", "1"]
    assert bench.capped(["chat", HER], None) == ["chat", HER] and bench.capped([], cut) == []


def test_chat_read_the_tool_the_looks_really_use_sees_the_chat_as_it_stood(e):
    """``chat_read`` is ``assist.py chat``, a process of its own that asks the bot itself: nothing changed in THIS process's
    ``Relay`` reaches it.  The real tool, the real assist.py, a bot that knows ``before`` as the real one does."""
    from src.agent.base import Ctx
    from src.agent import tools as agent_tools
    a_morning(e)
    knows_before(e.relay)
    registry = agent_tools.all_tools(e.settings)
    ctx = Ctx(settings=e.settings, session="s-replay", workspace=e.settings.workspace)
    Path(e.settings.workspace).mkdir(parents=True, exist_ok=True)
    now = registry.call(ctx, "chat_read", {"target": HER, "no_images": True})
    assert not now.error and "收到谢谢" in now.text and "今天发" in now.text
    bench.as_of(T0 + 160)
    then = registry.call(ctx, "chat_read", {"target": HER, "no_images": True})
    assert not then.error and "想问下帽子尺码" in then.text and "老师在吗" in then.text
    for later in ("在的，M 码 56-58", "那发货了吗", "今天发", "收到谢谢"):
        assert later not in then.text
    assert e.relay.asked_before == T0 + 161
    page = registry.call(ctx, "chat_read", {"target": HER, "before": T0 + 150, "no_images": True})
    assert "老师在吗" in page.text and "想问下帽子尺码" not in page.text      # (an earlier page stays one)
    bench.as_of(None)
    assert "收到谢谢" in registry.call(ctx, "chat_read", {"target": HER, "no_images": True}).text


def moment(since, at, n, ref=HER, kind="private", answered=None):
    return {"ref": ref, "kind": kind, "since": float(T0 + since), "at": float(T0 + at), "n": n, "answered_sec": answered}


def test_a_replayed_look_begins_as_the_door_begins_one_and_sees_nothing_of_later(e):
    a_morning(e)
    state = json.loads((e.settings.agent_home / "watch.json").read_text(encoding="utf-8"))
    state["marks"][HER].update(spoke_at=T0 + 400, acked_at=T0 + 9000)       # (the real door answered her after the moment)
    (e.settings.agent_home / "watch.json").write_text(json.dumps(state), encoding="utf-8")
    seen = []

    def peek(ctx, args):
        seen.append([ln["text"] for ln in Relay(e.settings).chat(HER, 30)["lines"]])     # (as the real tools read: a Relay of their own)
        return ToolResult("读了", untrusted=True)
    e.registry.add(Tool("peek", "读", {"type": "object", "properties": {}}, READ, peek))
    e.script("a", rep("", ("peek", {})), rep("", ("propose_wechat_send", {"chat": HER, "text": "M 码 56-58"})), rep("提议了一句"))
    got = bench.run_one(e.settings, e.candidate("a"), HER, e.tmp / "out" / "m01-a-1", moment=moment(100, 160, 2, answered=240.0), **e.more())
    first = e.clients["a"].calls[0]["messages"][0]["content"][0]["text"]
    assert "起有新消息（2 次动静）" in first and "店主手动叫你看一眼" not in first and "说过话" not in first
    assert seen == [["老师在吗", "想问下帽子尺码"]]
    assert got["ok"] and got["replies"] == 1 and got["outcome"] == "card" and e.relay.went == [] and e.relay.posts() == []
    mark = json.loads((Path(got["home"]) / "watch.json").read_text(encoding="utf-8"))["marks"][HER]
    assert "spoke_at" not in mark and "acked_at" not in mark and mark["scope"] == "ours"
    assert bench._AS_OF["at"] is None and len(Relay(e.settings).chat(HER, 30)["lines"]) == 6     # (after the run a chat is read as it is)
    kept = json.loads((e.settings.agent_home / "watch.json").read_text(encoding="utf-8"))["marks"][HER]
    assert kept["spoke_at"] == T0 + 400 and kept["acked_at"] == T0 + 9000   # (the real folder's own file is as it was)


def test_a_replayed_look_that_fails_leaves_the_chats_readable_as_they_are(e):
    a_morning(e)
    e.clients["a"] = ScriptClient()
    e.clients["a"].replies = [ModelError("timeout", "模型一直没有回答")]
    got = bench.run_one(e.settings, e.candidate("a"), HER, e.tmp / "out" / "m01-a-1", moment=moment(100, 160, 2), **e.more())
    assert not got["ok"] and bench._AS_OF["at"] is None and len(Relay(e.settings).chat(HER, 30)["lines"]) == 6


def test_what_the_copies_noted_after_the_moment_is_taken_out(tmp_path):
    home = tmp_path / "run"
    home.mkdir()
    (home / "watch.json").write_text(json.dumps({"marks": {HER: {"scope": "ours", "spoke_at": 500, "acked_at": 90, "last_run": 700},
                                                           GROUP: {"spoke_at": 900}}}), encoding="utf-8")
    con = sqlite3.connect(str(home / "dossiers.db"))
    con.executescript("CREATE TABLE history(at REAL, what TEXT); CREATE TABLE facts(noted_at REAL, done_at REAL, what TEXT);"
                      "CREATE TABLE creators(name TEXT, note TEXT, updated_at REAL);"
                      "INSERT INTO history VALUES (50, '早的'), (150, '晚的');"
                      "INSERT INTO facts VALUES (99, NULL, '早的'), (101, NULL, '晚的'), (10, 60, '早就办完的'), (20, 300, '后来才办完的');"
                      "INSERT INTO creators VALUES ('小美测试', '后来改写的备注：已经回过她了', 400), ('demo_01', '早先的备注', 80);")
    con.commit()
    con.close()
    said = []
    bench.scrub(home, HER, 100.0, said.append)
    marks = json.loads((home / "watch.json").read_text(encoding="utf-8"))["marks"]
    assert marks[HER] == {"scope": "ours", "acked_at": 90} and marks[GROUP] == {"spoke_at": 900} and said == []
    con = sqlite3.connect(str(home / "dossiers.db"))
    assert [r[0] for r in con.execute("SELECT what FROM history")] == ["早的"]
    assert list(con.execute("SELECT what, done_at FROM facts ORDER BY noted_at")) == [("早就办完的", 60.0), ("后来才办完的", None), ("早的", None)]
    assert list(con.execute("SELECT name, note FROM creators")) == [("小美测试", ""), ("demo_01", "早先的备注")]
    con.execute("INSERT INTO history VALUES (500, '又一条晚的')")
    con.commit()
    con.close()
    (home / "watch.json").write_text("坏的", encoding="utf-8")
    sqlite3.connect(str(home / "dossiers.db")).executescript("DROP TABLE facts;")
    bench.scrub(home, HER, 100.0, said.append)                           # (a copy it cannot clean all of: said, the rest is cleaned)
    assert len(said) == 1 and "档案" in said[0]
    con = sqlite3.connect(str(home / "dossiers.db"))
    assert [r[0] for r in con.execute("SELECT what FROM history")] == ["早的"]
    con.close()
    bench.scrub(tmp_path / "没有这个文件夹", HER, 100.0, said.append)
    assert len(said) == 1


def test_two_candidates_look_at_every_moment_and_take_turns_going_first(e):
    a_morning(e)
    e.relay.say(GROUP, "群里问一句", who="小美测试", at=T0 + 5000)
    moments = [moment(4000, 4000, 1, answered=5000.0), moment(5000, 5000, 1, GROUP, "group")]
    for _ in moments:
        e.script("a", rep("", ("propose_wechat_send", {"chat": HER, "text": SAY})), rep("提议了一句"))
        e.script("b", rep("这句不用回"))
    e.clients["b"].replies[0] = rep("", ("make_sheet", {}))              # (b's first look makes a sheet and proposes nothing)
    e.clients["b"].replies.insert(1, rep("表做好了，放着等店主看"))
    said, out = [], e.tmp / "bench"
    results, summary = bench.replay(e.settings, [e.candidate("a"), e.candidate("b")], moments, out, 1, said.append, **e.more())
    assert [(r["moment"], r["name"]) for r in results] == [(1, "a"), (1, "b"), (2, "b"), (2, "a")]
    assert e.relay.went == [] and e.relay.posts() == [] and all(r["ok"] for r in results) and bench._AS_OF["at"] is None
    a, b = summary
    assert (a["name"], a["runs"], a["ok"], a["replied"], a["quiet"]) == ("a", 2, 2, 2, 0)
    assert (b["name"], b["replied"], b["quiet"]) == ("b", 0, 2) and a["wall_p90"] >= a["wall_sec"] >= 0
    assert sorted(p.name for p in out.iterdir()) == ["m01-a-1", "m01-b-1", "m02-a-1", "m02-b-1", "report.md", "result.json"]
    text = (out / "report.md").read_text(encoding="utf-8")
    assert "## 日常消息" in text and "### 第 2 条 · a 第 1 次" in text and "平台上的单子、库存是现在的" in text and SAY in text
    saved = json.loads((out / "result.json").read_text(encoding="utf-8"))
    assert saved["moments"] == moments and [r["moment"] for r in saved["results"]] == [1, 1, 2, 2]
    daily, each = bench.daily_table(summary), bench.by_moment_table(moments, results)
    assert "| a | 2 / 2 | 2 |" in daily and "| b | 2 / 2 | 0 | — | 2 |" in daily
    assert "出了卡（回话 1 条）" in each and "没动作，做了 1 个文件" in each and each.count("做了 1 个文件") == 1 and "83 分钟" in each and "群聊 d1d1…" in each
    for words in (daily, each, "\n".join(said)):                        # what is printed: no word of a chat, no name
        assert SAY not in words and "小美" not in words and "这句不用回" not in words
    if os.name == "posix":
        assert stat.S_IMODE((out / "report.md").stat().st_mode) == 0o600


def recent_config(e, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(e.settings.home))
    config = json.loads(Path(e.settings.config_file).read_text(encoding="utf-8"))
    Path(e.settings.config_file).write_text(json.dumps({**config, "agent": {"provider": {"key_file": str(e.key)}}}), encoding="utf-8")


def test_the_plan_lists_the_moments_and_runs_nothing(e, monkeypatch, capsys):
    import time as real_time
    recent_config(e, monkeypatch)
    now = real_time.time()
    for at, who in ((now - 7200, "小美测试"), (now - 7000, "me"), (now - 600, "小美测试")):
        e.relay.say(HER, "一句话", who=who, at=at)
    e.relay.say(ADMIN, "店主的话", who="店主测试", at=now - 300)
    e.relay.say(OTHER, "路人的话", who="路人测试", at=now - 200)            # (a chat the door does not look after)
    for ref in e.relay.chats:
        e.relay.chats[ref]["last_at"] = now
    monkeypatch.setattr(bench.time, "sleep", lambda seconds: None)
    out = e.tmp / "plan"
    assert bench.main(["--recent", "5", "--plan", "--out", str(out)]) == 0
    printed = capsys.readouterr().out
    assert printed.count("私聊 c0c0…") == 2 and "一直没回" in printed and "e2e2" not in printed and "a1a1" not in printed and "一句话" not in printed
    assert e.relay.went == [] and e.relay.posts() == [] and sorted(p.name for p in out.iterdir()) == ["_scan"]
    assert not (out / "_scan" / "agent.db").exists()
    e.relay.lines[HER].clear()
    assert bench.main(["--recent", "5", "--plan", "--out", str(out)]) == 1 and "没有找到" in capsys.readouterr().err


@pytest.mark.parametrize("argv", [
    ["--recent", "0", "--plan"], ["--recent", "99", "--plan"], ["--recent", "5"], ["--recent", "5", "--chat", "小美测试", "--plan"],
    ["--recent", "5", "--plan", "--days", "0"], ["--recent", "5", "--plan", "--per-chat", "0"], ["--find", "小美", "--recent", "3", "--plan"], []])
def test_main_says_which_options_go_together(e, monkeypatch, argv):
    recent_config(e, monkeypatch)
    with pytest.raises(SystemExit):
        bench.main(argv)
    assert e.relay.log == []


def test_the_module_keeps_to_the_standard_library_and_names_no_machine():
    source = (Path(bench.__file__)).read_text(encoding="utf-8")
    assert "/Users/" not in source and "C:\\\\" not in source
    assert sys.version_info >= (3, 9)

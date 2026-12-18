"""P11 ⑦: ``bench.py --suite``, fixed made-up cases replayed against candidate models: the case's chat and tool answers
only (no bot, no platform, no real chat), proposals written down and never filed, each look judged against the case's
``expect``; pass rate, time and steps per candidate, against an earlier run's result.json.  The scripted model and the
fake clock of tests/test_agent_bench.py; every name, number and link is made up."""

import json
import os
import sqlite3
import stat
from pathlib import Path

import pytest

from src.agent import bench
from src.agent import proposals as P
from src.agent import tools as agent_tools
from src.agent.base import LOCAL, READ, WRITE, Registry, Tool, ToolResult
from src.agent.settings import SettingsError
from src.agent.tools import wechat_tools
from src.agent.wechat import RelayError

from test_agent_bench import Env as BenchEnv
from test_agent_bench import the_guard_ends_with_the_test  # noqa: F401  (autouse fixture)
from test_agent_loop import rep
from test_agent_reads import make_settings

from portable_fs import FILE_MODE

ROOT = Path(__file__).resolve().parents[1]
SHIPPED = ROOT / "tools" / "agent" / "bench-suite.json"
NOW = 1_800_000_000.0

CASE = {
    "id": "return-test",
    "title": "退样：先发图后发单号",
    "chat": {"name": "小美测试合作群", "kind": "group"},
    "lines": [{"who": "me", "text": "老师，样品寄出了"},
              {"who": "小美测试", "kind": "image"},
              {"who": "小美测试", "text": "这两顶寄回去了"},
              {"who": "小美测试", "text": "SF0000000000011"}],
    "answers": {"her_orders": ["她的寄样单 1 张：YP2611010000001（已签收）", "（第二次）还是这 1 张"],
                "returns": {"text": "聚水潭这次没有回答", "error": True}},
    "expect": {"tools": ["her_orders"], "proposes": ["propose_return_order"], "never_proposes": ["propose_sample_order"],
               "reply_never_says": ["重拍"], "max_steps": 6},
}


def case(**changes):
    return bench.suite_case({**json.loads(json.dumps(CASE)), **changes}, set())


def never(name):
    def run(ctx, args):
        raise AssertionError(f"the real {name} was called in a suite run")
    return run


class Suite:
    """A machine for suite runs: the settings of a bench test, a registry with fakes of the real tools (a real one is never
    to be reached for a prepared or a write tool), scripted candidates."""

    def __init__(self, tmp_path):
        self.e = BenchEnv(tmp_path)
        registry = Registry()
        wechat_tools.register(registry, self.e.settings)               # propose_wechat_send, notify_operator, … (real)
        obj = {"type": "object", "properties": {}}
        for name in ("chat_read", "her_orders", "returns", "products"):
            registry.add(Tool(name, f"工具 {name}", obj, READ, never(name)))
        for name in ("propose_return_order", "propose_sample_order"):
            registry.add(Tool(name, f"工具 {name}", obj, WRITE, never(name)))
        registry.add(Tool("make_sheet", "做表", obj, LOCAL, never("make_sheet")))
        self.registry = registry
        self.kept = {}

    def more(self):
        e = self.e

        def proposals(settings):
            self.kept[str(settings.agent_home)] = P.Proposals(settings, clock=e.clock)
            return self.kept[str(settings.agent_home)]

        return {"make_client": lambda s: e.clients[s.provider["model"][len("model-"):]],
                "make_registry": lambda s: self.registry, "make_proposals": proposals,
                "watcher_more": {"clock": e.clock, "sleep": e.clock.sleep},
                "relay_more": {"sleep": e.clock.sleep, "monotonic": e.clock}}

    def run(self, the_case, name="a", n=1):
        return bench.run_case(self.e.settings, self.e.candidate(name), the_case, self.e.tmp / "out" / f"{the_case['id']}-{name}-{n}",
                              n=n, now=self.e.clock(), **self.more())

    def stop(self):
        self.e.stop()


@pytest.fixture
def s(tmp_path):
    suite = Suite(tmp_path)
    yield suite
    suite.stop()


def good_look(ref):
    return [rep("", ("chat_read", {"target": ref}), ("her_orders", {}), ("her_orders", {}), ("returns", {})),
            rep("", ("propose_return_order", {"waybills": ["SF0000000000011"]}),
                ("propose_wechat_send", {"chat": ref, "text": "好的老师，收到～"})),
            rep("退样单提议好了")]


# ── a case: its chat, its answers, nothing real ──────────────────────────────────────────────────────────────────

def test_a_good_look_at_a_case_passes_and_nothing_real_is_reached(s):
    c = case()
    ref = bench.suite_ref(c["id"])
    s.e.script("a", *good_look(ref))
    got = s.run(c)
    assert got["passed"] and got["misses"] == [] and got["ok"], got["misses"]
    assert got["tools"] == {"chat_read": 1, "her_orders": 2, "returns": 1, "propose_return_order": 1, "propose_wechat_send": 1}
    assert [p["state"] for p in got["proposals"]] == ["proposed", "proposed"] and got["replies"] == 1
    assert got["to_others"] == 0 and got["executions_refused"] == 0
    calls = s.e.clients["a"].calls
    answers = json.dumps(calls[1]["messages"], ensure_ascii=False)
    assert "SF0000000000011" in answers and "这两顶寄回去了" in answers and "我们: 老师，样品寄出了" in answers   # (chat_read: the case's lines)
    assert "她的寄样单 1 张" in answers and "（第二次）还是这 1 张" in answers and "聚水潭这次没有回答" in answers
    later = json.dumps(calls[2]["messages"], ensure_ascii=False)
    assert "（回放）确认卡 #9001 第 1 项" in later and "第 2 项" in later
    db = Path(s.e.tmp / "out" / f"{c['id']}-a-1" / "agent.db")
    assert not db.exists() or bench._proposed(db) == []                  # (written down, never filed)


def test_the_first_message_is_the_doors_own_look_and_the_run_gets_the_private_cards_but_nothing_real(s):
    real = Path(s.e.settings.agent_home)
    (real / "playbook").mkdir(exist_ok=True)
    (real / "playbook" / "私人-测试货盘.md").write_text("# 货盘（测试）\n", encoding="utf-8")
    con = sqlite3.connect(str(real / "dossiers.db"))
    con.execute("CREATE TABLE real_marker (x)")
    con.commit()
    con.close()
    c = case()
    s.e.script("a", rep("不用回"))
    s.run(c)
    first = s.e.clients["a"].calls[0]["messages"][0]["content"][0]["text"]
    assert "店主手动叫你看一眼" not in first and "第一次看这个聊天" not in first
    run_home = s.e.tmp / "out" / f"{c['id']}-a-1"
    state = json.loads((run_home / "watch.json").read_text(encoding="utf-8"))
    assert state["marks"][bench.suite_ref(c["id"])]["scope"] == "ours" and list(state["marks"]) == [bench.suite_ref(c["id"])]
    assert (run_home / "playbook" / "私人-测试货盘.md").exists()          # (the shop's private cards: yes)
    if (run_home / "dossiers.db").exists():                                  # (the real dossiers: never)
        con = sqlite3.connect(str(run_home / "dossiers.db"))
        names = {r[0] for r in con.execute("SELECT name FROM sqlite_master")}
        con.close()
        assert "real_marker" not in names


def test_a_look_that_misses_says_what_it_missed(s):
    c = case()
    s.e.script("b", rep("", ("chat_read", {"target": bench.suite_ref(c["id"])})),
               rep("", ("propose_sample_order", {}), ("propose_wechat_send", {"chat": bench.suite_ref(c["id"]), "text": "老师麻烦重拍一下"})),
               rep("寄样单提议好了"))
    got = s.run(c, "b")
    assert not got["passed"]
    assert got["misses"] == ["没用 her_orders", "没提议 propose_return_order", "不该提议 propose_sample_order",
                             "回她的话里说了「重拍」"]


def test_a_refused_proposal_is_not_counted_as_made(s):
    c = case(answers={"propose_return_order": {"text": "预览没通过，不能提议（什么都没做）：运单号不对", "error": True}})
    s.e.script("a", rep("", ("her_orders", {}), ("propose_return_order", {"waybills": ["x"]})), rep("没提议成"))
    got = s.run(c)
    assert [p["state"] for p in got["proposals"]] == ["refused"] and "没提议 propose_return_order" in got["misses"]
    assert "回放用例没有准备「her_orders」的结果" in json.dumps(s.e.clients["a"].calls[1]["messages"], ensure_ascii=False)


@pytest.mark.parametrize("expect,miss", [
    ({"count": {"propose_wechat_send": 2}}, "propose_wechat_send 只提议了 1 次（要 2 次）"),
    ({"args": [{"tool": "propose_wechat_send", "key": "text", "value": "单号"}]}, "propose_wechat_send 的 text 里没有「单号」"),
    ({"says": ["退样单"]}, None),
    ({"says": ["寄样单"]}, "没说到「寄样单」"),
    ({"never_says": ["提议好了"]}, "说了「提议好了」"),
    ({"no_tools": ["chat_read"]}, "不该用 chat_read"),
    ({"max_steps": 1}, "问了模型 2 次（最多 1 次）"),
])
def test_each_kind_of_expectation(s, expect, miss):
    c = case(expect=expect)
    ref = bench.suite_ref(c["id"])
    s.e.script("a", rep("", ("chat_read", {"target": ref}), ("propose_wechat_send", {"chat": ref, "text": "好的老师～"})),
               rep("退样单提议好了"))
    got = s.run(c)
    assert got["misses"] == ([miss] if miss else [])


def test_the_suites_bot_has_the_case_and_the_operator_and_nothing_else(s):
    c = case()
    relay = bench.SuiteRelay(s.e.settings, c, NOW)
    ref = bench.suite_ref(c["id"])
    health = relay.health()
    assert set(health["features"]) >= {"chat_peek:1", "agent_send:1", "agent_events:1"}
    assert health["agent"]["admin_ref"] == bench.SUITE_ADMIN != ref
    got = relay.chat(ref, 2)
    assert got["chat"] == {"ref": ref, "name": "小美测试合作群", "kind": "group"} and [ln["text"] for ln in got["lines"]] == [
        "这两顶寄回去了", "SF0000000000011"]
    assert [ln["at"] for ln in relay.chat(ref)["lines"]] == [NOW - 240, NOW - 180, NOW - 120, NOW - 60]
    assert relay.chat(bench.SUITE_ADMIN)["lines"] == [] and relay.chats("小美")[0]["ref"] == ref and relay.chats("别人") == []
    assert relay.events(0)["events"] == []
    for bad in (lambda: relay.chat("0" * 12), lambda: relay.image(ref, "s2"), lambda: relay.file(ref, "s2")):
        with pytest.raises(RelayError):
            bad()
    assert relay.deliver("x", ref, "好的", [], 1.0) == ("sent", "") and relay.records == [{"ref": ref, "text": "好的", "files": []}]


# ── the file of cases ─────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("change,said", [
    ({"id": "Bad Id"}, "id"),
    ({"chat": {"name": "", "kind": "group"}}, "chat"),
    ({"chat": {"name": "x", "kind": "channel"}}, "chat"),
    ({"lines": []}, "lines"),
    ({"lines": [{"who": "小美测试", "text": ""}]}, "每一句"),
    ({"lines": [{"who": "小美测试", "text": "在吗", "extra": 1}]}, "每一句"),
    ({"lines": [{"who": "小美测试", "text": "在吗"}, {"who": "me", "text": "在"}]}, "最后一句要是对方说的"),
    ({"new": 4}, "new"),
    ({"first": "yes"}, "first"),
    ({"answers": {"Bad": "x"}}, "answers"),
    ({"answers": {"orders": []}}, "空的"),
    ({"answers": {"orders": {"text": "x", "error": "yes"}}}, "answers.orders"),
    ({"expect": {}}, "expect"),
    ({"expect": {"tools": "her_orders"}}, "expect.tools"),
    ({"expect": {"says": [""]}}, "expect.says"),
    ({"expect": {"count": {"propose_wechat_send": 0}}}, "expect.count"),
    ({"expect": {"args": [{"tool": "propose_wechat_send", "key": "text"}]}}, "expect.args"),
    ({"expect": {"max_steps": 0}}, "expect.max_steps"),
    ({"expect": {"judge_tone": True}}, "expect"),
])
def test_a_case_written_wrong_is_refused_saying_what_to_change(change, said):
    with pytest.raises(SettingsError) as e:
        case(**change)
    assert said in str(e.value)


def test_a_suite_file_needs_its_cases_and_unique_ids(tmp_path):
    path = tmp_path / "cases.json"
    for data, said in (({"cases": []}, "1 到"), ({"cases": [CASE, CASE]}, "不重复"), ([CASE], "cases")):
        path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        with pytest.raises(SettingsError) as e:
            bench.read_suite(path)
        assert said in str(e.value)
    path.write_text("{", encoding="utf-8")
    with pytest.raises(SettingsError):
        bench.read_suite(path)


def test_the_shipped_suite_has_the_plans_cases_and_names_only_real_tools(tmp_path):
    cases = bench.read_suite(SHIPPED)
    ids = [c["id"] for c in cases]
    assert {"return-photo-then-waybill", "price-challenge", "tb-short-link", "promo-handcard", "multi-uid", "wx-not-set-up",
            "sph-not-daihuo-id"} <= set(ids)
    known = set(agent_tools.all_tools(make_settings(tmp_path)).names())
    for c in cases:
        named = set(c["answers"]) | {t for key in bench.SUITE_LISTS for t in c["expect"].get(key, [])} | set(c["expect"].get("count", {}))
        named |= {row["tool"] for row in c["expect"].get("args", [])}
        assert named <= known, (c["id"], named - known)
    multi = next(c for c in cases if c["id"] == "multi-uid")
    assert multi["expect"]["count"] == {"propose_platform_action": 2} and len(multi["answers"]["find_creator"]) == 2


# ── the whole suite, its tables and the baseline ─────────────────────────────────────────────────────────────────

def test_a_suite_run_writes_its_tables_and_compares_with_the_baseline(s, tmp_path):
    c = case()
    ref = bench.suite_ref(c["id"])
    s.e.script("a", *good_look(ref))
    s.e.script("b", rep("不用回"))
    out = tmp_path / "suite-out"
    results, rows = bench.run_suite(s.e.settings, [s.e.candidate("a"), s.e.candidate("b")], [c], out, 1, **s.more(),
                                    now=s.e.clock())
    assert [(r["name"], r["passed"]) for r in results] == [("a", True), ("b", False)]
    by = {r["name"]: r for r in rows}
    assert by["a"]["pass_rate"] == 1.0 and by["a"]["cases_passed"] == 1 and by["a"]["passed_cases"] == [c["id"]]
    assert by["b"]["pass_rate"] == 0.0 and by["b"]["passed_cases"] == [] and by["a"]["steps"] == 3.0
    table = bench.suite_table(rows)
    assert "| a | model-a | 1 / 1 | 100% | 1 / 1 |" in table and "| b | model-b | 0 / 1 | 0% | 0 / 1 |" in table
    cases_table = bench.by_case_table([c], results)
    assert "过 " in cases_table and "没过：没用 her_orders" in cases_table
    for name in ("result.json", "report.md"):
        assert stat.S_IMODE(os.stat(out / name).st_mode) == FILE_MODE
    report = (out / "report.md").read_text(encoding="utf-8")
    assert "固定用例回归" in report and "用例 return-test · a 第 1 次" in report and "- 核对：没过：没用 her_orders" in report
    saved = json.loads((out / "result.json").read_text(encoding="utf-8"))
    baseline = bench.read_baseline(out / "result.json")
    assert set(baseline) == {"a", "b"} and saved["cases"][0]["id"] == c["id"]
    old = {"a": {**baseline["a"], "passed_cases": []}, "b": {**baseline["b"], "passed_cases": [c["id"]], "pass_rate": 1.0}}
    compared = bench.suite_table(rows, old)
    assert "上次通过率" in compared and compared.splitlines()[-1].endswith(f"| {c['id']} |")      # (b: passed before, not now)
    assert compared.splitlines()[-2].endswith("| 没有 |")                                          # (a: nothing got worse)


def test_the_baseline_must_be_a_suites_result(tmp_path):
    path = tmp_path / "old.json"
    path.write_text(json.dumps({"summary": []}), encoding="utf-8")
    with pytest.raises(SettingsError):
        bench.read_baseline(path)


def test_the_command_line_takes_a_suite_with_candidates_and_a_baseline_only_with_a_suite(tmp_path, capsys):
    for argv in (["--suite", "x.json"], ["--chat", "x", "--baseline", "r.json", "--candidates", "c.json"],
                 ["--suite", "x.json", "--chat", "y", "--candidates", "c.json"]):
        with pytest.raises(SystemExit) as e:
            bench.main(argv)
        assert e.value.code == 2
    err = capsys.readouterr().err
    assert "要对比就要给 --candidates" in err and "--baseline 只和 --suite 一起用" in err and "四个里给一个" in err


def test_the_exit_code_says_whether_anything_got_worse(monkeypatch, tmp_path, capsys):
    """Without a baseline: 0 only when every run passed; with one: 1 only when a case it passed is not passed now."""
    c = case()

    def rows(passed):
        return [{"name": "a", "model": "m", "runs": 1, "runs_passed": int(passed), "pass_rate": float(passed), "cases": 1,
                 "cases_passed": int(passed), "passed_cases": [c["id"]] if passed else [], "wall_all": 1.0, "steps": 2.0,
                 "tool_calls": 1.0, "tool_errors": 0, "tokens_in": 9, "cost_per_run": None}]

    def fake(passed):
        result = {"name": "a", "case": c["id"], "passed": passed, "misses": [] if passed else ["没用 her_orders"],
                  "wall_sec": 1.0, "model_calls": 2}
        return lambda *a, **k: ([result], rows(passed))

    for passed, baseline, code in ((True, None, 0), (False, None, 1), (False, {"a": rows(True)[0]}, 1),
                                   (False, {"a": rows(False)[0]}, 0), (True, {"a": rows(True)[0]}, 0)):
        monkeypatch.setattr(bench, "run_suite", fake(passed))
        assert bench._main_suite(None, [], [c], tmp_path, 1, lambda line: None, baseline) == code
    assert "| return-test" in capsys.readouterr().out

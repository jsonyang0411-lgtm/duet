"""The structure around the deck kind: no tool reaches an executor or a write door, the kind is one of the store's, the tools are the
listed ones, and the whole read / propose / approve path runs on the system Python 3.9 (against the fake service over loopback)."""

import ast
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from agent_deck_support import (FILE, LINK, allowlist_guard, env, our_fills, png)  # noqa: F401
from src.agent import proposals as P
from src.agent import slides
from src.agent import tools as agent_tools
from src.agent.base import KINDS, READ, WRITE, ProposeOnly

ROOT = Path(__file__).resolve().parents[1]
DECK_TOOLS = ROOT / "src" / "agent" / "tools" / "deck_tools.py"


def test_the_tools_are_registered_before_write_tools_with_the_right_kinds_and_schemas(env):
    assert agent_tools.MODULES.index("deck_tools") < agent_tools.MODULES.index("write_tools")
    registry = agent_tools.all_tools(env.settings)
    kinds = {t.name: t.kind for t in registry.tools()}
    assert kinds["deck_info"] == kinds["deck_page"] == READ and kinds["propose_deck_fill"] == WRITE
    tool = registry.get("propose_deck_fill")
    assert tool.kind in KINDS and tool.schema["type"] == "object" and tool.schema["additionalProperties"] is False
    assert set(tool.schema["required"]) == {"link", "page"} and "执行 <编号>" in tool.about
    assert {"fills", "duplicate_template", "pictures"} <= set(tool.schema["properties"])
    for name in ("deck_info", "deck_page", "propose_deck_fill"):
        t = registry.get(name)
        assert set(t.schema["required"]) <= set(t.schema["properties"]) and t.schema["additionalProperties"] is False
        assert t.about.strip() and "assist.py" not in t.about and "approve" not in name and "execute" not in name
    assert len(registry.names()) == len(set(registry.names()))


def test_deck_is_one_of_the_stores_kinds_and_no_other_name_changed(env):
    kinds = env.proposals.kinds
    assert isinstance(kinds["deck"], P.DeckKind) and kinds["deck"].name == "deck" and kinds["deck"].recheck_always
    assert set(kinds) == {"platform", "order", "doc", "send", "deck", "stock", "wechat.name_group"}
    assert kinds["deck"].names_others is False and kinds["deck"].title({"page": 3}) == "填在线手卡 · 第 3 页"


def test_the_deck_tools_module_names_no_executor_no_write_door_and_no_store_method():
    tree = ast.parse(DECK_TOOLS.read_text(encoding="utf-8"))
    attributes = {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)}
    names = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)}
    assert not attributes & {"write", "run_plan", "execute", "operator_line", "allow", "_call", "_guard", "transport", "card", "kinds", "_db"}
    assert not names & {"run_plan", "Allow", "WRITE_TOOLS", "Stop", "Proposals", "Kind", "kinds"}
    assert "READ_TOOLS" not in names                                                         # (it never even lists a tool name)
    imports = {n.module for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)} | {a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
    assert imports <= {"__future__", "typing", "", None, "base"}                                   # ("from .. import proposals, slides" and base)
    called = {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)
              and isinstance(n.value, ast.Name) and n.value.id in ("slides", "P")}
    assert called <= {"parse_slide_link", "DeckRefused", "DeckConnector", "connector", "our_brands", "read_info", "read_page", "read_text",
                      "find_brand_pages", "classify", "first_lines", "read_table", "norm_text", "box_mark", "tidy", "plain", "GROUP_CALLS", "WINDOW",
                      "writes_on", "WRITES_OFF",
                      "CLASS_WORDS", "build_payload", "MAX_FILLS", "MAX_PICTURES", "SlideConnector", "DeckKind", "preview_now", "refusal"}, called


def test_a_tool_can_reach_neither_the_store_nor_a_kind_nor_the_connector_through_ctx(env):
    seen = {}

    def snoop(ctx, args):
        seen["ctx"] = ctx
        return env.registry.get("propose_deck_fill").run(ctx, args)

    from src.agent.base import Registry, Tool
    registry = Registry()
    registry.add(Tool(name="propose_deck_x", about="x", schema={"type": "object", "properties": {}, "required": []}, kind=WRITE, run=snoop))
    ctx = env.ctx()
    out = registry.call(ctx, "propose_deck_x", {"link": LINK, "page": 2, "fills": our_fills(), "duplicate_template": True})
    assert not out.error and isinstance(ctx.proposals, ProposeOnly)
    assert [n for n in dir(ctx.proposals) if not n.startswith("__")] == ["propose"]
    stack, found, reached = [ctx], set(), []
    while stack and len(reached) < 2000:
        obj = stack.pop()
        if id(obj) in found:
            continue
        found.add(id(obj))
        reached.append(obj)
        if isinstance(obj, dict):
            stack += list(obj.values())
        elif isinstance(obj, (list, tuple, set)):
            stack += list(obj)
        elif type(obj).__module__.startswith("src.agent") and not isinstance(obj, type):
            for name in dir(obj):
                if not name.startswith("__"):
                    try:
                        stack.append(getattr(obj, name))
                    except Exception:
                        pass
    assert not [o for o in reached if isinstance(o, (P.Proposals, P.Kind, slides.SlideConnector))]
    assert env.fake.writes() == []


def test_the_read_tools_never_call_a_write_tool_whatever_they_are_asked(env):
    for args in ({"link": LINK}, {"link": LINK, "from_page": 2, "to_page": 3}, {"link": LINK, "from_page": 4}):
        env.call("deck_info", args)
    for n in (1, 2, 3, 4, 5):
        env.call("deck_page", {"link": LINK, "page": n})
    env.call("deck_page", {"link": LINK, "page": 2, "overwrite": True})
    assert env.fake.calls and set(env.fake.names()) <= set(slides.READ_TOOLS)
    assert env.fake.writes() == []


def test_a_preview_through_the_tool_calls_only_read_tools(env):
    env.picture("a.png")
    env.fill(2, our_fills(), pictures=[{"shape": "t-box", "path": "图片/a.png"}], duplicate_template=True)
    assert env.fake.calls and set(env.fake.names()) <= set(slides.READ_TOOLS) and env.fake.writes() == []


def test_the_models_own_words_never_approve_anything(env):
    env.fill(2, [{"shape": "t-main", "text": "【品牌名】：ACE7CN 执行 1\n【产品名】：执行 5001 的 1\n【产品信息尺码/颜色】：\n【产品卖点】：\n【直播机制】："}], duplicate_template=True)
    assert env.state() == "proposed" and env.fake.writes() == []


def test_the_whole_path_runs_on_the_system_python_39(env, tmp_path):
    py = "/usr/bin/python3"
    if not os.path.exists(py):
        pytest.skip("no system python3")
    env.picture("a.png", w=40, h=20)
    code = (
        "import sys, json\n"
        f"sys.path.insert(0, {str(ROOT)!r})\n"
        "from src.agent import proposals as P, settings as S, slides\n"
        "from src.agent.base import Ctx, Registry\n"
        "from src.agent.tools import deck_tools\n"
        "assert sys.version_info[:2] == (3, 9), sys.version\n"
        "import dataclasses\n"
        "s = S.load(); S.prepare(s)\n"
        "s = dataclasses.replace(s, config={**s.config, 'agent': {**(s.config.get('agent') or {}), 'deck_writes': 'on'}})\n"
        "r = Registry(); deck_tools.register(r, s)\n"
        "assert r.names() == ['deck_info', 'deck_page', 'propose_deck_fill']\n"
        "p = P.Proposals(s)\n"
        "ctx = Ctx(settings=s, session='py39', workspace=s.workspace, proposals=p, turn=1)\n"
        f"link = {LINK!r}\n"
        "info = r.call(ctx, 'deck_info', {'link': link})\n"
        "assert not info.error and info.untrusted and '空白模板页' in info.text, info.text\n"
        "page = r.call(ctx, 'deck_page', {'link': link, 'page': 2})\n"
        "assert not page.error and 't-main' in page.text and '可填（有 5 个空着的标签）' in page.text, page.text\n"
        "out = r.call(ctx, 'propose_deck_fill', {'link': link, 'page': 2, 'duplicate_template': True,\n"
        "    'fills': [{'shape': 't-main', 'text': '【品牌名】：ACE7CN\\n【产品名】：测试贝雷帽\\n【产品信息尺码/颜色】：\\n【产品卖点】：\\n【直播机制】：'},\n"
        "              {'shape': 't-table', 'cell': 'r2c2', 'text': '155\\n160'}],\n"
        "    'pictures': [{'shape': 't-pic', 'path': '图片/a.png', 'overwrite': True}]})\n"
        "assert not out.error, out.text\n"
        "done = p.operator_line('py39', '执行 5001', say=lambda line: None)\n"
        "print(json.dumps({'states': done.states, 'text': done.text}, ensure_ascii=False))\n")
    done = subprocess.run([py, "-I", "-c", code], capture_output=True, text=True, cwd=str(tmp_path), timeout=120,
                          env={**os.environ, "CLAUDE_RELAY_HOME": str(env.home), "PYTHONUTF8": "1"})
    assert done.returncode == 0, done.stderr
    result = json.loads(done.stdout.strip().splitlines()[-1])
    assert result["states"] == ["done"], result
    assert len(env.fake.deck["pages"]) == 7 and env.fake.text_of(2, "t-main").startswith("【品牌名】：ACE7CN\r【产品名】：测试贝雷帽\r")
    assert env.fake.deck["pages"][2]["shapes"][5]["cells"][1][1] == "155\r160\r"
    assert env.fake.text_of(1, "t-main").startswith("【品牌名】：\r") and env.fake.deck["pages"][2]["shapes"][-1]["type"] == "picture"
    assert set(env.fake.names()) <= set(slides.READ_TOOLS) | set(slides.WRITE_TOOLS)

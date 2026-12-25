"""One run through the REAL tools/assistant/assist.py (a subprocess, ``src.agent.assist.run`` not replaced), on the same
fakes tests/test_assistant_tool.py uses (fake ``node`` for 聚水潭, fake hat index, a real bot database): the text this
module parses is what the real ``cmd_preview`` / ``cmd_create`` print.  Only the fake platform pacing is removed in the child."""

import dataclasses
import json

import pytest

from src.agent import assist
from src.agent import proposals as P
from src.agent import settings as agent_settings
from src.agent.base import Registry
from src.agent.tools import write_tools

from test_assistant_tool import ACCOUNT, MADE, PHONE, RECEIVER, STREET, pc, tool  # noqa: F401  (fixtures)
from test_prm_draft_context_worker import CODE_A, CODE_B


@pytest.fixture
def fake_platform_intervals(pc, monkeypatch):
    # A real Python child loads the actual CLI, with the same fake-node intervals
    # as test_assistant_tool.tool. No production environment flag or clock patch.
    launcher = pc.tmp / "fake_node_intervals.py"
    launcher.write_text(
        "import sys\n"
        "sys.path.insert(0, sys.argv[1])\n"
        "del sys.argv[1]\n"
        "import assist\n"
        "assist.GAP_SEC = assist.EMPTY_RETRY_SEC = 0\n"
        "assist.platforms.FIND_GAP_SEC = assist.platforms.LOGIN_GAP_SEC = 0\n"
        "raise SystemExit(assist.main())\n", encoding="utf-8")
    original = assist.command
    monkeypatch.setattr(assist, "command",
                        lambda argv: original([])[:-1] + [str(launcher), str(assist.ASSIST_FILE.parent), *argv])


def test_a_sample_order_through_the_real_assist_py(pc, monkeypatch, fake_platform_intervals):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(pc.home))
    settings = dataclasses.replace(agent_settings.load(), workspace=pc.ws)
    proposals = P.Proposals(settings)
    registry = Registry()
    write_tools.register(registry, settings)
    from src.agent.base import Ctx
    ctx = Ctx(settings=settings, session="real", workspace=pc.ws, proposals=proposals, turn=1, known={ACCOUNT})      # (a read has shown her)
    args = {"creator_platform": "dy", "creator_account": ACCOUNT, "shop": "dy",
            "hats": [{"code": CODE_A, "photo": "图片/1.jpg"}, CODE_B], "receiver": dict(RECEIVER)}
    out = registry.call(ctx, "propose_sample_order", args)
    assert not out.error, out.text
    assert [c["argv"] for c in pc.node.calls() if "--execute" in c["argv"]] == []       # a preview only
    card = proposals.card("real", 1)
    assert "帽子 2 顶" in card and CODE_A in card and "广东省佛山市" in card and "对图单：" in card
    assert STREET not in card and PHONE not in card and "139****1111" in card and ACCOUNT not in card
    assert "收件：测* 139****1111 广东省 佛山市 南海区 测试大道 8…（17 字）" in card      # assist.py's own masked line, as it prints it
    assert "收件地区（单子文件里的省、市）：广东省佛山市" in card
    assert "--yes-i-read-this" not in card and "指纹：" not in card and "回「执行 5001」全部执行" in card
    original = proposals._items(5001)[0]["payload"]
    assert len(original["sample_identity"]["order"]) == 64
    ctx.turn += 1
    other = registry.call(ctx, "propose_sample_order", dict(args, hats=[CODE_B, CODE_A]))
    assert "#5001 第 1 项" in other.text
    assert not proposals.card("real", ctx.turn)
    assert proposals._items(5001)[0]["payload"] == original
    done = proposals.operator_line("real", "执行 5001", say=lambda line: None)
    assert "已做好" in done.text and MADE in done.text and MADE in done.note, done.text
    assert [a for a in (c["argv"] for c in pc.node.calls() if "--execute" in c["argv"]) if "sample-create" in a]
    row = proposals._db.execute("SELECT state, key FROM items").fetchone()
    assert row["state"] == "done" and len(row["key"]) == 12
    assert STREET not in done.text + done.note + json.dumps(card, ensure_ascii=False)

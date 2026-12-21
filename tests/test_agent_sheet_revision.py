"""Simulated owner corrections and repeated gateway reads. No network or business state."""
from pathlib import Path
from types import SimpleNamespace

import pytest

from src.agent import picks, revision
from src.agent.base import ToolError
from src.agent.tools import assist_tools
from test_agent_delegation import d, rep
from test_agent_p12_sheets import jpeg, no_download, pil
from test_assistant_tool import pc, run, tool


def test_reread_only_recovers_the_same_message(tool, pc, pil):
    ref = "123456abcdef"
    original = jpeg(pil, pc.ws / "图片" / "source.jpg", size=(800, 1200)).read_bytes()
    class Relay:
        version = "original"

        def get(self, url, timeout):
            return 200, {"X-Relay-Picture": self.version, "Content-Type": "image/jpeg"}, original

    relay = Relay()
    def read(who=ref, msg="1"):
        return tool.picture_line(relay, tool.Pictures(who), who, msg)
    saved = read().split("：")[1]
    relay.version = "thumbnail"
    assert saved in read() and Path(saved).read_bytes() == original
    assert "只有缩略图" in read("000000abcdef") and "只有缩略图" in read(msg="2")
    Path(saved).write_bytes(b"changed")
    assert "只有缩略图" in read()
    tool.prune_chat_files(tool.time.time() + 8 * 86400)
    assert not Path(saved).exists()
    assert not tool.read_json(tool.scratch() / "chat-originals.json")[0]


@pytest.mark.parametrize("action", ["match", "sheet", "cut"])
def test_small_chat_picture_never_reaches_index(tool, pc, pil, capsys, action):
    path = jpeg(pil, pc.ws / "图片" / "123456abcdef-20261221-111111" / "07-切-1.jpg", size=(48, 64))
    args = {"cut": [str(path), "0,0,1,1"], "sheet": [str(path) + "=A7TEST0001-F"], "match": [str(path)]}
    code, out = run(tool, capsys, action, *args[action])
    assert code != 0 and "高清原图" in out


def test_revising_number_five_preserves_every_original_and_other_codes(tool, pc, pil, monkeypatch, capsys, no_download):
    source = pc.ws / "图片" / "123456abcdef-20261221-111111"
    photos = [jpeg(pil, source / f"07-切-{i}.jpg", (i*20, 0, 0), (350, 485)) for i in range(1, 8)]
    first = [p.read_bytes() for p in photos]
    rendered = []
    def sheet(env, pairs, **kwargs):
        rendered.append(pairs)
        path = jpeg(pil, pc.tmp / "sheets" / f"sheet-{len(rendered)}.jpg", size=(600, len(pairs)*150))
        return path, [{} for _ in pairs], "", []
    monkeypatch.setattr(tool, "sheet_run", sheet)
    code, out = run(tool, capsys, "sheet", *[str(p) + f"=A7TEST{i:04}-F" for i, p in enumerate(photos, 1)], "--priority", "A7TEST0003-F")
    assert code == 0, out
    sheet1 = picks.read_sidecar(pc.tmp / "sheets" / "sheet-1-picks.jpg")
    state = {}
    picks.remember(state, sheet1, chat_ref="abc", now=1)
    jpeg(pil, photos[4], "black", (48, 64))
    rev = revision.select(state, "第五顶错了，第6顶应该是备选，第7顶也错了", 3600, 5)
    assert rev["nums"] == {"5", "6", "7"}
    assert revision.select(state, "第5、6和7顶换掉", 3600, 5)["nums"] == rev["nums"]
    assert "第5顶" in revision.hint(rev, pc.ws)
    ctx = SimpleNamespace(workspace=pc.ws, sheet_revision=rev)
    def update(p):
        return assist_tools._sheet(ctx, {"pairs": [{"picture": str(p), "code": "A7TEST0200-F"}]})
    with pytest.raises(ToolError):
        update(photos[4])
    with pytest.raises(ToolError):
        update(sheet1["pictures"]["3"])
    with pytest.raises(ToolError):
        assist_tools._cut(ctx, {})
    original = Path(sheet1["pictures"]["5"])
    with pytest.raises(ToolError, match="漏改"):
        update(original)
    ctx.sheet_revision = revision.select(state, "第五顶换款", 3600, 5)
    argv = update(original)
    code, out = run(tool, capsys, *argv)
    assert code == 0, out
    assert [Path(p).read_bytes() for p, _ in rendered[1]] == first
    sheet2 = picks.read_sidecar(pc.tmp / "sheets" / "sheet-2-picks.jpg")
    assert sheet2["shas"] == sheet1["shas"] and sheet2["groups"]["5"]["A"]["code"] == "A7TEST0200-F"
    assert sheet2["groups"]["3"]["A"]["sent"]
    assert all(sheet2["groups"][str(i)] == sheet1["groups"][str(i)] for i in (1, 2, 3, 4, 6, 7))
    next_state = {}
    picks.remember(next_state, sheet2, chat_ref="abc", now=3)
    ctx.sheet_revision = revision.select(next_state, "第六顶换款", 3600, 5)
    code, out = run(tool, capsys, *update(sheet2["pictures"]["6"]))
    assert code == 0 and [Path(p).read_bytes() for p, _ in rendered[2]] == first
    sheet3 = picks.read_sidecar(pc.tmp / "sheets" / "sheet-3-picks.jpg")
    assert sheet3["groups"]["5"] == sheet2["groups"]["5"]
    picks.remember(state, sheet2, chat_ref="def", now=3)
    with pytest.raises(ToolError):
        revision.select(state, "第5顶换款", 3600, 5)
    ctx.sheet_revision = rev
    original.write_bytes(first[2])
    with pytest.raises(ToolError):
        update(original)
    code, out = run(tool, capsys, *argv)
    assert code and "已变化" in out and len(rendered) == 3


def test_owner_correction_uses_the_right_pending_sheet(d, pil):
    from src.agent import sheetseen
    original = "图片/chat-20261221-101010/01.jpg"
    path = jpeg(pil, Path(d.settings.workspace) / original, size=(350, 480))
    m = picks.clean_map(dict(kind="sample", pictures={"1": original}, shas={"1": sheetseen.file_sha(path)},
                             groups={"1": {"A": {"code": "A7TEST1000-F"}}}, best={"1": "A"}))
    key = picks.remember(d.w.state, m, chat_ref="abc", now=d.clock())
    picks.remember(d.w.state, m, chat_ref="xyz", now=d.clock())
    d.operator_says("第一顶换款")
    assert key in d.told()[-1] and not d.client.calls
    d.client.replies += [rep("正在核对原图")]
    d.operator_says(f"对图单 {key}第一顶换款")
    assert original in d.first_text() and "A7TEST1000-F" in d.first_text()
    assert d.w._operator().ctx.sheet_revision is None

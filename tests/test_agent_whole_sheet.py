"""Offline multi-colour sample sheets, from tool arguments to the operator's confirmation."""
from types import SimpleNamespace

import pytest

from src.agent import picks, revision, sheetseen, watchstate
from src.agent.base import ToolError
from src.agent.tools import assist_tools, write_tools
from test_agent_p12_picks import (HER, PIC, RETURN, SAMPLE, at_chat, d, model_read, registry, rep, run,  # noqa: F401
                                  sheet_answer, sheet_look, st)
from test_agent_p12_sheets import jpeg, no_download, pil  # noqa: F401
from test_agent_p14_door import c  # noqa: F401
from test_assistant_tool import pc, run as run_cli, tool  # noqa: F401


def colours():
    return {str(i): {letter: {"code": f"TEST{i}-{letter}"} for letter in letters}
            for i, letters in enumerate(("AB", "ABC", "A", "AB", "AB"), 1)}


def test_legacy_candidate_keeps_one_per_photo_and_missing_best_still_blocks():
    legacy = dict(SAMPLE, groups=colours(), pictures={n: n for n in colours()}, best=dict.fromkeys(colours(), "A"))
    saved = watchstate.checked_state({"pending_picks": [dict(id="abcd", map=legacy, at=10)]})
    entry, = saved["pending_picks"]
    assert picks.chosen_of(entry["map"], "all") == ([(n, "A") for n in colours()], "")
    assert "每图只认首选" in picks.reply_hint(entry, [entry])
    del entry["map"]["best"]["2"]
    assert "没有首选" in picks.chosen_of(entry["map"], "all")[1]
    assert "全对" not in picks.reply_hint(entry, [entry])
    assert not picks.clean_map(dict(legacy, mode="unknown"))
    assert not picks.clean_map(dict(RETURN, mode="all"))
    assert not picks.clean_map(dict(legacy, mode="all", groups={"1": colours()["1"]}))


@pytest.mark.parametrize("answer", ["bare", "tag", "quote"])
def test_five_photos_ten_colours_survive_restart_and_reach_preview_together(d, monkeypatch, answer):
    pictures, shas, hats = {}, {}, []
    for n, group in colours().items():
        photo = pictures[n] = f"图片/test{n}.jpg"
        path = d.settings.workspace / photo
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_bytes(n.encode())
        shas[n] = sheetseen.file_sha(path)
        hats.extend(dict(v, photo=photo) for v in group.values())
    sheet_look(d, dict(kind="sample", mode="all", groups=colours(), pictures=pictures, shas=shas))
    entry, = d.w.state["pending_picks"]
    sheetseen.confirm(d.settings, {shas["1"]: "TEST1-A"}, now=d.clock(), scope=picks.scope(entry))
    sheetseen.confirm(d.settings, {shas["1"]: "OTHER"}, now=d.clock(), scope="other")
    tag = picks.short_tag(entry, [entry])
    caption = d.told()[-1]
    assert "整单全部 10 个编码" in caption and f"回「{tag} 全对」" in caption and "首选" not in caption
    d.w._save()
    d.restart()
    assert "未确认任何图" in d.w._quick_answer("认款 1A")[1]
    session = d.w._operator()
    turn = session.turn
    seen = []

    def capture(*args, **kwargs):
        seen.append(session.ctx.sample_selection)
        return turn(*args, **kwargs)

    monkeypatch.setattr(session, "turn", capture)
    d.client.replies += [rep("请核对预览")]
    d.operator_says(f"{tag} 全对" if answer == "tag" else "全对", quote=caption if answer == "quote" else "")
    said = model_read(d)
    assert all(h["code"] in said for h in hats) and "首选" not in said and "建单和发送仍须另行审批" in said
    ctx = SimpleNamespace(workspace=d.settings.workspace, sample_selection=seen[0])
    assert write_tools._selected_hats(ctx, hats[::-1]) == hats
    with pytest.raises(ToolError, match="未包含全部"):
        write_tools._selected_hats(ctx, hats[:5])
    with pytest.raises(ToolError, match="不符"):
        write_tools._selected_hats(ctx, hats + [dict(code="OTHER")])
    assert not d.proposals._open_bundles()
    scope = picks.scope(entry)
    assert set(sheetseen.confirmed(d.settings, list(shas.values()), d.clock(), scope=scope)) == {shas["3"]}
    assert sheetseen.confirmed(d.settings, [shas["1"]], d.clock(), scope="other")[shas["1"]]["code"] == "OTHER"
    assert not sheetseen.outstanding(d.settings, scope, list(shas.values()), d.clock())


def test_whole_sheet_renders_every_colour_without_suggesting_a_first_choice(tool, pc, pil, no_download, capsys, monkeypatch):
    def render(env, pairs, **kwargs):
        path = jpeg(pil, pc.tmp / "sheets" / "sheet.jpg", size=(1200, len(pairs) * 220))
        return path, [{} for _ in pairs], "", []

    monkeypatch.setattr(tool, "sheet_run", render)
    ctx = SimpleNamespace(workspace=pc.ws)
    pairs = []
    for n, group in colours().items():
        photo = f"图片/test{n}.jpg"
        jpeg(pil, pc.ws / photo, size=(250, 350))
        pairs.extend(dict(v, picture=photo) for v in group.values())
    argv = assist_tools._sheet(ctx, dict(mode="all", pairs=pairs))
    code, out = run_cli(tool, capsys, *argv)
    assert code == 0 and "确认所列全部编码" in out and "首选" not in out and "备选" not in out
    m = picks.read_sidecar(pc.tmp / "sheets" / "sheet-picks.jpg")
    assert m["groups"] == colours() and m["mode"] == "all" and not m["best"]
    assert picks.chosen_of(m, "all") == ([(n, k) for n, group in colours().items() for k in group], "")
    state = {}
    picks.remember(state, m, now=1)
    ctx.sheet_revision = revision.select(state, "第三张换款", 3600, 2)
    revised = assist_tools._sheet(ctx, {"pairs": [dict(picture=m["pictures"]["3"], code="TEST3-X")]})
    assert "--mode" in revised and revised[revised.index("--mode") + 1] == "all"
    assert "图片/test2.jpg=TEST2-C" in revised
    monkeypatch.setattr(tool, "write_picks", lambda *args: False)
    code, out = run_cli(tool, capsys, *argv)
    assert code and "暂停认款" in out and "全对" not in out


def test_cached_single_colour_cannot_hide_a_whole_sheet(st, registry, run):
    sheet_answer(st, run)
    ctx = at_chat(st)
    args = dict(pairs=[dict(picture=PIC, code="TEST1-A"), dict(picture=PIC, code="TEST1-B")])
    assert registry.call(ctx, "compare_sheet", args).images
    sheetseen.confirm(st, {sheetseen.file_sha(st.workspace / PIC): "TEST1-A"}, scope=HER)
    assert registry.call(ctx, "compare_sheet", dict(args, mode="all")).images
    assert not registry.call(ctx, "compare_sheet", dict(args, mode="all")).images
    assert len(run.calls) == 2 and run.calls[1] == run.calls[0] + ["--mode", "all"]
    assert registry.call(ctx, "compare_sheet", dict(args, mode="unknown")).error


def test_console_cannot_mix_whole_and_single_choice_submissions(c):
    whole = picks.remember(c.w.state, picks.clean_map(dict(SAMPLE, mode="all")), now=c.d.clock())
    assert 'name="mode" value="all">确认整单全部款色' in c.board() and 'name="r1"' not in c.board()
    candidate = picks.remember(c.w.state, picks.clean_map(SAMPLE), now=c.d.clock())
    assert candidate != whole
    for post in (dict(pick=whole, r1="A"), dict(pick=candidate, mode="all")):
        job = c.run(c.post("/ops/picks", dict(post, csrf=c.csrf())))
        assert "未确认任何图" in job["text"] and not c.d.client.calls
    c.d.client.replies += [rep("收到")]
    job = c.run(c.post("/ops/picks", dict(pick=whole, mode="all", csrf=c.csrf())))
    assert "认款 全对" in job["text"] and "A7TEST0002-F" in model_read(c.d)
    assert f'id="p{whole}"' not in c.board() and f'id="p{candidate}"' in c.board()

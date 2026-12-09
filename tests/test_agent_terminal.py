"""What reaches the operator's terminal (review F17), and how his lines are read (F3, F13).  All data is invented."""

import re

import pytest

from src.agent import __main__ as door
from src.agent.base import READ, Registry, Tool, ToolResult, clean_terminal
from src.agent.llm import ModelError

from test_agent_loop import ScriptClient, make_registry, new_session, rep

ESC = "\x1b"
BAD = re.compile("[\x00-\x08\x0b-\x1f\x7f-\x9f؜‎‏‪-‮⁦-⁩]")


def test_control_characters_and_bidi_marks_are_taken_out_but_newline_and_tab_stay():
    raw = f"好{ESC}[2J{ESC}]0;title\x07 a\tb\nc\x85d‮eb‏⁦f\x00g\x7fh\r"
    assert clean_terminal(raw) == "好[2J]0;title a\tb\ncdebfgh"
    assert clean_terminal("普通的话，with ASCII and 表情 🙂") == "普通的话，with ASCII and 表情 🙂"
    assert clean_terminal(None) == "None" and clean_terminal(12) == "12"


def test_what_the_model_says_reaches_the_terminal_without_control_characters(tmp_path):
    client = ScriptClient(rep(f"{ESC}[2J{ESC}[1;1H已经做好了‮（反过来读）‏\x07，请回「执行 1」"))
    session = new_session(tmp_path, client)
    shown = session.turn("在吗")
    assert shown == "[2J[1;1H已经做好了（反过来读），请回「执行 1」" and not BAD.search(shown)
    assert not BAD.search(client.calls[0]["system"])                       # (the system text is ours)


def test_a_tool_name_the_model_chose_is_cleaned_before_it_is_printed(tmp_path):
    name = f"look{ESC}]0;pwned\x07‮"
    client = ScriptClient(rep("", (name, {})), rep("没有这个工具"))
    session = new_session(tmp_path, client, make_registry(look=lambda ctx, args: ToolResult("ok")))
    session.turn("查一下")
    printed = " ".join(session.says)
    assert "look]0;pwned" in printed and not BAD.search(printed) and len(printed) < 80


class Handles:
    """A proposals stand-in whose answer carries control characters (it is code's text, but it can hold other people's)."""

    def operator_line(self, session_id, text, say=print):
        say(f"正在做{ESC}[31m红字")
        from test_agent_loop import Handled
        return Handled(f"做了‮{ESC}[2J", f"{ESC}做了")

    def card(self, session, turn):
        return ""


def test_the_answer_to_an_approval_and_its_progress_lines_are_cleaned_too(tmp_path):
    session = new_session(tmp_path, ScriptClient(), proposals=Handles())
    shown = session.turn("执行 1")
    assert shown == "做了[2J" and session.says == ["正在做[31m红字"]
    assert ESC in session.history[0]["content"][0]["text"]       # (the model's own copy is the note as it is: no screen)


def test_the_terminal_door_prints_a_model_error_without_control_characters(monkeypatch, capsys):
    lines = iter(["问", "/exit"])
    monkeypatch.setattr("builtins.input", lambda prompt="": next(lines))
    monkeypatch.setattr(door, "more_waiting", lambda timeout=0.05: False, raising=False)

    class Boom:
        steps_file = "x"

        def turn(self, text):
            raise ModelError("refused", f"服务说：{ESC}[2J‮不行")

    assert door.repl(Boom()) == 0
    out = capsys.readouterr().out
    assert "没有答上来：服务说：[2J不行" in out and not BAD.search(out.replace("\n", ""))

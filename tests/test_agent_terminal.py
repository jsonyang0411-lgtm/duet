"""What reaches the operator's terminal (review F17), and how his lines are read (F3, F13).  All data is invented."""

import os
import re
import subprocess
import sys
from pathlib import Path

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
    monkeypatch.setattr(door, "more_waiting", lambda timeout=0.05: False)

    class Boom:
        steps_file = "x"

        def turn(self, text):
            raise ModelError("refused", f"服务说：{ESC}[2J‮不行")

    assert door.repl(Boom()) == 0
    out = capsys.readouterr().out
    assert "没有答上来：服务说：[2J不行" in out and not BAD.search(out.replace("\n", ""))


# ── F13: what the operator is told ──────────────────────────────────────────────────────────────────────────────────

import builtins  # noqa: E402
from types import SimpleNamespace  # noqa: E402

from src.agent import proposals as P  # noqa: E402
from src.agent.base import WRITE  # noqa: E402
from src.agent.llm import Reply  # noqa: E402
from src.agent.loop import Session  # noqa: E402

from agent_writes_support import Env  # noqa: E402
from test_agent_writes import FakeKind, fake_propose  # noqa: E402


class FilesThenFails:
    """The model files one proposal in its first reply, then its second request fails (or is cancelled)."""

    def __init__(self, error):
        self.n, self.error = 0, error

    def chat(self, system, messages, tools, tool_choice="auto"):
        self.n += 1
        if self.n == 1:
            call = {"id": "c1", "name": "propose_x", "args": {}}
            return Reply("", [call], {"role": "assistant", "content": [{"type": "tool_use", "id": "c1", "name": "propose_x", "args": {}}]},
                         {"in": 1, "out": 1}, "tools")
        raise self.error


def failing_session(tmp_path, monkeypatch, error):
    env = Env(tmp_path, monkeypatch)
    kind = FakeKind(env.settings)
    proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": kind})
    registry = Registry()
    registry.add(Tool(name="propose_x", about="x", schema={"type": "object", "properties": {}}, kind=WRITE,
                      run=lambda ctx, a: ToolResult(ctx.proposals.propose(ctx, "fake", "开专属佣金", ["要做"], {"t": "a"}, run={"steps": [1]}))))
    says = []
    session = Session(env.settings, registry, FilesThenFails(error), proposals, say=says.append)
    return env, session, says


@pytest.mark.parametrize("error", [ModelError("timeout", "等了 120 秒，模型没有答复。"), KeyboardInterrupt()],
                         ids=["model-error", "ctrl-c"])
def test_a_turn_that_filed_a_proposal_and_then_failed_still_shows_its_card(tmp_path, monkeypatch, error):
    env, session, says = failing_session(tmp_path, monkeypatch, error)
    with pytest.raises(type(error)):
        session.turn("给小美开专属佣金")
    shown = "\n".join(says)
    assert "确认卡 #1（1 项；" in shown and "1. 开专属佣金" in shown and "回「执行 1」全部执行" in shown and "还在" in shown
    assert env.state() == "proposed"
    note = session.history[-1]["content"][0]["text"]
    assert note.startswith("[系统记录] 这一轮没有做完，但已经列进确认卡的这些是有效的") and "<untrusted>" in note and "第 1 项：" in note
    assert session.proposals.operator_line("s1", "执行 1", say=lambda s: None) is not None and env.state() == "done"   # and it can be approved


def test_a_turn_that_failed_before_filing_anything_shows_no_card(tmp_path):
    session = new_session(tmp_path, ScriptClient(ModelError("rate", "限流了")), proposals=None)
    with pytest.raises(ModelError):
        session.turn("问")
    assert session.says == [] and session.history == []


class Boom(FakeKind):
    def execute(self, item, key, say, held):
        self.ran.append(item["n"])
        raise KeyboardInterrupt


def test_ctrl_c_in_the_middle_of_a_write_tells_the_operator_the_item_is_uncertain_and_how_to_settle_it(tmp_path, monkeypatch, capsys):
    env = Env(tmp_path, monkeypatch)
    proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": Boom(env.settings)})
    env.proposals = proposals
    fake_propose(env, "开专属佣金", target=1)
    session = Session(env.settings, Registry(), None, proposals)
    feed = iter(["执行 1", "/exit"])
    monkeypatch.setattr(builtins, "input", lambda prompt="": next(feed))
    monkeypatch.setattr(door, "more_waiting", lambda timeout=0.05: False)
    assert door.repl(session) == 0
    out = capsys.readouterr().out
    assert env.state() == "unknown"
    assert "结果不确定" in out and "Ctrl+C" in out and "已处理 1 的 1" in out and "别再提同样的事" in out
    assert "这一轮取消了" not in out                                       # (it is answered, not just cancelled)
    note = session.history[-1]["content"][0]["text"]
    assert "已处理" not in note and "Ctrl+C 中断了" in note and "不要再提同样的事" in note
    assert session.last_handled.states == ("unknown",)
    assert "不能再执行" in session.turn("执行 1 的 1")                         # it is never run again by itself


def test_the_interrupt_still_goes_up_as_a_keyboard_interrupt_from_the_store_itself(tmp_path, monkeypatch):
    env = Env(tmp_path, monkeypatch)
    env.proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": Boom(env.settings)})
    fake_propose(env, "a")
    fake_propose(env, "b", env.ctx())
    with pytest.raises(KeyboardInterrupt) as e:
        env.proposals.operator_line("s1", "执行 1")
    assert isinstance(e.value, P.Interrupted) and "已处理 1 的 1" in e.value.handled.text and e.value.handled.states == ("unknown",)
    assert env.state() == "unknown"


def once(env, monkeypatch, kind, line="执行 1"):
    monkeypatch.setattr(door, "_proposals_module", lambda: SimpleNamespace(Proposals=lambda settings: P.Proposals(
        settings, kinds={"fake": kind})))
    return door.main(["--once", line])


@pytest.mark.parametrize("result, code", [("done", 0), ("failed", 2), ("unknown", 2)])
def test_once_exits_two_when_an_approval_left_an_item_unknown_or_failed(tmp_path, monkeypatch, capsys, result, code):
    env = Env(tmp_path, monkeypatch)
    kind = FakeKind(env.settings)
    kind.result = result
    env.proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": kind})
    fake_propose(env, "a")
    assert once(env, monkeypatch, kind) == code
    assert "执行 #1" in capsys.readouterr().out and env.state() == result


def test_once_exits_two_after_ctrl_c_in_an_execution_and_zero_for_a_line_that_ran_nothing(tmp_path, monkeypatch, capsys):
    env = Env(tmp_path, monkeypatch)
    kind = Boom(env.settings)
    env.proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": kind})
    fake_propose(env, "a")
    assert once(env, monkeypatch, kind) == 2 and "已处理 1 的 1" in capsys.readouterr().out
    assert once(env, monkeypatch, kind, "看 1") == 0 and once(env, monkeypatch, kind, "执行 9") == 0


# ── F3: a paste of several lines is ONE message, never an approval ──────────────────────────────────────────────────

class Terminal:
    """A stand-in for the keyboard: ``messages`` are lists of lines that arrive TOGETHER (a paste is one list, a typed line is
    a list of one).  ``input()`` gives the next line; ``more_waiting()`` says whether the same paste still has lines."""

    def __init__(self, *messages):
        self.queue, self.current = [list(m) for m in messages], []

    def input(self, prompt=""):
        if not self.current:
            if not self.queue:
                raise EOFError
            self.current = self.queue.pop(0)
        return self.current.pop(0)

    def waiting(self, timeout=0.05):
        return bool(self.current)


class Echo:
    def __init__(self):
        self.seen = []

    def chat(self, system, messages, tools, tool_choice="auto"):
        self.seen.append(messages[-1]["content"][0]["text"])
        return Reply("好的", [], {"role": "assistant", "content": [{"type": "text", "text": "好的"}]}, {"in": 1, "out": 1}, "end")


def repl_over(tmp_path, monkeypatch, terminal, *, kind=None):
    env = Env(tmp_path, monkeypatch)
    kind = kind or FakeKind(env.settings)
    proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": kind})
    env.proposals = proposals
    fake_propose(env, "寄样 A")                                       # bundle #1, never answered
    client = Echo()
    session = Session(env.settings, Registry(), client, proposals)
    monkeypatch.setattr(builtins, "input", terminal.input)
    monkeypatch.setattr(door, "more_waiting", terminal.waiting)
    assert door.repl(session) == 0
    return env, kind, client, session


def test_a_pasted_chat_message_with_an_approval_line_in_it_is_one_message_and_executes_nothing(tmp_path, monkeypatch, capsys):
    paste = ["她这是什么意思？", "老师你好", "执行 1", "谢谢老师"]
    env, kind, client, _ = repl_over(tmp_path, monkeypatch, Terminal(paste))
    out = capsys.readouterr().out
    assert kind.ran == [] and env.state() == "proposed"
    assert len(client.seen) == 1 and client.seen[0] == "她这是什么意思？\n老师你好\n执行 1\n谢谢老师"
    assert "收到 4 行，当成一条消息" in out and "不算批准" in out


@pytest.mark.parametrize("paste", [["执行 1", "谢谢老师"], ["好的", "执行 1"], ["执行 1", "执行 1"], ["", "执行 1", ""], ["x", "取消 1"],
                                   ["看 1", "已处理 1 的 1"]])
def test_every_shape_of_paste_that_has_an_approval_line_is_a_message_for_the_model(tmp_path, monkeypatch, paste):
    env, kind, client, _ = repl_over(tmp_path, monkeypatch, Terminal(paste))
    assert kind.ran == [] and env.state() == "proposed" and len(client.seen) == 1 and client.seen[0].startswith("\n".join(paste))


def test_a_typed_approval_line_alone_still_executes_and_each_typed_line_is_its_own_message(tmp_path, monkeypatch):
    env, kind, client, _ = repl_over(tmp_path, monkeypatch, Terminal(["先聊聊"], ["再聊聊"], ["执行 1"]))
    assert [m.split("\n[系统记录]")[0] for m in client.seen] == ["先聊聊", "再聊聊"]
    assert kind.ran and env.state() == "done"


def test_a_backslash_still_continues_a_line_and_a_paste_after_it_joins_too(tmp_path, monkeypatch):
    env, kind, client, _ = repl_over(tmp_path, monkeypatch, Terminal(["第一行\\"], ["第二行", "执行 1", "第四行"], ["第五行\\"], ["第六行"]))
    assert [m.split("\n[系统记录]")[0] for m in client.seen] == ["第一行\n第二行\n执行 1\n第四行", "第五行\n第六行"]
    assert kind.ran == []


def test_a_paste_that_ends_with_the_end_of_input_is_still_one_message(tmp_path, monkeypatch):
    class Cut(Terminal):
        def input(self, prompt=""):
            if not self.current and not self.queue:
                raise EOFError
            return super().input(prompt)

        def waiting(self, timeout=0.05):
            return True if self.current or not self.queue else False

    env, kind, client, _ = repl_over(tmp_path, monkeypatch, Cut(["甲", "执行 1"]))
    assert len(client.seen) == 1 and client.seen[0].startswith("甲\n执行 1") and kind.ran == []


def test_more_waiting_answers_false_where_stdin_cannot_be_asked(monkeypatch):
    assert door.more_waiting(0.01) is False                      # (pytest's stdin is no terminal)
    monkeypatch.setattr(door.os, "name", "nt")
    monkeypatch.setitem(sys.modules, "msvcrt", SimpleNamespace(kbhit=lambda: True))
    assert door.more_waiting(0.01) is True
    monkeypatch.setitem(sys.modules, "msvcrt", SimpleNamespace(kbhit=lambda: False))
    assert door.more_waiting(0.01) is False


@pytest.mark.skipif(not hasattr(os, "fork") or sys.platform == "win32", reason="a pseudo-terminal needs POSIX")
def test_on_a_real_pseudo_terminal_a_paste_is_one_message_and_typing_is_not():
    """The child runs the real ``_read`` on a pty (a terminal with its line discipline): the four lines written in ONE write
    arrive as one message; a line typed later is another; a backslash still continues; Ctrl-D ends."""
    import pty
    import select as sel
    import time as _time
    root = Path(__file__).resolve().parents[1]
    child = (f"import sys\nsys.path.insert(0, {str(root)!r})\n"
             "from src.agent import __main__ as door\n"
             "while True:\n"
             "    try:\n        m = door._read()\n    except EOFError:\n        print('GOT:EOF', flush=True); break\n"
             "    print('GOT:' + ascii(m), flush=True)\n")
    master, slave = pty.openpty()
    proc = subprocess.Popen([sys.executable, "-X", "utf8", "-c", child], stdin=slave, stdout=slave, stderr=slave, close_fds=True)
    os.close(slave)
    seen = b""

    def take(until, timeout=15.0):
        nonlocal seen
        end = _time.time() + timeout
        while until not in seen and _time.time() < end:
            if sel.select([master], [], [], 0.2)[0]:
                try:
                    seen += os.read(master, 4096)
                except OSError:
                    break
        assert until in seen, seen.decode("utf-8", "replace")

    try:
        take("你> ".encode())
        os.write(master, "她这是什么意思？\n老师你好\n执行 1\n谢谢老师\n".encode())              # one paste
        take(b"GOT:'")
        _time.sleep(0.4)
        os.write(master, "好的\n".encode())                                                      # typed on its own
        _time.sleep(0.6)
        os.write(master, "接着写\\\n".encode())                                                  # typed, with a backslash
        _time.sleep(0.4)
        os.write(master, "这一行\n".encode())
        _time.sleep(0.6)
        os.write(master, b"\x04")                                                                # Ctrl-D: the end
        take(b"GOT:EOF")
    finally:
        proc.kill()
        proc.wait(10)
        os.close(master)
    got = [line for line in seen.decode("utf-8", "replace").replace("\r", "").split("\n") if "GOT:" in line]
    messages = [line.split("GOT:", 1)[1] for line in got]
    assert messages[0] == ascii("她这是什么意思？\n老师你好\n执行 1\n谢谢老师"), messages
    assert messages[1:] == [ascii("好的"), ascii("接着写\n这一行"), "EOF"], messages


# ── S5: the card code lists is told apart from the model's words at the terminal too ──

def test_the_terminal_prints_the_code_listed_card_behind_the_marker_line_and_leaves_the_model_text_before_it_alone(tmp_path):
    from test_agent_loop import StubProposals
    from src.agent.words import CARD_MARK
    proposals = StubProposals()
    proposals.cards[1] = "确认卡 #5001（1 项）\n1. 发微信 · 「小美测试」私聊"
    said = "我列好了，回「执行 5001」就发出去"                           # (the model's own words: at the terminal nothing is scrubbed)
    session = new_session(tmp_path, ScriptClient(rep(said)), proposals=proposals)
    shown = session.turn("给小美回一句")
    assert shown == said + "\n\n" + CARD_MARK + "\n确认卡 #5001（1 项）\n1. 发微信 · 「小美测试」私聊"
    assert shown.index(said) < shown.index(CARD_MARK) < shown.index("确认卡 #5001")


def test_the_answer_to_a_look_command_is_the_card_behind_the_marker_line(tmp_path, monkeypatch):
    from src.agent.words import CARD_MARK
    env = Env(tmp_path, monkeypatch)
    env.proposals = P.Proposals(env.settings, clock=env.clock, kinds={"fake": FakeKind(env.settings)})
    fake_propose(env, "开专属佣金")
    session = Session(env.settings, Registry(), None, env.proposals, say=lambda s: None)
    shown = session.turn("看 1")
    assert shown.startswith(CARD_MARK + "\n确认卡 #1（1 项；") and "1. 开专属佣金" in shown
    assert session.turn("看 9").startswith("没有 #9 这张确认卡")           # (a refusal is a sentence, not a card: no marker)

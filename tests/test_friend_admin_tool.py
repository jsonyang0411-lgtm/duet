"""tools/friend_admin.py --group-try: 「先试一下」 of 「发起群聊」 from the source (no EXE build), on fakes.  Names made up."""

import importlib.util
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


class FakeManager:
    def __init__(self, result):
        self.result = result
        self.calls = []

    def create_group(self, members, *, dry_run=False):
        self.calls.append((list(members), dry_run))
        return self.result


@pytest.fixture()
def tool(monkeypatch):
    spec = importlib.util.spec_from_file_location("friend_admin_tool", ROOT / "tools" / "friend_admin.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    module.order = []
    monkeypatch.setattr(module, "WeChatWindowController", lambda: module.order.append("window") or object())
    monkeypatch.setattr(module, "WindowsOcrEngine", None)

    def run(result, *argv):
        manager = FakeManager(result)
        monkeypatch.setattr(module, "FriendManager", lambda **kwargs: manager)
        monkeypatch.setattr(sys, "argv", ["friend_admin.py", *argv])
        module.main()
        return manager
    module.run = run
    return module


def test_a_try_is_a_dry_run_and_the_line_to_send_back_has_no_name(tool, capsys):
    ok = {"ok": True, "dry_run": True, "picked": ["老板测试", "小美测试"], "done_read": True,
          "message": "试过了：「发起群聊」打得开，「老板测试」、「小美测试」都搜得到、勾得上；没有点「完成」，没有建群"}
    manager = tool.run(ok, "--group-try", " 老板测试 ", "小美测试")
    assert manager.calls == [(["老板测试", "小美测试"], True)]              # a dry run, the names stripped
    out = capsys.readouterr().out
    assert "Trying 「发起群聊」 with 2 contact(s)" in out
    assert ("Result: ok=True, 完成 read=True | 试过了：「发起群聊」打得开，「成员1」、「成员2」都搜得到、勾得上；"
            "没有点「完成」，没有建群") in out
    assert "老板测试" not in out and "小美测试" not in out


def test_a_try_says_how_done_was_found(tool, capsys):
    tool.run({"ok": True, "dry_run": True, "done_read": True, "done_by": "colour", "message": "试过了"}, "--group-try", "老板测试")
    assert "Result: ok=True, 完成 read=True (by its colour) | 试过了" in capsys.readouterr().out


def test_a_try_that_stops_exits_1_and_says_why_without_the_name(tool, capsys):
    failed = {"ok": False, "reason": "not_found",
              "message": "在「发起群聊」里没搜到「小美测试」，没有建群：看看这个微信号的通讯录里是不是叫这个名字"}
    with pytest.raises(SystemExit) as stop:
        tool.run(failed, "--group-try", "小美", "小美测试")                 # one name inside the other: the longer first
    assert stop.value.code == 1
    out = capsys.readouterr().out
    assert "Result: ok=False, reason=not_found | 在「发起群聊」里没搜到「成员2」，没有建群" in out
    assert "小美" not in out


def test_the_tool_sees_the_screen_as_the_bot_does_before_it_looks_at_a_window(tool, capsys, monkeypatch):
    """Real PC 2026-11-14 (a 200 % screen): from the source the (+) menu measured 164x164, in the packaged bot
    328x328, and the tool's click missed the item.  The bot is per-monitor DPI aware from its first line; the tool
    makes itself so before the window controller exists, and prints what it is."""
    monkeypatch.setattr(tool, "_dpi_like_the_bot", lambda: tool.order.append("dpi") or "per-monitor aware")
    tool.run({"ok": True, "dry_run": True, "done_read": True, "message": "试过了"}, "--group-try", "老板测试", "小美测试")
    assert tool.order == ["dpi", "window"]
    assert capsys.readouterr().out.startswith("DPI awareness of this process: per-monitor aware\n")


def test_a_try_shows_every_step_of_the_picker(tool, capsys):
    """--group-try turns on the friend manager's DEBUG lines (each step's rows as shapes, never a name)."""
    import logging
    log = logging.getLogger("src.wechat.friend_manager")
    before = log.level
    try:
        log.setLevel(logging.NOTSET)
        tool.run({"ok": True, "dry_run": True, "done_read": True, "message": "试过了"}, "--group-try", "老板测试")
        assert log.level == logging.DEBUG
    finally:
        log.setLevel(before)


def test_off_windows_the_dpi_step_does_nothing(tool):
    assert tool._dpi_like_the_bot() == "not Windows"


def test_on_windows_the_dpi_step_sets_it_the_bots_way_and_reads_it_back(tool, monkeypatch):
    import ctypes
    import types

    calls = []

    def get_awareness(process, ref):
        calls.append(("get", process))
        ref._obj.value = 2
        return 0
    shcore = types.SimpleNamespace(SetProcessDpiAwareness=lambda level: calls.append(("set", level)) or 0,
                                   GetProcessDpiAwareness=get_awareness)
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(ctypes, "windll", types.SimpleNamespace(shcore=shcore, user32=types.SimpleNamespace()),
                        raising=False)
    assert tool._dpi_like_the_bot() == "per-monitor aware"
    assert calls == [("set", 2), ("get", None)]                             # set first (as desktop.py does), then read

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
    monkeypatch.setattr(module, "WeChatWindowController", lambda: object())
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


def test_a_try_that_stops_exits_1_and_says_why_without_the_name(tool, capsys):
    failed = {"ok": False, "reason": "not_found",
              "message": "在「发起群聊」里没搜到「小美测试」，没有建群：看看这个微信号的通讯录里是不是叫这个名字"}
    with pytest.raises(SystemExit) as stop:
        tool.run(failed, "--group-try", "小美", "小美测试")                 # one name inside the other: the longer first
    assert stop.value.code == 1
    out = capsys.readouterr().out
    assert "Result: ok=False, reason=not_found | 在「发起群聊」里没搜到「成员2」，没有建群" in out
    assert "小美" not in out

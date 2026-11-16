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


def test_a_try_keeps_every_picture_it_read_on_this_pc_and_prints_only_the_folder(tool, capsys, monkeypatch, tmp_path):
    """Four real-PC rounds were read from the rows' shapes alone (2026-11-14 to 11-16): a try now keeps each picture
    the OCR read (and the one read again with the green drawn dark) in data/group-try/<time>/ for a person to look at.
    The pictures show names: only the folder is printed."""
    from PIL import Image

    class Engine:
        def __init__(self, window=None):
            self.last_image, self.calls = None, []

        def capture(self, hwnd=None):
            self.calls.append(("capture", hwnd))
            self.last_image = Image.new("RGB", (4, 3), (255, 255, 255))
            return [{"t": "搜索"}]

        def again(self, change):
            self.calls.append("again")
            change(self.last_image)
            return [{"t": "小美测试"}]

    seen = {}

    class Manager(FakeManager):
        def create_group(self, members, *, dry_run=False):
            ocr = seen["ocr"]
            assert ocr.capture(hwnd=77) == [{"t": "搜索"}] and ocr.capture() == [{"t": "搜索"}]
            assert ocr.again(lambda picture: Image.new("RGB", picture.size, (0, 0, 0))) == [{"t": "小美测试"}]
            assert ocr.last_image.size == (4, 3)                           # (what the engine has, the manager sees)
            return super().create_group(members, dry_run=dry_run)

    manager = Manager({"ok": True, "dry_run": True, "done_read": True, "message": "试过了"})
    folder = tmp_path / "group-try" / "20261116-120000"
    monkeypatch.setattr(tool, "WindowsOcrEngine", Engine)
    monkeypatch.setattr(tool, "_pictures_folder", lambda: folder)
    monkeypatch.setattr(tool, "FriendManager", lambda **kwargs: seen.update(ocr=kwargs["ocr_engine"]) or manager)
    monkeypatch.setattr(sys, "argv", ["friend_admin.py", "--group-try", "老板测试", "小美测试"])
    tool.main()
    assert sorted(p.name for p in folder.iterdir()) == ["01.png", "02-dark.png", "02.png"]
    with Image.open(folder / "02-dark.png") as dark, Image.open(folder / "02.png") as plain:
        assert dark.getpixel((0, 0)) == (0, 0, 0) and plain.getpixel((0, 0)) == (255, 255, 255)
    assert seen["ocr"]._engine.calls == [("capture", 77), ("capture", None), "again"]
    out = capsys.readouterr().out
    assert f"Pictures of each step (2 read; they show contacts' names, keep them on this PC): {folder}" in out
    assert "老板测试" not in out and "小美测试" not in out


def test_other_commands_keep_no_picture(tool, monkeypatch):
    class Engine:
        def __init__(self, window=None):
            pass

    seen = {}
    monkeypatch.setattr(tool, "WindowsOcrEngine", Engine)
    monkeypatch.setattr(tool, "_pictures_folder", lambda: pytest.fail("no folder for anything but a try"))
    monkeypatch.setattr(tool, "FriendManager", lambda **kwargs: seen.update(kwargs) or FakeManager({}))
    monkeypatch.setattr(sys, "argv", ["friend_admin.py"])
    tool.main()
    assert isinstance(seen["ocr_engine"], Engine)


def test_a_picture_that_cannot_be_kept_only_says_so(tool, capsys, tmp_path):
    from PIL import Image

    class Engine:
        last_image = Image.new("RGB", (2, 2))

        def capture(self):
            return []

    blocked = tmp_path / "a-file"
    blocked.write_text("x")
    keeper = tool._KeepPictures(Engine(), blocked / "inside")
    assert keeper.capture() == [] and keeper.count == 1
    assert "(the picture 01.png was not kept: " in capsys.readouterr().out


def test_the_pictures_of_five_runs_are_kept(tool, tmp_path):
    root = tmp_path / "group-try"
    for name in ("20261114-100000", "20261114-110000", "20261115-090000", "20261115-100000", "20261116-080000",
                 "20261116-090000"):
        (root / name).mkdir(parents=True)
        (root / name / "01.png").write_text("x")
    (root / "notes.txt").write_text("x")
    new = tool._pictures_folder(root, now=0)
    assert new.parent == root and not new.exists()
    assert sorted(p.name for p in root.iterdir() if p.is_dir()) == ["20261115-090000", "20261115-100000",
                                                                    "20261116-080000", "20261116-090000"]
    assert (root / "notes.txt").exists()
    assert tool._pictures_folder(tmp_path / "nothing-yet", now=0).parent == tmp_path / "nothing-yet"

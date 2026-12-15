"""Windows 控制台的快速编辑：入口启动时关掉（src/agent/console.py）。Windows 的调用用替身。"""
import sys
import types

from src.agent import console


class Kernel:
    def __init__(self, mode=0x1F7, has_console=True, fail=False):
        self.mode, self.has_console, self.fail, self.set_to = mode, has_console, fail, None

    def GetStdHandle(self, which):
        assert which == console.STD_INPUT_HANDLE
        return 7

    def GetConsoleMode(self, handle, ref):
        if self.fail:
            raise OSError("boom")
        if not self.has_console:
            return 0
        ref._obj.value = self.mode
        return 1

    def SetConsoleMode(self, handle, mode):
        self.set_to = mode
        return 1


def _windows(monkeypatch, kernel):
    import ctypes
    monkeypatch.setattr(sys, "platform", "win32")
    monkeypatch.setattr(ctypes, "windll", types.SimpleNamespace(kernel32=kernel), raising=False)


def test_not_windows_does_nothing(monkeypatch):
    monkeypatch.setattr(sys, "platform", "darwin")
    assert console.no_quick_edit() is False


def test_quick_edit_bit_is_cleared_and_the_rest_kept(monkeypatch):
    kernel = Kernel(mode=0x1F7)
    _windows(monkeypatch, kernel)
    assert console.no_quick_edit() is True
    assert kernel.set_to & console.ENABLE_QUICK_EDIT_MODE == 0
    assert kernel.set_to & console.ENABLE_EXTENDED_FLAGS
    assert kernel.set_to | console.ENABLE_QUICK_EDIT_MODE == 0x1F7 | console.ENABLE_EXTENDED_FLAGS


def test_no_console_and_errors_never_stop_the_start(monkeypatch):
    kernel = Kernel(has_console=False)
    _windows(monkeypatch, kernel)
    assert console.no_quick_edit() is False and kernel.set_to is None
    _windows(monkeypatch, Kernel(fail=True))
    assert console.no_quick_edit() is False


def test_the_three_doors_switch_it_off():
    from pathlib import Path
    root = Path(__file__).resolve().parents[1]
    for name in ("src/agent/watch.py", "src/live_ops/watch.py", "desktop.py"):
        assert "no_quick_edit()" in (root / name).read_text(encoding="utf-8"), name

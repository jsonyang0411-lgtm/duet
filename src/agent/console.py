"""Windows 控制台的「快速编辑」：在黑窗口里点一下就进入选择状态，进程下一次往窗口打印时一直挂着，直到有人按键。

2026-12-14 生产 PC：助手窗口被点了一下，卡在一行打印上 19 个小时，店主后来发的话都没处理。``no_quick_edit`` 在进程
启动时把这个窗口的快速编辑关掉（只改这个窗口这一次，不动注册表）；不是 Windows、没有控制台、调用失败都什么都不做。
"""
from __future__ import annotations

import sys

STD_INPUT_HANDLE = -10
ENABLE_QUICK_EDIT_MODE = 0x0040
ENABLE_EXTENDED_FLAGS = 0x0080     # (without it SetConsoleMode ignores the quick-edit bit)


def no_quick_edit() -> bool:
    """True when this console's quick-edit mode was switched off (or already was); False when there was nothing to do."""
    if sys.platform != "win32":
        return False
    try:
        import ctypes

        kernel32 = ctypes.windll.kernel32
        handle = kernel32.GetStdHandle(STD_INPUT_HANDLE)
        mode = ctypes.c_uint32()
        if not kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
            return False                                   # (no console: output goes to a file or a pipe)
        wanted = (mode.value & ~ENABLE_QUICK_EDIT_MODE) | ENABLE_EXTENDED_FLAGS
        return bool(kernel32.SetConsoleMode(handle, wanted))
    except Exception:                                      # (never a reason not to start)
        return False

"""跨平台离线测试用的文件系统约定。"""

import os

import pytest

# Windows stat 只反映只读属性，不能用它证明 NTFS ACL。POSIX 仍要求仅属主可访问。
FILE_MODE = 0o666 if os.name == "nt" else 0o600
DIR_MODE = 0o777 if os.name == "nt" else 0o700


def make_link(link, target):
    """仅在当前账户确实缺少创建链接的特权时跳过单独的链接用例。"""
    try:
        link.symlink_to(target, target_is_directory=target.is_dir())
    except OSError as exc:
        if getattr(exc, "winerror", None) != 1314:
            raise
        pytest.skip("WinError 1314：当前账户无符号链接特权")

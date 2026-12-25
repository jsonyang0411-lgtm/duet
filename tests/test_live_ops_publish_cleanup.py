"""模拟 Windows 索引器占用临时文件，清理不得改写发布结果。"""
import json
import os
from pathlib import Path

import pytest

from src.live_ops.recap_archive import _publish
from test_live_ops_engine import clock, engine, fake  # noqa: F401


@pytest.fixture
def busy_tmp(monkeypatch):
    unlink = os.unlink
    blocked = []

    def remove(file, *args, **kwargs):
        if Path(file).suffix == ".tmp":
            blocked.append(Path(file))
            raise PermissionError("临时文件正被占用")
        return unlink(file, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(os, "unlink", remove)
        yield blocked


def test_plan_id_is_final_after_link(engine, busy_tmp):
    plan = {"action": "heat_start"}
    assert engine._save_new_plan(plan) == "Q1"
    assert len(busy_tmp) == 1
    assert json.loads((engine.plans_dir / "Q1.json").read_text(encoding="utf-8")) == plan
    assert engine._save_new_plan({"action": "heat_start"}) == "Q2"


def test_archive_keeps_first_receipt(tmp_path, busy_tmp):
    path = tmp_path / "report.md"
    _publish(path, b"first", exclusive=True)
    assert len(busy_tmp) == 1
    with pytest.raises(FileExistsError):
        _publish(path, b"second", exclusive=True)
    assert path.read_bytes() == b"first"


@pytest.mark.parametrize("publish_plan", [True, False])
def test_publish_failure_survives_cleanup_error(engine, tmp_path, busy_tmp, monkeypatch, publish_plan):
    def fail(*args):
        raise OSError("模拟创建链接失败")

    monkeypatch.setattr(os, "link", fail)
    with pytest.raises(OSError, match="模拟创建链接失败"):
        if publish_plan:
            engine._save_new_plan({"action": "heat_start"})
        else:
            _publish(tmp_path / "report.md", b"content", exclusive=True)
    assert len(busy_tmp) == 1
    assert not list(engine.plans_dir.glob("Q*.json")) and not (tmp_path / "report.md").exists()

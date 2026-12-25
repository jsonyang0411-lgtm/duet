"""The same local data through the CLI, normal agent and replay transport."""
import dataclasses
import json
import os
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from src.agent import assist, settings
from src.agent.base import Ctx, Registry
from src.agent.tools import assist_tools
from tools.assistant import product_catalog as catalog


def write(path, n=12, prefix="细绒"):
    items = [{"id": str(5000 + i), "title": f"{prefix} 测试帽{i} UID: demo_user 13800138000",
              "price": "315", "skus": [{"id": str(i), "code": f"A7260727{i:03}A-F"}]} for i in range(n)]
    items.append({"id": "other", "title": "黄帽", "skus": [{"id": "x", "code": "DEMO202607270023A-F"}]})
    path.write_text(json.dumps({"synced_at": n, "platforms": {
        "dy": {"items": items}, "tb": {"items": items[:1]}}}, ensure_ascii=False), encoding="utf-8")


@pytest.fixture
def local(tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    path = tmp_path / "业务" / "kb" / "products.json"
    path.parent.mkdir(parents=True)
    write(path)
    config = tmp_path / "config.json"
    config.write_text(json.dumps({"prm_workspace": str(path.parents[1]), "agent": {"read_cache_sec": 0}}))
    opt = settings.load()
    settings.prepare(opt)
    reg = Registry()
    assist_tools.register(reg, opt)
    def call(args, enabled=True):
        cfg = dataclasses.replace(opt, inprocess_catalog=enabled)
        return reg.call(Ctx(settings=cfg, session="local", workspace=cfg.workspace), "products", args)
    return call, path


def test_cli_and_memory_are_identical(local):
    call, path = local
    for args in [{"query": "DEMO202607270001A-F"}, {"query": "A7260727023"},
                 {"query": "细绒 帽", "shop": "tb"}, {"query": "5000"}, {"query": "蓝帽"},
                 {"query": "A7260727", "limit": "3"}]:
        result = call(args)
        assert not result.error and result == call(args, False)
        assert "demo_user" not in result.text and "13800138000" not in result.text
    path.unlink()
    missing = call({"query": "黄帽"})
    assert missing == call({"query": "黄帽"}, False)
    assert missing.error and missing.text == catalog.MISSING


def test_ten_queries_use_one_snapshot_and_zero_subprocesses(local, monkeypatch):
    call, path = local
    args = {"queries": [f"A7260727{i:03}A-F" for i in range(10)]}
    launches = []
    real = subprocess.run
    def record(*a, **kw):
        launches.append(a[0])
        return real(*a, **kw)
    monkeypatch.setattr(subprocess, "run", record)
    start = time.perf_counter()
    old = call(args, False)
    old_ms = (time.perf_counter() - start) * 1000
    assert len(launches) == 10
    launches.clear()
    reads = []
    read = Path.read_text
    def counted(self, *a, **kw):
        if self == path:
            reads.append(self)
        return read(self, *a, **kw)
    monkeypatch.setattr(Path, "read_text", counted)
    start = time.perf_counter()
    new = call(args)
    print(f"10 products CLI {old_ms:.2f}ms, in process {(time.perf_counter() - start)*1000:.2f}ms")
    assert not new.error and new == old
    assert len(json.loads(new.text)["results"]) == 10
    assert not call({"query": "细绒"}).error
    with ThreadPoolExecutor(max_workers=4) as pool:
        assert all(x == new for x in pool.map(call, [args] * 8))
    assert reads == [path] and not launches


def test_invalidation_and_no_mutation_on_truncation(local):
    call, path = local
    write(path, 300, "长" * 650)
    assert "…没列的" in call({"query": "长", "limit": 30}).text
    assert len(catalog.search_products(catalog.load_catalog(path.parents[1]), "长")) == 301
    stamp = path.stat().st_mtime_ns
    write(path, 300, "新" * 650)
    os.utime(path, ns=(stamp + 2000000000,) * 2)
    assert json.loads(call({"query": "新", "limit": 1}).text)["found"]
    assert not json.loads(call({"query": "长"}).text)["found"]
    path.write_text("broken")
    assert call({"query": "新"}).error
    write(path)
    assert json.loads(call({"query": "黄帽"}).text)["found"]


def test_replay_and_settings(local, monkeypatch):
    call, path = local
    monkeypatch.setattr(assist, "run", lambda *a, **kw: (0, '{"replay": true}', ""))
    assert json.loads(call({"query": "黄帽"}).text) == {"replay": True}
    (path.parents[2] / "config.json").write_text('{"agent":{"inprocess_catalog":1}}')
    with pytest.raises(settings.SettingsError, match="inprocess_catalog"):
        settings.load()

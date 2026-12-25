"""Offline kit, private pipes, physical JPEGs and isolated assist.py subprocesses."""
from __future__ import annotations

import dataclasses
import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from src.agent import assist, hat_daemon as manager, settings
from src.agent.base import Ctx, Registry
from src.agent.filelock import oscompat
from src.agent.kinds import OrderKind
from src.agent.tools import assist_tools
from tools.assistant import hat_daemon, hat_refresh as store, hat_runtime
from tools.claude_relay import draft_context

from test_agent_writes_real_assist import fake_platform_intervals  # noqa: F401
from test_assistant_tool import ACCOUNT, CODE_A, CODE_B, pc, tool, write_spec  # noqa: F401
from test_assistant_returns import her_pages
from test_agent_hat_photos import product, entry

Image = pytest.importorskip("PIL.Image")

KIT = r'''
import json, os, sys, time
from pathlib import Path
from types import SimpleNamespace
from PIL import Image, ImageFont

root = Path(__file__).resolve().parent
daemon = "--daemon" in sys.argv
def event(name):
    with (root / "events").open("a") as file:
        print(name, file=file)
if daemon:
    os.write(1, b"library writes to stdout directly\n")
    if (root / "late-import").exists():
        # The host keeps stdin open until it gets a reply. Import a native
        # module only after the reader has gone back to waiting for input.
        time.sleep(.1)
        import sqlite3
        event("native")
    if (root / "hang").exists():
        event("hung")
        time.sleep(75)
    if (root / "crash").exists():
        os._exit(4)
def tile(path, size):
    with Image.open(path) as im:
        return im.copy()
def font(size):
    return ImageFont.load_default()
def save(im, prefix, out):
    Path(out).mkdir(exist_ok=True)
    path = Path(out) / (prefix + "-1.jpg")
    im.save(path)
    event(prefix)
    return path
def load_index():
    event("index")
    return json.loads((H.DIR / "entries.json").read_text()), [], []
def second_index():
    event("vectors2")
    return {}
def second_embedders():
    event("models2")
    return {}
def load_colours(ents):
    event("colours")
    return {}
class Embedder:
    def __init__(self):
        event("model")
class HatColour:
    def __init__(self):
        event("mask")
    def __call__(self, images):
        event("colour")
        return [1]
H = SimpleNamespace(DIR=root, load_catalogue=lambda: ({}, {}), style_of=lambda *a: None,
                    Embedder=Embedder, HatColour=HatColour, local_path=str)
def entry_scores(photo, ents, views, vecs, emb, mode="blend", parts=None):
    event("inference")
    if daemon and (root / "publish").exists():
        folder = root / ".webot-v2"
        value = (root / "publish").read_text()
        (folder / "current").write_text(json.dumps(value))
        (folder / "state.json").write_text(json.dumps(dict(generation=value, success=time.time(), full=time.time())))
    second_index()
    second_embedders()
    return [2.8]
def ranked(scores, ents):
    event("rank")
    first = ents[0]
    return [dict(family=first["style"], name="hat", score=scores[0],
                 colours=[dict(style=first["style"], colour="navy", own=True, codes=first["codes"])])]
def by_colour(hats, colours, colour):
    hats[0]["colours"][0]["de"] = colour
def cmd_match_json(a):
    assert a.no_stock
    if daemon:
        print("kit warning on stdout")
    items = []
    ents, views, vecs = load_index()
    emb, hc, colours = H.Embedder(), H.HatColour(), load_colours(ents)
    for photo in a.photo:
        hats = ranked(entry_scores(photo, ents, views, vecs, emb), ents)[:a.top]
        with Image.open(photo) as im:
            by_colour(hats, colours, hc([im])[0])
            path = save(im, "match", a.out)
        items.append(dict(photo=photo, hats=hats, sheet=str(path)))
    print(json.dumps(dict(version=1, photos=items, top=a.top, stock=False)))
    return 0
def main():
    args = sys.argv
    return cmd_match_json(SimpleNamespace(no_stock=True, out=args[-1], photo=args[2:args.index("--top")],
                                         top=int(args[args.index("--top") + 1])))
'''


def mark(root, generation, **extra):
    store.atomic(root / store.V2 / "state.json", dict(generation=generation.name, success=time.time(),
                                                   full=time.time(), **extra))


def build(root):
    root.mkdir(exist_ok=True)
    (root / store.V2).mkdir()
    for name in store.V2_BASE:
        (root / name).write_bytes(b"{}")
    (root / "hat_match.py").write_text(KIT, encoding="utf-8")
    store.atomic(root / "config.json", dict(sure=dict(score=1, lead=.01)))
    product(root / "sku.jpg")
    product(root / "other.jpg", "maroon")
    rows = [entry(root / "sku.jpg", [CODE_A]), entry(root / "sku.jpg", [], "main"),
            entry(root / "other.jpg", [CODE_B], style="HAT2"), entry(root / "other.jpg", [], "main", style="HAT2")]
    store.atomic(root / "entries.json", rows)
    mark(root, root)
    for n in range(5):
        product(root / f"source-{n}.jpg", (10, n * 35 + 60, 25))
    return root


def publish(root, name):
    generation = root / store.V2 / name
    generation.mkdir()
    for part in store.V2_FILES:
        shutil.copy(root / part, generation / part)
    rows = store.read(generation / "entries.json")
    rows[0]["codes"] = ["NEW-M"]
    store.atomic(generation / "entries.json", rows)
    store.atomic(generation / "manifest.json", dict(base=store.stamp(root, store.V2_BASE),
                                                   files=store.stamp(generation, store.V2_FILES)))
    store.atomic(root / store.V2 / "current", name)
    mark(root, generation)
    return generation


def command(root, lookup=True):
    opts = draft_context.options({})
    opts.update(hat_index=root, hat_python=sys.executable, sku_lookup=lookup)
    return store.command(opts, os.environ, auto=False)


def ask(child, args, lookup=True):
    cmd = command(child.root, lookup)
    result = child.request(cmd[4], json.loads(cmd[5]), args, 15)
    assert result is not None
    return result


def events(root, name):
    return (root / "events").read_text().splitlines().count(name)


def matching(root, n=0):
    return ["match", str(root / f"source-{n}.jpg"), "--top", "5", "--no-stock", "--json", "--out", str(root)]


def sheet(root, name="source-0.jpg", *codes):
    return ["sheet", *[str(root / name) + "=" + code for code in (codes or [CODE_A])], "--json", "--out", str(root)]


@pytest.fixture
def client(tmp_path):
    child = hat_daemon.HatDaemon(sys.executable, build(tmp_path / "mock kit"))
    yield child
    child.close()


def test_five_photos_reuse_all_models_and_repeat_sheet_equals_cold_byte_for_byte(client):
    root = client.root
    for i in range(5):
        result = ask(client, matching(root, i))
    for event in ("index", "model", "mask", "colours", "models2", "vectors2"):
        assert events(root, event) == 1
    shutil.copy(root / "source-4.jpg", root / "retained.jpg")
    args = sheet(root, "retained.jpg", CODE_A, CODE_B)
    rendered = ask(client, args)
    image = Path(rendered["sheet"]).read_bytes()
    assert rendered["rows"][0]["ok"] and not rendered["rows"][1]["ok"]
    assert all(events(root, name) == 5 for name in ("inference", "rank", "colour"))
    env = dict(os.environ, PYTHONUTF8="1", HAT_NO_JST="1")
    cold = json.loads(subprocess.check_output(command(root) + matching(root, 4), cwd=root, env=env))
    assert cold == result
    assert json.loads(subprocess.check_output(command(root) + args, cwd=root, env=env)) == rendered
    assert Path(rendered["sheet"]).read_bytes() == image


def test_same_file_replaced_lru_eviction_and_concurrent_clients(tmp_path):
    root = build(tmp_path)
    child = hat_daemon.HatDaemon(sys.executable, root, cache_max=2)
    try:
        with ThreadPoolExecutor(max_workers=3) as threads:
            results = list(threads.map(lambda n: ask(child, matching(root, n)), (0, 0, 0)))
        assert results[0] == results[1] == results[2]
        assert events(root, "inference") == events(root, "rank") == 1
        for n in (1, 0, 2, 1):
            ask(child, matching(root, n))
        assert events(root, "inference") == 4
        p = root / "source-1.jpg"
        old = p.stat()
        shutil.copy(root / "source-0.jpg", p)
        os.utime(p, ns=(old.st_atime_ns, old.st_mtime_ns))
        ask(child, matching(root, 1))
        assert events(root, "inference") == 5
    finally:
        child.close()


def test_generation_switch_file_change_staleness_and_review_rechecked(client):
    root = client.root
    assert ask(client, sheet(root))["rows"][0]["ok"]
    mark(root, root, review=["HAT1"])
    assert "尚未更新" in ask(client, sheet(root))["rows"][0]["note"]
    mark(root, root, error="failed")
    assert not ask(client, sheet(root))["rows"][0]["ok"]
    mark(root, root)
    assert events(root, "model") == 1
    for count, part in enumerate(("styles.json", "skus.json", "entries.json"), 2):
        p = root / part
        stamp = p.stat().st_mtime_ns + 1_000_000_000
        os.utime(p, ns=(stamp, stamp))
        assert ask(client, sheet(root))["rows"][0]["ok"]
        assert events(root, "model") == count
    old = command(root)
    publish(root, "gen-12345678")
    assert not ask(client, sheet(root))["rows"][0]["ok"]
    assert ask(client, sheet(root, "source-0.jpg", "NEW-M"))["rows"][0]["ok"]
    assert events(root, "model") == 5
    assert client.request(old[4], json.loads(old[5]), sheet(root), 5) is None


def test_sku_mismatch_shared_sizes_and_replaced_sku_file(client):
    root = client.root
    assert "不符" in ask(client, sheet(root, "other.jpg"))["rows"][0]["note"]
    # Same catalogue, photo replaced in place: evidence must be recomputed.
    shutil.copy(root / "sku.jpg", root / "other.jpg")
    row = ask(client, sheet(root, "sku.jpg"))["rows"][0]
    assert not row["ok"] and "多个编码" in row["note"] and CODE_B in row["note"]
    rows = store.read(root / "entries.json")
    rows[0]["codes"].append("OTHER-L")
    store.atomic(root / "entries.json", rows)
    row = ask(client, sheet(root))["rows"][0]
    assert not row["ok"] and "确认尺码" in row["note"]


def test_windows_reader_only_reads_available_bytes_and_reassembles_unicode():
    line = '{"photo":"墨蓝色.png"}\n'.encode()
    first = b"x" * 70000 + b"\n"
    parts = [first, line[:11], line[11:] + line + b"unfinished"]
    reads = []

    class Pipe:
        def PeekNamedPipe(self, handle, size):
            assert (handle, size) == (91, 0)
            return len(parts[0]) if parts else 0, 0

        def ReadFile(self, handle, size):
            assert handle == 91 and 0 < size <= min(len(parts[0]), 65536)
            reads.append(size)
            data = parts[0][:size]
            parts[0] = parts[0][size:]
            if not parts[0]:
                parts.pop(0)
            return data, 0

    class Stop(threading.Event):
        def wait(self, timeout):
            assert timeout > 0 and not parts
            self.set()  # No data: wait for shutdown without a blocking read.

    stop = Stop()
    assert list(hat_runtime._windows_lines(Pipe(), 91, stop)) == [first, line, line]
    assert reads[0] == 65536 and stop.is_set()


def test_windows_reader_waits_between_requests_and_discards_partial_eof():
    writes = iter([b"one\n", b"", b"two\npartial", None])
    stop = threading.Event()

    class Pipe:
        def PeekNamedPipe(self, handle, size):
            self.block = next(writes)
            return len(self.block) if self.block is not None else 1, 0

        def ReadFile(self, handle, size):
            assert size > 0
            return self.block or b"", 0

    assert list(hat_runtime._windows_lines(Pipe(), 7, stop)) == [b"one\n", b"two\n"]


def test_native_import_with_open_parent_and_large_request(client):
    root = client.root
    (root / "late-import").touch()
    cmd = command(root)
    opts = dict(json.loads(cmd[5]), padding="蓝色" * 16000)
    result = client.request(cmd[4], opts, matching(root), 15)
    assert result and events(root, "native") == 1
    proc = client.proc
    assert not proc.stdin.closed and proc.poll() is None
    assert ask(client, matching(root)) == result
    assert client.proc is proc and events(root, "native") == 1


def test_idle_restarts_and_eof_exits(client):
    client.idle_sec = .2
    ask(client, matching(client.root))
    first = client.proc
    deadline = time.monotonic() + 5
    while first.returncode is None and time.monotonic() < deadline:
        time.sleep(.01)
    assert first.returncode == 0  # already reaped, without a caller polling
    client.idle_sec = 600
    ask(client, matching(client.root))
    assert client.proc is not first
    client.proc.stdin.close()
    assert client.proc.wait(timeout=5) == 0


@pytest.mark.parametrize("bad", [b"warning", b'{"id":99,"result":{"photos":[]}}', b'{"id":1,"result":null}',
                                 b'{"id":1,"result":{"photos":[{"photo":"old.jpg","hats":[]}]}}'])
def test_corrupt_wire_is_killed_before_reuse(client, monkeypatch, bad):
    path = client.root / "bad.py"
    path.write_text("import sys, time\nsys.stdin.readline()\nprint(" + repr(bad.decode()) + ", flush=True)\ntime.sleep(60)")
    monkeypatch.setattr(hat_daemon, "RUNTIME", path)
    assert client.request(client.root, {}, matching(client.root), 5) is None
    assert client.proc is None


@pytest.fixture
def live(pc, monkeypatch):
    build(pc.index)
    shutil.copy(pc.index / "source-0.jpg", pc.ws / "图片" / "1.jpg")
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(pc.home))
    try:
        original = settings.load()
        assert original.hat_daemon["enabled"] is False
        yield dataclasses.replace(original, workspace=pc.ws, hat_daemon={**original.hat_daemon, "enabled": True})
    finally:
        manager.close_all()


@pytest.mark.parametrize("fault", ["hang", "crash"])
def test_agent_kill_tree_and_single_process_fallback(pc, live, monkeypatch, fault):
    (pc.index / fault).touch()
    request, stop = hat_daemon.HatDaemon.request, oscompat().kill_tree
    killed = []

    def kill_tree(proc):
        killed.append(proc.pid)
        stop(proc)
    monkeypatch.setattr(oscompat(), "kill_tree", kill_tree)
    monkeypatch.setattr(hat_daemon.HatDaemon, "request", lambda self, gen, opts, args, timeout:
                        request(self, gen, opts, args, .5))
    rc, out, err = assist.run(live, pc.ws, ["match", "图片/1.jpg"], timeout=15)
    assert rc == 0 and CODE_A in out, (out, err)
    assert events(pc.index, "inference") == 1
    assert len(manager._clients) == 1 and next(iter(manager._clients.values())).proc is None
    if fault == "hang":
        assert len(killed) == 1


def test_agent_tools_preview_and_return_share_one_process(pc, live, fake_platform_intervals):
    registry = Registry()
    assist_tools.register(registry, live)
    ctx = Ctx(settings=live, session="test", workspace=pc.ws, turn=1, known={ACCOUNT})
    asset = "图片/1.jpg"
    for tool_name, params in (("hat_match", dict(pictures=[asset])),
                              ("compare_sheet", dict(pairs=[dict(picture=asset, code=CODE_A)]))):
        result = registry.call(ctx, tool_name, params)
        assert not result.error and result.images, result.text
    spec = write_spec(pc)
    preview = OrderKind(live).preview(dict(action="jst.sample_order", creator=ACCOUNT, spec=spec,
                                          spec_sha256=hashlib.sha256((pc.ws / spec).read_bytes()).hexdigest()))
    assert preview.ok and preview.images and preview.payload["fingerprint"], preview.problems
    pc.node.rules(her_pages())
    result = registry.call(ctx, "return_match", dict(creators=[ACCOUNT], pictures=[asset]))
    assert not result.error and CODE_A in result.text, result.text
    assert len(manager._clients) == 1
    assert events(pc.index, "model") == events(pc.index, "inference") == events(pc.index, "colour") == 1
    assert events(pc.index, "match") == 2 and events(pc.index, "sheet") == 3
    assert all("--execute" not in c["argv"] for c in pc.node.calls())
    # The offline comparison in the sample preview and the other two sheets cost no JST reads.
    assert len(store.read(pc.home / "assistant" / "reads.json")["at"]) == len(pc.node.calls())
    process = next(iter(manager._clients.values())).proc
    manager.close_all()
    assert process.poll() == 0 and not manager._clients


def test_disabled_preserves_single_shot_and_create_never_inherits_pipe(pc, live):
    assert live.hat_daemon == dict(enabled=True, cache_max=64, idle_sec=600)
    disabled = dataclasses.replace(live, hat_daemon={"enabled": False})
    for _ in range(2):
        assert assist.run(disabled, pc.ws, ["match", "图片/1.jpg"])[0] == 0
    assert events(pc.index, "model") == 2 and not manager._clients
    with manager.bridge(live, ["create"], {}, 10) as channel:
        assert channel == {}


@pytest.mark.parametrize("enabled", [True, False])
def test_local_sheet_still_works_with_full_legacy_read_budget(pc, live, enabled):
    path = pc.home / "assistant" / "reads.json"
    path.parent.mkdir(exist_ok=True)
    store.atomic(path, {"at": [time.time()] * 30})
    before = path.read_bytes()
    settings = live if enabled else dataclasses.replace(live, hat_daemon={"enabled": False})
    rc, out, err = assist.run(settings, pc.ws, ["sheet", "图片/1.jpg=" + CODE_A])
    assert not rc and CODE_A in out, (out, err)
    assert not pc.node.calls() and path.read_bytes() == before


@pytest.mark.parametrize("change", [None, False, {"enabled": 1}, {"idle_sec": 0}, {"cache_max": -1}, {"typo": 10}])
def test_invalid_configuration(pc, monkeypatch, change):
    path = pc.home / "config.json"
    store.atomic(path, dict(store.read(path), agent={"hat_daemon": change}))
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(pc.home))
    with pytest.raises(settings.SettingsError, match="hat_daemon"):
        settings.load()


def test_publish_during_ranking_discards_result_and_repins_before_fallback(pc, live):
    folder = pc.index / store.V2
    next_generation = publish(pc.index, "gen-87654321")
    (folder / "current").unlink()
    mark(pc.index, pc.index)
    (pc.index / "publish").write_text(next_generation.name)
    rc, out, err = assist.run(live, pc.ws, ["match", "图片/1.jpg", "--json"])
    assert rc == 0, (out, err)
    assert events(pc.index, "inference") == 2
    assert "NEW-M" in out and CODE_A not in out
    assert next(iter(manager._clients.values())).proc is None


def test_parent_eof_interrupts_a_stuck_request(client):
    root = client.root
    (root / "hang").touch()
    cmd = command(root)
    with ThreadPoolExecutor(max_workers=1) as pool:
        job = pool.submit(client.request, cmd[4], json.loads(cmd[5]), matching(root), 20)
        deadline = time.monotonic() + 10
        while not (root / "events").exists() and time.monotonic() < deadline:
            time.sleep(.01)
        proc = client.proc
        assert proc is not None and proc.poll() is None
        proc.stdin.close()
        assert proc.wait(timeout=5) == 0
        assert job.result(timeout=5) is None
    assert client.proc is None


def test_chat_scope_rechecks_sku_and_keeps_original_detail_gate(pc, live):
    from src.agent import sheetseen
    registry = Registry()
    assist_tools.register(registry, live)
    ctx = Ctx(settings=live, session="test", focus="chat-one", workspace=pc.ws, hat_scope="first")
    asset = "图片/1.jpg"
    picture = pc.ws / asset
    first = registry.call(ctx, "hat_match", {"pictures": [asset]})
    assert first.images and not first.error
    again = registry.call(ctx, "hat_match", {"pictures": [asset]})
    assert not again.images and events(pc.index, "match") == 1
    sheetseen.confirm(live, {sheetseen.file_sha(picture): "MANUAL-M"}, scope="first")
    assert "MANUAL-M" in registry.call(ctx, "hat_match", {"pictures": [asset]}).text
    ctx.focus, ctx.hat_scope = "chat-two", "second"
    mark(pc.index, pc.index, review=["HAT1"])
    retries = []
    ctx.hat_retry = lambda *args, **kw: retries.append(kw["scope"]) or True
    new = registry.call(ctx, "hat_match", {"pictures": [asset]})
    assert new.images and "MANUAL-M" not in new.text and "复核" in new.text
    assert events(pc.index, "match") == 2 and events(pc.index, "inference") == 1
    assert retries == ["second"]
    small = pc.ws / "图片" / "店主-小图.jpg"
    Image.new("RGB", (40, 80), "white").save(small)
    refused = registry.call(ctx, "hat_match", {"pictures": ["图片/店主-小图.jpg"]})
    assert refused.error and "原图细节不足" in refused.text
    assert events(pc.index, "inference") == 1


def test_zero_rank_cache_keeps_models_but_forces_a_new_inference(client):
    client.cache_max = 0
    ask(client, matching(client.root))
    assert ask(client, sheet(client.root))["rows"][0]["ok"]
    assert events(client.root, "inference") == events(client.root, "colour") == 2
    assert events(client.root, "model") == 1


def test_v1_overlay_stamp_and_publication_are_part_of_sheetseen_and_rank_keys(pc, live):
    root = pc.index
    path = root / "hat_match.py"
    path.write_text(KIT.replace("second_index(", "aux_index("), encoding="utf-8")
    folder = root / store.STORE
    generation = folder / "gen-abc"
    generation.mkdir(parents=True)
    for part in store.PARTS:
        shutil.copy(root / part, generation / part)
    store.atomic(generation / "manifest.json", dict(base=store.stamp(root, store.PARTS + ("hatlib.py", "hat_match.py")),
                                                   files=store.stamp(generation, store.PARTS),
                                                   source=store.stamp(root, store.SOURCES)))
    (folder / "current").write_text(generation.name)
    assert store.current(root) == (generation, True)
    version = assist_tools._index_version(live)
    client = hat_daemon.HatDaemon(sys.executable, root)
    try:
        ask(client, matching(root))
        stamp = generation / "entries.json"
        stamp.write_bytes(stamp.read_bytes() + b" ")
        assert store.current(root) == (root, False)
        assert assist_tools._index_version(live) != version
        ask(client, matching(root))
        assert events(root, "model") == 2
    finally:
        client.close()

"""The brain is told what a picture shows (2026-12-08, no switch: a wrong reading fixed; src/prm/plan.py FILE_KEY /
PICTURE_NO / ``_pictures``, tools/claude_relay/plan_stage.py ``caption_content`` / ``read_caption`` / ``with_captions``,
worker.py ``caption_asker`` / ``plan_captions``).

The real case: the brain's model got 「[图片]」 for her side's photo of a table of our hats (the samples going back) and
read it as a choice of styles.  Now the plan's job carries the burst's newest pictures (at most three), the worker asks
the model that already looks at pictures on that PC which of a fixed list each one is (the question first, the picture
after it), all at once within the plan's own time, and puts that one phrase beside 「[图片]」; one late or unreadable is
left out.  The words read off a picture stay.  Every name and line here is made up.
"""

import json
import shutil
import time

import pytest

from test_prm import a_picture  # noqa: F401
from test_prm_plan_on import clock, jobs, make, stop, tick  # noqa: F401
from test_prm_worker import worker  # noqa: F401
from test_prm_tasks_worker import FakeDeepSeek, KEY  # noqa: F401

from src.prm import plan as pl
from src.relay.service import job_meta

CAPTION_KEY = "它是哪一种"
T0 = time.mktime((2026, 12, 8, 15, 43, 0, 0, 0, -1))
PLAN = {"read": "她那边发来样品的图", "reply": "", "actions": [], "ask_admin": "", "sure": "high"}


# ── the bot ──────────────────────────────────────────────────────────────────────────────────────────────────────

def picture(b, tmp_path, n):
    path = tmp_path / f"wechat_pic_{n}.jpg"
    path.write_bytes(b"\xff\xd8\xff fake jpeg %d" % n)
    from unittest.mock import patch
    with patch("src.relay.service.resolve", return_value=(str(path), f"图片-{n}.jpg", "")):
        b.prm.handle(b.msg("[图片]", msg_type=3))


def test_the_plan_job_carries_the_newest_three_pictures_and_says_which_line_is_which(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        for n in range(1, 5):
            picture(b, tmp_path, n)
            b.clock.now += 1
        b.prm.handle(b.msg("老师这些寄回来了"))
        state = json.loads(b.prm.store.meta_value(pl.STATE))
        kept = state["parties"]["1"]["lines"]
        assert [len(x.get(pl.FILE_KEY) or []) for x in kept] == [3, 3, 3, 3, 0]
        tick(b)
        [plan_job] = jobs(b, pl.PLAN_OP)
        files = b.relay.store.files(plan_job["id"])
        assert [f["name"] for f in files] == ["图片-2.jpg", "图片-3.jpg", "图片-4.jpg"]
        lines = plan_job["meta"]["plan"]["lines"]
        assert [x.get(pl.PICTURE_NO) for x in lines] == [None, 1, 2, 3, None]
        assert all(b.relay.file_path(plan_job["id"], f["id"]) for f in files)      # (the worker can fetch them)
        [row] = b.prm.store.plan_rows()
        assert all(pl.PICTURE_NO not in x for x in row["lines"])                  # (the row as before)
    finally:
        stop(b)


def test_a_burst_without_pictures_sends_no_file(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        b.prm.handle(b.msg("老师在吗"))
        tick(b)
        [plan_job] = jobs(b, pl.PLAN_OP)
        assert b.relay.store.files(plan_job["id"]) == []
        assert all(pl.PICTURE_NO not in x for x in plan_job["meta"]["plan"]["lines"])
        assert pl.FILE_KEY not in json.dumps(job_meta(b.relay.store.get(plan_job["id"])), ensure_ascii=False)
    finally:
        stop(b)


# ── the worker ───────────────────────────────────────────────────────────────────────────────────────────────────

def png(path, rgb=(200, 30, 30)):
    from PIL import Image
    Image.new("RGB", (40, 30), rgb).save(path, "PNG")
    return path


class Client:
    """The relay as the worker sees it: the job's files copied from local pictures, heartbeats noted."""

    def __init__(self, sources):
        self.sources = sources
        self.beats = []

    def heartbeat(self, job_id, progress=None):
        self.beats.append(progress)
        return {"cancel": False}

    def download(self, job_id, file_id, dest):
        shutil.copyfile(self.sources[int(file_id)], dest)


def request(**over) -> dict:
    req = {"v": 1, "plan_id": 7, "where": "group",
           "lines": [{"at": T0, "who": "她那边", "text": "[图片]", pl.PICTURE_NO: 1},
                     {"at": T0 + 1, "who": "她那边", "text": "[图片]（图里的字：测试贝雷帽 ¥99）", pl.PICTURE_NO: 2},
                     {"at": T0 + 60, "who": "她那边", "text": "老师这些寄回来了"}],
           "state": {"mode": "copilot"}, "tools": ["sample_order", "return_order", "find_account"], "brand": ""}
    req.update(over)
    return req


@pytest.fixture
def ds(worker, monkeypatch):  # noqa: F811
    from test_prm_plan_worker import PLAN_KEY
    fake = FakeDeepSeek()
    monkeypatch.setattr(worker.task_stage, "ASK_URL", fake.url)
    monkeypatch.setattr(worker.task_stage, "ASK_TIMEOUT_SEC", 1.0)
    monkeypatch.setitem(FakeDeepSeek.KEYS, "plan", PLAN_KEY)
    monkeypatch.setitem(FakeDeepSeek.KEYS, "caption", CAPTION_KEY)
    monkeypatch.setattr(worker.plan_stage, "PLAN_TIMEOUT_SEC", 2.0)
    fake.answers["plan"] = PLAN
    yield fake
    fake.stop()


def lines_of(prompt: str) -> str:
    """The prompt's new lines (【新来的话】: what the captions go beside)."""
    return prompt.split("【新来的话】", 1)[1].split("\n\n", 1)[0]


def settings(tmp_path, tasks=True):
    from test_prm_plan_worker import mac
    ws = tmp_path / "biz"
    (ws / "kb").mkdir(parents=True, exist_ok=True)
    return mac(tmp_path, ws, **({"tasks": {"enabled": True}} if tasks else {}))


def run(worker, s, req, client):  # noqa: F811
    job = {"id": 9, "kind": "prm", "text": "", "meta": {"op": "plan", "party_id": 3, "plan": req},
           "files": [{"id": 1, "name": "图片-1.jpg", "size": 10}, {"id": 2, "name": "图片-2.png", "size": 10}]}
    out = worker.do_job(s, job, client, worker.Stopper(), ("prm",))
    return out, (json.loads(out["text"]) if out.get("ok") else None)


def test_each_picture_gets_one_phrase_beside_it_the_question_first(worker, ds, tmp_path, monkeypatch):  # noqa: F811
    p = worker.plan_stage
    temp = tmp_path / "temp"
    temp.mkdir()
    monkeypatch.setattr(worker, "PLAN_PICTURES_DIR", str(temp))         # (the folder it really uses: checked below)
    ds.answers["caption"] = [{"kind": "好几顶帽子摆在一起的实拍"}, {"kind": "商品页截图"}]
    client = Client({1: png(tmp_path / "a.png"), 2: png(tmp_path / "b.png", (10, 10, 200))})
    s = settings(tmp_path)
    out, answer = run(worker, s, request(), client)
    assert out["ok"] and answer["plan"]["read"] == PLAN["read"]
    caps = ds.of("caption")
    assert len(caps) == 2
    for req in caps:
        content = req["body"]["messages"][0]["content"]
        assert [b["type"] for b in content] == ["text", "image_url"] and content[0]["text"] == p.CAPTION_PROMPT
        assert content[1]["image_url"]["url"].startswith("data:image/jpeg;base64,")
        assert req["body"]["model"] == worker.tasks_settings(s)[0]["model"]              # (「做事」's small model)
    [plan] = ds.of("plan")
    shown = {k for k in ("好几顶帽子摆在一起的实拍", "商品页截图") if f"[图片]（看着是：{k}）" in plan["text"]}
    assert shown == {"好几顶帽子摆在一起的实拍", "商品页截图"}                          # (one each, asked at once)
    assert "（图里的字：测试贝雷帽 ¥99）" in plan["text"]                              # (the words read stay)
    assert list(temp.iterdir()) == []                                  # (the pictures and their folder gone)


def test_each_picture_is_gone_the_moment_it_is_read_and_left_folders_are_swept(worker, ds, tmp_path, monkeypatch):  # noqa
    """Fix round 2026-12-08: a picture of hers is unlinked right after it was read (even when its folder could not be
    removed); a folder a killed worker left is swept at the worker's start (older than an hour only)."""
    import os
    temp = tmp_path / "temp"
    temp.mkdir()
    monkeypatch.setattr(worker, "PLAN_PICTURES_DIR", str(temp))
    monkeypatch.setattr(worker.shutil, "rmtree", lambda *a, **kw: None)          # (the folder left on purpose)
    ds.answers["caption"] = [{"kind": "商品页截图"}]
    run(worker, settings(tmp_path), request(), Client({1: png(tmp_path / "a.png"), 2: png(tmp_path / "b.png")}))
    [folder] = list(temp.iterdir())
    assert folder.name.startswith(worker.PLAN_PICTURES_PREFIX) and list(folder.iterdir()) == []
    monkeypatch.undo()
    monkeypatch.setattr(worker, "PLAN_PICTURES_DIR", str(temp))
    fresh = temp / (worker.PLAN_PICTURES_PREFIX + "fresh")
    fresh.mkdir()
    old = time.time() - worker.PLAN_PICTURES_STALE_SEC - 60
    os.utime(folder, (old, old))
    (temp / "someone-else").mkdir()
    assert worker.sweep_plan_pictures() == 1
    assert sorted(p.name for p in temp.iterdir()) == sorted([fresh.name, "someone-else"])
    source = (worker.PLAN_STAGE_FILE.parent / "worker.py").read_text(encoding="utf-8")
    assert "    flush_outbox(client, stopper)\n    sweep_plan_pictures()" in source           # (at the start of serve)


def test_a_late_or_unreadable_phrase_is_left_out_and_the_plan_goes_on(worker, ds, tmp_path, monkeypatch):  # noqa
    monkeypatch.setattr(worker.plan_stage, "CAPTION_BUDGET_SEC", 1.5)
    ds.answers["caption"] = ["slow"]
    client = Client({1: png(tmp_path / "a.png"), 2: png(tmp_path / "b.png")})
    started = time.monotonic()
    out, answer = run(worker, settings(tmp_path), request(), client)
    assert out["ok"] and answer["plan"]["read"] == PLAN["read"] and time.monotonic() - started < 6
    [plan] = ds.of("plan")
    assert "看着是" not in lines_of(plan["text"])                                     # (the rules say the mark itself)
    ds.requests.clear()
    ds.answers["caption"] = [{"kind": "一张很好看的图"}]                                # (not a kind of the list)
    out, _ = run(worker, settings(tmp_path), request(), client)
    assert out["ok"] and "看着是" not in lines_of(ds.of("plan")[0]["text"])


def test_no_model_that_looks_at_pictures_the_prompt_is_as_before(worker, ds, tmp_path):  # noqa: F811
    client = Client({1: png(tmp_path / "a.png"), 2: png(tmp_path / "b.png")})
    run(worker, settings(tmp_path, tasks=False), request(), client)
    bare = request()
    for line in bare["lines"]:
        line.pop(worker.plan_stage.PICTURE_NO, None)
    run(worker, settings(tmp_path, tasks=False), bare, client)
    first, second = ds.of("plan")
    assert ds.of("caption") == [] and first["text"] == second["text"]                # (byte for byte)


def test_with_captions_and_the_pinned_names(worker):  # noqa: F811
    p = worker.plan_stage
    assert (p.PICTURE_NO, p.PICTURES_MAX) == (pl.PICTURE_NO, pl.PICTURES_MAX) == ("picture", 3)
    assert p.CAPTION_KINDS == ("一顶帽子的照片", "好几顶帽子摆在一起的实拍", "商品页截图", "我们货盘的截图", "快递单或面单",
                               "账号页", "聊天截图", "别的")
    req = request()
    assert p.with_captions(req, {}) is req and p.with_captions(req, {1: "乱写"}) == req
    got = p.with_captions(req, {2: "商品页截图"})
    assert got["lines"][1]["text"] == "[图片]（看着是：商品页截图）（图里的字：测试贝雷帽 ¥99）"
    assert got["lines"][0] == req["lines"][0] and p.caption_pictures(req) == {1: True, 2: True}
    assert p.caption_pictures({"lines": [{"picture": 9}, {"picture": True}, {"picture": "1"}]}) == {}
    assert p.read_caption({"kind": " 账号页 "}) == "账号页" and p.read_caption({"kind": "x"}) is None
    assert p.caption_content("data:x")[0] == {"type": "text", "text": p.CAPTION_PROMPT}


def test_the_caption_steps_run_on_the_system_python(tmp_path):
    import os
    import subprocess
    from test_prm_worker import ROOT
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, json, sys\n"
        f"spec = importlib.util.spec_from_file_location('p', {str(ROOT / 'tools/claude_relay/plan_stage.py')!r})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"req = json.loads({json.dumps(request(), ensure_ascii=True)!r})\n"
        "assert p.caption_pictures(req) == {1: True, 2: True}\n"
        "kind = p.CAPTION_KINDS[2]\n"
        "got = p.with_captions(req, {1: kind})\n"
        "assert got['lines'][0]['text'] == p.PICTURE_MARK + p.CAPTION_NOTE.format(kind=kind)\n"
        "assert p.read_caption({'kind': kind}) == kind and p.caption_content('u')[1]['image_url']['url'] == 'u'\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    run_ = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run_.returncode == 0, run_.stderr
    assert run_.stdout.startswith("ok")


def test_a_plan_job_with_pictures_is_waited_for_the_captions_longer(clock, tmp_path):
    """Fix round 2026-12-08: the worker tells the pictures first (CAPTION_SEC at most), then asks the plan: the bot waits
    PLAN_WAIT_SEC + CAPTION_SEC from when the job was taken; a plan answered 30 s after 8 s of captions still lands,
    one without pictures times out as ever."""
    from test_prm_plan_on import SAMPLE, work
    assert pl.CAPTION_SEC == 8
    b = make(clock, tmp_path)
    try:
        picture(b, tmp_path, 1)
        b.prm.handle(b.msg("老师这个"))
        tick(b)
        plan_job = b.relay.next_job(0, ("prm",))
        assert plan_job["meta"]["op"] == "plan" and plan_job["files"]
        b.clock.now += pl.CAPTION_SEC + 30                                         # (38 s after it was taken)
        b.prm.plan._last = 0.0
        b.prm.tick()
        assert b.prm.store.plan_rows()[0]["state"] == "asked"                     # (still waited for)
        b.finish(plan_job["id"], text=json.dumps({"op": "plan", "v": 1, "plan": {**PLAN, "actions": [SAMPLE]}},
                                                ensure_ascii=False))
        [row] = b.prm.store.plan_rows()
        assert row["state"] == "planned" and row["done"]["fallback"] == ""
        assert work(b)["drafts"][0]["meta"]["plan"]["actions"] == [SAMPLE]
    finally:
        stop(b)
    from test_prm import Clock
    plain = make(Clock(clock.now), tmp_path / "plain")
    try:
        plain.prm.handle(plain.msg("老师在吗"))
        tick(plain)
        plan_job = plain.relay.next_job(0, ("prm",))
        assert not plan_job["files"]
        plain.clock.now += pl.PLAN_WAIT_SEC + 1
        plain.prm.plan._last = 0.0
        plain.prm.tick()
        assert plain.prm.store.plan_rows()[0]["state"] == "failed"
    finally:
        stop(plain)

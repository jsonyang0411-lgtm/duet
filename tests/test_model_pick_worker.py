"""模型比图 (config.json ``draft_context.model_pick``, 2026-11-24), the worker's side (tools/claude_relay/draft_context.py
``pick_photos`` / ``pick_line`` / ``pick_of``, worker.py ``model_pick_settings``).

When the hat index is not sure of a picture of hers, the worker shows DeepSeek her picture with the pictures of the
index's ten closest hats, twice in two orders; its pick is one more line of <photo_matches> and a first guess for the
operators: the gate holds a hat it named, says so, and puts the picture the pick was made from on the left of the held
hats' sheet; 「对过图了」 lets it go as any other.  Off by default: then nothing of it, byte for byte.

A fake HTTP server on 127.0.0.1 stands in for api.deepseek.com (``draft_context.PICK_URL``, a module variable for tests
only): it tells the candidates apart by their colour (every index picture here is one solid colour) and answers as told.
The relay and the PRM service are real (test_prm_worker's), claude a fake (test_prm_platform_worker's), the hat index
test_prm_draft_context_worker's fake hat_match.py, the platform CLIs platform_fakes' FakeNode.  Nothing calls the real
DeepSeek API or any network.  Every name, code, key and picture here is made up.

What these cannot prove: how DeepSeek itself answers (the measured rates are in hat-index-next/REPORT.md, option (d)).
"""

import base64
import http.server
import io
import json
import logging
import os
import re
import subprocess
import sys
import textwrap
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_prm_worker import CREATOR, ROOT, bot, run_one, settings, worker, workspace  # noqa: F401
from test_prm_platform_worker import fake_claude, node  # noqa: F401
from test_prm_draft_context_worker import (CODE_A, CODE_B, CODE_C, FAKE_HAT, HOW, PINK_ORDER, SAMPLE_ORDER,  # noqa: F401
                                           STYLE_1, SURE, block, coded_catalog, confirm, hat, hats, mac,
                                           order_rules, picture_job, prompt_of, repreviewed, text_job)
from test_record_pictures_worker import submit

from platform_fakes import DY_ITEM2, DY_ITEM3, DY_SKU2B, DY_SKU3

Image = pytest.importorskip("PIL.Image")

KEY = "sk-pick" + "fedcba9876543210" * 2         # a made-up key: only ever in the Authorization header
F2 = "ACE7CN202699010002"                         # CODE_C's style (粉色)
F9 = "ACE7CN202699010009"
PER_COLOUR = "A72699018"                          # a hat of one-colour styles (A72699018A / B: hatlib.PER_COLOUR)
FAMILIES = [STYLE_1, F9, F2, "ACE7CN202699010003", "ACE7CN202699010004", "ACE7CN202699010005", PER_COLOUR,
            "ACE7CN202699010007", "ACE7CN202699010008", "ACE7CN202699010010"]
NAMES = {STYLE_1: "测试药盒帽", F9: "测试贝雷帽", F2: "测试渔夫帽"}
SCORES = [1.19, 1.185, 1.10, 1.08, 1.06, 1.04, 1.02, 1.0, 0.98, 0.96]
COLOURS = {STYLE_1: ("驼色", CODE_A, 2.0), F9: ("黑色", "A7269901009A-M", 9.0), F2: ("粉色", CODE_C, 5.0)}
# one solid colour for each picture of the index (the fake server tells the candidates apart by it)
PALETTE = [(220, 40, 40), (40, 200, 40), (40, 40, 220), (230, 230, 40), (220, 40, 220), (40, 220, 220),
           (140, 70, 20), (250, 150, 80), (90, 90, 170), (160, 210, 90), (20, 20, 20), (245, 245, 245),
           (120, 20, 90), (60, 130, 60), (200, 120, 160)]
HERS = [(128, 128, 128), (200, 170, 140), (30, 80, 120), (170, 60, 60), (90, 160, 200), (110, 90, 40),
        (60, 200, 140)]


def jpeg(rgb, size=(400, 400)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", size, rgb).save(buf, "JPEG", quality=95)
    return buf.getvalue()


def ranking(families=FAMILIES):
    """Her picture's ranking: ten hats, the best two close (「没把握（最像的两款分数差不多）」)."""
    out = []
    for n, family in enumerate(families):
        colour = COLOURS.get(family, ("黑色", f"A72699{90 + n:02d}{n:03d}A-M", 9.0))
        out.append(hat(family, NAMES.get(family, f"测试帽{n}"), SCORES[n], colour,
                       *([("深棕", CODE_B, 12.0)] if family == STYLE_1 else [])))
    return out


UNSURE = ranking()


def nearest(rgb, palette):
    return min(range(len(palette)), key=lambda i: sum((a - b) ** 2 for a, b in zip(rgb, palette[i])))


def mean_colour(url: str) -> tuple:
    assert url.startswith("data:image/jpeg;base64,")
    im = Image.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1])))
    small = im.convert("RGB").resize((1, 1))
    return small.getpixel((0, 0)), im.size, im.format


class FakeDeepSeek:
    """chat/completions on 127.0.0.1.  ``picks``: what the n-th request answers, by family (None: pick 0); ``mode``:
    "ok", a status code to answer with, "slow" (sleeps past the client's timeout), "prose" (no JSON), "range" (a pick
    out of range), "garbage" (a body that is no JSON)."""

    def __init__(self, files: dict):
        self.files = files                            # palette index -> (family, kind)
        self.requests: list = []
        self.picks: list = []
        self.mode = "ok"
        fake = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])).decode("utf-8"))
                images = [b["image_url"]["url"] for b in body["messages"][0]["content"] if b["type"] == "image_url"]
                seen = [mean_colour(u) for u in images]
                order = [fake.files[nearest(rgb, PALETTE)] for rgb, _, _ in seen[1:]]
                n = len(fake.requests)
                fake.requests.append({"path": self.path, "auth": self.headers.get("Authorization"),
                                      "type": self.headers.get("Content-Type"), "body": body, "order": order,
                                      "her": nearest(seen[0][0], HERS), "sizes": [s for _, s, _ in seen],
                                      "formats": [f for _, _, f in seen]})
                mode = fake.mode
                try:
                    if mode == "slow":
                        time.sleep(3)
                    if isinstance(mode, int):
                        self.send_response(mode)
                        self.end_headers()
                        self.wfile.write(b'{"error": "boom"}')
                        return
                    if mode == "garbage":
                        out = b"<html>not json</html>"
                    else:
                        want = fake.picks[n] if n < len(fake.picks) else (fake.picks[-1] if fake.picks else None)
                        pick = 0 if want is None else [f for f, _ in order].index(want) + 1
                        content = ("好的，我看是第三个" if mode == "prose" else json.dumps(
                            {"pick": 99 if mode == "range" else pick, "same_colour": True, "sure": True, "why": "像"},
                            ensure_ascii=False))
                        out = json.dumps({"id": "x", "object": "chat.completion", "choices": [
                            {"index": 0, "message": {"role": "assistant", "content": content},
                             "finish_reason": "stop"}], "usage": {"prompt_tokens": 2300, "completion_tokens": 30}},
                            ensure_ascii=False).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(out)))
                    self.end_headers()
                    self.wfile.write(out)
                except (BrokenPipeError, ConnectionResetError):
                    pass                              # (the client gave up: a timeout)

        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.server.daemon_threads = True
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}/chat/completions"

    def stop(self):
        self.server.shutdown()
        self.server.server_close()


def index_files(index: Path) -> dict:
    """entries.json and the pictures of the ten hats (and of an 11th with none), each picture one colour.  The paths are
    another computer's (the index copied from the Mac): they are found under this index's images/.  Returns palette
    index -> (family, kind) for the fake server."""
    (index / "images").mkdir(exist_ok=True)
    entries, files = [], {}
    elsewhere = "/Users/someone/.claude-relay/platform/hat-index/images/"

    def picture(kind, family, **extra):
        n = len(files)
        name = f"{n:02d}-{kind}.jpg"
        (index / "images" / name).write_bytes(jpeg(PALETTE[n]))
        files[n] = (family, kind)
        entries.append({"kind": kind, "style": extra.pop("style", family), "name": NAMES.get(family, "测试帽"),
                        "colour": None, "codes": [], "path": elsewhere + name, **extra})

    for family in (STYLE_1, F9, F2):
        picture("main", family)
    picture("shop", "ACE7CN202699010003")             # (a shop picture first, the main one after: main is taken)
    picture("main", "ACE7CN202699010003")
    picture("shop", "ACE7CN202699010004", styles=["ACE7CN202699010004"])
    picture("shop", "ACE7CN202699010004")             # (two shop pictures: the first)
    picture("sku", "ACE7CN202699010005")              # (only a SKU picture)
    picture("main", PER_COLOUR, style=PER_COLOUR + "B")   # (a one-colour style's main photo: its hat is A72699018)
    for family in FAMILIES[7:]:
        picture("main", family)
    (index / "entries.json").write_text(json.dumps(entries, ensure_ascii=False), encoding="utf-8")
    return files


@pytest.fixture
def key_file(tmp_path):
    path = tmp_path / "secret" / "deepseek.key"
    path.parent.mkdir()
    path.write_text(KEY + "\n", encoding="utf-8")
    path.chmod(0o600)
    return path


def provider(key_file, **extra):
    return {"enabled": True, "base_url": "https://api.deepseek.com/anthropic", "key_file": str(key_file), **extra}


@pytest.fixture
def deepseek(mac):
    files = index_files(mac.hats.dir)
    fake = FakeDeepSeek(files)
    yield fake
    fake.stop()


@pytest.fixture
def picky(worker, mac, deepseek, key_file, tmp_path, monkeypatch):  # noqa: F811
    """``mac`` with 模型比图 on: the 备用起草模型 enabled (its key file), ``draft_context.model_pick`` true, the fake
    server as the API."""
    monkeypatch.setattr(worker.draft_context, "PICK_URL", deepseek.url)
    s = {**mac.settings, "prm_provider": provider(key_file, config_dir=str(tmp_path / "claude-deepseek")),
         "draft_context": {**mac.settings["draft_context"], "model_pick": True}}
    return SimpleNamespace(settings=s, server=deepseek, key_file=key_file)


def her_job(bot, mac, colour=0, name="图片-1.jpg", text="[11:05] 想要这顶", size=(600, 800)):  # noqa: F811
    return picture_job(bot, mac, name=name, body=jpeg(HERS[colour], size), text=text)


def matches(prompt) -> str:
    """The <photo_matches> block's own lines (the rule lines before it name the tag too)."""
    start = prompt.index("<photo_matches>\n") + len("<photo_matches>\n")
    return prompt[start:prompt.index("\n</photo_matches>", start)]


def pick_rows(prompt):
    return [line for line in matches(prompt).split("\n") if "模型比图" in line]


def draft_of(bot, job_id):  # noqa: F811
    """The draft the worker sent back for a job (its JSON, as the relay keeps it)."""
    return json.loads(bot.relay.store.get(job_id)["result_text"])


# ── off: nothing of it ────────────────────────────────────────────────────────────────────────────────────────

def test_off_the_prompt_the_photo_block_and_the_draft_are_as_before(worker, bot, mac, deepseek, key_file, tmp_path,  # noqa: F811
                                                                    monkeypatch, caplog):
    """``model_pick`` absent, false, not a bool, or true but not usable (another host, no Pillow; the provider off, with
    Claude drafting): the same picture job gives the same prompt, <photo_matches> and draft as with it absent, byte for
    byte (but the job's own number), the index runs with ``--top 8`` as ever and nothing is asked of the API.  And the
    module's texts are those of the commit before it (192d813), a pick remembered from a day it was on included."""
    monkeypatch.setattr(worker.draft_context, "PICK_URL", deepseek.url)
    mac.hats.answers(match={"图片-1.jpg": UNSURE})
    on = provider(key_file, config_dir=str(tmp_path / "claude-deepseek"))
    off = {**on, "enabled": False}
    elsewhere = {**on, "base_url": "https://example.com/anthropic"}
    no_pillow = "这台 Mac 的 Python 没有 Pillow（模型比图要先把图缩小）"
    variants = [("deepseek", "absent", on, None, False), ("deepseek", "false", on, False, False),
                ("deepseek", "a string", on, "true", False), ("deepseek", "another host", elsewhere, True, False),
                ("deepseek", "no Pillow", on, True, True),
                ("claude", "absent", off, None, False), ("claude", "provider off", off, True, False)]
    seen: dict = {}
    dc = worker.draft_context
    real_problem = dc.pick_problem
    for group, label, cfg, pick, pillowless in variants:
        dc._SEEN.clear()
        dc.READER.mine, dc.READER.orders = {}, {}
        for gone in (mac.home / "platform" / "draft-context" / "photos").glob("*.json"):
            gone.unlink()
        monkeypatch.setattr(dc, "pick_problem", (lambda: no_pillow) if pillowless else real_problem)
        s = {**mac.settings, "prm_provider": cfg,
             "draft_context": {**mac.settings["draft_context"], **({} if pick is None else {"model_pick": pick})}}
        calls = len(mac.hats.calls())
        job_id = her_job(bot, mac)
        run_one(worker, bot, s)
        [match] = mac.hats.calls()[calls:]
        assert match["args"][match["args"].index("--top") + 1] == "8", label
        prompt = re.sub(r"job-\d+", "job-N", prompt_of(mac))
        assert "模型比图" not in prompt and dc.PICK_RULE not in prompt, label
        seen.setdefault(group, {})[label] = (prompt, draft_of(bot, job_id))
    for group, runs in seen.items():
        for label, got in runs.items():
            assert got == runs["absent"], (group, label)
    assert seen["deepseek"]["absent"] != seen["claude"]["absent"]   # (the two groups do differ: the provider's line)
    assert deepseek.requests == []
    assert KEY not in caplog.text
    # the module's texts against the commit before 模型比图 (192d813), when git has it
    old = original_module(tmp_path)
    for name in ("SAMPLE_RULE", "PHOTO_RULE", "STOCK_RULE", "ORDER_RULE"):
        assert getattr(old, name) == getattr(dc, name), name
    opts = dc.options({})
    entries = [{"sha256": "1" * 64, "rel": "inbox/job-5/图片-1.jpg", "name": "图片-1.jpg", "job": 5, "at": time.time(),
                "now": True, "hats": dc.trimmed(UNSURE), "verdict": dc.verdict(dc.trimmed(UNSURE), opts), "error": "",
                "pick": {"k": 10, "picks": [{"family": F2, "name": "测试渔夫帽", "rank": 3}] * 2, "at": 1}},
               {"sha256": "2" * 64, "rel": "inbox/job-4/图片-2.jpg", "name": "图片-2.jpg", "job": 4,
                "at": time.time() - 60, "now": False, "hats": old.trimmed(SURE), "verdict": dc.SURE, "error": ""}]
    photos = {"ok": True, "photos": entries}
    codes = dc.catalog_codes(coded_catalog())
    samples = {"ok": True, "orders": [], "at": time.time(), "listed": True}
    assert dc.photo_block(photos, codes, opts) == old.photo_block(photos, codes, old.options({}))
    assert dc.context_text(samples, photos, codes, opts, confirmed=[CODE_B]) == old.context_text(
        samples, photos, codes, old.options({}), confirmed=[CODE_B])
    assert dc.trimmed(UNSURE) == old.trimmed(UNSURE)


def original_module(tmp_path):
    """tools/claude_relay/draft_context.py as it was before 模型比图 (192d813), loaded on its own; skipped without git or
    that commit."""
    try:
        run = subprocess.run(["git", "-C", str(ROOT), "show", "192d813:tools/claude_relay/draft_context.py"],
                             capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        pytest.skip("no git here")
    if run.returncode != 0:
        pytest.skip("the commit before 模型比图 is not in this repository")
    path = tmp_path / "draft_context_before.py"
    path.write_bytes(run.stdout)
    import importlib.util
    spec = importlib.util.spec_from_file_location("draft_context_before", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# ── on: the request ───────────────────────────────────────────────────────────────────────────────────────────

def test_a_picture_the_index_is_not_sure_of_is_shown_with_its_top_ten_hats_twice(worker, bot, mac, picky):  # noqa: F811
    """Two requests to chat/completions: the provider's ``small_model``, thinking off, 300 tokens, temperature 0, the
    key in the Authorization header; each with her picture and the ten hats' pictures (labelled 候选 1…10, every image
    a JPEG of 320 px on its short side at most, one picture a hat: its main one, else its first shop one, else its sku
    one, found under this index's images/), the candidates in two different orders.  Both pick the same hat: one line
    under her picture, the verdict line as the index gave it; the index ran with ``--top 10``."""
    mac.hats.answers(match={"图片-1.jpg": UNSURE})
    picky.server.picks = [F2, F2]
    her_job(bot, mac)
    run_one(worker, bot, picky.settings)
    [match] = mac.hats.calls()
    assert match["args"][match["args"].index("--top") + 1] == "10"
    first, second = picky.server.requests
    for request in (first, second):
        body = request["body"]
        assert request["path"] == "/chat/completions" and request["auth"] == f"Bearer {KEY}"
        assert request["type"] == "application/json"
        assert body["model"] == "deepseek-flash" and body["thinking"] == {"type": "disabled"}
        assert body["max_tokens"] == 300 and body["temperature"] == 0 and len(body["messages"]) == 1
        content = body["messages"][0]["content"]
        texts = [b["text"] for b in content if b["type"] == "text"]
        assert texts[0] == worker.draft_context.PICK_HEAD.format(k=10) + "\n达人发来的图片："
        assert texts[1:-1] == [f"候选 {n}：" for n in range(1, 11)] and texts[-1] == worker.draft_context.PICK_TAIL
        assert [b["type"] for b in content[:2]] == ["text", "image_url"] and len(request["sizes"]) == 11
        assert all(min(size) <= 320 for size in request["sizes"]) and set(request["formats"]) == {"JPEG"}
        assert request["sizes"][0] == (320, 427) and request["her"] == 0          # (her picture, shrunk, upright)
        assert sorted(f for f, _ in request["order"]) == sorted(FAMILIES)
        kinds = dict(request["order"])
        assert kinds["ACE7CN202699010003"] == "main" and kinds["ACE7CN202699010004"] == "shop"
        assert kinds["ACE7CN202699010005"] == "sku" and kinds[PER_COLOUR] == "main"
    assert [f for f, _ in first["order"]] != [f for f, _ in second["order"]]      # (two different orders)
    photos = matches(prompt_of(mac))
    assert "：没把握（最像的两款分数差不多）" in photos                              # (the index's verdict stays)
    assert pick_rows(prompt_of(mac)) == [
        f"  模型比图（把这张图和最像的 10 款的图放在一起比）：两次都选了款 {F2}「测试渔夫帽」（图库里排第 3，只是第一猜测）："
        f"粉色 {CODE_C}（色差 5；抖店 商品 {DY_ITEM3} SKU {DY_SKU3}）"]
    lines = photos.split("\n")
    at = next(i for i, line in enumerate(lines) if "模型比图" in line)
    assert lines[at - 1].startswith("  5. 款 ") and lines[at + 1] == "  这张图不能用来建寄样单：请运营认款（不要让她重拍、补图）"
    prompt = prompt_of(mac)
    assert prompt.index(worker.draft_context.ORDER_RULE) < prompt.index(worker.draft_context.PICK_RULE) < prompt.index(
        "<photo_matches>\n")


def test_a_hat_without_a_picture_is_left_out_and_two_candidates_are_the_least(worker, mac, picky, tmp_path):  # noqa: F811
    """``pick_picture`` straight: a hat of her ranking the index has no picture of is not a candidate (9 then); with
    fewer than 2 candidates no request goes."""
    dc = worker.draft_context
    opts = dc.options(picky.settings)
    ws = tmp_path / "ws9"
    (ws / "inbox" / "job-9").mkdir(parents=True)
    (ws / "inbox" / "job-9" / "a.jpg").write_bytes(jpeg(HERS[1]))
    picker = {"host": "api.deepseek.com", "model": "deepseek-flash", "key": KEY}
    nine = ranking([*FAMILIES[:9], "ACE7CN202699010011"])
    entry = {"rel": "inbox/job-9/a.jpg", "hats": dc.trimmed(nine, 10)}
    picky.server.picks = [None, STYLE_1]
    pick, why = dc.pick_picture(entry, picker, opts, ws, deadline=time.time() + 60)
    assert why == "" and pick["k"] == 9 and pick["picks"] == [None, {"family": STYLE_1, "name": "测试药盒帽", "rank": 1}]
    assert all(len(r["sizes"]) == 10 for r in picky.server.requests)
    assert dc.pick_line({**entry, "pick": pick}, {}) == (
        f"  模型比图（把这张图和最像的 9 款的图放在一起比）：两次选的不一样（一次哪款都没选、款 {STYLE_1}「测试药盒帽」），只是参考")
    lonely = {"rel": "inbox/job-9/a.jpg", "hats": dc.trimmed(ranking([STYLE_1, "ACE7CN202699010011"]), 10)}
    asked = len(picky.server.requests)
    assert dc.pick_picture(lonely, picker, opts, ws, deadline=time.time() + 60) == (
        None, "图库里能放上去比的款不到 2 款（没有图）")
    assert len(picky.server.requests) == asked


# ── on: the answers ───────────────────────────────────────────────────────────────────────────────────────────

def test_two_different_answers_are_only_listed_and_none_twice_says_nothing(worker, bot, mac, picky):  # noqa: F811
    """The two requests pick two hats: the line lists both, 「只是参考」; both say none: no line (and the picture is
    not asked again: the answer is remembered)."""
    mac.hats.answers(match={"图片-1.jpg": UNSURE, "图片-2.jpg": UNSURE})
    picky.server.picks = [STYLE_1, F9]
    her_job(bot, mac)
    run_one(worker, bot, picky.settings)
    assert pick_rows(prompt_of(mac)) == [
        f"  模型比图（把这张图和最像的 10 款的图放在一起比）：两次选的不一样（款 {STYLE_1}「测试药盒帽」、款 {F9}「测试贝雷帽」），只是参考"]
    picky.server.requests.clear()
    picky.server.picks = [None, None]
    her_job(bot, mac, colour=1, name="图片-2.jpg")
    run_one(worker, bot, picky.settings)
    assert len(picky.server.requests) == 2
    rows = matches(prompt_of(mac)).split("\n")
    assert not any("模型比图" in row for row in rows[:rows.index(next(r for r in rows if "她 " in r))]), rows
    her_job(bot, mac, colour=1, name="图片-2.jpg", text="[11:09] 就这个")
    run_one(worker, bot, picky.settings)
    assert len(picky.server.requests) == 2                      # (none twice was an answer: not asked again)


@pytest.mark.parametrize("mode,why", [(500, "HTTP 500"), ("slow", "超时"), ("prose", "答复读不懂"),
                                      ("range", "答复读不懂"), ("garbage", "答复读不懂")],
                         ids=["http-500", "timeout", "no-json", "out-of-range", "not-json-at-all"])
def test_a_failed_request_is_one_log_line_and_the_draft_goes_on(worker, bot, mac, picky, monkeypatch, caplog,  # noqa: F811
                                                                mode, why):
    """HTTP 500, a timeout, an answer that is no JSON or picks no candidate: no line, one log line (the reason only:
    never the key, her words or the URL), the draft is written as ever; a later job asks again."""
    monkeypatch.setattr(worker.draft_context, "PICK_TIMEOUT_SEC", 1.0)
    mac.hats.answers(match={"图片-1.jpg": UNSURE})
    picky.server.mode = mode
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        her_job(bot, mac)
        run_one(worker, bot, picky.settings)
    assert len(picky.server.requests) == 1                      # (the first failed: the second is not asked)
    assert pick_rows(prompt_of(mac)) == [] and len(bot.prm.store.packets()) == 1
    said = [r.getMessage() for r in caplog.records if "模型比图" in r.getMessage()]
    assert said == [f"draft context: job {bot.relay.store.list_jobs(1)[0]['id']}: 模型比图 of a picture not made ({why})"]
    assert KEY not in caplog.text and "想要这顶" not in "\n".join(said) and "127.0.0.1" not in "\n".join(said)
    picky.server.mode = "ok"
    picky.server.picks = [F2]
    her_job(bot, mac, text="[11:06] 就这顶")
    run_one(worker, bot, picky.settings)
    assert len(picky.server.requests) == 3 and len(pick_rows(prompt_of(mac))) == 1     # (asked again, and made)


# ── on: which pictures ────────────────────────────────────────────────────────────────────────────────────────

def test_at_most_four_pictures_a_job_and_a_sure_one_never(worker, bot, mac, picky, caplog):  # noqa: F811
    """Seven pictures in one job: a sure one (never sent), an unsure one with a ranking of one hat (nothing to compare),
    four unsure ones that get a pick, and a fifth unsure one past PICK_MAX (a later job's)."""
    names = [f"图片-{n}.jpg" for n in range(1, 8)]
    one = [hat(STYLE_1, "测试药盒帽", 1.0, ("驼色", CODE_A, 2.0))]          # (its score low: 没把握, but alone)
    mac.hats.answers(match={names[0]: SURE[:2], names[1]: one, **{n: UNSURE for n in names[2:]}})
    picky.server.picks = [F2]
    folder = mac.workspace.parent / "sent-six"
    folder.mkdir()
    files = []
    for n, name in enumerate(names):
        path = folder / name
        path.write_bytes(jpeg(HERS[n]))
        files.append((name, str(path), path.stat().st_size))
    meta = bot.prm._reply_meta({"party_id": mac.party["id"], "deal_id": mac.deal["id"], "name": "小美"})
    _, job_id = bot.relay.submit(CREATOR, CREATOR, "[11:05] 这几顶", kind="prm", files=tuple(files), meta=meta, fresh=True)
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        run_one(worker, bot, picky.settings)
    assert len(picky.server.requests) == 8
    assert sorted({r["her"] for r in picky.server.requests}) == [2, 3, 4, 5]      # (her 3rd to 6th pictures: never the sure one)
    assert f"draft context: job {job_id}: 5 pictures the index is not sure of, 模型比图 for the first 4" in caplog.text
    assert len(pick_rows(prompt_of(mac))) == 4


def test_a_picture_of_the_bosss_record_is_never_sent(worker, bot, mac, picky, tmp_path):  # noqa: F811
    """A forwarded 聊天记录's picture the boss wrote is never shown to the model (it is not her photo); one she wrote
    is, as hers."""
    mac.hats.answers(match={"聊天记录图-2-a1b2c3.jpg": UNSURE, "聊天记录图-3-a1b2c3.jpg": UNSURE})
    picky.server.picks = [F2]
    submit(bot, tmp_path, records=[("聊天记录图-2-a1b2c3.jpg", jpeg(HERS[2]), "2", "老板", "老板"),
                                   ("聊天记录图-3-a1b2c3.jpg", jpeg(HERS[3]), "3", "她", "老板")])
    run_one(worker, bot, picky.settings)
    assert {r["her"] for r in picky.server.requests} == {3} and len(picky.server.requests) == 2
    rows = matches(prompt_of(mac)).split("\n")
    boss = next(i for i, r in enumerate(rows) if "第 2 条的图（老板发的）" in r)
    hers = next(i for i, r in enumerate(rows) if "第 3 条的图（她发的）" in r)
    assert not any("模型比图" in r for r in rows[boss:hers]) and any("模型比图" in r for r in rows[hers:])


def test_a_picture_whose_style_is_sure_is_never_sent_for_its_colour(worker, bot, mac, picky):  # noqa: F811
    """The index is sure of the style and only the colour is not (「款有把握，颜色没把握」): nothing is asked (the model
    picks a style, and that one's is settled) and no line is written; the index's verdict stays as it is."""
    style_sure = [hat(STYLE_1, "测试药盒帽", 1.30, ("驼色", CODE_A, 8.0), ("深棕", CODE_B, 9.0)),
                  hat(F9, "测试贝雷帽", 1.10, ("黑色", "A7269901009A-M", 9.0))]
    mac.hats.answers(match={"图片-1.jpg": style_sure})
    picky.server.picks = [STYLE_1]
    her_job(bot, mac)
    run_one(worker, bot, picky.settings)
    photos = matches(prompt_of(mac))
    assert picky.server.requests == [] and pick_rows(prompt_of(mac)) == []
    assert "图片-1.jpg" in photos and "款有把握，颜色没把握" in photos


def test_a_pick_is_remembered_with_her_picture(worker, bot, mac, picky):  # noqa: F811
    """The same picture again (another job) asks nothing and shows the same line; a job without a picture shows it
    under her earlier picture (「这次看不到原图」); the photo memory keeps it."""
    mac.hats.answers(match={"图片-1.jpg": UNSURE})
    picky.server.picks = [F2]
    her_job(bot, mac)
    run_one(worker, bot, picky.settings)
    [line] = pick_rows(prompt_of(mac))
    her_job(bot, mac, text="[11:06] 就这顶")
    run_one(worker, bot, picky.settings)
    assert len(picky.server.requests) == 2 and pick_rows(prompt_of(mac)) == [line]
    worker.draft_context._SEEN.clear()                          # (a new worker process: the memory file alone)
    text_job(bot, mac, text="[11:07] 地址是…")
    run_one(worker, bot, picky.settings)
    photos = matches(prompt_of(mac))
    assert "这次看不到原图" in photos and line in photos and len(picky.server.requests) == 2
    memory = json.loads((mac.home / "platform" / "draft-context" / "photos" / f"party-{mac.party['id']}.json")
                        .read_text(encoding="utf-8"))
    assert memory["photos"][0]["pick"]["picks"][0]["family"] == F2 and KEY not in json.dumps(memory)


# ── the key ───────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_key_is_only_in_the_authorization_header(worker, bot, mac, picky, caplog):  # noqa: F811
    """The key goes to the API in its Authorization header, and nowhere else: not in the request body, the logs, the
    prompt, the draft, the job's result, the prm log, the photo memory."""
    mac.hats.answers(match={"图片-1.jpg": UNSURE})
    picky.server.picks = [F2]
    with caplog.at_level(logging.DEBUG):
        job_id = her_job(bot, mac)
        run_one(worker, bot, picky.settings)
    assert {r["auth"] for r in picky.server.requests} == {f"Bearer {KEY}"}
    assert all(KEY not in json.dumps(r["body"]) for r in picky.server.requests)
    assert KEY not in caplog.text and KEY not in prompt_of(mac)
    assert KEY not in json.dumps(bot.relay.store.get(job_id), default=str)
    assert KEY not in json.dumps(bot.prm.store.packets(), ensure_ascii=False, default=str)
    for path in mac.home.rglob("*"):
        if path.is_file() and path.suffix in (".json", ".jsonl", ".log", ".md", ".txt"):
            assert KEY not in path.read_text(encoding="utf-8", errors="replace"), path


# ── point 4: the whole path ───────────────────────────────────────────────────────────────────────────────────

def test_a_hat_the_model_picked_is_held_for_the_operator_and_goes_after_photo_confirm(worker, bot, mac, picky):  # noqa: F811
    """Her one unsure picture, the pick agrees on her ranking's 3rd hat (粉色, CODE_C) → the <photo_matches> line → the
    draft's sample order names CODE_C → the preview is held, the reason says the model picked it and the index is not
    sure, the held hats' sheet puts her picture next to CODE_C → 「对过图了」 → the bot's own new preview is ready (no
    request to the API for it)."""
    order_rules(mac)
    mac.hats.answers(match={"图片-1.jpg": UNSURE})
    picky.server.picks = [F2]
    mac.claude.answers(message_kind="money", reply_draft="好的老师，我确认下款式，稍后回您～", platform_action=PINK_ORDER,
                       needs_attention=True, reason=f"模型比图挑的第一猜测：款 {F2}「测试渔夫帽」，图库没把握，请运营对图")
    job_id = her_job(bot, mac)
    run_one(worker, bot, picky.settings)
    assert len(pick_rows(prompt_of(mac))) == 1
    [packet] = bot.prm.store.packets()
    preview = packet["platform"]["preview"]
    assert preview["verdict"] == "blocked"
    assert preview["problems"] == [f"{CODE_C}（均码粉色）对图没把握（模型比图挑的，图库没把握）：先核对再建；{HOW}"]
    assert packet["meta"]["photo_held"] == [CODE_C]
    assert packet["meta"]["photo_hats"] == [
        {"code": CODE_C, "sheet": "held", "row": 1, "no_photo": False, "why": "模型比图挑的，图库没把握"}]
    match, sheet = mac.hats.calls()
    assert sheet["args"][0] == "sheet" and sheet["args"][1].endswith(f"/inbox/job-{job_id}/图片-1.jpg={CODE_C}")
    assert json.loads(sheet["args"][sheet["args"].index("--labels") + 1]) == ["扣着：模型比图挑的，图库没把握"]
    held = [f["value"] for f in preview["facts"] if f["label"] == worker.draft_context.HELD_LABEL]
    assert held == [f"{CODE_C}：扣着（模型比图挑的，图库没把握）；扣着的那张对图单第 1 行，左边是她这次发的 图片-1.jpg，"
                    "右边是这个编码自己的图"]
    [kept] = packet["meta"]["operator_files"]
    assert kept["name"] == f"对图单-{job_id}-扣着的.jpg"
    assert bot.prm.decide(packet["id"], "execute")["ok"] is False                 # (held: nothing is made)
    draft = draft_of(bot, job_id)
    assert draft["needs_attention"] is True and "模型比图挑的" in draft["reason"]
    asked = len(picky.server.requests)
    done = confirm(bot, mac, packet["id"], CODE_C)
    assert done["ok"] and done["repreview"] is True
    verdict, on, now = repreviewed(worker, bot, mac, packet["id"], asked=True)
    assert (verdict, on) == ("ready", True), now["platform"]["preview"]["problems"]
    assert now["meta"]["photo_held"] == [] and now["meta"]["photo_confirmed"] == [CODE_C]
    facts = [f["value"] for f in now["platform"]["preview"]["facts"]]
    assert f"{CODE_C}：运营在控制台点了「对过图了」（没有图对）" in facts
    [row] = [f for f in facts if f.startswith(f"{CODE_C}：运营在控制台点了「对过图了」；扣着的那张对图单第 1 行，左边是")]
    assert "发的 图片-1.jpg，右边是这个编码自己的图" in row                         # (her picture of the pick, remembered)
    resheet = mac.hats.calls()[-1]["args"]
    assert resheet[0] == "sheet" and resheet[1].endswith(f"/inbox/job-{job_id}/图片-1.jpg={CODE_C}")
    assert json.loads(resheet[resheet.index("--labels") + 1]) == ["已点「对过图了」"]
    assert len(picky.server.requests) == asked                 # (a new preview asks the model nothing)


def test_the_held_sheet_shows_the_picture_the_pick_was_made_from(worker, mac, picky, tmp_path):  # noqa: F811
    """``gate`` straight: CODE_C is first in an older picture of hers (no pick) and 3rd in this job's, whose pick both
    requests agreed on: held as the model's pick, and that picture on the left of its row (without 模型比图, the older
    picture, as before).  A pick the two requests disagreed on changes nothing."""
    dc = worker.draft_context
    opts = {**dc.options({"draft_context": {"hat_index": str(mac.hats.dir), "hat_python": sys.executable}}),
            "stock": False, "gap_sec": 0.0}
    ws = tmp_path / "ws"
    for job, name in ((5, "新.jpg"), (4, "旧.jpg")):
        (ws / "inbox" / f"job-{job}").mkdir(parents=True)
        (ws / "inbox" / f"job-{job}" / name).write_bytes(jpeg(HERS[job - 4]))
    pinks_first = ranking([F2, STYLE_1, F9, *FAMILIES[3:]])
    new = {"sha256": "5" * 64, "rel": "inbox/job-5/新.jpg", "name": "新.jpg", "job": 5, "at": time.time(), "now": True,
           "hats": dc.trimmed(UNSURE, 10), "verdict": "没把握", "error": "",
           "pick": {"k": 10, "picks": [{"family": F2, "name": "测试渔夫帽", "rank": 3}] * 2, "at": time.time()}}
    old = {"sha256": "4" * 64, "rel": "inbox/job-4/旧.jpg", "name": "旧.jpg", "job": 4, "at": time.time() - 3600,
           "now": False, "hats": dc.trimmed(pinks_first, 10), "verdict": "没把握", "error": ""}
    action = {"action": "jst.sample_order", "shop": "dy", "items": [
        {"item_id": DY_ITEM3, "skus": [{"sku_id": DY_SKU3, "qty": 1}]}]}

    def gated(picking, photos):
        mac.hats.answers(match={})
        out = dc.gate({"verdict": "ready", "action": action, "facts": [], "problems": []},
                      dc.Context("", {"ok": True, "orders": []}, {"photos": photos}, {}, picking=picking),
                      platforms=worker.platforms, cfg={"dirs": {}}, opts=opts, catalog=coded_catalog(), workspace=ws,
                      home=tmp_path / "home")
        sheet = mac.hats.calls()[-1]["args"]
        return out, sheet[1].rpartition("/")[2], json.loads(sheet[sheet.index("--labels") + 1])

    out, left, labels = gated(True, [new, old])
    assert out["held"] == [CODE_C] and left == f"新.jpg={CODE_C}" and labels == ["扣着：模型比图挑的，图库没把握"]
    assert out["block"]["problems"] == [f"{CODE_C}（均码粉色）对图没把握（模型比图挑的，图库没把握）：先核对再建；{HOW}"]
    out, left, labels = gated(False, [new, old])                # (模型比图 off: the picture that ranks it best)
    assert left == f"旧.jpg={CODE_C}" and labels == ["扣着：她的图没把握（最像的两款分数差不多）"]
    assert out["block"]["problems"] == [
        f"{CODE_C}（均码粉色）对图没把握（只在没把握的图里，或者不是图里最像的那一款、那个颜色）：先核对再建；{HOW}"]
    split = {**new, "pick": {"k": 10, "picks": [{"family": F2, "name": "测试渔夫帽", "rank": 3}, None], "at": 1}}
    assert gated(True, [split, old])[1:] == (f"旧.jpg={CODE_C}", ["扣着：她的图没把握（最像的两款分数差不多）"])
    # another colour of the picked hat: held as the pick, the colour said
    assert dc.picked_why({"entry": new, "hat": 1, "colour": 2}) == "模型比图挑的，图库没把握；同款别的颜色（这一款最像的是驼色）"
    # a picture whose style the index is sure of and only its colour not: its own reason stays (it says more)
    style_sure = [hat(STYLE_1, "测试药盒帽", 1.30, ("驼色", CODE_A, 8.0), ("深棕", CODE_B, 9.0)),
                  hat(F9, "测试贝雷帽", 1.10, ("黑色", "A7269901009A-M", 9.0))]
    colour_only = {**new, "hats": dc.trimmed(style_sure, 10),
                   "pick": {"k": 2, "picks": [{"family": STYLE_1, "name": "测试药盒帽", "rank": 1}] * 2, "at": 1}}
    assert dc.verdict(colour_only["hats"], opts) == "款有把握，颜色没把握"
    assert dc.pick_of(CODE_B, [colour_only], opts) is None
    action = {"action": "jst.sample_order", "shop": "dy", "items": [
        {"item_id": DY_ITEM2, "skus": [{"sku_id": DY_SKU2B, "qty": 1}]}]}               # (CODE_B)
    assert gated(True, [colour_only])[2] == ["扣着：同款别的颜色（她的图最像的是驼色）"]


# ── settings, --check, the start ──────────────────────────────────────────────────────────────────────────────

def test_check_says_whether_it_is_used_and_never_the_key(worker, bot, fake_claude, key_file, tmp_path, capsys,  # noqa: F811
                                                         monkeypatch, caplog, workspace):
    """``--check``: one line, off / on (the model, the URL, the key file found) / on but not used and why; never the key.
    A worker that starts with it on and not usable says why in one WARNING line, once."""
    monkeypatch.delenv("RELAY_URL", raising=False)
    monkeypatch.delenv("RELAY_TOKEN", raising=False)
    cfg = tmp_path / "config.json"

    def checked(**extra):
        s = settings(bot, fake_claude, tmp_path, **{"draft_context": {"hat_python": sys.executable,
                                                                      "hat_index": str(tmp_path / "none")}, **extra})
        cfg.write_text(json.dumps(s), encoding="utf-8")
        assert worker.main(["--config", str(cfg), "--check"]) == 0
        out = capsys.readouterr().out
        assert KEY not in out
        return [x for x in out.splitlines() if x.startswith("model pick")]

    on = {"draft_context": {"hat_python": sys.executable, "hat_index": str(tmp_path / "none"), "model_pick": True}}
    assert checked() == ["model pick (draft_context.model_pick): off"]
    [line] = checked(prm_provider=provider(key_file), **on)
    assert line.startswith("model pick (draft_context.model_pick): on: DeepSeek deepseek-flash at "
                           "https://api.deepseek.com/chat/completions (key file found); ")
    assert checked(**on) == ["model pick (draft_context.model_pick): ON BUT NOT USED: prm_provider 没打开（模型比图用备用起草"
                             "模型的 DeepSeek 和它的密钥：prm_provider.enabled 要是 true）"]
    assert checked(prm_provider=provider(key_file, base_url="https://example.com/anthropic"), **on) == [
        "model pick (draft_context.model_pick): ON BUT NOT USED: prm_provider.base_url 的主机是 example.com，不是 "
        "api.deepseek.com"]
    [missing] = checked(prm_provider=provider(tmp_path / "no.key"), **on)
    assert missing.startswith(f"model pick (draft_context.model_pick): ON BUT NOT USED: 密钥文件 {tmp_path / 'no.key'} 读不了")
    key_file.chmod(0o644)
    [loose] = checked(prm_provider=provider(key_file), **on)
    assert "别人也能读写" in loose
    key_file.chmod(0o600)
    monkeypatch.setattr(worker.draft_context, "pick_problem", lambda: "这台 Mac 的 Python 没有 Pillow（模型比图要先把图缩小）")
    assert checked(prm_provider=provider(key_file), **on) == [
        "model pick (draft_context.model_pick): ON BUT NOT USED: 这台 Mac 的 Python 没有 Pillow（模型比图要先把图缩小）"]
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), **on)
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        worker.on_start(s, ("prm",))
        worker.on_start(s, ("prm",))
    said = [r.getMessage() for r in caplog.records if "model_pick" in r.getMessage()]
    assert said == ["draft_context.model_pick is on but not used: prm_provider 没打开（模型比图用备用起草模型的 DeepSeek 和它的"
                    "密钥：prm_provider.enabled 要是 true）"]
    assert [r.levelno for r in caplog.records if "model_pick" in r.getMessage()] == [logging.WARNING]
    assert worker.draft_context.options({"draft_context": {"model_pick": "yes"}})["model_pick"] is False


def test_on_and_not_usable_a_job_asks_nothing_and_says_why_once(worker, bot, mac, deepseek, key_file, tmp_path,  # noqa: F811
                                                               monkeypatch, caplog):
    """Configured on, the provider on another host: the picture is matched as ever (``--top 8``), nothing is asked of the
    API, one WARNING line says why for the worker's life."""
    monkeypatch.setattr(worker.draft_context, "PICK_URL", deepseek.url)
    mac.hats.answers(match={"图片-1.jpg": UNSURE, "图片-2.jpg": UNSURE})
    s = {**mac.settings, "prm_provider": provider(key_file, base_url="https://example.com/anthropic",
                                                  config_dir=str(tmp_path / "claude-deepseek")),
         "draft_context": {**mac.settings["draft_context"], "model_pick": True}}
    with caplog.at_level(logging.INFO, logger="claude_relay.worker"):
        her_job(bot, mac)
        run_one(worker, bot, s)
        her_job(bot, mac, colour=1, name="图片-2.jpg")
        run_one(worker, bot, s)
    assert deepseek.requests == [] and pick_rows(prompt_of(mac)) == []
    assert [c["args"][c["args"].index("--top") + 1] for c in mac.hats.calls()] == ["8", "8"]
    said = [r for r in caplog.records if "model_pick" in r.getMessage()]
    assert len(said) == 1 and said[0].levelno == logging.WARNING and "example.com" in said[0].getMessage()


# ── Python 3.9 ────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_pick_runs_on_the_macs_system_python(tmp_path):
    """tools/claude_relay/draft_context.py with macOS's /usr/bin/python3 (3.9, ``-I``: no Pillow there): the setting,
    the answer's parsing, one request against a local server (the key in its header), the line and the gate's
    ``pick_of``; without Pillow a pick is skipped with one log line and nothing is asked."""
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(textwrap.dedent(f"""\
        import http.server, importlib.util, json, logging, sys, threading
        logging.basicConfig(level=logging.INFO)
        spec = importlib.util.spec_from_file_location("dc", {str(ROOT / 'tools/claude_relay/draft_context.py')!r})
        dc = importlib.util.module_from_spec(spec); spec.loader.exec_module(dc)
        assert dc.options({{"draft_context": {{"model_pick": True}}}})["model_pick"] is True
        assert dc.options({{}})["model_pick"] is False
        assert dc.parse_pick('好的 {{"pick": 3, "sure": true}}', 10) == 3 and dc.parse_pick('{{"pick": 0}}', 10) == 0
        assert dc.parse_pick('{{"pick": 11}}', 10) is None and dc.parse_pick("第三个", 10) is None
        assert dc.parse_pick('{{"pick": true}}', 10) is None and dc._family("A72699018B") == "A72699018"
        seen = []
        class H(http.server.BaseHTTPRequestHandler):
            def log_message(self, *a): pass
            def do_POST(self):
                seen.append((self.headers.get("Authorization"), json.loads(self.rfile.read(int(self.headers["Content-Length"])))))
                out = json.dumps({{"choices": [{{"message": {{"content": '{{"pick": 2}}'}}}}]}}).encode()
                self.send_response(200); self.send_header("Content-Length", str(len(out))); self.end_headers()
                self.wfile.write(out)
        server = http.server.HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        dc.PICK_URL = "http://127.0.0.1:%d/chat/completions" % server.server_address[1]
        picker = {{"host": "api.deepseek.com", "model": "deepseek-flash", "key": "sk-made-up-0123456789"}}
        content = dc.pick_content("data:image/jpeg;base64,AA==", ["data:image/jpeg;base64,AA=="] * 3)
        assert dc._ask(picker, content, 3, 5) == (2, "")
        [(auth, body)] = seen
        assert auth == "Bearer sk-made-up-0123456789" and body["thinking"] == {{"type": "disabled"}}
        assert body["max_tokens"] == 300 and "sk-made-up" not in json.dumps(body)
        hats = [{{"family": "F1", "name": "甲", "score": 1.19, "colours": [{{"style": "F1", "colour": "黑色", "own": True,
                 "codes": ["A7269901001A-F"], "score": 1.19, "de": 3.0}}]}},
                {{"family": "F2", "name": "乙", "score": 1.185, "colours": []}}]
        entry = {{"sha256": "1" * 64, "rel": "inbox/job-1/a.jpg", "name": "a.jpg", "at": 1, "now": True, "hats": hats,
                  "verdict": "没把握", "error": "", "pick": {{"k": 2, "picks": [{{"family": "F1", "name": "甲", "rank": 1}}] * 2}}}}
        line = dc.pick_line(entry, {{}})
        assert line.startswith("  模型比图（把这张图和最像的 2 款的图放在一起比）：两次都选了款 F1「甲」（图库里排第 1，只是第一猜测）"), line
        assert line in dc.photo_block({{"photos": [entry]}}, {{}}, picking=True)
        assert "模型比图" not in dc.photo_block({{"photos": [entry]}}, {{}})
        assert dc.pick_of("A7269901001A-F", [entry])["entry"] is entry and dc.pick_of("X1", [entry]) is None
        if dc.pick_problem():                      # (no Pillow: skipped, said once, nothing asked)
            fresh = dict(entry); fresh.pop("pick")
            assert dc.pick_photos([fresh], picker, dc.options({{}}), ".", 1) == 0 and len(seen) == 1
            assert "pick" not in fresh
        print("ok", sys.version_info[:2], "pillow" if not dc.pick_problem() else "no-pillow")
    """), encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=120, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr + run.stdout
    assert run.stdout.startswith("ok (3,")
    if run.stdout.strip().endswith("no-pillow"):
        assert "draft context: 模型比图 not made:" in run.stderr and "Pillow" in run.stderr


def test_the_workers_settings_run_on_the_macs_system_python(tmp_path, key_file):
    """worker.py's ``model_pick_settings`` / ``model_pick_line`` with /usr/bin/python3 (3.9): on with the provider and
    its key (usable, or not for want of Pillow there), off without the switch; the line never holds the key."""
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    on = {"prm_provider": provider(key_file), "draft_context": {"model_pick": True}}
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util\n"
        f"spec = importlib.util.spec_from_file_location('w', {str(ROOT / 'tools/claude_relay/worker.py')!r})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        f"on = {on!r}\n"
        "picker, why = w.model_pick_settings(on)\n"
        f"assert (picker is not None and picker['key'] == {KEY!r} and picker['host'] == 'api.deepseek.com' and why == '') "
        "or (picker is None and 'Pillow' in why), (picker, why)\n"
        "line = w.model_pick_line(on)\n"
        f"assert line.startswith('model pick (draft_context.model_pick): ') and {KEY!r} not in line, line\n"
        "assert w.model_pick_settings({'prm_provider': on['prm_provider']}) == (None, '')\n"
        "print('ok')\n", encoding="utf-8")
    done = subprocess.run([python, str(script)], capture_output=True, text=True, timeout=60)
    assert done.returncode == 0 and done.stdout.strip() == "ok", done.stderr

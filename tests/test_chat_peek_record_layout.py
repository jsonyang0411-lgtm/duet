"""读聊天: a record's pictures WeChat stored at another size than its items say (2026-11-26).

The production PC (shapes only): a record of three pictures, each item with ``fullmd5`` and ``dataid`` (no
``thumbfullmd5``), ``datasize`` ~92 KB, ``thumbsize`` ~11 KB; on disk ``<month>/Rec/<16 hex>/Img/0`` … ``2`` of about
1.85 x ``datasize`` and ``0_t`` … ``2_t`` of exactly ``thumbsize`` + 31 (a WeChat 4 V2 ``.dat``'s 31 bytes), written
49–50 s after the record; no file near ``datasize``, so nothing was decoded and the bot said 「not downloaded yet」.

Here (src/wechat/record_pictures.py): what is found today is found the same way (the existing tests in
test_chat_peek_records.py run untouched); the fallback pass decodes a 「Rec」 folder's files and takes one only by its
md5; the layout proof takes file N when ANOTHER picture of the same record is md5-proven at its own number and every
thumbnail lines up; ``diag`` tells ``unproven`` / ``fallback`` / ``rec`` / ``layout`` / ``derive``; the relay, the Mac
tool and PRM's note say 「there but not proven」 instead of 「not downloaded」; the derivation-rule variant is ready
and not wired; and tools/record_picture_probe.py prints it all as shapes with one line per hypothesis.

The real WcdbBackend over test_boss_groups_backend's fake WeChat 4 database, V2 ``.dat`` files with a made-up key.
Every name, id, size and number here is made up.
"""

import hashlib
import importlib.util
import io
import json
import os
import subprocess
import sys
from pathlib import Path
from types import SimpleNamespace
from xml.sax.saxutils import escape

import pytest

from test_boss_groups_backend import BOSS, BOSS_NAME, GROUP, GROUP_NAME, HER, HER_NAME, GroupDb
from test_chat_peek import Bot, backend_of, recordinfo, record_msg
from test_chat_peek_records import chat_folder, forward, jpeg, md5, month_of, put, record_line, text_item
from test_chat_peek_tool import PYTHONS, config_file, peek_folders, tool
from test_new_friends import ME_SENDER, Clock

from src.prm import picture_text as PT
from src.relay import peek as P
from src.wechat import chat_record, image_key, record_pictures as R
from src.wechat.record_pictures import DECODE_MAX, LAYOUT_KEEP

ROOT = Path(__file__).resolve().parents[1]
PROBE = ROOT / "tools" / "record_picture_probe.py"
MAC_TOOL = ROOT / "tools" / "claude_relay" / "peek.py"
OWN_NAME = "商务号测试"
AES = b"0123456789abcdef"                       # a made-up V2 key, as the bot's data/wechat_image_keys.json holds one
XOR = 0x21
FOLDER = "a1b2c3d4e5f60718"                     # a made-up 16-hex folder name below 「Rec」
DATAIDS = ["1" * 31 + "a", "2" * 31 + "b", "3" * 31 + "c"]


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def db(clock):
    d = GroupDb(clock)
    d.names.update({BOSS: BOSS_NAME, HER: HER_NAME, ME_SENDER: OWN_NAME})
    return d


@pytest.fixture(autouse=True)
def _in_tmp(tmp_path, monkeypatch):
    """The bot's folder: data/media_cache and data/wechat_image_keys.json (the V2 key known for the account
    folder 「wechat」, as the bot finds it)."""
    monkeypatch.chdir(tmp_path)
    (tmp_path / "data").mkdir()
    (tmp_path / "data" / "wechat_image_keys.json").write_text(
        json.dumps({"wechat": {"aes": AES.decode(), "xor": XOR}}), encoding="utf-8")


def v2(data: bytes) -> bytes:
    """A WeChat 4 V2 ``.dat`` of ``data``: 31 bytes more."""
    return image_key.encode_v4(data, AES, XOR)


def item(sent: bytes = b"", thumb: bytes = b"", *, datasize=None, thumbsize=None, thumb_md5=False, dataid="",
         extra=""):
    """A picture ``<dataitem>`` as the production PC's: ``fullmd5`` of ``sent`` and its ``datasize`` (another size
    when given), the thumbnail's ``thumbsize``, its ``thumbfullmd5`` only with ``thumb_md5``, a dataid."""
    body = "<datafmt>jpg</datafmt>"
    if sent:
        body += f"<fullmd5>{md5(sent)}</fullmd5><datasize>{len(sent) if datasize is None else datasize}</datasize>"
    if thumb:
        body += f"<thumbsize>{len(thumb) if thumbsize is None else thumbsize}</thumbsize>"
        body += f"<thumbfullmd5>{md5(thumb)}</thumbfullmd5>" if thumb_md5 else ""
    attr = f' dataid="{dataid}"' if dataid else ""
    return (f'<dataitem datatype="2"{attr}>{body}{extra}<sourcename>{escape(HER_NAME)}</sourcename>'
            f"<sourcetime>2026-11-26 10:21</sourcetime></dataitem>")


def production(tmp_path, db, t, *, stored=None, folder=FOLDER, chat=BOSS, count=3, thumb_extra=31, after=49):
    """The production PC's record: ``count`` pictures (``sent[k]`` what the item says, ``thumbs[k]`` its
    thumbnail), forwarded at ``t``; in ``<m>/Rec/<folder>/Img/`` the file ``k`` (``stored[k]``: by default another,
    bigger picture) and ``k_t`` (the thumbnail, a V2 file: thumbsize + 31: over 1024 bytes, as WeChat's), written 49–50 s later."""
    sent = [jpeg(f"sent{k}", 4000 + 10 * k) for k in range(count)]
    thumbs = [jpeg(f"thumb{k}", 1600 + 7 * k) for k in range(count)]
    stored = stored or [jpeg(f"bigger{k}", 7400 + 10 * k) for k in range(count)]
    forward(db, chat, [item(sent[k], thumbs[k], dataid=DATAIDS[k % 3]) for k in range(count)], t)
    for k in range(count):
        put(tmp_path, chat, "{m}/Rec/" + folder + "/Img", str(k), v2(stored[k]), t + after)
        thumb = v2(thumbs[k]) if thumb_extra == 31 else thumbs[k] + b"\0" * thumb_extra
        put(tmp_path, chat, "{m}/Rec/" + folder + "/Img", f"{k}_t", thumb, t + after + 1)
    return SimpleNamespace(sent=sent, thumbs=thumbs, stored=stored)


@pytest.fixture
def no_thumbs(monkeypatch):
    """The thumbnail proof (record_pictures (d), added after the probe's first run) out of the way: what is said and
    told of a picture NO proof holds for (a single picture opened long after, a folder that is not whole) is tested
    on the production PC's three-picture shape, as it was first seen."""
    monkeypatch.setattr(R, "THUMBS_MIN", 10 ** 9)
    monkeypatch.setattr(R, "THUMBS_ALONE_SEC", 0)


def decodes(monkeypatch):
    """Every ``_picture_of`` call: ``(file name, scan_keys)``."""
    seen = []
    real = R._picture_of
    monkeypatch.setattr(R, "_picture_of", lambda path, scan_keys: seen.append((path.name, scan_keys))
                        or real(path, scan_keys))
    return seen


# ── Part 1: the fallback pass ───────────────────────────────────────────────────────────────────────────────────

def test_a_file_bigger_than_datasize_whose_decoded_md5_is_fullmd5_is_found(tmp_path, db, clock, monkeypatch):
    t = clock.now - 600
    real = jpeg("the picture", 5600)
    forward(db, BOSS, [item(real, jpeg("t", 600), datasize=3000)], t)                 # (the item says 3000 bytes)
    put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "0", v2(real), t + 49)
    backend = backend_of(db, tmp_path)
    seen = decodes(monkeypatch)
    report = {}
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1", report=report)
    assert diag is None and Path(path).read_bytes() == real
    assert report["how"] == "md5 (full, another size)" and report["n"] == 0
    assert seen == [("0", False)]                                     # (one decode, no key searched for)


def test_a_bigger_file_whose_decoded_md5_is_another_is_not_found(tmp_path, db, clock):
    t = clock.now - 600
    forward(db, BOSS, [item(jpeg("sent", 3000), jpeg("t", 600))], t)
    put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "0", v2(jpeg("another", 5600)), t + 49)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None
    assert (diag["decoded"], diag["near_size"]) == (0, {"full": 0})           # (as the production PC's)
    assert diag["fallback"]["decoded"] == 1 and diag["fallback"]["near"] == {"full": 1}   # (no thumbfullmd5)
    assert [f["got"] for f in diag["fallback"]["files"]] == ["other-md5"]


def test_the_full_picture_before_the_thumbnail_in_the_fallback_pass(tmp_path, db, clock):
    t = clock.now - 600
    real, thumb = jpeg("real", 5600), jpeg("thumb", 900)
    forward(db, BOSS, [item(real, thumb, datasize=3000, thumbsize=500, thumb_md5=True)], t)
    put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "0_t", v2(thumb), t + 49)          # (written nearer)
    put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "0", v2(real), t + 300)
    backend = backend_of(db, tmp_path)
    path, _ = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert Path(path).read_bytes() == real
    (chat_folder(tmp_path, BOSS) / month_of(t) / "Rec" / FOLDER / "Img" / "0").unlink()
    backend._peek_pictures.clear()
    path, _ = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert Path(path).read_bytes() == thumb                                  # (a thumbnail only: it, by its md5)


def test_what_the_steps_before_find_is_found_as_before_and_at_the_same_cost(tmp_path, db, clock, monkeypatch):
    """A thumbnail named by the item's md5 is found by its name before the fallback pass could find the full
    picture: the same answer and the same decodes as without the fallback pass."""
    t = clock.now - 600
    real, thumb = jpeg("real", 5600), jpeg("thumb", 900)
    forward(db, BOSS, [item(real, thumb, datasize=3000)], t)
    put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "0", v2(real), t + 49)
    put(tmp_path, BOSS, "{m}/Img", f"{md5(real)}_t.dat", v2(thumb), t + 49)
    backend = backend_of(db, tmp_path)
    seen = decodes(monkeypatch)
    report = {}
    path, _ = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1", report=report)
    assert Path(path).read_bytes() == thumb and report["how"] == "name (fullmd5)"
    assert seen == [(f"{md5(real)}_t.dat", True)]


def test_the_fallback_pass_is_bounded_and_leaves_its_share_to_the_layout_proof(tmp_path, db, clock, monkeypatch):
    t = clock.now - 600
    sent = jpeg("sent", 3000)
    forward(db, BOSS, [item(sent, jpeg("t", 600))], t)
    for n in range(5):                                                       # near its size, not in a Rec folder
        put(tmp_path, BOSS, "{m}/Img", f"{n}.dat", v2(jpeg(f"near{n}", 3000 - 31)), t + 5)
    for n in range(30):
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + f"/Img{n}", "x.dat", v2(jpeg(f"big{n}", 5000)), t + 10 + n)
    backend = backend_of(db, tmp_path)
    seen = decodes(monkeypatch)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["decoded"] == 5 and diag["decode_cap_hit"] is False
    assert diag["fallback"]["decoded"] == DECODE_MAX - LAYOUT_KEEP - 5 and diag["fallback"]["cap_hit"] is True
    assert len(seen) == DECODE_MAX - LAYOUT_KEEP and not any(scan for _, scan in seen)


def wxgf_of(seed: str, size: int) -> bytes:
    """A made-up wxgf file (WeChat 4.1's HEVC picture, by its first bytes): what WeChat stores of such a picture."""
    return b"wxgf" + jpeg(seed, size - 4)


def test_a_wxgf_is_proven_by_the_md5_of_the_stored_file_and_made_a_jpeg_once(tmp_path, db, clock, monkeypatch):
    """The md5 a record names is the stored file's, never the md5 of the JPEG this program makes of it: a wxgf of
    another size than ``datasize`` whose own md5 is ``fullmd5`` is found (the fallback pass), handed over as its
    JPEG, with one HEVC decode."""
    t = clock.now - 600
    stored, picture = wxgf_of("hers", 5600), jpeg("what the decoder gives", 9000)
    forward(db, BOSS, [item(stored, jpeg("t", 600), datasize=3000)], t)         # (fullmd5 is the wxgf's own)
    put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "0", v2(stored), t + 49)
    made = []
    monkeypatch.setattr(R.wxgf, "to_jpeg", lambda raw: made.append(raw) or (picture if raw == stored else None))
    backend = backend_of(db, tmp_path)
    report = {}
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1", report=report)
    assert diag is None and Path(path).read_bytes() == picture and Path(path).suffix == ".jpg"
    assert report["how"] == "md5 (full, another size)" and made == [stored]


def test_a_wxgf_of_the_stated_size_is_proven_the_same_way(tmp_path, db, clock, monkeypatch):
    """The size pass too (before 2026-11-26 it compared the md5 of our own JPEG: no stored wxgf could ever be it)."""
    t = clock.now - 600
    stored, picture = wxgf_of("hers", 3000), jpeg("what the decoder gives", 9000)
    forward(db, BOSS, [item(stored, jpeg("t", 600))], t)
    put(tmp_path, BOSS, "{m}/Img", "a1.dat", v2(stored), t + 5)                 # (datasize + 31: the size pass)
    monkeypatch.setattr(R.wxgf, "to_jpeg", lambda raw: picture if raw == stored else None)
    backend = backend_of(db, tmp_path)
    report = {}
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1", report=report)
    assert diag is None and Path(path).read_bytes() == picture and report["how"] == "md5 (full)"


def test_a_wxgf_that_is_not_the_picture_is_never_decoded(tmp_path, db, clock, monkeypatch):
    """A 「Rec」 folder full of other records' wxgf pictures: each is read and compared as stored, not one HEVC
    decode is run for an md5 that could not be the item's (an ffmpeg run each, on the bot's own thread)."""
    t = clock.now - 600
    forward(db, BOSS, [item(jpeg("sent", 3000), jpeg("t", 600))], t)
    for n in range(8):
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + f"/Img{n}", "0", v2(wxgf_of(f"other{n}", 5000 + n)), t + 10 + n)
    made = []
    monkeypatch.setattr(R.wxgf, "to_jpeg", lambda raw: made.append(raw) or jpeg("decoded", 7000))
    backend = backend_of(db, tmp_path)
    seen = decodes(monkeypatch)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and made == [] and seen == []
    assert diag["fallback"]["decoded"] == 8 and diag["fallback"]["undecoded"] == {}
    assert [f["got"] for f in diag["fallback"]["files"]] == ["other-md5"] * 8


def test_a_proven_wxgf_no_decoder_reads_is_told_and_not_handed_over(tmp_path, db, clock, monkeypatch):
    t = clock.now - 600
    stored = wxgf_of("hers", 5600)
    forward(db, BOSS, [item(stored, jpeg("t", 600), datasize=3000)], t)
    put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "0", v2(stored), t + 49)
    monkeypatch.setattr(R.wxgf, "to_jpeg", lambda raw: None)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["fallback"]["undecoded"] == {"v2-wxgf": 1}


# ── Part 2: 「there but not proven」 ────────────────────────────────────────────────────────────────────────────

def test_the_production_case_is_unproven_not_absent(tmp_path, db, clock, no_thumbs):
    t = clock.now - 600
    production(tmp_path, db, t)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    for place in ("1", "2", "3"):
        path, diag = backend.record_picture(BOSS, line["id"], place)
        assert path is None and diag["unproven"] is True and diag["stored"] == ["thumb-size", "rec-after"], place
        assert PT.absence(path, diag) == PT.UNPROVEN


def test_nothing_written_after_the_record_is_absent_as_before(tmp_path, db, clock):
    t = clock.now - 3600
    forward(db, BOSS, [item(jpeg("sent", 3000), jpeg("t", 600))], t)
    put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "0", v2(jpeg("older", 5000)), t - 7200)   # another record's
    put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "0_t", v2(jpeg("older t", 640)), t - 7200)
    put(tmp_path, BOSS, "{m}/Rec/b0b0b0b0b0b0b0b0/Img", "0", v2(jpeg("later", 5000)), t + 900)   # long after
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["unproven"] is False and diag["stored"] == []
    assert PT.absence(path, diag) is True and PT.absence(path, None) is False and PT.absence("x", {}) is False
    assert PT.absence(None, {"unproven": True, "found": [{"problem": "v2-no-key"}]}) is True   # (found: not that)


def test_the_route_says_the_files_are_there_but_not_proven(tmp_path, db, clock, no_thumbs):
    t = clock.now - 600
    production(tmp_path, db, t)
    bot = Bot(db, tmp_path)
    try:
        record = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"][-1]
        status, body = bot.get(f"/relay/chat/image?ref={bot.ref(BOSS)}&id={record['id']}&item=2")
        assert status == 404 and body["unproven"] is True and "absent" not in body
        assert body["why"] == ("聊天记录里的这张图片在 Windows 上有文件，可是认不准是不是它（微信存的大小和记录里写的不一样）："
                               "不用再去点开；现在就要用的话，请把这张图片单独当图片消息发过来")
        assert body["why"] == P.UNPROVEN_WHY and "打开" not in body["why"].replace("不用再去点开", "")
    finally:
        bot.relay.stop()


def test_the_mac_tools_lines_for_unproven_pictures():
    spec = importlib.util.spec_from_file_location("peek_tool_layout", MAC_TOOL)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    answers = {"1": None, "2": module.NOT_PROVEN, "3": module.NOT_PROVEN, "4.1": module.NOT_PROVEN, "5": "图片：x"}
    record = {"entries": [{"who": "甲", "text": "[图片]", "pic": "1"}, {"who": "甲", "text": "[图片]", "pic": "2"},
                          {"who": "甲", "text": "[图片]", "pic": "3"},
                          {"who": "甲", "text": "[聊天记录]", "record": {"entries": [{"who": "乙", "text": "[图片]",
                                                                                  "pic": "4.1"}]}},
                          {"who": "甲", "text": "[图片]", "pic": "5"}]}
    rows = list(module.record_rows(record, "", lambda pic: answers[pic]))
    assert rows[-2:] == [
        "（这份聊天记录里有 1 张图片还不在 Windows 上（多半是还没下载）：在电脑微信里打开这份聊天记录、点开这张图片，"
        "再用这个命令读一次）",
        "（这份聊天记录里有 2 张图片在 Windows 上有文件，可是认不准是不是这几张图片（微信存的大小和记录里写的不一样）："
        "不用再去点开；现在就要用的话，请把这几张图片单独当图片消息发过来，再用这个命令读一次）"]
    assert ("    （里面这份聊天记录有 1 张图片在 Windows 上有文件，可是认不准是不是这张图片（微信存的大小和记录里写的不一样）："
            "不用再去点开；现在就要用的话，请把这张图片单独当图片消息发过来，再用这个命令读一次）") in rows
    assert "    图片：x" in rows


@pytest.mark.parametrize("python", PYTHONS, ids=lambda p: "system-python" if p == "/usr/bin/python3" else "venv")
def test_the_mac_tool_reads_the_production_case(tmp_path, db, clock, python, no_thumbs):
    t = clock.now - 600
    production(tmp_path, db, t)
    bot = Bot(db, tmp_path)
    try:
        code, out, err = tool(python, tmp_path, "read", BOSS_NAME, config=config_file(tmp_path, bot.url))
    finally:
        bot.relay.stop()
    assert (code, err) == (0, "")
    assert ("    （这份聊天记录里有 3 张图片在 Windows 上有文件，可是认不准是不是这几张图片（微信存的大小和记录里写的不一样）："
            "不用再去点开；现在就要用的话，请把这几张图片单独当图片消息发过来，再用这个命令读一次）") in out.splitlines()
    assert "还不在 Windows 上" not in out and "图片：" not in out and peek_folders(tmp_path) == []


def test_prms_note_for_an_unproven_picture():
    assert PT.RECORD_UNPROVEN.format(n=3) == "（聊天记录里第 3 条的图这台电脑上有文件，可是认不准是哪个，读不了）"
    assert PT.RECORD_UNPROVEN.startswith(PT.RECORD_NOTE_HEAD) and PT.MARK not in PT.RECORD_UNPROVEN
    items = [{"text": "[图片]"}, {"text": "好的"}, {"text": "[图片]"}, {"text": "[图片]"}]
    answers = {"1": (None, True), "3": (None, PT.UNPROVEN), "4": ("p", False)}
    notes = PT.record_notes(items, lambda place: answers[place], lambda path: "字", lambda words: words)
    assert notes == ["（聊天记录里第 1 条的图这台电脑上还没有，读不了）",
                     "（聊天记录里第 3 条的图这台电脑上有文件，可是认不准是哪个，读不了）",
                     "（聊天记录里第 4 条的图，图里的字：字）"]


def test_prms_draft_job_says_unproven_through_the_service(tmp_path):
    import time as _time

    from test_forwarded_records import as_message, record_xml
    from test_picture_text import SHE_FORWARDS, Ocr, Pictures, bot_with, lines_of, picture
    from test_prm import CREATOR, Clock as PrmClock

    clock = PrmClock(_time.mktime((2026, 11, 26, 10, 0, 0, 0, 0, -1)))

    class Unproven(Pictures):
        def record_picture(self, chat, message_id, item):
            if item == "4":
                self.asked.append((chat, message_id, item))
                return None, {"item": {"tokens": []}, "found": [], "unproven": True, "stored": ["thumb-size"]}
            return super().record_picture(chat, message_id, item)

    for record_pictures in ("off", "on"):
        backend = Unproven({"2": picture(tmp_path, "r2.png")})
        b = bot_with(clock, tmp_path / record_pictures, Ocr(["订单 已签收"]), backend=backend,
                     prm_record_pictures=record_pictures)
        try:
            record = as_message(record_xml(SHE_FORWARDS))
            b.prm.handle(b.msg("[文件]", msg_type=49, special=record["special"], message_id="rec1"))
            job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
            assert lines_of(job)[1:] == ["（聊天记录里第 2 条的图，图里的字：订单 已签收）",
                                         "（聊天记录里第 4 条的图这台电脑上有文件，可是认不准是哪个，读不了）"], record_pictures
        finally:
            b.prm.stop()
            b.relay.stop()


# ── Part 3: the diagnostics ─────────────────────────────────────────────────────────────────────────────────────

def test_the_diag_of_the_production_case_settles_the_shapes(tmp_path, db, clock, no_thumbs):
    t = clock.now - 600
    case = production(tmp_path, db, t)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "2", survey=True)
    assert path is None
    assert diag["record"] == {"pictures": 3, "index": 1, "items": 3, "position": 1}
    assert diag["fallback"]["decoded"] == 6                                   # (the three full ones first, then _t)
    first = diag["fallback"]["files"][0]
    assert (first["in"], first["name"], first["got"]) == ("m0/Rec/h16/Img", "#0", "other-md5")
    assert (first["fmt"], first["bytes"], first["is"], first["md5"], first["head256"]) == (
        "jpg", len(case.stored[0]), "", "other", None)
    thumbs = [f for f in diag["fallback"]["files"] if f["name"].endswith("_t")]
    assert [f["is"] for f in thumbs] == ["", "thumbsize", ""]                # (#1_t is this item's thumbnail)
    [folder] = diag["rec"]
    assert folder["in"] == "m0/Rec/h16/Img" and folder["files"] == 6 and folder["names"] == {"#n": 3, "#n_t": 3}
    assert folder["dt"] == [49, 50] and folder["pairs_n"] == 3 and folder["lined_up"] == ["picture"]
    assert [(r["n"], r["t_off"], r["md5"]) for r in folder["pairs"]] == [(0, 31, "no"), (1, 31, "no"), (2, 31, "no")]
    assert [r["ratio"] for r in folder["pairs"]] == [round((len(case.stored[k]) + 31) / len(case.sent[k]), 3)
                                                     for k in range(3)]
    assert diag["layout"] == {"folders": 1, "lined_up": 1, "thumbs": 0}       # (the thumbnail proof is off here)
    assert diag["derive"]["rules"] > 100 and diag["derive"]["matched"] == []
    told = json.dumps(diag, ensure_ascii=False)
    for secret in [FOLDER, *DATAIDS, *(md5(p) for p in case.sent), HER_NAME, BOSS, str(tmp_path),
                   hashlib.md5(BOSS.encode()).hexdigest(), month_of(t)]:
        assert secret not in told, secret


def test_the_diag_counts_the_pairs_by_items_when_the_record_has_texts_too(tmp_path, db, clock, no_thumbs):
    t = clock.now - 600
    sent = [jpeg(f"s{k}", 3000 + k) for k in range(2)]
    thumbs = [jpeg(f"t{k}", 1600 + 9 * k) for k in range(2)]
    forward(db, BOSS, [text_item(HER_NAME, "要这两顶"), item(sent[0], thumbs[0]), text_item(HER_NAME, "还有"),
                       item(sent[1], thumbs[1])], t)
    for n, k in ((1, 0), (3, 1)):                                             # numbered by items
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", str(n), v2(jpeg(f"b{k}", 5000)), t + 49)
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", f"{n}_t", v2(thumbs[k]), t + 49)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "4")
    assert path is None and diag["record"] == {"pictures": 2, "index": 1, "items": 4, "position": 3}
    [folder] = diag["rec"]
    assert folder["lined_up"] == ["position"]
    assert [(r["n"], r["t_off_item"]) for r in folder["pairs"]] == [(1, 31), (3, 31)]


def test_the_diag_names_the_rule_a_folder_is_derived_by_and_never_its_value(tmp_path, db, clock, no_thumbs):
    t = clock.now - 600
    server_id = 7234567890123456789
    case_folder = format(server_id, "016x")
    production(tmp_path, db, t, folder=case_folder)
    [row] = [r for r in db.chats[BOSS] if r["local_type"] == 49]
    row["server_id"] = server_id
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None
    assert diag["derive"]["matched"] == [{"rule": rule, "in": "m0/Rec/h16/Img", "dt": 49, "files": 6}
                                         for rule in ("as-is(msg.server_id:hex)", "as-is(msg.server_id:hex64)")]
    assert diag["rec"][0]["derived"] == ["as-is(msg.server_id:hex)", "as-is(msg.server_id:hex64)"]
    told = json.dumps(diag)
    assert case_folder not in told and str(server_id) not in told


def test_derive_rules_cover_md5_sha1_and_the_16_character_md5(tmp_path):
    sources = {"msg.server_id": "-2", "item.messageuuid": "ab-cd"}
    rules = R.derive_rules(sources)
    assert R.rules_count(sources) == 4 * 8                          # (-2: as written, hex, hex64; the uuid: as is)
    assert rules[format(-2 & 0xFFFFFFFFFFFFFFFF, "016x")] == ["as-is(msg.server_id:hex)",
                                                              "as-is(msg.server_id:hex64)"]
    assert R.derive_rules({"n": "255"})[format(255, "016x")] == ["as-is(n:hex64)"]   # (「ff」: too short to compare)
    assert "md5[8:24](item.messageuuid)" in rules[hashlib.md5(b"ab-cd").hexdigest()[8:24]]
    assert "sha1[-16:](msg.server_id)" in rules[hashlib.sha1(b"-2").hexdigest()[-16:]]
    assert all(len(answer) >= R.DERIVED_MIN for answer in rules)              # (a short one could match by accident)
    assert R.derive("md5[:16](msg.server_id:hex)", sources) == hashlib.md5(b"fffffffffffffffe").hexdigest()[:16]


def test_the_report_of_a_file_found_tells_its_number_and_folder(tmp_path, db, clock):
    """The older 7-picture record of the production PC: found by md5, file N is the N-th picture."""
    t = clock.now - 600
    sent = [jpeg(f"older{k}", 2000 + k) for k in range(7)]
    thumbs = [jpeg(f"older t{k}", 1500 + k) for k in range(7)]
    forward(db, BOSS, [item(sent[k], thumbs[k]) for k in range(7)], t)                   # (sizes that fit)
    for k in range(7):
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", str(k), v2(sent[k]), t + 49)
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", f"{k}_t", v2(thumbs[k]), t + 50)
    backend = backend_of(db, tmp_path)
    report = {}
    path, _ = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "5", report=report)
    assert Path(path).read_bytes() == sent[4]
    assert report["how"] == "md5 (full)" and report["n"] == 4 and report["record"]["index"] == 4
    assert report["folder"]["lined_up"] == ["picture"] and report["folder"]["pairs"][4]["md5"] == "item"
    assert report["rules"] > 100 and FOLDER not in json.dumps(report)


# ── Part 5: the layout proof (wired) and a derivation rule (not wired) ─────────────────────────────────────────

def mixed(tmp_path, db, t, **kw):
    """The production record, but WeChat stored picture 1 as it was sent: its file 0 is md5-proven."""
    sent = [jpeg(f"sent{k}", 4000 + 10 * k) for k in range(3)]
    stored = [sent[0]] + [jpeg(f"bigger{k}", 7400 + 10 * k) for k in (1, 2)]
    return production(tmp_path, db, t, stored=stored, **kw)


def test_another_picture_proven_in_the_folder_makes_file_n_the_n_th_picture(tmp_path, db, clock, monkeypatch):
    t = clock.now - 600
    case = mixed(tmp_path, db, t)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    assert Path(backend.record_picture(BOSS, line["id"], "1")[0]).read_bytes() == case.sent[0]    # (by its md5)
    seen = decodes(monkeypatch)
    for place, k in (("2", 1), ("3", 2)):
        report = {}
        path, diag = backend.record_picture(BOSS, line["id"], place, report=report)
        assert diag is None and Path(path).read_bytes() == case.stored[k], place
        assert report["how"] == "layout (picture: picture 1 of the record proven by its md5)" and report["n"] == k
    assert not any(scan for _, scan in seen) and len(seen) <= 2 * DECODE_MAX


def test_no_layout_without_a_proof_or_when_the_thumbnails_do_not_line_up(tmp_path, db, clock, no_thumbs):
    t = clock.now - 600
    production(tmp_path, db, t)                                               # (no picture proven by its md5)
    backend = backend_of(db, tmp_path)
    assert backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "2")[0] is None


@pytest.mark.parametrize("spoil", ["thumb", "number", "count"])
def test_a_folder_that_does_not_line_up_with_the_record_gives_nothing(tmp_path, db, clock, spoil):
    t = clock.now - 600
    case = mixed(tmp_path, db, t)
    img = chat_folder(tmp_path, BOSS) / month_of(t) / "Rec" / FOLDER / "Img"
    if spoil == "thumb":                                  # one thumbnail of another size: another record's folder
        (img / "2_t").write_bytes(v2(jpeg("other thumb", 650)))
    elif spoil == "number":                               # the proven picture at another number
        (img / "0").write_bytes(v2(case.stored[2]))
        (img / "2").write_bytes(v2(case.sent[0]))
    else:                                                 # more numbered files than the record has pictures
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "3", v2(jpeg("fourth", 5000)), t + 50)
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "3_t", v2(jpeg("fourth t", 640)), t + 50)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    backend.record_picture(BOSS, line["id"], "1")
    path, diag = backend.record_picture(BOSS, line["id"], "2")
    assert path is None and diag["layout"]["folders"] == 1, spoil


def test_a_record_of_one_picture_has_no_layout_proof(tmp_path, db, clock, no_thumbs):
    t = clock.now - 600
    production(tmp_path, db, t, count=1)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["layout"] == {"folders": 0, "lined_up": 0, "thumbs": 0}


# ── Part 4b: the thumbnail proof (after the probe's first run on the production PC) ─────────────────────────────

def test_the_production_case_is_found_by_its_thumbnails(tmp_path, db, clock, monkeypatch):
    """The PC's record: three pictures WeChat stored bigger than the record says (no md5 can prove them), every
    thumbnail exactly ``thumbsize`` + 31 at its own number: each picture is the file at its number."""
    t = clock.now - 600
    case = production(tmp_path, db, t)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    for place, k in (("1", 0), ("2", 1), ("3", 2)):
        report = {}
        path, diag = backend.record_picture(BOSS, line["id"], place, report=report)
        assert diag is None and Path(path).read_bytes() == case.stored[k], place
        assert report["how"] == "thumbs (picture: the 3 thumbnail(s) of the record at their own numbers, +31 bytes)"
        assert (report["n"], report["thumb"]) == (k, False)
    assert PT.absence(path, None) is False


def test_the_thumbnail_proof_counts_by_items_when_the_record_has_texts_too(tmp_path, db, clock):
    """Files are numbered by the ITEM's place (the probe: 28 of 28), not by the picture's own count."""
    t = clock.now - 600
    sent = [jpeg(f"s{k}", 3000 + k) for k in range(2)]
    thumbs = [jpeg(f"t{k}", 1600 + 9 * k) for k in range(2)]
    stored = [jpeg(f"b{k}", 5000 + k) for k in range(2)]
    forward(db, BOSS, [text_item(HER_NAME, "要这两顶"), item(sent[0], thumbs[0]), text_item(HER_NAME, "还有"),
                       item(sent[1], thumbs[1])], t)
    for n, k in ((1, 0), (3, 1)):
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", str(n), v2(stored[k]), t + 49)
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", f"{n}_t", v2(thumbs[k]), t + 49)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    report = {}
    path, _ = backend.record_picture(BOSS, line["id"], "4", report=report)
    assert Path(path).read_bytes() == stored[1] and report["how"].startswith("thumbs (position: the 2 thumbnail(s)")
    assert Path(backend.record_picture(BOSS, line["id"], "2")[0]).read_bytes() == stored[0]


@pytest.mark.parametrize("spoil", ["a thumbnail a byte off", "a picture's files missing", "a numbered file too many",
                                   "another constant for one", "a thumbnail under a kilobyte"])
def test_a_folder_that_is_not_the_whole_record_is_no_thumbnail_proof(tmp_path, db, clock, spoil):
    t = clock.now - 600
    kw = {}
    if spoil == "a thumbnail under a kilobyte":
        sent = [jpeg(f"sent{k}", 4000 + 10 * k) for k in range(3)]
        thumbs = [jpeg("tiny", 600)] + [jpeg(f"thumb{k}", 1600 + 7 * k) for k in (1, 2)]
        forward(db, BOSS, [item(sent[k], thumbs[k], dataid=DATAIDS[k]) for k in range(3)], t)
        for k in range(3):
            put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", str(k), v2(jpeg(f"bigger{k}", 7400 + k)), t + 49)
            put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", f"{k}_t", thumbs[k] + b"\0" * 31, t + 50)
    else:
        production(tmp_path, db, t, **kw)
    img = chat_folder(tmp_path, BOSS) / month_of(t) / "Rec" / FOLDER / "Img"
    if spoil == "a thumbnail a byte off":
        (img / "2_t").write_bytes(v2(jpeg("thumb2", 1600 + 7 * 2 + 1)))
    elif spoil == "a picture's files missing":                # (its thumbnail was never written: not the whole record)
        (img / "1").unlink()
        (img / "1_t").unlink()
    elif spoil == "a numbered file too many":
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "3", v2(jpeg("fourth", 5000)), t + 50)
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", "3_t", v2(jpeg("fourth t", 1640)), t + 50)
    elif spoil == "another constant for one":                 # (two of 31 bytes more, one plain: not one constant)
        (img / "0_t").write_bytes(jpeg("thumb0", 1600))
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    for place in ("1", "3"):
        path, diag = backend.record_picture(BOSS, line["id"], place)
        assert path is None and diag["layout"]["thumbs"] == 0, (spoil, place)


def test_one_picture_is_proven_by_its_thumbnail_only_when_its_folder_was_written_just_after_the_record(tmp_path, db,
                                                                                                       clock):
    """One exact size is no proof by itself: a single-picture record's folder also has to have been written within
    THUMBS_ALONE_SEC after the record message (the record was opened then)."""
    t = clock.now - 20000
    soon = production(tmp_path, db, t, count=1)                                    # (written 49 s after it)
    backend = backend_of(db, tmp_path)
    report = {}
    path, _ = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1", report=report)
    assert Path(path).read_bytes() == soon.stored[0]
    assert report["how"] == "thumbs (picture: the 1 thumbnail(s) of the record at their own numbers, +31 bytes)"


@pytest.mark.parametrize("after", [R.THUMBS_ALONE_SEC + 2, 9000, -200])
def test_one_picture_opened_long_after_stays_unproven(tmp_path, db, clock, after):
    t = clock.now - 20000
    production(tmp_path, db, t, count=1, after=after)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["layout"]["thumbs"] == 0
    if after > 0:
        assert diag["unproven"] is True and "thumb-size" in diag["stored"] and PT.absence(path, diag) == PT.UNPROVEN


def test_two_folders_whole_by_their_thumbnails(tmp_path, db, clock):
    """The same pictures stored twice (file N the same size in both): taken.  Two folders that line up with other
    files at N: nothing (it cannot be told which)."""
    t = clock.now - 600
    case = production(tmp_path, db, t)
    img = chat_folder(tmp_path, BOSS) / month_of(t) / "Rec"
    for k in range(3):                                                         # a second folder, the same files
        put(tmp_path, BOSS, "{m}/Rec/" + "d" * 16 + "/Img", str(k), v2(case.stored[k]), t + 900)
        put(tmp_path, BOSS, "{m}/Rec/" + "d" * 16 + "/Img", f"{k}_t", v2(case.thumbs[k]), t + 900)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    assert Path(backend.record_picture(BOSS, line["id"], "2")[0]).read_bytes() == case.stored[1]
    (img / ("d" * 16) / "Img" / "1").write_bytes(v2(jpeg("another picture", 9100)))     # (now they differ at 1)
    backend._peek_pictures.clear()
    path, diag = backend.record_picture(BOSS, line["id"], "2")
    assert path is None and diag["layout"]["thumbs"] == 2 and diag["unproven"] is True
    assert Path(backend.record_picture(BOSS, line["id"], "1")[0]).read_bytes() == case.stored[0]   # (the same in both)


def test_a_picture_without_a_stated_thumbsize_leaves_the_record_unproven(tmp_path, db, clock):
    t = clock.now - 600
    sent = [jpeg(f"sent{k}", 4000 + 10 * k) for k in range(2)]
    thumb = jpeg("thumb0", 1600)
    forward(db, BOSS, [item(sent[0], thumb, dataid=DATAIDS[0]), item(sent[1], dataid=DATAIDS[1])], t)   # (no thumbsize)
    for k in range(2):
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", str(k), v2(jpeg(f"bigger{k}", 7400 + k)), t + 49)
        put(tmp_path, BOSS, "{m}/Rec/" + FOLDER + "/Img", f"{k}_t", v2(thumb), t + 50)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["layout"]["thumbs"] == 0


def test_thumbs_pick_by_itself(tmp_path):
    def f(name, size, at=50.0):
        return R._File(Path(name), ("2026-11", "Rec", FOLDER, "Img"), name, size, at)

    files = [f("0", 9000), f("0_t", 1631), f("1", 9100), f("1_t", 1638)]
    assert R.thumbs_pick(files, [1600, 1607], 1, 0.0) == (files[2], "full", 31)
    assert R.thumbs_pick(files, [1600, 0, 1607], 0, 0.0) is None                       # (file 1 where no picture is)
    assert R.thumbs_pick(files, [1600, 1607, 1614], 0, 0.0) is None                    # (the third picture's missing)
    assert R.thumbs_pick([files[0], files[1]], [1600], 0, 0.0) == (files[0], "full", 31)            # (one, written soon)
    assert R.thumbs_pick([f("0", 9000, 400.0), f("0_t", 1631, 400.0)], [1600], 0, 0.0) is None      # (one, written late)
    assert R.thumbs_pick([f("0_t", 1631), f("1_t", 1638)], [1600, 1607], 0, 0.0)[1] == "thumb"      # (no full file)


def test_layout_pick_alone_lines_a_folder_up_and_proves_nothing(tmp_path):
    def f(name, size):
        return R._File(Path(name), ("2026-11", "Rec", FOLDER, "Img"), name, size, 0.0)

    files = [f("0", 9000), f("0_t", 631), f("1", 9100), f("1_t", 638), f("2_t", 645)]
    assert R.layout_pick(files, [600, 607, 614], 1) == (files[2], "full", 31)
    assert R.layout_pick(files, [600, 607, 614], 2) == (files[4], "thumb", 31)
    assert R.layout_pick(files, [600, 607, 615], 1) is None                   # (one thumbnail does not fit)
    assert R.layout_pick(files, [600, 607], 1) is None                        # (a number past the record's pictures)
    assert R.layout_pick(files, [600, 0, 614], 0) is None                     # (a number where no thumbsize is)
    assert R.layout_pick(files + [f("0.dat", 9000)], [600, 607, 614], 1) is None       # (two files of number 0)
    plain = [f("0", 9000), f("0_t", 600), f("1_t", 607)]
    assert R.layout_pick(plain, [600, 607], 0) == (plain[0], "full", 0)       # (WeChat 3 / plain: no 31 bytes)
    assert R.layout_pick([f("0", 9000)], [600], 0) is None                    # (no thumbnail to check it by)


def test_the_derivation_rule_variant_is_ready_and_not_wired(tmp_path, db, clock, no_thumbs):
    t = clock.now - 600
    server_id = "88001122334455"
    rule = "md5[8:24](msg.server_id)"
    named = hashlib.md5(server_id.encode()).hexdigest()[8:24]
    case = production(tmp_path, db, t, folder=named)
    production(tmp_path, db, t - 30, folder="c" * 16)                         # (another record's folder)
    rows = [r for r in db.chats[BOSS] if r["local_type"] == 49]
    rows[0]["server_id"] = server_id
    backend = backend_of(db, tmp_path)
    line = record_line_of(backend, BOSS, 0)
    path, diag = backend.record_picture(BOSS, line["id"], "2")
    assert path is None and diag["derive"]["matched"][0]["rule"] == rule           # (find never uses it)
    from src.wechat.wcdb_backend import _appmsg_of
    raw = rows[0]["message_content"]
    picture = chat_record.picture_item(_appmsg_of(raw), "2")
    record = chat_record.record_context(_appmsg_of(raw), "2")
    scan = R._Scan({R.media._month_index(t)})
    for folder in backend._peek_attach_folders(BOSS):
        scan.walk(folder)
    hints = {"local_id": rows[0]["local_id"], "server_id": server_id, "create_time": rows[0]["create_time"]}
    file, part, offset = R.pick_by_rule(scan.files, picture, record, hints, rule)
    assert (file.name, part, offset) == ("1", "full", 31) and named in str(file.path)
    assert image_key.decode_v4(file.path.read_bytes(), AES, XOR) == case.stored[1]
    assert R.pick_by_rule(scan.files, picture, record, hints, "md5[:16](msg.server_id)") is None


def record_line_of(backend, chat, newest):
    """The ``newest``-th newest record line of a chat (0: the newest)."""
    return [ln for ln in backend.chat_lines(chat)["lines"] if ln["kind"] == "record"][::-1][newest]


def test_record_context_counts_the_level_of_the_picture():
    inner = recordinfo("里面的", [text_item("甲", "看"), item(jpeg("in0", 2000), jpeg("in0t", 500))])
    info = recordinfo("外面的", [item(jpeg("a", 3000), jpeg("at", 600), dataid=DATAIDS[0]), text_item("乙", "好"),
                                 f'<dataitem datatype="17" dataid="{DATAIDS[2]}"><datatitle>里面的</datatitle>'
                                 f"<recordxml>{inner}</recordxml></dataitem>",
                                 item(jpeg("b", 3100), jpeg("bt", 610))])
    import xml.etree.ElementTree as ET
    appmsg = ET.fromstring(record_msg(info)).find("appmsg")
    top = chat_record.record_context(appmsg, "4")
    assert (top["index"], top["positions"], top["items"], len(top["pictures"])) == (1, [0, 3], 4, 2)
    assert top["pictures"][1]["datasize"] == 3100 and top["ids"]["rec.title"] == "外面的"
    assert top["ids"]["appmsg.type"] == "19" and "appmsg.des" not in top["ids"]
    deep = chat_record.record_context(appmsg, "3.2")
    assert (deep["index"], deep["positions"], deep["items"]) == (0, [1], 2)
    assert deep["ids"]["holder.@dataid"] == DATAIDS[2] and deep["ids"]["rec.title"] == "里面的"
    for place in ("2", "3", "3.1", "5", "x", ""):
        assert chat_record.record_context(appmsg, place) is None, place


# ── Part 4: the probe ──────────────────────────────────────────────────────────────────────────────────────────

def probe_module():
    spec = importlib.util.spec_from_file_location("record_picture_probe_under_test", PROBE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_probe_prints_shapes_and_one_line_per_hypothesis(tmp_path, db, clock, no_thumbs):
    t = clock.now - 600
    case = production(tmp_path, db, t)                                        # (the boss's chat: three unproven)
    sent = [jpeg(f"g{k}", 2000 + k) for k in range(2)]
    gthumbs = [jpeg(f"gt{k}", 1500 + k) for k in range(2)]
    db.group(GROUP, GROUP_NAME, [BOSS, HER, ME_SENDER], t - 3600)
    forward(db, GROUP, [item(sent[k], gthumbs[k]) for k in range(2)], t - 300)          # (two found by md5)
    for k in range(2):
        put(tmp_path, GROUP, "{m}/Rec/" + "d" * 16 + "/Img", str(k), v2(sent[k]), t - 250)
        put(tmp_path, GROUP, "{m}/Rec/" + "d" * 16 + "/Img", f"{k}_t", v2(gthumbs[k]), t - 250)
    backend = backend_of(db, tmp_path)
    probe = probe_module()
    said = []
    assert probe.run(backend, say=said.append, now=clock.now) == 0
    out = "\n".join(said)
    assert said[0].endswith(": 2 found")
    assert said[1] == "[1] private chat, 10 min old, 3 picture(s)"
    assert said[2].startswith("  pic 1: NOT PROVEN (files that may be it: thumb-size, rec-after); picture 0 of 3")
    assert "      folder m0/Rec/h16/Img: 6 file(s) (#n x3, #n_t x3), written +49..+50 s from the record; 3 numbered;" \
           " lined up: picture; name derived by: none" in said
    assert any(row.startswith("        #1: 7441 B (x1.856 its datasize) / #1_t: 1638 B (thumbsize +31); md5: no")
               for row in said)
    assert "[2] group chat, 15 min old, 2 picture(s)" in said
    assert any(row.startswith("  pic 2: FOUND by md5 (full): m0/Rec/h16/Img #1 ") for row in said)
    assert said[-5:] == [
        "summary: 2 record(s), 5 picture(s): found 2 (md5 2); not proven 3 (files that may be it are there); found "
        "but unreadable 0; not there 0",
        'hypothesis "file N is the N-th picture" (found files named by a number in a Rec folder): holds for 2 of 2 '
        "counted by pictures, 2 of 2 by items",
        'hypothesis "N_t = thumbsize + a constant" (the pair at the picture\'s own N in its folder): holds for 5 of 5 '
        "(bytes beyond thumbsize: +31 x5)",
        'hypothesis "decoded md5 = fullmd5" (the file at the picture\'s own N, decoded): holds for 2 of 5',
        said[-1]]
    assert said[-1].startswith('hypothesis "the folder\'s name is derived by a rule" (pictures with a found or likely '
                               'folder): none of ') and said[-1].endswith(" rules: 0 of 5")
    for secret in [FOLDER, "d" * 16, *DATAIDS, *(md5(p) for p in case.sent + sent), HER_NAME, BOSS_NAME, BOSS, HER,
                   GROUP, GROUP_NAME, str(tmp_path), month_of(t), "小美"]:
        assert secret not in out, secret
    assert probe.OVERHEADS == R.THUMB_OVERHEADS


def test_the_probe_filters_by_kind_and_counts(tmp_path, db, clock):
    t = clock.now - 600
    production(tmp_path, db, t)
    backend = backend_of(db, tmp_path)
    probe = probe_module()
    said = []
    assert probe.run(backend, kind="group", say=said.append, now=clock.now) == 0
    assert said[0].endswith(": 0 found") and said[-5].startswith("summary: 0 record(s), 0 picture(s)")
    said.clear()
    assert probe.main(["--records", "1", "--chat-kind", "private"], backend=backend) == 0


def test_the_probe_says_when_the_database_cannot_be_read(tmp_path, capsys):
    probe = probe_module()
    broken = SimpleNamespace(recent_chats=lambda limit=0: None)
    assert probe.run(broken, say=print) == 2
    assert "FAIL" in capsys.readouterr().out
    with pytest.raises(SystemExit):
        probe.main(["--records", "0"], backend=broken)
    assert probe.bot_dir_of(tmp_path) == tmp_path
    (tmp_path / "dist").mkdir()
    (tmp_path / "dist" / "webot.exe").write_bytes(b"MZ")
    assert probe.bot_dir_of(tmp_path) == tmp_path / "dist" and probe.bot_dir_of(tmp_path, "x") == Path("x")


def test_the_probe_from_source_off_windows_exits_2(tmp_path):
    env = {k: v for k, v in os.environ.items() if k not in ("WEBOT_ENV_FILE",)}
    done = subprocess.run([sys.executable, "-X", "utf8", str(PROBE), "--bot-dir", str(tmp_path)], capture_output=True,
                          text=True, encoding="utf-8", timeout=120, env=env, cwd=str(tmp_path))
    assert done.returncode == 2 and "\nFAIL " in done.stdout                 # (here: no pywin32, no WCDB DLL)
    assert str(tmp_path) not in done.stdout
    gone = subprocess.run([sys.executable, "-X", "utf8", str(PROBE), "--bot-dir", str(tmp_path / "gone")],
                          capture_output=True, text=True, encoding="utf-8", timeout=120, env=env, cwd=str(tmp_path))
    assert gone.returncode == 2 and "FAIL the bot's folder is not there (--bot-dir)" in gone.stdout


def test_what_a_decoded_file_is_said_to_be(tmp_path):
    from PIL import Image

    def png(colour, size):
        out = io.BytesIO()
        Image.new("RGB", size, colour).save(out, "PNG")
        return out.getvalue()

    picture, other = png((200, 10, 10), (64, 48)), png((10, 200, 10), (30, 20))
    folder = tmp_path / "wechat" / "msg" / "attach" / "c" / "2026-11" / "Rec" / FOLDER / "Img"
    folder.mkdir(parents=True)
    (folder / "0").write_bytes(v2(picture))
    (folder / "1").write_bytes(other)
    (folder / "2").write_bytes(v2(b"wxgf" + b"\0" * 2000))
    ids = {"fullmd5": md5(picture), "head256md5": md5(other[:256])}
    sizes = {"datasize": len(picture), "thumbsize": len(other)}
    assert R._payload_facts(folder / "0", ids, sizes) == {"fmt": "png", "bytes": len(picture), "is": "datasize",
                                                          "px": "64x48", "md5": "fullmd5", "head256": False}
    assert R._payload_facts(folder / "1", ids, sizes) == {"fmt": "png", "bytes": len(other), "is": "thumbsize",
                                                          "px": "30x20", "md5": "other", "head256": True}
    wx = R._payload_facts(folder / "2", ids, sizes)
    assert (wx["fmt"], wx["bytes"], wx["px"], wx["md5"]) == ("wxgf", 2004, None, "other")
    assert R._payload_facts(folder / "nothing", ids, sizes) == {}

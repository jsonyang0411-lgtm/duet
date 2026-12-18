"""认出图片里的字给起草用 (PRM_PICTURE_TEXT, 2026-11-23, src/prm/picture_text.py): the words in a creator's picture, read on
this PC, go into her draft job after its 「[图片]」, masked like her own words; the pictures inside a forwarded 聊天记录
of a chat the bot drafts in say theirs on lines after the record's (or that this PC does not have them yet).  For a
text-only drafting model, which sees a picture as 「[图片]」 and nothing else.

The recognizer is a fake everywhere (nothing is OCRed on the Mac: a real Windows.Media.Ocr run cannot be tested here);
the PRM service, the relay and the masking are real (test_prm's Bot, test_group_link's linked group), the last part runs
the real WCDB backend over test_boss_groups_e2e's fake WeChat database with a record's picture in its attach folder.
Every name, number and line here is made up."""

import io
import json
import logging
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from PIL import Image

from test_forwarded_records import TITLE, as_message, record_xml
from test_group_link import BD, GROUP, gmsg, linked, setup as link_setup
from test_prm import CREATOR, Bot, Clock, config as prm_config

from src.prm import boss_groups as bg
from src.prm import picture_text as P
from src.prm.service import action_for_mac
from src.prm.store import HUMAN

ROOT = Path(__file__).resolve().parents[1]
PHONE = "13800001111"
ORDER = ["我的订单", "测试牌 复古巴拿马草帽 遮阳", "¥ 299.00", "颜色：米白 尺码：M", "已签收",
         f"收货人 小美 {PHONE}", "微信 abcdef_123"]
ORDER_TOLD = ("我的订单 / 测试牌 复古巴拿马草帽 遮阳 / ¥ 299.00 / 颜色：米白 尺码：M / 已签收 / 收货人 小美 〈手机1〉 / "
              "微信 ab****23")


class Ocr:
    """The recognizer as PictureText calls it, ``(image, timeout)``: answers ``lines`` (after ``delay`` seconds, after
    ``hook()``), every call written down (the picture's size, the time it was given)."""

    def __init__(self, lines=ORDER, delay=0.0, hook=None):
        self.lines, self.delay, self.hook = list(lines), delay, hook
        self.calls: list = []

    def __call__(self, image, timeout):
        self.calls.append((image.size, timeout))
        if self.hook is not None:
            self.hook()
        if self.delay:
            time.sleep(self.delay)
        return list(self.lines)


def picture(folder, name="shot.png", size=(750, 1624), colour=(250, 250, 250), fmt=None):
    """A picture file (its own bytes for each colour)."""
    path = Path(folder) / name
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, colour).save(path, fmt)
    return path


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 23, 10, 0, 0, 0, 0, -1)))


@pytest.fixture
def fast(monkeypatch):
    """Time limits a test can wait for."""
    monkeypatch.setattr(P, "MIN_SEC", 0.05)


# ── the reader ───────────────────────────────────────────────────────────────

def test_a_pictures_words_are_one_line_joined_squeezed_and_cut_at_300(tmp_path):
    reader = P.PictureText(Ocr(["  第一行   有空格 ", "", "第二行\t字", *["很长的一行" * 20] * 4]))
    text = reader.read(picture(tmp_path))
    assert text.startswith("第一行 有空格 / 第二行 字 / 很长的一行") and "\n" not in text
    assert len(text) == P.TEXT_CHARS and text.endswith("…")
    assert P.one_line("一\n二\n\n 三 ") == "一 / 二 / 三" and P.one_line([]) == "" and P.one_line(None) == ""


@pytest.mark.parametrize("words, cut", [
    ("字" * 290 + " 138 1234 5678", "字" * 290 + "…"),             # never part of a phone number
    ("字" * 295 + "13800001111", "字" * 295 + "…"),
    ("字" * 285 + "110101199001011234", "字" * 285 + "…"),            # nor of an ID number
    ("字" * 290 + "微信abcdefghij", "字" * 290 + "微信…"),            # nor of a 微信号
    ("字" * 296 + "，订单已签收", "字" * 296 + "，订单…"),               # words are cut where they are
    ("a" * 400, "a" * 299 + "…"),                                     # (a run no number could be)
], ids=["分隔手机号", "连续手机号", "证件", "微信号", "普通文字", "长英文"])
def test_a_cut_never_falls_inside_a_number_a_wechat_id_or_a_placeholder(words, cut):
    assert P.cut(words, P.TEXT_CHARS) == cut and len(cut) <= P.TEXT_CHARS
    assert P.cut("短的", 300) == "短的"
    assert P.cut("前面〈手机12〉后面", 6) == "前面…"                    # (a placeholder goes whole)


def test_a_big_picture_is_scaled_down_and_a_tiny_one_is_not_read(tmp_path):
    ocr = Ocr(["好"])
    reader = P.PictureText(ocr)
    # (the production PC's OcrEngine.MaxImageDimension is 10000: MAX_SIDE 6000 keeps a long screenshot readable)
    assert P.MAX_SIDE == 6000
    assert reader.read(picture(tmp_path, "long.png", (1500, 7500))) == "好"
    assert ocr.calls[-1][0] == (1200, 6000) and max(ocr.calls[-1][0]) == P.MAX_SIDE
    assert reader.read(picture(tmp_path, "tall.png", (1290, 2796))) == "好"
    assert ocr.calls[-1][0] == (1290, 2796)                                     # (a phone screenshot: as it is)
    assert reader.read(picture(tmp_path, "phone.png", (1170, 2532))) == "好"
    assert ocr.calls[-1][0] == (1170, 2532)                                     # (fits: as it is)
    assert reader.attempt(picture(tmp_path, "icon.png", (64, 64))).how == "small"
    assert reader.attempt(picture(tmp_path, "strip.png", (90, 200))).how == "small"
    assert len(ocr.calls) == 3                                                  # never asked for the small ones
    # turned as its EXIF says, any mode made RGB
    rgba = tmp_path / "rgba.png"
    Image.new("RGBA", (300, 200), (0, 0, 0, 0)).save(rgba)
    assert reader.read(rgba) == "好" and ocr.calls[-1][0] == (300, 200)


def test_a_slow_recognizer_is_given_up_and_a_job_has_one_time_for_all_its_pictures(tmp_path, fast, caplog):
    slow = Ocr(["慢"], delay=1.0)
    reader = P.PictureText(slow, picture_sec=0.2, job_sec=0.5)
    started = time.monotonic()
    result = reader.attempt(picture(tmp_path))
    assert (result.text, result.how, result.error) == ("", "timeout", "TimeoutError")
    assert time.monotonic() - started < 0.6 and slow.calls[0][1] <= 0.2       # (the recognizer is told its time)
    assert "was not read within 0.2 s; given up" in caplog.text
    # a job's pictures share JOB_SEC: two read in time, the third runs out of it, the fourth is not even started
    steady = Ocr(["稳"], delay=0.3)
    reader = P.PictureText(steady, picture_sec=1.0, job_sec=0.75)
    shots = [picture(tmp_path, f"{n}.png", colour=(n, n, n)) for n in range(4)]
    budget = reader.budget()
    assert [reader.attempt(shot, budget).how for shot in shots] == ["ok", "ok", "timeout", "no_time"]
    assert len(steady.calls) == 3 and steady.calls[2][1] < 0.3 and budget.left() == 0


def test_a_recognizer_that_hangs_stops_new_reads_until_it_ends(tmp_path, fast):
    release = threading.Event()
    hung = Ocr(["终于"], hook=release.wait)
    reader = P.PictureText(hung, picture_sec=0.1)
    assert [reader.attempt(picture(tmp_path, f"{n}.png", colour=(n, 0, 0))).how for n in range(4)] == [
        "timeout", "timeout", "busy", "busy"]
    assert len(hung.calls) == P.HUNG_MAX                                        # no third recognizer started
    release.set()
    time.sleep(0.2)
    hung.hook = None
    assert reader.read(picture(tmp_path, "after.png", colour=(0, 9, 0))) == "终于"


def test_the_same_picture_is_read_once_a_day(tmp_path):
    ocr = Ocr(["订单 已签收"])
    wall = [1_000_000.0]
    reader = P.PictureText(ocr, wall=lambda: wall[0])
    first = picture(tmp_path, "a.png")
    copy = tmp_path / "copy-of-a.png"
    shutil.copyfile(first, copy)
    assert reader.read(first) == reader.read(copy) == "订单 已签收"
    assert len(ocr.calls) == 1                                                  # (the same bytes: the same picture)
    assert reader.read(picture(tmp_path, "b.png", colour=(1, 2, 3))) == "订单 已签收" and len(ocr.calls) == 2
    wall[0] += P.CACHE_SEC + 1
    reader.read(first)
    assert len(ocr.calls) == 3                                                  # a day later: read again
    assert reader.attempt(first, cached=False).how == "ok" and len(ocr.calls) == 4


def test_without_the_windows_recognizer_nothing_is_read_and_nothing_ever_raises(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, "platform", "darwin")
    plain = P.PictureText()
    assert not plain.available and plain.attempt(picture(tmp_path)).how == "no_ocr"
    assert plain.read(picture(tmp_path)) == ""
    monkeypatch.setattr(sys, "platform", "win32")
    assert isinstance(P.PictureText()._ocr, P.WindowsReader)                    # (Windows: Windows.Media.Ocr)

    def boom(image, timeout):
        raise RuntimeError("Windows has no OCR language installed")

    broken = tmp_path / "broken.png"
    broken.write_bytes(b"\x89PNG not really")
    empty = tmp_path / "empty.png"
    empty.write_bytes(b"")
    for reader, path, how, error in (
            (P.PictureText(boom), picture(tmp_path), "failed", "RuntimeError"),
            (P.PictureText(Ocr()), broken, "failed", "UnidentifiedImageError"),
            (P.PictureText(Ocr()), tmp_path / "gone.png", "failed", "FileNotFoundError"),
            (P.PictureText(Ocr()), empty, "failed", "size"),
            (P.PictureText(lambda image, timeout: 42), picture(tmp_path, "odd.png", colour=(7, 7, 7)), "nothing", ""),
            (P.PictureText(lambda image, timeout: "一行\n两行"), picture(tmp_path, "str.png", colour=(8, 8, 8)), "ok", "")):
        result = reader.attempt(path)
        assert (result.how, result.error) == (how, error), path.name


def test_its_log_says_sizes_counts_and_seconds_never_a_word_of_the_picture(tmp_path, caplog, fast):
    with caplog.at_level(logging.DEBUG, logger="src.prm.picture_text"):
        reader = P.PictureText(Ocr())
        reader.read(picture(tmp_path))
        reader.read(picture(tmp_path))
        P.PictureText(Ocr(delay=0.5), picture_sec=0.1).read(picture(tmp_path, "x.png", colour=(1, 1, 1)))
    said = "\n".join(r.getMessage() for r in caplog.records)
    assert "a picture of 750x1624" in said and "7 line(s)" in said and "character(s)" in said
    for word in [*ORDER, "订单", "巴拿马", PHONE, "abcdef", "shot.png", str(tmp_path)]:
        assert word not in said, word


def test_the_windows_reader_runs_the_ocr_script_within_the_pictures_time(tmp_path):
    """WindowsReader on its own (the PowerShell run is a fake: no Windows here): win_ocr's script, the recognizer's
    lines with Windows' spaces between Chinese characters taken out, PowerShell's own time limit the read's."""
    runs = []

    def runner(cmd, **kwargs):
        runs.append((cmd, kwargs))
        out = ['{"t": "订 单 已 签 收", "x": 1, "y": 2, "w": 30, "h": 9}', "not json", '{"t": "¥ 299.00"}']
        return SimpleNamespace(returncode=0, stdout="\n".join(out), stderr="")

    reader = P.WindowsReader(runner=runner)
    reader._powershell = "powershell.exe"                                      # (found once, as ``prepare`` does)
    image = Image.new("RGB", (400, 300), "white")
    assert reader(image, 5.0) == ["订单已签收", "¥ 299.00"]
    [(cmd, kwargs)] = runs
    assert cmd[0] == "powershell.exe" and cmd[-2:] == ["-Command", "-"] and "Windows.Media.Ocr" in kwargs["input"]
    assert kwargs["timeout"] == 5.0 and kwargs["env"]["WEBOT_OCR_LANGS"].startswith("zh-Hans-CN")
    assert not os.path.exists(kwargs["env"]["WEBOT_OCR_IMAGE"])                 # (the temp picture is gone)
    reader(image, 0.2)
    assert runs[-1][1]["timeout"] == 1.0                                        # (never less than a second)


# ── her picture: a line of her job ───────────────────────────────────────────

def bot_with(clock, tmp_path, ocr=None, backend=None, **prm):
    b = Bot(clock, tmp_path, **prm)
    if ocr is not None:
        b.prm.picture_text = P.PictureText(ocr)
    if backend is not None:
        b.prm.boss_groups.attach(backend)
    b.prm.register(CREATOR, "小美", "测试达人")
    return b


@pytest.fixture
def stop():
    made = []
    yield made.append
    for b in made:
        b.prm.stop()
        b.relay.stop()


def her_picture(b, folder, name="图片-1.jpg", **kw):
    """She sends a picture; the relay finds its file (``resolve``) as it does on the PC."""
    path = picture(folder, f"wechat-{name}.png", **kw)
    with patch("src.relay.service.resolve", return_value=(str(path), name, "")):
        b.prm.handle(b.msg("[图片]", msg_type=3))


def lines_of(job):
    """A job's lines, a line's "[11-23 10:00] " time taken off."""
    return [line.split("] ", 1)[1] if line.startswith("[") and "] " in line[:16] else line
            for line in job["text"].split("\n")]


def test_her_pictures_words_follow_its_line_masked_like_the_words_she_types(clock, tmp_path, stop):
    b = bot_with(clock, tmp_path, Ocr())
    stop(b)
    her_picture(b, tmp_path)
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert lines_of(job) == [f"[图片]（图里的字：{ORDER_TOLD}）"]
    assert PHONE not in job["text"] and PHONE not in job["meta"] and "abcdef_123" not in job["text"]
    assert [f["name"] for f in b.relay.store.files(job["id"])] == ["图片-1.jpg"]    # (the picture goes as it did)
    # the number she types later is the same placeholder, and a sample order still gets the number back
    clock.now += 60
    b.prm.handle(b.msg(f"电话是 {PHONE}"))
    later = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert lines_of(later)[-1] == "电话是 〈手机1〉"
    party = b.prm.store.party_by_wxid(CREATOR)
    action = {"receiver": {"name": "小美", "phone": "〈手机1〉", "address": "测试省测试市测试路 1 号"}}
    assert action_for_mac(action, b.prm.store.tokens(party["id"]))[0]["receiver"]["phone"] == PHONE


def test_a_picture_with_no_words_or_the_switch_off_leaves_the_job_as_it_was(clock, tmp_path, stop):
    """Nothing read (a photo of a hat): the line is 「[图片]」 as before; the switch off (no reader given), a record's
    pictures there or not: the job's text and meta to the byte as a bot without the feature makes them."""
    record = as_message(record_xml([("1", "小美", "要这顶", []), ("2", "小美", "", [])]))
    answers = []
    for ocr in (None, Ocr([]), Ocr(["  ", ""])):
        clock.now = time.mktime((2026, 11, 23, 10, 0, 0, 0, 0, -1))
        b = bot_with(clock, tmp_path / str(len(answers)), ocr, backend=Pictures() if ocr is None else None)
        stop(b)
        her_picture(b, tmp_path / str(len(answers)))
        clock.now += 60
        b.prm.handle(b.msg("[文件]", msg_type=49, special=record["special"], message_id="rec1"))
        answers.append([(j["text"], j["meta"]) for j in b.relay.store.list_jobs()])
    assert answers[0] == answers[1] == answers[2]
    assert [lines_of({"text": t}) for t, _ in answers[0]] == [["[图片]", f"[聊天记录：{TITLE}] 小美：要这顶；小美：[图片]"]]


def test_a_slow_recognizer_only_delays_her_job_a_little_and_the_same_picture_is_read_once(clock, tmp_path, stop, fast):
    slow = Ocr(delay=1.0)
    b = bot_with(clock, tmp_path)
    stop(b)
    b.prm.picture_text = P.PictureText(slow, picture_sec=0.2)
    started = time.monotonic()
    her_picture(b, tmp_path)
    assert time.monotonic() - started < 0.8
    assert lines_of(b.relay.store.list_jobs()[0]) == ["[图片]"]                  # (given up: the line as before)
    ocr = Ocr()
    b.prm.picture_text = P.PictureText(ocr)
    for n in range(2):
        clock.now += 600
        her_picture(b, tmp_path / "again")                                     # (the same bytes twice)
    texts = [j["text"] for j in b.relay.store.list_jobs()]
    assert sum(t.count("（图里的字：") for t in texts) == 2 and len(ocr.calls) == 1


def test_the_chat_windows_screenshot_is_never_read_as_her_picture(clock, tmp_path, stop):
    ocr = Ocr()
    b = bot_with(clock, tmp_path, ocr)
    stop(b)
    her_picture(b, tmp_path, name="聊天截图-1.jpg")                            # (the relay's fallback: the whole chat)
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert lines_of(job) == ["[图片]"] and ocr.calls == []


def test_her_picture_read_while_a_person_takes_the_chat_is_recorded_with_its_words(clock, tmp_path, stop):
    """The words go the way her line goes: an operator takes the chat while the picture is read, and the deal's record
    of her line (the next draft hears it) has them, masked."""
    b = bot_with(clock, tmp_path)
    stop(b)
    party = b.prm.store.party_by_wxid(CREATOR)
    deal = b.prm.store.deal_of(party["id"])
    b.prm.picture_text = P.PictureText(Ocr(hook=lambda: b.prm.store.update_deal(
        deal["id"], clock.now, mode=HUMAN, mode_until=clock.now + 3600)))
    her_picture(b, tmp_path)
    assert b.relay.store.list_jobs() == []
    [event] = b.prm.store.events(deal["id"], kinds=("creator_message",))
    assert event["detail"]["text"].endswith(f"[图片]（图里的字：{ORDER_TOLD}）")


# ── a forwarded 聊天记录's pictures ──────────────────────────────────────────

class Pictures:
    """The WCDB backend as PRM asks it for a 聊天记录's pictures (``record_picture``): ``files`` {place: path} it has,
    ``absent`` the places WeChat did not download yet (a picture of the record without its file: a ``diag``); every
    question written down."""

    def __init__(self, files=None, absent=()):
        self.files, self.absent = dict(files or {}), set(absent)
        self.asked: list = []

    def own_wxid(self):
        return "wxid_me01"

    def record_picture(self, chat, message_id, item):
        self.asked.append((chat, message_id, item))
        if item in self.files:
            return str(self.files[item]), None
        if item in self.absent:
            return None, {"item": {"tokens": []}, "found": []}
        return None, None


SHE_FORWARDS = [("1", "小美", "这顶还有吗", []), ("2", "小美", "", []), ("1", "老板测试", "有的", []),
                ("2", "小美", "", []), ("1", "小美", "好", [])]


def test_a_record_she_forwards_tells_what_its_pictures_say_and_which_this_pc_lacks(clock, tmp_path, stop):
    ocr = Ocr(["订单 已签收", f"电话 {PHONE}"])
    backend = Pictures({"2": picture(tmp_path, "r2.png")}, absent={"4"})
    b = bot_with(clock, tmp_path, ocr, backend=backend)
    stop(b)
    record = as_message(record_xml(SHE_FORWARDS))
    b.prm.handle(b.msg("[文件]", msg_type=49, special=record["special"], message_id="rec1"))
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert lines_of(job) == [f"[聊天记录：{TITLE}] 小美：这顶还有吗；小美：[图片]；老板测试：有的；小美：[图片]；小美：好",
                             "（聊天记录里第 2 条的图，图里的字：订单 已签收 / 电话 〈手机1〉）",
                             "（聊天记录里第 4 条的图这台电脑上还没有，读不了）"]
    assert b.relay.store.files(job["id"]) == []                                # (never the job's attachments)
    assert [item for _, _, item in backend.asked] == ["2", "4"] and backend.asked[0][:2] == (CREATOR, "rec1")
    assert PHONE not in job["text"]


def test_a_records_notes_have_their_own_limits_and_the_record_line_keeps_its_own(clock, tmp_path, stop):
    """The first RECORD_PICTURES pictures only, RECORD_NOTES_CHARS added at most (a picture's words cut to fit, never
    inside a number); a record line of RECORD_CHARS keeps all of it, the notes after it."""
    words = ["这是一段很长的订单截图上的字" * 30]
    places = {str(n): picture(tmp_path, f"p{n}.png", colour=(n, n, n)) for n in range(5, 11)}
    backend = Pictures(places)
    b = bot_with(clock, tmp_path, Ocr(words), backend=backend)
    stop(b)
    items = [("1", "小美", "说了很长的一段话" * 40, [])] * 4 + [("2", "小美", "", [])] * 6
    record = as_message(record_xml(items))
    b.prm.handle(b.msg("[文件]", msg_type=49, special=record["special"], message_id="rec2"))
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    head, *notes = lines_of(job)
    assert len(head) == 1000 and head.startswith("[聊天记录") and head.endswith("…（共 10 条）")
    assert len(notes) == 3 and sum(len(n) + 1 for n in notes) <= P.RECORD_NOTES_CHARS
    assert [n.split(" 条的图")[0] for n in notes] == ["（聊天记录里第 5", "（聊天记录里第 6", "（聊天记录里第 7"]
    assert all(n.endswith("…）") for n in notes) and all(len(n) <= P.TEXT_CHARS + 21 for n in notes)
    assert len(backend.asked) == 3                                              # (no room left: no more asked)
    # at most RECORD_PICTURES of a record looked at
    asked = Pictures({}, absent={str(n) for n in range(5, 11)})
    b2 = bot_with(clock, tmp_path / "b2", Ocr(), backend=asked)
    stop(b2)
    b2.prm.handle(b2.msg("[文件]", msg_type=49, special=record["special"], message_id="rec3"))
    assert [item for _, _, item in asked.asked] == ["5", "6", "7", "8"]


def test_a_preview_only_record_or_a_backend_without_record_pictures_adds_nothing(clock, tmp_path, stop):
    b = bot_with(clock, tmp_path, Ocr(), backend=SimpleNamespace(own_wxid=lambda: "wxid_me01"))   # (the Mac's edge)
    stop(b)
    record = as_message(record_xml(SHE_FORWARDS))
    b.prm.handle(b.msg("[文件]", msg_type=49, special=record["special"], message_id="rec1"))
    assert "（聊天记录里" not in b.relay.store.list_jobs()[0]["text"]
    backend = Pictures({"1": picture(tmp_path)})
    b2 = bot_with(clock, tmp_path / "b2", Ocr(), backend=backend)
    stop(b2)
    preview = as_message(record_xml(SHE_FORWARDS, des="小美: [图片]", how="broken"))
    b2.prm.handle(b2.msg("[文件]", msg_type=49, special=preview["special"], message_id="rec4"))
    assert "（聊天记录里" not in b2.relay.store.list_jobs()[0]["text"] and backend.asked == []


# ── a group the bot drafts in ────────────────────────────────────────────────

@pytest.fixture
def group(clock, tmp_path, request):
    b = link_setup(clock, tmp_path, **getattr(request, "param", {}))
    shots = Pictures()
    b.backend.record_picture = shots.record_picture
    b.shots = shots
    b.prm.picture_text = P.PictureText(Ocr(["测试牌 草帽 已签收", f"老板测试 {PHONE}"]))
    linked(b, member=1)
    yield b
    b.prm.stop()
    b.relay.stop()


def test_a_record_her_shang_wu_forwards_in_a_linked_group_tells_its_pictures_in_the_groups_lines(group, tmp_path):
    """Another member's (her 商务's) record is context only: its kept line has the notes after it, masked as her words
    are in the group (the boss's name as 老板, her number her placeholder), told to her next job (``job_group``)."""
    group.shots.files["2"] = picture(tmp_path, "g2.png")
    group.shots.absent.add("4")
    record = as_message(record_xml(SHE_FORWARDS))
    assert group.prm.handle(gmsg(group, "[文件]", sender=BD, msg_type=49, special=record["special"])) is True
    [kept] = group.prm.boss_groups.job_group(GROUP)["lines"]
    assert kept["text"].split("\n") == ["[聊天记录] 她：这顶还有吗；她：[图片]；老板：有的；她：[图片]；她：好",
                                        "（聊天记录里第 2 条的图，图里的字：测试牌 草帽 已签收 / 老板 〈手机1〉）",
                                        "（聊天记录里第 4 条的图这台电脑上还没有，读不了）"]
    group.clock.now += 30
    group.prm.handle(gmsg(group, "那就要这顶"))
    job = group.relay.store.latest_open(GROUP, drafts_only=True, system=False)
    meta = json.loads(job["meta"])
    assert [x["text"] for x in meta["group"]["lines"]] == [kept["text"]]
    assert PHONE not in job["meta"] and "老板测试" not in job["meta"]
    party = group.prm.store.party_by_wxid(CREATOR)
    assert group.prm.store.tokens(party["id"])["〈手机1〉"][1] == PHONE


def test_her_own_record_in_the_group_is_looked_at_once_and_its_notes_are_in_her_job(group, tmp_path):
    group.shots.files["2"] = picture(tmp_path, "g2.png")
    record = as_message(record_xml(SHE_FORWARDS))
    group.prm.handle(gmsg(group, "[文件]", msg_type=49, special=record["special"]))
    job = group.relay.store.latest_open(GROUP, drafts_only=True, system=False)
    assert lines_of(job)[-1] == "（聊天记录里第 2 条的图，图里的字：测试牌 草帽 已签收 / 老板 〈手机1〉）"
    assert [item for _, _, item in group.shots.asked] == ["2", "4"]            # (asked once, not again by ``_take``)
    assert group.prm.picture_text._ocr.calls and len(group.prm.picture_text._ocr.calls) == 1


@pytest.mark.parametrize("group", [{"prm_group_her_side": "on"}], indirect=True)
def test_a_record_of_her_side_in_the_group_is_drafted_as_hers_with_its_pictures_notes(group, tmp_path):
    """她那边的人 (PRM_GROUP_HER_SIDE on): her 商务's record is drafted as hers (``_take`` with ``side``): marked, its
    pictures' notes after it, masked."""
    group.shots.files["2"] = picture(tmp_path, "g2.png")
    record = as_message(record_xml(SHE_FORWARDS))
    group.prm.handle(gmsg(group, "[文件]", sender=BD, msg_type=49, special=record["special"]))
    job = group.relay.store.latest_open(GROUP, drafts_only=True, system=False)
    assert lines_of(job)[0].startswith(bg.HER_SIDE_MARK + "[聊天记录] ")
    assert lines_of(job)[1:] == ["（聊天记录里第 2 条的图，图里的字：测试牌 草帽 已签收 / 老板 〈手机1〉）"]
    assert group.prm.boss_groups.job_group(GROUP)["lines"] == []               # (hers: no context line)


def test_a_records_kept_line_with_notes_has_room_for_them_and_one_without_is_cut_as_before(group):
    record = "[聊天记录] " + "她：想要白色；" * 160                       # (longer than any record line: cut as before)
    notes = "\n" + "\n".join(P.RECORD_READ.format(n=n, text="字" * 180) for n in range(2, 6))
    assert bg.line_chars(record) == bg.RECORD_LINE_CHARS and bg.line_chars("好") == bg.LINE_CHARS
    assert bg.line_chars(record + notes) == bg.RECORD_LINE_CHARS + P.RECORD_NOTES_CHARS
    told = record[:1000] + notes
    group.prm.boss_groups.add_context(GROUP, "群成员", told, group.clock.now)
    assert group.prm.boss_groups.job_group(GROUP)["lines"][-1]["text"] == told        # (kept whole)
    group.prm.boss_groups.add_context(GROUP, "群成员", record, group.clock.now)
    assert group.prm.boss_groups.job_group(GROUP)["lines"][-1]["text"] == record[:bg.RECORD_LINE_CHARS]
    # her 三方群's lines on the deal (``_group_line``): the same room
    party = group.prm.store.party_by_wxid(CREATOR)
    group.prm._group_line(party, GROUP, "boss", told, group.clock.now, group.clock.now)
    group.prm._group_line(party, GROUP, "boss", record, group.clock.now, group.clock.now)
    kept = [ev["detail"]["text"] for ev in group.prm.store.events(party["id"], kinds=("group_line",))]
    assert told in kept and record[:bg.RECORD_LINE_CHARS] in kept


# ── the real backend: the boss's record in his group reaches her 开场白 ────────

def test_the_bosss_record_in_his_group_tells_her_opening_what_its_picture_says(tmp_path, monkeypatch):
    """The real WCDB backend over a fake WeChat 4 database (test_boss_groups_e2e), the picture inside the boss's record
    in the chat's attach folder under its md5 (record_pictures proves it so): the group 开场白's job hears the record and,
    after it, the words of its picture, the boss as 老板, her number masked; the picture is no attachment."""
    from test_boss_groups_e2e import BOSS, BOSS_NAME, GROUP as BOSS_GROUP, HER_NAME, World, boss_makes, opening_asked
    from test_chat_peek import record_msg, recordinfo
    from test_chat_peek_records import md5, pic_item, put, text_item

    from src.wechat import wcdb_backend

    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(wcdb_backend, "VERIFY_PAUSE_SEC", 0)
    world = World(tmp_path)
    try:
        run = world.run(wechat_data_dir=str(tmp_path / "wechat"))
        ocr = Ocr(["测试牌 复古草帽 ¥299", f"{BOSS_NAME} 已签收 {PHONE}"])
        run.prm.picture_text = P.PictureText(ocr)
        assert run.prm.boss_groups.scan() == 0
        boss_makes(world)
        shot = io.BytesIO()
        Image.new("RGB", (600, 1200), (240, 240, 240)).save(shot, "JPEG")
        data = shot.getvalue()
        at = world.clock.now - 20
        info = recordinfo(f"{HER_NAME}和{BOSS_NAME}的聊天记录", [text_item(HER_NAME, "想要这顶"),
                                                                   pic_item(name=HER_NAME, full=data)])
        world.db.say(BOSS_GROUP, BOSS, f"{BOSS}:\n{record_msg(info)}", at, local_type=49)
        put(tmp_path, BOSS_GROUP, "{m}/Img", f"{md5(data)}.jpg", data, at)
        run.poll()
        assert run.scan() == 1
        run.poll()
        opening_asked(world, run)
        [job] = world.jobs()
        lines = json.loads(job["meta"])["group"]["lines"]
        assert lines[-1]["who"] == "老板" and lines[-1]["text"].split("\n") == [
            "[聊天记录] 她：想要这顶；她：[图片]",
            "（聊天记录里第 2 条的图，图里的字：测试牌 复古草帽 ¥299 / 老板 已签收 〈手机1〉）"]
        assert BOSS_NAME not in job["meta"] and PHONE not in job["meta"] and len(ocr.calls) == 1
        assert world.relay_store.files(job["id"]) == []
    finally:
        world.stop()


# ── the switch, the bot's wiring, the tool ──────────────────────────────────

def test_the_bot_gives_the_reader_to_the_prm_service_only_with_the_switch_on(tmp_path):
    from src.bot import Bot as RealBot
    from src.relay.service import ClaudeRelay
    from src.relay.store import RelayStore
    from src.web.server import register_prm

    for switch in ("on", "off"):
        backend = SimpleNamespace(send_text=lambda chat, text: True)
        relay = ClaudeRelay(prm_config(), store=RelayStore(":memory:"), files_dir=tmp_path / switch,
                            send=lambda chat, text: True)
        prm = RealBot._start_prm(prm_config(prm_picture_text=switch), SimpleNamespace(_store=None), backend, relay)
        try:
            assert isinstance(prm.picture_text, P.PictureText) if switch == "on" else prm.picture_text is None
        finally:
            register_prm(None)
            prm.stop()
            relay.stop()


def tool():
    import importlib.util
    spec = importlib.util.spec_from_file_location("picture_text_try", ROOT / "tools/picture_text_try.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_tool_says_for_each_picture_how_it_went_and_the_words_only_when_asked(tmp_path):
    t = tool()
    good = picture(tmp_path, "订单截图.png")
    blank = picture(tmp_path, "blank.png", colour=(1, 1, 1))
    out = io.StringIO()

    def ocr(image, timeout):
        return ORDER if image.getpixel((0, 0)) == (250, 250, 250) else []

    assert t.main([str(good), str(blank), str(tmp_path / "gone.png")], reader=P.PictureText(ocr), out=out) == 1
    rows = out.getvalue().splitlines()
    assert [r.split(",")[0] for r in rows] == ["1. ok", "2. nothing read", "3. failed (FileNotFoundError)"]
    assert rows[0].endswith(f", {len(P.one_line(ORDER))} characters") and " s, " in rows[0]
    said = out.getvalue()
    for word in ("订单", PHONE, "订单截图", "blank", "gone"):
        assert word not in said, word
    out = io.StringIO()
    assert t.main(["--show", str(good), str(good)], reader=P.PictureText(ocr), out=out) == 0
    assert out.getvalue().splitlines() == [out.getvalue().splitlines()[0], f"   {P.one_line(ORDER)}",
                                           out.getvalue().splitlines()[2], f"   {P.one_line(ORDER)}"]


def test_the_tool_on_a_computer_without_the_windows_recognizer_says_so_and_ends(tmp_path):
    if sys.platform == "win32":
        pytest.skip("this computer has the Windows recognizer")
    run = subprocess.run([sys.executable, "-X", "utf8", str(ROOT / "tools/picture_text_try.py"),
                          str(picture(tmp_path))], capture_output=True, text=True, timeout=60, cwd=tmp_path)
    assert run.returncode == 2 and run.stdout == "" and "Windows.Media.Ocr" in run.stderr
    usage = subprocess.run([sys.executable, str(ROOT / "tools/picture_text_try.py")], capture_output=True, text=True,
                           timeout=60, cwd=tmp_path)
    assert usage.returncode == 2

"""读聊天's file route (CLAUDE_RELAY_READ_CHATS, 2026-12-10): ``GET /relay/chat/file?ref=&id=`` hands over the bytes of the
file a FILE message names (an agency's .xlsx to fill in, a .pptx template, a PDF brief), read-only, beside ``/relay/chat/image``.

The file is the one WeChat downloaded to this PC for THAT message, found as the relay finds a file it forwards for a task
(``src/relay/attachments.py``: ``msg/file/<YYYY-MM>/`` of WeChat 4, ``name(1).ext`` for a second copy, the size the message's
XML says) and PROVEN to be its (``prove_received_file``): never "the newest file of that name" when two could be it.  Not
downloaded (WeChat does that when someone opens a file): 404 ``absent``; several candidates: 404 ``unproven``; over 20 MB:
413.  Same switch, token, per-minute limit, chat resolution and refusals as the picture route.

The real WcdbBackend over the fake WeChat 4 database of tests/test_boss_groups_backend.py (as tests/test_chat_peek.py), the
real relay HTTP server on 127.0.0.1.  Every name, id and file here is made up; everything is written under ``tmp_path``
(the working directory and the home directory too).
"""

import hashlib
import logging
import os
import time
import urllib.parse
from pathlib import Path
from xml.sax.saxutils import escape

import pytest

from test_boss_groups_backend import BOSS, BOSS_NAME, GROUP, GROUP_NAME, HER, HER_NAME
from test_chat_peek import bots, chats, clock, db  # noqa: F401 (fixtures)

from src.relay import attachments
from src.relay import peek as P
from src.relay.attachments import prove_received_file, received_file_candidates

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
FORM = "直播间上播表 12月10日 (终稿)[v2].xlsx"            # a Chinese name with spaces and brackets
DATA = b"PK\x03\x04" + bytes(range(256)) * 8                # an .xlsx's first bytes and some more
SECRET = "wxid_secret0000000a"


@pytest.fixture(autouse=True)
def _home_in_tmp(tmp_path, monkeypatch):
    """The relay also looks in the home directory's WeChat folders (attachments ``_data_dirs``): this machine's are not
    seen; and nothing is written outside ``tmp_path``."""
    monkeypatch.chdir(tmp_path)
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setattr(Path, "home", classmethod(lambda cls: home))
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))


def file_msg(name, size=None, md5=None):
    """A file message's XML as WeChat 4 writes it: its name, its size (``appattach/totallen``) and its md5."""
    extra = f"<md5>{md5}</md5>" if md5 else ""
    total = f"<totallen>{size}</totallen>" if size is not None else ""
    return (f"<msg><appmsg><title>{escape(name)}</title><type>6</type>"
            f"<appattach>{total}<fileext>{escape(os.path.splitext(name)[1][1:])}</fileext></appattach>{extra}"
            f"</appmsg></msg>")


def put_file(tmp_path, at, name, data=DATA, folder=("msg", "file")):
    """A file where WeChat 4 keeps what it downloaded (msg/file/<YYYY-MM>/), in the month of the message."""
    where = tmp_path / "wechat" / Path(*folder) / time.strftime("%Y-%m", time.localtime(at))
    where.mkdir(parents=True, exist_ok=True)
    path = where / name
    path.write_bytes(data)
    return path


def md5(data):
    return hashlib.md5(data).hexdigest()


def line_of(bot, chat, kind="file", index=-1):
    lines = [ln for ln in bot.get(f"/relay/chat?ref={bot.ref(chat)}")[1]["lines"] if ln["kind"] == kind]
    return lines[index]


def file_path(bot, chat, message_id):
    return f"/relay/chat/file?ref={bot.ref(chat)}&id={message_id}"


ABSENT = {"error": "not found", "absent": True, "why": "这个文件还没有下载到这台电脑上：请在电脑微信里点开它"}
UNPROVEN = {"error": "not found", "unproven": True, "why": "这台电脑上有同名的文件，分不清是不是这一个"}
NOT_A_FILE = {"error": "not found", "why": "这条消息不是文件"}


# ── a file that is on this PC ────────────────────────────────────────────────

def test_a_file_is_served_with_its_type_its_length_and_its_name_percent_encoded(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg(FORM, len(DATA)), t, local_type=49)
    put_file(tmp_path, t, FORM)
    bot = bots(chats, tmp_path)
    message = line_of(bot, BOSS)
    assert message["text"] == f"[文件] {FORM}"
    status, data, headers = bot.get(file_path(bot, BOSS, message["id"]), raw=True)
    assert (status, data) == (200, DATA)
    assert headers["Content-Type"] == XLSX and headers["Content-Length"] == str(len(DATA))
    name = headers["X-Relay-File-Name"]
    assert name.isascii() and " " not in name and "[" not in name and "%20" in name and "%5B" in name
    assert urllib.parse.unquote(name) == FORM
    assert [p.read_bytes() for p in (tmp_path / "wechat").rglob("*.xlsx")] == [DATA]          # (read-only)


@pytest.mark.parametrize("name, kind", [("方案.pptx", "application/vnd.openxmlformats-officedocument.presentationml."
                                                      "presentation"), ("旧版.ppt", "application/vnd.ms-powerpoint"),
                                       ("合同.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml."
                                                    "document"), ("合同.doc", "application/msword"),
                                       ("brief.pdf", "application/pdf"), ("旧表.xls", "application/vnd.ms-excel"),
                                       ("名单.csv", "text/csv"), ("说明.txt", "text/plain"),
                                       ("素材.zip", "application/zip"), ("图.png", "image/png"),
                                       ("图.JPG", "image/jpeg"), ("奇怪.abc", "application/octet-stream"),
                                       ("没有后缀", "application/octet-stream")])
def test_the_content_type_goes_by_the_extension(tmp_path, chats, bots, clock, name, kind):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg(name, len(DATA)), t, local_type=49)
    put_file(tmp_path, t, name)
    bot = bots(chats, tmp_path)
    status, data, headers = bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"]), raw=True)
    assert (status, data, headers["Content-Type"]) == (200, DATA, kind)
    assert urllib.parse.unquote(headers["X-Relay-File-Name"]) == name


def test_a_file_in_a_group_and_in_the_older_folder_of_wechat_3(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(GROUP, HER, f"{HER}:\n{file_msg('报价.pdf', len(DATA))}", t, local_type=49)
    put_file(tmp_path, t, "报价.pdf", folder=("FileStorage", "File"))
    bot = bots(chats, tmp_path)
    status, data, headers = bot.get(file_path(bot, GROUP, line_of(bot, GROUP)["id"]), raw=True)
    assert (status, data, headers["Content-Type"]) == (200, DATA, "application/pdf")


def test_a_second_copy_of_a_name_is_the_file_when_it_is_the_only_one(tmp_path, chats, bots, clock):
    """WeChat writes a second download of a name as ``name(1).ext``: with nothing else of that name it is the file."""
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    put_file(tmp_path, t, "名单(1).xlsx")
    bot = bots(chats, tmp_path)
    status, data, headers = bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"]), raw=True)
    assert (status, data) == (200, DATA) and urllib.parse.unquote(headers["X-Relay-File-Name"]) == "名单.xlsx"


def test_a_file_the_chat_reaches_by_two_folders_is_one_file(tmp_path, chats, bots, clock):
    """The same folder found through two of the places looked in is no second candidate."""
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    put_file(tmp_path, t, "名单.xlsx")
    docs = tmp_path / "home" / "Documents"
    docs.mkdir()
    try:
        os.symlink(tmp_path / "wechat", docs / "xwechat_files", target_is_directory=True)
    except (OSError, NotImplementedError):
        pytest.skip("no symbolic links here")
    bot = bots(chats, tmp_path)
    assert bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"]), raw=True)[:2] == (200, DATA)


# ── not on this PC, and not provable ─────────────────────────────────────────

def test_a_file_wechat_has_not_downloaded_is_absent_and_says_what_to_do(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    bot = bots(chats, tmp_path)
    message = line_of(bot, BOSS)
    assert bot.get(file_path(bot, BOSS, message["id"])) == (404, ABSENT)
    put_file(tmp_path, t, "别的名单.xlsx")                                  # (another name)
    put_file(tmp_path, t - 40 * 86400, "名单.xlsx")                        # (the month of something long ago)
    assert bot.get(file_path(bot, BOSS, message["id"])) == (404, ABSENT)
    put_file(tmp_path, t, "名单.xlsx", data=DATA[:100])                    # (the download is not done: its size is not the message's)
    assert bot.get(file_path(bot, BOSS, message["id"])) == (404, ABSENT)


def test_two_files_of_the_name_cannot_be_told_apart_and_are_not_guessed(tmp_path, chats, bots, clock):
    """A name sent twice: ``name.xlsx`` and ``name(1).xlsx``, one size.  Never "the newest"."""
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    older = put_file(tmp_path, t, "名单.xlsx", data=b"A" * len(DATA))
    newer = put_file(tmp_path, t, "名单(1).xlsx", data=b"B" * len(DATA))
    os.utime(older, (t, t))
    os.utime(newer, (t + 60, t + 60))
    bot = bots(chats, tmp_path)
    assert bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"])) == (404, UNPROVEN)
    newer.unlink()                                                          # (one left: it is the file)
    assert bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"]), raw=True)[:2] == (200, b"A" * len(DATA))


def test_the_size_in_the_message_tells_two_files_apart(tmp_path, chats, bots, clock):
    t = clock.now - 100
    mine = b"M" * 700
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(mine)), t, local_type=49)
    put_file(tmp_path, t, "名单.xlsx", data=DATA)
    put_file(tmp_path, t, "名单(1).xlsx", data=mine)
    bot = bots(chats, tmp_path)
    assert bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"]), raw=True)[:2] == (200, mine)


def test_the_md5_in_the_message_tells_two_files_of_one_size_apart(tmp_path, chats, bots, clock):
    t = clock.now - 100
    mine, other = b"M" * 700, b"N" * 700
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", 700, md5(mine)), t, local_type=49)
    put_file(tmp_path, t, "名单.xlsx", data=other)
    put_file(tmp_path, t, "名单(1).xlsx", data=mine)
    put_file(tmp_path, t, "名单(2).xlsx", data=mine)                        # (a third, the same bytes: still that file)
    bot = bots(chats, tmp_path)
    assert bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"]), raw=True)[:2] == (200, mine)


def test_a_file_whose_bytes_are_not_the_md5_of_the_message_is_not_handed_over(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", 700, md5(b"M" * 700)), t, local_type=49)
    put_file(tmp_path, t, "名单.xlsx", data=b"N" * 700)
    bot = bots(chats, tmp_path)
    assert bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"])) == (404, UNPROVEN)


def test_prove_received_file_and_the_candidates(tmp_path, clock):
    """The lookup the relay forwards files with, and what the route adds to it."""
    t = clock.now - 100
    base = tmp_path / "wechat"
    first = put_file(tmp_path, t, "报告.pdf", data=b"1" * 10)
    second = put_file(tmp_path, t, "报告(1).pdf", data=b"2" * 10)
    os.utime(first, (t, t))
    os.utime(second, (t + 5, t + 5))
    msg = {"file_name": "报告.pdf", "file_size": 10, "timestamp": t, "media_base_dir": str(base)}
    config = type("C", (), {"wechat_data_dir": str(base)})()
    assert received_file_candidates([base], "报告.pdf", 10, t) == [second, first]          # (the newest first)
    assert attachments.locate_received_file([base], "报告.pdf", 10, t) == second          # (the relay's own lookup: unchanged)
    assert prove_received_file(config, msg) == ("unproven", None)
    assert prove_received_file(config, msg, md5(b"1" * 10)) == ("found", first)
    assert prove_received_file(config, msg, md5(b"3" * 10)) == ("unproven", None)
    assert prove_received_file(config, {**msg, "file_name": "../报告.pdf"}) == ("absent", None)
    assert prove_received_file(config, {**msg, "file_name": "没有.pdf"}) == ("absent", None)
    assert prove_received_file(config, {**msg, "file_size": 11}) == ("absent", None)       # (still downloading)
    second.unlink()
    assert prove_received_file(config, msg) == ("found", first)


def test_a_name_alone_proves_nothing_no_md5_and_no_size_is_never_found(tmp_path, clock):
    """Review N1 (the reviewer's p_bot.py): a message that names a file but carries neither its md5 nor its size is not
    answered with "the only file of that name" (it may be somebody else's file, on this PC for another reason)."""
    t = clock.now - 100
    base = tmp_path / "wechat"
    owner = put_file(tmp_path, t, "名单.xlsx", data=b"OWNER PRIVATE BOOK " * 50)
    config = type("C", (), {"wechat_data_dir": str(base)})()
    msg = {"file_name": "名单.xlsx", "file_size": 0, "timestamp": t, "media_base_dir": str(base)}
    assert received_file_candidates([base], "名单.xlsx", 0, t) == [owner]                 # (it IS there ...)
    assert prove_received_file(config, msg) == ("unproven", None)                          # (... and is not handed over)
    assert prove_received_file(config, {**msg, "file_size": None}) == ("unproven", None)
    assert prove_received_file(config, msg, "not-an-md5") == ("unproven", None)            # (a malformed md5 is no md5)
    assert prove_received_file(config, msg, md5(b"someone else's file")) == ("unproven", None)
    assert prove_received_file(config, {**msg, "file_size": owner.stat().st_size}) == ("found", owner)   # (a size, one candidate)
    assert prove_received_file(config, {**msg, "file_size": 7}) == ("absent", None)        # (a size the file does not have)
    assert prove_received_file(config, msg, md5(owner.read_bytes())) == ("found", owner)  # (an md5 its bytes have)


def test_a_size_alone_does_not_pick_among_two_files_and_an_md5_nobody_has_proves_nothing(tmp_path, clock):
    t = clock.now - 100
    base = tmp_path / "wechat"
    mine, theirs = b"M" * 80, b"N" * 80
    first = put_file(tmp_path, t, "表.xlsx", data=mine)
    second = put_file(tmp_path, t, "表(1).xlsx", data=theirs)
    config = type("C", (), {"wechat_data_dir": str(base)})()
    msg = {"file_name": "表.xlsx", "file_size": 80, "timestamp": t, "media_base_dir": str(base)}
    assert prove_received_file(config, msg) == ("unproven", None)
    assert prove_received_file(config, msg, md5(b"X" * 80)) == ("unproven", None)
    assert prove_received_file(config, msg, md5(theirs)) == ("found", second)
    first.write_bytes(b"R" * 80)                                                   # (replaced on disk: same size, other bytes)
    second.unlink()
    assert prove_received_file(config, msg, md5(mine)) == ("unproven", None)


def test_an_md5_in_the_message_and_a_candidate_that_cannot_be_hashed_is_unproven(tmp_path, clock, monkeypatch):
    """The old rule took "the only candidate" when it was too big or unreadable to be read through for the md5."""
    t = clock.now - 100
    base = tmp_path / "wechat"
    put_file(tmp_path, t, "大.xlsx", data=b"Z" * 100)
    config = type("C", (), {"wechat_data_dir": str(base)})()
    msg = {"file_name": "大.xlsx", "file_size": 100, "timestamp": t, "media_base_dir": str(base)}
    assert prove_received_file(config, msg, md5(b"Z" * 100)) == ("found", base / "msg" / "file" / time.strftime("%Y-%m", time.localtime(t)) / "大.xlsx")
    monkeypatch.setattr(attachments, "FILE_HASH_MAX", 10)                           # (too big to read through)
    assert prove_received_file(config, msg, md5(b"Z" * 100)) == ("unproven", None)
    monkeypatch.setattr(attachments, "FILE_HASH_MAX", 10 ** 9)
    monkeypatch.setattr(attachments, "file_md5", lambda path: "")                   # (unreadable)
    assert prove_received_file(config, msg, md5(b"Z" * 100)) == ("unproven", None)


def test_a_message_with_no_md5_and_no_size_is_404_unproven_on_the_route(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx"), t, local_type=49)
    put_file(tmp_path, t, "名单.xlsx")
    bot = bots(chats, tmp_path)
    assert bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"])) == (404, UNPROVEN)


def test_a_failed_file_look_up_logs_no_exception_text_that_could_carry_a_path_or_a_name(tmp_path, chats, bots, clock, caplog, monkeypatch):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    put_file(tmp_path, t, "名单.xlsx")
    bot = bots(chats, tmp_path)
    message = line_of(bot, BOSS)

    def broken(config, msg, md5=""):
        raise PermissionError(13, "denied", "C:\\Users\\boss\\机密客户名单.xlsx")

    monkeypatch.setattr(attachments, "prove_received_file", broken)
    with caplog.at_level(logging.DEBUG):
        caplog.clear()
        status = bot.get(file_path(bot, BOSS, message["id"]))[0]
    assert status == 404
    told = " ".join(r.getMessage() + " " + str(r.exc_info) for r in caplog.records)
    assert "机密客户名单" not in told and "boss" not in told and "denied" not in told and "PermissionError" in told
    assert not any(r.exc_info for r in caplog.records if r.levelno >= logging.WARNING and "file" in r.getMessage())


# ── not a file message, not that chat, not there ─────────────────────────────

def test_a_message_that_is_no_file_is_not_a_file(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    chats.say(BOSS, BOSS, "<msg><appmsg><title>新品测评</title><type>5</type><url>https://example.com/a</url></appmsg></msg>",
              t + 10, local_type=49)
    put_file(tmp_path, t, "名单.xlsx")
    bot = bots(chats, tmp_path)
    lines = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"]
    words = next(ln for ln in lines if ln["kind"] == "text")
    picture = next(ln for ln in lines if ln["kind"] == "image")           # (an image message asked through this route)
    linked = next(ln for ln in lines if ln["kind"] == "link")
    for message in (words, picture, linked):
        assert bot.get(file_path(bot, BOSS, message["id"])) == (404, NOT_A_FILE), message["kind"]
    assert bot.get(file_path(bot, BOSS, next(ln for ln in lines if ln["kind"] == "file")["id"]), raw=True)[0] == 200


def test_a_message_of_another_chat_a_missing_one_and_a_wrong_ref_are_404(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    put_file(tmp_path, t, "名单.xlsx")
    bot = bots(chats, tmp_path)
    message = line_of(bot, BOSS)
    assert bot.get(file_path(bot, BOSS, message["id"]), raw=True)[0] == 200
    nobody = {"error": "not found", "why": "这个聊天最近的消息里没有这一条"}
    assert bot.get(file_path(bot, HER, message["id"])) == (404, nobody)             # (it is the boss's message)
    assert bot.get(file_path(bot, GROUP, message["id"])) == (404, nobody)
    assert bot.get(file_path(bot, BOSS, "f" * 32)) == (404, nobody)
    assert bot.get(f"/relay/chat/file?ref={bot.ref(BOSS)}") == (404, {"error": "not found", "why": "要带消息的 id"})
    assert bot.get(f"/relay/chat/file?id={message['id']}")[0] == 404
    assert bot.get(f"/relay/chat/file?ref=0123456789ab&id={message['id']}")[0] == 404
    assert bot.get(f"/relay/chat/file?ref={bot.ref(BOSS)}&id={'a' * 65}")[0] == 404


def test_a_path_trick_in_the_id_reads_no_file(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    put_file(tmp_path, t, "名单.xlsx")
    secret = tmp_path / "secret.txt"
    secret.write_bytes(b"do not serve")
    bot = bots(chats, tmp_path)
    for tricks in ("../../secret.txt", "..%2F..%2Fsecret.txt", "%2e%2e/%2e%2e/secret.txt", str(secret),
                   urllib.parse.quote(str(secret), safe=""), "名单.xlsx", "*", "名单.xlsx%00.txt"):
        status, body, _headers = bot.get(f"/relay/chat/file?ref={bot.ref(BOSS)}&id={urllib.parse.quote(tricks, safe='%/*')}", raw=True)
        assert status == 404 and b"do not serve" not in body, tricks
    for tricks in ("../名单.xlsx", "..%2F名单.xlsx", "..\\名单.xlsx"):                   # (and in the message's own name)
        chats.say(BOSS, BOSS, file_msg(tricks.replace("%2F", "/"), len(DATA)), t + 1, local_type=49)
        message = line_of(bot, BOSS)
        assert bot.get(file_path(bot, BOSS, message["id"]), raw=True)[0] == 404


def test_a_name_with_a_path_in_it_never_leaves_the_download_folder(tmp_path, chats, bots, clock):
    """A sender can name a file ``../../x``: the lookup compares names of the folder's own entries, nothing is joined."""
    t = clock.now - 100
    (tmp_path / "wechat" / "msg").mkdir(parents=True)
    (tmp_path / "wechat" / "msg" / "名单.xlsx").write_bytes(b"outside the month folder")
    chats.say(BOSS, BOSS, file_msg("../名单.xlsx"), t, local_type=49)
    bot = bots(chats, tmp_path)
    status, data, _headers = bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"]), raw=True)
    assert status == 404 and b"outside" not in data


# ── the switch, the token, the chats allowed ─────────────────────────────────

def test_off_the_file_path_is_an_unknown_path_and_nothing_is_announced(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    put_file(tmp_path, t, "名单.xlsx")
    for switch in ("", "off", "OFF"):
        bot = bots(chats, tmp_path, read_chats=switch)
        assert bot.relay.peek is None
        unknown = bot.get("/relay/nothing")
        assert unknown == (404, {"error": "not found"})
        assert bot.get(f"/relay/chat/file?ref={bot.ref(BOSS)}&id={'a' * 32}") == unknown
        assert bot.get("/relay/health")[1]["features"] == []


def test_on_health_announces_chat_file_beside_chat_peek_only_for_a_reader_that_can(tmp_path, chats, bots):
    bot = bots(chats, tmp_path)
    assert bot.get("/relay/health")[1]["features"] == ["chat_peek:1", "chat_file:1"]

    class PicturesOnly:                                                  # (a reader of an older bot: no ``chat_file``)
        recent_chats = staticmethod(lambda **kw: [])
        chat_lines = staticmethod(lambda *a, **kw: None)
        chat_image = staticmethod(lambda *a, **kw: None)

    other = bots(chats, tmp_path, reader=PicturesOnly())
    assert other.attached and other.get("/relay/health")[1]["features"] == ["chat_peek:1"]
    assert other.get(f"/relay/chat/file?ref={other.ref(BOSS)}&id={'a' * 32}") == (404, {"error": "not found"})


def test_a_bad_token_is_refused(tmp_path, chats, bots):
    bot = bots(chats, tmp_path)
    path = f"/relay/chat/file?ref={bot.ref(BOSS)}&id=x"
    assert bot.get(path, token=None)[0] == 401
    assert bot.get(path, token="x" * 32) == (401, {"error": "unauthorized"})


def test_a_chat_the_switch_does_not_allow_is_403(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    chats.say(HER, HER, file_msg("她的.xlsx", len(DATA)), t, local_type=49)
    put_file(tmp_path, t, "名单.xlsx")
    put_file(tmp_path, t, "她的.xlsx")
    bot = bots(chats, tmp_path, read_chats=BOSS_NAME)
    assert bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"]), raw=True)[0] == 200
    her = line_of(bots(chats, tmp_path, read_chats="*"), HER)                 # (her message, found through a bot that may)
    status, body = bot.get(file_path(bot, HER, her["id"]))
    assert (status, body["error"]) == (403, "not allowed") and "CLAUDE_RELAY_READ_CHATS" in body["why"]
    assert bot.get(f"/relay/chat/file?ref={bot.ref(GROUP)}&id={her['id']}")[0] == 403
    assert bot.get("/relay/health")[1]["features"] == ["chat_peek:1", "chat_file:1"]


# ── how big ──────────────────────────────────────────────────────────────────

def test_a_file_over_20_mb_is_413_whether_it_is_there_or_only_named(tmp_path, chats, bots, clock):
    t = clock.now - 100
    over = P.FILE_MAX_BYTES + 1
    assert P.FILE_MAX_BYTES == 20 * 1024 * 1024
    chats.say(BOSS, BOSS, file_msg("大.pptx", over), t, local_type=49)           # (named by the message, not downloaded)
    chats.say(BOSS, BOSS, file_msg("下载了的大.pptx", over), t + 1, local_type=49)
    chats.say(BOSS, BOSS, file_msg("刚好.pptx", P.FILE_MAX_BYTES), t + 2, local_type=49)
    path = put_file(tmp_path, t, "下载了的大.pptx", data=b"")
    with open(path, "r+b") as f:
        f.truncate(over)                                                   # (sparse: nothing is written)
    just = put_file(tmp_path, t, "刚好.pptx", data=b"")
    with open(just, "r+b") as f:
        f.truncate(P.FILE_MAX_BYTES)
    bot = bots(chats, tmp_path)
    lines = [ln for ln in bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"] if ln["kind"] == "file"]
    expected = (413, {"error": "too big", "max_bytes": 20971520})
    assert bot.get(file_path(bot, BOSS, lines[0]["id"])) == expected
    assert bot.get(file_path(bot, BOSS, lines[1]["id"])) == expected
    status, data, headers = bot.get(file_path(bot, BOSS, lines[2]["id"]), raw=True)       # (20 MB itself is served)
    assert (status, len(data), headers["Content-Length"]) == (200, P.FILE_MAX_BYTES, str(P.FILE_MAX_BYTES))


def test_a_file_that_grew_with_no_size_in_its_message_is_413_too(tmp_path, chats, bots, clock, monkeypatch):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", None, md5(DATA)), t, local_type=49)   # (the XML names no size, but its md5)
    put_file(tmp_path, t, "名单.xlsx")
    bot = bots(chats, tmp_path)
    monkeypatch.setattr(P, "FILE_MAX_BYTES", len(DATA) - 1)
    assert bot.get(file_path(bot, BOSS, line_of(bot, BOSS)["id"])) == (413, {"error": "too big", "max_bytes": len(DATA) - 1})


# ── the limit, the log, and what a read leaves alone ─────────────────────────

def test_the_per_minute_limit_is_shared_with_the_other_reads(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    put_file(tmp_path, t, "名单.xlsx")
    bot = bots(chats, tmp_path)
    now = [1000.0]
    bot.relay.peek._clock = lambda: now[0]
    message = line_of(bot, BOSS)                                                       # (the first read)
    for _ in range(P.RATE_MAX - 2):
        assert bot.get("/relay/chats")[0] == 200
    assert bot.get(file_path(bot, BOSS, message["id"]), raw=True)[0] == 200             # (the 60th)
    status, body = bot.get(file_path(bot, BOSS, message["id"]))
    assert (status, body["error"]) == (429, "too many reads") and 1 <= body["retry_after"] <= 61
    assert bot.get("/relay/chats")[0] == 429
    now[0] += 61
    assert bot.get(file_path(bot, BOSS, message["id"]), raw=True)[0] == 200
    for _ in range(P.RATE_MAX - 1):                                                   # (and the other way round)
        assert bot.get(file_path(bot, BOSS, "f" * 32))[0] == 404
    assert bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[0] == 429
    assert bot.get("/relay/health")[0] == 200


def test_each_read_logs_one_line_without_a_name_a_word_or_a_wxid(tmp_path, chats, bots, clock, caplog):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg(FORM, len(DATA)), t, local_type=49)
    chats.say(BOSS, BOSS, file_msg("没下载的单子.xlsx", len(DATA)), t + 1, local_type=49)
    chats.say(BOSS, BOSS, file_msg("同名的单子.xlsx", len(DATA)), t + 2, local_type=49)
    put_file(tmp_path, t, FORM)
    put_file(tmp_path, t, "同名的单子.xlsx", data=b"A" * len(DATA))
    put_file(tmp_path, t, "同名的单子(1).xlsx", data=b"B" * len(DATA))
    bot = bots(chats, tmp_path)
    ids = [ln["id"] for ln in bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"] if ln["kind"] == "file"]
    words = next(ln["id"] for ln in bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"] if ln["kind"] == "text")
    with caplog.at_level(logging.DEBUG):
        caplog.clear()
        for message in (ids[0], ids[1], ids[2], words, "f" * 32):
            bot.get(file_path(bot, BOSS, message), raw=True)
    mine = [r for r in caplog.records if r.name == "src.relay.peek" and r.levelno >= logging.INFO]
    assert len(mine) == 5 and all(r.getMessage().startswith("CLAUDE_RELAY_READ_CHATS: chat ") for r in mine)
    served = mine[0].getMessage()
    assert f"chat {bot.ref(BOSS)[:8]}…" in served and f"({max(1, len(DATA) // 1024)} KB)" in served and "127.0.0.1" in served
    told = [r.getMessage() for r in caplog.records if r.levelno >= logging.INFO]
    for secret in (FORM, "直播间", "上播表", "没下载的单子", "同名的单子", "xlsx", BOSS_NAME, HER_NAME, GROUP_NAME, BOSS, HER,
                   BOSS[:8], bot.ref(BOSS), ids[0], words, "看看这个"):
        assert not any(secret in line for line in told), secret


def test_a_read_marks_nothing_seen_and_changes_no_file(tmp_path, chats, bots, clock):
    t = clock.now - 100
    chats.say(BOSS, BOSS, file_msg("名单.xlsx", len(DATA)), t, local_type=49)
    path = put_file(tmp_path, t, "名单.xlsx")
    os.utime(path, (t, t))
    bot = bots(chats, tmp_path)
    backend = bot.backend
    message = line_of(bot, BOSS)
    states = [dict(backend._recallable), dict(backend._catchup), dict(backend._read_marks), dict(backend._handed),
              dict(backend._watched), {chat: set(seen._data) for chat, seen in backend._known.items()}]
    before = sorted(str(p) for p in tmp_path.rglob("*"))
    assert bot.get(file_path(bot, BOSS, message["id"]), raw=True)[:2] == (200, DATA)
    assert [dict(backend._recallable), dict(backend._catchup), dict(backend._read_marks), dict(backend._handed),
            dict(backend._watched), {chat: set(seen._data) for chat, seen in backend._known.items()}] == states
    assert sorted(str(p) for p in tmp_path.rglob("*")) == before and path.read_bytes() == DATA
    assert int(path.stat().st_mtime) == int(t)
    assert backend.chat_file(BOSS, "f" * 32) is None and backend.chat_file("wxid_nobody", "x") is None

"""Finding the file of a picture message in WeChat 4's folders (the lookup behind the relay's pictures and "look at this").

A synthetic WeChat 4 tree: ``xwechat_files/<account>/msg/attach/<md5 of the chat id>/<YYYY-MM>/Img/<md5>[_h|_t].dat``,
encrypted with the real format code (``image_key.encode_v4``) and a key cached the way the bot keeps it.
"""

import base64
import hashlib
import io
import json
import logging
import os
import time
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image

from src.wechat import media
from src.wechat import image_key as K

AES = b"0123456789abcdef"
XOR = 0x8B
ACCOUNT = "wxid_test_abcd"
ADMIN = "wxid_admin"
GROUP = "1234567@chatroom"


def jpeg(width, height, color=(200, 30, 30)):
    out = io.BytesIO()
    image = Image.new("RGB", (width, height), color)
    for x in range(0, width, 40):
        for y in range(0, height, 40):
            image.putpixel((x, y), (0, 0, 0))
    image.save(out, "JPEG")
    return out.getvalue()


def md5(text):
    return hashlib.md5(text.encode()).hexdigest()


class Tree:
    def __init__(self, tmp_path, monkeypatch):
        monkeypatch.chdir(tmp_path)
        (tmp_path / "data").mkdir()
        (tmp_path / "data" / "wechat_image_keys.json").write_text(
            json.dumps({ACCOUNT: {"aes": AES.decode(), "xor": XOR}}), encoding="utf-8")
        self.root = tmp_path / "xwechat_files"
        self.account = self.root / ACCOUNT
        (self.account / "db_storage").mkdir(parents=True)
        self.now = int(time.time())
        self.cache = tmp_path / "cache"

    def put(self, chat, name, payload, age=0, month=None, wxgf=False):
        folder = self.account / "msg" / "attach" / md5(chat) / (month or time.strftime("%Y-%m")) / "Img"
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / name
        path.write_bytes(K.encode_v4(b"wxgf" + os.urandom(3000) if wxgf else payload, AES, XOR, version=2))
        os.utime(path, (self.now - age, self.now - age))
        return path

    def locate(self, chat=ADMIN, **kw):
        kw.setdefault("timestamp", self.now)
        return media.locate_recent_image_file(wechat_data_dir=str(self.root), lookback_sec=900,
                                               cache_dir=self.cache, chat_id=chat, **kw)


@pytest.fixture
def tree(tmp_path, monkeypatch):
    return Tree(tmp_path, monkeypatch)


def size(path):
    if not path:
        return None
    with Image.open(path) as image:
        return image.size


def test_the_picture_of_the_chat_is_found_and_decoded(tree):
    tree.put(ADMIN, "aaaa_h.dat", jpeg(1750, 1020), age=5)
    assert size(tree.locate()) == (1750, 1020)


def test_the_hd_file_beats_the_plain_one_and_the_thumbnail_of_the_same_picture(tree):
    tree.put(ADMIN, "bbbb_h.dat", jpeg(1750, 1020), age=9)
    tree.put(ADMIN, "bbbb.dat", jpeg(800, 460), age=5)
    tree.put(ADMIN, "bbbb_t.dat", jpeg(160, 100), age=1)               # written last: nearest in time
    assert size(tree.locate()) == (1750, 1020)


def test_without_the_hd_file_the_plain_one_beats_the_thumbnail(tree):
    tree.put(ADMIN, "cccc.dat", jpeg(800, 460), age=9)
    tree.put(ADMIN, "cccc_t.dat", jpeg(160, 100), age=1)
    assert size(tree.locate()) == (800, 460)


def test_a_thumbnail_alone_is_returned_only_when_allowed(tree):
    tree.put(ADMIN, "dddd_t.dat", jpeg(160, 100), age=3)
    assert size(tree.locate()) == (160, 100)
    assert tree.locate(allow_thumbnail=False) == ""


def test_another_chats_picture_that_is_closer_in_time_is_never_taken(tree):
    tree.put(ADMIN, "eeee_h.dat", jpeg(1750, 1020), age=40)
    tree.put(GROUP, "ffff_h.dat", jpeg(800, 800), age=1)
    assert size(tree.locate(ADMIN)) == (1750, 1020)
    assert size(tree.locate(GROUP)) == (800, 800)


def test_a_chat_with_a_folder_but_nothing_in_the_window_gets_nothing_not_another_chats_picture(tree):
    tree.put(ADMIN, "gggg_h.dat", jpeg(1750, 1020), age=5000)          # far outside the window
    tree.put(GROUP, "hhhh_h.dat", jpeg(800, 800), age=1)
    assert tree.locate(ADMIN) == ""


def test_a_sticker_in_the_same_chat_does_not_hide_the_picture(tree):
    tree.put(ADMIN, "iiii_h.dat", jpeg(1750, 1020), age=30)
    tree.put(ADMIN, "jjjj.dat", b"", age=1, wxgf=True)                  # closer in time, but not a picture
    assert size(tree.locate()) == (1750, 1020)


def test_without_a_folder_of_the_chat_everything_is_searched_as_before(tree):
    """WeChat 3's layout has no folder per chat; so does a guess about the folder name that is wrong."""
    tree.put("someone_else", "kkkk_h.dat", jpeg(640, 480), age=4)
    assert size(tree.locate(chat="wxid_no_folder_for_this_chat")) == (640, 480)
    assert size(tree.locate(chat="")) == (640, 480)                      # no chat id at all: the old behaviour


def test_the_md5_of_the_message_picks_its_file_even_when_a_newer_one_exists(tree):
    wanted = "a1b2c3d4a1b2c3d4a1b2c3d4a1b2c3d4"
    tree.put(ADMIN, f"{wanted}_h.dat", jpeg(1750, 1020), age=800)
    tree.put(ADMIN, "ffffeeeeffffeeeeffffeeeeffffeeee_h.dat", jpeg(800, 800), age=1)
    assert size(tree.locate(media_hint=wanted)) == (1750, 1020)
    assert size(tree.locate(media_hint="7312345678901234567")) == (800, 800)     # a server id matches no file


def test_months_far_from_the_message_are_not_entered_so_old_pictures_cannot_use_up_the_budget(tree, monkeypatch):
    monkeypatch.setattr(media, "MAX_SCANNED_FILES", 40)
    old = tree.account / "msg" / "attach" / ("0" * 32) / "2024-01" / "Img"          # sorts before everything
    old.mkdir(parents=True)
    for i in range(200):
        (old / f"{i}.bin").write_bytes(b"")
    tree.put("someone_else", "llll_h.dat", jpeg(640, 480), age=4)
    assert size(tree.locate(chat="wxid_no_folder_for_this_chat")) == (640, 480)


def test_a_picture_from_the_previous_month_is_still_in_reach(tree):
    last_month = time.strftime("%Y-%m", time.localtime(tree.now - 20 * 86400))
    tree.put(ADMIN, "mmmm_h.dat", jpeg(1750, 1020), age=5, month=last_month)
    assert size(tree.locate()) == (1750, 1020)


def test_why_nothing_was_found_is_in_the_log(tree, caplog):
    tree.put(ADMIN, "nnnn.dat", b"", age=1, wxgf=True)
    with caplog.at_level(logging.INFO):
        assert tree.locate() == ""
    text = caplog.text
    assert "No picture found" in text and "wxgf" in text and "nnnn.dat" in text


def test_where_a_picture_was_found_is_in_the_log(tree, caplog):
    tree.put(ADMIN, "oooo_h.dat", jpeg(1750, 1020), age=2)
    with caplog.at_level(logging.INFO):
        tree.locate()
    assert "Picture found in the chat's folder" in caplog.text and "HD" in caplog.text


def test_the_picture_of_a_message_goes_through_find_recent_image_path(tree):
    tree.put(ADMIN, "pppp_h.dat", jpeg(1750, 1020), age=3)
    tree.put(ADMIN, "pppp_t.dat", jpeg(160, 100), age=1)
    config = SimpleNamespace(wechat_data_dir=str(tree.root), image_vision_max_bytes=50 * 1024 * 1024,
                             image_vision_lookback_sec=900)
    msg = {"timestamp": tree.now, "media_base_dir": str(tree.root), "chat_id": ADMIN, "media_hint": ""}
    assert size(media.find_recent_image_path(config, [msg])) == (1750, 1020)
    tree.account.joinpath("msg", "attach", md5(ADMIN), time.strftime("%Y-%m"), "Img", "pppp_h.dat").unlink()
    assert size(media.find_recent_image_path(config, [msg])) == (160, 100)         # the thumbnail is all there is
    config.image_allow_thumbnail = False
    assert media.find_recent_image_path(config, [msg]) == ""


# ── the relay ────────────────────────────────────────────────────────────

def test_the_relay_asks_for_the_chats_folder_and_no_thumbnail(tree):
    from src.relay.attachments import Held, resolve
    tree.put(ADMIN, "qqqq_h.dat", jpeg(1750, 1020), age=3)
    tree.put(ADMIN, "qqqq_t.dat", jpeg(160, 100), age=1)
    tree.put(GROUP, "rrrr_h.dat", jpeg(800, 800), age=1)
    msg = {"timestamp": tree.now, "media_base_dir": str(tree.root), "chat_id": ADMIN, "media_hint": ""}
    path, name, problem = resolve(SimpleNamespace(wechat_data_dir=str(tree.root)), Held("image", msg, tree.now), 1)
    assert name == "图片-1.jpg" and not problem and size(path) == (1750, 1020)


def test_the_relay_says_why_it_falls_back_to_a_screenshot(tree, caplog):
    from src.relay.attachments import Held, resolve
    tree.put(ADMIN, "ssss_t.dat", jpeg(160, 100), age=1)                  # only a thumbnail: not good enough
    shots = tree.root / "shot.jpg"
    shots.write_bytes(jpeg(500, 400))
    msg = {"timestamp": tree.now, "media_base_dir": str(tree.root), "chat_id": ADMIN, "media_hint": "",
           "_capture_media_screenshot": lambda: str(shots)}
    with caplog.at_level(logging.INFO):
        path, name, problem = resolve(SimpleNamespace(wechat_data_dir=str(tree.root)), Held("image", msg, tree.now), 2)
    assert name == "聊天截图-2.jpg" and path == str(shots)
    assert "no picture file found for the message" in caplog.text and "screenshot of the chat window" in caplog.text
    assert "only a thumbnail" in caplog.text


# ── the name of the picture's files in the message (packed_info_data) ────

NAMES = [hashlib.md5(b"picture %d" % i).hexdigest() for i in range(9)]      # made up, as WeChat's names look


def field(number, value):
    """One length-delimited protobuf field."""
    assert number < 16 and len(value) < 128
    return bytes([number << 3 | 2, len(value)]) + value


def packed(name, more=b""):
    """A picture message's ``packed_info_data`` as WeChat 4 writes it: {1: 106, 2: 14, 3: {4: name}}; ``more``
    stands after the name, inside the same message."""
    return b"\x08\x6a\x10\x0e" + field(3, field(4, name.encode()) + more)


def test_the_name_of_a_pictures_files_is_read_out_of_the_message():
    name, blob = NAMES[0], packed(NAMES[0])
    assert media.packed_names(blob) == [name]
    assert media.packed_names(bytearray(blob)) == [name]
    assert media.packed_names(blob.hex()) == [name]                             # as WCDB hands a blob over
    assert media.packed_names(blob.hex().upper()) == [name]
    assert media.packed_names(base64.b64encode(blob).decode()) == [name]
    assert media.packed_names(packed(name.upper())) == [name]                   # lower case, as the files are
    assert media.packed_names(blob.decode("latin-1")) == [name]                 # the bytes as text (its length byte a space)
    # A field after the name whose tag is itself a hex digit ("2": field 6, "0": field 6 as a number, "B": field 8):
    # the length says where the name ends, not the look of the next byte.
    assert media.packed_names(packed(name, more=b"\x32\x03abc")) == [name]
    assert media.packed_names(packed(name, more=b"\x30\x01")) == [name]
    assert media.packed_names(packed(name, more=b"\x42\x02ab")) == [name]
    # Another layout: deeper, beside other fields.  Any value that is exactly 32 hex characters is a name.
    deeper = b"\x08\x6a\x10\x10" + field(1, b"x" * 40) + field(5, field(2, field(7, name.encode()) + b"\x08\x01"))
    assert media.packed_names(deeper) == [name]
    assert media.packed_names(deeper.hex()) == [name]
    two = b"\x08\x6a" + field(3, field(4, NAMES[1].encode())) + field(4, field(8, NAMES[2].encode())) \
        + field(9, field(4, NAMES[1].encode()))
    assert media.packed_names(two) == [NAMES[1], NAMES[2]]                      # in their order, each once
    many = b"".join(field(3, field(4, n.encode())) for n in NAMES[:6])
    assert media.packed_names(many) == NAMES[:media.PACKED_NAMES_MAX]


def test_a_message_without_a_name_gives_none_and_never_an_error():
    for nothing in (None, "", b"", "   ", 0, [], {}, b"\x00", b"\xff" * 40, "not hex and not base64 !!", "abc",
                    b"\x08\x6a\x10\x0e", (b"\x08\x6a\x10\x0e").hex(),
                    packed(NAMES[0][:31]), packed(NAMES[0] + "0"),              # 31 and 33 characters
                    packed("g" * 32), packed("好" * 10 + "ab"),                  # 32 bytes that are no hex name
                    packed(NAMES[0])[:-5],                                      # cut short
                    NAMES[0], bytes.fromhex(NAMES[0]),                          # a column 16 bytes long is no name
                    b"\x1a\xff\xff\xff\xff\xff\xff\xff\xff\xff\x7f" + NAMES[0][:8].encode()):
        assert media.packed_names(nothing) == [], nothing
    # No protobuf at all, but the name stands in the bytes on its own: found; inside a longer run it is not a name.
    assert media.packed_names(b"\x00\x00name=" + NAMES[3].encode() + b";") == [NAMES[3]]
    assert media.packed_names(b"\x00\x00name=" + NAMES[3].encode() + b"0;") == []
    assert media.packed_names(b"\x00\x00name=z" + NAMES[3].encode() + b";") == []


AT = 200                                    # the burst's first message is this many seconds old
SENT = (0, 0, 1, 1, 2, 3)                   # 2026-11-24: six pictures, the seconds they were sent in
LATER = (5, 4, 2, 0, 1, 3)                  # the order their plain files were written in, minutes later


def burst(tree, chat=GROUP, named=True):
    """Six pictures that arrived within a second or two, as the PC had them on 2026-11-24: each one's thumbnail
    written right away in the order they came, the plain files two and a half minutes later in another order.
    Picture i is 300 + 10·i wide (its thumbnail 60 + i).  The messages, oldest first."""
    messages = []
    for i, second in enumerate(SENT):
        tree.put(chat, f"{NAMES[i]}_t.dat", jpeg(60 + i, 40), age=AT - 2 - 0.4 * i)
        tree.put(chat, f"{NAMES[i]}.dat", jpeg(300 + 10 * i, 200), age=AT - 155 - 0.2 * LATER[i])
        messages.append({"timestamp": tree.now - AT + second, "media_base_dir": str(tree.root), "chat_id": chat,
                         "media_hint": NAMES[i] if named else "", "message_id": f"message-{i}",
                         **({"media_names": [NAMES[i]]} if named else {})})
    return messages


def looked_up(tree, message, thumbnail=True):
    config = SimpleNamespace(wechat_data_dir=str(tree.root), image_vision_max_bytes=50 * 1024 * 1024,
                             image_vision_lookback_sec=900, image_allow_thumbnail=thumbnail)
    return size(media.find_recent_image_path(config, [message]))


def test_pictures_sent_in_the_same_second_each_get_the_file_the_message_names(tree):
    """2026-11-24: five of six pictures someone sent at once came out as the same file (the nearest in time)."""
    messages = burst(tree)
    for i in (3, 0, 5, 1, 4, 2, 0, 3):                                           # in any order, and asked again
        assert looked_up(tree, messages[i]) == (300 + 10 * i, 200), i
    for message in messages:                                                    # the hint alone is the name too
        del message["media_names"]
    media.forget_claims()
    for i in (5, 2, 0):
        assert looked_up(tree, messages[i]) == (300 + 10 * i, 200), i
    messages[4]["media_names"] = " ".join([NAMES[8], NAMES[4]])                 # (several names, as one text)
    messages[4]["media_hint"] = ""
    assert looked_up(tree, messages[4]) == (340, 200)


def test_without_names_pictures_of_the_same_second_are_handed_out_one_each_in_the_order_they_came(tree):
    messages = burst(tree, named=False)
    assert [looked_up(tree, m) for m in messages] == [(300 + 10 * i, 200) for i in range(6)]
    for i in (4, 1, 5, 0, 3, 2):                                                 # asked again: each keeps its own
        assert looked_up(tree, messages[i]) == (300 + 10 * i, 200), i
    # A message without an id cannot keep a picture: the nearest in time as before, whoever's it is.
    assert looked_up(tree, dict(messages[1], message_id="")) == (300, 200)
    seventh = dict(messages[5], message_id="message-6")                         # more messages than pictures
    assert looked_up(tree, seventh) is None


def test_only_the_named_pictures_own_files_are_tried(tree, caplog):
    at = tree.now - 100
    tree.put(ADMIN, f"{NAMES[0]}_t.dat", jpeg(160, 100), age=98)                # the message's picture: a thumbnail so far
    tree.put(ADMIN, f"{NAMES[1]}_h.dat", jpeg(1750, 1020), age=99)              # a neighbour's, nearer in time
    message = {"timestamp": at, "media_base_dir": str(tree.root), "chat_id": ADMIN, "media_hint": NAMES[0],
               "media_names": [NAMES[0]], "message_id": "m0"}
    assert looked_up(tree, message) == (160, 100)
    with caplog.at_level(logging.INFO):
        assert looked_up(tree, message, thumbnail=False) is None                # (the relay: a screenshot instead)
    assert "only the picture the message names is tried" in caplog.text and "only a thumbnail" in caplog.text
    assert looked_up(tree, {**message, "media_names": [], "media_hint": "", "message_id": "m9"},
                     thumbnail=False) == (1750, 1020)                           # (without a name: the nearest, as before)


def test_a_named_picture_is_found_whenever_its_file_was_written(tree):
    tree.put(ADMIN, f"{NAMES[0]}.dat", jpeg(800, 460), age=0)                   # downloaded hours after the message
    message = {"timestamp": tree.now - 5000, "media_base_dir": str(tree.root), "chat_id": ADMIN,
               "media_hint": NAMES[0], "media_names": [NAMES[0]], "message_id": "m0"}
    assert looked_up(tree, message) == (800, 460)
    assert looked_up(tree, {**message, "media_names": [], "media_hint": "svr1", "message_id": "m1"}) is None


def test_a_named_picture_that_is_not_on_this_pc_gets_nothing_once_names_are_known_to_work(tree, caplog):
    at = tree.now - 100
    tree.put(ADMIN, f"{NAMES[1]}.dat", jpeg(800, 460), age=99)                  # a neighbour's picture
    absent = {"timestamp": at, "media_base_dir": str(tree.root), "chat_id": ADMIN, "media_hint": NAMES[0],
              "media_names": [NAMES[0]], "message_id": "m0"}
    neighbour = dict(absent, media_hint=NAMES[1], media_names=[NAMES[1]], message_id="m1")
    # Before any name has named a file (a WeChat whose names are not the files'): by time, as before.
    assert looked_up(tree, absent) == (800, 460)
    assert looked_up(tree, neighbour) == (800, 460)                             # now a name has named a file here
    with caplog.at_level(logging.INFO):
        assert looked_up(tree, absent) is None                                  # not downloaded: never the neighbour's
    assert "no file of that name is on this PC" in caplog.text
    tree.put(ADMIN, f"{NAMES[0]}.dat", jpeg(640, 480), age=10)                  # it arrives
    assert looked_up(tree, absent) == (640, 480)


def test_a_picture_that_is_another_messages_is_never_taken_by_time(tree, caplog):
    at = tree.now - 100
    tree.put(ADMIN, f"{NAMES[0]}.dat", jpeg(800, 460), age=99)
    named = {"timestamp": at, "media_base_dir": str(tree.root), "chat_id": ADMIN, "media_hint": NAMES[0],
             "media_names": [NAMES[0]], "message_id": "named"}
    other = {"timestamp": at, "media_base_dir": str(tree.root), "chat_id": ADMIN, "media_hint": "", "message_id": "other"}
    assert looked_up(tree, named) == (800, 460)
    with caplog.at_level(logging.INFO):
        assert looked_up(tree, other) is None
    assert "left alone: they are other messages'" in caplog.text
    # The other way round: the one without a name came first and took it by time; the name still wins it.
    media.forget_claims()
    assert looked_up(tree, other) == (800, 460)
    assert looked_up(tree, named) == (800, 460)
    assert looked_up(tree, other) is None
    # Another chat's messages have their own pictures: the same id and name there claim nothing here.
    tree.put(GROUP, f"{NAMES[0]}.dat", jpeg(640, 480), age=99)
    assert looked_up(tree, dict(other, chat_id=GROUP)) == (640, 480)


def test_how_a_picture_was_found_is_in_the_log(tree, caplog):
    messages = burst(tree)
    with caplog.at_level(logging.INFO):
        looked_up(tree, messages[2])
        looked_up(tree, dict(messages[3], media_names=[], media_hint="", message_id="x"))
    assert "named by the message" in caplog.text and "the nearest in time" in caplog.text


def test_the_relay_gives_each_picture_of_a_burst_its_own_file(tree):
    from src.relay.attachments import Held, resolve
    messages = burst(tree)
    config = SimpleNamespace(wechat_data_dir=str(tree.root))
    got = [resolve(config, Held("image", message, tree.now), n + 1) for n, message in enumerate(messages)]
    assert [name for _, name, _ in got] == [f"图片-{n}.jpg" for n in range(1, 7)]
    assert [size(path) for path, _, _ in got] == [(300 + 10 * i, 200) for i in range(6)]
    assert len({path for path, _, _ in got}) == 6


def test_what_is_remembered_stays_small(tree, monkeypatch):
    monkeypatch.setattr(media, "CLAIMS_MAX", 40)
    for i in range(200):
        media._claim(ADMIN, "%032x" % i, f"m{i}")
    assert len(media._CLAIMS) <= 40 and media._claimed(ADMIN, "%032x" % 199) == "m199"
    assert media._claimed(ADMIN, "%032x" % 0) == ""                              # the oldest went


# ── the md5 of the picture in the message ────────────────────────────────

def test_the_md5_is_taken_from_plain_and_from_compressed_xml():
    zstandard = pytest.importorskip("zstandard")
    from src.wechat.wcdb_backend import _extract_media_hint
    xml = '<msg><img aeskey="x" md5="0123456789abcdef0123456789abcdef" length="12345" /></msg>'
    blob = zstandard.ZstdCompressor().compress(xml.encode()).hex()
    assert _extract_media_hint(xml) == "0123456789abcdef0123456789abcdef"
    assert _extract_media_hint(blob) == "0123456789abcdef0123456789abcdef"
    assert _extract_media_hint("28b52ffd" + "00" * 8) == ""                    # not a valid frame: no md5, no crash
    assert _extract_media_hint("") == ""


# ── the key file ─────────────────────────────────────────────────────────

def test_the_log_says_which_key_file_is_used_and_whether_the_keys_are_there(tmp_path, caplog):
    account = tmp_path / "xwechat_files" / ACCOUNT
    keys = K.ImageKeys(path=tmp_path / "keys.json", scan=lambda block: None)
    with caplog.at_level(logging.INFO):
        keys.keys(account, need_aes=False)
        keys.keys(account, need_aes=False)
    lines = [r.getMessage() for r in caplog.records if "Image keys of" in r.getMessage()]
    assert len(lines) == 1                                                       # once per account
    assert str((tmp_path / "keys.json").resolve()) in lines[0] and "AES MISSING" in lines[0]

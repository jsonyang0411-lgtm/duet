"""读聊天: the pictures inside a forwarded 聊天记录 (2026-11-16).

A picture inside a record has no row of its own: ``chat_lines`` gives its entry a ``pic`` (its place: 「2」, 「4.2」 a
record deep), ``chat_record.picture_item`` reads the item's identifiers back, and ``WcdbBackend.record_picture`` hands
over a file only when it is proven to be that picture (src/wechat/record_pictures.py): its name carries one of the
item's md5s or its dataid, or the md5 of its picture (a plain jpg as it is, a WeChat 3 XOR ``.dat`` or a WeChat 4
``.dat`` decoded) is the item's ``fullmd5`` / ``thumbfullmd5``; never a file near in time, never another chat's folder.
When none is: a ``diag`` of shapes only (no file's name, no id, no word).  The relay route takes ``item`` on
/relay/chat/image (strictly validated; the same switch, token, allow-list, rate and size cap as a message's picture),
and tools/claude_relay/peek.py saves those pictures under their entries and counts the ones Windows does not have.

The real WcdbBackend over the fake WeChat 4 database of tests/test_boss_groups_backend.py; fake attach trees in several
plausible layouts (nobody knows WeChat 4's yet).  Every name, id and number here is made up.
"""

import hashlib
import json
import logging
import os
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from types import SimpleNamespace
from xml.sax.saxutils import escape

import pytest

from test_boss_groups_backend import BOSS, BOSS_NAME, GROUP, GROUP_NAME, HER, HER_NAME
from test_chat_peek import TOKEN, Bot, backend_of, picture_xml, put_picture, recordinfo, record_msg
from test_chat_peek_tool import PYTHONS, config_file, peek_folders, tool
from test_new_friends import ME_SENDER, Clock
from test_boss_groups_backend import GroupDb

from src.relay import peek as P
from src.wechat import chat_record, image_key, record_pictures
from src.wechat.record_pictures import DECODE_MAX, SIZE_ABOVE

OWN_NAME = "商务号测试"
FULL_ID = "6f1e2d3c4b5a69788796a5b4c3d2e1f0"            # a dataid as WeChat writes one (32 hex)
CDN = "3057020100044b30490201000204" + "ab" * 40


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
    monkeypatch.chdir(tmp_path)                 # data/media_cache, data/wechat_image_keys.json


def jpeg(seed: str, size: int = 3000) -> bytes:
    """A made-up JPEG of ``size`` bytes, its own bytes for each ``seed``."""
    body = hashlib.sha256(seed.encode()).digest() * (size // 32 + 1)
    return b"\xff\xd8\xff\xe0" + body[:size - 6] + b"\xff\xd9"


def md5(data: bytes) -> str:
    return hashlib.md5(data).hexdigest()


def xor(data: bytes, key: int = 0x5A) -> bytes:
    """A WeChat 3 ``.dat``: every byte XOR one key."""
    return bytes(b ^ key for b in data)


def pic_item(name=HER_NAME, at="2026-11-16 10:21", dataid="", full=b"", thumb=b"", sizes=True, size_tags=None,
             stamp=0, more="", cdn=CDN):
    """A picture ``<dataitem>`` of a 聊天记录 as WeChat writes one: its dataid, the md5s and sizes of the full picture
    and its thumbnail (``full`` / ``thumb``), the CDN fields (made up)."""
    tags = size_tags or ("datasize", "thumbsize")
    body = f"<datafmt>jpg</datafmt><cdndataurl>{escape(cdn)}</cdndataurl>"
    if full:
        body += f"<fullmd5>{md5(full)}</fullmd5><head256md5>{md5(full[:256])}</head256md5>"
        body += f"<{tags[0]}>{len(full)}</{tags[0]}>" if sizes else ""
    if thumb:
        body += f"<thumbfullmd5>{md5(thumb)}</thumbfullmd5>"
        body += f"<{tags[1]}>{len(thumb)}</{tags[1]}>" if sizes else ""
    if stamp:
        body += f"<srcMsgCreateTime>{int(stamp)}</srcMsgCreateTime>"
    attr = f' dataid="{dataid}"' if dataid else ""
    return (f'<dataitem datatype="2"{attr}>{body}{more}<sourcename>{escape(name)}</sourcename>'
            f"<sourcetime>{at}</sourcetime><dataitemsource><fromusr>{HER}</fromusr></dataitemsource></dataitem>")


def text_item(name, said, at="2026-11-16 10:20"):
    return (f'<dataitem datatype="1" dataid="t{abs(hash(said)) % 1000}"><datadesc>{escape(said)}</datadesc>'
            f"<sourcename>{escape(name)}</sourcename><sourcetime>{at}</sourcetime></dataitem>")


def nested_item(title, items, at="2026-11-16 10:23"):
    inside = recordinfo(title, items)
    return (f'<dataitem datatype="17"><datatitle>{escape(title)}</datatitle><recordxml>{inside}</recordxml>'
            f"<sourcename>{escape(HER_NAME)}</sourcename><sourcetime>{at}</sourcetime></dataitem>")


def chat_folder(tmp_path, chat):
    return tmp_path / "wechat" / "msg" / "attach" / hashlib.md5(chat.encode()).hexdigest()


def month_of(at):
    return time.strftime("%Y-%m", time.localtime(at))


def put(tmp_path, chat, where, name, data, at):
    """A file below the chat's attach folder (``where``: its folders, ``{m}`` the month of ``at``), written at
    ``at``."""
    folder = chat_folder(tmp_path, chat) / where.format(m=month_of(at))
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / name
    path.write_bytes(data)
    os.utime(path, (at, at))
    return path


def forward(db, chat, items, at, title="小美和老板测试的聊天记录"):
    """The boss forwards a 聊天记录 holding ``items`` into ``chat`` at ``at``."""
    db.say(chat, BOSS, (f"{BOSS}:\n" if chat.endswith("@chatroom") else "") + record_msg(recordinfo(title, items)),
           at, local_type=49)


def record_line(backend, chat):
    [line] = [ln for ln in backend.chat_lines(chat)["lines"] if ln["kind"] == "record"]
    return line


# ── chat_record: the handle and the item's identifiers ──────────────────────────────────────────────────────────

def appmsg(info):
    return ET.fromstring(record_msg(info)).find("appmsg")


def test_whole_gives_each_picture_its_place_and_picture_item_reads_the_item_back():
    full, thumb = jpeg("a"), jpeg("a-thumb", 400)
    inner = [text_item("甲", "要两顶"), pic_item("乙", dataid="11" * 16, full=jpeg("b"))]
    info = recordinfo("外面的", [text_item(HER_NAME, "你好"), pic_item(dataid=FULL_ID, full=full, thumb=thumb,
                                                                      stamp=1_700_000_000_123),
                                 text_item(BOSS_NAME, "好的"), nested_item("里面的", inner)])
    got = chat_record.whole(appmsg(info))
    assert [e.get("pic") for e in got["entries"]] == [None, "2", None, None]
    assert [e.get("pic") for e in got["entries"][3]["record"]["entries"]] == [None, "4.2"]
    item = chat_record.picture_item(appmsg(info), "2")
    assert item["ids"] == {"dataid": FULL_ID, "fullmd5": md5(full), "head256md5": md5(full[:256]),
                           "thumbfullmd5": md5(thumb)}
    assert (item["datasize"], item["thumbsize"], item["at"]) == (len(full), len(thumb), 1_700_000_000)
    assert item["fields"]["@dataid"] == FULL_ID and item["fields"]["datafmt"] == "jpg"
    for untold in ("sourcename", "datadesc", "datatitle", "dataitemsource"):          # (words, names: never)
        assert untold not in item["fields"]
    assert chat_record.picture_item(appmsg(info), "4.2")["ids"] == {"dataid": "11" * 16, "fullmd5": md5(jpeg("b")),
                                                                    "head256md5": md5(jpeg("b")[:256])}
    # WeChat's other spellings of the sizes
    other = recordinfo("t", [pic_item(full=full, thumb=thumb, size_tags=("fullsize", "thumbfullsize"))])
    assert chat_record.picture_item(appmsg(other), "1")["datasize"] == len(full)
    assert chat_record.picture_item(appmsg(other), "1")["thumbsize"] == len(thumb)
    # malformed, out of range, not a picture, not a record inside, another appmsg: None
    for place in ("", "0", "02", "1", "3", "5", "4.1", "4.3", "2.1", "1.2.3.4", "a", "2.", "-2", "4.2.1", "9" * 4):
        assert chat_record.picture_item(appmsg(info), place) is None, place
    link = ET.fromstring("<msg><appmsg><title>t</title><type>5</type></appmsg></msg>").find("appmsg")
    assert chat_record.picture_item(link, "1") is None and chat_record.picture_item(None, "1") is None
    # only the entries ``whole`` keeps have a place
    many = recordinfo("多", [text_item("甲", f"第{n}句") for n in range(3)] + [pic_item(full=full)])
    original = chat_record.WHOLE_ITEMS
    try:
        chat_record.WHOLE_ITEMS = 3
        assert all("pic" not in e for e in chat_record.whole(appmsg(many))["entries"])
        assert chat_record.picture_item(appmsg(many), "4") is None
    finally:
        chat_record.WHOLE_ITEMS = original
    assert chat_record.picture_item(appmsg(many), "4") is not None


def test_a_dataid_another_item_of_the_record_has_too_proves_nothing(tmp_path, db, clock):
    t = clock.now - 60
    first, second = jpeg("first"), jpeg("second")
    # (were WeChat to write one dataid for every item, a file named by it could be any of them)
    forward(db, BOSS, [pic_item(dataid=FULL_ID), nested_item("里面的", [pic_item(dataid=FULL_ID)])], t)
    put(tmp_path, BOSS, "{m}/Img", f"{FULL_ID}.jpg", second, t)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    for place in ("1", "2.1"):
        path, diag = backend.record_picture(BOSS, line["id"], place)
        assert path is None and diag["item"]["dataid_shared"] is True and diag["item"]["tokens"] == [], place
    item = chat_record.picture_item(appmsg(recordinfo("t", [pic_item(dataid=FULL_ID, full=first),
                                                            pic_item(dataid="22" * 16, full=first)])), "1")
    assert (item["ids"]["dataid"], item["dataid_shared"]) == (FULL_ID, False)     # (the same md5: same picture)


def test_parse_and_the_one_line_are_what_they_were():
    info = recordinfo("t", [text_item(HER_NAME, "你好"), pic_item(dataid=FULL_ID, full=jpeg("a"))])
    parsed = chat_record.parse(appmsg(info))
    assert parsed["items"] == [{"name": HER_NAME, "text": "你好", "ids": []},
                               {"name": HER_NAME, "text": "[图片]", "ids": [HER]}]


# ── the backend: only a verified file ───────────────────────────────────────────────────────────────────────────

def test_a_file_whose_name_carries_the_full_md5_full_before_thumbnail_hd_first(tmp_path, db, clock):
    t = clock.now - 60
    full, thumb, hd = jpeg("full"), jpeg("thumb", 500), jpeg("hd", 5000)
    forward(db, BOSS, [text_item(HER_NAME, "这顶"), pic_item(full=full, thumb=thumb)], t)
    put(tmp_path, BOSS, "{m}/Rec/" + "c" * 32 + "/Img", f"{md5(full)}_t.dat", xor(thumb), t + 300)
    put(tmp_path, BOSS, "{m}/Rec/" + "c" * 32 + "/Img", f"{md5(full)}.dat", xor(full), t + 300)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    path, diag = backend.record_picture(BOSS, line["id"], "2")
    assert Path(path).read_bytes() == full and diag is None
    assert Path(path).parent.name == "media_cache"                             # (a .dat: its picture decoded)
    assert backend.chat_image(BOSS, line["id"], item="2") == path
    hd_path = put(tmp_path, BOSS, "{m}/Rec/" + "c" * 32 + "/Img", f"{md5(full)}_h.dat", xor(hd), t + 300)
    backend._peek_pictures.clear()
    assert Path(backend.record_picture(BOSS, line["id"], "2")[0]).read_bytes() == hd      # (WeChat's HD one)
    hd_path.unlink()
    (hd_path.parent / f"{md5(full)}.dat").unlink()
    backend._peek_pictures.clear()
    assert Path(backend.record_picture(BOSS, line["id"], "2")[0]).read_bytes() == thumb   # (a thumbnail only: it)


def test_a_file_whose_name_carries_the_dataid_a_plain_jpg_is_given_as_it_is(tmp_path, db, clock):
    t = clock.now - 60
    full = jpeg("dataid")
    forward(db, BOSS, [pic_item(dataid=FULL_ID)], t)                            # (no md5, no size: only its id)
    path = put(tmp_path, BOSS, "{m}/Rec/123456/F/1", f"{FULL_ID.upper()}.jpg", full, t + 5)
    backend = backend_of(db, tmp_path)
    assert backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1") == (str(path), None)


def test_the_md5_of_the_picture_a_plain_jpg_an_xor_dat_and_a_v1_dat(tmp_path, db, clock):
    t = clock.now - 60
    plain, scrambled, v1, other = jpeg("plain"), jpeg("xor", 4000), jpeg("v1", 3500), jpeg("other", 2200)
    forward(db, BOSS, [pic_item(full=plain), pic_item(full=scrambled), pic_item(full=v1)], t)
    put(tmp_path, BOSS, "{m}/Rec/d1/Img", "1.jpg", plain, t + 1)                 # names that say nothing
    put(tmp_path, BOSS, "{m}/Rec/d1/Img", "2.dat", xor(scrambled, 0x3C), t + 2)
    put(tmp_path, BOSS, "{m}/Rec/d1/Img", "3.dat", image_key.encode_v4(v1, b"", 0x21, version=1), t + 3)
    # (a WeChat 4 thumbnail of another picture: what its XOR key is found from, as for any .dat)
    put(tmp_path, BOSS, "{m}/Img", "f" * 32 + "_t.dat", image_key.encode_v4(other, b"", 0x21, version=1), t)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    for place, picture in (("1", plain), ("2", scrambled), ("3", v1)):
        path, diag = backend.record_picture(BOSS, line["id"], place)
        assert path and Path(path).read_bytes() == picture and diag is None, place


def test_a_thumbnail_only_by_its_md5(tmp_path, db, clock):
    t = clock.now - 60
    full, thumb = jpeg("full"), jpeg("thumb", 600)
    forward(db, BOSS, [pic_item(full=full, thumb=thumb)], t)
    put(tmp_path, BOSS, "{m}/Img", "9.dat", xor(thumb), t + 2)
    backend = backend_of(db, tmp_path)
    path, _ = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert Path(path).read_bytes() == thumb


def test_a_picture_of_a_record_inside_the_record(tmp_path, db, clock):
    t = clock.now - 60
    first, inner = jpeg("first"), jpeg("inner")
    forward(db, GROUP, [pic_item(full=first),
                        nested_item("小美和商务的聊天记录", [text_item("测试商务", "要这顶"),
                                                         pic_item("测试商务", full=inner)])], t)
    db.group(GROUP, GROUP_NAME, [BOSS, HER, ME_SENDER], t - 3600)
    put(tmp_path, GROUP, "{m}/Img", f"{md5(inner)}.jpg", inner, t + 10)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, GROUP)
    assert line["record"]["entries"][1]["record"]["entries"][1]["pic"] == "2.2"
    path, _ = backend.record_picture(GROUP, line["id"], "2.2")
    assert Path(path).read_bytes() == inner
    assert backend.record_picture(GROUP, line["id"], "1")[0] is None                 # (the first one is not there)


def test_a_file_near_in_time_of_the_same_size_but_not_proven_is_never_given(tmp_path, db, clock):
    t = clock.now - 60
    full = jpeg("wanted")
    forward(db, BOSS, [pic_item(dataid=FULL_ID, full=full)], t)
    imposter = jpeg("imposter")                                                  # same size, other bytes
    assert len(imposter) == len(full)
    put(tmp_path, BOSS, "{m}/Img", "b" * 32 + ".jpg", imposter, t)               # written that very second
    put(tmp_path, BOSS, "{m}/Img", "b" * 32 + "_t.dat", xor(imposter), t)
    put(tmp_path, BOSS, "{m}/Rec/1/Img", "1.jpg", imposter, t + 1)
    put(tmp_path, BOSS, "{m}/Img", FULL_ID[:12] + ".jpg", imposter, t)           # (a part of its id is no proof)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["scanned"] == 4 and diag["near_size"] == {"full": 4}
    assert diag["decoded"] == 4 and diag["found"] == []


def test_another_chats_folder_is_never_used(tmp_path, db, clock):
    t = clock.now - 60
    full = jpeg("x")
    forward(db, BOSS, [pic_item(dataid=FULL_ID, full=full)], t)
    db.say(HER, HER, "你好", t)
    put(tmp_path, HER, "{m}/Img", f"{FULL_ID}.jpg", full, t)                     # her chat's folder: right name, bytes
    put(tmp_path, HER, "{m}/Img", f"{md5(full)}.jpg", full, t)
    (tmp_path / "wechat" / "msg" / "attach" / "loose.jpg").write_bytes(full)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["folders_found"] == 0 and diag["scanned"] == 0


def test_a_name_carrying_only_the_md5_of_the_first_256_bytes_proves_nothing(tmp_path, db, clock):
    t = clock.now - 60
    # two screenshots of one phone: the same first 256 bytes, other pictures
    head = b"\x89PNG\r\n\x1a\n" + b"\x00" * 248
    wanted, other = head + jpeg("wanted")[8:], head + jpeg("other")[8:]
    assert md5(wanted[:256]) == md5(other[:256])
    forward(db, BOSS, [pic_item(full=wanted)], t)
    put(tmp_path, BOSS, "{m}/Img", f"{md5(other[:256])}.png", other, t)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["seen"] == {"head256md5": ["file"]}


def test_short_or_dull_ids_are_never_looked_for_in_a_name(tmp_path, db, clock):
    t = clock.now - 60
    forward(db, BOSS, [pic_item(dataid="1234567"), pic_item(dataid="0" * 32)], t)
    put(tmp_path, BOSS, "{m}/Img", "1234567.jpg", jpeg("a"), t)
    put(tmp_path, BOSS, "{m}/Img", "0" * 32 + ".jpg", jpeg("b"), t)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    for place in ("1", "2"):
        path, diag = backend.record_picture(BOSS, line["id"], place)
        assert path is None and diag["item"]["tokens"] == [], place
    assert record_pictures.tokens({"dataid": "a1b2c3d4e5f60718"}) == {"dataid": "a1b2c3d4e5f60718"}
    assert record_pictures.tokens({"dataid": "a1b2c3d4e5f6071"}) == {}                      # (15: too short)


def test_the_month_folders_looked_in_and_the_decode_cap(tmp_path, db, clock):
    t = clock.now - 60
    full, old = jpeg("full"), jpeg("old")
    item_at = t - 100 * 86400                                                   # her own message: months ago
    forward(db, BOSS, [pic_item(full=full), pic_item(full=old, stamp=item_at)], t)
    long_ago = t - 200 * 86400
    put(tmp_path, BOSS, "{m}/Img", f"{md5(full)}.jpg", full, long_ago)          # a month folder far away: not entered
    put(tmp_path, BOSS, "{m}/Img", f"{md5(old)}.jpg", old, item_at)             # the item's own month: entered
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    path, diag = backend.record_picture(BOSS, line["id"], "1")
    assert path is None and len(diag["skipped_months"]) == 2 and diag["scanned"] == 0
    assert Path(backend.record_picture(BOSS, line["id"], "2")[0]).read_bytes() == old
    # at most DECODE_MAX files of a near size are decoded, none of another size
    for n in range(DECODE_MAX + 5):
        put(tmp_path, BOSS, "{m}/Img", f"{n}.dat", xor(jpeg(f"n{n}")), t)
    put(tmp_path, BOSS, "{m}/Img", "far.dat", xor(jpeg("far", len(full) + SIZE_ABOVE + 1)), t)
    seen = []
    real = record_pictures._picture_of
    record_pictures._picture_of = lambda path, scan_keys: seen.append(path.name) or real(path, scan_keys)
    try:
        path, diag = backend.record_picture(BOSS, line["id"], "1")
    finally:
        record_pictures._picture_of = real
    assert path is None and len(seen) == DECODE_MAX and "far.dat" not in seen
    assert diag["decoded"] == DECODE_MAX and diag["decode_cap_hit"] is True


def test_a_verified_answer_is_remembered_while_its_file_is_there(tmp_path, db, clock, monkeypatch):
    t = clock.now - 60
    full = jpeg("memo")
    forward(db, BOSS, [pic_item(full=full)], t)
    source = put(tmp_path, BOSS, "{m}/Img", f"{md5(full)}.dat", xor(full), t)
    backend = backend_of(db, tmp_path)
    line = record_line(backend, BOSS)
    calls = []
    real = record_pictures.find
    monkeypatch.setattr(record_pictures, "find", lambda *a, **kw: calls.append(1) or real(*a, **kw))
    first = backend.record_picture(BOSS, line["id"], "1")[0]
    assert backend.record_picture(BOSS, line["id"], "1")[0] == first and len(calls) == 1
    source.unlink()                                                             # (gone: looked for again)
    assert backend.record_picture(BOSS, line["id"], "1")[0] is None and len(calls) == 2


def test_no_such_picture_is_none_without_diag(tmp_path, db, clock):
    t = clock.now - 60
    forward(db, BOSS, [text_item(HER_NAME, "你好"), pic_item(full=jpeg("a"))], t)
    db.say(BOSS, BOSS, picture_xml(), t + 1, local_type=3)
    backend = backend_of(db, tmp_path)
    lines = backend.chat_lines(BOSS)["lines"]
    record, picture = lines[-2], lines[-1]
    for message, place in ((record["id"], "1"), (record["id"], "3"), (record["id"], "2.1"), (record["id"], "x"),
                           (picture["id"], "1"), ("f" * 32, "2"), (record["id"], "")):
        assert backend.record_picture(BOSS, message, place) == (None, None), (message, place)
    assert backend.record_picture(HER, record["id"], "2") == (None, None)                 # (another chat's)
    put_picture(tmp_path, BOSS, t + 1)
    assert backend.chat_image(BOSS, picture["id"]) is not None                            # (without item: as ever)
    assert backend.chat_image(BOSS, record["id"]) is None


def test_the_diag_is_shapes_only(tmp_path, db, clock):
    t = clock.now - 60
    full, thumb = jpeg("full"), jpeg("thumb", 700)
    forward(db, BOSS, [pic_item(dataid=FULL_ID, full=full, thumb=thumb)], t)
    names = [put(tmp_path, BOSS, "{m}/Rec/" + "9a" * 16 + "/Img", "deadbeef" * 4 + "_t.dat", xor(jpeg("p", 650)),
                 t + 400),
             put(tmp_path, BOSS, "{m}/Rec/" + "9a" * 16 + "/Img", "deadbeef" * 4 + ".dat", xor(jpeg("q")), t + 400),
             put(tmp_path, BOSS, "{m}/Img", "1700000000123.jpg", jpeg("r", 200), t - 30),
             put(tmp_path, BOSS, f"{{m}}/{HER_NAME}的图", "小美的照片.png", jpeg("s", 300), t - 10)]
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None
    told = json.dumps(diag, ensure_ascii=False)
    for secret in [FULL_ID, md5(full), md5(thumb), md5(full[:256]), "deadbeef", "1700000000123", "小美", HER, BOSS,
                   hashlib.md5(BOSS.encode()).hexdigest(), "9a9a", month_of(t), str(tmp_path), "照片"]:
        assert secret not in told, secret
    assert diag["item"]["fields"]["@dataid"] == "h32" and diag["item"]["fields"]["fullmd5"] == "h32"
    assert diag["item"]["fields"]["cdndataurl"].startswith("h")
    assert (diag["item"]["datasize"], diag["item"]["thumbsize"]) == (len(full), len(thumb))
    assert diag["item"]["tokens"] == ["dataid", "fullmd5", "head256md5", "thumbfullmd5"]
    assert diag["folders_found"] == 1 and diag["months"][:3] == ["m-1", "m0", "m+1"]
    paths = {row["path"]: row for row in diag["folders"]}
    assert paths["m0/Rec/h32/Img"]["files"] == 2 and paths["m0/Rec/h32/Img"]["exts"] == {".dat": 2}
    assert paths["m0/Img"]["exts"] == {".jpg": 1} and paths["m0/x4"]["exts"] == {".png": 1}
    assert {(f["in"], f["name"], f["ext"], f["dt"]) for f in diag["files"]} == {
        ("m0/Rec/h32/Img", "h32_t", ".dat", 400), ("m0/Rec/h32/Img", "h32", ".dat", 400),
        ("m0/Img", "d13", ".jpg", -30), ("m0/x4", "x5", ".png", -10)}
    assert diag["age"] >= 60 and diag["seen"] == {}
    assert all(name.exists() for name in names)


def test_a_file_proven_by_its_name_that_cannot_be_decoded_is_told_not_taken_for_absent(tmp_path, db, clock):
    t = clock.now - 60
    full = jpeg("v2")
    forward(db, BOSS, [pic_item(full=full)], t)
    # a WeChat 4 V2 file whose key this PC does not know (no thumbnail to find it with, no WeChat to search)
    put(tmp_path, BOSS, "{m}/Img", f"{md5(full)}.dat", image_key.encode_v4(full, b"0123456789abcdef", 0x21), t)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["found"] == [{"how": "name:fullmd5", "ext": ".dat", "size": len(full) + 31,
                                               "problem": "v2-no-key"}]


def test_at_most_scan_files_max_files_are_looked_at(tmp_path, db, clock, monkeypatch):
    t = clock.now - 60
    full = jpeg("late")
    forward(db, BOSS, [pic_item(full=full)], t)
    for n in range(5):
        put(tmp_path, BOSS, "{m}/A", f"{n}.jpg", jpeg(f"a{n}", 300), t)
    put(tmp_path, BOSS, "{m}/B", f"{md5(full)}.jpg", full, t)                  # (walked after A's five)
    monkeypatch.setattr(record_pictures, "SCAN_FILES_MAX", 5)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and (diag["scanned"], diag["budget_hit"]) == (5, True)


# ── the relay route ─────────────────────────────────────────────────────────────────────────────────────────────

@pytest.fixture
def bots():
    made = []
    yield lambda *a, **kw: made.append(Bot(*a, **kw)) or made[-1]
    for bot in made:
        bot.relay.stop()


@pytest.fixture
def forwarded(db, clock, tmp_path):
    """The boss's chat: a 聊天记录 of a text, a picture on this PC (by its md5) and one that is not, a record inside it
    with a picture on this PC (by its dataid); then a picture message."""
    t = clock.now - 60
    here, gone, inner = jpeg("here"), jpeg("gone"), jpeg("inner", 2500)
    forward(db, BOSS, [text_item(HER_NAME, "要这两顶"), pic_item(full=here), pic_item(full=gone),
                       nested_item("里面的", [pic_item("测试商务", dataid=FULL_ID)])], t)
    db.say(BOSS, BOSS, picture_xml(), t + 5, local_type=3)
    put(tmp_path, BOSS, "{m}/Img", "77.dat", xor(here), t + 600)
    put(tmp_path, BOSS, "{m}/Rec/5/Img", f"{FULL_ID}_t.jpg", inner, t + 600)
    put_picture(tmp_path, BOSS, t + 5)
    return SimpleNamespace(db=db, here=here, gone=gone, inner=inner)


def image_path(bot, message_id, item=None, ref=None):
    query = {"ref": ref or bot.ref(BOSS), "id": message_id}
    if item is not None:
        query["item"] = item
    from urllib.parse import urlencode
    return "/relay/chat/image?" + urlencode(query)


def test_the_route_gives_a_record_picture_and_says_when_it_is_not_there(tmp_path, forwarded, bots):
    bot = bots(forwarded.db, tmp_path)
    lines = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"]
    record = lines[-2]
    assert [e.get("pic") for e in record["record"]["entries"]] == [None, "2", "3", None]
    status, data, headers = bot.get(image_path(bot, record["id"], "2"), raw=True)
    assert (status, data, headers["Content-Type"]) == (200, forwarded.here, "image/jpeg")
    status, data, headers = bot.get(image_path(bot, record["id"], "4.1"), raw=True)
    assert (status, data) == (200, forwarded.inner)
    status, body = bot.get(image_path(bot, record["id"], "3"))
    assert (status, body["error"], body["absent"]) == (404, "not found", True)
    assert "在电脑微信里打开这份聊天记录" in body["why"] and body["diag"]["v"] == 1
    # no such picture: 404 without diag; a malformed item: 400; an old query (no item, or an empty one): as before
    for item in ("1", "5", "2.1", "4.2"):
        status, body = bot.get(image_path(bot, record["id"], item))
        assert status == 404 and "diag" not in body and "absent" not in body, item
    for item in ("0", "02", "1.2.3.4", "a", "1..2", "1000", "２", "1.", "-1", "1" * 70):
        status, body = bot.get(image_path(bot, record["id"], item))
        assert (status, body["error"]) == (400, "bad request"), item
    assert bot.get(image_path(bot, lines[-1]["id"], ""), raw=True)[0] == 200
    assert bot.get(image_path(bot, lines[-1]["id"]), raw=True)[0] == 200
    assert bot.get(image_path(bot, record["id"]))[0] == 404                                  # (no item: its picture)
    assert bot.get(image_path(bot, lines[-1]["id"], "1"))[0] == 404                          # (a picture message)


def test_the_route_keeps_the_allow_list_the_token_and_the_size_cap(tmp_path, forwarded, bots, monkeypatch):
    bot = bots(forwarded.db, tmp_path, read_chats=HER_NAME)
    record_id = bot.backend.chat_lines(BOSS)["lines"][-2]["id"]
    status, body = bot.get(image_path(bot, record_id, "2"))
    assert (status, body["error"]) == (403, "not allowed")
    assert bot.get(image_path(bot, record_id, "2"), token="x" * 32)[0] == 401
    every = bots(forwarded.db, tmp_path)
    monkeypatch.setattr(P, "PICTURE_MAX_BYTES", len(forwarded.here) - 1)
    status, body = every.get(image_path(every, record_id, "2"))
    assert status == 404 and "20 MB" in body["why"]
    off = bots(forwarded.db, tmp_path, read_chats="")
    assert off.get(image_path(off, record_id, "2")) == (404, {"error": "not found"})


def test_a_picture_found_but_unreadable_is_said_so_with_its_diag(tmp_path, db, clock, bots):
    t = clock.now - 60
    full = jpeg("v2")
    forward(db, BOSS, [pic_item(full=full)], t)
    put(tmp_path, BOSS, "{m}/Img", f"{md5(full)}.dat", image_key.encode_v4(full, b"0123456789abcdef", 0x21), t)
    bot = bots(db, tmp_path)
    record_id = bot.backend.chat_lines(BOSS)["lines"][-1]["id"]
    status, body = bot.get(image_path(bot, record_id, "1"))
    assert status == 404 and "absent" not in body and "读不出来" in body["why"]
    assert body["diag"]["found"][0]["problem"] == "v2-no-key"


def test_a_reader_without_record_pictures_says_so(tmp_path, forwarded, bots):
    backend = backend_of(forwarded.db, tmp_path)
    older = SimpleNamespace(recent_chats=backend.recent_chats, chat_lines=backend.chat_lines,
                            chat_image=lambda chat, message_id: None)
    bot = bots(forwarded.db, tmp_path, reader=older)
    record_id = backend.chat_lines(BOSS)["lines"][-2]["id"]
    status, body = bot.get(image_path(bot, record_id, "2"))
    assert status == 404 and "旧版" in body["why"]


def test_each_record_picture_read_logs_one_line_without_a_name(tmp_path, forwarded, bots, caplog):
    bot = bots(forwarded.db, tmp_path)
    record_id = bot.backend.chat_lines(BOSS)["lines"][-2]["id"]
    with caplog.at_level(logging.DEBUG):
        caplog.clear()
        assert bot.get(image_path(bot, record_id, "2"), raw=True)[0] == 200
        assert bot.get(image_path(bot, record_id, "3"))[0] == 404
    mine = [r.getMessage() for r in caplog.records if r.name == "src.relay.peek" and r.levelno >= logging.INFO]
    assert len(mine) == 2
    assert f"picture 2 of the 聊天记录 in message {record_id[:12]}… (" in mine[0]
    assert "picture 3 of the 聊天记录" in mine[1] and "is not on this PC" in mine[1]
    told = [r.getMessage() for r in caplog.records if r.levelno >= logging.INFO]
    for secret in (HER_NAME, BOSS_NAME, "要这两顶", BOSS, HER, md5(forwarded.here), md5(forwarded.gone), FULL_ID):
        assert not any(secret in line for line in told), secret


# ── the Mac tool ────────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("python", PYTHONS, ids=lambda p: "system-python" if p == "/usr/bin/python3" else "venv")
def test_the_tool_saves_the_record_pictures_under_their_entries_and_counts_the_missing(tmp_path, forwarded, bots,
                                                                                     clock, python):
    bot = bots(forwarded.db, tmp_path)
    cfg = config_file(tmp_path, bot.url)
    code, out, err = tool(python, tmp_path, "read", BOSS_NAME, "--diag", config=cfg)
    assert (code, err) == (0, "")
    [made] = peek_folders(tmp_path)
    at = lambda s: time.strftime("%m-%d %H:%M", time.localtime(int(clock.now - s)))  # noqa: E731
    rows = out.splitlines()
    assert rows[:12] == [
        f"聊天：{BOSS_NAME}（私聊，ref {bot.ref(BOSS)}），最近 2 条，旧的在前",
        f"{at(60)} {BOSS_NAME}: [聊天记录：小美和老板测试的聊天记录]",
        f"    2026-11-16 10:20 {HER_NAME}: 要这两顶",
        f"    2026-11-16 10:21 {HER_NAME}: [图片]",
        f"        图片：{made / '01.jpg'}",
        f"    2026-11-16 10:21 {HER_NAME}: [图片]",
        f"    2026-11-16 10:23 {HER_NAME}: [聊天记录] 里面的",
        "        2026-11-16 10:21 测试商务: [图片]",
        f"            图片：{made / '02.jpg'}",
        "    （这份聊天记录里有 1 张图片还不在 Windows 上（多半是还没下载）：在电脑微信里打开这份聊天记录、点开这张图片，"
        "再用这个命令读一次）",
        f"{at(55)} {BOSS_NAME}: [图片]",
        f"    图片：{made / '03.jpg'}"]
    assert (made / "01.jpg").read_bytes() == forwarded.here and (made / "02.jpg").read_bytes() == forwarded.inner
    assert rows[12].startswith("（--diag：") and len(rows) == 14
    head, told = rows[13].split("：", 1)
    assert head == f"{at(60)} 的聊天记录 · 图片 3" and json.loads(told)["v"] == 1
    assert "elsewhere" in json.loads(told)                 # (--diag asks the bot for the survey: diag=1)
    for secret in (md5(forwarded.gone), BOSS, hashlib.md5(BOSS.encode()).hexdigest()):
        assert secret not in out
    # --no-images: nothing fetched, nothing counted, no diag
    code, out, _ = tool(python, tmp_path, "read", BOSS_NAME, "--no-images", "--diag", config=cfg)
    assert code == 0 and "图片：" not in out and "还不在 Windows 上" not in out and "--diag" not in out
    assert len(peek_folders(tmp_path)) == 1


@pytest.mark.parametrize("python", PYTHONS, ids=lambda p: "system-python" if p == "/usr/bin/python3" else "venv")
def test_the_tool_against_an_older_bot_fetches_nothing_of_a_record(tmp_path, forwarded, bots, python):
    backend = backend_of(forwarded.db, tmp_path)
    asked = []

    def lines_without_places(chat, last=30, before=None):
        read = backend.chat_lines(chat, last, before)

        def strip(record):
            for e in record["entries"]:
                e.pop("pic", None)
                if isinstance(e.get("record"), dict):
                    strip(e["record"])
        for line in read["lines"]:
            if isinstance(line.get("record"), dict):
                strip(line["record"])
        return read

    older = SimpleNamespace(recent_chats=backend.recent_chats, chat_lines=lines_without_places,
                            chat_image=lambda chat, message_id: asked.append(message_id) or backend.chat_image(
                                chat, message_id))
    bot = bots(forwarded.db, tmp_path, reader=older)
    code, out, err = tool(python, tmp_path, "read", BOSS_NAME, "--diag", config=config_file(tmp_path, bot.url))
    assert (code, err) == (0, "")
    assert "还不在 Windows 上" not in out and out.count("图片：") == 1 and "（没有没拿到的图片）" in out
    assert len(asked) == 1                                                       # (only the picture message's)


# ── review additions (2026-11-16): no size in the record, more facts in diag, the survey, a slow answer ───────────

def test_without_sizes_the_files_of_a_rec_folder_are_checked_by_their_md5(tmp_path, db, clock):
    t = clock.now - 60
    full = jpeg("full without a size")
    forward(db, BOSS, [pic_item(full=full, sizes=False)], t)
    put(tmp_path, BOSS, "{m}/Rec/5/Img", "1.dat", xor(jpeg("another", 2000)), t + 300)     # decoded: not it
    put(tmp_path, BOSS, "{m}/Rec/5/Img", "2.dat", xor(full), t + 300)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert diag is None and Path(path).read_bytes() == full


def test_without_sizes_a_file_outside_a_rec_folder_is_not_decoded(tmp_path, db, clock):
    t = clock.now - 60
    full = jpeg("full without a size")
    forward(db, BOSS, [pic_item(full=full, sizes=False)], t)
    put(tmp_path, BOSS, "{m}/Img", "a1b2.dat", xor(full), t + 5)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["decoded"] == 0 and diag["near_size"] == {"full": 0} and diag["near"] == []


def test_the_diag_tells_the_files_of_the_right_size_that_were_tried(tmp_path, db, clock):
    t = clock.now - 60
    forward(db, BOSS, [pic_item(full=jpeg("wanted", 2400))], t)
    put(tmp_path, BOSS, "{m}/Img", "c0ffee.dat", xor(jpeg("same size", 2400)), t + 7)
    put(tmp_path, BOSS, "{m}/Img", "c0ffef.dat", b"\x00" * 2400, t + 9)                    # no picture at all
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None
    assert diag["near"] == [
        {"which": "full", "in": "m0/Img", "name": "h6", "ext": ".dat", "size": 2400, "dt": 7, "got": "other-md5"},
        {"which": "full", "in": "m0/Img", "name": "h6", "ext": ".dat", "size": 2400, "dt": 9, "got": "unknown"}]


def test_the_diag_says_which_folder_is_named_by_the_record_messages_own_ids(tmp_path, db, clock):
    t = clock.now - 60
    for n in range(20):                       # (the record's local id past 15: its hex is not its digits)
        db.say(BOSS, BOSS, f"第 {n} 句", t - 100 + n)
    forward(db, BOSS, [pic_item(full=jpeg("gone"))], t)
    [row] = [r for r in db.chats[BOSS] if r["local_type"] == 49]
    stamp_hex = format(row["create_time"], "x")
    put(tmp_path, BOSS, "{m}/Rec/" + str(row["local_id"]) + "/Img", "1.dat", xor(jpeg("x", 900)), t + 20)
    put(tmp_path, BOSS, "{m}/Rec/" + stamp_hex + "/F", "a.dat", xor(jpeg("y", 900)), t + 20)
    backend = backend_of(db, tmp_path)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["msg"] == {"local_id": ["folder:dec"], "create_time": ["folder:hex"]}
    told = json.dumps(diag)
    assert stamp_hex not in told and str(row["create_time"]) not in told


def test_the_diag_says_which_field_value_a_name_carries_or_is_a_part_of(tmp_path_factory, db, clock):
    # Keep the full field as the directory and a strict prefix as the file stem, within Windows MAX_PATH.
    root = tmp_path_factory.mktemp("rec")
    cdn = CDN[:40]
    t = clock.now - 60
    forward(db, BOSS, [pic_item(full=jpeg("gone"), cdn=cdn)], t)
    put(root, BOSS, "{m}/Rec/" + cdn, cdn[:24] + ".dat", xor(jpeg("z", 700)), t + 3)
    backend = backend_of(db, root)
    path, diag = backend.record_picture(BOSS, record_line(backend, BOSS)["id"], "1")
    assert path is None and diag["seen"] == {"field:cdndataurl": ["file-part", "folder"]}
    assert cdn[:24] not in json.dumps(diag)


def test_asked_for_the_diag_surveys_the_other_chats_folders_and_never_takes_from_them(tmp_path, db, clock):
    t = clock.now - 60
    full = jpeg("only elsewhere", 2600)
    forward(db, BOSS, [pic_item(full=full, dataid=FULL_ID)], t)
    put(tmp_path, BOSS, "{m}/Img", "12.dat", xor(jpeg("mine", 500)), t)
    put(tmp_path, HER, "{m}/Rec/9/Img", f"{FULL_ID}.dat", xor(full), t + 30)
    put(tmp_path, HER, "{m}/Img", "c0ffee.dat", xor(jpeg("same size", 2600)), t + 40)
    put(tmp_path, HER, "{m}/Img", "c0ffef.dat", xor(jpeg("other size", 900)), t + 40)
    backend = backend_of(db, tmp_path)
    message = record_line(backend, BOSS)["id"]
    path, diag = backend.record_picture(BOSS, message, "1")
    assert path is None and "elsewhere" not in diag
    path, diag = backend.record_picture(BOSS, message, "1", survey=True)
    assert path is None
    assert diag["elsewhere"] == {
        "scanned": 3, "budget_hit": False, "counts": {"name:dataid": 1, "size:full": 1},
        "files": [{"in": "other/m0/Rec/#9/Img", "name": "h32", "ext": ".dat", "size": 2600, "dt": 30,
                   "why": "name:dataid"},
                  {"in": "other/m0/Img", "name": "h6", "ext": ".dat", "size": 2600, "dt": 40, "why": "size:full"}]}
    told = json.dumps(diag, ensure_ascii=False)
    for secret in (FULL_ID, hashlib.md5(HER.encode()).hexdigest(), HER, HER_NAME, md5(full)):
        assert secret not in told, secret


def test_the_route_asks_for_the_survey_only_with_diag_1(tmp_path, forwarded, bots):
    bot = bots(forwarded.db, tmp_path)
    record = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"][-2]
    status, body = bot.get(image_path(bot, record["id"], "3"))
    assert status == 404 and body["absent"] is True and "elsewhere" not in body["diag"]
    status, body = bot.get(image_path(bot, record["id"], "3") + "&diag=1")
    assert status == 404 and body["absent"] is True and body["diag"]["elsewhere"]["counts"] == {}
    status, data, _ = bot.get(image_path(bot, record["id"], "2") + "&diag=1", raw=True)
    assert (status, data) == (200, forwarded.here)


def test_a_record_picture_the_bot_does_not_answer_in_time_ends_only_the_record_pictures():
    import importlib.util
    from test_chat_peek_tool import TOOL
    spec = importlib.util.spec_from_file_location("peek_tool_under_test", TOOL)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    asked = []

    def slow(path, timeout=None):
        asked.append(path)
        raise module.Stop(4, "连不上 Windows 上的机器人（测试）：timed out")

    bot = SimpleNamespace(get=slow)
    assert module.record_picture(bot, None, "a" * 12, "m1", "2") == (
        "图片没拿到：连不上 Windows 上的机器人（测试）：timed out", None)
    row, diag = module.record_picture(bot, None, "a" * 12, "m1", "3", survey=True)
    assert row.startswith("图片没拿到：前面一张已经等不到机器人回答") and diag is None and len(asked) == 1
    assert "diag=1" not in asked[0] and "item=2" in asked[0]

    def refused(path, timeout=None):
        raise module.Stop(3, "Windows 上的机器人不认这个 token")

    with pytest.raises(module.Stop):                       # (any other stop ends the run, as before)
        module.record_picture(SimpleNamespace(get=refused), None, "a" * 12, "m1", "2")

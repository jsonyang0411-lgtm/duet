"""卡片上的运单号 (PRM_CARD_WAYBILL, 2026-11-27; src/prm/card_waybill.py, src/wechat/cards.py, WcdbBackend.card_picture): the
waybill on a courier card a creator shares (a mini program card, WeChat appmsg 33 / 36; a link, 4 / 5) is read for her
draft: out of the card's XML, else off the card's own picture (Windows.Media.Ocr; only a file proven to be that message's,
never the screen).  Her job's line says it, 「[小程序·顺丰速运+] 您的好友分享了一条快递信息（卡片上的运单号：SF…）」, without
WeChat's useless fallback address; a shipping_notice reply repeating it is not refused (any other number still is).  Off:
the line, the job, the drafts and the operator's decision word for word as dc89acb's PrmService (read from git) makes them.

Real case (2026-11-26, details invented): in her group, after we asked for the waybill of the samples she sends back, she
shared 顺丰速运+'s card; the bot's line was 「[小程序] 您的好友分享了一条快递信息 https://mp.weixin.qq.com/mp/waerrpage?…」 and
the draft asked her for the number again.

The recognizer is a fake (test_picture_text's ``Ocr``); the PRM service and the relay are real (test_prm's Bot, test_group_link's
linked group); the backend's part is the real WcdbBackend over test_chat_peek's fake WeChat 4 database with the card's
files in its attach folder.  Every name, number, id and waybill here is made up."""

import hashlib
import io
import json
import logging
import subprocess
import sys
import time
import types
from pathlib import Path
from xml.sax.saxutils import escape

import pytest
from PIL import Image

from test_picture_text import Ocr, picture
from test_prm import CREATOR, Bot, Clock, config as prm_config, draft

from src.edge import text as edge_text
from src.prm import card_waybill as C
from src.prm import deals, gates, platforms
from src.prm import picture_text as P
from src.prm.service import WAYBILL_NOT_YET, PrmService
from src.prm.store import HUMAN, PrmStore
from src.relay.service import ClaudeRelay, job_meta
from src.relay.store import RelayStore
from src.wechat import cards
from src.wechat.wcdb_backend import _special_info

ROOT = Path(__file__).resolve().parents[1]
BASE = "dc89acb"                    # this branch's base (origin/win-worker): the bot before the feature
WAYBILL = "SF1234567890123"
WAYBILL2 = "YT9876543210987"
OTHER = "SF5555555555555"           # a number like a waybill that is not hers
PHONE = "13800002222"
APPID = "wx00000000000000aa"
WAERR = f"https://mp.weixin.qq.com/mp/waerrpage?appid={APPID}&type=upgrade&upgradetype=3#wechat_redirect"
TITLE = "您的好友分享了一条快递信息"
OLD_LINE = f"[小程序] {TITLE} {WAERR}"
CARD_WORDS = ["待上门", "明天08:00-09:00 快递待上门", f"运单号 {WAYBILL}", "上海市 → 东莞市", f"寄件人 小美 {PHONE}",
              "收件人 测试仓库"]
CARD_TOLD = (f"待上门 / 明天08:00-09:00 快递待上门 / 运单号 {WAYBILL} / 上海市 → 东莞市 / 寄件人 小美 〈手机1〉 / "
             "收件人 测试仓库")


def card_xml(title=TITLE, kind="33", app="顺丰速运+", pagepath="pages/share/index?shareId=a1b2c3", des="", url=WAERR,
             extra="", thumb_length="21234", thumb_md5=""):
    """A card's XML as WeChat 4 writes a mini program's (made up after its fields; a link's with ``kind`` 4 / 5):
    ``thumb_length`` its ``cdnthumblength`` ("" none), ``thumb_md5`` a ``cdnthumbmd5`` (none by default)."""
    weapp = (f"<weappinfo><pagepath><![CDATA[{pagepath}]]></pagepath><username>gh_00000000000a@app</username>"
             f"<appid>{APPID}</appid><version>12</version><type>2</type></weappinfo>") if kind in ("33", "36") else ""
    source = f"<sourcedisplayname>{escape(app)}</sourcedisplayname>" if app else ""
    length = f"<cdnthumblength>{thumb_length}</cdnthumblength>" if thumb_length != "" else ""
    md5 = f"<cdnthumbmd5>{thumb_md5}</cdnthumbmd5>" if thumb_md5 else ""
    return (f'<msg><appmsg appid="" sdkver="0"><title>{escape(title)}</title><des>{escape(des)}</des>'
            f"<type>{kind}</type><url>{escape(url)}</url><appattach><cdnthumburl>3057020100044b304902010002"
            f"{'ab' * 20}</cdnthumburl>{md5}{length}<cdnthumbheight>576</cdnthumbheight>"
            f"<cdnthumbwidth>720</cdnthumbwidth></appattach>{source}{weapp}{extra}</appmsg>"
            "<appinfo><version>1</version><appname></appname></appinfo></msg>")


def card(b, xml=None, *, message_id="card1", **kw):
    """Her card as the WCDB backend hands it on (``_special_info`` as the backend calls it)."""
    return b.msg("[文件]", msg_type=49, special=_special_info(xml or card_xml(), 49), message_id=message_id, **kw)


class Cards:
    """The WCDB backend as PRM asks it for a card's picture (``card_picture``): ``files`` {message id: path} on this PC;
    every question written down."""

    def __init__(self, files=None):
        self.files = dict(files or {})
        self.asked: list = []

    def own_wxid(self):
        return "wxid_me01"

    def card_picture(self, chat, message_id):
        self.asked.append((chat, message_id))
        return str(self.files[message_id]) if message_id in self.files else None


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 27, 10, 0, 0, 0, 0, -1)))


@pytest.fixture
def made():
    bots = []
    yield bots.append
    for b in bots:
        b.prm.stop()
        b.relay.stop()


def bot(clock, tmp_path, made, switch="on", ocr=None, backend=None, **prm):
    b = Bot(clock, tmp_path, **({"prm_card_waybill": switch} if switch is not None else {}), **prm)
    made(b)
    if ocr is not None:
        b.prm.card_reader = P.PictureText(ocr)
    if backend is not None:
        b.prm.boss_groups.attach(backend)
    b.prm.register(CREATOR, "小美", "测试达人")
    return b


def lines_of(b, chat=CREATOR):
    """The newest draft job's lines, a line's 「[11-27 10:00] 」 taken off."""
    job = b.relay.store.latest_open(chat, drafts_only=True, system=False)
    return [line.split("] ", 1)[1] if line.startswith("[") and "] " in line[:16] else line
            for line in job["text"].split("\n")]


# ── what a waybill is ───────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("text, courier, want", [
    (f"运单号 {WAYBILL}", False, [WAYBILL]),
    (f"顺丰 {WAYBILL.lower()} 已揽收", False, [WAYBILL]),                      # (a courier's prefix, any case)
    ("运单号：SF 1234 5678 9012 3", False, [WAYBILL]),                        # (spaced as a card prints it)
    ("快递单号（中通）：78 1234 5678 9012", False, ["78123456789012"]),
    ("单号: 7812345678901", False, ["7812345678901"]),
    ("运单号 / 7812345678901", False, ["7812345678901"]),                      # (the recognizer's line break)
    (f"pages/share/index.html?waybillNo={WAYBILL}&from=share", False, [WAYBILL]),
    ("pages/detail?mailno=773123456789012", False, ["773123456789012"]),
    ("https://m.kuaidi100.com/result.jsp?nu=773123456789012", False, ["773123456789012"]),
    ("pages/detail?no=773123456789012", False, []),                           # (a bare 「no」: a courier's card only)
    ("pages/detail?no=773123456789012", True, ["773123456789012"]),
    (f"pages%2Fshare%3FwaybillNo%3D{WAYBILL}", False, [WAYBILL]),               # (a page path inside an address)
    ('{"waybillNo":"jdva12345678901","x":1}', False, ["JDVA12345678901"]),
    (f"JDX012345678901 和 {WAYBILL2}", False, ["JDX012345678901", WAYBILL2]),
    ("运单号：ＳＦ１２３４５６７８９０１２３", False, [WAYBILL]),                     # (full width)
    ("运单号 JT0001234567890", False, ["JT0001234567890"]),                    # (another courier, labelled)
])
def test_a_waybill_is_its_couriers_prefix_a_labelled_number_or_a_parameters_value(text, courier, want):
    assert C.waybills(text, courier_card=courier) == want


@pytest.mark.parametrize("text", [
    f"电话 {PHONE}", f"运单号 {PHONE}", f"运单号 86{PHONE}", f"手机 +86 {PHONE}", "订单号 2605123456789012",
    "寄样单号：YP2611270000001", "退样单号 TY0000000000088", "共 1234567890123 件", f"abc{WAYBILL}", f"{WAYBILL}0000",
    "SF12345678901", pytest.param(WAERR, id="wechat-fallback-url"),
    "3057020100044b30490201000204" + "ab" * 20, "pages/detail?orderNo=773123456789012",
    "pages/detail?id=773123456789012", "微信 abcdef_123", "身份证 110101199001011234", "",
    "运单号 SF12345678901", f"运单号 SF{PHONE}", f"运单号 JD{PHONE}", "快递单号 JT13800002222",
])
def test_phones_order_numbers_our_own_numbers_and_noise_are_never_a_waybill(text):
    assert C.waybills(text) == [] and C.waybills(text, courier_card=True) == [] and C.in_words(text) == []


def test_two_waybills_are_both_told_each_once_and_five_at_most():
    many = " ".join(f"SF{n:013d}" for n in range(1, 8))
    assert C.waybills(f"{WAYBILL}、{WAYBILL2}、{WAYBILL}") == [WAYBILL, WAYBILL2]
    assert C.in_words(many) == [f"SF{n:013d}" for n in range(1, 6)] and C.WAYBILLS_MAX == platforms.RETURN_WAYBILLS_MAX
    assert C.notes([WAYBILL, WAYBILL2]) == f"（卡片上的运单号：{WAYBILL}、{WAYBILL2}）"
    assert C.notes([], courier_card=True) == "（卡片上的运单号：没读到）" and C.notes([]) == ""
    assert C.notes([], "字", True) == "（卡片上的运单号：没读到）（卡片上的字：字）"
    pairs = [("title", "x"), ("weappinfo/pagepath", f"a?waybillNo={WAYBILL}"), ("des", f"运单号 {WAYBILL} {WAYBILL2}")]
    assert C.find(pairs) == [("weappinfo/pagepath", WAYBILL), ("des", WAYBILL2)]


def test_every_waybill_found_is_one_jst_return_order_takes_as_it_is():
    found = C.waybills(f"运单号：SF 1234 5678 9012 3；快递单号 78-1234-5678-9012；{WAYBILL2.lower()}")
    assert found == [WAYBILL, "78123456789012", WAYBILL2]
    action = platforms._return_order({"creator_platform_id": "Test_Ret_0815", "waybills": found})
    assert action["waybills"] == found                                         # (the same shapes, taken as they are)
    assert platforms.return_waybill(" sf 1234-5678-9012-3 ") == WAYBILL
    assert [platforms.return_waybill(v) for v in ("abc", True, None, ["x"], "短号12")] == ["", "", "", "", ""]
    with pytest.raises(platforms.ActionError):
        platforms._return_order({"creator_platform_id": "Test_Ret_0815", "waybills": ["她说明天寄"]})


# ── what the backend reads of a card ────────────────────────────────────────────────────────────────────────────────

def test_the_backend_reads_a_cards_mini_program_name_and_its_other_texts():
    special = _special_info(card_xml(pagepath=f"pages/share/index?waybillNo={WAYBILL}", des="点开查看物流"), 49)
    assert (special["type"], special["title"], special["url"]) == ("33", TITLE, WAERR)
    assert special["card"]["app"] == "顺丰速运+"
    texts = special["card"]["texts"]
    assert texts["des"] == "点开查看物流" and texts["weappinfo/pagepath"].endswith(WAYBILL)
    assert texts["appattach/cdnthumblength"] == "21234" and texts["@sdkver"] == "0"
    assert not {"title", "type", "url", "@appid"} & set(texts)                 # (kept already; an empty one is none)
    # its app's name else in <msg><appinfo>; a card of no more than a title, a type and an address: no card at all
    root_app = ("<msg><appmsg><title>t</title><type>5</type><des>d</des></appmsg>"
                "<appinfo><appname>某应用</appname></appinfo></msg>")
    assert _special_info(root_app, 49)["card"] == {"app": "某应用", "texts": {"des": "d"}}
    bare = "<msg><appmsg><title>新品测评</title><type>5</type><url>https://x</url></appmsg></msg>"
    assert _special_info(bare, 49) == {"kind": "appmsg", "type": "5", "title": "新品测评", "url": "https://x"}
    # other kinds have none; a quote inside is not the card's; the texts have limits
    assert "card" not in _special_info("<msg><appmsg><title>x</title><type>2000</type><des>d</des></appmsg></msg>", 49)
    quoted = card_xml(extra=f"<refermsg><content>运单号 {OTHER}</content></refermsg>")
    assert not any(OTHER in t for t in _special_info(quoted, 49)["card"]["texts"].values())
    long = card_xml(extra="".join(f"<f{n}>{'字' * 300}</f{n}>" for n in range(80)))
    many = _special_info(long, 49)["card"]["texts"]
    assert len(many) <= cards.TEXTS_MAX and sum(map(len, many.values())) <= cards.TEXTS_CHARS
    huge = _special_info(card_xml(des="长" * 5000), 49)["card"]["texts"]["des"]
    assert len(huge) == cards.TEXT_CHARS
    assert C.CARD_KINDS == cards.CARD_KINDS and C.KEY == "card"
    assert cards.thumb_md5s(None) == [] and cards.info(None) == {}


def test_the_line_of_each_kind_of_card():
    with_number = {"msg_type": 49, "special": _special_info(card_xml(pagepath=f"p?waybillNo={WAYBILL}"), 49)}
    assert C.is_card(with_number) and C.courier(with_number) and C.in_card(with_number) == [WAYBILL]
    assert C.head(with_number, edge_text.message_text(with_number)) == f"[小程序·顺丰速运+] {TITLE}"
    shop = {"msg_type": 49, "special": _special_info(card_xml(title="春季新品", app="某【商城】", url=""), 49)}
    assert C.head(shop, edge_text.message_text(shop)) == "[小程序·某 商城] 春季新品" and not C.courier(shop)
    nameless = {"msg_type": 49, "special": _special_info(card_xml(app="", url="https://example.com/p"), 49)}
    assert C.head(nameless, edge_text.message_text(nameless)) == f"[小程序] {TITLE} https://example.com/p"
    link = {"msg_type": 49, "special": _special_info(card_xml(title="新品测评", kind="5", app="", url=WAERR), 49)}
    assert edge_text.message_text(link) == f"[链接] 新品测评 {WAERR}"
    assert C.head(link, edge_text.message_text(link)) == "[链接] 新品测评"           # (the fallback address never)
    for other in ({"msg_type": 1, "content": "hi"}, {"msg_type": 49, "file_name": "a.pdf", "special": {"type": "6"}},
                  {"msg_type": 49, "special": {"type": "19"}}, {**with_number, "quoted_content": "x"},
                  {"msg_type": "x"}, {"msg_type": 49, "special": "33"}):
        assert not C.is_card(other), other


# ── the backend finds the card's own picture ────────────────────────────────────────────────────────────────────────

def jpeg(colour, size=(720, 576)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, colour).save(out, "JPEG")
    return out.getvalue()


def xor(data: bytes, key: int = 0x5A) -> bytes:
    """A WeChat 3 ``.dat``: every byte XOR one key (media.py decodes it without any picture key)."""
    return bytes(b ^ key for b in data)


@pytest.fixture
def peek(tmp_path, monkeypatch):
    """test_chat_peek's fake WeChat 4 database and the real WCDB backend over it (its pictures below tmp_path/wechat)."""
    from test_boss_groups_backend import BOSS, HER, GroupDb
    from test_chat_peek import backend_of
    from test_new_friends import Clock as WeChatClock

    monkeypatch.chdir(tmp_path)                       # (data/media_cache …)
    db = GroupDb(WeChatClock())
    return types.SimpleNamespace(db=db, her=HER, boss=BOSS, backend=lambda: backend_of(db, tmp_path),
                                 at=db.clock.now - 300)


def test_the_backend_finds_the_cards_own_picture_by_the_name_its_row_gives_hd_first(peek, tmp_path, caplog):
    from test_chat_peek import packed
    from test_chat_peek_records import put

    name, other = hashlib.md5(b"card one").hexdigest(), hashlib.md5(b"another").hexdigest()
    peek.db.say(peek.her, peek.her, card_xml(), peek.at, local_type=49)
    peek.db.chats[peek.her][0]["packed_info_data"] = packed(name)
    peek.db.say(peek.her, peek.her, "这是文字", peek.at + 5)
    thumb = put(tmp_path, peek.her, "{m}/Img", f"{name}_t.dat", xor(jpeg((200, 10, 10), (240, 192))), peek.at + 2)
    put(tmp_path, peek.her, "{m}/Img", f"{other}_t.dat", xor(jpeg((10, 200, 10))), peek.at)   # (the same second: not it)
    backend = peek.backend()
    card_line, words = backend.chat_lines(peek.her)["lines"]
    with caplog.at_level(logging.INFO):
        got = backend.card_picture(peek.her, card_line["id"])
    assert got and Image.open(got).size == (240, 192)
    assert "named by its packed_info_data (thumbnail)" in caplog.text
    assert name not in caplog.text and peek.her not in caplog.text            # (shapes and counts only)
    hd = put(tmp_path, peek.her, "{m}/Img", f"{name}_h.dat", xor(jpeg((200, 10, 10), (1440, 1152))), peek.at + 40)
    assert Image.open(backend.card_picture(peek.her, card_line["id"])).size == (1440, 1152)   # (the HD file first)
    hd.unlink()
    thumb.unlink()
    assert backend.card_picture(peek.her, card_line["id"]) is None               # (never another's picture, by time)
    assert backend.card_picture(peek.her, words["id"]) is None                 # (no card)
    assert backend.card_picture(peek.her, "f" * 32) is None and backend.card_picture(peek.boss, card_line["id"]) is None
    assert backend.card_picture(peek.her, "") is None and backend.card_picture("wxid_x@openim", card_line["id"]) is None


def test_the_thumbnail_md5_of_its_xml_and_wechats_cache_named_by_its_id_and_time_prove_it_too(peek, tmp_path):
    from test_chat_peek_records import month_of, put

    md5 = hashlib.md5(b"its thumbnail").hexdigest()
    peek.db.say(peek.her, peek.her, card_xml(extra=f"<thumbmd5>{md5.upper()}</thumbmd5>"), peek.at, local_type=49)
    put(tmp_path, peek.her, "{m}/Img", f"{md5}_t.dat", xor(jpeg((1, 2, 3), (300, 240))), peek.at + 3)
    peek.db.say(peek.her, peek.her, card_xml(title="又一张快递卡片"), peek.at + 60, local_type=49)
    row = peek.db.chats[peek.her][0]
    thumbs = (tmp_path / "wechat" / "cache" / month_of(peek.at) / "Message"
              / hashlib.md5(peek.her.encode()).hexdigest() / "Thumb")
    thumbs.mkdir(parents=True)
    (thumbs / f"9{row['local_id']}_{row['create_time']}_thumb.jpg").write_bytes(jpeg((9, 9, 9), (320, 256)))  # (not it)
    (thumbs / f"x_{row['create_time']}_thumb.jpg").write_bytes(jpeg((8, 8, 8), (330, 264)))                  # (nor this)
    backend = peek.backend()
    second, first = backend.chat_lines(peek.her)["lines"][::-1]
    assert Image.open(backend.card_picture(peek.her, first["id"])).size == (300, 240)
    assert backend.card_picture(peek.her, second["id"]) is None
    (thumbs / f"{row['local_id']}_{row['create_time']}_thumb.jpg").write_bytes(jpeg((7, 7, 7), (340, 272)))
    assert Image.open(backend.card_picture(peek.her, second["id"])).size == (340, 272)
    import xml.etree.ElementTree as ET
    appmsg = ET.fromstring(card_xml(extra=f"<thumbmd5>{md5.upper()}</thumbmd5><x><cdnthumbmd5>{md5}</cdnthumbmd5></x>"
                                          "<thumbfullmd5>not hex</thumbfullmd5><md5>" + "a" * 32 + "</md5>")).find("appmsg")
    assert cards.thumb_md5s(appmsg) == [md5]                                    # (each once; a thumbnail's md5 only)


@pytest.fixture
def v2(tmp_path):
    """WeChat 4 V2 ``.dat`` files (31 bytes more than the picture), their key known to the bot for the account folder
    「wechat」 (data/wechat_image_keys.json, as test_chat_peek_record_layout writes it)."""
    from test_chat_peek_record_layout import AES, XOR
    from src.wechat import image_key

    (tmp_path / "data").mkdir(exist_ok=True)
    (tmp_path / "data" / "wechat_image_keys.json").write_text(
        json.dumps({"wechat": {"aes": AES.decode(), "xor": XOR}}), encoding="utf-8")
    return lambda data: image_key.encode_v4(data, AES, XOR)


def test_a_thumbnail_no_name_proves_is_proven_by_its_decoded_md5(peek, tmp_path, v2, caplog):
    """The PC (2026-11-27, WeChat 4.1, 顺丰速运+'s card): nothing names the card's picture; it is ``<month>/Img/<another
    name>_t.dat``, the XML's ``cdnthumblength`` + 31 bytes, written 10 s after the card, its decoded JPEG's md5 the
    XML's ``cdnthumbmd5``.  Another file of that length in the same second (another md5) is decoded in memory only:
    nothing of it is written; never one by its time."""
    from test_chat_peek_records import put

    thumb = jpeg((200, 30, 30), (520, 416))
    md5 = hashlib.md5(thumb).hexdigest()
    peek.db.say(peek.her, peek.her, card_xml(thumb_length=str(len(thumb)), thumb_md5=md5.upper()), peek.at, local_type=49)
    put(tmp_path, peek.her, "{m}/Img", f"{hashlib.md5(b'theirs').hexdigest()}_t.dat", v2(thumb), peek.at + 10)
    decoy = thumb[:-1] + b"\x00"                                                 # (its length, another md5)
    put(tmp_path, peek.her, "{m}/Img", f"{hashlib.md5(b'other').hexdigest()}_t.dat", v2(decoy), peek.at)
    put(tmp_path, peek.her, "{m}/Img", f"{hashlib.md5(b'small').hexdigest()}.dat", v2(jpeg((1, 1, 1), (60, 48))), peek.at)
    backend = peek.backend()
    card_line = backend.chat_lines(peek.her)["lines"][0]
    with caplog.at_level(logging.INFO):
        got = backend.card_picture(peek.her, card_line["id"])
    assert got and Path(got).read_bytes() == thumb and Image.open(got).size == (520, 416)
    assert "its decoded picture has the thumbnail md5 of its XML (thumbnail)" in caplog.text
    assert md5 not in caplog.text.lower() and peek.her not in caplog.text          # (shapes and counts only)
    cache = tmp_path / "data" / "media_cache"
    assert [p.name for p in cache.iterdir()] == [f"{hashlib.sha1(thumb).hexdigest()}.jpg"]   # (nothing of the other)
    # one decode at most: the other (nearer in time) is tried first, and nothing is proven
    for p in cache.iterdir():
        p.unlink()
    with pytest.MonkeyPatch.context() as mp, caplog.at_level(logging.INFO):
        mp.setattr(cards, "CONTENT_DECODES_MAX", 1)
        assert backend.card_picture(peek.her, card_line["id"]) is None
    assert "2 file(s) of its thumbnail's length, 1 decoded, none with its md5" in caplog.text
    assert not list(cache.iterdir())
    # no md5 in the XML, or no length: no file is proven by what it is
    for n, xml in enumerate((card_xml(thumb_length=str(len(thumb))), card_xml(thumb_length="", thumb_md5=md5))):
        peek.db.say(peek.her, peek.her, xml, peek.at + 1 + n, local_type=49)
        newest = peek.backend().chat_lines(peek.her)["lines"][-1]
        assert newest["id"] != card_line["id"] and peek.backend().card_picture(peek.her, newest["id"]) is None


def test_the_thumbnail_lengths_of_a_cards_xml():
    import xml.etree.ElementTree as ET

    appmsg = ET.fromstring(card_xml(thumb_length="29360", extra=(
        "<x><cdnthumblength>29360</cdnthumblength></x><thumblength>1200</thumblength><length>99</length>"
        "<y><cdnthumblength>12 kb</cdnthumblength><cdnthumblength>0</cdnthumblength>"
        "<cdnthumblength>99999999999</cdnthumblength><cdnthumblength>１２</cdnthumblength></y>"))).find("appmsg")
    assert cards.thumb_lengths(appmsg) == [29360, 1200]                           # (each once; a thumbnail's only)
    assert cards.thumb_lengths(None) == []
    folder = Path("/nowhere")
    assert cards.find_picture([folder], [("a" * 32, "md5")], 0.0, cache_dir=folder, max_bytes=1,
                              lengths=[True, "12", -1, 0])[1] == "1 name(s) of it, 0 file(s) named so"


def test_the_backends_search_is_bounded_and_never_by_time(tmp_path, monkeypatch):
    folder = tmp_path / "attach" / "c"
    name = hashlib.md5(b"x").hexdigest()
    at = time.mktime((2026, 11, 27, 10, 0, 0, 0, 0, -1))
    for month, colour in (("2026-11", (1, 1, 1)), ("2025-01", (2, 2, 2))):
        (folder / month / "Img").mkdir(parents=True)
    (folder / "2025-01" / "Img" / f"{name}.dat").write_bytes(xor(jpeg((2, 2, 2))))      # (a month far away: not looked at)
    (folder / "2026-11" / "Img" / f"{hashlib.md5(b'near').hexdigest()}.dat").write_bytes(xor(jpeg((1, 1, 1))))
    path, why = cards.find_picture([folder], [(name, "packed")], at, cache_dir=tmp_path / "cache", max_bytes=10 ** 7)
    assert path is None and why == "1 name(s) of it, 0 file(s) named so"
    (folder / "2026-11" / "Img" / f"{name}.dat").write_bytes(b"not a picture at all" * 20)
    assert cards.find_picture([folder], [(name, "packed")], at, cache_dir=tmp_path / "cache", max_bytes=10 ** 7)[1] \
        == "1 name(s) of it, 1 file(s) named so, 1 of them not readable"
    assert cards.find_picture([folder], [("not a name", "packed")], at, cache_dir=tmp_path, max_bytes=1)[0] is None
    monkeypatch.setattr(cards, "SCAN_FILES_MAX", 1)
    assert "the file budget ran out" in cards.find_picture([folder], [(name, "packed")], at, cache_dir=tmp_path,
                                                           max_bytes=10 ** 7)[1]
    assert cards.months_of(at, now=at) == {"2026-10", "2026-11", "2026-12"}


# ── her job's line ──────────────────────────────────────────────────────────────────────────────────────────────────

def _old_service():
    """dc89acb's src/prm/service.py (git), its relative imports the package's modules now; None when git cannot give it."""
    try:
        source = subprocess.run(["git", "show", f"{BASE}:src/prm/service.py"], cwd=ROOT, capture_output=True, text=True,
                                timeout=30, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    name = "src.prm.old_service_card_base"
    module = types.ModuleType(name)
    module.__package__ = "src.prm"
    module.__file__ = str(ROOT / "src/prm/service.py")
    sys.modules[name] = module
    exec(compile(source, module.__file__, "exec"), module.__dict__)
    return module


CARDS_SAID = [card_xml(pagepath=f"pages/share/index.html?waybillNo={WAYBILL}&from=share"),     # (its number in the XML)
              card_xml(),                                                                         # (only on its picture)
              card_xml(title="春季新品上新", app="某某商城", pagepath="pages/goods?id=1"),             # (a shop's card)
              card_xml(title="新品测评", kind="5", app="", des="点开看看", url="https://example.com/a")]   # (a link)


def test_off_the_cards_line_its_job_and_a_reply_repeating_her_number_are_as_before(clock, tmp_path):
    """dc89acb's PrmService (git) and this one with the switch off (and with no such setting at all), the same cards
    (with the card info the backend reads now): every job's text and meta, the draft, the deal's notes and an operator's
    「发送」 are the same; the line is the old useless one; neither the picture nor a reader is ever asked."""
    old = _old_service()
    if old is None:
        pytest.skip("git cannot give dc89acb's service")
    shot = picture(tmp_path, "card.png")

    def run(service_class, n, **settings):
        c = Clock(clock.now)
        relay = ClaudeRelay(prm_config(), store=RelayStore(":memory:"), clock=c, files_dir=tmp_path / f"relay{n}",
                            send=lambda chat, t: True)
        prm = service_class(prm_config(**settings), relay, store=PrmStore(":memory:"), clock=c,
                            send=lambda chat, t: True, send_file=None)
        backend, ocr = Cards({f"m{k}": shot for k in range(4)}), Ocr(CARD_WORDS)
        prm.boss_groups.attach(backend)
        prm.card_reader = P.PictureText(ocr)
        try:
            prm.register(CREATOR, "小美", "测试达人")
            for k, xml in enumerate(CARDS_SAID):
                prm.handle({"message_id": f"m{k}", "chat_id": CREATOR, "sender_id": CREATOR, "sender_name": "小美",
                            "content": "[文件]", "msg_type": 49, "is_group": False, "timestamp": c.now,
                            "special": _special_info(xml, 49)})
                c.now += 1
            c.now += 30
            job = relay.next_job(0, ("prm",))
            meta = {k: v for k, v in job_meta(job).items() if k != "prm_db"}     # (each database's own id)
            out = [(job["text"], json.dumps(meta, ensure_ascii=False, sort_keys=True))]
            assert relay.finish(job["id"], {"ok": True, "text": json.dumps(draft(
                message_kind="shipping_notice", reply_draft=f"收到啦～单号 {WAYBILL} 我们这边登记一下", slots={},
                stage_proposal="", reason="她发来退回的运单号"), ensure_ascii=False), "duration_s": 1})
            relay.tick()
            [packet] = prm.store.packets()
            out.append((packet["text"], packet["status"], packet["reason"], json.dumps(packet["meta"], sort_keys=True)))
            out.append([n_["text"] for n_ in prm.store.deal_of(packet["party_id"])["notices"]])
            out.append(prm.decide(packet["id"], "send"))
            assert backend.asked == [] and ocr.calls == []
            return out
        finally:
            prm.stop()
            relay.stop()

    before = run(old.PrmService, 0, prm_card_waybill="off")
    assert run(PrmService, 1, prm_card_waybill="off") == before == run(PrmService, 2)
    text, _ = before[0]
    assert [line.split("] ", 1)[1] for line in text.split("\n")] == [
        OLD_LINE, OLD_LINE, f"[小程序] 春季新品上新 {WAERR}", "[链接] 新品测评 https://example.com/a"]
    assert any(WAYBILL_NOT_YET in n_ for n_ in before[2])                        # (the block it had: refused as ever)
    assert before[3]["ok"] is False and "发货通知里的单号和系统记录对不上" in before[3]["error"]


def test_on_a_waybill_in_the_cards_xml_is_its_line_and_the_fallback_address_is_gone(clock, tmp_path, made):
    backend, ocr = Cards(), Ocr(CARD_WORDS)
    b = bot(clock, tmp_path, made, ocr=ocr, backend=backend)
    b.prm.handle(card(b, card_xml(pagepath=f"pages/share/index.html?waybillNo={WAYBILL}&from=share")))
    assert lines_of(b) == [f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：{WAYBILL}）"]
    assert backend.asked == [] and ocr.calls == []                              # (the XML had it: no picture read)
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert "waerrpage" not in job["text"] + job["meta"]


@pytest.mark.parametrize("xml, head", [
    (card_xml(title=f"运单 {WAYBILL} 待上门"), f"[小程序·顺丰速运+] 运单 {WAYBILL} 待上门"),               # (its title)
    (card_xml(des=f"运单号：{WAYBILL2}"), f"[小程序·顺丰速运+] {TITLE}"),                                # (its description)
    (card_xml(pagepath=f"pages%2Fdetail%3FmailNo%3D{WAYBILL}"), f"[小程序·顺丰速运+] {TITLE}"),           # (its page path)
    (card_xml(app="", extra=f'<weappinfo2 no="{WAYBILL2}"/>'), f"[小程序] {TITLE}"),                    # (an attribute)
    (card_xml(title="查快递", kind="5", app="", url=f"https://m.kuaidi100.com/result.jsp?nu={WAYBILL}"),
     f"[链接] 查快递 https://m.kuaidi100.com/result.jsp?nu={WAYBILL}"),                                 # (a link's address)
], ids=["title", "description", "page-path", "attribute", "link-url"])
def test_on_the_number_in_its_title_description_page_path_or_address_is_its_line(clock, tmp_path, made, xml, head):
    backend = Cards()
    b = bot(clock, tmp_path, made, ocr=Ocr(CARD_WORDS), backend=backend)
    b.prm.handle(card(b, xml))
    [line] = lines_of(b)
    number = WAYBILL2 if WAYBILL2 in xml and WAYBILL not in xml else WAYBILL
    assert line == f"{head}（卡片上的运单号：{number}）" and backend.asked == []


def test_on_a_number_only_on_its_picture_is_read_off_the_cards_own_picture_its_words_after_it_masked(clock, tmp_path,
                                                                                                       made, caplog):
    backend, ocr = Cards({"card1": picture(tmp_path, "card.png")}), Ocr(CARD_WORDS)
    b = bot(clock, tmp_path, made, ocr=ocr, backend=backend)
    with caplog.at_level(logging.INFO):
        b.prm.handle(card(b))
    assert lines_of(b) == [f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：{WAYBILL}）（卡片上的字：{CARD_TOLD}）"]
    assert backend.asked == [(CREATOR, "card1")] and len(ocr.calls) == 1
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert PHONE not in job["text"] + job["meta"] and b.relay.store.files(job["id"]) == []   # (never an attachment)
    [said] = [r.getMessage() for r in caplog.records if "a card (kind" in r.getMessage()]
    assert said.startswith("PRM: party 1: a card (kind 33): 1 waybill(s), its picture read (") and WAYBILL not in said
    # the number she types later is the same placeholder (a sample order still gets it back)
    b.clock.now += 60
    b.prm.handle(b.msg(f"电话 {PHONE}", message_id="m2"))
    assert lines_of(b)[-1] == "电话 〈手机1〉"


def test_on_a_couriers_card_with_nothing_found_says_so_and_another_card_says_nothing_more(clock, tmp_path, made):
    backend = Cards()                                                           # (no picture of it on this PC)
    b = bot(clock, tmp_path, made, ocr=Ocr(CARD_WORDS), backend=backend)
    for n, xml in enumerate([card_xml(), *CARDS_SAID[2:]]):
        b.prm.handle(card(b, xml, message_id=f"c{n}"))
    assert lines_of(b) == [f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：没读到）", "[小程序·某某商城] 春季新品上新",
                           "[链接] 新品测评 https://example.com/a"]
    assert backend.asked == [(CREATOR, "c0")]                                    # (only a courier's card is looked at)


def test_on_a_cards_picture_that_comes_late_is_read_into_her_job_while_it_waits(clock, tmp_path, made, caplog):
    """The PC (2026-11-27): WeChat wrote the card's picture 10 s after the card, after her job's SETTLE_SEC.  Her job
    waits for it (CARD_WAIT_SEC from the card at most), each round looks again; once it is there her line says what it
    says and the job is handed out at once."""
    from src.prm import service as S

    backend, ocr = Cards(), Ocr(CARD_WORDS)
    b = bot(clock, tmp_path, made, ocr=ocr, backend=backend)
    since = b.clock.now
    b.prm.handle(card(b))
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    assert lines_of(b) == [f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：没读到）"]
    assert job["ready_at"] == pytest.approx(since + S.CARD_WAIT_SEC)              # (held: not SETTLE_SEC)
    assert b.relay.store.claim_next(now=since + S.SETTLE_SEC + 1, kinds=("prm",)) is None
    b.clock.now = since + 5                                                       # (a round: not there yet)
    assert b.prm.sweep_card_waits() == 0 and backend.asked == [(CREATOR, "card1")] * 2
    backend.files["card1"] = picture(tmp_path, "card.png")                       # (it came: 10 s after the card)
    b.clock.now = since + 10
    with caplog.at_level(logging.INFO):
        assert b.prm.sweep_card_waits() == 1
    assert lines_of(b) == [f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：{WAYBILL}）（卡片上的字：{CARD_TOLD}）"]
    job = b.relay.store.get(job["id"])
    assert job["ready_at"] == pytest.approx(since + 10) and PHONE not in job["text"] and len(ocr.calls) == 1
    [said] = [r.getMessage() for r in caplog.records if "picture came" in r.getMessage()]
    assert said == f"PRM: party 1: a card's picture came 10 s later: 1 waybill(s); its job #{job['id']} told"
    b.clock.now += 5
    assert b.prm.sweep_card_waits() == 0 and len(backend.asked) == 3              # (looked for no more)
    assert b.relay.store.claim_next(now=b.clock.now, kinds=("prm",))["id"] == job["id"]
    # her reply repeating it goes (the gate knows it is hers)
    assert C.her_waybills([job["text"]]) == [WAYBILL]


def test_on_a_cards_picture_that_never_comes_lets_her_job_go_as_it_is(clock, tmp_path, made, caplog):
    from src.prm import service as S

    backend = Cards()
    b = bot(clock, tmp_path, made, ocr=Ocr(CARD_WORDS), backend=backend)
    since = b.clock.now
    b.prm.handle(card(b))
    job = b.relay.store.latest_open(CREATOR, drafts_only=True, system=False)
    b.clock.now = since + 3                                                       # (another line of hers joins it:
    b.prm.handle(b.msg("寄回去了", message_id="m2"))                              # its time set anew, held again)
    b.clock.now = since + 5
    b.prm.sweep_card_waits()
    assert b.relay.store.get(job["id"])["ready_at"] == pytest.approx(since + S.CARD_WAIT_SEC)
    with caplog.at_level(logging.INFO):
        while b.clock.now < since + S.CARD_WAIT_SEC:
            b.clock.now += 5
            b.prm.sweep_card_waits()
    assert lines_of(b) == [f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：没读到）", "寄回去了"]
    assert "a card's picture did not come in 45 s; its job goes as it is" in caplog.text
    asked = len(backend.asked)
    b.clock.now += 5
    b.prm.sweep_card_waits()
    assert len(backend.asked) == asked and not b.prm._card_waits                 # (let go)
    assert b.relay.store.claim_next(now=b.clock.now, kinds=("prm",))["id"] == job["id"]


def test_on_a_cards_job_a_worker_took_or_a_person_has_is_left_as_it_is(clock, tmp_path, made):
    from src.prm import service as S

    backend = Cards()
    b = bot(clock, tmp_path, made, ocr=Ocr(CARD_WORDS), backend=backend)
    since = b.clock.now
    b.prm.handle(card(b))
    taken = b.relay.store.claim_next(now=since + S.CARD_WAIT_SEC, kinds=("prm",))  # (a worker took it all the same)
    backend.files["card1"] = picture(tmp_path, "card.png")
    b.clock.now = since + 10
    assert b.prm.sweep_card_waits() == 0 and not b.prm._card_waits
    assert C.NOT_READ in b.relay.store.get(taken["id"])["text"]
    assert backend.asked == [(CREATOR, "card1")]                                  # (not looked for again)
    # a person has the chat: the line is recorded, no job; nothing is looked for again either
    deal = b.prm.store.deal_of(1, b.clock.now)
    b.prm.store.update_deal(deal["id"], b.clock.now, mode=HUMAN, mode_until=b.clock.now + 3600)
    del backend.files["card1"]
    b.prm.handle(card(b, message_id="card2"))
    for _ in range(int(S.CARD_WAIT_SEC // 5) + 2):
        b.clock.now += 5
        b.prm.sweep_card_waits()
    assert backend.asked == [(CREATOR, "card1"), (CREATOR, "card2")] and not b.prm._card_waits


def test_her_card_in_the_group_whose_picture_comes_late_is_read_into_her_job(group, tmp_path):
    from test_group_link import GROUP

    group.prm.handle(gcard(group))
    assert lines_of(group, GROUP)[-1] == f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：没读到）"
    group.cards.files["g-card"] = picture(tmp_path, "card.png")
    group.clock.now += 10
    assert group.prm.sweep_card_waits() == 1
    assert lines_of(group, GROUP)[-1] == f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：{WAYBILL}）（卡片上的字：{CARD_TOLD}）"
    assert group.cards.asked == [(GROUP, "g-card")] * 2 and len(group.ocr.calls) == 1


@pytest.mark.parametrize("words, said", [
    (["待上门", f"寄件人 小美 {PHONE}"], "（卡片上的运单号：没读到）（卡片上的字：待上门 / 寄件人 小美 〈手机1〉）"),
    ([f"运单号 {WAYBILL}", f"子单号 {WAYBILL2}"], f"（卡片上的运单号：{WAYBILL}、{WAYBILL2}）"
                                               f"（卡片上的字：运单号 {WAYBILL} / 子单号 {WAYBILL2}）"),
    ([], "（卡片上的运单号：没读到）"),                                         # (a picture with no words)
])
def test_on_the_words_of_its_picture_decide_and_a_phone_is_never_a_waybill(clock, tmp_path, made, words, said):
    b = bot(clock, tmp_path, made, ocr=Ocr(words), backend=Cards({"card1": picture(tmp_path, "card.png")}))
    b.prm.handle(card(b))
    assert lines_of(b) == [f"[小程序·顺丰速运+] {TITLE}{said}"]


def test_on_without_a_reader_or_a_backend_that_finds_pictures_only_the_xml_counts(clock, tmp_path, made):
    """The Mac (no Windows recognizer: ``available`` false), a backend without ``card_picture``: no picture is looked
    for, a courier's card says nothing was read."""
    backend = Cards({"card1": picture(tmp_path, "card.png")})
    b = bot(clock, tmp_path, made, backend=backend)
    b.prm.card_reader = P.PictureText(None) if sys.platform != "win32" else None
    b.prm.handle(card(b))
    assert lines_of(b) == [f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：没读到）"] and backend.asked == []
    other = bot(clock, tmp_path / "2", made, ocr=Ocr(CARD_WORDS), backend=types.SimpleNamespace(own_wxid=lambda: "x"))
    other.prm.handle(card(other))
    assert lines_of(other) == [f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：没读到）"]


def test_on_with_picture_text_on_its_reader_is_used(clock, tmp_path, made):
    ocr = Ocr(CARD_WORDS)
    b = bot(clock, tmp_path, made, backend=Cards({"card1": picture(tmp_path, "card.png")}))
    b.prm.picture_text = P.PictureText(ocr)
    b.prm.card_reader = P.PictureText(Ocr(["别的"]))                               # (not this one)
    b.prm.handle(card(b))
    assert lines_of(b)[0].startswith(f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：{WAYBILL}）") and len(ocr.calls) == 1


def test_on_the_macs_edge_side_and_a_line_windows_wrote_are_as_before(clock, tmp_path, made):
    b = bot(clock, tmp_path, made, ocr=Ocr(CARD_WORDS), backend=Cards(), wechat_backend="edge")
    b.prm.handle(card(b))
    assert lines_of(b) == [OLD_LINE]
    on = bot(clock, tmp_path / "2", made, ocr=Ocr(CARD_WORDS), backend=Cards())
    on.prm.handle({**card(on), "content": OLD_LINE, "edge_event_id": 7})
    assert lines_of(on) == [OLD_LINE]                                          # (Windows' line, as it came)
    assert C.switch_on(types.SimpleNamespace(prm_card_waybill="on", wechat_backend="edge")) is False
    assert C.switch_on(types.SimpleNamespace()) is False and C.switch_on(types.SimpleNamespace(prm_card_waybill="on"))


def test_on_her_card_while_a_person_has_the_chat_is_recorded_with_its_waybill(clock, tmp_path, made):
    b = bot(clock, tmp_path, made, ocr=Ocr(CARD_WORDS), backend=Cards({"card1": picture(tmp_path, "card.png")}))
    party = b.prm.store.party_by_wxid(CREATOR)
    deal = b.prm.store.deal_of(party["id"])
    b.prm.store.update_deal(deal["id"], clock.now, mode=HUMAN, mode_until=clock.now + 3600)
    b.prm.handle(card(b))
    assert b.relay.store.list_jobs() == []
    [event] = b.prm.store.events(deal["id"], kinds=("creator_message",))
    assert event["detail"]["text"].endswith(f"（卡片上的运单号：{WAYBILL}）（卡片上的字：{CARD_TOLD}）")
    # the next draft hears it (its history) and a reply repeating that number is not refused
    b.clock.now += 3700
    b.prm.handle(b.msg("收到了吗", message_id="m2"))
    job = b.worker_takes()
    meta = json.loads(job["meta"]) if isinstance(job["meta"], str) else job["meta"]
    assert any(WAYBILL in h["text"] for h in meta["history"])
    b.finish(job["id"], draft(message_kind="shipping_notice", reply_draft=f"收到啦，{WAYBILL} 登记好了", slots={},
                              stage_proposal=""))
    packet = b.prm.store.packet_for_job(job["id"])
    assert packet["meta"][C.HER_WAYBILLS] == [WAYBILL] and b.prm.decide(packet["id"], "send")["ok"]


# ── a group the bot drafts in ───────────────────────────────────────────────────────────────────────────────────────

@pytest.fixture
def group(clock, tmp_path, request):
    from test_group_link import linked, setup as link_setup

    b = link_setup(clock, tmp_path, prm_card_waybill="on", **getattr(request, "param", {}))
    b.cards = Cards()
    b.backend.card_picture = b.cards.card_picture
    b.ocr = Ocr(CARD_WORDS)
    b.prm.card_reader = P.PictureText(b.ocr)
    linked(b, member=1)
    yield b
    b.prm.stop()
    b.relay.stop()


def gcard(b, xml=None, message_id="g-card", **kw):
    from test_group_link import gmsg

    return gmsg(b, "[文件]", msg_type=49, special=_special_info(xml or card_xml(), 49), message_id=message_id, **kw)


def test_her_card_in_the_group_is_read_once_and_its_waybill_is_in_her_job(group, tmp_path):
    from test_group_link import GROUP

    group.cards.files["g-card"] = picture(tmp_path, "card.png")
    group.prm.handle(gcard(group))
    assert lines_of(group, GROUP)[-1] == f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：{WAYBILL}）（卡片上的字：{CARD_TOLD}）"
    assert group.cards.asked == [(GROUP, "g-card")] and len(group.ocr.calls) == 1   # (``_group_message`` and ``_take``)


def test_her_shang_wus_card_is_context_with_its_waybill(group):
    from test_group_link import BD, GROUP

    group.prm.handle(gcard(group, card_xml(pagepath=f"p?waybillNo={WAYBILL}"), sender=BD))
    [kept] = group.prm.boss_groups.job_group(GROUP)["lines"]
    assert kept["text"] == f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：{WAYBILL}）"
    group.clock.now += 30
    group.prm.handle(gcard(group, card_xml(title="收到了吗", kind="5", app="", url="https://example.com/x"),
                           message_id="g2"))
    job = group.relay.store.latest_open(GROUP, drafts_only=True, system=False)
    assert [x["text"] for x in json.loads(job["meta"])["group"]["lines"]] == [kept["text"]]


@pytest.mark.parametrize("group", [{"prm_group_her_side": "on"}], indirect=True)
def test_a_card_of_her_side_is_drafted_as_hers_with_its_waybill(group):
    from src.prm import boss_groups as bg
    from test_group_link import BD, GROUP

    group.prm.handle(gcard(group, card_xml(pagepath=f"p?waybillNo={WAYBILL}"), sender=BD))
    assert lines_of(group, GROUP)[-1] == bg.HER_SIDE_MARK + f"[小程序·顺丰速运+] {TITLE}（卡片上的运单号：{WAYBILL}）"


# ── a reply that repeats her number ─────────────────────────────────────────────────────────────────────────────────

def test_on_a_reply_repeating_her_cards_waybill_goes_and_any_other_number_is_still_refused(clock, tmp_path, made):
    b = bot(clock, tmp_path, made, ocr=Ocr(CARD_WORDS), backend=Cards())
    party = b.prm.store.party_by_wxid(CREATOR)
    b.prm.handle(card(b, card_xml(pagepath=f"p?waybillNo={WAYBILL}")))
    job = b.worker_takes()
    reply = f"收到啦～单号 {WAYBILL} 我们这边登记一下"
    b.finish(job["id"], draft(message_kind="shipping_notice", reply_draft=reply, slots={}, stage_proposal=""))
    packet = b.prm.store.packet_for_job(job["id"])
    assert packet["status"] == "pending" and packet["meta"][C.HER_WAYBILLS] == [WAYBILL]
    assert not any(WAYBILL_NOT_YET in n["text"] for n in b.prm.store.deal_of(party["id"])["notices"])
    # an edit that names another number is refused; hers goes out as written
    refused = b.prm.decide(packet["id"], "edit", f"收到啦～单号 {OTHER}")
    assert refused["ok"] is False and "发货通知里的单号和系统记录对不上" in refused["error"]
    assert b.prm.decide(packet["id"], "send")["ok"]
    b.prm.send_approved()
    assert (CREATOR, reply) in b.texts
    # her next lines name no number: a reply naming one is refused as before, and the deal says so
    b.clock.now += 120
    b.prm.handle(b.msg("寄出去了", message_id="m2"))
    second = b.worker_takes()
    b.finish(second["id"], draft(message_kind="shipping_notice", reply_draft=f"好的，{OTHER} 收到", slots={},
                                 stage_proposal=""))
    later = b.prm.store.packet_for_job(second["id"])
    assert C.HER_WAYBILLS not in later["meta"]
    assert any(WAYBILL_NOT_YET in n["text"] for n in b.prm.store.deal_of(party["id"])["notices"])
    assert b.prm.decide(later["id"], "send")["ok"] is False
    # the bot's own shipping notice still carries only the system's waybill: her number in it is refused
    deal = b.prm.store.deal_of(party["id"])
    _, own = deals.add_shipment(b.prm.store, deal["id"], "顺丰", "SF0000000000999", now=b.clock.now)
    packet = b.prm.store.packet(own)
    assert deals.own_notice(packet)
    edited = b.prm.decide(own, "edit", packet["text"] + f"（您寄回的 {WAYBILL} 也收到了）")
    assert edited["ok"] is False
    assert gates.waybill_ok(f"收到 {WAYBILL}", "", [WAYBILL], own=False) and not gates.waybill_ok(
        f"收到 {WAYBILL}", "", [], own=False)


def test_her_waybills_are_the_numbers_of_her_own_lines_only():
    assert C.her_waybills([f"[11-27 10:00] [小程序·顺丰速运+] x（卡片上的运单号：{WAYBILL}）", f"又一个 {WAYBILL2}",
                           f"重复 {WAYBILL}", "〈手机1〉 11-27 10:00"]) == [WAYBILL, WAYBILL2]
    assert C.her_waybills([]) == [] and C.her_waybills(None) == []
    assert C.kept_waybills({C.HER_WAYBILLS: [WAYBILL, 3, ""]}) == [WAYBILL] and C.kept_waybills({}) == []
    assert C.kept_waybills(None) == [] and C.kept_waybills({C.HER_WAYBILLS: "x"}) == []


# ── the switch and the bot's wiring ─────────────────────────────────────────────────────────────────────────────────

def test_the_bot_gives_a_reader_of_its_own_only_with_the_switch_on_and_picture_text_off(tmp_path):
    from types import SimpleNamespace

    from src.bot import Bot as RealBot
    from src.web.server import register_prm

    for card_switch, text_switch in (("on", "off"), ("on", "on"), ("off", "off"), ("off", "on")):
        backend = SimpleNamespace(send_text=lambda chat, text: True)
        relay = ClaudeRelay(prm_config(), store=RelayStore(":memory:"), files_dir=tmp_path / card_switch / text_switch,
                            send=lambda chat, text: True)
        prm = RealBot._start_prm(prm_config(prm_card_waybill=card_switch, prm_picture_text=text_switch),
                                 SimpleNamespace(_store=None), backend, relay)
        try:
            assert prm._card_waybill is (card_switch == "on")
            if card_switch == "on" and text_switch == "off":
                assert isinstance(prm.card_reader, P.PictureText)
            else:
                assert prm.card_reader is None
        finally:
            register_prm(None)
            prm.stop()
            relay.stop()

"""tools/miniapp_probe.py (卡片上的运单号, PRM_CARD_WAYBILL, 2026-11-27): the read-only probe the production PC runs to tell
where a courier card a creator shares carries its waybill (in its XML, only on its picture, nowhere) and which file is its
picture.  It prints shapes only: no name, id, word, path or full number (a number as its first 2 and last 4).  It imports
only what the bot's code had at c0376f6 (the PC's checkout), so it can go to the PC alone: a run against c0376f6's own
``src`` (git) proves it; its rules of a waybill are src/prm/card_waybill.py's, kept in step here.

The real WcdbBackend over test_chat_peek's fake WeChat 4 database (the card's picture a WeChat 3 ``.dat`` named by its
row's ``packed_info_data``), a fake recognizer.  Every name, id, number and waybill here is made up."""

import hashlib
import importlib.util
import io
import os
import subprocess
import sys
import tarfile
import textwrap
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_picture_text import Ocr
from test_prm_card_waybill import OTHER, PHONE, TITLE, WAYBILL, WAYBILL2, card_xml, jpeg, xor

from src.prm import card_waybill as C
from src.prm import picture_text as P
from src.prm import platforms
from src.wechat import cards

ROOT = Path(__file__).resolve().parents[1]
PROBE = ROOT / "tools" / "miniapp_probe.py"
PC = "c0376f6"                       # the PC's checkout: what the probe may import


def probe_module():
    spec = importlib.util.spec_from_file_location("miniapp_probe_under_test", PROBE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


SAMPLES = [f"运单号 {WAYBILL}", f"顺丰 {WAYBILL.lower()} 已揽收", "运单号：SF 1234 5678 9012 3", "快递单号（中通）：78 1234 5678 9012",
           "单号: 7812345678901", "运单号 / 7812345678901", f"pages/share/index.html?waybillNo={WAYBILL}&from=share",
           "pages/detail?mailno=773123456789012", "https://m.kuaidi100.com/result.jsp?nu=773123456789012",
           "pages/detail?no=773123456789012", f"pages%2Fshare%3FwaybillNo%3D{WAYBILL}", '{"waybillNo":"jdva12345678901"}',
           f"JDX012345678901 和 {WAYBILL2}", f"电话 {PHONE}", f"运单号 86{PHONE}", "订单号 2605123456789012",
           "寄样单号：YP2611270000001", f"abc{WAYBILL}", "SF12345678901", "运单号：ＳＦ１２３４５６７８９０１２３",
           f"{WAYBILL}、{WAYBILL2}、{WAYBILL}", "pages/detail?orderNo=773123456789012", "运单号 SF12345678901",
           f"运单号 SF{PHONE}", "运单号 JT0001234567890", ""]


def test_the_probes_rules_are_card_waybills():
    probe = probe_module()
    for text in SAMPLES:
        for courier in (False, True):
            assert probe.waybills(text, courier_card=courier) == C.waybills(text, courier_card=courier), text
        assert probe.waybills(text, params=False) == C.waybills(text, params=False), text
    for name in ("_PREFIXED", "_KNOWN", "_SHAPE", "_OTHER", "_PHONE", "_LABEL", "_URL_PARAM", "_JSON_PARAM"):
        assert getattr(probe, name).pattern == getattr(C, name).pattern, name
    assert probe._RETURN_WAYBILL.pattern == platforms._RETURN_WAYBILL.pattern
    assert (probe.PARAM_NAMES, probe.PARAM_ENDS, probe.GENERIC_PARAMS) == (C.PARAM_NAMES, C.PARAM_ENDS, C.GENERIC_PARAMS)
    assert (probe.COURIER_WORDS, probe.COURIER_FIELDS, probe.CARD_KINDS, probe.WAERR) == (
        C.COURIER_WORDS, C.COURIER_FIELDS, C.CARD_KINDS, C.WAERR)
    assert probe.APP_PATHS == cards.APP_PATHS and probe.SKIP_TAGS == cards.SKIP_TAGS
    assert probe.mask(WAYBILL) == "SF…0123" and probe.mask("123") == "…"


@pytest.fixture
def pc(tmp_path, monkeypatch):
    """test_chat_peek's fake WeChat 4 database (her private chat, a group), the real backend over it."""
    from test_boss_groups_backend import GROUP, HER, GroupDb
    from test_chat_peek import backend_of
    from test_new_friends import ME_SENDER, Clock as WeChatClock

    monkeypatch.chdir(tmp_path)
    db = GroupDb(WeChatClock())
    db.group(GROUP, "小美合作群", [HER, ME_SENDER], db.clock.now - 86400)
    return SimpleNamespace(db=db, her=HER, group=GROUP, backend=lambda: backend_of(db, tmp_path), now=db.clock.now)


def test_the_probe_prints_shapes_per_card_and_where_the_waybills_were(pc, tmp_path):
    from test_chat_peek import packed
    from test_chat_peek_records import put

    t = pc.now
    pc.db.say(pc.her, pc.her, card_xml(pagepath=f"pages/share/index.html?waybillNo={WAYBILL}&from=share"), t - 900,
              local_type=49)                                                   # (in the XML)
    name = hashlib.md5(b"her second card").hexdigest()
    pc.db.say(pc.her, pc.her, card_xml(), t - 600, local_type=49)             # (only on its picture)
    pc.db.chats[pc.her][0]["packed_info_data"] = packed(name)
    put(tmp_path, pc.her, "{m}/Img", f"{name}_t.dat", xor(jpeg((200, 10, 10), (600, 480))), t - 598)
    pc.db.say(pc.her, pc.her, card_xml(title="新品测评", kind="5", app="", url="https://example.com/a"), t - 300,
              local_type=49)                                                   # (a link: nowhere, no picture)
    pc.db.say(pc.her, pc.her, card_xml(pagepath=f"p?waybillNo={OTHER}"), t - 5 * 86400, local_type=49)   # (too old)
    pc.db.say(pc.her, pc.her, "这是文字", t - 200)
    pc.db.line(pc.group, pc.her, card_xml(title="春季新品", app="某某商城", pagepath="pages/goods?id=1"), t - 100)
    pc.db.chats[pc.group][0]["local_type"] = 49                                # (a shop's card in the group)
    probe = probe_module()
    ocr = Ocr(["待上门", f"运单号 {WAYBILL2}", f"寄件人 小美 {PHONE}"])
    said = []
    assert probe.run(pc.backend(), reader=P.PictureText(ocr), say=said.append, now=t) == 0
    out = "\n".join(said)
    assert said[0].endswith(": 4 found")
    assert "[1] kind 33 (mini program), group chat, 1 min old" in said
    assert "[4] kind 33 (mini program), private chat, 15 min old" in said
    assert "  waybill in the XML: weappinfo/pagepath SF…0123 (prefix)" in said
    assert "  url: WeChat's fallback (waerrpage)" in said and "  url: other http(s)" in said
    assert any(line.startswith("  appmsg tags: appattach, des, sourcedisplayname, title, type, url, weappinfo")
               for line in said)
    assert "  weappinfo tags: appid, pagepath, type, username, version" in said
    assert "  appattach thumb tags: cdnthumbheight, cdnthumblength, cdnthumburl, cdnthumbwidth" in said
    assert any(line.startswith("  packed_info_data: hex text, ") and line.endswith("1 name(s); thumbnail md5s in the XML: 0")
               for line in said)
    assert "  files named by them: m0/Img _t.dat 22" in out or "  files named by them: m0/Img _t.dat" in out
    assert any(line.startswith("  picture: decoded (packed, _t): jpeg 600x480") for line in said)
    assert any(line.startswith("  ocr: ok in ") and line.endswith("courier words yes, waybill: YT…0987") for line in said)
    assert "  ocr: not run (no picture)" in said
    assert said[-4:-1] == [
        "summary: 4 card(s) (33: 3, 5: 1); a waybill in the XML: 1; only on the picture: 1; nowhere: 2",
        "courier cards: 2 (in the XML: 1, only on the picture: 1, nowhere: 0)",
        "its picture: none 3, packed 1; decoded 1 of 4"]
    # (second run, 2026-11-27: the packed-named file is also written 2 s after its card: checked as a near file too)
    assert said[-1].startswith("files written near a card: decoded 1, md5 = the XML's 0, ")
    assert said[-1].endswith("a waybill read on it 1")
    assert any(line.startswith("  near file m0/Img _t.dat ") and "md5 = XML md5: no" in line
               and line.endswith("waybill: YT…0987") for line in said)
    for secret in [WAYBILL, WAYBILL2, OTHER, PHONE, TITLE, "新品测评", "春季新品", "某某商城", "顺丰速运+", "小美", pc.her,
                   pc.group, name, str(tmp_path), "example.com", "waerrpage?appid"]:
        assert secret not in out, secret


def test_the_probe_without_ocr_or_a_recognizer_and_by_kind_of_chat(pc):
    pc.db.say(pc.her, pc.her, card_xml(), pc.now - 60, local_type=49)
    probe = probe_module()
    said = []
    assert probe.run(pc.backend(), kind="group", say=said.append, now=pc.now) == 0
    assert said[0].endswith(": 0 found") and said[-4].startswith("summary: 0 card(s)")
    said.clear()
    assert probe.run(pc.backend(), say=said.append, now=pc.now, read_words=False) == 0
    assert "  ocr: not run (no picture)" in said                                  # (nothing named it: no file)
    assert probe.main(["--cards", "1", "--chat-kind", "private", "--no-ocr", "--days", "1"], backend=pc.backend()) == 0


def test_the_probe_says_when_the_database_cannot_be_read_and_its_help_is_english(tmp_path, capsys):
    probe = probe_module()
    broken = SimpleNamespace(recent_chats=lambda limit=0: None)
    assert probe.run(broken, say=print) == 2
    assert "FAIL" in capsys.readouterr().out
    for bad in (["--cards", "0"], ["--days", "0"], ["--chats", "501"]):
        with pytest.raises(SystemExit):
            probe.main(bad, backend=broken)
    assert probe.bot_dir_of(tmp_path) == tmp_path
    (tmp_path / "dist").mkdir()
    (tmp_path / "dist" / "webot.exe").write_bytes(b"MZ")
    assert probe.bot_dir_of(tmp_path) == tmp_path / "dist" and probe.bot_dir_of(tmp_path, "x") == Path("x")
    helped = subprocess.run([sys.executable, str(PROBE), "--help"], capture_output=True, text=True, timeout=60,
                            cwd=str(tmp_path))
    assert helped.returncode == 0 and "courier card" in helped.stdout and "--no-ocr" in helped.stdout
    assert not any("一" <= ch <= "鿿" for ch in helped.stdout)           # (English, like the other probe)


def test_the_probe_from_source_off_windows_exits_2(tmp_path):
    env = {k: v for k, v in os.environ.items() if k not in ("WEBOT_ENV_FILE",)}
    done = subprocess.run([sys.executable, "-X", "utf8", str(PROBE), "--bot-dir", str(tmp_path)], capture_output=True,
                          text=True, encoding="utf-8", timeout=120, env=env, cwd=str(tmp_path))
    assert done.returncode == 2 and "\nFAIL " in done.stdout                     # (here: no pywin32, no WCDB DLL)
    assert str(tmp_path) not in done.stdout
    gone = subprocess.run([sys.executable, "-X", "utf8", str(PROBE), "--bot-dir", str(tmp_path / "gone")],
                          capture_output=True, text=True, encoding="utf-8", timeout=120, env=env, cwd=str(tmp_path))
    assert gone.returncode == 2 and "FAIL the bot's folder is not there (--bot-dir)" in gone.stdout


SMOKE = textwrap.dedent("""\
    import hashlib, importlib.util, sys, time
    from unittest.mock import MagicMock
    for name in ("win32gui", "win32con", "win32clipboard", "win32process"):
        sys.modules.setdefault(name, MagicMock(name=name))
    sys.path.insert(0, sys.argv[1])                       # c0376f6's src, and nothing of this branch's
    from src.config import BotConfig
    from src.prm.picture_text import PictureText
    from src.wechat.wcdb_backend import WcdbBackend
    import src.wechat.wcdb_backend as W
    assert W.__file__.startswith(sys.argv[1]), W.__file__
    assert not hasattr(W, "cards")                         # (no card_picture, no src/wechat/cards.py there)
    HER, NOW = "wxid_xiaomei0000001", float(sys.argv[4])

    class Db:
        _config = {"myWxid": "wxid_me"}
        is_open = True
        def get_sessions(self, limit=500):
            return [{"username": HER, "sort_timestamp": NOW}]
        def get_messages(self, talker, limit=200, offset=0):
            rows = [{"sender_username": HER, "message_content": open(sys.argv[3], encoding="utf-8").read(),
                     "local_type": 49, "create_time": int(NOW - 60), "local_id": 7, "server_id": "svr7",
                     "packed_info_data": (b"\\x08\\x6a\\x10\\x0e\\x1a\\x22\\x22\\x20" + sys.argv[5].encode()).hex()}]
            return rows[offset:offset + limit] if talker == HER else []
        def get_display_names(self, usernames):
            return {u: "某人" for u in usernames}
        def resolve_nickname(self, wxid):
            return wxid
        def get_group_members(self, chat):
            return []

    backend = WcdbBackend(bot_display_name="x", groups=["*"], poll_sec=0,
                          config=BotConfig(private_chat_enabled=True, wechat_data_dir=sys.argv[2]))
    backend._client = Db()
    spec = importlib.util.spec_from_file_location("probe", sys.argv[6])
    probe = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(probe)
    reader = PictureText(lambda image, timeout: ["待上门", "运单号 " + sys.argv[7]])
    sys.exit(probe.run(backend, reader=reader, now=NOW))
""")


def test_the_probe_runs_on_the_code_the_pc_has_c0376f6(tmp_path):
    """c0376f6's ``src`` out of git, nothing of this branch on the path: the probe lists the card, finds its picture by
    the name its row gives, decodes it and reads the waybill off it."""
    try:
        archive = subprocess.run(["git", "archive", "--format=tar", PC, "src"], cwd=ROOT, capture_output=True,
                                 timeout=60, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        pytest.skip(f"git cannot give {PC}'s src")
    old = tmp_path / "old"
    with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
        tar.extractall(old, **({"filter": "data"} if hasattr(tarfile, "data_filter") else {}))
    now = time.time()
    name = hashlib.md5(b"the pc card").hexdigest()
    folder = (tmp_path / "wechat" / "msg" / "attach" / hashlib.md5(b"wxid_xiaomei0000001").hexdigest()
              / time.strftime("%Y-%m", time.localtime(now - 60)) / "Img")
    folder.mkdir(parents=True)
    (folder / f"{name}_t.dat").write_bytes(xor(jpeg((5, 6, 7), (640, 512))))
    xml = tmp_path / "card.xml"
    xml.write_text(card_xml(), encoding="utf-8")
    script = tmp_path / "smoke.py"
    script.write_text(SMOKE, encoding="utf-8")
    run = subprocess.run([sys.executable, "-X", "utf8", str(script), str(old), str(tmp_path / "wechat"), str(xml),
                          str(now), name, str(PROBE), WAYBILL], capture_output=True, text=True, encoding="utf-8",
                         timeout=120, cwd=str(tmp_path))
    assert run.returncode == 0, run.stdout + run.stderr
    lines = run.stdout.splitlines()
    assert lines[0].endswith(": 1 found") and "[1] kind 33 (mini program), private chat, 1 min old" in lines
    assert any(line.startswith("  picture: decoded (packed, _t): jpeg 640x512") for line in lines)
    assert lines[-4] == "summary: 1 card(s) (33: 1); a waybill in the XML: 0; only on the picture: 1; nowhere: 0"
    assert lines[-1].startswith("files written near a card: decoded 1, ")      # (the second run's checks run there too)
    assert WAYBILL not in run.stdout and name not in run.stdout and str(tmp_path) not in run.stdout


def test_the_second_run_proves_a_near_file_by_the_md5_its_card_gives(pc, tmp_path):
    """2026-11-27, the PC's first run: no file named by the card (its packed_info_data names none, no file is named by
    its thumbnail md5), one ``Img/<name>_t.dat`` of the chat written 2 s after it.  The second run decodes such a file and
    says whether its md5 is the XML's ``cdnthumbmd5`` (and its size, pixels, the waybill on it): shapes and yes / no."""
    from test_chat_peek_records import put

    t = pc.now
    picture = jpeg((30, 40, 50), (720, 576))
    xml = card_xml().replace("</appattach>",
                             f"<cdnthumbmd5>{hashlib.md5(picture).hexdigest()}</cdnthumbmd5></appattach>")
    pc.db.say(pc.her, pc.her, xml, t - 600, local_type=49)
    other = hashlib.md5(b"some file of the chat").hexdigest()
    put(tmp_path, pc.her, "{m}/Img", f"{other}_t.dat", xor(picture), t - 598)
    probe = probe_module()
    said = []
    assert probe.run(pc.backend(), reader=P.PictureText(Ocr(["待上门", f"运单号 {WAYBILL}"])), say=said.append,
                     now=t) == 0
    out = "\n".join(said)
    assert "  files named by them: none" in said and "  picture: no file proven to be it" in said
    assert "  XML thumbnail: md5 there, length 21234, pixels 720x576" in said
    near = [line for line in said if line.startswith("  near file m0/Img _t.dat ")]
    assert len(near) == 1 and "(+2 s)" in near[0] and "md5 = XML md5: yes" in near[0]
    assert "pixels = XML's: yes" in near[0] and near[0].endswith("waybill: SF…0123")
    assert said[-1].startswith("files written near a card: decoded 1, md5 = the XML's 1, ")
    assert said[-1].endswith("a waybill read on it 1")
    for secret in [WAYBILL, other, pc.her, str(tmp_path), hashlib.md5(picture).hexdigest()]:
        assert secret not in out, secret

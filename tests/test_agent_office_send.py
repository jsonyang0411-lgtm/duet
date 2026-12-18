"""Review N4: what is INSIDE a file the operator approves to send must be on the card.

``xlsx_fill`` / ``pptx_fill`` leave ``outbox/<file>.changes.json`` beside the copy (the source's name, the copy's sha256, every write in
full, every picture put in with its sha256, the warnings).  The send door (``SendKind.preview``) lists it on the card (「这份文件是从
「…」填出来的，改了 N 处：」, the first 30 writes, the pictures added to the card's images); an office-type attachment WITHOUT a
record that matches its bytes says 「注意：这份文件不是填表工具做出来的……」.  Pictures put into a file are made anew from their pixels
(no EXIF, no text chunks) and never come from the folders that are not for others.  An attachment comes only from ``outbox/`` or the
shop's own ``assets/`` (read only); ``asset_list`` finds those.  Against the fake relay of agent_wechat_support.py, invented data.
"""

import io
import json
import os
import shutil
import zipfile
from pathlib import Path

import pytest

pytest.importorskip("openpyxl")
pytest.importorskip("pptx")
pytest.importorskip("PIL")

from PIL import Image  # noqa: E402

from src.agent import changes  # noqa: E402
from src.agent.sendkind import OTHERS_FILE, file_entry, sheets_of  # noqa: E402
from src.agent.tools import local_tools, office_tools  # noqa: E402

from agent_office_support import make_deck, make_form, package_parts, png_file  # noqa: E402
from agent_wechat_support import HER  # noqa: E402
from test_agent_wechat_send import World, w  # noqa: E402,F401 (fixture)


@pytest.fixture
def v(w):
    """The world of the send tests, plus the office and local tools, a form and a deck received, and a shop folder with assets/.
    Verbose cards: these tests read the record's every line (compact cards: tests/test_agent_p12_cards.py)."""
    w.settings.card_style = "verbose"
    office_tools.register(w.registry, w.settings)
    local_tools.register(w.registry, w.settings)
    (w.work / "文件" / "chat").mkdir(parents=True, exist_ok=True)
    make_form(w.work / "文件" / "上播表.xlsx")
    make_deck(w.work / "文件" / "手卡.pptx")
    png_file(w.work / "图片" / "红.png", 60, 60)
    business = w.work.parent / "biz"
    (business / "assets" / "货盘").mkdir(parents=True)
    (business / "assets" / "products").mkdir()
    (business / "assets" / "货盘" / "货盘.png").write_bytes(png_file(business / "assets" / "货盘" / "货盘.png", 80, 80).read_bytes())
    (business / "assets" / "店铺卡.pdf").write_bytes(b"%PDF-1.4 shop card " * 20)
    (business / "assets" / "说明.txt").write_text("not an attachment type", encoding="utf-8")
    w.settings.config["prm_workspace"] = str(business)
    w.business = business
    w.call = lambda name, **args: w.registry.call(w.ctx(new_turn=False), name, args)
    return w


def fill(v, out="给机构", cells=None, pictures=None, name="xlsx_fill"):
    return v.call("xlsx_fill", path="文件/上播表.xlsx", sheet="上播表", out_name=out,
                  cells=cells if cells is not None else [{"cell": "A6", "value": "ACE7CN"}], **({"pictures": pictures} if pictures else {}))


def card(v):
    return v.proposals.card("s1", v.turn)


# ── the record beside a copy, and the card ───────────────────────────────────────────────────────────────────────

def test_a_filled_excel_is_listed_on_the_card_with_its_writes_in_full_and_its_pictures_added(v):
    long_text = "很长的一句话" * 40
    done = fill(v, cells=[{"cell": "A6", "value": "ACE7CN"}, {"cell": "D6", "value": "0.25", "number": True}, {"cell": "C6", "value": long_text},
                          {"cell": "A4", "value": "改掉", "overwrite": True}, {"cell": "E6", "value": "也许"}],
                pictures=[{"cell": "H8", "path": "图片/红.png"}])
    assert not done.error, done.text
    record = json.loads((v.work / "outbox" / "给机构.xlsx.changes.json").read_text(encoding="utf-8"))
    assert oct((v.work / "outbox" / "给机构.xlsx.changes.json").stat().st_mode & 0o777) == "0o600"
    assert record["file"] == "给机构.xlsx" and record["source"] == "上播表.xlsx" and len(record["sha256"]) == 64
    assert record["writes"][0] == "A6: (空) → 「ACE7CN」" and record["writes"][1] == "D6: (空) → 0.25"
    assert record["writes"][2] == f"C6: (空) → 「{long_text}」"                               # (in full, not cut at 60)
    assert record["writes"][3].startswith("A4: 「ACE7CN」 → 「改掉」（覆盖了原来的内容）")
    assert record["pictures"] == [{"path": "图片/红.png", "sha256": changes.sha256_of(v.work / "图片" / "红.png")}]
    assert any("有公式" in x for x in record["warnings"])
    res = v.propose(HER, "好的老师，表填好了", ["outbox/给机构.xlsx"])
    assert not res.error, res.text
    text = card(v)
    assert "附件：给机构.xlsx" in text
    assert "这份文件是从「上播表.xlsx」填出来的，改了 4 处：" in text
    assert "A6: (空) → 「ACE7CN」" in text and "D6: (空) → 0.25" in text and f"C6: (空) → 「{long_text}」" in text
    assert "放进去的图 1 张（卡上附了）：图片/红.png" in text and "副本里没有或者变了样：有公式" in text
    assert "图：outbox/给机构.xlsx" in text and "图：图片/红.png" in text                         # (the picture inside is on the card's images)
    assert v.item()["images"] == ["outbox/给机构.xlsx", "图片/红.png"]
    assert "不是填表工具做出来的" not in text and "我没法列给你" not in text


def test_a_filled_deck_is_listed_too_with_its_texts_in_full_and_its_picture(v):
    v.settings.critic_max_retries = 0           # (P13: 300 characters overflow the box: the critic's verdict goes along flagged at once)
    long_text = "卖点" * 150
    got = v.call("pptx_fill", path="文件/手卡.pptx", out_name="手卡成品", fills=[
        {"shape": "s2#2", "text": long_text}, {"shape": "s2#5", "cell": "r2c3", "text": "黑色"}, {"shape": "s2#6", "picture": "图片/红.png"}])
    assert not got.error, got.text
    assert not v.propose(HER, "手卡好了", ["outbox/手卡成品.pptx"]).error
    text = card(v)
    assert "这份文件是从「手卡.pptx」填出来的，改了 3 处：" in text and long_text in text and "r2c3: (空) → 「黑色」" in text
    assert "图片换成 红.png" in text and "图：图片/红.png" in text
    assert "⚠ 视觉自检" in text and "s2#2 字装不下" in text and v.item()["payload"]["auto_ok"] is False


def test_only_the_first_30_writes_are_listed_in_full_and_the_rest_counted_and_the_file_to_be_opened(v):
    cells = [{"cell": f"B{n}", "value": f"值{n}"} for n in range(12, 52)]
    assert not fill(v, "多", cells).error
    v.propose(HER, "好", ["outbox/多.xlsx"])
    text = card(v)
    assert "改了 40 处：" in text and "B12: (空) → 「值12」" in text and "B41: (空) → 「值41」" in text and "B42:" not in text
    assert "……还有 10 处" in text and "发之前请打开文件看一眼" in text


def test_an_office_file_without_a_record_a_changed_copy_and_a_copied_record_all_say_nobody_can_list_it(v):
    shutil.copy(str(v.work / "文件" / "上播表.xlsx"), str(v.work / "outbox" / "别处来的.xlsx"))
    assert not fill(v, "做的").error
    v.propose(HER, "好", ["outbox/别处来的.xlsx"])
    assert "注意：这份文件不是填表工具做出来的（或者做出来以后被改过），里面的内容我没法列给你：发之前请打开看一眼" in card(v)
    parts = package_parts(v.work / "outbox" / "做的.xlsx")
    parts["xl/worksheets/sheet1.xml"] = parts["xl/worksheets/sheet1.xml"] + b" "                  # (changed after the fill)
    with zipfile.ZipFile(v.work / "outbox" / "做的.xlsx", "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in parts.items():
            z.writestr(name, data)
    assert changes.check(v.work / "outbox" / "做的.xlsx")[0] == "changed"
    v.propose(HER, "改过的", ["outbox/做的.xlsx"], new_turn=True)
    assert "这份文件是从" not in card(v) and "我没法列给你" in card(v)
    assert not fill(v, "原样").error                                                            # (its record copied onto another file: the name is part of it)
    shutil.copy(str(v.work / "outbox" / "原样.xlsx"), str(v.work / "outbox" / "抄的.xlsx"))
    shutil.copy(str(v.work / "outbox" / "原样.xlsx.changes.json"), str(v.work / "outbox" / "抄的.xlsx.changes.json"))
    assert changes.check(v.work / "outbox" / "抄的.xlsx")[0] == "changed"
    v.propose(HER, "抄的", ["outbox/抄的.xlsx"], new_turn=True)
    assert "我没法列给你" in card(v)


def test_two_office_files_are_each_listed_under_their_own_name(v):
    assert not fill(v, "甲").error
    shutil.copy(str(v.work / "文件" / "上播表.xlsx"), str(v.work / "outbox" / "乙.xlsx"))
    v.propose(HER, "两份", ["outbox/甲.xlsx", "outbox/乙.xlsx"])
    text = card(v)
    assert "关于 甲.xlsx：" in text and "关于 乙.xlsx：" in text and text.index("这份文件是从") < text.index("我没法列给你")


def test_official_assets_office_file_has_no_provenance_warning(v):
    official = v.business / "assets" / "货盘" / "官方货盘.xlsx"
    make_form(official)
    result = v.call("propose_wechat_send", chat=HER, text="老师，货盘整表发您～", files=["assets/货盘/官方货盘.xlsx"])
    assert not result.error, result.text
    assert "不是填表工具做出来的" not in card(v)


def test_a_picture_inside_the_file_that_is_not_the_one_put_in_refuses_the_proposal(v):
    assert not fill(v, "带图", [{"cell": "A6", "value": "x"}], pictures=[{"cell": "H8", "path": "图片/红.png"}]).error
    png_file(v.work / "图片" / "红.png", 60, 60, (0, 255, 0))                                      # (swapped after the fill)
    res = v.propose(HER, "好", ["outbox/带图.xlsx"])
    assert res.error and "已经不是填表的时候那一张了" in res.text


def test_a_picture_file_and_other_non_office_attachments_get_no_such_line(v):
    path = v.picture("outbox/说明.png")
    v.propose(HER, "图", [path])
    assert "我没法列给你" not in card(v) and "这份文件是从" not in card(v)


def test_the_approved_copy_goes_up_as_the_bytes_the_card_listed(v):
    assert not fill(v, "发出去的").error
    v.propose(HER, "好的老师，表填好了", ["outbox/发出去的.xlsx"])
    sent = v.approve()
    assert "已发出去" in sent.text
    [(name, data)] = [x for x in v.relay.uploads.values()]
    assert name == "发出去的.xlsx" and data == (v.work / "outbox" / "发出去的.xlsx").read_bytes()


def test_a_record_cannot_be_written_by_hand(v):
    assert not fill(v, "表").error
    for target in ("outbox/表.xlsx.changes.json", "表.xlsx.changes.json", "outbox/x.changes.json"):
        got = v.call("write_text_file", path=target, content="{}")
        assert got.error and "填表工具自己留的记录" in got.text, target
    assert json.loads((v.work / "outbox" / "表.xlsx.changes.json").read_text(encoding="utf-8"))["file"] == "表.xlsx"


# ── the pictures put into a file ─────────────────────────────────────────────────────────────────────────────────

def secret_jpeg(path):
    im = Image.new("RGB", (400, 300), (10, 120, 200))
    exif = Image.Exif()
    exif[0x010F] = "SecretCam Inc"
    exif[0x0110] = "Owner-Phone-Model"
    exif[0x0131] = "C:\\Users\\boss\\Pictures"
    gps = exif.get_ifd(0x8825)
    gps[1], gps[2], gps[3], gps[4] = "N", (23.0, 7.0, 40.0), "E", (113.0, 15.0, 30.0)
    im.save(str(path), "JPEG", exif=exif)
    return path


def secret_png(path):
    from PIL import PngImagePlugin
    info = PngImagePlugin.PngInfo()
    info.add_text("Comment", "TEXT-CHUNK-SECRET-老板的备注")
    Image.new("RGB", (60, 40), (200, 10, 10)).save(str(path), "PNG", pnginfo=info)
    return path


def test_a_picture_put_into_an_excel_is_made_anew_from_its_pixels_no_exif_no_text_chunks(v):
    secret_jpeg(v.work / "图片" / "产品.jpg")
    secret_png(v.work / "图片" / "标.png")
    assert b"SecretCam" in (v.work / "图片" / "产品.jpg").read_bytes() and b"TEXT-CHUNK-SECRET" in (v.work / "图片" / "标.png").read_bytes()
    got = fill(v, "带图", [{"cell": "A6", "value": "x"}], pictures=[{"cell": "H8", "path": "图片/产品.jpg"}, {"cell": "I8", "path": "图片/标.png"}])
    assert not got.error, got.text
    z = zipfile.ZipFile(v.work / "outbox" / "带图.xlsx")
    media = [n for n in z.namelist() if n.startswith("xl/media/")]
    assert len(media) == 3                                                                     # (the form's own picture, and ours)
    for name in media:
        data = z.read(name)
        for secret in (b"Exif", b"SecretCam", b"Owner-Phone-Model", b"C:\\Users", b"TEXT-CHUNK-SECRET", b"iCCP", b"tEXt"):
            assert secret not in data, (name, secret)
    shapes = sorted((Image.open(io.BytesIO(z.read(n))).format, Image.open(io.BytesIO(z.read(n))).size) for n in media)
    assert shapes == [("JPEG", (400, 300)), ("PNG", (40, 30)), ("PNG", (60, 40))]


def test_a_picture_put_into_a_deck_is_made_anew_too(v):
    secret_jpeg(v.work / "图片" / "产品.jpg")
    got = v.call("pptx_fill", path="文件/手卡.pptx", out_name="新手卡", fills=[{"shape": "s2#6", "picture": "图片/产品.jpg"}])
    assert not got.error, got.text
    z = zipfile.ZipFile(v.work / "outbox" / "新手卡.pptx")
    for name in z.namelist():
        if name.startswith("ppt/media/"):
            data = z.read(name)
            assert b"SecretCam" not in data and b"Exif" not in data and b"Owner-Phone-Model" not in data


def test_a_picture_from_the_folders_that_are_not_for_others_is_refused_for_both_fills(v):
    png_file(v.work / "对图单" / "对图-她的图.png")
    png_file(v.work / "寄样单" / "收件人截图.png")
    (v.work / "outbox" / "填表").mkdir(exist_ok=True)
    png_file(v.work / "outbox" / "填表" / "里.png")
    for rel in ("对图单/对图-她的图.png", "寄样单/收件人截图.png", "outbox/填表/里.png"):
        x = fill(v, "x", [{"cell": "A6", "value": "x"}], pictures=[{"cell": "H8", "path": rel}])
        p = v.call("pptx_fill", path="文件/手卡.pptx", out_name="x", fills=[{"shape": "s2#6", "picture": rel}])
        for got in (x, p):
            assert got.error and "不能放进要发出去的文件里" in got.text, (rel, got.text)
    assert not [p for p in (v.work / "outbox").iterdir() if p.suffix in (".xlsx", ".pptx")]


def test_a_picture_that_is_no_picture_is_refused_and_so_is_one_that_cannot_be_decoded(v):
    (v.work / "图片" / "坏.png").write_bytes(b"\x89PNG not really")
    got = fill(v, "x", [{"cell": "A6", "value": "x"}], pictures=[{"cell": "H8", "path": "图片/坏.png"}])
    assert got.error and "不是能用的图片" in got.text
    pptx = v.call("pptx_fill", path="文件/手卡.pptx", out_name="x", fills=[{"shape": "s2#6", "picture": "图片/坏.png"}])
    assert pptx.error and "不是能用的图片" in pptx.text


def test_without_pillow_the_picture_is_refused_with_the_install_sentence(v, monkeypatch):
    from src.agent import office_run
    import sys
    real = office_run.argv()
    monkeypatch.setattr(office_run, "argv", lambda: real[:5] + ["import sys; sys.modules['PIL'] = None; " + real[5]] + real[6:])
    got = fill(v, "x", [{"cell": "A6", "value": "x"}], pictures=[{"cell": "H8", "path": "图片/红.png"}])
    assert got.error and "pillow" in got.text and "python -m pip install" in got.text and "别的工具不受影响" in got.text
    assert not [p for p in (v.work / "outbox").iterdir() if p.suffix == ".xlsx"] and sys


# ── where an attachment may come from ────────────────────────────────────────────────────────────────────────────

def test_a_file_from_a_chat_and_a_chat_picture_are_never_forwarded_as_they_are(v):
    (v.work / "文件" / "对方的.xlsx").write_bytes((v.work / "文件" / "上播表.xlsx").read_bytes())
    for rel in ("文件/对方的.xlsx", "文件/上播表.xlsx", "图片/红.png"):
        got = v.propose(HER, "转发", [rel])
        assert got.error and OTHERS_FILE in got.text, (rel, got.text)
    with pytest.raises(Exception) as e:
        file_entry(v.work, "文件/对方的.xlsx", sheets_of(v.settings))
    assert OTHERS_FILE in str(e.value)


def test_everything_else_in_the_work_folder_and_a_link_out_of_outbox_are_refused_too(v):
    (v.work / "x.png").write_bytes(b"\x89PNG" + b"0" * 40)
    (v.work / "寄样单" / "单.json").write_text("{}", encoding="utf-8")
    for rel in ("x.png", "寄样单/单.json", "对图单/a.png"):
        png_file(v.work / "对图单" / "a.png")
        got = v.propose(HER, "x", [rel])
        assert got.error, rel
    try:
        os.symlink(v.work / "文件" / "上播表.xlsx", v.work / "outbox" / "链.xlsx")
    except (OSError, NotImplementedError):
        pytest.skip("no symbolic links here")
    got = v.propose(HER, "链", ["outbox/链.xlsx"])
    assert got.error and OTHERS_FILE in got.text                                              # (the link is followed: it IS a received file)


def test_the_shops_own_assets_can_be_attached_read_only_and_listed_on_the_card_and_uploaded(v):
    found = v.call("asset_list", query="货盘")
    assert not found.error and not found.untrusted and "assets/货盘/货盘.png" in found.text and "店铺卡" not in found.text
    res = v.propose(HER, "这是货盘", ["assets/货盘/货盘.png", "assets/店铺卡.pdf"])
    assert not res.error, res.text
    text = card(v)
    assert "附件：货盘.png、店铺卡.pdf" in text and "图：assets/货盘/货盘.png" in text and "图：assets/店铺卡.pdf" in text
    assert "不是填表工具做出来的" in text                                                         # (a shop PDF: nobody listed what is in it)
    assert v.item()["payload"]["files"][0]["path"] == "assets/货盘/货盘.png"
    sent = v.approve()
    assert "已发出去" in sent.text and sorted(n for n, _ in v.relay.uploads.values()) == ["店铺卡.pdf", "货盘.png"]
    assert (v.business / "assets" / "货盘" / "货盘.png").read_bytes() in [d for _, d in v.relay.uploads.values()]


def test_assets_that_are_not_attachments_a_link_out_a_dot_dot_and_a_shop_without_assets_are_refused(v):
    outside = v.work.parent / "外面.png"
    png_file(outside)
    (v.business / "assets" / "外面的.png").symlink_to(outside) if hasattr(os, "symlink") else None
    for rel, words in (("assets/说明.txt", "这种文件不能发"), ("assets/../外面.png", "不在能发的地方"), ("assets/外面的.png", "不能发"),
                       ("assets/货盘", "不能发"), ("assets/没有.png", "不存在")):
        got = v.propose(HER, "x", [rel])
        assert got.error, rel
    (v.business / "assets" / "对图单").mkdir()
    png_file(v.business / "assets" / "对图单" / "a.png")
    assert v.propose(HER, "x", ["assets/对图单/a.png"]).error                                    # (the folders for the operator only, at any depth)
    v.settings.config["prm_workspace"] = ""
    got = v.propose(HER, "x", ["assets/货盘/货盘.png"])
    assert got.error and "没有设店里的素材文件夹" in got.text
    assert v.call("asset_list").error


def test_the_assets_tool_lists_the_shops_files_newest_first_with_a_query_a_cap_and_no_links_out(v):
    assets = v.business / "assets"
    for n in range(230):
        (assets / "products" / f"商品{n:03d}.jpg").write_bytes(b"x" * 10)
    many = v.call("asset_list")
    lines = many.text.splitlines()
    assert not many.error and len([x for x in lines if x.startswith("assets/")]) == 200 and "一共 233 个，只列了前 200 个" in many.text
    only = v.call("asset_list", query="商品229")
    assert [x for x in only.text.splitlines() if x.startswith("assets/")] == ["assets/products/商品229.jpg  1 KB"]
    assert "（不能当附件）" in v.call("asset_list", query="说明").text
    assert "没有路径里有「不存在的」的文件" in v.call("asset_list", query="不存在的").text.replace("assets/ 里", "")
    outside = v.work.parent / "外.png"
    outside.write_bytes(b"x")
    try:
        os.symlink(outside, assets / "链.png")
    except (OSError, NotImplementedError):
        return
    assert "链.png" not in v.call("asset_list", query="链").text
    assert v.call("asset_list", query="x" * 61).error and v.call("asset_list", color="red").error


def test_the_operators_door_skips_shop_assets_on_cards_while_keeping_outbox_pictures(v):
    from types import SimpleNamespace
    from src.agent.watch import Watcher
    res = v.propose(HER, "货盘", ["assets/货盘/货盘.png"])
    assert not res.error
    me = Watcher.__new__(Watcher)
    me.settings = v.settings
    assert me._card_files(SimpleNamespace(shown=[]), card(v), 0) == []

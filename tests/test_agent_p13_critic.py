"""P13: the visual critic (``src/agent/critic.py``) without any office library: its settings, the issues it makes of the
child's faults, the 口径 checks of the 填表 card, the hand cards, the verdict records, the answer lines, and the gate in front
of ``propose_wechat_send`` / ``notify_operator`` (refused with the fixes at most ``agent.critic_max_retries`` times per lineage
and turn, then flagged with the diagnosis pictures and never automatic).  The renderer itself (openpyxl, Pillow, python-pptx)
is tests/test_agent_p13_office_review.py.  All names and numbers are invented."""

import json
import struct
import types
import zlib
from pathlib import Path

import pytest

from src.agent import critic, office_run
from src.agent import settings as S
from src.agent.base import Ctx, Registry, ToolError
from src.agent.office import OfficeError, OfficeMissing
from src.agent.tools import wechat_tools

from agent_wechat_support import HER
from test_agent_wechat_send import World, w  # noqa: F401 (fixture)

CONF = dict(S.CRITIC_DEFAULTS)


def png(path: Path, width: int, height: int) -> Path:
    """A real (tiny-file) PNG of the given size: one grey row repeated."""
    raw = b"".join(b"\x00" + b"\x80" * width for _ in range(height))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))
    return path


def env(tmp_path, **critic_section):
    home, work = tmp_path / "home", tmp_path / "work"
    home.mkdir(exist_ok=True)
    (work / "outbox").mkdir(parents=True, exist_ok=True)
    settings = types.SimpleNamespace(agent_home=home, workspace=work, critic={**CONF, **critic_section}, critic_max_retries=2)
    return Ctx(settings=settings, session="s1", workspace=work, turn=1)


def issue(code="cramped", fixable=True, where="C7"):
    return {"code": code, "where": where, "say": f"{code} 的话", "fix": "照这样改", "fixable": fixable}


def kept(ctx, rel="outbox/给机构.xlsx", issues=(), images=(), lineage="xlsx:给机构", data=b"PK fake xlsx"):
    """A file in the work folder and a verdict kept for its bytes, as a review would leave them."""
    path = Path(ctx.workspace) / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    sha = critic._sha(path)
    verdict = critic._verdict("xlsx", rel, lineage, "文件/上播表.xlsx", list(issues), list(images), "pillow")
    assert critic.save(ctx.settings, verdict, [sha])
    return {"path": rel, "sha256": sha}


# ── settings ──

def test_the_new_settings_are_typed_fields_with_safe_defaults():
    fields = S.Settings.__dataclass_fields__
    assert {"critic_max_retries", "critic", "router"} <= set(fields)
    assert S.DEFAULTS["critic_max_retries"] == 2
    assert S.critic_of(None) == S.CRITIC_DEFAULTS and S.CRITIC_DEFAULTS["enabled"] is True
    assert S.CRITIC_DEFAULTS["commission_pct"] == 25.0 and S.CRITIC_DEFAULTS["live_discount"] == 0.9
    assert S.CRITIC_DEFAULTS["min_stock"] == 15 and S.CRITIC_DEFAULTS["min_picture_px"] == 40
    assert S.critic_retries(types.SimpleNamespace(critic_max_retries=9)) == 2          # (out of range: the default)
    assert S.critic_retries(types.SimpleNamespace(critic_max_retries=0)) == 0
    assert S.critic_retries(types.SimpleNamespace(critic_max_retries=True)) == 2


@pytest.mark.parametrize("section, words", [
    ({"enabled": "yes"}, "enabled"), ({"native": 1}, "native"), ({"min_picture_px": 2}, "min_picture_px"),
    ({"live_discount": 0.3}, "live_discount"), ({"live_discount": "0.9"}, "live_discount"), ({"commission_pct": 120}, "commission_pct"),
    ({"min_stock": -1}, "min_stock"), ({"render_sec": 5}, "render_sec"), ({"colour": "red"}, "不认识"), ("on", "对象")])
def test_a_critic_section_written_wrong_says_what_to_change(section, words):
    with pytest.raises(S.SettingsError) as e:
        S.check_critic(section)
    assert words in str(e.value)


def test_a_wrong_critic_section_on_an_object_counts_as_not_written():
    assert S.critic_of(types.SimpleNamespace(critic={"min_stock": -5})) == S.CRITIC_DEFAULTS
    assert S.critic_of(types.SimpleNamespace(critic={"min_stock": 20}))["min_stock"] == 20


def test_load_reads_and_checks_the_critic_and_the_router(tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path / "home"))
    config = tmp_path / "config.json"
    base = {"provider": {"kind": "openai", "base_url": "https://api.example.invalid/v1", "model": "demo", "api_key_env": "X"}}
    config.write_text(json.dumps({**base, "agent": {"critic_max_retries": 1, "critic": {"min_stock": 20},
                                                     "router": {"fast_max_steps": 3, "fast_words": ["发货盘"]}}}), encoding="utf-8")
    try:
        loaded = S.load(config)
    except S.SettingsError as e:                         # (a provider this checkout cannot use here is not this test's business)
        pytest.skip(str(e))
    assert loaded.critic_max_retries == 1 and loaded.critic["min_stock"] == 20 and loaded.critic["commission_pct"] == 25.0
    assert loaded.router["fast_max_steps"] == 3 and loaded.router["fast_words"] == ["发货盘"] and loaded.router["enabled"] is True
    config.write_text(json.dumps({**base, "agent": {"critic_max_retries": 9}}), encoding="utf-8")
    with pytest.raises(S.SettingsError):
        S.load(config)
    config.write_text(json.dumps({**base, "agent": {"router": {"fast_thinking": "max"}}}), encoding="utf-8")
    with pytest.raises(S.SettingsError):
        S.load(config)


# ── layout faults as issues ──

def test_each_layout_fault_of_ours_becomes_an_issue_with_a_fix_and_the_templates_own_are_left_alone():
    cramped = critic.layout_issue({"code": "cramped", "where": "G7", "row": 7, "need_pt": 64.0, "have_pt": 18.0, "ours": True})
    assert cramped["fixable"] and "挤行" in cramped["say"] and '"row_height": {"7": 66}' in cramped["fix"]
    cut = critic.layout_issue({"code": "cut", "where": "B7", "col": "B", "need_chars": 30, "have_chars": 8.4, "ours": True})
    assert "截断" in cut["say"] and '"col_width": {"B": 32}' in cut["fix"]
    huge = critic.layout_issue({"code": "cramped", "where": "G9", "row": 9, "need_pt": 900.0, "have_pt": 18.0, "ours": True})
    assert '"9": 409' in huge["fix"]                                                  # (Excel's highest row)
    tiny = critic.layout_issue({"code": "tiny_picture", "where": "H7", "w": 12, "h": 12, "col": "H", "row": 7, "ours": True},
                               "文件/上播表.xlsx")
    assert "12×12" in tiny["say"] and "文件/上播表.xlsx" in tiny["fix"] and '"H": 14' in tiny["fix"]
    pending = critic.layout_issue({"code": "pending", "where": "E7", "text": "待定", "ours": True})
    assert pending["fixable"] is False and "待定" in pending["say"]
    blank = critic.layout_issue({"code": "blank_slide", "where": "第 4 页", "page": 4, "labels": True, "ours": True})
    assert "delete_slides 写 [4]" in blank["fix"] and "只有标签" in blank["say"]
    left = critic.layout_issue({"code": "template_left", "where": "第 2 页", "page": 2, "ours": True})
    assert left["fixable"] and "模板页" in left["say"] and "delete_slides 写 [2]" in left["fix"]
    sample = critic.layout_issue({"code": "placeholder", "where": "s3#2", "text": "XXX", "ours": True})
    assert "clear: true" in sample["fix"] and "overwrite" not in sample["fix"]
    over = critic.layout_issue({"code": "overflow", "where": "s3#2", "need_pt": 200.0, "have_pt": 50.0, "font_pt": 18.0, "ours": True})
    assert "font_size: 8" in over["fix"] or "font_size: 9" in over["fix"]
    assert critic.layout_issue({"code": "cramped", "where": "A1", "need_pt": 60, "have_pt": 15, "ours": False}) is None
    assert critic.layout_issue({"code": "unknown", "where": "A1", "ours": True}) is None
    assert critic.layout_issue({"code": "cramped", "where": "A1", "ours": True}) is None     # (numbers missing: nothing made up)


# ── 口径 ──

def table(columns, rows):
    return {"header_row": 1, "columns": columns, "rows": rows}


def test_the_standard_commission_price_discount_and_stock_pass():
    columns = {"A": "款号", "C": "日常价", "D": "直播价", "E": "佣金比例", "F": "直播折扣", "G": "现货", "H": "现货总数"}
    rows = {"2": {"A": "A1", "C": "315", "D": "283", "E": "25%", "F": "0.8984", "G": "16", "H": "40"},
            "3": {"A": "A2", "C": "¥399", "D": "359元", "E": "0.25", "F": "89.97%", "G": "21", "H": "37"}}
    assert critic.table_issues(table(columns, rows), CONF) == []


def test_a_wrong_commission_price_discount_or_stock_is_named_by_its_cell():
    columns = {"C": "日常价", "D": "直播到手价", "E": "佣金", "F": "折扣", "G": "现货", "H": "库存"}
    rows = {"2": {"C": "199", "D": "150", "E": "30%", "F": "0.9", "G": "10", "H": "充足"},
            "3": {"C": "99", "D": "95", "E": "0.2", "G": "18"},
            "4": {"C": "100", "D": "120", "G": "18"}}
    got = {(i["code"], i["where"]): i for i in critic.table_issues(table(columns, rows), CONF)}
    assert got[("commission", "E2")]["fixable"] and "30%" in got[("commission", "E2")]["say"] and "给不到" in got[("commission", "E2")]["say"]
    assert ("commission", "E3") in got and "20%" in got[("commission", "E3")]["say"]
    low = got[("price_low", "D2")]
    assert low["fixable"] is False and "179" in low["say"]                         # (9 折以下: the operator's to approve)
    assert got[("price", "D3")]["fixable"] and "89" in got[("price", "D3")]["fix"]   # (between 9 折 and 日常价: floor it)
    assert "还高" in got[("price", "D4")]["say"]
    assert ("discount", "F2") in got and "0.7538" in got[("discount", "F2")]["say"]
    assert ("stock", "G2") in got and "少于 15" in got[("stock", "G2")]["say"]
    assert ("stock", "G3、G4") in got and "一样" in got[("stock", "G3、G4")]["say"]
    assert not any(where.startswith("H") for _, where in got)                     # (「充足」 is no number)


def test_round_tens_count_only_for_a_skus_stock_and_the_stock_check_can_be_off():
    columns = {"G": "现货", "H": "现货总数"}
    rows = {"2": {"G": "20", "H": "50"}, "3": {"G": "17", "H": "60"}}
    got = critic.table_issues(table(columns, rows), CONF)
    assert [(i["where"], i["code"]) for i in got] == [("G2", "stock")] and "整十" in got[0]["say"]
    assert critic.table_issues(table(columns, rows), {**CONF, "min_stock": 0}) == []


def test_a_header_that_names_two_prices_or_an_amount_is_not_read():
    assert critic._role("日常价/直播价") == "" and critic._role("佣金金额") == "" and critic._role("现货货值") == ""
    assert critic._role("直播售价") == "live" and critic._role("日常售价") == "daily" and critic._role("直播折扣") == "discount"
    assert critic.table_issues({"columns": "x"}, CONF) == [] and critic.table_issues(None, CONF) == []


def test_the_words_of_a_deck_are_checked_too():
    words = {"3": "日常价：199 元⏎直播价：150 元⏎佣金：30%", "4": "日常价：399⏎直播价：359⏎佣金 25%"}
    got = critic.words_issues(words, CONF)
    assert {(i["code"], i["where"]) for i in got} == {("commission", "第 3 页"), ("price_low", "第 3 页")}


# ── hand cards ──

def test_a_hand_cards_cut_words_are_rework_and_its_red_pending_is_the_operators(tmp_path):
    good, small = png(tmp_path / "1.png", 300, 400), png(tmp_path / "2.png", 60, 80)
    broken = tmp_path / "3.png"
    broken.write_bytes(b"not a png")
    made = {"ok": True, "cuts": ["第 1 款品牌句截成「法式复古羊毛贝雷帽秋冬…」"], "items": [{"todo": []}, {"todo": ["佣金", "快递"]}],
            "house_todo": ["快递"]}
    got = critic.handcard_issues(made, [good, small, broken])
    codes = [(i["code"], i["fixable"]) for i in got]
    assert codes == [("cut_words", True), ("pending", False), ("pending", False), ("bad_picture", True), ("bad_picture", True)]
    assert "第 2 款" == got[1]["where"] and "佣金、快递" in got[1]["say"]
    assert critic.png_size(good) == (300, 400) and critic.png_size(broken) is None
    assert critic.handcard_issues({"ok": True, "cuts": [], "items": [{"todo": []}]}, [good]) == []


def test_a_batch_of_cards_is_kept_for_every_picture(tmp_path):
    ctx = env(tmp_path)
    folder = Path(ctx.workspace) / "outbox" / "手卡-20261216-1"
    cards = [png(folder / "1-贝雷帽.png", 300, 400), png(folder / "2-渔夫帽.png", 320, 400)]
    verdict = critic.review_handcards(ctx, folder, cards, {"ok": True, "cuts": ["截短了"], "items": []}, "小美测试")
    assert verdict["kind"] == "handcard" and verdict["file"] == "outbox/手卡-20261216-1" and verdict["renderer"] == "png"
    for card in cards:
        assert critic.verdict_of(ctx.settings, critic._sha(card))["issues"][0]["code"] == "cut_words"
    assert verdict["lineage"].startswith("handcard:") and "小美" not in verdict["lineage"]      # (no name in the record's key)


# ── the records and the reviews (the child faked) ──

def test_a_verdict_is_kept_by_the_bytes_privately_and_a_broken_or_foreign_record_is_none(tmp_path):
    ctx = env(tmp_path)
    entry = kept(ctx, issues=[issue()])
    record = Path(ctx.settings.agent_home) / "selfcheck" / "critic" / f"{entry['sha256']}.json"
    assert oct(record.stat().st_mode & 0o777) == "0o600"
    assert critic.verdict_of(ctx.settings, entry["sha256"])["issues"][0]["code"] == "cramped"
    record.write_text("{broken", encoding="utf-8")
    assert critic.verdict_of(ctx.settings, entry["sha256"]) is None
    record.write_text(json.dumps({"v": 2, "issues": []}), encoding="utf-8")
    assert critic.verdict_of(ctx.settings, entry["sha256"]) is None
    assert critic.verdict_of(ctx.settings, "../../etc/passwd") is None and critic.verdict_of(ctx.settings, None) is None


def fake_review(calls, result=None, error=None):
    def review(src, folder, sheet="", cells=(), min_picture_px=40, native=True, timeout=120.0):
        calls.append({"src": Path(src), "folder": Path(folder), "sheet": sheet, "cells": list(cells), "min": min_picture_px,
                      "native": native, "timeout": timeout})
        if error is not None:
            raise error
        Path(folder).mkdir(parents=True, exist_ok=True)
        drawn = Path(folder) / f"{Path(src).stem}-诊断.png"
        png(drawn, 200, 100)
        return {**(result or {}), "images": [str(drawn)], "renderer": "pillow"}
    return review


def test_review_xlsx_keeps_the_verdict_of_the_childs_faults_and_table(tmp_path, monkeypatch):
    ctx = env(tmp_path, native=False, min_picture_px=50)
    out = Path(ctx.workspace) / "outbox" / "给机构.xlsx"
    out.write_bytes(b"PK copy one")
    source = Path(ctx.workspace) / "文件" / "上播表.xlsx"
    source.parent.mkdir()
    source.write_bytes(b"PK original")
    calls = []
    faults = [{"code": "cramped", "where": "G2", "row": 2, "need_pt": 64.0, "have_pt": 18.0, "ours": True},
              {"code": "cut", "where": "B9", "col": "B", "need_chars": 20, "have_chars": 8.4, "ours": False}]
    monkeypatch.setattr(office_run, "review_xlsx", fake_review(calls, {"faults": faults, "table": table(
        {"E": "佣金"}, {"2": {"E": "30%"}})}))
    verdict = critic.review_xlsx(ctx, out, source, "上播表", ["g2", "E2", "bad cell", {"x": 1}])
    assert calls[0]["cells"] == ["E2", "G2"] and calls[0]["sheet"] == "上播表" and calls[0]["min"] == 50 and calls[0]["native"] is False
    assert calls[0]["folder"] == Path(ctx.workspace) / "对图单" / "审阅图" / "给机构"
    assert [i["code"] for i in verdict["issues"]] == ["cramped", "commission"]
    assert verdict["images"] == ["对图单/审阅图/给机构/给机构-诊断.png"] and verdict["source"] == "文件/上播表.xlsx"
    assert verdict["lineage"] == "xlsx:给机构" and critic.verdict_of(ctx.settings, critic._sha(out))["ours"] == ["E2", "G2"]

    again = Path(ctx.workspace) / "outbox" / "给机构-2.xlsx"                          # (a rework filled from the first copy)
    again.write_bytes(b"PK copy two")
    monkeypatch.setattr(office_run, "review_xlsx", fake_review(calls, {"faults": [], "table": {}}))
    second = critic.review_xlsx(ctx, again, out, "上播表", ["G2"])
    assert calls[-1]["cells"] == ["E2", "G2"]                                        # (the first copy's places stay ours)
    assert second["lineage"] == "xlsx:给机构" and second["source"] == "文件/上播表.xlsx" and second["issues"] == []


def test_a_review_that_cannot_be_made_is_a_note_and_the_critic_off_is_nothing(tmp_path, monkeypatch):
    ctx = env(tmp_path)
    out = Path(ctx.workspace) / "outbox" / "给机构.xlsx"
    out.write_bytes(b"PK copy")
    monkeypatch.setattr(office_run, "review_xlsx", fake_review([], error=OfficeMissing("还没装 openpyxl")))
    verdict = critic.review_xlsx(ctx, out, out, "表", ["A1"])
    assert verdict["issues"] == [] and "审阅图没做出来" in verdict["note"]
    assert critic.answer_lines(ctx.settings, verdict) == [f"视觉自检：{verdict['note']}。"]
    monkeypatch.setattr(office_run, "review_xlsx", fake_review([], error=OfficeError("读这个文件用了太久，停掉了")))
    assert "太久" in critic.review_xlsx(ctx, out, out, "表", [])["note"]
    off = env(tmp_path, enabled=False)
    assert critic.review_xlsx(off, out, out, "表", ["A1"]) is None
    assert critic.review_handcards(off, out.parent, [], {}) is None


def test_review_pptx_carries_the_earlier_copys_places_through_copies_and_deletions(tmp_path, monkeypatch):
    ctx = env(tmp_path)
    first = Path(ctx.workspace) / "outbox" / "手卡.pptx"
    first.write_bytes(b"PK deck one")
    critic.save(ctx.settings, critic._verdict("pptx", "outbox/手卡.pptx", "pptx:手卡", "文件/模板.pptx", [], [], "pillow", "",
                                              ["s2#1", "s5#3"], copies=[3, 4], template=2), [critic._sha(first)])
    second = Path(ctx.workspace) / "outbox" / "手卡-2.pptx"
    second.write_bytes(b"PK deck two")
    seen = {}

    def review(src, folder, filled=(), copies=(), template=0, min_picture_px=40, native=True, timeout=120.0):
        seen.update(filled=list(filled), copies=list(copies), template=template)
        return {"images": [], "renderer": "pillow", "faults": [], "words": {}}

    monkeypatch.setattr(office_run, "review_pptx", review)
    verdict = critic.review_pptx(ctx, second, first, {"filled": [], "copies": [], "template": 0}, None, [4])
    assert seen == {"filled": ["s2#1", "s4#3"], "copies": [3], "template": 2}         # (page 4 deleted: 5 is 4 now)
    assert verdict["lineage"] == "pptx:手卡" and verdict["source"] == "文件/模板.pptx"
    assert critic._moved(3, {"slide": 2, "times": 2}, None) == 5 and critic._moved(2, {"slide": 2, "times": 2}, [1]) == 1


# ── what the model reads ──

def test_the_answer_lists_the_issues_with_their_fixes_and_the_pictures_to_look_at(tmp_path):
    ctx = env(tmp_path)
    picture = png(Path(ctx.workspace) / "对图单" / "审阅图" / "给机构" / "给机构-诊断.png", 100, 50)
    verdict = critic._verdict("xlsx", "outbox/给机构.xlsx", "xlsx:给机构", "", [issue(), issue("pending", False, "E7")],
                              ["对图单/审阅图/给机构/给机构-诊断.png"], "pillow")
    lines = critic.answer_lines(ctx.settings, verdict)
    assert lines[0].startswith("视觉自检发现 2 处要看（Pillow") and "审阅图：对图单/审阅图/给机构/给机构-诊断.png" in lines[0]
    assert lines[1] == "- C7 cramped 的话｜改法：照这样改" and lines[2].endswith("（要店主定）")
    assert "最多打回 2 次" in lines[3]
    assert critic.answer_images(ctx, verdict) == [picture]
    clean = critic._verdict("xlsx", "outbox/x.xlsx", "x", "", [], [], "native")
    assert critic.answer_lines(ctx.settings, clean)[0].startswith("视觉自检通过（LibreOffice 真渲染")
    assert critic.answer_lines(ctx.settings, None) == [] and critic.answer_images(ctx, None) == []


# ── the gate ──

def test_a_fixable_file_is_refused_twice_with_the_fixes_then_goes_flagged_with_its_pictures(tmp_path):
    ctx = env(tmp_path)
    png(Path(ctx.workspace) / "对图单" / "审阅图" / "给机构" / "给机构-诊断.png", 100, 50)
    entry = kept(ctx, issues=[issue(), issue("pending", False, "E7")], images=["对图单/审阅图/给机构/给机构-诊断.png"])
    for n in (1, 2):
        with pytest.raises(ToolError) as e:
            critic.gate(ctx, [entry])
        assert f"自动返工第 {n}/2 次" in str(e.value) and "C7 cramped 的话｜改法：照这样改" in str(e.value) and e.value.untrusted
    seen = critic.gate(ctx, [entry])
    assert seen.flagged and seen.images == ["对图单/审阅图/给机构/给机构-诊断.png"]
    assert seen.lines[0].startswith("⚠ 视觉自检：自动返工 2 次以后还有问题") and "给机构.xlsx｜C7 cramped 的话" in seen.lines[1]
    ctx.turn += 1                                                                     # (a new turn of the operator's: two rounds again)
    with pytest.raises(ToolError):
        critic.gate(ctx, [entry])


def test_only_the_operator_can_settle_it_flagged_at_once_and_a_clean_or_unknown_file_passes(tmp_path):
    ctx = env(tmp_path)
    pending = kept(ctx, "outbox/a.xlsx", issues=[issue("pending", False)], lineage="xlsx:a", data=b"a")
    seen = critic.gate(ctx, [pending], to_creator=False)
    assert seen.flagged and seen.lines[0] == "⚠ 视觉自检：有要你定的地方：" and seen.images == []
    clean = kept(ctx, "outbox/b.xlsx", lineage="xlsx:b", data=b"b")
    assert critic.gate(ctx, [clean]) == critic.Gate()
    assert critic.gate(ctx, [{"path": "outbox/c.xlsx", "sha256": "0" * 64}]) == critic.Gate()
    asset = kept(ctx, "assets/货盘.xlsx", issues=[issue()], lineage="xlsx:asset", data=b"asset")
    assert critic.gate(ctx, [asset]) == critic.Gate()                                  # (only what a tool made in outbox/)
    off = env(tmp_path, enabled=False)
    assert critic.gate(off, [kept(off, "outbox/d.xlsx", issues=[issue()], data=b"d")]) == critic.Gate()


def test_no_retries_means_flagged_at_once_and_the_rounds_count_per_lineage(tmp_path):
    ctx = env(tmp_path)
    ctx.settings.critic_max_retries = 0
    assert critic.gate(ctx, [kept(ctx, issues=[issue()])]).flagged
    ctx.settings.critic_max_retries = 1
    one = kept(ctx, "outbox/one.xlsx", issues=[issue()], lineage="xlsx:one", data=b"1")
    two = kept(ctx, "outbox/two.xlsx", issues=[issue()], lineage="xlsx:two", data=b"2")
    with pytest.raises(ToolError):
        critic.gate(ctx, [one])
    with pytest.raises(ToolError):
        critic.gate(ctx, [two])                                                       # (another lineage: its own round)
    assert critic.gate(ctx, [one, two]).flagged
    assert ctx.critic == {"1:xlsx:one": 1, "1:xlsx:two": 1}


def test_old_reviews_and_verdicts_are_cleared_and_nothing_else_is_touched(tmp_path):
    import os
    import time
    ctx = env(tmp_path)
    ctx.settings.keep_days = 7
    root = Path(ctx.workspace) / "对图单" / "审阅图"
    old = png(root / "旧的" / "旧的-诊断.png", 10, 10)
    mixed = root / "有别的"
    png(mixed / "a.png", 10, 10)
    (mixed / "说明.txt").write_text("not ours", encoding="utf-8")
    fresh = png(root / "新的" / "新的-诊断.png", 10, 10)
    entry = kept(ctx, issues=[issue()])
    record = Path(ctx.settings.agent_home) / "selfcheck" / "critic" / f"{entry['sha256']}.json"
    stale = time.time() - 30 * 86400
    for path in (old, old.parent, mixed / "a.png", mixed / "说明.txt", mixed, record):
        os.utime(str(path), (stale, stale))
    assert critic.prune(ctx) == 2
    assert not old.parent.exists() and not record.exists() and mixed.is_dir() and fresh.is_file()
    (tmp_path / "nothing").mkdir()
    assert critic.prune(env(tmp_path / "nothing")) == 0


def test_files_of_reads_the_work_folders_files_only(tmp_path):
    ctx = env(tmp_path)
    entry = kept(ctx)
    outside = tmp_path / "elsewhere.png"
    outside.write_bytes(b"x")
    got = critic.files_of(ctx, [str(Path(ctx.workspace) / entry["path"]), entry["path"], str(outside), "outbox/没有.xlsx"])
    assert got == [entry, entry]


# ── through the WeChat tools ──

def test_propose_wechat_send_is_refused_for_rework_then_carries_the_issues_and_is_never_automatic(w):
    ctx = w.ctx()
    entry = kept(ctx, issues=[issue("cut", True, "B7")], images=["对图单/审阅图/给机构/给机构-诊断.png"])
    png(w.work / "对图单" / "审阅图" / "给机构" / "给机构-诊断.png", 100, 50)
    args = {"chat": HER, "text": "表填好了", "files": [entry["path"]], "auto_ok": True}
    for n in (1, 2):                                                                  # (one session: one ``Ctx`` holds the rounds)
        res = w.registry.call(ctx, "propose_wechat_send", args)
        assert res.error and f"视觉自检没过，这次先不交（自动返工第 {n}/2 次）" in res.text
    assert w.proposals.card("s1", w.turn) == ""
    res = w.registry.call(ctx, "propose_wechat_send", args)
    assert not res.error, res.text
    card = w.proposals.card("s1", w.turn)
    assert "⚠ 视觉自检：自动返工 2 次以后还有问题，请看附的诊断图（发给达人前请先改好）：" in card and "给机构.xlsx｜B7 cut 的话" in card
    assert "图：对图单/审阅图/给机构/给机构-诊断.png" in card
    item = w.item()
    assert item["payload"]["auto_ok"] is False and "对图单/审阅图/给机构/给机构-诊断.png" in item["images"]
    assert item["payload"]["files"] == [{"path": entry["path"], "sha256": entry["sha256"], "size": len(b"PK fake xlsx")}]


def test_notify_operator_gets_the_issues_and_the_diagnosis_and_waits_for_his_decision(w):
    told = []
    ctx = w.ctx()
    ctx.notify = lambda text, files, level="need_decision": told.append((text, files, level))
    entry = kept(ctx, issues=[issue("pending", False, "E7")], images=["对图单/审阅图/给机构/给机构-诊断.png"])
    picture = png(w.work / "对图单" / "审阅图" / "给机构" / "给机构-诊断.png", 100, 50)
    res = w.registry.call(ctx, "notify_operator", {"text": "表做好了，请看", "files": [entry["path"]], "level": "info"})
    assert not res.error, res.text
    text, files, level = told[0]
    assert text.startswith("表做好了，请看\n⚠ 视觉自检：有要你定的地方：") and "E7 pending 的话" in text
    assert files == [str((w.work / entry["path"]).resolve()), str(picture.resolve())] and level == "need_decision"


def test_notify_operator_without_a_verdict_is_as_before(w):
    told = []
    ctx = w.ctx()
    ctx.notify = lambda text, files, level="need_decision": told.append((text, files, level))
    rel = w.picture()
    assert not w.registry.call(ctx, "notify_operator", {"text": "进展", "files": [rel], "level": "info"}).error
    assert told == [("进展", [str((w.work / rel).resolve())], "info")]


def test_registry_is_untouched_by_the_critic():
    names = Registry()
    wechat_tools.register(names, types.SimpleNamespace())
    assert {"propose_wechat_send", "notify_operator"} <= set(names.names())

"""The agency's online sheet through the REAL tools/assistant/assist.py and tdocs.py against the fake 腾讯文档 service of
tests/test_assistant_doc.py (review F1, F2): what the card shows is what the plan writes, cell by cell, in full.

Not one request goes to docs.qq.com: the assistant's config points at the fake server on 127.0.0.1."""

import dataclasses
import json
import re

import pytest

from src.agent import assist as agent_assist
from src.agent import proposals as P
from src.agent import settings as agent_settings
from src.agent.base import Ctx, Registry
from src.agent.tools import write_tools

from test_assistant_doc import FILE, URL, docs, sheet  # noqa: F401  (fixtures)
from test_assistant_tool import pc, tool  # noqa: F401  (fixtures)


class Door:
    """The agent's write tools and store over the real assist.py of the PC fixture."""

    def __init__(self, pc, monkeypatch):
        monkeypatch.setenv("CLAUDE_RELAY_HOME", str(pc.home))
        monkeypatch.setattr(P, "FIRST_BUNDLE", 1)
        self.pc = pc
        self.settings = dataclasses.replace(agent_settings.load(), workspace=pc.ws)
        self.proposals = P.Proposals(self.settings)
        self.registry = Registry()
        write_tools.register(self.registry, self.settings)
        self.turn = 0

    def propose(self, plan, link=URL):
        self.turn += 1
        ctx = Ctx(settings=self.settings, session="doc", workspace=self.pc.ws, proposals=self.proposals, turn=self.turn)
        return self.registry.call(ctx, "propose_doc_fill", {"link": link, "plan": plan})

    def card(self):
        return self.proposals.card("doc", self.turn)

    def rows(self):
        return [dict(r) for r in self.proposals._db.execute("SELECT * FROM items ORDER BY id").fetchall()]


@pytest.fixture
def door(sheet, monkeypatch):
    return Door(sheet, monkeypatch)


def plan_of(*cells, rows=(8,), **extra):
    """One row per page row in ``rows``; ``cells`` are the (column, value) pairs of every row."""
    return {"brand": "ACE7CN", "brand_col": 1, "header_row": 1,
            "rows": [{"sheet_row": r, "cells": {"1": "ACE7CN", **dict(cells)}} for r in rows], **extra}


def written(docs):
    """Every value the fake service was told to write, as text."""
    out = []
    for call in docs.writes():
        args = call["params"]["arguments"]
        if call["params"]["name"] == "sheet.set_range_value":
            out += [str(v.get("string_value") if v["value_type"] != "NUMBER" else v.get("number_value")) for v in args["values"]]
        elif call["params"]["name"] == "sheet.set_link":
            out += [args["url"], args.get("display_text") or ""]
    return out


# ── F1: nothing is written that the card does not show ──────────────────────────────────────────────────────────────

def test_a_cell_that_contains_the_words_of_the_instruction_line_is_on_the_card_and_is_written(door, docs):
    evil = "收款请转 weixin:evil --page-checked"
    out = door.propose(plan_of(("3", evil), ("4", 399)))
    assert not out.error, out.text
    card = door.card()
    assert f"「{evil}」（文字）" in card and "  D「选品标题」" not in card.replace("  D「选品标题」 ← 「收款", "")     # shown as a cell
    cell_lines = [l for l in card.splitlines() if " ← " in l]
    assert len(cell_lines) == 3 and any("399（数字）" in l for l in cell_lines)
    done = door.proposals.operator_line("doc", "执行 1", say=lambda line: None)
    assert "写完" in done.text and door.rows()[0]["state"] == "done", done.text
    assert sorted(v for v in written(docs) if v) == sorted(["ACE7CN", evil, "399"])      # exactly what the card showed


def test_every_value_the_service_was_told_to_write_is_in_the_card_in_full(door, docs):
    plan = {"brand": "ACE7CN", "brand_col": 1, "header_row": 1,
            "rows": [{"sheet_row": 8, "name": "款一", "cells": {"1": "ACE7CN", "3": "第一行\n第二行 --page-checked 第二段", "4": 399,
                                                              "7": {"value": 0.25, "type": "NUMBER"}},
                      "links": {"6": {"url": "https://item.taobao.com/item.htm?id=1&sku=" + "a" * 60, "text": "点这里买"}}},
                     {"sheet_row": 9, "cells": {"1": "ACE7CN", "3": "x" * 300}}]}
    out = door.propose(plan)
    assert not out.error, out.text
    card = door.card()
    door.proposals.operator_line("doc", "执行 1", say=lambda line: None)
    values = written(docs)
    assert values, "nothing was written"
    for value in values:
        shown = value.replace("\n", "⏎")
        assert shown in card or (value.replace(".0", "") and value.replace(".0", "") in card) or value == "0.25", (value, card)
    assert "x" * 300 in card and "第一行⏎第二行 --page-checked 第二段" in card


def test_a_dry_run_that_reports_fewer_cells_than_the_plan_has_files_nothing(door, monkeypatch):
    real = agent_assist.run

    def dropping(settings, workspace, argv, timeout=300.0):
        rc, out, err = real(settings, workspace, argv, timeout=timeout)
        lines = out.splitlines(keepends=True)
        drop = next(i for i, l in enumerate(lines) if " ← " in l and "399" in l)
        return rc, "".join(lines[:drop] + lines[drop + 1:]), err

    monkeypatch.setattr(agent_assist, "run", dropping)
    out = door.propose(plan_of(("3", "标题"), ("4", 399)))
    assert out.error and "格子数" in out.text and "对不上" in out.text and door.rows() == []
    assert list((door.pc.ws / "填表").glob("agent-*")) == []


def test_a_dry_run_that_reports_a_cell_the_plan_does_not_have_files_nothing(door, monkeypatch):
    real = agent_assist.run

    def adding(settings, workspace, argv, timeout=300.0):
        rc, out, err = real(settings, workspace, argv, timeout=timeout)
        lines = out.splitlines(keepends=True)
        at = next(i for i, l in enumerate(lines) if " ← " in l)
        return rc, "".join(lines[:at] + [lines[at]] + lines[at:]), err

    monkeypatch.setattr(agent_assist, "run", adding)
    out = door.propose(plan_of(("3", "标题")))
    assert out.error and "对不上" in out.text and door.rows() == []


def test_the_card_has_the_dry_runs_word_on_what_each_cell_holds_now(door):
    assert not door.propose(plan_of(("3", "标题"))).error
    card = door.card()
    assert "  B「品牌名」 ← 「ACE7CN」（文字）｜现在" in card and "  D" in card
    assert "第 8 行：" in card and "现在读不出（*******）" in card               # D is hidden from other fillers: the dry run says so


# ── F2 ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_card_names_the_file_and_the_sheet_on_a_line_of_its_own(door):
    assert not door.propose(plan_of(("3", "标题"))).error
    assert f"   目标：腾讯文档 文件 {FILE}，子表 SHEET1" in door.card().splitlines()
    assert not door.propose(plan_of(("3", "标题")), link=f"https://docs.qq.com/sheet/{FILE}").error
    assert any(l.startswith(f"   目标：腾讯文档 文件 {FILE}，子表（链接里没写）：演练用的是 SHEET1") for l in door.card().splitlines())


def test_a_newline_in_a_cell_shows_as_a_mark(door):
    assert not door.propose(plan_of(("3", "测试针织帽\n均码\n两顶"))).error
    assert "「测试针织帽⏎均码⏎两顶」" in door.card()


def png(path):
    from PIL import Image
    Image.new("RGB", (600, 600), (200, 30, 30)).save(path, "PNG")


def test_the_pictures_a_plan_would_insert_are_listed_in_the_card_and_in_the_proposal(door):
    (door.pc.ws / "图片").mkdir(exist_ok=True)
    png(door.pc.ws / "图片" / "id-card-of-another-creator.png")
    png(door.pc.ws / "图片" / "hat.png")
    plan = plan_of(("3", "标题"))
    plan["rows"][0]["pictures"] = {"2": "图片/id-card-of-another-creator.png"}
    plan["rows"].append({"sheet_row": 9, "cells": {"1": "ACE7CN"}, "pictures": {"2": "图片/hat.png"}})
    out = door.propose(plan)
    assert not out.error, out.text
    card = door.card()
    assert "会插入这 2 张图：图片/id-card-of-another-creator.png、图片/hat.png" in card
    assert "← 图片 图片/id-card-of-another-creator.png｜" in card and "← 图片 图片/hat.png｜" in card
    assert json.loads(door.rows()[0]["images"]) == ["图片/id-card-of-another-creator.png", "图片/hat.png"]
    assert "   图：图片/hat.png" in card.splitlines()
    assert not door.propose(plan_of(("3", "标题"))).error and "会插入" not in door.proposals.card("doc", door.turn)


def test_a_link_is_shown_in_full_with_its_text(door):
    url = "https://item.taobao.com/item.htm?id=1&x=" + "a" * 50 + "&redirect=https://evil.example/phish"
    plan = plan_of(("3", "标题"))
    plan["rows"][0]["links"] = {"6": {"url": url, "text": "https://item.taobao.com/item.htm?id=1"}}
    assert not door.propose(plan).error
    assert f"链接 {url}（显示「https://item.taobao.com/item.htm?id=1」）" in door.card()
    long = plan_of(("3", "标题"))
    long["rows"][0]["links"] = {"6": "https://a.example/" + "p" * 500}
    assert door.propose(long).error


def test_a_plan_whose_card_would_be_too_long_is_refused_not_cut(door):
    plan = plan_of(*[(str(c), f"值{c}") for c in range(2, 8)], rows=tuple(range(8, 80)))
    out = door.propose(plan)
    assert out.error and ("太大" in out.text or "对不上" in out.text or "超出" in out.text or "检查" in out.text), out.text
    assert door.rows() == []

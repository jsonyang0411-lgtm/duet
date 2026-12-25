"""src/agent/playbook: the short topic cards the model reads on demand (00-核心.md is always in its prompt).

What is checked: every card is there, short, ends with the line that says which of the old files it comes from (and
those files exist), the core names every other card, every tool a card names is a tool (or one of the write tools),
and no card carries a phone number, a long platform id or a personal address.  What a card SAYS is not testable here:
the owner reads them.
"""

import glob
import re
from pathlib import Path

import pytest

from src.agent import settings as agent_settings
from src.agent import ships, tools as agent_tools
from src.agent.base import Ctx
from test_agent_reads import make_settings

ROOT = Path(__file__).resolve().parents[1]
PLAYBOOK = ROOT / "src" / "agent" / "playbook"
CARDS = ["00-核心", "01-寄样", "02-对图", "03-退样", "04-口令和专属链接", "05-填表", "06-话术", "07-容易判错的几种", "08-微信里做事", "09-文件和手卡"]
CORE_MAX, CARD_MAX = 60, 80
WRITE_TOOLS = {"propose_sample_order", "propose_return_order", "propose_platform_action", "propose_doc_fill", "propose_wechat_send", "propose_deck_fill",
               "propose_scheduled_send"}
ARGUMENTS = {"need_decision", "auto_ok", "append_return_address", "creator_platform_id", "creator_platform", "cost_shop", "repeat_ok", "same_name_ok", "sku_id", "still_out", "items_from", "item_id", "channel_id"}      # (fields of a spec or a tool)
FILES = {"claude_relay", "plan_rules"}                                                      # (path words of 来源)


def text_of(stem):
    return (PLAYBOOK / f"{stem}.md").read_text(encoding="utf-8")


def test_the_cards_are_these_and_no_others():
    assert sorted(p.stem for p in PLAYBOOK.glob("*.md")) == sorted(CARDS)


@pytest.mark.parametrize("stem", CARDS)
def test_a_card_is_short_starts_with_a_title_and_ends_with_its_source_line(stem):
    text = text_of(stem)
    lines = text.rstrip("\n").splitlines()
    assert len(lines) <= (CORE_MAX if stem == "00-核心" else CARD_MAX), (stem, len(lines))
    assert lines[0].startswith("# ") and lines[-1].startswith("来源："), stem
    assert text.endswith("\n") and "\r" not in text and "\t" not in text


@pytest.mark.parametrize("stem", CARDS)
def test_the_source_line_names_files_that_exist(stem):
    source = text_of(stem).rstrip("\n").splitlines()[-1][len("来源："):]
    paths = [part.strip() for part in re.sub(r"[（(][^）)]*[）)]", "", source).split("、")]
    assert paths and all(paths)
    for path in paths:
        assert glob.glob(str(ROOT / path)), (stem, path)


def test_the_core_names_every_other_card():
    core = text_of("00-核心")
    for stem in CARDS[1:]:
        assert re.sub(r"^\d+-", "", stem) in core, stem
    assert "propose_" in core and "执行 <编号>" in core and "〈手机N〉" in core and "propose_wechat_send" in core and "dossier_update" in core


@pytest.mark.parametrize("stem", CARDS)
def test_a_card_names_only_tools_that_exist(stem, tmp_path):
    registry = agent_tools.all_tools(make_settings(tmp_path))
    known = set(registry.names()) | WRITE_TOOLS | ARGUMENTS | FILES
    named = set(re.findall(r"(?<![A-Za-z0-9_.])[a-z]+(?:_[a-z]+)+(?![A-Za-z0-9_])", text_of(stem)))
    assert named <= known, (stem, sorted(named - known))
    assert {n for n in named if n.startswith("propose_")} <= WRITE_TOOLS


@pytest.mark.parametrize("stem", CARDS)
def test_a_card_carries_no_phone_number_long_id_address_or_key(stem):
    text = text_of(stem)
    assert not re.search(r"(?<!\d)1[3-9]\d{9}(?!\d)", text)                    # a phone number
    assert not re.search(r"\d{13,}", text)                                     # a platform id, a shop id, a waybill
    assert not re.search(r"wxid_|@openim|sk-[A-Za-z0-9]{10}|https?://|[A-Za-z]:\\\\", text)
    assert not re.search(r"[省市区县][^，。\n]{0,6}(路|街|大道)[^，。\n]{0,6}\d+号", text)    # a street address


def test_the_model_can_read_every_card_through_the_tools(tmp_path):
    settings = make_settings(tmp_path)
    agent_settings.prepare(settings)
    registry = agent_tools.all_tools(settings)
    ctx = Ctx(settings=settings, session="s-cards", workspace=settings.workspace)
    listing = registry.call(ctx, "playbook_list", {}).text.splitlines()
    assert [line.split(" — ")[0] for line in listing] == CARDS
    for stem in CARDS:
        short = re.sub(r"^\d+-", "", stem)
        result = registry.call(ctx, "playbook_read", {"name": short})
        assert not result.error and result.text == text_of(stem).replace("﻿", ""), stem
    assert sum(len(text_of(s)) for s in CARDS[1:]) < 20_100                     # (the topic cards together, not 67,000)
    assert len(text_of("00-核心")) < 2_500                                      # (what is always in the prompt)


def test_the_private_return_address_card_is_not_in_the_repository():
    assert not list(PLAYBOOK.glob("*退样地址*")) and "退样地址" in text_of("03-退样")


def test_reporting_a_received_sample_gets_a_short_ack_everywhere():
    """店主 2026-12-14：她报备收到样品（含发图说「收样」）要回一句「好的老师~」，别和普通「收到」一起跳过。"""
    wording = text_of("06-话术") + "\n" + (ROOT / "tools/assistant/workfolder/rules/话术.md").read_text(encoding="utf-8")
    for text in (wording, text_of("07-容易判错的几种"), text_of("08-微信里做事"),
                 (ROOT / "tools/claude_relay/plan_rules.md").read_text(encoding="utf-8"),
                 ships.STANDING["signed"]):
        assert "好的老师" in text
    assert "报备收到样品" in wording and "只说「好的」「收到」" in text_of("06-话术")
    assert "还没回过这句" in ships.STANDING["signed"]


def test_new_questions_still_get_handled_after_we_reply():
    rules = text_of("08-微信里做事")
    assert "已答过的不重复回，有新问题就接着处理" in rules
    assert "这个聊天里我们已经回过了" not in rules

"""Who gets what, and whom the card says it is for (review F8, F9): the loan's studio in full, the order card's masked
receiver line, the platform card's nickname, and the provenance of the creator's id."""

import json
import re

import pytest

from src.agent import assist as agent_assist
from src.agent import proposals as P

from agent_writes_support import Env, designated
from platform_fakes import DY_UID
from test_agent_writes_orders import FP, LOAN, RECEIVER, RETURN, SAMPLE, FakeAssist, preview_text
from test_agent_writes_platform import _canned


@pytest.fixture
def env(tmp_path, monkeypatch):
    return Env(tmp_path, monkeypatch)


def masked_line(receiver):
    street = receiver["address"]
    return (f"  收件：{receiver['name'][:1]}* 139****1111 {receiver['province']} {receiver['city']} {receiver['district']} "
            f"{street[:6]}…（{len(street)} 字）")


@pytest.fixture
def fake(monkeypatch, env):
    """assist.py's preview, with the receiver line as assist.py's ``masked_receiver`` writes it for THE ORDER FILE it was given."""
    f = FakeAssist()

    def preview(argv):
        spec = json.loads((env.settings.workspace / argv[1]).read_text(encoding="utf-8"))
        text = preview_text(argv[1])
        if "receiver" not in spec:                                                       # (a return order has none)
            return 0, text, ""
        return 0, re.sub(r"  收件：.*", lambda m: masked_line(spec["receiver"]), text, count=1), ""

    f.preview = preview
    monkeypatch.setattr(agent_assist, "run", f)
    return f


def card_of(env):
    return env.proposals.card("s1", env.turn)


# ── F8: a loan is lent to a studio, whose name is not an id ─────────────────────────────────────────────────────────

LOAN_PREVIEW = ("借样单的预览（只读：什么都没建；线下单只给老板亲口要借给造型工作室 / 明星的那种）\n\n"
                "要建的借样单（线下单：不挂平台账号；仓库的货，不挂店铺）：\n"
                "  借给：「测试造型工作室」\n  谁要借的：老板，私聊，12-08\n  借去做什么：剧组拍摄的造型\n  哪天前寄回：2026-12-31\n"
                "  帽子 1 件：\n    1. A7260000000A-F 黑色「测试贝雷帽」 × 1\n"
                "  收件：张* 139****1111 广东省 佛山市 南海区 某某路 10…（15 字）\n  手机 139****1111：在「老板」的聊天里读到的\n"
                "  快递：ZTO（没写就是中通）\n\n聚水潭说：预览通过，可以批准执行\n\n"
                f"指纹：{FP}（30 分钟内、单子不改才有效）\n要建：先把上面这些给店主看，他说「建」以后再运行（电脑还会再问一次）：\n"
                f"  python -X utf8 /x/assist.py create 寄样单/x.json --loan --yes-i-read-this {FP}\n")


def test_a_loan_card_and_its_sentence_name_the_studio_in_full(env, monkeypatch):
    fake = FakeAssist()
    fake.preview = lambda argv: (0, LOAN_PREVIEW, "")
    monkeypatch.setattr(agent_assist, "run", fake)
    out = env.call("propose_sample_order", LOAN)
    assert not out.error and "借样单 · 测试造型工作室" in out.text
    card = card_of(env)
    assert "1. 借样单 · 测试造型工作室" in card and "借给：「测试造型工作室」" in card and "…型工作室" not in card
    assert "…" + "测试造型工作室"[-4:] not in card


def test_a_sample_order_still_shows_the_creator_by_her_last_four(env, fake):
    assert not env.call("propose_sample_order", SAMPLE).error
    card = card_of(env)
    assert "寄样单 · …st01" in card and "mei.test01" not in card


# ── F9a: the receiver line ──────────────────────────────────────────────────────────────────────────────────────────

def test_two_orders_for_different_recipients_do_not_give_one_card(env, fake):
    cards = []
    for receiver in (RECEIVER, {**RECEIVER, "name": "Mallory", "district": "禅城区", "address": "attacker road 666 号"}):
        assert not env.call("propose_sample_order", {**SAMPLE, "receiver": receiver}).error
        cards.append(card_of(env))
    honest, evil = cards
    assert masked_line(RECEIVER) in honest and masked_line(RECEIVER).startswith("  收件：张* 139****1111 广东省 佛山市 南海区 某某路 10…")
    assert "  收件：M* 139****1111 广东省 佛山市 禅城区 attack…（" in evil
    assert "Mallory" not in evil and "attacker road 666" not in evil                 # (the first characters only)
    assert "收件地区（单子文件里的省、市）：广东省佛山市" in honest and "收件地区" in evil
    assert re.sub(r"#\d+|执行 \d+|取消 \d+", "N", honest) != re.sub(r"#\d+|执行 \d+|取消 \d+", "N", evil)


def test_a_loan_card_shows_the_masked_receiver_too(env, monkeypatch):
    fake = FakeAssist()
    fake.preview = lambda argv: (0, LOAN_PREVIEW, "")
    monkeypatch.setattr(agent_assist, "run", fake)
    assert not env.call("propose_sample_order", LOAN).error
    assert "  收件：张* 139****1111 广东省 佛山市 南海区 某某路 10…（15 字）" in card_of(env)


# ── F9b: the platform card names the creator beside the id ──────────────────────────────────────────────────────────

def test_a_platform_card_shows_the_nickname_the_preview_carries_beside_the_id(env, monkeypatch):
    wx = {"action": "wx.designated_commission", "item_id": "10000123456", "creator_platform_id": "wx0123456789abcdef",
          "commission_rate": "20"}
    rec = env.platforms.record("VERIFIED_SUCCESS")
    _canned(env, monkeypatch, wx, {"steps": ["plan"]}, rec)
    monkeypatch.setattr(env.platforms, "preview", lambda raw, cfg, **k: {
        "verdict": "ready", "action": wx, "problems": [], "steps": [],
        "facts": [{"label": "买手", "value": "小美呀（粉丝 1200，笔记 30），userId 000000000000000000000001：请核对是不是这位达人"}],
        "run": {"steps": ["plan"]}})
    out = env.call("propose_platform_action", {**wx, "commission_rate": 20})
    assert not out.error, out.text
    card = card_of(env)
    assert "   达人：…cdef（昵称：小美呀）" in card and "wx0123456789abcdef" not in card


def test_a_platform_card_without_a_nickname_fact_is_as_before(env, monkeypatch):
    wx = {"action": "wx.designated_commission", "item_id": "10000123456", "creator_platform_id": "wx0123456789abcdef",
          "commission_rate": "20"}
    _canned(env, monkeypatch, wx, {"steps": ["plan"]}, env.platforms.record("VERIFIED_SUCCESS"))
    assert not env.call("propose_platform_action", {**wx, "commission_rate": 20}).error
    assert "昵称" not in card_of(env)


# ── F9c: provenance ─────────────────────────────────────────────────────────────────────────────────────────────────

def ctx_with(env, *known):
    return env.ctx(known=set(known))


@pytest.mark.parametrize("name, args", [
    ("propose_sample_order", SAMPLE), ("propose_sample_order", {**SAMPLE, "creator_account": None, "creator_uid": "5100000000000002"}),
    ("propose_return_order", RETURN), ("propose_platform_action", designated()),
], ids=["sample-account", "sample-uid", "return", "platform"])
def test_a_creator_no_read_has_shown_cannot_be_proposed_for(env, fake, name, args):
    out = env.call(name, args, ctx_with(env))
    assert out.error and "先用 find_creator / platform_read / dossier_read 找到这位达人，再提议" in out.text
    assert env.rows() == [] and fake.calls == [] and list((env.settings.workspace / "寄样单").glob("*")) == []
    assert env.call(name, {**args, "creator_account": "x" * 3} if name == "propose_sample_order" else args,
                    ctx_with(env, "somebody.else")).error


def test_the_same_creator_after_a_read_has_shown_her_goes_through(env, fake):
    ctx = ctx_with(env, "MEI.TEST01", DY_UID)               # (case does not matter; the ids are what the read tools put in)
    assert not env.call("propose_sample_order", SAMPLE, ctx).error
    assert not env.call("propose_return_order", RETURN, ctx).error
    assert len(env.rows()) == 2


def test_a_loan_names_a_studio_and_needs_no_creator_id(env, monkeypatch):
    fake = FakeAssist()
    fake.preview = lambda argv: (0, LOAN_PREVIEW, "")
    monkeypatch.setattr(agent_assist, "run", fake)
    assert not env.call("propose_sample_order", LOAN, ctx_with(env)).error


def test_a_platform_proposal_for_an_id_a_platform_read_showed_is_taken(tmp_path, monkeypatch):
    """The read tools' own way of filling ctx.known is what the write tools check (platform_read, find_creator …)."""
    from platform_fakes import FakeNode, dy_designated_done, dy_designated_preview, rule
    node = FakeNode(tmp_path / "mac", monkeypatch, python_cli=True)
    env = Env(tmp_path, monkeypatch, node.settings()["platforms"])
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False),
                rule(["promotion-strategy-create-designated"], dy_designated_done(), execute=True)])
    ctx = env.ctx(known=set())
    assert env.call("propose_platform_action", designated(), ctx).error
    ctx.known.add(DY_UID)                                   # (what platform_tools.ids_from_… adds after a read that found her)
    assert not env.call("propose_platform_action", designated(), ctx).error

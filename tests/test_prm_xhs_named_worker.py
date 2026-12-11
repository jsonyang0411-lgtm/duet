"""小红书 口令 of named styles (2026-12-03) on the worker's side (tools/claude_relay/worker.py) against the real relay and
PRM service: a job that asks for a 口令 (the brain's xhs_code, the admin's 「建链接 <名字> <编码…> 小红书」 step) is told the
named shape (PRM_NAMED_NOTE, the plan's line, the schema), and only then; each style the draft names is held to where it
comes from, in code: a person typed it (the step's codes, her own words) or her picture matched it surely by the sample
order's own rule (``draft_context.gate``; an unsure one holds the preview until the console's 「对过图了」); never a
title, never a guess.  End to end: she sends the product's picture and asks → the preview held or ready by the photo
gate → 「执行」 → one create → the code in the reply.  A fake ``claude`` drafts, a fake ``node`` answers like the CLIs, a
fake hat_match.py like the index.  Every name, number, id, code and 口令 is invented."""

import json
import os
import subprocess
import sys
import time
import types
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_prm_worker import BEFORE_JOBS, CREATOR, TOKEN, bot, creator_says, run_one, settings, worker, workspace  # noqa: F401
from test_prm_platform_worker import fake_claude, node  # noqa: F401
from test_prm_draft_context_worker import CLOSE, CODE_A, CODE_B, CODE_C, HOW, SURE, hats, picture_job, text_job  # noqa: F401
from test_prm_plan_on_worker import HEAD, plan

from platform_fakes import (
    DRY_STDERR, XHS_BUYER, XHS_GROUP, XHS_INVITE, XHS_ITEM, XHS_ITEM2, XHS_NO, XHS_SKU, XHS_SKU2, rule, xhs_buyers,
    xhs_catalog, xhs_group_view, xhs_groups, xhs_plan_made,
)
from src.prm import platforms

ROOT = Path(__file__).resolve().parents[1]
BASE = "93c4bc0"                         # production before this change (its prompts, schema and notes)
STYLE = "A7269901001"                    # CODE_A's and CODE_B's style: the 小红书 product 1 (测试羊毛贝雷帽)
NAME = "测试买手 1款 定向25%"
REPLY = "老师，口令是 {口令}，{款数} 款都加进去了，挂车就能用～"
CODE = {"tool": "xhs_code", "args": {"what": "她自己买的那一款，图上那款"}, "why": "她要口令挂车"}
ASKS = "[12-03 10:05] 这款我自己买了，想挂个车，给我个口令吧"


def named(*styles):
    return {"action": "xhs.direct_plan", "creator_platform_id": XHS_NO, "items_from": "named",
            "styles": list(styles or (STYLE,)), "note": "她自己买的那一款"}


def named_catalog() -> dict:
    """platform_fakes' 小红书 catalogue with the hat index's codes on its SKUs (as --sync-products writes them)."""
    c = xhs_catalog()
    items = c["platforms"]["xhs"]["items"]
    items[0]["skus"][0]["code"], items[0]["skus"][1]["code"] = CODE_A, CODE_B
    items[1]["skus"][0]["code"] = CODE_C
    items[2]["skus"][0]["code"] = "A7269901009A-M"
    return c


@pytest.fixture
def nmac(bot, fake_claude, node, hats, tmp_path, workspace):  # noqa: F811
    (workspace / "kb" / "products.json").write_text(json.dumps(named_catalog(), ensure_ascii=False), encoding="utf-8")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), **node.settings(),
                 draft_context={"hat_index": str(hats.dir), "hat_python": sys.executable, "gap_sec": 0,
                                "empty_retry_sec": 0})
    bot.prm._draft_context = True                         # PRM_DRAFT_CONTEXT=on
    party = bot.prm.store.party_by_wxid(CREATOR)
    rules(node)
    fake_claude.answers(intent="要口令挂车", message_kind="money", reply_draft=REPLY, platform_action=named(),
                        slots={}, stage_proposal="", reason="她自己买的那一款要口令")
    return SimpleNamespace(settings=s, node=node, claude=fake_claude, hats=hats, workspace=workspace,
                           home=tmp_path / "home", party=party, deal=bot.prm.store.deal_of(party["id"]))


def rules(node, items=(XHS_ITEM,)):
    node.rules([rule(["direct-plan", "--action=create"], xhs_plan_made(NAME, list(items)), execute=True),
                rule(["tools/dry-execute.mjs", "direct-plan"], xhs_plan_made(NAME, list(items), "INDETERMINATE"),
                     stderr=DRY_STDERR),
                rule([f"--group-id={XHS_GROUP}", "--raw"], xhs_group_view(XHS_GROUP, NAME, 2, list(items), raw=True)),
                rule([f"--find-buyer={XHS_NO}", "--raw"], xhs_buyers((XHS_BUYER, "测试买手"))),
                rule(["direct-plans", "--all", "--raw"], xhs_groups())])


def asking(bot, nmac, text=ASKS, picture=True, **meta):  # noqa: F811
    """Her message (with the product's picture) as the bot queues it, the brain's plan with it (``meta.plan``)."""
    meta = {"plan": plan(CODE, read="她自己买的帽子要口令挂车", reply="好的老师，口令这就给您～"), **meta}
    return picture_job(bot, nmac, text=text, **meta) if picture else text_job(bot, nmac, text=text, **meta)


def the_packet(bot):  # noqa: F811
    [packet] = bot.prm.store.packets()
    return packet


def sent_to_her(bot, packet):  # noqa: F811
    sent = []
    bot.prm._send = lambda chat, text: sent.append((chat, text)) or True
    bot.prm.send_approved()
    return sent


# ── told only when it may name the styles ──────────────────────────────────────────────────────────────────────

def test_a_job_asking_for_a_code_is_told_the_named_shape_and_its_schema(worker, bot, nmac):  # noqa: F811
    nmac.hats.answers(match={"图片-1.jpg": SURE})
    asking(bot, nmac)
    run_one(worker, bot, nmac.settings)
    [call] = nmac.claude.calls()
    args = call["args"]
    system = args[args.index("--append-system-prompt") + 1]
    schema = json.loads(args[args.index("--json-schema") + 1])
    assert system.endswith(worker.PRM_NAMED_NOTE) and "【点名的款的口令】" in system
    assert schema["properties"]["platform_action"] == platforms.NAMED_ACTION_SCHEMA
    rows = call["prompt"].split("\n")
    assert rows.count(HEAD) == 1
    assert ("这份草稿要带的：" + worker.plan_stage.IN_CODE_NAMED.format(what="她自己买的那一款，图上那款")) in rows
    note = worker.PRM_NAMED_NOTE
    for words in ('items_from = "named"', "styles = 这几款的编码", "「可以用来建寄样单的编码」", "她（或她那边的人）在聊天里自己打出来的编码",
                  "不按商品标题、名字、价格去找，也不猜", "「建链接 名字 编码… 小红书」", "口令写 {口令}"):
        assert words in note, words


def _base_worker(home):
    """worker.py of 93c4bc0 (git), its neighbours read where they are now; None when git cannot give it."""
    try:
        source = subprocess.run(["git", "show", f"{BASE}:tools/claude_relay/worker.py"], cwd=ROOT, capture_output=True,
                                text=True, timeout=30, check=True).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    module = types.ModuleType(f"base_worker_{BASE}")
    module.__file__ = str(ROOT / "tools/claude_relay/worker.py")
    sys.modules[module.__name__] = module
    exec(compile(source, module.__file__, "exec"), module.__dict__)
    module.HOME_DIR = home
    module.HEARTBEAT_SEC = 0.2
    return module


def test_without_a_named_shape_anywhere_prompt_schema_and_notes_are_93c4bc0s(worker, tmp_path):  # noqa: F811
    old = _base_worker(tmp_path / "home")
    if old is None:
        pytest.skip(f"git cannot give {BASE}'s worker")
    job = {"id": 9, "text": ASKS, "meta": {"party_id": 1, "deal_id": 1, "name": "小美"}}
    for told, got, failed, invite in [*((j, g, f, i) for j, g, f, i, _ in BEFORE_JOBS), (job, [], [], ""),
                                      ({**job, "meta": {**job["meta"], "plan": plan(CODE)}}, [], [], "")]:
        assert (worker.prm_prompt(told, 1, "小美", "deals/1.md", got, failed, invite=invite)
                == old.prm_prompt(told, 1, "小美", "deals/1.md", got, failed, invite=invite))
    s = {"platforms": {}, "claude_bin": sys.executable}
    for cards in (False, True):
        for task in (False, True):
            assert worker.prm_schema(cards, task=task) == old.prm_schema(cards, task=task)
            assert worker.prm_system_note(s, task=task) == old.prm_system_note(s, task=task)
            assert worker.prm_claude_command(s, cards=cards, task=task) == old.prm_claude_command(s, cards=cards, task=task)


@pytest.mark.parametrize("case", ["no-plan", "older-bot", "no-xhs-cli"])
def test_a_job_that_may_not_name_styles_runs_as_93c4bc0s(worker, bot, nmac, tmp_path, monkeypatch, case):  # noqa: F811
    """End to end against the real relay: a job that does not ask for a 口令, a bot that does not announce
    PLAN_NAMED_FEATURE, a computer without 小红书's CLI: claude gets the very prompt, notes and schema the 93c4bc0 worker
    gives it."""
    old = _base_worker(tmp_path / "home")
    if old is None:
        pytest.skip(f"git cannot give {BASE}'s worker")
    s = dict(nmac.settings)
    meta = {} if case == "no-plan" else {"plan": plan(CODE)}
    if case == "older-bot":
        monkeypatch.setattr(worker.RelayClient, "bot_features",
                            lambda self, **kw: [platforms.PLAN_FEATURE, platforms.PLAN_COUPON_FEATURE])
    if case == "no-xhs-cli":
        s["platforms"] = {k: v for k, v in s["platforms"].items() if k != "xhs"}
    nmac.claude.answers(intent="要口令", message_kind="faq", reply_draft="好的～", slots={}, stage_proposal="",
                        reason="kb")
    for module in (worker, old):
        text_job(bot, nmac, text=ASKS, **meta)
        run_one(module, bot, s)
    new_call, old_call = nmac.claude.calls()
    assert new_call == old_call
    assert worker.PRM_NAMED_NOTE not in json.dumps(new_call, ensure_ascii=False)


# ── her picture of the product, end to end ─────────────────────────────────────────────────────────────────────

def test_her_picture_matched_surely_makes_the_preview_ready_and_the_code_goes_to_her_after_执行(worker, bot, nmac):  # noqa
    nmac.hats.answers(match={"图片-1.jpg": SURE})
    job_id = asking(bot, nmac)
    run_one(worker, bot, nmac.settings)
    packet = the_packet(bot)
    preview = packet["platform"]["preview"]
    assert packet["status"] == "pending" and packet["tool"] == "xhs.direct_plan" and preview["verdict"] == "ready", \
        preview["problems"]
    assert preview["action"]["styles"] == [STYLE] and preview["run"]["steps"] == ["create", "code"]
    said = [f["value"] for f in preview["facts"]]
    assert f"{STYLE}：按她发的图核（编码 {CODE_A}，见「对图」）" in said
    assert any(v.startswith(f"{CODE_A} 驼色：对的是这次发的 图片-1.jpg（图库里第 1 款、第 1 个颜色）") for v in said)
    assert f"{STYLE} → 测试羊毛贝雷帽 复古款（ID 尾号 c0d1，售价 399.00 元）：佣金 25%；放进新计划" in said
    names = [f["name"] for f in packet["meta"]["operator_files"]]
    assert f"对图单-{job_id}.jpg" in names and f"对图单-{job_id}-定向计划.jpg" in names and packet["attachments"] == []
    assert packet["meta"]["draft_context"] == {"v": 3, "gated": True} and "named_vouched" not in packet["meta"]
    assert not [c for c in nmac.node.calls() if "--execute" in c["argv"]]
    out = bot.prm.decide(packet["id"], "execute")
    assert out["ok"], out
    run_one(worker, bot, nmac.settings)
    [create] = [c["argv"] for c in nmac.node.calls() if "--execute" in c["argv"]]
    assert "--action=create" in create and f"--item={XHS_ITEM}:25" in create
    assert bot.prm.store.packet(packet["id"])["status"] == "approved"
    assert sent_to_her(bot, packet) == [(CREATOR, f"老师，口令是 {XHS_INVITE}，1 款都加进去了，挂车就能用～")]


def test_an_unsure_picture_holds_the_style_until_the_console_confirms_it(worker, bot, nmac):  # noqa: F811
    nmac.hats.answers(match={"图片-1.jpg": CLOSE})
    asking(bot, nmac)
    run_one(worker, bot, nmac.settings)
    packet = the_packet(bot)
    preview = packet["platform"]["preview"]
    assert preview["verdict"] == "blocked" and packet["meta"]["photo_held"] == [CODE_A]
    assert any(p.startswith(f"{CODE_A}（咖啡色）对图没把握") and p.endswith(HOW) for p in preview["problems"]), preview
    assert any(f["name"].endswith("-扣着的.jpg") for f in packet["meta"]["operator_files"])
    assert bot.prm.decide(packet["id"], "execute")["ok"] is False
    out = bot.prm.deal_action("photo_confirm", {"deal_id": packet["deal_id"], "packet": packet["id"], "code": CODE_A})
    assert out["ok"] and out["repreview"]
    run_one(worker, bot, nmac.settings)                    # (the new preview the bot asked for itself)
    again = bot.prm.store.packet(packet["id"])
    assert again["platform"]["preview"]["verdict"] == "ready", again["platform"]["preview"]["problems"]
    assert again["meta"]["photo_confirmed"] == [CODE_A] and again["meta"]["photo_held"] == []
    assert any(f"{CODE_A}：运营在控制台点了「对过图了」" in f["value"] for f in again["platform"]["preview"]["facts"])
    assert bot.prm.decide(packet["id"], "execute")["ok"]


def test_a_style_no_picture_backs_and_nobody_typed_is_held_never_guessed(worker, bot, nmac):  # noqa: F811
    """The model named a style by a title (no picture of hers shows it, she did not type it): held as a hat with no
    photo is (the operator confirms it in the console, or the admin types its code in 建链接)."""
    nmac.hats.answers(match={"图片-1.jpg": SURE})
    nmac.claude.answers(intent="要口令", message_kind="money", reply_draft=REPLY, platform_action=named("A7269901002"),
                        slots={}, stage_proposal="", reason="她说的是药盒帽")
    rules(nmac.node, items=(XHS_ITEM2,))
    asking(bot, nmac)
    run_one(worker, bot, nmac.settings)
    preview = the_packet(bot)["platform"]["preview"]
    assert preview["verdict"] == "blocked"
    assert f"{CODE_C}（黑色）这顶没有照片对过，先核对再建；{HOW}" in preview["problems"]


def test_a_code_she_typed_needs_no_photo_and_stays_so_in_a_new_preview(worker, bot, nmac):  # noqa: F811
    nmac.claude.answers(intent="要口令", message_kind="money", reply_draft=REPLY, platform_action=named(CODE_C),
                        slots={}, stage_proposal="", reason="她打的编码", named_vouched=["A7269901009A-M"])
    rules(nmac.node, items=(XHS_ITEM2,))
    asking(bot, nmac, text=f"[12-03 10:05] {CODE_C.lower()} 这款我买了，给个口令（图里的字：A7269901009A-M）", picture=False)
    run_one(worker, bot, nmac.settings)
    packet = the_packet(bot)
    preview = packet["platform"]["preview"]
    assert preview["verdict"] == "ready", preview["problems"]
    assert f"{CODE_C}：她（或她那边的人）在聊天里自己打的编码，不用对图" in [f["value"] for f in preview["facts"]]
    assert packet["meta"]["named_vouched"] == [CODE_C]                 # (the model's own 「named_vouched」 never counts)
    assert not nmac.hats.calls() or all(c["args"][0] != "sheet" for c in nmac.hats.calls())
    assert bot.prm.decide(packet["id"], "repreview")["ok"]
    job = bot.relay.store.list_jobs(1)[0]
    assert json.loads(job["meta"])["named_vouched"] == [CODE_C]
    run_one(worker, bot, nmac.settings)
    again = bot.prm.store.packet(packet["id"])["platform"]["preview"]
    assert again["verdict"] == "ready" and f"{CODE_C}：起草时核过，是有人打的编码，不用对图" in [f["value"] for f in again["facts"]]
    assert worker.typed_styles([CODE_C, "A7269901009A-M"], "（图里的字：A7269901009A-M）买了") == []   # (a picture's words)


# ── what counts as typed (review of 8f453df #3): her own (her side's) typing only, a whole code ─────────────────────

ITEMS = {STYLE: XHS_ITEM, CODE_C: XHS_ITEM2}
AT = "[12-03 10:05] "


@pytest.mark.parametrize("text", [
    f"{AT}[图片]（图里的字：{CODE_C}）",
    f"{AT}这款\n（聊天记录里第 2 条的图，图里的字：{CODE_C}）",
    f"{AT}[图片]（图里的字：价格）{CODE_C}）",
    f"{AT}要这款（图里的字：款号）{CODE_C} 现货）",
    f"{AT}[链接] 测试商品 （卡片上的字：{CODE_C}）",
    f"{AT}测试商品卡片（卡片上的运单号：没读到）（卡片上的字：{CODE_C}）",
    f"{AT}好的\n（她引用了我方的话：{CODE_C} 这款有现货）",
    f"{AT}好的\n（她那边的人引用了我方的话：{CODE_C}）",
    f"{AT}〔老板交代〕@测试号 给她开 {CODE_C} 的口令",
    f"{AT}〔老板交代〕〔她那边的人〕{CODE_C}",
    f"{AT}〔老板交代〕给她开口令\n{CODE_C}",
    f"{AT}〔老板私聊交代〕{CODE_C}",
    f"{AT}[聊天记录：测试和她的聊天记录] 她：{CODE_C} 这款",
    f"{AT}[聊天记录]（老板私聊转给我们的） 她：{CODE_C}",
    f"{AT}[语音] {CODE_C}",
    f"{CODE_C} 这款（没有她的那一行）",
    f"{AT}要 {STYLE}2A-F",
    f"{AT}要 {STYLE}9Z-F 这款",
], ids=["picture-words", "record-picture", "picture-words-with-paren", "her-line-then-words-with-paren", "card",
        "card-without-bracket", "quote", "her-side-quote", "boss-ask", "boss-ask-her-side", "boss-ask-next-line",
        "boss-dm", "record", "premise-record", "voice", "no-stamp", "prefix-of-another-product", "prefix-of-nothing"])
def test_only_her_own_typing_of_a_whole_code_counts_as_typed(worker, text):  # noqa: F811
    """Never the bot's notes (a picture's, a record picture's, a card's words, even with 「）」 inside), what she quotes,
    a boss's line (an @, his private word, the rest of his message), a forwarded record, voice, a line that is not a
    message of hers; never a style that is only the start of a longer code she typed (another product's, or none)."""
    cat = named_catalog()
    cat["platforms"]["xhs"]["items"][2]["skus"][0]["code"] = f"{STYLE}2A-F"     # (another product's code starts so)
    assert worker.typed_styles([STYLE, CODE_C], text, ITEMS, cat) == []


@pytest.mark.parametrize("text, styles", [
    (f"{AT}{CODE_C.lower()} 这款我买了，给个口令", [CODE_C]),
    (f"{AT}〔她那边的人〕要 {CODE_C}", [CODE_C]),
    (f"{AT}我买了这两款\n{CODE_C}", [CODE_C]),
    (f"{AT}这款 {CODE_A}", [STYLE]),
    (f"{AT}" + "".join(chr(ord(c) + 0xFEE0) for c in CODE_C), [CODE_C]),
    (f"{AT}{CODE_C} 这款（图里的字：{CODE_A}）", [CODE_C]),
], ids=["lower-case", "her-side", "her-next-line", "sku-of-the-styles-product", "full-width", "words-before-a-note"])
def test_her_typing_of_a_code_of_the_styles_product_counts(worker, text, styles):  # noqa: F811
    assert worker.typed_styles([STYLE, CODE_C], text, ITEMS, named_catalog()) == styles
    assert worker.HER_SIDE_MARK == "〔她那边的人〕"


# ── a style the photo check cannot take up is held (review of 8f453df #4) ────────────────────────────────────────

def test_a_ready_named_preview_without_its_products_for_the_photo_check_is_held(worker, tmp_path):  # noqa: F811
    ctx = worker.draft_context.Context("", {}, {"photos": []}, {})
    ready = {"action": platforms.check_action(named(STYLE)), "verdict": "ready", "facts": [], "problems": []}
    out, files, _ = worker.named_gate({}, tmp_path, ready, ctx, None, 9)
    assert out["verdict"] == "blocked" and files == []
    assert out["problems"] == [worker.NAMED_UNRESOLVED.format(style=STYLE)]
    stopped = {**ready, "verdict": "blocked", "problems": ["编码 … 在商品目录里找不到"]}          # (it said why already)
    assert worker.named_gate({}, tmp_path, stopped, ctx, None, 9)[0]["problems"] == stopped["problems"]
    no_sku = {**ready, platforms.NAMED_ITEMS: {STYLE: {"item": XHS_ITEM, "skus": [["", CODE_A]]}}}
    out, _, _ = worker.named_gate({}, tmp_path, no_sku, ctx, None, 9)
    assert out["verdict"] == "blocked" and out["problems"] == [worker.NAMED_UNRESOLVED.format(style=STYLE)]
    assert platforms.NAMED_ITEMS not in out


def test_an_item_id_keeps_every_sku_for_the_photo_check(worker):  # noqa: F811
    """A 24-character item id is not a code prefix: the preview's whole SKU list survives named_found (including a SKU
    without a code); an ordinary style keeps the old prefix filter."""
    style = XHS_ITEM.upper()
    sku2 = "64f1a2b3c4d5e6f7a8b9c0d3"
    sku3 = "64f1a2b3c4d5e6f7a8b9c0d4"
    block = {platforms.NAMED_ITEMS: {
        style: {"item": XHS_ITEM, "skus": [[XHS_SKU, CODE_A], [sku2, CODE_B], [sku3, ""]]},
        STYLE: {"item": XHS_ITEM, "skus": [[XHS_SKU, CODE_A], [sku2, "OTHER9901A-F"]]},
    }}
    assert worker.named_found(block) == {
        style: (XHS_ITEM, [(XHS_SKU, CODE_A), (sku2, CODE_B), (sku3, "")]),
        STYLE: (XHS_ITEM, [(XHS_SKU, CODE_A)]),
    }


def test_one_style_checked_by_photo_and_one_without_a_sku_to_check_holds_the_whole_preview(worker, bot, nmac):  # noqa
    cat = named_catalog()
    cat["platforms"]["xhs"]["items"][1]["skus"][0]["id"] = ""               # (CODE_C's SKU: no id to check it by)
    (nmac.workspace / "kb" / "products.json").write_text(json.dumps(cat, ensure_ascii=False), encoding="utf-8")
    nmac.hats.answers(match={"图片-1.jpg": SURE})
    nmac.claude.answers(intent="要口令", message_kind="money", reply_draft=REPLY, platform_action=named(STYLE, CODE_C),
                        slots={}, stage_proposal="", reason="她的图")
    rules(nmac.node, items=(XHS_ITEM, XHS_ITEM2))
    asking(bot, nmac)
    run_one(worker, bot, nmac.settings)
    preview = the_packet(bot)["platform"]["preview"]
    assert preview["verdict"] == "blocked", preview
    assert worker.NAMED_UNRESOLVED.format(style=CODE_C) in preview["problems"]
    assert f"{STYLE}：按她发的图核（编码 {CODE_A}，见「对图」）" in [f["value"] for f in preview["facts"]]


def test_without_the_photo_check_only_a_typed_style_goes(worker, bot, nmac):  # noqa: F811
    bot.prm._draft_context = False                        # (PRM_DRAFT_CONTEXT off: nothing can be matched by photo)
    asking(bot, nmac)
    run_one(worker, bot, nmac.settings)
    preview = the_packet(bot)["platform"]["preview"]
    assert preview["verdict"] == "blocked"
    assert preview["problems"][-1] == worker.NAMED_NO_PHOTO.format(style=STYLE, why=worker.NAMED_NO_CONTEXT)


def test_the_admins_codes_of_a_建链接_step_need_no_photo(worker, bot, nmac):  # noqa: F811
    """A 建链接 口令 step (the bot's ``meta.step.styles``: the admin's codes): told the named shape, its styles taken
    without a photo, kept with the draft for a new preview."""
    deal, party = nmac.deal, nmac.party
    note = (f"运营在微信里发了「建链接」，要给这位达人建小红书定向计划、发口令（没等她开口：这一次没有她的新消息）。照 xhs.direct_plan 的"
            f"「点名的款」写法填平台动作：creator_platform_id = 她的小红书号 {XHS_NO}，items_from = \"named\"，styles = [\"{STYLE}\"]")
    bot.prm._dispatch_step(deal, party, note, None, False, time.time(), styles=[STYLE])
    run_one(worker, bot, nmac.settings)
    [call] = nmac.claude.calls()
    assert worker.PRM_NAMED_NOTE in call["args"][call["args"].index("--append-system-prompt") + 1]
    packet = the_packet(bot)
    preview = packet["platform"]["preview"]
    assert preview["verdict"] == "ready", preview["problems"]
    assert f"{STYLE}：运营在「建链接」里给的编码，不用对图" in [f["value"] for f in preview["facts"]]
    assert packet["meta"]["named_vouched"] == [STYLE] and not nmac.hats.calls()


def test_a_bot_that_does_not_know_the_shape_gets_none_of_it(worker, bot, nmac, monkeypatch):  # noqa: F811
    client = worker.RelayClient(bot.url, TOKEN)
    assert platforms.PLAN_NAMED_FEATURE in client.bot_features()
    nmac.hats.answers(match={"图片-1.jpg": SURE})
    asking(bot, nmac)
    monkeypatch.setattr(worker, "named_ok", lambda *a, **kw: True)      # (told it, and the bot is older all the same)
    monkeypatch.setattr(worker.RelayClient, "bot_features",
                        lambda self, **kw: [platforms.PLAN_FEATURE, platforms.PLAN_COUPON_FEATURE])
    run_one(worker, bot, nmac.settings)
    packet = the_packet(bot)
    assert packet["tool"] == "message.send" and not packet["platform"] and packet["text"] == ""
    assert packet["reason"].startswith(worker.OLDER_BOT_NAMED_NOTE) and nmac.node.calls() == []

    def down(self, **kw):
        raise OSError("connection refused")
    assert worker.older_bot(SimpleNamespace(bot_features=down), named()) == worker.UNASKED_NAMED_NOTE


# ── the brain ──────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_brains_rule_says_a_creator_who_bought_it_herself_is_xhs_code(worker):  # noqa: F811
    rules_text = worker.PLAN_RULES_FILE.read_text(encoding="utf-8")
    section = rules_text.split("## 容易判错的几种", 1)[1].split("\n## ", 1)[0]
    assert ('- 她自己买了我们的帽子、说了是哪几款、或者发来商品的图（商品页截图），要口令、要「小清单」「挂车」的链接（小红书）：这也是 xhs_code，\n'
            '  what 写是哪几款（「她自己买的那一款，图上那款」），sure 写 "high"：预览和对图会核对是哪一款，不要当成「她没有寄样单，办不了」。\n'
            '  （出过的事：一位小红书达人自己买了一顶帽子，要口令挂车，老板问她是哪一款，她发来商品页的截图，口令最后是手动建的。）\n') in section
    shaped, _ = worker.plan_stage.draft_plan({"plan": plan(CODE)})
    assert "xhs.direct_plan" in worker.plan_stage.layout(shaped)["actions"]
    draft = {"platform_action": named(), "attachments_to_send": []}             # (either shape is the plan's 口令)
    assert worker.plan_stage.enforce(draft, None, shaped)[1] == "" and draft["platform_action"] == named()
    assert worker.plan_stage.draft_block(shaped) == worker.plan_stage.draft_block(shaped, named=False)
    assert worker.plan_stage.IN_CODE_NAMED.format(what=CODE["args"]["what"]) in worker.plan_stage.draft_block(shaped,
                                                                                                          named=True)


# ── the Mac's own Python 3.9 ──────────────────────────────────────────────────────────────────────────────────

def test_the_named_check_runs_on_the_macs_own_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    cat = tmp_path / "cat.json"
    cat.write_text(json.dumps(named_catalog(), ensure_ascii=False), encoding="utf-8")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, json, sys\n"
        f"spec = importlib.util.spec_from_file_location('w', {str(ROOT / 'tools/claude_relay/worker.py')!a})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        f"cat = json.load(open({str(cat)!a}, encoding='utf-8'))\n"
        f"ctx = w.draft_context.Context('', {{}}, {{'photos': []}}, {{}}, confirmed=[{CODE_B!a}])\n"
        f"resolved = {{{STYLE!a}: ({XHS_ITEM!a}, [({XHS_SKU!a}, {CODE_A!a}), "
        f"('64f1a2b3c4d5e6f7a8b9c0d3', {CODE_B!a})]), {CODE_C!a}: ({XHS_ITEM2!a}, [({XHS_SKU2!a}, {CODE_C!a})])}}\n"
        "action, codes = w.draft_context.named_order(resolved, ctx)\n"
        f"assert codes == {{{STYLE!a}: {CODE_B!a}, {CODE_C!a}: {CODE_C!a}}}, codes\n"
        "assert action['shop'] == 'xhs' and len(action['items']) == 2\n"
        f"said = '[12-03 10:05] \\u8fd9\\u6b3e ' + {CODE_A.lower()!a}\n"
        f"assert w.typed_styles([{STYLE!a}], said, {{{STYLE!a}: {XHS_ITEM!a}}}, cat) == [{STYLE!a}]\n"
        f"assert w.typed_styles([{STYLE!a}], said) == []\n"
        f"assert w.typed_styles([{STYLE!a}], '[12-03 10:05] ' + {STYLE!a} + '9Z-F') == []\n"
        f"shaped, _ = w.plan_stage.draft_plan({ {'plan': plan(CODE)} !a})\n"
        "assert w.plan_stage.IN_CODE_NAMED.format(what='x')[:5] in w.plan_stage.draft_block(shaped, named=True)\n"
        "assert w.prm_schema(named=True)['properties']['platform_action'] is w.platforms.NAMED_ACTION_SCHEMA\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home")}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")

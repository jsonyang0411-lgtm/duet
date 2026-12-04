"""The worker's side of two fixes of 2026-12-04 (tools/claude_relay/plan_stage.py, worker.py):

1. 大脑定了、草稿没带：worker 照大脑定的补上.  The brain decided return_order, the drafting model wrote only 「收到」 and no
   jst.return_order: before, one reason line (``LACK``) and no 退样单 ever.  Now ``plan_stage.enforce`` with ``facts``
   (``worker.fill_facts``) builds the action from the plan's waybills that are really in her live lines and her ONE
   trusted platform id (``fill_return``), and the draft carries it to the existing preview and the operator's 「执行」;
   when it cannot, the reason says exactly what is missing.  (The 口令 and the 货盘 the same day:
   tests/test_prm_plan_fill_worker.py.)
2. 她撤回的那一句.  A job of a deal whose creator took a message back carries ``meta.recall`` (the bot's
   src/prm/recall_drop.py): one prompt line a recall, and in code a 退样单 never carries a waybill of the line taken
   back, nor, when the bot could not tell which line it was, one she did not send after the recall.

Every name, number, id and waybill is made up.
"""

import json
import os
import subprocess
import time
from types import SimpleNamespace

import pytest

from test_prm_worker import CREATOR, bot, creator_says, run_one, settings, worker, workspace  # noqa: F401
from test_prm_platform_worker import fake_claude, node  # noqa: F401
from test_prm_plan_on_worker import CODE, CODE_ACTION, HUOPAN, REASON, RETURN, SITE, _set_meta, answer, held, plan

from platform_fakes import JST_UID, RET_NO, RET_WAYBILL, catalog, jst_mine, ret_preview, ret_sample_row, rule
from src.prm import recall_drop
from src.prm import service as bot_service

A, B = "SF0000000000777", RET_WAYBILL          # the waybill taken back, the right one
ID = "dy_test_0042"
AT = time.mktime((2026, 12, 4, 17, 35, 20, 0, 0, -1))   # her recall
RETURN_AB = {"tool": "return_order", "args": {"waybills": [A, B]}, "why": "她那边发来寄回的运单号"}


def facts(*texts, ids=(ID,), recalls=()):
    return {"texts": list(texts), "ids": list(ids), "recalls": list(recalls)}


def known(waybills=(A,)):
    return {"at": AT, "known": True, "said": AT - 60, "waybills": list(waybills)}


def unknown():
    return {"at": AT, "known": False}


def fill(w, waybills, *texts, **kw):
    return w.plan_stage.fill_return({"tool": "return_order", "args": {"waybills": list(waybills)}, "why": ""},
                                    facts(*texts, **kw))


# ── both sides name the same things ─────────────────────────────────────────────────────────────────────────────

def test_the_names_and_the_waybill_rule_are_the_bots(worker):  # noqa: F811
    from src.prm import platforms
    assert worker.RECALL_KEY == worker.plan_stage.RECALL_KEY == recall_drop.META
    assert worker.plan_stage.BOSS_ASK_MARK == bot_service.BOSS_ASK_MARK
    for raw in ("SF0000000000777", "sf 0000-0000-0000-777", "ＳＦ０００００００００００７７７", "12345", "SF00000000000000000000000000000001",
                "〈手机1〉", True, 12345678, None):
        assert worker.plan_stage._waybill(raw) == platforms.return_waybill(raw), raw


# ── 1. return_order filled from the plan, checked against her lines ─────────────────────────────────────────────

def test_the_waybills_are_only_the_ones_in_her_live_lines(worker):  # noqa: F811
    raw, words = fill(worker, [A, B], f"[12-04 17:38] 〔她那边的人〕{B}")
    assert raw == {"action": "jst.return_order", "creator_platform_id": ID, "waybills": [B]}
    assert words == f"退样单是机器人照大脑定的补上的（运单号 {B}）；大脑说的 {A} 不在她没撤回的话里，没放进去"
    raw, _ = fill(worker, ["sf0000000000123"], "[12-04 17:38] 顺丰 SF 00000 00000 123，两顶")   # (as she typed it)
    assert raw["waybills"] == [B]


def test_a_number_only_the_brain_names_is_never_used(worker):  # noqa: F811
    raw, words = fill(worker, [A], f"[12-04 17:38] 寄回了 {B}")
    assert raw is None and words == f"大脑说的运单号 {A} 不在她没撤回的话里；请看她的消息，在聚水潭「退样管理」手动建"
    raw, words = fill(worker, [A], f"[12-04 17:38] 〔老板交代〕{A} 这个帮她登记一下")      # (a boss's line is not hers)
    assert raw is None and A in words


def test_with_a_recall_the_bot_could_not_place_only_what_she_sent_after_it_counts(worker):  # noqa: F811
    lines = f"[12-04 17:33] 〔她那边的人〕{A}\n[12-04 17:35] 〔她那边的人〕好的\n[12-04 17:38] 〔她那边的人〕{B}"
    raw, _ = fill(worker, [A, B], lines, recalls=[unknown()])
    assert raw["waybills"] == [B]
    raw, words = fill(worker, [A], lines, recalls=[unknown()])
    assert raw is None and A in words
    same_minute = f"[12-04 17:35] {B}"                                          # (at the recall's minute: may be it)
    assert fill(worker, [B], same_minute, recalls=[unknown()])[0] is None
    assert fill(worker, [B], same_minute)[0]["waybills"] == [B]                 # (no recall: as she said it)
    assert fill(worker, [A], lines, recalls=[known()])[0]["waybills"] == [A]  # (known: the bot took the line out itself)


def test_what_is_missing_is_said(worker):  # noqa: F811
    line = f"[12-04 17:38] {B}"
    assert fill(worker, [], line) == (None, "大脑没写运单号")
    assert fill(worker, ["不是单号"], line) == (None, "大脑没写运单号")
    assert fill(worker, [B], line, ids=()) == (None, f"不知道她的抖音号或小红书号；请在聚水潭「退样管理」按运单号 {B} 手动建")
    assert fill(worker, [B], line, ids=(ID, "xhs_test_9911")) == (
        None, f"她有 2 个号（尾号 0042、尾号 9911），不知道记在哪个；请在聚水潭「退样管理」按运单号 {B} 手动建")
    assert fill(worker, [B], line, ids=(ID, ID.upper()))[0]["creator_platform_id"] == ID     # (one, any case)


def test_her_trusted_ids_never_a_uid_nor_one_she_only_typed(worker):  # noqa: F811
    meta = {"creator": {"douyin_ids": [ID], "uid": "9900000000001"},
            "card_accounts": [{"platform": "dy", "no": ID.upper(), "state": "confirmed"},
                              {"platform": "xhs", "no": "xhs_heard_1", "state": "heard"},
                              {"platform": "xhs", "no": "xhs_conflict_1", "state": "checked", "conflict": True}],
            "account_find": {"typed": [{"kind": "xhs", "no": "xhs_typed_1"}]}}
    assert worker.return_ids(meta) == [ID]
    meta["account_find"]["found"] = [{"kind": "xhs", "no": "xhs_found_1", "uid": "5f0000000000000000000001"}]
    assert worker.return_ids(meta) == [ID, "xhs_found_1"]
    assert worker.return_ids({}) == []


def test_enforce_fills_return_order_and_says_what_the_others_lack(worker):  # noqa: F811
    shaped, _ = worker.plan_stage.draft_plan({"plan": plan(RETURN_AB)})
    draft = answer(reply_draft="收到")
    _, reason, done = worker.plan_stage.enforce(draft, None, shaped, facts=facts(f"[12-04 17:38] {B}"))
    assert draft["platform_action"] == {"action": "jst.return_order", "creator_platform_id": ID, "waybills": [B]}
    assert reason == REASON + f"退样单是机器人照大脑定的补上的（运单号 {B}）；大脑说的 {A} 不在她没撤回的话里，没放进去"
    assert done == ["filled jst.return_order"]
    # nothing to fill it with: the notice says what is missing
    draft = answer(reply_draft="收到")
    _, reason, done = worker.plan_stage.enforce(draft, None, shaped, facts=facts(f"[12-04 17:38] {B}", ids=()))
    assert "platform_action" not in draft and done == ["lacks jst.return_order (not filled)"]
    assert reason == REASON + f"大脑要建退样单，草稿里没有，没能自己补上：不知道她的抖音号或小红书号；请在聚水潭「退样管理」按运单号 {B} 手动建"
    # without facts (an older caller): the reason lines as before, nothing made up
    for tool, lack in ((RETURN, "大脑要建退样单，草稿里没有"), (CODE, "大脑要发小红书口令，草稿里没有")):
        draft, _, reason, done = held(worker, plan(tool), answer())
        assert reason == REASON + lack and "platform_action" not in draft
    # the other kinds (the same day, tests/test_prm_plan_fill_worker.py): with facts that hold nothing to fill them
    # from, each notice says what is missing; the 选款链接 the bot does not send itself: as before
    assert worker.plan_stage.FILL_ON == ("return_order", "xhs_code", "huopan")
    for tool, lack, missing in ((CODE, "大脑要发小红书口令，草稿里没有，没能自己补上：不知道她确认过的小红书号；"
                                       "请发「建链接 名字 小红书」（机器人会照寄样单、达人名单、资料卡去找）",
                                 "lacks xhs.direct_plan (not filled)"),
                                (HUOPAN, "大脑要发货盘，草稿里没附，没能自己补上：这台电脑的 assets/ 里没有货盘图"
                                         "（文件名带「货盘」的图片）", "lacks huopan (not filled)"),
                                (SITE, "大脑要发选款链接，草稿发不了：请在控制台点「发选款链接」", "lacks site_link")):
        shaped_other, _ = worker.plan_stage.draft_plan({"plan": plan(tool)})
        draft = answer()
        _, reason, done = worker.plan_stage.enforce(draft, None, shaped_other, facts=facts(f"[12-04 17:38] {B}"))
        assert reason == REASON + lack and done == [missing] and "platform_action" not in draft


def test_one_action_a_draft_a_code_the_draft_carries_leaves_the_return_to_a_person(worker):  # noqa: F811
    shaped, _ = worker.plan_stage.draft_plan({"plan": plan(CODE, RETURN_AB)})
    draft = answer(platform_action=dict(CODE_ACTION))
    _, reason, done = worker.plan_stage.enforce(draft, None, shaped, facts=facts(f"[12-04 17:38] {B}"))
    assert draft["platform_action"] == CODE_ACTION
    assert reason == REASON + "大脑要建退样单，草稿里没有，没能自己补上：草稿已经带了小红书口令，一份草稿只能带一个平台动作"


def test_a_plan_not_sure_fills_nothing(worker):  # noqa: F811
    for p in (plan(RETURN_AB, sure="low"), plan(RETURN_AB, ask="先问老板寄回地址")):
        shaped, _ = worker.plan_stage.draft_plan({"plan": p})
        draft = answer()
        worker.plan_stage.enforce(draft, None, shaped, facts=facts(f"[12-04 17:38] {B}"))
        assert "platform_action" not in draft


# ── 2. her recall: the prompt line and the guard in code ─────────────────────────────────────────────────────────

def test_the_prompt_says_what_was_taken_back_and_without_the_key_is_as_before(worker):  # noqa: F811
    job = {"id": 3, "text": f"[12-04 17:38] {B}", "meta": {"party_id": 1, "deal_id": 1, "name": "小美"}}
    before = worker.prm_prompt(job, 1, "小美", "deals/1.md", [], [])
    assert "撤回" not in before
    job["meta"]["recall"] = [known(), unknown()]
    rows = worker.prm_prompt(job, 1, "小美", "deals/1.md", [], []).split("\n")
    known_line = ("她 12-04 17:35 撤回了一条消息（她 12-04 17:34 发的那一句）：机器人已经把那一句从她的话里拿掉了，不算她说过的话，"
                  f"不要照它回、也不要照它办事；里面的运单号 {A} 不能用，除非她后来又发了一次；案卷里要是记了那一句说的事，改掉。")
    unknown_line = ("她 12-04 17:35 撤回了一条消息，机器人认不出撤回的是哪一句：这之前她（她那边的人）发的运单号、平台号、地址、电话都先不要当真，"
                    "不要照着填平台动作（jst.return_order 只用她撤回以后又发的单号）；拿不准就 needs_attention 设为 true，"
                    "reason 写清楚。")
    assert rows.count(known_line) == 1 and rows.count(unknown_line) == 1
    assert rows.index(unknown_line) < rows.index("<creator_message>")
    assert [r for r in rows if r not in (known_line, unknown_line)] == before.split("\n")
    for odd in ([{"at": "x", "known": True}], [{"at": AT}], "known", [None], {"at": AT, "known": True}):
        job["meta"]["recall"] = odd
        assert worker.prm_prompt(job, 1, "小美", "deals/1.md", [], []) == before, odd


def test_the_state_line_of_the_brain(worker):  # noqa: F811
    rows = worker.plan_stage.state_lines({"recall": [known(), unknown()]}, now=AT + 300)
    assert rows[1:] == [f"她 12-04 17:35 撤回了一条消息（她 12-04 17:34 发的那一句）：机器人已经把那一句从她的话里拿掉了，不算她说过的话"
                        f"；里面的运单号 {A} 不能用，除非她后来又发了一次",
                        "她 12-04 17:35 撤回了一条消息，机器人认不出撤回的是哪一句：这之前她（她那边）发的运单号、平台号、地址先不要当真，"
                        "退样单只用她撤回以后又发的单号；拿不准就 sure 写 low"]
    assert worker.plan_stage.state_lines({}, now=AT) == [worker.plan_stage.now_line(AT)]


def test_a_return_the_model_wrote_never_carries_a_waybill_taken_back(worker):  # noqa: F811
    job = {"id": 3, "text": f"[12-04 17:38] 〔她那边的人〕{B}", "meta": {"recall": [known()]}}
    draft = answer(platform_action={"action": "jst.return_order", "creator_platform_id": ID, "waybills": [A, B]})
    said = worker.recall_guard(draft, job)
    assert draft["platform_action"]["waybills"] == [B]
    assert said == f"退样单去掉了运单号 {A}（她撤回的，或撤回前发的、后来没再发）"
    draft = answer(platform_action={"action": "jst.return_order", "creator_platform_id": ID, "waybills": [A]})
    assert worker.recall_guard(draft, job) == f"去掉了退样单：运单号 {A} 是她撤回的，或撤回前发的、后来没再发"
    assert "platform_action" not in draft
    # she sent it again: it stays; no recall: nothing is looked at
    again = {"id": 3, "text": f"[12-04 17:38] {A}", "meta": {"recall": [known()]}}
    draft = answer(platform_action={"action": "jst.return_order", "creator_platform_id": ID, "waybills": [A]})
    assert worker.recall_guard(draft, again) == "" and draft["platform_action"]["waybills"] == [A]
    draft = answer(platform_action={"action": "jst.return_order", "creator_platform_id": ID, "waybills": [A]})
    assert worker.recall_guard(draft, {"id": 3, "text": "", "meta": {}}) == ""
    # a recall it could not place: only what she sent after it; a follow-up handed to the model counts
    lines = {"id": 3, "text": f"[12-04 17:33] {A}", "meta": {"recall": [unknown()]}}
    draft = answer(platform_action={"action": "jst.return_order", "creator_platform_id": ID, "waybills": [A]})
    assert worker.recall_guard(draft, lines).startswith("去掉了退样单")
    draft = answer(platform_action={"action": "jst.return_order", "creator_platform_id": ID, "waybills": [B]})
    assert worker.recall_guard(draft, lines, told=[f"[12-04 17:38] {B}"]) == ""


# ── end to end: the real case's second draft ────────────────────────────────────────────────────────────────────

@pytest.fixture
def pc(bot, fake_claude, node, tmp_path, workspace, worker, monkeypatch):   # noqa: F811
    monkeypatch.setattr(worker.platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    (workspace / "kb" / "products.json").write_text(json.dumps(catalog(), ensure_ascii=False), encoding="utf-8")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), **node.settings(jst_expect_uid=JST_UID))
    node.rules([rule(["samples", "--mine"], jst_mine(ret_sample_row())),
                rule(["return-create"], ret_preview(), execute=False)])
    fake_claude.answers(**answer(reply_draft="收到", intent="寄回样品", message_kind="other",
                                 reason=f"她那边的人发来退回运单号 {A}、{B}"))
    return SimpleNamespace(settings=s, node=node, claude=fake_claude)


def test_the_brains_return_is_filled_with_her_live_waybill_and_waits_for_execute(worker, bot, pc):  # noqa: F811
    """Draft #2 of the real case: her lines have B only (the bot took A out), the job says A was taken back, the brain
    still names A and B, the model writes 「收到」 and no action.  The worker fills jst.return_order with B, the preview
    runs read-only, the draft waits for the operator's 「执行」; nothing is executed."""
    job_id = creator_says(bot, f"〔她那边的人〕{B}")
    _set_meta(bot, job_id, plan=plan(RETURN_AB, read="她那边发来寄回的运单号", reply="收到"),
              recall=[known()], creator={"douyin_ids": [RET_NO]})
    run_one(worker, bot, pc.settings)
    [packet] = bot.prm.store.packets()
    assert packet["status"] == "pending" and packet["tool"] == "jst.return_order" and packet["needs_attention"]
    assert packet["platform"]["preview"]["verdict"] == "ready", packet["platform"]
    assert packet["platform"]["action"]["waybills"] == [B] and packet["platform"]["action"]["creator_platform_id"] == RET_NO
    assert A not in json.dumps(packet["platform"], ensure_ascii=False)
    assert not any("--execute" in c["argv"] for c in pc.node.calls())          # (only the operator's 「执行」 runs it)
    [made] = [c["argv"] for c in pc.node.calls() if "return-create" in c["argv"]]
    assert f"--lid={B}" in made and not any(A in a for a in made)
    assert packet["reason"].startswith(REASON + f"退样单是机器人照大脑定的补上的（运单号 {B}）；大脑说的 {A} 不在")
    [call] = pc.claude.calls()
    assert "撤回了一条消息" in call["prompt"]


def test_the_filled_return_can_be_executed_from_the_admins_wechat(worker, bot, pc):  # noqa: F811
    """The operator approves in WeChat: the reason stays short enough for its notification to offer 「执行」."""
    job_id = creator_says(bot, f"〔她那边的人〕寄回了 {B}，两顶")
    _set_meta(bot, job_id, plan=plan(RETURN, read="她那边发来寄回的运单号", reply="收到"), creator={"douyin_ids": [RET_NO]})
    run_one(worker, bot, pc.settings)
    [packet] = bot.prm.store.packets()
    assert packet["tool"] == "jst.return_order" and packet["platform"]["preview"]["verdict"] == "ready"
    assert bot.prm.wechat_review._reason_cut(packet) is False, packet["reason"]


def test_a_waybill_another_return_draft_has_already_is_flagged(worker, bot, pc):  # noqa: F811
    """Never a second 退样单 unchecked: the CLI refuses one once it is made; a draft of the same waybill while the first
    waits or is being made says so."""
    for n in (1, 2):
        job_id = creator_says(bot, f"〔她那边的人〕{B}")
        _set_meta(bot, job_id, plan=plan(RETURN_AB, read="她那边发来寄回的运单号", reply="收到"),
                  creator={"douyin_ids": [RET_NO]})
        run_one(worker, bot, pc.settings)
        if n == 1:
            [first] = bot.prm.store.packets()
            assert "已经在退样单草稿" not in first["reason"]
            assert bot.prm.store.move(first["id"], ("pending",), "approved")      # (approved, its execution to come)
    second = bot.prm.store.packets()[0]
    assert second["id"] != first["id"] and second["tool"] == "jst.return_order"
    assert f"运单号 {B} 已经在退样单草稿 #{first['id']} 里（批准了）：同一个运单号不要再建一张，先核对" in second["reason"]


def test_with_nothing_to_fill_it_from_the_draft_waits_and_says_what_is_missing(worker, bot, pc):  # noqa: F811
    job_id = creator_says(bot, f"〔她那边的人〕{B}")
    _set_meta(bot, job_id, plan=plan(RETURN_AB, read="她那边发来寄回的运单号", reply="收到"), recall=[known()])
    run_one(worker, bot, pc.settings)
    [packet] = bot.prm.store.packets()
    assert packet["status"] == "pending" and packet["needs_attention"] and packet["tool"] == "message.send"
    assert "不知道她的抖音号或小红书号" in packet["reason"] and B in packet["reason"]
    assert pc.node.calls() == []


# ── the Mac's own Python 3.9 ────────────────────────────────────────────────────────────────────────────────────

def test_the_filler_runs_on_the_macs_own_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, "..", "tools", "claude_relay", "plan_stage.py")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, json, sys\n"
        f"spec = importlib.util.spec_from_file_location('p', {path!a})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"facts = {{'texts': [{f'[12-04 17:33] {A}' + chr(10) + f'[12-04 17:38] {B}'!a}], 'ids': ['{ID}'],"
        f" 'recalls': p.recalls_of({{'recall': [{{'at': {AT}, 'known': False}}]}})}}\n"
        f"raw, words = p.fill_return({{'tool': 'return_order', 'args': {{'waybills': ['{A}', '{B}']}}, 'why': ''}}, facts)\n"
        "print(json.dumps(raw))\n", encoding="ascii")
    out = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    assert json.loads(out.stdout) == {"action": "jst.return_order", "creator_platform_id": ID, "waybills": [B]}

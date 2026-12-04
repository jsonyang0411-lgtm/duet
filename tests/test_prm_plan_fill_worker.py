"""大脑定了、草稿没带：worker 照大脑定的补上 (2026-12-04), the other kinds after the 退样单 (937888a,
tests/test_prm_recall_return_worker.py): tools/claude_relay/plan_stage.py ``fill_code`` / ``fill_huopan`` / ``later``,
worker.py ``code_ids`` / ``huopan_files`` / ``cards_lack`` / ``fill_facts``.

The owner's rule: a brain decision is carried out by a system path (the action built from the decision and facts the
worker can check, shown for the approval its kind already needs), never a notice line; a notice only when it cannot be
filled safely, and then it says exactly what is missing.
- 小红书口令: xhs.direct_plan's 口令 shape for her ONE trusted 小红书号 (her card's confirmed / checked, an admin's confirmed
  find); its reply says {口令}; the existing preview picks her samples' products; nothing runs before 「执行」.
- 货盘: the 货盘 pictures on this computer (pictures under assets/ named 「…货盘…」), attached as the draft's own.
- 直播手卡 / 选款链接: each needs a job of its own; the bot does it once the draft is handled when the plan says ``later``
  (tests/test_prm_plan_later.py): the draft says nothing then; a 手卡 this job cannot make says why.
Every name, number, id and file is made up.
"""

import json
import os
import subprocess

import pytest

from test_prm_worker import CREATOR, bot, creator_says, run_one, settings, worker, workspace  # noqa: F401
from test_prm_platform_worker import fake_claude, node  # noqa: F401
from test_prm_plan_on_worker import CARDS, CODE, CODE_ACTION, HUOPAN, REASON, RETURN, SITE, _set_meta, answer, plan
from test_prm_xhs_plan_worker import xmac  # noqa: F401

from platform_fakes import XHS_INVITE, XHS_NO
from src.prm import platforms
from src.prm import plan as bot_plan

XNO = "xm_test_0042"
PIC = "assets/货盘/测试秋冬货盘.jpg"
FILLED_CODE = "小红书口令是机器人照大脑定的补上的（她寄样拿到的款，小红书号尾号 0042）"
CODE_NO_ID = "不知道她确认过的小红书号；请发「建链接 名字 小红书」（机器人会照寄样单、达人名单、资料卡去找）"


def facts(xhs=(XNO,), huopan=(PIC,), cards_why="", **more):
    return {"texts": [], "ids": [], "recalls": [], "xhs_ids": list(xhs), "huopan": list(huopan),
            "cards_why": cards_why, **more}


def held(w, p, draft, cards=None, **kw):
    """``plan_stage.enforce`` with facts on a copy of ``draft``: ``(draft, cards, reason, done)``."""
    shaped, why = w.plan_stage.draft_plan({"plan": p})
    assert shaped is not None, why
    draft = json.loads(json.dumps(draft, ensure_ascii=False))
    cards, reason, done = w.plan_stage.enforce(draft, cards, shaped, facts=facts(**kw))
    return draft, cards, reason, done


# ── both sides name the same things ─────────────────────────────────────────────────────────────────────────────

def test_the_names_are_the_bots(worker):  # noqa: F811
    p = worker.plan_stage
    assert p.FILL_ON == ("return_order", "xhs_code", "huopan")
    assert p.CODE_MARK == platforms.CODE and "{款数}" in p.CODE_REPLY and platforms.COUNT in p.CODE_REPLY
    assert platforms.reply_problems(p.CODE_REPLY, CODE_ACTION) == []          # (the bot takes the reply as it is)
    assert p.DRAFT_LATER_KEY == bot_plan.LATER_KEY and p.LATER == bot_plan.LATER
    from src.prm import result
    assert p.ANSWER_LATER_V == result.PLAN_LATER_V and worker.PLAN_ANSWER_KEY == "plan"
    assert p.HUOPAN_MARK == "货盘" and worker.CARDS_OFF_BOT == "机器人没打开手卡（Windows 的 PRM_HANDCARDS）"


# ── 小红书口令 ─────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_code_is_filled_for_her_one_trusted_number_and_its_reply_says_the_code(worker):  # noqa: F811
    draft, _, reason, done = held(worker, plan(CODE), answer(reply_draft="好的老师，我这边去开一下～"))
    assert draft["platform_action"] == {"action": "xhs.direct_plan", "creator_platform_id": XNO, "items_from": "samples"}
    # (review 2026-12-04 L3: the model's words stay, the 口令 sentence after them, its own message)
    assert draft["reply_draft"] == "好的老师，我这边去开一下～\n\n老师，口令是 {口令}，{款数} 款都加进去了～"
    assert reason == REASON + FILLED_CODE + "；回复后面加了报口令的那一句" and done == ["filled xhs.direct_plan"]
    assert platforms.reply_problems(draft["reply_draft"], CODE_ACTION) == []
    # an empty reply: the sentence alone
    draft, _, reason, _ = held(worker, plan(CODE), answer(reply_draft=""))
    assert draft["reply_draft"] == "老师，口令是 {口令}，{款数} 款都加进去了～"
    assert reason == REASON + FILLED_CODE + "；回复换成了报口令的那一句"
    # a reply that says the code already stays as it is
    draft, _, reason, _ = held(worker, plan(CODE), answer(reply_draft="老师口令 {口令} 发您啦"))
    assert draft["reply_draft"] == "老师口令 {口令} 发您啦" and reason == REASON + FILLED_CODE


def test_review_l3_a_plan_naming_styles_never_gets_her_samples_code(worker):  # noqa: F811
    """Review 2026-12-04 (L3): the plan's ``what`` names styles of her own choosing (a code, her picture's, ones she
    bought): the samples-shaped 口令 would carry other products; nothing is filled, the line says what a person sends."""
    p = worker.plan_stage
    for what in ("A7260727099 黑色那款", "她截图里的那两款", "她自己买的贝雷帽", "点名的三款", "她自己拍的那两款",
                 "这几款（她发的图）", "编码 A7 开头那几个"):
        named = {**CODE, "args": {"what": what}}
        draft, _, reason, done = held(worker, plan(named), answer(reply_draft="好的老师～"))
        assert "platform_action" not in draft and draft["reply_draft"] == "好的老师～", what
        assert reason == REASON + f"大脑要发点名的小红书口令（{what}）：请发「建链接 名字 编码… 小红书」", what
        assert done == ["lacks xhs.direct_plan (named)"]
    # (review of the review 2026-12-04: named only on positive evidence; any other wording is her samples')
    for what in ("", "她拿到的四款", "寄样的那几款", "她收到的样品", "续口令", "她要口令", "口令搜不到了", "全部款",
                 "之前那个口令过期了", "贝雷帽和渔夫帽", "这几款"):
        assert p.named_what(what) is False, what
        draft, _, _, _ = held(worker, plan({**CODE, "args": {"what": what}}), answer())
        assert draft["platform_action"]["items_from"] == "samples", what


def test_without_one_trusted_number_the_notice_says_what_is_missing(worker):  # noqa: F811
    lack = "大脑要发小红书口令，草稿里没有，没能自己补上："
    for xhs in ((), ("5f0000000000000000000abc",)):                          # (none; a userId is no 小红书号)
        draft, _, reason, done = held(worker, plan(CODE), answer(), xhs=xhs)
        assert "platform_action" not in draft and reason == REASON + lack + CODE_NO_ID
        assert done == ["lacks xhs.direct_plan (not filled)"] and draft["reply_draft"] == answer()["reply_draft"]
    draft, _, reason, _ = held(worker, plan(CODE), answer(), xhs=(XNO, "xm_test_9911", XNO.upper()))
    assert "platform_action" not in draft
    assert reason == REASON + lack + "她有 2 个小红书号（尾号 0042、尾号 9911），不知道用哪个；定了以后发「建链接 名字 小红书」"


def test_a_code_the_draft_carries_is_left_as_it_is_and_never_doubled(worker):  # noqa: F811
    for action in (CODE_ACTION, {**CODE_ACTION, "items_from": "named", "styles": ["A7000000001"]}):
        draft, _, reason, done = held(worker, plan(CODE), answer(platform_action=action, reply_draft="口令 {口令}"))
        assert draft["platform_action"] == action and reason == "" and done == []
    # another action of the plan there already: one action a draft
    draft, _, reason, _ = held(worker, plan(RETURN, CODE), answer(platform_action={
        "action": "jst.return_order", "creator_platform_id": "dy_test_0042", "waybills": ["SF0000000000123"]}))
    assert draft["platform_action"]["action"] == "jst.return_order"
    assert reason == REASON + "大脑要发小红书口令，草稿里没有，没能自己补上：草稿已经带了退样单，一份草稿只能带一个平台动作"


def test_a_plan_not_sure_or_asking_first_fills_nothing(worker):  # noqa: F811
    for p in (plan(CODE, sure="low"), plan(CODE, HUOPAN, ask="要不要给她口令")):
        draft, _, _, done = held(worker, p, answer())
        assert "platform_action" not in draft and draft["attachments_to_send"] == [] and done == []


def test_her_trusted_xhs_numbers_never_a_heard_one_a_typed_one_a_userid_or_a_bosss(worker):  # noqa: F811
    meta = {"card_accounts": [{"platform": "xhs", "no": XNO, "state": "confirmed"},
                              {"platform": "xhs", "no": XNO.upper(), "state": "checked"},
                              {"platform": "xhs", "no": "xm_heard_01", "state": "heard"},
                              {"platform": "xhs", "no": "xm_conflict_1", "state": "checked", "conflict": True},
                              {"platform": "dy", "no": "dy_test_0042", "state": "confirmed"},
                              {"platform": "xhs", "no": "5f0000000000000000000abc", "state": "confirmed"}],
            "account_find": {"typed": [{"kind": "xhs", "no": "xm_typed_01"}],
                             "found": [{"kind": "xhs", "no": "xm_found_01"}, {"kind": "douyin", "no": "dy_found_01"}]},
            "premise_accounts": [{"kind": "xhs", "no": "xm_boss_01"}], "creator": {"douyin_ids": ["dy_test_0042"]}}
    assert worker.code_ids(meta) == [XNO, "xm_found_01"]
    assert worker.code_ids({}) == [] and worker.code_ids(None) == []


# ── 货盘 ────────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_huopan_pictures_on_this_computer_are_attached(worker):  # noqa: F811
    draft, _, reason, done = held(worker, plan(HUOPAN), answer(reply_draft="老师，您看看喜欢哪几款～",
                                                               attachments_to_send=["assets/brief.txt"]))
    assert draft["attachments_to_send"] == ["assets/brief.txt", PIC]
    assert reason == REASON + "货盘是机器人照大脑定的补上的（测试秋冬货盘.jpg）" and done == ["filled huopan"]
    # the draft's own 货盘: left as it is
    draft, _, reason, done = held(worker, plan(HUOPAN), answer(attachments_to_send=["assets/货盘/别的货盘.jpg"]))
    assert draft["attachments_to_send"] == ["assets/货盘/别的货盘.jpg"] and reason == "" and done == []
    # nothing on this computer, or more than it can choose from: the notice says so
    lack = "大脑要发货盘，草稿里没附，没能自己补上："
    assert held(worker, plan(HUOPAN), answer(), huopan=())[2] == REASON + lack + "这台电脑的 assets/ 里没有货盘图（文件名带「货盘」的图片）"
    many = [f"assets/货盘/货盘-{n}.jpg" for n in range(4)]
    draft, _, reason, _ = held(worker, plan(HUOPAN), answer(), huopan=many)
    assert draft["attachments_to_send"] == [] and reason == REASON + lack + "assets/ 里有 4 张文件名带「货盘」的图片，不知道发哪几张"
    # a send_assets naming none is never filled (which one is not known)
    assert held(worker, plan({"tool": "send_assets", "args": {}, "why": ""}), answer())[2] == (
        REASON + "大脑要发货盘、直播手卡或选款链接，草稿里一样都没有")


def test_the_huopan_files_are_the_pictures_named_so_inside_assets(worker, workspace, tmp_path):  # noqa: F811
    folder = workspace / "assets" / "货盘"
    folder.mkdir()
    for name in ("测试秋冬货盘.jpg", "测试秋冬货盘.xlsx", "测试秋冬上新.jpg", "动图货盘.gif"):
        (folder / name).write_bytes(b"\xff\xd8\xff" + b"0" * 16)
    (workspace / "assets" / "products").mkdir()
    (workspace / "assets" / "products" / "dy-3700000000000000001.jpg").write_bytes(b"\xff\xd8\xff")
    (tmp_path / "外面的货盘.jpg").write_bytes(b"\xff\xd8\xff")
    (workspace / "assets" / "链接货盘.jpg").symlink_to(tmp_path / "外面的货盘.jpg")      # (a link out: never)
    assert worker.huopan_files(workspace) == [PIC]
    assert worker.huopan_files(None) == [] and worker.huopan_files(tmp_path / "nowhere") == []
    assert worker.huopan_choice(workspace) == ([PIC], "")                    # (the only one: the kb names none)


def test_review_l2_the_kbs_huopan_first_and_never_an_old_one_beside_it(worker, workspace):  # noqa: F811
    """Review 2026-12-04 (L2): an old 货盘 kept beside the current one was attached too (any picture named 「…货盘…」, up
    to 3).  Now the picture the kb names; the kb naming none, the name rule only when ONE picture has it."""
    folder = workspace / "assets" / "货盘"
    folder.mkdir()
    for name in ("测试秋冬货盘.jpg", "测试秋冬货盘-旧版.jpg", "测试秋冬上新.jpg"):
        (folder / name).write_bytes(b"\xff\xd8\xff" + b"0" * 16)
    old = "assets/货盘/测试秋冬货盘-旧版.jpg"
    # the kb names none: two pictures by the name rule, which one is not known: nothing attached, the notice says so
    facts_now = worker.fill_facts({"meta": {}, "text": ""}, (), workspace)
    assert facts_now["huopan"] == [] and old not in facts_now["huopan"]
    many = worker.huopan_choice(workspace)
    assert many == ([], "assets/ 里有 2 张文件名带「货盘」的图片，不知道发哪几张")
    draft, _, reason, _ = held(worker, plan(HUOPAN), answer(), huopan=many[0], huopan_why=many[1])
    assert draft["attachments_to_send"] == [] and reason.endswith("不知道发哪几张")
    # the kb names the current one: that one only
    (workspace / "kb" / "货盘.md").write_text(
        "## 货盘\n\n发货盘时附 `assets/货盘/测试秋冬货盘.jpg`，上新图是 `assets/货盘/测试秋冬上新.jpg`。\n", encoding="utf-8")
    assert worker.huopan_choice(workspace) == ([PIC], "")
    facts_now = worker.fill_facts({"meta": {}, "text": ""}, (), workspace)
    assert facts_now["huopan"] == [PIC] and old not in facts_now["huopan"]
    draft, _, reason, _ = held(worker, plan(HUOPAN), answer(), huopan=[PIC])
    assert draft["attachments_to_send"] == [PIC]
    # the kb's is not on this computer: nothing attached (never the other one), the notice names it
    (workspace / "kb" / "货盘.md").write_text("货盘图：`assets/货盘/测试冬季货盘.jpg`\n", encoding="utf-8")
    assert worker.huopan_choice(workspace) == ([], "kb 里写的货盘图（测试冬季货盘.jpg）不在这台电脑的 assets/ 里")


# ── 直播手卡 / 选款链接: the bot's own jobs ──────────────────────────────────────────────────────────────────────

def test_a_kind_the_bot_does_later_is_said_nowhere_and_the_block_says_who_sends_the_link(worker):  # noqa: F811
    later = {**plan(SITE), "later": ["site_link"]}
    shaped, _ = worker.plan_stage.draft_plan({"plan": later})
    assert shaped["later"] == ["site_link"]
    block = worker.plan_stage.draft_block(shaped)
    assert worker.plan_stage.IN_SITE_LATER in block and worker.plan_stage.IN_SITE not in block
    assert held(worker, later, answer()) [2:] == ("", ["later site_link"])
    # without the bot's word: as before
    assert worker.plan_stage.draft_plan({"plan": plan(SITE)})[0].get("later") is None
    assert held(worker, plan(SITE), answer())[2] == REASON + "大脑要发选款链接，草稿发不了：请在控制台点「发选款链接」"
    for odd in ("site_link", ["nope"], {"site_link": 1}, None):
        assert "later" not in worker.plan_stage.draft_plan({"plan": {**plan(SITE), "later": odd}})[0]
    # 手卡: the job offers them and the draft made none: the bot's 「做手卡」 does it later; this job cannot make
    # cards: it says why, later or not
    cards = {**plan(CARDS), "later": ["handcards"]}
    assert held(worker, cards, answer())[2:] == ("", ["later handcards"])
    why = "这台 Mac 做不了手卡：没有 handcards.json"
    for p in (cards, plan(CARDS)):
        assert held(worker, p, answer(), cards_why=why)[2] == REASON + "大脑要发直播手卡，草稿里没做，没能自己补上：" + why
    assert held(worker, plan(CARDS), answer())[2] == REASON + "大脑要发直播手卡，草稿里没做"
    request = {"products": [{"item_id": "3700000000000000001"}]}
    assert held(worker, cards, answer(), cards=request)[1:] == (request, "", [])     # (made by the draft: as before)


def test_why_a_job_cannot_make_cards(worker):  # noqa: F811
    cfg = {"x": 1}
    assert worker.cards_lack({"handcards_ok": True}, cfg, "") == ""
    assert worker.cards_lack({"handcards": {"by": "plan", "items": []}}, cfg, "") == ""
    assert worker.cards_lack({}, cfg, "") == "机器人没打开手卡（Windows 的 PRM_HANDCARDS）"
    assert worker.cards_lack({"handcards_ok": True}, None, "没有 handcards.json") == worker.on_this_computer(
        "这台 Mac 做不了手卡：没有 handcards.json", "这台电脑做不了手卡：没有 handcards.json")


def test_the_brains_cards_job_says_so_in_its_prompt(worker):  # noqa: F811
    line = worker.handcards_line({"handcards": {"by": "plan", "items": []}}, [])
    assert line.startswith(worker.HANDCARDS_BY_PLAN + "：这一次没有达人的新消息")
    assert worker.handcards_line({"handcards": {"by": "console", "items": []}}, []).startswith("运营在控制台点了「做手卡」：")


# ── end to end: real relay and PRM service, fake claude, fake node ──────────────────────────────────────────────

def test_the_brains_code_is_filled_previewed_waits_for_execute_and_goes_out_with_the_code(worker, bot, xmac):  # noqa
    """The plan says xhs_code, the model wrote 「好的老师，我这边去开～」 and no action: the worker fills the 口令 for her
    card's 小红书号, the preview runs read-only, the draft waits; 「执行」 makes the plan once and her reply carries the
    code read back."""
    xmac.claude.answers(reply_draft="好的老师，我这边去开～", intent="要口令", slots={}, stage_proposal="",
                        message_kind="money", reason="她要口令")
    job_id = creator_says(bot, "老师 辛苦给一下口令吧～")
    _set_meta(bot, job_id, plan=plan(CODE, read="她要口令", reply="好的老师"),
              card_accounts=[{"platform": "xhs", "no": XHS_NO, "state": "confirmed", "from": "寄样单"}])
    run_one(worker, bot, xmac.settings)
    [packet] = bot.prm.store.packets()
    assert packet["status"] == "pending" and packet["tool"] == "xhs.direct_plan" and packet["needs_attention"]
    assert packet["platform"]["preview"]["verdict"] == "ready", packet["platform"]
    assert packet["platform"]["action"]["creator_platform_id"] == XHS_NO
    assert packet["text"] == "好的老师，我这边去开～\n\n老师，口令是 {口令}，{款数} 款都加进去了～"
    assert packet["reason"].startswith(REASON + f"小红书口令是机器人照大脑定的补上的（她寄样拿到的款，小红书号尾号 {XHS_NO[-4:]}）")
    assert not any("--execute" in c["argv"] for c in xmac.node.calls())     # (only the operator's 「执行」 runs it)
    assert bot.prm.wechat_review._reason_cut(packet) is False
    assert bot.prm.decide(packet["id"], "execute")["ok"]
    run_one(worker, bot, xmac.settings)
    assert len([c for c in xmac.node.calls() if "--execute" in c["argv"]]) == 1
    assert bot.prm.store.packet(packet["id"])["status"] == "approved"
    sent = []
    bot.prm._send = lambda chat, text: sent.append((chat, text)) or True
    bot.prm.send_approved()
    assert [t for _, t in sent] == [f"好的老师，我这边去开～\n\n老师，口令是 {XHS_INVITE}，2 款都加进去了～"]


def test_without_her_number_the_code_draft_says_what_is_missing_and_nothing_runs(worker, bot, xmac):  # noqa: F811
    xmac.claude.answers(reply_draft="好的老师，我确认下～", intent="要口令", slots={}, stage_proposal="",
                        message_kind="other", reason="她要口令")
    job_id = creator_says(bot, "老师 口令发我下")
    _set_meta(bot, job_id, plan=plan(CODE, read="她要口令"),
              card_accounts=[{"platform": "xhs", "no": XHS_NO, "state": "heard"}])
    run_one(worker, bot, xmac.settings)
    [packet] = bot.prm.store.packets()
    assert packet["tool"] == "message.send" and packet["needs_attention"] and not packet["platform"]
    assert packet["reason"].startswith(REASON + "大脑要发小红书口令，草稿里没有，没能自己补上：" + CODE_NO_ID)
    assert xmac.node.calls() == [] and packet["text"] == "好的老师，我确认下～"


def test_the_brains_huopan_is_attached_from_this_computer(worker, bot, fake_claude, tmp_path, workspace):  # noqa: F811
    folder = workspace / "assets" / "货盘"
    folder.mkdir()
    (folder / "测试秋冬货盘.jpg").write_bytes(b"\xff\xd8\xff\xe0" + b"0" * 64)
    (folder / "测试秋冬上新.jpg").write_bytes(b"\xff\xd8\xff\xe0" + b"1" * 64)
    (folder / "测试秋冬货盘.xlsx").write_bytes(b"PK" + b"0" * 64)
    fake_claude.answers(reply_draft="老师，您看看喜欢哪几款～", message_kind="material", intent="要货盘", slots={},
                        stage_proposal="", reason="她要货盘")
    job_id = creator_says(bot, "老师有货盘吗")
    _set_meta(bot, job_id, plan=plan(HUOPAN, read="她要看货盘", reply="老师，这是我们的货盘～"))
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    [packet] = bot.prm.store.packets()
    assert [a["name"] for a in packet["attachments"]] == ["测试秋冬货盘.jpg"] and packet["needs_attention"]
    assert packet["reason"].startswith(REASON + "货盘是机器人照大脑定的补上的（测试秋冬货盘.jpg）")
    assert bot.prm.decide(packet["id"], "send")["ok"]


def test_a_link_the_bot_sends_later_leaves_the_draft_as_any_other(worker, bot, fake_claude, tmp_path, workspace):  # noqa
    fake_claude.answers(reply_draft="好的老师～", message_kind="greeting", intent="要选款链接", slots={},
                        stage_proposal="", reason="kb")
    job_id = creator_says(bot, "老师有选款的链接吗")
    _set_meta(bot, job_id, plan={**plan(SITE, read="她要选款链接"), "later": ["site_link"]})
    run_one(worker, bot, settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace)))
    [call] = fake_claude.calls()
    assert worker.plan_stage.IN_SITE_LATER in call["prompt"]
    [packet] = bot.prm.store.packets()
    assert packet["needs_attention"] is False and packet["reason"] == "kb"
    assert packet["meta"][bot_plan.LATER_MARK] == 1          # (this worker reads ``later``: the bot owes it, L4)


# ── the Mac's own Python 3.9 ────────────────────────────────────────────────────────────────────────────────────

def test_the_fillers_run_on_the_macs_own_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    here = os.path.dirname(os.path.abspath(__file__))
    path = os.path.join(here, "..", "tools", "claude_relay", "plan_stage.py")
    script = tmp_path / "smoke.py"
    meta = {"plan": {**plan(CODE, HUOPAN, SITE), "later": ["site_link"]}}
    script.write_text(
        "import importlib.util, json\n"
        f"spec = importlib.util.spec_from_file_location('p', {path!a})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"shaped, why = p.draft_plan({meta!a})\n"
        f"draft = {answer(reply_draft='x')!a}\n"
        f"cards, reason, done = p.enforce(draft, None, shaped, facts={facts()!a})\n"
        "print(json.dumps([draft['platform_action'], draft['reply_draft'], draft['attachments_to_send'], done]))\n"
        f"print(json.dumps([p.named_what({'A7260727099'!a}), p.named_what({'她拿到的四款'!a}), p.code_reply('')[0]]))\n",
        encoding="ascii")
    out = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    first, second = out.stdout.strip().splitlines()
    assert json.loads(second) == [True, False, "老师，口令是 {口令}，{款数} 款都加进去了～"]
    assert json.loads(first) == [
        {"action": "xhs.direct_plan", "creator_platform_id": XNO, "items_from": "samples"},
        "x\n\n老师，口令是 {口令}，{款数} 款都加进去了～", [PIC],
        ["filled xhs.direct_plan", "filled huopan", "later site_link"]]

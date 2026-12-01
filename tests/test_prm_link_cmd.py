"""建链接 (2026-12-01, src/prm/link_cmd.py; 合作单指令 PRM_WECHAT_COMMANDS, src/prm/admin_commands.py): the admin types
「建链接 <达人> [编码 …] [抖音|小红书]」 in the admin's own chat and the bot asks for her 专属佣金 / 专属链接 (抖音) or her 口令
plan (小红书) as the chain asks for a step: a system-lane draft job the worker previews, the usual notice, nothing on a
platform before 「执行 N」, the chain going on after a verified 专属佣金 with its 专属链接.

The relay, the PRM service and the router as Bot.run wires them (test_prm_admin_commands' ``make``: the review's
``Desk``); the Mac's drafts and executions are written by hand the way the worker answers (test_prm_platform_flow's
``block`` / ``record``).  Every name, id, code and number is made up."""

import json

import pytest

from test_prm import ADMIN, CREATOR, Clock
from test_prm_admin_commands import admin_msg, at, make
from test_prm_platform_flow import CHANNEL, DESIGNATED, block, record
from test_prm_sample_sync import verified_order
from test_prm_wechat_review import head, notice_of, reply_draft

from platform_fakes import DY_ITEM, DY_LINK, DY_UID, JST_ORDER, XHS_GROUP, XHS_INVITE, XHS_NO
from src.prm import link_cmd as lc
from src.prm import admin_commands as ac
from src.prm.admin_commands import parse
from src.prm.service import LINK_SLOT, SETTLE_SEC, link_wish

OTHER = "wxid_creator02"
CODE1, CODE2, CODE3 = "A7260727023", "A7260801001C-F", "A7260900005"
NOTE = f"老板说给她开 {CODE1}、{CODE2} 的专属链接，前缀：小美专属。UID {DY_UID}"
WHO = "抖音-小美"
FOLLOW = lc.FOLLOW_REVIEW
XHS_ASK = {"action": "xhs.direct_plan", "creator_platform_id": XHS_NO, "items_from": "samples"}
XHS_RUN = {"steps": ["create", "code"], "buyer_id": "5f0000000000000000000b01", "name": "小美 2款 定向25%",
           "items": [{"item_id": "64f1a2b3c4d5e6f7a8b9c0d1", "rate": "25"},
                     {"item_id": "64f1a2b3c4d5e6f7a8b9c0d2", "rate": "25"}]}


@pytest.fixture
def clock():
    return Clock(at(14, 0))


@pytest.fixture
def desk(clock, tmp_path):
    d = make(clock, tmp_path, review="on")
    online(d)
    yield d
    d.stop()


def online(d):
    """The Mac's worker says it does prm jobs: it is heard from (``_worker_online``)."""
    d.relay.note_worker(None, kinds=("prm",))


def the_deal(d, wxid=CREATOR):
    party = d.prm.store.party_by_wxid(wxid, include_inactive=True)
    return d.prm.store.deal_of(party["id"])


def note(d, text, wxid=CREATOR):
    assert d.prm.deal_action("draft_note", {"deal_id": the_deal(d, wxid)["id"], "text": text})["ok"]


def step_jobs(d):
    return [j for j in d.relay.store.list_jobs(100) if '"system_note"' in str(j.get("meta") or "")]


def link_events(d, wxid=CREATOR):
    return [e["detail"] for e in d.prm.store.events(the_deal(d, wxid)["id"], limit=None, kinds=(lc.EVENT,))]


def mac_drafts(d, platform=None, text=""):
    """The Mac takes the step's job and hands back its draft (``platform``: the previewed action): (job, packet)."""
    d.clock.now += SETTLE_SEC + 1
    job = d.relay.next_job(0, ("prm",))
    assert job is not None and job["meta"].get("system_note"), job
    body = reply_draft(text=text, message_kind="money" if platform else "other", intent="")
    if platform is not None:
        body["platform"] = platform
    assert d.relay.finish(job["id"], {"ok": True, "text": json.dumps(body, ensure_ascii=False), "duration_s": 3})
    d.relay.tick()
    return job, d.prm.store.packet_for_job(job["id"])


def execute(d, packet):
    """The notice of the draft goes to the admin (the sender thread's round), who answers 「执行 N」."""
    d.review.sweep()
    assert d.admin(f"执行 {packet['id']}").startswith(f"#{packet['id']} 已批准执行")


def mac_runs(d, rec):
    job = d.relay.next_job(0, ("prm",))
    assert job is not None and job["meta"]["op"] == "platform_execute"
    assert d.relay.finish(job["id"], {"ok": True, "text": json.dumps({**rec, "key": job["meta"]["key"]}),
                                      "duration_s": 9})
    d.relay.tick()


# ── what is typed ─────────────────────────────────────────────────────────

@pytest.mark.parametrize("text, name, refs", [
    ("建链接 小美", "小美", ()),
    ("建链接　小美。", "小美", ()),
    (f"建链接 小美 {CODE1} 02", "小美", (CODE1, "02")),
    (f"建链接 小美 {CODE1}、货盘05，3号 抖音", "小美", (CODE1, "货盘05", "3号", "抖音")),
    ("建链接 Lucy Anne 小红书", "Lucy Anne", ("小红书",)),
    ("建链接 小美 3000000000000000101", "小美", ("3000000000000000101",)),
    ("建链接 小美 好的", "小美 好的", ()),                              # (no code after it: all of it is the name)
])
def test_what_a_建链接_line_reads(text, name, refs):
    typed = parse(text)
    assert typed.verb == ac.LINKS and typed.word == "建链接"
    assert (typed.name, typed.refs) == (name, refs)


@pytest.mark.parametrize("text", ["建链接怎么用", "建链接 小美？", "建链接 小美吗", "建链接 小美…", "cc 建链接 小美",
                                  "建链接 小美 要不要"])
def test_what_is_no_建链接(text):
    assert parse(text) is None or parse(text).verb != ac.LINKS


@pytest.mark.parametrize("token, ref", [
    (CODE1, ("code", CODE1)), ("a7260801001c-f", ("code", CODE2)), ("02", ("huopan", "02")), ("3号", ("huopan", "03")),
    ("货盘7", ("huopan", "07")), ("3000000000000000101", ("item", "3000000000000000101")), ("抖音", ("platform", "dy")),
    ("小红书", ("platform", "xhs")), ("好的", None), ("123", None), ("A7123", None),
])
def test_the_words_after_her_name(token, ref):
    assert lc.ref_of(token) == ref


def test_what_a_note_names():
    assert lc.note_refs(NOTE + "；货盘 02、05 也要") == [("code", CODE1), ("code", CODE2), ("huopan", "02"),
                                                        ("huopan", "05")]
    assert lc.note_refs("寄了 3 顶，UID 5100000000000002") == []          # (bare numbers are never products)
    assert lc.note_prefix(NOTE) == "【小美专属】"
    assert lc.note_prefix("只发链接和brief\n【小美美呀专属】") == "【小美美呀专属】"  # (too long: as written, the Mac cuts it)
    assert lc.note_prefix("【小美专属】不要了") == "" and lc.note_prefix("只发链接") == ""


def test_the_help_names_it(desk):
    assert "建链接 名字 — 抖音：开专属佣金、建专属链接" in desk.admin("指令")
    assert "建链接" in ac.HELP_LINE and "建链接" in ac.RELAY_LINE
    assert ac.HELP_LINE in desk.admin("帮助")


# ── 抖音: the products of her 起草备注 ─────────────────────────────────────

def test_the_notes_products_and_prefix_are_asked_for_as_a_step_and_the_chain_goes_on(desk):
    """The owner's case: her 起草备注 names the products and the prefix; nothing of hers to answer.  One step of the
    system lane (the worker previews it), the notice, 「执行 N」; the 专属佣金 verified asks for its 专属链接 (the deal
    asks for links now), which goes to her with the link only after its own 「执行」."""
    note(desk, NOTE)
    answer = desk.admin("建链接 小美")
    assert answer == (f"{WHO}：准备开专属佣金、建专属链接（抖音 UID …{DY_UID[-4:]}）：按「起草备注」（2 个编码），前缀【小美专属】，"
                      f"一次一款；{FOLLOW}")
    deal = the_deal(desk)
    assert link_wish(deal["slots"])["prefix"] == "【小美专属】" and deal["slots"][LINK_SLOT] == "【小美专属】"
    [job] = step_jobs(desk)
    meta = json.loads(job["meta"])
    text = meta["system_note"]
    assert text.startswith("运营在微信里发了「建链接」，要给这位达人开专属佣金、建专属链接（抖音）")
    assert f"要建的是起草备注里写的款（按顺序）：{CODE1}、{CODE2}。" in text and "商品只按编码在 kb/products.md 里找" in text
    assert f"达人的抖音 UID 是 {DY_UID}（起草备注里写的），creator_platform_id 就填它。" in text
    assert "这一份草稿只填第一个对得上、专属佣金还没开的商品的 dy.designated_commission" in text
    assert "title_prefix 填「【小美专属】」" in text and "不写佣金比例" in text and "链接用 {链接}" in text
    assert meta["step"] == {"packet": None, "delivered": False, "item": ""} and meta["note"]
    assert job["chat_id"] == CREATOR and job["input_closed"] == 1
    assert link_events(desk) == [{"platform": "dy", "source": "note", "count": 2, "slot": True, "job": job["id"]}]
    assert desk.to(CREATOR) == []
    # the Mac drafts its 专属佣金 (previewed): the usual notice, nothing written yet
    _, commission = mac_drafts(desk, block(DESIGNATED), text="老师，专属佣金开好啦～")
    assert (commission["status"], commission["tool"], commission["meta"]["lane"]) == (
        "pending", "dy.designated_commission", "system")
    desk.review.sweep()
    lines = notice_of(desk, commission["id"])
    assert any(line.startswith("平台动作：抖音百应 · 指定达人专属佣金（预览通过") for line in lines)
    assert desk.executions() == [] and desk.to(CREATOR) == []
    # repeated while it waits: its number, nothing new
    assert desk.admin("建链接 小美") == (f"{WHO}：已经有一份在等：#{commission['id']}（指定达人专属佣金），先处理它：没再起草")
    assert len(step_jobs(desk)) == 1
    assert desk.admin(f"执行 {commission['id']}").startswith(f"#{commission['id']} 已批准执行")
    assert desk.admin("建链接 小美") == (f"{WHO}：#{commission['id']}（指定达人专属佣金）正在平台上执行：等它的结果，没再起草")
    mac_runs(desk, record())
    desk.prm.tick()
    assert desk.to(CREATOR) == ["老师，专属佣金开好啦～"]
    # the chain: its 专属链接, the deal's prefix
    link_job = step_jobs(desk)[0]
    step = json.loads(link_job["meta"])["step"]
    assert step == {"packet": commission["id"], "delivered": False, "item": DY_ITEM, "action": "dy.channel_goods",
                    "prefix": "【小美专属】"}
    _, link = mac_drafts(desk, block(CHANNEL), text="老师，您的专属链接：{链接}")
    assert link["status"] == "pending" and link["tool"] == "dy.channel_goods"
    desk.review.sweep()
    assert desk.admin(f"执行 {link['id']}").startswith(f"#{link['id']} 已批准执行")
    assert desk.to(CREATOR) == ["老师，专属佣金开好啦～"]                  # (nothing before the platform said so)
    mac_runs(desk, record(channel_id="3500000000000000301", link=DY_LINK))
    desk.prm.tick()
    assert desk.to(CREATOR)[-1] == f"老师，您的专属链接：{DY_LINK}"


def test_the_codes_typed_win_over_the_note(desk):
    note(desk, NOTE)
    answer = desk.admin(f"建链接 小美 {CODE3} 货盘02")
    assert "按「你给的编码」（2 个编码）" in answer
    text = json.loads(step_jobs(desk)[0]["meta"])["system_note"]
    assert f"要建的是运营给的编码（按顺序）：{CODE3}、货盘 02。" in text and CODE1 not in text.split("机器人的记录")[0]
    assert link_events(desk)[0]["source"] == "typed"


def test_a_note_without_a_prefix_marks_the_deal_as_asking_for_links(desk):
    note(desk, f"开 {CODE1}，UID {DY_UID}")
    assert "，前缀还不知道（Mac 照案卷，或者问她），一次一款" in desk.admin("建链接 小美")
    assert the_deal(desk)["slots"][LINK_SLOT] == "要"
    text = json.loads(step_jobs(desk)[0]["meta"])["system_note"]
    assert "还不知道前缀就不填平台动作，在回复里问她前缀写什么" in text


def test_the_deals_own_prefix_stays_when_the_note_names_none(desk):
    note(desk, f"开 {CODE1}，UID {DY_UID}")
    deal = the_deal(desk)
    desk.prm.store.update_deal(deal["id"], merge_slots={LINK_SLOT: "【美美专属】"})
    assert "，前缀【美美专属】，一次一款" in desk.admin("建链接 小美")
    assert the_deal(desk)["slots"][LINK_SLOT] == "【美美专属】"
    assert "slot" not in link_events(desk)[0]


# ── 抖音: her newest sample order ─────────────────────────────────────────

def test_her_newest_sample_order_the_bot_made(desk):
    """No code typed, none in the note: her verified sample order's products, by id, its UID (the chain's); before she
    signed for it (no round of the chain yet)."""
    verified_order(desk.prm)
    answer = desk.admin("建链接 小美")
    assert answer == (f"{WHO}：准备开专属佣金、建专属链接（抖音 UID …{DY_UID[-4:]}）：按「她最近的寄样单」…{JST_ORDER[-4:]} 的 1 款，"
                      f"前缀还不知道（Mac 照案卷，或者问她），一次一款；{FOLLOW}")
    meta = json.loads(step_jobs(desk)[0]["meta"])
    text = meta["system_note"]
    assert f"要建的是她最近的寄样单 {JST_ORDER}（机器人建的、聚水潭里核验过）上的商品（按顺序）：{DY_ITEM}。" in text
    assert f"达人的抖音 UID 是 {DY_UID}（聚水潭建单时查到的）" in text
    assert f"这一份草稿只填商品 {DY_ITEM} 的 dy.designated_commission" in text
    assert meta["step"]["item"] == DY_ITEM and meta["step"]["packet"] == 1
    assert link_events(desk)[0]["source"] == "order"


def test_a_product_whose_commission_is_open_gets_its_link_and_one_all_done_nothing(desk):
    verified_order(desk.prm)
    desk.admin("建链接 小美")
    _, commission = mac_drafts(desk, block(DESIGNATED), text="")
    execute(desk, commission)
    mac_runs(desk, record())
    desk.prm.tick()
    _, link = mac_drafts(desk, block(CHANNEL), text="链接：{链接}")      # (the chain's link step)
    assert desk.prm.decide(link["id"], "drop")["ok"]
    answer = desk.admin("建链接 小美")                                   # its 专属佣金 is open: the link again
    assert "（其中" not in answer and "按「她最近的寄样单」" in answer
    meta = json.loads(step_jobs(desk)[0]["meta"])
    assert meta["step"]["action"] == "dy.channel_goods" and meta["step"]["item"] == DY_ITEM
    assert f"这一份草稿只填商品 {DY_ITEM} 的 dy.channel_goods（它的专属佣金已经开好了" in meta["system_note"]
    _, link = mac_drafts(desk, block(CHANNEL), text="链接：{链接}")
    execute(desk, link)
    mac_runs(desk, record(channel_id="3500000000000000301", link=DY_LINK))
    desk.prm.tick()
    job, last = mac_drafts(desk, None)          # (the chain's step after a link: the Mac finds nothing left)
    assert "她要专属链接的商品里还有没弄完的" in job["meta"]["system_note"] and last["status"] == "no_reply"
    before = len(step_jobs(desk))
    assert desk.admin("建链接 小美") == (f"{WHO}：她最近的寄样单 …{JST_ORDER[-4:]} 的 1 款的专属佣金都开好、专属链接都建好了"
                                      "（机器人的记录），没再起草")
    assert len(step_jobs(desk)) == before


def test_a_round_of_the_chain_is_started_again_for_that_order(desk):
    """Signed for: the chain's round asked for the 专属佣金; dropped in the console, the round has nothing left.  建链接
    starts a new round of that order (as a second signature does): the chain's own step, its note saying why."""
    order = verified_order(desk.prm)
    deal = the_deal(desk)
    assert desk.prm.deal_action("stage", {"deal_id": deal["id"], "stage": "delivered"})["ok"]
    _, commission = mac_drafts(desk, block(DESIGNATED))
    assert desk.prm.decide(commission["id"], "drop")["ok"]
    before = len(step_jobs(desk))
    answer = desk.admin("建链接 小美")
    assert answer.startswith(f"{WHO}：准备开专属佣金、建专属链接（抖音 UID …{DY_UID[-4:]}）：按「她最近的寄样单」")
    assert len(step_jobs(desk)) == before + 1
    meta = json.loads(step_jobs(desk)[0]["meta"])
    assert meta["system_note"].startswith(lc.ROUND_WHY + f"接着开寄样单 {JST_ORDER} 的专属佣金、建专属链接")
    assert meta["step"]["item"] == DY_ITEM and meta["step"]["packet"] == order["id"]
    assert the_deal(desk)["chain"]["since"] == desk.clock.now and link_events(desk)[0]["round"] is True


def test_a_hand_made_order_needs_the_draft_context(clock, tmp_path):
    for context in ("off", "on"):
        d = make(clock, tmp_path / context, review="on", prm_draft_context=context)
        online(d)
        deal = the_deal(d)
        number = "YP2611300000777"
        d.prm.store.add_hand_sample(number, platform="DY", account="xm_test1234", nickname="小美", applied_at=clock.now,
                                    status="SENT", state="filled", now=clock.now)
        d.prm.store.update_hand_sample(number, clock.now, deal_id=deal["id"], party_id=deal["party_id"])
        note(d, f"UID {DY_UID}")
        answer = d.admin("建链接 小美")
        if context == "off":
            assert answer == f"{WHO}：" + lc.HAND_UNKNOWN_TEXT.format(order="…0777")
            assert step_jobs(d) == [] and LINK_SLOT not in the_deal(d)["slots"]
        else:
            assert "按「她最近的寄样单」…0777（手动建的，款由 Mac 照聚水潭里这张单认）" in answer
            text = json.loads(step_jobs(d)[0]["meta"])["system_note"]
            assert f"要建的是她最近的寄样单 {number}（手动建的）上的款：照 <sample_status> 里这张单的商品编码。" in text
        d.stop()


# ── what is missing: one line, nothing made ───────────────────────────────

@pytest.mark.parametrize("text, said", [
    ("", lc.NO_ACCOUNT_TEXT),
    ("抖音号 xm_test1234", lc.NO_UID_TEXT.format(known="（只知道她的抖音号 …1234）")),
    (f"UID {DY_UID}", lc.NO_PRODUCTS_TEXT),
    (f"UID {DY_UID} 小红书号 {XHS_NO}", lc.BOTH_TEXT),
])
def test_what_is_missing_is_said_and_nothing_is_made(desk, text, said):
    if text:
        note(desk, text)
    assert desk.admin("建链接 小美") == f"{WHO}：{said}"
    assert step_jobs(desk) == [] and link_events(desk) == [] and LINK_SLOT not in the_deal(desk)["slots"]
    assert desk.to(CREATOR) == []


def test_a_closed_deal_makes_nothing(desk):
    note(desk, NOTE)
    assert desk.prm.deal_action("stage", {"deal_id": the_deal(desk)["id"], "stage": "closed"})["ok"]
    assert desk.admin("建链接 小美") == f"{WHO}：{lc.CLOSED_TEXT}"
    assert step_jobs(desk) == []


def test_the_platform_word_chooses_between_her_two_accounts(desk):
    note(desk, f"{CODE1} UID {DY_UID} 小红书号 {XHS_NO}")
    assert "准备开专属佣金" in desk.admin("建链接 小美 抖音")


# ── 小红书: her 口令 plan ──────────────────────────────────────────────────

def test_her_xhs_plan_is_asked_for_and_its_code_goes_to_her_after_执行(desk):
    note(desk, f"小红书号 {XHS_NO}，{CODE1} 也要")
    assert desk.admin(f"建链接 小美 {CODE1}") == f"{WHO}：{lc.XHS_CODES_TEXT}"
    assert step_jobs(desk) == []
    answer = desk.admin("建链接 小美")
    assert answer == (f"{WHO}：准备小红书口令计划（小红书号 …{XHS_NO[-4:]}）：按「她最近的寄样单」（聚水潭里她发出去过的全部款，"
                      f"几款看预览）；{FOLLOW}")
    meta = json.loads(step_jobs(desk)[0]["meta"])
    text = meta["system_note"]
    assert f"creator_platform_id = 她的小红书号 {XHS_NO}（起草备注里写的），items_from = \"samples\"" in text
    assert "口令写 {口令}" in text and "不报佣金比例" in text and "起草备注里写的款不用" in text
    assert meta["step"]["packet"] is None and LINK_SLOT not in the_deal(desk)["slots"]
    _, plan = mac_drafts(desk, block(XHS_ASK, run=XHS_RUN), text="老师，口令是 {口令}，{款数} 款都加进去了～")
    assert plan["status"] == "pending" and plan["tool"] == "xhs.direct_plan"
    assert desk.admin("建链接 小美") == f"{WHO}：已经有一份在等：#{plan['id']}（定向计划（给达人专属佣金）），先处理它：没再起草"
    desk.review.sweep()
    assert desk.admin("执行", quote=head(desk, plan["id"])).startswith(f"#{plan['id']} 已批准执行")
    mac_runs(desk, record(invite_code=XHS_INVITE, item_count="2", group_id=XHS_GROUP))
    desk.prm.tick()
    assert desk.to(CREATOR) == [f"老师，口令是 {XHS_INVITE}，2 款都加进去了～"]


# ── a person has the deal: owed as the chain owes a step ──────────────────

def test_in_a_takeover_the_step_is_owed_and_asked_for_when_it_ends(desk):
    note(desk, NOTE)
    assert desk.prm.deal_action("mode", {"deal_id": the_deal(desk)["id"], "mode": "human"})["ok"]
    answer = desk.admin("建链接 小美")
    assert answer.startswith(f"{WHO}：准备开专属佣金、建专属链接") and answer.endswith(
        "；这一步先欠着：现在不在副驾驶模式，系统先不起草；切回副驾驶（或者人工接管到期）后会自动起草")
    assert step_jobs(desk) == [] and link_events(desk)[0]["owed"] is True
    owed = next(n for n in the_deal(desk)["notices"] if n["key"] == "step")
    assert owed["text"].startswith("管理员在微信里发了「建链接」：")
    assert desk.admin("建链接 小美").startswith(f"{WHO}：她有一步还欠着（管理员在微信里发了「建链接」：")
    desk.admin("副驾驶 小美")
    desk.prm.tick()
    [job] = step_jobs(desk)
    assert "这一份草稿只填第一个对得上" in json.loads(job["meta"])["system_note"]


def test_a_step_being_drafted_is_not_asked_again(desk):
    note(desk, NOTE)
    desk.admin("建链接 小美")
    assert desk.admin("建链接 小美") == f"{WHO}：Mac 正在写她「开专属佣金」那一步的草稿，写好进「待审批」：没再起草"
    assert len(step_jobs(desk)) == 1


def test_a_reply_draft_to_her_does_not_put_the_step_out_of_date(desk):
    """The system lane: her message while the step waits is a reply draft of its own; neither puts the other out of
    date."""
    note(desk, NOTE)
    desk.admin("建链接 小美")
    _, commission = mac_drafts(desk, block(DESIGNATED))
    desk.her("在吗")
    reply = desk.mac(text="在的～")
    assert reply["status"] in ("pending", "approved")
    assert desk.prm.store.packet(commission["id"])["status"] == "pending"


# ── a step that brought no preview: the admin hears why, once ─────────────

def test_a_step_without_its_action_is_told_to_the_admin_once(desk):
    note(desk, NOTE)
    desk.admin("建链接 小美")
    _, packet = mac_drafts(desk, None, text="老师稍等，我这边确认一下～")
    assert packet["tool"] == "message.send" and "没带平台动作" in packet["reason"]
    desk.clock.now += lc.SWEEP_SEC + 1
    desk.prm.tick()
    lines = [t for t in desk.told() if t.startswith(f"建链接 {WHO}")]
    assert lines == [f"建链接 {WHO}：Mac 交回的草稿 #{packet['id']} 没带专属佣金 / 专属链接的平台动作"
                     f"（{lc._clip(packet['reason'])}），平台上什么都不会做；多半是 Mac 的 worker 旧了：更新代码、"
                     f"重启 worker 以后再发一次「建链接」，这份草稿不要就「不发 {packet['id']}」"]
    desk.clock.now += lc.SWEEP_SEC + 1
    desk.prm.tick()
    assert len([t for t in desk.told() if t.startswith(f"建链接 {WHO}")]) == 1


def test_a_step_whose_job_failed_is_told_and_one_with_its_action_is_not(desk):
    note(desk, NOTE)
    desk.admin("建链接 小美")
    desk.clock.now += SETTLE_SEC + 1
    job = desk.relay.next_job(0, ("prm",))
    desk.relay.finish(job["id"], {"ok": False, "error": "unknown action dy.channel_goods", "duration_s": 1})
    desk.relay.tick()
    desk.clock.now += lc.SWEEP_SEC + 1
    desk.prm.tick()
    assert [t for t in desk.told() if t.startswith(f"建链接 {WHO}")] == [
        f"建链接 {WHO}：Mac 没写成这一步（unknown action dy.channel_goods），没有预览，平台上什么都没做。看一下 Mac 的 "
        "worker（旧了就更新代码、重启），再发一次「建链接」"]
    told = len(desk.told())
    assert desk.admin("建链接 小美").startswith(f"{WHO}：准备开专属佣金")     # (a failed one holds nothing up)
    mac_drafts(desk, block(DESIGNATED))
    desk.clock.now += lc.SWEEP_SEC + 1
    desk.prm.tick()
    assert not [t for t in desk.told()[told:] if t.startswith("建链接")]


# ── finding her: the name before the codes; lists; the switch ─────────────

def test_a_piece_of_a_name_is_listed_and_选_runs_it_with_the_codes(desk):
    desk.prm.register(OTHER, "抖音-小美美", "测试达人")
    note(desk, f"UID {DY_UID}", wxid=OTHER)
    assert desk.admin(f"建链接 美 {CODE1}") == f"{ac.SHORT_TEXT}"     # (one character: never a name)
    listed = desk.admin(f"建链接 美美 {CODE1}")
    assert listed.startswith("「美美」只是名字的一部分，对得上 1 位：是她就回「选 1」建链接")
    assert step_jobs(desk) == []
    assert desk.admin("选 1").startswith("抖音-小美美：准备开专属佣金")
    assert f"要建的是运营给的编码（按顺序）：{CODE1}。" in json.loads(step_jobs(desk)[0]["meta"])["system_note"]
    assert desk.admin(f"建链接 小美 {CODE1}") == f"{WHO}：{lc.NO_ACCOUNT_TEXT}"   # (her whole name: her, not 小美美)


def test_a_name_with_a_space_keeps_its_codes_apart(desk):
    desk.prm.register(OTHER, "Lucy Anne", "测试达人")
    note(desk, f"UID {DY_UID}", wxid=OTHER)
    assert desk.admin(f"建链接 Lucy Anne {CODE1}").startswith("Lucy Anne：准备开专属佣金")
    assert link_events(desk, OTHER)[0]["source"] == "typed"


def test_off_it_is_no_command(clock, tmp_path):
    d = make(clock, tmp_path, commands="off")
    assert d.prm.deal_commands.admin_command("建链接 小美", admin_msg("建链接 小美")) is None
    assert d.prm.link_cmd.sweep() == 0
    d.stop()


def test_without_the_review_the_preview_waits_in_the_console_and_an_offline_mac_is_said(clock, tmp_path):
    d = make(clock, tmp_path, review="off")
    note(d, NOTE)
    assert d.admin("建链接 小美").endswith(f"一次一款；{lc.FOLLOW_CONSOLE}{lc.OFFLINE_TEXT}")
    assert len(step_jobs(d)) == 1
    d.stop()


def test_a_stopped_creator_gets_nothing(desk):
    note(desk, NOTE)
    desk.prm.set_active(the_deal(desk)["party_id"], False)
    assert desk.admin("建链接 小美") == "「小美」是停用的达人（不在达人名单里）：没做，请到控制台看"
    assert step_jobs(desk) == [] and LINK_SLOT not in the_deal(desk)["slots"]

"""建链接 (2026-12-01, src/prm/link_cmd.py; 合作单指令 PRM_WECHAT_COMMANDS, src/prm/admin_commands.py): the admin types
「建链接 <达人> [编码 …] [【前缀】] [抖音|小红书]」 in the admin's own chat and the bot starts a RUN: for each product asked for,
in order, its 专属佣金 step and then its 专属链接 step (抖音), or one 口令 step (小红书); each step a system-lane draft job
the worker previews, the usual notice, nothing on a platform before 「执行 N」.  The run is its own sequence (review
2026-12-01): kept in its own record (never the deal's 「专属链接前缀」 slot, never the chain's round), moved on by the
platform's results and the admin's decisions, ended by a 「不发」, a red result, a step without its action; the next
「建链接」 says where it stopped.  The 起草备注 is read conservatively (a negation, a date or count after 货盘, two prefixes:
asked, nothing made); a UID of the note the bot knows as another creator's: refused; each step's product checked against
the one asked for (the notice shows 「你要的 <编码>：<商品名>」).

The relay, the PRM service and the router as Bot.run wires them (test_prm_admin_commands' ``make``: the review's
``Desk``); the Mac's drafts and executions are written by hand the way the worker answers (test_prm_platform_flow's
``block`` / ``record``).  The review of e718542 (2026-12-01) has its cases here too.  Every name, id, code and number is
made up."""

import json

import pytest

from test_prm import CREATOR, Clock
from test_prm_admin_commands import admin_msg, at, make
from test_prm_platform_flow import CHANNEL, DESIGNATED, block, record
from test_prm_sample_sync import verified_order
from test_prm_wechat_review import head, notice_of, reply_draft

from platform_fakes import DY_ITEM, DY_ITEM2, DY_LINK, DY_UID, JST_ORDER, XHS_GROUP, XHS_INVITE, XHS_NO
from src.prm import admin_commands as ac
from src.prm import link_cmd as lc
from src.prm import platforms
from src.prm.admin_commands import parse
from src.prm.service import LINK_SLOT, SETTLE_SEC, STEP_RETRY_SEC

OTHER = "wxid_creator02"
CODE1, CODE2, CODE3 = "A7260727023", "A7260801001C-F", "A7260900005"
NOTE = f"老板说给她开 {CODE1}、{CODE2} 的专属链接，前缀：小美专属。UID {DY_UID}"
WHO = "抖音-小美"
FOLLOW = lc.FOLLOW_REVIEW
XHS_ASK = {"action": "xhs.direct_plan", "creator_platform_id": XHS_NO, "items_from": "samples"}
XHS_RUN = {"steps": ["create", "code"], "buyer_id": "5f0000000000000000000b01", "name": "小美 2款 定向25%",
           "items": [{"item_id": "64f1a2b3c4d5e6f7a8b9c0d1", "rate": "25"},
                     {"item_id": "64f1a2b3c4d5e6f7a8b9c0d2", "rate": "25"}]}


def mapped(raw, ref, item=None):
    """The action with the Mac's 「对应：<编码> → <商品 ID>」 note (the step's contract)."""
    return {**raw, "note": f"对应：{ref} → {item or raw['item_id']}；kb/合作政策.md"}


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


def step_of(job):
    return json.loads(job["meta"])["step"]


def note_of(job):
    return json.loads(job["meta"])["system_note"]


def link_events(d, wxid=CREATOR):
    return [e["detail"] for e in d.prm.store.events(the_deal(d, wxid)["id"], limit=None, kinds=(lc.EVENT,))]


def run_of(d, wxid=CREATOR):
    return d.prm.link_cmd._load(the_deal(d, wxid)["id"])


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


def swept(d):
    """The sender thread's next round of the runs (``LinkCommand.sweep``, SWEEP_SEC apart)."""
    d.clock.now += lc.SWEEP_SEC + 1
    d.prm.tick()


def told(d):
    return [t for t in d.told() if t.startswith(f"建链接 {WHO}")]


def asked_for(d):
    return note_of(step_jobs(d)[0]).split("要建的是")[1].split("。")[0]


# ── what is typed ─────────────────────────────────────────────────────────

@pytest.mark.parametrize("text, name, refs", [
    ("建链接 小美", "小美", ()),
    ("建链接　小美。", "小美", ()),
    (f"建链接 小美 {CODE1} 02", "小美", (CODE1, "02")),
    (f"建链接 小美 {CODE1}、货盘05，3号 抖音", "小美", (CODE1, "货盘05", "3号", "抖音")),
    (f"建链接 小美 {CODE1} 【美美专属】", "小美", (CODE1, "【美美专属】")),
    ("建链接 Lucy Anne 小红书", "Lucy Anne", ("小红书",)),
    ("建链接 小美 3000000000000000101", "小美", ("3000000000000000101",)),
    ("建链接 小美 好的", "小美 好的", ()),                              # (no code after it: all of it is the name)
    (f"建链接 小美 {DY_UID}", f"小美 {DY_UID}", ()),                     # (a 16-digit UID is no product id)
    ("建链接 小美 0", "小美 0", ()),                                     # (0 / 00 are no 货盘 numbers)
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
    ("小红书", ("platform", "xhs")), ("【小美专属】", ("prefix", "【小美专属】")), ("好的", None), ("123", None),
    ("A7123", None), ("0", None), ("00", None), (DY_UID, None),
])
def test_the_words_after_her_name(token, ref):
    assert lc.ref_of(token) == ref


@pytest.mark.parametrize("text, refs, prefix, doubts", [
    (NOTE + "；货盘 02、05 也要", [("code", CODE1), ("code", CODE2), ("huopan", "02"), ("huopan", "05")], "【小美专属】", []),
    (f"寄了 3 顶，UID {DY_UID}", [], "", []),                              # (bare numbers are never products)
    (f"她不要 {CODE1}（颜色不喜欢），只开 {CODE2} 的", [("code", CODE2)], "", [f"{CODE1} 那句里有「不要」"]),
    ("她要货盘 11-16 版的 02、05", [], "", ["「货盘 11-16」像日期、版本或数量"]),
    (f"货盘 24 款都发过了，她挑了 {CODE1}", [("code", CODE1)], "", ["「货盘 24款」像日期、版本或数量"]),
    ("已经发过货盘 2 次", [], "", ["「货盘 2次」像日期、版本或数量"]),
    (f"开 {CODE1}，前缀【小美专属】\n她后来说不要前缀了", [("code", CODE1)], "", ["写了前缀【小美专属】，又写了「不要前缀」"]),
    ("前缀原来定的【小美专属】，她改成【美美专属】了", [], "", ["有两个前缀：【小美专属】、【美美专属】"]),
    ("【小美专属】不要了", [], "", ["前缀【小美专属】那句说不要了"]),
    ("只发链接和brief\n【小美美呀专属】", [], "【小美美呀专属】", []),     # (too long: as written, the Mac cuts it)
])
def test_how_the_note_is_read(text, refs, prefix, doubts):
    read = lc.read_note(text)
    assert (read["refs"], read["prefix"], read["doubts"]) == (refs, prefix, doubts)


def test_the_help_names_it(desk):
    assert "建链接 名字 [编码…] [【前缀】] — 抖音：开专属佣金、建专属链接" in desk.admin("指令")
    assert "建链接" in ac.HELP_LINE and "建链接" in ac.RELAY_LINE
    assert ac.HELP_LINE in desk.admin("帮助")


# ── 抖音: a run of the 起草备注's products ───────────────────────────────────

def test_a_run_goes_product_by_product_commission_then_link_and_a_不发_ends_it(desk):
    """The owner's case: her 起草备注 names two products and the prefix.  The run: CODE1's 专属佣金 → its 专属链接 →
    CODE2's 专属佣金 (dropped: the run ends); each step waits for 「执行」; nothing deal-wide is written; the next
    「建链接」 says where it stopped."""
    note(desk, NOTE)
    answer = desk.admin("建链接 小美")
    assert answer == (f"{WHO}：准备开专属佣金、建专属链接（抖音 UID …{DY_UID[-4:]}）：按「起草备注」：{CODE1}、{CODE2}，"
                      f"前缀【小美专属】（起草备注写的），一次一款（先开专属佣金、再建链接）；{FOLLOW}")
    [job] = step_jobs(desk)
    text = note_of(job)
    assert text.startswith("运营在微信里发了「建链接」，要给这位达人开专属佣金、建专属链接（抖音）")
    assert f"要建的是起草备注里写的款（按顺序）：{CODE1}、{CODE2}。" in text and "商品只按编码在 kb/products.md 里找" in text
    assert f"达人的抖音 UID 是 {DY_UID}（起草备注里写的），creator_platform_id 就填它。" in text
    assert f"这一份草稿只管「{CODE1}」这一款" in text and lc.MAP_RULE in text and "title_prefix 填「【小美专属】」" in text
    assert "不写佣金比例" in text and "〔建链接 " in text
    assert step_of(job) == {"packet": None, "delivered": False, "item": ""} and job["input_closed"] == 1
    run = run_of(desk)
    assert run["state"] == "running" and [e["label"] for e in run["refs"]] == [CODE1, CODE2]
    assert link_events(desk) == [{"platform": "dy", "source": "note", "count": 2, "refs": [CODE1, CODE2],
                                  "prefix": True}]
    assert LINK_SLOT not in the_deal(desk)["slots"] and desk.to(CREATOR) == []
    # CODE1's 专属佣金, previewed, mapped: the usual notice with the product asked for next to the one drafted
    _, commission = mac_drafts(desk, block(mapped(DESIGNATED, CODE1)), text="老师，专属佣金开好啦～")
    assert (commission["status"], commission["tool"], commission["needs_attention"]) == (
        "pending", "dy.designated_commission", False)
    assert commission["meta"]["link_asked"] == f"你要的 {CODE1}：测试主品"
    desk.review.sweep()
    assert f"你要的 {CODE1}：测试主品" in notice_of(desk, commission["id"])
    assert desk.admin("建链接 小美") == f"{WHO}：这次的建链接还在做（第 1/2 款：#{commission['id']} 在待审批）：没再起草"
    execute(desk, commission)
    assert desk.admin("建链接 小美") == (f"{WHO}：这次的建链接还在做（第 1/2 款：#{commission['id']} 正在平台上执行）："
                                      "没再起草")
    mac_runs(desk, record())
    desk.prm.tick()
    assert desk.to(CREATOR) == ["老师，专属佣金开好啦～"]
    # its 专属链接: the run's step (the prefix from the run, not the deal)
    link_job = step_jobs(desk)[0]
    assert step_of(link_job) == {"packet": None, "delivered": False, "item": DY_ITEM, "action": "dy.channel_goods",
                                 "prefix": "【小美专属】"}
    assert f"这一份草稿只填商品 {DY_ITEM} 的 dy.channel_goods" in note_of(link_job)
    _, link = mac_drafts(desk, block(CHANNEL), text="老师，您的专属链接：{链接}")
    assert link["meta"]["link_asked"] == f"你要的 {CODE1}：测试主品"
    execute(desk, link)
    mac_runs(desk, record(channel_id="3500000000000000301", link=DY_LINK))
    desk.prm.tick()
    assert desk.to(CREATOR)[-1] == f"老师，您的专属链接：{DY_LINK}"
    # CODE2: its own step; dropped: the run ends there
    nxt = step_jobs(desk)[0]
    assert f"这一份草稿只管「{CODE2}」这一款" in note_of(nxt) and step_of(nxt)["item"] == ""
    _, second = mac_drafts(desk, block(mapped({**DESIGNATED, "item_id": DY_ITEM2}, CODE2)))
    assert second["needs_attention"] is False
    assert desk.prm.decide(second["id"], "drop")["ok"]
    assert run_of(desk)["state"] == "ended" and run_of(desk)["why"] == f"运营点了「不发」#{second['id']}"
    before = len(step_jobs(desk))
    desk.prm.tick()
    assert len(step_jobs(desk)) == before                      # (nothing more comes of it, nor of the chain)
    assert LINK_SLOT not in the_deal(desk)["slots"]
    assert not [n for n in the_deal(desk)["notices"] if n["key"] in ("step", "links")]
    again = desk.admin("建链接 小美")
    assert again.startswith(f"{WHO}：上一次的建链接停在：运营点了「不发」#{second['id']}。准备开专属佣金")
    assert not desk.admin("建链接 小美").startswith(f"{WHO}：上一次")   # (said once)


def test_the_typed_codes_and_prefix_win_over_the_note(desk):
    note(desk, NOTE)
    answer = desk.admin(f"建链接 小美 {CODE3} 货盘02 【美美专属】")
    assert f"按「你给的编码」：{CODE3}、货盘 02，前缀【美美专属】（你写的）" in answer
    assert f"要建的是运营给的编码（按顺序）：{CODE3}、货盘 02。" in note_of(step_jobs(desk)[0])
    assert link_events(desk)[0]["source"] == "typed" and run_of(desk)["prefix"] == "【美美专属】"


def test_a_run_the_brain_started_says_so_in_its_answer_and_its_steps_notes(desk):
    """大脑 (PRM_PLAN=on, src/prm/plan.py, 2026-12-02): the deciding step starts 「建链接」 from her words (``by`` plan):
    the codes and 【prefix】 are the ones it read (never 「你给的编码」「你写的」), every step's note says the brain read
    her asking for it (never 「运营在微信里发了「建链接」」, never 「没等她开口」); the run's own way is the command's."""
    note(desk, f"UID {DY_UID}")
    out = desk.prm.link_cmd.ask(the_deal(desk)["id"], [CODE1, "【小美专属】", "抖音"], actor="plan", by=lc.BY_PLAN)
    assert out["ok"] and out["code"] == "prepared"
    assert out["text"] == (f"准备开专属佣金、建专属链接（抖音 UID …{DY_UID[-4:]}）：按「大脑从她的话里读到的编码」：{CODE1}，"
                           f"前缀【小美专属】（大脑从她的话里读到的），一次一款（先开专属佣金、再建链接）；{FOLLOW}")
    [job] = step_jobs(desk)
    text = note_of(job)
    assert text.startswith("机器人的「大脑」读了她这一轮的话，她在要专属链接：要给这位达人开专属佣金、建专属链接（抖音）"
                           "（她这一轮的话另有一份回复草稿回她，这一份只管这一步）。"
                           f"要建的是大脑从她的话里读到的编码（按顺序）：{CODE1}。")
    assert "运营在微信里发了" not in text and "没等她开口" not in text
    assert run_of(desk)["by"] == lc.BY_PLAN and link_events(desk)[0]["source"] == "typed"
    [started] = desk.prm.store.events(the_deal(desk)["id"], limit=None, kinds=(lc.EVENT,))
    assert started["actor"] == "plan"
    # its next step (from the platform's result) is told the same way
    _, commission = mac_drafts(desk, block(mapped(DESIGNATED, CODE1)), text="老师，专属佣金开好啦～")
    execute(desk, commission)
    mac_runs(desk, record())
    desk.prm.tick()
    assert note_of(step_jobs(desk)[0]).startswith("机器人的「大脑」读了她这一轮的话，她在要专属链接：")


def test_a_run_the_brain_started_without_codes_names_her_sample_orders_styles(desk):
    """No code in her words: the run takes her newest sample order as the command does, and says so."""
    verified_order(desk.prm)
    out = desk.prm.link_cmd.ask(the_deal(desk)["id"], ["抖音"], actor="plan", by=lc.BY_PLAN)
    assert out["ok"] and out["text"] == (
        f"准备开专属佣金、建专属链接（抖音 UID …{DY_UID[-4:]}）：按「她最近的寄样单」…{JST_ORDER[-4:]}：商品 …{DY_ITEM[-4:]}，"
        f"前缀还不知道（Mac 照案卷，或者问她），一次一款（先开专属佣金、再建链接）；{FOLLOW}")
    text = note_of(step_jobs(desk)[0])
    assert text.startswith("机器人的「大脑」读了她这一轮的话，她在要专属链接：要给这位达人开专属佣金、建专属链接（抖音）")
    assert f"要建的是她最近的寄样单 {JST_ORDER}（机器人建的、聚水潭里核验过）上的商品（按顺序）：{DY_ITEM}。" in text


def test_without_a_prefix_the_mac_asks_her_and_the_deal_is_not_written(desk):
    note(desk, f"开 {CODE1}，UID {DY_UID}")
    assert "，前缀还不知道（Mac 照案卷，或者问她），一次一款" in desk.admin("建链接 小美")
    assert LINK_SLOT not in the_deal(desk)["slots"]
    assert "还不知道前缀就不填平台动作，在回复里问她前缀写什么" in note_of(step_jobs(desk)[0])


def test_her_own_prefix_is_used_and_one_that_differs_from_the_note_is_asked(desk):
    note(desk, f"开 {CODE1}，UID {DY_UID}")
    desk.prm.store.update_deal(the_deal(desk)["id"], merge_slots={LINK_SLOT: "【美美专属】"})
    assert "，前缀【美美专属】（她说过的），一次一款" in desk.admin("建链接 小美")
    assert the_deal(desk)["slots"][LINK_SLOT] == "【美美专属】"


def test_a_note_prefix_other_than_hers_is_asked(desk):
    note(desk, NOTE)
    desk.prm.store.update_deal(the_deal(desk)["id"], merge_slots={LINK_SLOT: "【美美专属】"})
    assert desk.admin("建链接 小美") == f"{WHO}：" + lc.PREFIX_CLASH_TEXT.format(note="【小美专属】", hers="【美美专属】")
    assert step_jobs(desk) == [] and run_of(desk) is None


# ── 抖音: her newest sample order ─────────────────────────────────────────

def test_her_newest_sample_order_the_bot_made(desk):
    verified_order(desk.prm)
    answer = desk.admin("建链接 小美")
    assert answer == (f"{WHO}：准备开专属佣金、建专属链接（抖音 UID …{DY_UID[-4:]}）：按「她最近的寄样单」…{JST_ORDER[-4:]}："
                      f"商品 …{DY_ITEM[-4:]}，前缀还不知道（Mac 照案卷，或者问她），一次一款（先开专属佣金、再建链接）；{FOLLOW}")
    job = step_jobs(desk)[0]
    text = note_of(job)
    assert f"要建的是她最近的寄样单 {JST_ORDER}（机器人建的、聚水潭里核验过）上的商品（按顺序）：{DY_ITEM}。" in text
    assert f"达人的抖音 UID 是 {DY_UID}（聚水潭建单时查到的）" in text
    assert f"这一份草稿只填商品 {DY_ITEM} 的 dy.designated_commission" in text
    assert step_of(job)["item"] == DY_ITEM and step_of(job)["packet"] is None
    assert link_events(desk)[0]["source"] == "order"


def test_an_open_commission_goes_straight_to_its_link_and_all_done_makes_nothing(desk):
    """The review's 「link step without a prefix」 case too: the Mac asks her the prefix (no action): nothing told as
    an old worker."""
    verified_order(desk.prm)
    desk.admin("建链接 小美")
    _, commission = mac_drafts(desk, block(DESIGNATED), text="")
    execute(desk, commission)
    mac_runs(desk, record())
    desk.prm.tick()
    _, link = mac_drafts(desk, block(CHANNEL), text="链接：{链接}")      # (the run's link step)
    assert desk.prm.decide(link["id"], "drop")["ok"]
    answer = desk.admin("建链接 小美")                                   # its 专属佣金 is open: the link again
    assert answer.startswith(f"{WHO}：上一次的建链接停在：运营点了「不发」#{link['id']}。准备开专属佣金")
    job = step_jobs(desk)[0]
    assert step_of(job)["action"] == "dy.channel_goods" and step_of(job)["item"] == DY_ITEM
    assert "还不知道前缀就不填平台动作，在回复里问她前缀写什么" in note_of(job)
    _, asks = mac_drafts(desk, None, text="老师，专属链接的标题前缀想写什么呀？")
    swept(desk)
    assert not [t for t in told(desk) if "worker 旧了" in t] and told(desk) == []
    assert run_of(desk)["state"] == "ended" and "前缀还不知道" in run_of(desk)["why"]
    assert desk.prm.decide(asks["id"], "drop")["ok"]
    desk.admin("建链接 小美 【小美专属】")
    _, link = mac_drafts(desk, block(CHANNEL), text="链接：{链接}")
    execute(desk, link)
    mac_runs(desk, record(channel_id="3500000000000000301", link=DY_LINK))
    desk.prm.tick()
    assert run_of(desk)["state"] == "done"
    before = len(step_jobs(desk))
    assert desk.admin("建链接 小美") == (f"{WHO}：她最近的寄样单 …{JST_ORDER[-4:]} 的 1 款的专属佣金都开好、专属链接都建好了"
                                      "（机器人的记录），没再起草")
    assert len(step_jobs(desk)) == before


def test_a_signed_order_with_a_round_of_the_chain_gets_a_run_of_its_own(desk):
    """Signed for: the chain's round asked for the 专属佣金; dropped there.  建链接 is a run of its own: its 专属佣金 and
    then its link (the round's ``chain`` untouched, the deal asking for no links)."""
    verified_order(desk.prm)
    assert desk.prm.deal_action("stage", {"deal_id": the_deal(desk)["id"], "stage": "delivered"})["ok"]
    _, commission = mac_drafts(desk, block(DESIGNATED))
    assert desk.prm.decide(commission["id"], "drop")["ok"]
    chain = dict(the_deal(desk)["chain"])
    answer = desk.admin("建链接 小美")
    assert answer.startswith(f"{WHO}：准备开专属佣金、建专属链接（抖音 UID …{DY_UID[-4:]}）：按「她最近的寄样单」")
    job = step_jobs(desk)[0]
    assert note_of(job).startswith(lc.HEAD.format(what="开专属佣金、建专属链接（抖音）")) and step_of(job)["item"] == DY_ITEM
    _, again = mac_drafts(desk, block(DESIGNATED))
    execute(desk, again)
    mac_runs(desk, record())
    desk.prm.tick()
    assert step_of(step_jobs(desk)[0]) == {"packet": None, "delivered": False, "item": DY_ITEM,
                                           "action": "dy.channel_goods", "prefix": ""}
    assert the_deal(desk)["chain"] == chain and LINK_SLOT not in the_deal(desk)["slots"]


def test_typed_code_on_a_deal_with_a_chain_round_gets_its_own_link(desk):
    """Review of e718542 #1: the typed product's 专属佣金 verified asks for ITS link (the run's), never the round's
    order's link."""
    verified_order(desk.prm)
    assert desk.prm.deal_action("stage", {"deal_id": the_deal(desk)["id"], "stage": "delivered"})["ok"]
    _, commission = mac_drafts(desk, block(DESIGNATED), text="")
    execute(desk, commission)
    mac_runs(desk, record())
    desk.prm.tick()
    while desk.prm._step_job(desk.prm.store.party(the_deal(desk)["party_id"])) is not None:
        mac_drafts(desk, None)                                          # (the round's last step: nothing left)
    answer = desk.admin(f"建链接 小美 {CODE3}")
    assert "准备开专属佣金、建专属链接" in answer and f"按「你给的编码」：{CODE3}" in answer
    before = {j["id"] for j in step_jobs(desk)}
    _, c2 = mac_drafts(desk, block(mapped({**DESIGNATED, "item_id": DY_ITEM2}, CODE3)), text="")
    execute(desk, c2)
    mac_runs(desk, record())
    desk.prm.tick()
    steps = [step_of(j) for j in step_jobs(desk) if j["id"] not in before]
    assert any(s.get("item") == DY_ITEM2 and s.get("action") == "dy.channel_goods" for s in steps), steps
    assert not any(s.get("item") == DY_ITEM and s.get("action") == "dy.channel_goods" for s in steps), steps


def test_dropping_the_runs_draft_never_leaves_the_deal_asking_links(desk):
    """Review of e718542 #2: 「不发」 on the run's 专属佣金 ends it; the order's products get no link step."""
    verified_order(desk.prm)
    assert desk.prm.deal_action("stage", {"deal_id": the_deal(desk)["id"], "stage": "delivered"})["ok"]
    _, commission = mac_drafts(desk, block(DESIGNATED), text="")
    execute(desk, commission)
    mac_runs(desk, record())
    desk.prm.tick()
    while desk.prm._step_job(desk.prm.store.party(the_deal(desk)["party_id"])) is not None:
        mac_drafts(desk, None)
    before = {j["id"] for j in step_jobs(desk)}
    desk.admin(f"建链接 小美 {CODE3}")
    _, c2 = mac_drafts(desk, block(mapped({**DESIGNATED, "item_id": DY_ITEM2}, CODE3)), text="")
    assert desk.prm.decide(c2["id"], "drop")["ok"]
    desk.prm.tick()
    swept(desk)
    new = [step_of(j) for j in step_jobs(desk) if j["id"] not in before]
    assert not any(s.get("item") == DY_ITEM and s.get("action") == "dy.channel_goods" for s in new), new
    assert LINK_SLOT not in the_deal(desk)["slots"] and run_of(desk)["state"] == "ended"


def test_an_older_douyin_order_is_found_with_the_platform_word(desk, clock):
    """Review of e718542 #7: 「建链接 小美 抖音」 takes her newest 抖店 order, not a newer 小红书 one."""
    verified_order(desk.prm, at=clock.now - 86400)
    party = desk.prm.store.party_by_wxid(CREATOR)
    action = platforms.check_action({"action": "jst.sample_order", "shop": "xhs", "item_id": "64f1a2b3c4d5e6f7a8b9c0d1",
                                     "skus": [{"sku_id": "64f1a2b3c4d5e6f7a8b9c0e1", "qty": 1}],
                                     "creator_platform": "xhs", "creator_account": XHS_NO})
    execution = platforms.record("VERIFIED_SUCCESS")
    execution["created"] = {"sample_order_no": "YP2611300000999", "creator_account": XHS_NO}
    desk.prm.store.add_packet(
        deal_id=the_deal(desk)["id"], party_id=party["id"], job_id=None, chat_id=CREATOR, kind="money", text="好",
        attachments=[], intent="", slots={}, stage_proposal="", needs_attention=False, reason="", status="sent",
        decided_at=clock.now, tool="jst.sample_order", platform={"action": action, "preview": {}, "execution": execution},
        now=clock.now)
    assert f"按「她最近的寄样单」…{JST_ORDER[-4:]}：商品 …{DY_ITEM[-4:]}" in desk.admin("建链接 小美 抖音")


def test_a_typed_code_is_douyin_though_her_newest_order_is_xhs(desk, clock):
    verified_order(desk.prm, at=clock.now - 86400)                    # (her UID known: 抖音 possible)
    note(desk, f"小红书号 {XHS_NO}")
    desk.prm.store.update_deal(the_deal(desk)["id"])
    assert "准备开专属佣金" in desk.admin(f"建链接 小美 {CODE1}")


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
            assert step_jobs(d) == [] and run_of(d) is None
        else:
            assert "按「她最近的寄样单」…0777（手动建的，款由 Mac 照聚水潭里这张单认）" in answer
            text = note_of(step_jobs(d)[0])
            assert f"要建的是她最近的寄样单 {number}（手动建的）上的款：照 <sample_status> 里这张单的商品编码。" in text
            assert lc.MAP_RULE in text
            # the Mac maps the order's next product: its link next; nothing left at last: done
            _, commission = mac_drafts(d, block(mapped(DESIGNATED, CODE1)))
            execute(d, commission)
            mac_runs(d, record())
            d.prm.tick()
            assert step_of(step_jobs(d)[0])["item"] == DY_ITEM
            _, link = mac_drafts(d, block(CHANNEL), text="链接：{链接}")
            execute(d, link)
            mac_runs(d, record(channel_id="3500000000000000301", link=DY_LINK))
            d.prm.tick()
            assert f"这一次已经弄完的：{CODE1}。" in note_of(step_jobs(d)[0])
            mac_drafts(d, None)
            assert run_of(d)["state"] == "done"
        d.stop()


# ── what is missing or not plain: one line, nothing made ──────────────────

@pytest.mark.parametrize("text, said", [
    ("", lc.NO_ACCOUNT_TEXT),
    ("抖音号 xm_test1234", lc.NO_UID_TEXT.format(known="（只知道她的抖音号 …1234）")),
    (f"UID {DY_UID}", lc.NO_PRODUCTS_TEXT),
    (f"UID {DY_UID} 小红书号 {XHS_NO}", lc.BOTH_TEXT),
    (f"她不要 {CODE1}（颜色不喜欢），只开 {CODE2} 的，UID {DY_UID}",
     lc.NOTE_DOUBT_TEXT.format(found=f"{CODE1}（那句里有「不要」）、{CODE2}", why=f"{CODE1} 那句里有「不要」")),
    (f"她要货盘 11-16 版的 02、05，UID {DY_UID}",
     lc.NOTE_DOUBT_TEXT.format(found="货盘 11-16（像日期、版本或数量）", why="「货盘 11-16」像日期、版本或数量")),
    (f"货盘 24 款都发过了，她挑了 {CODE1}，UID {DY_UID}",
     lc.NOTE_DOUBT_TEXT.format(found=f"货盘 24款（像日期、版本或数量）、{CODE1}", why="「货盘 24款」像日期、版本或数量")),
    (f"开 {CODE1}，UID {DY_UID}，前缀【小美专属】\n她后来说不要前缀了，用普通的专属链接",
     lc.NOTE_DOUBT_TEXT.format(found=f"{CODE1}、前缀【小美专属】", why="写了前缀【小美专属】，又写了「不要前缀」")),
    (f"开 {CODE1}，UID {DY_UID}。前缀原来定的【小美专属】，她改成【美美专属】了",
     lc.NOTE_DOUBT_TEXT.format(found=f"{CODE1}、前缀【小美专属】、前缀【美美专属】",
                               why="有两个前缀：【小美专属】、【美美专属】")),
])
def test_what_is_missing_or_unclear_is_said_and_nothing_is_made(desk, text, said):
    """Review of e718542 #3, #4: a note that is not plain is never guessed at: what was read, and how to type it."""
    if text:
        note(desk, text)
    assert desk.admin("建链接 小美") == f"{WHO}：{said}"
    assert step_jobs(desk) == [] and link_events(desk) == [] and run_of(desk) is None
    assert LINK_SLOT not in the_deal(desk)["slots"] and desk.to(CREATOR) == []


def test_typed_products_and_prefix_get_past_an_unclear_note(desk):
    note(desk, f"开 {CODE1}，UID {DY_UID}。前缀原来定的【小美专属】，她改成【美美专属】了")
    assert "前缀【美美专属】（你写的）" in desk.admin(f"建链接 小美 {CODE1} 【美美专属】")


def test_a_uid_the_bot_knows_as_another_creators_is_refused(desk):
    """Review of e718542 #8: the note's UID is another registered creator's (her verified sample order): refused,
    whose it looks like not named."""
    desk.prm.register(OTHER, "抖音-阿花", "测试达人")
    verified_order(desk.prm, chat=OTHER)
    note(desk, f"开 {CODE1}，UID {DY_UID}")
    assert desk.admin("建链接 小美") == f"{WHO}：备注里的 UID …{DY_UID[-4:]} 机器人记在另一位达人名下，没起草：核对后再发"
    assert step_jobs(desk) == [] and run_of(desk) is None


def test_a_closed_deal_makes_nothing(desk):
    note(desk, NOTE)
    assert desk.prm.deal_action("stage", {"deal_id": the_deal(desk)["id"], "stage": "closed"})["ok"]
    assert desk.admin("建链接 小美") == f"{WHO}：{lc.CLOSED_TEXT}"
    assert step_jobs(desk) == []


def test_the_platform_word_chooses_between_her_two_accounts(desk):
    note(desk, f"{CODE1} UID {DY_UID} 小红书号 {XHS_NO}")
    assert "准备开专属佣金" in desk.admin("建链接 小美 抖音")


def test_a_stopped_creator_gets_nothing(desk):
    note(desk, NOTE)
    desk.prm.set_active(the_deal(desk)["party_id"], False)
    assert desk.admin("建链接 小美") == "「小美」是停用的达人（不在达人名单里）：没做，请到控制台看"
    assert step_jobs(desk) == [] and run_of(desk) is None


# ── the product asked for, checked ────────────────────────────────────────

@pytest.mark.parametrize("raw, doubt", [
    ({**DESIGNATED, "item_id": DY_ITEM2}, "Mac 没写这一份对应你要的哪一款"),
    (mapped({**DESIGNATED, "item_id": DY_ITEM2}, CODE1), f"这一步要的是{CODE3}，Mac 写的对应是「{CODE1} → …0102」"),
    (mapped({**DESIGNATED, "item_id": DY_ITEM2}, CODE3, DY_ITEM), f"这一步要的是{CODE3}，Mac 写的对应是「{CODE3} → …0101」"),
    (mapped({**DESIGNATED, "item_id": DY_ITEM2}, CODE3), ""),
])
def test_a_draft_of_a_product_not_asked_for_is_flagged(desk, raw, doubt):
    """Review of e718542 #8: the step's draft says which asked code it answers (「对应：<编码> → <商品 ID>」); none, another
    code, another product: 要注意; the notice shows the code asked for next to the product drafted."""
    note(desk, f"UID {DY_UID}")
    desk.admin(f"建链接 小美 {CODE3}")
    _, packet = mac_drafts(desk, block(raw), text="")
    assert packet["needs_attention"] is bool(doubt) and (doubt in packet["reason"] if doubt else True)
    assert packet["meta"]["link_asked"] == f"你要的 {CODE3}：测试主品"
    desk.review.sweep()
    assert f"你要的 {CODE3}：测试主品" in notice_of(desk, packet["id"])


def test_an_order_products_draft_of_another_product_is_flagged(desk):
    verified_order(desk.prm)
    desk.admin("建链接 小美")
    _, packet = mac_drafts(desk, block({**DESIGNATED, "item_id": DY_ITEM2}))
    assert packet["needs_attention"] and f"这一步要的是商品 …{DY_ITEM[-4:]}（商品 …{DY_ITEM[-4:]}），草稿填的是商品 …0102" \
        in packet["reason"]


# ── 小红书: her 口令 plan ──────────────────────────────────────────────────

def test_her_xhs_plan_is_asked_for_and_its_code_goes_to_her_after_执行(desk):
    note(desk, f"小红书号 {XHS_NO}，{CODE1} 也要")
    # (2026-12-03: codes typed name the 口令's styles now, tests/test_prm_xhs_named.py; a 【前缀】 is still none of 小红书's)
    assert desk.admin("建链接 小美 小红书 【小美专属】") == f"{WHO}：{lc.XHS_REFS_TEXT}"
    assert step_jobs(desk) == []
    answer = desk.admin("建链接 小美")
    assert answer == (f"{WHO}：准备小红书口令计划（小红书号 …{XHS_NO[-4:]}）：按「她最近的寄样单」（聚水潭里她发出去过的全部款，"
                      f"几款看预览）；{FOLLOW}")
    job = step_jobs(desk)[0]
    text = note_of(job)
    assert f"creator_platform_id = 她的小红书号 {XHS_NO}（起草备注里写的），items_from = \"samples\"" in text
    assert "口令写 {口令}" in text and "不报佣金比例" in text and "起草备注里写的款不用" in text
    assert step_of(job)["packet"] is None and LINK_SLOT not in the_deal(desk)["slots"]
    _, plan = mac_drafts(desk, block(XHS_ASK, run=XHS_RUN), text="老师，口令是 {口令}，{款数} 款都加进去了～")
    assert plan["status"] == "pending" and plan["tool"] == "xhs.direct_plan" and "link_asked" not in plan["meta"]
    assert desk.admin("建链接 小美") == f"{WHO}：这次的建链接还在做（口令计划：#{plan['id']} 在待审批）：没再起草"
    desk.review.sweep()
    assert desk.admin("执行", quote=head(desk, plan["id"])).startswith(f"#{plan['id']} 已批准执行")
    mac_runs(desk, record(invite_code=XHS_INVITE, item_count="2", group_id=XHS_GROUP))
    desk.prm.tick()
    assert desk.to(CREATOR) == [f"老师，口令是 {XHS_INVITE}，2 款都加进去了～"]
    assert run_of(desk)["state"] == "done"


# ── a person has the deal; another step of hers; the bot's own retries ─────

def test_in_a_takeover_the_run_waits_and_goes_on_when_it_ends(desk):
    note(desk, NOTE)
    assert desk.prm.deal_action("mode", {"deal_id": the_deal(desk)["id"], "mode": "human"})["ok"]
    answer = desk.admin("建链接 小美")
    assert answer.startswith(f"{WHO}：准备开专属佣金、建专属链接") and answer.endswith(
        "；这一步先等着：现在不在副驾驶模式，系统先不起草；切回副驾驶（或者人工接管到期）后会自动起草（好了系统自动派）")
    assert step_jobs(desk) == [] and not [n for n in the_deal(desk)["notices"] if n["key"] == "step"]
    assert desk.admin("建链接 小美").startswith(f"{WHO}：这次的建链接还在做（第 1/2 款：等着：现在不在副驾驶模式")
    desk.admin("副驾驶 小美")
    swept(desk)
    [job] = step_jobs(desk)
    assert f"这一份草稿只管「{CODE1}」这一款" in note_of(job)


def test_a_step_being_drafted_is_not_asked_again(desk):
    note(desk, NOTE)
    desk.admin("建链接 小美")
    assert desk.admin("建链接 小美") == f"{WHO}：这次的建链接还在做（第 1/2 款：Mac 在写这一步）：没再起草"
    assert len(step_jobs(desk)) == 1


def test_another_step_of_hers_waiting_holds_a_new_run(desk):
    verified_order(desk.prm)
    assert desk.prm.deal_action("stage", {"deal_id": the_deal(desk)["id"], "stage": "delivered"})["ok"]
    _, commission = mac_drafts(desk, block(DESIGNATED))             # (the chain's step, waiting for a person)
    assert desk.admin("建链接 小美") == f"{WHO}：已经有一份在等：#{commission['id']}（指定达人专属佣金），先处理它：没再起草"
    assert run_of(desk) is None


def test_a_reply_draft_to_her_does_not_put_the_step_out_of_date(desk):
    note(desk, NOTE)
    desk.admin("建链接 小美")
    _, commission = mac_drafts(desk, block(mapped(DESIGNATED, CODE1)))
    desk.her("在吗")
    reply = desk.mac(text="在的～")
    assert reply["status"] in ("pending", "approved")
    assert desk.prm.store.packet(commission["id"])["status"] == "pending"


def test_a_step_the_bot_retries_by_itself_is_followed_and_never_told(desk):
    """Review of e718542 #5: the Mac could not ask the bot (``platform_held`` unasked): the bot owes the step and sends it
    again itself; nothing is told, the run follows the new job (its mark)."""
    note(desk, NOTE)
    desk.admin("建链接 小美")
    desk.clock.now += SETTLE_SEC + 1
    job = desk.relay.next_job(0, ("prm",))
    body = reply_draft(text="", message_kind="money", intent="", needs_attention=True,
                       reason="这台 Mac 连着几次都问不到 Windows 上的机器人…", platform_held="unasked")
    assert desk.relay.finish(job["id"], {"ok": True, "text": json.dumps(body, ensure_ascii=False), "duration_s": 3})
    desk.relay.tick()
    assert [n for n in the_deal(desk)["notices"] if n["key"] == "step"]
    swept(desk)
    assert told(desk) == [] and run_of(desk)["state"] == "running"
    assert "这一步欠着" not in desk.admin("建链接 小美")             # (in the run: said where it is)
    desk.clock.now += STEP_RETRY_SEC + 1
    desk.prm.tick()                                                  # (sweep_owed_steps sends it again, its mark kept)
    _, packet = mac_drafts(desk, block(mapped(DESIGNATED, CODE1)))
    assert packet["status"] == "pending" and packet["needs_attention"] is False
    swept(desk)
    assert run_of(desk)["step"]["job"] == packet["job_id"] and told(desk) == []


# ── a step that brought no preview: the admin hears why, once ─────────────

def test_an_old_worker_is_named_only_on_evidence(desk):
    """A 专属链接 preview without its agreement (a worker from before 2026-11-09: the bot's check refuses it): the old
    worker named; told once."""
    note(desk, f"开 {CODE1}，UID {DY_UID}，前缀【小美专属】")
    desk.admin("建链接 小美")
    old = block(mapped(CHANNEL, CODE1), run={"steps": ["create", "bind"]})
    _, packet = mac_drafts(desk, old, text="链接：{链接}")
    assert packet["tool"] == "message.send" and lc.REFUSED_MARK in packet["reason"]
    swept(desk)
    [line] = told(desk)
    assert line.startswith(f"建链接 {WHO}：Mac 交回的平台动作没过机器人这边的检查（")
    assert "多半是 Mac 的 worker 旧了" in line and line.endswith(f"不要就「不发 {packet['id']}」")
    swept(desk)
    assert len(told(desk)) == 1


def test_a_step_the_mac_declined_is_said_plainly(desk):
    note(desk, f"开 {CODE1}，UID {DY_UID}，前缀【小美专属】")
    desk.admin("建链接 小美")
    _, packet = mac_drafts(desk, None, text="老师稍等，我这边确认一下～")
    swept(desk)
    [line] = told(desk)
    assert line.startswith(f"建链接 {WHO}：#{packet['id']} 这一步 Mac 没填平台动作（Mac 说：")
    assert "worker 旧了" not in line and line.endswith(f"不要就「不发 {packet['id']}」")


def test_a_failed_job_is_told_masked_and_holds_nothing_up(desk):
    """Review of e718542 #6: the worker's error reaches the admin with her UID and numbers by their last 4."""
    note(desk, f"开 {CODE1}，UID {DY_UID}")
    desk.admin("建链接 小美")
    desk.clock.now += SETTLE_SEC + 1
    job = desk.relay.next_job(0, ("prm",))
    desk.relay.finish(job["id"], {"ok": False, "error": f"预览失败：creator_platform_id {DY_UID} 手机 13800138000",
                                  "duration_s": 1})
    desk.relay.tick()
    swept(desk)
    [line] = told(desk)
    assert DY_UID not in line and "13800138000" not in line and f"…{DY_UID[-4:]}" in line
    assert line.endswith(lc.CHECK_HINT)
    assert desk.admin("建链接 小美").startswith(f"{WHO}：上一次的建链接停在：Mac 没写成这一步（")


def test_an_unknown_action_error_names_the_old_worker(desk):
    note(desk, f"开 {CODE1}，UID {DY_UID}")
    desk.admin("建链接 小美")
    desk.clock.now += SETTLE_SEC + 1
    job = desk.relay.next_job(0, ("prm",))
    desk.relay.finish(job["id"], {"ok": False, "error": "unknown action dy.channel_goods", "duration_s": 1})
    desk.relay.tick()
    swept(desk)
    assert told(desk) == [lc.FAILED_LINE.format(who=WHO, why="unknown action dy.channel_goods", hint=lc.OLD_HINT)]


# ── the record: a restart, and how long it is kept ────────────────────────

def test_the_run_goes_on_from_its_record_after_a_restart_and_goes_after_a_week(desk):
    note(desk, NOTE)
    desk.admin("建链接 小美")
    _, commission = mac_drafts(desk, block(mapped(DESIGNATED, CODE1)))
    desk.prm.link_cmd = lc.LinkCommand(desk.prm, clock=desk.clock)   # (a restart: nothing kept in memory)
    execute(desk, commission)
    mac_runs(desk, record())
    desk.prm.tick()
    assert step_of(step_jobs(desk)[0])["action"] == "dy.channel_goods"
    _, link = mac_drafts(desk, block(CHANNEL), text="链接：{链接}")
    assert desk.prm.decide(link["id"], "drop")["ok"]
    deal_id = the_deal(desk)["id"]
    assert deal_id in desk.prm.link_cmd._deals()
    desk.clock.now += lc.KEEP_SEC
    swept(desk)
    assert run_of(desk) is None and deal_id not in desk.prm.link_cmd._deals()


# ── finding her: the name before the codes; lists; the switch ─────────────

def test_a_piece_of_a_name_is_listed_and_选_runs_it_with_the_codes(desk):
    desk.prm.register(OTHER, "抖音-小美美", "测试达人")
    note(desk, f"UID {DY_UID}", wxid=OTHER)
    assert desk.admin(f"建链接 美 {CODE1}") == f"{ac.SHORT_TEXT}"     # (one character: never a name)
    listed = desk.admin(f"建链接 美美 {CODE1}")
    assert listed.startswith("「美美」只是名字的一部分，对得上 1 位：是她就回「选 1」建链接")
    assert step_jobs(desk) == []
    assert desk.admin("选 1").startswith("抖音-小美美：准备开专属佣金")
    assert f"要建的是运营给的编码（按顺序）：{CODE1}。" in note_of(step_jobs(desk)[0])
    assert desk.admin(f"建链接 小美 {CODE1}") == f"{WHO}：{lc.NO_UID_TEXT.format(known='')}"   # (her whole name: her)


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
    assert d.admin("建链接 小美").endswith(f"一次一款（先开专属佣金、再建链接）；{lc.FOLLOW_CONSOLE}{lc.OFFLINE_TEXT}")
    assert len(step_jobs(d)) == 1
    d.stop()

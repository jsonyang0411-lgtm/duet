"""微信小店（2026-12-09）在达人资料卡和「大脑」里：
- 资料卡（src/prm/account_card.py）：她的视频号「带货 ID」（wx 开头 + 16 位 0-9 a-f）是自己的一种号（``WX_ID``，平台 wx）：
  聊天里听到就记（heard）、从不去聚水潭查、两个说法问管理员一次、「号 名字 带货ID wx…」由人定；不进抖音 / 小红书的用处
  （``card_use.entries``），草稿任务另带 ``meta.card_wx_ids``，worker 只在能做微信小店动作时说一行。
- 大脑：有 worker 说能做（X-Relay-Ops 里的 ``wx_actions``）机器人才提 ``wx_exclusive``，请求里才有她的微信小店专属佣金 /
  专属价；worker 这一侧：规则文件里 wx 的两行只在提了时才在、标题的件数跟着变，草稿要带的 wx 动作照计划留着、计划没让办的
  拿掉，这台电脑不能做时请求里的这件事拿掉。名字、号、AppID 都是编的。
"""

import json

import pytest

from test_prm_account_card import card, card_jobs, clock, command, day, facts, her, made, pid, setup, sweep, told  # noqa: F401
from test_prm_plan import asked, drain, make, plan_jobs, stop, tick
from test_prm_plan import her as plan_her
from test_prm_worker import worker  # noqa: F401

from platform_fakes import WX_CREATOR, WX_ITEM, WX_SHOP
from src.prm import account_card as ac
from src.prm import card_use
from src.prm import plan as pl
from src.prm import platforms
from src.relay.service import job_meta

WX2 = "wx00000000000000b2"                       # another 带货 ID (made up)


# ── 资料卡 ────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("text, found", [
    (f"我的带货ID是 {WX_CREATOR}", [(ac.WX_ID, WX_CREATOR)]),
    (f"视频号带货 id：{WX_CREATOR.upper()}", [(ac.WX_ID, WX_CREATOR)]),            # (capitals: the lower case it is)
    (WX_CREATOR, [(ac.WX_ID, WX_CREATOR)]),                                       # (alone on its line)
    (f"抖音号 dy_mei_0001\n带货ID {WX_CREATOR}", [(ac.WX_ID, WX_CREATOR), (ac.DY_NO, "dy_mei_0001")]),
    (f"你加一下 {WX_CREATOR} 吧", []),                                            # (no word says what it is)
    (f"微信号 {WX_CREATOR}", []),
    ("视频号ID sph1AbCdEfGh", []),                                                 # (a 视频号 ID is none)
    ("带货ID wx000000000000000", []),                                              # (17 characters)
])
def test_her_wx_id_is_read_only_with_a_word_for_it_or_alone(text, found):
    assert ac.numbers_in(text) == found


def test_her_wx_id_is_heard_kept_apart_and_never_looked_up_in_jst(clock, tmp_path, made):  # noqa: F811
    b = setup(clock, tmp_path, made, group=False)
    her(b, f"我的带货ID是 {WX_CREATOR}")
    got = facts(b)
    assert set(got) == {(ac.WX_ID, WX_CREATOR)} and got[(ac.WX_ID, WX_CREATOR)]["state"] == "heard"
    assert [(e["platform"], e["no"], e["state"]) for e in card(b).known(pid(b))] == [("wx", WX_CREATOR, "heard")]
    # (抖音 / 小红书's users of the card never see it; it is read apart)
    assert card_use.entries(b.prm, pid(b)) == []
    assert card_use.wx_ids(b.prm, pid(b)) == [{"no": WX_CREATOR, "state": "heard", "from": "她在私聊里发的",
                                               "conflict": False}]
    for _ in range(3):
        sweep(b, 3600)
    assert card_jobs(b) == []                                         # (聚水潭 knows no such number)
    said_at = facts(b)[(ac.WX_ID, WX_CREATOR)]["said_at"]
    assert command(b, "资料卡 小美") == f"小美的资料卡：\n视频号带货 ID …0001：聊天里说过、还没核（她在私聊里发的，{day(said_at)}）"


def test_her_draft_job_carries_her_wx_id_apart(clock, tmp_path, made):  # noqa: F811
    b = setup(clock, tmp_path, made, group=False)
    her(b, f"带货ID {WX_CREATOR}，能给我开个专属佣金吗")
    meta = b.prm._reply_meta({"party_id": pid(b)})
    assert meta[card_use.WX_KEY] == [{"no": WX_CREATOR, "state": "heard", "from": "她在私聊里发的", "conflict": False}]
    assert card_use.KEY not in meta                                   # (no 抖音 / 小红书 entry: as before)


def test_two_wx_ids_are_asked_once_and_the_owner_picks_or_sets_one(clock, tmp_path, made):  # noqa: F811
    b = setup(clock, tmp_path, made, group=False)
    her(b, f"带货ID {WX_CREATOR}")
    b.clock.now += 60
    her(b, f"不对，带货ID是 {WX2}")
    sweep(b)
    [asked_] = [t for t in told(b) if "两个说法" in t]
    assert asked_.startswith("小美的视频号带货 ID 有两个说法，机器人先不用：\n1. …0001") and WX_CREATOR not in asked_
    assert all(e["conflict"] for e in card(b).known(pid(b)))
    assert card_use.wx_ids(b.prm, pid(b))[0]["conflict"] is True
    assert command(b, "号 小美 2") == "好的，小美的视频号带货 ID 用第 2 个：…00b2，另外的不用了"
    got = facts(b)
    assert (got[(ac.WX_ID, WX_CREATOR)]["state"], got[(ac.WX_ID, WX2)]["state"]) == ("rejected", "confirmed")
    assert card_use.wx_ids(b.prm, pid(b)) == [{"no": WX2, "state": "confirmed", "from": "你确认过的", "conflict": False}]
    # the owner gives it himself
    assert command(b, f"号 小美 带货ID {WX_CREATOR.upper()}") == \
        "好的，小美的视频号带货 ID 记成 …0001（你确认的）：机器人以后用这个"
    assert facts(b)[(ac.WX_ID, WX_CREATOR)]["state"] == "confirmed"
    assert command(b, "号 小美 带货ID sph1AbCdEfGh") == "视频号带货 ID 要是 wx 开头、后面 16 位数字和 a–f：没记"


def test_the_worker_says_her_wx_id_only_while_wechat_is_offered(worker):  # noqa: F811
    meta = {worker.WX_CARD_KEY: [{"no": WX_CREATOR, "state": "heard", "from": "她在私聊里发的", "conflict": False},
                                 {"no": "not-an-id", "state": "confirmed", "from": "", "conflict": False}]}
    assert worker.WX_CARD_KEY == card_use.WX_KEY
    assert worker.wx_card_line(meta) == (f"机器人记着她的视频号带货 ID：{WX_CREATOR}（她在私聊里发的，聊天里说过、还没核）。"
                                         "开微信小店专属佣金、专属价时用它，不要再问她要。")
    assert worker.wx_card_line({}) == "" and worker.wx_card_line({worker.WX_CARD_KEY: "x"}) == ""
    conflict = {worker.WX_CARD_KEY: [{"no": WX_CREATOR, "state": "heard", "from": "", "conflict": True}]}
    assert worker.wx_card_line(conflict).endswith(worker.WX_CARD_CONFLICT)
    job = {"id": 1, "text": "[12-09 10:00] 能开佣金吗", "files": []}
    plain = worker.prm_prompt(job, 7, "小美", "cases/7.md", [], [])
    with_meta = {**job, "meta": meta}
    assert worker.prm_prompt(with_meta, 7, "小美", "cases/7.md", [], []) == plain         # (not offered: as before)
    assert worker.wx_card_line(meta) in worker.prm_prompt(with_meta, 7, "小美", "cases/7.md", [], [], wx=True)


def test_the_shops_own_appid_never_goes_into_the_card_line(worker):  # noqa: F811
    """Review 5 of af6e1ea: a card that holds this computer's shop's AppID (somebody typed it as hers) never puts it into
    a prompt: the line leaves it out (its case, its spaces aside), her real one stays."""
    mine = {"no": WX_CREATOR, "state": "heard", "from": "她在私聊里发的", "conflict": False}
    shop = {"no": WX_SHOP, "state": "confirmed", "from": "运营记的", "conflict": False}
    meta = {worker.WX_CARD_KEY: [shop, mine]}
    assert worker.wx_card_line(meta, WX_SHOP) == worker.wx_card_line({worker.WX_CARD_KEY: [mine]})
    assert worker.wx_card_line({worker.WX_CARD_KEY: [shop]}, f" {WX_SHOP.upper()} ") == ""
    assert WX_SHOP in worker.wx_card_line({worker.WX_CARD_KEY: [shop]})        # (no shop said: as before)
    job = {"id": 1, "text": "[12-09 10:00] 能开佣金吗", "files": [], "meta": meta}
    prompt = worker.prm_prompt(job, 7, "小美", "cases/7.md", [], [], wx=True, wx_shop=WX_SHOP)
    assert WX_SHOP not in prompt and WX_CREATOR in prompt
    assert worker.wx_shop_of({}) == ""


# ── 大脑：机器人这一侧 ─────────────────────────────────────────────────────────

def note_wx(b):
    """A worker that can run 微信小店's actions polls (X-Relay-Ops: plan, wx_actions)."""
    b.relay.note_worker(None, kinds=("prm",), ops=("plan", platforms.WX_OP))


def test_the_wx_tool_is_offered_only_while_a_worker_says_it_can(clock, tmp_path):  # noqa: F811
    b = make(clock, tmp_path)
    try:
        plan_her(b, f"我在视频号带货，带货ID {WX_CREATOR}，能开个专属价吗")
        request = asked(b)["meta"]["plan"]
        assert pl.WX_TOOL not in request["tools"]
        assert "wx_commissions" not in request["state"] and "wx_prices" not in request["state"]
        note_wx(b)
        plan_her(b, "还有这款也要")
        note_wx(b)
        request = asked(b)["meta"]["plan"]
        assert request["tools"][-1] == pl.WX_TOOL
        assert request["state"]["wx_commissions"] == [] and request["state"]["wx_prices"] == []
    finally:
        stop(b)


def test_the_wx_actions_are_the_wx_tools_for_the_comparison():
    assert pl.TOOL_OF["wx.designated_commission"] == pl.TOOL_OF["wx.exclusive_price"] == pl.WX_TOOL
    assert pl.old_tools({"draft": {"action": "wx.exclusive_price"}}) == {pl.WX_TOOL}
    assert pl.action_text({"tool": pl.WX_TOOL, "args": {"what": "黑色那顶"}}) == "微信小店专属佣金 / 专属价（黑色那顶）"


# ── 大脑：worker 这一侧 ────────────────────────────────────────────────────────

def wx_plan(**changes):
    return {"plan_id": 1, "read": "她要微信小店专属价", "reply": "", "actions": [
        {"tool": "wx_exclusive", "args": {"what": "黑色贝雷帽"}, "why": "她要专属价"}], "ask_admin": "", "sure": "high",
        **changes}


def test_the_rules_have_the_wx_lines_only_when_the_tool_is_offered(worker):  # noqa: F811
    p = worker.plan_stage
    rules, _ = p.read_rules()
    assert rules.count("- wx_exclusive") == 2
    off = p.rules_for(rules, ["sample_order"])
    assert "wx_exclusive" not in off and "微信小店" not in off and "## 六件事各是做什么的" in off
    on = p.rules_for(rules, ["sample_order", p.WX_TOOL])
    assert on.count("- wx_exclusive") == 2 and "## 七件事各是做什么的" in on and "- platform_other" not in on
    both = p.rules_for(rules, ["sample_order", p.WX_TOOL, p.GENERIC_TOOL])
    assert "## 八件事各是做什么的" in both and "- platform_other" in both


def test_the_prompt_lists_the_wx_tool_and_what_she_has(worker):  # noqa: F811
    p = worker.plan_stage
    request = {"v": 1, "plan_id": 1, "where": "private", "lines": [{"who": "她", "text": "能开专属价吗", "at": 1.0}],
               "state": {"accounts": [{"platform": "wx", "tail": "…0001", "from": "她在私聊里发的"}],
                         "wx_commissions": [{"item": "0001", "title": "黑色贝雷帽", "state": "开好了"}],
                         "wx_prices": []},
               "tools": ["sample_order", "wx_exclusive"], "brand": ""}
    rules, _ = p.read_rules()
    text = p.plan_prompt(request, rules, now=1.0)
    assert p.TOOL_LINES["wx_exclusive"] in text
    assert "她的平台号：视频号带货 ID，尾号 …0001（她在私聊里发的）" in text
    assert "微信小店专属佣金：尾号 0001「黑色贝雷帽」，开好了" in text and "微信小店专属价：机器人这里没有设过的" in text
    answer = p.read_answer(json.dumps({**wx_plan(), "plan_id": None}), request)
    assert answer["plan"]["actions"][0]["tool"] == "wx_exclusive"
    # (a request that does not offer it: the model's wx action is dropped)
    assert p.read_answer(json.dumps(wx_plan()), {**request, "tools": ["sample_order"]})["plan"]["actions"] == []


def test_the_draft_carries_the_wx_action_the_plan_names_and_nothing_else(worker):  # noqa: F811
    p = worker.plan_stage
    plan, why = p.draft_plan({"plan": {"v": 2, **wx_plan()}})
    assert why == "" and plan["actions"][0]["tool"] == "wx_exclusive"
    shape = p.layout(plan)
    assert shape["actions"] == {"wx.designated_commission", "wx.exclusive_price"} and not shape["outside"]
    assert "微信小店专属佣金 / 专属价（黑色贝雷帽）" in p.draft_block(plan)
    draft = {"platform_action": {"action": "wx.exclusive_price", "item_id": WX_ITEM, "creator_platform_id": WX_CREATOR}}
    p.enforce(draft, None, plan)
    assert draft["platform_action"]["action"] == "wx.exclusive_price"
    other, _ = p.draft_plan({"plan": {"v": 2, **wx_plan(actions=[])}})
    draft = {"platform_action": {"action": "wx.designated_commission", "item_id": WX_ITEM}}
    _, reason, _ = p.enforce(draft, None, other)
    assert "platform_action" not in draft and "微信小店专属佣金" in reason


def test_a_worker_that_cannot_run_them_takes_the_tool_out_of_the_request(worker, tmp_path, monkeypatch):  # noqa: F811
    from platform_fakes import FakeNode
    request = {"v": 1, "tools": ["sample_order", "wx_exclusive"], "lines": []}
    assert worker.plan_wx_tool({"platforms": {}}, request)["tools"] == ["sample_order"]
    node = FakeNode(tmp_path / "mac", monkeypatch)
    assert worker.plan_wx_tool(node.settings(wx=str(node.wx), wx_expect_shop=WX_SHOP), request) is request
    assert worker.plan_wx_tool(node.settings(wx=str(node.wx)), request)["tools"] == ["sample_order"]
    plain = {"v": 1, "tools": ["sample_order"]}
    assert worker.plan_wx_tool({"platforms": {}}, plain) is plain

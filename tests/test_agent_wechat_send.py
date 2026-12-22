"""Kind ``send`` and the tool ``propose_wechat_send``: a reply into a WeChat chat is proposed on the card and typed only when the
operator's own 「执行 N」 is read by code.  Against the fake relay of tests/agent_wechat_support.py.  All data is invented."""

import re
from pathlib import Path

import pytest

from src.agent import proposals as P
from src.agent import sendkind
from src.agent.base import Ctx, ProposeOnly, Registry
from src.agent.sendkind import SendKind, split_messages
from src.agent.tools import wechat_tools
from src.agent.wechat import Relay

from agent_wechat_support import ADMIN, GROUP, HER, PNG, FakeRelay, make_env

OK_TEXT = "好的老师，样品已安排"


class World:
    def __init__(self, tmp_path, monkeypatch):
        self.relay = FakeRelay().start()
        self.settings, self.clock = make_env(tmp_path, self.relay)
        monkeypatch.setattr(sendkind, "DELIVER_WAIT_SEC", 5.0)
        self.kind = SendKind(self.settings, relay=Relay(self.settings, sleep=self.clock.sleep, monotonic=self.clock))
        self.proposals = P.Proposals(self.settings, clock=self.clock, kinds={"send": self.kind})
        self.registry = Registry()
        wechat_tools.register(self.registry, self.settings)
        self.turn = 0
        self.work = Path(self.settings.workspace)

    def ctx(self, session="s1", new_turn=True):
        self.turn += 1 if new_turn else 0
        return Ctx(settings=self.settings, session=session, workspace=self.work, proposals=self.proposals, turn=self.turn)

    def propose(self, chat=HER, text=OK_TEXT, files=None, **ctx):
        args = {"chat": chat, "text": text, **({"files": files} if files is not None else {})}
        return self.registry.call(self.ctx(**ctx), "propose_wechat_send", args)

    def approve(self, number=5001, tail=""):
        return self.proposals.operator_line("s1", f"执行 {number}{tail}")

    def item(self, bundle=5001, n=1):
        return self.proposals._item(self.proposals._q("SELECT * FROM items WHERE bundle = ? AND n = ?", bundle, n)[0])

    def picture(self, rel="outbox/说明.png"):
        path = self.work / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(PNG)
        return rel


@pytest.fixture
def w(tmp_path, monkeypatch):
    world = World(tmp_path, monkeypatch)
    yield world
    world.relay.stop()


# ── the proposal ──

def test_a_proposal_shows_where_what_and_which_files_and_sends_nothing(w):
    rel = w.picture()
    res = w.propose(GROUP, "好的老师，样品已安排\n\n寄出后第一时间把单号发您", [rel])
    assert not res.error and "已列入确认卡 #5001 第 1 项" in res.text and "现在什么都没有做" in res.text
    card = w.proposals.card("s1", 1)
    assert "1. 发微信 · 群「小美合作测试群」" in card and "发到：" not in card and "群里的人都看得到" not in card   # (P12 compact: the title says it)
    assert "内容 1/2：好的老师，样品已安排" in card and "内容 2/2：寄出后第一时间把单号发您" in card
    assert "附件：说明.png" in card and f"图：{rel}" in card and "回「执行 5001」全部执行" in card
    assert "一个字不改" not in card and "（1 项；24 小时内有效，放久了先重新预览）" in card
    assert w.item()["images"] == [rel]
    assert w.relay.posts() == [] and w.relay.went == [] and w.relay.uploads == {}        # (the tool sent nothing, uploaded nothing)


def test_a_private_chat_is_named_as_such_and_has_no_group_warning(w):
    w.settings.card_style = "verbose"                                   # (P12: the lines of a verbose card, as before)
    w.propose(HER)
    card = w.proposals.card("s1", 1)
    assert "发到：「小美测试」的私聊" in card and "群里的人" not in card and "第 1 条（共 1 条）：好的老师，样品已安排" in card
    assert w.item()["title"] == "发微信 · 「小美测试」私聊"


def test_the_text_is_split_at_blank_lines_into_at_most_two_messages(w):
    assert split_messages("一") == ["一"]
    assert split_messages("一\n二\n\n三") == ["一\n二", "三"]
    assert split_messages("一\n\n二\n \n三\n\n\n四") == ["一", "二\n\n三\n\n四"]          # (more parts are joined into the second)
    w.propose(HER, "甲\n\n乙\n\n丙")
    assert w.item()["payload"]["messages"] == ["甲", "乙\n\n丙"]


@pytest.mark.parametrize("text, why", [
    ("好的\x07老师", "控制字符"), ("老师，口令是 {口令}", "占位符"), ("您的号码〈手机1〉", "〈手机N〉"), ("证件〈证件2〉", "〈手机N〉"),
    pytest.param("字" * 1501, "最多 1500", id="发送文字超长"), ("电话 13812345678 打给我", "手机号"), ("电话 138 1234-5678", "手机号"), ("   ", "没有要发的内容")])
def test_words_that_cannot_be_typed_as_they_are_are_refused(w, text, why):
    res = w.propose(HER, text)
    assert res.error and why in res.text and w.proposals.card("s1", 1) == ""


def test_the_chat_must_be_one_the_bot_knows_and_not_the_operators_own(w):
    assert "没有这个 ref" in w.propose("ff" * 6).text or "找不到" in w.propose("ff" * 6).text
    assert w.propose("小美测试").error and "ref" in w.propose("小美测试").text
    res = w.propose(ADMIN)
    assert res.error and "跟店主说话直接在回答里说" in res.text
    w.relay.features = ["chat_peek:1", "agent_events:1"]
    assert "没有打开发送门" in w.propose(HER).text
    w.relay.features = ["chat_peek:1", "agent_send:1", "agent_events:1"]
    w.relay.down = True
    assert w.propose(HER).error
    assert w.proposals._q("SELECT COUNT(*) FROM items")[0][0] == 0


def test_files_must_be_real_files_of_the_work_folder_and_not_order_files(w, monkeypatch):
    ok = w.picture()
    assert not w.propose(HER, OK_TEXT, [ok]).error
    for bad in ("../outside.png", "outbox/没有.png", "/etc/hosts"):
        res = w.propose(HER, OK_TEXT, [bad])
        assert res.error and "工作目录" in res.text
    (w.work / "寄样单").mkdir(exist_ok=True)
    (w.work / "寄样单" / "agent-1.json").write_text("{}", encoding="utf-8")
    assert "单子文件" in w.propose(HER, OK_TEXT, ["寄样单/agent-1.json"]).text
    (w.work / "outbox" / ".hidden.png").write_bytes(PNG)
    assert w.propose(HER, OK_TEXT, ["outbox/.hidden.png"]).error
    many = [w.picture(f"outbox/{i}.png") for i in range(10)]
    assert w.propose(HER, OK_TEXT, many).error
    assert not w.propose(HER, "九个文件一起", many[:9]).error
    monkeypatch.setattr(sendkind, "MAX_FILE_BYTES", 10)
    assert "超过" in w.propose(HER, OK_TEXT, [ok]).text
    (w.work / "outbox" / "空.png").write_bytes(b"")
    assert w.propose(HER, OK_TEXT, ["outbox/空.png"]).error


def test_only_files_is_a_proposal_too(w):
    res = w.propose(HER, "", [w.picture()])
    assert not res.error and "第 1 条" not in w.proposals.card("s1", 1) and "附件：说明.png" in w.proposals.card("s1", 1)
    w.approve()
    assert w.relay.went == [(HER, "", ["说明.png"])]


def test_top30_is_one_matching_picture_per_chat_and_turn(w, tmp_path):
    w.settings.config["prm_workspace"] = str(tmp_path)
    dy, xhs, tb = (f"assets/huopan/货盘-{name}TOP30.jpg" for name in ("抖音", "小红书", "淘宝"))
    old, sheet, product = "assets/huopan/货盘-TOP12.jpg", "assets/货盘.xlsx", "assets/products/单款.jpg"
    category = "assets/huopan/01-马术骑士帽.png"
    for rel in (dy, xhs, tb, old, sheet, product, category):
        (tmp_path / rel).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / rel).write_bytes(PNG)

    for files in ([old], [sheet], [dy, xhs], [xhs, product], [xhs, sheet], [xhs, category], [category, sheet], [tb]):
        refused = w.propose(HER, "老师，小红书货盘请查收", files)
        assert refused.error and "TOP30" in refused.text
    ctx = w.ctx()
    ctx.shared_request = "给老师发小红书货盘"
    wrong = w.registry.call(ctx, "propose_wechat_send", {"chat": HER, "text": "老师，请查收", "files": [dy]})
    assert wrong.error and xhs in wrong.text
    chart = w.registry.call(ctx, "propose_wechat_send", {"chat": HER, "text": "老师，请查收", "files": [category]})
    assert chart.error and "分类图" in chart.text
    assert w.propose(HER, "小红书货盘和表格请查收", [xhs]).error
    assert w.relay.uploads == {} and w.proposals.card("s1", w.turn) == ""

    assert not w.propose(HER, "小红书货盘请查收", [xhs]).error
    assert w.propose(HER, "再来一份", [dy], new_turn=False).error
    assert not w.propose(GROUP, "淘宝货盘", [tb], new_turn=False).error
    assert w.approve().states == ("done", "done")
    assert w.relay.went == [(HER, "小红书货盘请查收", [Path(xhs).name]), (GROUP, "淘宝货盘", [Path(tb).name])]
    assert not w.propose(HER, "货盘里您点名的单款图", [product]).error
    assert not w.propose(HER, "老师，您要的马术骑士帽分类图", [category]).error
    assert not w.propose(HER, "老师，选款表请查收", [w.picture("outbox/选款表.xlsx")]).error


def test_approval_does_not_swap_old_catalogue_when_top30_appears(w, tmp_path):
    w.settings.config["prm_workspace"] = str(tmp_path)
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets/货盘.jpg").write_bytes(PNG)
    assert not w.propose(HER, "货盘请查收", ["assets/货盘.jpg"]).error
    (tmp_path / "assets/huopan").mkdir()
    (tmp_path / "assets/huopan/货盘-抖音TOP30.jpg").write_bytes(PNG)
    assert "TOP30" in w.approve().text
    assert w.item()["state"] == "stale" and not w.relay.went and not w.relay.uploads


# ── the approval ──

def test_the_approval_types_each_message_once_in_order_with_the_files_on_the_last(w):
    rel = w.picture()
    w.propose(HER, "第一句\n\n第二句", [rel])
    done = w.approve()
    assert done.states == ("done",) and "已发出去：2 条，带 1 个文件" in done.text
    assert w.relay.went == [(HER, "第一句", []), (HER, "第二句", ["说明.png"])]
    key = w.item()["key"]
    assert re.fullmatch("[0-9a-f]{32}", key) and list(w.relay.sends) == [f"{key}-1", f"{key}-2"]
    again = w.approve()
    assert "没有还能执行的项" in again.text and len(w.relay.went) == 2


def test_a_retry_of_the_same_approval_cannot_send_twice(w):
    w.propose(HER)
    w.relay.lose_next_post = True                                    # the first post arrives and its answer is lost
    assert w.approve().states == ("done",)
    assert w.relay.sends_to(HER) == [OK_TEXT] and len(w.relay.sends) == 1


def test_a_proposal_that_waited_is_previewed_again_and_runs_when_nothing_changed(w):
    w.propose(HER)
    w.clock.advance(31 * 60)
    done = w.approve()
    assert "预览放久了" not in done.text and done.states == ("done",) and w.relay.sends_to(HER) == [OK_TEXT]


def test_a_chat_that_was_renamed_since_the_preview_is_not_written_to(w):
    w.propose(GROUP)
    w.relay.chats[GROUP]["name"] = "别的群"
    done = w.approve()
    assert "提议的时候叫「小美合作测试群」，现在叫「别的群」" in done.text and w.relay.went == [] and w.relay.posts() == []
    assert w.item()["state"] == "stale"


def test_a_chat_that_became_the_operators_own_or_vanished_is_not_written_to(w):
    w.propose(HER)
    w.relay.admin_ref = HER
    assert "店主自己的聊天" in w.approve().text and w.item()["state"] == "stale"
    w.relay.admin_ref = ADMIN
    w.propose(GROUP)
    del w.relay.chats[GROUP]
    assert "找不到了" in w.approve(5002).text and w.item(5002)["state"] == "stale" and w.relay.went == []


def test_a_file_that_changed_since_the_proposal_is_not_sent(w):
    rel = w.picture()
    w.propose(HER, OK_TEXT, [rel])
    (w.work / rel).write_bytes(PNG + b"1")
    assert "被改过" in w.approve().text and w.relay.went == [] and w.item()["state"] == "stale"


def test_a_bot_that_cannot_be_reached_leaves_the_proposal_waiting(w):
    w.propose(HER)
    w.relay.down = True
    assert "联系不上" in w.approve().text and w.item()["state"] == "proposed"
    w.relay.down = False
    assert w.approve().states == ("done",)


def test_nothing_went_is_failed_and_the_second_message_is_not_even_posted(w):
    w.propose(HER, "甲\n\n乙")
    w.relay.outcomes = ["failed:chat_gone: x"]
    done = w.approve()
    assert done.states == ("failed",) and "什么都没发" in done.text and "找不到这个聊天" in done.text
    assert len(w.relay.sends) == 1 and w.relay.went == []
    w.propose(HER, "甲\n\n乙")                                          # (a failed one blocks nothing: it can be proposed again)
    assert w.approve(5002).states == ("done",)


def test_the_second_message_failing_after_the_first_went_is_unknown_with_the_count(w):
    w.propose(HER, "甲\n\n乙")
    w.relay.outcomes = ["sent", "failed:chat_gone: x"]
    done = w.approve()
    assert done.states == ("unknown",) and "发出去了 1 条，第 2 条没有发出去" in done.text and "已处理 5001 的 1" in done.text
    assert w.relay.went == [(HER, "甲", [])]


@pytest.mark.parametrize("outcomes, said", [
    (["indeterminate:send_error"], "第 1 条不确定"),
    (["sent", "indeterminate:send_error"], "发出去了 1 条，第 2 条不确定"),
    (["failed:sent_so_far=1/2; send_error"], "第 1 条不确定（只发出去了一部分"),
    (["partial"], "只发出去了一部分"),
    (["stuck"], "还没来得及发"),
], ids=["indeterminate", "second indeterminate", "half sent (older bot)", "partial", "timeout while queued"])
def test_an_uncertain_send_is_unknown_and_the_same_words_to_the_same_chat_are_not_proposed_until_it_is_settled(w, outcomes, said):
    w.propose(HER, "甲\n\n乙")
    w.relay.outcomes = outcomes
    done = w.approve()
    assert done.states == ("unknown",) and said in done.text and "别重发同样的话" in done.text
    w.relay.outcomes = []
    again = w.propose(HER, "甲\n\n乙")                                  # the same words, the same chat: not on a second card
    assert again.error and "同样的话已经在确认卡 #5001 第 1 项上了（结果不确定）" in again.text
    w.propose(HER, "别的话")                                            # other words: not blocked
    assert w.approve(5002).states == ("done",)
    w.propose(GROUP, "甲\n\n乙")                                        # the same words to another chat: not blocked
    assert w.approve(5003).states == ("done",)
    assert "记下了" in w.proposals.operator_line("s1", "已处理 5001 的 1").text
    assert not w.propose(HER, "甲\n\n乙").error and w.approve(5004).states == ("done",)     # (he looked: the same words can go again)


# ── a hand reply, and the tools' reach ──

def test_a_reply_by_hand_voids_the_proposed_sends_of_that_chat_only(w):
    w.propose(HER, "甲")
    w.propose(HER, "乙")
    w.propose(GROUP, "丙")
    w.approve(5001)
    voided = w.proposals.stale_sends(HER, "店主已经亲手回过了")
    assert voided == [(5002, 1, "发微信 · 「小美测试」私聊")]                   # (the done one is not touched, the other chat's neither)
    assert w.item(5001)["state"] == "done" and w.item(5002)["state"] == "stale" and w.item(5003)["state"] == "proposed"
    assert "结果：店主已经亲手回过了" in w.proposals._render(5002)
    assert "没有还能执行的项" in w.approve(5002).text and w.relay.sends_to(HER) == ["甲"]
    assert w.proposals.stale_sends(HER, "又一次") == []


def test_no_tool_can_reach_the_stale_door_the_client_s_send_or_an_executor(w):
    ctx = w.ctx()
    assert isinstance(ctx.proposals, ProposeOnly) and ProposeOnly.__slots__ == ("propose",)
    assert not hasattr(ctx.proposals, "stale_sends") and not hasattr(ctx.proposals, "operator_line")
    root = Path(sendkind.__file__).parent
    for source in (root / "tools").glob("*.py"):
        text = source.read_text(encoding="utf-8")
        found = re.search(r"\.stale_sends\(|\.deliver\(|\.upload\(|\.operator_line\(|\bRelay\(|\.relay\(|\.kinds\b|\.send\(", text)
        assert not found, f"{source.name} reaches {found and found.group(0)}"

    def callers(pattern):
        return sorted(f.name for f in root.glob("*.py") if re.search(pattern, f.read_text(encoding="utf-8")))

    assert callers(r"\.stale_sends\(") == ["marking.py", "proposals.py", "watch.py"]    # (code only: operator hand-reply, ignore mark, and newer executed send)
    assert callers(r"\.deliver\(") == ["outbox.py", "sendkind.py"]       # (the operator's mail, and the approved send)
    assert callers(r"\bkind\.execute\(") == ["proposals.py"]            # (an executor runs from Proposals.operator_line only)

"""2026-12-16: the five small fixes after a morning of P10–P12 on the shop's computer.

* the operator's other ways of saying 「清全部卡」 are code's (``watch._CARD_COMMANDS``); 「全部取消」 quoting a card is that
  card's 「取消 N」;
* the 口令 and her 专属链接 an execution made reach the model (``kinds.MODEL_SEES``), never the stored record's 口令;
* a 口令 of xhs.direct_plan whose 「执行」 would write nothing is no card but words (``kinds._idle_plan``);
* a platform's alert keeps the quiet hours (owed, given once they end) and an outage that lasts is told at doubling gaps up
  to ``agent.platform_alert_max_hours`` (``health.PlatformHealth``);
* compact cards: each side of an overwrite cut at 60 characters (``changes.short_overwrite``), a platform card without
  「做了会怎样」 and with a product's full title said once.

Every name, number, link and chat is invented."""

import copy
import json

import pytest

from agent_wechat_support import HER, OTHER
from agent_writes_support import Env
from platform_fakes import DY_ITEM, DY_LINK, DY_UID, XHS_ITEM, XHS_ITEM2
from test_agent_p8_resilience import alerts, hd, meets_outage, quiet_hours  # noqa: F401  (``hd``: the fixture)
from test_agent_loop import rep
from test_agent_watch import C, Door
from test_agent_writes_platform import _canned, env, node  # noqa: F401  (``env``, ``node``: the fixtures)

from src.agent import changes
from src.agent import health as H
from src.agent import kinds
from src.agent import settings as agent_settings
from src.agent import watch

HOUR = 3600.0
NOW = 1_800_000_000.0


@pytest.fixture
def d(tmp_path, monkeypatch):
    door = Door(tmp_path, monkeypatch)
    yield door
    door.stop()


# ═══ 1  clearing the cards: every way he says it is code's ═══════════════════════════════════════════════════════════════

CLEAR_ALL = ["清空确认卡", "清确认卡", "清空待确认", "清空待办", "清空卡", "清卡", "全部取消", "取消全部"]


@pytest.mark.parametrize("words", CLEAR_ALL)
def test_each_way_he_says_clear_the_cards_clears_them_without_the_model(d, words):
    d.propose(OTHER, text="第一张卡", session="one")
    d.propose(HER, text="第二张卡", session="two")
    d.operator_says(words)
    assert d.item(5001)["state"] == "cancelled" and d.item(5002)["state"] == "cancelled"
    assert "已清全部卡 2 张" in d.told()[-1] and d.client.calls == [] and d.relay.sends_to(HER) == []


@pytest.mark.parametrize("words", CLEAR_ALL)
def test_the_words_are_a_whole_line_command(words):
    assert watch._parse_card_command(words) == "all" and watch._parse_card_command(f" {words}。") == "all"
    assert watch._is_approval_line({"kind": "text", "text": words})
    assert watch._parse_card_command(f"帮我{words}吧，然后看下她的单") is None             # (inside a longer sentence: words)


@pytest.mark.parametrize("words", ["全部取消", "取消全部"])
def test_all_cancel_quoting_a_card_cancels_that_card_alone(d, words):
    d.propose(OTHER, text="第一张卡", session="one")
    d.propose(HER, text="第二张卡", session="two")
    d.operator_says(words, quote=f"{C}确认卡 #5002（1 项；…）\n1. 发微信 · 「小美测试」私聊")
    assert d.item(5002)["state"] == "cancelled" and d.item(5001)["state"] == "proposed"
    assert "取消了 #5002" in d.told()[-1] and d.client.calls == []


# ═══ 2  the 口令 and the link an execution made reach the model ════════════════════════════════════════════════════════

def test_her_link_reaches_the_model_after_the_execution(env, monkeypatch):
    """2026-12-16: her 专属链接 is made to be handed out: the model reads it to write her reply or fill a form, instead of
    the operator pasting it back.  Her account stays by its last 4."""
    channel = {"action": "dy.channel_goods", "item_id": DY_ITEM, "creator_platform_id": DY_UID, "title_prefix": "【测试专属】"}
    link = DY_LINK                                                                 # (on 抖店's own host: no other is kept)
    rec = env.platforms.record("VERIFIED_SUCCESS")
    rec["steps"] = [{"name": "channel", "execute": True, "outcome": "VERIFIED_SUCCESS"}]
    rec["created"] = {"channel_id": "CH-TEST-0001", "link": link}
    _canned(env, monkeypatch, channel, {"steps": ["channel"]}, rec)
    out = env.call("propose_platform_action", channel)
    assert not out.error, out.text
    done = env.proposals.operator_line("s1", "执行 1")
    assert f"专属链接 {link}" in done.note and "渠道品 ID CH-TEST-0001" in done.note
    assert "已经给运营看了" not in done.note and DY_UID not in done.note
    assert link in done.text                                                       # (and the operator has it too)


def test_a_made_value_reaches_the_model_on_one_line_and_never_too_long():
    assert set(kinds.MODEL_SEES) >= {"invite_code", "link"}
    assert kinds._model_value("link", "https://example.invalid/a\nb", ()) == f"https://example.invalid/a{kinds.LINE_MARK}b"
    assert len(kinds._model_value("link", "https://example.invalid/" + "x" * 900, ())) == kinds.MODEL_VALUE_MAX
    assert kinds._model_value("invite_code", "KOULIN8899", ()) == "KOULIN8899"
    assert kinds._model_value("link", f"https://example.invalid/{DY_UID}", (DY_UID,)).find(DY_UID) == -1


# ═══ 3  a 口令 that would write nothing is no card ═══════════════════════════════════════════════════════════════════════

PLAN = {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01", "items_from": "samples", "commission_rate": "25"}
ASKED = {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01", "items_from": "samples"}


def coupons(make=(), have=(XHS_ITEM, XHS_ITEM2), skip=()):
    return {"nick": "测试", "ratio": "9", "start": 0, "end": 0, "make": list(make), "have": list(have), "skip": list(skip)}


def her_plan(steps=("code", "coupons"), **spec):
    return {"steps": list(steps), "group_id": "77001", "buyer_id": "buyer-test-01", "name": "达人合作测试计划",
            "items": [{"item_id": XHS_ITEM}, {"item_id": XHS_ITEM2}], "coupons": coupons(**spec)}


def test_her_running_plan_with_every_coupon_already_is_no_card_but_words(env, monkeypatch):
    _canned(env, monkeypatch, PLAN, her_plan(), env.platforms.record("VERIFIED_SUCCESS"))
    out = env.call("propose_platform_action", ASKED)
    assert out.error and "不用出确认卡" in out.text and "「达人合作测试计划」" in out.text and "这次要的 2 款都在里面" in out.text
    assert "买手后台「定向计划」" in out.text and "就提议 xhs.coupon_replace：先结束旧券再按现在的价建新券" in out.text
    assert env.rows() == [] and "buyer-test-01" not in out.text


@pytest.mark.parametrize("run", [
    her_plan(make=[{"item_id": XHS_ITEM2, "price": 19900, "discount": 2000, "name": "测试-渔夫帽-9折"}], have=[XHS_ITEM]),
    her_plan(have=[XHS_ITEM], skip=[{"item_id": XHS_ITEM2, "why": "读不到这款现在的售价：不建券"}]),
    her_plan(steps=("add", "code", "coupons")),
    her_plan(steps=("create", "code", "coupons")),
    {"steps": ["code"], "group_id": "77001", "buyer_id": "buyer-test-01", "name": "达人合作测试计划",
     "items": [{"item_id": XHS_ITEM}]},
], ids=["a coupon to make", "a product without one", "a product to add", "a new plan", "coupons off: the read is the card"])
def test_a_plan_that_writes_something_or_only_reads_its_koulin_is_still_a_card(env, monkeypatch, run):
    _canned(env, monkeypatch, PLAN, run, env.platforms.record("VERIFIED_SUCCESS"))
    out = env.call("propose_platform_action", ASKED)
    assert not out.error, out.text
    assert len(env.rows()) == 1 and "不用出确认卡" not in out.text


def test_the_idle_rule_is_only_the_koulin_of_xhs():
    assert kinds._idle_plan({"action": "dy.channel_goods"}, her_plan()) == ""
    assert kinds._idle_plan(PLAN, {**her_plan(), "coupons": None}) == ""
    assert kinds._idle_plan(PLAN, her_plan(have=())) == ""                       # (nothing at all: not this case)
    assert kinds._idle_plan(PLAN, None) == "" and kinds._idle_plan(None, her_plan()) == ""
    assert kinds._idle_plan(PLAN, {**her_plan(), "name": ""}).count("（没有名字）") == 1


# ═══ 4  a platform's alert: the quiet hours, and the gaps of an outage that lasts ═══════════════════════════════════════

def test_an_outage_that_lasts_is_told_at_doubling_gaps_up_to_the_longest():
    h = H.PlatformHealth({}, hours=2.0, max_hours=12.0)
    assert h.note_down("dy", NOW, why="抖店登录失效") is True and h.next_gap("dy") == 2 * HOUR
    assert h.note_down("dy", NOW + 2 * HOUR - 1) is False
    assert h.note_down("dy", NOW + 2 * HOUR) is True and h.next_gap("dy") == 4 * HOUR
    assert h.note_down("dy", NOW + 6 * HOUR - 1) is False and h.alerted("dy", NOW + 6 * HOUR - 1)
    assert h.note_down("dy", NOW + 6 * HOUR) is True and h.next_gap("dy") == 8 * HOUR
    assert h.note_down("dy", NOW + 14 * HOUR) is True and h.next_gap("dy") == 12 * HOUR       # (16 hours: the longest is 12)
    assert h.note_down("dy", NOW + 26 * HOUR - 1) is False and h.note_down("dy", NOW + 26 * HOUR) is True
    assert h.state["dy"]["alerts"] == 5
    h.note_up("dy", NOW + 27 * HOUR)
    assert "alerts" not in h.state["dy"]
    assert h.note_down("dy", NOW + 28 * HOUR) is True and h.next_gap("dy") == 2 * HOUR       # (a new outage starts again)


@pytest.mark.parametrize("longest", [None, 0.0, 1.0, 2.0])
def test_without_a_longer_gap_every_alert_is_one_window_apart(longest):
    h = H.PlatformHealth({}, hours=2.0, max_hours=longest)
    for n in range(4):
        assert h.note_down("xhs", NOW + n * 2 * HOUR, why="千帆登录失效") is True and h.next_gap("xhs") == 2 * HOUR
    assert H.PlatformHealth({}, hours=0, max_hours=12.0).note_down("jst", NOW) is True       # (0: every time, as before)


def test_an_alert_due_in_the_quiet_hours_is_owed_and_given_once_they_are_over():
    h = H.PlatformHealth({}, hours=2.0, max_hours=12.0)
    assert h.note_down("dy", NOW, why="抖店登录失效", night=True) is False
    assert h.owes("dy") and h.alerted("dy", NOW) and h.state["dy"]["told"] is False
    assert h.note_down("dy", NOW + 3 * HOUR, night=True) is False and h.owes("dy")          # (the whole night: nothing)
    assert h.take_owed(NOW + 8 * HOUR) == [("dy", "抖店登录失效")]
    assert not h.owes("dy") and h.state["dy"]["told"] is True and h.state["dy"]["alerts"] == 1
    assert h.take_owed(NOW + 8 * HOUR + 60) == []                                           # (once)
    assert h.note_down("dy", NOW + 9 * HOUR) is False and h.note_down("dy", NOW + 10 * HOUR) is True


def test_what_comes_back_in_the_night_owes_nothing_and_his_own_read_is_not_owed():
    h = H.PlatformHealth({}, hours=2.0, max_hours=12.0)
    h.note_down("xhs", NOW, why="千帆登录失效", night=True)
    got = h.note_up("xhs", NOW + HOUR)
    assert got["told"] is False and not h.owes("xhs") and "owed" not in h.state["xhs"]
    assert h.take_owed(NOW + 8 * HOUR) == []
    assert h.note_down("jst", NOW, why="聚水潭登录过期", quiet=True, night=True) is False     # (he read it himself)
    assert not h.owes("jst") and h.state["jst"]["told"] is True and h.take_owed(NOW + 8 * HOUR) == []


def test_the_count_and_the_owed_alert_survive_a_restart_and_nothing_else_is_kept():
    entry = {"down": True, "since": NOW, "alerted_at": NOW, "probed_at": 0.0, "told": True, "why": "抖店登录失效",
             "held": [], "alerts": 3, "owed": True}
    assert H.clean({"dy": entry})["dy"] == entry
    for bad in ({"alerts": 0}, {"alerts": True}, {"alerts": H.ALERTS_KEPT + 1}, {"alerts": "3"}, {"owed": "yes"}):
        kept = H.clean({"dy": {**entry, "alerts": None, "owed": None, **bad}})["dy"]
        assert "alerts" not in kept and "owed" not in kept
    h = H.PlatformHealth(H.clean({"dy": entry}), hours=2.0, max_hours=12.0)
    assert h.next_gap("dy") == 8 * HOUR and h.owes("dy")


def test_the_alert_says_how_it_will_be_repeated():
    text = H.alert_text("dy", "抖店登录失效", "「小美测试」", 2.0, 12.0, quiet_hours=True)
    assert "2 小时内不再重复提醒" in text and "一直没恢复的话，提醒间隔逐次拉长，最长 12 小时。" in text
    assert text.endswith("夜里静默时段不提醒，静默结束时还没恢复再提醒一次。")
    assert "逐次拉长" not in H.alert_text("dy", hours=2.0, cap=2.0) and "静默" not in H.alert_text("dy")
    assert "逐次拉长" not in H.alert_text("dy", hours=0, cap=12.0)
    owed = H.alert_text("dy", "抖店登录失效", "「小美测试」", 4.0, 12.0, overnight=True)
    assert owed.startswith("【平台掉线】抖音（抖店 / 百应）登录掉了（静默时段里掉的，到现在还没恢复）：抖店登录失效。")
    assert "看「小美测试」时发现的" not in owed


def test_the_longest_gap_is_a_setting_with_a_safe_default(tmp_path, monkeypatch):
    e = Env(tmp_path, monkeypatch)
    assert e.settings.platform_alert_max_hours == 12.0 and agent_settings.DEFAULTS["platform_alert_max_hours"] == 12.0
    config = json.loads((e.home / "config.json").read_text(encoding="utf-8"))
    for good in (0, 24, 72, 6.5):
        config["agent"]["platform_alert_max_hours"] = good
        (e.home / "config.json").write_text(json.dumps(config), encoding="utf-8")
        assert agent_settings.load().platform_alert_max_hours == float(good)
    for bad in (-1, 73, "often", True):
        broken = copy.deepcopy(config)
        broken["agent"]["platform_alert_max_hours"] = bad
        (e.home / "config.json").write_text(json.dumps(broken), encoding="utf-8")
        with pytest.raises(agent_settings.SettingsError, match="platform_alert_max_hours"):
            agent_settings.load()


def test_an_outage_met_in_the_quiet_hours_is_told_once_when_they_end(hd):
    quiet_hours(hd, -60, 120)                                                     # (T0 is in them; they end two hours on)
    meets_outage(hd, HER)
    assert hd.told() == [] and hd.w.health.owes("dy")                             # (nor the look's own notice of it)
    assert sum("静默时段，等结束了还没恢复再告诉店主" in line for line in hd.logs) == 1
    for _ in range(11):
        hd.step(10 * 60)
    assert hd.told() == [] and len(hd.asked) == 11                                # (asked all along, said nothing)
    assert sum("静默时段，等结束了还没恢复再告诉店主" in line for line in hd.logs) == 1
    hd.step(10 * 60)                                                              # (two hours on: the quiet hours are over)
    assert len(alerts(hd)) == 1 and len(hd.told()) == 1
    assert "（静默时段里掉的，到现在还没恢复）" in alerts(hd)[0] and "夜里静默时段不提醒" in alerts(hd)[0]
    for _ in range(6):
        hd.step(10 * 60)
    assert len(alerts(hd)) == 1                                                   # (once, then the window as ever)
    saved = json.loads((hd.settings.agent_home / "watch.json").read_text(encoding="utf-8"))["platform_health"]["dy"]
    assert saved["alerts"] == 1 and "owed" not in saved


def test_an_outage_that_comes_back_in_the_quiet_hours_is_never_said(hd):
    quiet_hours(hd, -60, 120)
    meets_outage(hd, HER)
    hd.dy_up[0] = True                                                            # (he logged in again in the night)
    hd.client.replies += [rep("", ("platform_read", {"action": "dy.shop_goods"})), rep("接着办完了")]
    hd.step(10 * 60)
    for _ in range(3):
        hd.step(30)
    assert not hd.w.health.is_down("dy") and hd.told() == []                     # (its chat goes on; nothing is said)
    for _ in range(13):
        hd.step(10 * 60)
    assert hd.told() == []                                                        # (and nothing is owed in the morning)


def test_an_outage_that_lasts_in_the_day_is_told_again_after_two_then_four_hours(hd):
    meets_outage(hd, HER)
    assert len(alerts(hd)) == 1 and "提醒间隔逐次拉长，最长 12 小时" in alerts(hd)[0]
    for _ in range(12):
        hd.step(10 * 60)
    assert len(alerts(hd)) == 2 and "4 小时内不再重复提醒" in alerts(hd)[1]           # (two hours on; the next in four)
    for _ in range(23):
        hd.step(10 * 60)
    assert len(alerts(hd)) == 2                                                   # (3 h 50 min after the second: nothing)
    hd.step(10 * 60)
    assert len(alerts(hd)) == 3 and "8 小时内不再重复提醒" in alerts(hd)[2]


# ═══ 5  compact cards: an overwrite cut, a platform card without boilerplate ═══════════════════════════════════════════════

LONG_OLD = "旧" * 70
LONG_NEW = "新" * 90


def test_each_side_of_a_long_overwrite_is_cut_on_a_compact_card():
    write = f"B2: 「{LONG_OLD}」 → 「{LONG_NEW}」{changes.OVERWRITE}"
    short = changes.short_overwrite(write)
    assert short == f"B2: 「{'旧' * 60}…」 → 「{'新' * 60}…」{changes.OVERWRITE}（全文见附件）"
    record = {"file": "表.xlsx", "source": "模板.xlsx", "pictures": [], "warnings": [],
              "writes": [write, f"C3: 「旧」 → 「新」{changes.OVERWRITE}"]}
    lines = changes.compact_lines(record)
    assert lines[1] == f"  覆盖：{short}" and lines[2] == f"  覆盖：C3: 「旧」 → 「新」{changes.OVERWRITE}"
    assert f"  {write}" in changes.card_lines(record)                            # (verbose: whole, as before)


@pytest.mark.parametrize("write", [
    f"B2: 「{'旧' * 60}」 → 「{'新' * 60}」{changes.OVERWRITE}",                     # (60 each: as it is)
    f"D4: 「短」 → 12{changes.OVERWRITE}",                                         # (a number, not quoted)
    "C7: (空) → 「x」",                                                            # (no overwrite)
    f"handle「标题」: 「旧标题」 → 「新标题」{changes.OVERWRITE}",                    # (a deck's text)
])
def test_a_short_overwrite_or_another_line_is_left_as_it_is(write):
    assert changes.short_overwrite(write) == write


def test_only_the_cut_side_is_cut():
    old_cut = changes.short_overwrite(f"B2: 「{LONG_OLD}」 → 「新」{changes.OVERWRITE}")
    assert old_cut == f"B2: 「{'旧' * 60}…」 → 「新」{changes.OVERWRITE}（全文见附件）"
    new_cut = changes.short_overwrite(f"B2: 「旧」 → {'9' * 61}{changes.OVERWRITE}")
    assert new_cut == f"B2: 「旧」 → {'9' * 60}…{changes.OVERWRITE}（全文见附件）"


TITLE = "测试羊毛渔夫帽冬季保暖加厚款"


def titled_plan(env, monkeypatch):
    """A 口令 preview whose coupon line names the product its 商品 line named (the same title, the same id's last 4)."""
    from test_agent_writes_platform import canned_prices
    canned_prices(monkeypatch)
    facts = [{"label": "商品 1", "value": f"{TITLE}（ID 尾号 {XHS_ITEM[-4:]}，售价 199 元）：佣金 25%"},
             {"label": "券 1", "value": f"{TITLE}（ID 尾号 {XHS_ITEM[-4:]}）：售价 199 元 → 满 199 减 20，直播价 179 元；"
                                       "券「测试-渔夫帽-9折」"}]
    run = {"steps": ["create", "code", "coupons"], "name": "", "items": [{"item_id": XHS_ITEM}],
           "coupons": coupons(make=[{"item_id": XHS_ITEM, "price": 19900, "discount": 2000, "name": "测试-渔夫帽-9折"}],
                              have=())}
    monkeypatch.setattr(env.platforms, "preview", lambda raw, cfg, **k: {
        "verdict": "ready", "action": PLAN, "problems": [], "facts": facts, "steps": [], "run": run})


def test_a_compact_platform_card_says_a_title_once_and_no_boilerplate(env, monkeypatch):
    titled_plan(env, monkeypatch)
    out = env.call("propose_platform_action", ASKED)
    assert not out.error, out.text
    card = env.proposals.card("s1", env.turn)
    assert f"商品 1：{TITLE}（ID 尾号 {XHS_ITEM[-4:]}，售价 199 元）" in card
    assert f"券 1：{TITLE[:kinds.TITLE_SHORT]}…（ID 尾号 {XHS_ITEM[-4:]}）：售价 199 元" in card
    assert card.count(TITLE) == 1 and "做了会怎样" not in card


def test_a_verbose_platform_card_keeps_every_title_and_what_it_does(env, monkeypatch):
    env.settings.card_style = "verbose"
    titled_plan(env, monkeypatch)
    out = env.call("propose_platform_action", ASKED)
    assert not out.error, out.text
    card = env.proposals.card("s1", env.turn)
    assert card.count(TITLE) == 2 and "做了会怎样：" in card


@pytest.mark.parametrize("value, got", [
    (f"{TITLE}（ID 尾号 0d1x）：第二次", f"{TITLE[:10]}…（ID 尾号 0d1x）：第二次"),
    (f"A0000000001 → {TITLE}（ID 尾号 0d1x）：已经在她的计划里", f"A0000000001 → {TITLE[:10]}…（ID 尾号 0d1x）：已经在她的计划里"),
    (f"另一顶帽子的名字很长很长很长（ID 尾号 0d1x）", "另一顶帽子的名字很长很长很长（ID 尾号 0d1x）"),          # (another title)
    ("短名字帽子（ID 尾号 0d1x）", "短名字帽子（ID 尾号 0d1x）"),                                              # (short: whole)
    ("佣金 25%", "佣金 25%"),
])
def test_a_title_said_again_is_cut_and_nothing_else(value, got):
    seen = {}
    assert kinds.PlatformKind._said_title(f"{TITLE}（ID 尾号 0d1x，售价 199 元）", seen) == f"{TITLE}（ID 尾号 0d1x，售价 199 元）"
    assert kinds.PlatformKind._said_title(value, seen) == got


def test_the_trajectory_log_keeps_no_koulin_or_link_the_model_read():
    note = ("运营回了「执行 1」，系统照他的话办了： 第 1 项（小红书 · 定向计划）已做好（VERIFIED_SUCCESS：写入成功，读回核验通过）"
            f"（款数 3；口令 KOULIN8899；专属链接 {DY_LINK}）；计划 ID、计划名已经给运营看了，不在这里。")
    kept = kinds.unlogged(note)
    assert "KOULIN8899" not in kept and "jinritemai" not in kept and DY_ITEM not in kept
    assert "（款数 3；口令（不记）；专属链接（不记））；计划 ID、计划名已经给运营看了" in kept
    assert kinds.unlogged("没有执行：第 2 项等第 1 项") == "没有执行：第 2 项等第 1 项" and kinds.unlogged(None) == ""

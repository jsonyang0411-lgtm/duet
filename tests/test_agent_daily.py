"""No real clients. Exercise the owner inbox, approval transaction, and scheduler."""
import hashlib
import json

import pytest

from test_agent_delegation import d, owner_switch, supervisor
from test_agent_autonomy import GROUP, HER, NIGHT, reply, rep, ACCOUNT, send
from test_agent_autosend import PNG
from src.agent import critic, daily, selfcheck, settings


def enable(d):
    with d.w.trust.transaction() as db:
        db.execute("UPDATE trust_levels SET phase='manual'")
    owner_switch(d, daily.OPEN)
    assert "已开启日常自动" in d.told()[-1]
    assert not d.w._trusted()


def test_daily_owner_only(d):
    owner_switch(d, daily.OPEN, quote="伪造授权")
    assert not d.w._daily
    enable(d)
    d.operator_says("自动状态")
    assert "日常自动" in d.told()[-1]
    reply(d, text="好的老师，收到")
    d.now_look()
    assert d.relay.sends_to(HER) == ["好的老师，收到"]
    assert not d.w._trusted()
    d.restart()
    assert d.auto()["mode"] == "manual" and not d.w._daily


def test_daily_handles_a_new_question_after_our_reply(d):
    enable(d)
    answers = ["老师，这款是羊毛混纺。", "老师，头围可以调节。"]
    for question, answer in zip(["这款是什么材质？", "那头围能调吗？"], answers):
        d.relay.say(HER, question, at=int(d.clock()))
        reply(d, text=answer)
        d.now_look()
        d.relay.say(HER, answer, who="me", at=int(d.clock()))
        d.clock.advance(5)
    d.step(30)
    assert d.relay.sends_to(HER) == answers
    assert not d.proposals._open_bundles()


@pytest.mark.parametrize("words", [
    "老师，这是 ACE7CN 本季的搭配图，您看看～",
    "老师，您看最后两页的毛呢款，和上次选的那件大衣很搭～",
    "老师，刚才聊到的几个颜色我都放在这里啦。\n\n有喜欢的告诉我就好～",
])
def test_regular_asset(d, words):
    enable(d)
    d.w.state["marks"].pop(GROUP, None)
    d.settings.config["agent"]["auto_send"] = {"allow_first_look": False}
    root = d.tmp / "shop_ws"
    path = root / "assets" / "ACE7CN搭配图.png"
    path.parent.mkdir(parents=True)
    path.write_bytes(PNG)
    d.settings.config["prm_workspace"] = str(root)
    reply(d, chat=GROUP, text=words, files=["assets/" + path.name])
    d.now_look(GROUP)
    assert "第一次看这个聊天" in d.first_text()
    assert d.relay.sends_to(GROUP) == words.split("\n\n")
    assert d.item()["state"] == "done"


@pytest.mark.parametrize("words", [
    "好的老师～那等您那边弄好了联系我，08 和 11 的颜色我先记下了",
    "老师，您想试米白还是炭灰？\n\n收件信息也麻烦您私发我一下～",
    "老师，这款是羊毛混纺，头围 56 到 58 厘米都能调。",
    "退样您寄顺丰到付就行，单号出来后麻烦发我一下～",
    "ACE7CN 的退样寄顺丰到付就行。",
    "补货时间还没定，我先帮您问问。",
    "缺货和没货的款我再核对一下，补寄需求已经记下了。",
    "退回不用垫付，包邮规则我再核对一下。",
    "图看不清也不用重发，我先翻一下记录，看看有没有冲突。",
    "老师，您说的改价和保价我先记录下来，暂时还没确认。",
    "这两张图的颜色对不上，您想要的是第几张？",
])
def test_natural_reply_is_one_approval_and_one_digest_entry(d, words):
    enable(d)
    reply(d, chat=GROUP, text=words)
    d.now_look(GROUP)
    assert d.relay.sends_to(GROUP) == words.split("\n\n")
    assert d.item()["state"] == "done" and not d.proposals._open_bundles()
    assert d.auto()["stats"]["done"] == 1 and len(d.auto()["ledger"]) == 1
    assert "auto_ok=true" in d.first_text() and "need_decision" in d.first_text()


@pytest.mark.parametrize("words", [
    "老师，快递单号出来了：中通 ZT0000000011",
    "老师，这是您的单号\n\nＳＦ０１２３４５６７８９",
    "已发出，顺丰 0000-0000-0011",
    "YT1234567890123", "运单号：123456", "物流编号：AB1234CD", "YP12345678", "⚠ 先帮您记下",
])
def test_unverified_numbers_and_warnings_stay_on_card(d, words):
    enable(d)
    reply(d, text=words)
    d.now_look()
    assert not d.relay.sends_to(HER) and d.item()["state"] == "proposed"


@pytest.mark.parametrize("auto,level,allowed", [
    (True, "need_decision", False), (False, "need_decision", False),
    (False, "info", False), (True, "info", True),
])
def test_decision_holds_even_an_otherwise_eligible_reply(d, auto, level, allowed):
    enable(d)
    note = "超标准佣金需要确认" if level == "need_decision" else "已记下需求"
    d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "收到", "auto_ok": auto}),
                              ("notify_operator", {"text": note, "level": level})), rep("已核对")]
    d.now_look()
    assert d.relay.sends_to(HER) == (["收到"] if allowed else [])
    assert d.item()["state"] == ("done" if allowed else "proposed")
    assert any("确认卡 #5001" in line for line in d.told()) == (not allowed)
    if level == "need_decision":
        assert any(note in line for line in d.told())


@pytest.mark.parametrize("section,key,pattern", [
    ("autonomy", "hold_words", "月白"), ("autonomy", "block_patterns", "月[白黑]"),
    ("auto_send", "block_patterns", "月[白黑]"),
])
def test_explicit_hold_on_second_message(d, section, key, pattern):
    enable(d)
    d.settings.config["agent"][section] = {key: [pattern]}
    reply(d, text="好的老师\n\n记下月白了～")
    d.now_look()
    assert d.item()["state"] == "proposed" and not d.relay.sends_to(HER)


def test_group_does_not_auto_disclose_even_a_configured_phone(d):
    enable(d)
    d.settings.return_address = "测试仓 13800138000"
    reply(d, chat=GROUP, text="请寄回这里～", append_return_address=True)
    d.now_look(GROUP)
    assert d.item()["state"] == "proposed" and not d.relay.sends_to(GROUP)


@pytest.mark.parametrize("review", ["ok", "missing", "changed", "issues"])
def test_outbox_requires_current_clean_review_even_if_allow_outbox(d, review):
    enable(d)
    d.settings.config["agent"]["auto_send"] = {"allow_outbox": True}
    folder = d.settings.workspace / "outbox" / "手卡-20270116-1"
    folder.mkdir(parents=True)
    image = folder / "01-测试.png"
    image.write_bytes(PNG)
    assert selfcheck.record_handcards(d.settings, folder, [image], clean=True)
    if review != "missing":
        issues = [{"code": "pending", "say": "待定", "where": "测试"}] if review == "issues" else []
        assert critic.save(d.settings, dict(v=1, kind="handcard", issues=issues, renderer="png", standard_terms=True),
                           [hashlib.sha256(PNG).hexdigest()])
    if review == "changed":
        image.write_bytes(PNG + b"changed")
    words = "老师，您挑的那款整理好啦～"
    reply(d, text=words, files=[image.relative_to(d.settings.workspace).as_posix()])
    d.now_look()
    assert d.relay.sends_to(HER) == ([words] if review == "ok" else [])
    assert d.item()["state"] == ("done" if review == "ok" else "proposed")


@pytest.mark.parametrize("path", ["assets/对图单.png", "assets/寄样单/内部.xlsx", "assets/单子.json",
                                  "assets/../图片/图.png", "图片/来图.png", "outbox/对图单.png"])
def test_internal_files_never_qualify(d, path):
    item = send("收到", files=[dict(path=path, sha256="a"*64)])
    assert not daily.unit(d.settings, item, "look", HER, None)


@pytest.mark.parametrize("change", [
    dict(messages=["第一条", "第二条", "第三条"]), dict(deliver_at=NIGHT),
    dict(ref=GROUP), dict(verified_waybill=True), dict(verified_waybill=False),
    dict(chat_kind="group", messages=["１３８ ００１３", "８０００"]),
    dict(files=[dict(path="assets/官方搭配图.png")]), dict(pipeline={"id": 1}),
])
def test_unsafe_payload_cannot_use_ordinary_reply_path(d, change):
    item = send("收到")
    item["payload"].update(change)
    assert not daily.unit(d.settings, item, "look", HER, None)


def test_warning_in_preview_alone_holds(d):
    assert not daily.unit(d.settings, send("收到", lines=["⚠ 需核对"]), "look", HER, None)


@pytest.mark.parametrize("order_first", [True, False])
@pytest.mark.parametrize("quiet", [True, False])
def test_only_independent_reply_leaves_a_mixed_card(d, order_first, quiet):
    enable(d)
    d.settings.router["enabled"] = False
    if quiet:
        d.at(NIGHT)
    text = "老师，您选的是哪两个颜色？\n\n补寄到哪个地址？麻烦私信我一下～"
    actions = [("propose_sample_order", {}), ("propose_wechat_send", {"chat": HER, "text": text, "auto_ok": True})]
    if not order_first:
        actions.reverse()
    d.client.replies += [rep("", *actions), rep("已核对")]
    d.now_look()
    order_n = 1 if order_first else 2
    assert not d.order.ran and d.item(n=order_n)["state"] == "proposed"
    assert any("确认卡 #5001" in line for line in d.told())
    if quiet:
        row, = d.schedule()
        assert not d.relay.sends_to(HER)
        d.at(row["deliver_at"]+1)
        d.step()
    else:
        audit, = d.proposals._q("SELECT scope FROM approval_log WHERE actor='daily'")
        assert [i["n"] for i in json.loads(audit[0])] == [3 - order_n]
    assert not d.order.ran and d.relay.sends_to(HER) == text.split("\n\n")
    assert d.item(n=order_n)["state"] == "proposed"


def test_a_reply_which_announces_an_unconfirmed_sample_stays_on_the_card(d):
    enable(d)
    d.settings.router["enabled"] = False
    d.client.replies += [rep("", ("propose_sample_order", {}))]
    reply(d, text="老师，寄样已经安排好啦", auto_ok=False)
    d.now_look()
    assert not d.order.ran and not d.relay.sends_to(HER)
    assert [d.item(n=n)["state"] for n in (1, 2)] == ["proposed", "proposed"]


@pytest.mark.parametrize("quiet", [True, False])
def test_multiple_daily_sends_use_individual_previews(d, quiet):
    enable(d)
    if quiet:
        d.at(NIGHT)
    texts = ["好的老师，白色记下啦", "需要跟您核对的另一件事", "您方便私发一下地址吗？"]
    d.client.replies += [rep("", *(("propose_wechat_send", {"chat": HER, "text": t, "auto_ok": i != 1})
                                    for i, t in enumerate(texts))), rep("已核对")]
    d.now_look()
    if quiet:
        rows = d.schedule()
        assert len(rows) == 2 and not d.relay.sends_to(HER)
        d.at(rows[-1]["deliver_at"]+1)
        d.step()
    assert d.relay.sends_to(HER) == [texts[0], texts[2]]
    assert d.item(n=2)["state"] == "proposed"


def test_revoke_between_two_daily_sends(d, monkeypatch):
    enable(d)
    kind = d.proposals.kinds["send"]
    execute = kind.execute
    def revoke(*args):
        result = execute(*args)
        d.w._stop_daily()
        return result
    monkeypatch.setattr(kind, "execute", revoke)
    d.client.replies += [rep("", *(("propose_wechat_send", {"chat": HER, "text": t, "auto_ok": True})
                                    for t in ("先记下啦", "第二条"))), rep("完成")]
    d.now_look()
    assert d.relay.sends_to(HER) == ["先记下啦"] and d.item(n=2)["state"] == "proposed"


@pytest.mark.parametrize("stop", [True, False])
def test_quiet(d, stop):
    enable(d)
    d.at(NIGHT)
    reply(d, text="好的老师")
    d.now_look()
    row, = d.schedule()
    assert not d.relay.sends_to(HER)
    if stop:
        d.operator_says(daily.CLOSE)
        owner_switch(d, daily.OPEN)
    d.at(row["deliver_at"]+1)
    d.step()
    assert d.relay.sends_to(HER) == ([] if stop else ["好的老师"])


@pytest.mark.parametrize("change", ["none", "demand", "chat_kind", "review", "hold"])
def test_quiet_rechecks_the_original_two_bubbles_and_sheet(d, change):
    enable(d)
    d.at(NIGHT)
    path = d.settings.workspace / "outbox" / "春季提报.xlsx"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"test sheet")
    sha = hashlib.sha256(path.read_bytes()).hexdigest()
    verdict = dict(v=1, kind="xlsx", issues=[], renderer="test", standard_terms=True, images=["page.png"])
    assert critic.save(d.settings, verdict, [sha])
    words = ["老师，米白那顶我放在第一行了～", "麻烦您看看表格。"]
    reply(d, text="\n\n".join(words), files=["outbox/" + path.name])
    d.now_look()
    row, = d.schedule()
    assert not d.relay.sends_to(HER)
    if change == "review":
        assert critic.save(d.settings, dict(verdict, standard_terms=False), [sha])
    elif change == "demand":
        d.relay.say(HER, "请改成黑色", at=int(d.clock()))
    elif change == "chat_kind":
        d.relay.chats[HER]["kind"] = "group"
    elif change == "hold":
        d.settings.config["agent"]["autonomy"] = {"hold_words": ["表格"]}
    d.at(row["deliver_at"] + 1)
    d.step()
    assert d.relay.sends_to(HER) == (words if change == "none" else [])


def test_revoke_at_claim(d, monkeypatch):
    enable(d)
    begin = d.proposals._begin
    def revoke(*args):
        d.w._stop_daily()
        return begin(*args)
    monkeypatch.setattr(d.proposals, "_begin", revoke)
    reply(d, text="收到")
    d.now_look()
    assert not d.relay.sends_to(HER)


@pytest.mark.parametrize("partial", [True, False])
def test_verified_shipping(d, partial):
    from src.agent.dossier import Dossiers
    from src.agent import ships
    enable(d)
    store = Dossiers(d.settings.agent_home / "dossiers.db")
    cid = store.create("测试")
    store.add_fact(cid, "dy_no", ACCOUNT, source="测试", who="店主", state="confirmed")
    store.link_chat(cid, GROUP, "小美合作测试群", "group")
    store.close()
    event = dict(kind="sent", account=ACCOUNT, parcels=[dict(courier="顺丰速运_电商", waybill="SF0000000011")])
    if partial:
        event.update(total_hats=3, sent_hats=2, remaining_hats=1)
    with d.w._using_run():
        assert d.w._ships_sent_fast(event, "测试", [dict(ref=GROUP, kind="group")])
    assert d.relay.sends_to(GROUP) == [ships.format_sent_message(event)]


@pytest.mark.parametrize("auto", [False, "false", 1])
def test_only_explicit_boolean(d, auto):
    enable(d)
    reply(d, text="好的", auto_ok=auto)
    d.now_look()
    assert not d.relay.sends_to(HER)


def test_single_correction_alerts_and_keeps_daily(d):
    enable(d)
    reply(d, text="收到")
    d.now_look()
    d.operator_says("纠偏 5001：回错了")
    d.step()
    assert any("纠偏" in line and "核对" in line for line in d.told())
    reply(d, text="好的老师")
    d.now_look()
    assert d.w._daily and d.relay.sends_to(HER) == ["收到", "好的老师"]


@pytest.mark.parametrize("limit", [2, 3])
def test_failure_alert_resets_after_success_and_pauses_only_on_streak(d, limit):
    enable(d)
    if limit != 2:
        d.settings.daily_pause_after = limit
    for i, fail in enumerate([True, False] + [True] * limit):
        assert d.w._daily
        if fail:
            d.relay.outcomes.append("failed:not_sent")
        reply(d, text=f"记下第{i}个颜色了")
        d.now_look()
        d.step()
        if not i:
            assert any("自动发送未完成" in t and "核对" in t for t in d.told())
    assert not d.w._daily and d.auto()["mode"] == "manual"
    assert sum("日常自动已暂停" in t for t in d.told()) == 1
    assert d.relay.sends_to(HER) == ["记下第1个颜色了"]
    owner_switch(d, daily.OPEN)
    reply(d, text="新一轮")
    d.now_look()
    assert d.relay.sends_to(HER)[-1] == "新一轮"


def test_consecutive_corrections_pause_and_never_replay(d):
    enable(d)
    for word in ("好的老师", "颜色记下啦"):
        reply(d, text=word)
        d.now_look()
    for number in (5001, 5002):
        assert d.w._daily
        d.operator_says(f"纠偏 {number}：需要核对")
        d.step()
    assert not d.w._daily and d.relay.sends_to(HER) == ["好的老师", "颜色记下啦"]
    assert sum("日常自动已暂停" in t for t in d.told()) == 1


@pytest.mark.parametrize("unit", ["send.clean_handcard", "office.sheet_clean"])
def test_downgrade_revokes_daily_for_clean_deliverables(d, unit):
    enable(d)
    d.operator_says("降级 " + unit)
    assert not d.w._daily and d.auto()["mode"] == "manual"


def test_switch_to_full_and_back(d, supervisor):
    from src.agent import watch_instance
    enable(d)
    owner_switch(d)
    assert watch_instance.grant() and not d.w._daily
    d.operator_says("关闭全权托管")
    assert not watch_instance.grant() and d.auto()["mode"] == "manual"
    owner_switch(d)
    assert watch_instance.grant()
    owner_switch(d, daily.OPEN)
    assert not watch_instance.grant() and d.w._daily


def test_verified_flag_alone_cannot_authorize_a_shipment(d):
    words = "顺丰 SF0000000011"
    item = send(words, verified_waybill=True)
    for evidence in (None, (GROUP, "private", words), (HER, "group", words), (HER, "private", words + "2")):
        assert not daily.unit(d.settings, item, "ships", HER, evidence)
    item["payload"]["verified_waybill"] = False
    assert not daily.unit(d.settings, item, "ships", HER, (HER, "private", words))


def test_inconsistent_shipping_cannot_authorize():
    from src.agent import ships
    event = dict(kind="sent", parcels=[dict(courier="中通", waybill="ZT0000000011")],
                 total_hats=3, sent_hats=2, remaining_hats=2)
    assert not daily.parcel(event, dict(ref=GROUP, kind="group"), ships.format_sent_message(event))


@pytest.mark.parametrize("change", [False, True])
def test_quiet_asset_still_requires_original_file(d, change):
    enable(d)
    d.at(NIGHT)
    root = d.tmp / "shop_ws"
    path = root / "assets" / "货盘" / "官方搭配图.png"
    path.parent.mkdir(parents=True)
    path.write_bytes(PNG)
    d.settings.config["prm_workspace"] = str(root)
    text = "老师，这是我们的官方搭配图，您看看"
    reply(d, text=text, files=["assets/货盘/官方搭配图.png"])
    d.now_look()
    row, = d.schedule()
    assert not d.relay.sends_to(HER)
    if change:
        path.write_bytes(PNG + b"change")
    d.at(row["deliver_at"]+1)
    d.step()
    assert d.relay.sends_to(HER) == ([] if change else [text])


def test_no_cross_chat_and_no_retroactive_grant(d):
    reply(d, text="收到")
    d.now_look()
    enable(d)
    reply(d, chat=GROUP, text="好的老师")
    d.now_look(HER)
    assert not d.relay.sends_to(HER) and not d.relay.sends_to(GROUP)
    assert d.item()["state"] == "proposed"


@pytest.mark.parametrize("question,answer", [
    ("佣金多少", "25%老师"),
    ("请问老师，标准佣金比例是多少呀？", "老师，标准佣金是25%～"),
    ("咱家现在合作一般按几个点算呀，怎么退样？", "常规合作按 25% 算哈～\n\n退样走顺丰到付就好。"),
])
def test_standard_commission_reply(d, question, answer):
    enable(d)
    d.relay.say(HER, question, at=int(d.clock()))
    reply(d, text=answer)
    d.now_look()
    assert d.relay.sends_to(HER) == answer.split("\n\n")
    assert d.item()["state"] == "done"


@pytest.mark.parametrize("case", ["manual", "platform", "mixed"])
def test_automatic_reply_does_not_authorize_other_actions(d, case):
    if case == "manual":
        d.operator_says("托管模式 手动")
    else:
        enable(d)
        d.settings.router["enabled"] = False
        d.client.replies += [rep("", ("propose_platform_action", {"rate": 25}))]
    if case == "platform":
        d.client.replies += [rep("已提议")]
    else:
        reply(d, text="常规佣金是 25% 老师")
    d.now_look()
    assert not d.platform.ran and d.item()["state"] == "proposed"
    assert d.relay.sends_to(HER) == (["常规佣金是 25% 老师"] if case == "mixed" else [])
    if case == "mixed":
        assert d.item()["kind"] == "platform" and d.item(n=2)["state"] == "done"


def test_native_daily_and_wechat_share_the_same_scope(d, supervisor, monkeypatch):
    from types import SimpleNamespace
    from src.agent import watch_instance as lease
    from src.web.agent_supervisor import LAUNCH
    from desktop import desktop_window
    s = supervisor
    monkeypatch.setattr(s, "instance", lambda: dict(id="a"*32, daily=1, delegation=1, launch=LAUNCH, pid=s.child.pid))
    options = {}
    origin = "http://127.0.0.1:7327"
    answers = [False, True, True]
    window = SimpleNamespace(get_current_url=lambda: origin, create_confirmation_dialog=lambda *args: answers.pop(0))
    desktop_window(SimpleNamespace(create_window=lambda **kw: options.update(kw) or window), "fixture", origin, supervisor=s)
    button = options["js_api"].set_daily
    with lease.daily_listener(d.w._set_daily):
        assert not button("true") and not button(True) and not d.w._daily
        assert button(True) and d.w._daily and not lease.grant()
        first = d.w._daily
        d.relay.say(HER, "佣金多少", at=int(d.clock()))
        reply(d, text="25%老师")
        d.now_look()
        assert d.relay.sends_to(HER) == ["25%老师"]
        d.operator_says(daily.CLOSE)
        assert not d.w._daily and d.auto()["mode"] == "manual"
        owner_switch(d, daily.OPEN)
        assert d.w._daily and d.w._daily != first
        assert button(False) and not d.w._daily
        assert not s.set_daily("bad", True)
        monkeypatch.setattr(s, "check_link", lambda: False)
        assert not button(True) and not d.w._daily
        window.get_current_url = lambda: "https://example.invalid/"
        assert not button(True)
    assert not list(s.lease.parent.glob("daily-*"))


def test_daily_expired_switch_cannot_enable(d, supervisor, monkeypatch):
    from src.agent import watch_instance as lease
    monkeypatch.setattr(lease, "LIFETIME", .05)
    assert not lease.request_daily(supervisor.lease, "a"*32, True)
    assert not list(supervisor.lease.parent.glob("daily-*"))
    previous = d.auto()["mode"]
    assert not d.w._set_daily(True, lambda: False) and not d.w._daily
    assert d.auto()["mode"] == previous


def test_daily_does_not_change_full_or_recovery(d, supervisor, monkeypatch):
    from src.agent import watch_instance as lease
    d.w.state["recovery"] = "待核账"
    assert not d.w._set_daily(True, lambda: True)
    d.w.state["recovery"] = ""
    owner_switch(d)
    assert lease.grant() and not d.w._set_daily(True, lambda: True)
    assert lease.grant() and not d.w._daily


def test_native_daily_close_cancels_its_deferred_reply(d):
    enable(d)
    d.at(NIGHT)
    d.relay.say(HER, "佣金几个点", at=int(d.clock()))
    reply(d, text="25%老师")
    d.now_look()
    row, = d.schedule()
    assert not d.relay.sends_to(HER)
    assert d.w._set_daily(False, lambda: True)
    assert not d.w.sched.pending()
    owner_switch(d, daily.OPEN)
    d.at(row["deliver_at"]+1)
    d.step()
    assert not d.relay.sends_to(HER)


@pytest.mark.parametrize("platform", ["抖音", "小红书", "淘宝"])
def test_daily_top30_auto_send(d, platform):
    """当前聊天有唯一平台，日常自动可发送一张对应的货盘。"""
    enable(d)
    root = d.tmp / "shop_ws"
    name = f"assets/huopan/货盘-{platform}TOP30.jpg"
    path = root / name
    path.parent.mkdir(parents=True)
    path.write_bytes(PNG)
    d.settings.config["prm_workspace"] = str(root)
    d.relay.say(GROUP, f"发一下{platform}货盘", at=int(d.clock()), who="她")
    reply(d, chat=GROUP, text="老师，这是我们当季的货盘，您看看", files=[name])
    d.now_look(GROUP)
    assert d.relay.sends_to(GROUP) == ["老师，这是我们当季的货盘，您看看"]
    assert d.item()["state"] == "done"
    assert len(d.relay.uploads) == 1


def test_watch_config_defaults_overrides_and_validation(tmp_path, monkeypatch):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path))
    path = tmp_path / "config.json"
    def load(**overrides):
        path.write_text(json.dumps({"agent": overrides}), encoding="utf-8")
        return settings.load(path)
    defaults = load()
    assert (defaults.looks_per_hour, defaults.first_looks_per_hour, defaults.daily_pause_after) == (120, 40, 2)
    assert defaults.router["fast_thinking"] == "low"
    custom = load(looks_per_hour=30, first_looks_per_hour=9, daily_pause_after=4, router={"enabled": False})
    assert (custom.looks_per_hour, custom.first_looks_per_hour, custom.daily_pause_after) == (30, 9, 4)
    assert not custom.router["enabled"]
    for key, value in (("looks_per_hour", 0), ("first_looks_per_hour", True), ("daily_pause_after", 1)):
        with pytest.raises(settings.SettingsError, match=key):
            load(**{key: value})

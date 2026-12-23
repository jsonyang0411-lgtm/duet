"""Synthetic creator dossiers, scripted watch sessions and a recording ERP stub."""
import pytest

from src.agent import cooperation as C
from src.agent.base import Ctx, ToolError, ToolResult
from src.agent.dossier import DossierError, Dossiers
from src.agent.tools import dossier_tools
from test_agent_autonomy import GROUP, HER, rep
from test_agent_daily import enable
from test_agent_delegation import d, supervisor, owner_switch  # noqa: F401
from test_agent_writes_orders import SAMPLE, env, fake  # noqa: F401

A, B, D, E = [f"A726000000{n}A-F" for n in range(1, 5)]
YES = "这次确定做置换"
CHAT = "合并转发记录\n品牌方：直播跟置换都可以\n博主：置换可以的\n品牌方：" + YES


def setup_creator(settings, mode="置换", account=SAMPLE["creator_account"]):
    store = Dossiers(settings.agent_home / "dossiers.db")
    cid = store.create("测试小雨")
    store.link_chat(cid, GROUP, "测试合作群", "group")
    store.link_chat(cid, HER, "测试私聊")
    store.add_fact(cid, "dy_no", account, source="虚构资料", who="她")
    ctx = Ctx(settings, "test", settings.workspace, by="look", focus=GROUP, cooperation_chat=CHAT)
    if mode:
        source = "这次确定做" + mode
        ctx.cooperation_chat = source
        C.remember(store, cid, ctx, dict(mode=mode, source=source))
    return store, cid, ctx


def op(cid, **options):
    return "dossier_update", {"creator": f"#{cid}", "ops": [dict(op="cooperation", **options)]}


@pytest.mark.parametrize("grant", ["manual", "daily", "delegated"])
def test_real_watch_rolls_up_group_then_private_once(d, grant, request):
    store, cid, _ = setup_creator(d.settings, None)
    dossier_tools.register(d.registry, d.settings)
    d.registry.get("chat_read").run = lambda *a: ToolResult(CHAT, untrusted=True)
    d.client.replies += [rep("", op(cid, mode="置换", source="置换可以的", styles=[A, B])), rep("已记录")]
    d.now_look(GROUP)
    assert "2/3" in store.read(cid) and not d.relay.sends_to(GROUP)
    d.restart()
    if grant == "daily":
        enable(d)
    elif grant == "delegated":
        request.getfixturevalue("supervisor")
        owner_switch(d)
    else:
        d.operator_says("托管模式 手动")
    d.registry.get("chat_read").run = lambda *a: ToolResult("她：这两款也一起寄样", untrusted=True)
    d.client.replies += [rep("", op(cid, styles=[D, E]), op(cid, styles=[E]),
                             ("propose_wechat_send", {"text": "四款都寄", "chat": HER, "auto_ok": True})), rep("核对完毕")]
    index = len(d.client.calls)
    d.now_look(HER)
    assert "本次合作" in d.first_text(index) and "2/3" in d.first_text(index)
    assert C.OVER in store.read(cid)
    assert d.item()["payload"]["messages"] == [C.PROMPT]
    assert d.item()["state"] == ("proposed" if grant == "manual" else "done")
    assert d.relay.sends_to(HER) == ([] if grant == "manual" else [C.PROMPT])
    assert not d.relay.sends_to(GROUP) and not d.order.ran


@pytest.mark.parametrize("line", ["你们能置换吗", "只做置换么？", "不做置换", "直播或置换", "我想问问价格"])
def test_do_not_assume_exchange(env, line):
    store, cid, ctx = setup_creator(env.settings, None)
    ctx.cooperation_chat = line
    with pytest.raises(ToolError):
        C.remember(store, cid, ctx, dict(mode="置换", source="置换"))
    assert C.current(store.db, cid) is None


def test_scope_owner_change_and_new_round(env):
    store, cid, ctx = setup_creator(env.settings)
    C.remember(store, cid, ctx, dict(styles=[A, B, D, E]))
    ctx.cooperation_chat = "已经改为直播带货"
    with pytest.raises(ToolError):
        C.remember(store, cid, ctx, dict(mode="直播带货", source=ctx.cooperation_chat))
    with pytest.raises(ToolError):
        C.remember(store, cid, ctx, dict(new_round=True, mode="置换", source=YES))
    other = store.create("测试小风")
    with pytest.raises(ToolError):
        C.remember(store, other, ctx, dict(mode="直播带货", source=ctx.cooperation_chat))
    store.link_chat(other, GROUP, "多人群", "group")
    with pytest.raises(ToolError):
        C.remember(store, cid, ctx, dict(styles=[A]))
    assert "本次合作" not in store.read(other)
    ctx.by = "operator"
    for line in ("", "新一轮置换吗", f"#{other} 新一轮置换", f"别给#{cid} 新一轮置换"):
        ctx.shared_request = line
        with pytest.raises(ToolError):
            C.remember(store, cid, ctx, dict(new_round=True, mode="置换", source="置换"))
    assert C.OVER in store.read(cid)
    ctx.shared_request = f"#{cid} 新一轮置换"
    C.remember(store, cid, ctx, dict(new_round=True, mode="置换", source="置换"))
    assert "第2轮" in store.read(cid) and "0/3" in store.read(cid)
    ctx.shared_request = f"#{cid} 改为直播带货"
    C.remember(store, cid, ctx, dict(mode="直播带货", source="直播带货"))
    assert "直播带货" in store.read(cid)


def test_merge_keeps_selection_and_refuses_conflicts(env):
    store, cid, ctx = setup_creator(env.settings)
    C.remember(store, cid, ctx, dict(styles=[A]))
    other = store.create("测试另一个名字")
    store.merge(other, cid)
    assert "1/3" in store.read(other)
    third = store.create("测试另一个人")
    ctx.by, ctx.shared_request = "operator", YES
    C.remember(store, third, ctx, dict(mode="置换", source=YES))
    C.remember(store, third, ctx, dict(styles=[B, D, E]))
    store.merge(other, third)
    assert C.OVER in store.read(other)
    fourth = store.create("测试另一位")
    ctx.shared_request = "这次确定做直播带货"
    C.remember(store, fourth, ctx, dict(mode="直播带货", source=ctx.shared_request))
    with pytest.raises(DossierError):
        store.merge(other, fourth)
    assert "直播带货" in store.read(fourth) and C.OVER in store.read(other)


def test_counts_styles_not_photos_skus_or_pieces(env, fake):
    store, cid, ctx = setup_creator(env.settings)
    for code in (A.lower(), A, A[:11], A[:11] + "B-L", B):
        C.remember(store, cid, ctx, dict(styles=[code]))
    assert C.style("DEMO202607270023") == "A7260727023"
    assert "2/3" in store.read(cid)
    out = env.call("propose_sample_order", dict(SAMPLE, hats=[{"code": A, "qty": 2}, B, D]))
    assert not out.error and not fake.writes()
    assert "3/3" in store.read(cid)


def test_no_trimming_reselection_and_stale_cards(env, fake):
    store, cid, ctx = setup_creator(env.settings)
    assert not env.call("propose_sample_order", dict(SAMPLE, hats=[A, B])).error
    for extra in ({}, {"allow_repeat": True}, {"again": True}):
        refused = env.call("propose_sample_order", dict(SAMPLE, hats=[D, E], **extra))
        assert refused.error and C.OVER in refused.text
    assert len(fake.calls) == 1
    assert env.call("propose_sample_order", dict(SAMPLE, hats=[A, B, D])).error
    env.reopen()
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "stale" and not fake.writes()
    token = C.reply_token(env.settings, HER, C.PROMPT)
    reminder = dict(ref=HER, messages=[C.PROMPT], exchange=token)
    assert not C.check_reply(env.settings, reminder)
    with pytest.raises(ToolError):
        C.remember(store, cid, ctx, dict(styles=[A, B, D], replace=True))
    ctx.cooperation_chat = "最后就选这三款"
    C.remember(store, cid, ctx, dict(styles=[A, B, D], replace=True, source=ctx.cooperation_chat))
    assert C.check_reply(env.settings, reminder)
    assert env.call("propose_sample_order", dict(SAMPLE, hats=[A])).error
    assert not env.call("propose_sample_order", dict(SAMPLE, hats=[A, B, D])).error


@pytest.mark.parametrize("unknown", [False, True])
def test_erp_reservation_survives_restart_reselection_and_another_account(env, fake, unknown):
    store, cid, ctx = setup_creator(env.settings)
    store.add_fact(cid, "xhs_no", "other.test02", source="测试群", who="她")
    if unknown:
        fake.write = lambda a: (3, "开始建…", "超时")
    assert not env.call("propose_sample_order", dict(SAMPLE, hats=[A, B])).error
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == ("unknown" if unknown else "done")
    store.close()
    store = Dossiers(env.settings.agent_home / "dossiers.db")
    assert len(C.current(store.db, cid)["fixed"]) == 2
    ctx.cooperation_chat = "改成这两款"
    C.remember(store, cid, ctx, dict(styles=[D, E], replace=True, source=ctx.cooperation_chat))
    assert "再挑1款" in ctx.exchange_reply
    out = env.call("propose_sample_order", dict(SAMPLE, creator_platform="xhs", creator_account="other.test02", hats=[D, E]))
    assert out.error and C.OVER in out.text and len(fake.writes()) == 1


def test_live_is_not_exchange(env, fake):
    store, cid, ctx = setup_creator(env.settings, "直播带货")
    C.remember(store, cid, ctx, dict(styles=[A, B, D, E]))
    assert "直播带货" in store.read(cid) and not ctx.exchange_reply
    assert not env.call("propose_sample_order", dict(SAMPLE, hats=[A, B, D, E])).error
    assert not fake.writes()


def test_preexisting_untyped_card_cannot_run_after_classification(env, fake):
    assert not env.call("propose_sample_order", dict(SAMPLE, hats=[A, B, D, E])).error
    setup_creator(env.settings)
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "stale" and not fake.writes()


@pytest.mark.parametrize("answer,ok", [("是的", True), ("不是", False), ("可以的", False)])
def test_forwarded_question_needs_its_actual_adjacent_answer(env, answer, ok):
    store, cid, ctx = setup_creator(env.settings, None)
    ctx.cooperation_chat = "合并转发\n博主：只能置换么\n老板：是的，我们暂时不做付费图文"
    args = dict(mode="置换", source="只能置换么", answer=answer)
    if ok:
        assert "置换" in C.remember(store, cid, ctx, args)
    else:
        with pytest.raises(ToolError):
            C.remember(store, cid, ctx, args)


def test_no_photos_as_count_and_an_explicit_request_before_sku_matching(env):
    store, cid, ctx = setup_creator(env.settings)
    for text in ("这四张图是一款", "可以要五款吗？", "我不要四款了"):
        ctx.cooperation_chat = text
        with pytest.raises(ToolError):
            C.remember(store, cid, ctx, dict(over=True, source=text))
    ctx.cooperation_chat = "这五款都想要"
    C.remember(store, cid, ctx, dict(over=True, source=ctx.cooperation_chat))
    assert ctx.exchange_reply == C.PROMPT
    ctx.cooperation_chat = "再加这两个"
    with pytest.raises(ToolError):
        C.remember(store, cid, ctx, dict(replace=True, styles=[A, B], source=ctx.cooperation_chat))
    assert C.OVER in store.read(cid)


def test_non_write_does_not_consume_slots(env, fake):
    store, cid, ctx = setup_creator(env.settings)
    fake.write = lambda a: (1, "拒绝：未开始", "")
    assert not env.call("propose_sample_order", dict(SAMPLE, hats=[A, B])).error
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "failed" and not C.current(store.db, cid)["fixed"]
    assert "2/3" in store.read(cid)


def test_quiet_reminder_rechecks_private_reselection(d):
    from test_agent_autonomy import NIGHT
    store, cid, ctx = setup_creator(d.settings)
    dossier_tools.register(d.registry, d.settings)
    enable(d)
    d.at(NIGHT)
    d.client.replies += [rep("", op(cid, styles=[A, B, D, E])), rep("待她选款")]
    d.now_look(GROUP)
    row, = d.schedule()
    assert not d.relay.sends_to(GROUP)
    ctx.focus, ctx.cooperation_chat = HER, "那就选这三款"
    C.remember(store, cid, ctx, dict(replace=True, styles=[D, B, E], source=ctx.cooperation_chat))
    d.at(row["deliver_at"] + 1)
    d.step()
    assert not d.relay.sends_to(GROUP) and not d.relay.sends_to(HER)
    assert d.schedule()[0]["state"] == "failed" and C.CHANGED in d.schedule()[0]["reason"]


def test_ambiguous_and_unlinked_order_holds(env, fake):
    store, cid, ctx = setup_creator(env.settings)
    unbound = env.ctx()
    unbound.by, unbound.focus, unbound.cooperation_chat = "look", GROUP, CHAT
    out = env.call("propose_sample_order", dict(SAMPLE, creator_account="no.test22", hats=[A, B, D, E]), unbound)
    assert out.error and not fake.calls and not unbound.exchange_reply
    assert "0/3" in store.read(cid)


def test_only_creator_may_reduce_before_an_order(env, fake):
    store, cid, ctx = setup_creator(env.settings)
    ctx = env.ctx()
    ctx.by, ctx.focus = "look", HER
    out = env.call("propose_sample_order", dict(SAMPLE, hats=[A, B, D, E]), ctx)
    assert out.error and ctx.exchange_reply == C.PROMPT and not fake.calls
    assert "累计最多三款" in store.read(cid)


@pytest.mark.parametrize("case", ["active", "deleted", "other", "ambiguous", "invented", "bad_code"])
def test_prior_orders_must_be_read_in_this_turn_and_belong_to_this_creator(env, monkeypatch, case):
    import json
    from src.agent.tools import assist_tools

    store, cid, ctx = setup_creator(env.settings)
    number = "YP2612010000001"
    if case == "ambiguous":
        store.add_fact(store.create("另一个人"), "dy_no", "another.test01", source="离线", who="她")
    entry = dict(order_no=number, status="DELETED" if case == "deleted" else "SENT",
                 daren=dict(platform_no="…st02" if case == "other" else "…st01"),
                 items=[dict(code=A), dict(code="" if case == "bad_code" else B)])
    result = dict(orders=[entry], count=1, complete=True)
    monkeypatch.setattr(assist_tools, "run_cached", lambda *a: (0, json.dumps(result), ""))
    assist_tools.register(env.registry, env.settings)
    if case != "invented":
        assert not env.call("her_orders", {"creators": [SAMPLE["creator_account"]]}, ctx).error
    op_args = dict(prior_orders=[number], styles=[D, E])
    if case != "active":
        with pytest.raises(ToolError):
            C.remember(store, cid, ctx, op_args)
        assert "0/3" in store.read(cid) and not ctx.exchange_reply
    else:
        C.remember(store, cid, ctx, op_args)
        assert "再挑1款" in ctx.exchange_reply and number not in store.read(cid)
        assert C.current(store.db, cid)["fixed"] == [A[:11], B[:11]]


def test_fully_used_round_never_offers_another_three(env, fake):
    store, cid, ctx = setup_creator(env.settings)
    assert not env.call("propose_sample_order", dict(SAMPLE, hats=[A, B, D])).error
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "done"
    C.remember(store, cid, ctx, dict(styles=[E]))
    assert "用完" in ctx.exchange_reply and "再挑" not in ctx.exchange_reply
    assert env.call("propose_sample_order", dict(SAMPLE, hats=[E], again=True)).error


def test_exchange_guard_survives_simultaneous_additions(env):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    store, cid, ctx = setup_creator(env.settings)
    C.remember(store, cid, ctx, dict(styles=[A, B]))
    start = Barrier(2)

    def attempt(code):
        other = env.ctx()
        start.wait(timeout=5)
        try:
            return C.prepare(other, SAMPLE["creator_account"], [{"code": c} for c in (A, B, code)])
        except ToolError as exc:
            assert C.OVER in str(exc)
            return None

    with ThreadPoolExecutor(2) as pool:
        results = list(pool.map(attempt, (D, E)))
    assert results.count(None) == 1
    original = next(x for x in results if x)
    assert C.check_order(env.settings, dict(original, action="jst.sample_order", creator=SAMPLE["creator_account"])) == C.OVER
    assert len(C.current(store.db, cid)["choices"]) == 4


def test_owner_can_explicitly_start_a_new_round_by_name_once(env):
    store, cid, ctx = setup_creator(env.settings)
    C.remember(store, cid, ctx, dict(styles=[A, B, D, E]))
    ctx.by, ctx.shared_request = "operator", "给测试小雨开新一轮置换"
    request = dict(new_round=True, mode="置换", source="置换")
    C.remember(store, cid, ctx, request)
    assert "第2轮" in store.read(cid) and "0/3" in store.read(cid)
    with pytest.raises(ToolError):
        C.remember(store, cid, ctx, request)


def test_outstanding_promise_is_stopped_after_a_fourth_style(d):
    store, cid, ctx = setup_creator(d.settings)
    d.operator_says("托管模式 手动")
    words = "老师，这些都给您安排寄样"
    d.client.replies += [rep("", ("propose_wechat_send", {"text": words, "chat": HER, "auto_ok": True})), rep("拟好了")]
    d.now_look(HER)
    item = d.item()
    assert item["state"] == "proposed" and item["payload"]["selection_reply"]
    C.remember(store, cid, ctx, dict(styles=[A, B, D, E]))
    assert C.OVER == C.check_reply(d.settings, item["payload"])
    assert not d.relay.sends_to(HER)


def test_owner_merge_command_carries_all_occupied_slots_under_existing_transaction(env, fake):
    from src.agent.dossier import MERGE, merge_command
    store, cid, ctx = setup_creator(env.settings)
    assert not env.call("propose_sample_order", dict(SAMPLE, hats=[A, B, D])).error
    env.proposals.operator_line("s1", "执行 1")
    other = store.create("测试保留档案")
    command = MERGE.fullmatch(f"合并档案 #{cid} 到 #{other}")
    assert "合并好了" in merge_command(env.settings, command)
    assert len(C.current(store.db, other)["fixed"]) == 3
    assert store.has_link(other, HER)
    assert env.call("propose_sample_order", dict(SAMPLE, hats=[E], again=True)).error

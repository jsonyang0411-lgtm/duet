"""Offline replay with invented consignments, two workers and a recording send executor."""
import json
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest

from src.agent import proposals as P, requirements as req
from src.agent.ops.store import OpsStore
from test_agent_writes_orders import SAMPLE, RECEIVER, env, fake, spec_of  # noqa: F401

REF = "aa1122334455"
OTHER = "bb1122334455"
NINE = dict(SAMPLE, hats=[f"A7260000000{i}-F" for i in "ABCDEFGHI"])


class Relay:
    def chat(self, ref, n):
        return {"lines": [{"kind": "text", "id": 8, "who": "her", "text": "请寄这批样品"}]}


def context(env, by="look", ref=REF, book=None):
    book = book or env.proposals
    book._relay = Relay()
    ctx = env.ctx(session=by, proposals=book)
    ctx.by = by
    ctx.input_versions = {"owner": [req.version(book._db, "owner"), None]}
    if ref:
        ctx.input_versions[ref] = req.capture(book, ref)
    return ctx


def order(env, ctx, spec=NINE):
    return env.call("propose_sample_order", spec, ctx)


def reply(ctx, words="这批已经安排啦", ref=REF):
    return ctx.proposals.propose(ctx, "send", "群回复", [words], {"ref": ref, "messages": [words]})


def approve(env, cmd):
    return env.proposals.operator_line("test", cmd, say=lambda line: None).text


def owner(env, text):
    req.observe_owner(env.proposals._db, {"kind": "text", "text": text})


def record_sends(book, monkeypatch):
    sent = []

    def execute(item, *args):
        sent.extend(item["payload"]["messages"])
        return P.Outcome("done", ["已发"], "已发", {}, "已发")

    monkeypatch.setattr(book.kinds["send"], "look", lambda p: ({}, "", ""))
    monkeypatch.setattr(book.kinds["send"], "execute", execute)
    return sent


def test_nine_reordered_across_look_and_private_then_just_rewrite(env, fake, monkeypatch):
    ctx = context(env)
    (ctx.workspace / "a.jpg").write_bytes(b"offline")
    hats = [{"code": NINE["hats"][0], "photo": "a.jpg"}, *NINE["hats"][1:]]
    assert not order(env, ctx, dict(NINE, hats=hats)).error
    reply(ctx)
    private = context(env, "operator")
    out = order(env, private, dict(NINE, hats=NINE["hats"][::-1]))
    assert "#1 第 1 项" in out.text
    assert "#1 第 1 项" in reply(private, "已安排好啦")
    assert env.state(2) == "stale"
    owner(env, "图片全对，只重拟群回复")
    private = context(env, "operator")
    reply(private, "给你留好啦")
    assert env.state(1, 2) == "stale"
    assert len(env.rows("SELECT id FROM items WHERE kind='order'")) == 1
    assert len(list((ctx.workspace / "寄样单").glob("*.json"))) == 1
    assert json.loads(spec_of(env)[1].read_text("utf-8"))["hats"][0] == hats[0]
    assert env.proposals._items(1)[0]["images"]
    env.proposals._db.close()
    book = env.reopen()
    book._relay = Relay()
    sent = record_sends(book, monkeypatch)
    assert "寄样仍在 #1 第 1 项" in book._render(3)
    assert "#1 第 1 项" in approve(env, "执行 3")
    assert not book._defer(book._items(3)[0], {}, "待发", None)
    assert not sent and not fake.writes()
    assert "已做好" in approve(env, "执行 1 的 1")
    approve(env, "执行 3")
    approve(env, "执行 1")
    approve(env, "执行 2")
    assert len(fake.writes()) == 1 and sent == ["给你留好啦"]


@pytest.mark.parametrize("change", [
    {"hats": [*NINE["hats"][:-1], {"code": NINE["hats"][-1], "qty": 2}]},
    {"hats": [*NINE["hats"][:-1], "A7260000000J-F"]},
    {"hats": [{"code": NINE["hats"][0], "sku_id": "543210"}]},
    {"receiver": dict(RECEIVER, address="虚构路一号")},
    {"receiver": dict(RECEIVER, phone="〈手机2〉")},
    {"shop": "tb"}, {"cost_shop": "xhs"}, {"logistics": "ZTO"},
])
def test_revisions_retire_old_order_and_claim(env, fake, change):
    ctx = context(env)
    assert not order(env, ctx, dict(NINE, logistics="SF")).error
    reply(ctx)
    assert not order(env, context(env, "operator"), {**NINE, "logistics": "SF", **change}).error
    assert env.state() == env.state(2) == "stale"
    approve(env, "执行 1")
    assert not fake.writes()
    approve(env, "执行 2")
    assert len(fake.writes()) == 1


def test_simultaneous_proposals_choose_the_one_with_picture_evidence(env, fake):
    second = P.Proposals(env.settings, clock=env.clock)
    contexts = [context(env), context(env, "operator", book=second)]
    (env.settings.workspace / "a.jpg").write_bytes(b"x")
    photo = dict(NINE, hats=[{"code": NINE["hats"][0], "photo": "a.jpg"}, *NINE["hats"][1:]])
    barrier = threading.Barrier(2)

    def file(i):
        barrier.wait(timeout=10)
        return order(env, contexts[i], [NINE, photo][i])

    try:
        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(file, [0, 1]))
        assert not results[1].error
        active = env.rows("SELECT * FROM items WHERE state='proposed'")
        assert len(active) == 1
        assert json.loads(active[0]["payload"])["sample_spec"]["photos"] == 1
    finally:
        second._db.close()


def test_independent_chats_and_creator_and_explicit_repeat(env, fake):
    assert not order(env, context(env)).error
    assert not order(env, context(env, ref=OTHER)).error
    assert not order(env, context(env), dict(NINE, creator_account="another.demo")).error
    for n in (1, 2, 3):
        approve(env, f"执行 {n}")
    assert len(fake.writes()) == 3
    assert order(env, context(env)).error
    assert not order(env, context(env, "operator"), dict(NINE, again=True, allow_repeat=True)).error
    approve(env, "执行 4")
    assert fake.writes()[-1][0] == "create-again" and len(fake.writes()) == 4


def test_cancellation_does_not_unlock_a_reply_or_refile_on_poll(env, fake, monkeypatch):
    ctx = context(env)
    order(env, ctx)
    reply(ctx)
    reply(context(env, "operator"), "安排好啦")
    sent = record_sends(env.proposals, monkeypatch)
    approve(env, "取消 1 的 1")
    assert "暂停发送" in approve(env, "执行 2")
    assert order(env, context(env)).error
    assert not sent and not fake.writes()


def test_ambiguous_write_blocks_announcement_and_repeat_after_restart(env, fake, monkeypatch):
    ctx = context(env)
    order(env, ctx)
    reply(ctx)
    fake.write = lambda argv: (1, "开始建（只发一次，不重试）…\n结果不确定", "")
    approve(env, "执行 1")
    assert env.state() == "unknown"
    env.proposals._db.close()
    sent = record_sends(env.reopen(), monkeypatch)
    assert order(env, context(env, "operator")).error
    approve(env, "执行 1 的 2")
    assert not sent and len(fake.writes()) == 1


def test_unrelated_edits_still_invalidate_even_after_a_photo_confirmation(env, fake):
    order(env, context(env))
    owner(env, "只改回复，另换成红色")
    owner(env, "全对")
    assert "需求已变" in approve(env, "执行 1")
    assert not fake.writes()


def test_same_card_approval_cannot_send_success_first(env, fake, monkeypatch):
    ctx = context(env)
    reply(ctx)
    order(env, ctx)
    sent = record_sends(env.proposals, monkeypatch)
    assert "#1 第 2 项" in approve(env, "执行 1 的 1")
    assert not sent and not fake.writes()
    approve(env, "执行 1 的 2")
    approve(env, "执行 1 的 1")
    assert len(sent) == len(fake.writes()) == 1


def test_legacy_duplicate_cards_and_reply_only_are_reconciled_once_on_reopen(env, fake, monkeypatch):
    from src.agent import sample_orders
    with monkeypatch.context() as m:
        m.setattr(sample_orders, "filing", lambda *a: [])
        for turn in range(2):
            ctx = context(env)
            if not turn:
                (ctx.workspace / "proof.jpg").write_bytes(b"x")
                hats = [{"code": NINE["hats"][0], "photo": "proof.jpg"}, *NINE["hats"][1:]]
            else:
                hats = NINE["hats"][::-1]
            assert not order(env, ctx, dict(NINE, hats=hats)).error
            reply(ctx, f"安排好啦{turn}")
    reply(context(env, "operator"), "我这边处理好了")
    book = env.proposals
    for number in (1, 2):
        first = book._items(number)[0]
        p = first["payload"]
        p.pop("sample_spec")
        book._set(first["id"], payload=p, digest=P.digest_of(p, first["run"], first["lines"]))
    book._q("DELETE FROM sample_turns")
    book._q("DELETE FROM sample_replies")
    for _ in range(2):
        env.proposals._db.close()
        book = env.reopen()
        book._relay = Relay()
    assert env.state() == "proposed" and env.state(1, 2) == "stale"
    sent = record_sends(book, monkeypatch)
    approve(env, "执行 2 的 1")
    assert "#1 第 1 项" in approve(env, "执行 3")
    assert not fake.writes() and not sent
    approve(env, "执行 1 的 1")
    approve(env, "执行 2")
    approve(env, "执行 3")
    assert len(fake.writes()) == 1 and sent == ["我这边处理好了"]


def test_direct_console_edit_retains_dependency_in_board_and_full_card(env, fake):
    ctx = context(env)
    order(env, ctx)
    reply(ctx)
    edit = context(env, "console")
    edit.revises_send = (1, 2)
    reply(edit, "都弄好了")
    approve(env, "取消 1 的 2")
    store = OpsStore(env.settings, clock=env.clock)
    try:
        assert "#1 第 1 项" in store.bundle(2)[0]["lines"][0]
        assert "#1 第 1 项" in approve(env, "执行 2")
    finally:
        store.close()


def test_newer_input_wins_over_a_delayed_preview(env, fake):
    old = context(env)
    owner(env, "改地址了")
    assert not order(env, context(env, "operator"), dict(NINE, receiver=dict(RECEIVER, address="新路"))).error
    assert order(env, old).error
    assert env.state() == "proposed" and len(env.rows()) == 1


def test_final_claim_rechecks_duplicate_after_another_item_was_settled(env, fake):
    ctx = context(env)
    order(env, ctx)
    second = context(env, ref=OTHER)
    order(env, second)
    approve(env, "执行 1")
    book = env.proposals
    book._q("UPDATE item_inputs SET evidence=(SELECT evidence FROM item_inputs WHERE item=1) WHERE item=2")
    item = book._items(2)[0]
    book._set(item["id"], state="approved")
    assert not req.check(book, item)
    ok, why = book._begin(item, "fake")
    assert not ok and "#1 第 1 项" in why and len(fake.writes()) == 1


def test_same_turn_qty_correction_and_added_colour_require_one_new_approval(env, fake):
    ctx = context(env)
    order(env, ctx, SAMPLE)
    more = dict(SAMPLE, hats=[{"code": SAMPLE["hats"][0], "qty": 2}])
    assert not order(env, ctx, more).error
    assert env.state() == "stale" and env.state(2) == "proposed"
    assert "原寄样 #1 第 1 项 已作废" in env.proposals._render(1)
    env.proposals.operator_line("test", "执行 1 的 2", automatic=lambda *a: True)
    assert not fake.writes()
    assert not order(env, ctx, dict(SAMPLE, hats=[NINE["hats"][-1]])).error
    assert env.state(2) == "stale" and env.state(3) == "proposed"
    spec = json.loads((ctx.workspace / env.proposals._items(1)[2]["payload"]["spec"]).read_text("utf-8"))
    assert spec["hats"] == [*more["hats"], {"code": SAMPLE["hats"][1]}, {"code": NINE["hats"][-1]}]
    approve(env, "执行 1 的 2")
    assert not fake.writes()
    approve(env, "执行 1 的 3")
    assert len(fake.writes()) == 1


def test_an_unrelated_chat_reply_is_not_held_by_a_sample_elsewhere(env, fake, monkeypatch):
    order(env, context(env))
    ctx = context(env, "operator", ref=OTHER)
    reply(ctx, ref=OTHER)
    sent = record_sends(env.proposals, monkeypatch)
    approve(env, "执行 2")
    assert sent and not fake.writes()


def test_legacy_conflicting_same_input_does_not_choose_a_colour_for_the_owner(env, fake, monkeypatch):
    from src.agent import sample_orders
    with monkeypatch.context() as m:
        m.setattr(sample_orders, "filing", lambda *a: [])
        order(env, context(env))
        order(env, context(env), dict(NINE, hats=NINE["hats"][:-1]))
    env.proposals._q("DELETE FROM sample_turns")
    env.proposals._db.close()
    env.reopen()._relay = Relay()
    assert env.state() == env.state(1, 2) == "stale"
    approve(env, "执行 2")
    approve(env, "执行 1")
    assert not fake.writes()


def test_edit_arriving_during_repreview_prevents_claiming_the_old_order(env, fake, monkeypatch):
    order(env, context(env))
    second = P.Proposals(env.settings, clock=env.clock)
    newer = context(env, "operator", book=second)
    kind = env.proposals.kinds["order"]
    preview = kind.preview

    def during(*args):
        pv = preview(*args)
        assert not order(env, newer, dict(NINE, hats=NINE["hats"][:-1])).error
        return pv

    try:
        monkeypatch.setattr(kind, "preview", during)
        approve(env, "执行 1")
        assert not fake.writes() and env.state() == "stale" and env.state(1, 2) == "proposed"
    finally:
        second._db.close()


@pytest.mark.parametrize("command", ["改成 5001 的 2：这批已经安排好了", "改 5001：只重拟群回复", "改 5001 的 2：客气些"])
def test_wechat_revision_uses_the_original_sample_and_sends_only_after_readback(command):
    from agent_wechat_support import GROUP
    from src.agent import assist
    from src.agent.base import Ctx
    from src.agent.tools import write_tools
    from test_agent_loop import rep
    from test_agent_p19 import fake_door
    from test_agent_writes_orders import FakeAssist

    with fake_door() as (d, mp):
        cli = FakeAssist()
        mp.setattr(assist, "run", cli)
        write_tools.register(d.registry, d.settings)
        d.proposals.kinds["order"] = P.OrderKind(d.settings)
        ctx = Ctx(settings=d.settings, session="group", workspace=d.settings.workspace, proposals=d.proposals,
                  turn=1, by="look", focus=GROUP, known={NINE["creator_account"]})
        ctx.input_versions = {"owner": [req.version(d.proposals._db, "owner"), None],
                              GROUP: req.capture(d.proposals, GROUP)}
        assert not d.registry.call(ctx, "propose_sample_order", NINE).error
        assert not d.registry.call(ctx, "propose_wechat_send", {"chat": GROUP, "text": "这批已经安排"}).error
        new = "这批已经安排好了" if command.startswith("改成") else "老师，办妥了"
        if not command.startswith("改成"):
            d.client.replies += [rep("", ("propose_wechat_send", {"chat": GROUP, "text": new})), rep("好")]
        d.operator_says(command)
        assert d.item()["state"] == "proposed" and d.item(n=2)["state"] == "cancelled"
        assert "#5001 第 1 项" in d.proposals._render(5002)
        d.operator_says("执行 5002")
        assert not d.relay.sends_to(GROUP) and not cli.writes()
        d.operator_says("执行 5001 的 1")
        d.operator_says("执行 5002")
        assert len(cli.writes()) == 1 and d.relay.sends_to(GROUP) == [new]


def test_reply_before_rediscovering_an_order_without_a_chat_reference(env, fake, monkeypatch):
    order(env, context(env, "operator", ref=None))
    look = context(env)
    reply(look)
    assert "#1 第 1 项" in order(env, look).text
    sent = record_sends(env.proposals, monkeypatch)
    assert "#1 第 1 项" in approve(env, "执行 2")
    assert not sent and not fake.writes()


def test_confirmed_collage_duplicates_keep_first_photo_and_cannot_expand_or_split(env, fake):
    from src.agent import sheetseen
    ctx = context(env)
    names = ["photo1.jpg", "photo2.jpg", "photo3.jpg"]
    for name in names:
        (ctx.workspace / name).write_bytes(name.encode())
    a, b = SAMPLE["hats"]
    m = {"kind": "sample", "pictures": dict(zip("123", names)),
         "shas": {n: sheetseen.file_sha(ctx.workspace / f) for n, f in zip("123", names)},
         "groups": {n: {"A": {"code": c}} for n, c in zip("123", [a, b, a])}, "best": dict.fromkeys("123", "A")}
    ctx.sample_selection = {"map": m, "picks": "all"}
    for hats in ([a], [a, b, NINE["hats"][-1]], [dict(code=a, photo=names[1]), b]):
        assert order(env, ctx, dict(SAMPLE, hats=hats)).error
    assert not order(env, ctx, dict(SAMPLE, hats=[b, a, a])).error
    spec = json.loads(spec_of(env)[1].read_text("utf-8"))
    assert spec["hats"] == [dict(code=a, photo=names[0]), dict(code=b, photo=names[1])]
    assert not fake.writes()


@pytest.mark.parametrize("flag", ["manual_stock", "recognition_only", "create-again"])
def test_even_delegation_cannot_claim_owner_only_sample(env, fake, monkeypatch, flag):
    from src.agent import watch_instance
    from src.agent.delegation import OwnerApproval
    real = P.OrderKind.preview

    def preview(self, *args, **kwargs):
        pv = real(self, *args, **kwargs)
        if flag != "create-again":
            pv.payload[flag] = True
        return pv

    monkeypatch.setattr(P.OrderKind, "preview", preview)
    monkeypatch.setattr(watch_instance, "grant", lambda: "demo")
    assert not order(env, context(env), dict(SAMPLE, again=flag == "create-again")).error
    grant = OwnerApproval("demo", env.proposals._items(1))
    verdict = env.proposals.operator_line("test", "执行 1", automatic=grant)
    assert not fake.writes() and env.state() == "proposed", verdict
    approve(env, "执行 1")
    assert len(fake.writes()) == 1


def test_order_card_retires_only_matching_sheet(env, fake):
    from test_agent_p12_picks import SAMPLE as MAP, RETURN
    from test_agent_writes_orders import RETURN as GOODS_BACK
    from src.agent import picks
    state = {}
    now = env.clock()
    for mapping, ref, creator in [(MAP, REF, NINE["creator_account"]), (MAP, OTHER, "another"),
                                  (RETURN, REF, NINE["creator_account"])]:
        picks.remember(state, picks.clean_map(dict(mapping, creator=creator)), chat_ref=ref, now=now)
    assert not order(env, context(env)).error
    for _ in range(2):
        picks.settle_orders(state, env.proposals, 86400, env.clock())
        assert [(e["kind"], e["chat_ref"]) for e in picks.live(state, 86400, env.clock())] == [
            ("return", REF), ("sample", OTHER)]
    assert not env.call("propose_return_order", GOODS_BACK, context(env)).error
    picks.settle_orders(state, env.proposals, 86400, env.clock())
    assert [e["chat_ref"] for e in picks.live(state, 86400, env.clock())] == [OTHER]

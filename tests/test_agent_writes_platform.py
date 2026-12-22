"""The platform kind of src/agent/proposals.py against the REAL ``platforms.preview`` / ``execute`` and the fake ``node``
of tests/platform_fakes.py: propose -> card -> 「执行 N」 -> exactly one ``--execute``; every refusal; the lock; the key."""

import json
import threading

import pytest

from src.agent import proposals as P

from agent_writes_support import Env, designated
from platform_fakes import (DY_ITEM, DY_ITEM2, DY_ITEM3, DY_UID, XHS_ITEM, FakeNode, dy_designated_done,
                            dy_designated_preview, rule)

PREVIEW = rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False)
DONE = rule(["promotion-strategy-create-designated"], dy_designated_done(), execute=True)


@pytest.fixture
def node(tmp_path, monkeypatch):
    return FakeNode(tmp_path / "mac", monkeypatch, python_cli=True)


@pytest.fixture
def env(tmp_path, monkeypatch, node):
    return Env(tmp_path, monkeypatch, node.settings()["platforms"])


def executes(node):
    return [c["argv"] for c in node.calls() if "--execute" in c["argv"]]


def previews(node):
    return [c["argv"] for c in node.calls() if "--execute" not in c["argv"]]


def propose(env, args=None):
    out = env.call("propose_platform_action", args or designated())
    assert not out.error, out.text
    return out


def test_propose_card_execute_once(env, node):
    node.rules([PREVIEW, DONE])
    out = propose(env)
    assert "确认卡 #1 第 1 项" in out.text and "什么都没有做" in out.text
    assert executes(node) == [] and len(previews(node)) == 1          # a preview only
    card = env.proposals.card("s1", env.turn)
    assert card.startswith("确认卡 #1") and "回「执行 1」全部执行｜「执行 1 的 1、3」只执行这几项｜「取消 1」不做" in card
    assert DY_UID not in card and "…" + DY_UID[-4:] in card and "！" not in card
    assert env.proposals.operator_line("s1", "好的执行 1") is None and executes(node) == []
    done = env.proposals.operator_line("s1", "执行 1")
    assert "已做好" in done.text and "策略号" in done.text and len(executes(node)) == 1
    assert env.state() == "done"
    again = env.proposals.operator_line("s1", "执行 1")
    assert "没有还能执行的项" in again.text and len(executes(node)) == 1       # a second 「执行」 runs nothing
    assert DY_UID not in done.text + done.note + again.text


def test_the_execute_call_is_what_the_worker_would_run(env, node):
    """The key (32 hex), the plan of the preview, the ledger of the worker; one entry in it."""
    node.rules([PREVIEW, DONE])
    propose(env)
    env.proposals.operator_line("s1", "执行 1")
    (key,) = [r["key"] for r in env.rows()]
    ledger = env.home / "platform" / "ledger"
    assert len(key) == 32 and (ledger / f"{key}.json").exists()
    entry = json.loads((ledger / f"{key}.json").read_text(encoding="utf-8"))
    assert entry["status"] == "done" and entry["run"] == {"steps": ["designated"]}
    assert executes(node)[0][1:3] == ["buyin", "promotion-strategy-create-designated"]


def test_a_selection_runs_only_those_items_in_order(env, node):
    node.rules([PREVIEW, DONE])
    ctx = env.ctx()
    for item in (DY_ITEM, DY_ITEM2, DY_ITEM3):
        assert not env.call("propose_platform_action", designated(item), ctx).error
    done = env.proposals.operator_line("s1", "执行 1 的 3、1")
    assert sorted(a[3] for a in executes(node)) == sorted([f"--id={DY_ITEM}", f"--id={DY_ITEM3}"])
    assert [env.state(n) for n in (1, 2, 3)] == ["done", "proposed", "done"]
    assert "1." in done.text and "3." in done.text and "2." not in done.text
    assert "取消了 #1 的第 2 项" in env.proposals.operator_line("s1", "取消 1 的 2").text
    assert env.state(2) == "cancelled" and len(executes(node)) == 2
    assert "没有还能执行" in env.proposals.operator_line("s1", "执行 1").text


def test_unknown_numbers_and_items_that_cannot_run_execute_nothing(env, node):
    node.rules([PREVIEW, DONE])
    propose(env)
    assert "没有 #9" in env.proposals.operator_line("s1", "执行 9").text
    assert "没有第 2 项" in env.proposals.operator_line("s1", "执行 1 的 1、2").text
    assert env.state() == "proposed" and executes(node) == []
    env.proposals.operator_line("s1", "取消 1")
    assert env.state() == "cancelled"
    assert "不能再执行" in env.proposals.operator_line("s1", "执行 1 的 1").text
    assert executes(node) == []


@pytest.mark.parametrize("rate", [25, 26, 30])
def test_standard_and_special_commission_cards_both_require_owner_approval(env, node, rate):
    from src.agent import autonomy, trust
    preview = dy_designated_preview()
    row = preview["items"][0]
    row["detail"] = row["detail"].replace("20%", f"{rate}%")
    node.rules([rule(["promotion-strategy-create-designated"], preview, execute=False), DONE])
    propose(env, designated(rate=rate))
    assert f"{rate}%" in env.proposals.card("s1", env.turn) and not executes(node)
    verdict = autonomy.evaluate_bundle(env.settings, {"autonomy": {"mode": "full"}}, env.proposals._items(1),
                                       trusted=trust.UNITS)
    assert not verdict.auto and verdict.level == "L2"
    env.proposals.operator_line("s1", "执行 1", automatic=lambda *_: True)
    assert not executes(node)
    env.proposals.operator_line("s1", "执行 1")
    assert len(executes(node)) == 1


def test_a_commission_over_the_cap_never_becomes_a_proposal(env, node):
    node.rules([PREVIEW, DONE])
    out = env.call("propose_platform_action", designated(rate=31))
    assert out.error and "上限" in out.text and "什么都没做" in out.text
    assert env.rows() == [] and node.calls() == [] and env.proposals.card("s1", env.turn) == ""


def test_a_reserved_style_never_becomes_a_proposal(tmp_path, monkeypatch, node):
    cfg = node.settings(reserved=None)["platforms"]
    cfg["reserved"] = [{"items": [DY_ITEM], "only": ["someone.else"], "note": "留给别人"}]
    env = Env(tmp_path, monkeypatch, cfg)
    node.rules([PREVIEW, DONE])
    out = env.call("propose_platform_action", designated())
    assert out.error and "什么都没做" in out.text and env.rows() == [] and node.calls() == []


@pytest.mark.parametrize("answer, words", [
    (dict(stderr="[NOT_LOGGED_IN] login page\n", exit=77), "登录"),
    (dict(stderr="[RISK_CONTROL] verification wall\n", exit=76), "验证码"),
], ids=["login", "wall"])
def test_what_stops_a_preview_is_told_and_nothing_is_filed(env, node, answer, words):
    node.rules([rule(["promotion-strategy-create-designated"], execute=False, **answer)])
    out = env.call("propose_platform_action", designated())
    assert out.error and words in out.text and env.rows() == []


def test_a_changed_preview_is_shown_and_not_executed(env, node):
    node.rules([PREVIEW, DONE])
    propose(env)
    env.clock.later(31)
    changed = dy_designated_preview()
    changed["items"][0]["detail"] = changed["items"][0]["detail"].replace("20%", "15%")
    node.rules([rule(["promotion-strategy-create-designated"], changed, execute=False), DONE])
    said = []
    out = env.proposals.operator_line("s1", "执行 1", say=said.append)
    assert "预览变了" in out.text and "15%" in out.text and executes(node) == []
    assert env.state() == "proposed" and any("重新预览" in s for s in said)
    assert "15%" in env.proposals.card("s1", 1)
    out = env.proposals.operator_line("s1", "执行 1")                      # the fresh word runs the NEW preview
    assert "已做好" in out.text and len(executes(node)) == 1


def test_five_platform_actions_fit_one_compact_card_without_losing_changing_parameters(env, node):
    node.rules([PREVIEW, DONE])
    path = env.prm / "kb" / "products.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    items = data["platforms"]["dy"]["items"]
    for n in (4, 5):
        clone = json.loads(json.dumps(items[0]))
        clone["id"] = f"300000000000000010{n}"
        clone["title"] = f"测试款 {n}"
        clone["skus"][0]["id"] = f"310000000000000030{n}"
        items.append(clone)
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    ctx = env.ctx()
    for item in (DY_ITEM, DY_ITEM2, DY_ITEM3, "3000000000000000104", "3000000000000000105"):
        out = env.call("propose_platform_action", designated(item), ctx)
        assert not out.error, out.text
    card = env.proposals.card("s1", env.turn)
    assert len(card) < 1400
    assert card.count("20%佣金") == 1 and all(f"[{n}]" in card for n in range(1, 6))
    assert "商品 ID" not in card and "达人平台账号" not in card
    full = env.proposals.operator_line("s1", "看 1").text
    assert full.count("佣金率（%）：20%") == 5 and full.count("将写入：固定佣金 20%") == 5
    assert "create ONE designated-creator strategy" not in card and "！" not in card


def test_platform_fact_compaction_deduplicates_rows_but_keeps_every_price_and_sku(env):
    kind = env.proposals.kinds["platform"]
    rows = [
        {"label": "SKU", "value": "A726DEMO-A 黑色 283 元 × 100"},
        {"label": "SKU", "value": "A726DEMO-A 黑色 283 元 × 100"},
        {"label": "SKU", "value": "A726DEMO-B 咖啡 269 元 × 100"},
        {"label": "有效期", "value": "长期有效"},
        {"label": "有效期", "value": "长期有效"},
    ]
    assert kind._compact_platform_rows({"action": "xhs.direct_plan"}, rows, "", "") == [
        "  SKU：A726DEMO-A 黑色 283 元 × 100；A726DEMO-B 咖啡 269 元 × 100",
        "  有效期：长期有效",
    ]


def test_channel_preview_compacts_prefix_and_sku_repeats_without_losing_individual_prices(env):
    kind = env.proposals.kinds["platform"]
    rows = [
        {"label": "标题前缀", "value": "【测试专属】（8 个字符）"},
        {"label": "标题前缀", "value": "【测试专属】（8/12 个字符，汉字算 2 个）"},
        {"label": "渠道类型", "value": "专属达人带货：只绑这一位达人"},
        {"label": "有效期", "value": "长期有效"},
        {"label": "SKU demo-a 均码黑色", "value": "主品价 315.00 元 → 渠道价 283.00；日常价 315.00 元 → 渠道价 283.00 元；库存 100 件"},
        {"label": "SKU demo-a 均码黑色", "value": "主品价 315.00 元 → 渠道价 283.00；日常价 315.00 元 → 渠道价 283.00 元；库存 100 件"},
        {"label": "SKU demo-b 均码咖啡", "value": "主品价 290.00 元 → 渠道价 261.00；日常价 290.00 元 → 渠道价 261.00 元；库存 30 件"},
    ]
    lines = kind._compact_platform_rows({"action": "dy.channel_goods"}, rows, "", "")
    text = "\n".join(lines)
    assert text.count("标题前缀") == 1 and "8/12 个字符" in text
    assert "315.00→283.00" in text and "290.00→261.00" in text and "库存合计 130 件" in text
    assert text.count("315.00") == 1 and text.count("290.00") == 1 and "长期有效" in text


def test_an_expired_proposal_is_previewed_again_and_runs_when_it_is_the_same(env, node):
    node.rules([PREVIEW, DONE])
    propose(env)
    env.clock.later(31)
    out = env.proposals.operator_line("s1", "执行 1")
    assert "已做好" in out.text and len(previews(node)) == 2 and len(executes(node)) == 1


def test_an_expired_proposal_that_is_no_longer_ready_goes_stale(env, node):
    node.rules([PREVIEW, DONE])
    propose(env)
    env.clock.later(31)
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview(blocked="status 4 (抖店下架)"),
                     execute=False), DONE])
    out = env.proposals.operator_line("s1", "执行 1")
    assert "不通过了" in out.text and env.state() == "stale" and executes(node) == []
    assert "不能再执行" in env.proposals.operator_line("s1", "执行 1 的 1").text


def test_the_key_is_committed_before_the_executor_and_a_crash_is_unknown(env, node, monkeypatch):
    node.rules([PREVIEW, DONE])
    propose(env)
    seen = {}

    def dying(*args, **kwargs):
        row = env.rows()[0]
        seen.update(state=row["state"], key=row["key"], key_kw=kwargs["key"])
        raise RuntimeError("killed")

    monkeypatch.setattr(env.platforms, "execute", dying)
    out = env.proposals.operator_line("s1", "执行 1")
    assert seen["state"] == "executing" and seen["key"] == seen["key_kw"] and len(seen["key"]) == 32
    assert env.state() == "unknown" and "结果不确定" in out.text and "已处理 1 的 1" in out.text
    env.reopen()                                            # a restart never runs it again
    assert env.state() == "unknown"
    assert "不能再执行" in env.proposals.operator_line("s1", "执行 1 的 1").text
    assert executes(node) == []


def test_an_item_left_executing_is_unknown_after_reopening(env, node):
    node.rules([PREVIEW, DONE])
    propose(env)
    env.proposals._db.execute("UPDATE items SET state = 'executing', key = ? WHERE id = 1", ("a" * 32,))
    again = env.reopen()
    assert env.state() == "unknown" and "停了" in env.rows()[0]["result"]
    assert "不能再执行" in again.operator_line("s1", "执行 1 的 1").text and executes(node) == []


def test_an_uncertain_result_blocks_the_same_target_until_it_is_released(env, node, monkeypatch):
    monkeypatch.setattr(env.platforms, "_dy_sleep", lambda seconds: None)
    node.rules([PREVIEW, rule(["promotion-strategy-create-designated"], dy_designated_done("ACCEPTED_UNVERIFIED"),
                              execute=True)])
    propose(env)
    first = env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "unknown" and "结果不确定" in first.text and len(executes(node)) == 1
    node.rules([PREVIEW, DONE])
    propose(env)                                            # the same thing again, a new turn: card #2
    blocked = env.proposals.operator_line("s1", "执行 2")
    assert "#1 第 1 项" in blocked.text and "结果不确定" in blocked.text and len(executes(node)) == 1
    assert env.state(1, bundle=2) == "proposed"
    other = env.call("propose_platform_action", designated(DY_ITEM2))   # another product is not blocked
    assert not other.error
    assert "你到平台上核对过了" in env.proposals.operator_line("s1", "已处理 1 的 1").text
    assert "已做好" in env.proposals.operator_line("s1", "执行 2").text
    assert len(executes(node)) == 2


def test_a_verified_action_is_not_made_a_second_time(env, node):
    node.rules([PREVIEW, DONE])
    propose(env)
    env.proposals.operator_line("s1", "执行 1")
    propose(env)
    out = env.proposals.operator_line("s1", "执行 2")
    assert "不做第二次" in out.text and len(executes(node)) == 1
    assert "已处理 1 的 1" in out.text and env.state(1, 2) == "proposed"


def test_a_stopped_item_does_not_run_the_rest_of_a_multi_item_approval(env, node, monkeypatch):
    """With ``agent.continue_on_unverified_independent`` off (P8.1: on by default, tests/test_agent_p8_resilience.py), an
    item that is not done stops the card as it always did."""
    monkeypatch.setattr(env.platforms, "_dy_sleep", lambda seconds: None)
    env.settings.continue_on_unverified_independent = False
    node.rules([PREVIEW, rule(["promotion-strategy-create-designated"], dy_designated_done("ACCEPTED_UNVERIFIED"),
                              execute=True)])
    ctx = env.ctx()
    for item in (DY_ITEM, DY_ITEM2):
        assert not env.call("propose_platform_action", designated(item), ctx).error
    out = env.proposals.operator_line("s1", "执行 1")
    assert len(executes(node)) == 1 and "后面的第 2 项没有动" in out.text and env.state(2) == "proposed"


def test_the_lock_is_held_around_preview_and_execute(env, node, monkeypatch):
    node.rules([PREVIEW, DONE])
    platforms = env.platforms
    lock_file = env.home / "platform" / "cli-dy.lock"
    held = {}

    def probe(label):
        got = []

        def other():
            try:
                with platforms.CliLock(lock_file, wait=0.3):
                    got.append("taken")
            except TimeoutError:
                got.append("busy")

        t = threading.Thread(target=other)
        t.start()
        t.join()
        held[label] = got

    real_preview, real_execute = platforms.preview, platforms.execute

    def preview(*a, **k):
        probe("preview")
        return real_preview(*a, **k)

    def execute(*a, **k):
        probe("execute")
        return real_execute(*a, **k)

    monkeypatch.setattr(platforms, "preview", preview)
    monkeypatch.setattr(platforms, "execute", execute)
    propose(env)
    env.proposals.operator_line("s1", "执行 1")
    assert held == {"preview": ["busy"], "execute": ["busy"]}
    with platforms.CliLock(lock_file, wait=0.3):               # and it is let go afterwards
        pass


def test_a_lock_that_cannot_be_had_leaves_the_item_waiting(env, node):
    node.rules([PREVIEW, DONE])
    propose(env)
    P.EXECUTE_WAIT_SEC, saved = 0.2, P.EXECUTE_WAIT_SEC
    try:
        with env.platforms.CliLock(env.home / "platform" / "cli-dy.lock", wait=1):
            out = env.proposals.operator_line("s1", "执行 1")
    finally:
        P.EXECUTE_WAIT_SEC = saved
    assert "锁" in out.text and env.state() == "proposed" and executes(node) == []


def canned_prices(monkeypatch):
    # These canned plans intentionally have no SKU data. Exercise actual
    # price reads, stale approvals and refusals in test_agent_p19_prices.
    from src.agent import pricecheck
    monkeypatch.setattr(pricecheck, "audit", lambda *a: ([], [], {}))


def _canned(env, monkeypatch, action, run, record):
    """A ready preview and a finished execution of the platform module, spied on (what the context holds)."""
    seen = {}
    if action["action"].startswith("xhs."):
        canned_prices(monkeypatch)
    monkeypatch.setattr(env.platforms, "preview", lambda raw, cfg, **k: {
        "verdict": "ready", "action": action, "problems": [], "facts": [], "steps": [], "run": run})

    def execute(raw, cfg, **kwargs):
        lock = kwargs["context"].get(env.platforms.CLI_HOLD)
        seen.update(kwargs=kwargs, lock_open=getattr(lock, "handle", None) is not None, lock=lock)
        return record

    monkeypatch.setattr(env.platforms, "execute", execute)
    return seen


def test_a_wx_execution_gets_the_held_lock_for_its_read_back(env, monkeypatch):
    wx = {"action": "wx.designated_commission", "item_id": "10000123456", "creator_platform_id": "wx0123456789abcdef",
          "commission_rate": "20"}
    rec = env.platforms.record("VERIFIED_SUCCESS")
    rec["steps"] = [{"name": "plan", "execute": True, "outcome": "VERIFIED_SUCCESS"}]
    rec["created"] = {"wx_links": "weixinstore/10000123456"}
    seen = _canned(env, monkeypatch, wx, {"steps": ["plan"]}, rec)
    out = env.call("propose_platform_action", {**wx, "commission_rate": 20})
    assert not out.error, out.text
    done = env.proposals.operator_line("s1", "执行 1")
    assert seen["lock_open"] and isinstance(seen["lock"], env.platforms.CliLock)
    assert seen["kwargs"]["plan"] == {"steps": ["plan"]} and len(seen["kwargs"]["key"]) == 32
    assert seen["kwargs"]["ledger"] == env.worker.platform_ledger() and "invite_ledger" in seen["kwargs"]["context"]
    assert "weixinstore/10000123456" in done.text and "10000123456" not in done.note.replace("weixinstore/", "")
    card = env.proposals.card("s1", 1)
    assert "wx0123456789abcdef" not in done.text + done.note + card and "…cdef" in card


def test_the_koulin_goes_to_the_operator_and_to_the_model_but_is_never_stored(env, monkeypatch):
    """2026-12-16: the 口令 is a promotion code made to be handed out: the model reads it after the 「执行」 (to fill a form,
    to write her reply) instead of the operator pasting it back; the plan's name and id stay his, and the stored record
    still keeps no 口令."""
    plan = {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01", "items_from": "samples",
            "commission_rate": "25"}
    rec = env.platforms.record("VERIFIED_SUCCESS")
    rec["steps"] = [{"name": "create", "execute": True, "outcome": "VERIFIED_SUCCESS"}]
    rec["created"] = {"invite_code": "KOULIN8899", "item_count": "3", "group_id": "77001", "plan_name": "达人合作7-x"}
    _canned(env, monkeypatch, plan, {"steps": ["create", "code"]}, rec)
    out = env.call("propose_platform_action", {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01",
                                               "items_from": "samples"})
    assert not out.error, out.text
    done = env.proposals.operator_line("s1", "执行 1")
    assert "口令：KOULIN8899" in done.text and "款数：3" in done.text
    assert "口令 KOULIN8899" in done.note and "款数 3" in done.note
    assert "达人合作7-x" not in done.note and "77001" not in done.note
    assert "计划 ID、计划名已经给运营看了" in done.note and "不在这里" in done.note
    dump = json.dumps(env.rows(), ensure_ascii=False)
    assert "KOULIN8899" not in dump and "口令不记" in dump               # kept as the ledger keeps it
    assert "KOULIN8899" not in "".join(map(str, env.events))


def test_named_xhs_plan_opens_styles_and_coupon_context(env, monkeypatch):
    canned_prices(monkeypatch)
    env.settings.config["platforms"] = {**(env.settings.config.get("platforms") or {}), "xhs_plan_coupons": True}
    seen = {}

    def ready(raw, cfg, **kwargs):
        seen.update(raw=raw, context=kwargs["context"])
        return {"verdict": "ready", "action": raw, "facts": [], "steps": [], "run": {"steps": ["create", "code", "coupons"]}}

    monkeypatch.setattr(env.platforms, "preview", ready)
    bad = env.call("propose_platform_action", {
        "action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01", "items_from": "named", "styles": [],
    })
    assert bad.error and "小红书 24 位商品 ID" in bad.text and env.rows() == []
    out = env.call("propose_platform_action", {
        "action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01",
        "items_from": "named", "styles": ["A726DEMO1A", "A726DEMO2B", XHS_ITEM.lower()],
    })
    assert not out.error, out.text
    assert seen["context"]["coupons"] is True
    assert seen["raw"]["styles"] == ["A726DEMO1A", "A726DEMO2B", XHS_ITEM]
    item = env.rows()[0]
    action = json.loads(item["payload"])["action"]
    assert action["items_from"] == "named" and "item_id" not in action


def test_second_single_xhs_plan_in_one_turn_is_sent_back_to_named(env, monkeypatch):
    canned_prices(monkeypatch)
    monkeypatch.setattr(env.platforms, "preview", lambda raw, cfg, **kwargs: {
        "verdict": "ready", "action": raw, "facts": [], "steps": [], "run": {"steps": ["create", "code"]}})
    ctx = env.ctx()
    args = {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01", "item_id": XHS_ITEM, "commission_rate": 25}
    first = env.call("propose_platform_action", args, ctx)
    assert not first.error, first.text
    second_args = dict(args, item_id=XHS_ITEM + "_another")
    second = env.call("propose_platform_action", second_args, ctx)
    assert second.error and "items_from = named" in second.text and "不要分建多个口令" in second.text
    assert len(env.rows()) == 1


def test_a_reading_koulin_opens_nothing_and_blocks_nothing(env, monkeypatch):
    plan = {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01", "items_from": "samples",
            "commission_rate": "25"}
    rec = env.platforms.record("VERIFIED_SUCCESS")
    rec["steps"] = [{"name": "code", "execute": False, "outcome": "VERIFIED_SUCCESS"}]
    _canned(env, monkeypatch, plan, {"steps": ["code"]}, rec)
    args = {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01", "items_from": "samples"}
    assert not env.call("propose_platform_action", args).error
    assert env.rows()[0]["targets"] == "[]"
    env.proposals.operator_line("s1", "执行 1")
    assert not env.call("propose_platform_action", args).error
    assert "没有执行" not in env.proposals.operator_line("s1", "执行 2").text


def test_a_not_done_result_is_failed_and_may_be_proposed_again(env, node):
    refused = dy_designated_done("FAILED")
    node.rules([PREVIEW, rule(["promotion-strategy-create-designated"], refused, execute=True)])
    propose(env)
    out = env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "failed" and "没有做成" in out.text and "什么都没写" in out.text
    node.rules([PREVIEW, DONE])
    propose(env)
    assert "已做好" in env.proposals.operator_line("s1", "执行 2").text         # failed does not block


def test_an_item_cannot_be_approved_by_another_route(env, node):
    """No public method of Proposals executes, approves or settles without the approval line."""
    public = [n for n in dir(env.proposals) if not n.startswith("_") and callable(getattr(env.proposals, n))]
    assert sorted(public) == ["card", "operator_line", "propose", "stale_sends", "waiting"]
    assert not hasattr(env.proposals, "execute") and not hasattr(env.proposals, "approve")


def test_the_preview_context_is_the_workers_minus_its_job_keys(tmp_path, monkeypatch, node):
    canned_prices(monkeypatch)
    cfg = node.settings()["platforms"]
    cfg["xhs_plan_coupons"] = True
    env = Env(tmp_path, monkeypatch, cfg)
    contexts = []
    plan = {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01", "items_from": "samples",
            "commission_rate": "25"}
    dy = {"action": "dy.designated_commission", "item_id": DY_ITEM, "creator_platform_id": DY_UID,
          "commission_rate": "20"}

    def preview(raw, cfg, **k):
        contexts.append((raw["action"], k["context"]))
        return {"verdict": "ready", "action": raw, "problems": [], "facts": [], "steps": [],
                "run": {"steps": ["create", "code"]}}

    monkeypatch.setattr(env.platforms, "preview", preview)
    env.call("propose_platform_action", {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01",
                                         "items_from": "samples"})
    env.call("propose_platform_action", {**dy, "commission_rate": 20})
    (name1, c1), (name2, c2) = contexts
    assert c1["coupons"] is True and "coupons" not in c2                 # only a 口令 asks for its 直播价券
    for c in (c1, c2):
        assert set(c) <= {"invite_ledger", "douyin_ids", "coupons"}      # no job_id / party_id / audit of a worker's job
        assert c["douyin_ids"] == [] and c["invite_ledger"].endswith("creator-invites")
    (tmp_path / "off").mkdir()
    off = Env(tmp_path / "off", monkeypatch, node.settings()["platforms"])     # the switch off: no coupons asked
    monkeypatch.setattr(off.platforms, "preview", preview)
    contexts.clear()
    off.call("propose_platform_action", {"action": "xhs.direct_plan", "creator_platform_id": "xhs_creator_01",
                                         "items_from": "samples"})
    assert "coupons" not in contexts[0][1]


def test_channel_products_an_earlier_try_made_are_handed_to_the_next_execution(env, monkeypatch):
    link = {"action": "dy.channel_goods", "item_id": DY_ITEM, "creator_platform_id": DY_UID,
            "title_prefix": "【小美专属】", "exclusive": True, "convention": 1}
    partial = env.platforms.record("PARTIAL", ["建好了渠道品，没绑上她"])
    partial["steps"] = [{"name": "create", "execute": True, "outcome": "VERIFIED_SUCCESS"}]
    partial["created"] = {"channel_id": "7200000000000001"}
    seen = _canned(env, monkeypatch, link, {"steps": ["create", "bind"]}, partial)
    args = {"action": "dy.channel_goods", "item_id": DY_ITEM, "creator_platform_id": DY_UID, "title_prefix": "【小美专属】"}
    assert not env.call("propose_platform_action", args).error
    out = env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "unknown" and "7200000000000001" in out.text and "渠道品 ID" in out.text
    assert "leftover" not in seen["kwargs"]["context"]
    assert not env.call("propose_platform_action", args).error
    assert "不能直接做" in env.proposals.operator_line("s1", "执行 2").text
    env.proposals.operator_line("s1", "已处理 1 的 1")
    env.proposals.operator_line("s1", "执行 2")
    assert seen["kwargs"]["context"]["leftover"] == ["7200000000000001"]


def test_a_worker_with_another_home_is_not_touched(env, monkeypatch, tmp_path):
    monkeypatch.setattr(env.worker, "HOME_DIR", tmp_path / "elsewhere")
    out = env.call("propose_platform_action", designated())
    assert out.error and "锁和台账会对不上" in out.text and env.rows() == []


def test_an_approval_key_the_ledger_already_has_is_reported_and_never_run_again(env, monkeypatch):
    rec = env.platforms.record("ALREADY_RUN", ["这次批准已经执行过（或者执行到一半中断了），不会再执行；结果以平台后台为准"])
    rec["earlier"] = {"outcome": "VERIFIED_SUCCESS", "finished_at": 1.0}
    calls = []
    _canned(env, monkeypatch, designated(), {"steps": ["designated"]}, rec)
    real = env.platforms.execute
    monkeypatch.setattr(env.platforms, "execute", lambda *a, **k: calls.append(1) or real(*a, **k))
    assert not env.call("propose_platform_action", designated()).error
    out = env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "unknown" and "ALREADY_RUN" in out.text and "写入成功，读回核验通过" in out.text
    assert calls == [1] and "不能再执行" in env.proposals.operator_line("s1", "执行 1 的 1").text and calls == [1]


def test_grouped_channel_uses_dossier_and_real_preview_shape(env, node):
    from src.agent.dossier import Dossiers
    from platform_fakes import (DY_SKU2, DY_SKU2B, dy_agreed_preview, dy_bound_list, dy_read_preview,
                                dy_create_done, dy_bind_preview, dy_bind_done)

    env.settings.card_style = "clean"
    store = Dossiers(env.settings.agent_home / "dossiers.db")
    cid = store.create("小美")
    store.add_fact(cid, "dy_uid", DY_UID, source="店主说的", who="店主")
    store.close()
    action = {"action": "dy.channel_goods", "item_id": DY_ITEM2, "creator_platform_id": DY_UID,
              "title_prefix": "【小美专属】"}
    agreed = dy_agreed_preview([(DY_SKU2, "均码黑色", "315.00", "283.00", 100, 500),
                                (DY_SKU2B, "均码咖啡", "290.00", "261.00", 30, 30)], item=DY_ITEM2)
    read = dy_read_preview([(DY_SKU2, "均码黑色", "315.00", 500), (DY_SKU2B, "均码咖啡", "290.00", 30)], item=DY_ITEM2)
    node.rules([rule(["channel-goods-list"], dy_bound_list(item=DY_ITEM2)),
                rule(["channel-goods-create"], read, execute=False, agreement=False),
                rule(["channel-goods-create"], agreed, execute=False, agreement=True),
                rule(["channel-goods-create"], dy_create_done(item=DY_ITEM2), execute=True, agreement=True),
                rule(["channel-goods-bind"], dy_bind_preview(), execute=False),
                rule(["channel-goods-bind"], dy_bind_done(), execute=True), PREVIEW, DONE])
    ctx = env.ctx()
    for a in (action, designated(DY_ITEM2)):
        result = env.call("propose_platform_action", a, ctx)
        assert not result.error, result.text
    card = env.proposals.card("s1", env.turn)
    assert card.startswith("📌 #1 · 小美")
    assert all(s in card for s in ["黑色", "咖啡", "283.00", "261.00", "库存30", "[2,1]"])
    assert "同步主商品" not in card and "长期有效" not in card
    receipt = env.proposals.operator_line("s1", "执行 1").text
    assert env.state(1) == env.state(2) == "done"
    assert [argv[2] for argv in executes(node)] == [
        "promotion-strategy-create-designated", "channel-goods-create", "channel-goods-bind"]
    assert "专属链接：https://" in receipt.splitlines()[-1]

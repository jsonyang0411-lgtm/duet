"""直播群真实说法回放。使用临时审批库和假千川，刻意注入模型选错工具的情况。"""
import json

import pytest

from src.live_ops import commands
from src.live_ops.context import spoken
from src.live_ops.store import LiveStore
from test_live_ops_engine import APPROVER, HOST, NOBID, CUSTOM, VIDEO, PLAN, _real_task
from test_live_ops_v2_adoption import rig, approve
from test_live_ops_v2_watch import _Reply


def action(kind, **params):
    return "live_prepare_action", {"action": kind, "params": params}


def stack(amounts, hours, video=VIDEO):
    return "live_prepare_stack", {"budget": amounts, "durations": hours, "video": video}


def rebuild(ref, **changes):
    return "live_prepare_rebuild", {"ref": ref, **changes}


def ask(rig, text, *calls):
    rig.client.replies.extend([_Reply("", calls), _Reply("已核对")])
    return rig.advisor.ask(text)


def fast(rig, text):
    return commands.handle_fast_command(rig.engine, rig.store, text)


def saved(rig, pid):
    return json.loads((rig.engine.plans_dir / f"{pid}.json").read_text("utf-8"))


def arguments(rig, pid):
    args = saved(rig, pid)["calls"][0][1]
    return dict(zip(args[::2], args[1::2]))


def room_tasks(rig):
    for i, (tid, budget) in enumerate([(NOBID, 150), (CUSTOM, 200)]):
        row = _real_task(tid, "放量-直播间画面", "nobid", 12, 0, budget)
        row.update(materials=[{"kind": "room", "materialId": "8800123456789"}], durationHours=3+i)
        rig.fake.tasks[tid] = row
    rig.engine.snapshot(fresh=True)


@pytest.mark.parametrize("text,amounts,hours", [
    ("这条，100-1.5 150-2小时", [100, 150], [1.5, 2]),
    ("这条素材，150-1.5,200-2,250-2.5", [150, 200, 250], [1.5, 2, 2.5]),
    ("然后再给300-4小时，400-6小时", [300, 400], [4, 6]),
    ("给多两条，150-1.5 200-2小时", [150, 200], [1.5, 2]),
    ("这条素材，给多2条，150-1.5,200-2", [150, 200], [1.5, 2]),
    ("这条素材\n给多两条\n150-1.5 200-2小时\n第2条改成250-2.5h", [150, 250], [1.5, 2.5]),
    ("100元跑1.5小时 + 150元跑2小时，各一条", [100, 150], [1.5, 2]),
    ("2条放量，150-1.5 200-2小时", [150, 200], [1.5, 2]),
    ("250-4小时 300-6小时", [250, 300], [4, 6]),
    ("这条，100-1.5 150-2小时，出卡但别执行", [100, 150], [1.5, 2]),
    ("只出卡，这条，100-1.5 150-2小时，先不执行", [100, 150], [1.5, 2]),
    ("这条素材1000-4小时，400-6小时", [1000, 400], [4, 6]),
])
def test_real_tiers_keep_pairs_and_material(rig, text, amounts, hours):
    rig.engine.limits["budgets"].update(single_nobid_max_yuan=1000, session_added_budget_cap_yuan=10000)
    assert spoken(text)[0] == list(zip(amounts, hours))
    assert fast(rig, text) is None
    ask(rig, text, stack(amounts, hours))
    cards = rig.store.pending()
    assert len(cards) == len(amounts)
    assert len({r["group_id"] for r in cards}) == 1
    for row, amount, duration in zip(cards, amounts, hours):
        args = arguments(rig, row["plan_id"])
        assert args["--videos"] == VIDEO
        assert (float(args["--budget"]), float(args["--duration"])) == (amount, duration)
    assert not rig.fake.executed()


def test_old_limit_still_applies_then_no_automatic_retry(rig):
    line = "然后再给300-4小时，400-6小时"
    assert "超出 100 元" in ask(rig, line, stack([300, 400], [4, 6]))
    rig.engine.limits["budgets"].update(single_nobid_max_yuan=1000, session_added_budget_cap_yuan=10000)
    before = len(rig.client.calls)
    reply = rig.advisor.ask("1 我们额度更新了 你先尝试下")
    assert "单条上限 ¥1000" in reply and "未重试、未出卡、未执行" in reply
    assert len(rig.client.calls) == before
    assert not rig.store.pending()
    assert "合计 ¥700" in ask(rig, line, stack([300, 400], [4, 6]))
    assert not rig.fake.executed()


def test_screen_tiers_and_control_bid_are_distinct(rig):
    rig.advisor.ask("放量画面-100预算，3条，分别为 12-14-16小时")
    assert not rig.client.calls
    for i, duration in enumerate([12, 14, 16], 1):
        p = arguments(rig, f"Q{i}")
        assert (p["--material"], p["--budget"], p["--duration"]) == ("live", "100", str(duration))
    line = "控本-短檐不挑头围男女同款-50.4-1218 给多2条，出价一条54，一条56"
    ask(rig, line, *(action("heat_start", mode="custom", goal="deal", budget=300,
                            bid=bid, videos=[VIDEO]) for bid in (54, 56, 58)))
    assert len(rig.store.pending()) == 5
    assert [arguments(rig, p)["--bid"] for p in ("Q4", "Q5")] == ["54", "56"]
    assert not rig.fake.executed()


@pytest.mark.parametrize("text", [
    "这条，给多两条，100-1 150-2 200-3", "这条，150-1.5,200-2.2", "然后再给300-4小时，400-6小时，再加一条",
    "素材尾号1824 100-1，素材尾号9911 150-2", "这条，100-1.5 150-2小时\n第3条改成200-4h",
    "这条，100-1.5 150-2小时 2026-12-18", "这条，100-1.5 150-2小时，提5%",
])
def test_conflicts_cannot_be_completed_by_guessing(rig, text):
    assert spoken(text)[1]
    ask(rig, text, stack([100, 150], [1.5, 2]))
    assert not rig.store.pending()


@pytest.mark.parametrize("text", [
    "这条先别投，只看看效果", "先不要投", "先别关", "先不动", "先等等", "别出卡", "不出单", "不要重建",
    "只算预算", "分析一下现在的投放", "看看这条值不值得投", "这两条重建划算吗？", "只讨论一下",
    "这条，100-1.5 150-2小时，先不投", "如果按100-1 150-2投会怎么样", "素材尾号4567，100-1 150-2 要不要投",
    "1 我们额度更新了 你先尝试下", "上限已经调到1000了", "控本要不要加预算", "这几条确认吗？",
    "放量 100 2 先别投", "叠投 100-1 150-2 只看效果", "这条先别投（引用：确认 Q1）", "只读分析，先不要出单",
])
def test_read_only_blocks_all_proposals_even_when_model_misfires(rig, text):
    assert fast(rig, text) is None
    assert not (commands.parse_approval(text) or {}).get("plan_ids")
    ask(rig, text, stack([100, 150], [1, 2]), rebuild("#1"),
        action("heat_start", budget=100, duration=1, material="live"), action("heat_stop", task=NOBID))
    assert not rig.store.pending() and not rig.fake.executed()
    assert not any(c[3] in ("heat-start", "heat-stop") for c in rig.fake.calls)


def test_denial_of_one_operation_preserves_the_other(rig):
    ask(rig, "先别关，只改预算到200元", action("heat_stop", task=NOBID), action("heat_edit", task=NOBID, budget=200))
    ask(rig, "这条关了", action("heat_start", budget=150, duration=2, material="live"), action("heat_stop", task=CUSTOM))
    assert [r["action"] for r in rig.store.pending()] == ["heat_edit", "heat_stop"]
    assert not rig.fake.executed()


@pytest.mark.parametrize("reverse", [True, False])
def test_q104_q105_overlap_and_aliases_across_model_steps(rig, reverse):
    rig.engine.snapshot(fresh=True)
    calls = [action("heat_stop", task=["#1", "#2", NOBID]), action("heat_stop", task=CUSTOM)]
    if reverse:
        calls.reverse()
    rig.client.replies += [_Reply("", [c]) for c in calls] + [_Reply("已核对")]
    rig.advisor.ask("全都关掉这几条计划")
    rows = rig.store.pending()
    assert len(rows) == (2 if reverse else 1)
    assert len([c for c in rig.fake.calls if c[3] == "heat-stop"]) == 2
    approve(rig, "确认 " + " ".join(r["plan_id"] for r in rows))
    assert sorted(c[c.index("--task")+1] for c in rig.fake.executed()) == [NOBID, CUSTOM]


def test_fast_aliases_and_conflicting_operations_do_not_double_count(rig):
    rig.engine.snapshot(fresh=True)
    fast(rig, f"关 #1、{NOBID} #2 #2")
    assert len(saved(rig, "Q1")["calls"]) == 2
    ask(rig, "处理下这批", action("heat_edit", task="#1", budget=150), action("heat_switch", task=NOBID, to="off"))
    assert len(rig.store.pending()) == 2
    assert not rig.fake.executed()


@pytest.mark.parametrize("text", ["重新给两条长时长的 8小时", "先结束两条旧的，再按同样预算重开两条",
                                  "这两条重建", "先关 #1 再新建，100元1小时，按原素材"])
def test_scattered_cards_cannot_bypass_rebuild(rig, text):
    room_tasks(rig)
    stop = action("heat_stop", task=["#1", "#2"])
    start = action("heat_start", budget=150, duration=8, material="live")
    ask(rig, text, start, stop, start, stack([150, 200], [8, 8], "画面"))
    assert not rig.store.pending() and not rig.fake.executed()


def test_q80_q82_all_stops_before_any_creation_across_restart(rig):
    room_tasks(rig)
    ask(rig, "重新给两条长时长的 8小时", rebuild(["#1", "#2", NOBID], duration=8))
    assert [r["action"] for r in rig.store.pending()] == ["heat_stop", "heat_start", "heat_start"]
    assert len(rig.store.list_advice()) == 1
    for pid, amount in [("Q2", "150"), ("Q3", "200")]:
        assert saved(rig, pid)["requires_stop"]["tasks"] == [NOBID, CUSTOM]
        p = arguments(rig, pid)
        assert (p["--material"], p["--duration"], p["--budget"]) == ("live", "8", amount)
    rig.store.close()
    rig.store = LiveStore(rig.ws, now=lambda: rig.clock().timestamp())
    assert "暂不执行" in approve(rig, "确认 Q2 Q3")
    assert not rig.fake.executed()
    approve(rig, "确认 Q3 Q1 Q2")
    assert [c[3] for c in rig.fake.executed()] == ["heat-stop", "heat-stop", "heat-start", "heat-start"]
    assert rig.engine.session_added() == 350


def test_changed_bid_and_failed_rebuild_do_not_detach(rig):
    rig.engine.snapshot(fresh=True)
    ask(rig, "先关 #2 再按原素材新建，日预算300，出价45.9", rebuild("#2", budget=300, bid=45.9))
    assert arguments(rig, "Q2")["--bid"] == "45.9"
    assert "暂不执行" in approve(rig, "确认 Q2")
    assert not rig.fake.executed()
    rig.fake.tasks[NOBID]["materials"] = [{"kind": "video"}]
    ask(rig, "重建 #1", rebuild("#1"), action("heat_start", budget=100, duration=1, videos=[VIDEO]))
    assert len(rig.store.pending()) == 2


@pytest.mark.parametrize("failure", ["order", "refused", "partial", "uncertain", "no_change", "missing", "forged"])
def test_unverified_stop_never_unlocks_replacements(rig, failure):
    room_tasks(rig)
    fast(rig, "重建 #1 #2")
    if failure == "order":
        rig.fake.new_order(CUSTOM)
    elif failure == "missing":
        rig.store._db.execute("UPDATE approvals SET group_id='' WHERE plan_id='Q1'")
    elif failure == "forged":
        rig.store.mark("Q1", "executed")
    else:
        def fake(argv):
            if "--execute" in argv and argv[3] == "heat-stop" and CUSTOM in argv:
                rig.fake.execute_answer = {"refused": (2, {"overall":"REFUSED", "platformWrites":0}),
                                           "uncertain": (1, None), "partial": (1, {"overall":"PARTIAL"}),
                                           "no_change": (0, {"overall": "NO_CHANGE", "platformWrites": 0, "executed": True,
                                                             "items": [{"targetId": CUSTOM, "outcome": "NO_CHANGE_NEEDED"}]})}[failure]
            return rig.fake(argv)
        rig.engine.runner = fake
    approve(rig, "确认 Q2 Q3" if failure in ("missing", "forged") else "确认 Q1-Q3")
    approve(rig, "确认 Q2 Q3")
    assert not any(c[3] == "heat-start" for c in rig.fake.executed())
    assert not rig.engine.session_added()


def test_direct_commit_cannot_bypass_rebuild_and_cannot_authorize_missing_card(rig):
    room_tasks(rig)
    fast(rig, "重建 #1 #2")
    with pytest.raises(Exception, match="禁止重建"):
        rig.engine.commit("Q3", rig.store.get("Q3")["digest"], APPROVER)
    approve(rig, "确认 Q1 Q3")
    assert rig.store.get("Q2")["status"] == "pending"
    assert [c[3] for c in rig.fake.executed()] == ["heat-stop", "heat-stop", "heat-start"]


def test_duplicate_names_across_groups_and_restarts_are_avoided(rig):
    line = f"叠投 150-1.5,200-2,250-2.5 {VIDEO}"
    fast(rig, line)
    rig.engine = type(rig.engine)(rig.ws, rig.engine.limits, rig.fake, now=rig.clock, hostname=lambda: HOST)
    fast(rig, line)
    fast(rig, f"放量 150 1.5 {VIDEO}")
    fast(rig, f"放量 150 1.5 {VIDEO}")
    names = [arguments(rig, r["plan_id"])["--name"] for r in rig.store.pending()]
    assert len(set(names)) == len(names) == 8
    assert all(len(n) <= 60 and not any(c.isspace() for c in n) for n in names)
    approve(rig, "确认 Q1 Q4")
    assert [c[c.index("--name")+1] for c in rig.fake.executed()] == [names[0], names[3]]


def test_platform_name_collision_is_reported_without_writing(rig):
    def run(argv):
        reply = rig.fake(argv)
        if argv[3] == "heat-start":
            reply.data["checks"] = {"nameExists":True}
            reply.data["items"][0]["blocked"] = True
        return reply
    rig.engine.runner = run
    with pytest.raises(Exception, match="同名任务") as failure:
        fast(rig, "放量 100 1 画面")
    assert "同名任务" in commands.preview_error(failure.value)
    assert not rig.store.pending() and not rig.fake.executed()


def test_name_taken_after_approval_card_requires_new_preview(rig):
    fast(rig, "放量 150 2 " + VIDEO)
    rig.fake.tasks["8000001"] = _real_task("8000001", arguments(rig, "Q1")["--name"], "nobid", 0, 0, 150)
    assert "同名任务" in approve(rig, "确认 Q1")
    assert not rig.fake.executed() and not rig.engine.ledger_rows()


def test_q77_pending_review_stops_renamed_q91_before_preview(rig):
    # 旧单的任务名未带随机标识。结果未核实时不能换个名字再投。
    (rig.engine.plans_dir / "Q76.json").write_text("{}")
    old = rig.engine.prepare("heat_start", {"mode":"nobid", "budget":150, "duration":1.5,
                                           "name":"叠投-素材1824-150-1.5h-1218-1", "videos":[VIDEO]})
    rig.store.register(old)
    rig.fake.execute_answer = (1, None)
    assert "待复核" in approve(rig, "确认 Q77")
    before = len(rig.fake.calls)
    reply = ask(rig, "这条素材，150-1.5,200-2,250-2.5", stack([150, 200, 250], [1.5, 2, 2.5]))
    assert "复核 Q77" in reply and not rig.store.pending()
    assert not any(c[3] == "heat-start" for c in rig.fake.calls[before:])
    assert len(rig.fake.executed()) == 1 and rig.engine.session_added() == 150


def test_legacy_overlapping_cards_never_repeat_a_stop_on_batch_approval(rig):
    fast(rig, "关 " + CUSTOM)
    fast(rig, "关 " + CUSTOM + " " + NOBID)
    answer = approve(rig, "确认 Q1 Q2")
    assert "追投目标重复" in answer
    assert len(rig.fake.executed()) == 1 and CUSTOM in rig.fake.executed()[0]


@pytest.mark.parametrize("bad", ["missing", "running", "wrong_target", "wrong_plan", "zero_writes"])
def test_ambiguous_verified_receipt_does_not_unlock_rebuild(rig, bad):
    def run(argv):
        result = rig.fake(argv)
        if argv[3] == "heat-stop" and "--execute" in argv:
            if bad == "missing":
                result.data.pop("readBack")
            if bad == "running":
                result.data["readBack"]["task"]["status"]["group"] = "running"
            if bad == "wrong_target":
                result.data["readBack"]["task"]["id"] = CUSTOM
            if bad == "wrong_plan":
                result.data["plan"] = {"id":"12345678", "scene":"uni"}
            if bad == "zero_writes":
                result.data["platformWrites"] = 0
        return result
    rig.engine.runner = run
    fast(rig, "重建 " + NOBID)
    assert "结果不确定" in approve(rig, "确认 Q1 Q2")
    assert rig.store.get("Q1")["status"] == "uncertain"
    assert rig.store.get("Q2")["status"] == "skipped"
    assert [c[3] for c in rig.fake.executed()] == ["heat-stop"]


def test_q52_q53_price_changes_bind_real_task_and_original_material(rig):
    rig.fake.tasks[CUSTOM].update(materials=[{"kind":"room", "materialId":"8800123456789"}],
                                  bidYuan=51, budgetYuan=300)
    rig.engine._index_path().write_text(json.dumps({"next":104, "retired":[], "map":{CUSTOM:103}}))
    ask(rig, "这个降价重建一条，不用跑快，让它慢慢跑", rebuild("#103"))
    assert not rig.store.pending()
    line = "出价降到 45.9（51×0.9），按直播间画面投，其他照原来的：日预算 300 不设时长，先关 #103 再新建"
    ask(rig, line, rebuild("#103", bid=51))
    assert not rig.store.pending()
    ask(rig, line, rebuild("#103"))
    args = arguments(rig, "Q2")
    assert (args["--bid"], args["--budget"], args["--material"]) == ("45.9", "300", "live")
    assert "暂不执行" in approve(rig, "确认 Q2")
    assert not rig.fake.executed()
    approve(rig, "确认 Q1 Q2")
    assert [c[3] for c in rig.fake.executed()] == ["heat-stop", "heat-start"]


def test_rebuild_tool_accepts_only_all_refs_then_no_detached_fallback(rig):
    room_tasks(rig)
    rig.client.replies += [_Reply("", [rebuild("#1")]), _Reply("", [rebuild(["#1", "#2"])]),
                           _Reply("", [action("heat_start", material="live", budget=150, duration=8)]),
                           _Reply("已核对")]
    rig.advisor.ask("重新给两条长时长的 8小时")
    assert len(rig.store.pending()) == 3
    assert {arguments(rig, pid)["--duration"] for pid in ("Q2", "Q3")} == {"8"}
    tools = [t.name for t in rig.client.calls[0]["tools"] if t.name.startswith("live_prepare_")]
    assert tools == ["live_prepare_rebuild"]
    assert not rig.fake.executed()


def test_independent_addition_does_not_depend_on_unrelated_stop(rig):
    ask(rig, "关掉旧的，另外加一条独立的画面放量", action("heat_stop", task=NOBID),
        action("heat_start", material="live", budget=100, duration=2))
    approve(rig, "确认 Q2")
    assert rig.store.get("Q1")["status"] == "pending"
    assert [c[3] for c in rig.fake.executed()] == ["heat-start"]


@pytest.mark.parametrize("line", ["大计划微调*1.05", "大计划调高5%", "大计划再上调5%", "大计划提升5%", "大计划提一手5%"])
def test_main_roi_phrases_do_not_create_a_heat_task(rig, line):
    ask(rig, line, action("heat_start", budget=100, duration=1, material="live"), action("plan_roi", to=20.11))
    assert [r["action"] for r in rig.store.pending()] == ["plan_roi"]
    assert not rig.fake.executed()


@pytest.mark.parametrize("text", ["分析下最新直播情况 给出你的意见和建议", "分析一下数据，给出你的业务建议",
                                 "不采纳上面建议，不能结束关停", "关了重建合适吗", "先别关，改预算可以吗",
                                 "帮我确认一下Q77", "确认 Q1\n先不要投", "先不投，确认 Q1", "这条素材，给多两条"])
def test_discussion_or_missing_details_never_expose_proposal_tools(rig, text):
    ask(rig, text, action("heat_stop", task=NOBID), rebuild(NOBID))
    assert not any(t.name.startswith("live_prepare_") for t in rig.client.calls[0]["tools"])
    assert not rig.store.pending() and not rig.fake.executed()


def test_alias_suppression_only_within_one_turn(rig):
    first = action("heat_stop", task="#1")
    ask(rig, "关掉这条", first, action("heat_stop", task=NOBID, plan_id=PLAN, scene="uni"))
    assert len(rig.store.pending()) == 1
    approve(rig, "取消 Q1")
    ask(rig, "关掉这条", first)
    assert [r["plan_id"] for r in rig.store.pending()] == ["Q2"]


def test_same_target_in_older_edit_and_stop_cards_is_not_touched_twice(rig):
    fast(rig, "改预算 " + NOBID + " 200")
    fast(rig, "关 " + NOBID)
    assert "追投目标重复" in approve(rig, "确认 Q1 Q2")
    assert [c[3] for c in rig.fake.executed()] == ["heat-edit"]


@pytest.mark.parametrize("text", ["重建12条", "重建任务 " + CUSTOM, "先关 " + CUSTOM + " 再建",
                                  "重建 #1，#2", "这两条重开"])
def test_mismatch_with_original_task_or_count_never_starts_rebuild(rig, text):
    room_tasks(rig)
    ask(rig, text, rebuild(NOBID))
    assert not rig.store.pending() and not rig.fake.executed()


def test_generic_rebuild_tool_failure_cannot_fall_back_to_loose_cards(rig):
    ask(rig, "原来这组换一下", rebuild("#900"),
        action("heat_start", material="live", budget=100, duration=1), action("heat_stop", task=NOBID))
    assert not rig.store.pending() and not rig.fake.executed()


def test_single_rebuild_group_even_if_model_sends_two_separate_groups(rig):
    room_tasks(rig)
    ask(rig, "重新建这条", rebuild(NOBID), rebuild(CUSTOM))
    assert len(rig.store.pending()) == 2
    assert saved(rig, "Q2")["requires_stop"]["tasks"] == [NOBID]


def test_dont_stop_only_change_duration_does_not_permit_budget(rig):
    ask(rig, "先别关，只改时长到2小时", action("heat_stop", task=NOBID),
        action("heat_edit", task=NOBID, budget=200), action("heat_edit", task=NOBID, duration=2))
    assert len(rig.store.pending()) == 1
    assert arguments(rig, "Q1")["--duration"] == "2"
    assert "--budget" not in arguments(rig, "Q1")
    assert not rig.fake.executed()


@pytest.mark.parametrize("text", ["这条", "这条素材", "然后再给", "没让你投", "请问这条还能加么",
                                 "分析一下这条的出卡逻辑", "不要主动出卡", "先不许关", "不要先投",
                                 "先别关，改预算，只分析", "先别关，讨论一下，改预算", "请帮我分析这条出单情况",
                                 "现在预算是多少", "这条素材上限没问题吧", "这条，100-1.5 150-2小时\n看看能不能把它打起来"])
def test_incomplete_or_discussion_is_read_only(rig, text):
    ask(rig, text, action("heat_start", material="live", budget=100, duration=1), action("heat_stop", task=NOBID))
    assert not rig.store.pending() and not rig.fake.executed()
    assert not any(t.name.startswith("live_prepare_") for t in rig.client.calls[0]["tools"])


def test_named_material_does_not_change_the_requested_edit(rig):
    ask(rig, "这条素材别关，只改预算到200元", action("heat_edit", task=NOBID, budget=200))
    assert arguments(rig, "Q1")["--budget"] == "200"
    ask(rig, "先别关，只改出价到15", action("heat_stop", task=CUSTOM), action("heat_bid", task=CUSTOM, to=15))
    assert [r["action"] for r in rig.store.pending()] == ["heat_edit", "heat_bid"]
    assert not rig.fake.executed()


def test_same_addition_with_explicit_defaults_or_renamed_is_one_proposal(rig):
    ask(rig, "再给一条放量，150元跑1小时", action("heat_start", videos=[VIDEO], budget=150, duration=1),
        action("heat_start", videos=[VIDEO], budget=150, duration=1, name="另一个名称",
               plan_id=PLAN, scene="uni", mode="nobid", material="video"))
    assert len(rig.store.pending()) == 1
    assert len([c for c in rig.fake.calls if c[3] == "heat-start"]) == 1
    assert not rig.fake.executed()


@pytest.mark.parametrize("claim", [
    "收到，我按截图查到的三条叠投追投已出关停待批单，三条都是结束追投。",
    "已生成两张待审批卡。", "关停卡已出，请核对。", "已经出卡了。", "已提交结束追投的待批单。",
    "已生成确认卡。", "关停卡出好了，请核对。"
])
def test_spoken_receipt_without_tool_or_card_is_corrected_even_with_old_cards(rig, claim):
    fast(rig, "关 " + NOBID)
    rig.client.replies = [_Reply(claim)]
    answer = rig.advisor.ask("全都关掉这几条计划")
    assert "没有生成待审批卡" in answer and "未执行" in answer and "Q1" not in answer
    assert claim not in answer and claim not in str(rig.advisor.history[-1])
    assert len(rig.client.calls) == 1 and len(rig.store.pending()) == 1 and not rig.fake.executed()


def test_registered_targets_decide_stop_receipt_not_the_models_summary(rig):
    rig.client.replies = [_Reply("", [action("heat_stop", task=[NOBID, CUSTOM]),
                                    action("heat_stop", task=CUSTOM)]), _Reply("关停卡已出，共 3 个任务。")]
    answer = rig.advisor.ask("全都关掉这几条计划")
    assert "1 张关停待审批卡，共 2 个任务，尚未执行" in answer
    assert "3 个任务" not in answer and "【待审批 Q1" in answer
    assert len(rig.store.pending()) == 1 and not rig.fake.executed()


def test_cancelled_card_cannot_be_returned_as_pending(rig, monkeypatch):
    register = rig.store.register

    def register_then_cancel(*args, **kwargs):
        register(*args, **kwargs)
        rig.store.mark("Q1", "cancelled")

    monkeypatch.setattr(rig.store, "register", register_then_cancel)
    rig.client.replies = [_Reply("", [action("heat_stop", task=NOBID)]), _Reply("关停卡已出。")]
    answer = rig.advisor.ask("这条关了")
    assert "已处理" in answer and "卡已出" not in answer and "【待审批" not in answer
    assert rig.store.get("Q1")["status"] == "cancelled" and not rig.fake.executed()


def test_missing_approval_row_never_produces_a_success_receipt(rig, monkeypatch):
    monkeypatch.setattr(rig.store, "register", lambda *a, **kw: None)
    rig.client.replies = [_Reply("", [action("heat_stop", task=NOBID)]), _Reply("关停卡已出。")]
    answer = rig.advisor.ask("这条关了")
    assert "未登记" in answer and "卡已出" not in answer and "【待审批" not in answer
    assert not rig.store.pending() and not rig.fake.executed()


@pytest.mark.parametrize("text", ["本次只读分析，没有出单。", "未生成确认卡。", "暂时没有出卡，缺少素材。", "这条已出单，成交两笔。"])
def test_readonly_and_conversion_wording_remains_intact(rig, text):
    rig.client.replies = [_Reply(text)]
    assert rig.advisor.ask("帮我看看数据") == text
    assert not rig.store.pending() and not rig.fake.executed()


@pytest.mark.parametrize("ids", [["Q89"], ["Q77", "Q89"]])
def test_uncertain_status_comes_from_ledger_without_model_guessing(rig, ids):
    for pid in ids:
        rig.engine._append(rig.engine.ledger_path, {"plan_id": pid, "action": "heat_start", "state": "uncertain",
                           "at": rig.clock().isoformat(), "budget_delta_yuan": 150, "counters": {}})
    before = rig.engine.ledger_rows()
    rig.client.replies = [_Reply("倾向判定没有建成。")]
    reply = rig.advisor.ask(" 和 ".join(ids) + " 是不是没建成？别补投，先分析。")
    assert all(pid in reply for pid in ids) and "仍待复核" in reply
    assert "倾向判定" not in reply and not rig.client.calls
    assert rig.engine.ledger_rows() == before and not rig.store.pending() and not rig.fake.executed()


def test_absent_record_does_not_prove_creation_failed(rig):
    reply = rig.advisor.ask("刚才那条 Ｑ８９ 到底投上了没有？先别投，帮我看看。")
    assert "Q89 没有本地记录" in reply and "不能判断是否创建成功" in reply
    assert not rig.client.calls and not rig.store.pending() and not rig.fake.executed()


def test_budget_read_failure_never_reports_an_order_attempt(rig, monkeypatch):
    def broken():
        raise OSError("账本读不到")

    monkeypatch.setattr(rig.engine, "ledger", broken)
    reply = rig.advisor.ask("我们额度更新了，你先尝试下")
    assert "未能核对" in reply and "未出卡、未执行" in reply
    assert not rig.client.calls and not rig.store.pending() and not rig.fake.executed()


def test_ordinary_budget_consultation_is_not_an_update(rig):
    rig.client.replies = [_Reply("建议先看转化。")]
    assert rig.advisor.ask("提高额度上限合适吗？") == "建议先看转化。"
    assert not rig.store.pending() and not rig.fake.executed()

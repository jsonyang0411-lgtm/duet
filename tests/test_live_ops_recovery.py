"""复现直播群的错号、预算与创建结果不明确，所有外部调用都由离线替身接管。"""
import json
import threading
from datetime import timedelta

import pytest

from src.live_ops import commands, review, trace
from src.live_ops.context import spoken
from test_live_ops_engine import VIDEO, PLAN, CUSTOM, NOBID, _real_task, qc
from test_live_ops_v2_adoption import rig, approve
from test_live_ops_v2_watch import _Reply, FakeRelay, LiveWatch, say


def fast(rig, text):
    return commands.handle_fast_command(rig.engine, rig.store, text)


def task(rig, pid, tid="8000001", **changes):
    raw = json.loads((rig.engine.plans_dir / f"{pid}.json").read_text("utf-8"))
    args = raw["calls"][0][1]
    row = _real_task(tid, args[args.index("--name") + 1], "nobid", 0, 0, 150)
    now = int(rig.clock().timestamp())
    row.update(createTime=now, startTime=now, endTime=now+7200)
    row.update(changes)
    rig.fake.tasks[tid] = row
    return row


def replay(rig, data=None):
    (rig.engine.plans_dir / "Q87.json").write_text("{}")
    fast(rig, f"叠投 100-1.5h、150-2h {VIDEO}")
    assert "已执行并核实" in approve(rig, "确认 Q88")
    rig.fake.execute_answer = (1, data)
    reply = approve(rig, "执行 Q89")
    assert len(rig.fake.executed()) == 2
    return reply


def test_q88_q89_no_match_late_success_and_restart(rig):
    reply = replay(rig)
    assert "结果不确定" in reply and "暂未查到" in reply and "含删除" in reply
    assert rig.engine.session_added() == 250
    for _ in range(2):
        assert "待复核" in fast(rig, "复核 Q89").text
        assert "结果不确定" in approve(rig, "确认 Q89")
        with pytest.raises(Exception, match="待复核"):
            fast(rig, "放量 150 2 " + VIDEO)
        with pytest.raises(Exception, match="不能重新审批"):
            fast(rig, "重新审批 Q89")
    assert len(rig.engine.ledger_rows()) == 4
    task(rig, "Q89")
    for _ in range(2):
        assert "8000001" in fast(rig, "复核 Q89").text
        assert "未重复" in approve(rig, "执行 Q88 Q89")
    rows = rig.engine.ledger_rows()
    assert [r["state"] for r in rows if r["plan_id"] == "Q89"] == ["claimed", "uncertain", "verified_success"]
    assert rows[-1]["reviewed_at"] and rig.engine.ledger()["verified_yuan"] == 250
    assert len(rig.fake.executed()) == 2


@pytest.mark.parametrize("change", [
    dict(name="另一条"), dict(budgetYuan=151), dict(endTime=None), dict(materials=[{"kind":"room"}]),
    dict(createTime=100), dict(createTime=None), dict(materials=[{"kind":"video", "materialId":"54321111"}]),
    dict(mode="custom"),
])
def test_no_weak_match(rig, change):
    replay(rig)
    task(rig, "Q89", **change)
    assert "待复核" in fast(rig, "复核 Q89").text
    assert rig.engine.session_added() == 250


def test_existing_and_new_names_and_ambiguous_results(rig):
    fast(rig, "放量 150 2 " + VIDEO)
    rig.fake.execute_answer = (1, None)
    assert "待复核" in approve(rig, "确认 Q1")
    task(rig, "Q1", "8000002")
    task(rig, "Q1", "8000003")
    assert "同名" in fast(rig, "复核 Q1").text
    assert len(rig.fake.executed()) == 1


def test_task_id_disambiguates_only_if_critical_fields_match(rig):
    replay(rig, {"readBack":{"createdId":"8000002"}, "platformWrites":1})
    task(rig, "Q89")
    task(rig, "Q89", "8000002", budgetYuan=130)
    assert "待复核" in fast(rig, "复核 Q89").text
    task(rig, "Q89", "8000002")
    assert "8000002" in fast(rig, "复核 Q89").text


@pytest.mark.parametrize("late", [True, False])
def test_release_once_new_approval_guards_against_late_write(rig, late):
    reply = replay(rig, {"platformWrites": 0, "plan": {"id": PLAN, "scene": "uni"}})
    assert "已确认未创建" in reply
    assert rig.engine.session_added() == 100
    assert [e["state"] for e in rig.engine.ledger_rows()[-2:]] == ["uncertain", "failed"]
    for _ in range(2):
        assert "已确认未创建" in fast(rig, "复核 Q89").text
        assert "Q90" in fast(rig, "重新审批 Q89").text
        assert "关联 Q90" in approve(rig, "执行 Q89")
    with pytest.raises(Exception, match="重新审批 Q89"):
        fast(rig, f"放量 150 2 {VIDEO}")
    assert [r["plan_id"] for r in rig.store.pending()] == ["Q90"]
    assert len(rig.engine.ledger_rows()) == 5 and rig.engine.session_added() == 100
    assert len(rig.fake.executed()) == 2
    if late:
        task(rig, "Q89")
    rig.fake.execute_answer = (0, {"overall":"VERIFIED", "platformWrites":1, "executed":True, "taskId":"8000033",
                                   "plan": {"id": PLAN, "scene": "uni"},
                                   "readBack": {"createdId":"8000033", "task":{"id":"8000033"}, "problems":[]}})
    reply = approve(rig, "确认 Q90")
    approve(rig, "执行 Q89 Q90")
    assert len(rig.fake.executed()) == (2 if late else 3)
    assert rig.engine.session_added() == 250
    assert rig.store.get("Q89")["status"] == ("executed" if late else "failed")
    assert "已核实创建" in reply if late else "已执行并核实" in reply


@pytest.mark.parametrize("invalid", ["incomplete","account","plan","scene","duplicate","old"])
def test_review_cannot_release_or_confirm_from_bad_scope(rig, invalid):
    replay(rig)
    task(rig, "Q89")
    if invalid == "account":
        rig.engine.limits["account"]["expect_shop_id"] = "88888888"
    elif invalid == "old":
        row = rig.engine.ledger_latest()["Q89"]
        row.pop("before_ids")
        rig.engine._append(rig.engine.ledger_path, row)
    def read(argv):
        result = rig.fake(argv)
        if argv[3] == "heat-tasks":
            if invalid == "incomplete":
                result.data["complete"] = False
            if invalid == "plan":
                result.data["planId"] = "3333333333"
            if invalid == "scene":
                result.data["plan"] = {"id":PLAN, "scene":"overall"}
            if invalid == "duplicate":
                result.data["rows"].append(result.data["rows"][0])
        return result
    rig.engine.runner = read
    assert "核实创建" not in fast(rig, "复核 Q89").text
    assert rig.engine.session_added() == 250 and rig.store.get("Q89")["status"] == "uncertain"


def test_zero_exit_or_refused_without_write_evidence_is_insufficient(rig):
    assert "待复核" in replay(rig, {"overall":"REFUSED"})
    assert rig.engine.ledger()["uncertain_yuan"] == 150


def test_number_and_expiry_are_not_guessed(rig):
    (rig.engine.plans_dir / "Q75.json").write_text("{}")
    fast(rig, f"放量 100 1 {VIDEO}")
    assert "当前有效待批卡：Q76" in approve(rig, "确认 Q67")
    rig.clock.at += timedelta(minutes=6)
    reply = approve(rig, "确认 Q76")
    assert "已过期" in reply and "当前有效待批卡：无" in reply and not rig.fake.executed()


def test_budget_forecast_multiple_cards_and_old_limit(rig):
    replay(rig)
    fast(rig, "放量 250 4 画面")
    other = fast(rig, "放量 200 6 画面")
    assert "已核实 ¥100" in other.text and "待复核占用 ¥150" in other.text and "待审批 ¥450" in other.text
    assert "当前可用 ¥2750" in other.text and "预计可用 ¥2300" in other.text
    rig.engine.limits["budgets"]["single_nobid_max_yuan"] = 150
    assert "≤ ¥300" in rig.store.get("Q91")["card_text"]
    assert "超出 50 元" in approve(rig, "确认 Q91")
    assert len(rig.fake.executed()) == 2


def test_stack_total_and_single_budget_failures_are_both_visible(rig):
    rig.engine.limits["budgets"]["session_added_budget_cap_yuan"] = 500
    with pytest.raises(ValueError) as error:
        fast(rig, "叠投 300-4h、400-6h 画面")
    msg = str(error.value)
    assert "第 2 条 400 元，超过单条上限 300 元，超出 100 元" in msg
    assert "超出 200 元" in msg and "≤" not in msg
    assert not rig.store.pending() and not rig.fake.calls


def test_old_screenshot_matching_user_selects_one_after_correction(rig):
    pairs = "300-4h、200-5h\n第2条改成400-6h"
    assert spoken(pairs)[0] == [(300,4),(400,6)]
    rig.engine.limits["budgets"]["single_nobid_max_yuan"] = 1000
    rig.client.replies += [_Reply("", [("live_prepare_stack", {"budget":[300,400],"durations":[4,6],"video":"秋冬"})]),
                           _Reply("已经投了")]
    reply = rig.advisor.ask(pairs)
    assert "选第 1 个" in reply and "已经投了" not in reply and not rig.store.pending()
    selected = rig.advisor.ask("选第 1 个")
    assert VIDEO in selected and "合计 ¥700" in selected
    assert "预算 ¥300" in selected and "预算 ¥400" in selected and not rig.fake.executed()
    assert "没有有效" in rig.advisor.ask("选第 1 个")


def test_limits_update_does_not_propose_a_retry(rig):
    rig.client.replies += [_Reply("", [("live_prepare_stack", {"budget":[100,150],"durations":[1,2],"video":"短檐"})]),
                           _Reply("收到")]
    rig.advisor.ask("上限已经调到1000了")
    assert not rig.store.pending() and not rig.fake.executed()


@pytest.mark.parametrize("failure,category", [(qc.DyResult(1, None,"timeout"),"command"),
                                              (qc.DyResult(1, None,"token=secret"),"parse"),
                                              (qc.DyResult(1,{"overall":"REFUSED","error":"token=secret"}),"risk")])
def test_preview_receipts_and_traces_are_safe(rig, failure, category):
    def run(argv):
        return failure if argv[3] == "heat-start" else rig.fake(argv)
    rig.engine.runner = run
    with trace.bind(rig.ws) as tid:
        with pytest.raises(Exception) as error:
            fast(rig, "放量 100 1 画面")
    rows = review.linked(list(review.read_events(rig.ws)),tid)
    step = next(e for e in rows if e["stage"] == "prepare")
    assert step["category"] == category and step["phase"] == "preview" and step["target_id"] == PLAN
    assert not step["write_started"] and step["ms"] >= 0
    reply = commands.preview_error(error.value)
    assert "未写入" in reply and "secret" not in reply+str(rows)
    assert ("平台明确拒绝" in reply) == (category == "refused")


def test_multi_stop_fresh_list_once_per_phase_and_full_coverage(rig):
    def count():
        return sum(c[3]=="heat-tasks" for c in rig.fake.calls)
    plan = rig.engine.prepare("heat_stop", {"task":[NOBID,CUSTOM]})
    rig.store.register(plan)
    assert count() == 1
    rig.fake.new_order(CUSTOM, 4)
    assert "刚新出单" in approve(rig,"确认 Q1")
    assert count() == 2 and not rig.fake.executed()


@pytest.mark.parametrize("reason", ["missing","incomplete","unknown","duplicate"])
def test_batch_missing_target_or_incomplete_blocks_before_write(rig, reason):
    plan = rig.engine.prepare("heat_stop", {"task":[NOBID,CUSTOM]})
    rig.store.register(plan)
    def run(argv):
        result = rig.fake(argv)
        if argv[3]=="heat-tasks":
            if reason=="missing":
                result.data["rows"].pop()
            if reason=="incomplete":
                result.data["complete"] = False
            if reason=="unknown":
                result.data.pop("complete")
            if reason=="duplicate":
                result.data["rows"].append(result.data["rows"][-1])
        return result
    rig.engine.runner = run
    assert "重读失败" in approve(rig, "确认 Q1")
    assert not rig.fake.executed()


def test_same_turn_campaign_dedup_and_new_reads_on_commit(rig):
    fast(rig, "叠投 100-1h、150-2h 画面")
    def count():
        return sum(c[3]=="uni-live-campaigns" for c in rig.fake.calls)
    assert count()==1
    fast(rig, "放量 100 1 画面")
    assert count()==2
    approve(rig, "确认 Q1 Q2")
    assert count()==4 and len(rig.fake.executed())==2


def test_partial_preview_and_no_replay_of_existing_cards(rig):
    def run(argv):
        if argv[3]=="heat-start" and argv[argv.index("--budget")+1]=="150":
            return qc.DyResult(1,None)
        return rig.fake(argv)
    rig.engine.runner = run
    result = fast(rig, "叠投 100-1h、150-2h 画面")
    assert "Q1" in result.text and "缺少第 2 条 150 元×2h" in result.text
    assert len(rig.store.pending())==1 and not rig.fake.executed()
    rig.engine.runner = rig.fake
    with pytest.raises(commands.RequestError, match="已有 Q1，缺少第 2 条"):
        fast(rig, "叠投 100-1h、150-2h 画面")
    fast(rig, "放量 150 2 画面")
    assert [r["plan_id"] for r in rig.store.pending()] == ["Q1", "Q2"]
    assert not rig.fake.executed()


@pytest.mark.parametrize("fail", [False, True])
def test_independent_confirmation_receipt_never_reexecutes(rig, fail):
    relay = FakeRelay()
    watch = LiveWatch(rig.settings, rig.engine, rig.store, relay=relay, client=rig.client, clock=rig.wall,
                      start_background=False, start_advisor=False)
    watch.start()
    fast(rig, "放量 150 2 画面")
    sending, writing, unblock = threading.Event(), threading.Event(), threading.Event()
    original = relay.deliver
    attempts = []
    def deliver(sid, ref, text, *rest, **kwargs):
        attempts.append(text)
        if len(attempts)==1:
            sending.set()
            assert unblock.wait(5)
            if fail:
                return "failed",""
        return original(sid,ref,text,*rest,**kwargs)
    relay.deliver = deliver
    def run(argv):
        if "--execute" in argv:
            writing.set()
        return rig.fake(argv)
    rig.engine.runner = run
    rig.relay = relay
    say(rig,"确认 Q1","a")
    loop = threading.Thread(target=watch.step,args=(0,))
    loop.start()
    try:
        assert sending.wait(3) and writing.wait(3)
    finally:
        unblock.set()
        loop.join(5)
    rig.wall.t += 60
    watch._flush()
    say(rig,"执行 Q1","b")
    watch.step(0)
    assert not loop.is_alive() and len(rig.fake.executed())==1
    assert relay.sent[0][1].startswith("收到微信确认 Q1") and "已执行并核实" in relay.sent[1][1]
    assert sum("正在执行" in t for _,t,_ in relay.sent)==1
    assert "inflight" not in rig.store.load_state()
    watch.stop()

def test_platform_refusal_requires_specific_evidence_and_no_matching_task(rig):
    result = {"overall":"FAILED","platformWrites":1, "plan":{"id":PLAN,"scene":"uni"},
              "items":[{"targetId":PLAN,"outcome":"FAILED","detail":
                        "the platform refused this write and said why: status_code 40001 — token=secret. "
                        "A later read confirms the value did not change."}]}
    reply = replay(rig, result)
    assert "已确认未创建" in reply and "业务码 40001" in reply and "secret" not in reply
    assert "secret" not in str(rig.engine.ledger_rows())
    assert rig.engine.session_added() == 100


def test_conflicting_evidence_keeps_reservation(rig):
    assert "待复核" in replay(rig, {"overall":"FAILED","platformWrites":0,"stop":{"writeSent":True}})
    assert rig.engine.session_added()==250


def test_restart_resolves_late_success_and_sends_only_change(rig):
    replay(rig)
    def restart():
        relay = FakeRelay()
        watch = LiveWatch(rig.settings, rig.engine, rig.store, relay=relay, client=rig.client,
                          clock=rig.wall, start_advisor=False, start_background=False)
        watch.start()
        watch._flush()
        watch.stop()
        return [msg for _, msg, _ in relay.sent]
    assert restart() == []
    task(rig, "Q89")
    messages = restart()
    assert len(messages) == 1 and "8000001" in messages[0]
    assert rig.store.get("Q89")["status"] == "executed"
    assert restart() == [] and len(rig.fake.executed()) == 2
    assert rig.engine.ledger()["verified_yuan"] == 250


def test_similar_titles_and_suffix_selection_are_bound_to_original_plan(rig):
    from src.live_ops.context import fragment
    assert fragment("素材尾号1824")
    rows = [{"title": "复古英伦报童帽秋冬新品" + color, "materialId": id_}
            for color, id_ in [("咖色", "70111111824"), ("黑色", "70222221824")]]
    rig.fake.tables["plan-live-videos"] = rows
    with pytest.raises(Exception, match="匹配到 2 条"):
        fast(rig, "放量 150 2 复古英伦报童帽秋冬新品")
    result = rig.advisor.ask("素材尾号1824\n150-2h、200-3h")
    assert "70111111824" in result and "70222221824" in result and not rig.store.pending()
    answer = rig.advisor.ask("选第 1 个")
    assert "70111111824" in answer and "70222221824" not in answer and len(rig.store.pending()) == 2
    assert not rig.fake.executed()
    assert "70222221824" in fast(rig, "放量 150 2 复古英伦报童帽秋冬新品黑色").text


def test_incomplete_video_list_never_confirms_unique_title(rig):
    def read(argv):
        result = rig.fake(argv)
        if argv[3] == "plan-live-videos":
            result.data["complete"] = False
        return result
    rig.engine.runner = read
    with pytest.raises(Exception, match="素材列表不完整"):
        fast(rig, "放量 150 2 短檐")
    assert not rig.store.pending()


def test_one_failed_tier_cannot_be_hidden_by_another_success(rig):
    def prepare(budget):
        return ("live_prepare_action", {"action": "heat_start",
                "params": {"mode": "nobid", "budget": budget, "duration": 2, "videos": [VIDEO]}})
    rig.client.replies += [_Reply("", [prepare(400), prepare(150), prepare(150)]), _Reply("两条都已成功")]
    reply = rig.advisor.ask("帮我处理这批")
    assert "已有 Q1" in reply and "400 元×2h 受阻" in reply and "两条都已成功" not in reply
    assert len(rig.store.pending()) == 1 and not rig.fake.executed()


@pytest.mark.parametrize("extra", [{"plan": {"id":"456"}}, {"items":[{"targetId":"987","outcome":"FAILED"}]},
                                   {"items":"unexpected"}, {"summary":"unexpected"}])
def test_conflicting_or_malformed_no_write_evidence_cannot_release_budget(rig, extra):
    assert "待复核" in replay(rig, {"overall":"FAILED", "platformWrites":0, **extra})
    assert rig.engine.session_added() == 250


def test_unique_material_and_exact_tiers_use_no_model_or_write(rig):
    rig.engine.limits["budgets"].update(single_nobid_max_yuan=1000, session_added_budget_cap_yuan=10000)
    rig.fake.tables["plan-live-videos"] = [{"title": "复古英伦报童帽", "materialId": "70000001824"}]
    reply = rig.advisor.ask("素材尾号1824\n300-4h、200-5h\n第2条改成400-6h")
    assert "Q1｜时长 4h｜预算 ¥300" in reply and "Q2｜时长 6h｜预算 ¥400" in reply
    assert "单条上限 ¥1000" in reply and "待审批 ¥700" in reply and "预计可用 ¥9300" in reply
    assert len(rig.store.list_advice()) == 1 and not rig.client.calls and not rig.fake.executed()


def test_explicit_ledger_numbers_are_counted_once(rig):
    rig.engine.limits["budgets"].update(single_nobid_max_yuan=1000, session_added_budget_cap_yuan=10000)
    for pid, amount, state in [("Q1",1800,"verified_success"), ("Q77",150,"uncertain"), ("Q89",150,"uncertain")]:
        rig.engine._append(rig.engine.ledger_path, {"plan_id":pid,"action":"heat_start","state":state,
                           "at":rig.clock().isoformat(),"budget_delta_yuan":amount,"counters":{}})
    (rig.engine.plans_dir / "Q94.json").write_text("{}")
    fast(rig, "放量 250 4 画面")
    (rig.engine.plans_dir / "Q96.json").write_text("{}")
    fast(rig, "放量 200 6 画面")
    reply = fast(rig, "状态").text
    assert "Q95、Q97" in reply and "已核实 ¥1800" in reply and "待复核占用 ¥300" in reply
    assert "当前可用 ¥7900" in reply and "待审批 ¥450" in reply and "预计可用 ¥7450" in reply
    assert rig.engine.check_session(7900)["passed"] and not rig.engine.check_session(7901)["passed"]
    assert rig.engine.check_single("single_nobid_max_yuan", 1000)["passed"]
    assert not rig.engine.check_single("single_nobid_max_yuan", 1001)["passed"]
    assert not rig.fake.executed()


def test_multiple_conflicting_task_ids_cannot_resolve(rig):
    replay(rig, {"readBack":{"createdId":"8000002"}, "taskId":"8000001", "platformWrites":1})
    task(rig, "Q89", "8000002")
    assert "编号不一致" in fast(rig,"复核 Q89").text and rig.engine.ledger()["uncertain_yuan"] == 150

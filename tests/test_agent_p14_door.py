"""P14: the WeChat door's side of the approval console (src/agent/ops/door.py): a button is a job that runs on the operator's
thread and goes through ``Proposals.operator_line`` as a whole-line command; WeChat and the console settle the same card and
nothing is done twice; every settled item is a ``feedback_events`` row (from either channel); a reply's words can be changed
(a new card, the old one cancelled), anything else is re-proposed by the model; a sheet's pairs and a decision go to the
model as code spelled them; ``agent.ops_console.mode`` makes a card one line (hybrid) or a later reminder (console_first);
「工作台」 answers with a one-time login link.  Against the fake relay and the scripted model; every word is invented."""

import re
import socket
import urllib.request

import pytest

from agent_ops_support import Console
from agent_wechat_support import ADMIN, HER, OTHER
from test_agent_loop import rep
from test_agent_watch import C, OK_TEXT

from src.agent import picks
from src.agent.ops import door as ops_door
from src.agent.words import CARD_MARK

SAMPLE = {"kind": "sample", "creator": "小美测试", "pictures": {"1": "图片/她-1.jpg", "2": "图片/她-2.jpg"},
          "groups": {"1": {"A": {"code": "A7TEST0001-F", "colour": "米白", "name": "测试贝雷帽"},
                           "B": {"code": "A7TEST0002-F", "colour": "黑色", "name": "测试渔夫帽"}},
                     "2": {"A": {"code": "A7TEST0003-F", "colour": "红色", "name": "测试针织帽"}}},
          "best": {"1": "A", "2": "A"}}
DECISION = ("【需拍板 · 小美测试】她想再加两顶，寄样单还没发货\n"
            "1. A.[推荐] 加进明天那张单 ｜ B. 下周另开一张\n"
            "2. A.[推荐] 发顺丰 ｜ B. 发中通\n"
            "照推荐回「按推荐」，改选回「1B 2A」")


@pytest.fixture
def c(tmp_path, monkeypatch):
    console = Console(tmp_path, monkeypatch)
    console.login()
    yield console
    console.stop()


def sent_to_her(c):
    return c.d.relay.sends_to(HER)


# ── approve / reject: through the one door, once ─────────────────────────────────────────────────────────────────────

def test_approving_on_the_console_carries_the_item_out_once_and_tells_wechat(c):
    c.d.propose(HER, text="工作台批的测试")
    job = c.run(c.act(5001, [1]))
    assert job["state"] == "done" and job["text"].startswith("执行 #5001：")
    assert sent_to_her(c) == ["工作台批的测试"] and c.d.item()["state"] == "done"
    assert c.d.told() == ["（工作台）执行 #5001：\n1. 发微信 · 「小美测试」私聊：已发出去：1 条。"]
    row = c.w.ops_store.feedback()[0]
    assert (row["source"], row["verdict"], row["state"], row["unit"], row["bundle"], row["n"]) == \
        ("console", "approved", "done", "send", 5001, 1)
    c.d.operator_says("执行 5001")                                             # (WeChat after the console: nothing left to do)
    assert sent_to_her(c) == ["工作台批的测试"] and "没有还能执行的项" in c.d.told()[-1]
    assert len(c.w.ops_store.feedback()) == 1


def test_what_was_settled_in_wechat_first_is_refused_on_the_console(c):
    c.d.propose(HER, text="微信里先批的测试")
    page_digest = c.digest()
    c.d.operator_says("执行 5001")
    assert sent_to_her(c) == ["微信里先批的测试"]
    row = c.w.ops_store.feedback()[0]
    assert row["source"] == "wechat" and row["verdict"] == "approved" and row["state"] == "done"
    page = c.post("/ops/act", {"csrf": c.csrf(), "bundle": "5001", "op": "approve", "n": "1", "d1": page_digest})
    job = c.run(page)
    assert "现在是「已做好」" in job["text"] and "什么都没动" in job["text"]
    assert sent_to_her(c) == ["微信里先批的测试"] and len(c.w.ops_store.feedback()) == 1


def test_two_approvals_of_the_same_card_from_the_console_do_it_once(c):
    c.d.propose(HER, text="点了两下的测试")
    first, second = c.act(5001, [1]), c.act(5001, [1])
    c.d.step()
    assert c.w.ops_job(c.job_of(first))["state"] == "done"
    assert "什么都没动" in c.w.ops_job(c.job_of(second))["text"]
    assert sent_to_her(c) == ["点了两下的测试"] and len(c.w.ops_store.feedback()) == 1


def test_only_the_ticked_items_are_carried_out(c):
    c.d.propose(HER, text="第一项测试")
    c.d.propose(OTHER, text="第二项测试")
    job = c.run(c.act(5001, [2]))
    assert job["state"] == "done" and c.d.relay.sends_to(OTHER) == ["第二项测试"] and sent_to_her(c) == []
    assert c.d.item(5001, 1)["state"] == "proposed" and c.d.item(5001, 2)["state"] == "done"


def test_a_preview_that_changed_since_the_page_was_drawn_is_not_approved(c):
    c.d.propose(HER, text="会变的测试")
    body = c.board()
    c.d.proposals._set(c.d.item()["id"], digest="f" * 64)                    # (re-previewed meanwhile: new lines)
    page = c.post("/ops/act", {"csrf": c.csrf(), "bundle": "5001", "op": "approve", "n": "1", "d1": c.digest(1, body)})
    job = c.run(page)
    assert "预览变了" in job["text"] and sent_to_her(c) == [] and c.d.item()["state"] == "proposed"


def test_rejecting_with_a_reason_cancels_records_it_and_tells_the_operators_session(c):
    c.d.propose(HER, text="不该发的测试")
    job = c.run(c.act(5001, [1], op="reject", tag="口径不对", reason="双十二的价已经过了"))
    assert "取消了 #5001 的第 1 项" in job["text"] and c.d.item()["state"] == "cancelled" and sent_to_her(c) == []
    row = c.w.ops_store.feedback()[0]
    assert (row["verdict"], row["tag"], row["reason"], row["source"]) == ("rejected", "口径不对", "双十二的价已经过了", "console")
    notes = " ".join(b["text"] for m in c.w._operator().history for b in m["content"] if b.get("type") == "text")
    assert "店主在工作台驳回了确认卡 #5001" in notes and "双十二的价已经过了" in notes
    assert c.d.told()[-1].startswith("（工作台）取消了 #5001")


def test_a_cancel_typed_in_wechat_is_a_feedback_row_too(c):
    c.d.propose(HER, text="微信里取消的测试")
    c.d.operator_says("取消 5001")
    row = c.w.ops_store.feedback()[0]
    assert (row["source"], row["verdict"], row["state"]) == ("wechat", "rejected", "cancelled")


def test_a_job_that_fails_costs_only_itself(c, monkeypatch):
    c.d.propose(HER, text="会出错的测试")
    monkeypatch.setattr(c.w, "_ops_line", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("boom")))
    job = c.run(c.act(5001, [1]))
    assert job["state"] == "failed" and "RuntimeError" in job["text"] and "boom" not in job["text"]
    assert c.d.item()["state"] == "proposed"


def test_the_console_banner_shows_the_job_and_its_result(c):
    c.d.propose(HER, text="看结果的测试")
    page = c.act(5001, [1])
    jid = c.job_of(page)
    pending = c.board(query=f"job={jid}")
    assert "正在办：批准 #5001 的第 1 项" in pending and f'data-job="{jid}"' in pending and 'http-equiv="refresh"' in pending
    c.d.step()
    done = c.board(query=f"job={jid}")
    assert 'class="job done"' in done and "已发出去" in done and 'data-job=""' in done
    assert '"state": "done"' in c.get("/ops/api/job", query=f"id={jid}").body
    assert '"state": "gone"' in c.get("/ops/api/job", query="id=" + "0" * 12).body


# ── modify ───────────────────────────────────────────────────────────────────────────────────────────────────────────

def modify(c, **form):
    body = c.board()
    item = re.search(r'name="item" value="(\d+)"', body).group(1)
    page = c.post("/ops/modify", {"csrf": c.csrf(), "item": item, "digest": c.digest(1, body), **form})
    assert page.code == 303, page.body
    return c.run(page)


def test_changing_a_replys_words_files_a_new_card_and_cancels_the_old_one(c):
    c.d.propose(HER, text="原来的话测试")
    job = modify(c, text="改过的话测试\n\n第二条测试")
    assert job["state"] == "done" and "新的话在确认卡 #5002 第 1 项" in job["text"]
    assert c.d.item(5001)["state"] == "cancelled" and c.d.item(5002)["state"] == "proposed"
    assert c.d.item(5002)["payload"]["messages"] == ["改过的话测试", "第二条测试"] and sent_to_her(c) == []
    row = c.w.ops_store.feedback()[0]
    assert (row["verdict"], row["before"], row["after"], row["replaced_by"]) == \
        ("modified", "原来的话测试", "改过的话测试\n\n第二条测试", "#5002 第 1 项")
    told = c.d.told()
    assert told[0].startswith("（工作台）取消了 #5001") and told[1].startswith(C + "确认卡 #5002")   # (the new card, whole, in WeChat)
    job = c.run(c.act(5002, [1]))                                              # (and it is approved like any card)
    assert sent_to_her(c) == ["改过的话测试", "第二条测试"]


def test_words_that_did_not_change_or_cannot_be_sent_leave_the_old_item_waiting(c):
    c.d.propose(HER, text="原来的话测试")
    assert "话没有改" in modify(c, text="原来的话测试")["text"]
    job = modify(c, text="加我电话 13912345678 测试")
    assert "没能列上卡" in job["text"] and c.d.item(5001)["state"] == "proposed"
    assert c.w.ops_store.feedback() == []


def test_changing_anything_else_cancels_it_and_hands_his_words_to_the_model(c):
    c.d.propose(HER, text="要重新提的测试")
    c.d.client.replies += [rep("", ("propose_wechat_send", {"chat": HER, "text": "按店主说的改了"})), rep("好")]
    job = c.w.ops_submit({"op": "redo", "item": c.d.item()["id"], "digest": c.d.item()["digest"][:16], "ask": "语气客气一点"})
    c.d.step()
    record = c.w.ops_job(job)
    assert record["state"] == "done" and "交给助手按「语气客气一点」重新提议" in record["text"]
    asked = c.d.client.calls[0]["messages"][-1]["content"][0]["text"]
    assert "他要改的：语气客气一点" in asked and "要重新提的测试" in asked and asked.startswith(ops_door.MARK)
    assert c.d.item(5001)["state"] == "cancelled" and c.d.item(5002)["payload"]["messages"] == ["按店主说的改了"]
    row = c.w.ops_store.feedback()[0]
    assert row["verdict"] == "modified" and row["reason"] == "语气客气一点"


# ── a sheet's pairs, a decision ──────────────────────────────────────────────────────────────────────────────────────

def test_the_pairs_ticked_on_a_sheet_reach_the_model_as_codes_against_that_sheet(c):
    with c.w._state_lock:
        pid = picks.remember(c.w.state, picks.clean_map(SAMPLE), chat_ref=HER, now=c.d.clock(), sheet=str(c.d.sheet))
    body = c.board()
    assert f'id="p{pid}"' in body and "A7TEST0002-F" in body and f"/ops/img/p/{pid}" in body
    assert 'name="r1" value="A" checked' in body                               # (the sheet's first choice, ticked)
    assert c.get(f"/ops/img/p/{pid}").code == 200
    c.d.client.replies += [rep("好的")]
    page = c.post("/ops/picks", {"csrf": c.csrf(), "pick": pid, "r1": "B", "r2": ""})
    job = c.run(page)
    assert job["state"] == "done" and "认款 1B" in job["text"]
    asked = c.d.client.calls[0]["messages"][-1]["content"][0]["text"]
    assert "第 1 张图" in asked and "A7TEST0002-F" in asked and "没说的图：第 2 张" in asked
    assert f'id="p{pid}"' not in c.board()                                     # (answered: not offered again)


def test_a_letter_the_sheet_does_not_have_is_said_back(c):
    with c.w._state_lock:
        pid = picks.remember(c.w.state, picks.clean_map(SAMPLE), now=c.d.clock())
    job = c.run(c.post("/ops/picks", {"csrf": c.csrf(), "pick": pid, "r2": "C"}))
    assert "没有 2C" in job["text"] and c.d.client.calls == []


def test_a_decision_card_is_buttons_and_follow_goes_to_the_model_with_that_card(c):
    with c.w._state_lock:
        picks.remember_decision(c.w.state, DECISION, now=c.d.clock() - 10)
        picks.remember_decision(c.w.state, DECISION.replace("加两顶", "加三顶"), now=c.d.clock() - 5)
    body = c.board()
    assert body.count('class="card decision"') == 2 and 'name="q1" value="A" checked' in body and "下周另开一张" in body
    at = re.findall(r'name="at" value="([0-9.]+)"', body)[1]                  # (the older one: not the newest)
    c.d.client.replies += [rep("好的")]
    job = c.run(c.post("/ops/decide", {"csrf": c.csrf(), "at": at, "how": "chosen", "q1": "B", "q2": "A"}))
    assert job["state"] == "done" and "1B 2A" in job["text"]
    asked = c.d.client.calls[0]["messages"][-1]["content"][0]["text"]
    assert "第 1 条选 B，第 2 条选 A" in asked and "加两顶" in asked and "加三顶" not in asked
    assert c.board().count('class="card decision"') == 1
    job = c.run(c.post("/ops/decide", {"csrf": c.csrf(), "at": at, "how": "follow"}))
    assert "已经回过了" in job["text"]


# ── WeChat: the modes, 「工作台」 ──────────────────────────────────────────────────────────────────────────────────────

def up(c, mode, **more):
    """The console as if its server were up (the mode only counts then)."""
    c.d.settings.ops_console = {"enabled": True, "mode": mode, **more}
    c.w._ops_server = type("Up", (), {"port": 8765, "stop": lambda self: None})()


def proposing_look(c, text=OK_TEXT):
    c.d.client.replies += [rep("", ("chat_read", {"target": HER}), ("compare_sheet", {})),
                           rep("", ("propose_wechat_send", {"chat": HER, "text": text})), rep("提议了一条回复")]
    c.d.look()


def test_wechat_only_sends_the_whole_card_and_keeps_its_pictures_for_the_console(c):
    up(c, "wechat_only")
    proposing_look(c)
    assert c.d.told()[0].startswith(C + "确认卡 #5001（1 项；") and c.d.relay.went[0][2] == ["对图单.png"]
    assert c.w.ops_store.card_files(5001) == [str(c.d.sheet.resolve())]
    assert "/ops/img/b/5001/0" in c.board()


def test_hybrid_sends_one_line_per_card_that_a_quoted_word_still_approves(c):
    up(c, "hybrid", public_url="http://100.64.1.2:8765/ops/")
    proposing_look(c)
    told = c.d.told()
    assert len(told) == 1 and told[0].startswith(CARD_MARK + "\n确认卡 #5001（1 项）：发微信")
    assert "http://100.64.1.2:8765/ops/" in told[0] and "「执行 5001」" in told[0] and c.d.relay.went[0][2] == []
    c.d.operator_says("执行", quote=told[0])                                   # (quoting the line: that card)
    assert sent_to_her(c) == [OK_TEXT]


def test_look_shows_the_whole_card_in_every_mode(c):
    up(c, "hybrid")
    c.d.propose(HER, text="看全卡的测试")
    c.d.operator_says("看 5001")
    assert c.d.told()[-1].startswith(C + "确认卡 #5001（1 项；") and "看全卡的测试" in c.d.told()[-1]


def test_console_first_sends_no_card_and_one_reminder_now_and_then(c):
    up(c, "console_first", remind_minutes=10)
    proposing_look(c)
    told = c.d.told()
    assert len(told) == 1 and told[0].startswith("【待办 1 张】新到 1 张") and "#5001" in told[0]
    c.d.client.replies += [rep("", ("propose_wechat_send", {"chat": OTHER, "text": "另一条测试"})), rep("好")]
    c.d.look(OTHER)
    assert len(c.d.told()) == 1                                                # (within ten minutes: no second line)
    c.d.step(601)
    assert c.d.told()[-1].startswith("【待办 2 张】新到 1 张") and len(c.d.told()) == 2
    c.d.step(601)
    assert len(c.d.told()) == 2                                                # (nothing new: no line)
    c.d.operator_says("执行 5001")                                             # (WeChat still works)
    assert sent_to_her(c) == [OK_TEXT]


def test_a_mode_without_the_console_running_falls_back_to_whole_cards(c):
    c.d.settings.ops_console = {"enabled": True, "mode": "console_first"}
    c.w._ops_server = None
    proposing_look(c)
    assert c.d.told()[0].startswith(C + "确认卡 #5001")


def test_asking_for_the_console_in_wechat_gives_a_one_time_link(c):
    c.d.settings.ops_console = {"enabled": False}
    c.d.operator_says("工作台")
    assert "工作台没开" in c.d.told()[-1] and c.d.client.calls == []
    up(c, "hybrid", host="100.64.1.2")
    c.d.operator_says("工作台")
    said = c.d.told()[-1]
    code = re.search(r"login\?once=([A-Za-z0-9_-]+)", said).group(1)
    assert said.startswith("工作台：http://100.64.1.2:8765/ops/") and c.d.client.calls == []
    c.cookie = ""
    assert c.post("/ops/login", {"once": code}).code == 303
    assert c.post("/ops/login", {"once": code}).code == 401


# ── the server itself ────────────────────────────────────────────────────────────────────────────────────────────────

def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def test_the_server_starts_with_the_door_serves_over_http_and_a_taken_port_costs_only_the_console(c):
    port = free_port()
    c.d.settings.ops_console = {"enabled": True, "port": port}
    try:
        assert c.w.ops_start() is True and c.w.ops_mode() == "wechat_only"
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/ops/login", timeout=5) as answer:
            assert answer.status == 200 and "审批工作台" in answer.read().decode("utf-8")
            assert answer.headers["Content-Security-Policy"].startswith("default-src 'none'")
        assert any("工作台开好了" in line for line in c.d.logs) and not any(c.auth.token() in line for line in c.d.logs)
        second = c.w.__class__.__new__(c.w.__class__)                          # (a second door on the same port)
        second.__dict__.update({k: v for k, v in c.w.__dict__.items()})
        second._ops_server = None
        assert second.ops_start() is False and second.ops_mode() == "wechat_only"   # (the port is taken: cards go to WeChat)
        assert any("工作台没开起来" in line for line in c.d.logs)
    finally:
        c.w.ops_stop()

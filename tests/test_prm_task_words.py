"""「做事」：管理员在微信里说大白话改任务 (PRM_TASK_WORDS, 2026-12-01; src/prm/task_words.py and its hooks in src/prm/tasks.py,
src/prm/wechat_review.py, src/admin.py).

The owner (2026-11-28): 「在微信里说话就能改：你引用任务或草稿通知，直接说「1、2、3 是同一款贝雷帽，白、咖啡、黑；漏了第 8 张米色」。
DeepSeek 把这句话翻成具体改动，先回你「我理解为……」，你确认了才改、重新准备。规矩和安全检查照旧在代码里。」

Here the relay and the PRM service are real (test_prm's Bot through test_prm_tasks' helpers; the routing part through
test_prm_wechat_review's ``Desk``, the router as Bot.run wires it); the worker's answers to the new op are written by
hand in the shapes tests/test_prm_task_words_worker.py proves the real worker gives.  Every name, code and line is made up.
"""

import json

import pytest

from test_prm import ADMIN, CREATOR, Clock
from test_prm_tasks import (CODE_A, SOON, STYLE_X, STYLE_Y, admin, answer_prepare, clock, make, opened,  # noqa: F401
                            preview_block, prepared, quoting, ready, say, stop, take, tick, top)
from test_prm_wechat_review import Desk

from src.prm import task_words as tw
from src.prm import tasks as ts
from src.prm.service import SETTLE_SEC
from src.relay.service import job_meta

HAT_7 = "A7269902007C-F"                      # picture 7's hat (made up); picture 8 is the very same hat (``also``)
HAT_8 = "A7269902007D-F"                      # ... the beige one the order left out
X_A, X_B, X_C = (f"{STYLE_X}{c}-F" for c in "ABC")
SENTENCE = "1、2、3 是同一款贝雷帽，白、咖啡、黑；漏了第 8 张米色"
ITEM_7 = {"no": 7, "code": HAT_7, "style": "A7269902007", "how": "对图有把握", "colour": "index", "held": False,
          "picture": "图片-7.jpg", "colour_name": "黑色", "also": [8]}
UNSURE_1_3 = [{"no": n, "picture": f"图片-{n}.jpg", "top": top(("a", STYLE_X, "测试贝雷帽"), ("b", STYLE_Y, "测试渔夫帽"))}
              for n in (1, 2, 3)]


def on(clock, tmp_path, **prm):
    return make(clock, tmp_path, prm_task_words="on", **prm)


def asked(b):
    """A task whose preparation asks about pictures 1–3 (candidates a, b) and has picture 7's hat (picture 8 the very
    same hat): the task, its 「任务 T」 question."""
    task = opened(b)
    answer_prepare(b, gaps=["pictures"], items=[dict(ITEM_7)], unresolved=[dict(u) for u in UNSURE_1_3])
    [line] = [t for t in admin(b) if "认不准" in t]
    return b.prm.store.task(task["id"]), line


def words_job(b):
    """The worker takes the next 「理解」 job (her other jobs answered as nothing)."""
    return take(b, tw.WORDS_OP)


def understood(job, changes=(), unclear=(), ok=True, why="", cut=0, unclear_cut=0):
    """The worker's answer to a words job, as task_stage.understand gives it."""
    return json.dumps({"version": 1, "op": tw.WORDS_OP, "task": job["meta"]["task"]["id"], "ok": ok,
                       "changes": list(changes), "unclear": list(unclear), "cut": cut, "unclear_cut": unclear_cut,
                       "why": why}, ensure_ascii=False)


def hat(code, colour, title="测试贝雷帽"):
    return {"code": code, "colour": colour, "title": title}


OWNER_CHANGES = [
    {"verb": "code", "no": 1, "codes": [hat(X_A, "白色")]},
    {"verb": "code", "no": 2, "codes": [hat(X_B, "咖啡")]},
    {"verb": "code", "no": 3, "codes": [hat(X_C, "黑色")]},
    {"verb": "code", "no": 8, "codes": [hat(HAT_8, "米色", "测试水桶帽")]},
]


def told_understanding(b, task, changes=OWNER_CHANGES, unclear=()):
    job = words_job(b)
    b.finish(job["id"], text=understood(job, changes, unclear))
    lines = [t for t in admin(b) if t.startswith(f"任务 {task['id']} 我理解为")]
    assert lines, admin(b)
    return job, lines[-1]


# ── off: nothing of it ───────────────────────────────────────────────────────────────────────────────────────

def test_off_the_words_are_answered_as_before_and_no_job_is_made(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        assert b.prm.tasks.words.on is False and b.prm.tasks.help_line == ts.HELP_LINE
        task, line = asked(b)
        n = task["id"]
        assert b.prm.tasks.quoted(quoting(b, SENTENCE, line)) == ts.QUOTED_HELP.format(task=n)
        assert b.prm.tasks.quoted(quoting(b, "确认", line)) == ts.QUOTED_HELP.format(task=n)
        assert say(b, f"任务 {n} {SENTENCE}") is None
        assert b.prm.tasks.admin_command(f"任务 {n} {SENTENCE}", None) is None
        assert not [j for j in b.relay.store.list_jobs(limit=80) if job_meta(j).get("op") == tw.WORDS_OP]
        assert b.prm.store.meta_value(tw.STATE) in ("", None)
    finally:
        stop(b)


def test_on_without_the_task_stage_it_is_off(clock, tmp_path):
    from test_prm import Bot
    b = Bot(clock, tmp_path, prm_task_words="on")                     # (PRM_TASKS off: nothing of either)
    try:
        assert b.prm.tasks.on is False and b.prm.tasks.words.on is False
    finally:
        stop(b)


def test_switched_off_after_a_run_what_it_kept_goes(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        assert b.prm.store.meta_value(tw.STATE)
        b.prm.tasks.words = tw.TaskWords(b.prm.tasks, type("C", (), {"prm_task_words": "off"})(), b.prm.tasks._clock)
        assert b.prm.store.meta_value(tw.STATE) == ""
    finally:
        stop(b)


# ── what starts it ───────────────────────────────────────────────────────────────────────────────────────────

def test_the_owners_sentence_quoting_the_question_is_one_job_and_the_admin_hears_what_it_understood(clock, tmp_path):
    """Quoting the 「任务 T」 question with the owner's own sentence: one 「理解」 job (no party id: an older worker fails
    it; what it carries: the words, the pictures by number, no name, phone, address or account), the reply says to wait;
    the worker's answer is told as 「任务 T 我理解为：」 with one numbered line a change, how to confirm; nothing changed."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        assert b.prm.tasks.quoted(quoting(b, SENTENCE + "，电话 13812345678", line)) == tw.ACK.format(task=n)
        job = words_job(b)
        meta = job["meta"]
        assert "party_id" not in meta and meta["task"] == {"id": n}
        assert meta["said"] == SENTENCE + "，电话 〈手机2〉" or meta["said"].startswith(SENTENCE)
        assert "13812345678" not in json.dumps(meta, ensure_ascii=False)
        for private in ("王小美", "某某路", "test_daren_01", "小美"):
            assert private not in json.dumps(meta, ensure_ascii=False), private
        pics = {p["no"]: p for p in meta["pictures"]}
        assert sorted(pics) == [1, 2, 3, 7, 8]
        assert pics[1] == {"no": 1, "hats": [], "choices": {"a": STYLE_X, "b": STYLE_Y}, "unsure": True, "why": ""}
        assert pics[7]["hats"] == [{"code": HAT_7, "colour": "黑色", "style": "A7269902007"}]
        assert pics[8] == {"no": 8, "hats": [], "same": HAT_7, "style": "A7269902007"}
        assert meta["titles"][STYLE_X] == "测试贝雷帽" and meta["platform"] == "DY"
        b.finish(job["id"], text=understood(job, OWNER_CHANGES))
        said = [t for t in admin(b) if t.startswith(f"任务 {n} 我理解为")]
        assert said == [f"任务 {n} 我理解为：\n"
                        f"1. 第 1 张图：寄 {X_A} 白色「测试贝雷帽」\n"
                        f"2. 第 2 张图：寄 {X_B} 咖啡「测试贝雷帽」\n"
                        f"3. 第 3 张图：寄 {X_C} 黑色「测试贝雷帽」\n"
                        f"4. 第 8 张图：寄 {HAT_8} 米色「测试水桶帽」\n"
                        "引用这条回「确认」就照这样改、重新准备｜不回就不改"]
        fields = b.prm.store.task(n)["fields"]
        assert "answered" not in fields and ts.AGAIN_KEY not in fields
        assert not [j for j in b.relay.store.list_jobs(limit=80) if job_meta(j).get("op") == ts.PREPARE_OP
                    and j["status"] == "pending"]
        assert "said" not in json.dumps(job_meta(b.relay.store.get(job["id"])), ensure_ascii=False)   # (cut to a summary)
    finally:
        stop(b)


def test_confirming_quoting_it_applies_exactly_those_changes_through_the_fixed_answers(clock, tmp_path):
    """「确认」 quoting the understanding: the four changes go through the fixed answers (``Tasks._answer``): the answers
    kept for the next preparation, the codes confirmed for the photo gate, one preparation after the settle time; the
    reply says how many; 「确认」 again says it was done."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        _, text = told_understanding(b, task)
        gen = int(b.prm.store.task(n)["fields"].get("gen") or 0)
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.DONE.format(task=n, n=4) + SOON
        fields = b.prm.store.task(n)["fields"]
        assert fields["answered"] == {"codes": {"1": [X_A], "2": [X_B], "3": [X_C], "8": [HAT_8]}}
        assert int(fields["gen"]) == gen + 4
        deal = b.prm.store.deal_of(b.prm.store.party_by_wxid(CREATOR)["id"])
        assert {c["code"] for c in b.prm.store.photo_confirmations(deal["id"])} >= {X_A, X_B, X_C, HAT_8}
        prep = take_prep(b)
        assert prep["meta"]["answered"] == {"codes": {"1": [X_A], "2": [X_B], "3": [X_C], "8": [HAT_8]}}
        assert b.prm.tasks.quoted(quoting(b, "确认", text)).startswith(f"任务 {n} 那条 ")
        assert "已经照着改过了" in b.prm.tasks.quoted(quoting(b, "确认", text))
    finally:
        stop(b)


def take_prep(b):
    tick(b, ts.ANSWER_SETTLE_SEC + 1)
    return take(b, ts.PREPARE_OP)


def test_a_colour_correction_quoting_the_ready_orders_task_line(clock, tmp_path):
    """The task's order is ready; the admin quotes a 「任务 T」 line with 「第 1 张换成咖啡」: the understanding is that
    picture's hat in its other colour; confirmed, it is 「任务 T 1 编码」's, and the order waiting is prepared again
    (its draft keeps its number: the refill)."""
    b = on(clock, tmp_path)
    try:
        task = ready(b)
        n = task["id"]
        assert b.prm.tasks.quoted(quoting(b, "第 1 张换成咖啡", f"任务 {n} 小美要寄样")) == tw.ACK.format(task=n)
        change = {"verb": "code", "no": 1, "codes": [hat("A7269901001B-F", "咖啡", "测试毛线帽")]}
        _, text = told_understanding(b, task, [change])
        assert text == (f"任务 {n} 我理解为：\n1. 第 1 张图：换成 A7269901001B-F 咖啡「测试毛线帽」"
                        f"（原来的 {CODE_A} 米白 不寄了）\n引用这条回「确认」就照这样改、重新准备｜不回就不改")
        assert b.prm.tasks.quoted(quoting(b, "确认。", text)) == tw.DONE.format(task=n, n=1) + SOON
        fields = b.prm.store.task(n)["fields"]
        assert fields["answered"] == {"codes": {"1": ["A7269901001B-F"]}}
        assert fields[ts.AGAIN_KEY]["why"] == "hats"                  # (its draft waits, not runnable until prepared)
    finally:
        stop(b)


def test_half_the_sentence_cannot_be_done_here_and_says_so(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, "第 3 张是 a 那款；地址改成公司，价格按 199", line))
        changes = [{"verb": "mark", "no": 3, "mark": "a", "title": "测试贝雷帽"}]
        unclear = [{"said": "地址改成公司", "why": "这里改不了地址"}, {"said": "价格按 199", "why": "这里改不了价格"}]
        _, text = told_understanding(b, task, changes, unclear)
        assert text == (f"任务 {n} 我理解为：\n1. 第 3 张图：候选 a，{STYLE_X}「测试贝雷帽」（颜色照规矩定）\n"
                        "没看懂：「地址改成公司」（这里改不了地址）\n没看懂：「价格按 199」（这里改不了价格）\n"
                        "引用这条回「确认」就照这样改、重新准备｜不回就不改")
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.DONE.format(task=n, n=1) + SOON
        assert b.prm.store.task(n)["fields"]["answered"] == {"styles": {"3": STYLE_X}}
    finally:
        stop(b)


def test_nothing_understood_is_one_line_with_the_fixed_answers_that_fit(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, "这几张图你再看看呗", line))
        job = words_job(b)
        b.finish(job["id"], text=understood(job))
        hint = (f"可以照固定的回法回：「任务 {n} 1 a」（第 1 张图挑候选 a）「任务 {n} 7 编码」「任务 {n} 加 编码」"
                f"「任务 {n} 去掉 编码」「任务 {n} 顺丰」")
        assert admin(b)[-1] == f"任务 {n} 这句我没看懂，什么都没改：{hint}"
        b.prm.tasks.quoted(quoting(b, "地址改成公司的", line))
        job = words_job(b)
        b.finish(job["id"], text=understood(job, unclear=[{"said": "地址改成公司", "why": "这里改不了地址"}]))
        assert admin(b)[-1] == (f"任务 {n} 这句里没有我能在这里改的，什么都没改：「地址改成公司」（这里改不了地址）。{hint}")
        assert "answered" not in b.prm.store.task(n)["fields"]
    finally:
        stop(b)


# ── confirming: only 「确认」 quoting THAT message ─────────────────────────────────────────────────────────────

def test_only_a_quoted_确认_applies_it_never_a_bare_1_or_an_unquoted_word(clock, tmp_path):
    """Only 「确认」 (alone, or with its lines: 「确认 1 3」「确认 1 和 3」「确认 1、3」…) quoting the understanding applies
    it; a reply quoting it is its alone (review of c7d7fe9 #2): a bare number, a fixed answer, 「不办」, new words, a
    hesitant 「确认吗」 each get one line saying how to confirm or drop it (MINE_ONLY), nothing changes, no job is made."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        job, text = told_understanding(b, task)
        jobs = len(b.relay.store.list_jobs(limit=200))
        for other in ("1", "3", "2", "确认吗", "确认？", "确认…", "3 b", f"任务 {n} 3 b", f"任务 {n} 1 {X_A}", "不办", "好的",
                      "执行", "顺丰", "第 2 张是黑色的", f"任务 {n} 第 2 张是黑色的", "cc 看看", "查状态"):
            assert b.prm.tasks.quoted(quoting(b, other, text)) == tw.MINE_ONLY.format(task=n), other
        assert len(b.relay.store.list_jobs(limit=200)) == jobs and b.prm.store.task(n)["state"] != "dropped"
        assert say(b, "确认") is None and say(b, "1") is None                     # (not quoting: not this)
        assert b.prm.tasks.quoted(quoting(b, "确认", line)) == tw.CONFIRM_WHERE     # (quoting the question, not it)
        assert "answered" not in b.prm.store.task(n)["fields"]
        assert b.prm.tasks.quoted(quoting(b, "确认 2 9", text)) == tw.NO_LINE.format(task=n, no="9")
        assert b.prm.tasks.quoted(quoting(b, "确认13", text)) == tw.CONFIRM_GLUED     # (glued digits: not guessed)
        assert b.prm.tasks.quoted(quoting(b, "确认 1 和 3", text)) == tw.DONE.format(task=n, n=2) + SOON
        assert b.prm.store.task(n)["fields"]["answered"] == {"codes": {"1": [X_A], "3": [X_C]}}
        assert len([j for j in b.relay.store.list_jobs(limit=200) if job_meta(j).get("op") == tw.WORDS_OP]) == 1
    finally:
        stop(b)


@pytest.mark.parametrize("word", ["确认 1 3", "确认1、3", "确认 1，3", "确认 1,3", "确认 1和3", "确认 1 及 3", "确认 １ ３。"])
def test_confirming_some_lines_takes_every_separator(clock, tmp_path, word):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        _, text = told_understanding(b, task)
        assert b.prm.tasks.quoted(quoting(b, word, text)) == tw.DONE.format(task=n, n=2) + SOON
        assert b.prm.store.task(n)["fields"]["answered"] == {"codes": {"1": [X_A], "3": [X_C]}}
    finally:
        stop(b)


def test_不对_drops_it_and_after_确认_it_says_it_cannot_be_taken_back(clock, tmp_path):
    """「不对」 / 「算了」 quoting an understanding not applied: dropped.  Quoting one already applied (review #1: it said
    「那条不改了」 while every change stayed): it says when it was applied, that it cannot be taken back from here and
    how to change it back; nothing else changes."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        _, text = told_understanding(b, task)
        assert b.prm.tasks.quoted(quoting(b, "不对", text)) == tw.DROPPED.format(task=n)
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.STALE_MINE.format(task=n)
        assert "answered" not in b.prm.store.task(n)["fields"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        _, text = told_understanding(b, task)
        at = tw._hm(b.clock.now)
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.DONE.format(task=n, n=4) + SOON
        applied = b.prm.store.task(n)["fields"]["answered"]
        b.clock.now += 30
        for word in ("不对", "算了", "取消"):
            assert b.prm.tasks.quoted(quoting(b, word, text)) == tw.APPLIED_NO_UNDO.format(task=n, at=at), word
        assert tw.APPLIED_NO_UNDO.format(task=n, at=at) == (
            f"任务 {n} 那条 {at} 已经照着改过了，从这里撤不回：要改回去请再说一次怎么改（引用「任务 {n}」那条通知），"
            f"或者用固定的回法（比如「任务 {n} 1 编码」）")
        assert b.prm.store.task(n)["fields"]["answered"] == applied
    finally:
        stop(b)


def test_a_newer_sentence_puts_the_older_understanding_out_of_date(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        _, first = told_understanding(b, task)
        assert b.prm.tasks.quoted(quoting(b, "第 2 张是黑色的", line)) == tw.ACK.format(task=n)   # (more words)
        _, second = told_understanding(b, task, [{"verb": "code", "no": 2, "codes": [hat(X_C, "黑色")]}])
        assert b.prm.tasks.quoted(quoting(b, "确认", first)) == tw.STALE_MINE.format(task=n)
        assert b.prm.tasks.quoted(quoting(b, "确认", second)) == tw.DONE.format(task=n, n=1) + SOON
        assert b.prm.store.task(n)["fields"]["answered"] == {"codes": {"2": [X_C]}}
    finally:
        stop(b)


def test_a_sentence_while_another_is_understood_cancels_the_older_job(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        older = [j for j in b.relay.store.list_jobs(limit=80) if job_meta(j).get("op") == tw.WORDS_OP][-1]
        b.prm.tasks.quoted(quoting(b, "第 2 张是黑色的", line))
        assert b.relay.store.get(older["id"])["status"] == "cancelled"
        assert "said" not in json.dumps(job_meta(b.relay.store.get(older["id"])), ensure_ascii=False)
        job = words_job(b)
        assert job["id"] != older["id"] and job["meta"]["said"] == "第 2 张是黑色的"
    finally:
        stop(b)


# ── out of date ──────────────────────────────────────────────────────────────────────────────────────────────

def test_an_understanding_is_out_of_date_after_ten_minutes_another_answer_a_new_result_or_the_end(clock, tmp_path):
    """「确认」 changes nothing once the understanding is TTL_SEC old, the task had another answer (its ``gen``), a new
    preparation's result changed what it showed (``snap``: the hats, the candidates, the waiting order), or the task
    ended; each says why."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]

        def later():
            b.clock.now += tw.TTL_SEC + 1

        def answered():
            say(b, f"任务 {n} 3 b")

        def new_result():                                     # (what a preparation's answer writes: its hats)
            b.prm.store.update_task(n, b.clock.now, items=[{**ITEM_7, "code": "A7269902007E-F"}])

        def courier():                                        # (review #8: a courier answer moves no ``gen``)
            assert say(b, f"任务 {n} 顺丰").startswith("好的")

        for spoil, why in ((later, tw.WHY_TTL.format(minutes=10)), (answered, tw.WHY_MOVED),
                           (new_result, tw.WHY_MOVED), (courier, tw.WHY_MOVED)):
            b.prm.tasks.quoted(quoting(b, SENTENCE, line))
            _, text = told_understanding(b, task)
            spoil()
            assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.EXPIRED.format(task=n, why=why)
            assert X_A not in json.dumps(b.prm.store.task(n)["fields"].get("answered") or {})
            assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.STALE_MINE.format(task=n)   # (once said: stale)
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        _, text = told_understanding(b, task)
        say(b, f"任务 {n} 不办")
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.EXPIRED.format(task=n, why=tw.WHY_ENDED)
    finally:
        stop(b)


def test_a_task_that_moved_while_the_worker_understood_says_so_and_keeps_nothing(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        job = words_job(b)
        say(b, f"任务 {n} 3 b")                                        # (another answer meanwhile)
        b.finish(job["id"], text=understood(job, OWNER_CHANGES))
        assert admin(b)[-1] == tw.MOVED.format(trial="", task=n, why=tw.WHY_MOVED)
        assert not any(t.startswith(f"任务 {n} 我理解为") for t in admin(b))
    finally:
        stop(b)


# ── checked again here ───────────────────────────────────────────────────────────────────────────────────────

def test_the_bot_checks_the_workers_changes_again(clock, tmp_path):
    """A picture the task does not have, a letter that picture was never offered, a code of no hat's shape, one added that
    the order has, one removed it does not have, a courier nobody knows: each one 「没看懂：这一条没通过核对」; the rest
    stand.  「不办」 with other changes is not one of them."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        bad = [{"verb": "code", "no": 9, "codes": [{"code": X_A, "colour": "白色"}]},
               {"verb": "mark", "no": 1, "mark": "c"},
               {"verb": "code", "no": 1, "codes": [{"code": "B7269902001A-F", "colour": "白色"}]},
               {"verb": "add", "codes": [{"code": HAT_7, "colour": "黑色"}]},
               {"verb": "remove", "codes": [{"code": X_A, "colour": "白色"}]},
               {"verb": "courier", "courier": "UPS"},
               {"verb": "stop"},
               {"verb": "code", "no": 2, "codes": [{"code": X_B, "colour": "咖啡"}]}]
        _, text = told_understanding(b, task, bad)
        rows = text.split("\n")
        assert rows[1] == f"1. 第 2 张图：寄 {X_B} 咖啡「测试贝雷帽」"                  # (its title from the task)
        assert rows.count(f"没看懂：{tw.CHECK_WHY}") == tw.UNCLEAR_MAX     # (UNCLEAR_MAX lines at most ...)
        assert tw.UNCLEAR_MORE.format(n=1) in rows                         # (... and how many more: 「不办」's)
        assert "这件事不办了" not in text
    finally:
        stop(b)


def test_不办_alone_is_confirmed_by_itself_and_ends_the_task(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, "这单不寄了，她说不要了", line))
        _, text = told_understanding(b, task, [{"verb": "stop"}])
        assert text == (f"任务 {n} 我理解为：\n1. 这件事不办了（草稿不发，任务结束）\n" + tw.CONFIRM_STOP)
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == f"好的，任务 {n} 不办了"
        assert b.prm.store.task(n)["state"] == "dropped"
    finally:
        stop(b)


def test_重新准备_goes_last_and_prepares_at_once(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, "图我都点开了，第 2 张是渔夫帽 b", line))
        _, text = told_understanding(b, task, [{"verb": "again"}, {"verb": "mark", "no": 2, "mark": "b"}])
        assert text.split("\n")[1:3] == [f"1. 第 2 张图：候选 b，{STYLE_Y}「测试渔夫帽」（颜色照规矩定）",
                                         "2. 重新准备一次（再认一次图）"]
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.DONE.format(task=n, n=2) + "（马上重新准备）"
        tick(b, 6)
        assert take(b, ts.PREPARE_OP)["meta"]["answered"] == {"styles": {"2": STYLE_Y}}
    finally:
        stop(b)


# ── honest failure ───────────────────────────────────────────────────────────────────────────────────────────

def test_an_older_worker_without_the_op_pauses_and_the_next_sentence_hears_it_at_once(clock, tmp_path, monkeypatch):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        job = words_job(b)
        monkeypatch.setattr("src.prm.service._job_error", lambda j: "任务里没有达人编号")
        b.finish(job["id"], ok=False, text="")
        hint = b.prm.tasks.words.hint(b.prm.store.task(n))
        assert admin(b)[-1] == tw.FAILED.format(trial="", task=n, why=tw.WHY_OLD, hint=hint)
        jobs = len(b.relay.store.list_jobs(limit=200))
        assert b.prm.tasks.quoted(quoting(b, "第 2 张是黑色的", line)) == tw.FAILED.format(trial="", task=n, why=tw.WHY_OLD,
                                                                                       hint=hint)
        assert len(b.relay.store.list_jobs(limit=200)) == jobs                 # (no job while it rests)
        b.clock.now += tw.PAUSE_SEC + 1
        b.prm.tasks._last = 0.0
        b.prm.tick()
        assert b.prm.tasks.quoted(quoting(b, "第 2 张是黑色的", line)) == tw.ACK.format(task=n)
    finally:
        stop(b)


def test_a_job_nobody_takes_is_said_once_and_the_model_failing_is_said(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        hint = b.prm.tasks.words.hint(b.prm.store.task(n))
        for _ in range(3):
            b.clock.now += tw.WAIT_SEC / 2 + 1
            b.prm.tasks._last = 0.0
            b.prm.tick()
        said = [t for t in admin(b) if "没能理解" in t]
        assert said == [tw.FAILED.format(trial="", task=n, why=tw.WHY_WAIT.format(minutes=5), hint=hint)]
        assert not [j for j in b.relay.store.list_jobs(limit=80) if job_meta(j).get("op") == tw.WORDS_OP
                    and j["status"] == "pending"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        job = words_job(b)
        b.finish(job["id"], text=understood(job, ok=False, why="HTTP 500"))
        assert admin(b)[-1] == tw.FAILED.format(trial="", task=n, why="DeepSeek 没答上来（HTTP 500）", hint=hint)
    finally:
        stop(b)


# ── typed 「任务 T <words>」, voice, too old, twice ──────────────────────────────────────────────────────────────

def test_typed_任务_T_with_words_is_understood_and_a_hesitant_fixed_answer_stays_nobodys_when_off(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        assert say(b, f"任务 {n} {SENTENCE}") == tw.ACK.format(task=n)
        assert words_job(b)["meta"]["said"] == SENTENCE
        assert b.prm.tasks.admin_command(f"任务 {n} {SENTENCE}", None) is not None   # (the relay asking: a command)
        voice = {**b.msg(f"[语音] 任务 {n} {SENTENCE}", chat=ADMIN, msg_type=34), "sender_id": ADMIN}
        assert b.prm.tasks.admin_command(voice["content"], voice)() == f"「任务 {n} …」要打字发（语音不算，免得听错）"
        for nothing in (f"任务 {n} 好", f"任务 {n} 嗯嗯", f"任务 {n} 可以的", f"任务 {n} 1？", f"任务 {n}"):
            assert say(b, nothing) is None, nothing
        old = {**b.msg(f"任务 {n} {SENTENCE}", chat=ADMIN, ts=b.clock.now - 3600), "sender_id": ADMIN}
        assert "太久了，没做" in b.prm.tasks.admin_command(old["content"], old)()
    finally:
        stop(b)


def test_the_same_message_handed_over_twice_is_one_job(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        msg = quoting(b, SENTENCE, line)
        b.prm.tasks.quoted(msg)
        b.prm.tasks.quoted(msg)
        assert len([j for j in b.relay.store.list_jobs(limit=80) if job_meta(j).get("op") == tw.WORDS_OP]) == 1
    finally:
        stop(b)


def test_a_task_over_or_being_made_takes_no_words(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.store.update_task(n, b.clock.now, state="executing", packet_id=99)
        assert b.prm.tasks.quoted(quoting(b, SENTENCE, line)).startswith(f"任务 {n} 的寄样单 #99 已经在建了，这一单不再改：")
        b.prm.store.update_task(n, b.clock.now, state="waiting_admin", packet_id=None)
        say(b, f"任务 {n} 不办")
        assert b.prm.tasks.quoted(quoting(b, SENTENCE, line)) == f"任务 {n} 已经结束了"
        assert not [j for j in b.relay.store.list_jobs(limit=80) if job_meta(j).get("op") == tw.WORDS_OP]
    finally:
        stop(b)


def test_in_shadow_the_trial_understanding_is_confirmed_the_same_way(clock, tmp_path):
    b = make(clock, tmp_path, mode="shadow", prm_task_words="on")
    try:
        task, line = asked(b)
        n = task["id"]
        assert line.startswith(ts.TRIAL)
        assert b.prm.tasks.quoted(quoting(b, SENTENCE, line)) == tw.ACK.format(task=n)
        job = words_job(b)
        b.finish(job["id"], text=understood(job, OWNER_CHANGES[:1]))
        [text] = [t for t in admin(b) if t.startswith(f"{ts.TRIAL}任务 {n} 我理解为")]
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.DONE.format(task=n, n=1) + SOON
        assert b.prm.store.task(n)["fields"]["answered"] == {"codes": {"1": [X_A]}}
    finally:
        stop(b)


def test_one_picture_said_twice_keeps_the_last(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        _, text = told_understanding(b, task, [{"verb": "drop", "no": 3},
                                               {"verb": "code", "no": 3, "codes": [{"code": X_C, "colour": "黑色"}]}])
        assert text.split("\n")[1:-1] == [f"1. 第 3 张图：寄 {X_C} 黑色「测试贝雷帽」"]
    finally:
        stop(b)


def test_a_too_long_sentence_is_refused_with_one_line(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        long = "第 1 张是白色的" * 40
        assert b.prm.tasks.quoted(quoting(b, long, line)) == tw.WORDS_LONG.format(task=n, n=len(long),
                                                                                  most=tw.WORDS_CHARS)
    finally:
        stop(b)


# ── the words a quote may carry (``takes``) ──────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("words", [SENTENCE, "第 2 张换成咖啡", "加个黑色", "去掉米色那顶", "改发顺丰吧，她急", "第三张是渔夫帽",
                                   "漏了第8张", "3 和 4 是同一款"])
def test_a_correction_is_taken(clock, tmp_path, words):
    b = on(clock, tmp_path)
    try:
        assert b.prm.tasks.words.takes(words), words
    finally:
        stop(b)


@pytest.mark.parametrize("words", ["好", "嗯", "好的", "可以", "行", "ok", "👍", "[强]", "1", "2", "12", "执行", "执行吧", "发",
                                   "不发", "改 你好", "对过图 1", "执行了吗", "确认", "确认 1", "不对", "算了", "就按这个", "没毛病",
                                   "安排", "谢谢", "cc 帮我看看", "CC：第1张白色", "查状态", "帮助", "？", "…", "好好好好好好好"])
def test_reactions_answers_and_commands_are_not_taken(clock, tmp_path, words):
    b = on(clock, tmp_path)
    try:
        assert not b.prm.tasks.words.takes(words, is_command=lambda line: line == "查状态"), words
    finally:
        stop(b)


# ── review of c7d7fe9 (2026-12-01): what its proving tests showed, and the right behaviour now ────────────────

def test_a_bare_number_quoting_the_understanding_never_picks_her_account_candidate(clock, tmp_path):
    """The task asks for her account (three candidates); the admin quotes the numbered understanding with 「3」: before,
    candidate 3 was linked to her deal for good (review #3); now one line, nothing linked."""
    b = make(clock, tmp_path, account=False, prm_task_words="on")
    try:
        task = opened(b)
        n = task["id"]
        cands = [{"platform": "DY", "account": f"dy_test_{i}00{i}", "uid": f"51000000000000{i}{i}", "nickname": "某",
                  "fans": 100 * i} for i in (1, 2, 3)]
        answer_prepare(b, gaps=["account"], account=None, candidates=cands, searched=["某"])
        [question] = [t for t in admin(b) if "只差她的平台号" in t]
        assert b.prm.tasks.quoted(quoting(b, "第 1 张换成黑色", question)) == tw.ACK.format(task=n)
        _, text = told_understanding(b, task, [{"verb": "code", "no": 1, "codes": [hat("A7269901001C-F", "黑色")]}])
        for number in ("3", "1", f"任务 {n} 3"):
            assert b.prm.tasks.quoted(quoting(b, number, text)) == tw.MINE_ONLY.format(task=n)
        assert not [link for link in b.prm.store.creator_links(task["party_id"]) if link["source"] == ts.SOURCE]
        assert "answered" not in b.prm.store.task(n)["fields"]
    finally:
        stop(b)


def test_every_answer_of_the_admins_puts_the_understanding_out_of_date(clock, tmp_path):
    """A typed courier answer (no ``gen`` moved, review #8) after an understanding that changes the courier: the
    understanding is out of date, its 「确认」 changes nothing, his typed courier stands."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, "改发中通", line))
        _, text = told_understanding(b, task, [{"verb": "courier", "courier": "ZTO"}])
        assert text.split("\n")[1] == "1. 快递改成中通"
        assert say(b, f"任务 {n} 顺丰").startswith("好的")
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.EXPIRED.format(task=n, why=tw.WHY_MOVED)
        assert b.prm.store.task(n)["fields"]["answered"]["courier"] == "SF"
    finally:
        stop(b)


def test_a_picture_line_says_what_becomes_of_what_it_sends_now(clock, tmp_path):
    """Picture 7 sends the black hat.  「换成」 (``code``): 「换成 <米色>（原来的 <黑色> 不寄了）」, confirmed it is only
    the beige one; 「再加」 (``also``): 「加 <米色>（原来的 <黑色> 照寄）」, confirmed it is both; a ``code`` that keeps the
    old hat says so (review #5a, #5b: before, the line never said the black one goes)."""
    for verb, codes, row, after in (
            ("code", [hat(HAT_8, "米色", "测试水桶帽")],
             f"1. 第 7 张图：换成 {HAT_8} 米色「测试水桶帽」（原来的 {HAT_7} 黑色 不寄了）", [HAT_8]),
            ("also", [hat(HAT_8, "米色", "测试水桶帽")],
             f"1. 第 7 张图：加 {HAT_8} 米色「测试水桶帽」（原来的 {HAT_7} 黑色 照寄）", [HAT_7, HAT_8]),
            ("code", [hat(HAT_7, "黑色", "测试水桶帽"), hat(HAT_8, "米色", "测试水桶帽")],
             f"1. 第 7 张图：寄 {HAT_7} 黑色「测试水桶帽」、{HAT_8} 米色「测试水桶帽」（原来的 {HAT_7} 黑色 照寄）",
             [HAT_7, HAT_8])):
        b = on(Clock(clock.now), tmp_path / f"{verb}{len(codes)}")
        try:
            task, line = asked(b)
            n = task["id"]
            b.prm.tasks.quoted(quoting(b, "第 7 张再加个米色", line))
            _, text = told_understanding(b, task, [{"verb": verb, "no": 7, "codes": codes}])
            assert text.split("\n")[1] == row
            assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.DONE.format(task=n, n=1) + SOON
            assert b.prm.store.task(n)["fields"]["answered"]["codes"] == {"7": after}
        finally:
            stop(b)


def test_the_worker_is_told_the_task_as_it_will_be_with_his_answers_so_far(clock, tmp_path):
    """The admin gave picture 7 a code a moment ago, picked a candidate for picture 1, added a hat, took one out and
    asked for 顺丰 (kept in ``answered`` until the next preparation): the job shows all of it (review #5c: it showed the
    last preparation's hats only, and a 「再加」 then replaced his code); an 「再加」 keeps his code."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        for answer in (f"任务 {n} 7 {X_A}", f"任务 {n} 1 a", f"任务 {n} 加 {X_C}", f"任务 {n} 去掉 {HAT_7}", f"任务 {n} 顺丰"):
            assert say(b, answer).startswith("好的"), answer
        b.prm.tasks.quoted(quoting(b, "第 7 张再加个米色", line))
        job = words_job(b)
        meta = job["meta"]
        pics = {p["no"]: p for p in meta["pictures"]}
        assert pics[7] == {"no": 7, "hats": [{"code": X_A, "colour": "", "style": STYLE_X}], "answered": True}
        assert pics[1] == {"no": 1, "hats": [], "pick": STYLE_X, "answered": True,
                           "choices": {"a": STYLE_X, "b": STYLE_Y}}
        assert pics[8] == {"no": 8, "hats": []}                          # (its twin's hat taken out: nothing of it)
        assert meta["extra"] == [{"code": X_C, "colour": "", "style": STYLE_X, "answered": True}]
        assert meta["removed"] == [HAT_7] and meta["courier"] == "SF" and meta["courier_answered"] is True
        b.finish(job["id"], text=understood(job, [{"verb": "also", "no": 7, "codes": [hat(HAT_8, "米色", "测试水桶帽")]}]))
        [text] = [t for t in admin(b) if t.startswith(f"任务 {n} 我理解为")]
        assert text.split("\n")[1] == f"1. 第 7 张图：加 {HAT_8} 米色「测试水桶帽」（原来的 {X_A} 照寄）"
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.DONE.format(task=n, n=1)
        assert b.prm.store.task(n)["fields"]["answered"]["codes"] == {"7": [X_A, HAT_8]}
    finally:
        stop(b)


def test_more_changes_or_unclear_than_shown_are_said(clock, tmp_path):
    """The worker cut changes (more than 12) and not-understood items: the message says how many (review #7); the
    worker's own 「没看懂」 come before the bot's failed checks."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        changes = [*OWNER_CHANGES, {"verb": "mark", "no": 9, "mark": "a"}]
        _, text = told_understanding(b, task, changes, [{"said": "地址改成公司", "why": "这里改不了地址"}])
        rows = text.split("\n")
        assert rows[5:7] == ["没看懂：「地址改成公司」（这里改不了地址）", f"没看懂：{tw.CHECK_WHY}"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        job = words_job(b)
        b.finish(job["id"], text=understood(job, OWNER_CHANGES, [{"said": "", "why": "改不了"}], cut=3, unclear_cut=2))
        text = [t for t in admin(b) if t.startswith(f"任务 {n} 我理解为")][-1]
        assert text.split("\n")[5:] == [tw.CUT_LINE.format(n=3, most=tw.CHANGES_MAX), "没看懂：改不了",
                                        tw.UNCLEAR_MORE.format(n=2), tw.CONFIRM_LINE]
        assert tw.CUT_LINE.format(n=3, most=12) == "另外 3 处这次没放进来（一次最多改 12 处）：确认这些以后再说一次"
        assert tw.UNCLEAR_MORE.format(n=2) == "还有 2 条没看懂的没列出来：确认或者不改以后再说一次"
    finally:
        stop(b)


def test_her_names_never_reach_the_worker_and_the_admin_sees_his_own_words(clock, tmp_path):
    """Every name the bot knows for her deal (her 称呼, her account's nickname, her group's name, her side's members, the
    boss) is put as 「她」 / 「她的群」 / 「她那边」 / 「老板」 before the sentence leaves (review #11); the 「没看懂」 line the
    admin reads has his own words back."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.store.add_creator_link(task["party_id"], "test_daren_02", nickname="美美酱", source="register")
        chat = "12345678@chatroom"
        b.prm.store.add_boss_group(chat, name="小美美合作群", found_at=b.clock.now, state="linked",
                                   members=[{"wxid": CREATOR, "name": "美美酱"}, {"wxid": "wxid_helper", "name": "小助理"},
                                            {"wxid": "wxid_boss", "name": "测试总"}],
                                   boss=[{"wxid": "wxid_boss", "name": "测试总"}])
        b.prm.store.update_boss_group(chat, b.clock.now, deal_id=task["deal_id"])
        words = "小美说第 2 张换成咖啡，小助理也要一顶，测试总定的，在小美美合作群里说的，美美酱知道"
        assert b.prm.tasks.quoted(quoting(b, words, line)) == tw.ACK.format(task=n)
        job = words_job(b)
        assert job["meta"]["said"] == "她说第 2 张换成咖啡，她那边也要一顶，老板定的，在她的群里说的，她知道"
        for name in ("小美", "美美酱", "小助理", "测试总", "合作群"):
            assert name not in json.dumps(job["meta"], ensure_ascii=False), name
        b.finish(job["id"], text=understood(job, [{"verb": "code", "no": 2, "codes": [hat(X_B, "咖啡")]}],
                                            [{"said": "她那边也要一顶", "why": "没说是哪一款"}]))
        [text] = [t for t in admin(b) if t.startswith(f"任务 {n} 我理解为")]
        assert "没看懂：「小助理也要一顶」（没说是哪一款）" in text.split("\n")
    finally:
        stop(b)


def test_a_result_after_the_task_ended_is_said_unless_the_admin_ended_it(clock, tmp_path):
    """The words' result comes after the task ended by something else: one line (review #13: silence after 「一会儿回
    你」); ended by his own 「不办」: nothing more."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        job = words_job(b)
        b.prm.store.update_task(n, b.clock.now, state="ended", close_why="timeout_admin")
        before = len(admin(b))
        b.finish(job["id"], text=understood(job, OWNER_CHANGES))
        assert admin(b)[before:] == [tw.TASK_OVER.format(trial="", task=n, over="结束")]
        assert tw.TASK_OVER.format(trial="", task=n, over="结束") == f"任务 {n} 已经结束了，你那句我没往下理解，什么都没改"
    finally:
        stop(b)
    b = on(Clock(clock.now), tmp_path / "admin")
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        job = words_job(b)
        assert say(b, f"任务 {n} 不办") == f"好的，任务 {n} 不办了"
        before = len(admin(b))
        b.finish(job["id"], text=understood(job, OWNER_CHANGES))
        assert admin(b)[before:] == []
    finally:
        stop(b)


def test_switched_off_a_job_still_queued_is_cancelled_and_its_words_cut(clock, tmp_path):
    """Restarted with the switch off (PRM_TASKS still on) while a 「理解」 job waited: it is cancelled and the admin's
    sentence cut from the relay (review #12: it stayed pending with his words for good)."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        b.prm.tasks.quoted(quoting(b, "第 2 张换成咖啡，13812345678 那单", line))
        [job] = [j for j in b.relay.store.list_jobs(limit=80) if job_meta(j).get("op") == tw.WORDS_OP]
        b.prm.tasks.words = tw.TaskWords(b.prm.tasks, type("C", (), {"prm_task_words": "off"})(), b.prm.tasks._clock)
        row = b.relay.store.get(job["id"])
        assert row["status"] == "cancelled" and "said" not in json.dumps(job_meta(row), ensure_ascii=False)
        assert b.prm.store.meta_value(tw.STATE) == "" and b.prm.store.meta_value(tw.TOLD_STATE) in ("", None)
    finally:
        stop(b)


def test_ten_minutes_count_from_when_it_reached_his_chat_and_one_never_told_is_not_confirmable(clock, tmp_path):
    """The understanding waited 9 minutes in the queue before WeChat took it: confirmable 9 minutes after that (not
    after it was made); one the hook says never went: not confirmable, said so."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        job = words_job(b)
        b.finish(job["id"], text=understood(job, OWNER_CHANGES[:1]))
        b.clock.now += 9 * 60                                           # (not told yet: the queue waits)
        [text] = [t for t in admin(b) if t.startswith(f"任务 {n} 我理解为")]
        b.clock.now += 9 * 60
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.DONE.format(task=n, n=1) + SOON
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        job, text = told_understanding(b, task, OWNER_CHANGES[1:2])
        b.prm.tasks.told(f"task:{n}:words:{job['id']}", False)          # (WeChat never took it)
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == tw.UNTOLD.format(task=n)
        assert b.prm.store.task(n)["fields"]["answered"]["codes"] == {"1": [X_A]}
    finally:
        stop(b)


def test_an_understanding_the_bot_no_longer_keeps_is_said_to_be_too_old(clock, tmp_path):
    """Pushed out of the KEPT_TOLD kept (or a day old): quoting it says it is too old; nothing changes."""
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        texts = []
        for no, code in ((1, X_A), (2, X_B), (3, X_C), (8, HAT_8), (1, X_B))[:tw.KEPT_TOLD + 1]:
            b.prm.tasks.quoted(quoting(b, f"第 {no} 张换一个", line))
            texts.append(told_understanding(b, task, [{"verb": "code", "no": no, "codes": [hat(code, "白色")]}])[1])
        assert b.prm.tasks.quoted(quoting(b, "确认", texts[0])) == tw.TOO_OLD_MINE.format(task=n)
        assert b.prm.tasks.quoted(quoting(b, "不对", texts[0])) == tw.TOO_OLD_MINE.format(task=n)
        assert b.prm.tasks.quoted(quoting(b, "确认", texts[1])) == tw.STALE_MINE.format(task=n)
        tick(b, tw.KEPT_SEC + 1)
        assert b.prm.tasks.quoted(quoting(b, "确认", texts[-1])) == tw.TOO_OLD_MINE.format(task=n)
        assert "answered" not in b.prm.store.task(n)["fields"]
    finally:
        stop(b)


def test_an_exception_inside_never_reaches_the_router(clock, tmp_path, monkeypatch):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        _, text = told_understanding(b, task)

        def broken(*_a, **_k):
            raise RuntimeError("boom")

        error = b.prm.tasks._run(broken)
        monkeypatch.setattr(tw.TaskWords, "confirm", broken)
        assert b.prm.tasks.quoted(quoting(b, "确认", text)) == error
        monkeypatch.setattr(tw.TaskWords, "start", broken)
        assert b.prm.tasks.quoted(quoting(b, "第 2 张是黑色的", line)) == error
        assert say(b, f"任务 {n} 第 2 张是黑色的") == error
        packet = {"tool": "jst.sample_order", "meta": {ts.PACKET_KEY: {"id": n}}}
        assert b.prm.tasks.words.on_draft(packet, "第 2 张是黑色的") == error
    finally:
        stop(b)


def test_every_hat_tied_to_no_picture_goes_to_the_worker(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        task, line = asked(b)
        n = task["id"]
        loose = [{"code": f"A72699030{k:02d}A-F", "style": f"A72699030{k:02d}", "colour_name": "黑色"} for k in range(35)]
        b.prm.store.update_task(n, b.clock.now, items=[dict(ITEM_7), *loose])
        b.prm.tasks.quoted(quoting(b, SENTENCE, line))
        meta = words_job(b)["meta"]
        assert [h["code"] for h in meta["extra"]] == [i["code"] for i in loose]
    finally:
        stop(b)


# ── routing: every existing form goes where it went (PRM_WECHAT_REVIEW on, the router as Bot.run wires it) ────

def scene(clock, tmp_path, words="on", **prm):
    """The Desk with PRM_TASKS on (PRM_TASK_WORDS ``words``), 小美 registered with an account, a task whose question
    about pictures 1–3 was told (``gap``), then answered and prepared to an order told as 「#N 草稿」 (``draft``)."""
    d = Desk(clock, tmp_path, review="on", prm_tasks="on", prm_draft_context="on", prm_task_words=words,
             prm_followup_daily="on", prm_wechat_commands="on", **prm)
    d.router._admin.set_task_answers(d.prm.tasks)
    d.router._admin.set_followup_answers(d.prm.followup_daily)
    d.router._admin.set_deal_commands(d.prm.deal_commands)
    party = d.prm.register(CREATOR, "小美", "测试达人")
    d.prm.store.add_creator_link(party["id"], "test_daren_01", platform="dy", source="register")
    deal = d.prm.store.deal_of(party["id"])
    line = {"n": 1, "at": d.clock.now, "heard": d.clock.now, "who": "her", "text": "老师能寄这几顶吗", "chat": CREATOR,
            "files": [], "lost": 0, "spotted": True}
    d.task = d.prm.tasks.spotted(deal, {"kind": "sample_order", "quote": "能寄这几顶吗"}, [line], d.clock.now)
    prepare(d, gaps=["pictures"], items=[dict(ITEM_7)], unresolved=[dict(u) for u in UNSURE_1_3])
    d.prm.boss_groups._told_at = 0.0
    d.prm.boss_groups.sweep()
    d.gap = next(t for t in d.told() if t.startswith(f"任务 {d.task} ") and "认不准" in t)
    d.admin(f"任务 {d.task} 1 a 2 a 3 a")
    d.clock.now += ts.ANSWER_SETTLE_SEC + 1
    prepare(d, draft_block=preview_block())
    d.review.sweep()
    d.number = d.prm.store.task(d.task)["packet_id"]
    d.draft = next(t for t in d.told() if t.startswith(f"#{d.number} 草稿")).split("\n")[0]
    return d


def prepare(d, **kw):
    d.prm.tasks._last = 0.0
    d.clock.now += SETTLE_SEC + 1
    d.prm.tasks.sweep()
    for _ in range(6):
        job = d.relay.next_job(0, ("prm",))
        assert job is not None
        if job["meta"].get("op") == ts.PREPARE_OP:
            d.relay.finish(job["id"], {"ok": True, "text": json.dumps(prepared(job, **kw), ensure_ascii=False),
                                       "duration_s": 3})
            d.relay.tick()
            return job
        d.relay.finish(job["id"], {"ok": True, "text": json.dumps({"version": 1, "op": ts.SPOT_OP, "ok": True,
                                                                   "tasks": [], "why": ""}), "duration_s": 1})
        d.relay.tick()
    raise AssertionError("no preparation")


def outcome(d, content, quote):
    """What one line of the admin's did: the route's reply, the lines told besides, the order's and the task's state,
    the answers kept, the jobs made (by op), the admin's relay jobs."""
    told = len(d.told())
    jobs = {j["id"] for j in d.relay.store.list_jobs(limit=200)}
    reply = d.admin(content, quote=quote)
    new = [job_meta(j).get("op") or j.get("kind") for j in d.relay.store.list_jobs(limit=200) if j["id"] not in jobs]
    task = d.prm.store.task(d.task)
    return {"reply": reply, "told": d.told()[told:], "order": d.prm.store.packet(d.number)["status"],
            "state": task["state"], "answered": task["fields"].get("answered"), "jobs": sorted(map(str, new))}


EXISTING = ["1", "2", "执行", "好的", "发", "不发", "改 老师您好", "改", "对过图 1", "执行了吗", "3 a", f"1 {X_A}",
            f"加 {HAT_8}", f"去掉 {HAT_7}", "去掉 2", "顺丰", "好了", "不办", "小红书 xm_test_01", "cc 帮我看看", "查状态",
            "跟进 1 3", "建链接 小美", "帮助", "就按这个", "没毛病", "👍", "[强]", "？", "谢谢",
            "执行一下", "发 9", "不发 9", "执行 9", "改 9 老师好"]


@pytest.mark.parametrize("which", ["gap", "draft", None])
@pytest.mark.parametrize("content", EXISTING)
def test_every_existing_form_goes_where_it_went_with_the_switch_on(clock, tmp_path, which, content):
    """Each existing answer, command and reaction, quoting the task's question, quoting its order's 「#N 草稿」 notice and
    quoting nothing: with PRM_TASK_WORDS on it does exactly what it does with the switch off (the same reply, the same
    lines told, the same order, task and answers, the same jobs)."""
    seen = []
    for words in ("off", "on"):
        d = scene(Clock(clock.now), tmp_path / words, words=words)
        try:
            quote = {"gap": d.gap, "draft": d.draft, None: None}[which]
            got = outcome(d, content, quote)
            if content == "帮助" and got["reply"]:                         # (the help names the feature once when on)
                got["reply"] = got["reply"].replace(tw.HELP_LINE, "")
            seen.append(got)
        finally:
            d.stop()
    assert seen[0] == seen[1], (content, which)
    assert tw.WORDS_OP not in seen[1]["jobs"]


@pytest.mark.parametrize("which", ["gap", "draft"])
def test_words_quoting_either_notice_are_understood_with_the_switch_on_and_as_before_off(clock, tmp_path, which):
    off = scene(Clock(clock.now), tmp_path / "off", words="off")
    try:
        quote = {"gap": off.gap, "draft": off.draft}[which]
        before = outcome(off, SENTENCE, quote)
        assert before["reply"] == (ts.QUOTED_HELP.format(task=off.task) if which == "gap" else
                                   f"#{off.number} 带平台动作：引用那条通知回「执行」（或者回「执行 {off.number}」）才在平台上执行；"
                                   "不要的话回 2")
        assert tw.WORDS_OP not in before["jobs"]
    finally:
        off.stop()
    d = scene(Clock(clock.now), tmp_path / "on", words="on")
    try:
        quote = {"gap": d.gap, "draft": d.draft}[which]
        after = outcome(d, SENTENCE, quote)
        assert after["reply"] == tw.ACK.format(task=d.task) and after["jobs"] == [tw.WORDS_OP]
        assert after["order"] == "pending" and after["answered"] == before["answered"]
    finally:
        d.stop()


def test_the_whole_way_through_the_router_quote_confirm_and_the_draft_keeps_its_number(clock, tmp_path):
    """Through the router (PRM_WECHAT_REVIEW on): words quoting the order's 「#N 草稿」 notice → 「我理解为」 → 「确认」
    quoting it → prepared again: the same draft refilled, told again as 「第 2 次通知」.  A bare 「1」 or 「确认」 not quoting
    it changes nothing; 「1」 quoting it says to write 「确认」."""
    d = scene(clock, tmp_path)
    try:
        assert d.admin("第 1 张换成咖啡", quote=d.draft) == tw.ACK.format(task=d.task)
        d.clock.now += SETTLE_SEC + 1
        job = d.relay.next_job(0, ("prm",))
        assert job["meta"]["op"] == tw.WORDS_OP
        d.relay.finish(job["id"], {"ok": True, "text": understood(
            {"meta": {"task": {"id": d.task}}},
            [{"verb": "code", "no": 1, "codes": [{"code": X_B, "colour": "咖啡"}]}]), "duration_s": 2})
        d.relay.tick()
        d.prm.boss_groups._told_at = 0.0
        d.prm.boss_groups.sweep()
        text = next(t for t in d.told() if t.startswith(f"任务 {d.task} 我理解为"))
        answered = d.prm.store.task(d.task)["fields"].get("answered")
        assert d.admin("1") != tw.DONE.format(task=d.task, n=1) and d.admin("确认") is None
        assert d.prm.store.task(d.task)["fields"].get("answered") == answered
        assert d.prm.store.packet(d.number)["status"] == "pending"
        for other in ("1", "3 a", "不办", "第 2 张也换成咖啡"):              # (a reply quoting it is its alone)
            assert d.admin(other, quote=text) == tw.MINE_ONLY.format(task=d.task), other
        assert d.prm.store.task(d.task)["state"] not in ("dropped", "ended")
        assert d.admin("确认", quote=text) == tw.DONE.format(task=d.task, n=1) + SOON
        assert d.prm.store.task(d.task)["fields"]["answered"]["codes"] == {"1": [X_B]}
        assert d.admin("执行", quote=d.draft).startswith(f"#{d.number} 没执行：任务 {d.task} 在重新准备")
        d.clock.now += ts.ANSWER_SETTLE_SEC + 1
        prepare(d, draft_block=preview_block(codes=[CODE_A, X_B]))     # (an order that differs: refilled, its number kept)
        d.review.sweep()
        assert d.prm.store.task(d.task)["packet_id"] == d.number
        assert any(t.startswith(f"#{d.number} 草稿（第 2 次通知）") for t in d.told())
    finally:
        d.stop()


# ── the settings ─────────────────────────────────────────────────────────────────────────────────────────────

def test_the_help_names_it_once_when_on(clock, tmp_path):
    b = on(clock, tmp_path)
    try:
        assert b.prm.tasks.help_line == ts.HELP_LINE + tw.HELP_LINE
    finally:
        stop(b)


def test_a_kept_hat_still_held_for_a_look_is_said_so_in_the_line():
    """Merge of 2026-12-01: 「第 7 张再加个米色」 becomes the fixed answer 「任务 T 7 原来的 新的」, which makes the hat the
    picture had one the admin gave (checked by him).  When that hat was still held for a look, the line he confirms
    says so; one not held, or a swap that drops it, says nothing of it."""
    add = {"verb": "also", "no": 7, "codes": [{"code": "A7269902007D-F", "colour": "米色", "title": "测试水桶帽"}]}
    was = {"codes": ["A7269902007C-F"], "colours": {"A7269902007C-F": "黑色"}, "pick": "", "held": ["A7269902007C-F"]}
    line = tw.change_line(add, was)
    assert line.startswith("第 7 张图：加 A7269902007D-F 米色") and "照寄" in line and line.endswith(tw.WAS_HELD)
    assert tw.WAS_HELD not in tw.change_line(add, {**was, "held": []})
    swap = {"verb": "code", "no": 7, "codes": add["codes"]}
    assert tw.WAS_HELD not in tw.change_line(swap, was) and "不寄了" in tw.change_line(swap, was)
    keep = {"verb": "code", "no": 7, "codes": [{"code": "A7269902007C-F", "colour": "黑色", "title": "测试水桶帽"},
                                                *add["codes"]]}
    assert tw.change_line(keep, was).endswith(tw.WAS_HELD)

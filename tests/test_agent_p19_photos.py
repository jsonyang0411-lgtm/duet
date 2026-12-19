"""Offline replays of a four-photo request crossing an operator answer or quiet hours."""
import json
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace
from threading import Event

import pytest

from src.agent import assist, hat_sync, picks, sheetseen, watch
from src.agent.outbox import Outbox
from src.agent.tools import assist_tools
from test_agent_p12_picks import DECISION, HER, SAMPLE, SHA1, SHA2, d, model_read, rep  # noqa: F401


@pytest.fixture
def batch(tmp_path, monkeypatch):
    settings = SimpleNamespace(home=tmp_path, workspace=tmp_path, hat_sync_minutes=720, hat_auto_refresh=True)
    worker = hat_sync.Service(settings, tmp_path, "python", lambda: False)
    worker.thread = SimpleNamespace(is_alive=lambda: True)
    pictures, calls, sent = [], [], []
    for n in range(4):
        path = tmp_path / f"input-{n}.jpg"
        path.write_bytes(bytes([n]))
        pictures.append((path.name, sheetseen.file_sha(path)))
        (tmp_path / f"out-{n}.jpg").write_bytes(bytes([n+4]))

    def match(st, root, argv, **kw):
        assert argv[0] == "match" and argv[-1] == "--json"
        paths = argv[1:-1]
        calls.append(paths)
        rows = []
        for i, path in enumerate(paths, 1):
            n = (tmp_path / path).read_bytes()[0]
            rows.append(dict(n=i, picture=path, sheet=f"out-{n}.jpg", verdict="要再看",
                             candidates=[dict(family="A7TEST", colours=[dict(codes=[f"ABC{n}-M"])])]))
        return 0, json.dumps({"pictures": rows}), ""

    monkeypatch.setattr(assist, "run", match)
    return SimpleNamespace(worker=worker, pics=pictures, st=settings, calls=calls, sent=sent,
                           tick=lambda quiet=False: worker.tick(lambda *args: sent.append(args), quiet),
                           confirm=lambda *ns: sheetseen.confirm(settings, {pictures[n][1]: f"MANUAL{n}" for n in ns}, scope=HER))


@pytest.mark.parametrize("when", ["enqueue", "replay", "quiet", "mail"])
def test_four_confirmed_pictures_retire_even_in_pending_mail(batch, when):
    b = batch
    if when == "enqueue":
        b.confirm(*range(4))
        assert not b.worker.retry(b.pics, scope=HER)
        return
    assert b.worker.retry(b.pics, scope=HER)
    if when == "replay":
        b.confirm(*range(4))
    b.worker.replay()
    b.tick(True)
    assert not b.sent
    if when == "mail":
        box = Outbox(None, lambda: 1, lambda: 0, lambda _: None, lambda: None)
        w = SimpleNamespace(mail=box, settings=b.st)
        b.worker.tick(None, False, lambda rows: watch.Watcher._queue_review(w, rows))
        assert len(box.items) == 1
        box.load(*json.loads(json.dumps(box.dump())))
        b.confirm(*range(4))
        box.refresh_review = lambda msg: watch.Watcher._refresh_review(w, msg)
        box.flush("operator")
        assert box.items == []
    else:
        b.confirm(*range(4))
        b.tick()
        assert not b.sent
        assert len(b.calls) == int(when == "quiet")


def test_partial_answer_concurrent_enqueue_noop_and_manual_rerun(batch):
    b = batch
    b.confirm(0)
    first = {b.pics[2][1]: ["ABC2-M"]}
    with ThreadPoolExecutor(6) as pool:
        assert sum(pool.map(lambda _: b.worker.retry(b.pics, scope=HER, baseline=first), range(12))) == 1
    b.worker.replay()
    assert len(b.calls[0]) == 3 and all("input-0" not in name for name in b.calls[0])
    b.confirm(1)
    b.tick()
    b.tick()
    (msg, files), = b.sent
    assert "第 4 张" in msg and "第 3 张" not in msg and len(files) == 1 and files[0].endswith("out-3.jpg")
    assert b.worker.retry(b.pics, scope="other")
    b.worker.replay()
    b.tick()
    assert len(b.sent[-1][1]) == 4
    text, files = hat_sync.recognise(b.st, [b.pics[0][0]])
    assert "ABC0-M" in text and len(files) == 1


def test_human_during_recognition_and_replaced_files(batch, monkeypatch):
    b = batch
    started, proceed = Event(), Event()
    original = hat_sync._matches

    def wait(*args):
        rows = original(*args)
        started.set()
        assert proceed.wait(5)
        return rows

    monkeypatch.setattr(hat_sync, "_matches", wait)
    assert b.worker.retry(b.pics, scope=HER)
    with ThreadPoolExecutor(1) as pool:
        running = pool.submit(b.worker.replay)
        assert started.wait(5)
        b.confirm(0, 1)
        proceed.set()
        running.result()
    (b.st.workspace / "input-2.jpg").write_bytes(b"changed")
    (b.st.workspace / "out-3.jpg").write_bytes(b"changed")
    b.tick()
    assert not b.sent


def test_same_first_colour_codes_in_another_order_do_not_trigger_a_notice(batch):
    text = "第 1 张 图：没把握\n  1. 款 X「测试」 分数 1.50\n   颜色（最像她图上的在前）：米 ABC-L/ABC-M（色差 1）"
    before = assist_tools._ranking(["match"], batch.pics, text)
    assert before[batch.pics[0][1]] == ["ABC-L", "ABC-M"]
    assert not hat_sync._change({"candidates": [{"colours": [{"codes": ["ABC-M", "ABC-L"]}]}]}, before[batch.pics[0][1]])


def test_follow_only_retires_the_attached_decision_and_all_right_confirms_codes(d):
    picks.sidecar_of(d.sheet).write_text(json.dumps(SAMPLE), encoding="utf-8")
    d.client.replies += [rep("", ("chat_read", {"target": HER}), ("compare_sheet", {})),
                         rep("", ("notify_operator", {"text": DECISION + "\n或回全对"})), rep("请店主决定")]
    d.look()
    assert "只选方案" in d.told()[-1]
    d.client.replies += [rep("收到")]
    d.operator_says("按推荐")
    assert "未确认图片" in model_read(d)
    assert not sheetseen.confirmed(d.settings, [SHA1, SHA2], now=d.clock())
    task = picks.scope(d.w.state["pending_picks"][-1])
    assert sheetseen.outstanding(d.settings, task, [SHA1, SHA2, "other"], d.clock()) == {"other"}
    assert sheetseen.outstanding(d.settings, "other", [SHA1], d.clock()) == {SHA1}
    d.client.replies += [rep("收到")]
    d.operator_says("全对")
    assert set(sheetseen.confirmed(d.settings, [SHA1, SHA2], now=d.clock(), scope=task)) == {SHA1, SHA2}
    assert not sheetseen.confirmed(d.settings, [SHA1, SHA2], now=d.clock(), scope="other")


def test_same_picture_in_another_task_and_multiple_cards_are_isolated(d):
    state = d.w.state
    tasks = [sheetseen.task(dict(ref=HER, since=i)) for i in (1, 2)]
    for task in tasks:
        picks.remember(state, picks.clean_map(SAMPLE), chat_ref=HER, task=task, now=d.clock())
        picks.remember_decision(state, DECISION, scope=task, shas=[SHA1], now=d.clock())
    assert len(state["pending_picks"]) == 2
    assert "多张" in d.w._quick_answer("按推荐")[1]
    assert "多张" in d.w._quick_answer("全对")[1]
    assert not sheetseen.confirmed(d.settings, [SHA1], now=d.clock())
    sheetseen.handled(d.settings, tasks[0], [SHA1], now=d.clock())
    sheetseen.confirm(d.settings, {SHA2: "ABC-M"}, now=d.clock(), scope=tasks[0])
    assert not sheetseen.outstanding(d.settings, tasks[0], [SHA1, SHA2], d.clock())
    assert sheetseen.outstanding(d.settings, tasks[1], [SHA1, SHA2], d.clock()) == {SHA1, SHA2}


def test_partial_sheet_filters_only_picture_arguments(batch, monkeypatch):
    b = batch
    b.confirm(0)
    ctx = SimpleNamespace(settings=b.st, workspace=b.st.workspace, focus=HER)
    one, two = (p for p, sha in b.pics[:2])
    spec = SimpleNamespace(name="hat_match", build=lambda *_: ["match", one, two, "--creator", one])
    calls = []
    monkeypatch.setattr(assist_tools, "run_command", lambda ctx, argv, *_:
                        calls.append(argv) or SimpleNamespace(error=False, text="要再看", images=[]))
    assert "MANUAL0" in assist_tools.seen_run(ctx, spec, {}).text
    assert calls == [["match", two, "--creator", one]]


def test_reply_during_upload_cancels_delivery(batch):
    b = batch
    b.worker.retry(b.pics, scope=HER)
    b.worker.replay()
    relay = SimpleNamespace(upload=lambda path: b.confirm(0, 1, 2, 3) or "upload",
                            deliver=lambda *a, **kw: pytest.fail("late delivery"))
    box = Outbox(relay, lambda: 1, lambda: 0, lambda _: None, lambda: None)
    w = SimpleNamespace(mail=box, settings=b.st)
    box.refresh_review = lambda msg: watch.Watcher._refresh_review(w, msg)
    b.worker.tick(None, False, lambda rows: watch.Watcher._queue_review(w, rows))
    assert len(box.items) == 1
    box.flush("operator")
    assert box.items == []


def test_handled_picture_never_becomes_a_code_or_an_automatic_new_sheet(batch, monkeypatch):
    b = batch
    sheetseen.handled(b.st, HER, [b.pics[0][1]])
    ctx = SimpleNamespace(settings=b.st, workspace=b.st.workspace, focus=HER)
    spec = SimpleNamespace(name="compare_sheet", build=lambda *_: ["sheet", b.pics[0][0] + "=ABC-M"])
    monkeypatch.setattr(assist_tools, "run_command", lambda *a: pytest.fail("already handled"))
    result = assist_tools.seen_run(ctx, spec, {})
    assert "只选方案" in result.text and not result.images
    assert not sheetseen.confirmed(b.st, [b.pics[0][1]])


def test_quiet_recovery_merges_one_tasks_changes_and_keeps_other_chats_separate(batch):
    b = batch
    for pictures, scope in [(b.pics[:2], HER), (b.pics[2:], HER), (b.pics[:1], "other")]:
        assert b.worker.retry(pictures, scope=scope)
        b.worker.replay()
        b.tick(True)
    b.confirm(0)
    b.tick()
    assert [len(files) for msg, files in b.sent] == [3, 1]


def test_partial_answer_during_upload_keeps_only_remaining_attachments(batch):
    b = batch
    b.worker.retry(b.pics, scope=HER)
    b.worker.replay()
    delivered = []

    def upload(path):
        b.confirm(0, 2)
        return path

    def deliver(send_id, ref, text, files, wait, uploads):
        delivered.append((text, uploads))
        return "sent", ""

    box = Outbox(SimpleNamespace(upload=upload, deliver=deliver), lambda: 1, lambda: 0, lambda _: None, lambda: None)
    w = SimpleNamespace(mail=box, settings=b.st)
    box.refresh_review = lambda msg: watch.Watcher._refresh_review(w, msg)
    b.worker.tick(None, False, lambda rows: watch.Watcher._queue_review(w, rows))
    box.flush("operator")
    (msg, files), = delivered
    assert "第 1 张" not in msg and "第 3 张" not in msg
    assert list(files) == [str((b.st.workspace / f"out-{i}.jpg").resolve()) for i in (1, 3)]

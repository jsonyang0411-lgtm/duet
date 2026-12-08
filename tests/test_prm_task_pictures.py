"""「做事」: pictures that are no hat of hers, the bot's side (2026-12-03; src/prm/tasks.py, the hooks in the PRM service).

The real case: our operator sent one of our listings by hand (「老师您看这款可以吗」) and answered her screenshot of the
独享款 quoting it 「这款这期安排不了哈」; she answered quoting our picture 「这款也可以」.  The task never counted our
picture and never knew what we had answered of hers.  Now a picture we send (by hand, or the bot's own) is kept with its
line, and becomes the task's only once she quotes it; a line that quotes a picture says so to the worker (``quotes``: the
numbers of the pictures it quotes).  The worker's answer names the pictures that are no hat (``picture_notes``) and our
货盘 screenshots it cannot read (``huopan``); the admin answers 「任务 T 货盘 01 04」.  The relay and the PRM service are
real (test_prm's Bot); the worker's answers are written by hand in the shapes tests/test_prm_task_pictures_worker.py
proves.  Every name, number and line here is made up.

What these cannot prove: WeChat's own 引用 fields on the PC (``quoted_server_id`` of a picture we sent by hand may come
before WeChat fills our line's server id: then the newest picture of ours is taken, as here).
"""

import io
import json

from test_prm import CREATOR, draft
from test_prm_tasks import (SPOT, admin, answer_spot, clock, deal, her, make, prepared, stop, take, tick)  # noqa: F401
from test_prm_huopan import FILES, PICTURE, huopan_draft

from src.prm import tasks as ts

HUOPAN_SEEN = [{"no": "01", "name": "贝雷帽"}, {"no": "02", "name": "药盒帽"}, {"no": "04", "name": "毛线帽"}]


def with_pictures(b, tmp_path):
    """The relay finds a picture message's file by its id (WeChat's cache as the backend reads it)."""
    files = {}

    def collect(held):
        out = []
        for h in held:
            path = files.get(str(h.msg.get("message_id")))
            if path is not None:
                out.append((path.name, str(path), path.stat().st_size))
        return out, []

    b.prm._relay.collect = collect

    def picture(message_id):
        path = tmp_path / f"图片-{message_id}.jpg"                         # (the relay's name of a picture)
        path.write_bytes(b"\xff\xd8\xff test " + message_id.encode())
        files[message_id] = path
        return path
    return picture


def own(b, content, msg_type=1, **extra):
    b.prm.on_own_message({"message_id": f"own-{b.clock.now}-{content[:4]}", "chat_id": CREATOR, "sender_id": "wxid_bot",
                          "sender_name": "我", "content": content, "msg_type": msg_type, "is_group": False,
                          "timestamp": b.clock.now, **extra})
    b.clock.now += 5


def prepare_job(b):
    tick(b, ts.ANSWER_SETTLE_SEC + 1)
    return take(b, ts.PREPARE_OP)


OWN = "wxid_bot"


def quote_of(server_id, sender=OWN):
    return {"quoted_server_id": server_id, "quoted_type": "3", "quoted_content": "<msg><img length=\"1\"/></msg>",
            "quoted_sender_id": sender}


def test_our_picture_she_quotes_goes_to_the_task_and_what_we_answered_of_hers_too(clock, tmp_path):
    b = make(clock, tmp_path)
    b.prm._own_wxid = lambda: OWN
    try:
        picture = with_pictures(b, tmp_path)
        picture("her-1")
        b.prm.handle(b.msg("[图片]", msg_type=3, message_id="her-1", server_id="s-her-1"))
        b.clock.now += 5
        her(b, "这个款还有类似的吗")
        answer_spot(b)
        [task] = b.prm.store.tasks()
        picture("own-pic")
        b.prm.on_own_message({"message_id": "own-pic", "server_id": "s-own-1", "chat_id": CREATOR,
                              "sender_id": "wxid_bot", "content": "[图片]", "msg_type": 3, "is_group": False,
                              "timestamp": b.clock.now})
        b.clock.now += 5
        own(b, "老师您看这款可以吗")
        picture("own-pic-2")                                               # (another of ours she never quotes)
        b.prm.on_own_message({"message_id": "own-pic-2", "chat_id": CREATOR, "sender_id": "wxid_bot",
                              "content": "[图片]", "msg_type": 3, "is_group": False, "timestamp": b.clock.now})
        b.clock.now += 5
        own(b, "这款这期安排不了哈", **quote_of("s-her-1", CREATOR))
        her(b, "这款也可以", **quote_of("s-own-1"))
        assert deal(b)["mode"] == "human"                                  # (our lines by hand: a takeover, as ever)
        job = prepare_job(b)
        meta = job["meta"]
        lines = meta["lines"]
        refused = next(x for x in lines if x["text"] == "这款这期安排不了哈")
        took = next(x for x in lines if x["text"] == "这款也可以")
        ours = next(x for x in lines if x["who"] == "us" and x.get("files"))
        [hers] = [p for p in meta["pictures"] if not p.get("ours")]
        [mine] = [p for p in meta["pictures"] if p.get("ours")]
        assert refused["quotes"] == [hers["no"]] and took["quotes"] == [mine["no"]]
        assert ours["files"] == 1 and lines.index(ours) == mine["line"]
        assert [Path_name(f) for f in job["files"]] == ["图片-her-1.jpg", "图片-own-pic.jpg"]   # (never own-pic-2)
        assert sum(1 for x in lines if x["who"] == "us" and x["text"] == "[图片]") == 2   # (both lines; one picture)
    finally:
        stop(b)


def Path_name(f):
    return str(f.get("name") if isinstance(f, dict) else f[0])


def test_without_a_quote_our_pictures_change_nothing_the_task_is_given(clock, tmp_path):
    b = make(clock, tmp_path)
    b.prm._own_wxid = lambda: OWN
    try:
        picture = with_pictures(b, tmp_path)
        picture("her-1")
        b.prm.handle(b.msg("[图片]", msg_type=3, message_id="her-1"))
        b.clock.now += 5
        her(b, "能寄这顶吗")
        answer_spot(b)
        picture("own-pic")
        b.prm.on_own_message({"message_id": "own-pic", "chat_id": CREATOR, "sender_id": "wxid_bot",
                              "content": "[图片]", "msg_type": 3, "is_group": False, "timestamp": b.clock.now})
        b.clock.now += 5
        her(b, "好的")
        meta = prepare_job(b)["meta"]
        assert [p["no"] for p in meta["pictures"]] == [1] and not any(p.get("ours") for p in meta["pictures"])
        assert not any("quotes" in x for x in meta["lines"])
        assert [x.get("files") for x in meta["lines"] if x["who"] == "us"] == [None]
        # her quote of her own picture says nothing either (nothing prepared for it)
        her(b, "要这个", **quote_of("", CREATOR))
        [task] = b.prm.store.tasks()
        assert [x for x in task["lines"] if x["text"] == "要这个" and "quote" not in x]
        assert not any(x.get("quoted") for x in task["lines"])
    finally:
        stop(b)


def test_each_picture_of_the_bots_draft_is_a_line_of_its_own_and_gets_its_id_on_read_back(clock, tmp_path):
    """Review 2026-12-03 #2 / #1: a draft with two pictures is two lines (a quote of one never takes the other); WeChat's
    id of each comes when it is read back (in the order sent; one read back before its line was heard waits for it);
    the Excel is no picture."""
    b = make(clock, tmp_path)
    b.prm._own_wxid = lambda: OWN
    try:
        b.prm.handle(b.msg("辛苦发一下货盘"))
        for _ in range(10):                                                # (her draft first: sent, as ever)
            job = b.worker_takes()
            if job["meta"].get("op") == ts.SPOT_OP:
                b.finish(job["id"], text=json.dumps({**SPOT, "tasks": []}))
                continue
            b.finish(job["id"], draft(reply_draft="好的～", message_kind="other", slots={}, stage_proposal=""))
            assert b.prm.decide(b.prm.store.packet_for_job(job["id"])["id"], "send")["ok"]
            b.prm.send_approved()
            break
        answer = b.prm.deal_action("huopan", {"deal_id": deal(b)["id"]})
        assert answer["ok"] is True, answer
        for _ in range(10):
            job = b.worker_takes()
            if job["id"] == answer["job"]:
                break
            b.finish(job["id"], text=json.dumps({**SPOT, "tasks": []}) if job["meta"].get("op") == ts.SPOT_OP
                     else None, draft=None if job["meta"].get("op") == ts.SPOT_OP else draft(reply_draft="好的稍等~"))
        files = (*FILES, ("ACE7CN秋冬上新.jpg", b"jpg2"))
        for name, body in files:
            assert b.relay.outfile(job["id"], name, io.BytesIO(body).read, len(body))
        b.finish(job["id"], huopan_draft(files=files))
        packet = b.prm.store.packet_for_job(job["id"])
        assert b.prm.decide(packet["id"], "send")["ok"]
        b.prm.tasks.own_read_back(packet["id"], {"server_id": "s-first", "msg_type": 3})   # (read back early)
        b.prm.send_approved()
        b.prm.tasks.own_read_back(packet["id"], {"server_id": "s-second", "msg_type": 3})
        state = json.loads(b.prm.store.meta_value(ts.STATE))
        lines = [x for x in state["deals"][str(deal(b)["id"])]["lines"] if x["who"] == "us" and x.get("files")]
        assert [([f[0] for f in x["files"]], x["sid"], x["packet"]) for x in lines] == [
            ([PICTURE], "s-first", packet["id"]), (["ACE7CN秋冬上新.jpg"], "s-second", packet["id"])]
        assert all("huopan" not in x for x in lines)                      # (the worker knows the kb's 货盘 pictures)
        assert ts.picture_count(lines[0]) == 0 and ts.picture_count({**lines[0], "quoted": True}) == 1
    finally:
        stop(b)


def test_a_quote_names_its_picture_by_id_or_by_the_only_one_without_an_id_else_nothing(clock, tmp_path):
    """Review 2026-12-03 #1 / #9: ``_quoted_line`` never takes the newest picture of a side for another one."""
    b = make(clock, tmp_path)
    tasks = b.prm.tasks
    try:
        def line(n, who, sid="", files=1, lost=0):
            return {"n": n, "who": who, "chat": CREATOR, "text": "[图片]", "lost": lost,
                    "files": [[f"图片-{n}-{k}.jpg", "/x", 1] for k in range(files)], **({"sid": sid} if sid else {})}

        item = {"n": 9, "chat": CREATOR}
        her_quote = {"quoted_server_id": "s-2", "quoted_type": "3", "quoted_content": "<img/>", "quoted_sender_id": OWN}
        two = [line(1, "us", "s-1"), line(2, "us", "s-2")]
        assert tasks._quoted_line(two, item, her_quote, False) is None                  # (no wxid of ours: none)
        b.prm._own_wxid = lambda: OWN
        assert tasks._quoted_line(two, item, her_quote, False)["n"] == 2                 # (its id)
        assert tasks._quoted_line([line(1, "us", "s-1"), line(2, "us")], item, her_quote, False)["n"] == 2
        assert tasks._quoted_line([line(1, "us"), line(2, "us")], item, her_quote, False) is None   # (two without)
        assert tasks._quoted_line([line(1, "us", "s-1")], item, her_quote, False) is None   # (another id: not it)
        assert tasks._quoted_line([line(1, "us", files=2)], item, her_quote, False) is None  # (several: by id only)
        no_id = {**her_quote, "quoted_server_id": ""}
        assert tasks._quoted_line([line(1, "us"), line(2, "us", "s-2")], item, no_id, False)["n"] == 1
        assert tasks._quoted_line(two, item, {**her_quote, "quoted_sender_id": ""}, False) is None  # (who: not known)
        # ours quoting hers: her side's pictures, a lost one too
        ours_quote = {**her_quote, "quoted_sender_id": CREATOR, "quoted_server_id": "h-1"}
        hers = [line(1, "her", lost=1, files=0), line(2, "her", "h-2")]
        assert tasks._quoted_line(hers, item, ours_quote, True)["n"] == 1
        assert tasks._quoted_line(hers, item, her_quote, True) is None                  # (we quote ourselves)
    finally:
        stop(b)


def test_the_admin_answers_the_huopan_numbers(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "这两个款")
        answer_spot(b)
        [task] = b.prm.store.tasks()
        n = task["id"]
        assert ts.parse_answer(f"任务 {n} 货盘 01 04") == ("huopan", n, ("01", "04"))
        assert ts.parse_answer(f"任务 {n} 货盘 1号、4号") == ("huopan", n, ("01", "04"))
        assert ts.parse_answer(f"任务 {n} 货盘1 4 4") == ("huopan", n, ("01", "04"))
        assert ts.parse_bare("货盘 01和04") == ("huopan", ("01", "04"))
        for not_it in (f"任务 {n} 货盘", f"任务 {n} 货盘 01？", f"任务 {n} 货盘 A7269901001A-F", f"任务 {n} 货盘 123"):
            assert ts.parse_answer(not_it) is None, not_it
        said = b.prm.tasks.admin_command(f"任务 {n} 货盘 01 04", None)()
        assert said == (f"好的，任务 {n} 寄货盘上的 01、04（颜色照她说的，没说就问她）"
                        + ts.AGAIN_SOON.format(sec=ts.ANSWER_SETTLE_SEC))
        assert b.prm.store.task(n)["fields"]["answered"]["huopan"] == ["01", "04"]
        assert b.prm.tasks.admin_command(f"任务 {n} 货盘 00", None)() == (
            f"任务 {n}：货盘的序号写两位数，空格隔开，比如「任务 {n} 货盘 01 04」")
        meta = prepare_job(b)["meta"]
        assert meta["answered"]["huopan"] == ["01", "04"]
    finally:
        stop(b)


def test_the_notices_say_what_each_picture_is(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        her(b, "这两个款")
        answer_spot(b)
        [task] = b.prm.store.tasks()
        n = task["id"]
        job = prepare_job(b)
        notes = [{"no": 2, "text": "我们回了她「这款这期安排不了哈」：不寄（A7269902006 是独享款（12-03 老板：暂时独享），"
                                   "不能寄给她）", "kept": False},
                 {"no": 4, "text": "是她的账号截图（抖音号 …x_99、UID …1234），不是帽子：号交给找号那一步", "kept": False},
                 {"no": 3, "text": "是我们发的图，她说「这款也可以」：照寄", "kept": True}]
        answer = {**prepared(job, gaps=["pictures"], unresolved=[
            {"no": 1, "picture": "图片-1.jpg", "top": [], "why": "是我们发的货盘截图，她圈的是哪几款我认不准",
             "huopan": HUOPAN_SEEN}]), "picture_notes": notes}
        b.finish(job["id"], text=json.dumps(answer, ensure_ascii=False))
        [line] = [t for t in admin(b) if "认不准" in t]
        rows = line.split("\n")
        assert rows[0] == f"任务 {n} 小美要寄 2 顶，1 顶我认不准，别的都准备好了"
        assert "· 她的第 1 张图是我们发的货盘截图（截图里有 01「贝雷帽」、02「药盒帽」、04「毛线帽」），她圈的是哪几款我认不准" in rows
        assert ("· 图：第 2 张我们回了她「这款这期安排不了哈」：不寄（A7269902006 是独享款（12-03 老板：暂时独享），不能寄给她）；"
                "第 4 张是她的账号截图（抖音号 …x_99、UID …1234），不是帽子：号交给找号那一步；第 3 张是我们发的图，"
                "她说「这款也可以」：照寄") in rows
        assert f"回「任务 {n} 货盘 01 02」：寄货盘上她圈的这几款（照你看到的写序号；颜色照她说的，没说就问她）" in rows
        assert "5100000000001234" not in line
        stored = b.prm.store.task(n)["fields"]
        assert stored["pictures_said"] == notes
        # the ready notice says the pictures too (its own line after the hats)
        lines, _ = b.prm.tasks._ready_lines(b.prm.store.task(n), b.clock.now)
        assert any(x.startswith("图：第 2 张我们回了她") for x in lines)
    finally:
        stop(b)


def test_a_picture_fetched_again_has_its_words_read(clock, tmp_path):
    """「任务 T 好了」 (2026-12-03): her picture that had not reached this PC is fetched again and, PRM_PICTURE_TEXT on,
    its words read as they would have been in time (the worker knows our 货盘 screenshot or her account screenshot by
    them); off: as before."""
    for reading in (True, False):
        b = make(clock, tmp_path / str(reading))
        try:
            picture = with_pictures(b, tmp_path)
            if reading:
                tasks_lock = b.prm.tasks._lock

                def read(self, path, budget=None):
                    assert not tasks_lock._is_owned()                     # (never under the Tasks lock: 12-03 #8)
                    return "01 贝雷帽 / 02 药盒帽"

                b.prm.picture_text = type("Reader", (), {"read": read, "budget": lambda self: None})()
            b.prm.handle(b.msg("[图片]", msg_type=3, message_id="late-1", media_names=["0123456789abcdef" * 2]))
            b.clock.now += 5
            her(b, "这两个款")
            answer_spot(b)
            [task] = b.prm.store.tasks()
            assert task["lines"][0]["lost"] == 1
            picture("late-1")
            b.prm.tasks.admin_command(f"任务 {task['id']} 好了", None)()
            line = b.prm.store.task(task["id"])["lines"][0]
            assert line["files"] and line["lost"] == 0
            # (「（图片没取到）」 becomes 「（图片）」, as ever; the words after it)
            assert line["text"] == "[图片]（图片）" + ("（图里的字：01 贝雷帽 / 02 药盒帽）" if reading else "")
        finally:
            stop(b)

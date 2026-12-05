"""「做事」, 2026-12-05: the held hats' sheet of an order the stage prepared, and 「齐色」 against the colours her picture
shows (tools/claude_relay/task_stage.py ``stage_pictures`` / ``from_of`` / ``colours_for`` / ``has_picture``,
draft_context.py ``Context.stage`` / ``_stage_candidate`` / ``_stage_words``; the bot keeps the draft's ``photo_from``:
src/prm/draft_context.py ``from_of``, tasks.py ``_given_meta``, service.py ``_repreview``).

The real case (a group, PRM_TASKS on): her side sent two phone screenshots of the shop's product pages, each a 2×2 collage
of ONE style in four colours (under it the page's strip of colour thumbnails with their names, the price, the title), and
an agency's template with 「尽量齐色」.  The stage took style X from picture 1 in all six colours the shop sells and style Y
from picture 2 in four.  (A) The gate held all ten and put her picture 1 next to every hat of Y, 「扣着：不是她的图最像的
那一款（这一款排第 6）」: it chose the picture whose ranking had the code best, the index unsure of both.  (B) The owner:
「只要记图中 4 个颜色就行，他选了 6 个颜色」; the shop's rule: she picks the colours, no 齐色 by default.

Here two pictures, two styles, the index unsure of both and ranking each style higher on the OTHER picture (today's gate
crosses them).  Every name, code, picture and price is made up; the pictures are flat colours.

What these cannot prove: the PC's own index and DeepSeek on the real screenshots (whether the grid question reads the
collage's four colours), the real hat_match sheet.
"""

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest

from test_prm_worker import CREATOR, run_one, worker  # noqa: F401
from test_prm_platform_worker import node  # noqa: F401
from test_prm_draft_context_worker import CODE_A, CODE_B, CODE_C, STYLE_1, as_the_bot_reads, coded_catalog, hat
from test_prm_tasks_worker import (BURST_STYLES, CODE_D, DY_SKU3B, REC, RECEIVER_LINE, SPOT, STYLE_2, bhat,  # noqa: F401
                                   burst_catalog, burst_code, burst_skus, deepseek, extract, hat_runs, hats, says,
                                   spot_and_prepare, stage, workspace)
from test_prm_task_huopan_zoom_worker import KB

from platform_fakes import DY_ITEM2, DY_ITEM3, DY_SKU2, DY_SKU2B, DY_SKU3

from src.prm import draft_context as bot_draft_context
from src.prm import tasks as ts
from src.relay.service import job_meta

ROOT = Path(__file__).resolve().parents[1]
ACCOUNT = "test_daren_01"
BERET = hat("ACE7CN202699010009", "测试贝雷帽", 1.19, ("黑色", "A7269901009A-M", 9.0))   # (a style the shop does not sell)
# the index on her two pictures: unsure of both (the best two 0.005 apart), each style ranked higher on the OTHER picture
P1 = [BERET, hat(STYLE_2, "测试药盒帽二", 1.185, ("粉色", CODE_C, 9.0), ("黑色", CODE_D, 12.0)),
      hat(STYLE_1, "测试药盒帽", 1.18, ("米白", CODE_A, 9.0), ("咖啡", CODE_B, 12.0))]
P2 = [BERET, hat(STYLE_1, "测试药盒帽", 1.185, ("米白", CODE_A, 9.0), ("咖啡", CODE_B, 12.0)),
      hat(STYLE_2, "测试药盒帽二", 1.18, ("粉色", CODE_C, 9.0), ("黑色", CODE_D, 12.0))]
SHA = {1: "11" * 32, 2: "22" * 32}
HOW = "模型比图，拼图上的颜色"
WHY = {n: f"第 {n} 张图，{HOW}，要你看一眼" for n in (1, 2)}
# 「做事」's order: style 1 from picture 1, style 2 from picture 2, each decided by 模型比图, its colours the collage's
ITEMS = [{"no": n, "code": code, "style": style, "how": "模型比图两次一致", "colour": "grid", "held": True,
          "picture": f"图片-{n}.jpg"}
         for n, style, codes in ((1, "A7269901001", (CODE_A, CODE_B)), (2, "A7269901002", (CODE_C, CODE_D)))
         for code in codes]
ACTION = {"action": "jst.sample_order", "shop": "dy", "items": [
    {"item_id": DY_ITEM2, "skus": [{"sku_id": DY_SKU2, "qty": 1}, {"sku_id": DY_SKU2B, "qty": 1}]},
    {"item_id": DY_ITEM3, "skus": [{"sku_id": DY_SKU3, "qty": 1}, {"sku_id": DY_SKU3B, "qty": 1}]}]}


def four_coded():
    c = coded_catalog()
    c["platforms"]["dy"]["items"][2]["skus"].append({"id": DY_SKU3B, "name": "均码黑色", "price": "300.00", "code": CODE_D})
    return c


def her_pictures(dc, ws, opts):
    """Her two pictures as the photo memory keeps them (this job's: ``now``)."""
    out = []
    for n, ranking in ((1, P1), (2, P2)):
        rel = f"inbox/job-5/图片-{n}.jpg"
        (ws / rel).parent.mkdir(parents=True, exist_ok=True)
        (ws / rel).write_bytes(b"\xff\xd8\xff her picture %d" % n)
        out.append({"sha256": SHA[n], "rel": rel, "name": f"图片-{n}.jpg", "job": 5, "at": time.time(), "now": True,
                    "hats": dc.trimmed(ranking), "verdict": dc.verdict(ranking, opts), "error": ""})
    return out


@pytest.fixture
def gate(worker, hats, tmp_path, monkeypatch):  # noqa: F811
    """The photo gate on its own: her two pictures, the order of four hats, the fake hat_match.py; each held sheet's
    rows' pictures as ``_held_picture`` gives them (``drawn``)."""
    dc = worker.draft_context
    opts = {**dc.options({"draft_context": {"hat_index": str(hats.dir), "hat_python": sys.executable}}), "stock": False,
            "gap_sec": 0.0}
    hats.answers(match={"图片-1.jpg": P1, "图片-2.jpg": P2}, sheet={})
    ws = tmp_path / "ws"
    memory = her_pictures(dc, ws, opts)
    drawn: list = []
    monkeypatch.setattr(dc, "_one_row_a_picture", lambda path, rows, pics, note="": drawn.append(pics()) or path)

    def run(**context):
        return dc.gate({"verdict": "ready", "action": ACTION, "facts": [], "problems": []},
                       dc.Context("", {"ok": True, "orders": []}, {"photos": memory}, {}, **context),
                       platforms=worker.platforms, cfg={"dirs": {}}, opts=opts, catalog=four_coded(), workspace=ws,
                       home=tmp_path / "home")

    def runs():
        log = hats.dir / "calls.jsonl"
        calls = [json.loads(x)["args"] for x in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []
        return [([(Path(p).name, code) for p, _, code in (a.rpartition("=") for a in args[1:args.index("--json")])],
                 json.loads(args[args.index("--labels") + 1]) if "--labels" in args else None)
                for args in calls if args[0] == "sheet"]

    return type("Gate", (), {"dc": dc, "ws": ws, "memory": memory, "run": staticmethod(run), "runs": staticmethod(runs),
                             "drawn": drawn, "opts": opts})


def held_facts(out, dc):
    return [f["value"] for f in out["block"]["facts"] if f["label"] == dc.HELD_LABEL]


# ── (A) the held hats' sheet: each hat next to the picture the stage took it from ──────────────────────────────────

def test_each_hat_of_the_stage_shows_its_own_picture_and_says_how_it_was_chosen(worker, gate):  # noqa: F811
    """The index unsure of both pictures, each style ranked higher on the other one: today's gate crosses them (her
    picture 2 next to style 1, 「不是她的图最像的那一款（这一款排第 2）」).  The stage's mapping (``stage_pictures``): each
    style next to its own picture, the reason how the stage chose it; what is held, the problems, the verdict and the
    rows (the WeChat 「对过图」 numbers) are exactly as before; the bot reads the same rows and reasons both ways."""
    t, dc = worker.task_stage, gate.dc
    photos = [{**m, "no": n} for n, m in enumerate(gate.memory, 1)]
    staged = t.stage_pictures(ITEMS, photos)
    assert staged == {code: {"no": n, "rel": f"inbox/job-5/图片-{n}.jpg", "sha": SHA[n], "how": HOW}
                      for n, code in ((1, CODE_A), (1, CODE_B), (2, CODE_C), (2, CODE_D))}
    # (the question's sheet shows the same picture for each of them: one definition, ``_picture_of``)
    rows = t.question_rows({"account": {"platform": "DY"}, "items": ITEMS}, photos)
    assert {r["code"]: r["entry"]["rel"] for r in rows if r["kind"] == "held"} == {
        c: v["rel"] for c, v in staged.items()}
    today = gate.run()
    assert gate.runs()[-1] == ([("图片-2.jpg", CODE_A), ("图片-2.jpg", CODE_B), ("图片-1.jpg", CODE_C),
                                ("图片-1.jpg", CODE_D)], ["扣着：不是她的图最像的那一款（这一款排第 2）"] * 4)
    out = gate.run(stage=staged)
    assert gate.runs()[-1] == ([("图片-1.jpg", CODE_A), ("图片-1.jpg", CODE_B), ("图片-2.jpg", CODE_C),
                                ("图片-2.jpg", CODE_D)], [f"扣着：{WHY[1]}"] * 2 + [f"扣着：{WHY[2]}"] * 2)
    assert held_facts(out, dc) == [
        f"{code}：扣着（{WHY[n]}）；扣着的那张对图单第 {row} 行，左边是她这次发的 图片-{n}.jpg，右边是这个编码自己的图"
        for row, (n, code) in enumerate(((1, CODE_A), (1, CODE_B), (2, CODE_C), (2, CODE_D)), 1)]
    # (the one-row-a-picture sheet groups each style under its own picture, 「第 N 张图」)
    assert gate.drawn[-1] == [{"key": str(gate.ws / f"inbox/job-5/图片-{n}.jpg"), "no": n} for n in (1, 1, 2, 2)]
    # as strict as ever: the same hats held, the same problems, the same verdict, the same rows
    assert out["held"] == today["held"] == [CODE_A, CODE_B, CODE_C, CODE_D] and out["used"] == today["used"] == []
    assert out["block"]["problems"] == today["block"]["problems"] and out["block"]["verdict"] == "blocked"
    assert [(h["code"], h["sheet"], h["row"]) for h in out["hats"]] == [
        (h["code"], h["sheet"], h["row"]) for h in today["hats"]] == [
        (CODE_A, "held", 1), (CODE_B, "held", 2), (CODE_C, "held", 3), (CODE_D, "held", 4)]
    for old_worker in (False, True):             # (its photo_hats, or an older bot's way: the facts' words)
        assert [(h["code"], h["row"], h["why"]) for h in as_the_bot_reads(out, old_worker)] == [
            (CODE_A, 1, WHY[1]), (CODE_B, 2, WHY[1]), (CODE_C, 3, WHY[2]), (CODE_D, 4, WHY[2])]


def test_a_confirmed_hat_a_hat_of_no_picture_one_not_here_and_the_admins_own(worker, gate, tmp_path):  # noqa: F811
    """A stage hat an operator confirmed: let go as before (「运营在控制台点了」), its row its own picture and 「已点「对过图
    了」」.  One tied to no picture (a style she named in words): the grey square, 「她说的款，不跟图」.  One whose picture
    is not on this PC: the grey square, 「第 2 张图不在这台电脑上」.  A hat the admin named stays his (his picture, his
    words) whatever the stage's mapping says."""
    dc = gate.dc
    photos = [{**m, "no": n} for n, m in enumerate(gate.memory, 1)]
    staged = worker.task_stage.stage_pictures(ITEMS, photos)
    out = gate.run(stage=staged, confirmed=[CODE_D])
    assert out["held"] == [CODE_A, CODE_B, CODE_C] and out["used"] == [CODE_D]
    assert f"{CODE_D}：运营在控制台点了「对过图了」（没有图对）" in [f["value"] for f in out["block"]["facts"]]
    assert gate.runs()[-1][0][3] == ("图片-2.jpg", CODE_D) and gate.runs()[-1][1][3] == dc.CONFIRMED_LABEL
    assert held_facts(out, dc)[3].startswith(f"{CODE_D}：运营在控制台点了「对过图了」；扣着的那张对图单第 4 行，左边是她这次发的 图片-2.jpg")
    # tied to no picture; a picture not here
    words = {**staged, CODE_C: {"no": 0, "rel": "", "sha": "", "how": "她说的款"},
             CODE_D: {"no": 2, "rel": "inbox/job-9/图片-2.jpg", "sha": "", "how": "模型比图"}}
    out = gate.run(stage=words)
    run_rows, labels = gate.runs()[-1]
    assert [r[0] for r in run_rows] == ["图片-1.jpg", "图片-1.jpg", dc.NO_PICTURE_FILE, dc.NO_PICTURE_FILE]
    assert labels[2:] == ["扣着：她说的款，不跟图，要你看一眼", f"扣着：第 2 张图不在{dc._HERE['this']}上，模型比图，要你看一眼"]
    assert held_facts(out, dc)[2] == (f"{CODE_C}：扣着（她说的款，不跟图，要你看一眼）；扣着的那张对图单第 3 行，"
                                      f"{dc.NO_HER_PICTURE}，右边是这个编码自己的图")
    assert out["held"] == [CODE_A, CODE_B, CODE_C, CODE_D]
    # the admin's own hat: his picture 2, his words, the stage's mapping of it never asked
    given = {CODE_A: {"no": 2, "rel": "inbox/job-5/图片-2.jpg", "sha": SHA[2]}}
    assert CODE_A not in worker.task_stage.stage_pictures(ITEMS, photos, given)
    gate.run(stage=staged, given=given)
    assert gate.runs()[-1][0][0] == ("图片-2.jpg", CODE_A) and gate.runs()[-1][1][0] == "扣着：你给的编码（第 2 张图），还没确认"
    # the admin's hats are none of the stage's (「你给的编码」 / 「你加的」), a hat not sold is in no order
    mine = [{"no": 1, "code": CODE_A, "how": "你给的编码", "colour": "admin"},
            {"no": 0, "code": CODE_B, "how": "你加的", "colour": "added"},
            {"no": 2, "code": CODE_C, "how": "对图有把握", "colour": "index", "missing": True},
            {"no": 2, "code": None, "how": "模型比图两次一致", "colour": "gap"}]
    assert worker.task_stage.stage_pictures(mine, photos) == {}


def test_both_sides_keep_the_mapping_and_its_words_alike(worker):  # noqa: F811
    """The worker's words are the bot's notice words; the mapping goes to the bot and back (``from_of`` on both sides:
    the same checks, a ``how`` of one short line); an older draft has none."""
    t = worker.task_stage
    assert t.HOW_WORDS == ts.HOW_WORDS and t.COLOUR_WORDS == ts.COLOUR_WORDS
    assert t.PHOTO_FROM == worker.PHOTO_FROM == bot_draft_context.PHOTO_FROM
    good = {CODE_A: {"no": 1, "rel": "inbox/job-5/图片-1.jpg", "sha": SHA[1], "how": HOW},
            CODE_C.lower(): {"no": 0, "rel": "", "sha": "", "how": "她说的款\n，她要齐色"}}
    bad = {"no code!": {"no": 1, "rel": "", "sha": "", "how": "x"}, CODE_B: {"no": 1, "rel": "../etc", "sha": "", "how": "x"},
           CODE_D: {"no": 1, "rel": "", "sha": "", "how": "模型\x00比图"}, "A7269901001C-F": {"no": True, "rel": ""}}
    want = {CODE_A: good[CODE_A], CODE_C: {"no": 0, "rel": "", "sha": "", "how": "她说的款 ，她要齐色"},
            CODE_D: {"no": 1, "rel": "", "sha": "", "how": ""}}
    assert t.from_of({**good, **bad}) == want
    assert bot_draft_context.from_of({**good, **bad}) == want
    assert bot_draft_context.from_of(json.dumps({**good, **bad}, ensure_ascii=False)) == want
    assert t.from_of(None) == bot_draft_context.from_of(None) == bot_draft_context.from_of("[") == {}
    assert ts.Tasks._given_meta({"photo_from": good}) == {"photo_from": bot_draft_context.from_of(good)}
    assert ts.Tasks._given_meta({}) == {} and "photo_from" in ts.Tasks.REFILLED


# ── (A) + (B) end to end: the real case, made small ───────────────────────────────────────────────────────────────

CODE_E = "A7269901001C-F"                          # a third colour of style 1 (made up): the shop sells 3
DY_SKU2C = "3100000000000000207"


def real_case_shop(st):
    c = four_coded()
    c["platforms"]["dy"]["items"][1]["skus"].append({"id": DY_SKU2C, "name": "均码驼色", "price": "220.00", "code": CODE_E})
    (st.workspace / "kb" / "products.json").write_text(json.dumps(c, ensure_ascii=False), encoding="utf-8")
    skus = {"A7269901001": [{"code": CODE_A, "colour": "颜色:米白"}, {"code": CODE_B, "colour": "颜色:咖啡"},
                            {"code": CODE_E, "colour": "颜色:驼色"}],
            "A7269901002": [{"code": CODE_C, "colour": "颜色:粉色"}, {"code": CODE_D, "colour": "颜色:黑色"}]}
    (st.hats.dir / "skus.json").write_text(json.dumps(skus, ensure_ascii=False), encoding="utf-8")


def test_the_real_case_each_style_its_own_picture_the_collages_colours_and_one_line_for_qise(  # noqa: F811
        worker, stage, monkeypatch):
    """Two screenshots of hers, each a collage of ONE style (style 1: 米白 and 咖啡 of the 3 colours the shop sells;
    style 2: 粉色 and 黑色), the index unsure of both, and 「齐色」 said.  The stage decides each by its own picture
    (模型比图); (B) each style in the colours its collage shows, never every colour; the notice's one line 「她说要齐色，
    A7269901001 寄了 2/3 色」.  (A) The gate holds all four, each next to its own picture with how it was chosen; the
    draft keeps the mapping (``photo_from``), the bot's new preview carries it and shows the same; the WeChat numbers
    stay the rows'."""
    st = stage
    from PIL import Image
    real_case_shop(st)
    st.hats.answers(match={"图片-1.jpg": P1, "图片-2.jpg": P2})
    families = {"图片-1.jpg": STYLE_1, "图片-2.jpg": STYLE_2}
    picked: list = []

    def pick(entry, picker, opts, workspace, **kw):
        picked.append(entry["name"])
        return {"picks": [{"family": families[entry["name"]]}] * 2}, ""
    monkeypatch.setattr(worker.draft_context, "pick_picture", pick)
    st.ds.answers.update(spot=SPOT, extract=extract(REC, all_colours=True),
                         grid={"colours": ["米白", "咖啡", "粉色", "黑色"], "grid": True})
    says(st.bot, "老师这两款，全部样品尽量齐色")
    for k, name in enumerate(("图片-1.jpg", "图片-2.jpg")):               # (two screenshots: two pictures' bytes)
        path = Path(str(st.bot.relay._files_dir)) / f"in-{time.time_ns()}-{name}"
        path.parent.mkdir(parents=True, exist_ok=True)
        Image.new("RGB", (80, 80), (200, 100 * k, 50)).save(path, "JPEG")
        st.bot.prm.tasks.heard(st.party, "[图片]", time.time(), chat_id=CREATOR,
                               files=((name, str(path), path.stat().st_size),))
    says(st.bot, RECEIVER_LINE)
    spot_and_prepare(worker, st)
    assert sorted(picked) == ["图片-1.jpg", "图片-2.jpg"]
    assert len(st.ds.of("grid")) == 4                                  # (two questions a picture, 齐色 said)
    [task] = st.bot.prm.store.tasks()
    assert task["state"] == "ready", task["gaps"]
    assert sorted((i["no"], i["code"], i["colour"], i["held"]) for i in task["items"]) == [
        (1, CODE_A, "grid", True), (1, CODE_B, "grid", True), (2, CODE_C, "grid", True), (2, CODE_D, "grid", True)]
    packet = st.bot.prm.store.packet(task["packet_id"])
    lines = packet["meta"]["task"]["lines"]
    qise = [x for x in lines if "齐色" in x or "颜色是照她的图认的" in x]
    assert qise == [f"她说要齐色，A7269901001 寄了 2/3 色：要加颜色回「任务 {task['id']} 加 编码」"]
    # (A) each style next to its own picture, the reason how it was chosen
    pictures = {CODE_A: 1, CODE_B: 1, CODE_C: 2, CODE_D: 2}
    [(rows_, labels)] = hat_runs(st)[-1:]
    assert sorted(code for _, code in rows_) == [CODE_A, CODE_B, CODE_C, CODE_D]
    assert [(name, label) for (name, code), label in zip(rows_, labels)] == [
        (f"图片-{pictures[code]}.jpg", f"扣着：{WHY[pictures[code]]}") for _, code in rows_]
    held = [(rows_, labels)]
    memory = worker.draft_context.load_memory(worker.HOME_DIR, st.party["id"], st.workspace, time.time())
    assert worker.draft_context.candidate_of(CODE_C, memory)["entry"]["name"] == "图片-1.jpg"   # (today's choice)
    job = max(j["id"] for j in st.bot.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == ts.PREPARE_OP)
    sha = {e["name"]: e["sha256"] for e in memory}
    assert packet["meta"]["photo_from"] == {
        code: {"no": n, "rel": f"inbox/job-{job}/图片-{n}.jpg", "sha": sha[f"图片-{n}.jpg"], "how": HOW}
        for n, code in ((1, CODE_A), (1, CODE_B), (2, CODE_C), (2, CODE_D))}
    assert "photo_given" not in packet["meta"]
    # (the WeChat numbers: the held sheet's rows in their order, each with its reason)
    numbers = [(h["code"], h["sheet"], h["row"], h["why"]) for h in bot_draft_context.held_hats(packet)]
    assert numbers == [(code, "held", row, WHY[pictures[code]]) for row, (_, code) in enumerate(rows_, 1)]
    # a new preview the bot starts by itself carries it, and shows the same pictures and the same numbers
    assert st.bot.prm._repreview(packet, time.time())["ok"]
    [again] = [j for j in st.bot.relay.store.list_jobs(limit=50) if job_meta(j).get("op") == "platform_preview"]
    assert job_meta(again)["photo_from"] == packet["meta"]["photo_from"]
    run_one(worker, st.bot, st.s)
    assert hat_runs(st)[-1:] == held
    packet = st.bot.prm.store.packet(packet["id"])
    assert packet["meta"]["photo_from"] and [(h["code"], h["sheet"], h["row"], h["why"])
                                             for h in bot_draft_context.held_hats(packet)] == numbers
    # an older bot (it sends no photo_from with the new preview): today's pictures, the same numbers
    monkeypatch.setattr(bot_draft_context, "from_of", lambda value: {})
    assert st.bot.prm._repreview(packet, time.time())["ok"]
    run_one(worker, st.bot, st.s)
    old_rows, old_labels = hat_runs(st)[-1]
    assert [c for _, c in old_rows] == [c for _, c in rows_] and [name for name, _ in old_rows] == [
        f"图片-{3 - pictures[code]}.jpg" for _, code in rows_]                # (crossed, as before)
    assert [(h["code"], h["row"]) for h in bot_draft_context.held_hats(st.bot.prm.store.packet(packet["id"]))] == [
        (code, row) for code, _, row, _ in numbers]


# ── (B) the colour rule: what her picture shows wins over 齐色 ───────────────────────────────────────────────────

def burst_cat(t):
    return t.Catalog(burst_catalog(), burst_skus(), (KB,))


def prepare(t, photos, *, grid=None, lines=(), **fields):
    """``prepare`` on its own (the extraction stands in; ``grid`` the collage question's answer for each picture name,
    [] when it cannot tell)."""
    real_extract, real_grid = t.extract, t.picture_colours
    t.extract = lambda asker, ls: (extract(REC, **fields), True)
    asked: list = []

    def colours(asker, url, name, options):
        asked.append(url)
        return [c for c in (grid or {}).get(url, []) if c in options]
    t.picture_colours = colours
    try:
        out = t.prepare({"lines": [{"at": 1, "who": "her", "text": RECEIVER_LINE}, *lines], "answered": {},
                         "task": {"id": 7},
                         "deal_accounts": [{"platform": "DY", "account": ACCOUNT, "uid": "", "source": "deal"}]},
                        asker={"host": "h", "model": "m", "key": "k"}, find=lambda s: {"searches": []}, photos=photos,
                        sure=lambda e: bool(e.get("hats")) and not e.get("error") and e.get("sure", True),
                        sure_codes=lambda e: [e["hats"][0]["colours"][0]["codes"][0]], pick=None,
                        picture_url=lambda e: e["name"], cat=burst_cat(t), couriers=["ZTO"])
    finally:
        t.extract, t.picture_colours = real_extract, real_grid
    out["asked"] = asked
    return out


def colours_of(out):
    return [(i["no"], i["code"], i["colour"]) for i in out["items"]]


def test_a_collage_with_qise_sends_the_collages_colours_and_the_bot_says_n_of_m_once(worker):  # noqa: F811
    """Style 1 sells 米白, 咖啡, 黑色; her collage shows 米白 and 咖啡.  「齐色」: the collage's two (before: all three); the
    bot's notice says 2/3 once.  The same with no 齐色.  A one-colour picture with 齐色: its colour.  The screenshot's
    chip with 齐色: the chip's colour."""
    t = worker.task_stage
    collage = [{"name": "a.jpg", "no": 1, "hats": [bhat(1, 1.3, "A", "B")]}]
    out = prepare(t, collage, grid={"a.jpg": ["米白", "咖啡"]}, all_colours=True)
    assert colours_of(out) == [(1, burst_code(1, "A"), "grid"), (1, burst_code(1, "B"), "grid")]
    assert out["asked"] == ["a.jpg"] and out["sold"][BURST_STYLES[1]] == 3
    assert colours_of(prepare(t, collage, grid={"a.jpg": ["米白", "咖啡"]})) == colours_of(out)
    task = {"id": 7, "items": [{**i, "colour_name": ""} for i in out["items"]],
            "fields": {"extracted": {"all_colours": True}, "sold": out["sold"]}}
    assert ts.Tasks._colour_point(None, task) == f"她说要齐色，{BURST_STYLES[1]} 寄了 2/3 色：要加颜色回「任务 7 加 编码」"
    # a picture of one colour (no grid): the index's colour, not every one; its line says so once
    one = prepare(t, collage, grid={}, all_colours=True)
    assert colours_of(one) == [(1, burst_code(1, "A"), "index")]
    task = {"id": 7, "items": one["items"], "fields": {"extracted": {"all_colours": True}, "sold": one["sold"]}}
    assert ts.Tasks._colour_point(None, task) == f"她说要齐色，{BURST_STYLES[1]} 寄了 1/3 色：要加颜色回「任务 7 加 编码」"
    # a shop page's chip (「均码 咖啡」) with 齐色: the chip's colour, no grid asked
    chip = [{"name": "b.jpg", "no": 1, "hats": [bhat(1, 1.3, "A")], "words": "测试贝雷帽 ¥399 / 均码 咖啡"}]
    out = prepare(t, chip, grid={"b.jpg": ["米白", "咖啡"]}, all_colours=True)
    assert colours_of(out) == [(1, burst_code(1, "B"), "chip")] and out["asked"] == []


def test_qise_is_every_colour_only_where_no_picture_goes_and_her_words_still_win(worker):  # noqa: F811
    """齐色 with only a 货盘 number (no picture): every colour the shop sells, as before.  Colours she named in words win
    over the collage and 齐色.  A grid the two answers do not agree on, with 齐色: what it is without 齐色 (the index's
    colour); a picture that tells no colour at all, with 齐色: every colour (what she said), not a question to her."""
    t = worker.task_stage
    out = prepare(t, [], lines=[{"at": 2, "who": "her", "text": "老师要01，齐色"}], all_colours=True,
                  picks_text=[{"ref": "01", "colour": ""}])
    assert colours_of(out) == [(0, burst_code(1, x), "all") for x in "ABC"]
    collage = [{"name": "a.jpg", "no": 1, "hats": [bhat(1, 1.3, "A", "B")]}]
    out = prepare(t, collage, grid={"a.jpg": ["米白", "咖啡"]}, lines=[{"at": 2, "who": "her", "text": "要黑色的"}],
                  all_colours=True, colours=[{"colour": "黑色", "of": ""}])
    assert colours_of(out) == [(1, burst_code(1, "C"), "named")] and out["asked"] == []
    # the grid not decided (the two answers differ: []): as with no 齐色 said
    undecided = prepare(t, collage, grid={"a.jpg": []}, all_colours=True)
    assert colours_of(undecided) == colours_of(prepare(t, collage, grid={"a.jpg": []})) == [
        (1, burst_code(1, "A"), "index")]
    # ... and a picture with no colour of the index's to go by (a style the admin picked for it, the index never ranked
    # it): nothing of the picture tells a colour, 齐色 said: every colour; the same pick for a picture not on this PC too
    bare = [{"name": "c.jpg", "no": 1, "hats": [bhat(2, 1.16, "A"), bhat(3, 1.155, "A")], "sure": False}]
    real = t.extract
    for photos, want in ((bare, [(1, burst_code(1, x), "all") for x in "ABC"]),
                         ([{"name": "", "no": 1, "hats": [], "error": "lost", "lost": True}],
                          [(1, burst_code(1, x), "all") for x in "ABC"])):
        t.extract = lambda asker, ls: (extract(REC, all_colours=True), True)
        try:
            got = t.prepare({"lines": [{"at": 1, "who": "her", "text": RECEIVER_LINE}],
                             "answered": {"styles": {"1": BURST_STYLES[1]}}, "task": {"id": 7},
                             "deal_accounts": [{"platform": "DY", "account": ACCOUNT, "uid": "", "source": "deal"}]},
                            asker={"host": "h", "model": "m", "key": "k"}, find=lambda s: {"searches": []},
                            photos=photos, sure=lambda e: False, sure_codes=lambda e: [], pick=None,
                            picture_url=lambda e: (_ for _ in ()).throw(OSError("undecided")),
                            cat=burst_cat(t), couriers=["ZTO"])
        finally:
            t.extract = real
        assert colours_of(got) == want, photos
    assert t.has_picture({"name": "a.jpg", "hats": []}) and t.has_picture({"name": "a.jpg", "error": "OSError"})
    for none in ({}, None, {"error": "lost"}, {"error": "not fetched"}, {"error": "left out"},
                 {"name": "ours.jpg", "hats": [], "ours": True}):          # (a picture of ours she took: 齐色 as before)
        assert not t.has_picture(none)


def test_the_colour_rule_with_a_picture_in_its_order(worker):  # noqa: F811
    """``colours_for`` itself: with ``pictured`` the picture's chip, grid, index colour win over 齐色; with none of them
    齐色 is every colour (no 齐色: the gap); without a picture 齐色 is every colour (the call without ``pictured`` keeps
    today's answer)."""
    t = worker.task_stage
    cat = burst_cat(t)
    style, a, b, c = BURST_STYLES[1], burst_code(1, "A"), burst_code(1, "B"), burst_code(1, "C")
    assert t.colours_for(style, "dy", [], True, lambda: ["米白", "咖啡"], b, cat, None, [], pictured=True) == (
        [a, b], "grid")
    assert t.colours_for(style, "dy", [], True, lambda: [], b, cat, None, [], pictured=True) == ([b], "index")
    assert t.colours_for(style, "dy", [], True, None, "", cat, None, [], chip="黑色", pictured=True) == ([c], t.CHIP)
    assert t.colours_for(style, "dy", [], True, lambda: [], "", cat, None, [], pictured=True) == ([a, b, c], "all")
    assert t.colours_for(style, "dy", [], False, lambda: [], "", cat, None, [], pictured=True) == ([], "gap")
    assert t.colours_for(style, "dy", ["咖啡"], True, lambda: ["米白"], a, cat, None, [], pictured=True) == ([b], "named")
    assert t.colours_for(style, "dy", [], True, None, "", cat, None, []) == ([a, b, c], "all")
    assert t.colours_for(style, "dy", [], True, lambda: ["米白"], a, cat, None, []) == ([a, b, c], "all")


def test_the_new_steps_run_on_the_macs_python_39(tmp_path):
    """Mac 自带的 Python 3.9 (``-I``: no Pillow there) runs the mapping, its check and the colour rule, and the gate's
    words for a stage hat."""
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, sys, pathlib\n"
        f"spec = importlib.util.spec_from_file_location('t', {str(ROOT / 'tools/claude_relay/task_stage.py')!a})\n"
        "t = importlib.util.module_from_spec(spec); spec.loader.exec_module(t)\n"
        f"spec = importlib.util.spec_from_file_location('d', {str(ROOT / 'tools/claude_relay/draft_context.py')!a})\n"
        "d = importlib.util.module_from_spec(spec); sys.modules['d'] = d; spec.loader.exec_module(d)\n"
        "photos = [{'no': 2, 'name': 'b.jpg', 'rel': 'inbox/job-1/b.jpg', 'sha256': '22' * 32, 'hats': []}]\n"
        "items = [{'no': 2, 'code': 'A7269901002A-F', 'how': '模型比图两次一致', 'colour': 'grid', 'picture': 'b.jpg'}]\n"
        "m = t.stage_pictures(items, photos)\n"
        "assert m == {'A7269901002A-F': {'no': 2, 'rel': 'inbox/job-1/b.jpg', 'sha': '22' * 32,\n"
        "                                 'how': '模型比图，拼图上的颜色'}}, m\n"
        "assert t.from_of(m) == m and t.has_picture(photos[0]) and not t.has_picture({})\n"
        f"cat = t.Catalog({burst_catalog()!a}, {burst_skus()!a}, ())\n"
        f"assert t.colours_for({BURST_STYLES[1]!a}, 'dy', [], True, lambda: [], {burst_code(1, 'B')!a}, cat, None, [],\n"
        f"                     pictured=True) == ([{burst_code(1, 'B')!a}], 'index')\n"
        "c = d._stage_candidate(m['A7269901002A-F'], photos, pathlib.Path('.'))\n"
        "assert c['entry'] is photos[0] and 'given' not in c\n"
        "print('ok', d._stage_words(c['stage']))\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path)}
    got = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert got.returncode == 0, got.stderr
    assert got.stdout.strip() == "ok 第 2 张图，模型比图，拼图上的颜色，要你看一眼"

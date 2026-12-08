"""「做事」: pictures that are no hat of hers, the worker's side (2026-12-03; tools/claude_relay/task_stage.py ``prepare``).

The real case (a boss-made group, PRM_TASKS on, PRM_PICTURE_TEXT on): she answered our 货盘 picture with a phone screenshot
of it, two cells circled; she sent a screenshot of the 独享款 (the hat index never returns it) and got three look-alikes;
her 抖音 settings screenshot (her UID) got pillbox hats; our operator's own listing picture, which she answered quoting it
「这款也可以」, was never counted, and her picture we refused quoting it 「这款这期安排不了哈」 was.  Here ``prepare`` runs on
its own (as tests/test_prm_tasks_worker.py's ``_prepare_alone``), the words the bot read off each picture given as its
``words``.  Every name, code, id and line here is made up.

What these cannot prove: the PC's OCR of a real 货盘 screenshot (whether it reads the cells' numbers and names), where her
red circles are (not read: the notice lists the numbers the screenshot shows and the admin answers which).
"""

import subprocess

from test_prm_worker import worker  # noqa: F401
from test_prm_platform_worker import node  # noqa: F401
from test_prm_tasks_worker import (BURST_STYLES, REC, RECEIVER_LINE, bhat, burst_catalog, burst_code, burst_skus,  # noqa: F401
                                   deepseek, extract, hats, stage, workspace)

ACCOUNT = "test_daren_01"
OTHER = "someone_else_01"                          # the creator the 独享款 is kept for (not her)
NOTE = "12-03 老板：暂时独享"
SHORT = {1: "贝雷帽", 2: "药盒帽", 3: "八角帽", 4: "毛线帽", 5: "渔夫帽", 6: "鸭舌帽", 7: "报童帽"}
KB = "".join(f"### 3.{n} {SHORT[n]}\n抖店商品 `30000000000000002{n:02d}`\n\n" for n in SHORT) + (
    "**货盘（11-16 版）的序号：**说明\n\n" + "".join(f"| {n:02d} | 3.{n} | {SHORT[n]} |\n" for n in SHORT if n != 6)
    + "\n")
HUOPAN_WORDS = "01 贝雷帽 ¥399 / 02 药盒帽 ¥260 / 03 八角帽 ¥270 / 04 毛线帽 ¥199 / 05 渔夫帽"
RESERVED_WORDS = "测试鸭舌帽 / ¥239 / 已售 1万+ / 均码 灰色"
ACCOUNT_WORDS = "设置 / 账号与安全 / 抖音号：test_x_99 / UID：5100000000001234 / 退出登录"


def catalogue(worker, extra=()):  # noqa: F811
    cat = burst_catalog()
    cat["platforms"]["dy"]["items"] += list(extra)
    return worker.task_stage.Catalog(cat, burst_skus(), (KB,))


def kept(worker):  # noqa: F811
    """The worker's checker of a 独享款: style 6 (测试鸭舌帽) kept for another creator."""
    cfg = {"reserved": worker.platforms.reserved_of([{"codes": [BURST_STYLES[6]], "only": [OTHER], "note": NOTE}])[0]}
    return lambda code, style, item_id, ids: worker.platforms.reserved_hat(cfg, code=code, style=style,
                                                                           item_id=item_id, ids=ids)


def run(worker, photos, lines=(), *, answered=None, reserved=None, pick=None, cat=None, sure=None, **fields):  # noqa: F811
    t = worker.task_stage
    real = t.extract
    t.extract = lambda asker, ls: (extract(REC, **fields), True)
    try:
        return t.prepare({"lines": [{"at": 1, "who": "her", "text": RECEIVER_LINE}, *lines],
                          "answered": answered or {}, "task": {"id": 7},
                          "deal_accounts": [{"platform": "DY", "account": ACCOUNT, "uid": "", "source": "deal"}]},
                         asker={"host": "h", "model": "m", "key": "k"}, find=lambda s: {"searches": []}, photos=photos,
                         sure=sure or (lambda e: bool(e.get("hats")) and not e.get("error") and e.get("sure", True)),
                         sure_codes=lambda e: [e["hats"][0]["colours"][0]["codes"][0]], pick=pick, picture_url=None,
                         cat=cat or catalogue(worker), couriers=["ZTO"],
                         **({"reserved": reserved} if reserved is not None else {}))
    finally:
        t.extract = real


def notes_of(out) -> dict:
    return {p["no"]: (p["text"], p["kept"]) for p in out.get("picture_notes") or []}


# ── the words read off a picture ──────────────────────────────────────────────────────────────────────────────

def test_what_a_pictures_words_say_it_is(worker):  # noqa: F811
    t = worker.task_stage
    cat = catalogue(worker)
    assert t.huopan_shot(HUOPAN_WORDS, cat) == ["01", "02", "03", "04", "05"]
    assert t.huopan_shot("01 贝雷帽 02 药盒帽", cat) == ["01", "02"]            # (two labels: a number, its name)
    assert t.huopan_shot("01 贝雷帽 / 药盒帽", cat) == ["01", "02"]             # (a label and another name)
    assert t.huopan_shot("贝雷帽 药盒帽 八角帽", cat) == ["01", "02", "03"]     # (three names, no listing's price)
    # (numbers by a price, a count, a size are no labels; review 2026-12-03)
    assert t.huopan_shot("01 贝雷帽 02 药盒帽 满30减10 已售 03 2件 05cm", cat) == ["01", "02"]
    for other in ("", "¥399 / 测试贝雷帽 / 均码 白色", "12:30 / 85% / 贝雷帽", "01 03 07", "01 03",
                  "¥199 / 已售 12 / 13 14 15", "贝雷帽 药盒帽", "贝雷帽 药盒帽 八角帽 ¥399",
                  # (our own listing's screenshot, the review's: one title, a price, 满30减10, 已售 23)
                  "ACE7CN 英伦复古羊毛飞碟贝雷帽女秋冬 ¥399 满30减10 已售 23", "01 贝雷帽 ¥399 满30减10 已售 02",
                  ACCOUNT_WORDS, RESERVED_WORDS):
        assert t.huopan_shot(other, cat) == [], other
    assert t.huopan_shot(HUOPAN_WORDS, t.Catalog(burst_catalog(), burst_skus(), ())) == []   # (no 货盘 table: never)
    assert t.account_shot(ACCOUNT_WORDS) == [("douyin", "test_x_99"), ("uid", "5100000000001234")]
    assert t.account_shot("小红书号：abc12345 / 编辑资料") == [("xhs", "abc12345")]
    for other in ("", "¥239 / 抖音号：test_x_99", "测试贝雷帽 / 均码 白色", "手机号 13812345678"):
        assert t.account_shot(other) == [], other
    assert t.ids_said(t.account_shot(ACCOUNT_WORDS)) == "抖音号 …x_99、UID …1234"
    for said, verdict in (("这款也可以", "yes"), ("可以", "yes"), ("要这个", "yes"), ("这款这期安排不了哈", "no"),
                          ("不可以哦", "no"), ("这个多少钱", ""), ("〔她那边的人〕好的\n（她引用了一张我方发的图片）", "yes"),
                          ("[图片]（图里的字：可以）", ""), ("不要", "no"), ("这款不要了", "no"), ("算了", "no"),
                          ("这期安排不了", "no"), ("好的", "yes"), ("收到", "yes"), ("行", "yes"),
                          # (the review 2026-12-03: questions, weak words not alone, remarks after the main word)
                          ("这款也可以吗？", ""), ("这顶有黑色吗", ""), ("这款行吗", ""), ("好的收到", ""),
                          ("好的我看看", ""), ("这款可以，不要白色", "yes"), ("可以不要", ""),
                          ("这款没问题，不用担心", "yes"), ("可以的，下次直播用", "yes"), ("这款可以的 白色没有了", "yes"),
                          ("算了还是要这个吧", ""), ("要不要这个", ""), ("这款可以\n不要了", "yes")):
        assert t.said_verdict(said) == verdict, said


def test_a_reserved_listings_screenshot_is_known_by_its_title_and_a_near_tie_is_not(worker):  # noqa: F811
    t = worker.task_stage
    cat = catalogue(worker)
    keep, others = t.reserved_listings(cat, kept(worker), [ACCOUNT])
    assert [k["title"] for k in keep] == ["测试鸭舌帽"] and len(others) == 6
    line = f"{BURST_STYLES[6]} 是独享款（{NOTE}），不能寄给她"
    assert t.reserved_shot(RESERVED_WORDS, keep, others) == line
    assert t.reserved_shot("测试鸭舌帽", keep, others) == line                   # (the whole title, no price)
    assert t.reserved_shot("测试贝雷帽 / ¥399", keep, others) == ""
    assert t.reserved_shot("", keep, others) == "" and t.reserved_shot(RESERVED_WORDS, [], others) == ""
    # another listing whose title is as close: no proof
    twin = {"id": "3000000000000000299", "title": "测试鸭舌帽 新款", "price": "259.00",
            "skus": [{"id": "3100000000000000999", "code": "A7269902099A-F", "name": "均码灰色", "price": "259.00"}]}
    keep, others = t.reserved_listings(catalogue(worker, [twin]), kept(worker), [ACCOUNT])
    assert t.reserved_shot("测试鸭舌帽 新款", keep, others) == ""
    # she is the creator it is kept for: none
    assert t.reserved_listings(cat, kept(worker), [OTHER])[0] == []
    assert t.reserved_listings(cat, None, [ACCOUNT]) == ([], [])


# ── prepare ───────────────────────────────────────────────────────────────────────────────────────────────────

def test_our_huopan_screenshot_is_no_hat_and_asks_which_numbers_she_circled(worker):  # noqa: F811
    hats_ = [bhat(2, 1.16, "A"), bhat(1, 1.155, "A")]
    out = run(worker, [{"name": "图片-1.jpg", "no": 1, "hats": hats_, "words": HUOPAN_WORDS},
                       {"name": "图片-2.jpg", "no": 2, "hats": [bhat(5, 1.3, "A")]}],
              [{"at": 2, "who": "her", "text": "这两个款"}])
    assert [(i["no"], i["code"]) for i in out["items"]] == [(2, burst_code(5, "A"))]      # (picture 2: as ever)
    [u] = out["unresolved"]
    assert u == {"no": 1, "picture": "图片-1.jpg", "top": [], "why": worker.task_stage.HUOPAN_WHY,
                 "huopan": [{"no": "01", "name": "贝雷帽"}, {"no": "02", "name": "药盒帽"},
                            {"no": "03", "name": "八角帽"}, {"no": "04", "name": "毛线帽"},
                            {"no": "05", "name": "渔夫帽"}]}
    assert out["gaps"] == ["pictures"] and out["action"] is None


def test_her_numbers_or_the_admins_settle_the_huopan_screenshot(worker):  # noqa: F811
    t = worker.task_stage
    photos = [{"name": "图片-1.jpg", "no": 1, "hats": [bhat(2, 1.16, "A")], "words": HUOPAN_WORDS}]
    typed = run(worker, photos, [{"at": 2, "who": "her", "text": "要01和04，黑色"}],
                picks_text=[{"ref": "01", "colour": ""}, {"ref": "04", "colour": ""}],
                colours=[{"colour": "黑色", "of": ""}])
    assert [(i["no"], i["code"], i["how"]) for i in typed["items"]] == [
        (0, burst_code(1, "C"), "货盘序号或款名"), (0, burst_code(4, "A"), "货盘序号或款名")]
    assert typed["unresolved"] == [] and notes_of(typed) == {1: (t.HUOPAN_BY_HER.format(refs="01、04"), True)}
    admin = run(worker, photos, [{"at": 2, "who": "her", "text": "这两个款，黑色"}], answered={"huopan": ["01", "04"]},
                colours=[{"colour": "黑色", "of": ""}])
    assert [(i["no"], i["code"], i["how"], i["colour"]) for i in admin["items"]] == [
        (1, burst_code(1, "C"), t.PICK_HOW, "named"), (1, burst_code(4, "A"), t.PICK_HOW, "named")]
    assert admin["unresolved"] == [] and notes_of(admin) == {1: (t.HUOPAN_BY_ADMIN.format(nos="01、04"), True)}
    assert not any("她的图上看不出来" in n for n in admin["notes"])
    # no colour said: the colour question, as for any style she named in words
    plain = run(worker, photos, answered={"huopan": ["04", "06"]})
    assert [(i["code"], i["colour"]) for i in plain["items"]] == [(None, "gap")]
    assert "货盘上没有 06" in plain["notes"] and "colour" in plain["gaps"]


def test_a_reserved_screenshot_is_said_never_replaced_and_never_a_candidate(worker):  # noqa: F811
    t = worker.task_stage
    seen = []

    def pick(entry):
        seen.append([h["family"] for h in entry["hats"]])
        return {"picks": [{"family": entry["hats"][0]["family"]}] * 2}, ""

    line = f"{BURST_STYLES[6]} 是独享款（{NOTE}），不能寄给她"
    look_alikes = [bhat(5, 1.16, "A"), bhat(2, 1.15, "A"), bhat(3, 1.14, "B")]
    out = run(worker, [{"name": "图片-1.jpg", "no": 1, "hats": look_alikes, "words": RESERVED_WORDS, "sure": False},
                       {"name": "图片-2.jpg", "no": 2, "hats": [bhat(1, 1.17, "A"), bhat(6, 1.16, "A"),
                                                                 bhat(2, 1.15, "A")], "sure": False},
                       # (a photo of the 独享款 itself: the index's best candidate, nothing offered in its place, 12-03)
                       {"name": "图片-3.jpg", "no": 3, "hats": [bhat(6, 1.17, "A"), bhat(5, 1.16, "A"),
                                                                 bhat(2, 1.15, "A")], "sure": False}],
              reserved=kept(worker), pick=pick)
    assert notes_of(out) == {1: (t.RESERVED_SHOT.format(line=line), False),
                             3: (t.RESERVED_LIKE.format(line=line), False)}
    assert out["caution"] == line                                       # (the draft's 要注意 says it, once)
    # (picture 2: style 6 is never a candidate: the model compares the two others only; picture 3 never compared)
    assert seen == [[bhat(1, 1.17, "A")["family"], bhat(2, 1.15, "A")["family"]]]
    assert [(i["no"], i["style"], i["how"]) for i in out["items"]] == [(2, BURST_STYLES[1], "模型比图两次一致")]
    assert all(i["style"] != BURST_STYLES[6] for i in out["items"])
    assert all(x["style"] != BURST_STYLES[6] for u in out["unresolved"] for x in u["top"])
    assert not {1, 3} & {u["no"] for u in out["unresolved"]} and not {1, 3} & {i["no"] for i in out["items"]}
    # nothing reserved here: the screenshot is a picture as ever (its look-alikes asked about)
    before = run(worker, [{"name": "图片-1.jpg", "no": 1, "hats": look_alikes, "words": RESERVED_WORDS, "sure": False}])
    assert "picture_notes" not in before and [u["no"] for u in before["unresolved"]] == [1]


def test_her_account_screenshot_is_no_hat(worker):  # noqa: F811
    t = worker.task_stage
    out = run(worker, [{"name": "图片-1.jpg", "no": 1, "hats": [bhat(2, 1.16, "A")], "words": ACCOUNT_WORDS},
                       {"name": "图片-2.jpg", "no": 2, "hats": [bhat(5, 1.3, "A")]}],
              [{"at": 2, "who": "her", "text": f"[图片]（图里的字：{ACCOUNT_WORDS}）"}])
    assert notes_of(out) == {1: (t.ACCOUNT_SHOT.format(ids="抖音号 …x_99、UID …1234"), False)}
    assert [(i["no"], i["code"]) for i in out["items"]] == [(2, burst_code(5, "A"))] and out["unresolved"] == []
    assert "5100000000001234" not in str(out["picture_notes"]) and "test_x_99" not in str(out["picture_notes"])


def test_our_picture_she_took_is_a_hat_and_the_ones_she_did_not_are_said(worker):  # noqa: F811
    t = worker.task_stage
    ours = {"name": "图片-2.jpg", "no": 2, "ours": True, "hats": [bhat(4, 1.3, "B")]}
    took = run(worker, [{"name": "图片-1.jpg", "no": 1, "hats": [bhat(5, 1.3, "A")]}, ours],
               [{"at": 2, "who": "us", "text": "老师您看这款可以吗", "files": 1},
                {"at": 3, "who": "her", "text": "这款也可以\n（她引用了一张我方发的图片）", "quotes": [2]}])
    assert [(i["no"], i["code"], i.get("ours")) for i in took["items"]] == [
        (1, burst_code(5, "A"), None), (2, burst_code(4, "B"), True)]
    assert notes_of(took) == {2: (t.OURS_TAKEN.format(said="这款也可以"), True)}
    no = run(worker, [ours], [{"at": 3, "who": "her", "text": "这款不要了", "quotes": [2]}])
    assert no["items"] == [] and notes_of(no) == {2: (t.OURS_REFUSED.format(said="这款不要了"), False)}
    unsaid = run(worker, [ours], [{"at": 3, "who": "her_side", "text": "这个多少钱", "quotes": [2]}])
    assert unsaid["items"] == [] and notes_of(unsaid) == {2: (t.OURS_UNSAID.format(task=7, no=2), False)}
    # her last word counts; ours never does for our own picture
    later = run(worker, [ours], [{"at": 3, "who": "her", "text": "这款不要", "quotes": [2]},
                                 {"at": 4, "who": "us", "text": "好的", "quotes": [2]},
                                 {"at": 5, "who": "her", "text": "算了还是要这个吧", "quotes": [2]}])
    assert notes_of(later)[2][1] is False                               # (「算了」 is a refusal word: never a guess)


def test_her_picture_we_refused_quoting_it_is_not_sent(worker):  # noqa: F811
    t = worker.task_stage
    line = f"{BURST_STYLES[6]} 是独享款（{NOTE}），不能寄给她"
    photos = [{"name": "图片-1.jpg", "no": 1, "hats": [bhat(5, 1.3, "A")]},
              {"name": "图片-2.jpg", "no": 2, "hats": [bhat(1, 1.3, "A")], "words": RESERVED_WORDS}]
    out = run(worker, photos, [{"at": 3, "who": "us", "text": "这款这期安排不了哈", "quotes": [2]}],
              reserved=kept(worker))
    assert [i["no"] for i in out["items"]] == [1]
    assert notes_of(out) == {2: (t.WE_REFUSED.format(said="这款这期安排不了哈") + f"（{line}）", False)}
    assert out["caution"] == line
    # a quote of ours that is no refusal changes nothing
    asked = run(worker, photos, [{"at": 3, "who": "us", "text": "这款是黑色吗", "quotes": [2]}])
    assert sorted(i["no"] for i in asked["items"]) == [1, 2] and "picture_notes" not in asked


def test_the_real_case_end_to_end_of_prepare(worker):  # noqa: F811
    """The 12-03 timeline: 1 our 货盘 screenshot (no numbers typed), 2 the 独享款's listing screenshot (refused by us
    quoting it), 3 our listing picture she took quoting it, 4 her 抖音 settings screenshot."""
    t = worker.task_stage
    line = f"{BURST_STYLES[6]} 是独享款（{NOTE}），不能寄给她"
    photos = [{"name": "图片-1.jpg", "no": 1, "hats": [bhat(2, 1.16, "A"), bhat(3, 1.15, "A")], "words": HUOPAN_WORDS,
               "sure": False},
              {"name": "图片-2.jpg", "no": 2, "hats": [bhat(5, 1.16, "A"), bhat(3, 1.15, "B")], "words": RESERVED_WORDS,
               "sure": False},
              {"name": "图片-3.jpg", "no": 3, "ours": True, "hats": [bhat(7, 1.3, "B")]},
              {"name": "图片-4.jpg", "no": 4, "hats": [bhat(2, 1.16, "A"), bhat(2, 1.15, "B")], "words": ACCOUNT_WORDS,
               "sure": False}]
    lines = [{"at": 2, "who": "her", "text": "这两个款"},
             {"at": 3, "who": "her", "text": "这个款还有类似的吗"},
             {"at": 4, "who": "us", "text": "老师您看这款可以吗", "files": 1},
             {"at": 5, "who": "us", "text": "这款这期安排不了哈", "quotes": [2]},
             {"at": 6, "who": "her", "text": "这款也可以", "quotes": [3]},
             {"at": 7, "who": "her", "text": f"[图片]（图里的字：{ACCOUNT_WORDS}）"}]
    out = run(worker, photos, lines, reserved=kept(worker), pick=lambda e: (None, "没有模型比图"))
    assert [(i["no"], i["code"], i.get("ours")) for i in out["items"]] == [(3, burst_code(7, "B"), True)]
    assert [(u["no"], u["why"]) for u in out["unresolved"]] == [(1, t.HUOPAN_WHY)]
    assert notes_of(out) == {2: (t.WE_REFUSED.format(said="这款这期安排不了哈") + f"（{line}）", False),
                             4: (t.ACCOUNT_SHOT.format(ids="抖音号 …x_99、UID …1234"), False),
                             3: (t.OURS_TAKEN.format(said="这款也可以"), True)}
    assert out["gaps"] == ["pictures"] and out["caution"] == line
    # the admin answers the 货盘 numbers: nothing is asked any more
    done = run(worker, photos, lines, reserved=kept(worker), answered={"huopan": ["01", "04"]},
               colours=[{"colour": "黑色", "of": ""}])
    assert sorted(i["code"] for i in done["items"]) == sorted([burst_code(7, "B"), burst_code(1, "C"),
                                                              burst_code(4, "A")])
    assert done["unresolved"] == [] and done["gaps"] == [] and done["action"] is not None
    assert all(i["style"] != BURST_STYLES[6] for i in done["items"])


def test_the_picture_table_carries_ours_and_the_huopan_mark(worker):  # noqa: F811
    t = worker.task_stage
    rels = ["inbox/job-1/a.jpg", "inbox/job-1/b.jpg"]
    table = [{"no": 1, "line": 0, "file": 0}, {"no": 2, "line": 1, "file": 1, "ours": True, "huopan": True},
             {"no": 3, "line": 1, "lost": True, "ours": True}]
    lines = [{"who": "her", "text": "[图片]", "files": 1}, {"who": "us", "text": "[图片]", "files": 1}]
    assert t.picture_places(rels, lines, table) == {rels[0]: {"no": 1, "words": ""},
                                                     rels[1]: {"no": 2, "words": "", "ours": True, "huopan": True}}
    assert t.absent_pictures(table, 7, 2)[0]["ours"] is True


def test_the_new_steps_run_on_the_macs_python_39(tmp_path):
    """Mac 自带的 Python 3.9 (``-I``) runs the new steps (as test_prm_tasks_worker's smoke)."""
    import shutil
    py = "/usr/bin/python3"
    if not shutil.which(py):
        return
    from pathlib import Path
    root = Path(__file__).resolve().parents[1]
    code = (
        "import sys; sys.path.insert(0, %r); import task_stage as t\n"
        "cat = t.Catalog({'platforms': {}}, None, (%r,))\n"
        "assert t.account_shot('抖音号：test_x_99 / UID：5100000000001234') == [('douyin', 'test_x_99'), "
        "('uid', '5100000000001234')]\n"
        "assert t.said_verdict('这款这期安排不了哈') == 'no' and t.said_verdict('这款也可以') == 'yes'\n"
        "assert t.quote_verdicts([{'who': 'her', 'text': '可以', 'quotes': [2]}]) == {2: [('her', 'yes', '可以')]}\n"
        "assert t.reserved_shot('x', [], []) == ''\n"
        "print('ok')\n") % (str(root / "tools" / "claude_relay"), KB)
    got = subprocess.run([py, "-I", "-c", code], capture_output=True, text=True, timeout=60)
    assert got.returncode == 0 and got.stdout.strip() == "ok", got.stderr


# ── end to end: the real worker (test_prm_tasks_worker's stage: a fake DeepSeek, the fake hat_match.py, fake `node`) ──

def test_her_account_screenshot_never_reaches_the_hat_index_and_her_order_is_built(worker, stage):  # noqa: F811
    import json
    import time
    from pathlib import Path
    from test_prm_tasks_worker import SPOT, run as run_job, settle, tasks_jobs
    from test_prm_draft_context_worker import CODE_A, CODE_B, STYLE_1, hat
    from src.prm import tasks as ts
    st = stage
    st.hats.answers(match={"图片-1.jpg": [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0), ("咖啡", CODE_B, 12.0))],
                           "图片-2.jpg": [hat(STYLE_1, "测试药盒帽", 1.05, ("咖啡", CODE_B, 9.0))]})
    st.ds.answers.update(spot={"tasks": [{"kind": "sample_order", "who": "她", "asked": "要寄样", "quote": "寄这顶"}]},
                         extract=extract(REC))
    party = st.bot.prm.store.party_by_wxid(worker_creator())
    for name, words in (("图片-1.jpg", ""), ("图片-2.jpg", ACCOUNT_WORDS)):
        path = Path(str(st.bot.relay._files_dir)) / f"in-{time.time_ns()}-{name}"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"\xff\xd8\xff a picture " + name.encode())
        st.bot.prm.tasks.heard(party, "[图片]" + (f"（图里的字：{words}）" if words else ""), time.time(),
                               chat_id=worker_creator(), files=((name, str(path), path.stat().st_size),))
    st.bot.prm.handle({"message_id": f"m{time.time_ns()}", "chat_id": worker_creator(), "sender_id": worker_creator(),
                       "sender_name": "小美", "content": RECEIVER_LINE, "msg_type": 1, "is_group": False,
                       "timestamp": time.time()})
    settle(st.bot)
    run_job(worker, st)                                  # (the spot)
    settle(st.bot)
    run_job(worker, st)                                  # (the preparation)
    prep = [j for j in tasks_jobs(st.bot) if j["meta"]["op"] == ts.PREPARE_OP]
    assert prep and prep[-1]["status"] == "done", prep
    calls = [json.loads(x) for x in (st.hats.dir / "calls.jsonl").read_text(encoding="utf-8").splitlines()]
    matched = [Path(p).name for c in calls if c["args"][0] == "match" for p in c["args"][1:c["args"].index("--top")]]
    assert matched and all(n.endswith("图片-1.jpg") for n in matched)          # (the screenshot: never the index's)
    [task] = st.bot.prm.store.tasks()
    assert [i["code"] for i in task["items"]] == [CODE_A]
    said = task["fields"]["pictures_said"]
    assert said == [{"no": 2, "text": worker.task_stage.ACCOUNT_SHOT.format(ids="抖音号 …x_99、UID …1234"),
                     "kept": False}]


def worker_creator():
    from test_prm_worker import CREATOR
    return CREATOR


def test_only_her_numbers_of_that_huopan_settle_it_and_a_reserved_number_is_never_offered(worker):  # noqa: F811
    """Review 2026-12-03 #5 / #7: her typed pick that is no number or short name of what the 货盘 screenshot shows (a
    code, another number) leaves it asked about; the 独享款's 货盘 number is never in the question."""
    t = worker.task_stage
    kb6 = KB.replace("| 05 | 3.5 | 渔夫帽 |\n", "| 05 | 3.5 | 渔夫帽 |\n| 06 | 3.6 | 鸭舌帽 |\n")
    cat = worker.task_stage.Catalog(burst_catalog(), burst_skus(), (kb6,))
    words = "05 渔夫帽 ¥220 / 06 鸭舌帽 ¥239 / 07 报童帽 ¥172"
    photos = [{"name": "图片-1.jpg", "no": 1, "hats": [bhat(2, 1.16, "A")], "words": words}]
    other = run(worker, photos, [{"at": 2, "who": "her", "text": "要01，还有这个"}], cat=cat,
                picks_text=[{"ref": "01", "colour": ""}])
    assert [u["no"] for u in other["unresolved"]] == [1] and [i["style"] for i in other["items"]] == [BURST_STYLES[1]]
    code = run(worker, photos, [{"at": 2, "who": "her", "text": f"要 {burst_code(5, 'A')}"}], cat=cat,
               picks_text=[{"ref": burst_code(5, "A"), "colour": ""}])
    assert [u["no"] for u in code["unresolved"]] == [1]
    mine = run(worker, photos, [{"at": 2, "who": "her", "text": "要07"}], cat=cat, picks_text=[{"ref": "07", "colour": ""}])
    assert mine["unresolved"] == [] and notes_of(mine) == {1: (t.HUOPAN_BY_HER.format(refs="07"), True)}
    asked = run(worker, photos, cat=cat, reserved=kept(worker))
    [u] = asked["unresolved"]
    assert [h["no"] for h in u["huopan"]] == ["05", "07"]                  # (06, the 独享款: never offered)


def test_ours_go_to_the_index_only_when_she_took_them_the_kb_huopan_never_and_none_is_remembered(worker, stage):  # noqa: F811
    """Review 2026-12-03 #6 / #10, the real worker: a picture of ours she quoted 「这款不要」 never reaches the hat index;
    the one she took does and is in the order; our 货盘 picture (the kb's file under assets/货盘/) she quoted 「这两个款」
    is our 货盘 (asked by its numbers), never matched; none of ours stays in her photo memory."""
    import json
    import time
    from pathlib import Path
    from test_prm_tasks_worker import STYLE_2, run as run_job, settle, tasks_jobs
    from test_prm_draft_context_worker import CODE_A, CODE_C, STYLE_1, hat
    from src.prm import tasks as ts
    st = stage
    st.bot.prm._own_wxid = lambda: "wxid_bot"
    (st.workspace / "kb" / "products.md").write_text(KB, encoding="utf-8")
    huopan = st.workspace / "assets" / "货盘" / "测试秋冬货盘.jpg"
    huopan.parent.mkdir(parents=True, exist_ok=True)
    huopan.write_bytes(b"\xff\xd8\xff the huopan")
    st.hats.answers(match={"图片-1.jpg": [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0))],
                           "我们的-2.jpg": [hat(STYLE_2, "测试药盒帽二", 1.25, ("粉色", CODE_C, 2.0))]})
    st.ds.answers.update(spot={"tasks": [{"kind": "sample_order", "who": "她", "asked": "要寄样", "quote": "寄"}]},
                         extract=extract(REC))
    party = st.bot.prm.store.party_by_wxid(worker_creator())
    folder = Path(str(st.bot.relay._files_dir)) / "in"
    folder.mkdir(parents=True, exist_ok=True)
    now = time.time()

    def picture(name, body, *, ours=False, sid=""):
        path = folder / name
        path.write_bytes(body)
        st.bot.prm.tasks.heard(party, "[图片]", now, chat_id=worker_creator(), ours=ours,
                               files=((name, str(path), path.stat().st_size),),
                               msg={"message_id": f"m-{name}", "msg_type": 3, "server_id": sid})

    def quoting(text, sid):
        st.bot.prm.tasks.heard(party, text, now, chat_id=worker_creator(),
                               msg={"message_id": f"q-{sid}", "msg_type": 1, "content": text, "quoted_server_id": sid,
                                    "quoted_type": "3", "quoted_content": "<msg><img/></msg>",
                                    "quoted_sender_id": "wxid_bot"})

    picture("图片-1.jpg", b"\xff\xd8\xff hers")
    picture("我们的-2.jpg", b"\xff\xd8\xff ours taken", ours=True, sid="s-2")
    picture("我们的-3.jpg", b"\xff\xd8\xff ours refused", ours=True, sid="s-3")
    picture("测试秋冬货盘.jpg", huopan.read_bytes(), ours=True, sid="s-4")
    quoting("这款也可以", "s-2")
    quoting("这款不要", "s-3")
    quoting("这两个款", "s-4")
    st.bot.prm.handle({"message_id": f"m{time.time_ns()}", "chat_id": worker_creator(), "sender_id": worker_creator(),
                       "sender_name": "小美", "content": RECEIVER_LINE, "msg_type": 1, "is_group": False,
                       "timestamp": now})
    settle(st.bot)
    run_job(worker, st)                                  # (the spot)
    settle(st.bot)
    run_job(worker, st)                                  # (the preparation)
    prep = [j for j in tasks_jobs(st.bot) if j["meta"]["op"] == ts.PREPARE_OP]
    assert prep and prep[-1]["status"] == "done", prep
    calls = [json.loads(x) for x in (st.hats.dir / "calls.jsonl").read_text(encoding="utf-8").splitlines()]
    matched = {Path(p).name
               for c in calls if c["args"][0] == "match" for p in c["args"][1:c["args"].index("--top")]}
    assert any(n.endswith("图片-1.jpg") for n in matched) and any(n.endswith("我们的-2.jpg") for n in matched)
    assert not any(n.endswith("我们的-3.jpg") or n.endswith("货盘.jpg") for n in matched)
    [task] = st.bot.prm.store.tasks()
    assert sorted(i["code"] for i in task["items"]) == sorted([CODE_A, CODE_C])
    said = {p["no"]: p["text"] for p in task["fields"]["pictures_said"]}
    assert said[3] == worker.task_stage.OURS_REFUSED.format(said="这款不要")
    assert [u["no"] for u in task["fields"]["unresolved"]] == [4]
    memory = worker.draft_context.folder(worker.HOME_DIR) / "photos" / f"party-{party['id']}.json"
    remembered = json.loads(memory.read_text(encoding="utf-8"))["photos"] if memory.exists() else []
    assert [Path(e["rel"]).name for e in remembered] == ["图片-1.jpg"]

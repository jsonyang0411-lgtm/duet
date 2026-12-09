"""The approval of a deck proposal: exactly the writes the card showed, in order, each read back; the template never written; a page
that changed since the preview is never written; a write that cannot be read back stops everything; nothing is retried.

The only door is ``Proposals.operator_line`` with the operator's own line, as in every kind."""

import json

import pytest

from agent_deck_support import (FILE, LINK, DeckEnv, allowlist_guard, env, our_fills, other_page, png, shape,  # noqa: F401
                                template_page)
from agent_deck_support import utf16
from src.agent import slides

DUP = {"duplicate_template": True}
READ_BACK = ["slide_get_text", "slide_insert_text", "slide_delete_text", "slide_get_text"]


def w(name, **args):
    return name, {"file_id": FILE, **args}


def box(env, page, sid):
    return env.fake.text_of(page, sid).rstrip("\r")


def proposed(env, page=2, fills=None, **more):
    out = env.fill(page, fills if fills is not None else our_fills(), **more)
    assert not out.error, out.text
    assert env.fake.writes() == []
    return out


def test_a_template_page_is_duplicated_and_the_copy_is_filled_box_by_box_with_every_write_read_back(env):
    proposed(env, 2, **DUP)
    done = env.approve()
    assert env.state() == "done", done.text
    assert env.fake.writes() == [
        w("slide_duplicate_slide", page_indexes=[1]),
        w("slide_insert_text", page_index=2, shape_id="t-brand", index=0, text="ACE7CN"),
        w("slide_delete_text", page_index=2, shape_id="t-brand", index=6, count=len("【品牌名】")),
        w("slide_insert_text", page_index=2, shape_id="t-name", index=0, text="测试贝雷帽"),
        w("slide_delete_text", page_index=2, shape_id="t-name", index=5, count=len("【产品名】")),
        w("slide_insert_text", page_index=2, shape_id="t-price", index=0, text="直播价 283 元"),
        w("slide_delete_text", page_index=2, shape_id="t-price", index=9, count=len("【直播价】")),
    ]
    names = env.fake.names()
    after_dup = names[names.index("slide_duplicate_slide") + 1:]
    assert after_dup[-12:] == READ_BACK * 3                                       # (each box: read, insert, delete, read back)
    assert box(env, 2, "t-brand") == "ACE7CN" and box(env, 2, "t-name") == "测试贝雷帽" and box(env, 2, "t-price") == "直播价 283 元"
    assert box(env, 1, "t-brand") == "【品牌名】" and box(env, 1, "t-price") == "【直播价】"          # (the template itself: not a character)
    assert box(env, 2, "t-mech") == "【机制】"                                      # (and what the plan did not name is left as it was)
    assert len(env.fake.deck["pages"]) == 5 and env.fake.deck["pages"][3]["slide_id"] == "o-slide"
    assert not [a for n, a in env.fake.writes() if a.get("page_index") == 1]       # (the template is read and duplicated, never written)
    assert "已填好 第 3 页（复制出来的）：3 处" in done.text and "读回核对" in done.text and done.states == ("done",)
    assert "（已做好）" in env.card() and "结果：已填好，读回核对通过" in env.card()
    record = json.loads(env.rows()[0]["record"])
    assert record["went"] == 3 and record["total"] == 3 and record["page"] == 3


def test_a_page_of_ours_is_filled_in_place_with_no_duplicate(env):
    proposed(env, 4, [{"shape": "u-name", "text": "测试贝雷帽"}, {"shape": "u-box", "text": "图框里的字"}])
    done = env.approve()
    assert env.state() == "done", done.text
    assert env.fake.writes() == [w("slide_insert_text", page_index=3, shape_id="u-name", index=0, text="测试贝雷帽"),
                                 w("slide_delete_text", page_index=3, shape_id="u-name", index=5, count=5),
                                 w("slide_insert_text", page_index=3, shape_id="u-box", index=0, text="图框里的字")]       # (an empty box: no delete)
    assert len(env.fake.deck["pages"]) == 4 and "已填好 第 4 页：2 处" in done.text


def test_a_copy_whose_shapes_got_new_ids_is_filled_through_its_own_ids(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch, renumber=True)
    try:
        proposed(e, 2, **DUP)
        assert e.approve().states == ("done",)
        assert [a["shape_id"] for n, a in e.fake.writes() if n == "slide_insert_text"] == ["t-brand-copy", "t-name-copy", "t-price-copy"]
        assert box(e, 2, "t-brand-copy") == "ACE7CN" and box(e, 1, "t-brand") == "【品牌名】"
    finally:
        e.close()


def test_paragraphs_a_table_cell_and_an_overwrite_are_written_as_the_card_said(env):
    env.fake.deck["pages"][3]["shapes"][1]["text"] = "ACE7CN\r"
    env.fake.deck["pages"][3]["shapes"][2]["text"] = "旧的名字😀好\r"
    proposed(env, 4, [{"shape": "u-sell", "text": "一\n二\n\n三"}, {"shape": "u-spec", "cell": "r2c2", "text": "驼色\n均码"},
                      {"shape": "u-name", "text": "新名字😀", "overwrite": True}])
    done = env.approve()
    assert env.state() == "done", done.text
    writes = env.fake.writes()
    assert w("slide_insert_text", page_index=3, shape_id="u-sell", index=0, text="一\r二\r\r三") in writes          # (a paragraph mark per newline)
    assert w("slide_set_cell_text", page_index=3, shape_id="u-spec", row=1, col=1, text="驼色\r均码") in writes
    assert w("slide_insert_text", page_index=3, shape_id="u-name", index=0, text="新名字😀") in writes
    assert w("slide_delete_text", page_index=3, shape_id="u-name", index=5, count=7) in writes                    # (UTF-16: 😀 counts 2 each: 新名字😀 is 5, 旧的名字😀好 is 7)
    assert env.fake.text_of(3, "u-sell") == "一\r二\r\r三\r" and box(env, 3, "u-name") == "新名字😀"
    assert env.fake.deck["pages"][3]["shapes"][-1]["cells"][1][1] == "驼色\r均码\r"
    assert w("slide_delete_text", page_index=3, shape_id="u-sell", index=utf16("一\r二\r\r三"), count=4) in writes      # (the old 【卖点】 goes after it)


def test_a_box_that_already_says_it_is_read_and_not_written(env):
    proposed(env, 4, [{"shape": "u-brand", "text": "ACE7CN"}, {"shape": "u-name", "text": "测试贝雷帽"}])
    done = env.approve()
    assert env.state() == "done", done.text
    assert [a["shape_id"] for n, a in env.fake.writes()] == ["u-name", "u-name"]          # (the brand box: read back, no write)
    assert "形状 u-brand" in done.text and "形状 u-name" in done.text


def test_a_picture_is_uploaded_and_put_over_its_box_at_its_proportions_and_looked_for_on_the_page(env):
    path = env.picture("商品.png", w=40, h=20)
    proposed(env, 2, [{"shape": "t-brand", "text": "ACE7CN"}], pictures=[{"shape": "t-box", "path": "图片/商品.png"}], **DUP)
    done = env.approve()
    assert env.state() == "done", done.text
    writes = env.fake.writes()
    assert [n for n, _ in writes] == ["slide_duplicate_slide", "slide_insert_text", "slide_delete_text", "upload_image", "slide_add_image"]
    up, add = writes[3][1], writes[4][1]
    assert up["file_name"].endswith(".png") and set(up) == {"file_id", "file_name", "image_base64"}
    assert env.fake.uploads["IMG-1"][1] == path.read_bytes()                              # (a small picture goes up as it is)
    assert add == {"file_id": FILE, "page_index": 2, "image_id": "IMG-1", "x": 600, "y": 175, "w": 300, "h": 150}
    added = env.fake.deck["pages"][2]["shapes"][-1]
    assert added["type"] == "picture" and not [s for s in env.fake.deck["pages"][1]["shapes"] if s["type"] == "picture"]
    assert "图片 商品.png" in done.text


def test_a_picture_that_did_not_land_stops_the_run(env):
    env.picture("a.png")
    proposed(env, 2, [{"shape": "t-brand", "text": "ACE7CN"}], pictures=[{"shape": "t-box", "path": "图片/a.png"}], **DUP)
    env.fake.corrupt[("slide_add_image", 1)] = lambda f: f.deck["pages"][2]["shapes"].pop()          # (the service says yes and drops it)
    done = env.approve()
    assert env.state() == "unknown" and "多出来的图片是 0 张" in done.text and "已处理 1 的 1" in done.text


def test_a_picture_file_changed_after_the_preview_is_never_sent(env):
    path = env.picture("a.png")
    proposed(env, 2, [{"shape": "t-brand", "text": "ACE7CN"}], pictures=[{"shape": "t-box", "path": "图片/a.png"}], **DUP)
    png(path, w=60, h=60, color=(0, 0, 255))
    done = env.approve()
    assert env.state() == "stale" and "被改过" in done.text and env.fake.writes() == []


# ── the page is not the one the operator saw ─────────────────────────────────────────────────────────────────────

def test_a_page_edited_since_the_preview_is_not_written_and_the_new_state_is_shown(env):
    proposed(env, 2, **DUP)
    env.fake.edit(1, "t-mech", "【机制】别人改了这里")
    done = env.approve()
    assert env.state() == "proposed" and env.fake.writes() == []
    assert "预览变了" in done.text and "要执行请再回一次" in done.text
    assert json.loads(env.rows()[0]["lines"])[0].startswith("文档：")
    assert "form" not in done.text
    again = env.approve()                                                                 # (he looked at the new state and said it again)
    assert env.state() == "done", again.text
    assert env.fake.writes()[0][0] == "slide_duplicate_slide"


def test_a_box_someone_filled_in_the_meantime_voids_the_item_and_a_change_elsewhere_is_a_fresh_look(env):
    proposed(env, 4, [{"shape": "u-name", "text": "测试贝雷帽"}])
    env.fake.edit(3, "u-mech", "新机制")
    done = env.approve()
    assert env.state() == "proposed" and env.fake.writes() == [] and "预览变了" in done.text         # (the page changed, our box did not)
    env.fake.edit(3, "u-name", "别人填了名字")
    done = env.approve()                                                                     # (and now our box holds someone's words)
    assert env.state() == "stale" and "别人填了名字" in done.text and "overwrite" in done.text and env.fake.writes() == []


def test_a_page_added_elsewhere_changes_the_count_and_is_a_fresh_look(env):
    proposed(env, 2, **DUP)
    env.fake.insert_page(4, other_page("z"))
    done = env.approve()
    assert env.state() == "proposed" and env.fake.writes() == [] and "预览变了" in done.text
    assert json.loads(env.rows()[0]["payload"])["page_count"] == 5
    assert env.approve().states == ("done",)
    assert len(env.fake.deck["pages"]) == 6


def test_pages_moved_so_that_ours_is_no_longer_there_is_void_not_written(env):
    proposed(env, 2, **DUP)
    env.fake.insert_page(0, other_page("z"))                                              # (everything moved down one)
    done = env.approve()
    assert env.state() == "stale" and env.fake.writes() == [] and "重新预览以后不通过了" in done.text and "没有形状" in done.text


def test_a_target_page_that_became_another_brands_is_void_and_never_written(env):
    proposed(env, 4, [{"shape": "u-name", "text": "测试贝雷帽"}])
    env.fake.edit(3, "u-brand", "别家牌子")
    env.fake.edit(3, "u-mech", "买一送一满50加抽")
    done = env.approve()
    assert env.state() == "stale" and env.fake.writes() == [] and "这一页是别的品牌的" in done.text


def test_a_page_edited_between_the_last_look_and_the_write_is_not_written(env):
    proposed(env, 2, **DUP)
    # the executor reads the page twice before it writes (the approval's own re-preview, then its own look): someone edits in between
    env.fake.before[("slide_get_page_info", 3)] = lambda: env.fake.edit(1, "t-title", "商品信息 改了")
    done = env.approve()
    assert env.state() == "failed" and env.fake.writes() == []
    assert "页面在预览以后变了" in done.text and "什么都没改" in done.text and "重新提议" in done.text


def test_the_token_going_missing_after_the_preview_leaves_the_item_waiting(env, monkeypatch):
    proposed(env, 2, **DUP)
    monkeypatch.setattr(slides._tdocs(), "which", lambda name: None)
    env.token.unlink()
    done = env.approve()
    assert env.state() == "proposed" and env.fake.writes() == [] and "token 没放好" in done.text and "等一下再回" in done.text


def test_a_read_failing_before_any_write_is_failed_and_nothing_is_written(env):
    proposed(env, 2, **DUP)
    env.fake.fail_on("slide_get_info", 3)                                                 # (1: the preview, 2: the re-preview, 3: the run)
    done = env.approve()
    assert env.state() == "failed" and env.fake.writes() == [] and "没有写，什么都没改" in done.text and "slide_get_info 报错" in done.text


# ── a write that does not hold ───────────────────────────────────────────────────────────────────────────────────

def test_a_read_back_that_differs_stops_everything_and_says_which_boxes_went(env):
    proposed(env, 2, **DUP)
    env.fake.corrupt[("slide_delete_text", 2)] = lambda f: f.edit(2, "t-name", "被人改成别的了")      # (the second box: the page says something else)
    done = env.approve()
    assert env.state() == "unknown", done.text
    assert [a.get("shape_id") for n, a in env.fake.writes() if n == "slide_insert_text"] == ["t-brand", "t-name"]       # (the third was never sent)
    assert [n for n, _ in env.fake.writes()].count("slide_delete_text") == 2                                           # (and nothing is retried)
    assert "结果不确定" in done.text and "形状 t-name 写进去以后读回来是「被人改成别的了」" in done.text
    assert "已经写好并读回核对过的 1 处：形状 t-brand" in done.text and "停在这一处" in done.text and "后面没写的：形状 t-price" in done.text
    assert "第 3 页" in done.text and "已处理 1 的 1" in done.text and "程序不会再试" in done.text
    assert box(env, 2, "t-brand") == "ACE7CN" and box(env, 2, "t-price") == "【直播价】"
    assert "（结果不确定）" in env.card()


def test_the_service_erroring_in_the_middle_is_unknown_and_nothing_is_retried(env):
    proposed(env, 2, **DUP)
    env.fake.fail_on("slide_insert_text", 2)
    done = env.approve()
    assert env.state() == "unknown", done.text
    assert [n for n, _ in env.fake.writes()].count("slide_insert_text") == 2 and "做到这里出了错" in done.text and "slide_insert_text 报错" in done.text
    assert "形状 t-name" in done.text.split("停在这一处")[1]


def test_an_http_error_on_a_write_is_unknown_because_the_write_may_have_landed(env):
    proposed(env, 4, [{"shape": "u-name", "text": "测试贝雷帽"}])
    env.fake.http_on("slide_delete_text", 1, 500)
    done = env.approve()
    assert env.state() == "unknown" and "HTTP 500" in done.text
    assert box(env, 3, "u-name").startswith("测试贝雷帽")                                       # (the insert went: the operator will look)


def test_a_duplicate_that_the_service_refuses_is_unknown_not_failed_and_writes_nothing_more(env):
    proposed(env, 2, **DUP)
    env.fake.fail_on("slide_duplicate_slide", 1)
    done = env.approve()
    assert env.state() == "unknown" and [n for n, _ in env.fake.writes()] == ["slide_duplicate_slide"]
    assert len(env.fake.deck["pages"]) == 4


def test_a_copy_that_is_not_the_page_right_after_the_template_is_not_written(env):
    proposed(env, 2, **DUP)
    env.fake.before[("slide_duplicate_slide", 1)] = lambda: env.fake.insert_page(2, other_page("z"))      # (someone adds a page at that moment)
    done = env.approve()
    assert env.state() == "unknown" and [n for n, _ in env.fake.writes()] == ["slide_duplicate_slide"]
    assert "页数不是多一页" in done.text and "已经写好并读回核对过的 0 处" in done.text


def test_a_copy_that_differs_from_the_template_is_not_written(env):
    proposed(env, 2, **DUP)
    env.fake.corrupt[("slide_duplicate_slide", 1)] = lambda f: f.edit(2, "t-brand", "别人刚填的")
    done = env.approve()
    assert env.state() == "unknown" and [n for n, _ in env.fake.writes()] == ["slide_duplicate_slide"]
    assert "和模板页不一样" in done.text


# ── once ─────────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_second_execute_writes_nothing(env):
    proposed(env, 4, [{"shape": "u-name", "text": "测试贝雷帽"}])
    assert env.approve().states == ("done",)
    count = len(env.fake.writes())
    again = env.approve()
    assert again.states == () and "没有还能执行的项" in again.text and len(env.fake.writes()) == count
    assert env.approve("执行 1 的 1").states == () and len(env.fake.writes()) == count


def test_a_cancelled_proposal_writes_nothing(env):
    proposed(env, 2, **DUP)
    assert "取消了" in env.approve("取消 1").text and env.approve("执行 1").states == () and env.fake.writes() == []


def test_a_proposal_waiting_a_day_is_void(env):
    proposed(env, 2, **DUP)
    env.clock.later(25 * 60)
    done = env.approve()
    assert env.state() == "stale" and "放太久了" in done.text and env.fake.writes() == []


def test_an_old_preview_is_looked_at_again_and_an_unchanged_page_goes_ahead(env):
    proposed(env, 4, [{"shape": "u-name", "text": "测试贝雷帽"}])
    env.clock.later(40)
    assert env.approve().states == ("done",)


def test_a_page_whose_result_is_uncertain_blocks_the_same_page_until_he_has_looked(env):
    proposed(env, 2, **DUP)                                                                   # (card 1)
    assert not env.fill(2, [*our_fills(), {"shape": "t-mech", "text": "满 50 加抽"}], **DUP).error      # (card 2: the same page, other words)
    env.fake.corrupt[("slide_insert_text", 1)] = lambda f: f.edit(2, "t-brand", "错的")
    first = env.approve("执行 1")
    assert first.states == ("unknown",) and env.state(1, 1) == "unknown"
    writes_before = len(env.fake.writes())
    blocked = env.approve("执行 2")
    assert blocked.states == ("proposed",) and env.state(1, 2) == "proposed" and "结果不确定" in blocked.text and "已处理 1 的 1" in blocked.text
    assert len(env.fake.writes()) == writes_before                                            # (nothing was sent for the second)
    again = env.fill(2, our_fills(), **DUP)                                                   # (and the model cannot propose that page again either)
    assert again.error and "结果不确定" in again.text
    assert "你到平台上核对过了" in env.approve("已处理 1 的 1").text
    assert not env.fill(2, our_fills(), **DUP).error


def test_sse_answers_run_the_same_way(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch, mode="sse")
    try:
        proposed(e, 4, [{"shape": "u-name", "text": "测试贝雷帽"}])
        assert e.approve().states == ("done",)
    finally:
        e.close()


def test_the_executor_calls_only_the_write_list_for_writes_and_no_page_is_ever_removed_or_moved(env):
    env.picture("a.png")
    proposed(env, 2, [*our_fills(), {"shape": "t-spec", "cell": "r1c2", "text": "M"}],
             pictures=[{"shape": "t-box", "path": "图片/a.png"}], **DUP)
    assert env.approve().states == ("done",)
    names = set(env.fake.names())
    assert names <= set(slides.READ_TOOLS) | set(slides.WRITE_TOOLS)
    assert {"slide_duplicate_slide", "slide_insert_text", "slide_delete_text", "slide_set_cell_text", "upload_image", "slide_add_image"} <= names
    assert len(env.fake.deck["pages"]) == 5


def group_on(e, index, prefix):
    e.fake.deck["pages"][index]["shapes"].append(
        {"id": f"{prefix}-grp", "type": "GROUP", "x": 5.0, "y": 5.0, "w": 80.0, "h": 40.0,
         "children": [shape(f"{prefix}-kid", "【特惠】", x=6.0, y=6.0, w=60.0, h=20.0)]})


def test_a_box_inside_a_group_is_filled_through_its_own_id(env):
    group_on(env, 3, "u")
    proposed(env, 4, [{"shape": "u-kid", "text": "限时特惠"}])
    assert env.approve().states == ("done",)
    assert box(env, 3, "u-kid") == "限时特惠"
    assert env.fake.writes()[0] == w("slide_insert_text", page_index=3, shape_id="u-kid", index=0, text="限时特惠")


def test_a_box_inside_a_group_of_a_duplicated_template_is_found_on_a_renumbered_copy(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch, renumber=True)
    try:
        group_on(e, 1, "t")
        proposed(e, 2, [{"shape": "t-kid", "text": "限时特惠"}, {"shape": "t-brand", "text": "ACE7CN"}], **DUP)
        assert e.approve().states == ("done",)
        assert box(e, 2, "t-kid-copy") == "限时特惠" and box(e, 2, "t-brand-copy") == "ACE7CN" and box(e, 1, "t-kid") == "【特惠】"
    finally:
        e.close()


def test_a_service_that_gives_the_page_count_as_text_or_only_as_a_list_is_read(env):
    real = env.fake.tool
    env.fake.tool = lambda name, args: {**real(name, args), "slide_count": "4"} if name == "slide_get_info" else real(name, args)
    assert "共 4 页" in env.call("deck_info", {"link": LINK}).text
    env.fake.tool = lambda name, args: {k: v for k, v in real(name, args).items() if k != "slide_count"} if name == "slide_get_info" else real(name, args)
    assert "共 4 页" in env.call("deck_info", {"link": LINK}).text
    env.fake.tool = lambda name, args: {"error": "", "width_pt": 960} if name == "slide_get_info" else real(name, args)
    out = env.call("deck_info", {"link": LINK})
    assert out.error and "读不出页数" in out.text


# ── writing is off until the write tools have been tried on a practice deck ───────────────────────────────────────

OFF = "在线幻灯片的写入还没有在练习文档上试过：现在只能读（deck_info / deck_page）；要填先请店主让人在练习文档上试一次"


def test_the_write_tools_are_listed_as_not_yet_verified_against_the_real_service():
    assert isinstance(slides.UNVERIFIED, tuple) and len(slides.UNVERIFIED) >= 6
    text = "\n".join(slides.UNVERIFIED)
    for tool in slides.WRITE_TOOLS:
        assert tool in text, tool
    assert slides.WRITES_OFF == OFF


@pytest.mark.parametrize("value", [None, "off", "", "yes", "ON", True, 1, "on ", ["on"]])
def test_propose_deck_fill_refuses_unless_the_setting_is_exactly_on_and_asks_the_service_nothing(env, value):
    env.settings = env.with_writes(value)
    env.registry = type(env.registry)()
    from src.agent.tools import deck_tools
    deck_tools.register(env.registry, env.settings)
    out = env.fill(2, our_fills(), **DUP)
    assert out.error and out.text == OFF and env.rows() == [] and env.fake.calls == []
    assert not env.call("deck_info", {"link": LINK}).error and not env.call("deck_page", {"link": LINK, "page": 2}).error      # (reads work regardless)


def test_the_default_of_a_config_without_the_key_is_off(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch, writes=False)
    try:
        assert slides.writes_on(e.settings) is False and e.fill(2, our_fills(), **DUP).text == OFF
        assert slides.writes_on(e.with_writes("on")) is True
    finally:
        e.close()


def test_a_proposal_that_exists_is_not_carried_out_when_the_switch_is_turned_off_again(env):
    proposed(env, 2, **DUP)
    env.settings = env.with_writes("off")
    env.proposals.kinds["deck"].s = env.settings
    done = env.approve()
    assert env.state() == "failed" and env.fake.writes() == [] and OFF in done.text


def test_an_empty_looking_box_with_a_space_is_filled_and_the_space_goes(env):
    env.fake.deck["pages"][3]["shapes"][6]["text"] = " \r"
    proposed(env, 4, [{"shape": "u-box", "text": "图框里的字"}])
    assert env.approve().states == ("done",)
    assert env.fake.writes() == [w("slide_insert_text", page_index=3, shape_id="u-box", index=0, text="图框里的字"),
                                 w("slide_delete_text", page_index=3, shape_id="u-box", index=5, count=1)]
    assert env.fake.text_of(3, "u-box") == "图框里的字\r"


def test_a_length_the_service_gives_that_differs_from_the_words_stops_before_anything_is_deleted(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch)
    try:
        proposed(e, 4, [{"shape": "u-name", "text": "测试贝雷帽"}])
        e.fake.length_off = 1                                       # (its UTF-16 length is one more than the text we count)
        done = e.approve()
        assert e.state() == "failed" and e.fake.writes() == [] and "对不上，不敢删" in done.text
    finally:
        e.close()


def test_a_service_that_answers_without_the_data_wrapper_is_read_and_written_the_same(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch, wrap=False)
    try:
        proposed(e, 2, **DUP)
        assert e.approve().states == ("done",)
        assert box(e, 2, "t-brand") == "ACE7CN"
    finally:
        e.close()


def test_a_write_answered_with_an_error_in_a_body_or_an_rpc_error_is_unknown(env):
    proposed(env, 4, [{"shape": "u-name", "text": "测试贝雷帽"}, {"shape": "u-price", "text": "283 元"}])
    env.fake.fail_on("slide_insert_text", 1, "rpc")
    assert env.approve().states == ("unknown",) and [n for n, _ in env.fake.writes()] == ["slide_insert_text"]

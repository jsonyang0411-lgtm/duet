"""The approval of a deck proposal: exactly the writes the card showed, in order, each read back; the template never written; a page
that changed since the preview is never written; a write that cannot be read back stops everything; nothing is retried.  The decks
are the real layout (boxes of ``<label>：<value>`` lines).

The only door is ``Proposals.operator_line`` with the operator's own line, as in every kind."""

import json

import pytest

from agent_deck_support import (FILE, LINK, MAIN, PRICE, SEND, DeckEnv, allowlist_guard, env, our_fills, other_page, png, shape,  # noqa: F401
                                table, template_page, utf16)
from src.agent import slides

DUP = {"duplicate_template": True}
READ_BACK = ["slide_get_text", "slide_insert_text", "slide_delete_text", "slide_get_text"]
OFF = "在线幻灯片的写入没有打开（config.json 的 agent.deck_writes）：现在只能读（deck_info / deck_page）；要填先请店主打开"


def svc(text):
    """A text as the service keeps it: a paragraph mark for a newline."""
    return text.replace("\n", "\r")


NEW_MAIN, OLD_MAIN = svc(our_fills()[0]["text"]), svc(MAIN)
NEW_PRICE, OLD_PRICE = svc(our_fills()[1]["text"]), svc(PRICE)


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
        w("slide_duplicate_slide", page_indexes=[1], target_page_index=2),
        w("slide_insert_text", page_index=2, shape_id="t-main", index=0, text=NEW_MAIN),
        w("slide_delete_text", page_index=2, shape_id="t-main", index=utf16(NEW_MAIN), count=utf16(OLD_MAIN)),
        w("slide_insert_text", page_index=2, shape_id="t-price", index=0, text=NEW_PRICE),
        w("slide_delete_text", page_index=2, shape_id="t-price", index=utf16(NEW_PRICE), count=utf16(OLD_PRICE)),
    ]
    names = env.fake.names()
    assert names[names.index("slide_duplicate_slide") + 1:][-8:] == READ_BACK * 2           # (each box: read, insert, delete, read back)
    assert box(env, 2, "t-main") == NEW_MAIN and box(env, 2, "t-price") == NEW_PRICE
    assert box(env, 1, "t-main") == OLD_MAIN and box(env, 1, "t-price") == OLD_PRICE        # (the template itself: not a character)
    assert box(env, 2, "t-send") == svc(SEND) and box(env, 2, "t-white") == "请上传官方白底图！"      # (what the plan did not name is as it was)
    assert len(env.fake.deck["pages"]) == 7 and env.fake.deck["pages"][3]["slide_id"] == "o-slide"
    assert not [a for n, a in env.fake.writes() if a.get("page_index") == 1]               # (the template is read and duplicated, never written)
    assert "已填好 第 3 页（复制出来的）：2 处" in done.text and "读回核对" in done.text and done.states == ("done",)
    assert "（已做好）" in env.card() and "结果：已填好，读回核对通过" in env.card()
    record = json.loads(env.rows()[0]["record"])
    assert record["went"] == 2 and record["total"] == 2 and record["page"] == 3


def test_a_page_of_ours_is_filled_in_place_and_empty_boxes_take_words_the_empty_looking_one_loses_its_space(env):
    new = "【品牌名】：ACE7CN\n【产品名】：测试贝雷帽\n【产品信息尺码/颜色】：\n【产品卖点】：\n【直播机制】：买一送一"
    proposed(env, 4, [{"shape": "u-main", "text": new}])
    done = env.approve()
    assert env.state() == "done", done.text
    old = svc(MAIN).replace("【品牌名】：", "【品牌名】：ACE7CN")
    assert env.fake.writes() == [w("slide_insert_text", page_index=3, shape_id="u-main", index=0, text=svc(new)),
                                 w("slide_delete_text", page_index=3, shape_id="u-main", index=utf16(svc(new)), count=utf16(old))]
    assert len(env.fake.deck["pages"]) == 6 and "已填好 第 4 页：1 处" in done.text
    assert not env.fill(5, [{"shape": "d-ph1", "text": "第一句"}, {"shape": "d-ph2", "text": "第二句"}]).error
    assert env.approve("执行 2").states == ("done",)
    assert env.fake.writes()[2:] == [w("slide_insert_text", page_index=4, shape_id="d-ph1", index=0, text="第一句"),       # (an empty box: no delete)
                                     w("slide_insert_text", page_index=4, shape_id="d-ph2", index=0, text="第二句"),
                                     w("slide_delete_text", page_index=4, shape_id="d-ph2", index=3, count=1)]       # (the " " of " \r" goes)
    assert env.fake.text_of(4, "d-ph2") == "第二句\r"


def test_a_copy_whose_shapes_got_new_ids_is_filled_through_its_own_ids(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch, renumber=True)
    try:
        proposed(e, 2, **DUP)
        assert e.approve().states == ("done",)
        assert [a["shape_id"] for n, a in e.fake.writes() if n == "slide_insert_text"] == ["t-main-copy", "t-price-copy"]
        assert box(e, 2, "t-main-copy") == NEW_MAIN and box(e, 1, "t-main") == OLD_MAIN
    finally:
        e.close()


def test_table_cells_a_default_value_and_utf16_are_written_as_the_card_said(env):
    env.fake.edit(1, "t-send", "寄样尺码颜色：😀好\n是否七天无理由：是\n有无运费险：\n能否提供赠品：")
    send = "寄样尺码颜色：新😀\n是否七天无理由：否\n有无运费险：有\n能否提供赠品："
    proposed(env, 2, [our_fills()[0], {"shape": "t-send", "text": send, "overwrite": True},
                      {"shape": "t-table", "cell": "r2c2", "text": "155\n160"}, {"shape": "t-table", "cell": "r1c2", "text": "XS", "overwrite": True}], **DUP)
    done = env.approve()
    assert env.state() == "done", done.text
    writes = env.fake.writes()
    assert w("slide_insert_text", page_index=2, shape_id="t-send", index=0, text=svc(send)) in writes
    old = "寄样尺码颜色：😀好\r是否七天无理由：是\r有无运费险：\r能否提供赠品："
    assert w("slide_delete_text", page_index=2, shape_id="t-send", index=utf16(svc(send)), count=utf16(old)) in writes          # (UTF-16: 😀 counts 2)
    assert w("slide_set_cell_text", page_index=2, shape_id="t-table", row=1, col=1, text="155\r160") in writes             # (a paragraph mark per newline)
    assert w("slide_set_cell_text", page_index=2, shape_id="t-table", row=0, col=1, text="XS") in writes
    cells = env.fake.deck["pages"][2]["shapes"][5]["cells"]
    assert cells[1][1] == "155\r160\r" and cells[0][1] == "XS\r" and cells[0][0] == "尺码\r"
    assert env.fake.deck["pages"][1]["shapes"][5]["cells"][0][1] == "xs\r"                    # (the template's table too: not touched)


def test_a_box_that_already_says_it_is_read_and_not_written(env):
    same = svc(MAIN).replace("【品牌名】：", "【品牌名】：ACE7CN").replace("\r", "\n")
    proposed(env, 4, [{"shape": "u-main", "text": same}, {"shape": "u-price", "text": "日常价：299 元\n直播间价：\n优惠券：\n能否叠加平台券："}])
    done = env.approve()
    assert env.state() == "done", done.text
    assert [a["shape_id"] for n, a in env.fake.writes()] == ["u-price", "u-price"]            # (the big box: read back, no write)
    assert "形状 u-main" in done.text and "形状 u-price" in done.text


def test_a_picture_is_uploaded_and_put_over_its_box_at_its_proportions_and_looked_for_on_the_page(env):
    path = env.picture("商品.png", w=40, h=20)
    proposed(env, 2, [our_fills()[0]], pictures=[{"shape": "t-pic", "path": "图片/商品.png", "overwrite": True}], **DUP)
    done = env.approve()
    assert env.state() == "done", done.text
    writes = env.fake.writes()
    assert [n for n, _ in writes] == ["slide_duplicate_slide", "slide_insert_text", "slide_delete_text", "upload_image", "slide_add_image"]
    up, add = writes[3][1], writes[4][1]
    assert up["file_name"].endswith(".png") and set(up) == {"file_id", "file_name", "image_base64"}
    assert env.fake.uploads["IMG-1"][1] == path.read_bytes()                              # (a small picture goes up as it is)
    assert add == {"file_id": FILE, "page_index": 2, "image_id": "IMG-1", "x": 600, "y": 175, "w": 300, "h": 150}
    added = env.fake.deck["pages"][2]["shapes"][-1]
    assert added["type"] == "picture" and len([s for s in env.fake.deck["pages"][1]["shapes"] if s["type"] == "picture"]) == 1
    assert "图片 商品.png" in done.text


def test_a_picture_that_did_not_land_stops_the_run(env):
    env.picture("a.png")
    proposed(env, 2, [our_fills()[0]], pictures=[{"shape": "t-pic", "path": "图片/a.png", "overwrite": True}], **DUP)
    env.fake.corrupt[("slide_add_image", 1)] = lambda f: f.deck["pages"][2]["shapes"].pop()          # (the service says yes and drops it)
    done = env.approve()
    assert env.state() == "unknown" and "多出来的图片是 0 张" in done.text and "已处理 1 的 1" in done.text


def test_a_picture_file_changed_after_the_preview_is_never_sent(env):
    path = env.picture("a.png")
    proposed(env, 2, [our_fills()[0]], pictures=[{"shape": "t-pic", "path": "图片/a.png", "overwrite": True}], **DUP)
    png(path, w=60, h=60, color=(0, 0, 255))
    done = env.approve()
    assert env.state() == "stale" and "被改过" in done.text and env.fake.writes() == []


# ── the page is not the one the operator saw ─────────────────────────────────────────────────────────────────────

def test_a_page_edited_since_the_preview_is_not_written_and_the_new_state_is_shown(env):
    proposed(env, 2, **DUP)
    env.fake.edit(1, "t-howto", "辛苦复制后填写，别人改了这一句。")
    done = env.approve()
    assert env.state() == "proposed" and env.fake.writes() == []
    assert "预览变了" in done.text and "要执行请再回一次" in done.text
    assert json.loads(env.rows()[0]["lines"])[0].startswith("文档：")
    again = env.approve()                                                                 # (he looked at the new state and said it again)
    assert env.state() == "done", again.text
    assert env.fake.writes()[0][0] == "slide_duplicate_slide"


def test_a_box_someone_filled_in_the_meantime_voids_the_item_and_a_change_elsewhere_is_a_fresh_look(env):
    new = "【品牌名】：ACE7CN\n【产品名】：测试贝雷帽\n【产品信息尺码/颜色】：\n【产品卖点】：\n【直播机制】："
    proposed(env, 4, [{"shape": "u-main", "text": new}])
    env.fake.edit(3, "u-howto", "辛苦复制后填写，改了。")
    done = env.approve()
    assert env.state() == "proposed" and env.fake.writes() == [] and "预览变了" in done.text         # (the page changed, our box did not)
    env.fake.edit(3, "u-main", new.replace("【产品名】：测试贝雷帽", "【产品名】：别人填的名字"))
    done = env.approve()                                                                     # (and now our line holds someone's words)
    assert env.state() == "stale" and "别人填的名字" in done.text and "overwrite" in done.text and env.fake.writes() == []


def test_a_page_added_elsewhere_changes_the_count_and_is_a_fresh_look(env):
    proposed(env, 2, **DUP)
    env.fake.insert_page(5, other_page("z"))
    done = env.approve()
    assert env.state() == "proposed" and env.fake.writes() == [] and "预览变了" in done.text
    assert json.loads(env.rows()[0]["payload"])["page_count"] == 7
    assert env.approve().states == ("done",)
    assert len(env.fake.deck["pages"]) == 8


def test_pages_moved_so_that_ours_is_no_longer_there_is_void_not_written(env):
    proposed(env, 2, **DUP)
    env.fake.insert_page(0, other_page("z"))                                              # (everything moved down one: page 2 is an instruction page now)
    done = env.approve()
    assert env.state() == "stale" and env.fake.writes() == [] and "重新预览以后不通过了" in done.text and "这一页不是手卡页" in done.text


def test_a_target_page_that_became_another_brands_is_void_and_never_written(env):
    proposed(env, 4, [{"shape": "u-price", "text": "日常价：299 元\n直播间价：\n优惠券：\n能否叠加平台券："}])
    env.fake.edit(3, "u-main", "【品牌名】：别家牌子\n【产品名】：\n【产品信息尺码/颜色】：\n【产品卖点】：\n【直播机制】：")
    done = env.approve()
    assert env.state() == "stale" and env.fake.writes() == [] and "这一页是别的品牌的" in done.text


def test_a_page_edited_between_the_last_look_and_the_write_is_not_written(env):
    proposed(env, 2, **DUP)
    # the executor reads the page twice before it writes (the approval's own re-preview, then its own look): someone edits in between
    env.fake.before[("slide_get_page_info", 3)] = lambda: env.fake.edit(1, "t-howto", "辛苦复制后填写，又改了")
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

def three(env):
    return proposed(env, 2, [*our_fills(), {"shape": "t-send", "text": "寄样尺码颜色：M 黑色\n是否七天无理由：是\n有无运费险：有\n能否提供赠品："}], **DUP)


def test_a_read_back_that_differs_stops_everything_and_says_which_boxes_went(env):
    three(env)
    env.fake.corrupt[("slide_delete_text", 2)] = lambda f: f.edit(2, "t-price", "被人改成别的了")      # (the second box: the page says something else)
    done = env.approve()
    assert env.state() == "unknown", done.text
    assert [a.get("shape_id") for n, a in env.fake.writes() if n == "slide_insert_text"] == ["t-main", "t-price"]       # (the third was never sent)
    assert [n for n, _ in env.fake.writes()].count("slide_delete_text") == 2                                           # (and nothing is retried)
    assert "结果不确定" in done.text and "形状 t-price 写进去以后读回来是「被人改成别的了」" in done.text
    assert "已经写好并读回核对过的 1 处：形状 t-main" in done.text and "停在这一处（写没写进去不确定）：形状 t-price" in done.text
    assert "后面没写的：形状 t-send" in done.text and "第 3 页" in done.text and "已处理 1 的 1" in done.text and "程序不会再试" in done.text
    assert box(env, 2, "t-main") == NEW_MAIN and box(env, 2, "t-send") == svc(SEND)
    assert "（结果不确定）" in env.card()


def test_the_service_erroring_in_the_middle_is_unknown_and_nothing_is_retried(env):
    three(env)
    env.fake.fail_on("slide_insert_text", 2)
    done = env.approve()
    assert env.state() == "unknown", done.text
    assert [n for n, _ in env.fake.writes()].count("slide_insert_text") == 2 and "做到这里出了错" in done.text and "slide_insert_text 报错" in done.text
    assert "形状 t-price" in done.text.split("停在这一处")[1]


def test_an_http_error_on_a_write_is_unknown_because_the_write_may_have_landed(env):
    proposed(env, 4, [{"shape": "u-price", "text": "日常价：299 元\n直播间价：\n优惠券：\n能否叠加平台券："}])
    env.fake.http_on("slide_delete_text", 1, 500)
    done = env.approve()
    assert env.state() == "unknown" and "HTTP 500" in done.text
    assert box(env, 3, "u-price").startswith("日常价：299 元")                                       # (the insert went: the operator will look)


def test_a_write_answered_with_an_rpc_error_is_unknown(env):
    proposed(env, 4, [{"shape": "u-price", "text": "日常价：299 元\n直播间价：\n优惠券：\n能否叠加平台券："}])
    env.fake.fail_on("slide_insert_text", 1, "rpc")
    assert env.approve().states == ("unknown",) and [n for n, _ in env.fake.writes()] == ["slide_insert_text"]


def test_a_duplicate_that_the_service_refuses_is_unknown_not_failed_and_writes_nothing_more(env):
    proposed(env, 2, **DUP)
    env.fake.fail_on("slide_duplicate_slide", 1)
    env.approve()
    assert env.state() == "unknown" and [n for n, _ in env.fake.writes()] == ["slide_duplicate_slide"]
    assert len(env.fake.deck["pages"]) == 6


def test_a_copy_that_is_not_the_page_right_after_the_template_is_not_written(env):
    proposed(env, 2, **DUP)
    env.fake.before[("slide_duplicate_slide", 1)] = lambda: env.fake.insert_page(2, other_page("z"))      # (someone adds a page at that moment)
    done = env.approve()
    assert env.state() == "unknown" and [n for n, _ in env.fake.writes()] == ["slide_duplicate_slide"]
    assert "页数不是多一页" in done.text and "已经写好并读回核对过的 0 处" in done.text


def test_a_copy_that_differs_from_the_template_is_not_written(env):
    proposed(env, 2, **DUP)
    env.fake.corrupt[("slide_duplicate_slide", 1)] = lambda f: f.edit(2, "t-howto", "别人刚改的")
    done = env.approve()
    assert env.state() == "unknown" and [n for n, _ in env.fake.writes()] == ["slide_duplicate_slide"]
    assert "和模板页不一样" in done.text


# ── once ─────────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_second_execute_writes_nothing(env):
    proposed(env, 4, [{"shape": "u-price", "text": "日常价：299 元\n直播间价：\n优惠券：\n能否叠加平台券："}])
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
    proposed(env, 4, [{"shape": "u-price", "text": "日常价：299 元\n直播间价：\n优惠券：\n能否叠加平台券："}])
    env.clock.later(40)
    assert env.approve().states == ("done",)


def test_a_page_whose_result_is_uncertain_blocks_the_same_page_until_he_has_looked(env):
    proposed(env, 2, **DUP)                                                                   # (card 1)
    assert not env.fill(2, [our_fills()[0], {"shape": "t-price", "text": "日常价：299 元\n直播间价：\n优惠券：\n能否叠加平台券："}], **DUP).error      # (card 2: same page)
    env.fake.corrupt[("slide_insert_text", 1)] = lambda f: f.edit(2, "t-main", "错的")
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
        proposed(e, 4, [{"shape": "u-price", "text": "日常价：299 元\n直播间价：\n优惠券：\n能否叠加平台券："}])
        assert e.approve().states == ("done",)
    finally:
        e.close()


def test_the_executor_calls_only_the_write_list_for_writes_and_no_page_is_ever_removed_or_moved(env):
    env.picture("a.png")
    proposed(env, 2, [*our_fills(), {"shape": "t-table", "cell": "r2c3", "text": "M"}],
             pictures=[{"shape": "t-pic", "path": "图片/a.png", "overwrite": True}], **DUP)
    assert env.approve().states == ("done",)
    names = set(env.fake.names())
    assert names <= set(slides.READ_TOOLS) | set(slides.WRITE_TOOLS)
    assert {"slide_duplicate_slide", "slide_insert_text", "slide_delete_text", "slide_set_cell_text", "upload_image", "slide_add_image"} <= names
    assert len(env.fake.deck["pages"]) == 7


def group_on(e, index, prefix):
    e.fake.deck["pages"][index]["shapes"].append(
        {"id": f"{prefix}-grp", "type": "group", "x": 5.0, "y": 5.0, "w": 80.0, "h": 40.0,
         "children": [shape(f"{prefix}-kid", "活动：", x=6.0, y=6.0, w=60.0, h=20.0)]})


def test_a_box_inside_a_group_is_filled_through_its_own_id(env):
    group_on(env, 3, "u")
    proposed(env, 4, [{"shape": "u-kid", "text": "活动：限时特惠"}])
    assert env.approve().states == ("done",)
    assert box(env, 3, "u-kid") == "活动：限时特惠"
    assert env.fake.writes()[0] == w("slide_insert_text", page_index=3, shape_id="u-kid", index=0, text="活动：限时特惠")


def test_a_box_inside_a_group_of_a_duplicated_template_is_found_on_a_renumbered_copy(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch, renumber=True)
    try:
        group_on(e, 1, "t")
        proposed(e, 2, [{"shape": "t-kid", "text": "活动：限时特惠"}, our_fills()[0]], **DUP)
        assert e.approve().states == ("done",)
        assert box(e, 2, "t-kid-copy") == "活动：限时特惠" and box(e, 2, "t-main-copy") == NEW_MAIN and box(e, 1, "t-kid") == "活动："
    finally:
        e.close()


def test_a_service_that_gives_the_page_count_as_text_or_only_as_a_list_is_read(env):
    real = env.fake.tool
    env.fake.tool = lambda name, args: {**real(name, args), "slide_count": "6"} if name == "slide_get_info" else real(name, args)
    assert "共 6 页" in env.call("deck_info", {"link": LINK}).text
    env.fake.tool = lambda name, args: {k: v for k, v in real(name, args).items() if k != "slide_count"} if name == "slide_get_info" else real(name, args)
    assert "共 6 页" in env.call("deck_info", {"link": LINK}).text
    env.fake.tool = lambda name, args: {"w_pt": 960} if name == "slide_get_info" else real(name, args)
    out = env.call("deck_info", {"link": LINK})
    assert out.error and "读不出页数" in out.text


# ── what the real service did on the practice deck (2026-12-16), and what the code does about it ───────────────────

def test_the_copy_is_asked_for_right_after_the_template_because_the_service_otherwise_puts_it_at_the_front(env):
    proposed(env, 2, **DUP)
    assert env.approve() and env.state() == "done"
    dup = [a for n, a in env.fake.writes() if n == "slide_duplicate_slide"]
    assert dup == [{"file_id": FILE, "page_indexes": [1], "target_page_index": 2}]
    assert env.fake.deck["pages"][0]["slide_id"] != env.fake.deck["pages"][2]["slide_id"]        # (page 1 of the deck is not a copy)
    assert box(env, 2, "t-main") == NEW_MAIN and box(env, 1, "t-main") == OLD_MAIN


def test_the_styles_the_service_drops_when_a_box_is_rewritten_are_put_back_run_by_run(env):
    label, plain = {"bold": True, "color": "FF0000", "font_size": 14}, {"font_size": 14, "color": "000000"}
    old = OLD_MAIN + "\r"
    styles = []
    for line in old.split("\r")[:-1]:
        cut = line.index("】") + 1
        styles += [label] * cut + [plain] * (len(line) - cut) + [{}]
    for page in env.fake.deck["pages"]:
        for sh in page["shapes"]:
            if sh["id"] == "t-main":
                sh["styles"] = [dict(x) for x in styles]
    proposed(env, 2, **DUP)
    done = env.approve()
    assert env.state() == "done", done.text
    assert "slide_set_text_property" in env.fake.names() and "样式没能全部还原" not in done.text
    page = env.fake.deck["pages"][2]
    got = next(sh for sh in page["shapes"] if sh["id"] == "t-main")
    text = got["text"]
    assert text.rstrip("\r") == NEW_MAIN
    for line_start in [0] + [k + 1 for k, ch in enumerate(text) if ch == "\r"][:-1]:
        cut = text.index("】", line_start) + 1
        assert all(got["styles"][k].get("bold") is True and got["styles"][k].get("color") == "FF0000" for k in range(line_start, cut))
    value = text.index("ACE7CN")                                           # (typed after 「【品牌名】：」, which was plain: plain)
    assert got["styles"][value].get("bold") in (None, False) and got["styles"][value].get("color") == "000000"


def test_a_style_that_does_not_come_back_is_a_note_and_not_a_failure(env):
    for page in env.fake.deck["pages"]:
        for sh in page["shapes"]:
            if sh["id"] == "t-main":
                sh["styles"] = [{"bold": True} for _ in range(utf16(OLD_MAIN + "\r"))]
    real_style = env.fake._style_tool
    env.fake._style_tool = lambda args, s: {}                              # (the service answers, and changes nothing)
    proposed(env, 2, **DUP)
    done = env.approve()
    env.fake._style_tool = real_style
    assert env.state() == "done" and "样式没能全部还原" in done.text and box(env, 2, "t-main") == NEW_MAIN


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


def test_a_length_the_service_gives_that_differs_from_the_words_stops_before_anything_is_deleted(tmp_path, monkeypatch):
    e = DeckEnv(tmp_path, monkeypatch)
    try:
        proposed(e, 4, [{"shape": "u-price", "text": "日常价：299 元\n直播间价：\n优惠券：\n能否叠加平台券："}])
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
        assert box(e, 2, "t-main") == NEW_MAIN
    finally:
        e.close()

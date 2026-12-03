"""src/wechat/chat_chores.py (2026-12-03): opening a picture WeChat has not downloaded yet (PRM_OPEN_PICTURES) and naming
a group nobody named (PRM_GROUP_AUTO_NAME) in the WeChat window, with the window, keyboard and OCR doubles of
tests/test_friend_manager.py (``DialogTestCase``: a FakeDesktop of top-level windows, every click and key written down
with the window in front).  Each refusal path: nothing clicked that was not recognised, nothing typed into a chat, an
unrecognised window closed.  Then the backend's methods (WcdbBackend ``open_record_pictures`` / ``open_chat_picture`` /
``name_group``) and the try commands of tools/friend_admin.py (``--open-try`` / ``--name-try``).  Every name, id and
picture is made up."""

import importlib.util
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from PIL import Image, ImageDraw

from test_friend_manager import CTRL, HWND, KEY_A, KEY_V, VK_BACK, VK_ESCAPE, VK_RETURN, DialogTestCase, FakeOcr, row

from src.wechat import chat_chores, friend_manager
from src.wechat.chat_chores import ChatChores, auto_name_fits, find_picture, header_title, record_cards, split_count
from src.wechat.wcdb_backend import WcdbBackend

KEY_F = 0x46
VIEWER, DIALOG, OTHER_WINDOW = 701, 702, 703
SEARCH = row("搜索", 0.05, 0.03, 0.25, 0.06)                      # the session list's search box: the list ends at 0.25
CHAT = "小美测试"
TITLE = "小美测试和老板测试的聊天记录"
MEMBERS = ["老板测试", "小美测试", "商务号测试"]
AUTO = "老板测试、小美测试"                                       # what WeChat shows for the group with no name
NEW_NAME = "测试帽子&小美测试"


def title_row(text, x0=0.30):
    return row(text, x0, 0.02, x0 + 0.02 * len(text), 0.06)


def card(title=TITLE, y=0.50):
    """A forwarded 聊天记录's card: its title, a line of it, its foot 「聊天记录」."""
    return [row(title, 0.35, y, 0.70, y + 0.03), row("小美测试：这顶还有吗", 0.35, y + 0.04, 0.70, y + 0.07),
            row("聊天记录", 0.35, y + 0.12, 0.45, y + 0.15)]


class ChoresTestCase(DialogTestCase):
    def make_chores(self, *screens, image=None):
        self.ocr = FakeOcr(*screens)
        self.ocr.last_image = image
        manager = self.make(self.ocr, chat_names=("达人朋友群", "小朋友", CHAT))
        chores = ChatChores.from_manager(manager)
        self.closed = []
        chores._close_window = lambda h: self.closed.append(h) or self.desktop.windows.pop(h, None)
        chores._is_window_visible = lambda h: h in self.desktop.windows
        return chores

    def typed(self):
        """The keys, without the window that had them: ("key", vk) / ("combo", modifier, key)."""
        return [e[:2] if e[0] == "key" else e[:3] for e in self.events if e[0] in ("key", "combo")]

    @staticmethod
    def at(r, rect=(0, 0, 1000, 800)):
        """Where a click on the row ``r`` lands in the window ``rect`` (as ``_click_row`` computes it)."""
        left, top, right, bottom = rect
        return left + int((r["x0"] + r["x1"]) / 2 * (right - left)), top + int((r["y0"] + r["y1"]) / 2 * (bottom - top))

    def assertSearchOnly(self):
        """What a chat opened by the search types: Ctrl+F, Ctrl+A, the name pasted, Enter, all into the main window."""
        self.assertEqual([e for e in self.events if e[0] in ("key", "combo")][:4],
                         [("combo", CTRL, KEY_F, "front", HWND), ("combo", CTRL, KEY_A, "front", HWND),
                          ("combo", CTRL, KEY_V, "front", HWND), ("key", VK_RETURN, "front", HWND)])


class Present:
    """``present()`` as the backend answers it: False until ``after`` (the viewer opened), then True."""

    def __init__(self, desktop=None, viewer=VIEWER, always=None):
        self.desktop, self.viewer, self.always = desktop, viewer, always
        self.asked = 0

    def __call__(self):
        self.asked += 1
        if self.always is not None:
            return self.always
        return self.viewer in self.desktop.windows


# ── what the window shows ─────────────────────────────────────────────────────────────────────────────────────────

def test_a_group_name_wechat_makes_of_its_members_fits_only_them():
    assert auto_name_fits("老板测试、小美测试", MEMBERS)
    assert auto_name_fits("老板 测试、小美测试", MEMBERS)                     # (a space OCR read)
    assert auto_name_fits("老板测试、小美测试、商务号…", MEMBERS)              # cut off: the beginning of the third
    assert not auto_name_fits("老板测试", MEMBERS)                          # one name: a private chat's title
    assert not auto_name_fits("老板测试、别人测试", MEMBERS)                  # someone else
    assert not auto_name_fits("老板测试、老板测试", MEMBERS)                  # twice
    assert not auto_name_fits("老板测试、小美测试、x…", MEMBERS)               # too little of a cut name to tell
    assert not auto_name_fits("测试帽子&小美", MEMBERS)
    assert not auto_name_fits("", MEMBERS) and not auto_name_fits("老板测试、小美测试", [])


def test_the_title_bar_is_read_right_of_the_session_list_and_its_count_split_off():
    rows = [SEARCH, row("小美测试", 0.06, 0.12, 0.2, 0.15), title_row("老板测试、小美测试(3)"), row("…", 0.95, 0.02, 0.97, 0.06)]
    assert header_title(rows)[0] == "老板测试、小美测试(3)"
    assert split_count("老板测试、小美测试(3)") == ("老板测试、小美测试", 3)
    assert split_count("小美测试（12人）") == ("小美测试", 12) and split_count("小美测试") == ("小美测试", None)
    assert header_title([SEARCH]) == ("", [])


def test_a_record_card_is_its_title_with_its_foot_under_it():
    rows = [SEARCH, title_row(CHAT), *card(), *card(y=0.20), row(TITLE, 0.35, 0.40, 0.7, 0.43)]   # (a line, no foot)
    assert [r["y0"] for r in record_cards(rows, TITLE)] == [0.20, 0.50]
    cut = [SEARCH, row("小美测试和老板测试的聊…", 0.35, 0.5, 0.7, 0.53), row("聊天记录", 0.35, 0.62, 0.45, 0.65)]
    assert len(record_cards(cut, TITLE)) == 1
    assert record_cards(cut, "别的聊天记录") == [] and record_cards(rows, "") == []
    left = [SEARCH, row(TITLE, 0.06, 0.5, 0.24, 0.53), row("聊天记录", 0.06, 0.62, 0.2, 0.65)]   # (the session list)
    assert record_cards(left, TITLE) == []


def pattern(size=(160, 120), seed=0):
    """A picture with something in it (its own colours for each ``seed``)."""
    image = Image.new("RGB", size, (30 + seed * 40, 120, 200 - seed * 30))
    draw = ImageDraw.Draw(image)
    w, h = size
    draw.rectangle((0, 0, w // 2, h // 2), fill=(220, 60 + seed * 50, 40))
    draw.ellipse((w // 3, h // 3, w - 5, h - 5), fill=(250, 230, 20 + seed * 60))
    return image


def window_picture(*pictures, bubble=True):
    """The main window (1000 x 800): the chat's grey, an avatar and a white text bubble, and ``pictures``
    ((image, (x, y)) pasted at their size)."""
    image = Image.new("RGB", (1000, 800), (237, 237, 237))
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, 250, 800), fill=(247, 247, 247))                 # the session list
    if bubble:
        draw.rectangle((420, 200, 460, 240), fill=(90, 140, 90))           # an avatar
        draw.rectangle((480, 200, 760, 240), fill=(255, 255, 255))         # a text bubble
    for picture, (x, y) in pictures:
        draw.rectangle((x - 60, y, x - 20, y + 40), fill=(90, 140, 90))    # her avatar beside it
        image.paste(picture, (x, y))
    return image


def test_the_picture_is_found_by_its_own_thumbnail_and_nothing_else_is_taken_for_it():
    rows = [SEARCH, title_row(CHAT)]
    shown = pattern((120, 90))
    image = window_picture((shown, (500, 400)))
    box, why = find_picture(image, rows, pattern((160, 120)))
    assert box is not None, why
    assert abs(box["x0"] - 0.500) < 0.01 and abs(box["y0"] - 0.500) < 0.01 and abs(box["x1"] - 0.620) < 0.01
    assert find_picture(image, rows, pattern((160, 120), seed=3))[0] is None             # another picture
    assert find_picture(image, rows, pattern((90, 160)))[0] is None                      # another shape
    twice = window_picture((shown, (500, 300)), (shown, (500, 450)))
    none, why = find_picture(twice, rows, pattern((160, 120)))
    assert none is None and "two blocks" in why                                         # two alike: none
    assert find_picture(image, [SEARCH], pattern((160, 120)))[0] is None               # no title: no pane
    assert find_picture(None, rows, pattern())[0] is None


# ── 1. opening a record ──────────────────────────────────────────────────────────────────────────────────────────

class OpenRecordTests(ChoresTestCase):
    def open(self, screens, *, present=None, newest=True, viewer_title="聊天记录", opens=True):
        chores = self.make_chores(*screens)
        if opens:
            self.desktop.on_click = [lambda: self.desktop.add(VIEWER, title=viewer_title, rect=(200, 100, 800, 700))]
        present = present or Present(self.desktop)
        result = self.run_win32(lambda: chores.open_record(CHAT, TITLE, present, newest=newest))
        return result, present

    def screens(self, *more):
        return [[SEARCH, title_row(CHAT)], [SEARCH, title_row(CHAT), *card(), *more]]

    def test_the_newest_card_is_clicked_the_viewer_waited_on_and_closed(self):
        older = card(y=0.15)
        result, present = self.open(self.screens(*older))
        self.assertEqual((result["ok"], result["reason"]), (True, "opened"), result)
        self.assertSearchOnly()
        self.assertEqual(self.window.pasted, [CHAT])                     # the chat's name, nothing else
        self.assertEqual(self.clicks, [self.at(card()[0])])                   # the lower (newest) card's title
        self.assertEqual(self.closed, [VIEWER])
        self.assertEqual(len(self.typed()), 4)                            # nothing typed after the search
        self.assertNotIn(CHAT, " ".join(result["steps"]))

    def test_a_viewer_titled_by_the_record_or_plainly_weixin_showing_it_is_recognised(self):
        result, _ = self.open(self.screens(), viewer_title=TITLE)
        self.assertTrue(result["ok"], result)
        self.setUp()
        screens = self.screens() + [[row(TITLE, 0.1, 0.02, 0.6, 0.06)]]   # (what the plain 「微信」 window shows)
        result, _ = self.open(screens, viewer_title="微信")
        self.assertTrue(result["ok"], result)
        self.assertEqual(self.closed, [VIEWER])

    def test_the_file_coming_with_the_chat_alone_clicks_nothing(self):
        result, _ = self.open(self.screens(), present=Present(always=True))
        self.assertEqual((result["ok"], result["reason"]), (True, "chat"))
        self.assertEqual(self.clicks, [])

    def test_another_chat_opened_by_the_search_is_left_with_esc_and_nothing_clicked(self):
        result, _ = self.open([[SEARCH, title_row("小美测试的姐妹")], [SEARCH, title_row(CHAT), *card()]])
        self.assertEqual(result["reason"], "wrong_chat")
        self.assertEqual(self.clicks, [])
        self.assertEqual(self.typed()[-1], ("key", VK_ESCAPE))

    def test_a_title_read_without_the_session_list_is_not_trusted(self):
        """(the search box still holding the name typed: what it shows is no title)"""
        result, _ = self.open([[row(CHAT, 0.05, 0.03, 0.25, 0.06), title_row(CHAT)]])
        self.assertEqual(result["reason"], "wrong_chat")
        self.assertEqual(self.clicks, [])

    def test_a_record_not_on_the_screen_or_not_the_newest_of_its_title_is_never_clicked(self):
        result, _ = self.open([[SEARCH, title_row(CHAT)], [SEARCH, title_row(CHAT), row(TITLE, 0.35, 0.5, 0.7, 0.53)]])
        self.assertEqual(result["reason"], "not_visible")
        self.assertEqual(self.clicks, [])
        self.setUp()
        result, _ = self.open(self.screens(), newest=False)
        self.assertEqual(result["reason"], "not_newest")
        self.assertEqual(self.clicks, [])

    def test_a_window_that_opens_and_is_not_the_viewer_is_closed_and_the_chore_ends(self):
        result, present = self.open(self.screens(), viewer_title="其他窗口")
        self.assertEqual(result["reason"], "unknown_window")
        self.assertEqual(self.closed, [VIEWER])
        self.assertEqual(len(self.clicks), 1)

    def test_a_chat_in_a_window_of_its_own_is_never_taken_for_the_viewer_nor_closed(self):
        result, _ = self.open(self.screens(), viewer_title=CHAT)
        self.assertEqual(result["reason"], "unknown_window")
        self.assertEqual(self.closed, [])

    def test_no_viewer_at_all_is_left_with_esc(self):
        result, _ = self.open(self.screens(), opens=False, present=Present(always=False))
        self.assertEqual((result["ok"], result["reason"]), (False, "no_viewer"))
        self.assertEqual(self.typed()[-1], ("key", VK_ESCAPE))

    def test_the_file_not_coming_still_closes_the_viewer(self):
        result, present = self.open(self.screens(), present=Present(always=False))
        self.assertEqual((result["ok"], result["reason"]), (False, "not_downloaded"))
        self.assertEqual(self.closed, [VIEWER])
        self.assertGreater(present.asked, 5)

    def test_nothing_is_typed_or_clicked_while_wechat_is_not_in_front(self):
        self.window.front = 777
        self.focusable = False
        result, _ = self.open(self.screens())
        self.assertEqual(result["reason"], "aborted")
        self.assertEqual((self.keys, self.clicks), ([], []))

    def test_without_ocr_or_off_windows_nothing_happens(self):
        manager = friend_manager.FriendManager(window_controller=self.window, ocr_engine=None)
        out = self.run_win32(lambda: ChatChores.from_manager(manager).open_record(CHAT, TITLE, Present(always=False)))
        self.assertEqual(out["reason"], "no_ocr")
        chores = self.make_chores([])
        self.assertEqual(chores.open_record(CHAT, TITLE, Present(always=False))["reason"], "unsupported")
        self.assertEqual((self.keys, self.clicks), ([], []))


# ── 1. opening a picture ─────────────────────────────────────────────────────────────────────────────────────────

class OpenPictureTests(ChoresTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.thumb = Path(self.tmp.name) / "thumb.png"
        pattern((160, 120)).save(self.thumb)

    def open(self, image, *, thumb=True, present=None, opens=True):
        rows = [SEARCH, title_row(CHAT)]
        chores = self.make_chores(rows, image=image)
        if opens:
            self.desktop.on_click = [lambda: self.desktop.add(VIEWER, title="", rect=(100, 50, 900, 750))]
        present = present or Present(self.desktop)
        return self.run_win32(lambda: chores.open_picture(CHAT, present, lambda: str(self.thumb) if thumb else None))

    def test_the_picture_found_by_its_thumbnail_is_clicked_once_and_its_viewer_closed(self):
        result = self.open(window_picture((pattern((120, 90)), (500, 400))))
        self.assertEqual((result["ok"], result["reason"]), (True, "opened"), result)
        self.assertSearchOnly()
        self.assertEqual(len(self.clicks), 1)
        x, y = self.clicks[0]
        self.assertTrue(500 <= x <= 620 and 400 <= y <= 490, self.clicks)
        self.assertEqual(self.closed, [VIEWER])
        self.assertEqual(len(self.typed()), 4)

    def test_no_thumbnail_on_this_pc_clicks_nothing(self):
        result = self.open(window_picture((pattern((120, 90)), (500, 400))), thumb=False)
        self.assertEqual(result["reason"], "no_thumbnail")
        self.assertEqual(self.clicks, [])

    def test_a_picture_not_on_the_screen_or_two_alike_click_nothing(self):
        result = self.open(window_picture((pattern((120, 90), seed=2), (500, 400))))
        self.assertEqual(result["reason"], "not_visible")
        self.assertEqual(self.clicks, [])
        self.setUp()
        shown = pattern((120, 90))
        result = self.open(window_picture((shown, (500, 300)), (shown, (500, 450))))
        self.assertEqual(result["reason"], "not_visible")
        self.assertEqual(self.clicks, [])

    def test_a_small_window_that_opens_is_no_viewer_and_is_closed(self):
        chores = self.make_chores([SEARCH, title_row(CHAT)], image=window_picture((pattern((120, 90)), (500, 400))))
        self.desktop.on_click = [lambda: self.desktop.add(OTHER_WINDOW, title="", rect=(100, 100, 150, 150))]
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(always=False), lambda: str(self.thumb)))
        self.assertEqual(result["reason"], "unknown_window")
        self.assertEqual(self.closed, [OTHER_WINDOW])


# ── 2. naming a group ────────────────────────────────────────────────────────────────────────────────────────────

LABEL = row("群聊名称", 0.75, 0.40, 0.85, 0.43)
VALUE = row(AUTO, 0.75, 0.44, 0.95, 0.47)
PANEL = [row("老板测试", 0.75, 0.15, 0.82, 0.18), row("小美测试", 0.84, 0.15, 0.91, 0.18), LABEL, VALUE]
OPENED = [SEARCH, row(AUTO, 0.06, 0.20, 0.24, 0.23), title_row(AUTO + "(3)")]


class NameGroupTests(ChoresTestCase):
    def session(self, *extra):
        return [SEARCH, row("测试群", 0.06, 0.12, 0.2, 0.15), row(AUTO, 0.06, 0.20, 0.24, 0.23), *extra]

    def name(self, screens, *, dry_run=False, others=(), count=3, dialog=None):
        chores = self.make_chores(*screens)
        if dialog is not None:
            self.desktop.on_click = [lambda: None, lambda: None, lambda: self.desktop.add(DIALOG, title=dialog,
                                                                                         rect=(300, 200, 700, 500))]
        return self.run_win32(lambda: chores.name_group(MEMBERS, count, NEW_NAME, others=others, dry_run=dry_run))

    def flow(self, typed_rows=None, after=None):
        return [self.session(), OPENED, [*OPENED, *PANEL], [*OPENED, *PANEL],
                typed_rows if typed_rows is not None else [*OPENED, *PANEL, row(NEW_NAME, 0.75, 0.44, 0.92, 0.47)],
                after if after is not None else [*OPENED, *PANEL]]

    def test_the_group_is_found_opened_checked_and_its_name_typed_into_its_field(self):
        result = self.name(self.flow())
        self.assertEqual((result["ok"], result["reason"]), (True, "typed"), result)
        self.assertEqual(self.clicks[0], self.at(row(AUTO, 0.06, 0.20, 0.24, 0.23)))  # the session row
        self.assertEqual(self.clicks[1], (1000 - chat_chores.MORE_FROM_RIGHT, int(0.04 * 800)))   # 「…」 by its place
        self.assertEqual(self.clicks[2], self.at(VALUE))                              # 群聊名称's value
        self.assertEqual(self.window.pasted, [NEW_NAME])
        self.assertEqual(self.typed(), [("combo", CTRL, 0x31), ("combo", CTRL, KEY_A), ("combo", CTRL, KEY_V),
                                        ("key", VK_RETURN), ("key", VK_ESCAPE)])
        self.assertTrue(all(e[-1] == HWND for e in self.events if e[0] in ("key", "combo")))
        self.assertNotIn(AUTO, " ".join(result["steps"]))

    def test_the_more_button_read_by_ocr_is_clicked_where_it_was_read(self):
        more = row("…", 0.94, 0.02, 0.96, 0.06)
        screens = self.flow()
        screens[1] = [*OPENED, more]
        result = self.name(screens)
        self.assertTrue(result["ok"], result)
        self.assertEqual(self.clicks[1], self.at(more))

    def test_a_try_goes_up_to_the_field_and_types_nothing(self):
        result = self.name(self.flow(), dry_run=True)
        self.assertEqual((result["ok"], result["reason"], result["dry_run"]), (True, "tried", True), result)
        self.assertEqual(self.window.pasted, [])
        self.assertEqual(self.typed(), [("combo", CTRL, 0x31), ("key", VK_ESCAPE), ("key", VK_ESCAPE)])

    def test_no_row_or_two_rows_or_a_row_another_unnamed_group_fits_is_never_clicked(self):
        result = self.name([[SEARCH, row("测试群", 0.06, 0.12, 0.2, 0.15)]])
        self.assertEqual(result["reason"], "not_listed")
        self.assertEqual(self.clicks, [])
        self.setUp()
        result = self.name([self.session(row(AUTO, 0.06, 0.30, 0.24, 0.33))])
        self.assertEqual(result["reason"], "ambiguous")
        self.assertEqual(self.clicks, [])
        self.setUp()
        result = self.name([self.session()], others=[["老板测试", "小美测试", "别人测试"]])
        self.assertEqual(result["reason"], "ambiguous")
        self.assertEqual(self.clicks, [])

    def test_a_session_list_not_read_stops_before_anything_is_clicked(self):
        result = self.name([[row(AUTO, 0.06, 0.20, 0.24, 0.23)]])
        self.assertEqual(result["reason"], "no_list")
        self.assertEqual(self.clicks, [])

    def test_a_chat_whose_title_or_member_count_is_not_the_groups_is_left_with_esc(self):
        result = self.name([self.session(), [*OPENED[:2], title_row(AUTO + "(4)")]])
        self.assertEqual(result["reason"], "wrong_chat")
        self.assertEqual(len(self.clicks), 1)
        self.assertEqual(self.typed()[-1], ("key", VK_ESCAPE))
        self.setUp()
        result = self.name([self.session(), [*OPENED[:2], title_row("别的群(3)")]])
        self.assertEqual(result["reason"], "wrong_chat")

    def test_a_panel_without_its_label_or_the_groups_members_is_not_used(self):
        result = self.name([self.session(), OPENED, [*OPENED, row("老板测试", 0.75, 0.15, 0.82, 0.18)]])
        self.assertEqual(result["reason"], "no_panel")
        self.assertEqual(len(self.clicks), 2)                                           # the row and 「…」, no more
        self.setUp()
        result = self.name([self.session(), OPENED, [*OPENED, LABEL, VALUE, row("别人测试", 0.75, 0.15, 0.82, 0.18)]])
        self.assertEqual(result["reason"], "no_panel")
        self.assertEqual(self.window.pasted, [])

    def test_wechat_refusing_the_rename_types_nothing(self):
        refused = [*OPENED, *PANEL, row("仅群主或管理员可以修改群名称", 0.4, 0.5, 0.7, 0.53)]
        result = self.name([self.session(), OPENED, [*OPENED, *PANEL], refused])
        self.assertEqual(result["reason"], "refused")
        self.assertEqual(self.window.pasted, [])
        self.assertNotIn(("key", VK_RETURN), self.typed())

    def test_the_name_landing_in_the_chats_input_box_is_cleared_and_never_sent(self):
        elsewhere = [*OPENED, *PANEL, row(NEW_NAME, 0.30, 0.85, 0.50, 0.88)]
        result = self.name(self.flow(typed_rows=elsewhere))
        self.assertEqual(result["reason"], "typed_elsewhere")
        self.assertNotIn(("key", VK_RETURN), self.typed())
        self.assertEqual(self.typed()[-4:], [("combo", CTRL, KEY_A), ("key", VK_BACK), ("key", VK_ESCAPE),
                                             ("key", VK_ESCAPE)])

    def test_a_name_not_read_back_after_typing_is_cancelled(self):
        result = self.name(self.flow(typed_rows=[*OPENED, *PANEL]))
        self.assertEqual(result["reason"], "not_typed")
        self.assertNotIn(("key", VK_RETURN), self.typed())

    def test_a_refusal_after_confirming_says_so(self):
        result = self.name(self.flow(after=[*OPENED, *PANEL, row("只有群主才能修改群名称", 0.4, 0.5, 0.7, 0.53)]))
        self.assertEqual(result["reason"], "refused")

    def test_a_dialog_for_the_name_gets_the_paste_and_its_ok_button(self):
        dialog_rows = [row("修改群聊名称", 0.1, 0.05, 0.5, 0.12), row("确定", 0.6, 0.8, 0.75, 0.9)]
        typed = [*dialog_rows, row(NEW_NAME, 0.1, 0.4, 0.6, 0.45)]
        result = self.name([self.session(), OPENED, [*OPENED, *PANEL], dialog_rows, typed, []], dialog="修改群聊名称")
        self.assertEqual((result["ok"], result["reason"]), (True, "typed"), result)
        keys = [e for e in self.events if e[0] in ("key", "combo")]
        self.assertIn(("combo", CTRL, KEY_V, "front", DIALOG), keys)
        self.assertEqual(self.clicks[-1], self.at(dialog_rows[1], (300, 200, 700, 500)))   # 确定
        self.assertNotIn(("key", VK_RETURN, "front", HWND), keys)

    def test_bad_arguments_touch_nothing(self):
        chores = self.make_chores([])
        for members, count, name in ((["老板测试"], 2, NEW_NAME), (MEMBERS, 3, ""), (MEMBERS, 0, NEW_NAME),
                                     (MEMBERS, 3, "名" * 31)):
            self.assertEqual(self.run_win32(lambda: chores.name_group(members, count, name))["reason"], "invalid")
        self.assertEqual((self.keys, self.clicks), ([], []))


# ── the backend's methods ────────────────────────────────────────────────────────────────────────────────────────

class FakeChores:
    def __init__(self):
        self.calls = []

    def open_record(self, name, title, present, **kw):
        self.calls.append(("record", name, title, kw))
        return {"ok": True, "reason": "opened"}

    def open_picture(self, name, present, thumb, **kw):
        self.calls.append(("picture", name, thumb(), kw))
        return {"ok": True, "reason": "opened"}

    def name_group(self, members, count, name, **kw):
        self.calls.append(("name", list(members), count, name, kw))
        return {"ok": True, "reason": "typed"}


GROUP = "12345678901@chatroom"
OTHER = "98765432101@chatroom"


@pytest.fixture
def backend():
    b = WcdbBackend(bot_display_name="商务助手", groups=["测试群"])
    b._chat_names[GROUP] = GROUP                       # (read under its id: WeChat gives it no name)
    return b


def test_without_chores_the_backend_touches_nothing(backend):
    assert backend.open_record_pictures(GROUP, "m1", lambda: False)["reason"] == "no_chores"
    assert backend.open_chat_picture("wxid_her01", "m1", lambda: False)["reason"] == "no_chores"
    assert backend.name_group(GROUP, NEW_NAME)["reason"] == "no_chores"


def test_the_backend_names_a_group_with_no_name_only(backend):
    chores = FakeChores()
    backend.set_window_chores(chores)
    members = [{"wxid": "wxid_boss01", "name": "老板测试"}, {"wxid": "wxid_her01", "name": "小美测试"},
               {"wxid": "wxid_me01", "name": "商务号测试"}]
    with patch.object(backend, "_display_names", return_value={}), \
         patch.object(backend, "group_members", side_effect=lambda chat: members if chat == GROUP
                      else [{"wxid": "x", "name": "别人测试"}, {"wxid": "y", "name": "小美测试"}]), \
         patch.object(backend, "recent_groups", return_value=[{"chat": OTHER, "name": ""},
                                                              {"chat": "named@chatroom", "name": "测试群"}]):
        assert backend.name_group(GROUP, NEW_NAME, dry_run=True)["ok"] is True
    assert chores.calls == [("name", ["老板测试", "小美测试", "商务号测试"], 3, NEW_NAME,
                             {"others": [["别人测试", "小美测试"]], "dry_run": True})]
    with patch.object(backend, "_display_names", return_value={GROUP: "已经有名字"}):
        assert backend.name_group(GROUP, NEW_NAME)["reason"] == "has_name"
    with patch.object(backend, "_display_names", return_value=None):
        assert backend.name_group(GROUP, NEW_NAME)["reason"] == "unreadable"
    backend._chat_names["wxid_her01"] = NEW_NAME
    with patch.object(backend, "_display_names", return_value={}):
        assert backend.name_group(GROUP, NEW_NAME)["reason"] == "namesake"
    assert backend.name_group("wxid_her01", NEW_NAME)["reason"] == "invalid"
    assert len(chores.calls) == 1


def test_the_backend_opens_a_record_by_its_chats_name_and_title_and_says_whether_it_is_the_newest(backend):
    chores = FakeChores()
    backend.set_window_chores(chores)
    backend._chat_names["wxid_her01"] = CHAT
    record = {"msg_type": 49, "content": "[文件]", "file_name": "",
              "special": {"type": "19", "record": {"title": TITLE, "items": [{"name": "小美测试", "text": "[图片]"}]}}}
    with patch.object(backend, "_peek_message", return_value=(record, {})), \
         patch.object(backend, "_newest_record_titled", return_value="m1"):
        assert backend.open_record_pictures("wxid_her01", "m1", lambda: False, wait=3)["ok"] is True
    with patch.object(backend, "_peek_message", return_value=(record, {})), \
         patch.object(backend, "_newest_record_titled", return_value="m9"):
        backend.open_record_pictures("wxid_her01", "m1", lambda: False)
    assert chores.calls == [("record", CHAT, TITLE, {"newest": True, "wait": 3}),
                            ("record", CHAT, TITLE, {"newest": False})]
    with patch.object(backend, "_peek_message", return_value=({"msg_type": 1, "content": "好"}, {})):
        assert backend.open_record_pictures("wxid_her01", "m1", lambda: False)["reason"] == "not_found"
    with patch.object(backend, "_peek_message", return_value=(record, {})), \
         patch.object(backend, "_newest_record_titled", return_value="m1"):
        assert backend.open_record_pictures(GROUP, "m1", lambda: False)["reason"] == "no_name"   # (by its id: never)
    assert len(chores.calls) == 2


def test_the_backend_opens_a_picture_with_its_own_thumbnail(backend):
    chores = FakeChores()
    backend.set_window_chores(chores)
    backend._chat_names["wxid_her01"] = CHAT
    with patch.object(backend, "_peek_message", return_value=({"msg_type": 3}, {})), \
         patch.object(backend, "chat_image", return_value="/tmp/thumb.jpg") as image:
        assert backend.open_chat_picture("wxid_her01", "m2", lambda: False)["ok"] is True
    image.assert_called_with("wxid_her01", "m2")
    assert chores.calls == [("picture", CHAT, "/tmp/thumb.jpg", {})]
    with patch.object(backend, "_peek_message", return_value=({"msg_type": 1}, {})):
        assert backend.open_chat_picture("wxid_her01", "m2", lambda: False)["reason"] == "not_found"


# ── tools/friend_admin.py --open-try / --name-try ────────────────────────────────────────────────────────────────

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def tool(monkeypatch, tmp_path):
    spec = importlib.util.spec_from_file_location("friend_admin_chores", ROOT / "tools" / "friend_admin.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module, "PROJECT_ROOT", tmp_path)
    return module


class ToolBackend:
    window_controller = object()
    window_lock = None

    def __init__(self):
        self.calls, self.chores = [], None

    def chat_names(self):
        return []

    def set_window_chores(self, chores):
        self.chores = chores

    def recent_chats(self, limit=0, query=""):
        return [{"chat": "wxid_her01", "name": CHAT, "kind": "private"}]

    def chat_lines(self, chat, last):
        return {"lines": [{"id": "r1", "kind": "record", "at": 1_700_000_000}, {"id": "p1", "kind": "image", "at": 0},
                          {"id": "t1", "kind": "text", "at": 0}]}

    def recent_groups(self, limit=0):
        return [{"chat": GROUP, "name": "", "size": 3}, {"chat": "named@chatroom", "name": "测试群", "size": 5}]

    def open_record_pictures(self, chat, message_id, present, wait=None):
        self.calls.append(("record", chat, message_id, wait))
        return {"ok": True, "reason": "opened", "message": "打开过聊天记录", "steps": ["the chat opened", "closed"]}

    def open_chat_picture(self, chat, message_id, present, wait=None):
        self.calls.append(("picture", chat, message_id, wait))
        return {"ok": False, "reason": "not_visible", "message": "聊天里没认准这张图在哪儿", "steps": []}

    def name_group(self, chat, name, dry_run=False):
        self.calls.append(("name", chat, dry_run))
        return {"ok": True, "reason": "tried", "message": "试过了", "steps": ["the panel"]}


def run_tool(tool, backend, **args):
    out = []
    values = {"open_try": None, "name_try": None, "what": "record", "bot_dir": "", **args}
    code = tool._chore_try(SimpleNamespace(**values), backend=backend, engine=None, out=out.append)
    return code, "\n".join(out)


def test_an_open_try_opens_the_newest_record_by_the_chats_name_and_prints_no_name(tool):
    backend = ToolBackend()
    code, out = run_tool(tool, backend, open_try=CHAT)
    assert code == 0 and backend.calls == [("record", "wxid_her01", "r1", tool.TRY_WAIT_SEC)]
    assert "step 1: the chat opened" in out and "Result: ok=True, reason=opened" in out
    assert CHAT not in out and "wxid_her01" not in out and isinstance(backend.chores, ChatChores)
    code, out = run_tool(tool, backend, open_try="wxid_her01", what="picture")
    assert code == 1 and backend.calls[-1] == ("picture", "wxid_her01", "p1", tool.TRY_WAIT_SEC)
    code, out = run_tool(tool, backend, open_try="别人测试")
    assert code == 1 and "give its id" in out


def test_a_name_try_lists_the_groups_with_no_name_and_tries_one_by_its_number_as_a_dry_run(tool):
    backend = ToolBackend()
    code, out = run_tool(tool, backend, name_try="list")
    assert code == 0 and "测试群" not in out and backend.calls == []
    assert f"…{GROUP[-8:]} (3 members)" in out
    code, out = run_tool(tool, backend, name_try="1")
    assert code == 0 and backend.calls == [("name", GROUP, True)]
    code, out = run_tool(tool, backend, name_try="7")
    assert code == 1 and "no such number" in out


# ── Bot wiring ───────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_bot_gives_the_backend_window_chores_only_with_a_switch_on():
    from src.bot import Bot
    from src.config import BotConfig

    class Backend:
        chores = "untouched"

        def set_window_chores(self, chores):
            self.chores = chores

    manager = friend_manager.FriendManager(window_controller=object(), ocr_engine=FakeOcr([]))
    for settings, want in (({}, None), ({"prm_open_pictures": "on"}, ChatChores),
                           ({"prm_group_auto_name": "on"}, ChatChores),
                           ({"prm_open_pictures": "on", "wechat_backend": "edge"}, None)):
        config = BotConfig(**settings)
        bot = Bot(config)
        bot._friend_mgr = manager
        backend = Backend()
        bot._wire_window_chores(config, backend, prm=object())
        if want is None:
            assert backend.chores == "untouched", settings
        else:
            assert isinstance(backend.chores, ChatChores) and backend.chores._ocr is manager._ocr, settings
    config = BotConfig(prm_open_pictures="on")
    bot = Bot(config)
    backend = Backend()
    bot._wire_window_chores(config, backend, prm=object())               # (no friend manager: no window to drive)
    assert backend.chores == "untouched"
    bot._friend_mgr = manager
    bot._wire_window_chores(config, backend, prm=None)                   # (no PRM)
    assert backend.chores == "untouched"


# ── SEND_QUIET: the clipboard kept around a chore as around a send (review 2026-12-03) ─────────────────────────────

class QuietTests(ChoresTestCase):
    def quiet_window(self, begins=True):
        log = []
        self.window._quiet = object()
        self.window._begin_quiet = lambda: log.append(("begin", len(self.events))) or ("session" if begins else None)
        self.window._end_quiet = lambda session: log.append(("end", len(self.events), session))
        return log

    def test_with_send_quiet_a_chore_runs_in_the_quiet_session_the_send_path_uses(self):
        log = self.quiet_window()
        chores = self.make_chores([SEARCH, title_row(CHAT)], [SEARCH, title_row(CHAT), *card()])
        self.desktop.on_click = [lambda: self.desktop.add(VIEWER, title="聊天记录", rect=(200, 100, 800, 700))]
        result = self.run_win32(lambda: chores.open_record(CHAT, TITLE, Present(self.desktop)))
        self.assertTrue(result["ok"], result)
        self.assertEqual(log[0], ("begin", 0))                          # (before the first key)
        self.assertEqual(log[1][0::2], ("end", "session"))
        self.assertEqual(log[1][1], len(self.events))                   # (after the last one)

    def test_a_chore_that_stops_ends_the_quiet_session_too(self):
        log = self.quiet_window()
        chores = self.make_chores([SEARCH, title_row("别的聊天")])
        result = self.run_win32(lambda: chores.open_record(CHAT, TITLE, Present(always=False)))
        self.assertEqual(result["reason"], "wrong_chat")
        self.assertEqual([e[0] for e in log], ["begin", "end"])

    def test_the_bot_stopping_while_it_waits_for_the_users_pause_does_nothing(self):
        log = self.quiet_window(begins=False)
        chores = self.make_chores([SEARCH, title_row(CHAT)])
        result = self.run_win32(lambda: chores.name_group(MEMBERS, 3, NEW_NAME))
        self.assertEqual(result["reason"], "stopped")
        self.assertEqual((self.keys, self.clicks, [e[0] for e in log]), ([], [], ["begin"]))

    def test_without_send_quiet_no_session_is_begun(self):
        chores = self.make_chores([SEARCH, title_row(CHAT)])
        self.window._begin_quiet = lambda: self.fail("SEND_QUIET is off")
        self.run_win32(lambda: chores.open_record(CHAT, TITLE, Present(always=True)))

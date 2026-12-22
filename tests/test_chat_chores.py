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
from src.wechat.chat_chores import (ChatChores, auto_name_fits, find_picture, header_title, record_cards, split_count,
                                    title_match)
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
        self.posted = []
        chores._post_close = lambda h: self.posted.append(h) or self.desktop.windows.pop(h, None)
        self.wheels = []                              # (x, y, notches, the window in front) of each scroll

        def wheel(x, y, notches):
            self.wheels.append((x, y, notches, self.window.front))
            self.events.append(("wheel", notches, self.window.front))
            return True
        chores._send_wheel = wheel
        self.covering = None                          # a window covering the screen point clicked / turned (None: none)
        chores._point_root = lambda x, y: self.covering or self.window.front
        self.work = None                              # the monitor's work area ((l, t, r, b); None: not told)
        chores._screen_facts = lambda x, y: None if self.work is None else {
            "monitor": (0, 0, 1000, 1000), "work": self.work, "virtual": (0, 0, 1000, 1000),
            "inside": self.work[0] <= x < self.work[2] and self.work[1] <= y < self.work[3]}
        chores._pointer = lambda: (self.clicks[-1] if self.clicks else None)
        self.slow = []                                # the slow clicks (a second try on a session row)
        chores._slow_clicker = lambda x, y: (self.slow.append((x, y)), self.click(x, y))[-1]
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


# The real PC's group, 2026-12-04, as shapes (a = latin letter, 9 = digit, 中 = Han): 「aaa9aa&中中中中99%」, its title
# read as 「aaaa9aa&中中中中99％（9）」 (a letter more, a full-width 「％」, the member count).  Made-up names of that shape:
PC_GROUP = "ABC7DE&小美直播25%"
PC_TITLE = "ABCC7DE&小美直播25％（9）"


def test_a_title_read_with_an_ocr_slip_in_its_latin_letters_is_the_chat_when_nothing_else_reads_as_well():
    assert title_match(PC_TITLE, PC_GROUP, is_group=True) == ("near", 1)                    # the real PC's case
    assert title_match("ABCC7DE&小美直播25％（9", PC_GROUP, is_group=True) == ("near", 1)     # its count cut off
    assert title_match("ABCC7DE&小美直播25％（", PC_GROUP, is_group=True) == ("near", 1)
    assert title_match("ABCC7DE&小美直播25%(12人)", PC_GROUP, is_group=True) == ("near", 1)
    assert title_match("ABD7DE 小美直播25 (9)", PC_GROUP, is_group=True) == ("near", 1)       # a letter read as another
    assert title_match("AB7DE&小美直播25%(9)", PC_GROUP, is_group=True) == ("near", 1)        # a letter not read
    assert title_match("ABC7DE&小美直播25%(9)", PC_GROUP, is_group=True)[0] == "ok"
    assert title_match("abc7de & 小美直播25 %(9)", PC_GROUP, is_group=True)[0] == "ok"        # case, spaces, signs
    assert title_match("ＡＢＣ７ＤＥ＆小美直播２５％（９）", PC_GROUP, is_group=True)[0] == "ok"   # full width (NFKC)
    assert title_match("ABC7DE&小美直播25%", PC_GROUP, is_group=True)[0] == "ok"              # (a count lost: as before)
    assert title_match("ABCC7DE小美直播25", "ABC7DE小美直播25", is_group=False) == ("near", 1)  # a private chat


def test_a_near_miss_is_still_refused():
    for title in ("ABC7DE&小米直播25%(9)",             # another Han character: another group
                  "ABC7DE&小美直播间25%(9)",           # a Han character more
                  "ABC7DE&美直播25%(9)",               # one less
                  "ABC7DE&小美直播35%(9)",             # another digit: never a slip (25 % and 35 % are two groups)
                  "ABC7DE&小美直播255%(9)",            # a digit more
                  "ABC79DE&小美直播25%(9)",            # a digit for nothing
                  "ABCCC7DE&小美直播25%(9)",           # two slips in a name of 12: one per 8 characters only
                  "XBCC7DE&小美直播25%(9)",
                  "", "（9）"):
        assert title_match(title, PC_GROUP, is_group=True)[0] == "no", title
    assert title_match("ABCC7DE&小美直播25%", PC_GROUP, is_group=True)[0] == "no"       # no count: a private chat's
    assert title_match("ABCC7DE小美直播25(3)", "ABC7DE小美直播25", is_group=False)[0] == "no"   # a group's, for a person
    assert title_match("Amyy小美", "Amy小美", is_group=False)[0] == "no"                   # a short name: no slip at all
    assert title_match("Amy小美", "Amy小美", is_group=False)[0] == "ok"


def test_a_title_another_chat_of_this_account_reads_as_well_is_never_taken():
    private = ("ABC7DE小美直播25", False)               # her private chat: the same letters, digits and Han
    other_group = ("ABC7DF&小美直播25%", True)           # another group, a letter apart
    # a private chat of the same reading: the title without a count could be it (exactly or near)
    assert title_match("ABC7DE&小美直播25%", PC_GROUP, is_group=True, others=[private])[0] == "other"
    assert title_match("ABC7DE&小美直播25%(9)", PC_GROUP, is_group=True, others=[private])[0] == "ok"   # (a count)
    assert title_match(PC_TITLE, PC_GROUP, is_group=True, others=[private])[0] == "near"
    # a group one slip from both: never a guess
    assert title_match("ABC7DX&小美直播25%(9)", PC_GROUP, is_group=True, others=[other_group])[0] == "other"
    assert title_match("ABC7DF&小美直播25%(9)", PC_GROUP, is_group=True, others=[other_group])[0] == "other"
    assert title_match(PC_TITLE, PC_GROUP, is_group=True, others=[other_group])[0] == "near"   # (two from it)
    # another group of the same reading, a private chat asked for: the same
    assert title_match("ABC7DE&小美直播25%(9)", PC_GROUP, is_group=True, others=[("ABC7DE小美直播25%", True)])[0] \
        == "other"
    assert title_match("ABCC7DE小美直播25", "ABC7DE小美直播25", is_group=False,
                       others=[("ABC7DE小美直播25%", False)])[0] == "other"
    assert title_match(PC_TITLE, PC_GROUP, is_group=True, others=[("小美直播", False), ("", True)])[0] == "near"


def test_two_groups_with_no_name_read_alike_only_when_their_rows_can():
    from src.wechat.chat_chores import rows_alike
    ours = ["老板测试", "商务号测试", "小美测试"]
    assert not rows_alike(ours, ["老板测试", "商务号测试", "小红测试"])        # (the shop's: one creator each)
    assert not rows_alike(ours, ["别人测试", "小红测试"])
    assert rows_alike(ours, ["小美测试", "老板测试", "商务号测试"])            # the same names, any order
    assert rows_alike(ours, ["老板 测试", "商务号测试", "小美测试🌸"])         # OCR's way the same
    assert rows_alike(["Lucy小美", "老板测试"], ["Lucyy小美", "老板测试"]) is False   # (short: no slip)
    assert rows_alike(["Abcdefgh小美", "老板测试"], ["Abcdefghh小美", "老板测试"])  # a slip in a long name's letters
    assert rows_alike(ours, ["老板测试", "商务号测试"])                       # fewer: its row fits this group
    assert rows_alike(ours, ["老板测试", "商务号测试", "小美测试", "小红测试"])   # more: its row cut off may show these
    assert not rows_alike(ours, []) and not rows_alike([], ours)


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


def phone(size):
    """A phone screenshot: a picture at the top, a white bottom (a shade lighter than the chat's grey) with a few
    lines of small dark writing and an orange button."""
    w, h = size
    image = Image.new("RGB", size, (246, 246, 246))
    image.paste(pattern((w, int(h * 0.62))), (0, 0))
    draw = ImageDraw.Draw(image)
    for k in range(3):
        y = int(h * (0.68 + 0.07 * k))
        draw.rectangle((int(w * 0.08), y, int(w * (0.85 - 0.15 * k)), y + max(1, h // 80)), fill=(60, 60, 60))
    draw.rectangle((int(w * 0.45), int(h * 0.92), int(w * 0.95), int(h * 0.97)), fill=(240, 120, 30))
    return image


def stripes(size, every=10):
    """Another picture: dark and light stripes across."""
    image = Image.new("RGB", size, (240, 240, 240))
    draw = ImageDraw.Draw(image)
    for x in range(0, size[0], every * 2):
        draw.rectangle((x, 0, x + every - 1, size[1]), fill=(20, 20, 60))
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
    none, why = find_picture(image, rows, pattern((160, 120), seed=3))                  # another picture
    assert none is None and why.startswith("no place of the conversation is the picture (differences: ")
    # (PC 2026-12-04: what was looked at, numbers only, for the next time it is not found)
    assert "thumbnail 160x120 (shape 1.33); window 1000x800; pane 706x516 at (279,60); " in why
    assert " size(s) searched, " in why and "; #1 " in why
    assert why.endswith("; wanted 22 at most and 6 better than the second")
    assert find_picture(image, rows, pattern((90, 160)))[0] is None                      # another shape
    tall = pattern((120, 260))                                                           # cut off by the top
    box, why, edge = chat_chores.match_picture(window_picture((tall, (500, -16)), bubble=False), rows,
                                               pattern((100, 217)))
    assert box is None and edge == "top" and "cut at the top" in why and "at the top" in why
    box, why, edge = chat_chores.match_picture(window_picture((tall, (500, 150)), bubble=False), rows,
                                               pattern((100, 217)))
    assert box is not None and edge is None
    twice = window_picture((shown, (500, 300)), (shown, (500, 450)))
    none, why = find_picture(twice, rows, pattern((160, 120)))
    assert none is None and "two places" in why                                         # two alike: none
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
        """The chat opened, the conversation with the card (read twice: once more right before the click)."""
        return [[SEARCH, title_row(CHAT)], [SEARCH, title_row(CHAT), *card(), *more]]

    def test_the_newest_card_is_clicked_the_viewer_waited_on_and_closed(self):
        older = card(y=0.15)
        result, present = self.open(self.screens(*older))
        self.assertEqual((result["ok"], result["reason"]), (True, "opened"), result)
        self.assertSearchOnly()
        self.assertEqual(self.window.pasted, [CHAT])                     # the chat's name, nothing else
        self.assertEqual(self.clicks, [self.at(card()[0])])               # the lower (newest) card's title
        self.assertEqual(self.closed, [VIEWER])
        self.assertEqual(self.typed()[4:], [("key", VK_ESCAPE)])          # nothing typed after the search but the Esc
        self.assertNotIn(CHAT, " ".join(result["steps"]))                 # at the end (the leftovers rule)
        self.assertEqual(self.ocr.captures, 3)                            # (the card read again right before the click)

    def test_a_card_that_moved_before_the_click_is_not_clicked(self):
        """Review 2026-12-03 #4: the screen read again right before the click must show the card at the same spot."""
        moved = [SEARCH, title_row(CHAT), *card(y=0.30)]
        result, _ = self.open([[SEARCH, title_row(CHAT)], [SEARCH, title_row(CHAT), *card()], moved])
        self.assertEqual(result["reason"], "moved")
        self.assertEqual(self.clicks, [])

    def test_a_viewer_titled_by_the_record_or_plainly_weixin_showing_it_is_recognised(self):
        result, _ = self.open(self.screens(), viewer_title=TITLE)
        self.assertTrue(result["ok"], result)
        self.setUp()
        screens = self.screens() + [self.screens()[1], [row(TITLE, 0.1, 0.02, 0.6, 0.06)]]   # (the plain 「微信」 one)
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

    def test_the_real_pcs_title_read_with_a_letter_more_opens_the_record(self):
        """Real PC 2026-12-04: the group opened, its title read 「aaaa9aa&中中中中99％（9）」 for 「aaa9aa&中中中中99%」."""
        chores = self.make_chores([SEARCH, title_row(PC_TITLE)], [SEARCH, title_row(PC_TITLE), *card()])
        self.desktop.on_click = [lambda: self.desktop.add(VIEWER, title="聊天记录", rect=(200, 100, 800, 700))]
        result = self.run_win32(lambda: chores.open_record(PC_GROUP, TITLE, Present(self.desktop), is_group=True,
                                                           others=[("ABC7DE小美直播25", False), ("别的群", True)]))
        self.assertEqual((result["ok"], result["reason"]), (True, "opened"), result)
        self.assertEqual(result["steps"][0], "the chat opened by the search; its title read as aaaa9aa&中中中中99％（9） "
                                             "(the name: aaa9aa&中中中中99%): 1 OCR slip(s) in its latin letters, no "
                                             "other chat reads as close: taken")
        self.assertNotIn("ABC", " ".join(result["steps"]))
        self.assertEqual(self.clicks, [self.at(card()[0])])

    def test_a_title_another_group_reads_as_well_or_a_han_character_apart_clicks_nothing(self):
        for title, others in (("ABC7DX&小美直播25％（9）", [("ABC7DF&小美直播25%", True)]),
                              ("ABC7DE&小米直播25％（9）", []),
                              ("ABCC7DE&小美直播25", [])):                 # (no count: no group's title)
            self.setUp()
            chores = self.make_chores([SEARCH, title_row(title)], [SEARCH, title_row(title), *card()])
            result = self.run_win32(lambda: chores.open_record(PC_GROUP, TITLE, Present(always=False), is_group=True,
                                                               others=others))
            self.assertEqual(result["reason"], "wrong_chat", title)
            self.assertEqual(self.clicks, [])
            self.assertEqual(self.typed()[-1], ("key", VK_ESCAPE))
        self.assertIn("分不清", self.run_win32(lambda: self.make_chores([SEARCH, title_row("ABC7DX&小美直播25％（9）")])
                                               .open_record(PC_GROUP, TITLE, Present(always=False), is_group=True,
                                                            others=[("ABC7DF&小美直播25%", True)]))["message"])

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

    def test_a_window_that_opens_and_is_not_the_viewer_is_left_alone_and_the_chore_ends(self):
        """Review 2026-12-03 #5: a new window the chore does not recognise (a call's) is never closed."""
        result, present = self.open(self.screens(), viewer_title="其他窗口")
        self.assertEqual(result["reason"], "unknown_window")
        self.assertEqual((self.closed, self.posted), ([], []))
        self.assertIn(VIEWER, self.desktop.windows)
        self.assertEqual(len(self.clicks), 1)

    def test_a_chat_in_a_window_of_its_own_is_never_taken_for_the_viewer_nor_closed(self):
        result, _ = self.open(self.screens(), viewer_title=CHAT)
        self.assertEqual(result["reason"], "unknown_window")
        self.assertEqual((self.closed, self.posted), ([], []))

    def test_no_viewer_at_all_is_left_with_esc(self):
        result, _ = self.open(self.screens(), opens=False, present=Present(always=False))
        self.assertEqual((result["ok"], result["reason"]), (False, "no_viewer"))
        self.assertEqual(self.typed()[-1], ("key", VK_ESCAPE))

    def test_the_file_not_coming_still_closes_the_viewer(self):
        result, present = self.open(self.screens(), present=Present(always=False))
        self.assertEqual((result["ok"], result["reason"]), (False, "not_downloaded"))
        self.assertEqual(self.closed, [VIEWER])
        self.assertGreater(present.asked, 5)

    def test_a_viewer_left_open_by_an_error_is_closed_by_wm_close_and_esc_goes_to_the_main_window(self):
        """Review 2026-12-03 #1: whatever ends the chore (here the file check raising past the waits: an error), the
        viewer it opened is not left for the next send's search to type into."""
        chores = self.make_chores(*self.screens())
        chores._close_window = lambda h: (_ for _ in ()).throw(RuntimeError("the window broke"))
        self.desktop.on_click = [lambda: self.desktop.add(VIEWER, title="聊天记录", rect=(200, 100, 800, 700))]
        result = self.run_win32(lambda: chores.open_record(CHAT, TITLE, Present(always=False)))
        self.assertEqual(result["reason"], "error")
        self.assertEqual(self.posted, [VIEWER])
        self.assertNotIn(VIEWER, self.desktop.windows)
        self.assertEqual(self.typed()[-1], ("key", VK_ESCAPE))
        self.assertIn("1 window(s) of the chore closed", result["steps"][-1])

    def test_a_window_that_was_open_before_the_chore_is_never_closed(self):
        self.desktop.add(OTHER_WINDOW, title="聊天记录", rect=(200, 100, 800, 700))     # (the operator's, already open)
        result, _ = self.open(self.screens())
        self.assertTrue(result["ok"], result)
        self.assertIn(OTHER_WINDOW, self.desktop.windows)
        self.assertNotIn(OTHER_WINDOW, self.closed + self.posted)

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

class ShowChatTests(ChoresTestCase):
    """取图排队's rung b (PRM_PICTURE_FETCH, src/prm/picture_fetch.py, 2026-12-08): the chat opened alone."""

    def test_the_chat_is_opened_by_its_name_its_files_waited_for_and_nothing_clicked(self):
        chores = self.make_chores([SEARCH, title_row(CHAT)])
        result = self.run_win32(lambda: chores.show_chat(CHAT, Present(always=True)))
        self.assertEqual((result["ok"], result["reason"]), (True, "chat"), result)
        self.assertSearchOnly()
        self.assertEqual(self.window.pasted, [CHAT])                     # the chat's name, nothing else
        self.assertEqual(self.clicks, [])
        self.assertNotIn(CHAT, " ".join(result["steps"]))

    def test_files_that_do_not_come_and_another_chat_opened(self):
        chores = self.make_chores([SEARCH, title_row(CHAT)])
        present = Present(always=False)
        result = self.run_win32(lambda: chores.show_chat(CHAT, present, wait=2))
        self.assertEqual((result["ok"], result["reason"]), (False, "not_downloaded"), result)
        self.assertEqual(self.clicks, [])
        self.assertGreater(present.asked, 1)
        self.setUp()
        chores = self.make_chores([SEARCH, title_row("另一个测试聊天")])
        result = self.run_win32(lambda: chores.show_chat(CHAT, Present(always=True)))
        self.assertEqual(result["reason"], "wrong_chat", result)
        self.assertEqual(self.clicks, [])


class OpenPictureTests(ChoresTestCase):
    def setUp(self):
        super().setUp()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.thumb = Path(self.tmp.name) / "thumb.png"
        pattern((160, 120)).save(self.thumb)

    def open(self, image, *, thumb=True, present=None, opens=True, title="图片查看", screens=None):
        chores = self.make_chores(*(screens or [[SEARCH, title_row(CHAT)]]), image=image)
        if opens:
            self.desktop.on_click = [lambda: self.desktop.add(VIEWER, title=title, rect=(100, 50, 900, 750))]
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
        self.assertEqual(self.typed()[4:], [("key", VK_ESCAPE)])

    def test_a_viewer_titled_plainly_weixin_counts_unless_it_shows_a_call(self):
        """Review 2026-12-03 #5: never by its size alone; a plain 「微信」 window of the dialogs' class showing none of a
        call's words is the viewer, one showing 「接听」 is not (and is never closed: a call is not declined)."""
        image = window_picture((pattern((120, 90)), (500, 400)))
        result = self.open(image, title="微信", screens=[[SEARCH, title_row(CHAT)], [SEARCH, title_row(CHAT)],
                                                        [SEARCH, title_row(CHAT)], []])
        self.assertTrue(result["ok"], result)
        self.setUp()
        call = [row("语音通话", 0.3, 0.3, 0.6, 0.35), row("接听", 0.4, 0.8, 0.5, 0.85)]
        result = self.open(image, title="微信", present=Present(always=False),
                           screens=[[SEARCH, title_row(CHAT)], [SEARCH, title_row(CHAT)], [SEARCH, title_row(CHAT)], call])
        self.assertEqual(result["reason"], "unknown_window")
        self.assertIn(VIEWER, self.desktop.windows)
        self.assertEqual((self.closed, self.posted), ([], []))
        self.assertEqual(self.ocr.captures, 4)                            # (the call's window read once: cached)

    def test_a_window_of_any_other_title_is_no_viewer_whatever_its_size(self):
        result = self.open(window_picture((pattern((120, 90)), (500, 400))), title="", present=Present(always=False))
        self.assertEqual(result["reason"], "unknown_window")
        self.assertEqual((self.closed, self.posted), ([], []))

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

    def cut_off(self, shown, after=None, back=True):
        """Real PC 2026-12-04: the picture at the top of the conversation, its upper 37 % above the pane (the pane
        starts at y 80 of 800): a tall thumbnail (100 x 217) shown 120 x 260 from y -16; ``after`` the window's picture
        once the conversation was scrolled up (else the same); ``back``: scrolled down, the first picture again (else
        the window's picture never changes: the scroll back cannot be seen)."""
        pattern((100, 217)).save(self.thumb)
        image = window_picture((shown, (500, -16)), bubble=False)
        chores = self.make_chores([SEARCH, title_row(CHAT)], image=image)
        self.desktop.on_click = [lambda: self.desktop.add(VIEWER, title="图片查看", rect=(100, 50, 900, 750))]
        recorded = chores._send_wheel

        def wheel(x, y, notches):
            if notches > 0 and after is not None:
                self.ocr.last_image = after
            elif notches < 0 and back:
                self.ocr.last_image = image               # (down again: the newest messages, as at the start)
            return recorded(x, y, notches)
        chores._send_wheel = wheel
        return chores

    def test_a_picture_cut_off_at_the_top_is_scrolled_into_view_clicked_and_the_conversation_scrolled_back(self):
        shown = pattern((120, 260))
        chores = self.cut_off(shown, after=window_picture((shown, (500, 150)), bubble=False))
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(self.desktop), lambda: str(self.thumb)))
        self.assertEqual((result["ok"], result["reason"]), (True, "opened"), result)
        self.assertIn("the picture is cut off at the top of the conversation", result["steps"][1])
        self.assertTrue(result["steps"][2].startswith("after 1 scroll(s) of the conversation (up, 2 notches each): "
                                                      "found"), result["steps"])
        n = chat_chores.PICTURE_NOTCHES
        back = n + chat_chores.PICTURE_BACK_EXTRA
        # up once; at the end back down, then once more to see it is at its end (nothing moved: its newest messages)
        self.assertEqual([w[2:] for w in self.wheels], [(n, HWND), (-back, HWND),
                                                        (-chat_chores.BACK_CHECK_NOTCHES, HWND)])
        x, y = self.wheels[0][:2]
        self.assertTrue(280 < x < 1000 and 60 < y < 576)                    # over the conversation, not the list
        self.assertEqual(len(self.clicks), 1)
        cx, cy = self.clicks[0]
        self.assertTrue(500 <= cx <= 620 and 150 <= cy <= 410, self.clicks)   # where it is whole now
        self.assertEqual([e[0] for e in self.events][-1], "wheel")              # (back to the newest at the end)
        self.assertIn(f"at the end: the conversation scrolled back down ({back} notches): verified, it moved and is at "
                      "its newest messages", result["steps"])
        self.assertNotIn("restored", result)
        click = [st for st in result["steps"] if st.startswith("click at (")]
        self.assertEqual(len(click), 1)
        self.assertIn(f"= screen ({cx},{cy}); the row's box (", click[0])      # (where it clicked: numbers only)

    def test_a_scroll_back_the_window_does_not_show_is_said_not_claimed(self):
        """PC try 4, 2026-12-04: 「scrolled back down (12 notches)」 was said, and the next try found the conversation
        still up: the scroll back is seen on a fresh picture of the window, or the result says it was not."""
        shown = pattern((120, 260))
        chores = self.cut_off(shown, after=window_picture((shown, (500, 150)), bubble=False), back=False)
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(self.desktop), lambda: str(self.thumb)))
        self.assertTrue(result["ok"], result)
        self.assertIn("could not verify, the window's picture of it did not change", " ".join(result["steps"]))
        self.assertIs(result["restored"], False)
        self.assertIn("看不出有动静", result["message"])

    def test_a_cut_off_picture_is_never_clicked_and_a_block_only_like_it_is_not_taken(self):
        shown = pattern((120, 260))
        chores = self.cut_off(shown)                                          # (scrolling does not bring it down)
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(always=False), lambda: str(self.thumb)))
        self.assertEqual(result["reason"], "not_visible")
        self.assertIn("被截掉了，翻了 3 次", result["message"])
        self.assertEqual(self.clicks, [])
        n = chat_chores.PICTURE_NOTCHES
        self.assertEqual([w[2] for w in self.wheels][:chat_chores.PICTURE_SCROLLS_MAX + 1],
                         [n] * chat_chores.PICTURE_SCROLLS_MAX
                         + [-(n * chat_chores.PICTURE_SCROLLS_MAX + chat_chores.PICTURE_BACK_EXTRA)])
        self.setUp()
        other = stripes((120, 260))                                           # another picture cut off there
        chores = self.cut_off(other, after=window_picture((other, (500, 150)), bubble=False))
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(always=False), lambda: str(self.thumb)))
        self.assertEqual(result["reason"], "not_visible")
        self.assertEqual(self.clicks, [])
        self.assertIn("no place of the conversation is the picture", result["steps"][1])

    def test_a_phone_screenshot_with_a_white_bottom_beside_bubbles_and_the_scroll_bar_is_found(self):
        """PC try 3, 2026-12-04: the picture (a phone screenshot) had a white bottom running into the light background,
        bubbles close under it and the scroll bar beside every message: cut out of the pane it was no block of its own
        (「17 block(s), 0 of its shape」).  Looked for, it is found."""
        shot = phone((120, 260))
        phone((100, 217)).save(self.thumb)
        image = window_picture((shot, (500, 120)), bubble=False)
        draw = ImageDraw.Draw(image)
        draw.rectangle((970, 90, 976, 570), fill=(200, 200, 200))                  # the scroll bar
        draw.rectangle((500, 386, 700, 420), fill=(255, 255, 255))                 # a bubble right under it
        draw.rectangle((500, 430, 640, 464), fill=(255, 255, 255))
        chores = self.make_chores([SEARCH, title_row(CHAT)], image=image)
        self.desktop.on_click = [lambda: self.desktop.add(VIEWER, title="图片查看", rect=(100, 50, 900, 750))]
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(self.desktop), lambda: str(self.thumb)))
        self.assertEqual((result["ok"], result["reason"]), (True, "opened"), result)
        x, y = self.clicks[0]
        self.assertTrue(500 <= x <= 620 and 120 <= y <= 380, self.clicks)
        self.assertEqual(self.wheels, [])                                       # (whole on the screen: no scroll)

    def test_wechat_not_in_front_at_the_end_is_brought_back_to_scroll_the_conversation_down(self):
        """PC try 3: the viewer closed, another window came in front, and the conversation stayed scrolled up."""
        shown = pattern((120, 260))
        chores = self.cut_off(shown, after=window_picture((shown, (500, 150)), bubble=False))
        chores._close_window = lambda h: (self.closed.append(h), self.desktop.windows.pop(h, None),
                                          setattr(self.window, "front", 777))
        brought = []
        self.window._activate_for_send = lambda h: brought.append(h) or setattr(self.window, "front", h) or True
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(self.desktop), lambda: str(self.thumb)))
        self.assertEqual((result["ok"], result["reason"]), (True, "opened"), result)
        self.assertEqual(brought, [HWND, HWND])                                  # (at the start, and again)
        self.assertIn("at the end: WeChat brought in front again", result["steps"])
        n = chat_chores.PICTURE_NOTCHES
        self.assertEqual(self.wheels[1][2:], (-(n + chat_chores.PICTURE_BACK_EXTRA), HWND))
        self.assertNotIn("restored", result)
        self.setUp()
        chores = self.cut_off(shown, after=window_picture((shown, (500, 150)), bubble=False))
        chores._close_window = lambda h: (self.closed.append(h), self.desktop.windows.pop(h, None),
                                          setattr(self.window, "front", 777))
        calls = []                                                              # (at the start yes, at the end not)
        self.window._activate_for_send = lambda h: calls.append(h) or len(calls) == 1
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(self.desktop), lambda: str(self.thumb)))
        self.assertTrue(result["ok"], result)
        self.assertIs(result["restored"], False)
        self.assertIn("没能翻回最新的消息", result["message"])                    # (in the result, not only the log)
        self.assertEqual([w[2] for w in self.wheels], [n])                       # (up once, never back: not in front)

    def test_a_point_another_window_covers_is_never_clicked_nor_turned(self):
        """PC try 4, 2026-12-04: before every click and every turn of the wheel the screen point must be WeChat's
        (another window there, or WeChat not in front: ``not_in_front``, nothing done)."""
        chores = self.make_chores([SEARCH, title_row(CHAT)], image=window_picture((pattern((120, 90)), (500, 400))))
        self.covering = 4242
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(always=False), lambda: str(self.thumb)))
        self.assertEqual(result["reason"], "not_in_front")
        self.assertEqual(self.clicks, [])
        self.assertIn("another window is there, not WeChat's: nothing done", " ".join(result["steps"]))
        self.setUp()
        chores = self.cut_off(pattern((120, 260)))
        self.covering = 4242
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(always=False), lambda: str(self.thumb)))
        self.assertEqual(result["reason"], "not_in_front")
        self.assertEqual((self.wheels, self.clicks), ([], []))

    def test_a_point_on_no_monitors_work_area_is_never_clicked(self):
        """PC try 5, 2026-12-04: a window taller than the screen; a point below the work area is never clicked."""
        chores = self.make_chores([SEARCH, title_row(CHAT)], image=window_picture((pattern((120, 90)), (500, 400))))
        self.work = (0, 0, 1000, 420)                                             # (the picture's middle is below)
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(always=False), lambda: str(self.thumb)))
        self.assertEqual(result["reason"], "off_screen")
        self.assertEqual(self.clicks, [])
        self.assertIn("the point is on no monitor's work area: not clicked", " ".join(result["steps"]))

    def test_the_viewer_is_pictured_while_open_and_what_it_says_is_told(self):
        """PC try 4: the viewer opened (a title of 5 characters) and the file did not come; nothing said why."""
        shown = pattern((120, 90))
        screens = [[SEARCH, title_row(CHAT)], [SEARCH, title_row(CHAT)], [SEARCH, title_row(CHAT)],
                   [row("图片已过期或已被清理", 0.3, 0.45, 0.7, 0.5)]]
        chores = self.make_chores(*screens, image=window_picture((shown, (500, 400))))
        self.desktop.on_click = [lambda: self.desktop.add(VIEWER, title="图片查看器", rect=(100, 50, 900, 750))]
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(always=False), lambda: str(self.thumb),
                                                            wait=4))
        self.assertEqual(result["reason"], "not_downloaded")
        self.assertIn("the picture's viewer opened (title the viewer's 「图片查看器」)", result["steps"])
        said = [st for st in result["steps"] if st.startswith("the viewer 2 s after it opened")]
        self.assertEqual(said, ["the viewer 2 s after it opened: 1 text row(s) read, it says 「已过期」「过期」「已被清理」"])
        self.assertEqual(self.ocr.hwnds[3], VIEWER)                             # (that picture is of the viewer)
        self.assertIn("the file did not come while the viewer was open (4 s at most)", result["steps"])

    def test_the_conversation_is_never_scrolled_while_wechat_is_not_in_front(self):
        chores = self.cut_off(pattern((120, 260)))

        def another_window_comes_in_front(captures):
            if captures >= 2:
                self.window.front, self.focusable = 777, False
        self.ocr._after = another_window_comes_in_front
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(always=False), lambda: str(self.thumb)))
        self.assertEqual(result["reason"], "aborted")
        self.assertEqual((self.wheels, self.clicks), ([], []))

    def test_a_picture_that_moved_before_the_click_is_not_clicked(self):
        """Review 2026-12-03 #4: the picture found again in the picture read right before the click, at the same spot."""
        shown = pattern((120, 90))
        first, later = window_picture((shown, (500, 400))), window_picture((shown, (500, 250)))
        chores = self.make_chores([SEARCH, title_row(CHAT)], image=first)
        real = self.ocr.capture

        def capture(hwnd=None):
            if self.ocr.captures >= 2:
                self.ocr.last_image = later                                # (a new message pushed it up)
            return real(hwnd)
        self.ocr.capture = capture
        result = self.run_win32(lambda: chores.open_picture(CHAT, Present(always=False), lambda: str(self.thumb)))
        self.assertEqual(result["reason"], "moved")
        self.assertEqual(self.clicks, [])


# ── 2. naming a group ────────────────────────────────────────────────────────────────────────────────────────────

LABEL = row("群聊名称", 0.75, 0.40, 0.85, 0.43)
VALUE = row(AUTO, 0.75, 0.44, 0.95, 0.47)
PANEL = [row("老板测试", 0.75, 0.15, 0.82, 0.18), row("小美测试", 0.84, 0.15, 0.91, 0.18), LABEL, VALUE]
MORE = row("…", 0.94, 0.02, 0.96, 0.06)
OPENED = [SEARCH, row(AUTO, 0.06, 0.20, 0.24, 0.23), title_row(AUTO + "(3)"), MORE]


class NameGroupTests(ChoresTestCase):
    def session(self, *extra):
        return [SEARCH, row("测试群", 0.06, 0.12, 0.2, 0.15), row(AUTO, 0.06, 0.20, 0.24, 0.23), *extra]

    def name(self, screens, *, dry_run=False, others=(), count=3, dialog=None):
        chores = self.make_chores(*screens)
        if dialog is not None:
            self.desktop.on_click = [lambda: None, lambda: None, lambda: self.desktop.add(DIALOG, title=dialog,
                                                                                         rect=(300, 200, 700, 500))]
        return self.run_win32(lambda: chores.name_group(MEMBERS, count, NEW_NAME, others=others, dry_run=dry_run))

    def flow(self, typed_rows=None, after=None, panel=None):
        """The session list (read twice: once more right before the click), the group opened, its panel (read, then
        read in the field's window), what was typed, after the confirmation."""
        panel = panel if panel is not None else [*OPENED, *PANEL]
        return [self.session(), self.session(), OPENED, panel, panel,
                typed_rows if typed_rows is not None else [*OPENED, *PANEL, row(NEW_NAME, 0.75, 0.44, 0.92, 0.47)],
                after if after is not None else [*OPENED, *PANEL]]

    def test_the_group_is_found_opened_checked_and_its_name_typed_into_its_field(self):
        result = self.name(self.flow())
        self.assertEqual((result["ok"], result["reason"]), (True, "typed"), result)
        self.assertEqual(self.clicks[0], self.at(row(AUTO, 0.06, 0.20, 0.24, 0.23)))  # the session row
        self.assertEqual(self.clicks[1], self.at(MORE))                               # 「…」 where it was read
        self.assertEqual(self.clicks[2], self.at(VALUE))                              # 群聊名称's value
        self.assertEqual(self.window.pasted, [NEW_NAME])
        self.assertEqual(self.typed(), [("combo", CTRL, 0x31), ("combo", CTRL, KEY_A), ("combo", CTRL, KEY_V),
                                        ("key", VK_RETURN), ("key", VK_ESCAPE), ("key", VK_ESCAPE)])
        self.assertTrue(all(e[-1] == HWND for e in self.events if e[0] in ("key", "combo")))
        self.assertNotIn(AUTO, " ".join(result["steps"]))

    def test_the_more_button_not_read_is_never_clicked_by_its_place(self):
        """Review 2026-12-03 #3: no click near the window's own buttons on a guess."""
        screens = self.flow()
        screens[2] = OPENED[:3]
        result = self.name(screens)
        self.assertEqual(result["reason"], "no_more_button")
        self.assertEqual(len(self.clicks), 1)                                           # the session row only
        self.assertEqual(self.window.pasted, [])

    def test_a_session_row_that_moved_before_the_click_is_not_clicked(self):
        screens = self.flow()
        screens[1] = [SEARCH, row(AUTO, 0.06, 0.30, 0.24, 0.33)]
        result = self.name(screens)
        self.assertEqual(result["reason"], "moved")
        self.assertEqual(self.clicks, [])

    def test_a_try_goes_up_to_the_field_and_types_nothing(self):
        result = self.name(self.flow(), dry_run=True)
        self.assertEqual((result["ok"], result["reason"], result["dry_run"]), (True, "tried", True), result)
        self.assertEqual(self.window.pasted, [])
        self.assertEqual(self.typed(), [("combo", CTRL, 0x31)] + [("key", VK_ESCAPE)] * 3)

    def test_no_row_or_two_rows_or_a_row_another_unnamed_group_fits_is_never_clicked(self):
        result = self.name([[SEARCH, row("测试群", 0.06, 0.12, 0.2, 0.15)]])
        self.assertEqual(result["reason"], "list_did_not_move")                         # (the list never moved)
        self.assertEqual(self.clicks, [])
        self.setUp()
        result = self.name([self.session(row(AUTO, 0.06, 0.30, 0.24, 0.33))])
        self.assertEqual(result["reason"], "ambiguous")
        self.assertEqual(self.clicks, [])
        self.setUp()
        result = self.name([self.session()], others=[["老板测试", "小美测试", "别人测试"]])
        self.assertEqual(result["reason"], "ambiguous")
        self.assertEqual(self.clicks, [])

    @staticmethod
    def screen(*names, at=0.12):
        """A screen of the session list: these chats' rows, one under the other."""
        return [SEARCH] + [row(n, 0.06, at + 0.08 * i, 0.24, at + 0.08 * i + 0.03) for i, n in enumerate(names)]

    def test_a_group_not_on_the_first_screen_is_found_by_scrolling_down_and_the_list_scrolled_back(self):
        """Real PC 2026-12-04: 「step 1: session list read: 9 row(s), 0 fit the group」; the group was further down."""
        first = self.screen("测试群", "别人一", "别人二")
        second = self.screen("别人二", "别人三", AUTO)
        found = second[-1]
        result = self.name([first, second, second, OPENED, [*OPENED, *PANEL], [*OPENED, *PANEL]], dry_run=True)
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        self.assertEqual(self.clicks[0], self.at(found))                               # the row on the second screen
        self.assertEqual([w[2:] for w in self.wheels], [(-chat_chores.SCROLL_NOTCHES, HWND),
                                                        (chat_chores.SCROLL_NOTCHES, HWND)])   # down, then back up
        x, y = self.wheels[0][:2]
        self.assertTrue(x == 150 and 300 < y < 600)                                     # the session list's middle
        self.assertEqual([e[0] for e in self.events][-2:], ["key", "wheel"])            # (the Esc first, then back up)
        self.assertIn("session list read (screen 2, after 1 scroll(s)): 3 row(s) (2 new), 1 fit the group, 0 fit "
                      "another group with no name too", result["steps"])
        self.assertIn(f"at the end: the session list scrolled back up ({chat_chores.SCROLL_NOTCHES} notches)",
                      result["steps"])
        self.assertEqual(self.window.pasted, [])
        self.assertNotIn(AUTO, " ".join(result["steps"]))

    def test_the_list_is_scrolled_down_at_most_three_times_and_never_further_than_its_end(self):
        screens = [self.screen(f"别人{n}a", f"别人{n}b") for n in range(6)]
        result = self.name(screens)
        self.assertEqual(result["reason"], "not_listed")
        self.assertIn("翻了 3 次", result["message"])
        down = -chat_chores.SCROLL_NOTCHES
        self.assertEqual([w[2] for w in self.wheels], [down] * chat_chores.SCROLL_STEPS_MAX + [-down * 3])
        self.assertEqual((self.clicks, self.window.pasted), ([], []))
        self.assertEqual(self.ocr.captures, 1 + chat_chores.SCROLL_STEPS_MAX)
        self.setUp()
        first, last = self.screen("测试群", "别人一"), self.screen("别人一", "别人二")
        result = self.name([first, last, last])                                         # (the end of the list)
        self.assertEqual(result["reason"], "not_listed")
        self.assertIn("翻到底", result["message"])
        self.assertEqual([w[2] for w in self.wheels], [down, down, -down * 2])
        self.assertEqual(self.clicks, [])

    def test_a_list_the_first_scroll_did_not_move_is_said_so_not_taken_for_its_end(self):
        """PC try 3, 2026-12-04: the wheel moved the conversation, the list read 「10 row(s) (0 new)」 after it and that
        was taken for the end of the list."""
        same = self.screen("测试群", "别人一")
        result = self.name([same, same])
        self.assertEqual(result["reason"], "list_did_not_move")
        self.assertIn("聊天列表一点没动", result["message"])
        self.assertEqual(self.clicks, [])
        down = -chat_chores.SCROLL_NOTCHES
        # (real PC 2026-12-05: nothing is scrolled back when the list did not move: a wheel that went into the
        # conversation, at its newest messages, moved nothing down and would move it up)
        self.assertEqual([w[2] for w in self.wheels], [down])
        self.assertIn("the list did not move: nothing is scrolled back", result["steps"])
        self.assertTrue(any(st.startswith(f"wheel {down:+d} notch(es) at (") for st in result["steps"]), result["steps"])

    def test_the_wheel_goes_to_the_middle_of_the_session_list_not_left_of_it(self):
        """PC try 3: half the search word's right edge (0.10 of the window there) is the left rail; the list's middle
        is halfway between where its rows' texts begin and end; its right end is where the title begins."""
        search = row("搜索", 0.07, 0.05, 0.10, 0.07)                                     # (the word only, as read)
        title = title_row(AUTO + "(3)", x0=0.26)
        first = [search, title, row("测试群", 0.09, 0.12, 0.18, 0.15), row("昨天 17:17", 0.19, 0.12, 0.23, 0.15)]
        second = [search, title, row("别人一", 0.09, 0.12, 0.15, 0.15), row(AUTO, 0.09, 0.30, 0.23, 0.33)]
        result = self.name([first, second, second, OPENED, [*OPENED, *PANEL], [*OPENED, *PANEL]], dry_run=True)
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        x = self.wheels[0][0]
        self.assertEqual(x, int((0.09 + 0.23) / 2 * 1000))                               # the list's middle
        self.assertEqual(self.wheels[-1][0], x)                                          # (back up at the same place)

    def test_two_rows_on_a_later_screen_or_another_unnamed_group_like_it_click_nothing(self):
        result = self.name([self.screen("测试群"), self.screen(AUTO, "别人", AUTO)])
        self.assertEqual(result["reason"], "ambiguous")
        self.assertEqual(self.clicks, [])
        self.assertEqual([w[2] for w in self.wheels], [-chat_chores.SCROLL_NOTCHES, chat_chores.SCROLL_NOTCHES])
        self.setUp()
        # another group with no name of the same names (or of fewer of them, or OCR's way the same): its row could read as
        # this one's lower down: never scrolled (PC try 2, 2026-12-04: same rows, not shared members, decide)
        for twin in (["老板测试", "小美测试", "商务号测试"], ["老板测试", "小美测试"], ["老板 测试", "小美测试🌸", "商务号测试"],
                     ["老板测试", "小美测试", "商务号测试", "别人测试"]):
            self.setUp()
            result = self.name([self.screen("测试群"), self.screen(AUTO)], others=[twin])
            self.assertEqual(result["reason"], "not_listed", twin)
            self.assertIn("显示得和它一样", result["message"])
            self.assertEqual((self.wheels, self.clicks), ([], []))
        self.setUp()
        # the same names on the first screen: two groups would show that row: never clicked
        result = self.name([self.session()], others=[["老板测试", "小美测试", "商务号测试"]])
        self.assertEqual(result["reason"], "ambiguous")
        self.assertEqual(self.clicks, [])

    def test_groups_of_the_boss_this_account_and_one_creator_each_are_told_apart_and_scrolled_for(self):
        """PC try 2, 2026-12-04: every group with no name was the boss, this account and one creator (all sharing two
        members); refusing to scroll for that blocked every real case.  Their rows differ in the creator's name."""
        others = [["老板测试", "商务号测试", f"达人{n}测试"] for n in "一二三四"]
        first = self.screen("老板测试、达人一测试", "测试群", "老板测试、达人二测试")
        second = self.screen("老板测试、达人二测试", "老板测试、达人三测试", AUTO, "老板测试、达人四测试")
        found = second[3]
        result = self.name([first, second, second, OPENED, [*OPENED, *PANEL], [*OPENED, *PANEL]], dry_run=True,
                           others=others)
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        self.assertEqual(self.clicks[0], self.at(found))
        self.assertEqual([w[2] for w in self.wheels], [-chat_chores.SCROLL_NOTCHES, chat_chores.SCROLL_NOTCHES])
        self.assertEqual(self.window.pasted, [])

    def test_nothing_is_scrolled_while_wechat_is_not_in_front(self):
        chores = self.make_chores(self.screen("测试群"), self.screen(AUTO))

        def another_window_comes_in_front(captures):
            self.window.front, self.focusable = 777, False
        self.ocr._after = another_window_comes_in_front
        result = self.run_win32(lambda: chores.name_group(MEMBERS, 3, NEW_NAME))
        self.assertEqual(result["reason"], "aborted")
        self.assertEqual((self.wheels, self.clicks), ([], []))

    def test_a_click_on_the_row_that_changes_nothing_is_said_so(self):
        """PC try 4, 2026-12-04: the row was read and clicked, and the chat open before (another group) stayed open:
        its own reason, ``click_no_effect``, not ``wrong_chat``; where it clicked is in the steps."""
        before = [*self.session(), title_row("别的群测试(6)")]
        chores = self.make_chores(before, before, before, image=Image.new("RGB", (1000, 800), (237, 237, 237)))
        result = self.run_win32(lambda: chores.name_group(MEMBERS, 3, NEW_NAME))
        self.assertEqual(result["reason"], "click_no_effect")
        self.assertIn("点了两次", result["message"])
        # (PC try 5: read again a second later, then one slow click more at the same row, single clicks only)
        self.assertEqual(len(self.clicks), 2)
        self.assertEqual(self.slow, [self.clicks[0]])
        self.assertEqual(self.window.pasted, [])
        click = [st for st in result["steps"] if st.startswith("click at (")]
        self.assertTrue(click and "the row's box (0.060,0.200)-(0.240,0.230)" in click[0], result["steps"])
        self.assertIn(f"the pointer read back at ({self.clicks[0][0]},{self.clicks[0][1]})", click[0])
        self.assertTrue(any(st.startswith("slow click at (") for st in result["steps"]))
        reads = [st for st in result["steps"] if st.startswith("click ") and " ms after it" in st]
        self.assertEqual(len(reads), 4, result["steps"])                     # (two reads after each click)
        self.assertTrue(reads[1].endswith("the window looks exactly as before: the click had no effect"), reads)
        self.setUp()
        result = self.name(self.flow())                                         # (the group's title after it: on)
        self.assertNotEqual(result["reason"], "click_no_effect")

    def test_the_groups_chat_open_already_is_no_click_without_effect(self):
        """Real PC 2026-12-05 (the bot's first own try): the try before had left the group's chat open, its title read
        with a stray latin letter in front (an avatar), and the click on its row, which changed nothing, ended the
        chore ``click_no_effect``.  The chat open before the click is the group: on to its panel."""
        opened = [SEARCH, row(AUTO, 0.06, 0.20, 0.24, 0.23), title_row("a" + AUTO + "(3)"), MORE]
        panel = [*opened, *PANEL]
        result = self.name([opened, opened, opened, panel, panel, panel, opened], dry_run=True)
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        self.assertIn("the group's chat is open already (the title fits before the click)", result["steps"])
        self.assertEqual(self.slow, [])
        self.assertEqual(self.clicks[:2], [self.at(row(AUTO, 0.06, 0.20, 0.24, 0.23)), self.at(MORE)])
        self.setUp()                                   # another chat open and nothing changing: as before
        other = [SEARCH, row(AUTO, 0.06, 0.20, 0.24, 0.23), title_row("a别的群测试(3)"), MORE]
        chores = self.make_chores(other, other, other, image=Image.new("RGB", (1000, 800), (237, 237, 237)))
        result = self.run_win32(lambda: chores.name_group(MEMBERS, 3, NEW_NAME))
        self.assertEqual(result["reason"], "click_no_effect")

    def test_a_second_slow_click_that_works_goes_on(self):
        before = [*self.session(), title_row("别的群测试(6)")]
        result = self.name([before, before, before, before, before, OPENED, [*OPENED, *PANEL], [*OPENED, *PANEL]],
                           dry_run=True)
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        self.assertEqual(len(self.slow), 1)
        self.assertIn("the second (slow) click worked", result["steps"])
        self.assertIn("click 2: read 0 ms after it: the chat's title changed", " ".join(result["steps"]))

    def test_a_row_below_the_screen_is_scrolled_up_and_a_point_off_the_screen_never_clicked(self):
        """PC try 5, 2026-12-04: the window (1935 pixels high at 200 %) went below the screen's work area; the row was
        low in the list.  A row there is scrolled up into the screen first; a point on no work area is never
        clicked (``off_screen``)."""
        low = [SEARCH, row("测试群", 0.06, 0.12, 0.2, 0.15), row(AUTO, 0.06, 0.80, 0.24, 0.83)]
        up = [SEARCH, row("别人一", 0.06, 0.12, 0.2, 0.15), row(AUTO, 0.06, 0.40, 0.24, 0.43)]
        chores = self.make_chores(low, up, up, OPENED, [*OPENED, *PANEL], [*OPENED, *PANEL])
        self.work = (0, 0, 1000, 600)                                             # (the window is 800 high)
        result = self.run_win32(lambda: chores.name_group(MEMBERS, 3, NEW_NAME, dry_run=True))
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        self.assertIn("session list read: 2 row(s), 1 below the screen, 1 fit the group, 0 fit another group with no "
                      "name too", result["steps"])
        self.assertEqual(self.clicks[0], self.at(up[2]))
        self.assertTrue(all(w[1] < 600 for w in self.wheels))                   # (the wheel on the screen too)
        click = [st for st in result["steps"] if st.startswith("click at (")][0]
        self.assertIn("the monitor (0,0)-(1000,1000), its work area (0,0)-(1000,600), the virtual screen 1000x1000",
                      click)

    def test_a_session_row_another_window_covers_is_never_clicked(self):
        chores = self.make_chores(*self.flow())
        self.covering = 4242
        result = self.run_win32(lambda: chores.name_group(MEMBERS, 3, NEW_NAME, dry_run=True))
        self.assertEqual(result["reason"], "not_in_front")
        self.assertEqual(self.clicks, [])

    def test_a_session_list_not_read_stops_before_anything_is_clicked(self):
        result = self.name([[row(AUTO, 0.06, 0.20, 0.24, 0.23)]])
        self.assertEqual(result["reason"], "no_list")
        self.assertEqual(self.clicks, [])

    def test_a_chat_whose_title_or_member_count_is_not_the_groups_is_left_with_esc(self):
        result = self.name([self.session(), self.session(), [*OPENED[:2], title_row(AUTO + "(4)"), MORE]])
        self.assertEqual(result["reason"], "wrong_chat")
        self.assertEqual(len(self.clicks), 1)
        self.assertEqual(self.typed()[-1], ("key", VK_ESCAPE))
        self.setUp()
        result = self.name([self.session(), self.session(), [*OPENED[:2], title_row("别的群(3)"), MORE]])
        self.assertEqual(result["reason"], "wrong_chat")

    def test_a_title_read_with_one_stray_latin_letter_is_the_group_when_names_and_count_are_exact(self):
        """PC try 6, 2026-12-04: the right group opened, its title 「中中、中中中 (3)」 read as 「a中中、中中中（3）」."""
        opened = [*OPENED[:2], title_row("a" + AUTO + "（3）"), MORE]
        flow = self.flow()
        flow[2] = opened
        result = self.name(flow, dry_run=True)
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        self.assertIn("the group opened: its title read as a中中中中、中中中中（9） with 1 stray latin letter, taken because "
                      "the names and the member count (3) are exact and no other group with no name reads as close",
                      result["steps"])
        for title in ("a" + AUTO + "(4)",                 # the count not the group's
                      "ab" + AUTO + "(3)",                # two letters
                      "老板测试、小美测试试(3)",            # a Han character more
                      "a" + AUTO,                         # no count read: not relaxed
                      "老板测试、小美测(3)"):               # one less
            self.setUp()
            flow = self.flow()
            flow[2] = [*OPENED[:2], title_row(title), MORE]
            result = self.name(flow, dry_run=True)
            self.assertEqual(result["reason"], "wrong_chat", title)
        self.setUp()
        # another group with no name whose row the slipped title fits as well: refused
        session = [SEARCH, row("测试群", 0.06, 0.12, 0.2, 0.15), row(AUTO + "、商务号…", 0.06, 0.20, 0.24, 0.23)]
        result = self.name([session, session, [*OPENED[:2], title_row("a" + AUTO + "(3)"), MORE]],
                           others=[["老板测试", "小美测试", "别人测试"]])
        self.assertEqual(result["reason"], "wrong_chat")
        self.assertIn("another group with no name reads as close", " ".join(result["steps"]))

    def test_the_more_button_wechat_draws_as_three_dots_is_found_by_its_picture(self):
        """PC try 6: the 「…」 is an icon; OCR may not read it.  Three small dark dots side by side at the title bar's
        right end are it; nothing else is clicked for it."""
        image = Image.new("RGB", (1000, 800), (250, 250, 250))
        draw = ImageDraw.Draw(image)
        for k in range(3):
            draw.rectangle((950 + 6 * k, 30, 952 + 6 * k, 33), fill=(40, 40, 40))      # (3 x 4 dots, 3 apart)
        draw.rectangle((880, 22, 900, 42), fill=(40, 40, 40))                            # (another icon)
        flow = self.flow()
        flow[2] = OPENED[:3]                                                             # (no 「…」 read)
        chores = self.make_chores(*flow, image=image)
        result = self.run_win32(lambda: chores.name_group(MEMBERS, 3, NEW_NAME, dry_run=True))
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        self.assertIn("the chat's 「…」 found by its picture (three dots) at (0.958,0.040)", result["steps"])
        self.assertEqual(self.clicks[1], (957, 32))                                     # (the middle dot)
        dots = chat_chores._more_by_picture(image, [title_row(AUTO + "(3)")])
        assert dots is not None
        two = Image.new("RGB", (1000, 800), (250, 250, 250))
        draw = ImageDraw.Draw(two)
        for k in range(2):                                                               # (two dots: not it)
            draw.rectangle((950 + 6 * k, 30, 952 + 6 * k, 33), fill=(40, 40, 40))
        self.assertIsNone(chat_chores._more_by_picture(two, [title_row(AUTO + "(3)")]))
        self.assertIsNone(chat_chores._more_by_picture(None, [title_row(AUTO + "(3)")]))

    def test_the_panel_counts_cut_and_slipped_member_names_and_says_what_it_read(self):
        assert chat_chores._member_read("小美…", {"小美测试", "老板测试"}) == "小美测试"
        assert chat_chores._member_read("a小美测试", {"小美测试"}) == "小美测试"
        assert chat_chores._member_read("小…", {"小美测试", "小红测试"}) == ""        # (two begin so)
        assert chat_chores._member_read("别人测试", {"小美测试"}) == ""
        panel = [row("老板…", 0.75, 0.15, 0.82, 0.18), row("b小美测试", 0.84, 0.15, 0.91, 0.18), LABEL, VALUE]
        result = self.name(self.flow(panel=[*OPENED, *panel]), dry_run=True)
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        steps = " ".join(result["steps"])
        self.assertIn("the panel: 群聊名称 read at (0.800,0.415), 5 row(s) in its column, 2 of the group's members' names "
                      "read in it (2 needed)", steps)
        self.assertIn("群聊名称's value: 中中中中、中中中中 at (0.850,0.455) (under the label)", steps)

    def test_the_panel_of_the_real_pc_reads_joined_names_and_the_hint_for_no_name(self):
        """Real PC 2026-12-05 (the first tries that reached the panel, twice ``no_panel`` with 1 of 2 names): the names
        under the pictures are one line to OCR, a space after every Chinese character (Windows gives a line so), and
        the one member counted was this account's own name under 我在本群的昵称; under 群聊名称 stood WeChat's grey
        hint, no name."""
        keys = {"小美测试", "老板测试", "商务号测试"}
        read = chat_chores._members_read
        assert read("老 板 测 试 小 美 测 试 商 务 号 测 试 添 加", keys, joined=True) == keys
        assert read("老 板 测 试 小 美 测 试 商 务 号 测 试 添 加", keys) == set()        # (not above the label: whole rows)
        assert read("老 板 测 试", keys) == {"老板测试"} == read("老 板 测 试", keys, joined=True)
        assert read("别 人 测 试 路 人 测 试 添 加", keys, joined=True) == set()
        assert read("老 板 测 试 小 美 测 … 添 加", keys, joined=True) == {"老板测试", "小美测试"}     # (a name cut off)
        assert read("老 板 测 试 小 美 … 添 加", keys, joined=True) == {"老板测试"}       # (two characters before it: not enough)
        assert read("小 美 测 … 添 加", {"小美测试", "小美测验"}, joined=True) == set()   # (two begin so)
        assert read("A 添 加", {"a", "老板测试"}, joined=True) == set()                   # (one character: never by a part)
        assert chat_chores.no_name_hint("修 改 后 ， 将 在 群 内 通 知 其 他 成 员")
        assert chat_chores.no_name_hint("修改后,将在群内通知其他成页")                  # (one character slipped)
        for name in ("测试帽子&小美测试", "老板测试、小美测试", "群内通知", "", "修改"):
            assert not chat_chores.no_name_hint(name), name
        grid = row("老 板 测 试 小 美 测 试 商 务 号 测 试 添 加", 0.75, 0.15, 0.95, 0.18)
        hint = row("修 改 后 ， 将 在 群 内 通 知 其 他 成 员", 0.75, 0.44, 0.95, 0.47)
        mine = [row("我 在 本 群 的 昵 称", 0.75, 0.60, 0.85, 0.63), row("商 务 号 测 试", 0.75, 0.64, 0.85, 0.67)]
        result = self.name(self.flow(panel=[*OPENED, grid, LABEL, hint, *mine]), dry_run=True)
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        self.assertIn("3 of the group's members' names read in it (2 needed)", " ".join(result["steps"]))
        self.setUp()
        named = row("测 试 帽 子 & 小 美 测 试", 0.75, 0.44, 0.95, 0.47)                # (a name stands there: not renamed)
        result = self.name(self.flow(panel=[*OPENED, grid, LABEL, named, *mine]))
        self.assertEqual(result["reason"], "has_name")
        self.setUp()
        other = row("别 人 测 试 路 人 测 试 添 加", 0.75, 0.15, 0.95, 0.18)            # (another group's panel: our own name only)
        result = self.name(self.flow(panel=[*OPENED, other, LABEL, hint, *mine]))
        self.assertEqual(result["reason"], "no_panel")
        steps = " ".join(result["steps"])
        self.assertIn("1 of the group's members' names read in it (2 needed)", steps)
        self.assertIn("the panel above 群聊名称 read as: ", steps)
        self.assertNotIn("别人", steps.replace(" ", ""))

    def test_the_panel_esc_leaves_open_is_closed_by_the_more_button_and_seen_closed(self):
        """Real PC 2026-12-05 (try 10, ``tried``): Esc cancelled the name's field and WeChat 4.1 kept 聊天信息 open: the
        chat's 「…」 is clicked once more, and what the window shows after is said, never assumed."""
        rest = [row("群 公 告", 0.75, 0.50, 0.82, 0.53), row("备 注", 0.75, 0.56, 0.80, 0.59),
                row("消 息 免 打 扰", 0.75, 0.70, 0.85, 0.73)]
        hint = row("修 改 后 ， 将 在 群 内 通 知 其 他 成 员", 0.75, 0.44, 0.95, 0.47)
        shown = [*OPENED, *PANEL[:3], hint, *rest]
        field = [*OPENED, *PANEL[:3], *rest]                                           # (the field in edit: the hint gone)
        result = self.name([self.session(), self.session(), OPENED, shown, field, field, OPENED], dry_run=True)
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        self.assertEqual(self.clicks[2:], [self.at(hint), self.at(MORE)])
        self.assertEqual(self.window.pasted, [])
        steps = result["steps"]
        self.assertIn("the panel is still open after Esc: the chat's 「…」 clicked once more", steps)
        self.assertEqual(steps[-2:], ["the panel closed", "a try: closed without typing"])
        self.setUp()                                   # Esc alone closed it (another WeChat): 「…」 is not clicked again
        result = self.name([self.session(), self.session(), OPENED, shown, field, OPENED], dry_run=True)
        self.assertEqual(self.clicks[2:], [self.at(hint)])
        self.assertIn("the panel closed", result["steps"])
        self.setUp()                                   # still there after both: said so, nothing more clicked
        result = self.name([self.session(), self.session(), OPENED, shown, field], dry_run=True)
        self.assertEqual(self.clicks[2:], [self.at(hint), self.at(MORE)])
        self.assertIn("the panel is STILL OPEN after Esc and 「…」: left as it is", result["steps"])
        self.setUp()                                   # the panel open already (left so): 「…」 only to close it
        result = self.name([self.session(), self.session(), shown, shown, field, field, OPENED], dry_run=True)
        self.assertEqual((result["ok"], result["reason"]), (True, "tried"), result)
        self.assertEqual(self.clicks[1:], [self.at(hint), self.at(MORE)])
        self.assertIn("the panel is open already: 「…」 not clicked", result["steps"])
        self.assertEqual(result["steps"][-2], "the panel closed")
        self.setUp()                                   # a real rename ends the same way
        typed = [*OPENED, *PANEL[:3], row(NEW_NAME, 0.75, 0.44, 0.92, 0.47), *rest]
        result = self.name([self.session(), self.session(), OPENED, shown, field, typed, typed, typed, OPENED])
        self.assertEqual((result["ok"], result["reason"]), (True, "typed"), result)
        self.assertEqual(self.clicks[2:], [self.at(hint), self.at(MORE)])
        self.assertEqual(result["steps"][-1], "the panel closed")

    def test_a_steps_rows_in_the_log_show_only_the_windows_own_words(self):
        """Real PC 2026-12-05: WeChat's line 「"…"邀请你和"…"加入了群聊」 was logged as read (it holds 「群聊」)."""
        rows = [row("0搜索群成员", 0.75, 0.10, 0.95, 0.13), LABEL, row("群 公 告", 0.75, 0.50, 0.82, 0.53),
                row('"老板测试"邀请你和"小美测试"加入了群聊', 0.4, 0.14, 0.8, 0.16), row("小美测试的群聊", 0.3, 0.3, 0.5, 0.33),
                row("搜索小美测试", 0.05, 0.03, 0.25, 0.06)]
        said = chat_chores._shapes(rows)
        for word in ("搜索群成员", "群聊名称", "群公告"):
            self.assertIn(word, said)
        for name in ("老板", "小美", "测试", "邀请", "群聊@"):
            self.assertNotIn(name, said)

    def test_a_panel_without_its_label_or_the_groups_members_is_not_used(self):
        result = self.name(self.flow(panel=[*OPENED, row("老板测试", 0.75, 0.15, 0.82, 0.18)]))
        self.assertEqual(result["reason"], "no_panel")
        self.assertEqual(len(self.clicks), 2)                                           # the row and 「…」, no more
        self.setUp()
        result = self.name(self.flow(panel=[*OPENED, LABEL, VALUE, row("别人测试", 0.75, 0.15, 0.82, 0.18)]))
        self.assertEqual(result["reason"], "no_panel")
        self.assertEqual(self.window.pasted, [])

    def test_the_next_row_of_the_panel_or_a_name_shown_is_never_taken_for_the_field(self):
        """Review 2026-12-03 #2: 「群公告」 under 群聊名称 is no value; a name shown there is not renamed; 「未命名」 is."""
        notice = row("群公告", 0.75, 0.44, 0.85, 0.47)
        result = self.name(self.flow(panel=[*OPENED, *PANEL[:3], notice]))
        self.assertEqual(result["reason"], "no_field")
        self.assertEqual(self.clicks[2:], [self.at(MORE)])          # (never the notice: 「…」 once more, to close the panel)
        self.setUp()
        named = row("老板起的群名", 0.75, 0.44, 0.95, 0.47)
        result = self.name(self.flow(panel=[*OPENED, *PANEL[:3], named]))
        self.assertEqual(result["reason"], "has_name")
        self.assertEqual(len(self.clicks), 2)
        self.setUp()
        unnamed = row("未命名", 0.75, 0.44, 0.85, 0.47)
        result = self.name(self.flow(panel=[*OPENED, *PANEL[:3], unnamed]))
        self.assertTrue(result["ok"], result)
        self.assertEqual(self.clicks[2], self.at(unnamed))

    def test_a_name_read_back_with_something_more_is_not_confirmed(self):
        """Review 2026-12-03 #2: the field must read the name exactly (not 「…群名老板测试、小美测试」 appended)."""
        appended = [*OPENED, *PANEL[:3], row(NEW_NAME + AUTO, 0.75, 0.44, 0.99, 0.47)]
        result = self.name(self.flow(typed_rows=appended))
        self.assertEqual(result["reason"], "not_typed")
        self.assertNotIn(("key", VK_RETURN), self.typed())

    def test_wechat_refusing_the_rename_types_nothing(self):
        refused = [*OPENED, *PANEL, row("仅群主或管理员可以修改群名称", 0.4, 0.5, 0.7, 0.53)]
        result = self.name([self.session(), self.session(), OPENED, [*OPENED, *PANEL], refused])
        self.assertEqual(result["reason"], "refused")
        self.assertEqual(self.window.pasted, [])
        self.assertNotIn(("key", VK_RETURN), self.typed())

    def test_the_name_landing_in_the_chats_input_box_is_cleared_and_never_sent(self):
        elsewhere = [*OPENED, *PANEL, row(NEW_NAME, 0.30, 0.85, 0.50, 0.88)]
        result = self.name(self.flow(typed_rows=elsewhere))
        self.assertEqual(result["reason"], "typed_elsewhere")
        self.assertNotIn(("key", VK_RETURN), self.typed())
        self.assertEqual(self.typed()[-5:], [("combo", CTRL, KEY_A), ("key", VK_BACK), ("key", VK_ESCAPE),
                                             ("key", VK_ESCAPE), ("key", VK_ESCAPE)])

    def test_a_window_appearing_while_typing_into_the_panel_stops_it(self):
        """Review 2026-12-03 #1: a window that appeared after the click on the field (not the name's dialog): keys may
        go there, so nothing is typed, and it is not closed."""
        chores = self.make_chores(*self.flow())
        self.desktop.on_click = [lambda: None, lambda: None,
                                 lambda: self.desktop.add(OTHER_WINDOW, title="别的", rect=(300, 200, 700, 500))]
        result = self.run_win32(lambda: chores.name_group(MEMBERS, 3, NEW_NAME))
        self.assertEqual(result["reason"], "unknown_window")
        self.assertEqual(self.window.pasted, [])
        self.assertIn(OTHER_WINDOW, self.desktop.windows)

    def test_a_name_not_read_back_after_typing_is_cancelled(self):
        result = self.name(self.flow(typed_rows=[*OPENED, *PANEL]))
        self.assertEqual(result["reason"], "not_typed")
        self.assertNotIn(("key", VK_RETURN), self.typed())

    # WeChat 4.1's question after Enter (real PC 2026-12-06, the owner's screenshot 2026-12-07): 「修改群聊名称？」, a green
    # 修改 and a grey 取消 side by side under it; the name sat in the field until the owner clicked 修改.
    ASK = [row("修改群聊名称？", 0.40, 0.42, 0.62, 0.46), row("修改", 0.38, 0.52, 0.48, 0.56),
           row("取消", 0.52, 0.52, 0.62, 0.56)]

    def test_wechat_asking_whether_to_rename_gets_its_修改_clicked(self):
        screens = self.flow(after=[*OPENED, *PANEL, *self.ASK])
        result = self.name([*screens, [*OPENED, *PANEL]])
        self.assertEqual((result["ok"], result["reason"]), (True, "typed"), result)
        self.assertEqual(self.clicks[3], self.at(self.ASK[1]))                       # 修改, where it was read
        self.assertNotIn(self.at(self.ASK[2]), self.clicks)                          # (never 取消)
        self.assertIn("WeChat asked 「修改群聊名称？」: 修改 clicked", result["steps"])
        self.assertEqual(self.typed()[:4], [("combo", CTRL, 0x31), ("combo", CTRL, KEY_A), ("combo", CTRL, KEY_V),
                                            ("key", VK_RETURN)])

    def test_the_question_in_a_window_of_its_own_gets_its_修改_clicked_there(self):
        """The main window's picture (PrintWindow) does not show a window on top of it: the question may be one."""
        ask_window = 704
        chores = self.make_chores(*self.flow(), self.ASK, [*OPENED, *PANEL])
        real = self._key_event

        def key(event):
            real(event)
            if event == ("key", VK_RETURN):
                self.desktop.add(ask_window, title="微信", rect=(300, 250, 700, 450))
        self._key_event = key
        result = self.run_win32(lambda: chores.name_group(MEMBERS, 3, NEW_NAME))
        self.assertEqual((result["ok"], result["reason"]), (True, "typed"), result)
        self.assertEqual(self.clicks[3], self.at(self.ASK[1], (300, 250, 700, 450)))
        self.assertIn(ask_window, self.ocr.hwnds)
        self.assertIn("WeChat's question is a window of its own (title generic)", result["steps"])

    def test_a_chat_window_that_opens_is_never_read_for_the_question(self):
        chores = self.make_chores(*self.flow(), self.ASK, [*OPENED, *PANEL])
        real = self._key_event

        def key(event):
            real(event)
            if event == ("key", VK_RETURN):
                self.desktop.add(705, title="达人朋友群", rect=(300, 250, 700, 450))       # a chat's own window
        self._key_event = key
        result = self.run_win32(lambda: chores.name_group(MEMBERS, 3, NEW_NAME))
        self.assertEqual((result["ok"], result["reason"]), (True, "typed"), result)
        self.assertNotIn(705, self.ocr.hwnds)
        self.assertNotIn(self.at(self.ASK[1], (300, 250, 700, 450)), self.clicks)    # (nothing clicked in it)
        self.assertIn(705, self.desktop.windows)                                     # (nor closed)

    def test_the_question_without_its_修改_read_clicks_nothing_and_cancels(self):
        for ask in ([self.ASK[0]], [self.ASK[0], self.ASK[1]],                       # no button; 修改 with no 取消 by it
                    [self.ASK[0], row("修改", 0.38, 0.30, 0.48, 0.34), self.ASK[2]],    # 修改 above the question
                    [self.ASK[0], row("修改", 0.05, 0.52, 0.10, 0.56), row("取消", 0.06, 0.60, 0.12, 0.64)]):
            self.setUp()
            result = self.name(self.flow(after=[*OPENED, *PANEL, *ask]))
            self.assertEqual(result["reason"], "ask_unanswered", ask)
            self.assertEqual(len([c for c in self.clicks if c in (self.at(r) for r in ask)]), 0)
            self.assertIn(("key", VK_ESCAPE), self.typed()[4:])
            self.assertIn("群名没改", result["message"])

    def test_the_question_still_there_after_修改_is_cancelled_and_said(self):
        screens = self.flow(after=[*OPENED, *PANEL, *self.ASK])
        result = self.name([*screens, [*OPENED, *PANEL, *self.ASK]])
        self.assertEqual(result["reason"], "ask_stays")
        self.assertEqual(self.clicks[3], self.at(self.ASK[1]))
        self.assertIn("还在问", result["message"])

    def test_the_panels_own_label_and_the_name_dialog_are_never_the_question(self):
        """「群聊名称」 (the panel's label) has no 修改 in it; the name's own dialog titled 「修改群聊名称」 with 确定 / 取消
        is the dialog, not the question (its 确定 is clicked once, as before)."""
        self.assertEqual(chat_chores.name_ask([*PANEL, row("取消", 0.52, 0.52, 0.62, 0.56)]), (None, None))
        self.assertEqual(chat_chores.name_ask([row("修改群聊名称?", 0.4, 0.42, 0.6, 0.46)])[0]["t"], "修改群聊名称?")
        dialog_rows = [row("修改群聊名称", 0.1, 0.05, 0.5, 0.12), row("确定", 0.4, 0.8, 0.55, 0.9),
                       row("取消", 0.6, 0.8, 0.75, 0.9)]
        typed = [*dialog_rows, row(NEW_NAME, 0.1, 0.4, 0.6, 0.45)]
        result = self.name([self.session(), self.session(), OPENED, [*OPENED, *PANEL], dialog_rows, typed, typed],
                           dialog="修改群聊名称")
        self.assertEqual((result["ok"], result["reason"]), (True, "typed"), result)
        dialog_clicks = [c for c in self.clicks if c == self.at(dialog_rows[1], (300, 200, 700, 500))]
        self.assertEqual(len(dialog_clicks), 1)

    def test_a_refusal_after_confirming_says_so(self):
        result = self.name(self.flow(after=[*OPENED, *PANEL, row("只有群主才能修改群名称", 0.4, 0.5, 0.7, 0.53)]))
        self.assertEqual(result["reason"], "refused")

    def test_a_dialog_for_the_name_gets_the_paste_and_its_ok_button(self):
        dialog_rows = [row("修改群聊名称", 0.1, 0.05, 0.5, 0.12), row("确定", 0.6, 0.8, 0.75, 0.9)]
        typed = [*dialog_rows, row(NEW_NAME, 0.1, 0.4, 0.6, 0.45)]
        result = self.name([self.session(), self.session(), OPENED, [*OPENED, *PANEL], dialog_rows, typed, []],
                           dialog="修改群聊名称")
        self.assertEqual((result["ok"], result["reason"]), (True, "typed"), result)
        keys = [e for e in self.events if e[0] in ("key", "combo")]
        self.assertIn(("combo", CTRL, KEY_V, "front", DIALOG), keys)
        self.assertEqual(self.clicks[-1], self.at(dialog_rows[1], (300, 200, 700, 500)))   # 确定
        self.assertNotIn(("key", VK_RETURN, "front", HWND), keys)

    def test_a_dialog_that_comes_a_moment_late_is_still_found(self):
        """Review 2026-12-03 #1: the dialog is looked for a while, not once."""
        dialog_rows = [row("修改群聊名称", 0.1, 0.05, 0.5, 0.12), row("确定", 0.6, 0.8, 0.75, 0.9)]
        typed = [*dialog_rows, row(NEW_NAME, 0.1, 0.4, 0.6, 0.45)]
        chores = self.make_chores(self.session(), self.session(), OPENED, [*OPENED, *PANEL], dialog_rows, typed, [])
        slept = []
        chores._sleep = lambda s: slept.append(s) or (len(slept) == 8 and self.desktop.add(
            DIALOG, title="修改群聊名称", rect=(300, 200, 700, 500)))
        result = self.run_win32(lambda: chores.name_group(MEMBERS, 3, NEW_NAME))
        self.assertEqual((result["ok"], result["reason"]), (True, "typed"), result)
        self.assertIn(("combo", CTRL, KEY_V, "front", DIALOG), [e for e in self.events if e[0] == "combo"])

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

    def show_chat(self, name, present, **kw):
        self.calls.append(("chat", name, kw))
        return {"ok": True, "reason": "chat"}


GROUP = "12345678901@chatroom"
OTHER = "98765432101@chatroom"
OLD = "55555555501@chatroom"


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
    people = {OTHER: [{"wxid": "x", "name": "别人测试"}, {"wxid": "y", "name": "小美测试"},
                      {"wxid": "wxid_boss01", "name": "老板测试"}],
              "far@chatroom": [{"wxid": "z", "name": "别人测试"}, {"wxid": "y", "name": "小美测试"}]}
    unnamed = [{"chat": OTHER, "name": ""}, {"chat": "far@chatroom", "name": ""},
               {"chat": "named@chatroom", "name": "测试群"}]
    with patch.object(backend, "_display_names", return_value={}), \
         patch.object(backend, "group_members", side_effect=lambda chat: members if chat == GROUP else people[chat]), \
         patch.object(backend, "recent_groups", return_value=unnamed):
        assert backend.name_group(GROUP, NEW_NAME, dry_run=True)["ok"] is True
    # (every group with no name is looked at, review 2026-12-03 #10; only the ones sharing two names or more with
    # this one could show the same row)
    assert chores.calls == [("name", ["老板测试", "小美测试", "商务号测试"], 3, NEW_NAME,
                             {"others": [["别人测试", "小美测试", "老板测试"]], "dry_run": True})]
    with patch.object(backend, "_display_names", return_value={}), \
         patch.object(backend, "group_members", side_effect=lambda chat: members if chat == GROUP else None), \
         patch.object(backend, "recent_groups", return_value=unnamed):
        assert backend.name_group(GROUP, NEW_NAME)["reason"] == "unreadable"   # (another one's members not read)
    many = [{"chat": f"g{n}@chatroom", "name": ""} for n in range(201)]
    with patch.object(backend, "_display_names", return_value={}), \
         patch.object(backend, "group_members", return_value=members), \
         patch.object(backend, "recent_groups", return_value=many):
        assert backend.name_group(GROUP, NEW_NAME)["reason"] == "too_many"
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
    assert chores.calls == [("record", CHAT, TITLE, {"newest": True, "wait": 3, "is_group": False, "others": []}),
                            ("record", CHAT, TITLE, {"newest": False, "is_group": False, "others": []})]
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
    assert chores.calls == [("picture", CHAT, "/tmp/thumb.jpg", {"is_group": False, "others": []})]
    with patch.object(backend, "_peek_message", return_value=({"msg_type": 1}, {})):
        assert backend.open_chat_picture("wxid_her01", "m2", lambda: False)["reason"] == "not_found"


def test_the_backend_opens_a_chat_alone_by_its_name_only(backend):
    """取图排队's rung b (PRM_PICTURE_FETCH, 2026-12-08): the chat opened by its name so its pane's pictures download."""
    assert backend.open_chat_pictures("wxid_her01", lambda: False)["reason"] == "no_chores"
    chores = FakeChores()
    backend.set_window_chores(chores)
    backend._chat_names["wxid_her01"] = CHAT
    assert backend.open_chat_pictures("wxid_her01", lambda: False, wait=2)["ok"] is True
    assert chores.calls == [("chat", CHAT, {"wait": 2, "is_group": False, "others": []})]
    assert backend.open_chat_pictures(GROUP, lambda: False)["reason"] == "no_name"    # (by its id: never)
    assert len(chores.calls) == 1


def test_the_backend_hands_the_chore_the_other_chats_it_knows_to_judge_the_title_by(backend):
    """Real PC 2026-12-04: a title read with an OCR slip is the chat only when no other chat reads as well; the
    backend knows the others (read by this run, the session list, the console's list), groups and private chats."""
    chores = FakeChores()
    backend.set_window_chores(chores)
    backend._chat_names.update({"named@chatroom": PC_GROUP, "wxid_her01": "ABC7DE小美直播25"})
    backend._chat_is_group["named@chatroom"] = True
    backend._session_names = {"wxid_sis01": "ABC7DF&小美直播25%", "named@chatroom": PC_GROUP}
    record = {"msg_type": 49, "content": "[文件]", "file_name": "",
              "special": {"type": "19", "record": {"title": TITLE, "items": [{"name": "小美测试", "text": "[图片]"}]}}}
    with patch.object(backend, "_peek_message", return_value=(record, {})), \
         patch.object(backend, "_newest_record_titled", return_value="m1"), \
         patch.object(backend, "_listed_private_names", return_value={"wxid_x01": "别人测试"}):
        backend.open_record_pictures("named@chatroom", "m1", lambda: False)
    (_, name, _, kw), = chores.calls
    assert name == PC_GROUP and kw["is_group"] is True
    assert sorted(kw["others"]) == sorted([("ABC7DE小美直播25", False), ("ABC7DF&小美直播25%", False),
                                           ("别人测试", False)])         # (not itself, not a group known by its id)


def test_the_backend_never_tries_a_group_too_far_down_the_session_list(backend):
    """Real PC 2026-12-04: the group asked for was not on the first screen; the chore scrolls a few screens at most."""
    chores = FakeChores()
    backend.set_window_chores(chores)
    members = [{"wxid": "wxid_boss01", "name": "老板测试"}, {"wxid": "wxid_her01", "name": "小美测试"}]
    far = [{"chat": f"wxid_x{n:03d}"} for n in range(70)]
    for chats, want in ((far[:5] + [{"chat": GROUP}], "typed"), (far + [{"chat": GROUP}], "too_far"),
                        (None, "typed"), (far, "typed")):                 # (not known where it is: tried)
        with patch.object(backend, "_display_names", return_value={}), \
             patch.object(backend, "group_members", return_value=members), \
             patch.object(backend, "recent_groups", return_value=[]), \
             patch.object(backend, "recent_chats", return_value=chats):
            out = backend.name_group(GROUP, NEW_NAME)
        assert out["reason"] == want, (len(chats or []), out)
    assert len(chores.calls) == 3 and "71" in backend_too_far_message(backend, far, members)


def backend_too_far_message(backend, far, members):
    with patch.object(backend, "_display_names", return_value={}), \
         patch.object(backend, "group_members", return_value=members), \
         patch.object(backend, "recent_groups", return_value=[]), \
         patch.object(backend, "recent_chats", return_value=far + [{"chat": GROUP}]):
        return backend.name_group(GROUP, NEW_NAME)["message"]


def test_a_picture_that_did_not_come_is_diagnosed_without_a_name(backend, tmp_path):
    """PC try 4, 2026-12-04: 「the file did not come」; did it come late, elsewhere, or not at all?  The message's own
    files before and after (kind, size, time) and the files written meanwhile (where, kind): numbers only."""
    import hashlib
    import os
    chat = "wxid_her01"
    name = "a" * 32
    attach = tmp_path / "wxid_me01_ab12" / "msg" / "attach"
    folder = attach / hashlib.md5(chat.encode()).hexdigest() / "2026-12" / "Img"
    folder.mkdir(parents=True)
    (folder / f"{name}_t.dat").write_bytes(b"x" * 300)
    os.utime(folder / f"{name}_t.dat", (1_796_300_000, 1_796_300_000))      # (the thumbnail: there since the message)
    old = folder.parent.parent / "old.dat"
    old.write_bytes(b"y" * 300)
    os.utime(old, (1_700_000_000, 1_700_000_000))

    class Late(FakeChores):
        def open_picture(self, name_, present, thumb, **kw):
            (folder / f"{name}_h.dat").write_bytes(b"z" * 500)                  # (it came, under the HD name)
            return {"ok": False, "reason": "not_downloaded", "message": "", "steps": ["the viewer closed"]}

    backend.set_window_chores(Late())
    backend._chat_names[chat] = CHAT
    message = {"msg_type": 3, "media_names": [name], "timestamp": 1_796_300_000}             # (2026-12-03)
    with patch.object(backend, "_peek_message", return_value=(message, {})), \
         patch.object(backend, "chat_image", return_value=None), \
         patch.object(backend, "_peek_attach_roots", return_value=[attach]):
        out = backend.open_chat_picture(chat, "m2", lambda: False)
    before, written = out["steps"][1], out["steps"][2]
    assert before.startswith("diagnosis: the message's own files before: _t 300 B at ") and "; after: _h 500 B" in before
    assert written == ("diagnosis: files written under WeChat's account folder since the window was touched: "
                       "1 _h .dat in this chat's attach")
    assert name not in " ".join(out["steps"]) and CHAT not in " ".join(out["steps"])


def test_the_backend_says_whether_a_pictures_own_file_is_there(backend):
    with patch.object(backend, "_peek_message", return_value=({"msg_type": 3}, {})), \
         patch("src.wechat.media.find_recent_image_path", side_effect=["/tmp/full.jpg", ""]) as lookup:
        assert backend.picture_present("wxid_her01", "m2") is True
        assert backend.picture_present("wxid_her01", "m2") is False
    assert lookup.call_args[0][0].image_allow_thumbnail is False               # (a thumbnail is not the picture)
    with patch.object(backend, "_peek_message", return_value=({"msg_type": 1}, {})):
        assert backend.picture_present("wxid_her01", "m2") is False


def test_the_backend_knows_its_poll_thread_and_a_refusal_never_carries_the_chats_name(backend):
    """Review 2026-12-03 #6: ``on_poll_thread`` (PRM never drives the window from there); #11: the namesake refusal's
    words hold the chat's name: they are never handed on."""
    import threading
    assert backend.on_poll_thread() is False
    backend._poll_ident = threading.get_ident()
    assert backend.on_poll_thread() is True
    seen = []
    other = threading.Thread(target=lambda: seen.append(backend.on_poll_thread()))
    other.start()
    other.join()
    assert seen == [False]
    chores = FakeChores()
    backend.set_window_chores(chores)
    backend._chat_names.update({"wxid_her01": CHAT, "wxid_her02": CHAT})            # (two chats of that name)
    with patch.object(backend, "_peek_message", return_value=({"msg_type": 3}, {})):
        out = backend.open_chat_picture("wxid_her01", "m2", lambda: False)
    assert out["reason"] == "no_name" and CHAT not in out["message"] and chores.calls == []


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
        # (the session list, the one active last first: the group with no name 2nd, the old one 30th)
        chats = [{"chat": "wxid_her01", "name": CHAT, "kind": "private"}, {"chat": GROUP, "name": "", "kind": "group"}]
        chats += [{"chat": f"wxid_x{n:02d}", "name": f"别人{n}", "kind": "private"} for n in range(27)]
        chats += [{"chat": OLD, "name": "", "kind": "group"}, {"chat": "named@chatroom", "name": "测试群", "kind": "group"}]
        return [c for c in chats if not query or query in c["name"]]

    def chat_lines(self, chat, last):
        return {"lines": [{"id": "r1", "kind": "record", "at": 1_700_000_000}, {"id": "p1", "kind": "image", "at": 0},
                          {"id": "t1", "kind": "text", "at": 0}]}

    def recent_groups(self, limit=0):
        return [{"chat": OLD, "name": "", "size": 4, "last_at": 1_600_000_000},
                {"chat": GROUP, "name": "", "size": 3, "last_at": 1_700_000_000},
                {"chat": "named@chatroom", "name": "测试群", "size": 5, "last_at": 1_700_000_500}]

    def open_record_pictures(self, chat, message_id, present, wait=None):
        self.calls.append(("record", chat, message_id, wait))
        return {"ok": True, "reason": "opened", "message": "打开过聊天记录", "steps": ["the chat opened", "closed"]}

    def open_chat_picture(self, chat, message_id, present, wait=None):
        self.calls.append(("picture", chat, message_id, wait, present()))
        return {"ok": False, "reason": "not_visible", "message": "聊天里没认准这张图在哪儿", "steps": []}

    def picture_present(self, chat, message_id):
        self.asked = getattr(self, "asked", 0) + 1
        return False

    def name_group(self, chat, name, dry_run=False):
        self.calls.append(("name", chat, dry_run))
        return {"ok": True, "reason": "tried", "message": "试过了", "steps": ["the panel"]}


def run_tool(tool, backend, running=False, **args):
    out = []
    values = {"open_try": None, "name_try": None, "what": "record", "bot_dir": "", **args}
    code = tool._chore_try(SimpleNamespace(**values), backend=backend, engine=None, out=out.append,
                           running=lambda: running)
    return code, "\n".join(out)


def test_an_open_try_opens_the_newest_record_by_the_chats_name_and_prints_no_name(tool):
    backend = ToolBackend()
    code, out = run_tool(tool, backend, open_try=CHAT)
    assert code == 0 and backend.calls == [("record", "wxid_her01", "r1", tool.TRY_WAIT_SEC)]
    assert "step 1: the chat opened" in out and "Result: ok=True, reason=opened" in out
    assert CHAT not in out and "wxid_her01" not in out and isinstance(backend.chores, ChatChores)
    code, out = run_tool(tool, backend, open_try="wxid_her01", what="picture")
    # (PC try 4: the try asked nothing and said 「did not come」 always; it asks whether the picture's file is there)
    assert code == 1 and backend.calls[-1] == ("picture", "wxid_her01", "p1", tool.TRY_WAIT_SEC, False)
    assert tool.TRY_WAIT_SEC >= 10 and backend.asked == 2
    assert "closed once the picture's file is on this PC" in out
    code, out = run_tool(tool, backend, open_try="别人测试")
    assert code == 1 and "give its id" in out


def test_a_try_is_refused_while_the_bot_is_running(tool):
    """Review 2026-12-03 #11: both drive the same window: nothing is opened, the backend is never asked."""
    backend = ToolBackend()
    for args in ({"open_try": CHAT}, {"name_try": "1"}):
        code, out = run_tool(tool, backend, running=True, **args)
        assert code == 2 and "the bot is running" in out and backend.calls == [] and backend.chores is None


def test_the_bots_status_says_whether_it_runs(tool):
    import json
    import threading
    from http.server import BaseHTTPRequestHandler, HTTPServer

    class Status(BaseHTTPRequestHandler):
        def do_GET(self):
            body = json.dumps({"running": True}).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass

    server = HTTPServer(("127.0.0.1", 0), Status)
    threading.Thread(target=server.handle_request, daemon=True).start()
    try:
        assert tool._bot_running(f"http://127.0.0.1:{server.server_port}/api/status") is True
    finally:
        server.server_close()
    assert tool._bot_running(f"http://127.0.0.1:{server.server_port}/api/status") is False   # (nobody answers)


def test_an_open_try_never_prints_the_chats_name_nor_its_id(tool):
    backend = ToolBackend()
    backend.open_record_pictures = lambda chat, mid, present, wait=None: {
        "ok": False, "reason": "no_name", "message": "这个聊天在微信里没有能搜到的名字（没有名字，或者和别的聊天重名），没有打开",
        "steps": []}
    code, out = run_tool(tool, backend, open_try=CHAT)
    assert code == 1 and CHAT not in out and "her01" not in out and "the private chat" in out


def test_a_name_try_lists_the_groups_with_no_name_and_tries_one_by_its_number_as_a_dry_run(tool):
    backend = ToolBackend()
    code, out = run_tool(tool, backend, name_try="list")
    assert code == 0 and "测试群" not in out and backend.calls == []
    # (real PC 2026-12-04: the one picked was not on the first screen; the one active last first, with its place)
    first, second = [line for line in out.splitlines() if line.startswith("  ")]
    assert first.startswith("  1. …45678901 (3 members, last active ")
    assert first.endswith("about row 2 of the session list: likely on its first screen)")
    assert second.startswith("  2. …55555501 (4 members, ")
    assert second.endswith("about row 30 of the session list: further down than the try scrolls)")
    code, out = run_tool(tool, backend, name_try="1")
    assert code == 0 and backend.calls == [("name", GROUP, True)] and "…45678901" in out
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
    bot._wire_window_chores(BotConfig(agent_send="on"), backend, prm=None)
    assert isinstance(backend.chores, ChatChores) and backend.chores._ocr is manager._ocr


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

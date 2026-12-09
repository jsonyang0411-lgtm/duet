"""读聊天's picture with the version of the file it came from (``X-Relay-Picture: original | thumbnail``, 2026-12-09): GET
/relay/chat/image answers a picture's THUMBNAIL when WeChat has not downloaded the original yet (``WcdbBackend.chat_image``
allows one: it has no screenshot to fall back on), and the agent must be able to tell, so it never takes a thumbnail for the
picture a creator sent.

The real WcdbBackend over the fake WeChat 4 database of tests/test_chat_peek.py (its fixtures), the real relay HTTP server.
Every name and id is made up.
"""

import urllib.request

import pytest

from test_boss_groups_backend import BOSS
from test_chat_peek import (JPEG, TOKEN, Bot, bots, chats, clock, db, picture_xml, put_picture, _in_tmp)  # noqa: F401


def picture_answer(bot, line_id):
    req = urllib.request.Request(f"{bot.url}/relay/chat/image?ref={bot.ref(BOSS)}&id={line_id}",
                                 headers={"Authorization": f"Bearer {TOKEN}"})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=10) as resp:
        return resp.status, resp.headers.get("X-Relay-Picture"), resp.read()


@pytest.mark.parametrize("name, version", [("b2c3d4e5f6.jpg", "original"), ("b2c3d4e5f6_t.jpg", "thumbnail"),
                                           ("b2c3d4e5f6_h.jpg", "original")])
def test_the_file_found_for_a_picture_says_which_version_it_is(tmp_path, chats, bots, clock, name, version):  # noqa: F811
    bot = bots(chats, tmp_path)
    put_picture(tmp_path, BOSS, clock.now - 20, name=name)
    picture = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"][-1]
    assert picture["has_image"]
    assert picture_answer(bot, picture["id"]) == (200, version, JPEG)


def test_with_both_files_there_the_original_is_the_one_served(tmp_path, chats, bots, clock):  # noqa: F811
    bot = bots(chats, tmp_path)
    put_picture(tmp_path, BOSS, clock.now - 20, name="b2c3d4e5f6_t.jpg", data=JPEG + b"thumb")
    put_picture(tmp_path, BOSS, clock.now - 20, name="b2c3d4e5f6.jpg")
    picture = bot.get(f"/relay/chat?ref={bot.ref(BOSS)}")[1]["lines"][-1]
    assert picture_answer(bot, picture["id"]) == (200, "original", JPEG)

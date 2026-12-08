"""读聊天 on the Mac (tools/claude_relay/peek.py, 2026-11-16): ``chats`` and ``read`` against a real relay HTTP server on
127.0.0.1 (the real WCDB backend over the fake WeChat 4 database of tests/test_chat_peek.py), run as the script, on
this venv's Python and on the Mac's system Python 3.9: one line per chat, a chat's lines oldest first with a forwarded
聊天记录 as an indented block, pictures saved under ~/.claude-relay/peek/<time>/ (folder 0700, files 0600), folders
older than 7 days removed at the start, and the exit codes (0 done, 2 usage, 3 the bot says no, 4 no bot).

Every name, id and number here is made up.
"""

import json
import os
import socket
import stat
import subprocess
import sys
import time
from pathlib import Path

import pytest

from test_boss_groups_backend import BOSS, BOSS_NAME, GROUP, GROUP_NAME, HER, HER_NAME, GroupDb
from test_chat_peek import (JPEG, OWN_NAME, RECORD_TITLE, TOKEN, TWIN, Bot, picture_xml, put_picture, record_msg,
                            the_record)
from test_new_friends import ME_SENDER, Clock

ROOT = Path(__file__).resolve().parents[1]
TOOL = ROOT / "tools" / "claude_relay" / "peek.py"
PYTHONS = [sys.executable] + (["/usr/bin/python3"] if os.path.exists("/usr/bin/python3") else [])
OFF_LINE = "CLAUDE_RELAY_READ_CHATS=*"


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def db(clock):
    """Her chat, the boss's (his words, a picture, the 聊天记录 he forwarded, our answer), her group and its twin."""
    d = GroupDb(clock)
    d.names.update({BOSS: BOSS_NAME, HER: HER_NAME, ME_SENDER: OWN_NAME})
    t = clock.now
    d.say(HER, HER, "你好", t - 600)
    d.group(GROUP, GROUP_NAME, [BOSS, HER, ME_SENDER], t - 3600)
    d.line(GROUP, HER, "这款还有吗", t - 500)
    d.group(TWIN, GROUP_NAME, [BOSS, ME_SENDER], t - 7200)
    d.say(BOSS, BOSS, "老师你看下这个\n她要的是白色", t - 120)
    d.say(BOSS, BOSS, record_msg(the_record()), t - 110, local_type=49)
    d.say(BOSS, BOSS, picture_xml(), t - 100, local_type=3)
    d.say(BOSS, ME_SENDER, "收到老板", t - 90)
    return d


@pytest.fixture(autouse=True)
def _in_tmp(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)


@pytest.fixture
def bots():
    made = []
    yield lambda *a, **kw: made.append(Bot(*a, **kw)) or made[-1]
    for bot in made:
        bot.relay.stop()


def config_file(tmp_path, url, token=TOKEN):
    """This Mac's config.json as the worker's: the relay's address, the token in a file of its own."""
    token_file = tmp_path / "token"
    token_file.write_text(token + "\n", encoding="utf-8")
    path = tmp_path / "config.json"
    path.write_text(json.dumps({"relay_url": url, "token_file": str(token_file)}), encoding="utf-8")
    return path


def tool(python, tmp_path, *args, config=None):
    """Run peek.py as a Claude session would: ``(exit code, stdout, stderr)``."""
    env = {k: v for k, v in os.environ.items() if k not in ("RELAY_URL", "RELAY_TOKEN")}
    env["CLAUDE_RELAY_HOME"] = str(tmp_path / "home")
    head = ["--config", str(config)] if config is not None else []
    done = subprocess.run([python, "-I", str(TOOL), *head, *args], capture_output=True, timeout=60, env=env)
    return done.returncode, done.stdout.decode("utf-8"), done.stderr.decode("utf-8")


def peek_folders(tmp_path):
    root = tmp_path / "home" / "peek"
    return sorted(p for p in root.iterdir() if p.is_dir()) if root.is_dir() else []


@pytest.mark.parametrize("python", PYTHONS, ids=lambda p: "system-python" if p == "/usr/bin/python3" else "venv")
def test_chats_lists_one_line_a_chat_and_words_narrow_it(tmp_path, db, bots, clock, python):
    bot = bots(db, tmp_path, read_chats="*")
    cfg = config_file(tmp_path, bot.url)
    code, out, err = tool(python, tmp_path, "chats", config=cfg)
    assert (code, err) == (0, "")
    rows = out.splitlines()
    today = time.strftime("%Y%m%d")       # (the tool's own rule: the hour of a line of today, the day of an older one;
    hhmm = lambda at: time.strftime(      # noqa: E731  in the two hours after midnight the oldest line is yesterday's)
        "%H:%M" if time.strftime("%Y%m%d", time.localtime(at)) == today else "%m-%d", time.localtime(at))
    assert rows[0] == f"{bot.ref(BOSS)}  私聊  {hhmm(int(clock.now - 90))}  {BOSS_NAME}"
    assert [row.split("  ")[1:] for row in rows[1:]] == [
        ["群聊", hhmm(int(clock.now - 500)), GROUP_NAME], ["私聊", hhmm(int(clock.now - 600)), HER_NAME],
        ["群聊", hhmm(int(clock.now - 7200)), GROUP_NAME]]
    assert all(wxid not in out for wxid in (BOSS, HER, GROUP, TWIN))
    code, out, _ = tool(python, tmp_path, "chats", "合作", "--limit", "1", config=cfg)
    assert (code, out) == (0, f"{bot.ref(GROUP)}  群聊  {hhmm(int(clock.now - 500))}  {GROUP_NAME}\n")
    code, out, _ = tool(python, tmp_path, "chats", "没有这个人", config=cfg)
    assert (code, out) == (0, "（没有对得上的聊天）\n")


@pytest.mark.parametrize("python", PYTHONS, ids=lambda p: "system-python" if p == "/usr/bin/python3" else "venv")
def test_read_prints_the_lines_oldest_first_the_record_whole_and_saves_the_pictures(tmp_path, db, bots, clock, python):
    bot = bots(db, tmp_path, read_chats="*")
    put_picture(tmp_path, BOSS, clock.now - 100)
    cfg = config_file(tmp_path, bot.url)
    old = tmp_path / "home" / "peek" / "20200101-000000"                 # a read of long ago: removed at the start
    recent = tmp_path / "home" / "peek" / time.strftime("%Y%m%d-%H%M%S", time.localtime(time.time() - 3600))
    other = tmp_path / "home" / "peek" / "mine"                           # not one of ours: never touched
    for folder in (old, recent, other):
        folder.mkdir(parents=True)
    code, out, err = tool(python, tmp_path, "read", BOSS_NAME, config=cfg)
    assert (code, err) == (0, "")
    at = lambda s: time.strftime("%m-%d %H:%M", time.localtime(int(clock.now - s)))  # noqa: E731
    [made] = [p for p in peek_folders(tmp_path) if p not in (recent, other)]
    picture = made / "01.jpg"
    assert out.splitlines() == [
        f"聊天：{BOSS_NAME}（私聊，ref {bot.ref(BOSS)}），最近 4 条，旧的在前",
        f"{at(120)} {BOSS_NAME}: 老师你看下这个",
        "    她要的是白色",
        f"{at(110)} {BOSS_NAME}: [聊天记录：{RECORD_TITLE}]",
        f"    2026-11-16 10:20 {HER_NAME}: " + ("想要白色那顶帽子，" * 150).rstrip(),
        "        电话 13800000000",
        f"    2026-11-16 10:21 {HER_NAME}: [图片]",
        f"    2026-11-16 10:22 {BOSS_NAME}: 好的，发七退四",
        f"    2026-11-16 10:23 {HER_NAME}: [聊天记录] 小美和商务的聊天记录",
        f"        2026-11-15 09:00 {HER_NAME}: 要两顶",
        "        2026-11-15 09:01 测试商务: [图片]",
        # (the record's pictures are not on "Windows": no file proves to be them, the message's picture there is
        # near in time but never taken for them)
        "        （里面这份聊天记录有 1 张图片还不在 Windows 上（多半是还没下载）：在电脑微信里打开外面那份、再打开这份，"
        "点开这张图片，再用这个命令读一次）",
        "    （这份聊天记录里有 1 张图片还不在 Windows 上（多半是还没下载）：在电脑微信里打开这份聊天记录、点开这张图片，"
        "再用这个命令读一次）",
        f"{at(100)} {BOSS_NAME}: [图片]",
        f"    图片：{picture}",
        f"{at(90)} 我: 收到老板"]
    assert picture.read_bytes() == JPEG
    assert stat.S_IMODE(os.stat(picture).st_mode) == 0o600
    assert stat.S_IMODE(os.stat(made).st_mode) == 0o700
    assert stat.S_IMODE(os.stat(tmp_path / "home" / "peek").st_mode) == 0o700
    assert not old.exists() and recent.is_dir() and other.is_dir()
    # --no-images: no folder; --last and the hint to read further back
    code, out, _ = tool(python, tmp_path, "read", bot.ref(BOSS), "--last", "1", "--no-images", config=cfg)
    assert code == 0 and out.splitlines() == [
        f"聊天：{BOSS_NAME}（私聊，ref {bot.ref(BOSS)}），最近 1 条，旧的在前", f"{at(90)} 我: 收到老板",
        f"（更早的还有：python3 tools/claude_relay/peek.py read {bot.ref(BOSS)} --before {int(clock.now - 90)}）"]
    code, out, _ = tool(python, tmp_path, "read", bot.ref(BOSS), "--last", "1", "--no-images", "--before",
                        str(int(clock.now - 90)), config=cfg)
    assert code == 0 and out.splitlines()[1] == f"{at(100)} {BOSS_NAME}: [图片]"
    assert len(peek_folders(tmp_path)) == 3


@pytest.mark.parametrize("python", PYTHONS, ids=lambda p: "system-python" if p == "/usr/bin/python3" else "venv")
def test_a_picture_not_on_windows_is_said_and_the_read_goes_on(tmp_path, db, bots, python):
    bot = bots(db, tmp_path, read_chats="*")                              # (no picture file put there)
    code, out, _ = tool(python, tmp_path, "read", bot.ref(BOSS), config=config_file(tmp_path, bot.url))
    assert code == 0
    assert "    图片没拿到：这条消息的图片在 Windows 上没找到（可能还没下载，或者超过 20 MB）" in out.splitlines()
    assert peek_folders(tmp_path) == []


@pytest.mark.parametrize("python", PYTHONS, ids=lambda p: "system-python" if p == "/usr/bin/python3" else "venv")
def test_the_exit_codes(tmp_path, db, bots, python):
    bot = bots(db, tmp_path, read_chats=f"{BOSS_NAME},{GROUP_NAME}")
    cfg = config_file(tmp_path, bot.url)
    # 2: usage, or no settings
    assert tool(python, tmp_path, config=cfg)[0] == 2
    assert tool(python, tmp_path, "read", BOSS_NAME, "--last", "0", config=cfg)[0] == 2
    assert tool(python, tmp_path, "chats", "--limit", "x", config=cfg)[0] == 2
    code, _, err = tool(python, tmp_path, "chats", config=tmp_path / "nothing.json")
    assert code == 2 and "relay_url" in err
    # 3: the bot says no, and why
    code, out, err = tool(python, tmp_path, "read", "没有这个人", config=cfg)
    assert (code, out) == (3, "") and "Windows 的 CLAUDE_RELAY_READ_CHATS 里没有「没有这个人」" in err
    code, _, err = tool(python, tmp_path, "read", HER_NAME, config=cfg)
    assert code == 3 and "只能读那里列出的聊天" in err
    code, _, err = tool(python, tmp_path, "read", GROUP_NAME, config=cfg)
    assert code == 3 and err.splitlines()[1:3] == [f"{bot.ref(GROUP)}  群聊  {GROUP_NAME}",
                                                   f"{bot.ref(TWIN)}  群聊  {GROUP_NAME}"]
    assert tool(python, tmp_path, "read", "0123456789ab", config=cfg)[0] == 3
    code, _, err = tool(python, tmp_path, "chats", config=config_file(tmp_path, bot.url, token="x" * 32))
    assert code == 3 and "CLAUDE_RELAY_TOKEN" in err
    # 3: the switch off (or an older bot): which .env line to set on Windows
    off = bots(db, tmp_path, read_chats="")
    code, _, err = tool(python, tmp_path, "read", BOSS_NAME, config=config_file(tmp_path, off.url))
    assert code == 3 and OFF_LINE in err and "重启机器人" in err
    # 4: nobody there
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        closed = s.getsockname()[1]
    code, _, err = tool(python, tmp_path, "chats", config=config_file(tmp_path, f"http://127.0.0.1:{closed}"))
    assert code == 4 and "连不上" in err

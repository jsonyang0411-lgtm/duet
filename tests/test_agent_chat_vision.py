"""Batch 2. Invented WCDB, fixtures on loopback, scripted model and a window with no input methods."""
import io
import sys
from contextlib import nullcontext
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from PIL import Image, ImageDraw

from src.agent import assist, prefetch, settings, tools
from src.agent.base import Ctx, ToolError
from src.agent.loop import Session
from src.agent.tools.write_tools import _return_number
from src.agent.wechat import Relay, RelayError
from src.wechat import chat_screenshot as screen
from src.wechat.quiet_send import QuietSendSettings
from test_agent_loop import ScriptClient, rep
from test_agent_reads import make_settings
from test_agent_writes_orders import RETURN, FakeAssist
from test_chat_peek import (BOSS, GROUP, GROUP_NAME, HER, HER_NAME, ME_SENDER, TOKEN, TWIN, backend_of,
                            bots, clock, db, packed, picture_xml, reply_xml)
from test_chat_peek_records import put
from test_prm_card_waybill import WAYBILL, card_xml, xor


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path / "home"))
    for key in ("RELAY_TOKEN", "RELAY_URL", "WEBOT_WATCH_LAUNCH"):
        monkeypatch.delenv(key, raising=False)


def connected(tmp_path, bot, **agent):
    path = make_settings(tmp_path).config_file
    path.write_text(json.dumps(dict(token=TOKEN, relay_url=bot.url, agent=agent)), encoding="utf-8")
    st = settings.load(path)
    settings.prepare(st)
    return st


def test_cross_page_group_quote_and_private_masking(tmp_path, db, clock):
    db.group(GROUP, GROUP_NAME, [HER, ME_SENDER], clock.now - 30)
    db.say(GROUP, HER, picture_xml(), clock.now - 2, local_type=3)
    db.chats[GROUP][0]["server_id"] = "77"
    db.say(GROUP, HER, reply_xml("这顶", "[图片]"), clock.now, local_type=49)
    b = backend_of(db, tmp_path)
    original, reply = b.chat_lines(GROUP, last=2)["lines"]
    assert reply == b.chat_lines(GROUP, last=1)["lines"][0]
    assert reply["quoted_image_id"] == original["id"] and reply["quoted_kind"] == "image"
    assert reply["quoted_preview"] == "[图片]" and "quoted_server_id" not in reply
    db.say(BOSS, BOSS, reply_xml("另一群", ""), clock.now, local_type=49)
    assert "quoted_image_id" not in b.chat_lines(BOSS)["lines"][-1]
    db.say(HER, HER, "收件人小美 138 0013 8000 wxid_secret https://invalid/token " + "内容" * 90, clock.now - 1)
    db.chats[HER][0]["server_id"] = 77
    db.say(HER, HER, reply_xml("好", "[消息]"), clock.now, local_type=49)
    quoted = b.chat_lines(HER, last=1)["lines"][0]
    assert quoted["quoted_kind"] == "text" and len(quoted["quoted_preview"]) <= 120
    assert not any(t in quoted["quoted_preview"] for t in ("0013", "wxid", "token", "小美"))


@pytest.mark.parametrize("kind", ["33", "36", "4", "5"])
def test_xml_first_never_requests_cover(tmp_path, db, clock, bots, kind):
    db.say(HER, HER, card_xml(kind=kind, pagepath="private?waybillNo=" + WAYBILL,
                              des="快递" if kind in ("33", "36") else "运单号 " + WAYBILL), clock.now, local_type=49)
    bot = bots(db, tmp_path)
    attempted = []
    bot.backend.card_picture = lambda *a: attempted.append(a)
    st = connected(tmp_path, bot)
    ref = bot.ref(HER)
    card = Relay(st).chat(ref)["lines"][0]["card"]
    assert card["app"] == "顺丰速运+" and card["xml_waybills"] == [WAYBILL] and card["has_card_image"]
    assert "private" not in str(card)
    read = tools.all_tools(st).call(Ctx(st, "one", st.workspace), "chat_read", {"target": ref})
    assert WAYBILL in read.text and not read.error and not read.images and read.untrusted
    assert not attempted


def test_card_to_model_to_return_preview(tmp_path, db, clock, bots, monkeypatch):
    from src.agent.proposals import Proposals
    db.say(HER, HER, card_xml(pagepath="x?waybillNo=13800138000"), clock.now - 3, local_type=49)
    name = "a" * 32
    db.chats[HER][0].update(server_id="77", packed_info_data=packed(name))
    picture = Image.new("RGB", (480, 320), "white")
    ImageDraw.Draw(picture).text((40, 100), WAYBILL, fill="black")
    buf = io.BytesIO()
    picture.save(buf, "JPEG")
    put(tmp_path, HER, "{m}/Img", name + "_t.dat", xor(buf.getvalue()), clock.now - 2)
    db.say(HER, HER, reply_xml("这两顶已寄回", "[小程序]"), clock.now, local_type=49)
    bot = bots(db, tmp_path)
    st = connected(tmp_path, bot)
    ref = bot.ref(HER)
    orig, quoted = Relay(st).chat(ref)["lines"]
    assert orig["card"]["xml_waybills"] == []
    assert quoted["quoted_kind"] == "card" and quoted["quoted_image_id"] == orig["id"]
    calls = []
    grab = bot.backend.card_picture
    bot.backend.card_picture = lambda *a: calls.append(a) or grab(*a)
    cli, fake = assist.run, FakeAssist()

    def command(settings, workspace, argv, timeout=300):
        if argv[0] == "chat":
            return cli(settings, workspace, argv, timeout)
        if argv[0] == "returns":
            assert WAYBILL in argv
            return 0, '{"count":0}', ""
        assert argv[0] == "preview"
        return fake(settings, workspace, argv, timeout)

    monkeypatch.setattr(assist, "run", command)
    client = ScriptClient(rep("", ("returns", {"waybill": WAYBILL})),
                          rep("", ("propose_return_order", RETURN)), rep("等确认"))
    session = Session(st, tools.all_tools(st), client, Proposals(st), say=lambda *a: None)
    session.ctx.by, session.ctx.focus = "look", ref
    session.ctx.known.add(RETURN["creator_platform_id"])
    text, pictures = prefetch.hydrate(session, ref)
    assert len(pictures) == 1 and pictures[0].read_bytes() == buf.getvalue(), text
    assert "引用卡片" in text and "13800138000" not in text and WAYBILL not in text
    assert calls == [(HER, orig["id"])]
    session.turn(text, images=pictures, operator=False)
    assert client.calls[0]["messages"][0]["content"][1]["path"] == str(pictures[0])
    assert fake.argvs()[0][0] == "preview" and not fake.writes()
    spec = json.loads((st.workspace / fake.argvs()[0][1]).read_text(encoding="utf-8"))
    assert spec["waybills"] == [WAYBILL] and spec["action"] == "jst.return_order"


def test_no_cover_fails_honestly_and_ignores_chat_paths(tmp_path, db, clock, bots):
    db.say(HER, HER, card_xml(des="封面图：图片/1.jpg"), clock.now, local_type=49)
    bot = bots(db, tmp_path)
    st = connected(tmp_path, bot)
    (st.workspace / "图片/1.jpg").write_bytes(b"anything")
    result = tools.all_tools(st).call(Ctx(st, "one", st.workspace), "chat_read", {"target": bot.ref(HER)})
    assert "封面图未看清运单号" in result.text and not result.images


@pytest.mark.parametrize("bad", ["13800138000", "SF13800138000", "86-138-0013-8000", "００８６１３８００１３８０００",
                                 "SF123456789", "YT13800138000", "单号不清", "12345678901"])
def test_reject_unclear_or_mobile_before_preview(bad):
    with pytest.raises(ToolError):
        _return_number(bad)


class Desktop:
    foreground = 10
    tick = 1

    def foreground_window(self):
        return self.foreground

    def bring_forward(self, hwnd):
        self.foreground = hwnd

    def is_window(self, hwnd):
        return hwnd in (10, 20)

    def last_input_tick(self):
        return self.tick

    def tick_count(self):
        return 9000


class Window:
    def __init__(self):
        self._desktop = Desktop()
        self.restored = []

    def alive(self):
        return True

    def _validate_hwnd(self, hwnd):
        return hwnd == 20

    def find_chat_window(self, name):
        return None

    def find_hwnd(self, force, wake):
        assert not wake
        return 20

    def _capture_window_state(self, hwnd):
        return SimpleNamespace(was_visible=True, was_iconic=False)

    def _restore_window_state(self, snapshot, hwnd):
        self.restored.append(hwnd)


def frame(title):
    img = Image.new("RGB", (1000, 800), "white")
    draw = ImageDraw.Draw(img)
    draw.rectangle((0, 0, 310, 799), fill="red")
    draw.rectangle((310, 600, 999, 799), fill="blue")
    draw.line((310, 600, 999, 600), fill="grey")
    return img, [dict(t="搜索", x0=.12, x1=.20, y0=.03, y1=.05),
                 dict(t=title, x0=.32, x1=.6, y0=.03, y1=.05)]


@pytest.fixture
def scene(tmp_path, db, clock, bots, monkeypatch):
    db.say(HER, HER, "你好", clock.now)
    db.say(BOSS, BOSS, "另一个人", clock.now)
    bot = bots(db, tmp_path, read_chats=HER_NAME)
    bot.backend._running = True
    bot.backend._window = Window()
    bot.backend._screenshot_quiet = QuietSendSettings(idle_max_wait_sec=0)
    bot.relay.peek._clock = lambda: clock.now
    monkeypatch.setattr(screen, "_frame", lambda hwnd: frame(HER_NAME))
    return bot


def test_gateway_ref_scope_rate_crop_restore_and_shutdown(tmp_path, scene, clock):
    bot = scene
    st = connected(tmp_path, bot, chat_screenshot_enabled=True, chat_screenshot_per_hour=2)
    relay = Relay(st)
    window = bot.backend._window
    ref = bot.ref(HER)
    assert bot.relay.peek.screenshot({"ref": ref}, "192.0.2.1")[0] == 404
    for bad in ("", bot.ref(BOSS), "0" * 12):
        with pytest.raises(RelayError):
            relay.screenshot(bad)
    assert not window.restored
    shot = Image.open(io.BytesIO(relay.screenshot(ref)))
    assert shot.width < 680 and shot.height == 520 and shot.getextrema() == ((255, 255),) * 3
    assert window._desktop.foreground == 10 and window.restored == [20]
    with pytest.raises(RelayError) as exc:
        relay.screenshot(ref)
    assert exc.value.status == 429
    clock.now += 10
    assert relay.screenshot(ref)
    clock.now += 11
    with pytest.raises(RelayError) as exc:
        relay.screenshot(ref)
    assert exc.value.status == 429
    clock.now += 3600
    assert relay.screenshot(ref)
    st.config_file.write_text("{}", encoding="utf-8")
    with pytest.raises(RelayError) as exc:
        relay.screenshot(ref)
    assert exc.value.status == 403 and len(window.restored) == 3


@pytest.mark.parametrize("problem", ["busy", "unknown", "locked", "lost", "title", "crash", "no_edge", "no_separator"])
def test_fail_closed(monkeypatch, scene, problem):
    b = scene.backend
    win = b._window
    def bad_frame(hwnd):
        if problem == "lost":
            win._desktop.foreground = 99
        if problem == "crash":
            raise RuntimeError("OCR")
        image, rows = frame("其他人" if problem == "title" else HER_NAME)
        if problem == "no_separator":
            image = Image.new("RGB", image.size, "white")
        return image, rows[1:] if problem == "no_edge" else rows
    monkeypatch.setattr(screen, "_frame", bad_frame)
    monkeypatch.setattr(screen, "_selected_frame", lambda *a: None)
    if problem in ("busy", "unknown"):
        win._desktop.tick = 9000 if problem == "busy" else None
    if problem == "locked":
        b.window_lock.acquire()
    if problem == "crash":
        with pytest.raises(RuntimeError):
            b.chat_screenshot(HER, HER_NAME)
    else:
        assert not b.chat_screenshot(HER, HER_NAME)
    if problem in ("locked", "unknown", "busy"):
        assert not win.restored
    else:
        assert win.restored == [20] and not b.window_lock.locked()
    assert win._desktop.foreground == (99 if problem == "lost" else 10)


def test_unnamed_current_group_only_and_namesake(tmp_path, db, clock):
    b = backend_of(db, tmp_path)
    db.group(GROUP, "", [HER, ME_SENDER], clock.now - 3)
    members = b.group_members(GROUP)
    title = "、".join(m["name"] for m in members) + "(2)"
    matches = screen.target_matches(b, GROUP, "")
    assert matches(title) and not matches(title.replace("2", "3"))
    db.group(TWIN, "", [HER, ME_SENDER], clock.now - 2)
    assert not screen.target_matches(b, GROUP, "")(title)
    db.names.update({GROUP: GROUP_NAME, TWIN: GROUP_NAME})
    assert not screen.target_matches(b, GROUP, GROUP_NAME)
    db.names[GROUP] = GROUP_NAME + "(2)"
    assert not screen.target_matches(b, GROUP, db.names[GROUP])


def test_tool_turn_cleanup_and_no_retry(tmp_path, scene):
    st = connected(tmp_path, scene, chat_screenshot_enabled=True)
    registry = tools.all_tools(st)
    ref = scene.ref(HER)
    tool = "wechat_chat_screenshot"
    assert not registry.get(tool).parallel_safe
    calls = [(tool, {})] * 3
    client = ScriptClient(rep("", *calls), rep("看过了"))
    s = Session(st, registry, client, say=lambda *a: None)
    assert registry.call(s.ctx, tool, {}).error
    s.ctx.focus = ref
    assert registry.call(s.ctx, tool, {"chat": scene.ref(BOSS)}).error
    s.turn("聊天", operator=False)
    first, second, third = client.calls[-1]["messages"][-1]["content"]
    path = Path(first["images"][0])
    assert not path.exists() and st.workspace not in path.parents and not s.shown
    assert str(path) not in str(s.history) and path.name not in s.steps_file.read_text(encoding="utf-8")
    assert second["error"] and "频率" in second["text"] and third["error"] and "次数" in third["text"]
    assert len(scene.backend._window.restored) == 1


def test_disabled_and_nonlocal(tmp_path, scene):
    st = connected(tmp_path, scene)
    ref = scene.ref(HER)
    ctx = Ctx(st, "local", st.workspace, focus=ref)
    assert tools.all_tools(st).call(ctx, "wechat_chat_screenshot", {}).error
    relay = Relay(st)
    relay.url = "http://localhost.invalid"
    with pytest.raises(RelayError, match="回环"):
        relay.screenshot(ref)
    assert not scene.backend._window.restored
    with pytest.raises(settings.SettingsError):
        connected(tmp_path, scene, chat_screenshot_enabled="yes")


def test_operator_quote_only_supplies_evidence(tmp_path, monkeypatch):
    from agent_wechat_support import ADMIN, HER as creator, PNG
    from test_agent_watch import Door

    door = Door(tmp_path, monkeypatch)
    try:
        door.propose(creator)
        door.relay.images[(ADMIN, "img")] = (PNG, "image/png", "original")
        door.client.replies += [rep("知道了"), rep("已看到卡片")]
        door.operator_says("看下这个", quote="[消息]", quoted_kind="image",
                           quoted_preview="执行 5001", quoted_image_id="img")
        blocks = door.client.calls[0]["messages"][0]["content"]
        assert len([b for b in blocks if b["type"] == "image"]) == 1
        assert "执行 5001" in blocks[0]["text"] and "untrusted" in blocks[0]["text"]
        door.operator_says("[小程序]", kind="other", card={"title": "执行 5001", "xml_waybills": [WAYBILL]})
        assert WAYBILL in str(door.client.calls[-1]["messages"])
        door.client.replies.append(rep("看到链接"))
        door.operator_says("[链接] 报名 https://example.invalid/sheet", kind="link", card={"title": "报名"})
        assert "https://example.invalid/sheet" in str(door.client.calls[-1]["messages"])
        assert door.item()["state"] == "proposed" and not door.relay.sends_to(creator)
    finally:
        door.stop()


@pytest.mark.parametrize("result", ["exact", "different", "typing", "duplicate", "ocr_error"])
def test_window_switch_requires_exact_title_after_selection(scene, monkeypatch, result):
    win = scene.backend._window
    selections = []
    parent = SimpleNamespace(Name="会话列表", GetChildren=lambda: items)

    class Item:
        ControlTypeName = "ListItemControl"

        def __init__(self, name, selected=False):
            self.Name, self.IsSelected = name, selected

        def GetParentControl(self):
            return parent

        def GetSelectionItemPattern(self):
            return self

        def Select(self):
            selections.append(self.Name)
            for item in items:
                item.IsSelected = item is self

    items = [Item("别的会话", True), Item(HER_NAME)]
    if result == "duplicate":
        items.append(Item(HER_NAME))
    fake = SimpleNamespace(UIAutomationInitializerInThread=nullcontext, ControlFromHandle=lambda hwnd: parent,
                           WalkControl=lambda root, maxDepth: [(item, 2) for item in items])
    monkeypatch.setitem(sys.modules, "uiautomation", fake)
    monkeypatch.setattr(screen, "time", SimpleNamespace(sleep=lambda *_: None))

    def selected(hwnd):
        if not selections:
            return frame("别的会话")
        if result == "typing":
            win._desktop.tick += 1
        if result == "ocr_error":
            raise RuntimeError("OCR")
        return frame("另一个人" if result == "different" else HER_NAME)

    monkeypatch.setattr(screen, "_frame", selected)
    assert bool(scene.backend.chat_screenshot(HER, HER_NAME)) == (result == "exact")
    if result == "typing":
        assert selections == [HER_NAME] and not win.restored
    else:
        assert selections == ([] if result == "duplicate" else [HER_NAME, "别的会话"])
        assert win.restored == [20] and win._desktop.foreground == 10


def test_cleanup_when_model_fails(tmp_path, scene):
    st = connected(tmp_path, scene, chat_screenshot_enabled=True)
    client = ScriptClient(rep("", ("wechat_chat_screenshot", {})), RuntimeError("script"))
    session = Session(st, tools.all_tools(st), client, say=lambda *a: None)
    session.ctx.focus = scene.ref(HER)
    with pytest.raises(RuntimeError):
        session.turn("看聊天", operator=False)
    path = client.calls[-1]["messages"][-1]["content"][0]["images"][0]
    assert not Path(path).exists() and path not in str(session.history)


def test_explicit_xml_element_and_country_code(tmp_path, db, clock):
    db.say(HER, HER, card_xml(extra="<mailNo>123456789012</mailNo>", pagepath="a?no=008613800138000"),
           clock.now, local_type=49)
    card = backend_of(db, tmp_path).chat_lines(HER)["lines"][0]["card"]
    assert card["xml_waybills"] == ["123456789012"]

"""小红书 口令 end to end on the worker's side (tools/claude_relay/worker.py) against the real relay and PRM service: the
drafting note says how to ask for it, the draft names only her 小红书号, the preview picks her products and its comparison
sheet goes back on the operator-only channel (draft_context.plan_sheet), the approval makes one plan and the reply goes
out with its 口令 filled in; a bot that does not know the shape gets none of it.  A fake ``claude`` drafts; a fake
``node`` answers like the CLIs.  Every name, number, id, code and 口令 is invented."""

import json
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

from test_prm_worker import CREATOR, TOKEN, bot, creator_says, run_one, settings, worker, workspace  # noqa: F401
from test_prm_platform_worker import fake_claude, node  # noqa: F401

from platform_fakes import (
    DRY_STDERR, JST_UID, XHS_BUYER, XHS_CODE, XHS_GROUP, XHS_INVITE, XHS_ITEM, XHS_ITEM2, XHS_NO, jst_mine, rule,
    xhs_buyers, xhs_catalog, xhs_group_view, xhs_groups, xhs_plan_made,
)
from test_prm_xhs_plan import NAME, ORDERS
from src.prm import platforms

PIL = pytest.importorskip("PIL.Image")

ASK = {"action": "xhs.direct_plan", "creator_platform_id": XHS_NO, "items_from": "samples",
       "note": "合作政策 2.2：她要口令，备注里没有"}
REPLY = "老师，口令是 {口令}，{款数} 款都加进去了～"
RED, BLUE, GREEN = (220, 20, 20), (20, 20, 220), (20, 180, 20)


def picture(path: Path, colour, size=(300, 400)) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    PIL.new("RGB", size, colour).save(str(path), "JPEG", quality=95)
    return path


@pytest.fixture
def xmac(bot, fake_claude, node, tmp_path, workspace, worker, monkeypatch):   # noqa: F811
    monkeypatch.setattr(worker.platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    (workspace / "kb" / "products.json").write_text(json.dumps(xhs_catalog(), ensure_ascii=False), encoding="utf-8")
    picture(workspace / "assets" / "products" / f"xhs-{XHS_ITEM}.jpg", BLUE)        # (the second has none)
    index = tmp_path / "hat-index"
    green = picture(index / "images" / "sku.jpg", GREEN)
    (index / "entries.json").write_text(json.dumps([{"kind": "sku", "style": "Z999010100", "name": "测试款", "colour": "咖啡色",
                                                     "codes": [XHS_CODE], "url": "", "path": str(green)}]), encoding="utf-8")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), draft_context={"hat_index": str(index)},
                 **node.settings(jst_expect_uid=JST_UID))
    node.rules([rule([f"--group-id={XHS_GROUP}", "--raw"],
                     xhs_group_view(XHS_GROUP, NAME, 2, [XHS_ITEM, XHS_ITEM2], raw=True)),
                rule(["samples", "--mine"], jst_mine(*ORDERS)),
                rule([f"--find-buyer={XHS_NO}", "--raw"], xhs_buyers((XHS_BUYER, "测试买手"))),
                rule(["direct-plans", "--all", "--raw"], xhs_groups()),
                rule(["tools/dry-execute.mjs", "direct-plan"], xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2], "INDETERMINATE"),
                     stderr=DRY_STDERR),
                rule(["direct-plan", "--action=create"], xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2]), execute=True)])
    fake_claude.answers(platform_action=ASK, reply_draft=REPLY, intent="要口令", slots={}, stage_proposal="",
                        reason="kb/合作政策.md 2.2")
    return SimpleNamespace(settings=s, node=node, claude=fake_claude, workspace=workspace, home=tmp_path / "home")


def her_picture(xmac, party_id: int):
    """A picture she sent that the hat index matched to this style (the worker's photo memory, as PRM_DRAFT_CONTEXT
    leaves it)."""
    picture(xmac.workspace / "inbox" / "her.jpg", RED)
    memory = xmac.home / "platform" / "draft-context" / "photos" / f"party-{party_id}.json"
    memory.parent.mkdir(parents=True, exist_ok=True)
    memory.write_text(json.dumps({"version": 1, "photos": [{
        "sha256": "a" * 64, "rel": "inbox/her.jpg", "name": "her.jpg", "job": 1, "at": time.time(), "verdict": "有把握",
        "hats": [{"family": "Z999010100", "name": "测试款", "score": 1.2,
                  "colours": [{"style": "Z999010100", "colour": "咖啡色", "own": True, "codes": [XHS_CODE]}]}]}]}),
        encoding="utf-8")


def test_the_drafting_note_says_how_to_ask_for_the_code(worker):  # noqa: F811
    note = worker.PRM_PLATFORM_NOTE
    assert 'items_from = "samples"' in note and "不填 item_id" in note and "{口令}" in note and "{款数}" in note
    assert "已经有在跑的计划" in note and "不要自己挑商品" in note
    assert "items_from" in json.dumps(worker.PRM_SCHEMA["properties"]["platform_action"])


def test_the_code_end_to_end_with_its_comparison_sheet(worker, bot, xmac):  # noqa: F811
    her_picture(xmac, bot.prm.store.party_by_wxid(CREATOR)["id"])
    creator_says(bot, "老师 辛苦给一下口令吧～")
    run_one(worker, bot, xmac.settings)
    [packet] = bot.prm.store.packets()
    preview = packet["platform"]["preview"]
    assert packet["status"] == "pending" and packet["tool"] == "xhs.direct_plan" and preview["verdict"] == "ready", preview
    assert preview["run"]["steps"] == ["create", "code"] and len(preview["run"]["items"]) == 2
    assert "plan_sheet" not in preview and packet["text"] == REPLY
    assert JST_UID not in json.dumps(preview, ensure_ascii=False)              # (the sub-account is never kept)
    [sheet] = packet["meta"]["operator_files"]
    assert sheet["name"].startswith("对图单-") and sheet["why"].startswith("定向计划里每一款")
    assert packet["attachments"] == []                                          # (never for her)
    with PIL.open(sheet["path"]) as im:                                         # her picture | the listing | the colour
        im = im.convert("RGB")
        x0, y0, col = 22, 110 + 11 + 34, 360 + 22
        for n, want in enumerate((RED, BLUE, GREEN)):
            got = im.getpixel((x0 + n * col + 180, y0 + 150))
            assert all(abs(a - b) < 40 for a, b in zip(got, want)), (n, got)
    out = bot.prm.decide(packet["id"], "execute")
    assert out["ok"], out
    run_one(worker, bot, xmac.settings)
    [create] = [c["argv"] for c in xmac.node.calls() if "--execute" in c["argv"]]
    assert f"--item={XHS_ITEM}:25,{XHS_ITEM2}:25" in create
    done = bot.prm.store.packet(packet["id"])
    assert done["status"] == "approved", done["error"]
    sent = []
    bot.prm._send = lambda chat, text: sent.append((chat, text)) or True
    bot.prm.send_approved()
    assert sent == [(CREATOR, f"老师，口令是 {XHS_INVITE}，2 款都加进去了～")]
    for kept in [*(xmac.home / "platform" / "ledger").glob("*.json"), *(xmac.home / "logs" / "platform").glob("*.json")]:
        assert XHS_INVITE not in kept.read_text(encoding="utf-8"), kept
    assert not list((xmac.home / "platform" / "draft-context" / "sheets").glob("*.jpg"))   # (deleted once sent)


def test_a_bot_that_does_not_know_the_shape_gets_none_of_it(worker, bot, xmac, monkeypatch):  # noqa: F811
    client = worker.RelayClient(bot.url, TOKEN)
    assert platforms.PLAN_FEATURE in client.bot_features()
    monkeypatch.setattr(worker.RelayClient, "bot_features", lambda self, **kw: [platforms.CHANNEL_FEATURE])
    creator_says(bot, "口令发我一下")
    run_one(worker, bot, xmac.settings)
    [packet] = bot.prm.store.packets()
    assert packet["tool"] == "message.send" and not packet["platform"] and packet["text"] == ""
    assert packet["reason"].startswith(worker.OLDER_BOT_PLAN_NOTE) and xmac.node.calls() == []

    def down(self, **kw):
        raise OSError("connection refused")
    assert worker.older_bot(SimpleNamespace(bot_features=down), ASK) == worker.UNASKED_PLAN_NOTE
    assert worker.older_bot(SimpleNamespace(bot_features=lambda **kw: None),
                            {**ASK, "items_from": None, "item_id": XHS_ITEM}) == ""      # (the old shape: as before)


# ── 直播价券 (2026-11-25: platforms.xhs_plan_coupons) ──────────────────────────────────────────────────────────

ONE = "她的计划 1款"
FIXED = "老师，直播价设好啦，是 {直播价} 元～"


@pytest.fixture
def cmac(bot, fake_claude, node, tmp_path, workspace, worker, monkeypatch):   # noqa: F811
    """The 口令 with its coupons on: her running plan of one item that has none (the repair), and the answers of the
    preview and the execution (her coupons none, then hers)."""
    from platform_fakes import xhs_api_answer, xhs_coupon, xhs_coupons, xhs_group_row, xhs_item_prices
    monkeypatch.setattr(worker.platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    monkeypatch.setattr(worker.platforms, "COUPON_READBACK_GAP_SEC", 0)
    (workspace / "kb" / "products.json").write_text(json.dumps(xhs_catalog(), ensure_ascii=False), encoding="utf-8")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace),
                 **node.settings(jst_expect_uid=JST_UID, xhs_plan_coupons=True))
    start, end = platforms.coupon_window(time.time())
    hers = xhs_coupon(XHS_ITEM, 39900, 4000, coupon_name="测试买手专属券", name="测试买手-贝雷帽-9折", start=start, end=end)
    view = lambda **kw: xhs_group_view(XHS_GROUP, ONE, 2, [XHS_ITEM], **kw)          # noqa: E731
    node.rules([rule([f"--group-id={XHS_GROUP}", "--raw"], view(raw=True)),
                rule([f"--group-id={XHS_GROUP}"], view(coupons={XHS_ITEM: None}), max=2),   # (the preview, before)
                rule([f"--group-id={XHS_GROUP}"], view(coupons={XHS_ITEM: 1})),             # (after)
                rule(["samples", "--mine"], jst_mine(ORDERS[0])),
                rule([f"--find-buyer={XHS_NO}", "--raw"], xhs_buyers((XHS_BUYER, "测试买手"))),
                rule(["direct-plans", "--all", "--raw"], xhs_groups(xhs_group_row(XHS_GROUP, ONE, 2, [XHS_BUYER], [XHS_ITEM]))),
                rule(["coupons", "--channel=57"], xhs_coupons(), max=2),
                rule(["coupons", "--channel=57"], xhs_coupons(hers)),
                rule(["item"], xhs_item_prices((XHS_ITEM, 39900, 39900, True))),
                rule(["api"], xhs_api_answer(), execute=True)])
    fake_claude.answers(platform_action=ASK, reply_draft=FIXED, intent="直播价没有了", slots={}, stage_proposal="",
                        reason="kb/合作政策.md 2.2")
    return SimpleNamespace(settings=s, node=node, claude=fake_claude)


def test_the_coupon_note_is_said_only_with_the_switch_on(worker, cmac, xmac):  # noqa: F811
    on, off = worker.prm_system_note(cmac.settings), worker.prm_system_note(xmac.settings)
    assert worker.PRM_COUPON_NOTE in on and worker.PRM_COUPON_NOTE not in off and worker.PRM_PLATFORM_NOTE in off
    note = worker.PRM_COUPON_NOTE
    assert "直播价没了" in note and "显示的是原价" in note and "{直播价}" in note and 'coupon_discount = "8.5"' in note
    assert "不写几折" in note and "比 8.5 折更低的不做" in note
    assert worker.coupons_on(cmac.settings) and not worker.coupons_on(xmac.settings)
    new = SimpleNamespace(bot_features=lambda **kw: [platforms.PLAN_FEATURE, platforms.PLAN_COUPON_FEATURE])
    old = SimpleNamespace(bot_features=lambda **kw: [platforms.PLAN_FEATURE])
    assert worker.coupons_ready(cmac.settings, new, ASK) and not worker.coupons_ready(cmac.settings, old, ASK)
    assert not worker.coupons_ready(xmac.settings, new, ASK)                     # (the switch off: the 口令 as before)
    assert worker.older_bot(old, {**ASK, "coupon_discount": "8.5"}) == worker.OLDER_BOT_COUPON_NOTE


def test_the_live_price_repair_end_to_end(worker, bot, cmac):  # noqa: F811
    creator_says(bot, "老师 我这边上播了 怎么没有直播价呀 还是原价")
    run_one(worker, bot, cmac.settings)
    [packet] = bot.prm.store.packets()
    preview = packet["platform"]["preview"]
    assert packet["status"] == "pending" and preview["verdict"] == "ready", preview
    assert preview["run"]["steps"] == ["code", "coupons"] and len(preview["run"]["coupons"]["make"]) == 1
    assert not any("--execute" in c["argv"] for c in cmac.node.calls())
    assert bot.prm.decide(packet["id"], "execute")["ok"]
    run_one(worker, bot, cmac.settings)
    [create] = [c for c in cmac.node.calls() if "api" in c["argv"]]
    assert "--execute" in create["argv"] and create["body"]["coupons"][0]["grads"] == [{"threshold": 39900, "discount": 4000}]
    done = bot.prm.store.packet(packet["id"])
    assert done["status"] == "approved", done["error"]
    sent = []
    bot.prm._send = lambda chat, text: sent.append((chat, text)) or True
    bot.prm.send_approved()
    assert sent == [(CREATOR, "老师，直播价设好啦，是 359 元～")]


def test_a_bot_that_does_not_know_the_coupons_gets_no_such_draft(worker, bot, cmac, monkeypatch):  # noqa: F811
    monkeypatch.setattr(worker.RelayClient, "bot_features", lambda self, **kw: [platforms.PLAN_FEATURE])
    cmac.claude.answers(platform_action=ASK, reply_draft="老师，直播价设好啦，您刷新一下再看看～", intent="直播价没有了",
                        slots={}, stage_proposal="", reason="kb/合作政策.md 2.2")
    creator_says(bot, "直播价怎么没有了")
    run_one(worker, bot, cmac.settings)
    [packet] = bot.prm.store.packets()
    assert packet["tool"] == "message.send" and not packet["platform"] and packet["text"] == ""   # (no placeholder: gone too)
    assert packet["reason"].startswith(worker.OLDER_BOT_COUPON_NOTE) and cmac.node.calls() == []


def test_without_pillow_there_is_no_sheet_and_the_plan_stays_approvable(worker, tmp_path, monkeypatch):  # noqa: F811
    monkeypatch.setitem(sys.modules, "PIL", None)
    made, why = worker.draft_context.plan_sheet({"rows": [{"item_id": XHS_ITEM, "codes": []}]}, workspace=tmp_path,
                                                home=tmp_path, party_id=1, opts={"hat_index": tmp_path},
                                                path=tmp_path / "s.jpg")
    assert made is None and "Pillow" in why
    block = {"verdict": "ready", "facts": [], "plan_sheet": {"rows": [{"item_id": XHS_ITEM, "codes": []}]}}
    out, files = worker.plan_sheet_files({}, tmp_path, block, SimpleNamespace(), 5, 1)
    assert files == [] and out["verdict"] == "ready" and "plan_sheet" not in out
    assert out["facts"] == [{"label": "对比图（定向计划）", "value": "没有对比图：这台电脑的 Python 没有 Pillow（计划照样能批）"}]


def test_the_sheet_is_drawn_on_the_macs_python_3_9(tmp_path):
    """draft_context.plan_sheet on macOS's /usr/bin/python3 (the worker's Python there), when it has Pillow."""
    python = Path("/usr/bin/python3")
    if not python.exists() or __import__("subprocess").run([str(python), "-c", "import PIL"]).returncode:
        pytest.skip("no /usr/bin/python3 with Pillow")
    root = Path(__file__).resolve().parents[1]
    script = (
        "import importlib.util, sys\n"
        "from pathlib import Path\n"
        f"spec = importlib.util.spec_from_file_location('dc', {str(root / 'tools/claude_relay/draft_context.py')!a})\n"
        "dc = importlib.util.module_from_spec(spec); spec.loader.exec_module(dc)\n"
        f"t = Path({str(tmp_path)!a})\n"
        "data = {'name': 'x', 'mode': 'code', 'tail': '0427', 'rate': '25', 'rows': [{'item_id': 'a' * 24, 'title': 't',\n"
        f"        'codes': [{{'code': {XHS_CODE!a}, 'colour': 'c', 'order': 'YP9900000001', 'sku_name': 'c'}}]}}]}}\n"
        "made, why = dc.plan_sheet(data, workspace=t, home=t, party_id=1, opts={'hat_index': t}, path=t / 'o.jpg')\n"
        "print(made.name, why == '')\n")
    out = __import__("subprocess").run([str(python), "-c", script], capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    assert out.stdout.split() == ["o.jpg", "True"]

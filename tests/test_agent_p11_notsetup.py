"""P11 ⑥: a platform this computer has not set up is the operator's to do by hand, never 「做不了」 to her (the refusal of
``propose_platform_action`` says so, the platform read too); a 视频号主页 ID (``sph…``) given for her 带货 ID is asked again;
a whole 抖音 UID that 聚水潭 finds exactly one account for is hers (``find-creator`` says so), whatever its nickname.

Every id here is made up; no platform is reached (the platform module's preview is the real one or a canned block, the
assistant's 聚水潭 is the fake ``node`` of tests/platform_fakes.py).
"""

import json

import pytest

from src.agent import kinds
from src.agent import proposals as P
from src.agent.base import ToolError
from src.agent.tools import platform_tools

from agent_writes_support import Env, designated
from platform_fakes import rule
from test_assistant_tool import pc, run, tool  # noqa: F401  (fixtures)

WX_ARGS = {"action": "wx.designated_commission", "item_id": "10000123456", "creator_platform_id": "wx0123456789abcdef",
           "commission_rate": 20}
PREFIX = "预览没通过，不能提议（什么都没做）："
UID16 = "7700000000001234"                      # a whole 抖音 UID as a group writes it (made up)
UID14 = "77000000001234"                        # too short to be taken as whole


@pytest.fixture
def env(tmp_path, monkeypatch):
    return Env(tmp_path, monkeypatch)            # (no platforms in config.json: no command line at all)


def refused(env, args) -> str:
    out = env.call("propose_platform_action", args)
    assert out.error, out.text
    assert env.rows() == []                      # nothing proposed, nothing done
    return out.text


def canned(env, monkeypatch, verdict, problems):
    monkeypatch.setattr(env.platforms, "preview", lambda raw, cfg, **k: {
        "verdict": verdict, "action": None, "problems": list(problems), "facts": [], "steps": [], "run": {}})


# ── a platform not set up here is not a no to her ─────────────────────────────────────────────────────────────────

def test_a_platform_without_its_command_line_here_is_the_operators_to_do_by_hand(env):
    text = refused(env, designated())
    assert "这台 Mac 不能做这个动作" in text and kinds.NOT_SET_UP in text
    assert "notify_operator" in text and "不是这件事做不了" in text and "别跟达人说「做不了」" in text


def test_the_wx_shop_not_set_up_gets_the_same_hint_but_the_shops_own_appid_does_not(env, monkeypatch):
    canned(env, monkeypatch, "unavailable", [env.platforms.WX_SHOP_MISSING])
    text = refused(env, WX_ARGS)
    assert env.platforms.WX_SHOP_MISSING in text and kinds.NOT_SET_UP in text
    canned(env, monkeypatch, "unavailable", [env.platforms.WX_IS_SHOP])
    text = refused(env, WX_ARGS)
    assert env.platforms.WX_IS_SHOP in text and kinds.NOT_SET_UP not in text   # (her 带货 ID is wrong: not a set-up)


def with_wx_item(env):
    """The catalogue with the 微信小店 product of WX_ARGS (a 带货 ID is checked after the product)."""
    path = env.prm / "kb" / "products.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    data["platforms"]["wx"] = {"ok": True, "items": [{"id": WX_ARGS["item_id"], "title": "测试帽子", "price": "199.00",
                                                       "skus": [{"id": "wx-sku-1", "name": "黑色", "price": "199.00"}]}]}
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")


def test_a_shipinhao_id_is_asked_again_as_her_daihuo_id(env):
    with_wx_item(env)
    text = refused(env, {**WX_ARGS, "creator_platform_id": "sph1AbCdEfGh"})
    assert env.platforms.WX_NOT_SPH in text and kinds.ASK_WX_ID in text
    assert "wx 开头、后面 16 位" in kinds.ASK_WX_ID and "别说视频号做不了" in kinds.ASK_WX_ID
    assert kinds.NOT_SET_UP not in text


@pytest.mark.parametrize("verdict,problems", [("invalid", ["佣金率要是 1–25 的整数"]), ("blocked", ["这一款是独享款"]),
                                              ("login", ["登录过期了"])])
def test_other_refusals_carry_no_hint(env, monkeypatch, verdict, problems):
    canned(env, monkeypatch, verdict, problems)
    text = refused(env, designated())
    assert problems[0] in text and kinds.NOT_SET_UP not in text and kinds.ASK_WX_ID not in text


def test_a_long_refusal_keeps_its_hints_whole(env, monkeypatch):
    canned(env, monkeypatch, "unavailable", ["这台电脑的平台命令行没配好" * 200])
    text = refused(env, designated())
    assert text.endswith(kinds.NOT_SET_UP) and len(text) <= len(PREFIX) + 1500


def test_a_computer_without_the_platform_module_says_so_to_the_model_only(env, monkeypatch):
    monkeypatch.setattr(env.worker, "platforms", None)
    text = refused(env, designated())
    assert text.startswith(P.NO_MODULE) and P.NOT_SET_UP in text
    with pytest.raises(ToolError) as e:          # (what an execution tells the operator stays the bare sentence)
        P.PlatformKind(env.settings)._env()
    assert str(e.value) == P.NO_MODULE


def test_the_platform_read_says_a_missing_set_up_is_not_a_no():
    assert "查不了平台" in platform_tools.NO_PLATFORM and "不等于这件事做不了" in platform_tools.NO_PLATFORM
    assert "请店主手动办" in platform_tools.NO_PLATFORM


# ── a whole UID that 聚水潭 finds exactly one account for is hers ───────────────────────────────────────────────────

def found(*rows) -> dict:
    return {"rows": [{"nickName": nick, "platformNo": no, "uid": uid, "fansNum": 1200, "added": True}
                     for nick, no, uid in rows]}


def test_a_whole_uid_found_once_is_trusted_whatever_its_nickname(tool, pc, capsys):
    pc.node.rules([rule(["find", "--platform=DY"], found(("改过名的测试昵称", "dy_test_5566", UID16)))])
    code, out = run(tool, capsys, "find-creator", UID16, "--by", "uid", "--platform", "DY", "--json")
    assert code == 0, out
    (search,) = json.loads(out)["searches"]
    assert search["trusted"] == tool.UID_TRUSTED and len(search["candidates"]) == 1
    assert "直接用" in tool.UID_TRUSTED and "不拦" in tool.UID_TRUSTED and "平台昵称写进备注" in tool.UID_TRUSTED
    code, out = run(tool, capsys, "find-creator", UID16, "--by", "uid", "--platform", "DY")
    assert code == 0 and tool.UID_TRUSTED in out and UID16 not in out           # (the UID itself still by its tail)


@pytest.mark.parametrize("query,by,rows", [
    (UID14, "uid", [("测试昵称", "dy_test_5566", UID14)]),                    # not a whole UID
    (UID16, "uid", []),                                                     # not found
    ("dy_test_5566", "no", [("测试昵称", "dy_test_5566", UID16)]),           # by her 抖音号, not by a UID
])
def test_anything_else_is_not_marked_trusted(tool, pc, capsys, query, by, rows):
    pc.node.rules([rule(["find", "--platform=DY"], found(*rows))])
    code, out = run(tool, capsys, "find-creator", query, "--by", by, "--platform", "DY", "--json")
    assert code == 0, out
    assert all("trusted" not in s for s in json.loads(out)["searches"])


def test_trusted_needs_one_exact_dy_account_and_a_search_that_ran(tool):
    one = {"by": "uid", "platform": "DY", "query": UID16, "candidates": [{"uid": UID16}]}
    assert tool.uid_trusted(one)
    assert not tool.uid_trusted({**one, "candidates": [{"uid": UID16}, {"uid": UID16}]})
    assert not tool.uid_trusted({**one, "platform": "XHS"})
    assert not tool.uid_trusted({**one, "stopped": {"verdict": "login"}})
    assert not tool.uid_trusted({**one, "query": UID16 + "1234"})             # (20 digits: not a 抖音 UID)
    assert not tool.uid_trusted({**one, "candidates": None})

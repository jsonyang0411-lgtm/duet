"""退样单 of an offline (SELF) creator, end to end on the worker's side (2026-12-08; tests/test_prm_return_offline.py
has the pieces): the real relay and PRM service, a fake ``claude`` that writes 「收到」 and no action, a fake ``node``
that answers like the CLI.  The bot's draft job carries the brain's return_order and her names (``meta.return_names``,
no number of hers); the worker fills jst.return_order by her names, the preview finds her offline record by its
nickname (read-only, no --no), the draft waits for 「执行」 and one approval makes it once.  Every name, number, id and
waybill is invented."""

import json
from types import SimpleNamespace

import pytest

from test_prm_worker import bot, creator_says, run_one, settings, worker, workspace  # noqa: F401
from test_prm_platform_worker import fake_claude, node  # noqa: F401
from test_prm_plan_on_worker import REASON, _set_meta, answer, plan

from platform_fakes import (
    JST_UID, RET_ORDER, RET_SELF_OLD, RET_WAYBILL, catalog, jst_mine, ret_list, ret_row,
    ret_sample_row, ret_self_done, ret_self_preview, ret_self_row, rule,
)
from src.prm import plan as pl

RETURN = {"tool": "return_order", "args": {"waybills": [RET_WAYBILL]}, "why": "她那边发来寄回的运单号"}
NAMES = ["小美"]                    # (her 称呼: the name the bot holds, its offline record's nickname)
NICK = "小美"


@pytest.fixture
def pc(bot, fake_claude, node, tmp_path, workspace, worker, monkeypatch):   # noqa: F811
    monkeypatch.setattr(worker.platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    monkeypatch.setattr(worker.platforms, "RETURN_READBACK_GAP_SEC", 0)
    (workspace / "kb" / "products.json").write_text(json.dumps(catalog(), ensure_ascii=False), encoding="utf-8")
    s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), **node.settings(jst_expect_uid=JST_UID))
    mine = ret_row(nick=NICK, no=None)
    node.rules([rule(["samples", "--mine"], jst_mine(ret_self_row(nick=NICK), ret_sample_row(
                    "YP9900000103", no="someone_02", nick="别的达人", daren="D7002"))),
                rule(["return-create"], ret_self_preview(nick=NICK), execute=False),
                rule(["return-create"], ret_self_done(nick=NICK), execute=True),
                rule(["returns"], ret_list(mine))])
    fake_claude.answers(**answer(reply_draft="收到", intent="寄回样品", message_kind="other",
                                 reason=f"她那边的人发来退回运单号 {RET_WAYBILL}"))
    return SimpleNamespace(settings=s, node=node, claude=fake_claude)


def test_the_draft_of_an_offline_creator_is_filled_by_her_names_and_made_once(worker, bot, pc):  # noqa: F811
    job_id = creator_says(bot, f"〔她那边的人〕{RET_WAYBILL}")
    _set_meta(bot, job_id, plan=plan(RETURN, read="她那边在寄回样品", reply=""), **{pl.RETURN_NAMES_KEY: NAMES})
    run_one(worker, bot, pc.settings)
    [packet] = bot.prm.store.packets()
    preview = packet["platform"]["preview"]
    assert packet["status"] == "pending" and packet["tool"] == "jst.return_order" and preview["verdict"] == "ready", preview
    assert packet["platform"]["action"] == {"action": "jst.return_order", "waybills": [RET_WAYBILL],
                                            "creator_names": NAMES}
    assert preview["run"] == {"steps": ["create"], "platform": "SELF", "nick": NICK, "account": "",
                              "match": "name"}
    card = {f["label"]: f["value"] for f in preview["facts"]}
    assert "按她的名字对上的，不是按平台号" in card["达人"] and card["还没退回"] == "寄了 13 件 / 未退 13 件（聚水潭的数）"
    assert packet["reason"].startswith(REASON + f"退样单是机器人照大脑定的补上的（运单号 {RET_WAYBILL}）；她的平台号不知道")
    assert not any("--execute" in c["argv"] for c in pc.node.calls())
    out = bot.prm.decide(packet["id"], "execute")
    assert out["ok"], out
    run_one(worker, bot, pc.settings)
    done = bot.prm.store.packet(packet["id"])
    assert done["platform"]["execution"]["outcome"] == "VERIFIED_SUCCESS", done["platform"]
    made = [c["argv"] for c in pc.node.calls() if "--execute" in c["argv"]]
    assert len(made) == 1 and f"--daren={NICK}" in made[0] and not any(a.startswith("--no=") for a in made[0])
    assert done["platform"]["execution"]["created"]["return_order_no"] == RET_ORDER


def test_an_older_cli_says_it_is_too_old_and_nothing_is_run(worker, bot, pc):  # noqa: F811
    pc.node.rules([rule(["samples", "--mine"], jst_mine(ret_self_row(nick=NICK))),
                   rule(["return-create", "--platform=SELF"], stderr=RET_SELF_OLD, exit=2)])
    job_id = creator_says(bot, f"〔她那边的人〕{RET_WAYBILL}")
    _set_meta(bot, job_id, plan=plan(RETURN, read="她那边在寄回样品", reply=""), **{pl.RETURN_NAMES_KEY: NAMES})
    run_one(worker, bot, pc.settings)
    [packet] = bot.prm.store.packets()
    preview = packet["platform"]["preview"]
    assert preview["verdict"] == "unavailable" and any("这台电脑的聚水潭命令行太旧" in p for p in preview["problems"])
    assert not bot.prm.decide(packet["id"], "execute")["ok"]
    assert not any("--execute" in c["argv"] for c in pc.node.calls())


def test_the_models_own_names_are_dropped(worker, bot, pc):  # noqa: F811
    """Fix round 2026-12-08: the drafting model wrote a 退样单 with names of its own: the worker takes them out (only the
    bot's ``meta.return_names`` give names); its action goes on without them."""
    pc.claude.answers(**answer(reply_draft="收到", intent="寄回样品", message_kind="other", reason="kb",
                               platform_action={"action": "jst.return_order", "creator_platform_id": "dy_model_0042",
                                                "waybills": [RET_WAYBILL], "creator_names": ["模型编的名字"]}))
    job_id = creator_says(bot, f"〔她那边的人〕{RET_WAYBILL}")
    _set_meta(bot, job_id, plan=plan(RETURN, read="她那边在寄回样品", reply=""), **{pl.RETURN_NAMES_KEY: NAMES})
    run_one(worker, bot, pc.settings)
    [packet] = bot.prm.store.packets()
    assert packet["platform"]["action"] == {"action": "jst.return_order", "creator_platform_id": "dy_model_0042",
                                            "waybills": [RET_WAYBILL]}
    assert "模型编的名字" not in json.dumps(packet, ensure_ascii=False)

"""独享款 (2026-12-03), the worker's side (tools/claude_relay/worker.py, task_stage.py): the draft prompt's one line for a
creator who may not have a reserved style (``reserved_line``), 「做事」 leaving such a hat out of the order it prepares
(``task_stage.prepare``'s ``reserved``), the start's WARNING for a wrong entry and the ``--check`` line.  The real relay
and the worker against a fake ``claude``, a fake ``node`` and a fake DeepSeek as tests/test_prm_platform_worker.py and
tests/test_prm_tasks_worker.py run them.  Missing, empty or [] changes nothing: the same job's prompt byte for byte.
Every name, number, id and code here is made up."""

import json
import logging
import os
import subprocess

import pytest

from test_prm_worker import CREATOR, ROOT, bot, creator_says, run_one, settings, worker  # noqa: F401
from test_prm_platform_worker import fake_claude, node  # noqa: F401
from test_prm_tasks_worker import (  # noqa: F401
    ACCOUNT, REC, RECEIVER_LINE, SPOT, STYLE_2, catalogue, deepseek, extract, hats, says, spot_and_prepare, stage,
    workspace,
)
from test_prm_draft_context_worker import CODE_A, CODE_B, CODE_C, STYLE_1, coded_catalog, hat

from platform_fakes import (
    DY_ITEM2, DY_ITEM3, DY_SKU2, DY_SKU3, DY_UID, dy_designated_done, dy_designated_preview, rule,
)
from src.relay.service import job_meta

NOTE = "12-03 老板：暂时独享"
OTHER = "someone_else_01"                     # the 抖音号 of the creator a style is kept for (not hers)
KEEP_2 = {"codes": ["A7269901002"], "only": [OTHER], "note": NOTE}     # CODE_C's style, kept for another creator
KEEP_1 = {"codes": ["A7269901001"], "only": [OTHER], "note": NOTE}     # CODE_A's and CODE_B's
LINE = ("这几款是独享款，不对她放出：A7269901002（测试药盒帽）。不要推荐这几款，也不要答应给她寄这几款的样品、开专属链接、"
        "专属佣金或者给口令；她要的是其中一款时，回一句简短的话接住、不说为什么，needs_attention 为 true，"
        "reason 写「她要的是独享款」。")


# ── the draft prompt ─────────────────────────────────────────────────────

def test_the_line_is_pinned_and_names_no_creator_and_no_note(worker, tmp_path):  # noqa: F811
    ws = tmp_path / "ws"
    (ws / "kb").mkdir(parents=True)
    (ws / "kb" / "products.json").write_text(json.dumps(coded_catalog(), ensure_ascii=False), encoding="utf-8")
    on = {"platforms": {"reserved": [KEEP_2]}}
    assert worker.RESERVED_LINE.format(styles="A7269901002（测试药盒帽）") == LINE
    assert worker.reserved_line(on, ws, {}) == LINE                            # (none of her ids known: nobody's)
    assert OTHER not in LINE and NOTE not in LINE and "老板" not in LINE
    for off in ({}, {"platforms": {}}, {"platforms": {"reserved": []}}, {"platforms": {"reserved": ""}},
                {"platforms": {"reserved": None}}, {"platforms": {"reserved": ["not an entry"]}}):
        assert worker.reserved_line(off, ws, {}) == "", off
    both = {"platforms": {"reserved": [KEEP_2, {"items": ["3000000000000000999"]}]}}
    assert worker.reserved_line(both, ws, {}) == LINE.replace("（测试药盒帽）", "（测试药盒帽）、商品 3000000000000000999")
    assert worker.reserved_line(on, ws, {"channel": "buyin"}) == ""            # (a 百应 draft: as before)


@pytest.mark.parametrize("meta, hers", [
    ({"creator": {"douyin_ids": ["Someone_Else_01"], "uid": ""}}, True),
    ({"creator": {"douyin_ids": [], "uid": "5100000000000099"}}, True),
    ({"card_accounts": [{"platform": "dy", "no": OTHER, "uid": "", "state": "confirmed"}]}, True),
    ({"card_accounts": [{"platform": "dy", "no": OTHER, "uid": "", "state": "heard"}]}, False),     # (only heard)
    ({"draft_context": {"accounts": [{"platform": "DY", "no": OTHER}]}}, True),
    ({"premise_accounts": [{"kind": "douyin", "no": OTHER, "source": "text"}]}, True),
    ({"account_find": {"found": [{"kind": "douyin", "no": OTHER, "uid": ""}]}}, True),
    ({"account_find": {"typed": [{"kind": "douyin", "no": OTHER}]}}, False),   # (anybody can type another's id)
    ({"creator": {"douyin_ids": ["another_02"], "uid": ""}}, False),
])
def test_her_ids_come_from_what_the_job_carries_from_a_trusted_source(worker, tmp_path, meta, hers):  # noqa: F811
    ws = tmp_path / "ws"
    (ws / "kb").mkdir(parents=True)
    (ws / "kb" / "products.json").write_text(json.dumps(coded_catalog(), ensure_ascii=False), encoding="utf-8")
    on = {"platforms": {"reserved": [{**KEEP_2, "only": [OTHER, "5100000000000099"]}]}}
    assert worker.reserved_line(on, ws, meta) == ("" if hers else LINE)


def test_the_line_comes_after_what_the_bot_knows_of_her_right_before_the_macs_context(worker):  # noqa: F811
    job = {"text": "能寄那顶药盒帽吗", "meta": {"card_accounts": [{"platform": "dy", "no": ACCOUNT, "state": "confirmed"}]}}
    before = worker.prm_prompt(job, 1, "小美", "deals/1.md", [], [], mac_context="<sample_status>\n…\n</sample_status>")
    after = worker.prm_prompt(job, 1, "小美", "deals/1.md", [], [], mac_context="<sample_status>\n…\n</sample_status>",
                              reserved=LINE)
    rows = after.split("\n")
    at = rows.index(LINE)
    assert rows[at - 1].startswith(worker.CARD_HEAD) and rows[at + 1] == "<sample_status>"
    assert after.replace(LINE + "\n", "", 1) == before
    plain = worker.prm_prompt(job, 1, "小美", "deals/1.md", [], [], reserved=LINE).split("\n")
    assert plain[plain.index(LINE) + 1] == worker.CREATOR_NOTE                  # (no context: right before her words)
    assert worker.prm_prompt(job, 1, "小美", "deals/1.md", [], [], reserved="") == worker.prm_prompt(
        job, 1, "小美", "deals/1.md", [], [])


def test_the_same_job_gives_the_same_prompt_without_the_setting_and_one_line_more_with_it(  # noqa: F811
        worker, bot, fake_claude, node, tmp_path, workspace):
    (workspace / "kb" / "products.json").write_text(json.dumps(coded_catalog(), ensure_ascii=False), encoding="utf-8")
    fake_claude.answers(reply_draft="老师，我看一下哈")

    def mac(value="absent"):
        extra = {} if value == "absent" else {"reserved": value}
        return settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), **node.settings(**extra))

    first = creator_says(bot, "能寄那顶药盒帽吗")
    row = bot.relay.store.get(first)
    text, meta = row["text"], job_meta(row)

    def prompt(value, meta=meta):
        if fake_claude.calls():
            bot.relay.submit(CREATOR, CREATOR, text, kind="prm", fresh=True, input_closed=True, meta=meta)
        run_one(worker, bot, mac(value))
        return fake_claude.calls()[-1]["prompt"]

    off = prompt("absent")
    assert "独享款" not in off
    assert prompt([]) == off and prompt("") == off and prompt(None) == off
    on = prompt([KEEP_2])
    head = worker.CREATOR_NOTE + "\n<creator_message>"
    assert on == off.replace(head, LINE + "\n" + head, 1) and on.count(LINE) == 1
    # the creator it is kept for: the prompt as before
    assert prompt([KEEP_2], {**meta, "creator": {"douyin_ids": [OTHER], "uid": ""}}) == prompt(
        "absent", {**meta, "creator": {"douyin_ids": [OTHER], "uid": ""}})
    # her deal linked to that 抖音号 by the bot (meta.creator from the bot itself): the same
    party = bot.prm.store.party_by_wxid(CREATOR)
    bot.prm.store.add_creator_link(party["id"], OTHER, platform="dy", source="register")
    creator_says(bot, "那顶药盒帽能寄吗")
    run_one(worker, bot, mac([KEEP_2]))
    assert "独享款" not in fake_claude.calls()[-1]["prompt"]


# ── a drafted action end to end: blocked in the preview, held at the run ──

COMMISSION = {"action": "dy.designated_commission", "item_id": DY_ITEM2, "creator_platform_id": DY_UID,
              "commission_rate": 20}
COMMISSION_LINE = f"商品 {DY_ITEM2}（A7269901001）是留给别的达人的独享款（{NOTE}），不能给她：这一份不发"


def _mac(bot, fake_claude, node, tmp_path, workspace, value="absent"):  # noqa: F811
    (workspace / "kb" / "products.json").write_text(json.dumps(coded_catalog(), ensure_ascii=False), encoding="utf-8")
    extra = {} if value == "absent" else {"reserved": value}
    return settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), **node.settings(**extra))


def test_a_drafted_commission_of_a_kept_style_comes_back_blocked_and_cannot_be_approved(  # noqa: F811
        worker, bot, fake_claude, node, tmp_path, workspace):
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False)])
    fake_claude.answers(platform_action=COMMISSION)
    creator_says(bot, "好的，就按 20% 吧")
    run_one(worker, bot, _mac(bot, fake_claude, node, tmp_path, workspace, [KEEP_1]))
    [packet] = bot.prm.store.packets()
    block = packet["platform"]["preview"]
    assert block["verdict"] == "blocked" and block["problems"] == [COMMISSION_LINE]
    assert node.calls() == []                                                   # (no command at all)
    out = bot.prm.decide(packet["id"], "execute")
    assert not out["ok"] and bot.prm.store.packet(packet["id"])["status"] == "pending"
    assert not [j for j in bot.relay.store.list_jobs(20) if job_meta(j).get("op") == "platform_execute"]


def test_an_approval_from_before_the_style_was_kept_is_not_run(  # noqa: F811
        worker, bot, fake_claude, node, tmp_path, workspace):
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False),
                rule(["promotion-strategy-create-designated"], dy_designated_done(), execute=True)])
    fake_claude.answers(platform_action=COMMISSION)
    creator_says(bot, "好的，就按 20% 吧")
    run_one(worker, bot, _mac(bot, fake_claude, node, tmp_path, workspace))           # (previewed: nothing kept yet)
    [packet] = bot.prm.store.packets()
    assert packet["platform"]["preview"]["verdict"] == "ready"
    assert bot.prm.decide(packet["id"], "execute")["ok"]
    run_one(worker, bot, _mac(bot, fake_claude, node, tmp_path, workspace, [KEEP_1]))   # (kept since: the run)
    assert not [c for c in node.calls() if "--execute" in c["argv"]]
    execution = bot.prm.store.packet(packet["id"])["platform"]["execution"]
    assert execution["outcome"] == "NOT_RUN" and execution["problems"] == [f"没有执行：{COMMISSION_LINE}（平台没有动）"]


# ── the start's WARNING, --check ──────────────────────────────────────────

def test_a_wrong_entry_is_one_warning_a_start_naming_its_place_never_a_value(worker, tmp_path, caplog):  # noqa: F811
    path = tmp_path / "config.json"
    path.write_text(json.dumps({"relay_url": "http://bot", "token": "t",
                                "platforms": {"reserved": [KEEP_2, {"codes": ["A7"], "only": [OTHER]}]}}), encoding="utf-8")
    with caplog.at_level(logging.WARNING, logger="claude_relay.worker"):
        worker.load_settings(path)
        worker.load_settings(path)                                             # (read again: not said again)
        worker.load_settings(path, warn=False)                                 # (the permission hook: never)
    said = [r.getMessage() for r in caplog.records if "reserved" in r.getMessage()]
    assert said == [f"platforms.reserved[1]: a code is no SKU-code prefix (8 to 64 letters, digits, - or _; a style's "
                    f"code at least): this entry is not used (its style is not reserved) (in {path})"]
    assert OTHER not in said[0] and "A7\"" not in said[0]
    caplog.clear()
    for value in ([], "", None):
        path.write_text(json.dumps({"relay_url": "http://bot", "token": "t", "platforms": {"reserved": value}}),
                        encoding="utf-8")
        with caplog.at_level(logging.WARNING, logger="claude_relay.worker"):
            worker.load_settings(path)
    assert not [r for r in caplog.records if "reserved" in r.getMessage()]


def test_check_says_how_many_styles_are_kept_and_nothing_when_off(  # noqa: F811
        worker, bot, fake_claude, node, tmp_path, workspace, capsys):
    cfg = tmp_path / "config.json"

    def checked(**platform):
        s = settings(bot, fake_claude, tmp_path, prm_workspace=str(workspace), **node.settings(**platform),
                     draft_context={"hat_python": "/nonexistent/python", "hat_index": str(tmp_path / "none")})
        cfg.write_text(json.dumps(s), encoding="utf-8")
        assert worker.main(["--config", str(cfg), "--check"]) == 0
        out = capsys.readouterr().out
        return out.split("\nbot ")[0]                                         # (before the timed lines)

    off = checked()
    assert "reserved" not in off and "独享款" not in off
    assert checked(reserved=[]) == off and checked(reserved="") == off
    on = checked(reserved=[KEEP_2, {"items": ["3000000000000000999"], "note": NOTE}, {"codes": ["A7"]}])
    rows = on.split("\n")
    at = next(n for n, r in enumerate(rows) if r.startswith("reserved styles (platforms.reserved, 独享款): "))
    assert rows[at] == ("reserved styles (platforms.reserved, 独享款): 2 kept from other creators (1 of them from "
                        "everybody) - no sample order, 专属佣金, 专属链接 or 口令 of them for anybody else, and drafts do not "
                        "offer them; 1 line(s) below")
    assert rows[at + 1].startswith("  WARNING: platforms.reserved[2]: a code is no SKU-code prefix")
    assert [r for r in rows if r not in (rows[at], rows[at + 1])] == off.split("\n")
    for word in (OTHER, "A7269901002", "3000000000000000999", NOTE):
        assert word not in on


# ── 「做事」: a kept hat is not put in her order ──────────────────────────

def _prepare(worker, reserved, *, answered=None, accounts=True):  # noqa: F811
    """``task_stage.prepare`` on its own (as test_prm_tasks_worker's ``_prepared``): her picture 1 not sure, picture 2
    sure of CODE_C; her 抖音号 on the deal; ``reserved`` the worker's checker of these entries (None: none)."""
    t = worker.task_stage
    lines = [{"at": 1, "who": "her", "text": "老师这两款都想要"}, {"at": 2, "who": "her", "text": RECEIVER_LINE}]
    photos = [{"name": "图片-1.jpg", "hats": []},
              {"name": "图片-2.jpg", "hats": [hat(STYLE_2, "测试药盒帽二", 1.25, ("粉色", CODE_C, 2.0))]}]
    cfg = {"reserved": worker.platforms.reserved_of(reserved)[0]} if reserved is not None else None
    real = t.extract
    t.extract = lambda asker, ls: (extract(REC), True)
    try:
        meta = {"lines": lines, "answered": answered if answered is not None else {"codes": {"1": [CODE_A]}},
                "deal_accounts": [{"platform": "DY", "account": ACCOUNT, "uid": "", "source": "deal"}] if accounts else []}
        return t.prepare(meta, asker={"host": "h", "model": "m", "key": "k"},
                         find=lambda s: {"searches": [{**x, "candidates": [], "stopped": None} for x in s]},
                         photos=photos, sure=lambda e: e["name"] == "图片-2.jpg",
                         sure_codes=lambda e: [CODE_C] if e["name"] == "图片-2.jpg" else [], pick=None, picture_url=None,
                         cat=catalogue(worker), couriers=["ZTO"],
                         **({"reserved": lambda code, style, item_id, ids: worker.platforms.reserved_hat(
                             cfg, code=code, style=style, item_id=item_id, ids=ids)} if cfg is not None else {}))
    finally:
        t.extract = real


def test_a_hat_kept_for_another_creator_is_left_out_with_its_line_and_the_rest_goes_on(worker):  # noqa: F811
    before = _prepare(worker, None)
    assert [i["code"] for i in before["items"]] == [CODE_A, CODE_C] and before["gaps"] == []
    out = _prepare(worker, [KEEP_2])
    said = f"{CODE_C} 是独享款（{NOTE}），不能寄给她"
    assert [i["code"] for i in out["items"]] == [CODE_A]
    assert out["notes"][0] == said and out["caution"] == said
    assert out["gaps"] == [] and out["action"]["items"] == [{"item_id": DY_ITEM2, "skus": [{"sku_id": DY_SKU2, "qty": 1}]}]
    assert {k: v for k, v in out.items() if k not in ("items", "notes", "caution", "action", "sold")} == \
        {k: v for k, v in before.items() if k not in ("items", "notes", "caution", "action", "sold")}
    # a hat the admin gave is left out too, said once; every hat kept: nothing to order
    out = _prepare(worker, [KEEP_1, KEEP_2], answered={"codes": {"1": [CODE_A, CODE_B]}, "added": [CODE_C]})
    assert out["items"] == [] and out["gaps"] == ["items"] and out["action"] is None
    assert out["notes"][:3] == [f"{CODE_A} 是独享款（{NOTE}），不能寄给她", f"{CODE_B} 是独享款（{NOTE}），不能寄给她", said]


def test_her_own_style_and_no_setting_change_nothing(worker):  # noqa: F811
    before = json.dumps(_prepare(worker, None), ensure_ascii=False, sort_keys=True)
    for reserved in ([], [{**KEEP_2, "only": [ACCOUNT.upper()]}], [{"codes": ["A7269909999"]}]):
        assert json.dumps(_prepare(worker, reserved), ensure_ascii=False, sort_keys=True) == before, reserved
    # her account not known yet: nothing is built anyway, nothing is said of it
    unknown = _prepare(worker, [KEEP_2], accounts=False)
    assert "account" in unknown["gaps"] and CODE_C in [i["code"] for i in unknown["items"]]
    assert not any("独享款" in n for n in unknown["notes"]) and "caution" not in unknown


def _two_pictures(st):
    st.hats.answers(match={"图片-1.jpg": [hat(STYLE_1, "测试药盒帽", 1.25, ("驼色", CODE_A, 2.0), ("咖啡", CODE_B, 12.0)),
                                          hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))],
                           "图片-2.jpg": [hat(STYLE_2, "测试药盒帽二", 1.25, ("粉色", CODE_C, 2.0)),
                                          hat("ACE7CN202699010009", "测试贝雷帽", 1.05, ("黑色", "A7269901009A-M", 9.0))]})
    st.ds.answers.update(spot=SPOT, extract=extract(REC))
    says(st.bot, "老师这两顶都能寄吗")
    says(st.bot, "[图片]", picture="图片-1.jpg")
    says(st.bot, "[图片]", picture="图片-2.jpg")
    says(st.bot, RECEIVER_LINE)


def test_a_task_prepares_her_order_without_the_kept_hat_and_its_draft_says_why(worker, stage):  # noqa: F811
    st = stage
    st.s["platforms"]["reserved"] = [KEEP_2]
    _two_pictures(st)
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert task["state"] == "ready", task
    assert [i["code"] for i in task["items"]] == [CODE_A]
    said = f"{CODE_C} 是独享款（{NOTE}），不能寄给她"
    assert task["fields"]["notes"][0] == said and task["fields"]["caution"] == said
    packet = st.bot.prm.store.packet(task["packet_id"])
    assert packet["needs_attention"] and packet["reason"] == said
    action = packet["platform"]["action"]
    assert action["items"] == [{"item_id": DY_ITEM2, "skus": [{"sku_id": DY_SKU2, "qty": 1}]}]
    assert packet["platform"]["preview"]["verdict"] == "ready"
    assert "reserved" not in [s["name"] for s in packet["platform"]["preview"]["steps"]]   # (nothing kept left in it)
    [create] = [c for c in st.node.calls() if "sample-create" in c["argv"]]
    assert "--execute" not in create["argv"] and [g["sku"] for g in create["spec"]["goods"]] == [DY_SKU2]


def test_a_task_for_the_creator_it_is_kept_for_prepares_as_before(worker, stage):  # noqa: F811
    st = stage
    st.s["platforms"]["reserved"] = [{**KEEP_2, "only": [ACCOUNT]}]
    _two_pictures(st)
    spot_and_prepare(worker, st)
    [task] = st.bot.prm.store.tasks()
    assert task["state"] == "ready" and [i["code"] for i in task["items"]] == [CODE_A, CODE_C]
    assert not task["fields"].get("caution") and not any("独享款" in n for n in task["fields"]["notes"])
    packet = st.bot.prm.store.packet(task["packet_id"])
    assert packet["platform"]["action"]["items"] == [
        {"item_id": DY_ITEM2, "skus": [{"sku_id": DY_SKU2, "qty": 1}]}, {"item_id": DY_ITEM3, "skus": [{"sku_id": DY_SKU3, "qty": 1}]}]
    assert "reserved" not in [s["name"] for s in packet["platform"]["preview"]["steps"]]


# ── the Mac's own Python ───────────────────────────────────────────────────

def test_the_line_and_the_task_step_run_on_the_macs_system_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    ws = tmp_path / "ws"
    (ws / "kb").mkdir(parents=True)
    (ws / "kb" / "products.json").write_text(json.dumps(coded_catalog(), ensure_ascii=False), encoding="utf-8")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, json, sys, pathlib\n"
        f"spec = importlib.util.spec_from_file_location('w', {str(ROOT / 'tools/claude_relay/worker.py')!r})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        f"settings = json.loads({json.dumps({'platforms': {'reserved': [KEEP_2]}}, ensure_ascii=False)!a})\n"
        f"line = w.reserved_line(settings, pathlib.Path({str(ws)!r}), {{}})\n"
        f"hers = w.reserved_line(settings, pathlib.Path({str(ws)!r}), {{'creator': {{'douyin_ids': [{OTHER!r}]}}}})\n"
        "cfg = {'reserved': w.platforms.reserved_of(settings['platforms']['reserved'])[0]}\n"
        f"hat = w.platforms.reserved_hat(cfg, code={CODE_C!r}, ids=['x'])\n"
        "print(json.dumps({'line': line, 'hers': hers, 'hat': hat, 'v': list(sys.version_info[:2])}))\n",
        encoding="utf-8")
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=120, cwd=tmp_path)
    assert run.returncode == 0, run.stderr
    got = json.loads(run.stdout.strip().splitlines()[-1])
    assert got["line"] == LINE and got["hers"] == "" and got["hat"] == f"{CODE_C} 是独享款（{NOTE}），不能寄给她"

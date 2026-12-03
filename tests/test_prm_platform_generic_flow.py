"""万能工具 on the bot's side (src/prm/service.py, src/prm/result.py): with PRM_PLATFORM_GENERIC on the bot takes a
draft's ``cli.run`` (its own check of the family and the argv, a creator id accounted for), says what it knows to the
workers, runs it only after 「执行」 (the stamp of the preview shown), never opens the same thing twice (a fixed action
or another ``cli.run``, both ways), says a red result in words that name the family; with the switch off a ``cli.run``
is refused as any unknown action was.  Every name, number and id is invented."""

import json

import pytest

from test_prm import CREATOR, Bot, Clock
from test_prm_platform_flow import DESIGNATED, block, drafted, mac_runs, record

from platform_fakes import DY_ITEM, DY_UID, XHS_BUYER, XHS_GROUP, XHS_INVITE, XHS_ITEM, XHS_ITEM2
from src.prm import generic, platforms
from src.prm.wechat_review import preview_stamp

NAME = "测试买手 2款 定向25%"
CREATE = {"action": "cli.run", "family": "xhs.plan_create",
          "argv": [f"--name={NAME}", f"--buyer-id={XHS_BUYER}", f"--item={XHS_ITEM}:25,{XHS_ITEM2}:25", "--long-term"],
          "then": [{"read": "xhs.plan_code"}], "about": "她自己买的两款要口令：新建定向计划"}
COMMISSION = {"action": "cli.run", "family": "dy.designated", "argv": [f"--id={DY_ITEM}", f"--uid={DY_UID}", "--to=20"],
              "about": "给她开这一款的专属佣金"}


def run_of(raw, source="read", nick="测试买手"):
    spec = generic.FAMILY_TABLE[raw["family"]]
    ident, kind = (XHS_BUYER, "buyer") if raw["family"] == "xhs.plan_create" else (DY_UID, "uid")
    return {"steps": ["write", "readback"] if raw.get("then") else ["write"],
            "commands": [{"cli": spec["cli"], "argv": raw["argv"]}], "would_write": "a" * 64,
            "recipes": [t["read"] for t in raw.get("then") or []],
            "sources": [{"id": ident, "from": source, "kind": kind, **({"nick": nick} if nick else {})}]}


def gblock(raw=CREATE, verdict="ready", run=None):
    action = platforms.check_action(raw, families=generic.FAMILIES)
    return {"version": 1, "action": action, "verdict": verdict, "problems": [],
            "facts": [{"label": "给谁", "value": "测试买手（粉丝 12000，ID 尾号 0d9e）：请核对是不是她"}],
            "steps": [{"name": "preview", "label": "演练", "execute": False, "command": "node tools/dry-execute.mjs …",
                       "exit_code": 0, "seconds": 1.0, "verdict": verdict, "outcome": "", "problems": [], "facts": [],
                       "raw": "{}"}],
            "run": run if run is not None else run_of(raw), "catalog": {"synced_at": 1.0, "title": ""},
            "previewed_at": 2.0}


@pytest.fixture
def clock():
    return Clock()


def make(clock, tmp_path, on=True):
    b = Bot(clock, tmp_path, prm_platform_generic="on" if on else "off")
    b.prm.register(CREATOR, "小美", "测试达人")
    return b


@pytest.fixture
def bot(clock, tmp_path):
    b = make(clock, tmp_path)
    yield b
    b.prm.stop()
    b.relay.stop()


@pytest.fixture
def off(clock, tmp_path):
    b = make(clock, tmp_path / "off", on=False)
    yield b
    b.prm.stop()
    b.relay.stop()


def test_the_bot_says_cli_run_and_each_family_only_when_on(bot, off):
    for family in generic.FAMILIES:
        assert generic.family_feature(family) in bot.relay.features
    assert generic.FEATURE in bot.relay.features
    assert not any(str(f).startswith("cli.run") for f in off.relay.features)


def test_with_the_switch_off_a_cli_run_is_refused_and_the_reply_kept(off):
    packet = drafted(off, gblock(), reply="老师，口令是 {口令}～")
    assert packet["tool"] == "message.send" and not packet["platform"]
    assert "不认识的平台动作" in packet["reason"]


def test_a_family_the_bot_does_not_take_is_refused(bot):
    raw = {**CREATE, "family": "xhs.plan_stop"}
    bad = {**gblock(), "action": raw}
    with pytest.raises(platforms.ActionRefused) as e:
        platforms.check_block(bad, families=generic.FAMILIES)
    assert e.value.code == "unknown_family"
    packet = drafted(bot, bad, reply="老师，口令是 {口令}～")
    assert packet["tool"] == "message.send" and "类别" in packet["reason"]


def test_a_cli_run_waits_and_runs_only_the_preview_shown(bot):
    packet = drafted(bot, gblock(), reply="老师，口令是 {口令}～")
    assert packet["status"] == "pending" and packet["tool"] == "cli.run"
    assert bot.prm.decide(packet["id"], "send")["ok"] is False
    out = bot.prm.decide(packet["id"], "execute", stamp="0" * 16)
    assert not out["ok"] and out.get("code") == "preview_changed"
    out = bot.prm.decide(packet["id"], "execute", stamp=preview_stamp(packet["platform"]["preview"]))
    assert out["ok"], out
    job = bot.relay.store.get(out["job"])
    meta = json.loads(job["meta"])
    assert meta["action"]["argv"] == CREATE["argv"] and meta["run"]["would_write"] == "a" * 64
    mac_runs(bot, job, record(invite_code=XHS_INVITE, group_id=XHS_GROUP))
    done = bot.prm.store.packet(packet["id"])
    assert done["status"] == "approved" and done["final_text"] == f"老师，口令是 {XHS_INVITE}～"


def test_a_creator_id_the_bot_never_gave_from_context_is_blocked(bot):
    packet = drafted(bot, gblock(COMMISSION, run=run_of(COMMISSION, source="context")), reply="好的老师～")
    preview = packet["platform"]["preview"]
    assert preview["verdict"] == "blocked" and generic.NO_SOURCE in preview["problems"]
    assert not bot.prm.decide(packet["id"], "execute")["ok"]
    packet = drafted(bot, gblock(COMMISSION, run={**run_of(COMMISSION), "sources": []}), reply="好的老师～")
    assert packet["platform"]["preview"]["verdict"] == "blocked"
    packet = drafted(bot, gblock(COMMISSION, run=run_of(COMMISSION, nick="")), reply="好的老师～")      # (no nickname)
    assert generic.NO_NICK in packet["platform"]["preview"]["problems"]
    wrong = run_of(COMMISSION)
    wrong["sources"][0]["kind"] = "account"                                    # (a 号, not a UID, vouched for it)
    packet = drafted(bot, gblock(COMMISSION, run=wrong), reply="好的老师～")
    assert packet["platform"]["preview"]["verdict"] == "blocked"


def test_a_red_result_names_the_family_and_where_to_look(bot):
    packet = drafted(bot, gblock(), reply="老师，口令是 {口令}～")
    out = bot.prm.decide(packet["id"], "execute")
    mac_runs(bot, bot.relay.store.get(out["job"]), record("PARTIAL", group_id=XHS_GROUP))
    failed = bot.prm.store.packet(packet["id"])
    assert failed["status"] == "failed" and "万能工具" in failed["error"] and "千帆" in failed["error"]
    assert XHS_GROUP[-4:] in failed["error"] and XHS_GROUP not in failed["error"] and bot.texts == []


def test_once_only_both_ways_with_the_fixed_commission(bot):
    fixed = drafted(bot, block(DESIGNATED))
    mac_runs(bot, bot.relay.store.get(bot.prm.decide(fixed["id"], "execute")["job"]), record())
    assert bot.prm.store.packet(fixed["id"])["status"] == "approved"
    generic_ = drafted(bot, gblock(COMMISSION, run=run_of(COMMISSION, source="read")), reply="好的老师～")
    out = bot.prm.decide(generic_["id"], "execute")
    assert not out["ok"] and "已经在" in out["error"] and "开过了" in out["error"]


def test_once_only_both_ways_the_other_way_round(bot):
    first = drafted(bot, gblock(COMMISSION, run=run_of(COMMISSION, source="read")), reply="好的老师～")
    mac_runs(bot, bot.relay.store.get(bot.prm.decide(first["id"], "execute")["job"]), record())
    fixed = drafted(bot, block(DESIGNATED))
    out = bot.prm.decide(fixed["id"], "execute")
    assert not out["ok"] and "开过了" in out["error"]
    second = drafted(bot, gblock(COMMISSION, run=run_of(COMMISSION, source="read")), reply="好的老师～")
    out = bot.prm.decide(second["id"], "execute")
    assert not out["ok"] and "开过了" in out["error"]


def test_a_new_preview_reads_the_drafting_jobs_reads_and_is_held_to_them(bot):
    packet = drafted(bot, gblock(verdict="blocked", run={}), reply="老师，口令是 {口令}～")     # (its first one did not pass)
    out = bot.prm.decide(packet["id"], "repreview")
    assert out["ok"], out
    job = bot.relay.store.get(out["job"])
    meta = json.loads(job["meta"])
    assert meta["draft_job"] == packet["job_id"] and isinstance(meta["known"], list) and "sources" not in meta
    # the Mac answers ready, naming a buyer nobody read: the bot blocks it as it would the first preview
    job = bot.relay.next_job(0, ("prm",))
    bad = gblock(run={**run_of(CREATE), "sources": []})
    assert bot.relay.finish(job["id"], {"ok": True, "text": json.dumps(bad), "duration_s": 1})
    bot.relay.tick()
    preview = bot.prm.store.packet(packet["id"])["platform"]["preview"]
    assert preview["verdict"] == "blocked" and generic.NO_SOURCE in preview["problems"]
    assert not bot.prm.decide(packet["id"], "execute")["ok"]


def test_a_stored_cli_run_is_not_run_once_the_switch_is_off(bot, clock, tmp_path):
    packet = drafted(bot, gblock(), reply="老师，口令是 {口令}～")
    later = make(clock, tmp_path / "later", on=False)
    try:
        later.prm._store = bot.prm.store                  # (the same database, the bot restarted with the switch off)
        out = later.prm.decide(packet["id"], "execute", stamp=preview_stamp(packet["platform"]["preview"]))
        assert not out["ok"] and out["error"] == __import__("src.prm.service", fromlist=["x"]).GENERIC_OFF
        assert bot.prm.store.packet(packet["id"])["status"] == "pending"
    finally:
        later.prm.stop()
        later.relay.stop()


def test_the_models_about_comes_last_labelled_and_masked():
    raw = {**CREATE, "about": "给 13800000000 的买手 5e9a8b7c6d5e4f3a2b1c0d9e 开计划"}
    action = platforms.check_action(raw, families=generic.FAMILIES)
    assert "13800000000" not in action["about"] and "5e9a8b7c6d5e4f3a2b1c0d9e" not in action["about"]
    assert "…0d9e" in action["about"] and generic.mask_text(action["about"]) == action["about"]
    assert [d["label"] for d in platforms.describe(action)] == ["类别"]


def test_the_wechat_notice_lists_a_cli_run_whole_and_shows_only_the_last_digits(bot):
    from test_prm_platform_generic import READS, catalog
    from platform_fakes import DRY_STDERR, FakeNode, rule, xhs_groups, xhs_plan_made
    import tempfile
    from pathlib import Path
    with tempfile.TemporaryDirectory() as tmp:
        mp = pytest.MonkeyPatch()
        try:
            node = FakeNode(Path(tmp) / "mac", mp)
            cfg = platforms.config(node.settings(generic={"families": list(generic.FAMILIES)}))
            node.rules([rule(["direct-plans", "--all", "--raw"], xhs_groups()),
                        rule(["tools/dry-execute.mjs"], xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2], "INDETERMINATE"),
                             stderr=DRY_STDERR)])
            preview = platforms.preview(CREATE, cfg, catalog=catalog(), context={"reads": READS})
        finally:
            mp.undo()
    assert preview["verdict"] == "ready", preview["problems"]
    packet = drafted(bot, preview, reply="老师，口令是 {口令}～")
    lines, whole = bot.prm.wechat_review._platform_lines(packet)
    assert whole and lines[0].startswith(f"平台动作：{generic.LABEL}（预览通过")
    assert lines[1].startswith("· 类别：") and lines[-1] == "· 模型写的说明：她自己买的两款要口令：新建定向计划"
    text = "\n".join(lines)
    assert "请核对是不是她" in text and "撤不回" in text
    assert XHS_BUYER not in text and XHS_ITEM not in text and XHS_BUYER[-4:] in text
    assert len(lines) <= 10

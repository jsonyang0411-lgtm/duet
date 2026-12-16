"""万能工具 Part B (2026-12-03): the generic write ``cli.run`` on the platform side (src/prm/generic.py through
src/prm/platforms.py) — the families' checks, the preview (小红书's read-only dry run, 抖音's own preview), the numbers
checked twice, the digest of what would be written, the execution (once, the ledger, drift, cancel, identity flags,
the read-back of the 口令).  Against the fake ``node`` (tests/platform_fakes.py); every name, number and id is
invented."""

import json
import os
import subprocess
from pathlib import Path

import pytest

from src.prm import generic, platforms

from platform_fakes import (
    DRY_STDERR, DY_ITEM, DY_UID, XHS_BUYER, XHS_GROUP, XHS_GROUP2, XHS_INVITE, XHS_ITEM, XHS_ITEM2, FakeNode,
    dy_designated_done, dy_designated_preview, rule, xhs_buyers, xhs_catalog, xhs_group_row, xhs_group_view,
    xhs_groups, xhs_plan_made,
)

ROOT = Path(__file__).resolve().parents[1]
FAMS = generic.FAMILIES
KEY = "e" * 32
NAME = "测试买手 2款 定向25%"
CREATE = {"action": "cli.run", "family": "xhs.plan_create",
          "argv": [f"--name={NAME}", f"--buyer-id={XHS_BUYER}", f"--item={XHS_ITEM}:25,{XHS_ITEM2}:25", "--long-term"],
          "then": [{"read": "xhs.plan_code"}], "about": "她自己买的两款要口令：新建定向计划"}
ADD = {"action": "cli.run", "family": "xhs.plan_item_add", "argv": [f"--group-id={XHS_GROUP}", f"--item={XHS_ITEM2}:25"],
       "then": [{"read": "xhs.plan_code"}], "about": "往她在跑的计划里加一款"}
DESIGNATED = {"action": "cli.run", "family": "dy.designated", "argv": [f"--id={DY_ITEM}", f"--uid={DY_UID}", "--to=20"],
              "about": "给她开这一款的专属佣金"}
READS = [{"view": "xhs.find_buyer", "ids": [XHS_BUYER],
          "who": {XHS_BUYER: {"nick": "测试买手", "fans": 12000, "kind": "buyer"}}}]
DY_READS = [{"view": "jst.lookup", "ids": [DY_UID], "who": {DY_UID: {"nick": "测试抖音达人", "fans": 3000, "kind": "uid"}}}]
SHOP = "4000000000000001"


@pytest.fixture
def node(tmp_path, monkeypatch):
    return FakeNode(tmp_path / "mac", monkeypatch)


@pytest.fixture
def cfg(node):
    return platforms.config(node.settings(dy_expect_shop_id=SHOP, generic={"reads": True, "families": list(FAMS)}))


def catalog():
    cat = xhs_catalog()
    return cat


def preview(cfg, raw=CREATE, **context):
    return platforms.preview(raw, cfg, catalog=catalog(), context={"party_id": 7, "reads": READS, **context})


def texts(block) -> str:
    return " ".join([*block["problems"], *(f["value"] for f in block["facts"]),
                     *(p for s in block["steps"] for p in s["problems"])])


def xhs_rules(groups=(), body_items=(XHS_ITEM, XHS_ITEM2), name=NAME, rate="25"):
    made = xhs_plan_made(name, list(body_items), "INDETERMINATE")
    made["items"][0]["request"]["body"]["plan_infos"] = [{"distributor_rate": rate, "item_id": i} for i in body_items]
    return [rule(["direct-plans", "--all", "--raw"], xhs_groups(*groups)),
            rule(["tools/dry-execute.mjs", "direct-plan"], made, stderr=DRY_STDERR)]


def argvs(node, *needles):
    return [c["argv"] for c in node.calls() if all(n in c["argv"] for n in needles)]


# ── the families' checks ─────────────────────────────────────────────────────────────────────────────────────────

def check(raw, families=FAMS, catalog_=None):
    return platforms.check_action(raw, catalog=catalog_, families=families)


def test_a_good_action_of_each_family_is_taken_as_it_is():
    for raw in (CREATE, ADD, DESIGNATED):
        out = check(raw, catalog_=catalog() if raw is not DESIGNATED else None)
        assert out["argv"] == raw["argv"] and out["family"] == raw["family"] and out["action"] == "cli.run"
    assert check(DESIGNATED)["then"] == []


def with_argv(raw, *argv, **more):
    return {**raw, "argv": list(argv), **more}


@pytest.mark.parametrize("raw, code", [
    (with_argv(CREATE, *CREATE["argv"], "--execute"), "forbidden_flag"),
    (with_argv(CREATE, *CREATE["argv"], "--raw"), "forbidden_flag"),
    (with_argv(CREATE, *CREATE["argv"], "--out=/tmp/x.json"), "forbidden_flag"),
    (with_argv(DESIGNATED, *DESIGNATED["argv"], "--expect-shop-id=1"), "forbidden_flag"),
    (with_argv(DESIGNATED, *DESIGNATED["argv"], "--ladder-bar=100"), "forbidden_flag"),
    (with_argv(DESIGNATED, *DESIGNATED["argv"], "--agreement=a.json"), "forbidden_flag"),
    (with_argv(DESIGNATED, *DESIGNATED["argv"], "--end=2030-01-01"), "forbidden_flag"),
    (with_argv(CREATE, *CREATE["argv"], "--start=2030-01-01"), "forbidden_flag"),
    (with_argv(CREATE, *CREATE["argv"], "--foo=1"), "unknown_flag"),
    (with_argv(CREATE, *CREATE["argv"], f"--item={XHS_ITEM}:20"), "repeated_flag"),
    (with_argv(CREATE, *CREATE["argv"], "positional"), "bad_argv"),
    (with_argv(CREATE, "--name", *CREATE["argv"][1:]), "bad_argv"),
    (with_argv(CREATE, "—name=x", *CREATE["argv"][1:]), "bad_argv"),
    (with_argv(CREATE, "－－name=x", *CREATE["argv"][1:]), "bad_argv"),
    (with_argv(CREATE, "‐‐name=x", *CREATE["argv"][1:]), "bad_argv"),
    (with_argv(CREATE, "--name=a\nb", *CREATE["argv"][1:]), "bad_argv"),
    (with_argv(CREATE, "--name=a b", *CREATE["argv"][1:]), "bad_argv"),
    (with_argv(CREATE, *CREATE["argv"][:3], "--long-term=true"), "bad_argv"),
    (with_argv(CREATE, *CREATE["argv"][:3]), "missing_flag"),
    (with_argv(CREATE, CREATE["argv"][0], CREATE["argv"][1], f"--item={XHS_ITEM}:25.01", "--long-term"), "bad_rate"),
    (with_argv(CREATE, CREATE["argv"][0], CREATE["argv"][1], f"--item={XHS_ITEM}:31", "--long-term"), "over_limit"),
    (with_argv(CREATE, CREATE["argv"][0], CREATE["argv"][1], f"--item={XHS_ITEM}:25/30", "--long-term"), "bad_items"),
    (with_argv(CREATE, CREATE["argv"][0], CREATE["argv"][1], f"--item={XHS_ITEM}:25,{XHS_ITEM}:20", "--long-term"),
     "bad_items"),
    (with_argv(CREATE, CREATE["argv"][0], f"--buyer-id={XHS_BUYER},{XHS_BUYER}", *CREATE["argv"][2:]), "bad_buyer"),
    (with_argv(CREATE, "--name=" + "长" * 36, *CREATE["argv"][1:]), "bad_value"),
    (with_argv(CREATE, "--name=-x", *CREATE["argv"][1:]), "bad_value"),
    (with_argv(DESIGNATED, f"--id={DY_ITEM}", f"--uid={DY_UID},5100000000000003", "--to=20"), "bad_uid"),
    (with_argv(DESIGNATED, f"--id={DY_ITEM}", f"--uid={DY_UID}", "--to=20/30"), "bad_rate"),
    (with_argv(DESIGNATED, f"--id={DY_ITEM}", f"--uid={DY_UID}", "--to=25.5"), "bad_rate"),
    (with_argv(DESIGNATED, f"--id={DY_ITEM}", f"--uid={DY_UID}", "--to=31"), "over_limit"),
    ({**CREATE, "argv": "--name=x --long-term"}, "bad_argv"),
    ({**CREATE, "then": [{"read": "xhs.anything"}]}, "bad_then"),
    ({**DESIGNATED, "then": [{"read": "xhs.plan_code"}]}, "bad_then"),
    ({**CREATE, "about": "长" * 81}, "bad_value"),
    ({**CREATE, "about": ""}, "bad_value"),
    ({**CREATE, "family": "xhs.plan_stop"}, "unknown_family"),
    ({**CREATE, "shell": "rm"}, "extra_param"),
], ids=lambda v: v if isinstance(v, str) else "")
def test_what_the_families_refuse(raw, code):
    with pytest.raises(platforms.ActionError) as e:
        check(raw)
    assert e.value.code == code, str(e.value)


def test_a_family_not_on_and_no_families_at_all_refuse_it():
    with pytest.raises(platforms.ActionError) as e:
        check(CREATE, families=("dy.designated",))
    assert e.value.code == "unknown_family"
    for families in (None, ()):
        with pytest.raises(platforms.ActionError) as e:        # (off: as before, no action of that name)
            check(CREATE, families=families)
        assert e.value.code == "unknown_action"


def test_a_product_not_in_the_catalogue_and_a_lower_mac_cap_are_refused():
    raw = with_argv(CREATE, CREATE["argv"][0], CREATE["argv"][1], "--item=64f1a2b3c4d5e6f7a8b9c0ff:25", "--long-term")
    with pytest.raises(platforms.ActionError) as e:
        check(raw, catalog_=catalog())
    assert e.value.code == "not_in_catalog"
    with pytest.raises(platforms.ActionError) as e:
        platforms.check_action(CREATE, families=FAMS, limits={"max_commission_rate": 20})
    assert e.value.code == "over_limit"


# ── the preview ──────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_new_plan_is_dry_run_and_its_card_says_whom_and_what(node, cfg):
    node.rules(xhs_rules())
    out = preview(cfg)
    assert out["verdict"] == "ready", texts(out)
    run = out["run"]
    assert run["steps"] == ["write", "readback"] and run["commands"] == [{"cli": "xhs", "argv": CREATE["argv"]}]
    assert len(run["would_write"]) == 64 and run["recipes"] == ["xhs.plan_code"]
    assert run["sources"] == [{"id": XHS_BUYER, "from": "read", "view": "xhs.find_buyer", "nick": "测试买手", "fans": 12000,
                               "kind": "buyer"}]
    (dry,) = argvs(node, "tools/dry-execute.mjs")
    assert dry == ["tools/dry-execute.mjs", "direct-plan", "--action=create", *CREATE["argv"]]
    assert not argvs(node, "--execute")
    lines = {f["label"]: f["value"] for f in out["facts"]}
    assert "测试买手" in lines["给谁"] and "粉丝 12000" in lines["给谁"] and "请核对是不是她" in lines["给谁"]
    assert XHS_BUYER[-4:] in lines["给谁"] and XHS_BUYER not in json.dumps(out["facts"], ensure_ascii=False)
    assert "25%" in lines["什么款、佣金"] and XHS_ITEM[-4:] in lines["什么款、佣金"]
    assert "撤不回" in lines["撤不撤得回"] and "{口令}" in lines["执行以后"] and "xhs.find_buyer" in lines["起草时查了"]
    assert 3 <= len(out["facts"]) <= 8
    assert platforms.check_block(out, families=FAMS)["run"] == platforms.check_plan(out["action"], run)


def test_coupons_on_say_they_are_made_by_hand(node, tmp_path, monkeypatch):
    cfg = platforms.config(node.settings(xhs_plan_coupons=True, generic={"families": list(FAMS)}))
    node.rules(xhs_rules())
    out = preview(cfg)
    assert out["verdict"] == "ready" and "专属券要手动建" in texts(out)


def test_her_running_plan_blocks_a_new_one(node, cfg):
    node.rules(xhs_rules(groups=[xhs_group_row(XHS_GROUP, "她的计划", 2, [XHS_BUYER], [XHS_ITEM])]))
    out = preview(cfg)
    assert out["verdict"] == "blocked" and generic.LIVE_PLAN in out["problems"]
    assert not argvs(node, "tools/dry-execute.mjs")


def test_a_creator_id_nobody_read_or_gave_is_blocked(node, cfg):
    node.rules(xhs_rules())
    out = preview(cfg, reads=[])
    assert out["verdict"] == "blocked" and generic.NO_SOURCE in out["problems"] and not node.calls()
    out = preview(cfg, reads=[], known=[XHS_BUYER.lower()])                  # (the bot gave it: no nickname read)
    assert out["verdict"] == "blocked" and generic.NO_NICK in out["problems"]
    # only an identity field of the right read vouches: the id as any other token of an answer, or as a 聚水潭 uid, not
    for reads in ([{"view": "xhs.plans", "ids": [XHS_BUYER], "who": {}}],
                  [{"view": "jst.find", "ids": [XHS_BUYER], "who": {XHS_BUYER: {"nick": "x", "kind": "uid"}}}],
                  [{"view": "xhs.find_buyer", "ids": [XHS_BUYER], "who": {XHS_BUYER: {"nick": "", "kind": "buyer"}}}]):
        out = preview(cfg, reads=reads)
        assert out["verdict"] == "blocked" and generic.NO_SOURCE in out["problems"], reads


def test_a_flag_of_25_and_a_body_of_30_is_blocked(node, cfg):
    node.rules(xhs_rules(rate="31"))                # (over the company's cap: 30 since 2026-12-16)
    out = preview(cfg)
    assert out["verdict"] == "error" and "超过上限" in texts(out)
    node.rules(xhs_rules(rate="30"))
    out = preview(cfg)
    assert out["verdict"] == "error" and "对不上" in texts(out)
    node.rules(xhs_rules(rate="20"))
    out = preview(cfg)
    assert out["verdict"] == "error" and "对不上" in texts(out)
    node.rules(xhs_rules(name="别的名字"))
    out = preview(cfg)
    assert out["verdict"] == "error" and "对不上" in texts(out)


def test_a_reserved_item_is_blocked_before_any_command(node, tmp_path):
    cfg = platforms.config(node.settings(generic={"families": list(FAMS)},
                                         reserved=[{"items": [XHS_ITEM2], "only": ["someone_else_01"]}]))
    out = preview(cfg)
    assert out["verdict"] == "blocked" and "独享款" in texts(out) and not node.calls()
    assert out["steps"][0]["name"] == platforms.RESERVED_STEP


def test_adding_items_needs_her_live_plan(node, cfg):
    view = xhs_group_view(XHS_GROUP, "她的计划", 2, [XHS_ITEM], raw=True)
    add = xhs_plan_made(NAME, [XHS_ITEM2], "INDETERMINATE")
    add["items"][0]["request"]["body"] = {"group_id": XHS_GROUP, "plan_infos": [{"item_id": XHS_ITEM2, "distributor_rate": "25"}]}
    node.rules([rule([f"--group-id={XHS_GROUP}", "--raw"], view),
                rule(["tools/dry-execute.mjs", "direct-plan", "--action=item-add"], add, stderr=DRY_STDERR)])
    out = preview(cfg, ADD)
    assert out["verdict"] == "ready", texts(out)
    assert out["run"]["buyer_id"] == XHS_BUYER and "尾号" in texts(out)
    node.rules([rule([f"--group-id={XHS_GROUP}", "--raw"], xhs_group_view(XHS_GROUP, "她的计划", 3, [XHS_ITEM], raw=True))])
    assert preview(cfg, ADD)["verdict"] == "blocked"
    other = xhs_group_view(XHS_GROUP, "别人的计划", 2, [XHS_ITEM], raw=True, buyers=("5e9a8b7c6d5e4f3a2b1c0aaa",))
    node.rules([rule([f"--group-id={XHS_GROUP}", "--raw"], other)])
    out = preview(cfg, ADD)
    assert out["verdict"] == "blocked" and "不是起草时查到的她" in texts(out)


def test_the_commission_preview_appends_the_shop_and_the_fixed_end_and_says_it_wrote_nothing(node, cfg):
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview())])
    out = preview(cfg, DESIGNATED, reads=DY_READS)
    assert out["verdict"] == "ready", texts(out)
    (call,) = node.calls()
    assert call["argv"] == ["bin/dy.mjs", "buyin", "promotion-strategy-create-designated", *DESIGNATED["argv"],
                                "--end=long", f"--expect-shop-id={SHOP}"]
    assert "邀约台账" in texts(out) and out["run"]["steps"] == ["write"]
    said = dy_designated_preview()
    said["executed"], said["platformWrites"] = True, 1
    node.rules([rule(["promotion-strategy-create-designated"], said)])
    out = preview(cfg, DESIGNATED, reads=DY_READS)
    assert out["verdict"] == "error" and "executed" in texts(out)
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview(unlocated=True))])
    assert "万能工具不建推广" in texts(preview(cfg, DESIGNATED, reads=DY_READS))


def test_without_the_dry_run_tool_nothing_is_approvable(node, cfg):
    (node.dirs["xhs"] / "tools/dry-execute.mjs").unlink()
    node.rules(xhs_rules())
    out = preview(cfg)
    assert out["verdict"] == "unavailable" and not argvs(node, "direct-plan")


# ── the approval and the execution ───────────────────────────────────────────────────────────────────────────────

def ready_run(node, cfg, raw=CREATE, **context):
    out = preview(cfg, raw, **context)
    assert out["verdict"] == "ready", texts(out)
    return out["run"]


def execute(cfg, tmp_path, run, raw=CREATE, key=KEY, cancelled=None):
    return platforms.execute(raw, cfg, plan=run, key=key, ledger=tmp_path / "ledger", catalog=catalog(),
                             context={"packet_id": 3}, cancelled=cancelled)


def made_rules(groups=()):
    return [*xhs_rules(groups=groups),
            rule([f"--group-id={XHS_GROUP}", "--raw"], xhs_group_view(XHS_GROUP, NAME, 2, [XHS_ITEM, XHS_ITEM2], raw=True)),
            rule(["direct-plan", "--action=create"], xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2]), execute=True)]


def test_an_approval_is_held_to_the_actions_argv():
    action = check(CREATE)
    run = {"steps": ["write", "readback"], "commands": [{"cli": "xhs", "argv": CREATE["argv"]}], "would_write": "a" * 64,
           "recipes": ["xhs.plan_code"], "sources": []}
    assert platforms.check_plan(action, run)["commands"] == run["commands"]
    for bad in ({**run, "commands": [{"cli": "xhs", "argv": CREATE["argv"][:3] + ["--long-term", "--execute"]}]},
                {**run, "commands": [{"cli": "dy", "argv": CREATE["argv"]}]},
                {**run, "would_write": "x"}, {**run, "steps": ["write"]}, {**run, "recipes": ["other"]}):
        with pytest.raises(platforms.ActionError):
            platforms.check_plan(action, bad)


def test_approved_the_plan_is_made_once_and_its_code_read_back(node, cfg, tmp_path):
    node.rules(made_rules())
    run = ready_run(node, cfg)
    out = execute(cfg, tmp_path, run)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    assert out["created"]["invite_code"] == XHS_INVITE and out["created"]["group_id"] == XHS_GROUP
    (write,) = argvs(node, "--execute")
    assert write == ["bin/xhs.mjs", "direct-plan", "--action=create", *CREATE["argv"], "--execute"]
    text, missing = platforms.fill_reply("老师，口令是 {口令}～", check(CREATE), out["created"])
    assert text == f"老师，口令是 {XHS_INVITE}～" and missing == []
    ledger = (tmp_path / "ledger" / f"{KEY}.json").read_text(encoding="utf-8")
    assert XHS_INVITE not in ledger
    assert execute(cfg, tmp_path, run)["outcome"] == "ALREADY_RUN" and len(argvs(node, "--execute")) == 1
    assert platforms.check_record(out)["created"]["invite_code"] == XHS_INVITE


def test_a_platform_that_moved_since_the_preview_is_not_run(node, cfg, tmp_path):
    node.rules(made_rules())
    run = ready_run(node, cfg)
    node.rules([rule(["direct-plans", "--all", "--raw"], xhs_groups()),
                *xhs_rules(body_items=(XHS_ITEM,))[1:]])           # (the would-be body changed: one item)
    out = execute(cfg, tmp_path, run)
    assert out["outcome"] == "NOT_RUN" and not argvs(node, "--execute")
    assert "对不上" in " ".join(out["problems"]) or generic.DRIFT in out["problems"]
    assert not (tmp_path / "ledger" / f"{KEY}.json").exists()
    node.rules(made_rules(groups=[xhs_group_row(XHS_GROUP2, "运营手建的", 2, [XHS_BUYER], [XHS_ITEM])]))
    out = execute(cfg, tmp_path, run)
    assert out["outcome"] == "NOT_RUN" and generic.LIVE_PLAN in " ".join(out["problems"]) and not argvs(node, "--execute")
    node.rules(made_rules())
    out = execute(cfg, tmp_path, {**run, "would_write": "0" * 64})
    assert out["outcome"] == "NOT_RUN" and generic.DRIFT in out["problems"]


def test_a_job_cancelled_before_the_claim_writes_nothing(node, cfg, tmp_path):
    node.rules(made_rules())
    run = ready_run(node, cfg)
    out = execute(cfg, tmp_path, run, cancelled=lambda: True)
    assert out["outcome"] == "NOT_RUN" and "取消" in " ".join(out["problems"])
    assert not argvs(node, "--execute") and not (tmp_path / "ledger" / f"{KEY}.json").exists()


def test_the_commission_runs_with_the_identity_flag_and_its_fixed_end(node, cfg, tmp_path):
    node.rules([rule(["promotion-strategy-create-designated"], dy_designated_preview(), execute=False),
                rule(["promotion-strategy-create-designated"], dy_designated_done(), execute=True)])
    run = ready_run(node, cfg, DESIGNATED, reads=DY_READS)
    out = execute(cfg, tmp_path, run, raw=DESIGNATED)
    assert out["outcome"] == "VERIFIED_SUCCESS", out
    (write,) = argvs(node, "--execute")
    assert write[-3:] == ["--end=long", f"--expect-shop-id={SHOP}", "--execute"]
    assert platforms.reply_problems("", check(DESIGNATED), run) == []          # (a commission may say nothing)
    assert platforms.reply_problems("", check(CREATE), {}) != []
    assert platforms.reply_problems("{口令}", check(DESIGNATED), run) != []     # (no read-back: no {口令})


def test_a_plan_made_whose_code_is_not_read_is_partial(node, cfg, tmp_path):
    node.rules([*xhs_rules(),
                rule([f"--group-id={XHS_GROUP}", "--raw"], xhs_group_view(XHS_GROUP, NAME, 2, [XHS_ITEM, XHS_ITEM2],
                                                                           raw=True, code=None)),
                rule(["direct-plan", "--action=create"], xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2]), execute=True)])
    out = execute(cfg, tmp_path, ready_run(node, cfg))
    assert out["outcome"] == "PARTIAL" and out["created"]["group_id"] == XHS_GROUP
    red = generic.red_text(check(CREATE), "PARTIAL", "", out["created"], "uncertain")
    assert "千帆" in red and XHS_GROUP[-4:] in red and XHS_GROUP not in red and "不要再批" in red


def test_a_worker_whose_families_were_turned_off_does_not_run_it(node, tmp_path):
    cfg = platforms.config(node.settings(generic={"families": list(FAMS)}))
    node.rules(made_rules())
    run = ready_run(node, cfg)
    off = platforms.config(node.settings())
    out = execute(off, tmp_path, run)
    assert out["outcome"] == "NOT_RUN" and not argvs(node, "--execute")


# ── the switch ───────────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("value, reads, families, problems", [
    (None, False, (), 0), ({}, False, (), 0), ("", False, (), 0),
    ({"reads": True}, True, (), 0), ({"families": ["dy.designated", "xhs.plan_create"]}, False,
                                     ("xhs.plan_create", "dy.designated"), 0),
    ("on", False, (), 1), ({"reads": "yes"}, False, (), 1), ({"families": ["xhs.plan_stop"]}, False, (), 1),
    ({"families": "dy.designated"}, False, (), 1), ({"reads": True, "other": 1}, True, (), 1),
])
def test_the_workers_switch_reads_platforms_generic(value, reads, families, problems):
    settings = {"platforms": {"generic": value}} if value is not None else {"platforms": {}}
    gen = generic.settings_of(settings)
    assert (gen["reads"], gen["families"], len(gen["problems"])) == (reads, families, problems)
    for said in gen["problems"]:
        assert "yes" not in said and "on" != said                      # (the key, never the value)
    cfg = platforms.config(settings)
    assert ("generic" in cfg) == bool(reads or families or problems)


def test_the_worker_side_runs_on_the_macs_python_3_9():
    if not Path("/usr/bin/python3").exists():
        pytest.skip("no /usr/bin/python3")
    script = (
        "import importlib.util, json\n"
        f"spec = importlib.util.spec_from_file_location('p', {str(ROOT / 'src/prm/platforms.py')!a})\n"
        "p = importlib.util.module_from_spec(spec); spec.loader.exec_module(p)\n"
        f"raw = json.loads({json.dumps(CREATE)!a})\n"
        "a = p.check_action(raw, families=p.generic.FAMILIES)\n"
        "run = {'steps': ['write', 'readback'], 'commands': [{'cli': 'xhs', 'argv': a['argv']}], 'would_write': 'a' * 64,"
        " 'recipes': ['xhs.plan_code'], 'sources': []}\n"
        "print(a['family'], p.check_plan(a, run)['steps'], p.fill_reply('{\\u53e3\\u4ee4}', a, {'invite_code': 'Ab12'})[0],"
        " p.generic.safe({'phone': '1', 'x': 'call 13800000000', 'inviteCode': 'Q'}))\n")
    out = subprocess.run(["/usr/bin/python3", "-I", "-c", script], capture_output=True, text=True, timeout=60,
                         env={k: v for k, v in os.environ.items() if not k.startswith("PYTHON")})
    assert out.returncode == 0, out.stderr
    assert out.stdout.split()[:4] == ["xhs.plan_create", "['write',", "'readback']", "Ab12"]
    assert "13800000000" not in out.stdout and "'phone'" not in out.stdout


# ── review of 216dc7b ─────────────────────────────────────────────────────────────────────────────────────────────

def test_the_platforms_own_lines_are_kept_with_ids_by_their_last_digits(node, cfg):
    said = dy_designated_preview(addable=False)
    said["creators"]["check"]["verdicts"][0]["reminder"] = "达人已在其他策略中，提交后会迁到新策略"
    node.rules([rule(["promotion-strategy-create-designated"], said)])
    out = preview(cfg, DESIGNATED, reads=DY_READS)
    shown = [{k: st[k] for k in ("facts", "problems")} for st in out["steps"]]   # (the exact argv: the console's command)
    text = json.dumps(shown + out["facts"] + out["problems"], ensure_ascii=False)
    assert out["verdict"] == "blocked" and "达人已在其他策略中" in text and "迁到新策略" in text
    assert DY_UID not in text and DY_UID[-4:] in text and "低佣金规则" in text
    made = xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2], "INDETERMINATE")
    made["state"] = {"warnings": ["买手可能看不到这个计划"]}
    node.rules([rule(["direct-plans", "--all", "--raw"], xhs_groups()),
                rule(["tools/dry-execute.mjs", "direct-plan"], made, stderr=DRY_STDERR)])
    out = preview(cfg)
    labels = {f["label"]: f["value"] for f in out["facts"]}
    assert out["verdict"] == "ready" and labels["页面提示"] == "买手可能看不到这个计划" and "长期有效" in labels["有效期"]
    assert out["facts"][-1]["label"] == "模型写的说明"


@pytest.mark.parametrize("change", ["two-rows", "two-refused", "none-refused"])
def test_the_dry_run_must_be_exactly_one_refused_write(node, cfg, change):
    made = xhs_plan_made(NAME, [XHS_ITEM, XHS_ITEM2], "INDETERMINATE")
    stderr = DRY_STDERR
    if change == "two-rows":
        made["items"].append(dict(made["items"][0]))
    elif change == "two-refused":
        stderr = DRY_STDERR.replace("writes refused: 1", "writes refused: 2")
    else:
        stderr = ""
    node.rules([rule(["direct-plans", "--all", "--raw"], xhs_groups()),
                rule(["tools/dry-execute.mjs", "direct-plan"], made, stderr=stderr)])
    out = preview(cfg)
    assert out["verdict"] == "error" and "不是正好一个写" in texts(out)

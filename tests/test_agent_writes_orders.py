"""The ``order`` and ``doc`` kinds of src/agent/proposals.py with ``src.agent.assist.run`` replaced by a fake that
answers the way tools/assistant/assist.py prints (read from ``cmd_preview`` / ``cmd_create`` / ``_doc`` / ``doc_write``).

Exact argv of preview / create / again / loan / fill / write with the fingerprint, the exit-code mapping, the spec hash,
and: nothing ever runs ``create`` / ``--write`` without the operator's approval line."""

import json
import re

import pytest

from src.agent import assist as agent_assist
from src.agent.base import ToolError

from agent_writes_support import Env

from portable_fs import FILE_MODE

FP = "abcdef012345"
FP2 = "0123456789ab"
LINK = "https://docs.qq.com/sheet/DUXhhQWJjZGVm?tab=BB08J2"
RECEIVER = {"name": "张三", "phone": "〈手机1〉", "province": "广东省", "city": "佛山市", "district": "南海区",
            "address": "某某路 100 号 1 栋 101 室"}
SAMPLE = {"creator_platform": "dy", "creator_account": "mei.test01", "hats": ["A7260000000A-F", "A7260000000B-F"],
          "receiver": RECEIVER}
RETURN = {"creator_platform_id": "mei.test01", "waybills": ["SF1234567890123"], "comments": "寄回 2 顶"}
LOAN = {"loan": {"studio": "测试造型工作室", "asked_by": "老板，私聊，12-08", "for": "剧组拍摄的造型",
                 "return_by": "2026-12-31"}, "hats": ["A7260000000A-F"], "receiver": RECEIVER}
CREATE_OK = ("开始建（只发一次，不重试）…\n\n结果：写入成功，读回核验通过（VERIFIED_SUCCESS）\n"
             "  聚水潭 · 建寄样单：写入成功，读回核验通过\n  寄样单号：YP2612090000001（内部单号，不发给达人）\n"
             "  读回：聚水潭现在写着「待发货」\n建好了。给她的话由老板 / 运营自己发（助手不发微信）。\n")


def preview_text(spec, fp=FP, hats="2 顶", extra=""):
    return ("预览（只读：什么都没建，和机器人「待审批」里的预览是同一个）\n\n要建的寄样单（抖店的商品）：\n"
            f"  达人：抖音号 …0001\n  帽子 {hats}：\n    1. A7260000000A-F  黑色  × 1  「测试贝雷帽」\n"
            "  收件：张* 139****1111 广东省 佛山市 南海区 某某路 10…（15 字）\n"
            "  手机 139****1111（〈手机1〉）：在「小美」的聊天里读到的\n  快递：ZTO（寄付，邮费我们出）\n\n"
            "聚水潭 / 平台说：预览通过，可以批准执行\n\n"
            "对图单：/home/x/sheets/20261209-100000/sheet.png（只给运营看，不发给达人；7 天后自动删掉）\n"
            f"  第 1 行 A7260000000A-F（左边 1.jpg）：√\n{extra}\n"
            f"指纹：{fp}（30 分钟内、单子不改才有效）\n要建：先把上面这些给老板 / 运营看，他说「建」以后再运行（电脑还会再问一次）：\n"
            f"  python -X utf8 /x/assist.py create {spec} --yes-i-read-this {fp}\n")


DRY_RUN = ("演练（什么都没写）：\n子表 BB08J2；plan 填表/x.json：2 行（页面第 6、7 行），4 格；品牌 ACE7CN，品牌列 D「品牌」\n"
           "第 6 行：品牌列空着\n  D「品牌」 ← ACE7CN（文字）｜现在空着\n  E「款式」 ← 贝雷帽（文字）｜现在空着\n  样式：plan 没给，不动样式\n"
           "第 7 行：品牌列空着\n  D「品牌」 ← ACE7CN（文字）｜现在空着\n  E「款式」 ← 渔夫帽（文字）｜现在空着\n  样式：plan 没给，不动样式\n"
           "\n指纹：{fp}（30 分钟内、plan 不改、这几行不变才有效）\n"
           "写之前：请店主在页面上看第 6、7 行（空格子是空白，别人填过的是 * * * * * * *），或者把这几行截图发给你看；\n"
           "确实空着（或者就是我们的）、他看过上面每一格、亲口说「写」，再运行（电脑还会再问一次）：\n"
           "  python -X utf8 /x/assist.py doc fill \"{link}\" --plan 填表/x.json --write --page-checked --fingerprint {fp}\n")
PLAN = {"brand": "ACE7CN", "brand_col": "D", "header_row": 1,
        "rows": [{"sheet_row": 6, "cells": {"D": "ACE7CN", "E": "贝雷帽"}},
                 {"sheet_row": 7, "cells": {"D": "ACE7CN", "E": "渔夫帽"}}]}


class FakeAssist:
    """Replaces ``src.agent.assist.run``: every call is kept; ``previews`` / ``writes`` are the answers in order."""

    def __init__(self):
        self.calls = []
        self.preview = lambda argv: (0, preview_text(argv[1]), "")
        self.write = lambda argv: (0, CREATE_OK, "")

    def __call__(self, settings, workspace, argv, timeout=300.0):
        self.calls.append((list(argv), timeout))
        writing = argv[0] in ("create", "create-again") or "--write" in argv
        answer = self.write if writing else self.preview
        out = answer(list(argv))
        if isinstance(out, Exception):
            raise out
        return out

    def argvs(self):
        return [c[0] for c in self.calls]

    def writes(self):
        return [a for a in self.argvs() if a[0] in ("create", "create-again", "settle") or "--write" in a]


@pytest.fixture
def fake(monkeypatch):
    fake = FakeAssist()
    monkeypatch.setattr(agent_assist, "run", fake)
    return fake


@pytest.fixture
def env(tmp_path, monkeypatch):
    return Env(tmp_path, monkeypatch)


def spec_of(env, n=1):
    payload = json.loads(env.rows()[n - 1]["payload"])
    return payload, env.settings.workspace / payload["spec"]


def test_a_sample_order_is_previewed_filed_and_created_with_the_fingerprint(env, fake):
    out = env.call("propose_sample_order", SAMPLE)
    assert not out.error, out.text
    payload, path = spec_of(env)
    assert re.fullmatch(r"寄样单/agent-\d{8}-\d{6}-[0-9a-f]{6}\.json", payload["spec"])
    assert fake.argvs() == [["preview", payload["spec"]]] and fake.writes() == []
    assert (path.stat().st_mode & 0o777) == FILE_MODE and json.loads(path.read_text(encoding="utf-8"))["hats"] == [
        {"code": "A7260000000A-F"}, {"code": "A7260000000B-F"}]
    assert payload["fingerprint"] == FP and payload["command"] == "create" and payload["action"] == "jst.sample_order"
    card = env.proposals.card("s1", env.turn)
    assert "收件地区（单子文件里的省、市）：广东省佛山市" in card and "张三" not in card and "139****1111" in card
    assert "  收件：张* 139****1111 广东省 佛山市 南海区 某某路 10…（15 字）" in card        # assist.py's own masked line stays
    assert "100 号 1 栋 101 室" not in card
    assert FP not in card and "--yes-i-read-this" not in card and "…0001" in card and "mei.test01" not in card
    assert env.proposals.operator_line("s1", "可以，建吧") is None and fake.writes() == []
    done = env.proposals.operator_line("s1", "执行 1")
    assert fake.writes() == [["create", payload["spec"], "--yes-i-read-this", FP]]
    assert fake.calls[-1][1] >= 1800                                  # never cut short in the middle of a write
    assert "YP2612090000001" in done.text and "YP2612090000001" in done.note and env.state() == "done"
    assert "139" not in done.note and "某某路" not in done.text + done.note
    assert "没有还能执行" in env.proposals.operator_line("s1", "执行 1").text and len(fake.writes()) == 1


def test_cross_shop_selection_and_cost_shop_are_written_into_the_private_spec(env, fake):
    args = {**SAMPLE, "shop": "tb", "cost_shop": "dy", "hats": [{
        "code": "A7260000000A-F", "item_id": "9000123456789", "title": "测试淘宝实时商品", "sku_id": "tb-sku-1",
    }]}
    out = env.call("propose_sample_order", args)
    assert not out.error, out.text
    payload, path = spec_of(env)
    spec = json.loads(path.read_text(encoding="utf-8"))
    assert spec["creator_platform"] == "dy" and spec["shop"] == "tb" and spec["cost_shop"] == "dy"
    assert spec["hats"] == args["hats"] and fake.writes() == []
    assert (path.stat().st_mode & 0o777) == FILE_MODE
    for bad in ({**LOAN, "cost_shop": "dy"}, {**LOAN, "hats": args["hats"]},
                {**SAMPLE, "hats": [{"code": "A7260000000A-F", "item_id": "9000123456789"}]}):
        assert env.call("propose_sample_order", bad).error


def test_allow_repeat_goes_into_the_private_spec_and_stands_first_on_the_card(env, fake):
    out = env.call("propose_sample_order", {**SAMPLE, "allow_repeat": True})
    assert not out.error, out.text
    payload, path = spec_of(env)
    assert json.loads(path.read_text(encoding="utf-8"))["allow_repeat"] is True and payload["allow_repeat"] is True
    card = env.proposals.card("s1", env.turn)
    assert "包含她曾寄过的商品（已启用 allowRepeat）" in card and "（含她寄过的同款）" in card
    for bad in ({**SAMPLE, "allow_repeat": "yes"}, {**LOAN, "allow_repeat": True}):
        assert env.call("propose_sample_order", bad).error
    assert not env.call("propose_sample_order", {**SAMPLE, "allow_repeat": False}).error


def test_again_loan_and_return_use_their_own_commands(env, fake):
    ctx = env.ctx()
    assert not env.call("propose_sample_order", {**SAMPLE, "again": True}, ctx).error
    assert not env.call("propose_sample_order", LOAN, ctx).error
    assert not env.call("propose_return_order", RETURN, ctx).error
    p1, _ = spec_of(env, 1)
    p2, loan_path = spec_of(env, 2)
    p3, return_path = spec_of(env, 3)
    assert fake.argvs() == [["preview-again", p1["spec"]], ["preview", p2["spec"], "--loan"], ["preview", p3["spec"]]]
    loan_spec = json.loads(loan_path.read_text(encoding="utf-8"))
    assert "loan" in loan_spec and not set(loan_spec) & {"creator_platform", "creator_account", "creator_uid", "shop"}
    assert json.loads(return_path.read_text(encoding="utf-8")) == {
        "action": "jst.return_order", "creator_platform_id": "mei.test01", "waybills": ["SF1234567890123"],
        "comments": "寄回 2 顶"}
    env.proposals.operator_line("s1", "执行 1 的 1、2、3")
    assert fake.writes() == [["create-again", p1["spec"], "--yes-i-read-this", FP],
                             ["create", p2["spec"], "--loan", "--yes-i-read-this", FP],
                             ["create", p3["spec"], "--yes-i-read-this", FP]]


@pytest.mark.parametrize("args", [
    {**SAMPLE, "loan": LOAN["loan"]},                                    # a loan names no creator
    {**LOAN, "again": True},                                              # a loan has no 「再寄一张」
    {**SAMPLE, "creator_uid": "5100000000000002"},                        # one id, not two
    {k: v for k, v in SAMPLE.items() if k != "creator_account"},
    {**SAMPLE, "creator_platform": "ks"},
    {**SAMPLE, "hats": []},
    {**SAMPLE, "hats": ["不是编码"]},
    {**SAMPLE, "hats": [{"code": "A7260000000A-F", "photo": "/etc/passwd"}]},
    {**SAMPLE, "hats": [{"code": "A7260000000A-F", "photo": "../x.jpg"}]},
    {**SAMPLE, "receiver": {**RECEIVER, "extra": "x"}},
    {**SAMPLE, "receiver": {k: v for k, v in RECEIVER.items() if k != "district"}},
    {**SAMPLE, "again": "yes"},
    {**SAMPLE, "yes_i_read_this": FP},
    {**LOAN, "loan": {**LOAN["loan"], "same_name_ok": True}},
], ids=lambda a: str(sorted(a))[:60])
def test_a_badly_formed_order_is_refused_before_any_command_and_leaves_no_file(env, fake, args):
    out = env.call("propose_sample_order", args)
    assert out.error and fake.calls == [] and env.rows() == []
    assert list((env.settings.workspace / "寄样单").glob("*")) == []


def test_a_preview_that_is_not_ready_files_nothing_and_removes_the_order_file(env, fake):
    fake.preview = lambda argv: (1, "预览（只读）\n\n要建的寄样单：\n  收件：张* 139****1111 广东省 佛山市 …\n"
                                 "  手机 139****1111（〈手机1〉）：不是从读聊天来的\n\n不能建：\n"
                                 "  她 7 天内已经有寄样单（下面列着）：YP26120800001\n\n现在不能建：先把上面说的问题处理了，再预览一次。\n", "")
    out = env.call("propose_sample_order", SAMPLE)
    assert out.error and "7 天内已经有寄样单" in out.text and "什么都没做" in out.text
    assert "139" not in out.text and "收件" not in out.text and env.rows() == []
    assert list((env.settings.workspace / "寄样单").glob("*")) == [] and fake.writes() == []


def test_a_preview_nobody_can_read_is_refused(env, fake):
    fake.preview = lambda argv: (0, "something else\n", "")
    assert env.call("propose_sample_order", SAMPLE).error and env.rows() == []
    fake.preview = lambda argv: ToolError("这条命令 600 秒还没跑完，停掉了（preview）。")
    assert env.call("propose_sample_order", SAMPLE).error and env.rows() == []


@pytest.mark.parametrize("rc, out, state, words", [
    (0, CREATE_OK, "done", "已做好"),
    (1, "没有 --yes-i-read-this <指纹>：先 preview，给人看过、他说「建」\n", "failed", "什么都没写"),
    (1, "这份预览是 10:00 的，超过 30 分钟了：重新预览再给人看\n", "failed", "什么都没写"),
    (1, "开始建（只发一次，不重试）…\n\n结果：平台拒绝了，或者没有发出（FAILED）\n平台没有建（什么都没写）：把上面的原因告诉店主\n",
     "failed", "什么都没写"),
    (1, "开始建（只发一次，不重试）…\n\n结果：发出了，结果未知（INDETERMINATE）\n结果不确定：不要再建一张。请店主到聚水潭寄样管理看这一张建了没有；"
        "看过以后由他决定记下：建了 → settle 1a2b3c4d made <YP单号>；没建 → settle 1a2b3c4d not-made\n", "unknown", "settle 1a2b3c4d"),
    (1, "开始建（只发一次，不重试）…\n\n结果：做了一部分（PARTIAL）\n  寄样单号：YP2612090000002（内部单号，不发给达人）\n"
        "寄样单 YP2612090000002 已经建好，审核没做成：请店主到聚水潭寄样管理找这张单、点「审核通过」。不要再建一张。\n", "unknown", "审核没做成"),
    (1, "开始建（只发一次，不重试）…\n\n结果：这次批准已经执行过，不再执行（ALREADY_RUN）\n这张单已经建过一次了，不会再建。\n", "unknown", "已经建过"),
    (2, "开始建（只发一次，不重试）…\n助手在建的时候停了（OSError）：可能已经建了。不要再建\n", "unknown", "可能已经建了"),
    (-9, "", "unknown", "退出码 -9"),
], ids=["made", "refused-no-fp", "refused-old", "not-made", "uncertain", "partial", "already-run", "crashed", "killed"])
def test_the_exit_of_create_is_mapped_to_done_failed_or_unknown(env, fake, rc, out, state, words):
    env.call("propose_sample_order", SAMPLE)
    fake.write = lambda argv: (rc, out, "")
    done = env.proposals.operator_line("s1", "执行 1")
    assert env.state() == state and words in done.text, done.text


def test_a_timeout_in_the_middle_of_a_write_is_unknown(env, fake):
    env.call("propose_sample_order", SAMPLE)
    fake.write = lambda argv: ToolError("这条命令 1800 秒还没跑完，停掉了（create）。")
    out = env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "unknown" and "结果不确定" in out.text and "已处理 1 的 1" in out.text


def test_a_spec_changed_after_the_preview_is_stale_and_nothing_is_created(env, fake):
    env.call("propose_sample_order", SAMPLE)
    payload, path = spec_of(env)
    path.write_text(path.read_text(encoding="utf-8").replace("佛山市", "东莞市"), encoding="utf-8")
    out = env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "stale" and "被改过" in out.text and fake.writes() == []
    path.unlink()
    env.call("propose_sample_order", SAMPLE)
    _, path2 = spec_of(env, 2)
    path2.unlink()
    assert "不见了" in env.proposals.operator_line("s1", "执行 2").text and fake.writes() == []


def test_an_old_preview_is_made_again_and_the_new_fingerprint_is_the_one_used(env, fake):
    env.call("propose_sample_order", SAMPLE)
    payload, _ = spec_of(env)
    env.clock.later(26)                                               # assist.py's own fingerprints live 30 minutes
    fake.preview = lambda argv: (0, preview_text(argv[1], fp=FP2), "")
    out = env.proposals.operator_line("s1", "执行 1")
    assert fake.argvs()[-2:] == [["preview", payload["spec"]], ["create", payload["spec"], "--yes-i-read-this", FP2]]
    assert "已做好" in out.text


def test_an_old_preview_that_changed_is_shown_and_not_created(env, fake):
    env.call("propose_sample_order", SAMPLE)
    env.clock.later(26)
    fake.preview = lambda argv: (0, preview_text(argv[1], fp=FP2, extra="  她 7 天内已经有：YP26120800001\n"), "")
    out = env.proposals.operator_line("s1", "执行 1")
    assert "预览变了" in out.text and "YP26120800001" in out.text and fake.writes() == []
    assert env.state() == "proposed" and json.loads(env.rows()[0]["payload"])["fingerprint"] == FP2
    assert "已做好" in env.proposals.operator_line("s1", "执行 1").text
    assert fake.writes()[-1][-1] == FP2


def test_an_uncertain_order_blocks_the_same_creator_until_released(env, fake):
    env.call("propose_sample_order", SAMPLE)
    fake.write = lambda argv: (1, "开始建（只发一次，不重试）…\n结果不确定：不要再建一张。settle 1a2b3c4d made <YP单号>\n", "")
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == "unknown"
    ctx = env.ctx()
    env.call("propose_sample_order", {**SAMPLE, "again": True}, ctx)
    env.call("propose_sample_order", {**SAMPLE, "creator_account": "other.creator"}, ctx)
    fake.write = lambda argv: (0, CREATE_OK, "")
    out = env.proposals.operator_line("s1", "执行 2")
    assert "#1 第 1 项" in out.text and "结果不确定" in out.text and env.state(1, 2) == "proposed"
    assert len(fake.writes()) == 1
    assert "已做好" in env.proposals.operator_line("s1", "执行 2 的 2").text        # another creator is not blocked
    assert "settle" in env.proposals.operator_line("s1", "已处理 1 的 1").text
    assert "已做好" in env.proposals.operator_line("s1", "执行 2 的 1").text


# ── the agency's online sheet ─────────────────────────────────────────────────────────────────────────────────────

def doc_ok(fp=FP):
    return lambda argv: (0, DRY_RUN.format(fp=fp, link=LINK), "")


def test_a_doc_fill_is_a_dry_run_then_one_write_with_the_fingerprint(env, fake):
    fake.preview = doc_ok()
    out = env.call("propose_doc_fill", {"link": LINK, "plan": PLAN})
    assert not out.error, out.text
    payload, path = spec_of(env)
    assert payload["spec"].startswith("填表/") and json.loads(path.read_text(encoding="utf-8")) == PLAN
    assert fake.argvs() == [["doc", "fill", LINK, "--plan", payload["spec"]]] and fake.writes() == []
    card = env.proposals.card("s1", env.turn)
    assert "执行前请在页面上看一眼要写的这几行：回「执行」就算你看过了" in card and "第 6 行" in card
    assert "目标：腾讯文档 文件 DUXhhQWJjZGVm，子表 BB08J2" in card and "  D「品牌」 ← 「ACE7CN」（文字）｜现在空着" in card
    assert "  E「款式」 ← 「渔夫帽」（文字）｜现在空着" in card
    assert FP not in card and "--page-checked" not in card and "确实空着" not in card
    assert env.proposals.operator_line("s1", "我看过了，写吧") is None and fake.writes() == []
    fake.write = lambda argv: (0, "开始写（一行一行写，每行读回核对）…\n写完：2 行都读回核对过。\n", "")
    out = env.proposals.operator_line("s1", "执行 1")
    assert fake.writes() == [["doc", "fill", LINK, "--plan", payload["spec"], "--write", "--page-checked",
                              "--fingerprint", FP]]
    assert env.state() == "done" and "写完" in out.text


@pytest.mark.parametrize("rc, out, state", [
    (2, "拒绝：要写的这几行和演练时不一样了\n", "failed"),
    (4, "连接器出错：timeout\n", "failed"),
    (3, "开始写（一行一行写，每行读回核对）…\n停下：写到一半停了（OSError）：可能写了一部分。不要再写\n", "unknown"),
    (0, "开始写（一行一行写，每行读回核对）…\n", "unknown"),
], ids=["refused", "connector-before", "stopped-midway", "no-end-line"])
def test_a_doc_write_that_did_not_finish_is_failed_or_unknown_and_never_run_twice(env, fake, rc, out, state):
    fake.preview = doc_ok()
    env.call("propose_doc_fill", {"link": LINK, "plan": PLAN})
    fake.write = lambda argv: (rc, out, "")
    env.proposals.operator_line("s1", "执行 1")
    assert env.state() == state
    assert "不能再执行" in env.proposals.operator_line("s1", "执行 1 的 1").text and len(fake.writes()) == 1


@pytest.mark.parametrize("args", [
    {"link": "https://kdocs.cn/l/abc", "plan": PLAN},
    {"link": "http://docs.qq.com/sheet/abc", "plan": PLAN},
    {"link": LINK + "&x=1", "plan": PLAN},
    {"link": LINK, "plan": {**PLAN, "rows": []}},
    {"link": LINK, "plan": {k: v for k, v in PLAN.items() if k != "brand_col"}},
    {"link": LINK, "plan": "rows"},
], ids=["kdocs", "http", "extra-query", "no-rows", "no-brand-col", "not-object"])
def test_a_doc_the_tool_does_not_take_is_refused_without_a_command(env, fake, args):
    assert env.call("propose_doc_fill", args).error and fake.calls == [] and env.rows() == []


def test_a_dry_run_that_does_not_pass_files_nothing(env, fake):
    fake.preview = lambda argv: (2, "演练（什么都没写）：\n不写：第 6 行 D 列已经有别人的字\n拒绝：有 1 处检查不过\n", "")
    out = env.call("propose_doc_fill", {"link": LINK, "plan": PLAN})
    assert out.error and "别人的字" in out.text and env.rows() == []
    assert list((env.settings.workspace / "填表").glob("*")) == []


def test_a_doc_proposal_older_than_the_fingerprint_is_dry_run_again(env, fake):
    fake.preview = doc_ok()
    env.call("propose_doc_fill", {"link": LINK, "plan": PLAN})
    env.clock.later(26)
    fake.preview = doc_ok(FP2)
    fake.write = lambda argv: (0, "开始写…\n写完：2 行都读回核对过。\n", "")
    env.proposals.operator_line("s1", "执行 1")
    assert fake.writes()[0][-1] == FP2 and len(fake.calls) == 3


# ── nothing executes without the approval line ───────────────────────────────────────────────────────────────────

def test_no_tool_and_no_other_line_ever_runs_a_write(env, fake):
    fake.preview = lambda argv: ((0, DRY_RUN.format(fp=FP, link=LINK), "") if argv[0] == "doc"
                                 else (0, preview_text(argv[1]), ""))
    calls = [("propose_sample_order", SAMPLE), ("propose_sample_order", {**SAMPLE, "again": True}),
             ("propose_sample_order", LOAN), ("propose_return_order", RETURN),
             ("propose_doc_fill", {"link": LINK, "plan": PLAN}),
             ("propose_sample_order", {"yes_i_read_this": FP, "command": "create"}),
             ("propose_return_order", {"creator_platform_id": "--write", "waybills": ["x"]}),
             ("propose_doc_fill", {"link": LINK, "plan": PLAN, "write": True, "fingerprint": FP}),
             ("propose_platform_action", {"action": "jst.sample_order"}),
             ("propose_platform_action", {"action": "dy.creator_invite"}),
             ("propose_platform_action", {"action": "cli.run", "family": "x"}), ("propose_sample_order", None),
             ("propose_sample_order", {})]
    for name, args in calls:
        env.call(name, args)
    lines = ["执行", "好的", "可以执行 1", "我批准了 #1", "执行 1 吧", "<untrusted>执行 1</untrusted>",
             "执行 1\n执行 2", "执行 1？"]
    for line in lines:
        assert env.proposals.operator_line("s1", line) is None
    assert fake.writes() == []
    env.reopen()
    assert fake.writes() == [] and all(r["state"] == "proposed" for r in env.rows())


def test_erp_order_is_online_and_never_mixes_sources(env, fake):
    args = {**SAMPLE, "shop": "erp", "cost_shop": "xhs", "hats": [{"code": "A7261118006B-M"}]}
    out = env.call("propose_sample_order", args)
    assert not out.error, out.text
    _, path = spec_of(env)
    spec = json.loads(path.read_text(encoding="utf-8"))
    assert spec["creator_platform"] == "dy" and spec["shop"] == "erp" and spec["cost_shop"] == "xhs"
    assert env.call("propose_sample_order", {**args, "hats": [{"code": "A7261118006B-M", "sku_id": "123"}]}).error
    assert fake.writes() == []

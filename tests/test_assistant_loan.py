"""The assistant's 借样单 (tools/assistant/assist.py ``preview --loan`` / ``create --loan``, 2026-12-04).

The real case: the boss asked in his private chat for an order for a celebrity's styling studio (hats lent for a TV
production: the receiver, six pictures, 「建个单，顺丰空运」, back by a date).  The window could not make it (``preview``
refuses every order without a platform account), and the order was made by hand with `jst sample-create`
(``daren: {platform: "OFFLINE", name}``, the warehouse's goods by code, the courier given), not audited.  These tests
run against the fakes of tests/test_assistant_tool.py (a fake ``node`` logging every order file it is given and its
mode, a fake hat_match.py, a real PrmStore); every studio, name, phone, address, code and order number is made up.
"""

import json
import os
import re
import tempfile
import time
from pathlib import Path

import pytest

from platform_fakes import JST_UID, jst_sample_row, jst_samples, rule
from test_assistant_tool import (PHONE, RECEIVER, STREET, TOOL_CMD, _decision, _hook, fingerprint,  # noqa: F401
                                 pc, run, tool, write_spec)
from test_prm_draft_context_worker import CODE_A, CODE_B

from portable_fs import FILE_MODE

STUDIO = "测试造型工作室"                     # made up
LOAN_ORDER = "YP2612040000777"               # the order the fake CLI makes
BACK_BY = time.strftime("%Y-%m-%d", time.localtime(time.time() + 20 * 86400))


def loan_spec(**changes) -> dict:
    out = {"loan": {"studio": STUDIO, "asked_by": "老板（私聊 12-04）", "for": "测试剧组拍摄造型", "return_by": BACK_BY},
           "hats": [{"code": CODE_A, "photo": "图片/1.jpg"}, CODE_B], "receiver": dict(RECEIVER), "logistics": "SF"}
    out.update(changes)
    return out


def write_loan(pc, name="借样.json", **changes) -> str:
    (pc.ws / name).write_text(json.dumps(loan_spec(**changes), ensure_ascii=False), encoding="utf-8")
    return name


def loan_view(**extra) -> dict:
    """What `jst sample-create` prints for a 线下 order of warehouse goods (sample-create.mjs ``view``: the receiver
    masked, the warehouse's available stock and its notes in it: never to be shown)."""
    out = {"command": "sample-create", "account": {"uid": JST_UID},
           "daren": {"darenId": None, "platform": "SELF", "subPlatform": "SELF_XX", "platformNo": None,
                     "nickName": STUDIO, "inLibrary": False, "belongs": "none", "followers": []},
           "receiver": {"source": "新增到达人名下", "name": "测*", "phone": "（预览里没有电话，提交时给）",
                        "region": "广东省 佛山市 南海区", "address": "测试大道 8…（16 字）"},
           "logistics": {"code": "SF", "name": "顺丰配送（测试）"},
           "goods": [{"platform": "ERP", "productType": "ERP_SPU", "shopId": None, "shopName": None,
                      "productId": "A72699010", "title": "测试药盒帽",
                      "skus": [{"itemCode": CODE_A, "properties": "驼色;均码", "qty": 1, "availableStock": 0},
                               {"itemCode": CODE_B, "properties": "深棕;均码", "qty": 1, "availableStock": 7}]}],
           "totalCount": 2, "repeat": None, "quota": {"remaining": 3},
           "willDo": [f"新建线下达人「{STUDIO}」（自建达人 · 线下；和页面一样仅导入，没有跟进人）", "新增收货地址", "提交寄样单"],
           "notes": ["商品是仓库的货品（ERP 的款），单子不挂店铺；availableStock 是仓库的可用库存",
                     f"这些商品编码可用库存是 0：{CODE_A}（页面不拦，仓库可能发不出）",
                     "提交后单子在寄样管理里，审核后仓库发货"]}
    out.update(extra)
    return out


def loan_preview_answer(**extra) -> dict:
    return {"outcome": "PREVIEW", **loan_view(**extra), "note": "只是预览，加 --execute 才提交"}


def loan_done(outcome="VERIFIED_SUCCESS", order=LOAN_ORDER) -> dict:
    out = {"outcome": outcome, **loan_view(receiver={**loan_view()["receiver"], "phone": "139****1111"}),
           "done": ["新建线下达人", "新增收货地址", "提交寄样单"],
           "note": f"已建单 {order}，读回核对一致；在寄样管理里审核后仓库发货" if order else "提交没拿到应答"}
    if order:
        out.update(orderNo=order, status="INIT")
    return out


def studio_row(order=LOAN_ORDER, status="INIT", nick=STUDIO) -> dict:
    row = jst_sample_row(order, status)
    row["daren"] = {"darenId": "S1", "platform": "SELF", "platformNo": None, "nickName": nick}
    row["platform"] = "SELF"
    return row


def loan_rules(*, done=None, preview=None) -> list:
    return [rule(["sample-create"], preview or loan_preview_answer(), execute=False),
            rule(["sample-create"], done or loan_done(), execute=True),
            rule(["samples", f"--order-no={LOAN_ORDER}"], jst_samples(studio_row()))]


def creates(pc) -> list:
    return [c for c in pc.node.calls() if "sample-create" in c["argv"]]


def temp_orders() -> set:
    return set(Path(tempfile.gettempdir()).glob("webot-loan-*"))


# ── preview --loan ─────────────────────────────────────────────────────────────────────────────────────────────────

def test_loan_preview_accepts_jst_sf_ecommerce_label_only_for_requested_service(tool, pc, capsys):
    service = {"code": "SF.DIANSHNAG", "name": "顺丰速运_电商"}
    pc.node.rules(loan_rules(preview=loan_preview_answer(logistics=service)))
    code, out = run(tool, capsys, "preview", write_loan(pc, logistics=service["code"]), "--loan")
    assert code == 0 and "指纹：" in out, out
    call, = creates(pc)
    assert call["spec"]["logistics"] == service["code"] and "--execute" not in call["argv"]


def test_a_loan_is_previewed_by_its_own_path(tool, pc, capsys):
    """preview --loan: one `sample-create` without --execute, its order file 0600 and gone afterwards, the 线下 creator
    by the studio's name, the warehouse's goods by code, the courier as written, NO phone in the preview; the sheet of
    the hat with a picture; what is said: lent to whom, who asked, for what, back by when, each hat, the receiver masked,
    no stock at all, not audited; a fingerprint and the create command with --loan."""
    pc.node.rules(loan_rules())
    before = temp_orders()
    code, out = run(tool, capsys, "preview", write_loan(pc), "--loan")
    assert code == 0, out
    (call,) = creates(pc)
    assert "--execute" not in call["argv"] and f"--expect-uid={JST_UID}" in call["argv"]
    assert call["spec_mode"] == oct(FILE_MODE) and temp_orders() == before
    order = call["spec"]
    assert order["daren"] == {"platform": "OFFLINE", "name": STUDIO} and order["logistics"] == "SF"
    assert order["goods"] == [{"platform": "ERP", "sku": CODE_A, "qty": 1}, {"platform": "ERP", "sku": CODE_B, "qty": 1}]
    assert order["receiver"]["phone"] is None and order["receiver"]["state"] == "广东省"
    assert "allowSameName" not in order["daren"] and "allowRepeat" not in order
    for words in (f"借给：「{STUDIO}」", "谁要借的：老板（私聊 12-04）", "借去做什么：测试剧组拍摄造型", f"哪天前寄回：{BACK_BY}",
                  f"1. {CODE_A}", f"2. {CODE_B}", "139****1111", "快递：SF（单子里写的）", "不审核", "待审核",
                  "顺丰配送（测试）", f"还没有「{STUDIO}」：执行时新建", "对图单：", "没有图对过的编码：" + CODE_B):
        assert words in out, words
    assert "库存风险" in out and "availableStock" not in out and PHONE not in out and STREET not in out
    fp = fingerprint(out)
    line = [l for l in out.splitlines() if "--yes-i-read-this" in l][0]
    assert line.strip().startswith("python -X utf8 ") and f"create 借样.json --loan --yes-i-read-this {fp}" in line
    hat = [json.loads(l) for l in (pc.index / "calls.jsonl").read_text(encoding="utf-8").splitlines()]
    assert [c["args"][0] for c in hat] == ["sheet"] and hat[0]["args"][1].endswith(f"1.jpg={CODE_A}")


def test_the_two_halves_go_together_and_a_creator_is_never_offline(tool, pc, capsys):
    """A creator's order without her platform is refused exactly as before (never made 线下); an order file with
    ``loan`` needs --loan and --loan needs ``loan``; a loan has no 「再寄一张」: nothing is run for any of them."""
    pc.node.rules(loan_rules())
    name = write_spec(pc, creator_platform="offline")
    code, out = run(tool, capsys, "preview", name)
    assert code == 1 and out.strip() == ("creator_platform 写她在哪个平台带货：dy（抖音）或 xhs（小红书）。不知道就先看她的资料卡"
                                         "（card <她的名字>），资料卡上也没有再问她，不建线下单")
    assert "不建线下单" in run(tool, capsys, "preview", write_spec(pc, creator_account="", creator_uid=""))[1]
    code, out = run(tool, capsys, "preview", write_spec(pc), "--loan")
    assert code == 1 and "--loan 只给借样单用" in out and "从不建成线下单" in out
    loan = write_loan(pc)
    code, out = run(tool, capsys, "preview", loan)
    assert code == 1 and "这是借样单" in out and "加 --loan" in out
    assert "借样单没有「再寄一张」" in run(tool, capsys, "preview-again", loan)[1]
    assert "这是借样单" in run(tool, capsys, "create", loan, "--yes-i-read-this", "0123456789ab")[1]
    assert "借样单没有「再寄一张」" in run(tool, capsys, "create-again", loan, "--yes-i-read-this", "0123456789ab")[1]
    assert pc.node.calls() == []


@pytest.mark.parametrize("change, said", [
    ({"loan": {"studio": STUDIO, "for": "拍摄", "return_by": BACK_BY}}, "asked_by"),
    ({"loan": {"studio": STUDIO, "asked_by": "老板", "for": "拍摄", "return_by": "2020-01-01"}}, "已经过了"),
    ({"loan": {"studio": STUDIO, "asked_by": "老板", "for": "拍摄", "return_by": "12月20日"}}, "YYYY-MM-DD"),
    ({"loan": {"studio": STUDIO, "asked_by": "老板", "for": "拍摄", "return_by": BACK_BY, "audit": True}}, "不认识"),
    ({"loan": {"studio": "测", "asked_by": "老板", "for": "拍摄", "return_by": BACK_BY}}, "至少两个字"),
    ({"loan": {"studio": STUDIO, "asked_by": "老板", "for": "拍摄", "return_by": BACK_BY, "same_name_ok": "yes"}},
     "true 或 false"),
    ({"hats": ["贝雷帽"]}, "不像聚水潭的编码"),
    ({"hats": [CODE_A, CODE_A.lower()]}, "写了两次"),
    ({"hats": [{"code": CODE_A, "qty": 3}]}, "件数"),
    ({"logistics": "顺丰空运"}, "快递代码"),
    ({"receiver": {**RECEIVER, "address": ""}}, "receiver 缺"),
    ({"receiver": {**RECEIVER, "phone": "12345"}}, "11 位手机号"),
    ({"creator_platform": "dy"}, "不认识这些项"),
])
def test_a_loan_names_who_asked_for_what_and_when_it_comes_back(tool, pc, capsys, change, said):
    """Every part of the loan is written, never guessed: who asked, for what, a day to come back by (not past), the
    hats by their codes (never a name), the courier's code, the whole receiver; nothing is run otherwise."""
    pc.node.rules(loan_rules())
    code, out = run(tool, capsys, "preview", write_loan(pc, **change), "--loan")
    assert code == 1 and said in out, out
    assert pc.node.calls() == []


def test_the_courier_is_zto_unless_written_and_the_confirmations_go_to_the_cli(tool, pc, capsys):
    """No courier written: ZTO (the shop's rule); same_name_ok / repeat_ok go to the CLI as allowSameName /
    allowRepeat; a blocked preview (the CLI's reasons) gives no fingerprint."""
    pc.node.rules(loan_rules(preview={"outcome": "FAILED", **loan_view(),
                                      "blocked": [f"平台上已有 2 位叫「{STUDIO}」的达人（页面会问是否继续新增）"],
                                      "note": "有问题，什么都没发"}))
    spec = loan_spec()
    spec.pop("logistics")
    (pc.ws / "借样.json").write_text(json.dumps(spec, ensure_ascii=False), encoding="utf-8")
    code, out = run(tool, capsys, "preview", "借样.json", "--loan")
    assert code == 1 and "平台上已有 2 位" in out and "指纹" not in out and "快递：ZTO（没写就是中通）" in out
    assert creates(pc)[-1]["spec"]["logistics"] == "ZTO"
    pc.node.rules(loan_rules())
    name = write_loan(pc, loan={**loan_spec()["loan"], "same_name_ok": True, "repeat_ok": True})
    assert run(tool, capsys, "preview", name, "--loan")[0] == 0
    order = creates(pc)[-1]["spec"]
    assert order["daren"]["allowSameName"] is True and order["allowRepeat"] is True


def test_a_loan_hat_with_a_picture_needs_its_sheet(tool, pc, capsys):
    """The same gate as a creator's order: a hat with a picture whose sheet cannot be made gives no fingerprint."""
    pc.node.rules(loan_rules())
    (pc.index / "hat_match.py").unlink()
    code, out = run(tool, capsys, "preview", write_loan(pc), "--loan")
    assert code == 1 and "对图单没做成" in out and "不能建" in out and "指纹" not in out


# ── create --loan ──────────────────────────────────────────────────────────────────────────────────────────────────

def test_create_makes_the_loan_once_and_never_audits_it(tool, pc, capsys):
    """create --loan with the preview's fingerprint: one `sample-create --execute` (the real phone in its 0600 file,
    gone afterwards), NO sample-audit, the read-back says 待审核; how to audit and change the courier, the line to copy
    (order, lent to, pieces, back by), that its 退样单 is made by hand; the ledger and the tool's record (no name in
    it); the same order again: never a second write."""
    pc.node.rules(loan_rules())
    name = write_loan(pc)
    fp = fingerprint(run(tool, capsys, "preview", name, "--loan")[1])
    before = temp_orders()
    code, out = run(tool, capsys, "create", name, "--loan", "--yes-i-read-this", fp)
    assert code == 0, out
    (write,) = [c for c in creates(pc) if "--execute" in c["argv"]]
    assert write["spec"]["receiver"]["phone"] == PHONE and write["spec_mode"] == oct(FILE_MODE) and temp_orders() == before
    assert not [c for c in pc.node.calls() if "sample-audit" in c["argv"]]
    for words in (f"借样单号：{LOAN_ORDER}", "读回：聚水潭现在写着「待审核", "没有审核", "审核通过", "编辑", "转为待审核",
                  "借样登记", f"借样 {LOAN_ORDER} · 借给「{STUDIO}」 · 2 件（{CODE_A}×1、{CODE_B}×1）",
                  "快递 顺丰配送（测试）（SF）", f"{BACK_BY} 前寄回", "退样管理」页面手建", "--still-out"):
        assert words in out, words
    assert PHONE not in out and STREET not in out
    ledger = pc.home / "platform" / "ledger"
    (entry,) = [json.loads(p.read_text(encoding="utf-8")) for p in ledger.glob("*.json")]
    assert entry["status"] == "done" and entry["record"]["outcome"] == "VERIFIED_SUCCESS"
    assert PHONE not in json.dumps(entry, ensure_ascii=False) and STREET not in json.dumps(entry, ensure_ascii=False)
    # (review 2026-12-04 L-j: the studio's receiver kept for good as a sample order's: province and city only, the start
    # of its street and its district never)
    logs = [p.read_text(encoding="utf-8") for p in (pc.home / "logs" / "platform").glob("*.json")]
    assert logs
    for kept in [json.dumps(entry, ensure_ascii=False), *logs]:
        assert "测试大道" not in kept and "南海区" not in kept and "广东省 佛山市" in kept
    made = (pc.home / "assistant" / "made.jsonl").read_text(encoding="utf-8")
    assert STUDIO not in made and '"kind": "jst.loan_order"' in made and LOAN_ORDER in made and BACK_BY in made
    code, out = run(tool, capsys, "create", name, "--loan", "--yes-i-read-this", fp)
    assert code == 1 and "已经建过了" in out
    assert len([c for c in creates(pc) if "--execute" in c["argv"]]) == 1
    code, out = run(tool, capsys, "preview", name, "--loan")
    assert code == 1 and "已经建过了" in out and "以前借给这一位的" in out


def test_create_loan_takes_only_a_loan_fingerprint_of_this_order(tool, pc, capsys):
    """A creator's preview's fingerprint, a changed loan, none: nothing is made."""
    from test_assistant_tool import base_rules
    pc.node.rules(base_rules() + loan_rules())
    other = fingerprint(run(tool, capsys, "preview", write_spec(pc))[1])
    name = write_loan(pc)
    code, out = run(tool, capsys, "create", name, "--loan", "--yes-i-read-this", other)
    assert code == 1 and "不是借样单的预览" in out
    pc.node.rules(loan_rules())
    fp = fingerprint(run(tool, capsys, "preview", name, "--loan")[1])
    write_loan(pc, logistics="ZTO")
    code, out = run(tool, capsys, "create", name, "--loan", "--yes-i-read-this", fp)
    assert code == 1 and "改过了" in out
    code, out = run(tool, capsys, "create", name, "--loan")
    assert code == 1 and "没有 --yes-i-read-this" in out
    assert not [c for c in pc.node.calls() if "--execute" in c["argv"]]


def test_a_loan_whose_result_is_not_known_blocks_until_settled_by_its_name(tool, pc, capsys):
    """No answer to the write (INDETERMINATE, no order number): never 「made」, the settle words; the next preview of a
    loan to the same studio is blocked; settle made YP… checks the order is this 线下 creator's (by its name)."""
    pc.node.rules(loan_rules(done=loan_done("INDETERMINATE", order=None)))
    name = write_loan(pc)
    fp = fingerprint(run(tool, capsys, "preview", name, "--loan")[1])
    code, out = run(tool, capsys, "create", name, "--loan", "--yes-i-read-this", fp)
    assert code == 1 and "结果不确定" in out and "不要再建一张" in out
    ref = re.search(r"settle ([0-9a-f]{8}) made", out).group(1)
    out = run(tool, capsys, "preview", write_loan(pc, "借样2.json", hats=[CODE_B]), "--loan")[1]
    assert f"编号 {ref}" in out and "指纹" not in out
    pc.node.rules([rule(["samples", "--order-no=YP2612040000778"], jst_samples(studio_row("YP2612040000778",
                                                                                           nick="别的工作室"))),
                   rule(["samples", f"--order-no={LOAN_ORDER}"], jst_samples(studio_row()))])
    code, out = run(tool, capsys, "settle", ref, "made", "YP2612040000778")
    assert code == 1 and "不是借给这一位的单" in out
    code, out = run(tool, capsys, "settle", ref, "made", LOAN_ORDER)
    assert code == 0 and f"单号 {LOAN_ORDER}" in out


def test_a_platform_refusal_writes_nothing_and_says_so(tool, pc, capsys):
    """The CLI refusing the write (FAILED, nothing sent): 「没有建」, the ledger key free for a fixed order."""
    pc.node.rules(loan_rules(done={"outcome": "FAILED", **loan_view(), "blocked": ["仓库里没有这些商品编码"],
                                   "note": "有问题，什么都没发"}))
    name = write_loan(pc)
    fp = fingerprint(run(tool, capsys, "preview", name, "--loan")[1])
    code, out = run(tool, capsys, "create", name, "--loan", "--yes-i-read-this", fp)
    assert code == 1 and "聚水潭没有建" in out and "仓库里没有这些商品编码" in out
    pc.node.rules(loan_rules())
    assert "指纹" in run(tool, capsys, "preview", name, "--loan")[1]


# ── the kit ────────────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_loan_commands_are_the_preview_and_create_the_settings_know(monkeypatch):
    """preview --loan runs without a prompt (the preview allow line); create --loan always asks (the create ask
    line, and the hook); no new allow line is needed on the PC."""
    hook = _hook()
    monkeypatch.setattr(hook, "TOOL", Path("C:/webot-win-worker/tools/assistant/assist.py"))
    for shell in ("Bash", "PowerShell"):
        assert _decision(f"{TOOL_CMD} preview 寄样单/借样.json --loan", shell) == "allow"
        assert _decision(f"{TOOL_CMD} create 寄样单/借样.json --loan --yes-i-read-this 0123456789ab", shell) == "ask"
        assert hook.decide(shell, f"{TOOL_CMD} preview 寄样单/借样.json --loan") == (None, "")
        assert hook.decide(shell, f"{TOOL_CMD} create 寄样单/借样.json --loan --yes-i-read-this 0123456789ab")[0] == "ask"


def test_the_template_and_the_rules_say_the_loan(tool, capsys):
    """template loan is the order file's shape; rules/寄样.md says when a loan is allowed, what to ask, that it is not
    audited and that its line goes into the record; CLAUDE.md lists the two commands."""
    data = json.loads(run(tool, capsys, "template", "loan")[1])
    assert set(data) == {"loan", "hats", "receiver", "logistics"} and set(data["loan"]) == {"studio", "asked_by", "for",
                                                                                          "return_by"}
    kit = Path(__file__).resolve().parents[1] / "tools" / "assistant" / "workfolder"
    rules = (kit / "rules" / "寄样.md").read_text(encoding="utf-8")
    for words in ("## 借样", "老板亲口", "造型工作室", "--loan", "哪天前寄回", "不审核", "借样登记", "退样管理", "中通"):
        assert words in rules, words
    text = (kit / "CLAUDE.md").read_text(encoding="utf-8")
    assert "assist.py preview 寄样单/<文件名>.json --loan" in text
    assert "assist.py create 寄样单/<文件名>.json --loan --yes-i-read-this <指纹>" in text


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python here")
def test_a_loan_preview_runs_on_the_system_python_39(pc):
    """macOS's /usr/bin/python3 (3.9), isolated: preview --loan over the fake CLI and the fake index."""
    import subprocess
    from test_assistant_tool import TOOL
    pc.node.rules(loan_rules())
    name = write_loan(pc)
    env = {**os.environ, "CLAUDE_RELAY_HOME": str(pc.home)}
    done = subprocess.run(["/usr/bin/python3", "-I", "-X", "utf8", str(TOOL), "preview", name, "--loan"],
                          capture_output=True, timeout=120, env=env, cwd=str(pc.ws))
    out = done.stdout.decode("utf-8")
    assert done.returncode == 0 and "指纹：" in out and f"借给：「{STUDIO}」" in out, (out, done.stderr.decode("utf-8"))

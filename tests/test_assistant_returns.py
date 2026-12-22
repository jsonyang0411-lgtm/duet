"""The assistant's two look-ups for a returned parcel (tools/assistant/assist.py ``her-orders`` / ``return-match``,
2026-12-04).

The real case: asked to register a 退样单, the window looked only at the creator's NEWEST sample order (6 hats, 11-17)
and said the 5 hats in her photo "do not match"; all five were in her OLDER order (10-22, 10 hats).  ``her-orders``
reads the company's sample orders page after page (`jst samples` cannot ask by creator) and lists every one of hers,
item by item; ``return-match`` puts her returned hats' pictures through the hat index with a wider ranking, says which
hats of HER orders each one may be (only candidates) and makes a comparison sheet for the operator.  Everything runs
against the fakes of tests/test_assistant_tool.py (a fake ``node``, a real PrmStore) and a fake hat_match.py that
answers both ``match`` and ``sheet``; every creator, account, order number, code and name here is made up.
"""

import json
import os
import re
import subprocess
import textwrap
import time
from pathlib import Path

import pytest

from platform_fakes import JST_UID, jst_sample_row, jst_samples, rule
from test_assistant_tool import (ACCOUNT, KIT, SETTINGS, TOOL, TOOL_CMD, _decision, _hook, pc, run,  # noqa: F401
                                 tool)
from test_prm_draft_context_worker import CODE_A, CODE_B, CODE_C, STYLE_1, hat

DAY = 86400
OLD_ORDER, NEW_ORDER, OTHER_ORDER = "YP2610220000101", "YP2611170000102", "YP2611200000103"
OTHER = "someone_else_7"                     # another creator's 抖音号
NICK = "测试退样达人"
# her older order's ten hats: CODE_A, CODE_B (测试贝雷帽 in the catalogue), CODE_C (测试药盒帽), seven not in it
OLD_CODES = [CODE_A, CODE_B, CODE_C] + [f"A72699010{n:02d}A-F" for n in range(5, 12)]
NEW_CODES = [f"A72699010{n:02d}B-M" for n in range(20, 26)]
STYLE_X = "ACE7CN202699010099"               # a style in none of her orders
CODE_X = "A7269901099A-F"

# hat_match.py: `match` as the real one answers --json (the ranking cut at --top; a sheet in --out), `sheet` as the
# sheet tests' fake (a row per pair, the sheet file in --out); every call logged
FAKE_HAT = textwrap.dedent("""\
    import json, os, sys
    args = sys.argv[1:]
    root = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(root, "calls.jsonl"), "a", encoding="utf-8") as f:
        f.write(json.dumps({"args": args, "offline": os.environ.get("HF_HUB_OFFLINE")}, ensure_ascii=False) + "\\n")
    answers = json.load(open(os.path.join(root, "answers.json"), encoding="utf-8"))
    if answers.get("exit"):
        sys.exit(answers["exit"])
    out = args[args.index("--out") + 1]
    os.makedirs(out, exist_ok=True)
    if args[0] == "match":
        top = int(args[args.index("--top") + 1])
        items = []
        for k, photo in enumerate(args[1:args.index("--top")]):
            given = answers["match"].get(os.path.basename(photo))
            if given is None:
                items.append({"photo": photo, "hats": [], "sheet": None, "error": "OSError: cannot identify image"})
                continue
            sheet = os.path.join(out, "match-%d.jpg" % k)
            open(sheet, "wb").write(b"\\xff\\xd8\\xff fake match sheet")
            items.append({"photo": photo, "hats": given[:top], "sheet": sheet, "error": None})
        print(json.dumps({"version": 1, "stock": False, "top": top, "photos": items}, ensure_ascii=False))
    else:
        pairs = [a.rpartition("=") for a in args[1:args.index("--json")]]
        path = os.path.join(out, "sheet-%d.jpg" % len(os.listdir(out)))
        open(path, "wb").write(b"\\xff\\xd8\\xff fake sheet")
        rows = [dict({"n": n, "photo": photo, "code": code, "ok": True, "note": "√ 图对得上（款第 1，颜色第 1）"},
                     **answers.get("sheet", {}).get(code, {})) for n, (photo, _, code) in enumerate(pairs, 1)]
        print(json.dumps({"version": 1, "rows": rows, "sheet": path}, ensure_ascii=False))
""")


def order_row(order, codes, *, status="SIGNED", applied, account=ACCOUNT, nick=NICK, platform="DY"):
    """One row of `jst samples` (projectSample: no receiver) with these items, applied ``applied`` (epoch)."""
    row = jst_sample_row(order, status, waybills=[("中通", "ZT" + order[-10:], "2026-10-23 18:00:00")],
                         sign_time="2026-10-26 12:00:00" if status == "SIGNED" else None)
    row["applyTime"] = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(applied))
    row["daren"] = {"darenId": "D7", "platform": platform, "platformNo": account, "nickName": nick}
    row["platform"] = platform
    row["items"] = [{"itemCode": code, "styleCode": code.split("-")[0], "name": "聚水潭里的名字", "sku": f"颜色{n} 均码",
                     "count": 1, "sent": 1, "signed": 1 if status == "SIGNED" else 0, "price": 1, "status": status}
                    for n, code in enumerate(codes, 1)]
    row["totalCount"] = len(codes)
    return row


def others(n, applied, start=0):
    return [order_row(f"YP26110{start + k:08d}", [CODE_X], applied=applied, account=f"{OTHER}{k}", nick=f"别人{k}")
            for k in range(n)]


def pages(*pages_rows):
    """The fake CLI's answers for `samples --page=N` (no --mine): page N is ``pages_rows[N-1]``, hasNext but the last."""
    return [rule(["samples", f"--page={n}"], jst_samples(*rows, total=sum(map(len, pages_rows)), has_next=n < len(pages_rows)))
            for n, rows in enumerate(pages_rows, 1)]


def her_pages(now=None):
    """Three pages: her NEWEST order among others' on page 1, her OLDER one on page 2, page 3 older than 120 days."""
    now = time.time() if now is None else now
    return pages(others(3, now - 2 * DAY) + [order_row(NEW_ORDER, NEW_CODES, applied=now - 17 * DAY)],
                 others(2, now - 30 * DAY, 10) + [order_row(OLD_ORDER, OLD_CODES, applied=now - 43 * DAY)]
                 + others(1, now - 50 * DAY, 20),
                 others(2, now - 200 * DAY, 30))


def page_calls(pc) -> list:
    return [c["argv"] for c in pc.node.calls() if "samples" in c["argv"]]


@pytest.fixture
def index(pc):
    (pc.index / "hat_match.py").write_text(FAKE_HAT, encoding="utf-8")

    def answers(**values):
        (pc.index / "answers.json").write_text(json.dumps({"match": {}, **values}, ensure_ascii=False),
                                               encoding="utf-8")

    def calls():
        log = pc.index / "calls.jsonl"
        return [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []

    answers()
    return type("Index", (), {"answers": staticmethod(answers), "calls": staticmethod(calls)})


def picture(pc, rel: str) -> str:
    path = pc.ws / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(b"\xff\xd8\xff a returned hat")
    return rel


# ── her-orders ─────────────────────────────────────────────────────────────────────────────────────────────────────

def test_her_orders_reads_page_after_page_and_lists_every_order_item_by_item(tool, pc, capsys):
    """her-orders: the company's list (no --mine, no --raw, the sub-account checked) page after page until a page
    reaches back 120 days; her NEWEST and her OLDER order both, newest first, every item numbered with the shop's title
    of its code (the catalogue; 「商品目录里没有这个编码」 else), colour, count, sent / signed; her account by its last 4;
    other creators' orders never; each page a platform read (counted)."""
    pc.node.rules(her_pages())
    code, out = run(tool, capsys, "her-orders", "--creator", ACCOUNT)
    assert code == 0, out
    assert [next(a for a in argv if a.startswith("--page=")) for argv in page_calls(pc)] == \
        ["--page=1", "--page=2", "--page=3"]
    for argv in page_calls(pc):
        assert "--mine" not in argv and "--raw" not in argv and f"--expect-uid={JST_UID}" in argv
        assert "--page-size=100" in argv and not any(a.startswith("--execute") for a in argv)
    assert "读了 3 页（全公司最新的 10 张，到" in out and "120 天里的都看了" in out
    assert "的寄样单一共 2 张，新的在前" in out
    assert out.index(NEW_ORDER) < out.index(OLD_ORDER)
    lines = out.splitlines()
    head = next(line for line in lines if line.startswith(OLD_ORDER))
    assert "已签收" in head and f"抖音 …{ACCOUNT[-4:]} {NICK}" in head and "10 顶" in head and "申请 " in head
    assert f"  第 1 顶 {CODE_A}「测试贝雷帽 秋冬羊毛款」 颜色1 均码 × 1（发出 1，签收 1）" in lines
    assert f"  第 3 顶 {CODE_C}「测试药盒帽」 颜色3 均码 × 1（发出 1，签收 1）" in lines
    assert f"  第 10 顶 {OLD_CODES[9]}（聚水潭名「聚水潭里的名字」，商品目录里没有这个编码） 颜色10 均码 × 1（发出 1，签收 1）" in lines
    assert sum(1 for line in lines if line.startswith("  第 ")) == 16
    assert ACCOUNT not in out and OTHER not in out and "YP2611000" not in out
    assert "我们寄给她的运单号：中通 ZT" in out and "return-match" in out
    assert len(tool._reads(time.time())) == 3


def test_her_orders_by_her_whole_nickname_and_a_part_of_one_asks(tool, pc, capsys):
    """--creator her whole nickname (any case) finds the same orders; a part of a nickname lists the nicknames that
    have it and asks (exit 1), never shows their orders as hers; two --creator (account and nickname) are one."""
    pc.node.rules(her_pages())
    code, out = run(tool, capsys, "her-orders", "--creator", NICK)
    assert code == 0 and OLD_ORDER in out and NEW_ORDER in out
    code, out = run(tool, capsys, "her-orders", "--creator", ACCOUNT, "--creator", NICK)
    assert code == 0 and out.count(OLD_ORDER) == 1
    code, out = run(tool, capsys, "her-orders", "--creator", "退样")
    assert code == 1 and "没有号码或昵称正好是「退样」的寄样单" in out and f"名字里有这几个字的有：{NICK}" in out
    assert "YP26" not in out


def test_her_orders_stops_at_the_page_cap_and_says_how_far_it_saw(tool, pc, capsys):
    """--pages: read at most so many, and then say how far back it saw and how to look further; her order beyond them
    is not claimed to be missing."""
    pc.node.rules(her_pages())
    code, out = run(tool, capsys, "her-orders", "--creator", ACCOUNT, "--pages", "1")
    assert code == 0 and NEW_ORDER in out and OLD_ORDER not in out
    assert "只看到" in out and "读了 1 页（4 张）还没读到 120 天以前：更早的单这次没看" in out
    assert "加 --pages 2" in out and len(page_calls(pc)) == 1
    pc.node.rules(her_pages())
    code, out = run(tool, capsys, "her-orders", "--creator", ACCOUNT, "--days", "20")
    assert code == 0 and len(page_calls(pc)) == 1 + 2      # (page 2 reaches past 20 days: no page 3)
    assert OLD_ORDER in out and "20 天里的都看了" in out   # (an order read on the last page is still listed)


def test_her_orders_none_found_is_never_she_has_none(tool, pc, capsys):
    """Nothing of hers: said not to mean 「没寄」; a number that may be a UID is pointed at card / find-creator (the
    sample orders carry no UID); an empty first page is asked once more and then refused; a later page that cannot be
    read ends the reading there and says why."""
    pc.node.rules(her_pages())
    code, out = run(tool, capsys, "her-orders", "--creator", "51000000000077")
    assert code == 1 and "没找到不等于没寄" in out and "没有 UID" in out and "find-creator <UID> --by uid" in out
    pc.node.rules([rule(["samples", "--page=1"], jst_samples())])
    code, out = run(tool, capsys, "her-orders", "--creator", ACCOUNT)
    assert code == 1 and "列表是空的" in out and "她一张都没有" in out and len(page_calls(pc)) == 2 + 3
    now = time.time()
    pc.node.rules([rule(["samples", "--page=1"], jst_samples(order_row(NEW_ORDER, NEW_CODES, applied=now - DAY),
                                                              total=2, has_next=True)),
                   rule(["samples", "--page=2"], {}, exit=77, stderr="[NOT_LOGGED_IN]\n")])
    code, out = run(tool, capsys, "her-orders", "--creator", ACCOUNT)
    assert code == 0 and NEW_ORDER in out and "只看到" in out and "聚水潭登录失效了" in out


def test_her_orders_json(tool, pc, capsys):
    pc.node.rules(her_pages())
    code, out = run(tool, capsys, "her-orders", "--creator", ACCOUNT, "--json")
    data = json.loads(out)
    assert code == 0 and data["count"] == 2 and data["complete"] and data["pages"] == 3
    assert [o["order_no"] for o in data["orders"]] == [NEW_ORDER, OLD_ORDER]
    assert [i["code"] for i in data["orders"][1]["items"]] == OLD_CODES and ACCOUNT not in out


# ── return-match ───────────────────────────────────────────────────────────────────────────────────────────────────

def test_return_match_finds_her_older_order_and_makes_the_sheet(tool, pc, index, capsys):
    """The real case: her returned hats are in her OLDER order.  return-match reads ALL her orders, runs the index's
    match with --top 20 (models offline, --no-stock), and for each picture says which hats of HER orders rank in it:
    by code (where that colour ranks, its ΔE) or by style (the colour not ranked); the words never claim more than the
    ranking: first and sure, first but not sure, or 「排第 N」; a comparison sheet pairs each picture with its best
    candidates (hat_match.py sheet), and every order's items carry the pictures that look like them."""
    pc.node.rules(her_pages())
    for name in ("1.jpg", "2.jpg", "3.jpg"):
        picture(pc, f"图片/退回/{name}")
    other = hat(STYLE_X, "测试渔夫帽", 1.30, ("白色", CODE_X, 3.0))
    beret = hat(STYLE_1, "测试贝雷帽", 1.10, ("驼色", "A7269901001Z-F", 4.0), ("黑色", CODE_A, 6.0))
    sure = hat(STYLE_1, "测试贝雷帽", 1.40, ("咖啡", CODE_B, 2.0))
    beret_no_colour = dict(hat(STYLE_1, "测试贝雷帽", 1.2, ("米白", "A7269901001Y-F", 3.0)))
    index.answers(match={"1.jpg": [other, beret], "2.jpg": [sure, other], "3.jpg": [other, beret_no_colour]})
    code, out = run(tool, capsys, "return-match", "图片/退回/1.jpg", "图片/退回/2.jpg", "图片/退回/3.jpg",
                    "--creator", ACCOUNT)
    assert code == 0, out
    match_call, sheet_call = index.calls()
    args = match_call["args"]
    assert args[0] == "match" and args[args.index("--top") + 1] == "20" and "--no-stock" in args
    assert match_call["offline"] == "1"
    lines = out.splitlines()
    first = next(line for line in lines if line.startswith("第 1 张 图片/退回/1.jpg："))
    assert "她单里的款在图库的排名里排第 2（前面 1 款都不在她的单里）：只是候选" in first
    assert f"    {OLD_ORDER} 第 1 顶 {CODE_A} 颜色1 均码：这个颜色在这一款里排第 2（色差 6）" in lines
    assert f"    {OLD_ORDER} 第 2 顶 {CODE_B} 颜色2 均码：同一款，这个颜色图库没排（颜色要看图）" in lines
    second = next(line for line in lines if line.startswith("第 2 张 图片/退回/2.jpg："))
    assert "图库最像的就是她单里的这一款（图库有把握）：还要看对图单、店主说「对」才算" in second
    assert "  图库第 1 名 款 " + STYLE_1 + "「测试贝雷帽」 分数 1.400，在她的单里：" in lines
    third = next(line for line in lines if line.startswith("第 3 张 图片/退回/3.jpg："))
    assert "排第 2" in third and "比第 1 名低 0.100" in out
    assert NEW_ORDER in out and out.index("她的每一张单") < out.index(NEW_ORDER) < out.index(OLD_ORDER, out.index("她的每一张单"))
    assert any(line.startswith(f"  第 1 顶 {CODE_A}") and "← 像第 1 张图（图库第 2 名）" in line for line in lines)
    assert any(line.startswith(f"  第 2 顶 {CODE_B}") and "第 2 张图（图库第 1 名）" in line for line in lines)
    assert not any(line.startswith(f"  第 3 顶 {CODE_C}") and "←" in line for line in lines)
    # the sheet: each picture with its two best candidates of her orders, in their order
    assert sheet_call["args"][0] == "sheet"
    pairs = [a.rpartition("=") for a in sheet_call["args"][1:sheet_call["args"].index("--json")]]
    assert [(Path(p).name, c) for p, _, c in pairs] == [("1.jpg", CODE_A), ("1.jpg", CODE_B), ("2.jpg", CODE_B),
                                                         ("2.jpg", CODE_A), ("3.jpg", CODE_A), ("3.jpg", CODE_B)]
    assert "对图单：" in out and "第 1 行 " + CODE_A in out
    assert "只是按图找的候选" in out and "用 cut 把每一顶切成一张" in out
    assert ACCOUNT not in out and "这一顶就是" not in out
    assert not any(a.startswith("--execute") for c in pc.node.calls() for a in c["argv"])


def test_return_match_without_her_style_says_so_and_never_guesses(tool, pc, index, capsys):
    """A picture whose ranking has none of her orders' hats: said (look, ask the owner), no sheet row for it; a
    picture the index cannot read: one line; with no sheet row at all, no sheet is made."""
    pc.node.rules(her_pages())
    picture(pc, "图片/a.jpg")
    picture(pc, "图片/b.jpg")
    index.answers(match={"a.jpg": [hat(STYLE_X, "测试渔夫帽", 1.30, ("白色", CODE_X, 3.0))]})
    code, out = run(tool, capsys, "return-match", "图片/a.jpg", "图片/b.jpg", "--creator", ACCOUNT)
    assert code == 0, out
    assert "第 1 张 图片/a.jpg：图库最像的前 20 款里没有一款在她的单里：认不出是她哪一顶" in out and "不要猜" in out
    assert "第 2 张 图片/b.jpg：图库读不出这张图" in out
    assert "对图单：没做" in out and [c["args"][0] for c in index.calls()] == ["match"]


def test_return_match_refuses_before_reading_anything(tool, pc, index, capsys, monkeypatch):
    """A picture not in the work folder, or no hat index: nothing read from 聚水潭, nothing matched; no order of hers:
    nothing matched either (said why)."""
    code, out = run(tool, capsys, "return-match", "../x.jpg", "--creator", ACCOUNT)
    assert code == 1 and "不认" in out and pc.node.calls() == [] and index.calls() == []
    picture(pc, "图片/a.jpg")
    config = json.loads((pc.home / "config.json").read_text(encoding="utf-8"))
    config["draft_context"]["hat_index"] = str(pc.tmp / "no-index")
    (pc.home / "config.json").write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
    code, out = run(tool, capsys, "return-match", "图片/a.jpg", "--creator", ACCOUNT)
    assert code == 1 and "对退回的帽子没做成" in out and pc.node.calls() == []
    config["draft_context"]["hat_index"] = str(pc.index)
    (pc.home / "config.json").write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
    pc.node.rules(her_pages())
    code, out = run(tool, capsys, "return-match", "图片/a.jpg", "--creator", "nobody_here_1")
    assert code == 1 and "没有她的单，就没法对" in out and index.calls() == []


def test_return_match_json(tool, pc, index, capsys):
    pc.node.rules(her_pages())
    picture(pc, "图片/a.jpg")
    index.answers(match={"a.jpg": [hat(STYLE_1, "测试贝雷帽", 1.40, ("黑色", CODE_A, 2.0))]})
    code, out = run(tool, capsys, "return-match", "图片/a.jpg", "--creator", ACCOUNT, "--json")
    data = json.loads(out)
    assert code == 0 and data["sheet"] and data["pictures"][0]["candidates"][0]["items"][0]["order"] == OLD_ORDER
    assert "path" not in data["pictures"][0] and ACCOUNT not in out


# ── the work folder: settings, hook, rules ─────────────────────────────────────────────────────────────────────────

def test_both_are_lookups_for_the_settings_and_the_hook(monkeypatch):
    """her-orders and return-match run without a prompt in both shells (an allow line each) and the hook lets them
    through; joined to another command or with --yes: as every other command."""
    perms = json.loads(SETTINGS.read_text(encoding="utf-8"))["permissions"]
    hook = _hook()
    monkeypatch.setattr(hook, "TOOL", Path("C:/webot-win-worker/tools/assistant/assist.py"))
    for name, command in (("her-orders", "her-orders --creator test_x_1"),
                          ("return-match", "return-match 图片/退回/1.jpg 图片/1-切-2.jpg --creator test_x_1")):
        assert name in hook.READS and name not in hook.WRITES
        for shell in ("Bash", "PowerShell"):
            assert f"{shell}({TOOL_CMD} {name} *)" in perms["allow"]
            assert _decision(f"{TOOL_CMD} {command}", shell) == "allow", (shell, command)
            assert hook.decide(shell, f"{TOOL_CMD} {command}") == (None, ""), (shell, command)
        assert hook.decide("Bash", f"{TOOL_CMD} {command} && dir")[0] == "deny"
        assert hook.decide("Bash", f"{TOOL_CMD} {command} --yes")[0] == "ask"
    assert not [r for r in perms["ask"] + perms["deny"] if "her-orders" in r or "return-match" in r]


def test_the_kit_says_the_return_recipe():
    """rules/退样.md: every order of hers first, each returned hat against every order, per hat which order and which
    line, what is still out per order; the face sheet's two barcodes are one waybill (main part and stub), SF's 12
    digits and the city code are normal, never asked; the preview's comment names the order and the hats; never a
    create without 「建」.  CLAUDE.md points at it and lists both commands; 安装.md has the allow lines as settings.json."""
    rules = (KIT / "rules" / "退样.md").read_text(encoding="utf-8")
    for words in ("her-orders --creator", "return-match", "不只看最新那张", "来自哪张单、哪一顶", "还没退回",
                  "主联和存根", "769", "12 位", "不问店主", "comments", "「建」", "cut"):
        assert words in rules, words
    text = (KIT / "CLAUDE.md").read_text(encoding="utf-8")
    assert "assist.py her-orders --creator" in text and "assist.py return-match" in text and "rules\\退样.md" in text
    assert "`her-orders`" in text and "`return-match`" in text
    setup = (KIT / "安装.md").read_text(encoding="utf-8")
    part = setup[setup.index("### 已经装过的电脑：加上对退样（2026-12-04）"):]
    allow = [r for r in json.loads(SETTINGS.read_text(encoding="utf-8"))["permissions"]["allow"]
             if " her-orders " in r or " return-match " in r]
    assert len(allow) == 4 and all(f'"{r}",' in part for r in allow)
    readme = (TOOL.parent / "README.md").read_text(encoding="utf-8")
    assert "| `her-orders" in readme and "| `return-match" in readme


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python here")
def test_her_orders_runs_on_the_system_python_39(pc):
    """macOS's /usr/bin/python3 (3.9), isolated: her-orders over the fake pages."""
    pc.node.rules(her_pages())
    env = {**os.environ, "CLAUDE_RELAY_HOME": str(pc.home)}
    done = subprocess.run(["/usr/bin/python3", "-I", "-X", "utf8", str(TOOL), "her-orders", "--creator", ACCOUNT],
                          capture_output=True, timeout=120, env=env, cwd=str(pc.ws))
    out = done.stdout.decode("utf-8")
    assert done.returncode == 0 and OLD_ORDER in out and NEW_ORDER in out, (out, done.stderr.decode("utf-8"))
    assert re.search(r"第 10 顶 ", out)


# ── her-orders --still-out (2026-12-04: what is still out after a return) ────────────────────────────────────────────

RET_LATE = "TY0000000000071"                 # her 退样单 the warehouse has scanned (made up)
RET_WAY = "TY0000000000072"                  # her 退样单 still on its way (made up)


def her_returns(*extra) -> dict:
    """`jst returns` (viewReturn): her 退样单 the warehouse got (CODE_A, CODE_C and one code not in her orders), her
    退样单 still on its way (no items, its 备注), another creator's (never counted)."""
    rows = [{"orderNo": RET_LATE, "status": "INIT", "daren": NICK, "platformNo": ACCOUNT, "logisticsLid": "SF0000000000501",
             "comments": "", "applyTime": "2026-11-20 10:00:00", "afterSale": [{"no": "AS1", "status": "完成"}],
             "items": [{"itemCode": CODE_A, "name": "x", "sku": "颜色1", "count": 1},
                       {"itemCode": CODE_C, "name": "x", "sku": "颜色3", "count": 1},
                       {"itemCode": CODE_X, "name": "x", "sku": "x", "count": 1}]},
            {"orderNo": RET_WAY, "status": "INIT", "daren": NICK, "platformNo": ACCOUNT, "logisticsLid": "SF0000000000502",
             "comments": "测试：第二批 2 顶", "applyTime": "2026-12-03 10:00:00", "afterSale": [], "items": []},
            {"orderNo": "TY0000000000073", "status": "INIT", "daren": "别人0", "platformNo": f"{OTHER}0",
             "logisticsLid": "SF0000000000503", "comments": "", "applyTime": "2026-12-03 10:00:00", "afterSale": [],
             "items": [{"itemCode": NEW_CODES[0], "name": "x", "sku": "x", "count": 1}]}, *extra]
    return {"command": "returns", "total": len(rows), "rows": rows}


def test_her_orders_still_out_says_what_is_still_out_per_order(tool, pc, capsys):
    """--still-out: one `jst returns` (read only) besides her pages; per order sent, what the warehouse got back (her
    退样单's items, by code), what the owner said back this time (--back, once a piece), each piece still out by its
    line; the total; her 退样单 still on its way with its 备注; a code got back that none of her orders has; another
    creator's 退样单 never counted."""
    pc.node.rules(her_pages() + [rule(["returns"], her_returns())])
    code, out = run(tool, capsys, "her-orders", "--creator", ACCOUNT, "--still-out",
                    "--back", OLD_CODES[3], "--back", NEW_CODES[1].lower(), "--back", "A7269901077A-F")
    assert code == 0, out
    (ret,) = [c["argv"] for c in pc.node.calls() if "returns" in c["argv"]]
    assert not any(a.startswith("--lid") or a == "--execute" for a in ret) and f"--expect-uid={JST_UID}" in ret
    lines = out.splitlines()
    old = next(l for l in lines if l.startswith(f"  {OLD_ORDER} · "))
    assert "寄出 10 顶，仓库收到 2，这次寄回 1，还没退回 7 顶：" in old, old
    new = next(l for l in lines if l.startswith(f"  {NEW_ORDER} · "))
    assert "寄出 6 顶，这次寄回 1，还没退回 5 顶：" in new, new
    block = out[out.index("还没退回的（"):]
    assert f"第 2 顶 {CODE_B}「测试贝雷帽" in block and f"第 1 顶 {CODE_A}" not in block
    assert f"第 3 顶 {CODE_C}" not in block and f"第 4 顶 {OLD_CODES[3]}" not in block
    assert f"第 2 顶 {NEW_CODES[1]}" not in block and f"第 1 顶 {NEW_CODES[0]}" in block
    assert "一共还没退回 12 顶（在 2 张单里）。" in out
    assert f"她的退样单 {RET_WAY}：退回中，仓库还没收到" in out and "备注「测试：第二批 2 顶」" in out
    assert f"{CODE_X}×1" in out and "A7269901077A-F×1" in out and "核对编码" in out
    assert ACCOUNT not in out and "TY0000000000073" not in out
    assert len(tool._reads(time.time())) == 4


def test_still_out_counts_a_code_of_two_orders_into_the_older_first(tool):
    """A code in two of her orders, one piece back: counted into the older order (said so); an order not sent yet is
    not out; nothing back: every piece of every sent order is out."""
    old = {"order_no": "YP1", "status": "SIGNED", "applied_at": 100,
           "items": [{"n": 1, "code": CODE_A, "count": 1, "sent": 1}, {"n": 2, "code": CODE_B, "count": 2, "sent": 2}]}
    new = {"order_no": "YP2", "status": "SENT", "applied_at": 200, "items": [{"n": 1, "code": CODE_A, "count": 1,
                                                                             "sent": 1}]}
    waiting = {"order_no": "YP3", "status": "WAITING_SEND", "applied_at": 300,
               "items": [{"n": 1, "code": CODE_C, "count": 1, "sent": 0}]}
    result = tool.still_out([new, waiting, old], [{"items": [{"itemCode": CODE_A, "count": 1}]}], [CODE_B])
    by = {o["entry"]["order_no"]: o for o in result["orders"]}
    assert [i["left"] for i in by["YP1"]["items"]] == [0, 1] and [i["back"] for i in by["YP1"]["items"]] == [0, 1]
    assert [i["left"] for i in by["YP2"]["items"]] == [1] and not by["YP3"]["out"]
    assert result["left"] == 2 and result["shared"] == [CODE_A] and not result["got_extra"]
    lines = tool.still_out_lines(result, [], "")
    assert any("YP3" in l and "还没寄出（不算）" in l for l in lines)
    assert any(f"{CODE_A} 在她几张单里都有：退回的先算在早的那张" in l for l in lines)
    assert tool.still_out([old], [], [])["left"] == 3


def test_her_orders_still_out_when_the_returns_cannot_be_read(tool, pc, capsys):
    """The 退样单 list not read (a login lapsed): said, and the count is of her orders less --back only; --back needs
    --still-out and a code; the json has it all."""
    pc.node.rules(her_pages() + [rule(["returns"], {}, exit=77, stderr="[NOT_LOGGED_IN] login\n")])
    code, out = run(tool, capsys, "her-orders", "--creator", ACCOUNT, "--still-out", "--back", OLD_CODES[0])
    assert code == 0 and "她的退样单没读成：聚水潭登录失效了" in out and "一共还没退回 15 顶" in out, out
    calls = len(pc.node.calls())
    assert "--back 要和 --still-out 一起用" in run(tool, capsys, "her-orders", "--creator", ACCOUNT, "--back", CODE_A)[1]
    assert "要写编码" in run(tool, capsys, "her-orders", "--creator", ACCOUNT, "--still-out", "--back", "贝雷帽")[1]
    assert len(pc.node.calls()) == calls
    pc.node.rules(her_pages() + [rule(["returns"], her_returns())])
    code, out = run(tool, capsys, "her-orders", "--creator", ACCOUNT, "--still-out", "--json")
    data = json.loads(out)
    assert code == 0 and data["still_out"]["left"] == 14 and data["still_out"]["returns"] == [RET_LATE, RET_WAY]
    old = next(o for o in data["still_out"]["orders"] if o["order_no"] == OLD_ORDER)
    assert [i["got"] for i in old["items"]][:3] == [1, 0, 1]


# ── a 退样单's preview reads further back (2026-12-04) ─────────────────────────────────────────────────────────────

WAYBILL = "SF0000000000601"                  # her return parcel (made up)


def test_a_return_order_of_a_creator_not_in_our_newest_orders_is_found_further_back(tool, pc, capsys, monkeypatch):
    """The bot's 退样单 preview looks for her among OUR sub-account's newest orders only; none of hers there (all made
    by another sub-account, or older): the assistant reads the company's list (as her-orders), previews again with her
    rows (her nickname, platform and number as 聚水潭 has them), says so, and the fingerprint's create runs
    return-create --execute with them, once."""
    from platform_fakes import ret_done, ret_list, ret_preview, ret_row
    monkeypatch.setattr(tool.platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    monkeypatch.setattr(tool.platforms, "RETURN_READBACK_GAP_SEC", 0)
    stranger = order_row("YP2612010000999", [CODE_X], applied=time.time() - DAY, account=f"{OTHER}9", nick="别人9")
    pc.node.rules([rule(["samples", "--mine"], {"total": 1, "hasNext": False, "rows": [stranger]}), *her_pages(),
                   rule(["return-create"], ret_preview(WAYBILL), execute=False),
                   rule(["return-create"], ret_done(lids=(WAYBILL,)), execute=True),
                   rule(["returns"], ret_list(ret_row(lids=WAYBILL, no=ACCOUNT, nick=NICK)))])
    (pc.ws / "退样.json").write_text(json.dumps({"action": "jst.return_order", "creator_platform_id": ACCOUNT,
                                                "waybills": [WAYBILL], "comments": f"{OLD_ORDER} 第 1、3 顶"},
                                               ensure_ascii=False), encoding="utf-8")
    code, out = run(tool, capsys, "preview", "退样.json")
    assert code == 0, out
    assert "她的单不在我们子账号最近的寄样单里：助手往前读了全公司的单（3 页、10 张），按她的号找到 2 张" in out
    (preview,) = [c["argv"] for c in pc.node.calls() if "return-create" in c["argv"]]
    assert f"--daren={NICK}" in preview and f"--no={ACCOUNT}" in preview and "--platform=DY" in preview
    fp = re.search(r"指纹：([0-9a-f]{12})", out).group(1)
    code, out = run(tool, capsys, "create", "退样.json", "--yes-i-read-this", fp)
    assert code == 0 and "退样单号" in out, out
    (write,) = [c["argv"] for c in pc.node.calls() if "return-create" in c["argv"] and "--execute" in c["argv"]]
    assert f"--daren={NICK}" in write and f"--no={ACCOUNT}" in write and f"--lid={WAYBILL}" in write


def test_a_return_order_found_nowhere_or_for_a_name_says_so_plainly(tool, pc, capsys, monkeypatch):
    """Not in the company's list either: the bot's refusal stands and the tool says how far it read; a 退样单 for a
    name (a 线下 order: a 借样单's studio) is refused before anything runs, with where it is made by hand."""
    monkeypatch.setattr(tool.platforms, "PLAN_SAMPLES_GAP_SEC", 0)
    pc.node.rules([rule(["samples", "--mine"], {"total": 0, "hasNext": False, "rows": [
        order_row("YP2612010000999", [CODE_X], applied=time.time() - DAY, account=f"{OTHER}9", nick="别人9")]}),
        *her_pages()])
    (pc.ws / "退样.json").write_text(json.dumps({"action": "jst.return_order", "creator_platform_id": "nobody_1234",
                                                "waybills": [WAYBILL]}), encoding="utf-8")
    code, out = run(tool, capsys, "preview", "退样.json")
    assert code == 1 and "全公司的单也往前读了" in out and "还是没有这个号的单" in out and "指纹" not in out
    assert not [c for c in pc.node.calls() if "return-create" in c["argv"]]
    calls = len(pc.node.calls())
    (pc.ws / "退样.json").write_text(json.dumps({"action": "jst.return_order", "creator_platform_id": "测试造型工作室",
                                                "waybills": [WAYBILL]}, ensure_ascii=False), encoding="utf-8")
    code, out = run(tool, capsys, "preview", "退样.json")
    assert code == 1 and "单子不对" in out and "退样单在这里建不了" in out and "退样管理」页面手建" in out
    assert len(pc.node.calls()) == calls


def test_the_kit_says_the_still_out_and_the_wider_return():
    """rules/退样.md and CLAUDE.md: --still-out (with --back for the pieces the owner said 「对」), a 线下 / 借样 return
    made by hand; README lists them."""
    rules = (KIT / "rules" / "退样.md").read_text(encoding="utf-8")
    for words in ("--still-out", "--back", "借样", "页面手建"):
        assert words in rules, words
    text = (KIT / "CLAUDE.md").read_text(encoding="utf-8")
    assert "assist.py her-orders --creator <她的号> --still-out" in text
    readme = (TOOL.parent / "README.md").read_text(encoding="utf-8")
    assert "--still-out" in readme and "全公司的单" in readme

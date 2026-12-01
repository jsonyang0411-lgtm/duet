"""分包的单号一包一包告诉达人（PRM_SHIP_EACH_PACKAGE，默认关，2026-12-01，src/prm/parcels.py；店主 2026-11-28：「分包的单号一包
一包告诉达人」）：仓库常把一张寄样单分几个包裹发，有货的先发、剩下的过几天再发。以前（2026-11-06「等发货单全了再说」）
发货通知等每个包裹都发出了才起草，中间达人什么都听不到。开着时每次有包裹真的发出（有运单号、也有发货时间；只打了面单的
不算），就起草一份这一批的发货通知：快递和运单号、这批几顶（聚水潭的商品状态看得出是哪几顶时写上）、还剩几顶，最后一批说
都发出了、带模板那句「签收之后跟我说一声哦～」；两轮之间发出的几包并成一份；同一包从不说两次（重启、再读、运单号变了）。
第一批让合作单变成已寄出（控制台的路），后面的只把运单号加进合作单（不再走一遍寄样阶段），每一批的通知都留着能发。
机器人只在这个开关开着时请 Mac 带上每张单的商品和 ERP 单号（``meta.items``）；旧 worker 不给就只写运单号。
聚水潭说已签收、可还有包裹没发出（或者帽子没都签收）：先不标已签收、不开专属佣金、不问签收后那一句，那一包发出照样通知，
都发出、都签收了才标，只一次。手动建的单、物流消息发在她的群里（PRM_LOGISTICS_GROUP）也一样；关着和以前一字不差。
名字、号码、单号、运单号、商品编码都是编的。"""

import json
import os
import subprocess
from pathlib import Path

import pytest

from test_prm import CREATOR, Bot, Clock, config
from test_prm_hand_samples import H2, a_round, lines
from test_prm_hand_samples import deal as hand_deal
from test_prm_hand_samples import notices as hand_notices
from test_prm_platform_flow import system_jobs
from test_prm_sample_sync import (DAY, EPOCH, LEFT, FileBot, asked_in, attention, made, mac_answers, next_round,
                                  round_says, shipping_notices, syncing, verified_order)

from platform_fakes import JST_ORDER, JST_SHOP_DY, JST_SHOP_XHS, JST_UID, FakeNode, jst_sample_row, jst_samples, rule
from src.prm import parcels, platforms
from src.prm.service import HAND_SPLIT, PrmService, event_out
from src.prm.store import PrmStore
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore

ROOT = Path(__file__).resolve().parent.parent
ZT1, ZT2, ZT3, ZT9 = "ZT0000000011", "ZT0000000012", "ZT0000000013", "ZT0000000019"
BERET = ("T100-BLK-F", "贝雷帽", "黑色")
TOP = ("T300-CAM-F", "礼帽", "驼色")
BUCKET = ("T200-WHT-F", "渔夫帽", "米白")

FIRST = f"老师，这次的帽子是分批发的，先发出 1 顶：贝雷帽 黑色（中通 {ZT1}），剩下 2 顶仓库在安排哈"
LAST = f"老师，最后一批也发出啦～中通 {ZT2}，这批是 2 顶：渔夫帽 米白，帽子都发出了。签收之后跟我说一声哦～"
WHOLE = f"老师您好～样品已经寄出啦（分 2 个包裹）：中通 {ZT1}、中通 {ZT2}。签收之后跟我说一声哦～"


def item(hat, count=1, sent=0, signed=0):
    """One item as a worker asked for the items gives it (``platforms.sample_items``)."""
    code, name, sku = hat
    status = "SIGNED" if signed >= count else "SENT" if sent >= count else "WAITING_SEND"
    return {"code": code, "name": name, "sku": sku, "count": count, "sent": sent, "signed": signed, "status": status}


def answer(status="SENT", *, left=(), printed=(), waiting=0, items=None, erps=None, labelled=True, signed=None):
    """The bot's own order as a worker answers it: the packages ``left`` (中通, their waybills, left at LEFT), ``printed``
    (a label only), ``waiting`` (no waybill yet); ``items`` (a worker the job asked for them); ``erps`` {waybill: its
    ERP order}; ``labelled`` False: a worker from before 2026-11-28."""
    erps = erps or {}
    ships = [{"carrier": "中通", "waybill": w, "sent_at": LEFT, **({"erp": [erps[w]]} if w in erps else {})}
             for w in left] + [{"carrier": "中通", "waybill": w, "sent_at": None} for w in printed]
    out = {"status": status, "ships": ships, "packages": len(left) + len(printed) + waiting, "unshipped": waiting,
           "sent_at": None, "signed_at": signed, "reason": ""}
    if labelled:
        out["labelled"] = len(printed)
    if items is not None:
        out["items"] = items
    return out


def two(step):
    """Two packages: the first holds a 贝雷帽, the second two 渔夫帽; ``step`` 1: the first left, 2: both."""
    if step == 1:
        return answer(left=[ZT1], waiting=1, items=[item(BERET, sent=1), item(BUCKET, 2)])
    return answer(left=[ZT1, ZT2], items=[item(BERET, sent=1), item(BUCKET, 2, sent=2)])


@pytest.fixture
def clock():
    return Clock(EPOCH)     # (a real date: 聚水潭's send times count only as such)


def make(clock, tmp_path, on=True, **prm):
    """The bot with the 聚水潭 sync on, PRM_SHIP_EACH_PACKAGE on (``on``), 小美 registered (her 抖音号 in the 达人名单 for
    our orders made by hand)."""
    b = syncing(Bot(clock, tmp_path, **({"prm_ship_each_package": "on"} if on else {}), **prm))
    b.prm.register(CREATOR, "小美", "测试达人")
    b.directory = [{"wxid": CREATOR, "platform": "DY", "platform_no": "test_daren_01", "platform_uid": ""}]
    b.prm.creator_directory = lambda: list(b.directory)
    return b


@pytest.fixture
def bot(clock, tmp_path):
    b = make(clock, tmp_path)
    yield b
    b.prm.stop()
    b.relay.stop()


def sent_out(b, notice):
    """A person sends the notice: what went to WeChat."""
    before = len(b.texts)
    assert b.prm.decide(notice["id"], "send")["ok"]
    b.prm.send_approved()
    return b.texts[before:]


def stage_events(b, deal_id, to):
    return [e for e in b.prm.store.events(deal_id, limit=100) if e["kind"] == "stage" and e["detail"].get("to") == to]


# ── the Mac: the items and ERP orders only when the job asks ─────────────

@pytest.fixture
def node(tmp_path, monkeypatch):
    return FakeNode(tmp_path / "mac", monkeypatch)


@pytest.fixture
def jcfg(node):
    return platforms.config(node.settings(jst_shops={"dy": JST_SHOP_DY, "xhs": JST_SHOP_XHS}, jst_expect_uid=JST_UID,
                                          jst_logistics=["SF", "ZTO"]))


def split_row(number=JST_ORDER, total=None):
    """`jst samples`' row of an order sent in two packages: the first left (ZT1), the second has no waybill yet; its
    items as projectSample gives them (a 贝雷帽 sent, two 渔夫帽 waiting)."""
    row = jst_sample_row(number, "SENT", waybills=[("中通速递", ZT1, "2026-12-01 18:00:00"), ("中通速递", None, None)])
    row["items"] = [
        {"itemCode": BERET[0], "styleCode": "T100", "name": BERET[1], "sku": BERET[2], "count": 1, "sent": 1,
         "signed": 0, "price": 1, "status": "SENT"},
        {"itemCode": BUCKET[0], "styleCode": "T200", "name": BUCKET[1], "sku": BUCKET[2], "count": 2, "sent": 0,
         "signed": 0, "price": 1, "status": "WAITING_SEND"}]
    row["totalCount"] = 2 if total is None else total
    return row


def test_the_mac_gives_the_items_and_erp_orders_only_when_the_job_asks(node, jcfg):
    node.rules([rule(["--mine"], jst_samples(split_row(H2))), rule(["samples"], jst_samples(split_row()))])
    plain = platforms.sample_statuses(jcfg, [JST_ORDER], sleep=lambda s: None, mine=True)
    asked = platforms.sample_statuses(jcfg, [JST_ORDER], sleep=lambda s: None, mine=True, items=True)
    text = json.dumps(plain, ensure_ascii=False)
    assert "T100" not in text and "贝雷帽" not in text and "items" not in text and "erp" not in text   # (as before)
    got = asked["orders"][JST_ORDER]
    base = plain["orders"][JST_ORDER]
    assert {k: v for k, v in got.items() if k != "items"} == {**base, "ships": [{**base["ships"][0], "erp": ["E1"]}]}
    assert got["items"] == [
        {"code": BERET[0], "name": "贝雷帽", "sku": "黑色", "count": 1, "sent": 1, "signed": 0, "status": "SENT"},
        {"code": BUCKET[0], "name": "渔夫帽", "sku": "米白", "count": 2, "sent": 0, "signed": 0, "status": "WAITING_SEND"}]
    assert asked["mine"][H2]["items"] == got["items"]
    for kept_out in ("测试达人", "test_daren_01", "测试抖店"):
        assert kept_out not in json.dumps(asked["orders"], ensure_ascii=False)
    checked = platforms.check_sample_result(json.loads(json.dumps(asked)), [JST_ORDER])
    assert checked["orders"][JST_ORDER] == got and checked["mine"][H2]["items"] == got["items"]
    assert platforms.check_sample_result(json.loads(json.dumps(plain)), [JST_ORDER])["orders"][JST_ORDER] == base


@pytest.mark.parametrize("total, kept", [(2, True), (3, True), (None, True), (5, False)])
def test_items_not_all_listed_are_none(total, kept):
    row = split_row(total=total)
    if total is None:
        row.pop("totalCount")
    assert (platforms.sample_items(row) is not None) == kept
    assert platforms.sample_items({**split_row(), "items": [{"itemCode": "X1", "name": "帽", "count": 0}]}) is None
    assert platforms.checked_items([{"code": "X1", "count": 1, "sent": 2}]) is None     # (more sent than ordered)
    assert platforms.checked_items("odd") is None


def test_the_worker_passes_the_ask_on_and_runs_on_the_macs_system_python(tmp_path):
    python = "/usr/bin/python3"
    if not os.path.exists(python):
        pytest.skip("no system python3")
    (tmp_path / "jst" / "bin").mkdir(parents=True)
    (tmp_path / "jst" / "bin" / "jst.mjs").write_text(
        "import json, sys\n"
        "numbers = [a.split('=', 1)[1] for a in sys.argv if a.startswith('--order-no=')][0].split(',')\n"
        "print(json.dumps({'command': 'samples', 'rows': [{'orderNo': n, 'status': 'SENT', 'daren': {'nickName': 'x'},"
        " 'erpOrders': [{'erpOrderNo': 'E1', 'logisticsCompany': '中通', 'logisticsNo': 'ZT0000000011',"
        " 'sendTime': '2026-12-01 18:00:00'}, {'erpOrderNo': 'E2', 'logisticsNo': None}], 'totalCount': 1,"
        " 'items': [{'itemCode': 'T100-BLK-F', 'name': '贝雷帽', 'sku': '黑色', 'count': 1, 'sent': 1, 'signed': 0,"
        " 'status': 'SENT'}]} for n in numbers]}, ensure_ascii=False))\n", encoding="utf-8")
    script = tmp_path / "smoke.py"
    script.write_text(
        "import importlib.util, json, sys\n"
        f"spec = importlib.util.spec_from_file_location('w', {str(ROOT / 'tools/claude_relay/worker.py')!r})\n"
        "w = importlib.util.module_from_spec(spec); spec.loader.exec_module(w)\n"
        "class Client:\n"
        "    def heartbeat(self, job_id, progress=None):\n"
        "        return {'cancel': False}\n"
        f"settings = {{'platforms': {{'jst': {str(tmp_path / 'jst')!r}, 'node_bin': sys.executable}}}}\n"
        "for asked in (False, True):\n"
        "    meta = {'op': 'sample_status', 'orders': ['YP2610260000001'], **({'items': True} if asked else {})}\n"
        "    out = w.do_job(settings, {'id': 7, 'kind': 'prm', 'meta': meta}, Client(), w.Stopper(), ('prm',))\n"
        "    got = json.loads(out['text'])['orders']['YP2610260000001']\n"
        "    assert out['ok'] and got['packages'] == 2 and got['unshipped'] == 1, out\n"
        "    if asked:\n"
        "        assert got['items'][0]['code'] == 'T100-BLK-F' and got['ships'][0]['erp'] == ['E1'], got\n"
        "    else:\n"
        "        assert 'items' not in got and 'erp' not in got['ships'][0] and 'T100' not in out['text'], got\n"
        "print('ok', sys.version_info[:2])\n", encoding="utf-8")
    env = {"PATH": os.environ.get("PATH", ""), "HOME": str(tmp_path), "CLAUDE_RELAY_HOME": str(tmp_path / "home")}
    run = subprocess.run([python, "-I", str(script)], capture_output=True, text=True, timeout=60, cwd=tmp_path, env=env)
    assert run.returncode == 0, run.stderr
    assert run.stdout.startswith("ok")


# ── the words ─────────────────────────────────────────────────────────────

def test_the_notice_words():
    one = {"n": 1, "left": 6, "named": None}
    assert parcels.notice_text(1, False, [("中通", ZT1)], one) == \
        f"老师，这次的帽子是分批发的，先发出 1 顶（中通 {ZT1}），剩下 6 顶仓库在安排哈"           # (the admin's own line)
    four = {"n": 4, "left": 2, "named": None}
    assert parcels.notice_text(2, False, [("中通", ZT2)], four) == \
        f"老师，第二批发出啦～中通 {ZT2}，这批是 4 顶，剩下 2 顶仓库在安排，分批发出哈"
    assert parcels.notice_text(3, False, [("中通", ZT3)]) == f"老师，第三批发出啦～中通 {ZT3}，剩下的仓库在安排，分批发出哈"
    assert parcels.notice_text(11, False, [("中通", ZT3)]).startswith("老师，第 11 批发出啦～")
    assert parcels.notice_text(1, False, [("中通", ZT1), ("顺丰", "SF0000000011")]) == \
        f"老师，这次的帽子是分批发的，先发出一批（中通 {ZT1}、顺丰 SF0000000011），剩下的仓库在安排哈"
    assert parcels.notice_text(2, True, [("中通", ZT2)]) == \
        f"老师，最后一批也发出啦～中通 {ZT2}，帽子都发出了。签收之后跟我说一声哦～"
    named = {"n": 3, "left": 0, "named": ["贝雷帽 黑色 2 顶", "礼帽 驼色"]}
    assert parcels.notice_text(2, True, [("中通", ZT2)], named) == \
        f"老师，最后一批也发出啦～中通 {ZT2}，这批是 3 顶：贝雷帽 黑色 2 顶、礼帽 驼色，帽子都发出了。签收之后跟我说一声哦～"
    assert parcels.notice_text(1, True, [("中通", ZT1), ("中通", ZT2)]) == WHOLE       # (first and last: the template)
    for batch, last in ((1, False), (2, False), (2, True)):
        for said in (None, four, {"n": 1, "left": 1, "named": ["贝雷帽 黑色"]}):
            text = parcels.notice_text(batch, last, [("中通", ZT1)], said)
            assert text.startswith("老师") and "！" not in text and "!" not in text and "库存" not in text
            assert ("签收之后跟我说一声哦～" in text) == last


def test_an_item_is_named_only_when_its_words_fit():
    assert parcels.label({"name": "贝雷帽", "sku": "黑色/均码"}) == "贝雷帽 黑色/均码"
    assert parcels.label({"name": "", "sku": "黑色"}) == ""                       # (no name: not named)
    assert parcels.label({"name": "帽子 7712345678", "sku": "黑色"}) == ""        # (looks like a waybill)
    assert parcels.label({"name": "超好看！", "sku": "黑色"}) == ""
    assert parcels.label({"name": "复古羊毛贝雷帽女秋冬百搭款式加厚", "sku": "黑色"}) == "复古羊毛贝雷帽女秋冬百搭款式 黑色"


# ── the bot's own orders ───────────────────────────────────────────────────

def test_two_packages_one_notice_each_as_they_leave_and_nothing_twice(bot, clock):
    order = made(bot, clock)
    job = next_round(bot, clock)
    assert json.loads(job["meta"]) == {"op": "sample_status", "orders": [JST_ORDER], "mine": True, "items": True}
    mac_answers(bot, job, (JST_ORDER, two(1)))
    d = bot.prm.store.deal(order["deal_id"])
    assert d["stage"] == "shipped" and bot.prm.store.latest_shipment(d["id"])["waybill"] == ZT1
    [first] = shipping_notices(bot)
    assert (first["text"], first["status"], first["route"]) == (FIRST, "pending", "review")
    assert first["meta"]["package"] == {"order": JST_ORDER, "batch": 1, "last": False} and bot.texts == []
    assert "第 1 批发出了" in first["reason"]
    assert attention(bot, order) == ""                                          # (nothing for a person to do yet)
    assert bot.prm.store.sample_order(JST_ORDER)["applied"]["packages"] == [1, 2]   # (进度表: 1 of 2 out)
    round_says(bot, clock, (JST_ORDER, two(1)))                                 # read again: nothing more
    assert len(shipping_notices(bot)) == 1
    round_says(bot, clock, (JST_ORDER, two(2)))
    last = max(shipping_notices(bot), key=lambda p: p["id"])
    assert (last["text"], last["meta"]["package"]["last"]) == (LAST, True)
    assert bot.prm.store.packet(first["id"])["status"] == "pending"             # the first one's notice still stands
    assert [s["waybill"] for s in bot.prm.store.shipments(order["deal_id"])] == [ZT2, ZT1]
    assert len(stage_events(bot, order["deal_id"], "shipped")) == 1             # no second sample stage
    names = [event_out(e)["name"] for e in bot.prm.store.events(order["deal_id"], limit=60) if e["kind"] == "shipment"]
    assert names == ["填运单号（聚水潭同步 · 第 2 批）", "填运单号（聚水潭同步 · 第 1 批）"]
    assert not {"packages", "split_since"} & set(bot.prm.store.sample_order(JST_ORDER)["applied"])
    assert sent_out(bot, first) == [(CREATOR, FIRST)]                           # (its own waybill: not out of date)
    assert sent_out(bot, last) == [(CREATOR, LAST)]
    round_says(bot, clock, (JST_ORDER, two(2)))
    assert len(shipping_notices(bot)) == 2 and "有 2 个运单号" not in attention(bot, order)


def test_a_batch_notice_with_another_number_is_refused(bot, clock):
    made(bot, clock)
    round_says(bot, clock, (JST_ORDER, two(1)))
    round_says(bot, clock, (JST_ORDER, two(2)))
    first = min(shipping_notices(bot), key=lambda p: p["id"])
    bad = bot.prm.decide(first["id"], "edit", FIRST.replace(ZT1, ZT2))
    assert bad["ok"] is False and "对不上" in bad["error"]
    assert bot.prm.decide(first["id"], "edit", FIRST.replace("剩下", "另外"))["ok"]


class EachFileBot(FileBot):
    """FileBot with PRM_SHIP_EACH_PACKAGE on: a restart is a new one on the same files."""

    def __init__(self, clock, tmp_path):
        super().__init__(clock, tmp_path)
        self.prm.stop()
        self.prm = PrmService(config(prm_ship_each_package="on"), self.relay, store=PrmStore(tmp_path / "prm.db"),
                              clock=clock, send=self._send, send_file=self._send_file,
                              on_parties_changed=self._changed)
        syncing(self)


def test_a_restart_tells_nothing_twice(clock, tmp_path):
    first = EachFileBot(clock, tmp_path)
    first.prm.register(CREATOR, "小美", "测试达人")
    made(first, clock)
    round_says(first, clock, (JST_ORDER, two(1)))
    assert [p["text"] for p in shipping_notices(first)] == [FIRST]
    first.prm.stop()
    first.relay.stop()
    clock.now += DAY
    again = EachFileBot(clock, tmp_path)
    try:
        round_says(again, clock, (JST_ORDER, two(1)))
        assert [p["text"] for p in shipping_notices(again)] == [FIRST]
        round_says(again, clock, (JST_ORDER, two(2)))
        round_says(again, clock, (JST_ORDER, two(2)))
        assert sorted(p["text"] for p in shipping_notices(again)) == sorted([FIRST, LAST])
    finally:
        again.prm.stop()
        again.relay.stop()


def test_three_packages_two_left_between_two_reads_are_one_notice(bot, clock):
    order = made(bot, clock)
    hats = [item(BERET, sent=1), item(TOP, sent=1), item(BUCKET, 2)]
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1, ZT2], waiting=1, items=hats)))
    [notice] = shipping_notices(bot)
    assert notice["text"] == (f"老师，这次的帽子是分批发的，先发出 2 顶：贝雷帽 黑色、礼帽 驼色（中通 {ZT1}、中通 {ZT2}），"
                              "剩下 2 顶仓库在安排哈")
    assert notice["meta"]["more_waybills"] == [{"carrier": "中通", "waybill": ZT2}]
    assert [s["waybill"] for s in bot.prm.store.shipments(order["deal_id"])] == [ZT2, ZT1]
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1, ZT2, ZT3], items=[item(BERET, sent=1), item(TOP, sent=1),
                                                                         item(BUCKET, 2, sent=2)])))
    last = max(shipping_notices(bot), key=lambda p: p["id"])
    assert last["text"] == f"老师，最后一批也发出啦～中通 {ZT3}，这批是 2 顶：渔夫帽 米白，帽子都发出了。签收之后跟我说一声哦～"
    assert sent_out(bot, notice) == [(CREATOR, notice["text"])]


def test_a_label_only_printed_is_not_told_until_its_package_leaves(bot, clock):
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1], printed=[ZT2], items=[item(BERET, sent=1), item(TOP)])))
    [notice] = shipping_notices(bot)
    assert notice["text"] == f"老师，这次的帽子是分批发的，先发出一批（中通 {ZT1}），剩下的仓库在安排哈"
    assert ZT2 not in json.dumps(notice, ensure_ascii=False)
    assert [s["waybill"] for s in bot.prm.store.shipments(order["deal_id"])] == [ZT1]
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1], printed=[ZT2], items=[item(BERET, sent=1), item(TOP)])))
    assert len(shipping_notices(bot)) == 1
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1, ZT2], items=[item(BERET, sent=1), item(TOP, sent=1)])))
    last = max(shipping_notices(bot), key=lambda p: p["id"])
    assert last["text"] == f"老师，最后一批也发出啦～中通 {ZT2}，这批是 1 顶：礼帽 驼色，帽子都发出了。签收之后跟我说一声哦～"


@pytest.mark.parametrize("case, first, last", [
    ("no names", f"老师，这次的帽子是分批发的，先发出 1 顶（中通 {ZT1}），剩下 2 顶仓库在安排哈",
     f"老师，最后一批也发出啦～中通 {ZT2}，这批是 2 顶，帽子都发出了。签收之后跟我说一声哦～"),
    ("lagging", f"老师，这次的帽子是分批发的，先发出一批（中通 {ZT1}），剩下的仓库在安排哈",
     f"老师，最后一批也发出啦～中通 {ZT2}，帽子都发出了。签收之后跟我说一声哦～"),
    ("no items", f"老师，这次的帽子是分批发的，先发出一批（中通 {ZT1}），剩下的仓库在安排哈",
     f"老师，最后一批也发出啦～中通 {ZT2}，帽子都发出了。签收之后跟我说一声哦～"),
])
def test_items_that_do_not_tell_the_hats_give_counts_or_the_waybill_only(bot, clock, case, first, last):
    """No usable names: how many only; the sent counts not risen when the package left (they lag behind: the next
    batch could not be told apart either): the waybill only, for this order from then on; an old worker's answer
    (no items, no ``labelled``): the waybill only."""
    made(bot, clock)
    if case == "no names":
        steps = [answer(left=[ZT1], waiting=1, items=[item(("A1", "", "黑色"), sent=1), item(("B2", "", "米白"), 2)]),
                 answer(left=[ZT1, ZT2], items=[item(("A1", "", "黑色"), sent=1), item(("B2", "", "米白"), 2, sent=2)])]
    elif case == "lagging":
        steps = [answer(left=[ZT1], waiting=1, items=[item(BERET), item(BUCKET, 2)]),
                 answer(left=[ZT1, ZT2], items=[item(BERET, sent=1), item(BUCKET, 2, sent=2)])]
    else:
        steps = [answer(left=[ZT1], waiting=1, labelled=False), answer(left=[ZT1, ZT2], labelled=False)]
    for step in steps:
        round_says(bot, clock, (JST_ORDER, step))
    assert [p["text"] for p in sorted(shipping_notices(bot), key=lambda p: p["id"])] == [first, last]


def test_more_kinds_than_a_line_holds_are_counted_only(bot, clock):
    made(bot, clock)
    hats = [item((f"K{i}", f"帽{i}", "黑色"), sent=1) for i in range(5)] + [item(BUCKET)]
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1], waiting=1, items=hats)))
    [notice] = shipping_notices(bot)
    assert notice["text"] == f"老师，这次的帽子是分批发的，先发出 5 顶（中通 {ZT1}），剩下 1 顶仓库在安排哈"


def test_a_waybill_that_changes_under_the_same_erp_order_is_not_told_again(bot, clock):
    made(bot, clock)
    hats = [item(BERET, sent=1), item(BUCKET, 2)]
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1], waiting=1, items=hats, erps={ZT1: "E1"})))
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT9], waiting=1, items=hats, erps={ZT9: "E1"})))
    assert [p["text"] for p in shipping_notices(bot)] == [FIRST]
    done = [item(BERET, sent=1), item(BUCKET, 2, sent=2)]
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT9, ZT2], items=done, erps={ZT9: "E1", ZT2: "E2"})))
    last = max(shipping_notices(bot), key=lambda p: p["id"])
    assert last["text"] == LAST and len(shipping_notices(bot)) == 2


def test_the_rest_not_out_after_the_waybill_days_asks_for_a_look_without_typing_a_waybill(bot, clock):
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, two(1)))
    clock.now += 3 * DAY
    round_says(bot, clock, (JST_ORDER, two(1)))
    said = attention(bot, order)
    assert said == (f"聚水潭寄样单 {JST_ORDER} 拆成了 2 个包裹，3 天了只发出 1 个（中通 {ZT1}），另外的还没有运单号："
                    "请到聚水潭寄样管理看一下")
    round_says(bot, clock, (JST_ORDER, two(2)))
    assert attention(bot, order) == ""


def test_signed_for_while_a_package_is_still_in_the_warehouse(clock, tmp_path):
    """The real quirk: 聚水潭 calls the order 已签收 while one package has not left.  The deal is not marked, no 专属佣金,
    no 签收后问一句; the order is read on; that package leaving still gets its notice; once every package left and
    every hat is signed for, the deal is marked 已签收 once, the chain and the hello once."""
    b = make(clock, tmp_path, prm_signed_hello="on")
    try:
        order = made(b, clock)
        hats = lambda b1=0, t1=0, u1=0, s=(0, 0, 0): [item(BERET, sent=b1, signed=s[0]), item(TOP, sent=t1, signed=s[1]),  # noqa: E731
                                                     item(BUCKET, 2, sent=u1, signed=s[2])]
        round_says(b, clock, (JST_ORDER, answer(left=[ZT1], waiting=2, items=hats(1))))
        round_says(b, clock, (JST_ORDER, answer(left=[ZT1, ZT2], waiting=1, items=hats(1, 1))))
        texts = [p["text"] for p in sorted(shipping_notices(b), key=lambda p: p["id"])]
        assert texts == [f"老师，这次的帽子是分批发的，先发出 1 顶：贝雷帽 黑色（中通 {ZT1}），剩下 3 顶仓库在安排哈",
                         f"老师，第二批发出啦～中通 {ZT2}，这批是 1 顶：礼帽 驼色，剩下 2 顶仓库在安排，分批发出哈"]
        round_says(b, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2], waiting=1, signed=clock.now,
                                                items=hats(1, 1, 0, (1, 0, 0)))))
        d = b.prm.store.deal(order["deal_id"])
        assert d["stage"] == "shipped" and not d.get("delivered_at") and system_jobs(b) == []
        assert b.prm.store.signed_hello(JST_ORDER) is None and len(shipping_notices(b)) == 2
        job = next_round(b, clock)
        assert JST_ORDER in asked_in(job)                                       # still read
        mac_answers(b, job, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2, ZT3], items=hats(1, 1, 2, (1, 0, 0)))))
        last = max(shipping_notices(b), key=lambda p: p["id"])
        assert last["text"] == f"老师，最后一批也发出啦～中通 {ZT3}，这批是 2 顶：渔夫帽 米白，帽子都发出了。签收之后跟我说一声哦～"
        d = b.prm.store.deal(order["deal_id"])
        assert d["stage"] == "shipped" and system_jobs(b) == [] and b.prm.store.signed_hello(JST_ORDER) is None
        clock.now += 10 * DAY
        round_says(b, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2, ZT3], items=hats(1, 1, 2, (1, 1, 0)))))
        assert "显示已签收，可最后一批发出 10 天了还有 2 顶没签收：请查一下物流；她都收到了就在合作单上标已签收" in attention(b, order)
        round_says(b, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2, ZT3], items=hats(1, 1, 2, (1, 1, 2)))))
        d = b.prm.store.deal(order["deal_id"])
        assert d["stage"] == "delivered" and len(system_jobs(b)) == 1
        hello = b.prm.store.signed_hello(JST_ORDER)
        assert hello["state"] == "owed" and hello["signed_at"] == clock.now     # (signed for in full: now)
        assert "显示已签收" not in attention(b, order) and len(shipping_notices(b)) == 3
        assert asked_in(next_round(b, clock)) == []                             # done: not asked again
        assert len(system_jobs(b)) == 1
    finally:
        b.prm.stop()
        b.relay.stop()


def test_an_old_worker_signed_for_once_every_package_left(bot, clock):
    """Without the items only the packages tell: 已签收 counts once every package left."""
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, answer("SIGNED", left=[ZT1], waiting=1, signed=clock.now)))
    assert bot.prm.store.deal(order["deal_id"])["stage"] == "shipped" and shipping_notices(bot) == []  # (signed: quiet)
    round_says(bot, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2], signed=clock.now)))
    [notice] = shipping_notices(bot)
    assert notice["text"] == f"老师，最后一批也发出啦～中通 {ZT2}，帽子都发出了。签收之后跟我说一声哦～"
    assert bot.prm.store.deal(order["deal_id"])["stage"] == "delivered" and len(system_jobs(bot)) == 1


def test_off_is_as_before_whatever_the_answer_carries(clock, tmp_path):
    b = make(clock, tmp_path, on=False)
    try:
        order = made(b, clock)
        job = next_round(b, clock)
        assert json.loads(job["meta"]) == {"op": "sample_status", "orders": [JST_ORDER], "mine": True}
        mac_answers(b, job, (JST_ORDER, two(1)))
        assert shipping_notices(b) == [] and b.prm.store.latest_shipment(order["deal_id"]) is None
        assert "等全部发出，系统再给达人发货通知" in attention(b, order)
        round_says(b, clock, (JST_ORDER, two(2)))
        [notice] = shipping_notices(b)
        assert notice["text"] == WHOLE and "package" not in notice["meta"]
        assert "each" not in b.prm.store.sample_order(JST_ORDER)["applied"]
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_waybill_a_person_typed_is_told_already_and_one_of_no_package_stops_the_notices(clock, tmp_path):
    """Before the switch went on, the deal's note asked for the waybill to be typed in for a notice: the package typed
    in is told already (the console's notice), the next one gets its notice; a waybill typed that is none of the
    order's: the deal says so, nothing is told."""
    b = make(clock, tmp_path, on=False)
    try:
        order = made(b, clock)
        round_says(b, clock, (JST_ORDER, two(1)))
        assert b.prm.deal_action("shipment", {"deal_id": order["deal_id"], "carrier": "中通", "waybill": ZT1})["ok"]
        [typed] = shipping_notices(b)
        b.prm._ship_each = True                                                     # (switched on, restarted)
        round_says(b, clock, (JST_ORDER, two(1)))
        assert shipping_notices(b) == [typed]
        round_says(b, clock, (JST_ORDER, two(2)))
        last = max(shipping_notices(b), key=lambda p: p["id"])
        assert last["text"] == LAST and len(shipping_notices(b)) == 2
        assert len(stage_events(b, order["deal_id"], "shipped")) == 1
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_waybill_typed_that_is_none_of_the_orders_is_said_and_nothing_is_told(bot, clock):
    order = made(bot, clock)
    assert bot.prm.deal_action("shipment", {"deal_id": order["deal_id"], "carrier": "顺丰", "waybill": "SF0000000099"})["ok"]
    round_says(bot, clock, (JST_ORDER, two(1)))
    assert len(shipping_notices(bot)) == 1                                       # (the console's own only)
    assert f"合作单上填的是 顺丰 SF0000000099：对不上，系统没有改，请核对" in attention(bot, order)


def test_an_order_begun_batch_by_batch_ends_so_when_the_switch_goes_off(bot, clock):
    made(bot, clock)
    round_says(bot, clock, (JST_ORDER, two(1)))
    bot.prm._ship_each = False                                                  # (switched off, restarted)
    job = next_round(bot, clock)
    assert "items" not in json.loads(job["meta"])
    mac_answers(bot, job, (JST_ORDER, {k: v for k, v in two(2).items() if k != "items"}))
    texts = [p["text"] for p in sorted(shipping_notices(bot), key=lambda p: p["id"])]
    assert texts == [FIRST, f"老师，最后一批也发出啦～中通 {ZT2}，帽子都发出了。签收之后跟我说一声哦～"]


def test_whole_at_first_sight_is_the_template_as_before(bot, clock):
    made(bot, clock)
    round_says(bot, clock, (JST_ORDER, two(2)))
    [notice] = shipping_notices(bot)
    assert notice["text"] == WHOLE and "package" not in notice["meta"]


# ── our orders made by hand ────────────────────────────────────────────────

def hand(**kw):
    """One of ours made by hand as ``mine`` gives it (``answer``'s packages, her 抖音号)."""
    return {**answer(**kw), "applied_at": EPOCH,
            "daren": {"platform": "DY", "platform_no": "test_daren_01", "nickname": "测试达人"}}


def test_a_hand_made_order_is_told_one_batch_at_a_time_in_her_deal(clock, tmp_path):
    b = make(clock, tmp_path, prm_signed_hello="on")
    try:
        a_round(b, clock, {H2: hand(status="WAITING_SEND", waiting=2)})               # the first read: nothing out
        first = hand(left=[ZT1], waiting=1, items=[item(BERET, sent=1), item(BUCKET, 2)])
        a_round(b, clock, {H2: first})
        d = hand_deal(b)
        assert d["stage"] == "shipped" and b.prm.store.latest_shipment(d["id"])["waybill"] == ZT1
        [notice] = hand_notices(b)
        assert notice["text"] == FIRST and notice["route"] == "review" and lines(b) == []
        row = b.prm.store.hand_sample(H2)
        assert row["state"] == "filled" and json.loads(row["parcels"])["bills"] == [ZT1]
        a_round(b, clock, {H2: first})
        assert len(hand_notices(b)) == 1
        clock.now += 3 * DAY
        a_round(b, clock, {H2: first})
        [line] = lines(b)
        assert line["why"] == f"拆成了 2 个包裹，3 天了只发出 1 个（中通 {ZT1}），另外的还没有运单号：请到聚水潭寄样管理看一下"
        assert line["party_name"] == "小美" and b.prm.store.hand_sample(H2)["state"] == HAND_SPLIT
        said = clock.now                                                              # (聚水潭's 已签收: the first one)
        a_round(b, clock, {H2: hand(status="SIGNED", left=[ZT1], waiting=1, signed=said,
                                    items=[item(BERET, sent=1, signed=1), item(BUCKET, 2)])})
        assert b.prm.store.signed_hello(H2) is None and len(hand_notices(b)) == 1     # (signed while one is in)
        done = [item(BERET, sent=1, signed=1), item(BUCKET, 2, sent=2)]
        a_round(b, clock, {H2: hand(status="SIGNED", left=[ZT1, ZT2], signed=said, items=done)})
        last = max(hand_notices(b), key=lambda p: p["id"])
        assert last["text"] == LAST and lines(b) == [] and b.prm.store.hand_sample(H2)["state"] == "filled"
        assert [s["waybill"] for s in b.prm.store.shipments(hand_deal(b)["id"])] == [ZT2, ZT1]
        assert b.prm.store.signed_hello(H2) is None                                   # (a hat not signed for yet)
        clock.now += 4 * DAY
        a_round(b, clock, {H2: hand(status="SIGNED", left=[ZT1, ZT2], signed=said,
                                    items=[item(BERET, sent=1, signed=1), item(BUCKET, 2, sent=2, signed=2)])})
        hello = b.prm.store.signed_hello(H2)                                          # (signed for in full: now, not
        assert (hello["state"], hello["signed_at"]) == ("owed", clock.now)             # 4 days ago: asked, once)
        a_round(b, clock, {H2: hand(status="SIGNED", left=[ZT1, ZT2], signed=said,
                                    items=[item(BERET, sent=1, signed=1), item(BUCKET, 2, sent=2, signed=2)])})
        assert b.prm.store.signed_hello(H2)["signed_at"] == hello["signed_at"] and len(hand_notices(b)) == 2
        assert hand_deal(b)["stage"] == "shipped"                                     # (never marked: by hand)
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_hand_made_order_of_nobody_registered_is_a_line_at_its_first_package(bot, clock):
    a_round(bot, clock, {})
    a_round(bot, clock, {H2: {**hand(left=[ZT1], waiting=1), "daren": {"platform": "DY", "platform_no": "other_daren",
                                                                         "nickname": "测试"}}})
    [line] = lines(bot)
    assert (line["why"], line["waybill"]) == ("没登记的达人", ZT1) and hand_notices(bot) == []


# ── her group (PRM_LOGISTICS_GROUP) ──────────────────────────────────────────

def test_her_group_gets_each_batch_when_the_logistics_go_there(tmp_path):
    import time
    from test_group_link import GROUP
    from test_prm_logistics_group import setup as group_setup
    from test_prm_reach_last_spoke import group_then_private, stop

    clock = Clock(time.mktime((2026, 12, 1, 11, 0, 0, 0, 0, -1)))
    b = syncing(group_setup(clock, tmp_path, prm_ship_each_package="on"))
    try:
        group_then_private(b)                                        # (her latest line: her private chat)
        verified_order(b.prm)
        b.texts.clear()
        round_says(b, clock, (JST_ORDER, two(1)))
        round_says(b, clock, (JST_ORDER, two(2)))
        notices = sorted(shipping_notices(b), key=lambda p: p["id"])
        assert [(n["chat_id"], n["text"], n["meta"]["reach"]) for n in notices] == [
            (GROUP, FIRST, "logistics"), (GROUP, LAST, "logistics")]
        for n in notices:
            assert b.prm.decide(n["id"], "send")["ok"]
        b.prm.send_approved()
        assert b.texts == [(GROUP, FIRST), (GROUP, LAST)]
    finally:
        stop(b)

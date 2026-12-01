"""分包的单号一包一包告诉达人（PRM_SHIP_EACH_PACKAGE，默认关，2026-12-01，src/prm/parcels.py；店主 2026-11-28：「分包的单号一包
一包告诉达人」）：仓库常把一张寄样单分几个包裹发，有货的先发、剩下的过几天再发。以前（2026-11-06「等发货单全了再说」）
发货通知等每个包裹都发出了才起草，中间达人什么都听不到。开着时每次有包裹真的发出（有运单号、也有发货时间；只打了面单的
不算），就起草一份这一批的发货通知：快递和运单号、这批几顶（聚水潭的商品状态看得出是哪几顶时写上）、还剩几顶，最后一批说
都发出了、带模板那句「签收之后跟我说一声哦～」；两轮之间发出的几包并成一份；同一包从不说两次（重启、再读、运单号变了）。
第一批让合作单变成已寄出（控制台的路），后面的只把运单号加进合作单（不再走一遍寄样阶段），每一批的通知都留着能发。
机器人只在这个开关开着时请 Mac 带上每张单的商品和 ERP 单号（``meta.items``）；旧 worker 不给就只写运单号。
聚水潭说已签收、可还有包裹没发出（或者帽子没都签收）：先不标已签收、不开专属佣金、不问签收后那一句，那一包发出照样通知，
都发出、都签收了才标，只一次；聚水潭从不给每顶的签收数时，最后一包发出 PRM_SAMPLE_SIGN_DAYS 天以后照整张的已签收标；
人先标了已签收就结束。手动建的单、物流消息发在她的群里（PRM_LOGISTICS_GROUP）也一样；关着和以前一字不差。
评审 2026-12-01 的九条（第 6 个以后的包裹、手动建的单重复说和漏说、人标了签收提醒不走、手填的运单号顶掉别的批、
旧 worker 签收太早、加寄以后旧单剩下的包裹、换了运单号、帽子的叫法）和四条小的各有用例，在文件后半。
名字、号码、单号、运单号、商品编码都是编的。"""

import json
import os
import subprocess
from pathlib import Path

import pytest

from test_prm import CREATOR, Bot, Clock, config
from test_prm_hand_samples import H2, H3, a_round, lines
from test_prm_hand_samples import deal as hand_deal
from test_prm_hand_samples import notices as hand_notices
from test_prm_platform_flow import system_jobs
from test_prm_sample_sync import (DAY, EPOCH, HOUR, LEFT, ORDER2, FileBot, asked_in, attention, made, mac_answers,
                                  next_round, round_says, shipping_notices, syncing, verified_order)

from platform_fakes import JST_ORDER, JST_SHOP_DY, JST_SHOP_XHS, JST_UID, FakeNode, jst_sample_row, jst_samples, rule
from src.prm import parcels, platforms
from src.prm.service import HAND_SPLIT, PrmService, event_out
from src.prm.store import PrmStore
from src.relay.service import ClaudeRelay
from src.relay.store import RelayStore

ROOT = Path(__file__).resolve().parent.parent
ZT1, ZT2, ZT3, ZT9 = "ZT0000000011", "ZT0000000012", "ZT0000000013", "ZT0000000019"
# (the ERP names are listing titles, a brand word and all, and the SKU words come in two shapes: the notice says only the
# hat's type and colour, review 2026-12-01 #9)
BERET = ("T100-BLK-F", "TESTBRAND 秋冬羊毛贝雷帽 法式复古百搭", "颜色:黑色;尺码:F(54-58cm)")
TOP = ("T300-CAM-F", "TESTBRAND 英伦复古礼帽 宴会款 A7", "驼色 均码")
BUCKET = ("T200-WHT-F", "TESTBRAND 加厚针织渔夫帽", "米白 均码")

FIRST = f"老师，这次的帽子是分批发的，先发出 1 顶：贝雷帽 黑色（中通 {ZT1}），剩下 2 顶仓库在安排哈"
LAST = f"老师，最后一批也发出啦～中通 {ZT2}，这批是 2 顶：渔夫帽 米白，帽子都发出了。签收之后跟我说一声哦～"
WHOLE = f"老师您好～样品已经寄出啦（分 2 个包裹）：中通 {ZT1}、中通 {ZT2}。签收之后跟我说一声哦～"


def item(hat, count=1, sent=0, signed=0):
    """One item as a worker asked for the items gives it (``platforms.sample_items``)."""
    code, name, sku = hat
    status = "SIGNED" if signed >= count else "SENT" if sent >= count else "WAITING_SEND"
    return {"code": code, "name": name, "sku": sku, "count": count, "sent": sent, "signed": signed, "status": status}


def answer(status="SENT", *, left=(), printed=(), waiting=0, items=None, erps=None, labelled=True, signed=None,
           at=None, cut=None):
    """The bot's own order as a worker answers it: the packages ``left`` (中通, their waybills, left at LEFT or ``at``
    {waybill: send time}), ``printed`` (a label only), ``waiting`` (no waybill yet); ``items`` (a worker the job asked
    for them); ``erps`` {waybill: its ERP order}; ``labelled`` False: a worker from before 2026-11-28; ``cut``: how many
    waybills the worker left out (``ships_cut``)."""
    erps, at = erps or {}, at or {}
    ships = [{"carrier": "中通", "waybill": w, "sent_at": at.get(w, LEFT), **({"erp": [erps[w]]} if w in erps else {})}
             for w in left] + [{"carrier": "中通", "waybill": w, "sent_at": None} for w in printed]
    out = {"status": status, "ships": ships, "packages": len(left) + len(printed) + waiting, "unshipped": waiting,
           "sent_at": None, "signed_at": signed, "reason": ""}
    if labelled:
        out["labelled"] = len(printed)
    if items is not None:
        out["items"] = items
    if cut is not None:
        out["ships_cut"] = cut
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
    assert {k: v for k, v in got.items() if k not in ("items", "ships_cut")} == {
        **base, "ships": [{**base["ships"][0], "erp": ["E1"]}]}
    assert got["ships_cut"] == 0
    assert got["items"] == [
        {"code": BERET[0], "name": BERET[1], "sku": BERET[2], "count": 1, "sent": 1, "signed": 0, "status": "SENT"},
        {"code": BUCKET[0], "name": BUCKET[1], "sku": BUCKET[2], "count": 2, "sent": 0, "signed": 0,
         "status": "WAITING_SEND"}]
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


def test_a_hat_is_named_by_its_type_and_colour_never_by_the_erp_name():
    """Review 2026-12-01 #9: the ERP names are listing titles (a brand word, a long marketing title, model words in Latin
    letters, a price or a stall now and then): she is told the hat's type (the shop's list, the longest that fits) and
    the SKU's colour (both shapes 聚水潭 writes), nothing else; no type word: not named (how many only)."""
    for name, sku, said in (
            ("TESTBRAND 设计款针织冷帽 彩色纽扣堆堆造型帽子", "沙陀 均码", "冷帽 沙陀"),
            ("TESTBRAND 加厚针织渔夫帽 秋冬", "颜色:卡其色;尺码:F(52-60cm)", "渔夫帽 卡其色"),
            ("A7123 贝雷帽 进价38元", "黑色", "贝雷帽 黑色"),
            ("贝雷帽 档口3号", "黑色/M", "贝雷帽 黑色"),
            ("贝雷帽-A7-01", "颜色：酒红色", "贝雷帽 酒红色"),
            ("复古药盒帽无檐圆顶小礼帽", "黑色", "药盒帽 黑色"),           # (two of one length: the first)
            ("TESTBRAND 小礼帽 宴会款", "米白", "小礼帽 米白"),            # (the longest: 小礼帽, not 礼帽)
            ("TESTBRAND 针织帽", "均码", "针织帽"),                        # (no colour: the type alone)
            ("TESTBRAND 冷帽", "F(52-60cm)", "冷帽"),
            ("TESTBRAND 冷帽", "Black/M", "冷帽"),
            ("TESTBRAND 秋冬新款上架", "黑色", ""),                        # (no type word: not named)
            ("围巾", "黑色", ""), ("", "黑色", "")):
        assert parcels.label({"name": name, "sku": sku}) == said, (name, sku)
        for leak in ("TESTBRAND", "进价", "38", "档口", "A7", "设计款"):
            assert leak not in parcels.label({"name": name, "sku": sku})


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


def test_a_waybill_that_changes_under_the_same_erp_order_is_not_told_twice_and_its_waiting_notice_follows(bot, clock):
    """Review 2026-12-01 #8: 聚水潭 gives the first package (ERP order E1) a new waybill.  The package is not told again;
    the new waybill goes into the deal; its notice still waiting is drafted again with the new number (the old one
    out of date), so she is never sent the waybill 聚水潭 no longer has."""
    order = made(bot, clock)
    hats = [item(BERET, sent=1), item(BUCKET, 2)]
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1], waiting=1, items=hats, erps={ZT1: "E1"})))
    [first] = shipping_notices(bot)
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT9], waiting=1, items=hats, erps={ZT9: "E1"})))
    assert bot.prm.store.packet(first["id"])["status"] == "superseded"
    [again] = [p for p in shipping_notices(bot) if p["status"] == "pending"]
    assert again["text"] == FIRST.replace(ZT1, ZT9) and again["meta"]["package"]["batch"] == 1
    assert ZT9 in [s["waybill"] for s in bot.prm.store.shipments(order["deal_id"])]
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT9], waiting=1, items=hats, erps={ZT9: "E1"})))
    assert len(shipping_notices(bot)) == 2                                       # (the same again: nothing more)
    assert sent_out(bot, again) == [(CREATOR, FIRST.replace(ZT1, ZT9))]          # (its own waybill: ZT9)
    done = [item(BERET, sent=1), item(BUCKET, 2, sent=2)]
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT9, ZT2], items=done, erps={ZT9: "E1", ZT2: "E2"})))
    last = max(shipping_notices(bot), key=lambda p: p["id"])
    assert last["text"] == LAST and len(shipping_notices(bot)) == 3
    assert "换了运单号" not in attention(bot, order)


def test_a_waybill_that_changes_after_its_notice_went_out_is_a_note_for_a_person(bot, clock):
    """Review #8: the notice with the old waybill went to her already: a note on the deal, nothing sent to her."""
    order = made(bot, clock)
    hats = [item(BERET, sent=1), item(BUCKET, 2)]
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1], waiting=1, items=hats, erps={ZT1: "E1"})))
    [first] = shipping_notices(bot)
    assert sent_out(bot, first) == [(CREATOR, FIRST)]
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT9], waiting=1, items=hats, erps={ZT9: "E1"})))
    assert len(shipping_notices(bot)) == 1 and len(bot.texts) == 1
    said = attention(bot, order)
    assert f"聚水潭寄样单 {JST_ORDER} 有包裹换了运单号（{ZT1} → 中通 {ZT9}），发给达人的通知里是原来的单号" in said
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT9], waiting=1, items=hats, erps={ZT9: "E1"})))
    assert said == attention(bot, order) and len(shipping_notices(bot)) == 1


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
    every hat is signed for, the deal is marked 已签收 once, the chain and the hello once (its time: now)."""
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
        left = clock.now                                                        # (the third leaves now)
        mac_answers(b, job, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2, ZT3], items=hats(1, 1, 2, (1, 0, 0)),
                                               at={ZT3: left})))
        last = max(shipping_notices(b), key=lambda p: p["id"])
        assert last["text"] == f"老师，最后一批也发出啦～中通 {ZT3}，这批是 2 顶：渔夫帽 米白，帽子都发出了。签收之后跟我说一声哦～"
        d = b.prm.store.deal(order["deal_id"])
        assert d["stage"] == "shipped" and system_jobs(b) == [] and b.prm.store.signed_hello(JST_ORDER) is None
        clock.now = left + 2 * DAY
        round_says(b, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2, ZT3], items=hats(1, 1, 2, (1, 1, 0)),
                                                at={ZT3: left})))
        assert b.prm.store.deal(order["deal_id"])["stage"] == "shipped" and "签收" not in attention(b, order)
        round_says(b, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2, ZT3], items=hats(1, 1, 2, (1, 1, 2)),
                                                at={ZT3: left})))
        d = b.prm.store.deal(order["deal_id"])
        assert d["stage"] == "delivered" and len(system_jobs(b)) == 1
        hello = b.prm.store.signed_hello(JST_ORDER)
        assert hello["state"] == "owed" and hello["signed_at"] == clock.now     # (signed for in full: now)
        assert len(shipping_notices(b)) == 3
        assert asked_in(next_round(b, clock)) == []                             # done: not asked again
        assert len(system_jobs(b)) == 1
    finally:
        b.prm.stop()
        b.relay.stop()


def test_per_hat_signatures_that_never_come_end_by_the_order_after_the_sign_days(bot, clock):
    """Review #4: 聚水潭 may never fill the per-hat signed counts.  No reminder nags for ever: PRM_SAMPLE_SIGN_DAYS after
    the last package left, the order-level 已签收 counts (once; the order is not asked about again)."""
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1], waiting=1, items=[item(BERET, sent=1), item(BUCKET, 2)])))
    left = clock.now
    unsigned = [item(BERET, sent=1), item(BUCKET, 2, sent=2)]                   # (signed counts stay 0)
    round_says(bot, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2], signed=clock.now, items=unsigned,
                                              at={ZT2: left})))
    clock.now = left + 9 * DAY
    round_says(bot, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2], signed=left, items=unsigned, at={ZT2: left})))
    assert bot.prm.store.deal(order["deal_id"])["stage"] == "shipped" and attention(bot, order) == ""
    clock.now = left + 10 * DAY
    round_says(bot, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2], signed=left, items=unsigned, at={ZT2: left})))
    assert bot.prm.store.deal(order["deal_id"])["stage"] == "delivered" and len(system_jobs(bot)) == 1
    assert bot.prm.store.sample_order(JST_ORDER)["done"] == "signed" and asked_in(next_round(bot, clock)) == []


def test_a_person_marking_the_deal_signed_ends_it(bot, clock):
    """Review #4: the person marks the deal 已签收 while 聚水潭's hats are not all signed for: the order is finished for
    this (no note, not asked about again, no second chain)."""
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, two(1)))
    unsigned = [item(BERET, sent=1, signed=1), item(BUCKET, 2, sent=2, signed=0)]
    round_says(bot, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2], signed=clock.now, items=unsigned,
                                              at={ZT2: clock.now})))
    assert bot.prm.store.sample_order(JST_ORDER)["done"] == ""
    assert bot.prm.deal_action("shipment_status", {"deal_id": order["deal_id"], "status": "delivered"})["ok"]
    chain = len(system_jobs(bot))
    for job in system_jobs(bot):                     # (the 专属佣金 step the person's marking started: not this test's)
        bot.relay.store.cancel_if_pending(job["id"])
    round_says(bot, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2], signed=clock.now, items=unsigned,
                                              at={ZT2: clock.now})))
    assert bot.prm.store.sample_order(JST_ORDER)["done"] == "signed" and "签收" not in attention(bot, order)
    assert asked_in(next_round(bot, clock)) == [] and len(system_jobs(bot)) == chain


def test_an_old_worker_signed_before_its_last_package_left_waits_the_sign_days(clock, tmp_path):
    """Review #6: without per-hat states, 聚水潭 said 已签收 (the first package arrived) and the second leaves two hours
    later: the deal is not marked in that round (no 专属佣金, no 签收后问一句) while 「最后一批…」 waits to tell her; the
    order-level 已签收 counts PRM_SAMPLE_SIGN_DAYS after the last package left.  A sign time after the last package left
    counts at once."""
    b = make(clock, tmp_path, prm_signed_hello="on")
    try:
        order = made(b, clock)
        signed = clock.now
        round_says(b, clock, (JST_ORDER, answer("SIGNED", left=[ZT1], waiting=1, signed=signed)))
        assert b.prm.store.deal(order["deal_id"])["stage"] == "shipped" and shipping_notices(b) == []   # (quiet)
        clock.now += 2 * HOUR
        left = clock.now
        round_says(b, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2], signed=signed, at={ZT2: left})))
        [notice] = shipping_notices(b)
        assert notice["text"] == f"老师，最后一批也发出啦～中通 {ZT2}，帽子都发出了。签收之后跟我说一声哦～"
        assert b.prm.store.deal(order["deal_id"])["stage"] == "shipped" and system_jobs(b) == []
        assert b.prm.store.signed_hello(JST_ORDER) is None
        clock.now = left + 10 * DAY
        round_says(b, clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2], signed=signed, at={ZT2: left})))
        assert b.prm.store.deal(order["deal_id"])["stage"] == "delivered" and len(system_jobs(b)) == 1
        assert b.prm.store.signed_hello(JST_ORDER)["state"] == "skipped"        # (聚水潭's sign time: days ago)
    finally:
        b.prm.stop()
        b.relay.stop()
    again = make(Clock(EPOCH), tmp_path / "again", prm_signed_hello="on")
    try:
        order = made(again, again.clock)
        round_says(again, again.clock, (JST_ORDER, answer(left=[ZT1], waiting=1)))
        left = again.clock.now
        round_says(again, again.clock, (JST_ORDER, answer("SIGNED", left=[ZT1, ZT2], signed=left + HOUR,
                                                          at={ZT2: left})))
        assert again.prm.store.deal(order["deal_id"])["stage"] == "delivered" and len(system_jobs(again)) == 1
    finally:
        again.prm.stop()
        again.relay.stop()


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


# ── review 2026-12-01: the nine findings and the smaller four ───────────────────

BILLS = [f"ZT00000002{i:02d}" for i in range(1, 15)]


def many(n_left, of=6, items=True):
    """An order of ``of`` packages, one hat each; the first ``n_left`` left one second apart (earliest first, as the
    worker sorts them), the others have no waybill yet."""
    hats = [item((f"K{i}-BLK-F", f"TESTBRAND 冷帽 款{i}", "黑色"), sent=1 if i < n_left else 0) for i in range(of)]
    return answer(left=BILLS[:n_left], waiting=of - n_left, items=hats if items else None,
                  at={b: LEFT + i for i, b in enumerate(BILLS[:n_left])})


def test_the_worker_carries_twelve_waybills_when_asked_five_as_before_and_says_how_many_it_left_out():
    """Review #1 (HIGH): a real order of this shop had 6 packages; the answer kept 5, earliest sent first, so the newest
    was never told.  Asked for the items, up to 12 on both sides and ``ships_cut`` for the rest; not asked: 5, the answer
    as before byte for byte."""
    def row(n):
        return jst_sample_row(JST_ORDER, "SENT", waybills=[("中通速递", b, f"2026-12-01 {8 + i:02d}:00:00")
                                                           for i, b in enumerate(BILLS[:n])])
    plain = platforms.sample_info(row(6))
    assert [s["waybill"] for s in plain["ships"]] == BILLS[:5] and "ships_cut" not in plain   # (as before)
    asked = platforms.sample_info(row(6), items=True)
    assert [s["waybill"] for s in asked["ships"]] == BILLS[:6] and asked["ships_cut"] == 0
    full = platforms.sample_info(row(14), items=True)
    assert len(full["ships"]) == platforms.MAX_SAMPLE_SHIPS_EACH == 12 and full["ships_cut"] == 2
    wire = {"op": "sample_status", "orders": {JST_ORDER: {k: v for k, v in full.items() if k != "order_no"}}}
    checked = platforms.check_sample_result(json.loads(json.dumps(wire)), [JST_ORDER])["orders"][JST_ORDER]
    assert len(checked["ships"]) == 12 and checked["ships_cut"] == 2
    old = {"op": "sample_status", "orders": {JST_ORDER: {k: v for k, v in full.items()
                                                         if k not in ("order_no", "items", "ships_cut")}}}
    assert len(platforms.check_sample_result(old, [JST_ORDER])["orders"][JST_ORDER]["ships"]) == 5


def test_a_six_package_order_tells_every_package_the_last_saying_all_is_out(bot, clock):
    order = made(bot, clock)
    for n in range(1, 7):
        round_says(bot, clock, (JST_ORDER, many(n)))
    texts = [p["text"] for p in sorted(shipping_notices(bot), key=lambda p: p["id"])]
    assert len(texts) == 6 and BILLS[5] in texts[-1]
    assert texts[-1] == f"老师，最后一批也发出啦～中通 {BILLS[5]}，这批是 1 顶：冷帽 黑色，帽子都发出了。签收之后跟我说一声哦～"
    assert texts[4].startswith("老师，第五批发出啦～")
    assert sorted(s["waybill"] for s in bot.prm.store.shipments(order["deal_id"])) == BILLS[:6]
    assert "没读到" not in attention(bot, order)


def test_waybills_the_answer_could_not_carry_are_a_note_for_a_person(bot, clock):
    """Never a package dropped in silence: more than 12 (the worker says ``ships_cut``), or an old worker's five of more
    packages with a waybill (a guess: 「可能」)."""
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, {**many(12, of=15), "ships_cut": 2}))
    assert ("聚水潭寄样单 YP2610260000001 拆成了 15 个包裹，有 2 个运单号这次没读到（一次最多读 12 个）："
            "这几个包裹系统不会告诉达人，请到聚水潭寄样管理看一下，手动告诉她") in attention(bot, order)


def test_an_old_workers_five_of_more_packages_is_a_note_for_a_person(clock, tmp_path):
    b = make(clock, tmp_path)
    try:
        order = made(b, clock)
        for n in range(1, 7):                                                   # (an old worker: no items, five ships)
            old = many(n, of=7, items=False)
            old["ships"] = old["ships"][:5]
            round_says(b, clock, (JST_ORDER, old))
        assert len(shipping_notices(b)) == 5
        assert ("聚水潭寄样单 YP2610260000001 拆成了 7 个包裹，可能有运单号没读到（Mac 上的 worker 旧，一次只给 5 个）："
                "没读到的包裹系统不会告诉达人，请到聚水潭寄样管理看一下；更新 worker 以后就读得到") in attention(b, order)
    finally:
        b.prm.stop()
        b.relay.stop()


def test_a_hand_made_batch_is_never_told_twice_after_a_stop_between_its_writes(bot, clock):
    """Review #2a: the batch's shipment and notice were written, the row's ``parcels`` not (a restart, any error): the
    next round sees the waybill on her deal and tells nothing again."""
    a_round(bot, clock, {H2: hand(status="WAITING_SEND", waiting=2)})
    a_round(bot, clock, {H2: hand(left=[ZT1], waiting=1, items=[item(BERET, sent=1), item(BUCKET, 2)])})
    store = bot.prm._store
    real, calls = store.update_hand_sample, {"n": 0}

    def stops_once(number, now=None, **fields):                                 # (the bot stops right here, once)
        if "parcels" in fields and ZT2 in (fields["parcels"] or {}).get("bills", []) and not calls["n"]:
            calls["n"] += 1
            raise RuntimeError("stopped between the writes")
        return real(number, now, **fields)

    store.update_hand_sample = stops_once
    both = hand(left=[ZT1, ZT2], items=[item(BERET, sent=1), item(BUCKET, 2, sent=2)])
    a_round(bot, clock, {H2: both})
    a_round(bot, clock, {H2: both})
    assert calls["n"] == 1
    assert [s["waybill"] for s in bot.prm.store.shipments(hand_deal(bot)["id"])].count(ZT2) == 1
    assert len([p for p in hand_notices(bot) if ZT2 in p["text"]]) == 1
    assert ZT2 in json.loads(bot.prm.store.hand_sample(H2)["parcels"])["bills"]


def test_a_later_hand_made_package_a_person_typed_is_not_told_again(bot, clock):
    """Review #2b: she asked, a person typed the second package's waybill on her deal and the console's notice went to
    her: the sync neither adds it again nor drafts 「最后一批…」 for it; the first batch's notice stays."""
    a_round(bot, clock, {H2: hand(status="WAITING_SEND", waiting=2)})
    a_round(bot, clock, {H2: hand(left=[ZT1], waiting=1, items=[item(BERET, sent=1), item(BUCKET, 2)])})
    [first] = hand_notices(bot)
    d = hand_deal(bot)
    assert bot.prm.deal_action("shipment", {"deal_id": d["id"], "carrier": "中通", "waybill": ZT2})["ok"]
    console = max(hand_notices(bot), key=lambda p: p["id"])
    assert bot.prm.store.packet(first["id"])["status"] == "pending"            # (review #5: not put out of date)
    assert sent_out(bot, console) == [(CREATOR, f"老师您好～样品已经寄出啦：中通 {ZT2}。签收之后跟我说一声哦～")]
    a_round(bot, clock, {H2: hand(left=[ZT1, ZT2], items=[item(BERET, sent=1), item(BUCKET, 2, sent=2)])})
    assert [s["waybill"] for s in bot.prm.store.shipments(d["id"])].count(ZT2) == 1
    assert len([p for p in hand_notices(bot) if ZT2 in p["text"]]) == 1
    assert sent_out(bot, bot.prm.store.packet(first["id"])) == [(CREATOR, FIRST)]


def test_a_package_that_left_with_a_hand_typed_one_is_still_told(bot, clock):
    """Review #3: a person typed ZT1; the first read sees ZT1 and ZT2 out (2 of 3): ZT1 counts as told, ZT2 goes into her
    deal with its own notice (after the console's: the second batch), ZT3 later is the last."""
    a_round(bot, clock, {H2: hand(status="WAITING_SEND", waiting=3)})
    d = hand_deal(bot)
    assert bot.prm.deal_action("shipment", {"deal_id": d["id"], "carrier": "中通", "waybill": ZT1})["ok"]
    hats = [item(BERET, sent=1), item(TOP, sent=1), item(BUCKET, 2)]
    a_round(bot, clock, {H2: hand(left=[ZT1, ZT2], waiting=1, items=hats)})
    texts = [p["text"] for p in sorted(hand_notices(bot), key=lambda p: p["id"])]
    assert texts == [f"老师您好～样品已经寄出啦：中通 {ZT1}。签收之后跟我说一声哦～",
                     f"老师，第二批发出啦～中通 {ZT2}，剩下的仓库在安排，分批发出哈"]
    assert sorted(s["waybill"] for s in bot.prm.store.shipments(d["id"])) == [ZT1, ZT2]
    assert len(stage_events(bot, d["id"], "shipped")) == 1
    a_round(bot, clock, {H2: hand(left=[ZT1, ZT2, ZT3], items=[item(BERET, sent=1), item(TOP, sent=1),
                                                               item(BUCKET, 2, sent=2)])})
    last = max(hand_notices(bot), key=lambda p: p["id"])
    assert last["text"] == f"老师，最后一批也发出啦～中通 {ZT3}，这批是 2 顶：渔夫帽 米白，帽子都发出了。签收之后跟我说一声哦～"


def test_the_bots_own_batch_is_never_told_twice_after_a_stop_between_its_writes(bot, clock):
    made(bot, clock)
    round_says(bot, clock, (JST_ORDER, two(1)))
    store = bot.prm._store
    real, calls = store.update_sample_order, {"n": 0}

    def stops_once(number, now=None, **fields):
        each = (fields.get("applied") or {}).get("each") or {}
        if ZT2 in (each.get("bills") or []) and not calls["n"]:
            calls["n"] += 1
            raise RuntimeError("stopped")
        return real(number, now, **fields)

    store.update_sample_order = stops_once
    round_says(bot, clock, (JST_ORDER, two(2)))
    round_says(bot, clock, (JST_ORDER, two(2)))
    assert calls["n"] == 1 and len([p for p in shipping_notices(bot) if ZT2 in p["text"]]) == 1


def test_typing_another_packages_waybill_leaves_the_waiting_batch_notice(bot, clock):
    """Review #5: batch 1's notice waits; a person types package 2's waybill: her first package's notice stays (nothing
    she is owed vanishes), the sync counts package 2 as told (the console's notice)."""
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, two(1)))
    [first] = shipping_notices(bot)
    assert bot.prm.deal_action("shipment", {"deal_id": order["deal_id"], "carrier": "中通", "waybill": ZT2})["ok"]
    round_says(bot, clock, (JST_ORDER, two(2)))
    assert bot.prm.store.packet(first["id"])["status"] == "pending"
    assert [p["text"] for p in sorted(shipping_notices(bot), key=lambda p: p["id"])] == [
        FIRST, f"老师您好～样品已经寄出啦：中通 {ZT2}。签收之后跟我说一声哦～"]
    assert sent_out(bot, first) == [(CREATOR, FIRST)]
    typed = bot.prm.deal_action("shipment", {"deal_id": order["deal_id"], "carrier": "中通", "waybill": ZT1})
    assert typed["ok"] and len(shipping_notices(bot)) == 3                    # (the same package typed: replaced)


def test_a_newer_order_does_not_silence_the_rest_of_one_told_batch_by_batch(bot, clock):
    """Review #7: a 加寄 order came after the first batch was told 「剩下 2 顶仓库在安排」: the old order's last package
    is still told, without touching the deal's stage for the newer order; the newer order's own waybill later goes in
    as ever (the old order's later waybill is not taken for a typed one)."""
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, two(1)))
    made(bot, clock, ORDER2)                                                     # (a 加寄 order verified)
    round_says(bot, clock, (JST_ORDER, two(2)), (ORDER2, answer("WAITING_SEND", waiting=1)))
    texts = [p["text"] for p in sorted(shipping_notices(bot), key=lambda p: p["id"])]
    assert texts == [FIRST, LAST]
    assert "不是这张合作单最新的寄样单" not in attention(bot, order)
    shipped = len(stage_events(bot, order["deal_id"], "shipped"))
    round_says(bot, clock, (ORDER2, answer(left=[ZT3])))
    assert max(shipping_notices(bot), key=lambda p: p["id"])["text"] == \
        f"老师您好～样品已经寄出啦：中通 {ZT3}。签收之后跟我说一声哦～"
    assert "对不上" not in attention(bot, order) and len(stage_events(bot, order["deal_id"], "shipped")) == shipped + 1


def test_off_a_newer_order_leaves_the_older_ones_waybill_as_before(clock, tmp_path):
    b = make(clock, tmp_path, on=False)
    try:
        order = made(b, clock)
        round_says(b, clock, (JST_ORDER, two(1)))
        made(b, clock, ORDER2)
        round_says(b, clock, (JST_ORDER, two(2)), (ORDER2, answer("WAITING_SEND", waiting=1)))
        assert shipping_notices(b) == []
        assert f"聚水潭寄样单 {JST_ORDER} 有了运单号 中通 {ZT1}，但它不是这张合作单最新的寄样单" in attention(b, order)
    finally:
        b.prm.stop()
        b.relay.stop()


def test_an_item_sent_in_part_is_never_named_in_a_batch(bot, clock):
    """The smaller ones: one hat type in two packages (or 聚水潭's count updated in part): that batch says the waybill
    only; nothing is named in the wrong batch."""
    made(bot, clock)
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1], waiting=1, items=[item(BERET, sent=1), item(BUCKET, 2, sent=1)])))
    round_says(bot, clock, (JST_ORDER, answer(left=[ZT1, ZT2], items=[item(BERET, sent=1), item(BUCKET, 2, sent=2)])))
    assert [p["text"] for p in sorted(shipping_notices(bot), key=lambda p: p["id"])] == [
        f"老师，这次的帽子是分批发的，先发出一批（中通 {ZT1}），剩下的仓库在安排哈",
        f"老师，最后一批也发出啦～中通 {ZT2}，帽子都发出了。签收之后跟我说一声哦～"]


def test_a_reply_may_name_an_earlier_batchs_waybill(bot, clock):
    """The smaller ones: a reply the model wrote under shipping_notice (「第一个包裹到哪了」) names the first batch's
    waybill after the second went into the deal: a known one, it goes; a number of no package still does not."""
    order = made(bot, clock)
    round_says(bot, clock, (JST_ORDER, two(1)))
    round_says(bot, clock, (JST_ORDER, two(2)))
    deal = bot.prm.store.deal(order["deal_id"])
    packet_id = bot.prm.store.add_packet(
        deal_id=deal["id"], party_id=deal["party_id"], job_id=990, chat_id=CREATOR, kind="shipping_notice",
        text="老师第一个包裹是中通 ZT0000000011 哦", attachments=[], intent="", slots={}, stage_proposal="",
        needs_attention=False, reason="", status="pending", now=clock.now)
    bad = bot.prm.decide(packet_id, "edit", "老师第一个包裹是中通 ZT0000000077 哦")
    assert bad["ok"] is False and "对不上" in bad["error"]
    assert bot.prm.decide(packet_id, "edit", f"老师第一个包裹是中通 {ZT1}，第二个是 {ZT2} 哦")["ok"]
    before = len(bot.texts)
    bot.prm.send_approved()
    assert bot.texts[before:] == [(CREATOR, f"老师第一个包裹是中通 {ZT1}，第二个是 {ZT2} 哦")]


def test_a_second_hand_made_order_is_not_listed_for_the_first_ones_later_waybills(bot, clock):
    """The smaller ones: her first hand-made order told batch by batch put ZT1 and ZT2 on her deal; a second one (加寄)
    leaving whole is not 「对不上」 for them; the first order's waiting notices stay."""
    a_round(bot, clock, {H2: hand(status="WAITING_SEND", waiting=2)})
    a_round(bot, clock, {H2: hand(left=[ZT1], waiting=1, items=[item(BERET, sent=1), item(BUCKET, 2)])})
    a_round(bot, clock, {H2: hand(left=[ZT1, ZT2], items=[item(BERET, sent=1), item(BUCKET, 2, sent=2)]),
                         H3: hand(status="WAITING_SEND", waiting=1)})
    waiting = [p["id"] for p in hand_notices(bot)]
    a_round(bot, clock, {H2: hand(left=[ZT1, ZT2], items=[item(BERET, sent=1), item(BUCKET, 2, sent=2)]),
                         H3: hand(left=[ZT3])})
    assert bot.prm.store.hand_sample(H3)["state"] == "filled" and lines(bot) == []
    assert max(hand_notices(bot), key=lambda p: p["id"])["text"] == f"老师您好～样品已经寄出啦：中通 {ZT3}。签收之后跟我说一声哦～"
    assert [bot.prm.store.packet(i)["status"] for i in waiting] == ["pending", "pending"]


def test_the_switch_turned_on_over_a_split_line_seen_to_does_not_bring_it_back(clock, tmp_path):
    b = make(clock, tmp_path, on=False)
    try:
        a_round(b, clock, {H2: hand(status="WAITING_SEND", waiting=2)})
        first = hand(left=[ZT1], waiting=1, items=[item(BERET, sent=1), item(BUCKET, 2)])
        a_round(b, clock, {H2: first})
        clock.now += 3 * DAY
        a_round(b, clock, {H2: first})
        assert [x["order_no"] for x in lines(b)] == [H2]
        assert b.prm.hand_sample_seen(H2)["ok"] and lines(b) == []
        b.prm._ship_each = True                                                  # (switched on, restarted)
        a_round(b, clock, {H2: first})
        assert lines(b) == [] and len(hand_notices(b)) == 1                      # (told her, the line stays seen to)
        clock.now += DAY
        a_round(b, clock, {H2: first})
        assert lines(b) == []
    finally:
        b.prm.stop()
        b.relay.stop()


def test_an_old_database_gets_the_parcels_column_once(tmp_path):
    import sqlite3

    path = tmp_path / "prm.db"
    PrmStore(path).close()
    conn = sqlite3.connect(path)
    conn.execute("ALTER TABLE hand_samples DROP COLUMN parcels")                # (a database from before 2026-12-01)
    conn.execute("INSERT INTO hand_samples (order_no, state, created_at, updated_at) VALUES ('YP2611050000009', 'filled',"
                 " 1, 1)")
    conn.commit()
    conn.close()
    store = PrmStore(path)
    row = store.hand_sample("YP2611050000009")
    assert row["parcels"] == "{}" and parcels.state(row["parcels"]) == {}
    store.update_hand_sample("YP2611050000009", 2.0, parcels={"bills": [ZT1]})
    store.close()
    again = PrmStore(path)
    assert parcels.state(again.hand_sample("YP2611050000009")["parcels"])["bills"] == [ZT1]
    again.close()
    columns = [r[1] for r in sqlite3.connect(path).execute("PRAGMA table_info(hand_samples)")]
    assert columns.count("parcels") == 1

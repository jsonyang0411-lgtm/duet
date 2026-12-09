"""微信小店的两个平台动作在机器人这一侧（src/prm/service.py，2026-12-09）：草稿一律等人、「批准并执行」排一次执行、只有
核验成功才发回复；结果不确定的（专属价一直在审核中、定向计划没核实）挡住同一款给她的第二次批准，等运营在平台上核对、
点「我已处理」；核验成功过的同一款不再开；专属佣金和专属价是两件事，互不挡；机器人宣布 ``platforms.WX_FEATURE``。
名字、AppID、商品 ID 都是编的。"""

import pytest

from test_prm import CREATOR, Bot, Clock, draft
from test_prm_platform_flow import approve, block, drafted, mac_runs, record

from platform_fakes import WX_CONFIRM, WX_CREATOR, WX_ITEM, WX_ITEM2, WX_ITEM3
from src.prm import platforms

COMMISSION = {"action": "wx.designated_commission", "item_id": WX_ITEM, "extra_item_ids": [WX_ITEM2],
              "creator_platform_id": WX_CREATOR, "commission_rate": 25}
PRICE = {"action": "wx.exclusive_price", "item_id": WX_ITEM, "creator_platform_id": WX_CREATOR}
FEN = [{"sku_id": "2000000000000001", "fen": 33210}]
COMMISSION_RUN = {"steps": ["plan_add"], "confirm": WX_CONFIRM}


def price_run(*items):
    return {"steps": ["ex_add"], "items": [{"item_id": i, "confirm": WX_CONFIRM, "skus": FEN} for i in items]}


REPLY = "老师，专属价设好啦，复制下面这行到带货助手的商品管理里就能加～\n{带货链接}"
SENT = f"老师，专属价设好啦，复制下面这行到带货助手的商品管理里就能加～\nweixinstore/{WX_ITEM}"


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def bot(clock, tmp_path):
    b = Bot(clock, tmp_path)
    b.prm.register(CREATOR, "小美", "测试达人")
    yield b
    b.prm.stop()
    b.relay.stop()


def test_the_bot_says_it_knows_the_wx_actions(bot):
    assert platforms.WX_FEATURE in bot.relay.features


def test_a_wx_commission_waits_for_a_person_and_its_reply_goes_after_the_write(bot, clock):
    bot.prm.store.set_gate("money", "auto", clock.now)          # even a kind that would go out on its own
    packet = drafted(bot, preview=block(COMMISSION, run=COMMISSION_RUN), reply=REPLY)
    assert packet["status"] == "pending" and packet["tool"] == "wx.designated_commission"
    [shown] = bot.prm.snapshot()["pending"]
    pf = shown["platform"]
    assert pf["can_execute"] and pf["label"] == "微信小店 · 专属佣金（指定带货者的定向计划）"
    assert {"label": "她的视频号带货 ID", "value": WX_CREATOR} in pf["params"]
    job = approve(bot, packet)
    assert '"confirm": "a1b2c3d4e5f6"' in str(job["meta"]).replace("'", '"')       # (the preview's confirm goes along)
    mac_runs(bot, job, record(wx_links=f"weixinstore/{WX_ITEM}\nweixinstore/{WX_ITEM2}"))
    bot.prm.send_approved()
    assert bot.texts == [(CREATOR, REPLY.replace("{带货链接}", f"weixinstore/{WX_ITEM}\nweixinstore/{WX_ITEM2}"))]
    assert bot.prm.store.packet(packet["id"])["status"] == "sent"


def test_an_empty_reply_is_fine_for_a_commission_not_for_a_price(bot):
    commission = drafted(bot, preview=block(COMMISSION, run=COMMISSION_RUN), reply=REPLY)
    mac_runs(bot, approve(bot, commission, ""), record())             # (改了再执行, emptied: nothing goes to her)
    bot.prm.send_approved()
    assert bot.texts == []
    price = drafted(bot, preview=block(PRICE, run=price_run(WX_ITEM)), reply=REPLY)
    out = bot.prm.decide(price["id"], "execute", "")
    assert not out["ok"] and "回复是空的" in out["error"]


def test_a_price_still_under_review_holds_the_same_product_until_it_is_checked(bot):
    first = drafted(bot, preview=block(PRICE, run=price_run(WX_ITEM)), reply=REPLY)
    mac_runs(bot, approve(bot, first), record("ACCEPTED_UNVERIFIED"))
    failed = bot.prm.store.packet(first["id"])
    assert failed["status"] == "failed" and "平台上可能已经开了" in failed["error"] and bot.texts == []
    # the same product for her again: refused until the operator checked it on the platform
    again = drafted(bot, preview=block({**PRICE, "extra_item_ids": [WX_ITEM2]}, run=price_run(WX_ITEM, WX_ITEM2)),
                    reply=REPLY)
    jobs = len(bot.relay.store.list_jobs(100))
    out = bot.prm.decide(again["id"], "execute")
    assert not out["ok"] and "结果不确定" in out["error"] and f"#{first['id']}" in out["error"]
    assert "商品尾号 0001、0002" in out["error"] and len(bot.relay.store.list_jobs(100)) == jobs
    # the operator found it is not there and said so: the second may run
    assert bot.prm.decide(first["id"], "ack")["ok"]
    mac_runs(bot, approve(bot, again), record(wx_links=f"weixinstore/{WX_ITEM}"))
    bot.prm.send_approved()
    assert bot.texts == [(CREATOR, SENT)]


def test_a_verified_write_without_its_links_sends_nothing(bot):
    """{带货链接} with no value (an older worker's record, say): the reply is never sent with the placeholder in it."""
    packet = drafted(bot, preview=block(PRICE, run=price_run(WX_ITEM)), reply=REPLY)
    mac_runs(bot, approve(bot, packet), record())
    bot.prm.send_approved()
    assert bot.texts == [] and "{带货链接}" in bot.prm.store.packet(packet["id"])["error"]


def test_an_uncertain_price_holds_no_other_product(bot):
    first = drafted(bot, preview=block(PRICE, run=price_run(WX_ITEM)), reply=REPLY)
    mac_runs(bot, approve(bot, first), record("ACCEPTED_UNVERIFIED"))
    other = drafted(bot, preview=block({**PRICE, "item_id": WX_ITEM3}, run=price_run(WX_ITEM3)), reply=REPLY)
    assert bot.prm.decide(other["id"], "execute")["ok"]


def test_a_verified_commission_is_never_opened_twice_and_a_price_is_another_thing(bot):
    first = drafted(bot, preview=block(COMMISSION, run=COMMISSION_RUN), reply=REPLY)
    mac_runs(bot, approve(bot, first), record())
    bot.prm.send_approved()
    again = drafted(bot, preview=block({**COMMISSION, "item_id": WX_ITEM2, "extra_item_ids": []}, run=COMMISSION_RUN),
                    reply=REPLY)
    out = bot.prm.decide(again["id"], "execute")
    assert not out["ok"] and "已经在" in out["error"] and "开过了" in out["error"] and WX_ITEM2[-4:] in out["error"]
    price = drafted(bot, preview=block(PRICE, run=price_run(WX_ITEM)), reply=REPLY)
    assert bot.prm.decide(price["id"], "execute")["ok"]

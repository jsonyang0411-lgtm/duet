"""P11 ④: 小红书 hand cards and one truth for the activity's price.

``handcard_make`` takes ``shop`` ("dy" as always, or "xhs": a 24-character 小红书 product of kb/products.json's xhs part,
its 带货口令 in ``token``), and handcards.json's ``promo`` may name the shops it is on (``platforms``) and whether it stacks
on the live discount (``allow_stack_with_live_discount``); the tool's answer says where the activity price comes from, so
that the model never calls the renderer's own 7.65 折 a breach of a floor.  A handcards.json without the new keys makes
exactly the cards it made (tests/test_prm_handcards.py, tests/test_agent_handcards.py run unchanged).  Every id, name and
price is made up; the skill's script is tests/test_prm_handcards.py's fake.
"""

import json
from datetime import date

import pytest

from src.prm import handcards as hc
from test_agent_handcards import DAY, item, world  # noqa: F401  (the fixture)
from test_prm_handcards import ITEM, single_image

XHS = "6ad0000000000000000000b2"
RUNNING = {"text": "大促再减15%实付约{N}", "factor": 0.85, "until": "2099-12-31"}


def xhs_catalogue(world, image=True):
    path = world.business / "kb" / "products.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    data["platforms"]["xhs"]["items"].append(
        {"id": XHS, "title": "ACE7CN 测试小红书贝雷帽 100%羊毛 画家帽", "price": "260.00",
         **({"image_file": f"assets/products/xhs-{XHS}.jpg"} if image else {}),
         "skus": [{"id": "6ad0000000000000000000c1", "name": "黑色/M（56-58cm）", "price": "260.00", "code": "A7269907001A-M"},
                  {"id": "6ad0000000000000000000c2", "name": "驼色/M（56-58cm）", "price": "260.00", "code": "A7269907001B-M"}]})
    path.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    if image:
        single_image(world.business / "assets" / "products" / f"xhs-{XHS}.jpg")


def with_promo(world, **promo):
    (world.settings.home / "handcards.json").write_text(json.dumps({**world.config, "promo": {**RUNNING, **promo}}, ensure_ascii=False),
                                                         encoding="utf-8")


# ── handcards.json: the two new keys, and a file without them as it was ─────────────────────────────────────────────

def config_with(tmp_path, world, **promo):
    path = tmp_path / "hc.json"
    path.write_text(json.dumps({**world.config, "promo": {**RUNNING, **promo}}, ensure_ascii=False), encoding="utf-8")
    return hc.load_config(path)


def test_a_promo_without_the_new_keys_reads_as_it_always_did_and_the_new_keys_are_checked(world, tmp_path):
    cfg, why = config_with(tmp_path, world)
    assert why == "" and set(cfg["promo"]) == {"text", "factor", "until", "from"}            # (the old shape, nothing added)
    cfg, _ = config_with(tmp_path, world, platforms=["xhs", "dy", "xhs"], allow_stack_with_live_discount=False)
    assert cfg["promo"]["platforms"] == ["xhs", "dy"] and cfg["promo"]["stack"] is False
    for bad in ({"platforms": "dy"}, {"platforms": []}, {"platforms": ["tb"]}, {"allow_stack_with_live_discount": "no"}):
        cfg, why = config_with(tmp_path, world, **bad)
        assert cfg is None and "promo.platforms" in why, bad


def test_a_promo_is_on_the_shops_it_names_and_without_names_on_the_douyin_cards_only():
    promo = {**RUNNING}
    assert hc.promo_for(promo, "dy") is promo and hc.promo_for(promo, "xhs") is None and hc.promo_for(None, "dy") is None
    assert hc.promo_for({**promo, "platforms": ["xhs"]}, "dy") is None
    assert hc.promo_for({**promo, "platforms": ["dy", "xhs"]}, "xhs")["factor"] == 0.85
    assert hc.promo_base(0.9, promo) == 0.9 and hc.promo_base(0.9, {**promo, "stack": False}) == 1.0 and hc.promo_base(0.9, None) == 0.9


def test_a_promo_that_does_not_stack_takes_its_factor_off_the_daily_price(world):
    with_promo(world, allow_stack_with_live_discount=False)
    got = world.call(creator="抖音-小美", call="小美", items=[item()], price_mode="final_promo")
    assert not got.error, got.text
    [call] = world.calls()
    p = call["sheet"]["products"][0]
    assert p["daily"] == 315 and p["live"] == 267 == int(315 * 0.85) and call["sheet"]["globals"]["discount"] == 0.85
    assert "日常价 × 0.85（不叠加直播 0.9 折）" in got.text and "按日常价打、不叠加直播折扣" in got.text


def test_the_default_cards_and_a_stacking_promo_are_as_before_and_the_answer_says_the_activity_is_the_approved_one(world):
    with_promo(world)
    got = world.call(creator="抖音-小美", call="小美", items=[item()])
    assert not got.error, got.text
    [call] = world.calls()
    p = call["sheet"]["products"][0]
    assert p["promo"] == "大促再减15%实付约240" and "live" not in p and call["sheet"]["globals"]["discount"] == 0.9
    assert "活动口径：卡上的活动价出自店里配置文件（handcards.json）已批准的当期活动「大促再减15%实付约{N}」" in got.text
    assert "到 12-31" in got.text and "抖店的卡适用" in got.text and "在直播折扣上再打" in got.text
    assert "不要再拿别的折扣底线说它不对" in got.text and "价格口径" not in got.text
    final = world.call(creator="抖音-小美", call="小美", items=[item()], price_mode="final_promo")
    assert "直播价一栏就是活动到手价" in final.text and world.calls()[1]["sheet"]["products"][0]["live"] == 240


def test_a_promo_that_is_over_or_for_other_shops_is_said_so_and_none_at_all_says_nothing(world):
    plain = world.call(creator="抖音-小美", call="小美", items=[item()])                  # (handcards.json has no promo)
    assert not plain.error and "活动口径" not in plain.text
    with_promo(world, until="2020-01-31")
    over = world.call(creator="抖音-小美", call="小美", items=[item()])
    assert not over.error and "今天不在活动期，这批卡没有活动价" in over.text and "promo" not in world.calls()[1]["sheet"]["products"][0]
    with_promo(world, platforms=["xhs"])
    other = world.call(creator="抖音-小美", call="小美", items=[item()])
    assert "只用在小红书的卡上，这批抖店卡没有活动价" in other.text and "promo" not in world.calls()[2]["sheet"]["products"][0]


# ── 小红书 cards ─────────────────────────────────────────────────────────────────────────────────────────────────────

def test_a_xiaohongshu_card_comes_from_the_xhs_part_of_the_catalogue_with_her_token(world):
    xhs_catalogue(world)
    with_promo(world, platforms=["dy", "xhs"])
    got = world.call(creator="小红书-小美", call="小美", shop="xhs", token="ACE7CN小美", items=[item(XHS, "羊毛贝雷帽")])
    assert not got.error, got.text
    [call] = world.calls()
    sheet = call["sheet"]
    assert sheet["platform"] == "xhs" and sheet["globals"]["token"] == "ACE7CN小美"
    p = sheet["products"][0]
    assert p["id"] == XHS and p["daily"] == 260 and p["colors"] == "黑色 / 驼色" and p["promo"] == "大促再减15%实付约198"
    assert "做了 1 张手卡（小美专属，小红书）" in got.text and "小红书的卡适用" in got.text
    assert "这一批有待定" not in got.text and sorted(x.name for x in (world.outbox / f"手卡-{DAY}-1").iterdir()) == ["手卡_01_羊毛贝雷帽.png"]


def test_a_xiaohongshu_card_without_her_token_is_a_red_todo_and_not_sent_as_it_is(world):
    xhs_catalogue(world)
    got = world.call(creator="小美", call="小美", shop="xhs", items=[item(XHS, "羊毛贝雷帽")])
    assert not got.error, got.text
    assert "token" not in world.calls()[0]["sheet"]["globals"]
    assert "带货口令" in got.text and "这一批有待定" in got.text and "活动口径：店里配置文件" not in got.text


def test_the_shop_decides_which_ids_are_taken_and_a_token_is_for_a_xiaohongshu_card_only(world):
    xhs_catalogue(world)
    for args, words in (({"shop": "xhs", "items": [item(ITEM)]}, "要是小红书商品 ID"),
                        ({"items": [item(XHS)]}, "要写 shop: \"xhs\""),
                        ({"shop": "tb", "items": [item(ITEM)]}, "shop 只能写 dy"),
                        ({"token": "ACE7CN小美", "items": [item(ITEM)]}, "只写在小红书的卡上"),
                        ({"shop": "xhs", "token": "口令 有空格", "items": [item(XHS)]}, "token 写她这次的小红书带货口令"),
                        ({"shop": "xhs", "token": "x" * 40, "items": [item(XHS)]}, "token 写她这次的小红书带货口令")):
        got = world.call(creator="小美", **args)
        assert got.error and words in got.text, (args, got.text)
    assert world.calls() == []


def test_a_xiaohongshu_product_without_its_picture_or_outside_the_catalogue_is_the_renderers_problem(world):
    xhs_catalogue(world, image=False)
    got = world.call(creator="小美", shop="xhs", token="ACE7CN小美", items=[item(XHS, "羊毛贝雷帽")])
    assert got.error and f"assets/products/xhs-{XHS}.jpg" in got.text
    missing = world.call(creator="小美", shop="xhs", token="ACE7CN小美", items=[item("6ad00000000000000000ffff", "羊毛贝雷帽")])
    assert missing.error and "不在 kb/products.md 的小红书目录里" in missing.text
    assert hc.catalogue_problem({"items": {}, "shop": "xhs", "synced_at": None}, {"max_catalogue_days": 7}).count("小红书商品") == 1
    assert "抖店商品" in hc.catalogue_problem({"items": {}, "synced_at": None}, {"max_catalogue_days": 7})


def test_the_renderers_old_callers_get_the_douyin_part_as_before(world):
    info = hc.catalog_info(world.business)
    assert "shop" not in info and ITEM in info["items"] and hc.load_catalog(world.business) == info["items"]
    assert XHS not in hc.catalog_info(world.business, "xhs")["items"] and hc.catalog_info(world.business, "xhs")["shop"] == "xhs"
    assert hc.SHEET_PLATFORMS == {"dy": "douyin", "xhs": "xhs"} and isinstance(hc.beijing_today(), date)


@pytest.mark.parametrize("stack, live", [(True, 240), (False, 267)])
def test_the_note_names_the_formula_the_cards_were_priced_by(world, stack, live):
    with_promo(world, **({} if stack else {"allow_stack_with_live_discount": False}))
    got = world.call(creator="抖音-小美", call="小美", items=[item()], price_mode="final_promo")
    assert f"315 → 直播 {live}" in got.text
    assert ("日常价 × 0.9 × 0.85" in got.text) is stack and ("不叠加直播 0.9 折" in got.text) is not stack

"""``handcard_make`` (src/agent/tools/handcard_tools.py): the brand's hand-card PICTURES through the bot's own renderer
(src/prm/handcards.py, loaded by its path), against the fake skill script and the tiny invented catalogue of
tests/test_prm_handcards.py.  What is checked: every number on a card comes from the renderer and the catalogue (the model cannot
supply a price, a size, a stock), the cards come back as pictures (4 at most, the rest by path) in ``outbox/手卡-<date>-<n>/``,
the renderer's own verdict text is passed on (待定, cuts, the catalogue's date), a computer that is not set up says the renderer's own
sentence, and the model's words (names, selling points) cannot carry markup or a phone number.  Names, ids and words are invented.
"""

import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pytest
from PIL import Image

from src.agent import settings as agent_settings
from src.agent import tools as agent_tools
from src.agent.base import Ctx
from src.agent.sendkind import file_entry, sheets_of

from test_agent_reads import make_settings
from test_prm_handcards import FAKE_CARDS, GLOBALS, ITEM, ITEM2, ITEM3, ITEM4, ITEM5, catalog, grid_image, hat_skus, single_image  # noqa: F401

from portable_fs import FILE_MODE

ROOT = Path(__file__).resolve().parents[1]
DAY = time.strftime("%Y%m%d")


def sells(*pairs):
    return [{"head": h, "rest": r} for h, r in pairs] or [{"head": "平顶宽檐", "rest": "，英伦复古"}, {"head": "100%羊毛", "rest": "秋冬保暖"}]


def item(item_id=ITEM, short="测试巴拿马帽", **more):
    return {"item_id": item_id, "short": short, "brand_line": "测试巴拿马帽 · 100%羊毛 · 英伦复古平顶帽",
            "audience": "女性 · 秋冬出游 / 通勤 · 英伦复古风", "sells": sells(), **more}


@pytest.fixture
def world(tmp_path, monkeypatch):
    business = tmp_path / "biz"
    (business / "kb").mkdir(parents=True)
    (business / "assets" / "products").mkdir(parents=True)
    (business / "kb" / "products.json").write_text(json.dumps(catalog(), ensure_ascii=False), encoding="utf-8")
    grid_image(business / "assets" / "products" / f"dy-{ITEM}.jpg")
    for other in (ITEM2, ITEM3, ITEM4, ITEM5):
        single_image(business / "assets" / "products" / f"dy-{other}.jpg")
    script = tmp_path / "make_cards_local.py"
    script.write_text(FAKE_CARDS, encoding="utf-8")
    skus = tmp_path / "skus.json"
    skus.write_text(json.dumps(hat_skus(), ensure_ascii=False), encoding="utf-8")
    log = tmp_path / "cards.jsonl"
    monkeypatch.setenv("FAKE_CARDS_LOG", str(log))
    monkeypatch.delenv("FAKE_CARDS_MODE", raising=False)
    settings = make_settings(tmp_path, {"prm_workspace": str(business)})
    agent_settings.prepare(settings)
    config = {"enabled": True, "script": str(script), "python": sys.executable, "skus": str(skus), "source": "老板模板（测试）",
              "globals": GLOBALS, "caveats": ["运费险是推断的"], "max_catalogue_days": 7, "send_zip": False}
    (settings.home / "handcards.json").write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")

    class World:
        pass
    w = World()
    w.settings, w.business, w.tmp, w.config, w.script = settings, business, tmp_path, config, script
    w.ctx = Ctx(settings=settings, session="s-cards", workspace=settings.workspace)
    w.registry = agent_tools.all_tools(settings)
    w.call = lambda **args: w.registry.call(w.ctx, "handcard_make", args)
    w.calls = lambda: [json.loads(line) for line in log.read_text(encoding="utf-8").splitlines()] if log.exists() else []
    w.outbox = settings.workspace / "outbox"
    return w


def test_the_tool_is_registered_local_with_the_schema_of_the_renderers_request_and_no_price_in_it(world):
    tool = world.registry.get("handcard_make")
    assert tool is not None and tool.kind == "local" and tool.schema["required"] == ["creator", "items"] and tool.schema["additionalProperties"] is False
    props = tool.schema["properties"]["items"]["items"]["properties"]
    assert set(props) == {"item_id", "short", "brand_line", "audience", "sells", "colors", "photo_cell", "cut_bottom", "material"}
    assert not {"price", "daily", "live_price", "stock", "size", "commission", "discount"} & set(props)
    from src.prm import handcards as hc
    assert set(props) <= set(hc.REQUEST_SCHEMA["properties"]["products"]["items"]["properties"])       # (nothing the renderer's request does not know)


def test_the_cards_come_from_the_renderer_and_the_catalogue_and_come_back_as_pictures(world):
    got = world.call(creator="抖音-小美", call="小美", items=[item(photo_cell="左下"), item(ITEM2, "无檐小礼帽", cut_bottom=True)])
    assert not got.error and not got.untrusted
    folder = world.outbox / f"手卡-{DAY}-1"
    assert sorted(p.name for p in folder.iterdir()) == ["手卡_01_测试巴拿马帽.png", "手卡_02_无檐小礼帽.png"]
    assert got.images == [folder / "手卡_01_测试巴拿马帽.png", folder / "手卡_02_无檐小礼帽.png"]
    assert all(Image.open(p).size == (1600, 1200) for p in got.images) and got.images[0].stat().st_mode & 0o777 == FILE_MODE
    for words in ("做好了 2 张手卡，放在 outbox/手卡-%s-1/" % DAY, "前 2 张附在这条回答里给你看", "还没有发给任何人", "propose_wechat_send",
                  "渲染程序的说明：", "做了 2 张手卡（小美专属，抖音）：第 1 款 测试巴拿马帽 315 → 直播 283；第 2 款 无檐小礼帽 269 → 直播 242",
                  "价格按", "同步的商品目录", "库存：卡上一律写「充足」", "沿用了老板模板（测试）的口径：佣金 25%"):
        assert words in got.text, words
    for png in got.images:                                                     # (the send door takes the cards)
        assert file_entry(world.settings.workspace, str(png.relative_to(world.settings.workspace)), sheets_of(world.settings))["size"] > 0
    [call] = world.calls()                                                     # (what the renderer was handed: the model's words, the catalogue's facts)
    sheet = call["sheet"]
    assert sheet["channel"] == "小美专属" and [p["daily"] for p in sheet["products"]] == [315, 269] and {p["stock"] for p in sheet["products"]} == {"充足"}
    assert [p["short"] for p in sheet["products"]] == ["测试巴拿马帽", "无檐小礼帽"] and sheet["products"][0]["sells"][0] == ["平顶宽檐", "，英伦复古"]
    assert sheet["products"][0]["colors"] == "驼色 / 棕咖色" and sheet["products"][0]["size"] == "M 56-58cm" and sheet["globals"]["commission"] == "25%"
    assert "--no-pdf" in call["argv"]


def test_the_model_cannot_supply_a_price_a_size_or_a_stock(world):
    for key, value in (("price", 100), ("daily", 399), ("live_price", 99), ("stock", "100"), ("size", "XL"), ("commission", "30%"), ("discount", 0.5)):
        got = world.call(creator="小美", items=[item(**{key: value})])
        assert got.error and f"不认识的项：{key}" in got.text and "不用写，也不能写" in got.text, key
    assert world.calls() == [] and not world.outbox.joinpath(f"手卡-{DAY}-1").exists()


def test_a_colour_is_only_a_pick_among_the_shops_colours_and_a_wrong_one_is_said_not_written(world):
    got = world.call(creator="小美", items=[item(colors=["驼色", "荧光绿"])])
    assert not got.error
    [call] = world.calls()
    assert call["sheet"]["products"][0]["colors"] == "驼色"                      # (the shop's name for it; the invented colour is not on the card)
    assert "荧光绿" in got.text and "这款没有" in got.text and "荧光绿" not in json.dumps(call["sheet"], ensure_ascii=False)


def test_more_than_four_cards_attach_four_pictures_and_list_the_rest_by_path(world):
    got = world.call(creator="小美", call="小美", items=[item(i, s) for i, s in ((ITEM, "巴拿马帽"), (ITEM2, "小礼帽"), (ITEM3, "遮阳帽"),
                                                                           (ITEM4, "贝雷帽"), (ITEM5, "针织帽"))])
    assert not got.error and len(got.images) == 4 and got.text.count(".png") >= 5
    assert "前 4 张附在这条回答里给你看，其余的用 view_image 按路径看" in got.text
    assert len(list((world.outbox / f"手卡-{DAY}-1").iterdir())) == 5


def test_every_call_gets_a_folder_of_its_own_and_the_renderers_session_stays_where_the_workers_cards_go(world):
    world.call(creator="小美", call="小美", items=[item()])
    world.call(creator="小美", call="小美", items=[item()])
    assert sorted(p.name for p in world.outbox.iterdir()) == [f"手卡-{DAY}-1", f"手卡-{DAY}-2"]
    sessions = list((world.settings.home / "platform" / "handcards").iterdir())
    assert len(sessions) == 2 and all((s / "单子.json").is_file() and (s / "产品图" / "01.jpg").is_file() for s in sessions)


def test_what_the_renderer_cannot_find_stays_a_red_todo_and_is_said_with_a_warning_not_to_send_it_as_it_is(world):
    got = world.call(creator="小美", call="小美", items=[item(ITEM3, "度假遮阳帽")])         # (no material in its title)
    assert not got.error and "待定（卡上红字）：第 1 款 材质" in got.text and "不要原样发出去" in got.text


def test_the_catalogue_problems_and_the_renderers_failures_are_passed_on_and_leave_no_folder(world, monkeypatch):
    got = world.call(creator="小美", items=[item("3000000000000000999", "没有的款")])
    assert got.error and "手卡没做成：第 1 款：商品 3000000000000000999 不在 kb/products.md 的抖店目录里" in got.text
    (world.business / "kb" / "products.json").write_text(json.dumps(catalog(time.time() - 20 * 86400), ensure_ascii=False), encoding="utf-8")
    old = world.call(creator="小美", items=[item()])
    assert old.error and "商品目录太旧（上次同步" in old.text and "请店主先同步目录" in old.text
    (world.business / "kb" / "products.json").write_text(json.dumps(catalog(), ensure_ascii=False), encoding="utf-8")
    monkeypatch.setenv("FAKE_CARDS_MODE", "fail")
    failed = world.call(creator="小美", call="小美", items=[item()])
    assert failed.error and "出图出错了（退出码 1）" in failed.text and "小美" not in failed.text
    monkeypatch.setenv("FAKE_CARDS_MODE", "small")
    small = world.call(creator="小美", call="小美", items=[item()])
    assert small.error and "尺寸不对（800×600）" in small.text
    assert not world.outbox.exists() or list(world.outbox.iterdir()) == []


def test_a_computer_that_is_not_set_up_says_the_renderers_own_sentence(world):
    (world.settings.home / "handcards.json").unlink()
    got = world.call(creator="小美", items=[item()])
    assert got.error and "这台电脑没有设好直播手卡，做不了：" in got.text and "handcards.json" in got.text and "不要自己去配" in got.text
    config = {**world.config, "script": str(world.tmp / "没有这个脚本.py")}
    (world.settings.home / "handcards.json").write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
    missing = world.call(creator="小美", items=[item()])
    assert missing.error and "找不到手卡脚本" in missing.text
    (world.settings.home / "handcards.json").write_text(json.dumps({**world.config, "enabled": False}), encoding="utf-8")
    assert "enabled 不是 true" in world.call(creator="小美", items=[item()]).text
    (world.settings.home / "handcards.json").write_text("{not json", encoding="utf-8")
    assert "读不了" in world.call(creator="小美", items=[item()]).text
    assert world.calls() == []


def test_without_a_business_folder_the_tool_says_what_is_missing(world):
    world.settings.config.pop("prm_workspace")
    got = world.call(creator="小美", items=[item()])
    assert got.error and "prm_workspace" in got.text and world.calls() == []
    world.settings.config["prm_workspace"] = str(world.tmp / "没有这个文件夹")
    assert "prm_workspace" in world.call(creator="小美", items=[item()]).text


def test_the_arguments_are_checked_before_the_renderer_runs(world):
    long_name = item(short="复古西部巴拿马帽")
    bad = [({"creator": "", "items": [item()]}, "creator 写达人的名字"), ({"creator": "小美"}, "items 写成列表"), ({"creator": "小美", "items": []}, "items 写成列表"),
           ({"creator": "小美", "items": [item()] * 10}, "1 到 9 款"), ({"creator": "小美", "items": ["x"]}, "要是一个对象"),
           ({"creator": "小美", "items": [long_name]}, "最多 6 个字"), ({"creator": "小美", "items": [item(short="")]}, "不能是空的"),
           ({"creator": "小美", "items": [item("abc")]}, "抖店商品 ID"), ({"creator": "小美", "items": [item(sells=[])]}, "sells 写成列表"),
           ({"creator": "小美", "items": [item(sells=[{"rest": "x"}])]}, "sells 第 1 条写成"), ({"creator": "小美", "items": [item(photo_cell="中间")]}, "photo_cell 只能是"),
           ({"creator": "小美", "items": [item(cut_bottom="是")]}, "cut_bottom 写 true"), ({"creator": "小美", "items": [item(colors="黑")]}, "colors 写成列表"),
           ({"creator": "小美", "items": [item()], "call": "称" * 17}, "call 太长"), ({"creator": "小美", "items": [item()], "x": 1}, "不认识的参数：x"),
           ({"creator": "小美", "items": [item(brand_line="a" * 81)]}, "brand_line 太长")]
    for args, words in bad:
        got = world.call(**args)
        assert got.error and words in got.text, (args, got.text)
    assert world.calls() == []


@pytest.mark.parametrize("field, value, words", [
    ("brand_line", "<script>alert(1)</script>", "< >"), ("audience", "女性 <b>x</b>", "< >"), ("short", "帽<子", "< >"),
    ("audience", "联系 13800138000", "手机号"), ("brand_line", "〈手机1〉", "手机号"), ("audience", "女性\x07", "控制字符"),
    ("brand_line", "a‮b", "控制字符"),
])
def test_the_words_of_a_card_carry_no_markup_no_phone_number_and_no_control_character(world, field, value, words):
    got = world.call(creator="小美", items=[item(**{field: value})])
    assert got.error and words in got.text and world.calls() == []
    sells_bad = world.call(creator="小美", items=[item(sells=[{"head": "好", "rest": "<img src=x>"}])])
    assert sells_bad.error and "< >" in sells_bad.text


@pytest.mark.parametrize("number", ["13800138000", "+86 138 0013 8000", "138\n0013\n8000", "138*0013*8000", "壹叁捌零零壹叁捌零零零", "86-13800138000"])
def test_a_phone_number_in_any_form_is_refused_in_every_word_of_a_card_the_creators_name_and_the_call_included(world, number):
    """Review N3 (p_hand2.py): ``creator`` was never read for a number, and it is what a 「抖音-名字」 remark's 「…专属」 line is built from."""
    for args in ({"creator": "小美" + number, "items": [item()]}, {"creator": "小美", "call": number, "items": [item()]},
                 {"creator": "小美", "items": [item(audience="女性 " + number)]}, {"creator": "小美", "items": [item(material=number)]},
                 {"creator": "小美", "items": [item(colors=[number])]}, {"creator": "小美", "items": [item(sells=[{"head": "好", "rest": number}])]}):
        got = world.call(**args)
        assert got.error and "手机号" in got.text, (args, got.text)
    assert world.calls() == []


CLAIMS = ["全网最低 99 元", "佣金 40%", "库存仅剩 3 顶", "买一送一", "包邮", "免费送", "限时 ¥59", "￥59", "$5", "秒杀", "返现 20 元", "现货 12 件", "九折", "9.5折",
          "优惠 3 个点", "立减 30%", "赠品一顶", "赠送围巾", "送你一顶", "送您围巾", "满减", "优惠券", "199元", "８折"]
FINE = ["平顶宽檐，英伦复古", "100%羊毛", "测试巴拿马帽 · 100%羊毛 · 英伦复古平顶帽", "女性 · 秋冬出游 / 通勤 · 英伦复古风", "55 % 棉", "可折叠收纳", "送礼佳品",
        "配送范围广", "发送", "元气满满", "秋冬保暖"]


@pytest.mark.parametrize("claim", CLAIMS)
def test_a_price_a_discount_a_stock_a_commission_or_a_perk_in_the_models_free_text_is_refused_with_the_word_named(world, claim):
    """Review N6 (p_hand.py): the renderer derives every number of a card, but the model's own words (brand line, audience, selling
    points, material, short name, call) went through unchecked, so an invented 「佣金 40%」 or 「¥59」 could be printed on the card."""
    for args in ({"creator": "小美", "items": [item(brand_line="款式 " + claim)]}, {"creator": "小美", "items": [item(audience="女性 " + claim)]},
                 {"creator": "小美", "items": [item(sells=[{"head": claim, "rest": "秋冬保暖"}])]},
                 {"creator": "小美", "items": [item(sells=[{"head": "平顶宽檐", "rest": "，" + claim}])]},
                 {"creator": "小美", "items": [item(material="羊毛" + claim)]}):
        got = world.call(**args)
        assert got.error and "是程序按商品目录和店里的规矩写在卡上的，不是你写的话" in got.text and "里有「" in got.text, (args, got.text)
    assert world.calls() == []


@pytest.mark.parametrize("claim", ["包邮", "秒杀", "¥59", "九折", "买一送", "免费", "最低价"])
def test_the_short_name_and_the_call_are_read_for_a_claim_too(world, claim):
    for args in ({"creator": "小美", "items": [item(short="帽" + claim[:3])]}, {"creator": "小美", "call": "小美" + claim, "items": [item()]}):
        got = world.call(**args)
        assert got.error and "不是你写的话" in got.text, (args, got.text)
    assert world.calls() == []


@pytest.mark.parametrize("fine", FINE)
def test_the_words_about_the_hat_itself_are_not_refused(world, fine):
    got = world.call(creator="小美", items=[item(brand_line=fine, audience="女性", sells=[{"head": "平顶宽檐", "rest": "，" + fine}])])
    assert not got.error, (fine, got.text)


def test_system_python_loads_the_renderer_by_its_path_and_checks_a_request(tmp_path):
    # macOS exercises the 3.9 floor. Windows uses the interpreter under test.
    python = sys.executable if os.name == "nt" else "/usr/bin/python3"
    if not os.path.isfile(python):
        pytest.skip("no system python")
    home = tmp_path / "home39"
    home.mkdir()
    (home / "config.json").write_text("{}", encoding="utf-8")
    code = ("import json, sys\n"
            "sys.path.insert(0, %r)\n"
            "from src.agent import settings\n"
            "from src.agent.tools import handcard_tools as t\n"
            "hc = t._module()\n"
            "request = t._request(hc, [{'item_id': '3000000000000000901', 'short': '西部巴拿马帽', 'brand_line': 'a', 'audience': 'b',\n"
            "                           'sells': [{'head': 'h', 'rest': 'r'}], 'colors': ['黑'], 'photo_cell': '左上'}], '小美')\n"
            "report = hc.config_report(settings.home() / hc.CONFIG_FILE)\n"
            "print(json.dumps({'request': request, 'state': report['state']}, ensure_ascii=False))\n" % str(ROOT))
    done = subprocess.run([python, "-X", "utf8", "-c", code], capture_output=True, text=True, cwd=str(tmp_path),
                          env={**os.environ, "CLAUDE_RELAY_HOME": str(home)}, timeout=120)
    assert done.returncode == 0, done.stderr
    out = json.loads(done.stdout.splitlines()[-1])
    assert out["state"] == "missing" and out["request"]["call"] == "小美" and out["request"]["products"][0]["photo_cell"] == "左上"

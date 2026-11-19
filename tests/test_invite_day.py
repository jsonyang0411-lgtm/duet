"""tools/creator_invite/invite.py ``day`` and the pick rules it uses (``pick_day``), offline against the fake ``node`` of
tests/test_creator_invite.py.

Every name, 抖音号, shop id and brand here is made up.  Nothing reaches a platform, a browser or ~/.claude-relay: the
ledger, the plans, the day's files and the platform CLI lock live in tmp_path.
"""

import json
import os
import stat
from datetime import timedelta
from pathlib import Path

import pytest

from test_creator_invite import NOW, env, row, scenario  # noqa: F401
from test_creator_invite import tool

PICKS = tool.load_picks(None)


def pc(aweme, **over):
    """A creator of a plan (the fields plan writes) that the default pick rules send."""
    c = {"aweme_id": aweme, "nickname": f"测试达人{aweme[-3:]}", "level": 3, "fans": 120000, "avg_price": 300.0, "source": "抖音",
         "female_share": 90.0, "category_goods": "服饰内衣", "sales30d": "25万~50万", "flags": [], "fans_price": "200-500元",
         "fans_crowd": "资深中产", "channel": "直播", "brand_top": "某某牌", "brand_top_share": 20.0, "category": "mid"}
    c.update(over)
    return c


def plan_of(pid, *creators, at=NOW):
    return {"kind": "creator-invite-plan", "version": 1, "plan_id": pid, "created_at": at.isoformat(timespec="seconds"),
            "creators": list(creators), "spare": [], "excluded": []}


def decide(c, portraits=None, **picks):
    return tool.decide(c, {**PICKS, **picks}, portraits or {})


# ── make_only's rules, one each ─────────────────────────────────────────────

@pytest.mark.parametrize("over, portraits, why", [
    ({"flags": ["帽子占比 60%：可能自己做帽子，发之前看一眼她的橱窗"]}, None, "像自己做帽子"),
    ({"brand_top_share": None}, {"brandTop": [{"name": "牌甲", "ratio": 0.6}], "secondCategoryTop": [{"name": "帽子配饰", "ratio": 0.9}]},
     "一个牌子而且主卖配饰/箱包"),
    ({"brand_top_share": None}, {"brandTop": [{"name": "牌甲", "ratio": 0.6}], "secondCategoryTop": [{"name": "美妆护肤", "ratio": 0.9}]},
     "一个牌子而且主卖的不是服装"),
    ({"brand_top_share": 60.0, "category_goods": "美妆/服饰内衣"}, None, "一个牌子而且主卖的不是服装"),
    ({"category_goods": "珠宝文玩"}, None, "不卖服饰"),
    ({"nickname": "某某女鞋馆"}, None, "名字像专卖鞋/珠宝"),
    ({"nickname": "SHOES 测试"}, None, "名字像专卖鞋/珠宝"),
    ({"level": 1}, None, "LV1-"),
    ({"level": 2, "avg_price": 199.0}, None, "LV2件单价<200"),
    ({"level": 2, "avg_price": None}, None, "LV2件单价<200"),
    ({"level": 2, "avg_price": 250.0, "sales30d": "25万~50万"}, None, "LV2月销不到50万"),
    ({"fans": 9999}, None, "粉丝<1万"),
    ({"fans": 20000, "sales30d": "无数据"}, None, "粉丝1-3万没有月销数据"),
    ({"level": 4, "fans_crowd": "Z世代"}, None, "人群"),
    ({"female_share": 79.9}, None, "女粉<80%"),
    ({"avg_price": 149.0}, None, "件单价<150"),
    ({"source": "聚水潭", "avg_price": 250.0, "fans": 400000}, None, "聚水潭件单价≥250"),
    ({"source": "聚水潭", "avg_price": 200.0, "fans": 299999}, None, "聚水潭粉丝<30万"),
], ids=["own-hats", "one-brand-accessories", "one-brand-not-clothing", "one-brand-not-clothing-by-goods", "no-clothing",
        "shoe-name", "shoe-name-latin", "lv1", "lv2-cheap", "lv2-price-unknown", "lv2-small-sales", "fans-under-10k",
        "fans-10-30k-no-sales", "crowd", "female", "price", "jst-price", "jst-fans"])
def test_each_rule_of_make_only_keeps_her_out_with_its_reason(over, portraits, why):
    c = pc("dy_rule01", **over)
    assert tool.why_out(c, PICKS, {"dy_rule01": portraits} if portraits else {}) == why
    assert decide(c, {"dy_rule01": portraits} if portraits else None) == ("out", "make_only", why)


def test_what_make_only_lets_through_is_sent():
    assert tool.why_out(pc("dy_ok0001"), PICKS, {}) == "" and decide(pc("dy_ok0001")) == ("send", "", "")
    # the edges that pass: 件单价 150, 女粉 80 %, LV2 with 200 and 50 万, one brand under 50 %, a hat-selling one
    for over in ({"avg_price": 150.0}, {"female_share": 80.0}, {"level": 2, "avg_price": 200.0, "sales30d": "50万~75万"},
                 {"brand_top_share": 49.9, "category_goods": "美妆/服饰内衣"}, {"fans": 10000, "sales30d": "1万~2.5万"},
                 {"level": 3, "fans_crowd": "Z世代"}, {"source": "聚水潭", "avg_price": 249.0, "fans": 300000}, {"avg_price": None}):
        assert tool.why_out(pc("dy_ok0002", **over), PICKS, {}) == "", over
    assert tool.why_out(pc("dy_ok0003", brand_top_share=60.0, category_goods="服饰内衣/鞋靴箱包"), PICKS, {}) == "", \
        "one main brand, clothing: kept (the operator 2026-11-13)"


def test_the_score_the_late_ones_and_the_groups_are_make_onlys():
    assert tool.pick_score(pc("dy_s1")) == 1 + 2 + 1 + 1 + 1, "200-500 band, 资深中产, live, 10-100 万 fans, 200-400 a piece"
    assert tool.pick_score(pc("dy_s2", fans_price="500元以上", fans_crowd="都市银发", channel="视频", fans=50000, avg_price=450.0,
                              category_goods="服饰内衣/配饰")) == 2 + 1 + 0 + 0 + 1 + 0
    assert [tool.is_late(pc("x", **o), PICKS) for o in ({"fans": 1000000}, {"level": 5}, {"avg_price": 600.0}, {"level": 6},
                                                         {"fans": 999999, "avg_price": 599.0})] == [True, True, True, False, False]
    assert [tool.pick_group(pc("x", **o)) for o in ({"level": 2}, {"source": "聚水潭"}, {"level": 3}, {"level": 4},
                                                    {"level": 4, "source": "两边都有"})] == ["lv2", "jst", "lv3", "dy", "dy"]


# ── the rules read by eye on 2026-11-19 (proposals) ─────────────────────────

def test_a_her_own_label_is_out_when_brand_and_name_share_a_word():
    assert decide(pc("dy_own001", nickname="小鹿穿搭日记", brand_top="小鹿家", brand_top_share=45.0)) == (
        "out", "own_label", "她自己的牌子：卖得最多的「小鹿家」占 45%，和她的名字都有「小鹿」")
    assert decide(pc("dy_own002", nickname="mia的衣橱", brand_top="ＭＩＡ STUDIO", brand_top_share=41.0))[1] == "own_label", \
        "case and full width folded"
    assert decide(pc("dy_own003", nickname="小鹿穿搭日记", brand_top="小鹿家", brand_top_share=39.9))[0] == "send", "under 40 %"
    assert decide(pc("dy_own004", nickname="ab的衣橱", brand_top="AB牌", brand_top_share=60.0))[0] == "send", "two letters: no word"
    assert decide(pc("dy_own005", nickname="小雨", brand_top="小鹿家", brand_top_share=60.0))[0] == "send", "one character: no word"
    assert decide(pc("dy_own006", nickname="Luna0921", brand_top="luna", brand_top_share=40.0))[1] == "own_label"
    assert decide(pc("dy_own007", nickname="小鹿穿搭日记", brand_top="小鹿家", brand_top_share=45.0), own_label_min=0)[0] == "send", \
        "0 = the rule is off"


def test_b_one_brand_at_90_percent_is_out_whatever_its_name():
    assert decide(pc("dy_one001", brand_top="某某牌", brand_top_share=90.0)) == (
        "out", "single_brand_out", "近 30 天 90% 是同一个牌子（某某牌）：只带一个牌子")
    assert decide(pc("dy_one002", brand_top="某某牌", brand_top_share=89.9))[0] == "send"
    assert decide(pc("dy_one003", brand_top="某某牌", brand_top_share=95.0), single_brand_out=0)[0] == "send"


def test_c_company_accounts_are_out_studios_are_wanted():
    assert decide(pc("dy_co0001", nickname="某某服饰商贸")) == ("out", "company", "像公司号（名字里有「商贸」）")
    assert decide(pc("dy_co0002", nickname="某某贸易有限公司"))[1] == "company"
    for name in ("某某工作室", "Lily Studio", "主理人阿某", "某某私服"):
        assert decide(pc("dy_co0003", nickname=name))[0] == "send", name
    assert decide(pc("dy_co0004", nickname="某某商行"), company_words="")[0] == "send"


def test_d_a_brand_nobody_knows_is_held_and_said_so_after_the_second_look():
    c = pc("dy_unk001", brand_top=None, brand_top_share=None, flags=["品牌集中度不知道"])
    assert decide(c) == ("held", "brand_unknown", "品牌集中度不知道：稍后再问一次百应")
    assert tool.decide(c, PICKS, {}, asked_again={"dy_unk001"}) == (
        "held", "brand_unknown", "品牌集中度问了两次都不知道（百应没给品牌列表）：要人看")
    found = {"dy_unk001": {"found": True, "brandTop": [{"name": "某某牌", "ratio": 0.2}, {"name": "其他", "ratio": 0.8}]}}
    assert decide(c, found)[0] == "send", "the second look found it: decided by the rules"
    assert decide(c, {"dy_unk001": {"found": True, "brandTop": [{"name": "其他", "ratio": 1.0}]}})[0] == "held", "only 其他: unknown"
    assert decide(c, hold_brand_unknown=False)[0] == "send"


def test_e_the_lv2_group_is_never_sent_by_itself():
    c = pc("dy_lv2001", level=2, avg_price=260.0, sales30d="50万~75万")
    assert decide(c) == ("held", "lv2", "LV2：不单独发，要人定")
    assert decide(c, hold_lv2=False) == ("send", "", "")


def test_f_the_late_ones_go_after_every_send_and_earlier_plans_come_first():
    old = plan_of("P20261118-1000-aaaa", pc("dy_o_late", fans=1500000), pc("dy_o_lv3"), pc("dy_o_lv4", level=4, avg_price=320.0),
                  pc("dy_both", nickname="两份清单都有"), at=NOW - timedelta(days=1))
    new = plan_of("P20261119-0930-bbbb", pc("dy_n_lv3_low", fans=50000, fans_crowd=None), pc("dy_n_lv3_high", fans_price="500元以上"),
                  pc("dy_n_lv5", level=5), pc("dy_both", nickname="新的那份"), pc("dy_n_jst", source="聚水潭", fans=400000, avg_price=200.0),
                  pc("dy_n_lv4", level=4))
    picked = tool.pick_day([old, new], {"dy_sent"}, PICKS, {})
    assert picked["order"] == ["dy_o_lv4", "dy_o_lv3", "dy_both", "dy_n_lv4", "dy_n_lv3_high", "dy_n_lv3_low", "dy_n_jst",
                               "dy_o_late", "dy_n_lv5"]
    d = picked["decisions"]
    assert d["dy_both"]["plan_id"] == "P20261118-1000-aaaa" and d["dy_both"]["nickname"] == "两份清单都有", "the earlier plan's row"
    assert (d["dy_o_late"]["decision"], d["dy_n_lv5"]["decision"]) == ("late", "late")
    assert [r for r in picked["order"] if d[r]["decision"] != "send"] == ["dy_o_late", "dy_n_lv5"]
    assert tool.pick_day([new], set(), {**PICKS, "late_last": False}, {})["order"].index("dy_n_lv5") < 5


def test_the_ledger_drop_ids_and_force_ids():
    plan = plan_of("P20261119-0930-cccc", pc("dy_sent01"), pc("dy_drop01"), pc("dy_force1", avg_price=99.0), pc("dy_both01"))
    picked = tool.pick_day([plan], {"dy_sent01"}, {**PICKS, "force_ids": ["dy_force1", "dy_both01"]}, {},
                           drop_ids={"dy_drop01", "dy_both01"})
    d = picked["decisions"]
    assert (d["dy_sent01"]["decision"], d["dy_sent01"]["rule"]) == ("out", "ledger"), "never again: out, sent or not known"
    assert (d["dy_drop01"]["decision"], d["dy_drop01"]["why"]) == ("out", "手动排除（rules.drop_ids）")
    assert (d["dy_force1"]["decision"], d["dy_force1"]["rule"]) == ("send", "force_ids"), "a person's word beats the rules"
    assert d["dy_both01"]["decision"] == "out", "keeping out beats forcing"
    assert picked["order"] == ["dy_force1"]


def test_the_picks_block_is_checked():
    assert tool.load_picks({"_说明": "x", "price_min": 200})["price_min"] == 200.0
    for bad, word in (({"pricemin": 1}, "picks 里没有这几项"), ({"sells_other": "("}, "不是正则表达式"), ({"force_ids": ["bad id!"]}, "force_ids"),
                      ({"hold_lv2": "yes"}, "true 或 false"), ({"female_min": 101}, "female_min"), ([], "要是一个对象")):
        with pytest.raises(tool.ToolError) as e:
            tool.load_picks(bad)
        assert word in str(e.value) and e.value.exit_code == tool.EXIT_USAGE


# ── R4: the brand concentration asked once more ──────────────────────────────

def portrait(top, ratio):
    return {"topBrand": {"name": top, "ratio": ratio}, "brandTop": [{"name": top, "ratio": ratio}, {"name": "其他", "ratio": 1 - ratio}],
            "secondCategoryTop": [{"name": "女装服装", "ratio": 0.8}]}


def test_the_brands_nobody_knew_are_asked_once_more_twenty_at_a_time_and_kept(env):  # noqa: F811
    ids = [f"dy_br{i:03d}" for i in range(23)]
    env.scenario(scenario(portrait={ids[0]: portrait("某某牌", 0.3), ids[21]: portrait("小鹿家", 0.95)}))
    cfg = tool.load_config(env.write_config())
    clis = tool.Clis(cfg, env.tmp / "work", stamp=env.tmp / "last-request")
    path = tool.portraits_path(cfg)
    assert path == env.tmp / "home" / "portraits" / "portraits.json"
    done = tool.recheck_brands(cfg, clis, ids, path)
    calls = [c["args"] for c in env.calls()]
    assert [len([a for a in c if a.startswith("--aweme-id=")]) for c in calls] == [20, 3], "two calls: 20 and 3"
    assert all(c[:2] == ["buyin", "author-portrait"] and "--no-open" in c and not any("--execute" in a for a in c) for c in calls)
    assert all(c["wrapper"] == "paced-dy.mjs" for c in env.calls()), "through the pacing wrapper"
    assert done["found"] == [ids[0], ids[21]] and done["calls"] == 2 and done["why"] == ""
    store = tool.load_portraits(path)
    assert set(store) == {ids[0], ids[21]} and stat.S_IMODE(os.stat(path).st_mode) == 0o600
    c = pc(ids[21], nickname="小鹿穿搭", brand_top=None, brand_top_share=None)
    assert tool.decide(c, PICKS, store, asked_again=set(ids))[1] == "single_brand_out", "decided now by what was found"
    assert tool.decide(pc(ids[5], brand_top=None, brand_top_share=None), PICKS, store, asked_again=set(ids))[2].startswith("品牌集中度问了两次")
    tool.save_portraits(path, {"dy_br999": portrait("某牌", 0.1)})
    assert set(tool.load_portraits(path)) == {ids[0], ids[21], "dy_br999"}, "merged, never replaced"


def test_a_rate_limit_or_an_old_cli_ends_the_second_look_and_a_lost_login_stops(env):  # noqa: F811
    ids = [f"dy_rl{i:03d}" for i in range(25)]
    cfg = tool.load_config(env.write_config())
    clis = tool.Clis(cfg, env.tmp / "work", stamp=env.tmp / "last-request")
    env.scenario(scenario(portrait={}, exits={"portrait": 76}))
    done = tool.recheck_brands(cfg, clis, ids, tool.portraits_path(cfg))
    assert done["calls"] == 1 and done["found"] == [] and "限流" in done["why"]
    env.scenario(scenario())                                    # no author-portrait at all (an older douyin-engineering)
    assert "buyin author-portrait" in tool.recheck_brands(cfg, clis, ids, tool.portraits_path(cfg))["why"]
    env.scenario(scenario(portrait={}, exits={"portrait": 77}))
    with pytest.raises(tool.StopRun):
        tool.recheck_brands(cfg, clis, ids, tool.portraits_path(cfg))

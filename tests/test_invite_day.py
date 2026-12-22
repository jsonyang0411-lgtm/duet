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

@pytest.mark.parametrize("nickname, brand", [
    ("林知夏Summer", "林知夏"), ("Zuvo真", "ZUVO"), ("杭州VELTA", "VELTA"), ("K9 MODA｜阿桃", "K 9 MODA"),
    ("QWEX小屋的mini阿福", "QWEX"), ("小鹿穿搭日记", "小鹿家"), ("mia的衣橱", "ＭＩＡ STUDIO"),
], ids=["cjk", "latin-run", "after-cjk", "spaces-and-separators", "latin-then-cjk", "generic-word", "full-width"])
def test_a_her_own_label_when_turned_on_is_her_brands_whole_name_in_her_nickname(nickname, brand):
    """Finding 10 (review 2026-11-19), made strict; off by default (the operator, 2026-11-19: an own clothing label is
    an ordinary candidate)."""
    c = pc("dy_own001", nickname=nickname, brand_top=brand, brand_top_share=45.0)
    assert decide(c) == ("send", "", ""), "off by default: own_label_min 0"
    assert decide(c, own_label_min=40)[:2] == ("out", "own_label")
    assert decide(c, own_label_min=46)[0] == "send", "under the share"


@pytest.mark.parametrize("nickname, brand", [
    ("Michelle的穿搭", "ELLE"), ("Jessica日常", "Vanessa Bruno"), ("Yolanda衣橱", "E·LAND"), ("江南小美", "江南布衣"),
    ("上海阿姨穿搭", "上海滩"), ("小美1999", "1999"), ("Caroline", "LIN STUDIO"), ("ab的衣橱", "AB"), ("小雨", "小鹿家"),
], ids=["part-of-a-latin-word", "other-name", "part-of-a-word", "two-shared-cjk", "place-name", "digits-only",
        "generic-stripped-part-of-a-word", "two-letters", "one-character"])
def test_a_no_own_label_for_a_part_of_a_word_a_shared_place_name_or_a_bare_number(nickname, brand):
    c = pc("dy_own002", nickname=nickname, brand_top=brand, brand_top_share=60.0)
    assert decide(c, own_label_min=40)[0] == "send", (nickname, brand)


def test_a_the_match_itself():
    g = PICKS["own_label_generic"]
    assert tool.own_label_match("小鹿家", "小鹿穿搭日记", g) == "小鹿", "家 is a generic word"
    assert tool.own_label_match("K 9 MODA", "K9 MODA｜阿桃", g) == "k9moda"
    assert tool.own_label_match("ELLE", "elle的衣橱 michelle", g) == "elle", "a whole run anywhere in the nickname counts"
    assert tool.own_label_match("ELLE", "Michelle的穿搭", g) == ""
    assert tool.own_label_match("", "小鹿穿搭", g) == "" and tool.own_label_match("2024", "2024穿搭", g) == ""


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
    with pytest.raises(tool.ToolError):                      # (finding 11: late ones always go last; no switch)
        tool.load_picks({"late_last": False})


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


# ── the day run ─────────────────────────────────────────────────────────────

import subprocess  # noqa: E402
from datetime import datetime  # noqa: E402

from test_creator_invite import BJT, SQUARE  # noqa: E402

DAY = datetime(2026, 11, 19, 9, 0, tzinfo=BJT)              # a Thursday


class Clock:
    """The day run's clock: it moves only when the run sleeps."""

    def __init__(self, at):
        self.now, self.slept = at, []

    def __call__(self):
        return self.now

    def sleep(self, seconds):
        self.slept.append(seconds)
        self.now += timedelta(seconds=seconds)


def ids(n, prefix="dy_d"):
    return [f"{prefix}{i:03d}" for i in range(n)]


def day_scenario(names, *, unknown=(), **over):
    """The 抖音 route only (聚水潭's own search finds nobody): every one of ``names`` passes the plan and the picks,
    except the ones in ``unknown`` (no brand list)."""
    return scenario(**{"creators": [], "missing": [],
                       "square": [{"awemeId": a, "nickname": f"广场{a[-3:]}", "fansNum": 40000} for a in names],
                       "lookup": {a: {**row(a, 40000 + i), "added": False} for i, a in enumerate(names)},
                       "portrait": {a: portrait("测试牌子", 0.2) for a in names if a not in unknown}, **over})


def day_config(env, **day):  # noqa: F811
    return env.write_config(find={**tool.DEFAULT_FIND, "queries": [{"fans_min": 5000, "fans_max": 200000, "pages": 2}],
                                  "dy_queries": [SQUARE], "dy_lookup_max": 200},
                            wait_between=[15, 15], plan_max_age_days=3, day={"count": 50, **day})


def day_now(env, clock, *extra, config=None, runner=subprocess.run):  # noqa: F811
    out = []

    class W:
        def write(self, s):
            out.append(s)
    code = tool.main(["day", "--config", config or day_config(env), "--ledger-dir", str(env.tmp / "ledger"), *extra],
                     sleep=clock.sleep, uniform=lambda a, b: a, clock=clock, stdout=W(), runner=runner)
    text = "".join(out)
    return code, (json.loads(text) if text.strip().startswith("{") else text)


def executed(env):  # noqa: F811
    return [next(a.split("=", 1)[1] for a in c["args"] if a.startswith("--aweme-id="))
            for c in env.calls() if c["args"][:2] == ["buyin", "author-invite"] and "--execute" in c["args"]]


def day_state(env, day=DAY):  # noqa: F811
    return json.loads((env.tmp / "home" / "day" / f"day-{day:%Y%m%d}.json").read_text(encoding="utf-8"))


def test_the_day_run_with_sending_off_plans_picks_and_reports_and_sends_nothing(env, capsys):  # noqa: F811
    names = ids(6)
    env.scenario(day_scenario(names, unknown=[names[5]]))
    clock = Clock(DAY)
    code, out = day_now(env, clock)
    assert code == 0, out
    calls = env.calls()
    assert not any("--execute" in c["args"] for c in calls) and not executed(env), "day.send is off by default"
    assert not any(c["args"][:2] == ["buyin", "author-invite"] for c in calls), "not even a preview"
    assert out["picks"] == {"send": 5, "late": 0, "held": 1, "out": 0} and out["this_run"] == 0 and out["plan_id"]
    assert out["stopped"].startswith("发卡开关关着（day.send）")
    state = day_state(env)
    assert state["plans"] == [out["plan_id"]] and state["picks"][names[5]]["rule"] == "brand_unknown"
    folder = env.tmp / "home" / "day"
    for name in (f"day-{DAY:%Y%m%d}.json", f"report-{DAY:%Y%m%d}.md", f"seen-{DAY:%Y%m%d}.txt", "cursor.json"):
        assert stat.S_IMODE(os.stat(folder / name).st_mode) == 0o600, name
    assert stat.S_IMODE(os.stat(folder).st_mode) == 0o700
    report = (folder / f"report-{DAY:%Y%m%d}.md").read_text(encoding="utf-8")
    assert "挑人：发 5、最后发 0、等人定 1、不发 0" in report and "品牌集中度不知道：稍后再问一次百应" in report
    err = capsys.readouterr().err
    assert "[day] [日报] 邀约卡日报 11-19（发卡开关关着）" in err and f"（{names[5][-4:]}" in err.replace("…", "（"), "the report on stderr"
    assert names[5] not in err.split("[日报]")[1].split("（没发到微信")[0], "the WeChat text: 抖音号 by their last 4 only"
    # the same command again the same day: no second plan; --replan makes one
    env.log.unlink()
    code, out2 = day_now(env, clock)
    assert code == 0 and out2["plan_id"] == out["plan_id"]
    assert not any(c["args"][:1] in (["find"], ["lookup"]) for c in env.calls()), "never a second plan on one day"
    code, out3 = day_now(env, clock, "--replan")
    assert out3["plan_id"] != out["plan_id"] and day_state(env)["plans"] == [out["plan_id"], out3["plan_id"]]


def test_the_seen_list_and_the_jushuitan_pages_move_on_from_plan_to_plan(env):  # noqa: F811
    names = ids(4)
    env.scenario(day_scenario(names))
    clock = Clock(DAY)
    day_now(env, clock)
    finds = [c["args"] for c in env.calls() if c["args"][:1] == ["find"]]
    assert "--page=1" in finds[0] and "--pages=2" in finds[0]
    seen = (env.tmp / "home" / "day" / f"seen-{DAY:%Y%m%d}.txt").read_text(encoding="utf-8")
    assert seen.startswith("# invite.py day 2026-11-19 09:00: 0 plans") and not any(a in seen for a in names)
    env.log.unlink()
    clock.now = DAY + timedelta(days=1)
    day_now(env, clock)
    calls = env.calls()
    assert "--page=3" in [c["args"] for c in calls if c["args"][:1] == ["find"]][0], "the list moved on by the pages read"
    seen = (env.tmp / "home" / "day" / f"seen-{DAY + timedelta(days=1):%Y%m%d}.txt").read_text(encoding="utf-8")
    assert all(a in seen.splitlines() for a in names), "yesterday's plan was seen"
    assert not [c for c in calls if c["args"][:1] == ["lookup"]], "the ones seen are not looked up again"
    # a search changed in the config starts again from its own page
    env.log.unlink()
    clock.now = DAY + timedelta(days=2)
    cfg = env.write_config(find={**tool.DEFAULT_FIND, "queries": [{"fans_min": 6000, "fans_max": 200000, "pages": 2}],
                                 "dy_queries": [SQUARE]}, day={"count": 50})
    day_now(env, clock, config=cfg)
    assert "--page=1" in [c["args"] for c in env.calls() if c["args"][:1] == ["find"]][0]


def test_the_day_sends_inside_the_hours_and_under_the_rolling_24_hours(env):  # noqa: F811
    names = ids(5)
    env.scenario(day_scenario(names))
    led = tool.Ledger(env.tmp / "ledger")
    yesterday = DAY - timedelta(days=1)                      # yesterday's 3 cards: 10:30, 10:31, 10:32
    for i in range(3):
        at = (yesterday.replace(hour=10, minute=30 + i)).isoformat(timespec="seconds")
        led.append({"event": "attempt", "attempt": f"y{i}", "aweme_id": f"dy_y{i}", "plan_id": "Pold", "at": at})
        led.append({"event": "result", "attempt": f"y{i}", "aweme_id": f"dy_y{i}", "sent": True, "outcome": "VERIFIED_SUCCESS", "at": at})
    clock = Clock(DAY)
    code, out = day_now(env, clock, config=day_config(env, send=True, rolling_cap=4))
    assert code == 0, out
    assert executed(env) == names[:4], "in the picks' order; 3 of yesterday and 4 of today never more than 4 at once"
    times = {r["aweme_id"]: tool._when(r["at"]) for r in tool.Ledger(env.tmp / "ledger").records() if r.get("event") == "attempt"}
    assert times[names[0]] >= DAY.replace(hour=10), "nothing before 10:00"
    for k in range(1, 4):                                    # each waits for one of yesterday's to leave the window
        assert times[names[k]] >= yesterday.replace(hour=10, minute=29 + k) + timedelta(hours=24), k
    for a in names[:4]:                                      # at no moment more than 4 in the 24 hours before a card
        window = [t for t in times.values() if times[a] - timedelta(hours=24) < t <= times[a]]
        assert len(window) <= 4, (a, len(window))
    assert out["stopped"] == "滚动 24 小时里已经 4 张（上限 4），到 20:00 腾不出位置" and out["left"] == 1
    assert out["sent_today"] == 4 and out["this_run"] == 4 and out["rolling_24h"] == 4 and day_state(env)["batches"] >= 3
    assert tool.rolling_cap({"day": {"rolling_cap": 55}, "daily_cap": 30}) == 30, "never above the tool's daily_cap"
    assert tool.rolling_cap({"day": {"rolling_cap": 55}, "daily_cap": 0}) == 55


def test_the_day_stops_at_the_end_of_its_hours_and_the_next_day_sends_the_rest_first(env):  # noqa: F811
    names = ids(6)
    env.scenario(day_scenario(names))
    clock = Clock(DAY.replace(hour=19, minute=50))
    cfg = env.write_config(find={**tool.DEFAULT_FIND, "queries": [{"fans_min": 5000, "pages": 1}], "dy_queries": [SQUARE]},
                           wait_between=[300, 300], plan_max_age_days=3, day={"count": 50, "send": True})
    code, out = day_now(env, clock, config=cfg)
    assert code == 0 and out["stopped"] == "到了今天发卡时段的结束（20:00）"
    first = executed(env)
    assert first == names[:2] and out["left"] == 4, "19:50 and 19:55; at 20:00 nothing is begun"
    # the next day: a new plan finds two new ones; yesterday's four go first
    new = ids(2, prefix="dy_n")
    env.scenario(day_scenario(names + new))
    env.log.unlink()
    clock.now = DAY.replace(hour=10) + timedelta(days=1)
    code, out = day_now(env, clock, config=cfg)
    assert executed(env) == names[2:] + new, "the rest of the earlier plan before today's"
    state = day_state(env, DAY + timedelta(days=1))
    assert state["plans_used"][0] == day_state(env)["plans"][0] and len(state["plans_used"]) == 2


def test_an_undelivered_card_waits_then_one_more_and_a_second_one_ends_the_day(env):  # noqa: F811
    names = ids(4)
    env.scenario(day_scenario(names, outcome={names[0]: "INDETERMINATE"}))
    clock = Clock(DAY.replace(hour=10))
    code, out = day_now(env, clock, config=day_config(env, send=True, undelivered_wait_minutes=10))
    assert executed(env) == [names[0], names[0]], "the same card once more after the wait: not delivered again"
    assert out["stopped"].startswith("今天第二张没送到的卡：今天不再发") and out["this_run"] == 0
    assert any(abs(s - 600) < 60 for s in clock.slept), "ten minutes between the two"
    rows = [r for r in tool.Ledger(env.tmp / "ledger").records() if r.get("outcome") == "NOT_DELIVERED"]
    assert len(rows) == 2 and names[0] not in tool.Ledger(env.tmp / "ledger").never_again(), "not delivered: she may be sent again"


def test_after_an_undelivered_card_the_next_one_going_through_lets_the_day_go_on(env):  # noqa: F811
    names = ids(4)
    env.scenario(day_scenario(names, outcome={names[0]: "INDETERMINATE"}))
    executes = []

    def runner(argv, **kw):                                  # her second card arrives (2026-11-17: it was not the cap)
        done = subprocess.run(argv, **kw)
        if "--execute" in argv and "author-invite" in argv:
            executes.append(argv)
            if len(executes) == 1:
                env.scenario(day_scenario(names))
        return done
    clock = Clock(DAY.replace(hour=10))
    code, out = day_now(env, clock, config=day_config(env, send=True), runner=runner)
    assert executed(env) == [names[0], *names] and out["stopped"] == "今天能发的都发了" and out["this_run"] == 4
    assert day_state(env)["probed"] is True and day_state(env)["undelivered"] == 1


@pytest.mark.parametrize("code", [76, 77, 79])
def test_a_platform_stop_ends_the_day_with_its_exit_and_a_rerun_goes_on(env, code):  # noqa: F811
    names = ids(3)
    env.scenario(day_scenario(names, exits={f"{names[1]}:preview": code}))
    clock = Clock(DAY.replace(hour=10))
    cfg = day_config(env, send=True)
    rc, out = day_now(env, clock, config=cfg)
    assert rc == code and executed(env) == [names[0]] and out["exit"] == code and tool.STOP_EXITS[code] in out["stopped"]
    assert day_state(env)["ended"]["kind"] == "stopped"
    env.scenario(day_scenario(names))                         # (the operator logged in again)
    env.log.unlink()
    rc, out = day_now(env, clock, config=cfg)                 # (the worker's start, or by hand without --resume)
    assert rc == 0 and executed(env) == [] and out["blocked"] is True and not [c for c in env.calls() if "author-invite" in c["args"]]
    assert "今天不再发" in (env.tmp / "home" / "day" / f"report-{DAY:%Y%m%d}.md").read_text(encoding="utf-8")
    rc, out = day_now(env, clock, "--resume", config=cfg)     # (a person looked)
    assert rc == 0 and executed(env) == names[1:] and not [c for c in env.calls() if c["args"][:1] == ["find"]]


def test_a_crash_mid_card_never_sends_her_again_and_the_day_goes_on_after_it(env):  # noqa: F811
    names = ids(4)
    env.scenario(day_scenario(names))
    n = []

    def crashing(argv, **kw):
        if "--execute" in argv and len(n) == 1:
            raise RuntimeError("the computer went off")      # after the attempt line, before any result
        if "--execute" in argv:
            n.append(1)
        return subprocess.run(argv, **kw)
    clock = Clock(DAY.replace(hour=10))
    cfg = day_config(env, send=True)
    with pytest.raises(RuntimeError):
        day_now(env, clock, config=cfg, runner=crashing)
    assert names[1] in tool.Ledger(env.tmp / "ledger").unknown()
    env.log.unlink()
    rc, out = day_now(env, clock, config=cfg)
    assert rc == 0 and executed(env) == names[2:], "the one not known is never sent again"
    assert out["sent_today"] == 4 and tool.Ledger(env.tmp / "ledger").unknown() == [names[1]]


def test_one_day_run_at_a_time_and_a_busy_ledger_is_waited_for(env, capsys):  # noqa: F811
    names = ids(2)
    env.scenario(day_scenario(names))
    clock = Clock(DAY.replace(hour=10))
    cfg = day_config(env, send=True)
    with tool.DayLock(tool.day_folder(tool.load_config(cfg))):
        rc, out = day_now(env, clock, config=cfg)
    assert rc == tool.EXIT_DAY_BUSY == 4 and "另一个 day 正在跑" in capsys.readouterr().err and not env.calls()
    held = tool.Ledger(env.tmp / "ledger")
    held.lock()                                               # a round by hand sends from the same ledger
    original = clock.sleep

    def sleep(seconds):
        if seconds == tool.LEDGER_BUSY_SEC:
            held.unlock()
        original(seconds)
    clock.sleep = sleep
    rc, out = day_now(env, clock, config=cfg)
    assert rc == 0 and executed(env) == names and tool.LEDGER_BUSY_SEC in clock.slept


def test_the_brands_nobody_knew_are_asked_again_later_in_the_day_and_then_decided(env):  # noqa: F811
    names = ids(4)
    env.scenario(day_scenario(names, unknown=names[2:]))
    clock = Clock(DAY.replace(hour=10))
    found = {names[2]: portrait("测试牌子", 0.2), names[3]: portrait("小鹿家", 0.95)}

    def runner(argv, **kw):                                   # the platform answers for them the second time
        if any(a.startswith("--aweme-id=") for a in argv) and "author-portrait" in argv and len(executed(env)) >= 2:
            env.scenario(day_scenario(names, portrait={**{a: portrait("测试牌子", 0.2) for a in names[:2]}, **found}))
        return subprocess.run(argv, **kw)
    code, out = day_now(env, clock, config=day_config(env, send=True, brand_retry_minutes=30), runner=runner)
    assert executed(env) == [names[0], names[1], names[2]], "the one found later is sent; the one-brand one is out"
    state = day_state(env)
    assert state["brand_retry"]["found"] == sorted(names[2:]) and state["picks"][names[3]]["rule"] == "single_brand_out"
    asks = [c for c in env.calls() if c["args"][:2] == ["buyin", "author-portrait"]]
    assert len(asks) == 2, "the plan's own look-up and one more, not again"
    at = tool._when([r for r in tool.Ledger(env.tmp / "ledger").records() if r.get("aweme_id") == names[2]][0]["at"])
    assert at >= tool._when(state["plan"]["at"]) + timedelta(minutes=30)


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python")
def test_the_day_runs_on_the_macs_python_3_9(env):  # noqa: F811
    from test_creator_invite import TOOL
    names = ids(3)
    env.scenario(day_scenario(names, unknown=[names[2]]))
    done = subprocess.run(["/usr/bin/python3", str(TOOL), "day", "--config", day_config(env, send=True), "--no-send",
                           "--ledger-dir", str(env.tmp / "ledger")], capture_output=True, text=True, timeout=120, env={**os.environ})
    assert done.returncode == 0, done.stderr
    out = json.loads(done.stdout)
    assert out["picks"] == {"send": 2, "late": 0, "held": 1, "out": 0} and not executed(env), "--no-send beats day.send"
    assert out["stopped"].startswith("发卡开关关着") and Path(out["report"]).is_file()
    # find.dy_page_budget (2026-11-23): the searches from their cursor, the cursor written after the plan
    env.scenario(paged_scenario())
    env.log.unlink()
    done = subprocess.run(["/usr/bin/python3", str(TOOL), "day", "--config", paged_config(env, 10, home=env.tmp / "home39"), "--no-send",
                           "--ledger-dir", str(env.tmp / "ledger")], capture_output=True, text=True, timeout=120, env={**os.environ})
    assert done.returncode == 0, done.stderr
    assert searches(env) == [("q1", "1", "4"), ("q2", "1", "4"), ("q3", "1", "2")]
    assert dy_cursor(env, "home39")["turn"] == tool.dy_key(PAGED[2]["args"])


# ── R6: every call holds the worker's platform CLI lock, per call ────────────

import threading  # noqa: E402
import time  # noqa: E402

from src.prm import platforms  # noqa: E402

from test_creator_invite import make_plan, follow_now, sent_cards, ledger_lines  # noqa: E402


def holding(lock, stamp=True):
    """A runner that records whether the lock was held during each call, and (``stamp``) writes the request stamp the
    pacing wrapper writes after a request (the fake node does not)."""
    seen = []

    def runner(argv, **kw):
        handle = tool.oscompat.open_lock(lock)
        try:
            seen.append((time.monotonic(), not tool.oscompat.try_lock(handle)))
        finally:
            handle.close()
        done = subprocess.run(argv, **kw)
        if stamp:
            Path(kw["env"]["CREATOR_INVITE_STAMP"]).write_text(str(int(time.time() * 1000)), encoding="utf-8")
        seen.append((time.monotonic(), None))
        return done
    return runner, seen


def test_the_lock_is_the_one_the_workers_jobs_take(monkeypatch, tmp_path):  # noqa: F811
    """The tool's default lock follows the worker's rule: $CLAUDE_RELAY_HOME/platform/cli.lock (a day run the worker starts
    inherits the variable), ~/.claude-relay/platform/cli.lock without it.  (Paths only: no file is made.)"""
    import importlib.util

    def worker_lock():
        spec = importlib.util.spec_from_file_location("worker_for_lock", tool.TOOL_DIR.parent / "claude_relay" / "worker.py")
        worker = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(worker)                     # (HOME_DIR is read from the environment when it loads)
        return worker.HOME_DIR / "platform" / "cli.lock"
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(tmp_path / "relay"))
    assert tool.worker_cli_lock() == worker_lock() == tmp_path / "relay" / "platform" / "cli.lock"
    monkeypatch.delenv("CLAUDE_RELAY_HOME")
    assert tool.worker_cli_lock() == worker_lock() == Path.home() / ".claude-relay" / "platform" / "cli.lock"
    raw = json.loads(Path(tool.TOOL_DIR / "config.example.json").read_text(encoding="utf-8"))
    assert raw.get("cli_lock", "") == "", "the example keeps the default"


def test_every_call_of_plan_run_and_follow_holds_the_lock_and_lets_go_between_calls(env):  # noqa: F811
    cfg = tool.load_config(env.write_config())
    lock = cfg["cli_lock"]
    assert lock == env.tmp / "relay-home" / "platform" / "cli.lock", "the worker's, as CLAUDE_RELAY_HOME says"
    runner, seen = holding(lock, stamp=False)
    code, out, _ = env.main(["plan", "--config", env.write_config(), "--count", "30", "--out-dir", str(env.tmp / "plans"),
                             "--ledger-dir", str(env.tmp / "ledger")], runner=runner)
    assert code == 0 and seen and all(held for _, held in seen if held is not None), "held during every call"
    assert not [c for c in env.calls() if "--execute" in c["args"]]
    plan_file, plan_id = out["files"]["json"], out["plan_id"]
    seen.clear()
    code, _, _ = env.main(["run", "--config", env.write_config(), "--plan", plan_file, "--confirm", plan_id, "--limit", "2",
                           "--ledger-dir", str(env.tmp / "ledger")], runner=runner)
    assert code == 0 and len([s for s in seen if s[1] is not None]) == 4 and all(h for _, h in seen if h is not None)
    seen.clear()
    sent_cards(env, ("dy_fa", NOW - timedelta(hours=1)), ledger="ledger-f")
    code, out, _ = env.main(["follow", "--config", env.write_config(), "--ledger-dir", str(env.tmp / "ledger-f"), "--no-notify"],
                            runner=runner)
    assert code == 0 and out["checked"] == 1 and seen and all(h for _, h in seen if h is not None)
    handle = tool.oscompat.open_lock(lock)
    assert tool.oscompat.try_lock(handle), "free again after the tool"
    handle.close()


def test_a_waiting_worker_job_gets_in_between_two_calls_of_a_plan(env):  # noqa: F811
    cfg = tool.load_config(env.write_config())
    runner, seen = holding(cfg["cli_lock"])
    got = []

    def worker_job():                                        # as worker._cli_lock does: platforms.CliLock, polling
        while not seen:
            time.sleep(0.01)
        with platforms.CliLock(cfg["cli_lock"], wait=60):
            got.append(time.monotonic())
            time.sleep(0.3)
            got.append(time.monotonic())
    t = threading.Thread(target=worker_job)
    t.start()
    code, out, _ = env.main(["plan", "--config", env.write_config(), "--count", "30", "--out-dir", str(env.tmp / "plans"),
                             "--ledger-dir", str(env.tmp / "ledger")], runner=runner)
    t.join(30)
    assert code == 0 and len(got) == 2
    starts = [at for at, held in seen if held is not None]
    assert starts[0] < got[0] < starts[-1], "the worker's job ran while the plan was still going"
    assert not [at for at in starts if got[0] < at < got[1]], "no call of the plan beside it"


def test_a_lock_held_too_long_runs_nothing_and_a_send_is_attempted_only_once_the_lock_is_had(env, monkeypatch):  # noqa: F811
    cfg_path = env.write_config(cli_lock_wait_seconds=1)
    lock = tool.load_config(cfg_path)["cli_lock"]
    with platforms.CliLock(lock, wait=5):                    # a worker's platform command that runs long
        code, out, _ = env.main(["plan", "--config", cfg_path, "--count", "5", "--out-dir", str(env.tmp / "plans"),
                                 "--ledger-dir", str(env.tmp / "ledger")])
    assert code == 1 and env.calls() == [], "nothing ran"
    plan_file, plan_id = make_plan(env)
    taken = tool.Clis._take_lock
    order = []

    def take(self):                                          # a job takes the lock right after her preview and keeps it
        if order:
            raise tool.CliBusy("平台命令行的锁一直没等到（等了 1 秒）：这条命令没跑")
        return taken(self)

    def runner(argv, **kw):
        if "author-invite" in argv and "--execute" not in argv:
            order.append(("preview", len(ledger_lines(env))))
        return subprocess.run(argv, **kw)
    monkeypatch.setattr(tool.Clis, "_take_lock", take)
    code, out, _ = env.main(["run", "--config", env.write_config(), "--plan", plan_file, "--confirm", plan_id,
                             "--ledger-dir", str(env.tmp / "ledger")], runner=runner)
    first = out["skipped"][-1]
    assert first["sent"] is False and "平台命令行的锁一直没等到" in out["stopped"]["why"] and "没记 attempt" in first["why"]
    assert len(order) == 1 and not [c for c in env.calls() if "--execute" in c["args"]], "the send never started"
    assert not [r for r in ledger_lines(env) if r.get("aweme_id") == first["aweme_id"] and r.get("event") in ("attempt", "result")], \
        "nothing attempted: no line in the ledger (the card is dated only once the lock is had)"
    monkeypatch.setattr(tool.Clis, "_take_lock", taken)
    held = []

    def runner2(argv, **kw):                                 # the attempt line is written while the send's lock is held
        if "--execute" in argv:
            handle = tool.oscompat.open_lock(lock)
            held.append((not tool.oscompat.try_lock(handle), [r["event"] for r in ledger_lines(env)][-1]))
            handle.close()
        return subprocess.run(argv, **kw)
    code, out, _ = env.main(["run", "--config", env.write_config(), "--plan", plan_file, "--confirm", plan_id, "--limit", "1",
                             "--ledger-dir", str(env.tmp / "ledger")], runner=runner2)
    assert out["sent"][0]["aweme_id"] == first["aweme_id"], "a rerun sends her"
    assert held == [(True, "attempt")]
    # an older run's NOT_RUN result still reads as not sent
    led = tool.Ledger(env.tmp / "ledger-old")
    led.append({"event": "attempt", "attempt": "o1", "aweme_id": "dy_old_nr", "plan_id": "P"})
    led.append({"event": "result", "attempt": "o1", "aweme_id": "dy_old_nr", "outcome": "NOT_RUN", "sent": False})
    assert "dy_old_nr" not in led.never_again()
    # the recheck of an unconfirmed card that cannot get the lock: never sent again, the run stops (as a failed look)
    assert tool.card_status(tool.load_config(cfg_path), type("C", (), {"run": lambda *a: (_ for _ in ()).throw(tool.CliBusy("x"))})(),
                            "dy_x") is None


def test_long_reads_are_cut_into_calls_short_enough_for_a_waiting_worker_job():
    """Finding 1 (review 2026-11-19): one call holds the lock at most ``cli_lock_hold_seconds`` (40 s) by the settings'
    estimate; the status reads, the 品牌集中度 reads and the 聚水潭 pages are cut so; 0 = the batch sizes before."""
    def cfg(gap=3, hold=40):
        return {"gap_seconds": gap, "cli_lock_hold": hold}
    fit = tool.batch_fit
    assert fit(cfg(), 1, 2, tool.STATUS_PAUSE_MS, 20) == 8, "(40 - 2 x 4) // 4: a plan's status read"
    assert fit(cfg(), 1, 2, tool.FOLLOW_PAUSE_MS, 40) == 6, "(40 - 2 x 5) // 5: follow's"
    assert fit(cfg(), 2, 1, tool.PORTRAIT_PAUSE_MS, 20) == 4, "(40 - 4) // 8: 品牌集中度"
    assert fit(cfg(gap=4), 1, 2, tool.STATUS_PAUSE_MS, 20) == 6 and fit(cfg(gap=4), 2, 1, tool.PORTRAIT_PAUSE_MS, 20) == 3
    assert fit(cfg(gap=4), 1, 0, 0, 5) == 5, "5 聚水潭 pages: one call (25 s)"
    assert fit(cfg(gap=60), 1, 0, 0, 5) == 1 and fit(cfg(gap=60), 1, 2, 3000, 20) == 1, "never less than one"
    assert fit(cfg(hold=0), 1, 2, 3000, 20) == 20 and fit(cfg(hold=0), 2, 1, 3000, 20) == 20, "0: as before"


def test_a_drafting_job_waiting_60_seconds_gets_the_lock_during_a_long_status_read(env, tmp_path):  # noqa: F811
    """The drafting side waits 60 s for the lock (draft_context.py ``lock_wait_sec``, unchanged); here scaled down to
    1 s against a fake CLI that takes 0.1 s a creator.  One call of 20 creators (cli_lock_hold_seconds 0) holds it 2 s:
    the job gives up; cut into calls by the 40 s target scaled the same way (here 2 creators a call), it gets in at once."""
    def runner(argv, **kw):
        n = len(next(a for a in argv if a.startswith("--aweme-id=")).split(","))
        time.sleep(0.1 * n)
        Path(kw["env"]["CREATOR_INVITE_STAMP"]).write_text(str(int(time.time() * 1000)), encoding="utf-8")   # (the wrapper's)
        data = {"creators": [{"awemeId": a, "found": True, "status": 1} for a in
                             next(a for a in argv if a.startswith("--aweme-id=")).split("=", 1)[1].split(",")], "summary": {}}
        return subprocess.CompletedProcess(argv, 0, json.dumps(data), "")
    names = ids(20)
    for hold, gets_in in ((0, False), (16, True)):          # (16 s: (16 - 2 x 4) // 4 = 2 creators a call)
        cfg = tool.load_config(env.write_config(cli_lock_hold_seconds=hold))
        clis = tool.Clis(cfg, tmp_path / f"work{hold}", runner=runner, stamp=tmp_path / f"stamp{hold}")
        result = {}
        t = threading.Thread(target=lambda: result.update(r=tool.status_read(
            cfg, clis, names, lambda chunk: tool.plan_status_args(cfg, chunk), 60, tool.STATUS_PAUSE_MS)))
        t.start()
        time.sleep(0.15)
        waited = time.monotonic()
        try:
            with platforms.CliLock(cfg["cli_lock"], wait=1.0):
                got = time.monotonic() - waited
        except TimeoutError:
            got = None
        t.join(30)
        assert result["r"].exit_code == 0 and [c["awemeId"] for c in result["r"].data["creators"]] == names, "one answer, all of them"
        if gets_in:
            assert got is not None and got < 1.0 and len(clis.calls) == 10
        else:
            assert got is None and len(clis.calls) == 1


def test_follow_says_once_when_the_lock_was_not_had(env):  # noqa: F811
    sent_cards(env, ("dy_fa", NOW - timedelta(hours=1)))
    cfg = env.write_config(cli_lock_wait_seconds=1)
    with platforms.CliLock(tool.load_config(cfg)["cli_lock"], wait=5):
        code, out, notes = follow_now(env, NOW, cli_lock_wait_seconds=1)
    assert code == 0 and out["problem"].startswith("平台命令行的锁一直没等到") and len(notes) == 1 and env.calls() == []


def test_with_the_default_target_a_plan_follow_and_the_brand_look_up_make_shorter_calls(env):  # noqa: F811
    """cli_lock_hold_seconds left at its default (40 s, gap 3 s): 8 creators a status read, 6 a follow round's, 4 a
    品牌集中度 read; every call still asks for the shop (--expect-shop-id); the answers are the same."""
    cfg_path = env.write_config(cli_lock_hold_seconds=40)
    code, out, _ = env.main(["plan", "--config", cfg_path, "--count", "30", "--out-dir", str(env.tmp / "plans"),
                             "--ledger-dir", str(env.tmp / "ledger")])
    assert code == 0
    sizes = [len([a for a in c["args"] if a.startswith("--aweme-id=")][0].split(",")) for c in env.calls()
             if c["args"][:2] == ["buyin", "author-invite-status"]]
    assert sizes == [8, 2], "(one batch of 10 candidates: 8 + 2)"
    plan = json.loads(Path(out["files"]["json"]).read_text(encoding="utf-8"))
    assert {c["aweme_id"] for c in plan["creators"]} == {"dy_small_a", "dy_small_b", "dy_gap", "dy_mid_a", "dy_big_a", "dy_big_b",
                                                         "dy_video_big", "dy_invited"}, "the same list as with one call"
    assert all("--expect-shop-id=9100000000000001" in c["args"] for c in env.calls() if c["args"][0] == "buyin")
    env.log.unlink()
    ids10 = [f"dy_f{i:02d}" for i in range(10)]
    sent_cards(env, *[(a, NOW - timedelta(hours=1)) for a in ids10], ledger="ledger-f")
    code, out, _ = env.main(["follow", "--config", cfg_path, "--ledger-dir", str(env.tmp / "ledger-f"), "--no-notify"])
    asks = [c["args"] for c in env.calls()]
    assert code == 0 and out["checked"] == 10 and [len(a[2].split(",")) for a in asks] == [6, 4]
    assert all("--names" in a and "--pause-ms=4000" in a for a in asks)
    env.log.unlink()
    env.scenario(scenario(portrait={}))
    cfg = tool.load_config(cfg_path)
    done = tool.recheck_brands(cfg, tool.Clis(cfg, env.tmp / "work", stamp=env.tmp / "stamp"), ids(10), tool.portraits_path(cfg))
    assert done["calls"] == 3 and [len([a for a in c["args"] if a.startswith("--aweme-id=")]) for c in env.calls()] == [4, 4, 2]



# ── review 2026-11-19 ───────────────────────────────────────────────────────

def test_a_second_undelivered_card_ends_the_day_also_for_a_later_start_unless_a_person_resumes(env):  # noqa: F811
    """Finding 5 (the reviewer's R1): the reason the day ended stays in the state; a later start the same day sends
    nothing (the worker's start never passes --resume)."""
    names = ids(4)
    env.scenario(day_scenario(names, outcome={names[0]: "INDETERMINATE"}))
    clock = Clock(DAY.replace(hour=10))
    cfg = day_config(env, send=True, undelivered_wait_minutes=10)
    code, out = day_now(env, clock, config=cfg)
    assert out["stopped"].startswith("今天第二张没送到的卡") and out["ended"] == "stopped"
    before = len(executed(env))
    code, out2 = day_now(env, clock, config=cfg)
    assert len(executed(env)) == before and out2["blocked"] is True and out2["stopped"] == out["stopped"]
    env.scenario(day_scenario(names))
    code, out3 = day_now(env, clock, "--resume", config=cfg)
    assert len(executed(env)) > before and day_state(env)["undelivered"] == 0 and out3["blocked"] is False


def test_the_free_slots_are_counted_again_under_the_ledger_lock_right_before_the_cards(env):  # noqa: F811
    """Finding 2 (the reviewer's R2): a round by hand that sends while the day waits between two batches is counted:
    at no moment more cards than rolling_cap in 24 hours."""
    a, b = ids(2, prefix="dy_a"), ids(4, prefix="dy_b")
    clock = Clock(DAY.replace(hour=10))
    env.scenario(day_scenario(a))
    off = day_config(env, rolling_cap=4)
    day_now(env, clock, "--no-send", config=off)
    env.scenario(day_scenario(a + b))
    day_now(env, clock, "--no-send", "--replan", config=off)
    assert len(day_state(env)["plans"]) == 2
    other = tool.Ledger(env.tmp / "ledger", clock=clock)
    injected = []
    original = clock.sleep

    def sleep(seconds):                                      # (between two batches: the day's wait_between)
        if seconds == 15 and not injected:
            try:
                other.lock()                                 # (inside a batch the day holds it: only between two)
            except tool.ToolError:
                return original(seconds)
            try:
                for i in range(2):
                    at = clock.now.isoformat(timespec="seconds")
                    other.append({"event": "attempt", "attempt": f"h{i}", "aweme_id": f"dy_hand{i}", "plan_id": "Phand", "at": at})
                    other.append({"event": "result", "attempt": f"h{i}", "aweme_id": f"dy_hand{i}", "sent": True,
                                  "outcome": "VERIFIED_SUCCESS", "at": at})
                injected.append(1)
            finally:
                other.unlock()
        return original(seconds)
    clock.sleep = sleep
    code, out = day_now(env, clock, config=day_config(env, send=True, rolling_cap=4))
    assert injected
    times = sorted(tool._when(r["at"]) for r in tool.Ledger(env.tmp / "ledger").records() if r.get("event") == "attempt")
    for t in times:
        assert len([x for x in times if t - timedelta(hours=24) < x <= t]) <= 4, "never more than rolling_cap"


def test_a_plan_that_ends_after_the_hours_sends_nothing_and_a_run_alive_past_midnight_never_sends_the_next_day(env):  # noqa: F811
    """Finding 6: the sending hours are the state's day's (Beijing time); a plan done after them says so."""
    names = ids(3)
    env.scenario(day_scenario(names))
    clock = Clock(DAY.replace(hour=19, minute=40))

    def slow_plan(argv, **kw):                                # (the plan takes 30 minutes)
        if "find" in argv:
            clock.now += timedelta(minutes=30)
        return subprocess.run(argv, **kw)
    code, out = day_now(env, clock, config=day_config(env, send=True), runner=slow_plan)
    assert out["stopped"].startswith("清单出来的时候已经过了今天的发卡时段（20:00）") and not executed(env)
    env.log.unlink()
    clock.now = DAY.replace(hour=23, minute=50) + timedelta(days=1)
    code, out = day_now(env, clock, config=day_config(env, send=True), runner=slow_plan)
    assert out["date"] == (DAY + timedelta(days=1)).date().isoformat() and clock.now.hour == 0, "(the plan ended after midnight)"
    assert out["stopped"].startswith("清单出来的时候已经过了") and not executed(env), "never sent the next day on this day's state"
    assert not [s for s in clock.slept if s > 3600], "it did not wait for the next day's hours"


def test_telling_the_admin_never_raises_whatever_the_bot_answers(tmp_path, monkeypatch):
    """Finding 4: a relay_url that is not the bot (no HTTP at all), a health answer that is no JSON object, a teller
    that fails some other way: (False, why), never an exception."""
    from io import BytesIO
    from unittest.mock import Mock

    # Exercise urllib's real HTTP parser without binding a port or sending packets.
    sock = Mock()
    monkeypatch.setattr("socket.create_connection", Mock(return_value=sock))
    for reply in (b"SSH-2.0-OpenSSH_9.0\r\n",
                  b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n[]",
                  b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nnope"):
        sock.makefile.return_value = BytesIO(reply)
        told, why = tool.tell_admin({"url": "http://bot.invalid", "token": "t" * 32}, "x", timeout=5)
        assert sock.makefile.return_value.closed
        assert told is False and why, reply
    cfg = tmp_path / "worker.json"
    cfg.write_text("[1, 2]", encoding="utf-8")                # (a config.json that is no object)
    told, why = tool.admin_teller(str(cfg), "invite-day")("x")
    assert told is False and why


def test_follow_writes_its_state_even_when_telling_the_admin_breaks(env, monkeypatch):  # noqa: F811
    sent_cards(env, ("dy_fa_0001", NOW - timedelta(hours=1)))
    env.scenario(scenario(status={"dy_fa_0001": 4}))
    monkeypatch.setattr(tool, "MAC_NOTIFY", False)
    monkeypatch.setattr(tool, "admin_teller", lambda path, source: (lambda text: (_ for _ in ()).throw(RuntimeError("boom"))))
    code, out, _ = env.main(["follow", "--config", env.write_config(relay_config="x"), "--ledger-dir", str(env.tmp / "ledger")])
    assert code == tool.EXIT_NOT_SHOWN and out["not_shown"] == 1
    state = json.loads((env.tmp / "ledger" / "follow-state.json").read_text(encoding="utf-8"))
    assert state["creators"]["dy_fa_0001"]["status"] == 4, "written: the same alert does not come again next round"


def test_a_report_the_bot_did_not_take_is_told_again_later_a_bounded_number_of_times(env, monkeypatch):  # noqa: F811
    """Finding 9: the fingerprint of a report counts as told only once it was told; a later run of the day or
    ``day --tell-again`` tries again, at most TELL_TRIES_MAX times."""
    names = ids(2)
    env.scenario(day_scenario(names))
    answers = []
    monkeypatch.setattr(tool, "admin_teller", lambda path, source: (lambda text: answers.pop(0) if answers else (True, "")))
    clock = Clock(DAY)
    cfg = day_config(env)
    answers[:] = [(False, "连不上机器人")]
    code, out = day_now(env, clock, "--relay-config", "x", config=cfg)
    assert out["told"] is False and day_state(env)["tell_tries"] == {day_state(env)["report_fp"]: 1}
    answers[:] = [(False, "连不上机器人")]
    code, out = day_now(env, clock, "--relay-config", "x", "--tell-again", config=cfg)
    assert code == tool.EXIT_NOT_SHOWN and out == {"told": False, "pending": True, "why": "连不上机器人"}
    code, out = day_now(env, clock, "--relay-config", "x", "--tell-again", config=cfg)
    assert code == 0 and out == {"told": True, "pending": False} and day_state(env)["told_fp"] == day_state(env)["report_fp"]
    code, out = day_now(env, clock, "--relay-config", "x", "--tell-again", config=cfg)
    assert code == 0 and out == {"told": False, "pending": False}, "nothing left to tell"
    # a report that keeps failing is given up after TELL_TRIES_MAX tries
    clock.now = DAY + timedelta(days=1)
    answers[:] = [(False, "x")]
    day_now(env, clock, "--relay-config", "x", config=cfg)      # (try 1)
    for _ in range(tool.TELL_TRIES_MAX + 2):
        answers[:] = [(False, "x")]
        day_now(env, clock, "--relay-config", "x", "--tell-again", config=cfg)
    state = day_state(env, clock.now)
    assert state["tell_tries"][state["report_fp"]] == tool.TELL_TRIES_MAX
    code, out = day_now(env, clock, "--relay-config", "x", "--tell-again", config=cfg)
    assert code == 0 and out["pending"] is False


def slow_node(env, seconds):  # noqa: F811
    """A node that takes ``seconds`` for each --execute (and says when it started one)."""
    slow = env.tmp / "slow-node"
    slow.write_text(f"#!/bin/sh\ncase \"$*\" in *--execute*) touch {env.tmp}/executing; sleep {seconds};; esac\n"
                    f"exec {env.config['node']} \"$@\"\n", encoding="utf-8")
    slow.chmod(0o755)
    return str(slow)


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python")
@pytest.mark.parametrize("how", ["signal", "file"])
def test_a_stop_asked_mid_card_finishes_that_card_writes_its_result_and_ends(env, how):  # noqa: F811
    """Finding 3 (the reviewer's real-signal check): SIGTERM to the day process alone (the worker's way on macOS) or
    the stop file touched (its way on Windows) while a card's --execute runs: the card finishes, its result is in the
    ledger (not 「不知道发出去没有」), no next card begins, the run ends by itself; a later start goes on."""
    import signal as sig
    from test_creator_invite import TOOL
    names = ids(3)
    env.scenario(day_scenario(names))
    stop_file = env.tmp / "invite-day.stop"
    cfg = env.write_config(node=slow_node(env, 3), find={**tool.DEFAULT_FIND, "queries": [{"fans_min": 5000, "fans_max": 200000, "pages": 2}],
                           "dy_queries": [SQUARE], "dy_lookup_max": 200}, wait_between=[10, 10], plan_max_age_days=3,
                           day={"count": 50, "send": True, "hours": [0, 24]})
    p = subprocess.Popen(["/usr/bin/python3", str(TOOL), "day", "--config", cfg, "--ledger-dir", str(env.tmp / "ledger"),
                          "--stop-file", str(stop_file)], stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                         start_new_session=True, env={**os.environ})
    for _ in range(600):
        if (env.tmp / "executing").exists():
            break
        time.sleep(0.1)
    assert (env.tmp / "executing").exists()
    time.sleep(0.5)
    if how == "signal":
        os.kill(p.pid, sig.SIGTERM)                          # (the process alone: its node keeps running)
    else:
        stop_file.write_text("", encoding="utf-8")
    out, err = p.communicate(timeout=60)
    assert p.returncode == 0, err
    led = tool.Ledger(env.tmp / "ledger")
    assert led.unknown() == [] and len([r for r in led.records() if r.get("event") == "attempt"]) == 1
    result = [r for r in led.records() if r.get("event") == "result"]
    assert [(r["aweme_id"], r["sent"]) for r in result] == [(names[0], True)], "the card in hand finished, written"
    summary = json.loads(out)
    assert summary["ended"] == "interrupted" and summary["told"] is False
    stop_file.unlink(missing_ok=True)
    (env.tmp / "executing").unlink()
    done = subprocess.run(["/usr/bin/python3", str(TOOL), "day", "--config", env.write_config(
        find={**tool.DEFAULT_FIND, "dy_queries": [SQUARE]}, wait_between=[10, 10], day={"count": 50, "send": True, "hours": [0, 24]}),
        "--ledger-dir", str(env.tmp / "ledger")], capture_output=True, text=True, timeout=120, env={**os.environ})
    assert done.returncode == 0, done.stderr
    assert [r["aweme_id"] for r in tool.Ledger(env.tmp / "ledger").records() if r.get("event") == "attempt"] == names, \
        "the next start goes on with the others; she is not sent twice"


def test_a_stop_asked_during_the_plan_starts_no_further_platform_command(env):  # noqa: F811
    names = ids(3)
    env.scenario(day_scenario(names))
    calls = []
    asked = {"stop": False}

    def runner(argv, **kw):
        calls.append(argv)
        if len(calls) == 2:
            asked["stop"] = True
        return subprocess.run(argv, **kw)
    cfg = tool.load_config(day_config(env, send=True))
    ledger = tool.Ledger(env.tmp / "ledger", clock=Clock(DAY))
    run = tool.DayRun(cfg, ledger, send=True, runner=runner, sleep=Clock(DAY).sleep, clock=Clock(DAY), stopping=lambda: asked["stop"])
    summary = run.run()
    assert len(calls) == 2 and summary["ended"] == "interrupted" and not run.state.get("plan"), "no plan marked made: next start plans"


# ── a rate limit in the list step: the day tried once more by itself (day.rate_limit_retry_min, 2026-11-21) ─────
# 2026-11-21: the day run's very first search of the creator directory got a rate-limit wall at 10:00; the day stopped
# for good and not one card went out.  Off by default; on, only that one case is tried again, once.

# douyin-engineering's words on a wall (src/errors.mjs ``riskStop``'s line and its hint line; the platform's words made up)
DY_HINT = "hint: Stop sending requests to this platform and do not retry. Clear the verification in the browser or wait, then decide."
DY_RATE = f"[RISK_CONTROL] authors-square page 1: rate-limit — the platform said: 访问过于频繁，请稍后再试\n{DY_HINT}"
DY_VERIFY = f"[RISK_CONTROL] authors-square page 1: verification — the answer carries the verification header x-vc-bdturing-parameters\n{DY_HINT}"
JST_RATE = "[RISK] /api/market/daren/search 被限流（[10001]请求太频繁啦）：停下"
TEN = DAY.replace(hour=10)
NO_CARD = {"sent": 0, "verified": 0, "not_delivered": 0, "unknown": 0}


def walled(names, where="square", said=DY_RATE, code=76, **over):
    """``day_scenario`` with a wall (or another stop) on one command: the first search (``square``) by default."""
    return day_scenario(names, exits={where: code}, said={where: said}, **over)


def told_texts(monkeypatch):
    """The WeChat texts of the day's reports, as the bot takes them (every one is taken)."""
    texts = []
    monkeypatch.setattr(tool, "admin_teller", lambda path, source: (lambda text: texts.append(text) or (True, "")))
    return texts


def retry_config(env, **day):  # noqa: F811
    return day_config(env, send=True, rate_limit_retry_min=30, **day)


def report_md(env, day=DAY):  # noqa: F811
    return (env.tmp / "home" / "day" / f"report-{day:%Y%m%d}.md").read_text(encoding="utf-8")


def test_the_two_walls_are_told_apart_only_by_the_command_lines_own_words():
    kind = tool.wall_kind
    assert kind("dy", DY_RATE) == tool.RATE_LIMIT == "rate-limit", "the hint line's 「verification」 is not the wall's kind"
    assert kind("dy", DY_VERIFY) == tool.VERIFICATION
    assert kind("dy", "[RISK_CONTROL] rate-limit — HTTP 429 Too Many Requests. Stop sending requests to this platform") == "rate-limit", \
        "a write's wording"
    assert kind("dy", "[RISK_CONTROL] buyin page 2: rate-limit — the platform said: verification — x") == "rate-limit", "the first one"
    for untold in ("[WALL] 验证码", "", "[RISK_CONTROL] the platform answered oddly", f"{DY_RATE}\n{DY_VERIFY}", "rate-limit — x"):
        assert kind("dy", untold) is None, untold
    assert kind("jst", JST_RATE) == "rate-limit" and kind("jst", "第 2 页被限流，已停下：[10001]请求太频繁") == "rate-limit"
    assert kind("jst", "[RISK] 请先完成滑块验证") == "verification"
    for untold in ("[RISK] 被限流，请完成人机验证", "[RISK] 停下", ""):
        assert kind("jst", untold) is None, untold
    assert kind("", DY_RATE) is None
    result = tool.CliResult(["buyin", "authors-square"], 76, "", DY_RATE, 1.0, which="dy")
    assert result.wall() == "rate-limit"
    assert tool.CliResult(["buyin"], 77, "", DY_RATE, 1.0, which="dy").wall() is None, "only a 76 is a wall"
    with pytest.raises(tool.StopRun) as e:
        tool.must_read(result, "抖音达人广场找达人")
    assert e.value.wall == "rate-limit" and e.value.exit_code == 76


def test_the_retry_setting_is_checked():
    assert tool.load_day(None)["rate_limit_retry_min"] == 0, "off by default"
    for ok in (0, 30, 120, 480):
        assert tool.load_day({"rate_limit_retry_min": ok})["rate_limit_retry_min"] == ok
    for bad in (29, 481, -1, 30.5, "30", True, None, [30]):
        with pytest.raises(tool.ToolError) as e:
            tool.load_day({"rate_limit_retry_min": bad})
        assert "day.rate_limit_retry_min" in str(e.value) and "30 到 480" in str(e.value) and e.value.exit_code == tool.EXIT_USAGE, bad
    raw = json.loads(Path(tool.TOOL_DIR / "config.example.json").read_text(encoding="utf-8"))
    assert tool.load_day(raw["day"])["rate_limit_retry_min"] == 0, "the example has it, off"


def test_off_a_rate_limit_in_the_list_step_still_waits_for_a_person_word_for_word(env, monkeypatch):  # noqa: F811
    names = ids(3)
    env.scenario(walled(names))
    texts = told_texts(monkeypatch)
    clock = Clock(TEN)
    cfg = day_config(env, send=True)
    rc, out = day_now(env, clock, "--relay-config", "x", config=cfg)
    assert rc == 76 and out["exit"] == 76 and out["ended"] == "stopped" and out["blocked"] is False and "retry_at" not in out
    state = day_state(env)
    assert "rate_retry" not in state and set(state["ended"]) == {"why", "at", "exit", "kind"} and state["ended"]["exit"] == 76
    assert state["plan"]["failed"] == "清单没出成：平台说停" and not executed(env)
    assert state["report_fp"] == json.dumps([state["ended"]["why"], NO_CARD, 0], sort_keys=True, ensure_ascii=False), \
        "the report's fingerprint as before"
    assert texts[0].splitlines()[-1] == "· 今天不再发：要人看过，接着发用 day --resume"
    assert "- **今天不再发**：平台说停、第二张没送到、或者有一张不知道发出去没有，要人看过；接着发：invite.py day --resume" in report_md(env)
    assert "自动再试" not in report_md(env) and "自动再试" not in texts[0]
    env.log.unlink()
    env.scenario(day_scenario(names))
    clock.now = TEN.replace(minute=45)
    rc, out = day_now(env, clock, "--relay-config", "x", config=cfg)
    assert rc == 0 and out["blocked"] is True and env.calls() == [] and "rate_retry" not in day_state(env) and len(texts) == 1


def test_a_rate_limit_at_the_first_search_is_tried_once_more_after_the_minutes_and_the_day_goes_on(env, monkeypatch):  # noqa: F811
    names = ids(3)
    env.scenario(walled(names))
    texts = told_texts(monkeypatch)
    clock = Clock(TEN)
    cfg = retry_config(env)
    rc, out = day_now(env, clock, "--relay-config", "x", config=cfg)
    assert rc == tool.EXIT_DAY_RETRY == 5 and out["exit"] == 5 and out["ended"] == "retry" and out["blocked"] is False
    assert out["retry_at"] == "2026-11-19T10:30:00+08:00" and not executed(env)
    assert [c["args"][:2] for c in env.calls() if c["args"][0] == "buyin"] == [["buyin", "authors-square"]], "nothing asked after the wall"
    state = day_state(env)
    assert state["rate_retry"] == {"at": "2026-11-19T10:30:00+08:00", "why": state["ended"]["why"], "wall": "rate-limit",
                                   "set_at": "2026-11-19T10:00:00+08:00", "used": False}
    assert state["ended"]["kind"] == "retry" and state["ended"]["exit"] == 76 and "rate-limit — " in state["ended"]["why"]
    assert state["plan"]["failed"] == "清单没出成：平台说停"
    assert "- **10:30 自动再试一次**（今天只再试这一次；还被限流就等人看）" in report_md(env) and "今天不再发" not in report_md(env)
    assert "· 10:30 自动再试一次（今天只再试这一次；还被限流就等人看）" in texts[0].splitlines() and "今天不再发" not in texts[0]
    # a start before 10:30 (the worker's look): not one request, the state kept, the same code; told once already
    env.log.unlink()
    env.scenario(day_scenario(names))                          # (the platform would answer now: it is not asked)
    clock.now = TEN.replace(minute=20)
    before = day_state(env)
    rc, out = day_now(env, clock, "--relay-config", "x", config=cfg)
    assert rc == 5 and out["exit"] == 5 and out["blocked"] is True and out["retry_at"] == "2026-11-19T10:30:00+08:00"
    assert env.calls() == [] and len(texts) == 1
    after = day_state(env)
    assert after["rate_retry"] == before["rate_retry"] and after["ended"] == before["ended"] and after["plan"] == before["plan"]
    # at 10:30: marked used, then on as --resume would go: the list again, the cards inside the hours and caps
    clock.now = TEN.replace(minute=30)
    rc, out = day_now(env, clock, "--relay-config", "x", config=cfg)
    assert rc == 0 and executed(env) == names and out["stopped"] == "今天能发的都发了" and out["ended"] == "done"
    assert len([c for c in env.calls() if c["args"][:2] == ["buyin", "authors-square"]]) == 1, "the list step once more"
    state = day_state(env)
    assert state["rate_retry"]["used"] is True and state["rate_retry"]["by"] == "auto"
    assert state["rate_retry"]["used_at"] == "2026-11-19T10:30:00+08:00" and state["plan"]["plan_id"] and state["undelivered"] == 0
    assert len(texts) == 2 and not [l for l in texts[1].splitlines() if "自动再试" in l or "今天不再发" in l], "an ordinary report"
    assert "自动再试" not in report_md(env) and "今天不再发" not in report_md(env)
    assert "after_retry" not in state["ended"]


def test_a_second_rate_limit_on_the_retry_ends_the_day_for_good_and_says_so(env, monkeypatch):  # noqa: F811
    names = ids(2)
    env.scenario(walled(names))
    texts = told_texts(monkeypatch)
    clock = Clock(TEN)
    cfg = retry_config(env)
    day_now(env, clock, "--relay-config", "x", config=cfg)
    clock.now = TEN.replace(minute=31)
    rc, out = day_now(env, clock, "--relay-config", "x", config=cfg)
    assert rc == 76 and out["ended"] == "stopped" and not executed(env)
    state = day_state(env)
    assert state["ended"]["after_retry"] is True and state["rate_retry"]["used"] is True and state["rate_retry"]["by"] == "auto"
    assert len(texts) == 2, "the same stop in the same words, yet another report: told"
    assert texts[1].splitlines()[-1] == "· 今天不再发：自动再试过一次还是不行，要人看过，接着发用 day --resume"
    assert "- **今天不再发**：自动再试过一次还是不行，要人看过；接着发：invite.py day --resume" in report_md(env)
    assert "自动再试一次" not in texts[1]
    # never a third: a later start waits for a person, as today; a person's --resume goes on
    env.log.unlink()
    clock.now = TEN.replace(minute=50)
    rc, out = day_now(env, clock, "--relay-config", "x", config=cfg)
    assert rc == 0 and out["blocked"] is True and env.calls() == [] and len(texts) == 2
    env.scenario(day_scenario(names))
    rc, out = day_now(env, clock, "--relay-config", "x", "--resume", config=cfg)
    assert rc == 0 and executed(env) == names and day_state(env)["rate_retry"]["resumed_at"] == "2026-11-19T10:50:00+08:00"


@pytest.mark.parametrize("case", ["verification", "untold", "login", "account", "late", "attempted-today", "sending-off"])
def test_any_other_stop_waits_for_a_person_as_before(env, case):  # noqa: F811
    names = ids(2)
    clock = Clock(TEN)
    cfg, expect = retry_config(env), 76
    env.scenario(walled(names))
    if case == "verification":
        env.scenario(walled(names, said=DY_VERIFY))
    elif case == "untold":                                     # (a 76 whose words name neither: not told apart)
        env.scenario(walled(names, said="[RISK_CONTROL] authors-square page 1: the platform answered oddly"))
    elif case in ("login", "account"):
        expect = 77 if case == "login" else 79
        env.scenario(walled(names, code=expect, said="[SESSION_EXPIRED] the answer came from a login page"))
    elif case == "late":                                       # 19:01 + 30 min = 19:31: under 30 min before 20:00
        clock = Clock(DAY.replace(hour=19, minute=1))
    elif case == "attempted-today":                            # (a round by hand sent one this morning)
        led = tool.Ledger(env.tmp / "ledger")
        at = DAY.replace(hour=9, minute=30).isoformat(timespec="seconds")
        led.append({"event": "attempt", "attempt": "h1", "aweme_id": "dy_hand01", "plan_id": "Phand", "at": at})
        led.append({"event": "result", "attempt": "h1", "aweme_id": "dy_hand01", "sent": True, "outcome": "VERIFIED_SUCCESS", "at": at})
    elif case == "sending-off":
        cfg = day_config(env, rate_limit_retry_min=30)
    rc, out = day_now(env, clock, config=cfg)
    assert rc == expect and out["ended"] == "stopped" and "retry_at" not in out
    assert "rate_retry" not in day_state(env) and "after_retry" not in day_state(env)["ended"]
    assert "自动再试" not in report_md(env)
    env.log.unlink()
    clock.now += timedelta(minutes=40)
    rc, out = day_now(env, clock, config=cfg)
    assert rc == 0 and out["blocked"] is True and env.calls() == [], "a later start sends nothing, asks nothing"


def test_the_retry_needs_half_an_hour_left_in_the_hours_and_a_new_day_starts_fresh(env):  # noqa: F811
    names = ids(2)
    env.scenario(walled(names))
    cfg = retry_config(env)
    clock = Clock(DAY.replace(hour=19))
    rc, out = day_now(env, clock, config=cfg)
    assert rc == 5 and out["retry_at"] == "2026-11-19T19:30:00+08:00", "19:30: exactly 30 minutes before 20:00"
    # the next day: yesterday's retry is never run; the day starts fresh (and its own stop at 19:01 is not retried)
    env.log.unlink()
    clock.now = DAY.replace(hour=19, minute=1) + timedelta(days=1)
    rc, out = day_now(env, clock, config=cfg)
    assert rc == 76 and "rate_retry" not in day_state(env, clock.now) and day_state(env)["rate_retry"]["used"] is False
    env.log.unlink()
    env.scenario(day_scenario(names))
    clock.now = TEN + timedelta(days=2)
    rc, out = day_now(env, clock, config=cfg)
    assert rc == 0 and executed(env) == names and "rate_retry" not in day_state(env, clock.now)


def test_a_wall_once_the_cards_go_out_is_not_retried(env):  # noqa: F811
    """The list step went through; the first card's preview (no card attempted yet) or a later card meets a rate limit:
    a wall while cards go out, as before."""
    names = ids(3)
    cfg = retry_config(env)
    preview_rate = "[RISK_CONTROL] author-invite preview: rate-limit — HTTP 429 Too Many Requests"
    for at, sent in ((0, []), (1, names[:1])):                 # (the second day sends the first day's plan's people)
        env.scenario(day_scenario(names, exits={f"{names[at]}:preview": 76}, said={f"{names[at]}:preview": preview_rate}))
        clock = Clock(TEN + timedelta(days=at))
        rc, out = day_now(env, clock, config=cfg)
        assert rc == 76 and out["ended"] == "stopped" and "rate_retry" not in day_state(env, clock.now), at
        assert executed(env) == sent, at
        env.log.unlink()


def test_a_persons_resume_before_the_time_uses_the_retry_up(env, monkeypatch):  # noqa: F811
    names = ids(2)
    env.scenario(walled(names))
    texts = told_texts(monkeypatch)
    clock = Clock(TEN)
    cfg = retry_config(env)
    day_now(env, clock, "--relay-config", "x", config=cfg)
    env.scenario(day_scenario(names))
    clock.now = TEN.replace(minute=5)
    rc, out = day_now(env, clock, "--relay-config", "x", "--resume", config=cfg)
    assert rc == 0 and executed(env) == names
    retry = day_state(env)["rate_retry"]
    assert (retry["used"], retry["by"], retry["used_at"]) == (True, "resume", "2026-11-19T10:05:00+08:00")
    # a rate limit in a person's later --replan is not tried again (cards went out today; the retry is used anyway)
    env.scenario(walled(names))
    rc, out = day_now(env, clock, "--relay-config", "x", "--resume", "--replan", config=cfg)
    assert rc == 76 and out["ended"] == "stopped" and "after_retry" not in day_state(env)["ended"]
    assert texts[-1].splitlines()[-1] == "· 今天不再发：要人看过，接着发用 day --resume", "a person resumed it: the usual words"


def test_tell_again_no_send_and_replan_never_start_the_retry(env, monkeypatch):  # noqa: F811
    names = ids(2)
    env.scenario(walled(names))
    answers = []
    monkeypatch.setattr(tool, "admin_teller", lambda path, source: (lambda text: answers.pop(0) if answers else (True, "")))
    clock = Clock(TEN)
    cfg = retry_config(env)
    answers[:] = [(False, "连不上机器人")]
    rc, out = day_now(env, clock, "--relay-config", "x", config=cfg)
    assert rc == 5 and out["told"] is False
    env.log.unlink()
    env.scenario(day_scenario(names))
    clock.now = TEN.replace(minute=10)
    rc, out = day_now(env, clock, "--relay-config", "x", "--replan", config=cfg)
    assert rc == 5 and out["blocked"] is True and env.calls() == [], "--replan before the time waits like a plain start"
    assert out["told"] is True, "an untold report is told by a later run of the day, as before"
    clock.now = TEN.replace(minute=45)                         # (past the retry's time)
    rc, out = day_now(env, clock, "--relay-config", "x", "--tell-again", config=cfg)
    assert rc == 0 and out == {"told": False, "pending": False} and env.calls() == []
    rc, out = day_now(env, clock, "--no-send", config=cfg)
    assert rc == 5 and out["blocked"] is True and env.calls() == [] and day_state(env)["rate_retry"]["used"] is False
    rc, out = day_now(env, clock, config=cfg)                  # (the worker's next look: now it is the retry)
    assert rc == 0 and executed(env) == names and day_state(env)["rate_retry"]["by"] == "auto"


@pytest.mark.parametrize("where, code, said, retried", [
    ("find", 76, JST_RATE, True),
    ("find_stopped", 0, "第 2 页被限流，已停下：[10001]请求太频繁", True),
    ("find", 76, "[RISK] 请先完成滑块验证", False),
    ("find", 76, "[RISK] 被限流，请完成人机验证", False),
    ("status", 76, "[RISK_CONTROL] author-invite-status: rate-limit — the platform said: 请求太频繁", True),
    ("status", 76, "[RISK_CONTROL] author-invite-status: verification — redirect to a verification page", False),
], ids=["jst-76-rate", "jst-find-stopped", "jst-verification", "jst-both-words", "dy-buttons-rate", "dy-buttons-verification"])
def test_each_list_step_read_counts_by_its_command_lines_words(env, where, code, said, retried):  # noqa: F811
    names = ids(2)
    if where == "find_stopped":
        env.scenario(day_scenario(names, find_stopped=said))
    else:
        env.scenario(walled(names, where=where, said=said, code=code))
    rc, out = day_now(env, Clock(TEN), config=retry_config(env))
    assert rc == (5 if retried else 76) and out["ended"] == ("retry" if retried else "stopped")
    assert ("rate_retry" in day_state(env)) is retried and not executed(env)


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python")
def test_the_retry_runs_on_the_macs_python_3_9(env):  # noqa: F811
    from test_creator_invite import TOOL
    if datetime.now(BJT).hour >= 23:
        pytest.skip("too close to midnight (Beijing time) for a retry 30 minutes later")
    names = ids(2)
    env.scenario(walled(names))
    cfg = env.write_config(find={**tool.DEFAULT_FIND, "dy_queries": [SQUARE]},
                           day={"count": 50, "send": True, "hours": [0, 24], "rate_limit_retry_min": 30})

    def day():
        return subprocess.run(["/usr/bin/python3", str(TOOL), "day", "--config", cfg, "--ledger-dir", str(env.tmp / "ledger")],
                              capture_output=True, text=True, timeout=120, env={**os.environ})
    done = day()
    assert done.returncode == 5, done.stderr
    out = json.loads(done.stdout)
    assert out["ended"] == "retry" and out["retry_at"] and "自动再试一次" in done.stderr
    env.log.unlink()
    done = day()
    assert done.returncode == 5 and json.loads(done.stdout)["blocked"] is True and env.calls() == []


# ── find.dy_page_budget: a list reads at most so many 抖音 search pages, each search going on where it stopped (2026-11-23) ──
# A list read the 10 searches of the config from page 1 every day (111 pages, 949 抖音 requests), although nearly everyone
# on them had been seen on earlier days; two mornings in a row the platform said 请求过于频繁 at page 1 or 2 and the whole
# list stopped.  The fake ``node`` pages a search (``square_paged``: its --category -> its last page; 2 rows a page) the
# way douyin-engineering does, --page-from / pageFrom / nextPage included.

def paged_queries(*groups):
    """dy_queries: a --category each (the fake's name of the search) and its own --pages."""
    return [{"args": ["buyin", "authors-square", f"--category={g}", "--fans-min=5000", f"--pages={n}"]} for g, n in groups]


PAGED = paged_queries(("q1", 4), ("q2", 4), ("q3", 4))
EXPECT = ["--expect-shop-id=9100000000000001", "--no-open"]


def paged_config(env, budget, queries=PAGED, home=None, **day):  # noqa: F811
    find = {**tool.DEFAULT_FIND, "queries": [{"fans_min": 5000, "fans_max": 200000, "pages": 2}], "dy_queries": queries,
            "dy_lookup_max": 200}
    if budget is not None:
        find["dy_page_budget"] = budget
    return env.write_config(find=find, wait_between=[15, 15], plan_max_age_days=3, day={"count": 50, **day},
                            **({"home": str(home)} if home else {}))


def paged_scenario(last=None, **over):
    """The 抖音 searches only (聚水潭's own search finds nobody), each with pages up to its last page."""
    return day_scenario([], square_paged=last or {"q1": 20, "q2": 20, "q3": 20}, **over)


def searches(env):  # noqa: F811
    """The 抖音 searches sent: (its --category, --page-from, --pages), in order; None: not given."""
    out = []
    for c in env.calls():
        if c["args"][:2] == ["buyin", "authors-square"]:
            opt = dict(a[2:].split("=", 1) for a in c["args"] if a.startswith("--") and "=" in a)
            out.append((opt.get("category"), opt.get("page-from"), opt.get("pages")))
    return out


def fresh(env):  # noqa: F811
    """Forget the calls and the fake's counts (of searches, of button reads) before the next run."""
    for p in (env.log, Path(str(env.log) + ".square-calls"), Path(str(env.log) + ".status-calls")):
        if p.exists():
            p.unlink()


def dy_cursor(env, home="home"):  # noqa: F811
    path = env.tmp / home / "day" / tool.DY_CURSOR_FILE
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def at_pages(env, queries=PAGED):  # noqa: F811
    """The cursor as {category: the page it goes on from} and the category whose turn it is."""
    c = dy_cursor(env)
    name = {tool.dy_key(q["args"]): q["args"][2].split("=", 1)[1] for q in queries}
    assert set(c["next"]) == set(name), "the searches of the config, no other"
    return {name[k]: v for k, v in c["next"].items()}, name[c["turn"]]


def paged_day(env, at, cfg, relay=False):  # noqa: F811
    """One day run (sending off) on day ``at`` after DAY: its summary, state, plan, the plan's Markdown and the report
    (``relay``: told to the admin, ``told_texts`` catches the WeChat text)."""
    fresh(env)
    clock = Clock(DAY + timedelta(days=at))
    code, out = day_now(env, clock, *(("--relay-config", "x") if relay else ()), config=cfg)
    state = day_state(env, clock.now)
    plan_file = (state.get("plan") or {}).get("file")
    plan = json.loads(Path(plan_file).read_text(encoding="utf-8")) if plan_file else None
    md = Path(plan_file).with_suffix(".md").read_text(encoding="utf-8") if plan_file else ""
    return code, out, state, plan, md, report_md(env, clock.now)


def test_with_the_page_budget_off_a_day_sends_its_searches_as_written_and_keeps_no_douyin_cursor(env, monkeypatch):  # noqa: F811
    """dy_page_budget 0 is the day of before it existed (not written, or 0): the same commands, the same plan, state,
    report and WeChat text, no 抖音 cursor; the next day reads the same pages again."""
    env.scenario(paged_scenario())
    texts = told_texts(monkeypatch)
    seen = {}
    for budget, home in ((None, "home-a"), (0, "home-b")):
        fresh(env)
        code, out = day_now(env, Clock(DAY), "--relay-config", "x", config=paged_config(env, budget, home=env.tmp / home))
        assert code == 0, out
        assert [c["args"] for c in env.calls() if c["args"][:2] == ["buyin", "authors-square"]] == \
            [[*q["args"], *EXPECT] for q in PAGED], "each search once, as written: its own --pages, no --page-from"
        folder = env.tmp / home / "day"
        assert not (folder / tool.DY_CURSOR_FILE).exists() and (folder / "cursor.json").exists(), "the 聚水潭 one as before"
        state = json.loads((folder / f"day-{DAY:%Y%m%d}.json").read_text(encoding="utf-8"))
        plan = json.loads(Path(state["plan"]["file"]).read_text(encoding="utf-8"))
        same = lambda text: text.replace(plan["plan_id"], "P").replace(str(env.tmp / home), "HOME")  # noqa: E731
        md = Path(state["plan"]["file"]).with_suffix(".md").read_text(encoding="utf-8")
        seen[budget] = (plan["douyin"], sorted(state["plan"]), same(md), same((folder / f"report-{DAY:%Y%m%d}.md").read_text(encoding="utf-8")),
                        same(texts[-1]), plan["douyin"]["found"])
    assert seen[None] == seen[0]
    douyin, keys, md, report, wechat, found = seen[0]
    assert "pages" not in douyin and keys == sorted(["plan_id", "file", "at", "creators", "spare", "excluded", "found", "brand_stopped",
                                                      "notes", "seen", "pages", "requests"])
    assert found == 24 and not [k for k in (md, report, wechat) if "抖音达人广场的搜索" in k or "抖音搜索读了" in k]
    fresh(env)
    day_now(env, Clock(DAY + timedelta(days=1)), config=paged_config(env, 0, home=env.tmp / "home-b"))
    assert searches(env) == [("q1", None, "4"), ("q2", None, "4"), ("q3", None, "4")], "from page 1 again, as before"


def test_the_page_budget_reads_each_search_from_its_cursor_and_the_next_day_goes_on(env, monkeypatch):  # noqa: F811
    env.scenario(paged_scenario())
    texts = told_texts(monkeypatch)
    cfg = paged_config(env, 10)
    code, out, state, plan, md, report = paged_day(env, 0, cfg, relay=True)
    assert code == 0, out
    assert searches(env) == [("q1", "1", "4"), ("q2", "1", "4"), ("q3", "1", "2")], "10 pages: the third search gets the 2 left"
    assert [c["args"] for c in env.calls() if c["args"][:2] == ["buyin", "authors-square"]][0] == \
        ["buyin", "authors-square", "--category=q1", "--fans-min=5000", "--page-from=1", "--pages=4", *EXPECT]
    assert at_pages(env) == ({"q1": 5, "q2": 5, "q3": 3}, "q3"), "the one the budget cut short goes first next time"
    assert plan["douyin"]["found"] == 20 and plan["douyin"]["pages"] == {
        "budget": 10, "read": 10, "from_group": 1, "next_group": 3, "stopped": None,
        "groups": [{"group": 1, "from": 1, "pages": 4, "next": 5, "ended": False}, {"group": 2, "from": 1, "pages": 4, "next": 5, "ended": False},
                   {"group": 3, "from": 1, "pages": 2, "next": 3, "ended": False}]}
    assert ("- 抖音达人广场的搜索这次读了 10 页（一份清单最多读 10 页，find.dy_page_budget；从第 1 组起轮着读，每组接着上次读到的页）："
            "第 1 组第 1～4 页、第 2 组第 1～4 页、第 3 组第 1～2 页；下次从第 3 组起\n") in md
    assert not [n for n in plan["notes"] if "抖音达人广场" in n], "no stop: no note"
    assert state["plan"]["dy_pages"] == {"budget": 10, "read": 10, "next_group": 3, "stopped": None}
    assert "  - 抖音达人广场的搜索读了 10 / 10 页（find.dy_page_budget）；下次从第 3 组起" in report.splitlines()
    assert texts[-1].splitlines()[1:3] == [f"· 清单：{plan['plan_id']} 进清单 0 位", "· 抖音搜索读了 10/10 页"]
    cursor = env.tmp / "home" / "day" / tool.DY_CURSOR_FILE
    assert stat.S_IMODE(os.stat(cursor).st_mode) == 0o600 and dy_cursor(env)["plan_id"] == plan["plan_id"]
    # the next days: each goes on from its own page, the turn moves on
    paged_day(env, 1, cfg)
    assert searches(env) == [("q3", "3", "4"), ("q1", "5", "4"), ("q2", "5", "2")]
    assert at_pages(env) == ({"q1": 9, "q2": 7, "q3": 7}, "q2")
    code, out, state, plan, md, report = paged_day(env, 2, cfg)
    assert searches(env) == [("q2", "7", "4"), ("q3", "7", "4"), ("q1", "9", "2")]
    assert at_pages(env) == ({"q1": 11, "q2": 11, "q3": 11}, "q1")
    assert "从第 2 组起轮着读" in md and "第 2 组第 7～10 页、第 3 组第 7～10 页、第 1 组第 9～10 页；下次从第 1 组起" in md


def test_a_budget_under_one_search_serves_the_searches_in_turn(env):  # noqa: F811
    env.scenario(paged_scenario())
    cfg = paged_config(env, 3)
    expect = [([("q1", "1", "3")], ({"q1": 4, "q2": 1, "q3": 1}, "q2")), ([("q2", "1", "3")], ({"q1": 4, "q2": 4, "q3": 1}, "q3")),
              ([("q3", "1", "3")], ({"q1": 4, "q2": 4, "q3": 4}, "q1")), ([("q1", "4", "3")], ({"q1": 7, "q2": 4, "q3": 4}, "q2"))]
    for day, (sent, cursor) in enumerate(expect):
        code, out, state, plan, md, report = paged_day(env, day, cfg)
        assert code == 0 and searches(env) == sent and at_pages(env) == cursor, day
    assert "：第 1 组第 4～6 页；下次从第 2 组起" in md


def test_a_search_that_says_there_is_no_more_starts_again_from_page_1(env):  # noqa: F811
    queries = paged_queries(("q1", 4), ("q2", 4))
    env.scenario(paged_scenario({"q1": 6, "q2": 50}))
    cfg = paged_config(env, 8, queries=queries)
    paged_day(env, 0, cfg)
    assert searches(env) == [("q1", "1", "4"), ("q2", "1", "4")] and at_pages(env, queries) == ({"q1": 5, "q2": 5}, "q1")
    code, out, state, plan, md, report = paged_day(env, 1, cfg)
    assert searches(env) == [("q1", "5", "4"), ("q2", "5", "4")]
    assert plan["douyin"]["pages"]["groups"][0] == {"group": 1, "from": 5, "pages": 2, "next": 1, "ended": True}, "pages 5 and 6: the end"
    assert plan["douyin"]["pages"]["read"] == 6 and at_pages(env, queries) == ({"q1": 1, "q2": 9}, "q1")
    assert "第 1 组第 5～6 页（读完了，下次从第 1 页起）、第 2 组第 5～8 页" in md
    paged_day(env, 2, cfg)
    assert searches(env) == [("q1", "1", "4"), ("q2", "9", "4")]


def test_a_rate_limit_at_a_later_search_keeps_what_the_earlier_ones_read_and_says_so(env, monkeypatch):  # noqa: F811
    env.scenario(paged_scenario(square_walls={"2": [76, DY_RATE]}))
    texts = told_texts(monkeypatch)
    code, out, state, plan, md, report = paged_day(env, 0, paged_config(env, 10), relay=True)
    assert code == 0 and out["ended"] == "off" and out["plan_id"], out
    assert searches(env) == [("q1", "1", "4"), ("q2", "1", "4")], "the third is not asked after the wall"
    note = ("抖音达人广场第 2 组搜索被限流（[RISK_CONTROL] authors-square page 1: rate-limit — the platform said: 访问过于频繁，请稍后再试）："
            "这份清单只读了 4 / 10 页，后面的组这次不搜，用已经读到的人出清单；第 2 组下次还从第 1 页读")
    assert plan["notes"][0] == note and plan["douyin"]["found"] == 8, "the first search's 8 rows are on the list's way"
    assert plan["douyin"]["pages"]["stopped"] == {"group": 2, "from": 1, "said": DY_RATE.splitlines()[0]}
    assert len(lookups_of(env)) == 8, "the list went on with them: their buttons, their 聚水潭 look-ups"
    assert at_pages(env) == ({"q1": 5, "q2": 1, "q3": 1}, "q2"), "the one that was stopped keeps its page and goes first"
    assert state["plan"]["dy_pages"] == {"budget": 10, "read": 4, "next_group": 2, "stopped": 2}
    lines = report.splitlines()
    assert "  - 抖音达人广场的搜索读了 4 / 10 页（find.dy_page_budget），第 2 组被限流、停在那里；下次从第 2 组起" in lines
    assert f"  - {note}" in lines and f"- **{note}**" in md
    assert "· 抖音搜索读了 4/10 页（第 2 组被限流，停在那里）" in texts[-1].splitlines()
    env.scenario(paged_scenario())
    paged_day(env, 1, paged_config(env, 10))
    assert searches(env) == [("q2", "1", "4"), ("q3", "1", "4"), ("q1", "5", "2")]


def lookups_of(env):  # noqa: F811
    return [c["args"][2] for c in env.calls() if c["args"][:1] == ["lookup"]]


def test_a_rate_limit_at_the_first_search_stops_the_list_as_before_and_the_retry_reads_the_same_pages(env, monkeypatch):  # noqa: F811
    env.scenario(paged_scenario(square_walls={"1": [76, DY_RATE]}))
    texts = told_texts(monkeypatch)
    clock = Clock(TEN)
    cfg = paged_config(env, 10, send=True, rate_limit_retry_min=30)
    rc, out = day_now(env, clock, "--relay-config", "x", config=cfg)
    assert rc == 5 and out["ended"] == "retry" and out["retry_at"] == "2026-11-19T10:30:00+08:00"
    assert searches(env) == [("q1", "1", "4")] and dy_cursor(env) is None
    state = day_state(env)
    assert state["rate_retry"] == {"at": "2026-11-19T10:30:00+08:00", "why": state["ended"]["why"], "wall": "rate-limit",
                                   "set_at": "2026-11-19T10:00:00+08:00", "used": False}
    assert state["plan"] == {"failed": "清单没出成：平台说停", "at": "2026-11-19T10:00:00+08:00"}
    assert "· 10:30 自动再试一次（今天只再试这一次；还被限流就等人看）" in texts[0].splitlines()
    fresh(env)
    env.scenario(paged_scenario())
    clock.now = TEN.replace(minute=30)
    rc, out = day_now(env, clock, "--relay-config", "x", config=cfg)
    assert rc == 0 and searches(env) == [("q1", "1", "4"), ("q2", "1", "4"), ("q3", "1", "2")], "the same pages as the failed list"
    assert at_pages(env) == ({"q1": 5, "q2": 5, "q3": 3}, "q3")


@pytest.mark.parametrize("case, code, said, last", [
    ("verification", 76, DY_VERIFY, None),
    ("untold", 76, "[RISK_CONTROL] authors-square page 1: the platform answered oddly", None),
    ("login", 77, "[SESSION_EXPIRED] the answer came from a login page", None),
    ("account", 79, "[IDENTITY_MISMATCH] another shop is logged in", None),
    ("no-rows-before", 76, DY_RATE, {"q1": 0, "q2": 20, "q3": 20}),
], ids=["verification", "untold", "login", "account", "rate-limit-with-no-rows-before"])
def test_any_other_stop_at_a_later_search_stops_the_list_as_before(env, case, code, said, last):  # noqa: F811
    env.scenario(paged_scenario(last, square_walls={"2": [code, said]}))
    rc, out, state, plan, md, report = paged_day(env, 0, paged_config(env, 10))
    assert rc == code and out["ended"] == "stopped" and plan is None, case
    assert state["plan"]["failed"] == "清单没出成：平台说停" and searches(env) == [("q1", "1", "4"), ("q2", "1", "4")]
    assert dy_cursor(env) is None, "nothing moved on"


def test_an_old_douyin_command_line_fails_the_list_in_one_sentence_and_moves_nothing_on(env, monkeypatch):  # noqa: F811
    env.scenario(paged_scenario(square_old_cli=True))
    texts = told_texts(monkeypatch)
    rc, out, state, plan, md, report = paged_day(env, 0, paged_config(env, 10), relay=True)
    why = ("清单没出成：抖音命令行太旧，不认 --page-from（find.dy_page_budget 开着时要用它，接着上次的页往下读）："
           "先更新抖音命令行（douyin-engineering）再出清单，或者把 find.dy_page_budget 改回 0；这次什么都没往后翻")
    assert rc == 0 and out["plan_failed"] == why and state["plan"]["failed"] == why and plan is None
    assert searches(env) == [("q1", "1", "4")] and dy_cursor(env) is None
    assert not [c for c in env.calls() if c["args"][:2] == ["buyin", "author-invite-status"]], "nothing more is asked"
    assert f"- 清单：{why}" in report.splitlines() and texts[-1].splitlines()[1:3] == [f"· 清单：{why}", "· 挑人：发 0、最后发 0、等人定 0、不发 0"]
    # (with the budget off the same old command line makes the list, as it always did)
    rc, out, state, plan, md, report = paged_day(env, 1, paged_config(env, 0))
    assert rc == 0 and plan and searches(env) == [("q1", None, "4"), ("q2", None, "4"), ("q3", None, "4")]


def test_a_list_that_fails_or_is_stopped_after_its_searches_moves_no_search_on(env):  # noqa: F811
    env.scenario(paged_scenario())
    cfg = paged_config(env, 10)
    paged_day(env, 0, cfg)
    cursor = env.tmp / "home" / "day" / tool.DY_CURSOR_FILE
    before = cursor.read_bytes()
    env.scenario(paged_scenario(exits={"lookup": 77}))
    rc, out, state, plan, md, report = paged_day(env, 1, cfg)
    assert rc == 77 and plan is None and searches(env) == [("q3", "3", "4"), ("q1", "5", "4"), ("q2", "5", "2")]
    assert cursor.read_bytes() == before, "a failed list moves nothing on"
    # stopped (the worker restarts) between two searches: nothing moved on either
    fresh(env)
    env.scenario(paged_scenario())
    asked = {"stop": False, "searches": 0}

    def runner(argv, **kw):
        done = subprocess.run(argv, **kw)
        if argv[2:4] == ["buyin", "authors-square"]:
            asked["searches"] += 1
            asked["stop"] = asked["searches"] == 2
        return done
    clock = Clock(DAY + timedelta(days=2))
    run = tool.DayRun(tool.load_config(cfg), tool.Ledger(env.tmp / "ledger", clock=clock), send=False, runner=runner, sleep=clock.sleep,
                      clock=clock, stopping=lambda: asked["stop"])
    assert run.run()["ended"] == "interrupted" and asked["searches"] == 2
    assert cursor.read_bytes() == before
    # the same pages again the next time
    paged_day(env, 3, cfg)
    assert searches(env) == [("q3", "3", "4"), ("q1", "5", "4"), ("q2", "5", "2")]


def test_a_search_whose_filters_changed_starts_again_from_page_1_and_its_own_pages_do_not_count(env):  # noqa: F811
    env.scenario(paged_scenario())
    paged_day(env, 0, paged_config(env, 12))
    assert at_pages(env) == ({"q1": 5, "q2": 5, "q3": 5}, "q1")
    changed = [PAGED[0], {"args": ["buyin", "authors-square", "--category=q2", "--fans-min=6000", "--pages=4"]}, PAGED[2]]
    paged_day(env, 1, paged_config(env, 12, queries=changed))
    assert searches(env) == [("q1", "5", "4"), ("q2", "1", "4"), ("q3", "5", "4")]
    assert at_pages(env, changed) == ({"q1": 9, "q2": 5, "q3": 9}, "q1"), "the old q2 is gone from the cursor"
    fewer = [paged_queries(("q1", 2))[0], *changed[1:]]          # (only its --pages: the same search)
    paged_day(env, 2, paged_config(env, 12, queries=fewer))
    assert searches(env) == [("q1", "9", "2"), ("q2", "5", "4"), ("q3", "9", "4")]


# ── find.named: the creators the operator names (2026-11-25) ─────────────────
# Every 抖音号 below is made up.

from test_creator_invite import TOOL, boss, lookups, status_calls  # noqa: E402

NAMED_WHY = "运营点名要发（find.named）"

EVERY_PICK_RULE = [
    ({"flags": ["帽子占比 60%：可能自己做帽子，发之前看一眼她的橱窗"]}, None, {}),
    ({"brand_top_share": None}, {"brandTop": [{"name": "牌甲", "ratio": 0.6}], "secondCategoryTop": [{"name": "帽子配饰", "ratio": 0.9}]}, {}),
    ({"brand_top_share": 60.0, "category_goods": "美妆/服饰内衣"}, None, {}),
    ({"category_goods": "珠宝文玩"}, None, {}),
    ({"nickname": "某某女鞋馆"}, None, {}),
    ({"level": 1}, None, {}),
    ({"level": 2, "avg_price": 199.0}, None, {}),
    ({"level": 2, "avg_price": 250.0, "sales30d": "25万~50万"}, None, {}),
    ({"fans": 9999}, None, {}),
    ({"fans": 20000, "sales30d": "无数据"}, None, {}),
    ({"level": 4, "fans_crowd": "Z世代"}, None, {}),
    ({"female_share": 79.9}, None, {}),
    ({"avg_price": 149.0}, None, {}),
    ({"source": "聚水潭", "avg_price": 250.0, "fans": 400000}, None, {}),
    ({"source": "聚水潭", "avg_price": 200.0, "fans": 299999}, None, {}),
    ({"brand_top": "某某牌", "brand_top_share": 95.0}, None, {}),
    ({"nickname": "林知夏Summer", "brand_top": "林知夏", "brand_top_share": 45.0}, None, {"own_label_min": 40}),
    ({"nickname": "某某服饰商贸"}, None, {}),
    ({"brand_top": None, "brand_top_share": None}, None, {}),
    ({"level": 2, "avg_price": 260.0, "sales30d": "50万~75万"}, None, {}),
    ({"fans": 1500000}, None, {}), ({"level": 5}, None, {}), ({"avg_price": 600.0}, None, {}),
]


@pytest.mark.parametrize("over, portraits, picks", EVERY_PICK_RULE, ids=[
    "own-hats", "one-brand-accessories", "one-brand-not-clothing", "no-clothing", "shoe-name", "lv1", "lv2-cheap", "lv2-small-sales",
    "fans-under-10k", "fans-10-30k-no-sales", "crowd", "female", "price", "jst-price", "jst-fans", "b-one-brand", "a-own-label",
    "c-company", "d-brand-unknown", "e-lv2", "f-late-fans", "f-late-lv5", "f-late-price"])
def test_a_named_one_is_sent_whatever_pick_rule_would_keep_her_out_hold_her_or_send_her_last(over, portraits, picks):
    c = pc("dy_name01", **over)
    p = {"dy_name01": portraits} if portraits else {}
    assert tool.decide(c, {**PICKS, **picks}, p) != ("send", "", ""), "the rule bites when she is not named"
    assert tool.decide(c, {**PICKS, **picks}, p, named={"dy_name01"}) == ("send", "named", NAMED_WHY)


def test_named_ones_go_first_in_the_days_order_and_the_ledger_and_drop_ids_still_hold():
    old = plan_of("P20261118-1000-aaaa", pc("dy_o_lv4", level=4, avg_price=320.0), pc("Dy_Twin", nickname="旧清单里的她"),
                  at=NOW - timedelta(days=1))
    new = plan_of("P20261119-0930-bbbb", pc("dy_n_lv3"), pc("dy_boss_late", fans=1500000), pc("dy_boss_out", female_share=50.0),
                  pc("dy_twin", nickname="点名的她"), pc("dy_boss_led"), pc("dy_boss_drop"), pc("dy_plain_late", fans=1500000))
    named = frozenset(a.casefold() for a in ("dy_boss_late", "dy_boss_out", "DY_TWIN", "dy_boss_led", "dy_boss_drop"))
    picked = tool.pick_day([old, new], {"DY_BOSS_LED"}, PICKS, {}, drop_ids={"DY_BOSS_DROP"}, named=named)
    assert picked["order"] == ["Dy_Twin", "dy_boss_late", "dy_boss_out", "dy_o_lv4", "dy_n_lv3", "dy_plain_late"], \
        "the named ones first (the earlier plan's row of one written twice), never last; then the others as before"
    d = picked["decisions"]
    assert "dy_twin" not in d and (d["Dy_Twin"]["plan_id"], d["Dy_Twin"]["rule"], d["Dy_Twin"]["named"]) == ("P20261118-1000-aaaa", "named", True)
    assert (d["dy_boss_late"]["decision"], d["dy_boss_late"]["why"]) == ("send", NAMED_WHY) and d["dy_plain_late"]["decision"] == "late"
    assert (d["dy_boss_led"]["decision"], d["dy_boss_led"]["rule"]) == ("out", "ledger"), "the ledger, in any case"
    assert (d["dy_boss_drop"]["decision"], d["dy_boss_drop"]["rule"]) == ("out", "drop_ids"), "rules.drop_ids, in any case"
    assert "named" not in d["dy_n_lv3"]
    assert tool.pick_day([old, new], set(), PICKS, {}) == tool.pick_day([old, new], set(), PICKS, {}, named=frozenset()), "none named: as before"


def named_day_config(env, named, top=None, **day):  # noqa: F811
    return env.write_config(find={**tool.DEFAULT_FIND, "queries": [{"fans_min": 5000, "fans_max": 200000, "pages": 2}],
                                  "dy_queries": [SQUARE], "dy_lookup_max": 200, "named": list(named)},
                            wait_between=[15, 15], plan_max_age_days=3, day={"count": 50, **day}, **(top or {}))


def named_day_scenario(names, named, **over):
    """``day_scenario`` (the 抖音 route) plus the named ones' look-ups: 70 % women (the picks want 80) and LV2 at 199 a
    piece (the picks keep LV2 under 200 out), no brand list (the picks would hold her)."""
    s = day_scenario(names, **over)
    s["lookup"].update({named[0]: boss(named[0], 90000, sex="女性 70.00%"), named[1]: boss(named[1], 90000, level=2, avg=199.0)})
    return s


def test_the_day_sends_the_named_ones_first_whatever_the_picks_and_each_one_as_every_card(env):  # noqa: F811
    names, named = ids(3), ["dy_boss_1", "dy_boss_2"]
    env.scenario(named_day_scenario(names, named))
    clock = Clock(DAY.replace(hour=10))
    code, out = day_now(env, clock, config=named_day_config(env, named, send=True))
    assert code == 0, out
    assert executed(env) == named + names and out["stopped"] == "今天能发的都发了"
    picks = day_state(env)["picks"]
    for a in named:
        assert (picks[a]["decision"], picks[a]["rule"], picks[a]["why"], picks[a]["named"]) == ("send", "named", NAMED_WHY, True), a
    events = [(r.get("event"), r.get("aweme_id")) for r in tool.Ledger(env.tmp / "ledger").records()]
    for a in named:
        assert events.index(("attempt", a)) < events.index(("result", a)), "the attempt line before the send, as every card"
    previews = [c["args"] for c in env.calls() if c["args"][:2] == ["buyin", "author-invite"] and "--execute" not in c["args"]]
    assert previews[0][2] == "--aweme-id=dy_boss_1", "a preview first, bound to the execution, as every card"
    # the next day: she got her card, so she is neither looked up nor read again
    fresh(env)
    clock.now = DAY.replace(hour=10) + timedelta(days=1)
    code, out = day_now(env, clock, config=named_day_config(env, named, send=True))
    assert code == 0 and not set(named) & set(lookups(env)) and not set(named) & {a for ids_ in status_calls(env) for a in ids_}


@pytest.mark.parametrize("case", ["rolling", "daily-cap", "weekly", "hours", "stop-76", "stop-77"])
def test_for_the_named_ones_the_caps_the_hours_and_the_stops_still_hold(env, case):  # noqa: F811
    names, named = ids(2), ["dy_boss_1", "dy_boss_2"]
    over = {"exits": {"dy_boss_1:preview": int(case[-2:])}} if case.startswith("stop") else {}
    env.scenario(named_day_scenario(names, named, **over))
    clock = Clock(DAY.replace(hour=20, minute=30) if case == "hours" else DAY.replace(hour=10))
    if case == "weekly":
        led = tool.Ledger(env.tmp / "ledger")
        led.append({"event": "attempt", "attempt": "w1", "aweme_id": "dy_week01", "plan_id": "Pold", "at": "2026-11-17T09:00:00+08:00"})
        led.append({"event": "result", "attempt": "w1", "aweme_id": "dy_week01", "sent": True, "at": "2026-11-17T09:00:01+08:00"})
    day = {"rolling": {"rolling_cap": 1}}.get(case, {})
    top = {"daily-cap": {"daily_cap": 1}, "weekly": {"weekly_cap": 1}}.get(case)
    code, out = day_now(env, clock, config=named_day_config(env, named, top=top, send=True, **day))
    sent = executed(env)
    if case in ("rolling", "daily-cap"):
        assert code == 0 and sent == ["dy_boss_1"] and out["stopped"] == "滚动 24 小时里已经 1 张（上限 1），到 20:00 腾不出位置", out
    elif case == "weekly":
        assert sent == [] and out["stopped"].startswith("我们自己的每周上限 1 到了") and day_state(env)["ended"]["kind"] == "stopped"
    elif case == "hours":
        assert code == 0 and sent == [] and out["stopped"].startswith("清单出来的时候已经过了今天的发卡时段")
        assert not [c for c in env.calls() if c["args"][:2] == ["buyin", "author-invite"]]
    else:
        assert code == int(case[-2:]) and sent == [] and day_state(env)["ended"]["kind"] == "stopped", out


def test_the_days_report_and_its_wechat_text_say_who_was_named_with_the_last_4_only(env, monkeypatch):  # noqa: F811
    texts = told_texts(monkeypatch)
    names, named = ids(2), ["dy_boss_1", "dy_boss_2", "dy_boss_led", "dy_boss_talk"]
    led = tool.Ledger(env.tmp / "ledger")
    led.append({"event": "attempt", "attempt": "l1", "aweme_id": "DY_BOSS_LED", "plan_id": "Pold", "at": "2026-11-10T10:00:00+08:00"})
    env.scenario(named_day_scenario(names, named, status={"dy_boss_talk": 2}))
    clock = Clock(DAY)
    code, out = day_now(env, clock, "--relay-config", "x", config=named_day_config(env, named))
    assert code == 0 and out["picks"]["send"] == 4, out
    line = [l for l in report_md(env).splitlines() if l.startswith("- 运营点名")]
    assert line == ["- 运营点名（find.named：清单和挑人的规则不看、排在最前、不占 --count；台账、rules.drop_ids、按钮、上限照旧）："
                    "点名 4 位，进清单 2 位；没进的 2 位：…_led：台账里已经邀约过（或不知道上次发出去没有）；"
                    "…talk：平台状态不是「邀约带货」：继续沟通 · 待回复 (status 2)（以后不再查她）"]
    wechat = [l for l in texts[-1].splitlines() if l.startswith("· 点名")]
    assert wechat == ["· 点名 4 位，进清单 2 位；没进：…_led：台账里已经邀约过（或不知道上次发出去没有）；…talk：平台状态不是「邀约带货」：继续沟通 · 待回复"], \
        "each reason cut to 24 characters"
    for a in named:
        assert a.casefold() not in texts[-1].casefold() and a.casefold() not in line[0].casefold(), a
    assert day_state(env)["plan"]["named"]["listed"] == 2
    # more than six not listed: six named, the rest 「见日报」
    many = [f"dy_gone{i:02d}" for i in range(8)]
    env.scenario(day_scenario([], status={a: 2 for a in many}))
    fresh(env)
    clock.now = DAY + timedelta(days=1)
    code, out = day_now(env, clock, "--relay-config", "x", config=named_day_config(env, many))
    wechat = [l for l in texts[-1].splitlines() if l.startswith("· 点名")][0]
    assert wechat.startswith("· 点名 8 位，进清单 0 位；没进：…ne00：") and wechat.endswith("；另 2 位见日报") and wechat.count("…ne") == 6


def test_a_rate_limited_search_on_a_sending_day_with_named_ones_sends_them_and_waits_for_no_retry(env, monkeypatch):  # noqa: F811
    texts = told_texts(monkeypatch)
    names, named = ids(3), ["dy_boss_1", "dy_boss_2"]
    s = walled(names)
    s["lookup"].update({a: boss(a, 90000) for a in named})
    env.scenario(s)
    clock = Clock(TEN)
    code, out = day_now(env, clock, "--relay-config", "x", config=named_day_config(env, named, send=True, rate_limit_retry_min=30))
    assert code == 0 and executed(env) == named, out
    state = day_state(env)
    assert "rate_retry" not in state and state["ended"]["kind"] == "done"
    assert "抖音达人广场第 1 组搜索被限流" in report_md(env)
    assert "· 点名 2 位，进清单 2 位（抖音达人广场的搜索被限流：这份清单只有点名的和已经读到的人）" in texts[-1].splitlines()
    # find.dy_page_budget on: the first search rate-limited, the named ones make the list, no search page moves on
    env2, named = env.tmp / "home2", ["dy_boss_3", "dy_boss_4"]          # (the first two got their cards above)
    s = paged_scenario(square_walls={"1": [76, DY_RATE]})
    s["lookup"].update({a: boss(a, 90000) for a in named})
    env.scenario(s)
    fresh(env)
    cfg = env.write_config(find={**tool.DEFAULT_FIND, "queries": [{"fans_min": 5000, "fans_max": 200000, "pages": 2}], "dy_queries": PAGED,
                                 "dy_lookup_max": 200, "dy_page_budget": 10, "named": named},
                           wait_between=[15, 15], plan_max_age_days=3, day={"count": 50}, home=str(env2))
    code, out = day_now(env, Clock(TEN), config=cfg)
    assert code == 0 and out["plan_id"], out
    plan = json.loads((env2 / "plans" / f"plan-{out['plan_id']}.json").read_text(encoding="utf-8"))
    assert [c["aweme_id"] for c in plan["creators"]] == named and plan["douyin"]["pages"]["stopped"]["group"] == 1
    cursor = json.loads((env2 / "day" / tool.DY_CURSOR_FILE).read_text(encoding="utf-8"))
    assert set(cursor["next"].values()) == {1} and cursor["turn"] == tool.dy_key(PAGED[0]["args"]), "the same pages next time"


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python")
def test_named_ones_run_on_the_macs_python_3_9(env):  # noqa: F811
    names, named = ids(2), ["dy_boss_1", "dy_boss_2", "dy_boss_talk"]
    env.scenario(named_day_scenario(names, named, status={"dy_boss_talk": 2}))
    cfg = named_day_config(env, named, send=True)
    done = subprocess.run(["/usr/bin/python3", str(TOOL), "plan", "--config", cfg, "--count", "1", "--out-dir", str(env.tmp / "p39"),
                           "--ledger-dir", str(env.tmp / "l39")], capture_output=True, text=True, timeout=120, env={**os.environ})
    assert done.returncode == 0, done.stderr
    out = json.loads(done.stdout)
    plan = json.loads(Path(out["files"]["json"]).read_text(encoding="utf-8"))
    assert [c["aweme_id"] for c in plan["creators"]] == ["dy_boss_1", "dy_boss_2", names[0]] and out["named"] == {"asked": 3, "listed": 2}
    assert "点名 3 位，进清单 2 位" in Path(out["files"]["md"]).read_text(encoding="utf-8")
    assert set(json.loads((env.tmp / "l39" / "named-final.json").read_text(encoding="utf-8"))["creators"]) == {"dy_boss_talk"}
    env.log.unlink()
    done = subprocess.run(["/usr/bin/python3", str(TOOL), "day", "--config", cfg, "--no-send", "--ledger-dir", str(env.tmp / "ledger")],
                          capture_output=True, text=True, timeout=120, env={**os.environ})
    assert done.returncode == 0, done.stderr
    out = json.loads(done.stdout)
    assert out["picks"]["send"] == 4 and not executed(env) and "点名 3 位，进清单 2 位" in Path(out["report"]).read_text(encoding="utf-8")


@pytest.mark.parametrize("key,bad", [
    ("high_value_price_min", [-1, 100001, True]), ("high_value_fans_price_min", [-1, 501]),
    ("female_min_high_price", [-1, 101]), ("hold_own_hat", [1, "false", None]),
    ("hat_competitor_words", ["(", False, 1]), ("hat_competitor_brand_min", [101, -1]),
    ("hat_buyer_brand_max", [101, -1]), ("extra_category_price_min", [-1, 100001]),
    ("allowed_categories", [[], "服饰内衣", [" "], [1], None]),
    ("late_level_fans_min", [-1, 1.5, 10 ** 10 + 1]), ("score_profile", ["v1", "V2", 2, None]),
])
def test_optional_picks_validation(key, bad):
    for value in bad:
        with pytest.raises(tool.ToolError, match=key):
            tool.load_picks({key: value})


@pytest.mark.parametrize("band,low", [
    ("500元以上", 500), ("200-500元", 200), ("客单价100-200元 30%", 100), ("25元以下", 0), ("未知", None),
])
def test_legacy_plan_price_band_fallback(band, low):
    assert tool._fans_price_low({"fans_price": band}) == low
    assert tool._fans_price_low({"fans_price": band, "fans_price_low": 0}) == 0


def test_high_value_relaxes_only_unknown_sales_and_female_threshold():
    c = pc("fake_value", level=2, fans=10000, sales30d="无数据", female_share=70)
    p = tool.load_picks({"high_value_price_min": 300, "high_value_fans_price_min": 200, "female_min_high_price": 70})
    assert not tool._is_high_value(c, PICKS) and tool._is_high_value(c, p)
    assert tool.decide(c, p, {})[:2] == ("held", "lv2")
    assert tool.decide(c, {**p, "hold_lv2": False}, {})[0] == "send"
    for change, reason in [
        ({"avg_price": 299}, "LV2月销不到50万"), ({"fans_price": None}, "LV2月销不到50万"),
        ({"fans_price_low": 199}, "LV2月销不到50万"), ({"sales30d": "49万~50万"}, "LV2月销不到50万"),
        ({"sales30d": "0万~1万"}, "LV2月销不到50万"), ({"female_share": 69.9}, "女粉<70%"),
        ({"fans": 9999}, "粉丝<1万"), ({"level": 3, "fans_price": None}, "粉丝1-3万没有月销数据"),
    ]:
        assert tool.why_out({**c, **change}, p, {}) == reason
    assert tool._is_high_value({**c, "fans_price": None}, {**p, "high_value_fans_price_min": 0})
    for minimum in (0, 90):
        assert tool.why_out(c, {**p, "female_min_high_price": minimum}, {}) == "女粉<80%"


def test_hat_buyers_competitors_and_review_boundaries():
    c = pc("fake_hat", flags=["帽子占比 95%：可能自己做帽子"], brand_top_share=29.9)
    p = tool.load_picks({"hold_own_hat": True, "hat_competitor_words": "帽厂|HATWORKS",
                         "hat_competitor_brand_min": 70, "hat_buyer_brand_max": 30})
    assert decide(c)[2] == "像自己做帽子"
    assert tool.decide(c, p, {})[0] == "send"
    assert tool.why_out({**c, "nickname": "测试HatWorks"}, p, {}) == "像自己做帽子（帽厂/自有帽牌）"
    assert tool.why_out({**c, "brand_top_share": 70}, p, {}) == "像自己做帽子（单品牌 70%：某某牌）"
    for share in (30, 69.9):
        middle = {**c, "brand_top_share": share}
        assert tool.why_out(middle, p, {}) == ""
        assert tool.decide(middle, p, {}) == ("held", "own_hat", "帽子占比高：待人工确认非帽厂同行")
        assert tool.decide({**middle, "nickname": "测试商贸"}, p, {})[:2] == ("out", "company")
    assert decide(c, hold_own_hat=True)[1] == "own_hat"
    assert tool.decide({**c, "flags": [], "nickname": "测试帽厂"}, p, {})[0] == "send"


def test_hat_unknown_rechecks_before_manual_review():
    c = pc("fake_retry", flags=["可能自己做帽子"], brand_top_share=None, brand_top=None)
    p = tool.load_picks({"hold_own_hat": True, "hat_competitor_brand_min": 70, "hat_buyer_brand_max": 30})
    assert tool.decide(c, p, {})[:2] == ("held", "brand_unknown")
    assert tool.decide(c, {**p, "hold_brand_unknown": False}, {})[:2] == ("held", "own_hat")
    for ratio, result in [(0.2, ("send", "")), (0.4, ("held", "own_hat")), (0.7, ("out", "make_only"))]:
        found = {"fake_retry": portrait("测试帽牌", ratio)}
        assert tool.decide(c, p, found, asked_again={"fake_retry"})[:2] == result


def test_extra_categories_apply_price_only_without_clothing():
    p = tool.load_picks({"allowed_categories": ["服饰内衣", "钟表配饰", "鞋靴箱包"], "extra_category_price_min": 300})
    c = pc("fake_extra", category_goods="钟表配饰")
    assert tool.why_out(c, PICKS, {}) == "不卖服饰"
    assert tool.why_out(c, p, {}) == ""
    assert tool.why_out({**c, "category_goods": "美妆"}, p, {}) == "类目不符"
    for price in (None, 299.9):
        assert tool.why_out({**c, "avg_price": price}, p, {}) == "跨类目件单价<300"
        for goods in ("鞋靴箱包/服饰内衣", None, "", "None"):
            assert tool.why_out({**c, "avg_price": price, "category_goods": goods}, p, {}) == ""


@pytest.mark.parametrize("main,second", [("钟表配饰", "时尚眼镜"), ("鞋靴箱包", "女鞋"), ("鞋靴箱包", "箱包")])
def test_pick_brand_category_priority_and_accessory_veto(main, second):
    p = tool.load_picks({"allowed_categories": ["服饰内衣", main], "accessory_words": ["帽"]})
    c = pc("fake_cat", brand_top_share=60, category_goods=main)
    assert tool.brand_out(c, p, {}) == ""
    c["brand_second_cat"] = second
    only_other = {"fake_cat": {"secondCategoryTop": [{"name": "其他", "ratio": 1}]}}
    assert tool.pick_brand(c, only_other)[2] == second and tool.brand_out(c, p, only_other) == ""
    assert tool.brand_out(c, {**p, "accessory_words": [second]}, {}) == "一个牌子而且主卖配饰/箱包"
    assert tool.brand_out(c, {**p, "allowed_categories": ["服饰内衣"]}, {}) == "一个牌子而且主卖的不是服装"
    fresh = {"fake_cat": {"secondCategoryTop": [{"name": "其他", "ratio": 0.6}, {"name": second, "ratio": 0.1},
                                               {"name": "美妆", "ratio": 0.3}]}}
    assert tool.pick_brand(c, fresh)[2] == "美妆" and tool.brand_out(c, p, fresh) == "一个牌子而且主卖的不是服装"


def test_late_switches_are_independent_and_fan_floor_only_applies_to_level():
    off = tool.load_picks({"late_fans": 0, "late_level": 0, "late_price": 0, "late_level_fans_min": 20000})
    c = pc("fake_late", level=5, fans=20000, avg_price=600)
    assert not tool.is_late(c, off) and not tool.is_late({}, off)
    for key, value in (("late_fans", 20000), ("late_level", 5), ("late_price", 600)):
        assert tool.is_late(c, {**off, key: value})
    assert not tool.is_late({**c, "fans": 19999}, {**off, "late_level": 5})
    assert tool.is_late({**c, "fans": 19999}, {**off, "late_price": 600})
    assert tool.decide(c, {**off, "late_level": 5}, {}) == ("late", "late", "最后发（LV5 且粉丝 ≥ 2万）")


def test_score_profile_changes_group_order_without_changing_legacy():
    old = pc("fake_old", fans=400000)
    new = pc("fake_new", nickname="极简主理人", fans=10000, fans_price="500元以上", fans_crowd="新锐白领",
             category_goods="服饰内衣/鞋靴箱包", avg_price=600, brand_top_share=50)
    assert tool.pick_score(old) == tool.pick_score(old, "legacy") == 6
    assert tool.pick_score(new, "v2") == 9
    plans = [plan_of("Ptest", old, new)]
    legacy = tool.pick_day(plans, set(), tool.load_picks({"late_price": 0}), {})
    v2 = tool.pick_day(plans, set(), tool.load_picks({"score_profile": "v2", "late_price": 0}), {})
    assert legacy["order"] == ["fake_old", "fake_new"]
    assert v2["order"] == ["fake_new", "fake_old"] and v2["decisions"]["fake_new"]["score"] == 9


def test_v2_score_boundaries_and_style_counted_once():
    c = pc("fake_score", fans=300000, avg_price=200, channel="视频", fans_crowd="都市银发")
    assert tool.pick_score(c, "v2") == 4
    for change, expected in [
        ({"fans": 300001}, 3), ({"fans": 9999}, 3), ({"avg_price": 600.1}, 3), ({"avg_price": None}, 3),
        ({"fans_crowd": "精致妈妈"}, 5), ({"fans_crowd": "资深中产"}, 5), ({"nickname": "设计师买手"}, 5),
        ({"brand_top_share": 50}, 5), ({"brand_top_share": 49.9}, 4), ({"brand_top_share": 60, "category_goods": "其他"}, 4),
        ({"nickname": "私服", "brand_top_share": 50, "category_goods": "服饰内衣/配饰"}, 6),
    ]:
        assert tool.pick_score({**c, **change}, "v2") == expected


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system Python")
def test_optional_rules_day_system_python(env):  # noqa: F811
    names = ids(2)
    s = day_scenario(names)
    for i, name in enumerate(names):
        s["lookup"][name].update(row(name, 20000, nick=f"测试主理人-{i}", level=2, hidden=True, price="客单价200-500元",
                                     sex="女性 70%", hat="95%" if i else "10%"))
    env.scenario(s)
    cfg = env.write_config(find={**tool.DEFAULT_FIND, "dy_queries": [SQUARE]},
                           rules={"matrix_min": 0, "suspect_hat_share": 0, "single_brand_max": 0, "fetch_brand_portrait": True,
                                  "hidden_sales_price_ok": 200, "own_clothing_words": "主理人"},
                           templates={"own_clothing": "邀约{品牌}搭配"},
                           picks={"score_profile": "v2", "high_value_price_min": 300, "high_value_fans_price_min": 200,
                                  "female_min_high_price": 70, "hold_lv2": False, "hold_own_hat": True})
    done = subprocess.run(["/usr/bin/python3", str(TOOL), "day", "--config", cfg, "--no-send",
                           "--ledger-dir", str(env.tmp / "ledger")], capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr
    out = json.loads(done.stdout)
    assert out["picks"] == {"send": 1, "late": 0, "held": 1, "out": 0} and not executed(env)
    plan = tool.load_plan(env.tmp / "home" / "plans" / f"plan-{out['plan_id']}.json")
    assert [c["aweme_id"] for c in plan["creators"] if c.get("template") == "own_clothing"] == names[:1]

"""src/agent/dossier.py: the creator dossier store and its six rules (each one has tests below).

Everything is invented: names, accounts, chat refs, phone and ID numbers (written in parts so no phone-like run sits in
the source).  The tools are in test_agent_dossier_tools.py, the one-time import in test_agent_dossier_import.py.
"""

import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

from src.agent.dossier import Dossiers, DossierError, akey, norm

ROOT = Path(__file__).resolve().parents[1]
PHONE = "139" "0000" "1111"
ID_CARD = "110105" "19491231" "002" "X"
UID = "7000000000001234"
REF1, REF2 = "0123456789ab", "ba9876543210"


@pytest.fixture
def d(tmp_path):
    store = Dossiers(tmp_path / "agent" / "dossiers.db")
    yield store
    store.close()


def fact(d, cid, kind="dy_no", value="test_dy_01", **kw):
    kw.setdefault("source", f"群「测试群」ref {REF1}")
    kw.setdefault("who", "她")
    return d.add_fact(cid, kind, value, **kw)


# ── the file ─────────────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.skipif(sys.platform == "win32", reason="file modes")
def test_the_database_file_is_private(tmp_path):
    path = tmp_path / "deep" / "er" / "dossiers.db"
    Dossiers(path).close()
    assert path.stat().st_mode & 0o777 == 0o600
    os.chmod(path, 0o644)
    Dossiers(path).close()                       # opened again: made private again
    assert path.stat().st_mode & 0o777 == 0o600


# ── rule 1: no fact without a source and a who ───────────────────────────────────────────────────────────────────────

def test_rule1_a_fact_needs_a_source_and_a_who(d):
    cid = d.create("小美")
    for kw in ({"source": "", "who": "她"}, {"source": "   ", "who": "她"}, {"source": None, "who": "她"},
               {"source": "聊天", "who": ""}, {"source": "聊天", "who": "路人"}, {"source": "聊天", "who": None}):
        with pytest.raises(DossierError):
            d.add_fact(cid, "dy_no", "test_dy_01", **kw)
    assert d.facts(cid) == []
    d.add_fact(cid, "dy_no", "test_dy_01", source="聊天", who="她")
    assert len(d.facts(cid)) == 1
    for who in ("她", "她那边的人", "老板", "我们", "店主"):
        d.add_fact(cid, "note", f"说话的人 {who}", source="聊天", who=who)
    with pytest.raises(DossierError):
        d.add_history(cid, "other", "寄出一顶", source="")
    with pytest.raises(DossierError):
        d.set_state(cid, "dy_no", "test_dy_01", "checked", source="", who="我们")


def test_a_refused_operation_does_not_stop_the_others(d):
    cid = d.create("小美")
    out = d.apply(cid, [{"op": "add_fact", "kind": "dy_no", "value": "test_dy_01", "who": "她"},      # no source
                        {"op": "add_alias", "alias": "美美"}, {"op": "nope"}, "not even a dict"])
    assert [ok for ok, _ in out] == [False, True, False, False]
    assert "来源" in out[0][1] and "不认识的操作" in out[2][1]
    assert d.find("美美")[0]["id"] == cid


# ── rule 2: an account is on one creator only ───────────────────────────────────────────────────────────────────────

def test_rule2_an_account_on_another_creator_is_refused_with_her_name_and_where(d):
    a, b = d.create("小美"), d.create("小红")
    fact(d, a, "dy_no", "Test_DY_01", source=f"群「测试合作群」ref {REF1}", who="她那边的人")
    for variant in ("test_dy_01", "TEST_DY_01", "Test_DY_01 "):
        with pytest.raises(DossierError) as e:
            fact(d, b, "dy_no", variant)
        text = str(e.value)
        assert "小美" in text and "测试合作群" in text and "她那边的人" in text and "小红" in text
    assert d.facts(b) == []                                # never silently moved or duplicated
    assert [f["value"] for f in d.facts(a)] == ["Test_DY_01"]
    # the same account on the same creator is the same fact, not a second one
    assert "已经记着" in fact(d, a, "dy_no", "test_dy_01")
    assert len(d.facts(a)) == 1


def test_rule2_holds_for_every_account_kind_and_a_uid_is_named_by_its_tail(d):
    a, b = d.create("小美"), d.create("小红")
    for kind, value in (("dy_uid", UID), ("xhs_no", "xhs_test_01"), ("wx_id", "wx" + "0123456789abcdef"), ("ks_no", "ks_test_01")):
        fact(d, a, kind, value)
        with pytest.raises(DossierError) as e:
            fact(d, b, kind, value)
        assert "小美" in str(e.value)
    with pytest.raises(DossierError) as e:
        fact(d, b, "dy_uid", UID)
    assert UID not in str(e.value) and "…1234" in str(e.value)       # rule 6 in the refusal too


def test_rule2_rejected_does_not_count_as_on_someone_and_free_kinds_may_repeat(d):
    a, b = d.create("小美"), d.create("小红")
    fact(d, a, "dy_no", "test_dy_01")
    d.set_state(a, "dy_no", "test_dy_01", "rejected", source="店主说的", who="店主")
    fact(d, b, "dy_no", "test_dy_01")                       # no longer hers: it may go to the other creator
    assert d.find("test_dy_01")[0]["id"] == b and len(d.find("test_dy_01")) == 1
    d.add_fact(a, "note", "喜欢黑色", source="聊天", who="她")
    d.add_fact(b, "note", "喜欢黑色", source="聊天", who="她")
    # a new account written as rejected may sit under a second creator (the owner says it is not hers)
    d.add_fact(a, "xhs_no", "xhs_test_01", source="店主说的", who="店主", state="rejected")
    d.add_fact(b, "xhs_no", "xhs_test_01", source="店主说的", who="店主", state="confirmed")


# ── rule 3: two accounts of one kind ────────────────────────────────────────────────────────────────────────────────

def test_rule3_two_accounts_of_one_kind_are_both_kept_and_marked_and_confirmed_comes_first(d):
    cid = d.create("小美")
    fact(d, cid, "dy_no", "heard_one_01")
    fact(d, cid, "dy_no", "sure_one_02", state="confirmed", who="店主", source="店主说的")
    text = d.read(cid)
    assert "有两个，用之前要问清" in text
    lines = [x for x in text.splitlines() if x.startswith("- 抖音号")]
    assert len(lines) == 2 and "sure_one_02" in lines[0] and "现在认这个" in lines[0] and "heard_one_01" in lines[1]
    assert [f["value"] for f in d.facts(cid, ("dy_no",))] == ["sure_one_02", "heard_one_01"]


def test_rule3_two_equal_ones_are_marked_but_neither_is_preferred_and_one_is_not_marked(d):
    cid = d.create("小美")
    fact(d, cid, "dy_no", "heard_one_01")
    assert "有两个" not in d.read(cid)
    fact(d, cid, "dy_no", "heard_two_02")
    text = d.read(cid)
    assert "有两个，用之前要问清" in text and "现在认这个" not in text
    fact(d, cid, "xhs_no", "xhs_only_01")                    # another kind: no second marker
    assert d.read(cid).count("有两个") == 1


# ── rule 4: rejected is sticky ──────────────────────────────────────────────────────────────────────────────────────

def test_rule4_a_rejected_account_comes_back_only_by_the_owners_confirmation(d):
    cid = d.create("小美")
    fact(d, cid, "dy_no", "test_dy_01")
    d.set_state(cid, "dy_no", "test_dy_01", "rejected", source="店主说的", who="店主")
    for state, who in (("heard", "她"), ("checked", "我们"), ("confirmed", "她"), ("confirmed", "老板"), ("confirmed", "我们")):
        with pytest.raises(DossierError) as e:
            fact(d, cid, "dy_no", "TEST_DY_01", state=state, who=who)
        assert "不是她的" in str(e.value)
        with pytest.raises(DossierError):
            d.set_state(cid, "dy_no", "test_dy_01", state, source="聊天", who=who)
    assert d.facts(cid) == [] and d.facts(cid, live=False)[0]["state"] == "rejected"
    assert "不是她的" in d.read(cid) and "test_dy_01" in d.read(cid)
    fact(d, cid, "dy_no", "test_dy_01", state="confirmed", who="店主", source="店主说的")
    assert d.facts(cid)[0]["state"] == "confirmed"


def test_rule4_set_state_goes_up_never_down_and_the_owner_revives_through_it_too(d):
    cid = d.create("小美")
    fact(d, cid, "dy_no", "test_dy_01")
    d.set_state(cid, "dy_no", "test_dy_01", "checked", source="聚水潭", who="我们")
    with pytest.raises(DossierError):
        d.set_state(cid, "dy_no", "test_dy_01", "heard", source="聊天", who="她")
    d.set_state(cid, "dy_no", "test_dy_01", "rejected", source="店主说的", who="店主")
    d.set_state(cid, "dy_no", "test_dy_01", "confirmed", source="店主说的", who="店主")
    assert d.facts(cid)[0]["state"] == "confirmed"


def test_rule4_reviving_is_refused_when_the_account_is_on_someone_else_by_now(d):
    a, b = d.create("小美"), d.create("小红")
    fact(d, a, "dy_no", "test_dy_01")
    d.set_state(a, "dy_no", "test_dy_01", "rejected", source="店主说的", who="店主")
    fact(d, b, "dy_no", "test_dy_01")
    with pytest.raises(DossierError) as e:
        fact(d, a, "dy_no", "test_dy_01", state="confirmed", who="店主", source="店主说的")
    assert "小红" in str(e.value)


# ── rule 5: no phone / ID number / street address ───────────────────────────────────────────────────────────────────

def test_rule5_no_phone_or_id_number_in_any_text(d):
    cid = d.create("小美")
    bad = (f"她的电话 {PHONE}", f"她电话 {PHONE[:3]} {PHONE[3:7]} {PHONE[7:]}", f"+86 {PHONE}", f"身份证 {ID_CARD}")
    for text in bad:
        for op in ({"op": "add_fact", "kind": "note", "value": text, "source": "聊天", "who": "她"},
                   {"op": "add_fact", "kind": "promise", "value": text, "source": "聊天", "who": "她"},
                   {"op": "add_alias", "alias": text}, {"op": "set_note", "text": text},
                   {"op": "add_history", "kind": "other", "text": text, "source": "聊天"},
                   {"op": "add_fact", "kind": "note", "value": "ok", "source": text, "who": "她"},
                   {"op": "link_chat", "ref": REF1, "name": text}):
            ok, said = d.apply(cid, [op])[0]
            assert not ok and "手机号或身份证号" in said, (text, op)
        with pytest.raises(DossierError):
            d.create(text)
    for kind in ("dy_no", "xhs_no"):                          # a phone number typed as a platform account is no account
        ok, said = d.apply(cid, [{"op": "add_fact", "kind": kind, "value": PHONE, "source": "聊天", "who": "她"}])[0]
        assert not ok and "手机号" in said
    assert d.facts(cid, live=False) == [] and d.read(cid).count(PHONE) == 0


def test_rule5_placeholders_and_masked_numbers_are_fine(d):
    cid = d.create("小美")
    d.add_fact(cid, "note", "电话是〈手机1〉，别的〈证件1〉", source="聊天", who="她")
    d.add_fact(cid, "note", "旧记录里的 139****1111", source="聊天", who="她")
    assert "〈手机1〉" in d.read(cid) and "139****1111" in d.read(cid)


def test_rule5_no_street_address_only_province_and_city(d):
    cid = d.create("小美")
    for text in ("广东省佛山市南海区测试大道88号9栋901", "地址：测试路 8 号 3 栋", "寄到测试路 8 号"):
        for op in ({"op": "add_fact", "kind": "receiver_at", "value": text, "source": f"私聊 ref {REF1}", "who": "她"},
                   {"op": "add_fact", "kind": "note", "value": text, "source": "聊天", "who": "她"},
                   {"op": "set_note", "text": text}, {"op": "add_history", "kind": "other", "text": text, "source": "聊天"}):
            ok, said = d.apply(cid, [op])[0]
            assert not ok and "详细地址" in said, (text, op)
    ok, said = d.apply(cid, [{"op": "add_fact", "kind": "receiver_at", "value": "广东省佛山市", "source": f"私聊「小美」ref {REF1}",
                              "who": "她", "said_at": 1_700_000_000}])[0]
    assert ok
    text = d.read(cid)
    assert "收货信息在：广东省佛山市" in text and f"ref {REF1}" in text and "回那个聊天里读" in text
    d.add_fact(cid, "note", "11月11号发货，3号色，价 9 折", source="聊天", who="她")   # dates, colours, prices are no address


def test_rule5_the_old_clean_up_markers_are_kept_as_they_are(d):
    cid = d.create("小美")
    d.add_fact(cid, "note", "收货地址：广东省佛山市（详细地址已清除）", source="旧系统案卷", who="旧系统")
    assert "详细地址已清除" in d.read(cid)


# ── rule 6: a UID is shown by its last 4 ─────────────────────────────────────────────────────────────────────────────

def test_rule6_a_uid_is_stored_whole_and_shown_by_its_last_four(d):
    cid = d.create("小美")
    fact(d, cid, "dy_uid", UID, state="checked", who="我们", source="聚水潭")
    assert d.facts(cid)[0]["value"] == UID and d.accounts(cid)[0]["value"] == UID       # tools get it whole
    for text in (d.read(cid), str(d.find("test")), "\n".join(x["why"] for x in d.find(UID))):
        assert UID not in text and UID[:-4] not in text
    assert "抖音 UID …1234" in d.read(cid)
    assert d.find(UID)[0]["id"] == cid                                        # found by the whole UID
    with pytest.raises(DossierError):
        fact(d, cid, "dy_uid", "…1234")                                       # a display tail is no UID
    d.set_state(cid, "dy_uid", "…1234", "confirmed", source="店主说的", who="店主")      # named by its tail
    d.set_state(cid, "dy_uid", "1234", "rejected", source="店主说的", who="店主")
    assert d.facts(cid) == []
    with pytest.raises(DossierError):
        d.set_state(cid, "dy_uid", "9999", "confirmed", source="店主说的", who="店主")


def test_rule6_a_uid_pasted_into_a_source_or_a_note_is_shown_by_its_tail_too(d):
    cid = d.create("小美")
    fact(d, cid, "dy_uid", UID, state="checked", who="我们", source="聚水潭")
    d.add_fact(cid, "note", f"她的 UID {UID} 是聚水潭查到的", source=f"聊天里写的 {UID}", who="她")
    d.add_history(cid, "other", f"绑了 {UID}", source="聚水潭")
    text = d.read(cid)
    assert UID not in text and text.count("…1234") >= 4
    assert UID not in d.hide(f"UID {UID} 在别处") and "UID …1234 在别处" in d.hide(f"UID {UID} 在别处")


def test_a_time_that_is_no_time_is_refused_not_a_crash(d):
    cid = d.create("小美")
    with pytest.raises(DossierError):
        fact(d, cid, "dy_no", "test_dy_01", said_at="昨天")
    with pytest.raises(DossierError):
        d.add_history(cid, "other", "x", source="聊天", at="昨天")
    fact(d, cid, "dy_no", "test_dy_01", said_at="1700000000")
    assert int(d.facts(cid)[0]["said_at"]) == 1_700_000_000


# ── finding ──────────────────────────────────────────────────────────────────────────────────────────────────────

def test_find_by_name_alias_account_chat_ref_and_chat_name_fuzzily(d):
    a = d.create("Xiao Mei", ["抖音-美美酱", "mei jiang"])
    b = d.create("小红")
    fact(d, a, "dy_no", "Test_DY_01")
    d.link_chat(a, REF1, "美美的私聊", "private")
    ids = lambda text: [h["id"] for h in d.find(text) if h["score"] >= 70]          # noqa: E731
    for text in ("xiao mei", "XIAO  MEI", "ＸＩＡＯ　ｍｅｉ", "抖音-Xiao Mei", "抖音－xiao mei", "Xiao-Mei", "美美酱", "抖音-美美酱", "MEIJIANG",
                 "test_dy_01", "TEST_DY_01 ", "#%d" % a, REF1.upper()):
        assert ids(text) == [a], text
    assert ids("小红") == [b] and ids("nobody") == []
    loose = d.find("美美")                                                       # a part of a name / chat name: maybe, never sure
    assert loose and loose[0]["id"] == a and loose[0]["score"] < 70
    assert d.find("") == [] and d.find("   ") == []
    assert norm("抖音-小 美") == norm("小美") and norm("ＸＹ") == "xy"
    assert akey(" Ab C ") == "ab c"


def test_a_chat_shared_by_several_creators_is_never_a_name_for_one_of_them(d):
    a, b = d.create("小美"), d.create("小红")
    d.link_chat(a, REF1, "对接人小周", "private", "机构对接人的私聊")
    out = d.link_chat(b, REF1, "对接人小周", "private", "机构对接人的私聊")
    assert "小美" in out and "共用" in out
    assert sorted(h["id"] for h in d.find(REF1)) == [a, b]
    with pytest.raises(DossierError) as e:
        d.resolve(REF1)
    assert "小美" in str(e.value) and "小红" in str(e.value) and "#编号" in str(e.value)
    assert d.resolve("#%d" % b) == b and d.resolve("小美") == a
    assert "也连着 小红" in d.read(a) and "也连着 小美" in d.read(b)


def test_a_write_never_goes_to_a_name_that_is_only_similar(d):
    a = d.create("小美美")
    with pytest.raises(DossierError) as e:
        d.resolve("小美")                                   # strict (what a write needs): "小美" is only a part of her name
    assert "#%d" % a in str(e.value)
    assert d.resolve("小美", strict=False) == a             # a read may take it
    assert d.resolve("小美美") == a


def test_creating_the_same_name_twice_is_refused_unless_it_is_allowed(d):
    a = d.create("小美", ["美美"])
    for name in ("小 美", "抖音-小美", "美美"):
        with pytest.raises(DossierError) as e:
            d.create(name)
        assert "#%d" % a in str(e.value)
    assert d.create("小美", allow_same_name=True) != a
    assert d.count() == 2


# ── links, history, todos, notes ────────────────────────────────────────────────────────────────────────────────────

def test_a_chat_is_a_ref_and_a_name_never_a_wxid(d):
    cid = d.create("小美")
    for ref in ("wxid_test_she", "12345@chatroom", "", "xyz", "not hex at all"):
        with pytest.raises(DossierError):
            d.link_chat(cid, ref, "小美")
    with pytest.raises(DossierError):
        d.link_chat(cid, REF1, "小美", kind="channel")
    d.link_chat(cid, REF1, "小美", "private")
    d.link_chat(cid, REF2.upper(), "品牌合作群", "group", "老板拉的群")
    d.link_chat(cid, REF1, "小美（改名了）", "private", "她本人的私聊")        # the same chat again: updated, not doubled
    text = d.read(cid)
    assert text.count("ref ") == 2 and "老板拉的群" in text and "改名了" in text and REF2 in text
    d.unlink_chat(cid, REF2)
    assert "品牌合作群" not in d.read(cid)
    with pytest.raises(DossierError):
        d.unlink_chat(cid, REF2)


def test_promises_and_todos_stay_in_the_read_until_they_are_done(d):
    cid = d.create("小美")
    d.add_fact(cid, "promise", "答应给她补寄一顶黑色", source="老板私聊", who="老板")
    d.add_fact(cid, "todo", "问她要不要口令", source="聊天", who="我们")
    text = d.read(cid)
    assert "没办完的承诺和待办" in text and "补寄一顶黑色" in text and "老板说的" in text
    number = [f["id"] for f in d.facts(cid, ("promise",))][0]
    assert "办完了" in d.done_todo(cid, f"#{number}")
    assert "补寄一顶黑色" not in d.read(cid) and "问她要不要口令" in d.read(cid)
    d.done_todo(cid, "要不要口令")
    assert "没办完" not in d.read(cid)
    with pytest.raises(DossierError):
        d.done_todo(cid, "不存在的一件事")
    d.add_fact(cid, "todo", "寄样 A 款", source="聊天", who="我们")
    d.add_fact(cid, "todo", "寄样 B 款", source="聊天", who="我们")
    with pytest.raises(DossierError):
        d.done_todo(cid, "寄样")                              # two of them: it must say which


def test_history_is_kept_once_and_the_read_shows_the_newest_ten(d):
    cid = d.create("小美")
    for n in range(14):
        d.add_history(cid, "sample_order", f"寄样单 YP{n:03d} 已发出", source="聚水潭", ref=f"YP{n:03d}", at=1_700_000_000 + n * 86400)
    assert "已经记过" in d.add_history(cid, "sample_order", "寄样单 YP003 已发出", source="聚水潭", ref="YP003", at=1)
    with pytest.raises(DossierError):
        d.add_history(cid, "made_up_kind", "x", source="聚水潭")
    text = d.read(cid)
    assert text.count("寄样单 YP") == 10 and "YP013" in text and "YP004" in text and "YP003" not in text


def test_the_read_is_compact_even_when_a_creator_has_a_lot(d):
    cid = d.create("小美", [f"别名{n}" for n in range(30)])
    d.set_note(cid, "她是机构 X 的人。" * 20)
    for n in range(40):
        fact(d, cid, "dy_no", f"test_dy_{n:02d}")
        d.add_fact(cid, "todo", f"待办事项 {n}", source="聊天", who="我们")
        d.add_fact(cid, "note", f"备注 {n}", source="聊天", who="我们")
        d.link_chat(cid, f"{n:012x}", f"聊天 {n}", "group")
        d.add_history(cid, "other", f"记录 {n}", source="聊天")
    lines = d.read(cid).splitlines()
    assert len(lines) <= 80 and lines[0].startswith("# 小美")


# ── merging (the operator's word only) ───────────────────────────────────────────────────────────────────────────────

def test_merge_moves_everything_and_the_old_id_still_finds_the_survivor(d):
    a, b = d.create("小美"), d.create("美美酱")
    fact(d, a, "dy_no", "test_dy_01")
    fact(d, b, "dy_no", "test_dy_02", state="confirmed", who="店主", source="店主说的")
    fact(d, b, "xhs_no", "xhs_test_01")
    d.link_chat(b, REF2, "美美的群", "group")
    d.add_history(b, "other", "寄过一顶", source="聊天")
    d.add_fact(b, "promise", "补图", source="聊天", who="我们")
    d.set_note(b, "机构 X 的人")
    d.mark_imported("p:7", b)
    text = d.merge(a, b)
    assert "小美" in text and d.count() == 1
    read = d.read(a)
    for want in ("test_dy_01", "test_dy_02", "xhs_test_01", "美美的群", "寄过一顶", "补图", "机构 X 的人", "美美酱", "有两个"):
        assert want in read, want
    assert d.get(b)["id"] == a and d.imported("p:7") == a
    assert [h["id"] for h in d.find("美美酱") if h["score"] >= 70] == [a]
    with pytest.raises(DossierError):
        d.merge(a, b)


def test_merge_is_refused_when_one_says_rejected_and_the_other_live(d):
    a, b = d.create("小美"), d.create("美美酱")
    fact(d, a, "dy_no", "test_dy_01")
    fact(d, b, "dy_no", "test_dy_01", state="rejected", who="店主", source="店主说的")
    with pytest.raises(DossierError) as e:
        d.merge(a, b)
    assert "不是她的" in str(e.value) and d.count() == 2


def test_merge_keeps_the_better_state_of_an_account_both_had_and_a_rejected_one(d):
    a, b = d.create("小美"), d.create("美美酱")
    fact(d, a, "dy_no", "test_dy_01")
    fact(d, b, "xhs_no", "xhs_test_01", state="rejected", who="店主", source="店主说的")
    fact(d, a, "xhs_no", "xhs_test_01", state="rejected", who="店主", source="店主说的")
    d.merge(a, b)
    assert len(d.facts(a, live=False)) == 2


# ── Python 3.9 ───────────────────────────────────────────────────────────────────────────────────────────────────────

@pytest.mark.skipif(not os.path.exists("/usr/bin/python3"), reason="no system python")
def test_python39_can_create_and_read(tmp_path):
    version = subprocess.run(["/usr/bin/python3", "-c", "import sys; print(sys.version_info[:2])"], capture_output=True, text=True).stdout
    if "(3, 9)" not in version:
        pytest.skip(f"system python is {version.strip()}")
    code = ("import sys; sys.path.insert(0, %r)\n"
            "from src.agent.dossier import Dossiers, DossierError\n"
            "d = Dossiers(%r)\n"
            "c = d.create('小美')\n"
            "d.add_fact(c, 'dy_no', 'test_dy_01', source='聊天', who='她')\n"
            "d.link_chat(c, %r, '小美', 'private')\n"
            "try:\n    d.add_fact(c, 'note', 'tel %s', source='聊天', who='她')\nexcept DossierError:\n    print('refused')\n"
            "print(d.read(c))\n") % (str(ROOT), str(tmp_path / "py39.db"), REF1, PHONE)
    done = subprocess.run(["/usr/bin/python3", "-X", "utf8", "-c", code], capture_output=True, text=True, cwd=str(tmp_path))
    assert done.returncode == 0, done.stderr
    assert "refused" in done.stdout and "# 小美" in done.stdout and "test_dy_01" in done.stdout
    shutil.rmtree(tmp_path / "py39.db", ignore_errors=True)

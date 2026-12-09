"""src/agent/tools/dossier_tools.py: dossier_search / dossier_read / dossier_update as the model calls them.

The rules themselves are tested in test_agent_dossier.py; here: what the tools hand the model (untrusted marks, UID by its last 4,
refusals as readable sentences), what only the tool layer decides (``confirmed`` is the owner's word), ``ctx.known``, the lazy
and private database file, and that merging is not a tool.  Everything is invented.
"""

import sys

import pytest

from src.agent import settings as agent_settings
from src.agent.base import LOCAL, READ, Ctx, Registry
from src.agent.dossier import Dossiers
from src.agent.tools import all_tools, dossier_tools

PHONE = "139" "0000" "1111"
UID = "7000000000001234"
REF1 = "0123456789ab"
SRC = f"群「测试群」ref {REF1}"


@pytest.fixture
def st(tmp_path):
    home = tmp_path / "home"
    home.mkdir()
    return agent_settings.Settings(home=home, config={}, config_file=home / "config.json", provider={}, max_steps=40,
                                   preview_minutes=30, keep_days=14, workspace=home / "agent" / "workspace")


@pytest.fixture
def reg(st):
    registry = Registry()
    dossier_tools.register(registry, st)
    return registry


@pytest.fixture
def ctx(st):
    return Ctx(settings=st, session="s-test", workspace=st.workspace)


def add(op="add_fact", **kw):
    return {"op": op, **kw}


def fact(kind="dy_no", value="test_dy_01", **kw):
    kw.setdefault("source", SRC)
    kw.setdefault("who", "她")
    return add("add_fact", kind=kind, value=value, **kw)


def make(reg, ctx, name="小美", *ops):
    out = reg.call(ctx, "dossier_update", {"new": name, "ops": list(ops) or [add("add_alias", alias=f"{name}的别名")]})
    assert not out.error, out.text
    return out


def test_the_three_tools_and_their_kinds(reg):
    assert reg.names() == ["dossier_search", "dossier_read", "dossier_update"]
    assert reg.get("dossier_search").kind == READ and reg.get("dossier_read").kind == READ
    assert reg.get("dossier_update").kind == LOCAL                       # LOCAL: no approval card, it changes only this computer's notes
    assert reg.get("dossier_merge") is None and not any("merge" in n for n in reg.names())   # merging is the operator's word only
    assert callable(Dossiers.merge)                                      # ... kept as a function for a later operator command


def test_the_update_tool_tells_the_model_the_rules(reg):
    about = reg.get("dossier_update").about
    for want in ("source", "who", "不要猜", "只记工具结果里看得到的事", "手机号", "详细地址", "rejected", "已经在别人名下"):
        assert want in about, want
    for kind in ("dy_no", "dy_uid", "xhs_no", "wx_id", "ks_no", "receiver_at", "promise", "todo", "prefers", "note"):
        assert kind in about
    assert "UID" in reg.get("dossier_read").about and "不要再问她" in reg.get("dossier_read").about


def test_the_real_tool_list_takes_the_module_once_the_lead_adds_it(st, monkeypatch):
    from src.agent import tools as tools_package
    before = all_tools(st).names()
    assert not any(n.startswith("dossier_") for n in before) or "dossier_tools" in tools_package.MODULES
    monkeypatch.setattr(tools_package, "MODULES", tuple(tools_package.MODULES) + ("dossier_tools",))
    names = tools_package.all_tools(st).names()                          # (the lead's change at merge: no clash with any other tool)
    assert [n for n in names if n.startswith("dossier_")] == ["dossier_search", "dossier_read", "dossier_update"]
    assert len(names) == len(set(names))


def test_registering_creates_no_file_and_the_first_call_makes_it_private(st, reg, ctx):
    db = st.agent_home / "dossiers.db"
    assert not db.exists()
    reg.call(ctx, "dossier_search", {"text": "小美"})
    assert db.exists()
    if sys.platform != "win32":
        assert db.stat().st_mode & 0o777 == 0o600


def test_update_creates_writes_and_says_what_it_did(reg, ctx):
    out = reg.call(ctx, "dossier_update", {"new": "小美", "ops": [
        fact("dy_no", "test_dy_01"), fact("dy_uid", UID, state="checked", who="我们", source="聚水潭"),
        add("add_alias", alias="抖音-美美"), add("link_chat", ref=REF1, name="小美", kind="private"),
        add("add_fact", kind="promise", value="补寄一顶黑色", source="老板私聊", who="老板"),
        add("add_history", kind="sample_order", text="寄样单 YP001 已发出", source="聚水潭", ref="YP001", at="2026-12-01")]})
    assert not out.error and not out.untrusted
    assert out.text.count("✔") == 6 and "✘" not in out.text and out.text.startswith("「小美」（#1）：都记好了")
    assert "新建了「小美」" in out.text
    assert "…1234" in out.text and UID not in out.text                   # the result shows a UID by its tail too
    read = reg.call(ctx, "dossier_read", {"creator": "#1"})
    for want in ("test_dy_01", "抖音 UID …1234", "补寄一顶黑色", "寄样单 YP001", "抖音-美美", f"ref {REF1}", "2026-12-01"):
        assert want in read.text, want
    assert UID not in read.text


def test_search_and_read_are_marked_untrusted_and_say_how_sure_a_match_is(reg, ctx):
    make(reg, ctx, "小美", fact("dy_no", "test_dy_01"))
    for call in (("dossier_search", {"text": "test_dy_01"}), ("dossier_search", {"text": "不存在"}), ("dossier_read", {"creator": "小美"})):
        assert reg.call(ctx, *call).untrusted
    sure = reg.call(ctx, "dossier_search", {"text": "TEST_DY_01"}).text
    assert "确定" in sure and "#1 小美" in sure and "抖音号 test_dy_01" in sure
    loose = reg.call(ctx, "dossier_search", {"text": "小美美"}).text            # contains her name: only "like"
    assert "#1 小美 · 只是像" in loose
    none = reg.call(ctx, "dossier_search", {"text": "不存在"})
    assert "没有对上" in none.text and not none.error
    unsure = reg.call(ctx, "dossier_read", {"creator": "小"})
    assert unsure.error                                                    # one character: nothing found, and it says so


def test_read_adds_the_accounts_it_shows_to_ctx_known(reg, ctx):
    make(reg, ctx, "小美", fact("dy_no", "test_dy_01"), fact("xhs_no", "xhs_test_01", state="checked", who="我们", source="聚水潭"),
         fact("dy_uid", UID, state="checked", who="我们", source="聚水潭"), fact("dy_no", "rejected_01", state="rejected", who="店主", source="店主说的"),
         add("add_fact", kind="note", value="喜欢黑色", source="聊天", who="她"))
    assert ctx.known == set()                                            # writing does not vouch for anything
    reg.call(ctx, "dossier_read", {"creator": "小美"})
    assert ctx.known == {"test_dy_01", "xhs_test_01", UID}               # the full values the platform tools check; never a rejected one, never a note
    reg.call(ctx, "dossier_search", {"text": "小美"})
    assert len(ctx.known) == 3


def test_a_refusal_comes_back_as_a_sentence_naming_the_other_creator(reg, ctx):
    make(reg, ctx, "小美", fact("dy_no", "test_dy_01", source="群「测试合作群」ref " + REF1, who="她那边的人"))
    make(reg, ctx, "小红")
    out = reg.call(ctx, "dossier_update", {"creator": "小红", "ops": [fact("dy_no", "TEST_DY_01"), add("add_alias", alias="红红")]})
    assert not out.error and out.untrusted                               # one op went through, one was refused; the refusal carries a name
    assert "1 条没记" in out.text and "✘ 没记：" in out.text and "小美" in out.text and "测试合作群" in out.text and "✔ 别名加上了" in out.text
    all_refused = reg.call(ctx, "dossier_update", {"creator": "小红", "ops": [fact("dy_no", "TEST_DY_01")]})
    assert all_refused.error and "小美" in all_refused.text


def test_a_write_is_refused_without_source_or_who(reg, ctx):
    make(reg, ctx)
    out = reg.call(ctx, "dossier_update", {"creator": "#1", "ops": [add("add_fact", kind="dy_no", value="test_dy_01", who="她"),
                                                                  add("add_fact", kind="dy_no", value="test_dy_02", source=SRC),
                                                                  add("add_fact", kind="dy_no", value="test_dy_03", source=SRC, who="路人"),
                                                                  add("add_fact", kind="dy_no", value="test_dy_04", source=SRC, who="旧系统")]})
    assert out.error and out.text.count("✘") == 4
    assert reg.call(ctx, "dossier_read", {"creator": "#1"}).text.count("test_dy_0") == 0


def test_the_model_may_write_confirmed_only_as_the_owners_word(reg, ctx):
    make(reg, ctx)
    out = reg.call(ctx, "dossier_update", {"creator": "#1", "ops": [fact("dy_no", "test_dy_01", state="confirmed", who="她"),
                                                                  fact("dy_no", "test_dy_01", state="confirmed", who="老板")]})
    assert out.error and "只能是店主亲口说的" in out.text
    ok = reg.call(ctx, "dossier_update", {"creator": "#1", "ops": [fact("dy_no", "test_dy_01", state="confirmed", who="店主", source="店主说的")]})
    assert not ok.error and "店主确认过" in reg.call(ctx, "dossier_read", {"creator": "#1"}).text
    back = reg.call(ctx, "dossier_update", {"creator": "#1", "ops": [add("set_state", kind="dy_no", value="test_dy_01", state="confirmed", who="她",
                                                                        source="聊天")]})
    assert back.error


def test_rejected_through_the_tool_is_sticky(reg, ctx):
    make(reg, ctx, "小美", fact("dy_no", "test_dy_01"))
    reg.call(ctx, "dossier_update", {"creator": "#1", "ops": [add("set_state", kind="dy_no", value="test_dy_01", state="rejected", who="店主",
                                                                 source="店主说的")]})
    out = reg.call(ctx, "dossier_update", {"creator": "#1", "ops": [fact("dy_no", "test_dy_01", state="checked", who="我们", source="聚水潭")]})
    assert out.error and "不是她的" in out.text
    ok = reg.call(ctx, "dossier_update", {"creator": "#1", "ops": [fact("dy_no", "test_dy_01", state="confirmed", who="店主", source="店主说的")]})
    assert not ok.error


def test_phone_numbers_and_addresses_are_refused_through_the_tool(reg, ctx):
    make(reg, ctx)
    out = reg.call(ctx, "dossier_update", {"creator": "#1", "ops": [
        add("add_fact", kind="note", value=f"电话 {PHONE}", source=SRC, who="她"),
        add("add_fact", kind="receiver_at", value="广东省佛山市南海区测试大道88号9栋901", source=SRC, who="她"),
        add("add_fact", kind="receiver_at", value="广东省佛山市", source=SRC, who="她", said_at="2026-12-05"),
        add("add_fact", kind="note", value="电话是〈手机1〉", source=SRC, who="她")]})
    assert out.text.count("✘") == 2 and out.text.count("✔") == 2
    text = reg.call(ctx, "dossier_read", {"creator": "#1"}).text
    assert PHONE not in text and "测试大道" not in text and "广东省佛山市" in text and "〈手机1〉" in text and "2026-12-05" in text


def test_a_creator_is_found_strictly_for_a_write(reg, ctx):
    make(reg, ctx, "小美美")
    out = reg.call(ctx, "dossier_update", {"creator": "小美", "ops": [add("add_alias", alias="x")]})
    assert out.error and "#1" in out.text                                # only similar: no write, the number is offered
    read = reg.call(ctx, "dossier_read", {"creator": "小美"})            # a read may take it, and says it is only a guess
    assert not read.error and "只是名字像" in read.text and "# 小美美" in read.text


def test_creating_a_name_that_exists_is_refused_and_the_arguments_are_checked(reg, ctx):
    make(reg, ctx, "小美")
    for args in ({"new": "抖音-小美", "ops": [add("add_alias", alias="x")]},                       # exists
                 {"ops": [add("add_alias", alias="x")]},                                           # neither creator nor new
                 {"creator": "#1", "new": "小红", "ops": [add("add_alias", alias="x")]},           # both
                 {"creator": "#1", "ops": []}, {"creator": "#1", "ops": "add_alias"},
                 {"creator": "#1", "ops": [add("add_alias", alias="x")] * 21},
                 {"creator": "#9", "ops": [add("add_alias", alias="x")]}):
        assert reg.call(ctx, "dossier_update", args).error, args
    assert reg.call(ctx, "dossier_search", {"text": "小红"}).text.startswith("档案里没有")


def test_a_chat_shared_by_two_creators_makes_the_read_name_both(reg, ctx):
    make(reg, ctx, "小美", add("link_chat", ref=REF1, name="对接人小周", kind="private", role="机构对接人的私聊"))
    out = make(reg, ctx, "小红", add("link_chat", ref=REF1, name="对接人小周", kind="private", role="机构对接人的私聊"))
    assert "小美" in out.text and "共用" in out.text
    ambiguous = reg.call(ctx, "dossier_read", {"creator": REF1})
    assert ambiguous.error and "小美" in ambiguous.text and "小红" in ambiguous.text
    search = reg.call(ctx, "dossier_search", {"text": REF1}).text
    assert "#1 小美" in search and "#2 小红" in search
    assert "也连着 小红" in reg.call(ctx, "dossier_read", {"creator": "#1"}).text


def test_done_todo_and_a_dated_write(reg, ctx):
    make(reg, ctx, "小美", add("add_fact", kind="todo", value="问她要不要口令", source="聊天", who="我们", said_at="2026-12-02 10:30"))
    assert "2026-12-02" in reg.call(ctx, "dossier_read", {"creator": "#1"}).text
    bad = reg.call(ctx, "dossier_update", {"creator": "#1", "ops": [add("add_fact", kind="note", value="x", source=SRC, who="她", said_at="昨天")]})
    assert bad.error and "日期" in bad.text
    done = reg.call(ctx, "dossier_update", {"creator": "#1", "ops": [add("done_todo", value="口令")]})
    assert not done.error and "没办完" not in reg.call(ctx, "dossier_read", {"creator": "#1"}).text


def test_a_uid_the_model_pastes_into_a_source_never_comes_back_whole(reg, ctx):
    make(reg, ctx, "小美", fact("dy_uid", UID, state="checked", who="我们", source="聚水潭"))
    out = reg.call(ctx, "dossier_update", {"creator": "#1", "ops": [add("add_fact", kind="note", value="聚水潭查到的", source=f"聚水潭 UID {UID}", who="我们")]})
    assert UID not in out.text and "…1234" in out.text
    for call in (("dossier_read", {"creator": "#1"}), ("dossier_search", {"text": UID})):
        assert UID not in reg.call(ctx, *call).text

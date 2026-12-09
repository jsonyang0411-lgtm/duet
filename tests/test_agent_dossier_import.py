"""src/agent/dossier_import.py: the one-time import of the old system's knowledge into the dossiers.

The old database is a REAL ``PrmStore`` built in a temporary folder with invented parties, deals, links, facts, orders, groups
and case files (names, wxids, accounts, phones, addresses, tokens are all made up; the numbers are written in parts).  What the
tests cannot show: the real prm.db of a PC and the real case files (the import is run once there by hand, with --dry-run first).
"""

import hashlib
import json
import sqlite3
import sys
from pathlib import Path

import pytest

from src.agent import dossier_import as imp
from src.agent import settings as agent_settings
from src.agent.dossier import Dossiers
from src.prm.store import PrmStore
from src.relay.peek import chat_ref

TOKEN = "SECRET-relay-token-0000"
PHONE = "139" "0000" "1111"
STREET = "测试大道 88 号 9 栋 901"
WXIDS = ("wxid_test_aaa001", "wxid_test_bbb002", "wxid_test_ccc003", "wxid_test_ddd004", "wxid_test_eee005", "wxid_test_fff006")
GROUP = "5550001@chatroom"
BOSS_CHAT = "wxid_test_boss_dm"
UID = "7000000000001234"
NOW = 1_765_000_000.0


class Old:
    """The old system's folder: prm.db built through PrmStore, the workspace with deals/<id>.md, assistant.json, config.json."""

    def __init__(self, tmp: Path):
        self.home, self.ws, self.db = tmp / "home", tmp / "biz", tmp / "bot" / "data" / "prm.db"
        self.home.mkdir()
        (self.ws / "deals").mkdir(parents=True)
        s = PrmStore(self.db)
        self.id = {}
        for key, (wxid, name) in {"a": (WXIDS[0], "小美"), "b": (WXIDS[1], "小美"), "c": (WXIDS[2], "小红"), "d": (WXIDS[3], "小绿"),
                                  "e": (WXIDS[4], "小黄"), "f": (WXIDS[5], "小蓝")}.items():
            party = s.add_party(wxid, name)
            self.id[key] = party["id"]
            setattr(self, "deal_" + key, s.deal_of(party["id"])["id"])
        s.update_deal(self.deal_a, stage="sampled", draft_note=f"她要顺丰，电话 {PHONE}，寄到广东省佛山市南海区{STREET}")
        # a: her links, facts, orders, groups
        s.add_creator_link(self.id["a"], "test_dy_a", platform="dy", uid=UID, uid_source="jst", nickname="美美酱", source="register",
                           confirmed_by="admin", now=NOW)
        s.add_creator_link(self.id["a"], "xhs_a_01", platform="xhs", source="jst", now=NOW + 1)
        s.add_fact(self.id["a"], "dy_no", "test_dy_a_alt", state="heard", source="private", who="她", chat_id=WXIDS[0], said_at=NOW + 2,
                   detail={"nickname": "美美的小号"})
        s.add_fact(self.id["a"], "dy_no", "bad_one_01", state="rejected", source="admin", who="", said_at=NOW + 3)
        s.add_fact(self.id["a"], "xhs_no", "xhs_a_boss_01", state="confirmed", source="group", who="她那边", chat_id=GROUP, said_at=NOW + 4)
        s.add_fact(self.id["a"], "dy_no", "boss_said_01", state="heard", source="boss_dm", who="老板", chat_id=BOSS_CHAT, said_at=NOW + 5)
        s.add_sample_order("YP2612010000001", packet_id=1, deal_id=self.deal_a, party_id=self.id["a"], made_at=NOW)
        s.add_hand_sample("YP2612010000002", platform="DY", account="test_dy_a", nickname="美美酱", applied_at=NOW + 10, status="WAITING_SEND",
                          state="filled")
        s.add_boss_group(GROUP, name="品牌×小美合作群", found_at=NOW, state="linked", members=[{"wxid": "wxid_test_member"}], boss=[])
        s.update_boss_group(GROUP, party_id=self.id["a"], deal_id=self.deal_a)
        s.add_boss_group("5550009@chatroom", name="没接的群", found_at=NOW, state="pending", members=[], boss=[])
        s.update_boss_group("5550009@chatroom", party_id=self.id["a"], deal_id=self.deal_a)
        # b: same display name, shares a's dy account confirmed on both
        s.add_creator_link(self.id["b"], "test_dy_a", platform="dy", source="register", confirmed_by="admin", now=NOW + 20)
        # c and d: one account, different names, confirmed on one only
        s.add_fact(self.id["c"], "dy_no", "shared_cd_01", state="heard", source="private", who="她", chat_id=WXIDS[2], said_at=NOW)
        s.add_fact(self.id["d"], "dy_no", "Shared_CD_01", state="confirmed", source="admin", who="", said_at=NOW)
        s.add_fact(self.id["c"], "dy_no", "only_c_01", state="checked", source="jst", who="", said_at=NOW)
        # e: purged deal, f: inactive
        s.update_deal(self.deal_e, purged_at=NOW)
        s.add_creator_link(self.id["e"], "purged_e_01", platform="dy", source="register", now=NOW)
        s.add_creator_link(self.id["f"], "inactive_f_01", platform="dy", source="register", now=NOW)
        s._conn.execute("UPDATE parties SET active = 0 WHERE id = ?", (self.id["f"],))
        s._conn.execute("UPDATE hand_samples SET party_id = ?, deal_id = ?, sent_at = ?, waybill = 'ZTO0000000002'", (self.id["a"], self.deal_a, NOW + 5))
        s._conn.execute("UPDATE sample_orders SET status = 'SENT', sent_at = ?, signed_at = ?, waybill = 'ZTO0000000001', "
                        "carrier = '中通' WHERE order_no = 'YP2612010000001'", (NOW + 86400, NOW + 3 * 86400))
        s._conn.commit()
        (self.ws / ".prm_db").write_text(s.db_identity()["id"] + "\n", encoding="utf-8")
        s.close()
        (self.ws / "deals" / f"{self.id['a']}.md").write_text(
            f"# 合作单：小美（编号 {self.id['a']}）\n\n## 当前阶段\n\n寄样中\n\n## 已确认信息\n\n- 喜欢黑色，M 码\n- 她电话 {PHONE}，别告诉别人\n"
            f"- 收货地址：广东省佛山市南海区{STREET}\n- 收件人：张三，收货信息已给\n（无）\n\n## 待确认 / 待答复\n\n- 问她要不要口令\n\n"
            "## 承诺过的事\n\n- 老板答应补寄一顶白色\n\n## 进展记录\n\n- 这一段不导入\n", encoding="utf-8")
        (self.home / "assistant.json").write_text(json.dumps({"bot_db": str(self.db)}), encoding="utf-8")
        self.config = {"token": TOKEN, "prm_workspace": str(self.ws)}
        (self.home / "config.json").write_text(json.dumps(self.config), encoding="utf-8")

    def settings(self):
        return agent_settings.Settings(home=self.home, config=self.config, config_file=self.home / "config.json", provider={},
                                       max_steps=40, preview_minutes=30, keep_days=14, workspace=self.home / "agent" / "workspace")

    def store(self) -> Dossiers:
        return Dossiers(self.home / "agent" / "dossiers.db")

    def run(self, dry_run=False):
        return imp.run_import(self.settings(), self.db, self.ws, dry_run)

    def creator(self, store, text):
        return store.resolve(text)


@pytest.fixture
def old(tmp_path, monkeypatch):
    monkeypatch.delenv("RELAY_TOKEN", raising=False)
    return Old(tmp_path)


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def tables(store) -> dict:
    return {t: store.db.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
            for t in ("creators", "aliases", "facts", "links", "history", "imported")}


# ── what comes over ──────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_summary_counts_and_who_is_imported(old):
    n = old.run()
    assert n["parties"] == 4                                  # a, b, c, d: e is purged, f is inactive
    assert n["creators_new"] == 3 and n["merged_groups"] == 1 and n["merged_parties"] == 2 and n["conflicts"] == 1
    s = old.store()
    assert s.count() == 3
    assert not s.find("小黄") and not s.find("小蓝") and not s.find("purged_e_01") and not s.find("inactive_f_01")
    assert imp.format_summary(n).startswith("导入完成")
    assert "没有 relay token" not in imp.format_summary(n)


def test_accounts_come_over_with_state_source_who_and_day(old):
    old.run()
    s = old.store()
    a = old.creator(s, "小美")
    by = {(f["kind"], f["value"]): f for f in s.facts(a, live=False)}
    link = by[("dy_no", "test_dy_a")]
    assert link["state"] == "confirmed" and link["who"] == "店主" and "关联" in link["source"] and "register" in link["source"]
    assert int(link["said_at"]) == int(NOW)
    assert by[("dy_uid", UID)]["state"] == "confirmed"                    # the link's UID, stored whole
    assert by[("xhs_no", "xhs_a_01")]["state"] == "checked" and by[("xhs_no", "xhs_a_01")]["who"] == "我们"
    heard = by[("dy_no", "test_dy_a_alt")]
    assert heard["state"] == "heard" and heard["who"] == "她" and "私聊" in heard["source"] and int(heard["said_at"]) == int(NOW + 2)
    assert by[("dy_no", "bad_one_01")]["state"] == "rejected" and by[("dy_no", "bad_one_01")]["who"] == "店主"     # admin said it
    assert by[("xhs_no", "xhs_a_boss_01")]["state"] == "confirmed" and by[("xhs_no", "xhs_a_boss_01")]["who"] == "她那边的人"
    assert "品牌×小美合作群" in by[("xhs_no", "xhs_a_boss_01")]["source"] and "群" in by[("xhs_no", "xhs_a_boss_01")]["source"]
    assert by[("dy_no", "boss_said_01")]["who"] == "老板" and "老板私聊" in by[("dy_no", "boss_said_01")]["source"]
    text = s.read(a)
    assert "…1234" in text and UID not in text and "不是她的" in text and "有两个，用之前要问清" in text
    assert "美美酱" in text and "美美的小号" in text                       # nicknames became aliases


def test_the_rejected_account_stays_rejected_after_the_import(old):
    old.run()
    s = old.store()
    a = old.creator(s, "小美")
    from src.agent.dossier import DossierError
    with pytest.raises(DossierError):
        s.add_fact(a, "dy_no", "bad_one_01", source="聊天", who="她")


def test_chats_are_refs_and_names_computed_from_the_relay_token(old):
    n = old.run()
    s = old.store()
    a = old.creator(s, "小美")
    rows = s.db.execute("SELECT * FROM links WHERE creator_id = ? ORDER BY kind", (a,)).fetchall()
    got = {r["ref"]: r for r in rows}
    assert chat_ref(TOKEN, GROUP) in got and got[chat_ref(TOKEN, GROUP)]["kind"] == "group"
    assert got[chat_ref(TOKEN, GROUP)]["name"] == "品牌×小美合作群" and got[chat_ref(TOKEN, GROUP)]["role"] == "老板拉的群"
    for wxid in WXIDS[:2]:                                       # a and b: both private chats are on the one dossier
        assert got[chat_ref(TOKEN, wxid)]["kind"] == "private" and got[chat_ref(TOKEN, wxid)]["role"] == "她本人的私聊"
    assert chat_ref(TOKEN, "5550009@chatroom") not in got        # a group that is not linked is not hers
    assert len(rows) == 3 and n["links"] == 5                   # a: her chat + b's + the group; c and d: one private chat each
    assert imp.chat_ref(TOKEN, GROUP) == chat_ref(TOKEN, GROUP)


def test_history_comes_from_the_orders_without_receiver_or_waybill(old):
    old.run()
    s = old.store()
    a = old.creator(s, "小美")
    rows = s.db.execute("SELECT * FROM history WHERE creator_id = ? ORDER BY ref", (a,)).fetchall()
    assert [r["ref"] for r in rows] == ["YP2612010000001", "YP2612010000002"]
    assert rows[0]["kind"] == "sample_order" and "SENT" in rows[0]["text"] and "发出" in rows[0]["text"] and "签收" in rows[0]["text"]
    assert "WAITING_SEND" in rows[1]["text"] and rows[1]["source"] == "旧系统"
    raw = (old.home / "agent" / "dossiers.db").read_bytes()
    assert b"ZTO0000000001" not in raw and "中通".encode() not in raw


def test_the_stage_and_the_draft_note_become_a_clean_note(old):
    old.run()
    s = old.store()
    note = s.get(old.creator(s, "小美"))["note"]
    assert "sampled" in note and "顺丰" in note and PHONE not in note and "139****1111" in note
    assert "广东省佛山市" in note and "测试大道" not in note


def test_case_file_sections_become_note_todo_and_promise_facts(old):
    n = old.run()
    s = old.store()
    a = old.creator(s, "小美")
    rows = {(f["kind"], f["value"]): f for f in s.facts(a)}
    assert rows[("note", "喜欢黑色，M 码")]["source"] == "旧系统案卷"
    assert rows[("todo", "问她要不要口令")]["who"] == "旧系统" and rows[("promise", "老板答应补寄一顶白色")]["state"] == "heard"
    masked = [v for (k, v) in rows if k == "note" and "电话" in v][0]
    assert "139****1111" in masked and PHONE not in masked
    cut = [v for (k, v) in rows if k == "note" and "收货地址" in v][0]
    assert "广东省佛山市" in cut and "测试大道" not in cut and "详细地址已清除" in cut
    assert not [v for (k, v) in rows if "张三" in v or "这一段不导入" in v or v in ("（无）", "无")]
    assert n["case_skipped"] == 1                                # the recipient line: cannot be made safe
    assert n["case_lines"] == 5
    assert "没办完的承诺和待办" in s.read(a)


def test_nothing_private_is_in_the_database_bytes(old):
    old.run()
    raw = (old.home / "agent" / "dossiers.db").read_bytes()
    for secret in (*WXIDS, GROUP, BOSS_CHAT, "wxid_test_member", PHONE, "测试大道", "SECRET-relay-token", TOKEN, "88 号", "88号"):
        assert secret.encode("utf-8") not in raw, secret
    assert b"13900001111" not in raw


# ── the shared account, the conflict ─────────────────────────────────────────────────────────────────────────────────

def test_two_parties_sharing_a_confirmed_account_become_one_dossier_with_both_chats(old):
    n = old.run()
    s = old.store()
    a = old.creator(s, "小美")
    refs = {r["ref"] for r in s.db.execute("SELECT ref FROM links WHERE creator_id = ?", (a,))}
    assert {chat_ref(TOKEN, WXIDS[0]), chat_ref(TOKEN, WXIDS[1])} <= refs
    assert len(s.facts(a, ("dy_no",), live=True)) >= 1 and sum(1 for r in s.db.execute("SELECT * FROM creators WHERE merged_into IS NULL")) == 3
    assert n["merged_groups"] == 1 and "并成一份的 1 组" in imp.format_summary(n)


def test_an_account_on_two_different_names_not_confirmed_on_both_is_imported_on_neither(old):
    n = old.run()
    s = old.store()
    c, d = old.creator(s, "小红"), old.creator(s, "小绿")
    for cid in (c, d):
        assert not any(f["value"].lower() == "shared_cd_01" and f["kind"] == "dy_no" for f in s.facts(cid, live=False))
        notes = [f for f in s.facts(cid, ("note",)) if "conflict" in f["detail"]]
        assert len(notes) == 1 and "没有导入" in notes[0]["value"]
        assert "⚠" in s.read(cid)                                  # the read flags it
    assert n["conflicts"] == 1
    assert "冲突：1" in imp.format_summary(n)
    assert any(f["value"] == "only_c_01" for f in s.facts(c))     # her other account came over
    assert not s.find("shared_cd_01")                              # so the account can be given to the right one later


def test_same_name_sharing_an_unconfirmed_account_is_one_person(tmp_path, monkeypatch):
    monkeypatch.delenv("RELAY_TOKEN", raising=False)
    o = Old(tmp_path)
    s = PrmStore(o.db)
    s.add_fact(o.id["a"], "xhs_no", "same_name_01", state="heard", source="private", who="她", said_at=NOW)
    s.add_fact(o.id["b"], "xhs_no", "same_name_01", state="heard", source="private", who="她", said_at=NOW)
    s.close()
    n = o.run()
    assert n["conflicts"] == 1 and n["merged_groups"] == 1          # a + b are one (the confirmed dy account); the xhs one is theirs together
    assert any(f["value"] == "same_name_01" for f in o.store().facts(o.creator(o.store(), "小美")))


# ── idempotent, read-only, dry run ──────────────────────────────────────────────────────────────────────────────────

def test_a_rerun_adds_nothing_twice(old):
    first = old.run()
    s = old.store()
    before = tables(s)
    second = old.run()
    assert tables(old.store()) == before
    assert second["creators_new"] == 0 and second["creators_known"] == 3
    assert second["facts"] == {} and second["links"] == 0 and second["history"] == 0 and second["case_lines"] == 0
    assert first["facts"] and first["case_lines"] == 5


def test_a_rerun_never_overwrites_what_the_agent_wrote_since(old):
    old.run()
    s = old.store()
    a = old.creator(s, "小美")
    s.set_note(a, "我自己改过的备注")
    s.add_alias(a, "新别名")
    s.add_fact(a, "todo", "agent 自己加的待办", source="聊天", who="我们")
    group_ref = chat_ref(TOKEN, GROUP)
    s.unlink_chat(a, group_ref)                                      # the agent says: not hers after all
    s.set_state(a, "dy_no", "test_dy_a_alt", "rejected", source="店主说的", who="店主")
    s.done_todo(a, "问她要不要口令")
    s.close()
    old.run()
    s = old.store()
    assert s.get(a)["note"] == "我自己改过的备注"
    assert not s.has_link(a, group_ref)
    assert [f["state"] for f in s.facts(a, ("dy_no",), live=False) if f["value"] == "test_dy_a_alt"] == ["rejected"]
    assert [f["done_at"] is not None for f in s.facts(a, ("todo",)) if "要不要口令" in f["value"]] == [True]     # done stays done
    assert "agent 自己加的待办" in s.read(a) and "新别名" in s.read(a)


def test_new_things_in_the_old_system_come_in_on_the_next_run(old):
    old.run()
    p = PrmStore(old.db)
    p.add_sample_order("YP2612020000009", packet_id=2, deal_id=old.deal_a, party_id=old.id["a"], made_at=NOW + 99)
    p.add_fact(old.id["a"], "xhs_no", "xhs_new_77", state="checked", source="jst", who="", said_at=NOW + 100)
    p.close()
    n = old.run()
    assert n["history"] == 1 and n["facts"] == {"xhs_no": 1}


def test_the_old_database_is_opened_read_only_and_never_changed(old):
    before = digest(old.db)
    old.run()
    old.run(dry_run=True)
    assert digest(old.db) == before
    db = imp.open_old(old.db, old.ws)
    with pytest.raises(sqlite3.OperationalError):
        db.execute("UPDATE parties SET name = 'x'")
    db.close()


def test_dry_run_writes_nothing_and_counts_like_the_real_run(old):
    target = old.home / "agent" / "dossiers.db"
    dry = old.run(dry_run=True)
    assert not target.exists()
    real = old.run()
    assert dry == real
    before = digest(target)
    again = old.run(dry_run=True)                                    # against a copy of the real one: nothing new, nothing changed
    assert digest(target) == before and again["facts"] == {} and again["creators_known"] == 3
    assert imp.format_summary(dry, True).startswith("（试运行")


def test_the_summary_is_counts_only(old):
    n = old.run()
    text = imp.format_summary(n)
    for secret in ("小美", "小绿", "test_dy_a", "shared_cd", UID, "YP26", "老板答应", "品牌×", TOKEN, "…1234"):
        assert secret not in text, secret


# ── the old database in odd shapes ──────────────────────────────────────────────────────────────────────────────────

def test_an_old_database_without_the_newer_tables_and_columns_still_imports(tmp_path, monkeypatch):
    monkeypatch.delenv("RELAY_TOKEN", raising=False)
    home, ws = tmp_path / "home", tmp_path / "biz"
    home.mkdir()
    ws.mkdir()
    db = tmp_path / "old.db"
    c = sqlite3.connect(db)
    c.executescript("""
        CREATE TABLE parties (id INTEGER PRIMARY KEY, wxid TEXT, name TEXT, active INTEGER DEFAULT 1);
        CREATE TABLE deals (id INTEGER PRIMARY KEY, party_id INTEGER, stage TEXT DEFAULT 'talk');
        CREATE TABLE creator_links (party_id INTEGER, platform TEXT, account TEXT, uid TEXT, source TEXT, created_at REAL);
        INSERT INTO parties VALUES (1, 'wxid_old_one', '老客', 1), (2, 'wxid_old_two', '另一位', 1);
        INSERT INTO deals VALUES (1, 1, 'talk'), (2, 2, 'talk');
        INSERT INTO creator_links VALUES (1, 'dy', 'old_dy_01', '', 'register', 100.0);
    """)
    c.commit()
    c.close()
    config = {"token": TOKEN}
    (home / "config.json").write_text(json.dumps(config), encoding="utf-8")
    st = agent_settings.Settings(home=home, config=config, config_file=home / "config.json", provider={}, max_steps=40,
                                 preview_minutes=30, keep_days=14, workspace=home / "agent" / "workspace")
    n = imp.run_import(st, db, ws)
    assert n["creators_new"] == 2 and n["facts"] == {"dy_no": 1} and n["links"] == 2
    s = Dossiers(home / "agent" / "dossiers.db")
    cid = s.resolve("老客")
    f = s.facts(cid)[0]
    assert f["state"] == "checked" and f["value"] == "old_dy_01"       # no confirmed_by column: not confirmed by a person
    assert b"wxid_old_one" not in (home / "agent" / "dossiers.db").read_bytes()


def test_without_a_token_the_facts_come_over_and_no_chat_is_linked(old):
    old.config.pop("token")
    n = old.run()
    assert n["no_token"] and n["links"] == 0 and n["facts"]
    assert "没有 relay token" in imp.format_summary(n)


def test_the_token_file_and_the_environment_are_read_like_the_relay_tools_do(tmp_path, monkeypatch):
    tf = tmp_path / "t.txt"
    tf.write_text("FILE-token\n", encoding="utf-8")
    monkeypatch.delenv("RELAY_TOKEN", raising=False)
    assert imp.token_of({"token": "inline", "token_file": str(tf)}) == "FILE-token"
    assert imp.token_of({"token": "inline"}) == "inline" and imp.token_of({}) == ""
    monkeypatch.setenv("RELAY_TOKEN", "ENV-token")
    assert imp.token_of({"token": "inline", "token_file": str(tf)}) == "ENV-token"


def test_a_workspace_marker_of_another_database_is_refused(old):
    (old.ws / ".prm_db").write_text("00000000-another-database\n", encoding="utf-8")
    with pytest.raises(ValueError) as e:
        old.run()
    assert ".prm_db" in str(e.value)
    assert not (old.home / "agent" / "dossiers.db").exists()


# ── the command ──────────────────────────────────────────────────────────────────────────────────────────────────────

def test_the_command_reads_assistant_json_and_prints_counts(old, monkeypatch, capsys):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(old.home))
    assert imp.main(["--dry-run"]) == 0
    out = capsys.readouterr().out
    assert out.startswith("（试运行") and "达人 4 位" in out and "小美" not in out
    assert not (old.home / "agent" / "dossiers.db").exists()
    assert imp.main([]) == 0
    assert (old.home / "agent" / "dossiers.db").exists() and capsys.readouterr().out.startswith("导入完成")
    assert imp.main(["--config", str(old.home / "config.json"), "--bot-db", str(old.db), "--workspace", str(old.ws)]) == 0


def test_the_command_says_so_when_it_cannot_find_the_database(old, monkeypatch, capsys):
    monkeypatch.setenv("CLAUDE_RELAY_HOME", str(old.home))
    (old.home / "assistant.json").write_text("{}", encoding="utf-8")
    assert imp.main([]) == 2 and "bot_db" in capsys.readouterr().out
    assert imp.main(["--bot-db", str(old.home / "nope.db")]) == 2


@pytest.mark.skipif(not Path("/usr/bin/python3").exists(), reason="no system python")
def test_python39_imports_the_module(tmp_path):
    import subprocess
    root = Path(__file__).resolve().parents[1]
    done = subprocess.run(["/usr/bin/python3", "-X", "utf8", "-c", f"import sys; sys.path.insert(0, {str(root)!r})\n"
                           "import src.agent.dossier_import as m; print(m.REF_CHARS, m.chat_ref('t', 'c'))"],
                          capture_output=True, text=True, cwd=str(tmp_path))
    if "SyntaxError" in done.stderr and "3.9" not in sys.version:
        pytest.skip("system python too old")
    assert done.returncode == 0, done.stderr
    assert done.stdout.split()[0] == "12"


def test_the_module_runs_as_a_command_the_way_the_operator_types_it(old):
    import os
    import subprocess
    root = Path(__file__).resolve().parents[1]
    env = {**os.environ, "CLAUDE_RELAY_HOME": str(old.home)}
    env.pop("RELAY_TOKEN", None)
    done = subprocess.run([sys.executable, "-X", "utf8", "-m", "src.agent.dossier_import", "--dry-run"], capture_output=True, text=True,
                          cwd=str(root), env=env)
    assert done.returncode == 0, done.stderr
    assert done.stdout.startswith("（试运行，什么都没写）") and "达人 4 位" in done.stdout and "小美" not in done.stdout
    assert not (old.home / "agent" / "dossiers.db").exists()
    done = subprocess.run([sys.executable, "-X", "utf8", "-m", "src.agent.dossier_import"], capture_output=True, text=True, cwd=str(root), env=env)
    assert done.returncode == 0 and done.stdout.startswith("导入完成")
    if sys.platform != "win32":
        assert (old.home / "agent" / "dossiers.db").stat().st_mode & 0o777 == 0o600

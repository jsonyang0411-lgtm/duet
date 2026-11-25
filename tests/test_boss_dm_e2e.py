"""老板私聊交代的事 (PRM_BOSS_DM) end to end through the real relay and the real Mac worker, the model and the platform's
command line faked (tests/test_prm_draft_context_worker.py's fake claude, FakeNode, hat_match.py): his three messages in
his private chat (a 聊天记录 of product pages, her ERP card, 「按图给她建寄样单」) → the ack in his chat → one draft job →
the Mac drafts a jst.sample_order checked by photo (his pictures count: he vouches for them) with its comparison sheet
for the operators only → a held draft whose reply goes to him → 「执行」 → the order made by the fake command line →
the reply goes to the BOSS's chat; nothing ever goes to the creator; her group is owed its 寄样已安排.  Every name,
number and code is made up."""

import json
import sys
import time
from pathlib import Path
from types import SimpleNamespace

from test_picture_text import picture
from test_prm_boss_dm import CARD_SIZE, PAGE_SIZE, DmBackend, OcrBy, line, record_of
from test_prm_boss_groups import BOSS, BOSS_ID
from test_prm_draft_context_worker import (ACCOUNT, CODE_A, OTHER, SAMPLE_ORDER, SURE, her_row, hats, mac,  # noqa: F401
                                           order_rules)
from test_prm_platform_worker import fake_claude, node  # noqa: F401
from test_prm_worker import CREATOR, bot, run_one, worker, workspace  # noqa: F401

from src.prm import boss_dm as D
from src.prm import picture_text as P
from src.prm import record_files
from src.prm.boss_dm import BossDm
from src.prm.store import PENDING


def test_his_three_messages_become_a_held_sample_order_whose_reply_goes_to_him(worker, bot, mac, tmp_path):  # noqa: F811
    sent: list = []
    prm = bot.prm
    prm._send = lambda chat, text: sent.append((chat, text)) or True
    prm._config.prm_group_with = BOSS
    prm._config.prm_boss_dm = "on"
    prm.boss_dm = BossDm(prm, prm._config)
    backend = DmBackend()
    prm.boss_groups.attach(backend)
    prm.picture_text = P.PictureText(OcrBy(card=["达人昵称：小美", f"抖音号：{ACCOUNT}", "地区：浙江"]))
    order_rules(mac, rows=[her_row(account=OTHER)])         # (no earlier order of hers: the photo check decides)
    assert "〈手机1〉" in prm._mask(mac.party["id"], "收件人张三 13900001111", time.time())
    now = time.time()
    prm.boss_dm.sweep(now - 600)                            # (the baseline, before his messages)
    t = now - 90
    rec = record_of(t, 2)
    pages = [picture(tmp_path / "pages", f"p{k}.png", PAGE_SIZE, (k * 40, 9, 9)) for k in (1, 2)]
    for k, path in enumerate(pages, 1):
        backend.files[(BOSS_ID, rec["id"], str(k))] = path
    card = line(t + 30, "image", "[图片]")
    backend.images[(BOSS_ID, card["id"])] = picture(tmp_path, "card.png", CARD_SIZE, (1, 2, 3))
    ask = line(t + 60, "text", "按图给她建寄样单")
    backend.private[BOSS_ID] = [rec, card, ask]
    prm.boss_dm.sweep(now)
    assert sent == [(BOSS_ID, "好的老板")]
    prm.boss_dm.sweep(now + D.SETTLE_SEC + 30)
    [job] = [j for j in bot.relay.store.list_jobs(10) if j["chat_id"] == BOSS_ID]
    assert json.loads(job["meta"])["party_id"] == mac.party["id"]        # (her 抖音号 is linked: her deal)
    # the Mac: the first record picture is her hat for sure
    first = record_files.name_for(BOSS_ID, rec["id"], "1", pages[0])
    mac.hats.answers(match={first: SURE})
    mac.claude.answers(message_kind="faq", reply_draft="老板，寄样单建好了：{寄样单号}", platform_action=SAMPLE_ORDER,
                       intent="老板让照图寄样")
    run_one(worker, bot, mac.settings)
    [packet] = [p for p in prm.store.packets() if p["job_id"] == job["id"]]
    assert packet["status"] == PENDING and packet["chat_id"] == BOSS_ID and packet["route"] == D.ROUTE
    assert packet["meta"]["hold"] == D.HELD and packet["tool"] == "jst.sample_order"
    preview = packet["platform"]["preview"]
    assert preview["verdict"] == "ready", preview["problems"]
    facts = {f["label"]: f["value"] for f in preview["facts"]}
    assert facts["对图"].startswith(f"{CODE_A} 驼色：对的是")                  # (his forwarded picture counted)
    [sheet] = packet["meta"]["operator_files"]
    assert Path(sheet["path"]).is_file() and packet["attachments"] == []
    prompt = mac.claude.calls()[-1]["prompt"]
    assert prompt.count("这一份是老板在他和我们的私聊里交代的事") == 1 and "老板私聊交代时转来的聊天记录" in prompt
    # nothing goes by itself; 「执行」: the order is made, the reply goes to HIM
    prm.tick()
    assert sent == [(BOSS_ID, "好的老板")]
    decided = prm.decide(packet["id"], "execute")
    assert decided["ok"], decided
    run_one(worker, bot, mac.settings)
    executed = [c for c in mac.node.calls() if "sample-create" in c["argv"] and "--execute" in c["argv"]]
    assert len(executed) == 1
    prm.send_approved()
    replies = [text for chat, text in sent if chat == BOSS_ID]
    assert replies[0] == "好的老板" and replies[1].startswith("老板，寄样单建好了：") and "{寄样单号}" not in replies[1]
    assert [c for c, _ in sent if c != BOSS_ID] == [] and all(c != CREATOR for c, _ in sent)
    assert prm.store.packet(packet["id"])["status"] == "sent"
    # her side is owed its 寄样已安排 (no group of hers yet): on her deal, nothing sent anywhere
    deal = prm.store.deal_of(mac.party["id"])
    [debt] = [n for n in deal["notices"] if n["key"] == D.SHIP_KEY]
    assert debt["hats"] and not any("YP" in h for h in debt["hats"])
    assert sys.executable                                   # (the fake tools ran with this interpreter)

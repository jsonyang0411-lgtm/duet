"""老板在群里 @ 我们交代的事 and 认出图片里的字 together (PRM_BOSS_ASKS + PRM_PICTURE_TEXT, 2026-11-23): the real case
both switches are for.  A boss made a group with a creator's side and our account, forwarded his chat with her side
there (she bought the hat herself and wants an exclusive link; which hat is only in a screenshot of her order inside
the record; her 抖音 UID as words), then wrote 「@<our account> 做下专属链接」.  The record's picture is read into the
line the group keeps of it, the boss's @ becomes a draft job that is told that line, and the worker's prompt carries
both rules: what 〔老板交代〕 means and what 「图里的字」 is.  The backend is test_prm_boss_groups' fake, the recognizer
and the record's pictures are test_picture_text's stand-ins, the relay and the PRM service are real.  Every name,
number and word is made up."""

import json
import time

import pytest

from test_forwarded_records import as_message, record_xml
from test_picture_text import Ocr, Pictures, picture
from test_prm import Clock
from test_prm_boss_asks import ASK, MARK, ask, setup, stop
from test_prm_boss_groups import BOSS_ID, GROUP, gmsg, job_of
from test_prm_worker import worker  # noqa: F401

from src.prm import picture_text as P

UID = "5100000000000002"
PHONE = "13800001111"
ORDER = ["测试牌 >", "已签收,待确认收货", "测试牌 复古巴拿马草帽 遮阳", "¥299", "米白;M", f"收货人 小美 {PHONE}"]
FORWARDED = [("1", "小美商务", "她自己买了这个样品，能给个专属链接不", []), ("2", "小美商务", "", []),
             ("1", "老板测试", "可以，账号发我下", []), ("1", "小美商务", f"抖音uid：{UID}", []),
             ("2", "小美商务", "", []), ("1", "老板测试", "佣金25%，九折", [])]


@pytest.fixture
def clock():
    return Clock(time.mktime((2026, 11, 23, 11, 35, 0, 0, 0, -1)))


def test_the_bosss_record_with_an_order_screenshot_then_his_ask_is_one_job_that_knows_the_hat(clock, tmp_path, worker):
    b = setup(clock, tmp_path)
    shots = Pictures({"2": picture(tmp_path, "order.png")}, absent={"5"})     # (the 2nd picture: not downloaded yet)
    b.backend.record_picture = shots.record_picture
    b.prm.picture_text = P.PictureText(Ocr(ORDER))
    try:
        record = as_message(record_xml(FORWARDED))
        assert b.prm.handle(gmsg(b, "[文件]", sender=BOSS_ID, msg_type=49, special=record["special"])) is True
        # (part D, 2026-11-23: the record is his ask too; we have not spoken there: the group's 开场白 answers it)
        opening = job_of(b)
        assert json.loads(opening["meta"])["opening"] and json.loads(opening["meta"])["boss_ask"]["record"] is True
        b.clock.now += 20
        assert ask(b) is True                                      # (his @ then: a job of its own, as ever)
        assert b.relay.store.get(opening["id"])["status"] == "cancelled"
        job = job_of(b)
        meta = json.loads(job["meta"])
        assert isinstance(meta["boss_ask"], dict) and "opening" not in meta
        assert job["text"].endswith(MARK + ASK)
        [kept] = [x["text"] for x in meta["group"]["lines"] if x["text"].startswith("[聊天记录")]
        head, *notes = kept.split("\n")
        assert f"抖音uid：{UID}" in head and "佣金25%，九折" in head         # (the record's words: all of them)
        assert notes == ["（聊天记录里第 2 条的图，图里的字：测试牌 > / 已签收,待确认收货 / 测试牌 复古巴拿马草帽 遮阳 / "
                         "¥299 / 米白;M / 收货人 小美 〈手机1〉）",
                         "（聊天记录里第 5 条的图这台电脑上还没有，读不了）"]
        assert PHONE not in job["meta"] and "老板测试" not in job["meta"]    # (masked like her words; no boss's name)
        assert b.relay.store.files(job["id"]) == []                         # (a record's pictures: never attachments)
        # the worker's prompt for this job: both rules, once each, and the record with its notes in <group_context>
        prompt = worker.prm_prompt({"text": job["text"], "meta": meta}, 1, "小美", "deals/1.md", [], [])
        assert prompt.count(worker.BOSS_ASK_LINE) == 1 and prompt.count(worker.PICTURE_TEXT_LINE) == 1
        context = prompt[prompt.index("<group_context>"):prompt.index("</group_context>")]
        assert "测试牌 复古巴拿马草帽 遮阳" in context and "读不了" in context and UID in context
    finally:
        stop(b)

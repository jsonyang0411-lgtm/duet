"""Tests for coalescing split WeChat bubbles into one conversational turn."""

import unittest

from src.wechat.burst import MessageBurstBuffer


def _msg(
    content,
    *,
    message_id="m1",
    sender_id="wxid_ee",
    sender_name="Ee",
    chat_id="room1@chatroom",
    is_at=False,
    msg_type=1,
):
    return {
        "message_id": message_id,
        "chat_id": chat_id,
        "group_name": "测试群",
        "chat_name": "测试群",
        "sender_id": sender_id,
        "sender_name": sender_name,
        "content": content,
        "msg_type": msg_type,
        "timestamp": 100,
        "is_at_mentioned": is_at,
        "is_group": True,
    }


class MessageBurstBufferTests(unittest.TestCase):
    def test_same_sender_split_bubbles_flush_as_one_turn(self):
        buffer = MessageBurstBuffer(window_sec=2.0, max_messages=5)

        self.assertEqual(
            buffer.push(_msg("土豆姐", message_id="m1"), now=0.0),
            [],
        )
        self.assertEqual(
            buffer.push(_msg("在呀", message_id="m2"), now=0.5),
            [],
        )
        self.assertEqual(
            buffer.push(_msg("我就是", message_id="m3"), now=1.0),
            [],
        )

        ready = buffer.flush_due(now=3.1)

        self.assertEqual(len(ready), 1)
        self.assertEqual(ready[0]["content"], "土豆姐\n在呀\n我就是")
        self.assertEqual(ready[0]["_burst_count"], 3)
        self.assertEqual(
            ready[0]["_burst_message_ids"],
            ["m1", "m2", "m3"],
        )

    def test_different_senders_are_not_merged(self):
        buffer = MessageBurstBuffer(window_sec=1.0)

        buffer.push(_msg("土豆姐", message_id="m1", sender_id="wxid_ee"), now=0.0)
        buffer.push(_msg("在呀", message_id="m2", sender_id="wxid_tudou"), now=0.1)

        ready = buffer.flush_due(now=1.2)

        self.assertEqual([msg["content"] for msg in ready], ["土豆姐", "在呀"])
        self.assertNotIn("_burst_count", ready[0])
        self.assertNotIn("_burst_count", ready[1])

    def test_at_mention_flag_is_preserved_across_burst(self):
        buffer = MessageBurstBuffer(window_sec=1.0)

        buffer.push(_msg("@商务助手", message_id="m1", is_at=True), now=0.0)
        buffer.push(_msg("推荐几首英文歌", message_id="m2"), now=0.2)

        ready = buffer.flush_due(now=1.3)

        self.assertEqual(len(ready), 1)
        self.assertTrue(ready[0]["is_at_mentioned"])
        self.assertEqual(ready[0]["content"], "@商务助手\n推荐几首英文歌")

    def test_an_at_of_this_account_itself_is_preserved_across_burst_and_absent_stays_absent(self):
        """老板在群里 @ 我们交代的事 (2026-11-23): the WCDB backend's ``at_me`` survives a burst (any of its lines); a burst of
        lines without the key (another backend's) gets none."""
        buffer = MessageBurstBuffer(window_sec=1.0)
        buffer.push({**_msg("@测试商务号 做下专属链接", message_id="m1", is_at=True), "at_me": True}, now=0.0)
        buffer.push({**_msg("就是上面那款", message_id="m2"), "at_me": False}, now=0.2)
        buffer.push(_msg("在吗", message_id="m3", sender_id="wxid_other"), now=0.2)
        buffer.push(_msg("在的", message_id="m4", sender_id="wxid_other"), now=0.3)
        ready = {msg["sender_id"]: msg for msg in buffer.flush_due(now=1.5)}
        self.assertTrue(ready["wxid_ee"]["at_me"] and ready["wxid_ee"]["_burst_count"] == 2)
        self.assertNotIn("at_me", ready["wxid_other"])

    def test_disabled_buffer_returns_immediately(self):
        buffer = MessageBurstBuffer(enabled=False)
        message = _msg("在吗")

        self.assertEqual(buffer.push(message, now=0.0), [message])

    def test_media_is_never_held(self):
        buffer = MessageBurstBuffer(window_sec=2.0)
        image = _msg("[图片]", message_id="m1", msg_type=3)

        self.assertEqual(buffer.push(image, now=0.0), [image])


if __name__ == "__main__":
    unittest.main()

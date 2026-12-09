"""src/agent/phones.py (and ``sendkind.phone_in`` / ``mask_phones``): the ONE phone reader of the agent, review N3.

The reviewer's probe (p_phone.py / p_numphone.py) found number forms that got past the old reader: a ``+86`` in front, a number
split by newlines, tabs, ``* ( ) : | ~``, zero-width characters, Chinese capital numerals, a number given as a JSON number.  Every
number here is made up.  What is NOT a phone (a 19-digit product id, a 14-digit waybill, a date) stays free.
"""

import pytest

from src.agent.phones import MASK, mask_phones, phone_in, phone_spans, texts_of
from src.agent.sendkind import clean_text
from src.agent.base import ToolError

PHONES = [
    "13800138000", "138 0013 8000", "138-0013-8000", "１３８００１３８０００", "一三八零零一三八零零零", "+86 138 0013 8000", "+8613800138000",
    "86-13800138000", "0086 13800138000", "(+86)13800138000", "138*0013*8000", "138\n0013\n8000", "138\t0013\t8000", "138（0013）8000",
    "138​0013​8000", "138 0013 8000", "壹叁捌零零壹叁捌零零零", "幺三八零零幺三八零零零", "①③⑧00138000", "138.0013.8000", "138:0013:8000",
    "138 · 0013 · 8000", "138|0013|8000", "138~0013~8000", "138､0013､8000", "微信：13800138000", "1 3 8 0 0 1 3 8 0 0 0", "13800138000a",
    "a13800138000", "138 0013 8000 8", "１３８ ００１３ ８０００", "一三八〇〇一三八〇〇〇", "138零零一三八零零零", "13,800,138,000",
    "138 - 0013 - 8000", "138 \n\t 0013 ‏ 8000", "電話１３８０．０１３８０００", "١٣٨٠٠١٣٨٠٠٠", "13800138000, 13 件", "订单 20261210 13800138000",
    "1⁠3⁠8⁠0⁠0⁠1⁠3⁠8⁠0⁠0⁠0", "一三八零零一三八零零零", "壹叁捌 零零壹叁 捌零零零", "+86 138 0013 8000", "008613800138000", "86 138 0013 8000",
]
NOT_PHONES = [
    "0757-86123456", "075786123456", "400-820-8820", "手机号尾号8000", "138oo138ooo", "3000000000000000901", "75123456789012",
    "订单 20241209 数量 12", "2026-12-10 13:45:30", "A7260101001A-M", "138001380001", "12800138000", "1380013800", "13 800",
    "共 13 件，800 元", "", "好的，老师～样品这两天寄出❤️，运单号发您。订单 2024 号", "第一二三四五六七八九", "两个", "1.5", "99.9 元",
    "https://example.com/a/1234567", "SF1234567890123", "100-200-300",
]


@pytest.mark.parametrize("text", PHONES)
def test_a_phone_number_in_any_written_form_is_found(text):
    assert phone_in(text), ascii(text)
    assert phone_spans(text)


@pytest.mark.parametrize("text", NOT_PHONES)
def test_long_ids_waybills_dates_and_ordinary_numbers_are_not_phones(text):
    assert not phone_in(text), ascii(text)
    assert mask_phones(text) == text


def test_only_whole_digit_groups_count_a_longer_unbroken_run_is_never_cut():
    assert not phone_in("13800138000123")                 # (14 digits, one run)
    assert not phone_in("a213800138000")                  # (12 digits, one run)
    assert phone_in("13800138000 123")                    # (the number and then another number)
    assert phone_in("123 13800138000")


def test_a_number_given_as_a_json_number_is_read_as_its_text():
    for value in (13800138000, 13800138000.0, 1.3800138e10, "13800138000"):
        assert any(phone_in(t) for t in texts_of(value)), value
    assert texts_of(True) == [] and texts_of(None) == [] and texts_of([1]) == []
    assert not any(phone_in(t) for v in (3000000000000000901, 0.25, 12) for t in texts_of(v))


def test_the_text_the_mask_leaves_is_the_text_around_the_number_and_never_a_digit_of_it():
    assert mask_phones("联系 138 0013 8000，谢谢") == f"联系 {MASK}，谢谢"
    assert mask_phones("A：13800138000 B：+86 139-0000-1111。") == f"A：{MASK} B：+{MASK}。"
    assert mask_phones("一三八零零一三八零零零") == MASK
    assert mask_phones("13800138000,13800138001") == f"{MASK},{MASK}"
    out = mask_phones("x138\n0013\n8000y")
    assert out == f"x{MASK}y"


def test_clean_text_refuses_the_new_forms_and_keeps_every_old_answer():
    for text in ("电话 +86 138 0013 8000", "138\n0013\n8000", "138*0013*8000", "(+86)13800138000", "壹叁捌零零壹叁捌零零零"):
        with pytest.raises(ToolError) as e:
            clean_text("您的号码 " + text)
        assert "手机号" in str(e.value)
    ordinary = "好的，老师～样品这两天寄出❤️，运单号发您。订单 2024 号"
    assert clean_text(ordinary) == ordinary

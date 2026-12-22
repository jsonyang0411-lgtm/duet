"""新旧助手共用的货盘路径与平台判断。"""

import pytest

from src import huopan


@pytest.mark.parametrize("platform,words", [
    ("dy", "发抖音货盘"), ("xhs", "发小红书的款式清单"), ("tb", "淘宝当季热卖"),
])
def test_platform_and_catalogue_file_agree(platform, words):
    assert huopan.is_catalogue_request(words)
    assert huopan.requested_platform(words) == platform
    name = huopan.top30_path(platform)
    for path in (name, "./" + name, "/tmp/store/" + name, ("C:/store/" + name).replace("/", "\\")):
        assert huopan.is_huopan(path)
        assert huopan.top30_platform(path) == platform
        assert not huopan.is_category_chart(path)


def test_catalogue_cannot_be_guessed_from_a_number_or_conflicting_platforms():
    assert huopan.conflicting_platforms("抖音、小红书的货盘都给我")
    assert not huopan.requested_platform("抖音、小红书的货盘都给我")
    assert not huopan.is_catalogue_request("货盘第 3 款有链接吗")
    assert not huopan.is_catalogue_request("请单发马术帽分类图")
    assert not huopan.top30_platform("assets/huopan/货盘-抖音TOP12.jpg")
    assert not huopan.top30_platform("assets/products/货盘-淘宝TOP30.jpg")
    assert not huopan.is_huopan("assets/products/单款.jpg")
    assert huopan.is_category_chart("assets/huopan/07-报童棒球帽.png")

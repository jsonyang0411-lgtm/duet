import pytest
from test_agent_delegation import d
from test_agent_autonomy import GROUP, HER, reply
from test_agent_daily import enable
from src.agent import requirements as req
from src.agent.base import Ctx, ToolError
from src.agent.dossier import Dossiers
from src.agent.kinds import Outcome


def context(d, turn=1):
    ctx = Ctx(settings=d.settings, session="batch", workspace=d.settings.workspace,
              proposals=d.proposals, turn=turn, by="look", focus=GROUP)
    ctx.input_versions = {"owner": [req.version(d.proposals._db, "owner"), None], GROUP: req.capture(d.proposals, GROUP)}
    return ctx


def file_item(d, ctx, i, link, prefix="【陈陈心选】", rate=25):
    action = dict(action="dy.channel_goods" if link else "dy.designated_commission",
                  item_id=f"test-product-123{i}", creator_platform_id="fake-uid-6543")
    action.update(dict(title_prefix=prefix) if link else dict(commission_rate=rate))
    run = dict(skus=[dict(id="sku", price=100, stock=10, name="米色")], campaign=dict(discount=15)) if link else {}
    lines = ["达人：…6543（昵称：陈陈吖）", f"商品：测试兔耳帽第{i}款" + "长标题"*20,
             "低佣金规则：底线 5%", "大促报名：活动到 12-31 23:59，报名最长审 48 小时"]
    d.proposals.propose(ctx, "platform", "抖店", lines, dict(action=action), run)


@pytest.mark.parametrize("style", ["clean", "compact"])
def test_grouped_approval(d, style):
    d.settings.card_style = style
    ctx = context(d)
    for link in (True, False):
        for i in range(1,5):
            file_item(d, ctx, i, link)
    card = d.proposals.card("batch", 1)
    assert len(card.splitlines()) <= 12 and card.count("陈陈吖") == 1 and "【陈陈心选】" in card
    assert "底线" not in card and "48 小时" not in card and "写命令" not in card
    assert "12-31" in card and "85.00" in card and "米色" in card and "库存10" in card
    assert all(f"[{i+4},{i}]" in card for i in range(1, 5))
    d.w._send_card(card)
    d.w._flush()
    assert len(d.told()) == 1 and len(d.told()[0].splitlines()) <= 12
    full = d.proposals.operator_line("owner", "看 5001").text
    assert "长标题"*20 in full and "48 小时" in full and "底线" in full
    assert "先完成" in d.proposals.operator_line("owner", "执行 5001 的 1").text
    ran = []

    def execute(item, *args):
        n = item["n"]
        assert n > 4 or n + 4 in ran
        ran.append(n)
        return Outcome("done", [f"专属链接：https://example.test/p/{n}"] if n <= 4 else ["已开佣金"], "ok", {}, "ok")
    d.platform.execute = execute
    req.observe_owner(d.proposals._db, dict(kind="text", text="给另一位达人阿梨改话术"))
    assert d.proposals.operator_line("owner", "执行 5001 的 5").states == ("done",)
    receipt = d.proposals.operator_line("owner", "执行 5001").text
    assert sorted(ran) == list(range(1,9))
    assert len([r for r in receipt.splitlines() if "测试兔耳帽" in r]) == 7
    assert receipt.count("https://example.test/") == 4


def test_prefix_exact_and_replace(d):
    file_item(d, context(d), 1, True, "【陈陈吖专属】")
    d.relay.say(GROUP, "标题前缀【陈陈心选】")
    with pytest.raises(ToolError):
        file_item(d, context(d, 2), 1, True, "【陈陈吖专属】")
    file_item(d, context(d, 2), 1, True)
    assert d.item()["state"] == "stale"
    assert d.item(5002)["payload"]["action"]["title_prefix"] == "【陈陈心选】"


@pytest.mark.parametrize("reason", ["陈陈吖先暂停", "#5001 先别办", "file", "quote"])
def test_owner_scope(d, reason):
    file_item(d, context(d), 1, False, rate=28)
    if reason == "file":
        d.relay.say(GROUP, "收件地址与手机号13800138000", kind="file")
    else:
        req.observe_owner(d.proposals._db, dict(kind="text", text="阿梨改话术" if reason=="quote" else reason))
    if reason == "quote":
        d.settings.card_style = "clean"
        d.operator_says("执行", quote=d.proposals.card("batch", 1))
        assert d.item()["state"] == "done", d.told()
    else:
        receipt = d.proposals.operator_line("s", "执行 5001").text
        assert "需求已变" in receipt and ("新文件" if reason=="file" else "暂停") in receipt
        assert "13800138000" not in receipt and not d.platform.ran


@pytest.mark.parametrize("conflict", [True, False])
def test_merge_command(d, conflict):
    store = Dossiers(d.settings.agent_home / "dossiers.db")
    a, b = store.create("Mona"), store.create("梦小米儿")
    store.link_chat(a, HER, "Mona")
    store.link_chat(b, GROUP, "米儿群", "group")
    store.add_fact(b, "dy_no", "demo_momo", source="店主说的", who="店主")
    if conflict:
        store.add_fact(a, "dy_no", "demo_momo", source="店主说的", who="店主", state="rejected")
    d.operator_says(f"合并档案 #{b} 到 #{a}")
    if conflict:
        assert "不能合并" in d.told()[-1] and store.count() == 2
    else:
        assert store.get(b)["id"] == a and store.has_link(a, GROUP) and store.has_link(a, HER)
        assert store.accounts(a)[0]["value"] == "demo_momo"
    store.close()


@pytest.mark.parametrize("chat", [HER, GROUP])
def test_daily_standard_terms(d, chat):
    enable(d)
    d.relay.say(chat, "佣金和直播支持是怎样的？")
    words = "标准佣金25%，直播日常价9折，当期活动至12月31日，赠小配件"
    reply(d, chat=chat, text=words)
    d.now_look(chat)
    prompt = d.first_text()
    assert "私聊或单达人合作群主动询问" in prompt
    assert "核实的当期活动及截止日" in prompt and "跨月不承诺续期" in prompt
    assert "新好友开场白和货盘可标 auto_ok=true" in prompt
    assert d.relay.sends_to(chat) == [words] and d.item()["state"] == "done"


def test_daily_group_special_terms_require_owner(d):
    enable(d)
    d.relay.say(GROUP, "能给30%佣金和8.5折吗？")
    reply(d, chat=GROUP, text="老师，我跟负责人确认一下。", auto_ok=False)
    d.now_look(GROUP)
    assert "超过 25%、坑位、保底、8.5 折等特批仍问店主" in d.first_text()
    assert d.relay.sends_to(GROUP) == [] and d.item()["state"] == "proposed"


@pytest.mark.parametrize("style", ["compact", "clean"])
def test_single_decision_hides_routine_checks_but_keeps_risk(d, style):
    d.settings.card_style = style
    file_item(d, context(d), 1, False, rate=26)
    card = d.proposals.card("batch", 1)
    assert "26%" in card and "超标准" in card and "陈陈吖" in card
    assert "底线" not in card and "48 小时" not in card
    assert "底线" in d.proposals.operator_line("owner", "看 5001").text


def test_group_label_without_platform_nickname_is_also_an_owner_scope(d):
    d.settings.card_style = "clean"
    ctx = context(d)
    ctx.focus_name = "ACE7CN x 栗子"
    action = dict(action="dy.designated_commission", item_id="fake-1234", creator_platform_id="fake-uid",
                  commission_rate=25)
    d.proposals.propose(ctx, "platform", "抖音百应", ["商品：测试贝雷帽"], dict(action=action))
    assert "栗子" in d.proposals.card("batch", 1).splitlines()[0]
    req.observe_owner(d.proposals._db, dict(kind="text", text="栗子先暂停"))
    assert "暂停" in d.proposals.operator_line("s", "执行 5001").text
    assert not d.platform.ran

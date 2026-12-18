"""P13: the hand cards ``handcard_make`` renders go through the visual critic too: their own PNGs are what it looks at (no other
renderer), the renderer's red 待定 is the operator's to settle (the delivery goes flagged at once, and the batch is never a clean
one for the automation), a clean batch passes as before.  The fake renderer and catalogue of tests/test_agent_handcards.py."""

from src.agent import critic, selfcheck

from test_agent_handcards import ITEM3, item, world  # noqa: F401 (fixture)


def batch(world):
    folder = sorted(world.outbox.glob("手卡-*"))[-1]
    cards = sorted(folder.glob("*.png"))
    return folder, cards, [{"path": f"outbox/{folder.name}/{c.name}", "sha256": critic._sha(c)} for c in cards]


def test_a_batch_with_a_red_pending_is_reviewed_flagged_on_delivery_and_never_clean(world):
    got = world.call(creator="小美", call="小美", items=[item(ITEM3, "度假遮阳帽")])          # (no material in its title: 待定)
    assert not got.error, got.text
    assert "视觉自检发现" in got.text and "第 1 款 还有红字待定：材质" in got.text and "（要店主定）" in got.text
    folder, cards, files = batch(world)
    verdict = critic.verdict_of(world.settings, files[0]["sha256"])
    assert verdict["kind"] == "handcard" and verdict["file"] == f"outbox/{folder.name}" and verdict["renderer"] == "png"
    assert not selfcheck.clean_handcard(world.settings, files[0]["path"], files[0]["sha256"])
    seen = critic.gate(world.ctx, files)                                               # (nothing to rework: flagged at once)
    assert seen.flagged and seen.images == [] and any("第 1 款 还有红字待定" in line for line in seen.lines)


def test_a_clean_batch_passes_the_critic_and_stays_a_clean_one(world):
    got = world.call(creator="小美", call="小美", items=[item()])
    assert not got.error, got.text
    _, cards, files = batch(world)
    assert all(critic.verdict_of(world.settings, f["sha256"])["issues"] == [] for f in files)
    assert "视觉自检通过（手卡图本身）" in got.text
    assert selfcheck.clean_handcard(world.settings, files[0]["path"], files[0]["sha256"])
    assert critic.gate(world.ctx, files) == critic.Gate()

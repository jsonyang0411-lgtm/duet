"""Shared setup of tests/test_agent_writes*.py: a worker home, a work folder, the settings, a Ctx and a clock.

Not a test module.  Nothing here touches ~/.claude-relay (CLAUDE_RELAY_HOME is a temporary folder) and no platform
CLI runs for real (the platform tests answer through tests/platform_fakes.py's fake ``node``).
"""

import json
from pathlib import Path

from src.agent import proposals as P
from src.agent import settings as agent_settings
from src.agent.base import Ctx, Registry
from src.agent.tools import write_tools

from platform_fakes import DY_ITEM, DY_UID, catalog

CREATOR = "5100000000000002"          # = platform_fakes.DY_UID (invented)


class Everyone(set):
    """``ctx.known`` of the tests that are not about where a creator's id came from: every id counts as seen in a read
    (tests/test_agent_writes_who.py uses a real, empty set)."""

    def __contains__(self, item):
        return True


class Clock:
    def __init__(self, start=1_800_000_000.0):
        self.t = start

    def __call__(self):
        return self.t

    def later(self, minutes):
        self.t += minutes * 60.0


class Env:
    """settings + worker module + proposals + registry of one test."""

    def __init__(self, tmp_path, monkeypatch, platforms_config=None, preview_minutes=30):
        self.home = Path(tmp_path) / "home"
        self.home.mkdir()
        self.prm = Path(tmp_path) / "prm"
        (self.prm / "kb").mkdir(parents=True)
        (self.prm / "kb" / "products.json").write_text(json.dumps(catalog()), encoding="utf-8")
        config = {"prm_workspace": str(self.prm), "agent": {"preview_minutes": preview_minutes}}
        if platforms_config is not None:
            config["platforms"] = platforms_config
        (self.home / "config.json").write_text(json.dumps(config), encoding="utf-8")
        monkeypatch.setenv("CLAUDE_RELAY_HOME", str(self.home))
        # (bundles really start at 5001; most of these tests count from #1 to keep their sentences short, and the ones
        #  that test the numbering put the real start back: tests/test_agent_writes_expiry.py)
        monkeypatch.setattr(P, "FIRST_BUNDLE", 1)
        self.settings = agent_settings.load()
        agent_settings.prepare(self.settings)
        self.worker = agent_settings.load_module("webot_agent_worker", agent_settings.WORKER_FILE)
        monkeypatch.setattr(self.worker, "HOME_DIR", self.home)
        self.platforms = self.worker.platforms
        self.clock = Clock()
        self.events = []
        self.proposals = P.Proposals(self.settings, clock=self.clock)
        self.registry = Registry()
        write_tools.register(self.registry, self.settings)
        self.turn = 0

    def reopen(self):
        """What a restart does: another Proposals on the same file."""
        self.proposals = P.Proposals(self.settings, clock=self.clock)
        return self.proposals

    def ctx(self, new_turn=True, session="s1", proposals="default", known="everyone"):
        if new_turn:
            self.turn += 1
        return Ctx(settings=self.settings, session=session, workspace=self.settings.workspace,
                   proposals=self.proposals if proposals == "default" else proposals, turn=self.turn,
                   known=Everyone() if known == "everyone" else known, log=self.events.append)

    def call(self, name, args, ctx=None):
        return self.registry.call(ctx or self.ctx(), name, args)

    def rows(self, sql="SELECT * FROM items ORDER BY id"):
        return [dict(r) for r in self.proposals._db.execute(sql).fetchall()]

    def state(self, n=1, bundle=1):
        return self.rows(f"SELECT state FROM items WHERE bundle = {bundle} AND n = {n}")[0]["state"]


def designated(item=DY_ITEM, rate=20, creator=DY_UID):
    return {"action": "dy.designated_commission", "item_id": item, "creator_platform_id": creator,
            "commission_rate": rate}

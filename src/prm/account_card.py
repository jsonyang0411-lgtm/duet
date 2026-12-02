"""PLACEHOLDER of the card's reader (PRM_ACCOUNT_CARD), only so the users' worktree runs: the recorder's real file
replaces this one at the merge.  The contract's four members; ``known`` / ``uid`` / ``text`` give what ``entries``
(party id -> list) holds, nothing otherwise.  Tests replace ``PrmService.account_card`` with a fake of their own."""


class AccountCard:
    def __init__(self, service=None, config=None, **_):
        self.on = str(getattr(config, "prm_account_card", "off") or "off").strip().lower() == "on"
        self.entries: dict = {}

    def known(self, party_id) -> list:
        return list(self.entries.get(party_id) or []) if self.on else []

    def uid(self, party_id, platform: str = "dy") -> str:
        return next((e["uid"] for e in self.known(party_id) if e.get("platform") == platform and e.get("uid")), "")

    def text(self, party_id) -> list:
        return []

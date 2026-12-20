"""Executable repository invariants: replace prose rules in CLAUDE.md / README.md with code.

Everything enforced here used to live as unstructured Markdown rules that bloated agent
context windows and drifted from reality.  Keep this file fast (< 1 s) and stdlib-only.
"""

from __future__ import annotations

import ast
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
AGENT_DIR = ROOT / "src" / "agent"
TOOLS_DIR = AGENT_DIR / "tools"
SAMPLE_SITE_DIR = ROOT / "sample_site"

# 1. Proposals public API surface (also guarded in test_agent_writes.py)
PROPOSALS_PUBLIC_METHODS = ["card", "operator_line", "propose", "stale_sends", "waiting"]

# 2. Direct-execution / relay calls forbidden in src/agent/tools/*.py
FORBIDDEN_TOOL_SNIPPETS = (
    ".stale_sends(",
    ".deliver(",
    ".upload(",
    ".operator_line(",
    "Relay(",
    ".relay(",
    ".kinds",
    ".send(",
)

# 3. Office subprocess files are the ONLY src/agent modules permitted to touch office deps
OFFICE_SUBPROCESS_FILES = {"office.py", "office_pptx.py", "office_worker.py"}
FORBIDDEN_AGENT_IMPORTS = {
    "openpyxl",
    "pptx",
    "playwright",
    "requests",
    "httpx",
    "openai",
    "anthropic",
    "fastapi",
    "flask",
    "selenium",
    "pyautogui",
}

# 4. Frozen legacy src/prm/ surface: deleting old files/switches is encouraged; adding new ones fails.
FROZEN_PRM_FILES = {
    "__init__.py", "account_card.py", "account_find.py", "admin_commands.py", "anchor.py",
    "boss_at_tell.py", "boss_dm.py", "boss_groups.py", "card_use.py", "card_waybill.py",
    "contact.py", "deals.py", "draft_context.py", "followup_daily.py", "friend_add_wechat.py",
    "friend_adds.py", "gates.py", "generic.py", "group_auto_name.py", "group_link.py",
    "handcards.py", "link_cmd.py", "link_resolve.py", "open_pictures.py", "oscompat.py",
    "owed_tell.py", "page_alerts.py", "parcels.py", "picture_fetch.py", "picture_ledger.py",
    "picture_text.py", "pii.py", "plan.py", "platforms.py", "premise.py", "recall_drop.py",
    "recent_chat.py", "record_files.py", "result.py", "retention.py", "sample_site.py",
    "service.py", "staff_chat.py", "store.py", "takeover_tell.py", "task_words.py",
    "tasks.py", "three_party.py", "wechat_review.py",
}

FROZEN_PRM_ENVS = {
    "PRM_ACCOUNT_CARD", "PRM_ACCOUNT_FIND", "PRM_AUTO_MODE_GROUPS", "PRM_AUTO_REGISTER",
    "PRM_BOSS_ASKS", "PRM_BOSS_ASK_ACK", "PRM_BOSS_AT_TELL", "PRM_BOSS_AT_TELL_MIN",
    "PRM_BOSS_CALL", "PRM_BOSS_DM", "PRM_BOSS_DM_ACK", "PRM_BOSS_GROUPS",
    "PRM_BOSS_GROUP_MAX", "PRM_BOSS_GROUP_PICK", "PRM_BOSS_PREMISE", "PRM_BUYIN_SYNC_MIN",
    "PRM_CARD_WAYBILL", "PRM_CATCHUP_HOURS", "PRM_COMMISSION_AFTER", "PRM_COPILOT", "PRM_DB",
    "PRM_DRAFT_CONTEXT", "PRM_DRAFT_RECENT_CHAT", "PRM_EDGE", "PRM_EDGE_TOKEN",
    "PRM_FOLLOWUP_DAILY", "PRM_FOLLOWUP_DAILY_AT", "PRM_FRIEND_ADD", "PRM_FRIEND_ADD_AUTO",
    "PRM_FRIEND_ADD_AUTO_HOURS", "PRM_FRIEND_ADD_AUTO_LINK", "PRM_FRIEND_ADD_BRAND",
    "PRM_FRIEND_ADD_DAILY_MAX", "PRM_FRIEND_ADD_GAP_SEC", "PRM_FRIEND_ADD_GREETING",
    "PRM_FRIEND_ADD_REMARK", "PRM_FRIEND_ADD_WECHAT", "PRM_GROUPS_AUTO_ALL",
    "PRM_GROUPS_AUTO_LINK", "PRM_GROUPS_REVIEW", "PRM_GROUPS_WECHAT_PICK", "PRM_GROUP_ANCHOR",
    "PRM_GROUP_AUTO_NAME", "PRM_GROUP_HER_SIDE", "PRM_GROUP_KEEP_COPILOT", "PRM_GROUP_NAME",
    "PRM_GROUP_NAME_TEMPLATE", "PRM_GROUP_NAME_WAIT_HOURS", "PRM_GROUP_OPERATORS",
    "PRM_GROUP_OURS", "PRM_GROUP_SETTLE_SEC", "PRM_GROUP_WITH", "PRM_HANDCARDS",
    "PRM_HOLDING_MIN", "PRM_HOLDING_TEXT", "PRM_LINKED_GROUPS_AUTO", "PRM_LINK_RESOLVE",
    "PRM_LOGISTICS_GROUP", "PRM_NIGHT_AUTO_HOURS", "PRM_NIGHT_HOLDING_TEXT",
    "PRM_NO_HOLDING", "PRM_OPENING_AUTO_MIN", "PRM_OPEN_PICTURES", "PRM_OWED_TELL",
    "PRM_OWED_TELL_AGAIN_MIN", "PRM_OWED_TELL_MIN", "PRM_OWED_TELL_QUIET",
    "PRM_PICTURE_FETCH", "PRM_PICTURE_TEXT", "PRM_PLAN", "PRM_PLATFORM_GENERIC",
    "PRM_REACH_LAST_SPOKE", "PRM_RECORD_PICTURES", "PRM_REPLY_PARTS", "PRM_RETENTION_DAYS",
    "PRM_SAMPLE_SIGN_DAYS", "PRM_SAMPLE_SITE_AUTO", "PRM_SAMPLE_SITE_MIN",
    "PRM_SAMPLE_SITE_TIERS", "PRM_SAMPLE_SITE_UNMATCHED_DAYS", "PRM_SAMPLE_SYNC_MIN",
    "PRM_SAMPLE_WAYBILL_DAYS", "PRM_SEND_PACE", "PRM_SHIP_EACH_PACKAGE", "PRM_SIGNED_HELLO",
    "PRM_SIGNED_HELLO_DELAY_HOURS", "PRM_SIGNED_HELLO_HOURS", "PRM_STAFF_CHAT",
    "PRM_TAKEOVER_MIN", "PRM_TAKEOVER_TELL", "PRM_TASKS", "PRM_TASK_WORDS",
    "PRM_WECHAT_ALERTS", "PRM_WECHAT_COMMANDS", "PRM_WECHAT_REVIEW",
}

DUMMY_PHONES = {"13800138000", "13800000000", "13900000000"}
PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
SECRET_RE = re.compile(
    r"(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z\-_]{30,}|/Users/doupi/)"
)

ROOT_CLAUDE_MAX_BYTES = 4096
ROOT_CLAUDE_MAX_LINES = 90
AGENTS_MAX_BYTES = 8 * 1024
STALE_ROOT_GLOBS = (
    "CODEBASE_REFERENCE.md",
    "probe-*.txt",
    "probe-*.png",
    "prm-merge-reply*.md",
    "edge-protocol.md",
    "edge-friends-reply.md",
    "*-test.md",
    "cross-network.md",
    "voice-recognition-design.md",
    "wechat4-add-friend-handover.md",
    "sample-site.md",
    "src/agent/README.md",
    "src/edge/README.md",
)

# Legacy agent.DEFAULTS keys predating typed Settings fields; all NEW defaults MUST be Settings fields.
LEGACY_HELPER_ONLY_DEFAULTS = {
    "auto_expire_send_hours",
    "deck_writes",
    "operator_coalesce_sec",
    "ships_minutes",
    "site_poll_minutes",
}
PHONE_HELPERS = {"phone_in", "mask_phones", "phone_spans"}


def _agent_py_files():
    return sorted(p for p in AGENT_DIR.rglob("*.py") if "__pycache__" not in p.parts)


def test_proposals_public_surface_locked():
    tree = ast.parse((AGENT_DIR / "proposals.py").read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.ClassDef) and node.name == "Proposals":
            public = sorted(
                n.name for n in node.body
                if isinstance(n, ast.FunctionDef) and not n.name.startswith("_")
            )
            assert public == PROPOSALS_PUBLIC_METHODS, (
                f"Proposals public methods changed: {public} != {PROPOSALS_PUBLIC_METHODS}"
            )
            return
    raise AssertionError("class Proposals not found in src/agent/proposals.py")


def test_agent_tools_forbid_direct_execution_and_relay():
    violations = []
    for p in sorted(TOOLS_DIR.glob("*.py")):
        txt = p.read_text(encoding="utf-8")
        for tok in FORBIDDEN_TOOL_SNIPPETS:
            if tok in txt:
                violations.append(f"{p.name} contains forbidden token {tok!r}")
    assert not violations, "\n".join(violations)


def test_agent_stdlib_only_no_unconditional_third_party_imports():
    stdlib = getattr(sys, "stdlib_module_names", None)
    violations = []
    for p in _agent_py_files():
        if p.name in OFFICE_SUBPROCESS_FILES:
            continue
        tree = ast.parse(p.read_text(encoding="utf-8"), filename=str(p))
        # Check forbidden packages anywhere in file
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.Import):
                names = [a.name.split(".")[0] for a in node.names]
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                names = [node.module.split(".")[0]]
            for top in names:
                if top in FORBIDDEN_AGENT_IMPORTS:
                    violations.append(f"{p.relative_to(ROOT)}:{node.lineno} imports forbidden {top!r}")
        # Check top-level unconditional imports are stdlib or local package
        if stdlib is not None:
            for node in tree.body:
                names = []
                if isinstance(node, ast.Import):
                    names = [a.name.split(".")[0] for a in node.names]
                elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                    names = [node.module.split(".")[0]]
                for top in names:
                    if top not in stdlib and top not in ("src", "tools", "sample_site"):
                        violations.append(
                            f"{p.relative_to(ROOT)}:{node.lineno} unconditional non-stdlib import {top!r}"
                        )
    assert not violations, "\n".join(violations)


def test_office_review_renderer_runs_only_in_the_office_child():
    """P13: ``office_review.py`` (the visual critic's renderer) is imported by ``office_worker.py`` alone, and only inside the
    request handler: the libraries it reaches never load in the agent's own process."""
    violations = []
    for p in _agent_py_files():
        tree = ast.parse(p.read_text(encoding="utf-8"), filename=str(p))
        for node in ast.walk(tree):
            names = []
            if isinstance(node, ast.ImportFrom) and node.level >= 1:
                names = [a.name for a in node.names] + ([node.module] if node.module else [])
            elif isinstance(node, ast.Import):
                names = [a.name.split(".")[-1] for a in node.names]
            if "office_review" in names and p.name != "office_worker.py":
                violations.append(f"{p.relative_to(ROOT)}:{node.lineno} imports office_review")
    worker = ast.parse((AGENT_DIR / "office_worker.py").read_text(encoding="utf-8"))
    top = [n for n in worker.body if isinstance(n, ast.ImportFrom) and any(a.name == "office_review" for a in n.names)]
    assert not top, "office_worker.py must import office_review inside the handler only"
    assert not violations, "\n".join(violations)


def test_agent_python39_syntax_floor():
    violations = []
    for p in _agent_py_files():
        tree = ast.parse(p.read_text(encoding="utf-8"), filename=str(p))
        has_future = any(
            isinstance(n, ast.ImportFrom)
            and n.module == "__future__"
            and any(a.name == "annotations" for a in n.names)
            for n in tree.body
        )
        for node in ast.walk(tree):
            if hasattr(ast, "Match") and isinstance(node, ast.Match):
                violations.append(f"{p.relative_to(ROOT)}:{node.lineno} uses Python 3.10+ match/case")
        if not has_future:
            for node in ast.walk(tree):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    anns = [a.annotation for a in node.args.args + node.args.kwonlyargs if a.annotation]
                    if node.returns:
                        anns.append(node.returns)
                    for ann in anns:
                        if any(isinstance(sub, ast.BinOp) and isinstance(sub.op, ast.BitOr) for sub in ast.walk(ann)):
                            violations.append(
                                f"{p.relative_to(ROOT)}:{node.lineno} uses PEP 604 union without __future__.annotations"
                            )
    assert not violations, "\n".join(violations)


def test_legacy_prm_frozen_no_new_modules_or_switches():
    current_files = {p.name for p in (ROOT / "src" / "prm").glob("*.py")}
    added_files = sorted(current_files - FROZEN_PRM_FILES)
    assert not added_files, f"src/prm/ is frozen; new modules forbidden: {added_files}"

    cfg = (ROOT / "src" / "config.py").read_text(encoding="utf-8")
    current_envs = set(re.findall(r'os\.getenv\(\s*"(PRM_[A-Z0-9_]+)"', cfg))
    added_envs = sorted(current_envs - FROZEN_PRM_ENVS)
    assert not added_envs, f"PRM_* switches are frozen; new switches forbidden: {added_envs}"


def test_sample_site_strict_csp_no_inline_code():
    pages = (SAMPLE_SITE_DIR / "pages.py").read_text(encoding="utf-8")
    assert not re.search(r"<script(?![^>]*\bsrc=)[^>]*>", pages, re.I), "inline <script> violates CSP"
    assert not re.search(r"\sstyle=", pages, re.I), "inline style= violates CSP"
    assert not re.search(r"\son[a-z]+=", pages, re.I), "inline event handler on*= violates CSP"


OPS_DIR = AGENT_DIR / "ops"
# P14: the approval console reads agent.db and files jobs; it never writes the proposals' tables, never calls an executor,
# a relay or Proposals' internals, and reaches 「执行」/「取消」 only as a whole line through the operator session's ``turn``.
FORBIDDEN_OPS_SNIPPETS = (
    ".operator_line(", "kind.execute(", ".kinds[", ".kinds.get(", ".deliver(", ".upload(", "Relay(", ".relay.", "._approve(", "._do_item(",
    "._run_item(", "._begin(", "._cancel_bundles(", "proposals._set(", "UPDATE items", "INSERT INTO items",
    "DELETE FROM items", "UPDATE bundles", "INSERT INTO bundles",
)


def test_ops_console_pages_strict_csp_no_inline_code():
    pages = (OPS_DIR / "pages.py").read_text(encoding="utf-8")
    assert not re.search(r"<script(?![^>]*\bsrc=)[^>]*>", pages, re.I), "inline <script> violates CSP"
    assert not re.search(r"\sstyle=", pages, re.I), "inline style= violates CSP"
    assert not re.search(r"\son[a-z]+=", pages, re.I), "inline event handler on*= violates CSP"
    app = (OPS_DIR / "app.py").read_text(encoding="utf-8")
    csp = re.search(r'CSP = \((.*?)\)\n', app, re.S).group(1)
    assert "script-src 'self'" in csp and "style-src 'self'" in csp and "unsafe-" not in csp


def test_ops_console_never_executes_or_writes_proposals_itself():
    violations = []
    for p in sorted(OPS_DIR.glob("*.py")):
        txt = p.read_text(encoding="utf-8")
        for tok in FORBIDDEN_OPS_SNIPPETS:
            if tok in txt:
                violations.append(f"ops/{p.name} contains forbidden token {tok!r}")
    assert not violations, "\n".join(violations)
    door = (OPS_DIR / "door.py").read_text(encoding="utf-8")
    assert "session.turn(cmd)" in door and "parse_line(cmd) is None" in door


def test_no_pii_secrets_or_machine_paths_in_active_code():
    violations = []
    targets = [
        *[p for p in AGENT_DIR.rglob("*") if p.is_file() and p.suffix in (".py", ".md", ".js", ".css")],
        *[p for p in SAMPLE_SITE_DIR.rglob("*") if p.is_file() and p.suffix in (".py", ".js", ".css")],
        ROOT / "CLAUDE.md",
    ]
    for p in targets:
        if not p.exists() or "__pycache__" in p.parts:
            continue
        txt = p.read_text(encoding="utf-8", errors="ignore")
        for m in PHONE_RE.finditer(txt):
            if m.group(0) not in DUMMY_PHONES:
                violations.append(f"{p.relative_to(ROOT)} contains phone-like digits")
        if SECRET_RE.search(txt):
            violations.append(f"{p.relative_to(ROOT)} contains secret or local user path")
    assert not violations, "\n".join(violations)


def test_root_claude_md_is_lean_and_free_of_obsolete_pointers():
    claude_md = ROOT / "CLAUDE.md"
    assert claude_md.exists(), "root CLAUDE.md missing"
    raw = claude_md.read_bytes()
    txt = raw.decode("utf-8")
    lines = txt.splitlines()
    assert len(raw) <= ROOT_CLAUDE_MAX_BYTES, (
        f"CLAUDE.md too large ({len(raw)} B > {ROOT_CLAUDE_MAX_BYTES} B); move rules to tests/lint"
    )
    assert len(lines) <= ROOT_CLAUDE_MAX_LINES, (
        f"CLAUDE.md too long ({len(lines)} lines > {ROOT_CLAUDE_MAX_LINES})"
    )
    for banned in ("CODEBASE_REFERENCE.md", "PRM_COPILOT", "PRM_PLAN"):
        assert banned not in txt, f"CLAUDE.md references obsolete {banned}"


def test_agents_guides_stay_short_and_point_to_existing_files():
    """防止测试清单重新挤满项目指令，并校验按需查阅的本地入口。"""
    for guide in (ROOT / "AGENTS.md", *sorted((ROOT / "src").glob("*/AGENTS.md"))):
        size = guide.stat().st_size
        assert 0 < size <= AGENTS_MAX_BYTES, (
            f"{guide.relative_to(ROOT)} 应保持精简，当前 {size} 字节，上限 {AGENTS_MAX_BYTES} 字节"
        )
        text = guide.read_text(encoding="utf-8")
        for target in re.findall(r"\]\(([^)\s]+)\)", text):
            path = target.partition("#")[0]
            if path and "://" not in path:
                assert (guide.parent / path).exists(), f"{guide.relative_to(ROOT)} 链接失效 {target}"


def test_no_stale_root_docs_or_probe_artifacts():
    leftovers = []
    for pattern in STALE_ROOT_GLOBS:
        for p in sorted(ROOT.glob(pattern)):
            leftovers.append(p.name)
    assert not leftovers, f"Stale root docs/probes must stay archived or removed: {leftovers}"


def test_ci_check_runner_exists_and_is_valid():
    runner = ROOT / "tools" / "run_checks.py"
    assert runner.exists(), "tools/run_checks.py required by .github/workflows/tests.yml"
    ast.parse(runner.read_text(encoding="utf-8"), filename=str(runner))


def test_agent_settings_new_defaults_must_be_typed_dataclass_fields():
    """Converted from recurring ablation failure mode #1 (9/9 trials):
    every new key in settings.DEFAULTS must be exposed as a typed field on Settings,
    avoiding dual-source config-dict helper precedence quirks or forgotten attributes.
    """
    import dataclasses
    from src.agent import settings as agent_settings

    field_names = {f.name for f in dataclasses.fields(agent_settings.Settings)}
    missing_fields = sorted(set(agent_settings.DEFAULTS) - field_names - LEGACY_HELPER_ONLY_DEFAULTS)
    assert not missing_fields, (
        f"New agent.DEFAULTS keys must have typed Settings fields: {missing_fields}"
    )


def test_agent_tools_import_phone_helpers_from_phones_directly():
    """Converted from recurring ablation failure mode #2 (5/9 trials):
    tools must import phone_in / mask_phones / phone_spans directly from ..phones,
    never indirectly via ..sendkind re-exports.
    """
    violations = []
    for p in sorted(TOOLS_DIR.glob("*.py")):
        tree = ast.parse(p.read_text(encoding="utf-8"), filename=str(p))
        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module and "sendkind" in node.module:
                bad = sorted(a.name for a in node.names if a.name in PHONE_HELPERS)
                if bad:
                    violations.append(f"{p.name}:{node.lineno} imports {bad} via sendkind instead of ..phones")
    assert not violations, "\n".join(violations)


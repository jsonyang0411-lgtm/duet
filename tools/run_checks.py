#!/usr/bin/env python3
"""Offline pytest entry point. Default = invariants + agent + sample_site + this runner.

--all discovers tests/ as usual. --workers 1 (or --serial) runs one pytest.
--fast and --changed [REF] are development shortcuts, never the default CI suite.
"""
from __future__ import annotations

import argparse
import os
import re
import shlex
import subprocess
import sys
import tempfile
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from fnmatch import fnmatchcase
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LINT = ("tests/test_repo_invariants.py", "tests/test_agent_reads_playbook.py")
SLOW = {"tests/test_sample_site_flow.py", "tests/test_agent_writes_real_assist.py"}

# Measured seconds per group on the six-worker Mac run at 17c8e57. Keep the
# two desktop integration runs apart and put new suites on the lightest shard.
FAST_GROUPS = (
    (12.39, ("agent_daily", "web_lease")),
    (11.41, ("agent_autonomy", "agent_chat_reuse", "agent_fast_tools", "agent_writes_who",
             "agent_scheduler", "agent_send_target", "run_checks")),
    (18.40, ("agent_hat_daemon", "agent_llm", "agent_reads_playbook", "agent_send_gate_fixes", "repo_invariants")),
    (16.25, ("agent_delegation", "agent_llm_perf", "agent_llm_stream", "agent_product_catalog", "agent_writes_bundle")),
    (17.98, ("agent_p13_router", "agent_send_gate", "agent_writes", "agent_writes_door", "desktop_acceptance")),
    (18.20, ("web_desktop",)),
)
FAST_CORE = {f"tests/test_{name}.py" for _, names in FAST_GROUPS for name in names}
FAST_EXTRA = ("deploy_tools", "source_desktop", "ipc_auth")
DEPLOY_TESTS = ("deploy_tools", "deploy_audit", "deploy_runtime", "deploy_cutover", "deploy_prm", "deploy_prm_windows")
CHANGED_EXTRA = ("web_desktop", "web_lease", "desktop_acceptance", "deploy_assets", *DEPLOY_TESTS, *FAST_EXTRA)

# Separate the known integration suites first. Balance the rest by LPT using
# approximate relative costs from pytest --durations (new files fall back to size).
SEEDS = (*sorted(SLOW), "tests/test_agent_p85_speed.py", "tests/test_agent_bench.py")
WEIGHTS = {
    "sample_site_mac": 18, "agent_xhs_price_scope": 14, "sample_site_flow": 14,
    "agent_p85_speed": 11, "agent_upgrade": 10, "agent_jst_samples": 9,
    "agent_writes_doc": 8, "agent_office_limits": 7, "agent_daily": 7,
    "agent_bench": 6, "agent_p19_prices": 6, "agent_live_card_terms": 6,
    "agent_deck_execute": 6, "agent_deck_preview": 5, "agent_xhs_samples": 4,
    "agent_llm": 4, "agent_llm_stream": 4, "agent_p11_links": 4, "agent_handcards": 4,
    "agent_metrics": 4, "agent_writes_platform": 4, "agent_writes_real_assist": 2,
    "deploy_tools": 6, "web_desktop": 18, "desktop_acceptance": 9, "web_lease": 5,
}
RELATED = {
    "tools/run_checks.py": ("run_checks",),
    "tools/deploy_assets.py": (*DEPLOY_TESTS, "deploy_assets"),
    "tools/deploy_*.py": DEPLOY_TESTS,
    "src/agent/watch.py": ("agent_watch", "agent_delegation", "agent_delegation_receipts"),
    "desktop.py": ("web_desktop", "desktop_acceptance", "source_desktop"),
    "src/web/agent_supervisor.py": ("web_desktop", "web_lease", "ipc_auth"),
    "src/web/desktop_*.py": ("web_desktop", "desktop_acceptance", "source_desktop"),
    "src/web/*.py": ("web_desktop", "desktop_acceptance"),
    "src/agent/watch_instance.py": ("agent_daily", "agent_delegation", "web_desktop", "web_lease",
                                    "desktop_acceptance", "ipc_auth"),
    "src/agent/delegation.py": ("agent_delegation", "ipc_auth"),
    "src/agent/daily.py": ("agent_daily", "ipc_auth"),
    "src/agent/router.py": ("agent_p13_router", "agent_fast_tools"),
    "src/agent/llm.py": ("agent_llm", "agent_llm_stream", "agent_llm_perf"),
    "tools/assistant/product_catalog.py": ("agent_product_catalog", "agent_reads"),
    "tools/assistant/chat_format.py": ("agent_chat_reuse", "agent_reads"),
    "tools/assistant/hat_daemon.py": ("agent_hat_daemon",),
    "tools/assistant/hat_runtime.py": ("agent_hat_daemon",),
    "tools/assistant/bench_hat_daemon.py": ("agent_hat_daemon", "agent_hat_diagnose"),
    "tools/claude_relay/draft_context.py": ("agent_hat_daemon", "agent_hat_diagnose"),
}


def present(names):
    return {f"tests/test_{name}.py" for name in names if (ROOT / "tests" / f"test_{name}.py").is_file()}


def files(all_tests=False, *, fast=False):
    if fast:
        # Missing mandatory core files must fail the run, never silently disappear.
        return sorted(FAST_CORE | present(FAST_EXTRA))
    patterns = ("**/test_*.py", "**/*_test.py") if all_tests else (
        "test_repo_invariants.py", "test_agent*.py", "test_sample_site*.py", "test_run_checks.py")
    return sorted({p.relative_to(ROOT).as_posix() for pattern in patterns
                   for p in (ROOT / "tests").glob(pattern) if p.is_file()})


def changes(ref):
    raw = subprocess.check_output(
        ["git", "diff", "--name-only", "-z", "--no-renames", "--end-of-options", ref, "--"], cwd=ROOT)
    raw += subprocess.check_output(
        ["git", "ls-files", "-z", "--others", "--exclude-standard", "--", "tests", "src", "tools", "sample_site"],
        cwd=ROOT)
    return set(os.fsdecode(raw).split("\0")) - {""}


def changed_targets(paths, active):
    """A single unmapped edit broadens the run. Keep explicitly touched slow tests too."""
    selected = set(LINT)
    available = set(active) | present(CHANGED_EXTRA)
    fallback = not paths
    for path in paths:
        if path.startswith("tests/") and Path(path).match("test_*.py") and (ROOT / path).is_file():
            selected.add(path)
            continue
        # More specific patterns precede their directory defaults in RELATED.
        names = next((names for pattern, names in RELATED.items() if fnmatchcase(path, pattern)), ())
        if not names and path.startswith("src/agent/") and path.endswith(".py"):
            names = ("agent_" + Path(path).stem,)
        matches = {"tests/test_" + name + ".py" for name in names} & available
        if not matches:
            fallback = True
        selected.update(matches)
    if fallback:
        selected.update(set(active) - SLOW)
    return sorted(selected)


def shards(targets, workers, *, fast=False):
    if workers == 1:
        return [targets]
    # pytest exits 5 when a module-level importorskip (or conftest's browser
    # ignore) is the only file in a shard. Give each shard a regular file first,
    # even for a tiny --changed run. Never reinterpret a subprocess exit code.
    optional = {p for p in targets if p == "tests/test_functional.py" or
                re.search(rb"(?m)^(?:\w+\s*=\s*)?pytest\.(?:importorskip|skip)\(", (ROOT / p).read_bytes())}
    groups = [[] for _ in range(min(max(1, len(targets) - len(optional)), workers))]
    loads = [0.0] * len(groups)
    if fast and len(groups) == len(FAST_GROUPS):
        for i, (seconds, names) in enumerate(FAST_GROUPS):
            groups[i].extend(f"tests/test_{name}.py" for name in names)
            loads[i] = seconds
        targets = sorted(set(targets) - FAST_CORE)

    def weight(path):
        return WEIGHTS.get(Path(path).stem[5:]) or max(.15, (ROOT / path).stat().st_size / 16000)

    for path in sorted(targets, key=lambda p: (p not in optional, p in SEEDS, weight(p)), reverse=True):
        i = min(range(len(groups)), key=loads.__getitem__)
        groups[i].append(path)
        loads[i] += weight(path)
    return [sorted(group) for group in groups]


def run_shard(targets, discover=None):
    start = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="webot-") as tmp:
        home = Path(tmp) / "home"
        home.mkdir()
        # pytest uses shlex.split on PYTEST_ADDOPTS, also on Windows.
        env = dict(os.environ, TMPDIR=tmp, TEMP=tmp, TMP=tmp, CLAUDE_RELAY_HOME=str(home),
                   PYTEST_ADDOPTS="-o " + shlex.quote("cache_dir=" + str(Path(tmp) / "cache")),
                   PYTHONIOENCODING="utf-8")
        # Explicit files bypass collect_ignore. Keep directory discovery for --all.
        if discover is not None:
            targets = ["tests"] + ["--ignore=" + path for path in sorted(set(discover) - set(targets))]
        proc = subprocess.run([sys.executable, "-m", "pytest", *targets, "-q"], cwd=ROOT,
                              env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              encoding="utf-8", errors="replace")
        lines = proc.stdout.rstrip().splitlines()
        counts = Counter({"error" if kind == "errors" else kind: int(n)
                          for n, kind in re.findall(r"(\d+) (passed|failed|skipped|errors?\b|xfailed|xpassed)",
                                                    lines[-1] if lines else "")})
        return proc.returncode, proc.stdout, counts, time.monotonic() - start


def run(groups, discover=None):
    start = time.monotonic()
    total = Counter()
    code = 0
    with ThreadPoolExecutor(max_workers=len(groups)) as pool:
        jobs = [pool.submit(run_shard, group, discover) for group in groups]
        for i, job in enumerate(jobs, 1):
            status, output, counts, elapsed = job.result()
            if status or len(groups) == 1:
                print(output, end="")
            print(f"[{i}/{len(groups)}] {len(groups[i-1])} files, {dict(counts)}, {elapsed:.2f}s, exit={status}",
                  flush=True)
            total.update(counts)
            code = code or status
    print(f"Total: {total['passed']} passed, {total['failed']} failed, {total['error']} errors, "
          f"{total['skipped']} skipped in {time.monotonic() - start:.2f}s")
    return code


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--lint", action="store_true", help="Executable invariants only")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--all", action="store_true", help="Entire tests/ directory")
    mode.add_argument("--fast", action="store_true", help="Only the core regression subset and selected phase tests")
    mode.add_argument("--changed", nargs="?", const="HEAD", metavar="REF", help="Affected tests plus invariants")
    parallel = parser.add_mutually_exclusive_group()
    parallel.add_argument("--workers", default="auto", help="auto (up to 6), or a positive integer")
    parallel.add_argument("--serial", action="store_true", help="Equivalent to --workers 1")
    args = parser.parse_args(argv)
    if args.lint:
        return subprocess.call([sys.executable, "-m", "pytest", *LINT, "-q"], cwd=ROOT)
    try:
        workers = min(os.cpu_count() or 1, 6) if args.workers == "auto" else int(args.workers)
        if workers < 1:
            raise ValueError
    except ValueError:
        parser.error("--workers must be auto or a positive integer")
    targets = files(args.all)
    if args.changed is not None:
        try:
            targets = changed_targets(changes(args.changed), targets)
        except (OSError, subprocess.CalledProcessError) as error:
            parser.error(str(error))
    elif args.fast:
        core = files(fast=True)
        missing = [path for path in core if not (ROOT / path).is_file()]
        if missing:
            parser.error("missing --fast tests: " + ", ".join(missing))
        skipped = set(targets) - set(core)
        print(f"--fast runs only the core subset ({len(core)} files). Skipped {len(skipped)} default files "
              f"including {len(skipped & SLOW)} slow integration files.", flush=True)
        targets = core
    return run(shards(targets, 1 if args.serial else workers, fast=args.fast), targets if args.all else None)


if __name__ == "__main__":
    raise SystemExit(main())

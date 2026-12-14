#!/usr/bin/env python3
"""Unified check runner for local dev and .github/workflows/tests.yml.

Usage:
    python tools/run_checks.py           # fast active suite: invariants + agent + sample_site
    python tools/run_checks.py --all     # full repository pytest suite
    python tools/run_checks.py --lint    # executable repo invariants only (< 1 s)
"""

from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Run webot checks")
    parser.add_argument("--all", action="store_true", help="Run the entire tests/ directory")
    parser.add_argument("--lint", action="store_true", help="Run executable repo invariants only")
    args = parser.parse_args(argv)

    if args.lint:
        targets = ["tests/test_repo_invariants.py", "tests/test_agent_reads_playbook.py"]
    elif args.all:
        targets = ["tests"]
    else:
        targets = [
            "tests/test_repo_invariants.py",
            *sorted(str(p.relative_to(ROOT)) for p in (ROOT / "tests").glob("test_agent*.py")),
            *sorted(str(p.relative_to(ROOT)) for p in (ROOT / "tests").glob("test_sample_site*.py")),
        ]

    cmd = [sys.executable, "-m", "pytest", *targets, "-q"]
    return subprocess.call(cmd, cwd=str(ROOT))


if __name__ == "__main__":
    raise SystemExit(main())

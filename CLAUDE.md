# CLAUDE.md

## Active Scope vs Frozen Legacy
- **Active code**: `src/agent/` (primary AI agent runtime, stdlib-only, Python 3.9+), `sample_site/` (product selection web app, strict CSP), `tools/assistant/assist.py` + `tdocs.py` (order/sheet CLI), `src/relay/agent_*.py` & `src/wechat/wcdb_*.py` (Windows gateway).
- **Frozen legacy**: `src/prm/` and `PRM_*` switches are frozen (do not add modules or switches; only reuse `platforms.py`, `generic.py`, `handcards.py`, `oscompat.py`, `pii.py` as libraries). Ignore `src/edge/`, `src/influencer/`, and `tools/assistant/workfolder/`.

## Irreducible Engineering Rules
1. **Git**: Commit locally after verified changes; **never `git push`** unless explicitly requested. Never trigger real external platform writes or real WeChat sends.
2. **Safety model**: Every external write must go through tool-layer `Propose -> Approve -> Execute` (never rely on prompt-only bans; never call executors/relays from `src/agent/tools/*.py`).
3. **Configurability**: Put operational thresholds (concurrency, quiet hours, delays, limits) in `config.json` `agent.*` with safe defaults — never hardcode business thresholds.
4. **No WeChat GUI clicking**: Never add mouse/scroll/OCR-click automation for WeChat 4.1. Un-downloaded pictures are reported to the operator.
5. **Runtime business playbooks**: `src/agent/playbook/*.md` is loaded by the runtime agent (not developer docs); keep edits within `test_agent_reads_playbook.py` budgets.

## Verification Commands
```bash
# Fast executable invariants (< 1 s) — replaces prose checklists
../webot-invite/.venv/bin/python tools/run_checks.py --lint

# Active suite (invariants + agent + sample_site)
../webot-invite/.venv/bin/python tools/run_checks.py

# Targeted pytest
../webot-invite/.venv/bin/python -m pytest tests/test_repo_invariants.py tests/test_agent_writes.py -q
```

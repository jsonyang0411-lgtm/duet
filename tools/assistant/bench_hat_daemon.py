"""Diagnose an installed hat kit or benchmark a read-only copy with five synthetic inputs."""
from __future__ import annotations

import argparse
import json
import os
import re
import struct
import subprocess
import sys
import tempfile
import time
import zlib
from pathlib import Path

if __name__ == "__main__" and "--diagnose" in sys.argv:
    sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.assistant import hat_daemon, hat_refresh
from tools.claude_relay import draft_context


DEPENDENCIES = ("numpy", "PIL", "torch", "open_clip")
PROBE = """
import importlib, site, sys

def offline(event, args):
    if event.startswith("socket.") or event in ("subprocess.Popen", "os.system", "urllib.Request"):
        raise PermissionError("offline")

print("version", "%d.%d.%d" % sys.version_info[:3], flush=True)
sys.addaudithook(offline)
site.main()
for name in sys.argv[1:]:
    try:
        importlib.import_module(name)
    except ModuleNotFoundError as exc:
        state = "missing" if exc.name == name else "missing_dependency"
    except Exception:
        state = "import_failed"
    else:
        state = "ok"
    print(name, state, flush=True)
"""


def _interpreter(python):
    """Keep the venv path intact. Never forward child output, environment secrets or exception text."""
    imports = dict.fromkeys(DEPENDENCIES, "not_checked")
    result = dict(path=str(python), exists=python.is_file(), executable=False, version=None,
                  status="missing", imports=imports)
    if not result["exists"]:
        return result
    result["executable"] = os.access(python, os.X_OK)
    if not result["executable"]:
        result["status"] = "not_executable"
        return result
    if not re.fullmatch(r"python(?:\d+(?:\.\d+)*)?(?:\.exe)?", python.name, re.I):
        result["status"] = "unexpected_interpreter_name"
        return result
    with tempfile.TemporaryDirectory(prefix="webot-hat-probe-") as temp:
        env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "WINDIR", "PATHEXT") if k in os.environ}
        env.update(HOME=temp, USERPROFILE=temp, APPDATA=temp, LOCALAPPDATA=temp, TMPDIR=temp, TEMP=temp, TMP=temp,
                   HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1", HAT_NO_JST="1")
        try:
            child = subprocess.run([str(python), "-I", "-S", "-B", "-X", "utf8", "-c", PROBE, *DEPENDENCIES],
                                   cwd=temp, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                   env=env, timeout=60, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            output = child.stdout
            result["status"] = "ok" if child.returncode == 0 else "probe_failed"
        except subprocess.TimeoutExpired as exc:
            output = exc.stdout or b""
            result["status"] = "timeout"
        except OSError:
            result["status"] = "launch_failed"
            return result
    for line in output.decode("utf-8", "replace").splitlines():
        key, _, value = line.partition(" ")
        if key == "version" and re.fullmatch(r"\d+\.\d+\.\d+", value):
            result["version"] = value
        elif key in imports and value in ("ok", "missing", "missing_dependency", "import_failed"):
            imports[key] = value
    if result["status"] == "ok" and (not result["version"] or "not_checked" in imports.values()):
        result["status"] = "incomplete"
    return result


def _index(root):
    """Only inspect index metadata. Never import the kit or trigger its refresh path."""
    result = dict(path=str(root), exists=root.is_dir(), entries=None, status="missing")
    if not result["exists"]:
        return result
    v2 = (root / "vectors-dinos.npy").is_file()
    try:
        active = hat_refresh.active_v2(root) if v2 else hat_refresh.current(root)[0]
    except (KeyError, OSError, TypeError, ValueError):
        result["status"] = "invalid_generation"
        return result
    parts = hat_refresh.PARTS + (("vectors-dinos.npy",) if v2 else ())
    files = {name: (root / name).is_file() for name in ("hat_match.py", "hatlib.py")}
    files.update({name: (active / name).is_file() for name in parts})
    result.update(active=str(active), files=files, status="missing_files")
    if files["entries.json"]:
        try:
            entries = hat_refresh.read(active / "entries.json")
            if not isinstance(entries, list):
                raise ValueError
            result["entries"] = len(entries)
            if all(files.values()):
                result["status"] = "ok" if entries else "empty"
        except (OSError, ValueError, RecursionError):
            result["status"] = "invalid_entries"
    return result


def _local_path(value):
    # Never inspect UNC paths or echo a URL, a query string or a malformed setting.
    return (isinstance(value, str) and not re.search(r"[\x00-\x1f\x7f]|[?&=]", value)
            and not re.match(r"^(?:[\\/]{2}|[a-zA-Z][a-zA-Z0-9+.-]+:)", value.strip()))


def diagnose(config, index=None, python=None):
    """Read the worker's two path fields only. Do not load the business workspace or log raw config errors."""
    if any(not _local_path(str(path)) for path in (config, python, index) if path is not None):
        return dict(ok=False, error="invalid_path")
    report = dict(ok=False, config=str(config))
    try:
        data = json.loads(config.read_text(encoding="utf-8-sig"))
        section = data.get("draft_context", {}) if isinstance(data, dict) else None
        if not isinstance(section, dict):
            raise ValueError
    except FileNotFoundError:
        if not (index and python):
            return dict(report, error="config_missing")
        report["config_missing"] = True
        section = {}
    except (OSError, ValueError, RecursionError):
        return dict(report, error="config_unreadable")
    paths = {key: section.get(key) for key in ("hat_index", "hat_python")}
    for value in paths.values():
        if value is not None and not _local_path(value):
            return dict(report, error="invalid_path")
    report["raw"] = paths
    opts = draft_context.options({"draft_context": paths})
    report["configured"] = {key: str(opts[key]) for key in paths}
    report["overrides"] = [key for key, arg in (("hat_index", index), ("hat_python", python)) if arg is not None]
    for key, path, inspect in (("hat_python", python, _interpreter), ("hat_index", index, _index)):
        try:
            report[key] = inspect((path or opts[key]).absolute())
        except (OSError, ValueError, RecursionError):
            report[key] = dict(status="unreadable")
    check = report["hat_python"]
    report["ok"] = (check["status"] == report["hat_index"]["status"] == "ok"
                    and all(value == "ok" for value in check["imports"].values()))
    return report


def sample(path, n):
    """Generate distinct synthetic colour scenes. No customer inputs or product photos required."""
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    rows = []
    for y in range(240):
        row = bytearray([0])
        for x in range(240):
            if (x - 120) ** 2 + (y - 120) ** 2 < (65 + n) ** 2 or (130 < y < 145 and 40 < x < 195):
                row.extend((x // 3, 19 + n * 35, y // 2))
            else:
                row.extend((164 + y // 4, 158 + x // 3, 220))
        rows.append(row)
    path.write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 240, 240, 8, 2, 0, 0, 0))
                     + chunk(b"IDAT", zlib.compress(b"".join(rows))) + chunk(b"IEND", b""))
    return str(path)


def codes(doc):
    item, = doc["photos"]
    if item.get("error") or not item["hats"]:
        raise ValueError("no ranking returned")
    return [[code for colour in hat["colours"] for code in colour["codes"]] for hat in item["hats"][:5]]


def run(root, python, out):
    env = dict(os.environ, HAT_NO_JST="1", PYTHONUTF8="1", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
               TOKENIZERS_PARALLELISM="false", PYTHONDONTWRITEBYTECODE="1")
    opts = draft_context.options({})
    opts.update(hat_index=root, hat_python=python, sku_lookup=True)
    cmd = hat_refresh.command(opts, env, auto=False)
    if len(cmd) != 6 or Path(cmd[2]).resolve() != hat_daemon.RUNTIME:
        raise ValueError("unsupported kit")
    photos = [sample(out / f"scene-{n}.png", n) for n in range(5)]
    requests = [["match", photo, "--top", "5", "--no-stock", "--json", "--out", str(out)] for photo in photos]
    single, warm = [], []
    timings = {"solo_sec": [], "daemon_sec": []}
    client = hat_daemon.HatDaemon(python, root)
    try:
        def query(args):
            result = client.request(cmd[4], json.loads(cmd[5]), args, 420)
            if result is None:
                raise RuntimeError("daemon failed")
            return result

        for key, answers in (("solo_sec", single), ("daemon_sec", warm)):
            for req in requests:
                start = time.monotonic()
                doc = (json.loads(subprocess.check_output(cmd + req, cwd=root, env=env, timeout=420))
                       if answers is single else query(req))
                timings[key].append(round(time.monotonic() - start, 4))
                answers.append(codes(doc))
                print(key, len(answers), timings[key][-1], flush=True)
        code = next(code for row in warm[-1] for code in row)
        start = time.monotonic()
        result = query(["sheet", photos[-1] + "=" + code, "--json", "--out", str(out)])
        timings.update(repeat_sheet_sec=round(time.monotonic() - start, 4), stale=json.loads(cmd[5])["stale"],
                       top5_equal=single == warm, top5_count=[len(x) for x in single],
                       review_required=not result["rows"][0]["ok"])
        print(json.dumps(timings, indent=2), flush=True)
        if single != warm or not Path(result["sheet"]).is_file() or result["rows"][0]["code"] != code:
            raise ValueError("ranking or sheet mismatch")
    finally:
        client.close()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--diagnose", action="store_true", help="Read-only JSON checks, no benchmark or model loading")
    parser.add_argument("--config", type=Path, help="Worker config.json for --diagnose (default CLAUDE_RELAY_HOME)")
    parser.add_argument("--index", type=Path, help="Index directory (required for the benchmark)")
    parser.add_argument("--python", type=Path, help="Override the kit Python (benchmark default is this interpreter)")
    args = parser.parse_args(argv)
    if args.diagnose:
        config = args.config or Path(os.environ.get("CLAUDE_RELAY_HOME", Path.home() / ".claude-relay")) / "config.json"
        report = diagnose(config, args.index, args.python)
        print(json.dumps(report, indent=2))
        return 0 if report["ok"] else 1
    if not args.index or args.config:
        parser.error("benchmark requires --index; --config requires --diagnose")
    with tempfile.TemporaryDirectory(prefix="webot-hat-bench-") as temp:
        run(args.index.resolve(), (args.python or Path(sys.executable)).absolute(), Path(temp))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

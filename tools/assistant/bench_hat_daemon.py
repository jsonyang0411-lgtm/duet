"""Offline read-only comparison using five generated inputs, with no network or catalogue updates."""
from __future__ import annotations

import argparse
import json
import os
import struct
import subprocess
import sys
import tempfile
import time
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from tools.assistant import hat_daemon, hat_refresh
from tools.claude_relay import draft_context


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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--index", required=True, type=Path)
    parser.add_argument("--python", default=sys.executable, type=Path)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="webot-hat-bench-") as temp:
        run(args.index.resolve(), args.python.absolute(), Path(temp))

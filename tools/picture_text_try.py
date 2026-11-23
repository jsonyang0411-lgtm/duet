"""Try the reader of PRM_PICTURE_TEXT (认出图片里的字给起草用) on pictures, on the Windows PC, before switching it on.

Usage (from the bot's folder, the bot may keep running; use a test picture with invented data):

    python -X utf8 tools\\picture_text_try.py 测试截图.png [另一张.jpg …]
    python -X utf8 tools\\picture_text_try.py --show 测试截图.png

One line a picture, in the order given: ``1. ok, 2.3 s, 87 characters`` / ``nothing read`` / ``failed (<the error's
type>)``; the words themselves (one line, as the draft job would get them before masking) only with ``--show``.  The
same reader as the bot's (src/prm/picture_text.py: Windows.Media.Ocr through PowerShell, at most 8 s a picture), read
afresh each time (no cache).  Exit code 0 when every picture was read (words or none), 1 when one failed, 2 for a
usage error or a computer without the Windows recognizer (a Mac).
"""

from __future__ import annotations

import argparse
import logging
import sys
from pathlib import Path
from typing import Optional

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from src.prm.picture_text import PictureText  # noqa: E402

NO_OCR = "这台电脑上没有 Windows 的文字识别（Windows.Media.Ocr）：这个工具只在 Windows 上读得了图"
HOW = {"ok": "ok", "nothing": "nothing read", "small": "nothing read (too small)"}


def line_of(number: int, result) -> str:
    """The one line of a picture: what happened, the seconds, the number of characters read."""
    how = HOW.get(result.how) or f"failed ({result.error or result.how})"
    return f"{number}. {how}, {result.seconds:.1f} s, {len(result.text)} characters"


def main(argv: Optional[list] = None, reader: Optional[PictureText] = None, out=None) -> int:
    out = out or sys.stdout
    parser = argparse.ArgumentParser(description="Try the words-in-pictures reader of PRM_PICTURE_TEXT")
    parser.add_argument("pictures", nargs="+", help="picture files (a test picture with invented data)")
    parser.add_argument("--show", action="store_true", help="also print the words read (one line each)")
    args = parser.parse_args(argv)
    logging.basicConfig(level=logging.CRITICAL)        # (nothing but the lines below: the reader's log stays quiet)
    reader = reader or PictureText()
    if not reader.available:
        print(NO_OCR, file=sys.stderr)
        return 2
    failed = False
    for number, picture in enumerate(args.pictures, 1):
        result = reader.attempt(picture, cached=False)
        failed = failed or result.how not in HOW
        print(line_of(number, result), file=out)
        if args.show and result.text:
            print(f"   {result.text}", file=out)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())

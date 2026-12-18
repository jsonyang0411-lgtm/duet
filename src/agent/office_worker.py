"""The child process of the office tools: what ``office_run.py`` starts to read or fill ONE Excel / PowerPoint file.

A file somebody else made is parsed by libraries (openpyxl, python-pptx, lxml, Pillow) that were not written for hostile input;
one small file can still hang a single-threaded agent or eat gigabytes.  So the parent (``office_run``) never imports them: it
starts ``python -X utf8 -I -c <boot>`` (isolated: no working-folder import, no PYTHON* variable, no user site; works on Windows,
no fork), hands this module's ``main`` one JSON request on stdin, reads ONE JSON reply from stdout, and kills the process with
what it started when its wall-clock limit is over.  Nothing a library prints can reach the reply (stdout is parked on stderr
while the work is done, and stderr is thrown away by the parent).

Requests: ``{"op": "xlsx_text", "path", "sheet", "rows", "max_cells"}``, ``{"op": "fill_xlsx", "src", "folder", "out_name",
"sheet", "cells", "pictures": [{"cell", "path"}], "layout"}``, ``{"op": "pptx_text", "path", "slides"}``, ``{"op": "fill_pptx",
"src", "folder", "out_name", "copy_slide", "fills"}``, ``{"op": "preview_pptx", "src", "folder"}`` and the visual critic's
(P13, ``office_review``): ``{"op": "review_xlsx", "src", "folder", "sheet", "cells", "min_picture_px", "native", "timeout"}``,
``{"op": "review_pptx", "src", "folder", "filled", "copies", "template", "min_picture_px", "native"}`` (paths as text).  Replies: ``{"ok": true, "result": …}`` or ``{"ok": false,
"error": "<one plain sentence>", "missing": true when a library is not installed}``.  Python 3.9 floor.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Dict

from . import office, office_pptx

OUT_CHARS = 200_000                       # a text result is cut here (the tools hand the model far less)


def _cut(text: str) -> str:
    return text if len(text) <= OUT_CHARS else text[:OUT_CHARS] + "\n…（太长，后面的截掉了）"


def _readonly_rows(request):
    """Parse a verified snapshot in the Office child. Never pass paths or unselected columns to the calculator."""
    import csv
    import hashlib
    import io

    path = Path(request["path"])
    with path.open("rb") as f:
        data = f.read(4 * 1024 * 1024 + 1)
    if hashlib.sha256(data).hexdigest() != request["digest"]:
        raise office.OfficeError("文件已变化，请重新取表。")
    sheet, columns = request["sheet"], request["columns"]
    if path.suffix.lower() == ".csv" and not sheet:
        rows = csv.reader(io.StringIO(data.decode("utf-8-sig"), newline=""), strict=True)
    elif path.suffix.lower() == ".xlsx":
        office.check_package(path, ".xlsx", snapshot=io.BytesIO(data))
        book = office.need("openpyxl").load_workbook(io.BytesIO(data), read_only=True, keep_links=False)
        if (not sheet and len(book.worksheets) != 1) or (sheet and sheet not in book.sheetnames):
            raise office.OfficeError("请指定要核对的工作表名。")
        ws = book[sheet] if sheet else book.worksheets[0]
        if ws.sheet_state != "visible":
            raise office.OfficeError("不读隐藏的工作表。")
        ws.reset_dimensions()
        rows = ws.iter_rows(values_only=True)
    else:
        raise office.OfficeError("只读 UTF-8 CSV（不填表名）或 XLSX。")
    header = [str(x).strip() for x in next(rows, ())]
    if any(header.count(k) != 1 for k in columns):
        raise office.OfficeError("第一行中缺少指定列或有重名列，请核对表头。")
    fields = [(k, header.index(k)) for k in columns]
    result = []
    for i, row in enumerate(rows):
        if i >= 2000:
            raise office.OfficeError("超过 2000 行，请拆分核对。")
        if not any(x is not None and x != "" for x in row):
            continue
        if any(j >= len(row) or row[j] is None or len(str(row[j])) > 64 for _, j in fields):
            raise office.OfficeError("指定列有缺失或过长的单元格，请核对。")
        result.append({k: str(row[j]) for k, j in fields})
    if not result:
        raise office.OfficeError("表里没有数据行。")
    return {"rows": result}


def handle(request: Dict[str, Any]) -> Dict[str, Any]:
    """The work of one request, as a JSON-able result; ``OfficeError`` / ``OfficeMissing`` for a plain refusal."""
    op = request.get("op")
    if op == "readonly_rows":
        return _readonly_rows(request)
    if op == "xlsx_text":
        return {"text": _cut(office.xlsx_text(Path(request["path"]), request.get("sheet") or "", request.get("rows") or "",
                                              int(request.get("max_cells") or office.MAX_CELLS)))}
    if op == "pptx_text":
        return {"text": _cut(office_pptx.pptx_text(Path(request["path"]), request.get("slides") or ""))}
    if op == "fill_xlsx":
        pictures = [{"cell": p.get("cell"), "path": Path(p["path"])} for p in request.get("pictures") or []]
        done = office.fill_xlsx(Path(request["src"]), Path(request["folder"]), request["out_name"], request["sheet"], request["cells"], pictures,
                                request.get("layout"))
        return {**done, "path": str(done["path"]) if done["path"] is not None else None}
    if op == "fill_pptx":
        fills = [{**f, "picture": Path(f["picture"])} if isinstance(f, dict) and isinstance(f.get("picture"), str) else f
                 for f in request["fills"]]
        done = office_pptx.fill_pptx(Path(request["src"]), Path(request["folder"]), request["out_name"], request.get("copy_slide"), fills,
                                     request.get("delete_slides"))
        return {**done, "path": str(done["path"])}
    if op == "preview_pptx":
        return office_pptx.preview_pptx(Path(request["src"]), Path(request["folder"]))
    if op == "review_xlsx":
        from . import office_review
        return office_review.review_xlsx(Path(request["src"]), Path(request["folder"]), request.get("sheet") or "",
                                         list(request.get("cells") or []), int(request.get("min_picture_px") or 40),
                                         bool(request.get("native", True)), float(request.get("timeout") or 90))
    if op == "review_pptx":
        from . import office_review
        return office_review.review_pptx(Path(request["src"]), Path(request["folder"]), list(request.get("filled") or []),
                                         [int(n) for n in request.get("copies") or []], int(request.get("template") or 0),
                                         int(request.get("min_picture_px") or 40), bool(request.get("native", True)))
    raise office.OfficeError("读写 Office 文件的程序不认识这个请求。")


def main() -> None:
    answer = sys.stdout.buffer
    sys.stdout = sys.stderr                   # (whatever a library prints is not the reply)
    try:
        reply = {"ok": True, "result": handle(json.loads(sys.stdin.buffer.read().decode("utf-8")))}
    except office.OfficeMissing as e:
        reply = {"ok": False, "missing": True, "error": str(e)}
    except office.OfficeError as e:
        reply = {"ok": False, "error": str(e)}
    except MemoryError:
        reply = {"ok": False, "error": "这个文件要的内存太多，没能读：请店主看一下这个文件。"}
    except Exception as e:                    # (a library's own bug on a file of a kind nobody tried: a sentence, never a trace)
        reply = {"ok": False, "error": f"处理这个文件的时候程序出错了（{type(e).__name__}）：请店主看一下这个文件。"}
    answer.write(json.dumps(reply, ensure_ascii=True).encode("ascii") + b"\n")
    answer.flush()

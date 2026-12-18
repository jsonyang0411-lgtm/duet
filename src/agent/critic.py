"""The visual critic (P13): look at a finished file the way its reader will, before it goes to the operator or to a creator.

The makers hand it their output right after the copy is saved: ``xlsx_fill`` (``review_xlsx``), ``pptx_fill``
(``review_pptx``), ``handcard_make`` (``review_handcards``).  The review pictures are made in the office CHILD
(``office_run.review_xlsx`` / ``review_pptx`` → ``office_review.py``: LibreOffice when it is installed, else Pillow drawn from
the file's own row heights, column widths and picture sizes; ``pptx_preview``'s renderer for a deck); a hand card is its own
PNG.  This module imports no library and parses no file.  What it finds, ``{"code", "where", "say", "fix", "fixable"}`` each:

* layout (the child's faults of the cells / shapes the fill wrote, the earlier copies of the same lineage included): 挤行,
  截断, 没换行, 图片过小, 写在隐藏行列, 模板示例字, 字装不下, 空白模板页, 没填的复制页, 没删的模板页; a hand card's words cut short;
* 红字待定: a cell / shape still saying 待定 / 待确认 / TBD, a hand card's red 待定 (the operator's to settle: never reworked);
* 口径 (the 填表 card's standard answers, ``agent.critic``): 佣金 = ``commission_pct`` %; 直播价 = 日常价 × ``live_discount``
  floored (a LOWER one is the operator's to approve: flagged, never reworked); 直播折扣 = 直播价 ÷ 日常价; zero and unknown quantities need verification.

The verdict is kept in ``<agent home>/selfcheck/critic/<sha256>.json``, keyed by the bytes it judged (as ``selfcheck.py``: a
file changed afterwards is not vouched for); the review pictures lie in ``<work folder>/对图单/审阅图/<copy>/`` (``sendkind``
never lets 对图单/ go to a creator).

The gate (``gate``): ``propose_wechat_send`` / ``propose_scheduled_send`` / ``notify_operator`` hand it the files they attach.
A file with a fixable issue is refused with the fixes, one rework round, at most ``agent.critic_max_retries`` times per lineage
(the copies made one from another, ``Ctx.critic``) and turn; after that, or when only the operator can settle what is left,
it goes through FLAGGED: the card / notice lists the issues and carries the diagnosis pictures, and the send is never
automatic.  A file without a verdict (an asset, a file made before P13, the critic off) passes as before.  Standard library
only; Python 3.9 floor.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import shutil
import struct
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

from . import office, office_run
from .base import ToolError
from .settings import critic_of, critic_retries

REVIEW_PARTS = ("对图单", "审阅图")
RECORD_DIR = "critic"
SHOWN = 8                          # issues listed in an answer, a refusal, a card
SEEN = 2                           # review pictures attached to the tool's answer (the model looks at them)
CARD_IMAGES = 3                    # diagnosis pictures that go with a flagged card / notice
HANDCARD_MIN_PX = 200              # a hand card PNG narrower than this is no card
_SHA = re.compile(r"^[0-9a-f]{64}$")
_COPY_TAIL = re.compile(r"-\d{1,3}$")
_HANDLE = re.compile(r"^s(\d+)#(.+)$")
RENDERERS = {"native": "LibreOffice 真渲染", "pillow": "Pillow 按真实行高、列宽、插图尺寸画的版面诊断图", "png": "手卡图本身"}


def enabled(settings: Any) -> bool:
    return bool(critic_of(settings).get("enabled", True))


def _home(settings: Any) -> Path:
    return Path(settings.agent_home) / "selfcheck" / RECORD_DIR


def _sha(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for piece in iter(lambda: f.read(1 << 20), b""):
            digest.update(piece)
    return digest.hexdigest()


def _rel(ctx: Any, path: Any) -> str:
    try:
        return Path(path).resolve().relative_to(Path(ctx.workspace).resolve()).as_posix()
    except (OSError, ValueError, RuntimeError):
        return ""


def review_folder(ctx: Any, out: Path) -> Path:
    """Where the review pictures of ``out`` go: ``对图单/审阅图/<its name>/`` (operator-only).  The reviews and the verdicts
    older than ``keep_days`` are cleared first (``prune``)."""
    prune(ctx)
    return Path(ctx.workspace).joinpath(*REVIEW_PARTS, office.safe_stem(Path(out).stem, "审阅"))


def prune(ctx: Any, now: Optional[float] = None) -> int:
    """Remove what the critic itself left that is older than ``settings.keep_days``: a review folder under 对图单/审阅图/
    holding nothing but its PNGs, and the verdict records.  How many went; never raises."""
    try:
        days = int(getattr(ctx.settings, "keep_days", 14) or 14)
    except (TypeError, ValueError):
        days = 14
    cutoff = (time.time() if now is None else float(now)) - max(1, days) * 86400
    gone = 0
    try:
        root = Path(ctx.workspace).joinpath(*REVIEW_PARTS)
        for folder in list(root.iterdir()) if root.is_dir() else []:
            inside = list(folder.iterdir()) if folder.is_dir() and not folder.is_symlink() else None
            if inside is None or any(p.suffix.lower() != ".png" or not p.is_file() for p in inside):
                continue
            if max([folder.stat().st_mtime] + [p.stat().st_mtime for p in inside]) < cutoff:
                shutil.rmtree(str(folder), ignore_errors=True)
                gone += 1
        home = _home(ctx.settings)
        for record in list(home.glob("*.json")) if home.is_dir() else []:
            if _SHA.match(record.stem) and record.stat().st_mtime < cutoff:
                record.unlink()
                gone += 1
    except (OSError, AttributeError, TypeError):
        pass
    return gone


# ── the records ──────────────────────────────────────────────────────────────────────────────────────────────────

def save(settings: Any, verdict: dict, shas: Sequence[str]) -> bool:
    """Write ``verdict`` once for each of ``shas`` (a hand-card batch: one per picture).  False when it could not be written
    (the files then simply carry no verdict: they pass the gate as any other file)."""
    try:
        home = _home(settings)
        home.mkdir(parents=True, exist_ok=True)
        for sha in shas:
            if not _SHA.match(str(sha)):
                continue
            target = home / f"{sha}.json"
            tmp = target.with_name(target.name + ".tmp")
            fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump({**verdict, "sha256": sha}, f, ensure_ascii=False)
            os.replace(str(tmp), str(target))
        return True
    except (OSError, AttributeError, TypeError, ValueError):
        return False


def verdict_of(settings: Any, sha256: Any) -> Optional[dict]:
    """The verdict kept for these bytes, or None."""
    if not isinstance(sha256, str) or not _SHA.match(sha256):
        return None
    try:
        data = json.loads((_home(settings) / f"{sha256}.json").read_text(encoding="utf-8"))
    except (OSError, ValueError, AttributeError, TypeError):
        return None
    if not isinstance(data, dict) or data.get("v") != 1 or not isinstance(data.get("issues"), list):
        return None
    data["issues"] = [i for i in data["issues"] if isinstance(i, dict) and i.get("say")]
    return data


def _parent(ctx: Any, source: Path) -> Optional[dict]:
    """The verdict of the copy a fill started from (a rework of an earlier copy), or None."""
    if not _rel(ctx, source).startswith("outbox/"):
        return None
    try:
        return verdict_of(ctx.settings, _sha(Path(source)))
    except OSError:
        return None


def _verdict(kind: str, file: str, lineage: str, source: str, issues: List[dict], images: List[str], renderer: str,
             note: str = "", ours: Sequence[str] = (), **more: Any) -> dict:
    return {"v": 1, "kind": kind, "file": file, "lineage": lineage, "source": source, "issues": issues[:60],
            "images": images[:12], "renderer": renderer, "note": note, "ours": list(ours)[:800], "at": round(time.time(), 1),
            **more}


def _issue(code: str, where: str, say: str, fix: str = "", fixable: bool = True) -> dict:
    return {"code": code, "where": str(where), "say": say, "fix": fix, "fixable": bool(fixable)}


# ── layout: the child's faults as issues ─────────────────────────────────────────────────────────────────────────

def layout_issue(fault: dict, source: str = "") -> Optional[dict]:
    """One fault of ``office_review`` as an issue, or None (a fault of the template's own cells is not ours to fix)."""
    code, where = str(fault.get("code") or ""), str(fault.get("where") or "?")
    if not fault.get("ours"):
        return None
    again = f"（从原件 {source} 重新填，pictures 照旧）" if source else "（从原件重新填，pictures 照旧）"
    try:
        if code == "cramped":
            need, have = float(fault["need_pt"]), float(fault["have_pt"])
            row = int(fault.get("row") or office.split_cell(where)[1])
            height = min(office.LAYOUT_ROW_MAX_PT, math.ceil(need + 2))
            return _issue(code, where, f"挤行：字要 {need:g} 磅高，这一行只有 {have:g} 磅（微信预览只看得到前几行）",
                          f"xlsx_fill 的 layout 写 {{\"row_height\": {{\"{row}\": {height:g}}}}}，或者把字写短")
        if code == "cut":
            need, col = float(fault["need_chars"]), str(fault.get("col") or "")
            width = min(office.LAYOUT_COL_MAX_CHARS, math.ceil(need + 2))
            return _issue(code, where, f"截断：要 {need:g} 个字宽，格子只有 {float(fault['have_chars']):g}，右边的格子把后半截挡住了",
                          f"xlsx_fill 的 layout 写 {{\"col_width\": {{\"{col}\": {width:g}}}}}，或者把字写短")
        if code == "no_wrap":
            return _issue(code, where, "写了几行字，格子却不换行（打开是挤成一行的）", "把这一格重写一次（程序会设自动换行），或者写成一行")
        if code == "tiny_picture":
            w, h = int(fault.get("w") or 0), int(fault.get("h") or 0)
            if where.startswith("s") and "#" in where:
                return _issue(code, where, f"图只有 {w}×{h} 像素，看不清", "pptx_fill 换图时加 box 给一个大一点的框（厘米）")
            col, row = str(fault.get("col") or ""), int(fault.get("row") or 0)
            plan = {"row_height": {str(row): 80}, "col_width": {col: 14}} if col and row else {}
            return _issue(code, where, f"图只有 {w}×{h} 像素，看不清",
                          f"layout 写 {json.dumps(plan, ensure_ascii=False)}{again}" if plan else f"把这一格放大{again}")
        if code == "placeholder":
            fix = ("pptx_fill 给这一处写上真的值，用不上就加 clear: true 清空" if _HANDLE.match(where)
                   else "写上真的值（盖掉要加 overwrite: true）")
            return _issue(code, where, f"还是模板的示例字「{office.clip(fault.get('text', ''), 8)}」", fix + "；没有出处就问店主")
        if code == "hidden":
            return _issue(code, where, "写在隐藏的行或列里，打开看不到", "先 xlsx_read 认清该写哪一格，写到看得见的格子里")
        if code == "pending":
            return _issue(code, where, f"还写着「{office.clip(fault.get('text', ''), 8)}」",
                          "问店主定了再写；给店主审可以留着，发给达人之前要改掉", fixable=False)
        if code == "overflow":
            need, have, points = float(fault["need_pt"]), float(fault["have_pt"]), float(fault.get("font_pt") or 18)
            smaller = max(8, int(points * math.sqrt(have / need) * 0.95)) if need > 0 else int(points)
            return _issue(code, where, f"字装不下：要 {need:g} 磅高，框只有 {have:g} 磅（{points:g} 磅字）",
                          f"这一项加 font_size: {smaller}，或者把字写短")
        if code == "blank_slide":
            page = int(fault.get("page") or 0)
            what = "只有标签、冒号后面全空" if fault.get("labels") else "什么都没有"
            return _issue(code, where, f"是没填的空白模板页（{what}）",
                          f"pptx_fill：path 写这份副本、fills 写 []、delete_slides 写 [{page}]；要用这一页就填上")
        if code == "template_left":
            page = int(fault.get("page") or 0)
            return _issue(code, where, "是复制用的模板页，没填还留在里面",
                          f"pptx_fill：path 写这份副本、fills 写 []、delete_slides 写 [{page}]；要用这一页就填上")
        if code == "duplicate_slide":
            page = int(fault.get("page") or 0)
            return _issue(code, where, "是复制出来没填的页（跟模板页一模一样）",
                          f"填上，或者 pptx_fill 的 delete_slides 写 [{page}] 删掉")
    except (KeyError, TypeError, ValueError, office.OfficeError):
        return None
    return None


# ── 口径: the standard answers of the 填表 card ───────────────────────────────────────────────────────────────────

LIVE_WORDS = ("直播价", "直播到手价", "直播售价", "直播间价", "到手价")
DAILY_WORDS = ("日常价", "日常售价", "原价", "平时价", "零售价", "店铺价")
_NUM = re.compile(r"^[¥￥]?\s*(-?\d+(?:\.\d+)?)\s*(%|元)?$")


def _role(header: str) -> str:
    """``live`` / ``daily`` / ``commission`` / ``discount`` / ``stock`` / ``total_stock`` / "" for a column's header."""
    h = re.sub(r"\s", "", header)
    live, daily = any(w in h for w in LIVE_WORDS), any(w in h for w in DAILY_WORDS)
    if "佣金" in h and not any(w in h for w in ("金额", "收入", "预估", "元")):
        return "commission"
    if "折扣" in h and "价" not in h:
        return "discount"
    if live and not daily:
        return "live"
    if daily and not live:
        return "daily"
    if ("现货" in h or "库存" in h) and not any(w in h for w in ("货值", "金额", "时效", "天", "地")):
        return "total_stock" if ("总" in h or "合计" in h) else "stock"
    return ""


def _number(text: Any) -> Optional[Tuple[float, bool]]:
    found = _NUM.match(str("" if text is None else text).replace(",", "").replace("，", "").strip())
    if not found:
        return None
    return float(found.group(1)), found.group(2) == "%"


def _pct(value: float, percent: bool) -> float:
    return value if percent or value > 1 else value * 100


def price_issues(where: str, daily: float, live: float, conf: dict) -> List[dict]:
    """The 直播价 against the 日常价: floor(日常价 × ``live_discount``)."""
    if daily <= 0 or live <= 0:
        return []
    rate = float(conf.get("live_discount", 0.9))
    expected = math.floor(daily * rate + 1e-9)
    tenth = f"{rate * 10:g} 折"
    if live > daily + 0.01:
        return [_issue("price", where, f"直播价 {live:g} 比日常价 {daily:g} 还高", f"直播价写 {expected}（日常价 × {rate:g} 往下取整）")]
    if live < expected - 0.01:
        return [_issue("price_low", where, f"直播价 {live:g} 低于日常价 {daily:g} 的 {tenth}（{expected}）",
                       f"{tenth}以下只有店主能给：先问店主，店主点头了才能这样写", fixable=False)]
    if abs(live - expected) > 0.01:
        return [_issue("price", where, f"直播价 {live:g} 不是日常价 {daily:g} × {rate:g} 往下取整（{expected}）", f"直播价写 {expected}")]
    return []


def commission_issue(where: str, value: float, percent: bool, conf: dict) -> Optional[dict]:
    want = float(conf.get("commission_pct", 25))
    got = _pct(value, percent)
    if got <= 30 and abs(got - want) <= 0.01:
        return None
    detail = "超过佣金硬上限，不可交付" if got > 30 else ("本单特批待核" if got > want else "请核对本单约定")
    return _issue("commission_limit" if got > 30 else "commission", where, f"佣金写了 {got:g}%，标准 {want:g}%，{detail}",
                  "核对当期链接和本单确认，不自动改写", fixable=False)


_TERMS = re.compile(r"锁价|独享款?|最低价|退差|保价|活动叠加|叠券|预售批次|备货承诺")


def terms_issue(where, text):
    if _TERMS.search(text):
        return _issue("terms", where, "活动、价格或履约承诺待核实",
                      "查当期链接、叠加条件、锁价与独享款限制，最低价及退差条款须本单确认", False)


def table_issues(table: Any, conf: dict) -> List[dict]:
    """The 口径 of the rows of ours in an xlsx review's ``table`` (``office_review._table``)."""
    if not isinstance(table, dict) or not isinstance(table.get("columns"), dict) or not isinstance(table.get("rows"), dict):
        return []
    roles: Dict[str, List[str]] = {}
    for letter, header in table["columns"].items():
        role = _role(str(header))
        if role:
            roles.setdefault(role, []).append(str(letter))
    issues: List[dict] = []
    for row, values in sorted(table["rows"].items(), key=lambda kv: int(kv[0]) if str(kv[0]).isdigit() else 0):
        if not isinstance(values, dict):
            continue

        def first(role: str) -> Tuple[str, Optional[Tuple[float, bool]]]:
            for letter in roles.get(role, []):
                got = _number(values.get(letter))
                if got is not None:
                    return f"{letter}{row}", got
            return "", None

        at, got = first("commission")
        if got is not None:
            found = commission_issue(at, got[0], got[1], conf)
            if found:
                issues.append(found)
        at_daily, daily = first("daily")
        at_live, live = first("live")
        if daily is not None and live is not None:
            issues += price_issues(at_live, daily[0], live[0], conf)
            at_rate, rate = first("discount")
            if rate is not None and daily[0] > 0:
                ratio = rate[0] / 100 if (rate[1] or rate[0] > 1) else rate[0]
                if abs(ratio - live[0] / daily[0]) > 0.0051:
                    issues.append(_issue("discount", at_rate, f"直播折扣写了 {rate[0]:g}{'%' if rate[1] else ''}，"
                                         f"直播价 ÷ 日常价是 {live[0] / daily[0]:.4f}",
                                         f"写 {live[0] / daily[0]:.4f}（数字格，格式 0.00%）"))
        for role in ("stock", "total_stock"):
            for letter in roles.get(role, []):
                if letter not in values:
                    continue
                got = _number(values[letter])
                if got is None or got[1] or got[0] <= 0:
                    risk = "未知" if got is None or got[1] else f"{got[0]:g}"
                    issues.append(_issue("stock", f"{letter}{row}", f"库存风险：{risk}",
                                         "仓库可用、渠道可售和预售批次分别核实，保留原数，未知不代填", False))
        for letter, value in values.items():
            issue = terms_issue(f"{letter}{row}", str(table["columns"].get(letter, "")) + str(value))
            if issue:
                issues.append(issue)
    return issues


_WORD_NUMBER = r"[^0-9⏎\n]{0,6}?(\d+(?:\.\d+)?)"


def words_issues(words: Any, conf: dict) -> List[dict]:
    """The 口径 of the pages of ours in a deck (``office_review.page_words``): 「佣金：25%」「日常价：199」「直播价：179」."""
    issues: List[dict] = []
    if not isinstance(words, dict):
        return issues
    for page, text in sorted(words.items(), key=lambda kv: int(kv[0]) if str(kv[0]).isdigit() else 0):
        text = str(text or "")
        where = f"第 {page} 页"
        issue = terms_issue(where, text)
        if issue:
            issues.append(issue)
        found = re.search(r"佣金" + _WORD_NUMBER + r"\s*%", text)
        if found:
            issue = commission_issue(where, float(found.group(1)), True, conf)
            if issue:
                issues.append(issue)
        daily = re.search(r"日常价" + _WORD_NUMBER, text)
        live = re.search(r"直播价" + _WORD_NUMBER, text)
        if daily and live:
            issues += price_issues(where, float(daily.group(1)), float(live.group(1)), conf)
    return issues


# ── the reviews ──────────────────────────────────────────────────────────────────────────────────────────────────

def _cell(value: Any) -> str:
    try:
        col, row = office.split_cell(value)
    except (office.OfficeError, TypeError, ValueError, AttributeError):
        return ""
    return f"{office.col_letter(col)}{row}"


def _failed(e: Exception) -> str:
    return f"审阅图没做出来（{office.clip(str(e), 80)}）：发之前请店主打开副本看一眼版面"


def review_xlsx(ctx: Any, out: Path, source: Path, sheet: str, cells: Sequence[Any]) -> Optional[dict]:
    """Review a copy ``xlsx_fill`` just saved (``cells``: the places it was asked to write, pictures included); the verdict
    (also kept for the gate), or None when the critic is off."""
    settings = ctx.settings
    if not enabled(settings):
        return None
    conf = critic_of(settings)
    out = Path(out)
    parent = _parent(ctx, source)
    ours = {c for c in (_cell(x) for x in cells) if c}
    if parent and parent.get("kind") == "xlsx" and parent.get("sheet") == sheet:
        ours |= {c for c in (_cell(x) for x in parent.get("ours") or []) if c}
    lineage = str(parent.get("lineage")) if parent else f"xlsx:{_COPY_TAIL.sub('', out.stem)}"
    origin = str(parent.get("source") or "") if parent else _rel(ctx, source)
    rel = _rel(ctx, out)
    try:
        sha = _sha(out)
    except OSError:
        return None
    try:
        got = office_run.review_xlsx(out, review_folder(ctx, out), sheet, sorted(ours), int(conf["min_picture_px"]),
                                     bool(conf["native"]), float(conf["render_sec"]))
    except office.OfficeError as e:
        verdict = _verdict("xlsx", rel, lineage, origin, [], [], "", _failed(e), sorted(ours), sheet=sheet)
        save(settings, verdict, [sha])
        return verdict
    issues = [i for i in (layout_issue(f, origin) for f in got.get("faults") or [] if isinstance(f, dict)) if i]
    issues += table_issues(got.get("table"), conf)
    images = [r for r in (_rel(ctx, p) for p in got.get("images") or []) if r]
    verdict = _verdict("xlsx", rel, lineage, origin, issues, images, str(got.get("renderer") or ""), "", sorted(ours), sheet=sheet,
                       standard_terms=conf["live_discount"] >= 0.9 and conf["commission_pct"] <= 25)
    save(settings, verdict, [sha])
    return verdict


def _moved(page: int, copy_slide: Any, delete_slides: Any) -> int:
    """Where page ``page`` of the source stands in the copy (0: deleted)."""
    if isinstance(copy_slide, dict) and isinstance(copy_slide.get("slide"), int) and isinstance(copy_slide.get("times"), int):
        if page > copy_slide["slide"]:
            page += copy_slide["times"]
    if isinstance(delete_slides, (list, tuple)):
        gone = {n for n in delete_slides if isinstance(n, int) and not isinstance(n, bool)}
        if page in gone:
            return 0
        page -= sum(1 for g in gone if g < page)
    return page


def review_pptx(ctx: Any, out: Path, source: Path, done: dict, copy_slide: Any = None, delete_slides: Any = None) -> Optional[dict]:
    """Review a copy ``pptx_fill`` just saved (``done``: its answer: ``filled`` / ``copies`` / ``template``)."""
    settings = ctx.settings
    if not enabled(settings):
        return None
    conf = critic_of(settings)
    out = Path(out)
    parent = _parent(ctx, source)
    filled = {str(h).strip().lower() for h in done.get("filled") or []}
    copies = {int(p) for p in done.get("copies") or [] if isinstance(p, int)}
    template = int(done.get("template") or 0)
    if parent and parent.get("kind") == "pptx":                       # (a rework of an earlier copy: its places stay ours)
        for handle in parent.get("ours") or []:
            found = _HANDLE.match(str(handle))
            page = _moved(int(found.group(1)), copy_slide, delete_slides) if found else 0
            if page:
                filled.add(f"s{page}#{found.group(2)}")
        copies |= {p for p in (_moved(int(n), copy_slide, delete_slides) for n in parent.get("copies") or []) if p}
        if not template and parent.get("template"):
            template = _moved(int(parent["template"]), copy_slide, delete_slides)
    lineage = str(parent.get("lineage")) if parent else f"pptx:{_COPY_TAIL.sub('', out.stem)}"
    origin = str(parent.get("source") or "") if parent else _rel(ctx, source)
    rel = _rel(ctx, out)
    try:
        sha = _sha(out)
    except OSError:
        return None
    try:
        got = office_run.review_pptx(out, review_folder(ctx, out), sorted(filled), sorted(copies), template,
                                     int(conf["min_picture_px"]), bool(conf["native"]), float(conf["render_sec"]))
    except office.OfficeError as e:
        verdict = _verdict("pptx", rel, lineage, origin, [], [], "", _failed(e), sorted(filled), copies=sorted(copies),
                           template=template)
        save(settings, verdict, [sha])
        return verdict
    issues = [i for i in (layout_issue(f, origin) for f in got.get("faults") or [] if isinstance(f, dict)) if i]
    issues += words_issues(got.get("words"), conf)
    images = [r for r in (_rel(ctx, p) for p in got.get("images") or []) if r]
    verdict = _verdict("pptx", rel, lineage, origin, issues, images, str(got.get("renderer") or ""), "", sorted(filled),
                       copies=sorted(copies), template=template)
    save(settings, verdict, [sha])
    return verdict


def png_size(path: Path) -> Optional[Tuple[int, int]]:
    """``(width, height)`` from a PNG's header, or None for a file that is no PNG."""
    try:
        with open(path, "rb") as f:
            head = f.read(24)
    except OSError:
        return None
    if len(head) < 24 or head[:8] != b"\x89PNG\r\n\x1a\n" or head[12:16] != b"IHDR":
        return None
    return struct.unpack(">II", head[16:24])


def handcard_issues(made: dict, saved: Sequence[Path]) -> List[dict]:
    """What the renderer said of its cards (words cut short: rework; red 待定: the operator's), and pictures that are no card."""
    issues: List[dict] = []
    for cut in (made.get("cuts") or [])[:20]:
        issues.append(_issue("cut_words", "手卡", f"字被截短了：{office.clip(cut, 60)}",
                             "把这句写短（品牌句 30 字、适用人群 24 字、卖点 head 14 字 / rest 26 字以内）再 handcard_make 一次"))
    for n, item in enumerate(made.get("items") or [], 1):
        todo = [str(t) for t in (item.get("todo") or []) if str(t).strip()] if isinstance(item, dict) else []
        issue = terms_issue(f"第 {n} 款", str(item))
        if issue:
            issues.append(issue)
        if todo:
            issues.append(_issue("pending", f"第 {n} 款", f"还有红字待定：{'、'.join(todo[:8])}",
                                 "程序查不到的口径：问店主，不要自己编", fixable=False))
    house = [str(t) for t in (made.get("house_todo") or []) if str(t).strip()]
    if house:
        issues.append(_issue("pending", "每张卡", f"都有红字待定：{'、'.join(house[:8])}（店里的手卡设置缺这几项）",
                             "告诉店主补上设置", fixable=False))
    for path in saved:
        size = png_size(Path(path))
        if size is None or min(size) < HANDCARD_MIN_PX:
            issues.append(_issue("bad_picture", Path(path).name, "这张图不像一张完整的手卡（读不出来或太小）", "再 handcard_make 一次"))
    return issues


def review_handcards(ctx: Any, folder: Path, saved: Sequence[Path], made: dict, creator: str = "", *, standard_terms=False) -> Optional[dict]:
    """Review a batch ``handcard_make`` just saved: the verdict (kept for every picture of it), or None when the critic is off."""
    settings = ctx.settings
    if not enabled(settings):
        return None
    shas = []
    for path in saved:
        try:
            shas.append(_sha(Path(path)))
        except OSError:
            continue
    issues = handcard_issues(made, saved)
    lineage = "handcard:" + hashlib.sha256(str(creator).encode("utf-8")).hexdigest()[:12]
    verdict = _verdict("handcard", _rel(ctx, folder), lineage, "", issues, [], "png", standard_terms=standard_terms)
    save(settings, verdict, shas)
    return verdict


# ── what the model reads, and the gate ───────────────────────────────────────────────────────────────────────────

def _issue_line(issue: dict, fix: bool = True) -> str:
    line = f"- {issue['where']} {issue['say']}"
    if fix and issue.get("fix"):
        line += f"｜改法：{issue['fix']}"
    return line + ("" if issue.get("fixable", True) else "（要店主定）")


def answer_lines(settings: Any, verdict: Optional[dict]) -> List[str]:
    """The critic's part of a maker's answer."""
    if not verdict:
        return []
    if verdict.get("note"):
        return [f"视觉自检：{verdict['note']}。"]
    how = RENDERERS.get(str(verdict.get("renderer") or ""), "")
    pictures = "、".join(verdict.get("images") or [])
    where = f"（{how}" + (f"，审阅图：{pictures}" if pictures else "") + "）" if how else ""
    issues = verdict.get("issues") or []
    if not issues:
        return [f"视觉自检通过{where}：没看到挤行、截断、过小的图、空白模板页、待定或口径对不上的地方。"]
    lines = [f"视觉自检发现 {len(issues)} 处要看{where}："]
    lines += [_issue_line(i) for i in issues[:SHOWN]]
    if len(issues) > SHOWN:
        lines.append(f"- ……还有 {len(issues) - SHOWN} 处（审阅图上都标了）")
    if any(i.get("fixable") for i in issues):
        lines.append(f"能改的先照改法返工，做出新副本再交（交给店主或提议发出时程序会再查：最多打回 {critic_retries(settings)} 次，"
                     "之后带着诊断图和问题清单交给店主）；要店主定的，在给店主的话里说清楚。")
    else:
        lines.append("这些要店主定：交给店主的时候说清楚，别原样发给达人。")
    return lines


def answer_images(ctx: Any, verdict: Optional[dict]) -> List[Path]:
    """The review pictures the model should look at (the diagnosis drawing first)."""
    if not verdict:
        return []
    rels = sorted(verdict.get("images") or [], key=lambda r: 0 if str(r).endswith("-诊断.png") else 1)
    out = [Path(ctx.workspace) / r for r in rels]
    return [p for p in out if p.is_file()][:SEEN]


@dataclass
class Gate:
    """What a delivery carries after the critic: card / notice ``lines``, the diagnosis ``images`` (work-folder relative)
    and ``flagged`` (never sent by itself)."""

    lines: List[str] = field(default_factory=list)
    images: List[str] = field(default_factory=list)
    flagged: bool = False


def files_of(ctx: Any, paths: Sequence[Any]) -> List[dict]:
    """``[{"path": <relative>, "sha256"}]`` of the files of the work folder among ``paths`` (absolute or relative)."""
    out = []
    for value in paths or ():
        path = Path(str(value))
        path = path if path.is_absolute() else Path(ctx.workspace) / path
        rel = _rel(ctx, path)
        if not rel:
            continue
        try:
            out.append({"path": rel, "sha256": _sha(path)})
        except OSError:
            continue
    return out


def gate(ctx: Any, files: Sequence[dict], to_creator: bool = True) -> Gate:
    """The critic's say on a delivery of ``files`` (``{"path", "sha256"}`` as ``sendkind.file_entry`` makes them).  A file of
    ``outbox/`` with a fixable issue is refused (``ToolError`` with the fixes) while its lineage has rework rounds left this
    turn; otherwise the issues go along flagged.  ``to_creator`` only changes the words."""
    settings = ctx.settings
    if not files or not enabled(settings):
        return Gate()
    found: List[dict] = []
    seen = set()
    for f in files:
        rel = str((f or {}).get("path") or "")
        if not rel.startswith("outbox/"):
            continue
        verdict = verdict_of(settings, (f or {}).get("sha256"))
        if verdict and verdict["issues"]:
            key = (verdict.get("lineage"), verdict.get("file"))
            if key not in seen:
                seen.add(key)
                found.append({**verdict, "file": rel if verdict.get("kind") != "handcard" else verdict.get("file") or rel})
    if not found:
        return Gate()
    if to_creator and any(i.get("code") == "commission_limit" for v in found for i in v["issues"]):
        raise ToolError("佣金超过 30% 硬上限，请核对本单并更正，不能发给达人。")
    retries = critic_retries(settings)
    tally = getattr(ctx, "critic", None)
    if not isinstance(tally, dict):
        tally = {}
    fixable = [v for v in found if any(i.get("fixable") for i in v["issues"])]
    if fixable:
        keys = sorted({f"{getattr(ctx, 'turn', 0)}:{v.get('lineage') or v.get('file')}" for v in fixable})
        used = max(int(tally.get(k, 0)) for k in keys)
        if used < retries:
            for k in keys:
                tally[k] = int(tally.get(k, 0)) + 1
            raise ToolError(_refusal(found, used + 1, retries), untrusted=True)      # (a cell's words may be quoted)
    head = (f"⚠ 视觉自检：自动返工 {retries} 次以后还有问题，请看附的诊断图" if fixable
            else "⚠ 视觉自检：有要你定的地方")
    lines = [head + ("（发给达人前请先改好）：" if to_creator else "：")]
    images: List[str] = []
    for v in found:
        name = Path(str(v.get("file") or "")).name
        lines += [f"  {name}｜{i['where']} {i['say']}" for i in v["issues"][:SHOWN]]
        if len(v["issues"]) > SHOWN:
            lines.append(f"  {name}｜……还有 {len(v['issues']) - SHOWN} 处")
        rels = sorted(v.get("images") or [], key=lambda r: 0 if str(r).endswith("-诊断.png") else 1)
        images += [r for r in rels if (Path(ctx.workspace) / r).is_file()]
    return Gate(lines, list(dict.fromkeys(images))[:CARD_IMAGES], True)


def _refusal(found: List[dict], round_no: int, retries: int) -> str:
    lines = [f"视觉自检没过，这次先不交（自动返工第 {round_no}/{retries} 次）："]
    for v in found:
        lines.append(f"{v.get('file')}：")
        lines += [_issue_line(i) for i in v["issues"][:SHOWN]]
    lines.append("照改法做出新副本（xlsx_fill 的 layout、pptx_fill 的 font_size / delete_slides、把字写短、从原件重填），交新副本；"
                 "只有店主能定的（待定、9 折以下）写进给店主的话里。改不好也照实再交一次，程序会带着诊断图交给店主。")
    return "\n".join(lines)

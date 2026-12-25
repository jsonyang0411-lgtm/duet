"""The console's pages (P14): plain HTML, every value escaped, no inline script, no inline style, no event attribute (the CSP
says ``script-src 'self'; style-src 'self'``; ``tests/test_repo_invariants.py`` reads this file for it).  Works without
JavaScript: every button is a form; ``static/ops.js`` only refreshes the page when something changed and waits for a job.

What a model wrote (a decision card's words) is shown as text under a line that says so; buttons are made by code from the
database and ``watch.json`` alone.
"""

from __future__ import annotations

import html
import time
from typing import Any, Dict, List, Optional

from ..kinds import STATE_NAMES
from ..memory import describe
from ..picks import KIND_WORDS, decision_rows, letters_of
from .store import TAGS

TITLE = "审批工作台"
MESSAGES = {                                                    # ``?msg=`` (never text from a request)
    "none": "没有勾选任何一项：什么都没做。",
    "bad": "这一下没看懂（页面可能放久了）：刷新以后再点。",
    "csrf": "页面放太久了，安全校验过期：刷新以后再点。",
    "empty": "没有填要改成什么：什么都没做。",
    "nopick": "一张图都没选：什么都没做。",
    "busy": "工作台现在接不了（助手正在停下）：在微信里回也行。",
}


def e(value: Any) -> str:
    return html.escape("" if value is None else str(value), quote=True)


def ago(seconds: float) -> str:
    seconds = max(0, int(seconds))
    if seconds < 60:
        return "刚刚"
    if seconds < 3600:
        return f"{seconds // 60} 分钟前"
    return f"{seconds // 3600} 小时 {seconds % 3600 // 60} 分钟前"


def left(seconds: float) -> str:
    seconds = max(0, int(seconds))
    return f"还剩 {seconds // 3600} 小时" if seconds >= 3600 else f"还剩 {seconds // 60} 分钟"


def page(static: Dict[str, str], body: str, *, refresh: int = 0, version: str = "", job: str = "", pending: bool = False,
         nav: str = "", csrf: str = "") -> str:
    head_refresh = '<noscript><meta http-equiv="refresh" content="4"></noscript>' if pending else ""
    logout = (f'<form method="post" action="/ops/logout" class="logout"><input type="hidden" name="csrf" value="{e(csrf)}">'
              '<button type="submit">退出</button></form>') if csrf else ""
    return ('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            '<meta name="referrer" content="same-origin"><meta name="robots" content="noindex,nofollow">'
            f'{head_refresh}<title>{TITLE}</title><link rel="stylesheet" href="{e(static["css"])}">'
            f'<script src="{e(static["js"])}" defer></script></head>'
            f'<body data-refresh="{int(refresh)}" data-version="{e(version)}" data-job="{e(job)}" data-pending="{1 if pending else 0}">'
            f'<header><b>{TITLE}</b><nav>{nav}</nav>{logout}</header>'
            '<div id="update" class="bar" hidden>有新的变化：<a href="/ops/">点这里刷新</a></div>'
            f'<main>{body}</main></body></html>')


def login(static: Dict[str, str], *, once: str = "", failed: bool = False, blocked: bool = False) -> str:
    if blocked:
        note = '<p class="flash bad">试错太多次了：过一刻钟再登录。</p>'
    elif failed:
        note = '<p class="flash bad">没登录上：口令不对，或者微信里的登录链接已经用过、过期了（十分钟内、只能用一次）。</p>'
    else:
        note = ""
    if once:
        form = ('<form method="post" action="/ops/login" class="login">'
                f'<input type="hidden" name="once" value="{e(once)}">'
                '<p>这是你在微信里要的登录链接（十分钟内有效，只能用一次）。</p>'
                '<button type="submit" class="primary">进入工作台</button></form>')
    else:
        form = ('<form method="post" action="/ops/login" class="login">'
                '<label>工作台口令<input type="password" name="token" autocomplete="current-password" required></label>'
                '<button type="submit" class="primary">登录</button>'
                '<p class="hint">手机上更方便：在微信里给助手发「工作台」，点它回的一次性链接。</p></form>')
    return page(static, f"<h1>{TITLE}</h1>{note}{form}")


def _pictures(urls: List[str], cls: str = "pics") -> str:
    if not urls:
        return ""
    cells = "".join(f'<a href="{e(u)}" target="_blank" rel="noopener"><img src="{e(u)}" alt="图 {i}" loading="lazy"></a>'
                    for i, u in enumerate(urls, 1))
    return f'<div class="{cls}">{cells}</div>'


def _lines(lines: List[Any]) -> str:
    shown = [str(x) for x in lines or [] if str(x).strip()]
    if not shown:
        return ""
    return '<ul class="lines">' + "".join(f"<li>{e(x)}</li>" for x in shown) + "</ul>"


def _tweak(item: Dict[str, Any], csrf: str) -> str:
    """The 「微调并重新预览」 form of one waiting item: a reply's words to edit; anything else: what to change, in a sentence."""
    payload = item.get("payload") or {}
    fields = (f'<input type="hidden" name="csrf" value="{e(csrf)}"><input type="hidden" name="item" value="{int(item["id"])}">'
              f'<input type="hidden" name="digest" value="{e(str(item.get("digest") or "")[:16])}">')
    if item["kind"] == "send" and not payload.get("deliver_at"):
        words = "\n\n".join(str(m) for m in payload.get("messages") or [] if str(m))
        body = (f'<textarea name="text" rows="5" maxlength="3000">{e(words)}</textarea>'
                '<p class="hint">空一行 = 分成两条发。提交后原来这一项作废，按新的话重新预览，再批一次才发出去。</p>')
    else:
        chips = ""
        if item["kind"] == "order":
            chips = ('<div class="chips"><button type="submit" name="chip" value="快递改顺丰（SF）">快递改顺丰</button>'
                     '<button type="submit" name="chip" value="快递改中通（ZTO）">快递改中通</button></div>')
        body = ('<textarea name="ask" rows="3" maxlength="300" placeholder="要怎么改，一句话：比如「少寄黑色那顶」「佣金改 20%」"></textarea>'
                f'{chips}<p class="hint">提交后原来这一项作废，助手按你说的重新提议，新的卡出来再批。</p>')
    return ('<details class="tweak"><summary>微调并重新预览</summary>'
            f'<form method="post" action="/ops/modify">{fields}{body}'
            '<button type="submit" class="primary">改好了，重新预览</button></form></details>')


def _item(item: Dict[str, Any], form_id: str, csrf: str, pictures: List[str]) -> str:
    n, waiting = int(item["n"]), item["state"] == "proposed"
    if waiting:
        head = (f'<label class="pick"><input type="checkbox" name="n" value="{n}" form="{form_id}" checked>'
                f'<b>{n}. {e(item["title"])}</b></label>'
                f'<input type="hidden" name="d{n}" value="{e(str(item.get("digest") or "")[:16])}" form="{form_id}">')
    else:
        head = (f'<p class="done-head"><span class="state s-{e(item["state"])}">{e(STATE_NAMES.get(item["state"], "状态不明"))}</span>'
                f'<b>{n}. {e(item["title"])}</b></p>')
    result = f'<p class="result">结果：{e(item["result"])}</p>' if item.get("result") and not waiting else ""
    return (f'<div class="item{"" if waiting else " settled"}" id="i{int(item["id"])}">{head}{_lines(item.get("lines") or [])}'
            f'{_pictures(pictures)}{result}{_tweak(item, csrf) if waiting else ""}</div>')


def card(c: Dict[str, Any], now: float, csrf: str, item_pictures: Dict[int, List[str]], card_pictures: List[str]) -> str:
    bundle = int(c["bundle"])
    form_id = f"f{bundle}"
    hot = '<span class="badge hot">达人在等回复</span>' if c.get("urgent") else ""
    soon = c["expires_at"] - now < 3600
    items = "".join(_item(it, form_id, csrf, item_pictures.get(int(it["id"]), [])) for it in c["items"])
    tags = "".join(f'<label class="tag"><input type="radio" name="tag" value="{e(t)}"{" checked" if t == "其他" else ""}>{e(t)}</label>'
                   for t in TAGS)
    return (f'<article class="card{" urgent" if c.get("urgent") else ""}" id="b{bundle}">'
            f'<h3>确认卡 #{bundle} <small>{int(c["waiting"])} 项待批 · {ago(now - c["created_at"])} · '
            f'<span class="{"soon" if soon else ""}">{left(c["expires_at"] - now)}</span></small>{hot}</h3>'
            f'{items}{_pictures(card_pictures, "pics card-files")}'
            f'<form id="{form_id}" method="post" action="/ops/act" class="actions">'
            f'<input type="hidden" name="csrf" value="{e(csrf)}"><input type="hidden" name="bundle" value="{bundle}">'
            '<button type="submit" name="op" value="approve" class="primary">批准勾选的项</button>'
            '<details class="reject"><summary>驳回并记原因</summary><div class="tags">' + tags + '</div>'
            '<input type="text" name="reason" maxlength="200" placeholder="一句话原因（可不写），助手以后会参考">'
            '<button type="submit" name="op" value="reject" class="danger">驳回勾选的项</button></details></form>'
            f'<p class="hint">微信里回「执行 {bundle}」「取消 {bundle}」也行：两边是同一张卡，谁先办算谁的，不会办两次。</p></article>')


def picks(entry: Dict[str, Any], now: float, csrf: str, sheet_url: str) -> str:
    m = entry["map"]
    kind = KIND_WORDS.get(m["kind"], "对图单")
    whole = m.get("mode") == "all"
    who = f" · 达人 {e(m.get('creator'))}" if m.get("creator") else ""
    rows = []
    for number in sorted(m["pictures"], key=int):
        best = m.get("best", {}).get(number, "")
        options = []
        for letter, choice in letters_of(m, number).items():
            words = " ".join(x for x in (choice.get("code", ""), choice.get("colour", ""), choice.get("name", "")) if x)
            extra = "（已寄样）" if choice.get("sent") else ""
            if whole:
                options.append(f'<div class="opt"><b>{e(letter)}</b> {e(words)}{e(extra)}</div>')
                continue
            flag = "（首选）" if letter == best else ""
            options.append(f'<label class="opt"><input type="radio" name="r{e(number)}" value="{e(letter)}"'
                           f'{" checked" if letter == best else ""}><b>{e(letter)}</b> {e(words)}{e(extra)}{e(flag)}</label>')
        if not whole:
            options.append(f'<label class="opt skip"><input type="radio" name="r{e(number)}" value=""{"" if best else " checked"}>'
                           '不认（先不写进单子）</label>')
        rows.append(f'<fieldset class="row"><legend>第 {e(number)} 张图 <small>{e(m["pictures"][number])}</small></legend>'
                    + "".join(options) + "</fieldset>")
    sheet = (f'<a href="{e(sheet_url)}" target="_blank" rel="noopener"><img class="sheet" src="{e(sheet_url)}" alt="{e(kind)}"></a>'
             if sheet_url else '<p class="hint">这张单的图找不到了：按下面的编码选。</p>')
    button = ('<button type="submit" class="primary" name="mode" value="all">确认整单全部款色</button>' if whole else
              '<button type="submit" class="primary">确认配对</button>')
    return (f'<article class="card picks" id="p{e(entry["id"])}"><h3>{e(kind)}{who} <small>{ago(now - entry["at"])}</small></h3>'
            f'{sheet}<form method="post" action="/ops/picks"><input type="hidden" name="csrf" value="{e(csrf)}">'
            f'<input type="hidden" name="pick" value="{e(entry["id"])}">{"".join(rows)}'
            f'{button}'
            '<p class="hint">点完交给助手照编码往下办（建单、退样还是先出确认卡给你批）。</p></form></article>')


def decision(entry: Dict[str, Any], now: float, csrf: str) -> str:
    text = str(entry.get("text") or "")
    first = text.splitlines()[0] if text else ""
    rows = decision_rows(text)
    fields = []
    for row in rows:
        opts = "".join(f'<label class="opt"><input type="radio" name="q{row["n"]}" value="{e(o["letter"])}"'
                       f'{" checked" if o["best"] else ""}><b>{e(o["letter"])}</b> {e(o["text"])}{"（推荐）" if o["best"] else ""}</label>'
                       for o in row["options"])
        fields.append(f'<fieldset class="row"><legend>第 {row["n"]} 条</legend>{opts}</fieldset>')
    body = "".join(fields) or f'<pre class="said">{e(text)}</pre>'
    return (f'<article class="card decision"><h3>要你拍板 <small>{ago(now - entry["at"])}</small></h3>'
            f'<p class="who">助手写的：</p><p class="said">{e(first)}</p>'
            f'<form method="post" action="/ops/decide"><input type="hidden" name="csrf" value="{e(csrf)}">'
            f'<input type="hidden" name="at" value="{e(repr(float(entry["at"])))}">{body}'
            '<button type="submit" name="how" value="follow" class="primary">按推荐执行</button>'
            + ('<button type="submit" name="how" value="chosen">按我选的提交</button>' if rows else "")
            + '</form></article>')


def recent(items: List[Dict[str, Any]], now: float) -> str:
    if not items:
        return '<p class="empty">最近没有处理过的。</p>'
    rows = "".join(f'<li><span class="state s-{e(it["state"])}">{e(STATE_NAMES.get(it["state"], "状态不明"))}</span>'
                   f' #{int(it["bundle"])} 第 {int(it["n"])} 项 · {e(it["title"])} <small>{ago(now - float(it["updated_at"]))}</small></li>'
                   for it in items)
    return f'<ul class="recent">{rows}</ul>'


def job_banner(job: Optional[Dict[str, Any]]) -> str:
    if not job:
        return ""
    state = job.get("state")
    if state in ("queued", "running"):
        return f'<div class="job running">正在办：{e(job.get("what"))}…（办完这里会显示结果）</div>'
    cls = "job done" if state == "done" else "job failed"
    return f'<div class="{cls}"><b>{e(job.get("what"))}</b><pre>{e(job.get("text"))}</pre></div>'


def memory_panel(memories: dict, csrf: str) -> str:
    if not memories:
        return ""
    out = ['<section id="memory"><h2>记忆</h2><p class="hint">新经验由助手提炼，确认后才生效。微信与此处同步。</p>']
    for state, title, verbs in (("pending_review", "待确认", ("记住", "忘掉")), ("active", "生效中", ("停用",))):
        rows = memories[state]
        out.append(f'<h3>{title}（{len(rows)}）</h3>')
        for i in range(0, len(rows), 20):
            batch = rows[i:i + 20]
            start = f'<form method="post" action="/ops/memory"><input type="hidden" name="csrf" value="{e(csrf)}">'
            out.append(start)
            for row in batch:
                out.append(f'<label class="item"><input type="checkbox" name="mid" value="{row["id"]}">'
                           f'{e(describe(row, True))}</label>')
            for verb in verbs:
                out.append(f'<button name="verb" value="{verb}">{verb}勾选项</button>')
            out.append('</form>')
            if state == "pending_review" and len(batch) > 1:
                out.append(start + "".join(f'<input type="hidden" name="mid" value="{r["id"]}">' for r in batch)
                           + f'<button name="verb" value="记住">全记住（本组 {len(batch)} 条）</button></form>')
    return "".join(out) + "</section>"


def board(static: Dict[str, str], *, now: float, csrf: str, refresh: int, version: str, cards: List[str], picks_html: List[str],
          decisions_html: List[str], recent_html: str, recent_hours: int, job: Optional[Dict[str, Any]], msg: str,
          jobs: List[Dict[str, Any]], memories: Optional[dict] = None, trust: str = "") -> str:
    nav = (f'<a href="#cards">待批 {len(cards)}</a><a href="#picks">点选 {len(picks_html)}</a>'
           f'<a href="#decisions">拍板 {len(decisions_html)}</a><a href="#recent">最近</a>')
    if trust:
        nav += '<a href="#trust">信任</a>'
    if memories:
        nav += '<a href="#memory">记忆</a>'
    flash = f'<p class="flash bad">{e(MESSAGES[msg])}</p>' if msg in MESSAGES else ""
    done_jobs = [j for j in jobs if j.get("state") in ("done", "failed") and (not job or j.get("id") != job.get("id"))][:3]
    history = "".join(f'<details class="job-old"><summary>{e(j.get("what"))}</summary><pre>{e(j.get("text"))}</pre></details>'
                      for j in done_jobs)
    body = (f'{flash}{job_banner(job)}'
            f'<section id="cards"><h2>待批的确认卡（{len(cards)}）</h2>'
            + ("".join(cards) or '<p class="empty">没有等你批的卡。</p>') + "</section>"
            + (f'<section id="picks"><h2>点选对图（{len(picks_html)}）</h2>{"".join(picks_html)}</section>' if picks_html else "")
            + (f'<section id="decisions"><h2>选项拍板（{len(decisions_html)}）</h2>{"".join(decisions_html)}</section>'
               if decisions_html else "")
            + (f'<section id="trust"><h2>信任阶梯</h2><pre>{e(trust)}</pre><p>仅限店主微信私聊调整权限。</p></section>' if trust else "")
            + memory_panel(memories, csrf)
            + f'<section id="recent"><h2>最近处理（{int(recent_hours)} 小时内，微信和工作台的都在）</h2>{recent_html}{history}</section>'
            + f'<p class="foot">更新于 {time.strftime("%H:%M:%S", time.localtime(now))}</p>')
    pending = bool(job and job.get("state") in ("queued", "running"))
    return page(static, body, refresh=refresh, version=version, job=(job or {}).get("id", "") if pending else "",
                pending=pending, nav=nav, csrf=csrf)

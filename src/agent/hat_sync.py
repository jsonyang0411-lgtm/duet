"""P16.1. One read-only catalogue worker per v2 installation, independent of chat turns."""
from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from dataclasses import dataclass

from . import sheetseen

from tools.assistant import hat_refresh as store

from .filelock import TryLock
from .settings import ROOT, WORKER_FILE, load_module

TOOLS = ROOT / "tools" / "assistant"
ERRORS = {76: "聚水潭限流或要求验证码", 77: "聚水潭登录失效", 79: "聚水潭子账号不符"}


class Problem(Exception):
    """Safe for the owner. Never forward CLI output, URLs or account details."""


class Pause(Exception):
    pass


def command(text):
    line = re.sub(r"\s+", "", str(text or "")).strip("，。！!？?")
    line = re.sub(r"^(?:请|麻烦)?(?:你)?(?:帮我|给我)?", "", line).replace("一下", "")
    for action, pattern in (
        ("full", r"(?:检查|查查|补查|排查|核对)(?:图库)?(?:有没有)?(?:漏款|漏图|漏掉的款|缺图)|全量同步图库"),
        ("quick", r"(?:同步|更新|刷新)(?:帽子|识图)?(?:新品|新款|图库|商品图)(?:图库)?"),
        ("recent", r"(?:查看|看看|查查)?(?:最近|最新)(?:的)?(?:新品|新款|上新)(?:有哪些)?"),
        ("again", r"(?:重新|再)(?:识别|认款|认图|看图)(?:一次|这张图)?"),
        ("status", r"(?:查看|看看|查询|查查)?(?:帽子|识图)?图库(?:同步|更新)?(?:状态|进度|怎么样了|好了吗)"),
    ):
        if re.fullmatch(pattern, line):
            return action
    return None


def query(settings):
    worker = load_module("webot_agent_worker", WORKER_FILE)
    api = worker.platforms
    cfg = api.config({**worker.DEFAULTS, **settings.config})
    uid = cfg.get("jst_expect_uid")
    if not uid or "jst" not in cfg["dirs"] or not cfg.get("node"):
        raise Problem("请检查聚水潭 CLI、Node 和 platforms.jst_expect_uid")

    def read(kind, value):
        argv = [cfg["node"], str(TOOLS / "hat_goods.mjs"), str(uid), kind, str(value)]
        with api.CliLock(api.cli_lock_path(settings.home, "jst"), wait=0):
            with api.CliLock(api.cli_lock_path(settings.home), wait=0):
                run = api.run_cli(argv, cfg["dirs"]["jst"], timeout=25, env=api.cli_env(cfg))
        if run.exit_code != 0:
            raise Problem(ERRORS.get(run.exit_code, "聚水潭只读查询失败或超时，请检查 CLI 版本"))
        data = api.parse_json(run.stdout)
        if not isinstance(data, dict) or not isinstance(data.get("skus" if kind == "detail" else "rows"), list):
            raise Problem("聚水潭响应格式异常")
        return data

    return read


def hat(row):
    return row.get("category") == "帽子" and (str(row.get("brand") or "").upper() == "ACE7CN"
                                          or (not row.get("brand") and str(row["style"]).startswith(("A72", "ACE7CN"))))


def catalogue(source):
    pages = store.read(source / "styles.json")["pages"]
    return ({r["style"]: r for page in pages.values() for r in page if hat(r)},
            store.read(source / "skus.json"))


def pages(read, kind, progress):
    seen = set()
    count = 0
    for n in range(1, 10000):
        progress(f"{'款式' if kind == 'goods' else kind + ' 店铺'}第 {n} 页")
        data = read(kind, n)
        rows = data["rows"]
        if not rows:
            if n > 1 and kind != "goods" and data.get("complete"):
                return
            raise Problem("聚水潭目录空响应，保留原图库")
        marker = hashlib.sha256(json.dumps(rows, sort_keys=True).encode()).digest()
        if marker in seen:
            raise Problem("聚水潭分页重复")
        seen.add(marker)
        count += len(rows)
        yield from rows
        if kind != "goods":
            if data["complete"]:
                return
        elif int(data.get("total") or 0) > 0:
            if count >= int(data["total"]):
                return
        elif not data.get("hasNext") and len(rows) < 100:
            return
    raise Problem("聚水潭分页未完成")


def detail(read, s, before, control):
    def fetch():
        answer = read("detail", s)
        if answer.get("styleCode") != s:
            raise Problem("商品明细款号不符")
        return [dict(code=r["itemCode"], colour=r.get("colour"), spec=r.get("spec"), pic=r.get("pic"))
                for r in answer["skus"]]

    rows = fetch()
    # A throttled API can return success with no SKUs. Confirm any loss
    # around a known-good read. A previously populated style never goes empty.
    if not rows or {k["code"] for k in before} - {k["code"] for k in rows}:
        if not control or not read("detail", control)["skus"] or fetch() != rows or (not rows and before):
            raise Problem("聚水潭明细空响应或编码不稳定，保留原图库")
    if any(not k.get("code") for k in rows):
        raise Problem("缺少商家编码")
    return rows


def collect(source, mode, read, progress, db, offset=0, priority=()):
    styles, skus = catalogue(source)
    old = set(styles)
    found, changed = {}, []
    for r in pages(read, "goods", progress):
        item = dict(style=r["styleCode"], name=r.get("name"), category=r.get("category"), brand=r.get("brand"),
                    pic=r.get("pic"), created=r.get("created"), price=r.get("supplyPrice"))
        s = item["style"]
        if not s or s in found:
            raise Problem("目录缺少款号或款号重复")
        if hat(item):
            found[s] = item
    if not found or len(found) < len(old) * .8:
        raise Problem("帽子目录空响应或数量异常下降")
    # Never drop a style because it moved between pages or left the active list.
    for s, item in found.items():
        if styles.get(s, {}).get("pic") and not item.get("pic"):
            raise Problem("原有模特图在目录中缺失，保留旧库")
        if s not in skus or any(item[k] != styles.get(s, {}).get(k) for k in ("name", "brand", "category", "pic", "created")):
            changed.append(s)
    newest = sorted(found, key=lambda s: str(found[s].get("created") or ""), reverse=True)
    priority = set(priority)
    target = [s for s in newest if s in priority or any(k["code"] in priority for k in skus.get(s, []))]
    todo = list(dict.fromkeys(target + newest[:5] + changed + (newest if mode == "full" else [])))
    db.execute("CREATE TABLE IF NOT EXISTS detail(style TEXT PRIMARY KEY, meta TEXT, result TEXT, at REAL)")
    control = next((s for s in newest if skus.get(s) and s not in todo[:1]), None)
    updates = 0
    for i, s in enumerate(todo):
        progress(f"核对款色 {i + 1}/{len(todo)}")
        before = skus.get(s, [])
        meta = json.dumps([found[s], before], sort_keys=True)
        saved = db.execute("SELECT result FROM detail WHERE style=? AND meta=? AND at>?",
                           (s, meta, time.time() - 86400)).fetchone() if mode == "full" else None
        if saved:
            rows = json.loads(saved[0])
        else:
            rows = detail(read, s, before, control if control != s else next((k for k in newest if k != s and skus.get(k)), None))
            if mode == "full":
                with db:
                    db.execute("INSERT OR REPLACE INTO detail VALUES(?,?,?,?)", (s, meta, json.dumps(rows), time.time()))
        was_pictured = {k["code"] for k in before if k.get("pic")}
        if any(k["code"] in was_pictured and not k.get("pic") for k in rows):
            raise Problem("原有分色单品图在明细中缺失，保留旧库")
        if rows:
            control = s
        if rows != before:
            updates += 1
        skus[s] = rows
    styles.update(found)
    codes = [k["code"] for s in styles for k in skus.get(s, [])]
    if len(codes) != len(set(codes)):
        raise Problem("商家编码归属冲突")
    shops = []
    if mode == "full":
        for platform in ("DY", "XHS", "TB"):
            for r in pages(read, platform, progress):
                shops.append(dict(platform=platform, **{k: r.get(k) for k in ("productId", "itemCode", "title", "image")}))
    pictures = [r.get("pic") for s in styles for r in [styles[s], *skus.get(s, [])]]
    missing = sum(not pic for pic in pictures) + sum(not skus.get(s) for s in styles)
    review = sorted((old - set(found)) | {s for s in styles if not styles[s].get("pic")
                                        or not skus.get(s) or any(not k.get("pic") for k in skus[s])})
    set_codes = set(codes)
    urls = sorted(set(filter(None, pictures + [r["image"] for r in shops if r["itemCode"] in set_codes])))
    checks = [r["pic"] for s in target for r in [styles[s], *skus.get(s, [])] if r.get("pic")][:24]
    if urls and mode == "full":
        # Rotate through stable URLs too. Replacing a file in place does not
        # change the ERP row. Bound nightly CDN work independently of CLI reads.
        checks = (urls + urls)[offset % len(urls):offset % len(urls) + min(256, len(urls))]
    recent = [f"{s} {str(found[s].get('name') or '')[:32]}（{len(skus[s])} 个编码）" for s in newest[:6]]
    if mode == "full":
        offset = (offset + len(checks)) % max(1, len(urls))
    stats = dict(styles=len(styles), codes=len(codes), added=len(set(found) - old), updated=updates,
                 missing=missing, review=review, recent=recent, offset=offset)
    return dict(styles=styles, skus=skus, shops=shops, changed=bool(changed or updates), checks=checks), stats


def publish(root, dest, plan):
    if store.active_v2(root).name != plan["source"] or store.stamp(root, store.V2_BASE) != plan["base"]:
        raise Problem("构建中原图库已变化")
    if (dest / "unchanged").exists():
        return dict(store.read(dest / "unchanged"), generation=plan["source"])
    info = store.read(dest / "manifest.json")
    if info["base"] != plan["base"] or info["files"] != store.stamp(dest, store.V2_FILES):
        raise Problem("新图库校验失败")
    (dest / "plan.json").unlink()
    store.atomic(root / store.V2 / "current", dest.name)
    return dict(generation=dest.name, unchecked=info.get("unchecked", []),
                **{k: info[k] for k in ("entries", "pictured", "encoded", "reused")})


def build(root, python, plan, stop, progress):
    folder = root / store.V2
    dest = Path(tempfile.mkdtemp(prefix="gen-", dir=folder))
    try:
        store.atomic(dest / "plan.json", plan)
        env = dict(os.environ, HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", PYTHONUTF8="1",
                   HAT_NO_JST="1", HAT_DEVICE="cpu", OMP_NUM_THREADS="2", MKL_NUM_THREADS="2")
        flags = (subprocess.CREATE_NO_WINDOW | subprocess.BELOW_NORMAL_PRIORITY_CLASS) if os.name == "nt" else 0
        cmd = [str(python), "-B", str(TOOLS / "hat_build_v2.py"), str(root), str(dest)]
        progress("校验图片及双模型向量")
        with subprocess.Popen(cmd, cwd=root, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, creationflags=flags) as proc:
            deadline = time.monotonic() + 3600
            try:
                while proc.poll() is None:
                    if stop.wait(1):
                        raise Pause
                    if time.monotonic() >= deadline:
                        raise Problem("双模型构建超时")
                    if (dest / "progress").exists():
                        progress(store.read(dest / "progress"))
            finally:
                if proc.poll() is None:
                    proc.kill()
            if proc.returncode:
                raise Problem("图片下载或双模型校验失败，请检查图片、离线权重及磁盘空间")
        return publish(root, dest, plan)
    finally:
        if not (folder / "current").exists() or store.read(folder / "current") != dest.name:
            shutil.rmtree(dest, ignore_errors=True)


def night(now):
    return 1 <= time.localtime(now).tm_hour < 6


def due(state, now, interval, requested):
    if state.get("retry", 0) > now:
        return ""
    if "quick" in requested or now - state.get("success", 0) >= interval:
        return "quick"
    if "full" in requested or (night(now) and time.localtime(state.get("full", 0))[:3] != time.localtime(now)[:3]):
        return "full"
    return ""


def _matches(settings, pictures, timeout=180):
    from . import assist
    work = Path(settings.workspace).resolve()
    code, out, _ = assist.run(settings, work, ["match", *pictures, "--json"], timeout=timeout)
    if code:
        raise Problem("重新识别未完成，请检查原图和图库状态")
    rows = json.loads(out)["pictures"]
    if len(rows) != len(pictures) or any(p.get("n") != i for i, p in enumerate(rows, 1)):
        raise Problem("重新识别图片顺序不明")
    return rows


def recognise(settings, pictures, timeout=180):
    # An explicit request always gets a fresh answer, even for confirmed pictures.
    work = Path(settings.workspace).resolve()
    lines, files = ["重新识别结果仅供人工复核，请确认款色和尺码。"], []
    for p in _matches(settings, pictures, timeout):
        top = (p.get("candidates") or [{}])[0]
        colour = (top.get("colours") or [{}])[0]
        codes = " / ".join(colour.get("codes") or []) or "无明确编码"
        lines.append(f"第 {p['n']} 张 · {p.get('verdict') or '要再看'} · {top.get('family', '')} {codes}")
        if p.get("sheet"):
            path = (work / p["sheet"]).resolve()
            if work in path.parents and path.is_file() and path.suffix.lower() in (".jpg", ".png", ".jpeg"):
                files.append(str(path))
    return "\n".join(lines), files


@dataclass
class Retry:
    expires: float
    scope: str
    pictures: list
    priority: tuple


def _current(settings, name, sha):
    root = Path(settings.workspace).resolve()
    try:
        path = (root / name).resolve()
        if root in path.parents and path.is_file() and sheetseen.file_sha(path) == sha:
            return str(path)
    except (OSError, ValueError, RuntimeError):
        pass
    return ""


def _change(row, before):
    if row.get("error") or row.get("cells"):
        return ""
    top = (row.get("candidates") or [{}])[0]
    colour = (top.get("colours") or [{}])[0]
    codes = sorted(set(str(c).upper() for c in colour.get("codes") or []
                       if re.fullmatch(r"[A-Za-z0-9_-]{3,64}", str(c))))
    if not codes or set(codes) == set(before):
        return ""
    was = " / ".join(before) or "无明确编码"
    return f"原候选 {was} → 现候选 {' / '.join(codes)}"


def review(settings, rows):
    """Recheck both the original and the generated picture when leaving quiet hours or the outbox."""
    if not rows:
        return []
    available = sheetseen.outstanding(settings, rows[0]["scope"], [r["sha"] for r in rows])
    return [r for r in rows if r["scope"] == rows[0]["scope"] and r["sha"] in available and time.time() <= r["until"]
            and _current(settings, r["original"], r["sha"])
            and (not r["file"] or _current(settings, r["file"], r["digest"]))]


def notice(rows):
    text = "图库补查有变化，请人工核对款色和尺码（未改确认结果）："
    files = list(dict.fromkeys(r["file"] for r in rows if r["file"]))
    if len(files) > 9:
        text += "（本条附前 9 张）"
    return text + "\n" + "\n".join(r["line"] for r in rows), files[:9]


class Service:
    def __init__(self, settings, root, python, busy):
        self.settings, self.root, self.python, self.busy = settings, root, python, busy
        self.folder = root / store.V2
        self.stop = threading.Event()
        self.mutex = threading.Lock()
        self.thread = None
        self.requests, self.pending, self.seen, self.replies = set(), [], {}, []
        self.reviews = []
        self.progress = ""
        self.interval = settings.hat_sync_minutes * 60
        self.last_call = 0

    def close(self, wait):
        self.stop.set()
        if wait and self.thread:
            self.thread.join(timeout=30)

    def reply(self, action):
        state = store.status(self.root)
        prefix = ""
        if action in ("quick", "full"):
            if not self.settings.hat_auto_refresh:
                return "图库自动同步已关闭。"
            with self.mutex:
                self.requests.add(action)
            prefix = ("已排队全量检查漏款" if action == "full" else "已排队同步新品") + "，可随时问「图库状态」。\n"

        def last(t):
            return time.strftime("%m-%d %H:%M", time.localtime(t)) if t else "未完成"

        lines = [prefix + "双模型图库 · " + (self.progress or "空闲"),
                 f"上次同步 {last(state.get('success'))}，全量核对 {last(state.get('full'))}"]
        if state.get("success"):
            lines += [f"{state['styles']} 款，{state['pictured']}/{state['codes']} 个编码有图，{state['entries']} 条图片记录",
                      f"上次新增 {state['added']} 款，款色更新 {state['updated']} 款，缺图或空款 {state['missing']} 项"]
        if state.get("review"):
            lines.append(f"待复核 {len(state['review'])} 款，含缺图、未在售或图片复查失败。")
        if action == "recent":
            lines += state.get("recent") or ["首次目录核对完成后可查最近新品。"]
        if state.get("error"):
            lines.append(state["error"] + "，下次检查 " + last(state.get("retry")))
        try:
            fresh = store.fresh_v2(self.root, store.active_v2(self.root))
        except (ValueError, TypeError, OSError, KeyError):
            fresh = False
        if not fresh:
            lines.append("图库尚未更新或已过期，旧结果只供复核。")
        return "\n".join(lines)

    def retry(self, pictures, priority=(), *, scope="", baseline=None):
        if not self.settings.hat_auto_refresh or not pictures:
            return False
        now = time.monotonic()
        available = sheetseen.outstanding(self.settings, scope, [sha for _, sha in pictures])
        with self.mutex:
            self.seen = {k: t for k, t in self.seen.items() if t > now}
            batch = {}
            for n, (path, sha) in enumerate(pictures, 1):
                if sha and sha in available and (scope, sha) not in self.seen:
                    batch.setdefault(sha, (n, str(path), sha, (baseline or {}).get(sha, [])))
            if not batch or len(self.pending) >= 4:
                return False
            chosen = list(batch.values())[:12]
            self.seen.update({(scope, sha): now + 1800 for _, _, sha, _ in chosen})
            self.pending.append(Retry(now + 900, scope, chosen, tuple(priority)[:10]))
            self.requests.add("quick")
        return True

    def replay(self):
        with self.mutex:
            todo, self.pending = self.pending, []
        work = Path(self.settings.workspace).resolve()
        for job in todo:
            if self.stop.is_set():
                break
            remaining = job.expires - time.monotonic()
            if remaining <= 0:
                continue
            allowed = sheetseen.outstanding(self.settings, job.scope, [p[2] for p in job.pictures])
            batch = [p for p in job.pictures if p[2] in allowed and _current(self.settings, p[1], p[2])]
            if not batch:
                continue
            try:
                matches = _matches(self.settings, [str((work / p[1]).resolve()) for p in batch], min(180, remaining))
                if time.monotonic() >= job.expires:
                    continue
                changes = []
                until = time.time() + (sheetseen.window_sec(self.settings) or remaining)
                for (n, name, sha, before), row in zip(batch, matches):
                    change = _change(row, before)
                    if not change:
                        continue
                    file, digest = "", ""
                    if row.get("sheet"):
                        path = (work / row["sheet"]).resolve()
                        if work in path.parents and path.is_file() and path.suffix.lower() in (".png", ".jpg", ".jpeg"):
                            file, digest = str(path), sheetseen.file_sha(path)
                    changes.append(dict(scope=job.scope, sha=sha, original=name, file=file, digest=digest,
                                        line=f"第 {n} 张 · {change}", until=until))
                changes = review(self.settings, changes)
            except Exception:
                # An inconclusive retry cannot supersede the original request for human review.
                continue
            if changes:
                with self.mutex:
                    self.reviews.append(changes)

    def tick(self, tell, quiet, queue_review=None):
        if not self.settings.hat_auto_refresh:
            return
        with self.mutex:
            if not self.stop.is_set() and (not self.thread or not self.thread.is_alive()):
                self.thread = threading.Thread(target=self.loop, daemon=True, name="hat-sync")
                self.thread.start()
            if quiet:
                return
            replies, self.replies = self.replies, []
            reviews, self.reviews = self.reviews, []
        for msg, files in replies:
            tell(msg, files)
        grouped = {}
        for batch in reviews:
            for row in batch:
                grouped.setdefault(row["scope"], {})[row["sha"]] = row
        for batch in grouped.values():
            rows = review(self.settings, list(batch.values()))
            if rows:
                if queue_review:
                    queue_review(rows)
                else:
                    tell(*notice(rows))

    def loop(self):
        lock = TryLock(self.folder / "writer.lock")
        try:
            if not lock.acquire():
                return
            while not self.stop.is_set():
                state = store.status(self.root)
                now = time.time()
                with self.mutex:
                    self.pending = [job for job in self.pending if job.expires >= time.monotonic()]
                    mode = due(state, now, self.interval, self.requests)
                if mode and not self.busy():
                    self.run(mode, state)
                self.stop.wait(5)
        except Exception:
            with self.mutex:
                if not self.replies:
                    self.replies.append(("图库后台无法运行，请检查目录权限及配置。", []))
            self.stop.wait(1800)
        finally:
            lock.release()

    def run(self, mode, state):
        with self.mutex:
            manual = mode in self.requests
            priority = {key for job in self.pending for key in job.priority}
        state.setdefault("first", time.time())
        deadline = time.monotonic() + (5 * 3600 if mode == "full" else 3600)

        def progress(text):
            self.progress = text
            if self.stop.is_set():
                raise Pause
            if time.monotonic() >= deadline:
                raise Problem("图库同步超时")
            if mode == "full" and (not manual and not night(time.time()) or "quick" in self.requests
                                   or time.time() - state.get("success", 0) >= self.interval):
                raise Pause

        try:
            api = query(self.settings)

            def read(kind, value):
                while True:
                    progress(self.progress)
                    if self.busy() or time.monotonic() - self.last_call < self.settings.hat_sync_gap_sec:
                        self.stop.wait(1)
                        continue
                    try:
                        return api(kind, value)
                    except TimeoutError:
                        self.stop.wait(2)
                    finally:
                        self.last_call = time.monotonic()

            progress("读取目录")
            source = store.active_v2(self.root)
            base = store.stamp(self.root, store.V2_BASE)
            db = sqlite3.connect(str(self.folder / "checkpoint.db"))
            try:
                plan, stats = collect(source, mode, read, progress, db, state.get("offset", 0), priority)
                plan.update(source=source.name, base=base)
                progress("准备构建")
                stats.update(build(self.root, self.python, plan, self.stop, progress))
                unchecked = set(stats.get("unchecked", []))
                if mode != "full":
                    unchecked.update(state.get("unchecked", []))
                stats["unchecked"] = sorted(unchecked)
                stats["review"] = sorted(set(stats["review"]) | unchecked)
                if mode == "full":
                    with db:
                        db.execute("DELETE FROM detail")
                    state["full"] = time.time()
            finally:
                db.close()
            state.update(stats, success=time.time(), error="", retry=0, failures=0, ttl=max(21600, self.interval * 3))
            store.atomic(self.folder / "state.json", state)
            with self.mutex:
                self.requests.discard(mode)
            if mode == "quick":
                self.replay()
            for old in self.folder.glob("gen-*"):
                if (old.name not in (source.name, stats["generation"]) and re.fullmatch("gen-[a-z0-9_]{8}", old.name)
                        and time.time() - old.stat().st_mtime > 86400 and (old / "manifest.json").exists()):
                    shutil.rmtree(old, ignore_errors=True)
        except Pause:
            return
        except Exception as exc:
            message = str(exc) if isinstance(exc, Problem) else f"图库检查失败（{type(exc).__name__}）"
            count = min(6, state.get("failures", 0) + 1)
            delay = max(7200 if message in ERRORS.values() else 0, min(14400, 300 * 2 ** (count - 1)))
            state.update(error=message, retry=time.time() + delay, failures=count)
            store.atomic(self.folder / "state.json", state)
        finally:
            self.progress = ""
        warning = state.get("error")
        if not warning and time.time() - state.get("full", state["first"]) >= 48 * 3600:
            warning = "图库已超过两天未完成全量核对，请检查夜间运行状态"
        if not warning and state.get("unchecked"):
            warning = f"图库有 {len(state['unchecked'])} 款图片复查失败，已保留旧图"
        if not warning and state.get("missing"):
            warning = f"图库有 {state['missing']} 项缺图或空款，请核对「图库状态」"
        if warning and (warning != state.get("alert") or time.time() - state.get("alerted", 0) >= 86400):
            with self.mutex:
                self.replies.append((warning + "。有疑问的款色请人工复核。", []))
            state.update(alert=warning, alerted=time.time())
            store.atomic(self.folder / "state.json", state)


def create(settings, busy):
    from tools.claude_relay import draft_context
    config = getattr(settings, "config", {}) or {}
    opts = draft_context.options(config)
    root = opts["hat_index"].resolve()
    if not hasattr(settings, "hat_sync_minutes") or not (root / "vectors-dinos.npy").is_file():
        return None
    return Service(settings, root, opts["hat_python"], busy)

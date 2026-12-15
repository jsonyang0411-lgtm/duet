"""Session-protected internal web UI: gallery, visual comparison, links and submissions."""

import json
import re
import secrets
import time

from . import visual
from .catalog import sniff_image
from .forms import MAX_LINK_ITEMS, UNLIMITED_ITEMS, receiver_line
from .pages import e

SESSION_COOKIE = "sample_admin"
SESSION_AGE = 7 * 86400
MAX_COMPARE_BYTES = 10 * 1024 * 1024
PLATFORMS = {"dy": "抖音", "xhs": "小红书"}
TIERS = {0: "C档", 1: "B档", 2: "A档", 3: "专场"}


class Admin(object):
    def __init__(self, app):
        from .app import HttpError, Response
        self.app = app
        self.config = app.config
        self.store = app.store
        self.signer = app.signer
        self.HttpError = HttpError
        self.Response = Response
        self._uploads = {}

    def reset_visual(self):
        self._uploads.clear()

    # -- responses and small helpers ----------------------------------------
    def _page(self, title, body, status=200):
        nav = ('<nav><a href="/admin/gallery">图库</a><a href="/admin/compare">对比</a>'
               '<a href="/admin/links">派链</a><a href="/admin/submissions">提交</a></nav>')
        html = ('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">'
                '<meta name="viewport" content="width=device-width,initial-scale=1">'
                '<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex,nofollow">'
                '<title>%s · 内部管理</title><link rel="stylesheet" href="%s">'
                '<script src="%s" defer></script></head><body><header><b>%s</b>%s</header>'
                '<main><h1>%s</h1>%s</main></body></html>') % (
            e(title), e(self.app.static_urls["admin_css"]), e(self.app.static_urls["admin_js"]),
            e(self.config.brand), nav, e(title), body)
        return self.Response(status, html)

    def _redirect(self, path, headers=None):
        return self.app._redirect(path, headers)

    def _only(self, req, *methods):
        if req.method in methods or (req.method == "HEAD" and "GET" in methods):
            return None
        raise self.HttpError(405, "method_not_allowed", "method not allowed")

    def _form(self, req):
        return self.app._read_form(req)

    def _nonce(self):
        return '<input type="hidden" name="nonce" value="%s">' % e(self.signer.nonce(0))

    def _check_nonce(self, form):
        if not self.signer.nonce_ok(0, (form.get("nonce") or [""])[0]):
            raise self.HttpError(403, "bad_nonce", "please reopen the page")

    def _error(self, req, err):
        return self._page("内部管理", '<section class="notice">请返回上一页重试，或重新登录。</section>', err.status)

    # -- session -------------------------------------------------------------
    def _password(self):
        return (self.config.admin_web_password or self.config.admin_token).encode("utf-8")

    def _authorised(self, req):
        return self.signer.admin_session_ok(req.cookie(SESSION_COOKIE), self.app.clock())

    def _login(self, req):
        if self._authorised(req):
            return self._redirect("/admin/gallery")
        message = ""
        status = 200
        if req.method == "POST":
            form = self._form(req)
            presented = (form.get("password") or [""])[0].encode("utf-8", "replace")
            import hmac
            if hmac.compare_digest(presented, self._password()) and presented:
                expires = self.app.clock() + SESSION_AGE
                cookie = "%s=%s; Path=/admin; Max-Age=%d; HttpOnly; SameSite=Strict" % (
                    SESSION_COOKIE, self.signer.admin_session(expires), SESSION_AGE)
                if self.app._cookie_secure(req):
                    cookie += "; Secure"
                return self._redirect("/admin/gallery", [("Set-Cookie", cookie)])
            rule = self.config.rate_admin_fail
            ip = self.app.client_ip(req)
            if not self.app.limiter.hit("admin_web_fail", ip, rule[0], rule[1]):
                raise self.HttpError(429, "rate_limited", "too many failed attempts")
            message = "口令不对，请再试一次"
            status = 401
        body = ('<section class="login"><h2>管理员登录</h2><p>%s</p>'
                '<form method="post"><label>管理口令<input type="password" name="password" required '
                'autocomplete="current-password"></label><button class="primary" type="submit">登录</button></form></section>'
                ) % e(message)
        return self._page("登录", body, status)

    def _require(self, req):
        if not self._authorised(req):
            return self._redirect("/admin/login")
        return None

    def _logout(self, req):
        self._only(req, "POST")
        self._check_nonce(self._form(req))
        cookie = "%s=; Path=/admin; Max-Age=0; HttpOnly; SameSite=Strict" % SESSION_COOKIE
        if self.app._cookie_secure(req):
            cookie += "; Secure"
        return self._redirect("/admin/login", [("Set-Cookie", cookie)])

    # -- routing -------------------------------------------------------------
    def handle(self, req, path):
        if path == "/admin/login":
            return self._login(req)
        if path in ("/admin", "/admin/"):
            return self._redirect("/admin/gallery" if self._authorised(req) else "/admin/login")
        denied = self._require(req)
        if denied is not None:
            return denied
        if path == "/admin/logout":
            return self._logout(req)
        if path == "/admin/gallery":
            self._only(req, "GET")
            return self.gallery(req)
        if path == "/admin/links":
            return self.links(req)
        if path == "/admin/submissions":
            self._only(req, "GET")
            return self.submissions()
        if path == "/admin/compare":
            return self.compare(req)
        if path == "/admin/compare-image":
            self._only(req, "GET")
            return self.compare_image(req)
        if path == "/admin/compare-export":
            self._only(req, "POST")
            return self.compare_export(req)
        raise self.HttpError(404, "not_found", "not found")

    # -- gallery -------------------------------------------------------------
    @staticmethod
    def _img(key, alt, cls="thumb"):
        return '<img class="%s" src="/img/%s" loading="lazy" decoding="async" alt="%s">' % (cls, e(key), e(alt))

    def gallery(self, req):
        cat, _ = self.app.catalog()
        q = req.arg("q").strip().lower()
        styles = []
        for style in cat.styles:
            haystack = " ".join([style["code"], style["name"], style.get("category", ""), style.get("group", ""),
                                 " ".join(style.get("tags", [])), " ".join(style.get("aka", []))]
                                + [c["name"] for c in style["colours"]]
                                + [z["sku"] for c in style["colours"] for z in c["sizes"]]
                                + list(style.get("sku_codes", []))).lower()
            if q and q not in haystack:
                continue
            colours = []
            for colour in style["colours"]:
                codes = "、".join(z["sku"] for z in colour["sizes"])
                colours.append('<div class="colour">%s<p><b>%s</b> · <code>%s</code> '
                               '<button type="button" data-copy="%s">复制编码</button></p></div>' % (
                    self._img(colour["image"], style["name"] + " " + colour["name"]),
                    e(colour["name"]), e(codes), e(codes)))
            extra = "".join(self._img(key, style["name"]) for key in style.get("images", []))
            meta = " · ".join([style.get("category") or "其他", style.get("group") or "未分组",
                               "/".join(style.get("shops") or ["dy", "xhs"]),
                               TIERS.get(style.get("tier_min", 0), "C档") + "及以上"])
            styles.append('<details class="style"><summary><b>%s</b> %s <small>%s</small></summary>'
                          '<p>%s</p><div class="colours">%s%s</div></details>' % (
                e(style["code"]), e(style["name"]), e(meta), e(style.get("desc", "")), "".join(colours), extra))
        body = ('<form class="toolbar" method="get"><input type="search" name="q" value="%s" '
                'placeholder="编码 / 名称 / 帽型 / 颜色"><button type="submit">搜索</button></form>'
                '<p>%d 款</p><section>%s</section>') % (e(q), len(styles), "".join(styles))
        return self._page("全店图库", body)

    # -- links ---------------------------------------------------------------
    @staticmethod
    def _int(form, key, default):
        raw = (form.get(key) or [str(default)])[0]
        try:
            return int(raw)
        except (TypeError, ValueError):
            return default

    def links(self, req):
        made = None
        if req.method == "POST":
            form = self._form(req)
            self._check_nonce(form)
            action = (form.get("action") or [""])[0]
            if action == "create":
                tier = self._int(form, "tier_level", 0)
                max_items = self._int(form, "max_items", 3)
                groups = [g.strip() for g in (form.get("visible_groups") or [""])[0].replace("，", ",").split(",") if g.strip()]
                made = self.app.make_link(req, {
                    "ref": (form.get("ref") or [""])[0], "kind": "personal", "max_items": max_items,
                    "expires_days": self._int(form, "expires_days", 14),
                    "ask_account": (form.get("ask_account") or [""])[0] == "1",
                    "platform": (form.get("platform") or ["dy"])[0], "tier_level": tier,
                    "tier_label": (form.get("tier_label") or [""])[0], "visible_groups": groups,
                })
            elif action == "revoke":
                link_id = self._int(form, "link_id", 0)
                if not self.store.revoke_link(link_id):
                    raise self.HttpError(404, "not_found", "no such link")
            else:
                raise self.HttpError(400, "bad_request", "unknown action")
        created = ""
        if made:
            words = "老师您好～这是您的专属选款链接，请挑喜欢的款式和颜色，再留下收货信息：\n" + made["url"]
            created = ('<section class="created"><h2>新链接</h2><p><a href="%s">%s</a></p>'
                       '<textarea readonly rows="4">%s</textarea><button type="button" data-copy="%s">复制话术</button></section>'
                       ) % (e(made["url"]), e(made["url"]), e(words), e(words))
        rows = []
        for link in reversed(self.store.list_links("main")):
            state = "已作废" if link["revoked_at"] is not None else (link.get("sub_state") or "未使用")
            revoke = "" if link["revoked_at"] is not None else (
                '<form method="post" class="inline">%s<input type="hidden" name="action" value="revoke">'
                '<input type="hidden" name="link_id" value="%d"><button type="submit">作废</button></form>'
                % (self._nonce(), link["id"]))
            most = "不限" if link["max_items"] >= UNLIMITED_ITEMS else "%d 顶" % link["max_items"]
            rows.append('<tr><td>#%d</td><td>%s</td><td>%s / %s</td><td>%s</td><td>%s</td><td>%s</td></tr>' % (
                link["id"], e(link["ref"]), e(PLATFORMS.get(link.get("platform", "dy"), "抖音")),
                e(link.get("tier_label") or TIERS.get(link.get("tier_level", 0), "C档")),
                most, e(state), revoke))
        body = created + ('<section><h2>生成专属链接</h2><form method="post" class="grid">%s'
            '<input type="hidden" name="action" value="create">'
            '<label>达人备注<input name="ref" required maxlength="64" value="deal:demo"></label>'
            '<label>平台<select name="platform"><option value="dy">抖音</option><option value="xhs">小红书</option></select></label>'
            '<label>档位<select name="tier_level"><option value="0">C档</option><option value="1">B档</option>'
            '<option value="2">A档</option><option value="3">专场</option></select></label>'
            '<label>顶数（%d = 不限）<input type="number" name="max_items" min="1" max="%d" value="5"></label>'
            '<span class="presets">快捷：<button type="button" data-max-preset="5" data-tier-preset="0">C档 5顶</button>'
            '<button type="button" data-max-preset="14" data-tier-preset="1">B档 14顶</button>'
            '<button type="button" data-max-preset="%d" data-tier-preset="2">A档 不限</button></span>'
            '<label>内部档位备注<input name="tier_label" maxlength="40" placeholder="例如：C档·3顶"></label>'
            '<label>可见分组（逗号分隔，可空）<input name="visible_groups" placeholder="主推货盘,上新"></label>'
            '<label>有效天数<input type="number" name="expires_days" min="1" max="90" value="14"></label>'
            '<label class="check"><input type="checkbox" name="ask_account" value="1">询问平台账号</label>'
            '<button class="primary" type="submit">生成链接</button></form></section>'
            '<section><h2>最近链接</h2><table><thead><tr><th>编号</th><th>备注</th><th>平台/档位</th>'
            '<th>顶数</th><th>状态</th><th>操作</th></tr></thead><tbody>%s</tbody></table></section>'
            '<form method="post" action="/admin/logout">%s<button type="submit">退出登录</button></form>'
        ) % (self._nonce(), UNLIMITED_ITEMS, MAX_LINK_ITEMS, UNLIMITED_ITEMS, "".join(rows), self._nonce())
        return self._page("专属链接", body)

    # -- submissions ---------------------------------------------------------
    def submissions(self):
        rows = []
        for sub in self.store.recent_submissions("main", 100):
            state = {"new": "待助手拉取", "taken": "已拉取", "acked": "已建单确认"}.get(sub["state"], sub["state"])
            items = "；".join("%s（%s）" % (it["style_name"], it["sku"]) for it in sub["items"])
            thumbs = "".join(self._img(it["image"], it["style_name"]) for it in sub["items"])
            rows.append('<article class="submission"><h2>#%d · %s · %s</h2><p>%s</p><p>%s</p><p>%s</p>%s</article>' % (
                sub["id"], e(PLATFORMS.get(sub.get("platform", "dy"), "抖音")), e(state),
                e(receiver_line(sub["receiver"])), e(items), e(sub["ref"]), thumbs))
        return self._page("提交记录", '<section>%s</section>' % ("".join(rows) or "还没有提交"))

    # -- visual comparison ---------------------------------------------------
    def _visual_cache(self):
        try:
            return json.loads(self.store.meta("visual_index") or "{}")
        except ValueError:
            return {}

    def _save_upload(self, data, mime):
        now = time.monotonic()
        self._uploads = {k: v for k, v in self._uploads.items() if now - v[2] < 3600}
        key = secrets.token_urlsafe(12)
        self._uploads[key] = (mime, data, now)
        if len(self._uploads) > 4:
            self._uploads.pop(next(iter(self._uploads)))
        return key

    def compare_image(self, req):
        found = self._uploads.get(req.arg("id"))
        if found is None:
            raise self.HttpError(404, "not_found", "not found")
        return self.Response(200, found[1], found[0])

    def _multipart(self, req):
        ctype = req.environ.get("CONTENT_TYPE", "")
        match = re.search(r"boundary=(?:\"([^\"]+)\"|([^;]+))", ctype, re.I)
        if not ctype.lower().startswith("multipart/form-data") or not match:
            raise self.HttpError(400, "bad_request", "multipart form expected")
        boundary = (match.group(1) or match.group(2)).encode("ascii", "strict")
        data = req.read_body(MAX_COMPARE_BYTES + 1024 * 1024)
        fields, files = {}, {}
        for part in data.split(b"--" + boundary):
            if not part.startswith(b"\r\n"):
                continue
            head, sep, content = part[2:].partition(b"\r\n\r\n")
            if not sep:
                continue
            content = content[:-2] if content.endswith(b"\r\n") else content
            lines = head.decode("utf-8", "replace").split("\r\n")
            disposition = next((x for x in lines if x.lower().startswith("content-disposition:")), "")
            name = re.search(r'\bname="([^"]+)"', disposition)
            filename = re.search(r'\bfilename="([^"]*)"', disposition)
            if name and filename:
                files[name.group(1)] = (filename.group(1), content)
            elif name:
                fields.setdefault(name.group(1), []).append(content.decode("utf-8", "replace"))
        return fields, files

    def _compare_form(self, upload_id="", rows=(), codes=""):
        cards = []
        for row in rows:
            score = "" if row.get("score") is None else "%.1f%%" % (100 * row["score"])
            cards.append('<article class="candidate"><div class="pair">%s%s</div><h2>%s · %s</h2>'
                         '<p>%s · %s</p><p><code>%s</code> <button type="button" data-copy="%s">复制编码</button></p></article>' % (
                '<img src="/admin/compare-image?id=%s" alt="上传图">' % e(upload_id), self._img(row["image"], row["name"]),
                e(row["name"]), e(row["colour"]), e(row["code"]), e(score), e("/".join(row["skus"])),
                e("/".join(row["skus"]))))
        return ('<section><h2>上传帽子图</h2><form method="post" enctype="multipart/form-data">%s'
                '<input type="hidden" name="action" value="match"><input type="file" name="photo" '
                'accept=".jpg,.jpeg,.png,.webp" required><label>手工指定（可选，CODE:颜色，空格分隔）'
                '<input name="codes" value="%s" placeholder="T1001:黑色"></label>'
                '<button class="primary" type="submit">开始对比</button></form></section>'
                '<section>%s</section>%s') % (
            self._nonce(), e(codes), "".join(cards),
            ('<form method="post" action="/admin/compare-export">%s'
             '<input type="hidden" name="upload_id" value="%s">%s'
             '<button type="submit">导出对比 PNG</button></form>'
             % (self._nonce(), e(upload_id),
                "".join('<input type="hidden" name="codes" value="%s">' % e(r["code"] + ":" + r["colour"]) for r in rows))
            ) if rows and upload_id else "")

    def compare(self, req):
        if req.method == "GET":
            return self._page("图库对比", self._compare_form())
        self._only(req, "POST")
        fields, files = self._multipart(req)
        self._check_nonce(fields)
        if (fields.get("action") or [""])[0] != "match":
            raise self.HttpError(400, "bad_request", "unknown action")
        photo = files.get("photo")
        if photo is None or not photo[1]:
            raise self.HttpError(400, "bad_image", "choose a picture")
        sniffed = sniff_image(photo[1])
        if sniffed is None:
            raise self.HttpError(400, "bad_image", "only JPEG, PNG or WebP")
        upload_id = self._save_upload(photo[1], sniffed[0])
        cat, _ = self.app.catalog()
        codes = re.split(r"[\s,，、]+", (fields.get("codes") or [""])[0].strip())
        codes = [c for c in codes if c]
        try:
            if codes:
                rows = visual.manual_candidates(codes, cat.styles)
            else:
                rows = visual.top_matches(photo[1], cat.styles, self._visual_cache(), self.store.get_image, 8)
        except (ValueError, OSError) as exc:
            raise self.HttpError(400, "bad_image", str(exc)[:100])
        return self._page("图库对比", self._compare_form(upload_id, rows, " ".join(codes)))

    def compare_export(self, req):
        form = self._form(req)
        self._check_nonce(form)
        found = self._uploads.get((form.get("upload_id") or [""])[0])
        if found is None:
            raise self.HttpError(404, "not_found", "upload expired")
        cat, _ = self.app.catalog()
        try:
            rows = visual.manual_candidates([c for c in form.get("codes", []) if c], cat.styles)
        except ValueError as exc:
            raise self.HttpError(400, "bad_request", str(exc))
        data = visual.comparison_png(found[1], rows, self.store.get_image)
        return self.Response(200, data, "image/png", headers=[("Content-Disposition", 'attachment; filename="compare.png"')])

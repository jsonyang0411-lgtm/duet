"""Anonymous HTTPS reader. Chromium never goes online or handles credentials.

The only network transport is a pinned, certificate-verified GET. Playwright's
Chromium request interception fulfills from bytes or aborts, never continues.
No redirects, site JS, downloads, cookies, proxy, remote CDP or existing profile.
"""
from __future__ import annotations

import base64
import http.client
import ipaddress
import json
import re
import socket
import ssl
import sys
from contextlib import closing
from urllib.parse import urlsplit

ACTIONS = ("open_url", "scroll", "extract_text", "extract_tables", "screenshot")
DOMAIN = re.compile(r"(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}", re.ASCII)
# Read surfaces only. A GET to an arbitrary API on an otherwise trusted host is not a read grant.
PAGE = re.compile(r"/(?:sheets|docx?|wiki|base|sheet|document|explore|product|goods|item|"
                  r"product/detail|goods/detail|shop/product/detail)/[a-zA-Z0-9_-]{1,128}/?")
IMAGE = re.compile(r"/(?:(?:img|images?|static|assets|media|imgextra|bao/uploaded|upload)/"
                   r"(?:[a-zA-Z0-9_-]+/)*)?[a-zA-Z0-9_.-]+\.(?:jpe?g|png|webp|gif)", re.I)
MIME = {"image/jpeg", "image/png", "image/webp", "image/gif"}
CSP = ("default-src 'none'; script-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'; "
       "frame-src 'none'; object-src 'none'; style-src 'unsafe-inline'; img-src https:; sandbox")
MAX_DOC = 2 * 1024 * 1024
MAX_PICTURE = 3 * 1024 * 1024
REFUSED = "网址未获准。只接受白名单内的 HTTPS 文档、笔记或商品详情直链。"


class Blocked(Exception):
    pass


def target(url, domains, image=False):
    if not isinstance(url, str) or len(url) > 2048 or not re.fullmatch(r"https://[!-~]+", url) or "\\" in url:
        raise Blocked(REFUSED)
    parts = urlsplit(url)
    host = parts.netloc.lower()
    if (not DOMAIN.fullmatch(host) or len(host) > 253 or host not in domains
            or host.endswith((".local", ".localhost", ".lan", ".internal", ".home", ".arpa"))):
        raise Blocked(REFUSED)
    path = parts.path
    if re.search(r"/(?:edit|update|publish|create|save|delete|remove|submit|logout|write)(?:[./]|$)", path, re.I):
        raise Blocked(REFUSED)
    if image:
        if not IMAGE.fullmatch(path) or ".." in path or parts.query:
            raise Blocked(REFUSED)
        return host, path
    # Strip advertising parameters. Never forward free text, tokens or instructions.
    query = {}
    for pair in parts.query.split("&"):
        key, _, value = pair.partition("=")
        if key in ("id", "skuId", "product_id", "sheet", "tab", "table", "view"):
            if key in query or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", value):
                raise Blocked(REFUSED)
            query[key] = value
        elif key and not re.fullmatch(r"spm|from|share_source|utm_[a-z]+", key):
            raise Blocked(REFUSED)
    if path in ("/item.htm", "/detail.htm", "/product/detail", "/goods/detail", "/shop/product/detail"):
        if not (query.get("id", "").isdigit() or query.get("product_id", "").isdigit()):
            raise Blocked(REFUSED)
    elif not PAGE.fullmatch(path):
        raise Blocked(REFUSED)
    return host, path + ("?" + "&".join(k + "=" + v for k, v in query.items()) if query else "")


def resolve(host):
    # Refuse mixed answers too. The validated sockaddr goes straight to connect().
    answers = socket.getaddrinfo(host + ".", 443, type=socket.SOCK_STREAM)
    for family, _, _, _, addr in answers:
        ip = ipaddress.ip_address(addr[0])
        if (not ip.is_global or ip.is_multicast or ip.is_reserved or ip.is_link_local
                or ip.is_loopback or ip.is_unspecified or ip.is_private
                or family not in (socket.AF_INET, socket.AF_INET6)
                or (ip.version == 6 and (ip not in ipaddress.ip_network("2000::/3") or ip.sixtofour
                                         or ip in ipaddress.ip_network("2001::/23")))):
            raise Blocked("域名指向非公网地址，已拒绝。")
    if not answers:
        raise Blocked("无法解析域名。")
    return answers[0][0], answers[0][4]


def fetch(url, domains, image=False):
    host, path = target(url, domains, image)
    family, addr = resolve(host)
    context = ssl.create_default_context()
    with socket.socket(family, socket.SOCK_STREAM) as sock:
        sock.settimeout(5)
        sock.connect(addr)
        with context.wrap_socket(sock, server_hostname=host) as tls:
            with closing(http.client.HTTPSConnection(host, timeout=5, context=context)) as conn:
                conn.sock = tls
                conn.auto_open = False
                conn.request("GET", path, headers={"Accept-Encoding": "identity", "Connection": "close",
                                                   "Accept": "image/*" if image else "text/html"})
                with conn.getresponse() as reply:
                    mime = reply.headers.get_content_type()
                    if (reply.status != 200 or reply.getheader("Content-Encoding", "identity").lower() != "identity"
                            or reply.getheader("Content-Disposition") or mime not in (MIME if image else {"text/html"})):
                        raise Blocked("页面要求跳转、登录或返回了不支持的格式，未核实。")
                    expected = reply.length
                    data = reply.read(MAX_DOC + 1)
                    if expected is not None and len(data) != expected:
                        raise Blocked("页面超限或未读取完整，未核实。")
                    if not data or len(data) > MAX_DOC:
                        raise Blocked("页面为空或超过 2 MiB。")
                    if not image:
                        charset = reply.headers.get_content_charset() or "utf-8"
                        if charset not in ("utf-8", "gbk", "gb2312", "gb18030"):
                            raise Blocked("不支持此页面编码。")
                        data = data.decode(charset).encode("utf-8")
                    return mime, data


def render(url, domains, html, action, offset):
    from playwright.sync_api import sync_playwright

    remaining = 6
    loaded = 0
    served = False

    def intercept(route):
        nonlocal served, remaining, loaded
        req = route.request
        if req.method == "GET" and req.post_data is None:
            if not served and req.resource_type == "document" and req.url == url:
                served = True
                return route.fulfill(status=200, headers={"Content-Type": "text/html; charset=utf-8",
                    "Content-Security-Policy": CSP, "X-DNS-Prefetch-Control": "off", "Referrer-Policy": "no-referrer"},
                    body=html)
            if served and remaining and req.resource_type == "image" and action in ("scroll", "screenshot"):
                remaining -= 1
                try:
                    mime, data = fetch(req.url, domains, image=True)
                except (Blocked, OSError, ValueError, http.client.HTTPException):
                    return route.abort()
                loaded += 1
                return route.fulfill(status=200, content_type=mime, body=data)
        return route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(chromium_sandbox=True, args=["--host-resolver-rules=MAP * ~NOTFOUND",
            "--disable-background-networking", "--disable-quic", "--disable-extensions", "--disable-sync"])
        try:
            ctx = browser.new_context(java_script_enabled=False, service_workers="block", accept_downloads=False,
                                      offline=True, viewport={"width": 1280, "height": 900})
            ctx.route("**/*", intercept)
            page = ctx.new_page()
            page.set_default_timeout(10000)
            page.goto(url, wait_until="load")
            if not served or page.url != url:
                raise Blocked("页面未打开或尝试跳转，未核实。")
            # Only fixed host-side queries. No page or model text interpolated as script.
            if action == "extract_tables":
                text = page.evaluate("""() => {
                    let text = '';
                    for (const t of document.querySelectorAll('table')) {
                        if (!t.getClientRects().length) continue;
                        for (const row of t.rows) {
                            if (!row.getClientRects().length) continue;
                            for (const c of row.cells) {
                                if (c.getClientRects().length) text += c.innerText + '\\t';
                                if (text.length > 12000) return text.slice(0,12001);
                            }
                            text += '\\n';
                        }
                        text += '\\n';
                    }
                    return text;
                }""")
            else:
                text = page.evaluate("() => document.body.innerText.slice(0,12001)")
            if not text.strip() and not loaded:
                raise Blocked("没有读到可见文字或表格，可能需要登录或动态加载，未核实。")
            info = "仅公开静态页面，登录态、动态价格和上下架状态须另核实。"
            result = {"text": info + "\n" + text[:12000] + ("（已截断）" if len(text) > 12000 else "")}
            if action in ("scroll", "screenshot"):
                top = page.evaluate("y => { window.scrollTo(0,y); return window.scrollY }", offset)
                pic = page.screenshot(type="png")
                if len(pic) > MAX_PICTURE:
                    raise Blocked("截图超过 3 MiB。")
                result["png"] = base64.b64encode(pic).decode("ascii")
                result["text"] += f"\n截图起点 {top}px，载入 {loaded} 个图片资源，缺图不作判断。"
            return result
        finally:
            browser.close()


def read(request):
    if set(request) != {"url", "action", "offset", "domains"}:
        raise Blocked(REFUSED)
    action, offset, domains = request["action"], request["offset"], request["domains"]
    if (action not in ACTIONS or type(offset) is not int or not 0 <= offset <= 50000
            or not isinstance(domains, list) or (offset and action not in ("scroll", "screenshot"))):
        raise Blocked("只支持只读动作及指定截图位置。")
    host, path = target(request["url"], domains)
    url = "https://" + host + path
    _, html = fetch(url, domains)
    return render(url, domains, html, action, offset)


if __name__ == "__main__":
    try:
        result = read(json.loads(sys.stdin.buffer.read(32768)))
    except Blocked as exc:
        result = {"error": True, "text": str(exc)}
    except ImportError:
        result = {"error": True, "text": "未安装 Playwright，请检查只读浏览器环境。"}
    except Exception:
        result = {"error": True, "text": "未能读取页面，请核对网络、直链和 Playwright Chromium 环境。"}
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode("utf-8"))

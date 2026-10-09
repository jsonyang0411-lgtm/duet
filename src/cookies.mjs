// Cookies for the HTTP transport: which ones a browser would attach to a URL, and what a server's Set-Cookie changes.
//
// Pure functions and an in-memory jar. Nothing here reads a disk, a browser or the network, and nothing prints a
// value: a cookie's value is a credential and leaves this module only inside a Cookie request header.
//
// Matching follows RFC 6265: a host-only cookie goes to exactly its host; a domain cookie goes to that domain and
// its subdomains, never to a look-alike ("notjinritemai.com" is not a subdomain of "jinritemai.com"); a Secure
// cookie goes over https only; the path must be the request path or a directory above it.

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

function isIpHost(host) {
    return IPV4.test(host) || host.includes(':');
}

/** A cookie in the shape the session file keeps. `expires` is epoch seconds, null for a session cookie. */
export function cookieRecord({ name, value, domain, path = '/', hostOnly, secure = false, httpOnly = false, sameSite = null, expires = null }) {
    const d = String(domain).toLowerCase();
    return {
        name: String(name),
        value: String(value),
        domain: d.replace(/^\./, ''),
        path: typeof path === 'string' && path.startsWith('/') ? path : '/',
        hostOnly: hostOnly ?? !d.startsWith('.'),
        secure: Boolean(secure),
        httpOnly: Boolean(httpOnly),
        sameSite: sameSite ?? null,
        expires: typeof expires === 'number' && Number.isFinite(expires) && expires > 0 ? expires : null,
    };
}

/** Does this cookie apply to `host`? Never by substring: a look-alike domain does not match. */
export function domainMatches(host, cookie) {
    const h = String(host).toLowerCase();
    const d = cookie.domain;
    if (cookie.hostOnly || isIpHost(h)) return h === d;
    return h === d || h.endsWith(`.${d}`);
}

/** RFC 6265 §5.1.4 path-match. */
export function pathMatches(requestPath, cookiePath) {
    if (requestPath === cookiePath) return true;
    if (!requestPath.startsWith(cookiePath)) return false;
    return cookiePath.endsWith('/') || requestPath[cookiePath.length] === '/';
}

export function isExpired(cookie, nowSeconds) {
    return cookie.expires !== null && cookie.expires <= nowSeconds;
}

/** RFC 6265 §5.1.4 default-path: the request path up to, not including, its last "/". */
function defaultPath(pathname) {
    if (!pathname || !pathname.startsWith('/')) return '/';
    const i = pathname.lastIndexOf('/');
    return i <= 0 ? '/' : pathname.slice(0, i);
}

/**
 * One Set-Cookie header value, as received from `requestUrl`. Returns { cookie } (which may already be expired: that
 * is how a server deletes a cookie) or { rejected: reason } for a cookie a browser would not have stored.
 */
export function parseSetCookie(line, requestUrl, nowSeconds) {
    const url = new URL(requestUrl);
    const parts = String(line).split(';');
    const pair = parts.shift();
    const eq = pair.indexOf('=');
    if (eq < 0) return { rejected: 'no name=value pair' };
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name) return { rejected: 'empty name' };

    let domain = null;
    let path = null;
    let expires = null;
    let maxAge = null;
    let secure = false;
    let httpOnly = false;
    let sameSite = null;
    for (const raw of parts) {
        const at = raw.indexOf('=');
        const key = (at < 0 ? raw : raw.slice(0, at)).trim().toLowerCase();
        const val = at < 0 ? '' : raw.slice(at + 1).trim();
        if (key === 'domain') {
            const d = val.toLowerCase().replace(/^\./, '');
            if (d) domain = d;
        } else if (key === 'path') {
            if (val.startsWith('/')) path = val;
        } else if (key === 'expires') {
            const t = Date.parse(val);
            if (!Number.isNaN(t)) expires = t / 1000;
        } else if (key === 'max-age') {
            // A browser ignores a Max-Age that is not a whole number and keeps the cookie.
            if (/^-?\d+$/.test(val)) maxAge = Number(val);
        } else if (key === 'secure') {
            secure = true;
        } else if (key === 'httponly') {
            httpOnly = true;
        } else if (key === 'samesite') {
            sameSite = val || null;
        }
    }

    const host = url.hostname.toLowerCase();
    let hostOnly = true;
    if (domain !== null) {
        if (isIpHost(host)) {
            if (domain !== host) return { rejected: 'Domain on an IP host' };
        } else {
            // No public-suffix list here: a single label ("com") is refused, and the domain must cover the host.
            if (!domain.includes('.') && domain !== host) return { rejected: 'Domain is a single label' };
            if (host !== domain && !host.endsWith(`.${domain}`)) return { rejected: 'Domain does not cover the host' };
            hostOnly = false;
        }
    }
    if (secure && url.protocol !== 'https:') return { rejected: 'Secure cookie set over plain http' };
    if (name.startsWith('__Secure-') && !secure) return { rejected: '__Secure- prefix without Secure' };
    if (name.startsWith('__Host-') && (!secure || !hostOnly || (path !== null && path !== '/'))) {
        return { rejected: '__Host- prefix without Secure, Path=/ and no Domain' };
    }

    // Max-Age wins over Expires (RFC 6265 §5.3).
    const until = maxAge !== null ? nowSeconds + maxAge : expires;
    return {
        cookie: {
            name, value, domain: domain ?? host, path: path ?? defaultPath(url.pathname),
            hostOnly, secure, httpOnly, sameSite,
            // At or before now is a deletion; keep the instant so the caller can tell it from a session cookie.
            expires: until === null ? null : (until > 0 ? until : 1),
        },
    };
}

export class CookieJar {
    #cookies = [];
    #now;
    #seq = 0;

    /** @param {object[]} cookies cookie records (see cookieRecord); expired ones are dropped */
    constructor(cookies = [], { now = () => Date.now() } = {}) {
        this.#now = now;
        for (const c of cookies) this.#put(cookieRecord(c));
    }

    #seconds() {
        return this.#now() / 1000;
    }

    #put(cookie) {
        const same = (o) => o.name === cookie.name && o.domain === cookie.domain && o.path === cookie.path;
        const at = this.#cookies.findIndex(same);
        const entry = { ...cookie, seq: at >= 0 ? this.#cookies[at].seq : this.#seq++ };
        if (isExpired(cookie, this.#seconds())) {
            if (at >= 0) this.#cookies.splice(at, 1);
            return 'deleted';
        }
        if (at >= 0) this.#cookies[at] = entry;
        else this.#cookies.push(entry);
        return 'stored';
    }

    get size() {
        return this.#cookies.length;
    }

    /** The cookies a browser would attach to this URL: most specific path first, then oldest first. */
    matching(url) {
        const u = new URL(url);
        const now = this.#seconds();
        return this.#cookies
            .filter((c) => !isExpired(c, now)
                && domainMatches(u.hostname, c)
                && pathMatches(u.pathname || '/', c.path)
                && (!c.secure || u.protocol === 'https:'))
            .sort((a, b) => b.path.length - a.path.length || a.seq - b.seq);
    }

    /** The Cookie request header for a URL, or null when no cookie applies. */
    header(url) {
        const list = this.matching(url);
        return list.length ? list.map((c) => `${c.name}=${c.value}`).join('; ') : null;
    }

    /** Names only (never values) of the cookies that apply to a URL. */
    namesFor(url) {
        return this.matching(url).map((c) => c.name);
    }

    /** Apply the Set-Cookie headers of an answer received from `url`. Returns counts only. */
    store(setCookieLines, url) {
        const out = { stored: 0, deleted: 0, rejected: 0 };
        for (const line of setCookieLines ?? []) {
            const parsed = parseSetCookie(line, url, this.#seconds());
            if (parsed.rejected) {
                out.rejected += 1;
                continue;
            }
            out[this.#put(parsed.cookie)] += 1;
        }
        return out;
    }
}

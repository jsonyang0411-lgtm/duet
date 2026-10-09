// Fetching the file a download link names — the one place besides the transports that reaches the network, and only for a GET of a file link.
//
// HOW THE PAGE DOWNLOADS (the 千川 front-end code, public bundles, grade B; every download button of the data pages and of the 下载任务 page ends the same way): it takes the
// link the platform gave (the `downloadUrl` of get_download_url, or of the row of the task list), turns a leading "http://" into "https://", puts it into an <a href> and
// clicks it — tools index~104.1043921f.js @99492 (the helper `F`) @99775 (the poll) @100595 (SUCCESS → F), index~18.3512cbb6.js @18479 (the row button of the 下载任务 page: the
// ROW'S own link, sanitised of script URLs by module 60033, index~84 @56375, which looks at no host) @19293 (the click), uni-pmc index~165.a32c4fb8.js @95788 / @96653 with its
// helper in index~163.32738629.js @102307, index~144.5409ecb1.js @20039, index~8.3b83b912.js @43043. The BROWSER then navigates to the link: the page sends no XHR, no header
// of its own, no signature, and adds nothing to the link. What the link needs beyond itself — cookies of the file host, a Referer — is not in the code; and the code names no
// host for a generated file (the link is used as given), so the host check below is this tool's, not the page's.

// WHAT THIS DOES. It makes that navigation from this process: one GET, no cookie, no credential, no header that carries an identity, redirects followed by hand (at most
// four), and every address — the link, each redirect — must pass the same checks before a byte is requested:
//   scheme   https (a link that starts with http:// is upgraded, as the page does; a redirect to http:// is refused); no user name or password in it; port 443 only
//   host     a DNS name, never an IP address, whose registrable suffix is on the list (FILE_HOST_SUFFIXES by default; the operator's own list replaces it)
// and the answer must be a 200 whose size is within the ceiling (declared and counted), whose body arrives whole (a short body is refused), and whose content is a report:
// content type and magic bytes are both looked at (verifyContent). A redirect to a login page, a wall (429, the verification headers), an error status, an HTML or JSON page, an
// empty body, a truncated archive: each is a distinct failure with its own [CODE], and none of them saves anything.
//
// THE LINK IS A CREDENTIAL. Nothing here prints it, stores it or lets it into an error: messages name the HOST only (a host is the same for every account), the request ledger
// (DY_REQUEST_LOG) gets a line with the host and no path or query, and a failure inside fetch is reduced to its error code before it is reported.

import net from 'node:net';
import { DyError, riskStop, usageError } from './errors.mjs';
import { DEFAULT_USER_AGENT } from './http-transport.mjs';
import { requestLedger } from './ledger.mjs';
import { riskSignal } from './risk.mjs';
import { isLoginUrl } from './sites.mjs';
import { CSV_DELIMITERS, decodeText } from './csv-reader.mjs';
import { sniff } from './table-file.mjs';
import { openWorkbook, isOfficePackage } from './xlsx-reader.mjs';
import { openZip } from './zip-reader.mjs';

/**
 * The registrable domains a file link may point into when the operator names none: the families the 千川 front-end code itself names as hosts — the platform's own
 * (jinritemai.com, oceanengine.com, byteadverts.com) and the object-storage / CDN families that serve its stored files and images (byteimg.com, ibytedtos.com, bytescm.com,
 * bytetos.com). A host matches when it IS the suffix or ends with ".<suffix>". The code names NO host for a generated file, and no real link has been seen: the first real run
 * says which host it was (the result names it), and `--download-host` then narrows the list to that one.
 */
export const FILE_HOST_SUFFIXES = Object.freeze(['jinritemai.com', 'oceanengine.com', 'byteadverts.com', 'byteimg.com', 'ibytedtos.com', 'bytescm.com', 'bytetos.com']);

const MiB = 1024 * 1024;
export const DOWNLOAD_LIMITS = Object.freeze({
    /** The size of a file when the caller names none, and the most it may name. */
    defaultMaxBytes: 128 * MiB,
    hardMaxBytes: 1024 * MiB,
    defaultTimeoutMs: 120_000,
    hardTimeoutMs: 600_000,
    maxRedirects: 4,
    maxLinkChars: 4096,
});

/** Suffixes that are public suffixes, not owners: refusing them keeps "--download-host com.cn" from allowing every .com.cn host. (A short list, not the public suffix list.) */
const PUBLIC_SUFFIXES = new Set(['com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn', 'co.uk', 'org.uk', 'ac.uk', 'com.hk', 'com.tw', 'co.jp', 'com.au', 'co.kr', 'com.sg', 'co.in']);
const DNS_NAME = /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

const failure = (code, message, hint = '') => new DyError(code, message, { hint });

/**
 * The `--download-host` list: comma-separated DNS suffixes (example.com allows example.com and every subdomain). A usage error (exit 2) for anything else — a URL, a port, a
 * wildcard, an IP address, a single label, a public suffix, more than 20 entries.
 */
export function parseHostList(text) {
    const names = String(text).split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (names.length === 0) throw usageError('--download-host needs at least one DNS name');
    if (names.length > 20) throw usageError('--download-host lists more than 20 names');
    for (const name of names) {
        if (!DNS_NAME.test(name) || net.isIP(name) !== 0) throw usageError('--download-host takes DNS names such as example.com — not URLs, ports, wildcards or IP addresses');
        if (PUBLIC_SUFFIXES.has(name)) throw usageError(`--download-host ${name} is a public suffix, not one owner's domain: it would allow every host under it`);
    }
    return [...new Set(names)];
}

/** Whether a host name is one of the suffixes or below one. */
export const hostAllowed = (hostname, suffixes) => suffixes.some((s) => hostname === s || hostname.endsWith(`.${s}`));

/**
 * Check one address; throws DOWNLOAD_* errors that name the host only. `first` is the link as the platform gave it: only that one may start with http:// (upgraded as the
 * page does); a redirect may not.
 * @returns {{ url: URL, upgraded: boolean }}
 */
export function checkAddress(address, suffixes, { first = false } = {}) {
    let text = String(address);
    if (text.length > DOWNLOAD_LIMITS.maxLinkChars) throw failure('DOWNLOAD_LINK_INVALID', `the download link is ${text.length} characters long, more than the ${DOWNLOAD_LIMITS.maxLinkChars} this tool follows`);
    let upgraded = false;
    if (first && /^http:\/\//i.test(text)) {
        text = text.replace(/^http:\/\//i, 'https://');
        upgraded = true;
    }
    let url;
    try {
        url = new URL(text);
    } catch {
        throw failure('DOWNLOAD_LINK_INVALID', 'the platform returned a download link that is not a URL');
    }
    if (url.protocol !== 'https:') throw failure('DOWNLOAD_LINK_INVALID', `the download ${first ? 'link' : 'redirect'} uses the scheme ${url.protocol.replace(':', '') || '(none)'}, not https; nothing was requested`);
    if (url.username !== '' || url.password !== '') throw failure('DOWNLOAD_LINK_INVALID', `the download ${first ? 'link' : 'redirect'} to ${url.hostname} carries a user name or password; nothing was requested`);
    if (url.port !== '' && url.port !== '443') throw failure('DOWNLOAD_HOST_NOT_ALLOWED', `the download ${first ? 'link' : 'redirect'} points to ${url.hostname} on port ${url.port}; only the standard https port is used; nothing was requested`);
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(hostname) !== 0) throw failure('DOWNLOAD_HOST_NOT_ALLOWED', `the download ${first ? 'link' : 'redirect'} points to an IP address, not a host name; nothing was requested`);
    if (!hostAllowed(url.hostname, suffixes)) {
        throw failure('DOWNLOAD_HOST_NOT_ALLOWED',
            `the download ${first ? 'link' : 'redirect'} points to ${url.hostname}, which is not on the list of file hosts (${suffixes.join(', ')}); nothing was requested`,
            `If ${url.hostname} is the platform's own file host, name it: --download-host ${url.hostname}. The link itself is not shown: it is a credential.`);
    }
    return { url, upgraded };
}

/**
 * Is this content a report? Looks at the content type the server gave and at the bytes (the bytes decide). Returns { kind: 'xlsx'|'zip'|'xls'|'csv', ... } or throws:
 * DOWNLOAD_EMPTY, DOWNLOAD_NOT_REPORT (an error page: HTML, XML or JSON, by type or by content), DOWNLOAD_FORMAT_UNKNOWN (neither a spreadsheet, an archive nor delimited text),
 * and the FILE_* errors of the archive reader for an archive that is damaged.
 * `xls` is the old binary workbook: it is a report, and the file readers of this tool do not read it.
 */
export function verifyContent(bytes, contentType) {
    if (bytes.length === 0) throw failure('DOWNLOAD_EMPTY', 'the download is empty; nothing was saved');
    const type = String(contentType ?? '').split(';')[0].trim().toLowerCase();
    if (/^(text\/html|application\/xhtml\+xml|application\/json|text\/json|application\/([\w.+-]+\+)?xml|text\/xml|text\/javascript|application\/javascript|text\/css|image\/|audio\/|video\/|font\/|application\/pdf)/.test(type)) {
        throw failure('DOWNLOAD_NOT_REPORT', `the server answered with the content type ${type}, not a report file: it looks like an error page; nothing was saved`);
    }
    const { kind } = sniff(bytes);
    if (kind === 'markup' || kind === 'json') {
        throw failure('DOWNLOAD_NOT_REPORT', `the download is ${kind === 'json' ? 'JSON' : 'an HTML or XML page'}, not a report file (the server called it ${type || 'untyped'}); nothing was saved`);
    }
    if (kind === 'ole') return { kind: 'xls', type };
    if (kind === 'zip') {
        const zip = openZip(bytes);
        if (isOfficePackage(zip)) {
            const workbook = openWorkbook(zip);
            // an Office package that names a main part and holds no worksheet is another document (a Word or PowerPoint file), not a report
            if (workbook.sheets.length === 0) throw failure('DOWNLOAD_NOT_REPORT', 'the download is an Office package with no worksheet in it (another kind of document), not a report file; nothing was saved');
            return { kind: 'xlsx', type, sheets: workbook.sheets.length, entries: zip.entries.length };
        }
        return { kind: 'zip', type, entries: zip.entries.length };
    }
    if (kind === 'text') {
        let text;
        try {
            // (the whole text is decoded, which also proves its encoding; a header line of a wide report can be several KiB, so the look for a delimiter and a line break is over 64 KiB)
            text = decodeText(bytes).text.slice(0, 65536);
        } catch {
            throw failure('DOWNLOAD_FORMAT_UNKNOWN', 'the download is text in no encoding this tool reads (not UTF-8, not GBK); nothing was saved');
        }
        if (CSV_DELIMITERS.some((delimiter) => text.includes(delimiter)) && /[\r\n]/.test(text)) return { kind: 'csv', type };
    }
    throw failure('DOWNLOAD_FORMAT_UNKNOWN', 'the download is not a spreadsheet, an archive, or delimited text (no known file signature); nothing was saved');
}

/** The code of a failure inside fetch or while reading a body — never its message, which can quote the address. */
function codeOf(error) {
    const code = error?.cause?.code ?? error?.cause?.errors?.[0]?.code ?? error?.code;
    return typeof code === 'string' ? code : null;
}

/** The address the request ledger sees: the host as the path, so a line says where the request went and no path or query of the link is ever written. */
const ledgerAddress = (hostname) => `https://file.invalid/${hostname}`;

/**
 * GET the file a link names. Resolves { bytes, host, hops, status, contentType, contentLength, upgraded }.
 * @param {string} link the download link as the platform gave it (never printed)
 * @param {object} p
 * @param {string[]} p.suffixes the file hosts allowed (FILE_HOST_SUFFIXES, or parseHostList's)
 * @param {number} p.maxBytes the most bytes accepted
 * @param {number} p.timeoutMs the whole request, the body included
 * @param {object} p.ctx the command context: ctx.fetch (tests), ctx.env (the request ledger), ctx.command
 * @param {string} [p.referer] the origin of the site, sent as the browser would on the navigation
 * @param {string} [p.site] the site id for the ledger line
 */
export async function downloadFile(link, { suffixes, maxBytes, timeoutMs, ctx, referer, site = 'qianchuan' }) {
    const send = ctx.fetch ?? globalThis.fetch;
    const ledger = requestLedger(ctx.env ?? {}, { command: ctx.command ?? null });
    const signal = AbortSignal.timeout(timeoutMs);
    let { url, upgraded } = checkAddress(link, suffixes, { first: true });
    let hops = 0;
    for (;;) {
        const host = url.hostname;
        const record = (status, answered) => ledger?.({ transport: 'file', site, method: 'GET', url: ledgerAddress(host), status, answered, purpose: 'file-download' });
        let res;
        try {
            res = await send(url.href, {
                method: 'GET', redirect: 'manual', credentials: 'omit', signal,
                headers: { accept: '*/*', 'user-agent': DEFAULT_USER_AGENT, ...(referer ? { referer } : {}) },
            });
        } catch (error) {
            const code = codeOf(error);
            if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
                record(null, false);
                throw failure('DOWNLOAD_TIMEOUT', `the file host ${host} did not answer within ${Math.round(timeoutMs / 1000)} s`, 'Nothing was saved and nothing was retried.');
            }
            // a connection that was never made (the name does not resolve, nothing listens) did not reach the host; anything else may have
            if (!['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code)) record(null, false);
            throw failure('DOWNLOAD_FAILED', `the request to the file host ${host} failed (${code ?? 'network error'}); nothing was saved`);
        }
        record(res.status, true);
        const location = res.headers.get('location');
        const wall = riskSignal({ status: res.status, headerNames: [...res.headers.keys()], redirectTo: location && res.status >= 300 && res.status < 400 ? safeResolve(location, url) : null });
        if (wall) {
            await res.body?.cancel().catch(() => {});
            throw riskStop(`the file host ${host}: ${wall.kind} — ${wall.evidence}`);
        }
        if (res.status >= 300 && res.status < 400) {
            await res.body?.cancel().catch(() => {});
            if (!location) throw failure('DOWNLOAD_REDIRECT', `the file host ${host} answered HTTP ${res.status} with no Location`);
            const next = safeResolve(location, url);
            if (next === null) throw failure('DOWNLOAD_REDIRECT', `the file host ${host} redirected to an address that is not a URL`);
            if (isLoginUrl(next)) {
                throw failure('DOWNLOAD_NEEDS_LOGIN', `the file host ${host} redirected to a login page: this link needs a login, and the fetch sends none (no cookie, no header); nothing was saved`,
                    'The task list can be read again (qianchuan report-download-status); a link that has expired needs qianchuan report-download-regenerate.');
            }
            if (hops >= DOWNLOAD_LIMITS.maxRedirects) throw failure('DOWNLOAD_REDIRECT', `more than ${DOWNLOAD_LIMITS.maxRedirects} redirects from the file host`);
            hops += 1;
            ({ url } = checkAddress(next, suffixes));
            continue;
        }
        if (res.status !== 200) {
            await res.body?.cancel().catch(() => {});
            const gone = res.status === 404 || res.status === 410;
            const denied = res.status === 401 || res.status === 403;
            throw failure('DOWNLOAD_HTTP_STATUS', `the file host ${host} answered HTTP ${res.status}${gone ? ': the file is gone (an expired task?)' : denied ? ': the link may have expired, or it needs a login that this fetch does not carry (it sends no cookie)' : ''}; nothing was saved`,
                'Nothing was retried. qianchuan report-download-status shows whether the task is still SUCCESS; an expired one needs qianchuan report-download-regenerate.');
        }
        const declared = res.headers.get('content-length');
        const encoded = res.headers.get('content-encoding');
        const sizeKnown = declared !== null && /^\d+$/.test(declared) && (encoded === null || encoded === '' || encoded.toLowerCase() === 'identity');
        if (declared !== null && /^\d+$/.test(declared) && Number(declared) > maxBytes) {
            await res.body?.cancel().catch(() => {});
            throw failure('DOWNLOAD_TOO_LARGE', `the file host ${host} says the file is ${declared} bytes, more than the ${maxBytes} allowed; nothing was saved`, 'Raise --max-bytes if that is the file you want.');
        }
        const chunks = [];
        let total = 0;
        try {
            if (res.body) {
                const reader = res.body.getReader();
                for (;;) {
                    const { done, value } = await reader.read();
                    if (done) break;
                    total += value.byteLength;
                    if (total > maxBytes) {
                        await reader.cancel().catch(() => {});
                        throw failure('DOWNLOAD_TOO_LARGE', `the file from ${host} is larger than the ${maxBytes} bytes allowed; nothing was saved`, 'Raise --max-bytes if that is the file you want.');
                    }
                    chunks.push(value);
                }
            }
        } catch (error) {
            if (error instanceof DyError) throw error;
            if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw failure('DOWNLOAD_TIMEOUT', `the file host ${host} stopped sending within ${Math.round(timeoutMs / 1000)} s; nothing was saved`);
            throw failure('DOWNLOAD_INCOMPLETE', `the download from ${host} broke off after ${total} bytes (${codeOf(error) ?? 'connection error'}); nothing was saved`);
        }
        if (sizeKnown && total !== Number(declared)) {
            throw failure('DOWNLOAD_INCOMPLETE', `the download from ${host} delivered ${total} of the ${declared} bytes it announced; nothing was saved`);
        }
        return {
            bytes: Buffer.concat(chunks, total), host, hops, status: res.status, upgraded,
            contentType: res.headers.get('content-type'), contentLength: sizeKnown ? Number(declared) : null,
        };
    }
}

/** A Location resolved against the address it came from, as text; null when it is not a URL. */
function safeResolve(location, base) {
    try {
        return new URL(location, base).href;
    } catch {
        return null;
    }
}

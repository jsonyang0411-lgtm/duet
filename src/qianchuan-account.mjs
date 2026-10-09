// The 千川 request context: which advertiser account a request acts as, and the page's gfversion.
//
// aavid comes from the operator's 千川 tab URL, gfversion from the page global the site's own request code reads
// (window.gfdatav1.ver) — SITES.qianchuan.contextProbe. --aavid overrides the tab. Over HTTP there is no tab: both
// come from the session (taken from the tab when it was exported), and --aavid still overrides. The account id is
// used at run time only; records and docs never carry it.
//
// This lives in the core layer because the identity precheck (identity-guard.mjs) needs it too; the 千川 commands get
// the same functions through commands/qianchuan/common.mjs.

import { usageError } from './errors.mjs';
import { SITES } from './sites.mjs';
import { isWriteTransport } from './write-transports.mjs';

/**
 * `--aavid` must be digits. An argv-only check: a command calls it before it makes a transport, so a bad value is a usage
 * error with nothing opened (qianchuanContext repeats it for callers that do not).
 */
export function checkAccountOption(opts) {
    if (opts.aavid !== undefined && !/^\d+$/.test(opts.aavid)) throw usageError('--aavid must be digits');
}

export async function qianchuanContext(t, opts) {
    checkAccountOption(opts);
    const page = t.kind === 'http' ? t.storedContext() : await t.evaluate(SITES.qianchuan.contextProbe);
    const aavid = opts.aavid ?? page?.aavid ?? null;
    if (!aavid) {
        throw usageError(t.kind === 'http'
            ? 'no advertiser account: the session holds none (it is taken from the 千川 tab URL when the session is exported)'
            : 'no advertiser account: the open 千川 tab has no aavid in its URL',
        'Open the account in 千川 (its URL carries ?aavid=…) and export the session again, or pass --aavid.');
    }
    // Several 千川 tabs on different advertiser accounts: the tab the browser lists first decided `aavid` above, and nothing in the run's output would show it. A read
    // goes on (the transport said so on stderr, once); a WRITE is refused, before anything is sent, unless --aavid names the account.
    const tabs = t.kind === 'page' ? t.tabInfo : null;
    if (opts.aavid === undefined && tabs?.accounts > 1 && isWriteTransport(t)) {
        throw usageError(`${tabs.candidates} 千川 tabs are open on ${tabs.accounts} different advertiser accounts, so the account this write acts as would be decided by whichever tab the browser lists first; nothing was sent`,
            'Pass --aavid <the account> to say which one, or close the tabs of the other accounts.');
    }
    return { aavid, gfversion: page?.gfversion ?? null };
}

// The native Tools request interceptor (8145.471ddc12.js, module 3449) copies only
// csrftoken to X-CSRFToken. Keep this separate from the exported/read-only context:
// no cookie jar, session export, output object, request query or body receives it.
export const QIANCHUAN_CSRF_PROBE = `(() => {
    if (location.origin !== ${JSON.stringify(SITES.qianchuan.origin)}) return null;
    const entry = document.cookie.split(';').map(s => s.trim()).find(s => s.startsWith('csrftoken='));
    if (!entry) return null;
    try { return decodeURIComponent(entry.slice('csrftoken='.length)); } catch { return null; }
})()`;

export async function qianchuanWriteContext(t, opts) {
    const account = await qianchuanContext(t, opts);
    if (t.kind !== 'http') {
        const csrf = await t.evaluate(QIANCHUAN_CSRF_PROBE);
        if (typeof csrf === 'string' && csrf !== '') Object.defineProperty(account, 'csrf', { value: csrf });
    }
    return account;
}

// The home and Tools apps share an origin but not a CSRF configuration. The SDK
// is page-owned; do not extract its token cache or emulate/retry its handshake.
export const QIANCHUAN_TOOLS_SDK_PROBE = `(() => {
    if (location.origin !== ${JSON.stringify(SITES.qianchuan.origin)}) return false;
    const csrf = window.secsdk && window.secsdk.csrf;
    return !!(csrf && typeof csrf.shouldProtectRequest === 'function'
        && csrf.shouldProtectRequest(location.host, 'POST', '/ad/ecom/marketing/api/v1/audience/del'));
})()`;

export async function requireQianchuanToolsSdk(t, path) {
    if (path.startsWith('/ad/ecom/marketing/api/') && await t.evaluate(QIANCHUAN_TOOLS_SDK_PROBE) !== true) {
        throw usageError('the selected 千川 tab has no native Tools CSRF protection; no write was sent',
            'Open the native 千川 Tools page (定向包管理 or 自动规则), let it finish loading, and use that tab. The home app does not initialize this protocol.');
    }
}

export function accountQuery({ aavid, gfversion }) {
    return gfversion ? { aavid, gfversion } : { aavid };
}

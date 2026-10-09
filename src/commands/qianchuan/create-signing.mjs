// The per-request signature the 千川 front end's own request layer puts on every POST (headers qc-date, qc-key, qc-auth), and the
// request the create commands send. Not a command: it exports no `run`.
//
// WHERE IT COMES FROM (bundle store qianchuan, `…/qc/uni-creation/static/js/`, read 2026-09-29): the shared request module 71176
// (index~69.b64ad3b6.js) registers an axios request interceptor that, for a POST, does
//     n=Math.random().toString(36).substr(2,8), o=+new Date+"", i=e.url&&e.url.split("?")[0]||"",
//     a=ew([n,[JSON.stringify(t="POST"===r?e.data||{}:e.params||{}),r,i,o].join("M#N"),n].join("X&Y").toUpperCase()).toString();
//     e.headers["qc-date"]=o; e.headers["qc-key"]=n; e.headers["qc-auth"]=a
// (index~69.b64ad3b6.js @47414 `e.headers["qc-date"]=o`). `ew(…).toString()` is an MD5 in lower-case hex (32 characters).
// So the signed text is upper-case( key X&Y "<JSON of the body>M#N<METHOD>M#N<path without query>M#N<date in ms>" X&Y key ), and the body
// is signed exactly as it is later sent: axios serialises the same object with JSON.stringify, so the header and the body agree
// when the one string is used for both. This file signs the string it is given.
//
// HOW IT WAS CHECKED: the algorithm was reproduced against a POST the page itself made, captured 2026-09-29 (POST
// /ad/api/pmc/v1/config/center, 千川 create page load): recomputing md5 over the text above with that request's own qc-date, qc-key and
// body gave that request's qc-auth (a boolean check in a scratch script; no value was kept). An earlier batch reproduced 522 of 543
// captured requests the same way. The signature does NOT cover a body whose `aavid` is added after signing (the data pages add it
// later); the create body carries its `aavid` before it is signed, as the page's form transformer puts it there.
//
// WHAT THE CAPTURES SHOW OF HEADERS (the create page, 2026-09-29; header NAMES only, no value kept): the page's own POST (POST /ad/api/pmc/v1/config/center) carried X-CSRFToken,
// qc-date, qc-key, qc-auth and Content-Type; its GETs carried X-CSRFToken and Content-Type (get-aweme-list-v2 also qc-sid). So the page DOES send X-CSRFToken on the requests it makes,
// and qc-sid on at least one GET — this file's POSTs send X-CSRFToken only when `account.csrf` is returned (below), and the commands' GET reads send neither header; nothing here reads
// where qc-sid comes from. Not a capture of ad/create itself: no create request has been seen.
//
// WHAT IS NOT KNOWN: whether the platform ENFORCES any of these on a write (ad/create). The page always sends them; reads are answered without X-CSRFToken and qc-sid. The three signature
// headers are sent here because a request without them is not the request the page makes — a wrong signature, or a platform that ignores them, costs nothing; a platform that requires
// them would refuse an unsigned write, and so a write without X-CSRFToken (until the shared change below) may be refused: a refusal is safe (nothing is created, the platform's words
// are the result). X-CSRFToken (the page's request layer copies the `csrftoken` cookie into it) is sent only when the account context carries the cookie's value as `account.csrf` — the
// shared change the plan-table commands also wait for (`qianchuanContext` returning it; see the handoff): reading the cookie needs the page (`document.cookie`), which a command may not
// use, so nothing here fetches it. Until the context returns it the header is not sent. The value is read from the account and goes only into the header: it is in no result, no ledger and no error.

import crypto from 'node:crypto';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { accountQuery } from './common.mjs';

/** The key the page draws: Math.random().toString(36).substr(2, 8) — 8 characters of [0-9a-z] (a rare short draw is padded, as the page's draw could be short). */
export function randomKey(random = Math.random) {
    let s = random().toString(36).slice(2, 10);
    while (s.length < 8) s += random().toString(36).slice(2, 3) || '0';
    return s.slice(0, 8);
}

/**
 * qc-date, qc-key and qc-auth for a request. `bodyText` is the JSON text that will be sent (for a POST the page signs
 * JSON.stringify(data)); `path` has no query. `now` is the date in ms (a whole number), `key` 8 characters of [0-9a-z].
 * @returns {{ 'qc-date': string, 'qc-key': string, 'qc-auth': string }}
 */
export function qcAuthHeaders({ method = 'POST', path, bodyText, now = Date.now(), key = randomKey() }) {
    if (typeof path !== 'string' || path === '' || path.includes('?')) throw new TypeError('qcAuthHeaders: path must be a path without a query');
    if (typeof bodyText !== 'string') throw new TypeError('qcAuthHeaders: bodyText must be the JSON text that is sent');
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError('qcAuthHeaders: now must be a whole number of milliseconds');
    if (!/^[0-9a-z]{8}$/.test(key)) throw new TypeError('qcAuthHeaders: key must be 8 characters of 0-9a-z');
    const date = String(now);
    const text = [key, [bodyText, String(method).toUpperCase(), path, date].join('M#N'), key].join('X&Y').toUpperCase();
    return { 'qc-date': date, 'qc-key': key, 'qc-auth': crypto.createHash('md5').update(text).digest('hex') };
}

/**
 * The create POST as the page's own request layer sends it: JSON body (the string that is signed is the string that is sent), query
 * aavid + gfversion (the layer puts the account and the page's version in the query of every request), Content-Type application/json
 * (the captured page POST carried exactly that), and the three signature headers. The page SDK's own parameters (a_bogus, verifyFp, fp)
 * are added by the page when the request is made from inside the tab.
 * @param {{aavid: string, gfversion: string|null, csrf?: string}} account  `csrf`, when the context returns it, is sent as X-CSRFToken (last, after the signature headers)
 * @param {string} path  a path on the 千川 origin
 * @param {object} body  the JSON body (it must already carry the account's `aavid`, as the page's form puts it there)
 */
export function buildSignedPost(account, path, body, { now = Date.now(), key = randomKey() } = {}) {
    const bodyText = JSON.stringify(body);
    const csrf = typeof account.csrf === 'string' && account.csrf !== '' ? account.csrf : null;
    return buildRequest({
        site: SITES.qianchuan, method: 'POST', path, query: accountQuery(account), body: bodyText, bodyType: 'json',
        headers: [
            ['Content-Type', 'application/json'], ...Object.entries(qcAuthHeaders({ method: 'POST', path, bodyText, now, key })),
            ...(csrf === null ? [] : [['X-CSRFToken', csrf]]),
        ],
    });
}

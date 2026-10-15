// What the 素材 / 标签 write commands of QC-10 share (material-rename, material-tag-create, material-tag-delete, material-tags-set, material-delete):
// how a page-made request is put together and signed, the --out preflight, the STRUCTURE of an answer (`shapeOf`: key names from a short list, never a value),
// the tag library read (`readTagLibrary`: a library whose pages repeat rows was not read to its end), and the help text they end with (the transport paragraph of
// a write names only what a write has). Not a command: it exports no `run`.
//
// A 千川 write of the tools app as the page's own request layer sends it (公共请求层 `index~89.4feef388.js` @6305-11683, read 2026-09-29):
//   tk(url, method, data) — for POST it writes `aavid` INTO THE BODY (`i.aavid=(0,s.AoA)()`, so it is the LAST key of the JSON body) and sends `data` as the
//   body; for anything else it sends `data` as the query params. The axios request interceptor adds `params.aavid` and `params.gfversion` to the QUERY of every
//   request; POST bodies default to `Content-Type: application/json`. So a POST carries the account twice — `?aavid=…&gfversion=…` and `"aavid"` in the
//   body — and a GET carries it once, in the query, and this tool sends the same. What the page SDK adds on top (a_bogus, verifyFp, fp) is added by the page
//   itself when the request is made from inside the tab.
//   The same axios instance signs EVERY request (`validatorFeMiddleware`, module 23960: index~89 @6234 `d().interceptors.request.use(a.validatorFeMiddleware)`; the
//   implementation index~81.89dfc8fa.js @4902-8429 / index~104.1043921f.js @30189-32882): headers qc-date (the date in ms), qc-key (8 random characters) and qc-auth
//   = md5-hex( upper-case( key X&Y "<data>M#N<METHOD>M#N<path without query>M#N<date>" X&Y key ) ), with data = JSON.stringify(the body) for a POST — the very text
//   that is sent — and for any other method JSON.stringify(the query object, aavid and gfversion included, in URL order) WITH EVERY DOUBLE QUOTE REMOVED. Checked
//   2026-09-29 against the captured page requests (a boolean check in a scratch script; no value was kept): the GET formula reproduced the qc-auth of 480 of the
//   500 captured page GETs that carry the headers, all of the tools app's (video-list, image-list, get-material-tags, get-material-source-list, check-copy-material);
//   the 20 it did not reproduce are requests of other endpoints. The POST formula (the body text as sent, `aavid` inside it) reproduced the qc-auth of all 30 captured POSTs that the
//   tools app's own pages made and that carry the headers (get-repair-pack-info, batch-get-activity-hit-info, send-self-customer-award, popup_frequency, resign-validation), and
//   is the one the create and plan loops verified on their captured POSTs (create-signing.mjs, plan-common.mjs). The gateway's own check of the headers exists in the bundles ("用户验签不通过" when they do not match): whether it REQUIRES
//   them of a write has not been seen (reads are answered without them). They are sent because a request without them is not the request the page makes: a
//   platform that ignores them costs nothing, one that requires them would refuse an unsigned write. NOT sent: X-CSRFToken (the page copies the `csrftoken` cookie into
//   it) and qc-sid / qc-record-id / qc-tea-project-id — reading a cookie needs the page (`document.cookie`), which a command may not use.
//
// This is a copy of what the other 千川 write helpers (write-common.mjs, plan-common.mjs, create-signing.mjs) do, plus the GET form the unbind requests need: other
// agents own those files and are changing them, so this loop keeps its own.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { usageError } from '../../errors.mjs';
import { PRECHECK_HELP } from '../../identity-guard.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { accountQuery, mismatch } from './common.mjs';
import { readTagRows } from './material-tags.mjs';

/** The plain data of a page-made POST: { method, path, query, body } — what `describeRequest` shows and what is built. */
export function postParts(account, path_, body) {
    return { method: 'POST', path: path_, query: accountQuery(account), body: { ...body, aavid: account.aavid } };
}

/** The plain data of a page-made GET: the page's own params, then the account's aavid and gfversion (the interceptor's, in that order). */
export function getParts(account, path_, query) {
    return { method: 'GET', path: path_, query: { ...query, ...accountQuery(account) } };
}

/** The key the page draws for a signature: Math.random().toString(36).substr(2, 8) — 8 characters of [0-9a-z] (a rare short draw is padded). */
export function randomKey(random = Math.random) {
    let s = random().toString(36).slice(2, 10);
    while (s.length < 8) s += random().toString(36).slice(2, 3) || '0';
    return s.slice(0, 8);
}

/**
 * qc-date, qc-key and qc-auth of a request, as the request layer computes them (see the header). `data` is the text the layer signs: a POST's body text, or a GET's
 * query object as JSON with every double quote removed. `path` has no query. `now` is the date in ms (a whole number), `key` 8 characters of [0-9a-z].
 * @returns {{ 'qc-date': string, 'qc-key': string, 'qc-auth': string }}
 */
export function qcAuthHeaders({ method, path: path_, data, now = Date.now(), key = randomKey() }) {
    if (typeof method !== 'string' || method === '') throw new TypeError('qcAuthHeaders: method is required');
    if (typeof path_ !== 'string' || path_ === '' || path_.includes('?')) throw new TypeError('qcAuthHeaders: path must be a path without a query');
    if (typeof data !== 'string') throw new TypeError('qcAuthHeaders: data must be the text that is signed');
    if (!Number.isSafeInteger(now) || now < 0) throw new TypeError('qcAuthHeaders: now must be a whole number of milliseconds');
    if (!/^[0-9a-z]{8}$/.test(key)) throw new TypeError('qcAuthHeaders: key must be 8 characters of 0-9a-z');
    const date = String(now);
    const text = [key, [data, method.toUpperCase(), path_, date].join('M#N'), key].join('X&Y').toUpperCase();
    return { 'qc-date': date, 'qc-key': key, 'qc-auth': crypto.createHash('md5').update(text).digest('hex') };
}

/**
 * The built request for `postParts` / `getParts`: exactly the plain data, and the headers the app's own request layer sets — for a POST `Content-Type: application/json`
 * (axios default, without the `;charset=UTF-8` buildRequest would add by itself) — and its signature (qcAuthHeaders) over the very text that is sent: the POST's JSON body
 * as one string used for both the header and the body, a GET's query object. `now` and `key` are for tests.
 */
export function buildCall(parts, { now, key } = {}) {
    if (parts.method !== 'POST' && parts.method !== 'GET') throw new TypeError(`buildCall: no signature rule for ${String(parts.method).slice(0, 20)}`);
    const post = parts.method === 'POST';
    const bodyText = post ? JSON.stringify(parts.body) : null;
    const data = post ? bodyText : JSON.stringify(parts.query ?? {}).replace(/"/g, '');
    const sig = qcAuthHeaders({ method: parts.method, path: parts.path, data, ...(now === undefined ? {} : { now }), ...(key === undefined ? {} : { key }) });
    return buildRequest({
        site: SITES.qianchuan, method: parts.method, path: parts.path, query: parts.query,
        ...(post ? { body: bodyText, bodyType: 'json' } : {}),
        headers: [...(post ? [['Content-Type', 'application/json']] : []), ['qc-date', sig['qc-date']], ['qc-key', sig['qc-key']], ['qc-auth', sig['qc-auth']]],
    });
}

/**
 * `--out` is checked BEFORE anything is made: the run's result is written there AFTER a real write, and a file that cannot be written then would lose
 * the outcome of a write that already happened (the dispatcher reports the failure and prints nothing). So the directory must exist and be writable, and an
 * existing target must be a regular file that can be written. A usage error (exit 2, nothing opened) otherwise. Never echoes anything but the path.
 */
export function checkOutOption(opts) {
    if (opts.out === undefined) return;
    if (typeof opts.out !== 'string' || opts.out === '') throw usageError('--out needs a file path');
    const file = path.resolve(opts.out);
    const dir = path.dirname(file);
    let stat;
    try {
        stat = fs.statSync(dir);
    } catch {
        throw usageError(`--out ${opts.out}: the directory ${dir} does not exist`, 'The result of a real write is written to this file afterwards; it is checked first so that an unwritable path cannot lose it.');
    }
    if (!stat.isDirectory()) throw usageError(`--out ${opts.out}: ${dir} is not a directory`);
    try {
        fs.accessSync(dir, fs.constants.W_OK);
    } catch {
        throw usageError(`--out ${opts.out}: the directory ${dir} is not writable`);
    }
    if (fs.existsSync(file)) {
        if (!fs.statSync(file).isFile()) throw usageError(`--out ${opts.out} exists and is not a regular file`);
        try {
            fs.accessSync(file, fs.constants.W_OK);
        } catch {
            throw usageError(`--out ${opts.out} exists and is not writable`);
        }
    }
}

/**
 * The key names an answer's shape may show: the words of the protocol (status, message, data …) and the names of the fields the page's code reads from the answers of
 * these writes or an element of them may carry (a material's or a tag's id, name and title). ONLY these are shown. Any other key is either data — an object keyed by
 * ids, uris or tag names, whatever they look like (an id can have no run of six digits, a tag name can be plain letters) — or a name nobody expected; it is shown as
 * <key>, because a shape is copied into an acceptance record and an id, a title or a tag name must not travel with it. (A field the code did not expect still shows up
 * as a <key> with the shape of its value; `capture` shows its name.)
 */
export const SHAPE_KEYS = new Set([
    // the envelope
    'status_code', 'statusCode', 'status', 'code', 'message', 'msg', 'data', 'request_id', 'requestId', 'log_id', 'logId', 'success', 'error', 'errors', 'err_no', 'errno', 'err_msg', 'errmsg', 'reason', 'result', 'results',
    // lists and counts
    'list', 'total', 'count', 'hasMore', 'has_more',
    // what the page's code reads from the answers of these writes
    'existed', 'failList', 'successList', 'failUris', 'successUris', 'updateResults', 'materialId', 'carousel',
    // what an element of those lists may name
    'id', 'ids', 'name', 'title', 'fileName', 'file_name', 'uri', 'videoId', 'video_id', 'itemId', 'imageId', 'image_id', 'imageUri', 'image_uri', 'tags', 'tagId', 'tagName', 'tagIDs',
]);

/**
 * The STRUCTURE of a platform answer — key names, types, list lengths — never a value (no text, no number, no id): what a first real run can report about an answer
 * whose shape only the page's code has described, without carrying anything from the account into a result. A key that is not in SHAPE_KEYS (an object keyed by
 * ids or uris or tag names, or a name nobody expected) is shown as <key>. Depth is limited to four, a list shows the kinds of its first five elements, an object its first twelve keys.
 */
export function shapeOf(value, depth = 0, opts = {}) {
    if (value === null) return 'null';
    if (Array.isArray(value)) {
        if (value.length === 0) return 'list(0)';
        if (depth >= (opts.maxDepth ?? 4)) return `list(${value.length})`;
        const kinds = [...new Set(value.slice(0, 5).map((x) => JSON.stringify(shapeOf(x, depth + 1, opts))))].map((k) => JSON.parse(k));
        return { list: value.length, of: kinds.length === 1 ? kinds[0] : kinds };
    }
    if (typeof value === 'object') {
        const entries = Object.entries(value);
        if (depth >= (opts.maxDepth ?? 4)) return `object(${entries.length} keys)`;
        // fromEntries defines own properties: a key called "__proto__" is a key here, not the object's prototype (it is hidden anyway: it is not a name in SHAPE_KEYS)
        // opts.maxDepth: how deep the shape goes (default 4: the answer of a library delete has an entry six levels down). opts.plainKeys: a key that is an ordinary field name (letters, digits and underscores, starting with a letter: never an id, a uri or a text) is shown too — for an answer whose keys are field names
        // or ids (the library deletes: a list element whose several keys all read <key> hid the second one from the first real run)
        const named = (k) => SHAPE_KEYS.has(k) || (opts.plainKeys === true && /^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(k));
        const out = Object.fromEntries(entries.slice(0, 12).map(([k, v]) => [named(k) ? k : '<key>', shapeOf(v, depth + 1, opts)]));
        if (entries.length > 12) out['…'] = `${entries.length - 12} more keys`;
        return out;
    }
    if (typeof value === 'string') return `text(${value.length})`;
    if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'number';
    return typeof value;
}

/**
 * The tag library as a write command reads it: readTagRows (every page up to `scan`) with each row checked to carry a text tagName. A library whose pages REPEAT a row (the same
 * tagId and tagName on two pages: how a listing whose order is not stable shows itself) was not read to its end, whatever its total says — rows were skipped as well, and a tag
 * that is missing from such a read is not proven gone. `repeated` counts the rows that came twice; `complete` is false when there is one.
 * @returns {Promise<{rows: object[], total: number|null, returned: number, complete: boolean, pages: number, repeated: number}>}
 */
export async function readTagLibrary(t, account, scan) {
    const list = await readTagRows(t, account, scan);
    list.rows.forEach((r, i) => {
        if (typeof r.tagName !== 'string') throw mismatch('素材标签', `tags row ${i}: "tagName" is missing or not text (a tag cannot be told from its name)`);
    });
    const shown = new Set();
    let repeated = 0;
    for (const r of list.rows) {
        const key = JSON.stringify([r.tagId ?? null, r.tagName]);
        if (shown.has(key)) repeated += 1;
        else shown.add(key);
    }
    return { ...list, repeated, complete: list.complete && repeated === 0 };
}

/** The transport paragraph of the help of a WRITE command: the shared block lists http and its session options, which a write does not have (it refuses http). */
export const WRITE_TRANSPORT_HELP = `  --transport <t>      page (the only one a write has) — the request is made inside a logged-in site tab of Chrome-Debug, signed by the page;
                       http is refused for this command (HTTP writes have never been verified)
${PRECHECK_HELP}`;

/** The lines every 素材 / 标签 write command's help ends with. */
export const WRITE_TAIL_HELP = `
Over the page transport (the only one a write has) the request is sent from inside the logged-in tab with the page's own XHR, so the page's security SDK
adds its signature parameters; the request layer's own per-request signature (qc-date, qc-key, qc-auth) is computed as the page computes it and sent too, while
X-CSRFToken and qc-sid (they come from a cookie, which needs the page) are not added, and whether the platform requires any of them of a write has not been seen.
--transport http is refused (a usage error): HTTP writes have never been verified.
The request is built from the page's own front-end code (evidence grade B, cited in the source). What of it has really been run and read back is told in the command's source header and in
docs/VALIDATION.md.
A preview (no --execute) reads and prints the request; it never sends the write. The write is sent once and never retried; afterwards every target is
read back, and each gets its own outcome: VERIFIED_SUCCESS (acknowledged and read back as requested), FAILED (refused, or nothing was sent),
STATE_CONFLICT (the approved current value no longer holds; nothing was sent), OBSERVED_DESIRED_STATE (the answer was not clean but a later read shows the
requested state), ACCEPTED_UNVERIFIED (accepted, the read-back does not show it), CHANGED_WITH_SIDE_EFFECT, INDETERMINATE (sent, outcome unknown: read the
object before acting again) and NO_CHANGE_NEEDED. --out is checked before anything is made.
`;

/**
 * The restore paragraph of the help of a command that can be undone by writing the other way. The run's `restore` entries are { targetId, to, from } —
 * what the base prints — while an agreement file (readAgreement) names the target "id" and refuses "targetId" as an unknown key.
 */
export const RESTORE_HELP = `Restore: the same command with --to <the value it read before> and --from <the value it wrote>. Each entry of the run's
"restore" list is { targetId, to, from }, and an agreement names the target "id": write { "targets": [ { "id": <targetId>, "to": <to>, "from": <from> } ] }
to a file and give it with --agreement (the list as it is printed is not an agreement file).
`;

/** The restore paragraph of a command that has no --to / --from flags (its restore is written as an agreement only). */
export const AGREEMENT_RESTORE_HELP = `Restore: each entry of the run's "restore" list is { targetId, to, from } (the tags it read before, and the tags it wrote: comma lists, sorted), and an agreement
names the target "id": write { "targets": [ { "id": <targetId>, "to": <to>, "from": <from> } ] } to a file and give it with --agreement (the list as it is printed
is not an agreement file). The order of the tags on the material is not restored, only the set.
`;

/**
 * The note for a result whose printed `request` hides part of a name: the write base masks a run of six or more digits in everything it prints (it cannot
 * tell a name's digits from an account id). Undefined when none of the names has such a run.
 */
export function maskingNote(...names) {
    if (!names.some((n) => typeof n === 'string' && /\d{6,}/.test(n))) return undefined;
    return 'digit runs of six or more in the printed request are shown as <digits> (the write base hides anything that looks like an account id); the request that is sent carries the name as given';
}

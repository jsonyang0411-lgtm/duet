// What the STAGED 千川 write commands share (none of them is registered): how a page-made POST is put together, and the help
// text every one of them carries. Not a command: it exports no `run`.
//
// A 千川 write request as the page's own request layer sends it (公共请求层 `index~89.4feef388.js` @6234-12093, read 2026-09-29):
// the helper `tk(url, "POST", data)` writes `aavid` INTO THE BODY (`i.aavid = aavid`), the axios request interceptor adds
// `params.aavid` and `params.gfversion` to the QUERY of every request, and POST bodies default to `Content-Type: application/json`.
// So a write carries the account twice — `?aavid=…&gfversion=…` and `"aavid"` as the LAST key of the JSON body — and this tool sends
// the same. What the page SDK adds on top (a_bogus, verifyFp, fp) is added by the page itself when the request is made from inside the
// tab. The headers that same axios instance adds are NOT built here: X-CSRFToken (from the `csrftoken` cookie), qc-sid, qc-record-id,
// qc-tea-project-id and — through `validatorFeMiddleware` (module 23960) — qc-date, qc-key and qc-auth (a signature of the method, the
// path and the JSON body). Whether the platform requires any of them of a WRITE has not been seen (reads are answered without them):
// the capture of a real write lists the header names the page sends, and a refusal of an unsigned write is the sign to add them.

import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { accountQuery } from './common.mjs';

/** The request a page-made write sends, as plain data: { method, path, query, body } — what `describeRequest` shows and what is built. */
export function writeParts(account, path, body) {
    return { method: 'POST', path, query: accountQuery(account), body: { ...body, aavid: account.aavid } };
}

/**
 * The built request for `writeParts`: exactly the plain data above, and the one header the page's own request layer sets on a POST —
 * `Content-Type: application/json` (axios default, 公共请求层 `d().defaults.headers.post["Content-Type"]="application/json"`), without the
 * `;charset=UTF-8` buildRequest would add by itself.
 */
export function buildWrite(parts) {
    return buildRequest({
        site: SITES.qianchuan, method: parts.method, path: parts.path, query: parts.query, body: parts.body,
        headers: [['Content-Type', 'application/json']],
    });
}

/** The lines every staged 千川 write command's help ends with. */
export const STAGED_HELP = `
Over the page transport (the default) the write is sent from inside the logged-in tab with the page's own XHR, so the page's security SDK
adds its signature parameters; the app's own request headers (X-CSRFToken, qc-date / qc-key / qc-auth, qc-sid) are not added, and whether the
platform requires them of a write has not been seen. --transport http is refused (a usage error): HTTP writes have never been verified.
A preview (no --execute) reads and prints the request; it never sends the write. The write is sent once and never retried; afterwards
every target is read back, and each gets its own outcome: VERIFIED_SUCCESS (acknowledged and read back as requested), FAILED (refused,
or nothing was sent), STATE_CONFLICT (the approved current value no longer holds; nothing was sent), OBSERVED_DESIRED_STATE (the answer
was not clean but a later read shows the requested value), ACCEPTED_UNVERIFIED (accepted, the read-back does not show it),
CHANGED_WITH_SIDE_EFFECT, INDETERMINATE (sent, outcome unknown: read the object before acting again) and NO_CHANGE_NEEDED.
`;

/**
 * The restore paragraph of a staged write command's help (a command that can be undone appends it after STAGED_HELP). The run's
 * `restore` entries are { targetId, to, from } — what the base prints — while an agreement file (readAgreement) names the target
 * "id" and refuses "targetId" as an unknown key, so the help says how to write the way back.
 */
export const RESTORE_HELP = `Restore: the same command with --to <the value it read before> and --from <the value it wrote>. Each entry of the run's "restore" list
is { targetId, to, from }, and an agreement names the target "id": write { "targets": [ { "id": <targetId>, "to": <to>, "from": <from> } ] }
to a file and give it with --agreement (the list as it is printed is not an agreement file).
`;

/**
 * The note for a result whose printed `request` hides part of a name: the write base masks a run of six or more digits in
 * everything it prints (it cannot tell a name's digits from an account id). Undefined when none of the names has such a run.
 */
export function maskingNote(...names) {
    if (!names.some((n) => typeof n === 'string' && /\d{6,}/.test(n))) return undefined;
    return 'digit runs of six or more in the printed request are shown as <digits> (the write base hides anything that looks like an account id); the request that is sent carries the name as given';
}

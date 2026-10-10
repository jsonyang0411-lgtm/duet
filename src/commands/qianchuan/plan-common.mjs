// What the 千川 plan-lifecycle write commands share (plan-switch, plan-budget, plan-delete, plan-rename): the requests of the plan
// TABLE (the 全域推广 plan table app, bundle store qianchuan `qc/uni-pmc/static/js/`, app version 1.0.1.1169 = the gfversion of the
// captured uni-prom page; read 2026-09-29), how a page-made POST of that app is put together, and how the answer of its batch
// operation endpoint is read. Not a command: it exports no `run`.
//
// THE REQUEST LAYER of that app (index~162.7d74bb51.js module 273641 @45571-51000 and index~99.0de73de9.js `QCHttpRequest.request`
// @50600): a POST with an object body writes `aavid` into the QUERY (`n.aavid=e`, `n` being the params argument), the axios request
// interceptor adds `params.aavid` and `params.gfversion`, and the POST default is `Content-Type: application/json`. So a plan-table
// write carries the account ONCE, in the query — its body has no aavid (the tools app's `tk` helper, which the cleanup page and
// write-common.mjs follow, writes it into the body too: another app). What the page SDK adds (a_bogus, verifyFp, fp) is added by the
// page itself when the request is made from inside the tab. The headers of a POST of this app, as seen in the page captures (names only;
// the axios-path POSTs list-summary and config/center of the uni-prom page, gfversion 1.0.1.1169): X-CSRFToken, qc-date, qc-key, qc-auth and
// Content-Type. The three qc-* headers are the request layer's per-request signature (validatorFeMiddleware, index~133.ad28b3a9.js @72700-74310
// `e.headers["qc-date"]=o; e.headers["qc-key"]=i; e.headers["qc-auth"]=u`; a server-side check of the same signature is bundled next to it, index~126
// @40894-42531 `authIsPassedAndLog`, which logs "用户验签不通过" when the header does not match — whether the platform applies it to this endpoint is not
// known). This file sends them, computed as the page computes them
// (qcAuthHeaders below): a POST without them is not the request the page makes, and a platform that ignores them costs nothing. X-CSRFToken
// is attached when the caller uses qianchuanWriteContext; qc-sid is not modeled here.
// Tools callers additionally need their own body account field and page CSRF SDK (see tools-crud.mjs).
//
// THE OPERATION ENDPOINT — POST /ad/api/pmc/v1/batch_update_operation (`d.batchUpdateOperation = ${r.bL}/batch_update_operation`,
// index~162 @67796, with bL = "/ad/api/pmc/v1" from module 864108 @54000). It is NOT the path the 计划清理 tool page uses
// (/ad/ecom/marketing/api/v1/promotion/batch_update_operation, tools app index~100 @27600); the commands use the plan table's, the one
// an operator's click in the table sends. Two callers, two body shapes, both grade B (the page's own code builds them):
//   - one plan (the row switch `xG` = module 952289 `b`, index~162 @75238, and the row delete, index~36 @43902 / index~31 @60564):
//       { objects: [{ objectID: <row id>, type: 1 }], optType }
//   - two to ten plans (the batch bar, index~141 @62632 `v`/`p`): { objects: [{ type: 1, objectID: <row id> }, …], optType, isBatch: true }
//     (the key order and the extra `isBatch` are the page's; more than ten plans go to the asynchronous task endpoints
//     batch_update_ad_opt_status / batch_delete_ad with `forceAsync`, which no command here uses).
//   optType is the page's OperationType (index~101 @20499, and C8 of index~143 @7814): Enable 1, Pause 2, Delete 3. `type` is the page's
//   object type Ad (LPb of index~142 module 510301: Ad 1, Creative 2, Keywords 3, NegativeWords 4, AssistTask 5). The row id is the
//   `id` a plan row carries, a string.
//
// THE ANSWER as the page reads it (index~162 @73944 `p`, and the row callers): status_code 0 = the call was accepted; then
// data.results is a list with one entry per object { flag: true|false, object: { objectId }, error: { errorMessage } } — flag true is
// that object done, flag false carries the platform's words (the row switch reads `results[0].flag` / `results[0].error`, the batch
// parser `flag`). No answer of this endpoint has been captured: nothing but the page's reading is known, so anything else (no results
// list, a row without an id, another id, a flag that is not true / false) leaves the read-back to decide.

import crypto from 'node:crypto';
import { PRECHECK_HELP } from '../../identity-guard.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { parseWriteResponse } from '../../write-plan.mjs';
import { accountQuery } from './common.mjs';

export const OPERATION_PATH = '/ad/api/pmc/v1/batch_update_operation';
export const PRECHECK_PATH = '/ad/api/creation/v1/ad/preCheckOperation';
export const BUDGET_PATH = '/ad/api/data/v1/creation/batch_update_budget';
export const NAME_PATH = '/ad/api/pmc/v1/ad/name/update';
export const ROI_PATH = '/ad/api/pmc/v1/uni-promotion/ad/update_uni_promotion_roi';

/** The page's OperationType: what batch_update_operation's optType means (Delete is a delete, Pause is a pause: never one for the other). */
export const OPT_TYPES = Object.freeze({ enable: 1, pause: 2, delete: 3 });
/** The page's object type Ad (`LPb.Ad`). */
export const OBJECT_TYPE_AD = 1;
/** How many plans one run takes: the page's own line between the synchronous request and the asynchronous task (`e.length > 10`). */
export const MAX_PLANS = 10;

/**
 * The request a plan-table write sends, as plain data: { method, path, query, body } — what `describeRequest` shows and what is built.
 * When the account carries `csrf` (the value of the page's `csrftoken` cookie — see below) it rides along as a NON-enumerable property, so that
 * the plain data, its JSON and everything printed from it never hold it, and buildPlanWrite can still put it in the X-CSRFToken header.
 *
 * The page's request layer copies the `csrftoken` cookie into an X-CSRFToken header on every request (index~162 module 273641: `e.headers[
 * "X-CSRFToken"]=(0,c.ejW)("csrftoken")`; the captured POSTs carry the header). qianchuanWriteContext
 * supplies only that cookie as a non-enumerable account.csrf; regular read/session context stays unchanged.
 */
export function planWriteParts(account, path, body) {
    const parts = { method: 'POST', path, query: accountQuery(account), body };
    if (typeof account.csrf === 'string' && account.csrf !== '') Object.defineProperty(parts, 'csrf', { value: account.csrf, enumerable: false });
    return parts;
}

/** The key the page draws for a signature: Math.random().toString(36).substr(2, 8) — 8 characters of [0-9a-z] (a rare short draw is padded). */
export function randomKey(random = Math.random) {
    let s = random().toString(36).slice(2, 10);
    while (s.length < 8) s += random().toString(36).slice(2, 3) || '0';
    return s.slice(0, 8);
}

/**
 * qc-date, qc-key and qc-auth of a request, as the request layer computes them (validatorFeMiddleware): the signed text is
 * upper-case( key X&Y "<the body's JSON text>M#N<METHOD>M#N<path without query>M#N<date in ms>" X&Y key ) and qc-auth is its MD5 in
 * lower-case hex (`generateStr` and `encodeSignatureForMd5`, index~126 @42149). `bodyText` is the JSON text that is sent: the page signs
 * JSON.stringify(data), which is the text axios then sends.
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
 * The built request for `planWriteParts`: exactly the plain data above; the header the app's own request layer sets on a POST —
 * `Content-Type: application/json` (axios default, index~162 module 273641), without the `;charset=UTF-8` buildRequest adds by itself —
 * the request layer's signature headers (qcAuthHeaders) over the very JSON text that is sent, and X-CSRFToken when the parts carry a `csrf`.
 * `now` and `key` are for tests.
 */
export function buildPlanWrite(parts, { now, key } = {}) {
    const bodyText = JSON.stringify(parts.body);
    const sig = qcAuthHeaders({ method: parts.method, path: parts.path, bodyText, ...(now === undefined ? {} : { now }), ...(key === undefined ? {} : { key }) });
    return buildRequest({
        site: SITES.qianchuan, method: parts.method, path: parts.path, query: parts.query, body: bodyText,
        headers: [
            ['Content-Type', 'application/json'], ['qc-date', sig['qc-date']], ['qc-key', sig['qc-key']], ['qc-auth', sig['qc-auth']],
            ...(typeof parts.csrf === 'string' && parts.csrf !== '' ? [['X-CSRFToken', parts.csrf]] : []),
        ],
    });
}

/**
 * The body of batch_update_operation for these plan ids: the row shape for one plan, the batch bar's for two or more (see above).
 * `optType` is one of OPT_TYPES' values.
 */
export function operationBody(ids, optType) {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_PLANS) throw new RangeError(`operationBody takes 1 to ${MAX_PLANS} plan ids`);
    if (!Object.values(OPT_TYPES).includes(optType)) throw new TypeError(`operationBody: ${String(optType).slice(0, 40)} is not an optType this tool knows`);
    if (ids.length === 1) return { objects: [{ objectID: ids[0], type: OBJECT_TYPE_AD }], optType };
    return { objects: ids.map((id) => ({ type: OBJECT_TYPE_AD, objectID: id })), optType, isBatch: true };
}

/**
 * The body of batch_update_operation for 1 to 10 plans as the React 商品乘方 table builds it (overall-table.mjs says which accounts work in that table): the row switch `S` (qc-pmc
 * 601.72eee48d6d.js @126640) and the row delete `n3` (overall-prom/page.eec1419495.js @208412) post { objects: [{ objectID, type: 1 }], optType } for one plan — the body operationBody
 * builds too — and the batch bar `iC` (overall-prom/page @103612) posts the same list for every count up to ten: objectID before type and NO isBatch, where the 全域 table's batch bar
 * (and the Vue 乘方 table's) sends { type, objectID } and isBatch: true. `optType` is one of OPT_TYPES' values.
 */
export function reactOperationBody(ids, optType) {
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_PLANS) throw new RangeError(`reactOperationBody takes 1 to ${MAX_PLANS} plan ids`);
    if (!Object.values(OPT_TYPES).includes(optType)) throw new TypeError(`reactOperationBody: ${String(optType).slice(0, 40)} is not an optType this tool knows`);
    return { objects: ids.map((id) => ({ objectID: id, type: OBJECT_TYPE_AD })), optType };
}

/** Which of the page's two callers a request with this many plans copies, for the result's `evidence`. */
export function operationCaller(count) {
    return count === 1 ? 'row' : 'batch-bar';
}

/**
 * The answer's per-object results (data.results) in the structure runWritePlan attributes from. A flag that is neither true nor false,
 * a row that is not an object, a `results` that is not a list, a success row that also carries an error, and an `isAsync` that is not
 * true / false are anomalies: they leave every target INDETERMINATE rather than accepted. No `results` at all acknowledges nobody (the
 * read-back decides). A failure row that names no object makes the whole answer unattributable (the base's rule); a success row
 * without an id counts for the target only when it is the only row of a one-target request.
 */
export function parseOperationAnswer(data, options) {
    const { results, isAsync } = data ?? {};
    const notAList = results !== undefined && results !== null && !Array.isArray(results);
    const rows = Array.isArray(results) ? results : [];
    const list = [];
    const errorDetails = [];
    const anomalies = [];
    for (const row of rows) {
        if (row === null || typeof row !== 'object' || Array.isArray(row)) {
            anomalies.push('the answer\'s results contain a row that is not an object');
        } else if (row.flag === true) {
            if (row.error !== undefined && row.error !== null && row.error !== false) anomalies.push('a result row says flag true and also carries an error');
            list.push({ id: row.object?.objectId });
        } else if (row.flag === false) {
            errorDetails.push({ id: row.object?.objectId, msg: row.error?.errorMessage });
        } else {
            anomalies.push('a result row whose flag is neither true nor false');
        }
    }
    const parsed = parseWriteResponse({
        ...(Array.isArray(results) ? { list } : {}), errorCount: errorDetails.length, errorDetails,
    }, { ...options, idKind: 'id' });
    if (notAList) anomalies.push('the answer\'s results is present but is not a list');
    if (isAsync !== undefined && isAsync !== null && typeof isAsync !== 'boolean') anomalies.push('the answer\'s isAsync is present but is not true or false');
    if (anomalies.length === 0) return parsed;
    return { ...parsed, anomalies: [...parsed.anomalies, ...anomalies], trustworthy: false };
}

/**
 * The transport paragraph of the help of a plan WRITE command. The shared block (transports.mjs TRANSPORT_HELP) offers http and its session
 * options; a write has neither — it goes over the page transport and refuses `--transport http` with a usage error — so it is not used here.
 * The identity-precheck flags (--expect-*) are the same for every transport and stay.
 */
export const WRITE_TRANSPORT_HELP = `  --transport <t>      page (the only one a write has) — the request is made inside a logged-in 千川 tab of Chrome-Debug, signed by the page;
                       http is refused for this command (a usage error: HTTP writes have never been verified)
${PRECHECK_HELP}`;

/** The --aavid line of a plan write command's help: the shared one (common.mjs ACCOUNT_HELP) also names an http session, which a write does not have. */
export const WRITE_ACCOUNT_HELP = `  --aavid <id>         advertiser account (default: the aavid in the open 千川 tab's URL)
`;

/**
 * Which plans the ids may come from, said next to the --id line of every plan command. The requests of these commands are the 全域推广 plan
 * TABLE's (the app `qc/uni-pmc`); `qianchuan campaigns` lists the 标准推广 plans, whose own table (another app, not in the bundle store) sends
 * its own requests, which were not read. A plan's detail carries no field that is known to tell the two kinds apart (only 全域推广 plans were
 * ever captured), so a command cannot refuse such an id: the words tell the caller.
 */
export const SCOPE_HELP = `Scope: the requests are the 全域推广 plan table's own. Plans of the 标准推广 table (qianchuan campaigns) are NOT covered: that table's own requests
were not read (its app is not in the bundle store), and a plan's detail has no field that tells the two kinds apart, so this command cannot refuse such an id
for you — give it ids of qianchuan uni-campaigns only.
`;

/** The hint of the usage error for a missing --id. */
export const ID_HINT = 'The plan ids are the "id" of a row of qianchuan uni-campaigns (全域推广 plans; 标准推广 plans are not covered).';

/** The lines the outcome vocabulary needs in every command's help. */
export const OUTCOMES_HELP = `
Over the page transport (the only one a write may use: --transport http is refused with a usage error, HTTP writes have never been verified)
the write is sent from inside the logged-in tab with the page's own XHR, so the page's security SDK adds its signature parameters. The request
also carries the signature headers the app's request layer puts on every POST (qc-date, qc-key, qc-auth, computed as the page computes them).
X-CSRFToken (a cookie the page copies into a header) is sent only when the account context carries the cookie's value, and qc-sid is never sent;
whether the platform requires any of these of a write has not been seen.
A preview (no --execute) reads and prints the request; it never sends the write. The write is sent once and never retried; afterwards every
target is read back, and each gets its own outcome: VERIFIED_SUCCESS (acknowledged and read back as requested), FAILED (refused, or nothing was
sent), STATE_CONFLICT (the approved current value no longer holds, or a check before sending refused it; nothing was sent),
OBSERVED_DESIRED_STATE (the answer was not clean but a later read shows the requested value), ACCEPTED_UNVERIFIED (accepted, the read-back does
not show it), CHANGED_WITH_SIDE_EFFECT, INDETERMINATE (sent, outcome unknown: read the object before acting again) and NO_CHANGE_NEEDED.
The printed request hides identifiers — the account, and a run of six or more digits inside a TEXT that is not a plan id (so the digits of a
plan name show as <digits>); amounts are shown. The request that is sent carries the values as given.
`;

/** The restore paragraph of a command whose write can be undone. */
export const RESTORE_HELP = `Restore: the same command with --to <the value it read before> and --from <the value it wrote>. Each entry of the run's "restore" list
is { targetId, to, from }, and an agreement names the target "id": write { "targets": [ { "id": <targetId>, "to": <to>, "from": <from> } ] }
to a file and give it with --agreement (the list as it is printed is not an agreement file).
`;

/**
 * The availability of a command, in the four levels the ledger keeps apart. Same words in every help. `ran` says what has been run for real (every item names the section of docs/VALIDATION.md that
 * records it), `notRun` what has not; the first real test was on 2026-09-30, the latest on a 乘方 plan on 2026-10-10 (section 51; sections 44 and 49 before it).
 */
export const availability = (evidence, ran, notRun) => `Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform.
Run for real (authorized runs, each on test objects this tool had made itself and each read back; the section of docs/VALIDATION.md that records an item is named after it): ${ran}. Not run for real: ${notRun}. See docs/QIANCHUAN-CRUD.md.
Request-source evidence: the request is ${evidence}; seenOnTheWire refers to a native-UI request capture, not the tool's real execution.
`;

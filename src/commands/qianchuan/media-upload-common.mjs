// What `qianchuan asset-upload-video` and `asset-upload-audio` share: the plan of requests, the flow itself and the result. Not a command: it exports no `run`.
//
// THE FLOW (the 视频库 page's 「上传视频」 drawer and the 图文 form's 「本地上传」 audio tab, as two offline readings of the saved page code describe them — media-spec-A / media-spec-B, 2026-10-13):
//   1. token     GET auth-key: the temporary credentials of the VOD uploader. A CREDENTIAL: requested only with --execute, kept in memory for this run, never printed, logged or stored.
//   2. VOD       ApplyUploadInner -> the data (one direct request up to 5 MiB; else init + parts + finish) -> CommitUploadInner (vod-stages.mjs / vod-protocol.mjs). Own sender, own masked
//                record, own interrupt line: these requests go to other hosts than 千川 and are not the write base's to attribute (see THE ACCOUNTING).
//   3. rules     video only: the page's rules over the platform's measure of the video (VideoMeta), BEFORE set-public — the page does it first, and a file that fails should not be made public (the
//                owner's list put the check after play info; this is the stricter order). A video VOD reports as 480x360 with no bitrate is re-measured by the page in the browser: the local boxes stand in.
//   4. public    POST set-video-status-to-public {vid} — one write run of the base, exactly one send.
//   5. play info GET get-video-play-info, up to 8 reads (the page's loop of 3 at 1 s, then PLAY_INFO_WAITS_MS: reads only); a video also needs a cover (the play info's PosterUrl, else one read of MGetPlayInfosV2).
//   6. library   a read of the library for the Vid (is it already there?), then the bind — one write run of the base, one send — and a patient read-back of the library (2.5 s, 4 s, 6 s; reads only).
// Each request is sent ONCE and never retried (the page retries parts, the apply, the commit task, the token and the binds; none of that is done). The first failure stops the run, and the result says
// which stage failed and what exists on the platform.
//
// THE ACCOUNTING. The write base attributes ONE answer per run, and its sendWrite is for 千川 API answers: it cannot read a VOD envelope and refuses a request that names no advertiser account. So
// the VOD requests are made by the stage machine over PageTransport.requestMedia and counted by it (`platformWrites` counts every non-GET request that left, the VOD ones included; the ApplyUploadInner
// GET opens an upload session on the platform, so it is listed in `requests` as write-like but is not a POST and is not counted in platformWrites); the two 千川 writes (set-public, bind) are runs of
// the base; the result puts all of it together as asset-upload-image's does: items are [the upload, the library row].
//
// EVIDENCE: grade B (saved page code, an OLD copy of the SDK), and run for real on 2026-10-14 — the video in full, the audio up to the commit (docs/VALIDATION.md section 61). The result's `requests` block
// lists every request with names and sizes and no value, so that a real run is evidence.
//
// The SPEC a command passes (video: asset-upload-video.mjs; audio: asset-upload-audio.mjs): kind, command, libraryLabel, listPath, bindPath, bindEndpoint, cover, metaRules, irreversible
// (+ irreversibleWords, irreversibleShort), readCommand, chooseName, localCheck, describe, fileSummary, playInfoQuery, bindBody, parseBindAnswer, readWindow (gets { name, maxPages, record, stage }:
// the stage is 'read-before-bind' or 'read-back'), rowsWithId, freshRows, observe, rowSummary, undo.

import crypto from 'node:crypto';
import { positiveInt } from '../../args.mjs';
import { sleep } from '../../cdp.mjs';
import { usageError } from '../../errors.mjs';
import { onInterrupt } from '../../interrupt.mjs';
import { OUTCOME, makeItem } from '../../outcome.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, stopOf, summarize, writeAttempts } from '../../write-plan.mjs';
import { PRECHECK_HELP } from '../../identity-guard.mjs';
import { checkAccountOption, qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { CSRF_MISSING, buildJsonPost, describeJsonPost, readPatiently } from './asset-common.mjs';
import { fileReader, hashFile, statMediaFile } from './media-file.mjs';
import { SHAPE_KEYS, buildCall, checkOutOption, getParts } from './material-write-common.mjs';
import { nameProblem, videoRuleProblem } from './media-rules.mjs';
import { QC_PATHS, uploadPlan } from './vod-protocol.mjs';
import { Credentials, Redactor } from './vod-secrets.mjs';
import { runVodStages } from './vod-stages.mjs';

// ---------------------------------------------------------------------------------------------------------------------------------
// Options and help

/** The stages `--until` names, in order. `public` is everything but the bind; `bind` is the whole run. */
/**
 * The waits before the reads of the play info: the page's loop is three reads, one second before each (media-spec-A 4.2); the reads that follow are this tool's own (review finding F6) — reads only,
 * harmless — because a big file may take longer than the page's three seconds to get an address, and a run that ends there leaves a public, unlisted VOD video and no way to bind it later.
 */
export const PLAY_INFO_WAITS_MS = Object.freeze([1000, 1000, 1000, 2500, 4000, 6000, 10000, 15000]);

/** The credentials are fetched again right before the commit when they are older than this (review finding F14). */
export const TOKEN_MAX_AGE_MS = 5 * 60 * 1000;

export const UNTIL_STAGES = Object.freeze(['token', 'apply', 'upload', 'commit', 'public', 'bind']);
/** Which plan stages each `--until` stage covers (the stages after the named one are skipped). */
const STAGE_GROUP = Object.freeze({
    token: ['token'], apply: ['apply'], upload: ['init', 'part', 'upload', 'finish'], commit: ['commit'], public: ['public', 'play-info', 'cover'], bind: ['read-before-bind', 'bind', 'read-back'],
});

export function parseUntil(opts) {
    if (opts.until === undefined) return null;
    if (!UNTIL_STAGES.includes(opts.until)) throw usageError(`--until must be one of ${UNTIL_STAGES.join(', ')} (got "${String(opts.until).slice(0, 30)}")`);
    return opts.until;
}

export const UNTIL_HELP = `  --until <stage>      stop cleanly after a stage (exit 0; the headline says STOPPED_ON_REQUEST; the result names the Vid and the store URI — no secret — and what is left on the platform):
                       token (the credentials were requested and thrown away) | apply (an upload session was opened) | upload (the data is on the store) | commit (a VOD video exists, in no
                       library) | public (it is public and its play info is ready) | bind (the whole run, the same as leaving --until out).
                       --until commit is the last stage that leaves the object unpublished; --until public publishes it (set-video-status-to-public is a write whose effect cannot be undone from this tool).
                       --until is not a pause button: every staged run is a new, independent run that repeats the earlier stages (a new apply, a new data upload, a new commit) and leaves its own VOD video, in no
                       library, that nothing in the tool or the page code can list or remove — so make ONE staged run, then the full run. The first real run of a command is --until commit, whose \`requests\`
                       block is compared with the spec
`;

export const EVIDENCE = 'EVIDENCE GRADE B, RUN FOR REAL ON 2026-10-14 (docs/VALIDATION.md section 61): these requests are built from saved page code of the uploader (two independent offline readings of the '
    + 'tools app\'s bundles and of an OLD copy of the VOD SDK, version 2.1.5; the copy the Vue pages really load was not saved). The VIDEO flow ran in full — the token, the apply, the data, the commit, set-public, '
    + 'the play info, the bind and the library read-back were accepted in the shapes of the spec, and the video row was then renamed, tagged and removed; the AUDIO flow ran only up to the commit, so its set-public, '
    + 'its bind and the read after a bind have NEVER run (and the bind cannot be undone). Beyond the spec the real runs showed one thing: the store host the apply names changes from one apply to the next '
    + '(names under snssdk.com, douyin.com and bytedancevod.com were seen). The multipart path ran for real on 2026-10-15 (a 20 MB portrait video, init, three parts, finish: accepted). Not run for real: a mov file, more than three parts, a new token after error 100026. A new kind of run is still '
    + '--until commit first, compared with the `requests` block of its result (names and sizes, no value).';

/** Why a target is blocked when the transport cannot send raw bytes (the shared change of the media upload, supportsBinary). */
export const BINARY_MISSING = 'the page transport of this build cannot send raw bytes (the media upload needs a transport with supportsBinary and requestMedia), so nothing can be sent';

/** The `--transport` lines of the help of the two media commands: what the shared write block says ("signed by the page") is true of the 千川 calls only. */
export const MEDIA_TRANSPORT_HELP = `  --transport <t>      page (the only one a write has): the 千川 API calls are made inside a logged-in 千川 tab of Chrome-Debug and signed by the page, the VOD and store calls from a fresh frame of that
                       tab, cookie-less and not signed by the page (see the end of this help); http is refused for this command (HTTP writes have never been verified)
${PRECHECK_HELP}`;

/**
 * The paragraph the help of the two media commands ends with, in place of the one the older 素材 write commands share (WRITE_TAIL_HELP), whose words are false for them: the page's SDK does not
 * sign every request (the VOD and store calls are made unsigned from a frame), X-CSRFToken IS sent with the 千川 POSTs, and a preview reads nothing (review findings S-12 and F2).
 */
export const MEDIA_TAIL_HELP = `
What is sent, and by what. The 千川 API calls of the flow (the token, set-video-status-to-public, the play info, the cover, the library reads and the bind) are made as asset-upload-image makes its calls: from inside the
logged-in 千川 tab with the page's own XHR, so that the page's security SDK adds its signature parameters; the request layer's own signature (qc-date, qc-key, qc-auth) is computed as the page computes it, and the POSTs carry
the X-CSRFToken of the tab's csrftoken cookie (a tab without that cookie blocks the run before anything is sent); qc-sid is not added, and whether the platform needs it has not been seen. The VOD and store calls (the
apply, the data, the commit) are made cookie-less and NOT signed by the page: from the native XMLHttpRequest of a fresh iframe of that tab, so that the page's security SDK adds nothing to them and cannot rewrite the URL a
signature covers; they carry only the uploader's own headers (the SigV4 headers of the VOD calls; the store's Authorization, Content-CRC32, X-Storage-U, the UploadHeader entries of the apply answer, Content-Type and
Content-Disposition). Every answer says in the \`requests\` block whether that frame's XHR was the browser's own (iframeXhrNative); once one says it is not, the requests that carry the store's Auth and the file, and the
commit, are not sent. --transport http is refused (a usage error): HTTP writes have never been verified.
The requests are built from the page's own front-end code (evidence grade B, cited in the source). What of it has really been run and read back is told in the command's source header and in docs/VALIDATION.md.
A preview (no --execute) sends nothing: not the token, not a library read; it checks the file on this machine and prints the plan of requests and the bind it would send. A run sends each request once and never retries it;
afterwards every target gets its own outcome: VERIFIED_SUCCESS (acknowledged and read back as requested), FAILED (refused, or nothing was sent), STATE_CONFLICT (the approved current value no longer holds; nothing was sent),
OBSERVED_DESIRED_STATE (the answer was not clean but a later read shows the requested state), ACCEPTED_UNVERIFIED (accepted, the read-back does not show it), CHANGED_WITH_SIDE_EFFECT, INDETERMINATE (sent, outcome unknown:
read the object before acting again) and NO_CHANGE_NEEDED. --out is checked before anything is made.
`;

/** The `--execute` lines of the help of the two media commands: the shared block says "reads are made", which a preview of these commands does not do (review finding F10). */
export const MEDIA_EXECUTE_HELP = `  --execute            write it. Without this flag nothing at all is sent: the run checks the file on this machine and shows the plan of requests and the bind it would send (not even the token is
                       requested). A run sends each request once and never retries it; afterwards the upload and the library row each get their own outcome. Who the session is can be checked first
                       with --expect-shop-id (see below); the tool adds no other gate.
`;

export const MEDIA_HELP_COMMON = `The VOD API hosts and the store host the platform names are called cookie-less from inside the 千川 tab, one request per DevTools call (a part is at most 20 MiB). The write base's
rules hold for the 千川 writes of the flow (set-public and the bind are runs of the base); the VOD requests are made and counted by the stage machine: \`platformWrites\` counts every non-GET request that
left, and the ApplyUploadInner GET, which opens an upload session on the platform, is listed in \`requests\` as write-like and is not counted. Each request is sent ONCE and never retried — not a part, not
the apply, not the commit, not the token, not set-video-status-to-public, not a bind (the page retries them) — and a failure stops the run and says which stage failed and what exists on the platform (an upload that stops after the commit
leaves a VOD video that is in no library). An interrupt while a request is in flight prints one line saying so; nothing is repeated.
The temporary credentials of the uploader are requested only with --execute, live in memory for the run, and are never printed, logged or stored; the platform's own words in a failure are shown with them removed.
${EVIDENCE}
`;

// ---------------------------------------------------------------------------------------------------------------------------------
// The records of the 千川 requests, and what a result may show of their answers

/** The key names an answer's shape may show for the 千川 calls of this flow: the protocol's words and the names the page's code reads. Any other key is <key>. */
export const QC_SHAPE_KEYS = new Set([
    ...SHAPE_KEYS, 'video', 'videoUrl', 'imageUrl', 'urlList', 'imageMode', 'width', 'height', 'duration', 'VideoInfos', 'PosterUrl', 'PosterUri', 'vidToMidMap', 'personalVideos', 'auditStatus',
    'materialDeliveryStatus', 'source', 'audioId', 'pageInfo', 'hasMore', 'itemId', 'materialId', 'fileName', 'createTime', 'aigc', 'isHitWhiteList', 'result', 'total',
]);

/** The STRUCTURE of a 千川 answer — key names from QC_SHAPE_KEYS, types, list lengths — never a value. */
export function qcShape(value, depth = 0) {
    if (value === null) return 'null';
    if (Array.isArray(value)) {
        if (value.length === 0) return 'list(0)';
        if (depth >= 6) return `list(${value.length})`;
        const kinds = [...new Set(value.slice(0, 5).map((x) => JSON.stringify(qcShape(x, depth + 1))))].map((k) => JSON.parse(k));
        return { list: value.length, of: kinds.length === 1 ? kinds[0] : kinds };
    }
    if (typeof value === 'object') {
        const entries = Object.entries(value);
        if (depth >= 6) return `object(${entries.length} keys)`;
        const out = Object.fromEntries(entries.slice(0, 12).map(([k, v]) => [QC_SHAPE_KEYS.has(k) ? k : '<key>', qcShape(v, depth + 1)]));
        if (entries.length > 12) out['…'] = `${entries.length - 12} more keys`;
        return out;
    }
    if (typeof value === 'string') return `text(${value.length})`;
    if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'number';
    return typeof value;
}

/** The masked record of a 千川 request that was built: method, path, query KEYS, header NAMES, body kind and size — no value. */
export function qcRecord(stage, request) {
    const url = new URL(request.url);
    return {
        stage, method: request.method, host: 'qianchuan', path: url.pathname, queryKeys: [...url.searchParams.keys()], headerNames: request.headers.map(([name]) => name),
        body: request.body === null || request.body === undefined ? { kind: 'none' } : { kind: 'json', bytes: Buffer.byteLength(request.body, 'utf8') }, writeLike: request.method === 'POST',
    };
}

const nonEmptyText = (v) => typeof v === 'string' && v !== '';

/** The sentence of the base's note that these commands replace: their restore is empty on purpose (spec.restoreWords says why). */
const BASE_RESTORE_WORDS = 'restore lists what each written target read before, to write back the other way.';
/** The sentence of the base's preview note that is not true of these commands: a preview of them sends nothing, it reads no target (review finding F10). */
const BASE_PREVIEW_WORDS = 'The preview read each target as it is now.';

/** finishWrite, with the base's generic words about restore replaced by what is true for this command (review finding S-07). */
function finishMedia(spec, args) {
    const finished = finishWrite(args);
    const note = finished.result?.note;
    if (typeof note === 'string' && note.includes(BASE_RESTORE_WORDS)) finished.result.note = note.replace(BASE_RESTORE_WORDS, spec.restoreWords);
    if (typeof finished.result?.note === 'string' && finished.result.note.includes(BASE_PREVIEW_WORDS)) finished.result.note = finished.result.note.replace(BASE_PREVIEW_WORDS, 'This preview sent no request at all (not the token, not a library read).');
    return finished;
}

/** The name the upload gets in the library: --name, else the file's own name with its extension (the page's default); one the page's name field takes, or a usage error. */
export function chooseLibraryName(given, facts) {
    const name = given === undefined ? facts.name : given;
    const problem = nameProblem(name);
    if (problem !== null) throw usageError(problem, given === undefined ? 'The file name is the default name: give --name.' : '');
    return name;
}

/** The most that is said of the platform's words: the whole text scrubbed of every secret, a run of six digits or more masked, THEN cut. */
const wordsOf = (redactor, text, max = 300) => redactor.words(text ?? '', max);

// ---------------------------------------------------------------------------------------------------------------------------------
// The plan of requests (shown by a preview and kept in a run's result)

/** The requests a run would make, in order. `until` marks the stages a run would not reach (`skipped`). */
export function requestPlan(spec, size, until) {
    const up = uploadPlan(size);
    const plan = [
        { stage: 'token', method: 'GET', host: 'qianchuan', path: QC_PATHS.token, credential: true, note: 'the temporary credentials of the uploader: a credential, requested only with --execute and kept in memory for the run' },
        { stage: 'apply', method: 'GET', host: 'vod-api', action: 'ApplyUploadInner', writeLike: true, note: 'opens an upload session on the platform: listed in `requests` as write-like, not counted in platformWrites (it is a GET)' },
        ...(up.direct
            ? [{ stage: 'upload', method: 'POST', host: 'store', direct: true, bytes: size, writeLike: true }]
            : [{ stage: 'init', method: 'POST', host: 'store', writeLike: true }, { stage: 'part', method: 'POST', host: 'store', count: up.parts.length, bytes: up.parts.map((p) => p.bytes), writeLike: true },
                { stage: 'finish', method: 'POST', host: 'store', writeLike: true }]),
        { stage: 'commit', method: 'POST', host: 'vod-api', action: 'CommitUploadInner', writeLike: true },
        { stage: 'public', method: 'POST', host: 'qianchuan', path: QC_PATHS.setPublic, writeLike: true },
        { stage: 'play-info', method: 'GET', host: 'qianchuan', path: QC_PATHS.playInfo, polls: "up to 8 reads: the page's 3, 1 s before each, then after 2.5, 4, 6, 10 and 15 s (reads only)" },
        ...(spec.cover ? [{ stage: 'cover', method: 'GET', host: 'qianchuan', path: QC_PATHS.coverInfo, conditional: 'only when the play info gives no cover address' }] : []),
        { stage: 'read-before-bind', method: 'GET', host: 'qianchuan', path: spec.listPath, note: `finds out whether the Vid is already in the ${spec.libraryLabel}` },
        { stage: 'bind', method: 'POST', host: 'qianchuan', path: spec.bindPath, writeLike: true, ...(spec.irreversible ? { irreversible: true } : {}) },
        { stage: 'read-back', method: 'GET', host: 'qianchuan', path: spec.listPath, waits: [2500, 4000, 6000], note: 'reads only; the bind is never repeated' },
    ];
    if (until === null || until === 'bind') return plan;
    const reached = new Set(UNTIL_STAGES.slice(0, UNTIL_STAGES.indexOf(until) + 1).flatMap((s) => STAGE_GROUP[s]));
    return plan.map((p) => (reached.has(p.stage) ? p : { ...p, skipped: true }));
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The interrupt line of a VOD request in flight

function interruptLine(spec, context) {
    const where = context.partNumber ? `part ${context.partNumber} of ${context.partCount}` : context.stage;
    return `[INTERRUPTED] a request of this ${spec.command} run was in flight (VOD upload, stage ${where}) and may have reached the platform in whole or in part; this tool made no retry and will make none. `
        + `The store may hold an unfinished upload or a VOD video that is in no library. Do NOT run the command again before reading the ${spec.libraryLabel} (qianchuan materials --type ${spec.kind}): a repeat is a second upload.\n`;
}

/**
 * The line the interrupt says for the RUN, from the progress variable (review finding S-08): where it is, what may exist on the platform, and what not to do. The per-request line above says which
 * request was in flight; this one says what the run has done by now — at every moment after the token, also in the pauses and the library reads, where no request is in flight and the operator would
 * otherwise get only the generic line, with no result and no --out file to read.
 */
function progressLine(spec, progress) {
    const label = spec.libraryLabel;
    const vid = progress.vid === null ? '' : ` (Vid ${progress.vid})`;
    const doNot = `Do NOT run the command again before reading the ${label} (${spec.readCommand}): a repeat is a second upload.`;
    const words = {
        upload: `no VOD video was committed by this run that it knows of; an upload session or stored data may exist on the platform. ${doNot}`,
        'commit-sent': `the commit was sent and its answer is not known: a VOD video may exist (its Vid is unknown), public or not, and it is in no ${label}. ${doNot}`,
        committed: `a VOD video${vid} is committed and not yet public; it is in no ${label}. ${doNot}`,
        'public-sent': `a VOD video${vid} is committed; set-video-status-to-public may have been sent, so it may be public; it is in no ${label}. ${doNot}`,
        public: `a VOD video${vid} is committed and public; the bind has NOT been sent; it is in no ${label}. ${doNot}`,
        'bind-sent': spec.irreversible
            ? `bind-${spec.kind}-to-owner has been sent: the ${spec.kind} MAY BE in ${label} and ${spec.irreversibleCaps}. Read ${label} (${spec.readCommand}) before anything else and do NOT run the command again: a repeat is a second upload and a second irreversible bind.`
            : `bind-${spec.kind}-to-owner has been sent: the ${spec.kind} MAY BE in the ${label} (way back, once it is read there: qianchuan material-delete --type video --id <its materialId>). Read the ${label} (${spec.readCommand}) before anything else and do NOT run the command again: a repeat is a second upload and bind.`,
    };
    return `[INTERRUPTED] ${spec.command}: ${words[progress.phase] ?? words.upload}\n`;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The flow

/** The upload item: what happened to the file up to the library. */
const uploadItem = (outcome, detail, extra = {}) => makeItem('vid', 'new-upload', { currentValue: '(not uploaded)', desiredValue: 'uploaded', unlocated: false, blocked: false, outcome, detail, ...extra });

const failedOutcome = (kind) => (kind === 'unknown' || kind === 'shape' ? OUTCOME.INDETERMINATE : OUTCOME.FAILED);

/** Runs one upload: video or audio, by `spec`. Resolves with the command's { exitCode, result, printIfOutFails } like any write command. */
export async function runMediaUpload(spec, opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked.
    checkAccountOption(opts);
    const facts = statMediaFile(opts.file);
    const name = spec.chooseName(opts.name, facts);
    const until = parseUntil(opts);
    const maxPages = positiveInt(opts, 'max-pages', 3);
    checkOutOption(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanWriteContext(t, opts);
        const { csrf } = account;
        const local = spec.localCheck(facts);
        const blocked = local.problem !== null ? local.problem.words : t.supportsBinary !== true ? BINARY_MISSING : typeof csrf !== 'string' || csrf === '' ? CSRF_MISSING : null;
        if (blocked !== null && local.problem === null) ctx.note?.(`note: ${blocked}`);
        if (local.note) ctx.note?.(`note: ${local.note}`);
        if (spec.irreversible) ctx.note?.(`note: ${spec.irreversibleWords}`);
        let hash = null;
        if (local.problem === null) {
            try {
                hash = await hashFile(facts);
            } catch (err) {
                throw usageError(`--file: ${err.message}`);
            }
        }
        const plan = requestPlan(spec, facts.size, until);
        const base = {
            file: spec.fileSummary(facts, local, hash), library: { name, maxPages }, plan, evidence: EVIDENCE,
            transportCapability: { rawBytes: t.supportsBinary === true, csrfToken: typeof csrf === 'string' && csrf !== '' },
            ...(until !== null && until !== 'bind' ? { stopsAfter: until } : {}),
            ...(local.problem !== null ? { refusedBy: { rule: local.problem.rule, source: local.problem.source, words: local.problem.words, ...(local.problem.code ? { code: local.problem.code } : {}) } } : {}),
            ...(local.note ? { fileNote: local.note } : {}),
            ...(spec.irreversible ? { irreversible: spec.irreversibleWords } : {}),
        };
        // A preview, and a run whose file or transport is refused up front: the base's own run (a blocked target is FAILED, nothing sent).
        if (!opts.execute || blocked !== null) {
            const firstPlan = {
                id: 'new-upload', current: '(not uploaded)', desired: 'uploaded',
                ...(blocked === null
                    ? { previewDetail: `will upload "${facts.name}" (${facts.size} bytes${spec.describe(local)}) and bind it into the ${spec.libraryLabel} as "${name}"${spec.irreversible ? `. ${spec.irreversibleShort}` : ''}${local.note ? `. NOTE: ${local.note}` : ''}` }
                    : { blocked }),
            };
            const run = await runWritePlan({
                execute: opts.execute, plans: [firstPlan], idKind: 'vid', endpointName: spec.bindEndpoint, attempts: () => writeAttempts(t),
                describeRequest: () => describeJsonPost(account, spec.bindPath, spec.bindBody(name, '<the Vid of the commit answer>')),
                send: async () => { throw new Error('unreachable: a preview and a refused target never send'); }, parse: (data, o) => parseWriteResponse({}, { ...o, idKind: 'vid' }), restorable: false, maxTargets: 1,
            });
            return finishMedia(spec, { site, command: spec.command, execute: opts.execute, run, ctx, extra: base });
        }
        return await executeUpload({ spec, t, site, account, ctx, facts, local, name, until, maxPages, hash, plan, base });
    } finally {
        t.close();
    }
}

/** Everything a real run does after the checks. */
async function executeUpload(args) {
    // where the run is, for the interrupt: a hook that lives from the token on (the per-request lines of the VOD stages and of the write base stay beside it)
    const progress = { phase: 'upload', vid: null };
    const hook = { off: null };
    try {
        return await executeUploadSteps(args, progress, hook);
    } finally {
        hook.off?.();
    }
}

async function executeUploadSteps({ spec, t, site, account, ctx, facts, local, name, until, maxPages, hash, plan, base }, progress, hook) {
    const { csrf } = account;
    const trail = [];
    const redactor = new Redactor();
    const anomalies = [];
    const pause = ctx.sleep ?? sleep;
    let platformWrites = 0;
    const writeLikeLeft = () => trail.some((r) => r.writeLike === true && r.left !== false);
    const extraOf = (more = {}) => ({ ...base, requests: trail, ...more });

    /** The result of a run that ended before the library: one upload item, and the stop if a wall or a login ended it. */
    const ended = (item, { stop = null, more = {} } = {}) => finishMedia(spec, {
        site, command: spec.command, execute: true, ctx, extra: extraOf(more),
        run: { items: [item], summary: summarize([item]), executed: true, platformWrites, anomalies, restore: [], stop },
    });
    const failItem = (stage, kind, message, exists, extra = {}) => uploadItem(failedOutcome(kind), `stage ${stage}: ${message}. On the platform: ${exists}.`, { notSent: !writeLikeLeft(), ...extra });

    /** A run that stopped where the operator asked: exit 0, its own headline, one note on stderr. */
    const stoppedRun = ({ after, exists, more }) => {
        const item = uploadItem(OUTCOME.ACCEPTED_UNVERIFIED, `stopped on request after ${after} (--until ${after}): ${exists}`, { notSent: platformWrites === 0 && !writeLikeLeft() });
        ctx.note?.(`note: stopped on request after ${after} (--until ${after}); ${exists}`);
        const result = {
            site: site.id, command: spec.command, executed: true, overall: 'STOPPED_ON_REQUEST', platformWrites,
            summary: { overall: 'STOPPED_ON_REQUEST', counts: summarize([item]).counts, wroteToPlatform: platformWrites > 0 }, items: [item], restore: [],
            ...(anomalies.length ? { anomalies } : {}), note: `stopped on request after ${after} (--until ${after}); nothing after that stage was sent. ${exists}.`,
            ...extraOf({ stoppedOnRequest: { after, exists }, ...more }),
        };
        return { exitCode: 0, result, printIfOutFails: true };
    };

    // ---- 1. the token (a read; a credential)
    const tokenRequest = buildCall(getParts(account, QC_PATHS.token, {}));
    const tokenRecord = { ...qcRecord('token', tokenRequest), left: true };
    let tokenJson;
    try {
        tokenJson = await readJson(t, site, tokenRequest, { what: 'the auth-key request' });
    } catch (err) {
        tokenRecord.outcome = 'failed';
        trail.push(tokenRecord);
        const stop = stopOf(err);
        const message = wordsOf(redactor, err?.message ?? err);
        return ended(failItem('token', 'refused', message, 'nothing: no credentials were obtained and nothing was sent to the VOD store'),
            { stop: stop === null ? null : { kind: stop, requestSent: false, message }, more: { failedAt: { stage: 'token' } } });
    }
    tokenRecord.outcome = 'ok';
    tokenRecord.answerShape = qcShape(tokenJson);
    trail.push(tokenRecord);
    const tokenResult = tokenJson?.data?.result;
    // the NAMES of the keys the answer carries (not the values): a first real run learns what else the platform sends (an expiry?)
    const tokenInfo = {
        keys: tokenResult !== null && typeof tokenResult === 'object' && !Array.isArray(tokenResult) ? Object.keys(tokenResult).filter((k) => /^[A-Za-z0-9_]{1,40}$/.test(k)).sort().slice(0, 20) : [],
    };
    const parsedToken = Credentials.fromTokenResult(tokenResult);
    if (!parsedToken.ok) {
        return ended(failItem('token', 'refused', `the auth-key answer does not carry the credentials the uploader reads (${parsedToken.problems.join('; ')})`, 'nothing: nothing was sent to the VOD store'),
            { more: { failedAt: { stage: 'token' }, tokenAnswer: tokenInfo } });
    }
    const { credentials } = parsedToken;
    redactor.add(...credentials.secretValues());
    const clock = ctx.now ?? Date.now;
    let tokenAt = clock();
    let refreshStop = null;
    let credentialsRefreshed = false;
    if (until === 'token') {
        return stoppedRun({ after: 'token', exists: 'nothing is left on the platform: the credentials were requested and thrown away (they expire on their own)', more: { tokenAnswer: tokenInfo } });
    }
    hook.off = onInterrupt(({ write } = {}) => {
        try { (write ?? ((text) => process.stderr.write(text)))(progressLine(spec, progress)); } catch { /* the terminal is gone */ }
    });

    // ---- 2. the VOD stages
    const reader = fileReader(facts);
    const sentHash = crypto.createHash('sha256');
    let sentBytes = 0;
    let inOrder = true;
    const readRange = (start, end) => {
        const bytes = reader.readRange(start, end);
        if (start === sentBytes) {
            sentHash.update(bytes);
            sentBytes = end;
        } else {
            inOrder = false;
        }
        return bytes;
    };
    const send = async (request, context) => {
        if (context.stage === 'commit') progress.phase = 'commit-sent';
        const off = onInterrupt(({ write } = {}) => {
            try { (write ?? ((text) => process.stderr.write(text)))(interruptLine(spec, context)); } catch { /* the terminal is gone */ }
        });
        try {
            // a store request is held to the host the apply answer NAMED (the stage machine hands it over), not to any host under a suffix and not to a host read back from the request itself
            return await t.requestMedia(request, { timeoutMs: request.timeoutMs, purpose: `media-${request.stage}`, uploadHost: request.hostClass === 'store' ? (context.uploadHost ?? null) : null });
        } catch (err) {
            // thrown after the request was handed to the page: it may have left; thrown before: it did not
            return err?.outcomeUnknown === true ? { sent: true, outcomeUnknown: true, error: String(err?.message ?? err) } : { sent: false, error: String(err?.message ?? err) };
        } finally {
            off();
        }
    };
    /** The token again, a read, when the first one is older than TOKEN_MAX_AGE_MS: the stage machine asks right before the commit (review finding F14). */
    const refreshCredentials = async () => {
        if (clock() - tokenAt <= TOKEN_MAX_AGE_MS) return null;
        const request = buildCall(getParts(account, QC_PATHS.token, {}));
        const record = { ...qcRecord('token', request), left: true, again: true };
        try {
            const json = await readJson(t, site, request, { what: 'the auth-key request (again, before the commit)' });
            record.outcome = 'ok';
            record.answerShape = qcShape(json);
            const parsed = Credentials.fromTokenResult(json?.data?.result);
            if (!parsed.ok) return { record, error: `the answer does not carry the credentials the uploader reads (${parsed.problems.join('; ')})` };
            tokenAt = clock();
            credentialsRefreshed = true;
            return { record, credentials: parsed.credentials };
        } catch (err) {
            record.outcome = 'failed';
            const stop = stopOf(err);
            if (stop !== null) refreshStop = { kind: stop, message: wordsOf(redactor, err?.message ?? err) };
            return { record, error: wordsOf(redactor, err?.message ?? err) };
        }
    };
    let vod;
    try {
        vod = await runVodStages({
            size: facts.size, readRange, credentials, userId: account.aavid, send, redactor, now: Date.now, random: Math.random, stopAfter: until === 'apply' ? 'apply' : until === 'upload' ? 'upload' : null, refreshCredentials,
            beforeCommit: () => {
                if (!inOrder || sentBytes !== facts.size) return 'the bytes that were sent are not all of the file, in order, so the upload is not committed';
                return sentHash.digest('hex') === hash ? null : 'the bytes that were sent are not the bytes that were checked (the file changed while it was uploaded), so the upload is not committed';
            },
        });
    } finally {
        reader.close();
    }
    trail.push(...vod.requests);
    platformWrites += vod.writes;
    const vodInfo = (extra = {}) => ({
        ...(vod.apply === null ? {} : { storeUri: vod.apply.storeUri, uploadHost: vod.apply.host, nodeCount: vod.apply.nodeCount, uploadHeaderNames: vod.apply.uploadHeaderNames }),
        ...(vod.upload === null ? {} : { direct: vod.upload.direct, parts: vod.upload.parts, bytes: vod.upload.bytes }),
        ...(vod.commit === null ? {} : { vid: vod.commit.vid, isDuplicate: vod.commit.isDuplicate, metaPresent: vod.commit.meta !== null }), reached: vod.reached, exists: vod.exists, ...(credentialsRefreshed ? { credentialsRefreshed: true } : {}), ...extra,
    });
    if (vod.status === 'failed') {
        const f = vod.failure;
        // a wall from the VOD or store host: stop sending to this platform (exit 76); the request may have been processed
        const stop = f.wall === true ? { kind: 'wall', requestSent: f.left, message: f.message }
            : f.stage === 'commit' && refreshStop !== null ? { kind: refreshStop.kind, requestSent: false, message: refreshStop.message } : null;
        return ended(failItem(`${f.stage}${f.partNumber ? ` (part ${f.partNumber})` : ''}`, f.kind, f.message, vod.exists),
            { stop, more: { failedAt: { stage: f.stage, kind: f.kind, ...(f.partNumber ? { partNumber: f.partNumber } : {}), requestLeft: f.left, ...(f.answerShape === undefined ? {} : { answerShape: f.answerShape }) }, upload: vodInfo(), tokenAnswer: tokenInfo } });
    }
    if (vod.status === 'stopped') return stoppedRun({ after: until, exists: vod.exists, more: { upload: vodInfo(), tokenAnswer: tokenInfo } });
    const { vid, isDuplicate } = vod.commit;
    progress.phase = 'committed';
    progress.vid = vid;

    // ---- 3. the stored object is the file that was sent (both commands; review finding S-05): the platform's own count of its bytes, when it gives one, is the number of bytes this tool sent
    const storedSize = vod.commit.meta?.size ?? null;
    if (storedSize !== null && storedSize !== facts.size) {
        return ended(failItem('commit', 'refused', `the platform's own measure of the stored object (VideoMeta.Size) is ${storedSize} bytes and this tool sent ${facts.size} bytes: the stored object is not the file that was sent, so it is not made public or bound`,
            `a VOD video (Vid ${vid}) exists, committed, not public (set-public was not sent) and in no library`),
        { more: { failedAt: { stage: 'meta', rule: 'stored-size', storedBytes: storedSize, sentBytes: facts.size }, upload: vodInfo({ exists: `a VOD video (Vid ${vid}) exists, committed, not public (set-public was not sent) and in no library` }), tokenAnswer: tokenInfo } });
    }

    // ---- 3b. the page's rules over the platform's measure (video)
    let metaFrom = null;
    let platformMeta = null;
    if (spec.metaRules) {
        let measure = vod.commit.meta;
        metaFrom = 'platform';
        if (measure !== null && measure.width === 480 && measure.height === 360 && !measure.bitrate && local.measure) {
            // the page re-measures such a video in the browser (T100 @12844) and uses that; the local boxes stand in
            measure = local.measure;
            metaFrom = 'local file (the platform measured 480x360 with no bitrate: the page treats that as a placeholder)';
        }
        platformMeta = measure;
        if (measure === null) {
            return ended(failItem('commit', 'refused', 'the commit answer carries no VideoMeta, so the page\'s rules cannot be applied to the platform\'s measure', `a VOD video (Vid ${vid}) exists, committed, not public and in no library`),
                { more: { failedAt: { stage: 'meta' }, upload: vodInfo({ metaFrom: 'none' }), tokenAnswer: tokenInfo } });
        }
        const broken = videoRuleProblem(measure);
        if (broken !== null) {
            return ended(failItem('commit', 'refused', `the platform's measure of the video does not fit the page's rules: ${broken.words}`,
                `a VOD video (Vid ${vid}) exists, committed, not public (set-public was not sent) and in no library; the platform measured ${measure.width}x${measure.height}, ${measure.duration} s, ${measure.bitrate} bit/s`),
            { more: { failedAt: { stage: 'meta', rule: broken.rule }, upload: vodInfo({ platformMeta: measure, metaFrom }), tokenAnswer: tokenInfo } });
        }
    }
    const done = (extra = {}) => vodInfo({ ...(platformMeta === null ? {} : { platformMeta, metaFrom }), ...extra });
    if (until === 'commit') return stoppedRun({ after: 'commit', exists: vod.exists, more: { upload: done(), tokenAnswer: tokenInfo } });
    if (!spec.metaRules && (vod.commit.meta === null || vod.commit.meta.size === null)) {
        // an audio has no rules to apply to a measure, but the measure's SIZE is the only thing that tells the stored object from the file that was sent: without it nothing is made public or bound (review finding S-05; an empty VideoMeta is no measure either)
        return ended(failItem('commit', 'refused', 'the commit answer carries no VideoMeta.Size, so this tool cannot check that the stored object is the file it sent (an audio has no other measure of it); nothing was made public or bound. '
            + 'Run the command with --until commit to see what the commit of an audio answers',
        `a VOD video (Vid ${vid}) exists, committed, not public (set-public was not sent) and in no library`),
        { more: { failedAt: { stage: 'meta', rule: 'no-video-meta' }, upload: done({ exists: `a VOD video (Vid ${vid}) exists, committed, not public (set-public was not sent) and in no library` }), tokenAnswer: tokenInfo } });
    }

    // ---- 4. set public: one write run of the base
    progress.phase = 'public-sent';
    const publicBody = { vid };
    const publicRecord = { ...qcRecord('public', buildJsonPost(account, QC_PATHS.setPublic, publicBody, { csrf })), left: true };
    const publicRun = await runWritePlan({
        execute: true, plans: [{ id: vid, current: '(not public)', desired: 'public', idInRequest: true, previewDetail: 'will make the VOD video public' }], idKind: 'vid', endpointName: 'set-video-status-to-public',
        attempts: () => writeAttempts(t), describeRequest: () => describeJsonPost(account, QC_PATHS.setPublic, publicBody),
        send: () => sendWrite(t, site, buildJsonPost(account, QC_PATHS.setPublic, publicBody, { csrf })), parse: (data, o) => parseWriteResponse({}, { ...o, idKind: 'vid' }), restorable: false, maxTargets: 1,
    });
    platformWrites += publicRun.platformWrites;
    anomalies.push(...(publicRun.anomalies ?? []));
    publicRecord.left = publicRun.platformWrites > 0;
    publicRecord.outcome = publicRun.items[0].outcome;
    trail.push(publicRecord);
    if (publicRun.items[0].outcome !== OUTCOME.ACCEPTED_UNVERIFIED || publicRun.stop) {
        const item = publicRun.items[0];
        const refused = item.outcome === OUTCOME.FAILED;
        const publicNow = `a VOD video (Vid ${vid}) exists, committed; set-video-status-to-public ${refused ? 'was refused' : 'may have been applied'}: it is ${refused ? 'not public' : 'perhaps public'}; it is in no ${spec.libraryLabel}`;
        return ended(uploadItem(refused ? OUTCOME.FAILED : OUTCOME.INDETERMINATE,
            `stage public: ${wordsOf(redactor, item.detail)}. On the platform: a VOD video (Vid ${vid}) exists, committed and measured, in no library; whether it is public is ${refused ? 'not so' : 'unknown'}.`, { notSent: false }),
        { stop: publicRun.stop, more: { failedAt: { stage: 'public' }, upload: done({ exists: publicNow }), tokenAnswer: tokenInfo } });
    }

    // ---- 5. play info (reads), then the cover (video)
    progress.phase = 'public';
    const publicNow = `a VOD video (Vid ${vid}) exists, committed and public (set-video-status-to-public was accepted); it is in no ${spec.libraryLabel} yet`;
    let playUrl = null;
    let coverUrl = null;
    for (let attempt = 1; attempt <= PLAY_INFO_WAITS_MS.length && playUrl === null; attempt += 1) {
        await pause(PLAY_INFO_WAITS_MS[attempt - 1]);
        const request = buildCall(getParts(account, QC_PATHS.playInfo, spec.playInfoQuery(vid)));
        const record = { ...qcRecord('play-info', request), left: true, attempt };
        try {
            const json = await readJson(t, site, request, { what: 'the get-video-play-info request' });
            const video = json?.data?.video;
            record.answerShape = qcShape(json);
            record.outcome = nonEmptyText(video?.videoUrl?.urlList?.[0]) ? 'ready' : 'not-ready';
            if (record.outcome === 'ready') {
                playUrl = video.videoUrl.urlList[0];
                if (nonEmptyText(video?.imageUrl?.urlList?.[0])) coverUrl = video.imageUrl.urlList[0];
            }
            trail.push(record);
        } catch (err) {
            record.outcome = 'error';
            trail.push(record);
            const stop = stopOf(err);
            if (stop !== null) {
                const message = wordsOf(redactor, err.message);
                return ended(uploadItem(OUTCOME.ACCEPTED_UNVERIFIED, `stage play-info: ${message}. On the platform: a VOD video (Vid ${vid}) exists, public, in no library.`, { notSent: false }),
                    { stop: { kind: stop, requestSent: false, message }, more: { failedAt: { stage: 'play-info' }, upload: done({ exists: publicNow }), tokenAnswer: tokenInfo } });
            }
            // the page treats an answer with a failing status code as "not ready yet" and asks again
        }
    }
    if (playUrl === null) {
        return ended(failItem('play-info', 'refused', `the platform gave no play address within ${PLAY_INFO_WAITS_MS.length} reads (the page's 3, 1 s apart, then after 2.5, 4, 6, 10 and 15 s; the page would show 上传失败（ 获取素材信息失败 ），请重新上传 after its 3 and bind nothing)`,
            `a VOD video (Vid ${vid}) exists, committed, public (set-public was accepted) and in no library`), { more: { failedAt: { stage: 'play-info' }, upload: done({ exists: publicNow }), tokenAnswer: tokenInfo } });
    }
    if (spec.cover && coverUrl === null) {
        const request = buildCall(getParts(account, QC_PATHS.coverInfo, { vid }));
        const record = { ...qcRecord('cover', request), left: true };
        let stopped = null;
        try {
            const json = await readJson(t, site, request, { what: 'the MGetPlayInfosV2 request' });
            const info = json?.data?.VideoInfos?.[vid];
            record.answerShape = qcShape(json);
            // the cover is the PosterUrl, as the page takes it (T100 @14108: `urlList = e.PosterUrl ? [e.PosterUrl] : []`); a PosterUri alone is not an address the page would accept (review finding F1)
            coverUrl = nonEmptyText(info?.PosterUrl) ? info.PosterUrl : null;
            record.outcome = coverUrl === null ? 'none' : 'ok';
        } catch (err) {
            record.outcome = 'error';
            stopped = stopOf(err) === null ? null : { kind: stopOf(err), requestSent: false, message: wordsOf(redactor, err.message) };
        }
        trail.push(record);
        if (stopped !== null) {
            return ended(uploadItem(OUTCOME.ACCEPTED_UNVERIFIED, `stage cover: ${stopped.message}. On the platform: a VOD video (Vid ${vid}) exists, public, in no library.`, { notSent: false }),
                { stop: stopped, more: { failedAt: { stage: 'cover' }, upload: done({ exists: publicNow }), tokenAnswer: tokenInfo } });
        }
        if (coverUrl === null) {
            return ended(failItem('cover', 'refused', 'the platform has no cover for the video (the page needs one: 上传失败（ 获取素材信息失败 ），请重新上传)',
                `a VOD video (Vid ${vid}) exists, committed, public and in no library`), { more: { failedAt: { stage: 'cover' }, upload: done({ exists: publicNow }), tokenAnswer: tokenInfo } });
        }
    }
    const readyInfo = done({ playInfoReads: trail.filter((r) => r.stage === 'play-info').length, exists: publicNow });
    if (until === 'public') {
        return stoppedRun({ after: 'public', exists: `the VOD video (Vid ${vid}) is committed, public and its play info is ready; it is in no ${spec.libraryLabel}`, more: { upload: readyInfo, tokenAnswer: tokenInfo } });
    }

    // ---- 6. the library: before, the bind, the patient read-back
    return bindIntoLibrary({
        spec, t, site, account, ctx, facts, name, maxPages, vid, isDuplicate, progress, trail, anomalies, redactor, pause, csrf, platformWrites, extraOf: ({ exists, ...more } = {}) => extraOf({ upload: exists === undefined ? readyInfo : { ...readyInfo, exists }, tokenAnswer: tokenInfo, ...more }),
    });
}

/**
 * Why the bind is not sent when the read of the library before it did not come to a clean end and the commit does not say the upload is new: the words of the refused target and of `next`.
 * The Vid may already be bound — the platform hands back the Vid of an earlier identical upload (IsDuplicate) — and a second bind of it cannot be undone for an audio and would make a second row for a video.
 */
function bindRefusal(spec, { before, maxPages, isDuplicate }) {
    const read = `${spec.windowWords} did not come to a clean end (--max-pages ${maxPages}: ${before.pages} page${before.pages === 1 ? '' : 's'} read, and the platform said there are more rows or a row came twice)`;
    const why = isDuplicate === true ? 'the commit says this upload is a duplicate of an earlier one' : 'the commit did not say whether this upload is a duplicate of an earlier one';
    const effect = spec.irreversible ? 'cannot be undone' : 'would make a second row';
    const words = `${read}, and ${why}: this Vid may be in the ${spec.libraryLabel} already, and a second bind of it ${effect}. Nothing was bound. Raise --max-pages so that the read reaches the end, or read it yourself (${spec.readCommand})`;
    return {
        words,
        next: `${words}; then run the command again — a run again is a second upload (the one just made stays: a VOD video that is public and in no library)`,
    };
}

/**
 * What is left on the platform once the bind phase was entered (review finding S-07) — never the sentence of the commit, which says "in no library yet". The audio bind cannot be undone, and
 * a bind that was sent and whose row was not seen may well have been applied.
 */
function boundExists(spec, { vid, wroteBind, bindRefused, created, existing, refusedBind, undo }) {
    const label = spec.libraryLabel;
    const call = `bind-${spec.kind}-to-owner`;
    const committed = `the VOD video (Vid ${vid}) is committed and public`;
    if (!wroteBind) {
        if (existing.length > 0) return `the ${label} already held a row with the Vid (see alreadyInLibrary); no bind was sent; ${committed}`;
        if (refusedBind !== null) return `${committed}; the bind was refused before it was sent (see the bind item), so it is in no ${label} unless it was there before`;
        return `${committed}; the bind was not sent (see the bind item), so it is in no ${label} unless it was there before`;
    }
    if (bindRefused) return `${call} was sent and the platform REFUSED it: ${committed}, in no ${label}`;
    if (created !== null) {
        return spec.irreversible
            ? `${call} was sent and the ${label} holds ONE new row that carries the Vid: the ${spec.kind} IS in ${label}, and ${spec.irreversibleCaps}`
            : `${call} was sent and the ${label} holds ONE new row that carries the Vid: the ${spec.kind} IS in the ${label}; way back: ${undo}`;
    }
    return spec.irreversible
        ? `${call} was sent and no single new row that carries the Vid was seen in the rows read: the ${spec.kind} MAY be in ${label} — read it before anything else (${spec.readCommand}); ${spec.irreversibleCaps}: if it is there it stays`
        : `${call} was sent and no single new row that carries the Vid was seen in the rows read: the ${spec.kind} MAY be in the ${label} — read it before anything else (${spec.readCommand}); if it is there, its way back is qianchuan material-delete --type video --id <its materialId> (it unbinds; the stored file stays)`;
}

/** The library part of the flow. */
async function bindIntoLibrary({ spec, t, site, account, ctx, facts, name, maxPages, vid, isDuplicate, progress, trail, anomalies, redactor, pause, csrf, platformWrites, extraOf }) {
    const uploadDone = (outcome, detail, extra = {}) => uploadItem(outcome, detail, { notSent: false, ...extra });
    const windowOf = async (stage) => {
        const reads = [];
        try {
            return await spec.readWindow(t, account, { name, maxPages, record: (r) => reads.push(r), stage });
        } finally {
            for (const r of reads) trail.push({ stage, ...r });
        }
    };
    // the library first: is the Vid already there?
    let before;
    try {
        before = await windowOf('read-before-bind');
    } catch (err) {
        const kind = stopOf(err);
        const said = wordsOf(redactor, err?.message ?? err);
        const item = uploadDone(OUTCOME.ACCEPTED_UNVERIFIED, `the upload reached the platform and is bound to nothing: the ${spec.libraryLabel} could not be read before the bind (${said}); nothing was bound. On the platform: a VOD video (Vid ${vid}) exists, public, in no library`);
        return finishMedia(spec, {
            site, command: spec.command, execute: true, ctx,
            extra: extraOf({
                exists: `the VOD video (Vid ${vid}) is committed and public; the bind was not sent (the ${spec.libraryLabel} could not be read before it); it is in no ${spec.libraryLabel} unless it was there before`,
                bind: { sent: false, reason: `the ${spec.libraryLabel} could not be read before the bind (${said}); nothing was bound` },
                next: `read the ${spec.libraryLabel} (qianchuan materials --type ${spec.kind}) and run this command again only if the ${spec.kind} is not there`,
            }),
            run: { items: [item], summary: summarize([item]), executed: true, platformWrites, anomalies, restore: [], stop: kind === null ? null : { kind, requestSent: false, message: said } },
        });
    }
    const existing = spec.rowsWithId(before.rows, vid);
    const bindBody = spec.bindBody(name, vid);
    const bindId = `new-${spec.kind}`;
    // The only proof that the Vid is not in the library already is the read just made. When it did not come to a clean end (the platform said there is more than --max-pages reads) and the
    // commit does not say the upload is NEW (IsDuplicate false), the Vid may be bound already and a second bind of it is unsafe: refused before it is sent (review findings S-04 and F3).
    const refusedBind = existing.length === 0 && !before.complete && isDuplicate !== false ? bindRefusal(spec, { before, maxPages, isDuplicate }) : null;
    const bindPlan = {
        id: bindId, current: existing.length ? 'in-library' : '(not in the library)', desired: 'in-library', noChange: existing.length > 0,
        ...(refusedBind === null ? { previewDetail: `will bind the uploaded ${spec.kind} into the ${spec.libraryLabel} as "${name}"` } : { blocked: refusedBind.words }),
    };
    const bindRecord = { ...qcRecord('bind', buildJsonPost(account, spec.bindPath, bindBody, { csrf })), left: false };
    let observed = null;
    let bindRefused = false;
    const bindRun = await runWritePlan({
        execute: true, plans: [bindPlan], idKind: 'id', endpointName: spec.bindEndpoint, attempts: () => writeAttempts(t), describeRequest: () => describeJsonPost(account, spec.bindPath, bindBody),
        send: async () => {
            trail.push(bindRecord);
            progress.phase = 'bind-sent';
            try {
                return await sendWrite(t, site, buildJsonPost(account, spec.bindPath, bindBody, { csrf }));
            } catch (err) {
                bindRefused = err?.kind === 'refused';
                throw err;
            }
        },
        parse: spec.parseBindAnswer,
        verify: async () => {
            // the list lags behind the bind: while no new row carries the Vid the library is read again after a wait (reads only). A bind the platform refused applied nothing: no wait.
            const { result: after, reads } = await readPatiently(() => windowOf('read-back'), (window) => bindRefused || spec.freshRows(before, window, vid).length > 0, { pause });
            observed = spec.observe({ before, after, vid, name, size: facts.size });
            if (reads > 1) observed.window = { ...observed.window, reads };
            return new Map([[bindId, observed]]);
        },
        readValue: (o) => o.value, restorable: false, maxTargets: 1,
    });
    const bindItem = bindRun.items[0];
    const wroteBind = bindRun.platformWrites > 0;
    bindRecord.left = wroteBind;
    bindRecord.outcome = bindItem.outcome;
    const created = observed?.row ?? null;
    const readBackNotes = observed?.notes ?? [];
    for (const n of readBackNotes) ctx.note?.(`note: ${n}`);
    const proof = `the upload was accepted, ${spec.metaRules ? 'the platform\'s measure fits the page\'s rules, ' : ''}the VOD video is public and its play info was ready, and the ${spec.libraryLabel} read after the bind holds ONE new row that carries its Vid: that row is the proof of the upload`;
    const unproven = existing.length > 0
        ? `the ${spec.libraryLabel} already held a row that carries this Vid before the bind step (see alreadyInLibrary), so the bind step sent nothing and no new row exists to prove the upload; the upload requests themselves WERE sent`
        : `the bind step's read-back of the ${spec.libraryLabel} did not show exactly one new row that carries this Vid, so the upload is not proven either`;
    const first = created !== null
        ? uploadDone(OUTCOME.VERIFIED_SUCCESS, proof, { observedValue: 'uploaded' })
        : refusedBind !== null
            ? uploadDone(OUTCOME.ACCEPTED_UNVERIFIED, `the VOD upload, the commit, set-public and the play info all answered cleanly; the bind was REFUSED before it was sent (see the next item), so nothing proves the upload and nothing was made in the ${spec.libraryLabel}`)
            : uploadDone(OUTCOME.ACCEPTED_UNVERIFIED, `the VOD upload, the commit, set-public and the play info all answered cleanly; ${unproven}`);
    const items = [first, ...bindRun.items];
    const sentAsDescribed = wroteBind ? bindRun.sentAsDescribed : undefined;
    const run = {
        items, summary: summarize(items), executed: true, platformWrites: platformWrites + bindRun.platformWrites, anomalies: [...anomalies, ...(bindRun.anomalies ?? [])], restore: [...(bindRun.restore ?? [])],
        stop: bindRun.stop ?? null, ...(bindRun.request ? { request: bindRun.request } : {}), ...(typeof sentAsDescribed === 'boolean' ? { sentAsDescribed } : {}), ...(bindRun.notes?.length ? { notes: bindRun.notes } : {}),
    };
    const undo = created === null ? undefined : spec.undo(created);
    return finishMedia(spec, {
        site, command: spec.command, execute: true, run, ctx,
        extra: extraOf({
            exists: boundExists(spec, { vid, wroteBind, bindRefused, created, existing, refusedBind, undo }),
            bind: { sent: wroteBind, ...(refusedBind === null ? {} : { reason: refusedBind.words }), ...(bindRun.request ? { request: bindRun.request } : {}) },
            library: {
                name, maxPages, beforeWindow: { pages: before.pages, complete: before.complete, ...(before.repeated > 0 ? { repeatedRows: before.repeated } : {}), ...(before.searched === undefined ? {} : { searched: before.searched }) },
                ...(observed === null ? {} : { afterWindow: observed.window }),
            },
            ...(existing.length ? { alreadyInLibrary: existing.map(spec.rowSummary) } : {}),
            ...(created === null ? {} : { createdRow: created }),
            ...(readBackNotes.length === 0 ? {} : { readBackNotes }),
            ...(undo === undefined ? {} : { undo }),
            ...(wroteBind && bindItem.outcome !== OUTCOME.VERIFIED_SUCCESS && bindItem.outcome !== OUTCOME.FAILED
                ? { next: `read the ${spec.libraryLabel} before anything else (${spec.readCommand}): the page waits 2 s before it refreshes its list. Do NOT run this command again first: a repeat is a second upload and bind` }
                : refusedBind !== null
                    ? { next: refusedBind.next }
                    : existing.length > 0
                        ? { next: `the ${spec.kind} this upload carries is already in the ${spec.libraryLabel} (see alreadyInLibrary): nothing was bound and no new row appeared. The upload requests themselves were sent and accepted; nothing more is needed unless a second copy is wanted` }
                        : {}),
        }),
    });
}

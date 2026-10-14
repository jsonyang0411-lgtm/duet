// The stage machine of the 千川 素材 upload to the VOD store: apply -> data (ONE direct request, or init + parts + finish) -> commit (media-spec-A 3.12), as an async function over an INJECTED
// `send` — it knows nothing of the transport, the page or the platform's hosts beyond the request objects the builders of vod-protocol.mjs make. The file is read part by part through
// `readRange`, one part at a time; the clock and the random draw are injected. Everything it returns is safe to print: no secret, no header or query value, no advertiser id (the credentials
// and the store's Auth and session key are given to the Redactor, and the platform's own words pass through it).
//
// THE CONTRACT (decision D3a/D6 of the media-upload build): each request is sent ONCE and never retried; there is no fallback host, no fallback node, no refresh of a refused token. The first
// thing that is not a clean answer stops the run: `failure` says the stage, the kind and the words, and `exists` says in plain words what is left on the platform. The page retries a part twice,
// the apply once more and then on its fallback host, and a task twice; none of that is done here (a repeat would be a second real upload).
//
// What `send(request, context)` returns — the transport's result in the page transport's own shape:
//   { sent: false, error }                                  the request never left (proven: refused before the hand-over, no connection)
//   { sent: true, networkError | timedOut | aborted }       it left and nothing usable came back
//   { sent: true, outcomeUnknown: true, error }             it was handed to the page and the connection to it failed
//   { sent: true, status, text, responseURL, headerNames }  an answer
// and `context` is { stage, partNumber?, partCount? }. A send that throws is read as "handed over, outcome unknown".
//
// KINDS of a failure: not-sent (the request provably never left), local (the file could not be read for it, or the request could not be built: nothing was sent for it), refused (the platform
// answered and said no: its code and words), shape (an HTTP success whose body is in no shape the page's code reads), unknown (it may have been processed: a lost answer, a time-out, an empty or
// non-JSON body, an HTTP error status without the platform's words, a server error, an answer from another URL).

import { riskSignal } from '../../risk.mjs';
import {
    answerShape, applyRequest, commitRequest, dataRequest, describeMediaRequest, finishRequest, initRequest, readApplyAnswer, readCommitAnswer, readFinishAnswer, readInitAnswer, readStoreAnswer, uploadPlan,
} from './vod-protocol.mjs';
import { Credentials, Redactor } from './vod-secrets.mjs';

const MAX_ANSWER_CHARS = 1048576;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * A request whose answer cannot be trusted either way: the answer is unknown (lost, timed out, empty, a server error, from another URL) or it came as an HTTP 2xx in a shape this tool does not
 * read. Both mean the request MAY HAVE BEEN PROCESSED. The second is the likeliest failure of a first real run — the protocol was read from an old copy of the SDK — and says so in these words
 * (review finding S-06); neither may be told as "nothing happened".
 */
const unsure = (judged) => judged.kind === 'unknown' || judged.kind === 'shape';
const SHAPE_WORDS = 'answered 2xx in a shape this tool does not read: it may have been processed — read the platform before running again';
const answeredWords = (judged) => (judged.kind === 'shape' ? SHAPE_WORDS : 'its answer is unknown');

/** The most that is said of what the platform said (or what threw): the whole text scrubbed of every secret, a run of six digits or more (it could be an account) masked, THEN cut. */
const wordsOf = (redactor, text) => redactor.words(text ?? '');

/** ` (host x)` for the host of a URL, printable and short; nothing when there is none to name. */
const hostOf = (url) => {
    try {
        const host = new URL(url).hostname.replace(/[^\x21-\x7e]/g, '?').slice(0, 80);
        return host === '' ? '' : ` (host ${host})`;
    } catch {
        return '';
    }
};

const sameUrl = (a, b) => {
    try { return new URL(a).href === new URL(b).href; } catch { return false; }
};

/** What an answer means for a request whose answer `reader` reads: { kind: ok | refused | shape | unknown | not-sent, left, message?, value?, platformCode?, shape?, status? }. */
function judge(answer, request, reader, redactor) {
    if (!isObject(answer)) return { kind: 'unknown', left: true, message: 'the transport returned no result for the request, so it may have left' };
    if (answer.sent === false) return { kind: 'not-sent', left: false, message: wordsOf(redactor, answer.error ?? 'the request could not be sent') };
    if (answer.sent !== true) return { kind: 'unknown', left: true, message: 'the transport result does not say whether the request was sent, so it may have left' };
    const out = (extra) => ({ left: true, ...(typeof answer.status === 'number' ? { status: answer.status } : {}), ...extra });
    if (answer.networkError || answer.timedOut || answer.aborted) {
        return out({ kind: 'unknown', message: `no answer: the request ${answer.timedOut ? 'timed out' : answer.aborted ? 'was aborted' : 'failed at the network level'} after it was handed to the network` });
    }
    if (answer.outcomeUnknown) return out({ kind: 'unknown', message: `the connection to the page failed after the request was handed over (${wordsOf(redactor, answer.error ?? 'no reason given')})` });
    if (typeof answer.responseURL === 'string' && answer.responseURL !== '' && !sameUrl(answer.responseURL, request.url)) {
        // the host it came from is named (a host is not a secret): where the bytes may have gone is the one thing the operator needs to know
        return out({ kind: 'unknown', message: `the answer came from another URL than the request's${hostOf(answer.responseURL)}: a redirect was followed, so it is not this request's answer` });
    }
    // a wall (HTTP 429, the verification header) is read from the status and the headers, so it is a wall whatever the body is: the caller stops sending to this platform
    const wall = riskSignal({ status: answer.status, headerNames: Array.isArray(answer.headerNames) ? answer.headerNames : [] });
    if (wall !== null) return out({ kind: 'unknown', wall: true, message: `${wall.kind} — ${wall.evidence}; the request may have been processed` });
    const status = answer.status;
    const text = typeof answer.text === 'string' ? answer.text : '';
    if (text === '') return out({ kind: 'unknown', message: `HTTP ${status} with an empty body; an empty body is not an answer` });
    if (text.length > MAX_ANSWER_CHARS) return out({ kind: 'unknown', message: `HTTP ${status} with an answer larger than ${MAX_ANSWER_CHARS} characters` });
    let json;
    try {
        json = JSON.parse(text);
    } catch {
        return out({ kind: 'unknown', message: `HTTP ${status} with a body that is not JSON (${text.length} characters)` });
    }
    const shape = answerShape(json);
    if (status >= 500) return out({ kind: 'unknown', message: `HTTP ${status}: a server error is not a refusal, so the request may have been processed`, shape });
    if (status < 200 || status >= 300) {
        const parsed = reader(json);
        if (!parsed.ok && parsed.kind === 'refused') return out({ ...refusal(parsed, redactor), shape });
        return out({ kind: 'unknown', message: `HTTP ${status}${parsed.ok ? ', although the body says success' : ' with an answer in no shape the page\'s code reads'}`, shape });
    }
    const parsed = reader(json);
    if (parsed.ok) return out({ kind: 'ok', value: parsed, shape });
    if (parsed.kind === 'refused') return out({ ...refusal(parsed, redactor), shape });
    return out({ kind: 'shape', message: wordsOf(redactor, `the answer is not in a shape the page's code reads: ${parsed.problems.join('; ')}`), shape });
}

/** The platform's refusal as words and a code. */
function refusal(parsed, redactor) {
    if (parsed.error) {
        const { codeN, code, message } = parsed.error;
        const said = [codeN !== null && codeN !== undefined ? `CodeN ${codeN}` : null, code ? `Code ${code}` : null, message].filter(Boolean).join(', ');
        return { kind: 'refused', message: wordsOf(redactor, `the platform refused: ${said || 'no reason given'}`), platformCode: codeN ?? null };
    }
    return { kind: 'refused', message: wordsOf(redactor, `the store refused: code ${parsed.code}${parsed.message ? `, ${parsed.message}` : ''}`), platformCode: parsed.code };
}

/**
 * Runs the VOD stages for one file.
 * @param {object} p
 * @param {number} p.size                 the file's size in bytes
 * @param {function(number, number): (Uint8Array|Promise<Uint8Array>)} p.readRange  the bytes [start, end) of the file
 * @param {Credentials} p.credentials
 * @param {string} p.userId               the advertiser id (the X-Storage-U header)
 * @param {function} p.send               see the header
 * @param {Redactor} [p.redactor]         learns the secrets (the credentials now, the store's Auth and session key at the apply)
 * @param {function(): number} [p.now]    the clock (ms), asked for before each signed request
 * @param {function(): number} [p.random]
 * @param {'apply'|'upload'|null} [p.stopAfter]  stop cleanly after that stage
 * @param {function(): (null|{credentials?: Credentials, record?: object, error?: string}|Promise<...>)} [p.refreshCredentials]  asked right before the commit (after beforeCommit): null leaves the credentials as
 *        they are; a fresh Credentials signs the commit instead (and are secrets from then on); an `error` ends the run there, the commit unsent. `record` is the masked record of the request it made (a read)
 * @param {function(): (string|null|undefined|Promise<string|null|undefined>)} [p.beforeCommit]  asked once the data is up and before the commit is built; a text from it ends the run there
 *        as a local failure (the commit is not sent): the caller's last word on whether to commit what was uploaded
 */
export async function runVodStages({
    size, readRange, credentials, userId, send, redactor = new Redactor(), now = Date.now, random = Math.random, stopAfter = null, beforeCommit = null, refreshCredentials = null,
}) {
    if (!Number.isSafeInteger(size) || size < 1) throw new TypeError('runVodStages: the size is a positive whole number of bytes');
    if (typeof readRange !== 'function') throw new TypeError('runVodStages: readRange is a function (start, end) => bytes');
    if (!(credentials instanceof Credentials)) throw new TypeError('runVodStages: credentials are a Credentials');
    if (typeof userId !== 'string' || userId === '') throw new TypeError('runVodStages: userId is the advertiser id, as text');
    if (typeof send !== 'function') throw new TypeError('runVodStages: send is a function (request, context) => answer');
    if (stopAfter !== null && stopAfter !== 'apply' && stopAfter !== 'upload') throw new TypeError('runVodStages: stopAfter is apply, upload or nothing');
    if (!(redactor instanceof Redactor)) throw new TypeError('runVodStages: redactor is a Redactor');
    if (beforeCommit !== null && typeof beforeCommit !== 'function') throw new TypeError('runVodStages: beforeCommit is a function or nothing');
    if (refreshCredentials !== null && typeof refreshCredentials !== 'function') throw new TypeError('runVodStages: refreshCredentials is a function or nothing');
    redactor.add(...credentials.secretValues());

    const run = {
        status: 'failed', reached: 'none', stoppedOnRequest: false, failure: null, apply: null, upload: null, commit: null, requests: [], writes: 0, exists: '',
    };
    // what the answers said of the frame that sends the requests: its XMLHttpRequest is the browser's own (true), is not (false), or nobody said (null)
    const frame = { native: null };

    const finish = (status, exists) => {
        run.status = status;
        run.exists = exists;
        return run;
    };
    const fail = (stage, judged, exists, extra = {}) => {
        run.failure = {
            stage, kind: judged.kind, message: judged.message, left: judged.left, ...extra, ...(judged.platformCode === undefined ? {} : { platformCode: judged.platformCode }), ...(judged.wall === true ? { wall: true } : {}),
            ...(judged.shape === undefined ? {} : { answerShape: judged.shape }),
        };
        return finish('failed', exists);
    };

    /** Sends one request, records it (masked), counts it, judges the answer. Never throws. */
    async function perform(request, context, reader) {
        let answer;
        let judged;
        redactor.learnHeaders(request.headers); // the signature of this request and the store's Authorization: a platform may quote them
        try {
            answer = await send(request, context);
        } catch (err) {
            judged = { kind: 'unknown', left: true, message: `the transport failed while sending (${wordsOf(redactor, err?.message ?? err)}); the request may have left` };
        }
        if (judged === undefined) judged = judge(answer, request, reader, redactor);
        // whether the frame's XHR was the browser's own, as the page function said it (the evidence that the page's security SDK has not rewritten it), and whether the answer came from the URL asked
        const native = typeof answer?.iframeXhrNative === 'boolean' ? answer.iframeXhrNative : null;
        if (native === false) frame.native = false;
        else if (native === true && frame.native === null) frame.native = true;
        const fromUrl = typeof answer?.responseURL === 'string' && answer.responseURL !== '' ? sameUrl(answer.responseURL, request.url) : null;
        // the NAMES of the headers the platform answered with (lower case, tokens, a sane length): what it sends back, for a first real run to compare. They are the platform's words too: scrubbed
        // first, so a name that carried a credential is no token any more and is dropped
        const responseHeaderNames = Array.isArray(answer?.headerNames)
            ? answer.headerNames.filter((n) => typeof n === 'string').map((n) => redactor.scrub(n.toLowerCase())).filter((n) => /^[a-z0-9-]{1,64}$/.test(n)).slice(0, 32) : null;
        run.requests.push({
            ...describeMediaRequest(request), left: judged.left, outcome: judged.kind, ...(judged.status === undefined ? {} : { status: judged.status }), iframeXhrNative: native,
            ...(fromUrl === null ? {} : { fromRequestUrl: fromUrl }), ...(responseHeaderNames === null ? {} : { responseHeaderNames }), ...(judged.shape === undefined ? {} : { answerShape: judged.shape }),
        });
        if (request.method === 'POST' && judged.left !== false) run.writes += 1;
        return judged;
    }

    /** A request that could not be built or whose bytes could not be read: nothing was sent for it. */
    const local = (message) => ({ kind: 'local', left: false, message: wordsOf(redactor, message) });

    /**
     * The requests that carry the store's Auth, the file or the commit are not sent once an answer has said that the frame's XMLHttpRequest is not the browser's own: the page's security SDK may
     * have rewritten it, and the property the whole transport rests on — cookie-less, unsigned by the page — is not known to hold (review finding S-12). The apply is sent to find out; it carries
     * only the SigV4 headers.
     */
    const frameRefusal = (stage, exists, where = {}) => (frame.native === false
        ? fail(stage, local('the XMLHttpRequest of the frame that sends these requests is not the browser\'s own (an answer said iframeXhrNative false: the page\'s security SDK may have rewritten it), so the requests that carry the store\'s Auth and the file, and the commit, are not sent'), exists, where)
        : null);

    // ---- 1. apply
    let applyRequestObject;
    try {
        applyRequestObject = applyRequest({ size, credentials, now: now(), random });
    } catch (err) {
        return fail('apply', local(`the apply request could not be built (${err?.message ?? err})`), 'nothing: the apply request could not be built, so nothing was sent');
    }
    const applied = await perform(applyRequestObject, { stage: 'apply' }, readApplyAnswer);
    if (applied.kind !== 'ok') {
        const opened = unsure(applied) ? `an upload session may have been opened on the store by the apply (${answeredWords(applied)}), with no data`
            : 'nothing: the apply did not open an upload session';
        return fail('apply', applied, `${opened}; nothing is in the VOD space or in any library`);
    }
    let target = applied.value.target;
    redactor.add(...target.secretValues());
    run.apply = { host: target.host, storeUri: target.storeUri, nodeCount: applied.value.nodeCount, uploadHeaderNames: target.uploadHeaders.map(([name]) => name) };
    run.reached = 'apply';
    const session = 'an upload session was opened on the store by the apply';
    if (stopAfter === 'apply') {
        run.stoppedOnRequest = true;
        return finish('stopped', `${session} (no data was sent); nothing is in the VOD space or in any library`);
    }

    // ---- 2. the data
    const plan = uploadPlan(size);
    const total = plan.parts.length;
    const firstData = frameRefusal(plan.direct ? 'upload' : 'init', `${session}; nothing of the file was sent; nothing is in the VOD space or in any library`);
    if (firstData !== null) return firstData;
    if (!plan.direct) {
        let initRequestObject;
        try {
            initRequestObject = initRequest({ target, userId });
        } catch (err) {
            return fail('init', local(`the init request could not be built (${err?.message ?? err})`), `${session}; no part was sent; nothing is in the VOD space or in any library`);
        }
        const init = await perform(initRequestObject, { stage: 'init', uploadHost: target.host }, readInitAnswer);
        if (init.kind !== 'ok') {
            const started = unsure(init) ? `the init (${answeredWords(init)}) may have started a multipart upload, but no part was sent` : 'the multipart upload was not started, so no part was sent';
            return fail('init', init, `${session}; ${started}; nothing is in the VOD space or in any library`);
        }
        target = target.withUploadId(init.value.uploadId);
        redactor.add(...target.secretValues()); // the multipart upload id is learned too
    }
    const crcs = [];
    let accepted = 0;
    for (const part of plan.parts) {
        const stage = plan.direct ? 'upload' : 'part';
        const where = plan.direct ? {} : { partNumber: part.number };
        const next = frameRefusal(stage, `${accepted} of ${total} parts were accepted by the store (${plan.direct ? 'the file' : `part ${part.number}`} was not sent); the upload was not merged or committed: no VOD video exists, nothing is in any library`, where);
        if (next !== null) return next;
        let request;
        try {
            const bytes = await readRange(part.start, part.end);
            if (!(bytes instanceof Uint8Array) || bytes.length !== part.bytes) throw new Error(`the file gave ${bytes?.length ?? 'no'} bytes for bytes ${part.start}-${part.end}, not ${part.bytes}`);
            request = dataRequest({ target, userId, bytes, kind: plan.direct ? 'direct' : 'part', partNumber: part.number });
        } catch (err) {
            return fail(stage, local(`${plan.direct ? 'the file' : `part ${part.number}`} could not be read or built (${err?.message ?? err})`),
                plan.direct ? `${session}; the file was not sent; nothing is in the VOD space or in any library`
                    : `${accepted} of ${total} parts were accepted by the store (part ${part.number} was not sent); the upload was not merged; ${session}; nothing is in the VOD space or in any library`, where);
        }
        crcs.push(request.crc);
        const sentPart = await perform(request, plan.direct ? { stage, uploadHost: target.host } : { stage, partNumber: part.number, partCount: total, uploadHost: target.host }, readStoreAnswer);
        if (sentPart.kind !== 'ok') {
            const what = plan.direct ? 'the file' : `part ${part.number}`;
            const maybe = sentPart.kind === 'unknown' ? `${what} may have partly reached the store`
                : sentPart.kind === 'shape' ? `the store ${SHAPE_WORDS}; ${what} may have reached the store whole` : null;
            const exists = plan.direct
                ? `${session}; ${maybe ?? 'the store did not take the file'}; not committed: no VOD video exists, nothing is in any library`
                : `${accepted} of ${total} parts were accepted by the store${maybe ? `; ${maybe}` : `; part ${part.number} was not accepted`}; the upload was not merged or committed: no VOD video exists, nothing is in any library`;
            return fail(stage, sentPart, exists, where);
        }
        accepted += 1;
        // `bytes` goes out of reach here: one part is in memory at a time
    }
    if (!plan.direct) {
        const toMerge = frameRefusal('finish', `all ${total} parts were accepted by the store, not merged; no VOD video exists, nothing is in any library`);
        if (toMerge !== null) return toMerge;
        let finishRequestObject;
        try {
            finishRequestObject = finishRequest({ target, userId, crcs });
        } catch (err) {
            return fail('finish', local(`the finish request could not be built (${err?.message ?? err})`), `all ${total} parts were accepted by the store, not merged; no VOD video exists, nothing is in any library`);
        }
        const merged = await perform(finishRequestObject, { stage: 'finish', uploadHost: target.host }, readFinishAnswer);
        if (merged.kind !== 'ok') {
            const outcome = unsure(merged) ? `the merge (${answeredWords(merged)}) may have been processed: the store may hold the merged file` : 'the merge did not complete';
            return fail('finish', merged, `all ${total} parts were accepted by the store; ${outcome}; not committed: no VOD video exists, nothing is in any library`);
        }
    }
    run.upload = { direct: plan.direct, parts: total, bytes: size, acceptedParts: accepted };
    run.reached = 'upload';
    if (stopAfter === 'upload') {
        run.stoppedOnRequest = true;
        return finish('stopped', 'all the data is stored on the store (merged) but not committed: no VOD video exists; nothing is in any library');
    }

    // ---- 3. commit
    const toCommit = frameRefusal('commit', 'all the data is stored on the store but NOT committed (the commit was not sent): no VOD video exists; nothing is in any library');
    if (toCommit !== null) return toCommit;
    if (beforeCommit !== null) {
        let objection = null;
        try {
            objection = await beforeCommit();
        } catch (err) {
            objection = `the check before the commit failed (${err?.message ?? err})`;
        }
        if (typeof objection === 'string' && objection !== '') {
            return fail('commit', local(objection), 'all the data is stored on the store but NOT committed (the commit was not sent): no VOD video exists; nothing is in any library');
        }
    }
    // the credentials may have been fetched long ago (a long upload): the caller may fetch them again right before the commit, which is signed with whatever it hands back (review finding F14)
    let signer = credentials;
    if (refreshCredentials !== null) {
        const refreshed = await refreshCredentials();
        if (refreshed !== null && refreshed !== undefined) {
            if (refreshed.record) run.requests.push(refreshed.record);
            if (refreshed.error !== undefined) {
                return fail('commit', local(`the credentials could not be fetched again before the commit (${refreshed.error})`), 'all the data is stored on the store but NOT committed (the commit was not sent): no VOD video exists; nothing is in any library');
            }
            signer = refreshed.credentials;
            redactor.add(...signer.secretValues());
        }
    }
    let commitRequestObject;
    try {
        commitRequestObject = commitRequest({ target, credentials: signer, now: now() });
    } catch (err) {
        return fail('commit', local(`the commit request could not be built (${err?.message ?? err})`), 'all the data is stored on the store but not committed: no VOD video exists, nothing is in any library');
    }
    const committed = await perform(commitRequestObject, { stage: 'commit' }, readCommitAnswer);
    if (committed.kind !== 'ok') {
        const exists = unsure(committed)
            ? `all the data is stored on the store; the commit ${committed.kind === 'shape' ? SHAPE_WORDS : 'has an unknown answer'}: a VOD video may exist (its Vid is unknown), and nothing is in any library`
            : 'all the data is stored on the store, but the commit did not complete: no VOD video exists; nothing is in any library';
        return fail('commit', committed, exists);
    }
    const { vid, meta, isDuplicate } = committed.value;
    run.commit = { vid, meta, isDuplicate };
    run.reached = 'commit';
    return finish('completed', `a VOD video (Vid ${vid}) exists in the platform's space, committed and measured by the platform; it is in no library yet`);
}

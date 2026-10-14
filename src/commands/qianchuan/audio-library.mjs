// The 千川 audio library ("我的音频"): the one list the saved page code reads (`get-my-audio-list`), the rows it answers with, and what `qianchuan asset-upload-audio` makes of them when it looks for
// the audio it has bound; `qianchuan materials --type audio` lists the same rows.
//
// EVIDENCE GRADE B, READ FOR REAL (EMPTY ONLY). Everything below is read from the saved page code of the tools app's 图文库 page — the 「背景音」 drawer's tab 「我的音频」 (media-spec-A 4.5 and 5.1, media-spec-B 4A
// and 5A, two independent offline readings, 2026-10-13). The list request met the real platform three times (2026-10-14, docs/VALIDATION.md section 61): it answered 200 in this shape with an EMPTY list, one
// page, `complete` — so NO REAL ROW HAS BEEN SEEN, and the keys of a row below are still the page's, not the platform's:
//   GET /ad/api/creation/v1/library/get-my-audio-list   query {page (from 1), limit: 20, file_name?, source?} + aavid/gfversion   (file_name = the page's search box, source = its filter select;
//                                                       both left out when empty)
//   answer   { status_code, message, data: { data: [row…], pageInfo: { hasMore } } }   (the page's wrapper hands back `data`, and the page destructures `{ data: rows, pageInfo }` from it)
//   a row    audioId (the VOD Vid — what the bind sent as audio_id), fileName (the name given at the bind), source (45 = a local upload, 147 = a rendered text-to-speech audio). Those are the only
//            keys the page reads; any other key of a row (a duration, an address, a time) is NOT visible in the saved code, so a row is shown with the keys it has and no more.
// The library has NO rename, tag, delete or detail request in any saved bundle (spec A 5.1, spec B 5A): the only way in is `bind-audio-to-owner`, and the page offers no way out. The row order of
// the list is not known either (the request has no order parameter).
//
// What the upload command needs from it: (1) before the bind, is the Vid already listed (the whole library is read, up to --max-pages pages of 20); (2) after the bind, the new row (the page's own
// search — file_name = the name, source = 45 — is used, so that a big library need not be paged through to find one row; a row has no id of its own besides the Vid, so "new" is a row more than
// there were before). The list lags behind the bind (the page itself waits before it refreshes), so the caller reads patiently.

import { usageError } from '../../errors.mjs';
import { objectField, readJson, rowsField, schemaMismatch } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { parseWriteResponse } from '../../write-plan.mjs';
import { mismatch } from './common.mjs';
import { buildCall, getParts } from './material-write-common.mjs';
import { AUDIO, QC_PATHS } from './vod-protocol.mjs';

export const AUDIO_LIST_PATH = QC_PATHS.audioList;

const kindOf = (v) => (v === undefined ? 'missing' : v === null ? 'null' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? 'an object' : `a ${typeof v}`);

// ---------------------------------------------------------------------------------------------------------------------------------
// The request and the answer

/**
 * The query of one page of the list, exactly the page's `{ page, limit: 20, file_name: l || void 0, source: t || void 0 }`: everything as text, the two filters left out when empty. `pageSize`
 * is at most the 20 the page asks for (no other limit has been seen to work). A wrong argument is a TypeError: it is a bug of the caller, not of the operator.
 */
export function audioListQuery({ page, pageSize = AUDIO.pageSize, fileName, source } = {}) {
    if (!Number.isSafeInteger(page) || page < 1) throw new TypeError('audioListQuery: page is a whole number from 1');
    if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > AUDIO.pageSize) throw new TypeError(`audioListQuery: pageSize is a whole number from 1 to ${AUDIO.pageSize} (the page asks for ${AUDIO.pageSize})`);
    if (fileName !== undefined && fileName !== null && typeof fileName !== 'string') throw new TypeError('audioListQuery: fileName is text');
    if (source !== undefined && source !== null && source !== '' && !(Number.isSafeInteger(source) && source >= 0) && !(typeof source === 'string' && /^\d{1,6}$/.test(source))) {
        throw new TypeError('audioListQuery: source is a number');
    }
    return { page: String(page), limit: String(pageSize), ...(fileName ? { file_name: fileName } : {}), ...(source ? { source: String(source) } : {}) };
}

/** The request of one page: a GET signed the way the page's request layer signs a GET (qc-date, qc-key, qc-auth), with the account's aavid and gfversion after the page's own keys. */
export function audioListRequest(account, params) {
    return buildCall(getParts(account, AUDIO_LIST_PATH, audioListQuery(params)));
}

/**
 * One answer, checked against the shape above: `data.data` is a list of rows that each carry an audioId (text), `data.pageInfo.hasMore` is true or false. Anything else is SCHEMA_MISMATCH — never
 * read as "the library is empty".
 * @returns {{list: object[], hasMore: boolean}}
 */
export function audioPage(json, what) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'data', what, { id: 'audioId' });
    const info = objectField(data, 'pageInfo', what);
    if (typeof info.hasMore !== 'boolean') throw schemaMismatch(what, `"hasMore" is ${kindOf(info.hasMore)}, not true/false`);
    list.forEach((row, i) => {
        if (typeof row.audioId !== 'string') throw schemaMismatch(what, `row ${i} of "data": audioId is ${kindOf(row.audioId)}, not text`);
    });
    return { list, hasMore: info.hasMore };
}

/** The three keys the page reads of a row; one the row lacks is null, never made up. */
export function audioFacts(row, what) {
    if (typeof row?.audioId !== 'string' || row.audioId === '') throw schemaMismatch(what, 'the row has no audioId');
    return {
        audioId: row.audioId,
        fileName: typeof row.fileName === 'string' ? row.fileName : null,
        source: typeof row.source === 'number' || typeof row.source === 'string' ? row.source : null,
    };
}

// A row is shown with the keys it has, in the platform's order; an address in it (a play address can carry a signature) is replaced, at any depth and inside text too.
const URL_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/\S*/gi;
const URL_OMITTED = '<url omitted>';
const MAX_DEPTH = 8;
function withoutUrls(value, depth) {
    if (typeof value === 'string') return value.replace(URL_TEXT, URL_OMITTED);
    if (value === null || typeof value !== 'object') return value;
    if (depth >= MAX_DEPTH) return '<nested too deep>';
    if (Array.isArray(value)) return value.map((v) => withoutUrls(v, depth + 1));
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withoutUrls(v, depth + 1)]));
}
export const audioRowView = (row) => withoutUrls(row, 0);
export const audioRowSummary = audioRowView;

/** One page of the list: the request, its answer read and checked. @returns {{list: object[], hasMore: boolean, request: object}} */
export async function readAudioPage(t, account, { page, pageSize = AUDIO.pageSize, fileName, source }) {
    const what = `素材 audio page ${page}`;
    const request = audioListRequest(account, { page, pageSize, fileName, source });
    const answer = audioPage(await readJson(t, SITES.qianchuan, request, { what }), what);
    return { ...answer, request };
}

/**
 * The rows of the first `maxPages` pages (the platform's order). `search`: the page's own search (file_name = `name`, source = 45) instead of the whole library. `complete` only when the platform
 * said there was no more and no row came twice. `record` gets the masked record of each page (names only), after the page was read.
 */
export async function readAudioWindow(t, account, { name, maxPages = 3, pageSize = AUDIO.pageSize, search = false, record = () => {} } = {}) {
    const rows = [];
    const shown = new Set();
    let repeated = 0;
    let pages = 0;
    let more = true;
    for (let page = 1; page <= maxPages && more; page += 1) {
        const answer = await readAudioPage(t, account, { page, pageSize, ...(search ? { fileName: name, source: AUDIO.sourceLocal } : {}) });
        pages += 1;
        more = answer.hasMore;
        const url = new URL(answer.request.url);
        record({
            method: 'GET', host: 'qianchuan', path: url.pathname, queryKeys: [...url.searchParams.keys()], headerNames: answer.request.headers.map(([header]) => header),
            body: { kind: 'none' }, writeLike: false, left: true, outcome: 'ok', rows: answer.list.length,
        });
        if (answer.list.length === 0 && more) throw mismatch(`素材 audio page ${page}`, '"hasMore" is true but the page has no rows');
        answer.list.forEach((row, i) => {
            const { audioId } = audioFacts(row, `素材 audio page ${page} row ${i}`);
            if (shown.has(audioId)) repeated += 1;
            else shown.add(audioId);
            rows.push(row);
        });
    }
    return { rows, pages, complete: !more && repeated === 0, repeated, searched: search === true };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The bind and what a read-back can prove

/** The rows of a window that carry the Vid (an audio row's audioId is the VOD Vid, spec A 5.1). */
export const rowsWithAudioId = (rows, vid) => rows.filter((r) => r.audioId === vid);

/** The rows with the Vid that are new in `after`: a row has no id of its own besides the Vid, so those beyond the number there were in `before`. */
export function freshAudioRows(before, after, vid) {
    return rowsWithAudioId(after.rows, vid).slice(rowsWithAudioId(before.rows, vid).length);
}

/** What the read-back of the bind sees: the value the plan compares and the new row, if exactly one (its name is checked against the requested one). */
export function observeAudioBind({ before, after, vid, name }) {
    const fresh = freshAudioRows(before, after, vid);
    const window = { pages: after.pages, complete: after.complete, ...(after.repeated > 0 ? { repeatedRows: after.repeated } : {}), searched: after.searched === true };
    if (fresh.length === 1) {
        const [row] = fresh;
        return { value: row.fileName === name ? 'in-library' : 'in-library (but its name is not the requested one)', row: audioRowView(row), window };
    }
    if (fresh.length > 1) return { value: `(${fresh.length} new rows carry the uploaded audio id)`, row: null, window };
    return { value: after.complete ? '(no new row with the uploaded audio id in the rows read)' : '(not seen: the rows read did not reach the end of the library)', row: null, window };
}

/** The bind's answer as runWritePlan attributes from it: the page reads `status_code` and nothing else (the toast 音频绑定成功), which the send already required to be 0. */
export function parseAudioBindAnswer(_data, parseOptions) {
    return parseWriteResponse({}, { ...parseOptions, idKind: 'id' });
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The commands that cannot work on an audio

const NO_AUDIO_REQUEST = new Set(['material-detail', 'material-rename', 'material-tags-set', 'material-delete']);

/** The usage error of `--type audio` for a command that reads, renames, tags or deletes ONE material: the saved page code has no such request for an audio. */
export function audioTypeRefusal(command) {
    if (!NO_AUDIO_REQUEST.has(command)) throw new TypeError(`audioTypeRefusal: ${String(command).slice(0, 40)} is not one of ${[...NO_AUDIO_REQUEST].join(', ')}`);
    const words = '--type audio: no such request exists in the page code; the audio library cannot be changed from the tool';
    if (command === 'material-detail') {
        return usageError(words, 'The page code has no detail request for one audio either (and no rename, tag or delete). List the audio library with qianchuan materials --type audio.');
    }
    return usageError(words, 'The page code has no rename, tag or delete request for an audio: the only way into the library is the bind of qianchuan asset-upload-audio, and the page offers no way out. '
        + 'An audio that was bound stays.');
}

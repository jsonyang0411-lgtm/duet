// `qianchuan asset-upload-video` (WRITE: a preview unless --execute): upload one video file into the account's 素材库 (视频库) the way the 视频库 page's 「上传视频」 drawer does — QC-10. The
// flow is in media-upload-common.mjs (the token, the VOD upload, set-public, play info and cover, the bind, the read-back); this file is what is specific to a VIDEO: the page's rules over
// it, the library it is bound into and read back from, and the way back.
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes; (2) the execution path is implemented and verified OFFLINE against a FAKE 千川 API and a FAKE VOD and store, written from
// two independent offline readings of saved page code (media-spec-A / B, 2026-10-13) — the fakes answer only in the shapes those readings give, and check every signature, header, CRC and part a
// real platform could be expected to; (3) real execution authorized — YES, for the runs agreed in writing before them on 2026-10-14 (docs/VALIDATION.md section 61: the file, the name, the way back);
// any further real run needs its own written agreement; (4) really executed — YES, 2026-10-14: `--until commit` (a VOD video made, in no library), then the full run (a library row made, then
// renamed, tagged, untagged and removed with the commands of the material family). Every request matched the spec and was accepted, with one finding: the store host the apply names changes from one
// apply to the next (names under snssdk.com, douyin.com and bytedancevod.com were seen, and media-hosts.mjs lists all three). RUN on 2026-10-15 (docs/VALIDATION.md section 62): a 20 MB portrait file (720x1280, 20 s) went up by the multipart path (init, three parts, finish): every request
// was accepted and the platform's measure matched the file. NOT run: a mov container, more than three parts, the token's error 100026 and a new token, an account other than the one agreed. The copy of the VOD SDK the pages really load was not saved; what was
// read is an OLD copy (version 2.1.5), and the real runs did not contradict it where they went.
//
// THE WAY BACK is `qianchuan material-delete --type video --id <materialId>` (a separate command): it unbinds the library row; the stored file stays on the platform (the page's own words:
// 删除后不影响已使用该视频的在投创意和计划，素材库中不再展示该视频). A run that stops after the commit leaves a VOD video that is in no library, and nothing in the page's code lists or removes it.
//
// Not covered: tags (material-tags-set afterwards), renaming (material-rename), cropping, the cover, several files, resuming an upload, HTTP (a write never goes over it), the audio (asset-upload-audio).

import { probeMp4File } from '../../mp4-probe.mjs';
import { beijingDate } from '../../read.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_OPTIONS } from '../../write-command.mjs';
import { parseWriteResponse } from '../../write-plan.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, mismatch } from './common.mjs';
import { materialFacts, listingPage } from './material-state.mjs';
import { TYPES, materialBody } from './materials.mjs';
import { MEDIA_EXECUTE_HELP, MEDIA_HELP_COMMON, MEDIA_TAIL_HELP, MEDIA_TRANSPORT_HELP, UNTIL_HELP, chooseLibraryName, runMediaUpload } from './media-upload-common.mjs';
import { videoFileProblem } from './media-file.mjs';
import { MAX_NAME_CHARS, VIDEO_MAX_BYTES } from './media-rules.mjs';
import { QC_PATHS } from './vod-protocol.mjs';

export const options = {
    file: { type: 'string' }, name: { type: 'string' }, until: { type: 'string' }, 'max-pages': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan asset-upload-video — upload a video file to the account's 素材库 (视频库) (WRITE: a preview unless --execute)

Drives the 视频库 page's 「上传视频」 drawer (创意 › 素材管理 › 视频库): the uploader's temporary credentials, the ByteDance VOD upload (ApplyUploadInner, the data, CommitUploadInner), the page's own steps
after it (set the video public, read its play info and cover), and bind-video-to-owner; then the library is read to find the new row.

The first real run of this command is --until commit (see --until: the last stage that leaves the object unpublished), compared with the \`requests\` block of its result; then the full run.

  --file <path>        the video (required): an mp4 or mov (the page's file types), at most ${VIDEO_MAX_BYTES} bytes (1000 MiB). Its content is data: streamed, never printed or stored; results carry its
                       name, size, container, measure and SHA-256. The page's rules are applied to what the file's own MP4 boxes say BEFORE anything is sent — 4 to 300 s, 1280x720 to 2560x1440 (16:9) or
                       720x1280 to 1440x2560 (9:16), at least 528384 bit/s (the page says 516 kbps and means kibibits; the stricter of the two readings) — and again to the platform's own measure after the
                       commit. A file they refuse is FAILED with the page's own words and nothing is sent; one whose boxes cannot be read is refused in this tool's words (the page measures in a browser)
  --name <text>        the name the video gets in the library (1 to ${MAX_NAME_CHARS} characters, extension included; default: the file's own name if it fits in ${MAX_NAME_CHARS} characters, else give --name)
  --max-pages <n>      library pages (50 rows, newest first) read before the bind and again to read it back (default 3)
${UNTIL_HELP}${ACCOUNT_HELP}${MEDIA_EXECUTE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${MEDIA_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

${MEDIA_HELP_COMMON}
The result: items are [new-upload, new-video] (the library row), \`requests\` lists every request in order (names and sizes; the token step and the VOD steps, then the 千川 steps), \`upload\` names the
Vid, the store URI and what exists on the platform. The library lags behind the bind (the page waits 2 s before it refreshes its own): while no new row shows it is read again after 2.5 s, 4 s and 6 s —
reads only. ACCEPTED_UNVERIFIED means look at the library (qianchuan materials --type video) — and do not run the command again first: a repeat is a second upload and bind.
The way back is qianchuan material-delete --type video --id <materialId> (final): it unbinds the library row and the stored file stays. This command's own restore is empty on purpose.
A video already in the library with the Vid of the upload is not bound again (NO_CHANGE_NEEDED for the bind, the run ends UNCERTAIN: the upload requests were sent).
${MEDIA_TAIL_HELP}`;

// ---------------------------------------------------------------------------------------------------------------------------------
// The library

/** The video rows of the first `maxPages` pages (newest first). `complete` only when the platform said there was no more and no row came twice. */
export async function readVideoWindow(t, account, { maxPages = 3, pageSize = 50, record = () => {} } = {}) {
    const start = beijingDate(-7);
    const end = beijingDate(-1);
    const rows = [];
    const shown = new Set();
    let repeated = 0;
    let pages = 0;
    let more = true;
    for (let page = 1; page <= maxPages && more; page += 1) {
        const what = `素材 video page ${page}`;
        const answer = await listingPage(t, account, 'video', { page, pageSize, start, end });
        pages += 1;
        more = answer.hasMore;
        record({
            method: 'GET', host: 'qianchuan', path: TYPES.video.path, queryKeys: Object.keys({ ...materialBody({ page, pageSize, start, end }), ...TYPES.video.extra, ...accountQuery(account) }),
            headerNames: [], body: { kind: 'none' }, writeLike: false, left: true, outcome: 'ok', rows: answer.list.length,
        });
        if (answer.list.length === 0 && more) throw mismatch(what, '"hasMore" is true but the page has no rows');
        answer.list.forEach((row, i) => {
            const facts = materialFacts(row, 'video', `${what} row ${i}`);
            if (shown.has(facts.materialId)) repeated += 1;
            else shown.add(facts.materialId);
            rows.push(row);
        });
    }
    return { rows, pages, complete: !more && repeated === 0, repeated };
}

const numeric = (v) => (typeof v === 'number' && Number.isSafeInteger(v) ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : null);

/** The parts of a video row a result may show. */
export const videoRowSummary = (row) => ({
    materialId: String(row.materialId), videoId: row.itemId, title: row.title, duration: row.duration ?? null, width: Number.isSafeInteger(row.width) ? row.width : null,
    height: Number.isSafeInteger(row.height) ? row.height : null,
});

/** The rows of a window that carry the Vid (a video row's itemId is the VOD Vid, spec B 5B). */
export const rowsWithVid = (rows, vid) => rows.filter((r) => r.itemId === vid);

/** The rows with the Vid that are new in `after`: their library row id (materialId) was not among the rows read before the bind. */
export function freshVideoRows(before, after, vid) {
    const known = new Set(before.rows.map((r) => String(r.materialId)));
    return rowsWithVid(after.rows, vid).filter((r) => !known.has(String(r.materialId)));
}

/** What the read-back of the bind sees: the value the plan compares and the new row, if exactly one (name and, when the row carries one, size are checked). */
export function observeVideoBind({ before, after, vid, name, size }) {
    const fresh = freshVideoRows(before, after, vid);
    const window = { pages: after.pages, complete: after.complete, ...(after.repeated > 0 ? { repeatedRows: after.repeated } : {}) };
    if (fresh.length === 1) {
        const row = fresh[0];
        const problems = [];
        if (row.title !== name) problems.push('its name is not the requested one');
        const rowSize = numeric(row.size ?? row.fileSize);
        // a size that differs is a NOTE beside the verdict, not a failed read-back: the platform may report the size of a re-muxed or transcoded file (review finding F8)
        const differs = rowSize !== null && rowSize !== size;
        return {
            value: problems.length ? `in-library (but ${problems.join(' and ')})` : 'in-library', row: videoRowSummary(row), window: { ...window, sizeCompared: rowSize !== null, ...(differs ? { sizeNote: { rowBytes: rowSize, fileBytes: size } } : {}) },
            ...(differs ? { notes: [`the row's size (${rowSize} bytes) is not the size of the uploaded file (${size} bytes): a note, not a failed read-back — the platform may report another size for the stored file`] } : {}),
        };
    }
    if (fresh.length > 1) return { value: `(${fresh.length} new rows carry the uploaded Vid)`, row: null, window };
    return { value: after.complete ? '(no new row with the uploaded Vid in the rows read)' : '(not seen: the rows read did not reach the end of the library)', row: null, window };
}

/** The bind step's answer as runWritePlan attributes from it: the page reads `message === "success"` (status_code 0 was already required by the send). */
export function parseBindAnswer(data, parseOptions) {
    const parsed = parseWriteResponse({}, { ...parseOptions, idKind: 'id' });
    const said = parseOptions.envelope?.message;
    if (said === 'success') return parsed;
    const words = typeof said === 'string' ? JSON.stringify(said.slice(0, 60)) : said === undefined ? 'no message' : `a message that is ${typeof said}`;
    return { ...parsed, anomalies: [...parsed.anomalies, `the answer says ${words}, not "success", which is what the page reads as done`], trustworthy: false };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The spec the common flow runs

export const VIDEO_SPEC = Object.freeze({
    kind: 'video',
    command: 'asset-upload-video',
    libraryLabel: '视频库',
    listPath: TYPES.video.path,
    bindPath: QC_PATHS.bindVideo,
    bindEndpoint: 'bind-video-to-owner',
    cover: true,
    metaRules: true,
    irreversible: false,
    readCommand: 'qianchuan materials --type video --limit 5',
    windowWords: 'the read of the 视频库',
    restoreWords: 'restore is empty on purpose: the way back of the bind is qianchuan material-delete --type video --id <materialId> (the undo field), which unbinds the library row; the stored file stays.',
    chooseName: chooseLibraryName,
    localCheck(facts) {
        const probe = probeMp4File(facts.path);
        const { problem, measure } = videoFileProblem(facts, probe);
        return { problem, measure, probe, note: null };
    },
    describe: (local) => (local.probe?.ok === true && local.probe.video ? `, ${local.probe.container} ${local.measure.width}x${local.measure.height}, ${local.probe.durationSeconds} s` : ''),
    fileSummary(facts, local, hash) {
        const p = local.probe;
        if (p?.ok !== true || p.video === null) return { name: facts.name, bytes: facts.size, sha256: hash };
        return {
            name: facts.name, bytes: facts.size, container: p.container, majorBrand: p.majorBrand, durationSeconds: p.durationSeconds, width: p.video.width, height: p.video.height, rotation: p.video.rotation,
            bitrate: local.measure?.bitrate ?? null, sha256: hash,
        };
    },
    playInfoQuery: (vid) => ({ vid, supportFresh: '1' }),
    bindBody: (name, vid) => ({ vids: [{ file_name: name, video_id: vid }] }),
    parseBindAnswer,
    readWindow: readVideoWindow,
    rowsWithId: rowsWithVid,
    freshRows: freshVideoRows,
    observe: observeVideoBind,
    rowSummary: videoRowSummary,
    undo: (created) => `qianchuan material-delete --type video --id ${created.materialId} (a separate command; it unbinds the library row; the stored file stays on the platform, and the delete cannot be undone)`,
});

export async function run(opts, ctx) {
    return runMediaUpload(VIDEO_SPEC, opts, ctx);
}

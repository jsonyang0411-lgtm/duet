// `qianchuan asset-upload-image` (WRITE: a preview unless --execute): upload one image file into the account's 素材库 (图片库) — QC-10 — the way the 图片库 page's
// 「上传图片」 drawer does: the file is uploaded (upload-image-by-mode), the image of the mode it fits is bound into the library (bind-image-to-owner), and the library is read
// again to find the new image. The way back is `qianchuan material-delete --type image --id <materialId>` (a different command, and itself final): this command's own `restore`
// is empty on purpose (`restorable: false`).
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes the page's
// front-end code reads or a real run showed, over a fake transport that declares file-body support (the page transport has it since the shared change SC-1; a transport that cannot send a file still gets the
// target BLOCKED — preview and run say so — and nothing is sent); (3) real execution authorized — per batch only, never standing: the operator approved the second acceptance batch (acceptance run 2,
// tools/acceptance-qc-run2.mjs, 2026-10-01: objects the run made itself, named 「DY验收…」, all removed by it), and any other real run needs a new written agreement (the file, the name, the way back);
// (4) really executed and read back — YES, in that batch, with generated 800x800 PNG files (an image of that size fits mode 155, 商品卡方图); the multipart upload through the real page transport (SC-1) worked
// on the real platform, two write requests a run (upload-image-by-mode, bind-image-to-owner):
//   - image 1, invocation 3 of the batch's eleven, in start order (identity NOT_CHECKED): upload and bind both sent, both ACCEPTED_UNVERIFIED — the read-back, made at once, did not show the new row yet; an independent read then found the image in
//     the library (position 0).
//   - image 2, invocation 4 (identity MATCH): VERIFIED_SUCCESS for both, after 2 reads (one wait of 2.5 s) — the first run with the patient read-back.
//   - image 1 again, invocation 7 (identity MATCH): upload and bind sent, both ACCEPTED_UNVERIFIED after four reads (nothing shown within 12.5 s); the image was in the library afterwards, and the platform had
//     given the identical PNG its OLD materialId back. That run was the resume MISTAKE of the agent that drove the batch (Claude), not the user's and not this command's doing: image 1 had been deleted in invocation 6 and was not adopted, so the creating step ran
//     again. It is why the batch sent 24 write requests against the 22 planned (21 were needed: the planned delete of the copy that the platform refused to make was never sent) — the 3 extra are this second upload
//     (2 writes) and the delete of the repeated image (1) — all on tool-made objects of the approved name, all deleted.
// EVIDENCE: the requests are built from the page's code (grade B, cited in asset-common.mjs). What those real runs recorded of them — the command's own record of the requests sent and the SHAPE of the answers,
// masked — is grade A. upload-image-by-mode: multipart `fileName`, `imageMode` "3,16,2,155,216", `Filedata` and `aavid`; the answer's data carries `originWidth`, `originHeight`, `originRatio` and `images`, a list
// of 6 variants (each: `materialId`, `width`, `height`, `size`, `usedImageMode`, `imageWebUri`, `imageWebUrl`, `signUrl` with 2 keys). bind-image-to-owner: body `vids: [{ file_name, web_uri, original_image_uri }]`
// (+ `aavid`); the answer's data.results is a list of 1 (`materialId`, `width`, `height`, `size`, `statusCode`) and its `message` is "success". Still unseen: an image that fits no mode or is out of range (every
// file of the batch fit mode 155), the platform's words for a refusal, a second upload of an image that is still in the library, the HTTP form (a write never goes over it).
//
// TWO WRITES, TWO RUNS. The flow makes two write requests, and the write base attributes ONE answer per run, so the command runs the base twice, one send each:
//   1. upload-image-by-mode (multipart: fileName, imageMode = "3,16,2,155,216", Filedata, aavid). Its answer is judged the way the page judges it (asset-common.mjs
//      judgeUploadAnswer): the image mode is the one whose ratio equals originRatio, the size ranges of THAT mode must hold, and the entry of `images` that is bound is the one
//      whose usedImageMode is the mode's value. The upload has no independent read-back (an unbound upload is in no list), so this step ends ACCEPTED_UNVERIFIED at best — the
//      library row of step 2 is the proof of the whole. When the answer does not fit the page's rules (no mode, a size out of range …: the page would offer a crop, which this
//      tool does not) the upload run ends FAILED with the page's own words, nothing is bound, and the file the platform accepted stays where it is, in no list.
//   2. bind-image-to-owner { vids: [{ file_name, web_uri, original_image_uri }] } — sent ONCE (the page retries it up to three times; this tool never retries), only when step 1
//      was accepted and judged fit and the image is not in the library yet: the library is read first (the first --max-pages pages, newest first) and an image row that already
//      carries the uploaded web uri means "already there" (NO_CHANGE_NEEDED for the bind's item, nothing bound — the upload was still sent: see THE RESULT below). The read-back reads the same window again and wants exactly ONE NEW row that carries
//      the web uri, with the requested name and — when both sides say — the answered size. The platform's list lags behind the bind (the page itself waits 2 s before it refreshes its own; the first real run, 2026-10-01,
//      read at once and the row was not there yet, though the image was in the library): while no new row shows the window is read again after 2.5 s, 4 s and 6 s (asset-common.mjs READ_BACK_WAITS_MS; reads only,
//      the bind is never repeated, and a bind the platform refused is not waited for). With those waits the real image 2 needed 2 reads, while the re-bound image of the repeated upload was not shown within the 12.5 s of all
//      four. A row that is still not there is ACCEPTED_UNVERIFIED: read the library again, and do NOT run the command again before looking: a repeat is a second upload and bind. The platform gave the identical PNG of an
//      image that had been deleted the SAME image id back, and the library row reappeared with a new creation time (2026-10-01), so identical bytes need not add a second image; what a second upload does for an image that is
//      still in the library has not been seen.
// THE RESULT SPEAKS FOR BOTH WRITES (the base attributes one answer per run, but a caller reads ONE headline): when the bind step was reached, `platformWrites`, `summary` (overall, wroteToPlatform), `items`,
// `anomalies` and the exit code are those of the two runs put together (combineRuns) — `items` is [new-upload, new-image], `platformWrites` counts every write that left (the upload POST is a write
// even when the bind is never sent or fails) — and `request` is the upload (the first write, as in a preview) while `bind.request` is the bind. The upload item has no read-back of its own
// (an unbound upload is in no list): it is VERIFIED_SUCCESS only when the library read after the bind holds ONE new row that carries its web uri (that row proves the whole), else it stays
// ACCEPTED_UNVERIFIED — so an image that is ALREADY in the library (the platform answered with the uri of an existing row: nothing is bound, no new row appears) ends UNCERTAIN, never
// NO_CHANGE with no write counted: the upload was sent. The result also carries `upload` (step 1's own outcome from its answer alone, the mode, the web uri) and — when step 1 ended the
// run — says why the bind was not made.
//
// THE FILE: read once, hashed (SHA-256), held in memory for the request, never printed, logged or stored. Checks before anything is made (usage errors, exit 2): the file exists and is
// a regular file, 1 byte to 10 MiB, extension jpg / jpeg / png (the page's limitType image/jpg, image/png, image/jpeg) with a PNG / JPEG header that can be read (and agrees with
// the extension), a library name of 1 to 50 characters. The image's local size is checked against the modes only as a HINT (`plausibleImageModes`): the platform's originRatio decides.
//
// Not covered: tags (use material-tags-set afterwards), cropping (upload-signal-image), the 图文 modal's own upload (upload-image-normal: an image that is only attached to an
// atlas, in no library — asset-create-atlas takes library images), video and audio (see the handoff), HTTP (a write never goes over it).

import { positiveInt } from '../../args.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport,
} from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, stopOf, summarize, writeAttempts } from '../../write-plan.mjs';
import {
    ASSET_AVAILABILITY_HELP, CSRF_MISSING, IMAGE_MODES, MAX_IMAGE_BYTES, MODES_HELP, MULTIPART_MISSING, NAME_MAX, PATHS, UPLOAD_TIMEOUT_MS,
    assetShape, bindDecision, bindImageBody, buildJsonPost, buildUploadRequest, describeJsonPost, describeUpload, fileSummary, imageRowSummary, judgeUploadAnswer, libraryName,
    parseUploadAnswer, readImageFile, readImageWindow, readPatiently, rowsWithUri,
} from './asset-common.mjs';

// The two pieces the atlas command shares with this one live in asset-common.mjs; they are re-exported here, where their tests found them first.
export { bindDecision, parseUploadAnswer };
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { WRITE_TAIL_HELP, WRITE_TRANSPORT_HELP, checkOutOption, maskingNote } from './material-write-common.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';

export const options = {
    file: { type: 'string' }, name: { type: 'string' }, 'max-pages': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan asset-upload-image — upload an image file to the account's 素材库 (图片库) (WRITE: a preview unless --execute)

Drives the 图片库 page's 「上传图片」 drawer (创意 › 素材管理 › 图片库): upload-image-by-mode (the file), then bind-image-to-owner (the image of the mode it fits, into the library).

  --file <path>        the image (required): jpg, jpeg or png, 1 byte to ${MAX_IMAGE_BYTES} bytes (10 MiB) — the page's file types and largest size. Its content is data: read once, hashed,
                       never printed or stored; results carry its name, size, format, dimensions and SHA-256.
  --name <text>        the name the image gets in the library (1 to ${NAME_MAX} characters; default: the file's own name, as the page does)
  --max-pages <n>      library pages (50 rows, newest first) read before the bind and again to read it back (default 3)
${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

The 图片库 takes an image only in one of its modes, decided by the platform from the image's ratio (originRatio, compared exactly, as the page does): ${MODES_HELP}. An image that
fits none (the page offers a crop) or whose size is out of range for its mode is uploaded but NOT bound: the run ends FAILED with the page's own words. The bind is sent once (the page
retries it three times; this tool never retries) and only when the library does not already hold the uploaded image. The library is read again to find the new image (exactly one
new row with the uploaded web uri, the requested name, the answered size); the platform's list lags (the page waits 2 s before it refreshes its own), so while no new row shows the library is read
again after 2.5 s, 4 s and 6 s — reads only, the bind is never repeated. ACCEPTED_UNVERIFIED means look at the library (qianchuan materials --type image) — and do not run the command again first:
a repeat is a second upload and bind (the platform gave identical bytes the same image id back once, for an image that had been deleted; for one still in the library it has not been seen).
The result counts BOTH writes: items are [new-upload, new-image] and platformWrites is the number of POSTs that left (2 for a full run). An image that is already in the library is not bound again, but
its upload was sent: the run ends UNCERTAIN (the upload ACCEPTED_UNVERIFIED — no new row exists to prove it — and the bind NO_CHANGE_NEEDED), with platformWrites 1.
The page transport sends the file body as a FormData (shared change SC-1; it worked on the real platform on 2026-10-01): where a transport cannot send one, the target is blocked and nothing is sent. The way back is
qianchuan material-delete --type image --id <materialId> (final); this command's own restore is empty on purpose. Not covered: tags (material-tags-set), cropping, video and audio.
Really run on 2026-10-01, in the second acceptance batch, with generated 800x800 PNG files (image mode 155): image 1 — upload and bind both sent, ACCEPTED_UNVERIFIED when read at once (the row was there later);
image 2 — VERIFIED_SUCCESS for both after 2 reads; image 1 again, by the resume mistake of the agent that drove the batch (Claude) — ACCEPTED_UNVERIFIED after four reads, and the platform gave the same image id back. The requests that were sent and
the shapes of the answers were recorded by the command (evidence grade A, masked): the source header lists them. Not seen: an image the platform refuses, the HTTP form (a write never goes over it).
${ASSET_AVAILABILITY_HELP}${WRITE_TAIL_HELP}`;

/** The bind step's answer as runWritePlan attributes from it: the page reads `message === "success"` (status_code 0 was already required by the send). */
export function parseBindAnswer(data, parseOptions) {
    const parsed = parseWriteResponse({}, { ...parseOptions, idKind: 'id' });
    const said = parseOptions.envelope?.message;
    if (said === 'success') return parsed;
    const words = typeof said === 'string' ? JSON.stringify(said.slice(0, 60)) : said === undefined ? 'no message' : `a message that is ${typeof said}`;
    return { ...parsed, anomalies: [...parsed.anomalies, `the answer says ${words}, not "success", which is what the page reads as done`], trustworthy: false };
}

/** What the read-back of the bind sees: the value the plan compares (see the header) and the new row, if exactly one. */
export function freshRowsOf({ before, after, judged }) {
    const beforeIds = new Set(before.rows.map((r) => String(r.materialid)));
    return rowsWithUri(after.rows, judged.webUri).filter((r) => !beforeIds.has(String(r.materialid)));
}

export function observeBind({ before, after, judged, name }) {
    const fresh = freshRowsOf({ before, after, judged });
    const window = { pages: after.pages, complete: after.complete, ...(after.repeated > 0 ? { repeatedRows: after.repeated } : {}) };
    if (fresh.length === 1) {
        const row = fresh[0];
        const problems = [];
        if (row.fileName !== name) problems.push('its name is not the requested one');
        if (judged.width !== null && judged.height !== null && (row.width !== judged.width || row.height !== judged.height)) problems.push('its size is not the answered one');
        return { value: problems.length ? `in-library (but ${problems.join(' and ')})` : 'in-library', row: imageRowSummary(row), window };
    }
    if (fresh.length > 1) return { value: `(${fresh.length} new rows carry the uploaded web uri)`, row: null, window };
    return { value: after.complete ? '(no new row with the uploaded web uri in the rows read)' : '(not seen: the rows read did not reach the end of the library)', row: null, window };
}

/**
 * The two runs of the flow as ONE run for finishWrite, so that the result's headline speaks for BOTH writes. The base attributes one answer per run, which is why the command runs it twice; a
 * caller reads one headline, and it must never say "nothing was written" (platformWrites 0, NO_CHANGE) when the upload POST left. Items are [the upload, the bind's]; `platformWrites` is both
 * counts; `summary` is rolled up from the items (so it never reads kinder than a row); `stop`, `anomalies`, `restore` and `notes` are both runs'; `request` is the upload's (the first write, as in a
 * preview — the bind's is in `bind.request`); `sentAsDescribed` is judged over the runs that sent something.
 * The upload has no read-back of its own (an unbound upload is in no list), so its item is ACCEPTED_UNVERIFIED at best — unless the library read after the bind found ONE new row that carries its web
 * uri: that row proves the upload, and the item then says VERIFIED_SUCCESS (`proof` is the words). Otherwise it stays ACCEPTED_UNVERIFIED and `unproven` says why.
 * @param {object} uploadRun the run of the upload step (one item: the upload, ended ACCEPTED_UNVERIFIED for the bind to be reached)
 * @param {object} bindRun   the run of the bind step (one item: the image in the library)
 * @param {{proof: string|null, unproven: string}} how
 */
export function combineRuns(uploadRun, bindRun, { proof, unproven }) {
    const [uploadItem] = uploadRun.items;
    let first = uploadItem;
    if (uploadItem.outcome === OUTCOME.ACCEPTED_UNVERIFIED) {
        first = proof !== null
            ? { ...uploadItem, outcome: OUTCOME.VERIFIED_SUCCESS, observedValue: 'uploaded', detail: proof }
            : { ...uploadItem, detail: `${uploadItem.detail} — ${unproven}` };
    }
    const items = [first, ...bindRun.items];
    const notes = [...new Set([...(uploadRun.notes ?? []), ...(bindRun.notes ?? [])])];
    const sent = [uploadRun, bindRun].filter((r) => r.platformWrites > 0).map((r) => r.sentAsDescribed);
    const sentAsDescribed = sent.includes(false) ? false : sent.length > 0 && sent.every((x) => x === true) ? true : undefined;
    return {
        items, summary: summarize(items), executed: true, platformWrites: uploadRun.platformWrites + bindRun.platformWrites,
        anomalies: [...(uploadRun.anomalies ?? []), ...(bindRun.anomalies ?? [])], restore: [...(uploadRun.restore ?? []), ...(bindRun.restore ?? [])], stop: bindRun.stop ?? uploadRun.stop ?? null,
        ...(uploadRun.request ? { request: uploadRun.request } : {}),
        ...(sentAsDescribed === undefined ? {} : { sentAsDescribed }),
        ...(notes.length ? { notes } : {}),
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account option is the first of them.
    checkAccountOption(opts);
    const facts = readImageFile(opts.file);
    const name = libraryName(opts.name, facts);
    const maxPages = positiveInt(opts, 'max-pages', 3);
    checkOutOption(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanWriteContext(t, opts);
        const { csrf } = account;
        const blocked = t.supportsMultipart !== true ? MULTIPART_MISSING : typeof csrf !== 'string' || csrf === '' ? CSRF_MISSING : null;
        if (blocked !== null) ctx.note?.(`note: ${blocked}`);
        if (facts.fits.length === 0) {
            ctx.note?.(`note: the image is ${facts.width}x${facts.height} (ratio ${facts.ratio}); none of the 图片库's image modes plausibly fits it (${IMAGE_MODES.map((m) => `${m.text} ${m.ratioTip}`).join(', ')}), so the platform is likely to refuse it `
                + '(the page would offer a crop): the upload would be wasted. The platform decides; nothing is refused here.');
        }
        const answers = [];
        let judged = null;
        const uploadPlan = {
            id: 'new-upload', current: '(not uploaded)', desired: 'uploaded',
            ...(blocked === null ? { previewDetail: `will upload "${facts.name}" (${facts.size} bytes, ${facts.format} ${facts.width}x${facts.height}) and bind it into the 图片库 as "${name}"` } : { blocked }),
        };
        const uploadRun = await runWritePlan({
            execute: opts.execute, plans: [uploadPlan], idKind: 'id', endpointName: 'upload-image-by-mode', attempts: () => writeAttempts(t),
            describeRequest: () => describeUpload(account, facts),
            send: async () => {
                const sent = await sendWrite(t, site, buildUploadRequest(account, facts, { csrf }), { timeoutMs: UPLOAD_TIMEOUT_MS });
                answers.push(assetShape(sent.envelope));
                return sent;
            },
            parse: (data, parseOptions) => { judged = judgeUploadAnswer(data); return parseUploadAnswer(judged, parseOptions); },
            restorable: false, maxTargets: 1,
        });
        const uploadItem = uploadRun.items[0];
        const base = {
            file: fileSummary(facts), library: { name, maxPages },
            transportCapability: { fileBody: t.supportsMultipart === true, csrfToken: typeof csrf === 'string' && csrf !== '' },
            bindWouldSend: {
                method: 'POST', path: PATHS.bindImage,
                body: { vids: [{ file_name: name, web_uri: '<web uri of the upload answer>', original_image_uri: '<signUrl.mainUrl of the upload answer: a signed URL, never printed>' }], aavid: '<the account>' },
            },
            ...(maskingNote(name, facts.name) === undefined ? {} : { requestMasking: maskingNote(name, facts.name) }),
        };
        if (!opts.execute) return finishWrite({ site, command: 'asset-upload-image', execute: opts.execute, run: uploadRun, ctx, extra: base });
        const uploadSummary = {
            outcome: uploadItem.outcome, detail: uploadItem.detail, platformWrites: uploadRun.platformWrites, ...(uploadRun.request ? { request: uploadRun.request } : {}), ...(answers.length ? { answerShape: answers[0] } : {}),
            ...(judged?.kind === 'ok' ? { imageMode: { value: judged.mode.value, text: judged.mode.text }, webUri: judged.webUri, answeredSize: { width: judged.originWidth, height: judged.originHeight } } : {}),
            ...(judged?.kind === 'refused' ? { pageRule: judged.code, words: judged.words } : {}),
            note: 'an unbound upload appears in no list, so this step has no independent read-back of its own; the library row of the bind step is the proof of the whole',
        };
        // Step 1 ended the run: nothing sent, refused, a wall or a login problem, an answer nobody can read, or an answer that does not fit the page's rules.
        const decision = bindDecision(uploadRun, judged);
        if (!decision.proceed) {
            const wrote = uploadRun.platformWrites > 0;
            return finishWrite({
                site, command: 'asset-upload-image', execute: true, run: uploadRun, ctx,
                extra: {
                    ...base, upload: uploadSummary,
                    bind: { sent: false, reason: wrote ? decision.reason : 'the upload request was not sent' },
                    ...(wrote && uploadItem.outcome !== OUTCOME.FAILED ? { next: 'the upload may have reached the platform: nothing is bound; read the library (qianchuan materials --type image) before uploading again' } : {}),
                },
            });
        }
        // Step 2: bind. The library first: an image row that already carries this web uri is "already there". A read that fails here must not lose the upload's outcome: the
        // upload has happened, so the run ends with it (a wall or a login problem ends it with its exit code), and the result says the bind was not made.
        let before;
        try {
            before = await readImageWindow(t, account, { maxPages });
        } catch (err) {
            const kind = stopOf(err);
            const said = String(err?.message ?? err).replace(/\d{6,}/g, '<digits>');
            return finishWrite({
                site, command: 'asset-upload-image', execute: true,
                run: kind === null ? uploadRun : { ...uploadRun, stop: { kind, requestSent: false, message: said } }, ctx,
                extra: {
                    ...base, upload: uploadSummary,
                    bind: { sent: false, reason: `the library could not be read before the bind (${said}); nothing was bound` },
                    next: 'the upload reached the platform and is bound to nothing: read the library (qianchuan materials --type image) and run this command again only if the image is not there',
                },
            });
        }
        const existing = rowsWithUri(before.rows, judged.webUri);
        const bindBody = bindImageBody(name, judged);
        const bindPlan = {
            id: 'new-image', current: existing.length ? 'in-library' : '(not in the library)', desired: 'in-library', noChange: existing.length > 0,
            previewDetail: `will bind the uploaded image into the 图片库 as "${name}"`,
        };
        let observed = null;
        let bindRefused = false;
        const bindRun = await runWritePlan({
            execute: true, plans: [bindPlan], idKind: 'id', endpointName: 'bind-image-to-owner', attempts: () => writeAttempts(t),
            describeRequest: () => describeJsonPost(account, PATHS.bindImage, { vids: [{ file_name: name, web_uri: judged.webUri, original_image_uri: '<signUrl.mainUrl of the upload answer: a signed URL, not printed>' }] }),
            send: async () => {
                try {
                    const sent = await sendWrite(t, site, buildJsonPost(account, PATHS.bindImage, bindBody, { csrf }));
                    answers.push(assetShape(sent.envelope));
                    return sent;
                } catch (err) {
                    bindRefused = err?.kind === 'refused';
                    throw err;
                }
            },
            parse: parseBindAnswer,
            verify: async () => {
                // The list lags behind the bind: while no new row carries the uploaded uri, the window is read again after a wait (reads only). A bind the platform refused applied nothing: no wait.
                const { result: after, reads } = await readPatiently(
                    () => readImageWindow(t, account, { maxPages }),
                    (window) => bindRefused || freshRowsOf({ before, after: window, judged }).length > 0,
                    { pause: ctx.sleep },
                );
                observed = observeBind({ before, after, judged, name });
                if (reads > 1) observed.window = { ...observed.window, reads };
                return new Map([['new-image', observed]]);
            },
            readValue: (o) => o.value,
            restorable: false, maxTargets: 1,
        });
        const bindItem = bindRun.items[0];
        const created = observed?.row ?? null;
        const wroteBind = bindRun.platformWrites > 0;
        // The new row that carries this run's uploaded uri is this run's own, whatever else the read-back said about it (a name that reads differently, say): the way back is named.
        const undo = created !== null ? `qianchuan material-delete --type image --id ${created.materialId} (a separate command; the delete cannot be undone)` : undefined;
        // One result for both writes (see combineRuns): the upload POST left in every run that gets here, whether or not the bind was sent.
        const both = combineRuns(uploadRun, bindRun, {
            proof: created !== null
                ? 'the upload was accepted and judged fit by the page\'s rules, and the library read after the bind holds ONE new image row that carries its web uri: that row is the proof of the upload'
                : null,
            unproven: existing.length > 0
                ? 'the library already held an image that carries this web uri before the bind step (see alreadyInLibrary), so the bind step sent nothing and no new row exists to prove the upload; the upload request itself WAS sent'
                : 'the bind step\'s read-back of the library did not show exactly one new row that carries this web uri, so the upload is not proven either',
        });
        return finishWrite({
            site, command: 'asset-upload-image', execute: true, run: both, ctx,
            extra: {
                ...base, upload: uploadSummary,
                bind: { sent: wroteBind, ...(bindRun.request ? { request: bindRun.request } : {}), ...(answers.length > 1 ? { answerShape: answers[1] } : {}) },
                library: { name, maxPages, beforeWindow: { pages: before.pages, complete: before.complete, ...(before.repeated > 0 ? { repeatedRows: before.repeated } : {}) }, ...(observed === null ? {} : { afterWindow: observed.window }) },
                ...(existing.length ? { alreadyInLibrary: existing.map(imageRowSummary) } : {}),
                ...(created === null ? {} : { createdRow: created }),
                ...(undo === undefined ? {} : { undo }),
                ...(wroteBind && bindItem.outcome !== OUTCOME.VERIFIED_SUCCESS && bindItem.outcome !== OUTCOME.FAILED
                    ? { next: 'read the library before anything else (qianchuan materials --type image --limit 5): the page waits 2 s before it refreshes its list. Do NOT run this command again first: a repeat is a second upload and bind (what it does to an image that is still in the library has not been seen)' }
                    : existing.length > 0
                        ? { next: 'the image this upload carries is already in the library (see alreadyInLibrary): nothing was bound and no new row appeared. The upload request itself was sent and accepted; nothing more is needed unless a second copy is wanted' }
                        : {}),
            },
        });
    } finally {
        t.close();
    }
}

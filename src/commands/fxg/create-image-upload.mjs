// `fxg product-image-upload` (registration-ready; NOT run against the platform — see AVAILABILITY): upload local image files the way the 商品发布 page's picture fields do —
// the sub-step of `fxg product-create` / `product-edit` that turns a file on disk into the URL a picture field of the publish form holds. MODULE-MAP FX-03 (商品维护: 创建).
// WRITE: a preview unless --execute. NOT a delete and NOT reversible by this tool: the uploaded image stays in the shop's image store.
//
// AVAILABILITY (2026-09-30): (1) registered-ready and previewable (the preview reads nothing, prints the request's outline and the files' facts, and sends nothing); (2) the
// execution path is implemented and verified OFFLINE against a fake platform that answers only in the shape the page's code reads — AND it needs the shared change SC-1 (a page
// transport that can send a file body, `supportsMultipart: true`), which the page transport has since 5adb567 (the 千川 `asset-upload-image` sent its files through it on the real platform on 2026-10-01; this
// command has not been run there): on a transport without it every target is BLOCKED and nothing is sent; (3) real execution: not authorized; (4) never executed on the platform, never read back there.
//
// EVIDENCE GRADE B, all of it from the page's own front-end code; NOTHING here has been seen on the wire (no capture holds a request or an answer of this endpoint). Read in the
// local script store (ffa-goods, 2026-09-30; raw character offsets into async/45137.ea2a2dea.js, the goods pages' image component — `scene: "goods_img"`, raw offset 84444):
//   - the endpoint: `T="/product/img/batchupload"` @73144, the default `uploadApi` of the component (the prop `uploadApi` is read at @79002).
//   - the batch upload `G` @75539: `r=new FormData, t.forEach((e,t)=>r.append("image[".concat(t,"]"),e)), r.append("extra",JSON.stringify({request_source:"pc"})),
//     f().post("".concat(o,"?_bid=ffa_goods"),r,{onUploadProgress:n}).then(e=>e.data)` — POST, multipart, the files as `image[0]`, `image[1]`, … (@75763) and then `extra` (@75800), the URL
//     with `_bid=ffa_goods` and NOTHING else (the plain axios default instance, module 98107 = lib-axios: no `appid`, no `__token` / `_lid`; the page SDK signs the XHR), no timeout
//     (the single-file form `O` @73173, used for cropped screenshots, sets 2500 ms and sends one file as `image`). axios lets the browser write the multipart Content-Type (with its
//     boundary): this request carries no Content-Type of its own.
//   - the answer, as `G` reads it (@75964): `i.code` written as text must be "0" and then `i.data` IS the result; `Y` @76655 (files in chunks of TEN, one request each, in order, stopping
//     at the first failure: @76887 `r.push.apply(r, data)`) concatenates those lists, and the component turns each entry into a picture value with `formatUrl` (identity by default,
//     @79203; @82569 `t.map((t,n)=>eM(t,e[n]))`) — so `data` is a LIST with one entry per file, in the files' order, each entry an opaque text the page uses as the picture's `url`
//     (the sibling batch component @87081 builds `{ url: entry, name, size, type }` from each). Any other code: the page shows the platform's `msg` (「上传图片失败」 when it has none);
//     code "500001" with a message that contains 「商品素材-素材库」 is shown with that library name as a link to /ffa/creative/material_center — the platform's own words say the image
//     goes to, and is limited by, the shop's 商品素材-素材库.
//   - where the URL goes: the page's own type declaration says a `pic` node holds a list of `{ url }` (create-types.mjs; 38941.e24786c5.js raw offset 19286 reads the pic node as
//     `P.map(e => e.url)`), and a SKU row's `sku_pic` a list of text. The node's element shape beyond `url` is the platform's; the read-back of `fxg product-create` / `product-edit`
//     (the stored form must hold what was set) is what shows whether the platform took the URL this command returned.
//   - the page's own limits for a goods picture (width, height, size, file type) are the field's `check` configuration (a node member, `fxg product-schema --node pic` shows it as
//     `config`), not a constant: this command applies none of them — the platform judges the file and answers in its own words.
//
// What the tool adds on its own, and says so: a file must exist, be a regular file, be non-empty, carry the extension of an image type the page's pickers list (jpg, jpeg, png, webp:
// 93149.0af058b4.js raw offset 167401, `mime:"photo"===n?"jpg,png,jpeg,webp":void 0`) WITH the matching first bytes, be at most 10 MiB (the ceiling of the material library's own
// uploader, `e.size>0xa00000`, 93149.0af058b4.js raw offset 121184), and the run at most 24 MiB in
// all (the files travel through the page as text in ONE call); at most ten files per run (the page's chunk size); no file twice (same path or same content). Those are this tool's
// guards, not platform rules.
//
// Targets and verdicts. One request carries every file (the page's own chunk), so the answer is attributed by POSITION: entry i belongs to file i. An answer that is not a list, whose
// length differs from the number of files, or whose entries are not non-empty texts, or that names an entry twice, is an anomaly — every file is INDETERMINATE and the entries are
// listed unattributed (`upload.answerEntries`). There is NO independent read-back: the library's listing request (/shopuser/material/get_info, 93149.0af058b4.js raw offset 9512) is in no capture and its
// relation to the URLs `batchupload` returns has not been seen, so a file the platform acknowledged with an entry is ACCEPTED_UNVERIFIED (the run exits 1 and says why) — never
// VERIFIED_SUCCESS. The way to confirm an image is the create / edit read-back of a product that holds its URL.
//
// The way back: none by this tool (restorable: false). The image stays in the shop's 商品素材-素材库; the page's material center can remove it (its delete functions are not driven by any
// command of this tool). Running the command again uploads the file again (a second image).
//
// The file is data: it is read once, hashed, held in memory for the request and never printed, logged or stored; results carry its name (no directory), size, type and SHA-256.
//
// Not verified: the request and the answer on the wire; what `data` holds for a file the platform rejects within an otherwise accepted batch; that a URL this endpoint returns is what a
// picture field accepts; the HTTP form (refused: a write never goes over HTTP).

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { usageError } from '../../errors.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';

/** The page's own chunk size (`Y`, 45137.ea2a2dea.js raw offset 76655: more than ten files go in several requests). One run is one request. */
export const MAX_FILES = 10;
/** The ceiling of the material library's client rule (`e.size>0xa00000`, 93149.0af058b4.js raw offset 121184): this tool's guard for one file, not a platform rule. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
/** This tool's guard for one request: the files travel through the page as base64 text in a single call. */
export const MAX_TOTAL_BYTES = 24 * 1024 * 1024;
/** The page sets no timeout on the batch upload; a real picture set takes a while. */
export const UPLOAD_TIMEOUT_MS = 120000;
export const PATH = '/product/img/batchupload';
/** The URL's only query parameter (`"".concat(o,"?_bid=ffa_goods")`, raw offset 75859). */
export const UPLOAD_QUERY = Object.freeze({ _bid: 'ffa_goods' });
/** The `extra` field the page appends after the files (raw offset 75800). */
export const EXTRA = JSON.stringify({ request_source: 'pc' });
const UPLOADED = 'uploaded';
const PENDING = '(not uploaded)';

/** The extensions this tool accepts, with the type the browser's File carries for them and the first bytes that must match. */
const TYPES = Object.freeze({
    '.jpg': { mime: 'image/jpeg', format: 'jpeg' }, '.jpeg': { mime: 'image/jpeg', format: 'jpeg' },
    '.png': { mime: 'image/png', format: 'png' }, '.webp': { mime: 'image/webp', format: 'webp' },
});

/** The format the first bytes of a file show: jpeg, png, webp, or null. */
export function sniffFormat(bytes) {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
    if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
    if (bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
    return null;
}

const shown = (p) => (String(p).length > 80 ? `${String(p).slice(0, 80)}…` : String(p));

/**
 * The files of a run, read and checked (every rule is a usage error, raised before anything is made): `{ name, size, mime, format, sha256, bytes }` each. `name` is the file's
 * own name — no directory goes into a result or onto the wire.
 */
export function readImageFiles(paths) {
    if (!Array.isArray(paths) || paths.length === 0) throw usageError('give at least one image: --file <path>');
    if (paths.length > MAX_FILES) throw usageError(`--file names ${paths.length} files; one run takes at most ${MAX_FILES} (the page's own batch size)`);
    const files = [];
    const seenPaths = new Set();
    const seenHashes = new Map();
    let total = 0;
    for (const given of paths) {
        if (typeof given !== 'string' || given.trim() === '') throw usageError('--file needs a file path');
        const resolved = path.resolve(given);
        if (seenPaths.has(resolved)) throw usageError(`--file names ${shown(path.basename(resolved))} twice`);
        seenPaths.add(resolved);
        let stat;
        try {
            stat = fs.statSync(resolved);
        } catch (err) {
            throw usageError(`cannot read --file ${shown(given)} (${err?.code ?? 'error'}); nothing was made, read or sent`);
        }
        if (!stat.isFile()) throw usageError(`--file ${shown(given)} is not a regular file`);
        if (stat.size === 0) throw usageError(`--file ${shown(given)} is empty`);
        if (stat.size > MAX_FILE_BYTES) throw usageError(`--file ${shown(given)} is ${stat.size} bytes; this tool takes at most ${MAX_FILE_BYTES} per file (the material library's own client limit)`);
        total += stat.size;
        if (total > MAX_TOTAL_BYTES) throw usageError(`the files add up to more than ${MAX_TOTAL_BYTES} bytes; this tool sends at most that much in one run (the files travel through the page as text in one call)`);
        const ext = path.extname(resolved).toLowerCase();
        if (!Object.hasOwn(TYPES, ext)) throw usageError(`--file ${shown(given)}: the extension must be one of ${Object.keys(TYPES).join(', ')}`);
        let bytes;
        try {
            bytes = fs.readFileSync(resolved);
        } catch (err) {
            throw usageError(`cannot read --file ${shown(given)} (${err?.code ?? 'error'}); nothing was made, read or sent`);
        }
        const format = sniffFormat(bytes);
        if (format !== TYPES[ext].format) throw usageError(`--file ${shown(given)}: the extension says ${TYPES[ext].format}, the first bytes say ${format ?? 'something that is not jpeg, png or webp'}`);
        const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
        if (seenHashes.has(sha256)) throw usageError(`--file ${shown(given)} has the same content as ${shown(seenHashes.get(sha256))}: one image once`);
        seenHashes.set(sha256, path.basename(resolved));
        files.push({ name: path.basename(resolved), size: bytes.length, mime: TYPES[ext].mime, format, sha256, bytes });
    }
    return files;
}

/**
 * The request the page's batch upload makes for these files, in the shape shared change SC-1 gives a page transport: the plain parts of a multipart body (the fields in the page's
 * order — `image[0]` … then `extra` — the files as base64 with their own name and type) and NO Content-Type (the browser writes it with the boundary). `body` is null: a transport
 * that cannot send `multipart` sends nothing useful, which is why the command checks `supportsMultipart` first.
 */
export function uploadRequest(site, files) {
    const base = buildRequest({ site, method: 'POST', path: PATH, query: UPLOAD_QUERY });
    return {
        ...base,
        headers: [],
        bodyType: 'multipart',
        multipart: {
            parts: [
                ...files.map((f, i) => ({ name: `image[${i}]`, file: { name: f.name, type: f.mime, base64: f.bytes.toString('base64') } })),
                { name: 'extra', value: EXTRA },
            ],
        },
    };
}

/** What a preview or a result may say of the request: plain data, each file as its facts only (no bytes). */
export function describeUpload(files) {
    return {
        method: 'POST', path: PATH, query: { ...UPLOAD_QUERY },
        body: {
            form: 'multipart/form-data',
            ...Object.fromEntries(files.map((f, i) => [`image[${i}]`, { file: f.name, type: f.mime, bytes: f.size }])),
            extra: EXTRA,
        },
    };
}

/** Why a target is blocked when the transport cannot send a file body (the shared change SC-1). */
export const MULTIPART_MISSING = 'the page transport of this build cannot send a file body (the request needs multipart support in the page transport: shared change SC-1), so nothing can be sent';

const WAY_BACK = 'none by this tool: the uploaded image stays in the shop\'s image store (the platform\'s own words call it 商品素材-素材库); the page\'s material center can remove it, and no command of '
    + 'this tool does. Running the command again uploads the file again (a second image).';

const NO_READBACK = 'there is no independent read-back for an upload: the library\'s listing request (/shopuser/material/get_info) is in no capture and its relation to the URL this endpoint returns has '
    + 'not been seen, so an acknowledged file stays ACCEPTED_UNVERIFIED; a product form that holds the URL, read back by fxg product-create / product-edit, is what confirms it';

const isEntry = (v) => typeof v === 'string' && v.trim() !== '' && v.length <= 2000 && !/[\u0000-\u001f\u007f]/.test(v);

/**
 * The answer as the base attributes it: `data` must be a list with one non-empty text per file, in the files' order (see the header); file i is acknowledged by entry i. Anything else
 * is an anomaly and no file is attributed. `answer.entries` keeps the entries of a list of texts whatever happened, `answer.urls` the ones attributed.
 */
export function makeParseUpload(answer) {
    return function parseUploadAnswer(_data, { expectedIds, contract, envelope }) {
        const anomalies = [];
        const acknowledged = new Set();
        const rows = envelope?.data;
        if (!Array.isArray(rows)) {
            anomalies.push(`the answer's data is ${rows === undefined ? 'missing' : rows === null ? 'null' : typeof rows === 'object' ? 'an object' : `a ${typeof rows}`}, not the list of URLs the page reads (one per file)`);
        } else {
            if (rows.every((r) => typeof r === 'string')) answer.entries = rows.slice(0, 50);
            if (rows.length !== expectedIds.length) anomalies.push(`the answer lists ${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} for ${expectedIds.length} file(s): which entry belongs to which file cannot be told`);
            rows.forEach((row, i) => {
                if (!isEntry(row)) anomalies.push(`entry ${i + 1} is not a non-empty text`);
            });
            const seen = new Set();
            for (const row of rows) {
                if (!isEntry(row)) continue;
                if (seen.has(row)) anomalies.push('the answer names one entry twice');
                seen.add(row);
            }
            if (anomalies.length === 0) {
                expectedIds.forEach((id, i) => {
                    acknowledged.add(String(id));
                    answer.urls.set(String(id), rows[i]);
                });
            }
        }
        return {
            reportedErrorCount: null, attributedFailures: 0, unattributedFailureCount: 0, unattributedMessages: [], notices: [], hasExplicitFailure: false,
            hasUnattributedError: false, failuresById: new Map(), acknowledgedIds: acknowledged, listPresent: Array.isArray(rows), listEnumerates: true, contract,
            expectedIds: expectedIds.map(String), missingIds: [], extraIds: [], duplicateIds: [], anomalies, trustworthy: anomalies.length === 0,
        };
    };
}

// `--file` takes one path per occurrence: a list for the parser (paths may hold commas).
export const options = { file: { type: 'list' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy fxg product-image-upload — upload local image files to the shop's image store the way the publish page's picture fields do (WRITE: a preview unless --execute)

  --file <path>        an image file (${Object.keys(TYPES).join(', ')}; the first bytes must match), repeat it for more — at most ${MAX_FILES} per run, each at most ${MAX_FILE_BYTES} bytes, ${MAX_TOTAL_BYTES} bytes in all
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}                       (a write takes the page transport only: --transport http is a usage error, and DY_TRANSPORT does not apply to writes)
  --out <file>         write the JSON result to a file

Platform function: the 商品发布 page's picture upload (the image component of the goods pages), POST /product/img/batchupload?_bid=ffa_goods, a multipart body — the files as image[0],
image[1], … and then extra={"request_source":"pc"} — sent ONCE (all the files in one request, as the page's own chunk of ten) and never retried. The answer is a list with one URL per file,
in the files' order: that URL is what a picture field of the publish form holds (a pic node holds a list of { url }: \`fxg product-create --set 'pic=[{"url":"<the url>"}]'\`; \`fxg
product-schema --product-id <id> --node pic\` shows the elements of an existing product's field). The page's own limits for a goods picture (size, width, height, type) belong to the
field's configuration and are NOT applied here: the platform judges the file. The files are read once, hashed and sent from memory; a result carries each file's name (no directory),
size, type and SHA-256 — never its bytes. The preview reads nothing and sends nothing; it shows the request's outline and the files.
Sending a file body needs the page transport's shared change SC-1 (\`supportsMultipart\`), which the page transport has since 5adb567: on a transport without it every file is BLOCKED and nothing is sent.
Verdict: a file the platform acknowledges with an entry is ACCEPTED_UNVERIFIED — there is no independent read-back (the library's listing request is in no capture yet), so the run exits 1
and says so; it is never VERIFIED_SUCCESS. An answer that is not a list with one text per file is INDETERMINATE for every file (the entries are shown unattributed). Uploading again uploads again.
There is NO way back by this tool (restore is empty on purpose): the image stays in the shop's 商品素材-素材库.
Availability: registered and previewable; execution path verified offline against a fake platform (with a stand-in for SC-1); the request and the answer are read from the page's code
(grade B) and have not been seen on the wire; real execution is not authorized and this command has never run against the platform.
Not verified: the request and the answer on the wire; what data holds for a file the platform rejects inside an accepted batch; that a returned URL is what a picture field accepts; HTTP.
`;

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const files = readImageFiles(opts.file); // every usage error is raised here, before the transport exists
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const canSend = t.supportsMultipart === true;
        const byId = new Map(files.map((f, i) => [String(i + 1), f]));
        const answer = { urls: new Map(), entries: null };
        const plans = files.map((f, i) => ({
            id: String(i + 1), current: PENDING, desired: UPLOADED,
            // a blocked file gets the base's own words ("blocked (…); nothing would be sent for it" in a preview, "… nothing was sent for it" in a run)
            ...(canSend ? { previewDetail: `upload ${f.name} (${(f.size / 1024).toFixed(1)} KiB, ${f.mime}) as image[${i}] of one multipart request` } : { blocked: [MULTIPART_MISSING] }),
        }));
        if (!canSend) ctx.note?.(`warning: ${MULTIPART_MISSING}`);
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: 'image', endpointName: PATH, attempts: () => writeAttempts(t), maxTargets: MAX_FILES, restorable: false,
            parse: makeParseUpload(answer),
            describeRequest: (accepted) => describeUpload(accepted.map((p) => byId.get(p.id))),
            send: (accepted) => sendWrite(t, site, uploadRequest(site, accepted.map((p) => byId.get(p.id))), { timeoutMs: UPLOAD_TIMEOUT_MS }),
        });
        return finishWrite({
            site, command: 'product-image-upload', execute: opts.execute, run, ctx,
            extra: {
                upload: {
                    files: files.map((f, i) => ({ index: i, name: f.name, type: f.mime, format: f.format, bytes: f.size, sha256: f.sha256, url: answer.urls.get(String(i + 1)) ?? null })),
                    answerEntries: answer.urls.size === 0 ? answer.entries : null,
                    // a pic node holds a list of { url } (the page's own type declaration): the returned URLs in that shape, in the files' order, for `--set 'pic=<this>'`. Only the shape the
                    // page declares — whether the platform takes these URLs is what the read-back of the create / edit shows.
                    suggestedPicValue: answer.urls.size === files.length ? files.map((_, i) => ({ url: answer.urls.get(String(i + 1)) })) : null,
                    multipart: { transportCanSend: canSend, sharedChange: 'SC-1' },
                    extraField: EXTRA,
                    limits: { maxFiles: MAX_FILES, maxFileBytes: MAX_FILE_BYTES, maxTotalBytes: MAX_TOTAL_BYTES, note: 'this tool\'s guards (the page\'s chunk size and the material library\'s client limit), not platform rules' },
                    readBack: NO_READBACK,
                    wayBack: WAY_BACK,
                },
                gradeB: 'the request and the answer\'s reading are derived from the page\'s own code; none has been compared with one captured on the wire',
            },
        });
    } finally {
        t.close();
    }
}

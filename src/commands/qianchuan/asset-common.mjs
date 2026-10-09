// What the 千川 素材 UPLOAD commands of QC-10 share (asset-upload-image, asset-create-atlas): the front end's own rules for an image file, the image modes of the
// 图片库, how the upload answer is judged, how the two kinds of write request (a multipart file upload, a signed JSON POST) are put together, and the library reads that
// prove a write. Not a command: it exports no `run`.
//
// EVIDENCE: everything below is read from the tools app's own front-end code (grade B; bundle store qianchuan, `…/qc_main_mono/tools/static/js/`, read 2026-09-30), and the requests are built from it; the native page's
// own requests were not captured. The real runs of 2026-10-01 (acceptance run 2, tools/acceptance-qc-run2.mjs) recorded, through the commands' own record, the requests that were sent and the SHAPES of the answers
// (grade A, masked) for upload-image-by-mode, bind-image-to-owner and bind-carousel-to-owners — asset-upload-image.mjs and asset-create-atlas.mjs list them; what the platform answers to an image it refuses is still unseen.
//
// THE IMAGE UPLOAD OF THE 图片库 (「上传图片」 drawer, module 92788 of index~17.75579972.js; the atlas creation modal has its own, see asset-create-atlas.mjs):
//   1. POST /ad/api/creation/v1/material/upload-image-by-mode — a FormData: `fileName` (the local file's name), `imageMode` (the values of the five image modes joined by
//      commas), `Filedata` (the file), and `aavid` appended LAST by the tools app's request helper. index~17 @25579-25692:
//        `d=new FormData;d.append("fileName",r.name),d.append("imageMode",f.Xg["0"].imageModeList.map(e=>e.value).join(",")),d.append("Filedata",r)`
//      wrapper index~100.a8a2bbe6.js @34646 `L=e=>(0,i.tk)("/ad/api/creation/v1/material/upload-image-by-mode","POST",e,void 0,{headers:{App:"ef06…",
//      "X-CSRFToken":(0,n.ejW)("csrftoken"),"Content-Type":"application/x-www-form-urlencoded"}}).then(e=>({...(null==e?void 0:e.data)||{},status_code:…}))` (exported as `FV`,
//      @30005). The request helper `tk` (index~89.4feef388.js @11700-12100) does `(0,s.hpn)(i)?i.append("aavid",(0,s.AoA)()):i.aavid=(0,s.AoA)()`: a FormData gets the field,
//      a plain object gets the key. Content-Type "application/x-www-form-urlencoded" is what the page writes, but axios lets the browser set a FormData's own multipart
//      Content-Type (with the boundary): this file sends NO Content-Type of its own. The header `App` is a constant of the bundle (an application id, not an account value).
//   2. What the page does with the answer (index~17 @25692-26950): it reads `originHeight`, `originWidth`, `images` (a list), `originRatio` and `status_code` from `data`;
//      `status_code` 40002 is 「当前无上传权限」; the image MODE is the one whose `ratio` equals `originRatio` exactly (`find(e=>e.ratio===v)`), else 「图片尺寸比例不符合规范，请进行裁剪」
//      (the page then offers a crop, which needs upload-signal-image with a crop box: not offered here); then the width must lie in [minWidth, maxWidth], the height in
//      [minHeight, maxHeight] and the size (`images[0].size`) within maxSize of THAT mode; the image that is bound is the entry of `images` whose `usedImageMode` is the mode's
//      value, with its `imageWebUri` and `signUrl.mainUrl`; none → the crop message again.
//   3. POST /ad/api/creation/material/bind-image-to-owner { vids: [{ file_name, web_uri, original_image_uri }], aavid } (index~100 @34537, `O`, exported `eH`; called index~17
//      @29610 `(0,m.rS)(()=>(0,p.eH)({vids:l}))`, success when `e.message==="success"` → 「图片上传成功，2s 后将自动刷新」). `rS` (index~101.e3ff06b5.js @32123) is a
//      retry loop (three tries, status_code 0): the PAGE retries the bind on a failure, THIS TOOL SENDS IT ONCE and never retries.
// THE IMAGE MODES (module 92777 of index~100 @8404-10300, `Xg[0].imageModeList`): value 3 横版大图 ratio 1.78 (1280x720 to 2560x1440), 16 竖版大图 0.56 (1080x1920 to
// 2160x3840), 2 横版小图 1.52 (456x300 to 1368x900), 155 商品卡方图 1 (600x600 to 3000x3000), 216 商品卡竖图 0.75 (600x800 to 3000x4000); all jpg / png / jpeg, at most
// 0xa00000 bytes (10 MiB) except 216: 5242880 (5 MiB). The captured image list shows the same: every one of its rows carries `imageMode` 155 and `ratio` 1.
//
// THE ATLAS MODAL'S OWN UPLOAD (「新建图文」 modal, index~17.75579972.js @9487-9700 and index~11.fe57c0ba.js @10375; wrapper index~100.a8a2bbe6.js @31920 `h`, exported `lG`): the same multipart POST to
// /ad/api/creation/v1/material/upload-image-normal with `imageMode` EMPTY ("") — `i.append("fileName",o.name),i.append("imageMode",""),i.append("Filedata",o)` — and the same headers. The page reads
// `originRatio`, `originWidth`, `originHeight` and `images[0].signUrl.mainUrl` / `images[0].imageWebUri` from `data` and accepts the image when `[n>=.55&&n<=1.78, Number(r)>=360&&2560>=Number(r),
// o.size<=0xa00000].every(e=>e)` (the ratio and width of the ANSWER, the size of the LOCAL file), else 「图片尺寸或大小不符合规范，请重新上传」. The image is NOT bound into the library: its `imageWebUri` goes into
// the atlas' `images: [{ uri }]` (bind-carousel-to-owners) and nowhere else. The modal's text says 「支持jpg，png，jpeg等图片格式，9:16≤宽高比≤16:9，360px≤宽度≤2560px，单个图片大小不超过10M」.
//
// THE REQUEST LAYER of the tools app (index~89.4feef388.js @7158-7420): every request gets `X-CSRFToken` (the `csrftoken` cookie), `qc-sid`, `qc-record-id`, `qc-tea-project-id`
// (window globals) and `params.aavid` / `params.gfversion`; then `validatorFeMiddleware` (index~104.1043921f.js @32639) signs it: qc-auth = md5-hex(upper-case(key X&Y
// "<data>M#N<METHOD>M#N<path>M#N<date>" X&Y key)) with data = JSON.stringify(request body) — for a FormData that is "{}", a FormData having no own enumerable property. This
// file sends qc-date, qc-key, qc-auth (data "{}" for the upload, the body text for the JSON posts) and X-CSRFToken; NOT qc-sid / qc-record-id / qc-tea-project-id (window
// globals a command may not read). Whether the platform requires any of them was not seen (the gateway does check the signature: index~104 @31014 「用户验签不通过」).
//
// WHAT A COMMAND CANNOT DO BY ITSELF: send a file. The request object this file builds carries `multipart` (fields in order, the file as base64 with its name and type), and a transport that can send it says
// so with `supportsMultipart: true`. The page transport can since the shared change SC-1 (it sends a FormData from the page; the upload worked on the real platform on 2026-10-01). A command built on this file still
// marks its target BLOCKED when the transport does not say so, and nothing is sent.
//
// THE FILE IS DATA: it is read once, hashed, held in memory for the request and never printed, logged or stored; results carry its name, size, format, dimensions and SHA-256.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { beijingDate } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { parseWriteResponse } from '../../write-plan.mjs';
import { accountQuery, mismatch } from './common.mjs';
import { listingPage, materialFacts } from './material-state.mjs';
import { postParts, qcAuthHeaders } from './material-write-common.mjs';

/** The `App` header the page puts on its image uploads: a constant of the bundle (index~100.a8a2bbe6.js @34646). */
export const TOOLS_APP_ID = 'ef06410935c24ec387a926f34b3a70f3';

export const PATHS = Object.freeze({
    uploadByMode: '/ad/api/creation/v1/material/upload-image-by-mode',
    uploadNormal: '/ad/api/creation/v1/material/upload-image-normal',
    bindImage: '/ad/api/creation/material/bind-image-to-owner',
    bindCarousel: '/ad/api/creation/v1/material/bind-carousel-to-owners',
});

const MIB = 1024 * 1024;
/** The largest file any image mode of the 图片库 takes (10 MiB, the page's `0xa00000`). */
export const MAX_IMAGE_BYTES = 10 * MIB;

/** The five image modes of the 图片库 upload, in the order the page sends them (module 92777, see the header). */
export const IMAGE_MODES = Object.freeze([
    { value: 3, text: '横版大图', ratio: 1.78, ratioTip: '16:9', minWidth: 1280, minHeight: 720, maxWidth: 2560, maxHeight: 1440, maxSize: 10 * MIB },
    { value: 16, text: '竖版大图', ratio: 0.56, ratioTip: '9:16', minWidth: 1080, minHeight: 1920, maxWidth: 2160, maxHeight: 3840, maxSize: 10 * MIB },
    { value: 2, text: '横版小图', ratio: 1.52, ratioTip: '1.52', minWidth: 456, minHeight: 300, maxWidth: 1368, maxHeight: 900, maxSize: 10 * MIB },
    { value: 155, text: '商品卡方图', ratio: 1, ratioTip: '1:1', minWidth: 600, minHeight: 600, maxWidth: 3000, maxHeight: 3000, maxSize: 10 * MIB },
    { value: 216, text: '商品卡竖图', ratio: 0.75, ratioTip: '3:4', minWidth: 600, minHeight: 800, maxWidth: 3000, maxHeight: 4000, maxSize: 5242880 },
].map((m) => Object.freeze(m)));
/** The `imageMode` field of the upload: every mode's value, comma-joined (`imageModeList.map(e=>e.value).join(",")`). */
export const IMAGE_MODE_FIELD = IMAGE_MODES.map((m) => m.value).join(',');

/** The library name of an image: 1 to 50 (the drawer's `edit-name-config: { maxLen: 50, minLen: 1 }`, index~17 @30740; counted here by string length). */
export const NAME_MAX = 50;

/**
 * The 图文 (atlas) rules of the 「新建图文」 modal (index~11.fe57c0ba.js): a name (max-length "50" @14628, required: 「请输入图文名称」), a description (max-length "1000" @14987, optional),
 * 2 to 35 images (@12953 「图片数量限制 2 ~ 35 张」, @5233 `R=(0,t.ref)(35)`), and the picker's filter over the library's images (@12404):
 * `[a>=.55&&a<=1.78, Number(l)>=360&&2560>=Number(l), 0xa00000>=Number(t)].every(…)` with `ratio`, `width`, `size` of the row.
 */
export const ATLAS = Object.freeze({
    minImages: 2, maxImages: 35, nameMax: 50, descriptionMax: 1000,
    ratioMin: 0.55, ratioMax: 1.78, widthMin: 360, widthMax: 2560, maxBytes: 10 * MIB,
});

/** How long a file upload may take (the page's own request timeout is 60 s; a file is slower). */
export const UPLOAD_TIMEOUT_MS = 120000;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nonEmptyText = (v) => typeof v === 'string' && v !== '';

// ---------------------------------------------------------------------------------------------------------------------------------
// The image file

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
/** The extensions the page's file types (`image/jpg`, `image/png`, `image/jpeg`) stand for, and the format each one must hold. */
const EXTENSIONS = Object.freeze({ '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png' });
const MIME = Object.freeze({ jpeg: 'image/jpeg', png: 'image/png' });

/**
 * What a buffer is, if it is a PNG or a JPEG whose header can be read: { format, width, height } or null. Only the header is read (PNG: the IHDR
 * chunk that must come first; JPEG: the first start-of-frame marker); nothing is decoded. A width or height of 0 is not an image.
 */
export function imageInfo(buf) {
    if (!Buffer.isBuffer(buf)) return null;
    if (buf.length >= 24 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
        if (buf.readUInt32BE(8) !== 13 || buf.toString('latin1', 12, 16) !== 'IHDR') return null;
        const width = buf.readUInt32BE(16);
        const height = buf.readUInt32BE(20);
        return width > 0 && height > 0 ? { format: 'png', width, height } : null;
    }
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        let i = 2;
        while (i + 3 < buf.length) {
            if (buf[i] !== 0xff) { i += 1; continue; }
            let marker = buf[i + 1];
            while (marker === 0xff && i + 2 < buf.length) { i += 1; marker = buf[i + 1]; } // fill bytes
            i += 2;
            if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // markers without a length
            if (marker === 0xd9) return null; // end of image before any frame header
            if (i + 1 >= buf.length) return null;
            const length = buf.readUInt16BE(i);
            if (length < 2) return null;
            if (JPEG_SOF.has(marker)) {
                if (i + 7 > buf.length) return null;
                const height = buf.readUInt16BE(i + 3);
                const width = buf.readUInt16BE(i + 5);
                return width > 0 && height > 0 ? { format: 'jpeg', width, height } : null;
            }
            i += length;
        }
        return null;
    }
    return null;
}

const ratioOf = (width, height) => Math.round((width / height) * 100) / 100;

/** The image modes whose size range holds the image and whose ratio is within a rounding step of it. A hint only: the platform's `originRatio` decides. */
export function plausibleModes(width, height) {
    const r = width / height;
    return IMAGE_MODES.filter((m) => width >= m.minWidth && width <= m.maxWidth && height >= m.minHeight && height <= m.maxHeight && Math.abs(r - m.ratio) <= 0.011).map((m) => m.value);
}

/**
 * The local file an upload takes, checked against what the page checks before it sends a file (the mode config's `limitType` jpg / png / jpeg and `maxSize`) and against what
 * makes a file no image at all (a header that cannot be read). Every problem is a usage error (exit 2) raised before anything is made. The file is read ONCE, here.
 * @returns {{path: string, name: string, size: number, format: 'png'|'jpeg', mime: string, width: number, height: number, ratio: number, sha256: string, fits: number[], bytes: Buffer}}
 *   `bytes` is not enumerable: a JSON of the result cannot carry the file.
 */
export function readImageFile(file, { keepBytes = true } = {}) {
    if (typeof file !== 'string' || file === '') throw usageError('--file is required: the image to upload (a jpg, jpeg or png of at most 10 MiB)');
    const shown = file.length > 200 ? `${file.slice(0, 200)}…` : file;
    let stat;
    try {
        stat = fs.statSync(file);
    } catch (err) {
        throw usageError(`--file ${shown}: cannot be read (${err?.code ?? 'error'})`);
    }
    if (!stat.isFile()) throw usageError(`--file ${shown} is not a regular file`);
    if (stat.size === 0) throw usageError(`--file ${shown} is empty`);
    if (stat.size > MAX_IMAGE_BYTES) throw usageError(`--file ${shown} is ${stat.size} bytes; the page takes at most ${MAX_IMAGE_BYTES} (10 MiB) for an image`);
    const name = path.basename(file);
    const ext = path.extname(name).toLowerCase();
    if (!Object.hasOwn(EXTENSIONS, ext)) throw usageError(`--file ${shown}: the page takes jpg, jpeg and png images (image/jpg, image/png, image/jpeg); this file's extension is "${ext.slice(0, 12)}"`);
    let bytes;
    try {
        bytes = fs.readFileSync(file);
    } catch (err) {
        throw usageError(`--file ${shown}: cannot be read (${err?.code ?? 'error'})`);
    }
    if (bytes.length > MAX_IMAGE_BYTES) throw usageError(`--file ${shown} grew to ${bytes.length} bytes while it was read; the page takes at most ${MAX_IMAGE_BYTES}`);
    const info = imageInfo(bytes);
    if (info === null) throw usageError(`--file ${shown} is not a readable PNG or JPEG (its header could not be read)`, 'Only the header is read; nothing was sent.');
    if (info.format !== EXTENSIONS[ext]) throw usageError(`--file ${shown}: the extension says ${EXTENSIONS[ext]} but the content is ${info.format}`, 'The page sends the type its file name implies; a mismatch is not sent.');
    const facts = {
        path: file, name, size: bytes.length, format: info.format, mime: MIME[info.format], width: info.width, height: info.height, ratio: ratioOf(info.width, info.height),
        sha256: crypto.createHash('sha256').update(bytes).digest('hex'), fits: plausibleModes(info.width, info.height),
    };
    if (keepBytes) Object.defineProperty(facts, 'bytes', { value: bytes, enumerable: false });
    return facts;
}

/**
 * The content of a file that readImageFile checked without keeping it (a run with many files keeps one in memory at a time): read again and compared with the hash taken when it was
 * checked. A file that changed since (or cannot be read now) is refused — what is sent is what was checked.
 * @returns {{ok: true, bytes: Buffer}|{ok: false, reason: string}}
 */
export function loadBytes(facts) {
    let bytes;
    try {
        bytes = fs.readFileSync(facts.path);
    } catch (err) {
        return { ok: false, reason: `the file cannot be read now (${err?.code ?? 'error'})` };
    }
    if (bytes.length !== facts.size || crypto.createHash('sha256').update(bytes).digest('hex') !== facts.sha256) return { ok: false, reason: 'the file changed after it was checked' };
    return { ok: true, bytes };
}

/** What a result may say about the file: everything but its content and its path. */
export function fileSummary(facts) {
    return { name: facts.name, bytes: facts.size, format: facts.format, width: facts.width, height: facts.height, ratio: facts.ratio, sha256: facts.sha256, plausibleImageModes: facts.fits };
}

/** The name an image gets in the library: --name as given, else the file's own name (the page's `file_name: e.name`); 1 to 50 characters. */
export function libraryName(given, facts) {
    const name = given === undefined ? facts.name : given;
    if (typeof name !== 'string' || name.trim() === '') throw usageError('--name must not be empty');
    if (name.length > NAME_MAX) throw usageError(`the library name is ${name.length} characters long; the page's name field takes at most ${NAME_MAX} (counted by string length)`, given === undefined ? 'The file name is the default name: give --name.' : '');
    return name;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The upload answer, as the page reads it

const numberish = (v) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+(\.\d+)?$/.test(v) ? Number(v) : NaN);

/**
 * The answer of upload-image-by-mode (`data`, and the `status_code` the wrapper adds) judged the way the drawer's upload function judges it — see the header, point 2.
 * The page's fallbacks are NOT copied: it reads a missing width as 1280 and a missing height as 720; here a dimension that is not a positive number is an answer
 * this code was not built on (`unreadable`), and nothing is bound on it.
 * @returns {{kind: 'ok', mode: object, webUri: string, originalUri: string, width: number|null, height: number|null, originWidth: number, originHeight: number, originRatio: number, size: number}
 *          | {kind: 'refused', code: 'no-mode'|'width'|'height'|'size'|'no-variant', words: string, originWidth?: number, originHeight?: number, originRatio?: *, mode?: object}
 *          | {kind: 'unreadable', problems: string[]}}
 */
export function judgeUploadAnswer(data) {
    if (!isObject(data)) return { kind: 'unreadable', problems: ['the answer carries no data object'] };
    const problems = [];
    const { originRatio, images } = data;
    const originWidth = numberish(data.originWidth);
    const originHeight = numberish(data.originHeight);
    if (!(originWidth > 0)) problems.push('originWidth is missing or is not a positive number');
    if (!(originHeight > 0)) problems.push('originHeight is missing or is not a positive number');
    if (originRatio === undefined || originRatio === null) problems.push('originRatio is missing');
    if (!Array.isArray(images) || images.length === 0) problems.push('images is missing or is not a non-empty list');
    else if (images.some((x) => !isObject(x))) problems.push('images holds an entry that is not an object');
    if (problems.length) return { kind: 'unreadable', problems };
    const facts = { originWidth, originHeight, originRatio };
    // the page compares with `===`: a ratio that arrives as text matches no mode
    const mode = IMAGE_MODES.find((m) => m.ratio === originRatio);
    if (!mode) return { kind: 'refused', code: 'no-mode', words: '图片尺寸比例不符合规范，请进行裁剪', ...facts };
    if (!(mode.minWidth <= originWidth && originWidth <= mode.maxWidth)) return { kind: 'refused', code: 'width', words: '图片尺寸（ 宽度 ）不符合规范，请检查后重新上传', mode, ...facts };
    if (!(mode.minHeight <= originHeight && originHeight <= mode.maxHeight)) return { kind: 'refused', code: 'height', words: '图片尺寸（ 高度 ）不符合规范，请检查后重新上传', mode, ...facts };
    const size = Number(images[0].size);
    if (!(size <= mode.maxSize)) return { kind: 'refused', code: 'size', words: '图片文件大小不符合规范，请检查后重新上传', mode, ...facts };
    const variant = images.find((x) => Number(x.usedImageMode) === mode.value);
    if (!variant || !nonEmptyText(variant.imageWebUri)) return { kind: 'refused', code: 'no-variant', words: '图片尺寸比例不符合规范，请进行裁剪', mode, ...facts };
    const original = variant.signUrl?.mainUrl;
    if (!nonEmptyText(original)) return { kind: 'unreadable', problems: [`the image of mode ${mode.value} carries no signUrl.mainUrl (the page binds it as original_image_uri)`] };
    const width = Number(variant.width);
    const height = Number(variant.height);
    return {
        kind: 'ok', mode, webUri: variant.imageWebUri, originalUri: original, width: width > 0 ? width : null, height: height > 0 ? height : null,
        originWidth, originHeight, originRatio, size,
    };
}

/**
 * The answer of the atlas modal's upload-image-normal (`data`) judged the way the modal judges it (see the header): the ratio and the width of the ANSWER within the picker's range and the
 * size of the LOCAL file within 10 MiB. The page's uri is `images[0].imageWebUri`; here it must be non-empty text (the page would go on with `undefined`). As for the by-mode answer, a
 * dimension that is not a number is an answer this code was not built on (`unreadable`): nothing is attached to an atlas on it.
 * @returns {{kind: 'ok', webUri: string, width: number, height: number, ratio: number}
 *          | {kind: 'refused', code: 'ratio'|'width'|'size', words: string, ratio: number, width: number}
 *          | {kind: 'unreadable', problems: string[]}}
 */
export function judgeNormalUploadAnswer(data, localSize) {
    if (!isObject(data)) return { kind: 'unreadable', problems: ['the answer carries no data object'] };
    const problems = [];
    const ratio = numberish(data.originRatio);
    const width = numberish(data.originWidth);
    const height = numberish(data.originHeight);
    if (!(ratio > 0)) problems.push('originRatio is missing or is not a positive number');
    if (!(width > 0)) problems.push('originWidth is missing or is not a positive number');
    if (!(height > 0)) problems.push('originHeight is missing or is not a positive number');
    if (!Array.isArray(data.images) || data.images.length === 0 || !isObject(data.images[0])) problems.push('images is missing, empty or its first entry is not an object');
    else if (!nonEmptyText(data.images[0].imageWebUri)) problems.push('images[0].imageWebUri is missing or is not text (the atlas takes this uri)');
    if (problems.length) return { kind: 'unreadable', problems };
    const words = '图片尺寸或大小不符合规范，请重新上传';
    if (!(ratio >= ATLAS.ratioMin && ratio <= ATLAS.ratioMax)) return { kind: 'refused', code: 'ratio', words, ratio, width };
    if (!(width >= ATLAS.widthMin && width <= ATLAS.widthMax)) return { kind: 'refused', code: 'width', words, ratio, width };
    if (!(localSize <= ATLAS.maxBytes)) return { kind: 'refused', code: 'size', words, ratio, width };
    return { kind: 'ok', webUri: data.images[0].imageWebUri, width, height, ratio };
}

/**
 * An upload step's answer (already judged: judgeUploadAnswer or judgeNormalUploadAnswer) as runWritePlan attributes from it: an answer the page's rules accept acknowledges the target;
 * one they refuse fails it with the page's own words (the file the platform accepted stays where it is, in no list) — `nothing` says what was not done because of it; one nobody can read
 * is left in doubt. No independent read-back exists for an unbound upload, so an accepted one ends ACCEPTED_UNVERIFIED at best.
 */
export function parseUploadAnswer(judged, parseOptions, { nothing = 'Nothing was bound' } = {}) {
    const id = parseOptions.expectedIds[0];
    if (judged.kind === 'ok') return parseWriteResponse({ list: [{ id }] }, { ...parseOptions, idKind: 'id' });
    if (judged.kind === 'refused') {
        return parseWriteResponse({ errorCount: 1, errorDetails: [{ id, msg: `the platform accepted the file, but its answer does not fit the page's own rules (${judged.code}): ${judged.words}. ${nothing}` }] }, { ...parseOptions, idKind: 'id' });
    }
    const parsed = parseWriteResponse({}, { ...parseOptions, idKind: 'id' });
    return { ...parsed, anomalies: [...parsed.anomalies, ...judged.problems], trustworthy: false };
}

/**
 * Whether the run goes on to the next write after an upload step: only when the step ended in an accepted upload (nothing stopped it, nothing failed, the answer was not left in doubt)
 * AND the answer was judged fit by the page's rules. `reason` says why not, for the result.
 */
export function bindDecision(uploadRun, judged) {
    const item = uploadRun.items[0];
    if (uploadRun.stop) return { proceed: false, reason: 'the run met a wall or a login problem during the upload step' };
    if (item.outcome !== OUTCOME.ACCEPTED_UNVERIFIED) return { proceed: false, reason: `the upload step ended ${item.outcome}, not in an accepted upload` };
    if (judged?.kind !== 'ok') return { proceed: false, reason: 'the upload answer does not fit the page\'s rules' };
    return { proceed: true, reason: null };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The requests

/**
 * The file upload as a request object: the account in the query (aavid, gfversion), the headers the page sends with an upload (App, X-CSRFToken, and the request layer's
 * qc-date / qc-key / qc-auth over "{}" — see the header) and NO Content-Type, and `multipart`: the fields in the page's order (fileName, imageMode, Filedata, aavid last).
 * `body` is null: a transport that cannot send `multipart` sends nothing useful, which is why a command checks `supportsMultipart` first.
 */
export function buildUploadRequest(account, facts, { csrf, path: p = PATHS.uploadByMode, imageMode = IMAGE_MODE_FIELD, now, key } = {}) {
    if (typeof csrf !== 'string' || csrf === '') throw new TypeError('buildUploadRequest: the page always sends X-CSRFToken with an upload; csrf is required');
    const sig = qcAuthHeaders({ method: 'POST', path: p, data: '{}', ...(now === undefined ? {} : { now }), ...(key === undefined ? {} : { key }) });
    const base = buildRequest({ site: SITES.qianchuan, method: 'POST', path: p, query: accountQuery(account) });
    return {
        ...base,
        headers: [['App', TOOLS_APP_ID], ['X-CSRFToken', csrf], ['qc-date', sig['qc-date']], ['qc-key', sig['qc-key']], ['qc-auth', sig['qc-auth']]],
        bodyType: 'multipart',
        multipart: {
            parts: [
                { name: 'fileName', value: facts.name },
                { name: 'imageMode', value: imageMode },
                { name: 'Filedata', file: { name: facts.name, type: facts.mime, base64: facts.bytes.toString('base64') } },
                { name: 'aavid', value: account.aavid },
            ],
        },
    };
}

/** What a result or a preview may say about the upload request: plain data, the file as its facts only. */
export function describeUpload(account, facts, { path: p = PATHS.uploadByMode, imageMode = IMAGE_MODE_FIELD } = {}) {
    return {
        method: 'POST', path: p, query: accountQuery(account),
        body: { form: 'multipart/form-data', fileName: facts.name, imageMode, Filedata: { file: facts.name, type: facts.mime, bytes: facts.size }, aavid: account.aavid },
    };
}

/**
 * A signed JSON POST of the tools app: the account in the query and last in the body (`tk`), Content-Type application/json, X-CSRFToken when the account context has the
 * cookie (the request layer adds it to every request), and qc-date / qc-key / qc-auth over the body text that is sent.
 */
export function buildJsonPost(account, p, body, { csrf, now, key } = {}) {
    const parts = postParts(account, p, body);
    const text = JSON.stringify(parts.body);
    const sig = qcAuthHeaders({ method: 'POST', path: p, data: text, ...(now === undefined ? {} : { now }), ...(key === undefined ? {} : { key }) });
    return buildRequest({
        site: SITES.qianchuan, method: 'POST', path: p, query: parts.query, body: text, bodyType: 'json',
        headers: [
            ['Content-Type', 'application/json'], ...(typeof csrf === 'string' && csrf !== '' ? [['X-CSRFToken', csrf]] : []),
            ['qc-date', sig['qc-date']], ['qc-key', sig['qc-key']], ['qc-auth', sig['qc-auth']],
        ],
    });
}

/** The plain data of a JSON post, for describeRequest (never headers). */
export function describeJsonPost(account, p, body) {
    return postParts(account, p, body);
}

/** The bind-image-to-owner body for one uploaded image. */
export function bindImageBody(name, judged) {
    return { vids: [{ file_name: name, web_uri: judged.webUri, original_image_uri: judged.originalUri }] };
}

/** The bind-carousel-to-owners body (the page's key order; `musicUri` is left out as it is when no audio is chosen; a missing description is the page's initial ""). */
export function carouselBody({ name, description, uris }) {
    return { description, fileName: name, images: uris.map((uri) => ({ uri })) };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// The library, read

/**
 * The first `maxPages` pages (newest first) of the image library, every row checked (materialFacts). `complete` only when the platform said there was no more and no row
 * came twice: a row missing from a window that is not complete is not proven absent.
 * @returns {Promise<{rows: object[], pages: number, complete: boolean, repeated: number}>}
 */
export async function readImageWindow(t, account, { maxPages = 3, pageSize = 50 } = {}) {
    const start = beijingDate(-7);
    const end = beijingDate(-1);
    const rows = [];
    const shown = new Set();
    let repeated = 0;
    let pages = 0;
    let more = true;
    for (let page = 1; page <= maxPages && more; page += 1) {
        const what = `素材 image page ${page}`;
        const answer = await listingPage(t, account, 'image', { page, pageSize, start, end });
        pages += 1;
        more = answer.hasMore;
        if (answer.list.length === 0 && more) throw mismatch(what, '"hasMore" is true but the page has no rows');
        answer.list.forEach((row, i) => {
            const facts = materialFacts(row, 'image', `${what} row ${i}`);
            if (shown.has(facts.materialId)) repeated += 1;
            else shown.add(facts.materialId);
            rows.push(row);
        });
    }
    return { rows, pages, complete: !more && repeated === 0, repeated };
}

/**
 * The first `maxPages` pages (newest first) of the 图文 library, every row checked (materialFacts). The end of the listing is the platform's `hasMore` where it says, else its `total`
 * (asset listing pages carry at least one of them). `complete` only when the end was reached and no row came twice.
 * @returns {Promise<{rows: object[], pages: number, complete: boolean, repeated: number}>}
 */
export async function readAtlasWindow(t, account, { maxPages = 3, pageSize = 50 } = {}) {
    const start = beijingDate(-7);
    const end = beijingDate(-1);
    const rows = [];
    const shown = new Set();
    let repeated = 0;
    let pages = 0;
    let more = true;
    for (let page = 1; page <= maxPages && more; page += 1) {
        const what = `素材 atlas page ${page}`;
        const answer = await listingPage(t, account, 'atlas', { page, pageSize, start, end });
        pages += 1;
        answer.list.forEach((row, i) => {
            const facts = materialFacts(row, 'atlas', `${what} row ${i}`);
            if (shown.has(facts.materialId)) repeated += 1;
            else shown.add(facts.materialId);
            rows.push(row);
        });
        more = answer.hasMore !== null ? answer.hasMore : rows.length < answer.reportedTotal;
        if (answer.list.length === 0 && more) throw mismatch(what, 'the listing says there is more but the page has no rows');
    }
    return { rows, pages, complete: !more && repeated === 0, repeated };
}

// The patient read-back (READ_BACK_WAITS_MS, readPatiently) lives in read-back.mjs, for every command whose proof may lag; re-exported here, where the asset commands import it from.
export { READ_BACK_WAITS_MS, readPatiently } from './read-back.mjs';

/** The rows of an image window that carry `webUri` among their `imageUris`. */
export const rowsWithUri = (rows, webUri) => rows.filter((r) => Array.isArray(r.imageUris) && r.imageUris.includes(webUri));

/** The parts of an image row a result may show. */
export function imageRowSummary(row) {
    return {
        materialId: String(row.materialid), fileName: row.fileName, imageMode: Number.isSafeInteger(row.imageMode) ? row.imageMode : null,
        width: Number.isSafeInteger(row.width) ? row.width : null, height: Number.isSafeInteger(row.height) ? row.height : null,
    };
}

/**
 * Whether a library image is one the atlas modal's picker offers (its filter, see ATLAS): null when it is, else the reason. A field the filter reads that the row does not
 * carry as a number (the size as text or a number) is the reason too — the picker would drop such a row.
 */
export function atlasImageProblem(row) {
    const size = Number(row.size);
    if (typeof row.ratio !== 'number' || !(row.ratio >= ATLAS.ratioMin && row.ratio <= ATLAS.ratioMax)) return `its ratio is ${typeof row.ratio === 'number' ? row.ratio : 'not a number'}; the atlas picker offers ${ATLAS.ratioMin} to ${ATLAS.ratioMax} only`;
    if (typeof row.width !== 'number' || !(row.width >= ATLAS.widthMin && row.width <= ATLAS.widthMax)) return `its width is ${typeof row.width === 'number' ? row.width : 'not a number'}; the atlas picker offers ${ATLAS.widthMin} to ${ATLAS.widthMax} only`;
    if (!(size <= ATLAS.maxBytes)) return `its size is ${row.size === undefined ? 'unknown' : String(row.size).slice(0, 20)}; the atlas picker offers at most ${ATLAS.maxBytes} bytes`;
    return null;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// What a result may show of an answer

/**
 * The key names an answer's shape may show: the protocol's own words and the names of the fields the page's code reads from the answers of these writes (an image's uri and
 * size, the atlas id). Every other key — an object keyed by ids or uris — is shown as <key>.
 */
export const ASSET_SHAPE_KEYS = new Set([
    'status_code', 'statusCode', 'status', 'code', 'message', 'msg', 'data', 'request_id', 'requestId', 'log_id', 'logId', 'success', 'error', 'errors', 'reason', 'result', 'results',
    'list', 'total', 'count', 'hasMore', 'has_more',
    'originRatio', 'originWidth', 'originHeight', 'images', 'imageWebUri', 'imageWebUrl', 'signUrl', 'mainUrl', 'usedImageMode', 'size', 'width', 'height',
    'carousel', 'materialId', 'audio', 'uri', 'fileName', 'file_name', 'description', 'id', 'name', 'title', 'tags',
]);

/** The STRUCTURE of an answer — key names from ASSET_SHAPE_KEYS, types, list lengths — never a value; depth four, five list entries, twelve keys. */
export function assetShape(value, depth = 0) {
    if (value === null) return 'null';
    if (Array.isArray(value)) {
        if (value.length === 0) return 'list(0)';
        if (depth >= 4) return `list(${value.length})`;
        const kinds = [...new Set(value.slice(0, 5).map((x) => JSON.stringify(assetShape(x, depth + 1))))].map((k) => JSON.parse(k));
        return { list: value.length, of: kinds.length === 1 ? kinds[0] : kinds };
    }
    if (typeof value === 'object') {
        const entries = Object.entries(value);
        if (depth >= 4) return `object(${entries.length} keys)`;
        const out = Object.fromEntries(entries.slice(0, 12).map(([k, v]) => [ASSET_SHAPE_KEYS.has(k) ? k : '<key>', assetShape(v, depth + 1)]));
        if (entries.length > 12) out['…'] = `${entries.length - 12} more keys`;
        return out;
    }
    if (typeof value === 'string') return `text(${value.length})`;
    if (typeof value === 'number') return Number.isInteger(value) ? 'int' : 'number';
    return typeof value;
}

/** Why a target is blocked when the transport cannot send a file body (the shared change SC-1, see the header). */
export const MULTIPART_MISSING = 'the page transport of this build cannot send a file body (the request needs multipart support in the page transport: shared change SC-1), so nothing can be sent';

/** Why a target is blocked when the tab holds no csrftoken cookie: the page sends it with every upload, so a request without it is not the page's request. */
export const CSRF_MISSING = 'the open 千川 tab holds no csrftoken cookie, which the page sends as X-CSRFToken with an upload; a request without it is not the request the page makes, so nothing is sent';

// ---------------------------------------------------------------------------------------------------------------------------------
// Help

/** The image modes as the help prints them. */
export const MODES_HELP = IMAGE_MODES.map((m) => `${m.value} ${m.text} (ratio ${m.ratioTip}, ${m.minWidth}x${m.minHeight} to ${m.maxWidth}x${m.maxHeight}, at most ${m.maxSize} bytes)`).join('; ');

/**
 * What every asset command's help says about evidence and availability (see the handoff for the four levels). What each command really ran is told in the paragraph of its own help before this one and in its
 * source header.
 */
export const ASSET_AVAILABILITY_HELP = `
Availability: registered and previewable; the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the page's front-end code reads or a real run
showed. Real execution is authorized per batch, never as a standing permission: the second acceptance batch (2026-10-01; objects it made itself, all removed by it) was approved, and any other real run needs
a new written agreement (the files, the names, the way back). Evidence: the requests are built from the tools app's own code (grade B, cited in the source); the requests that batch really sent and the
shapes of their answers were recorded by the command itself (grade A, masked) and are told in the source header.
`;

// The account's 素材库 as the write commands of QC-10 see it: one material (or several) of the video / image / 图文 library, found by its
// material id in the listing the 素材库 pages send. The read side of `material-rename`, `material-tags-set`, `material-delete` and of
// the read commands `material-detail` and `material-atlases`. Not a command: it exports no `run`.
//
// THE LISTINGS. Video and image: the same request `qianchuan materials` sends (materials.mjs: GET /ad/api/creation/material/video-list |
// image-list, page / pageSize from 1, create_time descending, every filter empty, the page's metric window; captured 2026-09-28).
// 图文 (atlas): GET /ad/api/creation/v1/material/personal-carousels-list, built from the 图文库 page's own code — the tools app's
// `index~17.75579972.js` @52679 (state: `z={queryString:"",source:[],tags:[]}`, `q={page:1,pageSize:20,orderBy:"desc",field:"createTime"}`)
// and @55423
//   `let t={...q.value,...z.value,tags:z.value.tags.join(","),orderBy:"desc"===q.value.orderBy?2:1,field:(0,C.D)(…),source:…join(","),from:2,
//   metrics:A.value.join(","),metricsStartTime:…"YYYY-MM-DD 00:00:00",metricsEndTime:…"YYYY-MM-DD 23:59:59"},{personalCarousels:o,total:i}=await (0,V.ls)(t)`
// (`ls` is the wrapper of that path, `index~100.a8a2bbe6.js` @30927). So the atlas request is the image request without imageModes,
// auditStatuses and materialDeliveryStatus, with the same window. EVIDENCE GRADE B for the request's KEYS — but NOT for `metrics`: that value
// (`A.value.join(",")`) comes from the metric selector of the atlas page's OWN module (`module-id` CAROUSEL_LIBRARY_LIST "7460465270428270601",
// index~17 @52330 and @59800 — the video library's is "7460465270428254217", the picture library's "7469344271120744486"), which no capture has
// shown, so what it selects or defaults to is unknown: `atlasQuery` COPIES the video / image libraries' metrics list. UNVERIFIED — the first real
// answer will say whether the platform takes those names for this listing (an unknown name would end a run with PLATFORM_ERROR or SCHEMA_MISMATCH
// before any write, never after one). NO CAPTURE of an atlas listing exists: the answer's shape is what the pages read (`personalCarousels`, `total`; the picker in `index~10.ad88e810.js` @76436
// also reads `hasMore`). The atlas reader is therefore strict about what the page needs and open about what it does not: `personalCarousels`
// a list of rows that carry `materialId` and a text `fileName`, and at least one of `hasMore` (a boolean) and `total` (a count) so that the
// end of the listing can be known — anything else is SCHEMA_MISMATCH, and a first real answer that differs ends the run before any write.
//
// There is no by-id endpoint in what has been captured, so a material is found by reading pages until it appears (or every wanted material
// has) or the platform says there is no more. The read is bounded (`maxPages`): a material that is not in the pages read is "not found in
// what was read", and only a listing that ended can say "not in the account's list".
//
// WHAT A WRITE NEEDS FROM THE ROW (the page's own code, read 2026-09-29):
//   video  rename  `(0,y.g9)([{video_id:S.value.itemId,file_name:$.value,skip_empty_tags:!1,tags:S.value.tags}])`         index~22.57a197b6.js @16574
//   image  rename  `(0,y.vG)([{image_uri:…imageUris?.[0],file_name:$.value,skip_empty_tags:!1,tags:S.value.tags}])`      (same place)
//   atlas  rename  `(0,y.M$)([{material_id:S.value.materialId,file_name:$.value,tags:S.value.tags}])`                     index~22 @16984
//   delete: video `unbind-video?video_id_list=<itemId,…>`, image `unbind-image?image_id_list=<imageUris[0],…>`, atlas `delete-image-aggregate {materialIds}`
// and which field carries the name: for a video the page builds its table row with `fileName: e.title` (index~19.38bc54e1.js @30298), so the
// video's NAME is the list answer's `title`; an image row and an atlas row carry `fileName` itself. Every captured row (1 video, 20 images,
// 2026-09-28) had those fields — `itemId` a 32-character string, `title` and `fileName` strings, `imageUris` a list of one string — so they
// are REQUIRED here: missing or of another type is SCHEMA_MISMATCH. `tags` was on NONE of the captured rows (the account's tag library was
// empty): absent is "no tags key", present is kept exactly as the platform sent it (the page hands it back untouched); the page shows a row's
// tags as `e.info.tags.join("、")` (index~17 @3991), i.e. a list of texts, which is what materialTagNames() insists on when a command has to
// read them (`material-tags-set`).
//
// On all 20 captured image rows `imageId` and `materialid` were the same value and `imageUris` held exactly one entry; the material id used to
// find an image is `materialid` (what `qianchuan materials` prints as materialId), and the id its delete request takes is `imageUris[0]`.
//
// Seen on the real account on 2026-10-01 (the second acceptance batch): an image row with tags, in a raw read of the image listing after the real tag write (`tags: ["<tag name>"]`; a row without tags has no `tags`
// key), and atlas rows, in the read-backs of the atlas create and delete (an `images` list of `webUri` entries). Not seen: a video row with tags, an atlas row with tags, a row with no title, a material the listing
// shows twice.

import { DyError } from '../../errors.mjs';
import { beijingDate, objectField, readJson, rowsField, totalField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TYPES, materialBody, materialPage } from './materials.mjs';
import { accountQuery, mismatch } from './common.mjs';

/** The 图文库 listing (see the header): a path the tools app's own wrapper calls. */
export const ATLAS_LIST_PATH = '/ad/api/creation/v1/material/personal-carousels-list';
/** The three libraries the 素材库 pages have. */
export const MATERIAL_TYPES = Object.freeze(['video', 'image', 'atlas']);
/** The listing takes at most 50 rows a page (materials.mjs: 100 answered status_code 2001; the page's own size options are 10, 20 and 50). */
export const MAX_PAGE_SIZE = 50;

/** The row field that holds each library's material id (what `qianchuan materials` prints as materialId). */
const ID_FIELDS = Object.freeze({ video: 'materialId', image: 'materialid', atlas: 'materialId' });

const nonEmptyText = (v) => typeof v === 'string' && v !== '';

/** Refuses a type that is not one of the three libraries — a prototype key ("constructor", "__proto__") included. */
function checkType(type) {
    if (typeof type !== 'string' || !Object.hasOwn(ID_FIELDS, type)) throw new DyError('INTERNAL', `material type "${String(type).slice(0, 40)}" is not one of ${MATERIAL_TYPES.join(', ')}`);
}

/**
 * A JSON number above 2^53 has been rounded when the answer was parsed (1000000000000000401 arrives as 1000000000000000400): it cannot be compared with the id that was
 * asked for, and it must not be printed as an id either — so a listing row whose id is such a number is SCHEMA_MISMATCH, on the read path (materialFacts: every row a read
 * command projects) as on the write path (findMaterials: every row of every page it reads). An id sent as text, or a number JSON carries exactly, is an id.
 */
function checkExactId(row, idField, what) {
    const v = row[idField];
    if (typeof v === 'number' && !Number.isSafeInteger(v)) throw mismatch(what, `"${idField}" is a number too large to be read exactly (ids above 2^53 are rounded when parsed)`);
}

/**
 * The query of one atlas listing request, as the 图文库 page builds it (header): the image request's fields without the three the atlas page does not send.
 * `metrics` is the video / image libraries' list COPIED — the atlas page takes its own from its module's metric selector (header): unverified.
 */
export function atlasQuery({ page, pageSize, start, end }) {
    const { metrics } = materialBody({ page, pageSize, start, end });
    return {
        page: String(page), pageSize: String(pageSize), orderBy: '2', field: 'create_time', queryString: '', source: '', tags: '', from: '2', metrics,
        metricsStartTime: `${start} 00:00:00`, metricsEndTime: `${end} 23:59:59`,
    };
}

/**
 * One atlas listing answer: `data.personalCarousels` (rows with a materialId), and the end of the listing from `data.hasMore` (a boolean)
 * or `data.total` (a count) — at least one of them, or nobody can say whether there is more. A malformed one of either is SCHEMA_MISMATCH.
 * @returns {{list: object[], reportedTotal: number|null, hasMore: boolean|null}}
 */
export function atlasPage(json, what) {
    const data = objectField(json, 'data', what);
    const list = rowsField(data, 'personalCarousels', what, { id: 'materialId' });
    const { hasMore } = data;
    if (hasMore !== undefined && hasMore !== null && typeof hasMore !== 'boolean') throw mismatch(what, '"hasMore" is present but is not true/false');
    const reportedTotal = totalField(data, 'total', what, { required: false });
    if ((hasMore === undefined || hasMore === null) && reportedTotal === null) throw mismatch(what, 'neither "hasMore" nor "total" is in the answer, so the end of the listing cannot be known');
    return { list, reportedTotal, hasMore: typeof hasMore === 'boolean' ? hasMore : null };
}

/** Is there another page after this answer, given the rows read so far? The platform's hasMore where it says, else its total. */
const moreAfter = (answer, rowsRead) => (answer.hasMore !== null ? answer.hasMore : rowsRead < answer.reportedTotal);

/** One listing page of `type`, checked against the contract above. */
export async function listingPage(t, account, type, { page, pageSize, start, end }) {
    checkType(type);
    const site = SITES.qianchuan;
    const what = `素材 ${type} page ${page}`;
    if (type === 'atlas') {
        const request = buildRequest({ site, path: ATLAS_LIST_PATH, query: { ...atlasQuery({ page, pageSize, start, end }), ...accountQuery(account) } });
        return atlasPage(await readJson(t, site, request, { what }), what);
    }
    const spec = TYPES[type];
    const request = buildRequest({ site, path: spec.path, query: { ...materialBody({ page, pageSize, start, end }), ...spec.extra, ...accountQuery(account) } });
    return materialPage(await readJson(t, site, request, { what }), type, what);
}

/**
 * The fields the writes and the read-backs use, from one listing row, checked against the contract above — an id that is a number above 2^53 (rounded when the JSON was parsed)
 * included: no row is projected, printed or written with an id that is not the one the platform sent.
 * `apiId` is what the platform's requests name the material by: a video's itemId, an image's imageUris[0], an atlas's materialId as the row sent it.
 * @returns {{type: string, materialId: string, name: string, nameField: 'title'|'fileName', apiId: string|number, apiIdField: string,
 *            hasTags: boolean, tags: *}}
 */
export function materialFacts(row, type, what) {
    checkType(type);
    checkExactId(row, ID_FIELDS[type], what);
    const materialId = String(row[ID_FIELDS[type]]);
    if (type === 'video') {
        if (!nonEmptyText(row.itemId)) throw mismatch(what, '"itemId" is missing or not text');
        if (typeof row.title !== 'string') throw mismatch(what, '"title" is missing or not text');
        return { type, materialId, name: row.title, nameField: 'title', apiId: row.itemId, apiIdField: 'itemId', hasTags: Object.hasOwn(row, 'tags'), tags: row.tags };
    }
    if (type === 'image') {
        if (!Array.isArray(row.imageUris) || !nonEmptyText(row.imageUris[0])) throw mismatch(what, '"imageUris" is missing, empty or its first entry is not text');
        if (typeof row.fileName !== 'string') throw mismatch(what, '"fileName" is missing or not text');
        return { type, materialId, name: row.fileName, nameField: 'fileName', apiId: row.imageUris[0], apiIdField: 'imageUris[0]', hasTags: Object.hasOwn(row, 'tags'), tags: row.tags };
    }
    // atlas: the page keys an atlas by materialId everywhere (rename, delete, tags)
    if (typeof row.fileName !== 'string') throw mismatch(what, '"fileName" is missing or not text');
    return { type, materialId, name: row.fileName, nameField: 'fileName', apiId: row.materialId, apiIdField: 'materialId', hasTags: Object.hasOwn(row, 'tags'), tags: row.tags };
}

/**
 * The tags a material carries, as a list of texts. Absent (or null) is no tags; anything the page could not `join("、")` into names — a
 * value that is not a list, a list with something that is not non-empty text — is SCHEMA_MISMATCH, never "no tags".
 * @returns {string[]}
 */
export function materialTagNames(facts, what) {
    if (!facts.hasTags || facts.tags === null) return [];
    if (!Array.isArray(facts.tags)) throw mismatch(what, '"tags" is present but is not a list of tag names');
    facts.tags.forEach((tag, i) => {
        if (!nonEmptyText(tag)) throw mismatch(what, `"tags" entry ${i} is not a tag name (non-empty text)`);
    });
    return [...facts.tags];
}

/**
 * Read listing pages until every material in `ids` has been found or the listing ends, at most `maxPages` pages of `pageSize`. A material that
 * is missing is proven absent only by a listing that ENDED (`complete`): the way a read-back shows a material GONE. A listing that shows a wanted
 * material twice, an id above 2^53 (rounded when the JSON was parsed) and "hasMore" over an empty page are SCHEMA_MISMATCH. A row that is NOT wanted
 * and comes twice is not an error, but it means the pages shifted while they were read — rows were skipped as well as repeated — so the listing has not
 * been read to its end however it ends: `repeated` counts those rows and `complete` is false when there is one.
 * @returns {Promise<{rows: Map<string, object>, missing: string[], complete: boolean, pagesRead: number, rowsRead: number, repeated: number}>}
 *   `complete` is true only when the platform said there is no more AND no row was shown twice: then a material in `missing` is not in the account's list.
 */
export async function findMaterials(t, account, type, ids, { pageSize = MAX_PAGE_SIZE, maxPages = 10 } = {}) {
    checkType(type);
    const idField = ID_FIELDS[type];
    const wanted = new Set(ids.map(String));
    const start = beijingDate(-7);
    const end = beijingDate(-1);
    const rows = new Map();
    const seen = new Map(); // the wanted ids: how many times each was shown
    const shown = new Set(); // every id shown so far, wanted or not
    let repeated = 0; // rows whose id had been shown already
    let rowsRead = 0;
    let pagesRead = 0;
    let more = true;
    for (let page = 1; page <= maxPages && more; page += 1) {
        const what = `素材 ${type} page ${page}`;
        const answer = await listingPage(t, account, type, { page, pageSize, start, end });
        pagesRead += 1;
        rowsRead += answer.list.length;
        more = moreAfter(answer, rowsRead);
        if (answer.list.length === 0 && more) throw mismatch(what, '"hasMore" is true but the page has no rows');
        // Only the total ends a listing that sends no hasMore: more rows than that total means it cannot be trusted to say where the listing ends. (With hasMore the
        // total may be smaller than what is there — the image list answered a total of 200 with more rows behind it — and hasMore decides.)
        if (answer.hasMore === null && rowsRead > answer.reportedTotal) throw mismatch(what, `the listing returned ${rowsRead} rows, more than its own total of ${answer.reportedTotal}`);
        // A JSON number above 2^53 has been rounded when it was parsed: an id like that cannot be compared with the id that was asked for.
        answer.list.forEach((row, i) => checkExactId(row, idField, `${what} row ${i}`));
        for (const row of answer.list) {
            const id = String(row[idField]);
            if (shown.has(id)) repeated += 1;
            else shown.add(id);
            if (!wanted.has(id)) continue;
            seen.set(id, (seen.get(id) ?? 0) + 1);
            rows.set(id, row);
        }
        for (const [id, n] of seen) if (n > 1) throw mismatch(what, `the listing shows material ${id} ${n} times`);
        if (rows.size === wanted.size) break;
    }
    return { rows, missing: [...wanted].filter((id) => !rows.has(id)), complete: !more && repeated === 0, pagesRead, rowsRead, repeated };
}

/**
 * Read listing pages until material `id` is found or the listing ends, at most `maxPages` pages of `pageSize`.
 * @returns {Promise<{found: boolean, complete: boolean, pagesRead: number, rowsRead: number, repeated: number, row: object|null}>}
 *   `complete` is true only when the platform said there is no more (hasMore false) and no row was shown twice: then found:false means "not in the list".
 */
export async function findMaterial(t, account, type, id, { pageSize = MAX_PAGE_SIZE, maxPages = 10 } = {}) {
    const found = await findMaterials(t, account, type, [id], { pageSize, maxPages });
    const row = found.rows.get(String(id)) ?? null;
    return { found: row !== null, complete: found.complete, pagesRead: found.pagesRead, rowsRead: found.rowsRead, repeated: found.repeated, row };
}

/**
 * What a plan says of a material that the listing did not show. "Not in the account's list" (`located: false`) only when the listing ended CLEANLY; otherwise the target
 * is blocked — the pages did not show it because the bound was reached (raise --max-pages) or because the pages repeated rows (they shifted while they were read: reading
 * further would not settle it). `found` is what findMaterial / findMaterials returned.
 * @returns {{located: false, previewDetail: string}|{blocked: string}}
 */
export function absentFromListing(found, type, id) {
    if (found.complete) return { located: false, previewDetail: `material ${id} is not in the account's ${type} list (${found.rowsRead} rows read); nothing is sent for it` };
    if (found.repeated > 0) {
        return { blocked: `material ${id} was not among the ${found.rowsRead} rows of the ${found.pagesRead} listing page(s) read, and that listing repeated ${found.repeated} row(s) (it shifted while it was read), so the pages prove nothing about it: read it again` };
    }
    return { blocked: `material ${id} was not among the ${found.rowsRead} rows of the ${found.pagesRead} listing page(s) read (the listing has more: raise --max-pages)` };
}

/**
 * What a read-back listing covered, for the result of a write. `read` is what findMaterial / findMaterials returned for it, `notReturned` how many of the materials asked about
 * it could not judge. `cut` is true when the listing did not reach a clean end AND some material was not judged: the base's "re-read did not return this target" then says
 * nothing about the write (a delete in a big library reads as a failed delete). The note says why and what to do.
 * @returns {{readBack: object, note: string|undefined}}
 */
export function readBackReport(read, notReturned, { maxPages }) {
    const cut = !read.complete && notReturned > 0;
    const readBack = { complete: read.complete, pagesRead: read.pagesRead, rowsRead: read.rowsRead, maxPages, notReturned, cut, ...(read.repeated > 0 ? { repeatedRows: read.repeated } : {}) };
    if (!cut) return { readBack, note: undefined };
    const note = read.repeated > 0
        ? `the read-back listing repeated ${read.repeated} row(s) (it shifted while it was read), so it cannot show a material gone or still there: read it again with qianchuan material-detail before acting`
        : `the read-back listing was cut at --max-pages (${read.pagesRead} page${read.pagesRead === 1 ? '' : 's'}, ${read.rowsRead} rows) without reaching its end, so a material missing from it is not proven gone: `
            + 'raise --max-pages (it applies to the read-back as well as to the read before the write) or read it again with qianchuan material-detail';
    return { readBack, note };
}

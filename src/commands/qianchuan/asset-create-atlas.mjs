// `qianchuan asset-create-atlas` (WRITE: a preview unless --execute): create one 图文 (an image atlas) in the account's 素材库 from images that are ALREADY in the 图片库 — QC-10 —
// the way the 图文库 page's 「新建图文」 modal does when its images are picked from the 素材库 tab. The way back is `qianchuan material-delete --type atlas --id <materialId>` (a
// different command, and itself final): this command's own `restore` is empty on purpose (`restorable: false`).
//
// AVAILABILITY, in the four levels: (1) registered and previewable — yes; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes the page's front-end code
// reads or a real run showed; (3) real execution authorized — per batch only, never standing: the operator approved the second acceptance batch (acceptance run 2, tools/acceptance-qc-run2.mjs, 2026-10-01: objects the run
// made itself, named 「DY验收…」, all removed by it), and any other real run needs a new written agreement (the images, the name, the way back); (4) really executed and read back — YES, once, in that batch (invocation 6 of the batch's eleven, in start order;
// identity MATCH): an atlas of the two images the batch had uploaded, VERIFIED_SUCCESS after 3 reads — the atlas row's name, its image count and its image uris in order were compared (audio was not part of it); the batch
// deleted the atlas afterwards with `material-delete --type atlas` (VERIFIED_SUCCESS).
// EVIDENCE: the request is built from the page's own front-end code (grade B, cited below). What the real run recorded — the command's own record of the request sent and the SHAPE of the answers, masked — is grade A:
// POST bind-carousel-to-owners with the body keys `fileName`, `description` and `images: [{ uri }]` (+ `aavid`), answered with data.carousel (`materialId`, `images` — a list —, `audio: { uri }`, `fileName`, `description`).
// And the 图文 listing row carries an `images` list whose entries carry `webUri`: the atlas row shape this code had called "never captured" (material-state.mjs reads the listing the way the page's own code does). Still unseen: a
// refusal's words, an atlas of more than two images, a non-empty description, audio, the HTTP form (a write never goes over it).
//
// THE REQUEST, as the page's own front-end code builds it (bundle store qianchuan, `…/qc_main_mono/tools/static/js/`, read 2026-09-30):
//   POST /ad/api/creation/v1/material/bind-carousel-to-owners    Content-Type: application/json    query aavid, gfversion
//   body { "description": <text>, "fileName": <name>, "images": [{ "uri": <the image's web uri> }, …], "aavid" }   (`musicUri` — an audio chosen in the modal — is left out, as it is
//   when no audio is chosen: undefined does not survive JSON.stringify)
// Citations: the submit function of the modal, index~11.fe57c0ba.js @12953-13400 (module `upload-atlas-list`):
//     `eq=[{condition:!title,cb:()=>…="请输入图文名称"},{condition:images.length<2,cb:()=>…="图片数量限制 2 ~ 35 张，请正确添加"}]` and
//     `d={description:eo.value.desc,fileName:eo.value.title,images:eo.value.images.map(e=>({uri:e.webUri})),musicUri:…}, {carousel:s}=await (0,C.kL)(d)||{}` then
//     `if(null==s?void 0:s.materialId) … o.a.success("图文上传成功")` — the created id is `data.carousel.materialId`;
//   the wrapper, index~100.a8a2bbe6.js @32187: `f=e=>(0,i.tk)("/ad/api/creation/v1/material/bind-carousel-to-owners","POST",e).then(e=>{if((null==e?void 0:e.status_code)===0)return(null==e?void 0:e.data)||{};
//     l.a.danger((null==e?void 0:e.message)||"图文上传失败，请稍后重试")})` (exported as `kL`, @30437); `tk` writes `aavid` last into the body (index~89.4feef388.js @11700-12100);
//   the limits of the form: 图文名称 max-length "50" (index~11 @14628, the page trims it on blur), 图文作品描述 max-length "1000" and optional (@14987, trimmed on blur), 2 to 35 images (@12953,
//     @5233 `R=(0,t.ref)(35)`); an image picked from the 素材库 tab has as `webUri` the FIRST of the row's `imageUris` (index~90.f3a32f10.js @51928 `webUri:…imageUris…[0]`), and the tab
//     lists only the images that pass its filter — ratio .55 to 1.78, width 360 to 2560, at most 10 MiB (index~11 @12404, asset-common.mjs ATLAS): an image outside it is not
//     offered by the page and is refused here;
//   the request layer: signature headers qc-date / qc-key / qc-auth over the body text and X-CSRFToken (asset-common.mjs, header).
//
// STATE and READ-BACK. The images are found by reading the 图片库 listing (material-state.mjs findMaterials; an id that is not in the pages read is not used: "not found" in a listing read
// to its end, blocked in one read only in part). The 图文 listing is read before (the first 3 pages, newest first: an atlas with the same NAME is reported, never refused — the page has no
// such rule — and a create is not idempotent: run it twice and there are two) and after the write. The atlas that was created is the one whose id the ANSWER names
// (data.carousel.materialId); an answer that names none (the page does not treat it as a success either) leaves the run INDETERMINATE, and the read-back then accepts only ONE new row with the
// requested name. A row that is there must carry the requested name AND the requested images in the requested order: its `images` list must carry the web uris, and the count and the uris in
// order are both compared. The atlas row's `images` list (entries with `webUri`) was SEEN on the real account (2026-10-01): the read-back compared the created row's name, its image count and its
// image uris in order. A row that cannot show them (no `images` list, or images without a web uri) is still NOT a verified atlas: the run ends ACCEPTED_UNVERIFIED with "its images are not confirmed" in the detail, and the
// result says what was compared and what was not (the images, their count and their order are the core of the create; the name alone proves little). The platform's lists lag behind a write (the page waits before it
// refreshes its own; the first real image upload was read back at once and did not show): while no row shows yet, the window is read again after 2.5 s, 4 s and 6 s (asset-common.mjs READ_BACK_WAITS_MS; reads only, the
// create is never repeated, and a create the platform refused is not waited for); the real atlas create needed 3 reads. A row that is still not there is ACCEPTED_UNVERIFIED: read the 图文库 again, and do NOT run the
// command again first.
//
// Not covered: audio (musicUri), atlas images uploaded inside the modal (its own upload-image-normal leaves an image in no library: upload with asset-upload-image first and pick it here),
// a description longer than the page's 1000, HTTP (a write never goes over it), editing an atlas (material-rename / material-tags-set).

import { positiveInt } from '../../args.mjs';
import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { parseWriteResponse, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import {
    ASSET_AVAILABILITY_HELP, ATLAS, PATHS, assetShape, atlasImageProblem, buildJsonPost, carouselBody, describeJsonPost, readAtlasWindow, readPatiently,
} from './asset-common.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import { MAX_PAGE_SIZE, absentFromListing, findMaterials, materialFacts } from './material-state.mjs';
import { WRITE_TAIL_HELP, WRITE_TRANSPORT_HELP, checkOutOption, maskingNote } from './material-write-common.mjs';

/** The atlas pages read before and after the write (50 rows each, newest first). */
export const WINDOW_PAGES = 3;

export const options = {
    name: { type: 'string' }, desc: { type: 'string' }, images: { type: 'string' }, 'max-pages': { type: 'string' },
    ...ACCOUNT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan asset-create-atlas — create a 图文 (image atlas) from images of the 图片库 (WRITE: a preview unless --execute)

Drives the 图文库 page's 「新建图文」 modal with its images taken from the 素材库 tab: bind-carousel-to-owners { description, fileName, images: [{ uri }] } — one atlas of ${ATLAS.minImages} to ${ATLAS.maxImages} images.

  --name <text>        the atlas's name (required; 1 to ${ATLAS.nameMax} characters after trimming — the page's 图文名称 field; it is only the file name in the 图文库, not shown on Douyin)
  --images <id,id,…>   the images, in order (required): the "materialId" of rows of qianchuan materials --type image (digits), ${ATLAS.minImages} to ${ATLAS.maxImages} of them, none twice. Each must be
                       one the page's picker offers: ratio ${ATLAS.ratioMin} to ${ATLAS.ratioMax}, width ${ATLAS.widthMin} to ${ATLAS.widthMax}, at most ${ATLAS.maxBytes} bytes; another is refused here.
  --desc <text>        the description (optional, at most ${ATLAS.descriptionMax} characters after trimming, the page's 图文作品描述; default: empty, as the page sends it)
  --max-pages <n>      library pages (${MAX_PAGE_SIZE} rows, newest first) looked through to find the images (default 10)
${ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

One request per run, exactly what the modal sends: POST ${PATHS.bindCarousel}. The images are found by reading the image library first (an id that is not in the pages read is not used;
the print shows each image's name before anything is sent); the atlas library is read before (an atlas with the same name is REPORTED — a create is not idempotent: a second run makes a second
atlas) and after. The created atlas is the one the answer names (data.carousel.materialId); it is read back by that id and must carry the requested name and the requested images in the
requested order (count and web uris): the atlas row's images list (entries with webUri) was seen on the real account on 2026-10-01, and a row that cannot show the images is still ACCEPTED_UNVERIFIED, not
verified; the result says which were compared. The platform's lists lag (the page waits before it refreshes its own), so while no atlas row shows the library is read again after 2.5 s, 4 s and 6 s — reads only,
the create is never repeated (the real create needed 3 reads). ACCEPTED_UNVERIFIED means read the 图文库 (qianchuan material-atlases) — and do not run the command again first. The way back is qianchuan material-delete --type atlas --id <materialId>
(final); this command's own restore is empty on purpose. Not covered: audio, images uploaded inside the modal (use asset-upload-image first), HTTP.
The atlas listing answered on the real account in the real run (2026-10-01); an answer of another shape than the one seen, or a platform error from the listing, still ends a run before any write
(SCHEMA_MISMATCH or the platform's words; the listing's metrics are copied from the video and image libraries).
Really run once, on 2026-10-01 in the second acceptance batch: an atlas of two images that batch had uploaded — VERIFIED_SUCCESS after 3 reads (name, image count and image uris in order compared; audio was not part of
it), deleted afterwards with material-delete. The request that was sent and the shapes of the answers were recorded by the command (evidence grade A, masked): the source header lists them. Not seen: a refusal's
words, an atlas of more than two images, a non-empty description, audio, the HTTP form (a write never goes over it).
${ASSET_AVAILABILITY_HELP}${WRITE_TAIL_HELP}`;

/** The answer as runWritePlan attributes from it: the created atlas is data.carousel.materialId (a text of digits or a safe integer); an answer that names none is not a success the page would call one. */
export function parseCarouselAnswer(data, parseOptions, found) {
    const parsed = parseWriteResponse({}, { ...parseOptions, idKind: 'id' });
    const id = data?.carousel?.materialId;
    let named = null;
    if (typeof id === 'string' && /^[1-9]\d{0,31}$/.test(id)) named = id;
    else if (typeof id === 'number' && Number.isSafeInteger(id) && id > 0) named = String(id);
    found.createdId = named;
    if (named !== null) return parsed;
    const why = id === undefined || id === null || id === '' ? 'data.carousel.materialId is missing' : typeof id === 'number' && !Number.isSafeInteger(id) ? 'data.carousel.materialId is a number too large to be read exactly' : 'data.carousel.materialId is not an id';
    return { ...parsed, anomalies: [...parsed.anomalies, `the answer names no created atlas (${why}); the page treats that as no success`], trustworthy: false };
}

/** What the atlas read-back sees: the value the plan compares, the row, and what was and was not compared. */
export function observeAtlas({ before, after, createdId, name, uris }) {
    const window = { pages: after.pages, complete: after.complete, ...(after.repeated > 0 ? { repeatedRows: after.repeated } : {}) };
    let row = null;
    if (createdId !== null) {
        row = after.rows.find((r) => String(r.materialId) === createdId) ?? null;
    } else {
        const beforeIds = new Set(before.rows.map((r) => String(r.materialId)));
        const fresh = after.rows.filter((r) => !beforeIds.has(String(r.materialId)) && r.fileName === name);
        if (fresh.length > 1) return { value: `(${fresh.length} new atlases carry the requested name and the answer named none)`, row: null, compared: [], window };
        row = fresh[0] ?? null;
    }
    if (row === null) {
        return { value: after.complete ? (createdId === null ? '(no new atlas with the requested name in the rows read)' : '(no atlas with the returned id in the rows read)') : '(not seen: the rows read did not reach the end of the library)', row: null, compared: [], window };
    }
    const problems = [];
    const compared = ['name'];
    // What could NOT be compared. The images, their count and their order are the core of the create, so a row that cannot show them all — name, count AND uris in order — is not a verified atlas:
    // the value then differs from the requested one and the run ends ACCEPTED_UNVERIFIED (the row's `images` list with `webUri` entries was seen on the real account, 2026-10-01: a row of another shape ends here).
    const notCompared = [];
    if (row.fileName !== name) problems.push('its name is not the requested one');
    if (Array.isArray(row.images)) {
        compared.push('image count');
        if (row.images.length !== uris.length) problems.push(`it holds ${row.images.length} images, ${uris.length} were requested`);
        else if (row.images.every((x) => x !== null && typeof x === 'object' && typeof x.webUri === 'string')) {
            compared.push('image uris in order');
            if (row.images.some((x, i) => x.webUri !== uris[i])) problems.push('its images are not the requested ones in the requested order');
        } else notCompared.push('the image uris and their order (the row\'s images carry no web uri)');
    } else notCompared.push('the image count, the image uris and their order (the row carries no list of images)');
    const summary = { materialId: String(row.materialId), fileName: row.fileName, imageCount: Array.isArray(row.images) ? row.images.length : null };
    const value = problems.length ? `atlas:${row.fileName} (but ${problems.join(' and ')})`
        : notCompared.length ? `atlas:${name} (but its images are not confirmed: ${notCompared.join('; ')} could not be compared)`
            : `atlas:${name}`;
    return { value, row: summary, compared, notCompared, window };
}

/** Whether an observation is "not there yet" (a list that may lag), as opposed to a row that is there, or an answer that is wrong (several new atlases with the requested name). */
export const atlasPending = (observed) => observed.row === null && /^\((no new atlas|no atlas|not seen)/.test(observed.value);

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // Every check of the arguments comes before a transport exists: nothing is opened, nothing is asked. The account option is the first of them.
    checkAccountOption(opts);
    if (opts.name === undefined) throw usageError('--name is required: the atlas\'s name');
    const name = opts.name.trim();
    if (name === '') throw usageError('--name must not be empty (the page: 请输入图文名称)');
    if (name.length > ATLAS.nameMax) throw usageError(`the atlas name is ${name.length} characters long; the page's field takes at most ${ATLAS.nameMax} (counted by string length)`);
    const description = opts.desc === undefined ? '' : opts.desc.trim();
    if (description.length > ATLAS.descriptionMax) throw usageError(`the description is ${description.length} characters long; the page's field takes at most ${ATLAS.descriptionMax}`);
    if (opts.images === undefined || opts.images === '') throw usageError(`--images is required: ${ATLAS.minImages} to ${ATLAS.maxImages} image ids of the 图片库`, 'The ids are the "materialId" of rows of qianchuan materials --type image.');
    const ids = parseIdList(opts.images, { name: 'images', max: ATLAS.maxImages });
    if (ids.length < ATLAS.minImages) throw usageError(`an atlas needs at least ${ATLAS.minImages} images (the page: 图片数量限制 2 ~ 35 张); --images names ${ids.length}`);
    const maxPages = positiveInt(opts, 'max-pages', 10);
    checkOutOption(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanWriteContext(t, opts);
        const { csrf } = account;
        const found = await findMaterials(t, account, 'image', ids, { pageSize: MAX_PAGE_SIZE, maxPages });
        const images = ids.map((id) => {
            if (!found.rows.has(id)) return { id, row: null, facts: null, problem: null };
            const row = found.rows.get(id);
            return { id, row, facts: materialFacts(row, 'image', `素材 image ${id}`), problem: atlasImageProblem(row) };
        });
        const reasons = [];
        for (const image of images) {
            if (image.row === null) {
                const absent = absentFromListing(found, 'image', image.id);
                reasons.push(absent.previewDetail ?? absent.blocked);
            } else if (image.problem !== null) reasons.push(`image ${image.id} (${image.facts.name}) is not one the atlas picker offers: ${image.problem}`);
        }
        const uris = images.map((x) => (x.facts === null ? null : String(x.facts.apiId)));
        const sameUri = uris.filter((u, i) => u !== null && uris.indexOf(u) !== i);
        if (sameUri.length) reasons.push('two of the images are the same picture (they share a web uri); the picker selects an image once');
        const before = await readAtlasWindow(t, account, { maxPages: WINDOW_PAGES });
        const sameName = before.rows.filter((r) => r.fileName === name).map((r) => String(r.materialId));
        if (sameName.length) ctx.note?.(`note: the 图文库 already holds ${sameName.length} atlas${sameName.length === 1 ? '' : 'es'} named like this in the first ${before.pages} page(s) (the page has no rule against it; a create is not idempotent: run twice, there are two)`);
        const body = reasons.length ? null : carouselBody({ name, description, uris });
        const request = () => describeJsonPost(account, PATHS.bindCarousel, body);
        const desired = `atlas:${name}`;
        const plan = {
            id: 'new-atlas', current: '(not created)', desired,
            ...(reasons.length ? { blocked: reasons } : { previewDetail: `will create the 图文 "${name}" from ${ids.length} images of the 图片库 (in the order given)` }),
        };
        const answers = [];
        const named = { createdId: null };
        let observed = null;
        let refused = false;
        const outcome = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'id', endpointName: 'bind-carousel-to-owners', attempts: () => writeAttempts(t),
            describeRequest: request,
            send: async () => {
                try {
                    const sent = await sendWrite(t, site, buildJsonPost(account, PATHS.bindCarousel, body, { csrf }));
                    answers.push(assetShape(sent.envelope));
                    return sent;
                } catch (err) {
                    refused = err?.kind === 'refused';
                    throw err;
                }
            },
            parse: (data, parseOptions) => parseCarouselAnswer(data, parseOptions, named),
            verify: async () => {
                // The list lags behind the create: while no atlas row shows, the window is read again after a wait (reads only). A create the platform refused applied nothing: no wait.
                const observe = (window) => observeAtlas({ before, after: window, createdId: named.createdId, name, uris });
                const { result: after, reads } = await readPatiently(
                    () => readAtlasWindow(t, account, { maxPages: WINDOW_PAGES }),
                    (window) => refused || !atlasPending(observe(window)),
                    { pause: ctx.sleep },
                );
                observed = observe(after);
                if (reads > 1) observed.window = { ...observed.window, reads };
                return new Map([['new-atlas', observed]]);
            },
            readValue: (o) => o.value,
            restorable: false, maxTargets: 1,
        });
        const item = outcome.items[0];
        const created = observed?.row ?? null;
        const wrote = outcome.platformWrites > 0;
        // The atlas the answer named (or the one new row that carries the requested name when it named none) is this run's own, whatever else the read-back said about it: the way back is named.
        const undo = created !== null ? `qianchuan material-delete --type atlas --id ${created.materialId} (a separate command; the delete cannot be undone)` : undefined;
        return finishWrite({
            site, command: 'asset-create-atlas', execute: opts.execute, run: outcome, ctx,
            extra: {
                atlas: { name, descriptionChars: description.length, imageCount: ids.length },
                images: images.map((x) => (x.facts === null ? { id: x.id, found: false } : { id: x.id, found: true, name: x.facts.name, webUri: String(x.facts.apiId), ratio: x.row.ratio ?? null, width: x.row.width ?? null, atlasPickerOffers: x.problem === null })),
                library: {
                    imagesRead: { found: found.rows.size, missing: found.missing.length, complete: found.complete, pagesRead: found.pagesRead, rowsRead: found.rowsRead, ...(found.repeated > 0 ? { repeatedRows: found.repeated } : {}) },
                    atlasBefore: { pages: before.pages, complete: before.complete, ...(before.repeated > 0 ? { repeatedRows: before.repeated } : {}) },
                    ...(observed === null ? {} : { atlasAfter: observed.window }),
                },
                ...(sameName.length ? { atlasesWithThisName: sameName } : {}),
                ...(named.createdId === null ? {} : { createdId: named.createdId }),
                ...(created === null ? {} : { createdRow: created, compared: observed.compared, notCompared: [...(observed.notCompared ?? []), 'audio'] }),
                ...(answers.length ? { answerShape: answers[0] } : {}),
                ...(undo === undefined ? {} : { undo }),
                ...(wrote && item.outcome !== OUTCOME.VERIFIED_SUCCESS && item.outcome !== OUTCOME.FAILED
                    ? { next: 'read the 图文库 before anything else (qianchuan material-atlases): the page waits before it refreshes its lists. Do NOT run this command again first: a second run makes a second atlas' } : {}),
                ...(maskingNote(name, description) === undefined ? {} : { requestMasking: maskingNote(name, description) }),
            },
        });
    } finally {
        t.close();
    }
}

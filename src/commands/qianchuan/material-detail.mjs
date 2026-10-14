// `qianchuan material-detail`: one material of the account's 素材库 (a video, an image or a 图文), found by its material id (QC-10).
//
// There is no by-id endpoint in what has been captured, so this reads the same listing `qianchuan materials` sends — GET
// /ad/api/creation/material/video-list | image-list (captured 2026-09-28; the page's app headers and signature are not sent) — and, for a 图文,
// the 图文库 page's listing (material-state.mjs: built from the page's code; the page's own request was never captured) — page by page until the material appears or the
// platform says there is no more, and returns that one row. The read is bounded: a material that is not in the pages read is
// `found: false, complete: false` (look further with --max-pages); only a listing that ended says `found: false, complete: true`: not in the
// account's list. The listing is newest first.
//
// Answer contract, unchanged from `materials` (materials.mjs) for video and image. What this command adds: the fields the writes need, checked —
// a video's itemId (32-character text), title (its NAME: the page shows the table row as `fileName: e.title`, index~19.38bc54e1.js @30298) and,
// for an image, imageUris (a list of text) and fileName; for a 图文 a text fileName. Every captured row (1 video, 20 images) had them, so a row
// without them is SCHEMA_MISMATCH. `tags` was on NONE of the captured rows: `hasTags` says whether the key was there, `tags` is the platform's
// own value exactly as sent (never interpreted) or null when it was not.
//
// A wanted material shown twice is SCHEMA_MISMATCH; any OTHER row that comes twice means the pages shifted while they were read: the listing has not been read to its end
// (`complete: false`) and `repeatedRows` says how many rows came twice — reading further (--max-pages) would not settle it.
//
// Units and enumerations: none here beyond `materials` (auditStatus and deliveryStatus are the platform's codes, no names).
// Seen on the real account on 2026-10-01, in the listings this reads (not by this command itself): an image row with tags (a raw read after the real tag write: `tags: ["<tag name>"]`; a row without tags has no
// `tags` key) and 图文 rows (the atlas read-backs: an `images` list of `webUri` entries). Not seen: a video row with tags, a 图文 row with tags, a video without a title, the same material twice in the listing (SCHEMA_MISMATCH).

import { positiveInt } from '../../args.mjs';
import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, qianchuanContext } from './common.mjs';
import { atlasRow } from './material-atlases.mjs';
import { MATERIAL_TYPES, MAX_PAGE_SIZE, findMaterial, materialFacts } from './material-state.mjs';
import { audioTypeRefusal } from './audio-library.mjs';
import { materialRow } from './materials.mjs';

export const options = {
    type: { type: 'string' }, id: { type: 'string' }, 'page-size': { type: 'string' }, 'max-pages': { type: 'string' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan material-detail — one material of the account's 素材库, found by its material id (read only)

  --type <t>           video | image | atlas (required; atlas = 图文)
  --id <materialId>    the material's id (digits) — the "materialId" of a row of qianchuan materials / material-atlases
  --page-size <n>      rows per request (default ${MAX_PAGE_SIZE}, at most ${MAX_PAGE_SIZE})
  --max-pages <n>      stop after this many requests (default 10)
  --raw                keep the platform's whole row instead of the projection
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

There is no by-id endpoint: the listing qianchuan materials (or material-atlases) reads (newest first) is read page by page until the material
appears. found: true is the row; found: false with complete: true means the listing ended without it; found: false with complete: false
means it was not in the pages read (raise --max-pages). repeatedRows (only when there is one) says the listing showed rows twice: it shifted while it was
read, so complete is false and raising --max-pages would not settle it — read it again. name is the field a rename changes: a video's title, an image's or an atlas's fileName
(nameField says which). hasTags says whether the row carried a tags key; tags is the platform's own value, never interpreted.
Seen on the real account on 2026-10-01, in the listings this reads (not by this command itself): an image row with tags (a raw read after the real tag write: tags: [names]; a row without tags has no tags key)
and 图文 rows (the atlas read-backs: an images list of webUri entries). Not seen yet: a video row with tags, a 图文 row with tags (the 图文 listing is built from the page's code and the 图文库 page's own request was never captured; the 图文 listing's metrics is copied from the
video and image libraries and is unverified, see qianchuan material-atlases). The HTTP form has not been sampled.
`;

/** The projection of one found row: the columns of the library's own listing plus the name, the id the platform's writes use, and the tags. */
export function detailRow(row, type, what) {
    const facts = materialFacts(row, type, what);
    if (type === 'atlas') {
        return { ...atlasRow(row, what), name: facts.name, nameField: facts.nameField, apiIdField: facts.apiIdField };
    }
    return {
        ...materialRow(row, type),
        name: facts.name, nameField: facts.nameField, apiIdField: facts.apiIdField,
        hasTags: facts.hasTags, tags: facts.hasTags ? facts.tags : null,
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // The account option first (like every 千川 command), then the rest; nothing is made before all of them pass.
    checkAccountOption(opts);
    // the saved page code has no request to read, rename, tag or delete one audio: refused first, in words (audio-library.mjs)
    if (opts.type === 'audio') throw audioTypeRefusal('material-detail');
    if (opts.type === undefined || !MATERIAL_TYPES.includes(opts.type)) throw usageError(`--type must be video, image or atlas`);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required', 'The material id is the "materialId" of a row of qianchuan materials / material-atlases.');
    if (!/^\d{1,32}$/.test(opts.id)) throw usageError('--id must be digits');
    const pageSize = positiveInt(opts, 'page-size', MAX_PAGE_SIZE);
    if (pageSize > MAX_PAGE_SIZE) throw usageError(`--page-size must be at most ${MAX_PAGE_SIZE}`);
    const maxPages = positiveInt(opts, 'max-pages', 10);
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const found = await findMaterial(t, account, opts.type, opts.id, { pageSize, maxPages });
        const what = `素材 ${opts.type} ${opts.id}`;
        // The row's contract is checked whether or not --raw is given: a changed answer is never returned as data.
        const projected = found.row === null ? null : detailRow(found.row, opts.type, what);
        return {
            result: {
                site: site.id, command: 'material-detail', type: opts.type, id: opts.id,
                found: found.found, complete: found.complete, pagesRead: found.pagesRead, rowsRead: found.rowsRead,
                ...(found.repeated > 0 ? { repeatedRows: found.repeated } : {}),
                material: opts.raw ? found.row : projected,
            },
        };
    } finally {
        t.close();
    }
}

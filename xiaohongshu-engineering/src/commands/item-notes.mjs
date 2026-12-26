// `item-notes`: one item's 精选笔记 / 讲解笔记 as the 商品管理 list's note drawers read them (src/ark/item-notes.mjs). Read only.
//
// Which module the shop is offered is the platform's config NOTE_MATERIAL (get_common_config): "true" → 精选笔记 (a table of linked notes, saved whole), otherwise 讲解笔记 (one note and
// a switch). `--kind auto` reads the one the page offers; the other can be asked for (--kind both) — it is a read either way. Reads: get_common_config, the item's list row (its
// published-note count, and whether it is in the list at all), then the module's read; `--material` adds the 笔记素材库 the 精选 drawer offers on its left. Nothing is written.
//
// A note's title, cover image, xsec token and author are the seller's or a third party's content: not returned without --raw. Ids, types, link state and counts are.
//
// The other commands of the pair read the same things before a change: the shared readers below are used by `item-note-set` too.

import { readPlatform } from '../platform.mjs';
import { XhsError, usageError } from '../errors.mjs';
import { ITEM_PATHS, searchItemsBody } from '../ark/items.mjs';
import { CONFIG_BODY, SHOP_PATHS } from '../ark/item-write.mjs';
import {
    EXPLAINER_PAGE_SIZE, MATERIAL_CUT, NOTES_APP, NOTE_PATHS, NOTE_TYPES, UNSEEN_NOTE, checkItemId, explainerQuery, featuredBody, materialBody, mergeExplainerPages,
    readExplainerPage, readFeaturedNotes, readMaterialNotes, readNoteConfig, readNoteItem,
} from '../ark/item-notes.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_OPTIONS, listField, pagingOptions, rawWarning, req, withPage } from './named.mjs';

// ════════ the readers both commands use: `read(path, spec)` is a guarded read (readPlatform), already signed as the owning app ════════

export async function readConfig(read) {
    return readNoteConfig((await read(SHOP_PATHS.config, { body: CONFIG_BODY })).data);
}

/** The item's row of the 商品管理 list: whether it is there, deleted, frozen (null: not stated) and its published-note count (null when the row does not state one). */
export async function readItem(read, itemId) {
    const data = (await read(ITEM_PATHS.list, { body: searchItemsBody({ tab: 'all', itemIds: [itemId], pageSize: 1 }) })).data;
    return readNoteItem(listField(data, 'items', 'items'), itemId);
}

export async function readFeatured(read, itemId) {
    return readFeaturedNotes((await read(NOTE_PATHS.featured, { body: featuredBody(itemId) })).data);
}

export async function readMaterial(read, itemId, noteType) {
    return readMaterialNotes((await read(NOTE_PATHS.material, { body: materialBody({ itemId, noteType }) })).data);
}

/** Pages of list_item_notes from 1 until hasMore is not true, `maxPages` at most, or until `find` (a note id) has been seen. */
export async function readExplainer(read, itemId, { pageSize = EXPLAINER_PAGE_SIZE, maxPages = 1, find = null } = {}) {
    const pages = [];
    for (let pageNo = 1; pageNo <= maxPages; pageNo += 1) {
        const page = readExplainerPage((await read(NOTE_PATHS.explainerList, { query: explainerQuery({ itemId, pageNo, pageSize }) })).data);
        pages.push(page);
        if (page.hasMore !== true) break;
        if (find && (page.notes.some((n) => n.noteId === find) || page.relatedNote?.noteId === find)) break;
    }
    return mergeExplainerPages(pages);
}

/**
 * Run `fn(read)` on a connected transport, `read(path, spec)` being a guarded read (readPlatform, signed as itemark). `pageOnly` holds the run to the page transport — the write
 * command's `--read-current` preview uses it: a command that can write is never sent over direct HTTP, not even to look.
 */
export async function withNoteReader(opts, ctx, fn, { pageOnly = false } = {}) {
    return withPage(opts, ctx, ({ site, t, timeoutMs, transport }) => {
        const read = async (path, spec = {}) => {
            try {
                return await readPlatform(t, req(site, path, spec), { timeoutMs, app: NOTES_APP });
            } catch (err) {
                // GET list_item_notes answered code -1 with no words to an UNSIGNED request over HTTP (2026-10-13), as the endpoints that enforce the XYS signature do
                if (transport === 'http' && err instanceof XhsError && err.code === 'PLATFORM_ERROR' && /answered code -1/.test(err.message) && !err.hint) {
                    err.hint = 'code -1 with no message is the platform refusing an UNSIGNED request to an endpoint that enforces the XYS signature (list_item_notes did so over --transport http on 2026-10-13): read the 讲解笔记 with the page transport.';
                }
                throw err;
            }
        };
        return fn(read, { site, t, timeoutMs });
    }, { writes: pageOnly });
}

// ════════ the command ════════

export const options = { ...PAGE_OPTIONS, ...PAGING_OPTIONS, 'item-id': { type: 'string' }, kind: { type: 'string' }, material: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs item-notes — one item's 精选笔记 / 讲解笔记 (read only)

  --item-id <id>       the item (required; "xhs items" lists them)
  --kind <k>           auto (default: the module the page offers this shop, from the config NOTE_MATERIAL) | featured | explainer | both
  --material <t>       also read the 笔记素材库 (what the 精选 drawer can link) of note type 1 | 2 | 3, comma-separated, or "all" (the types the page offers)
  --page-size <n>      讲解笔记 rows per request (default ${EXPLAINER_PAGE_SIZE}, as the page — a larger page was never seen asked; at most 50)
  --pages <n>          讲解笔记 pages to read (default 1)
  --all                read 讲解笔记 pages until the platform says there is no more, up to --max-pages (default 50)
  --raw                the answers as the platform sends them — INCLUDING note titles, cover images, xsec tokens and authors; marks the result sensitive
${PAGE_HELP}
精选笔记 (NOTE_MATERIAL "true"): the item's table of linked notes — id, type (1 商品笔记, 2 晒单笔记, 3 普通笔记), link state (2 = 失效: the platform deletes such links on its own
schedule), counts. 讲解笔记 (otherwise; the page offers it for an item with published notes): the switch 展示讲解笔记, the note chosen as the explainer, and the item's public approved
notes (${EXPLAINER_PAGE_SIZE} a page). A note's title, cover, token and author are not returned without --raw. Writing is \`xhs item-note-set\`.
HTTP: not yet checked for these endpoints (the 商品 frontend is an XYS app: over HTTP the request goes unsigned) — use the page transport until it is.
`;

const KINDS = ['auto', 'featured', 'explainer', 'both'];

/** `--material 1,3` / `all` → { all, types } (checked before anything is read; "all" is resolved against the config). */
function materialSpec(text) {
    if (text === undefined) return { all: false, types: [] };
    const s = String(text).trim().toLowerCase();
    if (s === 'all') return { all: true, types: [] };
    if (!/^[123](,[123])*$/.test(s)) throw usageError('--material must be note types 1, 2, 3 (comma-separated) or "all"');
    return { all: false, types: [...new Set(s.split(',').map(Number))].sort() };
}

const view = (n, extra = {}) => ({
    noteId: n.noteId, noteType: n.noteType, typeName: n.typeName, linkState: n.linkState, invalid: n.invalid, materialType: n.materialType, engagement: n.engagement, releaseTime: n.releaseTime, ...extra,
});

export async function run(opts, ctx) {
    const itemId = checkItemId(String(opts['item-id'] ?? '').trim());
    const kind = String(opts.kind ?? 'auto');
    if (!KINDS.includes(kind)) throw usageError(`--kind must be ${KINDS.join(' | ')}`);
    const { pageSize, maxPages } = pagingOptions(opts, { defaultSize: EXPLAINER_PAGE_SIZE, maxSize: 50 });
    const spec = materialSpec(opts.material);
    const raw = Boolean(opts.raw);
    if (raw) rawWarning(ctx, "the notes' titles, cover images, xsec tokens and authors");
    ctx.note('reading the note config, the item row and its notes (read only)');
    return withNoteReader(opts, ctx, async (get, { site }) => {
        const raws = [];
        const read = async (path, rspec = {}) => {
            const out = await get(path, rspec);
            if (raw) raws.push({ path: new URL(req(site, path, rspec).url).pathname, query: rspec.query ?? null, body: rspec.body ?? null, data: out.data });
            return out;
        };
        const config = await readConfig(read);
        const item = await readItem(read, itemId);
        const base = {
            site: site.id, itemId,
            config: { NOTE_MATERIAL: config.noteMaterial, NOTE_MATERIAL_NORMAL: config.noteMaterialNormal, pageOffers: config.page, typesOffered: config.typesOffered },
            item: { listed: item.found, ...(item.found ? { deleted: item.deleted, frozen: item.frozen, productNoteNum: item.productNoteNum } : {}) },
        };
        if (!item.found) {
            return { result: { ...base, notFound: true, notes: [`item ${itemId} is not in the 商品管理 list (a wrong id, or a channel item: those are another view); its notes were not read`] } };
        }
        const modules = kind === 'auto' ? [config.page] : kind === 'both' ? ['featured', 'explainer'] : [kind];
        const notes = [];
        if (modules.some((m) => m !== config.page)) notes.push(`the page offers ${config.page === 'featured' ? '设置精选笔记' : '设置讲解笔记'} for this shop (NOTE_MATERIAL ${config.noteMaterial}); the other module is read all the same`);
        let featured = null;
        let explainer = null;
        if (modules.includes('featured')) {
            const f = await readFeatured(read, itemId);
            featured = { count: f.count, invalidCount: f.invalidCount, problems: f.problems, notes: f.notes.map((n) => view(n)) };
        }
        if (modules.includes('explainer')) {
            const e = await readExplainer(read, itemId, { pageSize, maxPages });
            const problems = [];
            if (e.repeated.length) problems.push(`a note came back on more than one page (${e.repeated.slice(0, 3).join(', ')}${e.repeated.length > 3 ? ', …' : ''}): the platform's paging is not stable, so the list is not complete`);
            else if (!e.complete) problems.push(e.hasMore === true ? `more notes exist than the ${e.pagesRead} page(s) read (--pages / --all)` : 'the answer does not say whether there are more notes');
            // an item with no notes is answered with the words 没有搜索到笔记 and no enable at all (seen 2026-10-13): there is no switch to state then; with notes the answer must state it
            if (e.enable === null && e.notes.length > 0) problems.push('the answer does not state 展示讲解笔记 (enable); it is not read as off');
            explainer = {
                enable: e.enable, relatedNoteId: e.relatedNoteId, pagesRead: e.pagesRead, hasMore: e.hasMore, complete: e.complete, count: e.notes.length, problems,
                notes: e.notes.map((n) => ({ noteId: n.noteId, type: n.type, engagement: n.engagement, publishTime: n.publishTime, related: n.noteId === e.relatedNoteId })),
            };
        }
        let material = null;
        const wanted = spec.all ? config.typesOffered : spec.types;
        if (wanted.length) {
            material = {};
            const linked = featured ? new Set(featured.notes.map((n) => n.noteId)) : null;
            for (const x of wanted) {
                if (!config.typesOffered.includes(x)) {
                    notes.push(`type ${x} (${NOTE_TYPES[x]}) is offered by the page only when NOTE_MATERIAL_NORMAL is "true": not read`);
                    continue;
                }
                const m = await readMaterial(read, itemId, x);
                material[x] = {
                    typeName: NOTE_TYPES[x], count: m.count, cut: m.cut,
                    notes: m.notes.map((n) => view(n, { noteType: x, typeName: NOTE_TYPES[x], ...(linked ? { linked: linked.has(n.noteId) } : {}) })),
                };
                if (m.cut) notes.push(`type ${x}: ${m.count} rows — the page prints 「最新${MATERIAL_CUT}篇笔记」 from this many on: the list may be cut`);
            }
        }
        notes.push(UNSEEN_NOTE);
        return {
            sensitive: raw,
            result: {
                ...base, kind, featured, explainer, material,
                units: { counts: 'plain counts as the page shows them (views, likes, favorites, comments, shares; reads, likes, collects, comments for 讲解笔记)', times: 'epoch milliseconds the page hands to dayjs, with the Beijing time', productNoteNum: 'published notes of the item, from the 商品管理 row' },
                withheld: raw ? [] : ['note title', 'cover image', 'xsec_token', 'author / user', 'every other field of the rows'],
                notes,
                ...(raw ? { raw: raws } : {}),
            },
        };
    });
}

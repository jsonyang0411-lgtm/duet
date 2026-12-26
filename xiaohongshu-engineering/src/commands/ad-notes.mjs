// `ad-notes`: the notes a 乘风 campaign can be promoted with — the 「选择笔记」 picker of the 全域推广 page — and the products each is related to. Read only.
//
// Four reads, all queries the page itself sends (src/ad/notes.mjs has the page code they are copied from):
//   GET  note/find_notes             the picker's list (the 我的笔记 tab by default), paged, with a total
//   POST spu/note_relate_spu         which products a listed note is related to (the page asks it for 买手笔记 and 购物笔记 rows; this asks it for every listed row)
//   POST note/batch_note             the notes of given ids (--note-id): the 「ID批量添加」 dialog's second step
//   POST note/batch-check            --check: whether the page's 「ID批量添加」 would accept these notes for the SPU / live room (its own 「搜索」 button)
//   POST common/whitelist/userid     the account's note_disable_white_list (and the manual-note whitelists, reported)
//
// A note's title, cover image, author and the platform's disable text are the seller's own or a third party's content: not returned without --raw. Ids, the types, the page's
// label, the time, why the page would grey a row out, and the related product ids are. No row of this list has been seen on the account (it has no note): every field is the
// page code's reading of a row, and the result says so.
//
// The shared readers below are what `trial-create --note-id` reads with, so a note the picker lists is judged by the same code that judges it before a create.

import { usageError } from '../errors.mjs';
import { readPlatform } from '../platform.mjs';
import { checkFieldFilter, filterEntry, settle, unverifiedRow } from '../filter-report.mjs';
import {
    MAX_R2_NOTE_COUNT, NOTE_COUNT_ADVISORY, NOTE_PATHS, NOTE_SOURCE, PAGE_SIZES, RELATE_CHUNK, batchCheckBody, batchNoteBody, blockReasons, boundElsewhere, checkNoteId, checkSpuId, contentOption,
    findNotesQuery, manualMaterialSetting, noteView, pageAsksRelation, pageSizeOption, readBatchCheck, readBatchNotes, readNoteList, readRelations, readWhitelist, relateSpuBody, relatesTo,
    sourceDefaulted, sourceOption, validRelations, whitelistBody,
} from '../ad/notes.mjs';
import { MARKETING_TARGET, OPTIMIZE_TARGET } from '../ad/enums.mjs';
import { PAGE_HELP, PAGE_OPTIONS, PAGING_OPTIONS, listOption, noteIncomplete, pagingOptions, rawWarning, readPages, req, withPage } from './named.mjs';

export const APP = 'ads-cf';

export const options = {
    ...PAGE_OPTIONS,
    ...PAGING_OPTIONS,
    keyword: { type: 'string' },
    source: { type: 'string' },
    'content-type': { type: 'string' },
    'spu-id': { type: 'string' },
    'note-id': { type: 'list' },
    promote: { type: 'string' },
    'live-user-id': { type: 'string' },
    check: { type: 'boolean' },
    raw: { type: 'boolean' },
};

export const help = `xhs ad-notes — the notes a 乘风 campaign can be promoted with, and the products they are related to (read only)

  --keyword <text>     the picker's search box: 笔记内容或笔记ID (the platform searches the note's text; the rows cannot all be held to it)
  --source <s>         the picker's tab: ${Object.keys(NOTE_SOURCE).join(' | ')} (or its number), or "any" with --keyword
                       (the page omits noteType when a keyword is typed in the goods picker). Default 我的笔记
  --content-type <t>   all (default) | image | video
  --spu-id <id>        listing: keep only the notes related to this product (spu/note_relate_spu, asked for every listed row; a relation counts when it has a valid SKU,
                       as the page keeps it). With --note-id: keep them all and say per note whether it is related (relatedToSpu) and whether the page would
                       refuse it as 「已绑定其他商品」 for this product
  --note-id <id>       look these notes up by id instead of listing (repeatable or comma-separated, at most ${MAX_R2_NOTE_COUNT}): note/batch_note, then their related products
  --check              with --note-id and --spu-id (or --promote live --live-user-id): ask the page's own 批量添加 validation (note/batch-check) which of them can be added
  --promote <p>        goods (default: marketingTarget ${MARKETING_TARGET['商品推广x日常销售']}, as the goods picker sends it) | live (no marketingTarget, as the live picker sends it)
  --live-user-id <id>  live: the live room's user id, used by --check only (the live picker lists with none)
  --page-size <n>      rows per request: ${PAGE_SIZES.join(' | ')} (default ${PAGE_SIZES[0]}, the picker's own choices)
  --pages <n>          pages to read (default 1); --all reads every page, up to --max-pages (default 50)
  --raw                the answers as the platform sends them — INCLUDING titles, cover images, authors and disable texts; marks the result sensitive
${PAGE_HELP}
Rows: noteId, the source (tab) and content (图文 / 视频) types with their names, the page's label (商品笔记 / 店铺笔记 / 私信笔记 / 直播预告笔记 / 商单笔记 / 集市授权笔记 / 普通笔记), the time,
the related products ({spuId, hasValidSku}) and why the page would grey the note out (a status of its table, a 蒲公英 shop component, an invalid buyer-note product, the 禁用 flag for
accounts on note_disable_white_list). A row with nothing in blocked is one the page lets you tick — not one the platform accepts: --check asks that.
No row has been seen on the account (it has no note); fields are read as the page code reads them. A field a row does not state stays null — the page's own defaults are not applied.
`;

// ════════ shared readers (also used by `trial-create --note-id`) ════════

/** `read(path, spec)`: a guarded read of the 乘风 app on this transport. */
export function noteReader({ t, site, timeoutMs }) {
    return (path, spec = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: APP });
}

export async function readNoteWhitelists(read) {
    return readWhitelist((await read(NOTE_PATHS.whitelist, { body: whitelistBody() })).data);
}

/** note/batch_note for these ids (one request); rows are readNoteRow results, `missing` the asked ids the platform did not return. */
export async function readNoteDetails(read, noteIds) {
    const r = readBatchNotes((await read(NOTE_PATHS.batchNote, { body: batchNoteBody(noteIds) })).data, noteIds);
    return r;
}

/** note/spu relation of these ids, RELATE_CHUNK at a time: Map noteId → [{spuId, hasValidSku}] (an asked note without a row maps to []). */
export async function readNoteRelations(read, noteIds) {
    const byNote = new Map(noteIds.map((id) => [id, []]));
    let requests = 0;
    for (let i = 0; i < noteIds.length; i += RELATE_CHUNK) {
        const chunk = noteIds.slice(i, i + RELATE_CHUNK);
        const r = readRelations((await read(NOTE_PATHS.relate, { body: relateSpuBody(chunk) })).data, chunk);
        requests += 1;
        for (const [id, spus] of r.byNote) byNote.set(id, spus);
    }
    return { byNote, requests };
}

/** note/batch-check of these ids for one SPU (goods) or the live room: { ok: Set, failed: Map(noteId → the platform's words) }. */
export async function readNoteCheck(read, { promote, marketingTarget, optimizeTarget, spuId, liveUserId, noteIds }) {
    return readBatchCheck((await read(NOTE_PATHS.batchCheck, { body: batchCheckBody({ promote, marketingTarget, optimizeTarget, spuId, liveUserId, noteIds }) })).data, noteIds);
}

/**
 * What `trial-create --note-id` reads and decides before it sends anything: the page's 「ID批量添加」 / URL-prefill path for notes it already knows by id (module 83613 `a8` / `a5`,
 * module 35609 BatchAddNote), with the picker's own grey-out rules on top.
 *   1. common/whitelist/userid   note_disable_white_list (the 禁用 flag counts), arkad_r2_ube and the two promotion-mode whitelists (reported)
 *   2. note/batch_note           the rows of the notes: their noteSourceType and noteType are what r2MaterialSetting carries
 *   3. the page's rules          a status the picker greys out, a 蒲公英 shop component, an invalid 买手笔记 product (module 59653 `Nw`)
 *   4. spu/note_relate_spu       every named note must be related to its SPU; a 买手笔记 / 购物笔记 bound to other products only is 「已绑定其他商品」 (module 67598 getCheckboxProps)
 *   5. note/batch-check          the platform's own validation, one request per SPU (goods) or one for the live room, for the notes nothing above stopped
 * `requireRelated` (default): every named note must be related to the SPU it goes under — a relation row with a valid SKU (the operator's rule; the page itself asks the relation of 买手笔记 /
 * 购物笔记 only). Returns { ok, problems, materialSetting, report }; `problems` are texts of what stops the create (nothing is sent then); `report` is what was read, with no note title, cover or author.
 * A row that cannot be turned into a manual entry (no noteType) is a SCHEMA_MISMATCH, not a guess.
 */
export async function resolveManualNotes({ read, plan, promote, body, liveUserId, requireRelated = true }) {
    const goods = promote !== 'live';
    const whitelists = await readNoteWhitelists(read);
    const details = await readNoteDetails(read, plan.noteIds);
    const rowsById = new Map(details.rows.map((r) => [r.noteId, r]));
    const problems = [];
    for (const id of details.missing) problems.push(`note ${id}: the platform did not return it (unknown to it, or not visible to this account)`);

    const blockedBy = new Map();
    for (const row of details.rows) {
        const reasons = blockReasons(row, { goods, useApiNoteDisable: whitelists.note_disable_white_list });
        if (reasons.length) {
            blockedBy.set(row.noteId, reasons);
            for (const b of reasons) problems.push(`note ${row.noteId}: ${b.label}${b.tooltip ? ` (${b.tooltip})` : ''}`);
        }
    }

    // The relation of each note to the SPU it goes under. The rule asked for is that every named note is RELATED to its SPU (a relation row with a valid SKU); the page itself only
    // asks for 买手笔记 and 购物笔记 and lets an ordinary note be added to any product by hand, so `requireRelated: false` restores the page's own rule.
    const asking = (goods && requireRelated ? details.rows : details.rows.filter((r) => pageAsksRelation(r))).map((r) => r.noteId);
    const relations = asking.length ? (await readNoteRelations(read, asking)).byNote : new Map();
    const unrelated = [];
    if (goods) {
        for (const g of plan.groups) {
            for (const id of g.noteIds) {
                const row = rowsById.get(id);
                if (!row) continue;
                const relation = relations.get(id);
                const bound = boundElsewhere(row, g.spuId, relation);
                if (bound) {
                    problems.push(`note ${id} under ${g.spuId}: ${bound}`);
                } else if (requireRelated && !relatesTo(relation, g.spuId)) {
                    problems.push(`note ${id} under ${g.spuId}: not related to this SPU — spu/note_relate_spu lists ${validRelations(relation).length} product(s) with a valid SKU for it, and ${g.spuId} is not one of them (--allow-unrelated-notes adds it all the same, as the page's own picker lets an ordinary note be added by hand)`);
                } else if (!requireRelated && pageAsksRelation(row) && validRelations(relation).length === 0) {
                    unrelated.push(id);
                }
            }
        }
    }

    // the platform's own validation, per group, of the notes nothing above stopped
    const checks = [];
    for (const g of plan.groups) {
        const ids = g.noteIds.filter((id) => rowsById.has(id) && !blockedBy.has(id));
        if (ids.length === 0) continue;
        const r = await readNoteCheck(read, { promote, marketingTarget: body.marketingTarget, optimizeTarget: body.optimizeTarget, spuId: g.spuId ?? undefined, liveUserId, noteIds: ids });
        checks.push({ spuId: g.spuId, accepted: ids.filter((id) => r.ok.has(id)), refused: ids.filter((id) => r.failed.has(id)).map((id) => ({ noteId: id, why: r.failed.get(id) })) });
        for (const id of ids) if (r.failed.has(id)) problems.push(`note ${id}${g.spuId ? ` under ${g.spuId}` : ''}: the platform's validation (note/batch-check) refused it: ${r.failed.get(id)}`);
    }

    const advisories = [];
    let materialSetting = null;
    if (problems.length === 0) {
        materialSetting = manualMaterialSetting({ promote, groups: plan.groups, rowsById });
        for (const e of materialSetting) {
            if (e.noteSetting.length > 0 && e.noteSetting.length < NOTE_COUNT_ADVISORY) {
                advisories.push(`${e.ecomBizSpuId ? `SPU ${e.ecomBizSpuId}` : 'the live room'}: ${e.noteSetting.length} note(s) — the page warns 「您投放的${goods ? '商品' : '直播间'}相关笔记不足${NOTE_COUNT_ADVISORY}篇，可能影响投放效果」 (an advisory, not a refusal)`);
            }
        }
    }
    const defaultedSource = details.rows.filter((r) => sourceDefaulted(r)).map((r) => r.noteId);
    if (defaultedSource.length) advisories.push(`the rows of ${defaultedSource.join(', ')} state no noteSourceType: sent as 我的笔记 (1), the page picker's own rule (\`noteSourceType = noteSourceType || 我的笔记\`)`);
    if (!whitelists.arkad_r2_ube) advisories.push('arkad_r2_ube is off: the page would also put the platform\'s recommended notes (智能优选, noteRecType 10) into r2MaterialSetting beside these; this command sends only the notes named (--auto-notes is the recommended ones)');
    if (whitelists.arkad_r2_subtask_promotion_func_whitelist && whitelists.arkad_r2_support_close_promotion_whitelist) {
        advisories.push('both promotion-mode whitelists are on: the page also sends promotionTargetMode (default 1, 黑盒); this command does not — add it with --extra if the plan needs it');
    }
    advisories.push('not reproduced: the page\'s rules for a 买手商品 SPU (only a related 购物笔记 may be added), the MCN account exemption of the invalid-product rule, and the mini-program seller\'s 「不支持多商品笔记」 — the platform\'s validation above and the create decide them');
    if (unrelated.length) advisories.push(`no relation row with a valid SKU was returned for ${unrelated.join(', ')} (买手笔记 / 购物笔记): the page lets such a note through and leaves it to the platform, as this does`);
    if (!requireRelated && goods) advisories.push('--allow-unrelated-notes: a note that is not related to its SPU was not refused (the relation of 买手笔记 / 购物笔记 was still judged); the platform\'s validation above decides');

    const report = {
        whitelists: { arkad_r2_ube: whitelists.arkad_r2_ube, note_disable_white_list: whitelists.note_disable_white_list },
        found: details.rows.length,
        missing: details.missing,
        notes: details.rows.map((r) => noteView(r, { relation: pageAsksRelation(r) ? relations.get(r.noteId) ?? [] : null, blocked: blockedBy.get(r.noteId) ?? [] })),
        relationAskedFor: asking.length,
        requireRelated: goods ? requireRelated : null,
        checks,
        advisories,
    };
    return { ok: problems.length === 0, problems, materialSetting, report };
}

// ════════ the command ════════

function targetOf(promote) {
    return promote === 'live' ? { marketingTarget: undefined, optimizeTarget: OPTIMIZE_TARGET['全站直播ROI'] } : { marketingTarget: MARKETING_TARGET['商品推广x日常销售'], optimizeTarget: OPTIMIZE_TARGET['全站商销ROI'] };
}

export async function run(opts, ctx) {
    const promote = opts.promote ?? 'goods';
    if (!['goods', 'live'].includes(promote)) throw usageError('--promote must be goods or live');
    const noteIdsGiven = listOption(opts['note-id']);
    const byId = noteIdsGiven.length > 0;
    const keyword = String(opts.keyword ?? '');
    const spuId = opts['spu-id'] !== undefined ? checkSpuId(String(opts['spu-id']).trim(), '--spu-id') : null;
    const liveUserId = opts['live-user-id'] !== undefined ? String(opts['live-user-id']).trim() : undefined;
    if (liveUserId !== undefined && (liveUserId === '' || !/^[A-Za-z0-9_-]+$/.test(liveUserId))) throw usageError('--live-user-id is not a user id (letters, digits, - and _)');
    if (promote === 'live' && spuId !== null) throw usageError('--spu-id is for goods; a live room\'s notes are not related to products here');
    if (liveUserId !== undefined && !opts.check) throw usageError('--live-user-id is used by --check only (the live picker lists with no live user)');
    const check = Boolean(opts.check);
    const raw = Boolean(opts.raw);
    if (byId) {
        for (const flag of ['keyword', 'source', 'content-type', 'pages', 'all', 'page-size', 'max-pages']) {
            if (opts[flag] !== undefined && opts[flag] !== false) throw usageError(`--note-id looks notes up by id: --${flag} lists, and the two are not combined`);
        }
        if (noteIdsGiven.length > MAX_R2_NOTE_COUNT) throw usageError(`--note-id: at most ${MAX_R2_NOTE_COUNT} notes (the page's own limit of one plan)`);
    }
    if (check) {
        if (!byId) throw usageError('--check validates the notes of --note-id: give them');
        if (promote === 'goods' && spuId === null) throw usageError('--check for goods needs --spu-id (the page validates notes per product)');
        if (promote === 'live' && liveUserId === undefined) throw usageError('--check for live needs --live-user-id');
    }
    const source = byId ? null : sourceOption(opts.source, { keyword });
    const content = byId ? null : contentOption(opts['content-type']);
    let pageSize = null;
    let maxPages = null;
    if (!byId) {
        ({ pageSize, maxPages } = pagingOptions(opts, { defaultSize: PAGE_SIZES[0], maxSize: PAGE_SIZES.at(-1) }));
        pageSizeOption(String(pageSize));
    }
    const ids = byId ? [...new Set(noteIdsGiven.map((id, i) => checkNoteId(id, `--note-id #${i + 1}`)))] : [];
    if (raw) rawWarning(ctx, 'the notes\' titles, cover images, authors and disable texts');
    ctx.note(`reading the note picker (read only): ${byId ? `${ids.length} note(s) by id` : `${maxPages} page(s) of ${pageSize}`}, their related products${check ? ', the 批量添加 validation' : ''}`);

    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = noteReader({ t, site, timeoutMs });
        const goods = promote !== 'live';
        const target = targetOf(promote);
        const notes = [];
        const rawAnswers = [];
        const keep = (path, spec, data) => { if (raw) rawAnswers.push({ path: new URL(req(site, path, spec).url).pathname, query: spec.query ?? null, body: spec.body ?? null, data }); };

        // the account's whitelists: note_disable_white_list decides whether the 禁用 flag of a row counts, as the picker's useApiNoteDisable
        const wlSpec = { body: whitelistBody() };
        const wlAnswer = await read(NOTE_PATHS.whitelist, wlSpec);
        keep(NOTE_PATHS.whitelist, wlSpec, wlAnswer.data);
        const whitelists = readWhitelist(wlAnswer.data);
        const useApiNoteDisable = whitelists.note_disable_white_list;

        let rows;
        let listed = null;
        let missing = [];
        if (byId) {
            const spec = { body: batchNoteBody(ids) };
            const answer = await read(NOTE_PATHS.batchNote, spec);
            keep(NOTE_PATHS.batchNote, spec, answer.data);
            const r = readBatchNotes(answer.data, ids);
            rows = r.rows;
            missing = r.missing;
            if (missing.length) notes.push(`${missing.length} of the ${ids.length} note id(s) were not returned by note/batch_note (unknown to the platform, or not visible to this account): ${missing.join(', ')}`);
        } else {
            const lists = [];
            const r = await readPages({
                name: 'note/find_notes', pageSize, maxPages, rowKey: (row) => row.noteId,
                readPage: async (page) => {
                    const spec = { query: findNotesQuery({ page, pageSize, keyword, sourceType: source.type, contentType: content.value, promote, marketingTarget: target.marketingTarget }) };
                    const answer = await read(NOTE_PATHS.find, spec);
                    keep(NOTE_PATHS.find, spec, answer.data);
                    const l = readNoteList(answer.data);
                    lists.push(l);
                    return { list: l.rows, total: l.total };
                },
            });
            noteIncomplete(ctx, 'note/find_notes', r);
            rows = r.rows;
            listed = { total: r.total, read: r.read, pages: r.pages, complete: r.complete, problems: r.problems, stop: r.stop };
        }

        // the relation of every row to its products
        let relations = new Map();
        let relationRequests = 0;
        if (rows.length) {
            const rel = await readNoteRelations(read, rows.map((r) => r.noteId));
            relations = rel.byNote;
            relationRequests = rel.requests;
            if (raw) rawAnswers.push({ path: 'spu/note_relate_spu', body: { noteIdList: rows.map((r) => r.noteId) }, data: Object.fromEntries(relations) });
        }

        // Judging a row the way the picker's checkbox does. With --note-id and --spu-id the notes are judged AGAINST that product (one bound to another product is 「已绑定其他商品」);
        // listing with --spu-id keeps the notes related to it, so no kept row can be bound elsewhere.
        const judged = rows.map((row) => {
            const relation = relations.get(row.noteId) ?? [];
            const blocked = blockReasons(row, { goods, useApiNoteDisable });
            if (byId && spuId !== null) {
                const elsewhere = boundElsewhere(row, spuId, relation);
                if (elsewhere) blocked.push({ rule: 'bound-elsewhere', code: null, label: elsewhere, tooltip: null });
            }
            return { row, relation, blocked };
        });

        let kept = judged;
        let spuFilter = null;
        if (spuId !== null && !byId) {
            kept = judged.filter((j) => relatesTo(j.relation, spuId));
            spuFilter = {
                spuId, rowsBefore: judged.length, kept: kept.length, notRelated: judged.length - kept.length,
                withNoRelationRows: judged.filter((j) => j.relation.length === 0).length,
                relatedWithoutValidSku: judged.filter((j) => !relatesTo(j.relation, spuId) && j.relation.some((r) => r.spuId === spuId)).length,
                rule: 'a row is kept when note/spu relation lists this product for it with a valid SKU (the page keeps only those: its wrapper filters on hasValidSku); applied here, not by the platform (find_notes has no product filter)',
            };
            if (listed && !listed.complete) notes.push('the list read is not complete, so --spu-id kept the matching rows of what was read only');
        }

        // --check: the page's 批量添加 validation of these ids for the product / the live room
        let checkReport = null;
        if (check && rows.length === 0) {
            notes.push('--check: no note was found by id, so there is nothing to validate');
        } else if (check) {
            const r = await readNoteCheck(read, { promote, marketingTarget: target.marketingTarget, optimizeTarget: target.optimizeTarget, spuId, liveUserId, noteIds: rows.map((x) => x.noteId) });
            checkReport = {
                for: goods ? { spuId } : { live: true },
                accepted: [...r.ok].sort(),
                refused: [...r.failed].map(([noteId, why]) => ({ noteId, why })).sort((a, b) => a.noteId.localeCompare(b.noteId)),
                request: 'note/batch-check, the body of the 全域推广 page\'s prefill (marketingTarget, optimizeTarget, promotionTarget 笔记 / 直播间, placement 通投, spuType 我的商品)',
            };
        }

        const filtersChecked = [];
        if (!byId) {
            if (source.type !== null) {
                filtersChecked.push(checkFieldFilter(rows, {
                    filter: 'source', asked: source.name, rule: 'the row\'s noteSourceType is the tab asked for', field: 'noteSourceType', holds: (v) => v === source.type, describe: `noteSourceType ${source.type} (${source.name})`,
                }));
            }
            if (content.value !== undefined) {
                filtersChecked.push(checkFieldFilter(rows, {
                    filter: 'content-type', asked: content.name, rule: 'the row\'s noteType is the content type asked for', field: 'noteType', holds: (v) => v === content.value, describe: `noteType ${content.value} (${content.name})`,
                }));
            }
            if (keyword !== '') {
                const entry = filterEntry('keyword', keyword, 'the note id, or the title when the row has one, contains the text (the platform also searches the note\'s own text, which a row does not carry)', 'partial');
                for (const row of rows) {
                    const title = row.sensitive.title;
                    if (row.noteId.toLowerCase() === keyword.toLowerCase() || row.noteId.toLowerCase().includes(keyword.toLowerCase()) || (title !== null && title.includes(keyword))) entry.rows_checked += 1;
                    else unverifiedRow(entry, 'no_row_check', 'neither the id nor the title shows the match; the platform searches the note\'s text, which the row does not carry');
                }
                filtersChecked.push(settle(entry, rows.length));
            }
        }

        notes.push('no note of this list has been seen on the account (it has none): rows are the page code\'s reading of find_notes / batch_note rows, not an observed answer');
        if (!whitelists.arkad_r2_ube) notes.push('arkad_r2_ube is off: the page lets the recommended notes (智能优选) go into r2MaterialSetting beside the manual ones');
        if (rows.length) notes.push(`the relation read (note/spu relation) was asked for every listed row, ${RELATE_CHUNK} ids a request; the page asks it for 买手笔记 and 购物笔记 rows only`);
        const asked = rows.filter((r) => pageAsksRelation(r)).length;

        const view = kept.map((j) => {
            const v = noteView(j.row, { relation: j.relation, blocked: j.blocked });
            if (byId && spuId !== null) v.relatedToSpu = relatesTo(j.relation, spuId);
            return raw ? { ...v, sensitive: j.row.sensitive } : { ...v, unreadFields: j.row.unreadFields };
        });
        return {
            sensitive: raw,
            result: {
                site: site.id, promote, marketingTarget: target.marketingTarget ?? null,
                mode: byId ? 'by-id' : 'list',
                ...(byId ? { asked: ids.length, found: rows.length, notFound: missing } : { source: source.name, contentType: content.name, keyword: keyword === '' ? null : keyword, ...listed }),
                returned: view.length,
                rows: view,
                ...(spuFilter ? { spuFilter } : {}),
                ...(checkReport ? { check: checkReport } : {}),
                filtersChecked,
                whitelists,
                relation: { requests: relationRequests, pageAsksRows: asked, rowsAsked: rows.length },
                rowShape: { seen: false, source: 'page code (ads-cf index.97c05c49.js modules 67598 / 68193 / 59653 / 77674)' },
                units: { createTime: 'epoch milliseconds when a number (the page hands it to dayjs), with the Beijing time; text is passed as sent', counts: 'none shown' },
                withheld: raw ? [] : ['title', 'cover image', 'author', 'disable text', 'metrics columns (消费、点击率、阅读数 …: units never seen)', 'every other field of the rows (names in unreadFields)'],
                notes,
                ...(raw ? { raw: rawAnswers } : {}),
            },
        };
    });
}

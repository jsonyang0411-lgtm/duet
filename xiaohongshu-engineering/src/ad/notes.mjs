// 乘风「选择笔记」: the note picker's reads and the manual part of r2MaterialSetting. Pure — no browser, no network.
//
// What the page does (ads-cf bundle index.97c05c49.js, read 2026-10-14; offsets are into that file):
//
//   the picker      GET  note/find_notes?page&pageSize&keyword&noteType&productNote&singleProductNote&multiProductNote&noteContentType&liveUserId&userId&marketingTarget[&…]
//                        module 82256 `PM` (@3658044, `get(url, {params})`, no transform: the keys go out camelCase). Callers: 全域推广 goods → module 67598 NoteList (@1324982, opened by
//                        SelectNoteByGood, module 35414), 全域推广 live → module 68193 NoteSelectModal type `select` (@3236577), 标准投 → module 93884 (@2899821).
//   relation        POST spu/note_relate_spu {noteIdList}  → {relateSpuInfos: [{noteId, spuId, hasValidSku, …}]}   module 82256 `CD` (@3658857; its wrapper keeps only hasValidSku rows).
//                        The pickers ask it for the 买手笔记 rows and the 我的笔记 rows that are 购物笔记 (67598 @1325270, 93884 @2900137, 68193 @3234276) and merge the result into the row as
//                        `spuInfo` (module 59653 `EH`).
//   details         POST note/batch_note {noteIdList[, campaignId]} → {notes: […]}   module 82256 `mz` (@3659024): the excluded notes of a campaign (module 98625 `K`, @3400470) and — on an
//                        edit — the notes of detailData.manualNoteIds (`Z`, @3400706), which the page then puts back into r2MaterialSetting with noteRecType 0; and the second step of the
//                        「ID批量添加」 button (BatchAddNote, module 35609 @1306312).
//   validation      POST note/batch-check {marketingTarget, optimizeTarget, promotionTarget, placement, noteIdList, ecomBizSpuId | liveUserId, spuType} → {succNoteIdList, failNoteIdMap}
//                        module 82256 `cE` (@3659794): the 批量添加 dialog's 「搜索」 (BatchAddNoteModal, module 29430 @1179821 / 93884 `R` @2842766) and the r2 create page's URL prefill (module
//                        83613 `a5`, @1552459 with `a8` @1550667), which is the page's own way of turning KNOWN note ids into the notes of a product: batch_note → the disable rules →
//                        batch-check per SPU → products[].note.
//
// r2MaterialSetting (module 98625 computed `Y`, @3395119+): per SPU `{ecomBizSpuId, noteSetting: [recommended…, manual…]}`; live `[{noteSetting: […]}]`. A MANUAL note is
// `{noteId, noteSourceType, noteRecType: 非推荐笔记 (0), noteType}` and counts only when enableManualSelectNote is on; the recommended ones carry noteRecType 10 (简单投推荐笔记) and are
// filtered by excludeNoteIds — a manual note is not (the filter is applied to the recommended branch only).
//
// Nothing here has been seen against the account: it has no note (find_notes answers 0 for 我的笔记), so every row shape below is the page's own reading of a row, not an observed answer.

import { XhsError, usageError } from '../errors.mjs';
import { MARKETING_TARGET, OPTIMIZE_TARGET } from './enums.mjs';
import { NOTE_REC_TYPE, PLACEMENT, PROMOTION_TARGET } from './r2.mjs';

export const NOTE_PATHS = Object.freeze({
    find: 'ad:/note/find_notes',
    relate: 'ad:/spu/note_relate_spu',
    batchNote: 'ad:/note/batch_note',
    batchCheck: 'ad:/note/batch-check',
    whitelist: 'ad:/common/whitelist/userid',
});

/** noteSourceType (module 58478 `oN`): the picker's tabs. */
export const NOTE_SOURCE = Object.freeze({
    '我的笔记': 1, '蒲公英合作笔记': 2, '主理人笔记': 4, '导购笔记': 6, '买手笔记': 7, '企业笔记': 8, '授权笔记': 11, '广告素材': 12, '合作广场笔记': 13, '合作码笔记白名单': 14,
});
/** noteType / noteContentType (module 58478 `$$`): what the note is made of. */
export const NOTE_CONTENT = Object.freeze({ '无笔记': 0, '图文笔记': 1, '视频笔记': 2 });

/** What the page's note-row helper calls a note by its relation to a product (module 59653 `K_`; module 1143 `_Y`). */
export const RELATION_KIND = Object.freeze({ none: 0, shopCard: 1, pgyComponent: 2, buyer: 3, shopping: 4 });
export const RELATION_NAMES = Object.freeze({ 0: '无', 1: '商品笔记', 2: '蒲公英笔记商品组件', 3: '买手笔记', 4: '购物笔记' });
/** cooperateComponentType (module 1143 `YT`). */
export const COMPONENT = Object.freeze({ none: 0, goods: 1, shop: 2, search: 3, dm: 4, store: 6 });

/** The picker's page sizes (`eI` / `eZ` = [10, 20, 30, 40, 50]); the live 预告 picker asks 100, which no r2 caller does. */
export const PAGE_SIZES = Object.freeze([10, 20, 30, 40, 50]);
/**
 * Note ids in one note_relate_spu / batch_note read. The picker sends one PAGE of rows (at most 50); batch_note is asked with a campaign's whole exclude list (up to 2000) by the page.
 * 50 is the most a page of the picker ever sends to the relation read, so it is the chunk of that read.
 */
export const RELATE_CHUNK = 50;
/**
 * The notes one 全域推广 may carry: the page's `MAX_R2_NOTE_COUNT`, the built-in default of `feConst.NOTE_REC` (module 72151, @3792414) which the platform can override through its
 * remote config (Apollo namespace empty.fe-const) — a source this tool does not read. SelectNoteByGood (module 35414, @1334276) refuses a confirm above it, counting each note once
 * across the products (「单计划笔记上限N篇」), and the picker disables the checkboxes at it (module 67598 @1316500: 「最多可添加 N 条笔记」). The live picker (module 68193 type `select`)
 * has no cap of its own (maxCount 0), so none is applied to a live room's notes.
 */
export const MAX_R2_NOTE_COUNT = 200;
/** The page's advisory (module 83613 PromoteDetail `_`): 「您投放的商品相关笔记不足30篇，可能影响投放效果」 when a plan carries notes but fewer than this. Not a refusal. */
export const NOTE_COUNT_ADVISORY = 30;

/**
 * Notes the page greys out by their `status` (module 57744 `$p`; module 1143 `l$`). Status 1 (不属于该客户) is a known value with no entry here: it does not disable a row.
 * The labels are the page's own (`content`), the tooltips the ones it shows next to them.
 */
export const NOTE_STATUS_BLOCK = Object.freeze({
    2: { label: '笔记违规', tooltip: '该笔记因社区规则被判定为有风险笔记，存在较高风险，暂不支持作为广告投放内容' },
    3: { label: '笔记已删除', tooltip: null },
    7: { label: '笔记违规', tooltip: '该笔记物料首图为「虚假图片」，暂不支持作为广告投放内容' },
    8: { label: '已有营销模版', tooltip: null },
    9: { label: '淘宝外链', tooltip: null },
    10: { label: '仅自己可见', tooltip: '笔记状态为仅自己可见，请修改后重新提交' },
    11: { label: '抽奖笔记', tooltip: '笔记涉及诱导行为，暂不支持进行广告投放' },
    12: { label: '合作码被关闭或已失效', tooltip: '合作码被关闭或已失效' },
    13: { label: '授权失效', tooltip: '笔记授权状态异常，可前往蒲公英平台查看详情' },
    21: { label: '笔记违规', tooltip: '笔记中含有不适合推广的内容' },
    22: { label: '合作码失效', tooltip: '合作码笔记已失效,请升级新链路' },
});

/** The whitelists the manual flow decides on (module 98625 `Y`, module 83613 PromoteDetail, the pickers' `note_disable_white_list`). */
export const NOTE_WHITELISTS = Object.freeze(['note_disable_white_list', 'arkad_r2_ube', 'arkad_r2_subtask_promotion_func_whitelist', 'arkad_r2_support_close_promotion_whitelist']);

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, {
    hint: 'The response shape may have changed — capture the 乘风 note picker (全域推广 → 选择笔记) and compare. Nothing was returned. (No row of this list has been seen on the account: the reading is the page code\'s.)',
});
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const idText = /^[A-Za-z0-9_-]+$/;
const sorted = (list) => [...list].sort();

// ════════ ids and options ════════

export function checkNoteId(id, flag = 'note id') {
    if (typeof id !== 'string' || !idText.test(id)) throw usageError(`${flag}: "${String(id).slice(0, 40)}" is not a note id (letters, digits, - and _)`);
    return id;
}

export function checkSpuId(id, flag = 'SPU id') {
    if (typeof id !== 'string' || !idText.test(id)) throw usageError(`${flag}: "${String(id).slice(0, 40)}" is not an SPU id (letters, digits, - and _)`);
    return id;
}

/** `--source` → { type, name }: a tab's name or number; `any` (no noteType sent: the page's keyword search across every tab) only with a keyword. */
export function sourceOption(value, { keyword = '' } = {}) {
    const text = String(value ?? '我的笔记').trim();
    if (text === 'any' || text === '全部') {
        if (!keyword) throw usageError('--source any searches every tab by keyword (the page omits noteType when a keyword is typed): give --keyword');
        return { type: null, name: 'any' };
    }
    const byName = NOTE_SOURCE[text];
    if (byName !== undefined) return { type: byName, name: text };
    if (/^\d+$/.test(text)) {
        const n = Number(text);
        const name = Object.entries(NOTE_SOURCE).find(([, v]) => v === n)?.[0];
        if (name) return { type: n, name };
    }
    throw usageError(`--source must be one of ${Object.keys(NOTE_SOURCE).join(' | ')} (or its number ${Object.values(NOTE_SOURCE).join('/')}), or any with --keyword (got "${text.slice(0, 30)}")`);
}

export function contentOption(value) {
    const text = String(value ?? 'all').trim().toLowerCase();
    if (text === 'all' || text === '全部') return { value: undefined, name: 'all' };
    if (text === 'image' || text === '图文' || text === '1') return { value: NOTE_CONTENT['图文笔记'], name: '图文笔记' };
    if (text === 'video' || text === '视频' || text === '2') return { value: NOTE_CONTENT['视频笔记'], name: '视频笔记' };
    throw usageError(`--content-type must be all | image | video (got "${text.slice(0, 20)}")`);
}

export function pageSizeOption(value) {
    const n = value === undefined ? PAGE_SIZES[0] : Number(value);
    if (!PAGE_SIZES.includes(n)) throw usageError(`--page-size must be one of ${PAGE_SIZES.join(', ')} (the picker's own choices; other sizes were never asked)`);
    return n;
}

/**
 * One `--note-id` entry: `noteId`, or `spuId:noteId` for a note that goes under one SPU of several. Returns { spuId | null, noteId }.
 * The page binds a manual note to ONE product of the form (products[i].note); with several products a bare note id has no product to go under.
 */
export function parseNoteEntry(raw, flag = '--note-id') {
    const parts = String(raw).split(':');
    if (parts.length === 1) return { spuId: null, noteId: checkNoteId(parts[0].trim(), flag) };
    if (parts.length === 2) return { spuId: checkSpuId(parts[0].trim(), `${flag} ${String(raw).slice(0, 40)}`), noteId: checkNoteId(parts[1].trim(), flag) };
    throw usageError(`${flag}: "${String(raw).slice(0, 60)}" is not noteId or spuId:noteId`);
}

/**
 * Which notes go under which SPU, before anything is read.
 *   goods + one SPU       bare note ids go under it (spuId:noteId must name it)
 *   goods + several SPUs  every entry must be spuId:noteId, the SPU one of --spu-id, and every SPU needs a note (module 83613 PromoteDetail: 「商品ID：…当前未绑定笔记，请上传笔记或取消「手动上传笔记」」)
 *   live                  bare note ids only: the live room's manualOperationNoteList
 * A note given twice under the same SPU is refused; the same note under two SPUs is what the page lets a same-shop product do (module 67598 `eQ`).
 * @returns {{ promote, groups: {spuId: string|null, noteIds: string[]}[], noteIds: string[] }}  noteIds: every distinct note once
 */
export function planManualNotes({ entries, promote = 'goods', spuIds = [] }) {
    if (!Array.isArray(entries) || entries.length === 0) throw usageError('--note-id needs at least one note id');
    const parsed = entries.map((e) => parseNoteEntry(e));
    const groups = [];
    if (promote === 'live') {
        const withSpu = parsed.filter((p) => p.spuId !== null);
        if (withSpu.length) throw usageError(`--note-id ${withSpu[0].spuId}:${withSpu[0].noteId}: a live room's notes are a plain list (the page's manualOperationNoteList); give the note ids alone`);
        const ids = parsed.map((p) => p.noteId);
        if (new Set(ids).size !== ids.length) throw usageError('--note-id lists the same note twice');
        groups.push({ spuId: null, noteIds: ids });
    } else {
        if (spuIds.length === 0) throw usageError('商品推广 needs at least one --spu-id (the notes go under its SPUs)');
        const bySpu = new Map(spuIds.map((id) => [id, []]));
        for (const p of parsed) {
            let spu = p.spuId;
            if (spu === null) {
                if (spuIds.length !== 1) throw usageError(`--note-id ${p.noteId}: several SPUs were given, so every note says which one it goes under: --note-id <spuId>:<noteId>`);
                spu = spuIds[0];
            }
            if (!bySpu.has(spu)) throw usageError(`--note-id ${spu}:${p.noteId}: ${spu} is not one of --spu-id (${spuIds.join(', ')})`);
            const list = bySpu.get(spu);
            if (list.includes(p.noteId)) throw usageError(`--note-id: note ${p.noteId} is given twice under ${spu}`);
            list.push(p.noteId);
        }
        const empty = spuIds.filter((id) => bySpu.get(id).length === 0);
        if (empty.length) {
            throw usageError(`no note for ${empty.join(', ')}: the page refuses to create with a product that has none (「商品ID：…当前未绑定笔记，请上传笔记或取消「手动上传笔记」」); nothing was read or sent`,
                'Give every --spu-id at least one --note-id, or leave that SPU out.');
        }
        for (const id of spuIds) groups.push({ spuId: id, noteIds: bySpu.get(id) });
    }
    const noteIds = [...new Set(groups.flatMap((g) => g.noteIds))];
    if (promote !== 'live' && noteIds.length > MAX_R2_NOTE_COUNT) {
        throw usageError(`${noteIds.length} different notes: the page's limit for one 全域推广 is ${MAX_R2_NOTE_COUNT} (「单计划笔记上限${MAX_R2_NOTE_COUNT}篇」; its built-in default — the platform can override it through a remote config this tool does not read); nothing was read or sent`,
            'Use fewer notes, or build the r2MaterialSetting yourself with --material-setting-file if you know the platform allows more.');
    }
    return { promote, groups, noteIds };
}

// ════════ the requests, as the page builds them ════════

/**
 * The find_notes query of the picker, keys in the order the pickers write them (modules 67598 / 68193); `undefined` is dropped like axios does, an empty keyword is sent as `keyword=`.
 * `sourceType` null sends no noteType (the page's keyword search across every tab). Goods flows carry marketingTarget (the standard store's default 3: module 47006 `eN`); the live
 * picker is opened with no marketingTarget and no liveUserId (module 83613 @1538200), so neither is sent for live (the live user only goes into batch-check).
 */
export function findNotesQuery({ page = 1, pageSize = PAGE_SIZES[0], keyword = '', sourceType = NOTE_SOURCE['我的笔记'], contentType, promote = 'goods', marketingTarget } = {}) {
    const q = {
        page,
        pageSize,
        keyword,
        noteType: sourceType === null ? undefined : sourceType,
        productNote: false,
        singleProductNote: false,
        multiProductNote: false,
        noteContentType: contentType,
        marketingTarget: promote === 'live' ? undefined : (marketingTarget ?? MARKETING_TARGET['商品推广x日常销售']),
    };
    return Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined));
}

export const relateSpuBody = (noteIds) => ({ noteIdList: noteIds.map(String) });
export const batchNoteBody = (noteIds) => ({ noteIdList: noteIds.map(String) });
export const whitelistBody = (names = NOTE_WHITELISTS) => ({ checkNameList: [...names] });

/**
 * The batch-check body of the r2 create page's prefill (module 83613 `a5`): the plan's marketingTarget / optimizeTarget, promotionTarget 笔记 (goods) or 直播间 (live), placement 通投,
 * then the group — `{ecomBizSpuId, spuType: 我的商品, noteIdList}` or `{liveUserId, noteIdList}`. spuType is 我的商品 (1) there whatever the product is: the prefill only takes own products.
 */
export function batchCheckBody({ promote = 'goods', marketingTarget, optimizeTarget, spuId, liveUserId, noteIds }) {
    const goods = promote !== 'live';
    const body = {
        marketingTarget: marketingTarget ?? (goods ? MARKETING_TARGET['商品推广x日常销售'] : MARKETING_TARGET['直播推广x日常销售']),
        optimizeTarget: optimizeTarget ?? (goods ? OPTIMIZE_TARGET['全站商销ROI'] : OPTIMIZE_TARGET['全站直播ROI']),
        promotionTarget: goods ? PROMOTION_TARGET['笔记'] : PROMOTION_TARGET['直播间'],
        placement: PLACEMENT['通投'],
    };
    if (goods) {
        body.ecomBizSpuId = String(spuId);
        body.spuType = 1;
    } else if (liveUserId !== undefined && liveUserId !== null && liveUserId !== '') {
        body.liveUserId = String(liveUserId);
    }
    body.noteIdList = noteIds.map(String);
    return body;
}

// ════════ readers (strict: what the page reads, nothing guessed) ════════

const bool = (v, what) => {
    if (v === undefined || v === null) return undefined;
    if (typeof v === 'boolean') return v;
    if (v === 0 || v === 1) return v === 1;
    throw changed(`${what} is ${JSON.stringify(v)}: not a boolean`);
};
const int = (v, what) => {
    if (v === undefined || v === null) return undefined;
    if (typeof v === 'number' && Number.isInteger(v)) return v;
    throw changed(`${what} is ${JSON.stringify(v)}: not an integer`);
};
const text = (v, what) => {
    if (v === undefined || v === null) return undefined;
    if (typeof v === 'string') return v;
    throw changed(`${what} is ${typeof v}: not text`);
};

/** Fields the page reads of a note row (picker table, NoteInfoCell, getCheckboxProps, r2MaterialSetting). Anything else is reported by name only. */
export const ROW_FIELDS = Object.freeze([
    'noteId', 'noteSourceType', 'noteType', 'title', 'image', 'author', 'createTime', 'status', 'disable', 'disableReason', 'hasShopCard', 'hasShopGoods', 'hasShop', 'templateName',
    'hasLiveTrailer', 'pgyNoteType', 'pgyUnionNote', 'pgyTaskNo', 'cooperateState', 'cooperateComponentType', 'invalidItem', 'isAigc', 'productIds', 'itemIds', 'labels', 'aigcNoteExpandType',
    'displayState', 'noteRecType',
]);

/**
 * One row of find_notes / batch_note. `noteId` must be there; the fields a decision rests on (status, disable, the component flags, the source and content type) must be of the type the
 * page tests them with or absent; a field that is absent is not stated, and stays null — the page's own defaults (a missing noteSourceType is read as 我的笔记) are not the platform's
 * words and are not applied here.
 */
export function readNoteRow(row, where = 'note row') {
    if (!isObject(row)) throw changed(`${where} is not an object`);
    const noteId = row.noteId;
    if (typeof noteId !== 'string' || !idText.test(noteId)) throw changed(`${where} has no usable noteId (got ${JSON.stringify(noteId)?.slice(0, 40)})`);
    const label = `${where} ${noteId}`;
    const created = row.createTime;
    if (created !== undefined && created !== null && !(typeof created === 'number' && Number.isFinite(created)) && typeof created !== 'string') throw changed(`${label}: createTime is ${typeof created}`);
    return {
        noteId,
        noteSourceType: int(row.noteSourceType, `${label} noteSourceType`) ?? null,
        noteType: int(row.noteType, `${label} noteType`) ?? null,
        createTime: created ?? null,
        status: int(row.status, `${label} status`) ?? null,
        disable: int(row.disable, `${label} disable`) ?? null,
        hasShopCard: bool(row.hasShopCard, `${label} hasShopCard`) ?? null,
        hasShopGoods: bool(row.hasShopGoods, `${label} hasShopGoods`) ?? null,
        hasShop: bool(row.hasShop, `${label} hasShop`) ?? null,
        hasLiveTrailer: bool(row.hasLiveTrailer, `${label} hasLiveTrailer`) ?? null,
        hasTemplate: typeof row.templateName === 'string' ? row.templateName !== '' : null,
        pgyNoteType: int(row.pgyNoteType, `${label} pgyNoteType`) ?? null,
        cooperateState: bool(row.cooperateState, `${label} cooperateState`) ?? null,
        cooperateComponentType: int(row.cooperateComponentType, `${label} cooperateComponentType`) ?? null,
        invalidItem: bool(row.invalidItem, `${label} invalidItem`) ?? null,
        isAigc: bool(row.isAigc, `${label} isAigc`) ?? null,
        sensitive: {
            title: text(row.title, `${label} title`) ?? null,
            image: text(row.image, `${label} image`) ?? null,
            author: text(row.author, `${label} author`) ?? null,
            disableReason: text(row.disableReason, `${label} disableReason`) ?? null,
        },
        fieldNames: Object.keys(row).sort(),
        unreadFields: Object.keys(row).filter((k) => !ROW_FIELDS.includes(k)).sort(),
    };
}

/** find_notes: { notes: [...], total } — a missing `notes` is an empty list only when total is 0 (the page's `if (e.notes)`), never otherwise. */
export function readNoteList(data, what = 'note/find_notes') {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    const total = data.total;
    if (!Number.isInteger(total) || total < 0) throw changed(`${what}: total ${JSON.stringify(total)} is not a row count`);
    let list = data.notes;
    if (list === undefined || list === null) {
        if (total !== 0) throw changed(`${what}: the answer has no notes list although its total is ${total}; a missing list is only an empty result when the total is 0`);
        list = [];
    }
    if (!Array.isArray(list)) throw changed(`${what}: notes is not a list (got ${typeof list})`);
    return { total, rows: list.map((r, i) => readNoteRow(r, `${what} row ${i + 1}`)), keys: Object.keys(data).sort() };
}

/**
 * batch_note: the rows of the notes asked for. The list is always in the answer (an unknown note id was answered live, 2026-10-14, with {notes: [], total: 0}: the keys are there, the
 * list is empty), so a missing one is a changed answer. Each asked id comes back as a row or is absent from the list (a note the platform does not know is not returned); a row nobody
 * asked for, or one returned twice, is a changed answer.
 */
export function readBatchNotes(data, asked, what = 'note/batch_note') {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    const list = data.notes;
    if (!Array.isArray(list)) throw changed(`${what}: the answer has no notes list (got ${list === undefined ? 'nothing' : typeof list}); a missing list is not an empty result`);
    const rows = list.map((r, i) => readNoteRow(r, `${what} row ${i + 1}`));
    const askedSet = new Set(asked);
    const seen = new Set();
    for (const r of rows) {
        if (!askedSet.has(r.noteId)) throw changed(`${what}: returned note ${r.noteId}, which was not asked for`);
        if (seen.has(r.noteId)) throw changed(`${what}: returned note ${r.noteId} twice`);
        seen.add(r.noteId);
    }
    return { rows, missing: asked.filter((id) => !seen.has(id)), keys: Object.keys(data).sort() };
}

/**
 * note_relate_spu: `relateSpuInfos` rows {noteId, spuId, hasValidSku}. Rows are grouped by note, the same (note, spu) pair once (the page's `${noteId}-${spuId}` dedupe, module 59653 `EH`).
 * The list is always in the answer (unknown note ids were answered live, 2026-10-14, with {relateSpuInfos: []}), so a missing one is a changed answer.
 */
export function readRelations(data, asked, what = 'spu/note_relate_spu') {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    const list = data.relateSpuInfos;
    if (!Array.isArray(list)) throw changed(`${what}: the answer has no relateSpuInfos list (got ${list === undefined ? 'nothing' : typeof list}); a missing list is not an empty result`);
    const askedSet = new Set(asked);
    const byNote = new Map();
    const pairs = new Set();
    for (const [i, r] of list.entries()) {
        if (!isObject(r)) throw changed(`${what} row ${i + 1} is not an object`);
        const { noteId, spuId } = r;
        if (typeof noteId !== 'string' || !idText.test(noteId)) throw changed(`${what} row ${i + 1} has no usable noteId`);
        if (typeof spuId !== 'string' || !idText.test(spuId)) throw changed(`${what} row ${i + 1} (note ${noteId}) has no usable spuId`);
        if (!askedSet.has(noteId)) throw changed(`${what}: returned a relation of note ${noteId}, which was not asked for`);
        const hasValidSku = bool(r.hasValidSku, `${what} row ${i + 1} hasValidSku`);
        if (pairs.has(`${noteId}-${spuId}`)) continue;
        pairs.add(`${noteId}-${spuId}`);
        if (!byNote.has(noteId)) byNote.set(noteId, []);
        byNote.get(noteId).push({ spuId, hasValidSku: hasValidSku ?? null });
    }
    return { byNote, keys: Object.keys(data).sort(), rows: list.length };
}

/**
 * batch-check: every asked note must be accounted for, in succNoteIdList or as a key of failNoteIdMap (an empty list may be left out of the answer — the page reads both with a
 * default — but a note in neither is something the platform did not answer). Returns { ok: Set, failed: Map(noteId → platform words) }.
 */
export function readBatchCheck(data, asked, what = 'note/batch-check') {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    const succ = data.succNoteIdList;
    const fail = data.failNoteIdMap;
    if (succ !== undefined && succ !== null && !Array.isArray(succ)) throw changed(`${what}: succNoteIdList is not a list`);
    if (fail !== undefined && fail !== null && !isObject(fail)) throw changed(`${what}: failNoteIdMap is not an object`);
    if ((succ === undefined || succ === null) && (fail === undefined || fail === null)) throw changed(`${what}: the answer has neither succNoteIdList nor failNoteIdMap`);
    const ok = new Set((succ ?? []).map(String));
    const failed = new Map(Object.entries(fail ?? {}).map(([id, why]) => [id, typeof why === 'string' ? why : JSON.stringify(why)]));
    const askedSet = new Set(asked);
    for (const id of [...ok, ...failed.keys()]) if (!askedSet.has(id)) throw changed(`${what}: answered for note ${id}, which was not asked for`);
    for (const id of asked) {
        if (ok.has(id) && failed.has(id)) throw changed(`${what}: note ${id} is both in succNoteIdList and in failNoteIdMap`);
        if (!ok.has(id) && !failed.has(id)) throw changed(`${what}: note ${id} is neither in succNoteIdList nor in failNoteIdMap — the platform did not answer for it`);
    }
    return { ok, failed };
}

/** The whitelist read: every name asked for must be answered with a boolean (the page reads an absent name as off; that is a default, not an answer). */
export function readWhitelist(data, names = NOTE_WHITELISTS, what = 'common/whitelist/userid') {
    if (!isObject(data)) throw changed(`${what}: the answer's data is not an object`);
    const out = {};
    for (const n of names) {
        if (typeof data[n] !== 'boolean') throw changed(`${what}: ${n} is ${data[n] === undefined ? 'missing' : JSON.stringify(data[n])}, not true or false`);
        out[n] = data[n];
    }
    return out;
}

// ════════ the page's judgement of a row ════════

/** How the page names a note by its relation to a product (module 59653 `K_`). */
export function relationKind(row) {
    if (row.hasShopCard) return RELATION_KIND.shopCard;
    if (row.cooperateState && row.cooperateComponentType === COMPONENT.goods) return RELATION_KIND.pgyComponent;
    if (row.noteSourceType === NOTE_SOURCE['买手笔记']) return RELATION_KIND.buyer;
    if (row.hasShopGoods) return RELATION_KIND.shopping;
    return RELATION_KIND.none;
}

/** The label the page prints under a note (module 57744 `yy`; pgyNoteType 1 商单笔记, 2 集市授权). */
export function noteKindLabel(row) {
    if (row.hasShopCard) return '商品笔记';
    if (row.hasShop) return '店铺笔记';
    if (row.hasTemplate) return '私信笔记';
    if (row.hasLiveTrailer) return '直播预告笔记';
    if (row.pgyNoteType === 1) return '商单笔记';
    if (row.pgyNoteType === 2) return '集市授权笔记';
    return '普通笔记';
}

/** Does the relation read apply to this row the way the pickers apply it (买手笔记, or 我的笔记 that is a 购物笔记)? */
export function pageAsksRelation(row) {
    return row.noteSourceType === NOTE_SOURCE['买手笔记'] || (row.noteSourceType === NOTE_SOURCE['我的笔记'] && relationKind(row) === RELATION_KIND.shopping);
}

/**
 * The reasons the page would not let this row be selected, as far as the row and the account's whitelists decide them (module 59653 `Nw` with the picker's own labels):
 *   status in the page's table → its label                       (always)
 *   disable 1 → 笔记违规                                          (only when the account is on the note_disable_white_list)
 *   a 蒲公英 shop component on the note → 已在蒲公英绑定店铺组件       (goods flows)
 *   a 买手笔记 whose product is invalid → 商品异常                  (goods flows; the page exempts MCN accounts, which this does not know: it refuses, never lets through)
 * Each reason is { rule, label, tooltip }; tooltip words are the page's. An empty list means nothing in the row stops it — not that the platform accepts it.
 */
export function blockReasons(row, { goods = true, useApiNoteDisable = false } = {}) {
    const out = [];
    const s = row.status === null ? undefined : NOTE_STATUS_BLOCK[row.status];
    if (s) out.push({ rule: 'status', code: row.status, label: s.label, tooltip: s.tooltip });
    if (useApiNoteDisable && row.disable === 1) out.push({ rule: 'disable', code: row.status, label: '笔记违规', tooltip: row.sensitive.disableReason });
    if (goods && row.cooperateState === true && row.cooperateComponentType === COMPONENT.shop) out.push({ rule: 'shop-component', code: null, label: '已在蒲公英绑定店铺组件', tooltip: null });
    if (goods && row.noteSourceType === NOTE_SOURCE['买手笔记'] && row.invalidItem === true) {
        out.push({ rule: 'invalid-item', code: null, label: '商品异常', tooltip: '该笔记关联的商品规格由于无库存、已下架、已删除或非本店铺商品等原因无法正常投放' });
    }
    return out;
}

/**
 * The relation rows the page keeps: the wrapper of note_relate_spu (module 82256 `CD`) answers `relateSpuInfos.filter(e => e.hasValidSku)`, so what a picker row's spuInfo holds is the
 * products with a valid SKU. A row that does not state hasValidSku is not one the page would keep.
 */
export function validRelations(relation) {
    return (relation ?? []).filter((r) => r.hasValidSku === true);
}

/** Is this note related to the SPU — by a relation row with a valid SKU, as the page's spuInfo holds it? */
export function relatesTo(relation, spuId) {
    return validRelations(relation).some((r) => r.spuId === spuId);
}

/**
 * The page's rule for a note bound to a product (module 67598 getCheckboxProps): a 买手笔记, or a 我的笔记 that is a 购物笔记, whose related products (valid ones, as spuInfo holds them)
 * do not include this one is 「已绑定其他商品」. A note with no such relation row at all is not blocked here — the page lets it through (spuInfo stays unset) — and is left to the
 * platform's batch-check; the caller says so.
 */
export function boundElsewhere(row, spuId, relation) {
    if (!pageAsksRelation(row)) return null;
    const valid = validRelations(relation);
    if (valid.length === 0) return null;
    return valid.some((r) => r.spuId === spuId) ? null : `${row.noteSourceType === NOTE_SOURCE['买手笔记'] ? '笔记' : '购物笔记'}已绑定其他商品，暂不支持选择`;
}

// ════════ the manual part of r2MaterialSetting, and its read-back ════════

/** Does the row lack a usable noteSourceType, so that the picker's own rule (`noteSourceType = noteSourceType || 我的笔记`, modules 67598 `eX` / `eZ`, 68193, 93884) supplies 1? */
export function sourceDefaulted(row) {
    return !row.noteSourceType;
}

/**
 * A manual note as the page puts it into noteSetting (module 98625 `Y`): noteRecType 非推荐笔记 (0); noteSourceType and noteType from the row. Every row that reaches a product through
 * the picker or the 「ID批量添加」 dialog first goes through `noteSourceType = noteSourceType || 我的笔记`: that rule builds the value that is sent, so it is applied here (and reported).
 * A row without noteType is not guessed at: the page would drop the key, the create body of this tool is not built on that.
 */
export function manualEntry(row) {
    if (row.noteType === null) throw changed(`note ${row.noteId}: the row states no noteType; the page would send it as absent — not guessed here`);
    return { noteId: row.noteId, noteSourceType: sourceDefaulted(row) ? NOTE_SOURCE['我的笔记'] : row.noteSourceType, noteRecType: NOTE_REC_TYPE['非推荐笔记'], noteType: row.noteType };
}

/**
 * r2MaterialSetting of a manual-only selection: goods → one entry per SPU in --spu-id order, its notes in --note-id order; live → [{noteSetting}].
 * `rowsById` maps noteId → readNoteRow result.
 */
export function manualMaterialSetting({ promote = 'goods', groups, rowsById }) {
    const entryOf = (id) => {
        const row = rowsById.get(id);
        if (!row) throw changed(`note ${id} has no row to build its entry from`);
        return manualEntry(row);
    };
    if (promote === 'live') return [{ noteSetting: groups[0].noteIds.map(entryOf) }];
    return groups.map((g) => ({ ecomBizSpuId: g.spuId, noteSetting: g.noteIds.map(entryOf) }));
}

const idList = (list) => (Array.isArray(list) ? sorted([...new Set(list.map((x) => String(x !== null && typeof x === 'object' ? x.noteId ?? x.id : x)))]) : undefined);

/** The manual note ids of a body's r2MaterialSetting (noteRecType 0), distinct and sorted. */
export function manualNoteIdsOf(setting) {
    if (!Array.isArray(setting)) return [];
    const ids = new Set();
    for (const e of setting) for (const n of e?.noteSetting ?? []) if (n?.noteRecType === NOTE_REC_TYPE['非推荐笔记']) ids.add(String(n.noteId));
    return sorted(ids);
}

/**
 * What r2/ad/detail can confirm of the manual notes: detailData.manualNoteIds, a list of note ids (module 98625 `J` hands it to batch_note as noteIdList, and reads
 * enableManualSelectNote as `manualNoteIds.length > 0`). It is the SET of manual notes of the campaign; which SPU a note went under, its noteSourceType and its noteType have no read-back
 * field, and the detail carries a single ecomBizSpuId — so the set is only comparable when one SPU (or a live room) was sent. Returns { requested, reason } — `requested` is {} when
 * nothing can be compared; `reason` replaces the generic r2MaterialSetting reason on the row.
 */
export function manualReadBack(body) {
    const ids = manualNoteIdsOf(body.r2MaterialSetting);
    if (ids.length === 0) return { requested: {}, reason: null };
    const spus = Array.isArray(body.ecomBizSpuIds) ? body.ecomBizSpuIds.length : 0;
    if (spus > 1) {
        return { requested: {}, reason: `${spus} SPUs were sent and r2/ad/detail describes one: the manual notes (detailData.manualNoteIds) cannot be compared with the notes of several products` };
    }
    return {
        requested: { manualNoteIds: ids },
        reason: 'the manual note ids are compared with detailData.manualNoteIds; which SPU each note went under, its noteSourceType and noteType, and any recommended entry have no read-back field',
    };
}

/** detailData → the observed manual note ids, or undefined when the detail does not state the field (unverified, never a match). */
export function seenManualNoteIds(detailData) {
    if (!isObject(detailData)) return undefined;
    return idList(detailData.manualNoteIds);
}

// ════════ the row a command shows ════════

/** The default (non-sensitive) view of a row: ids, types by name, the page's label, time, why the page would grey it out, and the relation when it was read. */
export function noteView(row, { relation = null, blocked = [] } = {}) {
    const sourceName = row.noteSourceType === null ? null : Object.entries(NOTE_SOURCE).find(([, v]) => v === row.noteSourceType)?.[0] ?? null;
    const contentName = row.noteType === null ? null : Object.entries(NOTE_CONTENT).find(([, v]) => v === row.noteType)?.[0] ?? null;
    const t = row.createTime;
    return {
        noteId: row.noteId,
        sourceType: row.noteSourceType,
        sourceName,
        contentType: row.noteType,
        contentName,
        kind: noteKindLabel(row),
        relationKind: relationKind(row),
        relationName: RELATION_NAMES[relationKind(row)],
        createTime: typeof t === 'number' ? { epochMs: t, beijing: beijingText(t) } : t ?? null,
        status: row.status,
        blocked: blocked.map((b) => ({ rule: b.rule, label: b.label })),
        selectable: blocked.length === 0,
        relation: relation === null ? { asked: false, spus: null } : { asked: true, spus: relation },
    };
}

/** 北京时间 text of an epoch-millisecond value (the page hands createTime to dayjs). */
export function beijingText(ms) {
    const d = new Date(ms + 8 * 3600 * 1000);       // NaN, Infinity and a time beyond the Date range all give an invalid date
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString().replace('T', ' ').slice(0, 19);
}

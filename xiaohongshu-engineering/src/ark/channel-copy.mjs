// 商品 · 导入渠道品 (the 商品管理 list's 渠道商品 tab → 导入渠道品): the request and the judgement around it. Pure — no browser, no network.
//
// The page (itemark chunk all/2604.4ef20db4.js, module 64534, component ImportChannelModal @23328; the button is in chunk all/4306.65f1bac8.js @31392, shown on the 渠道商品 tab unless
// the account is a supply seller) copies main items — or main SKUs — into NEW channel items. `transform: false`, so the keys on the wire are the camelCase of the code:
//
//   POST /api/edith/product/copy_channel_sku   {itemIds | skuIds: [≤ 30 ids of 24 letters or digits], isAsync: true, channel: 2}      (call @24960)
//        → {taskId}; the page then polls GET product/query_task_status?taskId= every 800 ms and reads result.extraJson {failCount, successCount, total, failUrl, failData}
//
// 导入维度: 商品维度导入 (type 0) sends itemIds — a copy of each item, "同原商品完全相同"; 规格维度导入 (type 1) sends skuIds — a copy of each SKU as a new item that has only that SKU.
// `isAsync: true` and `channel: 2` are constants of the page (what channel 2 means is not known). The textarea splits on newline, "," and "，"; the page refuses an id that is not
// 24 letters or digits and more than 30 ids. It checks nothing else: whether an id is a main item, a deleted one, or already has a channel copy is the platform's to answer
// (failData of the task) — and the request is NOT idempotent: a second send creates second copies (the page, with channelItemSyncGray, says the copies "自动同步全部信息").
//
// What this module adds before a send, from reads the page's own list makes: the ids must be main items / SKUs of the account (not deleted, not channel). The channel items an id
// already has are reported (a warning, not a refusal: more than one channel copy may be what the seller wants). The read-back is the channel list: a channel row names its main item
// in `orig_item_id` (read 2026-10-13 on the real channel list: a text of 24 characters on each row), so each requested id must have gained the expected number of NEW channel items.
//
// Never built: the other way to make a channel item, 「创建渠道品」 (a main-item picker that opens the create page).

import { XhsError, usageError } from '../errors.mjs';

export const COPY_APP = 'itemark';
export const COPY_PATH = 'edith:/product/copy_channel_sku';
/** The page's limits (the textarea's validator): 24 letters or digits per id, at most 30 ids. */
export const COPY_IDS_MAX = 30;
export const COPY_CHANNEL = 2;
const PAGE_ID = /^[0-9a-zA-Z]{24}$/;

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the 商品管理 page and compare. Nothing was sent.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// ════════ the request ════════

/** `--item-id` / `--sku-id` (exactly one of them) → { form: 'item' | 'sku', ids } — held to the page's validator, and to no id twice (the page does not look). */
export function readCopyIds({ itemIds, skuIds }) {
    const items = itemIds ?? [];
    const skus = skuIds ?? [];
    if ((items.length > 0) === (skus.length > 0)) throw usageError('give --item-id (copy items) or --sku-id (copy SKUs), not both and not neither');
    const form = items.length > 0 ? 'item' : 'sku';
    const ids = (form === 'item' ? items : skus).map((x) => String(x).trim()).filter(Boolean);
    if (ids.length === 0) throw usageError(`${form === 'item' ? '--item-id' : '--sku-id'} names no id`);
    if (ids.length > COPY_IDS_MAX) throw usageError(`${ids.length} ids: the page refuses more than ${COPY_IDS_MAX} (填写的${form === 'item' ? '商品' : '规格'}ID数量超过了30个)`);
    const bad = ids.filter((x) => !PAGE_ID.test(x));
    if (bad.length) throw usageError(`not an id the page accepts (24 letters or digits, 填写的${form === 'item' ? '商品' : '规格'}ID格式有误！): ${bad.slice(0, 3).map((x) => x.slice(0, 30)).join(', ')}`);
    if (new Set(ids).size !== ids.length) throw usageError('an id is given twice: a second copy of the same id would be a second channel item');
    return { form, ids };
}

/** The request body as the page builds it: the ids under `itemIds` or `skuIds` (one of them, not both), then isAsync and channel. */
export function copyBody({ form, ids }) {
    const body = {};
    body[form === 'item' ? 'itemIds' : 'skuIds'] = ids;
    body.isAsync = true;
    body.channel = COPY_CHANNEL;
    return body;
}

/** The write guard's shape check of the import: a problem text or null. */
export function channelCopyProblem(b) {
    const hasItems = 'itemIds' in b;
    const hasSkus = 'skuIds' in b;
    if (hasItems === hasSkus) return 'the body names itemIds (商品维度导入) or skuIds (规格维度导入), not both and not neither';
    const ids = hasItems ? b.itemIds : b.skuIds;
    if (!Array.isArray(ids) || ids.length === 0) return `${hasItems ? 'itemIds' : 'skuIds'} must be a non-empty list of ids`;
    if (ids.length > COPY_IDS_MAX) return `${ids.length} ids: the page refuses more than ${COPY_IDS_MAX}`;
    if (ids.some((x) => typeof x !== 'string' || !PAGE_ID.test(x))) return 'every id must be 24 letters or digits (填写的ID格式有误)';
    if (new Set(ids).size !== ids.length) return 'an id is listed twice';
    if (b.isAsync !== true) return 'isAsync must be true, as the page sends it';
    if (b.channel !== COPY_CHANNEL) return `channel must be ${COPY_CHANNEL}, as the page sends it`;
    return null;
}

// ════════ what is read before ════════

/**
 * The list rows (search_item_v2 filtered by item_ids) of the items to copy. Strict on the fields read; a row that was not asked for means the item_ids filter was ignored.
 * @returns {Map<string, {itemId, deleted, isChannel, frozen}>}
 */
export function readMainItems(rows, askedIds) {
    if (!Array.isArray(rows)) throw changed('the item list is not a list');
    const asked = new Set(askedIds);
    const out = new Map();
    rows.forEach((r, i) => {
        const label = `list row ${i + 1}`;
        if (!isObject(r) || typeof r.item_id !== 'string') throw changed(`${label} has no item_id`);
        if (!asked.has(r.item_id)) throw changed(`the list answered an item that was not asked for (${r.item_id.slice(0, 30)}); the item_ids filter was not applied`);
        for (const k of ['deleted', 'is_channel', 'item_freeze']) if (typeof r[k] !== 'boolean') throw changed(`${label} (item ${r.item_id}) has no boolean "${k}"`);
        if (out.has(r.item_id)) throw changed(`the list names item ${r.item_id} twice`);
        out.set(r.item_id, { itemId: r.item_id, deleted: r.deleted, isChannel: r.is_channel, frozen: r.item_freeze });
    });
    return out;
}

/** The stock list rows (a search by SKU id) of the SKUs to copy: Map(skuId → { skuId, itemId, deleted, isChannel, frozen }). Rows of other SKUs (a code can match them) are ignored. */
export function readMainSkus(rows, askedIds) {
    if (!Array.isArray(rows)) throw changed('the stock list is not a list');
    const asked = new Set(askedIds);
    const out = new Map();
    for (const r of rows) {
        if (!isObject(r) || typeof r.skuId !== 'string' || !asked.has(r.skuId)) continue;
        const label = `SKU ${r.skuId}`;
        if (typeof r.itemId !== 'string' || r.itemId === '') throw changed(`${label} has no itemId`);
        for (const k of ['deleted', 'isChannel', 'itemFreeze']) if (typeof r[k] !== 'boolean') throw changed(`${label} has no boolean "${k}"`);
        if (out.has(r.skuId)) throw changed(`the stock list names SKU ${r.skuId} twice`);
        out.set(r.skuId, { skuId: r.skuId, itemId: r.itemId, deleted: r.deleted, isChannel: r.isChannel, frozen: r.itemFreeze });
    }
    return out;
}

/** The channel list rows in the fields read: [{ itemId, orig (the main item's id, or null), deleted }]; each row must say it is a channel item. */
export function readChannelRows(rows) {
    if (!Array.isArray(rows)) throw changed('the channel item list is not a list');
    return rows.map((r, i) => {
        const label = `channel row ${i + 1}`;
        if (!isObject(r) || typeof r.item_id !== 'string' || r.item_id === '') throw changed(`${label} has no item_id`);
        if (typeof r.deleted !== 'boolean') throw changed(`${label} (item ${r.item_id}) has no boolean "deleted"`);
        // the list was asked for channel items: a row that says it is not one means the platform did not apply the filter, and the rows are not the channel items
        if (r.is_channel !== true) throw changed(`${label} (item ${r.item_id}) is not a channel item (is_channel is not true): the channel filter was not applied`);
        const orig = r.orig_item_id;
        if (orig !== undefined && orig !== null && typeof orig !== 'string') throw changed(`${label} (item ${r.item_id}): orig_item_id is not a text`);
        return { itemId: r.item_id, orig: typeof orig === 'string' && orig !== '' ? orig : null, deleted: r.deleted };
    });
}

/**
 * Before the send. `main` is the Map readMainItems / readMainSkus returned; `channel` the channel rows. Returns { conflict } (nothing is sent) or
 * { expected: {mainItemId: n}, mainIds, warnings, existing: {mainItemId: [channel item ids]} }.
 */
export function judgeCopy({ form, ids, main, channel }) {
    const missing = ids.filter((id) => !main.has(id));
    if (missing.length) {
        const what = form === 'item' ? 'item' : 'SKU';
        return {
            conflict: `${missing.length} of the ${what} ids ${missing.length === 1 ? 'is' : 'are'} not in the account's main ${what}s (${form === 'item' ? 'the 商品管理 list' : 'the common stock list'}): `
                + `${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''} — a wrong id, or a channel ${what}`,
        };
    }
    const rows = ids.map((id) => main.get(id));
    const idsWhere = (test) => ids.filter((id) => test(main.get(id)));       // the ids asked, not the rows' own: a SKU is named by its SKU id
    const deleted = idsWhere((r) => r.deleted);
    if (deleted.length) return { conflict: `deleted: ${deleted.slice(0, 5).join(', ')}${deleted.length > 5 ? ', …' : ''}: a deleted ${form === 'item' ? 'item' : 'SKU'} is not copied` };
    const channelRows = idsWhere((r) => r.isChannel);
    if (channelRows.length) return { conflict: `already channel ${form === 'item' ? 'items' : 'SKUs'} (the import copies main ones): ${channelRows.slice(0, 5).join(', ')}` };
    const expected = {};
    for (const r of rows) expected[r.itemId] = (expected[r.itemId] ?? 0) + 1;
    const sorted = Object.fromEntries(Object.entries(expected).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    const existing = {};
    for (const c of channel) {
        if (c.deleted || c.orig === null || !Object.hasOwn(sorted, c.orig)) continue;
        (existing[c.orig] ??= []).push(c.itemId);
    }
    const warnings = [];
    const have = Object.keys(existing);
    if (have.length) warnings.push(`${have.length} of the requested main item(s) already have a channel item (${have.slice(0, 5).join(', ')}${have.length > 5 ? ', …' : ''}): this makes another one for each, not a replacement`);
    const frozen = idsWhere((r) => r.frozen);
    if (frozen.length) warnings.push(`frozen (商品被禁售): ${frozen.slice(0, 5).join(', ')}: the page does not check this for the import, the platform answers`);
    warnings.push('NOT idempotent: sending the same import again creates the copies again; the page offers no delete for a channel item in this flow (a channel item is edited or taken off shelf in the list)');
    warnings.push('whether the account may import at all (the page hides the button for a supply seller) is the shell\'s own user information, which this tool does not read: the platform answers');
    return { expected: sorted, mainIds: Object.keys(sorted), warnings, existing };
}

// ════════ the read-back ════════

/** What the channel list must show after the task: each requested main item gained exactly the copies asked for. */
export const requestedCopies = (expected) => ({ newChannelItems: { ...expected } });

/**
 * The channel items that were not there before (by item id), grouped by the main item they name. `before` is the Set of the channel item ids before the send.
 * @returns {{ observed: {newChannelItems: object}, byMain: object, strays: {itemId, orig}[] }}
 */
export function observedCopies({ before, after, expected }) {
    const fresh = after.filter((c) => !before.has(c.itemId) && !c.deleted);
    const byMain = {};
    const strays = [];
    for (const c of fresh) {
        if (c.orig !== null && Object.hasOwn(expected, c.orig)) (byMain[c.orig] ??= []).push(c.itemId);
        else strays.push({ itemId: c.itemId, orig: c.orig });
    }
    const counts = {};
    for (const k of Object.keys(expected)) counts[k] = (byMain[k] ?? []).length;
    return { observed: { newChannelItems: counts }, byMain, strays };
}

// ════════ the task ════════

/** The task id of the answer's `data` ({taskId}); a missing one is the page's 「导入渠道商品失败，请稍后再试」 — reported, never invented. */
export function taskIdOf(data) {
    const v = isObject(data) ? data.taskId : undefined;
    if (typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v)) return v;
    if (Number.isSafeInteger(v) && v > 0) return String(v);
    return null;
}

/**
 * Follow the task with reads only (the page: every 800 ms, until FINISHED / TIMEOUT / EXCEPTION), at most `maxPolls` reads. `readStatus(taskId)` → the `data` of
 * query_task_status; `parse(data, { taskId })` is src/ark/task-history.mjs `readTaskStatus`. The page's status "DEFAULT" is a text and means "not started": polled again.
 * @returns {Promise<{ task: object|null, polls: number, settled: boolean }>}
 */
export async function followCopyTask({ readStatus, parse, taskId, sleep, maxPolls = 40, intervalMs = 800 }) {
    let task = null;
    for (let polls = 1; polls <= maxPolls; polls += 1) {
        const data = await readStatus(taskId);
        const raw = isObject(data) && isObject(data.task) ? data.task.status : undefined;
        if (raw !== 'DEFAULT') {
            task = parse(data, { taskId });
            if (task.final) return { task, polls, settled: true };
        }
        if (polls < maxPolls) await sleep(intervalMs);
    }
    return { task, polls: maxPolls, settled: false };
}

/**
 * What a followed task says: { refused, notes }. `refused` is the task's own "no" (timed out, failed, or every request failed) — runWritePlan reads the list back against it;
 * `notes` are the rest (some failed, still running, counts unreadable). Failure rows are shown by id and the platform's words only (never a name).
 */
export function copyTaskVerdict({ task, polls, settled }) {
    const notes = [];
    if (task === null || !settled || !task.final) {
        notes.push(`the task was still running after ${polls} read${polls === 1 ? '' : 's'}: what it did is not known yet; read it later with "xhs task-history --task-id <id>" and do not send the import again`);
        return { refused: null, notes };
    }
    const rows = task.failedRows.rows.map((r) => `${r.id ?? '?'}: ${r.message || '(no message)'}${r.errCode ? ` [${r.errCode}]` : ''}`);
    if (task.outcome === 'timeout') return { refused: 'the platform reported the task as timed out (批量操作超时)', notes };
    if (task.outcome === 'exception') return { refused: `the platform reported the task as failed${task.result?.msg ? `: ${task.result.msg}` : ''}`, notes };
    if (task.outcome === 'finished-unchecked') {
        notes.push('the task finished but its result carries no counts (extraJson): how many copies were made is only what the channel list shows');
    } else if (task.outcome === 'finished-with-failures') {
        const c = task.counts;
        const all = c !== null && c.total > 0 && c.failed === c.total;
        const text = `${c ? `${c.failed} of ${c.total} failed` : 'some failed'}${rows.length ? `: ${rows.join('；')}` : ''}${task.failedFile ? ' (the platform wrote a file of the failed rows; it is not downloaded)' : ''}`;
        if (all) return { refused: `the task finished and every request failed — ${text}`, notes };
        notes.push(`the task finished with failures — ${text}`);
    } else if (task.outcome === 'unknown') {
        notes.push(`the task is in a state this reading does not know (status ${task.status.code})`);
    }
    return { refused: null, notes };
}

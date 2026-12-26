// `channel-copy`: import main items — or main SKUs — as NEW channel items, the way the 商品管理 list's 渠道商品 tab → 「导入渠道品」 does (src/ark/channel-copy.mjs).
//
// Write, buyer-visible (a channel item is a listing a buyer can find and buy once it is on shelf) and NOT idempotent: sending the same import again creates the copies again. Preview
// unless --execute: the exact request, nothing read, nothing sent. With --execute: the ids must be main items / SKUs of the account (a wrong id, a deleted one, a channel one → STATE_CONFLICT,
// nothing sent); the channel items the ids already have are reported as a warning; then ONE copy_channel_sku (asynchronous: the answer is a task id), never retried; then the task is
// followed with reads only (query_task_status, as the page polls it) and the channel list is read again: each requested main item must have gained the copies asked for. A task that
// failed is FAILED with the platform's words; one that failed for some ids is ACCEPTED_UNVERIFIED and says which; one still running after the wait says so and is never sent again.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`). The task's finished answer has never been seen on this account (it has run no task
// of this kind), so it is read as the page code reads it (result.extraJson {total, successCount, failCount, failData, failUrl}); a different shape is SCHEMA_MISMATCH. A first real run
// needs a written agreement for ONE chosen item (it creates a channel item that cannot be deleted from this flow).

import { ITEM_PATHS, searchItemsBody } from '../ark/items.mjs';
import { STOCK_PATHS, assertStockRows, stockFilters, stockListBody } from '../ark/stock.mjs';
import { TASK_PATHS, readTaskStatus, statusQuery } from '../ark/task-history.mjs';
import {
    COPY_APP, COPY_IDS_MAX, COPY_PATH, copyBody, copyTaskVerdict, followCopyTask, judgeCopy, observedCopies, readChannelRows, readCopyIds, readMainItems, readMainSkus, requestedCopies, taskIdOf,
} from '../ark/channel-copy.mjs';
import { XhsError } from '../errors.mjs';
import { promptFailure } from '../ark/platform-prompt.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listField, listOption, readPages, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'item.channel.copy';

/** The page polls every 800 ms with no end; this wait ends: 75 reads (about a minute), then the task is reported as still running. */
const MAX_POLLS = 75;
const CHANNEL_PAGE_SIZE = 100;
const CHANNEL_MAX_PAGES = 50;

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'item-id': { type: 'list' }, 'sku-id': { type: 'list' }, execute: { type: 'boolean' } };

export const help = `xhs channel-copy — import main items (or SKUs) as new 渠道商品 (商品管理 → 渠道商品 → 导入渠道品; preview unless --execute)

  --item-id <id,id,…>   商品维度导入: a channel copy of each item (up to ${COPY_IDS_MAX}; ids of 24 letters or digits, "xhs items" lists them)
  --sku-id <id,id,…>    规格维度导入: a channel item for each SKU, with only that SKU (up to ${COPY_IDS_MAX}; "xhs stock" lists them). Exactly one of the two
  --execute             read the ids' rows and the channel list, send ONE copy_channel_sku, follow its task, read the channel list again
${WRITE_PAGE_HELP}
BUYER-VISIBLE and NOT idempotent: a channel item is a listing of its own (the page: 全部信息会与主商品自动同步; the main item's images, title, stock and shelf time are then edited on
the channel item), and the same import sent again makes the copies again. The page checks only the form of the ids (24 letters or digits) and their number (at most ${COPY_IDS_MAX}); here the ids
must in addition be main items of the account that are not deleted and not channel items (STATE_CONFLICT otherwise), and the channel items an id already has are listed as a warning —
another copy may be what you want. Whether the account may import at all (the page hides the button for a supply seller) is the platform's to answer. The import is a task: the answer is a task
id, read here with reads only; a copy that is still being made after about a minute is reported with its task id ("xhs task-history --task-id"), never sent again. There is no command here
that removes a channel item. Not run on the real platform yet.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

/** An items list answer's rows: the key is left out when the total is 0 (the platform omits an empty list), anything else without the list is a changed answer. */
export function itemRows(data, name) {
    if (data !== null && typeof data === 'object' && data.items === undefined && data.total === 0) return [];
    return listField(data, 'items', name);
}

async function readChannelList(read) {
    const r = await readPages({
        name: 'channel items', pageSize: CHANNEL_PAGE_SIZE, maxPages: CHANNEL_MAX_PAGES, rowKey: (row) => row?.item_id,
        readPage: async (pageNo) => {
            const data = (await read(ITEM_PATHS.list, { body: searchItemsBody({ tab: 'all', channel: true, pageNo, pageSize: CHANNEL_PAGE_SIZE }) })).data;
            return { list: itemRows(data, 'the channel item list'), total: data.total };
        },
    });
    if (!r.complete) {
        throw new XhsError('SCHEMA_MISMATCH', `the channel item list could not be read completely (${r.problems.join('; ') || r.stop}); the copies are not judged on part of a list`, { hint: 'Nothing was sent.' });
    }
    return readChannelRows(r.rows);
}

export async function run(opts, ctx) {
    const { form, ids } = readCopyIds({ itemIds: opts['item-id'] === undefined ? [] : listOption(opts['item-id']), skuIds: opts['sku-id'] === undefined ? [] : listOption(opts['sku-id']) });
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = { kind: 'channel-copy', id: null, request: req(site, COPY_PATH, { body: copyBody({ form, ids }) }), requested: {}, unverifiable: [] };
    const sleep = ctx.sleep ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: COPY_APP, targets: [target], settle: { attempts: 3, delayMs: 2000 },
        header: {
            object: 'channel-copy', form: form === 'item' ? '商品维度导入 (itemIds)' : '规格维度导入 (skuIds)', ids, count: ids.length,
            reach: 'buyer-visible: new channel items; NOT idempotent — the same import again makes the copies again; this tool has no command that removes a channel item',
        },
        announce: `${form === 'item' ? 'the items\' list rows' : 'the SKUs\' stock rows'} and the channel item list read, ONE copy_channel_sku (a task), the task followed with reads, the channel item list read again`,
        previewNote: 'nothing was read or sent; with --execute the ids are checked against the account\'s main items, ONE copy_channel_sku is sent (an asynchronous task) and the result is read from the task and the channel list',
        undo: () => null,
        recheck: (tg) => `${tg.taskId ? `xhs task-history --task-id ${tg.taskId}   (the task) and ` : ''}xhs items --channel   (the channel items as the platform has them now) — read before sending anything again: the import is not idempotent`,
        hooks: ({ read }) => {
            let followed = null;      // the task is followed once; a settle re-read only reads the channel list again
            return {
                readBefore: async (tg) => {
                    let main;
                    if (form === 'item') {
                        const data = (await read(ITEM_PATHS.list, { body: searchItemsBody({ tab: 'all', itemIds: ids, pageSize: ids.length }) })).data;
                        main = readMainItems(itemRows(data, 'the item list'), ids);        // a row nobody asked for is a changed answer there (the item_ids filter was not applied)
                    } else {
                        const data = (await read(STOCK_PATHS.list, { body: stockListBody(stockFilters({ code: ids }), { page: 1, pageSize: Math.max(20, ids.length) }) })).data;
                        main = readMainSkus(assertStockRows(listField(data, 'skus', 'the stock list'), 'common'), ids);
                    }
                    // the ids first: a wrong, deleted or channel id ends it here, and the channel list (the longer read) is not asked for
                    const early = judgeCopy({ form, ids, main, channel: [] });
                    if (early.conflict) return { judged: early };
                    const channel = await readChannelList(read);
                    const judged = judgeCopy({ form, ids, main, channel });
                    if (judged.expected) tg.requested = requestedCopies(judged.expected);
                    return { main, channelBefore: new Set(channel.map((c) => c.itemId)), channelCount: channel.length, judged };
                },
                conflict: (tg, before) => before.judged.conflict ?? null,
                failure: (tg, answer) => promptFailure(answer),
                readAfter: async (tg, answer, before) => {
                    const notes = [];
                    let refused = null;
                    const taskId = taskIdOf(answer.data);
                    tg.taskId = taskId;
                    if (taskId === null) {
                        notes.push('the answer carries no task id (the page then says 导入渠道商品失败，请稍后再试): the task cannot be followed, the channel list below is the only evidence');
                    } else if (followed === null) {
                        try {
                            const f = await followCopyTask({
                                readStatus: async (id) => (await read(TASK_PATHS.status, { query: statusQuery(id) })).data, parse: readTaskStatus, taskId, sleep, maxPolls: MAX_POLLS,
                            });
                            followed = { ...f, verdict: copyTaskVerdict(f) };
                        } catch (e) {
                            // the platform's own words or a changed answer are a missing piece of evidence; a login, risk control or send failure still ends the run
                            if (e?.code !== 'PLATFORM_ERROR' && e?.code !== 'SCHEMA_MISMATCH') throw e;
                            followed = { task: null, verdict: { refused: null, notes: [`the task's status could not be read (${e.message}): the channel list below is the evidence`] } };
                        }
                    }
                    if (followed) {
                        refused = followed.verdict.refused;
                        notes.push(...followed.verdict.notes);
                    }
                    const channel = await readChannelList(read);
                    const { observed, byMain, strays } = observedCopies({ before: before.channelBefore, after: channel, expected: before.judged.expected });
                    return {
                        id: taskId ?? null, observed, notes, ...(refused ? { refused } : {}), byMain, strays,
                        info: {
                            taskId,
                            task: followed?.task ? { status: followed.task.status.name, outcome: followed.task.outcome, counts: followed.task.counts, reads: followed.polls } : null,
                            newChannelItems: byMain,
                        },
                    };
                },
                sideEffects: (tg, before, after) => after.strays.map((s) => `a new channel item ${s.itemId} appeared that none of the requested ids names${s.orig ? ` (it copies ${s.orig})` : ''}`),
                report: (tg, before, after) => ({
                    requested: before.judged.expected, created: Object.fromEntries(Object.entries(after.byMain).map(([k, v]) => [k, v.length])),
                    channelItemsBefore: before.channelCount, warnings: before.judged.warnings, alreadyHadChannelItems: before.judged.existing,
                }),
            };
        },
    });
}

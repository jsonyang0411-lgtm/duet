// `channel-item`: create one 渠道商品 from a main item with a changed 商品标题 / 导购短标题 / 售价, change those three on an existing channel item, or delete one (src/ark/channel-item.mjs).
//
// Write, buyer-visible (a channel item is a listing a buyer can reach in the channels the seller names once it is audited and on shelf) and NOT idempotent: the same create twice makes two
// channel items. Preview unless --execute (nothing read, nothing sent); --read-current reads (read only) and says what --execute would send. With --execute the main item's publish_render
// is read, the page's own gates run on it (the page's words), the form is built as the page builds it — checked against the page's REAL bodies, key for key — with only the three
// fields changed and their channelItemCustomFields tokens added, ONE request is sent and never retried, the task is followed with reads, and the new item is read back from its own
// render: title, short title, tokens, origin item, SKUs by main SKU and each price.
//
// Images, stock and 库存模式 are never touched: they are the main item's (共享库存; the stock cells are the page's disabled ones). The shelf choice is the page's 开售时间: by default what the
// main item's SKUs all have (审核通过后立即上架开售 for an item on sale; SKUs that differ are refused until --shelf says which); --shelf off sends 不设置，手工上架开售. The page says the audit takes about 30 minutes; 1–2 minutes were seen (2026-10-19, VALIDATION F64 / F66), and an item sent with 审核通过后立即上架开售 puts itself on shelf when the audit passes.
//
// What the read-back can and cannot say: the title, short title, tokens, SKUs, prices, shelf state, the counts of images and the stock mode are compared with what was sent. A create copies the
// rest of the form from the main item (reported by comparing the two renders, not judged: the platform may store a copy differently); an edit sends the rest back as it read it, and the
// digest of those parts must read back unchanged. The page's constants (source, size-table types, …) are not shown by the render, so they are listed as not verifiable and the row is at
// best ACCEPTED_UNVERIFIED — the same stance as trial-create.
//
// Transport: the page's only. itemark is an XYS app: an unsigned direct send is refused by the platform (tested: code -1, nothing created) and a browser-computed x3 sent from this process
// drew HTTP 461 (risk control) — neither is built. Run on the real platform once, 2026-10-19 (docs/VALIDATION.md F64, the registry's `live`): one create (--shelf off), two price edits and the delete
// of that one test item, and again (W43, F66) a title-only create, a short-title and a title edit, a three-SKU main item and --shelf on, every one with its delete, under written
// agreements; a text edit starts a re-audit of about a minute and a half, a price edit does not.

import { usageError } from '../errors.mjs';
import {
    CHANNEL_APP, CHANNEL_PATHS, CHANNEL_WRITES, buildCreateBody, buildEditBody, checkChannelItem, checkShortTitle, checkTitle, editGates, fenToYuan, fieldOffers, followItemTask, formDigest, formDiff, itemTaskVerdict,
    isId, observedItem, pageGates, parsePriceSpecs, priceLimits, priceLocked, requestedItem, shelfOf, shortTitleRule, taskIdOf, titleRule, unsupportedShapes,
} from '../ark/channel-item.mjs';
import { CHECK_STATUS } from '../ark/item-write.mjs';
import { promptFailure } from '../ark/platform-prompt.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req, shellQuote } from './named.mjs';
import { AUDIT_LABEL, childrenOf, deleteLimitProblem, readChannelList, readListRow, readRenderOf, requireRenderTransport } from './channel-item-reads.mjs';
import * as itemDelete from './item-delete.mjs';
import { runReadCurrent } from './item-maintain-read.mjs';
import { runWriteCommand } from './write-run.mjs';
import { isStop } from '../write-plan.mjs';

/** The registered writes this command is (src/write-guard.mjs); a delete is item-delete's item.sku.delete (see below). */
export const WRITE_IDS = Object.freeze([CHANNEL_WRITES.create, CHANNEL_WRITES.update]);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, action: { type: 'string', once: true }, 'main-item': { type: 'string', once: true }, 'item-id': { type: 'string', once: true }, title: { type: 'string' }, 'short-title': { type: 'string' },
    'sku-price': { type: 'list' }, shelf: { type: 'string' }, 'read-current': { type: 'boolean' }, execute: { type: 'boolean' }, 'sku-id': { type: 'list' },
};

export const help = `xhs channel-item — 渠道商品: create one from a main item, change its 商品标题 / 导购短标题 / 售价, or delete it (preview unless --execute)

  --action <a>          create | update | delete (required)
  create                --main-item <id> [--title <t>] [--short-title <t>] [--sku-price <mainSkuId>:<元>,…] [--shelf on|off]
  update                --item-id <channelItemId> [--title <t>] [--short-title <t>] [--sku-price <skuId>:<元>,…]   (the channel item's own SKU id, or the main SKU's)
  delete                --item-id <channelItemId> — item-delete --channel (IRREVERSIBLE; the same registered write and read-back)
  --title <t>           商品标题 (the platform adds the brand in front): the page's rule from the render — 16 to 60 weighted characters by default, a Chinese character counts 2
  --short-title <t>     导购短标题: the render's rule (12 to 24 weighted characters here); never empty
  --sku-price <id:元>   售价 of a SKU in 元 with at most two decimals, within the render's limits; 市场价 is not touched (the items checked have none)
  --shelf on|off        开售时间: on = 审核通过后立即上架开售, off = 不设置，手工上架开售; default what all the main item's SKUs have (SKUs that differ: say which)
  --read-current        preview only: read the render (read only) and say what --execute would send
  --execute             read the render and the channel items, send ONE request, follow its task, read the item back
${WRITE_PAGE_HELP}
What is sent is the page's own form for this main item — images, descriptions, properties, specs, stock, 共享库存 — with channelItemCustomFields listing what was changed: a field that is not in it keeps
following the main item on the platform. A main item this tool has no real page body for (a brand, a video, a size table, a market price, several warehouses, 现货+预售, qualifications, any field the
checked renders never carried…) is refused with the reason and nothing is sent; so is the EDIT of a channel item whose customised fields include any this tool does not carry (images, video, delivery time, ERP code…): the server learns of a
恢复同步 from a token that is missing in the form sent back, so sending it back would hand those fields to the main item. The page's gates are applied in its words (frozen shop, audit in progress, the channel limit "主商品的渠道商品数量已达上限…").
A create is NOT idempotent (no key is sent): an unknown outcome is read back from the channel list — which lags about a minute behind a write, so an empty answer soon after a send is not "nothing was
made" — and never sent again. The page transport only: the platform refuses an unsigned send of this app's writes and a browser-computed signature sent from this process was answered with HTTP 461.
A create or an edit reads publish_render first, which only the page's signature gets, so --transport http is refused for them before anything is asked (the acceptance-run gate of the write registry is
not reached); a delete passes that gate with --http-acceptance but goes unsigned, and the platform refused every unsigned write of this app when it was tried (2026-10-19). Run on the real platform (2026-10-19, VALIDATION F64 and F66): creates with --shelf off and
--shelf on, price edits, a title and a short-title edit, a three-SKU main item, and the delete of each test item. A title or short-title edit starts a re-audit (about a minute and a half) and an edit is
not sent while the item is in audit; a price edit does not start one.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (a STATE_CONFLICT — the page's own refusal, found before sending — and a request the registry refuses are rows with outcome FAILED / STATE_CONFLICT: read the row), 2 a usage error (nothing was read), 77 login.
`;

const ACTIONS = ['create', 'update', 'delete'];

/** What the sent form holds that the render does not show back (the page's constants), and what a create copies from the main item. */
const FORM_CONSTANTS = Object.freeze({
    field: 'form constants',
    reason: 'source, nutritionFacts, qualifications, the size-table types, recommendBrandId, isGeneralSettings, mainSpecEnable / mainSpecId, enableMultiWarehouse, ipq, rowNumber, barcodeAutoGenerated, the variants\' attributeType and the stock cells are sent as the page sends them; the render does not show them back',
});
// An edit sends the shared stock back as it read it (stockChange 0); the read-back compares no stock
const RESENT_STOCK = Object.freeze({
    field: 'resent stock',
    reason: 'the edit sends the shared stock back as it was read (stockChange 0) and the read-back compares no stock: whether the platform kept the main item\'s stock or took the number sent is not verified (a stock that moved between the read and the send would be overwritten if it took it)',
});
const COPIED_FORM = Object.freeze({
    field: 'copied form',
    reason: 'images, descriptions, properties, variants, fulfilment ids and SKU codes are copied from the main item; the new item\'s render is compared with the main item\'s and reported in readBack.info.copied, not judged (the platform may store a copy differently)',
});

const textOption = (opts, name) => {
    if (opts[name] === undefined) return undefined;
    const v = String(opts[name]);
    if (v.trim() === '') throw usageError(`--${name} needs a text`);
    return v;
};

/** The adjustments of one run, held to the render's rules (the page's words). */
function adjustments(opts, render, wantPrices) {
    const out = {};
    const title = textOption(opts, 'title');
    const short = textOption(opts, 'short-title');
    // the page does not offer every field to every shop: what it withholds is not sent (page code, spec §5)
    const offers = fieldOffers(render);
    if (short !== undefined && offers.shortTitle) throw usageError(offers.shortTitle);
    if (wantPrices.length && offers.price) throw usageError(offers.price);
    if (title !== undefined) out.title = checkTitle(title, titleRule(render));
    if (short !== undefined) out.shortTitle = checkShortTitle(short, shortTitleRule(render));
    if (wantPrices.length) out.prices = parsePriceSpecs(opts['sku-price'], priceLimits(render));
    return out;
}

/** A usage error raised inside a read (a value the render's rules refuse) becomes a conflict row: the platform's data decided it, nothing is sent. */
const asConflict = (fn) => {
    try { return { value: fn() }; } catch (e) {
        if (e?.code === 'USAGE') return { conflict: e.message };
        throw e;
    }
};

function describeSkus(read, prices) {
    return read.skus.map((s) => ({
        skuId: s.skuId, ...(s.origSkuId ? { mainSkuId: s.origSkuId } : {}), price: fenToYuan(s.price), available: s.available, stock: s.stock,
        ...(prices.has(s.skuId) || prices.has(s.origSkuId) ? { newPrice: fenToYuan(prices.get(s.skuId) ?? prices.get(s.origSkuId)) } : {}),
    }));
}

const ruleView = (r) => ({ min: r.min, max: r.max, weighted: true });
const limitsView = (l) => ({ minYuan: fenToYuan(l.min), maxYuan: fenToYuan(l.max) });

/** Follow the task of a send once (a settle re-read only reads the item again). */
function taskFollower(read, ctx, { create }) {
    const sleep = ctx.sleep ?? ((ms) => new Promise((resolve) => { setTimeout(resolve, ms); }));
    let followed;
    return async (answer, tg) => {
        if (followed !== undefined) return followed;
        const taskId = taskIdOf(answer.data);
        tg.taskId = taskId;
        if (taskId === null) {
            followed = { verdict: itemTaskVerdict(null, { create }), info: { taskId: null } };
            return followed;
        }
        try {
            const f = await followItemTask({ readStatus: async (id) => (await read(CHANNEL_PATHS.task, { query: { taskId: id } })).data, taskId, sleep });
            followed = { verdict: itemTaskVerdict(f, { create }), info: { taskId, task: f.task ? { status: f.task.statusName, reads: f.polls } : null } };
        } catch (e) {
            if (e?.code !== 'PLATFORM_ERROR' && e?.code !== 'SCHEMA_MISMATCH') throw e;
            followed = { verdict: { refused: null, notes: [`the task's status could not be read (${e.message}): the item below is the evidence`], itemId: null }, info: { taskId } };
        }
        return followed;
    };
}

/** The channel item list is an index: it lags about a minute behind a write (seen on every real create of 2026-10-19), so an empty or short answer soon after a send proves nothing. */
const LIST_LAG = 'the list lags about a minute behind a write: an empty or short answer soon after a send does not prove the item was not made — read again before sending anything';

/** An edit during an audit was not tried (the first audit shows as audit records in the render and is refused there; a re-audit started by an earlier text change does not show there). */
const IN_AUDIT = 'the item is being audited (审核中): an edit during an audit was not tried, so it is not sent — a change of text starts one (about a minute and a half on 2026-10-19). Send it once the item reads 通过';

/** The platform's answer for an item that does not exist (publish_render: code 60101 商品不存在, seen on every deleted item). */
const itemNotFound = (e) => /60101|商品不存在/.test(String(e?.message ?? ''));

function planCreate(opts, ctx, site) {
    const mainItemId = String(opts['main-item'] ?? '').trim();
    if (!isId(mainItemId)) throw usageError('--main-item is the main item\'s id of 24 letters or digits ("xhs items" lists them)');
    const title = textOption(opts, 'title');
    const shortTitle = textOption(opts, 'short-title');
    const wantPrices = opts['sku-price'] === undefined ? [] : parsePriceSpecs(opts['sku-price'], null);
    const shelf = opts.shelf;
    if (shelf !== undefined && shelf !== 'on' && shelf !== 'off') throw usageError('--shelf is on or off');
    const priceMap = new Map(wantPrices.map((p) => [p.skuId, p.fen]));
    // the preview: nothing is read, so the form cannot be built; the body shows null for it and the guard would refuse it
    const target = {
        kind: 'channel-item', id: null, request: req(site, CHANNEL_PATHS.create, { body: { itemData: null, options: { asyncExec: true, withChild: true, retrieveResult: true }, publishMode: 1 } }),
        requested: {}, unverifiable: [],
    };
    return {
        target,
        header: {
            object: 'channel-item', action: 'create', mainItemId,
            adjust: { ...(title !== undefined ? { title } : {}), ...(shortTitle !== undefined ? { shortTitle } : {}), ...(wantPrices.length ? { skuPrices: wantPrices.map((p) => ({ mainSkuId: p.skuId, yuan: fenToYuan(p.fen) })) } : {}), shelf: shelf ?? 'as the main item' },
            untouched: '图片、描述、属性、规格、库存与库存模式（共享库存）都是主商品的；市场价、条形码、商家编码不动',
            reach: 'buyer-visible once audited (the page says about 30 minutes; 1–2 minutes were seen) and on shelf; NOT idempotent — the same create twice makes two channel items',
        },
        announce: 'the main item\'s render and the channel item list read, ONE batch_create_item (a task), the task followed with reads, the new item\'s render read',
        previewNote: 'nothing was read or sent; the form is built from the main item\'s render, so the body above shows null for it. --read-current reads (read only) and says what --execute would send; --execute sends ONE request',
        undo: (tg, after) => (after?.id ? `xhs channel-item --action delete --item-id ${after.id} --execute   (IRREVERSIBLE: there is no restore; the item is deleted)` : null),
        recheck: () => `xhs channel-items --main-item ${mainItemId}   (the main item's channel items as the platform has them now; the list lags about a minute behind a write, so an empty answer soon after a send does not prove nothing was made) — read before sending anything again: a second create makes a second item`,
        settle: { attempts: 3, delayMs: 2000 },
        readCurrent: async (read) => {
            const { render, read: main } = await readRenderOf(read, mainItemId, { create: true });
            const blocked = pageGates(render, mainItemId);
            const unsupported = unsupportedShapes(render);
            const limit = await deleteLimitProblem(read, main.skus.length);
            if (limit) unsupported.push(limit);
            const children = childrenOf(await readChannelList(read), mainItemId);
            const adj = asConflict(() => adjustments(opts, render, wantPrices));
            const base = { blocked, unsupported, channelItemsOfThisMainItem: children.length, rules: { title: ruleView(titleRule(render)), shortTitle: ruleView(shortTitleRule(render)), price: limitsView(priceLimits(render)) }, skus: describeSkus(main, priceMap) };
            if (adj.conflict) return { ...base, adjustmentProblem: adj.conflict };
            if (blocked.length || unsupported.length) return base;
            const made = asConflict(() => buildCreateBody(render, mainItemId, { ...adj.value, ...(shelf ? { shelf } : {}) }));
            if (made.conflict) return { ...base, adjustmentProblem: made.conflict };
            const built = made.value;
            const d = built.body.itemData[0];
            return { ...base, wouldSend: { title: d.name, shortTitle: d.itemShortTitle ?? null, customFields: built.customFields, available: built.available, skuCount: d.skuData.length, bodyChars: JSON.stringify(built.body).length } };
        },
        hooks: ({ read }) => {
            const follow = taskFollower(read, ctx, { create: true });
            return {
                readBefore: async (tg) => {
                    const { render, read: main } = await readRenderOf(read, mainItemId, { create: true });
                    const blocked = pageGates(render, mainItemId);
                    if (blocked.length) return { conflict: `the page would refuse: ${blocked.join('；')}` };
                    const unsupported = unsupportedShapes(render);
                    if (unsupported.length) return { conflict: `this tool does not build that item (no real page body was checked for it): ${unsupported.join('; ')}` };
                    const limit = await deleteLimitProblem(read, main.skus.length);
                    if (limit) return { conflict: limit };
                    const adj = asConflict(() => adjustments(opts, render, wantPrices));
                    if (adj.conflict) return { conflict: adj.conflict };
                    const children = childrenOf(await readChannelList(read), mainItemId).map((c) => c.itemId);
                    const made = asConflict(() => buildCreateBody(render, mainItemId, { ...adj.value, ...(shelf ? { shelf } : {}) }));
                    if (made.conflict) return { conflict: made.conflict };
                    const built = made.value;
                    const data = built.body.itemData[0];
                    tg.request = req(site, CHANNEL_PATHS.create, { body: built.body });
                    tg.requested = requestedItem({
                        origItemId: mainItemId, title: data.name, shortTitle: data.itemShortTitle ?? null, customFields: built.customFields,
                        prices: Object.fromEntries(data.skuData.map((s) => [s.origSkuId, s.price.price])), skuKeys: data.skuData.map((s) => s.origSkuId), available: built.available,
                        imageCount: main.imageCount, descriptionImageCount: main.descriptionImageCount, stockType: data.stockType,
                    });
                    tg.unverifiable = [FORM_CONSTANTS, COPIED_FORM];
                    return {
                        main, children, built, warnings: children.length ? [`the main item already has ${children.length} channel item(s): this makes another one`] : [],
                        summary: { title: data.name, shortTitle: data.itemShortTitle ?? null, customFields: built.customFields, available: built.available, skus: describeSkus(main, priceMap) },
                    };
                },
                atDesired: () => false,
                conflict: (tg, before) => before.conflict ?? null,
                // a platform "no" (or a timeout code) on a create does not say nothing was made: even a FAILED row names the way to look before anything is sent again
                failure: (tg, answer) => ({ ...promptFailure(answer), recheck: `xhs channel-items --main-item ${mainItemId}   (the main item's channel items as the platform has them now) — read before sending anything again: a second create makes a second item` }),
                readAfter: async (tg, answer, before) => {
                    // What is known so far stays on the row if a later read fails (write-plan: err.partial): the write WAS sent, so the id the task named, the notes and the task id must not be lost with the read.
                    const partial = { id: null, notes: [], info: { taskId: taskIdOf(answer.data) } };
                    try {
                        const { verdict, info } = await follow(answer, tg);
                        const notes = [...verdict.notes];
                        partial.notes = notes;
                        partial.info = info;
                        let itemId = verdict.itemId;
                        partial.id = itemId;
                        const list = await readChannelList(read);
                        const fresh = childrenOf(list, mainItemId).map((c) => c.itemId).filter((id) => !before.children.includes(id));
                        if (itemId === null) {
                            if (fresh.length === 1) { itemId = fresh[0]; partial.id = itemId; notes.push('the new item was found as the one new channel item of the main item'); } else if (fresh.length > 1) {
                                notes.push(`${fresh.length} new channel items of this main item appeared (${fresh.join(', ')}) and the task named none: the new one cannot be told from the others — each is a channel item that was made: delete the ones that are not wanted`);
                            }
                        } else if (!fresh.includes(itemId)) notes.push(`the item the task named is not (yet) among the main item's new channel items in the list (${LIST_LAG})`);
                        // nothing found: the platform's "no" (if it said one) stands — a row that says FAILED asks the operator to look, not to send again
                        if (itemId === null) {
                            if (fresh.length === 0) notes.push(`no new channel item of this main item is listed (yet): ${LIST_LAG}`);
                            return { id: null, observed: {}, notes, ...(verdict.refused ? { refused: verdict.refused } : {}), info };
                        }
                        const row = list.raw.find((r) => r.item_id === itemId);
                        const listed = Boolean(row);
                        let after;
                        try {
                            ({ read: after } = await readRenderOf(read, itemId));
                        } catch (e) {
                            // the render of an item that has just been made may not be there yet: that is a read-back that has to wait (settle reads again), not a failed run. A login or a risk stop still ends it.
                            if (e?.code !== 'SCHEMA_MISMATCH' && e?.code !== 'PLATFORM_ERROR') throw e;
                            if (verdict.refused && !listed && itemNotFound(e)) {
                                // the task refused and named an id, the list does not have it and the platform says there is no such item: the refusal stands
                                notes.push(`the task named ${itemId}, but the platform has no such item (${e.message})`);
                                return { id: null, observed: {}, notes, refused: verdict.refused, info };
                            }
                            if (verdict.refused) notes.push(`the platform reported a refusal (${verdict.refused}); ${listed ? 'the item the task named is listed, so it exists' : 'whether the item the task named exists is not known'}: it is not called a failure — the undo command deletes it if it is there`);
                            notes.push(`the new item's render could not be read yet (${e.message})`);
                            return { id: itemId, observed: {}, notes, info: { ...info, itemId, checkStatus: row?.check_status ?? null } };
                        }
                        // the item exists: whatever the task said, the object is there, and a row that says FAILED would withhold the way back (the undo) and the re-check — so the words are kept as a note
                        if (verdict.refused) notes.push(`the platform reported a refusal (${verdict.refused}), yet the item exists: it is read back below and is not called a failure — delete it with the undo command if it is not wanted`);
                        const differs = formDiff(before.main.form, after.form);
                        return {
                            id: itemId, observed: observedItem(after), notes,
                            info: {
                                ...info, itemId, ...(verdict.itemIds.length > 1 ? { itemIds: verdict.itemIds } : {}), checkStatus: row?.check_status ?? null, skus: after.skus.length, copied: { sameAsMain: differs.length === 0, ...(differs.length ? { differs } : {}) },
                                note: 'the platform audits a new channel item (the page says about 30 minutes; 1–2 minutes were seen on 2026-10-19): 审核中 until then; one made with 审核通过后立即上架开售 goes on shelf by itself when the audit passes',
                            },
                        };
                    } catch (e) {
                        if (e && typeof e === 'object' && e.partial === undefined) e.partial = { id: partial.id, notes: [...partial.notes], info: partial.info };
                        throw e;
                    }
                },
                report: (tg, before, after) => ({ ...before.summary, ...(before.warnings?.length ? { warnings: before.warnings } : {}), ...(after?.info ? { result: { itemId: after.info.itemId ?? null, checkStatus: after.info.checkStatus ?? null } } : {}) }),
            };
        },
    };
}

/** An edit names SKUs by the channel item's own id or by the main SKU's: both are mapped to the channel SKU. */
function resolvePrices(adjust, cur) {
    if (!adjust.prices) return adjust;
    const bySku = new Map(cur.skus.map((s) => [s.skuId, s.skuId]));
    for (const s of cur.skus) if (s.origSkuId) bySku.set(s.origSkuId, s.skuId);
    const named = new Map();
    const prices = adjust.prices.map((p) => {
        const skuId = bySku.get(p.skuId);
        if (!skuId) throw usageError(`--sku-price names ${p.skuId}, which is neither a SKU of this channel item nor the main SKU of one`);
        if (named.has(skuId)) throw usageError(`--sku-price names the SKU ${skuId} twice (${named.get(skuId)} and ${p.skuId}: the channel SKU's id and its main SKU's id are the same SKU)`);
        named.set(skuId, p.skuId);
        return { skuId, fen: p.fen };
    });
    // the page disables the price cell of a SKU that carries a price lock (lockFields): the lock is the platform's to lift, not this tool's to send past
    const locked = priceLocked(cur, prices.map((p) => p.skuId));
    if (locked.length) throw usageError(`the price of ${locked.join(', ')} is locked (the SKU's lockFields name a price lock): the page disables that price cell, so it is not changed`);
    return { ...adjust, prices };
}

function planUpdate(opts, ctx, site) {
    const itemId = String(opts['item-id'] ?? '').trim();
    if (!isId(itemId)) throw usageError('--item-id is the channel item\'s id of 24 letters or digits ("xhs channel-items" lists them)');
    const title = textOption(opts, 'title');
    const shortTitle = textOption(opts, 'short-title');
    const wantPrices = opts['sku-price'] === undefined ? [] : parsePriceSpecs(opts['sku-price'], null);
    if (title === undefined && shortTitle === undefined && wantPrices.length === 0) throw usageError('nothing to change: give --title, --short-title or --sku-price');
    if (opts.shelf !== undefined) throw usageError('--shelf belongs to --action create (an edit does not change the shelf choice)');
    const target = {
        kind: 'channel-item', id: itemId,
        request: req(site, CHANNEL_PATHS.update, { body: { itemData: null, itemOptions: { asyncExec: true, withChild: true, retrieveResult: true } } }), requested: {}, unverifiable: [],
    };
    const priceMap = new Map(wantPrices.map((p) => [p.skuId, p.fen]));
    const textWanted = title !== undefined || shortTitle !== undefined;
    return {
        target,
        header: {
            object: 'channel-item', action: 'update', itemId,
            change: { ...(title !== undefined ? { title } : {}), ...(shortTitle !== undefined ? { shortTitle } : {}), ...(wantPrices.length ? { skuPrices: wantPrices.map((p) => ({ skuId: p.skuId, yuan: fenToYuan(p.fen) })) } : {}) },
            untouched: '图片、描述、属性、规格、库存与库存模式不动；改过的字段进 channelItemCustomFields，之后不再随主商品自动同步（本工具不做「恢复同步」）',
            reach: 'buyer-visible: the title, short title and price of a listing',
        },
        announce: 'the channel item\'s render read, ONE batch_update_item (a task), the task followed with reads, the item\'s render read again',
        previewNote: 'nothing was read or sent; the whole form is re-sent by the page, so it is built from the item\'s render and the body above shows null for it. --read-current reads (read only) and says what --execute would send',
        undo: (tg, after, before) => {
            const old = before?.old;
            if (!old) return null;
            const parts = [`xhs channel-item --action update --item-id ${itemId}`];
            if (old.title !== undefined) parts.push(`--title ${shellQuote(old.title)}`);
            if (old.shortTitle) parts.push(`--short-title ${shellQuote(old.shortTitle)}`);
            if (old.prices.length) parts.push(`--sku-price ${old.prices.join(',')}`);
            const noShortTitle = old.shortTitleWasEmpty ? ' The item had no short title before and this tool cannot clear one: that is done on the page.' : '';
            if (parts.length === 1) return `nothing this tool can put back.${noShortTitle}`;
            return `${parts.join(' ')} --execute   (puts the values back; the fields stay "customised" — 恢复同步 is a page action this tool does not have.${noShortTitle})`;
        },
        recheck: () => `xhs channel-items --item-id ${itemId}   (the item as the platform has it now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        readCurrent: async (read) => {
            const { render, read: cur } = await readRenderOf(read, itemId);
            const gate = checkChannelItem(cur, itemId);
            const blocked = [...editGates(render), ...gate.blocked];
            const unsupported = [...gate.unsupported, ...unsupportedShapes(render)];
            const row = await readListRow(read, itemId, true);
            const audit = row !== null && Number.isInteger(row.check_status) ? { checkStatus: row.check_status, ...(AUDIT_LABEL[row.check_status] ? { auditStatus: AUDIT_LABEL[row.check_status] } : {}), buyable: typeof row.buyable === 'boolean' ? row.buyable : null } : null;
            if (audit?.checkStatus === CHECK_STATUS.auditing) blocked.push(IN_AUDIT);
            const adj = asConflict(() => adjustments(opts, render, wantPrices));
            const base = {
                blocked, unsupported, audit, current: { title: cur.title, shortTitle: cur.shortTitle, customFields: cur.customFields },
                rules: { title: ruleView(titleRule(render)), shortTitle: ruleView(shortTitleRule(render)), price: limitsView(priceLimits(render)) }, skus: describeSkus(cur, priceMap),
            };
            if (adj.conflict) return { ...base, adjustmentProblem: adj.conflict };
            if (blocked.length || unsupported.length) return base;
            const resolved = asConflict(() => resolvePrices(adj.value, cur));
            if (resolved.conflict) return { ...base, adjustmentProblem: resolved.conflict };
            const made = asConflict(() => buildEditBody(render, itemId, resolved.value));
            if (made.conflict) return { ...base, adjustmentProblem: made.conflict };
            const built = made.value;
            return { ...base, wouldSend: { changes: built.changes, customFields: built.customFields, nothingToChange: Object.keys(built.changes).length === 0, bodyChars: JSON.stringify(built.body).length } };
        },
        hooks: ({ read }) => {
            const follow = taskFollower(read, ctx, { create: false });
            return {
                readBefore: async (tg) => {
                    const { render, read: cur } = await readRenderOf(read, itemId);
                    const gate = checkChannelItem(cur, itemId);
                    const blocked = [...editGates(render), ...gate.blocked];
                    if (blocked.length) return { conflict: `the page would refuse: ${blocked.join('；')}` };
                    const unsupported = [...gate.unsupported, ...unsupportedShapes(render)];
                    if (unsupported.length) return { conflict: `this tool does not build that item (no real page body was checked for it): ${unsupported.join('; ')}` };
                    const adj = asConflict(() => adjustments(opts, render, wantPrices));
                    if (adj.conflict) return { conflict: adj.conflict };
                    const resolved = asConflict(() => resolvePrices(adj.value, cur));
                    if (resolved.conflict) return { conflict: resolved.conflict };
                    const made = asConflict(() => buildEditBody(render, itemId, resolved.value));
                    if (made.conflict) return { conflict: made.conflict };
                    const built = made.value;
                    const changedPrices = built.changes.prices ?? {};
                    const old = {
                        title: built.changes.title !== undefined ? cur.title : undefined,
                        shortTitle: built.changes.shortTitle !== undefined ? cur.shortTitle : undefined,
                        shortTitleWasEmpty: built.changes.shortTitle !== undefined && cur.shortTitle === null,
                        prices: Object.keys(changedPrices).map((skuId) => `${skuId}:${fenToYuan(changedPrices[skuId].from)}`),
                    };
                    if (Object.keys(built.changes).length === 0) return { atDesired: true, old, current: cur };
                    // where the audit is now: the list row (read only when something is to be sent, and decided here, before anything is)
                    const row = await readListRow(read, itemId, true);
                    if (row !== null && row.check_status === CHECK_STATUS.auditing) return { conflict: IN_AUDIT };
                    const warnings = [];
                    if (textWanted && row !== null && (row.buyable === true || (Number.isInteger(row.on_shelf_sku_count) && row.on_shelf_sku_count > 0))) warnings.push('the item is on shelf: a change of text starts a re-audit (about a minute and a half on 2026-10-19); whether it stays buyable meanwhile was not observed');
                    const data = built.body.itemData[0];
                    tg.request = req(site, CHANNEL_PATHS.update, { body: built.body });
                    // the whole intended state: what changes and, with it, what must stay (an unchanged price, the shelf, the counts, the rest of the form)
                    tg.requested = requestedItem({
                        origItemId: cur.origItemId, title: data.name, shortTitle: data.itemShortTitle ?? null, customFields: built.customFields,
                        prices: Object.fromEntries(data.skuData.map((s) => [s.origSkuId ?? s.skuId, s.price.price])), skuKeys: data.skuData.map((s) => s.origSkuId ?? s.skuId),
                        available: shelfOf(data.skuData.map((s) => s.available)), imageCount: cur.imageCount, descriptionImageCount: cur.descriptionImageCount, stockType: cur.stockType, form: formDigest(cur.form),
                    });
                    tg.unverifiable = [FORM_CONSTANTS, RESENT_STOCK];
                    return { old, current: cur, built, summary: { changes: built.changes, customFields: built.customFields, ...(warnings.length ? { warnings } : {}) } };
                },
                atDesired: (tg, before) => Boolean(before.atDesired),
                conflict: (tg, before) => before.conflict ?? null,
                failure: (tg, answer) => ({ ...promptFailure(answer), recheck: `xhs channel-items --item-id ${itemId}   (the item as the platform has it now) — read before sending anything again` }),
                readAfter: async (tg, answer, before) => {
                    // What is known so far stays on the row if a read fails (write-plan: err.partial): the edit WAS sent, and the way back needs only what was read before it.
                    const partial = { id: itemId, notes: [], info: { taskId: taskIdOf(answer.data) } };
                    try {
                        const { verdict, info } = await follow(answer, tg);
                        const notes = [...verdict.notes];
                        partial.notes = notes;
                        partial.info = info;
                        let after;
                        try {
                            ({ read: after } = await readRenderOf(read, itemId));
                        } catch (e) {
                            // the platform's own words or a changed answer: the item cannot be looked at, so what the edit did is not known — and neither is whether a refusal it reported was the whole truth. A login or a risk stop still ends it.
                            if (e?.code !== 'SCHEMA_MISMATCH' && e?.code !== 'PLATFORM_ERROR') throw e;
                            notes.push(`the item's render could not be read (${e.message}): whether the edit was applied is not known`);
                            if (verdict.refused) notes.push(`the platform reported a refusal (${verdict.refused}); with the item unreadable it is not known whether anything changed`);
                            return { id: itemId, observed: {}, notes, info };
                        }
                        const observed = observedItem(after);
                        // a refusal is a failure only if the item reads back as it was; if anything changed, the edit (or part of it) is in, and a row that says FAILED would withhold the undo and the re-check
                        const changed = JSON.stringify(observed) !== JSON.stringify(observedItem(before.current));
                        let refused;
                        if (verdict.refused) {
                            if (changed) notes.push(`the platform reported a refusal (${verdict.refused}), yet the item reads back changed: it is not called a failure — the undo command puts the values back`);
                            else refused = verdict.refused;
                        }
                        // the rest of the form was sent back as it was read: a part that reads back differently is named (the digest in the read-back only says that something differs)
                        const differs = formDiff(before.current.form, after.form);
                        // A change of text (title, short title) is audited again by the platform — about a minute and a half on 2026-10-19, VALIDATION F66 — and a change of price is not. The list row says where the
                        // audit is now; it is an auxiliary read: whatever it meets, the read-back above stands, and only a stop condition (a login, a risk check, a lost connection) ends the run — after the row is made.
                        const textChanged = changed && (before.built.changes.title !== undefined || before.built.changes.shortTitle !== undefined);
                        let audit = {};
                        let stop = null;
                        try {
                            const row = await readListRow(read, itemId, true);
                            if (row !== null && Number.isInteger(row.check_status)) audit = { checkStatus: row.check_status, ...(AUDIT_LABEL[row.check_status] ? { auditStatus: AUDIT_LABEL[row.check_status] } : {}) };
                        } catch (e) {
                            if (e?.code === 'SCHEMA_MISMATCH' || e?.code === 'PLATFORM_ERROR') notes.push(`the audit state could not be read (${e.message})`);
                            else if (isStop(e)) { stop = e; notes.push(`the audit state could not be read (${e.message}): the run stops here`); } else throw e;
                        }
                        if (textChanged) notes.push('a change of text (title, short title) is audited again by the platform: about a minute and a half on 2026-10-19, during which the item reads 审核中 — a change of price is not. The state above comes from the list, an index that lags behind a write, so it may still be the state from before the edit. A further edit is best sent once it reads 通过 (an edit during that audit is refused by this tool: it was not tried)');
                        return {
                            id: itemId, observed, notes, ...(refused ? { refused } : {}),
                            info: { ...info, skus: after.skus.length, ...(differs.length ? { formDiffers: differs } : {}), ...audit },
                            ...(stop ? { stop } : {}),
                        };
                    } catch (e) {
                        if (e && typeof e === 'object' && e.partial === undefined) e.partial = { id: partial.id, notes: [...partial.notes], info: partial.info };
                        throw e;
                    }
                },
                report: (tg, before) => before.summary ?? null,
            };
        },
    };
}

export async function run(opts, ctx) {
    const action = String(opts.action ?? '');
    if (!ACTIONS.includes(action)) throw usageError('--action must be create, update or delete');
    if (action === 'delete') {
        for (const name of ['main-item', 'title', 'short-title', 'sku-price', 'shelf', 'sku-id']) if (opts[name] !== undefined) throw usageError(`--${name} does not belong to --action delete (it takes --item-id)`);
        const itemId = String(opts['item-id'] ?? '').trim();
        if (!isId(itemId)) throw usageError('--item-id is the channel item\'s id of 24 letters or digits');
        return itemDelete.run({ ...opts, channel: true, 'item-id': itemId }, ctx);
    }
    if (action === 'create' && opts['item-id'] !== undefined) throw usageError('--item-id belongs to --action update and delete (a create takes --main-item)');
    if (action === 'update' && opts['main-item'] !== undefined) throw usageError('--main-item belongs to --action create (an update takes --item-id)');
    if (opts['sku-id'] !== undefined) throw usageError('--sku-id is not an option here: name SKUs in --sku-price <skuId>:<元>');
    if (opts['read-current'] && opts.execute) throw usageError('--read-current is for a preview (without --execute): --execute reads the render first anyway');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const plan = action === 'create' ? planCreate(opts, ctx, site) : planUpdate(opts, ctx, site);
    const write = action === 'create' ? CHANNEL_WRITES.create : CHANNEL_WRITES.update;
    let previewNote = plan.previewNote;
    const header = { ...plan.header };
    if (!opts.execute && opts['read-current']) {
        requireRenderTransport(opts, ctx, 'channel-item --read-current');
        header.current = await runReadCurrent(opts, ctx, plan.readCurrent, 'the item\'s publish_render and the channel item list');
        previewNote = 'the render was read (read only); nothing was sent — this is what --execute would send if the item is still as it was read';
    }
    if (opts.execute) requireRenderTransport(opts, ctx, 'channel-item --execute');
    return runWriteCommand(opts, ctx, {
        site, write, app: CHANNEL_APP, targets: [plan.target], header, announce: plan.announce, previewNote, undo: plan.undo, recheck: plan.recheck, settle: plan.settle, hooks: plan.hooks,
    });
}

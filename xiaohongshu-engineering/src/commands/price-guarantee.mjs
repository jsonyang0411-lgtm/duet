// `price-guarantee`: 买贵必赔 / 价优 (hubble) — enrol SKUs, exit them, turn the standing 自动报名 on or off, change one SKU's price to the platform's 价优达标价 (src/ark/price-guarantee.mjs);
// and `--action status`, the read-only look at what the page shows (nothing is sent).
//
// Writes, and all of them reach money: enrolling takes on the duty to compensate buyers for over-priced orders; 自动报名 is a STANDING authorisation (every day the platform registers
// every qualifying SKU); exiting does not undo the duty for past orders; the price change is a buyer-visible 满减 the seller pays for. Preview unless --execute: the exact request(s),
// nothing read, nothing sent. With --execute, before every send, what the page itself looks at is read (the registered list, the pre-activity qualification, the auto switch, the
// price list) and its rules decide: not qualified / already registered / not registered / not offered → STATE_CONFLICT or NO_CHANGE_NEEDED, nothing sent. One request per SKU, never
// retried, each read back. A read the platform cannot answer is a stop (FAILED, not sent), never a guess.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`). Read live 2026-10-13: every hubble read (src/ark/price-guarantee.mjs) except the SKU-level
// qualification (search_mgbp_pre_activity_skus answered HTTP 500 «规格校验异常» for two items — so --action enroll stops there today).

import { requireOption } from '../args.mjs';
import { XhsError, usageError } from '../errors.mjs';
import { assertId } from '../ark/marketing.mjs';
import {
    ACTIONS, HUBBLE_APP, HUBBLE_PATHS, MAX_SKUS, PRICE_GUARANTEE_UNITS, PRICE_LEVEL, SCENE, STATE_NAMES, alreadyEnrolled, autoObserved, autoRequested, autoSetBody, autoStatusBody, cancelBody, cancelObserved,
    cancelRequested, canInvitedBody, changePriceBody, changePriceObserved, changePriceRefusal, changePriceRequested, checkAction, checkSkuIds, enrollBody, enrollObserved, enrollRefusal,
    enrollRequested, fenToYuan, invitedListBody, judgeAuto, judgeCancel, judgeChangePrice, judgeEnroll, parseAutoStatus, parseCanInvited, parseInvitedList, parsePreSkus, parsePriceCompete,
    parseRegistered, preSkusBody, priceCompeteBody, registeredBody, yuanToFen,
} from '../ark/price-guarantee.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { withActivityReader } from './activity-registered.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req, requirePageTransport } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): enrol, the auto switch, exit, the price change. */
export const WRITE_IDS = Object.freeze(['hubble.sku.enroll', 'hubble.auto_submit.set', 'hubble.sku.cancel', 'hubble.price.change']);
const WRITE_OF = Object.freeze({ enroll: WRITE_IDS[0], 'auto-on': WRITE_IDS[1], 'auto-off': WRITE_IDS[1], cancel: WRITE_IDS[2], 'change-price': WRITE_IDS[3] });

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS,
    action: { type: 'string' }, 'sku-id': { type: 'list' }, 'item-id': { type: 'string' }, 'special-invitation': { type: 'boolean' }, price: { type: 'string' },
    view: { type: 'string' }, 'max-pages': { type: 'string' }, 'read-current': { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs price-guarantee — 买贵必赔 / 价优 (preview unless --execute; --action status only reads)

  --action <a>             ${ACTIONS.join(' | ')} (required)
      enroll               enrol SKUs (报名). One request per SKU, at most ${MAX_SKUS} SKUs a run. The page lets a SKU be picked only when its 报名资格 is 可报名: the SKUs of --item-id are read
                           (the page's own sub-request) and each must be 可报名 — or --special-invitation: the SKUs the platform invited (平台特邀 一键报名,免审直通)
      cancel               exit SKUs (退出活动报名). One request per SKU, at most ${MAX_SKUS}; the page has NO confirm for it
      auto-on | auto-off   the STANDING 自动报名 switch (every day the platform registers every qualifying SKU; off does not exit what was registered)
      change-price         change ONE SKU's price to the platform's 价优达标价 (shown to buyers as a 满减 the seller pays for); --price says which price you expect it to be
      status               read only: the auto switch, the registered SKUs, the price lists (差 / 中等), the invitation (nothing is sent)
  --sku-id <id,…>          the SKU id(s) (enroll / cancel / change-price: required; status: filters the lists)
  --item-id <id>           enroll: the item the SKUs belong to (required unless --special-invitation)
  --special-invitation     enroll through the 平台特邀 modal's one-click (submitSource 2): the SKUs must be in query_special_invitated_item_list
  --price <元>             change-price: the 价优达标价 you expect, 元 with at most 2 decimals — compared with the platform's finalTargetDiscountPriceCent (分) read just before; not sent
  --view <v>               status: all (default) | auto | registered | price | invited
  --max-pages <n>          status: pages of the registered list to read (default 3)
  --read-current           preview only: read what --execute would read (read only) and show what it would do; nothing is sent
  --execute                read, send ONE request per SKU (one for the switch), read each back
${WRITE_PAGE_HELP}  (--action status is a read: it also takes --transport http and --session-file <f>)
MONEY-risk: enrolling takes on the compensation duty for over-priced orders (the page's words); the price change is a buyer-visible 满减 and cannot be undone here (end that promotion
in 营销工具); 自动报名 is a standing authorisation. Prices: *Cent fields are 分, --price is 元. Not built: the item-row exit {itemIds}, the batch of the page (up to 2000), the 好价设置 long
task (promotion_change_price), the reward claim. Exit codes: 0 preview / status / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const given = (opts, k) => opts[k] !== undefined && opts[k] !== false;

/** The options → what is wanted. Every usage mistake is found here, before anything is read or sent. */
function readWant(opts) {
    const action = checkAction(opts.action);
    if (opts['read-current'] && opts.execute) throw usageError('--read-current is for a preview (without --execute): --execute reads first anyway');
    if (action === 'status') {
        const stray = ['item-id', 'special-invitation', 'price', 'read-current', 'execute'].filter((k) => given(opts, k));
        if (stray.length) throw usageError(`--${stray.join(', --')} do not go with --action status (it only reads)`);
        const views = ['all', 'auto', 'registered', 'price', 'invited'];
        const view = String(opts.view ?? 'all');
        if (!views.includes(view)) throw usageError(`--view must be ${views.join(' | ')}`);
        let maxPages = 3;
        if (opts['max-pages'] !== undefined) {
            if (!/^[1-9]\d{0,2}$/.test(String(opts['max-pages']))) throw usageError(`--max-pages must be a positive integer (got "${opts['max-pages']}")`);
            maxPages = Number(opts['max-pages']);
        }
        const skuIds = given(opts, 'sku-id') ? checkSkuIds(opts['sku-id']) : [];
        return { action, view, maxPages, skuIds };
    }
    if (given(opts, 'view') || given(opts, 'max-pages')) throw usageError('--view and --max-pages go with --action status');
    if (action === 'auto-on' || action === 'auto-off') {
        const stray = ['sku-id', 'item-id', 'special-invitation', 'price'].filter((k) => given(opts, k));
        if (stray.length) throw usageError(`--${stray.join(', --')} do not go with --action ${action}: the switch is the shop's, not a SKU's`);
        return { action, open: action === 'auto-on', write: WRITE_OF[action] };
    }
    if (action === 'change-price') {
        const stray = ['item-id', 'special-invitation'].filter((k) => given(opts, k));
        if (stray.length) throw usageError(`--${stray.join(', --')} do not go with --action change-price`);
        const skuIds = checkSkuIds(opts['sku-id'], { max: 1 });
        const priceFen = yuanToFen(requireOption(opts, 'price'));
        return { action, skuIds, priceFen, write: WRITE_OF[action] };
    }
    // enroll / cancel
    if (given(opts, 'price')) throw usageError('--price goes with --action change-price');
    const skuIds = checkSkuIds(opts['sku-id']);
    if (action === 'cancel') {
        const stray = ['item-id', 'special-invitation'].filter((k) => given(opts, k));
        if (stray.length) throw usageError(`--${stray.join(', --')} go with --action enroll`);
        return { action, skuIds, write: WRITE_OF[action] };
    }
    const special = given(opts, 'special-invitation');
    const itemId = given(opts, 'item-id') ? assertId(String(opts['item-id']).trim(), 'item-id') : undefined;
    if (special && itemId !== undefined) throw usageError('--item-id goes with a normal enrolment, not with --special-invitation (that one is read from the platform\'s invitation list)');
    if (!special && itemId === undefined) throw usageError('--item-id is required for enroll: the page reads a SKU\'s 报名资格 under its item (or give --special-invitation)');
    return { action, skuIds, special, itemId, write: WRITE_OF[action] };
}

// ── the reads (read(path, spec) is a guarded read signed as activityark) ──

const REGISTERED_PAGE = 20;
const REGISTERED_CAP = 5;

/** The registered row of one SKU (the page's list filtered by skuId), or null: the list is read by its own total (items read so far), up to a cap, and a row is believed only by its own skuId. */
async function readRegisteredSku(read, skuId) {
    const seen = [];
    let itemsRead = 0;
    let total = null;
    for (let page = 1; page <= REGISTERED_CAP; page += 1) {
        const r = parseRegistered((await read(HUBBLE_PATHS.registered, { body: registeredBody({ skuId, page, pageSize: REGISTERED_PAGE }) })).data);
        total = r.total;
        itemsRead += r.itemCount;
        seen.push(...r.skus);
        const hits = seen.filter((s) => s.skuId === skuId);
        if (hits.length > 1) throw new XhsError('SCHEMA_MISMATCH', `the registered list names SKU ${skuId} ${hits.length} times; one row per SKU is what the page lists`);
        if (hits.length === 1) return hits[0];
        if (r.itemCount === 0 || itemsRead >= total) return null;
    }
    throw new XhsError('SCHEMA_MISMATCH', `SKU ${skuId} was not found in the first ${itemsRead} items of ${total}: the list's SKU filter was not confirmed to apply, so "not registered" cannot be said`,
        { hint: 'Read the list with "xhs price-guarantee --action status". Nothing was sent.' });
}

const readAutoStatus = async (read) => parseAutoStatus((await read(HUBBLE_PATHS.autoStatus, { body: autoStatusBody() })).data);
const readCompete = async (read, level, keyword) => parsePriceCompete((await read(HUBBLE_PATHS.priceCompete, { body: priceCompeteBody({ level, keyword }) })).data);
const readPre = async (read, itemId, scene) => parsePreSkus((await read(HUBBLE_PATHS.preSkus, { body: preSkusBody({ itemId, scene }) })).data);

/** Memoise a read by key for one run (a SKU list of one item is asked once, whatever the number of SKUs). */
function memo() {
    const cache = new Map();
    return (key, fn) => {
        if (!cache.has(key)) cache.set(key, fn());
        return cache.get(key);
    };
}

// ── status (read only) ──

async function runStatus(opts, ctx, want) {
    return withActivityReader(opts, ctx, async (read, { site }) => {
        const out = { site: site.id, action: 'status', view: want.view, units: PRICE_GUARANTEE_UNITS };
        const all = want.view === 'all';
        if (all || want.view === 'auto') out.auto = await readAutoStatus(read);
        if (all || want.view === 'registered') {
            const skus = [];
            let total = null;
            let complete = false;
            let itemCount = 0;
            const filter = want.skuIds.length === 1 ? { skuId: want.skuIds[0] } : {};
            for (let page = 1; page <= want.maxPages; page += 1) {
                const r = parseRegistered((await read(HUBBLE_PATHS.registered, { body: registeredBody({ ...filter, page, pageSize: REGISTERED_PAGE }) })).data);
                total = r.total;
                itemCount += r.itemCount;
                skus.push(...r.skus);
                if (r.itemCount === 0 || itemCount >= total) { complete = true; break; }
            }
            const byState = {};
            for (const s of skus) byState[`${s.state} ${STATE_NAMES[s.state]}`] = (byState[`${s.state} ${STATE_NAMES[s.state]}`] ?? 0) + 1;
            const wanted = want.skuIds.length > 0 ? skus.filter((s) => want.skuIds.includes(s.skuId)) : skus;
            out.registered = { totalItems: total, itemsRead: itemCount, complete, skuCount: skus.length, byState, skus: wanted };
        }
        if (all || want.view === 'price') {
            const keyword = want.skuIds.length === 1 ? want.skuIds[0] : '';
            const poor = await readCompete(read, PRICE_LEVEL.POOR, keyword);
            const medium = await readCompete(read, PRICE_LEVEL.MEDIUM, keyword);
            const show = (l) => ({
                total: l.total, rowsRead: l.rows.length,
                rows: l.rows.filter((r) => want.skuIds.length === 0 || want.skuIds.includes(r.skuId)).map((r) => ({
                    skuId: r.skuId, itemId: r.itemId, currentPriceCent: r.currentPriceCent, currentDiscountPriceCent: r.currentDiscountPriceCent, finalTargetDiscountPriceCent: r.finalTargetDiscountPriceCent,
                    targetYuan: fenToYuan(r.finalTargetDiscountPriceCent), displayChangePrice: r.displayChangePrice,
                })),
            });
            out.priceLists = { poor: show(poor), medium: show(medium), note: 'row names, images and variant texts are not returned' };
        }
        if (all || want.view === 'invited') {
            const can = parseCanInvited((await read(HUBBLE_PATHS.canInvited, { body: canInvitedBody() })).data);
            const list = parseInvitedList((await read(HUBBLE_PATHS.invitedList, { body: invitedListBody() })).data);
            out.invited = { canSpecialInvitated: can, totalItems: list.totalItems, totalSkus: list.totalSkus, skuIds: list.skuIds };
        }
        return { result: out };
    });
}

// ── the writes ──

export async function run(opts, ctx) {
    const want = readWant(opts);
    if (want.action === 'status') return runStatus(opts, ctx, want);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const { action } = want;
    const cached = memo();

    // ── the targets: one per SKU (the switch is one) ──
    let targets;
    if (action === 'enroll') {
        targets = want.skuIds.map((skuId) => ({
            kind: 'sku-enroll', id: skuId, skuId, request: req(site, HUBBLE_PATHS.enroll, { body: enrollBody({ skuIds: [skuId], specialInvitation: want.special }) }), requested: enrollRequested(), unverifiable: [],
        }));
    } else if (action === 'cancel') {
        targets = want.skuIds.map((skuId) => ({ kind: 'sku-exit', id: skuId, skuId, request: req(site, HUBBLE_PATHS.cancel, { body: cancelBody([skuId]) }), requested: cancelRequested(), unverifiable: [] }));
    } else if (action === 'change-price') {
        // the platform's row decides the four *Cent fields: the preview names them as read at --execute
        const [skuId] = want.skuIds;
        targets = [{
            kind: 'sku-price', id: skuId, skuId, requested: changePriceRequested(), unverifiable: [],
            request: req(site, HUBBLE_PATHS.changePrice, { body: changePriceBody({ skuId, currentPriceCent: null, currentDiscountPriceCent: null, baseTargetDiscountPriceCent: null, finalTargetDiscountPriceCent: want.priceFen }) }),
        }];
    } else {
        targets = [{ kind: 'auto-submit', id: 'auto-submit', request: req(site, HUBBLE_PATHS.autoSet, { body: autoSetBody(want.open) }), requested: autoRequested(want.open), unverifiable: [] }];
    }

    // ── the reads before a send; the same function serves --execute and --read-current ──
    const gather = async (read, tg) => {
        if (action === 'auto-on' || action === 'auto-off') {
            const status = await readAutoStatus(read);
            return { status, judged: judgeAuto({ open: want.open, status }) };
        }
        if (action === 'cancel') {
            const registered = await readRegisteredSku(read, tg.skuId);
            return { registered, judged: judgeCancel({ registered }) };
        }
        if (action === 'change-price') {
            const poor = (await cached('poor', () => readCompete(read, PRICE_LEVEL.POOR, tg.skuId))).rows;
            const medium = poor.some((r) => r.skuId === tg.skuId) ? [] : (await cached('medium', () => readCompete(read, PRICE_LEVEL.MEDIUM, tg.skuId))).rows;
            const lists = { poor, medium };
            return { lists, judged: judgeChangePrice({ skuId: tg.skuId, lists, priceFen: want.priceFen }) };
        }
        // enroll
        const registered = await readRegisteredSku(read, tg.skuId);
        const already = alreadyEnrolled(registered);
        if (already) return { registered, judged: already };
        if (want.special) {
            const can = await cached('can', async () => parseCanInvited((await read(HUBBLE_PATHS.canInvited, { body: canInvitedBody() })).data));
            if (!can) return { registered, judged: { conflict: 'can_special_invitated says result false: the platform offers this shop no 平台特邀 one-click enrolment' } };
            const invited = await cached('invited', async () => parseInvitedList((await read(HUBBLE_PATHS.invitedList, { body: invitedListBody() })).data));
            return { registered, judged: judgeEnroll({ skuId: tg.skuId, registered, qualification: null, invited }) };
        }
        const pickOf = (rows) => rows.find((r) => r.skuId === tg.skuId) ?? null;
        const scene1 = pickOf(await cached('pre1', () => readPre(read, want.itemId, SCENE.REGISTRABLE)));
        const scene2 = scene1 === null ? pickOf(await cached('pre2', () => readPre(read, want.itemId, SCENE.NOT_REGISTRABLE))) : null;
        return { registered, judged: judgeEnroll({ skuId: tg.skuId, registered, qualification: { scene1, scene2 }, invited: null }) };
    };
    const settleTarget = (tg, g) => {
        if (action === 'change-price' && g.judged.ready) tg.request = req(site, HUBBLE_PATHS.changePrice, { body: changePriceBody(g.judged.row) });
    };
    const wouldOf = (j) => (j.conflict ? { outcome: 'STATE_CONFLICT', why: j.conflict } : j.atDesired ? { outcome: 'NO_CHANGE_NEEDED', why: j.why } : { outcome: 'SEND', ...(j.via ? { via: j.via } : {}), ...(j.level ? { priceList: j.level } : {}) });

    const header = {
        object: action === 'auto-on' || action === 'auto-off' ? 'auto-submit' : 'price-guarantee', action, ...(want.skuIds ? { skuIds: want.skuIds } : {}),
        does: {
            enroll: want.special ? 'enrol the SKUs through the platform\'s 平台特邀 one-click (submitSource 2)' : `enrol the SKUs of item ${want.itemId} (报名)`, cancel: 'exit the SKUs (退出活动报名)',
            'auto-on': 'turn the standing 自动报名 on', 'auto-off': 'turn the standing 自动报名 off', 'change-price': `change the SKU's price to the platform's 价优达标价 (expected ${want.priceFen === undefined ? '' : fenToYuan(want.priceFen)} 元)`,
        }[action],
        units: PRICE_GUARANTEE_UNITS,
    };
    let previewNote = {
        enroll: 'nothing was read or sent; with --execute each SKU\'s registered state and 报名资格 are read first and a SKU is sent only when the page would let it be picked — --read-current shows that now',
        cancel: 'nothing was read or sent; with --execute each SKU\'s registered state is read first — --read-current shows that now',
        'auto-on': 'nothing was read or sent; with --execute the switch is read first — --read-current shows that now. A STANDING authorisation: every day the platform registers every qualifying SKU',
        'auto-off': 'nothing was read or sent; with --execute the switch is read first. Off does not exit what was registered',
        'change-price': 'nothing was read or sent; with --execute the SKU\'s row in the price lists is read, its four *Cent values are sent unchanged (the preview shows them as null) and only when its 价优达标价 is the --price you gave',
    }[action];
    if (!opts.execute && opts['read-current']) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --read-current: reading what --execute would read first (read only); nothing is sent');
        const current = await withActivityReader(opts, ctx, async (read) => {
            const rows = [];
            for (const tg of targets) {
                try {
                    const g = await gather(read, tg);
                    settleTarget(tg, g);
                    rows.push({ id: tg.id, executeWould: wouldOf(g.judged), ...(g.registered !== undefined ? { registered: g.registered === null ? null : { state: g.registered.state, stateName: STATE_NAMES[g.registered.state] } } : {}), ...(g.status ? { hasAutoSubmitted: g.status.hasAutoSubmitted } : {}) });
                } catch (err) {
                    if (err?.code !== 'PLATFORM_ERROR' && err?.code !== 'SCHEMA_MISMATCH') throw err;
                    rows.push({ id: tg.id, executeWould: { outcome: 'FAILED', why: `not sent: the current state could not be read (${err.message})` } });
                }
            }
            return rows;
        }, { pageOnly: true });
        header.current = current;
        previewNote = 'what --execute reads was read (read only); nothing was sent — this is what --execute would do if the state is still as it was read';
    }

    const undoOf = (tg, after, before) => {
        if (action === 'enroll') return `xhs price-guarantee --action cancel --sku-id ${tg.skuId} --execute   (the compensation duty for orders already placed stays)`;
        if (action === 'cancel') {
            const item = before?.registered?.itemId;
            return item ? `xhs price-guarantee --action enroll --item-id ${item} --sku-id ${tg.skuId} --execute   (the SKU is evaluated again)` : null;
        }
        if (action === 'auto-on') return 'xhs price-guarantee --action auto-off --execute   (SKUs already registered stay registered: exit them with --action cancel)';
        if (action === 'auto-off') return 'xhs price-guarantee --action auto-on --execute';
        return null;     // change-price: the 满减 is ended in 营销工具, outside this app
    };

    return runWriteCommand(opts, ctx, {
        site, write: want.write, app: HUBBLE_APP, targets, header, previewNote,
        announce: {
            enroll: 'each SKU\'s registered state and qualification read, ONE batch_submit_sku_activity per SKU, the registered state read again',
            cancel: 'each SKU\'s registered state read, ONE sku/cancel per SKU, the registered state read again',
            'auto-on': 'the auto switch read, ONE change_auto_submit_status, the switch read again', 'auto-off': 'the auto switch read, ONE change_auto_submit_status, the switch read again',
            'change-price': 'the price lists read, ONE batch_change_price, the price lists read again',
        }[action],
        undo: undoOf,
        recheck: (tg) => `xhs price-guarantee --action status${tg.skuId ? ` --sku-id ${tg.skuId}` : ''}   (the switch, the registered SKUs and the price lists as the platform has them now) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read, tg);
                settleTarget(tg, g);
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => {
                if (action === 'enroll') return enrollRefusal(answer.data, tg.skuId);
                if (action === 'change-price') return changePriceRefusal(answer.data, tg.skuId);
                return null;
            },
            readAfter: async (tg) => {
                if (action === 'auto-on' || action === 'auto-off') {
                    const status = await readAutoStatus(read);
                    return { id: tg.id, observed: autoObserved(status), info: { hasAutoSubmitted: status.hasAutoSubmitted } };
                }
                if (action === 'change-price') {
                    const poor = (await readCompete(read, PRICE_LEVEL.POOR, tg.skuId)).rows;
                    const medium = (await readCompete(read, PRICE_LEVEL.MEDIUM, tg.skuId)).rows;
                    const lists = { poor, medium };
                    const left = [...poor, ...medium].find((r) => r.skuId === tg.skuId);
                    return {
                        id: tg.skuId, observed: changePriceObserved(lists, tg.skuId),
                        info: left === undefined ? { listed: false } : { listed: true, currentDiscountPriceCent: left.currentDiscountPriceCent, finalTargetDiscountPriceCent: left.finalTargetDiscountPriceCent },
                    };
                }
                const registered = await readRegisteredSku(read, tg.skuId);
                const row = registered === null ? null : { state: registered.state, stateName: STATE_NAMES[registered.state], submitSource: registered.submitSource, isAuditFree: registered.isAuditFree };
                return { id: tg.skuId, observed: action === 'enroll' ? enrollObserved(registered) : cancelObserved(registered), info: { registered: row } };
            },
            report: (tg, before, after) => {
                if (action === 'auto-on' || action === 'auto-off') return { hasAutoSubmitted: { before: before.status.hasAutoSubmitted, after: after.info.hasAutoSubmitted } };
                if (action === 'change-price') return { price: { listed: { before: true, after: after.info.listed }, currentDiscountPriceCent: { before: before.judged.row.currentDiscountPriceCent, after: after.info.currentDiscountPriceCent ?? null } } };
                return { state: { before: before.registered === null ? null : before.registered.state, after: after.info.registered === null ? null : after.info.registered.state } };
            },
        }),
    });
}

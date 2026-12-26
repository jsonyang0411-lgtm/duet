// `item-member-price`: set or cancel the 会员价 of ONE SKU, the way the 商品管理 list's 价格 pencil → 设置会员价 modal does (src/ark/item-member-price.mjs).
//
// Write, buyer-visible (members see it). Preview unless --execute: the exact request where it is known without reading (--cancel; for --set the other fields of the body are the SKU's own
// and are read at --execute), nothing read, nothing sent. `--read-current` reads (read only) and says what --execute would do. With --execute: the shop's freeze, the item's list row, the SKU
// rows and — for --set — the SKU's price detail (get_sku_price) are read (the page's own refusals: frozen shop or item, a union item, a cross-border SKU, a SKU that has no member
// price, a value over the market price or the current price → STATE_CONFLICT, nothing sent; the member price already so → NO_CHANGE_NEEDED), then ONE create_sku_price or delete_sku_price,
// never retried, then the SKU rows and the price detail are read again and must show it. The SKU's own price and market price and the other SKUs must not have moved.
//
// Units: --set is 元 (one decimal at most, as the page takes it), the wire and the read-back are 分.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`). The account this was read on had no SKU with a member price, so the answer shape of
// get_sku_price for a SKU that has one is the page code's, not seen.

import { usageError } from '../errors.mjs';
import { SHOP_PATHS, failureText, readSellerFreeze } from '../ark/item-write.mjs';
import {
    MEMBER_PATHS, judgeMember, memberCancelBody, memberSetBody, memberSideEffects, memberYuanText, observedAfterMember, readMemberWant, requestedAfterMember,
} from '../ark/item-member-price.mjs';
import { MAINTAIN_APP, fenOfYuan, readSkuPriceDetail, taskIdOf } from '../ark/item-maintain.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { executeWould, readItemAndSkus, readItemSkus, runReadCurrent } from './item-maintain-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): set and cancel. */
export const WRITE_IDS = Object.freeze(['item.member_price.set', 'item.member_price.cancel']);

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'item-id': { type: 'string' }, 'sku-id': { type: 'string' }, set: { type: 'string' }, cancel: { type: 'boolean' }, 'read-current': { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs item-member-price — set or cancel the 会员价 of one SKU (preview unless --execute)

  --item-id <id>        the item the SKU belongs to (required; "xhs items" lists them)
  --sku-id <id>         the SKU (required; one SKU per run; "xhs item --item-id <id>" lists them)
  --set <元>            the 会员价 to end at, at most one decimal and the decimal 5, 8 or 9 (the page's rules: 不小于0.1元、小数点位数不能超过1位、小数部分只允许出现5，8，9)
  --cancel              取消会员价
  --read-current        preview only: read the item, the SKU and its price detail (read only) and say what --execute would do
  --execute             read the shop, the item, its SKUs and the SKU's price detail, send ONE request, read the SKU back
${WRITE_PAGE_HELP}
Give --set or --cancel. BUYER-VISIBLE: members see the member price. The page offers 设置会员价 only on a SKU that already has one, so a SKU without a member price is refused for --set
(creating the first one is a form the page never sends: not tried) and answered NO_CHANGE_NEEDED for --cancel. The new price must not be above the SKU's market price (when it has
one) or its current price; below 30% of the current member price the page asks for a confirmation, which is only reported here. Domestic SKUs only: a cross-border or tax-included SKU is
priced with the tax calculator and is refused. The page's refusals (frozen shop or item, a union item) are refused before sending. The account's memberPriceEnable switch is the shell's
user info, which this tool does not read: when it is off the platform answers.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const want = readMemberWant(opts);
    if (opts['read-current'] && opts.execute) throw usageError('--read-current is for a preview (without --execute): --execute reads the item first anyway');
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const set = want.action === 'set';
    const write = set ? WRITE_IDS[0] : WRITE_IDS[1];

    // --set: the other fields of the body are the SKU's own (get_sku_price), read at --execute; the guard refuses these placeholders, so they cannot be sent by mistake
    const pending = '(read at --execute: get_sku_price)';
    const previewBody = set ? { taxType: 0, price: { preTax: pending, postTax: want.fen, taxRate: pending, tax: pending }, skuId: want.skuId } : memberCancelBody(want.skuId);
    const target = { kind: 'sku-member-price', id: want.skuId, request: req(site, set ? MEMBER_PATHS.set : MEMBER_PATHS.cancel, { body: previewBody }), requested: {}, unverifiable: [] };

    const gather = async (read) => {
        const sellerFreeze = readSellerFreeze((await read(SHOP_PATHS.freeze, { body: {} })).data);
        const { item, skus } = await readItemAndSkus(read, want.itemId, { skuOpts: { member: true } });
        if (!item) return { sellerFreeze, item: null, skus: [], detail: null, judged: { conflict: `item ${want.itemId} is not in the 商品管理 list (a wrong id, or a channel item: those are another view)` } };
        // the price detail is the body's source for --set: read it only when the SKU is there with a member price that is not already the one asked for
        const sku = skus.find((s) => s.skuId === want.skuId);
        const detail = set && sku && sku.membershipPrice !== null && sku.membershipPrice !== want.fen
            ? readSkuPriceDetail((await read(MEMBER_PATHS.read, { body: { skuId: want.skuId } })).data) : null;
        return { sellerFreeze, item, skus, detail, judged: judgeMember({ sellerFreeze, item, skus, want, detail }) };
    };

    const header = {
        object: 'sku-member-price', itemId: want.itemId, skuId: want.skuId, action: want.action, ...(set ? { memberPrice: fenOfYuan(want.fen) } : {}),
        units: { option: '元 (at most one decimal: .5 / .8 / .9, or whole yuan)', wire: '分 (whole number)', readBack: 'basePriceInfo.membershipPrice and get_sku_price price.postTax, 分' },
    };
    let previewNote = set ? 'nothing was read or sent; with --execute the SKU\'s price detail is read and the rest of the body comes from it — --read-current shows it now' : 'nothing was sent';
    if (!opts.execute && opts['read-current']) {
        const g = await runReadCurrent(opts, ctx, gather, `the shop's freeze, the item's list row, its SKUs${set ? ' and the SKU\'s price detail' : ''}`);
        const sku = g.skus.find((s) => s.skuId === want.skuId);
        header.current = g.item ? { listed: true, skuFound: Boolean(sku), memberPrice: sku ? sku.membershipPrice : null, price: sku ? sku.price : null, originalPrice: sku ? sku.originalPrice : null, sellerFreeze: g.sellerFreeze, itemFreeze: g.item.frozen } : { listed: false };
        header.executeWould = executeWould(g.judged, (x) => (x.change.cancel ? { cancel: true, from: x.before.membershipPrice, warnings: x.warnings }
            : { postTax: x.change.postTax, body: memberSetBody({ skuId: want.skuId, postTax: x.change.postTax, current: x.change.current }), from: x.before.membershipPrice, warnings: x.warnings }));
        if (g.judged.change && set) target.request = req(site, MEMBER_PATHS.set, { body: memberSetBody({ skuId: want.skuId, postTax: g.judged.change.postTax, current: g.judged.change.current }) });
        previewNote = 'the SKU was read (read only); nothing was sent — this is the request --execute would send if the SKU is still as it was read';
    }

    const undo = (tg, after, before) => {
        const old = before?.judged?.change ? before.judged.before.membershipPrice : null;
        if (typeof old !== 'number') return null;
        const text = memberYuanText(old);
        return text !== null
            ? `xhs item-member-price --item-id ${want.itemId} --sku-id ${want.skuId} --set ${text} --execute`
            : `the old member price was ${fenOfYuan(old)} 元: not a value --set takes (the page: one decimal, 5 / 8 / 9) — put it back in the page's 设置会员价`;
    };

    return runWriteCommand(opts, ctx, {
        site, write, app: MAINTAIN_APP, targets: [target], header, previewNote, undo,
        announce: `the shop freeze, the item list row and the SKU rows ${set ? 'and the SKU\'s price detail ' : ''}read, ONE ${set ? 'create_sku_price' : 'delete_sku_price'}, the SKU rows and the price detail read again`,
        recheck: () => `xhs item --item-id ${want.itemId} --raw   (basePriceInfo.membershipPrice of SKU ${want.skuId}, 分) — read before sending anything again`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                const j = g.judged;
                if (j.change) {
                    const body = set ? memberSetBody({ skuId: want.skuId, postTax: j.change.postTax, current: j.change.current }) : memberCancelBody(want.skuId);
                    tg.request = req(site, set ? MEMBER_PATHS.set : MEMBER_PATHS.cancel, { body });
                    tg.requested = requestedAfterMember({ want, body });
                }
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            refusal: (tg, answer) => failureText(answer.data),
            readAfter: async (tg, answer) => {
                const skus = await readItemSkus(read, want.itemId, { member: true });
                const sku = skus.find((s) => s.skuId === want.skuId);
                if (!sku) throw new Error('the SKU is not on the item any more');
                const detail = readSkuPriceDetail((await read(MEMBER_PATHS.read, { body: { skuId: want.skuId } })).data);
                const notes = [];
                const task = taskIdOf(answer.data);
                if (task) notes.push(`the answer carries a task id (${task}) although the request was the synchronous form: the work may still be running`);
                return { id: want.skuId, observed: observedAfterMember({ sku, detail }), skus, detail, notes, info: { priceDetailPresent: detail.present, note: 'prices in 分; the SKU\'s own price and market price and the other SKUs are compared with what was read before' } };
            },
            sideEffects: (tg, before, after) => memberSideEffects({ beforeSkus: before.skus, afterSkus: after.skus, skuId: want.skuId }),
            report: (tg, before, after) => ({ memberPrice: { before: before.judged.before.membershipPrice, after: after.observed.membershipPrice ?? null }, units: '分', warnings: before.judged.warnings }),
        }),
    });
}

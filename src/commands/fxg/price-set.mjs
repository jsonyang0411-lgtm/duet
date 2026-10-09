// `fxg price-set`: change the price of specific SKUs — the 商品管理 page's SKU edit (the price pencil, the 「SKUEdit」 drawer). MODULE-MAP FX-05 (SKU 改价).
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is NOT implemented, so it is not verified offline either; (3) real execution is NOT
// authorized by anything here; (4) never executed. `--execute` is refused before anything is read or sent.
//
// WHY THERE IS NO EXECUTION PATH. The request that changes a SKU price is not in the local script store (evidence grade C for the key request):
//   - the product API module (ffa-goods async/50815.64301eb7.js) exports `modifySku` (raw offset 5438: `k=function(t){return(0,i.bE)("/product/tproduct/modifySku",t)}`,
//     JSON, its argument is passed through), `updateStock` (5501), `checkReqComplete` (5566, GET, `req_token`) and `previewOnline` (7171, GET, `product_id`), and NOTHING in the
//     store calls them (every use of the module's exports was checked): their caller is the SKU edit drawer, an async chunk — async/75102.7c02e520.js raw offset 9469:
//     `n.bind(n,70417)).then(function(e){return e.SKUEdit})`, loaded through the chunk `goods-list-sku-edit.71fda291.js` (the runtime's chunk map names it) which is not
//     in the store. The body of modifySku, the fields it carries (the historical tool's notes say `spec_prices` per SKU and a `req_token` from previewOnline — a hint, not
//     evidence), whether the change is applied at once or asynchronously (checkReqComplete polls a req_token) and what the page reads back are all unknown;
//   - the other price editor is a light app (「批量改价」, `openOfficialLight`, goods-list-reach-optimize.a8cc830f.js raw offset 31945) whose scripts are not in the store either.
// Evidence requests R0 (fetch the missing public scripts: no account request at all) and R4 in the handoff say what would settle it. Everything around the missing
// request is here: the input rules, the units, the read the preview shows (`fxg sku-prices`), the plan, the approved-price guard and the way the agreement / restore is
// spelled — so that the request builder, the answer parser and the read-back are the only things to add.
//
// What it does today: reads the SKUs' current prices (previewDetail, see sku-prices.mjs), turns the requested yuan amount into fen the way the page does (price-units.mjs,
// exact, at most two decimals), and shows per SKU what a change would be: `currentValue` / `desiredValue` are yuan text with two decimals (so that the restore agreement
// this command will emit can be read back by it), the fen numbers are in `fen`. A SKU already at the price is NO_CHANGE_NEEDED; a SKU the products do not hold is not found;
// --from guards the approved current price exactly as --from does for a stock. No request is described (none is established), so the result has no `request`.

import { usageError } from '../../errors.mjs';
import { schemaMismatch } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { WriteSendError, runWritePlan } from '../../write-plan.mjs';
import { fenToYuan, yuanToFen } from './price-units.mjs';
import { MAX_PRODUCTS, readSkuPrices } from './sku-prices.mjs';

/** This tool's own ceiling on SKU targets per run. */
export const MAX_SKUS = 100;

const NOT_EXECUTABLE = 'the request that changes a SKU price (the SKU edit drawer\'s POST /product/tproduct/modifySku) is not established: its caller is a script that is not in the local '
    + 'store (evidence grade C for the key request), so there is no request to build, send or read back';

export const options = {
    'product-id': { type: 'string' }, 'sku-id': { type: 'string' }, to: { type: 'string' }, from: { type: 'string' }, 'online-data': { type: 'boolean' },
    ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg price-set — change the price of specific SKUs, the 商品管理 page's SKU edit (WRITE command, PREVIEW ONLY: --execute is refused, no execution path)

  --product-id <a,b,…> the products the SKUs belong to (digits), at most ${MAX_PRODUCTS}; required, also with --agreement
  --sku-id <a,b,…>     the SKUs to change (digits), at most ${MAX_SKUS} (this tool's own ceiling): \`fxg sku-prices\` shows them
  --to <yuan>          the new price of every listed SKU in yuan, at most two decimals ("19", "19.9", "19.90"); 0 and anything else is refused, never rounded
  --from <yuan>        (optional, ONE SKU only) the approved CURRENT price: a SKU that no longer reads it is STATE_CONFLICT
  --online-data        read the SKU rows with the 商品管理 page's own preview call (online_data=1, the goods app's fields) instead of the 库存管理 picker's; see \`fxg sku-prices\`
${AGREEMENT_HELP}                       "to" is the new price in yuan (text or number), "from" (optional) the approved current price in yuan; "id" is the SKU id.
  --execute            REFUSED (exit 2, before anything is read or sent): this command has no execution path. Without it the run is the preview: the SKUs are read, nothing is written.
                       Who the session is can be checked first with --expect-shop-id (see --help below).
  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Availability, stated plainly: registered and previewable ONLY. The request that changes a SKU price is in a script that is not in the local script store
(evidence grade C for the key request: the SKU edit drawer's modifySku), so this command has no execution path: \`--execute\` is refused before anything is read or
sent (exit 2). The preview reads the SKUs' prices (\`fxg sku-prices\`'s read: GET /product/tproduct/previewDetail, evidence grade B, unverified on the wire), turns --to into fen
the way the page does (exact; the pages' code holds prices in fen — not seen on the wire, no captured answer shows a SKU price) and shows per SKU the current and the requested price in yuan (currentValue / desiredValue, two decimals;
the fen numbers are in \`fen\`). NO_CHANGE_NEEDED: already at the price; a SKU the products do not hold is not found. The result has no \`request\`: none is established.
`;

/** A yuan amount from an option or an agreement, as fen; a usage error otherwise. */
function fenOf(v, label) {
    const fen = yuanToFen(v);
    if (fen === null) throw usageError(`${label} must be a price in yuan with at most two decimals, above 0 (like 19 or 19.90; got ${JSON.stringify(String(v)).slice(0, 44)})`);
    return fen;
}

/** The targets, every usage error raised here (before any transport exists). */
export function readTargets(opts) {
    const productIds = parseIdList(opts['product-id'], { name: 'product-id', max: MAX_PRODUCTS });
    if (opts.agreement !== undefined) {
        const flagged = ['sku-id', 'to', 'from'].filter((k) => opts[k] !== undefined);
        if (flagged.length) throw usageError(`give --agreement or --sku-id/--to/--from, not both (also given: ${flagged.map((k) => `--${k}`).join(', ')})`);
        const targets = readAgreement(opts.agreement, { max: MAX_SKUS }).map((t) => ({
            id: t.id, fen: fenOf(t.to, `agreement target ${t.id}: "to"`), from: t.from === null ? null : fenOf(t.from, `agreement target ${t.id}: "from"`),
        }));
        return { productIds, targets };
    }
    const skuIds = parseIdList(opts['sku-id'], { name: 'sku-id', max: MAX_SKUS });
    if (opts.to === undefined) throw usageError('--to <yuan> is required');
    const fen = fenOf(opts.to, '--to');
    if (opts.from !== undefined && skuIds.length !== 1) throw usageError('--from guards ONE SKU; for several SKUs each with its own approved price, use --agreement');
    const from = opts.from === undefined ? null : fenOf(opts.from, '--from');
    return { productIds, targets: skuIds.map((id) => ({ id, fen, from })) };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    if (opts.execute === true) {
        throw usageError('--execute is not available for `fxg price-set`: ' + NOT_EXECUTABLE,
            'Run it without --execute to preview what would change. The handoff of the fx-stock loop lists the evidence that would make it executable.');
    }
    const { productIds, targets } = readTargets(opts); // every usage error is raised here, before the transport exists
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const reads = await mapLimit(productIds, (id) => readSkuPrices(t, site, id, { onlineData: opts['online-data'] === true }));
        const owner = new Map(); // SKU id -> { product, sku }
        productIds.forEach((product, i) => {
            for (const sku of reads[i].skus) {
                if (owner.has(sku.skuId)) throw schemaMismatch('product previews', `SKU ${sku.skuId} appears under two products`);
                owner.set(sku.skuId, { product, sku });
            }
        });
        const fen = {};
        const plans = targets.map((target) => {
            const hit = owner.get(target.id);
            if (hit === undefined) {
                return {
                    id: target.id, current: '(not found)', desired: fenToYuan(target.fen), located: false,
                    previewDetail: 'no SKU with this id among the SKUs of the listed products; nothing would be sent for it',
                };
            }
            fen[target.id] = { current: hit.sku.price, desired: target.fen };
            return {
                id: target.id, current: fenToYuan(hit.sku.price), desired: fenToYuan(target.fen), noChange: hit.sku.price === target.fen,
                approvedCurrent: target.from === null ? undefined : fenToYuan(target.from),
            };
        });
        const run = await runWritePlan({
            execute: false, plans, idKind: 'sku_id', endpointName: 'modifySku', maxTargets: MAX_SKUS, restorable: true,
            // Never called: a preview sends nothing, and --execute was refused above. It refuses in its own words if that ever changes.
            send: async () => { throw new WriteSendError({ kind: 'not-sent', sent: false, stop: null, message: NOT_EXECUTABLE }); },
        });
        ctx.note?.('note: `fxg price-set` has no execution path (the SKU edit\'s request is not established); this is a preview.');
        return finishWrite({
            site, command: 'price-set', execute: false, run, ctx,
            extra: {
                executable: false,
                notExecutable: NOT_EXECUTABLE,
                unit: 'yuan with two decimals; the pages\' code holds prices in fen (price / 100; not seen on the wire): the fen numbers are in `fen`',
                fen,
                productOfSku: Object.fromEntries([...owner].filter(([id]) => fen[id] !== undefined).map(([id, hit]) => [id, hit.product])),
                evidence: 'B for the read (previewDetail), C for the write (modifySku): the price-changing request is not in the local script store',
                note: 'nothing was written and nothing can be: `--execute` is not available for this command (see notExecutable). The preview read each SKU as it is now.',
            },
        });
    } finally {
        t.close();
    }
}

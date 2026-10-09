// `buyin promotion-strategy-state`: the commission strategies of ONE promoted product as the strategy commands read them — id, status, kind, commission, period and the
// operations the platform offers on each (the 推广管理 page's strategy drawer, 已推广商品 › 查看 › 策略). Function BY-04. It is where the strategy ids that
// `promotion-strategy-close`, `-recover` and `-delete` take come from, and it prints exactly the state those commands judge by.
//
// EVIDENCE: the request is the drawer's own (GET /pc/api/strategy/getStrategyList: page, status 0, product_id, pageSize 50 — promotion-strategy-common.mjs cites the code); NO
// ANSWER OF IT HAS EVER BEEN SEEN. The row fields below are what the drawer's code reads from a row (promotion-strategy-common.mjs lists them with their citations), checked
// strictly: a missing or retyped required part (strategy_id, status, operations) is SCHEMA_MISMATCH, never a default. Everything else in a row is not printed: a strategy row
// concerns creators, and this projection carries only the strategy's own configuration. `buyin promotion-strategies --id <product>` prints the row SHAPES (names and types, no
// value) and is the read-only evidence that confirms or corrects the contract; `--raw` there returns the rows as the platform sent them.
//
// Not verified: the whole answer (every field below is a reading of the page's code), the drawer's default filters, the units of the commission (the page shows them as percent),
// the HTTP form (百应 enforces the page signature on most endpoints; an empty 200 is reported as SCHEMA_MISMATCH).

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { OPERATIONS, kindText, operationName, readStrategyRows, statusText, strategyStateText } from './promotion-strategy-common.mjs';

export const options = { product: { type: 'string' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin promotion-strategy-state — the commission strategies of one promoted product and what the platform offers on each (read only)

  --product <id>       the product id (digits), as "buyin delivered-products" prints it (productId)
  --no-open            do not open a background tab when no 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Rows (one per strategy, in the platform's order): strategyId, status (the platform's code; statusName is the page's word: 1 生效中, 2 已结束, 3 已失效, 4 待生效), kind
(validKolRange: 1 全部达人, 2 指定达人, 3 条件圈选达人 — the page's map; other codes are passed on with a null name), source, commission { type, ratio, ladderRatio } (the platform's
numbers; the page shows them as percent), startTime / endTime (the page's text; a year of 3000 is 长期有效), removalNextDay (the page's tag 次日0点移除), offers — the operations
the platform offers on the row (a type, the page's identifier, its button text where the page has one) — greyedOut (offered but disabled), pendingAdjustment (only when the row shows a
pending commission adjustment, the page's 最新调整…（待生效）: its texts as the platform sends them; never seen non-empty) and state: the one-line state the strategy commands judge by and
print, also what an agreement's "from" quotes. Nothing about the creators of a strategy is printed. A designated-creator strategy (kind 2) is listed here so that its state can be
read; the strategy write commands (commission, close, recover, delete) refuse it.
complete is true only when the platform said there is no more (a short last page, or the answer's own total reached) and nothing contradicts it; an empty result with
complete true means the drawer lists no strategy for this product.
The request is the drawer's own; no answer of it has ever been seen, so every field is a reading of the page's code and a required part (strategyId, status, operations) that
is missing or of another type is SCHEMA_MISMATCH. Not verified: the whole answer, the drawer's default filters, and the HTTP form (百应 enforces the page signature on most
endpoints; an empty 200 is reported as SCHEMA_MISMATCH, never as no data).
`;

/** One strategy row as this command prints it. */
export function projectStrategy(s) {
    const named = (type) => ({ type, name: operationName(type), text: Object.hasOwn(OPERATIONS, type) ? OPERATIONS[type].text : null });
    return {
        strategyId: s.strategyId,
        status: s.status, statusName: statusText(s.status),
        validKolRange: s.kind, kindName: s.kind === null ? null : kindText(s.kind),
        source: s.source,
        commission: { type: s.cosRatioType, ratio: s.cosRatio, ladderRatio: s.ladderCosRatio },
        startTime: s.startTime, endTime: s.endTime, removalNextDay: s.removalNextDay,
        offers: s.offered.map(named), greyedOut: s.grey.map(named),
        // a pending commission adjustment, when the row shows one (the page's 最新调整…（待生效）: edit_cos_text / edit_cos_text_ad, read by truthiness; never seen non-empty)
        ...(s.pendingCos !== null || s.pendingCosAd !== null ? { pendingAdjustment: { text: s.pendingCos, textAd: s.pendingCosAd } } : {}),
        state: strategyStateText(s),
    };
}

export async function run(opts, ctx) {
    const site = SITES.buyin;
    if (opts.product === undefined) throw usageError('--product (one product id, as "buyin delivered-products" prints it) is required');
    const [productId] = parseIdList(opts.product, { name: 'product', max: 1 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const read = await readStrategyRows(t, productId);
        return {
            result: {
                site: site.id, command: 'promotion-strategy-state', productId, filters: { status: '0' },
                total: read.total, returned: read.rows.length, complete: read.complete, pages: read.pages,
                ...(read.duplicates.length ? { duplicateIds: read.duplicates } : {}),
                rows: read.rows.map(projectStrategy),
            },
        };
    } finally {
        t.close();
    }
}

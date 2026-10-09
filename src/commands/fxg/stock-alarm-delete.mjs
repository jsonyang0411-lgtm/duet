// `fxg stock-alarm-delete`: DELETE the custom stock alarm rule of specific products or SKUs — the 库存管理 page's 自定义预警 「删除」 / 「批量删除」.
// MODULE-MAP FX-04 (库存预警: 自定义预警规则).
//
// THIS IS A DELETE, not a pause: the platform removes the rule (its custom_alarm_id) and every alarm type in it. It cannot be undone by this tool (restorable: false). A rule
// that holds only what `fxg stock-alarm-set` can write (stock, type 1, for a product or a SKU; shortage rate, type 3, for a product; one entry for a SKU; the page form's
// thresholds) can be created again with it — as a NEW rule with a new id, one alarm type per run — and the result keeps what each deleted rule held (`previous`) to do that.
// A rule that holds anything else (a sold-out entry, an alarm type this tool does not know, a threshold outside the form's limits) CANNOT be written back by this tool: the
// preview and the result say so per target (`notRecreatable`, stock-alarm-common.mjs recreationProblems).
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the
// page's code reads; (3) real execution is NOT authorized by anything here; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. The request is the one the 库存管理 page's own code builds; nothing of it has been captured on the wire (evidence requests R6 and R9 in the handoff).
// Read in the local script store (ffa-order, async/stock-manage-entry.95a48ad1.js, 2026-09-29; every offset is a raw character offset):
//   - the request (raw offset 67453, `tM`): after the page's own confirmation 「确定要删除吗？」 (raw offset 67528; its text says the custom alarm rules under that / the selected product / SKU
//     will be deleted — the rule of THAT product / SKU is deleted),
//     `(0,k.post)("/stock/alarm/custom/batch_del",{custom_alarm_ids:e}).then(function(){…"操作成功"…},function(e){eD(e,"操作失败，请重试")…})` — POST, JSON (`k.post` is the ffa-order post
//     helper, JSON by default: main.e778811b.js module 47033, raw offset 41547), the body is a LIST of custom_alarm_id — the rows' own ids as the platform sent them (the single
//     「删除」 link `tK`, raw offset 76666, calls the same function with `[custom_alarm_id]`, the 「批量删除」 button `tI` (raw offset 68213) with the selected rows' ids); the request
//     class adds appid, _bid (`ffa_order`) and aid (`4272`) to the query and the body (as the captured POST /stock/manage/list of that app shows);
//   - the answer: the page reads only the business code (success toast, or the platform's own msg): no per-target list, so a clean answer is acceptance and the read-back decides;
//   - the rule ids come from the rules list (`fxg stock-alarms`' request, stock-alarm-common.mjs): each target's rule is looked up by its product id (the product-level rule, the row
//     with no sku_info.sku_id) or its SKU id (the SKU-level rule).
// A target that has no rule is NO_CHANGE_NEEDED (the rule is already absent: it says nothing about whether the product exists). A product target sends only the id of the PRODUCT-level
// rule. WHETHER THE PLATFORM ALSO REMOVES THE SKU-LEVEL RULES UNDER THAT PRODUCT IS NOT ESTABLISHED: the page's confirmation text says the custom alarm rules under the product / SKU will
// be deleted, and nothing read here says which rules that covers. So the run makes it observable: the rules list it already reads (a product id search, the page's own) may hold the
// product's SKU-level rules too; the ones it returns are snapshotted before the write (`siblingSkuRules` in the result, one line per product in the plan's `watched`) and compared with the
// read-back, and a change in them is CHANGED_WITH_SIDE_EFFECT, never VERIFIED_SUCCESS. A list that returns no SKU-level rule for a product id search leaves nothing to compare (the result says so).
// Not verified: everything on the wire (path, body, encoding), the answer's shape, that the list drops the rule at once, whether a deleted rule's alarm records go with it, whether the
// list returns a product's SKU-level rules for a product id search, the platform's cap on ids in one request (this tool takes at most 20).
// NOT this command: the same page's 热卖预警 (hot-sell alarm, the block `tS` at raw offset 58367: a different feature with its own list and its own 「删除」 — POST /order/alarm/operateproductsetting
// { id, operate_type: "3" }, raw offsets 51689 / 54282, formData — that is `fxg stock-hot-alarm-delete`).

import { SITES } from '../../sites.mjs';
import { buildRequest } from '../../request.mjs';
import { usageError } from '../../errors.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ORDER_QUERY, productRule, readAlarmRules, recreationProblems, rulesText, skuRule } from './stock-alarm-common.mjs';

/** This tool's own ceiling on rules in one request (the platform's is not known). */
export const MAX_TARGETS = 20;
const PATH = '/stock/alarm/custom/batch_del';
const NONE = '(none)';
const EMPTY = '(no alarm types)';
/** The one-line rule this command shows (stock-alarm-common.mjs rulesText): entries in type order, joined by commas. */
const RULE_TEXT = /^(?:stock<[\d.?]+|sold-out|shortage-rate>[\d.?]+%|type\d+=[\d.]*)(?:,(?:stock<[\d.?]+|sold-out|shortage-rate>[\d.?]+%|type\d+=[\d.]*))*$/;

export const options = {
    'product-id': { type: 'string' }, 'sku-id': { type: 'string' }, from: { type: 'string' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-alarm-delete — DELETE the custom stock alarm rule of products or SKUs; a delete, not a pause, CANNOT BE UNDONE here (WRITE: a preview unless --execute)

  --product-id <a,b,…> delete the PRODUCT-level rule of these products (digits), at most ${MAX_TARGETS}; the request names only that rule — whether the platform also removes the products' SKU-level rules is NOT established (see below)
  --sku-id <a,b,…>     or delete the SKU-level rule of these SKUs (digits), at most ${MAX_TARGETS}; give --product-id OR --sku-id, not both
  --from <rules|none>  (optional, ONE target only) the approved CURRENT rule as \`fxg stock-alarm-delete\` shows it ("stock<100", "stock<100,shortage-rate>5.5%"; "none": no rule):
                       a target whose rule no longer reads it is not deleted (STATE_CONFLICT)
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the 库存管理 page's 自定义预警 「删除」 — POST /stock/alarm/custom/batch_del { custom_alarm_ids } (JSON), sent ONCE and never retried; the page transport is the way it was
designed for, so --transport http is refused. It is a DELETE: the platform removes the rule and every alarm type in it, and this tool CANNOT undo that (restorable false, restore empty on purpose).
The rule can be created again with \`fxg stock-alarm-set\` — as a new rule with a new id, one alarm type per run, and only when it holds what that command can write (stock for a product
or a SKU, shortage rate for a product, one entry for a SKU, within the page form's limits): a sold-out entry, an alarm type this tool does not know or a threshold outside those limits cannot
be written back, and the result's \`notRecreatable\` names those targets and why — in a preview too. \`previous\` in the result lists what each deleted rule held (alarm type and threshold). Each
target's rule is looked up first (the rules list, as \`fxg stock-alarms\` reads it): currentValue shows it in one line (stock<N = 库存低于 N, shortage-rate>P% = 缺货率高于 P%, sold-out); a target
with no rule is NO_CHANGE_NEEDED (already absent — that says nothing about whether the product exists). Afterwards the rules are read again: VERIFIED_SUCCESS only when the rule is gone;
a rule still there is ACCEPTED_UNVERIFIED. alarmIdOf in the result names the rule ids that were sent (the printed request hides digit runs that are not a target's own id, so its
custom_alarm_ids show as <digits>). No agreement file: the targets are the ids given.
SKU-level rules of a deleted product: the request names only the product-level rule, and the page's own confirmation says the rules under the product / SKU will be deleted — whether the
platform also removes the SKU-level rules under that product is NOT established. So the rules list (a product id search) is read before and again after: the SKU-level rules it returns for
each product are kept in \`siblingSkuRules\` (a preview too), and a change in them after the delete makes the target CHANGED_WITH_SIDE_EFFECT, never VERIFIED_SUCCESS (a list that returns no
SKU-level rule for a product id search leaves nothing to compare). Not this command: the page's 热卖预警 (hot-sell alarm) — its own 「删除」 is another request on another list (\`fxg stock-hot-alarm-delete\`).
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the request is built from the page's code,
nothing was captured on the wire); never executed for real.
`;

/** The SKU-level rules a rules list holds under a product (the rows that carry a SKU id), in SKU id order — the order the platform lists them in does not matter to a comparison. */
export function skuRulesOf(rows, productId) {
    return rows.filter((r) => r.productId === productId && r.skuId !== null).sort((a, b) => (a.skuId < b.skuId ? -1 : a.skuId > b.skuId ? 1 : 0));
}

/** SKU-level rules as one stable text — "<SKU id>=<rules>; …", "(none)" for no rule — what the read-back compares and the plan snapshots. */
export function skuRulesText(list) {
    return list.length === 0 ? NONE : list.map((r) => `${r.skuId}=${rulesText(r.rules) || EMPTY}`).join('; ');
}

/** The targets, every usage error raised here (before any transport exists). */
export function readTargets(opts) {
    if ((opts['product-id'] === undefined) === (opts['sku-id'] === undefined)) throw usageError('give exactly one of --product-id <ids> (product-level rules) or --sku-id <ids> (SKU-level rules)');
    const subject = opts['product-id'] !== undefined ? 'product' : 'sku';
    const ids = parseIdList(opts['product-id'] ?? opts['sku-id'], { name: subject === 'product' ? 'product-id' : 'sku-id', max: MAX_TARGETS });
    let from = null;
    if (opts.from !== undefined) {
        if (ids.length !== 1) throw usageError('--from guards ONE target; a delete of several rules has no per-target approval here');
        if (opts.from === 'none') from = NONE;
        else if (RULE_TEXT.test(opts.from)) from = opts.from;
        else throw usageError(`--from must be "none" or the rule as this command shows it, like stock<100 or stock<100,shortage-rate>5.5% (got ${JSON.stringify(String(opts.from)).slice(0, 60)})`);
    }
    return { subject, ids, from };
}

/** The request body: the page's list, then the fields its request class adds (appid, _bid, aid). */
export function batchDelBody(alarmIds) {
    return { custom_alarm_ids: alarmIds, appid: 1, _bid: 'ffa_order', aid: 4272 };
}

export function batchDelRequest(site, alarmIds) {
    return buildRequest({ site, path: PATH, method: 'POST', query: ORDER_QUERY, body: batchDelBody(alarmIds) });
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { subject, ids, from } = readTargets(opts); // every usage error is raised here, before the transport exists
    const filterOf = (list) => (subject === 'product' ? { productIds: list } : { skuIds: list });
    const ruleOf = (rows, id) => (subject === 'product' ? productRule(rows, id) : skuRule(rows, id));
    const textOf = (row) => (row === null ? NONE : rulesText(row.rules) || EMPTY);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const found = await readAlarmRules(t, site, filterOf(ids), { what: '自定义库存预警规则（删除之前）' });
        const rows = new Map(ids.map((id) => [id, ruleOf(found.rows, id)]));
        // What could not be written back afterwards, per target that has a rule (it says nothing about a target that has none).
        const problemsOf = new Map([...rows].filter(([, row]) => row !== null).map(([id, row]) => [id, recreationProblems(row)]));
        const notRecreatable = Object.fromEntries([...problemsOf].filter(([, problems]) => problems.length > 0));
        // The SKU-level rules the list returned under each product (a product target only): the request names none of them, and whether a product-level delete takes them along is not established.
        const siblingsOf = (list, id) => (subject === 'product' ? skuRulesOf(list, id) : []);
        const siblingNote = (id) => (siblingsOf(found.rows, id).length === 0 ? ''
            : `; the list also holds ${siblingsOf(found.rows, id).length} SKU-level rule(s) of this product that are NOT in this request — whether the platform removes them with the product-level rule is not established, so the read-back watches them (siblingSkuRules)`);
        const previewDetailOf = (id, row) => (problemsOf.get(id).length > 0
            ? `deletes the whole rule (${textOf(row)}); \`fxg stock-alarm-set\` could NOT create it again: ${problemsOf.get(id).join('; ')}${siblingNote(id)}`
            : `deletes the whole rule (${textOf(row)}); \`fxg stock-alarm-set\` can create it again, one alarm type per run, from \`previous\`${siblingNote(id)}`);
        const plans = ids.map((id) => {
            const row = rows.get(id);
            return {
                id, current: textOf(row), desired: 'deleted', noChange: row === null, approvedCurrent: from === null ? undefined : from,
                ...(row === null ? {} : { previewDetail: previewDetailOf(id, row) }),
                ...(subject === 'product' ? { watched: { skuLevelRules: skuRulesText(siblingsOf(found.rows, id)) } } : {}),
                conflictCheck: async () => textOf(ruleOf((await readAlarmRules(t, site, filterOf([id]), { what: '自定义库存预警规则（删除之前再读一次）' })).rows, id)),
            };
        });
        const idsOf = (accepted) => accepted.map((p) => rows.get(p.id).alarmIdRaw);
        const stuck = Object.keys(notRecreatable);
        if (stuck.length) {
            ctx.note?.(`note: the rule of target(s) ${stuck.join(', ')} holds what \`fxg stock-alarm-set\` cannot write, so once deleted it cannot be created again by this tool (see notRecreatable and previous).`);
        }
        const withSiblings = ids.filter((id) => rows.get(id) !== null && siblingsOf(found.rows, id).length > 0);
        if (withSiblings.length) {
            ctx.note?.(`note: product(s) ${withSiblings.join(', ')} also have SKU-level alarm rules in the list (see siblingSkuRules); the request does not name them. Whether the platform removes them together with the product-level rule `
                + 'is not established: the read-back compares them, and a change is CHANGED_WITH_SIDE_EFFECT.');
        }
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: subject === 'product' ? 'product_id' : 'sku_id', endpointName: PATH, attempts: () => writeAttempts(t), maxTargets: MAX_TARGETS, restorable: false,
            describeRequest: (accepted) => ({ method: 'POST', path: PATH, query: ORDER_QUERY, body: batchDelBody(idsOf(accepted)) }),
            send: (accepted) => sendWrite(t, site, batchDelRequest(site, idsOf(accepted))),
            // the rule itself (null: gone), and — for a product — the SKU-level rules the list shows under it, which the request did not name: a change in them is a side effect
            readValue: (row) => row.rule,
            watchFields: subject === 'product' ? ['skuLevelRules'] : [],
            verify: async (asked) => {
                const again = await readAlarmRules(t, site, filterOf(asked.map((p) => p.id)), { what: '自定义库存预警规则（读回）' });
                return new Map(asked.map((p) => {
                    const row = ruleOf(again.rows, p.id);
                    return [p.id, { rule: row === null ? null : textOf(row), skuLevelRules: skuRulesText(siblingsOf(again.rows, p.id)) }];
                }));
            },
        });
        return finishWrite({
            site, command: 'stock-alarm-delete', execute: opts.execute, run, ctx,
            extra: {
                subject,
                alarmIdOf: Object.fromEntries([...rows].filter(([, row]) => row !== null).map(([id, row]) => [id, row.alarmId])),
                previous: Object.fromEntries([...rows].filter(([, row]) => row !== null).map(([id, row]) => [id, row.rules.map((r) => ({ type: r.type, kind: r.kind, threshold: r.threshold }))])),
                // a product target: the SKU-level rules the list returned under it (not in the request; whether the delete takes them is not established — the read-back compares them)
                ...(subject === 'product' ? {
                    siblingSkuRules: Object.fromEntries(withSiblings.map((id) => [id, siblingsOf(found.rows, id).map((r) => ({
                        skuId: r.skuId, alarmId: r.alarmId, rules: r.rules.map((x) => ({ type: x.type, kind: x.kind, threshold: x.threshold })),
                    }))])),
                    siblingSkuRulesNote: 'whether deleting a product-level rule also removes the SKU-level rules under that product is NOT established (the page\'s confirmation says the rules under the product / SKU are deleted): '
                        + 'the run compares the SKU-level rules the rules list returns for each product before and after, and a change is CHANGED_WITH_SIDE_EFFECT; a list that returns none for a product id search leaves nothing to compare',
                } : {}),
                requestContentType: 'application/json (the page\'s own request; the preview shows the body)',
                evidence: 'B: the request is built from the page\'s code and has not been compared with one captured on the wire; the platform has never been sent it',
                notRecreatable,
                restoreNote: 'a delete cannot be undone by this tool: create the rule again with `fxg stock-alarm-set` (a new rule with a new id, one alarm type per run) from `previous` — only for a rule whose '
                    + 'alarm types that command can write (a sold-out or unknown type cannot be written back: see notRecreatable)',
            },
        });
    } finally {
        t.close();
    }
}

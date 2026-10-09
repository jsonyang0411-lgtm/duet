// `fxg stock-alarm-set`: create or change the custom stock alarm rule of specific products or SKUs — the 库存管理 page's 自定义预警 「添加预警商品/SKU」 and 「编辑」.
// MODULE-MAP FX-04 (库存预警: 自定义预警规则).
//
// AVAILABILITY. (1) registered and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in the shapes the
// page's code reads; (3) real execution is NOT authorized by anything here; (4) never executed on the real platform.
//
// EVIDENCE GRADE B. The request is the one the 库存管理 page's own code builds; nothing of it has been captured on the wire (evidence requests R6 and R8 in the handoff).
// Read in the local script store (ffa-order, async/stock-manage-entry.95a48ad1.js, 2026-09-29; every offset is a raw character offset):
//   - the request (raw offset 31927): `eK=function(e){return(0,k.post)("/stock/alarm/custom/batch_edit",e)}`; the two callers build the argument as
//     `{ product_sku_id_list: [...], alarm_setting: e.list, custom_subject_type: 1 | 2 }` — the 「添加预警商品/SKU」 dialog (button at raw offset 85826, submit at raw offset 86241: `eK({product_sku_id_list:a,
//     alarm_setting:e.list,custom_subject_type:"product"===c?1:2})`) and the row's 「编辑」 dialog (`tO` at raw offset 74689, submit at raw offset 75302: `eK({product_sku_id_list:[{product_id:t, sku_id:n?…}],
//     alarm_setting:e.list,custom_subject_type:n?2:1})`). A product target is `{ product_id }`, a SKU target `{ product_id, sku_id }` (raw offset 84128, `getDate`: the
//     products chosen whole are `{product_id}`, the SKUs `{product_id:key, sku_id}`). `k.post` is the ffa-order post helper: JSON by default (main.e778811b.js module 47033,
//     raw offset 41547), and its request class adds appid, _bid (`ffa_order`) and aid (`4272`) to the query and the body (as the captured POST /stock/manage/list of that app shows);
//   - alarm_setting is the rule form's `list` (raw offset 72718, `tJ`): entries { alarm_type, alarm_threshold }; for a product the types are 1 (stock: `precision:0, max:999999,
//     min:1`) and 3 (shortage rate: `precision:2, min:.01, max:100`), one entry per type, at most two; for a SKU only type 1, one entry (raw offset 74141: `o.children.length<("sku"===t?1:2)`);
//     the threshold is a string (`stringMode:true`). Type 2 (sold out) is not offered by the form and is not written here;
//   - WHAT THE PLATFORM DOES WITH AN ENTRY THAT IS NOT IN THE REQUEST IS NOT KNOWN, and the page's two callers point both ways. The 「添加预警商品/SKU」 dialog starts from an empty form and
//     says, in its own words (raw offset 86789): 「如同一商品/SKU已配置了预警类型，再次配置相同类型时，将覆盖已有的配置；例如商品A已配置了库存预警低于100时提醒，再次配置了库存预警低于150时提醒，
//     那么实际生效的预警值为150」 — an alarm type set again is OVERWRITTEN, which reads like a merge by type. The row's 「编辑」 dialog (`tO`) starts its form from the row's WHOLE alarm_setting
//     (`initialValue:a` → `tJ`), has a 「删除」 button per entry (raw offset 74000: `o.remove(n)`), and submits the WHOLE list (`alarm_setting:e.list`) — so that removing an entry there can
//     only work if the list replaces the rule. A request that carries ONE type would, on a replacing platform, delete every other type of the rule. So this command builds its alarm_setting
//     the way the edit dialog does: the rule's entries exactly as the platform listed them (other types untouched, in the platform's order), the requested type's entry replaced in
//     place or appended at the end — a request that changes one type under a merging platform and under a replacing one alike. It still checks, before and after, that the other types
//     did not move (a change is CHANGED_WITH_SIDE_EFFECT). One request has ONE list, so the targets of a run must hold the same other types (the first sendable target defines the list; a
//     target that differs is blocked and told to run on its own), and a rule that would need more entries than the page's form takes (two for a product, one for a SKU) is blocked;
//   - the answer: the page only reads the business code (`.then(success)`, an error shows e.msg): no per-target list, so a clean answer is acceptance and the read-back decides.
// The rules are read with `fxg stock-alarms`' request (stock-alarm-common.mjs). NOT written or read here: the shop-wide switch 「自定义预警」 (POST /stock/shop_setting_edit
// { setting_type: "custom_alarm", setting_status } — the page's code reads 0 as on), which decides whether the rules alarm at all: that is `fxg stock-alarm-switch`. Also not this command:
// the same page's 热卖预警 (hot-sell alarm, the block `tS` at raw offset 58367: its own list, 「添加预警商品」 / 「编辑」 = POST /order/alarm/hotsellproductsetting at raw offsets 47822 / 52102, 「删除」 =
// POST /order/alarm/operateproductsetting { id, operate_type: "3" } at raw offsets 51689 / 54282; formData bodies — these are `fxg stock-hot-alarms`, `stock-hot-alarm-set`, `stock-hot-alarm-delete` and `stock-hot-alarm-global`).
//
// THE <product>:<SKU> PAIR. The page cannot send a wrong pair: its 「添加预警商品/SKU」 dialog lists a product's SKUs itself (`t4` at raw offset 82871 reads `(0,eZ.Ay)(l&&"/product/tproduct/previewDetail",
// {product_id:s})` at raw offset 83038 and offers `spec_prices[].id` as the SKU ids — its table's `rowKey:"id"`; `getDate` at raw offset 84128 pairs each picked id with the product row it was picked under).
// This command takes the pair from the caller, so it checks it before it
// plans anything: the SKU's own rule, when the platform lists one, must be listed under THAT product (a rule listed under another product blocks the pair); a SKU with no rule is vouched for only by
// the product's own preview — the same read the page's picker makes (`fxg sku-prices`; one request per such product) — listing the SKU. A pair nothing vouches for is blocked and never sent (the
// platform's own validation of a pair is unknown, and a rule it files under the given product would read back as "the requested threshold"). The result's `skuPairs` says which of the two vouched
// for each pair; the printed request hides a SKU rule's product id (the output rules mask digit runs that are not a target's id), `skuPairs` has it.
//
// Not verified: everything on the wire (path, query, body, content type, the exact text of a rate threshold — the page's number field may emit "5.5" or "5.50" — the answer's
// shape, whether the rule list sees the change at once, the platform's cap on targets in one request: this tool takes at most 20).

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { buildRequest } from '../../request.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList } from '../../write-command.mjs';
import { OUTCOME, runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { KIND_OF_TYPE, MAX_ENTRIES, ORDER_QUERY, productRule, readAlarmRules, rulesText, settingsFor, skuRule, thresholdText } from './stock-alarm-common.mjs';
import { readSkuPrices } from './sku-prices.mjs';

export { thresholdText };

/** This tool's own ceiling on targets in one request (the platform's is not known). */
export const MAX_TARGETS = 20;
const PATH = '/stock/alarm/custom/batch_edit';
const NONE = '(none)';
const ID = /^[1-9]\d{0,31}$/;

export const options = {
    'product-id': { type: 'string' }, sku: { type: 'string' }, 'stock-below': { type: 'string' }, 'shortage-rate-above': { type: 'string' }, from: { type: 'string' },
    ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg stock-alarm-set — create or change the custom stock alarm rule of products or SKUs (WRITE: a preview unless --execute)

  --product-id <a,b,…> the products whose PRODUCT-level rule to set (digits), at most ${MAX_TARGETS}
  --sku <p:s,p:s,…>    or the SKUs whose SKU-level rule to set, each as <product id>:<SKU id> (digits), at most ${MAX_TARGETS}; give --product-id OR --sku, not both. The SKU ids are the
                       ones \`fxg sku-prices\` shows (the product preview rows the page's own SKU picker offers); \`fxg sku-list\`'s ids are another read's (that they are the same is not established)
  --stock-below <n>    the rule: alarm when the stock is BELOW n (a whole number, 1 to 999999): alarm type 1 — for products and SKUs
  --shortage-rate-above <p>  or: alarm when the shortage rate is ABOVE p percent (0.01 to 100, at most two decimals): alarm type 3 — products only. Give one of the two
  --from <n|none>      (optional, ONE target only) the approved CURRENT threshold of that alarm type ("none": the target has no such rule now): a target that no longer reads it is
                       not written (STATE_CONFLICT)
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

What it drives: the 库存管理 page's 自定义预警 — POST /stock/alarm/custom/batch_edit { product_sku_id_list, alarm_setting, custom_subject_type } (JSON), sent ONCE and never retried;
the page transport is the way it was designed for, so --transport http is refused. There is no agreement file: the targets are the ids given. It CREATES the rule of a target that has
none, CHANGES the threshold of an alarm type the target already has, and ADDS an alarm type to a rule that holds another (the result's \`effect\` says which, per target, in a preview too).
One alarm type is written per run, but the request carries the rule's WHOLE alarm_setting list, like the page's own 「编辑」 dialog: the rule's other alarm types exactly as the platform
listed them, the requested type's entry replaced in place (appended when the rule has none) — what the platform does with a type that is not in the list is not stated by the page, and this
way one type changes whether it merges by type or replaces the list. One request has one list, so the targets of a run must hold the SAME other alarm types: the first target that will
be written defines the list, a target whose other types differ is blocked (not sent) and must be run on its own; a rule that would need more entries than the page's form takes (two for
a product, one for a SKU) is blocked too. Every target's rules are read first (\`fxg stock-alarms\`'s request) and read back afterwards: VERIFIED_SUCCESS only when the read-back shows the
requested threshold and the target's OTHER alarm types unchanged (a change in them is CHANGED_WITH_SIDE_EFFECT); a target that already has the threshold is NO_CHANGE_NEEDED.
Restore: a rule whose threshold was changed keeps its old threshold in the result (restore: to the old value) — run this command again with it (and --from the value just written).
A rule this run CREATED has no old value: delete it with \`fxg stock-alarm-delete\`. An alarm type ADDED to a rule that already held another has NO single-type undo here:
\`fxg stock-alarm-delete\` deletes the WHOLE rule, including the types that were there before (the result's \`rulesBefore\` keeps them, to create the rule again type by type).
A SKU pair is checked before anything is planned, because the page can only pick a SKU out of its own product's list and this command takes the pair as typed: the SKU's own rule, when the platform
lists one, must be listed under that product; a SKU with no rule must be among the SKUs the product's preview lists (GET /product/tproduct/previewDetail, the read the page's SKU picker makes: \`fxg
sku-prices\`, one request per such product). A pair that neither vouches for is blocked and never sent (FAILED, notSent; a preview names it); the result's \`skuPairs\` says how each pair was
confirmed. The printed request hides digit runs that are not a target's own id, so a SKU rule's product id shows as <digits> there: \`skuPairs\` has the pairs that go out.
The shop-wide 「自定义预警」 switch is not read or changed here (that is \`fxg stock-alarm-switch\`: with it off the rules exist but do not take effect). The page's 热卖预警 (hot-sell alarm)
is another feature with its own list and its own add / edit / 「删除」 requests: this command does not touch it (see \`fxg stock-hot-alarms\`, \`stock-hot-alarm-set\`, \`stock-hot-alarm-delete\`, \`stock-hot-alarm-global\`).
Availability, stated plainly: registered and previewable; the execution path is verified against a fake platform only; evidence grade B (the request is built from the page's
code, nothing was captured on the wire); never executed for real.
`;

/** "<product>:<sku>,…" as [{ productId, skuId }]; a usage error for anything else. */
export function parseSkuPairs(text) {
    const parts = String(text ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length === 0) throw usageError('--sku needs at least one <product id>:<SKU id> pair');
    const seen = new Set();
    const pairs = parts.map((part) => {
        const m = /^(\d{1,32}):(\d{1,32})$/.exec(part);
        if (m === null || !ID.test(m[1]) || !ID.test(m[2])) throw usageError(`--sku: "${part.slice(0, 50)}" is not <product id>:<SKU id> (digits, no leading zeros, and not zero)`);
        if (seen.has(m[2])) throw usageError(`--sku names SKU ${m[2]} twice`);
        seen.add(m[2]);
        return { productId: m[1], skuId: m[2] };
    });
    if (pairs.length > MAX_TARGETS) throw usageError(`--sku names ${pairs.length} SKUs; this write takes at most ${MAX_TARGETS} at a time`);
    return pairs;
}

/** The targets and the rule, every usage error raised here (before any transport exists). */
export function readTargets(opts) {
    const bySubject = [opts['product-id'] !== undefined, opts.sku !== undefined];
    if (bySubject.filter(Boolean).length !== 1) throw usageError('give exactly one of --product-id <ids> (product-level rules) or --sku <product id>:<SKU id>,… (SKU-level rules)');
    const subject = opts['product-id'] !== undefined ? 'product' : 'sku';
    if ((opts['stock-below'] === undefined) === (opts['shortage-rate-above'] === undefined)) throw usageError('give exactly one of --stock-below <n> or --shortage-rate-above <percent>');
    const type = opts['stock-below'] !== undefined ? 1 : 3;
    if (type === 3 && subject === 'sku') throw usageError('--shortage-rate-above is a product rule: the page offers only the stock alarm (--stock-below) for a SKU');
    const given = opts['stock-below'] ?? opts['shortage-rate-above'];
    const threshold = thresholdText(type, given);
    if (threshold === null) {
        throw usageError(type === 1
            ? `--stock-below must be a whole number from 1 to 999999 (got ${JSON.stringify(String(given)).slice(0, 40)})`
            : `--shortage-rate-above must be a percentage from 0.01 to 100 with at most two decimals (got ${JSON.stringify(String(given)).slice(0, 40)})`);
    }
    const targets = subject === 'product'
        ? parseIdList(opts['product-id'], { name: 'product-id', max: MAX_TARGETS }).map((id) => ({ id, productId: id, skuId: null }))
        : parseSkuPairs(opts.sku).map((p) => ({ id: p.skuId, productId: p.productId, skuId: p.skuId }));
    let from = null;
    if (opts.from !== undefined) {
        if (targets.length !== 1) throw usageError('--from guards ONE target; a rule for several targets has no per-target approval here');
        from = opts.from === 'none' ? NONE : thresholdText(type, opts.from);
        if (from === null) throw usageError(`--from must be "none" or a threshold like the rule's own (got ${JSON.stringify(String(opts.from)).slice(0, 40)})`);
    }
    return { subject, type, threshold, targets, from };
}

/**
 * The request body: the page's three fields, then the fields its request class adds (appid, _bid, aid). `settings` is the alarm_setting list to send — the rule's whole list
 * (stock-alarm-common.mjs settingsFor); without it the list is the one requested entry, which is what a target with no rule gets.
 */
export function batchEditBody({ subject, type, threshold, targets, settings }) {
    return {
        product_sku_id_list: targets.map((x) => (subject === 'product' ? { product_id: x.productId } : { product_id: x.productId, sku_id: x.skuId })),
        alarm_setting: settings ?? [{ alarm_type: type, alarm_threshold: threshold }],
        custom_subject_type: subject === 'product' ? 1 : 2,
        appid: 1, _bid: 'ffa_order', aid: 4272,
    };
}

export function batchEditRequest(site, spec) {
    return buildRequest({ site, path: PATH, method: 'POST', query: ORDER_QUERY, body: batchEditBody(spec) });
}

/** How a SKU pair is vouched for (or not), in the words the result uses. */
const PAIR = Object.freeze({
    RULE: 'rule',
    SKU_LIST: 'sku-list',
    OTHER_PRODUCT: 'other-product',
    UNCONFIRMED: 'unconfirmed',
});
const PAIR_TEXT = Object.freeze({
    [PAIR.RULE]: 'the SKU\'s own rule, which the platform lists under this product',
    [PAIR.SKU_LIST]: 'the product\'s SKU list (GET /product/tproduct/previewDetail, the read the page\'s SKU picker makes)',
    [PAIR.OTHER_PRODUCT]: 'NOT confirmed: the platform lists this SKU\'s rule under another product',
    [PAIR.UNCONFIRMED]: 'NOT confirmed: the product\'s SKU list does not hold this SKU and the SKU has no rule listed',
});

/** What the write does to a target: it creates the rule, adds the alarm type to a rule that holds others, or changes the threshold of a type the rule holds. */
const EFFECT = Object.freeze({ CREATED: 'created-rule', ADDED: 'type-added', CHANGED: 'threshold-changed' });

const summaryOf = (rules) => rules.map((r) => ({ type: r.type, kind: r.kind, threshold: r.threshold }));

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { subject, type, threshold, targets, from } = readTargets(opts); // every usage error is raised here, before the transport exists
    const filterOf = (list) => (subject === 'product' ? { productIds: list.map((x) => x.productId) } : { skuIds: list.map((x) => x.skuId) });
    const ruleOf = (rows, x) => (subject === 'product' ? productRule(rows, x.productId) : skuRule(rows, x.skuId));
    const targetOf = new Map(targets.map((x) => [x.id, x]));
    const kind = KIND_OF_TYPE[type];
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const found = await readAlarmRules(t, site, filterOf(targets), { what: '自定义库存预警规则（写之前）' });
        const observe = (rows, x) => {
            const row = ruleOf(rows, x);
            const mine = row?.rules.find((r) => r.type === type) ?? null;
            // a SKU's rule listed under another product than the pair names is not the rule of that pair
            const paired = row === null || subject !== 'sku' || row.productId === x.productId;
            return { row, paired, threshold: mine?.threshold ?? null, hasType: mine !== null, others: rulesText((row?.rules ?? []).filter((r) => r.type !== type)) };
        };
        const seenOf = new Map(targets.map((x) => [x.id, observe(found.rows, x)]));
        // SKU pairs: the rules list vouches for a pair only through the SKU's own rule. A SKU without one is looked up in its product's preview (the page's SKU picker read, one request per
        // product), so that a pair nobody vouches for is not sent. A read that fails ends the run here, before any write.
        const listed = new Map(); // product id -> the SKU ids its preview lists
        if (subject === 'sku') {
            const unvouched = [...new Set(targets.filter((x) => seenOf.get(x.id).row === null).map((x) => x.productId))];
            const reads = await mapLimit(unvouched, (productId) => readSkuPrices(t, site, productId));
            unvouched.forEach((productId, i) => listed.set(productId, new Set(reads[i].skus.map((sku) => sku.skuId))));
        }
        const pairOf = (x, seen) => {
            if (subject !== 'sku') return null;
            if (seen.row !== null) return seen.paired ? PAIR.RULE : PAIR.OTHER_PRODUCT;
            return listed.get(x.productId)?.has(x.skuId) ? PAIR.SKU_LIST : PAIR.UNCONFIRMED;
        };
        const limit = MAX_ENTRIES[subject];
        const effectOf = (seen) => (seen.row === null ? EFFECT.CREATED : seen.hasType ? EFFECT.CHANGED : EFFECT.ADDED);
        // Which targets can be written, and which cannot share the request: one alarm_setting list serves the whole batch, so the first target that will be written defines it.
        const blockedOf = new Map();
        let reference = null;
        for (const x of targets) {
            const seen = seenOf.get(x.id);
            const why = [];
            const basis = pairOf(x, seen);
            if (basis === PAIR.OTHER_PRODUCT) why.push(`the platform lists SKU ${x.skuId} under another product than the one given`);
            if (basis === PAIR.UNCONFIRMED) {
                why.push(`SKU ${x.skuId} is not among the SKUs the product given lists (the product preview the page's own SKU picker reads: \`fxg sku-prices\`) and has no rule listed under it: `
                    + 'the pair is not one the page would send, so it is not sent');
            }
            const entries = settingsFor(seen.row, type, threshold);
            if (entries.length > limit) {
                why.push(`the request would carry ${entries.length} alarm types; the page's own form takes at most ${limit} for a ${subject === 'product' ? 'product' : 'SKU'} `
                    + `(this rule holds ${rulesText(seen.row.rules)}): a list the page never sends, and one alarm type alone would risk the others`);
            }
            if (why.length === 0 && seen.threshold !== threshold) {
                if (reference === null) reference = { id: x.id, others: seen.others };
                else if (seen.others !== reference.others) {
                    why.push(`its other alarm type(s) (${seen.others || 'none'}) differ from those of target ${reference.id} (${reference.others || 'none'}): one request carries one alarm_setting list `
                        + 'for every target, and a platform that replaces a rule\'s whole list would drop what differs; run it on its own');
                }
            }
            if (why.length) blockedOf.set(x.id, why);
        }
        const effect = {};
        const previewDetailOf = (seen, how, basis) => {
            const carried = seen.others === '' ? '' : `; the request carries the rule's other alarm type(s) as they are: ${seen.others}`;
            const pair = basis === null ? '' : `; the <product>:<SKU> pair is confirmed by ${PAIR_TEXT[basis]}`;
            if (how === EFFECT.CREATED) return `creates the rule (the target has none); the request carries only this alarm type${pair}`;
            if (how === EFFECT.ADDED) {
                return `adds ${kind} to the target's existing rule (now ${rulesText(seen.row.rules)})${carried}. This tool cannot remove one alarm type again: \`fxg stock-alarm-delete\` deletes the WHOLE rule${pair}`;
            }
            return `changes the ${kind} threshold${carried}${pair}`;
        };
        const plans = targets.map((x) => {
            const seen = seenOf.get(x.id);
            const blocked = blockedOf.get(x.id);
            // "already at the requested value" is only true of the rule of THIS pair: a rule the platform lists under another product holding the same number is not it
            const noChange = seen.paired && seen.threshold === threshold;
            const how = effectOf(seen);
            if (!noChange && blocked === undefined) effect[x.id] = how;
            return {
                id: x.id, current: seen.threshold ?? NONE, desired: threshold, noChange,
                ...(blocked ? { blocked } : { previewDetail: previewDetailOf(seen, how, pairOf(x, seen)) }),
                approvedCurrent: from === null ? undefined : from,
                watched: { others: seen.others },
                conflictCheck: async () => {
                    const again = observe((await readAlarmRules(t, site, filterOf([x]), { what: '自定义库存预警规则（写之前再读一次）' })).rows, x);
                    // the other types are part of the request: if they moved since the plan was read, the list we would send is stale
                    if (again.others !== seen.others) {
                        return { value: again.threshold ?? NONE, conflictDetail: `the rule's other alarm type(s) changed after the plan was read (were ${seen.others || 'none'}, now ${again.others || 'none'}): they are part of the request, so it was not sent` };
                    }
                    return again.threshold ?? NONE;
                },
            };
        });
        const specOf = (accepted) => ({
            subject, type, threshold, targets: accepted.map((p) => targetOf.get(p.id)),
            settings: settingsFor(seenOf.get(accepted[0].id).row, type, threshold), // every accepted target holds the same other types, so the first one's list serves all
        });
        const added = () => Object.keys(effect).filter((id) => effect[id] === EFFECT.ADDED);
        if (!opts.execute && added().length) {
            ctx.note?.(`note: an alarm type would be ADDED to a rule that already held another alarm type (target(s) ${added().join(', ')}): this tool cannot remove a single alarm type again — \`fxg stock-alarm-delete\` deletes the whole rule (see restoreNote).`);
        }
        const misfiled = new Set(); // SKU targets whose rule the read-back found under another product than the pair names
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: subject === 'product' ? 'product_id' : 'sku_id', endpointName: PATH, attempts: () => writeAttempts(t), maxTargets: MAX_TARGETS, restorable: true,
            watchFields: ['others'], readValue: (row) => row.threshold,
            describeRequest: (accepted) => ({ method: 'POST', path: PATH, query: ORDER_QUERY, body: batchEditBody(specOf(accepted)) }),
            send: (accepted) => sendWrite(t, site, batchEditRequest(site, specOf(accepted))),
            verify: async (asked) => {
                const again = await readAlarmRules(t, site, filterOf(asked.map((p) => targetOf.get(p.id))), { what: '自定义库存预警规则（读回）' });
                return new Map(asked.map((p) => {
                    const seen = observe(again.rows, targetOf.get(p.id));
                    // the rule of another product is not the rule that was asked for: no value read
                    if (!seen.paired) misfiled.add(p.id);
                    return [p.id, { threshold: seen.paired ? seen.threshold : null, others: seen.others }];
                }));
            },
        });
        // What can be undone, per target that was (or may have been) written: said on the row itself, not only in a note.
        const written = new Set([OUTCOME.VERIFIED_SUCCESS, OUTCOME.ACCEPTED_UNVERIFIED, OUTCOME.INDETERMINATE, OUTCOME.OBSERVED_DESIRED_STATE, OUTCOME.CHANGED_WITH_SIDE_EFFECT]);
        const addedAndWritten = [];
        for (const it of run.items) {
            if (misfiled.has(it.targetId)) it.detail += ` — the rule of SKU ${it.targetId} was found under another product than the one asked: it is not the rule of the pair that was given`;
            if (!opts.execute || !written.has(it.outcome)) continue;
            const seen = seenOf.get(it.targetId);
            if (effect[it.targetId] === EFFECT.CREATED) {
                it.undo = 'this run created the rule: `fxg stock-alarm-delete` removes it';
            } else if (effect[it.targetId] === EFFECT.ADDED) {
                addedAndWritten.push(it.targetId);
                it.undo = `no single-type undo with this tool: \`fxg stock-alarm-delete\` deletes the WHOLE rule, including the ${rulesText(seen.row.rules)} that was there before; to go back, delete the rule and `
                    + 'create it again type by type from rulesBefore with this command';
            }
        }
        if (opts.execute && addedAndWritten.length) {
            ctx.note?.(`note: an alarm type was ADDED to a rule that already held another alarm type (target(s) ${addedAndWritten.join(', ')}): this tool cannot remove a single alarm type again — \`fxg stock-alarm-delete\` deletes the whole rule (see restoreNote and each row's undo).`);
        }
        return finishWrite({
            site, command: 'stock-alarm-set', execute: opts.execute, run, ctx,
            extra: {
                subject, rule: { type, kind, threshold },
                // a SKU pair as it goes out (the printed request masks the product id) and what vouched for it
                ...(subject === 'sku' ? { skuPairs: Object.fromEntries(targets.map((x) => [x.skuId, { productId: x.productId, confirmedBy: PAIR_TEXT[pairOf(x, seenOf.get(x.id))] }])) } : {}),
                effect,
                rulesBefore: Object.fromEntries(targets.filter((x) => seenOf.get(x.id).row !== null).map((x) => [x.id, summaryOf(seenOf.get(x.id).row.rules)])),
                requestContentType: 'application/json (the page\'s own request; the preview shows the body)',
                evidence: 'B: the request is built from the page\'s code and has not been compared with one captured on the wire; the platform has never been sent it',
                restoreNote: 'a changed threshold (effect "threshold-changed"): run this command again with the old threshold (restore.to) and --from the value written (restore.from). A rule this run CREATED (effect "created-rule") '
                    + 'has no old value: `fxg stock-alarm-delete` removes it. An alarm type this run ADDED to a rule that already held other types (effect "type-added") has no single-type undo here: '
                    + '`fxg stock-alarm-delete` removes the WHOLE rule, including the types that were there before; to go back, delete the rule and create it again type by type (one run of this command '
                    + 'per type) from rulesBefore',
            },
        });
    } finally {
        t.close();
    }
}

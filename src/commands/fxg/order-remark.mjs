// `fxg order-remark` — 订单备注 / 旗帜: set the seller remark and the flag (旗帜, `star`) of orders in the 订单管理 list, the platform's 「添加备注」 / 「修改备注」 / 「批量备注」
// dialog. MODULE-MAP FX-06 (备注/旗帜). WRITE: a preview unless --execute.
//
// AVAILABILITY (2026-09-29): (1) registered-ready and previewable; (2) the execution path is implemented and verified OFFLINE against a fake platform that answers only in shapes the
// page's code (and the captured order list) shows; (3) real execution: not authorized; (4) never executed on the platform, never read back there.
//
// THE FLAG HAS NO ENDPOINT OF ITS OWN. Every place of the order pages that sets a flag opens this same dialog: the modules that import it (ffa-order, module 48371 =
// async/7828.2d1dbee3.js) are the row's remark cell (3041.97230cd6.js @23782, whose 「添加备注」 / 「修改备注」 action passes `{orderIds:[id], orderRemarkInfo:{star, remark}}`, @24352), the order
// card's remark component (5473.1285ca6a.js @3595; its flag icon and pencil are the same button) and the list's batch button (9444.d0009c93.js @2421); the cards of 7375.a765f0c3.js @29095 and
// 9465.4b50663b.js @7469 only hand their `star` and `remark` to those components. The dialog's form has the flag (`star`, 「订单标记」, a radio group over [0,5,4,3,2,1]) and the remark
// (`seller_words`, 「备注内容」) in ONE request, so a flag change is this request with the remark written back as it was read.
//
// EVIDENCE GRADE B. The request is the one the 订单管理 page's own code builds; nothing of it has been captured on the wire
// (capture sheet W2-FX-06-01 in the handoff). Read in the local script store (ffa-order, 2026-09-29):
//   - the modal (7828.2d1dbee3.js, module 48371, raw offsets 1200-6300): a form with `star` (订单标记, a radio group over
//     `I=[0,5,4,3,2,1]`, initial value the order's own flag or 0), `overwrite` (覆盖方式: false 「不覆盖已有内容」 / true
//     「覆盖已有内容」, initial false — this item exists only when SEVERAL orders are selected) and `seller_words` (备注内容,
//     `rules:[{max:500,message:"备注信息不能超过500个字"}]`, initial the order's own remark). On OK:
//       `p=void 0===_||_` (overwrite is true when the form has no such item, i.e. for a single order) and
//       `(0,v.bE)(N?u.fI:"/order/taftersale/addRemark",(0,t._)((0,o._)((0,t._)({},i),{overwrite:p,order_id:w.join(",")}),N?{seller_words:g}:{remark:g,process_type:1}),{dataType:"formData"})`
//     where N is the order list's (not the after-sale) scene, i = the form's values (star, seller_words, overwrite) and w = the
//     ids of the selected orders (197.baae0e9d.js raw offset 24534: `"shop_order_id"in e?e.shop_order_id:e.order_id`). The page
//     refuses to save an unchanged single order (「备注信息未修改，保存失败」). A third scene of the same modal, `manualOrderRemark`
//     (raw offset 3165: `P=N&&void 0!==B&&B`), sends another request for 手工单 instead (`{manual_order_nos, add_seller_words, seller_words,
//     add_star, star, overwrite}`, path in the write ledger as W2-FX-06-06); no script of the store sets that option, so what the order
//     LIST passes is not seen: a capture that shows the manual-order request for an ordinary order would disprove this command.
//   - the path (6672.daa704c6.js, module 54601, raw offset ~4180): `r="/api/order/addremarks"`.
//   - the request class (main.e778811b.js: `T.setCommonData({_bid:(0,s.mV)(),aid:4272})` raw offset 38634, the post helper K at 41547
//     with dataType "json" unless the caller says "formData", the class's `post` at 207850): `dataType:"formData"` sends the body
//     as a STRING made by the page's form encoder (product-shelf-form.mjs) and puts appid, __token, _bid, aid and _lid on the query and
//     into the body (the captured POST /api/order/searchConfig shows the same keys in its query and JSON body). appid, _bid and aid
//     are content and are sent; `__token` (the app's session token, fetched with GET /common/index/index and renewed on the platform's invalid-token code: main.e778811b.js @140848)
//     and `_lid` are the request class's own and are NOT sent by this tool (the order reads are answered without them; whether this write needs them is not known — a refusal
//     comes back as the platform's words); the signing SDK adds a_bogus / verifyFp / fp on the way out and the transport the anti-forgery header.
//     The request class's own parts are what this command's result (`evidence.notSent`, ORDER_PAGE_ONLY) and its help (NOT_SENT_HELP) name, as every goods write of this loop does: the class's
//     `addGlobalParams` (main.e778811b.js @205383) merges `getDefaultData()` (which holds `__token` once `setDefaultData({__token})` ran: @140848), `getCommonData()` and `_lid`, and its
//     `get` (@207358) puts them on the URL; unlike the goods app's class it sets no X-TT-From-* header (none of that name in main.e778811b.js).
//   - the content type: axios 0.x puts `Content-Type: application/x-www-form-urlencoded` on a POST whose data is a string
//     (lib-axios.585a52a5.js, defaults.headers.post): that is what is sent.
// Request: POST /api/order/addremarks?appid=1&_bid=ffa_order&aid=4272, form body
//   star=<0..5>&seller_words=<text>&overwrite=true&order_id=<id>[,<id>…]&appid=1&_bid=ffa_order&aid=4272.
// `overwrite` is always true: the desired state is the exact flag and remark after the write (the single-order page always
// overwrites; the batch page offers 「覆盖已有内容」). One request sets ONE flag and ONE remark for all its orders.
//
// Format constraints the page enforces, so they are checked before anything is sent: star is one of 0..5 (the radio options),
// seller_words at most 500 characters, counted the way the page counts (remarkLength): NOT the UTF-16 length of a JavaScript string. The form's rule `{max:500,…}` (async/7828.2d1dbee3.js @2585)
// runs through async-validator's `range` rule, which counts a string as `value.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g,"_").length` (ffa-order async/6215.27bede72.js, `range` @600725, the count @601018),
// so a surrogate pair (an emoji) is ONE character, and the dialog's own counter (`limit:500`, @1144; the TextArea of async/3442.388f54b9.js counts `[...value].length` @33700) counts code points
// too: 300 emoji are 300 characters for the page. What the platform itself accepts beyond the page's own check is not known (a refusal comes back as its words). They are checked for the part written back as it was read too: an order that
// reads a flag outside 0..5, or a remark over 500 characters, which this run would send unchanged (the part was not asked for) is blocked — the
// page's own form could not send it — while asking for that part explicitly, or an order that needs no change, is not affected. A limit on the number
// of orders per request was not found in the page's code; MAX_ORDERS is this tool's own ceiling (the order list shows at most one page of orders, and
// every target is read before, and again after, the write), not a platform rule.
//
// The platform's own gate. The order list's row carries `action_map` (captured: an object whose entries are action descriptors — contactBuyer, editAddress, remark,
// ship, viewOrder, reship, upload_extra_package, viewExpress; 3 of 3 rows have a remark entry). The page offers 「添加备注」 / 「修改备注」 only when that map has a remark
// entry (ffa-order async/3149.1275f400.js, module 1920, exports at @13376: `t.d(n,{WL:function(){return i},sO:function(){return r}});var r=function(e,n){return!!(n.action_map||{})[e]}`; the row's remark cell attaches
// the dialog only then: async/3041.97230cd6.js @24274 `(0,c.sO)("remark",{action_map:d})?(0,u.default)({orderIds:[s],orderRemarkInfo:{star:n,remark:t},refresh:f}):{}`).
// An order whose map is there and has no remark entry is blocked, like the recycle bin's `operations` gate: the platform's own word that the action is not offered. A row
// without a map says nothing, and that is not a refusal.
//
// A part of the request that comes from the read is a guarded baseline. With one order and only --star or only --remark, the part not asked for is written back as it
// was read, so the run treats what it read as the approved current state when the caller gave none: the base re-reads the order just before the send, and an order
// that changed in between (a colleague's edit) is STATE_CONFLICT and is not written over.
//
// Answer. The page reads no per-order result: the request class resolves when the business code is 0 and the modal says
// 「备注信息提交成功」. What the answer's data looks like (and whether it names orders) is NOT known, so the base's default contract
// is used (no per-target list is assumed): an accepted answer only means "accepted", and what the independent read-back
// (`fxg order-remarks`: the order list's `remark` and `star` of the row) shows decides VERIFIED_SUCCESS.
//
// The state of an order is the text {"star":<n>,"remark":"<text>"} (currentValue, desiredValue, restore.to / restore.from and the
// agreement's to / from are all that text), so a run's `restore` is an agreement for the same command — when every order read the SAME state.
// Restore = the same command with the previous state and the state it wrote as the approved current value. One request sets ONE flag and ONE
// remark, so orders that read different states before a batch cannot go back in one request: the command refuses an agreement whose targets
// ask for different states, and the result lists `restoreByState` — the restore grouped by the state each order read, one agreement per state —
// each of which is run on its own. That reader asks only for states the page's own form can send (a flag 0..5, a remark of at most 500 characters), so an order that READ a state outside
// them (a run that asks for both parts writes it anyway) has NO restore: `restoreRefusal` says why, the order's item carries `restore: null` and a `restoreNote`, the run's `notes` (and
// stderr) name the orders, and what each read stays in `currentValue` for whoever puts it back by hand — a restore is never advertised that this same command would refuse.
//
// Not verified (needs the operator's change captured): the request on the wire (method, path, query, form body, content type,
// encoding of the remark), that the platform accepts overwrite=true with several orders, what the answer contains, that star
// keeps its 0..5 meaning in the list row, that the read-back sees the change at once. Orders older than six months are not
// reachable by the reader (they are reported as not found and never sent).

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_HELP, AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { readOrderRow } from './order-remarks.mjs';
import { formPost } from './product-shelf-form.mjs';

export const MAX_ORDERS = 20;
export const MAX_REMARK = 500;

/** What the page's own order request has and this tool's does not (see the header): the machine-readable form, in `evidence.notSent` of every result. */
export const ORDER_PAGE_ONLY = 'the __token and _lid (query and body) that the order app\'s request class adds to every request of the page: this tool sends neither; whether a write needs them is not known';
/** The same, as the paragraph this command's help carries (before its availability line). */
export const NOT_SENT_HELP = 'Not sent, unlike the page\'s own request: the request class\'s __token and _lid (query and body); whether the platform requires either of them for a write is not known (a refusal comes back as its own words, FAILED, and is never retried).\n';

/**
 * The length of a remark as the page counts it (the page's rule `{max:500}` is async-validator's `range`, see the header): a surrogate pair is ONE character, so 300 emoji are 300 characters
 * although their UTF-16 length is 600; a lone surrogate counts as one, like any other character.
 */
export const remarkLength = (text) => text.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '_').length;

const PATH = '/api/order/addremarks';
const QUERY = { appid: '1', _bid: 'ffa_order', aid: '4272' };

export const options = {
    'order-id': { type: 'string' }, star: { type: 'string' }, remark: { type: 'string' },
    'from-star': { type: 'string' }, 'from-remark': { type: 'string' },
    ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy fxg order-remark — set the seller remark and the flag of orders, 订单备注 / 旗帜 (WRITE: a preview unless --execute)

  --order-id <a,b,…>   the orders (shop order ids, digits), at most ${MAX_ORDERS}
  --star <0-5>         the flag to set (0 = none); the page's radio offers exactly 0..5
  --remark <text>      the seller remark to set, at most ${MAX_REMARK} characters (counted as the page counts: an emoji is one character); "" clears it
                       One order: give --star, --remark or both; the part you leave out is written back as it was read a moment
                       before. Several orders: give both (one request sets one flag and one remark for all of them).
  --from-star <n> --from-remark <text>
                       (optional, together) the approved CURRENT state of every target (what the order reads now, as the preview
                       shows it): an order that no longer reads it is not written (STATE_CONFLICT)
${AGREEMENT_HELP}                       For this command "to" and "from" are the state as JSON text: {"star":3,"remark":"…"};
                       every target of one agreement must ask for the same "to" (one request).
${WRITE_HELP}  --no-open            do not open a background tab when no 抖店 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 订单管理 › 添加备注 / 修改备注 / 批量备注 (the flag icons open the same dialog: the flag is the \`star\` field of this one request, there is no other flag endpoint),
POST /api/order/addremarks with the page's own form body and overwrite=true, sent ONCE and never retried. The remark can be printed on the shipping label and shown to the consumer
(the dialog says so); it is the SELLER's remark, not the buyer's message. The page transport is the way this write was designed for (the page adds its signature and anti-forgery
header); over HTTP it is unverified, so --transport http is refused. Every target is read first (\`fxg order-remarks\`'s read: the order list with order_id) and read
back afterwards; an order the list does not find (older than six months, or the filter did not answer) is never sent.
Restore = the same command with --star / --remark set to the values it read before and --from-star / --from-remark set to
the state it wrote. The run's \`restore\` is that agreement when every order read the same state; orders that read different states cannot go back in one request (one flag, one remark), so the
result also lists restoreByState: one agreement per previous state, each run on its own with --agreement. An order that READ a state the page's own form could not send (a flag outside 0..5, a
remark over ${MAX_REMARK} characters) is written when both parts are asked for but has no restore (this command takes only states the form can send): its item says so and what it read stays in
currentValue. An order whose own action_map does not offer the remark action (the page then does not
show 「添加备注」 / 「修改备注」) is not written; nor is an order that this run would write back unchanged where the page's form could not send it (a flag outside 0..5 or a remark over 500
characters). With one order and only --star or only --remark, the order is re-read just before the send and one that changed since is STATE_CONFLICT. Outcomes: VERIFIED_SUCCESS only when
the read-back shows the requested flag and remark; ACCEPTED_UNVERIFIED / OBSERVED_DESIRED_STATE / INDETERMINATE mean read the order before acting;
FAILED = the platform said no; STATE_CONFLICT = the approved state no longer holds.
${NOT_SENT_HELP}Availability: registered and previewable; execution path verified offline against a fake platform; the request is built from the page's code (grade B) and has not been seen on the
wire; not executed on the platform. Not covered: manual (offline) orders (a different request, addManualOrderRemarks) and the after-sale order's remark (another endpoint and another object).
`;

/** The state of an order as text: the value the plans, the read-back, the restore and the agreement all use. */
export function stateText(star, remark) {
    return JSON.stringify({ star, remark });
}

function checkStar(value, label) {
    if (!Number.isInteger(value) || value < 0 || value > 5) throw usageError(`${label} must be a whole number from 0 to 5 (the page's flag options; got ${JSON.stringify(value)})`);
    return value;
}

function checkRemark(value, label) {
    if (typeof value !== 'string') throw usageError(`${label} must be text`);
    const length = remarkLength(value);
    if (length > MAX_REMARK) throw usageError(`${label} is ${length} characters; the page allows at most ${MAX_REMARK} (「备注信息不能超过500个字」)`);
    return value;
}

/** The flag to REQUEST, from a flag option: one digit, 0..5 (the page's radio options). */
function parseStar(text, name) {
    if (!/^\d$/.test(String(text))) throw usageError(`--${name} must be a whole number from 0 to 5 (got "${String(text).slice(0, 20)}")`);
    return checkStar(Number(text), `--${name}`);
}

/** The APPROVED CURRENT flag (--from-star): whatever whole number the order can read; the page's options limit what is requested, not what exists. */
function parseCurrentStar(text) {
    if (!/^\d{1,6}$/.test(String(text))) throw usageError(`--from-star must be the flag the order reads now, a whole number (got "${String(text).slice(0, 20)}")`);
    return Number(text);
}

/**
 * A state written as JSON text ({"star":n,"remark":"…"}), checked; a usage error naming `label` for anything else. The state to
 * REQUEST (`requested`) must also fit the page's format rules (flag 0..5, remark at most 500 characters); an approved CURRENT state
 * only has to be a whole-number flag and a text remark (it is what the order reads, not what the page would let anyone set).
 */
export function parseState(text, label, { requested = true } = {}) {
    let value;
    try {
        value = JSON.parse(text);
    } catch {
        throw usageError(`${label} is not the state as JSON text ({"star":<0-5>,"remark":"<text>"})`);
    }
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw usageError(`${label} must be a JSON object {"star":<0-5>,"remark":"<text>"}`);
    const keys = Object.keys(value).sort();
    if (keys.length !== 2 || keys[0] !== 'remark' || keys[1] !== 'star') throw usageError(`${label} must have exactly the keys "star" and "remark"`);
    if (requested) return { star: checkStar(value.star, `${label}: "star"`), remark: checkRemark(value.remark, `${label}: "remark"`) };
    if (!Number.isSafeInteger(value.star) || value.star < 0) throw usageError(`${label}: "star" must be a whole number of 0 or more`);
    if (typeof value.remark !== 'string') throw usageError(`${label}: "remark" must be text`);
    return { star: value.star, remark: value.remark };
}

/**
 * Why the platform's own action list refuses the remark action for an order row, or undefined (see the header): only a DECLARED absence — `action_map` is an object and has no
 * truthy `remark` entry — is a refusal. A row without a map (or with something that is not one) says nothing, and that is never a refusal.
 */
export function remarkActionRefusal(row) {
    const map = row.action_map;
    if (map === null || typeof map !== 'object' || Array.isArray(map)) return undefined;
    if (Object.hasOwn(map, 'remark') && map.remark) return undefined;
    return 'the order row\'s own action_map does not offer the remark action (the page shows 「添加备注」 / 「修改备注」 only when action_map.remark is there)';
}

/**
 * Why the part of the request that is written back as it was read is one the page's own form could not send, or undefined. `asked` is what the caller gave ({ star?, remark? }):
 * only a part that was NOT asked for comes from the read, and the requested parts were checked when the options were read (checkStar, checkRemark).
 */
export function writeBackRefusal(row, asked) {
    if (asked.star === undefined && !(row.star >= 0 && row.star <= 5)) {
        return `the flag this order reads (${row.star}) is not one of the page's flag options 0..5; this run does not ask to change it, so it would write it back unchanged, which the page's own form could not send: give --star to set it`;
    }
    if (asked.remark === undefined && remarkLength(row.remark) > MAX_REMARK) {
        return `the remark this order reads is ${remarkLength(row.remark)} characters; the page's dialog allows at most ${MAX_REMARK} (「备注信息不能超过500个字」), so writing it back unchanged with a new flag would send what the page's own form refuses: give --remark to replace it`;
    }
    return undefined;
}

/**
 * Why a state an order READ cannot be taken back as an agreement by this same command, or undefined when it can. This command asks only for states the page's own form can send (the
 * agreement reader is parseState with `requested`: checkStar and checkRemark), so a previous state outside them — a flag that is not one of 0..5, a remark over MAX_REMARK characters — has no
 * restore. The flag is judged first. The two agree on every edge (a test runs both): restoreRefusal(state) is undefined exactly when the reader takes that state as a `to`.
 */
export function restoreRefusal(state) {
    if (!Number.isInteger(state.star) || state.star < 0 || state.star > 5) return `the flag it read (${state.star}) is not one of the page's flag options 0..5`;
    if (typeof state.remark !== 'string') return 'the remark it read is not text';
    if (remarkLength(state.remark) > MAX_REMARK) return `the remark it read is ${remarkLength(state.remark)} characters and the page's dialog allows at most ${MAX_REMARK}`;
    return undefined;
}

/**
 * The run's restore grouped by the state each order read before the write: ONE agreement per state, because one request sets one flag and one remark (the command refuses an agreement whose
 * targets ask for different states). Orders that read the same state share a group; the groups keep the order in which their states first appear. Every group's `agreement` is for this same command.
 */
export function restoreGroups(restore) {
    const groups = new Map();
    for (const r of restore) {
        if (typeof r.to !== 'string') continue;
        const targets = groups.get(r.to) ?? [];
        targets.push({ id: r.targetId, to: r.to, from: r.from });
        groups.set(r.to, targets);
    }
    return [...groups].map(([to, targets]) => ({ orders: targets.map((t) => t.id), to, agreement: { targets } }));
}

/** The fields the page's request carries for these orders (see the header): the preview shows this, the send encodes it. */
export function remarkFields(orderIds, want) {
    return { star: want.star, seller_words: want.remark, overwrite: true, order_id: orderIds.join(','), appid: 1, _bid: 'ffa_order', aid: 4272 };
}

/** The request to send for these orders. */
export function remarkRequest(site, orderIds, want) {
    return formPost({ site, path: PATH, query: QUERY, fields: remarkFields(orderIds, want) });
}

/**
 * What to do to which orders, from the options or the agreement, before anything is opened. `want` is the fixed state (both parts
 * known: several orders, or an agreement) or the parts asked for ({ star?, remark? }, one order: the rest comes from the read).
 */
function readTargets(opts) {
    const flagged = ['order-id', 'star', 'remark', 'from-star', 'from-remark'].filter((k) => opts[k] !== undefined);
    if (opts.agreement !== undefined) {
        if (flagged.length) throw usageError(`give --agreement or --order-id/--star/--remark, not both (also given: ${flagged.map((k) => `--${k}`).join(', ')})`);
        const targets = readAgreement(opts.agreement, { max: MAX_ORDERS }).map((t) => {
            if (typeof t.to !== 'string') throw usageError(`agreement target ${t.id}: "to" must be the state as JSON text`);
            if (t.from !== null && typeof t.from !== 'string') throw usageError(`agreement target ${t.id}: "from" must be the state as JSON text`);
            return { id: t.id, want: parseState(t.to, `agreement target ${t.id}: "to"`), approved: t.from === null ? null : parseState(t.from, `agreement target ${t.id}: "from"`, { requested: false }) };
        });
        const first = stateText(targets[0].want.star, targets[0].want.remark);
        const other = targets.find((t) => stateText(t.want.star, t.want.remark) !== first);
        if (other) throw usageError(`the agreement asks for different states (target ${targets[0].id} and ${other.id}): one request sets one flag and one remark, so run the command once per state (a run's restoreByState lists the way back as one agreement per state)`);
        return { targets };
    }
    const ids = parseIdList(opts['order-id'], { name: 'order-id', max: MAX_ORDERS });
    if (opts.star === undefined && opts.remark === undefined) throw usageError('give --star, --remark or both (or --agreement)');
    const star = opts.star === undefined ? undefined : parseStar(opts.star, 'star');
    const remark = opts.remark === undefined ? undefined : checkRemark(opts.remark, '--remark');
    if (ids.length > 1 && (star === undefined || remark === undefined)) {
        throw usageError('with several orders give both --star and --remark: one request sets one flag and one remark for all of them, and the part you leave out would differ per order');
    }
    if ((opts['from-star'] === undefined) !== (opts['from-remark'] === undefined)) throw usageError('--from-star and --from-remark go together (the approved state is both)');
    const approved = opts['from-star'] === undefined ? null : { star: parseCurrentStar(opts['from-star']), remark: opts['from-remark'] };
    return { targets: ids.map((id) => ({ id, want: { star, remark }, approved })) };
}

export async function run(opts, ctx) {
    const site = SITES.fxg;
    const { targets } = readTargets(opts); // every usage error is raised here, before the transport exists
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const rows = await mapLimit(targets, (target) => readOrderRow(t, site, target.id));
        const wants = new Map();
        const before = new Map(); // order id -> the flag and remark the order read before the write (what a restore would ask for)
        const plans = targets.map((target, i) => {
            const row = rows[i];
            if (row === null) {
                return {
                    id: target.id, current: '(not found)', desired: null, located: false,
                    previewDetail: 'the order list holds no such order (the page\'s 近6个月订单 window: older orders are not reachable); nothing is sent for it',
                };
            }
            const want = { star: target.want.star ?? row.star, remark: target.want.remark ?? row.remark };
            wants.set(target.id, want);
            before.set(target.id, { star: row.star, remark: row.remark });
            const current = stateText(row.star, row.remark);
            const desired = stateText(want.star, want.remark);
            const noChange = current === desired;
            // The platform's own gate, and the page's format rules for the part written back as read: an order that needs no change is never sent, so it is never blocked.
            const blocked = noChange ? undefined : (remarkActionRefusal(row) ?? writeBackRefusal(row, target.want));
            // A part of the request that comes from the read is a baseline the caller did not name: when they gave none, what was read is guarded as if it had been approved.
            const implicit = target.approved === null && (target.want.star === undefined || target.want.remark === undefined);
            return {
                id: target.id, current, desired, noChange,
                ...(blocked !== undefined ? { blocked } : {}),
                approvedCurrent: implicit ? current : (target.approved === null ? undefined : stateText(target.approved.star, target.approved.remark)),
                conflictCheck: async () => {
                    const again = await readOrderRow(t, site, target.id);
                    const value = again === null ? null : stateText(again.star, again.remark);
                    if (implicit && value !== null && value !== current) {
                        return { value, conflictDetail: 'the order changed between the read and the send: the part of the request that was to stay as it was would overwrite the change, so nothing was sent for it. Read it again and run it again.' };
                    }
                    return value;
                },
            };
        });
        // One request, one flag and one remark: every order that is sent is asked for the same state.
        const wantOf = (accepted) => wants.get(accepted[0].id);
        const run = await runWritePlan({
            execute: opts.execute, plans, idKind: 'order_id', endpointName: PATH, attempts: () => writeAttempts(t), maxTargets: MAX_ORDERS, restorable: true,
            describeRequest: (accepted) => ({ method: 'POST', path: PATH, query: QUERY, body: remarkFields(accepted.map((p) => p.id), wantOf(accepted)) }),
            send: (accepted) => sendWrite(t, site, remarkRequest(site, accepted.map((p) => p.id), wantOf(accepted))),
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => {
                const row = await readOrderRow(t, site, p.id);
                return [p.id, row === null ? null : stateText(row.star, row.remark)];
            })),
        });
        // A restore is an agreement for THIS command, and its reader takes only states the page's own form can send. An order that read a state outside them (a flag not in 0..5, a remark over
        // 500 characters) was written when both parts were asked for, but the way back to it is not an agreement this command accepts: it is withdrawn, and the run says so instead of
        // advertising a restore that the same command refuses. What the order read stays in currentValue for whoever puts it back by hand.
        const withdrawn = [];
        for (const it of run.items) {
            if (it.restore === undefined || it.restore === null) continue;
            const why = before.has(it.targetId) ? restoreRefusal(before.get(it.targetId)) : undefined;
            if (why === undefined) continue;
            it.restore = null;
            it.restoreNote = `no restore for this order: ${why}; this command asks only for states the page's own form can send, so it does not take such a state back as an agreement (what the order read is in currentValue)`;
            withdrawn.push(it.targetId);
        }
        if (withdrawn.length > 0) {
            run.restore = run.restore.filter((r) => !withdrawn.includes(r.targetId));
            run.notes = [...(run.notes ?? []), `no restore for ${withdrawn.length} order(s) (${withdrawn.join(', ')}): the state they read before the write is one the page's own form cannot send (a flag outside 0..5, a remark over ${MAX_REMARK} characters), and this command does not take such a state back as an agreement; what each read is in items[].currentValue`];
        }
        const groups = restoreGroups(run.restore);
        const restoreNote = groups.length > 1
            ? 'these orders read different states before the write, and one request sets one flag and one remark: run this command once per group of restoreByState, each with its own --agreement <file> (the flat restore list is not one agreement for them)'
            : undefined;
        if (restoreNote !== undefined) ctx.note?.(`note: ${restoreNote}`);
        return finishWrite({
            site, command: 'order-remark', execute: opts.execute, run, ctx,
            extra: {
                requestContentType: 'application/x-www-form-urlencoded (the page\'s own form encoding; the preview shows the fields)',
                platformFunction: '订单管理 › 添加备注 / 修改备注 / 批量备注 (POST /api/order/addremarks): the remark (seller_words) and the flag (star) in one request',
                evidence: { grade: 'B', wire: 'the request has not been seen on the wire', built: 'from the page\'s own front-end code', notSent: ORDER_PAGE_ONLY },
                undo: 'restore is an agreement for this same command: the flag and remark each order read before, with the state written as the approved current one — it holds orders that read the same state; when they read different states, restoreByState lists one agreement per state, each run on its own; an order whose previous state the page\'s own form could not send (a flag outside 0..5, a remark over 500 characters) has no restore (its restoreNote says so; what it read is in currentValue)',
                restoreByState: groups,
                ...(restoreNote !== undefined ? { restoreNote } : {}),
            },
        });
    } finally {
        t.close();
    }
}

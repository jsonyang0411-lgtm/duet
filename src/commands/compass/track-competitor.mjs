// `compass track-competitor` (WRITE): add one competitor shop or competitor product to 罗盘's tracking (加入追踪 / 加入竞对) — CP-14.W01.
//
// PLATFORM FUNCTION: 罗盘 › 市场 (竞争与机会) — the 加入追踪 button of a shop row on the 店铺榜 (/shop/chance/rank-shop; in the home page's
// ranking card) and the 加入竞对 button of a product row on the 商品榜 (/shop/chance/rank-product). STATE CHANGE the platform makes: the
// shop / product becomes one of this shop's competitors (it appears in the competitor shop list / competitor product list, 生效中); the
// platform keeps quotas for it (permission_detail carries competitor limits and modify counters; what consumes the counters was not found).
// No product, price, stock or campaign of this shop is touched. It adds a row to a tracking list; removing it again is a different request
// that no code read so far shows (see RESTORE).
//
// AVAILABILITY (four separate levels): (1) registration-ready and previewable; (2) execution path verified OFFLINE against a stand-in
// platform that answers only in shapes the page's code shows; (3) real execution authorized: no; (4) really executed and independently
// read back: no. EVIDENCE GRADE of the request: B (built from the page's own front-end code, cited below); no write was seen on the wire.
// It takes competitor shops (competition_type 1) and competitor products (2) only: for accounts (3) and live rooms (4) no list of what is
// tracked was ever captured, so no read-back exists.
//
// THE REQUEST, as the page's code builds it (public bundles, 2026-09-29, through the local bundle store). The "加入追踪" button of a shop
// row (compass/shop_home/static/js/async/shop_home.cb4bfbe2.js @557337) and the "加入竞对" button of a product row
// (shop_market/static/js/1244.608677c8.js @55501) both run
//     e={competition_type:t.length>0&&void 0!==t[0]?t[0]:tQ.Shop,target_id:t.length>1?t[1]:void 0,status:1},[4,(0,tJ.X$U)(e).catch(function(){})]
//     …if(null==(n=i.sent())?void 0:n.data)return …success("加入追踪成功"),[2,!0];return[2,!1]
// with `tJ=t(73071)`, competition_type from the enum {Shop:1, Product:2, Account:3, LiveRoom:4} (shop_home @556630: `tQ=((_={})[_.Shop=1]=
// "Shop",_[_.Product=2]="Product",_[_.Account=3]="Account",_[_.LiveRoom=4]="LiveRoom",_)`), target_id the shop's shop_id / the product's
// product_id (the page passes `shop.shop_id` / the row's product id — text), and status the constant 1. In module 73071
// (shop_home/static/js/7040.0167ca56.js) `X$U` exports the binding of
//     o("/compass_api/shop/common/competition/set_competition_item_status","POST",{caught:!1,silent:!1})   (content/static/js/4717.a7be7df9.js @45449)
// whose `o` is the wrapper that hands createHybridRequest the header `"x-e2e-platform":"compass"` (@42457) — the captured
// permission_detail request, declared right after it, carries both x-e2e-platform and Agw-Js-Conv. So: POST
// /compass_api/shop/common/competition/set_competition_item_status, JSON body {"competition_type":1|2,"target_id":"<id>","status":1}
// (the page adds `_lid`, the SDK the signature and anti-forgery header), headers x-e2e-platform: compass and Agw-Js-Conv: str, Content-Type
// application/json (write-common.mjs). The page treats an answer whose `data` is truthy as done and anything else as not done, without
// reading a field: write-common.mjs parseTruthyData. Five buttons (shop / product rows) send the constant 1 in 5 chunks; five more chunks
// reach the same call through the business-chance SDK's `appendTrace` action (content/static/js/async/168.1f1c3057.js @9015:
// `if("appendTrace"===e)…e={competition_type:null==t?void 0:t.competition_type,target_id:null==t?void 0:t.target_id,status:Number(null==t?void 0:t.status)}`),
// which forwards a status from its payload — no value but the button's 1 was ever seen. Only 1 is offered here. The page takes ONE target
// per request, so this command takes one target per run (maxTargets 1).
//
// THE PAGE'S OWN GATE IS NOT CHECKED. The 加入追踪 button is `disabled:"false"===t` and its handler is guarded by `"false"!==t&&(…)`, where
// `t` is the board row's `is_addible` (shop_home.cb4bfbe2.js @557248-557337; the product button of 1244.608677c8.js @55409 is `disabled:!t`,
// same source), and the row carries `not_addible_reason` beside it. The rank boards' rows carry both (extra.is_addible "true" / "false" in
// the shop board; is_addible in the product boards). This command reads the competitor lists, not the boards, so it does NOT know whether the
// page would have enabled the button for the target: it sends the write for any id that is not already in a list. A target the platform
// refuses (your own shop, one already added, a full list …) comes back as FAILED with the platform's words; a target it accepts is added. Pick
// a row whose is_addible is true: `dy compass rank-shop --raw` / `rank-product --raw` / `card-rank --raw` keep every row's extra fields.
//
// AN EXPIRED TARGET. A target that reads `expired` (it is in expired_shop / expired_product) is written like any other: the same request, the same read-back. But that request is
// the BOARD button's, and the page's own words for an expired row are 已失效 — 去竞店管理可再次添加使用 (shop_market/static/js/6179.e53cece4.js, the 竞店列表 dialog): adding an
// expired competitor again is, in the page's words, done on the competitor management page (append_competitor, declared without a call site). Nothing read shows that the
// board button's status 1 revives an expired competitor, so for such a target the run says it is NOT evidenced (EXPIRED_CAUTION: in the result's read.caution and on stderr, preview
// and execute alike); it is not a refusal — the platform may refuse it (FAILED, its own words) or accept it, and only the read-back decides. Refusing such a target here
// would be a rule no evidence asks for (nothing read shows the platform refusing it); the operator decides.
//
// THE READ (pre-read, conflict re-read, read-back): competitors.mjs — the competitor shop list / competitor product list (a target is
// `tracked` when it is in selected_*, `expired` when it is in expired_*, otherwise `not-tracked`) and, once before the write, the
// permission detail (the limits the page prints: 最多支持N个竞店 / 竞品). Their row shapes come from the page's code, never from an answer
// (both captured lists were empty); the shop's limit (total_limit) and the product limit (competitor_product_cnt) are shown, not enforced —
// the page only prints them.
//
// WHAT IS NOT KNOWN (each is a line of the evidence request): the Content-Type on the wire; the shape of a success answer; what the
// platform says at the limit, for an id that is not a shop / product, or for a target already tracked; whether the competitor feature must be
// on (cur_shop_status 1) for a shop to be added — the page shows "请先开启竞店功能" when it is off; whether this consumes the
// competition_*_modify quota permission_detail carries.
//
// RESTORE: none. Stopping tracking is a different request nobody has seen: the code read has no cancel (the direct buttons send status 1
// only; the 竞店管理 page, where a tracked competitor is managed — append_competitor / modify_task_status are declared in the bundles
// without a call site — is not in the bundle store). So `restorable` is false and a run's restore list is empty on purpose: the target is
// removed on the platform's competitor management page by hand. This is an evidence request, not an omission.
// HTTP: never allowed for this command (unverified for writes).

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import {
    AGREEMENT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit, parseIdList, readAgreement,
} from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { readPermission, readProducts, readShops } from './competitors.mjs';
import { mismatch } from './common.mjs';
import { compassWriteRequest, parseTruthyData } from './write-common.mjs';

export const SET_PATH = '/compass_api/shop/common/competition/set_competition_item_status';

/** The competition_type values this command writes, from the page's enum; accounts (3) and live rooms (4) are not offered. */
export const TYPES = Object.freeze({ shop: 1, product: 2 });
export const STATES = Object.freeze({ notTracked: 'not-tracked', tracked: 'tracked', expired: 'expired' });
const STATE_NAMES = Object.freeze({ 'not-tracked': STATES.notTracked, tracked: STATES.tracked, expired: STATES.expired });

/** What the result says about the page's own gate (see the header): never read here, never enforced. */
export const PAGE_GATE = 'the page enables its 加入追踪 / 加入竞对 button only for a board row whose is_addible is true (not_addible_reason says why not); this command reads '
    + 'the competitor lists, not the boards, so that gate is NOT checked — pick a row whose is_addible is true (rank-shop --raw, rank-product --raw and card-rank --raw keep it)';

/** What the result and stderr say of a target that reads EXPIRED (see the header): the request sent for it is the board button's, which the page does not offer for an expired row. */
export const EXPIRED_CAUTION = 'this target reads EXPIRED (已失效). The page\'s own words for an expired competitor are 去竞店管理可再次添加使用 — adding it again is done on the competitor '
    + 'management page (append_competitor), whose request is not in the code read so far. This command sends the same set_competition_item_status request the board buttons send '
    + '(status 1); that this request re-activates an EXPIRED competitor is NOT evidenced: the platform may refuse it (FAILED, its own words in detail) or accept it in a way the '
    + 'read-back does not show as tracked. Only the read-back decides.';

export const options = {
    type: { type: 'string' }, id: { type: 'string' }, from: { type: 'string' }, ...AGREEMENT_OPTIONS, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy compass track-competitor — add one competitor shop or product to 罗盘's tracking (加入追踪 / 加入竞对) (WRITE: a preview unless --execute)

  --type <t>           shop | product (the page's competition_type 1 and 2; accounts and live rooms are not offered)
  --id <id>            the shop id or product id to track (digits; ONE target per run, as the page's request takes one)
  --from <state>       optional: the state you approved it in — not-tracked | tracked | expired. A target that reads differently now is
                       STATE_CONFLICT and nothing is sent.
  --agreement <file>   the written agreement as a JSON file: { "targets": [ { "id": "…", "to": "tracked", "from": "not-tracked", "note": "shop" } ] }.
                       ONE target; "to" is "tracked"; "from" (optional) is not-tracked | tracked | expired; "note" is REQUIRED and names the
                       kind of the target, shop or product — it must equal --type (which is still required), so that an agreement approved
                       for a shop id cannot be run as a product id.
${WRITE_HELP}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: the 加入追踪 button of a shop row on the 店铺榜 / the 加入竞对 button of a product row on the 商品榜 (罗盘 › 市场):
POST /compass_api/shop/common/competition/set_competition_item_status with the body {"competition_type": 1|2, "target_id": "<id>",
"status": 1}. State change: the target is added to this shop's competitor shops / competitor products (生效中); the platform's competitor
limits and modify counters apply (permission_detail carries them; what consumes them was not found — agree it per target). No product,
price, stock or campaign of this shop is touched. Before anything it READS the competitor list of that kind (and the permission detail:
the limits and the modify counters, shown in the result, not enforced) and after the write it reads the list again; the outcome is decided
from that read-back, never from the platform's acknowledgement alone: VERIFIED_SUCCESS (acknowledged and read back as tracked),
NO_CHANGE_NEEDED (already tracked), STATE_CONFLICT (not in the state you approved), FAILED (the platform refused, its own words are in
detail; or nothing was sent), ACCEPTED_UNVERIFIED (acknowledged, the read-back does not show it), OBSERVED_DESIRED_STATE / INDETERMINATE
(the answer was lost or unreadable — read the list before acting). A write is sent once and never retried.
The page's own gate is NOT checked: its button is enabled only for a board row whose is_addible is true; this command does not read the
boards. Pick a row whose is_addible is true (dy compass rank-shop --raw | rank-product --raw | card-rank --raw keep each row's extra).
An EXPIRED target (the read says expired; the page shows 已失效 — 去竞店管理可再次添加使用): the same request is sent, but it is the board button's, and in the page's own words
adding an expired competitor again is done on the competitor management page, whose request is not evidenced. That this request re-activates an expired competitor is NOT evidenced:
the platform may refuse it (FAILED, its words in detail) or accept it in a way the read-back does not show as tracked. The result's read.caution and a stderr note say so; the
read-back decides.
Restore: none is offered — the request that removes a tracked competitor was not found in the page's code (the competitor management page
is not in the bundle store); remove it on that page by hand. The run's restore list is empty on purpose.
Transport: the page transport is the way this write was designed for (the page adds its signature and anti-forgery header); over HTTP
the write is unverified, so --transport http is refused for it.
Status: registration-ready, previewable, the execution path verified offline against a stand-in platform; real execution not authorized and
never done. Evidence: the request is built from the page's own front-end code (grade B) and was never seen on the wire; the rows of both
competitor lists (their shape comes from the page's code — the captured lists were empty) and the answer's shape were never seen.
`;

function typeOption(v) {
    if (v === undefined) throw usageError('--type is required: shop | product');
    if (typeof v !== 'string' || !Object.hasOwn(TYPES, v)) {
        throw usageError(`--type must be shop or product (got "${String(v).slice(0, 40)}")`, 'Accounts (3) and live rooms (4) are not offered: no list of what is tracked was captured for them.');
    }
    return v;
}

function stateOption(v, label) {
    if (typeof v !== 'string' || !Object.hasOwn(STATE_NAMES, v)) throw usageError(`${label} must be one of: not-tracked, tracked, expired (got "${String(v).slice(0, 40)}")`);
    return STATE_NAMES[v];
}

/** The one target of this run: { type, id, from } — every check here happens before a transport exists. */
function targetOf(opts) {
    const type = typeOption(opts.type);
    if (opts.agreement !== undefined) {
        if (opts.id !== undefined || opts.from !== undefined) throw usageError('give --agreement or --id/--from, not both');
        const [only] = readAgreement(opts.agreement, { max: 1 });
        if (only.to !== 'tracked') throw usageError(`agreement target ${only.id}: "to" must be "tracked" — the only value this command writes`);
        // The agreement names an id; a shop id and a product id are different things, and --type alone would let an agreement approved for
        // one be run as the other. The kind is therefore written into the agreement (its note) and must equal --type.
        if (only.note !== type) {
            throw usageError(`agreement target ${only.id}: its "note" must be "${type}" — the agreement names the kind of the target (shop or product), and --type is ${type}`,
                'Write { "id": "<id>", "to": "tracked", "note": "shop" } (or "product") and give the same --type on the command line.');
        }
        return { type, id: only.id, from: only.from === null ? null : stateOption(only.from, `agreement target ${only.id}: "from"`) };
    }
    if (opts.id === undefined) throw usageError('--id is required (or --agreement)');
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    return { type, id, from: opts.from === undefined ? null : stateOption(opts.from, '--from') };
}

/** Where the target stands in the list of its kind: tracked | expired | not-tracked; more than once, or in both lists, is a changed answer. */
function stateIn(list, idName, id, what) {
    const inTracked = list.tracked.filter((r) => r[idName] === id).length;
    const inExpired = list.expired.filter((r) => r[idName] === id).length;
    if (inTracked + inExpired > 1) throw mismatch(what, `${idName} ${id} occurs ${inTracked + inExpired} times in the two lists`);
    return inTracked === 1 ? STATES.tracked : inExpired === 1 ? STATES.expired : STATES.notTracked;
}

/** Read the list of the target's kind once: { state, count (tracked rows), limit (shops: the answer's; products: null), curShopStatus }. */
export async function readTracking(t, target) {
    if (target.type === 'shop') {
        const { shops } = await readShops(t);
        return { state: stateIn(shops, 'shopId', target.id, '竞店列表'), count: shops.tracked.length, limit: shops.limit, curShopStatus: shops.curShopStatus };
    }
    const { products } = await readProducts(t);
    return { state: stateIn(products, 'productId', target.id, '竞品列表'), count: products.tracked.length, limit: null, curShopStatus: null };
}

const writeBody = (target) => ({ competition_type: TYPES[target.type], target_id: target.id, status: 1 });

export async function run(opts, ctx) {
    const site = SITES.compass;
    const target = targetOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const [before] = await mapLimit([target], (tg) => readTracking(t, tg));
        if (before.state === STATES.expired) ctx.note?.(`note: ${EXPIRED_CAUTION}`);
        const { permission } = await readPermission(t);
        const plan = {
            id: target.id,
            current: before.state,
            desired: STATES.tracked,
            noChange: before.state === STATES.tracked,
            approvedCurrent: target.from ?? undefined,
            conflictCheck: async () => (await readTracking(t, target)).state,
        };
        const result = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'target_id', endpointName: 'set_competition_item_status', attempts: () => writeAttempts(t),
            maxTargets: 1, restorable: false, parse: parseTruthyData,
            describeRequest: () => ({ method: 'POST', path: SET_PATH, body: writeBody(target) }),
            send: () => sendWrite(t, site, compassWriteRequest(site, SET_PATH, writeBody(target))),
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, (await readTracking(t, target)).state])),
        });
        return finishWrite({
            site, command: 'track-competitor', execute: opts.execute, run: result, ctx,
            extra: {
                type: target.type,
                read: {
                    what: target.type === 'shop' ? '竞店列表 (selected_shop / expired_shop)' : '竞品列表 (selected_product / expired_product)',
                    tracked: before.count, limit: target.type === 'shop' ? before.limit : permission.competitorProductCnt,
                    ...(target.type === 'shop' ? { curShopStatus: before.curShopStatus } : {}),
                    modify: target.type === 'shop'
                        ? { cnt: permission.competitionShopModifyCnt, nowCnt: permission.competitionShopModifyNowCnt }
                        : { cnt: permission.competitionProductModifyCnt, nowCnt: permission.competitionProductModifyNowCnt },
                    note: 'limit and modify are shown as the platform sends them; nothing here enforces them and the meaning of the modify counters is unverified',
                    pageGate: PAGE_GATE,
                    ...(before.state === STATES.expired ? { caution: EXPIRED_CAUTION } : {}),
                },
            },
        });
    } finally {
        t.close();
    }
}

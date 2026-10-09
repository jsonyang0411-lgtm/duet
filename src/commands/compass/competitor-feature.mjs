// `compass competitor-feature` (WRITE): turn the shop's competitor-comparison switch (竞争对比功能) ON or OFF — CP-14.W04 (on) / CP-14.W11 (off).
//
// PLATFORM FUNCTION: 罗盘 › 竞争管理 — the 竞争对比功能 switch in the header of the competitor pages, and the 立即开启 button of the screen
// 当前功能已关闭，可手动开启 (page /shop/personal/race-shop-management and the competitor pages /shop/chance/…, /shop/race-contrast,
// /shop/product-contrast). STATE CHANGE the platform makes: the shop's competitor-comparison feature is switched on / off. The
// platform's own words about what that does to OTHER MERCHANTS are quoted below: this is a shop-level visibility setting that faces
// outward. It is a setting, not a delete, and not an authorization or binding of an account: nothing is granted to a named party.
//
// AVAILABILITY (four separate levels): (1) registration-ready and previewable; (2) execution path verified OFFLINE against a stand-in
// platform that answers only in shapes the page's code shows; (3) real execution authorized: no; (4) really executed and independently
// read back: no. EVIDENCE GRADE of the request: B (built from the page's own front-end code, cited below); no write was seen on the wire.
//
// WHAT IT DOES TO THE SHOP, in the page's own words. Next to the 立即开启 button the page prints
//     注意：开启后其他商家可添加本店铺/本店商品/自营账号/自营直播间      (shop_market/static/js/main.8309e76e.js @26593)
// and beside the switch that is on it prints
//     关闭后无法查看竞对详情和对比功能，且其他商家无法查看本店完整详情数据和对比本店数据                                    (@9275)
// So while the switch is on, other merchants can add this shop, its products, its own accounts and live rooms as competitors and can view
// this shop's detail data and compare against it. That is the business decision the caller takes; this command states it (in the help, and
// in every result's read.pageSays) and adds no gate of its own. The dialog that confirms turning it OFF reads
//     关闭后功能不可用，其他商家不可添加本店铺/自营账号/自营直播间，操作立即生效，关闭后7天内无法重新开启                     (@9956)
// — turning the switch off cannot be turned back on for seven days. So `--to off` is offered, named for what it is, and is NOT reversible
// by this tool (restorable false): the platform locks the switch for seven days, which the page announces before it lets the user confirm.
// Whether turning it ON starts a lock during which it cannot be turned off was not found anywhere.
//
// THE REQUEST, as the page's code builds it (public bundles, 2026-09-29, through the local bundle store). The switch component of
// shop_market/static/js/main.8309e76e.js (module 61160) declares the enum
//     f=((s={})[s.CurrentShopStatus_On=1]="CurrentShopStatus_On",s[s.CurrentShopStatus_Off=2]="CurrentShopStatus_Off",s)        (@7973)
// and runs, when its switch is turned on or off,
//     [4,(0,d.KN)({shop_status:e?f.CurrentShopStatus_On:f.CurrentShopStatus_Off})];case 1:return t.sent().data&&(y(e),null==n||n())   (@8561, @8651)
// The 立即开启 button of the screen for a shop whose switch is off (module 16159, the same file) sends the same payload with On:
//     (0,l.KN)({shop_status:j.g.CurrentShopStatus_On})];case 1:return e.sent().data&&(null==h||h(),(0,x.teaEvent)("competitor_open"))   (@27298, @27362)
// with `d`/`l` = module 91974 of that file, whose export KN is
//     r="/compass_api/shop/mall/competitor_management" (@10451) … l=(0,s._)((0,i.createRequest)("".concat(r,"/modify_shop_status"),"post"),1)[0]   (@10826)
// So: POST /compass_api/shop/mall/competitor_management/modify_shop_status, JSON body {"shop_status":1} (on) or {"shop_status":2} (off) —
// a number, not text (the page adds `_lid`, the SDK the signature and anti-forgery header), Content-Type application/json
// (write-common.mjs). NO app headers: this endpoint is declared with a bare createRequest, not through the wrapper that adds
// x-e2e-platform — none of the 39 captured requests of its sibling GET shop_status (same module, same createRequest) carries
// x-e2e-platform, and 37 of 39 carry no Agw-Js-Conv either (write-common.mjs). The page treats an answer whose `data` is truthy as done — it
// then flips its own switch and calls refreshPermission, which reads shop_status again — and anything else as not done:
// write-common.mjs parseTruthyData. The same binding is declared in 17 other bundles; only the two call sites above were read.
//
// THE READ (pre-read, conflict re-read, read-back): competitors.mjs readFeature — GET /compass_api/shop/mall/competitor_management/shop_status,
// the request the page's switch and its gate both make; the switch is on when `curr_shop_opening` is true (main.8309e76e.js @8396, and
// `competitorShopOpening:null==t?void 0:t.curr_shop_opening` @27935 in the gate). That gate also reads `threshold_result` as
// `competitorPermission:null==(t=(null!=(e=n.sent())?e:{}).data)?void 0:t.threshold_result` (@27847, @27918) and renders
// `u.competitorPermission?u.competitorShopOpening||…?(0,a.jsx)(e,{}):(0,a.jsx)($,{…}):(0,a.jsx)(I,{…})` (@28177): with it false the page
// shows 当前功能暂未解锁，完成任务即可解锁所有竞争分析功能 (@15398) instead of the screen with the 立即开启 button — the unlock conditions
// are the keys operating_states / experience_score / penalty_record of another endpoint (threshold_info; never captured). Both flags are
// shown in the result. Nothing here enforces them: whether the platform accepts modify_shop_status while `threshold_result` is false is
// not known (that same header switch is drawn on the pages whose path contains /personal or /shop/chance,
// `D.includes("/personal")||D.includes("/shop/chance")?(0,a.jsx)(j.Z,{…}):null` @15001). `is_show` is read by nothing seen.
//
// WHAT IS NOT KNOWN (each is a line of the evidence request): the Content-Type on the wire; the shape of a success answer (the page
// reads only that `data` is truthy); what the platform answers when the switch is already in the requested state, when the shop has not
// unlocked the feature, or inside a lock period; whether turning the switch on starts a lock period; how soon shop_status shows the change.
//
// RESTORE: none offered as a promise (`restorable` false, the run's restore list is empty on purpose): the way back of ON is OFF, which
// costs the seven-day lock above; the way back of OFF is ON, which the page says is refused for seven days. Both are stated, neither is
// promised. HTTP: never allowed for this command (unverified for writes).

import { usageError } from '../../errors.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, mapLimit } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { readFeature } from './competitors.mjs';
import { compassWriteRequest, parseTruthyData } from './write-common.mjs';

export const MODIFY_PATH = '/compass_api/shop/mall/competitor_management/modify_shop_status';

/** The switch's states as this command names them (the page's enum: CurrentShopStatus_On 1, CurrentShopStatus_Off 2). */
export const STATES = Object.freeze({ off: 'off', on: 'on' });
const STATE_NAMES = Object.freeze({ off: STATES.off, on: STATES.on });
/** The page's number for each state (`shop_status` in the request body). */
export const SHOP_STATUS = Object.freeze({ on: 1, off: 2 });

/** The one plan id of a run: the switch is a single setting of the shop, not a list of ids. */
export const SETTING_ID = 'competitor-feature';

/** The page's own words about what turning the switch on / off does (shop_market main.8309e76e.js @26593, @9956), shown in every result. */
export const PAGE_SAYS = Object.freeze({
    on: '注意：开启后其他商家可添加本店铺/本店商品/自营账号/自营直播间',
    off: '关闭后功能不可用，其他商家不可添加本店铺/自营账号/自营直播间，操作立即生效，关闭后7天内无法重新开启',
});

export const options = {
    to: { type: 'string' }, from: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy compass competitor-feature — turn the shop's 竞争对比功能 switch on or off (WRITE: a preview unless --execute)

  --to <on|off>        the state to set (required, so that a run is never an accident)
  --from <state>       optional: the state you approved it in — off | on. A switch that reads differently now is STATE_CONFLICT and
                       nothing is sent.
${WRITE_HELP}  --no-open            do not open a background tab when no 罗盘 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Platform function: 罗盘 › 竞争管理, the 竞争对比功能 switch (and the 立即开启 button of the screen 当前功能已关闭，可手动开启):
POST /compass_api/shop/mall/competitor_management/modify_shop_status with the body {"shop_status": 1} (on) or {"shop_status": 2} (off).
The switch is one setting of the shop, so there is no --id and no --agreement: the agreement is --to (and --from).
What the page says it does — this faces OTHER MERCHANTS:
  on   「注意：开启后其他商家可添加本店铺/本店商品/自营账号/自营直播间」 — while it is on, other merchants can add this shop, its products, its own
       accounts and live rooms as competitors and can view this shop's detail data and compare against it (「关闭后…其他商家无法查看本店完整
       详情数据和对比本店数据」).
  off  「关闭后功能不可用，其他商家不可添加本店铺/自营账号/自营直播间，操作立即生效，关闭后7天内无法重新开启」 — after turning it off the page
       does not let the switch be turned on again for 7 days: THIS CANNOT BE TAKEN BACK BY THIS TOOL (no restore is promised).
That is your decision; this command only states it. Before anything it READS the switch (GET shop_status: curr_shop_opening, threshold_result,
is_show — shown in the result, not enforced; threshold_result is the page's competitorPermission: false shows its 暂未解锁 screen instead of the
button, and whether the platform accepts the write then is unknown) and after the write it reads it again; the outcome is decided from that
read-back, never from the platform's acknowledgement alone: VERIFIED_SUCCESS (acknowledged and read back in the requested state),
NO_CHANGE_NEEDED (already there: nothing is sent), STATE_CONFLICT (not in the state you approved), FAILED (the platform refused, its own
words are in detail; or nothing was sent), ACCEPTED_UNVERIFIED (acknowledged, the read-back does not show it — read it again with 'dy compass
competitors --part feature' before acting), OBSERVED_DESIRED_STATE / INDETERMINATE (the answer was lost or unreadable — read the switch
before acting). A write is sent once and never retried.
Restore: none is promised (restorable false): the way back of on is off, which costs the 7-day lock; the way back of off is on, which the page
says is refused for 7 days. The run's restore list is empty on purpose.
Transport: the page transport is the way this write was designed for (the page adds its signature and anti-forgery header); over HTTP
the write is unverified, so --transport http is refused for it.
Status: registration-ready, previewable, the execution path verified offline against a stand-in platform; real execution not authorized and
never done. Evidence: the request is built from the page's own front-end code (grade B) and was never seen on the wire; the answer's shape,
what the platform does for a shop that has not unlocked the feature, and whether turning it on starts a lock period were never seen.
`;

function stateOption(v, label) {
    if (typeof v !== 'string' || !Object.hasOwn(STATE_NAMES, v)) throw usageError(`${label} must be one of: off, on (got "${String(v).slice(0, 40)}")`);
    return STATE_NAMES[v];
}

/** What this run asks for: { to, from } — every check here happens before a transport exists. */
function requestOf(opts) {
    if (opts.to === undefined) throw usageError('--to is required: on | off');
    const to = stateOption(opts.to, '--to');
    return { to, from: opts.from === undefined ? null : stateOption(opts.from, '--from') };
}

/** Read the switch once: { state: 'on' | 'off', feature } — feature is competitors.mjs featureOf's answer. */
export async function readSwitch(t) {
    const { feature } = await readFeature(t);
    return { state: feature.currShopOpening ? STATES.on : STATES.off, feature };
}

const writeBody = (to) => ({ shop_status: SHOP_STATUS[to] });

export async function run(opts, ctx) {
    const site = SITES.compass;
    const { to, from } = requestOf(opts);
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const before = await readSwitch(t);
        const plan = {
            id: SETTING_ID,
            current: before.state,
            desired: to,
            noChange: before.state === to,
            approvedCurrent: from ?? undefined,
            conflictCheck: async () => (await readSwitch(t)).state,
        };
        const result = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'setting', endpointName: 'modify_shop_status', attempts: () => writeAttempts(t),
            maxTargets: 1, restorable: false, parse: parseTruthyData,
            describeRequest: () => ({ method: 'POST', path: MODIFY_PATH, body: writeBody(to) }),
            // No app headers: this endpoint is declared with a bare createRequest (see the header).
            send: () => sendWrite(t, site, compassWriteRequest(site, MODIFY_PATH, writeBody(to), { appHeaders: false })),
            verify: async (asked) => new Map(await mapLimit(asked, async (p) => [p.id, (await readSwitch(t)).state])),
        });
        return finishWrite({
            site, command: 'competitor-feature', execute: opts.execute, run: result, ctx,
            extra: {
                to,
                read: {
                    what: '竞争对比功能开关 (shop_status: curr_shop_opening)',
                    currShopOpening: before.feature.currShopOpening, thresholdResult: before.feature.thresholdResult, isShow: before.feature.isShow,
                    pageSays: PAGE_SAYS[to],
                    ...(to === STATES.off ? { irreversible: 'the page says the switch cannot be turned on again for 7 days after it is turned off; this tool promises no way back' } : {}),
                    ...(to === STATES.on && before.feature.thresholdResult === false
                        ? { warning: 'thresholdResult is false: the page shows its 暂未解锁 screen instead of the 立即开启 button; whether the platform accepts the write is unknown' } : {}),
                    note: 'thresholdResult is what the page calls competitorPermission (false shows its 暂未解锁 screen); nothing here enforces it, and whether the platform accepts the write while it is false is unknown; isShow has no known meaning',
                },
            },
        });
    } finally {
        t.close();
    }
}

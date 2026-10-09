// `buyin promotion-auto-recover`: switch the shop's 清退商品自动恢复 ON or OFF — the switch of the 推广管理 page's promotion overview (function BY-04). When it is on, the
// platform checks the platform-cleared products every day and, once a product meets the alliance's admission conditions again, restores its promotion, the
// commission strategies it had before the clearing and the creators' existing carts (the page's own words, cited below).
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified OFFLINE against a fake platform that answers only in the shapes the page's
// code shows; real execution is NOT authorized and it has NEVER been run against the platform. Evidence grade B: the requests as the page's own front-end code builds
// them (bundle store, read offline 2026-09-29); the page's gate GET /pc/api/strategy/navigation was captured (grade A for its shape, `buyin promotion-features`).
// NOT OFFERED TO THE LIVE SHOP AT THE CAPTURE: its navigation answer said is_auto_recover false, and the page draws the switch only when that is exactly true — so
// this command refuses the shop ("blocked") exactly where the page shows no switch, and reads nothing else.
//
// THE REQUESTS (the 推广管理 chunk 5136_a603eb6d8a.js; every CITE line below is checked against the bundle store)
//   gate      GET  /pc/api/strategy/navigation                      data.is_auto_recover must be true (the page reads the switch only then)
//   read      GET  /api/shop/auto_recover/config                    answer data.enabled, a boolean (the page uses the answer only when code is 0 and enabled is a boolean)
//   write     POST /api/shop/auto_recover/config { enabled: true|false }   the page shows the platform's answer as the new state
// CITE 5136_a603eb6d8a.js @159035 {data:Y,mutate:X}=(0,l.ZP)(()=>d.buyin_plan_api_serviceClient.GetAutoRecoverConf({}),{ready:K}),{run:Q,loading:J}=(0,l.ZP)(e=>d.buyin_plan_api_serviceClient.OperateAutoRecoverConf({enabled:e}),{manual:!0}),$=K&&(null==Y?void 0:Y.code)===0&&"boolean"==typeof(null===(n=Y.data)||void 0===n?void 0:n
// CITE 5136_a603eb6d8a.js @160440 var i=yield Q(e);if(0!==i.code)return _.ZP.error(i.msg||"设置失败，请稍后重试"),!1;return X(i),_.ZP.success(e?"开启自动恢复":"关闭自动恢复"),!0}catch(e)
// CITE smallShop_14614dd942.js @3359496 GetAutoRecoverConf(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/api/shop/auto_recover/config${r}`;return(0,i.Ro)(o,{method:X.UD,headers:X.A},n)}OperateAutoRecoverConf(t,n){let r=`${this.uriPrefix}/api/shop/auto_recover/config`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}GetCosRat
// CITE 5136_a603eb6d8a.js @147384 系统每日检查清退商品，重新满足联盟准入条件后，将自动："}),(0,t.jsxs)("div",{className:l.Z.de
//   The Content-Type is application/json exactly (promotion-write-common.mjs header).
//
// THE ANSWER: the page reads code (0 = accepted) and takes data.enabled of the answer as the state; nothing else. This command reads nothing from the write's answer
// beyond `st` (a failure-looking part of `data` is an anomaly, INDETERMINATE) and lets the READ-BACK decide: the setting reads the requested value.
// RESTORE: the same command with the other value (`--to on` / `--to off`); the run's restore list says which.
//
// Not verified: every request of it (the switch is not offered to the live shop, so it has never been seen answer), the answer of the write, what the platform restores.

import { usageError } from '../../errors.mjs';
import { objectField, readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { mismatch } from './data-common.mjs';
import { navigationOf } from './promotion-features.mjs';
import {
    OUTCOME_HELP, SITE, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, autoRecoverRequest, checkOut, parseAnswer,
} from './promotion-write-common.mjs';

export const options = { to: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin promotion-auto-recover — switch the shop's 清退商品自动恢复 on or off (WRITE: a preview unless --execute)

  --to on|off          on: platform-cleared products that meet the admission conditions again are restored automatically (with their earlier strategies and carts);
                       off: they are not
${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 › promotion overview, the 清退商品自动恢复 switch — the page's OperateAutoRecoverConf { enabled }. The page draws the switch only when the
shop's navigation says is_auto_recover is true (see "buyin promotion-features"); where it does not, this command is BLOCKED and reads nothing else.
What it does: reads GET /pc/api/strategy/navigation (the gate), then — where the switch is offered — GET /api/shop/auto_recover/config; with --execute it reads the setting
once more, sends ONE request, POST /api/shop/auto_recover/config { enabled }, and reads the setting back. A setting that already has the requested value needs no change.
Restore: the same command with the other value (the run's restore list names it).
Not verified: every request (the switch was not offered to the live shop at the capture, so none of them has been seen answer), what the platform restores when it is on.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

const TARGET = 'shop-auto-recover';
const word = (enabled) => (enabled ? 'on' : 'off');

export async function run(opts, ctx) {
    if (opts.to === undefined) throw usageError('--to on or --to off is required');
    if (opts.to !== 'on' && opts.to !== 'off') throw usageError(`--to ${String(opts.to).slice(0, 20)}: give on or off`);
    checkOut(opts);
    const wanted = opts.to === 'on';
    const t = await makeWriteTransport(SITE, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const gate = async () => navigationOf(await readJson(t, SITE, buildRequest({ site: SITE, path: '/pc/api/strategy/navigation' }), { what: '推广管理 店铺开关' })).isAutoRecover;
        const setting = async () => {
            const what = '清退商品自动恢复设置';
            const json = await readJson(t, SITE, buildRequest({ site: SITE, path: '/api/shop/auto_recover/config' }), { what });
            const data = objectField(json, 'data', what);
            if (typeof data.enabled !== 'boolean') throw mismatch(what, `"data.enabled" is ${data.enabled === undefined ? 'missing' : typeof data.enabled}, not true or false`);
            return { enabled: data.enabled };
        };
        const offered = await gate();
        const before = offered ? await setting() : null;
        let after = null;
        const current = before === null ? '(not offered)' : word(before.enabled);
        const plan = {
            id: TARGET, current, desired: word(wanted), noChange: before !== null && before.enabled === wanted,
            blocked: offered ? [] : ['the shop\'s navigation says is_auto_recover is not true: the page draws no 清退商品自动恢复 switch for it'],
            previewDetail: offered
                ? `the shop's automatic recovery of cleared products is ${current} -> ${word(wanted)}`
                : 'blocked — the shop\'s navigation says is_auto_recover is not true: the page draws no 清退商品自动恢复 switch for it; nothing is sent for it',
        };
        // What the setting reads right before the send: one that moved is not written over, and a switch that stopped being offered is not used.
        const preSendCheck = async () => {
            if (!(await gate())) return { perTarget: new Map([[TARGET, 'the shop\'s navigation no longer says is_auto_recover is true; nothing was sent']]) };
            const now = await setting();
            return word(now.enabled) === current ? null : { perTarget: new Map([[TARGET, `the setting moved between the first read and the write (was ${current}, now ${word(now.enabled)}); nothing was sent`]]) };
        };
        const run1 = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'setting', endpointName: 'shop/auto_recover/config', attempts: () => writeAttempts(t), restorable: true,
            maxTargets: 1, readValue: (s) => word(s.enabled), watchFields: [],
            describeRequest: () => { const r = autoRecoverRequest(wanted); return { method: r.method, path: new URL(r.url).pathname, body: JSON.parse(r.body) }; },
            preSendCheck,
            send: () => sendWrite(t, SITE, autoRecoverRequest(wanted)),
            parse: (data, o) => parseAnswer('auto_recover', data, { ...o, idKind: 'setting' }),
            verify: async () => { after = await setting(); return new Map([[TARGET, after]]); },
        });
        return finishWrite({
            site: SITE, command: 'promotion-auto-recover', execute: opts.execute, run: run1, ctx,
            extra: { offered, ...(before !== null ? { before: { enabled: before.enabled } } : {}), ...(after !== null ? { after } : {}) },
        });
    } finally {
        t.close();
    }
}

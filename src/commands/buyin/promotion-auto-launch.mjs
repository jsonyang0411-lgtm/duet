// `buyin promotion-auto-launch`: switch the shop's 一键自动推广 OFF — the "关闭" of the 自动推广已开启 hover on the 推广管理 page. Function BY-04. Only OFF is offered: turning it
// on or changing its rules sends the sample rules (免费申样 / 买样返款门槛: a promise of samples and refunds) together with the commission, which is a funds commitment
// that needs its own agreement first and is not built here.
// AVAILABILITY: implemented and previewable (a write is sent only with --execute); the execution path is verified OFFLINE against a fake platform that answers only in the shapes the page's
// code and one capture show; real execution is NOT authorized and it has NEVER been run against the platform. Evidence grade B for the request (the page's own front-end
// code, bundle store, read offline 2026-09-29); the read-back GET /pc/api/autolaunch/getAutoLaunchConf was captured once (grade A for its shape, `buyin auto-launch-conf`).
//
// THE REQUEST (the 推广管理 chunk 1598_ba00bc86b5.js; every CITE line below is checked against the bundle store)
//   POST /pc/api/autolaunch/operateAutoLaunchConf, Content-Type application/json, body { operate: 2 }
// CITE 1598_ba00bc86b5.js @161664 ({}).then(e=>{_(e.data)}).catch(()=>{})},[]),B=(0,a.useCallback)(()=>d.buyin_plan_api_serviceClient.OperateAutoLaunchConf({operate:2}).then(()=>{D(),u.ZP.success("自动推广关闭成功")}).catch(()=>{}),[D]),O=(0,a.useCallback)(e=>d.
// CITE smallShop_14614dd942.js @3378466 OperateAutoLaunchConf(t,n){let r=`${this.uriPrefix}/pc/api/autolaunch/operateAutoLaunchConf`;return(0,i.Ro)(r,{method:"POST",headers:X.A,body:t},n)}GetAutoLaunchConf(t,n){let r=(0,X.Xl)(t),o=`${this.uriPrefix}/pc/api/autolaunch/getAutoLaunchConf${r}`;return(0,i.Ro)(o,{method:X.UD,headers:X.A},n)}G
//   The page's setting form submits operate 1 with the commission and the sample rules (opening and editing use it); operate 2 is the close. Only operate 2 is sent here:
// CITE 1598_ba00bc86b5.js @169405 o({noPromoteNum:R,operate:1,cos_ratio:e.commission_rate,sample_configure:{sample_type:0,buy_style:v.BuyStyleEnums.Buy,buy_volume_limit:e.buy_volume_limit,apply_style:e.apply_style,default_sus_audit:e.default_sus_audit,sale_30_day:e.sale_30_day,sell_score:e.sell_score,level:e.level,fans_num
//   The Content-Type is application/json exactly (promotion-write-common.mjs header).
//
// WHAT THE STATUS MEANS (read from the page's rendering, not shown by an answer): the component shows the button 一键自动推广 (to switch it on) when status is 2, and
// otherwise the hover 自动推广已开启; for status 1 it also renders a panel named 一键自动推广已暂停 (paused). The captured setting's status was not 2. So the requested
// state after a close is status 2 — that is the page's reading of "not switched on", never seen after a real close: a read-back that shows another status is reported as
// observed, not as success.
// CITE 1598_ba00bc86b5.js @163157 (null==s?void 0:s.status)===2?(0,o.jsx)(o.Fragment,{children:(0,o.jsx)(p.Z,{title:P?"暂无联盟权限":"",children:(0,o.jsx)(c.Z,{disabled:P,className:"auto-open-promote",type:"dashed",onClick:()=>{var e;(0,w.HK)("click_button",{page_name:null!==(e=C.kZ[t])&&void 0!==e?e:"",panel
//
// THE ANSWER: the page reads nothing from it (it only needs the call to succeed, then re-reads the setting). A failure-looking part of `data` is an anomaly (INDETERMINATE);
// otherwise the read-back decides.
// RESTORE: none (restorable: false). Switching it on again is the page's setting form (commission and sample rules). The setting as it read before the write, and as
// it reads after, is in the result as a RECORD (`before`, `after`): the fields this tool knows, `raw` (the platform's whole setting object, exactly as answered) and
// `unprojected` (the names of what the projection does not carry — the page's setting form reads more keys than the one capture shows). Whether the form can be refilled
// from that record has not been shown: the record is what the setting WAS, not a way back. (The form's submit, cited above at @169405, names the further keys:
// default_sus_audit, sale_30_day, sell_score, level, fans_num, high_potential_kol.)

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { finishWrite, identityAdvice, makeWriteTransport } from '../../write-command.mjs';
import { autoLaunchRecord } from './auto-launch-conf.mjs';
import {
    OUTCOME_HELP, SITE, TRANSPORT_HELP, TRANSPORT_NOTE, TRANSPORT_OPTIONS, WRITE_HELP, WRITE_OPTIONS, autoLaunchOffRequest, checkOut, parseAnswer,
} from './promotion-write-common.mjs';

export const options = { to: { type: 'string' }, ...WRITE_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

export const help = `dy buyin promotion-auto-launch — switch the shop's 一键自动推广 OFF (WRITE: a preview unless --execute)

  --to off             the only value: switch the automatic promotion off. (Switching it on or changing its rules sends the sample rules — 免费申样 / 买样返款门槛,
                       a promise of samples and refunds — together with the commission: not offered here.)
${WRITE_HELP}${TRANSPORT_HELP}  --no-open            do not open a background tab when no 百应 tab is open
  --out <file>         write the JSON result to a file (checked before anything is sent: a write is not sent when its result cannot be saved)

Platform function: 推广管理 page, the 自动推广已开启 hover › 关闭 — the page's OperateAutoLaunchConf with operate 2. It stops the automatic promotion of new products; it
does not touch the products already promoted.
What it does: reads the setting (GET /pc/api/autolaunch/getAutoLaunchConf, the captured request), then — with --execute — reads it once more, sends ONE request, POST
/pc/api/autolaunch/operateAutoLaunchConf { operate: 2 }, and reads the setting back. The page shows the setting as switched on for every status but 2 (status 1 also
renders a "paused" panel; the captured setting's status was not 2), so the requested state is status 2 — read from the page's rendering, never seen after a real
close: another status after the write is reported as observed, not as success. A setting that already reads status 2 needs no change.
Restore: none. Switching it on again is the page's setting form. The setting before the write and the one read back are in the result as a record (before, after):
the fields this tool knows (status, cosRatio, autoNum, isLowCos, lowCosLimit, sampleConfigure), \`before.raw\` — the platform's whole setting object exactly as it
answered — and \`before.unprojected\`, the names of the keys the projection does not carry (the page's setting form reads more keys than the one capture shows). Whether
the form can be refilled from that record has not been shown: it says what the setting was, it is not a way back.
The state is printed as status=<the platform's code>; the other numbers are the platform's, their units unverified (see "buyin auto-launch-conf").
Not verified: the request itself, what the platform answers, what the setting reads after a close.

${TRANSPORT_NOTE}

${OUTCOME_HELP}`;

const TARGET = 'shop-auto-launch';
const stateText = (s) => `status=${s.status}`;

export async function run(opts, ctx) {
    if (opts.to === undefined) throw usageError('--to off is required (the only thing this command does is switch the automatic promotion off)');
    if (opts.to !== 'off') {
        throw usageError(`--to ${String(opts.to).slice(0, 20)}: only "off" is offered — switching 一键自动推广 on or editing it sends the sample rules together with the commission (a funds commitment that needs its own agreement)`);
    }
    checkOut(opts);
    const t = await makeWriteTransport(SITE, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const what = '一键自动推广设置';
        const read = async () => autoLaunchRecord(await readJson(t, SITE, buildRequest({ site: SITE, path: '/pc/api/autolaunch/getAutoLaunchConf' }), { what }), what);
        const before = await read();
        let after = null;
        const current = stateText(before);
        const plan = {
            id: TARGET, current, desired: 'status=2', noChange: before.status === 2,
            previewDetail: `the shop's automatic promotion reads ${current} (auto_num ${before.autoNum}): the page shows it as switched on for every status but 2 -> switch it off (operate 2)`,
        };
        // What the setting reads right before the send: a setting that moved (or was switched off meanwhile) is not written over.
        const preSendCheck = async () => {
            const now = await read();
            return stateText(now) === current ? null : { perTarget: new Map([[TARGET, `the setting moved between the first read and the write (was ${current}, now ${stateText(now)}); nothing was sent`]]) };
        };
        const run1 = await runWritePlan({
            execute: opts.execute, plans: [plan], idKind: 'setting', endpointName: 'autolaunch/operateAutoLaunchConf', attempts: () => writeAttempts(t), restorable: false,
            maxTargets: 1, readValue: (s) => stateText(s), watchFields: [],
            describeRequest: () => { const r = autoLaunchOffRequest(); return { method: r.method, path: new URL(r.url).pathname, body: JSON.parse(r.body) }; },
            preSendCheck,
            send: () => sendWrite(t, SITE, autoLaunchOffRequest()),
            parse: (data, o) => parseAnswer('auto_launch', data, { ...o, idKind: 'setting' }),
            verify: async () => { after = await read(); return new Map([[TARGET, after]]); },
        });
        return finishWrite({
            site: SITE, command: 'promotion-auto-launch', execute: opts.execute, run: run1, ctx,
            extra: {
                before,
                ...(after !== null ? { after } : {}),
                restoreHint: 'switching it on again is the page\'s setting form (commission and sample rules). `before` holds the fields this tool knows and `before.raw` the platform\'s '
                    + 'whole setting object as answered (`before.unprojected` names what the tool does not project); whether the form can be refilled from it has not been shown',
            },
        });
    } finally {
        t.close();
    }
}

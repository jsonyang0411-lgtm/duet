// `qianchuan heating-switch` (WRITE: a preview unless --execute): 开启或暂停一条品牌竞价 · 直播加热计划。
//
// 证据等级 A：请求体与响应体均在 2026-12-03 真实页面操作中多次录得（仓库外 live-run 证据：
// 61-heating-custom-off.json、63-heating-nobid-off.json、130-heating-on.json、211-heating-nobid-off.json、
// 630-heat-off-*.json、640-heating-reopen.json、650-heating-final-off.json）：
//   POST /ad/brand_bid/api/v1/batch_update_operation?aavid&gfversion
//   body: { "objects": [{ "objectID": "<adId>", "type": 1 }], "optType": 1 | 2, "aavid": "<aavid>" }
//   optType 1 = 开启 (--to on)，optType 2 = 暂停 (--to off)。
//   response: { "data": { "results": [{ "object": { "type": 1, "objectId": "<adId>" }, "flag": true }] }, "message": "success", "status_code": 0 }
// 写前与写后均通过 POST /ad/brand_bid/api/v1/list_ads_required（ad_iDs 精确查单条）读回 adOptType 验证。

import { usageError } from '../../errors.mjs';
import { OUTCOME } from '../../outcome.mjs';
import { qianchuanContext } from '../../qianchuan-account.mjs';
import { beijingDate } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_OPTIONS } from '../../transports.mjs';
import { WRITE_HELP, WRITE_OPTIONS, finishWrite, identityAdvice, makeWriteTransport, parseIdList } from '../../write-command.mjs';
import { runWritePlan, sendWrite, writeAttempts } from '../../write-plan.mjs';
import { ACCOUNT_OPTIONS, checkAccountOption } from './common.mjs';
import {
    DELETED_DELIVERY_TYPE, HEATING_ID_HINT, HEATING_PATHS, STATUS_FILTERS, isHeatingPlan, readHeatingPlanRow, safePlatformMsg,
} from './heating-common.mjs';
import { OUTCOMES_HELP, RESTORE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, parseOperationAnswer, planWriteParts } from './plan-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const OPT_ENABLE = 1;
export const OPT_PAUSE = 2;
export const ON = 'on';
export const OFF = 'off';
export const NOT_LISTED = '(not listed)';

const WATCH_FIELDS = ['name', 'smartBidType', 'budgetYuan', 'bidYuan'];
const EXPECT_FIELDS = ['deliveryType'];

export const options = {
    id: { type: 'string' },
    to: { type: 'string' },
    from: { type: 'string' },
    ...ACCOUNT_OPTIONS,
    ...WRITE_OPTIONS,
    ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' },
    out: { type: 'string' },
};

export const help = `dy qianchuan heating-switch — turn ON or pause (OFF) a 品牌竞价 · 直播加热 plan (WRITE: a preview unless --execute)

  --id <id>            the 直播加热 plan id (digits; ONE per run) — the "id" of a row of qianchuan heating-list
  --to on|off          on = 开启 (optType ${OPT_ENABLE}), off = 暂停 (optType ${OPT_PAUSE})
  --from on|off        (optional) approved current state: re-read right before sending; a plan that reads otherwise stops as STATE_CONFLICT
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

Platform function: the switch on a 品牌竞价 · 直播加热 plan row. One request per run:
  POST ${HEATING_PATHS.operation} { objects: [{ objectID: <adId>, type: 1 }], optType: ${OPT_ENABLE} | ${OPT_PAUSE}, aavid: <aavid> }
Before the write (and in preview) the plan is read via POST ${HEATING_PATHS.list} (ad_iDs filter, status all-including-deleted).
BLOCKED (nothing sent): plan not found, deleted (adDeliveryType ${DELETED_DELIVERY_TYPE}), not a 直播加热 plan (campaignScene 8 / externalAction 492),
optStatusOperation.editable is false, or the switch reads neither on (adOptType 0) nor off (1) — adOptType 4 (系统暂停) included: there is no
evidence yet of what this endpoint does to a system-paused 直播加热 plan, so neither direction is sent. A plan already in the requested state is NO_CHANGE_NEEDED.
After the write the plan is read back patiently (2.5 / 4 / 6 s while unchanged; reads only, never retried).
VERIFIED_SUCCESS requires status_code 0, data.results[].flag true, and the read-back adOptType matching on (0) or off (1).

Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform; not yet real-executed by this CLI.
Evidence grade A (native UI wire captures on 2026-12-03: 61/63/130/211/630/640/650).
${OUTCOMES_HELP}${RESTORE_HELP}`;

/** 构造 batch_update_operation 请求体（严格对齐抓包键序：objects, optType, aavid）。 */
export function heatingSwitchBody(adId, to, aavid) {
    if (typeof adId !== 'string' || !/^[1-9]\d{0,31}$/.test(adId)) throw new TypeError('heatingSwitchBody: adId must be digits as text');
    if (to !== ON && to !== OFF) throw new TypeError('heatingSwitchBody: to must be "on" or "off"');
    if (typeof aavid !== 'string' || !/^\d+$/.test(aavid)) throw new TypeError('heatingSwitchBody: aavid must be digits as text');
    return {
        objects: [{ objectID: adId, type: 1 }],
        optType: to === ON ? OPT_ENABLE : OPT_PAUSE,
        aavid,
    };
}

/** 读取单条计划的开关与监控字段（用于写前判定与写后读回）。 */
export function switchSnapshot(entry) {
    if (entry === null) return { value: NOT_LISTED, name: null, smartBidType: null, budgetYuan: null, bidYuan: null, deliveryType: null };
    const { row } = entry;
    const sw = row.status.switch;
    const value = sw === ON || sw === OFF ? sw : `adOptType ${row.status.adOptType ?? 'none'}`;
    return {
        value,
        name: row.name ?? null,
        smartBidType: row.mode.code ?? null,
        budgetYuan: row.budgetYuan ?? null,
        bidYuan: row.bidYuan ?? null,
        deliveryType: row.status.deliveryType ?? null,
    };
}

/** 写前校验：返回 { blocked, noChange, warnings }。 */
export function switchChecks(entry, adId, to) {
    if (entry === null) {
        return { noChange: false, warnings: [], blocked: [`直播加热 plan ${adId} was not found in list_ads_required (ad_status_filter_type 30): nothing is sent`] };
    }
    const { raw, row } = entry;
    if (!isHeatingPlan(raw)) {
        return { noChange: false, warnings: [], blocked: [`plan ${adId} is not a 品牌竞价 · 直播加热 plan (campaignScene ${row.campaign?.campaignScene ?? 'none'}, externalAction ${row.externalAction ?? 'none'}): nothing is sent`] };
    }
    if (row.status.deliveryType === DELETED_DELIVERY_TYPE) {
        return { noChange: false, warnings: [], blocked: [`plan ${adId} reads as deleted (已删除): nothing is sent`] };
    }
    const snap = switchSnapshot(entry);
    if (snap.value === to) return { noChange: true, warnings: [], blocked: [] };
    const blocked = [];
    const warnings = [];
    if (snap.value !== ON && snap.value !== OFF) {
        const systemPaused = row.status.adOptType === 4
            ? '; adOptType 4 is 系统暂停 (paused by the platform): this command has no evidence of what batch_update_operation does to it, so it is not let through'
            : '';
        blocked.push(`plan ${adId} switch reads ${snap.value} (neither on=0 nor off=1${systemPaused}): nothing is sent`);
        return { noChange: false, warnings, blocked };
    }
    if (row.status.switchEditable === false) {
        const msg = safePlatformMsg(row.status.switchLockedBecause, [adId]);
        blocked.push(`platform disables switching plan ${adId} (optStatusOperation.editable false${msg ? `; ${msg}` : ''}): nothing is sent`);
    } else if (row.status.switchEditable === null) {
        warnings.push('optStatusOperation.editable was not carried on the row: platform will decide');
    }
    return { noChange: false, warnings, blocked };
}

function itemFlagRefused(data, targetId) {
    const results = data?.results;
    if (!Array.isArray(results)) return false;
    return results.some((r) => r?.flag === false && String(r?.object?.objectId ?? '') === String(targetId));
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the 直播加热 plan id', HEATING_ID_HINT);
    const [adId] = parseIdList(opts.id, { name: 'id', max: 1 });
    if (opts.to !== ON && opts.to !== OFF) throw usageError('--to is required: on (开启) or off (暂停)');
    const to = opts.to;
    if (opts.from !== undefined && opts.from !== ON && opts.from !== OFF) throw usageError('--from must be on or off: the approved current state');
    const from = opts.from ?? null;
    const optType = to === ON ? OPT_ENABLE : OPT_PAUSE;
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const date = beijingDate(0, ctx.now?.() ?? Date.now());
        const readOne = () => readHeatingPlanRow(t, account, adId, { date, statusFilter: STATUS_FILTERS['all-including-deleted'] });
        const before = await readOne();
        const checks = switchChecks(before, adId, to);
        for (const w of checks.warnings) ctx.note?.(`note: plan ${adId}: ${w}`);
        const snapBefore = switchSnapshot(before);
        const plans = [{
            id: adId,
            current: snapBefore.value,
            desired: to,
            noChange: checks.noChange,
            ...(checks.blocked.length ? { blocked: checks.blocked } : {
                previewDetail: checks.noChange
                    ? `plan ${adId} is already ${to}`
                    : `will ${to === ON ? 'turn ON (开启)' : 'pause (暂停)'} 直播加热 plan ${adId} (optType ${optType})`,
            }),
            approvedCurrent: from === null ? undefined : from,
            conflictCheck: async () => switchSnapshot(await readOne()).value,
            ...(before === null ? {} : { watched: snapBefore }),
        }];
        let parts = null;
        const request = () => {
            parts = planWriteParts(account, HEATING_PATHS.operation, heatingSwitchBody(adId, to, account.aavid));
            return parts;
        };
        let after = null;
        let reads = 1;
        const readBackOnce = async (asked) => {
            after = await readOne();
            return new Map(asked.map((p) => [p.id, switchSnapshot(after)]));
        };
        let flagRefused = false;
        const { flag: refusal, send } = watchRefusal(async () => {
            const sent = await sendWrite(t, site, buildPlanWrite(request()));
            flagRefused = itemFlagRefused(sent.data, adId);
            return sent;
        });
        const outcome = await runWritePlan({
            execute: opts.execute,
            plans,
            idKind: 'adId',
            endpointName: 'brand_bid/batch_update_operation',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: parseOperationAnswer,
            verify: patientVerify(readBackOnce, (p, observed) => observed !== undefined && observed.value === p.current, {
                pause: ctx.sleep,
                refused: () => refusal.refused || flagRefused,
                onReads: (n) => { reads = n; },
            }),
            readValue: (o) => o.value,
            watchFields: WATCH_FIELDS,
            expectFields: EXPECT_FIELDS,
            restorable: true,
            maxTargets: 1,
        });
        const wrote = outcome.platformWrites > 0;
        const unsettled = outcome.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);
        return finishWrite({
            site,
            command: 'heating-switch',
            execute: opts.execute,
            run: outcome,
            ctx,
            extra: {
                to,
                optType,
                date,
                plan: before?.row ?? null,
                ...(checks.warnings.length ? { warnings: checks.warnings } : {}),
                ...(after === null ? {} : { readBack: { plan: after.row, ...(reads > 1 ? { reads } : {}) } }),
                evidence: parts === null ? null : {
                    grade: 'A',
                    seenOnTheWire: true,
                    basis: `native UI captures on 2026-12-03 (61/63/130/211/630/640/650): POST ${HEATING_PATHS.operation} optType ${optType}`,
                },
                ...(wrote && unsettled
                    ? { next: `read the plan first (qianchuan heating-list --id ${adId} --status all-including-deleted): it may or may not have switched. Nothing was retried` } : {}),
            },
        });
    } finally {
        t.close();
    }
}

// `qianchuan heating-bid` (WRITE: a preview unless --execute): 修改控成本品牌竞价 · 直播加热计划出价（元/有效看播）。
//
// 证据等级 A：请求体与响应体均在 2026-12-03 真实页面操作中录得（190-heating-bid-2.68.json）：
//   POST /ad/ecom/marketing/api/v1/promotion/batch_update_bid?aavid&gfversion
//   body: { "updateBidInfos": [{ "id": "<adId>", "value": <元 × 100000> }], "bidLevelMap": {}, "aavid": "<aavid>" }
//   response: { "data": { "results": [{ "flag": true, "object": { "objectId": "<adId>", "type": 1 } }] }, "status_code": 0, "message": "success" }
// 平台规则：出价一天最多修改 2 次（且频繁改价可能影响成本保障资格），命令帮助与执行警告均明确提示。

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
    BID_MAX_UNITS, BID_MIN_UNITS, DELETED_DELIVERY_TYPE, HEATING_BID_RULE_NOTE, HEATING_ID_HINT, HEATING_PATHS, SMART_BID, STATUS_FILTERS,
    isHeatingPlan, parseHeatingBid, readHeatingPlanRow, safePlatformMsg, unitsDigits,
} from './heating-common.mjs';
import { parseYuan, unitsToYuan } from './plan-budget.mjs';
import { OUTCOMES_HELP, RESTORE_HELP, WRITE_ACCOUNT_HELP, WRITE_TRANSPORT_HELP, buildPlanWrite, parseOperationAnswer, planWriteParts } from './plan-common.mjs';
import { patientVerify, watchRefusal } from './read-back.mjs';

export const NOT_LISTED = '(not listed)';
const WATCH_FIELDS = ['name', 'smartBidType', 'budgetYuan'];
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

export const help = `dy qianchuan heating-bid — change the bid (元/有效看播) of a 控成本 品牌竞价 · 直播加热 plan (WRITE: a preview unless --execute)

  --id <id>            the 直播加热 plan id (digits; ONE per run) — the "id" of a row of qianchuan heating-list
  --to <yuan>          target bid in yuan per 有效看播: plain digits, at most two decimals, 0.1 to 10000 (sent as yuan × 100000)
  --from <yuan>        (optional) approved current bid in yuan: re-read right before sending; drifts stop as STATE_CONFLICT
${WRITE_ACCOUNT_HELP}${WRITE_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${WRITE_TRANSPORT_HELP}  --out <file>         write the JSON result to a file (checked before anything is made)

IMPORTANT PLATFORM RULE: ${HEATING_BID_RULE_NOTE}
Platform function: inline 出价 editor on a 控成本 品牌竞价 · 直播加热 plan row. One request per run:
  POST ${HEATING_PATHS.bid} { updateBidInfos: [{ id: <adId>, value: <yuan × 100000> }], bidLevelMap: {}, aavid: <aavid> }
Before the write (and in preview) the plan is read via POST ${HEATING_PATHS.list} (ad_iDs filter, status all-including-deleted).
BLOCKED (nothing sent): plan not found, deleted, not a 直播加热 plan, 放量投放 plan (smartBidType 7 has no bid),
bidEditOperation.editable is false, or target bid exceeds the plan's daily budget. Already at --to is NO_CHANGE_NEEDED.
After the write the plan is read back patiently (2.5 / 4 / 6 s while unchanged; reads only, never retried).

Availability: registered and previewable; execution path implemented and verified OFFLINE against a fake platform; not yet real-executed by this CLI.
Evidence grade A (native UI wire capture on 2026-12-03: 190-heating-bid-2.68.json).
${OUTCOMES_HELP}${RESTORE_HELP}`;

/** 构造 batch_update_bid 请求体（严格对齐 190-heating-bid-2.68.json 键序：updateBidInfos, bidLevelMap, aavid）。 */
export function heatingBidBody(adId, units, aavid) {
    if (typeof adId !== 'string' || !/^[1-9]\d{0,31}$/.test(adId)) throw new TypeError('heatingBidBody: adId must be digits as text');
    if (!Number.isSafeInteger(units) || units < BID_MIN_UNITS || units > BID_MAX_UNITS) {
        throw new TypeError('heatingBidBody: units must be a bid of 0.1 to 10000 yuan in 1/100000 yuan');
    }
    if (typeof aavid !== 'string' || !/^\d+$/.test(aavid)) throw new TypeError('heatingBidBody: aavid must be digits as text');
    return {
        updateBidInfos: [{ id: adId, value: units }],
        bidLevelMap: {},
        aavid,
    };
}

/** 读取单条计划的出价与监控字段（用于写前对比与写后读回）。 */
export function bidSnapshot(entry) {
    if (entry === null) return { value: NOT_LISTED, name: null, smartBidType: null, budgetYuan: null, deliveryType: null };
    const { raw, row } = entry;
    const bidUnits = unitsDigits(raw.bid);
    return {
        value: bidUnits === null || bidUnits === '0' ? '(no bid)' : unitsToYuan(bidUnits),
        name: row.name ?? null,
        smartBidType: row.mode.code ?? null,
        budgetYuan: row.budgetYuan ?? null,
        deliveryType: row.status.deliveryType ?? null,
    };
}

/** 写前校验：区分 unsound（对象类型不符，优先于 NO_CHANGE_NEEDED）与 gates（锁/预算约束）。 */
export function bidChecks(entry, adId, to) {
    const unsound = [];
    const gates = [];
    const warnings = [HEATING_BID_RULE_NOTE];
    if (entry === null) {
        unsound.push(`直播加热 plan ${adId} was not found in list_ads_required (ad_status_filter_type 30): nothing is sent`);
        return { unsound, gates, warnings };
    }
    const { raw, row } = entry;
    if (!isHeatingPlan(raw)) {
        unsound.push(`plan ${adId} is not a 品牌竞价 · 直播加热 plan (campaignScene ${row.campaign?.campaignScene ?? 'none'}, externalAction ${row.externalAction ?? 'none'}): nothing is sent`);
        return { unsound, gates, warnings };
    }
    if (row.status.deliveryType === DELETED_DELIVERY_TYPE) {
        unsound.push(`plan ${adId} reads as deleted (已删除): nothing is sent`);
    }
    if (row.mode.code !== SMART_BID.custom) {
        unsound.push(`plan ${adId} is not a 控成本投放 plan (smartBidType ${row.mode.code ?? 'none'}): 放量投放无法设置出价`);
    } else if (unitsDigits(raw.bid) === null || unitsDigits(raw.bid) === '0') {
        unsound.push(`plan ${adId} carries no current bid: cannot safely edit bid`);
    }
    const bidOp = row.operations?.bidEdit;
    if (bidOp === null || bidOp === undefined) {
        warnings.push('bidEditOperation was not carried on the row: platform will decide');
    } else if (bidOp.editable === false) {
        const msg = safePlatformMsg(bidOp.msg, [adId]);
        gates.push(`platform disables bid editing for plan ${adId} (bidEditOperation.editable false${msg ? `; ${msg}` : ''}): nothing is sent`);
    }
    const budgetUnits = unitsDigits(raw.budget);
    if (budgetUnits === null) {
        gates.push(`plan ${adId} carries no budget: cannot check whether bid exceeds daily budget; nothing is sent`);
    } else if (BigInt(to.units) > BigInt(budgetUnits)) {
        gates.push(`target bid ${to.text} yuan exceeds the plan's daily budget ${unitsToYuan(budgetUnits)} yuan (出价不能高于日预算): nothing is sent`);
    }
    return { unsound, gates, warnings };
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
    const to = parseHeatingBid(opts.to, '--to');
    const from = opts.from === undefined ? null : parseYuan(opts.from, { label: '--from', maxDecimals: 5, allowZero: true });
    const t = await makeWriteTransport(site, opts, ctx);
    try {
        identityAdvice(opts, ctx, t);
        const account = await qianchuanContext(t, opts);
        const date = beijingDate(0, ctx.now?.() ?? Date.now());
        const readOne = () => readHeatingPlanRow(t, account, adId, { date, statusFilter: STATUS_FILTERS['all-including-deleted'] });
        const before = await readOne();
        const { unsound, gates, warnings } = bidChecks(before, adId, to);
        for (const w of warnings) ctx.note?.(`note: ${w}`);
        const snapBefore = bidSnapshot(before);
        const noChange = unsound.length === 0 && snapBefore.value === to.text;
        const blocked = noChange ? [] : [...unsound, ...gates];
        const plans = [{
            id: adId,
            current: snapBefore.value,
            desired: to.text,
            noChange,
            ...(blocked.length ? { blocked } : {
                previewDetail: noChange
                    ? `plan ${adId} already has bid ${to.text} yuan`
                    : `will change 直播加热 plan ${adId} bid from ${snapBefore.value} to ${to.text} yuan per 有效看播 (value ${to.units}; ${HEATING_BID_RULE_NOTE})`,
            }),
            approvedCurrent: from === null ? undefined : from.text,
            conflictCheck: async () => bidSnapshot(await readOne()).value,
            ...(before === null ? {} : { watched: snapBefore }),
        }];
        let parts = null;
        const request = () => {
            parts = planWriteParts(account, HEATING_PATHS.bid, heatingBidBody(adId, to.units, account.aavid));
            return parts;
        };
        let after = null;
        let reads = 1;
        const readBackOnce = async (asked) => {
            after = await readOne();
            return new Map(asked.map((p) => [p.id, bidSnapshot(after)]));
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
            endpointName: 'promotion/batch_update_bid',
            attempts: () => writeAttempts(t),
            describeRequest: request,
            send,
            parse: parseOperationAnswer,
            verify: patientVerify(readBackOnce, (p, observed) => observed !== undefined && observed.value === p.current && observed.value !== p.desired, {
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
        // 原出价若超过两位小数，本命令无法原样写回，清空 restore 条目
        for (const it of outcome.items) {
            if (it.restore && /\.\d{3,}$/.test(String(it.restore.to))) {
                it.restore = null;
                outcome.restore = outcome.restore.filter((r) => r.targetId !== it.targetId);
                outcome.notes = [...(outcome.notes ?? []), `no restore entry for ${it.targetId}: previous bid had more than two decimals`];
            }
        }
        const wrote = outcome.platformWrites > 0;
        const unsettled = outcome.items.some((it) => it.outcome !== OUTCOME.VERIFIED_SUCCESS && it.outcome !== OUTCOME.FAILED && it.outcome !== OUTCOME.NO_CHANGE_NEEDED);
        return finishWrite({
            site,
            command: 'heating-bid',
            execute: opts.execute,
            run: outcome,
            ctx,
            extra: {
                date,
                requested: { yuan: to.text, value: to.units },
                platformRule: HEATING_BID_RULE_NOTE,
                plan: before?.row ?? null,
                warnings,
                ...(after === null ? {} : { readBack: { plan: after.row, ...(reads > 1 ? { reads } : {}) } }),
                evidence: parts === null ? null : {
                    grade: 'A',
                    seenOnTheWire: true,
                    basis: `native UI capture on 2026-12-03 (190-heating-bid-2.68.json): POST ${HEATING_PATHS.bid}`,
                },
                ...(wrote && unsettled
                    ? { next: `read the plan first (qianchuan heating-list --id ${adId} --status all-including-deleted): the bid may or may not have changed. Nothing was retried` } : {}),
            },
        });
    } finally {
        t.close();
    }
}

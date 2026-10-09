// `qianchuan audit-progress`: the review progress of ONE 全域推广 plan — the two steps the plan table's 审核进度 shows: 商品资质与信息审核 and 计划信息审核
// (QC-05: review state and its reason). Read only.
//
// EVIDENCE GRADE B — the plan table app's own front-end code (see audit-common.mjs for the citations). NO REQUEST OF THIS COMMAND HAS BEEN CAPTURED and no
// answer has been seen (the captured account's plans were not under review).
//
// THE REQUEST, as the page sends it: GET /ad/api/pmc/v1/audit/progress?adId=<plan id>&aavid&gfversion — the wrapper `A` (index~142.36946386.js @15010:
// the answer's `data` when status_code is 0; otherwise it shows "获取审核进度失败：<message>"), exported as `vnr` of module 819440 and called with
// `{ adId: <the plan's id> }` by three places: the 审核进度 popover of a plan row (index~32.cacf31fe.js @73240 and index~37.c33bfa16.js @50778) and the
// AuditProgress step list of the audit drawer (index~9.a3cc35b3.js @57545). The request layer puts the account in the query (plan-common.mjs).
//
// THE ANSWER, as the page reads it: data { showExtUrlAuditType, showContentAuditType, startAuditTime, avgWaitTime, … } —
//   showExtUrlAuditType   the 商品资质与信息审核 step: ShowExtUrlAuditType 0 Pass, 1 UnPass, 2 Auditing ("商品信息变更会触发该审核流程")
//   showContentAuditType  the 计划信息审核 step: ShowContentAuditType 0 Pass, 1 UnPass, 2 Auditing, 3 Uncommit, 4 PartPass
//   startAuditTime        shown by the popover (its default is "" — text); its format was never seen
//   avgWaitTime           shown by the popover (its default is 0 — a number); its unit was never seen
// The drawer reads a missing step code as -1 and shows "暂无审核进度"; the popover hands the whole `data` to a component that is not in the code store
// (async chunk 4621), so what else it reads is unknown: other keys are named in `otherFields` and kept by --raw. The words are the page's (audit-common.mjs).
// CHECKED: data an object; each step code a whole number when present; startAuditTime text or a number when present; avgWaitTime a number (or a number as text)
// when present. Anything else is SCHEMA_MISMATCH. A plan without any of the four fields is reported as no progress at all (the page's "暂无审核进度"), never
// as "passed".
//
// Not seen: any answer, a plan under review, a refusal (a plan that does not exist). The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import { readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { parseIdList } from '../../write-command.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountGet, checkAccountOption, enumName, mismatch, qianchuanContext } from './common.mjs';
import { isObject, kindOf } from './account-common.mjs';
import {
    AUDIT_PATHS, CONTENT_AUDIT, CONTENT_AUDIT_WORDS, EXT_URL_AUDIT, EXT_URL_AUDIT_WORDS, NO_PROGRESS_WORDS,
} from './audit-common.mjs';
import { ID_HINT } from './plan-common.mjs';

export const PATH = AUDIT_PATHS.progress;
/** The fields of the answer the page reads; every other key is named, never interpreted. */
export const READ_FIELDS = Object.freeze(['showExtUrlAuditType', 'showContentAuditType', 'startAuditTime', 'avgWaitTime']);

export const options = {
    id: { type: 'string' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan audit-progress — the review progress of one 全域推广 plan: 商品资质与信息审核 and 计划信息审核, as the plan table shows them (read only)

  --id <id>            the plan (digits; ONE) — the "id" of a row of qianchuan uni-campaigns
  --raw                add the platform's whole answer
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

The request of the plan row's 审核进度 popover and of the audit drawer: GET ${PATH}?adId=<plan id>. Two steps, each with the platform's code,
the front end's name and the page's own words: productInfo (商品资质与信息审核: Pass / UnPass / Auditing) and planInfo (计划信息审核: Pass / UnPass /
Auditing / Uncommit / PartPass); a step without a code is the page's "暂无审核进度" (unknown, never "passed"). startAuditTime and avgWaitTime are
shown as the platform sent them (their format and unit were never seen); any other key is listed in otherFields (and kept by --raw). Why an item was
rejected: qianchuan audit-suggestions. EVIDENCE GRADE B: read from the page's code; no request of this command has been captured and no answer seen,
so a real answer may differ (an answer of another shape is SCHEMA_MISMATCH). The HTTP form has not been sampled.
`;

/** One step of the progress: the code (or null), the front end's name and the page's words. */
function stepOf(data, field, names, words, what) {
    const v = data[field];
    if (v !== undefined && v !== null && !Number.isSafeInteger(v)) throw mismatch(what, `"${field}" is ${kindOf(v)}, not a whole number`);
    const code = v ?? null;
    return { code, name: enumName(names, code), words: enumName(words, code) ?? NO_PROGRESS_WORDS };
}

/** The progress of one answer, checked against the contract above. */
export function progressOf(json, what) {
    const data = json?.data;
    if (!isObject(data)) throw mismatch(what, `"data" is ${kindOf(data)}, not an object`);
    const start = data.startAuditTime;
    if (start !== undefined && start !== null && typeof start !== 'string' && !(typeof start === 'number' && Number.isFinite(start))) {
        throw mismatch(what, `"startAuditTime" is ${kindOf(start)}, not text or a number`);
    }
    const wait = data.avgWaitTime;
    const waitIsNumber = typeof wait === 'number' ? Number.isFinite(wait) : typeof wait === 'string' && wait.trim() !== '' && Number.isFinite(Number(wait));
    if (wait !== undefined && wait !== null && !waitIsNumber) throw mismatch(what, `"avgWaitTime" is ${kindOf(wait)}, not a number`);
    const productInfo = stepOf(data, 'showExtUrlAuditType', EXT_URL_AUDIT, EXT_URL_AUDIT_WORDS, what);
    const planInfo = stepOf(data, 'showContentAuditType', CONTENT_AUDIT, CONTENT_AUDIT_WORDS, what);
    return {
        productInfo: { title: '商品资质与信息审核', ...productInfo },
        planInfo: { title: '计划信息审核', ...planInfo },
        startAuditTime: start ?? null,
        avgWaitTime: wait ?? null,
        anyProgress: READ_FIELDS.some((f) => data[f] !== undefined && data[f] !== null),
        otherFields: Object.keys(data).filter((k) => !READ_FIELDS.includes(k)),
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.id === undefined || opts.id === '') throw usageError('--id is required: the plan whose review progress to read', ID_HINT);
    const [id] = parseIdList(opts.id, { name: 'id', max: 1 });
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = `计划 ${id} 的审核进度 audit/progress`;
        const json = await readJson(t, site, accountGet(site, account, PATH, { adId: id }), { what });
        const progress = progressOf(json, what);
        return {
            result: {
                site: site.id, command: 'audit-progress', planId: id, ...progress,
                ...(progress.anyProgress ? {} : { note: 'the answer carried none of the fields the page reads: the page shows 暂无审核进度 (no progress), not "passed"' }),
                answerShape: 'unverified (no answer of this request has been seen)',
                evidence: { grade: 'B', request: 'the plan row\'s 审核进度 popover and the audit drawer (uni-pmc index~32 @73240, index~9 @57545 → index~142 @15010)', seenOnTheWire: false },
                ...(opts.raw ? { raw: json } : {}),
            },
        };
    } finally {
        t.close();
    }
}

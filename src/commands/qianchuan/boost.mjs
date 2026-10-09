// `qianchuan boost`: the account's 一键起量 — its boost tasks and the account-level boost status.
//
// Same two reads, in the same order, that the 账户起量管理 page (/tools/smart-boost/smart-boost-tools/account-boost-manage,
// captured 2026-09-28) sends:
// - GET /ad/api/tool/agw/account/boost/status with aavid / gfversion;
// - GET /ad/api/tool/agw/account/boost/list with page / pageSize (from 1; the page asks 10) and aavid / gfversion.
// The page's own app header (X-CSRFToken) is not sent.
//
// Answer contract (seen live 2026-09-28):
//   status: { data: { status: <int>, authForAdLab: <bool>, guideToAccountBoostSwitch: <bool>, guideText: <text> },
//     status_code, message };
//   list: { data: { raiseList: [], pagination: { page: <int>, pageSize: <int>, totalPage: <int>, totalNum: "<n>" } },
//     status_code, message } — pagination's first three fields are JSON numbers here, totalNum a string of digits.
// The account had no boost task, so ONLY AN EMPTY LIST HAS BEEN SEEN: the row fields of raiseList are unknown, rows are
// returned exactly as the platform sends them (nothing is projected or renamed), and only the list, the pagination object
// and totalNum are checked. What status.status's codes mean, and what authForAdLab and
// guideToAccountBoostSwitch decide, is unverified — the answer's own values are shown. guideText is the platform's own hint
// text, passed through. The front end's shared typings define boost-related enums (AssistTaskScene, RaiseTarget,
// Roi2RaiseStatus, ProductBoostStatus), but no captured code ties any of them to these fields, so none is applied.
// The status is checked as far as one observation allows: status must be a whole number; authForAdLab,
// guideToAccountBoostSwitch and guideText were there in the captured answer but nothing shows they always are (an account
// without the boost permission was not seen), so a missing one reads as null while one of another type is SCHEMA_MISMATCH.
//
// Not seen: a non-empty raiseList, a second page, another status code, an account without the boost permission. The HTTP
// form has not been sampled.

import { readJson, readList, rowsField, objectField, totalField, LIST_HELP, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { DyError, usageError } from '../../errors.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, qianchuanContext } from './common.mjs';

export const options = { ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

/** The paging flags as LIST_HELP words them, except --raw: it swaps the status for the platform's whole answer; the rows are never projected. */
const LIST_FLAGS_HELP = LIST_HELP.replace(/^ {2}--raw .*$/m,
    '  --raw                the status becomes the whole platform answer; the rows are never projected, so they are the same either way');

export const help = `dy qianchuan boost — the account's 一键起量: boost tasks and the account boost status (read only)

${ACCOUNT_HELP}${LIST_FLAGS_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Two reads, as the 账户起量管理 page sends them: the status (status, authForAdLab, guideToAccountBoostSwitch, guideText — the
platform's own values; their codes are not named) and the task list (page size 10 as the page; up to 50 allowed but
unverified). Only an EMPTY task list has been seen live, so rows are returned exactly as the platform sends them (their
fields, and so any units, are unknown), with no projected columns; an empty result means "this account answered no boost
tasks", and when rows do come back the result says rowShape: "unverified". The status carries codes and flags, no units; a
status field of another type than the captured one is a SCHEMA_MISMATCH (a missing one is null). With --raw the status is
the whole platform answer instead of the four fields.
`;

const said = (v) => {
    if (Array.isArray(v)) return 'a list';
    if (typeof v === 'object') return 'an object';
    if (typeof v === 'string') return JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v);
    return `a ${typeof v} (${String(v)})`;
};

/** A status field that may be absent (null) but, when there, has the type the capture showed. */
function statusField(data, field, what, type, expected) {
    const v = data[field];
    if (v === undefined || v === null) return null;
    if (typeof v !== type) {
        throw new DyError('SCHEMA_MISMATCH', `${what}: "${field}" is ${said(v)}, not ${expected}; the answer's shape is not the one this command was built on`,
            { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
    }
    return v;
}

/** The status answer checked against the contract above: `data` an object and status a whole number; the rest is null when missing and a mismatch when of another type. */
export function boostStatus(json, what) {
    const data = objectField(json, 'data', what);
    if (!Number.isInteger(data.status)) {
        throw new DyError('SCHEMA_MISMATCH',
            `${what}: "status" is ${data.status === undefined ? 'missing' : `not a whole number (${JSON.stringify(data.status)})`}; the answer's shape is not the one this command was built on`,
            { hint: 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.' });
    }
    const guideText = statusField(data, 'guideText', what, 'string', 'text');
    return {
        status: data.status,
        authForAdLab: statusField(data, 'authForAdLab', what, 'boolean', 'true/false'),
        guideToAccountBoostSwitch: statusField(data, 'guideToAccountBoostSwitch', what, 'boolean', 'true/false'),
        guideText: guideText === '' ? null : guideText,
    };
}

/** One list answer's rows and total, checked against the contract above. */
export function boostPage(json, what) {
    const data = objectField(json, 'data', what);
    return {
        list: rowsField(data, 'raiseList', what),
        total: totalField(objectField(data, 'pagination', what), 'totalNum', what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // The page asks for 10. How far the platform lets the size go has not been tried.
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: 50 });
    // --aavid is also checked in qianchuanContext, but only once the transport exists: a bad one is refused here, before a
    // session file or Chrome is touched.
    if (opts.aavid !== undefined && !/^\d+$/.test(opts.aavid)) throw usageError('--aavid must be digits');
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const whatStatus = '一键起量 status';
        const statusJson = await readJson(t, site, buildRequest({ site, path: '/ad/api/tool/agw/account/boost/status', query: accountQuery(account) }), { what: whatStatus });
        const status = boostStatus(statusJson, whatStatus);
        const list = await readList({
            name: '千川一键起量', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `一键起量 list page ${page}`;
                const request = buildRequest({
                    site, path: '/ad/api/tool/agw/account/boost/list',
                    query: { page: String(page), pageSize: String(pageSize), ...accountQuery(account) },
                });
                return boostPage(await readJson(t, site, request, { what }), what);
            },
        });
        // No row of this list has ever been seen live: a result with rows says so instead of looking like a checked shape.
        return { result: { site: site.id, command: 'boost', status: opts.raw ? statusJson : status, ...list, ...(list.returned > 0 ? { rowShape: 'unverified' } : {}) } };
    } finally {
        t.close();
    }
}

// `qianchuan auto-rules`: the account's 自动规则 — the platform's automatic rules, listed.
//
// Same request the 规则管理 page (/tools/automatic-rules/rule-management/rule-manage, captured 2026-09-28) sends:
// GET /ad/ecom/marketing/api/v1/automaticRules/ruleList with page / pageSize (from 1; the page asks 10) and aavid /
// gfversion. The page's own app header (X-CSRFToken, the only app header the capture shows) is not sent. This is the list
// only: rule details, creating, editing, switching and deleting rules are other requests that were not captured and are
// not offered here.
//
// Answer contract (seen live 2026-09-28): { data: { allowMaxCount: "<n>", advRuleCount: "<n>", ruleList: [],
// pagination: { page: <int>, pageSize: <int>, totalPage: <int>, totalNum: "<n>" } }, status_code, message } — the pagination's
// first three fields are JSON numbers, totalNum and the two counters strings of digits. The account had no rule, so ONLY AN
// EMPTY LIST HAS BEEN SEEN: the row fields of ruleList are unknown, rows are returned exactly as the platform sends them (no
// projection), and only the list, the pagination object, totalNum and the two counters are checked. The counters were in the
// captured answer, so both are required: a missing one, or one that is not a whole number (a string of digits or a number),
// is SCHEMA_MISMATCH — not a null, which would read as "the platform reported none". allowMaxCount and advRuleCount read as
// the names suggest (how many rules the account may have, how many it has) but that is unverified. The front end's shared
// typings define RuleStatus (1 Running, 2 Stop, 3 Delete, 4 Suspended) and RuleStopReason (0 Default, 101 Manual,
// 102 BalanceNotSufficient, 103 SystemError, 104 RenewalCountLimit, 105 NotSupportPaymentType, 106 BindObjectInvalid); no captured
// code ties them to a row field, so they are not applied and a rule's status stays whatever code the platform sends.
//
// Not seen: a non-empty ruleList, a second page. The HTTP form has not been sampled.

import { readJson, readList, rowsField, objectField, totalField, LIST_HELP, LIST_OPTIONS, listOptions } from '../../read.mjs';
import { DyError, usageError } from '../../errors.mjs';
import { reportedTotal } from '../../paging.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, qianchuanContext } from './common.mjs';

export const options = { ...LIST_OPTIONS, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' } };

/** The paging flags as LIST_HELP words them, except --raw: nothing of these rows is projected, so it has nothing to keep. */
const LIST_FLAGS_HELP = LIST_HELP.replace(/^ {2}--raw .*$/m,
    '  --raw                accepted like the other lists; the rows are never projected, so it changes nothing');

export const help = `dy qianchuan auto-rules — the account's 自动规则 (platform automatic rules), listed (read only)

${ACCOUNT_HELP}${LIST_FLAGS_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Same request as the 规则管理 page (page size 10 as the page; up to 50 allowed but unverified). allowMaxCount and advRuleCount
are the platform's two counters from the first answer (whole numbers; both were in the captured answer, so a missing or
malformed one is a SCHEMA_MISMATCH, not a null). Only an EMPTY rule list has been seen live, so rows are returned exactly as
the platform sends them (their fields, and so any units, are unknown), with no projected columns and no named status; an
empty result means "this account answered no rules", and when rows do come back the result says rowShape: "unverified".
Details, creating, editing and switching rules are not part of this command.
`;

const HINT = 'Nothing was concluded from this answer. Capture the page again and compare the answer shape.';

const said = (v) => {
    if (v === undefined) return 'missing';
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'a list';
    if (typeof v === 'object') return 'an object';
    if (typeof v === 'string') return JSON.stringify(v.length > 40 ? `${v.slice(0, 40)}…` : v);
    return `a ${typeof v} (${String(v)})`;
};

/** A counter the captured answer carried: a whole number as digits or a number; anything else is SCHEMA_MISMATCH. */
function counter(data, field, what) {
    const n = reportedTotal(data[field]);
    if (n === null) {
        throw new DyError('SCHEMA_MISMATCH', `${what}: "${field}" is ${said(data[field])}, not a whole number; the answer's shape is not the one this command was built on`, { hint: HINT });
    }
    return n;
}

/** One answer's rules, total and counters, checked against the contract above. */
export function rulePage(json, what) {
    const data = objectField(json, 'data', what);
    return {
        list: rowsField(data, 'ruleList', what),
        total: totalField(objectField(data, 'pagination', what), 'totalNum', what),
        allowMaxCount: counter(data, 'allowMaxCount', what),
        advRuleCount: counter(data, 'advRuleCount', what),
    };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    const paging = listOptions(opts, { defaultPageSize: 10, maxPageSize: 50 });
    // --aavid is also checked in qianchuanContext, but only once the transport exists: a bad one is refused here, before a
    // session file or Chrome is touched.
    if (opts.aavid !== undefined && !/^\d+$/.test(opts.aavid)) throw usageError('--aavid must be digits');
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        let counters = null;
        const list = await readList({
            name: '千川自动规则', ...paging, firstPage: 1,
            readPage: async (page, pageSize) => {
                const what = `自动规则 page ${page}`;
                const request = buildRequest({
                    site, path: '/ad/ecom/marketing/api/v1/automaticRules/ruleList',
                    query: { page: String(page), pageSize: String(pageSize), ...accountQuery(account) },
                });
                const answer = rulePage(await readJson(t, site, request, { what }), what);
                counters ??= { allowMaxCount: answer.allowMaxCount, advRuleCount: answer.advRuleCount };
                return { list: answer.list, total: answer.total };
            },
        });
        // No row of this list has ever been seen live: a result with rows says so instead of looking like a checked shape.
        return { result: { site: site.id, command: 'auto-rules', ...counters, ...list, ...(list.returned > 0 ? { rowShape: 'unverified' } : {}) } };
    } finally {
        t.close();
    }
}

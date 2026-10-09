// `qianchuan account-features`: the feature switches the platform holds for this account (QC-01) — the flag map every 千川 page loads at start-up and keeps as its
// `window.whiteList` (灰度 / 白名单 flags: which functions this account may see or use). One request, the map as the platform sends it, with a filter.
//
// Same request as the page (captured 2026-09-28, 57 requests on 11 pages): GET /ad/api/v1/account/user/get-whitelist with aavid (the page sends the account alone; create-reads.mjs
// documents it). Answer contract (57 captures; 622 keys in the account that was captured): { status_code, message, data: { "<flag>": <true|false>, … } } — 621 booleans and one
// whole number (productNobidAllowBidType, a bid-type code). Checked here: `data` is an object with at least one key (an empty map would read as "no switches" and every captured
// account had hundreds: SCHEMA_MISMATCH instead), every value is a boolean or a whole number (any other value, and its key, is SCHEMA_MISMATCH: the page reads flags as booleans).
// The flags' NAMES are the platform's own; what each one governs is not known beyond its name (a few are read by other commands: `batch_operation_v2`, `hitProductNobidAllowList`, …), so
// nothing is interpreted. The projection is a LIST of { name, value } (a map keyed by whatever the platform sends could be shadowed by a key such as "__proto__").
// This is what the account MAY use as the page decides it; it is not the user's role (qianchuan account-info) and not a check that a function works. Not seen: a non-flag value.
// The HTTP form has not been sampled.

import { positiveInt } from '../../args.mjs';
import { usageError } from '../../errors.mjs';
import { objectField, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';
import { kindOf } from './account-common.mjs';
import { buildRequest } from '../../request.mjs';

export const PATH = '/ad/api/v1/account/user/get-whitelist';

export const options = {
    name: { type: 'string' }, enabled: { type: 'boolean' }, disabled: { type: 'boolean' }, limit: { type: 'string' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan account-features — the feature switches the platform holds for this account: the 灰度 / 白名单 flag map of the pages (read only)

  --name <text>        only flags whose name contains this text (case-insensitive)
  --enabled            only flags that are true                --disabled  only flags that are false   (not both)
  --limit <n>          at most this many flags in the list (counts always cover the whole map)
${ACCOUNT_HELP}  --raw                keep the platform's whole data object instead of the list
  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request: GET /ad/api/v1/account/user/get-whitelist — the flag map every page loads at start-up. total / enabled / disabled / numeric count the whole map; flags is the list of
{ name, value } after the filter, sorted by name. A flag is true / false, or a whole number (one such flag was captured: productNobidAllowBidType). Names are the platform's own and
their meaning is not known beyond the name: nothing is interpreted. An empty map, or a value that is neither a boolean nor a whole number, is SCHEMA_MISMATCH. The HTTP form has not been sampled.
`;

/** The flag list of a get-whitelist answer, checked against the contract above: [{ name, value }] in the platform's key order. */
export function featureFlags(json, what) {
    const data = objectField(json, 'data', what);
    const entries = Object.entries(data);
    if (entries.length === 0) throw mismatch(what, '"data" holds no flag, but every captured account had hundreds');
    return entries.map(([name, value]) => {
        if (typeof value === 'boolean') return { name, value };
        if (typeof value === 'number' && Number.isSafeInteger(value)) return { name, value };
        throw mismatch(what, `the flag "${name.slice(0, 60)}" is ${kindOf(value)}, not a boolean or a whole number`);
    });
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    checkAccountOption(opts);
    if (opts.enabled && opts.disabled) throw usageError('--enabled and --disabled together select nothing: give one of them');
    if (opts.name !== undefined && (opts.name === '' || opts.name.length > 100)) throw usageError('--name is a text of 1 to 100 characters');
    const limit = opts.limit === undefined ? null : positiveInt(opts, 'limit');
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = '功能白名单 get-whitelist';
        // The page's own request: the account alone (create-reads.mjs: the start-up requests carry no gfversion).
        const json = await readJson(t, site, buildRequest({ site, path: PATH, query: { aavid: account.aavid } }), { what });
        const all = featureFlags(json, what);
        const needle = opts.name === undefined ? null : opts.name.toLowerCase();
        const matched = all.filter((f) => (needle === null || f.name.toLowerCase().includes(needle))
            && (!opts.enabled || f.value === true) && (!opts.disabled || f.value === false));
        const shown = [...matched].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).slice(0, limit ?? matched.length);
        return {
            result: {
                site: site.id, command: 'account-features',
                total: all.length, enabled: all.filter((f) => f.value === true).length, disabled: all.filter((f) => f.value === false).length,
                numeric: all.filter((f) => typeof f.value === 'number').length,
                filter: { name: opts.name ?? null, enabled: Boolean(opts.enabled), disabled: Boolean(opts.disabled) },
                matched: matched.length, returned: shown.length,
                ...(opts.raw ? { raw: json.data } : { flags: shown }),
                evidence: { grade: 'A (answer captured, 57 requests, structure)' },
                note: 'the names are the platform\'s; what a flag governs is not known beyond its name',
            },
        };
    } finally {
        t.close();
    }
}

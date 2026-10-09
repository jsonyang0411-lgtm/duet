// `qianchuan dict-audience-estimate`: the platform's own estimate of how many people an audience definition covers and how many times it would be shown — the 覆盖预估 of the
// 千川 creation pages (QC-13). Read only: a POST that asks and changes nothing.
//
// The request is the one the 标准推广 creation page sent (captured 2026-09-28, once, `create-feed-live`): POST /ad/api/creation/agw/audience-estimate, query aavid and gfversion (the page's
// signature parameter is added by the page itself), Content-Type application/json, body { "MarGoal": 2, "ExternalAction": 167, "Audience": { "name": "", "ecomGuestType": 0,
// "searchAudienceExtend": 1, "audienceType": 3, "autoExtendEnabled": 0, "district": "all", "qcLimitedRegion": 1 } } — NO `aavid` in the body (the account is in the query only), and the
// headers X-CSRFToken, qc-sid, qc-date, qc-auth, qc-key. This command sends the body's keys in that order, the request layer's signature headers (qc-date / qc-key / qc-auth over the body text,
// create-signing.mjs) and X-CSRFToken when the tab has the cookie; qc-sid is not sent (a window global). The endpoint name is in the ecom marketing app's request table as `audienceEstimateNew`
// (8145.471ddc12.js, module 76526 @177360).
//
// Answer contract (seen once, 2026-09-28): { data: { crowdCoverTotal: "<digits>", showCntTotal: "<digits>" }, status_code: 0, message: <text> } — both counts are strings of digits (10 and
// 11 digits in the capture). Both are REQUIRED here (missing or of another type is SCHEMA_MISMATCH, never a zero); they are returned as the platform sent them, with `crowdCoverTotalNumber` /
// `showCntTotalNumber` when the digits fit a JavaScript integer exactly (null otherwise: never a rounded number).
//
// UNITS AND MEANING: unverified. The names say "audience coverage" and "show count"; that the first counts people and the second impressions, and over what period, is read from the names only.
// WHAT WAS SEEN: exactly one combination — MarGoal 2, ExternalAction 167 and the audience above. MarGoal takes 1 (推商品) or 2 (推直播间) in the front end's own enum, and ExternalAction is the
// conversion goal; any other combination (the result says `seenCombination: false`) has never been answered and may be refused by the platform, which then speaks for itself. `--audience`
// takes a JSON file with the audience object: its keys must be ones the page's audience forms send (the captured ones and the package form's, tools-spec.mjs AUDIENCE_FIELDS), each value text,
// a number, true / false or a list of those; nothing else is sent. The HTTP form has not been sampled.

import fs from 'node:fs';
import { usageError } from '../../errors.mjs';
import { qianchuanWriteContext } from '../../qianchuan-account.mjs';
import { objectField, readJson } from '../../read.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, checkAccountOption, mismatch } from './common.mjs';
import { findRepeatedKey } from './create-plan-file.mjs';
import { buildSignedPost } from './create-signing.mjs';
import { AUDIENCE_FIELDS } from './tools-spec.mjs';

export const PATH = '/ad/api/creation/agw/audience-estimate';
/** The audience of the one captured request: what the page sends when nothing is targeted. */
export const CAPTURED_AUDIENCE = Object.freeze({ name: '', ecomGuestType: 0, searchAudienceExtend: 1, audienceType: 3, autoExtendEnabled: 0, district: 'all', qcLimitedRegion: 1 });
const CAPTURED = Object.freeze({ marGoal: 2, externalAction: 167 });
/** The keys an audience may carry here: those of the captured request and those of the package form's audience. */
export const AUDIENCE_KEYS = Object.freeze([...new Set([...Object.keys(CAPTURED_AUDIENCE), ...AUDIENCE_FIELDS])]);
const MAX_FILE = 100_000;

export const options = {
    'mar-goal': { type: 'string' }, 'external-action': { type: 'string' }, audience: { type: 'string' }, raw: { type: 'boolean' },
    ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan dict-audience-estimate — the platform's estimate of an audience's coverage and shows (read only)

The 覆盖预估 of the 千川 creation pages: POST ${PATH} { MarGoal, ExternalAction, Audience }. It asks; it changes nothing.

  --mar-goal <n>       1 (推商品) or 2 (推直播间), required. Only 2 has been seen answered.
  --external-action <n>  the conversion goal's code (digits), required. Only 167 has been seen answered.
  --audience <file>    the audience as a JSON object (default: the audience of the one captured request — nothing targeted: name "", ecomGuestType 0, searchAudienceExtend 1,
                       audienceType 3, autoExtendEnabled 0, district "all", qcLimitedRegion 1). Keys allowed: ${AUDIENCE_KEYS.join(', ')}; each value text, a number, true / false or a list of those.
  --raw                also return the platform's whole answer
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, as the creation page sends it (the account in the query only; the body's keys in the page's order; the request layer's qc-date / qc-key / qc-auth signature and X-CSRFToken when the
tab has the cookie). Answer: crowdCoverTotal and showCntTotal, strings of digits, returned as sent (with a number beside each when the digits fit a JavaScript integer exactly). Their unit is
unverified — the names say coverage and shows, nothing more. Exactly one combination has been seen answered (MarGoal 2, ExternalAction 167, the default audience): the result says
seenCombination false for any other, which may be refused by the platform. The HTTP form has not been sampled.
`;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const primitive = (v) => typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/** The audience of --audience: a JSON file of at most 100 KB with no key twice, an object with allowed keys and values that are text, numbers, booleans or lists of those. */
export function readAudienceFile(file) {
    let text;
    let value;
    try {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > MAX_FILE) throw new Error('size');
        text = fs.readFileSync(file, 'utf8');
        value = JSON.parse(text);
        if (findRepeatedKey(text)) throw new Error('repeated');
    } catch {
        throw usageError('--audience needs a regular JSON file of at most 100 KB, without a key named twice or excessive nesting');
    }
    if (!isObject(value)) throw usageError('--audience must hold a JSON object');
    const unknown = Object.keys(value).filter((k) => !AUDIENCE_KEYS.includes(k));
    if (unknown.length) throw usageError(`--audience has key(s) the audience forms do not send: ${unknown.slice(0, 3).map((k) => k.slice(0, 40)).join(', ')}${unknown.length > 3 ? ` (and ${unknown.length - 3} more)` : ''}`, `Allowed: ${AUDIENCE_KEYS.join(', ')}.`);
    for (const [k, v] of Object.entries(value)) {
        if (!(primitive(v) || (Array.isArray(v) && v.length <= 500 && v.every(primitive)))) throw usageError(`--audience: "${k}" must be text, a number, true / false or a list of those`);
    }
    return value;
}

/** The value of a digit-string option as a whole number: a positive integer of at most six digits, no leading zero. */
function code(opts, name, allowed = null) {
    const v = opts[name];
    if (v === undefined || v === '') throw usageError(`--${name} is required`);
    if (!/^[1-9]\d{0,5}$/.test(v)) throw usageError(`--${name} must be a whole number (digits, no leading zero, at most six)`);
    if (allowed !== null && !allowed.includes(Number(v))) throw usageError(`--${name} must be ${allowed.join(' or ')}`);
    return Number(v);
}

/** The answer's two counts, checked against the contract above. */
export function estimatePage(json, what) {
    const data = objectField(json, 'data', what);
    const out = {};
    for (const field of ['crowdCoverTotal', 'showCntTotal']) {
        const v = data[field];
        if (typeof v !== 'string' || !/^\d+$/.test(v)) throw mismatch(what, `"${field}" is ${v === undefined ? 'missing' : v === null ? 'null' : typeof v === 'string' ? 'text that is not a string of digits' : `a ${typeof v}`}, not a string of digits`);
        out[field] = v;
        out[`${field}Number`] = Number.isSafeInteger(Number(v)) ? Number(v) : null;
    }
    return out;
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // The account option first, then the rest; nothing is made before every check has passed.
    checkAccountOption(opts);
    const marGoal = code(opts, 'mar-goal', [1, 2]);
    const externalAction = code(opts, 'external-action');
    const audience = opts.audience === undefined ? { ...CAPTURED_AUDIENCE } : readAudienceFile(opts.audience);
    const seenCombination = marGoal === CAPTURED.marGoal && externalAction === CAPTURED.externalAction && opts.audience === undefined;
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanWriteContext(t, opts);
        const what = '受众覆盖预估 audience-estimate';
        const request = buildSignedPost(account, PATH, { MarGoal: marGoal, ExternalAction: externalAction, Audience: audience });
        const json = await readJson(t, site, request, { what });
        const estimate = estimatePage(json, what);
        return {
            result: {
                site: site.id, command: 'dict-audience-estimate', request: { marGoal, externalAction, audienceKeys: Object.keys(audience) }, seenCombination,
                estimate, units: 'unverified: the names say audience coverage and show count',
                ...(opts.raw ? { raw: json } : {}),
            },
        };
    } finally {
        t.close();
    }
}

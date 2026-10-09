// `qianchuan custom-crowds`: the crowd packs the 千川 creation pages offer for targeting — the platform's fixed ones and the advertiser's own (QC-13).
//
// Same request the creation and 标准推广 pages send (captured 2026-09-28, three times): GET /ad/api/creation/agw/ad/get-custom-crowd with
// awemeUserId and aavid (one capture also carried gfversion; the page's signature parameter and app headers are not sent). awemeUserId was the
// text "0" in all three captures (no 抖音号 chosen yet); it is content, so --aweme-user-id passes any digits, but only "0" has been seen answered.
//
// Answer contract (seen, three identical answers): { data: { advCads: [], fixedCads: [row×3] }, status_code, message }. The advertiser's own list
// (advCads) was EMPTY in every capture: its rows are returned exactly as the platform sends them and their fields are not known. The fixed list held
// three rows, each with all of: id (a string of digits), name (text), createTime and modifyTime (text, empty on all three), status, isdel, secondType,
// source, customType (integers, all 0), coverNum (a string of digits), customTypeName (text, empty), tagType (an integer: 1, 2 and 3 on the three rows),
// existAppInfo and existOfflineTag (booleans, false), tooltips and desc (text, empty). Every one of them is REQUIRED on a fixed row (missing or of another
// type is SCHEMA_MISMATCH, never a null); the ids are unique. An empty text reads as null in the projection (it says nothing).
//
// Units and enumerations: coverNum is the platform's own number (what it counts, and in what unit, is unverified); status, isdel, secondType, source and
// customType were 0 on every row and tagType 1, 2 and 3 — all kept as the platform's codes with no name. Not seen: an advertiser's own crowd, another
// awemeUserId, an error answer. The HTTP form has not been sampled.

import { usageError } from '../../errors.mjs';
import { readJson, rowsField, objectField } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES } from '../../sites.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, checkAccountOption, mismatch, qianchuanContext } from './common.mjs';

export const options = {
    'aweme-user-id': { type: 'string' }, raw: { type: 'boolean' }, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy qianchuan custom-crowds — the crowd packs offered for targeting: the platform's fixed ones and the advertiser's own (read only)

  --aweme-user-id <id> the 抖音号 the pack list is asked for (digits; default 0, the only value seen answered)
  --raw                keep every field the platform returned instead of the projected columns
${ACCOUNT_HELP}  --no-open            do not open a background tab when no 千川 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

One request, as the creation pages send it (awemeUserId, aavid, gfversion). fixed: the platform's packs — id, name, coverNum (the platform's own
number; its unit is unverified), tagType and the other codes as the platform sent them (no names), empty texts as null. advertiser: the account's own
packs, exactly as the platform sends them: that list was empty in every capture, so its row fields are not known. The HTTP form has not been sampled.
`;

// Every field of a fixed row, with its type: 'digits' a string of digits, 'text' a string (may be empty), 'int' a safe integer, 'bool' a boolean.
const FIXED_FIELDS = Object.freeze({
    id: 'digits', name: 'text', createTime: 'text', modifyTime: 'text', status: 'int', coverNum: 'digits', isdel: 'int', secondType: 'int',
    source: 'int', customType: 'int', customTypeName: 'text', tagType: 'int', existAppInfo: 'bool', existOfflineTag: 'bool', tooltips: 'text', desc: 'text',
});
const OK = {
    digits: (v) => typeof v === 'string' && /^\d+$/.test(v),
    text: (v) => typeof v === 'string',
    int: (v) => Number.isSafeInteger(v),
    bool: (v) => typeof v === 'boolean',
};
const textOrNull = (v) => (v === '' ? null : v);

/** One fixed row, checked field by field against the contract above and projected. */
export function fixedRow(r, i, what) {
    for (const [field, kind] of Object.entries(FIXED_FIELDS)) {
        if (!OK[kind](r[field])) throw mismatch(what, `fixedCads row ${i}: "${field}" is missing or not ${kind === 'digits' ? 'a string of digits' : kind === 'int' ? 'an integer' : kind === 'bool' ? 'true/false' : 'text'}`);
    }
    if (r.name === '') throw mismatch(what, `fixedCads row ${i}: "name" is empty`);
    return {
        id: r.id, name: r.name, coverNum: r.coverNum, tagType: r.tagType, status: r.status, isdel: r.isdel, secondType: r.secondType, source: r.source,
        customType: r.customType, customTypeName: textOrNull(r.customTypeName), existAppInfo: r.existAppInfo, existOfflineTag: r.existOfflineTag,
        tooltips: textOrNull(r.tooltips), desc: textOrNull(r.desc), createTime: textOrNull(r.createTime), modifyTime: textOrNull(r.modifyTime),
    };
}

/** The answer's two lists, checked against the contract above. */
export function crowdPage(json, what) {
    const data = objectField(json, 'data', what);
    const fixed = rowsField(data, 'fixedCads', what, { id: 'id' });
    const advertiser = rowsField(data, 'advCads', what);
    advertiser.forEach((r, i) => {
        if (r === null || typeof r !== 'object' || Array.isArray(r)) throw mismatch(what, `advCads row ${i} is not an object`);
        if (Object.keys(r).length === 0) throw mismatch(what, `advCads row ${i} is an empty object (an empty shape is not a crowd pack, and not "no packs")`);
    });
    const seen = new Set();
    fixed.forEach((r, i) => {
        fixedRow(r, i, what);
        if (seen.has(r.id)) throw mismatch(what, `fixedCads row ${i}: the id appears twice in the answer`);
        seen.add(r.id);
    });
    return { fixed, advertiser };
}

export async function run(opts, ctx) {
    const site = SITES.qianchuan;
    // The account option first, then the rest; nothing is made before every check has passed.
    checkAccountOption(opts);
    const awemeUserId = opts['aweme-user-id'] ?? '0';
    if (!/^\d{1,32}$/.test(awemeUserId)) throw usageError('--aweme-user-id must be digits');
    const t = await makeTransport(site, opts, ctx);
    try {
        const account = await qianchuanContext(t, opts);
        const what = `自定义人群包 get-custom-crowd (awemeUserId ${awemeUserId === '0' ? '0' : '…'})`;
        const request = buildRequest({ site, path: '/ad/api/creation/agw/ad/get-custom-crowd', query: { awemeUserId, ...accountQuery(account) } });
        const page = crowdPage(await readJson(t, site, request, { what }), what);
        return {
            result: {
                site: site.id, command: 'custom-crowds', awemeUserId,
                fixed: { total: null, returned: page.fixed.length, complete: null, rows: opts.raw ? page.fixed : page.fixed.map((r, i) => fixedRow(r, i, what)) },
                advertiser: { total: null, returned: page.advertiser.length, complete: null, rows: page.advertiser },
            },
        };
    } finally {
        t.close();
    }
}

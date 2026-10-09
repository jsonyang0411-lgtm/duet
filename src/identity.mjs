// Who is this session? Five things that must not be mixed up (docs/IDENTITY-PLAN.md):
//
//   session source  where the login came from: a saved file, the debugged Chrome now. Provenance, not identity.
//   claimed         what the session or the command line says the account is: the aavid saved from a tab URL, --aavid.
//                   A claim. Saving it proves nothing.
//   returned        what the PLATFORM says, in answer to a read-only identity request made with this session. The only
//                   evidence there is.
//   expected        what the caller says it must be (--expect-…, DY_EXPECT_…). The caller's decision; never read from
//                   the session file, which would make the check circular.
//   verdict         the outcome of setting returned against expected.
//
// A session is "verified" only when returned equals expected. A saved aavid, a young session file, cookie names, or two
// runs that read the same products are not identity. "Could not check" is never "checked and fine".

import { usageError } from './errors.mjs';

/** NOT_CHECKED: no identity request was made. OBSERVED: the platform answered, nothing was expected, nothing compared.
 *  MATCH: everything expected equals what the platform returned. MISMATCH: something expected differs, or the sites disagree
 *  with each other. UNVERIFIABLE: no usable answer, or the answer lacks a field that was expected. */
export const VERDICT = Object.freeze({
    NOT_CHECKED: 'NOT_CHECKED', OBSERVED: 'OBSERVED', MATCH: 'MATCH', MISMATCH: 'MISMATCH', UNVERIFIABLE: 'UNVERIFIABLE',
});

/** shopId: the shop (店铺); advertiserId: the 千川 advertiser account (aavid); userId: the logged-in user. Digits only. */
export const FIELDS = Object.freeze(['shopId', 'advertiserId', 'userId']);

const DIGITS = /^\d{1,32}$/;

/**
 * Keep only fields that are a plain identifier (numbers become strings): a name or a sentence is not an ID. A field that
 * is there but cannot be used is reported in `problems` instead of vanishing — a JSON number above 2^53 has already
 * been rounded by the time it is parsed, so it must not be compared.
 * @returns {{ids: Record<string,string>, problems: {field: string, reason: string}[]}}
 */
function pick(fields) {
    const ids = {};
    const problems = [];
    for (const [field, v] of Object.entries(fields)) {
        if (v === undefined || v === null || v === '') continue;
        if (typeof v === 'number') {
            if (v < 0) problems.push({ field, reason: 'a negative number, not an identifier' });
            else if (!Number.isSafeInteger(v)) problems.push({ field, reason: 'a number too large to be read exactly (JSON numbers above 2^53 are rounded)' });
            else if (v === 0) problems.push({ field, reason: 'an id of zero (an anonymous or unset session), not an identity' });
            else ids[field] = String(v);
        } else if (typeof v === 'string' && DIGITS.test(v)) {
            if (/^0+$/.test(v)) problems.push({ field, reason: 'an id of zero (an anonymous or unset session), not an identity' });
            else ids[field] = v;
        } else {
            problems.push({ field, reason: 'not a plain identifier' });
        }
    }
    return { ids, problems };
}

/**
 * The read-only identity request of each site and how to read its answer. All four are GETs that the site's own page
 * made in the 2026-09-28 captures (ids below appear there as the SAME value across the four sites — that is the
 * cross-site anchor). `http` is what a live run showed about the same request sent WITHOUT the page signature:
 * 'unverified' = never tried; 'answered' = it answered 200 with the same identity as the page transport (2026-09-29, one
 * account, one request per site — an observation, not a guarantee). Nothing here marks an endpoint page-only: 百应
 * enforces the signature on `getList` but answered `getUser` without it, so this is judged one endpoint at a time.
 *   path/query: what the page sent, minus the parameters the page SDK or page code adds.
 *   fields: which of FIELDS the answer can carry (what an expectation on this site can be checked against).
 *   read(json): { ids, problems } — the identifiers found, and the fields that were there but unusable.
 */
export const IDENTITY_SOURCES = Object.freeze({
    fxg: {
        path: '/shopuser/cb/price/shopInfo', query: { _bid: 'ecom_market_shop', appid: '1' },
        fields: ['shopId'],
        read: (j) => pick({ shopId: j?.data?.shopId }),
        http: 'answered',
    },
    compass: {
        path: '/ecomauth/loginv1/get_account_info', query: { login_source: 'compass' },
        fields: ['shopId', 'userId'],
        // The page does not sign this call (the login service path); 罗盘 calls the shop "account".
        read: (j) => pick({ shopId: j?.data?.account_id, userId: j?.data?.uid }),
        http: 'answered',
    },
    qianchuan: {
        path: '/ad/api/v1/account/user/info', needsAccount: true,
        fields: ['shopId', 'advertiserId', 'userId'],
        read: (j) => pick({ shopId: j?.data?.shopInfo?.shopId, advertiserId: j?.data?.accountInfo?.advId, userId: j?.data?.userInfo?.userId }),
        http: 'answered',
    },
    buyin: {
        path: '/index/getUser',
        fields: ['shopId', 'userId'],
        read: (j) => pick({ shopId: j?.data?.shop_id, userId: j?.data?.login_user_id }),
        http: 'answered',
    },
});

/** An identifier for display: the last three characters only. Full account and shop ids do not go into outputs. */
export function maskId(v) {
    const s = String(v);
    return s.length > 3 ? `***${s.slice(-3)}` : '***';
}

export const maskFields = (fields) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, maskId(v)]));

/**
 * `returned` set against `expected`, for the fields this site can carry (`applicable`).
 * @returns {{verdict: string, compared: string[], mismatched: string[], missing: string[]}}
 */
export function compareIdentity(returned, expected, applicable = FIELDS) {
    const asked = FIELDS.filter((f) => applicable.includes(f) && expected[f] !== undefined);
    const compared = [];
    const mismatched = [];
    const missing = [];
    for (const f of asked) {
        if (returned[f] === undefined) {
            missing.push(f);
        } else {
            compared.push(f);
            if (returned[f] !== expected[f]) mismatched.push(f);
        }
    }
    let verdict;
    if (asked.length === 0) verdict = Object.keys(returned).length ? VERDICT.OBSERVED : VERDICT.UNVERIFIABLE;
    else if (mismatched.length) verdict = VERDICT.MISMATCH;
    else if (missing.length) verdict = VERDICT.UNVERIFIABLE; // could not check is not checked and fine
    else verdict = VERDICT.MATCH;
    return { verdict, compared, mismatched, missing };
}

/**
 * Whether the sites that answered agree with each other on a field. Sessions of one shop return the same shopId (and
 * the same login userId) on every site, so a disagreement means the sessions were not all taken from one account.
 * @param {Record<string, Record<string, string>>} returnedBySite
 */
export function crossSite(returnedBySite) {
    const out = {};
    for (const field of ['shopId', 'userId']) {
        const seen = Object.entries(returnedBySite).filter(([, r]) => r[field] !== undefined);
        if (seen.length < 2) continue;
        const agree = seen.every(([, r]) => r[field] === seen[0][1][field]);
        out[field] = { sites: seen.map(([id]) => id), agree };
    }
    return out;
}

export const EXPECT_ENV = Object.freeze({ shopId: 'DY_EXPECT_SHOP_ID', advertiserId: 'DY_EXPECT_AAVID', userId: 'DY_EXPECT_USER_ID' });
export const EXPECT_FLAG = Object.freeze({ shopId: 'expect-shop-id', advertiserId: 'expect-aavid', userId: 'expect-user-id' });

/**
 * The expectation from flags, then DY_EXPECT_* (digits only): the fields that were given and where each came from.
 * A flag was typed for this run, so a malformed one is refused at once. An environment variable may be sitting in the
 * shell for every run: a malformed one is returned in `badEnv` and the caller decides whether it matters for the sites
 * it is about to ask (it does not if none of them can check that field). A variable that is set but EMPTY is malformed,
 * not absent: `DY_EXPECT_SHOP_ID="$SHOP"` with $SHOP unset must not quietly switch the check off.
 * @returns {{expected: Record<string,string>, from: Record<string,'flag'|'env'>, badEnv: string[]}} badEnv: fields
 */
export function expectedFrom(opts, env = {}) {
    const expected = {};
    const from = {};
    const badEnv = [];
    for (const field of FIELDS) {
        const flag = EXPECT_FLAG[field];
        const envName = EXPECT_ENV[field];
        const given = opts[flag] !== undefined;
        const v = given ? opts[flag] : env[envName];
        if (v === undefined) continue;
        if (!DIGITS.test(String(v))) {
            if (given) throw usageError(`--${flag} must be digits (an identifier, not a name)`);
            badEnv.push(field);
            continue;
        }
        expected[field] = String(v);
        from[field] = given ? 'flag' : 'env';
    }
    return { expected, from, badEnv };
}

/**
 * What a run states about identity when it made no identity request — which is every ordinary run. The saved
 * advertiser account, if any, is listed as a claim. This is the honest default for a `transport` block.
 */
export function unverifiedIdentity({ source, origin = null, exportedAt = null, ageMinutes = null, context = {} } = {}) {
    return {
        verdict: VERDICT.NOT_CHECKED,
        sessionSource: { kind: source, ...(origin ? { origin } : {}), exportedAt, ageMinutes },
        claimed: {
            ...(context.aavid ? { advertiserId: 'saved with the session (from the 千川 tab URL when it was exported); not verified' } : {}),
        },
        note: 'No identity request was made in this run. A saved aavid or a session file is not identity; run: node bin/dy.mjs session identity',
    };
}

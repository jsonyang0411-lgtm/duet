// `session identity`: who does each site say this session is? Read-only.
//
// Asks each site's identity endpoint (IDENTITY_SOURCES: GETs the site's own page made in the 2026-09-28 captures) over
// the chosen transport and sets what the platform RETURNED against what the caller EXPECTED. The session source and the
// saved aavid are reported as what they are: provenance and a claim. Nothing here is a write.
//
// Run once against the platform (2026-09-29, one account, read only): all four endpoints answered over the page transport
// and over HTTP without the page signature (docs/VALIDATION.md section 11). A site that does not answer is UNVERIFIABLE —
// reported, exit 1 — and is never counted as a pass.

import { DyError, EXIT, usageError } from '../../errors.mjs';
import {
    EXPECT_ENV, EXPECT_FLAG, IDENTITY_SOURCES, VERDICT, compareIdentity, crossSite, expectedFrom, maskFields, maskId,
} from '../../identity.mjs';
import { readJson } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { getSite } from '../../sites.mjs';
import { TRANSPORT_HELP_BASE, TRANSPORT_OPTIONS } from '../../transports.mjs';
import { makeTransport } from '../request-options.mjs';
import { ACCOUNT_HELP, ACCOUNT_OPTIONS, accountQuery, qianchuanContext } from '../qianchuan/common.mjs';

export const DEFAULT_SITES = Object.freeze(['fxg', 'compass', 'qianchuan', 'buyin']);

// TRANSPORT_OPTIONS carries --expect-shop-id / --expect-user-id / --expect-aavid; here they name the login this report
// is set against (the other commands use them for the precheck).
export const options = {
    site: { type: 'string' }, ...ACCOUNT_OPTIONS, ...TRANSPORT_OPTIONS,
    'no-open': { type: 'boolean' }, out: { type: 'string' },
};

export const help = `dy session identity — who does each site say this session is? (read only)

  --site <ids>         comma-separated site ids (default: ${DEFAULT_SITES.join(',')})
  --expect-shop-id <n>   the shop the session must belong to (or DY_EXPECT_SHOP_ID)
  --expect-aavid <n>     the 千川 advertiser account it must act as (or DY_EXPECT_AAVID)
  --expect-user-id <n>   the logged-in user (or DY_EXPECT_USER_ID)
${ACCOUNT_HELP}${TRANSPORT_HELP_BASE}  --no-open            do not open a background tab when no site tab is open
  --out <file>         write the JSON result to a file

One read-only GET per site. The report keeps four things apart: the session source (where the login came from), what is
claimed (a saved or given aavid), what the platform RETURNED, and what you EXPECTED. Only returned-against-expected can
verify anything; a saved aavid never does. Ids are shown by their last three characters only.
A flag that no chosen site can check is a usage error; the same expectation coming from the environment (DY_EXPECT_*) is
left out and said so, since it may be set for every run.
Verdicts: OBSERVED (answered, nothing expected), MATCH, MISMATCH (exit 79: the login is not the one expected, the sites
disagree with each other, or the platform answers for a different advertiser than the one claimed), UNVERIFIABLE (no usable
answer, or an expected field could not be read; exit 1 — never a pass). A site with no cookies in the session (nothing was
requested) is UNVERIFIABLE and the others are still asked. The platform saying the login is gone (77) or a verification /
rate-limit wall (76) stops the run at once; what was collected up to then is still printed. When several apply the exit
code is the most urgent: 76, then 79, then 77, then 1.
The endpoints are the ones the sites' own pages called in the 2026-09-28 captures. In a live run on 2026-09-29 (one account)
each answered over the page transport and over HTTP without the page signature, with the same identity: one observation
per site, not a guarantee. 百应 does enforce the signature on other endpoints (getList), so judge each endpoint by itself.
`;

const QIANCHUAN_CAVEAT = 'the request carried this aavid, so "same" shows the platform answered for that account — it is not independent '
    + 'proof that the cookies alone identify it. The user id, and the shop id checked against the other sites, are the independent part.';

function claimedFrom(t, opts, account) {
    const from = opts.aavid !== undefined ? '--aavid'
        : t.kind === 'http' ? 'the session (taken from the 千川 tab URL when it was exported)' : 'the open 千川 tab URL';
    return { advertiserId: { value: account.aavid, from } };
}

function sourceOf(t) {
    if (t.kind !== 'http') return { source: 'page tab', note: "the operator's own tab in Chrome-Debug" };
    const { source, origin, exportedAt, ageMinutes } = t.describe().session;
    return { source, origin, exportedAt, ageMinutes };
}

const givenOnly = (fields) => Object.fromEntries(Object.keys(fields).map((f) => [f, 'given']));

/** The claim as reported: masked, with what the platform's own answer said about it (never "confirmed"). */
function claimReport(claimed, returnedAdvertiser) {
    if (!claimed.advertiserId) return {};
    const answer = returnedAdvertiser === undefined ? 'none' : returnedAdvertiser === claimed.advertiserId.value ? 'same' : 'different';
    return {
        advertiserId: { value: maskId(claimed.advertiserId.value), from: claimed.advertiserId.from, platformAnswer: answer, caveat: QIANCHUAN_CAVEAT },
    };
}

function unverifiable(base, claimed, asked, error) {
    return {
        returned: {},
        report: {
            ...base, claimed: claimReport(claimed), returned: {}, expected: givenOnly(asked),
            verdict: VERDICT.UNVERIFIABLE, compared: [], mismatched: [], missing: Object.keys(asked), error,
        },
    };
}

/** A site that could not even be asked: the session has no cookies for it, or its tab is on a login page. */
function notAvailable(site, expected, err) {
    const src = IDENTITY_SOURCES[site.id];
    const asked = Object.fromEntries(Object.entries(expected).filter(([f]) => src.fields.includes(f)));
    return {
        sessionSource: null, endpoint: `GET ${src.path}`, claimed: {}, returned: {}, expected: givenOnly(asked),
        verdict: VERDICT.UNVERIFIABLE, compared: [], mismatched: [], missing: Object.keys(asked),
        error: { code: err.code, message: err.message },
    };
}

async function identityOf(t, site, opts, expected) {
    const src = IDENTITY_SOURCES[site.id];
    const base = { sessionSource: sourceOf(t), endpoint: `GET ${src.path}` };
    const asked = Object.fromEntries(Object.entries(expected).filter(([f]) => src.fields.includes(f)));
    let query = { ...(src.query ?? {}) };
    let claimed = {};
    if (src.needsAccount) {
        let account;
        try {
            account = await qianchuanContext(t, opts);
        } catch (err) {
            // No advertiser account to ask about: this site cannot be checked, which is not a reason to stop the others.
            if (err instanceof DyError && err.exitCode === EXIT.USAGE) {
                return unverifiable(base, {}, asked, { code: 'NO_ADVERTISER_ACCOUNT', message: err.message });
            }
            throw err;
        }
        query = { ...query, ...accountQuery(account) };
        claimed = claimedFrom(t, opts, account);
    }
    const request = buildRequest({ site, path: src.path, query });
    let json;
    try {
        json = await readJson(t, site, request, { what: `${site.label} identity` });
    } catch (err) {
        // A login problem or a wall ends the run (the caller sees it); anything else is this site not answering.
        if (!(err instanceof DyError) || [EXIT.AUTH, EXIT.RISK, EXIT.USAGE].includes(err.exitCode)) throw err;
        return unverifiable(base, claimed, asked, { code: err.code, message: err.message });
    }
    const { ids: returned, problems } = src.read(json);
    const cmp = compareIdentity(returned, asked, src.fields);
    // The platform answering for a different advertiser than the one claimed is a finding in itself: the account the
    // session file (or --aavid) names is not the one the platform says this session acts as. MISMATCH even when nothing
    // was expected. (A matching answer is weaker: the request itself carried the claim.)
    const contradicted = Boolean(claimed.advertiserId && returned.advertiserId !== undefined && returned.advertiserId !== claimed.advertiserId.value);
    const none = Object.keys(returned).length === 0;
    return {
        returned,
        report: {
            ...base, claimed: claimReport(claimed, returned.advertiserId), returned: maskFields(returned), expected: givenOnly(asked),
            verdict: contradicted ? VERDICT.MISMATCH : cmp.verdict, compared: cmp.compared, mismatched: cmp.mismatched, missing: cmp.missing,
            ...(contradicted ? { claimContradicted: true } : {}),
            ...(problems.length ? { unusable: problems } : {}),
            ...(none ? {
                error: {
                    code: 'NO_IDENTITY_FIELDS',
                    message: `the answer carried no usable identity field${problems.length ? ` (${problems.map((p) => `${p.field}: ${p.reason}`).join('; ')})` : ''}`,
                },
            } : {}),
        },
    };
}

export async function run(opts, ctx) {
    const ids = opts.site ? opts.site.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_SITES;
    const sites = ids.map((id) => getSite(id));
    for (const s of sites) {
        if (!IDENTITY_SOURCES[s.id]) throw usageError(`no identity request is known for ${s.id}`, `Known: ${Object.keys(IDENTITY_SOURCES).join(', ')}.`);
    }
    const { expected: wanted, from, badEnv } = expectedFrom(opts, ctx.env);
    // An expectation that none of the chosen sites can check would be silently unchecked. Typed as a flag for this run,
    // that is a mistake to refuse; coming from the environment (set for every run), it is left out, and said so.
    const expected = {};
    const ignored = [];
    for (const [field, value] of Object.entries(wanted)) {
        if (sites.some((s) => IDENTITY_SOURCES[s.id].fields.includes(field))) {
            expected[field] = value;
            continue;
        }
        const carriers = Object.entries(IDENTITY_SOURCES).filter(([, v]) => v.fields.includes(field)).map(([k]) => k).join(', ');
        if (from[field] === 'flag') {
            throw usageError(`--${EXPECT_FLAG[field]} can only be checked on ${carriers}; none of the chosen sites carries it`, 'Add one with --site.');
        }
        ignored.push({ field, from: EXPECT_ENV[field], reason: `none of the chosen sites carries it (only ${carriers} do)` });
        ctx.note(`note: ${EXPECT_ENV[field]} is set but does not apply to the chosen sites (only ${carriers} can check it); it was not checked`);
    }

    // A malformed environment value matters only if some chosen site could have checked that field.
    for (const field of badEnv) {
        if (sites.some((s) => IDENTITY_SOURCES[s.id].fields.includes(field))) {
            throw usageError(`${EXPECT_ENV[field]} must be digits (an identifier, not a name)`);
        }
        ignored.push({ field, from: EXPECT_ENV[field], reason: 'not digits, and none of the chosen sites carries it' });
        ctx.note(`note: ${EXPECT_ENV[field]} is set but is not digits; none of the chosen sites could have checked it, so it was left out`);
    }

    const reports = {};
    const raw = {};
    let requests = 0;
    let stopped = null;
    for (const site of sites) {
        let t = null;
        try {
            // guard: false — this command IS the identity request; the precheck every other command runs would ask twice.
            t = await makeTransport(site, opts, ctx, { guard: false });
            // This command asks the platform who the session is, so its transports must not print "identity: NOT_CHECKED".
            t.identityAsked = true;
            const { report, returned } = await identityOf(t, site, opts, expected);
            raw[site.id] = returned;
            reports[site.id] = report;
        } catch (err) {
            if (err instanceof DyError && err.code === 'NOT_LOGGED_IN') {
                // Nothing was requested: the session has no cookies for this site, or its tab is on a login page. That is
                // not the platform saying the login is gone. This site cannot be checked; the others still can.
                raw[site.id] = {};
                reports[site.id] = notAvailable(site, expected, err);
                continue;
            }
            // The platform saying the login is gone, or a wall, stops the run — and so does any other failure once
            // something has been collected: what the earlier sites answered is kept and printed, not thrown away.
            if (err instanceof DyError && ([EXIT.AUTH, EXIT.RISK].includes(err.exitCode) || Object.keys(reports).length > 0)) {
                stopped = { site: site.id, code: err.code, exitCode: err.exitCode, message: err.message, ...(err.hint ? { hint: err.hint } : {}) };
                break;
            }
            throw err;
        } finally {
            requests += t?.requests ?? 0;
            t?.close();
        }
    }

    const cross = crossSite(raw);
    const disagree = Object.entries(cross).filter(([, c]) => !c.agree).map(([f]) => f);
    const entries = Object.entries(reports);
    const perSite = entries.map(([, r]) => r);
    const notReached = sites.map((s) => s.id).filter((id) => !(id in reports));
    const uncompared = Object.keys(expected).filter((f) => !perSite.some((r) => r.compared.includes(f)));
    const mismatch = perSite.some((r) => r.verdict === VERDICT.MISMATCH) || disagree.length > 0;
    const unverifiable = perSite.some((r) => r.verdict === VERDICT.UNVERIFIABLE) || uncompared.length > 0 || notReached.length > 0;
    const verdict = mismatch ? VERDICT.MISMATCH : unverifiable ? VERDICT.UNVERIFIABLE
        : Object.keys(expected).length ? VERDICT.MATCH : VERDICT.OBSERVED;
    // The most urgent thing wins: a wall (stop everything), then a login that is not the one expected (an earlier site
    // may have found it before a later one hit a login problem), then the login being gone, then "could not check".
    const exitCode = stopped?.exitCode === EXIT.RISK ? EXIT.RISK
        : mismatch ? EXIT.IDENTITY
            : stopped ? stopped.exitCode
                : unverifiable ? EXIT.FAILURE : EXIT.OK;

    if (stopped) {
        ctx.note(stopped.message);
        if (stopped.hint) ctx.note(`hint: ${stopped.hint}`);
        const others = notReached.filter((id) => id !== stopped.site);
        ctx.note(`[IDENTITY_STOPPED] the run stopped at ${stopped.site}; ${entries.length} site${entries.length === 1 ? '' : 's'} answered before that and `
            + `${entries.length === 1 ? 'is' : 'are'} reported${others.length ? `; ${others.join(', ')} ${others.length === 1 ? 'was' : 'were'} not asked` : ''}.`);
    }
    if (mismatch) {
        const why = [
            ...entries.filter(([, r]) => r.mismatched.length).map(([id, r]) => `${id}: ${r.mismatched.join(', ')} differs from what was expected`),
            ...entries.filter(([, r]) => r.claimContradicted).map(([id]) => `${id}: the platform returned a different advertiser account than the one claimed`),
            ...disagree.map((f) => `the sites disagree on ${f}`),
        ];
        ctx.note(`[IDENTITY_MISMATCH] this login is not the one expected (${why.join('; ')}). Do not send business requests with it.`);
    } else if (unverifiable && !stopped) {
        ctx.note('[IDENTITY_UNVERIFIABLE] at least one site could not be checked; that is not a pass.');
    }

    return {
        exitCode,
        result: {
            command: 'session identity', verdict,
            expectation: Object.keys(expected).length ? { fields: Object.keys(expected), note: 'given by the caller; values are not echoed' } : null,
            ...(ignored.length ? { ignoredExpectations: ignored } : {}),
            sites: reports,
            crossSite: cross,
            ...(uncompared.length ? { notCompared: uncompared } : {}),
            ...(stopped ? { stopped, notAsked: notReached.filter((id) => id !== stopped.site) } : {}),
            requests,
            note: 'A saved aavid is a claim, not an identity. Only what the platform returned, set against what you expected, verifies a session.',
        },
    };
}

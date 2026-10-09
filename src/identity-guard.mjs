// The identity precheck: before a named command (or `api --execute`, or `sign-check --execute`) sends its own request, ask
// the platform who the session is — one read-only GET, IDENTITY_SOURCES — and set the answer against what the CALLER
// expects (--expect-shop-id / --expect-user-id / --expect-aavid, or DY_EXPECT_*; docs/IDENTITY-PLAN.md section 9 B).
//
//   - Only an expectation this site can check triggers it. Nothing expected: nothing is asked, the run is what it was.
//     The tool adds no gate of its own; whether to require an expectation is the caller's decision.
//   - Given an expectation, the check comes first and fails closed: MISMATCH stops the run (exit 79), and so does
//     "could not be checked" (exit 1) — an expectation that cannot be verified is not a pass. The command's own request
//     is never sent after either. A wall (76) or a login that is gone (77) stops as it always does.
//   - The expectation comes from the caller, never from the session file and never from what the platform just said.
//     A DY_EXPECT_* variable that is set but empty or not digits is not "no expectation": it is refused where the site
//     could have checked it (a script that exports DY_EXPECT_SHOP_ID="$SHOP" with $SHOP unset must not switch the check off).
//   - Nothing is remembered: every transport asks for itself, so one run never answers for another session, account or
//     expectation (a cache would be trusting an old answer). A paging loop shares one transport, so it asks once.
//     The identity request is an ordinary counted request (ledger purpose "identity-precheck") and it is NOT atomic
//     with what follows: the session could change between the two requests, so reading the object back stays the way to
//     know what a write did. This only lowers the risk of hitting another shop.
//   - 千川: the identity request carries the aavid the run ACTS AS — the command's --aavid or the tab / session's, and for
//     `api` the aavid in the request itself. The platform echoes it, so the advertiser id in the answer is not independent
//     evidence; only the shop (and user) id in the same answer is. An expectation of the aavid alone is reported as such.
//
// Nothing here prints an identifier: reports name fields, not values, and text that came from the platform has long digit
// runs masked before it is put in an error.

import { DyError, EXIT, usageError } from './errors.mjs';
import { EXPECT_ENV, EXPECT_FLAG, IDENTITY_SOURCES, VERDICT, compareIdentity, expectedFrom } from './identity.mjs';
import { readJson } from './read.mjs';
import { buildRequest } from './request.mjs';
import { accountQuery, qianchuanContext } from './qianchuan-account.mjs';

/** The ledger's label for the identity request (transports take it as request(…, { purpose })). */
export const PRECHECK_PURPOSE = 'identity-precheck';

/** The flags every command that sends a request of its own takes (the transports' TRANSPORT_OPTIONS carries them too). */
export const EXPECT_OPTIONS = {
    'expect-shop-id': { type: 'string' },
    'expect-user-id': { type: 'string' },
    'expect-aavid': { type: 'string' },
};

/** Help for the flags above. */
export const PRECHECK_HELP = `  --expect-shop-id <n>   who this session must be (also --expect-user-id, --expect-aavid; or DY_EXPECT_SHOP_ID, _USER_ID, _AAVID).
                       Each one this site can check makes the run ask the platform who the session is (one read-only GET) BEFORE
                       the command's own request and stop unless it is that login: exit 79 = not the expected one, exit 1 =
                       could not be checked; the command's request is not sent in either case. None given: nothing is asked.
                       For 千川 give --expect-shop-id too: the platform echoes the aavid the request carries.
`;

const carriers = (field) => Object.entries(IDENTITY_SOURCES).filter(([, v]) => v.fields.includes(field)).map(([k]) => k).join(', ');

/** Whether the caller gave any expectation at all (a flag, or a DY_EXPECT_* variable — even an empty one). */
export function hasExpectationInput(opts, env = {}) {
    return Object.values(EXPECT_FLAG).some((flag) => opts[flag] !== undefined)
        || Object.values(EXPECT_ENV).some((name) => env[name] !== undefined);
}

// Text from the platform or from a transport error may repeat an account or shop id: long digit runs are masked before
// such text is put into an error of ours.
const scrub = (text) => String(text ?? '').replace(/\d{6,}/g, '<digits>');

/**
 * What this run was asked to verify on this site: { expected, from } (field -> value / 'flag' | 'env'), or null when it
 * was asked nothing this site can check. Pure apart from `ctx.note`: no request, nothing opened, so a preview can call it.
 * A flag typed for this run that the site cannot check, or a malformed one, is a usage error. A DY_EXPECT_* variable may
 * be sitting in the shell for every run: one this site cannot check is left out (and said so on stderr), one that is empty
 * or not digits only matters where this site could have checked that field — and there it is refused.
 */
export function planIdentityCheck(site, opts, ctx) {
    const { expected: wanted, from, badEnv } = expectedFrom(opts, ctx.env ?? {});
    const src = IDENTITY_SOURCES[site.id];
    const canCheck = (field) => Boolean(src?.fields.includes(field));
    const where = (field) => (carriers(field) ? `only ${carriers(field)} can` : 'no site can');
    const expected = {};
    for (const [field, value] of Object.entries(wanted)) {
        if (canCheck(field)) {
            expected[field] = value;
        } else if (from[field] === 'flag') {
            throw usageError(`--${EXPECT_FLAG[field]} cannot be checked on ${site.id} (${where(field)})`,
                `Drop it${carriers('shopId') ? `; --expect-shop-id can be checked on ${carriers('shopId')}` : ''}.`);
        } else {
            ctx.note?.(`note: ${EXPECT_ENV[field]} is set but ${site.id} cannot check it (${where(field)}); it was not checked`);
        }
    }
    for (const field of badEnv) {
        if (canCheck(field)) throw usageError(`${EXPECT_ENV[field]} is set but is empty or not digits (an identifier, not a name)`, `Unset it, or give the id.`);
        ctx.note?.(`note: ${EXPECT_ENV[field]} is set but is empty or not digits; ${site.id} cannot check it, so it was left out`);
    }
    const fields = Object.keys(expected);
    return fields.length ? { expected, from: Object.fromEntries(fields.map((f) => [f, from[f]])) } : null;
}

/**
 * The advertiser account a 千川 request acts as: the aavid in its query, else in its JSON or form body — null when it
 * carries none, a usage error when it carries something that is not an account id. `api` sends whatever request it is
 * given, so the identity check must ask about THAT account, not about the one the tab or session happens to hold.
 */
export function requestAavid(request) {
    let value = new URL(request.url).searchParams.get('aavid');
    if (value === null && typeof request.body === 'string') {
        if (request.bodyType === 'json') {
            // Read from the text, not from a parsed number: a 19-digit id would be rounded by JSON.parse.
            const m = request.body.match(/"aavid"\s*:\s*(?:"([^"]*)"|(-?[\d.eE+]+))/);
            if (m) value = m[1] ?? m[2];
        } else if (request.bodyType === 'form') {
            value = new URLSearchParams(request.body).get('aavid');
        }
    }
    if (value === null || value === '') return null;
    if (!/^\d+$/.test(value)) throw usageError('the request carries an aavid that is not an advertiser account id (digits)');
    return value;
}

const JSON_STRING = /"(?:[^"\\]|\\.)*"/y;
const MAX_JSON_DEPTH = 64;
/** How many levels of JSON held in a string inside a string … are read (a filter field is one level); a JSON string nested deeper is a problem, not a silence. */
const MAX_NESTED_JSON = 4;
const isAavidKey = (key) => String(key).toLowerCase() === 'aavid';

/**
 * A string VALUE that is itself JSON (a `filter` field of a query or a form, a JSON string inside a JSON body) names accounts too: its keys are read like the keys of the body
 * it sits in. `undefined` for text that is not JSON (it is just text), else what jsonAccounts says of it — with a problem when it is nested in strings more deeply than is read.
 */
function nestedJsonAccounts(value, accounts, nesting) {
    const text = String(value).trim();
    if (!(text.startsWith('{') || text.startsWith('['))) return undefined;
    try {
        JSON.parse(text);
    } catch {
        return undefined; // only looks like JSON
    }
    if (nesting >= MAX_NESTED_JSON) return { accounts, problem: 'it holds JSON held in strings nested too deeply to be read for the accounts it names' };
    return jsonAccounts(text, accounts, nesting + 1);
}

/**
 * Every "aavid" key of a JSON text, at any depth, with the value as written: a string's text, or a number's own digits (read from
 * the text, so a 19-digit id is not rounded). `problem` says when a value there is not an account id at all, or the text cannot be
 * read. The keys are compared after their escapes are decoded (a unicode-escaped spelling is the same key), in any case.
 */
function jsonAccounts(text, accounts, nesting = 0) {
    try {
        JSON.parse(text);
    } catch {
        return { accounts, problem: 'its JSON body is not valid JSON' };
    }
    let i = 0;
    let problem = null;
    const space = () => { while (i < text.length && ' \t\n\r'.includes(text[i])) i += 1; };
    const string = () => {
        JSON_STRING.lastIndex = i;
        const m = JSON_STRING.exec(text);
        if (m === null) throw new Error('not a string');
        i = JSON_STRING.lastIndex;
        return JSON.parse(m[0]);
    };
    const value = (depth) => {
        if (depth > MAX_JSON_DEPTH) throw new Error('nested too deeply');
        space();
        const c = text[i];
        if (c === '"') {
            const str = string();
            // a string that is JSON is read too (a filter field)
            const inner = nestedJsonAccounts(str, accounts, nesting);
            if (inner?.problem) problem ??= inner.problem;
            return { kind: 'text', text: str };
        }
        if (c === '{') {
            i += 1;
            space();
            if (text[i] === '}') { i += 1; return { kind: 'object' }; }
            for (;;) {
                space();
                const key = string();
                space();
                i += 1; // ':'
                const v = value(depth + 1);
                if (isAavidKey(key)) {
                    if (v.kind === 'text' || v.kind === 'number') accounts.push(v.text);
                    else problem ??= 'an aavid key in its JSON body holds something that is not an account id';
                }
                space();
                if (text[i] === ',') { i += 1; continue; }
                i += 1; // '}'
                return { kind: 'object' };
            }
        }
        if (c === '[') {
            i += 1;
            space();
            if (text[i] === ']') { i += 1; return { kind: 'array' }; }
            for (;;) {
                value(depth + 1);
                space();
                if (text[i] === ',') { i += 1; continue; }
                i += 1; // ']'
                return { kind: 'array' };
            }
        }
        const start = i;
        while (i < text.length && !',]} \t\n\r'.includes(text[i])) i += 1;
        const token = text.slice(start, i);
        return { kind: /^-?\d/.test(token) ? 'number' : 'literal', text: token };
    };
    try {
        value(0);
    } catch {
        return { accounts, problem: 'its JSON body cannot be read for the accounts it names (nested too deeply, or not well formed)' };
    }
    return { accounts, problem };
}

/**
 * EVERY advertiser account a 千川 request names, wherever it names one: each "aavid" in the query (a repeated key counts, the key in
 * any case, its escapes decoded), each one in a form body, each "aavid" key at any depth of a JSON body (read from the text: see
 * jsonAccounts), and — for a body of a kind this cannot read (raw, or a type nobody knows) — the word aavid in any case anywhere
 * in it is a `problem`, never a silence. A write that acts as an account must act as ONE account: the guard in write-plan.mjs
 * wants at least one here and all of them equal to the account the identity check asked about. (`requestAavid` above is what `api`
 * asks the platform about: the first one it finds. That is enough to choose an account to ask about; it is not enough to know
 * which account a request acts as.)
 * @returns {{accounts: string[], problem: string|null}}
 */
export function requestAccounts(request) {
    const accounts = [];
    let url;
    try {
        url = new URL(request.url);
    } catch {
        return { accounts, problem: 'its URL cannot be read' };
    }
    // a value that is JSON names accounts too (a filter field): read like the keys of the body, through `field`
    let problem = null;
    const field = (key, value) => {
        if (isAavidKey(key)) accounts.push(value);
        const inner = nestedJsonAccounts(value, accounts, 0);
        if (inner?.problem) problem ??= inner.problem;
    };
    for (const [key, value] of url.searchParams) field(key, value);
    const { body } = request;
    if (body === null || body === undefined) return { accounts, problem };
    if (typeof body !== 'string') return { accounts, problem: problem ?? 'its body is not text, so the accounts it names cannot be read' };
    if (request.bodyType === 'form') {
        for (const [key, value] of new URLSearchParams(body)) field(key, value);
        return { accounts, problem };
    }
    if (request.bodyType === 'json') {
        const inBody = jsonAccounts(body, accounts);
        return { accounts: inBody.accounts, problem: inBody.problem ?? problem };
    }
    return { accounts, problem: /aavid/i.test(body) ? 'its body (of a kind this guard cannot read) mentions an aavid' : problem };
}

/**
 * `opts` for the identity check of a request that is sent exactly as given (`api`, `sign-check`): for 千川 the account to
 * ask about is the one the request carries, when it carries one. Unchanged for every other site and when nothing is expected.
 */
export function optsActingAs(site, opts, request, env = {}) {
    if (site.id !== 'qianchuan' || !hasExpectationInput(opts, env)) return opts;
    const aavid = requestAavid(request);
    return aavid === null ? opts : { ...opts, aavid };
}

/**
 * For a request that is sent exactly as given (`api`): when the identity check was made, it vouches for the ONE advertiser account it asked
 * about. A request that names another account anywhere (query, form, JSON at any depth, repeated keys, a body this guard cannot read) is
 * not covered by it: the reason, or null when it is (or when no check was made for an account, or on another site).
 */
export function accountsBeyondCheck(t, site, request) {
    const check = t?.identityCheck;
    if (site?.id !== 'qianchuan' || !check) return null;
    let found;
    try {
        found = requestAccounts(request);
    } catch {
        return 'the accounts it names cannot be read';
    }
    if (found.problem !== null) return `the accounts it names cannot be read (${found.problem})`;
    // The check asked about the account of the tab or the session (or of the request, for `api`): a request that names no account does not say it acts as that one — the
    // platform picks one — so what the check vouched for is not what is sent. The same rule as a write's (write-plan.mjs actingAsProblem): at least one, and all of them the one.
    if (found.accounts.length === 0 && check.askedAavid !== undefined) return 'it names no advertiser account, so the identity check cannot be shown to cover it';
    if (found.accounts.some((a) => a !== check.askedAavid)) return 'it names an advertiser account other than the one the identity check asked about';
    return null;
}

function mismatch(t, site, opts, parts) {
    const how = t.kind === 'http'
        ? ` --transport http${opts['session-file'] !== undefined ? ' --session-file <the file this run used>' : opts['session-from'] === 'chrome' ? ' --session-from chrome' : ''}`
        : '';
    return new DyError('IDENTITY_MISMATCH', `this login is not the one expected (${parts.join('; ')}); the request itself was not sent`, {
        exitCode: EXIT.IDENTITY,
        hint: `Do not send business requests with this session. To see which login it is: node bin/dy.mjs session identity --site ${site.id}${how}`,
    });
}

/** `sent`: whether this transport has sent anything (its counted requests); undefined when it does not say. */
function unverifiable(site, why, { hint = '', sent } = {}) {
    const tail = sent === true ? ' Only the identity request was sent.' : sent === false ? ' Nothing was sent.' : '';
    return new DyError('IDENTITY_UNVERIFIABLE', `the expected identity could not be checked on ${site.id} (${scrub(why)}); the request itself was not sent`, {
        hint: [`An expectation that cannot be checked is not a pass.${tail}`, scrub(hint)].filter(Boolean).join(' '),
    });
}

/**
 * Ask the platform who the session is and compare with the plan. Resolves with the report (also set on
 * `t.identityCheck`, which the transport prints in the run's `transport.identity`) or throws:
 * IDENTITY_MISMATCH (79), IDENTITY_UNVERIFIABLE (1), or what readJson / the transport threw for a wall (76) or a login
 * that is gone (77). A usage error (千川 with no advertiser account to ask about) passes through.
 */
export async function runIdentityCheck(t, site, plan, opts, ctx) {
    const src = IDENTITY_SOURCES[site.id];
    let query = { ...(src.query ?? {}) };
    let claimed;
    if (src.needsAccount) {
        let account;
        try {
            account = await qianchuanContext(t, opts);
        } catch (err) {
            // `api` has no --aavid: its account is the one in the request itself (see requestAavid).
            if (err instanceof DyError && err.exitCode === EXIT.USAGE && ctx.command === 'api') {
                throw usageError('no advertiser account to ask about: the request carries no aavid and the session / tab holds none',
                    'Put the aavid in the request (--query \'{"aavid":"…"}\'), or export the session again from a tab whose URL carries ?aavid=….');
            }
            throw err;
        }
        query = { ...query, ...accountQuery(account) };
        claimed = account.aavid;
    }
    // The transport labels the request for the ledger; readJson judges the answer exactly as it does for a command.
    const asker = { kind: t.kind, request: (req, o) => t.request(req, { ...o, purpose: PRECHECK_PURPOSE }) };
    const sent = () => (typeof t.requests === 'number' ? t.requests > 0 : undefined);
    let json;
    try {
        json = await readJson(asker, site, buildRequest({ site, path: src.path, query }), { what: `${site.label} identity precheck` });
    } catch (err) {
        if (!(err instanceof DyError) || [EXIT.AUTH, EXIT.RISK, EXIT.USAGE].includes(err.exitCode)) throw err;
        throw unverifiable(site, err.message, { hint: err.hint, sent: sent() });
    }
    const { ids: returned, problems } = src.read(json);
    const cmp = compareIdentity(returned, plan.expected, src.fields);
    // The platform answering for another advertiser than the one this run acted as is a finding in itself.
    const contradicted = Boolean(claimed && returned.advertiserId !== undefined && returned.advertiserId !== claimed);
    if (cmp.mismatched.length || contradicted) {
        throw mismatch(t, site, opts, [
            ...cmp.mismatched.map((f) => `${site.id}: ${f} differs from what was expected`),
            ...(contradicted ? [`${site.id}: the platform returned another advertiser account than the aavid this run acted as`] : []),
        ]);
    }
    if (cmp.missing.length || cmp.compared.length === 0) {
        throw unverifiable(site, cmp.missing.length
            ? `the answer does not carry ${cmp.missing.join(', ')}${problems.length ? ` (${problems.map((p) => `${p.field}: ${p.reason}`).join('; ')})` : ''}`
            : 'the answer carried no usable identity field', { sent: sent() });
    }
    const echoOnly = site.id === 'qianchuan' && cmp.compared.every((f) => f === 'advertiserId');
    if (echoOnly) {
        ctx.note?.('note: --expect-aavid alone is compared with the aavid this request carried, which the platform echoes; '
            + 'add --expect-shop-id for an independent check');
    }
    const check = {
        verdict: VERDICT.MATCH,
        checked: cmp.compared,
        endpoint: `GET ${src.path}`,
        via: t.kind === 'http' ? 'http' : 'page',
        note: 'The platform was asked who this session is before the command\'s own request; identifiers are not echoed.',
        ...(echoOnly ? { caveat: 'advertiserId was compared with the aavid the request carried (an echo); only shopId or userId make it independent' } : {}),
    };
    // The advertiser account this check asked about, kept in memory for the write guard (write-plan.mjs sendWrite refuses to send as
    // another account than the one that was checked). Not enumerable: like every identifier it never reaches `transport.identity`.
    if (claimed !== undefined) Object.defineProperty(check, 'askedAavid', { value: String(claimed), enumerable: false });
    t.identityCheck = check;
    return check;
}

import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { afterEach, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { interruptHandler, interruptRegistry, onInterrupt, runInterruptHooks } from '../src/interrupt.mjs';
import { SITES } from '../src/sites.mjs';
import { OUTCOME as O, runWritePlan, sendWrite } from '../src/write-plan.mjs';
import { WRITE_REQUEST as REQ, readThrough, transportAnswer as ok, writeTransport } from './write-helpers.mjs';

// SV-04 / G4-16 of the fourth review of the write base: a signal that arrives after a write request was handed to the transport and before its answer
// was judged ends the process and nothing says which write was in flight — "the most likely trigger of a blind re-send". The write base now registers an
// interrupt hook for exactly that window; the hook prints ONE line on stderr (through the writer the interrupt handler hands to its hooks) and nothing else.
// Everything here is made up: ids, endpoints, platform words. The transports are stand-ins; no platform, no browser, no file.

const plan = (id, over = {}) => ({ id, current: '10', desired: '20', ...over });
const rowsShow20 = async (asked) => new Map(asked.map((p) => [p.id, '20']));
const answered = () => ok({ code: 0, msg: '', data: {} });
const wall = ok({}, { status: 429 });
const loginPage = ok({ code: 10008, msg: 'the login is gone' });
const turns = async (n = 8) => { for (let i = 0; i < n; i += 1) await new Promise((resolve) => setImmediate(resolve)); };
const registered = () => interruptRegistry().hooks.length;
const registrations = () => interruptRegistry().registrations;

/** What an interrupt would print right now: every registered hook is run, with a writer that collects (a hook of an earlier test still registered would show up here). */
async function said() {
    const lines = [];
    await runInterruptHooks(300, (text) => { lines.push(text); });
    return lines;
}

/**
 * A transport whose WRITE request stays in flight until the test ends it (`end(result)` answers it, `fail(error)` makes it throw); `handedOver` resolves the moment the
 * request was handed to it. Reads (GET) are answered at once. `counts: false` is a transport that does not count the write as handed to the network (a throw is then
 * "provably not sent", like a transport that never opened a connection).
 */
const held = [];
function heldTransport({ counts = true, site = SITES.fxg } = {}) {
    let handed;
    const handedOver = new Promise((resolve) => { handed = resolve; });
    let outcome;
    const pending = new Promise((resolve, reject) => { outcome = { resolve, reject }; });
    pending.catch(() => {});
    const t = {
        kind: 'fake', requests: 0, site, calls: [],
        async request(req, options) {
            t.calls.push({ req, options });
            if (req.method === 'GET') { t.requests += 1; return answered(); }
            if (counts) t.requests += 1;
            handed();
            return pending;
        },
    };
    const handle = { t: writeTransport(t), handedOver, end: (result) => outcome.resolve(result), fail: (error) => outcome.reject(error) };
    held.push(handle);
    return handle;
}

// A test that fails with a request still held must not leave its hook to the tests after it: whatever is still held is answered when the test is over.
afterEach(async () => {
    for (const h of held.splice(0)) h.end(answered());
    await turns();
});

/** A run whose send() is the real sendWrite over `t`; returns the promise of the run. */
const runOver = (t, over = {}) => runWritePlan({ execute: true, plans: [plan('9001')], send: () => sendWrite(t, SITES.fxg, REQ), verify: rowsShow20, ...over });

/** The ONE line an interrupt makes while the write of a run is in flight; the run is let go afterwards and given back with it. `over` is what runOver takes, or a function of the held transport that gives it. */
async function lineOf(over = {}) {
    const h = heldTransport();
    const run = runOver(h.t, typeof over === 'function' ? over(h.t) : over);
    await h.handedOver;
    const lines = await said();
    h.end(answered());
    const result = await run;
    assert.equal(lines.length, 1, 'one write in flight, one hook, one line');
    return { line: lines[0], result };
}

// ---- J1: what is printed ------------------------------------------------------------------------------------------------------------

test('J1: a write request in flight — an interrupt makes the run say ONE line: the endpoint, the targets, that the write may or may not have been applied, that no retry was made, that it must not be sent again before the targets are read back, and that a read right after the interrupt proves nothing', async () => {
    const h = heldTransport();
    const run = runOver(h.t, { plans: [plan('9001'), plan('9002'), plan('9003')], endpointName: 'batch_update_operation' });
    await h.handedOver;
    const lines = await said();
    assert.deepEqual(lines, [
        '[INTERRUPTED] a write request of this run was in flight (endpoint: batch_update_operation) and may or may not have been applied by the platform; '
        + 'it covers 3 target(s): 9001, 9002, 9003. This tool made no retry. Do NOT send it again before the target(s) are read back (the command\'s own read, or the list of the object), '
        + 'and read them back again after a few seconds, and again later if they still look unchanged: the platform\'s lists can lag (by more than ten seconds for some), so an unchanged read right after the interrupt does not show that nothing was applied.\n',
    ]);
    assert.equal(lines[0].indexOf('\n'), lines[0].length - 1, 'one line: its only line break is the last character');
    // the run itself is not touched by having been asked: it goes on and ends the way it always did
    h.end(answered());
    const r = await run;
    assert.deepEqual(r.items.map((it) => it.outcome), [O.VERIFIED_SUCCESS, O.VERIFIED_SUCCESS, O.VERIFIED_SUCCESS]);
    assert.equal(r.platformWrites, 1);
    assert.deepEqual(await said(), [], 'and once its answer was judged there is nothing left to say');
});

test('SAF-2: the advice is not "an immediate read-back is enough" — the line says a read right after the interrupt can still show the old state, so the targets are read again after a few seconds; and it says no retry was made, not that "NOTHING" was', async () => {
    // (the 千川 lists lag behind a write — src/commands/qianchuan/read-back.mjs: reads made at once were told the old state although a later read showed the change)
    const h = heldTransport();
    const run = runOver(h.t);
    await h.handedOver;
    const [line] = await said();
    const sentences = line.trim().split(/(?<=\.) (?=[A-Z])/);
    assert.ok(sentences.includes('This tool made no retry.'), `the retry sentence is the plain one: ${sentences.join(' | ')}`);
    assert.doesNotMatch(line, /NOTHING/, 'no capitalised claim about what was or was not done');
    const advice = sentences.find((s) => s.startsWith('Do NOT send it again'));
    assert.ok(advice !== undefined, 'the warning against sending it again is a sentence of its own');
    assert.match(advice, /before the target\(s\) are read back/);
    assert.match(advice, /and read them back again after a few seconds/, 'the second read is asked for');
    assert.match(advice, /the platform's lists can lag/, 'and the reason for it is given');
    assert.match(advice, /an unchanged read right after the interrupt does not show that nothing was applied\.$/, 'and what an unchanged read does and does not show');
    assert.ok(advice.indexOf('before the target(s) are read back') < advice.indexOf('again after a few seconds'), 'the order: first the read-back, then the second look');
    h.end(answered());
    await run;
});

test('J1: the endpoint is the endpointName the run was given — "write" when it was given none; a name that is not text is not printed as one', async () => {
    for (const [given, printed] of [[undefined, 'write'], ['', 'write'], [42, 'write'], [{ toString() { throw new Error('hostile'); } }, 'write'], ['   ', '(blank)'], ['stock/probe/write', 'stock/probe/write'], ['statQuery (IsDownload)', 'statQuery (IsDownload)']]) {
        const h = heldTransport();
        const run = runOver(h.t, { ...(given === undefined ? {} : { endpointName: given }) });
        await h.handedOver;
        const [line] = await said();
        assert.ok(line.includes(`(endpoint: ${printed}) and may or may not`), `${typeof given} -> ${printed}: ${line.slice(0, 120)}`);
        h.end(answered());
        await run;
    }
});

test('J1: the targets are those of the BATCH — a target that was not sent (unchanged, not found, blocked, refused by its approved baseline) is not named, and the count is the batch\'s', async () => {
    const h = heldTransport();
    const run = runOver(h.t, {
        plans: [
            plan('1001'), plan('1002', { noChange: true, desired: '10' }), plan('1003', { located: false }), plan('1004', { blocked: 'locked by the platform' }),
            plan('1005', { approvedCurrent: '99' }), plan('1006'),
        ],
    });
    await h.handedOver;
    const [line] = await said();
    assert.match(line, /it covers 2 target\(s\): 1001, 1006\. /);
    for (const left of ['1002', '1003', '1004', '1005']) assert.doesNotMatch(line, new RegExp(left), `${left} was not sent`);
    h.end(answered());
    await run;
});

test('REG-02: the targets named are those of the batch AFTER the pre-send check took out what it refused — a target refused by name (perTarget) is not named, and the count is the survivors\'', async () => {
    let askedAbout = null;
    const { line, result } = await lineOf({
        plans: [plan('3001'), plan('3002'), plan('3003'), plan('3004')],
        preSendCheck: async (batch) => {
            askedAbout = batch.map((p) => p.id);
            return { perTarget: new Map([['3002', 'refused by the guard'], ['3004', 'refused by the guard too']]) };
        },
    });
    assert.deepEqual(askedAbout, ['3001', '3002', '3003', '3004'], 'the check was asked about all four: the list of the snapshot is made after it');
    assert.match(line, /it covers 2 target\(s\): 3001, 3003\. This tool made no retry/);
    assert.doesNotMatch(line, /3002|3004/, 'what the check refused was never sent, so it is not named');
    assert.deepEqual(result.items.map((it) => it.outcome), [O.VERIFIED_SUCCESS, O.STATE_CONFLICT, O.VERIFIED_SUCCESS, O.STATE_CONFLICT]);
    assert.equal(result.platformWrites, 1);
});

test('REG-02: nor are the targets that were taken out before the check named — the ones whose conflict re-read asked the platform nothing (answered from a cache) are STATE_CONFLICT and not in the line', async () => {
    const cached = { approvedCurrent: '10', conflictCheck: async () => '10' };
    const { line, result } = await lineOf((t) => ({ transport: t, verify: readThrough(t), plans: [plan('3101', cached), plan('3102', cached), plan('3103')] }));
    assert.deepEqual(result.items.map((it) => it.outcome), [O.STATE_CONFLICT, O.STATE_CONFLICT, O.VERIFIED_SUCCESS]);
    assert.match(result.items[0].detail, /the re-read immediately before writing made no request to the platform/);
    assert.match(line, /it covers 1 target\(s\): 3103\. This tool made no retry/);
    assert.doesNotMatch(line, /3101|3102/);
});

test('J1: a target the platform knows under another id (platformIdOf) is named with both, the ones that map to themselves with one', async () => {
    const owners = { 101: '900', 102: '901' };
    const h = heldTransport();
    const run = runOver(h.t, { plans: [plan('101'), plan('102'), plan('103')], platformIdOf: (id) => owners[id] ?? id });
    await h.handedOver;
    const [line] = await said();
    assert.match(line, /it covers 3 target\(s\): 101 \(platform id 900\), 102 \(platform id 901\), 103\. This tool made no retry/);
    h.end(answered());
    await run;
});

test('J1: at most the first 20 targets are named, and the count says how many there are', async () => {
    const ids = Array.from({ length: 45 }, (_, i) => String(7000000000001 + i));
    const h = heldTransport();
    const run = runOver(h.t, { plans: ids.map((id) => plan(id)) });
    await h.handedOver;
    const [line] = await said();
    assert.match(line, /it covers 45 target\(s\) \(the first 20 are listed\): /);
    assert.match(line, /, and 25 more\. This tool made no retry/);
    for (const id of ids.slice(0, 20)) assert.ok(line.includes(id), `${id} is listed`);
    for (const id of ids.slice(20)) assert.ok(!line.includes(id), `${id} is not`);
    // exactly 20 are listed: neither 19 nor 21, and exactly 20 is not "the first 20 of ..."
    assert.equal(line.slice(line.indexOf('listed): ') + 'listed): '.length, line.indexOf(', and 25 more')).split(', ').length, 20);
    h.end(answered());
    await run;
    // 20 targets are all listed, with nothing left over to say
    const same = heldTransport();
    const twenty = runOver(same.t, { plans: ids.slice(0, 20).map((id) => plan(id)) });
    await same.handedOver;
    const [all] = await said();
    assert.match(all, /it covers 20 target\(s\): 7000000000001, /);
    assert.doesNotMatch(all.slice(0, all.indexOf(' This tool made no retry')), /listed|more/, 'twenty targets: all named, nothing left over to count');
    assert.ok(all.includes('7000000000020'));
    same.end(answered());
    await twenty;
});

test('J3: what is printed is bounded and holds no secret — not the request, its headers, its body, an account id, the page; ids and names are cut and cleaned, digits in the endpoint are masked', async () => {
    const secret = {
        url: 'https://fxg.jinritemai.com/stock/update?aavid=1234567890123&token=SECRET-QUERY-TOKEN',
        headers: [['cookie', 'SECRET-HEADER-COOKIE'], ['x-secsdk-csrf-token', 'SECRET-CSRF']],
        body: JSON.stringify({ cookie: 'SECRET-BODY-COOKIE', token: 'SECRET-BODY-TOKEN', page: 'SECRET-PAGE-TEXT', advertiser_id: '8800000000000099', items: [{ id: '5001' }] }),
    };
    // (the odd characters are made from their code points: an invisible character in the source of a test is a trap for whoever reads it)
    const [esc, separator, override] = [0x1b, 0x2028, 0x202e].map((code) => String.fromCodePoint(code));
    const ids = ['5001', 'a\n[INTERRUPTED] forged second line\nb', `c${esc}[31mred${esc}[0m`, `d${'x'.repeat(500)}`, `${override}evil`, '  \n ', `e${separator}f`];
    const h = heldTransport();
    const run = runWritePlan({
        execute: true, plans: ids.map((id) => plan(id)), endpointName: `stock/update?aavid=8800000000000099&${'long'.repeat(100)}`,
        send: () => sendWrite(h.t, SITES.fxg, { method: 'POST', bodyType: 'json', ...secret }), verify: rowsShow20,
    });
    await h.handedOver;
    const lines = await said();
    assert.equal(lines.length, 1);
    const [line] = lines;
    for (const word of ['SECRET', '1234567890123', '8800000000000099', 'advertiser_id', 'cookie', 'token']) assert.ok(!line.toLowerCase().includes(word.toLowerCase()), `the line does not carry "${word}"`);
    assert.equal(line.indexOf('\n'), line.length - 1, 'one line, whatever the ids hold');
    assert.doesNotMatch(line.slice(0, -1), /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u, 'no control character, escape, line or paragraph separator, or bidi override');
    const endpoint = /\(endpoint: ([^)]*)\)/.exec(line)[1];
    assert.ok(endpoint.startsWith('stock/update?aavid=<digits>&longlong'), `a long digit run in the endpoint is masked like every other text of a run: ${endpoint}`);
    assert.equal([...endpoint].length, 81, 'and the endpoint is cut at 80 characters, saying so');
    assert.ok(endpoint.endsWith('…'));
    assert.match(line, /d(x{63})…/, 'an id is cut at 64 characters and says so');
    assert.ok(!line.includes('x'.repeat(65)));
    assert.match(line, /\(blank\)/, 'an id that is only blanks is not an empty gap');
    // each odd id as it is printed: a run of control characters is ONE space (words are not run together), the ends are trimmed
    assert.ok(line.includes(`: 5001, a [INTERRUPTED] forged second line b, c [31mred [0m, d${'x'.repeat(63)}…, evil, (blank), e f. This tool made no retry`), line);
    assert.ok(line.length < 2500, `bounded (${line.length})`);
    h.end(answered());
    await run;
});

test('J3: the cut is exact — 64 characters of an id and 80 of the endpoint are whole, one more is cut to the limit and says so', async () => {
    const [whole, over] = ['a'.repeat(64), 'b'.repeat(65)];
    const [wholeEndpoint, overEndpoint] = ['e'.repeat(80), 'f'.repeat(81)];
    const lineWith = async (id, endpointName) => {
        const h = heldTransport();
        const run = runOver(h.t, { plans: [plan(id)], endpointName });
        await h.handedOver;
        const [line] = await said();
        h.end(answered());
        await run;
        return line;
    };
    const a = await lineWith(whole, wholeEndpoint);
    assert.ok(a.includes(`(endpoint: ${wholeEndpoint}) `) && a.includes(`: ${whole}. This tool made no retry`), 'at the limit: whole, no mark');
    const b = await lineWith(over, overEndpoint);
    assert.ok(b.includes(`(endpoint: ${'f'.repeat(80)}…) `), 'one over: the endpoint is cut at 80 and says so');
    assert.ok(b.includes(`: ${'b'.repeat(64)}…. This tool made no retry`), 'one over: the id is cut at 64 and says so');
    const wide = await lineWith('é'.repeat(70) + String.fromCodePoint(0x1f600).repeat(5), 'x'); // counted in characters, not in UTF-16 units: no half of a pair is printed
    assert.ok(wide.includes(`: ${'é'.repeat(64)}…. This tool made no retry`));
    const emoji = await lineWith('é'.repeat(63) + String.fromCodePoint(0x1f600).repeat(5), 'x');
    assert.ok(emoji.includes(`: ${'é'.repeat(63)}${String.fromCodePoint(0x1f600)}…. This tool made no retry`), 'the 64th character is a whole emoji, not half of one');
});

// ---- the cleaning and the cut of what the line prints (REG-01, REG-03, REG-06) --------------------------------------------------------------------
// (the odd characters are made from their code points: an invisible character in the source of a test is a trap for whoever reads it)
const chars = (...codes) => String.fromCodePoint(...codes);
const [ESC, LS, PS, OVERRIDE, ZWSP] = [0x1b, 0x2028, 0x2029, 0x202e, 0x200b].map((code) => chars(code));
const EMOJI = chars(0x1f600);

test('REG-01: an id the PLATFORM knows a target by is platform-sourced text, cleaned like every other id — a run of control characters, bidi overrides, line and paragraph separators is one space — and the line stays one line', async () => {
    const owners = {
        1001: 'a\n[INTERRUPTED] forged second line\nb',
        1002: `c${ESC}[31mred${ESC}[0m`,
        1003: `d${LS}${PS}${OVERRIDE}e`,
        1004: 'f\r\ng',
        1005: '  \r\n ',
        1006: `${OVERRIDE}h${ZWSP}${ZWSP}i`,
    };
    const { line } = await lineOf({ plans: Object.keys(owners).map((id) => plan(id)), platformIdOf: (id) => owners[id] ?? id });
    assert.equal(line.indexOf('\n'), line.length - 1, 'one line, whatever the platform calls the targets');
    assert.doesNotMatch(line.slice(0, -1), /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u, 'no control character, escape, separator or bidi override reaches the terminal');
    assert.ok(line.includes(
        ': 1001 (platform id a [INTERRUPTED] forged second line b), 1002 (platform id c [31mred [0m), 1003 (platform id d e), '
        + '1004 (platform id f g), 1005 (platform id (blank)), 1006 (platform id h i). This tool made no retry',
    ), line);
});

test('REG-01: a platform id is cut like a plan id — 64 characters whole, one more is cut to 64 and says so, counted in characters and not in UTF-16 units; a long one cannot grow the line', async () => {
    const owners = {
        2001: 'a'.repeat(64),
        2002: 'b'.repeat(65),
        2003: `c${'x'.repeat(500)}`,
        2004: `${'é'.repeat(63)}${EMOJI.repeat(5)}`,
        2005: `${'é'.repeat(70)}${EMOJI}`,
    };
    const { line } = await lineOf({ plans: Object.keys(owners).map((id) => plan(id)), platformIdOf: (id) => owners[id] ?? id });
    assert.ok(line.includes(`2001 (platform id ${'a'.repeat(64)}), `), 'at the limit: whole, no mark');
    assert.ok(line.includes(`2002 (platform id ${'b'.repeat(64)}…), `), 'one over: cut at 64, and says so');
    assert.ok(line.includes(`2003 (platform id c${'x'.repeat(63)}…), `), 'five hundred characters: still 64');
    assert.ok(!line.includes('x'.repeat(64)), 'nothing of the rest');
    assert.ok(line.includes(`2004 (platform id ${'é'.repeat(63)}${EMOJI}…), `), 'the 64th character is a whole emoji, not half of one');
    assert.ok(line.includes(`2005 (platform id ${'é'.repeat(64)}…). `), 'and the cut falls on a character, not between two UTF-16 units');
});

test('REG-03: U+2029 (paragraph separator) is cleaned like U+2028, and a RUN of odd characters is ONE space — a CRLF, a line and a paragraph separator together, five bidi controls, a mix of control, format and separator characters; the ends are trimmed; the endpoint is cleaned the same way', async () => {
    const ids = {
        a: `a${PS}b`,
        c: `c${LS}${PS}d`,
        e: 'e\r\nf',
        g: `g${chars(0x202a, 0x202b, 0x202c, 0x202d, 0x202e)}h`,
        i: `i\n\t${chars(0x85)}${LS}${ZWSP}${PS}j`,
        k: `${PS}${PS}k${PS}`,
        l: `${PS}${LS}`,
    };
    const { line } = await lineOf({ plans: Object.values(ids).map((id) => plan(id)), endpointName: `stock\n${PS}/update\r\n${LS}x` });
    assert.ok(line.includes('(endpoint: stock /update x) '), `the endpoint: ${line.slice(0, 160)}`);
    assert.ok(line.includes(': a b, c d, e f, g h, i j, k, (blank). This tool made no retry'), line);
    assert.doesNotMatch(line.slice(0, -1), /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u);
});

test('REG-06: the cut is by code point, as the documents say — a ZWJ sequence is not kept (ZWJ is a format character: it becomes a space and the emoji are printed apart), and a flag made of two code points can still be cut in two', async () => {
    const family = chars(0x1f468, 0x200d, 0x1f469, 0x200d, 0x1f467);
    const flag = chars(0x1f1e8, 0x1f1f3);
    const { line } = await lineOf({ plans: [plan(`m${family}n`), plan(`${'a'.repeat(63)}${flag}`)] });
    assert.ok(line.includes(`: m${chars(0x1f468)} ${chars(0x1f469)} ${chars(0x1f467)}n, ${'a'.repeat(63)}${chars(0x1f1e8)}…. This tool made no retry`), line);
});

test('REG-01/03: an id is cleaned BEFORE it is cut — a long run of odd characters costs the one space it becomes, not the characters of the cut', async () => {
    const { line } = await lineOf({ plans: [plan(`${'\n'.repeat(70)}abc`), plan(`${'a'.repeat(30)}${'\n'.repeat(100)}${'b'.repeat(50)}`)] });
    assert.ok(line.includes(`: abc, ${'a'.repeat(30)} ${'b'.repeat(33)}…. This tool made no retry`), line);
});

test('REG-03: only control, format and line / paragraph separator characters are cleaned — ordinary spaces (two in a row too) and a no-break space inside an id are printed as they are', async () => {
    const NBSP = chars(0xa0);
    const { line } = await lineOf({ plans: [plan('a  b'), plan(`c${NBSP}d`)] });
    assert.ok(line.includes(`: a  b, c${NBSP}d. This tool made no retry`), line);
});

test('J2: a stale hook of a request made AROUND sendWrite says nothing either — the guard is on both paths', async () => {
    const base = registered();
    const h = heldTransport();
    const post = { method: 'POST', url: REQ.url, headers: [], body: '{}', bodyType: 'json' };
    const run = runWritePlan({ execute: true, plans: [plan('9001')], verify: rowsShow20, send: async () => { await h.t.request(post).catch(() => undefined); throw new Error('the module gave up'); } });
    await h.handedOver;
    const [stale] = interruptRegistry().hooks.slice(base);
    assert.equal(typeof stale, 'function');
    h.end(answered());
    await run;
    const lines = [];
    await stale({ write: (text) => lines.push(text) });
    assert.deepEqual(lines, []);
});

/** The worst case the line is bounded for: 200 targets whose plan ids and platform ids have 300 characters each, and an endpoint of 500. */
async function worstCase() {
    const ids = Array.from({ length: 200 }, (_, i) => `${1000 + i}${'a'.repeat(296)}`);
    const { line } = await lineOf({ plans: ids.map((id) => plan(id)), platformIdOf: (id) => `P${id.slice(1)}`, endpointName: 'long'.repeat(125) });
    return { ids, line };
}

test('REG-06: the worst case is bounded — 200 targets whose plan ids and platform ids are 300 characters each, and a 500-character endpoint: ONE line, the first 20 targets listed, under 4000 characters', async () => {
    const { ids, line } = await worstCase();
    assert.equal(ids.every((id) => id.length === 300), true);
    assert.equal(line.indexOf('\n'), line.length - 1, 'one line');
    assert.match(line, /it covers 200 target\(s\) \(the first 20 are listed\): /);
    assert.match(line, /, and 180 more\. This tool made no retry/);
    assert.equal((line.match(/\(platform id /g) ?? []).length, 20, 'twenty targets are listed, each with its platform id');
    assert.ok(line.length < 4000, `bounded (${line.length} characters)`);
    assert.ok(line.length > 3000, `and the fixture is the worst case: every cut is reached (${line.length} characters)`);
});

// ---- the documents that quote the line or its bound -----------------------------------------------------------------------------------------
// (the review found a document that gave "under 2500 characters" for a line that is 3339 long in the worst case: what the documents quote is checked against what the base prints)

test('docs: the line VALIDATION section 25 quotes is the line the write base prints', async () => {
    const doc = fs.readFileSync(path.join(import.meta.dirname, '../docs/VALIDATION.md'), 'utf8');
    const part = doc.slice(doc.indexOf('\n## 二十五、'));
    const quoted = /```\n(\[INTERRUPTED\] a write request of this run was in flight[^\n]*)\n```/.exec(part);
    assert.ok(quoted !== null, 'section 25 quotes the line in a code block');
    const { line } = await lineOf({ plans: [plan('9001'), plan('9002'), plan('9003')], endpointName: 'batch_update_operation' });
    assert.equal(`${quoted[1]}\n`, line, 'the quoted line is the printed one, word for word');
});

test('docs: the length the documents give for the worst case is the measured one (VALIDATION section 25, WRITE-PLAN section 4)', async () => {
    const { line } = await worstCase();
    for (const file of ['docs/VALIDATION.md', 'docs/WRITE-PLAN.md']) {
        const doc = fs.readFileSync(path.join(import.meta.dirname, '..', file), 'utf8');
        const stated = [...doc.matchAll(/实测 (\d+) 个字符/g)].map((m) => Number(m[1]));
        assert.ok(stated.length > 0, `${file} states the measured worst case`);
        for (const n of stated) assert.equal(n, line.length, `${file} says the worst case is ${n} characters; the base prints ${line.length}`);
    }
});

test('J1 through the interrupt handler: the generic line first, the snapshot after it, then the exit with the code it was given — in addition to the generic line, never instead of it', async () => {
    const h = heldTransport();
    const run = runOver(h.t, { plans: [plan('9001')], endpointName: 'batch_update_operation' });
    await h.handedOver;
    const order = [];
    await interruptHandler({ exit: (code) => order.push(`exit ${code}`), write: (text) => order.push(text.trim().split(' ').slice(0, 3).join(' ')), message: '[INTERRUPTED] stopped; generic\n', code: 130, timeoutMs: 300 })();
    assert.deepEqual(order, ['[INTERRUPTED] stopped; generic', '[INTERRUPTED] a write', 'exit 130']);
    h.end(answered());
    await run;
});

// ---- J2: the window --------------------------------------------------------------------------------------------------------------------

test('J2: nothing is registered before the request is handed to the transport, one hook is while it is in flight, none after the answer was judged', async () => {
    const base = registered();
    const seen = {};
    const t = writeTransport({
        kind: 'fake', requests: 0,
        async request(req, options) {
            if (options?.purpose === 'write') seen.inTransport = registered();
            t.requests += 1;
            return answered();
        },
    });
    const r = await runWritePlan({
        execute: true, plans: [plan('9001', { approvedCurrent: '10', conflictCheck: async () => { seen.conflictCheck = registered(); return '10'; } })],
        preSendCheck: async () => { seen.preSendCheck = registered(); return null; },
        describeRequest: () => { seen.describeRequest = registered(); return { method: 'POST', path: '/stock/update' }; },
        send: async () => {
            seen.beforeSendWrite = registered();
            const answer = await sendWrite(t, SITES.fxg, REQ);
            seen.afterSendWrite = registered();
            return answer;
        },
        verify: async (asked) => { seen.verify = registered(); return rowsShow20(asked); },
    });
    assert.equal(r.items[0].outcome, O.VERIFIED_SUCCESS);
    assert.deepEqual(seen, {
        conflictCheck: base, preSendCheck: base, describeRequest: base, beforeSendWrite: base, inTransport: base + 1, afterSendWrite: base, verify: base,
    });
    assert.equal(registered(), base, 'and none after the run');
});

test('J2: a preview, a run with nothing to send, a read inside send() and a read-back register nothing — and say nothing', async () => {
    const before = registrations();
    const t = heldTransport();
    const previewed = await runOver(t.t, { execute: false, plans: [plan('9001'), plan('9002')] });
    assert.equal(previewed.executed, false);
    const nothing = await runOver(t.t, { plans: [plan('9001', { noChange: true, desired: '10' }), plan('9002', { located: false }), plan('9003', { blocked: 'no' })] });
    assert.equal(nothing.platformWrites, 0);
    // a run whose send() reads (GET) and then fails before it writes: the read is not a write in flight
    let during = null;
    const reading = await runOver(t.t, {
        send: async () => { await t.t.request({ method: 'GET', url: REQ.url, headers: [], body: null, bodyType: null }); during = await said(); throw new Error('nothing was written'); },
    });
    assert.deepEqual(during, [], 'a read in flight is not a write in flight');
    assert.equal(reading.platformWrites, 0);
    assert.equal(t.t.calls.filter((c) => c.req.method === 'POST').length, 0, 'the transport was never asked for a write');
    assert.equal(registrations(), before, 'no hook was registered, not even for a moment');
    assert.deepEqual(await said(), []);
});

// What a request can end with. `release(h)` ends the held write the way the platform, the network or the page would.
const ENDINGS = [
    ['an answer: a business success', (h) => h.end(answered())],
    ['a business refusal', (h) => h.end(ok({ code: 40001, msg: 'no stock' }))],
    ['a timeout', (h) => h.end({ sent: true, timedOut: true })],
    ['an answer that was lost on the network', (h) => h.end({ sent: true, networkError: true })],
    ['an answer that could not be read to the end', (h) => h.end(ok({}, { text: '', incomplete: { reason: 'cut' } }))],
    ['a wall (HTTP 429)', (h) => h.end(wall)],
    ['a login that is gone', (h) => h.end(loginPage)],
    ['a result that is not an object', (h) => h.end(null)],
    ['a transport that throws', (h) => h.fail(new Error('no tab'))],
    ['a transport that lost its connection after the hand-over', (h) => h.fail(Object.assign(new Error('gone'), { outcomeUnknown: true }))],
];

for (const [label, release] of ENDINGS) {
    test(`J2: the hook is gone when the request ends — ${label}`, async () => {
        const base = registered();
        const before = registrations();
        const h = heldTransport();
        const run = runOver(h.t);
        await h.handedOver;
        assert.equal(registered(), base + 1, 'one hook while the request is in flight');
        assert.equal(registrations(), before + 1);
        release(h);
        const r = await run;
        assert.ok(r.items.every((it) => it.outcome !== O.PREVIEW), 'the run ended with a verdict');
        assert.equal(registered(), base, 'no hook is left registered');
        assert.equal(registrations(), before + 1, 'and it was registered once');
        assert.deepEqual(await said(), [], 'nothing is said any more');
    });
}

test('J2: a transport that throws without having counted the request (provably not sent) leaves no hook either', async () => {
    const base = registered();
    const h = heldTransport({ counts: false });
    const run = runOver(h.t);
    await h.handedOver;
    assert.equal(registered(), base + 1, 'it was handed over: that is the window, whether or not it will turn out to have left');
    h.fail(new Error('no tab'));
    const r = await run;
    assert.equal(r.items[0].notSent, true);
    assert.equal(registered(), base);
});

test('J2: a send() that forgot its await: the window stays open as long as the request is on its way — the run waits for it — and closes when it ends', async () => {
    const base = registered();
    const h = heldTransport();
    const run = runOver(h.t, { send: async () => { sendWrite(h.t, SITES.fxg, REQ); return { data: {} }; } });
    await h.handedOver;
    await turns();
    assert.equal(registered(), base + 1, 'send() has returned; the request has not ended; the run is waiting for it');
    const [line] = await said();
    assert.match(line, /^\[INTERRUPTED\] a write request of this run was in flight /);
    h.end(wall);
    const r = await run;
    assert.equal(r.stop?.kind, 'wall');
    assert.equal(registered(), base);
    assert.deepEqual(await said(), []);
});

test('J2: a request that never ends is still in flight — its window stays open after the run gave up waiting for it, and closes when it does end (no hook outlives its request)', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const base = registered();
    const h = heldTransport();
    try {
        const pending = runOver(h.t, { send: async () => { sendWrite(h.t, SITES.fxg, REQ, { timeoutMs: 2000 }); return { data: {} }; } });
        await h.handedOver;
        await turns();
        mock.timers.tick(7001); // its own timeout and the 5000 the page transport adds: the run stops waiting
        const r = await pending;
        assert.match(r.items[0].detail, /still on its way/);
        assert.equal(registered(), base + 1, 'the request has not ended: it is still in flight');
        assert.equal((await said()).length, 1);
    } finally {
        mock.timers.reset();
        h.end(answered());
        await turns();
    }
    assert.equal(registered(), base, 'it ended, and the hook went with it');
});

test('J2: a stale hook — one the registry listed just before the request ended — says nothing: the request is not in flight any more', async () => {
    const base = registered();
    const h = heldTransport();
    const run = runOver(h.t);
    await h.handedOver;
    const [stale] = interruptRegistry().hooks.slice(base); // what an interrupt that arrived a moment earlier would be about to call
    assert.equal(typeof stale, 'function');
    h.end(answered());
    await run;
    const lines = [];
    await stale({ write: (text) => lines.push(text) });
    assert.deepEqual(lines, []);
});

// ---- J5: refused before the transport is asked, sequences, concurrency ------------------------------------------------------------------

test('J5: a send that is refused before the transport is asked (proven not sent) registers no hook — nothing is in flight', async () => {
    const asked = [];
    const counting = (extra = {}) => ({ kind: 'fake', requests: 0, site: SITES.fxg, async request(req) { asked.push(req.method); return answered(); }, ...extra });
    const named = 'https://fxg.jinritemai.com/stock/update?sku=12345678901';
    const cases = [
        ['a transport that is not a write transport', () => counting(), {}],
        ['a transport made for a run without --execute', () => writeTransport(counting(), { execute: false }), {}],
        ['a write that names another site than its transport belongs to', () => writeTransport(counting()), { site: SITES.qianchuan }],
        ['a request that names a target this run did not accept', () => writeTransport(counting()), { request: { ...REQ, url: named }, plans: [plan('9001'), plan('12345678901', { noChange: true, desired: '10' })] }],
        ['a request that leaves out an id its plan asked to see', () => writeTransport(counting()), { plans: [plan('9001', { idInRequest: true })] }],
        ['a request whose fields throw when read', () => writeTransport(counting()), { request: { get method() { throw new Error('unreadable'); }, url: REQ.url, body: '{}' } }],
    ];
    for (const [label, makeT, { site = SITES.fxg, request = REQ, plans = [plan('9001')] }] of cases) {
        const before = registrations();
        const base = registered();
        const t = makeT();
        const r = await runWritePlan({ execute: true, plans, send: () => sendWrite(t, site, request), verify: rowsShow20 });
        assert.equal(r.items[0].notSent, true, `${label}: it was refused with proof`);
        assert.deepEqual(asked, [], `${label}: the transport was not asked`);
        assert.equal(registrations(), before, `${label}: no hook was registered, not even for a moment`);
        assert.equal(registered(), base);
    }
});

test('J5: a second write request of the run (refused before it goes), a request after the wall that halted the transport, and one that came after send() returned register nothing more', async () => {
    const before = registrations();
    const base = registered();
    // a second sendWrite in the same run: the first one's hook, and no other
    const two = writeTransport({ kind: 'fake', requests: 0, site: SITES.fxg, async request() { two.requests += 1; return answered(); } });
    await runOver(two, { send: async () => { const first = await sendWrite(two, SITES.fxg, REQ); await sendWrite(two, SITES.fxg, REQ).catch(() => undefined); return first; } });
    assert.equal(registrations(), before + 1, 'one run, one request, one hook');
    // the wall that halts a transport: the next run on it is refused before it asks
    const walled = writeTransport({ kind: 'fake', requests: 0, site: SITES.fxg, async request() { walled.requests += 1; return wall; } });
    await runOver(walled);
    assert.equal(registrations(), before + 2);
    const next = await runOver(walled);
    assert.equal(next.stop?.kind, 'wall');
    assert.equal(registrations(), before + 2, 'refused on the halted transport: nothing registered');
    // a request made after send() has returned (a timer, a callback that outlived it)
    const late = [];
    const lateT = writeTransport({ kind: 'fake', requests: 0, site: SITES.fxg, async request() { lateT.requests += 1; return answered(); } });
    await runWritePlan({
        execute: true, plans: [plan('9001')],
        send: async () => { setTimeout(() => { sendWrite(lateT, SITES.fxg, REQ).then(() => late.push('sent'), (e) => late.push(e.kind)); }, 5); throw new Error('the module gave up'); },
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(late, ['not-sent']);
    assert.equal(registrations(), before + 2);
    // and a sendWrite with no run around it at all
    await sendWrite(lateT, SITES.fxg, REQ).then(() => assert.fail('it was sent'), (e) => assert.equal(e.kind, 'not-sent'));
    assert.equal(registrations(), before + 2);
    assert.equal(registered(), base);
});

test('J5: many sequential runs in one process never accumulate hooks; runs in flight together each have their own, and the registry is as it was when they have ended', async () => {
    const base = registered();
    const before = registrations();
    const t = writeTransport({ kind: 'fake', requests: 0, site: SITES.fxg, async request() { t.requests += 1; return answered(); } });
    for (let i = 0; i < 25; i += 1) {
        const r = await runOver(t, { plans: [plan(String(100 + i))] });
        assert.equal(r.items[0].outcome, O.VERIFIED_SUCCESS);
        assert.equal(registered(), base, `after run ${i}`);
    }
    assert.equal(registrations(), before + 25, 'each run registered one hook for its one request');
    // two runs in flight at once: two writes that may have been applied, two lines
    const a = heldTransport();
    const b = heldTransport();
    const runA = runOver(a.t, { plans: [plan('2001')], endpointName: 'first/endpoint' });
    const runB = runOver(b.t, { plans: [plan('2002')], endpointName: 'second/endpoint' });
    await Promise.all([a.handedOver, b.handedOver]);
    assert.equal(registered(), base + 2);
    const lines = await said();
    assert.equal(lines.length, 2);
    assert.ok(lines.some((l) => /first\/endpoint\) .*: 2001\. /.test(l)) && lines.some((l) => /second\/endpoint\) .*: 2002\. /.test(l)));
    a.end(answered());
    await runA;
    assert.equal(registered(), base + 1, 'the one that ended took its hook with it, and only its own');
    assert.equal((await said()).length, 1);
    b.end(wall);
    await runB;
    assert.equal(registered(), base);
});

// ---- a request made around sendWrite ---------------------------------------------------------------------------------------------------

test('a state-changing request made around sendWrite is a write in flight too: the same window, the same line — and a read made there is not', async () => {
    const base = registered();
    const h = heldTransport();
    const post = { method: 'POST', url: REQ.url, headers: [], body: '{}', bodyType: 'json' };
    const run = runWritePlan({
        execute: true, plans: [plan('9001'), plan('9002')], endpointName: 'around/endpoint', verify: rowsShow20,
        send: async () => { await h.t.request({ method: 'GET', url: REQ.url, headers: [], body: null, bodyType: null }); await h.t.request(post).catch(() => undefined); throw new Error('the module gave up'); },
    });
    await h.handedOver;
    assert.equal(registered(), base + 1, 'the GET registered nothing; the POST did');
    const lines = await said();
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^\[INTERRUPTED\] a write request of this run was in flight \(endpoint: around\/endpoint\) .*it covers 2 target\(s\): 9001, 9002\. This tool made no retry/);
    h.end(answered());
    const r = await run;
    assert.equal(r.platformWrites, 1);
    assert.equal(registered(), base);
    // refused before it reaches the transport (a second request while the first may have left): nothing is registered for it
    const both = heldTransport();
    const counted = {};
    const second = runWritePlan({
        execute: true, plans: [plan('9001')], verify: rowsShow20,
        // (what send() sees is recorded and judged out here: an assertion that fails inside send() is a send() that failed, and the run would swallow it)
        send: async () => {
            const first = sendWrite(both.t, SITES.fxg, REQ);
            await both.handedOver;
            counted.before = registrations();
            counted.refused = await both.t.request(post).then(() => 'reached the transport', (e) => e.kind);
            counted.after = registrations();
            return first;
        },
    });
    await both.handedOver;
    await turns();
    both.end(answered());
    await second;
    assert.deepEqual(counted, { before: counted.before, refused: 'not-sent', after: counted.before }, 'the refused direct request registered nothing');
    assert.equal(registered(), base);
});

// ---- J3: the hook only prints --------------------------------------------------------------------------------------------------------

test('J3: the hook sends nothing, reads nothing and touches no transport: not one property of the transport is read, set or called when it runs', async () => {
    const touched = [];
    let watching = false;
    const inner = { kind: 'fake', requests: 0, site: SITES.fxg, async request(req) { if (req.method !== 'GET') { inner.requests += 1; handed(); return pending; } return answered(); } };
    let handed;
    const handedOver = new Promise((resolve) => { handed = resolve; });
    let end;
    const pending = new Promise((resolve) => { end = resolve; });
    const t = new Proxy(inner, {
        get(target, prop, receiver) { if (watching) touched.push(`get ${String(prop)}`); return Reflect.get(target, prop, receiver); },
        set(target, prop, value) { if (watching) touched.push(`set ${String(prop)}`); target[prop] = value; return true; },
    });
    writeTransport(t);
    const run = runOver(t);
    await handedOver;
    watching = true;
    const lines = await said();
    watching = false;
    assert.equal(lines.length, 1);
    assert.deepEqual(touched, [], 'the transport was left alone');
    end(answered());
    await run;
});

test('J3/J7: the hook writes no file — none of the ways a file is made or written to is called while it runs', async () => {
    const h = heldTransport();
    const run = runOver(h.t);
    await h.handedOver;
    const names = ['writeFileSync', 'appendFileSync', 'createWriteStream', 'mkdirSync', 'writeFile', 'appendFile', 'mkdtempSync', 'renameSync', 'copyFileSync'];
    const spies = [
        ...names.map((name) => mock.method(fs, name, () => { throw new Error(`the hook called fs.${name}`); })),
        ...['writeFile', 'appendFile'].map((name) => mock.method(fs.promises, name, async () => { throw new Error(`the hook called fs.promises.${name}`); })),
    ];
    syncBuiltinESMExports();
    let lines;
    try {
        lines = await said();
    } finally {
        for (const spy of spies) spy.mock.restore();
        syncBuiltinESMExports();
    }
    assert.equal(lines.length, 1, 'it said its line');
    assert.deepEqual(spies.map((spy) => spy.mock.callCount()), spies.map(() => 0));
    h.end(answered());
    await run;
});

test('J3: a write that fails (the terminal is gone) does not throw out of the hook, and does not stop the registry; with no writer at all the hook says its line on stderr', async () => {
    const h = heldTransport();
    const run = runOver(h.t);
    await h.handedOver;
    const [hook] = interruptRegistry().hooks.slice(-1);
    await assert.doesNotReject(async () => hook({ write: () => { throw new Error('EPIPE'); } }));
    await assert.doesNotReject(runInterruptHooks(300, () => { throw new Error('EPIPE'); }));
    const written = [];
    const spy = mock.method(process.stderr, 'write', (text) => { written.push(String(text)); return true; });
    try {
        await hook();
    } finally {
        spy.mock.restore();
    }
    assert.equal(written.length, 1);
    assert.match(written[0], /^\[INTERRUPTED\] a write request of this run was in flight /);
    h.end(answered());
    await run;
});

// ---- J4: together with the hooks of other commands --------------------------------------------------------------------------------------

test('J4: the hooks of other commands (capture\'s, a stuck one, one that throws) run together with this one under the existing time bound — in whatever order they were registered', async () => {
    for (const order of ['write first', 'write last']) {
        const ran = [];
        const others = [];
        const registerOthers = () => {
            others.push(onInterrupt(({ write }) => { ran.push('stuck'); return new Promise(() => {}); }));
            others.push(onInterrupt(async ({ write }) => { ran.push('capture-like'); write('capture-like says its line\n'); }));
            others.push(onInterrupt(() => { ran.push('throws'); throw new Error('boom'); }));
        };
        const h = heldTransport();
        let run;
        if (order === 'write first') {
            run = runOver(h.t, { plans: [plan('9001')] });
            await h.handedOver;
            registerOthers();
        } else {
            registerOthers();
            run = runOver(h.t, { plans: [plan('9001')] });
            await h.handedOver;
        }
        const lines = [];
        const t0 = Date.now();
        await runInterruptHooks(80, (text) => { lines.push(text); });
        assert.ok(Date.now() - t0 < 1500, `${order}: the stuck hook was given up on after the time bound`);
        assert.deepEqual(ran.sort(), ['capture-like', 'stuck', 'throws'], order);
        assert.equal(lines.length, 2, `${order}: this hook said its line, capture's said its own`);
        assert.ok(lines.some((l) => /^\[INTERRUPTED\] a write request of this run was in flight /.test(l)), order);
        assert.ok(lines.includes('capture-like says its line\n'), order);
        for (const off of others) off();
        h.end(answered());
        await run;
    }
});

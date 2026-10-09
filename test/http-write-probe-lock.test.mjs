import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describeLock, lockPathOf, reserveReport } from '../tools/http-write-probe.mjs';
import { A, AAVID, BUDGET_PATH, DETAIL_PATH, IDENTITY_PATH, TOKEN_PATH, pathsOf, run, scenario, testPlan, writesOf } from './http-write-probe-helpers.mjs';

// ONE write per report destination, across runs: a lock beside the report (<report>.lock) is made exclusively before the first request, says "handed over at <time>" from the moment before the write,
// is removed once the report is published, and STAYS when the probe is killed — so that a second run with the same --out (started together with the first, or after it was killed, or after a report
// that could not be written) is refused before it asks the platform anything. It is a lock per --out: a run with another --out is a new run, and the words of every verdict say to read the plan first.

const ROOT = path.resolve(import.meta.dirname, '..');
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dy-hwp-lock-'));
const at = (iso) => () => Date.parse(iso);
const NOT_YET = 'not handed over yet';

// ---- the lock itself

test('reserveReport makes <report>.lock exclusively — 0600, naming the tool, the process, the plan, the time, and that no write has been handed over yet — and a second reservation of the same report is refused (exit 2) without touching the first', () => {
    const dir = scratch();
    const report = path.join(dir, 'r.json');
    const first = reserveReport(report, { planId: A, now: at('2026-10-09T08:00:00.000Z') });
    assert.equal(first.path, `${report}.lock`);
    assert.equal(lockPathOf(report), `${report}.lock`);
    assert.equal(fs.statSync(first.path).mode & 0o777, 0o600);
    const content = fs.readFileSync(first.path, 'utf8');
    assert.deepEqual(JSON.parse(content), { tool: 'http-write-probe', pid: process.pid, plan: A, startedAt: '2026-10-09T08:00:00.000Z', write: NOT_YET });
    assert.throws(() => reserveReport(report, { planId: A, now: at('2026-10-09T09:00:00.000Z') }), (e) => e.code === 'PROBE_LOCKED' && e.exitCode === 2 && /r\.json\.lock exists/.test(e.message));
    assert.equal(fs.readFileSync(first.path, 'utf8'), content, 'the lock of the first run is untouched');
    assert.equal(first.release(), true);
});

test('reserveReport: a lock that cannot be made (the directory is not there) is a refusal with exit 2, not a crash — and nothing is left', () => {
    const dir = scratch();
    assert.throws(() => reserveReport(path.join(dir, 'nowhere', 'r.json'), { planId: A }), (e) => e.code === 'PROBE_LOCK' && e.exitCode === 2 && /ENOENT/.test(e.message) && /nothing was asked of the platform/.test(e.message));
    assert.deepEqual(fs.readdirSync(dir), []);
});

test('markWrite puts "handed over at <time>" into the lock (the whole file is the new text); release removes the lock, once; a released reservation cannot authorize a write', () => {
    const dir = scratch();
    let clock = Date.parse('2026-10-09T08:00:00.000Z');
    const lock = reserveReport(path.join(dir, 'r.json'), { planId: A, now: () => clock });
    clock = Date.parse('2026-10-09T08:00:07.250Z');
    lock.markWrite();
    assert.deepEqual(JSON.parse(fs.readFileSync(lock.path, 'utf8')), { tool: 'http-write-probe', pid: process.pid, plan: A, startedAt: '2026-10-09T08:00:00.000Z', write: 'handed over at 2026-10-09T08:00:07.250Z' });
    lock.markWrite();
    assert.equal(JSON.parse(fs.readFileSync(lock.path, 'utf8')).write, 'handed over at 2026-10-09T08:00:07.250Z', 'saying it twice leaves one sentence');
    assert.equal(lock.release(), true);
    assert.equal(fs.existsSync(lock.path), false);
    assert.equal(lock.release(), false, 'released once');
    assert.throws(() => lock.markWrite(), (e) => e.code === 'PROBE_LOCK' && e.exitCode === 2);
});

test('release removes only the file it made: a lock that was deleted and made again by another run is left alone', () => {
    const dir = scratch();
    const mine = reserveReport(path.join(dir, 'r.json'), { planId: A });
    fs.unlinkSync(mine.path);
    const theirs = reserveReport(path.join(dir, 'r.json'), { planId: '7' });
    const content = fs.readFileSync(theirs.path, 'utf8');
    assert.equal(mine.release(), false, 'it is not mine any more');
    assert.equal(fs.readFileSync(theirs.path, 'utf8'), content);
    assert.equal(theirs.release(), true);
    // and one that is already gone is not an error
    const gone = reserveReport(path.join(dir, 's.json'), { planId: A });
    fs.unlinkSync(gone.path);
    assert.equal(gone.release(), false);
});

test('describeLock repeats only what has a fixed form — the time, the process, the plan id, the state of the write — and never any other text a file might hold', () => {
    const dir = scratch();
    const lock = reserveReport(path.join(dir, 'r.json'), { planId: A, now: at('2026-10-09T08:00:00.000Z') });
    assert.deepEqual(describeLock(lock.path), { startedAt: '2026-10-09T08:00:00.000Z', pid: process.pid, plan: A, write: NOT_YET });
    lock.markWrite();
    assert.match(describeLock(lock.path).write, /^handed over at \d{4}-\d\d-\d\dT[\d:.]+Z$/);
    lock.release();
    const odd = path.join(dir, 'odd.lock');
    fs.writeFileSync(odd, JSON.stringify({ tool: 'x', pid: '12; rm -rf /', plan: 'abc <b>', startedAt: 'yesterday at the shop', write: 'handed over at the cookie SECRET-9999' }));
    assert.deepEqual(describeLock(odd), { startedAt: null, pid: null, plan: null, write: null });
    fs.writeFileSync(odd, 'not json at all SECRET-9999');
    assert.deepEqual(describeLock(odd), { startedAt: null, pid: null, plan: null, write: null });
    fs.writeFileSync(odd, JSON.stringify({ write: NOT_YET, filler: 'x'.repeat(5000) }));
    assert.deepEqual(describeLock(odd), { startedAt: null, pid: null, plan: null, write: null }, 'a file of more than 4 KiB is not read');
    assert.deepEqual(describeLock(path.join(dir, 'missing.lock')), { startedAt: null, pid: null, plan: null, write: null });
    fs.mkdirSync(path.join(dir, 'dir.lock'));
    assert.deepEqual(describeLock(path.join(dir, 'dir.lock')), { startedAt: null, pid: null, plan: null, write: null });
});

// ---- a leftover lock refuses the run, before anything is asked

test('a lock that is already there refuses the run (exit 2) before anything is asked: no request, no report, the lock untouched, and the sentence says what the lock says and what to do', async () => {
    const cases = [
        ['a write had been handed over', JSON.stringify({ tool: 'http-write-probe', pid: 4242, plan: '1000000000000000009', startedAt: '2026-10-09T08:00:00.000Z', write: 'handed over at 2026-10-09T08:00:07.250Z' }),
            [/\(pid 4242\)/, /at 2026-10-09T08:00:00\.000Z/, /its lock says the write was handed over at 2026-10-09T08:00:07\.250Z/, /campaign-detail --id 1000000000000000009/]],
        ['no write had been handed over yet', JSON.stringify({ tool: 'http-write-probe', pid: 4242, plan: A, startedAt: '2026-10-09T08:00:00.000Z', write: NOT_YET }),
            [/its lock says the write had not been handed over yet/, new RegExp(`campaign-detail --id ${A}`)]],
        ['a file that says nothing readable', 'SECRET-9999 {', [/what it says could not be read/, new RegExp(`campaign-detail --id ${A}`)]],
    ];
    for (const [what, content, patterns] of cases) {
        const scn = scenario();
        const lock = `${scn.out}.lock`;
        fs.writeFileSync(lock, content, { mode: 0o600 });
        const r = await run(scn.argv(), scn);
        assert.equal(r.code, 2, what);
        assert.match(r.err, /report\.json\.lock exists/, what);
        for (const pattern of patterns) assert.match(r.err, pattern, what);
        assert.match(r.err, /delete the lock file by hand/, what);
        assert.match(r.err, /nothing was asked of the platform/, what);
        assert.doesNotMatch(r.everything, /SECRET-9999/, `${what}: no text of the file is repeated`);
        assert.deepEqual(scn.state.seen, [], `${what}: the platform was not asked anything`);
        assert.equal(fs.existsSync(scn.out), false, `${what}: no report`);
        assert.equal(fs.readFileSync(lock, 'utf8'), content, `${what}: the lock is untouched`);
    }
});

test('whatever stands at the lock\'s name refuses the run and is left alone: a directory, a link (also a dangling one), a file of another mode', async () => {
    const makers = [
        ['a directory', (lock) => fs.mkdirSync(lock)],
        ['a symbolic link to nowhere', (lock, dir) => fs.symlinkSync(path.join(dir, 'nowhere'), lock)],
        ['a symbolic link to a file', (lock, dir) => { fs.writeFileSync(path.join(dir, 'target'), 'x'); fs.symlinkSync(path.join(dir, 'target'), lock); }],
        ['a file that anyone can read', (lock) => fs.writeFileSync(lock, '{}', { mode: 0o644 })],
    ];
    for (const [what, make] of makers) {
        const scn = scenario();
        const lock = `${scn.out}.lock`;
        make(lock, scn.dir);
        const before = fs.lstatSync(lock);
        const r = await run(scn.argv(), scn);
        assert.equal(r.code, 2, what);
        assert.match(r.err, /report\.json\.lock exists/, what);
        assert.deepEqual(scn.state.seen, [], what);
        assert.equal(fs.lstatSync(lock).ino, before.ino, `${what}: untouched`);
        assert.equal(fs.existsSync(scn.out), false, what);
    }
});

test('the lock is looked for where the report would be, however the --out is spelled: through a linked directory, relatively, with ..', async () => {
    const scn = scenario();
    fs.writeFileSync(`${scn.out}.lock`, '{}', { mode: 0o600 });
    const holder = scratch();
    const link = path.join(holder, 'link');
    fs.symlinkSync(scn.dir, link);
    for (const spelling of [path.join(link, 'report.json'), path.join(scn.dir, 'x', '..', 'report.json'), path.relative(process.cwd(), scn.out)]) {
        const argv = scn.argv().map((x) => (x === scn.out ? spelling : x));
        const r = await run(argv, scn);
        assert.equal(r.code, 2, spelling);
        assert.match(r.err, /report\.json\.lock exists/, spelling);
        assert.deepEqual(scn.state.seen, [], spelling);
    }
});

// ---- two runs started together send ONE write

test('two runs started together with the same arguments, the same --out included: ONE of them goes on and sends the write; the other is refused (exit 2) at the lock and asks the platform nothing', async () => {
    const scn = scenario();
    const [a, b] = await Promise.all([run(scn.argv(), scn), run(scn.argv(), scn)]);
    assert.deepEqual([a.code, b.code].sort(), [0, 2]);
    const refused = a.code === 2 ? a : b;
    const went = a.code === 2 ? b : a;
    assert.match(refused.err, /report\.json\.lock exists/);
    assert.equal(writesOf(scn.state).length, 1, 'ONE business write reached the platform');
    assert.equal(went.report.verdict, 'ACCEPTED_AND_APPLIED');
    assert.equal(went.report.businessWritesHandedOver, 1);
    assert.equal(fs.existsSync(`${scn.out}.lock`), false, 'and the winner removed its lock when its report was published');
    assert.equal(pathsOf(scn.state).filter((p) => p === `GET ${IDENTITY_PATH}`).length, 1, 'the refused run did not even ask who the session is');
});

// ---- the life of the lock in a run

test('during a run the lock stands beside the report — "not handed over yet" while the platform is only read, "handed over at <time>" from the moment before the write — and once the report is published it is gone', async () => {
    const scn = scenario();
    const lock = `${scn.out}.lock`;
    const states = [];
    const platform = scn.platform;
    const fetch = async (url, init) => {
        states.push([`${String(init.method ?? 'GET')} ${new URL(url).pathname}`, fs.existsSync(lock) ? JSON.parse(fs.readFileSync(lock, 'utf8')).write : null]);
        return platform(url, init);
    };
    const r = await run(scn.argv(), scn, { fetch });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(states.map(([k]) => k), [`GET ${IDENTITY_PATH}`, `GET ${DETAIL_PATH}`, `HEAD ${TOKEN_PATH}`, `POST ${BUDGET_PATH}`, `GET ${DETAIL_PATH}`]);
    assert.deepEqual(states.slice(0, 2).map(([, w]) => w), [NOT_YET, NOT_YET], 'the reads before the write: no write handed over');
    for (const [key, w] of states.slice(2)) assert.match(w, /^handed over at \d{4}-\d\d-\d\dT[\d:.]+Z$/, `${key}: from the token step on, the write is on its way`);
    assert.equal(fs.existsSync(lock), false);
    assert.ok(fs.existsSync(scn.out), 'the report is published');
});

test('a guard that refuses before the write leaves the lock saying "not handed over yet" until the report is published — and then no lock at all', async () => {
    const scn = scenario({ plans: { [A]: testPlan({ name: '别人的计划' }) } });
    const lock = `${scn.out}.lock`;
    const seen = [];
    const platform = scn.platform;
    const fetch = async (url, init) => {
        seen.push(fs.existsSync(lock) ? JSON.parse(fs.readFileSync(lock, 'utf8')).write : null);
        return platform(url, init);
    };
    const r = await run(scn.argv(), scn, { fetch });
    assert.equal(r.code, 2);
    assert.deepEqual(seen, [NOT_YET, NOT_YET]);
    assert.equal(fs.existsSync(lock), false);
    assert.ok(r.report !== null);
});

const ENDINGS = [
    ['an applied write', {}], ['a write the platform refused', { state: { write: 'refuse' } }], ['an empty answer', { state: { write: 'empty' } }], ['a wall at the write', { state: { write: 'wall' } }],
    ['a login problem at the write', { state: { write: 'login' } }], ['an answer that was lost', { state: { write: 'lost' } }], ['a timeout', { state: { write: 'timeout' } }],
    ['a connection that was not made', { state: { write: 'refused-connection' } }], ['a wall at the token step', { state: { token: 'wall' } }], ['another shop', { state: { identity: 'other-shop' } }],
    ['a wall at the identity read', { state: { identity: 'wall' } }], ['a plan page that is HTML', { state: { detail: 'html' } }], ['a plan that is not a test plan', { plans: { [A]: testPlan({ name: 'x' }) } }],
    ['a wall at the read after', { state: { afterWrite: 'wall' } }], ['a session without a version', { session: { context: { aavid: AAVID } } }],
];
test('whatever a run ends with, once its report is published there is no lock beside it — and what it ended with is in the report', async () => {
    for (const [what, opts] of ENDINGS) {
        const scn = scenario(opts);
        const r = await run(scn.argv(), scn);
        assert.ok(r.report !== null, `${what}: a report`);
        assert.equal(fs.existsSync(`${scn.out}.lock`), false, `${what}: no lock`);
        assert.ok(['ACCEPTED_AND_APPLIED', 'REFUSED', 'EMPTY_ANSWER', 'WALL', 'LOGIN', 'OUTCOME_UNKNOWN', 'NOT_SENT'].includes(r.report.verdict), what);
    }
});

test('a run that asks the platform nothing (no session file) leaves no report and no lock, and may be run again with the same --out', async () => {
    const scn = scenario({ session: false });
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 2);
    assert.equal(r.report, null);
    assert.equal(fs.existsSync(`${scn.out}.lock`), false);
    assert.equal(fs.readdirSync(scn.dir).includes('report.json'), false);
    const again = await run(scn.argv(), scn); // (the session is still absent: the same refusal — not a refusal at a lock)
    assert.equal(again.code, 2);
    assert.doesNotMatch(again.err, /lock/);
});

test('a refusal before the lock is made — a baseline file that cannot be used, a report that exists — makes no lock', async () => {
    const scn = scenario();
    fs.chmodSync(scn.baselineFile, 0o644);
    const r = await run(scn.argv(), scn);
    assert.equal(r.code, 2);
    assert.equal(fs.existsSync(`${scn.out}.lock`), false);
    fs.chmodSync(scn.baselineFile, 0o600);
    fs.writeFileSync(scn.out, 'an earlier report');
    const exists = await run(scn.argv(), scn);
    assert.equal(exists.code, 2);
    assert.match(exists.err, /already exists/);
    assert.equal(fs.existsSync(`${scn.out}.lock`), false, 'the report that is there is the refusal; no lock is made beside it');
});

test('a report that cannot be written (it appeared during the run) is printed on stdout — and the lock STAYS, because no report file says what the run did; the sentence says so', async () => {
    const scn = scenario();
    const platform = scn.platform;
    const racing = async (url, init) => {
        if (new URL(url).pathname === BUDGET_PATH) fs.writeFileSync(scn.out, 'raced', { mode: 0o600 });
        return platform(url, init);
    };
    const r = await run(scn.argv(), scn, { fetch: racing });
    assert.equal(r.code, 0);
    assert.match(r.err, /the report could not be written/);
    assert.match(r.err, /report\.json\.lock was left in place/);
    assert.match(r.err, /delete it by hand/);
    const lock = `${scn.out}.lock`;
    assert.equal(fs.existsSync(lock), true);
    assert.match(JSON.parse(fs.readFileSync(lock, 'utf8')).write, /^handed over at /);
    const other = scn.argv([], { from: '400', to: '300' }).map((x) => (x === scn.out ? path.join(scn.dir, 'other.json') : x));
    const again = await run(other, scn);
    assert.equal(again.code, 0, 'a run with another --out is another run (the words of every verdict say: read the plan over the page first)');
});

test('a lock that cannot say the write is about to go — the one thing it is for — stops the run before the write: nothing is sent, exit 2, NOT_SENT', async () => {
    const scn = scenario();
    const stand = {
        path: `${scn.out}.lock`, markWrite() { throw new Error('disk full'); }, release() { return true; },
    };
    const r = await run(scn.argv(), scn, { reserve: () => stand });
    assert.equal(r.code, 2);
    assert.deepEqual(writesOf(scn.state), []);
    assert.equal(r.report.verdict, 'NOT_SENT');
    assert.equal(r.report.businessWritesHandedOver, 0);
    assert.match(r.report.error.message, /could not say that the write is about to go/);
    assert.ok(!pathsOf(scn.state).includes(`HEAD ${TOKEN_PATH}`), 'not even the token step: the lock comes first');
});

// ---- interrupts

test('an interrupt BEFORE the write releases the lock (nothing was handed over, a run with the same --out may go on); one during or after it leaves the lock, saying the write was handed over', async () => {
    const phases = [
        ['before', (url) => new URL(url).pathname === IDENTITY_PATH, false],
        ['in flight', (url) => new URL(url).pathname === BUDGET_PATH, true],
        ['after', (url, state) => state.written && new URL(url).pathname === DETAIL_PATH, true],
    ];
    for (const [name, when, stays] of phases) {
        const scn = scenario();
        const lock = `${scn.out}.lock`;
        const signals = new EventEmitter();
        const atExit = [];
        const platform = scn.platform;
        let fired = false;
        const fetch = async (url, init) => {
            if (!fired && when(url, scn.state)) { fired = true; signals.emit('SIGTERM'); }
            return platform(url, init);
        };
        const r = await run(scn.argv(), scn, { signals, exit: () => atExit.push(fs.existsSync(lock) ? JSON.parse(fs.readFileSync(lock, 'utf8')).write : null), fetch });
        assert.equal(atExit.length, 1, name);
        if (stays) {
            assert.match(atExit[0], /^handed over at /, `${name}: the lock stands, and says the write is on its way`);
            assert.match(r.err, /The lock file \S+report\.json\.lock stays: a run with the same --out is refused until you delete it/, `${name}: and the interrupt line says so`);
        } else {
            assert.equal(atExit[0], null, `${name}: the lock is gone before the process leaves`);
            assert.match(r.err, /nothing was changed\. The lock file beside the report was removed/, `${name}: and the interrupt line says so`);
        }
    }
});

// ---- real processes: a probe killed in flight, and two probes started together

/** `promise`, or a rejection after `ms` (a child that should have gone and did not must fail the test, not hang the run). */
const within = (promise, ms, what) => Promise.race([promise, new Promise((resolve, reject) => { setTimeout(() => reject(new Error(`${what}: not gone within ${ms} ms`)), ms).unref(); })]);

/**
 * Starts the child (test/http-write-probe-child.mjs) on a scenario's files. `inFlight` resolves true when its write was handed to the network (it said so), false when it ended without (or
 * took more than 90 seconds); `closed` resolves { code, signal } when the process is gone.
 */
function startChild(scn) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-hwp-child-'));
    const env = { ...process.env, HOME: home, USERPROFILE: home, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(home, 'no-session.json') };
    const child = spawn(process.execPath, ['--import', path.join(ROOT, 'test/hermetic.mjs'), path.join(ROOT, 'test/http-write-probe-child.mjs'), scn.sessionFile, scn.baselineFile, scn.out], {
        cwd: home, env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stderr.on('data', (b) => { err += b; });
    const closed = new Promise((resolve) => { child.on('close', (code, signal) => resolve({ code, signal })); });
    const inFlight = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 90000);
        child.stdout.on('data', (b) => { out += b; if (out.includes('IN-FLIGHT')) { clearTimeout(timer); resolve(true); } });
        closed.then(() => { clearTimeout(timer); resolve(out.includes('IN-FLIGHT')); });
    });
    return { child, inFlight, closed, stderr: () => err };
}

for (const [signal, expected] of [['SIGKILL', { code: null, signal: 'SIGKILL' }], ['SIGTERM', { code: 130, signal: null }]]) {
    test(`a probe killed by ${signal} while its write is in flight leaves the lock saying the write was handed over — and a second run with the same --out is refused, asks the platform nothing, and no report exists`, async () => {
        const scn = scenario();
        const started = startChild(scn);
        try {
            assert.equal(await started.inFlight, true, `the child reached the write: ${started.stderr().slice(0, 400)}`);
            started.child.kill(signal);
            assert.deepEqual(await within(started.closed, 30000, `the child after ${signal}`), expected);
        } finally {
            started.child.kill('SIGKILL');
        }
        const lock = `${scn.out}.lock`;
        assert.equal(fs.existsSync(lock), true, 'the lock stands');
        assert.match(JSON.parse(fs.readFileSync(lock, 'utf8')).write, /^handed over at \d{4}-\d\d-\d\dT[\d:.]+Z$/);
        assert.equal(fs.existsSync(scn.out), false, 'no report exists: the lock is the only trace');
        if (signal === 'SIGTERM') {
            assert.match(started.stderr(), /\[INTERRUPTED\] http-write-probe: the write request of plan \d{19} \(daily budget\) was IN FLIGHT/);
            assert.match(started.stderr(), /The lock file \S+report\.json\.lock stays/);
            assert.doesNotMatch(started.stderr(), /\b(sessionid|csrftoken)\b/);
        }
        const second = await run(scn.argv(), scn);
        assert.equal(second.code, 2);
        assert.match(second.err, /report\.json\.lock exists/);
        assert.match(second.err, /its lock says the write was handed over at \d{4}-/);
        assert.match(second.err, new RegExp(`campaign-detail --id ${A}`));
        assert.deepEqual(scn.state.seen, [], 'the second run asked the platform nothing');
    });
}

test('two PROCESSES started together with the same arguments, the same --out included: exactly ONE of them hands a write to the network; the other is refused at the lock (exit 2) without asking anything', async () => {
    const scn = scenario();
    const a = startChild(scn);
    const b = startChild(scn);
    let flights;
    try {
        flights = await Promise.all([a.inFlight, b.inFlight]);
        const [winner, loser] = flights[0] ? [a, b] : [b, a];
        assert.deepEqual([...flights].sort(), [false, true], `exactly one write in flight (stderr a: ${a.stderr().slice(0, 300)} / b: ${b.stderr().slice(0, 300)})`);
        const gone = await within(loser.closed, 30000, 'the refused child');
        assert.equal(gone.code, 2, 'the loser was refused (exit 2)');
        assert.match(loser.stderr(), /report\.json\.lock exists/);
        assert.match(loser.stderr(), /nothing was asked of the platform/);
        winner.child.kill('SIGKILL');
        await within(winner.closed, 30000, 'the child after SIGKILL');
    } finally {
        a.child.kill('SIGKILL');
        b.child.kill('SIGKILL');
    }
    assert.match(JSON.parse(fs.readFileSync(`${scn.out}.lock`, 'utf8')).write, /^handed over at /, 'the lock of the one that went on stands');
    assert.equal(fs.existsSync(scn.out), false);
});

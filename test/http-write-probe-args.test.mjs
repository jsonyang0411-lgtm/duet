import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_SETTLE_MS, HELP, MAX_SETTLE_MS, NAME_PREFIX, VERDICTS, describeDryRun, main, parseArguments } from '../tools/http-write-probe.mjs';
import { budgetBody } from '../src/commands/qianchuan/plan-budget.mjs';
import { A, AAVID, BUDGET_PATH, SHOP, pathsOf, run, scenario } from './http-write-probe-helpers.mjs';

// tools/http-write-probe.mjs, the command line: what is asked for, what a dry run prints (and does not do), and every refusal that comes before the platform is asked anything. The platform is a fake
// fetch behind the real HTTP transport; nothing leaves the process.

const ROOT = path.resolve(import.meta.dirname, '..');
const good = ['--plan-id', A, '--from', '300', '--to', '400', '--identity-from', '/x/baseline.json'];
const error = (argv) => parseArguments(argv).error;

test('parseArguments: the required options, both spellings, and what comes back', () => {
    const a = parseArguments([...good]);
    assert.equal(a.error, undefined);
    assert.equal(a.planId, A);
    assert.deepEqual([a.from.units, a.from.text, a.to.units, a.to.text], [30000000, '300', 40000000, '400']);
    assert.deepEqual([a.go, a.out, a.settleMs, a.identityFrom], [false, null, DEFAULT_SETTLE_MS, '/x/baseline.json']);
    const b = parseArguments([`--plan-id=${A}`, '--from=300', '--to=400.5', '--identity-from=/x/b.json', '--out=/x/r.json', '--settle-ms=1500', '--go']);
    assert.deepEqual([b.go, b.out, b.settleMs, b.to.units, b.to.text], [true, '/x/r.json', 1500, 40050000, '400.5']);
    assert.equal(DEFAULT_SETTLE_MS, 3000);
    assert.equal(MAX_SETTLE_MS, 60000);
});

test('parseArguments: each of --plan-id --from --to --identity-from is required, and --out too with --go', () => {
    for (const name of ['plan-id', 'from', 'to', 'identity-from']) {
        const at = good.indexOf(`--${name}`);
        const without = good.filter((_, i) => i !== at && i !== at + 1);
        assert.equal(error(without), `--${name} is required`, name);
        assert.equal(error([...without, `--${name}=`]), `--${name} is required`, `${name} given empty`);
    }
    assert.match(error([...good, '--go']), /--out is required with --go/);
    assert.match(error([...good, '--out=']), /--out needs a file path/);
    assert.equal(error([...good, '--go', '--out', '/x/r.json']), undefined);
    assert.equal(error([...good, '--out', '/x/r.json']), undefined, 'a dry run may name the destination to have it checked');
});

test('parseArguments: unknown options, positional arguments, repeated and valueless options are refused, and no typed value is repeated in the sentence', () => {
    const secret = 'S3CR3T-9999999999';
    for (const bad of [[`--${secret}`], [`--${secret}=1`], [secret], ['-x'], ['--execute'], ['--session-file', secret], ['--transport', 'page'], ['--aavid', secret]]) {
        const e = error([...good, ...bad]);
        assert.match(e, /^(unknown option|unexpected argument)$/, JSON.stringify(bad));
        assert.doesNotMatch(e, new RegExp(secret));
    }
    assert.equal(error([...good, '--from', '300']), '--from given twice');
    assert.equal(error([...good, '--plan-id=7']), '--plan-id given twice');
    assert.equal(error([...good, '--go', '--go']), '--go given twice');
    assert.equal(error([...good, '--go=1']), '--go takes no value');
    assert.equal(error(['--plan-id']), '--plan-id needs a value');
    assert.equal(error([...good, '--settle-ms']), '--settle-ms needs a value');
    assert.throws(() => parseArguments('--go'), /takes the list/);
});

test('parseArguments: --detail-only is a flag without a value, given once; it is off by default', () => {
    assert.equal(parseArguments([...good]).detailOnly, false);
    assert.equal(parseArguments([...good, '--detail-only']).detailOnly, true);
    assert.equal(error([...good, '--detail-only=1']), '--detail-only takes no value');
    assert.equal(error([...good, '--detail-only', '--detail-only']), '--detail-only given twice');
    assert.equal(parseArguments([...good, '--detail-only', '--go', '--out', '/x/r.json']).go, true);
    assert.match(HELP, /--detail-only/);
    const dry = describeDryRun(parseArguments([...good, '--detail-only']));
    assert.match(dry.sequence[2].purpose, /NOT made \(--detail-only\)/);
    assert.match(describeDryRun(parseArguments([...good])).sequence[2].purpose, /^ONLY when step 2 answered HTTP 2xx with no body/);
});

test('parseArguments: -h and --help win over everything, wherever they stand', () => {
    for (const argv of [['--help'], ['-h'], [...good, '--help'], ['--go', '-h', '--bogus']]) assert.deepEqual(parseArguments(argv), { help: true });
});

test('parseArguments: --plan-id is one plain id — digits, no leading zero, at most 32, no list', () => {
    for (const ok of ['7', A, '9'.repeat(32)]) assert.equal(parseArguments(good.map((x) => (x === A ? ok : x))).planId, ok);
    for (const bad of ['0', '07', 'abc', '12a', '1,2', '-5', ' 7', '7 ', '9'.repeat(33), '1.5', '1e3', '０１']) {
        assert.match(error(good.map((x) => (x === A ? bad : x))), /--plan-id must be digits/, JSON.stringify(bad));
    }
});

test('parseArguments: --from and --to are amounts in yuan with at most two decimals, greater than 0; they must differ', () => {
    const withAmounts = (from, to) => parseArguments(good.map((x) => (x === '300' ? from : x === '400' ? to : x)));
    assert.equal(withAmounts('300.5', '120.25').error, undefined);
    assert.equal(withAmounts('999999999.99', '1').from.units, 99999999999000);
    for (const bad of ['0', '0.00', '-5', '+5', '300.123', '1e3', '１２', '', ' 300', '300 ', '12元', '1000000000', '0x10', '3,000']) {
        assert.ok(withAmounts(bad, '400').error, `--from ${JSON.stringify(bad)}`);
        assert.ok(withAmounts('300', bad).error, `--to ${JSON.stringify(bad)}`);
    }
    assert.match(withAmounts('300', '300').error, /same amount/);
    assert.match(withAmounts('300', '300.00').error, /same amount/, 'the same amount spelled otherwise is the same amount');
    assert.match(withAmounts('300.10', '300.1').error, /same amount/);
});

test('parseArguments: --settle-ms is a whole number of milliseconds from 0 to 60000', () => {
    const settle = (v) => parseArguments([...good, '--settle-ms', v]);
    assert.equal(settle('0').settleMs, 0);
    assert.equal(settle('60000').settleMs, 60000);
    for (const bad of ['60001', '-1', '1.5', 'abc', '', '1e3', '123456', ' 5']) assert.match(settle(bad).error ?? '', /--settle-ms is a whole number|--settle-ms needs a value/, JSON.stringify(bad));
});

test('--help prints the usage and contacts nothing; every verdict and exit code is named in it', async () => {
    const scn = scenario();
    const r = await run(['--help'], scn);
    assert.equal(r.code, 0);
    assert.equal(r.out, HELP);
    assert.deepEqual(scn.state.seen, []);
    for (const verdict of VERDICTS) assert.ok(HELP.includes(verdict), verdict);
    for (const code of ['0', '1', '2', '76', '77', '79', '130']) assert.match(HELP, new RegExp(`\\b${code}\\b`));
    assert.ok(HELP.includes(NAME_PREFIX));
    assert.match(HELP, /exit 1 does not mean you may run it again/, 'NOT_SENT and OUTCOME_UNKNOWN share exit 1: the verdict line tells which');
    assert.match(HELP, /<file>\.lock/, 'the lock beside the report is named');
    assert.match(HELP, /refused while that lock stands/);
    assert.match(HELP, /answered HTTP 200 and issued no token/, 'what 千川 did at the token step on 2026-09-29 is stated');
    assert.match(HELP, /a bare HTTP error status/, 'REFUSED by a bare status is said not to show the cause');
    assert.equal(r.report, null);
});

test('a bad command line is a usage error: the usage line, exit 2, nothing contacted', async () => {
    const scn = scenario();
    const r = await run(['--plan-id', A], scn);
    assert.equal(r.code, 2);
    assert.match(r.err, /--from is required/);
    assert.match(r.err, /^usage: node tools\/http-write-probe.mjs/m);
    assert.deepEqual(scn.state.seen, []);
});

test('without --go it is a dry run: it prints what would be sent (the body, the guards, the order) and contacts nothing, reads no session, writes no file', async () => {
    const scn = scenario({ session: false });
    const r = await run(scn.argv([], { go: false }), scn);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(scn.state.seen, [], 'the platform was not asked anything');
    assert.equal(r.report, null, 'and no report was written');
    assert.equal(fs.existsSync(scn.out), false);
    const d = JSON.parse(r.out);
    assert.match(d.mode, /^DRY RUN: nothing was contacted/);
    assert.deepEqual(d.write.body, budgetBody([{ id: A, units: 40000000 }]));
    assert.equal(d.write.path, BUDGET_PATH);
    assert.equal(d.write.method, 'POST');
    assert.deepEqual(d.write.body.UpdateBudgetInfos[0], { ID: A, AdId: A, Value: 40000000, AdBudget: 40000000, DeliveryExtra: null });
    assert.equal(d.write.body.ForceAsync, false);
    assert.deepEqual(d.plan, { id: A, fromYuan: '300', toYuan: '400', mustStartWith: NAME_PREFIX, mustReadSwitch: 'off', mustReadBudget: '300' });
    assert.deepEqual(d.sequence.map((s) => s.step), [1, 2, '2b', 3, 4, 5]);
    assert.match(d.sequence[3].request, /^HEAD \/getSecsdkCsrfToken/);
    assert.match(d.sequence[4].request, /^POST \/ad\/api\/data\/v1\/creation\/batch_update_budget/);
    assert.ok(d.write.notSent.some((x) => /a_bogus, verifyFp, fp/.test(x)));
    assert.ok(d.write.notSent.some((x) => /X-CSRFToken/.test(x)));
    assert.equal(d.pageRulesAdvice.control.minYuan, 300);
    assert.equal(d.pageRulesAdvice.nobid.minYuan, 30);
    assert.ok(d.guards.includes(`plan name starts with ${NAME_PREFIX}`));
    assert.ok(d.guards.includes('the report destination is free: no report file and no lock file beside it'));
    assert.match(d.sequence[3].purpose, /answered HTTP 200 and issued no token on 2026-09-29/);
    assert.ok(d.write.headersAddedByTheTransport.includes('x-secsdk-csrf-token (only when the token step issues one: 千川 issued none on 2026-09-29)'));
    assert.match(d.write.headersSetByTheRequest.at(-1), /computed when the request is built, before the token step and the pacing/);
    assert.doesNotMatch(JSON.stringify(d), /computed when it is sent/);
    assert.equal(fs.readdirSync(scn.dir).includes('report.json.lock'), false, 'a dry run makes no lock');
    // not one id of the baseline file, and none of the session, is in what it prints
    assert.doesNotMatch(r.out + r.err, new RegExp(`${SHOP}|${AAVID}`));
});

test('describeDryRun is the same thing without the files: the order of the requests and the one write', () => {
    const d = describeDryRun(parseArguments([...good, '--settle-ms', '2500']));
    assert.equal(d.sequence.length, 6);
    assert.match(d.sequence[5].purpose, /after 2500 ms/);
    assert.deepEqual(d.write.query, { aavid: "<the session's account>", gfversion: "<the session's front-end version>" });
});

test('a dry run checks the baseline file and the destination it was given — and says nothing else is checked', async () => {
    const scn = scenario();
    fs.chmodSync(scn.baselineFile, 0o644);
    const loose = await run(scn.argv([], { go: false }), scn);
    assert.equal(loose.code, 2);
    assert.match(loose.err, /baseline file must not be accessible by group or others/);
    assert.deepEqual(scn.state.seen, []);
    fs.chmodSync(scn.baselineFile, 0o600);
    fs.writeFileSync(scn.out, 'an earlier report');
    const exists = await run(scn.argv([], { go: false }), scn);
    assert.equal(exists.code, 2);
    assert.match(exists.err, /already exists/);
    assert.equal(fs.readFileSync(scn.out, 'utf8'), 'an earlier report', 'never overwritten');
    fs.rmSync(scn.out);
    const ok = await run(scn.argv([], { go: false }), scn);
    assert.equal(ok.code, 0);
    assert.match(JSON.parse(ok.out).notChecked[0], /^the baseline file, and the report destination with the lock beside it when --out is given, are checked; the session file and everything on the platform are not$/);
});

test('a dry run refuses a report destination whose lock file stands, and says why — it is the same refusal a --go run would meet', async () => {
    const scn = scenario();
    fs.writeFileSync(`${scn.out}.lock`, '{}', { mode: 0o600 });
    const r = await run(scn.argv([], { go: false }), scn);
    assert.equal(r.code, 2);
    assert.match(r.err, /report\.json\.lock exists/);
    assert.equal(r.out, '', 'no dry-run description is printed for a destination that would be refused');
    assert.deepEqual(scn.state.seen, []);
    assert.equal(fs.readFileSync(`${scn.out}.lock`, 'utf8'), '{}', 'the lock is not touched');
    // whatever stands at that name is a refusal, as it is for a --go run (O_EXCL fails on a link too): also a link that leads nowhere
    const dangling = scenario();
    fs.symlinkSync(path.join(dangling.dir, 'nowhere'), `${dangling.out}.lock`);
    const d = await run(dangling.argv([], { go: false }), dangling);
    assert.equal(d.code, 2);
    assert.match(d.err, /report\.json\.lock exists/);
    assert.equal(d.out, '');
});

test('--go refuses before anything is read or asked when the baseline file cannot be used: every problem exits 2 with a sentence that names no value', async () => {
    const cases = [
        ['missing', (scn) => fs.rmSync(scn.baselineFile), /could not be read/],
        ['loose mode', (scn) => fs.chmodSync(scn.baselineFile, 0o640), /must not be accessible by group or others/],
        ['not JSON', (scn) => fs.writeFileSync(scn.baselineFile, `{"shopId": ${SHOP}`, { mode: 0o600 }), /not JSON/],
        ['no aavid', (scn) => fs.writeFileSync(scn.baselineFile, JSON.stringify({ shopId: SHOP }), { mode: 0o600 }), /field aavid is missing/],
        ['no shop', (scn) => fs.writeFileSync(scn.baselineFile, JSON.stringify({ aavid: AAVID }), { mode: 0o600 }), /field shopId is missing/],
        ['an id that is not digits', (scn) => fs.writeFileSync(scn.baselineFile, JSON.stringify({ shopId: 'abc', aavid: AAVID }), { mode: 0o600 }), /shopId is not a usable identifier/],
        ['a symbolic link', (scn) => { const real = `${scn.baselineFile}.real`; fs.renameSync(scn.baselineFile, real); fs.symlinkSync(real, scn.baselineFile); }, /symbolic link/],
    ];
    for (const [what, damage, pattern] of cases) {
        const scn = scenario();
        damage(scn);
        const r = await run(scn.argv(), scn);
        assert.equal(r.code, 2, what);
        assert.match(r.err, pattern, what);
        assert.doesNotMatch(r.err + r.out, new RegExp(`${SHOP}|${AAVID}`), what);
        assert.deepEqual(scn.state.seen, [], `${what}: the platform was not asked anything`);
        assert.equal(fs.existsSync(scn.out), false, `${what}: no report`);
    }
});

test('--go refuses a baseline file inside a git working tree — values of an identity do not live in a repository', async () => {
    const scn = scenario();
    const tree = path.join(scn.dir, 'repo');
    fs.mkdirSync(path.join(tree, '.git'), { recursive: true });
    const inside = path.join(tree, 'baseline.json');
    fs.copyFileSync(scn.baselineFile, inside);
    fs.chmodSync(inside, 0o600);
    const argv = scn.argv().map((x) => (x === scn.baselineFile ? inside : x));
    const r = await run(argv, scn);
    assert.equal(r.code, 2);
    assert.match(r.err, /inside a git working tree/);
    assert.deepEqual(scn.state.seen, []);
});

test('--go refuses a report destination that cannot be used — it exists, its directory is missing, it is a directory, it is inside a git working tree — before anything is asked', async () => {
    const scn = scenario();
    const tree = path.join(scn.dir, 'repo');
    fs.mkdirSync(path.join(tree, '.git'), { recursive: true });
    fs.writeFileSync(scn.out, 'an earlier report');
    for (const [what, destination, pattern] of [
        ['exists', scn.out, /already exists/],
        ['no directory', path.join(scn.dir, 'nowhere', 'r.json'), /directory .* does not exist/],
        ['a directory', scn.dir, /already exists|is a directory|not a regular file/],
        ['inside a git tree', path.join(tree, 'r.json'), /inside a git working tree/],
    ]) {
        const argv = scn.argv().map((x) => (x === scn.out ? destination : x));
        const r = await run(argv, scn);
        assert.equal(r.code, 2, what);
        assert.match(r.err, pattern, what);
        assert.deepEqual(scn.state.seen, [], `${what}: the platform was not asked anything`);
    }
    assert.equal(fs.readFileSync(scn.out, 'utf8'), 'an earlier report', 'the earlier report was never touched');
});

test('under the test runner --go needs an injected platform AND a scratch session file: the real ones are not reached from a test', async () => {
    assert.notEqual(process.env.NODE_TEST_CONTEXT, undefined, 'these tests run under the test runner');
    const scn = scenario();
    const out = [];
    const err = [];
    const io = { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) } };
    // no platform handed over
    const bare = await main(scn.argv(), { ...io, env: scn.env });
    assert.equal(bare, 2);
    assert.match(err.join(''), /needs an injected fetch or makeTransport/);
    // a platform, but no session file named
    err.length = 0;
    const noSession = await main(scn.argv(), { ...io, env: { DY_HTTP_MIN_INTERVAL_MS: '0' }, fetch: scn.platform });
    assert.equal(noSession, 2);
    assert.match(err.join(''), /needs deps\.env\.DY_SESSION_FILE/);
    err.length = 0;
    const emptyName = await main(scn.argv(), { ...io, env: { DY_SESSION_FILE: '' }, fetch: scn.platform });
    assert.equal(emptyName, 2);
    assert.deepEqual(scn.state.seen, [], 'neither reached the platform');
    assert.equal(fs.existsSync(scn.out), false);
});

test('under the test runner a session file INSIDE the real ~/.douyin-engineering is refused even with a stand-in platform — before anything is read or asked', async () => {
    const scn = scenario();
    const refuse = async (file, why) => {
        const r = await run(scn.argv(), scn, { env: { ...scn.env, DY_SESSION_FILE: file } });
        assert.equal(r.code, 2, why);
        assert.match(r.err, /inside the real session directory/, why);
        assert.deepEqual(scn.state.seen, [], `${why}: nothing was asked`);
        assert.equal(fs.existsSync(scn.out), false, `${why}: no report, no lock`);
        assert.equal(fs.existsSync(`${scn.out}.lock`), false, `${why}: no lock`);
    };
    // the home of the user as the system records it (not the HOME of this run): a file there is never read from a test, whether or not it exists
    const passwdHome = os.userInfo().homedir;
    await refuse(path.join(passwdHome, '.douyin-engineering', 'session.json'), 'the default file');
    await refuse(path.join(passwdHome, '.douyin-engineering', 'other', 'session.json'), 'a file below it');
    await refuse(path.join(passwdHome, '.douyin-engineering', 'x', '..', 'session.json'), 'spelled with ..');
    // the HOME of this run, a directory made for the test, also reached through a link
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-hwp-home-'));
    const was = process.env.HOME;
    try {
        process.env.HOME = home;
        fs.mkdirSync(path.join(home, '.douyin-engineering'));
        await refuse(path.join(home, '.douyin-engineering', 'session.json'), 'the HOME of the run');
        fs.symlinkSync(path.join(home, '.douyin-engineering'), path.join(scn.dir, 'link'));
        await refuse(path.join(scn.dir, 'link', 'session.json'), 'through a symbolic link');
        const fine = await run(scn.argv(), scn);
        assert.equal(fine.code, 0, 'a scratch session file elsewhere is the normal case');
    } finally {
        if (was === undefined) delete process.env.HOME; else process.env.HOME = was;
    }
});

test('the command line itself: --help, a bad command line, and --go under the test runner without an injected platform (exit 2, nothing asked, nothing written)', () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-hwp-cli-'));
    try {
        const env = { ...process.env, HOME: scratch, USERPROFILE: scratch, DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_SESSION_FILE: path.join(scratch, 'no-session.json') };
        const cli = (args, extraEnv = {}) => spawnSync(process.execPath, ['--import', path.join(ROOT, 'test/hermetic.mjs'), path.join(ROOT, 'tools/http-write-probe.mjs'), ...args], {
            cwd: scratch, encoding: 'utf8', env: { ...env, ...extraEnv }, timeout: 60000,
        });
        const help = cli(['--help']);
        assert.equal(help.status, 0, help.stderr);
        assert.equal(help.stdout, HELP);
        const bad = cli(['--bogus']);
        assert.equal(bad.status, 2);
        assert.match(bad.stderr, /unknown option/);
        const baseline = path.join(scratch, 'baseline.json');
        fs.writeFileSync(baseline, JSON.stringify({ shopId: SHOP, aavid: AAVID }), { mode: 0o600 });
        const out = path.join(scratch, 'report.json');
        const go = ['--plan-id', A, '--from', '300', '--to', '400', '--identity-from', baseline, '--out', out, '--go'];
        // this process runs under the test runner, so the child inherits NODE_TEST_CONTEXT: --go without an injected platform is refused
        const underRunner = cli(go, { NODE_TEST_CONTEXT: 'child-v8' });
        assert.equal(underRunner.status, 2, underRunner.stderr);
        assert.match(underRunner.stderr, /under the test runner needs an injected fetch/);
        assert.equal(fs.existsSync(out), false);
        // and WITHOUT the runner's variable the missing session file still stops it before any request (the hermetic preload would stop a connection anyway)
        const env2 = { ...env };
        delete env2.NODE_TEST_CONTEXT;
        const noSession = spawnSync(process.execPath, ['--import', path.join(ROOT, 'test/hermetic.mjs'), path.join(ROOT, 'tools/http-write-probe.mjs'), ...go], { cwd: scratch, encoding: 'utf8', env: env2, timeout: 60000 });
        assert.equal(noSession.status, 2, noSession.stdout + noSession.stderr);
        assert.match(noSession.stdout + noSession.stderr, /NO_SESSION_FILE|no session file/);
        assert.equal(fs.existsSync(out), false, 'nothing was asked of the platform, so there is no report');
        assert.doesNotMatch(noSession.stdout + noSession.stderr, new RegExp(`${SHOP}|${AAVID}`));
        assert.match(noSession.stdout, /report: none \(nothing was asked of the platform\)/);
    } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
    }
});

test('the dry run of a scenario with a platform handed over still asks it nothing (the order of the paths is empty)', async () => {
    const scn = scenario();
    const r = await run(scn.argv([], { go: false }), scn);
    assert.equal(r.code, 0);
    assert.deepEqual(pathsOf(scn.state), []);
});

test('every bad command line, however it is bad, is a usage error: exit 2, the platform not asked, no report written', async () => {
    const base = scenario().argv();
    const without = (name, withValue = true) => { const i = base.indexOf(name); return base.filter((_, j) => j !== i && !(withValue && j === i + 1)); };
    const swap = (name, value) => base.map((x, i) => (base[i - 1] === name ? value : x));
    const cases = [
        ['no plan id', without('--plan-id')], ['no --from', without('--from')], ['no --to', without('--to')], ['no baseline', without('--identity-from')], ['--go without --out', without('--out')],
        ['a bad plan id', swap('--plan-id', '0123')], ['a bad amount', swap('--to', '12.345')], ['the same amount', swap('--to', '300')], ['a bad wait', swap('--settle-ms', '99999')],
        ['an unknown option', [...base, '--transport', 'page']], ['an option twice', [...base, '--go']], ['a positional argument', [...base, 'now']],
    ];
    for (const [what, argv] of cases) {
        const scn = scenario();
        const r = await run(argv, scn);
        assert.equal(r.code, 2, what);
        assert.deepEqual(scn.state.seen, [], `${what}: the platform was not asked anything`);
        assert.equal(fs.existsSync(scn.out), false, `${what}: no report`);
    }
});

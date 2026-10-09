#!/usr/bin/env node
// tools/http-write-probe-mutants.mjs — hand-written mutants of tools/http-write-probe.mjs, run with the runner of tools/w0-tools-mutants.mjs (it is imported, not copied).
//
//   node tools/http-write-probe-mutants.mjs                       run every mutant (3 at a time)
//   node tools/http-write-probe-mutants.mjs --only P01,P14        some of them
//   node tools/http-write-probe-mutants.mjs --list                the table, nothing is run
//   node tools/http-write-probe-mutants.mjs --check               only look that every `find` occurs exactly once in the file (seconds; nothing is run)
//
// A mutant changes ONE exact piece of the probe (`find` occurs exactly once, else the mutant is BAD and nothing is run) in a scratch copy of this working tree, and the five test files of the probe run
// against it with the hermetic loader (no Chrome, no session, no platform): a failing run is a KILL. A mutant that survives must carry `explained` — why no test can see the change (a second layer
// that holds, or an equivalent change) — and an explained mutant that gets killed is reported as stale. Run it under `nice -n 15`.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { main } from './w0-tools-mutants.mjs';

const FILE = 'tools/http-write-probe.mjs';
export const TESTS = Object.freeze([
    'test/http-write-probe-args.test.mjs', 'test/http-write-probe-guards.test.mjs', 'test/http-write-probe-verdicts.test.mjs', 'test/http-write-probe-units.test.mjs', 'test/http-write-probe-lock.test.mjs',
]);
/** [id, what the change does, find, replace, explained?] */
const M = (id, what, find, replace, explained) => ({ id, file: FILE, tests: [...TESTS], what, find, replace, explained });

export const MUTANTS = [
    // ---- the command line
    M('P01', 'the same amount, spelled twice, may be both --from and --to', `    if (from.units === to.units) return { error: '--from and --to are the same amount: that would be no change at all' };\n`, ``),
    M('P02', 'a plan id may have a leading zero', `const PLAN_ID = /^[1-9]\\d{0,31}$/;`, `const PLAN_ID = /^\\d{1,32}$/;`),
    M('P03', '--out is not required with --go', `    if (flags.go && (opts.out === undefined || opts.out === '')) return { error: '--out is required with --go: the report is what a probe is for' };\n`, ``),
    M('P04', 'the wait may be longer than a minute', `|| Number(opts['settle-ms']) > MAX_SETTLE_MS) return`, `|| false) return`),
    M('P05', 'without --go it goes', `    if (!args.go) {`, `    if (false) {`),
    M('P06', 'the default wait is two seconds', `export const DEFAULT_SETTLE_MS = 3000;`, `export const DEFAULT_SETTLE_MS = 2000;`),
    // ---- before anything is asked
    M('P07', 'the test runner does not stop a run without an injected platform', `    if (process.env.NODE_TEST_CONTEXT !== undefined) {`, `    if (false) {`),
    M('P08', 'the test runner does not ask for a scratch session file', `if (typeof deps.makeTransport !== 'function' && (typeof deps.env?.DY_SESSION_FILE !== 'string' || deps.env.DY_SESSION_FILE === '')) {`, `if (false) {`),
    M('P09', 'the report destination is not checked before the run', `try { destination = checkDestination(`, `try { destination = ((f) => ({ path: f }))(`),
    M('P10', 'the aavid expectation is the shop id', `'expect-aavid': baseline.aavid }, ctx);`, `'expect-aavid': baseline.shopId }, ctx);`),
    M('P11', 'the shop expectation is the aavid', `'expect-shop-id': baseline.shopId, 'expect-aavid'`, `'expect-shop-id': baseline.aavid, 'expect-aavid'`),
    M('P12', 'the page transport is asked for', `{ transport: 'http', 'expect-shop-id'`, `{ transport: 'page', 'expect-shop-id'`),
    M('P13', 'the front-end version is not required', `&& Boolean(account.gfversion), 'account-and-version',`, `, 'account-and-version',`),
    M('P14', 'the transport is not checked to be the HTTP one', `refuseUnless(transport.kind === 'http', 'transport-is-http',`, `refuseUnless(true, 'transport-is-http',`),
    M('P15', 'the identity check is not required to be a MATCH', `refuseUnless(check?.verdict === 'MATCH' && !check.caveat && check.checked?.includes('shopId') && check.checked?.includes('advertiserId'), 'identity-match',`, `refuseUnless(true, 'identity-match',`,
        'makeTransport runs the identity precheck for the two expectations this tool always gives and throws unless it says MATCH for both, so no transport reaches this line without one; the guard repeats it for the report'),
    M('P16', 'the account of the request need not be the one the identity check asked about', `Boolean(account.aavid) && account.aavid === askedAavid && Boolean(account.gfversion)`, `Boolean(account.aavid) && Boolean(account.gfversion)`,
        'the account of the request and the one the identity check asked about both come from the same qianchuanContext(session) call: they cannot differ'),
    // ---- the plan guards
    M('P17', 'any name is a test plan', `    const named = typeof state.name === 'string' && state.name.startsWith(NAME_PREFIX);`, `    const named = true;`),
    M('P18', 'the prefix may stand anywhere in the name', `    const named = typeof state.name === 'string' && state.name.startsWith(NAME_PREFIX);`, `    const named = typeof state.name === 'string' && state.name.includes(NAME_PREFIX);`),
    M('P19', 'the switch must read ON', `g('switch-off', state.switch === 'off', state.switch === 'off' ?`, `g('switch-off', state.switch !== 'off', state.switch === 'off' ?`),
    M('P20', 'the plan need not read the --from budget', `g('budget-is-from', units !== null && BigInt(units) === BigInt(fromUnits),`, `g('budget-is-from', units !== null,`),
    M('P21', 'the budget need not be a daily budget of a plan that is not deleted', `g('daily-budget', block.length === 0,`, `g('daily-budget', true,`),
    M('P22', 'the platform\'s lock on the budget edit is not honoured', `g('budget-edit-unlocked', lock === null,`, `g('budget-edit-unlocked', true,`),
    M('P23', 'the state of another plan is accepted', `g('plan-exists', String(state.id) === planId,`, `g('plan-exists', true,`),
    // ---- reading the plan: the detail, and the list only for the empty form
    M('P24', 'any failure of the detail falls back to the list', `if (!(error instanceof DyError) || stopOf(error) !== null || !isEmptyAnswer(raw)) {`, `if (!(error instanceof DyError) || stopOf(error) !== null) {`),
    M('P25', 'a wall that came with an empty answer falls back to the list', `|| stopOf(error) !== null || !isEmptyAnswer(raw)`, `|| !isEmptyAnswer(raw)`),
    M('P26', 'only HTTP 200 is the empty form', `r.status >= 200 && r.status < 300 && r.bytes === 0`, `r.status === 200 && r.bytes === 0`),
    M('P27', 'a short body is as good as none', `r.status < 300 && r.bytes === 0 &&`, `r.status < 300 && r.bytes <= 8 &&`),
    M('P28', 'the list is searched in one view only', `for (const view of Object.keys(VIEWS)) {`, `for (const view of Object.keys(VIEWS).slice(0, 1)) {`),
    M('P29', 'the read after asks another page of the list', `const answer = await listPage(sender, account, pre.where, pre.today);`, `const answer = await listPage(sender, account, { view: 'product', bid: 'custom', page: 1 }, pre.today);`),
    M('P30', 'the list is asked for another day than today', `const today = beijingDate(0, now());`, `const today = beijingDate(1, now());`),
    // ---- the request is checked against plan-budget's
    M('P31', 'ForceAsync is not checked', `            if (body.ForceAsync !== false) problems.push('ForceAsync is not false');\n`, ``),
    M('P32', 'the signature is not checked against the body that will be sent', `        problems.push('qc-auth does not sign the body text and the path that will be sent');`, `        void 0;`),
    M('P33', 'the names of the headers are not checked', `if (JSON.stringify(names) !== JSON.stringify(['Content-Type', 'qc-date', 'qc-key', 'qc-auth'])) problems.push(`, `if (false) problems.push(`),
    M('P34', 'the accounts the request names are not checked', `if (accounts.problem !== null || accounts.accounts.length === 0 || accounts.accounts.some((a) => a !== askedAavid)) problems.push(`, `if (false) problems.push(`),
    M('P35', 'the path is not checked', `if (url.pathname !== BUDGET_PATH) problems.push(`, `if (false) problems.push(`),
    M('P36', 'the origin is not checked', `if (url.origin !== SITES.qianchuan.origin) problems.push(`, `if (false) problems.push(`),
    M('P37', 'the page\'s element is not matched exactly', `AdBudget: toUnits, DeliveryExtra: null };`, `AdBudget: toUnits, DeliveryExtra: undefined };`),
    M('P38', 'the request is signed with the real clock, not the injected one', `budgetBody([{ id: args.planId, units: args.to.units }])), { now: now() });`, `budgetBody([{ id: args.planId, units: args.to.units }])), {});`),
    // ---- the sender
    M('P39', 'a second write is allowed', `if (state.writes >= 1) throw new DyError('PROBE_SECOND_WRITE'`, `if (state.writes >= 2) throw new DyError('PROBE_SECOND_WRITE'`),
    M('P40', 'any request is allowed', `if (!ALLOWED.has(key)) throw new DyError(`, `if (false) throw new DyError(`),
    M('P41', 'a halted sender sends', `if (state.halted !== null) throw new DyError(`, `if (false) throw new DyError(`),
    M('P42', 'a sender cannot be halted', `halt(reason) { state.halted ??= String(reason); },`, `halt() {},`),
    // ---- the write and what is made of its answer
    M('P43', 'only an accepted write is read after', `if (judged.stop === null && judged.kind !== 'NOT_SENT') {`, `if (judged.stop === null && judged.kind === 'ACCEPTED') {`),
    M('P44', 'a read after is made even after a stop', `if (judged.stop === null && judged.kind !== 'NOT_SENT') {`, `if (judged.kind !== 'NOT_SENT') {`),
    M('P45', 'the wait before the read after is skipped', `            if (args.settleMs > 0) await sleep(args.settleMs);\n`, ``),
    M('P46', 'the requested budget reads as "not applied"', `if (BigInt(after.units) === BigInt(toUnits)) return 'applied';`, `if (BigInt(after.units) === BigInt(toUnits)) return 'not-applied';`),
    M('P47', 'a wall is called a refusal', `case 'WALL': return { verdict: 'WALL', explanation`, `case 'WALL': return { verdict: 'REFUSED', explanation`),
    M('P48', 'a wall exits 1', `    if (stop === 'wall') return EXIT.RISK;\n    if (stop === 'login') return EXIT.AUTH;`, `    if (stop === 'wall') return EXIT.FAILURE;\n    if (stop === 'login') return EXIT.AUTH;`),
    M('P49', 'an empty 200 is not recognised', `        if (isEmptyAnswer({ sent: result.sent,`, `        if (false && isEmptyAnswer({ sent: result.sent,`),
    M('P50', 'an error status is no refusal', `if (result.status >= 400 && result.status < 500 && !result.incomplete && !result.redirect) {`, `if (false) {`),
    M('P51', 'a failed result row is no refusal', `    if (shape.flagFalse > 0) {`, `    if (false) {`),
    M('P52', 'a request thrown after the hand-over is "not sent"', `        if (!handedToFetch) return { kind: 'NOT_SENT', stage: 'transport'`, `        if (true) return { kind: 'NOT_SENT', stage: 'transport'`),
    // ---- what must not be printed
    M('P53', 'the cookie values are not scrubbed', `        for (const cookie of transport.entry?.cookies ?? []) scrub.add(cookie.value);\n`, ``),
    M('P54', 'the anti-forgery token is not scrubbed', `        for (const token of transport.csrf?.values?.() ?? []) scrub.add(token);\n`, ``),
    M('P55', 'the ids of the baseline file are not scrubbed', `const scrub = makeScrubber([baseline.shopId, baseline.aavid]);`, `const scrub = makeScrubber([]);`),
    M('P56', 'a long number of the platform\'s words is not masked', `safeText(scrub(String(text ?? '')), [planId]).replace(`, `scrub(String(text ?? '')).replace(`),
    M('P57', 'a report is written when nothing was asked of the platform', `if (log.length > 0 || (transport?.requests ?? 0) > 0) {`, `if (true) {`),
    M('P62', 'the platform\'s words are not cut', `const cut = said.length > MAX_WORDS ?`, `const cut = false ?`),
    M('P63', 'control characters of the platform\'s words are printed', `.replace(/[\\p{Cc}\\p{Cf}]+/gu, ' ').trim();`, `.trim();`),
    M('P73', 'the list is read even when --detail-only was asked', `        if (!listFallback) throw error; // --detail-only: campaign-detail's request or nothing\n`, ``),
    M('P74', '--detail-only is ignored by the run', `{ listFallback: !args.detailOnly }`, `{ listFallback: true }`),
    // ---- the plan table's row as a state
    M('P64', 'a row that reads deleted is not deleted', `        deleted: row.adDeliveryType === DELIVERY_DELETED,\n        budgetEditable`, `        deleted: false,\n        budgetEditable`),
    M('P65', 'a budget of a row need not be a string of digits', `budget: typeof row.budget === 'string' && /^\\d+$/.test(row.budget) ? BigInt(row.budget).toString() : null,`, `budget: row.budget ?? null,`),
    M('P66', 'the lock of a row is never read', `budgetEditable: typeof op?.editable === 'boolean' ? op.editable : null,`, `budgetEditable: null,`),
    M('P67', 'the platform\'s words about a lock of a row are not masked', `safeText(op.msg, [String(row.id)])`, `op.msg`),
    M('P68', 'the answer of ANOTHER plan\'s success counts as this plan\'s', `flagOther === 0 && acknowledgesPlan && isAsync !== true`, `flagOther === 0 && isAsync !== true`,
        'parseOperationAnswer already reports a row for a plan that was not asked about as an anomaly (and a sole row without an id as this plan\'s), and the shape needs no anomaly: with exactly one flagged-true row, acknowledgesPlan is implied; it is kept as a fact of the report'),
    M('P69', 'an asynchronous answer has the page\'s success shape', `&& acknowledgesPlan && isAsync !== true &&`, `&& acknowledgesPlan &&`),
    // ---- the way out
    M('P70', 'a guard that refused exits like any other NOT_SENT', `    if (Number.isInteger(errorExit)) return errorExit;\n`, ``),
    M('P71', 'the way back restores the wrong direction', `--from \${from} --to \${fromText} --execute`, `--from \${fromText} --to \${from} --execute`),
    M('P72', 'the anti-forgery token is never seen in an answer', `entry.tokenHeader = response.headers?.has?.('x-ware-csrf-token') === true;`, `entry.tokenHeader = false;`),
    // ---- the interrupt line
    M('P58', 'the signal listeners stay', `        for (const s of INTERRUPTS) signals.off(s, onSignal);\n`, ``),
    M('P59', 'the write in flight is never announced as such', `        phase = 'inFlight';\n`, ``),
    M('P60', 'the answered write is never announced as such', `        phase = 'after';\n`, ``),
    M('P61', 'an interrupt does not end the run', `        (deps.exit ?? process.exit)(130);\n`, ``),
    // ---- secrets the platform quotes back before the write: the recorder hands every secret over as it leaves
    M('P75', 'the recorder hands no secret to the scrubber', `        for (const secret of secretsOf(init.headers)) onSecret(secret);\n`, ``),
    M('P76', 'the recorder of the run is given no scrubber', `fetch: recordingFetch(deps.fetch ?? globalThis.fetch, log, scrub.add),`, `fetch: recordingFetch(deps.fetch ?? globalThis.fetch, log),`),
    M('P77', 'the anti-forgery token is not among the secrets of a request', `    if (typeof token === 'string' && token !== '') found.push(token);\n`, ``),
    M('P78', 'only the first cookie of a request is a secret', `    for (const pair of String(sent.cookie ?? '').split(';')) {`, `    for (const pair of String(sent.cookie ?? '').split(';').slice(0, 1)) {`),
    M('P79', 'the names of the cookies are taken for the secrets, not their values', `const value = at < 0 ? '' : trimmed.slice(at + 1).trim();`, `const value = at < 0 ? '' : trimmed.slice(0, at).trim();`),
    M('P80', 'the names of the headers of a request are read as they are spelled', `const sent = Object.fromEntries(entries.map(([k, v]) => [String(k).toLowerCase(), v]));`, `const sent = Object.fromEntries(entries.map(([k, v]) => [String(k), v]));`),
    M('P81', 'the headers of a request given as a Headers object are not read', `const entries = headers instanceof Headers ? [...headers] : Array.isArray(headers) ? headers : Object.entries(headers ?? {});`, `const entries = Array.isArray(headers) ? headers : Object.entries(headers ?? {});`),
    M('P82', 'the secrets are handed over later, not before the call goes on', `        for (const secret of secretsOf(init.headers)) onSecret(secret);\n`, `        for (const secret of secretsOf(init.headers)) setTimeout(() => onSecret(secret), 0);\n`),
    M('P83', 'the final scrub of the whole report is not made', `    const tree = scrub.deep(report);`, `    const tree = report;`),
    M('P84', 'the words of a failed result row are kept as the platform wrote them', `const cleaned = shape.failureWords.map((w) => (w.trim() === '' ? '' : words(w)));`, `const cleaned = shape.failureWords;`),
    // ---- ONE write per report destination: the lock
    M('P85', 'the report destination is not reserved', `try { reservation = (deps.reserve ?? reserveReport)(destination.path, { planId: args.planId, now }); } catch (error) { return`,
        `try { reservation = { path: lockPathOf(destination.path), markWrite() {}, release() { return true; } }; } catch (error) { return`),
    M('P86', 'a refused reservation does not stop the run', `catch (error) { return io.usage(String(error?.message ?? error).replace(/^\\[[A-Z_]+\\] /, '')); }\n\n    // an interrupt says what was in flight`,
        `catch (error) { reservation = { path: lockPathOf(destination.path), markWrite() {}, release() { return false; } }; }\n\n    // an interrupt says what was in flight`),
    M('P87', 'the lock is made without O_EXCL: a second run truncates it and goes on', `fd = fs.openSync(file, 'wx', 0o600);`, `fd = fs.openSync(file, 'w', 0o600);`),
    M('P88', 'the lock says from the start that the write was handed over', `        put(NOT_YET);\n    } catch (error) {`, `        put(\`handed over at \${startedAt}\`);\n    } catch (error) {`),
    M('P89', 'the lock does not say the write is about to go', `            reservation.markWrite();\n`, `            void 0;\n`),
    M('P90', 'a lock that cannot say the write is about to go does not stop the write', `            throw new DyError('PROBE_LOCK', 'the lock beside the report could not say that the write is about to go: the write was not sent', { exitCode: EXIT.USAGE });`, `            void 0;`),
    M('P91', 'the lock is not removed once the report is published', `    if (view.reportFile !== null || view.reportNote !== null) {\n        reservation.release();\n    } else {`, `    if (view.reportFile !== null || view.reportNote !== null) {\n        void 0;\n    } else {`),
    M('P92', 'the lock is removed also when no report file was written', `    if (view.reportFile !== null || view.reportNote !== null) {\n        reservation.release();`, `    if (true) {\n        reservation.release();`),
    M('P93', 'an interrupt before the write leaves the lock', `        if (phase === 'before') reservation.release();\n`, ``),
    M('P94', 'an interrupt at any time removes the lock', `        if (phase === 'before') reservation.release();\n`, `        reservation.release();\n`),
    M('P95', 'release removes whatever stands at the lock\'s name', `if (there === undefined || there.ino !== mine.ino || there.dev !== mine.dev) return false;`, `if (there === undefined) return false;`),
    M('P96', 'a released lock can still say a write is about to go', `            if (released) throw new DyError('PROBE_LOCK', 'the lock was released: it cannot say that the write is about to go', { exitCode: EXIT.USAGE });\n`, ``),
    M('P97', 'the state of a lock is repeated as the file has it', `write: typeof info.write === 'string' && WRITE_STATE_FORM.test(info.write) ? info.write : null,`, `write: typeof info.write === 'string' ? info.write : null,`),
    M('P98', 'a lock of any size is read', `if (!st.isFile() || st.size > LOCK_MAX_BYTES) return none;`, `if (!st.isFile()) return none;`),
    M('P99', 'a dry run does not look for a lock', `assertNoLock(checkDestination(args.out, { option: '--out', ...(deps.toolRoot ? { toolRoot: deps.toolRoot } : {}) }).path, args.planId);`, `checkDestination(args.out, { option: '--out', ...(deps.toolRoot ? { toolRoot: deps.toolRoot } : {}) });`),
    M('P100', 'a dry run takes a link at the lock\'s name that leads nowhere for no lock', `if (fs.lstatSync(lockPathOf(reportPath), { throwIfNoEntry: false }) !== undefined) throw`, `if (fs.existsSync(lockPathOf(reportPath))) throw`),
    // ---- what a verdict says
    M('P101', 'a bare HTTP status is said to be the platform judging the request', `REFUSED: refusal === 'http-status'`, `REFUSED: false`),
    M('P102', 'the explanation of a bare HTTP status is the ordinary one', `if (judged.refusal === 'http-status') {`, `if (false) {`),
    M('P103', 'the report does not say which kind of refusal it was', `refusal: judged.refusal ?? null, detail: judged.detail,`, `refusal: null, detail: judged.detail,`),
    M('P104', 'the success claim says a token went with the write whatever the token step did', `tokenIssued: report.write?.csrfHandshake?.performed ? report.write.csrfHandshake.tokenIssued : null,`, `tokenIssued: true,`),
    M('P105', 'a token step that was not seen is taken to have issued a token', `report.write.csrfHandshake.tokenIssued : null,`, `report.write.csrfHandshake.tokenIssued : true,`),
    M('P106', 'a token header on an answer that is not a success counts as a token', `tokenIssued: handshake.tokenHeader === true && handshake.status >= 200 && handshake.status < 300 }`, `tokenIssued: handshake.tokenHeader === true }`),
    M('P107', 'a token is believed whether or not the answer carried the header', `entry.tokenHeader = response.headers?.has?.('x-ware-csrf-token') === true;`, `entry.tokenHeader = true;`),
    M('P108', 'a transport that fails after the hand-over is "not sent" (the recorder is not asked)', `const handedToFetch = log.some((e) => e.method === 'POST' && e.path === BUDGET_PATH);`, `const handedToFetch = false;`),
    // ---- the interrupt, the test runner, the name
    M('P109', 'only SIGINT ends the run with the interrupt line', `const INTERRUPTS = Object.freeze(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']);`, `const INTERRUPTS = Object.freeze(['SIGINT']);`),
    M('P110', 'the real session directory is reachable from a test', `if (typeof deps.env?.DY_SESSION_FILE === 'string' && deps.env.DY_SESSION_FILE !== '' && insideRealSessionDir(deps.env.DY_SESSION_FILE)) {`, `if (false) {`),
    M('P111', 'the home of the user as the system records it is not looked at', `    try { homes.add(os.userInfo().homedir); } catch { /* no entry for the user */ }\n`, ``),
    M('P112', 'the HOME of the process is not the real home', `const homes = new Set([os.homedir()]);`, `const homes = new Set();`),
    M('P113', 'a session path is judged as typed, not by where it really is', `try { return path.join(fs.realpathSync.native(at), ...rest); } catch { /* not there yet */ }`, `try { return path.join(at, ...rest); } catch { /* not there yet */ }`),
    M('P114', 'the prefix of the plans is the prefix of every object of the acceptance runs', `export const NAME_PREFIX = 'DY验收计划';`, `export const NAME_PREFIX = 'DY验收';`),
    M('P115', 'a wall at the write does not halt the sender', 'if (judged.stop) { report.stop = judged.stop; sender.halt(`a ${judged.stop} was met`); }', 'if (judged.stop) { report.stop = judged.stop; }',
        'after a stop nothing more is asked anyway: the read after is skipped by its own condition (judged.stop is checked there too) and the run ends; the halt is a second layer, as P41 and P42 show for the sender itself'),
];

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
    try { process.exitCode = await main(process.argv.slice(2), { mutants: MUTANTS }); } catch (error) { console.error(String(error?.message ?? error)); process.exitCode = 2; }
}

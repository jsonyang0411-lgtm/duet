import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as reportDownloadRegenerate from '../src/commands/qianchuan/report-download-regenerate.mjs';
import { blockReasons, expectedStatusText } from '../src/commands/qianchuan/report-download-regenerate.mjs';
import {
    AAVID, GFVERSION, ID, LIST_PATH, NOW, OTHER_SHOP, SHOP, UPDATE_PATH, assertSigned, fresh, item, makeGo, noSecrets, pageFactory, platform, task, writesOf, WRITE_PATHS,
} from './qianchuan-report-platform.mjs';
import { assertWriteMatrixExtras } from './qianchuan-report-matrix.mjs';
import { assertClosesItself } from './qianchuan-report-direct.mjs';

// `qianchuan report-download-regenerate`: ask for one export task's file again (QC-15), against a fake platform behind the REAL page transport. Request from the 下载任务
// page's row button 重新生成 (grade B). The read-back can prove one thing — the task reads 生成中 — and says so; a task that reads 生成完成 again stays unverified.

const go = makeGo(reportDownloadRegenerate, 'report-download-regenerate');
const EXPIRED = ID(3); // task(3) is 已过期 in the fresh state
const ARGS = ['--id', EXPIRED];

test('a preview reads the list and writes nothing: the task\'s state and the state a regeneration leads to, and the request the page\'s button would send', async () => {
    const state = fresh();
    const r = await go(ARGS, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${LIST_PATH}`]);
    assert.equal(state.updates.length, 0);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).currentValue, item(r).desiredValue, item(r).outcome], ['Expired (已过期)', 'Generating (生成中)', 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'GET', path: UPDATE_PATH, query: { downloadId: EXPIRED, operateType: 1, aavid: '<digits>', gfversion: GFVERSION } });
    assert.equal(res.operateType, 1);
    assert.equal(res.restorable, false);
    assert.equal(res.evidence.grade, 'B');
});

test('a real regeneration: the ONE signed GET with operateType 1, the read-back of the day — the task reads Generating: VERIFIED_SUCCESS, and it cannot be undone', async () => {
    const state = fresh();
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', `GET ${LIST_PATH}`, `GET ${UPDATE_PATH}`, `GET ${LIST_PATH}`]);
    const [sent] = writesOf(r);
    assert.deepEqual([...new URL(sent.url).searchParams], [['downloadId', EXPIRED], ['operateType', '1'], ['aavid', AAVID], ['gfversion', GFVERSION]]);
    assertSigned(sent);
    assert.equal(state.tasks.find((t) => t.downloadId === EXPIRED).downloadStatus, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'Generating (生成中)');
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, []);
    assert.match(r.json().notes.join(' '), /restore is empty on purpose/);
    noSecrets(r);
});

test('the page shuts an 优化师 login (pageRole 515) out of the download tasks — the help and EVERY result (preview and run) say that this tool does not check the role and sends the request the page would never build', async () => {
    assert.match(reportDownloadRegenerate.help, /优化师[^\n]*pageRole 515/);
    assert.match(reportDownloadRegenerate.help, /does not check the login's role/);
    const preview = await go(ARGS, fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.match(preview.json().roleLimit, /builds no[^\n]*button.*优化师[^\n]*pageRole 515.*does not check the login's role.*never been seen/s);
    const real = await go([...ARGS, '--execute'], fresh());
    assert.equal(typeof real.json().roleLimit, 'string');
    assert.equal(real.json().roleLimit, preview.json().roleLimit, 'the same words in the run as in the preview');
});

test('a task that reads Finished after the write may have been regenerated already or not touched: ACCEPTED_UNVERIFIED, never VERIFIED_SUCCESS, and the result says why', async () => {
    const r = await go([...ARGS, '--execute'], fresh('instant'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(item(r).observedValue, 'Finished (生成完成)');
    assert.match(item(r).detail, /a later read shows Finished \(生成完成\), which is neither the previous value \(Expired \(已过期\)\) nor the requested Generating \(生成中\)/);
    assert.match(r.json().regenerationNote, /cannot tell/);
    // accepted and not applied at all: the task still reads what it read before
    const ignored = await go([...ARGS, '--execute'], fresh('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(ignored).detail, /a later read still shows the previous value/);
});

test('a task that is being generated is BLOCKED, as the page disables the button: FAILED, notSent, nothing is sent; the preview says so too', async () => {
    const state = fresh('ok', [task(1, { downloadStatus: 1 })]);
    const r = await go(['--id', ID(1), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(item(r).blocked, true);
    assert.match(item(r).detail, /blocked \(the task is 生成中 \(Generating\): the page disables 重新生成/);
    assert.equal(state.updates.length, 0);
    assert.equal(r.json().platformWrites, 0);
    const p = await go(['--id', ID(1)], fresh('ok', [task(1, { downloadStatus: 1 })]));
    assert.equal(p.code, 0, p.err);
    assert.equal(item(p).blocked, true);
    // the other states are all allowed: finished, stopped, expired, and a code the page has no text for
    for (const status of [2, 3, 4, 9]) assert.deepEqual(blockReasons({ status: { code: status } }), [], String(status));
    assert.equal(blockReasons({ status: { code: 1 } }).length, 1);
});

test('--from is the state you expect: by number or by the page\'s English name it is sent when it holds and is STATE_CONFLICT when it does not; nothing else is accepted', async () => {
    for (const from of ['4', 'Expired']) {
        const state = fresh();
        const r = await go([...ARGS, '--from', from, '--execute'], state);
        assert.equal(r.code, 0, `${from}: ${r.err}`);
        assert.deepEqual(r.seen, [`GET ${LIST_PATH}`, `GET ${LIST_PATH}`, `GET ${UPDATE_PATH}`, `GET ${LIST_PATH}`], 'locate, the conflict re-read, the write, the read-back');
    }
    const drift = fresh();
    const r = await go([...ARGS, '--from', 'Finished', '--execute'], drift);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /approved baseline was Finished \(生成完成\), but this target currently reads Expired \(已过期\)/);
    assert.equal(drift.updates.length, 0);
    for (const bad of ['constructor', '__proto__', 'toString', '0', '5', 'expired', '1,2', '']) {
        const state = fresh();
        const rb = await go([...ARGS, '--from', bad], state, { expectMade: 0 });
        assert.equal(rb.code, 2, bad);
        assert.deepEqual(rb.seen, [], bad);
    }
    assert.equal(expectedStatusText(null), undefined);
    assert.equal(expectedStatusText('1'), 'Generating (生成中)');
    assert.equal(expectedStatusText('Stoped'), 'Stoped (已终止)');
});

test('a task that is not in the window is not sent: FAILED, notSent, unlocated; the preview of it is a preview', async () => {
    const state = fresh();
    const r = await go(['--id', ID(99), '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).unlocated, true);
    assert.equal(item(r).notSent, true);
    assert.equal(state.updates.length, 0);
    assert.equal((await go(['--id', ID(99)], fresh())).code, 0);
});

test('the platform refuses: FAILED with its words, the read-back shows the task as it was, ONE write; a lost answer that was applied is OBSERVED_DESIRED_STATE, never re-sent', async () => {
    const refused = await go([...ARGS, '--execute'], fresh('refuse'));
    assert.equal(refused.code, 1);
    assert.equal(item(refused).outcome, 'FAILED');
    assert.match(item(refused).detail, /status_code 40001 — 操作失败 <digits>/);
    assert.equal(refused.seen.filter((s) => s === `GET ${UPDATE_PATH}`).length, 1);
    noSecrets(refused);
    const lost = await go([...ARGS, '--execute'], fresh('lost'));
    assert.equal(lost.code, 1);
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.equal(lost.seen.filter((s) => s === `GET ${UPDATE_PATH}`).length, 1);
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    const empty = await go([...ARGS, '--execute'], fresh('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
});

test('a wall in the write\'s answer: INDETERMINATE, no read-back, exit 76; a login answer is exit 77; another login is exit 79 with nothing else sent', async () => {
    const wall = await go([...ARGS, '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.seen.at(-1), `GET ${UPDATE_PATH}`);
    assert.match(wall.err, /The write was sent/);
    const login = await go([...ARGS, '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    const other = fresh('ok', undefined, { shop: '9100000000000002' });
    const r = await go([...ARGS, '--execute', '--expect-shop-id', SHOP], other);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    assert.equal(other.updates.length, 0);
});

test('usage errors come before anything is made; --transport http is refused', async () => {
    for (const argv of [[], ['--id', 'abc'], ['--id', `${ID(1)},${ID(2)}`], ['--id', ID(1), '--start', '2026-08-31'], ['--id', ID(1), '--aavid', 'x1'], ['--id', ID(1), '--bogus'],
        ['--id', ID(1), '--execute', '--out', '/nonexistent-dir-for-the-result/x/result.json'], ['--id', ID(1), '--execute', '--transport', 'http']]) {
        const r = await go(argv, fresh(), { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.deepEqual(r.seen, [], argv.join(' '));
    }
});

test('the tab\'s csrftoken cookie rides in X-CSRFToken on the write — and nowhere else: not on a read, not in the preview, the result, the ledger; without the cookie no header is sent', async () => {
    const token = 'TEST-csrf-7f3a9c';
    const preview = await go(ARGS, fresh(), { csrf: token });
    assert.equal(preview.code, 0, preview.err);
    assert.equal(writesOf(preview).length, 0, 'a preview sends no write');
    const real = await go([...ARGS, '--execute'], fresh(), { csrf: token });
    assert.equal(real.code, 0, real.err);
    assert.equal(writesOf(real).length, 1);
    assertSigned(writesOf(real)[0], { csrf: token });
    for (const read of real.factory.sent.filter((x) => !WRITE_PATHS.includes(x.path))) assert.doesNotMatch(JSON.stringify(read.headers ?? []), /TEST-csrf/, 'a read never carries the cookie');
    for (const run of [preview, real]) {
        assert.doesNotMatch(run.out + run.err + JSON.stringify(run.factory.ledger), new RegExp(token), 'the token is in no result, note, request description or ledger line');
    }
    assert.doesNotMatch(JSON.stringify(real.json().request ?? {}), /csrf/i);
    const none = await go([...ARGS, '--execute'], fresh(), { csrf: null });
    assert.equal(none.code, 0, none.err);
    assertSigned(writesOf(none)[0]);
});

test('the page\'s own success test is status_code 0 AND a truthy data: an answer with no data is not "done" — INDETERMINATE, then the read-back only observes; any truthy data is an acknowledgement', async () => {
    for (const write of ['nodata', 'nulldata', 'falsedata']) {
        const r = await go([...ARGS, '--execute'], fresh(write));
        assert.equal(r.code, 1, write);
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', `${write}: the task reads Generating, but the answer never said done`);
        assert.match(r.json().anomalies.join(' '), /data is empty.*"not done"/, write);
        assert.equal(writesOf(r).length, 1, `${write}: sent once, never re-sent`);
    }
    for (const write of ['truedata', 'listdata']) {
        const r = await go([...ARGS, '--execute'], fresh(write));
        assert.equal(r.code, 0, `${write}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', write);
    }
});

test('the result says what the tab\'s page SDK does with this request — in the preview too, before --execute — and it gates nothing', async () => {
    for (const [label, answer, expected] of [
        ['protects', true, { sdk: 'present', protects: true }], ['does not', false, { sdk: 'present', protects: false }],
        ['no sdk', 'no-sdk', { sdk: 'absent', protects: null }], ['something odd', 'maybe', { sdk: 'unknown', protects: null }], ['a tab that cannot be asked', () => { throw new Error('tab gone'); }, { sdk: 'unknown', protects: null }],
    ]) {
        const preview = await go(ARGS, fresh(), { sdk: answer });
        assert.equal(preview.code, 0, `${label}: ${preview.err}`);
        assert.deepEqual(preview.json().sdk, { method: 'GET', path: UPDATE_PATH, ...expected }, label);
        assert.equal(writesOf(preview).length, 0, `${label}: the probe is JS state in the tab, not a request, and a preview writes nothing`);
        const real = await go([...ARGS, '--execute'], fresh(), { sdk: answer });
        assert.equal(real.code, 0, `${label}: a tab the SDK does not protect is still written from (a diagnostic, never a gate): ${real.err}`);
        assert.equal(writesOf(real).length, 1, label);
        assert.deepEqual(real.json().sdk, { method: 'GET', path: UPDATE_PATH, ...expected }, label);
    }
    // with no answer wired the fake tab answers its context object: that is not a boolean, so the SDK is unknown
    assert.equal((await go(ARGS, fresh())).json().sdk.protects, null);
});

test('the rows of the write-reference matrix that are left: the ledger tells the write from the reads; the account is the same everywhere and the one the identity check asked about; identity advice; DY_TRANSPORT never makes a write an HTTP write', async () => {
    await assertWriteMatrixExtras({ go, argv: ARGS, fresh: () => fresh(), writePath: UPDATE_PATH, method: 'GET', bodyAccount: false, shop: SHOP, name: 'report-download-regenerate', module: reportDownloadRegenerate });
});

test('a preview with a drifted --from shows STATE_CONFLICT (a run would refuse it), says so on stderr and still exits 0 — nothing is written', async () => {
    const state = fresh();
    const r = await go([...ARGS, '--from', 'Finished'], state);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /approved baseline was Finished \(生成完成\), but this target currently reads Expired \(已过期\).*a run with --execute would not send it/);
    assert.match(r.err, /\[PREVIEW\] 1 target\(s\) would be refused by a run with --execute \(STATE_CONFLICT\)/);
    assert.equal(writesOf(r).length, 0);
    assert.equal(r.json().platformWrites, 0);
});

test('the command closes the connection it opened by itself — called directly, with no dispatcher to close a forgotten one: a preview, a write, a failure after the connection exists, a lost answer and a wrong identity expectation end with every connection closed, and a usage error opens none', async () => {
    await assertClosesItself({
        module: reportDownloadRegenerate, name: 'report-download-regenerate', argv: ARGS, shop: SHOP, otherShop: OTHER_SHOP, now: NOW,
        factoryOf: ({ write = 'ok', ...page } = {}) => pageFactory(platform(fresh(write)), page),
    });
});

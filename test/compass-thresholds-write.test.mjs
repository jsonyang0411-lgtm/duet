import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productThresholdsSet from '../src/commands/compass/product-thresholds-set.mjs';
import { readThresholds, thresholdsOf } from '../src/commands/compass/product-thresholds.mjs';
import { APP_HEADERS } from '../src/commands/compass/write-common.mjs';
import {
    IDENTITY_PATH, OTHER_SHOP, SHOP, THRESHOLD_GET_PATH, THRESHOLD_SET_PATH, freshThresholds, item, noSecrets, ok, run, seen, stage, thresholdPlatform, thresholdRun,
    thresholdsAnswer, throughRealPage,
} from './compass-write-harness.mjs';

// `compass product-thresholds-set` — the 成交下降异常设置 / 流量下降异常设置 dialogs of 罗盘 商品列表 — against a stand-in platform. Nothing here is a platform value:
// every number is made up (the fixture gives each of its four numbers and two flags its own value, so a swapped field shows), and the answers use only the
// shapes the page's code or the two captured answers show. The platform's answer to the write was never seen: the page ignores it.

const fresh = freshThresholds;
const sent = (state) => state.bodies;
const BODY_PAY_CUSTOM = '{"data":{"abnormal_threshold_1d":30,"abnormal_threshold_7d":40,"use_customize":true,"abnormal_threshold_product_show_1d":21,"abnormal_threshold_product_show_7d":22,"use_customize_product_show":true}}';
const BODY_FLOW_DEFAULT = '{"data":{"abnormal_threshold_1d":11,"abnormal_threshold_7d":12,"use_customize":false,"abnormal_threshold_product_show_1d":21,"abnormal_threshold_product_show_7d":22,"use_customize_product_show":false}}';
const PAY_CUSTOM = ['--kind', 'pay', '--mode', 'custom', '--drop-1d', '30', '--drop-7d', '40'];
const FLOW_DEFAULT = ['--kind', 'flow', '--mode', 'default'];

// ---- the request --------------------------------------------------------------------------------------------------------------

test('the write request is exactly the one the page\'s code builds — one JSON object {data:{six fields in the page\'s order}}, numbers as numbers, the other kind as it was read', async () => {
    const pay = await thresholdRun([...PAY_CUSTOM, '--execute'], fresh());
    assert.equal(pay.code, 0, pay.err);
    const [w] = pay.platform.writes();
    assert.equal(pay.platform.writes().length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.url.pathname, THRESHOLD_SET_PATH);
    assert.equal(w.url.search, '', 'a POST carries no query field of its own: the page SDK adds its signature');
    assert.equal(w.bodyType, 'json');
    assert.equal(w.body, BODY_PAY_CUSTOM, 'the six fields in the order of the page\'s object literal');
    assert.equal(w.headers['Content-Type'], 'application/json', 'axios 0.21.4\'s default for an object payload, no charset');
    assert.equal(w.headers['x-e2e-platform'], 'compass');
    assert.equal(w.headers['Agw-Js-Conv'], 'str');
    assert.deepEqual(APP_HEADERS.map(([k]) => k), ['x-e2e-platform', 'Agw-Js-Conv']);
    assert.deepEqual(pay.json().request, { method: 'POST', path: THRESHOLD_SET_PATH, body: JSON.parse(BODY_PAY_CUSTOM) });
    // the 流量 dialog's default box: its flag false, its stored numbers sent back as they are, the 成交 half from the read
    const flow = await thresholdRun([...FLOW_DEFAULT, '--execute'], fresh());
    assert.equal(flow.code, 0, flow.err);
    assert.equal(flow.platform.writes()[0].body, BODY_FLOW_DEFAULT);
    assert.equal(typeof JSON.parse(flow.platform.writes()[0].body).data.abnormal_threshold_1d, 'number');
});

test('the read is the page\'s get_abnormal_threshold — one GET, no query, the app\'s two headers — and the same three times: before, just before the write, and after it', async () => {
    const r = await thresholdRun([...PAY_CUSTOM, '--execute'], fresh());
    const reads = r.platform.sent.filter((s) => s.url.pathname === THRESHOLD_GET_PATH);
    assert.equal(reads.length, 3);
    for (const read of reads) {
        assert.equal(read.method, 'GET');
        assert.equal(read.body, null);
        assert.equal(read.url.search, '');
        assert.equal(read.headers['x-e2e-platform'], 'compass');
        assert.equal(read.headers['Agw-Js-Conv'], 'str');
    }
    // and it is the request `compass product-thresholds` sends
    const plain = stage(thresholdPlatform(fresh()));
    const p = await run(['compass', 'product-thresholds'], plain);
    assert.equal(p.code, 0, p.err);
    assert.equal(plain.sent[0].url.href, reads[0].url.href);
    assert.deepEqual(plain.sent[0].headers, reads[0].headers);
});

// ---- the flows ----------------------------------------------------------------------------------------------------------------

test('a preview reads both settings and writes nothing; it shows the state now, the state asked for, the request and the way back', async () => {
    const state = fresh();
    const r = await thresholdRun(PAY_CUSTOM, state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [`GET ${THRESHOLD_GET_PATH}`]);
    assert.deepEqual(sent(state), []);
    const res = r.json();
    assert.equal(res.command, 'product-thresholds-set');
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual([item(r).targetKind, item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], ['threshold', 'pay', 'default', 'custom:30:40', 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'POST', path: THRESHOLD_SET_PATH, body: JSON.parse(BODY_PAY_CUSTOM) });
    assert.deepEqual([res.kind, res.mode, res.dialog], ['pay', 'custom', '成交下降异常设置']);
    assert.deepEqual(res.read.pay, { state: 'default', customized: false, oneDay: 11, sevenDays: 12 });
    assert.deepEqual(res.read.flow, { state: 'custom:21:22', customized: true, oneDay: 21, sevenDays: 22 });
    assert.equal(res.wayBack, 'dy compass product-thresholds-set --kind pay --mode default --from custom:30:40');
    assert.match(res.note, /nothing was written; add --execute/);
    assert.doesNotMatch(r.err, /no identity check was requested/, 'a preview says nothing about identity');
});

test('a real write — identity first, the read, the conflict re-read, the pre-send re-read, ONE write, the read-back: VERIFIED_SUCCESS, and the restore is the same command with the old state', async () => {
    const state = fresh();
    const r = await thresholdRun([...PAY_CUSTOM, '--from', 'default', '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [
        `GET ${IDENTITY_PATH} [identity-precheck]`, `GET ${THRESHOLD_GET_PATH}`, `GET ${THRESHOLD_GET_PATH}`, `GET ${THRESHOLD_GET_PATH}`, `POST ${THRESHOLD_SET_PATH} [write]`, `GET ${THRESHOLD_GET_PATH}`,
    ]);
    assert.deepEqual(state.pay, { customized: true, oneDay: 30, sevenDays: 40 });
    assert.deepEqual(state.flow, { customized: true, oneDay: 21, sevenDays: 22 }, 'the other kind is as it was');
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r).observedValue, 'custom:30:40');
    assert.match(item(r).detail, /Checked unchanged: otherMode, otherOneDay, otherSevenDays/);
    assert.deepEqual(res.restore, [{ targetId: 'pay', to: 'default', from: 'custom:30:40' }]);
    assert.equal(res.wayBack, 'dy compass product-thresholds-set --kind pay --mode default --from custom:30:40');
    assert.doesNotMatch(r.err, /no identity check was requested/);
    noSecrets(r);
    // the way back, run as spelled
    const back = await thresholdRun(['--kind', 'pay', '--mode', 'default', '--from', 'custom:30:40', '--execute'], state);
    assert.equal(back.code, 0, back.err);
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
    assert.equal(state.pay.customized, false);
    assert.equal(back.json().wayBack, 'dy compass product-thresholds-set --kind pay --mode custom --drop-1d 30 --drop-7d 40 --from default', 'and that can be undone the same way');
});

/** The argv of a command line the result spells: `dy compass product-thresholds-set <flags…>` without its prefix. */
const argvOf = (line) => {
    assert.ok(line.startsWith('dy compass product-thresholds-set '), line);
    return line.slice('dy compass product-thresholds-set '.length).split(' ');
};

test('the way back of a kind that was on the RECOMMENDATION is not exact — the stored numbers stay as this run left them — and the result says so and spells the two runs that do put them back (findings F-CP-EV-2 / F1)', async () => {
    const state = fresh(); // pay: default, with its own stored numbers 11 / 12
    const r = await thresholdRun([...PAY_CUSTOM, '--from', 'default', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.pay, { customized: true, oneDay: 30, sevenDays: 40 });
    const res = r.json();
    // what it always said: the one-step way back is the restore entry, spelled as flags
    assert.deepEqual(res.restore, [{ targetId: 'pay', to: 'default', from: 'custom:30:40' }]);
    assert.equal(res.wayBack, 'dy compass product-thresholds-set --kind pay --mode default --from custom:30:40');
    // what it now also says: that is the recommendation back, NOT the stored numbers back
    assert.match(res.restoreNote, /puts this kind back on the recommendation \(flag false\)/);
    assert.match(res.restoreNote, /the ones this run wrote \(30 \/ 40\), not the ones read before \(11 \/ 12\)/);
    assert.match(res.restoreNote, /the page's own dialog does the same/);
    assert.match(res.restoreNote, /not known/);
    assert.deepEqual(res.wayBackExact, [
        'dy compass product-thresholds-set --kind pay --mode custom --drop-1d 11 --drop-7d 12 --from custom:30:40',
        'dy compass product-thresholds-set --kind pay --mode default --from custom:11:12',
    ]);
    // the note is TRUE: the one-step way back leaves 30 / 40 beside the false flag …
    const oneStep = structuredClone(state);
    const back = await thresholdRun(argvOf(res.wayBack).concat('--execute'), oneStep);
    assert.equal(back.code, 0, back.err);
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS', 'the run reports the state it judges: the flag');
    assert.deepEqual(oneStep.pay, { customized: false, oneDay: 30, sevenDays: 40 }, 'the recommendation is back, the original stored numbers are not');
    // … and the two runs it spells put the ORIGINAL state back exactly (flag and numbers), the other kind untouched
    const twoStep = structuredClone(state);
    for (const line of res.wayBackExact) {
        const step = await thresholdRun(argvOf(line).concat('--execute'), twoStep);
        assert.equal(step.code, 0, `${line}: ${step.err}`);
        assert.equal(item(step).outcome, 'VERIFIED_SUCCESS', line);
    }
    assert.deepEqual(twoStep.pay, { customized: false, oneDay: 11, sevenDays: 12 }, 'exactly as it was read');
    assert.deepEqual(twoStep.flow, { customized: true, oneDay: 21, sevenDays: 22 });
});

test('a kind that was CUSTOM goes back exactly with the one restore entry — no restoreNote, no second run; nothing written means nothing to restore', async () => {
    const state = fresh(); // flow: custom 21 / 22
    const r = await thresholdRun([...FLOW_DEFAULT, '--from', 'custom:21:22', '--execute'], state);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(state.flow, { customized: false, oneDay: 21, sevenDays: 22 });
    const res = r.json();
    assert.deepEqual(res.restore, [{ targetId: 'flow', to: 'custom:21:22', from: 'default' }]);
    assert.equal(Object.hasOwn(res, 'restoreNote'), false);
    assert.equal(Object.hasOwn(res, 'wayBackExact'), false);
    const back = await thresholdRun(argvOf(res.wayBack).concat('--execute'), state);
    assert.equal(back.code, 0, back.err);
    assert.deepEqual(state.flow, { customized: true, oneDay: 21, sevenDays: 22 }, 'flag and both numbers are exactly as they were read');
    // default while default, and a custom pair while that pair, write nothing: no note
    for (const argv of [['--kind', 'pay', '--mode', 'default'], ['--kind', 'flow', '--mode', 'custom', '--drop-1d', '21', '--drop-7d', '22']]) {
        const same = await thresholdRun([...argv, '--execute'], fresh());
        assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED', argv.join(' '));
        assert.equal(Object.hasOwn(same.json(), 'restoreNote'), false, argv.join(' '));
    }
    // a custom pair written over another custom pair is exact as well
    const over = await thresholdRun(['--kind', 'flow', '--mode', 'custom', '--drop-1d', '5', '--drop-7d', '6', '--execute'], fresh());
    assert.equal(Object.hasOwn(over.json(), 'restoreNote'), false);
    assert.deepEqual(over.json().restore, [{ targetId: 'flow', to: 'custom:21:22', from: 'custom:5:6' }]);
});

test('the preview of a custom pair over a kind on the recommendation already carries the note and the two runs; stored numbers this command cannot spell as a custom pair are said so and get no second run', async () => {
    const preview = await thresholdRun(PAY_CUSTOM, fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(preview.json().executed, false);
    assert.match(preview.json().restoreNote, /not the ones read before \(11 \/ 12\)/);
    assert.equal(preview.json().wayBackExact.length, 2);
    // a stored number with more than two decimals, or above 100, is not a value --drop-1d / --drop-7d accept
    for (const [oneDay, sevenDays] of [[12.345, 12], [11, 100.5], [0.1 + 0.2, 12], [-1, 12]]) {
        const odd = fresh('ok', { pay: { customized: false, oneDay, sevenDays } });
        const r = await thresholdRun(PAY_CUSTOM, odd);
        assert.equal(r.code, 0, r.err);
        assert.match(r.json().restoreNote, /cannot be spelled as a custom pair this command accepts/, `${oneDay} / ${sevenDays}`);
        assert.equal(Object.hasOwn(r.json(), 'wayBackExact'), false, `${oneDay} / ${sevenDays}`);
        assert.equal(r.json().wayBack, 'dy compass product-thresholds-set --kind pay --mode default --from custom:30:40', 'the one-step way back is still spelled');
    }
    // stored zeros (the captured state) are valid numbers: the exact way back is custom 0 / 0, then default
    const zeros = await thresholdRun(PAY_CUSTOM, fresh('ok', { pay: { customized: false, oneDay: 0, sevenDays: 0 } }));
    assert.deepEqual(zeros.json().wayBackExact, [
        'dy compass product-thresholds-set --kind pay --mode custom --drop-1d 0 --drop-7d 0 --from custom:30:40',
        'dy compass product-thresholds-set --kind pay --mode default --from custom:0:0',
    ]);
});

test('without --from there is no conflict re-read, but the pre-send re-read is always made; without --expect-* a real write says so once and still goes out', async () => {
    const r = await thresholdRun([...PAY_CUSTOM, '--execute'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(seen(r.platform), [`GET ${THRESHOLD_GET_PATH}`, `GET ${THRESHOLD_GET_PATH}`, `POST ${THRESHOLD_SET_PATH} [write]`, `GET ${THRESHOLD_GET_PATH}`]);
    assert.match(r.err, /no identity check was requested for this write/);
});

test('another login — exit 79 and NOTHING else is sent, not the read, not the write', async () => {
    const state = fresh('ok', { shop: OTHER_SHOP });
    const r = await thresholdRun([...PAY_CUSTOM, '--execute', '--expect-shop-id', SHOP], state);
    assert.equal(r.code, 79);
    assert.deepEqual(seen(r.platform), [`GET ${IDENTITY_PATH} [identity-precheck]`]);
    assert.deepEqual(sent(state), []);
});

test('already as asked is NO_CHANGE_NEEDED — nothing is written, no request is shown (default while default; a custom pair while that pair)', async () => {
    const d = await thresholdRun(['--kind', 'pay', '--mode', 'default', '--execute'], fresh());
    assert.equal(d.code, 0, d.err);
    assert.equal(item(d).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(seen(d.platform), [`GET ${THRESHOLD_GET_PATH}`]);
    assert.equal(d.json().request, undefined);
    assert.equal(d.json().overall, 'NO_CHANGE');
    const c = await thresholdRun(['--kind', 'flow', '--mode', 'custom', '--drop-1d', '21', '--drop-7d', '22', '--execute'], fresh());
    assert.equal(item(c).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(c.platform.writes(), []);
    // a different number is a change, however small
    const near = await thresholdRun(['--kind', 'flow', '--mode', 'custom', '--drop-1d', '21', '--drop-7d', '22.5', '--execute'], fresh());
    assert.equal(item(near).outcome, 'VERIFIED_SUCCESS');
    assert.equal(near.platform.writes()[0].body.includes('"abnormal_threshold_product_show_7d":22.5'), true);
});

test('the approved state no longer holds — STATE_CONFLICT, and only the read was sent; a preview shows the drift and still exits 0', async () => {
    const r = await thresholdRun([...PAY_CUSTOM, '--from', 'custom:1:2', '--execute'], fresh());
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /approved baseline was custom:1:2, but this target currently reads default/);
    assert.deepEqual(seen(r.platform), [`GET ${THRESHOLD_GET_PATH}`]);
    assert.equal(r.json().overall, 'REFUSED');
    const preview = await thresholdRun([...PAY_CUSTOM, '--from', 'custom:1:2'], fresh());
    assert.equal(preview.code, 0, preview.err);
    assert.equal(item(preview).outcome, 'STATE_CONFLICT');
    assert.match(preview.err, /\[PREVIEW\] 1 target\(s\) would be refused/);
    assert.equal(preview.json().request, undefined);
});

test('someone else changes the kind between the read and the send — the conflict re-read (with --from) refuses, nothing is written', async () => {
    const state = fresh('ok', { readHook: (n, s) => { if (n === 2) s.pay = { customized: true, oneDay: 5, sevenDays: 6 }; } });
    const r = await thresholdRun([...PAY_CUSTOM, '--from', 'default', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'STATE_CONFLICT');
    assert.match(item(r).detail, /state changed after approval \(approved default, now custom:5:6\)/);
    assert.deepEqual(r.platform.writes(), []);
});

test('the write sends all six fields, so a change to ANY of them since the read — the other kind included — refuses it (STATE_CONFLICT, nothing sent), with and without --from', async () => {
    const otherKind = (n) => (s) => { if (s.reads === n) s.flow = { customized: true, oneDay: 91, sevenDays: 92 }; };
    for (const [argv, at] of [[[...PAY_CUSTOM, '--execute'], 2], [[...PAY_CUSTOM, '--from', 'default', '--execute'], 3]]) {
        const state = fresh('ok', { readHook: (n, s) => otherKind(at)(s) });
        const r = await thresholdRun(argv, state);
        assert.equal(r.code, 1, argv.join(' '));
        assert.equal(item(r).outcome, 'STATE_CONFLICT', argv.join(' '));
        assert.match(item(r).detail, /the thresholds changed since they were read .* nothing was sent/, argv.join(' '));
        assert.deepEqual(r.platform.writes(), [], argv.join(' '));
        assert.deepEqual(state.flow, { customized: true, oneDay: 91, sevenDays: 92 }, 'the other person\'s change is still there');
    }
    // the kind itself moved in the same window (no --from): refused as well
    const own = fresh('ok', { readHook: (n, s) => { if (n === 2) s.pay = { customized: false, oneDay: 13, sevenDays: 12 }; } });
    const o = await thresholdRun([...PAY_CUSTOM, '--execute'], own);
    assert.equal(item(o).outcome, 'STATE_CONFLICT');
    assert.deepEqual(o.platform.writes(), []);
});

test('the platform refuses with a business code — FAILED with its own words (an id it repeats is masked), the read-back confirms nothing moved, one write, no restore', async () => {
    const state = fresh('refuse-st');
    const r = await thresholdRun([...PAY_CUSTOM, '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'FAILED');
    assert.match(item(r).detail, /the platform refused this write and said why: st 40001 — 测试：阈值不合法 <digits>/);
    assert.match(item(r).detail, /A later read confirms the value did not change/);
    assert.equal(r.platform.writes().length, 1, 'never retried');
    assert.deepEqual(r.json().restore, [], 'a target the platform refused has nothing to restore');
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(state.pay, { customized: false, oneDay: 11, sevenDays: 12 });
    noSecrets(r);
});

test('the answer is lost after the platform applied the write — read back in the state asked for: OBSERVED_DESIRED_STATE, never a success, never re-sent, and the way back is kept', async () => {
    const state = fresh('lost');
    const r = await thresholdRun([...PAY_CUSTOM, '--execute'], state);
    assert.deepEqual(state.pay, { customized: true, oneDay: 30, sevenDays: 40 }, 'the platform did apply it');
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(r.platform.writes().length, 1);
    assert.equal(r.json().platformWrites, 1);
    assert.deepEqual(r.json().restore, [{ targetId: 'pay', to: 'default', from: 'custom:30:40' }], 'it may have changed, so the way back is kept');
});

test('an empty 200 is not an answer, and an answer accepted but not applied stays ACCEPTED_UNVERIFIED — so does one that applied the numbers but not the flag', async () => {
    const empty = await thresholdRun([...PAY_CUSTOM, '--execute'], fresh('empty'));
    assert.equal(empty.code, 1);
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(empty).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    for (const mode of ['ignored', 'keep-flag']) {
        const r = await thresholdRun([...PAY_CUSTOM, '--execute'], fresh(mode));
        assert.equal(r.code, 1, mode);
        assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED', mode);
        assert.match(item(r).detail, /a later read still shows the previous value/, mode);
    }
});

test('an answer with no data at all is still a business success — the page reads nothing from it — and the read-back decides: VERIFIED_SUCCESS', async () => {
    const r = await thresholdRun([...PAY_CUSTOM, '--execute'], fresh('no-data'));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
});

test('a platform that keeps only whole numbers: the fractional percentage is read back as a different number — ACCEPTED_UNVERIFIED saying what it reads, not a success', async () => {
    const state = fresh('round');
    const r = await thresholdRun(['--kind', 'pay', '--mode', 'custom', '--drop-1d', '30.5', '--drop-7d', '40.25', '--execute'], state);
    assert.equal(r.code, 1);
    assert.equal(r.platform.writes()[0].body.includes('"abnormal_threshold_1d":30.5,"abnormal_threshold_7d":40.25'), true, 'the numbers are sent as typed, never rounded by the command');
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /a later read shows custom:31:40, which is neither the previous value \(default\) nor the requested custom:30.5:40.25/);
});

test('a write that also moves the OTHER kind is CHANGED_WITH_SIDE_EFFECT, with the field named; nothing is rolled back', async () => {
    const r = await thresholdRun([...PAY_CUSTOM, '--execute'], fresh('clobber'));
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r).detail, /ALSO changed 1 field\(s\).*otherOneDay: 21 -> 99/);
    assert.equal(r.platform.writes().length, 1);
});

test('--mode default sends the stored numbers back; when the platform rewrites them beside a false flag it is an expected change, reported, never a side effect', async () => {
    const r = await thresholdRun([...FLOW_DEFAULT, '--execute'], fresh('reset-numbers', { resetKind: 'flow' }));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.match(item(r).detail, /Expected change also observed: ownOneDay: 21 -> 77; ownSevenDays: 22 -> 78/);
    assert.equal(item(r).observedValue, 'default');
    // the 成交 dialog's default box with custom numbers stored beside a true flag first: the flag goes false, the numbers are the stored ones
    const state = fresh('ok', { pay: { customized: true, oneDay: 31, sevenDays: 32 } });
    const back = await thresholdRun(['--kind', 'pay', '--mode', 'default', '--execute'], state);
    assert.equal(back.platform.writes()[0].body, '{"data":{"abnormal_threshold_1d":31,"abnormal_threshold_7d":32,"use_customize":false,"abnormal_threshold_product_show_1d":21,"abnormal_threshold_product_show_7d":22,"use_customize_product_show":true}}');
    assert.equal(item(back).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(back.json().restore, [{ targetId: 'pay', to: 'custom:31:32', from: 'default' }]);
});

test('a wall in the write\'s answer — INDETERMINATE, no read-back, exit 76, and the run says the write was sent', async () => {
    const r = await thresholdRun([...PAY_CUSTOM, '--execute'], fresh('wall'));
    assert.equal(r.code, 76);
    assert.equal(item(r).outcome, 'INDETERMINATE');
    assert.equal(r.json().stop.kind, 'wall');
    assert.equal(r.json().stop.requestSent, true);
    assert.match(r.err, /RISK_CONTROL.*The write was sent/);
    assert.equal(seen(r.platform).at(-1), `POST ${THRESHOLD_SET_PATH} [write]`, 'nothing was read after the wall');
});

test('the anti-forgery token step ends at a login page — the write was NOT sent (FAILED, notSent), exit 77', async () => {
    const r = await thresholdRun([...PAY_CUSTOM, '--execute'], fresh('token-login'));
    assert.equal(r.code, 77);
    assert.equal(item(r).outcome, 'FAILED');
    assert.equal(item(r).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    assert.equal(r.json().stop.requestSent, false);
    assert.deepEqual(r.json().restore, []);
});

test('the reads before the write meet a changed answer, a platform error or a login answer — the write is never sent', async () => {
    const good = (s) => JSON.parse(JSON.stringify(thresholdsAnswer(s)));
    const cases = {
        'no data': () => ({ st: 0, msg: '' }),
        'data a list': () => ok([]),
        'a field missing': () => { const a = good(fresh()); delete a.data.abnormal_threshold_7d; return a; },
        'a flag as text': () => { const a = good(fresh()); a.data.use_customize = 'true'; return a; },
        'a flag missing': () => { const a = good(fresh()); delete a.data.use_customize_product_show; return a; },
        'a number as text': () => { const a = good(fresh()); a.data.abnormal_threshold_1d = '11'; return a; },
        'a number null': () => { const a = good(fresh()); a.data.abnormal_threshold_product_show_1d = null; return a; },
        'a platform error': () => ({ st: 100704, msg: '服务器错误' }),
        'a login answer': () => ({ st: 10008, msg: '账号未登录' }),
    };
    for (const [name, answer] of Object.entries(cases)) {
        const platform = stage((e) => (e.url.pathname === THRESHOLD_GET_PATH ? answer() : ok({})));
        const r = await run(['compass', 'product-thresholds-set', ...PAY_CUSTOM, '--execute'], platform);
        assert.equal(r.code, name === 'a login answer' ? 77 : 1, name);
        assert.match(r.err, name === 'a platform error' ? /PLATFORM_ERROR.*st 100704/ : name === 'a login answer' ? /SESSION_EXPIRED/ : /SCHEMA_MISMATCH/, name);
        assert.deepEqual(platform.writes(), [], name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
});

test('a read-back that meets a changed answer leaves the row as the send made it and says the verification failed; a read just before the send that does is a refusal, not a write', async () => {
    const state = fresh();
    const platform = stage((e, n, t) => {
        const out = thresholdPlatform(state)(e, n, t);
        if (e.url.pathname === THRESHOLD_GET_PATH && state.pay.customized) return ok({ abnormal_threshold_1d: 'x' });
        return out;
    });
    const r = await run(['compass', 'product-thresholds-set', ...PAY_CUSTOM, '--execute'], platform);
    assert.equal(r.code, 1);
    assert.equal(item(r).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r).detail, /verification read failed: .*SCHEMA_MISMATCH/);
    assert.equal(platform.writes().length, 1);
    // the pre-send read breaks
    const s2 = fresh();
    const p2 = stage((e, n, t) => (e.url.pathname === THRESHOLD_GET_PATH && s2.reads === 1 ? (s2.reads += 1, ok({})) : thresholdPlatform(s2)(e, n, t)));
    const r2 = await run(['compass', 'product-thresholds-set', ...PAY_CUSTOM, '--execute'], p2);
    assert.equal(item(r2).outcome, 'STATE_CONFLICT');
    assert.match(item(r2).detail, /the pre-send check could not complete: .*SCHEMA_MISMATCH/);
    assert.deepEqual(p2.writes(), []);
});

test('a number is 0..100 with at most two decimals and the boundaries work: 0 and 100 are sent, 12.34 is kept exactly', async () => {
    for (const [a, b, bodyPart] of [['0', '100', '"abnormal_threshold_1d":0,"abnormal_threshold_7d":100'], ['12.34', '0.5', '"abnormal_threshold_1d":12.34,"abnormal_threshold_7d":0.5'], ['100.00', '7', '"abnormal_threshold_1d":100,"abnormal_threshold_7d":7']]) {
        const r = await thresholdRun(['--kind', 'pay', '--mode', 'custom', '--drop-1d', a, '--drop-7d', b, '--execute'], fresh());
        assert.equal(r.code, 0, `${a}/${b}: ${r.err}`);
        assert.equal(r.platform.writes()[0].body.includes(bodyPart), true, `${a}/${b}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', `${a}/${b}`);
    }
});

// ---- usage errors -----------------------------------------------------------------------------------------------------------------

test('usage errors come before anything is opened or sent (a transport is never made): kinds, modes, percentages, --from, the http transport', async () => {
    const bad = ['-1', '100.01', '101', '1e3', ' 12 ', '12 ', '012', '5.', '.5', 'abc', '', '1,5', '0x10', '+5', '5%', '1.234', '١٢', 'NaN', 'Infinity', '9'.repeat(400)];
    const cases = [
        [], ['--kind', 'pay'], ['--mode', 'default'], ['--kind', 'pay', '--mode', 'custom'],
        ['--kind', 'pay', '--mode', 'custom', '--drop-1d', '1'], ['--kind', 'pay', '--mode', 'custom', '--drop-7d', '1'],
        ['--kind', 'pay', '--mode', 'default', '--drop-1d', '1'], ['--kind', 'pay', '--mode', 'default', '--drop-7d', '1'],
        ['--kind', 'PAY', '--mode', 'default'], ['--kind', 'both', '--mode', 'default'], ['--kind', '', '--mode', 'default'], ['--kind', 'pay', '--mode', 'Default'], ['--kind', 'pay', '--mode', ''],
        ...['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf'].flatMap((k) => [
            ['--kind', k, '--mode', 'default'], ['--kind', k, '--mode', 'custom', '--drop-1d', '1', '--drop-7d', '2'],
            ['--kind', 'pay', '--mode', k], ['--kind', 'pay', '--mode', k, '--drop-1d', '1', '--drop-7d', '2'],
        ]),
        ...bad.flatMap((v) => [['--kind', 'pay', '--mode', 'custom', '--drop-1d', v, '--drop-7d', '1'], ['--kind', 'pay', '--mode', 'custom', '--drop-1d', '1', '--drop-7d', v]]),
        ['--kind', 'pay', '--mode', 'default', '--from', 'custom'], ['--kind', 'pay', '--mode', 'default', '--from', 'custom:1'], ['--kind', 'pay', '--mode', 'default', '--from', 'custom:1:2:3'],
        ['--kind', 'pay', '--mode', 'default', '--from', 'custom:x:2'], ['--kind', 'pay', '--mode', 'default', '--from', 'custom:101:2'], ['--kind', 'pay', '--mode', 'default', '--from', 'Default'],
        ['--kind', 'pay', '--mode', 'default', '--from', 'constructor'], ['--kind', 'pay', '--mode', 'default', '--from', '__proto__'], ['--kind', 'pay', '--mode', 'default', '--from', ''],
        ['--kind', 'pay', '--mode', 'default', '--agreement', '/nonexistent.json'], ['--kind', 'pay', '--mode', 'default', '--id', '1'],
        ['--kind', 'pay', '--mode', 'default', '--execute', '--transport', 'http', '--session-file', 'x'], ['--kind', 'pay', '--mode', 'default', '--transport', 'http'],
        ['--kind', 'pay', '--mode', 'default', '--transport', 'browser'], ['--kind', 'pay', '--mode', 'default', '--nope'], ['--kind', 'pay', '--mode', 'default', 'extra'],
        ['--kind', 'pay', '--mode', 'default', '--execute', '--out', '/nonexistent-dir/result.json'],
    ];
    for (const argv of cases) {
        const platform = stage(() => { throw new Error('nothing may be asked'); });
        const r = await run(['compass', 'product-thresholds-set', ...argv], platform);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(platform.box.made, 0, argv.join(' '));
        assert.deepEqual(platform.sent, [], argv.join(' '));
    }
});

test('usage errors say what is wrong — a custom threshold needs both numbers, the default box takes none, a kind or a mode that is not one of the two is named', async () => {
    const say = async (argv, re) => {
        const platform = stage(() => { throw new Error('nothing may be asked'); });
        const r = await run(['compass', 'product-thresholds-set', ...argv], platform);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, re, argv.join(' '));
        assert.equal(platform.box.made, 0);
    };
    await say(['--kind', 'pay', '--mode', 'custom', '--drop-1d', '1'], /--mode custom needs both --drop-1d and --drop-7d/);
    await say(['--kind', 'pay', '--mode', 'custom', '--drop-7d', '1'], /--mode custom needs both --drop-1d and --drop-7d/);
    await say(['--kind', 'pay', '--mode', 'custom'], /--mode custom needs both --drop-1d and --drop-7d/);
    await say(['--kind', 'pay', '--mode', 'default', '--drop-1d', '1'], /belong to --mode custom/);
    await say(['--kind', 'pay', '--mode', 'default', '--drop-7d', '1'], /belong to --mode custom/);
    await say(['--kind', 'constructor', '--mode', 'default'], /--kind must be pay or flow/);
    await say(['--kind', 'pay', '--mode', 'constructor', '--drop-1d', '1', '--drop-7d', '2'], /--mode must be default or custom/);
    await say(['--mode', 'default'], /--kind is required/);
    await say(['--kind', 'pay'], /--mode is required/);
    await say(['--kind', 'pay', '--mode', 'custom', '--drop-1d', '101', '--drop-7d', '2'], /--drop-1d must be a percentage from 0 to 100/);
    await say(['--kind', 'pay', '--mode', 'custom', '--drop-1d', '1', '--drop-7d', '1e3'], /--drop-7d must be a percentage from 0 to 100/);
});

test('DY_TRANSPORT never turns a write into an HTTP write; --transport http is refused with a reason', async () => {
    const ok1 = await thresholdRun(['--kind', 'pay', '--mode', 'default'], fresh(), { env: { DY_TRANSPORT: 'http' } });
    assert.equal(ok1.code, 0, ok1.err);
    const platform = stage(() => { throw new Error('nothing may be asked'); });
    const r = await run(['compass', 'product-thresholds-set', ...PAY_CUSTOM, '--execute', '--transport', 'http', '--session-file', 'x'], platform);
    assert.equal(r.code, 2);
    assert.match(r.err, /--transport http is not available for this write command/);
    assert.equal(platform.box.made, 0);
});

// ---- the fixture, the helper and the help -----------------------------------------------------------------------------------

test('the fixture tells its fields apart — four numbers and two flags, every one its own value — and the reader puts each where it belongs', () => {
    const s = fresh();
    const numbers = [s.pay.oneDay, s.pay.sevenDays, s.flow.oneDay, s.flow.sevenDays];
    assert.equal(new Set(numbers).size, 4);
    assert.notEqual(s.pay.customized, s.flow.customized);
    const read = thresholdsOf(thresholdsAnswer(s));
    assert.deepEqual(read, { pay: { customized: false, oneDay: 11, sevenDays: 12 }, flow: { customized: true, oneDay: 21, sevenDays: 22 } });
    assert.equal(productThresholdsSet.stateText(read.pay), 'default');
    assert.equal(productThresholdsSet.stateText(read.flow), 'custom:21:22');
    assert.deepEqual(productThresholdsSet.writeBody(read.pay, read.flow).data, {
        abnormal_threshold_1d: 11, abnormal_threshold_7d: 12, use_customize: false, abnormal_threshold_product_show_1d: 21, abnormal_threshold_product_show_7d: 22, use_customize_product_show: true,
    });
});

test('readThresholds: one GET over an open transport, checked — and a changed answer is SCHEMA_MISMATCH', async () => {
    const platform = stage(thresholdPlatform(fresh()));
    const t = platform.make();
    assert.deepEqual(await readThresholds(t), { pay: { customized: false, oneDay: 11, sevenDays: 12 }, flow: { customized: true, oneDay: 21, sevenDays: 22 } });
    t.close();
    assert.equal(platform.sent.length, 1);
    const broken = stage(() => ok({ abnormal_threshold_1d: 1 }));
    const t2 = broken.make();
    await assert.rejects(() => readThresholds(t2), /SCHEMA_MISMATCH/);
    t2.close();
    assert.equal(broken.box.closed, 1);
});

test('help names the platform function, the state change, the restore, the transport rule and what was not verified — and is a WRITE command\'s first line', () => {
    const h = productThresholdsSet.help;
    assert.match(h.split('\n')[0], /^dy compass product-thresholds-set — .* \(WRITE: a preview unless --execute\)$/);
    assert.doesNotMatch(h, /STAGED/);
    assert.match(h, /POST \/compass_api\/shop\/product_card\/common\/set_abnormal_threshold/);
    assert.match(h, /Platform function:/);
    assert.match(h, /State change:/);
    assert.match(h, /Restore: the same command with the state this run read first/);
    assert.match(h, /Exact for a kind that was custom/);
    assert.match(h, /A kind that was on the recommendation goes back to the recommendation, but the numbers stored beside its flag are then the ones this run wrote, not the ones read/);
    assert.match(h, /restoreNote/);
    assert.match(h, /wayBackExact/);
    assert.doesNotMatch(h, /Restore: reversible/, 'it is not reversible to the exact state in one run, and the help does not say it is');
    assert.match(h, /--transport http is refused/);
    assert.match(h, /grade B/);
    assert.match(h, /real execution not authorized and never done/);
    assert.match(h, /VERIFIED_SUCCESS/);
    assert.match(h, /CHANGED_WITH_SIDE_EFFECT/);
    assert.match(h, /--execute/);
    assert.match(h, /not a delete/);
    for (const flag of ['--kind', '--mode', '--drop-1d', '--drop-7d', '--from']) assert.match(h, new RegExp(flag));
    assert.equal(Object.hasOwn(productThresholdsSet.options, 'execute'), true);
    assert.equal(Object.hasOwn(productThresholdsSet.options, 'agreement'), false, 'a setting with two kinds is not a list of ids: its agreement is the flags');
});

// ---- through the REAL page transport (a stand-in for the debugging connection: nothing is opened, no browser is reached) ----------------

test('over the real page transport: the request handed to the page is the derived one, the write is labelled "write" in the ledger, the connection is closed', async () => {
    const state = fresh();
    const handle = thresholdPlatform(state);
    const lines = [];
    const r = await throughRealPage(['product-thresholds-set', ...PAY_CUSTOM, '--execute', '--expect-shop-id', SHOP], (u, p) => handle({ url: u, body: p.body, method: p.method }, 0), lines);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.json().items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.t.asked.map((p) => `${p.method} ${new URL(p.url).pathname}`), [
        `GET ${IDENTITY_PATH}`, `GET ${THRESHOLD_GET_PATH}`, `GET ${THRESHOLD_GET_PATH}`, `POST ${THRESHOLD_SET_PATH}`, `GET ${THRESHOLD_GET_PATH}`,
    ]);
    const write = r.t.asked[3];
    assert.equal(write.url, `https://compass.jinritemai.com${THRESHOLD_SET_PATH}`, 'no query field of ours');
    assert.equal(write.body, BODY_PAY_CUSTOM);
    assert.deepEqual(write.headers.map(([k, v]) => `${k}: ${v}`), ['Content-Type: application/json', 'x-e2e-platform: compass', 'Agw-Js-Conv: str']);
    assert.equal(write.withCredentials, false);
    assert.deepEqual(lines.map((l) => [l.method, l.purpose, l.answered]), [['GET', 'identity-precheck', true], ['GET', 'request', true], ['GET', 'request', true], ['POST', 'write', true], ['GET', 'request', true]]);
    assert.equal(r.t.requests, 5);
    assert.equal(r.t.closedConn, 1, 'the connection is closed when the run ends');
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.equal(r.json().transport.kind, 'page');
});

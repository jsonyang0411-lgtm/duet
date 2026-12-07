import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { AsyncResource } from 'node:async_hooks';
import { SITE_COMMANDS } from '../src/cli.mjs';
import * as campaignDetail from '../src/commands/qianchuan/campaign-detail.mjs';
import {
    MAX_PLANS, OPERATION_PATH, OPT_TYPES, buildPlanWrite, operationBody, operationCaller, parseOperationAnswer, planWriteParts, qcAuthHeaders, randomKey,
} from '../src/commands/qianchuan/plan-common.mjs';
import * as planBudget from '../src/commands/qianchuan/plan-budget.mjs';
import * as planDelete from '../src/commands/qianchuan/plan-delete.mjs';
import * as planRename from '../src/commands/qianchuan/plan-rename.mjs';
import * as planRoi from '../src/commands/qianchuan/plan-roi.mjs';
import * as planSwitch from '../src/commands/qianchuan/plan-switch.mjs';
import { DELIVERY_DELETED, OPT_TYPE_NAMES, OPT_TYPE_SYSTEM_PAUSED, SYSTEM_PAUSED_TEXT, lockReason, planStateFrom, readPlanState, switchText, unclassifiedReason } from '../src/commands/qianchuan/plan-state.mjs';
import { SITES } from '../src/sites.mjs';
import { sendWrite } from '../src/write-plan.mjs';
import { A, AAVID, B, GFVERSION, OFF, ON, SHOP, WRITE_PATHS, detailOf, fresh, pageFactory, plan, platform, raw, runCommand } from './qianchuan-plan-helpers.mjs';

// The shared read side and the shared request / answer helpers of the plan-lifecycle write commands. The detail answers here have the
// captured shape of ad-detail-plus (adDetailInfo with the operation flags); every value is made up.

const stateOf = (over, id = A) => planStateFrom(detailOf(id, plan(over)), id, 'x');

test('plan-state: the switch is adOptType (0 on, 1 off, 4 系统暂停); any other code is an unknown state, never on or off; a missing or mistyped one is SCHEMA_MISMATCH', () => {
    assert.equal(stateOf({ ...ON }).switch, 'on');
    assert.equal(stateOf({ ...OFF }).switch, 'off');
    assert.equal(OPT_TYPE_SYSTEM_PAUSED, 4);
    assert.equal(SYSTEM_PAUSED_TEXT, '(系统暂停: adOptType 4)');
    assert.equal(stateOf({ adOptType: 4, adDeliveryType: 52, adDeliveryName: '系统暂停' }).switch, '(系统暂停: adOptType 4)');
    assert.equal(stateOf({ adOptType: -1 }).switch, '(unknown: adOptType -1)');
    assert.equal(stateOf({ adOptType: 7 }).switch, '(unknown: adOptType 7)');
    assert.equal(switchText(0), 'on');
    assert.equal(switchText(1), 'off');
    assert.equal(switchText(4), '(系统暂停: adOptType 4)');
    for (const bad of [undefined, null, '0', 0.5, true, [0], {}]) {
        for (const field of ['adOptType', 'marGoal']) {
            const json = detailOf(A, plan());
            if (bad === undefined) delete json.data.adDetailInfo[field]; else json.data.adDetailInfo[field] = bad;
            assert.throws(() => planStateFrom(json, A, 'x'), new RegExp(`SCHEMA_MISMATCH.*${field}`), `${field} ${JSON.stringify(bad)}`);
        }
    }
});

test('plan-state reads every field from ITS OWN place: one answer in which no two small codes agree', () => {
    // adOptType 1, marGoal 2, budgetMode -1, budgetModeView 1001 — four different codes; the text fields differ too
    const s = stateOf({
        ...OFF, marGoal: 2, budgetMode: -1, budgetModeView: 1001, name: '测试计划Z', budget: '1234500', smartBidType: 0, ecpRoi2Goal: 3.25,
        modifyTime: '1789500123', adDeliveryType: 7, adDeliveryName: '预算耗尽',
    });
    assert.deepEqual(
        [s.adOptType, s.marGoal, s.budgetMode, s.budgetModeView, s.name, s.budget, s.smartBidType, s.ecpRoi2Goal, s.modifyTime, s.adDeliveryType, s.adDeliveryName],
        [1, 2, -1, 1001, '测试计划Z', '1234500', 0, 3.25, '1789500123', 7, '预算耗尽'],
    );
    assert.equal(s.deleted, false);
    assert.equal(s.id, A);
    // a value that is not a scalar is compared as its JSON text, so a change in it cannot hide
    const odd = detailOf(A, plan());
    odd.data.adDetailInfo.smartBidType = { a: 1 };
    assert.equal(planStateFrom(odd, A, 'x').smartBidType, '{"a":1}');
    const noRoi = detailOf(A, plan());
    delete noRoi.data.adDetailInfo.ecpRoi2Goal;
    assert.equal(planStateFrom(noRoi, A, 'x').ecpRoi2Goal, null, 'a field the plan does not have is null, not undefined');
});

test('plan-state: the two locks and the invalid-material flag each come from their own operation, true and false both', () => {
    const both = (editable, budgetEditable) => stateOf({ editable, lockMessage: '开关不可用', budgetEditable, budgetLockMessage: '预算不可改' });
    const a = both(true, false);
    assert.deepEqual([a.editable, a.lockedBecause, a.budgetEditable, a.budgetLockedBecause], [true, null, false, '预算不可改']);
    const b = both(false, true);
    assert.deepEqual([b.editable, b.lockedBecause, b.budgetEditable, b.budgetLockedBecause], [false, '开关不可用', true, null]);
    assert.equal(stateOf({ hasInvalidMaterial: true }).hasInvalidMaterial, true);
    assert.equal(stateOf({ hasInvalidMaterial: false }).hasInvalidMaterial, false);
    // no operation block at all: the locks are unknown (null), never "editable"
    const bare = detailOf(A, plan());
    delete bare.data.adDetailInfo.operation;
    const s = planStateFrom(bare, A, 'x');
    assert.deepEqual([s.editable, s.budgetEditable, s.hasInvalidMaterial], [null, null, null]);
    // a flag that is not true / false is a changed answer
    const odd = detailOf(A, plan());
    odd.data.adDetailInfo.operation.optStatusOperation.hasUniPromInvalidMaterial = 'yes';
    assert.throws(() => planStateFrom(odd, A, 'x'), /SCHEMA_MISMATCH.*hasUniPromInvalidMaterial/);
});

test('plan-state: the ROI goal fields each come from their own place — the goal, deepExternalAction, the cost items and the third lock', () => {
    const s = stateOf({ smartBidType: 0, ecpRoi2Goal: 3.25, deepExternalAction: 576, overallRoiCostItems: [7, 3], roiEditable: false, roiLockMessage: 'ROI锁', editable: true, budgetEditable: true });
    assert.deepEqual([s.ecpRoi2Goal, s.deepExternalAction, s.overallRoiCostItems, s.roiEditable, s.roiLockedBecause], [3.25, 576, [7, 3], false, 'ROI锁']);
    assert.deepEqual([s.editable, s.budgetEditable], [true, true], 'the other two locks are not the ROI one');
    const u = stateOf({ roiEditable: true, editable: false, lockMessage: '开关锁', budgetEditable: false, budgetLockMessage: '预算锁' });
    assert.deepEqual([u.roiEditable, u.roiLockedBecause, u.editable, u.lockedBecause, u.budgetEditable, u.budgetLockedBecause], [true, null, false, '开关锁', false, '预算锁']);
    // absent: null, never a made-up value
    const bare = detailOf(A, plan());
    for (const f of ['deepExternalAction', 'overallRoiCostItems']) delete bare.data.adDetailInfo[f];
    delete bare.data.adDetailInfo.operation.roi2GoalOperation;
    const b = planStateFrom(bare, A, 'x');
    assert.deepEqual([b.deepExternalAction, b.overallRoiCostItems, b.roiEditable, b.roiLockedBecause], [null, null, null, null]);
    // the items are a list or nothing; a copy, so nothing that reads it can change the answer
    const odd = detailOf(A, plan());
    odd.data.adDetailInfo.overallRoiCostItems = 'x';
    assert.throws(() => planStateFrom(odd, A, 'x'), /SCHEMA_MISMATCH.*overallRoiCostItems/);
});

test('plan-state: a plan reads as deleted exactly when adDeliveryType is the page\'s Delete (4)', () => {
    assert.equal(DELIVERY_DELETED, 4);
    for (const [type, deleted] of [[4, true], [0, false], [5, false], [45, false], [14, false], ['4', false], [null, false]]) {
        const json = detailOf(A, plan());
        json.data.adDetailInfo.adDeliveryType = type;
        assert.equal(planStateFrom(json, A, 'x').deleted, deleted, String(type));
    }
});

test('unclassifiedReason names only the page\'s own AdOptType entries; adOptType 4 (系统暂停) is allowed only with allowSystemPaused; a code sent as text never reaches Object.prototype', () => {
    assert.equal(unclassifiedReason(0), null);
    assert.equal(unclassifiedReason(1), null);
    assert.equal(unclassifiedReason(4, { allowSystemPaused: true }), null);
    assert.match(unclassifiedReason(4), /adOptType 4 \(系统暂停 \/ UniPromDisable in the page's AdOptType enum\).*--to off.*--to on/);
    assert.match(unclassifiedReason(5), /adOptType 5 \(SystemDisable in the page's AdOptType enum\), neither on \(0\) nor off \(1\)/);
    assert.match(unclassifiedReason(5, { allowSystemPaused: true }), /adOptType 5 \(SystemDisable in the page's AdOptType enum\)/);
    assert.match(unclassifiedReason(-1), /\(Unknown in the page's AdOptType enum\)/);
    assert.doesNotMatch(unclassifiedReason(9), /in the page's AdOptType enum/, 'a code nobody knows has no name');
    for (const odd of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
        assert.doesNotMatch(unclassifiedReason(odd), /in the page's AdOptType enum/, odd);
    }
    assert.deepEqual(Object.keys(OPT_TYPE_NAMES).sort(), ['-1', '2', '3', '4', '5']);
});

test('plan-state reads with the request campaign-detail sends (one GET: adid, aavid, gfversion) and nothing else', async () => {
    const detailFactory = pageFactory(() => detailOf(A, plan()));
    const detail = await runCommand(['--id', A], campaignDetail, 'campaign-detail', detailFactory);
    assert.equal(detail.code, 0, detail.err);
    const stateFactory = pageFactory(() => detailOf(A, plan()));
    const t = stateFactory.make(SITES.qianchuan);
    const state = await readPlanState(t, { aavid: AAVID, gfversion: GFVERSION }, A);
    t.close();
    assert.equal(state.switch, 'on');
    assert.deepEqual(stateFactory.sent.map((s) => [s.method, s.url, s.body]), detailFactory.sent.map((s) => [s.method, s.url, s.body]),
        'the same method, URL and (no) body as qianchuan campaign-detail');
});

test('operationBody: ONE plan is the row switch\'s body (objectID then type), two to ten are the batch bar\'s (type then objectID, isBatch true); the count and the optType are checked', () => {
    assert.deepEqual(operationBody([A], OPT_TYPES.pause), { objects: [{ objectID: A, type: 1 }], optType: 2 });
    assert.equal(JSON.stringify(operationBody([A], OPT_TYPES.enable)), `{"objects":[{"objectID":"${A}","type":1}],"optType":1}`);
    assert.equal(JSON.stringify(operationBody([A], OPT_TYPES.delete)), `{"objects":[{"objectID":"${A}","type":1}],"optType":3}`);
    assert.equal(JSON.stringify(operationBody([A, B], OPT_TYPES.pause)), `{"objects":[{"type":1,"objectID":"${A}"},{"type":1,"objectID":"${B}"}],"optType":2,"isBatch":true}`);
    assert.equal(operationBody(Array.from({ length: MAX_PLANS }, (_, i) => String(i + 1)), 1).objects.length, MAX_PLANS);
    assert.throws(() => operationBody([], 1), /takes 1 to 10 plan ids/);
    assert.throws(() => operationBody(Array.from({ length: MAX_PLANS + 1 }, (_, i) => String(i + 1)), 1), /takes 1 to 10 plan ids/);
    assert.throws(() => operationBody('1', 1), /takes 1 to 10 plan ids/);
    for (const bad of [0, 4, -1, '1', null, undefined, 1.5]) assert.throws(() => operationBody([A], bad), /not an optType this tool knows/, String(bad));
    assert.deepEqual(OPT_TYPES, { enable: 1, pause: 2, delete: 3 });
    assert.equal(operationCaller(1), 'row');
    assert.equal(operationCaller(2), 'batch-bar');
    assert.equal(OPERATION_PATH, '/ad/api/pmc/v1/batch_update_operation');
});

test('buildPlanWrite: a POST with the account in the query only, the JSON content type without a charset, the request layer\'s signature over the text that is sent, and a body that never names the account', () => {
    const parts = planWriteParts({ aavid: AAVID, gfversion: GFVERSION }, OPERATION_PATH, operationBody([A], 2));
    assert.deepEqual(parts, { method: 'POST', path: OPERATION_PATH, query: { aavid: AAVID, gfversion: GFVERSION }, body: { objects: [{ objectID: A, type: 1 }], optType: 2 } });
    const built = buildPlanWrite(parts, { now: 1789500000000, key: 'abcd1234' });
    assert.equal(built.method, 'POST');
    assert.equal(new URL(built.url).pathname, OPERATION_PATH);
    assert.deepEqual([...new URL(built.url).searchParams], [['aavid', AAVID], ['gfversion', GFVERSION]]);
    assert.equal(built.body, JSON.stringify({ objects: [{ objectID: A, type: 1 }], optType: 2 }));
    assert.equal(built.bodyType, 'json');
    assert.deepEqual(built.headers, [['Content-Type', 'application/json'], ['qc-date', '1789500000000'], ['qc-key', 'abcd1234'], ['qc-auth', 'aa64c2669a740afd53099dbcbbd5fbc2']],
        'a known answer: the md5 of the upper-cased signed text, pinned');
    assert.equal(built.body.includes(AAVID), false);
    // a tab without gfversion sends the account alone
    assert.deepEqual(planWriteParts({ aavid: AAVID, gfversion: null }, OPERATION_PATH, {}).query, { aavid: AAVID });
    // without the test hooks the signature is fresh and still the page's formula
    const fresh1 = buildPlanWrite(parts);
    const h = Object.fromEntries(fresh1.headers);
    const text = [h['qc-key'], [fresh1.body, 'POST', OPERATION_PATH, h['qc-date']].join('M#N'), h['qc-key']].join('X&Y').toUpperCase();
    assert.equal(h['qc-auth'], crypto.createHash('md5').update(text).digest('hex'));
});

test('a csrf value on the account (once qianchuanContext can return one) rides along invisibly and becomes the X-CSRFToken header — never part of the plain data, its JSON or what is printed', () => {
    const token = 'FAKE-CSRF-TOKEN-VALUE';
    const parts = planWriteParts({ aavid: AAVID, gfversion: GFVERSION, csrf: token }, OPERATION_PATH, operationBody([A], 2));
    assert.deepEqual(Object.keys(parts), ['method', 'path', 'query', 'body']);
    assert.equal(JSON.stringify(parts).includes(token), false);
    assert.equal(parts.csrf, token, 'but buildPlanWrite can read it');
    const built = buildPlanWrite(parts, { now: 1789500000000, key: 'abcd1234' });
    assert.deepEqual(built.headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth', 'X-CSRFToken']);
    assert.equal(Object.fromEntries(built.headers)['X-CSRFToken'], token);
    assert.equal(built.url.includes(token) || built.body.includes(token), false, 'not in the URL or the body');
    assert.equal(Object.fromEntries(built.headers)['qc-auth'], 'aa64c2669a740afd53099dbcbbd5fbc2', 'the signature does not cover headers');
    for (const none of [undefined, null, '', 12, {}]) {
        const p = planWriteParts({ aavid: AAVID, gfversion: GFVERSION, csrf: none }, OPERATION_PATH, operationBody([A], 2));
        assert.equal(p.csrf, undefined, String(none));
        assert.equal(buildPlanWrite(p).headers.some(([k]) => k === 'X-CSRFToken'), false, String(none));
    }
});

test('qcAuthHeaders is the page\'s signature: the text key X&Y body M#N METHOD M#N path M#N date X&Y key, upper-cased, md5; its inputs are checked', () => {
    assert.deepEqual(qcAuthHeaders({ method: 'post', path: '/x/y', bodyText: '{}', now: 1, key: '0a0a0a0a' }), { 'qc-date': '1', 'qc-key': '0a0a0a0a', 'qc-auth': 'c49c3d24119e9f4460ccd5539341f83c' });
    const by = (over) => qcAuthHeaders({ method: 'POST', path: '/x/y', bodyText: '{"a":1}', now: 5, key: 'k1k1k1k1', ...over })['qc-auth'];
    for (const over of [{ method: 'PUT' }, { path: '/x/z' }, { bodyText: '{"a":2}' }, { now: 6 }, { key: 'k2k2k2k2' }]) assert.notEqual(by(over), by({}), JSON.stringify(over));
    assert.equal(by({ method: 'post' }), by({}), 'the method is upper-cased');
    for (const bad of [{ path: '' }, { path: '/x?y=1' }, { path: 1 }, { bodyText: {} }, { now: -1 }, { now: 1.5 }, { now: '5' }, { key: 'short' }, { key: 'UPPERCAS' }, { key: 'abcdefghi' }]) {
        assert.throws(() => by(bad), TypeError, JSON.stringify(bad));
    }
    // the key the page draws is 8 characters of 0-9a-z, also when a draw is short
    for (const r of [0.5, 0.123456789, 1e-9, 0.9999999999, 0]) assert.match(randomKey(() => r), /^[0-9a-z]{8}$/, String(r));
    assert.match(randomKey(), /^[0-9a-z]{8}$/);
});

test('parseOperationAnswer: flag true acknowledges the object, flag false names it as failed with the platform\'s words, everything the page\'s reader could not use is an anomaly', () => {
    const opts = (ids) => ({ expectedIds: ids, idKind: 'adId', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope: null });
    const ok = parseOperationAnswer({ results: [{ flag: true, object: { objectId: A } }, { flag: false, object: { objectId: B }, error: { errorMessage: '不允许' } }] }, opts([A, B]));
    assert.deepEqual([...ok.acknowledgedIds], [A]);
    assert.equal(ok.failuresById.get(B), '不允许');
    assert.equal(ok.anomalies.length, 0);
    assert.equal(ok.trustworthy, true);
    // a failure without words still names the target as failed (silence is never acceptance)
    const silent = parseOperationAnswer({ results: [{ flag: false, object: { objectId: A } }] }, opts([A]));
    assert.equal(silent.failuresById.get(A), 'unspecified platform error');
    // no results at all acknowledges nobody
    for (const data of [{}, undefined, null, { results: null }]) {
        const none = parseOperationAnswer(data, opts([A]));
        assert.equal(none.acknowledgedIds.size, 0);
        assert.equal(none.anomalies.length, 0);
    }
    // anomalies
    const cases = [
        [{ results: {} }, /results is present but is not a list/], [{ results: [null] }, /not an object/], [{ results: ['x'] }, /not an object/],
        [{ results: [[]] }, /not an object/], [{ results: [{ flag: 'true', object: { objectId: A } }] }, /neither true nor false/],
        [{ results: [{ object: { objectId: A } }] }, /neither true nor false/],
        [{ results: [{ flag: true, object: { objectId: A }, error: { errorMessage: 'x' } }] }, /flag true and also carries an error/],
        [{ results: [{ flag: true, object: { objectId: A } }], isAsync: 'yes' }, /isAsync is present but is not true or false/],
    ];
    for (const [data, words] of cases) {
        const p = parseOperationAnswer(data, opts([A]));
        assert.match(p.anomalies.join('; '), words, JSON.stringify(data));
        assert.equal(p.trustworthy, false, JSON.stringify(data));
    }
    // flag true with error: false / null is clean
    assert.equal(parseOperationAnswer({ results: [{ flag: true, object: { objectId: A }, error: null }], isAsync: false }, opts([A])).anomalies.length, 0);
    // a stranger and a duplicate are the base's anomalies
    assert.match(parseOperationAnswer({ results: [{ flag: true, object: { objectId: B } }] }, opts([A])).anomalies.join(), /not a target of this write/);
    assert.match(parseOperationAnswer({ results: [{ flag: true, object: { objectId: A } }, { flag: true, object: { objectId: A } }] }, opts([A])).anomalies.join(), /more than once/);
    // an id above 2^53 cannot be told apart from its neighbours
    assert.throws(() => parseOperationAnswer({ results: [{ flag: true, object: { objectId: 1000000000000000001 } }] }, opts([A])), /ID_PRECISION_LOST|too large to be read exactly/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The second round of review: the platform's locks, what a help may claim, and the send count every command hands to the write base.

const MODULES = [['plan-switch', planSwitch], ['plan-budget', planBudget], ['plan-delete', planDelete], ['plan-rename', planRename], ['plan-roi', planRoi]];

test('lockReason: a lock that reads exactly false stops a write — it says whose lock it is and why; a lock that is true or unknown (no flag) never does; each of the three locks is read from its own flag', () => {
    assert.equal(lockReason(stateOf({}), 'switch'), null);
    assert.equal(lockReason(stateOf({}), 'budget'), null);
    assert.equal(lockReason(stateOf({}), 'roi'), null);
    const locked = stateOf({ editable: false, lockMessage: '开关锁', budgetEditable: false, budgetLockMessage: '预算锁', roiEditable: false, roiLockMessage: 'ROI锁' });
    assert.match(lockReason(locked, 'switch'), /^the platform locks the on\/off switch of this plan \(operation\.optStatusOperation\.editable false: 开关锁\); the plan table disables it for such a plan/);
    assert.match(lockReason(locked, 'budget'), /^the platform locks the daily budget edit of this plan \(operation\.budgetEditOperation\.editable false: 预算锁\); the plan table disables it/);
    assert.match(lockReason(locked, 'roi'), /^the platform locks the ROI goal edit of this plan \(operation\.roi2GoalOperation\.editable false: ROI锁\); the plan table disables it/);
    // each lock is its own: another lock being false says nothing about this one
    const onlyBudget = stateOf({ budgetEditable: false, budgetLockMessage: '预算锁' });
    assert.deepEqual(['switch', 'budget', 'roi'].map((k) => lockReason(onlyBudget, k) !== null), [false, true, false]);
    const onlyRoi = stateOf({ roiEditable: false, roiLockMessage: 'ROI锁' });
    assert.deepEqual(['switch', 'budget', 'roi'].map((k) => lockReason(onlyRoi, k) !== null), [false, false, true]);
    const onlySwitch = stateOf({ editable: false, lockMessage: '开关锁' });
    assert.deepEqual(['switch', 'budget', 'roi'].map((k) => lockReason(onlySwitch, k) !== null), [true, false, false]);
    // no reason given is said so
    assert.match(lockReason(stateOf({ editable: false, lockMessage: '' }), 'switch'), /editable false, no reason given\)/);
    // unknown is not a lock: no operation block at all, or a flag that is null (not true / false)
    const bare = detailOf(A, plan());
    delete bare.data.adDetailInfo.operation;
    const none = planStateFrom(bare, A, 'x');
    assert.deepEqual(['switch', 'budget', 'roi'].map((k) => lockReason(none, k)), [null, null, null]);
    const nulls = stateOf({ editable: null, budgetEditable: null, roiEditable: null });
    assert.deepEqual(['switch', 'budget', 'roi'].map((k) => lockReason(nulls, k)), [null, null, null]);
    // the kind is one of the three
    for (const bad of ['nothing', 'constructor', '__proto__', undefined, null]) assert.throws(() => lockReason(stateOf({}), bad), /no lock called/, String(bad));
});

test('plan-state: the platform\'s lock reasons are platform text — a run of six or more digits in them (an account or shop id the platform repeats) is masked, the plan\'s own id stays — for all three locks', () => {
    const said = `账户${AAVID}已冻结，店铺${SHOP}，计划${A}`;
    const s = stateOf({ editable: false, lockMessage: said, budgetEditable: false, budgetLockMessage: said, roiEditable: false, roiLockMessage: said });
    for (const because of [s.lockedBecause, s.budgetLockedBecause, s.roiLockedBecause]) assert.equal(because, `账户<digits>已冻结，店铺<digits>，计划${A}`);
    for (const k of ['switch', 'budget', 'roi']) assert.doesNotMatch(lockReason(s, k), new RegExp(`${AAVID}|${SHOP}`), k);
    // words without digits, and a lock that is not one, are left alone
    assert.equal(stateOf({ editable: false, lockMessage: '计划审核中，暂不可操作' }).lockedBecause, '计划审核中，暂不可操作');
    assert.equal(stateOf({ editable: true, lockMessage: said }).lockedBecause, null);
});

test('every plan command\'s help words the X-CSRFToken statement so that it stays true — sent only when the account context carries the cookie\'s value, qc-sid never — and claims no state of a shared file that no test holds', () => {
    for (const [name, mod] of MODULES) {
        const flat = mod.help.replace(/\s+/g, ' ');
        assert.match(flat, /X-CSRFToken \(a cookie the page copies into a header\) is sent only when the account context carries the cookie's value, and qc-sid is never sent/, name);
        assert.doesNotMatch(flat, /which it does not yet/, name);
    }
});

test('every plan command marked registered in its current verification header exists in the production registry', () => {
    for (const [name] of MODULES) {
        const head = fs.readFileSync(new URL(`../src/commands/qianchuan/${name}.mjs`, import.meta.url), 'utf8').split('\n').slice(0, 12).join('\n');
        assert.ok(Object.hasOwn(SITE_COMMANDS.qianchuan, name), `${name}: the header says it is registered, and src/cli.mjs does not register it`);
        assert.match(head, /CURRENT VERIFICATION \(2026-10-10\): registered; offline regression plus the authorized real runs of docs\/VALIDATION\.md sections \d/, name);
        const flat = head.replace(/\n\/\/ ?/g, ' '); // the header's lines run on: "NOT run for\n// real:" is one phrase
        assert.match(flat, /NOT run for real: /, `${name}: the header says what was not run for real`);
        assert.doesNotMatch(flat, /Other variants remain unverified/, `${name}: the 2026-09-30 sentence was overtaken by the runs of sections 21 to 44`);
    }
});

test('every plan command hands its write count to the write base (`attempts: () => writeAttempts(t)`): a write request made AROUND sendWrite — the count moves, no sendWrite call is on the run\'s record — is never reported as "nothing was sent", though the page also said it could not start the request', async () => {
    const NEW = '测试计划新';
    const table = [
        ['plan-switch', planSwitch, ['--id', A, '--to', 'off', '--execute'], plan()],
        ['plan-budget', planBudget, ['--id', A, '--to', '120', '--execute'], plan()],
        ['plan-delete', planDelete, ['--id', A, '--execute'], plan()],
        ['plan-rename', planRename, ['--id', A, '--to', NEW, '--execute'], plan()],
        ['plan-roi', planRoi, ['--id', A, '--to', '2.6', '--execute'], plan({ smartBidType: 0, ecpRoi2Goal: 2.5 })],
    ];
    assert.deepEqual(table.map(([name]) => name), MODULES.map(([name]) => name), 'every plan command is in this table');
    for (const [name, mod, argv, p] of table) {
        const run = async (rogue) => {
            const base = platform(fresh('ok', { [A]: p }));
            const outside = new AsyncResource('outside-the-send-scope'); // made before the run: what it runs is not part of the run's send scope
            const ref = {};
            const factory = pageFactory((req) => {
                if (!WRITE_PATHS.includes(req.url.pathname)) return base(req);
                // a write request counted by sendWrite, but not made by the command's send(): the count moves, the run's record does not
                if (rogue) outside.runInAsyncScope(() => { sendWrite(ref.factory.transports[0], null, {}).catch(() => {}); });
                return raw({ sent: false, error: 'could not create the request: Failed to execute open on XMLHttpRequest' });
            });
            ref.factory = factory;
            const r = await runCommand(argv, mod, name, factory);
            assert.equal(factory.closed, factory.made, name);
            return r;
        };
        // the control: the page could not start the write, nothing else happened — provably not sent
        const control = (await run(false)).json();
        assert.equal(control.items[0].outcome, 'FAILED', name);
        assert.equal(control.items[0].notSent, true, name);
        assert.equal(control.platformWrites, 0, name);
        // a count that moved by more than the record holds: nothing is claimed as "not sent"
        const rogue = await run(true);
        const res = rogue.json();
        assert.equal(res.items[0].outcome, 'INDETERMINATE', `${name}: ${res.items[0].detail}`);
        assert.notEqual(res.items[0].notSent, true, name);
        assert.equal(res.platformWrites, 1, name);
        assert.equal(rogue.code, 1, name);
    }
});

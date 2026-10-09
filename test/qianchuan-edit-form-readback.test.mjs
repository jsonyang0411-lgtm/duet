import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as planEditProducts from '../src/commands/qianchuan/plan-edit-products.mjs';
import * as planEditFormAigc from '../src/commands/qianchuan/plan-edit-form-aigc.mjs';
import * as planEditQcpx from '../src/commands/qianchuan/plan-edit-qcpx.mjs';
import * as planEditStart from '../src/commands/qianchuan/plan-edit-start.mjs';
import { PLATFORM_DERIVED } from '../src/commands/qianchuan/edit-form-body.mjs';
import { APPEARED_KEYS_LONG_WAIT_NOTE, APPEARED_KEYS_WAITS_MS, FORM_EVIDENCE, appearedKeysPause, readBackSummary, transientPaths } from '../src/commands/qianchuan/edit-form-write.mjs';
import { READ_BACK_WAITS_MS } from '../src/commands/qianchuan/read-back.mjs';
import { interruptRegistry, runInterruptHooks } from '../src/interrupt.mjs';
import {
    DETAIL, NOW, P2, PLAN, UPDATE, formPlan, fresh, item, makeGo, noSecrets, otherWritesOf, pageFactory, raw, runAt, updatesOf,
} from './qianchuan-edit-form-helpers.mjs';

// The read-back of the whole-plan edit commands when the plan reads differently from the first read by KEYS THAT APPEARED. The first real runs (2026-10-09, docs/VALIDATION.md
// section 35) called two such cases a side effect: (1) after the FIRST update of a plan the detail carried two keys it had not had (audienceCoverageCount, an empty
// creativeSetting.creativeKeywords) and kept them; (2) the read made at once after another update carried a group of four keys (audience.age / audienceType / district /
// locationType) that an independent read 20 s later no longer had. The waits are injected (never real); the fake platform's detailPatch says what each read after the write shows.
// Every id, name and number here is made up.

const COMMANDS = [
    { name: 'plan-edit-products', module: planEditProducts, argv: ['--id', PLAN, '--add', P2] },
    { name: 'plan-edit-form-aigc', module: planEditFormAigc, argv: ['--id', PLAN, '--to', 'off'] },
    { name: 'plan-edit-qcpx', module: planEditQcpx, argv: ['--id', PLAN, '--to', 'off'] },
    { name: 'plan-edit-start', module: planEditStart, argv: ['--id', PLAN, '--to', '2026-10-12'] },
];
const goOf = (c) => makeGo(c.module, c.name);
const WAITS = [...APPEARED_KEYS_WAITS_MS];

/** The group of four keys the read made at once after the second real update carried (scalars: four paths). */
const GROUP = { age: 0, audienceType: 0, district: 'all', locationType: 0 };
const GROUP_PATHS = ['adDetailInfo.audience.age', 'adDetailInfo.audience.audienceType', 'adDetailInfo.audience.district', 'adDetailInfo.audience.locationType'];
const addGroup = (data) => { data.adDetailInfo.audience = { ...GROUP }; };
const addDerived = (data) => { data.adDetailInfo.audienceCoverageCount = '1234567'; data.adDetailInfo.creativeSetting.creativeKeywords = []; };
const DERIVED_PATHS = ['adDetailInfo.audienceCoverageCount', 'adDetailInfo.creativeSetting.creativeKeywords'];
/** A patch that applies to the first `n` reads after the write only. */
const firstReads = (n, patch) => (data, k) => { if (k <= n) patch(data); };
/** Every read after the write. */
const everyRead = (patch) => (data) => patch(data);
const withPatch = (patch, over = {}) => fresh({ detailPatch: patch, ...over });
/** The reads of the plan after the write, from what the platform saw. */
const readsAfterWrite = (r) => r.seen.slice(r.seen.indexOf(UPDATE) + 1);

test('the shared schedule: the three waits every patient read-back makes and a fourth of 10 s (22.5 s, five reads at most); the declarations of the keys seen live, frozen, with their reasons', () => {
    assert.deepEqual(WAITS, [2500, 4000, 6000, 10000]);
    assert.ok(Object.isFrozen(APPEARED_KEYS_WAITS_MS));
    assert.deepEqual(WAITS.slice(0, READ_BACK_WAITS_MS.length), [...READ_BACK_WAITS_MS], 'the first three are the shared ones');
    assert.ok(Object.isFrozen(PLATFORM_DERIVED));
    assert.deepEqual(PLATFORM_DERIVED.map((d) => [d.path, d.shape]), [['adDetailInfo.audienceCoverageCount', 'digits only (quoted text or a whole number)'], ['adDetailInfo.creativeSetting.creativeKeywords', 'an empty list']]);
    for (const d of PLATFORM_DERIVED) {
        assert.match(d.why, /docs\/VALIDATION\.md section 35/, d.path);
        assert.ok(d.why.length > 60, d.path);
    }
});

test('LIVE CASE 1: the first save of a plan through the edit form leaves audienceCoverageCount and an empty creativeKeywords in its detail — set aside as derived, never a side effect; no wait; the next run (the keys are in its first read) sees nothing new', async () => {
    for (const c of COMMANDS) {
        const state = fresh({ write: 'derived' });
        const r = await goOf(c)([...c.argv, '--execute'], state);
        assert.equal(r.code, 0, `${c.name}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', c.name);
        const rb = r.json().readBack;
        assert.deepEqual(rb.derived.map((d) => d.path), ['adDetailInfo.audienceCoverageCount', 'adDetailInfo.creativeSetting.creativeKeywords'], c.name);
        assert.equal(rb.derivedCount, 2);
        assert.ok(rb.derived.every((d) => /docs\/VALIDATION\.md section 35/.test(d.why)), 'each with its reason');
        assert.deepEqual([rb.unexpected, rb.unexpectedCount, rb.unexpectedNewKeysCount, rb.transient, rb.transientCount], [[], 0, 0, [], 0], c.name);
        assert.deepEqual([rb.reads, rb.readsAfterSeconds.length], [1, 1], 'one read: nothing was waited for');
        assert.deepEqual(r.waits, []);
        assert.equal(readsAfterWrite(r).length, 1);
        assert.doesNotMatch(JSON.stringify(rb), /1234567/, 'paths only, never values');
        // they stay: the plan holds them now, and the next write on it has them in its first read
        assert.equal(state.plans[PLAN].derivedKeys, true);
    }
    // the first real run's own case: plan-edit-qcpx --to on, the plan's QCPX off
    const state = fresh({ plans: { [PLAN]: formPlan({ qcpxMode: 1 }) }, write: 'derived' });
    const first = await makeGo(planEditQcpx, 'plan-edit-qcpx')(['--id', PLAN, '--to', 'on', '--execute'], state);
    assert.equal(item(first).outcome, 'VERIFIED_SUCCESS');
    assert.equal(first.json().readBack.derivedCount, 2);
    const second = await makeGo(planEditQcpx, 'plan-edit-qcpx')(['--id', PLAN, '--to', 'off', '--execute'], state);
    assert.equal(item(second).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([second.json().readBack.derivedCount, second.json().readBack.unexpectedCount, second.json().readBack.reads], [0, 0, 1], 'they were there before this write: nothing appeared');
    assert.deepEqual(second.waits, []);
});

test('LIVE CASE 2: a group of four keys in the read made at once and gone from the next — one wait, a second read, VERIFIED_SUCCESS; the group is listed as transient with the read that last had it; nothing else is said about them', async () => {
    for (const c of COMMANDS) {
        const r = await goOf(c)([...c.argv, '--execute'], withPatch(firstReads(1, addGroup)));
        assert.equal(r.code, 0, `${c.name}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', c.name);
        assert.deepEqual(r.waits, [2500], c.name);
        assert.equal(readsAfterWrite(r).length, 2);
        assert.deepEqual(readsAfterWrite(r), [DETAIL, DETAIL]);
        const rb = r.json().readBack;
        assert.deepEqual(rb.transient, GROUP_PATHS.map((path) => ({ path, lastSeenInRead: 1 })), c.name);
        assert.equal(rb.transientCount, 4);
        assert.deepEqual([rb.unexpected, rb.unexpectedCount, rb.unexpectedNewKeysCount, rb.derived, rb.derivedCount, rb.reads], [[], 0, 0, [], 0, 2], c.name);
        assert.equal(updatesOf(r).length, 1, 'the write is never sent again');
        assert.deepEqual(otherWritesOf(r), []);
        assert.doesNotMatch(item(r).detail, /ALSO changed|moved as well/, 'not a side effect');
        assert.doesNotMatch(r.err, /the write was answered, but after \d+ reads/, 'the long-wait note is for the waits past the shared ones');
        noSecrets(r);
    }
});

test('the derived keys are judged at the LAST read, not at the first: keys that first show up at a later read are set aside by that read (the row\'s fingerprint leaves out the last read\'s derived keys) and the first read\'s group is transient; keys declared at an earlier read that are in another shape at the last one are a side effect', async () => {
    const qcpx = COMMANDS[2];
    // read 1 has the group only; every read after it has the two derived keys only
    const late = await goOf(qcpx)([...qcpx.argv, '--execute'], withPatch((d, k) => { if (k === 1) addGroup(d); else addDerived(d); }));
    assert.equal(late.code, 0, late.err);
    assert.equal(item(late).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(late.waits, [2500], 'one wait: the second read has nothing unexpected left');
    assert.equal(readsAfterWrite(late).length, 2);
    const rb = late.json().readBack;
    assert.deepEqual(rb.derived.map((d) => d.path), DERIVED_PATHS);
    assert.equal(rb.derivedCount, 2);
    assert.deepEqual(rb.transient, GROUP_PATHS.map((path) => ({ path, lastSeenInRead: 1 })));
    assert.deepEqual([rb.unexpected, rb.unexpectedCount, rb.unexpectedNewKeysCount, rb.reads], [[], 0, 0, 2]);
    assert.doesNotMatch(item(late).detail, /ALSO changed|moved as well/, 'not a side effect');
    assert.equal(updatesOf(late).length, 1);
    // read 1 has the count in the declared shape next to the group; every later read has it as text that is not digits: the last read judges, and the key is still there
    const turned = await goOf(qcpx)([...qcpx.argv, '--execute'], withPatch((d, k) => { if (k === 1) { addGroup(d); d.adDetailInfo.audienceCoverageCount = '1234567'; } else d.adDetailInfo.audienceCoverageCount = 'many'; }));
    assert.equal(turned.code, 1, turned.err);
    assert.equal(item(turned).outcome, 'CHANGED_WITH_SIDE_EFFECT', 'declared at read 1 does not mean declared at the last read');
    assert.match(item(turned).detail, /the requested change applied, but this write ALSO changed 1 field\(s\) that were not part of it — everyOtherAdDetailField: /);
    const tb = turned.json().readBack;
    assert.deepEqual([tb.unexpected, tb.derived, tb.reads, turned.waits], [['adDetailInfo.audienceCoverageCount'], [], 5, WAITS]);
    assert.deepEqual(tb.transient, GROUP_PATHS.map((path) => ({ path, lastSeenInRead: 1 })), 'the group went; the count did not');
    assert.equal(updatesOf(turned).length, 1);
});

test('the group gone only at a later read: waits 2.5 → 4 → 6 → 10 s as needed; five reads is the bound — a group that is still there in the fifth is a side effect as before; the long-wait note is said once, when the fourth wait begins, and not at all when the group goes before it', async () => {
    const aigc = makeGo(planEditFormAigc, 'plan-edit-form-aigc');
    const notes = (r) => (r.err.match(/the write was answered, but after 4 reads of the plan/g) ?? []).length;
    // the group is in the first `n` reads: it is gone at read n + 1, after n waits
    for (const n of [1, 2, 3, 4]) {
        const said = [];
        const r = await aigc([...COMMANDS[1].argv, '--execute'], withPatch(firstReads(n, addGroup)), { onSleep: (ms, err) => said.push([ms, /after 4 reads of the plan/.test(err)]) });
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', `gone at read ${n + 1}`);
        assert.deepEqual(r.waits, WAITS.slice(0, n), `gone at read ${n + 1}`);
        assert.equal(r.json().readBack.reads, n + 1);
        assert.equal(readsAfterWrite(r).length, n + 1);
        // the note: before the fourth wait begins, once
        assert.equal(notes(r), n >= 4 ? 1 : 0, `n = ${n}`);
        assert.deepEqual(said.map(([, noted]) => noted), WAITS.slice(0, n).map((_, i) => i >= 3), `the note is already said when the fourth wait begins and not before (n = ${n})`);
    }
    // still there in the fifth read — the last the schedule allows
    const said = [];
    const r = await aigc([...COMMANDS[1].argv, '--execute'], withPatch(everyRead(addGroup)), { onSleep: (ms, err) => said.push([ms, /after 4 reads of the plan/.test(err)]) });
    assert.equal(r.code, 1, r.err);
    assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(r.waits, WAITS);
    assert.equal(readsAfterWrite(r).length, 5, 'one read more than there are waits');
    const rb = r.json().readBack;
    assert.deepEqual(rb.unexpected, GROUP_PATHS);
    assert.deepEqual([rb.unexpectedCount, rb.unexpectedNewKeysCount, rb.transientCount, rb.reads], [4, 4, 0, 5]);
    assert.equal(notes(r), 1, 'said once');
    assert.deepEqual(said.map(([, noted]) => noted), [false, false, false, true]);
    assert.ok(r.err.includes(`note: ${APPEARED_KEYS_LONG_WAIT_NOTE}`));
    assert.equal(updatesOf(r).length, 1);
    // gone only at the sixth read: the bound holds, the verdict is the last read's
    const late = await aigc([...COMMANDS[1].argv, '--execute'], withPatch(firstReads(5, addGroup)));
    assert.equal(item(late).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.equal(readsAfterWrite(late).length, 5);
});

test('the long-wait note: what it says (the reads, the waiting, that the write is not sent again, what a Ctrl-C does), computed from the schedule', () => {
    assert.match(APPEARED_KEYS_LONG_WAIT_NOTE, /^the write was answered, but after 4 reads of the plan \(12\.5 s of waiting\) the read-back still shows keys the plan did not have before the write \(nothing that was there has changed\)/);
    assert.match(APPEARED_KEYS_LONG_WAIT_NOTE, /Reading on — reads only, the write is not sent again: at most 1 more read and 10 s more of waiting, 22\.5 s in all\./);
    assert.match(APPEARED_KEYS_LONG_WAIT_NOTE, /Stopped now \(Ctrl-C\), the run ends with no result: the write WAS sent — read the plan \(qianchuan plan-edit-detail\) before acting, and do not send the write again\.$/);
});

test('a REAL side effect hidden among appeared keys is still one: a value that changed in the same read is judged at once (no wait), with every unexpected path named', async () => {
    for (const c of COMMANDS) {
        const r = await goOf(c)([...c.argv, '--execute'], withPatch(everyRead((data) => { addGroup(data); data.adDetailInfo.budget = '45600000'; })));
        assert.equal(r.code, 1, `${c.name}: ${r.err}`);
        assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT', c.name);
        assert.deepEqual(r.waits, [], 'a changed value is not waited on');
        assert.equal(readsAfterWrite(r).length, 1);
        const rb = r.json().readBack;
        assert.deepEqual(rb.unexpected, ['adDetailInfo.audience.age', 'adDetailInfo.audience.audienceType', 'adDetailInfo.audience.district', 'adDetailInfo.audience.locationType', 'adDetailInfo.budget']);
        assert.deepEqual([rb.unexpectedCount, rb.unexpectedNewKeysCount, rb.transientCount, rb.reads], [5, 4, 0, 1], 'four of the five are new keys; the fifth is a value that changed');
        assert.doesNotMatch(JSON.stringify(rb), /45600000/, 'paths only');
    }
    // a key that went, with new keys: judged at once too
    const gone = await goOf(COMMANDS[2])([...COMMANDS[2].argv, '--execute'], withPatch(everyRead((data) => { addGroup(data); delete data.adDetailInfo.productNewOpen; })));
    assert.equal(item(gone).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(gone.waits, []);
    assert.ok(gone.json().readBack.unexpected.includes('adDetailInfo.productNewOpen'));
    assert.equal(gone.json().readBack.unexpectedNewKeysCount, 4);
});

test('a real side effect that is itself a key that appeared: it is there after the group has gone — read until the schedule ends, the group is transient, the key is not', async () => {
    for (const c of COMMANDS) {
        const r = await goOf(c)([...c.argv, '--execute'], withPatch((data, k) => { data.adDetailInfo.platformNote = 'x'; if (k === 1) addGroup(data); }));
        assert.equal(r.code, 1, `${c.name}: ${r.err}`);
        assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT', c.name);
        assert.deepEqual(r.waits, WAITS, 'new keys only: read on while any is there');
        const rb = r.json().readBack;
        assert.deepEqual(rb.unexpected, ['adDetailInfo.platformNote']);
        assert.deepEqual(rb.transient, GROUP_PATHS.map((path) => ({ path, lastSeenInRead: 1 })));
        assert.deepEqual([rb.unexpectedCount, rb.unexpectedNewKeysCount, rb.transientCount, rb.reads], [1, 1, 4, 5]);
        assert.equal(updatesOf(r).length, 1);
    }
});

test('a transient key that STAYS is a side effect, exactly as before: the read count is the schedule\'s, the verdict the last read\'s, and nothing is called transient', async () => {
    for (const c of COMMANDS) {
        const r = await goOf(c)([...c.argv, '--execute'], withPatch(everyRead(addGroup)));
        assert.equal(r.code, 1, `${c.name}: ${r.err}`);
        assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT', c.name);
        assert.match(item(r).detail, /the requested change applied, but this write ALSO changed 1 field\(s\) that were not part of it — everyOtherAdDetailField: /);
        assert.deepEqual(r.waits, WAITS);
        const rb = r.json().readBack;
        assert.deepEqual([rb.reads, rb.transient, rb.transientCount, rb.unexpected], [5, [], 0, GROUP_PATHS], c.name);
        assert.equal(updatesOf(r).length, 1, 'never sent again');
    }
});

test('the count is declared as digits, quoted or not: the record of the first live run says "a string of digits" without saying whether the text was quoted, so a whole number is set aside too — and nothing that is not plain digits', async () => {
    const qcpx = makeGo(planEditQcpx, 'plan-edit-qcpx');
    const run = (patch, over) => qcpx(['--id', PLAN, '--to', 'off', '--execute'], withPatch(patch, over));
    const asNumber = await run(everyRead((d) => { d.adDetailInfo.audienceCoverageCount = 1234567; d.adDetailInfo.creativeSetting.creativeKeywords = []; }));
    assert.equal(asNumber.code, 0, asNumber.err);
    assert.equal(item(asNumber).outcome, 'VERIFIED_SUCCESS');
    const rb = asNumber.json().readBack;
    assert.deepEqual(rb.derived.map((d) => d.path), ['adDetailInfo.audienceCoverageCount', 'adDetailInfo.creativeSetting.creativeKeywords']);
    assert.deepEqual([rb.unexpected, rb.unexpectedCount, rb.reads, asNumber.waits], [[], 0, 1, []], 'set aside at once: no wait');
    assert.doesNotMatch(JSON.stringify(rb), /1234567/, 'paths only, never values');
    // a whole number that is zero is a count too; a number that is not a whole non-negative one is not
    const zero = await run(everyRead((d) => { d.adDetailInfo.audienceCoverageCount = 0; }));
    assert.equal(item(zero).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(zero.json().readBack.derived.map((d) => d.path), ['adDetailInfo.audienceCoverageCount']);
    for (const [label, value] of [['negative', -5], ['fractional', 1.5], ['too large for a plain number (JSON writes it with an exponent)', 1e21]]) {
        const r = await run(everyRead((d) => { d.adDetailInfo.audienceCoverageCount = value; }));
        assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT', label);
        assert.deepEqual(r.json().readBack.unexpected, ['adDetailInfo.audienceCoverageCount'], label);
        assert.deepEqual([r.json().readBack.derived, r.waits], [[], WAITS], `${label}: a new key that is read on`);
    }
});

test('what is declared is declared in the shape seen: another shape, a changed value or a key that went is a setting that moved', async () => {
    const qcpx = makeGo(planEditQcpx, 'plan-edit-qcpx');
    const run = (patch, over) => qcpx(['--id', PLAN, '--to', 'off', '--execute'], withPatch(patch, over));
    // appeared in another shape: not derived → a new key that is waited on, and a side effect when it stays
    for (const [label, patch, paths] of [
        ['audienceCoverageCount as text that is not digits', everyRead((d) => { d.adDetailInfo.audienceCoverageCount = '12 345'; }), ['adDetailInfo.audienceCoverageCount']],
        ['audienceCoverageCount as an empty text', everyRead((d) => { d.adDetailInfo.audienceCoverageCount = ''; }), ['adDetailInfo.audienceCoverageCount']],
        ['audienceCoverageCount as null', everyRead((d) => { d.adDetailInfo.audienceCoverageCount = null; }), ['adDetailInfo.audienceCoverageCount']],
        ['creativeKeywords with a keyword in it', everyRead((d) => { d.adDetailInfo.creativeSetting.creativeKeywords = ['kw']; }), ['adDetailInfo.creativeSetting.creativeKeywords[0]']],
        ['creativeKeywords as an empty object', everyRead((d) => { d.adDetailInfo.creativeSetting.creativeKeywords = {}; }), ['adDetailInfo.creativeSetting.creativeKeywords']],
        ['creativeKeywords as null', everyRead((d) => { d.adDetailInfo.creativeSetting.creativeKeywords = null; }), ['adDetailInfo.creativeSetting.creativeKeywords']],
        ['the same keys in another place', everyRead((d) => { d.adDetailInfo.autoManageCmd.audienceCoverageCount = '1'; d.adDetailInfo.creativeSetting.proceduralKeywords = []; }),
            ['adDetailInfo.autoManageCmd.audienceCoverageCount', 'adDetailInfo.creativeSetting.proceduralKeywords']],
    ]) {
        const r = await run(patch);
        assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT', label);
        assert.deepEqual(r.json().readBack.unexpected, paths, label);
        assert.deepEqual(r.json().readBack.derived, [], label);
        assert.deepEqual(r.waits, WAITS, `${label}: new keys are read on`);
    }
    // there before the write and changed by it: a value that moved, judged at once
    const changedDigits = await run(everyRead((d) => { d.adDetailInfo.audienceCoverageCount = '7654321'; }), { plans: { [PLAN]: formPlan({ derivedKeys: true }) } });
    assert.equal(item(changedDigits).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(changedDigits.json().readBack.unexpected, ['adDetailInfo.audienceCoverageCount']);
    assert.deepEqual([changedDigits.json().readBack.unexpectedNewKeysCount, changedDigits.waits], [0, []]);
    // gone after the write: a key that went is a setting that moved, judged at once
    const gone = await run(everyRead((d) => { delete d.adDetailInfo.audienceCoverageCount; delete d.adDetailInfo.creativeSetting.creativeKeywords; }), { plans: { [PLAN]: formPlan({ derivedKeys: true }) } });
    assert.equal(item(gone).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(gone.json().readBack.unexpected, ['adDetailInfo.audienceCoverageCount', 'adDetailInfo.creativeSetting.creativeKeywords']);
    assert.deepEqual([gone.json().readBack.unexpectedNewKeysCount, gone.waits, gone.json().readBack.derived], [0, [], []]);
    // an empty list that had something put in it is a list that changed: its members are new keys (read on), and the verdict is the last read's
    const filled = await run(everyRead((d) => { d.adDetailInfo.creativeSetting.creativeKeywords = ['kw']; }), { plans: { [PLAN]: formPlan({ derivedKeys: true }) } });
    assert.equal(item(filled).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(filled.json().readBack.unexpected, ['adDetailInfo.creativeSetting.creativeKeywords', 'adDetailInfo.creativeSetting.creativeKeywords[0]']);
    // the declared keys next to a real change: derived are set aside, the change is the only unexpected path
    const mixed = await run(everyRead((d) => { addDerived(d); d.adDetailInfo.budget = '45600000'; }));
    assert.equal(item(mixed).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(mixed.json().readBack.unexpected, ['adDetailInfo.budget']);
    assert.equal(mixed.json().readBack.derivedCount, 2);
    assert.deepEqual(mixed.waits, []);
    // the declared keys next to other new keys: the derived are set aside at every read, the others are waited on
    const next = await run((d, k) => { addDerived(d); if (k === 1) addGroup(d); });
    assert.equal(item(next).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual([next.waits, next.json().readBack.derivedCount, next.json().readBack.transientCount], [[2500], 2, 4]);
});

test('an empty container that gets content is a key that appeared (its leaf goes when its first member comes), and one that is emptied is not', async () => {
    const aigc = makeGo(planEditFormAigc, 'plan-edit-form-aigc');
    // the platform keeps the group as an empty object before the write: the read at once fills it, a later read has it empty again
    const before = formPlan({ extraInfo: { audience: {} } });
    const r = await aigc([...COMMANDS[1].argv, '--execute'], withPatch(firstReads(1, addGroup), { plans: { [PLAN]: before } }));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, [2500]);
    assert.deepEqual(r.json().readBack.transient.map((t) => t.path), ['adDetailInfo.audience', ...GROUP_PATHS], 'the container\'s own leaf goes with its first member');
    // the other way round: a container that held members and is empty now has lost keys
    const held = formPlan({ extraInfo: { audience: { ...GROUP } } });
    const emptied = await aigc([...COMMANDS[1].argv, '--execute'], withPatch(everyRead((d) => { d.adDetailInfo.audience = {}; }), { plans: { [PLAN]: held } }));
    assert.equal(item(emptied).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.deepEqual(emptied.waits, [], 'keys that went are judged at once');
    assert.deepEqual(emptied.json().readBack.unexpectedNewKeysCount, 0);
});

test('a key that changes by itself and APPEARS stays a self-changing path — that is judged before the rule for keys that appeared: a delivery hint put into the empty list, a flag next to the permission flags — no new key, nothing unexpected, no wait', async () => {
    for (const c of COMMANDS) {
        const r = await goOf(c)([...c.argv, '--execute'], withPatch(everyRead((d) => {
            d.adDetailInfo.adDeliveryHints = [{ hint: 'x' }];
            d.adDetailInfo.operation.copyOperation.reason = 'x';
            d.adDetailInfo.operation.newOperation = { editable: true };
        })));
        assert.equal(r.code, 0, `${c.name}: ${r.err}`);
        assert.equal(item(r).outcome, 'VERIFIED_SUCCESS', c.name);
        assert.deepEqual(r.waits, [], `${c.name}: not a key nobody declared, so nothing to wait for`);
        assert.equal(readsAfterWrite(r).length, 1);
        const rb = r.json().readBack;
        assert.deepEqual([rb.unexpected, rb.unexpectedCount, rb.unexpectedNewKeysCount, rb.derived, rb.transient, rb.reads], [[], 0, 0, [], [], 1], c.name);
        // (the fake platform stamps modifyTime on every update: that one is self-changing too, and not what this test is about)
        assert.deepEqual(rb.selfChanging.map((s) => s.path).filter((path) => path !== 'adDetailInfo.modifyTime'), [
            'adDetailInfo.adDeliveryHints', 'adDetailInfo.adDeliveryHints[0].hint', 'adDetailInfo.operation.copyOperation.reason', 'adDetailInfo.operation.newOperation.editable',
        ], c.name);
        assert.equal(rb.selfChangingCount, rb.selfChanging.length, 'none cut off');
        assert.ok(rb.selfChanging.every((s) => typeof s.why === 'string' && s.why.length > 0), 'each with its reason');
        assert.equal(updatesOf(r).length, 1);
    }
});

test('nothing is waited for after the platform REFUSED the write (nothing applied), for a preview, for a plan that needs no write, for a blocked plan; a clean read-back is one read', async () => {
    for (const c of COMMANDS) {
        const go = goOf(c);
        const refused = await go([...c.argv, '--execute'], withPatch(everyRead(addGroup), { write: 'refuse' }));
        assert.deepEqual(refused.waits, [], `${c.name}: a refusal is not waited for`);
        assert.equal(readsAfterWrite(refused).length, 1);
        assert.equal(refused.json().readBack.reads, 1);
        const preview = await go(c.argv, withPatch(everyRead(addGroup)));
        assert.deepEqual([preview.waits, preview.json().readBack, preview.seen.includes(UPDATE)], [[], undefined, false]);
        const clean = await go([...c.argv, '--execute'], fresh());
        assert.deepEqual(clean.waits, []);
        assert.deepEqual([clean.json().readBack.reads, clean.json().readBack.readsAfterSeconds.length], [1, 1]);
        assert.equal(readsAfterWrite(clean).length, 1);
    }
    // a plan that needs no write: no request but the first read
    const same = await goOf(COMMANDS[2])(['--id', PLAN, '--to', 'on', '--execute'], withPatch(everyRead(addGroup)));
    assert.equal(item(same).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual([same.seen, same.waits, same.json().readBack], [[DETAIL], [], undefined]);
});

test('the answer that was lost (the write may or may not have applied) is read back the same way: the transient group goes, and the row is not told that a field it did not touch moved', async () => {
    for (const c of COMMANDS) {
        const r = await goOf(c)([...c.argv, '--execute'], withPatch(firstReads(1, addGroup), { write: 'lost' }));
        assert.equal(item(r).outcome, 'OBSERVED_DESIRED_STATE', c.name);
        assert.doesNotMatch(item(r).detail, /moved as well/, c.name);
        assert.deepEqual(r.waits, [2500]);
        assert.equal(r.json().readBack.transientCount, 4);
        assert.equal(updatesOf(r).length, 1);
    }
});

test('a read that fails in the middle of the waits ends the verification, not the facts: the first read stays the result\'s read-back, the row says the verification failed, and a wall stops the run (76) — the write was sent once', async () => {
    const broken = (answer) => withPatch(everyRead(addGroup), { detailBroken: (id, n) => (n === 4 ? answer : undefined) });
    // the n-th adDetail answer overall: 1 first read, 2 right before the send, 3 the first read-back, 4 the second
    const shape = await goOf(COMMANDS[2])([...COMMANDS[2].argv, '--execute'], broken({ status_code: 0, message: 'success', data: { adDetailInfo: { id: PLAN } } }));
    assert.equal(item(shape).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(shape).detail, /verification read failed/);
    assert.deepEqual(shape.waits, [2500]);
    assert.equal(shape.json().readBack.reads, 1, 'the reads that came in');
    assert.deepEqual(shape.json().readBack.unexpected, GROUP_PATHS);
    assert.equal(updatesOf(shape).length, 1);
    const wall = await goOf(COMMANDS[2])([...COMMANDS[2].argv, '--execute'], broken(raw({ sent: true, status: 429, text: '{}', headerNames: [] })));
    assert.equal(wall.code, 76);
    assert.match(item(wall).detail, /verification read stopped/);
    assert.equal(wall.json().readBack.reads, 1);
    assert.equal(updatesOf(wall).length, 1);
});

test('WHAT IS SENT does not change: with and without keys that appear in the read-back, every request up to and including the update is the same, the update is sent once, and what follows is the same read of the plan', async () => {
    const strip = (factory) => factory.sent.map((s) => ({ method: s.method, url: s.url, path: s.path, query: s.query, body: s.body, headerNames: s.headers.map(([k]) => k) }));
    for (const c of COMMANDS) {
        const go = goOf(c);
        const plain = await go([...c.argv, '--execute'], fresh());
        for (const [label, patch] of [['a group that goes', firstReads(2, addGroup)], ['a group that stays', everyRead(addGroup)], ['the derived keys', everyRead(addDerived)]]) {
            const other = await go([...c.argv, '--execute'], withPatch(patch));
            const a = strip(plain.factory);
            const b = strip(other.factory);
            const ia = a.findIndex((s) => s.path.endsWith('/ad/update'));
            const ib = b.findIndex((s) => s.path.endsWith('/ad/update'));
            assert.equal(ia, ib, `${c.name}, ${label}: the update comes at the same place`);
            assert.deepEqual(b.slice(0, ib + 1), a.slice(0, ia + 1), `${c.name}, ${label}: every request up to and including the update is the same`);
            assert.ok(b.slice(ib + 1).every((s) => s.method === 'GET' && s.path.endsWith('/ad/adDetail')), `${c.name}, ${label}: after the update, reads of the plan only`);
            assert.deepEqual(new Set(b.slice(ib + 1).map((s) => s.url)), new Set(a.slice(ia + 1).map((s) => s.url)), 'the same read');
            assert.equal(b.filter((s) => s.method === 'POST' && s.path.endsWith('/ad/update')).length, 1);
            assert.deepEqual(otherWritesOf(other), []);
        }
    }
});

test('an interrupt in the waits is what it is in every patient read-back: no hook of the run is registered while it waits (the write\'s window closed when its answer came), so bin/dy.mjs\'s generic line is all it says — at each of the four waits', async () => {
    for (const c of COMMANDS) {
        const base = interruptRegistry().hooks.length;
        const atWaits = [];
        const onSleep = async (ms) => {
            const lines = [];
            await runInterruptHooks(50, (text) => lines.push(text)); // what bin/dy.mjs runs on a signal, after its generic line
            atWaits.push({ ms, hooks: interruptRegistry().hooks.length - base, lines });
        };
        const r = await goOf(c)([...c.argv, '--execute'], withPatch(everyRead(addGroup)), { onSleep });
        assert.equal(item(r).outcome, 'CHANGED_WITH_SIDE_EFFECT', c.name);
        assert.deepEqual(atWaits, WAITS.map((ms) => ({ ms, hooks: 0, lines: [] })), `${c.name}: at every wait no hook, nothing said`);
        assert.equal(interruptRegistry().hooks.length, base, `${c.name}: nothing is left registered after the run`);
    }
});

test('appearedKeysPause: ctx.sleep where there is one, the real sleep (cdp.mjs) where there is not; the note is said by the fourth call only, once, through ctx.note', async () => {
    const slept = [];
    const noted = [];
    const pause = appearedKeysPause({ sleep: async (ms) => { slept.push(ms); }, note: (m) => noted.push(m) });
    for (const ms of WAITS) await pause(ms);
    await pause(1);
    assert.deepEqual(slept, [...WAITS, 1]);
    assert.deepEqual(noted, [`note: ${APPEARED_KEYS_LONG_WAIT_NOTE}`]);
    // one counter per run
    const other = appearedKeysPause({ sleep: async () => {}, note: (m) => noted.push(m) });
    for (const ms of WAITS.slice(0, 3)) await other(ms);
    assert.equal(noted.length, 1, 'a second run starts counting again');
    // no ctx.sleep and no ctx.note: the real sleep, here for 0 ms; nothing to say it with
    const real = appearedKeysPause({});
    for (let i = 0; i < 5; i += 1) await real(0);
});

test('readBack.readsAfterSeconds: the seconds from the write\'s answer to each read, to 0.1 s (the clock is the test\'s and moves by the waits, and by 0.7 s inside the write itself, which is not counted); the first read is at once; an answer that was lost starts the clock too', async () => {
    let clock = NOW;
    const onSleep = (ms) => { clock += ms + 40; };
    const state = withPatch(firstReads(2, addGroup), { onUpdate: () => { clock += 700; } });
    const r = await goOf(COMMANDS[1])([...COMMANDS[1].argv, '--execute'], state, { now: () => clock, onSleep });
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.json().readBack.readsAfterSeconds, [0, 2.5, 6.6], 'waited 2.54 and 4.04 s: 2.54 → 2.5, 6.58 → 6.6; the 0.7 s of the write itself is before the answer');
    assert.equal(r.json().readBack.reads, 3);
    // the connection dropped after the write was handed over: the error ends the wait for the answer, and that is when the clock starts
    let lostClock = NOW;
    const lost = await goOf(COMMANDS[1])([...COMMANDS[1].argv, '--execute'], withPatch(firstReads(1, addGroup), { write: 'lost', onUpdate: () => { lostClock += 900; } }),
        { now: () => lostClock, onSleep: (ms) => { lostClock += ms; } });
    assert.deepEqual(lost.json().readBack.readsAfterSeconds, [0, 2.5]);
});

test('transientPaths and readBackSummary on their own: paths that were unexpected or derived in an earlier read and are neither in the last; the last read that had each; lists cut at 50 and counted', () => {
    const j = (unexpected = [], derived = [], over = {}) => ({ intended: [], selfChanging: [], derived, unexpected, newKeys: unexpected, ...over });
    assert.deepEqual(transientPaths([]), []);
    assert.deepEqual(transientPaths([{ judged: j(['a']) }]), [], 'one read: nothing can have gone');
    assert.deepEqual(transientPaths([{ judged: j(['a', 'b']) }, { judged: j(['b']) }]), [{ path: 'a', lastSeenInRead: 1 }]);
    assert.deepEqual(transientPaths([{ judged: j(['a', 'b']) }, { judged: j(['a']) }, { judged: j(['b']) }]), [{ path: 'a', lastSeenInRead: 2 }], 'a path that was there at read 2 and is gone at read 3');
    assert.deepEqual(transientPaths([{ judged: j(['a'], ['d']) }, { judged: j([], []) }]), [{ path: 'a', lastSeenInRead: 1 }, { path: 'd', lastSeenInRead: 1 }], 'a derived key that went is transient too');
    assert.deepEqual(transientPaths([{ judged: j(['b', 'a']) }, { judged: j([]) }]).map((t) => t.path), ['a', 'b'], 'sorted');
    assert.deepEqual(transientPaths([{ judged: j(['a']) }, { judged: j(['a']) }]), [], 'still there: not transient');
    assert.deepEqual(transientPaths([{ judged: j(['a']) }, { judged: j([], [], {}) }, { judged: j(['a']) }]), [], 'there in the last read: not transient');
    const many = Array.from({ length: 60 }, (_, i) => `p${String(i).padStart(2, '0')}`);
    const reads = [{ judged: j(many), afterSeconds: 0 }, { judged: j([]), afterSeconds: 2.5 }];
    const s = readBackSummary(reads[1].judged, ['adDetailInfo.qcpxMode'], [], reads);
    assert.equal(s.transient.length, 50);
    assert.equal(s.transientCount, 60);
    assert.deepEqual([s.reads, s.readsAfterSeconds], [2, [0, 2.5]]);
    const d = readBackSummary(j([], many.map((p) => `adDetailInfo.audienceCoverageCount${p}`)), [], [], [{ judged: j(), afterSeconds: 0 }]);
    assert.equal(d.derived.length, 50);
    assert.equal(d.derivedCount, 60);
});

test('the help says it, in words that follow the schedule: new keys are told apart, derived are set aside, a transient one is not a side effect, a stay is; a Ctrl-C ends the run with no result and the write was sent', async () => {
    for (const c of COMMANDS) {
        const r = await runAt(['--help'], c.module, c.name, pageFactory(() => ({})));
        const flat = r.out.replace(/\s+/g, ' ');
        assert.match(flat, /The read-back compares EVERY field of adDetail with the first read/);
        assert.match(flat, /A key that APPEARED \(absent before the write, present now\) is told apart: the two the platform adds by itself, as seen live \(audienceCoverageCount, digits only, and an EMPTY creativeSetting\.creativeKeywords; readBack\.derived, each with its reason\), are set aside/);
        assert.match(flat, /when the only unexpected paths are other keys that appeared the plan is read again after 2\.5, 4, 6, 10 s at most \(reads only; the write is never repeated; nothing is waited for after a refusal\)/);
        assert.match(flat, /keys gone from a later read were transient \(readBack\.transient\) and are no side effect, while a value that changed, a key that went, or a key that appeared and is still there at the last read is CHANGED_WITH_SIDE_EFFECT as before/);
        assert.match(flat, /readBack\.reads and readBack\.readsAfterSeconds say how many reads were made and when\. A Ctrl-C in those waits ends the run with no result: the write WAS sent, read the plan \(plan-edit-detail\) before acting/);
    }
});

test('the help does not contradict itself about the real platform: it says what was executed for real (2026-10-09, one plan this tool had made, each of the four commands) and no longer says "never executed against the real platform"; the request grade stays B — nothing of the page\'s own was captured, and seenOnTheWire says that, not whether this tool ran it', async () => {
    for (const c of COMMANDS) {
        const r = await runAt(['--help'], c.module, c.name, pageFactory(() => ({})));
        const flat = r.out.replace(/\s+/g, ' ');
        assert.match(flat, /as seen live/, `${c.name}: the paragraph above says what was seen live`);
        assert.doesNotMatch(flat, /never executed against the real platform/i, c.name);
        assert.doesNotMatch(flat, /no real run (of it )?has been authorized or made/i, c.name);
        assert.match(flat, /Availability: registered and previewable; execution path verified OFFLINE against a fake platform, and executed against the real platform on 2026-10-09 \(docs\/VALIDATION\.md section 35\) on ONE test plan this tool had made itself — a 控成本 商品自选 plan with 智能优选 creatives and one 抖音号 — by each of the four whole-form commands/, c.name);
        assert.match(flat, /\(six updates in all, all accepted by the platform; two of the read-backs called keys that had appeared a side effect, which is what the read-back paragraph above now tells apart\)/, c.name);
        assert.match(flat, /That approval covered that run only: a new real run needs a new written agreement\./, c.name);
        assert.match(flat, /Request grade B \(the page's own code; no request of the page's own has ever been captured — seenOnTheWire in the result's evidence means that, not whether this tool ran it\); the adDetail answer's structure is grade A \(one real answer, names and types only\)\./, c.name);
    }
    // the result's evidence block says the same: grade B, nothing of the page's own on the wire, and the update answer is no longer "never seen"
    assert.equal(FORM_EVIDENCE.grade, 'B');
    assert.equal(FORM_EVIDENCE.seenOnTheWire, false);
    assert.match(FORM_EVIDENCE.basis, /no update request of the page's own has ever been captured/);
    const answer = FORM_EVIDENCE.fields['update answer (status_code 0 and data)'];
    assert.doesNotMatch(answer, /never seen/);
    assert.match(answer, /^B — module 56778 `O`; the first real updates \(2026-10-09, docs\/VALIDATION\.md section 35\) were answered and read as saved forms; the answers themselves are not recorded here$/);
    const preview = await goOf(COMMANDS[2])(COMMANDS[2].argv, fresh());
    assert.deepEqual(preview.json().evidence, JSON.parse(JSON.stringify(FORM_EVIDENCE)), 'a described request carries the evidence block');
});

test('the preview and a blocked plan carry no read-back at all (nothing was written, nothing is read back)', async () => {
    const preview = await goOf(COMMANDS[2])(COMMANDS[2].argv, fresh());
    assert.equal(preview.json().readBack, undefined);
    assert.deepEqual(preview.waits, []);
    const blocked = await goOf(COMMANDS[2])([...COMMANDS[2].argv, '--execute'], fresh({ plans: { [PLAN]: formPlan({ qcpxAllowed: false }) } }));
    assert.equal(blocked.json().readBack, undefined);
    assert.deepEqual(blocked.seen.filter((s) => s === UPDATE), []);
});

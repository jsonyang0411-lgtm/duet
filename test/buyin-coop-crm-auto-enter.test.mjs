import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as autoEnter from '../src/commands/buyin/coop-crm-auto-enter.mjs';
import { SHOP, answered, assertWriteHelp, balanced, envelope, item, postCount, run } from './buyin-coop-harness.mjs';
import { AUTO_GET, AUTO_SAVE, GRAY, crmFake } from './buyin-coop-crm-fake.mjs';

// The 达人库 auto-add settings write (four on/off switches saved as ONE list) against a fake platform that answers the shapes the page's code and the capture show. Every value is made up.

const doIt = (argv, p) => run('coop-crm-auto-enter', autoEnter, argv, p);
const agreement = (targets) => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-crm-')), 'agreement.json');
    fs.writeFileSync(file, JSON.stringify({ targets }));
    return file;
};
const listOf = (a) => a.auto_enter_switch_list.map((e) => [e.switch_type, e.switch_status]);

test('a preview: the gate and the settings are read the way the page reads them, the whole list is printed with the one change, nothing is written', async () => {
    const p = crmFake();
    const r = await doIt(['--set', 'connected=on'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 0);
    assert.deepEqual(p.log, [`GET ${GRAY}`, `GET ${AUTO_GET}`]);
    assert.deepEqual(p.reads[0], { path: GRAY, query: { biz_id: '1' } });
    assert.deepEqual(p.reads[1], { path: AUTO_GET, query: {} });
    const res = r.json();
    assert.deepEqual(res.request, {
        method: 'POST', path: AUTO_SAVE,
        body: { auto_enter_switch_list: [{ switch_type: 1, switch_status: 1 }, { switch_type: 2, switch_status: 1 }, { switch_type: 3, switch_status: 0 }, { switch_type: 4, switch_status: 1 }] },
    });
    assert.deepEqual([item(r, '1').currentValue, item(r, '1').desiredValue, item(r, '1').outcome], ['off', 'on', 'PREVIEW']);
    assert.match(item(r, '1').detail, /switch 1 \(connected, 达人广场建联达人\) is off; once on, creators whose contact details were viewed/);
    assert.match(item(r, '1').detail, /added to the 达人库 in real time, from then on/);
    assert.ok(balanced(r));
});

test('a real write: identity, the gate, the settings, the settings again (the guard), ONE JSON POST of all four switches in ascending order, the read-back — VERIFIED_SUCCESS; the restore sets it back', async () => {
    const p = crmFake();
    const r = await doIt(['--set', 'connected=on', '--execute', '--expect-shop-id', SHOP], p);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', `GET ${GRAY}`, `GET ${AUTO_GET}`, `GET ${AUTO_GET}`, `POST ${AUTO_SAVE}`, `GET ${AUTO_GET}`]);
    assert.deepEqual(listOf(p.writes[0].body), [[1, 1], [2, 1], [3, 0], [4, 1]]);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/json']]);
    assert.deepEqual(Object.keys(p.writes[0].body), ['auto_enter_switch_list']);
    assert.deepEqual(Object.keys(p.writes[0].body.auto_enter_switch_list[0]), ['switch_type', 'switch_status']);
    assert.equal(p.switches[1], 1);
    assert.equal(item(r, '1').outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().transport.identity.verdict, 'MATCH');
    assert.deepEqual(r.json().restore, [{ targetId: '1', to: 'off', from: 'on' }]);
    assert.match(r.json().autoAddNote, /creators already added are not removed/);
    const back = agreement(r.json().restore.map((x) => ({ id: x.targetId, to: x.to, from: x.from })));
    const undone = await doIt(['--agreement', back, '--execute'], p);
    assert.equal(undone.code, 0, undone.err);
    assert.deepEqual(listOf(p.writes[1].body), [[1, 0], [2, 1], [3, 0], [4, 1]]);
    assert.equal(p.switches[1], 0);
    assert.ok(balanced(r) && balanced(undone));
});

test('two switches in one run: ONE request, both read back, the two that were not named are carried with the status they had and watched', async () => {
    const p = crmFake();
    const r = await doIt(['--set', 'sampled=off,connected=on', '--execute'], p);
    assert.equal(r.code, 0, r.err);
    assert.equal(postCount(p), 1);
    assert.deepEqual(listOf(p.writes[0].body), [[1, 1], [2, 1], [3, 0], [4, 0]]);
    assert.deepEqual([item(r, '1').outcome, item(r, '4').outcome], ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
    assert.deepEqual(r.json().items.map((it) => it.targetId), ['1', '4']);
    assert.deepEqual(p.switches, { 1: 1, 2: 1, 3: 0, 4: 0 });
    assert.ok(balanced(r));
});

test('a switch that already reads the requested state needs no change and nothing is sent; an unknown status code blocks that switch only and is carried as it is', async () => {
    const p = crmFake({ switches: { 1: 0, 2: 1, 3: 0, 4: 7 } });
    const same = await doIt(['--set', 'ordered=on', '--execute'], p);
    assert.equal(item(same, '2').outcome, 'NO_CHANGE_NEEDED');
    assert.equal(postCount(p), 0);
    const odd = await doIt(['--set', 'sampled=on,connected=on', '--execute'], p);
    assert.equal(item(odd, '4').outcome, 'FAILED');
    assert.equal(item(odd, '4').notSent, true);
    assert.match(item(odd, '4').detail, /switch 4 reads status 7, a code this command does not know/);
    assert.equal(item(odd, '1').outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(listOf(p.writes[0].body), [[1, 1], [2, 1], [3, 0], [4, 7]], 'the switch it would not touch keeps the code it was read with');
    assert.equal(p.switches[4], 7);
});

test('a config with a fifth switch the command does not know keeps it, in place, in the request; one that lacks a requested switch is "not found" and nothing is sent for it', async () => {
    const five = crmFake({ switches: { 1: 0, 2: 1, 3: 0, 4: 1, 5: 1 } });
    const r = await doIt(['--set', 'connected=on', '--execute'], five);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(listOf(five.writes[0].body), [[1, 1], [2, 1], [3, 0], [4, 1], [5, 1]]);
    assert.equal(five.switches[5], 1);
    const three = crmFake({ switches: { 1: 0, 2: 1, 4: 1 } });
    const missing = await doIt(['--set', 'carted-no-order=on', '--execute'], three);
    assert.equal(item(missing, '3').outcome, 'FAILED');
    assert.equal(item(missing, '3').notSent, true);
    assert.match(item(missing, '3').detail, /do not list switch 3 \(carted-no-order\)/);
    assert.equal(postCount(three), 0);
});

test('the approved state guards it: --from and an agreement; a switch that no longer reads it is STATE_CONFLICT, also when it changes between the first read and the send', async () => {
    const p = crmFake();
    const drift = await doIt(['--set', 'connected=on', '--from', 'connected=on', '--execute'], p);
    assert.equal(item(drift, '1').outcome, 'STATE_CONFLICT');
    assert.match(item(drift, '1').detail, /the approved baseline was on, but this target currently reads off/);
    assert.equal(postCount(p), 0);
    const late = crmFake();
    let reads = 0;
    const original = late.handle;
    late.handle = (payload) => { if (payload.url.includes('conf/auto/get')) { reads += 1; if (reads === 2) late.switches[1] = 1; } return original(payload); };
    const r = await doIt(['--set', 'connected=on', '--from', 'connected=off', '--execute'], late);
    assert.equal(item(r, '1').outcome, 'STATE_CONFLICT');
    assert.match(item(r, '1').detail, /state changed after approval \(approved off, now on\)/);
    assert.equal(postCount(late), 0);
    const viaFile = await doIt(['--agreement', agreement([{ id: '1', to: 'on', from: 'on' }]), '--execute'], crmFake());
    assert.equal(item(viaFile, '1').outcome, 'STATE_CONFLICT');
});

test('the request carries the switches that were not named, so a change of one of them between the read and the send stops the whole run — nothing is sent', async () => {
    const changed = crmFake();
    let reads = 0;
    const original = changed.handle;
    changed.handle = (payload) => { if (payload.url.includes('conf/auto/get')) { reads += 1; if (reads === 2) changed.switches[2] = 0; } return original(payload); };
    const r = await doIt(['--set', 'connected=on', '--execute'], changed);
    assert.equal(r.code, 1);
    assert.equal(item(r, '1').outcome, 'STATE_CONFLICT');
    assert.match(item(r, '1').detail, /the settings changed after they were read \(switch 2 \(ordered\) read 1 at the start and reads 0 now\)/);
    assert.match(item(r, '1').detail, /Nothing was sent/);
    assert.equal(postCount(changed), 0);
    // a switch that is named but needs no change is carried with its old status too: its change is caught the same way (it was read as needing no change, and stays reported so)
    const named = crmFake();
    let n = 0;
    const o2 = named.handle;
    named.handle = (payload) => { if (payload.url.includes('conf/auto/get')) { n += 1; if (n === 2) named.switches[2] = 0; } return o2(payload); };
    const both = await doIt(['--set', 'connected=on,ordered=on', '--execute'], named);
    assert.equal(item(both, '1').outcome, 'STATE_CONFLICT');
    assert.match(item(both, '1').detail, /switch 2 \(ordered\) read 1 at the start and reads 0 now/);
    assert.equal(item(both, '2').outcome, 'NO_CHANGE_NEEDED');
    assert.equal(postCount(named), 0);
    // a switch that appears meanwhile is a change too
    const grown = crmFake();
    let g = 0;
    const o3 = grown.handle;
    grown.handle = (payload) => { if (payload.url.includes('conf/auto/get')) { g += 1; if (g === 2) grown.switches[5] = 1; } return o3(payload); };
    const added = await doIt(['--set', 'connected=on', '--execute'], grown);
    assert.match(item(added, '1').detail, /switch 5 read absent at the start and reads 1 now/);
    assert.equal(postCount(grown), 0);
    for (const x of [r, both, added]) assert.ok(balanced(x));
});

test('the page\'s gate: any scale_status but 1 blocks the run with the platform\'s number in the message', async () => {
    for (const gate of [0, 2]) {
        const p = crmFake({ gate });
        const r = await doIt(['--set', 'connected=on', '--execute'], p);
        assert.equal(item(r, '1').outcome, 'FAILED', `gate ${gate}`);
        assert.equal(item(r, '1').notSent, true);
        assert.match(item(r, '1').detail, new RegExp(`scale_status ${gate}, not 1`));
        assert.equal(postCount(p), 0);
        assert.ok(balanced(r));
    }
});

test('a save that also changes a switch that was not named ends CHANGED_WITH_SIDE_EFFECT, not VERIFIED_SUCCESS', async () => {
    const p = crmFake({ sideEffect: (sent, platform) => { platform.switches[3] = 1; } });
    const r = await doIt(['--set', 'connected=on', '--execute'], p);
    assert.equal(item(r, '1').outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(r, '1').detail, /untouched/);
    assert.equal(r.code, 1);
    assert.ok(balanced(r));
});

test('refusal / lost answer / empty 200 / accepted-not-applied / st / strange part / wall / login / cannot-start end as the framework says', async () => {
    const args = ['--set', 'connected=on', '--execute'];
    const refuse = await doIt(args, crmFake({ write: 'refuse' }));
    assert.equal(item(refuse, '1').outcome, 'FAILED');
    assert.match(item(refuse, '1').detail, /操作失败 <digits>/);
    assert.doesNotMatch(refuse.out + refuse.err, new RegExp(SHOP));
    const lost = await doIt(args, crmFake({ write: 'lost' }));
    assert.equal(item(lost, '1').outcome, 'OBSERVED_DESIRED_STATE');
    const empty = await doIt(args, crmFake({ write: 'empty' }));
    assert.match(item(empty, '1').detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    const ignored = await doIt(args, crmFake({ write: 'ignored' }));
    assert.equal(item(ignored, '1').outcome, 'ACCEPTED_UNVERIFIED');
    const st = await doIt(args, crmFake({ write: 'st' }));
    assert.match(item(st, '1').detail, /st is 2001, not 0/);
    const strange = await doIt(args, crmFake({ write: 'strange' }));
    assert.match(item(strange, '1').detail, /"error_list"/);
    const wall = await doIt(args, crmFake({ write: 'wall' }));
    assert.equal(wall.code, 76);
    const login = await doIt(args, crmFake({ write: 'login' }));
    assert.equal(login.code, 77);
    const unsent = await doIt(args, crmFake({ write: 'unsent' }));
    assert.equal(item(unsent, '1').notSent, true);
    assert.equal(unsent.json().platformWrites, 0);
    for (const r of [refuse, lost, empty, ignored, st, strange, wall, login, unsent]) assert.ok(balanced(r));
});

test('answers that changed shape stop the run before any write: SCHEMA_MISMATCH, nothing sent', async () => {
    const gateBroken = [
        ['data missing', (a) => { delete a.data; }],
        ['data null', (a) => { a.data = null; }],
        ['scale_status missing', (a) => { a.data = {}; }],
        ['scale_status a text', (a) => { a.data.scale_status = '1'; }],
        ['scale_status a fraction', (a) => { a.data.scale_status = 1.5; }],
    ];
    for (const [label, mutate] of gateBroken) {
        const p = crmFake();
        p.override = (payload, url) => {
            if (url.pathname !== GRAY) return undefined;
            const a = { st: 0, code: 0, msg: '', data: { scale_status: 1 } };
            mutate(a);
            return answered(payload, a);
        };
        const r = await doIt(['--set', 'connected=on', '--execute'], p);
        assert.equal(r.code, 1, `gate: ${label}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, `gate: ${label}`);
        assert.equal(postCount(p), 0, `gate: ${label}`);
        assert.ok(balanced(r), `gate: ${label}`);
    }
    const configBroken = [
        ['data missing', (a) => { delete a.data; }],
        ['list missing', (a) => { delete a.data.auto_enter_switch_list; }],
        ['list an object', (a) => { a.data.auto_enter_switch_list = {}; }],
        ['list empty', (a) => { a.data.auto_enter_switch_list = []; }],
        ['entry a number', (a) => { a.data.auto_enter_switch_list[0] = 3; }],
        ['switch_type a text', (a) => { a.data.auto_enter_switch_list[0].switch_type = '1'; }],
        ['switch_type zero', (a) => { a.data.auto_enter_switch_list[0].switch_type = 0; }],
        ['switch_type missing', (a) => { delete a.data.auto_enter_switch_list[0].switch_type; }],
        ['switch_type twice', (a) => { a.data.auto_enter_switch_list[1].switch_type = 1; }],
        ['switch_status a text', (a) => { a.data.auto_enter_switch_list[0].switch_status = 'on'; }],
        ['switch_status missing', (a) => { delete a.data.auto_enter_switch_list[0].switch_status; }],
        ['switch_status null', (a) => { a.data.auto_enter_switch_list[0].switch_status = null; }],
    ];
    for (const [label, mutate] of configBroken) {
        const p = crmFake();
        p.override = (payload, url) => {
            if (url.pathname !== AUTO_GET) return undefined;
            const a = { st: 0, code: 0, msg: '', data: { auto_enter_switch_list: [{ switch_type: 1, switch_status: 0 }, { switch_type: 2, switch_status: 1 }, { switch_type: 3, switch_status: 0 }, { switch_type: 4, switch_status: 1 }], set_status: 1 } };
            mutate(a);
            return answered(payload, a);
        };
        const r = await doIt(['--set', 'connected=on', '--execute'], p);
        assert.equal(r.code, 1, `config: ${label}`);
        assert.match(r.err, /SCHEMA_MISMATCH/, `config: ${label}`);
        assert.equal(postCount(p), 0, `config: ${label}`);
        assert.ok(balanced(r), `config: ${label}`);
    }
});

test('a platform business error on a read, and a login page, are reported as they are and nothing is written', async () => {
    const p = crmFake();
    p.override = (payload, url) => (url.pathname === AUTO_GET ? answered(payload, { st: 5, code: 5, msg: '系统繁忙', data: null }) : undefined);
    const r = await doIt(['--set', 'connected=on', '--execute'], p);
    assert.equal(r.code, 1);
    assert.match(r.err, /PLATFORM_ERROR/);
    assert.equal(postCount(p), 0);
    const gone = crmFake();
    gone.override = (payload, url) => (url.pathname === GRAY ? answered(payload, envelope({}, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录' })) : undefined);
    const login = await doIt(['--set', 'connected=on', '--execute'], gone);
    assert.equal(login.code, 77);
    assert.equal(postCount(gone), 0);
    for (const x of [r, login]) assert.ok(balanced(x));
});

test('usage errors come before any transport is made', async () => {
    const bad = [
        [], ['--set', 'connected'], ['--set', 'connected='], ['--set', '=on'], ['--set', 'connected=maybe'], ['--set', 'unknown=on'], ['--set', 'connected=on,connected=off'],
        ['--set', 'connected=on,'], ['--set', ''], ['--set', 'constructor=on'], ['--set', '__proto__=on'], ['--set', 'toString=on'], ['--set', 'connected=constructor'],
        ['--set', 'connected=on', '--from', 'ordered=off'], ['--set', 'connected=on', '--from', 'connected=maybe'], ['--set', 'connected=on', '--from', 'connected'],
        ['--set', 'connected=on', '--transport', 'http'], ['--from', 'connected=off'],
        ['--agreement', '/nonexistent.json'], ['--agreement', agreement([{ id: '5', to: 'on' }])], ['--agreement', agreement([{ id: '0', to: 'on' }])],
        ['--agreement', agreement([{ id: '1', to: 'maybe' }])], ['--agreement', agreement([{ id: '1', to: 'on', from: 'x' }])], ['--agreement', agreement([{ id: '1', to: 'on' }, { id: '1', to: 'off' }])],
        ['--agreement', agreement([{ id: '1', to: 'on' }]), '--set', 'connected=on'], ['--agreement', agreement([{ id: '1', to: 'on' }]), '--from', 'connected=off'],
        ['--agreement', agreement([{ id: 'constructor', to: 'on' }])],
    ];
    for (const argv of bad) {
        const p = crmFake();
        const r = await doIt(argv, p);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(r.made, 0, argv.join(' '));
        assert.deepEqual(p.log, [], argv.join(' '));
    }
});

test('--help states the platform function, that the whole list is saved, that turning off removes nothing, and what is not verified', () => {
    assert.match(autoEnter.help, /^dy buyin coop-crm-auto-enter — .*\(WRITE: a preview unless --execute\)/);
    assert.match(autoEnter.help, /SaveAutoEnterConf/);
    assert.match(autoEnter.help, /carries ALL four switches/);
    assert.match(autoEnter.help, /creators already added are not removed/);
    assert.match(autoEnter.help, /conf\/gray_scale/);
    assert.match(autoEnter.help, /Not verified/);
    assertWriteHelp(autoEnter.help, 'coop-crm-auto-enter');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as aiRepairAutoApprove from '../src/commands/qianchuan/ai-repair-auto-approve.mjs';
import { ORIGINAL, PATH, SETTING_ID, STATES, requestOf, restoreNoteOf, stateText, switchBody } from '../src/commands/qianchuan/ai-repair-auto-approve.mjs';
import { PATH as STATUS_PATH, autoApproveOf } from '../src/commands/qianchuan/ai-repair-status.mjs';
import {
    AAVID, GFVERSION, OTHER_SHOP, SHOP, assertSignedPost, lostConnection, pageFactory, raw, runCommand, seenOf,
} from './qianchuan-plan-helpers.mjs';
import { identityAnswer } from './qianchuan-write-helpers.mjs';

// The write `qianchuan ai-repair-auto-approve` against a fake 千川 platform behind the REAL page transport. The fake answers the card read as the page reads it:
// off (status 0) in the captured shape (get-repair-pack-info: data { status: 0, inactiveData { newAddMaterialNum, toApproveMaterialNum, toApproveAdNum } }), on
// (status 1) with the page's active block and NO inactive block (HeaderBar reads activeData only when the card is on; never seen on the wire) — or both blocks, as
// a test asks — and the write as the page's callers read it (status_code 0 = done, nothing else read). The request FIDELITY is checked against the page's code:
// { Status: 1, KeepOriginalMaterial } to turn it on, { Status: 0 } to turn it off, account in the query only, the page's qc-* signature. Every number here is made up.

const NAME = 'ai-repair-auto-approve';
const CARD = `POST ${STATUS_PATH}`;
const WRITE = `POST ${PATH}`;

const fresh = (write = 'ok', over = {}) => ({ status: 0, write, lag: 0, bodies: [], reads: 0, shop: SHOP, cardShape: 'page', ...over });
const INACTIVE = { newAddMaterialNum: 1, toApproveMaterialNum: 4, toApproveAdNum: 2 };
const ACTIVE = { todayApproveMaterialNum: 3, todaySuccessApproveAdNum: 1, todaySuccessApproveMaterialNum: 2, todayApproveFailTaskNum: 1 };
/** The card: 'page' — off with the captured inactive block, on with the active block alone (as the page reads it); 'both' — both blocks whatever the status. */
const card = (status, shape = 'page') => ({
    status_code: 0, message: 'success',
    data: { status, ...(shape === 'both' || status !== 1 ? { inactiveData: INACTIVE } : {}), ...(shape === 'both' || status === 1 ? { activeData: ACTIVE } : {}) },
});

function platform(s) {
    let pending = null;
    let lagLeft = 0;
    const apply = (body) => {
        if (s.lag > 0) { pending = body.Status; lagLeft = s.lag; } else s.status = body.Status;
        s.keep = body.KeepOriginalMaterial;
    };
    return ({ url, body }) => {
        const p = url.pathname;
        if (p === '/ad/api/v1/account/user/info') return identityAnswer({ shop: s.shop, aavid: url.searchParams.get('aavid') });
        if (p === STATUS_PATH) {
            s.reads += 1;
            if (s.readBroken) return s.readBroken(s.reads);
            if (pending !== null) {
                if (lagLeft > 0) lagLeft -= 1;
                else { s.status = pending; pending = null; }
            }
            return card(s.status, s.cardShape);
        }
        if (p === PATH) {
            s.bodies.push(body);
            switch (s.write) {
                case 'wall': return raw({ sent: true, status: 429, text: '{}', headerNames: [] });
                case 'login': return { status_code: 40101, message: '登录信息已失效，请重新登录' };
                case 'refuse': return { status_code: 40002, message: '暂不支持开启' };
                case 'ignored': return { status_code: 0, message: 'success' };
                case 'lost': apply(body); throw lostConnection();
                case 'empty': apply(body); return raw({ sent: true, status: 200, text: '', contentType: 'application/json', headerNames: [] });
                default: apply(body); return { status_code: 0, message: 'success' };
            }
        }
        return { status_code: 999, message: `unexpected ${p}` };
    };
}

async function go(argv, s, { csrf = null } = {}) {
    const factory = pageFactory(platform(s), { csrf });
    const r = await runCommand(argv, aiRepairAutoApprove, NAME, factory);
    assert.equal(factory.closed, factory.made, `every transport that was made was closed (${argv.join(' ')})`);
    return { ...r, factory, seen: seenOf(factory), state: s };
}
const item = (r) => r.json().items[0];
const writes = (r) => r.factory.sent.filter((x) => x.path === PATH);
const noSecrets = (r) => assert.doesNotMatch(r.out + r.err, new RegExp(`${AAVID}|${SHOP}|${OTHER_SHOP}`));

test('requestOf: --to on needs --original keep|delete (no default), --to off refuses it; --from is on|off', () => {
    assert.deepEqual(requestOf({ to: 'on', original: 'keep' }), { to: 'on', original: 'keep', from: null });
    assert.deepEqual(requestOf({ to: 'on', original: 'delete', from: 'off' }), { to: 'on', original: 'delete', from: 'off' });
    assert.deepEqual(requestOf({ to: 'off' }), { to: 'off', original: null, from: null });
    assert.throws(() => requestOf({}), /--to is required/);
    assert.throws(() => requestOf({ to: 'yes' }), /--to must be on or off/);
    assert.throws(() => requestOf({ to: 'on' }), /--original keep\|delete is required with --to on/);
    assert.throws(() => requestOf({ to: 'off', original: 'keep' }), /--original applies to --to on only/);
    assert.throws(() => requestOf({ to: 'on', original: 'maybe' }), /--original must be keep or delete/);
    assert.throws(() => requestOf({ to: 'on', original: 'keep', from: 'x' }), /--from must be on or off/);
});

test('switchBody is the page\'s literal body; stateText reads 0 as off, 1 as on and blocks anything else', () => {
    assert.equal(JSON.stringify(switchBody('on', 'keep')), '{"Status":1,"KeepOriginalMaterial":true}');
    assert.equal(JSON.stringify(switchBody('on', 'delete')), '{"Status":1,"KeepOriginalMaterial":false}');
    assert.equal(JSON.stringify(switchBody('off', null)), '{"Status":0}');
    assert.throws(() => switchBody('on', null), /needs keep or delete/);
    assert.deepEqual([STATES, ORIGINAL], [{ off: 0, on: 1 }, { keep: true, delete: false }]);
    assert.deepEqual(stateText(autoApproveOf(card(0), 'x')), { value: 'off', block: null });
    assert.deepEqual(stateText(autoApproveOf(card(1), 'x')), { value: 'on', block: null });
    assert.deepEqual(stateText(autoApproveOf(card(1, 'both'), 'x')), { value: 'on', block: null });
    const odd = stateText(autoApproveOf(card(5), 'x'));
    assert.equal(odd.value, null);
    assert.match(odd.block, /status code is 5/);
    // the codes just outside the two it knows are blocked as well: a negative code is not "off" (--to on would be sent), 2 is not "on"
    for (const code of [-1, 2]) {
        const near = stateText(autoApproveOf(card(code), 'x'));
        assert.equal(near.value, null, `status ${code} is neither off nor on`);
        assert.match(near.block, new RegExp(`status code is ${code}, neither 0`));
    }
    assert.match(restoreNoteOf('on'), /^the restore \(--to off\) sets the switch back and nothing else: .*stay there.*--original delete the originals it deleted do not come back/);
    assert.match(restoreNoteOf('off'), /^the restore \(--to on\) needs --original keep\|delete again/);
    assert.match(restoreNoteOf('off'), /turning it off did not take back the AI repairs adopted while it was on$/, 'turning it off is not an undo of what was adopted');
    assert.match(restoreNoteOf('on'), /\(qianchuan ai-repair-tasks shows what was adopted\)$/, 'the note says where what the platform adopted can be seen');
});

test('a preview reads the card, writes nothing and shows the request; the keep / delete choice is said to be unverifiable', async () => {
    const r = await go(['--to', 'on', '--original', 'keep'], fresh());
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [CARD]);
    assert.deepEqual(writes(r), []);
    const res = r.json();
    assert.deepEqual([res.executed, res.overall, res.platformWrites], [false, 'PREVIEW_ONLY', 0]);
    assert.deepEqual([item(r).targetId, item(r).currentValue, item(r).desiredValue, item(r).outcome], [SETTING_ID, 'off', 'on', 'PREVIEW']);
    assert.deepEqual(res.request, { method: 'POST', path: PATH, query: { aavid: '<digits>', gfversion: GFVERSION }, body: { Status: 1, KeepOriginalMaterial: true } });
    assert.deepEqual([res.to, res.original, res.keepOriginalMaterial], ['on', 'keep', true]);
    assert.deepEqual(res.state, { autoApprove: { code: 0, name: 'Inactive', words: '未启用自动采纳' } }, 'the state is the switch alone: the card\'s counts are not read');
    assert.match(res.notVerifiable, /KeepOriginalMaterial/);
    assert.equal(res.restoreNote, restoreNoteOf('on'), 'the preview already says what the way back does not undo');
    assert.equal(res.evidence.grade, 'B');
    assert.match(res.evidence.basis, /the read is the card's status alone, from the request qianchuan ai-repair-status sends \(grade A\)$/, 'the write\'s read is the status field alone, grade A');
    assert.doesNotMatch(r.err, /already on/, 'nothing is said about an "already on" setting when the card is off');
    const off = (await go(['--to', 'off'], fresh('ok', { status: 1 }))).json();
    assert.equal(off.notVerifiable, undefined);
    assert.deepEqual(off.request.body, { Status: 0 });
    assert.deepEqual(off.state.autoApprove, { code: 1, name: 'Active', words: '已启用自动采纳' });
    assert.equal(off.restoreNote, restoreNoteOf('off'));
    noSecrets(r);
});

test('turn it on for real with the identity check first: identity, card, conflict re-read, ONE write, read-back — VERIFIED_SUCCESS and the way back', async () => {
    const s = fresh();
    const r = await go(['--to', 'on', '--original', 'delete', '--from', 'off', '--execute', '--expect-shop-id', SHOP, '--expect-aavid', AAVID], s);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info', CARD, CARD, WRITE, CARD]);
    assert.deepEqual([s.status, s.keep], [1, false]);
    const res = r.json();
    assert.deepEqual([res.overall, res.platformWrites, item(r).outcome, item(r).observedValue], ['VERIFIED', 1, 'VERIFIED_SUCCESS', 'on']);
    assert.deepEqual(res.restore, [{ targetId: SETTING_ID, to: 'off', from: 'on' }]);
    assert.match(res.restoreNote, /sets the switch back and nothing else/);
    assert.equal(res.readBack, undefined, 'the first read-back already showed the state: no word about waiting');
    assert.deepEqual([res.evidence.grade, res.evidence.seenOnTheWire], ['B', false], 'the write request was never seen on the wire');
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.match(res.platformEffects.join(' '), /delete: the original/);
    noSecrets(r);
});

test('THE WAY BACK from on, with the card as the page reads it when it is on (an active block and NO inactive block): on, then the restore entry given back as --to / --from — both verified, one write each', async () => {
    const s = fresh();
    const on = await go(['--to', 'on', '--original', 'keep', '--execute'], s);
    assert.equal(on.code, 0, on.err);
    assert.equal(item(on).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(on.state.status, 1);
    const [back] = on.json().restore;
    assert.deepEqual(back, { targetId: SETTING_ID, to: 'off', from: 'on' });
    // the card now answers { status: 1, activeData } — the restore must not depend on the inactive block it no longer has
    const off = await go(['--to', back.to, '--from', back.from, '--execute'], s);
    assert.equal(off.code, 0, off.err);
    assert.deepEqual([item(off).currentValue, item(off).outcome, item(off).observedValue], ['on', 'VERIFIED_SUCCESS', 'off']);
    assert.deepEqual(writes(off).map((w) => w.body), ['{"Status":0}']);
    assert.equal(s.status, 0);
    assert.deepEqual(off.json().restore, [{ targetId: SETTING_ID, to: 'on', from: 'off' }]);
    assert.match(off.json().restoreNote, /needs --original keep\|delete again/);
    // both blocks while it is on: the same
    const both = await go(['--to', 'off', '--execute'], fresh('ok', { status: 1, cardShape: 'both' }));
    assert.equal(item(both).outcome, 'VERIFIED_SUCCESS');
});

test('the card\'s counts are advice, never read by the write: broken or missing counts block neither the write nor its read-back', async () => {
    const broken = (n) => ({ status_code: 0, message: 'success', data: { status: n <= 2 ? 0 : 1, inactiveData: { toApproveMaterialNum: 'many' }, activeData: 'not an object' } });
    const s = fresh('ok', { readBroken: broken });
    const r = await go(['--to', 'on', '--original', 'delete', '--from', 'off', '--execute'], s);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual([item(r).outcome, item(r).observedValue], ['VERIFIED_SUCCESS', 'on']);
    assert.equal(s.bodies.length, 1);
    const bare = fresh('ok', { status: 1, readBroken: (n) => ({ status_code: 0, message: 'success', data: { status: n <= 2 ? 1 : 0 } }) });
    const off = await go(['--to', 'off', '--from', 'on', '--execute'], bare);
    assert.equal(off.code, 0, off.err);
    assert.equal(item(off).outcome, 'VERIFIED_SUCCESS');
});

test('THE REQUEST FIDELITY: POST, account in the query only, the exact body text, the page\'s signature; X-CSRFToken with the cookie; off sends { Status: 0 }', async () => {
    const r = await go(['--to', 'on', '--original', 'keep', '--execute'], fresh());
    const [w] = writes(r);
    assert.equal(writes(r).length, 1);
    assert.equal(w.method, 'POST');
    assert.equal(w.path, '/ad/api/pmc/v1/audit/set-repair-auto-approve-status');
    assert.deepEqual(w.query, { aavid: AAVID, gfversion: GFVERSION });
    assertSignedPost(w);
    assert.equal(w.body, '{"Status":1,"KeepOriginalMaterial":true}');
    const off = await go(['--to', 'off', '--execute'], fresh('ok', { status: 1 }));
    assert.equal(writes(off)[0].body, '{"Status":0}');
    assert.equal(item(off).outcome, 'VERIFIED_SUCCESS');
    assert.equal(off.state.status, 0);
    const cookie = await go(['--to', 'off', '--execute'], fresh('ok', { status: 1 }), { csrf: 'fake-csrf-token-2' });
    assert.deepEqual(writes(cookie)[0].headers.map(([k]) => k), ['Content-Type', 'qc-date', 'qc-key', 'qc-auth', 'X-CSRFToken']);
    assert.doesNotMatch(cookie.out + cookie.err, /fake-csrf-token-2/);
    // the card read inside the command is the ai-repair-status form: { NeedShowData: true }, no aavid in the body, the query gfversion first as captured
    const cardRead = r.factory.sent.find((x) => x.path === STATUS_PATH);
    assert.equal(cardRead.body, '{"NeedShowData":true}');
    assert.deepEqual(Object.entries(cardRead.query), [['gfversion', GFVERSION], ['aavid', AAVID]]);
});

test('already in the requested state: NO_CHANGE_NEEDED, nothing sent; asking on while on says the keep / delete choice cannot be read', async () => {
    const s = fresh('ok', { status: 1 });
    const r = await go(['--to', 'on', '--original', 'keep', '--execute'], s);
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(s.bodies, []);
    assert.match(r.err, /already on; the keep \/ delete choice of the current setting is not shown/);
    assert.equal(r.json().restoreNote, undefined, 'nothing changed: no word about a way back');
    const off = await go(['--to', 'off', '--execute'], fresh());
    assert.equal(item(off).outcome, 'NO_CHANGE_NEEDED');
    assert.deepEqual(writes(off), []);
    assert.doesNotMatch(off.err, /already on/);
    assert.equal(off.json().restoreNote, undefined);
    // the preview of a request that changes nothing has no way back to describe either
    const viewOn = await go(['--to', 'on', '--original', 'keep'], fresh('ok', { status: 1 }));
    assert.equal(item(viewOn).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(viewOn.json().restoreNote, undefined, 'a preview of no change: no word about a way back');
    const viewOff = await go(['--to', 'off'], fresh());
    assert.equal(item(viewOff).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(viewOff.json().restoreNote, undefined);
});

test('another login: exit 79, nothing else sent; --from that no longer holds: STATE_CONFLICT, nothing sent; a status code that is neither 0 nor 1 BLOCKS the run', async () => {
    const other = fresh('ok', { shop: OTHER_SHOP });
    const r = await go(['--to', 'on', '--original', 'keep', '--execute', '--expect-shop-id', SHOP], other);
    assert.equal(r.code, 79);
    assert.deepEqual(r.seen, ['GET /ad/api/v1/account/user/info']);
    const drift = fresh('ok', { status: 1 });
    const c = await go(['--to', 'off', '--from', 'off', '--execute'], drift);
    assert.equal(item(c).outcome, 'STATE_CONFLICT');
    assert.deepEqual(drift.bodies, []);
    assert.equal(c.json().restoreNote, undefined, 'a conflict sent nothing: no word about a way back');
    // the preview already finds the baseline gone ("a run with --execute would not send it"): it has no way back to describe either, from on or from off
    for (const [argv, status] of [[['--to', 'off', '--from', 'off'], 1], [['--to', 'on', '--original', 'keep', '--from', 'on'], 0]]) {
        const view = await go(argv, fresh('ok', { status }));
        assert.equal(view.code, 0, argv.join(' '));
        assert.equal(item(view).outcome, 'STATE_CONFLICT', argv.join(' '));
        assert.equal(view.json().executed, false);
        assert.equal(view.json().restoreNote, undefined, `${argv.join(' ')}: a preview that a run would refuse has no way back to describe`);
    }
    for (const code of [3, -1]) {
        const odd = fresh('ok', { status: code });
        const b = await go(['--to', 'on', '--original', 'keep', '--execute'], odd);
        assert.equal(b.code, 1, `status ${code}`);
        assert.equal(item(b).outcome, 'FAILED', `status ${code}`);
        assert.match(item(b).detail, new RegExp(`blocked \\(the card's status code is ${code}`), `status ${code}`);
        assert.deepEqual(odd.bodies, [], `status ${code}: nothing is sent`);
        assert.equal(b.json().restoreNote, undefined, `status ${code}: a blocked run changes nothing`);
        // and the preview of it: blocked as well, so nothing would be sent and there is no way back to describe
        const view = await go(['--to', 'on', '--original', 'keep'], fresh('ok', { status: code }));
        assert.equal(view.code, 0, `status ${code}: a preview of it`);
        assert.match(item(view).detail, new RegExp(`blocked \\(the card's status code is ${code}.*nothing would be sent for it`), `status ${code}: the preview says it is blocked`);
        assert.equal(view.json().restoreNote, undefined, `status ${code}: a blocked preview has no way back to describe`);
    }
});

test('a refusal is FAILED with the platform\'s words, ONE write, no waiting; a lost answer, an empty 200 and an ignored write earn what their evidence earns', async () => {
    const refused = await go(['--to', 'on', '--original', 'keep', '--execute'], fresh('refuse'));
    assert.equal(refused.code, 1);
    assert.equal(item(refused).outcome, 'FAILED');
    assert.match(item(refused).detail, /status_code 40002 — 暂不支持开启/);
    assert.deepEqual(refused.waits, []);
    assert.equal(writes(refused).length, 1);
    // a refused write changed nothing: a FAILED row keeps no way back, and the run says nothing about what the way back does not undo (as a preview of it would)
    assert.deepEqual(refused.json().restore, []);
    assert.equal(refused.json().restoreNote, undefined, 'a refused write changed nothing: no word about a way back');
    const lost = await go(['--to', 'on', '--original', 'keep', '--execute'], fresh('lost'));
    assert.equal(item(lost).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(lost.err, /OUTCOME_UNKNOWN/);
    const empty = await go(['--to', 'on', '--original', 'keep', '--execute'], fresh('empty'));
    assert.equal(item(empty).outcome, 'OBSERVED_DESIRED_STATE');
    const ignored = await go(['--to', 'on', '--original', 'keep', '--execute'], fresh('ignored'));
    assert.equal(item(ignored).outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(ignored.waits, [2500, 4000, 6000]);
    assert.equal(writes(ignored).length, 1);
    assert.equal(ignored.json().readBack.reads, 4);
    // a write that may have changed the switch keeps its way back, and the note says what that way back does not undo
    for (const [label, r] of Object.entries({ lost, empty, ignored })) {
        assert.deepEqual(r.json().restore, [{ targetId: SETTING_ID, to: 'off', from: 'on' }], `${label}: the way back`);
        assert.equal(r.json().restoreNote, restoreNoteOf('on'), `${label}: the way back is said not to undo what was adopted`);
    }
});

test('a lagging card: read again after 2.5 s, then VERIFIED_SUCCESS; a wall is 76, the login words 77', async () => {
    const r = await go(['--to', 'on', '--original', 'keep', '--execute'], fresh('ok', { lag: 1 }));
    assert.equal(item(r).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.waits, [2500]);
    assert.deepEqual(r.json().readBack, { reads: 2 });
    const wall = await go(['--to', 'on', '--original', 'keep', '--execute'], fresh('wall'));
    assert.equal(wall.code, 76);
    assert.equal(item(wall).outcome, 'INDETERMINATE');
    assert.equal(wall.json().restoreNote, restoreNoteOf('on'), 'a wall may have let the write through: the way back is kept and its note is said');
    const login = await go(['--to', 'on', '--original', 'keep', '--execute'], fresh('login'));
    assert.equal(login.code, 77);
    assert.equal(item(login).outcome, 'INDETERMINATE');
    assert.equal(login.json().restoreNote, restoreNoteOf('on'), 'so may the login words at the write: INDETERMINATE keeps the way back and says it');
});

test('a card read of another shape is SCHEMA_MISMATCH before any write', async () => {
    const s = fresh('ok', { readBroken: () => ({ status_code: 0, message: 'ok', data: { status: 'on' } }) });
    const r = await go(['--to', 'on', '--original', 'keep', '--execute'], s);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.deepEqual(s.bodies, []);
});

test('usage errors come before anything is made or sent — every one exits 2', async () => {
    for (const argv of [
        [], ['--to', 'yes'], ['--to', 'on'], ['--to', 'on', '--original', 'x'], ['--to', 'off', '--original', 'keep'], ['--to', 'off', '--from', 'maybe'],
        ['--to', 'off', '--id', '1'], ['--to', 'off', '--aavid', 'x1'], ['--to', 'off', '--transport', 'http'], ['--to', 'off', '--bogus'],
    ]) {
        const factory = pageFactory(platform(fresh()));
        const r = await runCommand(argv, aiRepairAutoApprove, NAME, factory);
        assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err.slice(0, 200)}`);
        assert.equal(factory.made, 0, argv.join(' '));
        assert.deepEqual(factory.sent, [], argv.join(' '));
    }
});

test('--help says what the switch does, the page\'s default of deleting the originals, the required choice, the unverifiable part and the way back', async () => {
    const r = await runCommand(['--help'], aiRepairAutoApprove, NAME, pageFactory(platform(fresh())));
    assert.equal(r.code, 0);
    assert.match(r.out, /^dy qianchuan ai-repair-auto-approve — /);
    assert.match(r.out, /WRITE: a preview unless --execute/);
    assert.match(r.out, /「删除原素材」 ticked by default/);
    assert.match(r.out, /this command has no default/);
    assert.match(r.out, /not shown by any read/);
    assert.match(r.out, /real execution NOT authorized/);
    assert.match(r.out, /only its status is compared/);
    assert.match(r.out, /Restore:/);
    assert.match(r.out, /It sets the switch back and nothing else/);
    assert.match(r.out, /the originals it deleted do not come back/);
    assert.match(r.out, /no command of this tool takes either back; qianchuan ai-repair-tasks shows what was adopted/);
    assert.match(r.out, /The result says so in restoreNote: for a preview that would send the write and for a run that changed the switch or may have\./);
    assert.match(r.out, /A run or preview that changes nothing \(blocked,\s+already in the state, the --from baseline gone; for a run also: the write refused\) carries none\. Agree on this in writing before a real run\./);
});

// `direct-plan` (create / update / stop / delete a 定向计划 group, add / re-rate / remove its items) against a simulated platform (test/support/direct-plan-platform.mjs): what a preview
// shows and does not send; the reads before a create and what each refusal stops; ONE write, never retried; a task followed with reads; the read-back that decides the row (a
// task part done, failed, still running, a write the platform ignores, a rate that stays, a read that lags, a lost connection); and that no buyer's name, avatar or invite code and
// no seller id comes out. No real plan was written: the shapes are the ones read live on 2026-10-16, the values invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/direct-plan.mjs';
import * as M from '../src/ark/direct-plan.mjs';
import { buyerListProblem } from '../src/commands/direct-plan-reads.mjs';
import { assertWriteRequest } from '../src/write-guard.mjs';
import { harness, NOW, ok } from './support/http-harness.mjs';
import { AVATAR, B1, B2, B3, G1, I1, I2, I3, LONG, NICK, SELLER, WRITE_PATHS, group, id24, platform } from './support/direct-plan-platform.mjs';

const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const START = Math.floor(NOW.getTime() / 1000) * 1000;
const I4 = id24('i', 4);
const P1 = id24('p', 1);
const P2 = id24('p', 2);
const S0 = Date.parse('2026-10-01T09:00:00+08:00');
const E0 = Date.parse('2026-12-31T23:59:59+08:00');
const CREATE_PATH = '/api/edith/distribution/plans/create_group_with_plan';
const names = (h) => h.seen.map((s) => s.pathname.split('/').pop());
const writesOf = (h) => h.seen.filter((s) => WRITE_PATHS.includes(s.pathname));

const run = async (opts, cfg = {}, ctxExtra = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    Object.assign(h.ctx, ctxExtra);
    const out = await cmd.run({ execute: true, ...opts }, h.ctx);
    return { out, r: out.result, row: out.result.items?.[0], h, st: p.st };
};
const CREATE = { action: 'create', name: 'xhs-test 定向', 'buyer-id': [B1], item: [`${I1}:12.5`, `${I2}:8`] };
const catalogue = { [I1]: {}, [I2]: {}, [I3]: {}, [I4]: {} };

// ════════ previews ════════

test('a preview shows the exact request of every action, reads and sends nothing; a body that still has a null in it (what only a read can tell) is one the guard would refuse', async () => {
    const previews = [
        [CREATE, 'direct.plan.create', true],
        [{ action: 'update', 'group-id': G1, name: 'xhs-test 新名' }, 'direct.plan.group.update', false],
        [{ action: 'stop', 'group-id': G1 }, 'direct.plan.group.stop', true],
        [{ action: 'delete', 'group-id': G1 }, 'direct.plan.group.delete', true],
        [{ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, 'direct.plan.items.add', true],
        [{ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }, 'direct.plan.items.rate', false],
        [{ action: 'item-remove', 'group-id': G1, item: [I1] }, 'direct.plan.items.remove', false],
    ];
    for (const [opts, id, complete] of previews) {
        const p = platform();
        const h = harness(p.handler);
        const out = await cmd.run(opts, h.ctx);
        assert.equal(h.seen.length, 0, `${id}: nothing was read or sent`);
        assert.equal(out.exitCode, 0);
        assert.equal(out.result.executed, false);
        assert.equal(out.result.write.id, id);
        assert.equal(out.result.write.validatedLive, true, `${id}: run for real on 2026-10-20`);
        const row = out.result.items[0];
        assert.equal(row.outcome, 'PREVIEW');
        const sent = () => assertWriteRequest({ method: row.request.method, url: row.request.url, body: JSON.stringify(row.request.body) }, id);
        if (complete) assert.equal(sent().id, id, `${id}: a complete request`);
        else assert.throws(() => sent(), (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true, `${id}: a preview with a null in its body is never sent as it is`);
    }
    const p = platform();
    const create = (await cmd.run(CREATE, harness(p.handler).ctx)).result.items[0].request;
    assert.deepEqual(create.body, M.createBody({ name: CREATE.name, buyerIds: [B1], startMs: START, endMs: LONG, items: [{ itemId: I1, rate: '12.5' }, { itemId: I2, rate: '8' }] }));
    assert.equal(create.url, `https://ark.xiaohongshu.com${CREATE_PATH}`);
});

// ════════ create ════════

test('create, the whole path: the name, the buyers, the commission rule and each item\'s picker row are read, ONE create is sent, the task is followed, the group is read back — VERIFIED', async () => {
    const { out, r, row, h, st } = await run(CREATE, { catalogue });
    assert.equal(out.exitCode, 0);
    assert.equal(row.outcome, 'VERIFIED_SUCCESS', row.detail);
    assert.deepEqual(names(h), [
        'query_group_list', 'list', 'byuser', 'query_seller_item_list', 'query_seller_item_list',
        'create_group_with_plan', 'get_task', 'get_task', 'query_group_list', 'query_group', 'query_plan_list',
    ]);
    assert.equal(writesOf(h).length, 1, 'one write');
    const w = writesOf(h)[0];
    assert.deepEqual(JSON.parse(w.rawBody), M.createBody({ name: CREATE.name, buyerIds: [B1], startMs: START, endMs: LONG, items: [{ itemId: I1, rate: '12.5' }, { itemId: I2, rate: '8' }] }));
    assert.equal(st.groups.length, 1);
    assert.equal(row.targetId, st.groups[0].group_id);
    assert.deepEqual(row.readBack.matched.sort(), ['businessCode', 'buyerCount', 'buyersDigest', 'endTime', 'itemIds', 'name', 'planType', `rate:${I1}`, `rate:${I2}`, 'startTime'].sort());
    assert.deepEqual([row.readBack.mismatched, row.readBack.unverified], [[], []]);
    assert.deepEqual(h.sleeps, [1000, 1000], 'one interval before each task read, as the page waits');
    assert.match(row.undo, new RegExp(`direct-plan --action stop --group-id ${row.targetId}`));
    assert.match(row.recheck ?? row.undo, /./);
    assert.deepEqual(row.state.group, { groupId: row.targetId, status: '推广中', start: M.windowText(START), end: M.windowText(LONG), buyers: 1, items: 2 });
    assert.equal(r.executed, true);
    // the picker was asked for each item, for these buyers and this window, by its id
    const pickers = h.seen.filter((s) => s.pathname.endsWith('/query_seller_item_list')).map((s) => s.body);
    assert.deepEqual(pickers.map((b) => b.key_word), [I1, I2]);
    assert.deepEqual(pickers[0].param, { distributor_ids: [B1], start_time: START, end_time: LONG, plan_type: 3 });
    // no third-party or seller data comes out
    const text = JSON.stringify(out.result);
    for (const secret of [NICK, AVATAR, SELLER, 'INVITE000001']) assert.equal(text.includes(secret), false, secret);
});

test('create refuses, before anything is sent, what the page or the platform would: a name in use, an unknown buyer, a rate below the account\'s minimum, an item the picker does not offer', async () => {
    const cases = [
        ['a name in use', { groups: [group({ name: CREATE.name })] }, {}, /a plan group named this already exists/],
        ['an unknown buyer', { buyers: [B2] }, {}, /1 of the 1 buyer ids are not known to the platform/],
        ['a rate below the minimum', {}, { item: [`${I1}:0.5`, `${I2}:8`] }, new RegExp(`最低佣金率不得低于1%: ${I1} is 0.5%`)],
        ['an item that is not selectable', { catalogue: { [I1]: {}, [I2]: { validate_info: { validate_mode: 2, long_msgs: ['类目不支持定向计划'] } } } }, {}, /not selectable: .*validate_mode 2.*类目不支持定向计划/],
        ['an item that is off the shelf', { catalogue: { [I1]: {}, [I2]: { buyable: false } } }, {}, /该商品未上架/],
        ['an item the picker does not return', { catalogue: { [I1]: {} } }, {}, /does not offer it/],
    ];
    for (const [why, cfg, opts, re] of cases) {
        const { out, row, h } = await run({ ...CREATE, ...opts }, { catalogue, ...cfg });
        assert.equal(row.outcome, 'STATE_CONFLICT', why);
        assert.match(row.detail, re, why);
        assert.equal(writesOf(h).length, 0, `${why}: nothing was sent`);
        assert.equal(out.exitCode, 1, why);
    }
});

test('the commission minimum is the account\'s: 1 on the new rules, 0.5 allowed on the old ones, and a switch the platform did not answer is read the strict way and said', async () => {
    const low = { ...CREATE, item: [`${I1}:0.5`, `${I2}:8`] };
    const old = await run(low, { catalogue, commissionRule: 'false' });
    assert.equal(old.row.outcome, 'VERIFIED_SUCCESS', old.row.detail);
    const unknown = await run({ ...CREATE, item: [`${I1}:5`, `${I2}:8`] }, { catalogue, commissionRule: null });
    assert.equal(unknown.row.outcome, 'VERIFIED_SUCCESS');
    assert.match(unknown.row.state.warnings[0], /did not say whether the account is on the new commission rules.*minimum 1%/);
    const strict = await run(low, { catalogue, commissionRule: null });
    assert.equal(strict.row.outcome, 'STATE_CONFLICT');
});

test('a task that finishes part done is not a success: the plan exists in part, the row says what is missing and the platform\'s words, and it is read again — never sent again', async () => {
    const { out, row, h } = await run(CREATE, { catalogue, taskStatus: 3, partial: true, taskResult: { total: 2, failed_count: 1, result_msg: '1个商品创建失败' } });
    assert.equal(row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(row.detail, /itemIds/);
    assert.match(row.detail, /PART_SUCCESS \(1 of 2 failed\): 1个商品创建失败/);
    assert.match(row.detail, new RegExp(`rate:${I2}`), 'the item that is missing is named');
    assert.ok(row.recheck.startsWith('xhs direct-plans --name'));
    assert.equal(writesOf(h).length, 1);
    assert.equal(out.exitCode, 1);
});

test('a task that FAILED with nothing made is the platform\'s refusal with its words — FAILED, one write, no second; a timeout is not a "no": accepted, not verified, with the way to look', async () => {
    const fail = await run(CREATE, { catalogue, taskStatus: 4, taskResult: { result_msg: '商品不可选' } });
    assert.equal(fail.row.outcome, 'FAILED');
    assert.match(fail.row.detail, /the task finished FAIL: 商品不可选/);
    assert.equal(writesOf(fail.h).length, 1);
    assert.equal(fail.out.exitCode, 1);
    assert.equal('undo' in fail.row, false, 'nothing was made, nothing to end');
    const timeout = await run(CREATE, { catalogue, taskStatus: 5, taskResult: { result_msg: '商品不可选' } });
    assert.equal(timeout.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(timeout.row.detail, /the task finished TIME_OUT: 商品不可选 — whether the plan was made or changed is not known; it is not sent again/);
    assert.ok(timeout.row.recheck.startsWith('xhs direct-plans --name'));
    assert.equal(writesOf(timeout.h).length, 1);
});

test('a "no" while the plan group EXISTS: if everything asked reads back, the failure did not mean nothing changed (OBSERVED_DESIRED_STATE); if only part of it, the group still exists — not FAILED, the undo (end the group) and the re-check stay', async () => {
    const whole = await run(CREATE, { catalogue, taskStatus: 4, applyOnFailure: true, taskResult: { result_msg: '提示' } });
    assert.equal(whole.row.outcome, 'OBSERVED_DESIRED_STATE');
    assert.ok(whole.row.undo);
    const partial = await run(CREATE, { catalogue, taskStatus: 4, applyOnFailure: true, partial: true, taskResult: { result_msg: '1个商品创建失败' } });
    assert.equal(partial.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(partial.row.readBack.notes.join(' '), /the platform reported a refusal \(the task finished FAIL: 1个商品创建失败\), yet the plan group exists: it is not called a failure — the undo command ends it/);
    assert.match(partial.row.undo, /direct-plan --action stop --group-id/);
    assert.ok(partial.row.recheck);
    const timeout = await run(CREATE, { catalogue, taskStatus: 5, applyOnFailure: true, partial: true });
    assert.equal(timeout.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.ok(timeout.row.undo);
    // two groups of the name: something is there, the platform's "no" is told as a note
    const two = await run(CREATE, { catalogue, taskStatus: 4, applyOnFailure: true, duplicateOnCreate: true });
    assert.equal(two.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(two.row.readBack.notes.join(' '), /reported a refusal \(.*\), yet 2 plan groups carry this name/);
});

test('the items: a "no" with the items unchanged is FAILED; with everything asked read back it is OBSERVED_DESIRED_STATE; with only part of it the way back stays (the undo and the re-check)', async () => {
    const add = (cfg) => run({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`, `${I4}:6`] }, { groups: [G()], catalogue, taskStatus: 4, taskResult: { result_msg: '商品不可选' }, ...cfg });
    const none = await add({});
    assert.equal(none.row.outcome, 'FAILED');
    assert.match(none.row.detail, /the task finished FAIL: 商品不可选/);
    assert.equal('undo' in none.row, false);
    const all = await add({ applyOnFailure: true });
    assert.equal(all.row.outcome, 'OBSERVED_DESIRED_STATE');
    const part = await add({ applyOnFailure: true, partial: true });
    assert.equal(part.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(part.row.readBack.notes.join(' '), /reported a refusal \(.*\), yet the plan's items read back changed: it is not called a failure — the undo command puts them back/);
    assert.match(part.row.undo, /direct-plan --action item-remove/);
    assert.ok(part.row.recheck);
    const rate = await run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }, { groups: [G()], taskStatus: 4, taskResult: { result_msg: '失败' }, keepOldRate: true });
    assert.equal(rate.row.outcome, 'FAILED', 'the old rate read back: nothing changed');
    const timeout = await add({ taskStatus: 5, applyOnFailure: true, partial: true });
    assert.equal(timeout.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(timeout.row.readBack.notes.join(' '), /TIME_OUT/);
});

test('a task still running after 90 reads is reported as running, not sent again, and not called a success', async () => {
    const { row, h } = await run(CREATE, { catalogue, taskPolls: 100000 });
    assert.equal(row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(row.detail, /still EXECUTING after 90 reads.*not sent again/);
    assert.equal(h.seen.filter((s) => s.pathname.endsWith('/get_task')).length, 90);
    assert.equal(writesOf(h).length, 1);
});

test('a write the platform answers ok and ignores leaves no group by the name: ACCEPTED_UNVERIFIED with the way to look again; an answer with no task id says the task was not followed', async () => {
    const ignored = await run(CREATE, { catalogue, ignoreWrite: true });
    assert.equal(ignored.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(ignored.row.detail, /no plan group of this name is listed \(yet\)/);
    assert.match(ignored.row.recheck, /xhs direct-plans --name 'xhs-test 定向'/);
    assert.equal(writesOf(ignored.h).length, 1);
    const noTask = await run(CREATE, { catalogue, answers: { [CREATE_PATH]: ok({}) } });
    assert.equal(noTask.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(noTask.row.detail, /not followed/);
    assert.equal(noTask.h.seen.filter((s) => s.pathname.endsWith('/get_task')).length, 0);
});

test('the platform saying no is FAILED with its words and nothing is read after; a connection that dies after the request left is INDETERMINATE and the write is not repeated', async () => {
    const no = await run(CREATE, { catalogue, answers: { [CREATE_PATH]: { code: 10002, success: false, msg: '商品暂无关联笔记' } } });
    assert.equal(no.row.outcome, 'FAILED');
    assert.match(no.row.detail, /the platform said no: 商品暂无关联笔记/);
    assert.equal(no.h.seen.at(-1).pathname, CREATE_PATH, 'the write is the last request');
    const lost = await run(CREATE, { catalogue, throwOnWrite: true });
    assert.equal(lost.row.outcome, 'INDETERMINATE');
    assert.match(lost.row.detail, /do not re-send/);
    assert.equal(writesOf(lost.h).length, 1);
    assert.equal(lost.h.seen.at(-1).pathname, CREATE_PATH, 'nothing is read after an unanswered write, and nothing is sent again');
});

test('two groups of the name after the create cannot be told apart: none is read back, the row says so', async () => {
    const { row, h } = await run(CREATE, { catalogue, duplicateOnCreate: true });
    assert.equal(row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(row.detail, /2 plan groups carry this name/);
    assert.equal(h.seen.some((s) => s.pathname.endsWith('/query_group')), false, 'no header was read for a guess');
});

test('a read-back that lags is read again — reads only — until it shows the plan; the create is sent once', async () => {
    const { row, h } = await run(CREATE, { catalogue, lagReads: 1 });
    assert.equal(row.outcome, 'VERIFIED_SUCCESS', row.detail);
    assert.equal(row.readBack.reads, 2);
    assert.ok(h.sleeps.includes(2000));
    assert.equal(writesOf(h).length, 1);
    assert.equal(h.seen.filter((s) => s.pathname.endsWith('/get_task')).length, 2, 'the task is followed once');
});

test('a plan with a window of its own: both ends sent as Beijing time, a 待开始 group is read back as 待开始', async () => {
    const opts = { ...CREATE, start: '2026-10-20 09:00:00', end: '2026-11-20 18:30:00' };
    const { row, h, st } = await run(opts, { catalogue });
    assert.equal(row.outcome, 'VERIFIED_SUCCESS', row.detail);
    const w = JSON.parse(writesOf(h)[0].rawBody);
    assert.deepEqual([w.group_info.start_time, w.group_info.end_time], [Date.parse('2026-10-20T09:00:00+08:00'), Date.parse('2026-11-20T18:30:00+08:00')]);
    assert.equal(st.groups[0].status, 1);
    assert.equal(row.state.group.status, '待开始');
    // the picker is asked for the same window
    assert.equal(h.seen.find((s) => s.pathname.endsWith('/query_seller_item_list')).body.param.start_time, w.group_info.start_time);
});

test('direct HTTP: the writes are recorded as accepted (2026-10-20), so --transport http goes without the flag and says so; the flag changes nothing for a recorded write; on the page transport the flag is refused', async () => {
    const p = platform({ catalogue });
    const h = harness(p.handler);
    await assert.rejects(() => cmd.run({ ...CREATE, execute: true, 'http-acceptance': true }, h.ctx), (e) => usage(e) && /needs --transport http/.test(e.message));
    assert.equal(h.seen.length, 0);
    const accepted = await run({ ...CREATE, transport: 'http' }, { catalogue });
    assert.equal(accepted.row.outcome, 'VERIFIED_SUCCESS', accepted.row.detail);
    assert.equal(accepted.r.transport, 'http');
    assert.equal(accepted.r.httpAcceptanceRun, false, 'a write recorded as accepted is not an acceptance run');
    assert.ok(accepted.h.notes.some((n) => /\[HTTP-WRITE\] direct\.plan\.create is recorded as accepted over HTTP/.test(n)));
    // the record comes first: the flag on a write that has one changes nothing — it is still announced as recorded, not as an acceptance run
    const run2 = await run({ ...CREATE, transport: 'http', 'http-acceptance': true }, { catalogue });
    assert.equal(run2.row.outcome, 'VERIFIED_SUCCESS', run2.row.detail);
    assert.equal(run2.r.httpAcceptanceRun, false);
    assert.ok(run2.h.notes.some((n) => /\[HTTP-WRITE\] direct\.plan\.create is recorded as accepted over HTTP/.test(n)));
    assert.equal(run2.h.notes.some((n) => /ACCEPTANCE run/.test(n)), false);
});

test('every input is checked before the first request: the page\'s messages, the limits, an option the action does not take', async () => {
    const cases = [
        [{}, /--action must be one of/], [{ action: 'nope' }, /--action must be one of/],
        [{ ...CREATE, name: undefined }, /请填写计划名称/], [{ ...CREATE, name: '字'.repeat(36) }, /计划名称不能超过35个字/],
        [{ ...CREATE, 'buyer-id': undefined }, /请添加定向买手/], [{ ...CREATE, 'buyer-id': Array.from({ length: 201 }, (_, i) => id24('b', i + 1)) }, /最多添加200个买手/],
        [{ ...CREATE, item: undefined }, /请添加商品/], [{ ...CREATE, item: Array.from({ length: 81 }, (_, i) => `${id24('i', i + 1)}:5`) }, /商品数量超出上限/],
        [{ ...CREATE, item: [`${I1}:0`] }, /最低佣金率不能为0/], [{ ...CREATE, item: [`${I1}:81`] }, /最高佣金率不得高于80%/], [{ ...CREATE, item: [I1] }, /give the commission/],
        [{ ...CREATE, start: '2026-10-20 09:00:00' }, /请完善推广时间/], [{ ...CREATE, 'long-term': true, start: '2026-10-20' }, /long-term/],
        [{ ...CREATE, 'group-id': G1 }, /--group-id does not belong to --action create/],
        [{ action: 'stop', 'group-id': G1, name: 'x' }, /--name does not belong to --action stop/], [{ action: 'stop' }, /--group-id is the plan group's id/],
        [{ action: 'item-add', 'group-id': G1, item: [`${I3}:5`], 'buyer-id': [B1] }, /--buyer-id does not belong to --action item-add/],
        [{ action: 'item-remove', 'group-id': G1, item: [`${I1}:5`] }, /write the item id alone|24 letters/],
        [{ action: 'update', 'group-id': G1 }, /nothing to change/], [{ action: 'update', 'group-id': 'short', name: 'x' }, /--group-id is the plan group's id/],
    ];
    for (const [opts, re] of cases) {
        const p = platform({ catalogue });
        const h = harness(p.handler);
        await assert.rejects(() => cmd.run({ execute: true, ...opts }, h.ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(opts).slice(0, 100));
        assert.equal(h.seen.length, 0, `nothing was read or sent for ${JSON.stringify(opts).slice(0, 60)}`);
    }
});

// ════════ update (the header) ════════

const G = (over = {}) => group({ name: '旧名', start_time: S0, end_time: E0, ...over });

test('update (a new name): the group is read, the name checked free, ONE update_group with all five fields (the unchanged ones as they are), the header read back', async () => {
    const { out, row, h } = await run({ action: 'update', 'group-id': G1, name: 'xhs-test 新名' }, { groups: [G()] });
    assert.equal(row.outcome, 'VERIFIED_SUCCESS', row.detail);
    assert.deepEqual(names(h), ['query_group', 'query_group_list', 'query_plan_group_distributor_list', 'update_group', 'query_group']);
    assert.deepEqual(JSON.parse(writesOf(h)[0].rawBody), { group_info: { name: 'xhs-test 新名', distributor_ids: [B1], end_time: E0, start_time: S0, group_id: G1 } });
    assert.deepEqual(row.readBack.matched, ['name', 'buyerCount', 'buyersDigest', 'startTime', 'endTime'], 'everything the save re-sends is read back, not only what was meant to change');
    assert.match(row.undo, /--name '旧名'/);
    assert.equal(out.exitCode, 0);
    const text = JSON.stringify(out.result);
    for (const secret of [NICK, AVATAR, SELLER, 'INVITE000001']) assert.equal(text.includes(secret), false, secret);
});

test('update with nothing different is NO_CHANGE_NEEDED — nothing is sent; a long-term group asked for --long-term is the same', async () => {
    const same = await run({ action: 'update', 'group-id': G1, name: '旧名' }, { groups: [G()] });
    assert.equal(same.row.outcome, 'NO_CHANGE_NEEDED');
    assert.equal(writesOf(same.h).length, 0);
    const long = await run({ action: 'update', 'group-id': G1, 'long-term': true }, { groups: [G({ end_time: LONG })] });
    assert.equal(long.row.outcome, 'NO_CHANGE_NEEDED');
    assert.equal(long.out.exitCode, 0);
});

test('update --long-term moves only the end; an end date moves only the end; a start of a 待开始 plan moves only the start', async () => {
    const long = await run({ action: 'update', 'group-id': G1, 'long-term': true }, { groups: [G()] });
    assert.equal(long.row.outcome, 'VERIFIED_SUCCESS', long.row.detail);
    assert.deepEqual(JSON.parse(writesOf(long.h)[0].rawBody).group_info, { name: '旧名', distributor_ids: [B1], end_time: LONG, start_time: S0, group_id: G1 });
    assert.deepEqual(long.row.readBack.matched, ['name', 'buyerCount', 'buyersDigest', 'startTime', 'endTime']);
    const end = await run({ action: 'update', 'group-id': G1, end: '2027-03-31' }, { groups: [G()] });
    assert.equal(end.row.outcome, 'VERIFIED_SUCCESS', end.row.detail);
    assert.equal(JSON.parse(writesOf(end.h)[0].rawBody).group_info.end_time, Date.parse('2027-03-31T23:59:59+08:00'));
    const future = Date.parse('2026-10-20T09:00:00+08:00');
    const start = await run({ action: 'update', 'group-id': G1, start: '2026-10-21 09:00:00' }, { groups: [G({ status: 1, start_time: future })] });
    assert.equal(start.row.outcome, 'VERIFIED_SUCCESS', start.row.detail);
    assert.equal(JSON.parse(writesOf(start.h)[0].rawBody).group_info.start_time, Date.parse('2026-10-21T09:00:00+08:00'));
    assert.deepEqual(start.row.readBack.matched, ['name', 'buyerCount', 'buyersDigest', 'startTime', 'endTime']);
});

test('update refuses what the page does: a group that is gone, one that is not 待开始 / 推广中, a start once the plan runs, a bad window, a name another group has — nothing is sent', async () => {
    const cases = [
        ['an unknown group', {}, { name: 'x' }, /no plan group of this id/],
        ['a finished group', { groups: [G({ status: 3 })] }, { name: 'x' }, /编辑计划 only for 待开始 and 推广中/],
        ['a start once the plan runs', { groups: [G()] }, { start: '2026-10-21 09:00:00' }, /start time can be edited only while the plan is 待开始/],
        ['an end before the start', { groups: [G()] }, { end: '2026-10-01 08:00:00' }, /推广结束时间不能早于开始时间/],
        ['an end in the past', { groups: [G({ start_time: Date.parse('2026-09-01T00:00:00+08:00') })] }, { end: '2026-10-02 08:00:00' }, /推广结束时间不能早于当前时间/],
        ['a name another group has', { groups: [G(), group({ group_id: id24('g', 2), name: '别人的计划' })] }, { name: '别人的计划' }, /another plan group already has the name/],
        ['an unknown buyer', { groups: [G()] }, { 'buyer-id': [B3] }, /not known to the platform/],
    ];
    for (const [why, cfg, opts, re] of cases) {
        const { out, row, h } = await run({ action: 'update', 'group-id': G1, ...opts }, { buyers: [B1, B2], ...cfg });
        assert.equal(row.outcome, 'STATE_CONFLICT', why);
        assert.match(row.detail, re, why);
        assert.equal(writesOf(h).length, 0, why);
        assert.equal(out.exitCode, 1, why);
    }
});

test('a group with 锁价锁库存: its buyers and start cannot change and its end only moves later; a later end goes', async () => {
    const locked = { groups: [G({ lock_status: 1 })], buyers: [B1, B2] };
    const buyers = await run({ action: 'update', 'group-id': G1, 'buyer-id': [B2] }, locked);
    assert.equal(buyers.row.outcome, 'STATE_CONFLICT');
    assert.match(buyers.row.detail, /buyers cannot be edited/);
    const earlier = await run({ action: 'update', 'group-id': G1, end: '2026-11-30' }, locked);
    assert.equal(earlier.row.outcome, 'STATE_CONFLICT');
    assert.match(earlier.row.detail, /end time can only move later/);
    const later = await run({ action: 'update', 'group-id': G1, end: '2027-06-30' }, locked);
    assert.equal(later.row.outcome, 'VERIFIED_SUCCESS', later.row.detail);
});

test('update with new buyers: the set is compared by count and digest (never the ids), VERIFIED when the platform shows it; an ignored save is ACCEPTED_UNVERIFIED after the read-back was read three more times', async () => {
    const changed = await run({ action: 'update', 'group-id': G1, 'buyer-id': [B1, B2] }, { groups: [G()], buyers: [B1, B2] });
    assert.equal(changed.row.outcome, 'VERIFIED_SUCCESS', changed.row.detail);
    assert.deepEqual(changed.row.readBack.matched.sort(), ['buyerCount', 'buyersDigest', 'endTime', 'name', 'startTime']);
    assert.equal(JSON.stringify(changed.row.readBack).includes(NICK), false);
    const ignored = await run({ action: 'update', 'group-id': G1, name: 'xhs-test 新名' }, { groups: [G()], ignoreWrite: true });
    assert.equal(ignored.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(ignored.row.readBack.reads, 4, 'the first read and three more');
    assert.deepEqual(ignored.h.sleeps, [2000, 2000, 2000]);
    assert.equal(writesOf(ignored.h).length, 1, 'only reads are repeated');
    assert.equal(ignored.row.readBack.mismatched[0].field, 'name');
});

// ════════ stop and delete ════════

test('stop: a running group is read, ONE update_group with plan_status 3, the header read back at status 3; an ended group is NO_CHANGE_NEEDED; the rest the page does not offer', async () => {
    const stop = await run({ action: 'stop', 'group-id': G1 }, { groups: [G()] });
    assert.equal(stop.row.outcome, 'VERIFIED_SUCCESS', stop.row.detail);
    assert.deepEqual(names(stop.h), ['query_group', 'update_group', 'query_group']);
    assert.deepEqual(JSON.parse(writesOf(stop.h)[0].rawBody), { group_info: { group_id: G1, plan_status: 3 } });
    assert.deepEqual(stop.row.readBack.matched, ['stopped']);
    assert.equal(stop.row.undo, undefined, 'nothing re-opens a stopped group');
    assert.equal(stop.row.state.before, '推广中');
    const ended = await run({ action: 'stop', 'group-id': G1 }, { groups: [G({ status: 3 })] });
    assert.equal(ended.row.outcome, 'NO_CHANGE_NEEDED');
    assert.equal(writesOf(ended.h).length, 0);
    for (const [why, cfg, re] of [
        ['a deleted group the platform still shows', { groups: [G({ status: 4 })], deletedReadable: true }, /终止 only for 待开始 and 推广中/],
        ['an unknown group', {}, /no plan group of this id/], ['a locked group', { groups: [G({ lock_status: 1 })] }, /锁价锁库存/],
    ]) {
        const c = await run({ action: 'stop', 'group-id': G1 }, cfg);
        assert.equal(c.row.outcome, 'STATE_CONFLICT', why);
        assert.match(c.row.detail, re, why);
        assert.equal(writesOf(c.h).length, 0, why);
    }
    const pre = await run({ action: 'stop', 'group-id': G1 }, { groups: [G({ lock_status: 2 })] });
    assert.equal(pre.row.outcome, 'VERIFIED_SUCCESS', 'the page disables 终止 only while the lock is in force (LOCKING)');
    const ignored = await run({ action: 'stop', 'group-id': G1 }, { groups: [G()], ignoreWrite: true });
    assert.equal(ignored.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(ignored.row.readBack.mismatched[0].field, 'stopped');
});

test('stop: a stopped group is 已结束 (3) or 已关闭 (5) — which one the platform says was not seen, so either is a stopped group (read back as stopped; an already closed group is NO_CHANGE_NEEDED)', async () => {
    const closed = await run({ action: 'stop', 'group-id': G1 }, { groups: [G()], stopStatus: 5 });
    assert.equal(closed.row.outcome, 'VERIFIED_SUCCESS', closed.row.detail);
    assert.deepEqual(closed.row.readBack.matched, ['stopped']);
    assert.equal(closed.row.state.group.status, '已关闭');
    const already = await run({ action: 'stop', 'group-id': G1 }, { groups: [G({ status: 5 })] });
    assert.deepEqual([already.row.outcome, writesOf(already.h).length], ['NO_CHANGE_NEEDED', 0]);
});

test('delete: only an ended or closed group; plan_status 4; VERIFIED when the header answers status 4, and only ACCEPTED_UNVERIFIED when the group just vanishes (the platform\'s own word for deleted was not read)', async () => {
    const del = await run({ action: 'delete', 'group-id': G1 }, { groups: [G({ status: 3 })], deletedReadable: true });
    assert.equal(del.row.outcome, 'VERIFIED_SUCCESS', del.row.detail);
    assert.deepEqual(JSON.parse(writesOf(del.h)[0].rawBody), { group_info: { group_id: G1, plan_status: 4 } });
    assert.equal(del.row.undo, undefined);
    const gone = await run({ action: 'delete', 'group-id': G1 }, { groups: [G({ status: 5 })] });
    assert.equal(gone.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(gone.row.detail, /not found in the read-back: status/);
    assert.match(gone.row.detail, /answered no group after the delete and the list no longer shows it.*status \(4, 已删除\) was not read back/);
    const running = await run({ action: 'delete', 'group-id': G1 }, { groups: [G()] });
    assert.equal(running.row.outcome, 'STATE_CONFLICT');
    assert.match(running.row.detail, /删除 only for 已结束 and 已关闭.*stop it first/);
    assert.equal(writesOf(running.h).length, 0);
    const already = await run({ action: 'delete', 'group-id': G1 }, { groups: [G({ status: 4 })], deletedReadable: true });
    assert.equal(already.row.outcome, 'NO_CHANGE_NEEDED');
    const unknown = await run({ action: 'delete', 'group-id': G1 }, {});
    assert.equal(unknown.row.outcome, 'STATE_CONFLICT');
});

// ════════ the items of a group ════════

test('item-add: the group and its items are read, the commission rule and each item\'s picker row (for the group\'s buyers and window), ONE batch_create_plan, the task followed, the items read back', async () => {
    const { out, row, h } = await run({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, { groups: [G()], catalogue });
    assert.equal(row.outcome, 'VERIFIED_SUCCESS', row.detail);
    assert.deepEqual(names(h), ['query_group', 'query_plan_list', 'query_plan_group_distributor_list', 'byuser', 'query_seller_item_list', 'batch_create_plan', 'get_task', 'get_task', 'query_group', 'query_plan_list']);
    assert.deepEqual(JSON.parse(writesOf(h)[0].rawBody), { group_id: G1, plan_infos: [{ item_id: I3, distributor_rate: '5' }] });
    assert.deepEqual(h.seen.find((s) => s.pathname.endsWith('/query_seller_item_list')).body.param, { distributor_ids: [B1], start_time: S0, end_time: E0, plan_type: 3, group_id: G1 });
    assert.deepEqual(row.readBack.matched.sort(), [`item:${I3}`, `rate:${I3}`]);
    assert.match(row.undo, new RegExp(`--action item-remove --group-id ${G1} --item ${I3}`));
    assert.equal(row.state.group.items, 3);
    assert.equal(out.exitCode, 0);
    const text = JSON.stringify(out.result);
    for (const secret of [NICK, AVATAR, SELLER, 'INVITE000001']) assert.equal(text.includes(secret), false, secret);
});

test('item-add refuses an item already in the plan (商品已被添加在当前计划中), one the picker does not allow, a rate under the minimum, and a group that is not 待开始 / 推广中 — nothing is sent', async () => {
    const cases = [
        ['an item already in the plan', {}, [`${I1}:5`], /商品已被添加在当前计划中: .*item-rate/],
        ['an item that is not selectable', { catalogue: { ...catalogue, [I3]: { validate_info: { validate_mode: 2, short_msgs: ['不可选'] } } } }, [`${I3}:5`], /not selectable: .*不可选/],
        ['a rate under the minimum', {}, [`${I3}:0.5`], /最低佣金率不得低于1%/],
        ['a group that is finished', { groups: [G({ status: 3 })] }, [`${I3}:5`], /编辑计划 only for 待开始 and 推广中/],
    ];
    for (const [why, cfg, item, re] of cases) {
        const { out, row, h } = await run({ action: 'item-add', 'group-id': G1, item }, { groups: [G()], catalogue, ...cfg });
        assert.equal(row.outcome, 'STATE_CONFLICT', why);
        assert.match(row.detail, re, why);
        assert.equal(writesOf(h).length, 0, why);
        assert.equal(out.exitCode, 1, why);
    }
    const missing = await run({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, {});
    assert.equal(missing.row.outcome, 'STATE_CONFLICT');
    assert.match(missing.row.detail, /no plan group of this id/);
});

test('item-add part done: the item that did not make it is named in the row (the task note and the read-back), the plan is not called complete', async () => {
    const { row, h } = await run({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`, `${I4}:6`] }, { groups: [G()], catalogue, taskStatus: 3, partial: true, taskResult: { total: 2, failed_count: 1 } });
    assert.equal(row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(row.detail, new RegExp(`item:${I4}`));
    assert.match(row.detail, /PART_SUCCESS \(1 of 2 failed\)/);
    assert.equal(writesOf(h).length, 1);
});

test('item-rate: the plan ids come from the group\'s items, the body is the page\'s, the new commission is read back in basis points; the old one is in the undo; an equal rate is NO_CHANGE_NEEDED', async () => {
    const { out, row, h } = await run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }, { groups: [G()] });
    assert.equal(row.outcome, 'VERIFIED_SUCCESS', row.detail);
    assert.deepEqual(names(h), ['query_group', 'query_plan_list', 'byuser', 'batch_update_plan', 'get_task', 'get_task', 'query_group', 'query_plan_list']);
    assert.deepEqual(JSON.parse(writesOf(h)[0].rawBody), { group_id: G1, plan_infos: [{ distributor_rate: '6', plan_id: P1, item_id: I1 }] });
    assert.deepEqual(row.state.before, { [I1]: '12.5%' });
    assert.match(row.undo, new RegExp(`--action item-rate --group-id ${G1} --item ${I1}:12.5`));
    assert.deepEqual(row.readBack.matched.sort(), [`item:${I1}`, `rate:${I1}`]);
    assert.equal(out.exitCode, 0);
    const same = await run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:12.5`, `${I2}:8`] }, { groups: [G()] });
    assert.equal(same.row.outcome, 'NO_CHANGE_NEEDED');
    assert.equal(writesOf(same.h).length, 0);
    const locked = await run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }, { groups: [G({ plans: [{ plan_id: P1, item_id: I1, rate_bp: 1250, status: 2, lock_status: 1 }] })] });
    assert.equal(locked.row.outcome, 'VERIFIED_SUCCESS', 'a locked item\'s commission is not what the page blocks');
});

test('item-rate refuses an item that is not in the plan (or was removed), and a rate under the minimum; a rate the platform leaves at the old value is ACCEPTED_UNVERIFIED with the old value shown, read again, never resent', async () => {
    const notIn = await run({ action: 'item-rate', 'group-id': G1, item: [`${I3}:6`] }, { groups: [G()] });
    assert.equal(notIn.row.outcome, 'STATE_CONFLICT');
    assert.match(notIn.row.detail, new RegExp(`not in the plan group \\(or already removed\\): ${I3}`));
    const removed = await run({ action: 'item-rate', 'group-id': G1, item: [`${I2}:6`] }, { groups: [G({ plans: [{ plan_id: P1, item_id: I1, rate_bp: 1250, status: 2 }, { plan_id: P2, item_id: I2, rate_bp: 800, status: 4 }] })], removedRowsStay: true });
    assert.equal(removed.row.outcome, 'STATE_CONFLICT');
    const low = await run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:0.5`] }, { groups: [G()] });
    assert.equal(low.row.outcome, 'STATE_CONFLICT');
    assert.match(low.row.detail, /最低佣金率不得低于1%/);
    const kept = await run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }, { groups: [G()], keepOldRate: true });
    assert.equal(kept.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(kept.row.readBack.mismatched, [{ field: `rate:${I1}`, requested: 600, observed: 1250 }]);
    assert.equal(kept.row.readBack.reads, 4);
    assert.equal(writesOf(kept.h).length, 1);
    assert.match(kept.row.recheck, /xhs direct-plans --group-id/);
});

test('item-remove: the plan ids are read, the body is plan_status 4 per row, the item is read back absent (a row the platform keeps with status 4 is absent too); a locked item stays', async () => {
    const { out, row, h } = await run({ action: 'item-remove', 'group-id': G1, item: [I2] }, { groups: [G()] });
    assert.equal(row.outcome, 'VERIFIED_SUCCESS', row.detail);
    assert.deepEqual(names(h), ['query_group', 'query_plan_list', 'batch_update_plan', 'get_task', 'get_task', 'query_group', 'query_plan_list']);
    assert.deepEqual(JSON.parse(writesOf(h)[0].rawBody), { group_id: G1, plan_infos: [{ plan_id: P2, plan_status: 4, item_id: I2 }] });
    assert.deepEqual(row.readBack.matched, [`item:${I2}`]);
    assert.match(row.undo, new RegExp(`--action item-add --group-id ${G1} --item ${I2}:8`));
    assert.equal(row.state.group.items, 1);
    assert.equal(out.exitCode, 0);
    const stays = await run({ action: 'item-remove', 'group-id': G1, item: [I2] }, { groups: [G()], removedRowsStay: true });
    assert.equal(stays.row.outcome, 'VERIFIED_SUCCESS', stays.row.detail);
    const locked = await run({ action: 'item-remove', 'group-id': G1, item: [I1] }, { groups: [G({ plans: [{ plan_id: P1, item_id: I1, rate_bp: 1250, status: 2, lock_status: 5 }] })] });
    assert.equal(locked.row.outcome, 'STATE_CONFLICT');
    assert.match(locked.row.detail, /锁价锁库存的商品不支持从计划内删除/);
    assert.equal(writesOf(locked.h).length, 0);
    const notIn = await run({ action: 'item-remove', 'group-id': G1, item: [I3] }, { groups: [G()] });
    assert.equal(notIn.row.outcome, 'STATE_CONFLICT');
    const ignored = await run({ action: 'item-remove', 'group-id': G1, item: [I2] }, { groups: [G()], ignoreWrite: true });
    assert.equal(ignored.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.equal(ignored.row.readBack.mismatched[0].field, `item:${I2}`);
});

test('nothing but the reads of the page and the one registered write is ever sent: every request of every run above is a GET, a registered read POST or the one write', async () => {
    const { isReadRequest } = await import('../src/read-guard.mjs');
    const runs = [
        run(CREATE, { catalogue }), run({ action: 'update', 'group-id': G1, name: 'xhs-test 新名' }, { groups: [G()] }), run({ action: 'stop', 'group-id': G1 }, { groups: [G()] }),
        run({ action: 'delete', 'group-id': G1 }, { groups: [G({ status: 3 })], deletedReadable: true }), run({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, { groups: [G()], catalogue }),
        run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }, { groups: [G()] }), run({ action: 'item-remove', 'group-id': G1, item: [I2] }, { groups: [G()] }),
    ];
    for (const { h } of await Promise.all(runs)) {
        for (const s of h.seen) {
            const isWrite = WRITE_PATHS.includes(s.pathname);
            assert.equal(isWrite || isReadRequest(s.method, s.pathname, s.rawBody, s.search), true, `${s.method} ${s.pathname}`);
        }
        assert.equal(writesOf(h).length, 1);
    }
});

// ════════ edges the mutation run found untested ════════

const runWrapped = async (opts, cfg, wrap) => {
    const p = platform(cfg);
    const h = harness((r) => wrap(r, p) ?? p.handler(r));
    const out = await cmd.run({ execute: true, ...opts }, h.ctx);
    return { out, r: out.result, row: out.result.items?.[0], h, st: p.st };
};

test('the commission minimum is a minimum, not a bound: exactly the lowest legal rate goes, a tenth under it does not (create and item-add)', async () => {
    const exact = await run({ ...CREATE, item: [`${I1}:1`] }, { catalogue });
    assert.equal(exact.row.outcome, 'VERIFIED_SUCCESS', exact.row.detail);
    const under = await run({ ...CREATE, item: [`${I1}:0.9`] }, { catalogue });
    assert.equal(under.row.outcome, 'STATE_CONFLICT');
    assert.match(under.row.detail, /最低佣金率不得低于1%/);
    const add = await run({ action: 'item-add', 'group-id': G1, item: [`${I3}:1`] }, { groups: [G()], catalogue });
    assert.equal(add.row.outcome, 'VERIFIED_SUCCESS', add.row.detail);
    const rate = await run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:1`] }, { groups: [G()] });
    assert.equal(rate.row.outcome, 'VERIFIED_SUCCESS', rate.row.detail);
    const rateUnder = await run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:0.9`] }, { groups: [G()] });
    assert.equal(rateUnder.row.outcome, 'STATE_CONFLICT');
});

test('the task cannot be read: the platform\'s own words or a changed answer are a missing piece of evidence (the group found by its name is the evidence); a lost connection ends the read-back, and a lost read is never answered with a second write', async () => {
    const words = await runWrapped(CREATE, { catalogue }, (r) => (r.pathname.endsWith('/get_task') ? { code: 500, success: false, msg: '任务服务繁忙' } : undefined));
    assert.equal(words.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(words.row.readBack.notes.join(' '), /the task's status could not be read \(.*任务服务繁忙.*\): the plan below is the evidence/);
    assert.equal(writesOf(words.h).length, 1);
    const changed = await runWrapped(CREATE, { catalogue }, (r) => (r.pathname.endsWith('/get_task') ? { code: 0, success: true, msg: '成功', data: { result: { status: 'x' } } } : undefined));
    assert.match(changed.row.readBack.notes.join(' '), /the task's status could not be read/);
    const lost = await runWrapped(CREATE, { catalogue }, (r) => { if (r.pathname.endsWith('/get_task')) throw new Error('connection reset'); return undefined; });
    assert.equal(lost.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(lost.row.detail, /the read-back failed \(.*connection reset/);
    assert.equal(writesOf(lost.h).length, 1);
});

test('the group header cannot be read after the write: said in a note, never a success — after a create, an item write, a stop and a delete', async () => {
    let wrote = false;
    const gone = (r) => {
        if (WRITE_PATHS.includes(r.pathname)) wrote = true;
        return wrote && r.pathname.endsWith('/query_group') ? ok(null) : undefined;
    };
    const created = await runWrapped(CREATE, { catalogue }, gone);
    assert.equal(created.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(created.row.readBack.notes.join(' '), /the plan group is listed but its header read answered no group/);
    assert.ok(created.row.targetId, 'the group found by its name is still named');
    wrote = false;
    const items = await runWrapped({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, { groups: [G()], catalogue }, gone);
    assert.match(items.row.readBack.notes.join(' '), /the group read answered no group after the task/);
    wrote = false;
    const update = await runWrapped({ action: 'update', 'group-id': G1, name: '新名' }, { groups: [G()] }, gone);
    assert.match(update.row.readBack.notes.join(' '), /the group read answered no group after the save/);
    wrote = false;
    const stop = await runWrapped({ action: 'stop', 'group-id': G1 }, { groups: [G()] }, gone);
    assert.match(stop.row.readBack.notes.join(' '), /the group read answered no group after the stop/);
    wrote = false;
    const del = await runWrapped({ action: 'delete', 'group-id': G1 }, { groups: [G({ status: 3 })] }, gone);
    assert.match(del.row.readBack.notes.join(' '), /the group read answered no group after the delete/);
});

test('a group whose read does not report its buyers is not edited: the page sends the buyers with every save and every picker verdict needs them', async () => {
    const noBuyers = (r) => {
        if (!r.pathname.endsWith('/query_group')) return undefined;
        const out = platform({ groups: [G()] }).handler(r);
        delete out.data.plan_group_info.distrbutor_infos;
        return out;
    };
    const update = await runWrapped({ action: 'update', 'group-id': G1, name: '新名' }, { groups: [G()] }, noBuyers);
    assert.equal(update.row.outcome, 'STATE_CONFLICT');
    assert.match(update.row.detail, /did not report its buyers: the page sends them with every save/);
    assert.equal(writesOf(update.h).length, 0);
    const add = await runWrapped({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, { groups: [G()], catalogue }, noBuyers);
    assert.equal(add.row.outcome, 'STATE_CONFLICT');
    assert.match(add.row.detail, /did not report its buyers: the picker's verdict needs them/);
    assert.equal(writesOf(add.h).length, 0);
});

test('an update: a name another group already has is refused (the group itself does not count), and the preview says what is to change', async () => {
    const taken = await run({ action: 'update', 'group-id': G1, name: 'xhs-test 另一个' }, { groups: [G(), G({ group_id: id24('g', 2), name: 'xhs-test 另一个' })] });
    assert.equal(taken.row.outcome, 'STATE_CONFLICT');
    assert.match(taken.row.detail, new RegExp(`another plan group already has the name \\(${id24('g', 2)}\\)`));
    assert.equal(writesOf(taken.h).length, 0);
    const own = await run({ action: 'update', 'group-id': G1, name: '旧名', 'long-term': true }, { groups: [G()] });
    assert.equal(own.row.outcome, 'VERIFIED_SUCCESS', 'the same name as its own is no clash');
    const preview = async (opts) => (await cmd.run(opts, harness(platform().handler).ctx)).result;
    assert.deepEqual((await preview({ action: 'update', 'group-id': G1, name: '新名' })).change, { name: '新名' });
    assert.deepEqual((await preview({ action: 'update', 'group-id': G1, 'buyer-id': [B1, B2] })).change, { buyers: 2 });
    assert.deepEqual((await preview({ action: 'update', 'group-id': G1, start: '2026-10-20', end: '2026-10-30' })).change, { window: { longTerm: false, start: '2026-10-20', end: '2026-10-30' } });
    assert.deepEqual((await preview({ action: 'update', 'group-id': G1, 'long-term': true })).change, { window: { longTerm: true } });
    assert.deepEqual((await preview({ action: 'update', 'group-id': G1, end: '2026-10-30' })).change, { window: { longTerm: false, end: '2026-10-30' } });
});

test('what each action says before it sends: a stop ends the plan, a delete removes it; an add needs the items absent, the others present; the read-back lag waits the settle\'s two seconds', async () => {
    const stop = await run({ action: 'stop', 'group-id': G1 }, { groups: [G()] });
    const del = await run({ action: 'delete', 'group-id': G1 }, { groups: [G({ status: 3 })] });
    assert.match(stop.r.reach, /the plan ends .* NOT reversible/);
    assert.match(del.r.reach, /the plan group and every plan in it are removed; NOT reversible/);
    const preview = async (opts) => (await cmd.run(opts, harness(platform().handler).ctx)).result;
    assert.match((await preview({ action: 'stop', 'group-id': G1 })).note, /only a 待开始 \/ 推广中 group can be stopped/);
    assert.match((await preview({ action: 'delete', 'group-id': G1 })).note, /only a 已结束 \/ 已关闭 group can be deleted/);
    assert.match((await preview({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] })).note, /the items must not be in the plan yet and must be selectable/);
    assert.match((await preview({ action: 'item-rate', 'group-id': G1, item: [`${I1}:5`] })).note, /the body shows null for each plan id/);
    assert.match((await preview({ action: 'item-remove', 'group-id': G1, item: [I1] })).note, /the items must be in the plan/);
    assert.match((await preview({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] })).items[0].request.url, /batch_create_plan$/);
    assert.match((await preview({ action: 'item-remove', 'group-id': G1, item: [I1] })).items[0].request.url, /batch_update_plan$/);
    const lag = await run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }, { groups: [G()], lagReads: 1 });
    assert.deepEqual(lag.h.sleeps.filter((ms) => ms === 2000), [2000]);
    const stuck = await run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }, { groups: [G()], keepOldRate: true });
    assert.deepEqual(stuck.h.sleeps.filter((ms) => ms === 2000), [2000, 2000, 2000]);
    const upd = await run({ action: 'update', 'group-id': G1, name: '新名' }, { groups: [G()], ignoreWrite: true });
    assert.deepEqual(upd.h.sleeps.filter((ms) => ms === 2000), [2000, 2000, 2000]);
    const st = await run({ action: 'stop', 'group-id': G1 }, { groups: [G()], ignoreWrite: true });
    assert.deepEqual(st.h.sleeps.filter((ms) => ms === 2000), [2000, 2000, 2000]);
});

test('the plan lists are read whole or not at all: a total larger than the rows (the next page empty) stops the run before anything is sent', async () => {
    const short = (suffix, listKey, pageOf) => (r, p) => {
        if (!r.pathname.endsWith(suffix)) return undefined;
        const out = p.handler(r);
        const second = pageOf(r) >= 2;
        return { ...out, data: { ...out.data, total: out.data.total + 7, [listKey]: second ? [] : out.data[listKey] } };
    };
    const plans = await runWrapped({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }, { groups: [G()] }, short('/query_plan_list', 'plan_infos', (r) => r.body.page));
    assert.deepEqual([plans.row.outcome, plans.row.notSent], ['FAILED', true]);
    assert.match(plans.row.detail, /the item list of the group could not be read completely/);
    const names = await runWrapped(CREATE, { catalogue, groups: [G({ name: 'xhs-test 定向 其它' })] }, short('/query_group_list', 'plan_group_infos', (r) => Number(r.query.page)));
    assert.deepEqual([names.row.outcome, names.row.notSent], ['FAILED', true]);
    assert.match(names.row.detail, /the plan group list could not be read completely/);
    assert.equal(writesOf(names.h).length, 0);
});

// ════════ edges of the final mutation pass ════════

test('a "no" with a re-rate or a removal applied in part: the items that did change keep the way back — not FAILED, the undo (the old commissions) and the re-check stay', async () => {
    const group = () => G({ plans: [{ plan_id: P1, item_id: I1, rate_bp: 1250, status: 2 }, { plan_id: P2, item_id: I2, rate_bp: 800, status: 2 }] });
    const rate = await run({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`, `${I2}:7`] }, { groups: [group()], taskStatus: 4, applyOnFailure: true, partial: true, taskResult: { result_msg: '1个商品失败' } });
    assert.equal(rate.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(rate.row.readBack.notes.join(' '), /yet the plan's items read back changed: it is not called a failure/);
    assert.match(rate.row.undo, new RegExp(`direct-plan --action item-rate --group-id ${G1} --item ${I1}:12.5,${I2}:8 --execute`));
    assert.ok(rate.row.recheck);
    assert.deepEqual(rate.row.readBack.mismatched.map((m) => m.field), [`rate:${I2}`], 'only the second item still has its old commission');
    assert.deepEqual(rate.row.readBack.unverified, []);
    const remove = await run({ action: 'item-remove', 'group-id': G1, item: [I1, I2] }, { groups: [group()], taskStatus: 4, applyOnFailure: true, partial: true, taskResult: { result_msg: '1个商品失败' } });
    assert.equal(remove.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(remove.row.undo, /direct-plan --action item-add/);
});

test('the notes about a "no": none without one; the duplicates and the unreadable header say the "no" only when there was one; after a stop the list still shows the group, after a delete it does not', async () => {
    let wrote = false;
    const gone = (r) => {
        if (WRITE_PATHS.includes(r.pathname)) wrote = true;
        return wrote && r.pathname.endsWith('/query_group') ? ok(null) : undefined;
    };
    const quiet = await runWrapped(CREATE, { catalogue }, gone);
    assert.doesNotMatch(quiet.row.readBack.notes.join(' '), /reported a refusal/);
    wrote = false;
    const refused = await runWrapped(CREATE, { catalogue, taskStatus: 4, applyOnFailure: true }, gone);
    assert.match(refused.row.readBack.notes.join(' '), /reported a refusal \(the task finished FAIL\), yet the group is listed/);
    wrote = false;
    const itemsQuiet = await runWrapped({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, { groups: [G()], catalogue }, gone);
    assert.doesNotMatch(itemsQuiet.row.readBack.notes.join(' '), /reported a refusal/);
    wrote = false;
    const itemsRefused = await runWrapped({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, { groups: [G()], catalogue, taskStatus: 4, applyOnFailure: true }, gone);
    assert.match(itemsRefused.row.readBack.notes.join(' '), /reported a refusal \(the task finished FAIL\); with the group unreadable it is not known whether anything changed/);
    const twoQuiet = await run(CREATE, { catalogue, duplicateOnCreate: true });
    assert.doesNotMatch(twoQuiet.row.readBack.notes.join(' '), /reported a refusal/);
    wrote = false;
    const stop = await runWrapped({ action: 'stop', 'group-id': G1 }, { groups: [G()] }, gone);
    assert.match(stop.row.readBack.notes.join(' '), /after the stop, yet the list still shows it/);
    wrote = false;
    const del = await runWrapped({ action: 'delete', 'group-id': G1 }, { groups: [G({ status: 3 })] }, gone);
    assert.match(del.row.readBack.notes.join(' '), /after the delete and the list no longer shows it/);
});

test('the preview of each item action builds its own body: an add carries the rates, a re-rate the rates with plan ids still null, a removal the status 4 with plan ids null', async () => {
    const preview = async (opts) => (await cmd.run(opts, harness(platform().handler).ctx)).result.items[0].request.body;
    assert.deepEqual(await preview({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }), { group_id: G1, plan_infos: [{ item_id: I3, distributor_rate: '5' }] });
    assert.deepEqual(await preview({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }), { group_id: G1, plan_infos: [{ distributor_rate: '6', plan_id: null, item_id: I1 }] });
    assert.deepEqual(await preview({ action: 'item-remove', 'group-id': G1, item: [I1] }), { group_id: G1, plan_infos: [{ plan_id: null, plan_status: 4, item_id: I1 }] });
});

// ════════ what the independent review of this family found ════════

test('an update is judged on everything the save re-sends: a platform that alters a buyer or a time on a rename is told, not called VERIFIED; the buyers the group says it has must be the ones the header lists, or nothing is sent', async () => {
    let wrote = false;
    const altered = await runWrapped({ action: 'update', 'group-id': G1, name: 'xhs-test 新名' }, { groups: [G({ buyer_ids: [B1, B2] })], buyers: [B1, B2] }, (r, p) => {
        if (r.pathname.endsWith('/update_group')) wrote = true;
        if (wrote && r.pathname.endsWith('/query_group')) {
            const out = p.handler(r);
            out.data.plan_group_info.distrbutor_infos = out.data.plan_group_info.distrbutor_infos.slice(0, 1);      // a buyer gone
            out.data.plan_group_info.start_time += 3600_000;                                                          // a start moved
            return out;
        }
        return undefined;
    });
    assert.equal(altered.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(altered.row.readBack.mismatched.map((m) => m.field).sort(), ['buyerCount', 'buyersDigest', 'startTime']);
    assert.deepEqual(altered.row.readBack.matched.sort(), ['endTime', 'name']);
    // a header that lists fewer buyers than the group has (or other ones): the save would drop buyers, so nothing is sent
    const fewer = await run({ action: 'update', 'group-id': G1, name: 'xhs-test 新名' }, { groups: [G()], buyerListTotal: 3 });
    assert.deepEqual([fewer.row.outcome, writesOf(fewer.h).length], ['STATE_CONFLICT', 0]);
    assert.match(fewer.row.detail, /the group has 3 buyer\(s\) by its own count and the header lists 1: sending the header's list back would change the buyers/);
    const stray = await runWrapped({ action: 'update', 'group-id': G1, name: 'xhs-test 新名' }, { groups: [G()] }, (r, p) => {
        if (!r.pathname.endsWith('/query_plan_group_distributor_list')) return undefined;
        const out = p.handler(r);
        out.data.distributor_infos[0].user_id = B3;
        return out;
    });
    assert.deepEqual([stray.row.outcome, writesOf(stray.h).length], ['STATE_CONFLICT', 0]);
    assert.match(stray.row.detail, /buyer\(s\) the group's own list names are not in the header's list/);
    // the same second opinion before an add (the picker's verdict is for these buyers)
    const add = await run({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, { groups: [G()], catalogue, buyerListTotal: 4 });
    assert.deepEqual([add.row.outcome, writesOf(add.h).length], ['STATE_CONFLICT', 0]);
});

test('the buyers a save re-sends are not printed: a row shows how many and a digest; the ones the operator typed are shown as typed; the request that is sent still carries them', async () => {
    const own = await run({ action: 'update', 'group-id': G1, name: 'xhs-test 新名' }, { groups: [G({ buyer_ids: [B1, B2] })], buyers: [B1, B2] });
    const text = JSON.stringify(own.out.result);
    for (const id of [B1, B2]) assert.equal(text.includes(id), false, `${id} must not be printed`);
    assert.deepEqual(own.row.request.body.group_info.distributor_ids, { count: 2, digest: M.digestOf([B1, B2]) });
    assert.deepEqual(JSON.parse(writesOf(own.h)[0].rawBody).group_info.distributor_ids, [B1, B2], 'the platform is sent the real ids');
    const typed = await run({ action: 'update', 'group-id': G1, 'buyer-id': [B1, B2] }, { groups: [G()], buyers: [B1, B2] });
    assert.deepEqual(typed.row.request.body.group_info.distributor_ids, [B1, B2], 'the operator\'s own input is shown back');
    const created = await run(CREATE, { catalogue });
    assert.deepEqual(created.row.request.body.group_info.distributor_ids, [B1]);
});

test('an answer is about the group asked for: a header or an item row of another group is a changed answer — nothing is sent on it', async () => {
    const otherHeader = await runWrapped({ action: 'stop', 'group-id': G1 }, { groups: [G()] }, (r, p) => {
        if (!r.pathname.endsWith('/query_group')) return undefined;
        const out = p.handler(r);
        out.data.plan_group_info.group_id = id24('g', 9);
        return out;
    });
    assert.deepEqual([otherHeader.row.outcome, otherHeader.row.notSent, writesOf(otherHeader.h).length], ['FAILED', true, 0]);
    assert.match(otherHeader.row.detail, /answered another group/);
    const otherRows = await runWrapped({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }, { groups: [G()] }, (r, p) => {
        if (!r.pathname.endsWith('/query_plan_list')) return undefined;
        const out = p.handler(r);
        for (const x of out.data.plan_infos) x.group_id = id24('g', 9);
        return out;
    });
    assert.deepEqual([otherRows.row.outcome, otherRows.row.notSent, writesOf(otherRows.h).length], ['FAILED', true, 0]);
    assert.match(otherRows.row.detail, /row\(s\) of the item list answered another group/);
});

test('a FAILED row still says how to look: a platform "no" or a timeout code on a create does not say nothing was made, and an item write refused with the plan unchanged may only look unchanged for a lagging read', async () => {
    const timeout = await run(CREATE, { catalogue, answers: { [CREATE_PATH]: { code: -1, success: false, msg: 'rpc i/o timeout', data: null } } });
    assert.equal(timeout.row.outcome, 'FAILED');
    assert.match(timeout.row.detail, /the platform said no: rpc i\/o timeout/);
    assert.ok(timeout.row.recheck.startsWith('xhs direct-plans --name'));
    assert.equal(writesOf(timeout.h).length, 1);
    const task = await run(CREATE, { catalogue, taskStatus: 4, taskResult: { result_msg: '商品不可选' } });
    assert.equal(task.row.outcome, 'FAILED');
    assert.ok(task.row.recheck.startsWith('xhs direct-plans --name'));
    const items = await run({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, { groups: [G()], catalogue, taskStatus: 4, taskResult: { result_msg: '失败' } });
    assert.equal(items.row.outcome, 'FAILED');
    assert.match(items.row.recheck, new RegExp(`xhs direct-plans --group-id ${G1}`));
    const sync = await run({ action: 'update', 'group-id': G1, name: 'xhs-test 新名' }, { groups: [G()], answers: { '/api/edith/distribution/plans/update_group': { code: -1, success: false, msg: 'rpc i/o timeout', data: null } } });
    assert.equal(sync.row.outcome, 'FAILED');
    assert.match(sync.row.recheck, new RegExp(`--group-id ${G1}`));
});

test('rows that contradict themselves are not judged on: a rate and its percent text that disagree stop an item write before sending and are told after one', async () => {
    const skewed = (r, p) => {
        if (!r.pathname.endsWith('/query_plan_list')) return undefined;
        const out = p.handler(r);
        out.data.plan_infos[0].percent_rate = '9.9';          // 9.9 against 1250 basis points
        return out;
    };
    const before = await runWrapped({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`] }, { groups: [G()] }, skewed);
    assert.deepEqual([before.row.outcome, writesOf(before.h).length], ['STATE_CONFLICT', 0]);
    assert.match(before.row.detail, /a row of the plan list contradicts itself.*percent_rate 9\.9 and rate 1250/);
    let wrote = false;
    const after = await runWrapped({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, { groups: [G()], catalogue }, (r, p) => {
        if (r.pathname.endsWith('/batch_create_plan')) wrote = true;
        return wrote ? skewed(r, p) : undefined;
    });
    assert.equal(after.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(after.row.readBack.notes.join(' '), /a row of the plan list contradicts itself/);
});

test('the same plan in another order of rows is the same plan: a refused item write that changed nothing is FAILED however the platform orders its rows on the second read', async () => {
    const group = () => G({ plans: [{ plan_id: P1, item_id: I1, rate_bp: 1250, status: 2 }, { plan_id: P2, item_id: I2, rate_bp: 800, status: 2 }] });
    let wrote = false;
    const reversed = await runWrapped({ action: 'item-rate', 'group-id': G1, item: [`${I1}:6`, `${I2}:7`] }, { groups: [group()], taskStatus: 4, taskResult: { result_msg: '失败' }, ignoreWrite: true }, (r, p) => {
        if (r.pathname.endsWith('/batch_update_plan')) wrote = true;
        if (wrote && r.pathname.endsWith('/query_plan_list')) {
            const out = p.handler(r);
            out.data.plan_infos.reverse();
            return out;
        }
        return undefined;
    });
    assert.equal(reversed.row.outcome, 'FAILED', reversed.row.detail);
    assert.equal('undo' in reversed.row, false);
});

test('after a part-done add the undo removes only the items that are in the plan', async () => {
    const part = await run({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`, `${I4}:6`] }, { groups: [G()], catalogue, taskStatus: 3, partial: true, taskResult: { total: 2, failed_count: 1 } });
    assert.equal(part.row.outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(part.row.undo, new RegExp(`direct-plan --action item-remove --group-id ${G1} --item ${I3} --execute`));
    assert.doesNotMatch(part.row.undo, new RegExp(I4));
    const nothing = await run({ action: 'item-add', 'group-id': G1, item: [`${I3}:5`] }, { groups: [G()], catalogue, ignoreWrite: true });
    assert.equal('undo' in nothing.row, false, 'nothing came in, nothing to remove');
});

test('a plan row of a product the platform has deleted does not lock the group: it is read by target_id, shown as gone, and can be removed', async () => {
    const gone = (r, p) => {
        if (!r.pathname.endsWith('/query_plan_list')) return undefined;
        const out = p.handler(r);
        if (out.data.plan_infos[1]) out.data.plan_infos[1].item_info = null;           // the second item's product was deleted (until the row itself is removed)
        return out;
    };
    const rm = await runWrapped({ action: 'item-remove', 'group-id': G1, item: [I2] }, { groups: [G()] }, gone);
    assert.deepEqual([rm.row.outcome, writesOf(rm.h).length], ['VERIFIED_SUCCESS', 1]);
    assert.deepEqual(JSON.parse(writesOf(rm.h)[0].rawBody).plan_infos, [{ plan_id: id24('p', 2), plan_status: 4, item_id: I2 }]);
});

test('an edited start is not before today either (the page\'s date picker offers no earlier day)', async () => {
    const future = Date.parse('2026-10-20T09:00:00+08:00');
    const past = await run({ action: 'update', 'group-id': G1, start: '2020-01-01' }, { groups: [G({ status: 1, start_time: future })] });
    assert.deepEqual([past.row.outcome, writesOf(past.h).length], ['STATE_CONFLICT', 0]);
    assert.match(past.row.detail, /--start is before today/);
});

test('buyerListProblem: a header that lists no buyers is not compared (and costs no request); a count that differs or a buyer the header lacks is a conflict in words; the same buyers in any order agree', async () => {
    const asked = [];
    const readOf = (answer) => async (path, opts) => { asked.push([path, opts.query]); return { data: answer }; };
    const two = { total: 2, distributor_infos: [{ user_id: B1 }, { user_id: B2 }] };
    assert.equal(await buyerListProblem(readOf(two), { groupId: G1, buyerIds: null }), null);
    assert.deepEqual(asked, [], 'nothing to compare, so no request either');
    assert.equal(await buyerListProblem(readOf(two), { groupId: G1, buyerIds: [B2, B1] }), null);
    assert.deepEqual(asked, [[M.DIRECT_PATHS.groupBuyers, M.groupBuyersQuery(G1)]]);
    assert.match(await buyerListProblem(readOf(two), { groupId: G1, buyerIds: [B1] }), /2 buyer\(s\) by its own count and the header lists 1/);
    assert.match(await buyerListProblem(readOf({ total: 1, distributor_infos: [{ user_id: B3 }] }), { groupId: G1, buyerIds: [B1] }), /1 buyer\(s\) the group's own list names are not in the header's list/);
});

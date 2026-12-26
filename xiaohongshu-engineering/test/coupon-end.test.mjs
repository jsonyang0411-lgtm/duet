// `coupon-end` (the 券管理 list's 结束 button) against a simulated platform: the page's own rules for when the button exists, one DELETE with no body and no query, the read-back of the status and
// the finish time, and everything that must stop it before anything is sent. Every id and value is invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { END_BLOCKED_WORDS, END_HIDDEN_CHANNELS, STATUS, couponEndPath, couponEndProblem, isEnded, judgeEnd, readTemplateRow } from '../src/ark/coupon-write.mjs';
import { RISK, WRITES, assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as cmd from '../src/commands/coupon-end.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, usage } from './support/http-harness.mjs';
import { OTHER_ID, TID, couponHarness, couponPlatform, row, runCoupon, seq } from './support/coupon-platform.mjs';

const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true && e.exitCode === 2;
const urlOf = (id) => `https://ark.xiaohongshu.com/api/edith/coupon/templates/${id}`;
const del = (id, extra = {}) => ({ method: 'DELETE', url: urlOf(id), headers: [], ...extra });
const ongoing = (over = {}) => row({ basic_info: { display_status: 2, ...(over.basic_info ?? {}) }, ...Object.fromEntries(Object.entries(over).filter(([k]) => k !== 'basic_info')) });
const run = (opts, cfg) => runCoupon(cmd, { 'template-id': TID, ...opts }, cfg);

// ════════ the pure parts ════════

test('judgeEnd: 待领取 and 领取中 get the button; 已结束 (3 and 4) is already so; the channels the page hides, blocks or warns about are conflicts with the page\'s words; odd statuses are refused', () => {
    const t = (status, channel = 1001) => ({ status, promotion_channel: channel });
    assert.deepEqual(judgeEnd(t(STATUS.WAITING)), {});
    assert.deepEqual(judgeEnd(t(STATUS.ONGOING)), {});
    assert.deepEqual(judgeEnd(t(3)), { atDesired: true });
    assert.deepEqual(judgeEnd(t(4)), { atDesired: true });
    assert.equal(isEnded(3) && isEnded(4) && !isEnded(1) && !isEnded(2) && !isEnded(undefined), true);
    for (const ch of END_HIDDEN_CHANNELS) assert.match(judgeEnd(t(1, ch)).conflict, new RegExp(`no 结束 for channel ${ch}`));
    assert.deepEqual([...END_HIDDEN_CHANNELS].sort((a, b) => a - b), [2, 40, 49]);
    for (const ch of [62, 78, 44]) assert.equal(judgeEnd(t(2, ch)).conflict, END_BLOCKED_WORDS[ch]);
    assert.match(END_BLOCKED_WORDS[62], /群聊运营/);
    assert.match(END_BLOCKED_WORDS[44], /积分兑换/);
    assert.match(judgeEnd(t(0)).conflict, /neither 待领取 nor 领取中/);
    assert.match(judgeEnd(t(9999)).conflict, /display_status 9999/);
    // an ended template of a blocked channel is simply ended: nothing to refuse
    assert.deepEqual(judgeEnd(t(3, 62)), { atDesired: true });
    for (const bad of [{}, { status: 1 }, { promotion_channel: 1001 }, { status: '1', promotion_channel: 1001 }]) assert.throws(() => judgeEnd(bad), mismatch, JSON.stringify(bad));
});

test('couponEndPath: the id goes into the path as the 6 – 64 letters, digits, - and _ of every other template read; anything that could add a segment or a query is a usage error', () => {
    assert.equal(couponEndPath(TID), `edith:/coupon/templates/${TID}`);
    for (const bad of ['../x', 'a/b', 'a b c d e f', 'ab', 'x'.repeat(65), 'abc?x=1', 'abc%2Fdef', '', undefined, 123456]) assert.throws(() => couponEndPath(bad), usage, String(bad));
});

test('readTemplateRow keeps the terms and drops the people: the creator, the finisher, the seller and the sender are never read out', () => {
    const parsed = readTemplateRow(row());
    const shown = JSON.stringify(parsed);
    for (const secret of ['SELLER-SECRET-1', 'CREATOR-SECRET-1', 'Creator Secret Name']) assert.equal(shown.includes(secret), false, secret);
    assert.equal(parsed.id, TID);
    assert.equal(parsed.terms.status, 1);
    assert.equal(parsed.terms.finish_ts_second, 0);
    for (const bad of [null, 'x', [], {}, { basic_info: null }, { basic_info: {} }, { basic_info: { template_id: 5 } }, { basic_info: { template_id: TID, display_status: '1' } },
        { basic_info: { template_id: TID, claim_time_config: [] } }, { basic_info: { template_id: TID, auto_renew_open: 'no' } }, { basic_info: { template_id: TID }, discount_info: { threshold_amount_fen: 1.5 } },
        { basic_info: { template_id: TID }, claim_limit: { claim_amount_info: { total_stock: '10' } } }, { basic_info: { template_id: TID }, defined_extra_info: { crowd_infos: 'x' } }]) {
        assert.throws(() => readTemplateRow(bad), mismatch, JSON.stringify(bad));
    }
});

// ════════ the registry ════════

test('the registry holds the end to its page request: DELETE, an id in the path, no body, no query — and not the list / create / edit paths the "*" would also match', () => {
    const e = writeEntry('coupon.template.end');
    assert.deepEqual([e.method, e.path, e.risk, e.undo, e.read, e.noBody, e.keys, e.live], ['DELETE', '/api/edith/coupon/templates/*', RISK.BUYER_VISIBLE, null, 'coupon', true, undefined, null]);
    assert.equal(assertWriteRequest(del(TID), 'coupon.template.end').id, 'coupon.template.end');
    for (const id of ['v2', 'edit', 'abc', 'x'.repeat(65), 'a.b.c.d.e', 'abc;rm_', 'abc%2Fdef', 'ab cde']) assert.throws(() => assertWriteRequest(del(id), 'coupon.template.end'), refused, id);
    assert.throws(() => assertWriteRequest(del(TID, { body: '{}' }), 'coupon.template.end'), refused, 'a body on a request that has none');
    assert.throws(() => assertWriteRequest({ ...del(TID), url: `${urlOf(TID)}?force=true` }, 'coupon.template.end'), refused, 'a query string');
    assert.throws(() => assertWriteRequest({ ...del(TID), url: `${urlOf(TID)}/item_infos` }, 'coupon.template.end'), refused, 'another path of the same family');
    assert.throws(() => assertWriteRequest({ ...del(TID), method: 'POST', body: '{}' }, 'coupon.template.end'), refused, 'the wrong method');
    assert.throws(() => assertWriteRequest({ ...del(TID), url: `https://other.example/api/edith/coupon/templates/${TID}` }, 'coupon.template.end'), refused, 'another origin');
    assert.equal(couponEndProblem('/api/edith/coupon/templates/v2').includes('not a template id'), true);
    assert.equal(couponEndProblem(undefined).length > 0, true);
});

test('the end is a write, never a read: the read guard refuses the DELETE and the POST to the same path, and the app is the one that signs promotionark', () => {
    assert.equal(isReadRequest('DELETE', `/api/edith/coupon/templates/${TID}`), false);
    assert.equal(isReadRequest('POST', '/api/edith/coupon/templates/v2', '{}'), false);
    assert.equal(isReadRequest('POST', `/api/edith/coupon/templates/${TID}`, '{}'), false);
    assert.equal(isReadRequest('GET', '/api/edith/coupon/templates/v2'), true, 'the list the command reads back is a GET');
    assert.equal(profileForPath(`/api/edith/coupon/templates/${TID}`).appId, 'promotionark');
    assert.equal(WRITES.filter((w) => w.path.startsWith('/api/edith/coupon/')).length, 3);
});

// ════════ the command ════════

test('preview: the DELETE with no body, nothing read, nothing sent, no undo; the result says it cannot be undone', async () => {
    const { r, h, st, out } = await run({}, { rows: [ongoing()] });
    assert.deepEqual([h.seen.length, st.writes.length, out.exitCode, r.executed, r.summary.overall, r.write.id, r.write.risk, r.write.undo], [0, 0, 0, false, 'PREVIEW_ONLY', 'coupon.template.end', 'buyer-visible', null]);
    const it = r.items[0];
    assert.deepEqual(it.request, { method: 'DELETE', url: urlOf(TID) });
    assert.equal('undo' in it, false);
    assert.match(r.effect, /cannot be undone/);
    assert.match(r.effect, /not stated by the page/);
    assert.equal(r.items[0].targetId, TID);
});

test('execute: the template is read, ONE DELETE as the page sends it (no body, no query), the template is read again → VERIFIED_SUCCESS; the people of the row are not in the result', async () => {
    const { r, h, st, out, it } = await run({ execute: true }, { rows: [ongoing()] });
    assert.deepEqual(seq(h), ['GET coupon/templates/v2', `DELETE coupon/templates/${TID}`, 'GET coupon/templates/v2']);
    assert.deepEqual([h.seen[0].query.template_ids, h.seen[0].query.page, h.seen[0].query.page_size, h.seen[0].query.promotion_channels], [TID, '1', '10', '']);
    const sent = h.seen[1];
    assert.deepEqual([sent.rawBody, sent.search, st.writes.length], [null, '', 1]);
    assert.ok(sent.headers['x-s'] && sent.headers['x-t'], 'signed as promotionark');
    assert.equal(sent.headers['x-s-common'], undefined, 'promotionark sends no X-S-Common');
    assert.deepEqual([it.outcome, out.exitCode, it.targetId, it.readBack.matched, r.stopped], ['VERIFIED_SUCCESS', 0, TID, ['status_ended', 'finish_ts_set'], null]);
    assert.deepEqual(it.state, { status: { before: '领取中', after: '已结束' } });
    assert.equal('undo' in it, false, 'there is no way back');
    assert.match(h.notes[0], /^\[WRITE\] the template read, ONE DELETE/);
    const shown = JSON.stringify(r);
    for (const secret of ['SELLER-SECRET-1', 'CREATOR-SECRET-1', 'Creator Secret Name', 'example.invalid']) assert.equal(shown.includes(secret), false, secret);
});

test('a 待领取 template is ended the same way; a read that lags the write (the old status for two reads) is read again with a wait, the DELETE is sent once', async () => {
    const { st, h, it } = await run({ execute: true }, { rows: [row()], lag: 2 });
    assert.deepEqual([it.outcome, st.writes.length, it.readBack.reads, h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    assert.equal(it.state.status.before, '待领取');
});

test('already ended (3 or 4) → NO_CHANGE_NEEDED, nothing is sent', async () => {
    for (const status of [3, 4]) {
        const { it, st, h, out } = await run({ execute: true }, { rows: [row({ basic_info: { display_status: status } })] });
        assert.deepEqual([it.outcome, st.writes.length, h.seen.length, out.exitCode], ['NO_CHANGE_NEEDED', 0, 1, 0], String(status));
    }
});

test('a template the platform does not return → STATE_CONFLICT (an unknown id is answered ok with an empty list), nothing sent', async () => {
    const { it, st, out } = await run({ execute: true }, { rows: [] });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['STATE_CONFLICT', 0, 1]);
    assert.match(it.detail, /no template has the id/);
});

test('the page\'s own refusals: channels that have no 结束 button, blocked ones with the page\'s tooltip, 积分兑换 with its warning, and a status the button is not shown for → STATE_CONFLICT, nothing sent', async () => {
    for (const [channel, re] of [[40, /no 结束 for channel 40/], [2, /no 结束 for channel 2/], [49, /no 结束 for channel 49/], [62, /群聊运营/], [78, /天天领券不支持结束/], [44, /积分兑换/]]) {
        const { it, st } = await run({ execute: true }, { rows: [row({ basic_info: { promotion_channel: channel } })] });
        assert.deepEqual([it.outcome, st.writes.length], ['STATE_CONFLICT', 0], String(channel));
        assert.match(it.detail, re);
    }
    const odd = await run({ execute: true }, { rows: [row({ basic_info: { display_status: 0 } })] });
    assert.deepEqual([odd.it.outcome, odd.st.writes.length], ['STATE_CONFLICT', 0]);
});

test('a platform that answers ok and does not end it → ACCEPTED_UNVERIFIED with both values and the recheck read (after the waits); the DELETE was sent once', async () => {
    const { it, st, out, h } = await run({ execute: true }, { rows: [row()], ignoreWrite: true });
    assert.deepEqual([it.outcome, st.writes.length, out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(it.readBack.mismatched, [{ field: 'status_ended', requested: true, observed: false }, { field: 'finish_ts_set', requested: true, observed: false }]);
    assert.match(it.recheck, /^xhs coupon --template-id c0ffee00c0ffee00c0ffee01 /);
    assert.deepEqual(h.sleeps, [2000, 2000, 2000]);
});

test('the platform says no → FAILED with its words and no read-back claim; a lost answer → INDETERMINATE with the recheck, and nothing is re-sent', async () => {
    const no = await run({ execute: true }, { rows: [row()], say: { code: -1, success: false, msg: '券已被其他任务锁定', data: null } });
    assert.deepEqual([no.it.outcome, no.out.exitCode, no.st.writes.length], ['FAILED', 1, 1]);
    assert.match(no.it.detail, /券已被其他任务锁定/);
    const lost = await run({ execute: true }, { rows: [row()], lose: true });
    assert.deepEqual([lost.it.outcome, lost.st.writes.length, lost.out.exitCode], ['INDETERMINATE', 1, 1]);
    assert.match(lost.it.detail, /do not re-send/);
    assert.match(lost.it.recheck, /xhs coupon --template-id/);
});

test('a list that ignores template_ids (another template comes back) is a changed answer: nothing is sent', async () => {
    const { it, st } = await run({ execute: true }, { rows: [row({ basic_info: { template_id: OTHER_ID } })], ignoreIdFilter: true });
    assert.deepEqual([it.outcome, it.notSent, st.writes.length], ['FAILED', true, 0]);
    assert.match(it.detail, /did not apply that filter/);
});

test('a template with 自动续期 on says so in the row (the page does not say whether ending stops the renewal)', async () => {
    const { it } = await run({ execute: true }, { rows: [ongoing({ basic_info: { auto_renew_open: true } })] });
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.match(it.state.autoRenewalWasOn, /does not say whether ending it stops the renewal/);
});

test('usage is checked before anything is read; a write never goes over direct HTTP (not by flag, not by XHS_TRANSPORT)', async () => {
    for (const opts of [{}, { 'template-id': '' }, { 'template-id': '../x' }, { 'template-id': 'a b' }, { 'template-id': 'ab' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    for (const [o, env] of [[{ transport: 'http' }, {}], [{ 'http-acceptance': true }, {}], [{}, { XHS_TRANSPORT: 'http' }]]) {
        const p = couponPlatform({ rows: [row()] });
        const h = couponHarness(p.handler);
        h.ctx.env = env;
        await assert.rejects(() => cmd.run({ 'template-id': TID, execute: true, ...o }, h.ctx), usage, JSON.stringify([o, env]));
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
    // the one door HTTP has for a write is its ACCEPTANCE run, which the operator asks for by name (--transport http --http-acceptance); the result says so
    const acc = await run({ execute: true, transport: 'http', 'http-acceptance': true }, { rows: [row()] });
    assert.deepEqual([acc.r.transport, acc.r.httpAcceptanceRun, acc.it.outcome], ['http', true, 'VERIFIED_SUCCESS']);
    assert.ok(acc.h.notes.some((n) => /\[HTTP-WRITE\] the ACCEPTANCE run of coupon\.template\.end/.test(n)));
    // a preview names no transport that matters
    const pre = await run({ transport: 'http' }, { rows: [] });
    assert.equal(pre.r.summary.overall, 'PREVIEW_ONLY');
});

test('through the CLI: the preview needs no browser; bad ids exit 2 without touching it; the command is listed and its help says it cannot be undone', async () => {
    const chrome = await fakeChrome();
    try {
        const pre = await cli(['coupon-end', '--template-id', TID], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.equal(JSON.parse(pre.stdout).items[0].request.method, 'DELETE');
        for (const argv of [['coupon-end'], ['coupon-end', '--template-id', '../x'], ['coupon-end', '--template-id', TID, '--transport', 'http', '--execute'], ['coupon-end', '--template-id', TID, '--force']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  coupon-end /);
        assert.match((await cli(['coupon-end', '--help'], {})).stdout, /Ending cannot be undone/);
    } finally { await chrome.close(); }
});

test('readTemplateRow reads the crowd as the page does: crowd_infos a list, its first entry an object, crowd_id a text or a whole number; what is absent is no crowd, what is of another type is a changed answer', () => {
    const withInfo = (info) => readTemplateRow(row({ defined_extra_info: info }));
    assert.equal(withInfo({ crowd_infos: [{ crowd_id: 'crowd-123456' }] }).extra.crowdId, 'crowd-123456');
    assert.equal(withInfo({ crowd_infos: [{ crowd_id: 4242 }] }).extra.crowdId, 4242);
    for (const none of [{}, { crowd_infos: null }, { crowd_infos: [] }, { crowd_infos: [{}] }, { crowd_infos: [{ crowd_id: null }] }]) assert.equal(withInfo(none).extra.crowdId, undefined, JSON.stringify(none));
    for (const bad of [{ crowd_infos: 'x' }, { crowd_infos: {} }, { crowd_infos: [5] }, { crowd_infos: [null] }, { crowd_infos: ['x'] }, { crowd_infos: [{ crowd_id: {} }] }, { crowd_infos: [{ crowd_id: 1.5 }] },
        { crowd_infos: [{ crowd_id: true }] }]) {
        assert.throws(() => withInfo(bad), mismatch, JSON.stringify(bad));
    }
});

test('readTemplateRow: the terms are the row\'s own fields by their wire names, and a field that is absent is absent (never 0 or false)', () => {
    const t = readTemplateRow(row({ basic_info: { display_status: 2 } })).terms;
    assert.deepEqual(t, {
        template_id: TID, status: 2, promotion_channel: 1001, activity_name: 'xhs-test 满100减10', long_time_valid: false, auto_renewal: false, auto_remind_open: true,
        claim_start_ts_second: 1791561600, claim_end_ts_second: 1794153600, use_time_type: 1, use_start_ts_second: 1791561600, use_end_ts_second: 1794153600, valid_seconds_after_claim: 0,
        discount_type: 0, threshold_amount_fen: 10000, discount_amount_fen: 1000, claim_member_limit_type: 1, total_stock: 1000, user_claim_total_amount: 1, user_claim_day_amount: -1,
        user_has_valid_coupon_amount: -1, day_stock: -1, claimed_amount: 0, use_member_limit_type: 1, finish_ts_second: 0,
    });
    const bare = readTemplateRow({ basic_info: { template_id: TID } });
    assert.deepEqual(bare.terms, { template_id: TID });
    assert.deepEqual([bare.extra.supportAutoRenew, bare.extra.itemId, bare.extra.stageReleaseStocks, bare.extra.crowdId], [undefined, undefined, undefined, undefined]);
    const flags = readTemplateRow(row({ basic_info: { support_auto_renew: false, support_auto_remind: true, support_edit_item_limit: false } })).extra;
    assert.deepEqual([flags.supportAutoRenew, flags.supportAutoRemind, flags.supportEditItemLimit], [false, true, false]);
    const goods = readTemplateRow(row({ use_limit: { exclude_channel: true, product_use_limit: { item_id: 'item-1', allowed_item_task_ids: ['t1'], blocked_item_task_ids: ['t2'] } } })).extra;
    assert.deepEqual([goods.itemId, goods.allowedItemTaskIds, goods.blockedItemTaskIds, goods.excludeChannel], ['item-1', ['t1'], ['t2'], true]);
});

// ════════ the edges the first mutation pass found open ════════

test('the read-back is judged on what the platform shows: a template that is gone from the list after the DELETE is not "ended" (nothing to read back), and an end with no finish time is a mismatch', async () => {
    const gone = await run({ execute: true }, { rows: [row()], vanishAfterWrite: true });
    assert.deepEqual([gone.it.outcome, gone.st.writes.length, gone.out.exitCode], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(gone.it.readBack.unverified, ['status_ended', 'finish_ts_set']);
    assert.match(gone.it.detail, /not found in the read-back: status_ended, finish_ts_set/);
    assert.deepEqual(gone.it.state, { status: { before: '待领取', after: null } });
    // status 已结束 and a finish time of 0: the finish time was requested and is not there
    const noFinish = await run({ execute: true }, { rows: [row()], finishTs: 0 });
    assert.equal(noFinish.it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(noFinish.it.readBack.matched, ['status_ended']);
    assert.deepEqual(noFinish.it.readBack.mismatched, [{ field: 'finish_ts_set', requested: true, observed: false }]);
    // any positive finish time counts, the smallest one included
    const one = await run({ execute: true }, { rows: [row()], finishTs: 1 });
    assert.deepEqual([one.it.outcome, one.it.readBack.matched], ['VERIFIED_SUCCESS', ['status_ended', 'finish_ts_set']]);
});

test('the template list must add up: a total that is not the rows it came with is a changed answer, and nothing is sent', async () => {
    const { it, st } = await run({ execute: true }, { rows: [row()], totalOff: 1 });
    assert.deepEqual([it.outcome, it.notSent, st.writes.length], ['FAILED', true, 0]);
    assert.match(it.detail, /reports a different total than the rows it returned/);
});

test('an empty --site is not "the default site": it is refused, in the preview too (the execute path asks again, the preview does not)', async () => {
    const p = couponPlatform({ rows: [row()] });
    const h = couponHarness(p.handler);
    await assert.rejects(() => cmd.run({ 'template-id': TID, site: '' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ 'template-id': TID, site: '', execute: true }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});

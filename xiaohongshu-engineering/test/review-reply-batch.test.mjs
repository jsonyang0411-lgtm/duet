// `review-reply-batch` (reply to several reviews with one text — the 评价管理 list's 「批量回复」) against a simulated platform: the page's body (seller_id, content, review_id — snake_case),
// the platform's own gates (text on every review, the 回复评价 button), what is read before and after, the per-review read-back (the page shows no result per review), the counts, and what is
// never printed (the seller id, the buyer, the review text, the replies' text).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    BATCH_MAX, SELLER_ID_PLACEHOLDER, batchBody, batchReplyProblem, checkBatchText, judgeBatch, maskBatchRequest, parseReviewRefs, platformPrompt, readSellerId, requestedBatch,
} from '../src/ark/review-ops.mjs';
import { readReviewInfo } from '../src/ark/review-reply.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import * as cmd from '../src/commands/review-reply-batch.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, usage } from './support/http-harness.mjs';
import { SELLER, platform, reply, reviewRow } from './support/review-ops-platform.mjs';

const TEXT = '感谢您的反馈，我们会尽快处理';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const three = () => ({ 'R-1': reviewRow({ text: '商品破损' }), 'R-2': reviewRow({ text: '发货太慢' }), 'R-3': reviewRow({ text: '颜色不对' }) });
const REFS = ['R-1:4', 'R-2:4', 'R-3:4'];

const run = async (opts, cfg = {}, tweak) => {
    const p = platform({ reviews: three(), ...cfg });
    const h = harness(p.handler);
    if (tweak) tweak(h);
    const out = await cmd.run({ reviews: REFS, text: TEXT, ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/', '')}`);
const REVIEW = 'GET review/seller/get_review_info_by_review_id';
const COUNTS = 'POST review/seller/review_list_count_detail';
const SELLER_READ = 'GET seller/info/v2';
const WRITE = 'POST review/seller_reply';
const post = (body) => ({ method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/review/seller_reply', body: JSON.stringify(body) });
const goodBody = (o = {}) => ({ seller_id: SELLER, content: { text: TEXT }, review_id: ['R-1', 'R-2'], ...o });
const info = (o = {}) => ({
    review_info: { content: { text: '商品破损', images: [] }, anonymous: false, review_id: 'R-1', sku_score: 1, logistics_score: 5, service_score: 5, descendants: [], review_type: 4, create_time: 1790000000000, order_id: 'P1', ...o.review_info },
    button_list: [{ button_type: 9, disabled: 0, text: '回复评价' }], tags: [], user_info: { name: 'SECRET-BUYER' }, ...o.top,
});

// ════════ the pure parts ════════

test('parseReviewRefs: <reviewId>:<reviewType>, at most 10 (this tool\'s own limit), none twice, each part checked', () => {
    assert.deepEqual(parseReviewRefs(['R-1:4', ' R-2 : 12 ']), [{ reviewId: 'R-1', reviewType: 4 }, { reviewId: 'R-2', reviewType: 12 }]);
    const ten = Array.from({ length: BATCH_MAX }, (_, i) => `R-${i}:4`);
    assert.equal(parseReviewRefs(ten).length, 10);
    for (const bad of [undefined, [], ['R-1'], ['R-1:'], [':4'], ['R-1:x'], ['R-1:-1'], ['R-1:4:5'], ['a b:4'], ['R-1:4', 'R-1:4'], [...ten, 'R-99:4'], [7]]) {
        assert.throws(() => parseReviewRefs(bad), usage, JSON.stringify(bad)?.slice(0, 60));
    }
    assert.equal(BATCH_MAX, 10);
});

test('the batch body is the page\'s, as the request layer sends it: seller_id, content {text}, review_id — in that order, snake_case; the text is the page\'s (not empty, 300 characters)', () => {
    assert.equal(JSON.stringify(batchBody({ sellerId: 'S0123456789', text: '谢谢', reviewIds: ['A1', 'B2'] })), '{"seller_id":"S0123456789","content":{"text":"谢谢"},"review_id":["A1","B2"]}');
    assert.throws(() => batchBody({ sellerId: 'S', text: '', reviewIds: ['A1'] }), usage);
    assert.throws(() => batchBody({ sellerId: 'S', text: 'x'.repeat(301), reviewIds: ['A1'] }), usage);
    assert.throws(() => batchBody({ sellerId: 'S', text: '😀'.repeat(151), reviewIds: ['A1'] }), usage, 'held to 300 as UTF-16 units too');
    assert.throws(() => batchBody({ sellerId: 'S', text: 'x', reviewIds: [] }), usage);
    assert.throws(() => batchBody({ sellerId: 'S', text: 'x', reviewIds: ['a b'] }), usage);
});

test('the registry holds the batch form: a seller id and 1 to 10 distinct reviews, the text in content — and refuses what the single form is, and the other way round', () => {
    assert.equal(assertWriteRequest(post(goodBody()), 'review.reply.batch').id, 'review.reply.batch');
    assert.equal(assertWriteRequest(post(goodBody({ review_id: ['R-1'] })), 'review.reply.batch').id, 'review.reply.batch', 'a batch of one is still the batch form');
    assert.equal(assertWriteRequest(post(goodBody({ content: { text: 'x'.repeat(300) } })), 'review.reply.batch').id, 'review.reply.batch', '300 characters of one unit each');
    assert.equal(assertWriteRequest(post(goodBody({ content: { text: '😀'.repeat(150) } })), 'review.reply.batch').id, 'review.reply.batch');
    assert.throws(() => assertWriteRequest(post(goodBody({ content: { text: '😀'.repeat(151) } })), 'review.reply.batch'), (e) => refused(e) && /302 UTF-16 units/.test(e.message), '300 characters but 302 units');
    const ten = Array.from({ length: 10 }, (_, i) => `R-${i}`);
    assert.equal(assertWriteRequest(post(goodBody({ review_id: ten })), 'review.reply.batch').id, 'review.reply.batch');
    for (const [bad, re, why] of [
        [{ content: { text: TEXT }, review_id: ['R-1'] }, /seller_id/, 'the single form (no seller_id)'],
        [goodBody({ seller_id: SELLER_ID_PLACEHOLDER }), /seller_id/, 'a preview\'s placeholder'],
        [goodBody({ seller_id: '' }), /seller_id/, 'an empty seller id'],
        [goodBody({ seller_id: 123456789 }), /seller_id/, 'a number'],
        [goodBody({ review_id: [...ten, 'R-10'] }), /at most 10/, 'eleven reviews'],
        [goodBody({ review_id: [] }), /review_id/, 'no review'],
        [goodBody({ review_id: 'R-1' }), /review_id/, 'an id, not a list'],
        [goodBody({ review_id: ['R-1', 'R-1'] }), /twice/, 'a review twice'],
        [goodBody({ review_id: ['a b'] }), /review id/, 'a bad id'],
        [goodBody({ review_id: [7] }), /review id/, 'a number id'],
        [goodBody({ content: { text: '' } }), /non-empty/, 'empty text'],
        [goodBody({ content: { text: '   ' } }), /non-empty/, 'blank text'],
        [goodBody({ content: { text: 'x'.repeat(301) } }), /300/, '301 characters'],
        [goodBody({ content: { text: 'x', images: [] } }), /content must be \{text\}/, 'an extra content key'],
        [goodBody({ content: 'x' }), /content must be/, 'content a text'],
        [goodBody({ ignoreWarning: true }), /ignoreWarning|keys|body key/, 'a continue flag'],
        [goodBody({ confirmDelivery: true }), /confirmDelivery|keys|body key/, 'another continue flag'],
        [goodBody({ force: true }), /force|keys|body key/, 'force'],
        [goodBody({ sellerId: SELLER }), /sellerId|keys|body key/, 'the camelCase spelling the page code uses'],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'review.reply.batch'), (e) => refused(e) && re.test(e.message), why);
    // the single form refuses the batch body (its keys have no seller_id; exactly one review)
    assert.throws(() => assertWriteRequest(post(goodBody()), 'review.reply.create'), refused);
    assert.throws(() => assertWriteRequest(post(goodBody({ review_id: ['R-1'] })), 'review.reply.create'), (e) => refused(e) && /seller_id/.test(e.message));
    assert.equal(assertWriteRequest(post({ review_id: ['R-1'], content: { text: TEXT } }), 'review.reply.create').id, 'review.reply.create');
    const e = writeEntry('review.reply.batch');
    assert.deepEqual([e.risk, e.undo, e.read, e.live, e.path, e.method], ['buyer-visible', null, 'review', null, '/api/edith/review/seller_reply', 'POST']);
    assert.equal(isReadRequest('POST', '/api/edith/review/seller_reply', '{}'), false);
});

test('the body check itself refuses a continue flag by its name, whatever the key list', () => {
    for (const k of ['ignoreWarning', 'ignore_warning', 'confirmDelivery', 'bypassExpressNoVerification', 'force', 'skipCheck', 'skip_check']) {
        assert.match(batchReplyProblem({ ...goodBody(), [k]: true }), /continue \/ bypass flag/, k);
    }
    assert.equal(batchReplyProblem(goodBody()), null);
});

test('readSellerId: the one field of seller/info/v2 that is used; anything else about the answer is not carried', () => {
    assert.equal(readSellerId({ seller_id: SELLER, email: 'SECRET' }), SELLER);
    for (const bad of [null, [], {}, { seller_id: '' }, { seller_id: 7 }, { seller_id: 'a b c d e f' }, { sellerId: SELLER }]) assert.throws(() => readSellerId(bad), mismatch, JSON.stringify(bad));
});

test('judgeBatch: already (this text is a live reply), ready, and conflicts (no text, no reply button, a disabled one) that stop the whole run', () => {
    const rv = (o = {}, top = {}) => readReviewInfo(info({ review_info: o, top }), { reviewId: o.review_id ?? 'R-1' });
    const refs = (id) => ({ reviewId: id, reviewType: 4 });
    const ready = judgeBatch({ reviews: [{ ref: refs('R-1'), review: rv() }], text: TEXT });
    assert.deepEqual([ready.rows[0].state, ready.ready.length, ready.conflict, ready.atDesired], ['ready', 1, undefined, undefined]);
    const already = judgeBatch({ reviews: [{ ref: refs('R-1'), review: rv({ descendants: [reply(TEXT, 1)] }) }], text: TEXT });
    assert.deepEqual([already.rows[0].state, already.atDesired, already.ready.length], ['already', true, 0]);
    const refusedBefore = judgeBatch({ reviews: [{ ref: refs('R-1'), review: rv({ descendants: [reply(TEXT, 3)] }) }], text: TEXT });
    assert.deepEqual([refusedBefore.rows[0].state, refusedBefore.rows[0].repliesBefore], ['ready', 1], 'a reply the audit refused is not "already there"');
    const noText = judgeBatch({ reviews: [{ ref: refs('R-1'), review: rv({ content: { text: '', images: [] } }) }], text: TEXT });
    assert.match(noText.conflict, /review R-1: the review has no text/);
    const disabled = judgeBatch({ reviews: [{ ref: refs('R-1'), review: rv({}, { button_list: [{ button_type: 9, disabled: 1, text: '回复评价' }] }) }], text: TEXT });
    assert.match(disabled.conflict, /disabled/);
    const none = judgeBatch({ reviews: [{ ref: refs('R-1'), review: rv({}, { button_list: [{ button_type: 7, disabled: 0, text: '申诉评价', status: 0 }] }) }], text: TEXT });
    assert.match(none.conflict, /no 回复评价 button/);
    const mixed = judgeBatch({ reviews: [{ ref: refs('R-1'), review: rv() }, { ref: refs('R-2'), review: rv({ review_id: 'R-2', content: { text: '', images: [] } }) }], text: TEXT });
    assert.match(mixed.conflict, /1 of 2 review\(s\)/);
    assert.equal(mixed.ready.length, 1);
    // an already-answered review with a disabled button is still "already": what is there is not blocked by the button
    const both = judgeBatch({ reviews: [{ ref: refs('R-1'), review: rv({ descendants: [reply(TEXT, 2)] }, { button_list: [{ button_type: 9, disabled: 1, text: '回复评价' }] }) }], text: TEXT });
    assert.equal(both.atDesired, true);
});

test('requestedBatch: a live reply under each review, and the two counts moved by that many only when none of them had a reply before', () => {
    const counts = { reply: { replied: 4, unreplied: 6 } };
    const ready = (...before) => ({ ready: before.map((n, i) => ({ reviewId: `R-${i}`, repliesBefore: n })) });
    assert.deepEqual(requestedBatch({ judged: ready(0, 0), counts }), {
        requested: { 'reply:R-0': 'live', 'reply:R-1': 'live', repliedCount: 6, unrepliedCount: 4 }, countsComparable: true,
    });
    assert.deepEqual(requestedBatch({ judged: ready(0, 1), counts }), { requested: { 'reply:R-0': 'live', 'reply:R-1': 'live' }, countsComparable: false });
    assert.deepEqual(requestedBatch({ judged: ready(0), counts }), { requested: { 'reply:R-0': 'live', repliedCount: 5, unrepliedCount: 5 }, countsComparable: true }, 'one review is enough to compare');
    assert.deepEqual(requestedBatch({ judged: ready(), counts }), { requested: {}, countsComparable: false }, 'nothing sent asks for no count');
});

test('maskBatchRequest: the seller id is "***" in a result; a preview\'s placeholder stays as it is; the original is not changed', () => {
    const original = { method: 'POST', url: 'u', body: { seller_id: SELLER, content: { text: 'x' }, review_id: ['R-1'] } };
    const masked = maskBatchRequest(original);
    assert.equal(masked.body.seller_id, '***');
    assert.equal(original.body.seller_id, SELLER);
    const preview = { body: { seller_id: SELLER_ID_PLACEHOLDER, content: { text: 'x' }, review_id: ['R-1'] } };
    assert.equal(maskBatchRequest(preview), preview);
    assert.equal(maskBatchRequest({ body: { content: {} } }).body.content !== undefined, true);
    assert.equal(maskBatchRequest(null), null);
    for (const odd of [{ method: 'GET', url: 'u' }, { body: 'seller_id' }, { body: [] }, { body: null }]) assert.equal(maskBatchRequest(odd), odd, JSON.stringify(odd));
});

// ════════ the command ════════

test('preview: the exact request with a placeholder for the seller id, nothing read, nothing sent', async () => {
    const { r, h, out } = await run({});
    assert.deepEqual([h.seen.length, r.executed, r.summary.overall, r.write.id, out.exitCode, r.count, r.replyLength], [0, false, 'PREVIEW_ONLY', 'review.reply.batch', 0, 3, [...TEXT].length]);
    assert.deepEqual(r.items[0].request.body, { seller_id: SELLER_ID_PLACEHOLDER, content: { text: TEXT }, review_id: ['R-1', 'R-2', 'R-3'] });
    assert.equal(r.items[0].request.url, 'https://ark.xiaohongshu.com/api/edith/review/seller_reply');
    assert.deepEqual(r.limit, { perRun: 10, source: 'this tool (self-imposed); the page has none and the platform\'s is not known' });
    assert.equal('undo' in r.items[0], false, 'a reply has no undo');
    assert.equal(JSON.stringify(r).includes(SELLER), false);
});

test('--check: the reviews, the seller id and the counts are read (read only), what --execute would do is shown, nothing is sent; the seller id is not printed', async () => {
    const { r, h, st } = await run({ check: true });
    assert.deepEqual(seq(h), [REVIEW, REVIEW, REVIEW, SELLER_READ, COUNTS]);
    assert.equal(st.writes.length, 0);
    assert.equal(r.executed, false);
    assert.deepEqual(r.check.executeWould, { outcome: 'SEND', write: 'review.reply.batch', reviews: 3, skipped: 0, countsCompared: true });
    assert.deepEqual(r.check.reviews.map((x) => [x.reviewId, x.verdict]), [['R-1', 'ready'], ['R-2', 'ready'], ['R-3', 'ready']]);
    assert.equal(r.items[0].request.body.seller_id, '***');
    assert.equal(JSON.stringify(r).includes(SELLER), false);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
});

test('--check with a conflict reads only the reviews and says STATE_CONFLICT', async () => {
    const { r, h } = await run({ check: true }, { reviews: { ...three(), 'R-2': reviewRow({ text: '' }) } });
    assert.deepEqual(seq(h), [REVIEW, REVIEW, REVIEW]);
    assert.equal(r.check.executeWould.outcome, 'STATE_CONFLICT');
    assert.match(r.check.executeWould.why, /review R-2: the review has no text/);
});

test('execute: every review read, the seller id and the counts read, ONE POST as the page sends it, every review and the counts read again → VERIFIED_SUCCESS; nothing private is printed', async () => {
    const { r, h, st, out } = await run({ execute: true });
    assert.deepEqual(seq(h), [REVIEW, REVIEW, REVIEW, SELLER_READ, COUNTS, WRITE, REVIEW, REVIEW, REVIEW, COUNTS]);
    assert.deepEqual(h.seen.filter((s) => s.method === 'GET' && s.pathname.endsWith('review_info_by_review_id')).map((s) => s.query), [
        { review_id: 'R-1', review_type: '4' }, { review_id: 'R-2', review_type: '4' }, { review_id: 'R-3', review_type: '4' },
        { review_id: 'R-1', review_type: '4' }, { review_id: 'R-2', review_type: '4' }, { review_id: 'R-3', review_type: '4' },
    ]);
    assert.equal(st.writes.length, 1);
    assert.equal(h.seen[5].rawBody, `{"seller_id":"${SELLER}","content":{"text":"${TEXT}"},"review_id":["R-1","R-2","R-3"]}`);
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, it.targetId], ['VERIFIED_SUCCESS', 0, 'R-1,R-2,R-3']);
    assert.deepEqual(it.readBack.matched, ['reply:R-1', 'reply:R-2', 'reply:R-3', 'repliedCount', 'unrepliedCount']);
    assert.deepEqual(it.state, { reviews: { named: 3, sent: 3, leftOut: 0 } });
    assert.deepEqual(it.readBack.info.reviews.map((x) => [x.reviewId, x.replies, x.newReply.statusName]), [
        ['R-1', { before: 0, after: 1 }, '审核中'], ['R-2', { before: 0, after: 1 }, '审核中'], ['R-3', { before: 0, after: 1 }, '审核中']]);
    assert.deepEqual(it.readBack.info.counts, { before: { replied: 0, unreplied: 3 }, after: { replied: 3, unreplied: 0 }, compared: true });
    assert.equal('undo' in it, false);
    // the request the row shows has the seller id masked; no result, no note carries the seller id, the buyer, the review's text or the replies' text
    assert.equal(it.request.body.seller_id, '***');
    const printed = JSON.stringify(r) + h.notes.join('\n');
    for (const secret of [SELLER, 'SECRET-BUYER', 'SECRET-AVATAR', 'SECRET-EMAIL', 'SECRET-SELLER-NAME', '商品破损', '发货太慢', '颜色不对']) assert.equal(printed.includes(secret), false, secret);
    assert.deepEqual(r.reviewStates.map((x) => [x.reviewId, x.verdict]), [['R-1', 'ready'], ['R-2', 'ready'], ['R-3', 'ready']]);
});

test('a review that already has this very text as a live reply is left out of the request; when all do, NO_CHANGE_NEEDED and nothing is written', async () => {
    const reviews = { ...three(), 'R-1': reviewRow({ text: '商品破损', replies: [reply(TEXT, 1)] }) };
    const { r, st, h } = await run({ execute: true }, { reviews });
    assert.deepEqual(st.writes[0].body.review_id, ['R-2', 'R-3']);
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.items[0].state, { reviews: { named: 3, sent: 2, leftOut: 1 } });
    assert.deepEqual(r.reviewStates.map((x) => x.verdict), ['already', 'ready', 'ready']);
    assert.equal(h.seen.filter((s) => s.method === 'GET' && s.pathname.endsWith('review_info_by_review_id')).length, 3 + 2, 'only the reviews that were sent are read back');
    const all = await run({ execute: true }, { reviews: Object.fromEntries(Object.entries(three()).map(([id, row]) => [id, { ...row, replies: [reply(TEXT, 2)] }])) });
    assert.deepEqual([all.r.items[0].outcome, all.st.writes.length, all.out.exitCode], ['NO_CHANGE_NEEDED', 0, 0]);
    assert.deepEqual(seq(all.h), [REVIEW, REVIEW, REVIEW], 'no seller id and no counts are read when nothing is sent');
});

test('refused before sending (STATE_CONFLICT, nothing written, the seller id and the counts not even read): a review without text, one without the 回复评价 button, one with it disabled — all named', async () => {
    const reviews = { 'R-1': reviewRow({ text: '' }), 'R-2': reviewRow({ replyDisabled: 1 }), 'R-3': reviewRow({ noReplyButton: true }) };
    const { r, st, h, out } = await run({ execute: true }, { reviews });
    assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode, seq(h)], ['STATE_CONFLICT', 0, 1, [REVIEW, REVIEW, REVIEW]]);
    assert.match(r.items[0].detail, /3 of 3 review\(s\) cannot be replied to/);
    assert.match(r.items[0].detail, /review R-1: the review has no text/);
    assert.match(r.items[0].detail, /review R-2: .*disabled/);
    assert.match(r.items[0].detail, /review R-3: .*no 回复评价 button/);
    assert.deepEqual(r.reviewStates.map((x) => x.verdict), ['conflict', 'conflict', 'conflict']);
    // one bad review among good ones stops the whole run
    const one = await run({ execute: true }, { reviews: { ...three(), 'R-3': reviewRow({ replyDisabled: 1 }) } });
    assert.deepEqual([one.r.items[0].outcome, one.st.writes.length], ['STATE_CONFLICT', 0]);
});

test('the platform ignores one review: ACCEPTED_UNVERIFIED, that review named as not found in the read-back and the counts read back differently; exit 1; the POST was sent once', async () => {
    const { r, st, out } = await run({ execute: true }, { ignoreIds: ['R-2'] });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['ACCEPTED_UNVERIFIED', 1, 1]);
    assert.deepEqual(it.readBack.matched, ['reply:R-1', 'reply:R-3']);
    assert.deepEqual(it.readBack.unverified, ['reply:R-2']);
    assert.deepEqual(it.readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['repliedCount', 3, 2], ['unrepliedCount', 0, 1]]);
    assert.match(it.detail, /reply:R-2/);
    assert.match(it.recheck, /xhs review --review-id R-1 --review-type 4 ; xhs review --review-id R-2 --review-type 4 ; xhs review --review-id R-3 --review-type 4/);
    assert.match(it.recheck, /a second batch is a second public reply/);
});

test('a reply the audit refuses is a mismatch with its state; one the audit passes at once is live too', async () => {
    const refusedOne = await run({ execute: true }, { auditStatusOf: { 'R-2': 3 } });
    assert.equal(refusedOne.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(refusedOne.r.items[0].readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['reply:R-2', 'live', '审核拒绝']]);
    const through = await run({ execute: true }, { auditStatus: 2 });
    assert.equal(through.r.items[0].outcome, 'VERIFIED_SUCCESS');
});

test('the counts are not compared when a review already had an earlier reply (its place in the counts is not known); the per-review read-back still decides', async () => {
    const reviews = { ...three(), 'R-1': reviewRow({ text: '商品破损', replies: [reply('旧回复', 3)] }) };
    const { r } = await run({ execute: true }, { reviews });
    const it = r.items[0];
    assert.equal(it.outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(it.readBack.matched, ['reply:R-1', 'reply:R-2', 'reply:R-3']);
    assert.equal(it.readBack.info.counts.compared, false);
    assert.match(it.readBack.info.notes[0], /counts were not compared/);
});

test('a read that lags the write (the old replies for a few reads) is read again, with a wait; the POST is sent once; a read that never catches up is ACCEPTED_UNVERIFIED', async () => {
    const lagging = await run({ execute: true }, { lag: 6 });   // three reviews are read per round: two stale rounds
    assert.deepEqual([lagging.r.items[0].outcome, lagging.st.writes.length, lagging.r.items[0].readBack.reads, lagging.h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const stuck = await run({ execute: true }, { lag: 999 });
    assert.deepEqual([stuck.r.items[0].outcome, stuck.st.writes.length, stuck.r.items[0].readBack.reads], ['ACCEPTED_UNVERIFIED', 1, 4]);
});

test('the platform says no: FAILED with its words (the seller id masked if it echoes it), no read-back, and the row says to read every review before sending again', async () => {
    const { r, st, out } = await run({ execute: true }, { replyAnswer: { code: 500, success: false, msg: `账号 ${SELLER} 暂不可回复` } });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length], ['FAILED', 1, 1]);
    assert.match(it.detail, /暂不可回复/);
    assert.equal(JSON.stringify(r).includes(SELLER), false);
    assert.match(it.detail + JSON.stringify(it.answer), /\*\*\*/);
    assert.match(it.recheck, /whether some replies were made is not known until each review is read: xhs review --review-id R-1 --review-type 4/);
});

test('platformPrompt: the text fields of a dialog-like answer (title, content, message …), nothing else, at most 300 characters each; none → null', () => {
    assert.deepEqual(platformPrompt({ data: { title: '确认批量回复', content: '部分评价已回复', buttons: ['继续'], code: 1 } }), { title: '确认批量回复', content: '部分评价已回复' });
    assert.deepEqual(platformPrompt({ data: { tips: 'x'.repeat(400) } }).tips.length, 300);
    for (const none of [null, undefined, [], {}, { data: null }, { data: [] }, { data: {} }, { data: { title: '  ' } }, { data: { title: 5 } }, { data: 'text' }]) assert.equal(platformPrompt(none), null, JSON.stringify(none));
});

test('a second-confirmation answer (the platform asks to go on): FAILED with its words and its own text on the row; it is never answered or sent again; the row says to read before anything is sent', async () => {
    const answer = { code: 402, success: false, msg: '请确认后再提交', data: { title: '确认批量回复', content: '部分评价已有回复，是否继续？' } };
    const { r, st, out } = await run({ execute: true }, { replyAnswer: answer });
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.answer.code], ['FAILED', 1, 1, 402]);
    assert.deepEqual(it.platformPrompt, { title: '确认批量回复', content: '部分评价已有回复，是否继续？' });
    assert.match(it.detail, /请确认后再提交.*确认批量回复 \/ 部分评价已有回复，是否继续？.*does not continue past it/);
    assert.match(it.recheck, /read before sending anything again/);
    // a prompt that echoes the account's id is scrubbed like the platform's words
    const echo = await run({ execute: true }, { replyAnswer: { code: 402, success: false, msg: '请确认', data: { title: `账号 ${SELLER}`, content: '继续？' } } });
    assert.deepEqual(echo.r.items[0].platformPrompt, { title: '账号 ***', content: '继续？' });
    assert.equal(JSON.stringify(echo.r).includes(SELLER), false);
});

test('a platform that answers ok with no verdict the read-back can confirm and no reply anywhere is ACCEPTED_UNVERIFIED for every review', async () => {
    const { r } = await run({ execute: true }, { ignoreIds: ['R-1', 'R-2', 'R-3'] });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(r.items[0].readBack.unverified, ['reply:R-1', 'reply:R-2', 'reply:R-3']);
});

test('the answer for another review stops the run before anything is sent', async () => {
    const { r, st } = await run({ execute: true }, { answerFor: 'SOMEONE-ELSE' });
    assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
    assert.match(r.items[0].detail, /not the one asked for/);
});

test('a review the platform does not know stops the run before anything is sent', async () => {
    const { r, st } = await run({ execute: true, reviews: ['R-1:4', 'R-404:4'] });
    assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
    assert.match(r.items[0].detail, /could not be read/);
});

test('a site that is not one of the tool\'s is refused before anything is read; a conflict naming a review whose id contains "null" is printed as it is (no seller id was read: nothing is scrubbed)', async () => {
    await assert.rejects(() => run({ site: '' }), usage);
    const { r, st } = await run({ execute: true, reviews: ['R-null:4'] }, { reviews: { 'R-null': reviewRow({ text: '' }) } });
    assert.deepEqual([r.items[0].outcome, st.writes.length], ['STATE_CONFLICT', 0]);
    assert.match(r.items[0].detail, /1 of 1 review\(s\) cannot be replied to — review R-null: the review has no text/);
});

test('one review: the counts move by one and are compared; the read-back names the review', async () => {
    const { r } = await run({ execute: true, reviews: ['R-1:4'] });
    assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.items[0].readBack.matched, ['reply:R-1', 'repliedCount', 'unrepliedCount']);
});

test('every request of the command is made as ark-app-item, the application of the page (the seller read and the write included)', async () => {
    const apps = [];
    const { st } = await run({ execute: true }, {}, (h) => {
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => {
            const t = make(...a);
            const request = t.request.bind(t);
            t.request = (rq, opts) => { apps.push(opts?.app); return request(rq, opts); };
            return t;
        };
    });
    assert.equal(st.writes.length, 1);
    assert.equal(apps.length, 10);
    assert.deepEqual([...new Set(apps)], ['ark-app-item']);
});

test('usage is checked before anything is read or sent; a write (and its --check) never goes over direct HTTP, from the flag or from XHS_TRANSPORT', async () => {
    const bad = [
        { reviews: undefined }, { reviews: [] }, { reviews: ['R-1'] }, { reviews: ['R-1:4', 'R-1:4'] }, { reviews: Array.from({ length: 11 }, (_, i) => `R-${i}:4`) },
        { text: undefined }, { text: '' }, { text: '   ' }, { text: 'x'.repeat(301) }, { check: true, execute: true },
    ];
    for (const o of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ reviews: REFS, text: TEXT, execute: true, ...o }, h.ctx), usage, JSON.stringify(o));
        assert.equal(h.seen.length, 0);
    }
    for (const o of [{ execute: true, transport: 'http' }, { check: true, transport: 'http' }]) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => cmd.run({ reviews: REFS, text: TEXT, ...o }, h.ctx), usage, JSON.stringify(o));
        assert.deepEqual([h.seen.length, h.notes], [0, []]);
    }
    const env = harness(() => { throw new Error('nothing should be sent'); });
    env.ctx.env = { XHS_TRANSPORT: 'http' };
    await assert.rejects(() => cmd.run({ reviews: REFS, text: TEXT, execute: true }, env.ctx), usage);
    assert.equal(env.seen.length, 0);
});

test('the batch text is held to 300 as characters AND as UTF-16 units (the page\'s counting is not known): 300 Chinese characters pass, 150 emoji pass, 151 emoji do not — before anything is read', async () => {
    const { r } = await run({ text: '字'.repeat(300) });
    assert.equal(r.replyLength, 300);
    const emoji = await run({ text: '😀'.repeat(150) });
    assert.equal(emoji.r.replyLength, 150);
    assert.equal(emoji.r.items[0].request.body.content.text.length, 300);
    await assert.rejects(() => run({ text: '😀'.repeat(151) }), (e) => usage(e) && /302 UTF-16 units long \(151 characters\)/.test(e.message));
    await assert.rejects(() => run({ text: '字'.repeat(301) }), usage);
    assert.throws(() => checkBatchText('😀'.repeat(151)), usage);
    assert.equal(checkBatchText('😀'.repeat(150)).length, 300);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser and carries the placeholder; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['review-reply-batch'], ['review-reply-batch', '--reviews', 'R-1:4'], ['review-reply-batch', '--text', 'x'], ['review-reply-batch', '--reviews', 'R-1', '--text', 'x'],
            ['review-reply-batch', '--reviews', 'R-1:4', '--text', 'x', '--transport', 'http', '--execute']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['review-reply-batch', '--reviews', 'R-1:4,R-2:4', '--reviews', 'R-3:4', '--text', '谢谢'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        const body = JSON.parse(pre.stdout).items[0].request.body;
        assert.deepEqual(body, { seller_id: SELLER_ID_PLACEHOLDER, content: { text: '谢谢' }, review_id: ['R-1', 'R-2', 'R-3'] });
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  review-reply-batch /);
        assert.match((await cli(['review-reply-batch', '--help'], {})).stdout, /PUBLIC once the platform's audit passes them/);
    } finally { await chrome.close(); }
});

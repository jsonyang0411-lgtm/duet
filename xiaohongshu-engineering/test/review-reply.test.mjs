// `review` (one review, read) and `review-reply` (reply to one review) — the 评价管理 list's 「回复评价」 — against a simulated platform: the single-review read with the row's button list, the
// reply POST, and the audit state a new reply starts in. Asserted: the page's body (one id, snake_case), the platform's own gate (the 回复评价 button), what is read before and after, what is
// never printed (the buyer, the review's text, the replies' text), and the outcomes that are not clean.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    REPLY_MAX_CHARS, checkReplyText, checkReviewId, checkReviewType, infoQuery, judgeReply, observedAfter, readReviewInfo, replyBody, requestedAfter,
} from '../src/ark/review-reply.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { profileForPath } from '../src/sign.mjs';
import * as readCmd from '../src/commands/review.mjs';
import * as writeCmd from '../src/commands/review-reply.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { harness, mismatch, ok, usage } from './support/http-harness.mjs';

const INFO = '/api/edith/review/seller/get_review_info_by_review_id';
const REPLY = '/api/edith/review/seller_reply';
const RID = 'REVIEW-1';
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const reply = (text, status = 2, time = 1790000100000) => ({ content: { text }, status, create_time: time });

/**
 * The simulated platform: one review, its replies and the button list the platform sends; a POST adds a reply in the audit state `auditStatus` unless the platform "ignores" it; `lag` makes the
 * first reads after a write still show the old replies.
 */
function platform({ replies = [], canReply = true, noButton = false, auditStatus = 1, ignore = false, answer, lag = 0, otherId } = {}) {
    const st = { replies: replies.map((r) => ({ ...r })), writes: [], reads: 0, stale: 0, old: null };
    const handler = (r) => {
        if (r.method === 'GET' && r.pathname === INFO) {
            st.reads += 1;
            const shown = st.stale > 0 ? st.old : st.replies;
            if (st.stale > 0) st.stale -= 1;
            const buttons = noButton ? [{ button_type: 7, disabled: 0, text: '申诉评价', status: 0 }] : [{ button_type: 9, disabled: canReply ? 0 : 1, text: '回复评价' }, { button_type: 7, disabled: 0, text: '申诉评价', status: 0 }];
            return ok({
                review_info: { content: { text: 'SECRET-REVIEW-TEXT', images: [{ link: 'SECRET-IMAGE' }] }, anonymous: false, review_id: otherId ?? r.query.review_id, sku_score: 1, logistics_score: 5, service_score: 5, descendants: shown, review_type: Number(r.query.review_type), create_time: 1790000000000, order_id: 'P1' },
                button_list: buttons, sku_info: { sku_id: 'S1' }, tags: [{ id: 1 }], user_info: { name: 'SECRET-BUYER', avatar: 'SECRET-AVATAR' },
            });
        }
        if (r.method === 'POST' && r.pathname === REPLY) {
            st.writes.push({ body: r.body, rawBody: r.rawBody });
            if (answer) return answer;
            if (!ignore) { st.old = st.replies.map((x) => ({ ...x })); st.stale = lag; st.replies.push(reply(r.body.content.text, auditStatus, 1790000200000)); }
            return ok({});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (cmd, opts, cfg) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run({ 'review-id': RID, 'review-type': '4', ...opts }, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const seq = (h) => h.seen.map((s) => `${s.method} ${s.pathname.replace('/api/edith/review/', '')}`);
const info = (o = {}) => ({
    review_info: { content: { text: 'hello', images: [] }, anonymous: false, review_id: RID, sku_score: 5, logistics_score: 5, service_score: 5, descendants: [], review_type: 4, create_time: 1790000000000, order_id: 'P1', ...o.review_info },
    button_list: [{ button_type: 9, disabled: 0, text: '回复评价' }], tags: [], user_info: { name: 'SECRET-BUYER' }, ...o.top,
});

// ════════ the pure parts ════════

test('checkReviewId / checkReviewType / checkReplyText: the id as the list shows it, the type a whole number, a reply that is not empty and has at most 300 characters (code points)', () => {
    assert.equal(checkReviewId('100000000000000001'), '100000000000000001');
    for (const bad of [undefined, '', 'a b', 'a/b', 5]) assert.throws(() => checkReviewId(bad), usage, String(bad));
    assert.deepEqual([checkReviewType(4), checkReviewType('4'), checkReviewType(' 12 ')], [4, 4, 12]);
    for (const bad of [undefined, '', 'x', '-1', '1.5', null, -1, 1.5, NaN]) assert.throws(() => checkReviewType(bad), usage, String(bad));
    assert.equal(checkReplyText('谢谢'), '谢谢');
    assert.equal([...checkReplyText('😀'.repeat(REPLY_MAX_CHARS))].length, REPLY_MAX_CHARS, '300 code points are 600 UTF-16 units: the limit counts characters');
    for (const bad of [undefined, '', '   ', 5, 'x'.repeat(REPLY_MAX_CHARS + 1), '😀'.repeat(REPLY_MAX_CHARS + 1)]) assert.throws(() => checkReplyText(bad), usage, String(bad)?.slice(0, 10));
});

test('the bodies are the page\'s: the query is snake_case; the reply has ONE id in a list and the text in content, in that order', () => {
    assert.deepEqual(infoQuery({ reviewId: RID, reviewType: '4' }), { review_id: RID, review_type: 4 });
    assert.equal(JSON.stringify(replyBody({ reviewId: RID, text: '谢谢您的评价' })), '{"review_id":["REVIEW-1"],"content":{"text":"谢谢您的评价"}}');
    assert.throws(() => replyBody({ reviewId: RID, text: '' }), usage);
    assert.throws(() => replyBody({ reviewId: '', text: 'x' }), usage);
});

test('readReviewInfo: strict — this review, its type, time and scores, the reply list and the button list; the buyer and the text are not carried (only lengths), the replies keep their text for the judgement', () => {
    const r = readReviewInfo(info({ review_info: { descendants: [reply('R1', 1), reply('R2', 3)], content: { text: '很好', images: [{}, {}] } } }), { reviewId: RID });
    assert.deepEqual([r.reviewId, r.reviewType, r.createdAt, r.scores, r.text, r.images, r.canReply], [RID, 4, '2026-09-21 22:13:20', { sku: 5, logistics: 5, service: 5 }, { length: 2 }, { count: 2 }, true]);
    assert.deepEqual(r.replies.map((x) => [x.status, x.statusName, x.textLength]), [[1, '审核中', 2], [3, '审核拒绝', 2]]);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    assert.equal(readReviewInfo(info({ review_info: { create_time: 1790000000 } }), { reviewId: RID }).createdAt, '2026-09-21 22:13:20', 'a time in seconds reads the same');
    const dis = readReviewInfo(info({ top: { button_list: [{ button_type: 9, disabled: 1, text: '回复评价' }] } }), { reviewId: RID });
    assert.deepEqual([dis.canReply, dis.replyButton.disabled], [false, 1]);
    assert.equal(readReviewInfo(info({ top: { button_list: [{ button_type: 7, disabled: 0, text: '申诉评价', status: 0 }] } }), { reviewId: RID }).replyButton, null);
    assert.equal(readReviewInfo(info({ top: { tags: undefined } }), { reviewId: RID }).tagCount, null);
    const bads = [
        null, {}, info({ review_info: { review_id: 'OTHER' } }), info({ review_info: { review_type: '4' } }), info({ review_info: { create_time: 0 } }), info({ review_info: { sku_score: 6 } }), info({ review_info: { service_score: '5' } }),
        info({ review_info: { content: 'x' } }), info({ review_info: { content: { text: 3, images: [] } } }), info({ review_info: { descendants: undefined } }), info({ review_info: { descendants: [{ status: 1, create_time: 5 }] } }),
        info({ review_info: { descendants: [{ content: { text: 'x' }, create_time: 5 }] } }), info({ review_info: { descendants: [{ content: { text: 'x' }, status: 1 }] } }), info({ top: { button_list: undefined } }),
        info({ top: { button_list: [{ button_type: 9 }] } }), info({ top: { button_list: [{ button_type: 9, disabled: 2 }] } }), info({ top: { button_list: [{ disabled: 0 }] } }),
    ];
    for (const bad of bads) assert.throws(() => readReviewInfo(bad, { reviewId: RID }), mismatch, JSON.stringify(bad)?.slice(0, 80));
});

test('judgeReply: the platform\'s gate (the 回复评价 button must be there and enabled), a text that is already a live reply, a refused reply is not "already there"', () => {
    const review = (o = {}) => readReviewInfo(info(o), { reviewId: RID });
    assert.deepEqual(judgeReply({ review: review(), text: 'hi' }), {});
    assert.match(judgeReply({ review: review({ top: { button_list: [{ button_type: 9, disabled: 1 }] } }), text: 'hi' }).conflict, /disabled/);
    assert.match(judgeReply({ review: review({ top: { button_list: [{ button_type: 7, disabled: 0 }] } }), text: 'hi' }).conflict, /no 回复评价 button/);
    const withReply = review({ review_info: { descendants: [reply('hi', 1)] } });
    assert.equal(judgeReply({ review: withReply, text: 'hi' }).atDesired, true);
    assert.equal(judgeReply({ review: review({ review_info: { descendants: [reply('hi', 2)] } }), text: 'hi' }).atDesired, true);
    assert.deepEqual(judgeReply({ review: review({ review_info: { descendants: [reply('hi', 3)] } }), text: 'hi' }), {}, 'a reply the audit refused is not a reply that is there');
    assert.deepEqual(judgeReply({ review: withReply, text: 'other' }), {});
    assert.equal(judgeReply({ review: review({ top: { button_list: [{ button_type: 9, disabled: 1 }] }, review_info: { descendants: [reply('hi', 2)] } }), text: 'hi' }).atDesired, true, 'what is already there is not blocked by the button');
});

test('observedAfter / requestedAfter: one more reply with that text, and its state (live = under audit or through it)', () => {
    const r = (list) => readReviewInfo(info({ review_info: { descendants: list } }), { reviewId: RID });
    const before = r([reply('old', 2)]);
    assert.deepEqual(requestedAfter({ before }), { replyCount: 2, newReplyStatus: 'live' });
    for (const [status, shown] of [[1, 'live'], [2, 'live'], [3, '审核拒绝']]) {
        const o = observedAfter({ before, after: r([reply('old', 2), reply('new', status)]), text: 'new' });
        assert.deepEqual([o.observed, o.reply.status], [{ replyCount: 2, newReplyStatus: shown }, status]);
    }
    assert.deepEqual(observedAfter({ before, after: before, text: 'new' }).observed, { replyCount: 1, newReplyStatus: undefined });
    assert.equal(observedAfter({ before: r([reply('same', 2)]), after: r([reply('same', 2)]), text: 'same' }).reply, null, 'a reply that was already there is not the new one');
    assert.equal(observedAfter({ before: r([reply('same', 3)]), after: r([reply('same', 3), reply('same', 1)]), text: 'same' }).observed.newReplyStatus, 'live', 'the same text again is a new reply');
});

test('the registry holds the write to the single-reply form: one id, the text in content, no seller_id; the read is not a write; the paths are signed as ark-app-item', () => {
    const post = (body) => ({ method: 'POST', url: `https://ark.xiaohongshu.com${REPLY}`, body: JSON.stringify(body) });
    assert.equal(assertWriteRequest(post({ review_id: [RID], content: { text: '谢谢' } }), 'review.reply.create').id, 'review.reply.create');
    for (const [bad, why] of [
        [{ review_id: [RID], content: { text: '谢谢' }, seller_id: 'S1' }, 'the batch form'], [{ review_id: [RID, 'R2'], content: { text: 'x' } }, 'two reviews'], [{ review_id: [], content: { text: 'x' } }, 'no review'],
        [{ review_id: RID, content: { text: 'x' } }, 'an id, not a list'], [{ review_id: [7], content: { text: 'x' } }, 'a number'], [{ review_id: ['a b'], content: { text: 'x' } }, 'a bad id'],
        [{ review_id: [RID], content: { text: '' } }, 'empty'], [{ review_id: [RID], content: { text: '   ' } }, 'blank'], [{ review_id: [RID], content: { text: 'x'.repeat(301) } }, '301 characters'],
        [{ review_id: [RID], content: { text: 'x', images: [] } }, 'an extra content key'], [{ review_id: [RID], content: 'x' }, 'content a text'], [{ review_id: [RID] }, 'no content'], [{ content: { text: 'x' } }, 'no id'],
        [{ review_id: [RID], content: { text: 5 } }, 'a number text'],
    ]) assert.throws(() => assertWriteRequest(post(bad), 'review.reply.create'), refused, why);
    assert.equal(assertWriteRequest(post({ review_id: [RID], content: { text: '😀'.repeat(300) } }), 'review.reply.create').id, 'review.reply.create');
    assert.equal(isReadRequest('POST', REPLY), false);
    assert.equal(isReadRequest('GET', INFO), true);
    assert.deepEqual([profileForPath(REPLY).appId, profileForPath(INFO).appId], ['ark-app-item', 'ark-app-item']);
    assert.deepEqual([writeEntry('review.reply.create').risk, writeEntry('review.reply.create').undo, writeEntry('review.reply.create').read], ['buyer-visible', null, 'review']);
});

// ════════ review (read) ════════

test('review: one GET with the query the page sends; the replies with their state; nothing of the buyer, the review text or the replies\' text; --raw has them and is sensitive', async () => {
    const { r, h, out } = await run(readCmd, {}, { replies: [reply('SECRET-REPLY', 2)] });
    assert.deepEqual(seq(h), ['GET seller/get_review_info_by_review_id']);
    assert.deepEqual(h.seen[0].query, { review_id: RID, review_type: '4' });
    assert.deepEqual([r.review.canReply, r.review.text, r.review.images, r.review.replies], [true, { length: 18 }, { count: 1 }, [{ status: 2, statusName: '审核通过', createdAt: '2026-09-21 22:15:00', textLength: 12 }]]);
    assert.equal(JSON.stringify(r).includes('SECRET'), false);
    assert.deepEqual(r.withheld, ['review_info.content.text', 'review_info.content.images', 'descendants[].content.text', 'user_info', 'tags']);
    assert.equal(out.sensitive, false);
    const raw = await run(readCmd, { raw: true }, { replies: [reply('SECRET-REPLY', 2)] });
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.r.review.replies[0].text, 'SECRET-REPLY');
    assert.equal(raw.r.raw.user_info.name, 'SECRET-BUYER');
    const no = await run(readCmd, {}, { canReply: false });
    assert.deepEqual([no.r.review.canReply, no.r.review.replyButton.disabled], [false, 1]);
    const other = harness(() => ok(info({ review_info: { review_id: 'OTHER' } })));
    await assert.rejects(() => readCmd.run({ 'review-id': RID, 'review-type': '4' }, other.ctx), mismatch);
    for (const bad of [{ 'review-id': '' }, { 'review-type': 'x' }, { 'review-id': 'a b' }]) {
        const h2 = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => readCmd.run({ 'review-id': RID, 'review-type': '4', ...bad }, h2.ctx), usage, JSON.stringify(bad));
        assert.equal(h2.seen.length, 0);
    }
});

// ════════ review-reply (write) ════════

test('preview: the exact request, nothing read, nothing sent', async () => {
    const { r, h } = await run(writeCmd, { text: '谢谢您的评价，期待再次光临' }, {});
    assert.deepEqual([h.seen.length, r.executed, r.summary.overall, r.write.id, r.replyLength], [0, false, 'PREVIEW_ONLY', 'review.reply.create', 13]);
    assert.deepEqual(r.items[0].request.body, { review_id: [RID], content: { text: '谢谢您的评价，期待再次光临' } });
    assert.equal(r.items[0].request.url, 'https://ark.xiaohongshu.com/api/edith/review/seller_reply');
    assert.equal('undo' in r.items[0], false, 'a reply has no undo');
    assert.equal('text' in r, false, 'the header says how long the reply is; the text is in the request');
});

test('execute: the review is read, ONE POST as the page sends it, the review is read again with one more live reply → VERIFIED_SUCCESS; there is no undo; the buyer and the texts are not printed', async () => {
    const { r, h, st, out } = await run(writeCmd, { text: '谢谢您的评价', execute: true }, { replies: [reply('earlier', 2)] });
    assert.deepEqual(seq(h), ['GET seller/get_review_info_by_review_id', 'POST seller_reply', 'GET seller/get_review_info_by_review_id']);
    assert.equal(h.seen[1].rawBody, '{"review_id":["REVIEW-1"],"content":{"text":"谢谢您的评价"}}');
    const it = r.items[0];
    assert.deepEqual([it.outcome, out.exitCode, st.writes.length, it.targetId], ['VERIFIED_SUCCESS', 0, 1, RID]);
    assert.deepEqual(it.readBack.matched, ['replyCount', 'newReplyStatus']);
    assert.deepEqual(it.state, { replies: { before: 1, after: 2 } });
    assert.deepEqual(it.readBack.info.newReply, { status: 1, statusName: '审核中', createdAt: '2026-09-21 22:16:40', textLength: 6 });
    assert.equal('undo' in it, false);
    assert.equal(JSON.stringify(r).replace('谢谢您的评价', '').includes('SECRET'), false);
});

test('a reply the audit passes straight away is live too; one the audit refuses is ACCEPTED_UNVERIFIED with the state it has', async () => {
    const through = await run(writeCmd, { text: 'ok', execute: true }, { auditStatus: 2 });
    assert.equal(through.r.items[0].outcome, 'VERIFIED_SUCCESS');
    const no = await run(writeCmd, { text: 'ok', execute: true }, { auditStatus: 3 });
    assert.equal(no.r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(no.r.items[0].readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['newReplyStatus', 'live', '审核拒绝']]);
    assert.equal(no.out.exitCode, 1);
});

test('a read that lags the write (the old replies for a few reads) is read again, with a wait; the POST is sent once', async () => {
    const { r, st, h } = await run(writeCmd, { text: 'lagging', execute: true }, { lag: 2 });
    assert.deepEqual([r.items[0].outcome, st.writes.length, r.items[0].readBack.reads, h.sleeps], ['VERIFIED_SUCCESS', 1, 3, [2000, 2000]]);
    const stuck = await run(writeCmd, { text: 'lagging', execute: true }, { lag: 99 });
    assert.deepEqual([stuck.r.items[0].outcome, stuck.st.writes.length, stuck.r.items[0].readBack.reads], ['ACCEPTED_UNVERIFIED', 1, 4]);
});

test('refused before sending by the platform\'s own gate (STATE_CONFLICT, nothing written): the 回复评价 button disabled, or not there at all', async () => {
    for (const [cfg, re] of [[{ canReply: false }, /disabled/], [{ noButton: true }, /no 回复评价 button/]]) {
        const { r, st, out, h } = await run(writeCmd, { text: 'hi', execute: true }, cfg);
        assert.deepEqual([r.items[0].outcome, st.writes.length, out.exitCode, seq(h).length], ['STATE_CONFLICT', 0, 1, 1]);
        assert.match(r.items[0].detail, re);
    }
});

test('already so → NO_CHANGE_NEEDED and nothing is written: the same text is a live reply (even when the button is disabled now); the same text refused by the audit is sent again', async () => {
    const same = await run(writeCmd, { text: 'again', execute: true }, { replies: [reply('again', 1)], canReply: false });
    assert.deepEqual([same.r.items[0].outcome, same.st.writes.length], ['NO_CHANGE_NEEDED', 0]);
    const refusedBefore = await run(writeCmd, { text: 'again', execute: true }, { replies: [reply('again', 3)] });
    assert.deepEqual([refusedBefore.r.items[0].outcome, refusedBefore.st.writes.length], ['VERIFIED_SUCCESS', 1]);
});

test('a platform that says ok without adding the reply → ACCEPTED_UNVERIFIED with the recheck read; one that says no → FAILED with its words', async () => {
    const ignored = await run(writeCmd, { text: 'ghost', execute: true }, { ignore: true });
    const it = ignored.r.items[0];
    assert.equal(it.outcome, 'ACCEPTED_UNVERIFIED');
    assert.deepEqual(it.readBack.mismatched.map((m) => [m.field, m.requested, m.observed]), [['replyCount', 1, 0]]);
    assert.deepEqual(it.readBack.unverified, ['newReplyStatus']);
    assert.match(it.recheck, /xhs review --review-id REVIEW-1 --review-type 4.*a second reply is a second public reply/);
    assert.equal(ignored.out.exitCode, 1);
    const no = await run(writeCmd, { text: 'x', execute: true }, { answer: { code: -1, success: false, msg: '评价已被删除' } });
    assert.deepEqual([no.r.items[0].outcome, no.out.exitCode], ['FAILED', 1]);
    assert.match(no.r.items[0].detail, /评价已被删除/);
});

test('the answer for another review stops the write before anything is sent', async () => {
    const { r, st } = await run(writeCmd, { text: 'x', execute: true }, { otherId: 'SOMEONE-ELSE' });
    assert.deepEqual([r.items[0].outcome, r.items[0].notSent, st.writes.length], ['FAILED', true, 0]);
    assert.match(r.items[0].detail, /not the one asked for/);
});

test('every request of the commands is made as ark-app-item, the application of the page', async () => {
    const p = platform();
    const h = harness(p.handler);
    const apps = [];
    const make = h.ctx.transportFactory;
    h.ctx.transportFactory = (...a) => {
        const t = make(...a);
        const request = t.request.bind(t);
        t.request = (r, opts) => { apps.push(opts?.app); return request(r, opts); };
        return t;
    };
    await writeCmd.run({ 'review-id': RID, 'review-type': '4', text: 'x', execute: true }, h.ctx);
    assert.equal(apps.length, 3);
    assert.deepEqual([...new Set(apps)], ['ark-app-item']);
});

test('usage is checked before anything is read or sent; a write never goes over direct HTTP', async () => {
    const bad = [{}, { text: 'x', 'review-id': '' }, { text: 'x', 'review-type': '' }, { text: 'x', 'review-type': 'x' }, { 'review-type': '4' }, { text: '' }, { text: 'x'.repeat(301) }, { text: 'x', 'review-id': 'a b' }];
    for (const opts of bad) {
        const h = harness(() => { throw new Error('nothing should be sent'); });
        await assert.rejects(() => writeCmd.run({ 'review-id': RID, 'review-type': '4', ...opts, execute: true }, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0);
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => writeCmd.run({ 'review-id': RID, 'review-type': '4', text: 'x', execute: true, transport: 'http' }, h.ctx), usage);
    assert.deepEqual([h.seen.length, h.notes], [0, []]);
});

test('through the CLI: bad options exit 2 without touching the browser; the preview needs no browser; both commands are listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['review'], ['review', '--review-id', RID], ['review-reply'], ['review-reply', '--review-id', RID, '--review-type', '4'], ['review-reply', '--review-id', RID, '--review-type', '4', '--text', '']]) {
            assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        }
        const pre = await cli(['review-reply', '--review-id', RID, '--review-type', '4', '--text', '谢谢'], { XHS_CDP_ENDPOINT: chrome.endpoint });
        assert.equal(pre.code, 0);
        assert.deepEqual(JSON.parse(pre.stdout).items[0].request.body, { review_id: [RID], content: { text: '谢谢' } });
        assert.equal(chrome.count(), 0);
        const help = (await cli(['--help'], {})).stdout;
        assert.match(help, /\n  review /);
        assert.match(help, /\n  review-reply /);
        assert.match((await cli(['review-reply', '--help'], {})).stdout, /PUBLIC once the platform's audit passes it/);
    } finally { await chrome.close(); }
});

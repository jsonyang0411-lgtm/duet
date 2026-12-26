// `review-reply-batch`: reply to SEVERAL reviews with one text, the way the 评价管理 list's 「批量回复」 dialog does (src/ark/review-ops.mjs).
//
// Write, buyer-visible: every reply is shown to its buyer and on the product page once the platform's audit passes it, and the page offers no way to edit or delete one. Preview unless
// --execute: the exact request (the seller id is a placeholder: it is read from seller/info/v2 when --execute runs and never printed), nothing read, nothing sent. With --execute each
// review is read first — a review that already has this very text as a live reply is left out (a second public reply is not sent), and a review the platform will not let be replied to
// (no text, no 回复评价 button, the button disabled) stops the WHOLE run: nothing is sent. Then ONE POST review/seller_reply, never retried, then every review is read again: each
// must show one more reply with that text that the audit has not refused, and — when none of them had a reply before — the platform's 已回复 / 未回复 counts move by that many.
// The page shows no result per review (it reads nothing of the answer), so the read-back is the only evidence; a review without its reply is named.
//
// The limit of 10 reviews per run is this tool's own (the page has none, the platform's is not known). NOT run on the real platform until docs/VALIDATION.md says so (the write
// registry's `live`): the account's reviews have no text, so none of them can be selected for a batch reply.

import { usageError } from '../errors.mjs';
import {
    BATCH_MAX, OPS_APP, OPS_PATHS, REPLY_MAX_CHARS, SELLER_ID_PLACEHOLDER, batchBody, checkBatchText, judgeBatch, maskBatchRequest, observedBatch, parseReviewRefs, platformPrompt, requestedBatch,
} from '../ark/review-ops.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, req, requirePageTransport } from './named.mjs';
import { readCountsNow, readReview, readSeller, withReviewReader } from './review-ops-read.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'review.reply.batch';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, reviews: { type: 'list' }, text: { type: 'string' }, check: { type: 'boolean' }, execute: { type: 'boolean' } };

export const help = `xhs review-reply-batch — reply to several reviews with one text (preview unless --execute)

  --reviews <id:type,…>  the reviews, each as <reviewId>:<reviewType> ("xhs reviews --view list" shows both); comma-separated or repeated; at most ${BATCH_MAX} (this tool's own limit) (required)
  --text <reply>         the reply, not empty, at most ${REPLY_MAX_CHARS} — held to that both as characters and as UTF-16 units (the page's counting is not known: 150 emoji at most) (required)
  --check                a preview that READS (read only): the reviews, the seller id and the counts are read and what --execute would do is shown; nothing is sent
  --execute              read, send ONE seller_reply for the reviews that are ready, read every review back
${WRITE_PAGE_HELP}
The replies are PUBLIC once the platform's audit passes them and cannot be edited or deleted from the page: say what you mean. Every review must have text and show the 回复评价 button
enabled (the page's batch dialog cannot select a review without text); one that does not stops the run before anything is sent. A review that already has this very text as a live reply
is left out. The result names each review's verdict; the page itself shows no result per review, so the read-back — one more live reply under each review, and the counts — is the evidence.
The seller id of the request is the account's own (seller/info/v2); it is never printed.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const stateOf = (r) => ({ reviewId: r.reviewId, verdict: r.state, ...(r.why ? { why: r.why } : {}), repliesBefore: r.repliesBefore });

export async function run(opts, ctx) {
    if (opts.check && opts.execute) throw usageError('--check is a preview that reads (read only); --execute reads and sends: give one of them');
    const refs = parseReviewRefs(listOption(opts.reviews));
    const text = checkBatchText(opts.text);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const allIds = refs.map((r) => r.reviewId);
    const request = (sellerId, ids) => req(site, OPS_PATHS.reply, { body: batchBody({ sellerId, text, reviewIds: ids }) });
    const target = { kind: 'review-reply-batch', id: allIds.join(','), request: request(SELLER_ID_PLACEHOLDER, allIds), requested: {}, unverifiable: [] };
    const header = {
        object: 'review-reply-batch', count: refs.length, reviews: refs.map((r) => ({ reviewId: r.reviewId, reviewType: r.reviewType })), replyLength: [...text].length,
        limit: { perRun: BATCH_MAX, source: 'this tool (self-imposed); the page has none and the platform\'s is not known' },
    };
    let sellerSeen = null;
    let judgedSeen = null;

    // ── the reads before a send; the same function serves --execute and --check ──
    const gather = async (read) => {
        const reviews = [];
        for (const ref of refs) reviews.push({ ref, review: (await readReview(read, ref)).review });
        const judged = judgeBatch({ reviews, text });
        judgedSeen = judged;
        if (judged.conflict || judged.atDesired) return { reviews, judged };
        const sellerId = await readSeller(read);
        sellerSeen = sellerId;
        const counts = await readCountsNow(read);
        const { requested, countsComparable } = requestedBatch({ judged, counts });
        return { reviews, judged, sellerId, counts, requested, countsComparable };
    };
    const settleTarget = (tg, g) => {
        if (g.judged.conflict || g.judged.atDesired) return;
        tg.request = request(g.sellerId, g.judged.ready.map((r) => r.reviewId));
        tg.requested = g.requested;
    };

    let previewNote = 'nothing was read or sent. With --execute every review is read first (one without text, or without an enabled 回复评价 button, stops the whole run; one that already has this text '
        + 'as a live reply is left out), then ONE seller_reply is sent and every review is read back. The seller id is a placeholder until then and is never printed. --check shows what --execute would do.';
    const checked = {};
    if (!opts.execute && opts.check) {
        requirePageTransport(opts, ctx);
        ctx.note('[READ] --check: reading the reviews, the seller id and the counts (read only); nothing is sent');
        const g = await withReviewReader(opts, ctx, gather);
        settleTarget(target, g);
        checked.check = {
            reviews: g.judged.rows.map(stateOf),
            executeWould: g.judged.conflict ? { outcome: 'STATE_CONFLICT', why: g.judged.conflict }
                : g.judged.atDesired ? { outcome: 'NO_CHANGE_NEEDED', why: 'every review already has this text as a live reply' }
                    : { outcome: 'SEND', write: WRITE_ID, reviews: g.judged.ready.length, skipped: g.judged.rows.length - g.judged.ready.length, countsCompared: g.countsComparable },
        };
        previewNote = 'the reviews were read (read only); nothing was sent — this is the request --execute would send if the reviews are still as they were read';
    }

    const recheckText = `${refs.map((r) => `xhs review --review-id ${r.reviewId} --review-type ${r.reviewType}`).join(' ; ')}   (the replies under each review now) — read before sending anything again: `
        + 'a second batch is a second public reply under each review';
    const out = await runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: OPS_APP, targets: [target], header: { ...header, ...checked }, previewNote,
        announce: `${refs.length} review read(s), the seller id and the counts read, ONE seller_reply for the reviews that are ready, then every review and the counts read again`,
        undo: () => null,
        recheck: () => recheckText,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => ({
            readBefore: async (tg) => {
                const g = await gather(read);
                settleTarget(tg, g);
                return g;
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            // the page shows no result per review, so a batch the platform answered "no" to may still have been applied to some: the row says to read before anything is sent again
            // (and anything the answer says beside its words — a second-confirmation dialog — is shown, never answered)
            failure: (tg, answer) => {
                const prompt = platformPrompt(answer.env.json);
                return {
                    recheck: `the platform answered no, but the page shows no result per review, so whether some replies were made is not known until each review is read: ${recheckText}`,
                    ...(prompt ? { platformPrompt: prompt, detail: `[the platform's own text beside its answer: ${Object.values(prompt).join(' / ')}; this tool does not continue past it]` } : {}),
                };
            },
            readAfter: async (tg, answer, before) => {
                const after = {};
                for (const r of before.judged.ready) after[r.reviewId] = (await readReview(read, refs.find((x) => x.reviewId === r.reviewId))).review;
                const counts = await readCountsNow(read);
                const beforeBy = Object.fromEntries(before.reviews.map(({ ref, review }) => [ref.reviewId, review]));
                const o = observedBatch({ judged: before.judged, before: beforeBy, after, text, counts });
                const notes = [];
                if (!before.countsComparable) notes.push('the counts were not compared: a review that had an earlier reply has no known place in the 已回复 / 未回复 counts');
                return {
                    id: allIds.join(','), observed: o.observed,
                    info: {
                        reviews: o.rows,
                        counts: { before: { replied: before.counts.reply.replied, unreplied: before.counts.reply.unreplied }, after: { replied: counts.reply.replied, unreplied: counts.reply.unreplied }, compared: before.countsComparable },
                        ...(notes.length ? { notes } : {}),
                    },
                };
            },
            report: (tg, before) => ({ reviews: { named: refs.length, sent: before.judged.ready.length, leftOut: refs.length - before.judged.ready.length } }),
        }),
    });

    // the seller id is an account identifier: "***" in the request and in any words of the platform's that echo it
    const result = out.result;
    const scrub = (v) => (sellerSeen && typeof v === 'string' ? v.split(sellerSeen).join('***') : v);
    result.items = result.items.map((it) => ({
        ...it,
        ...(it.request ? { request: maskBatchRequest(it.request) } : {}),
        ...(typeof it.detail === 'string' ? { detail: scrub(it.detail) } : {}),
        ...(it.answer && typeof it.answer.message === 'string' ? { answer: { ...it.answer, message: scrub(it.answer.message) } } : {}),
        ...(it.platformPrompt ? { platformPrompt: Object.fromEntries(Object.entries(it.platformPrompt).map(([k, v]) => [k, scrub(v)])) } : {}),
    }));
    if (judgedSeen) result.reviewStates = judgedSeen.rows.map(stateOf);
    return out;
}

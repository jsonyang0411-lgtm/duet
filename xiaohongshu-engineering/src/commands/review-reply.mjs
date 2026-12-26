// `review-reply`: reply to ONE review, the way the 评价管理 list's 「回复评价」 modal does (src/ark/review-reply.mjs).
//
// Write, buyer-visible: the reply is shown to the buyer and on the product page once the platform's audit passes it, and the page offers no way to edit or delete it. Preview unless
// --execute: the exact request, nothing read, nothing sent. With --execute the review is read first (the 回复评价 button missing or disabled → STATE_CONFLICT; the same text already a live reply
// → NO_CHANGE_NEEDED; nothing sent for either), then ONE POST review/seller_reply, never retried, then the review is read again: it must show one more reply with that text that the platform
// has not refused (审核中 or 审核通过). A reply the audit refuses is ACCEPTED_UNVERIFIED with the state it has. There is no undo: the page has none.
//
// NOT run on the real platform until docs/VALIDATION.md says so (the write registry's `live`): the account's reviews have no text and so no enabled reply button.

import { REPLY_MAX_CHARS, REPLY_PATH, INFO_PATH, REVIEW_APP, checkReplyText, checkReviewId, checkReviewType, infoQuery, judgeReply, observedAfter, readReviewInfo, replyBody, requestedAfter } from '../ark/review-reply.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { WRITE_PAGE_HELP, PAGE_OPTIONS, WRITE_OPTIONS, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'review.reply.create';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, 'review-id': { type: 'string' }, 'review-type': { type: 'string' }, text: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs review-reply — reply to one review (preview unless --execute)

  --review-id <id>     the review ("xhs reviews --view list" shows reviewId) (required)
  --review-type <n>    its reviewType in that list (required)
  --text <reply>       the reply, at most ${REPLY_MAX_CHARS} characters (required)
  --execute            read the review, send ONE seller_reply, read the review back
${WRITE_PAGE_HELP}
The reply is PUBLIC once the platform's audit passes it and cannot be edited or deleted from the page: say what you mean. Only a review whose 回复评价 button the platform shows enabled is
replied to ("xhs review" says); the batch dialog's form (many reviews, seller_id) is not built. The reply's audit state is read back and shown (审核中 / 审核通过 / 审核拒绝).
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const reviewId = checkReviewId(String(opts['review-id'] ?? '').trim());
    const reviewType = checkReviewType(opts['review-type']);
    const text = checkReplyText(opts.text);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = { kind: 'review-reply', id: reviewId, request: req(site, REPLY_PATH, { body: replyBody({ reviewId, text }) }), requested: {}, unverifiable: [] };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: REVIEW_APP, targets: [target],
        header: { object: 'review-reply', reviewId, reviewType, replyLength: [...text].length },
        announce: 'one review read, one seller_reply, one review read',
        undo: () => null,
        recheck: () => `xhs review --review-id ${reviewId} --review-type ${reviewType}   (the replies under the review now) — read before sending anything again: a second reply is a second public reply`,
        settle: { attempts: 3, delayMs: 2000 },
        hooks: ({ read }) => {
            const readReview = async () => readReviewInfo((await read(INFO_PATH, { query: infoQuery({ reviewId, reviewType }) })).data, { reviewId });
            return {
                readBefore: async (tg) => {
                    const review = await readReview();
                    const judged = judgeReply({ review, text });
                    tg.requested = requestedAfter({ before: review });
                    return { review, judged };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                readAfter: async (tg, answer, before) => {
                    const after = await readReview();
                    const o = observedAfter({ before: before.review, after, text });
                    return { id: reviewId, observed: o.observed, info: { newReply: o.reply ? { status: o.reply.status, statusName: o.reply.statusName, createdAt: o.reply.createdAt, textLength: o.reply.textLength } : null, canReplyNow: after.canReply } };
                },
                report: (tg, before, after) => ({ replies: { before: before.review.replies.length, after: after.observed.replyCount ?? null } }),
            };
        },
    });
}

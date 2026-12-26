// `review`: one review as the 评价管理 page re-reads it (GET review/seller/get_review_info_by_review_id; frontend ark-app-item, src/ark/review-reply.mjs). Read only: its scores, time, the
// length of its text, the replies under it with their audit state, and the buttons the platform sends for the row — whether the 回复评价 button is there and enabled. The buyer (name and
// avatar) and the text of the review and of the replies are not returned without --raw.

import { PAGE_HELP, PAGE_OPTIONS, rawWarning, req, withPage } from './named.mjs';
import { INFO_PATH, REPLY_MAX_CHARS, REVIEW_APP, checkReviewId, checkReviewType, infoQuery, readReviewInfo } from '../ark/review-reply.mjs';
import { readPlatform } from '../platform.mjs';

export const options = { ...PAGE_OPTIONS, 'review-id': { type: 'string' }, 'review-type': { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs review — one review: scores, replies with their audit state, and whether it can be replied to (read only, 1 request)

  --review-id <id>     the review ("xhs reviews --view list" shows reviewId) (required)
  --review-type <n>    the number the review has in that list as reviewType (required; the page passes it along)
  --raw                the answer as the platform sends it — INCLUDING the buyer's name and avatar and the review's text
${PAGE_HELP}
The platform decides whether a review can be replied to and says so in the row's button list (type 9, 回复评价): \`canReply\` is true only when that button is there and not disabled — a review
without text, for one, is not replyable. A reply is at most ${REPLY_MAX_CHARS} characters, is shown to the buyer once the platform's audit passes it (审核中 → 审核通过 / 审核拒绝), and cannot be
edited or deleted from the page. Replying is \`xhs review-reply\`.
`;

export async function run(opts, ctx) {
    const reviewId = checkReviewId(String(opts['review-id'] ?? '').trim());
    const reviewType = checkReviewType(opts['review-type']);
    if (opts.raw) rawWarning(ctx, "the buyer's name and avatar and the review's text");
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const answer = (await readPlatform(t, req(site, INFO_PATH, { query: infoQuery({ reviewId, reviewType }) }), { timeoutMs, app: REVIEW_APP })).data;
        const { replies, ...review } = readReviewInfo(answer, { reviewId });
        const shown = replies.map(({ text, ...r }) => (opts.raw ? { ...r, text } : r));
        return {
            sensitive: Boolean(opts.raw),
            result: {
                site: site.id,
                review: { ...review, replies: shown },
                withheld: opts.raw ? [] : ['review_info.content.text', 'review_info.content.images', 'descendants[].content.text', 'user_info', 'tags'],
                ...(opts.raw ? { raw: answer } : {}),
            },
        };
    });
}

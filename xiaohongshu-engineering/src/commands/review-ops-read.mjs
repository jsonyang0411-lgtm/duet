// The reader session and the reads of the 评价管理 write commands that go beyond the single reply (review-reply-batch, review-appeal, review-note-ops): guarded reads (readPlatform,
// signed as ark-app-item) on a connected transport, for a command that can write — so held to the page transport, which the reads of a write command are even when they only look. A
// helper of those commands, not a command: each of them sends through runWriteCommand (src/commands/write-run.mjs), whose session is the plan's.

import { readPlatform } from '../platform.mjs';
import {
    COUNTS_BODY, CONFIG_BODY, INFO_PATH, OPS_APP, OPS_PATHS, infoQuery, noteDetailQuery, readCounts, readNoteDetail, readNoteMaterial, readReviewInfo, readSellerId,
} from '../ark/review-ops.mjs';
import { req, withPage } from './named.mjs';

/** Run `fn(read)` on a connected transport; `read(path, spec, readOpts)` is a guarded read as ark-app-item (the host page of every request here). */
export async function withReviewReader(opts, ctx, fn) {
    return withPage(opts, ctx, ({ site, t, timeoutMs }) => fn((path, spec = {}, readOpts = {}) => readPlatform(t, req(site, path, spec), { timeoutMs, app: OPS_APP, ...readOpts })), { writes: true });
}

/** One review as the page re-reads it: { review: readReviewInfo's result, data: the answer (for what the appeal's form needs) }. The answer must be about this review. */
export async function readReview(read, { reviewId, reviewType }) {
    const data = (await read(INFO_PATH, { query: infoQuery({ reviewId, reviewType }) })).data;
    return { review: readReviewInfo(data, { reviewId }), data };
}

/** The account's seller id (seller/info/v2) — only that field of the answer, which also holds contact details. */
export async function readSeller(read) {
    return readSellerId((await read(OPS_PATHS.sellerInfo)).data);
}

/** The reply and content counts of the 评价管理 page (review_list_count_detail {source: 0}), as the `reviews` command reads them. */
export async function readCountsNow(read) {
    return readCounts((await read(OPS_PATHS.counts, { body: { ...COUNTS_BODY } })).data);
}

/** The page's switch for 置顶 / 精选 (get_common_config {} → NOTE_MATERIAL). */
export async function readNoteSwitch(read) {
    return readNoteMaterial((await read(OPS_PATHS.config, { body: { ...CONFIG_BODY } })).data);
}

/** One 晒单笔记 as the drawer re-reads it: its buttons (or none sent). */
export async function readNote(read, { itemId, noteId }) {
    return readNoteDetail((await read(OPS_PATHS.noteDetail, { query: noteDetailQuery({ itemId, noteId }) })).data, { noteId });
}

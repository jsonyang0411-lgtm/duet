// 评价管理 (reviews), read only: /app-item/comment/analysis, the frontend `ark-app-item` (md5; the product list and the rest of the 商品 menu are `itemark`, XYS).
// Pure: the requests the page sends (captured 2026-10-09) and a strict reading of each answer. What the platform does that a caller must know (probed with the guarded
// `xhs probe`, docs/VALIDATION.md §三十二):
//
//   * the filters are snake_case on the wire (review_level_list …). The camelCase spelling the page's code uses is NOT applied — the platform answers the unfiltered list, with no
//     error — so every filter is held to the rows afterwards, and a filter no row can show is said to be unchecked, not checked;
//   * review_start_time / review_end_time are Unix seconds and the window is [start, end) on the review's time in MILLISECONDS; the create_time of a row is that time rounded to the
//     second, so a row at T may sit up to half a second either side: a row is accepted when start <= T <= end;
//   * comprehensive_search_text matches an order id or an item id when given whole, item-name terms and variant values; not a SKU id, a review id or half an order id;
//   * a list with nothing in it still carries review_info_list ([]) and total 0; page 0 is refused by the platform;
//   * sku_info.price is 分 (12800 for an order line the orders endpoint prices at 128 元: 100 × as the platform sends it, 2 of 2 checked); scores are stars 1..5; times are Unix seconds.
//
// Never sent: replying (create_reply, seller/reply, seller_reply), appealing (create_appeal), pinning (topping/operator), selecting (selected/operator), the reply templates' add / update /
// delete, exporting. Never returned by default: the review text and images (buyer-authored), the replies' content, the product image link, the platform's search id; --raw returns the rows
// as sent. The row carries no reviewer identity at all.

import { XhsError } from '../errors.mjs';
import { addDays, beijingDayStart } from '../dates.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export const REVIEW_APP = 'ark-app-item';
export const PATHS = Object.freeze({
    overview: '/api/edith/review/get_review_data_overview',
    counts: '/api/edith/review/seller/review_list_count_detail',
    list: '/api/edith/review/v2/seller/review_manager',
});
/** The two data blocks the page asks the 数据中心 gateway for (dateType 90 = 近90天, 3 = 近30天 as the page labels them). */
export const BLOCKS = Object.freeze({
    comments: Object.freeze({ blockKey: 'commentDataOverall90d', dateType: 90, days: 90, label: '近90天评价' }),
    share: Object.freeze({ blockKey: 'sharePkgDataOverall', dateType: 3, days: 30, label: '近30天晒单' }),
});
export const REVIEW_PAGE_DEFAULT = 20;
export const REVIEW_PAGE_MAX = 100;

// ── the page's filter values (ark-app-item chunk 4196) ──

export const LEVELS = Object.freeze({ bad: 1, middle: 2, good: 3 });
export const LEVEL_LABELS = Object.freeze({ 1: '差评', 2: '中评', 3: '好评' });
export const CONTENTS = Object.freeze({ image: 1, text: 2 });
export const REPLIES = Object.freeze({ replied: 1, unreplied: 2 });
export const APPEALS = Object.freeze({ none: 1, appealing: 2, failed: 3 });
export const STARS = Object.freeze([1, 2, 3, 4, 5]);

/**
 * The list request. Keys in the order the page builds them (page size, the filters, page, source); `filters` holds already-validated arrays of numbers and the time pair. Only the
 * filters given are sent, as the page drops empty ones.
 */
export function listBody({ page = 1, size = REVIEW_PAGE_DEFAULT, filters = {} } = {}) {
    if (!Number.isInteger(page) || page < 1) throw new XhsError('USAGE', `page must be a whole number from 1 (got ${page}); the platform refuses page 0`, { exitCode: 2 });
    const f = filters;
    return {
        page_size: size,
        ...(f.skuScores?.length ? { sku_score_list: f.skuScores } : {}),
        ...(f.search ? { comprehensive_search_text: f.search } : {}),
        ...(f.levels?.length ? { review_level_list: f.levels } : {}),
        ...(f.contents?.length ? { content_type_list: f.contents } : {}),
        ...(f.replies?.length ? { review_reply_status_list: f.replies } : {}),
        ...(f.appeals?.length ? { appeal_status_list: f.appeals } : {}),
        ...(f.logisticsScores?.length ? { logistics_score_list: f.logisticsScores } : {}),
        ...(f.serviceScores?.length ? { service_score_list: f.serviceScores } : {}),
        ...(f.start !== undefined ? { review_start_time: f.start } : {}),
        ...(f.end !== undefined ? { review_end_time: f.end } : {}),
        page,
        source: 0,
    };
}

/** --from / --to (Beijing days) as the platform's [start, end) in Unix seconds: the first second of `from` to the first second after `to`. */
export function reviewWindow(from, to) {
    return {
        ...(from ? { start: beijingDayStart(from) / 1000 } : {}),
        ...(to ? { end: beijingDayStart(addDays(to, 1)) / 1000 } : {}),
    };
}

const beijing = (secs) => new Date(secs * 1000 + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
const wholeNumber = (v) => typeof v === 'number' && Number.isInteger(v);
const count = (v, what) => {
    if (!wholeNumber(v) || v < 0) throw changed(`${what} is not a count (${JSON.stringify(v)})`);
    return v;
};

// ── the four cards ──

/** The page's tag for each card (code `re`) and the platform's own definition of it (the tooltips). */
export const CARDS = Object.freeze({
    pending_negative_review: Object.freeze({ key: 'negativeReview', definition: '近90天内发布评价，且商品分、服务分、物流分任意一项≤2支持商家针对评价完成申诉，如有文本支持商家完成回复' }),
    pending_interactive_positive_review: Object.freeze({ key: 'interactivePositiveReview', definition: '近90天内发布评价，且商品分、服务分、物流分均=5且文本字数≥1or有图，引导商家完成回复' }),
    pending_negative_note: Object.freeze({ key: 'negativeNote', definition: '存量笔记中，算法+人工审核识别为负向晒单笔记' }),
    pending_selected_note: Object.freeze({ key: 'selectedNote', definition: '存量非负向晒单笔记，且满足以下2个条件其一 (1）晒单笔记图片数≥3 or 笔记正文内容≥30字 (2）近7日笔记累积点赞数≥20' }),
});

/**
 * The four cards: each with its description, value and change against yesterday. A value or a change the platform says is not ready (current_data_ready / diff_data_ready false)
 * is missing (null), never 0. The button each card carries is what the page would let the operator press: its text and state are given, nothing is pressed.
 */
export function readOverview(data) {
    if (!isObject(data)) throw changed('评价概览: the answer\'s data is not an object');
    const cards = {};
    const problems = [];
    for (const [tag, spec] of Object.entries(CARDS)) {
        const c = data[tag];
        if (!isObject(c)) throw changed(`评价概览: the answer has no card ${tag}`);
        for (const f of ['current_data_ready', 'diff_data_ready']) if (typeof c[f] !== 'boolean') throw changed(`评价概览 ${tag}: ${f} is not a boolean`);
        const value = c.current_data_ready ? count(c.current_data_value, `评价概览 ${tag}.current_data_value`) : null;
        const diff = c.diff_data_ready ? c.diff_data_value : null;
        if (diff !== null && typeof diff !== 'number') problems.push(`${tag}: the change ${JSON.stringify(diff)} is not a number`);
        cards[spec.key] = {
            tag, description: c.current_desc ?? null, value, ready: c.current_data_ready, change: typeof diff === 'number' ? diff : null, changeReady: c.diff_data_ready, changeDescription: c.diff_desc ?? null,
            button: isObject(c.button) ? { text: c.button.text ?? null, disabled: c.button.disabled ?? null, type: c.button.button_type ?? null } : null, definition: spec.definition,
        };
    }
    const extra = Object.keys(data).filter((k) => !(k in CARDS));
    return { cards, extraCards: extra, problems };
}

// ── the counts behind the quick filters ──

/** review_list_count_detail: the number of reviews by level, by content and by reply state (the whole list, no window). */
export function readCounts(data) {
    if (!isObject(data)) throw changed('评价计数: the answer\'s data is not an object');
    const group = (name, fields) => {
        const g = data[name];
        if (!isObject(g)) throw changed(`评价计数: the answer has no ${name}`);
        return Object.fromEntries(Object.entries(fields).map(([key, wire]) => [key, count(g[wire], `评价计数 ${name}.${wire}`)]));
    };
    const level = group('review_level_count_detail', { good: 'good_review_count', middle: 'middle_review_count', bad: 'bad_review_count' });
    const content = group('review_content_count_detail', { text: 'has_text_review_count', image: 'has_image_review_count', imageOrText: 'has_image_or_text_review_count' });
    const reply = group('review_reply_count_detail', { unreplied: 'un_reply_review_count', replied: 'replied_review_count' });
    return { level, content, reply, total: level.good + level.middle + level.bad };
}

// ── the list ──

const STAR = (v, what) => {
    if (!wholeNumber(v) || v < 0 || v > 5) throw changed(`${what} is not a score of 0..5 stars (${JSON.stringify(v)})`);
    return v;
};

/**
 * One page of the list. Strict: review_info_list must be a list (present and empty for no match) and total a count. A row is read for its scores, time, product line, interaction
 * counts and buttons; the text, the images, the replies' content, the tags' content, the platform's search id and the product image link are withheld (they are named in `withheld`)
 * unless `raw`. A row without a review id, a time or the three scores is a changed answer.
 */
export function readReviewList(data, { raw = false } = {}) {
    if (!isObject(data)) throw changed('评价列表: the answer\'s data is not an object');
    const total = count(data.total, '评价列表.total');
    if (!Array.isArray(data.review_info_list)) throw changed('评价列表: the answer has no review_info_list; a missing list is not an empty result');
    const problems = [];
    const withheld = new Set();
    const rows = data.review_info_list.map((r, i) => {
        if (!isObject(r) || !isObject(r.review_data) || !isObject(r.sku_info)) throw changed(`评价 ${i} has no review_data or sku_info`);
        const d = r.review_data;
        if (typeof d.review_id !== 'string' || !d.review_id) throw changed(`评价 ${i} has no review_id`);
        const created = Number(d.create_time);
        if (!Number.isFinite(created) || created <= 0) throw changed(`评价 ${d.review_id} has no create_time (${JSON.stringify(d.create_time)})`);
        if (!isObject(d.content)) throw changed(`评价 ${d.review_id} has no content`);
        const text = d.content.text;
        const images = d.content.images;
        if (typeof text !== 'string' || !Array.isArray(images)) throw changed(`评价 ${d.review_id}: content.text / content.images are not a string / a list`);
        const s = r.sku_info;
        for (const f of ['item_id', 'sku_id', 'order_id', 'name']) if (typeof s[f] !== 'string' || !s[f]) throw changed(`评价 ${d.review_id}: sku_info.${f} is not a text`);
        if (!wholeNumber(s.price) || s.price < 0 || !wholeNumber(s.quantity) || s.quantity < 1) problems.push(`评价 ${d.review_id}: price ${JSON.stringify(s.price)} / quantity ${JSON.stringify(s.quantity)} are not whole numbers`);
        const interaction = isObject(r.interation_info) ? r.interation_info : null;   // the platform's spelling
        const out = {
            reviewId: d.review_id, createdAt: beijing(created), createdTs: created, reviewType: d.review_type ?? null, anonymous: d.anonymous ?? null,
            scores: { sku: STAR(d.sku_score, `评价 ${d.review_id}.sku_score`), logistics: STAR(d.logistics_score, `评价 ${d.review_id}.logistics_score`), service: STAR(d.service_score, `评价 ${d.review_id}.service_score`) },
            text: { length: [...text].length }, images: { count: images.length },
            tagCount: Array.isArray(d.tags) ? d.tags.length : null, replyCount: Array.isArray(d.descendants) ? d.descendants.length : null,
            interactions: interaction ? { likes: interaction.like_num ?? null, replies: interaction.reply_num ?? null } : null,
            buttons: Array.isArray(r.button_list) ? r.button_list.map((b) => ({ text: b?.text ?? null, type: b?.button_type ?? null, status: b?.status ?? null, disabled: b?.disabled ?? null })) : null,
            sku: {
                itemId: s.item_id, skuId: s.sku_id, orderId: s.order_id, name: s.name, quantity: s.quantity, price: s.price,
                variants: Array.isArray(s.variants) ? s.variants.map((v) => ({ name: v?.name ?? null, value: v?.value ?? null })) : null,
            },
        };
        if (raw) out.raw = r;
        else for (const f of ['content.text', 'content.images', 'descendants', 'tags', 'search_id', 'sku_info.image_link']) withheld.add(f);
        return out;
    });
    return { total, rows, withheld: [...withheld].sort(), problems };
}

/** Newest first, as the page lists them (probed: 2 of 2 rows). */
export function listOrder(rows) {
    const problems = [];
    for (let i = 0; i + 1 < rows.length; i += 1) if (rows[i].createdTs < rows[i + 1].createdTs) { problems.push(`row ${i} (${rows[i].createdAt}) is older than row ${i + 1} (${rows[i + 1].createdAt}): the list is not newest first`); break; }
    return problems;
}

// ── the data blocks ──

/** One block's metrics as {key: {name, valueType, value, ratio}}; the block must be the one asked and carry a single row. */
export function readReviewBlock(block, spec) {
    if (!block || block.blockKey !== spec.blockKey) throw changed(`数据块 ${spec.blockKey}: answered ${JSON.stringify(block?.blockKey)}`);
    if (block.rows.length !== 1) throw changed(`数据块 ${spec.blockKey}: ${block.rows.length} rows (a single-data block has one)`);
    const row = block.rows[0];
    const metrics = {};
    for (const [key, name] of Object.entries(block.columns)) {
        if (key === 'dtm') continue;
        if (!(key in row)) throw changed(`数据块 ${spec.blockKey}: the column ${key} (${name}) is not in the row; a missing figure is not zero`);
        const v = row[key];
        metrics[key] = { name, value: v === null || v === undefined || v === '' ? null : Number(v), ratio: row[`${key}__ratio`] ?? null };
        if (metrics[key].value !== null && !Number.isFinite(metrics[key].value)) throw changed(`数据块 ${spec.blockKey}: ${key} is not a number (${JSON.stringify(v)})`);
    }
    const statistics = String(block.statisticsDate ?? '');
    return { blockKey: block.blockKey, blockName: block.blockName, statisticsDate: /^\d{8}$/.test(statistics) ? `${statistics.slice(0, 4)}-${statistics.slice(4, 6)}-${statistics.slice(6, 8)}` : null, days: spec.days, label: spec.label, metrics };
}

// ── the cross-checks ──

const DAY_MS = 86400 * 1000;

/**
 * What the reads must agree on, each stated with the evidence it has:
 *  - the three level counts add up to the unfiltered list total (and the two reply counts do);
 *  - the 90-day comment block: good + medium + negative = total; its total is no larger than the list's, and brackets the rows read: rows surely inside the window (< 89 days old)
 *    <= the block <= rows possibly inside (<= 91 days) — the window's exact edge is not established;
 *  - the share block: the shares + the non-shares = the finished order lines (payCnt; the names say rate but the values are counts);
 *  - the cards cannot exceed the reviews that match their definition among the rows read (the platform's rule for what is "pending" is not fully stated, so only an excess is a problem).
 */
export function crossChecks({ counts, listTotal, rows, complete, comments, share, overview, statisticsDate }) {
    // listTotal is the UNFILTERED list's total (null when the list was not read, or was filtered: then the counts have nothing to be compared with)
    const checks = {};
    const problems = [];
    const tally = (name, ok, message) => { checks[name] = { agree: ok }; if (!ok) problems.push(message); };
    if (counts && typeof listTotal === 'number') {
        tally('levelCountsAreTotal', counts.total === listTotal, `the level counts add up to ${counts.total}, the unfiltered list total is ${listTotal}`);
        tally('replyCountsAreTotal', counts.reply.unreplied + counts.reply.replied === listTotal, `the reply counts add up to ${counts.reply.unreplied + counts.reply.replied}, the unfiltered list total is ${listTotal}`);
    }
    const allTime = typeof listTotal === 'number' ? listTotal : counts?.total;
    if (comments) {
        const m = comments.metrics;
        if ([m.goodsGoodCommentCnt, m.goodsMediumCommentCnt, m.goodsNegativeCommentCnt, m.goodsTotalCommentCnt].every((x) => x && typeof x.value === 'number')) {
            const sum = m.goodsGoodCommentCnt.value + m.goodsMediumCommentCnt.value + m.goodsNegativeCommentCnt.value;
            tally('commentBlockAddsUp', sum === m.goodsTotalCommentCnt.value, `the comment block's good + medium + negative (${sum}) is not its total (${m.goodsTotalCommentCnt.value})`);
            if (typeof allTime === 'number') tally('commentBlockWithinAll', m.goodsTotalCommentCnt.value <= allTime, `the 90-day comment block counts ${m.goodsTotalCommentCnt.value}, more than all the reviews (${allTime})`);
            if (complete && statisticsDate) {
                const end = Date.parse(`${statisticsDate}T23:59:59+08:00`);
                const within = (days) => rows.filter((r) => end - r.createdTs * 1000 <= days * DAY_MS).length;
                const lo = within(89);
                const hi = within(91);
                tally('commentBlockMatchesRows', lo <= m.goodsTotalCommentCnt.value && m.goodsTotalCommentCnt.value <= hi, `the 90-day comment block counts ${m.goodsTotalCommentCnt.value}; the rows read put it between ${lo} and ${hi}`);
            }
        }
    }
    if (share) {
        const m = share.metrics;
        if ([m.noteRate, m.otherRate, m.payCnt].every((x) => x && typeof x.value === 'number')) {
            tally('shareBlockAddsUp', m.noteRate.value + m.otherRate.value === m.payCnt.value, `the share block's shares (${m.noteRate.value}) + non-shares (${m.otherRate.value}) are not its order lines (${m.payCnt.value})`);
        }
    }
    if (overview && complete && statisticsDate) {
        const end = Date.parse(`${statisticsDate}T23:59:59+08:00`);
        const recent = rows.filter((r) => end - r.createdTs * 1000 <= 91 * DAY_MS);
        const negative = recent.filter((r) => Math.min(r.scores.sku, r.scores.logistics, r.scores.service) <= 2).length;
        const positive = recent.filter((r) => r.scores.sku === 5 && r.scores.logistics === 5 && r.scores.service === 5 && (r.text.length >= 1 || r.images.count >= 1)).length;
        const neg = overview.cards.negativeReview.value;
        const pos = overview.cards.interactivePositiveReview.value;
        if (typeof neg === 'number') tally('negativeCardWithinRows', neg <= negative, `待处理差评 is ${neg} but the rows read hold only ${negative} review(s) with a score <= 2 in the last 90 days`);
        if (typeof pos === 'number') tally('positiveCardWithinRows', pos <= positive, `待互动好评 is ${pos} but the rows read hold only ${positive} five-star review(s) with a text or an image in the last 90 days`);
    }
    return { checks, problems };
}

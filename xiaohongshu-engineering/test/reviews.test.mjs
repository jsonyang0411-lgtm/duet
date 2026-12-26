// 评价管理 (`reviews`), against a simulated platform shaped like the real answers of 2026-10-09 (docs/VALIDATION.md §三十二) and behaving as the platform was probed to behave: the filters are
// applied only under their snake_case names (the camelCase of the page's code is silently ignored), the time window is [start, end) in MILLISECONDS while a row shows its time rounded to the
// second, a list with no match still carries review_info_list ([]) and total 0, page 0 is refused. Asserted: what is sent (the page's forms, the signing of ark-app-item, no `type` query on the
// data blocks), the strict reading, what is withheld without --raw, every filter held to the rows, the cross-checks, the refusals before sending, and that nothing but reads goes out.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeXsCommon, profileForPath } from '../src/sign.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import {
    BLOCKS, CARDS, PATHS, crossChecks, listBody, listOrder, readCounts, readOverview, readReviewBlock, readReviewList, reviewWindow,
} from '../src/ark/reviews.mjs';
import { DATA_PATH } from '../src/ark/datacenter.mjs';
import * as reviewsCmd from '../src/commands/reviews.mjs';
import { cli, fakeChrome } from './support/cli.mjs';
import { failsWith as failsWithPlatform, mismatch, ok, runWith as runWithPlatform, usage } from './support/http-harness.mjs';

const DAY = 86400;
// 2026-10-08 14:35:50 Beijing = 1791441350 s
const NOW_S = Date.parse('2026-10-08T06:35:50Z') / 1000;

// ── the simulated answers ──

/** One review. `ms` is the true time in milliseconds; the row shows it rounded to the second, as the platform does. */
function review(n, { ms, sku = 5, logistics = 5, service = 5, text = '', images = [], price = 12800, name = `product ${n} 样品款`, orderId, itemId, variants = [{ id: `v${n}`, name: '颜色', value: '白色' }], replies = [], type = 4, over = {} } = {}) {
    return {
        interation_info: { like_num: 0, reply_num: replies.length },
        button_list: [{ text: '申诉评价', disabled: 0, button_type: 7, status: 0 }],
        sku_info: { image_link: `//img.example/${n}`, item_id: itemId ?? `ITEM${String(n).padStart(20, '0')}`, order_id: orderId ?? `P80000000000000${String(n).padStart(4, '0')}`, price, quantity: 1, variants, sku_id: `SKU${String(n).padStart(20, '0')}`, name },
        review_data: { review_id: `RV${String(n).padStart(16, '0')}`, sku_score: sku, logistics_score: logistics, create_time: String(Math.round(ms / 1000)), tags: [], descendants: replies, service_score: service, content: { text, images }, search_id: `S${n}`, review_type: type, anonymous: false },
        _ms: ms,
        ...over,
    };
}
const T1 = (NOW_S - 1 * DAY) * 1000 + 321;       // yesterday, .321 s: shown rounded down
const T2 = (NOW_S - 16 * DAY) * 1000 + 777;      // 16 days ago, .777 s: shown rounded UP
const REVIEWS = [review(1, { ms: T1, text: '' }), review(2, { ms: T2, price: 9900 })];

const CARD = (desc, value, diff) => ({ current_desc: desc, current_data_value: value, current_data_ready: true, diff_desc: '较昨日', diff_data_value: diff, diff_data_ready: true, button: { text: '去处理', link: '', disabled: 1, button_type: 13 } });
const OVERVIEW = { pending_negative_review: CARD('待处理差评', 0, 0), pending_interactive_positive_review: CARD('待互动好评', 0, 0), pending_negative_note: CARD('待处理负向晒单', 0, 0), pending_selected_note: CARD('待加精晒单', 0, 0) };
const COUNTS = (rows) => {
    const good = rows.filter((r) => Math.min(r.review_data.sku_score, r.review_data.logistics_score, r.review_data.service_score) >= 4).length;
    const bad = rows.filter((r) => Math.min(r.review_data.sku_score, r.review_data.logistics_score, r.review_data.service_score) <= 2).length;
    const middle = rows.length - good - bad;
    return {
        review_level_count_detail: { good_review_count: good, middle_review_count: middle, bad_review_count: bad },
        review_content_count_detail: { has_text_review_count: rows.filter((r) => r.review_data.content.text).length, has_image_review_count: rows.filter((r) => r.review_data.content.images.length).length, has_image_or_text_review_count: rows.filter((r) => r.review_data.content.text || r.review_data.content.images.length).length },
        review_reply_count_detail: { un_reply_review_count: rows.filter((r) => !r.review_data.descendants.length).length, replied_review_count: rows.filter((r) => r.review_data.descendants.length).length },
    };
};
const metric = (key, name, valueType, value) => ({ key, name, valueType, desc: '', extendAttributes: {}, extendMetrics: null, _v: value });
function block(blockKey, blockName, metrics, statisticsDate = '20261008') {
    return {
        blockKey, blockName, blockType: 'single_data', count: 0, extra: {}, fileName: '', filePath: '', rpcResultJson: '', statisticsDate,
        data: [{ ...Object.fromEntries(metrics.map((m) => [m.key, { value: m._v, ratio: null }])), dtm: { value: statisticsDate } }],
        meta: { dimensions: [{ key: 'dtm', name: '时间', valueType: 'string', desc: '', extendAttributes: {}, extendMetrics: null }], metrics: metrics.map(({ _v, ...m }) => m) },
    };
}
const commentBlock = (rows, windowDays = 90) => {
    const within = rows.filter((r) => NOW_S * 1000 - r._ms <= windowDays * DAY * 1000);
    const lvl = (f) => within.filter(f).length;
    const min = (r) => Math.min(r.review_data.sku_score, r.review_data.logistics_score, r.review_data.service_score);
    return block('commentDataOverall90d', '商品评价90d数据总览', [
        metric('goodsNegativeCommentCnt', '商品评价差评数', 'number', lvl((r) => min(r) <= 2)), metric('goodsGoodCommentCnt', '商品评价好评数', 'number', lvl((r) => min(r) >= 4)),
        metric('goodsMediumCommentCnt', '商品评价中评数', 'number', lvl((r) => min(r) === 3)), metric('goodsTotalCommentCnt', '商品评价总数', 'number', within.length)]);
};
const shareBlock = (pay = 6, shared = 1) => block('sharePkgDataOverall', '晒单数据饼图', [metric('noteRate', '晒单率', 'decimal', shared), metric('payCnt', '完结订单商品总数', 'number', pay), metric('otherRate', '非晒单率', 'decimal', pay - shared)]);

/** The platform: cfg.reviews (rows), cfg.overview, cfg.counts, cfg.share, cfg.noList (drop review_info_list), cfg.ignoreFilters (names it silently drops), cfg.comment (block override). */
function platform(cfg = {}) {
    const rows0 = cfg.reviews ?? REVIEWS;
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `POST ${PATHS.overview}`) return ok(cfg.overview ?? OVERVIEW);
        if (key === `POST ${PATHS.counts}`) return ok(cfg.counts ?? COUNTS(rows0));
        if (key === `POST ${DATA_PATH.replace('edith:', '/api/edith')}`) {
            const blocks = r.body.requestBody.blockElements.map((e) => (e.blockKey === 'commentDataOverall90d' ? (cfg.comment ?? commentBlock(rows0)) : e.blockKey === 'sharePkgDataOverall' ? (cfg.share ?? shareBlock()) : null));
            return ok(blocks);
        }
        if (key === `POST ${PATHS.list}`) {
            const b = r.body;
            if (!Number.isInteger(b.page) || b.page < 1) return { code: 100, success: false, msg: 'page must be at least 1', data: null };
            const drop = new Set(cfg.ignoreFilters ?? []);
            let rows = [...rows0].sort((x, y) => y._ms - x._ms);
            const has = (k) => Array.isArray(b[k]) && b[k].length && !drop.has(k);
            if (has('review_level_list')) rows = rows.filter((x) => { const m = Math.min(x.review_data.sku_score, x.review_data.logistics_score, x.review_data.service_score); const lvl = m <= 2 ? 1 : m === 3 ? 2 : 3; return b.review_level_list.includes(lvl); });
            if (has('sku_score_list')) rows = rows.filter((x) => b.sku_score_list.includes(x.review_data.sku_score));
            if (has('logistics_score_list')) rows = rows.filter((x) => b.logistics_score_list.includes(x.review_data.logistics_score));
            if (has('service_score_list')) rows = rows.filter((x) => b.service_score_list.includes(x.review_data.service_score));
            if (has('review_reply_status_list')) rows = rows.filter((x) => b.review_reply_status_list.includes(x.review_data.descendants.length ? 1 : 2));
            if (has('content_type_list')) rows = rows.filter((x) => (b.content_type_list.includes(1) && x.review_data.content.images.length) || (b.content_type_list.includes(2) && x.review_data.content.text));
            if (has('appeal_status_list')) rows = rows.filter((x) => b.appeal_status_list.includes(1));
            if (typeof b.review_start_time === 'number' && !drop.has('review_start_time')) rows = rows.filter((x) => x._ms >= b.review_start_time * 1000);
            if (typeof b.review_end_time === 'number' && !drop.has('review_end_time')) rows = rows.filter((x) => x._ms < b.review_end_time * 1000);
            if (typeof b.comprehensive_search_text === 'string' && !drop.has('comprehensive_search_text')) rows = rows.filter((x) => [x.sku_info.order_id, x.sku_info.item_id].includes(b.comprehensive_search_text) || x.sku_info.name.includes(b.comprehensive_search_text) || x.sku_info.variants.some((v) => v.value.includes(b.comprehensive_search_text)));
            const total = rows.length;
            const pageRows = rows.slice((b.page - 1) * b.page_size, b.page * b.page_size).map(({ _ms, ...x }) => x);
            return ok(cfg.noList ? { total } : { review_info_list: pageRows, total });
        }
        throw new Error(`unexpected request ${key}`);
    };
}
const runWith = (opts, cfg) => runWithPlatform(reviewsCmd, platform, opts, cfg);
const failsWith = (opts, cfg, check) => failsWithPlatform(reviewsCmd, platform, opts, cfg, check);
const rawRows = (rows) => rows.map(({ _ms, ...x }) => x);
/** The list request among the ones a run sent (a level, reply or content filter also reads the platform's counts first). */
const listReq = (h) => h.seen.find((x) => x.pathname === PATHS.list);

// ════════ the pure parts ════════

test('the list request: the page\'s keys in snake_case and its order, only the filters given; page 0 is refused before sending', () => {
    assert.deepEqual(listBody({ page: 1, size: 20 }), { page_size: 20, page: 1, source: 0 }, 'the page\'s own first request, byte for byte once serialised');
    assert.equal(JSON.stringify(listBody({ page: 1, size: 20 })), '{"page_size":20,"page":1,"source":0}');
    const f = listBody({ page: 2, size: 10, filters: { skuScores: [5], search: 'x', levels: [3], contents: [1, 2], replies: [2], appeals: [1], logisticsScores: [4], serviceScores: [3], start: 100, end: 200 } });
    assert.deepEqual(Object.keys(f), ['page_size', 'sku_score_list', 'comprehensive_search_text', 'review_level_list', 'content_type_list', 'review_reply_status_list', 'appeal_status_list', 'logistics_score_list', 'service_score_list', 'review_start_time', 'review_end_time', 'page', 'source']);
    assert.equal('reviewLevelList' in f, false, 'the camelCase spelling is silently ignored by the platform: never sent');
    assert.deepEqual(Object.keys(listBody({ filters: { levels: [], skuScores: undefined } })), ['page_size', 'page', 'source'], 'empty filters are dropped');
    for (const page of [0, -1, 1.5, '1']) assert.throws(() => listBody({ page }), usage, String(page));
});

test('the time window: whole Beijing days as [start, end) in Unix seconds — the first second of `from` to the first second after `to`', () => {
    assert.deepEqual(reviewWindow('2026-10-01', '2026-10-08'), { start: Date.parse('2026-10-01T00:00:00+08:00') / 1000, end: Date.parse('2026-10-09T00:00:00+08:00') / 1000 });
    assert.deepEqual(reviewWindow('2026-10-01'), { start: 1790784000 });
    assert.deepEqual(reviewWindow(undefined, '2026-12-31'), { end: Date.parse('2027-01-01T00:00:00+08:00') / 1000 }, 'across a year end');
    assert.deepEqual(reviewWindow(), {});
});

test('the cards: all four, a value or change that is not ready is missing (null), never 0; an unknown extra card is listed; a missing card is a changed answer', () => {
    const o = readOverview(OVERVIEW);
    assert.deepEqual(Object.keys(o.cards), ['negativeReview', 'interactivePositiveReview', 'negativeNote', 'selectedNote']);
    assert.deepEqual([o.cards.negativeReview.value, o.cards.negativeReview.change, o.cards.negativeReview.description, o.cards.negativeReview.button], [0, 0, '待处理差评', { text: '去处理', disabled: 1, type: 13 }]);
    assert.ok(o.cards.interactivePositiveReview.definition.includes('近90天'), 'the platform\'s own definition rides on the card');
    const notReady = readOverview({ ...OVERVIEW, pending_negative_review: { ...CARD('待处理差评', 7, 3), current_data_ready: false, diff_data_ready: false } });
    assert.deepEqual([notReady.cards.negativeReview.value, notReady.cards.negativeReview.change, notReady.cards.negativeReview.ready], [null, null, false]);
    assert.deepEqual(readOverview({ ...OVERVIEW, pending_new_thing: CARD('x', 1, 1) }).extraCards, ['pending_new_thing']);
    const { pending_selected_note: _gone, ...three } = OVERVIEW;
    for (const bad of [three, null, [], { ...OVERVIEW, pending_negative_review: { ...CARD('x', 'many', 0) } }, { ...OVERVIEW, pending_negative_review: { ...CARD('x', 1, 0), current_data_ready: 'yes' } }, { ...OVERVIEW, pending_negative_review: { ...CARD('x', -1, 0) } }]) {
        assert.throws(() => readOverview(bad), mismatch, JSON.stringify(bad)?.slice(0, 60));
    }
    assert.equal(Object.keys(CARDS).length, 4);
});

test('the counts behind the quick filters: three groups of whole numbers; a missing group or a non-count is a changed answer', () => {
    const c = readCounts(COUNTS(REVIEWS));
    assert.deepEqual(c, { level: { good: 2, middle: 0, bad: 0 }, content: { text: 0, image: 0, imageOrText: 0 }, reply: { unreplied: 2, replied: 0 }, total: 2 });
    const base = COUNTS(REVIEWS);
    for (const bad of [{ ...base, review_reply_count_detail: undefined }, { ...base, review_level_count_detail: { good_review_count: '2', middle_review_count: 0, bad_review_count: 0 } }, { ...base, review_content_count_detail: { has_text_review_count: 0 } }, null]) {
        assert.throws(() => readCounts(bad), mismatch, JSON.stringify(bad)?.slice(0, 60));
    }
});

test('the list: strict; an empty list is [] with total 0 (a missing list is not an empty result); text, images, replies, tags, search id and image link withheld, the row carries no reviewer', () => {
    const l = readReviewList({ review_info_list: rawRows(REVIEWS), total: 2 });
    assert.deepEqual([l.total, l.rows.length, l.withheld], [2, 2, ['content.images', 'content.text', 'descendants', 'search_id', 'sku_info.image_link', 'tags']]);
    const r = l.rows[0];
    assert.deepEqual([r.reviewId, r.scores, r.text, r.images, r.reviewType, r.anonymous, r.tagCount, r.replyCount], ['RV0000000000000001', { sku: 5, logistics: 5, service: 5 }, { length: 0 }, { count: 0 }, 4, false, 0, 0]);
    assert.deepEqual(r.sku.price, 12800);
    assert.match(r.createdAt, /^2026-10-07 \d\d:\d\d:\d\d$/);
    assert.equal(r.createdTs, Math.round(T1 / 1000));
    assert.deepEqual(r.buttons, [{ text: '申诉评价', type: 7, status: 0, disabled: 0 }]);
    assert.equal(JSON.stringify(l.rows).includes('img.example'), false, 'the product image link is not returned');
    const withText = readReviewList({ review_info_list: rawRows([review(1, { ms: T1, text: 'TEXT-OF-THE-BUYER-ZZZ', images: ['IMAGE-ZZZ'], replies: [{ content: 'REPLY-ZZZ' }] })]), total: 1 });
    assert.deepEqual([withText.rows[0].text.length, withText.rows[0].images.count, withText.rows[0].replyCount], [21, 1, 1]);
    assert.equal(JSON.stringify(withText.rows).includes('ZZZ'), false, 'the text, the image and the reply are counted, never shown');
    const raw = readReviewList({ review_info_list: rawRows([review(1, { ms: T1, text: 'TEXT-OF-THE-BUYER-ZZZ' })]), total: 1 }, { raw: true });
    assert.equal(raw.rows[0].raw.review_data.content.text, 'TEXT-OF-THE-BUYER-ZZZ');
    assert.equal(raw.withheld.length, 0);
    assert.deepEqual(readReviewList({ review_info_list: [], total: 0 }).rows, []);
    const good = rawRows(REVIEWS);
    for (const bad of [{ total: 0 }, { review_info_list: null, total: 0 }, { review_info_list: [], total: '0' }, { review_info_list: [], total: -1 }, { review_info_list: [{}], total: 1 }, null,
        { review_info_list: [{ ...good[0], review_data: { ...good[0].review_data, review_id: '' } }], total: 1 }, { review_info_list: [{ ...good[0], review_data: { ...good[0].review_data, create_time: 'soon' } }], total: 1 },
        { review_info_list: [{ ...good[0], review_data: { ...good[0].review_data, sku_score: 9 } }], total: 1 }, { review_info_list: [{ ...good[0], review_data: { ...good[0].review_data, content: { text: 5, images: [] } } }], total: 1 },
        { review_info_list: [{ ...good[0], sku_info: { ...good[0].sku_info, order_id: undefined } }], total: 1 }]) {
        assert.throws(() => readReviewList(bad), mismatch, JSON.stringify(bad)?.slice(0, 80));
    }
    assert.match(readReviewList({ review_info_list: [{ ...good[0], sku_info: { ...good[0].sku_info, price: 128.5 } }], total: 1 }).problems[0], /not whole numbers/);
});

test('the order: newest first; a list that is not is a problem', () => {
    const rows = readReviewList({ review_info_list: rawRows(REVIEWS), total: 2 }).rows;
    assert.deepEqual(listOrder(rows), []);
    assert.match(listOrder([...rows].reverse())[0], /not newest first/);
    assert.deepEqual(listOrder(rows.slice(0, 1)), []);
});

test('the data blocks: the one asked, a single row, every declared column present (a missing figure is not 0), the statistics date as a date', () => {
    const asBlock = (b) => ({ blockKey: b.blockKey, blockName: b.blockName, statisticsDate: b.statisticsDate, count: 0, columns: Object.fromEntries([...b.meta.dimensions, ...b.meta.metrics].map((m) => [m.key, m.name])),
        rows: b.data.map((row) => Object.fromEntries(Object.entries(row).flatMap(([k, v]) => [[k, v.value], ...(v.ratio !== undefined ? [[`${k}__ratio`, v.ratio]] : [])]))) });
    const c = readReviewBlock(asBlock(commentBlock(REVIEWS)), BLOCKS.comments);
    assert.deepEqual([c.statisticsDate, c.days, c.metrics.goodsTotalCommentCnt, c.metrics.goodsGoodCommentCnt.value], ['2026-10-08', 90, { name: '商品评价总数', value: 2, ratio: null }, 2]);
    assert.throws(() => readReviewBlock(asBlock(shareBlock()), BLOCKS.comments), mismatch, 'another block');
    const noColumn = asBlock(commentBlock(REVIEWS));
    delete noColumn.rows[0].goodsTotalCommentCnt;
    assert.throws(() => readReviewBlock(noColumn, BLOCKS.comments), mismatch);
    assert.throws(() => readReviewBlock({ ...asBlock(commentBlock(REVIEWS)), rows: [] }, BLOCKS.comments), mismatch);
    const nul = asBlock(commentBlock(REVIEWS));
    nul.rows[0].goodsTotalCommentCnt = null;
    assert.equal(readReviewBlock(nul, BLOCKS.comments).metrics.goodsTotalCommentCnt.value, null, 'a null figure stays null');
    assert.throws(() => readReviewBlock({ ...asBlock(commentBlock(REVIEWS)), rows: [{ ...asBlock(commentBlock(REVIEWS)).rows[0], goodsTotalCommentCnt: 'many' }] }, BLOCKS.comments), mismatch);
    assert.equal(readReviewBlock({ ...asBlock(shareBlock()), statisticsDate: '' }, BLOCKS.share).statisticsDate, null);
});

// ════════ the commands ════════

test('reviews: the page\'s requests — cards {}, counts {source: 0}, the two blocks WITHOUT a type query, the first list page — signed as ark-app-item; every cross-check agrees', async () => {
    const { out, h, r } = await runWith({}, {});
    assert.deepEqual(h.seen.map((x) => `${x.method} ${x.pathname}`), [`POST ${PATHS.overview}`, `POST ${PATHS.counts}`, 'POST /api/edith/butterfly/data', 'POST /api/edith/butterfly/data', `POST ${PATHS.list}`]);   // the page's own order
    assert.deepEqual(h.seen[0].body, {});
    assert.deepEqual(h.seen[1].body, { source: 0 });
    assert.deepEqual(h.seen[2].body, { requestBody: { blockElements: [{ blockKey: 'commentDataOverall90d', filterMap: { dateType: 90 } }] } });
    assert.deepEqual(h.seen[3].body, { requestBody: { blockElements: [{ blockKey: 'sharePkgDataOverall', filterMap: { dateType: 3 } }] } });
    assert.equal(h.seen[2].search, '', 'the review page sends no type query on the data gateway (the data-centre pages do)');
    assert.equal(h.seen[4].rawBody, '{"page_size":20,"page":1,"source":0}');
    for (const s of h.seen) {
        const c = decodeXsCommon(s.headers['x-s-common']);
        assert.deepEqual([c.x1, c.x3, c.x4, c.x11], ['4.1.5-2', 'ark-app-item', '1.74.25', 'lite'], s.pathname);
        assert.ok(s.headers['x-s'] && s.headers['x-t']);
    }
    assert.deepEqual(Object.values(r.checks).map((c) => c.agree), Array(8).fill(true));
    assert.deepEqual(Object.keys(r.checks), ['levelCountsAreTotal', 'replyCountsAreTotal', 'commentBlockAddsUp', 'commentBlockWithinAll', 'commentBlockMatchesRows', 'shareBlockAddsUp', 'negativeCardWithinRows', 'positiveCardWithinRows']);
    assert.deepEqual([r.complete, r.problems, r.reviews.total, r.reviews.read, r.reviews.complete, r.reviews.filtersChecked], [true, [], 2, 2, true, []]);
    assert.equal(r.overview.blocks.share.metrics.payCnt.value, 6);
    assert.match(r.units.counts, /COUNTS/);
    assert.equal(out.sensitive, false);
    assert.equal(JSON.stringify(out).includes('img.example'), false);
});

test('reviews: a platform that drops a filter silently is caught on the rows; the ones that are applied are verified', async () => {
    const withText = [review(1, { ms: T1, sku: 5, text: 'GOOD TEXT' }), review(2, { ms: T2, sku: 2, logistics: 3, service: 4, images: ['i'] }), review(3, { ms: T2 - 5000, sku: 3, text: 'x', images: ['i'] })];
    const a = await runWith({ 'sku-score': ['5,3'], view: 'list' }, { reviews: withText });
    assert.deepEqual(a.h.seen.map((x) => x.body.sku_score_list), [[5, 3]], 'a score filter needs no counts: one request');
    assert.deepEqual([a.r.reviews.total, a.r.reviews.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked])], [2, [['sku-score', 'verified', 2]]]);
    const logi = await runWith({ 'logistics-score': ['3'], 'service-score': ['4'], view: 'list' }, { reviews: withText });
    assert.deepEqual(logi.r.reviews.filtersChecked.map((e) => [e.filter, e.verdict, e.rows_checked]), [['logistics-score', 'verified', 1], ['service-score', 'verified', 1]]);
    // the platform ignoring the filter (it answers all three): an error, not a longer list
    await failsWith({ 'sku-score': ['5'], view: 'list' }, { reviews: withText, ignoreFilters: ['sku_score_list'] }, (e) => mismatch(e) && /did not apply/.test(e.message));
    await failsWith({ 'logistics-score': ['5'], view: 'list' }, { reviews: withText, ignoreFilters: ['logistics_score_list'] }, mismatch);
    await failsWith({ 'service-score': ['5'], view: 'list' }, { reviews: withText, ignoreFilters: ['service_score_list'] }, mismatch);
    // content: image, text, both
    const img = await runWith({ content: ['image'], view: 'list' }, { reviews: withText });
    assert.deepEqual([img.r.reviews.total, img.r.reviews.filtersChecked[0].verdict, img.r.reviews.filtersChecked[0].totalCheck], [2, 'verified', { platformCount: 2, listTotal: 2, agree: true }]);
    assert.equal((await runWith({ content: ['text'], view: 'list' }, { reviews: withText })).r.reviews.total, 2);
    const both = await runWith({ content: ['image', 'text'], view: 'list' }, { reviews: withText });
    assert.deepEqual([listReq(both.h).body.content_type_list, both.r.reviews.filtersChecked[0].verdict, both.r.reviews.filtersChecked[0].strength], [[1, 2], 'partial', 'partial']);
    await failsWith({ content: ['image'], view: 'list' }, { reviews: withText, ignoreFilters: ['content_type_list'] }, (e) => mismatch(e) && /without an image/.test(e.message));
    await failsWith({ content: ['text'], view: 'list' }, { reviews: withText, ignoreFilters: ['content_type_list'] }, (e) => mismatch(e) && /without a text/.test(e.message));
    await failsWith({ content: ['image', 'text'], view: 'list' }, { reviews: [review(1, { ms: T1 }), review(2, { ms: T2, text: 'x' })], ignoreFilters: ['content_type_list'] }, (e) => mismatch(e) && /image or a text/.test(e.message));
});

test('reviews --from / --to: whole Beijing days sent as [start, end) seconds; a row\'s time may sit half a second off the boundary (closed check), and a window the platform ignored is an error', async () => {
    const day = new Date(NOW_S * 1000 - 5 * DAY * 1000).toISOString().slice(0, 10);
    const w = await runWith({ from: '2026-10-07', to: '2026-10-07', view: 'list' }, {});
    assert.deepEqual([w.h.seen[0].body.review_start_time, w.h.seen[0].body.review_end_time], [Date.parse('2026-10-07T00:00:00+08:00') / 1000, Date.parse('2026-10-08T00:00:00+08:00') / 1000]);
    assert.deepEqual([w.r.reviews.total, w.r.reviews.filtersChecked[0].verdict, w.r.window.end], [1, 'verified', 'exclusive']);
    // rows sitting right on the edges: shown seconds are the rounded true time
    const edgeStart = Date.parse('2026-10-07T00:00:00+08:00') / 1000;
    const edgeEnd = Date.parse('2026-10-08T00:00:00+08:00') / 1000;
    const edges = [review(1, { ms: edgeEnd * 1000 - 200 }), review(2, { ms: edgeStart * 1000 + 300 }), review(3, { ms: edgeStart * 1000 - 400 })];   // shown: edgeEnd, edgeStart, edgeStart
    const e = await runWith({ from: '2026-10-07', to: '2026-10-07', view: 'list' }, { reviews: edges });
    assert.deepEqual(e.r.reviews.rows.map((x) => x.createdTs), [edgeEnd, edgeStart], 'two rows inside, shown at the very edge seconds, both accepted');
    assert.equal(e.r.reviews.filtersChecked[0].verdict, 'verified');
    await failsWith({ from: '2026-10-07', to: '2026-10-07', view: 'list' }, { ignoreFilters: ['review_start_time', 'review_end_time'] }, (e2) => mismatch(e2) && /outside the window/.test(e2.message));
    assert.equal((await runWith({ from: day, view: 'list' }, {})).h.seen[0].body.review_end_time, undefined, 'only --from: no end');
    assert.equal((await runWith({ to: day, view: 'list' }, {})).h.seen[0].body.review_start_time, undefined, 'only --to: no start');
});

test('reviews: the level and reply states are not on the row — alone, the total is held to the platform\'s own count (partial); with other filters, or for the appeal state, nothing holds them', async () => {
    const mixed = [review(1, { ms: T1, sku: 5 }), review(2, { ms: T2, sku: 5, replies: [{ content: 'r' }] }), review(3, { ms: T2 - 9000, sku: 1 })];
    const good = await runWith({ level: ['good'], view: 'list' }, { reviews: mixed });
    assert.deepEqual([listReq(good.h).body.review_level_list, good.h.seen.map((x) => x.pathname)], [[3], [PATHS.counts, PATHS.list]], 'the platform\'s counts are read first, for the check');
    assert.equal(good.r.reviews.platformCounts.level.good, 2);
    const g = good.r.reviews.filtersChecked[0];
    assert.deepEqual([g.filter, g.verdict, g.rows_checked, g.rows_unverifiable, g.totalCheck], ['level', 'partial', 0, 2, { platformCount: 2, listTotal: 2, agree: true }]);
    const bad = await runWith({ level: ['bad', 'middle'], view: 'list' }, { reviews: mixed });
    assert.deepEqual(bad.r.reviews.filtersChecked[0].totalCheck, { platformCount: 1, listTotal: 1, agree: true }, 'two levels: their counts added');
    const midFirst = await runWith({ level: ['middle', 'bad'], view: 'list' }, { reviews: mixed });
    assert.deepEqual([listReq(midFirst.h).body.review_level_list, midFirst.r.reviews.filtersChecked[0].totalCheck], [[2, 1], { platformCount: 1, listTotal: 1, agree: true }], 'the order asked does not matter: every level asked is counted');
    const rep = await runWith({ reply: ['replied'], view: 'list' }, { reviews: mixed });
    assert.deepEqual([listReq(rep.h).body.review_reply_status_list, rep.r.reviews.filtersChecked[0].totalCheck], [[1], { platformCount: 1, listTotal: 1, agree: true }]);
    // the platform answers all rows for a level it ignored: the total disagrees with its own count → a problem, the result is not complete
    const ignored = await runWith({ level: ['bad'], view: 'list' }, { reviews: mixed, ignoreFilters: ['review_level_list'] });
    assert.deepEqual([ignored.r.reviews.filtersChecked[0].totalCheck.agree, ignored.r.reviews.filtersChecked[0].verdict, ignored.r.complete], [false, 'unverified', false]);
    assert.match(ignored.r.problems.join('\n'), /--level: the list total \(3\) is not the platform's own count \(1\)/);
    // alongside another filter there is nothing to compare with
    const two = await runWith({ level: ['good'], reply: ['unreplied'], view: 'list' }, { reviews: mixed });
    assert.deepEqual(two.r.reviews.filtersChecked.map((x) => [x.filter, x.verdict, x.totalCheck]), [['level', 'unverified', undefined], ['reply', 'unverified', undefined]]);
    assert.match(two.r.reviews.filtersChecked[0].unverifiable[0].detail, /with other filters/);
    const appeal = await runWith({ appeal: ['none'], view: 'list' }, { reviews: mixed });
    assert.deepEqual([listReq(appeal.h).body.appeal_status_list, appeal.r.reviews.filtersChecked[0].verdict, appeal.h.seen.length], [[1], 'unverified', 1]);   // no count for the appeal state: no extra read
    const sc = await runWith({ level: ['good'], 'sku-score': ['5'], view: 'list' }, { reviews: mixed });
    assert.deepEqual(sc.r.reviews.filtersChecked.map((x) => [x.filter, x.verdict]), [['sku-score', 'verified'], ['level', 'unverified']]);
});

test('reviews --search: an order id, an item id (whole), a name term or a variant value — rows that match none of what can be seen are said so, not refused', async () => {
    const rows = [review(1, { ms: T1, name: 'alpha 样品款', variants: [{ id: 'a', name: '颜色', value: '白色' }] }), review(2, { ms: T2, name: 'beta 测试款', variants: [{ id: 'b', name: '颜色', value: '米黄色' }] })];
    const byOrder = await runWith({ search: rows[1].sku_info.order_id, view: 'list' }, { reviews: rows });
    assert.deepEqual([byOrder.h.seen[0].body.comprehensive_search_text, byOrder.r.reviews.total, byOrder.r.reviews.filtersChecked[0].verdict, byOrder.r.reviews.filtersChecked[0].rows_checked], [rows[1].sku_info.order_id, 1, 'partial', 1]);
    assert.equal((await runWith({ search: rows[0].sku_info.item_id, view: 'list' }, { reviews: rows })).r.reviews.total, 1);
    assert.equal((await runWith({ search: '样品', view: 'list' }, { reviews: rows })).r.reviews.total, 1);
    assert.equal((await runWith({ search: '米黄', view: 'list' }, { reviews: rows })).r.reviews.total, 1);
    assert.equal((await runWith({ search: 'zzzz', view: 'list' }, { reviews: rows })).r.reviews.total, 0);
    // the platform matched a name term this tool cannot see: the row is listed as unchecked on the filter
    const odd = await runWith({ search: 'whatever', view: 'list' }, { reviews: rows, ignoreFilters: ['comprehensive_search_text'] });
    assert.deepEqual([odd.r.reviews.total, odd.r.reviews.filtersChecked[0].verdict, odd.r.reviews.filtersChecked[0].rows_checked, odd.r.reviews.filtersChecked[0].rows_unverifiable], [2, 'unverified', 0, 2]);
});

test('reviews: paging reads page by page and checks the total; the cross-checks need the whole unfiltered list; --raw returns the rows (sensitive)', async () => {
    const many = Array.from({ length: 5 }, (_, i) => review(i + 1, { ms: T1 - i * 3 * DAY * 1000 }));
    const p = await runWith({ view: 'list', 'page-size': '2', all: true }, { reviews: many });
    assert.deepEqual(p.h.seen.map((x) => [x.body.page, x.body.page_size]), [[1, 2], [2, 2], [3, 2]]);
    assert.deepEqual([p.r.reviews.total, p.r.reviews.read, p.r.reviews.complete, p.r.complete], [5, 5, true, true]);
    const one = await runWith({ view: 'list', 'page-size': '2' }, { reviews: many });
    assert.deepEqual([one.r.reviews.read, one.r.reviews.complete, one.r.complete], [2, false, false]);
    assert.equal('commentBlockMatchesRows' in (await runWith({}, { reviews: many, })).r.checks, true);
    assert.equal('commentBlockMatchesRows' in (await runWith({ 'page-size': '2' }, { reviews: many })).r.checks, false, 'an incomplete page cannot be bracketed against the block');
    const raw = await runWith({ view: 'list', raw: true }, { reviews: [review(1, { ms: T1, text: 'BUYER-TEXT-ZZZ' })] });
    assert.deepEqual([raw.out.sensitive, raw.r.reviews.rows[0].raw.review_data.content.text, raw.r.reviews.withheld], [true, 'BUYER-TEXT-ZZZ', undefined]);
    assert.ok(raw.h.notes.some((n) => /text and images/.test(n)));
    const none = await runWith({ view: 'list', raw: true }, { reviews: [] });
    assert.equal(none.out.sensitive, false, 'nothing sensitive was returned');
});

test('reviews --view overview / list: each reads only its own; filters belong to the list', async () => {
    const o = await runWith({ view: 'overview' }, {});
    assert.deepEqual(o.h.seen.map((x) => x.pathname).includes(PATHS.list), false);
    assert.equal('reviews' in o.r, false);
    assert.deepEqual(Object.keys(o.r.checks), ['commentBlockAddsUp', 'commentBlockWithinAll', 'shareBlockAddsUp'], 'from the counts and the blocks alone');
    const l = await runWith({ view: 'list' }, {});
    assert.deepEqual(l.h.seen.map((x) => x.pathname), [PATHS.list]);
    assert.equal('overview' in l.r, false);
    assert.deepEqual(Object.keys(l.r.checks), []);
    assert.equal((await failsWith({ view: 'overview', level: ['good'] }, {}, usage)).seen.length, 0);
});

test('reviews: the cross-checks catch a disagreement — counts, blocks, cards — and say which', async () => {
    const wrongCounts = COUNTS(REVIEWS);
    wrongCounts.review_level_count_detail.good_review_count = 3;
    const a = await runWith({}, { counts: wrongCounts });
    assert.equal(a.r.checks.levelCountsAreTotal.agree, false);
    assert.equal(a.r.complete, false);
    assert.match(a.r.problems.join('\n'), /level counts add up to 3/);
    const wrongReplies = COUNTS(REVIEWS);
    wrongReplies.review_reply_count_detail.replied_review_count = 1;
    const a2 = await runWith({}, { counts: wrongReplies });
    assert.deepEqual([a2.r.checks.levelCountsAreTotal.agree, a2.r.checks.replyCountsAreTotal.agree, a2.r.complete], [true, false, false]);
    assert.match(a2.r.problems.join('\n'), /reply counts add up to 3/);
    const badBlock = block('commentDataOverall90d', 'x', [metric('goodsNegativeCommentCnt', 'n', 'number', 0), metric('goodsGoodCommentCnt', 'g', 'number', 2), metric('goodsMediumCommentCnt', 'm', 'number', 1), metric('goodsTotalCommentCnt', 't', 'number', 2)]);
    const b = await runWith({}, { comment: badBlock });
    assert.equal(b.r.checks.commentBlockAddsUp.agree, false);
    const tooMany = block('commentDataOverall90d', 'x', [metric('goodsNegativeCommentCnt', 'n', 'number', 0), metric('goodsGoodCommentCnt', 'g', 'number', 5), metric('goodsMediumCommentCnt', 'm', 'number', 0), metric('goodsTotalCommentCnt', 't', 'number', 5)]);
    const c = await runWith({}, { comment: tooMany });
    assert.deepEqual([c.r.checks.commentBlockWithinAll.agree, c.r.checks.commentBlockMatchesRows.agree], [false, false]);
    const d = await runWith({}, { share: shareBlock(4, 1).data && block('sharePkgDataOverall', 'x', [metric('noteRate', 'a', 'decimal', 1), metric('payCnt', 'b', 'number', 4), metric('otherRate', 'c', 'decimal', 4)]) });
    assert.equal(d.r.checks.shareBlockAddsUp.agree, false);
    // a card above what the rows can account for
    const positive = { ...OVERVIEW, pending_interactive_positive_review: CARD('待互动好评', 3, 3), pending_negative_review: CARD('待处理差评', 1, 0) };
    const e = await runWith({}, { overview: positive });
    assert.deepEqual([e.r.checks.negativeCardWithinRows.agree, e.r.checks.positiveCardWithinRows.agree], [false, false]);
    assert.match(e.r.problems.join('\n'), /待互动好评 is 3 but the rows read hold only 0/);
    // a card that is within what the rows hold is fine (the platform's "pending" excludes more than this tool can see)
    // a card of 1 is within what the rows hold when the LOW score is the logistics or the service one (the definition is "any of the three <= 2")
    const logisticsLow = await runWith({}, { reviews: [review(1, { ms: T1, sku: 5, logistics: 2 }), review(2, { ms: T2 })], overview: { ...OVERVIEW, pending_negative_review: CARD('待处理差评', 1, 1) } });
    assert.equal(logisticsLow.r.checks.negativeCardWithinRows.agree, true);
    const serviceLow = await runWith({}, { reviews: [review(1, { ms: T1, sku: 5, service: 1 })], overview: { ...OVERVIEW, pending_negative_review: CARD('待处理差评', 1, 1) } });
    assert.equal(serviceLow.r.checks.negativeCardWithinRows.agree, true);
    const lowReview = [review(1, { ms: T1, sku: 1 }), review(2, { ms: T2, sku: 5, text: 'x' })];
    const f = await runWith({}, { reviews: lowReview, overview: { ...OVERVIEW, pending_negative_review: CARD('待处理差评', 1, 1), pending_interactive_positive_review: CARD('待互动好评', 0, 0) } });
    assert.deepEqual([f.r.checks.negativeCardWithinRows.agree, f.r.checks.positiveCardWithinRows.agree, f.r.complete], [true, true, true]);
});

test('crossChecks is pure: a window edge is bracketed (89 days surely in, 91 days possibly in), a not-ready card is not checked, an incomplete list asks nothing of the rows', () => {
    const rowAt = (days, scores = [5, 5, 5], text = 0) => ({ createdTs: Math.round(NOW_S - days * DAY), scores: { sku: scores[0], logistics: scores[1], service: scores[2] }, text: { length: text }, images: { count: 0 } });
    const comments = { metrics: { goodsGoodCommentCnt: { value: 1 }, goodsMediumCommentCnt: { value: 0 }, goodsNegativeCommentCnt: { value: 0 }, goodsTotalCommentCnt: { value: 1 } } };
    const input = { counts: null, listTotal: 3, comments, share: null, overview: null, statisticsDate: '2026-10-08' };
    // rows at 10, 90 and 120 days: surely in = 1, possibly in = 2 → a block of 1 or 2 is fine, 0 or 3 is not
    for (const [value, expect] of [[0, false], [1, true], [2, true], [3, false]]) {
        const c = { metrics: { ...comments.metrics, goodsTotalCommentCnt: { value }, goodsGoodCommentCnt: { value } } };
        assert.equal(crossChecks({ ...input, comments: c, rows: [rowAt(10), rowAt(90), rowAt(120)], complete: true }).checks.commentBlockMatchesRows.agree, expect, String(value));
    }
    // rows at 10, 70 and 100 days: surely in = 2 (10, 70), possibly in = 2 (100 is beyond 91): the block must be exactly 2 — the bracket is 89..91 days, not a loose one
    for (const [value, expect] of [[1, false], [2, true], [3, false]]) {
        const c = { metrics: { ...comments.metrics, goodsTotalCommentCnt: { value }, goodsGoodCommentCnt: { value } } };
        assert.equal(crossChecks({ ...input, listTotal: 3, comments: c, rows: [rowAt(10), rowAt(70), rowAt(100)], complete: true }).checks.commentBlockMatchesRows.agree, expect, `bracket ${value}`);
    }
    assert.equal('commentBlockMatchesRows' in crossChecks({ ...input, rows: [rowAt(10)], complete: false }).checks, false);
    const notReady = readOverview({ ...OVERVIEW, pending_negative_review: { ...CARD('x', 0, 0), current_data_ready: false } });
    assert.equal('negativeCardWithinRows' in crossChecks({ ...input, rows: [rowAt(10)], complete: true, overview: notReady }).checks, false, 'a card that is not ready has no figure to check');
});

test('reviews: usage is checked before anything is sent', async () => {
    for (const opts of [{ view: 'x' }, { level: ['awful'] }, { content: ['video'] }, { reply: ['maybe'] }, { appeal: ['x'] }, { 'sku-score': ['6'] }, { 'sku-score': ['0'] }, { 'logistics-score': ['five'] }, { 'service-score': ['1,9'] },
        { from: '2026-02-30' }, { from: '2026-10-08', to: '2026-10-01' }, { search: '   ' }, { 'page-size': '101' }, { 'page-size': '0' }]) {
        assert.equal((await failsWith(opts, {}, usage)).seen.length, 0, JSON.stringify(opts));
    }
});

test('everything reviews sends is a registered read; nothing replies, appeals, pins, selects or edits a template; the paths are signed as ark-app-item, the share-gift path as ark-app-promotion', async () => {
    const seen = [];
    for (const opts of [{}, { view: 'overview' }, { view: 'list', level: ['good'], search: 'x' }]) seen.push(...(await runWith(opts, {})).h.seen);
    for (const s of seen) assert.ok(isReadRequest(s.method, s.pathname, s.rawBody), `${s.method} ${s.pathname}`);
    assert.deepEqual([...new Set(seen.map((s) => s.pathname))].sort(), [...Object.values(PATHS), '/api/edith/butterfly/data'].sort());
    for (const p of ['create_reply', 'create_appeal', 'seller/reply', 'seller_reply', 'topping/operator', 'selected/operator', 'v2/seller/reply_template/add', 'v2/seller/reply_template/update', 'v2/seller/reply_template/delete', 'seller/show_note_manager']) {
        assert.equal(isReadRequest('POST', `/api/edith/review/${p}`), false, p);
    }
    for (const p of Object.values(PATHS)) assert.equal(profileForPath(p).appId, 'ark-app-item', p);
    assert.equal(profileForPath('/api/edith/review/v2/activity_list').appId, 'ark-app-promotion', 'the 晒单有礼 list keeps its own frontend');
});

test('through the CLI: a bad filter exits 2 without touching the browser; the command is listed', async () => {
    const chrome = await fakeChrome();
    try {
        for (const argv of [['reviews', '--level', 'awful'], ['reviews', '--sku-score', '7'], ['reviews', '--view', 'overview', '--search', 'x']]) assert.equal((await cli(argv, { XHS_CDP_ENDPOINT: chrome.endpoint })).code, 2, argv.join(' '));
        assert.equal(chrome.count(), 0);
        assert.match((await cli(['--help'], {})).stdout, /\n  reviews /);
    } finally { await chrome.close(); }
});

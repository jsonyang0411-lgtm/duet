import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as hotspot from '../src/commands/compass/video-hotspot.mjs';
import { cell, damaged, fakeTransport, headerOf, listMatrix, query, run, tableAnswer, tableHolders } from './compass-analysis-harness.mjs';

// 罗盘 热点榜 (video-hotspot): the industry's hot words with the products and videos that ride them. Every id, name and number is made up; the shapes are the ones the 2026-09-28
// capture of rank_content_luopan (3 of 295 rows) and of the level 1 category tree showed. The clock is the harness's (2026-09-29 10:00 Beijing).

const COMMANDS = { compass: { 'video-hotspot': hotspot } };
const PATH = '/compass_api/shop/mall/search_analysis/douyin_hotspot/rank_content_luopan';
const CATE_PATH = '/compass_api/config_center/category/cate_list';
const INDUSTRY = '9';
const FIRST = '2000000011';
const GIVEN = ['--industry-id', INDUSTRY, '--category-id', FIRST];
const id19 = (base, i) => String(BigInt(base) + BigInt(i));

const textCell = (s) => ({ cell_type: 1, value: { unit: 1, value_str: s } });
const numCell = (n) => ({ cell_type: 1, value: { unit: 5, value: n } });
const LEVELS = ['S级', 'A级', 'B级'];
function row(i, { own = false } = {}) {
    const k = i + 1;
    const products = [0, 1].map((j) => ({ detail_h5_url: 'https://example.invalid/d', product_audit_status: 3 + j, product_id: id19('3000000000000000001', i * 10 + j), product_image: 'https://example.invalid/p.png', product_name: `测试商品${k}${j}`, product_status: j }));
    const videos = [0, 1].map((j) => ({
        author: { author_id: `7100000000000${k}${j}`, nick_name: `测试作者${k}${j}` }, duration: 15.5 + j, is_ecom: j === 0, publish_time: 1790000000 + k * 1000 + j, video_cover: 'https://example.invalid/c.png',
        video_id: id19('4000000000000000001', i * 10 + j), video_status: 1 + j, video_title: `测试视频${k}${j}`,
    }));
    return {
        cell_info: {
            rank: { cell_type: 2, index_values: { value: { unit: 5, value: k } } },
            meta_info: textCell(`热词${k}`), hot_value: numCell(9000 + k * 13), hot_level: textCell(LEVELS[i % 3]),
            related_product_cnt: numCell(40 + k), related_video_cnt: numCell(500 + k), self_related_product_cnt: numCell(own ? 2 : 0),
            related_product_list: { cell_type: 70, product_list: products }, related_video_list: { cell_type: 72, video_list: videos },
            self_related_product_list: own ? { cell_type: 70, product_list: [products[0]] } : { cell_type: 70 },
        },
        extra: { ad_tool_metric: '', ad_tool_url: '', word_code: `HW${100000000000000 + k}` },
    };
}
const answer = (rows, total = rows.length, page = 1) => {
    const a = tableAnswer('industry_douyin_hotspot_rank', rows, { total, page, pageSize: 3 });
    a.data.module_data.industry_douyin_hotspot_rank.compass_general_table_value.extra = { update_date: '2026/09/29 04:30:00' };
    return a;
};
const edit = (fn) => (a) => fn(a.data.module_data.industry_douyin_hotspot_rank.compass_general_table_value.data[0]);

listMatrix({
    command: 'video-hotspot', argv: GIVEN, mod: hotspot, path: PATH, pageSize: 3, window: null, row: (i) => row(i, { own: i === 1 }), answer, ...tableHolders('industry_douyin_hotspot_rank'),
    expectedHeaders: undefined,
    expectedQuery: (page, size) => ({ page_no: String(page), page_size: String(size), is_asc: 'false', industry_id: INDUSTRY, cate_ids: FIRST, sort_field: 'hot_value', hot_level: '1', rank_type: '1' }),
    expectRows: (rows) => {
        assert.equal(rows.length, 2);
        assert.deepEqual(rows[0], {
            rank: 1, word: '热词1', wordCode: 'HW100000000000001', hotValue: 9013, hotLevel: 'S级', relatedProductCount: 41, relatedVideoCount: 501, selfRelatedProductCount: 0,
            relatedProducts: [
                { productId: '3000000000000000001', name: '测试商品10', status: 0, statusName: 'ONSALE', auditStatus: 3 },
                { productId: '3000000000000000002', name: '测试商品11', status: 1, statusName: 'BLOCKED', auditStatus: 4 },
            ],
            relatedVideos: [
                { videoId: '4000000000000000001', title: '测试视频10', publishTime: '2026-09-21 22:30:00', publishTimestamp: 1790001000, duration: 15.5, status: 1, statusName: 'PUBLIC', isEcom: true, author: { authorId: '710000000000010', name: '测试作者10' } },
                { videoId: '4000000000000000002', title: '测试视频11', publishTime: '2026-09-21 22:30:01', publishTimestamp: 1790001001, duration: 16.5, status: 2, statusName: 'PRIVACY', isEcom: false, author: { authorId: '710000000000011', name: '测试作者11' } },
            ],
            selfRelatedProducts: [],
        });
        assert.equal(rows[1].rank, 2);
        assert.equal(rows[1].hotLevel, 'A级');
        assert.deepEqual(rows[1].selfRelatedProducts.map((p) => p.productId), ['3000000000000000011'], 'the shop\'s own product on the word');
        assert.equal(rows[1].selfRelatedProductCount, 2);
    },
    breakers: {
        'a row without extra.word_code': edit((r) => { delete r.extra.word_code; }),
        'a row without rank': edit((r) => { delete r.cell_info.rank; }),
        'a row without meta_info': edit((r) => { delete r.cell_info.meta_info; }),
        'an empty hot word': edit((r) => { r.cell_info.meta_info = textCell(''); }),
        'meta_info a number cell': edit((r) => { r.cell_info.meta_info = numCell(5); }),
        'hot_value missing': edit((r) => { delete r.cell_info.hot_value; }),
        'hot_value with no number (unit none)': edit((r) => { r.cell_info.hot_value = { cell_type: 1, value: { unit: 6 } }; }),
        'hot_value text': edit((r) => { r.cell_info.hot_value = textCell('9000'); }),
        'hot_level missing': edit((r) => { delete r.cell_info.hot_level; }),
        'hot_level a number cell': edit((r) => { r.cell_info.hot_level = numCell(1); }),
        'a count missing': edit((r) => { delete r.cell_info.related_video_cnt; }),
        'the own count missing': edit((r) => { delete r.cell_info.self_related_product_cnt; }),
        'a count with a fraction': edit((r) => { r.cell_info.related_product_cnt = numCell(4.5); }),
        'a negative count': edit((r) => { r.cell_info.related_product_cnt = numCell(-1); }),
        'a count with no number': edit((r) => { r.cell_info.related_product_cnt = { cell_type: 1, value: { unit: 6 } }; }),
        'related_product_list missing': edit((r) => { delete r.cell_info.related_product_list; }),
        'related_product_list without product_list': edit((r) => { r.cell_info.related_product_list = { cell_type: 70 }; }),
        'product_list an object': edit((r) => { r.cell_info.related_product_list.product_list = {}; }),
        'a product that is null': edit((r) => { r.cell_info.related_product_list.product_list[0] = null; }),
        'a product without id': edit((r) => { delete r.cell_info.related_product_list.product_list[0].product_id; }),
        'a product id above 2^53': edit((r) => { r.cell_info.related_product_list.product_list[0].product_id = 3000000000000000001; }),
        'a product without name': edit((r) => { delete r.cell_info.related_product_list.product_list[0].product_name; }),
        'a product status text': edit((r) => { r.cell_info.related_product_list.product_list[0].product_status = 'on'; }),
        'a product without audit status': edit((r) => { delete r.cell_info.related_product_list.product_list[0].product_audit_status; }),
        'related_video_list missing': edit((r) => { delete r.cell_info.related_video_list; }),
        'related_video_list without video_list': edit((r) => { r.cell_info.related_video_list = { cell_type: 72 }; }),
        'a video that is null': edit((r) => { r.cell_info.related_video_list.video_list[0] = null; }),
        'a video without id': edit((r) => { delete r.cell_info.related_video_list.video_list[0].video_id; }),
        'a video without title': edit((r) => { delete r.cell_info.related_video_list.video_list[0].video_title; }),
        'a video without author': edit((r) => { delete r.cell_info.related_video_list.video_list[0].author; }),
        'an author without id': edit((r) => { delete r.cell_info.related_video_list.video_list[0].author.author_id; }),
        'a video without publish_time': edit((r) => { delete r.cell_info.related_video_list.video_list[0].publish_time; }),
        'a video duration text': edit((r) => { r.cell_info.related_video_list.video_list[0].duration = '15'; }),
        'is_ecom text': edit((r) => { r.cell_info.related_video_list.video_list[0].is_ecom = 'true'; }),
        'self_related_product_list missing': edit((r) => { delete r.cell_info.self_related_product_list; }),
        'self_related_product_list with product_list an object': edit((r) => { r.cell_info.self_related_product_list = { cell_type: 70, product_list: {} }; }),
        'the board\'s update_date missing': (a) => { delete a.data.module_data.industry_douyin_hotspot_rank.compass_general_table_value.extra.update_date; },
        'the board\'s update_date a number': (a) => { a.data.module_data.industry_douyin_hotspot_rank.compass_general_table_value.extra.update_date = 20260929; },
    },
    extraUsage: [['--hot-level', '2'], ['--rank-type', '2'], ['--sort', 'hot_value'], ['--industry-id', 'x'], ['--category-id', '1,2'], ['--category-id', 'a'], ['--category-id', '']],
});

// ---- the default category: the level 1 tree the page reads first ----------------------------------------------------------------------------------------

const tree = (over = {}) => ({
    st: 0, msg: '',
    data: {
        cate_id: FIRST, cate_name: '一级甲', industry_id: INDUSTRY, industry_name: '测试行业',
        cate_list: [{ cate_id: INDUSTRY, cate_name: '测试行业', children: [{ cate_id: FIRST, cate_name: '一级甲' }, { cate_id: '2000000012', cate_name: '一级乙' }] }],
        ...over,
    },
});
const go = (argv, fake) => run(['compass', 'video-hotspot', ...argv], fake, COMMANDS);

test('video-hotspot: without a category the default is read first — cate_list level 1, scene 4, default_cate_to_level 2 — and its industry and FIRST-level category are what the list is asked with', async () => {
    const fake = fakeTransport((req) => (new URL(req.url).pathname === CATE_PATH ? tree() : answer([row(0)], 1)));
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 2);
    assert.equal(new URL(fake.sent[0].url).pathname, CATE_PATH);
    assert.deepEqual(query(fake.sent[0]), { level: '1', scene: '4', default_cate_to_level: '2' });
    assert.deepEqual(query(fake.sent[1]), { page_no: '1', page_size: '3', is_asc: 'false', industry_id: INDUSTRY, cate_ids: FIRST, sort_field: 'hot_value', hot_level: '1', rank_type: '1' });
    assert.deepEqual(r.json().category, { industryId: INDUSTRY, categoryId: FIRST, source: 'default (cate_list scene 4, level 1)', industryName: '测试行业', categoryName: '一级甲' });
    assert.equal(r.json().updatedAt, '2026/09/29 04:30:00');
    assert.equal(r.json().rows.length, 1);
    // the list carries both app headers, and so does the category lookup: all 18 captured cate_list requests carry both
    assert.equal(headerOf(fake.sent[1], 'x-e2e-platform'), 'compass');
    assert.equal(headerOf(fake.sent[1], 'agw-js-conv'), 'str');
    assert.deepEqual(fake.sent[0].headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], 'the lookup carries the same two headers');
});

test('video-hotspot: a category tree that is not the one this was built on is SCHEMA_MISMATCH before any list request — the default is a second-level category, sits under another industry, is missing or occurs twice', async () => {
    const cases = {
        'the default is a second-level category (depth 3)': tree({ cate_list: [{ cate_id: INDUSTRY, children: [{ cate_id: '2000000012', children: [{ cate_id: FIRST }] }] }] }),
        'the default is the industry itself': tree({ cate_id: INDUSTRY }),
        'the default is under another industry': tree({ industry_id: '8' }),
        'the default occurs twice': tree({ cate_list: [{ cate_id: INDUSTRY, children: [{ cate_id: FIRST }, { cate_id: FIRST }] }] }),
        'the default is not in the tree': tree({ cate_id: '2999999999' }),
        'cate_id not numeric': tree({ cate_id: 'abc' }),
        'industry_id missing': tree({ industry_id: undefined }),
        'cate_list missing': tree({ cate_list: undefined }),
        'cate_list an object': tree({ cate_list: {} }),
    };
    for (const [what, a] of Object.entries(cases)) {
        const fake = fakeTransport(() => a);
        const r = await go([], fake);
        assert.equal(r.code, 1, what);
        assert.match(r.err, /SCHEMA_MISMATCH/, what);
        assert.equal(fake.sent.length, 1, `${what}: the list is not asked for without a category`);
        assert.equal(r.out, '', what);
    }
});

test('video-hotspot: the industry and the category are given together or not at all — one of them alone is a usage error before anything is opened', async () => {
    for (const argv of [['--industry-id', INDUSTRY], ['--category-id', FIRST]]) {
        const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
        const r = await go(argv, fake);
        assert.equal(r.code, 2, argv.join(' '));
        assert.equal(fake.sent.length, 0);
        assert.equal(fake.box.made, 0);
    }
});

test('video-hotspot: a category given by hand skips the category read; a refused or login answer in the category read stops the run', async () => {
    const fake = fakeTransport(() => answer([row(0)], 1));
    const r = await go(GIVEN, fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    assert.deepEqual(r.json().category, { industryId: INDUSTRY, categoryId: FIRST, source: 'given' });
    const refused = await go([], fakeTransport(() => ({ st: 100704, msg: '测试：服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704/);
    const login = await go([], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
});

test('video-hotspot: the hot level, the counts and a real 0 are read as themselves — S / A / B levels, a count of 0, a rank 1 row; an own product list that carries products is read like the related one', async () => {
    const a = damaged(answer([row(0), row(1, { own: true }), row(2)], 295), (x) => {
        const cells = x.data.module_data.industry_douyin_hotspot_rank.compass_general_table_value.data[0].cell_info;
        cells.related_video_cnt = numCell(0);
    });
    const r = await go(GIVEN, fakeTransport(() => a));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.json().rows.map((x) => x.hotLevel), ['S级', 'A级', 'B级']);
    assert.equal(r.json().rows[0].relatedVideoCount, 0);
    assert.equal(r.json().total, 295);
    assert.equal(r.json().complete, false, 'one page of 3 of 295');
});

test('video-hotspot: the fixture tells its fields apart', () => {
    const rows = [row(0), row(1), row(2)];
    const nums = rows.flatMap((r) => [r.cell_info.hot_value.value.value, r.cell_info.related_product_cnt.value.value, r.cell_info.related_video_cnt.value.value]);
    assert.equal(new Set(nums).size, nums.length);
    assert.equal(new Set(rows.map((r) => r.extra.word_code)).size, 3);
    assert.deepEqual([...new Set(rows.map((r) => r.cell_info.hot_level.value.value_str))].sort(), ['A级', 'B级', 'S级']);
});

test('video-hotspot: help says what the board is, names the filters that are not offered and what was not verified; it is a read command', () => {
    const h = hotspot.help;
    assert.match(h.split('\n')[0], /^dy compass video-hotspot — .* \(read only\)$/);
    assert.match(h, /first-level category id/);
    assert.match(h, /level 1/);
    assert.match(h, /Market data/);
    assert.match(h, /Not verified/);
    assert.equal(Object.hasOwn(hotspot.options, 'execute'), false);
});

test('video-hotspot: the board\'s request carries no date, and the help and the result say so - the reported window is the clock\'s 近7天 by the shared board runner, not a window the platform was asked for', async () => {
    const h = hotspot.help;
    assert.match(h, /carries no date/);
    assert.match(h, /not sent/);
    assert.match(h, /updatedAt/);
    const fake = fakeTransport((req) => (new URL(req.url).pathname === CATE_PATH ? tree() : answer([row(0)], 1)));
    const r = await go([], fake);
    assert.equal(r.code, 0, r.err);
    for (const req of fake.sent) {
        const keys = [...new URL(req.url).searchParams.keys()];
        assert.ok(!keys.some((k) => /date/.test(k)), `no date key in ${new URL(req.url).pathname}`);
    }
    assert.equal(fake.sent.length, 2, 'no date configuration is read: there is no window to take from one');
});

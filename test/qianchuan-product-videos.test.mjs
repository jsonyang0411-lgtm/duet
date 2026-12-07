import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as productVideos from '../src/commands/qianchuan/product-videos.mjs';
import { PATH, videoRow, videosQuery } from '../src/commands/qianchuan/product-videos.mjs';
import { AAVID, pageFactory, runCommand, seenOf } from './qianchuan-write-helpers.mjs';

// `qianchuan product-videos`（只读）：商品乘方编辑页「添加视频」弹窗的列表请求。应答形状照 2026-12-04 线上见过的键；这里的 id、数字都是编的。
const PRODUCT = '3800000000000000101';
const AWEME = '6600000000000000401';
const row = (over = {}) => ({
    itemId: '7700000000000000501', title: '测试视频', imageUrl: { uri: 'x', urlList: [] }, itemOption: { firstGoodsInner: true }, createTime: '1796000000', authorUid: AWEME,
    duration: 38.5, width: 1080, height: 1920, videoId: 'v0200fake', statistics: { viewCnt: '0', likeCnt: '45', shareCnt: '5', commentCnt: '0' },
    reasonCode: '', lowEfficiency: false, firstPublish: true, similarRisk: false, highQuality: true, aigc: false, poorQuality: false, ownerCopy: false,
    commissionInfo: { commissionStatus: 0, commissionRatio: 10, commissionName: 'x', commissionValid: true }, isDarkWatermark: false, isExtremelySimilar: false,
    videoUrl: { urlList: [] }, auditSuggestions: { ad: [], content: [] }, auditRecords: [], ...over,
});

async function go(argv, answer, { expectMade = 1 } = {}) {
    const factory = pageFactory(({ url }) => (url.pathname === PATH ? answer : { status_code: 999, message: `unexpected ${url.pathname}` }));
    const r = await runCommand(argv, productVideos, 'product-videos', factory);
    assert.equal(factory.made, expectMade);
    assert.equal(factory.closed, factory.made, 'every transport was closed');
    return { ...r, factory, seen: seenOf(factory) };
}

test('help: read only, the page function, what is not done (in-use check, the save)', () => {
    assert.match(productVideos.help.split('\n')[0], /^dy qianchuan product-videos — .+ \(read only\)$/);
    assert.equal(Object.hasOwn(productVideos.options, 'execute'), false);
    assert.match(productVideos.help, /添加自选素材 → 添加视频/);
    assert.match(productVideos.help, /the save request has not been recorded; no write command exists/);
});

test('usage errors come first, nothing is made', async () => {
    for (const [argv, pattern] of [
        [[], /--product is required/],
        [['--product', PRODUCT], /--aweme is required/],
        [['--product', 'abc', '--aweme', AWEME], /not an id|digit/],
        [['--product', PRODUCT, '--aweme', AWEME, '--roi', '1.234'], /at most two decimals/],
    ]) {
        const r = await go(argv, {}, { expectMade: 0 });
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, pattern);
    }
});

test('the page\'s request literally (query in the 2026-12-04 order, the account last) and the projected rows', async () => {
    const r = await go(['--product', PRODUCT, '--aweme', AWEME, '--roi', '7'], { status_code: 0, message: 'success', data: { videoList: [row()], cursor: '0', hasMore: false, isHitWhiteList: true } });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(r.seen, [`GET ${PATH}`]);
    const [sent] = r.factory.sent;
    assert.deepEqual(Object.keys(sent.query), ['productId', 'userId', 'isAwemeSingleVideoAuth', 'orderBy', 'field', 'adlabMode', 'filteredAnalysisTypes', 'originRoi2Goal', 'onlyDualCommissionMaterial', 'pageSize', 'sortType', 'aavid', 'gfversion']);
    assert.equal(sent.query.filteredAnalysisTypes, '3,6,101');
    assert.equal(sent.query.aavid, AAVID);
    const res = r.json();
    assert.equal(res.total, 1);
    assert.equal(res.complete, true);
    assert.deepEqual(res.videos[0], {
        itemId: '7700000000000000501', videoId: 'v0200fake', title: '测试视频', createTime: '1796000000', durationSeconds: 38.5, width: 1080, height: 1920,
        statistics: { views: '0', likes: '45', shares: '5', comments: '0' }, commission: { status: 0, ratio: 10, name: 'x', valid: true },
        flags: { lowEfficiency: false, firstPublish: true, similarRisk: false, highQuality: true, aigc: false, poorQuality: false, ownerCopy: false, isDarkWatermark: false, isExtremelySimilar: false },
        reasonCode: null,
    });
    assert.equal(JSON.stringify(res).includes('urlList'), false, 'no cover or video address in the result');
});

test('an empty list is an answer; hasMore makes it incomplete; 3001 is handed back and marked; another shape is SCHEMA_MISMATCH', async () => {
    const empty = await go(['--product', PRODUCT, '--aweme', AWEME], { status_code: 0, message: 'success', data: { videoList: [], cursor: '0', hasMore: false, isHitWhiteList: true } });
    assert.equal(empty.json().total, 0);
    assert.equal(Object.hasOwn(videosQuery({ product: PRODUCT, aweme: AWEME }), 'originRoi2Goal'), false);
    const more = await go(['--product', PRODUCT, '--aweme', AWEME], { status_code: 0, message: 'success', data: { videoList: [row()], hasMore: true } });
    assert.equal(more.json().complete, false);
    const c3001 = await go(['--product', PRODUCT, '--aweme', AWEME], { status_code: 3001, message: '部分失败', data: { videoList: [], hasMore: false } });
    assert.equal(c3001.code, 0, c3001.err);
    assert.equal(c3001.json().platformCode, 3001);
    const refused = await go(['--product', PRODUCT, '--aweme', AWEME], { status_code: 40001, message: '无权限' });
    assert.match(refused.err, /PLATFORM_ERROR/);
    const bad = await go(['--product', PRODUCT, '--aweme', AWEME], { status_code: 0, message: 'success', data: { list: [] } });
    assert.match(bad.err, /SCHEMA_MISMATCH/);
    assert.throws(() => videoRow({ itemId: 'x' }, 0, 'w'), /itemId is not an id/);
});

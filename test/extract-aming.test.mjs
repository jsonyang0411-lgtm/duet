import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categorize, extract, parseTarget, rwGuess } from '../tools/extract-aming.mjs';

test('targets split into method, host and path; relative 千川 paths live on qianchuan', () => {
    assert.deepEqual(parseTarget('POST /ad/ecom/marketing/api/v1/ad/update', 'dy-ztc'),
        { method: 'POST', host: 'qianchuan.jinritemai.com', path: '/ad/ecom/marketing/api/v1/ad/update', backend: false });
    assert.deepEqual(parseTarget('https://fxg.jinritemai.com/product/tproduct/modifySku', 'dy-doudian'),
        { method: '', host: 'fxg.jinritemai.com', path: '/product/tproduct/modifySku', backend: false });
    assert.equal(parseTarget('BACKEND /index/srule/del', 'dy-ztc').backend, true);
});

test('categories: 阿明 backends, page links, third parties, platform', () => {
    assert.equal(categorize({ host: 'api.amingtool.com', path: '/tikTok/rank-info', backend: false }, '获取抖音商品带货榜单'), 'aming');
    assert.equal(categorize({ host: 'qianchuan.jinritemai.com', path: '/index/srule/save', backend: false }, '保存模板规则'), 'aming');
    assert.equal(categorize({ host: 'detail.tmall.com', path: '/item.htm', backend: false }, '天猫商品详情页链接（生成商品外链 linkUrl）'), 'page-link');
    assert.equal(categorize({ host: 'openapiv2.dataoke.com', path: '/x', backend: false }, '大淘客'), 'third-party');
    assert.equal(categorize({ host: 'fxg.jinritemai.com', path: '/product/tproduct/list', backend: false }, '查询商品列表'), 'platform');
});

test('read/write guesses from the function words', () => {
    assert.equal(rwGuess('全域推广-素材可选模块数据查询(审核/删除/商品/屏蔽信息)'), 'read');
    assert.equal(rwGuess('全域推广-素材批量操作(删除/改标题等 optType 操作)'), 'write');
    assert.equal(rwGuess('营销-拼团活动创建前校验(批量拼团/批量重新生成拼团)'), 'read');
    assert.equal(rwGuess('修改商品SKU(批量改价,提交spec_prices逐SKU新价格)。'), 'write');
    assert.equal(rwGuess('达人广场-报名招商活动推广(写操作)'), 'write');
    assert.equal(rwGuess('商机中心-批量收藏当前页搜索词(自动提交/开启线索)'), 'write');
    assert.equal(rwGuess('罗盘-直播带货商品排行榜(live_product)'), 'read');
});

test('rows are read from the dy-* sections only, entities decoded', () => {
    const md = [
        '## tb-xqy（淘宝选品/竞品，1）',
        '| 接口 | 方法 | query参数 | body参数 | 功能 | 鉴权/备注 |',
        '|---|---|---|---|---|---|',
        '| /x | GET |  |  | 淘宝 | n |',
        '## dy-ztc（千川，1）',
        '| 接口 | 方法 | query参数 | body参数 | 功能 | 鉴权/备注 |',
        '|---|---|---|---|---|---|',
        '| /ad/ecom/marketing/api/v1/promotion/ad/list | POST |  | page, page_size | 广告计划列表(promotion/ad/list) | a &#x27;b&#x27; |',
    ].join('\n');
    const rows = extract(md);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].site, 'qianchuan');
    assert.equal(rows[0].rw, 'read');
    assert.equal(rows[0].note, "a 'b'");
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APP_LABEL, DEFAULT_APPS, ENTRY_DIR, appScripts, asyncChunks, bundleUrlFromIndex, extractEndpoints, guessKind, mergeCatalog, publicBase, renderMarkdown, seenInCapture } from '../tools/extract-bundle.mjs';

// Shapes copied from the ads-cf bundle, with ids and names shortened.
const BUNDLE = [
    '(self.x=self.x||[]).push([["1"],{',
    '28144:function(e,t,a){"use strict";var o=a(64850),n=a(53532);let{get:c,post:u}=o.LV;',
    'function d(e){return u(`${n.YA}/r2/ad/edit`,e)}function s(e){return u(`${n.YA}/r2/ad/create`,e,{transform:!1})}',
    'function g(e){return c(`${n.YA}/authorize/r2/user`,{params:e})}},',
    '37401:function(e,t,a){"use strict";var l=a(64850),o=a(53532);let{del:n,get:r,post:i,put:c}=l.LV;',
    'function u(e){return i(`${o.YA}/shadow/login`,{vSellerId:e})}function s(e){return i("/agent/shadow_login",{vSellerId:e})}',
    'function m(e){return window.open(`/cf/ad/create/${e}`)}},',
    '34643:function(e,t,a){"use strict";var l=a(69072);let{post:o,get:n}=a(64850).LV;',
    'async function r(e){return o(`${l.YA}/campaign/diagnosis/overall`,e)}function q(e){return n(`${l.YA}/task/count?${decodeURIComponent(e)}`)}},',
    '5:function(e,t,a){return n.LV.get(`${r.YA}/advertiser/balance`)}',
    '}]);',
].join('');

test('calls through the client, aliases included, with their methods and the ads base', () => {
    const eps = extractEndpoints(BUNDLE).filter((e) => e.evidence === 'call');
    const got = eps.map((e) => `${e.method} ${e.fullPath}`);
    assert.deepEqual(got, [
        'POST /agent/shadow_login',
        'GET /api/edith/ad/advertiser/balance',
        'GET /api/edith/ad/authorize/r2/user',
        'POST /api/edith/ad/campaign/diagnosis/overall',
        'POST /api/edith/ad/r2/ad/create',
        'POST /api/edith/ad/r2/ad/edit',
        'POST /api/edith/ad/shadow/login',
        'GET /api/edith/ad/task/count',
    ]);
    assert.equal(got.some((g) => g.includes('/cf/ad/create')), false, 'window.open is not an API call');
    assert.deepEqual(eps.find((e) => e.fullPath.endsWith('/r2/ad/create')).modules, ['28144']);
});

test('read/write guesses from path words', () => {
    assert.equal(guessKind('GET', '/x/create'), 'read');
    assert.equal(guessKind('POST', '/r2/ad/create'), 'write?');
    assert.equal(guessKind('POST', '/campaign/update/status'), 'write?');
    assert.equal(guessKind('POST', '/campaign/joint/info'), 'read?');
    assert.equal(guessKind('POST', '/sso/customer_login'), 'write?');
    assert.equal(guessKind('POST', '/campaign/list'), 'read?');
});

test('seen endpoints come from this tool\'s capture output or from raw request lists', () => {
    const a = seenInCapture({ requests: 3, endpoints: [{ method: 'GET', path: '/api/edith/ad/user/info' }] });
    assert.equal(a.has('GET /api/edith/ad/user/info'), true);
    const b = seenInCapture({ requests: [{ method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/ad/r2/suggest?x=1' }] });
    assert.equal(b.has('POST /api/edith/ad/r2/suggest'), true);
});

test('the index bundle URL is found in the entry page', () => {
    assert.equal(bundleUrlFromIndex('<script src="//fe-static.xhscdn.com/formula-static/ads-cf/public/resource/js/index.3c60184a.js"></script>'),
        'https://fe-static.xhscdn.com/formula-static/ads-cf/public/resource/js/index.3c60184a.js');
    assert.equal(bundleUrlFromIndex('<html></html>'), null);
});

test('httpPost helpers are calls; path constants are literals with an unknown method', () => {
    const src = '{12:function(e,t,r){function i(e){return o.u.httpPost("/api/edith/fulfillment/order/detail",e)}'
        + 'let a={PACKAGE_GET_LIST_V3:"/api/edith/fulfillment/order/page",LOGO:"/api/edith/x/logo.png"}}}';
    const eps = extractEndpoints(src);
    assert.deepEqual(eps.map((e) => `${e.method} ${e.fullPath} ${e.evidence}`), [
        'POST /api/edith/fulfillment/order/detail call',
        '? /api/edith/fulfillment/order/page literal',
    ]);
});

test('entry pages and bundler runtimes give the app\'s scripts and async chunks', () => {
    const html = '<script src="https://fe-static.xhscdn.com/formula-static/itemark/public/resource/js/index.4f5af8cb.js"></script>'
        + '<script src="https://fe-static.xhscdn.com/formula-static/itemark/public/resource/js/library-vue.d71d22c2.js"></script>'
        + '<script src="https://fe-static.xhscdn.com/formula-static/other/public/resource/js/index.aaaaaaaa.js"></script>';
    assert.deepEqual(appScripts(html, 'itemark'), ['https://fe-static.xhscdn.com/formula-static/itemark/public/resource/js/index.4f5af8cb.js']);
    assert.deepEqual(asyncChunks('d.u=e=>"resource/js/async/"+e+"."+({617:"0f1aaaa1",890:"6f5a14c6"})[e]+".js"'),
        ['resource/js/async/617.0f1aaaa1.js', 'resource/js/async/890.6f5a14c6.js']);
    assert.deepEqual(asyncChunks('no map here'), []);
});

// ── more apps (2026-09-29): promotionark keeps its chunk table in the entry script with library aliases; 晒单有礼 is a
// classic webpack build under public/js/ ──

test('a chunk table with library aliases (promotionark): own chunks by number, libraries left out', () => {
    const entry = '__webpack_require__.u=e=>"resource/js/async/"+(({6419:"library-lodash",7102:"library-launcher"})[e]||e)+"."+({0:"fd291c02",1014:"a7eb25ce",6419:"2676938c",7102:"976b6897"})[e]+".js"';
    assert.deepEqual(asyncChunks(entry), ['resource/js/async/0.fd291c02.js', 'resource/js/async/1014.a7eb25ce.js']);
});

test('a classic webpack chunk table (晒单有礼): "js/"+name+"."+hash+".chunk.js", with the one aliased name', () => {
    const runtime = 'a.u=function(e){return"js/"+(478===e?"ark-coverBeerStyle":e)+"."+{155:"4b56ae1",478:"71c122d",644:"8d7e133"}[e]+".chunk.js"},a.miniCssF=function(e){return"css/"+e}';
    assert.deepEqual(asyncChunks(runtime), ['js/155.4b56ae1.chunk.js', 'js/ark-coverBeerStyle.71c122d.chunk.js', 'js/644.8d7e133.chunk.js']);
    assert.deepEqual(asyncChunks('a.u=function(e){return"js/"+e+"."+{1:"abc1234"}[e]+".chunk.js"}'), ['js/1.abc1234.chunk.js']);
});

test('both script layouts are found in an entry page, vendor and library files are not', () => {
    const html = [
        '<script src="//fe-static.xhscdn.com/formula-static/ark-app-promotion/public/js/runtime-main.10b16a3.js"></script>',
        '<script src="//fe-static.xhscdn.com/formula-static/ark-app-promotion/public/js/vendor-main.0a1ce8c.js"></script>',
        '<script src="//fe-static.xhscdn.com/formula-static/ark-app-promotion/public/js/main.258fe10.js"></script>',
        '<script src="//fe-static.xhscdn.com/formula-static/promotionark/public/resource/js/index.3ceabef2.js"></script>',
        '<script src="//fe-static.xhscdn.com/formula-static/promotionark/public/resource/js/library-vue.2ac82c43.js"></script>',
    ].join('');
    assert.deepEqual(appScripts(html, 'ark-app-promotion'), [
        'https://fe-static.xhscdn.com/formula-static/ark-app-promotion/public/js/runtime-main.10b16a3.js',
        'https://fe-static.xhscdn.com/formula-static/ark-app-promotion/public/js/main.258fe10.js']);
    assert.deepEqual(appScripts(html, 'promotionark'), ['https://fe-static.xhscdn.com/formula-static/promotionark/public/resource/js/index.3ceabef2.js']);
    assert.equal(publicBase('https://fe-static.xhscdn.com/formula-static/ark-app-promotion/public/js/main.258fe10.js'), 'https://fe-static.xhscdn.com/formula-static/ark-app-promotion/public/');
    assert.equal(publicBase('https://example.com/x.js'), null);
});

test('the markdown says when chunks named in a table were not hosted (they are recorded, not silently dropped)', async () => {
    const { renderMarkdown } = await import('../tools/extract-bundle.mjs');
    const md = renderMarkdown({ extractedAt: '2026-09-29T00:00:00Z', apps: [{ app: 'fulfillmentorderark', files: 10, endpoints: 1, missingChunks: 2 }, { app: 'itemark', files: 5, endpoints: 0 }], endpoints: [{ app: 'fulfillmentorderark', method: 'GET', fullPath: '/api/x', base: '', evidence: 'call', kind: 'read', seenLive: false }] });
    assert.match(md, /10 个文件（另有 2 个分块在分块表里但 404）/);
    assert.match(md, /\| 5 个文件 \|/);
});

// ── merging one new app into an existing catalog (2026-09-29): the other apps keep what they had ──

test('mergeCatalog replaces only the named apps: the others keep their endpoints, their seenLive marks and their own date', () => {
    const ep = (app, path, seenLive = false) => ({ app, method: 'GET', fullPath: path, base: '', evidence: 'call', kind: 'read', seenLive });
    const existing = {
        extractedAt: '2026-09-28T00:00:00Z', adsBase: '/api/edith/ad',
        apps: [{ app: 'itemark', files: 5, endpoints: 2 }, { app: 'fulfillmentorderark', files: 3, endpoints: 1, extractedAt: '2026-09-27T00:00:00Z' }],
        endpoints: [ep('itemark', '/api/a', true), ep('itemark', '/api/b'), ep('fulfillmentorderark', '/api/o', true)],
    };
    const fresh = { extractedAt: '2026-09-29T10:00:00Z', adsBase: '/api/edith/ad', apps: [{ app: 'fulfillmentlogisticsark', files: 4, endpoints: 1 }], endpoints: [ep('fulfillmentlogisticsark', '/api/w', true)] };
    const merged = mergeCatalog(existing, fresh);
    assert.deepEqual(merged.apps.map((a) => a.app), ['itemark', 'fulfillmentorderark', 'fulfillmentlogisticsark']);
    assert.equal(merged.apps[0].extractedAt, undefined, 'an app that was not extracted again keeps no new date');
    assert.equal(merged.apps[1].extractedAt, '2026-09-27T00:00:00Z');
    assert.equal(merged.apps[2].extractedAt, '2026-09-29T10:00:00Z', 'a fresh row says when it was extracted');
    assert.deepEqual(merged.endpoints.map((e) => [e.app, e.fullPath, e.seenLive]), [['itemark', '/api/a', true], ['itemark', '/api/b', false], ['fulfillmentorderark', '/api/o', true], ['fulfillmentlogisticsark', '/api/w', true]]);
    assert.equal(merged.extractedAt, '2026-09-29T10:00:00Z');
    // replacing an app that is already there drops its old endpoints, and only its
    const again = mergeCatalog(merged, { ...fresh, extractedAt: '2026-09-30T00:00:00Z', endpoints: [ep('fulfillmentlogisticsark', '/api/w2')] });
    assert.deepEqual(again.endpoints.filter((e) => e.app === 'fulfillmentlogisticsark').map((e) => e.fullPath), ['/api/w2']);
    assert.equal(again.endpoints.filter((e) => e.app === 'itemark').length, 2);
    assert.equal(again.apps.filter((a) => a.app === 'fulfillmentlogisticsark').length, 1);
    // the input is not changed
    assert.equal(existing.apps.length, 2);
    assert.match(renderMarkdown(merged), /fulfillmentlogisticsark/);
});

test('the warehouse frontend is catalogued by default and labelled', () => {
    assert.ok(DEFAULT_APPS.includes('fulfillmentlogisticsark'));
    assert.equal(APP_LABEL.fulfillmentlogisticsark, '仓库管理/仓库优先级');
});

test('the merchant-ticket frontend: its entry page is in one directory and its scripts in another (ENTRY_DIR), every default app has a label, the catalog names it', () => {
    assert.equal(ENTRY_DIR['app-merchant-ticket'], 'ark-app-merchant-ticket');
    assert.ok(DEFAULT_APPS.includes('app-merchant-ticket'));
    assert.equal(APP_LABEL['app-merchant-ticket'], '投诉纠纷（客服工单）');
    for (const app of DEFAULT_APPS) assert.ok(APP_LABEL[app], `${app} has a label`);
    // the entry page (served from ark-app-merchant-ticket) points at scripts of app-merchant-ticket: the scripts are picked by the SCRIPTS' directory
    const html = [
        '<script src="//fe-static.xhscdn.com/formula-static/app-merchant-ticket/public/resource/js/bundler-runtime.3e9f4d4b.js"></script>',
        '<script src="//fe-static.xhscdn.com/formula-static/app-merchant-ticket/public/resource/js/library-vue.87ac0b04.js"></script>',
        '<script src="//fe-static.xhscdn.com/formula-static/app-merchant-ticket/public/resource/js/index.01ac0c53.js"></script>',
    ].join('');
    assert.deepEqual(appScripts(html, 'app-merchant-ticket'), [
        'https://fe-static.xhscdn.com/formula-static/app-merchant-ticket/public/resource/js/bundler-runtime.3e9f4d4b.js',
        'https://fe-static.xhscdn.com/formula-static/app-merchant-ticket/public/resource/js/index.01ac0c53.js']);
    assert.deepEqual(appScripts(html, 'ark-app-merchant-ticket'), [], 'asking by the entry directory finds no scripts — which is why the alias exists');
});

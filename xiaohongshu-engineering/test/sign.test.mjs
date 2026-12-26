import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    decodeXsCommon, encodeXs, launcherCrc, needsAuthorization, platformCode, platformFromUserAgent,
    signHeaders, signedBodyText, signedPath, xsCommon, xsSignature,
} from '../src/sign.mjs';

// Captured live on the 新客试投 page, 2026-09-28 (docs/VALIDATION.md §二). Paths and bodies carry no account
// data; X-s is a hash of timestamp + salt + path + body.
const CAPTURED = [
    { path: '/api/edith/ad/task/list', body: '{"taskPlatforms":[21,22,23,24,25,26],"showSite":1}', t: '1790580560501', xs: 'sj1l0gcWOYZv1BZkOi1Gsl1l1BcLOY1pZ2FL1B9bslT3' },
    { path: '/api/edith/ad/r2/suggest', body: '{"liveUserId":"","spuIds":[],"marketingTarget":3,"optimizeTarget":83}', t: '1790580560505', xs: 'sisKZBAiOiwvsB9LOYdJZ6qJOg1COlkUsg9WOYsK1B93' },
    { path: '/api/edith/ad/advertiser/balance', body: '', t: '1790580560528', xs: '1laJOj1L0jMG1lZB1iZU0jTb1g1Cs21+0YOBO2Zvsls3' },
    { path: '/api/edith/ad/task/wecome?taskPlatforms=[12,13,14,15,16,17,18,19,20,27,28,29]', body: '', t: '1790580560530', xs: 'ZB1W0jFLO2TCsi5lZ2Tl1i1b0jk6Og1lsiZJ1Bcp1l93' },
];

test('X-s reproduces captured headers byte for byte', () => {
    for (const c of CAPTURED) {
        assert.equal(xsSignature({ t: c.t, path: c.path, bodyText: c.body }), c.xs, c.path);
    }
});

// The launcher's own encoder, copied verbatim (library-launcher.*.js), as an independent reference.
function launcherEncode(e) {
    const h = 'A4NjFqYu5wPHsO0XTdDgMa2r1ZQocVte9UJBvk6/7=yRnhISGKblCWi+LpfE8xzm3';
    const d = (s) => { s = s.replace(/\r\n/g, '\n'); let t = ''; for (let n = 0; n < s.length; n++) { const r = s.charCodeAt(n); r < 128 ? t += String.fromCharCode(r) : (r > 127 && r < 2048 ? t += String.fromCharCode(r >> 6 | 192) : (t += String.fromCharCode(r >> 12 | 224), t += String.fromCharCode(r >> 6 & 63 | 128)), t += String.fromCharCode(63 & r | 128)); } return t; };
    let t, n, r, i, o, a, s, l = '', u = 0;
    for (e = d(e); u < e.length;) { t = e.charCodeAt(u++); n = e.charCodeAt(u++); r = e.charCodeAt(u++); i = t >> 2; o = (3 & t) << 4 | n >> 4; a = (15 & n) << 2 | r >> 6; s = 63 & r; isNaN(n) ? a = s = 64 : isNaN(r) && (s = 64); l = l + h.charAt(i) + h.charAt(o) + h.charAt(a) + h.charAt(s); }
    return l;
}

test('the X-s encoder matches the launcher encoder for every padding case', () => {
    for (const s of ['', 'a', 'ab', 'abc', 'abcd', '0123456789abcdef0123456789abcdef', '中文 mixed ✓']) {
        assert.equal(encodeXs(s), launcherEncode(s), JSON.stringify(s));
    }
});

// The launcher's CRC, copied verbatim, as an independent reference.
const launcherP = (function () { const i = []; for (let t, n, r = 256; r--; i[r] = t >>> 0) for (n = 8, t = r; n--;) t = 1 & t ? t >>> 1 ^ 0xedb88320 : t >>> 1; return function (e) { let n = -1; for (let t = 0; t < e.length; ++t) n = i[255 & n ^ e.charCodeAt(t)] ^ n >>> 8; return -1 ^ n ^ 0xedb88320; }; }());

test('the checksum matches the launcher CRC variant, including for "null"', () => {
    for (const s of ['', 'null', 'synthetic-fingerprint-'.repeat(8)]) {
        assert.equal(launcherCrc(s), launcherP(s), s.slice(0, 20));
    }
});

test('X-S-Common round-trips and keeps the launcher key order', () => {
    const v = xsCommon({ platform: 'Mac OS', a1: 'synthetic-a1', b1: 'synthetic-b1', b1b1: '1', signCount: 2 });
    const j = decodeXsCommon(v);
    assert.deepEqual(Object.keys(j), ['s0', 's1', 'x0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9', 'x10', 'x11']);
    assert.equal(j.s0, 3);
    assert.equal(j.x1, '4.1.4');
    assert.equal(j.x3, 'ads-cf');
    assert.equal(j.x5, 'synthetic-a1');
    assert.equal(j.x9, launcherP('synthetic-b1'));
    assert.equal(j.x10, 2);
    assert.equal(j.x11, 'lite');
});

test('X-S-Common without a1 drops x5, and a missing b1 is null with the checksum of "null"', () => {
    const j = decodeXsCommon(xsCommon({ platform: 'Windows' }));
    assert.equal('x5' in j, false);
    assert.equal(j.x8, null);
    assert.equal(j.x9, launcherP('null'));
    assert.equal(j.x0, '1');
    assert.equal(j.s0, 5, 'the launcher has no Windows case: it lands on other');
});

test('platform names and codes follow the launcher', () => {
    assert.equal(platformFromUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)'), 'Mac OS');
    assert.equal(platformFromUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'Windows');
    assert.equal(platformCode('Mac OS'), 3);
    assert.equal(platformCode('Linux'), 4);
    assert.equal(platformCode('PC'), 5);
});

test('only object and array JSON bodies are signed', () => {
    assert.equal(signedBodyText('{"a":1}', 'json'), '{"a":1}');
    assert.equal(signedBodyText('[1]', 'json'), '[1]');
    assert.equal(signedBodyText('3', 'json'), '');
    assert.equal(signedBodyText('a=1', 'form'), '');
    assert.equal(signedBodyText(null, null), '');
});

test('the signed path is path + query without the origin', () => {
    assert.equal(signedPath('https://ark.xiaohongshu.com/api/edith/ad/x?a=1&b=2'), '/api/edith/ad/x?a=1&b=2');
    assert.equal(signedPath('https://ark.xiaohongshu.com/api/edith/ad/x'), '/api/edith/ad/x');
});

test('Authorization goes only to /api/edith/* and /edith/*', () => {
    assert.equal(needsAuthorization('/api/edith/ad/user/info'), true);
    assert.equal(needsAuthorization('/edith/api/seller/x'), true);
    assert.equal(needsAuthorization('/api/gongming/query_industry_qualification'), false);
    const req = { method: 'GET', url: 'https://ark.xiaohongshu.com/api/edith/ad/advertiser/balance', body: null, bodyType: null };
    const ctx = { platform: 'Mac OS', a1: 'x', b1: 'y', accessToken: 'AT-synthetic', signCount: 0 };
    const h = Object.fromEntries(signHeaders(req, ctx, { now: 1790580560528 }));
    assert.equal(h['X-t'], '1790580560528');
    assert.equal(h['X-s'], '1laJOj1L0jMG1lZB1iZU0jTb1g1Cs21+0YOBO2Zvsls3');
    assert.equal(h.Authorization, 'AT-synthetic');
    assert.match(h['x-b3-traceid'], /^[0-9a-f]{16}$/);
    assert.match(h['x-xray-traceid'], /^[0-9a-f]{32}$/);
    const other = Object.fromEntries(signHeaders({ ...req, url: 'https://ark.xiaohongshu.com/api/gongming/x' }, ctx));
    assert.equal(other.Authorization, undefined);
    const noToken = Object.fromEntries(signHeaders(req, { ...ctx, accessToken: null }));
    assert.equal(noToken.Authorization, undefined);
});

// ── per-app profiles ──

import { SIGN_PROFILES, decodeXys, getProfile, profileForPath, xysInputs, xysSignature } from '../src/sign.mjs';

test('each app signs X-S-Common with its own constants; 4.4.x adds x12', () => {
    const order = decodeXsCommon(xsCommon({ profile: SIGN_PROFILES.fulfillmentorderark, platform: 'Mac OS', a1: 'a', b1: 'b' }));
    assert.equal(order.x3, 'fulfillmentorderark');
    assert.equal(order.x1, '4.1.5-2');
    assert.equal('x12' in order, false);
    const item = decodeXsCommon(xsCommon({ profile: SIGN_PROFILES.itemark, platform: 'Mac OS', a1: 'a', b1: 'b', dsllt: '1790584843974' }));
    assert.equal(item.x11, 'normal');
    assert.equal(item.x12, '1790584843974;undefined', 'the page has no window._dsl: the launcher writes "undefined"');
    assert.deepEqual(Object.keys(item).slice(-2), ['x11', 'x12']);
});

test("an XYS X-s is built from the page's x3 and md5 of path + body", () => {
    const req = { url: 'https://ark.xiaohongshu.com/api/edith/product/search_item_v2', body: '{"page_no":1}', bodyType: 'json' };
    const inputs = xysInputs(req);
    assert.equal(inputs.a, '/api/edith/product/search_item_v2{"page_no":1}');
    assert.equal(inputs.bodyTypeof, 'object');
    const xs = xysSignature({ profile: SIGN_PROFILES.itemark, inputs, x3: 'page-vm-output', platform: 'Mac OS' });
    assert.match(xs, /^XYS_/);
    assert.deepEqual(decodeXys(xs), { x0: '4.4.4', x1: 'itemark', x2: 'Mac OS', x3: 'page-vm-output', x4: 'object', x5: inputs.b });
    assert.equal(xysInputs({ url: 'https://ark.xiaohongshu.com/x?a=1', body: null }).bodyTypeof, '');
    assert.throws(() => xysSignature({ profile: SIGN_PROFILES.itemark, inputs, x3: '' }), /mnsv2/);
    // launcher 4.3.1 (biz-finance: 保证金, 结算账单) builds the same x3 from the same inputs and leaves x5 out of the payload
    assert.deepEqual(decodeXys(xysSignature({ profile: SIGN_PROFILES['biz-finance'], inputs, x3: 'page-vm-output', platform: 'Mac OS' })), { x0: '4.3.1', x1: 'biz-finance', x2: 'Mac OS', x3: 'page-vm-output', x4: 'object' });
});

test('signHeaders uses the profile: XYS needs x3, md5 does not', () => {
    const req = { method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/product/seller_item_count', body: '{}', bodyType: 'json' };
    const ctx = { platform: 'Mac OS', a1: 'a', b1: 'b', accessToken: 'AT-x', xsecplatform: 'Mac OS' };
    const h = Object.fromEntries(signHeaders(req, ctx, { profile: SIGN_PROFILES.itemark, x3: 'vm' }));
    assert.match(h['X-s'], /^XYS_/);
    assert.equal(decodeXsCommon(h['X-S-Common']).x3, 'itemark');
    assert.throws(() => signHeaders(req, ctx, { profile: SIGN_PROFILES.itemark }), /x3/);
    assert.equal(Object.fromEntries(signHeaders(req, ctx, { profile: SIGN_PROFILES.datacenterark }))['X-s'].startsWith('XYS_'), false);
});

test('a path picks the app that was seen signing it; unknown paths fall back and say so', () => {
    assert.deepEqual(profileForPath('/api/edith/product/search_item_v2'), { appId: 'itemark', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/fulfillment/order/page'), { appId: 'fulfillmentorderark', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/butterfly/data'), { appId: 'datacenterark', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/somewhere/else'), { appId: 'ads-cf', guessed: true });
    assert.throws(() => getProfile('nope'), /no signing profile/);
});

test('the stock pages\' two service-less edith paths and the warehouse pages\' logistics prefix pick their own app (unlisted they would fall to 乘风)', () => {
    assert.deepEqual(profileForPath('/api/edith/low_inventory_alarm'), { appId: 'itemark', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/query_inventory_log'), { appId: 'itemark', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/inventory/gray_config'), { appId: 'itemark', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/logistics/warehouse/seller_warehouse/list'), { appId: 'fulfillmentlogisticsark', guessed: false });
    assert.deepEqual(profileForPath('/api/edith/logistics/warehouse/warehouse_priority/list'), { appId: 'fulfillmentlogisticsark', guessed: false });
});

test('the warehouse pages are their own app: the order app\'s md5 signing with its own X-S-Common constants', () => {
    const w = SIGN_PROFILES.fulfillmentlogisticsark;
    assert.deepEqual([w.format, w.signVersion, w.appVersion, w.mode], ['md5', '4.1.5-2', '3.1.7', 'lite']);
    const c = decodeXsCommon(xsCommon({ profile: w, platform: 'Mac OS', a1: 'a', b1: 'b' }));
    assert.deepEqual([c.x1, c.x3, c.x4, c.x11], ['4.1.5-2', 'fulfillmentlogisticsark', '3.1.7', 'lite']);
    assert.equal('x12' in c, false, 'md5 apps have no x12');
    assert.deepEqual(Object.keys(c), ['s0', 's1', 'x0', 'x1', 'x2', 'x3', 'x4', 'x5', 'x6', 'x7', 'x8', 'x9', 'x10', 'x11'], 's0 … x11: the key set the page sent');
    const order = SIGN_PROFILES.fulfillmentorderark;
    assert.notEqual(w.appId, order.appId);
    assert.notEqual(w.appVersion, order.appVersion);
    assert.equal(w.signVersion, order.signVersion, 'same launcher version, different app');
    const h = Object.fromEntries(signHeaders({ method: 'GET', url: 'https://ark.xiaohongshu.com/api/edith/logistics/warehouse/seller_warehouse/list?page_size=10&page_no=1', body: null, bodyType: 'json' }, { platform: 'Mac OS', a1: 'a', b1: 'b', accessToken: 'AT-x' }, { profile: w }));
    assert.ok(h['X-s'] && h['X-t'] && h['X-S-Common'] && h.Authorization, 'md5, X-S-Common and Authorization, like the page');
});

test('marketing profiles: activityark signs md5 with X-S-Common; promotionark signs md5 without one', () => {
    const req = { method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/campaign/activity', body: '{}', bodyType: 'json' };
    const ctx = { platform: 'Mac OS', a1: 'x', b1: 'y', accessToken: 'AT-x' };
    const act = Object.fromEntries(signHeaders(req, ctx, { profile: getProfile('activityark') }));
    assert.match(act['X-s'], /.{40,}/);
    const actC = decodeXsCommon(act['X-S-Common']);
    assert.equal(actC.x3, 'activityark');
    assert.equal(actC.x11, 'lite');
    const coupon = Object.fromEntries(signHeaders({ ...req, url: 'https://ark.xiaohongshu.com/api/edith/coupon/templates/v2', method: 'GET', body: null }, ctx, { profile: getProfile('promotionark') }));
    assert.ok(coupon['X-s'] && coupon['X-t'] && coupon.Authorization, 'promotionark signs X-s, X-t and Authorization like its native requests');
    assert.equal('X-S-Common' in coupon, false, 'and sends no X-S-Common: its business requests never carry one');
});

test('X-S-Common omits x11 when a profile has no mode (launcher 2.2.0)', () => {
    const j = decodeXsCommon(xsCommon({ profile: getProfile('activityark'), platform: 'Mac OS', a1: 'x', b1: 'y' }));
    assert.equal('x11' in j, true);
    // promotionark has mode null too but sends no X-S-Common at all (common:false); the mode-null omission is exercised via a synthetic md5 profile.
    const noMode = { appId: 'x', format: 'md5', signVersion: '2.2.0', appVersion: '1', mode: null };
    assert.equal('x11' in decodeXsCommon(xsCommon({ profile: noMode, platform: 'Mac OS', a1: 'x', b1: 'y' })), false);
});

test('path profiles route marketing paths to their apps', () => {
    assert.equal(profileForPath('/api/edith/campaign/activity').appId, 'activityark');
    assert.equal(profileForPath('/api/edith/coupon/templates/v2').appId, 'promotionark');
});

// Native promotionark business requests captured 2026-09-29 (pricing risk, marketing data, mixed-coupon pages): X-t, path,
// body and the X-s the page sent. Nothing account-specific in them (dates, page numbers, a tool key).
const PROMOTIONARK_NATIVE = [
    { method: 'GET', path: '/api/edith/pricing/low/pricing/count', body: null, t: '1790645509309', xs: 'Z6sG1iZJ16TiOBcGs25Ls2MCOiwUO6qJZYMisiaB1BT3' },
    { method: 'GET', path: '/api/edith/pricing/risk/list/v2?riskScene=1&pageNo=1&pageSize=10&keywordType=1&remindType=1', body: null, t: '1790645509311', xs: '1B9L1lFp02s+0jO6Zg1i0Y5WsjVkOBVBOiTbOBUJZY13' },
    { method: 'POST', path: '/api/edith/mkt/marketing_act_detail', body: '{"date_range":"2026-08-30|2026-09-29","activity_type":"","activity_keyword":"","page_idx":1,"page_size":10}', t: '1790645554811', xs: 'ZjFCO2O6OjvKOjaBOB5WOY5bZgT+1BMGOl1i0jcGO2F3' },
    { method: 'GET', path: '/api/edith/mkt/marketing_tool_data?date_range=2026-08-29%7C2026-09-28&tool_key=talent_distribution_coupon', body: null, t: '1790645555401', xs: 'OBMi12aJOjvGsjO6OBdB12qvslvK16T+OYTCOgOk0jA3' },
    { method: 'POST', path: '/api/edith/campaign/data_analyze/get_mix_coupon_activity_list', body: '{}', t: '1790645576407', xs: 'OlUJOjMpO65bZj9b02FCZ6MLslAKOYMlsYd60YwkOBs3' },
];

test('promotionark: X-s of native business requests is reproduced (known answers from a 19/19 capture)', () => {
    for (const v of PROMOTIONARK_NATIVE) {
        const req = { method: v.method, url: `https://ark.xiaohongshu.com${v.path}`, body: v.body, bodyType: v.body === null ? null : 'json' };
        const h = Object.fromEntries(signHeaders(req, { platform: 'Mac OS', a1: 'x', accessToken: 'AT-x' }, { profile: getProfile('promotionark'), now: Number(v.t) }));
        assert.equal(h['X-s'], v.xs, `${v.method} ${v.path}`);
        assert.equal(h['X-t'], v.t);
    }
});

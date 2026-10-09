import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FORM_CONTENT_TYPE, formPost, idText, pageFormEncode } from '../src/commands/fxg/write-common.mjs';
import { SITES } from '../src/sites.mjs';

// write-common.mjs: the form encoding of the 抖店 pages (the request class runs a `dataType: "formData"` body through its own encoder, ffa-order main.e778811b.js module 96515 and its ffa-goods twin)
// and the form POST built from it. The expected strings below are written out by hand from that encoder's rules (a number / string / boolean appended as its text, an array's elements under
// `key[]`, an object's fields under `key[field]`, null / undefined / a function appended as nothing, `encodeURIComponent` on both sides). The page's own compiled encoder was also run against
// pageFormEncode on 2012 inputs once, in a scratch script that is NOT in the repo: that run cannot be repeated from here, so only the hand-written cases below are pinned. Every value here is made up.

test('pageFormEncode: numbers, strings and booleans are appended as their text, in key order, each side through encodeURIComponent', () => {
    assert.equal(pageFormEncode({ a: 1, b: 'x', c: true, d: false, e: 0, f: -5, g: 1.5, h: '' }), 'a=1&b=x&c=true&d=false&e=0&f=-5&g=1.5&h=');
    assert.equal(pageFormEncode({ 'k y': 'a b', '测试': '数据' }), `${encodeURIComponent('k y')}=${encodeURIComponent('a b')}&${encodeURIComponent('测试')}=${encodeURIComponent('数据')}`);
    assert.equal(pageFormEncode({ s: '&=+% #?/' }), 's=%26%3D%2B%25%20%23%3F%2F');
    assert.equal(pageFormEncode({ e: '😀' }), 'e=%F0%9F%98%80');
    assert.equal(pageFormEncode({ order_id: '6100000000000001,6100000000000002' }), 'order_id=6100000000000001%2C6100000000000002', 'a comma is encoded');
});

test('pageFormEncode: an array writes every element under key[], an object every field under key[field], nested as deep as it goes', () => {
    assert.equal(pageFormEncode({ ids: [1, 2, 3] }), `${encodeURIComponent('ids[]')}=1&${encodeURIComponent('ids[]')}=2&${encodeURIComponent('ids[]')}=3`);
    assert.equal(pageFormEncode({ o: { a: 1, b: 'x' } }), `${encodeURIComponent('o[a]')}=1&${encodeURIComponent('o[b]')}=x`);
    assert.equal(pageFormEncode({ n: { a: { b: [1, { c: 2 }] } } }), `${encodeURIComponent('n[a][b][]')}=1&${encodeURIComponent('n[a][b][][c]')}=2`);
    assert.equal(pageFormEncode({ a: [[1, 2], [3]] }), `${encodeURIComponent('a[][]')}=1&${encodeURIComponent('a[][]')}=2&${encodeURIComponent('a[][]')}=3`);
});

test('pageFormEncode: null, undefined and functions append nothing; an empty array or object appends nothing; a value that is not an object at the top appends nothing', () => {
    assert.equal(pageFormEncode({ a: null, b: undefined, c: () => 1, d: [], e: {}, f: [null, undefined], g: 1 }), 'g=1');
    for (const top of [null, undefined, 5, 'text', true, [], [1, 2], () => 1]) assert.equal(pageFormEncode(top), '', String(top));
    assert.equal(pageFormEncode({}), '');
});

test('formPost: a POST whose body is the encoded string, with the form content type the page\'s axios sends for a string body, the query as given, and bodyType form', () => {
    const request = formPost({
        site: SITES.fxg, path: '/order/alarm/hotsellproductsetting', query: { appid: '1', _bid: 'ffa_order', aid: '4272' },
        fields: { product_id: '2000000000000000201', alarm_count: 1500, appid: 1, _bid: 'ffa_order', aid: 4272 },
    });
    assert.equal(request.method, 'POST');
    assert.equal(request.url, 'https://fxg.jinritemai.com/order/alarm/hotsellproductsetting?appid=1&_bid=ffa_order&aid=4272');
    assert.deepEqual(request.headers, [['Content-Type', FORM_CONTENT_TYPE]]);
    assert.equal(FORM_CONTENT_TYPE, 'application/x-www-form-urlencoded');
    assert.equal(request.body, 'product_id=2000000000000000201&alarm_count=1500&appid=1&_bid=ffa_order&aid=4272');
    assert.equal(request.bodyType, 'form');
    // the string is used as it is (buildRequest does not encode a ready string again) and no charset is added to the content type
    const tricky = formPost({ site: SITES.fxg, path: '/x/y', query: {}, fields: { t: '测 & 试' } });
    assert.equal(tricky.body, `t=${encodeURIComponent('测 & 试')}`);
    assert.equal(tricky.headers[0][1], 'application/x-www-form-urlencoded');
});

test('idText: a non-empty string as it is, a safe integer as its digits, anything else (precision may have been lost) null', () => {
    assert.equal(idText('5100000000000001'), '5100000000000001');
    assert.equal(idText(5100000000000001), '5100000000000001');
    assert.equal(idText(0), '0');
    for (const bad of ['', null, undefined, 1.5, 9007199254740993, Number.NaN, {}, [], true]) assert.equal(idText(bad), null, String(bad));
});

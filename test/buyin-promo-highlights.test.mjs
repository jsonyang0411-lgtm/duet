import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as highlightsCmd from '../src/commands/buyin/promotion-highlights.mjs';
import { LINK_PART, TEXT_LIMIT } from '../src/commands/buyin/promotion-highlights.mjs';
import { highlightsRequest, parseAnswer, qsStringify, stateOf } from '../src/commands/buyin/promotion-write-common.mjs';
import { SITES } from '../src/sites.mjs';
import { SHOP, held, item, makePlatform, pid, promo, rawAnswer, row, run } from './buyin-write-harness.mjs';

// `buyin promotion-highlights` (the 编辑商品亮点 modal of the 推广管理 table, BY-04.22): the page's save of a product's selling-point text and Douyin video link — a form-encoded POST
// (`qs.stringify` of { promotion_id, product_highlights, media_product_highlights }) — read back through the 已推广商品 table's text_high_light / video_high_light columns (captured as
// an empty text on every row). Driven through the real dispatch and the REAL page transport over a fake debugging connection; nothing reaches a network. Evidence grade B.

const go = (argv, platform, opts) => run('promotion-highlights', highlightsCmd, argv, platform, opts);
const closed = (r, made = 1) => { assert.equal(r.made, made, 'transports made'); assert.equal(r.closed, made, 'transports closed'); return r; };
const usage = (r) => { assert.equal(r.code, 2, r.err); assert.equal(r.made, 0, 'a usage error makes no transport'); assert.deepEqual(r.platform.log, [], 'and sends nothing'); return r; };
const tmpFile = (obj) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-hl-')), 'agreement.json'); fs.writeFileSync(f, typeof obj === 'string' ? obj : JSON.stringify(obj)); return f; };
const LIST = 'GET /pc/api/promotion/getDeliveredProductList';
const WRITE = 'POST /api/promotion/productHighlights';
const pair = (text, video) => JSON.stringify({ text, video });
const LINK = 'https://v.douyin.com/madeUp1/';
const hl = (n, text, video) => row(n, { text_high_light: text, video_high_light: video });
const now = (platform, n) => { const r = held(platform, pid(n)); return [r.text_high_light, r.video_high_light]; };
const posts = (platform) => platform.log.filter((l) => l === WRITE);

// ---------------------------------------------------------------------------------------------------------------------
// The body: qs.stringify as the page's axios helper applies it

test('qsStringify: pairs in the object\'s order, undefined skipped, null as "key=", every UTF-8 byte percent-encoded except A-Z a-z 0-9 - . _ ~ (qs\'s RFC 3986 format), upper-case hex', () => {
    assert.equal(qsStringify({ a: '1', b: '2', c: '3' }), 'a=1&b=2&c=3');
    assert.equal(qsStringify({ c: '3', a: '1' }), 'c=3&a=1', 'no sorting');
    assert.equal(qsStringify({ a: 'x', b: undefined, c: null, d: '' }), 'a=x&c=&d=');
    assert.equal(qsStringify({ t: 'a b+c&d=e%f' }), 't=a%20b%2Bc%26d%3De%25f', 'a space is %20 (RFC 3986), never +');
    assert.equal(qsStringify({ t: "!'()*" }), 't=%21%27%28%29%2A', 'the characters encodeURIComponent leaves are encoded too');
    assert.equal(qsStringify({ t: 'A-Za-z0-9-._~' }), 't=A-Za-z0-9-._~');
    assert.equal(qsStringify({ t: '好评' }), 't=%E5%A5%BD%E8%AF%84');
    assert.equal(qsStringify({ t: '😀' }), 't=%F0%9F%98%80', 'a surrogate pair is one 4-byte character');
    assert.equal(qsStringify({ t: 'line\nbreak\ttab' }), 't=line%0Abreak%09tab');
    assert.equal(qsStringify({ 'k e y': 'v' }), 'k%20e%20y=v', 'keys are encoded the same way');
    assert.equal(qsStringify({ u: 'https://v.douyin.com/x/?a=1' }), 'u=https%3A%2F%2Fv.douyin.com%2Fx%2F%3Fa%3D1');
    assert.equal(qsStringify({}), '');
});

test('request: POST, application/x-www-form-urlencoded exactly, the body is qs.stringify of the modal\'s three fields in the page\'s order — both highlight fields always', () => {
    const r = highlightsRequest(promo(1), '好评', LINK);
    assert.equal(r.method, 'POST');
    assert.equal(r.url, `${SITES.buyin.origin}/api/promotion/productHighlights`);
    assert.deepEqual(r.headers, [['Content-Type', 'application/x-www-form-urlencoded']], 'no charset: the axios default for a string body');
    assert.equal(r.body, 'promotion_id=2000000000000000001&product_highlights=%E5%A5%BD%E8%AF%84&media_product_highlights=https%3A%2F%2Fv.douyin.com%2FmadeUp1%2F');
    assert.equal(r.bodyType, 'form');
    assert.equal(new URL(r.url).search, '', 'no query: what the page SDK adds is not ours');
    // both fields even when empty
    assert.equal(highlightsRequest(promo(2), '', '').body, 'promotion_id=2000000000000000002&product_highlights=&media_product_highlights=');
});

test('rows: stateOf reads the highlight columns (absent or null are none) and keeps the kind of a value of another type', () => {
    const s = (over) => { const x = row(1); delete x.text_high_light; delete x.video_high_light; return stateOf({ ...x, ...over }, 0, 'x'); };
    assert.deepEqual([s({ text_high_light: 'a', video_high_light: 'b' }).textHighlight, s({ text_high_light: 'a', video_high_light: 'b' }).videoHighlight], ['a', 'b']);
    assert.deepEqual([s({}).textHighlight, s({}).videoHighlight, s({}).highlightKinds], [null, null, { text: null, video: null }]);
    assert.deepEqual([s({ text_high_light: null }).textHighlight, s({ text_high_light: null }).highlightKinds.text], [null, null]);
    assert.deepEqual(s({ text_high_light: 5, video_high_light: [] }).highlightKinds, { text: 'a number', video: 'a list' });
    assert.equal(s({ text_high_light: '' }).textHighlight, '');
    assert.equal(parseAnswer('highlights', {}, { expectedIds: [promo(1)], idKind: 'promotion_id', endpointName: 'x', contract: { successList: 'unknown', counters: 'unknown' }, knownNotices: [], envelope: { st: 0 } }).trustworthy, true);
});

// ---------------------------------------------------------------------------------------------------------------------
// The command

test('preview: ONE read, no write, the request a run would send is the modal\'s (form fields, decoded), the states are the JSON pairs, exit 0', async () => {
    const p = makePlatform({ rows: [hl(1, '旧亮点', '')] });
    const r = closed(await go(['--id', pid(1), '--text', '  新亮点  ', '--video', LINK], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, [LIST]);
    const res = r.json();
    assert.equal(res.executed, false);
    assert.equal(res.overall, 'PREVIEW_ONLY');
    assert.equal(res.platformWrites, 0);
    assert.deepEqual(res.items.map((it) => [it.targetKind, it.targetId, it.outcome, it.currentValue, it.desiredValue]), [['product_id', pid(1), 'PREVIEW', pair('旧亮点', ''), pair('新亮点', LINK)]]);
    assert.deepEqual(res.request, {
        method: 'POST', path: '/api/promotion/productHighlights',
        body: { promotion_id: promo(1), product_highlights: '新亮点', media_product_highlights: LINK },
    });
    assert.deepEqual(Object.keys(res.request.body), ['promotion_id', 'product_highlights', 'media_product_highlights'], 'the modal\'s key order');
    assert.match(res.items[0].detail, /promotion 2000000000000000001, status 2 \(推广中\): highlight .* -> .*It is shown to creators/);
    assert.deepEqual(res.restore, []);
    assert.equal(res.restoreAgreements, undefined);
    assert.equal(p.writes.length, 0);
    assert.deepEqual(now(p, 1), ['旧亮点', ''], 'nothing changed');
});

test('write: identity first, the row, the conflict re-read, ONE form POST, the read-back — VERIFIED_SUCCESS; the way back is a ready agreement with the values it read before', async () => {
    const p = makePlatform({ rows: [hl(1, '旧亮点', 'https://v.douyin.com/old/')] });
    const r = closed(await go(['--id', pid(1), '--text', '新亮点', '--video', LINK, '--execute', '--expect-shop-id', SHOP], p));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', LIST, LIST, WRITE, LIST]);
    assert.equal(p.writes.length, 1);
    assert.deepEqual(p.writes[0].headers, [['Content-Type', 'application/x-www-form-urlencoded']]);
    assert.deepEqual(p.writes[0].body, { promotion_id: promo(1), product_highlights: '新亮点', media_product_highlights: LINK });
    const res = r.json();
    assert.equal(res.overall, 'VERIFIED');
    assert.equal(res.platformWrites, 1);
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(item(r, pid(1)).observedValue, pair('新亮点', LINK));
    assert.deepEqual(now(p, 1), ['新亮点', LINK]);
    assert.deepEqual(res.restore, [{ targetId: pid(1), to: pair('旧亮点', 'https://v.douyin.com/old/'), from: pair('新亮点', LINK) }]);
    assert.deepEqual(res.restoreAgreements, [{ targets: [{ id: pid(1), to: pair('旧亮点', 'https://v.douyin.com/old/'), from: pair('新亮点', LINK) }] }]);
    assert.equal(res.transport.identity.verdict, 'MATCH');
    assert.match(res.shownToCreators, /shown to creators/);
    assert.deepEqual(r.ledger.map((l) => l.purpose), ['identity-precheck', 'request', 'request', 'write', 'request']);
    // the ready agreement puts it back
    const back = closed(await go(['--agreement', tmpFile(res.restoreAgreements[0]), '--execute'], p));
    assert.equal(back.code, 0, back.err);
    assert.equal(item(back, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(now(p, 1), ['旧亮点', 'https://v.douyin.com/old/']);
    assert.equal(p.writes.at(-1).body.media_product_highlights, 'https://v.douyin.com/old/');
});

test('a field that is left out stays as the row reads it — the request always carries both fields; --text "" and --video "" clear', async () => {
    const p = makePlatform({ rows: [hl(1, '文字', LINK), hl(2, '文字二', ''), hl(3, '', '')] });
    const a = closed(await go(['--id', pid(1), '--text', '改了', '--execute'], p));
    assert.deepEqual(p.writes[0].body, { promotion_id: promo(1), product_highlights: '改了', media_product_highlights: LINK }, 'the video link is re-sent as it reads now');
    assert.equal(item(a, pid(1)).outcome, 'VERIFIED_SUCCESS');
    const b = closed(await go(['--id', pid(2), '--video', LINK, '--execute'], p));
    assert.deepEqual(p.writes[1].body, { promotion_id: promo(2), product_highlights: '文字二', media_product_highlights: LINK }, 'the text is re-sent as it reads now');
    assert.equal(item(b, pid(2)).outcome, 'VERIFIED_SUCCESS');
    const c = closed(await go(['--id', pid(1), '--text', '', '--video', '', '--execute'], p));
    assert.deepEqual(p.writes[2].body, { promotion_id: promo(1), product_highlights: '', media_product_highlights: '' });
    assert.deepEqual(now(p, 1), ['', '']);
    assert.equal(item(c, pid(1)).outcome, 'VERIFIED_SUCCESS');
    // a row without the columns holds "" and is written like any other
    const bare = row(4); delete bare.text_high_light; delete bare.video_high_light;
    const q = makePlatform({ rows: [bare] });
    const d = closed(await go(['--id', pid(4), '--text', '新', '--execute'], q));
    assert.equal(item(d, pid(4)).currentValue, pair('', ''));
    assert.deepEqual(q.writes[0].body, { promotion_id: promo(4), product_highlights: '新', media_product_highlights: '' });
    assert.equal(item(d, pid(4)).outcome, 'VERIFIED_SUCCESS');
});

test('a highlight that already reads the request needs no change — NO_CHANGE_NEEDED, no request; a row whose highlight columns are not texts is blocked', async () => {
    const p = makePlatform({ rows: [hl(1, '同样', LINK)] });
    const r = closed(await go(['--id', pid(1), '--text', ' 同样 ', '--video', LINK, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, pid(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(r.json().request, undefined);
    assert.deepEqual(p.log, [LIST]);
    const odd = makePlatform({ rows: [row(1, { text_high_light: 5, video_high_light: [] })] });
    const b = closed(await go(['--id', pid(1), '--text', '新', '--execute'], odd));
    assert.equal(item(b, pid(1)).blocked, true);
    assert.equal(item(b, pid(1)).outcome, 'FAILED');
    assert.equal(item(b, pid(1)).notSent, true);
    assert.match(item(b, pid(1)).detail, /^blocked — the row's highlight cannot be read \(text_high_light is a number and video_high_light is a list\); nothing is sent for it \(promotion 2000000000000000001, status 2 \(推广中\)\)/);
    assert.equal(odd.writes.length, 0);
});

test('the platform may store what it was sent differently — a row that reads otherwise is reported as read, never as the request', async () => {
    const p = makePlatform({ rows: [hl(1, '', '')], normalizeHighlight: (text, video) => ({ text: text.replace(/坏词/g, '**'), video }) });
    const r = closed(await go(['--id', pid(1), '--text', '有坏词的亮点', '--execute'], p));
    assert.equal(item(r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, pid(1)).detail, /a later read shows \{"text":"有\*\*的亮点","video":""\}, which is neither the previous value/);
    assert.equal(r.code, 1);
    assert.deepEqual(now(p, 1), ['有**的亮点', '']);
});

test('answers of every kind — refused, lost, empty, acknowledged-but-not-applied, wall, login, refused to start, st, unknown part — one POST, never a kinder outcome than the evidence', async () => {
    const only = (mode) => makePlatform({ rows: [hl(1, '旧', '')], write: mode });
    const argv = ['--id', pid(1), '--text', '新', '--execute'];
    let r = closed(await go(argv, only('refuse')));
    assert.equal(r.code, 1);
    assert.equal(item(r, pid(1)).outcome, 'FAILED');
    assert.match(item(r, pid(1)).detail, /the platform refused this write and said why: code 2001 — 商品佣金设置失败 <digits>/);
    assert.match(item(r, pid(1)).detail, /A later read confirms the value did not change/);
    const lost = only('lost');
    r = closed(await go(argv, lost));
    assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(r.err, /OUTCOME_UNKNOWN/);
    assert.equal(posts(lost).length, 1);
    r = closed(await go(argv, only('empty')));
    assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE');
    assert.match(item(r, pid(1)).detail, /the answer is not JSON \(HTTP 200, 0 bytes\)/);
    r = closed(await go(argv, only('ignored')));
    assert.equal(item(r, pid(1)).outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(item(r, pid(1)).detail, /a later read still shows the previous value/);
    const wall = only('wall');
    r = closed(await go(argv, wall));
    assert.equal(r.code, 76);
    assert.equal(wall.log.at(-1), WRITE, 'no read after the wall');
    const login = only('login');
    r = closed(await go(argv, login));
    assert.equal(r.code, 77);
    r = closed(await go(argv, only('unsent')));
    assert.equal(item(r, pid(1)).outcome, 'FAILED');
    assert.equal(item(r, pid(1)).notSent, true);
    assert.equal(r.json().platformWrites, 0);
    for (const [mode, re] of [['st', /the answer's st is 2001, not 0/], ['strange', /carries "error_list", which this command has no evidence how to read/]]) {
        const q = only(mode);
        r = closed(await go(argv, q));
        assert.match(r.json().anomalies.join(' | '), re, mode);
        assert.equal(item(r, pid(1)).outcome, 'OBSERVED_DESIRED_STATE', mode);
        assert.equal(posts(q).length, 1, mode);
    }
});

test('a highlight change that moves something else is reported; the row is read again just before the send (a target that moved is STATE_CONFLICT, a wall is exit 76 with the write NOT sent)', async () => {
    const side = makePlatform({ rows: [hl(1, '旧', '')], afterWrite: (st) => { st.rows[0].cos_ratio = 44; st.rows[0].cos_info.cos_ratio = 44; } });
    const s = closed(await go(['--id', pid(1), '--text', '新', '--execute'], side));
    assert.equal(item(s, pid(1)).outcome, 'CHANGED_WITH_SIDE_EFFECT');
    assert.match(item(s, pid(1)).detail, /cosRatio: 22 -> 44/);
    let n = 0;
    const moving = makePlatform({ rows: [hl(1, '旧', '')], override: (payload, st) => { if (payload.url.includes('getDeliveredProductList') && (n += 1) === 2) st.rows[0].text_high_light = '别人改的'; return undefined; } });
    const a = closed(await go(['--id', pid(1), '--text', '新', '--execute'], moving));
    assert.equal(item(a, pid(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(a, pid(1)).detail, /the target moved between the first read and the write/);
    assert.equal(moving.writes.length, 0);
    let w = 0;
    const wall = makePlatform({ rows: [hl(1, '旧', '')], override: (payload) => { if (payload.url.includes('getDeliveredProductList') && (w += 1) === 2) return rawAnswer(payload, {}, { status: 429 }); return undefined; } });
    const c = closed(await go(['--id', pid(1), '--text', '新', '--execute'], wall));
    assert.equal(c.code, 76);
    assert.equal(c.json().stop.requestSent, false);
    assert.equal(wall.writes.length, 0);
});

test('a written agreement — "to" and "from" are the JSON pairs; "from" is a compare-and-set: it holds and the target is written, it no longer holds and nothing is sent', async () => {
    const p = makePlatform({ rows: [hl(1, '旧', '')] });
    const good = tmpFile({ targets: [{ id: pid(1), to: pair('新', LINK), from: pair('旧', '') }] });
    const r = closed(await go(['--agreement', good, '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(now(p, 1), ['新', LINK]);
    const stale = tmpFile({ targets: [{ id: pid(1), to: pair('再新', ''), from: pair('旧', '') }] });
    const s = closed(await go(['--agreement', stale, '--execute'], p));
    assert.equal(s.code, 1);
    assert.equal(item(s, pid(1)).outcome, 'STATE_CONFLICT');
    assert.match(item(s, pid(1)).detail, /the approved baseline was \{"text":"旧","video":""\}, but this target currently reads \{"text":"新","video":"https:\/\/v\.douyin\.com\/madeUp1\/"\}/);
    assert.equal(posts(p).length, 1, 'only the first run wrote');
    // --from on the command line
    const q = makePlatform({ rows: [hl(1, '旧', '')] });
    const f = closed(await go(['--id', pid(1), '--text', '新', '--from', pair('不是这个', ''), '--execute'], q));
    assert.equal(item(f, pid(1)).outcome, 'STATE_CONFLICT');
    assert.equal(q.writes.length, 0);
});

test('usage errors come before anything is made or sent — the page\'s own limits are the tool\'s', async () => {
    const hundred = '亮'.repeat(TEXT_LIMIT);
    const good = tmpFile({ targets: [{ id: pid(1), to: pair('a', '') }] });
    const cases = [
        [['--text', 'x'], /--id \(one product id/], [['--id', pid(1)], /--text and\/or --video is required/], [['--id', 'abc', '--text', 'x'], /is not an id/],
        [['--id', `${pid(1)},${pid(2)}`, '--text', 'x'], /at most 1|names 2 ids/], [['--id', '0123', '--text', 'x'], /no leading zeros/],
        [['--id', pid(1), '--text', `${hundred}亮`], new RegExp(`${TEXT_LIMIT + 1} characters; the page's text area allows at most ${TEXT_LIMIT}`)],
        [['--id', pid(1), '--text', `  ${hundred}亮  `], /101 characters/], [['--id', pid(1), '--text', '😀'.repeat(51)], /102 characters/],
        [['--id', pid(1), '--text', 'a\u0000b'], /cannot be sent \(NUL/], [['--id', pid(1), '--text', 'a\ud800'], /cannot be sent \(NUL or half of a surrogate pair\)/],
        [['--id', pid(1), '--video', 'https://example.invalid/v/1'], /must be empty or a Douyin link containing https:\/\/v\.douyin\.com\//], [['--id', pid(1), '--video', 'v.douyin.com/x'], /must be empty or a Douyin link/],
        [['--id', pid(1), '--video', 'https://v.douyin.com/a\u0000'], /cannot be sent/],
        [['--id', pid(1), '--text', 'x', '--from', 'not json'], /must be the JSON text/], [['--id', pid(1), '--text', 'x', '--from', '{"text":"a"}'], /exactly the keys "text" and "video"/],
        [['--id', pid(1), '--text', 'x', '--from', '{"text":"a","video":"https://example.invalid"}'], /must be empty or a Douyin link/], [['--id', pid(1), '--text', 'x', '--from', '[1]'], /JSON object/],
        [['--id', pid(1), '--text', 'x', '--agreement', good], /not both/], [['--agreement', '/nonexistent/agreement.json'], /cannot read --agreement/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: pair('a', ''), }, { id: pid(2), to: pair('a', '') }] })], /at most 1 at a time/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: 'plain' }] })], /must be the JSON text/], [['--agreement', tmpFile({ targets: [{ id: pid(1), to: 5 }] })], /"to" must be the JSON text/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: '{"text":"a","video":"","extra":1}' }] })], /exactly the keys/], [['--agreement', tmpFile({ targets: [{ id: pid(1), to: '{"text":5,"video":""}' }] })], /must be a text/],
        [['--agreement', tmpFile({ targets: [{ id: pid(1), to: pair('a', ''), from: 'x' }] })], /must be the JSON text/],
        [['--id', pid(1), '--text', 'x', '--transport', 'http'], /--transport http is not available for this write command/], [['--id', pid(1), '--text', 'x', '--session-file', '/x/y.json'], /applies to --transport http only/],
        [['--id', pid(1), '--text', 'x', '--expect-shop-id', 'abc'], /shop|expect/i], [['--id', pid(1), '--text', 'x', '--bogus'], /unknown|unexpected|--bogus/i],
        [['--id', pid(1), '--text', 'x', '--to', 'all'], /unknown|unexpected|--to/i], [['--id', pid(1), '--text', 'x', '--out', '/nonexistent-dir-of-dy/x.json'], /--out .*does not exist|directory does not exist/],
    ];
    for (const [argv, re] of cases) {
        const r = usage(await go(argv, makePlatform({ rows: [hl(1, '', '')] })));
        assert.match(r.err, re, argv.join(' ').slice(0, 100));
    }
    // exactly the page's limit is fine, so is a trimmed text of that length and an empty video
    const ok = closed(await go(['--id', pid(1), '--text', `  ${hundred}  `, '--video', '  '], makePlatform({ rows: [hl(1, '', '')] })));
    assert.equal(ok.code, 0, ok.err);
    assert.equal(ok.json().request.body.product_highlights.length, TEXT_LIMIT);
    assert.equal(LINK_PART, 'https://v.douyin.com/');
    const h = closed(await go(['--help'], makePlatform()), 0);
    assert.match(h.out.split('\n')[0], /^dy buyin promotion-highlights — .* \(WRITE: a preview unless --execute\)$/);
    assert.match(h.out, /NOTHING IS UPLOADED/);
    assert.match(h.out, /Not verified: the request itself \(its content type is the axios default/);
    assert.match(h.out, /`restoreAgreements`/);
    assert.doesNotMatch(h.out, /STAGED|not registered/);
});

test('DY_TRANSPORT never turns the write into an HTTP one; another login is exit 79 and NOTHING else is sent; --out writes the result and keeps stdout empty', async () => {
    const p = makePlatform({ rows: [hl(1, '', '')] });
    const r = await go(['--id', pid(1), '--text', 'x', '--execute'], p, { env: { DY_TRANSPORT: 'http' }, noHook: true });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /CDP_UNREACHABLE/);
    assert.deepEqual(p.log, []);
    const q = makePlatform({ rows: [hl(1, '', '')], shop: '9100000000000002' });
    const w = closed(await go(['--id', pid(1), '--text', 'x', '--execute', '--expect-shop-id', SHOP], q));
    assert.equal(w.code, 79);
    assert.deepEqual(q.log, ['GET /index/getUser']);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dy-by-hl-out-')), 'result.json');
    const o = closed(await go(['--id', pid(1), '--text', 'x', '--out', file], makePlatform({ rows: [hl(1, '', '')] })));
    assert.equal(o.out, '');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).command, 'promotion-highlights');
});

test('a changed answer at the read is SCHEMA_MISMATCH and nothing is written; a product with no row is not found and never sent', async () => {
    const empty = makePlatform({ rows: [hl(1, '', '')], override: (payload) => (payload.url.includes('getDeliveredProductList') ? rawAnswer(payload, null, { text: '' }) : undefined) });
    const e = closed(await go(['--id', pid(1), '--text', 'x', '--execute'], empty));
    assert.match(e.err, /\[SCHEMA_MISMATCH\]/);
    assert.equal(empty.log.length, 1);
    const none = makePlatform({ rows: [hl(2, '', '')] });
    const r = closed(await go(['--id', pid(1), '--text', 'x', '--execute'], none));
    assert.equal(item(r, pid(1)).unlocated, true);
    assert.equal(item(r, pid(1)).outcome, 'FAILED');
    assert.equal(none.writes.length, 0);
});

test('a half the run does not set is carried forward as the row reads it, so it must already satisfy the page\'s own rules — a stored text over the limit, a stored link the page would refuse, or either with surrounding whitespace BLOCKS the run; nothing is sent; a no-op needs no carry', async () => {
    const long = '长'.repeat(TEXT_LIMIT + 50);
    for (const [label, over, extra, re] of [
        ['a 150-character text, only --video given', { text_high_light: long, video_high_light: '' }, ['--video', LINK], /the row's stored text: the highlight text is 150 characters; the page's text area allows at most 100/],
        ['a link without the Douyin prefix, only --text given', { text_high_light: 'old', video_high_light: 'https://other.example/x' }, ['--text', 'new'], /the row's stored video: the video highlight must be empty or a Douyin link containing https:\/\/v\.douyin\.com\//],
        ['trailing whitespace in the stored text, only --video given', { text_high_light: 'old  ', video_high_light: '' }, ['--video', LINK], /the row's stored text has leading or trailing whitespace, which the page's modal trims before it sends/],
        ['leading whitespace in the stored link, only --text given', { text_high_light: 'old', video_high_light: ` ${LINK}` }, ['--text', 'new'], /the row's stored video has leading or trailing whitespace/],
    ]) {
        for (const execute of [false, true]) {
            const p = makePlatform({ rows: [row(1, over)] });
            const r = closed(await go(['--id', pid(1), ...extra, ...(execute ? ['--execute'] : [])], p));
            assert.equal(item(r, pid(1)).blocked, true, `${label} (${execute ? 'run' : 'preview'})`);
            assert.match(item(r, pid(1)).detail, re, label);
            assert.match(item(r, pid(1)).detail, /the half this run does not set would be sent as it reads, so nothing is sent — give --text and --video both to replace it/, label);
            assert.equal(posts(p).length, 0, label);
            assert.equal(r.json().request, undefined, `${label}: nothing would be sent`);
            assert.doesNotMatch(item(r, pid(1)).detail, /长长长|old|other\.example/, `${label}: the stored content is not echoed in the reason`);
            assert.doesNotMatch(item(r, pid(1)).detail, /\[USAGE\]/, `${label}: the reason is plain words`);
            if (execute) { assert.equal(item(r, pid(1)).outcome, 'FAILED', label); assert.equal(item(r, pid(1)).notSent, true, label); assert.equal(r.code, 1, label); }
        }
    }
    // a run that changes nothing needs no carry: the stored text is over the limit, the asked video is what the row already holds
    const same = makePlatform({ rows: [row(1, { text_high_light: long, video_high_light: LINK })] });
    const s = closed(await go(['--id', pid(1), '--video', LINK, '--execute'], same));
    assert.equal(item(s, pid(1)).outcome, 'NO_CHANGE_NEEDED');
    assert.equal(posts(same).length, 0);
    // a valid carried half still goes out as it reads (the rule is the page's, not a new one)
    const fine = makePlatform({ rows: [row(1, { text_high_light: 'x'.repeat(TEXT_LIMIT), video_high_light: '' })] });
    const f = closed(await go(['--id', pid(1), '--video', LINK, '--execute'], fine));
    assert.equal(item(f, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(fine.writes[0].body.product_highlights, 'x'.repeat(TEXT_LIMIT));
    // the row turning bad between the two reads is caught by the read just before the send
    let reads = 0;
    const turns = makePlatform({ rows: [hl(1, 'old', '')], drift: (st) => { reads += 1; if (reads === 2) st.rows[0].text_high_light = long; } });
    const t = closed(await go(['--id', pid(1), '--video', LINK, '--execute'], turns));
    assert.equal(item(t, pid(1)).outcome, 'STATE_CONFLICT');
    assert.equal(posts(turns).length, 0);
    // the help says it
    const help = highlightsCmd.help.replace(/\s+/g, ' ');
    assert.match(help, /A half this run does not set goes out exactly as the row reads it, so it has to satisfy the page's own rules already \(a text of at most 100 characters, a link that is empty or contains https:\/\/v\.douyin\.com\/, neither with surrounding whitespace — the modal trims\): a row that holds something else is blocked and nothing is sent — give --text and --video both to replace it/);
});

test('a previous pair this command cannot write back has no restore agreement — it is listed in restoreNotWritable (no content echoed) while restore still holds the old values; a writable one keeps its agreement, and the agreement works', async () => {
    const long = '长'.repeat(TEXT_LIMIT + 50);
    // both halves given, so nothing is carried; the PREVIOUS text is over the limit, which this command could not write back
    const p = makePlatform({ rows: [row(1, { text_high_light: long, video_high_light: '' })] });
    const r = closed(await go(['--id', pid(1), '--text', 'new', '--video', '', '--execute'], p));
    assert.equal(r.code, 0, r.err);
    assert.equal(item(r, pid(1)).outcome, 'VERIFIED_SUCCESS');
    assert.equal(r.json().restoreAgreements, undefined, 'an agreement that cannot be taken is not offered');
    assert.deepEqual(r.json().restoreNotWritable, [{ targetId: pid(1), reason: 'the previous highlight (text): the highlight text is 150 characters; the page\'s text area allows at most 100' }]);
    assert.deepEqual(r.json().restore, [{ targetId: pid(1), to: pair(long, ''), from: pair('new', '') }], 'the old values are still in the restore list');
    assert.doesNotMatch(JSON.stringify(r.json().restoreNotWritable), /长长长/);
    // a previous pair with surrounding whitespace: a write would trim it, so it does not read back exactly
    const ws = makePlatform({ rows: [row(1, { text_high_light: 'old ', video_high_light: '' })] });
    const w = closed(await go(['--id', pid(1), '--text', 'new', '--video', LINK, '--execute'], ws));
    assert.equal(w.json().restoreAgreements, undefined);
    assert.match(w.json().restoreNotWritable[0].reason, /the previous highlight has leading or trailing whitespace, which a write trims/);
    // a writable previous pair keeps its agreement, and the agreement puts the highlight back
    const ok = makePlatform({ rows: [row(1, { text_high_light: 'old', video_high_light: LINK })] });
    const a = closed(await go(['--id', pid(1), '--text', 'new', '--execute'], ok));
    assert.equal(a.json().restoreNotWritable, undefined);
    assert.deepEqual(a.json().restoreAgreements, [{ targets: [{ id: pid(1), to: pair('old', LINK), from: pair('new', LINK) }] }]);
    const back = closed(await go(['--agreement', tmpFile(a.json().restoreAgreements[0]), '--execute'], ok));
    assert.equal(back.code, 0, back.err);
    assert.deepEqual(now(ok, 1), ['old', LINK]);
    // the help says it
    assert.match(highlightsCmd.help.replace(/\s+/g, ' '), /A previous pair this command could not write back \(a text over the limit, a link the page would refuse, surrounding whitespace\) has no agreement: the result lists it in restoreNotWritable, and `restore` still holds the old values/);
});

test('the pair given to --from and to an agreement is a JSON OBJECT with exactly the keys text and video — null, a number, a text, a list, another object are usage errors (not crashes), each before anything is made', async () => {
    const shape = /must be a JSON object with exactly the keys "text" and "video"|must be the JSON text/;
    for (const bad of ['null', '5', '"text"', 'true', '[]', '[{"text":"a","video":""}]', '{}', '{"text":"a"}', '{"video":""}', '{"text":"a","video":"","x":1}', '{"text":"a","videos":""}']) {
        const r = usage(await go(['--id', pid(1), '--text', 'x', '--from', bad], makePlatform({ rows: [hl(1, '', '')] })));
        assert.match(r.err, shape, `--from ${bad}`);
        assert.doesNotMatch(r.err, /TypeError|Cannot convert/, `--from ${bad}: a usage error, not a crash`);
        const a = usage(await go(['--agreement', tmpFile({ targets: [{ id: pid(1), to: bad }] })], makePlatform({ rows: [hl(1, '', '')] })));
        assert.doesNotMatch(a.err, /TypeError|Cannot convert/, `agreement to ${bad}`);
    }
});

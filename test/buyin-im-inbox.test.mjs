import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as inbox from '../src/commands/buyin/im-inbox.mjs';
import { SHOP, answered, envelope, idOf, makePlatform, run } from './buyin-coop-harness.mjs';

// `buyin im-inbox` against a fake chat page and a fake platform. The chat page is the REAL page function (chatPageSnapshot) run here over a made-up window: a webpack chunk whose
// store module has the store's source path, an Immutable-like store as the page keeps it (currentContacts, userInfoMap, currentUser, the IM client with its websocket). The platform
// answers the identity read and the contact card read. Every id, name, number and text is made up.

const NOW = Date.UTC(2026, 9, 29, 6, 0, 0);
const MIN = 60 * 1000;
const ME = idOf(7, 1); // the logged-in account's IM id (pigeonCid)
const peer = (n) => idOf(8, n); // a creator's IM id (pigeonUid)
const conv = (n) => idOf(3, n);
const buyin = (n) => idOf(6, n);
const serverId = (c, n) => String(BigInt(idOf(9, c)) + BigInt(n));
const CARD = '/connection/pc/im/card/msgs';

const seqOf = (list) => ({ valueSeq: () => ({ toArray: () => [...list] }) });
const mapOf = (entries) => ({ ...seqOf(entries.map(([, v]) => v)), get: (k) => new Map(entries).get(k) });

/** A message as the page's store keeps it (the page's own mapping: messageId, content, createTime, ext, sender, isFromService, rawMessage). */
function msg(c, n, { from = 'creator', at, type = 'text', card, content = '', bizExt, ext = {} } = {}) {
    const sender = from === 'shop' ? ME : from === 'creator' ? peer(c) : idOf(8, 900 + n);
    return {
        messageId: `client-${c}-${n}`, content, createTime: at, sender, isFromService: from === 'shop', msgType: 1000,
        ext: { type, ...(card ? { card_type: card } : {}), ...(bizExt !== undefined ? { biz_ext: bizExt } : {}), sender: from === 'shop' ? '1' : '0', ...ext },
        rawMessage: { serverId: serverId(c, n), sender },
    };
}
const contactCard = (c, n, at, cardId) => msg(c, n, { at, type: 'card', card: 'contact_card', content: '[联系方式]', bizExt: JSON.stringify({ alliance_im: 'made_up_im', card_id: cardId }) });
const inviteCard = (c, n, at, text) => msg(c, n, { from: 'shop', at, type: 'card', card: 'alliance_invite_card', content: text, bizExt: JSON.stringify({ alliance_im: 'made_up', card_id: '1000000001' }) });
const notice = (c, n, at, text) => msg(c, n, { at, type: 'card', card: 'rich_text', content: text, ext: { 's:visible': ME } });

/** The page: conversations [{ n, nickname, messages }], the shop the page holds, the websocket's state, the store's module id and how the IM client's methods were touched. */
function chatWorld({ conversations, shopId = SHOP, wsState = 1, moduleId = '91637', storeSource = inbox.STORE_SOURCE, build = inbox.KNOWN_BUILD, storeOver = {} } = {}) {
    const touched = [];
    // the IM client and its inner SDK answer only what the reader may read (the websocket); any other member looked up is recorded, and is a function that throws
    const guarded = (target, who) => new Proxy(target, { get: (o, k) => { if (k in o || typeof k === 'symbol') return o[k]; touched.push(`${who}.${String(k)}`); return () => { throw new Error(`${who}.${String(k)} was called`); }; } });
    const store = {
        currentUser: { customerServiceInfo: { pigeonCid: ME }, ext: { shopId } },
        currentContacts: seqOf(conversations.map((c) => ({ conversationId: c.id ?? conv(c.n), pigeonUid: peer(c.n), messages: seqOf(c.messages) }))),
        userInfoMap: mapOf(conversations.map((c) => [peer(c.n), { pigeonUid: peer(c.n), outerId: c.buyinId ?? buyin(c.n), screenName: c.nickname ?? `测试达人${c.n}` }])),
        imSdkInstance: guarded({ pigeonImSdk: guarded({ pigeonWebsocket: { mixWebsocket: { ws: wsState === null ? undefined : { readyState: wsState } } } }, 'pigeonImSdk') }, 'imSdkInstance'),
        ...storeOver,
    };
    // the store module's factory carries the store's source path in its own text, as the page's istanbul-instrumented build does
    const factories = {
        12345: function other() { return 'nothing here'; },
        [moduleId]: new Function(`return function factory(A,e,n){var path="/opt/tiger/compile_path/src/ecom/${storeSource}";e.A=y}`)(),
    };
    const req = (id) => { if (String(id) !== String(moduleId)) throw new Error(`module ${id} would be loaded`); return { A: store, N: { Hide: 0 } }; };
    req.m = factories;
    return {
        touched,
        window: { webpackChunkpigeon_im_template: { push: ([, , runtime]) => runtime(req) } },
        document: { scripts: [{ src: `https://lf3-fe.ecombdstatic.com/obj/ecom-cdn-default/ecom/alliance_shop/pigeon_im/platform_web/static/js/${build}` }, { src: 'https://example.invalid/x.js' }] },
        location: { pathname: '/mpa/pigeonIM' },
    };
}

/** ctx.chatPage over a world: the tabs Chrome lists, and the page function run against the world's globals. */
function chatPage(world, { tabs } = {}) {
    const calls = { snapshots: 0, params: [] };
    return {
        calls,
        list: async () => tabs ?? [{ id: 'tab-1', type: 'page', url: 'https://buyin.jinritemai.com/mpa/pigeonIM?from=x' }, { id: 'tab-2', type: 'page', url: 'https://buyin.jinritemai.com/dashboard' }],
        async snapshot(endpoint, tab, params) {
            calls.snapshots += 1;
            calls.params.push({ tab: tab.id, params });
            const saved = { window: globalThis.window, document: globalThis.document, location: globalThis.location };
            Object.assign(globalThis, { window: world.window, document: world.document, location: world.location });
            try {
                // the expression the real page gets: the function's source, called with the parameters as JSON
                return JSON.parse(JSON.stringify(new Function(`return (${inbox.chatPageSnapshot.toString()})(${JSON.stringify(params)})`)()));
            } finally {
                for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete globalThis[k]; else globalThis[k] = v; }
            }
        },
    };
}

/** The platform: the identity read (the harness) and the card read, answered from `cards` (card id → contact_info) unless `card` replaces the answer. */
function platform(over = {}) {
    const state = { cards: {}, card: null, ...over };
    return makePlatform(state, (payload, url, p, body) => {
        if (payload.method === 'POST' && url.pathname === CARD) {
            const sent = JSON.parse(body);
            p.reads.push({ path: CARD, body: sent });
            if (p.card) return p.card(payload, sent);
            return answered(payload, envelope(Object.fromEntries(sent.card_ids.filter((id) => p.cards[id]).map((id) => [id, { contact_info: p.cards[id] }]))));
        }
        return undefined;
    });
}

const withPage = (page) => ({ ...inbox, run: (opts, ctx) => inbox.run(opts, { ...ctx, chatPage: page }) });
const doInbox = (argv, p, page, o = {}) => run('im-inbox', withPage(page), argv, p, { now: () => NOW, ...o });

function sampleWorld(over = {}) {
    return chatWorld({
        conversations: [
            { n: 1, messages: [inviteCard(1, 1, NOW - 5 * 60 * MIN, '诚邀您带我们的帽子，免费寄样包邮。期待合作～'), msg(1, 2, { at: NOW - 30 * MIN, content: '  你好，可以合作  ' }),
                contactCard(1, 3, NOW - 29 * MIN, '2000000001'), notice(1, 4, NOW - 29 * MIN, '达人已发送联系方式')] },
            { n: 2, messages: [inviteCard(2, 1, NOW - 4 * 60 * MIN, '诚邀您带我们的帽子'), msg(2, 2, { from: 'shop', at: NOW - 3 * 60 * MIN, type: 'card', card: 'contact_card', content: '[联系方式]', bizExt: '{"card_id":"2000000009"}' })] },
            { n: 3, messages: [msg(3, 1, { at: NOW - 40 * 3600 * 1000, content: '很久以前的话' })] },
        ],
        ...over,
    });
}

const CONTACT = { phone: '13800000001', wechat: 'made_up_wx_01', card_text: '我的联系方式，期待合作', from_self: false };

test('one identity read, then the page\'s store read in the chat tab and ONE card read: conversations oldest activity first, kinds, the contact in full, notices left out, nothing else touched', async () => {
    const world = sampleWorld();
    const page = chatPage(world);
    const p = platform({ cards: { 2000000001: CONTACT } });
    const r = await doInbox(['--expect-shop-id', SHOP], p, page);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.log, ['GET /index/getUser', `POST ${CARD}`]);
    assert.deepEqual(p.reads[0].body, { card_ids: ['2000000001'], card_type: 1 }, 'the body the page sends when it shows the card');
    assert.equal(p.writes.length, 0);
    assert.deepEqual(world.touched, [], 'no method of the IM client is even looked at');
    assert.equal(page.calls.snapshots, 1);
    assert.deepEqual(page.calls.params[0], { tab: 'tab-1', params: { storeModule: '91637', storeSource: inbox.STORE_SOURCE, textMax: inbox.TEXT_MAX } });
    const out = r.json();
    assert.equal(out.command, 'im-inbox');
    assert.deepEqual(out.conversations.map((c) => c.conversationId), [conv(2), conv(1)], 'conversation 2 was last active 3 h ago, 1 half an hour ago; 3 is outside the 24 h window');
    assert.deepEqual(out.conversations[0], {
        conversationId: conv(2), creator: { buyinId: buyin(2) },
        messages: [
            { id: serverId(2, 1), at: NOW - 4 * 60 * MIN, from: 'shop', kind: 'card', card: 'alliance_invite_card', text: '诚邀您带我们的帽子' },
            { id: serverId(2, 2), at: NOW - 3 * 60 * MIN, from: 'shop', kind: 'card', card: 'contact_card', text: '[我方的联系方式卡片]' },
        ],
    });
    assert.deepEqual(out.conversations[1].messages, [
        { id: serverId(1, 1), at: NOW - 5 * 60 * MIN, from: 'shop', kind: 'card', card: 'alliance_invite_card', text: '诚邀您带我们的帽子，免费寄样包邮。期待合作～' },
        { id: serverId(1, 2), at: NOW - 30 * MIN, from: 'creator', kind: 'text', text: '你好，可以合作' },
        { id: serverId(1, 3), at: NOW - 29 * MIN, from: 'creator', kind: 'contact', text: '[联系方式卡片] 我的联系方式，期待合作', cardId: '2000000001', contact: { wechat: 'made_up_wx_01', phone: '13800000001' } },
    ], 'the notice shown to the shop only is not a line of hers; the shop\'s own contact card is not read');
    assert.deepEqual(out.cursor, { v: 1, t: NOW - 29 * MIN });
    assert.deepEqual(out.summary, {
        inPage: 3, active: 2, returned: 2, cut: false, messages: 5, dropped: { notice: 1, hidden: 0, recalled: 0, otherSender: 0, noId: 0 }, contactCards: 1, contactsRead: 1, windowFrom: NOW - inbox.FIRST_WINDOW_MS,
    });
    assert.deepEqual(out.page, { script: inbox.KNOWN_BUILD, storeModule: '91637', websocket: 'open' });
    assert.equal(out.requests, 2);
    assert.doesNotMatch(r.out, /测试达人/, 'no nickname without --names');
    assert.equal(r.leaked, 0);
    const named = await doInbox(['--names'], platform({ cards: { 2000000001: CONTACT } }), chatPage(sampleWorld()));
    assert.deepEqual(named.json().conversations.map((c) => c.creator), [{ buyinId: buyin(2), nickname: '测试达人2' }, { buyinId: buyin(1), nickname: '测试达人1' }]);
});

test('the window: 24 h back the first time, the cursor minus the overlap after, exactly the cursor after a cut run; the oldest activity first, at most --limit, the cursor never goes back', async () => {
    const conversations = Array.from({ length: 5 }, (_, i) => ({ n: i + 1, messages: [msg(i + 1, 1, { at: NOW - (50 - i * 10) * MIN, content: `第${i + 1}句` })] }));
    const page = () => chatPage(chatWorld({ conversations }));
    const first = await doInbox(['--limit', '2'], platform(), page());
    assert.equal(first.code, 0, first.err);
    const a = first.json();
    assert.deepEqual(a.conversations.map((c) => c.conversationId), [conv(1), conv(2)]);
    assert.deepEqual(a.cursor, { v: 1, t: NOW - 40 * MIN, cut: true });
    assert.equal(a.summary.cut, true);
    const second = await doInbox(['--limit', '2', '--after', JSON.stringify(a.cursor)], platform(), page());
    const b = second.json();
    assert.deepEqual(b.conversations.map((c) => c.conversationId), [conv(2), conv(3)], 'after a cut run the window starts exactly at the cursor: conversation 2 (at the cursor) again, then 3');
    assert.equal(b.summary.windowFrom, NOW - 40 * MIN);
    const third = await doInbox(['--after', JSON.stringify(b.cursor)], platform(), page());
    const c = third.json();
    assert.deepEqual(c.conversations.map((x) => x.conversationId), [conv(3), conv(4), conv(5)]);
    assert.deepEqual(c.cursor, { v: 1, t: NOW - 10 * MIN });
    // not cut: the next window starts OVERLAP_MS before the cursor (a message the websocket brings late still comes)
    const fourth = await doInbox(['--after', JSON.stringify(c.cursor)], platform(), page());
    assert.equal(fourth.json().summary.windowFrom, NOW - 10 * MIN - inbox.OVERLAP_MS);
    assert.deepEqual(fourth.json().conversations.map((x) => x.conversationId), [conv(2), conv(3), conv(4), conv(5)], 'the overlap brings back what was handed out in its last half hour');
    // nothing in the window: the cursor stays where it was
    const later = { v: 1, t: NOW + 60 * MIN };
    const none = await doInbox(['--after', JSON.stringify(later)], platform(), page());
    assert.deepEqual(none.json().conversations, []);
    assert.deepEqual(none.json().cursor, later);
});

test('contact cards: the creators\' cards of the last 24 h only, each once, 20 to a request; older or unanswered ones say unavailable with why', async () => {
    const cards = Array.from({ length: 25 }, (_, i) => String(2000000100 + i));
    const conversations = [
        { n: 1, messages: cards.slice(0, 13).map((id, i) => contactCard(1, i + 1, NOW - (60 - i) * MIN, id)) },
        { n: 2, messages: [...cards.slice(13).map((id, i) => contactCard(2, i + 1, NOW - (40 - i) * MIN, id)), contactCard(2, 50, NOW - 30 * MIN, cards[0]),
            contactCard(2, 51, NOW - 25 * 3600 * 1000, '2000000999'), msg(2, 52, { at: NOW - 20 * MIN, type: 'card', card: 'contact_card', bizExt: 'not json' })] },
    ];
    const answered24 = Object.fromEntries(cards.slice(0, 24).map((id, i) => [id, { phone: '', wechat: `made_up_wx_${i}`, card_text: '' }]));
    const p = platform({ cards: answered24 });
    const r = await doInbox([], p, chatPage(chatWorld({ conversations })));
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(p.reads.map((x) => x.body.card_ids.length), [20, 5]);
    assert.deepEqual(p.reads.flatMap((x) => x.body.card_ids), cards, 'each card once, in the order they come');
    const all = r.json().conversations.flatMap((c) => c.messages);
    const byCard = (id) => all.filter((m) => m.cardId === id).map((m) => m.contact);
    assert.deepEqual(byCard(cards[0]), [{ wechat: 'made_up_wx_0' }, { wechat: 'made_up_wx_0' }], 'an empty phone is not printed; the same card twice has the same values');
    assert.deepEqual(byCard(cards[24]), [{ unavailable: true, why: 'not-answered' }]);
    assert.deepEqual(byCard('2000000999'), [{ unavailable: true, why: 'older' }]);
    assert.deepEqual(all.at(-1), { id: serverId(2, 52), at: NOW - 20 * MIN, from: 'creator', kind: 'contact', text: '[联系方式卡片]', contact: { unavailable: true, why: 'no-card-id' } });
    assert.equal(r.json().summary.contactCards, 25);
    assert.equal(r.json().summary.contactsRead, 24);
});

test('a card read that fails is not a failed inbox: its cards say read-failed; a wall stops the run (76), a login gone (77)', async () => {
    const world = () => sampleWorld();
    const refused = platform({ card: (payload) => answered(payload, { st: 1001, code: 1001, msg: '系统繁忙', data: null }) });
    const r = await doInbox([], refused, chatPage(world()));
    assert.equal(r.code, 0, r.err);
    const contact = r.json().conversations[1].messages.find((m) => m.kind === 'contact');
    assert.deepEqual(contact.contact, { unavailable: true, why: 'read-failed' });
    assert.match(r.json().summary.contactReadError, /系统繁忙/);
    assert.match(r.err, /marked unavailable/);
    const odd = platform({ card: (payload) => answered(payload, envelope({ 2000000001: { contact_info: { phone: 13800000001 } } })) });
    const o = await doInbox([], odd, chatPage(world()));
    assert.equal(o.code, 0, o.err);
    assert.match(o.json().summary.contactReadError, /SCHEMA|shape|not a text/i);
    const wall = await doInbox([], platform({ card: (payload) => answered(payload, {}, { status: 429 }) }), chatPage(world()));
    assert.equal(wall.code, 76, wall.err);
    assert.equal(wall.out, '');
    const login = await doInbox([], platform({ card: (payload) => answered(payload, { st: 10008, code: 10008, msg: '登录信息已失效，请重新登录', data: {} }) }), chatPage(world()));
    assert.equal(login.code, 77, login.err);
});

test('no chat tab: nothing is read (1) — the identity read with --expect-* comes first, as everywhere; a login page instead: 77; two chat tabs: the first is read, and said', async () => {
    const tabs = [{ id: 't', type: 'page', url: 'https://buyin.jinritemai.com/dashboard' }];
    const p = platform();
    const none = await doInbox([], p, chatPage(sampleWorld(), { tabs }));
    assert.equal(none.code, 1);
    assert.match(none.err, /chat page \(\/mpa\/pigeonIM\) is open/);
    assert.deepEqual(p.log, [], 'without --expect-* nothing is sent');
    assert.equal(none.leaked, 0);
    const checked = platform();
    const c = await doInbox(['--expect-shop-id', SHOP], checked, chatPage(sampleWorld(), { tabs }));
    assert.equal(c.code, 1);
    assert.deepEqual(checked.log, ['GET /index/getUser']);
    const login = await doInbox([], platform(), chatPage(sampleWorld(), { tabs: [{ id: 't', type: 'page', url: 'https://buyin.jinritemai.com/mpa/login?redirect=x' }] }));
    assert.equal(login.code, 77, login.err);
    const two = chatPage(sampleWorld(), { tabs: [{ id: 'a', type: 'page', url: 'https://buyin.jinritemai.com/mpa/pigeonIM' }, { id: 'b', type: 'page', url: 'https://buyin.jinritemai.com/mpa/pigeonIM?x=1' }] });
    const r = await doInbox([], platform({ cards: { 2000000001: CONTACT } }), two);
    assert.equal(r.code, 0, r.err);
    assert.equal(two.calls.params[0].tab, 'a');
    assert.match(r.err, /2 百应 chat tabs are open/);
});

test('the page refuses: websocket not open (CHAT_OFFLINE), the store not found or not of its shape (PAGE_CHANGED), the page logged in as another shop (79); no card read in any of them', async () => {
    for (const [over, code, re] of [
        [{ wsState: 3 }, 1, /IM connection is not open \(websocket state 3\)/],
        [{ wsState: null }, 1, /websocket state none/],
        [{ storeSource: 'some/other/file.ts' }, 1, /no-store-module/],
        [{ storeOver: { currentContacts: null } }, 1, /store-shape/],
        [{ shopId: '9100000000000999' }, 79, /another shop/],
    ]) {
        const p = platform({ cards: { 2000000001: CONTACT } });
        const r = await doInbox(['--expect-shop-id', SHOP], p, chatPage(sampleWorld(over)));
        assert.equal(r.code, code, `${JSON.stringify(over)}: ${r.err}`);
        assert.match(r.err, re);
        assert.deepEqual(p.log, ['GET /index/getUser'], 'only the identity read');
        assert.equal(r.leaked, 0);
    }
    // another build: the store is found by its source path under another module id, and said
    const moved = await doInbox([], platform({ cards: { 2000000001: CONTACT } }), chatPage(sampleWorld({ moduleId: '55555', build: 'main.0123abcd.js' })));
    assert.equal(moved.code, 0, moved.err);
    assert.deepEqual(moved.json().page, { script: 'main.0123abcd.js', storeModule: '55555', websocket: 'open' });
    assert.match(moved.err, /runs main\.0123abcd\.js, not main\.9fbf18f3\.js/);
});

test('messages: recalled, hidden from this account, sent by a third party or without a server id are left out and counted; the kinds and placeholders', () => {
    const base = { serverId: '1', at: 5, side: 'creator', type: 'text', cardType: '', notice: false, hidden: false, recalled: false, content: 'x', bizExt: '' };
    const of = (o) => inbox.messageOf({ ...base, ...o });
    assert.deepEqual(of({ recalled: true }), { drop: 'recalled' });
    assert.deepEqual(of({ hidden: true }), { drop: 'hidden' });
    assert.deepEqual(of({ notice: true }), { drop: 'notice' });
    assert.deepEqual(of({ side: 'other' }), { drop: 'otherSender' });
    assert.deepEqual(of({ serverId: '' }), { drop: 'noId' });
    assert.deepEqual(of({ serverId: 'client-uuid' }), { drop: 'noId' });
    assert.deepEqual(of({ type: 'goods_card', content: '' }), { id: '1', at: 5, from: 'creator', kind: 'card', card: 'goods_card', text: '[商品]' });
    assert.deepEqual(of({ type: 'file_image', content: '[图片]' }), { id: '1', at: 5, from: 'creator', kind: 'other', text: '[图片]' });
    assert.deepEqual(of({ type: 'video_call', content: '' }), { id: '1', at: 5, from: 'creator', kind: 'other', text: '[video_call]' });
    assert.deepEqual(of({ type: 'card', cardType: 'alliance_collaboration_card', content: '' }), { id: '1', at: 5, from: 'creator', kind: 'card', card: 'alliance_collaboration_card', text: '[卡片]' });
    assert.equal(of({ content: 'a'.repeat(5000) }).text.length, inbox.TEXT_MAX);
    assert.equal(inbox.cardIdOf('{"card_id":"12a"}'), '');
    assert.equal(inbox.cardIdOf('{"card_id":2000000001}'), '2000000001');
});

test('the page function itself: sides from the page\'s isFromService and the creator\'s IM id, the notice / hidden / recalled flags, the logged-in IM id never leaves the page', () => {
    const conversations = [{ n: 1, messages: [msg(1, 1, { at: NOW, content: 'hi' }), msg(1, 2, { from: 'shop', at: NOW, content: 'ok' }), msg(1, 3, { from: 'third', at: NOW, content: '?' }),
        msg(1, 4, { at: NOW, content: 'gone', ext: { 's:is_recalled': 'true' } }), msg(1, 5, { at: NOW, content: 'not for me', ext: { 's:invisible': `["${ME}"]` } }), notice(1, 6, NOW, '达人已发送联系方式')] }];
    const snap = chatPage(chatWorld({ conversations })).snapshot('x', { id: 't' }, { storeModule: '91637', storeSource: inbox.STORE_SOURCE, textMax: 10 });
    return snap.then((s) => {
        assert.equal(s.ok, true);
        assert.deepEqual(s.conversations[0].messages.map((m) => [m.side, m.notice, m.hidden, m.recalled]), [
            ['creator', false, false, false], ['shop', false, false, false], ['other', false, false, false], ['creator', false, false, true], ['creator', false, true, false], ['creator', true, false, false],
        ]);
        assert.doesNotMatch(JSON.stringify(s), new RegExp(`${ME}|${peer(1)}`), 'neither IM id is copied out');
        assert.equal(s.conversations[0].messages[0].serverId, serverId(1, 1));
    });
});

test('options: --after a cursor of another version starts afresh (said), anything not a cursor is a usage error; --limit 1 to 50', async () => {
    const notes = [];
    assert.equal(inbox.parseCursor('{"v":2,"x":1}', (m) => notes.push(m)), null);
    assert.match(notes[0], /another version/);
    for (const bad of ['nope', '[]', '{"v":1}', '{"v":1,"t":5}', '{"v":1,"t":1793000000000,"cut":"yes"}', `{"v":1,"t":1,"pad":"${'x'.repeat(4000)}"}`]) {
        assert.throws(() => inbox.parseCursor(bad), /--after/, bad.slice(0, 40));
    }
    assert.deepEqual(inbox.parseCursor('{"v":1,"t":1793000000000,"cut":true}'), { t: 1793000000000, cut: true });
    for (const bad of ['0', '51', '-1', '2.5', 'x']) assert.throws(() => inbox.parseLimit(bad), /--limit/);
    assert.equal(inbox.parseLimit(undefined), 50);
    const p = platform();
    const r = await doInbox(['--limit', '0'], p, chatPage(sampleWorld()));
    assert.equal(r.code, 2);
    assert.equal(r.made, 0);
    const http = await doInbox(['--transport', 'http'], platform(), chatPage(sampleWorld()));
    assert.equal(http.code, 2);
    assert.match(http.err, /no HTTP form/);
});

test('--help says what is read and what is never done', () => {
    assert.match(inbox.help, /read only/);
    assert.match(inbox.help, /no IM request is sent/);
    assert.match(inbox.help, /nothing is marked read/);
    assert.match(inbox.help, /never with the view/);
    assert.match(inbox.help, /no 抖音号/);
});

// ------------------------------------------------------------------------------------------------------------------ the evidence

const ROOT = path.resolve(import.meta.dirname, '..');
const STORE = path.join(os.homedir(), 'Desktop', 'douyin-engineering-evidence', 'bundles', 'buyin');
const CITE = /^\/\/ CITE (\S+) @(\d+) (.+)$/gm;
const cites = [...fs.readFileSync(path.join(ROOT, 'src/commands/buyin/im-inbox.mjs'), 'utf8').matchAll(CITE)].map((m) => ({ file: m[1], offset: Number(m[2]), excerpt: m[3] }));

test('the command cites the chat page\'s code: at least 20 lines, none twice, each a real excerpt of at most 300 characters', () => {
    assert.ok(cites.length >= 20, `${cites.length} cites`);
    const keys = cites.map((c) => `${c.file}@${c.offset}`);
    assert.equal(new Set(keys).size, keys.length);
    for (const c of cites) {
        assert.equal(c.file, inbox.KNOWN_BUILD);
        assert.ok(c.excerpt.length >= 20 && c.excerpt.length <= 300, `${c.offset}: ${c.excerpt.length} characters`);
        assert.doesNotMatch(c.excerpt, /\s$/);
    }
});

test('every CITE line is what the bundle store holds at that offset, word for word', (t) => {
    const file = (() => {
        if (!fs.existsSync(STORE)) return null;
        const walk = (d) => {
            for (const e of fs.readdirSync(d, { withFileTypes: true })) {
                const p = path.join(d, e.name);
                if (e.isDirectory()) { const f = walk(p); if (f) return f; } else if (e.name === inbox.KNOWN_BUILD) return p;
            }
            return null;
        };
        return walk(STORE);
    })();
    if (file === null) { t.skip('the bundle store (with the chat page\'s script) is not on this machine'); return; }
    const text = fs.readFileSync(file, 'utf8');
    assert.deepEqual(cites.filter((c) => !text.startsWith(c.excerpt, c.offset)).map((c) => `@${c.offset} ${c.excerpt.slice(0, 60)}`), []);
    assert.ok(text.includes(`/opt/tiger/compile_path/src/ecom/${inbox.STORE_SOURCE}`), 'STORE_SOURCE is the store module\'s own path');
});

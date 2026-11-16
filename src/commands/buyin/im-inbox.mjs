// `buyin im-inbox`: the creators' 百应 private messages (精选联盟私信) as the shop's own chat page holds them (read only; BY-15.01).
//
// WHERE THE MESSAGES ARE. The chat page /mpa/pigeonIM speaks ByteDance IM: protobuf over imapi.jinritemai.com, a long-lived websocket on ws.jinritemai.com, and before every packet a
// plugin of the page fills in the browser's risk fingerprint. The 达人 IM back office's JSON history endpoints answer a shop 「客服信息错误」 (2026-10-29). So this command sends NO IM
// request: it reads, in the chat tab the operator keeps open, the page's own store (src/pages/ChatNPM/store/conversation.ts — the conversations it pulled when it opened and
// the messages its websocket has pushed since), and only while that websocket is open. One expression is evaluated in that tab (chatPageSnapshot); it never calls a page method,
// clicks or navigates. Never touched: mark-read (the creator would see 已读), the online status (onlineService, a write even as a GET), any send.
//
// THE CONTACT CARD. A creator's 「发送联系方式」 card carries only a card_id (ext.biz_ext). The page reads the card's values every time it renders one — POST /connection/pc/im/card/msgs
// { card_ids, card_type: 1 } → data[card_id].contact_info { phone, wechat, card_text, from_self } — and shows them masked; only its copy icon reports a view (POST
// /connection/pc/im/contact/view, which this project counts as a 查看联系方式). This command makes the render's read, for the creators' cards of the last CONTACT_MAX_AGE_MS in the
// conversations it returns, CONTACT_BATCH to a request (three cards in one request were answered, 2026-10-29), and never the view. The values are printed in full: the caller
// (webot) masks them before anything else sees them. A card that is older, that the read does not answer or whose read failed is { unavailable: true, why } (a failed card read is
// not a failed run, unless it is a wall, a login gone or another shop).
//
// WHO IS WHO. The page has no 抖音号 and no 抖音 uid for a creator: its user map (keyed by her IM id) carries her nickname (screenName) and outerId, which the page sends as the
// creator's receiver_buyin_id / target_buyin_id. `creator.buyinId` is that; `creator.nickname` only with --names. Who she is for the caller (an invite ledger, say) is the caller's
// to work out — the shop's invite card is in the conversation with its time and its text (kind "card", card "alliance_invite_card").
//
// WHAT IS RETURNED. Conversations with a message at or after the window's start, the oldest first, at most --limit; each with the messages the page holds (the newest page of
// it, about 20), oldest first. A message is "creator" (her IM id sent it) or "shop" (the logged-in account: the page's isFromService). Dropped and counted: a platform notice shown
// to one side only (ext["s:visible"]: 「达人已发送联系方式」, 「你的联系方式已经发送给达人」…), a message hidden from this account, a recalled one, one anybody else sent, one without a
// server id. The cursor ({ v: 1, t }) is the newest message time handed out; the next window starts OVERLAP_MS before it (a message the websocket delivers late still comes; ids
// repeat, the caller keeps the ids it has seen), or exactly at it when the last run was cut by --limit (`cut`). The first run looks back FIRST_WINDOW_MS.
//
// Seen on the platform (VALIDATION section 79, 2026-10-29): the store read in the operator's chat tab (107 conversations, 267 messages, the websocket open) and the card read for
// one card and for three in one request.

// CITE main.9fbf18f3.js @11815558 A="/opt/tiger/compile_path/src/ecom/pigeon-im-buyin-pc/src/pages/ChatNPM/store/conversation.ts",e=ne
// CITE main.9fbf18f3.js @11815277 91637:function(A,e,n){"use strict";n.d(e,{N:function(){return m}});var
// CITE main.9fbf18f3.js @11878694 y.emptyCartMap()})),e.A=y}
// CITE main.9fbf18f3.js @11865651 this.currentContacts=A},setContacts:
// CITE main.9fbf18f3.js @11868356 userInfoMap=A.userInfoMap.merge(n.map((function(A){p().f[55]++;var e=(p().s[91]++,A),n=e.pigeonCid,t=e.personalAvatarURI,i=e.serviceName;return p().s[92]++,[A.pigeonCid,{pigeonUid:n,avatarUrl:(0,h.Ay)
// CITE main.9fbf18f3.js @11897691 function E(A){var e;g().f[8]++;var n=(g().s[44]++,null===c.A||void 0===c.A||null===(e=c.A.currentUser)||void 0===e||null===(e=e.customerServiceInfo)||void 0===e?void 0:e.
// CITE main.9fbf18f3.js @11897891 {messageId:A.clientId,content:A.content,createTime:new Date(A.createdAt).getTime(),ext:A.ext,msgType:A.type,sender:A.sender,refMsgInfo:null==A?void 0:A.referenceInfo,indexInConversation:A.indexInConversation,flightStatus:A.flightStatus,isFromService:A.sender===n,rawMessage:A}}fun
// CITE main.9fbf18f3.js @6173073 l=a.userInfoMap,Q=(Xv().s[14]++,Xv().b[2][0]++,(null==c?void 0:c.pigeonUid)&&(Xv().b[2][1]++,null===(e=l.get(null==c?void 0:c.pigeonUid))||void 0===e?void 0:e.outerId)||(Xv().b[2][2]++,""));Xv().s[15]
// CITE main.9fbf18f3.js @3436711 !==(s=I.headers)&&void 0!==s?s:{}};this.mixWebsocket=new Q(u,(A=>this.frontierBizMessage$.next(A)),B.bizServiceId);const E=Object.assign(Object.assign(Object.assign({},u),{sharkAppName:null===(c=A.sharkOption)||void 0===c?void 0:c.appName,sharkPriorit
// CITE main.9fbf18f3.js @3435215 isOpen(){return void 0!==this.ws&&this.ws.readyState===WebSocket.OPEN}close(){this.ws&&(this.ws.onmessage=null,this.ws.close()),th
// CITE main.9fbf18f3.js @786063 A.MessageVisible="s:visible",A.MessageInvisible="s:invisible",
// CITE main.9fbf18f3.js @5817021 "true"===(null==o||null===(A=o.ext)||void 0===A?void 0:A["s:is_recalled"])?(Kp().b[1][0]++,Kp().s[16]++,BE):(K
// CITE main.9fbf18f3.js @5817189 "card"===p?(Kp().b[3][0]++,Kp().s[19]++,Q=null===(n=o.ext)||void 0===n?void 0:n.card_type,Kp().s[20]++,null!==(Kp().b[4][0]++,t=Gp[(Kp().b[5][0]++,Q||(Kp().b[5]
// CITE main.9fbf18f3.js @5813225 text:tE,video:Tu,has_quote:lE,hong_bao:dE,voice_call:dE,video_call:hE,un_know:tE,emoticons:au,file_image:Vu,goods_card:uI,file:HE,invite_card:dh,alliance_invite_card:xd,alliance_collaboration_card:xd,contact_card:function(A){var e,n=A.message;lp().f[
// CITE main.9fbf18f3.js @5813425 contact_card:function(A){var e,n=A.message;lp().f[5]++;var t=(lp().s[17]++,JSON.parse((lp().b[11][0]++,(null===(e=n.ext)||void 0===e?void 0:e.biz_ext)||(lp().b[11][1]++,"{}"))).card_id),o=(lp().s[18]+
// CITE main.9fbf18f3.js @5813878 (A={card_ids:[t],card_type:gd.ContactCard},ad().f[0]++,ad().s[2]++,ld.post("/connection/pc/im/card/msgs",A,{headers:{"Content-Type":"application/json"}})).then(
// CITE main.9fbf18f3.js @5814124 e=A[t])||void 0===e?void 0:e.contact_info);lp().s[25]++,c((lp().b[12][0]++,a||(lp().b[12][1]++,{}))),lp().s[26]++,E(!Boo
// CITE main.9fbf18f3.js @5643547 gd=function(A){return A[A.InviteCard=0]="InviteCard",A[A.ContactCard=1]="ContactCard",A}({});va
// CITE main.9fbf18f3.js @5772586 n=A.replace(/(\d{3})\d{4}(\d{4})/,"$1****$2")):(lp().b[0][1]++,lp().s[3]++,n=A.replace(/(.+)(.{4})$/,"$1****")),lp().s[4]++,n}(n,t
// CITE main.9fbf18f3.js @5774504 function(A){yd.apply(this,arguments)}({card_id:o,contact_types:[t]}),l
// CITE main.9fbf18f3.js @5646091 ld.post("/connection/pc/im/contact/view",e,{headers:{"Content-Type":"application/json"}}))

import { CdpConnection, cdpEndpoint, evaluate, listPages, pageWsUrl } from '../../cdp.mjs';
import { DyError, EXIT, authRequired, usageError } from '../../errors.mjs';
import { planIdentityCheck } from '../../identity-guard.mjs';
import { readJson, schemaMismatch } from '../../read.mjs';
import { buildRequest } from '../../request.mjs';
import { SITES, isLoginUrl } from '../../sites.mjs';
import { makeTransport } from '../request-options.mjs';
import { TRANSPORT_HELP, TRANSPORT_OPTIONS } from '../../transports.mjs';

export const options = {
    after: { type: 'string' }, limit: { type: 'string' }, names: { type: 'boolean' }, ...TRANSPORT_OPTIONS, 'no-open': { type: 'boolean' }, out: { type: 'string' },
};

const SITE = SITES.buyin;
export const CHAT_PATH = '/mpa/pigeonIM';
export const STORE_SOURCE = 'pigeon-im-buyin-pc/src/pages/ChatNPM/store/conversation.ts';
export const STORE_MODULE = '91637'; // the store's module in main.9fbf18f3.js; another build is looked up by STORE_SOURCE
export const KNOWN_BUILD = 'main.9fbf18f3.js';
export const CARD_PATH = '/connection/pc/im/card/msgs';
export const CONTACT_CARD_TYPE = 1; // gd.ContactCard
export const MAX_LIMIT = 50;
export const FIRST_WINDOW_MS = 24 * 3600 * 1000;
export const OVERLAP_MS = 30 * 60 * 1000;
export const CONTACT_MAX_AGE_MS = 24 * 3600 * 1000;
export const CONTACT_BATCH = 20;
export const MESSAGES_MAX = 50;
export const TEXT_MAX = 2000;
const CURSOR_MAX = 4000;
const CONTACT_MAX = 64;
const NICKNAME_MAX = 64;
const SERVER_ID = /^\d{1,30}$/;
const CONVERSATION_ID = /^[A-Za-z0-9_:.@=+/-]{1,128}$/;
const CARD_ID = /^\d{1,30}$/;
const EARLIEST = Date.UTC(2020, 0, 1);

export const help = `dy buyin im-inbox — the creators' 百应 private messages, as the shop's open chat page holds them (read only)

  --after <cursor>     the "cursor" of the last run, as it was printed (JSON, at most ${CURSOR_MAX} characters); without it the window is the last ${FIRST_WINDOW_MS / 3600000} hours
  --limit <n>          at most this many conversations (1 to ${MAX_LIMIT}, default ${MAX_LIMIT}), the oldest activity first; a cut run says so and the next one goes on from there
  --names              also print the creators' nicknames as the page shows them (default: not printed)
  --no-open            do not open a background 百应 tab for the card read when no other 百应 tab is open
${TRANSPORT_HELP}  --out <file>         write the JSON result to a file

Needs the 百应 chat page (${CHAT_PATH}, 精选联盟私信) open and logged in in Chrome-Debug: the messages are read from the page's own store, and only while its IM websocket is
open (no IM request is sent; the tab is not clicked, navigated or reloaded; nothing is marked read). The creators' contact cards of the last ${CONTACT_MAX_AGE_MS / 3600000} hours are read
with the request the page makes when it shows one (POST ${CARD_PATH}, ${CONTACT_BATCH} cards a request), never with the view the copy icon reports.
Rows: { conversationId, creator: { buyinId, nickname? }, messages: [{ id, at (ms), from: creator | shop, kind: text | card | contact | other, text, card?, cardId?, contact? }] };
contact is { wechat?, phone? } in full, from the card read, or { unavailable: true, why: older | not-answered | read-failed | no-card-id }. Platform notices shown to one side, hidden, recalled and third-party messages are left out and counted.
Requests: one identity read first with --expect-*, one card read per ${CONTACT_BATCH} contact cards; nothing else. The page has no 抖音号 for a creator.
`;

// ------------------------------------------------------------------------------------------------------------------ the page

/**
 * Runs inside the chat tab. Must stay self-contained: it is sent as source text. Finds the page's conversation store (the webpack module whose source is STORE_SOURCE: the known id
 * first, every module only when that one is not it), checks its shape, and copies out what the command needs — no page method is called but the module lookup itself. The
 * logged-in account's IM id and the creators' IM ids stay in the page: `side` is worked out here.
 */
export function chatPageSnapshot(p) {
    const str = (v) => (v === undefined || v === null ? '' : String(v));
    const build = [...document.scripts].map((s) => s.src).filter((s) => /\/pigeon_im\/platform_web\/static\/js\/main\.[0-9a-f]+\.js$/.test(s)).map((s) => s.split('/').pop())[0] || '';
    const base = { page: location.pathname, build };
    const chunk = window.webpackChunkpigeon_im_template;
    if (!chunk || typeof chunk.push !== 'function') return { ok: false, why: 'no-webpack', ...base };
    let req = null;
    chunk.push([[Symbol('dy-im-inbox')], {}, (r) => { req = r; }]);
    if (typeof req !== 'function' || !req.m) return { ok: false, why: 'no-require', ...base };
    const sourceOf = (id) => { try { return Function.prototype.toString.call(req.m[id]); } catch (e) { return ''; } };
    let id = req.m[p.storeModule] && sourceOf(p.storeModule).includes(p.storeSource) ? p.storeModule : null;
    if (id === null) id = Object.keys(req.m).find((k) => sourceOf(k).includes(p.storeSource)) ?? null;
    if (id === null) return { ok: false, why: 'no-store-module', ...base };
    let store = null;
    try { store = req(id).A; } catch (e) { return { ok: false, why: 'store-threw', ...base }; }
    const seq = (m) => (m && typeof m.valueSeq === 'function' ? m.valueSeq().toArray() : null);
    const user = store && store.currentUser;
    const me = str(user && user.customerServiceInfo && user.customerServiceInfo.pigeonCid);
    const contacts = seq(store && store.currentContacts);
    if (!contacts || !store.userInfoMap || typeof store.userInfoMap.get !== 'function' || !me) return { ok: false, why: 'store-shape', storeModule: id, ...base };
    const mix = store.imSdkInstance && store.imSdkInstance.pigeonImSdk && store.imSdkInstance.pigeonImSdk.pigeonWebsocket && store.imSdkInstance.pigeonImSdk.pigeonWebsocket.mixWebsocket;
    const ws = mix && mix.ws;
    const conversations = contacts.map((c) => {
        const u = store.userInfoMap.get(c.pigeonUid) || {};
        const peer = str(c.pigeonUid);
        const messages = (seq(c.messages) || (Array.isArray(c.messages) ? c.messages : [])).map((m) => {
            const e = (m && m.ext) || {};
            const sender = str(m.sender);
            return {
                serverId: str(m.rawMessage && m.rawMessage.serverId), at: Number(m.createTime) || 0,
                side: m.isFromService === true ? 'shop' : (peer !== '' && sender === peer ? 'creator' : 'other'),
                type: str(e.type), cardType: str(e.card_type), notice: str(e['s:visible']) !== '', hidden: str(e['s:invisible']).includes(me), recalled: e['s:is_recalled'] === 'true',
                content: typeof m.content === 'string' ? m.content.slice(0, p.textMax) : '', bizExt: typeof e.biz_ext === 'string' ? e.biz_ext.slice(0, 4000) : '',
            };
        });
        return { conversationId: str(c.conversationId), buyinId: str(u.outerId), nickname: str(u.screenName).slice(0, 200), messages };
    });
    return {
        ok: true, storeModule: id, wsOpen: Boolean(ws && ws.readyState === WebSocket.OPEN), wsState: ws ? ws.readyState : null,
        shopId: str(user.ext && user.ext.shopId), conversations, ...base,
    };
}

/** The chat tabs of 百应 in Chrome-Debug (a login page is reported, not used). */
async function findChatTab(endpoint, list) {
    const pages = (await list(endpoint)).filter((p) => p.type === 'page');
    const onSite = pages.filter((p) => { try { return new URL(p.url).origin === SITE.origin; } catch { return false; } });
    const chats = onSite.filter((p) => new URL(p.url).pathname.startsWith(CHAT_PATH));
    if (chats.length === 0) {
        if (onSite.some((p) => isLoginUrl(p.url))) throw authRequired('NOT_LOGGED_IN', `the ${SITE.label} tab is on a login page; nothing was read`, `Log in to ${SITE.label} in Chrome-Debug, open 精选联盟私信 (${CHAT_PATH}), then re-run.`);
        throw new DyError('NO_CHAT_TAB', `no ${SITE.label} chat page (${CHAT_PATH}) is open in Chrome-Debug; nothing was read`,
            { hint: `Open 百应 → 精选联盟私信 in Chrome-Debug and leave the tab open: this command reads it and never opens or reloads it.` });
    }
    return { tab: chats[0], chatTabs: chats.length };
}

/** The real chat page: one evaluation of chatPageSnapshot over a connection of its own, closed at once. */
export const chatPage = {
    list: (endpoint) => listPages(endpoint),
    async snapshot(endpoint, tab, params) {
        const conn = await CdpConnection.open(pageWsUrl(endpoint, tab.id));
        try {
            return await evaluate(conn, `(${chatPageSnapshot.toString()})(${JSON.stringify(params)})`, { timeoutMs: 20000 });
        } finally {
            conn.close();
        }
    },
};

/** What a snapshot that is not usable means: the page's code changed (1), or its IM connection is down (1). */
function snapshotProblem(snap) {
    if (!snap || typeof snap !== 'object') return new DyError('PAGE_CHANGED', 'the chat page answered nothing readable; nothing was read');
    if (!snap.ok) {
        return new DyError('PAGE_CHANGED', `the chat page's code is not the one this command was built on (${snap.why}; page script ${snap.build || 'unknown'}, built on ${KNOWN_BUILD}); nothing was read`,
            { hint: 'Nothing was concluded. Fetch the chat page\'s scripts again and find the conversation store (STORE_SOURCE) before using this command.' });
    }
    if (!snap.wsOpen) {
        return new DyError('CHAT_OFFLINE', `the chat page's IM connection is not open (websocket state ${snap.wsState ?? 'none'}): what it holds may be old; nothing was returned`,
            { hint: 'Reload the 精选联盟私信 tab in Chrome-Debug (the operator does: this command never reloads it), then re-run.' });
    }
    return null;
}

// ------------------------------------------------------------------------------------------------------------------ the options

/** --after: the cursor a run printed — { v: 1, t (ms), cut? } — or null. Not JSON or not an object: a usage error; another version: a fresh window (said). */
export function parseCursor(raw, note = () => {}) {
    if (raw === undefined) return null;
    if (String(raw).length > CURSOR_MAX) throw usageError(`--after is at most ${CURSOR_MAX} characters`);
    let v;
    try { v = JSON.parse(String(raw)); } catch { throw usageError('--after must be the "cursor" a run printed (JSON)'); }
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw usageError('--after must be the "cursor" a run printed (a JSON object)');
    if (v.v !== 1) {
        note(`note: --after is a cursor of another version (${JSON.stringify(v.v ?? null).slice(0, 20)}); the window starts afresh (the last ${FIRST_WINDOW_MS / 3600000} hours)`);
        return null;
    }
    if (!Number.isSafeInteger(v.t) || v.t < EARLIEST) throw usageError('--after: "t" is not a time in milliseconds');
    if (v.cut !== undefined && typeof v.cut !== 'boolean') throw usageError('--after: "cut" is true or false');
    return { t: v.t, cut: v.cut === true };
}

export function parseLimit(raw) {
    if (raw === undefined) return MAX_LIMIT;
    if (!/^\d{1,3}$/.test(String(raw)) || Number(raw) < 1 || Number(raw) > MAX_LIMIT) throw usageError(`--limit is a whole number from 1 to ${MAX_LIMIT}`);
    return Number(raw);
}

// ------------------------------------------------------------------------------------------------------------------ the messages

const clip = (s, max) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
const DROP = Object.freeze({ notice: 'notice', hidden: 'hidden', recalled: 'recalled', other: 'otherSender', noId: 'noId' });

/** The card's id in ext.biz_ext ({ card_id }: the contact card reads it so), or ''. */
export function cardIdOf(bizExt) {
    try {
        const v = JSON.parse(bizExt || '{}');
        const id = v && typeof v === 'object' ? String(v.card_id ?? '') : '';
        return CARD_ID.test(id) ? id : '';
    } catch {
        return '';
    }
}

/**
 * One message of the page as this command prints it — { id, at, from, kind, text, card?, cardId? } — or { drop: reason }. The kinds follow the page's own renderers (ext.type, and
 * ext.card_type for a card): text; a creator's contact card is "contact" (its values come from the card read); every other card is "card" with its card_type and the page's text
 * for it (an invite card's text is the invite); a picture, a product card and the rest are "other" / "card" with the page's placeholder text.
 */
export function messageOf(m) {
    if (!SERVER_ID.test(m.serverId)) return { drop: DROP.noId };
    if (m.recalled) return { drop: DROP.recalled };
    if (m.notice) return { drop: DROP.notice };
    if (m.hidden) return { drop: DROP.hidden };
    if (m.side !== 'creator' && m.side !== 'shop') return { drop: DROP.other };
    const base = { id: m.serverId, at: m.at, from: m.side };
    const content = clip(String(m.content ?? '').trim(), TEXT_MAX);
    if (m.type === 'text') return { ...base, kind: 'text', text: content };
    if (m.type === 'card') {
        if (m.cardType === 'contact_card') {
            const cardId = cardIdOf(m.bizExt);
            return m.side === 'creator'
                ? { ...base, kind: 'contact', text: '[联系方式卡片]', ...(cardId ? { cardId } : {}) }
                : { ...base, kind: 'card', card: 'contact_card', text: '[我方的联系方式卡片]' };
        }
        return { ...base, kind: 'card', card: m.cardType || 'card', text: content || '[卡片]' };
    }
    if (m.type === 'goods_card') return { ...base, kind: 'card', card: 'goods_card', text: content || '[商品]' };
    return { ...base, kind: 'other', text: content || `[${m.type || '消息'}]` };
}

/**
 * The conversations to return and the next cursor. The window starts at cursor.t - OVERLAP_MS (exactly at cursor.t after a cut run), or FIRST_WINDOW_MS before `now`. A conversation is
 * in it when its newest message (any message the page holds, a notice too) is at or after the start; they are taken the oldest activity first, at most `limit`. The cursor is the newest
 * activity handed out (never earlier than the last one), `cut` when conversations were left for the next run.
 */
export function selectConversations(snap, { cursor, now, limit }) {
    const from = cursor ? cursor.t - (cursor.cut ? 0 : OVERLAP_MS) : now - FIRST_WINDOW_MS;
    const dropped = { notice: 0, hidden: 0, recalled: 0, otherSender: 0, noId: 0 };
    let badId = 0;
    const active = [];
    for (const c of snap.conversations) {
        const newest = Math.max(0, ...c.messages.map((m) => m.at));
        if (newest < from) continue;
        if (!CONVERSATION_ID.test(c.conversationId)) { badId += 1; continue; }
        active.push({ c, newest });
    }
    active.sort((a, b) => a.newest - b.newest || (a.c.conversationId < b.c.conversationId ? -1 : 1));
    const picked = active.slice(0, limit);
    const conversations = picked.map(({ c }) => {
        const messages = [];
        for (const raw of c.messages) {
            const m = messageOf(raw);
            if (m.drop) dropped[m.drop] += 1; else messages.push(m);
        }
        messages.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
        return { conversationId: c.conversationId, buyinId: /^\d{1,30}$/.test(c.buyinId) ? c.buyinId : '', nickname: c.nickname, messages: messages.slice(-MESSAGES_MAX) };
    });
    const cut = active.length > picked.length;
    const t = Math.max(cursor?.t ?? 0, picked.length ? picked[picked.length - 1].newest : (cursor ? 0 : from));
    return { conversations, cursor: { v: 1, t, ...(cut ? { cut: true } : {}) }, from, active: active.length, cut, dropped, badId };
}

// ------------------------------------------------------------------------------------------------------------------ the contact cards

export const contactRequest = (cardIds) => buildRequest({ site: SITE, path: CARD_PATH, method: 'POST', body: { card_ids: cardIds, card_type: CONTACT_CARD_TYPE }, bodyType: 'json' });

const valueOf = (v, what, field) => {
    if (v === undefined || v === null || v === '') return undefined;
    if (typeof v !== 'string') throw schemaMismatch(what, `"${field}" is a ${typeof v}, not a text`);
    const s = v.trim();
    return s === '' ? undefined : clip(s, CONTACT_MAX);
};

/**
 * The card read's answer as the page reads it: data[card_id].contact_info { phone, wechat, card_text }. A Map card id → { wechat?, phone?, cardText? } of the cards it answered; a card
 * it does not answer is left out (its message says so); data not an object, an entry or contact_info not an object, a value not a text: SCHEMA_MISMATCH.
 */
export function readContacts(json, cardIds, what) {
    const data = json?.data;
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw schemaMismatch(what, `"data" is ${data === null ? 'null' : Array.isArray(data) ? 'a list' : typeof data}, not an object`);
    const out = new Map();
    for (const id of cardIds) {
        if (data[id] === undefined || data[id] === null) continue;
        const info = data[id]?.contact_info;
        if (!data[id] || typeof data[id] !== 'object' || !info || typeof info !== 'object' || Array.isArray(info)) throw schemaMismatch(what, `card ${id} has no "contact_info" object`);
        const wechat = valueOf(info.wechat, what, 'wechat');
        const phone = valueOf(info.phone, what, 'phone');
        const cardText = valueOf(info.card_text, what, 'card_text');
        out.set(id, { ...(wechat ? { wechat } : {}), ...(phone ? { phone } : {}), ...(cardText ? { cardText } : {}) });
    }
    return out;
}

// ------------------------------------------------------------------------------------------------------------------ the command

export async function run(opts, ctx) {
    const cursor = parseCursor(opts.after, ctx.note);
    const limit = parseLimit(opts.limit);
    const names = opts.names === true;
    const now = (ctx.now ?? Date.now)();
    const page = ctx.chatPage ?? chatPage;
    const endpoint = cdpEndpoint(ctx.env);
    // Parsed before anything is opened: a malformed --expect-* is a usage error with nothing read (makeTransport parses it again and asks the platform).
    const expectedShop = planIdentityCheck(SITE, opts, ctx)?.expected?.shopId;

    // The identity read comes first, as in every command (and --transport http is refused here); the chat tab is looked for after it.
    const t = await makeTransport(SITE, opts, ctx);
    try {
        const { tab, chatTabs } = await findChatTab(endpoint, page.list);
        if (chatTabs > 1) ctx.note?.(`note: ${chatTabs} 百应 chat tabs are open; the first one Chrome lists is read`);
        const snap = await page.snapshot(endpoint, tab, { storeModule: STORE_MODULE, storeSource: STORE_SOURCE, textMax: TEXT_MAX });
        const problem = snapshotProblem(snap);
        if (problem) throw problem;
        // The chat page holds the login it was opened with: a tab left open across a change of login would answer for another shop.
        if (expectedShop !== undefined && snap.shopId !== String(expectedShop)) {
            throw new DyError('IDENTITY_MISMATCH', 'the chat page is logged in as another shop than the one expected; nothing was returned', {
                exitCode: EXIT.IDENTITY, hint: 'Reload the 精选联盟私信 tab after logging in to the expected shop (the operator does), then re-run.',
            });
        }
        if (snap.build !== KNOWN_BUILD) ctx.note?.(`note: the chat page runs ${snap.build || 'an unknown script'}, not ${KNOWN_BUILD}; its store was found by its source path`);
        const picked = selectConversations(snap, { cursor, now, limit });

        const cards = [];
        for (const c of picked.conversations) {
            for (const m of c.messages) if (m.kind === 'contact' && m.cardId && now - m.at <= CONTACT_MAX_AGE_MS && !cards.includes(m.cardId)) cards.push(m.cardId);
        }
        // A card read that fails is not the inbox failing: its cards say `unavailable` and the messages go out. A wall (76), a login gone (77) or another shop (79) stops the run.
        const contacts = new Map();
        const failed = new Set();
        let cardError = null;
        for (let i = 0; i < cards.length; i += CONTACT_BATCH) {
            const batch = cards.slice(i, i + CONTACT_BATCH);
            const what = `联系方式卡片 (${i + 1}-${i + batch.length} of ${cards.length})`;
            try {
                for (const [id, v] of readContacts(await readJson(t, SITE, contactRequest(batch), { what }), batch, what)) contacts.set(id, v);
            } catch (err) {
                if (!(err instanceof DyError) || [EXIT.RISK, EXIT.AUTH, EXIT.IDENTITY, EXIT.INTERRUPTED].includes(err.exitCode)) throw err;
                for (const id of batch) failed.add(id);
                cardError ??= err.message;
                ctx.note?.(`note: ${err.message}; those cards are marked unavailable`);
            }
        }
        const contactOf = (m) => {
            if (!m.cardId) return { unavailable: true, why: 'no-card-id' };
            if (contacts.has(m.cardId)) return contacts.get(m.cardId);
            if (failed.has(m.cardId)) return { unavailable: true, why: 'read-failed' };
            return cards.includes(m.cardId) ? { unavailable: true, why: 'not-answered' } : { unavailable: true, why: 'older' };
        };

        let messages = 0;
        const conversations = picked.conversations.map((c) => {
            messages += c.messages.length;
            return {
                conversationId: c.conversationId,
                creator: { ...(c.buyinId ? { buyinId: c.buyinId } : {}), ...(names && c.nickname ? { nickname: clip(c.nickname.trim(), NICKNAME_MAX) } : {}) },
                messages: c.messages.map((m) => {
                    if (m.kind !== 'contact') return m;
                    const { cardText, ...contact } = contactOf(m);
                    return { ...m, ...(cardText ? { text: `[联系方式卡片] ${cardText}` } : {}), contact };
                }),
            };
        });
        return {
            result: {
                site: SITE.id, command: 'im-inbox', conversations, cursor: picked.cursor,
                summary: {
                    inPage: snap.conversations.length, active: picked.active, returned: conversations.length, cut: picked.cut, messages, dropped: picked.dropped,
                    ...(picked.badId ? { badConversationIds: picked.badId } : {}), contactCards: cards.length, contactsRead: contacts.size,
                    ...(cardError ? { contactReadError: cardError } : {}), windowFrom: picked.from,
                },
                page: { script: snap.build, storeModule: snap.storeModule, websocket: 'open' },
                requests: typeof t.requests === 'number' ? t.requests : undefined,
            },
        };
    } finally {
        t.close();
    }
}

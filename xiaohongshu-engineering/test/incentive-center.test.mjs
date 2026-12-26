// 激励中心 (`incentive-center`), against a simulated platform shaped like the real answers of 2026-10-13 (the field names, the texts for numbers, the window of whole Beijing days ending
// yesterday, the account list without a default, the four task cards with their 0 times and a task with no buttons), every value made up. Asserted: what is sent (the page's four
// requests, the keys on the wire, signed as sellerark), the strict reading, the window checks and the comparison of the three windows, what is withheld, the usage errors, and that the
// two writes of the page are not reads.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpTransport } from '../src/http.mjs';
import { isReadRequest } from '../src/read-guard.mjs';
import { addDays, beijingDayEnd, beijingDayStart, todayInShanghai } from '../src/dates.mjs';
import {
    ACTIONS, CARD_TYPES, DEFAULT_WINDOW, EFFECT_FIELDS, EMPTY_TEXT, FACE_TEXT, INCENTIVE_APP, PATHS, REQUESTS, TASK_CHANNEL, WINDOWS, compareWindows, effectBody, readAccounts, readCards,
    readEffect, readTasks, shownNumber, specOf, stamp,
} from '../src/ark/incentive-center.mjs';
import { fromWire } from '../src/ark/wire-case.mjs';
import * as cmd from '../src/commands/incentive-center.mjs';
import { cli } from './support/cli.mjs';
import { NOW, mismatch, ok, session, usage } from './support/http-harness.mjs';

const NOW_MS = NOW.getTime();           // Beijing 2026-10-08 14:35:50
const DAY = 86400 * 1000;
const YESTERDAY = addDays(todayInShanghai(NOW), -1);         // 2026-10-07

// ── the simulated answers (wire keys, snake_case) ──

const windowFor = (days, nowMs = NOW_MS) => {
    const end = addDays(todayInShanghai(new Date(nowMs)), -1);
    return { start_time: beijingDayStart(addDays(end, -(days - 1))), end_time: beijingDayEnd(end) };
};
const cardRow = (type, over = {}) => ({ card_type: type, unused_count: 0, total_unused_quota: 0, card_logo_url: `https://img.example/card-${type}`, ...over });
const CARDS = () => ({ cards: [cardRow(1), cardRow(2)], total_unused_count: 0 });
const metricRow = (type, over = {}) => ({ card_type: type, used_card_count: '0', extra_exposure: '0', extra_visit_user: '0', extra_gmv: '0', ...over });
const effectData = (days, { rows, nowMs } = {}) => ({ effect: { ...windowFor(days, nowMs), metric_list: rows ?? [metricRow(1), metricRow(2)] } });
const NICK = 'ACCOUNT NICK ONE';
const CUSER = 'CUSERID0123456789abcdefAAA';
const AVATAR = 'https://img.example/avatar-one';
const ACCOUNTS = () => ({ accounts: [{ avatar: AVATAR, c_user_id: CUSER, name: NICK }] });
const taskRow = (scene, over = {}) => ({
    scene, title: `任务 ${scene}`, task_cover_url: `https://img.example/cover-${scene}`, activity_brief: `简介 ${scene}`, activity_start_time: beijingDayStart('2026-09-02'), activity_end_time: beijingDayEnd('2026-10-02'),
    max_reward_quota: '1200', claimed_reward_quota: '0', claimable_card_count: 0, claimable_live_card_count: 0, claimable_note_card_count: 0,
    action_info: [{ variant: 'default', action: 'link', label: '去参与', target: '/app-system/home' }], ...over,
});
const TASKS = () => ({
    response: { success: true },
    cards: [
        taskRow('PLAN_A'),
        taskRow('PERMANENT_B', { activity_start_time: 0, activity_end_time: 0, max_reward_quota: '3万', action_info: [{ variant: 'default', action: 'link', label: '去参与', target: '/app-x/y?sellerId=SELLER0123456789&b=1' }] }),
        taskRow('NOTE_CENTER', { activity_start_time: 0, activity_end_time: 0, max_reward_quota: '800' }),
        taskRow('RANKING_D', { action_info: [], max_reward_quota: '20万' }),
    ],
    total: 4,
});

/** The platform. cfg.<name> overrides an answer (a function gets the request entry). */
function platform(cfg = {}) {
    const pick = (v, d, r) => (typeof v === 'function' ? v(r) : v ?? d);
    return (r) => {
        const key = `${r.method} ${r.pathname}`;
        if (key === `POST ${PATHS.cards}`) return ok(pick(cfg.cards, CARDS(), r));
        if (key === `POST ${PATHS.effect}`) {
            const days = Number(String(r.body?.range_day ?? '').replace('d', ''));
            return ok(pick(cfg.effect, effectData(days), r));
        }
        if (key === `POST ${PATHS.accounts}`) return ok(pick(cfg.accounts, ACCOUNTS(), r));
        if (key === `POST ${PATHS.tasks}`) return ok(pick(cfg.tasks, TASKS(), r));
        throw new Error(`unexpected request ${key}`);
    };
}

/** A harness whose transport records the (request, opts) pair — the app each request is signed as. */
function harness(handler) {
    const seen = [];
    const calls = [];
    const notes = [];
    const inner = new HttpTransport({
        session, note: () => {},
        send: async (r) => {
            const u = new URL(r.url);
            const entry = { method: r.method, pathname: u.pathname, search: u.search, rawBody: r.body ?? null, headers: r.headers, body: r.body ? JSON.parse(r.body) : null, query: Object.fromEntries(u.searchParams) };
            seen.push(entry);
            return { statusCode: 200, headers: {}, body: JSON.stringify(handler(entry)) };
        },
    });
    const transport = { request: (request, opts) => { calls.push({ method: request.method, url: request.url, app: opts?.app }); return inner.request(request, opts); }, close() {} };
    const ctx = { env: {}, now: () => NOW, note: (m) => notes.push(m), transportFactory: () => transport };
    return { ctx, seen, calls, notes };
}
async function run(opts, cfg = {}) {
    const h = harness(platform(cfg));
    const out = await cmd.run(opts, h.ctx);
    return { out, h, r: out.result };
}
const paths = (h) => h.seen.map((x) => `${x.method} ${x.pathname}`);

// ════════ requests ════════

test('the requests are the page\'s four, with the keys on the wire as its request layer writes them; specOf hands out fresh objects', () => {
    assert.deepEqual(REQUESTS.cards, { method: 'POST', path: '/api/edith/seller/incentive/list_cards' });
    assert.deepEqual(REQUESTS.accounts, { method: 'POST', path: '/api/edith/seller/incentive/list_reward_accounts' });
    assert.deepEqual(REQUESTS.effect, { method: 'POST', path: '/api/edith/seller/incentive/get_effect' });
    assert.deepEqual(REQUESTS.tasks, { method: 'POST', path: '/api/edith/seller/incentive/list_tasks', body: { channel: 'pc' } });
    for (const r of Object.values(REQUESTS)) assert.ok(Object.isFrozen(r));
    // the page calls list_cards and list_reward_accounts with `void 0`: no body at all
    assert.equal('body' in specOf('cards'), false);
    assert.equal('body' in specOf('accounts'), false);
    assert.deepEqual(specOf('effect'), { method: 'POST', body: { range_day: '7d' } });
    assert.deepEqual(specOf('effect', { days: 1 }), { method: 'POST', body: { range_day: '1d' } });
    assert.deepEqual(specOf('effect', { days: 30 }), { method: 'POST', body: { range_day: '30d' } });
    assert.deepEqual(specOf('tasks'), { method: 'POST', body: { channel: 'pc' } });
    const a = specOf('tasks');
    a.body.channel = 'app';
    assert.deepEqual(specOf('tasks').body, { channel: 'pc' });
    assert.throws(() => specOf('nope'), /no such request: nope/);
    assert.deepEqual(WINDOWS, { 1: '1d', 7: '7d', 30: '30d' });
    assert.equal(DEFAULT_WINDOW, 7);
    assert.equal(TASK_CHANNEL, 'pc');
    assert.equal(INCENTIVE_APP, 'sellerark');
    // a window the page has no tab for is not sent
    for (const bad of [0, 2, 14, 90, '7d', 'all', undefined, NaN]) assert.throws(() => effectBody(bad), (e) => usage(e), String(bad));
    assert.throws(() => effectBody('constructor'), usage);
});

test('every request is a registered read, with the page\'s body; the page\'s own writes and the claimable-card search of another front end are not reads', () => {
    for (const [name, r] of Object.entries(REQUESTS)) {
        const body = specOf(name).body === undefined ? null : JSON.stringify(specOf(name).body);
        assert.equal(isReadRequest(r.method, r.path, body), true, name);
    }
    for (const p of [
        '/api/edith/seller/incentive/claim_activity_traffic_card',          // the 领取 button
        '/api/edith/seller/incentive/save_default_reward_acount',           // sent by the page whenever the account select changes
        '/api/edith/seller/star_partner/claim_activity_traffic_card',
        '/api/edith/seller/incentive/search_traffic_reward_info',           // noteark's, not this page's
        '/api/edith/seller/leapup/pre_assign_reward_traffic',
    ]) {
        assert.equal(isReadRequest('POST', p, '{}'), false, p);
        assert.equal(isReadRequest('POST', p, null), false, p);
    }
    // the wire names are the page's camelCase names, put through its request layer: the page's reading of an answer is the same layer the other way
    const page = fromWire({ total_unused_count: 1, cards: [{ card_type: 1, unused_count: 1, total_unused_quota: 5, card_logo_url: 'x' }] });
    assert.deepEqual(page, { totalUnusedCount: 1, cards: [{ cardType: 1, unusedCount: 1, totalUnusedQuota: 5, cardLogoUrl: 'x' }] });
    const eff = fromWire({ effect: { start_time: 1, end_time: 2, metric_list: [metricRow(1)] } });
    assert.deepEqual(Object.keys(eff.effect.metricList[0]).sort(), ['cardType', 'extraExposure', 'extraGmv', 'extraVisitUser', 'usedCardCount']);
    const acc = fromWire({ accounts: [{ c_user_id: 'u', name: 'n', avatar: 'a' }], default_c_user_id: 'u' });
    assert.deepEqual([Object.keys(acc), Object.keys(acc.accounts[0]).sort()], [['accounts', 'defaultCUserId'], ['avatar', 'cUserId', 'name']]);
    const task = fromWire(TASKS().cards[0]);
    assert.deepEqual(Object.keys(task).sort(), ['actionInfo', 'activityBrief', 'activityEndTime', 'activityStartTime', 'claimableCardCount', 'claimableLiveCardCount', 'claimableNoteCardCount',
        'claimedRewardQuota', 'maxRewardQuota', 'scene', 'taskCoverUrl', 'title']);
});

// ════════ list_cards ════════

test('cards: an account with no card shows the empty block (the page\'s rule), the types are the page\'s dictionary, and the face values are the tooltip\'s', () => {
    const r = readCards(CARDS());
    assert.equal(r.totalUnusedCount, 0);
    assert.deepEqual(r.cards.map((c) => [c.cardType, c.name, c.knownToPage, c.unusedCount, c.totalUnusedQuota, c.faceExposure, c.quotaCheck, c.hasLogo]),
        [[1, '直播流量卡', true, 0, 0, 1000, 'vacuous', true], [2, '笔记流量卡', true, 0, 0, 500, 'vacuous', true]]);
    assert.deepEqual(r.pageShows, { section: 'empty', text: EMPTY_TEXT, button: '参与活动领激励 (opens the activity page)' });
    assert.equal(r.faceValueText, FACE_TEXT);
    assert.equal(r.nonVacuousQuotaChecks, 0, 'every count is 0: the quota check is vacuous and says so');
    assert.deepEqual([r.sumOfCards, r.totalIsSumOfCards, r.duplicateTypes, r.cardsWithAnUnknownType], [0, true, [], []]);
    assert.deepEqual(CARD_TYPES[1], { key: 'live', name: '直播流量卡', faceExposure: 1000 });
});

test('cards: a count above 0 shows the card section; the quota is held to count × face; the total is held to the cards; an unknown type is named, not dropped', () => {
    const r = readCards({ total_unused_count: 3, cards: [cardRow(1, { unused_count: 2, total_unused_quota: 2000 }), cardRow(2, { unused_count: 1, total_unused_quota: 500 }), cardRow(9, { unused_count: 0, total_unused_quota: 0 })] });
    assert.deepEqual(r.pageShows, { section: 'cards', shown: ['直播流量卡', '笔记流量卡'], button: '去使用 (opens 直播中控台 / 笔记管理)' });
    assert.equal(r.nonVacuousQuotaChecks, 2);
    assert.deepEqual(r.cards.map((c) => c.quotaCheck), ['holds', 'holds', 'unknown_type']);
    assert.deepEqual([r.sumOfCards, r.totalIsSumOfCards, r.cardsWithAnUnknownType], [3, true, [9]]);
    assert.equal(r.cards[2].name, null);
    assert.equal(r.cards[2].faceExposure, null);
    const off = readCards({ total_unused_count: 5, cards: [cardRow(1, { unused_count: 2, total_unused_quota: 1999 })] });
    assert.deepEqual([off.totalIsSumOfCards, off.cards[0].quotaCheck, off.nonVacuousQuotaChecks], [false, 'fails', 1]);
    // a quota with no card behind it fails the check too, and is not a "non-vacuous" one (the face value is not what it says)
    const ghost = readCards({ total_unused_count: 0, cards: [cardRow(2, { unused_count: 0, total_unused_quota: 500 })] });
    assert.deepEqual([ghost.cards[0].quotaCheck, ghost.nonVacuousQuotaChecks], ['fails', 0]);
    assert.deepEqual(readCards({ total_unused_count: 0, cards: [cardRow(1), cardRow(1)] }).duplicateTypes, [1]);
    assert.deepEqual(readCards({ total_unused_count: 0, cards: [] }).cards, [], 'a present empty list is an empty result');
    const extra = readCards({ total_unused_count: 0, cards: [cardRow(1, { novelty: 1 })] });
    assert.deepEqual(extra.cards[0].extraFields, ['novelty']);
    assert.equal(readCards({ total_unused_count: 0, cards: [cardRow(1, { card_logo_url: '' })] }).cards[0].hasLogo, false);
    assert.equal(readCards({ total_unused_count: 0, cards: [{ card_type: 1, unused_count: 0, total_unused_quota: 0 }] }).cards[0].hasLogo, false);
    // a type the dictionary does not have is looked up as an own key only
    assert.equal(readCards({ total_unused_count: 0, cards: [cardRow(0)] }).cards[0].knownToPage, false);
});

test('cards: a missing list or count, a text where a count is, a negative or fractional count are SCHEMA_MISMATCH; a missing list is not an empty result', () => {
    const bad = (data, re) => assert.throws(() => readCards(data), (e) => mismatch(e) && (!re || re.test(e.message)));
    bad(null);
    bad([]);
    bad({ cards: [] }, /total_unused_count/);
    bad({ total_unused_count: 1 }, /cards/);
    bad({ total_unused_count: 0, cards: null }, /cards/);
    bad({ total_unused_count: '0', cards: [] }, /total_unused_count/);
    bad({ total_unused_count: -1, cards: [] }, /total_unused_count/);
    bad({ total_unused_count: 0, cards: [null] });
    bad({ total_unused_count: 0, cards: [cardRow(1, { card_type: '1' })] }, /card_type/);
    bad({ total_unused_count: 0, cards: [cardRow(1, { unused_count: undefined })] }, /unused_count/);
    bad({ total_unused_count: 0, cards: [cardRow(1, { unused_count: 1.5 })] }, /unused_count/);
    bad({ total_unused_count: 0, cards: [cardRow(1, { total_unused_quota: -5 })] }, /total_unused_quota/);
    bad({ total_unused_count: 0, cards: [cardRow(1, { total_unused_quota: '0' })] }, /total_unused_quota/);
});

test('a list the platform left out is an empty result only against a total of 0 — cards and tasks', async () => {
    const none = readCards({ total_unused_count: 0 });
    assert.deepEqual([none.cards, none.cardsKeyOmitted, none.totalUnusedCount, none.pageShows.section], [[], true, 0, 'empty']);
    assert.equal(readCards(CARDS()).cardsKeyOmitted, false);
    assert.equal(readCards({ total_unused_count: 0, cards: [] }).cardsKeyOmitted, false, 'an empty list that is there is not an omitted one');
    assert.throws(() => readCards({ total_unused_count: 3 }), (e) => mismatch(e) && /cards/.test(e.message));
    const tasks = readTasks({ response: { success: true }, total: 0 }, { nowMs: NOW_MS });
    assert.deepEqual([tasks.cards, tasks.cardsKeyOmitted, tasks.total, tasks.count, tasks.complete], [[], true, 0, 0, true]);
    assert.equal(readTasks(TASKS(), { nowMs: NOW_MS }).cardsKeyOmitted, false);
    assert.throws(() => readTasks({ response: { success: true }, total: 2 }, { nowMs: NOW_MS }), (e) => mismatch(e) && /cards/.test(e.message));
    assert.throws(() => readTasks({ response: { success: true }, total: 0, cards: null }, { nowMs: NOW_MS }), mismatch);
    assert.throws(() => readTasks({ response: { success: true }, cards: [] }, { nowMs: NOW_MS }), (e) => mismatch(e) && /total/.test(e.message));
    // through the command: said in the observations, nothing thrown
    const { r } = await run({}, { cards: { total_unused_count: 0 }, tasks: { response: { success: true }, total: 0 } });
    assert.equal(r.complete, true);
    assert.match(r.observations.join('\n'), /list_cards: the answer has no cards key and a total of 0/);
    assert.match(r.observations.join('\n'), /list_tasks: the answer has no cards key and a total of 0/);
    assert.deepEqual([r.cards.cards, r.tasks.cards, r.page.pendingClaimBadge], [[], [], false]);
});

// ════════ get_effect ════════

test('shownNumber: digits are a number, a 万 text is parsed only where asked and marked inferred, anything else keeps its text and has no number', () => {
    assert.deepEqual(shownNumber('0', 'x'), { text: '0', value: 0, form: 'digits' });
    assert.deepEqual(shownNumber('12.50', 'x'), { text: '12.50', value: 12.5, form: 'digits' });
    assert.deepEqual(shownNumber(7, 'x'), { text: '7', value: 7, form: 'number' });
    assert.deepEqual(shownNumber('2万', 'x', { wan: true }), { text: '2万', value: 20000, form: 'wan', inferred: true });
    assert.deepEqual(shownNumber('1.5万', 'x', { wan: true }), { text: '1.5万', value: 15000, form: 'wan', inferred: true });
    assert.deepEqual(shownNumber('2万', 'x'), { text: '2万', value: null, form: 'text' }, '万 is not parsed unless the caller says the text is a quota');
    assert.deepEqual(shownNumber('¥1,234.00', 'x'), { text: '¥1,234.00', value: null, form: 'text' });
    assert.deepEqual(shownNumber('', 'x'), { text: '', value: null, form: 'text' });
    assert.deepEqual(shownNumber('-5', 'x'), { text: '-5', value: null, form: 'text' });
    for (const v of [undefined, null, true, {}, [], NaN, Infinity]) assert.throws(() => shownNumber(v, 'metric'), mismatch, String(v));
});

test('effect: the window is whole Beijing days ending yesterday, and the answer is held to the number of days asked', () => {
    for (const days of [1, 7, 30]) {
        const r = readEffect(effectData(days), { days, nowMs: NOW_MS });
        const w = r.window;
        assert.equal(w.asked, `${days}d`);
        assert.equal(w.spanDays, days);
        assert.equal(w.appliesTheAskedWindow, true);
        assert.deepEqual([w.startsAtBeijingMidnight, w.endsAtEndOfBeijingDay, w.endsYesterday], [true, true, true]);
        assert.equal(w.endDate, YESTERDAY);
        assert.equal(w.endsAt, `${YESTERDAY} 23:59:59`);
        assert.equal(w.startDate, addDays(YESTERDAY, -(days - 1)));
        assert.equal(w.startsAt, `${w.startDate} 00:00:00`);
    }
    // a 7-day window answered for an asked 30
    const wrong = readEffect(effectData(7), { days: 30, nowMs: NOW_MS });
    assert.equal(wrong.window.appliesTheAskedWindow, false);
    assert.equal(wrong.window.spanDays, 7);
    // a window that ends two days ago, or is not on day boundaries, is described as it is
    const late = readEffect({ effect: { start_time: beijingDayStart(addDays(YESTERDAY, -7)), end_time: beijingDayEnd(addDays(YESTERDAY, -1)), metric_list: [] } }, { days: 7, nowMs: NOW_MS });
    assert.equal(late.window.endsYesterday, false);
    assert.equal(late.window.appliesTheAskedWindow, true);
    const shifted = readEffect({ effect: { start_time: beijingDayStart(YESTERDAY) + 3600000, end_time: beijingDayEnd(YESTERDAY) + 3600000, metric_list: [] } }, { days: 1, nowMs: NOW_MS });
    assert.deepEqual([shifted.window.startsAtBeijingMidnight, shifted.window.endsAtEndOfBeijingDay], [false, false]);
    assert.equal(stamp(beijingDayEnd('2026-10-07')), '2026-10-07 23:59:59');
    // an end equal to the start is a window of one millisecond, not an end before the start
    const point = readEffect({ effect: { start_time: beijingDayStart(YESTERDAY), end_time: beijingDayStart(YESTERDAY), metric_list: [] } }, { days: 1, nowMs: NOW_MS });
    assert.deepEqual([point.window.appliesTheAskedWindow, point.window.spanDays], [false, 1 / DAY]);
});

test('effect: the rows carry the page\'s four values as texts with the page\'s labels and units; a type with no row is absent, not 0', () => {
    const r = readEffect(effectData(7, { rows: [metricRow(2, { used_card_count: '3', extra_exposure: '1500', extra_visit_user: '12', extra_gmv: '88.5' })] }), { days: 7, nowMs: NOW_MS });
    assert.equal(r.cards.length, 1);
    const c = r.cards[0];
    assert.deepEqual([c.cardType, c.name, c.shownByPage], [2, '笔记流量卡', true]);
    assert.deepEqual([c.usedCardCount.value, c.usedCardCount.unit, c.usedCardCount.label], [3, '张', '已用流量卡']);
    assert.deepEqual([c.extraExposure.value, c.extraExposure.unit], [1500, '曝光']);
    assert.deepEqual([c.extraVisitUser.value, c.extraVisitUser.unit], [12, '人']);
    assert.deepEqual([c.extraGmv.value, c.extraGmv.unit], [88.5, '元']);
    assert.match(c.extraGmv.tooltip, /单位：元/);
    assert.deepEqual(r.absentTypes, [1], 'the page shows its own defaults for a tab with no row; that is not the platform saying 0');
    assert.equal(r.everyValueIsZero, false);
    assert.deepEqual(r.unparsed, []);
    const zero = readEffect(effectData(7), { days: 7, nowMs: NOW_MS });
    assert.deepEqual([zero.absentTypes, zero.everyValueIsZero], [[], true]);
    assert.equal(readEffect(effectData(7, { rows: [] }), { days: 7, nowMs: NOW_MS }).everyValueIsZero, false, 'no row is not "every value is 0"');
    assert.deepEqual(readEffect(effectData(7, { rows: [] }), { days: 7, nowMs: NOW_MS }).absentTypes, [1, 2]);
    // a text that is not plain digits is returned as its text and listed
    const odd = readEffect(effectData(7, { rows: [metricRow(1, { extra_gmv: '¥1,234.00' })] }), { days: 7, nowMs: NOW_MS });
    assert.equal(odd.cards[0].extraGmv.value, null);
    assert.equal(odd.cards[0].extraGmv.text, '¥1,234.00');
    assert.deepEqual(odd.unparsed, ['effect.metric_list[0].extra_gmv: "¥1,234.00"']);
    // other types are read, and the page does not show them
    const other = readEffect(effectData(7, { rows: [metricRow(5)] }), { days: 7, nowMs: NOW_MS });
    assert.deepEqual([other.cards[0].name, other.cards[0].shownByPage], [null, false]);
    assert.deepEqual(readEffect(effectData(7, { rows: [metricRow(1), metricRow(1)] }), { days: 7, nowMs: NOW_MS }).duplicateTypes, [1]);
    assert.deepEqual(readEffect(effectData(7, { rows: [metricRow(1, { novelty: 1 })] }), { days: 7, nowMs: NOW_MS }).cards[0].extraFields, ['novelty']);
    assert.deepEqual(EFFECT_FIELDS.map((f) => f[1]), ['usedCardCount', 'extraExposure', 'extraVisitUser', 'extraGmv']);
});

test('effect: a missing effect, window or list, a value that is not a number or a text, an end before the start are SCHEMA_MISMATCH', () => {
    const read = (data, days = 7) => readEffect(data, { days, nowMs: NOW_MS });
    const bad = (data, re) => assert.throws(() => read(data), (e) => mismatch(e) && (!re || re.test(e.message)));
    bad(null);
    bad({}, /effect/);
    bad({ effect: null }, /effect/);
    bad({ effect: { end_time: 2, metric_list: [] } }, /start_time/);
    bad({ effect: { start_time: 1, metric_list: [] } }, /end_time/);
    bad({ effect: { start_time: 1.5, end_time: 2, metric_list: [] } }, /start_time/);
    bad({ effect: { start_time: '1', end_time: 2, metric_list: [] } }, /start_time/);
    bad({ effect: { start_time: 5, end_time: 2, metric_list: [] } }, /before/);
    bad({ effect: { ...windowFor(7) } }, /metric_list/);
    bad({ effect: { ...windowFor(7), metric_list: null } }, /metric_list/);
    for (const field of ['used_card_count', 'extra_exposure', 'extra_visit_user', 'extra_gmv']) {
        bad(effectData(7, { rows: [metricRow(1, { [field]: undefined })] }), new RegExp(field));
        bad(effectData(7, { rows: [metricRow(1, { [field]: null })] }), new RegExp(field));
        bad(effectData(7, { rows: [metricRow(1, { [field]: true })] }), new RegExp(field));
    }
    bad(effectData(7, { rows: [metricRow('1')] }), /card_type/);
    bad(effectData(7, { rows: [null] }));
});

test('compareWindows: the three windows share the end and nest; identical windows mean range_day was not applied; shrinking values are reported', () => {
    const e = (days, rows) => readEffect(effectData(days, { rows }), { days, nowMs: NOW_MS });
    const all = [e(30), e(1), e(7)];
    const c = compareWindows(all);
    assert.deepEqual(c.windows.map((w) => [w.asked, w.spanDays]), [['1d', 1], ['7d', 7], ['30d', 30]], 'ordered by the asked days');
    assert.deepEqual([c.sameEnd, c.nested, c.windowsAreIdentical, c.valuesShrinkingWithALongerWindow, c.everyValueIsZero], [true, true, false, [], true]);
    const same = compareWindows([readEffect(effectData(7), { days: 1, nowMs: NOW_MS }), readEffect(effectData(7), { days: 7, nowMs: NOW_MS })]);
    assert.equal(same.windowsAreIdentical, true);
    assert.equal(compareWindows([e(7)]).windowsAreIdentical, false, 'one window is not "identical windows"');
    const rows = (n) => [metricRow(1, { extra_exposure: String(n) })];
    const shrink = compareWindows([e(1, rows(500)), e(7, rows(100))]);
    assert.deepEqual(shrink.valuesShrinkingWithALongerWindow, ['live extraExposure: 500 over 1d, 100 over 7d']);
    assert.equal(shrink.everyValueIsZero, false);
    const grow = compareWindows([e(1, rows(100)), e(7, rows(500)), e(30, rows(500))]);
    assert.deepEqual(grow.valuesShrinkingWithALongerWindow, []);
    // a window that ends on another day, or one that starts later than a shorter window's start
    const other = readEffect(effectData(7, { nowMs: NOW_MS + DAY }), { days: 7, nowMs: NOW_MS });
    assert.equal(compareWindows([e(1), other]).sameEnd, false);
    const odd = { ...e(30), window: { ...e(30).window, startMs: e(1).window.startMs + 1 } };
    assert.equal(compareWindows([e(1), odd]).nested, false);
    // a type missing from one window cannot be compared and is not called shrinking
    assert.deepEqual(compareWindows([e(1, [metricRow(1, { extra_exposure: '9' })]), e(7, [metricRow(2)])]).valuesShrinkingWithALongerWindow, []);
});

// ════════ list_reward_accounts ════════

test('accounts: counts and field names only — never a nickname, an id or an avatar; no default is no default', () => {
    const r = readAccounts(ACCOUNTS());
    assert.deepEqual([r.count, r.distinct, r.hasDefault, r.defaultIsListed], [1, 1, false, null]);
    assert.deepEqual(r.rowFields, ['avatar', 'c_user_id', 'name']);
    assert.deepEqual(r.topLevelFields, ['accounts']);
    assert.deepEqual(r.extraFields, []);
    const text = JSON.stringify(r);
    for (const secret of [NICK, CUSER, AVATAR]) assert.equal(text.includes(secret), false, secret);
    const withDefault = readAccounts({ ...ACCOUNTS(), default_c_user_id: CUSER });
    assert.deepEqual([withDefault.hasDefault, withDefault.defaultIsListed], [true, true]);
    assert.equal(JSON.stringify(withDefault).includes(CUSER), false);
    assert.equal(readAccounts({ ...ACCOUNTS(), default_c_user_id: 'SOMEONE ELSE' }).defaultIsListed, false);
    assert.equal(readAccounts({ ...ACCOUNTS(), default_c_user_id: '' }).hasDefault, false);
    assert.equal(readAccounts({ ...ACCOUNTS(), default_c_user_id: null }).hasDefault, false);
    const two = readAccounts({ accounts: [...ACCOUNTS().accounts, ...ACCOUNTS().accounts] });
    assert.deepEqual([two.count, two.distinct], [2, 1]);
    assert.deepEqual(readAccounts({ accounts: [] }), { ...readAccounts({ accounts: [] }), count: 0, hasDefault: false });
    assert.deepEqual(readAccounts({ ...ACCOUNTS(), novelty: 1 }).extraFields, ['novelty']);
    const bad = (data, re) => assert.throws(() => readAccounts(data), (e) => mismatch(e) && (!re || re.test(e.message)));
    bad(null);
    bad({}, /accounts/);
    bad({ accounts: null }, /accounts/);
    bad({ accounts: [null] });
    bad({ accounts: [{ name: 'n' }] }, /c_user_id/);
    bad({ accounts: [{ c_user_id: '', name: 'n' }] }, /c_user_id/);
    bad({ accounts: [{ c_user_id: 'u', name: 5 }] }, /name/);
    bad({ accounts: [{ c_user_id: 'u', name: {} }] }, /name/);
    // no nickname, or a null one, is an account without one (the page shows ''); it is not returned either way
    assert.equal(readAccounts({ accounts: [{ c_user_id: 'u' }] }).count, 1);
    assert.equal(readAccounts({ accounts: [{ c_user_id: 'u', name: null }] }).count, 1);
    bad({ accounts: [], default_c_user_id: 5 }, /default_c_user_id/);
});

// ════════ list_tasks ════════

test('tasks: the cards as the page shows them — times (0 is none), quotas as the platform\'s texts, claimable counts, buttons with masked links', () => {
    const r = readTasks(TASKS(), { nowMs: NOW_MS });
    assert.deepEqual([r.total, r.count, r.complete, r.platformVerdict], [4, 4, true, true]);
    assert.deepEqual(r.cards.map((c) => c.scene), ['PLAN_A', 'PERMANENT_B', 'NOTE_CENTER', 'RANKING_D']);
    const [plan, permanent, note, ranking] = r.cards;
    assert.equal(plan.time.startsAt, '2026-09-02 00:00:00');
    assert.equal(plan.time.endsAt, '2026-10-02 23:59:59');
    assert.deepEqual([plan.time.shownByPage, plan.time.endedBeforeNow], [true, true]);
    assert.deepEqual([permanent.time.startsAt, permanent.time.endsAt, permanent.time.shownByPage, permanent.time.endedBeforeNow], [null, null, false, false], '0 is no time, not 1970');
    assert.equal(permanent.time.startMs, 0);
    assert.deepEqual([plan.rewardLabel, note.rewardLabel], ['最高领', '每周最高领']);
    assert.deepEqual([plan.maxReward.text, plan.maxReward.value, plan.maxReward.unit, plan.maxReward.inferred], ['1200', 1200, '曝光', undefined]);
    assert.deepEqual([permanent.maxReward.text, permanent.maxReward.value, permanent.maxReward.inferred], ['3万', 30000, true]);
    assert.deepEqual([ranking.maxReward.text, ranking.maxReward.value], ['20万', 200000]);
    assert.deepEqual([plan.claimedReward.text, plan.claimedReward.value], ['0', 0]);
    assert.deepEqual(plan.claimable, { live: 0, note: 0, claimableCardCount: 0, pageSum: 0, claimableCardCountIsLivePlusNote: true });
    assert.deepEqual(plan.actions, [{ label: '去参与', action: 'link', actionKnown: true, variant: 'default', target: '/app-system/home' }]);
    assert.equal(permanent.actions[0].target, '/app-x/y?sellerId=<id withheld>&b=1');
    assert.deepEqual(ranking.actions, [], 'a card with no buttons has none');
    assert.equal(plan.hasCover, true);
    assert.deepEqual([r.anyClaimable, r.claimableCardsByThePageSum, r.endedBeforeNow, r.actionsThatClaim, r.duplicateScenes], [false, 0, ['PLAN_A', 'RANKING_D'], 0, []]);
    assert.doesNotMatch(JSON.stringify(r), /img\.example|SELLER0123456789/);
    assert.deepEqual(ACTIONS, ['claim', 'link']);
});

test('tasks: a claimable card, a claim button (reported, never performed), an unknown action, a text quota the reader cannot parse', () => {
    const data = TASKS();
    data.cards[0] = taskRow('PLAN_A', {
        claimable_card_count: 3, claimable_live_card_count: 1, claimable_note_card_count: 2,
        action_info: [{ variant: 'primary', action: 'claim', label: '领取' }, { variant: 'default', action: 'jump', label: '去看看', target: '/app-x' }],
        max_reward_quota: '约一千', claimed_reward_quota: '1,200',
    });
    const r = readTasks(data, { nowMs: NOW_MS });
    const c = r.cards[0];
    assert.deepEqual(c.claimable, { live: 1, note: 2, claimableCardCount: 3, pageSum: 3, claimableCardCountIsLivePlusNote: true });
    assert.deepEqual([c.actions[0].action, c.actions[0].actionKnown, c.actions[0].target], ['claim', true, null], 'a claim has no target the page uses');
    assert.deepEqual([c.actions[1].action, c.actions[1].actionKnown, c.actions[1].target], ['jump', false, null], 'only a link\'s target is returned');
    assert.deepEqual([r.anyClaimable, r.claimableCardsByThePageSum, r.actionsThatClaim], [true, 3, 1]);
    assert.deepEqual([c.maxReward.value, c.maxReward.form, c.claimedReward.value, c.claimedReward.form], [null, 'text', null, 'text']);
    const off = TASKS();
    off.cards[0].claimable_card_count = 5;
    assert.equal(readTasks(off, { nowMs: NOW_MS }).cards[0].claimable.claimableCardCountIsLivePlusNote, false);
    assert.equal(readTasks({ ...TASKS(), total: 9 }, { nowMs: NOW_MS }).complete, false, 'the list has no paging: a total above the rows read is not complete');
    assert.equal(readTasks({ ...TASKS(), response: undefined }, { nowMs: NOW_MS }).platformVerdict, null);
    const dup = TASKS();
    dup.cards.push(taskRow('PLAN_A'));
    dup.total = 5;
    assert.deepEqual(readTasks(dup, { nowMs: NOW_MS }).duplicateScenes, ['PLAN_A']);
    const unseen = TASKS();
    unseen.cards[0].novelty = 1;
    unseen.cards[0].action_info[0].novelty = 2;
    const u = readTasks(unseen, { nowMs: NOW_MS }).cards[0];
    assert.deepEqual([u.extraFields, u.actions[0].extraFields], [['novelty'], ['novelty']]);
});

test('tasks: the platform saying no is PLATFORM_ERROR; a missing list, total or key of a card, a time that is not milliseconds are SCHEMA_MISMATCH', () => {
    assert.throws(() => readTasks({ ...TASKS(), response: { success: false } }, { nowMs: NOW_MS }), (e) => e.code === 'PLATFORM_ERROR' && e.platformStated === true);
    const bad = (data, re) => assert.throws(() => readTasks(data, { nowMs: NOW_MS }), (e) => mismatch(e) && (!re || re.test(e.message)));
    bad(null);
    bad({ ...TASKS(), response: {} }, /response\.success/);
    bad({ ...TASKS(), response: { success: 'yes' } }, /response\.success/);
    bad({ ...TASKS(), response: null }, /response/);
    bad({ ...TASKS(), cards: undefined }, /cards/);
    bad({ ...TASKS(), cards: null }, /cards/);
    bad({ ...TASKS(), total: undefined }, /total/);
    bad({ ...TASKS(), total: '4' }, /total/);
    bad({ ...TASKS(), cards: [null] });
    const field = (name, value, re = new RegExp(name)) => { const d = TASKS(); if (value === undefined) delete d.cards[0][name]; else d.cards[0][name] = value; bad(d, re); };
    for (const name of ['scene', 'title', 'task_cover_url', 'activity_brief', 'activity_start_time', 'activity_end_time', 'max_reward_quota', 'claimed_reward_quota',
        'claimable_card_count', 'claimable_live_card_count', 'claimable_note_card_count', 'action_info']) field(name, undefined);
    field('scene', '');
    field('scene', 5);
    field('activity_end_time', '1790000000000');
    field('activity_start_time', -1);
    field('activity_end_time', 1.5);
    field('claimable_card_count', '0');
    field('claimable_live_card_count', -1);
    field('max_reward_quota', null);
    field('max_reward_quota', { a: 1 });
    field('action_info', null);
    const action = (over, re) => { const d = TASKS(); d.cards[0].action_info = [{ variant: 'default', action: 'link', label: 'x', target: '/y', ...over }]; bad(d, re); };
    action({ action: undefined }, /action/);
    action({ action: '' }, /action/);
    action({ label: undefined }, /label/);
    action({ variant: undefined }, /variant/);
    action({ target: 5 }, /target/);
});

test('a field the reading has not seen is named, at the top of an answer and inside it — never silently dropped, never an error', async () => {
    assert.deepEqual(readCards({ ...CARDS(), page_no: 1 }).extraFields, ['page_no']);
    assert.deepEqual(readCards(CARDS()).extraFields, []);
    const effect = { effect: { ...windowFor(7), metric_list: [metricRow(1)], currency: 'CNY' }, trace: 'x' };
    assert.deepEqual(readEffect(effect, { days: 7, nowMs: NOW_MS }).extraFields, ['trace', 'effect.currency']);
    assert.deepEqual(readEffect(effectData(7), { days: 7, nowMs: NOW_MS }).extraFields, []);
    assert.deepEqual(readTasks({ ...TASKS(), next_page: true }, { nowMs: NOW_MS }).extraFields, ['next_page']);
    assert.deepEqual(readTasks(TASKS(), { nowMs: NOW_MS }).extraFields, []);
    const { r } = await run({ window: '7' }, {
        cards: { ...CARDS(), page_no: 1, cards: [cardRow(1, { badge: 'x' }), cardRow(2)] },
        effect: () => ({ effect: { ...windowFor(7), metric_list: [metricRow(1, { rate: '1' }), metricRow(2)], currency: 'CNY' }, trace: 'x' }),
        tasks: { ...TASKS(), next_page: true, cards: TASKS().cards.map((c, i) => (i === 0 ? { ...c, badge: 'x', action_info: [{ ...c.action_info[0], icon: 'i' }] } : c)) },
    });
    const obs = r.observations.join('\n');
    assert.match(obs, /list_cards: unseen answer field\(s\): page_no/);
    assert.match(obs, /list_cards: card type 1 has unseen field\(s\): badge/);
    assert.match(obs, /get_effect 7d: unseen answer field\(s\): trace, effect\.currency/);
    assert.match(obs, /get_effect 7d: card type 1 has unseen field\(s\): rate/);
    assert.match(obs, /list_tasks: unseen answer field\(s\): next_page/);
    assert.match(obs, /list_tasks PLAN_A: unseen field\(s\): badge/);
    assert.match(obs, /list_tasks PLAN_A: a button has unseen field\(s\): icon/);
    assert.equal(r.complete, true, 'an unseen field is an observation, not a problem');
});

// ── the readings' edges (from the mutation check: each is a behaviour a change to a reader would have broken) ──

test('edges of the requests: a window of 0 days is refused, not defaulted', () => {
    assert.throws(() => specOf('effect', { days: 0 }), usage);
    assert.throws(() => effectBody(0), usage);
    assert.deepEqual(specOf('effect', { days: undefined }).body, { range_day: '7d' });
});

test('edges of the cards: one card is enough for the section, an unknown type that holds a card is named 流量卡, a failing quota counts as a check, and an empty text is a text', () => {
    assert.deepEqual(readCards({ total_unused_count: 1, cards: [cardRow(1, { unused_count: 1, total_unused_quota: 1000 })] }).pageShows, { section: 'cards', shown: ['直播流量卡'], button: '去使用 (opens 直播中控台 / 笔记管理)' });
    assert.deepEqual(readCards({ total_unused_count: 1, cards: [cardRow(7, { unused_count: 1, total_unused_quota: 1 })] }).pageShows.shown, ['流量卡']);
    const one = readCards({ total_unused_count: 1, cards: [cardRow(2, { unused_count: 1, total_unused_quota: 499 })] });
    assert.deepEqual([one.cards[0].quotaCheck, one.nonVacuousQuotaChecks], ['fails', 1]);
    assert.equal(readCards({ total_unused_count: 1, cards: [cardRow(2, { unused_count: 1, total_unused_quota: 500 })] }).nonVacuousQuotaChecks, 1);
    assert.equal(readCards({ total_unused_count: 0, cards: [cardRow(2, { card_logo_url: '' })] }).cards[0].hasLogo, false);
    // texts that may be empty: an account's name, a task's title and brief and cover, a button's label and variant
    assert.equal(readAccounts({ accounts: [{ c_user_id: 'u', name: '' }] }).count, 1);
    const t = TASKS();
    t.cards[0] = taskRow('PLAN_A', { title: '', activity_brief: '', task_cover_url: '', action_info: [{ variant: '', action: 'link', label: '', target: '' }] });
    const row = readTasks(t, { nowMs: NOW_MS }).cards[0];
    assert.deepEqual([row.title, row.brief, row.hasCover, row.actions[0].label, row.actions[0].variant, row.actions[0].target], ['', '', false, '', '', '']);
});

test('edges of the effect: one all-zero row is "every value is 0"; nested windows may start together; a longer window is compared at every step, with a gap, and with a 0', () => {
    const e = (days, rows) => readEffect(effectData(days, { rows }), { days, nowMs: NOW_MS });
    assert.equal(readEffect(effectData(7, { rows: [metricRow(1)] }), { days: 7, nowMs: NOW_MS }).everyValueIsZero, true);
    const sameStart = compareWindows([e(1), readEffect(effectData(1), { days: 7, nowMs: NOW_MS })]);
    assert.deepEqual([sameStart.nested, sameStart.windowsAreIdentical], [true, true]);
    const row = (n) => [metricRow(1, { extra_exposure: String(n) })];
    // the shrink between the second and the third window is seen
    assert.deepEqual(compareWindows([e(1, row(100)), e(7, row(500)), e(30, row(200))]).valuesShrinkingWithALongerWindow, ['live extraExposure: 500 over 7d, 200 over 30d']);
    // a window without the type's row is a gap: the two that remain are still compared (a gap first, a gap last)
    assert.deepEqual(compareWindows([e(1, []), e(7, row(500)), e(30, row(100))]).valuesShrinkingWithALongerWindow, ['live extraExposure: 500 over 7d, 100 over 30d']);
    assert.deepEqual(compareWindows([e(1, row(500)), e(7, row(300)), e(30, [])]).valuesShrinkingWithALongerWindow, ['live extraExposure: 500 over 1d, 300 over 7d']);
    // a value of 0 is a value: 500 over a day and 0 over a week is shrinking
    assert.deepEqual(compareWindows([e(1, row(500)), e(7, row(0))]).valuesShrinkingWithALongerWindow, ['live extraExposure: 500 over 1d, 0 over 7d']);
    assert.deepEqual(compareWindows([e(1, row(0)), e(7, row(0))]).valuesShrinkingWithALongerWindow, []);
});

test('edges of the tasks: a time of 1 ms is a time; an end exactly now has not ended; one claimable card is claimable; a claimed quota in 万 is parsed like the maximum; a refusal carries the platform\'s mark', () => {
    const data = TASKS();
    data.cards[0] = taskRow('PLAN_A', { activity_start_time: 1, activity_end_time: 1, claimed_reward_quota: '1万', claimable_card_count: 1, claimable_live_card_count: 1 });
    data.cards[1] = taskRow('PERMANENT_B', { activity_end_time: NOW_MS });
    data.cards[2] = taskRow('NOTE_CENTER', { activity_end_time: NOW_MS - 1 });
    const r = readTasks(data, { nowMs: NOW_MS });
    const [a, b, c] = r.cards;
    assert.deepEqual([a.time.startsAt, a.time.endsAt, a.time.shownByPage, a.time.endedBeforeNow], ['1970-01-01 08:00:00', '1970-01-01 08:00:00', true, true]);
    assert.deepEqual([b.time.endedBeforeNow, c.time.endedBeforeNow], [false, true]);
    assert.deepEqual([a.claimedReward.value, a.claimedReward.form, a.claimedReward.inferred], [10000, 'wan', true]);
    assert.equal(r.anyClaimable, true);
    assert.throws(() => readTasks({ ...TASKS(), response: { success: false } }, { nowMs: NOW_MS }), (e) => e.responseReceived === true && e.platformStated === true);
    assert.equal(readTasks(TASKS(), { nowMs: NOW_MS }).anyClaimable, false);
});

// ════════ the command ════════

test('the default run is the page\'s own: four reads in its order, 7 days, every one signed as sellerark with the page\'s body', async () => {
    const { out, h, r } = await run({});
    assert.deepEqual(paths(h), ['POST /api/edith/seller/incentive/list_cards', 'POST /api/edith/seller/incentive/get_effect', 'POST /api/edith/seller/incentive/list_reward_accounts', 'POST /api/edith/seller/incentive/list_tasks']);
    assert.deepEqual(h.seen.map((x) => x.rawBody), [null, '{"range_day":"7d"}', null, '{"channel":"pc"}']);
    assert.ok(h.calls.length === 4 && h.calls.every((c) => c.app === 'sellerark'));
    assert.equal(out.sensitive, false);
    assert.equal(r.site, 'ark');
    assert.equal(r.view, 'all');
    assert.equal(r.asOf, '2026-10-08 14:35:50');
    assert.equal(r.complete, true);
    assert.deepEqual(r.problems, []);
    assert.deepEqual(r.requests, [
        'POST /api/edith/seller/incentive/list_cards',
        'POST /api/edith/seller/incentive/get_effect {range_day: "7d"}',
        'POST /api/edith/seller/incentive/list_reward_accounts',
        'POST /api/edith/seller/incentive/list_tasks {channel: "pc"}',
    ]);
    assert.equal(r.cards.pageShows.section, 'empty');
    assert.equal(r.effect.windows.length, 1);
    assert.equal('comparison' in r.effect, false);
    assert.equal(r.effect.windows[0].window.asked, '7d');
    assert.equal(r.accounts.count, 1);
    assert.equal(r.tasks.count, 4);
    assert.deepEqual(r.page, { route: '/app-seller/incentive-center', pendingClaimBadge: false, rule: r.page.rule });
    assert.deepEqual(r.filtersChecked.map((f) => [f.filter, f.asked, f.verdict]), [['window', '7d', 'verified'], ['channel', 'pc', 'unverified']]);
    assert.equal(r.filtersChecked[0].rows_checked, 1);
    assert.equal(r.filtersChecked[1].unverifiable[0].reason, 'no_row_check');
    assert.match(r.units.effect, /单位：元/);
    assert.ok(r.notes.length >= 3);
    assert.ok(r.withheld.length >= 2);
    assert.equal('raw' in r, false);
    assert.deepEqual(h.notes, []);
});

test('nothing of an account leaves the default result: no nickname, no id, no avatar, no cover link — and --raw hands over the answers and says so', async () => {
    const { out, r } = await run({});
    const text = JSON.stringify(r);
    for (const secret of [NICK, CUSER, AVATAR, 'img.example', 'SELLER0123456789']) assert.equal(text.includes(secret), false, secret);
    const raw = await run({ raw: true });
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.r.raw.accounts.accounts[0].name, NICK);
    assert.deepEqual(Object.keys(raw.r.raw).sort(), ['accounts', 'cards', 'effect.7d', 'tasks']);
    assert.ok(raw.h.notes.some((n) => /\[RAW\]/.test(n)));
    assert.equal(out.sensitive, false);
});

test('--window all asks the page\'s three tabs, once each, compares them, and one view reads only its own request', async () => {
    const all = await run({ view: 'effect', window: 'all' });
    assert.deepEqual(all.h.seen.map((x) => x.rawBody), ['{"range_day":"1d"}', '{"range_day":"7d"}', '{"range_day":"30d"}']);
    assert.equal(all.r.effect.windows.length, 3);
    const c = all.r.effect.comparison;
    assert.deepEqual([c.sameEnd, c.nested, c.windowsAreIdentical, c.valuesShrinkingWithALongerWindow, c.everyValueIsZero], [true, true, false, [], true]);
    assert.deepEqual(all.r.filtersChecked.map((f) => [f.asked, f.verdict]), [['1d', 'verified'], ['7d', 'verified'], ['30d', 'verified']]);
    assert.equal(all.r.complete, true);
    assert.deepEqual(Object.keys(all.r).filter((k) => ['cards', 'accounts', 'tasks', 'page'].includes(k)), []);
    for (const [w, body] of [['1', '1d'], ['1d', '1d'], ['30', '30d'], ['30d', '30d'], ['7', '7d'], ['7d', '7d']]) {
        const one = await run({ view: 'effect', window: w });
        assert.deepEqual(one.h.seen.map((x) => x.rawBody), [`{"range_day":"${body}"}`], w);
    }
    for (const [view, path] of [['cards', PATHS.cards], ['accounts', PATHS.accounts], ['tasks', PATHS.tasks]]) {
        const one = await run({ view });
        assert.deepEqual(paths(one.h), [`POST ${path}`], view);
        assert.equal('page' in one.r, false);
    }
    const withWindow = await run({ window: 'all' });
    assert.equal(withWindow.h.seen.length, 6, 'view all with --window all is the three windows and the three other reads');
});

test('a platform that ignores range_day is caught: the span is not the asked days, and the same window for three asked values is reported', async () => {
    const seven = (r) => effectData(7);
    const { r, h } = await run({ view: 'effect', window: 'all' }, { effect: seven });
    assert.equal(r.complete, false);
    assert.deepEqual(r.filtersChecked.map((f) => [f.asked, f.verdict]), [['1d', 'rejected'], ['7d', 'verified'], ['30d', 'rejected']]);
    assert.ok(r.problems.some((p) => /get_effect 1d: .*7 day\(s\).*not 1/.test(p)), r.problems.join('|'));
    assert.ok(r.problems.some((p) => /get_effect 30d: .*not 30/.test(p)));
    assert.ok(r.problems.some((p) => /same window for different asked values/.test(p)));
    assert.equal(r.effect.comparison.windowsAreIdentical, true);
    assert.ok(h.notes.some((n) => /^\[CHECK\] /.test(n)));
    // the three answers are not one request repeated: each asked value was sent
    assert.equal(h.seen.length, 3);
});

test('an incomplete task list and the odd things the answers can hold are reported as problems / observations, not thrown', async () => {
    const tasks = TASKS();
    tasks.total = 7;
    tasks.cards[1].action_info = [{ variant: 'default', action: 'jump', label: 'x', target: '/y' }];
    tasks.cards[2].claimable_card_count = 4;
    tasks.cards[3].max_reward_quota = 'abc';
    const cards = { total_unused_count: 4, cards: [cardRow(1, { unused_count: 1, total_unused_quota: 7 }), cardRow(7), cardRow(7)] };
    const effect = (r) => ({ effect: { ...windowFor(7, NOW_MS - 3 * DAY), metric_list: [metricRow(1, { extra_gmv: 'n/a' }), metricRow(1)] } });
    const { r } = await run({}, { tasks, cards, effect, accounts: { accounts: [...ACCOUNTS().accounts, ...ACCOUNTS().accounts], default_c_user_id: 'NOT LISTED', novelty: true } });
    assert.equal(r.complete, false);
    assert.ok(r.problems.some((p) => /list_tasks: the answer's total is 7 and 4 card/.test(p)));
    const obs = r.observations.join('\n');
    assert.match(obs, /list_cards: total_unused_count is 4, the cards add up to 1/);
    assert.match(obs, /card type\(s\) 7 appear more than once/);
    assert.match(obs, /card type 7 is not in the page's dictionary/);
    assert.match(obs, /holds 7 exposures for 1 card\(s\), not 1 × 1000/);
    assert.match(obs, /get_effect 7d: the window ends 2026-10-04, not yesterday \(2026-10-07\)/);
    assert.match(obs, /extra_gmv: "n\/a" is not plain digits/);
    assert.match(obs, /get_effect 7d: card type\(s\) 1 have more than one row/);
    assert.match(obs, /an account id appears more than once/);
    assert.match(obs, /default account is not among the listed accounts/);
    assert.match(obs, /unseen answer field\(s\): novelty/);
    assert.match(obs, /list_tasks NOTE_CENTER: claimable_card_count is 4, live 0 \+ note 0 is 0/);
    assert.match(obs, /list_tasks PERMANENT_B: action "jump" is not one the page handles/);
    assert.match(obs, /list_tasks RANKING_D: max_reward_quota "abc" is not plain digits/);
});

test('the command\'s observations: a window off the day boundaries (either end), windows that do not share an end or do not nest, a default account that is listed, a repeated scene, a claimed quota that is not digits', async () => {
    const win = (start, end, rows) => () => ({ effect: { start_time: start, end_time: end, metric_list: rows ?? [metricRow(1), metricRow(2)] } });
    const yStart = beijingDayStart(YESTERDAY);
    const yEnd = beijingDayEnd(YESTERDAY);
    const whole = /the window is not whole Beijing days/;
    for (const [name, start, end] of [['start shifted', yStart + 3600000, yEnd], ['end shifted', yStart, yEnd - 1000], ['both shifted', yStart + 3600000, yEnd + 3600000]]) {
        const { r } = await run({ view: 'effect', window: '1' }, { effect: win(start, end) });
        assert.match(r.observations.join('\n'), whole, name);
    }
    const { r: clean } = await run({ view: 'effect', window: '1' });
    assert.doesNotMatch(clean.observations.join('\n'), whole);
    // three windows that end on different days
    const ends = (r) => {
        const days = Number(r.body.range_day.replace('d', ''));
        return { effect: { start_time: beijingDayStart(addDays(YESTERDAY, -(days - 1) - (days === 30 ? 1 : 0))), end_time: beijingDayEnd(days === 30 ? addDays(YESTERDAY, -1) : YESTERDAY), metric_list: [metricRow(1), metricRow(2)] } };
    };
    const split = await run({ view: 'effect', window: 'all' }, { effect: ends });
    assert.match(split.r.observations.join('\n'), /the windows do not end at the same instant/);
    // a longer window that starts later than a shorter one
    const later = (r) => {
        const days = Number(r.body.range_day.replace('d', ''));
        return { effect: { start_time: beijingDayStart(addDays(YESTERDAY, days === 30 ? -2 : -(days - 1))), end_time: beijingDayEnd(YESTERDAY), metric_list: [metricRow(1), metricRow(2)] } };
    };
    const notNested = await run({ view: 'effect', window: 'all' }, { effect: later });
    assert.match(notNested.r.observations.join('\n'), /a longer window does not start before the shorter ones/);
    const fine = await run({ view: 'effect', window: 'all' });
    assert.doesNotMatch(fine.r.observations.join('\n'), /do not end at the same instant|does not start before/);
    // accounts: a listed default raises nothing, an unlisted one does
    const listed = await run({ view: 'accounts' }, { accounts: { ...ACCOUNTS(), default_c_user_id: CUSER } });
    assert.deepEqual(listed.r.observations, []);
    assert.equal(listed.r.accounts.hasDefault, true);
    const unlisted = await run({ view: 'accounts' }, { accounts: { ...ACCOUNTS(), default_c_user_id: 'OTHER' } });
    assert.match(unlisted.r.observations.join('\n'), /default account is not among the listed accounts/);
    const none = await run({ view: 'accounts' });
    assert.deepEqual(none.r.observations, []);
    // tasks: a scene twice, a claimed quota that is not digits
    const tasks = TASKS();
    tasks.cards.push(taskRow('PLAN_A', { claimed_reward_quota: '约五百' }));
    tasks.total = 5;
    const t = await run({ view: 'tasks' }, { tasks });
    assert.match(t.r.observations.join('\n'), /scene\(s\) PLAN_A appear more than once/);
    assert.match(t.r.observations.join('\n'), /list_tasks PLAN_A: claimed_reward_quota "约五百" is not plain digits/);
    const plain = await run({ view: 'tasks' });
    assert.deepEqual(plain.r.observations, []);
});

test('the view option is checked as typed: an empty text is not "all"', async () => {
    const h = harness(platform());
    await assert.rejects(() => cmd.run({ view: '' }, h.ctx), usage);
    assert.equal(h.seen.length, 0);
});

test('the badge needs one card row of list_cards and one claimable task card', async () => {
    const claimable = TASKS();
    claimable.cards[0].claimable_card_count = 1;
    claimable.cards[0].claimable_note_card_count = 1;
    const one = await run({}, { tasks: claimable, cards: { total_unused_count: 0, cards: [cardRow(1)] } });
    assert.equal(one.r.page.pendingClaimBadge, true);
    const none = await run({}, { cards: { total_unused_count: 0, cards: [cardRow(1)] } });
    assert.equal(none.r.page.pendingClaimBadge, false);
});

test('the pending-claim badge is the page\'s rule: a card row of list_cards and a claimable card on a task', async () => {
    const claimable = TASKS();
    claimable.cards[0].claimable_card_count = 2;
    claimable.cards[0].claimable_live_card_count = 2;
    const a = await run({}, { tasks: claimable });
    assert.equal(a.r.page.pendingClaimBadge, true);
    const b = await run({}, { tasks: claimable, cards: { total_unused_count: 0, cards: [] } });
    assert.equal(b.r.page.pendingClaimBadge, false, 'no card row, no badge');
    const c = await run({ view: 'tasks' }, { tasks: claimable });
    assert.equal('page' in c.r, false, 'the rule needs both lists');
});

test('usage errors are refused before anything is sent; a window with a view that has none, and the values the page has no tab for', async () => {
    for (const opts of [{ view: 'everything' }, { window: '14' }, { window: '90d' }, { window: 'week' }, { window: '0' }, { view: 'cards', window: '7' }, { view: 'tasks', window: 'all' }, { view: 'accounts', window: '1' }]) {
        const h = harness(platform());
        await assert.rejects(() => cmd.run(opts, h.ctx), usage, JSON.stringify(opts));
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
    assert.deepEqual(cmd.parseOptions({}), { view: 'all', windows: [7], raw: false });
    assert.deepEqual(cmd.parseOptions({ window: 'all' }).windows, [1, 7, 30]);
    assert.deepEqual(cmd.parseOptions({ view: 'effect', window: '1d' }).windows, [1]);
});

test('the command is registered, its help is the page\'s, and --transport is the page or http only', async () => {
    const helped = await cli(['incentive-center', '--help'], {});
    assert.equal(helped.code, 0);
    assert.match(helped.stdout, /激励中心/);
    assert.match(helped.stdout, /--window/);
    assert.match(cmd.help, /nothing is claimed/);
    const h = harness(platform());
    await assert.rejects(() => cmd.run({ transport: 'carrier-pigeon' }, { ...h.ctx, transportFactory: undefined }), usage);
    assert.equal(h.seen.length, 0);
});

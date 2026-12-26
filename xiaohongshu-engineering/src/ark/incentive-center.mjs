// 激励中心 (incentive-center), read only: /app-seller/incentive-center — the page of the frontend `sellerark` (md5, the same one 买点洞察 uses) that shows which 流量卡 the shop holds,
// what they brought, which account claims them and which incentive tasks are running. Pure: the four requests the page sends when it loads (captured 2026-10-13, and read live the same
// day with the guarded `xhs probe`) and a strict reading of each answer. Everything here is what the page's code does with the answer (sellerark chunk 8371, module 67054:
// FlowCardSection, IncentiveStats, ActivitySection and the page component) and nothing is a verdict of this tool.
//
// Page → request (the page's code writes the keys in camelCase; its request layer turns them into snake_case with `transform: true`, src/ark/wire-case.mjs — the answers are read back the
// same way, and every field name below is the wire's snake_case form of the name the page uses):
//   FlowCardSection  onMounted       POST list_cards            no body at all   → totalUnusedCount, cards[{cardType, unusedCount, totalUnusedQuota, cardLogoUrl}]
//   IncentiveStats   onMounted and   POST get_effect            {rangeDay}       → effect{startTime, endTime, metricList[{cardType, usedCardCount, extraExposure, extraVisitUser,
//                    on a tab press                              "1d" | "7d" | "30d" (近1日, 近7日, 近30日; opens on 7)                 extraGmv}]}
//   ActivitySection  onMounted       POST list_reward_accounts  no body at all   → accounts[{name, cUserId, avatar}], defaultCUserId
//   page component   onMounted       POST list_tasks            {channel: "pc"}  → cards[{scene, title, taskCoverUrl, activityBrief, activityStartTime, activityEndTime, maxRewardQuota,
//                                                                                    claimedRewardQuota, claimable{Live,Note,}CardCount, actionInfo[{label, variant, action, target}]}]
//
// Never sent, although the same page sends them: the 领取 button of a task card (claim_activity_traffic_card), and save_default_reward_acount — the page POSTS that one by itself whenever
// the 领用账号 select changes, which includes the moment the answer's default account is put into it. Neither is registered (src/read-guard.mjs); a task card's `claim` action is reported,
// never performed. The "去使用" button per card type only opens another page (直播中控台 / 笔记管理).
//
// What the account's answers looked like on 2026-10-13 (what the reading below has been held to): list_cards two rows (types 1 and 2), every count 0; get_effect for 1d / 7d / 30d two rows
// of "0" texts and a window that is exactly the asked number of whole Beijing days ending yesterday 23:59:59.999; list_reward_accounts one account and no default; list_tasks four task
// cards (a plan whose end time is in the past, a permanent one with 0 for both times, one with no buttons) next to {response: {success: true}} and a total. The values of the effect rows
// are texts ("0"); what a non-zero one looks like has not been seen, so a text that is not plain digits is returned as its text and not parsed.

import { XhsError } from '../errors.mjs';
import { addDays, todayInShanghai } from '../dates.mjs';
import { maskLink } from './home-extras.mjs';
import { toWire } from './wire-case.mjs';

const changed = (message) => new XhsError('SCHEMA_MISMATCH', message, { hint: 'The response shape may have changed — capture the page and compare. Nothing was returned.' });
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const DAY_MS = 86400 * 1000;
const BEIJING_MS = 8 * 3600 * 1000;
/** A millisecond instant as Beijing time. */
export const stamp = (ms) => new Date(ms + BEIJING_MS).toISOString().replace('T', ' ').slice(0, 19);

export const INCENTIVE_APP = 'sellerark';

/** The four reads of the page. */
export const PATHS = Object.freeze({
    cards: '/api/edith/seller/incentive/list_cards',
    effect: '/api/edith/seller/incentive/get_effect',
    accounts: '/api/edith/seller/incentive/list_reward_accounts',
    tasks: '/api/edith/seller/incentive/list_tasks',
});

/** The page's three tabs (近1日 / 近7日 / 近30日): the wire's range_day is "<days>d"; the page opens on 7. Nothing else is sent: an unknown value is not known to be ignored or refused. */
export const WINDOWS = Object.freeze({ 1: '1d', 7: '7d', 30: '30d' });
export const DEFAULT_WINDOW = 7;
/** The one channel the page sends. */
export const TASK_CHANNEL = 'pc';

/**
 * The page's dictionary of card types (module 67054: {1: "直播流量卡", 2: "笔记流量卡"}; a type it does not know is shown as "流量卡") and the face value of the card, which only the
 * page's tooltip states: "激励以流量卡形式发放，直播面额为 1000 曝光/张，笔记面额为 500 曝光/张。" (the note value is also in the home page's 新帆计划 tip, 每张面额 500 曝光).
 */
export const CARD_TYPES = Object.freeze({
    1: Object.freeze({ key: 'live', name: '直播流量卡', faceExposure: 1000 }),
    2: Object.freeze({ key: 'note', name: '笔记流量卡', faceExposure: 500 }),
});
export const FACE_TEXT = '激励以流量卡形式发放，直播面额为 1000 曝光/张，笔记面额为 500 曝光/张。';
export const EMPTY_TEXT = '当前没有可用的流量激励';
/** A task card's action as the page switches on it: `claim` calls claim_activity_traffic_card (never sent here), `link` opens `target` in a new tab. */
export const ACTIONS = Object.freeze(['claim', 'link']);

/** Every request of the page, as it is sent. No `body` is a POST with no body at all (the page passes `void 0`). The keys are the page's own (camelCase); specOf puts them on the wire. */
export const REQUESTS = Object.freeze({
    cards: Object.freeze({ method: 'POST', path: PATHS.cards }),
    effect: Object.freeze({ method: 'POST', path: PATHS.effect }),
    accounts: Object.freeze({ method: 'POST', path: PATHS.accounts }),
    tasks: Object.freeze({ method: 'POST', path: PATHS.tasks, body: Object.freeze({ channel: TASK_CHANNEL }) }),
});

/** get_effect's body for a window in days: the page's `{rangeDay: "7d"}` through its request layer, i.e. {range_day: "7d"}. */
export function effectBody(days) {
    if (!Object.hasOwn(WINDOWS, days)) throw new XhsError('USAGE', `the window must be one of ${Object.keys(WINDOWS).join(', ')} days (the page's tabs); got ${JSON.stringify(days)}`, { exitCode: 2 });
    return toWire({ rangeDay: WINDOWS[days] });
}

/** A request's spec for `req(site, path, spec)`: a fresh body object (the frozen ones stay untouched). */
export function specOf(name, { days } = {}) {
    const r = REQUESTS[name];
    if (!r) throw new Error(`no such request: ${name}`);
    if (name === 'effect') return { method: r.method, body: effectBody(days ?? DEFAULT_WINDOW) };
    return { method: r.method, ...(r.body !== undefined ? { body: toWire({ ...r.body }) } : {}) };
}

// ── small readers ──

function text(v, what, { empty = true } = {}) {
    if (typeof v !== 'string' || (!empty && v === '')) throw changed(`${what} is ${v === undefined ? 'missing' : `not ${empty ? 'a text' : 'a non-empty text'}`}`);
    return v;
}
function count(v, what) {
    if (!Number.isInteger(v) || v < 0) throw changed(`${what} is ${v === undefined ? 'missing' : JSON.stringify(v)}, not a count`);
    return v;
}
function ms(v, what) {
    if (!Number.isInteger(v) || v < 0) throw changed(`${what} is ${v === undefined ? 'missing' : JSON.stringify(v)}, not a millisecond time`);
    return v;
}
function list(v, what) {
    if (!Array.isArray(v)) throw changed(`${what} is ${v === undefined ? 'missing' : 'not a list'}; a missing list is not an empty result`);
    return v;
}
function obj(v, what) {
    if (!isObject(v)) throw changed(`${what} is ${v === undefined ? 'missing' : 'not an object'}`);
    return v;
}
const extraKeys = (o, known) => Object.keys(o).filter((k) => !known.includes(k)).sort();
/** A dictionary lookup that never sees Object.prototype (a platform value of "constructor" is not a name in the table). */
const own = (map, key) => (Object.hasOwn(map, key) ? map[key] : null);
const duplicates = (xs) => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];

/**
 * A value the page prints as it is: the platform sends the effect numbers as texts ("0"), the reward quotas as display texts ("4000", "2万"). `value` is the number when the text is
 * plain digits; a text with a "万" suffix is parsed only when `wan` is set and then marked inferred (万 = 10,000 is the convention of the text, not a statement of the platform's);
 * anything else keeps its text and has no number.
 */
export function shownNumber(v, what, { wan = false } = {}) {
    if (isFiniteNumber(v)) return { text: String(v), value: v, form: 'number' };
    if (typeof v !== 'string') throw changed(`${what} is ${v === undefined ? 'missing' : JSON.stringify(v)}, not a number or a text`);
    if (/^\d+(\.\d+)?$/.test(v)) return { text: v, value: Number(v), form: 'digits' };
    const w = wan ? /^(\d+(?:\.\d+)?)万$/.exec(v) : null;
    if (w) return { text: v, value: Math.round(Number(w[1]) * 10000), form: 'wan', inferred: true };
    return { text: v, value: null, form: 'text' };
}

// ── 流量卡 (FlowCardSection, list_cards) ──

export function readCards(data) {
    obj(data, '激励中心 list_cards: the answer\'s data');
    const total = count(data.total_unused_count, 'total_unused_count');
    // a list key the platform left out is an empty result only against a total of 0 (it does that elsewhere on this gateway); against any other total it is a changed answer
    const omitted = data.cards === undefined && total === 0;
    const rows = omitted ? [] : list(data.cards, 'cards');
    const known = ['card_type', 'unused_count', 'total_unused_quota', 'card_logo_url'];
    const cards = rows.map((c, i) => {
        const where = `cards[${i}]`;
        obj(c, where);
        const type = count(c.card_type, `${where}.card_type`);
        const unused = count(c.unused_count, `${where}.unused_count`);
        const quota = count(c.total_unused_quota, `${where}.total_unused_quota`);
        const dict = own(CARD_TYPES, type);
        const extra = extraKeys(c, known);
        return {
            cardType: type,
            name: dict ? dict.name : null,
            knownToPage: dict !== null,
            unusedCount: unused,
            totalUnusedQuota: quota,
            faceExposure: dict ? dict.faceExposure : null,
            // quota = count × face is what the tooltip says; with a count of 0 it holds for a quota of 0 and tells nothing about the face value
            quotaCheck: dict === null ? 'unknown_type' : quota !== unused * dict.faceExposure ? 'fails' : unused === 0 ? 'vacuous' : 'holds',
            hasLogo: typeof c.card_logo_url === 'string' && c.card_logo_url !== '',
            ...(extra.length ? { extraFields: extra } : {}),
        };
    });
    const sum = cards.reduce((a, c) => a + c.unusedCount, 0);
    return {
        totalUnusedCount: total,
        cardsKeyOmitted: omitted,
        cards,
        sumOfCards: sum,
        totalIsSumOfCards: total === sum,
        duplicateTypes: duplicates(cards.map((c) => c.cardType)),
        // the page's rule: the cards (those with a count above 0) only when the total is above 0, else the empty block and its 参与活动领激励 button
        pageShows: total > 0
            ? { section: 'cards', shown: cards.filter((c) => c.unusedCount > 0).map((c) => c.name ?? '流量卡'), button: '去使用 (opens 直播中控台 / 笔记管理)' }
            : { section: 'empty', text: EMPTY_TEXT, button: '参与活动领激励 (opens the activity page)' },
        faceValueText: FACE_TEXT,
        cardsWithAnUnknownType: cards.filter((c) => !c.knownToPage).map((c) => c.cardType),
        extraFields: extraKeys(data, ['cards', 'total_unused_count']),
        nonVacuousQuotaChecks: cards.filter((c) => c.quotaCheck === 'holds' || (c.quotaCheck === 'fails' && c.unusedCount > 0)).length,
    };
}

// ── 激励效果 (IncentiveStats, get_effect) ──

/** [wire key, the page's key, the page's label, unit by the page's label or tooltip, the page's tooltip] */
export const EFFECT_FIELDS = Object.freeze([
    Object.freeze(['used_card_count', 'usedCardCount', '已用流量卡', '张', '当前统计时间内领用流量卡总数']),
    Object.freeze(['extra_exposure', 'extraExposure', '额外曝光量', '曝光', '当前统计时间内领用流量获得的额外曝光量']),
    Object.freeze(['extra_visit_user', 'extraVisitUser', '额外访问用户数', '人', '当前统计时间内领用流量获得的额外访问用户']),
    Object.freeze(['extra_gmv', 'extraGmv', '额外GMV', '元', '当前统计时间内领用流量获得的额外GMV（单位：元）']),
]);

/** What the answer's window is, against what was asked: whole Beijing days, the last one yesterday — or not. */
function windowOf(effect, { days, nowMs }) {
    const startMs = ms(effect.start_time, 'effect.start_time');
    const endMs = ms(effect.end_time, 'effect.end_time');
    if (endMs < startMs) throw changed(`effect.end_time (${endMs}) is before effect.start_time (${startMs})`);
    const spanDays = (endMs - startMs + 1) / DAY_MS;
    const yesterday = addDays(todayInShanghai(new Date(nowMs)), -1);
    const endDate = stamp(endMs).slice(0, 10);
    return {
        asked: WINDOWS[days],
        askedDays: days,
        startMs,
        endMs,
        startsAt: stamp(startMs),
        endsAt: stamp(endMs),
        startDate: stamp(startMs).slice(0, 10),
        endDate,
        spanDays,
        startsAtBeijingMidnight: (startMs + BEIJING_MS) % DAY_MS === 0,
        endsAtEndOfBeijingDay: (endMs + 1 + BEIJING_MS) % DAY_MS === 0,
        endsYesterday: endDate === yesterday,
        yesterday,
        // the answer has no echo of range_day: its window is the echo, and the span must be the asked number of days
        appliesTheAskedWindow: spanDays === days,
    };
}

export function readEffect(data, { days, nowMs }) {
    obj(data, '激励中心 get_effect: the answer\'s data');
    const effect = obj(data.effect, 'effect');
    const win = windowOf(effect, { days, nowMs });
    const rows = list(effect.metric_list, 'effect.metric_list');
    const known = ['card_type', ...EFFECT_FIELDS.map((f) => f[0])];
    const unparsed = [];
    const cards = rows.map((r, i) => {
        const where = `effect.metric_list[${i}]`;
        obj(r, where);
        const type = count(r.card_type, `${where}.card_type`);
        const dict = own(CARD_TYPES, type);
        const row = { cardType: type, name: dict ? dict.name : null, shownByPage: dict !== null };
        for (const [wire, pageKey, label, unit, tip] of EFFECT_FIELDS) {
            const v = shownNumber(r[wire], `${where}.${wire}`);
            row[pageKey] = { label, unit, tooltip: tip, ...v };
            if (v.value === null) unparsed.push(`${where}.${wire}: ${JSON.stringify(v.text)}`);
        }
        const extra = extraKeys(r, known);
        return extra.length ? { ...row, extraFields: extra } : row;
    });
    const types = cards.map((c) => c.cardType);
    return {
        window: win,
        cards,
        // the page has two tabs; a type the answer has no row for shows its own defaults (0, and ¥0.00 for the GMV) — a display fallback, not a statement of the platform's
        absentTypes: Object.keys(CARD_TYPES).map(Number).filter((t) => !types.includes(t)),
        duplicateTypes: duplicates(types),
        extraFields: [...extraKeys(data, ['effect']), ...extraKeys(effect, ['start_time', 'end_time', 'metric_list']).map((k) => `effect.${k}`)],
        unparsed,
        everyValueIsZero: cards.length > 0 && cards.every((c) => EFFECT_FIELDS.every(([, pageKey]) => c[pageKey].value === 0)),
    };
}

/**
 * The windows asked together, compared. The platform has applied range_day when the spans are the asked numbers of days ending at the same instant, each longer window starting no
 * later than the shorter one. The values that add up over time do not shrink with a longer window — reported (not a rule this tool knows the platform to keep), and vacuous while
 * every value is 0.
 */
export function compareWindows(effects) {
    const by = [...effects].sort((a, b) => a.window.askedDays - b.window.askedDays);
    const ends = new Set(by.map((e) => e.window.endMs));
    const nested = by.every((e, i) => i === 0 || e.window.startMs <= by[i - 1].window.startMs);
    const identical = by.length > 1 && new Set(by.map((e) => `${e.window.startMs}/${e.window.endMs}`)).size === 1;
    const shrinking = [];
    for (const [, pageKey] of EFFECT_FIELDS) {
        for (const type of Object.keys(CARD_TYPES).map(Number)) {
            const series = by.map((e) => e.cards.find((c) => c.cardType === type)?.[pageKey]?.value ?? null);
            for (let i = 1; i < series.length; i += 1) {
                if (series[i] !== null && series[i - 1] !== null && series[i] < series[i - 1]) {
                    shrinking.push(`${CARD_TYPES[type].key} ${pageKey}: ${series[i - 1]} over ${by[i - 1].window.asked}, ${series[i]} over ${by[i].window.asked}`);
                }
            }
        }
    }
    return {
        windows: by.map((e) => ({ asked: e.window.asked, startsAt: e.window.startsAt, endsAt: e.window.endsAt, spanDays: e.window.spanDays })),
        sameEnd: ends.size === 1,
        nested,
        windowsAreIdentical: identical,
        valuesShrinkingWithALongerWindow: shrinking,
        everyValueIsZero: by.every((e) => e.everyValueIsZero),
    };
}

// ── 领用账号 (ActivitySection, list_reward_accounts) ──

/**
 * The account select of the page: {name, cUserId} rows and the default's id. These are the shop's own C-end accounts that the live traffic cards are paid to (the page's tooltip:
 * 后续直播流量卡将自动发放至该账号): an account's nickname, id and avatar are identifiers of a person's account, so only counts and field names leave this reader. A default that is
 * absent is no default (the page then selects nothing).
 */
export function readAccounts(data) {
    obj(data, '激励中心 list_reward_accounts: the answer\'s data');
    const rows = list(data.accounts, 'accounts');
    const fields = new Set();
    const ids = [];
    rows.forEach((a, i) => {
        const where = `accounts[${i}]`;
        obj(a, where);
        ids.push(text(a.c_user_id, `${where}.c_user_id`, { empty: false }));
        // the nickname is never returned, and the page reads it as `name ?? ""`: an absent or null one is no reason to refuse the list, a value that is not a text still is
        if (a.name !== undefined && a.name !== null) text(a.name, `${where}.name`);
        for (const k of Object.keys(a)) fields.add(k);
    });
    const def = data.default_c_user_id;
    const hasDefault = def !== undefined && def !== null && def !== '';
    if (hasDefault) text(def, 'default_c_user_id');           // an empty text is already "no default" above
    return {
        count: rows.length,
        distinct: new Set(ids).size,
        hasDefault,
        defaultIsListed: hasDefault ? ids.includes(def) : null,
        rowFields: [...fields].sort(),
        topLevelFields: Object.keys(data).sort(),
        extraFields: extraKeys(data, ['accounts', 'default_c_user_id']),
        withheld: 'the accounts\' nicknames, ids and avatars, and the default\'s id',
    };
}

// ── 激励活动 (the page component, list_tasks) ──

/** The page's own words by scene: the one scene it treats differently ("每周最高领" for the note centre, "最高领" for the rest). */
const REWARD_LABELS = Object.freeze({ NOTE_CENTER: '每周最高领' });

export function readTasks(data, { nowMs }) {
    obj(data, '激励中心 list_tasks: the answer\'s data');
    // the platform's own verdict inside the answer, when it brings one ({response: {success}}): false is the platform saying no (the envelope reader stops it first)
    let verdict = null;
    if (data.response !== undefined) {
        obj(data.response, 'response');
        if (typeof data.response.success !== 'boolean') throw changed('response.success is missing or not a boolean');
        if (!data.response.success) throw new XhsError('PLATFORM_ERROR', 'list_tasks answered response.success false', { platformStated: true, responseReceived: true });
        verdict = true;
    }
    const total = count(data.total, 'total');
    const omitted = data.cards === undefined && total === 0;
    const rows = omitted ? [] : list(data.cards, 'cards');
    const known = ['scene', 'title', 'task_cover_url', 'activity_brief', 'activity_start_time', 'activity_end_time', 'max_reward_quota', 'claimed_reward_quota',
        'claimable_card_count', 'claimable_live_card_count', 'claimable_note_card_count', 'action_info'];
    const cards = rows.map((c, i) => {
        const where = `cards[${i}]`;
        obj(c, where);
        const scene = text(c.scene, `${where}.scene`, { empty: false });
        const startMs = ms(c.activity_start_time, `${where}.activity_start_time`);
        const endMs = ms(c.activity_end_time, `${where}.activity_end_time`);
        const live = count(c.claimable_live_card_count, `${where}.claimable_live_card_count`);
        const note = count(c.claimable_note_card_count, `${where}.claimable_note_card_count`);
        const claimable = count(c.claimable_card_count, `${where}.claimable_card_count`);
        const actions = list(c.action_info, `${where}.action_info`).map((a, j) => {
            const at = `${where}.action_info[${j}]`;
            obj(a, at);
            const action = text(a.action, `${at}.action`, { empty: false });
            const target = a.target === undefined || a.target === null ? null : text(a.target, `${at}.target`);
            const extra = extraKeys(a, ['label', 'variant', 'action', 'target']);
            return {
                label: text(a.label, `${at}.label`),
                action,
                actionKnown: ACTIONS.includes(action),
                variant: text(a.variant, `${at}.variant`),
                // a link's target is a page of the console (masked for an account parameter); a claim has none that is used
                target: action === 'link' && target !== null ? maskLink(target) : null,
                ...(extra.length ? { extraFields: extra } : {}),
            };
        });
        const extra = extraKeys(c, known);
        return {
            scene,
            title: text(c.title, `${where}.title`),
            brief: text(c.activity_brief, `${where}.activity_brief`),
            hasCover: text(c.task_cover_url, `${where}.task_cover_url`) !== '',
            // 0 is the platform's "no time" (the page prints a time only when the end is set); an end in the past is still listed
            time: {
                startMs,
                endMs,
                startsAt: startMs > 0 ? stamp(startMs) : null,
                endsAt: endMs > 0 ? stamp(endMs) : null,
                shownByPage: endMs > 0,
                endedBeforeNow: endMs > 0 && endMs < nowMs,
            },
            rewardLabel: own(REWARD_LABELS, scene) ?? '最高领',
            maxReward: { unit: '曝光', ...shownNumber(c.max_reward_quota, `${where}.max_reward_quota`, { wan: true }) },
            claimedReward: { unit: '曝光', ...shownNumber(c.claimed_reward_quota, `${where}.claimed_reward_quota`, { wan: true }) },
            claimable: {
                live,
                note,
                claimableCardCount: claimable,
                pageSum: live + note,
                claimableCardCountIsLivePlusNote: claimable === live + note,
            },
            actions,
            ...(extra.length ? { extraFields: extra } : {}),
        };
    });
    return {
        platformVerdict: verdict,
        total,
        cardsKeyOmitted: omitted,
        count: cards.length,
        complete: total === cards.length,
        cards,
        duplicateScenes: duplicates(cards.map((c) => c.scene)),
        extraFields: extraKeys(data, ['response', 'cards', 'total']),
        // the page's index component: the 当前有激励待领取 badge of the card section needs a task with a claimable card (and at least one card row of list_cards)
        anyClaimable: cards.some((c) => c.claimable.claimableCardCount > 0),
        claimableCardsByThePageSum: cards.reduce((a, c) => a + c.claimable.pageSum, 0),
        endedBeforeNow: cards.filter((c) => c.time.endedBeforeNow).map((c) => c.scene),
        actionsThatClaim: cards.reduce((a, c) => a + c.actions.filter((x) => x.action === 'claim').length, 0),
    };
}

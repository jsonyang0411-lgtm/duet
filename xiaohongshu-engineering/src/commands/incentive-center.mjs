// `incentive-center`: 激励中心 (/app-seller/incentive-center — not in the 千帆 menu; frontend sellerark, src/ark/incentive-center.mjs). Read only: what the page shows when it loads — the
// 流量卡 the shop holds, the 激励效果 of a window, the 领用账号 select and the 激励活动 task cards. Nothing is claimed and no account is saved as the default: a task card's 领取 button and the
// page's own save of the default account are the writes of this page and are not sent (src/read-guard.mjs does not register them).
//
//   --view cards     the 流量卡 section (list_cards)
//   --view effect    the 激励效果 of the window(s) (get_effect; --window)
//   --view accounts  the 领用账号 select (list_reward_accounts): counts and field names only
//   --view tasks     the 激励活动 cards (list_tasks)
//   --view all       the four (default)

import { usageError } from '../errors.mjs';
import { filterEntry, settle, unverifiedFilters } from '../filter-report.mjs';
import {
    DEFAULT_WINDOW, INCENTIVE_APP, REQUESTS, TASK_CHANNEL, WINDOWS, compareWindows, readAccounts, readCards, readEffect, readTasks, specOf,
} from '../ark/incentive-center.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, rawWarning, req, withPage } from './named.mjs';

const VIEWS = ['all', 'cards', 'effect', 'accounts', 'tasks'];
export const options = { ...PAGE_OPTIONS, view: { type: 'string' }, window: { type: 'string' }, raw: { type: 'boolean' } };

export const help = `xhs incentive-center — 激励中心 (/app-seller/incentive-center; read only)

  --view <v>             all (default) | cards (流量卡) | effect (激励效果) | accounts (领用账号) | tasks (激励活动)
  --window <w>           effect: the page's tabs, 1 | 7 | 30 days (1d | 7d | 30d too) or all three — default ${DEFAULT_WINDOW}, as the page opens. The platform answers a window of whole Beijing days
                         ending yesterday; each answer is held to the number of days asked, and --window all also compares the three. Nothing else is sent
  --raw                  the platform's answers as sent (the reward accounts' names, ids and avatars, the tasks' cover links) — marks the result sensitive
${PAGE_HELP}
What the page shows is what the answers say, nothing more: a task card lists its buttons (action "claim" is the 领取 button, "link" opens a page) and how many 流量卡 are claimable —
nothing is claimed. A card's face value is the page's tooltip (直播 1000 曝光/张, 笔记 500 曝光/张); the quotas of a task are the platform's display texts for 曝光 ("4000", "2万"; a
number parsed from "万" is marked inferred). The reward accounts are the shop's C-end accounts the live cards are paid to: only their number, whether a default is set and the field
names are returned — never a nickname, id or avatar (--raw has them). Times are Beijing time; an activity time of 0 is no time (the page prints none).
`;

const WINDOW_CHOICES = Object.freeze({ 1: 1, 7: 7, 30: 30, '1d': 1, '7d': 7, '30d': 30 });

export function parseOptions(opts) {
    const view = String(opts.view ?? 'all');
    if (!VIEWS.includes(view)) throw usageError(`--view must be one of ${VIEWS.join(' | ')} (got "${view}")`);
    const wantsEffect = view === 'all' || view === 'effect';
    let windows = [DEFAULT_WINDOW];
    if (opts.window !== undefined) {
        if (!wantsEffect) throw usageError('--window is for the 激励效果: use --view effect or all');
        const w = String(opts.window);
        if (w === 'all') windows = Object.keys(WINDOWS).map(Number);
        else if (Object.hasOwn(WINDOW_CHOICES, w)) windows = [WINDOW_CHOICES[w]];
        else throw usageError(`--window must be one of ${Object.keys(WINDOWS).join(' | ')} (days) or all (got "${w}"); those are the page's tabs, and no other value is sent`);
    }
    return { view, windows, raw: Boolean(opts.raw) };
}

const describe = (name, days) => `${REQUESTS[name].method} ${REQUESTS[name].path}${name === 'effect' ? ` {range_day: "${WINDOWS[days]}"}` : name === 'tasks' ? ` {channel: "${TASK_CHANNEL}"}` : ''}`;

export async function run(opts, ctx) {
    const { view, windows, raw } = parseOptions(opts);
    const now = ctx.now ? ctx.now() : new Date();
    const nowMs = now.getTime();
    const wants = (v) => view === 'all' || view === v;
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const answers = {};
        const requests = [];
        const problems = [];
        const observations = [];
        const filtersChecked = [];
        const result = { site: site.id, view, asOf: new Date(nowMs + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19) };
        const send = async (name, { days } = {}) => {
            const out = await readPlatform(t, req(site, REQUESTS[name].path, specOf(name, { days })), { timeoutMs, app: INCENTIVE_APP });
            requests.push(describe(name, days));
            return out.data;
        };
        const keep = (key, data) => { if (raw) answers[key] = data; return data; };

        // the page's order: the flow cards, the effect, the account select, the task cards
        let cards = null;
        if (wants('cards')) {
            cards = readCards(keep('cards', await send('cards')));
            if (!cards.totalIsSumOfCards) observations.push(`list_cards: total_unused_count is ${cards.totalUnusedCount}, the cards add up to ${cards.sumOfCards}`);
            if (cards.duplicateTypes.length) observations.push(`list_cards: card type(s) ${cards.duplicateTypes.join(', ')} appear more than once`);
            if (cards.extraFields.length) observations.push(`list_cards: unseen answer field(s): ${cards.extraFields.join(', ')}`);
            if (cards.cardsKeyOmitted) observations.push('list_cards: the answer has no cards key and a total of 0: read as an empty list');
            for (const c of cards.cards) if (c.extraFields) observations.push(`list_cards: card type ${c.cardType} has unseen field(s): ${c.extraFields.join(', ')}`);
            for (const c of cards.cards) {
                if (!c.knownToPage) observations.push(`list_cards: card type ${c.cardType} is not in the page's dictionary (1 直播流量卡, 2 笔记流量卡): the page names it 流量卡`);
                if (c.quotaCheck === 'fails') observations.push(`list_cards: card type ${c.cardType} holds ${c.totalUnusedQuota} exposures for ${c.unusedCount} card(s), not ${c.unusedCount} × ${c.faceExposure} as the page's tooltip says`);
            }
            result.cards = cards;
        }

        if (wants('effect')) {
            const effects = [];
            for (const days of windows) {
                const e = readEffect(keep(`effect.${WINDOWS[days]}`, await send('effect', { days })), { days, nowMs });
                effects.push(e);
                const entry = filterEntry('window', WINDOWS[days], 'the answer\'s start_time and end_time span exactly the asked number of days (get_effect has no echo of range_day: the window is the echo)', 'exact');
                entry.rows_checked = 1;
                settle(entry, 1);
                if (!e.window.appliesTheAskedWindow) {
                    entry.verdict = 'rejected';
                    problems.push(`get_effect ${WINDOWS[days]}: the answer's window is ${e.window.spanDays} day(s) (${e.window.startsAt} .. ${e.window.endsAt}), not ${days}: the platform did not apply range_day`);
                }
                filtersChecked.push(entry);
                if (!e.window.endsYesterday) observations.push(`get_effect ${WINDOWS[days]}: the window ends ${e.window.endDate}, not yesterday (${e.window.yesterday})`);
                if (!e.window.startsAtBeijingMidnight || !e.window.endsAtEndOfBeijingDay) observations.push(`get_effect ${WINDOWS[days]}: the window is not whole Beijing days (${e.window.startsAt} .. ${e.window.endsAt})`);
                if (e.duplicateTypes.length) observations.push(`get_effect ${WINDOWS[days]}: card type(s) ${e.duplicateTypes.join(', ')} have more than one row`);
                if (e.extraFields.length) observations.push(`get_effect ${WINDOWS[days]}: unseen answer field(s): ${e.extraFields.join(', ')}`);
                for (const c of e.cards) if (c.extraFields) observations.push(`get_effect ${WINDOWS[days]}: card type ${c.cardType} has unseen field(s): ${c.extraFields.join(', ')}`);
                for (const u of e.unparsed) observations.push(`get_effect ${WINDOWS[days]}: ${u} is not plain digits (its text is returned, not parsed)`);
            }
            result.effect = {
                windows: effects,
                ...(effects.length > 1 ? { comparison: compareWindows(effects) } : {}),
            };
            if (effects.length > 1) {
                const c = result.effect.comparison;
                if (c.windowsAreIdentical) problems.push('get_effect answered the same window for different asked values: range_day was not applied');
                if (!c.sameEnd) observations.push('get_effect: the windows do not end at the same instant');
                if (!c.nested) observations.push('get_effect: a longer window does not start before the shorter ones');
                for (const s of c.valuesShrinkingWithALongerWindow) observations.push(`get_effect: ${s}`);
            }
        }

        if (wants('accounts')) {
            const accounts = readAccounts(keep('accounts', await send('accounts')));
            if (accounts.distinct !== accounts.count) observations.push('list_reward_accounts: an account id appears more than once');
            if (accounts.hasDefault && accounts.defaultIsListed === false) observations.push('list_reward_accounts: the default account is not among the listed accounts');
            if (accounts.extraFields.length) observations.push(`list_reward_accounts: unseen answer field(s): ${accounts.extraFields.join(', ')}`);
            result.accounts = accounts;
        }

        let tasks = null;
        if (wants('tasks')) {
            tasks = readTasks(keep('tasks', await send('tasks')), { nowMs });
            if (!tasks.complete) problems.push(`list_tasks: the answer's total is ${tasks.total} and ${tasks.count} card(s) came back; the request has no paging, so the list is not complete`);
            if (tasks.duplicateScenes.length) observations.push(`list_tasks: scene(s) ${tasks.duplicateScenes.join(', ')} appear more than once`);
            if (tasks.extraFields.length) observations.push(`list_tasks: unseen answer field(s): ${tasks.extraFields.join(', ')}`);
            if (tasks.cardsKeyOmitted) observations.push('list_tasks: the answer has no cards key and a total of 0: read as an empty list');
            for (const c of tasks.cards) {
                if (!c.claimable.claimableCardCountIsLivePlusNote) observations.push(`list_tasks ${c.scene}: claimable_card_count is ${c.claimable.claimableCardCount}, live ${c.claimable.live} + note ${c.claimable.note} is ${c.claimable.pageSum}`);
                for (const a of c.actions) if (!a.actionKnown) observations.push(`list_tasks ${c.scene}: action "${a.action}" is not one the page handles (claim, link)`);
                if (c.extraFields) observations.push(`list_tasks ${c.scene}: unseen field(s): ${c.extraFields.join(', ')}`);
                for (const a of c.actions) if (a.extraFields) observations.push(`list_tasks ${c.scene}: a button has unseen field(s): ${a.extraFields.join(', ')}`);
                if (c.maxReward.value === null) observations.push(`list_tasks ${c.scene}: max_reward_quota ${JSON.stringify(c.maxReward.text)} is not plain digits or a 万 text (returned as text)`);
                if (c.claimedReward.value === null) observations.push(`list_tasks ${c.scene}: claimed_reward_quota ${JSON.stringify(c.claimedReward.text)} is not plain digits or a 万 text (returned as text)`);
            }
            // the page sends one channel and the answer has neither an echo of it nor a channel on a row: it cannot be held to anything
            filtersChecked.push(...unverifiedFilters([{ filter: 'channel', asked: TASK_CHANNEL }], tasks.count,
                'the answer carries no echo of the channel and its rows have no channel field; "pc" is the one value the page sends, so nothing else is asked'));
            result.tasks = tasks;
        }

        if (cards !== null && tasks !== null) {
            // the page's rule for the 当前有激励待领取 badge of the card section: a card row from list_cards and a claimable card on a task
            result.page = {
                route: '/app-seller/incentive-center',
                pendingClaimBadge: cards.cards.length > 0 && tasks.anyClaimable,
                rule: 'list_cards has at least one card row and some list_tasks card has claimable_card_count above 0 (page component → FlowCardSection hasClaimable)',
            };
        }

        result.filtersChecked = filtersChecked;
        result.requests = requests;
        result.observations = observations;
        result.problems = problems;
        result.complete = problems.length === 0;
        for (const p of problems) ctx.note(`[CHECK] ${p}`);
        result.units = {
            times: 'Beijing time; start_time and end_time are millisecond epochs. An activity time of 0 is no time. A get_effect window is whole Beijing days: start at 00:00:00, end at 23:59:59.999',
            cards: 'unused_count counts 流量卡 (张); total_unused_quota is the exposures (曝光) the unused cards carry. Face values are the page\'s tooltip only (直播 1000, 笔记 500 曝光/张: the note value is also the home page\'s 新帆计划 tip); the check quota = count × face is vacuous while every count is 0',
            effect: 'a text of the platform\'s, shown as it is: 已用流量卡 (张), 额外曝光量 (曝光), 额外访问用户数 (人), 额外GMV (元: the page\'s tooltip says 单位：元). The units are the page\'s labels and tooltip only; no second source has reconciled them',
            tasks: 'max_reward_quota and claimed_reward_quota are the platform\'s display texts of an exposure quota (曝光); a number parsed from a 万 text is an inference (万 = 10,000)',
        };
        result.notes = [
            'the page sends four reads when it loads and nothing else of this page\'s own; its writes — the 领取 button (claim_activity_traffic_card) and the save of the default 领用账号 (save_default_reward_acount, sent by the page whenever the select changes) — are not sent and not registered',
            `list_tasks is asked with the one channel the page sends (${TASK_CHANNEL}); get_effect with the page's three windows only`,
            'every value shown for a card type the answer has no row for would be the page\'s own default (0 and ¥0.00), not the platform\'s statement: absentTypes says which',
        ];
        result.withheld = ['the reward accounts\' nicknames, ids and avatars (--raw has them)', 'cover and logo links', 'a task link\'s account parameters (masked)'];
        if (raw) {
            rawWarning(ctx, 'the reward accounts\' nicknames, ids and avatars, as the platform sent them');
            result.raw = answers;
        }
        return { result, sensitive: raw };
    });
}

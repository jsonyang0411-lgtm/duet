// 售后助手 · 启用 / 停用 / 删除一条策略 (the 售后助手 strategy list's switch and 「删除」, /app-order/auto/aftersale): the one request, the page's rule for when its switch works, and what
// the list must show afterwards. Pure — no browser, no network.
//
// A strategy that is ON handles the after-sales orders that match it BY ITSELF — it can refund them, with nobody pressing anything ("策略一旦启用会对符合条件的售后单自动执行（含自动退款）").
// So turning one on is a standing authority to move the seller's money, not a one-time act: this is the highest-risk switch of the whole 售后 module, and what it does to a given order
// afterwards is the strategy's own settings (aftersale-assistant --view strategies,templates shows them in the template's units). Disabling and enabling undo each other; deleting
// does not (the page: 「删除后该策略将不会再覆盖售后活动，已生效的售后订单将不受影响」).
//
// Page code (fulfillmentaftersaleark chunk 488.d2ec220f module 11194 `AssistanceStrategyListPane`: the switch `_` and `D` @~13500, the row's `canEdit` / `status`; chunk 970.0bbe54c5
// module 91253 `updateAssistanceStrategyStatus` / `deleteAssistanceStrategy`; the wrapper `N` in index.bc91e31f module 28512, httpPost, transform true: snake_case, no bill-type).
// No request was ever captured or sent: the account's two strategies are not to be touched without a written agreement.
//
//   POST after-sales/assistant/change  {strategy_id, change_status_type}     1 启用 · 2 停用 · 3 删除        (the page's {strategyId, changeStatusType})
//
// The page's switch is disabled — and its click returns without asking — for a strategy that `canEdit === false` and is not on (`!1 === canEdit && 1 !== status`): such a strategy can
// be turned OFF and deleted but not turned on. Everything else is allowed by the page; the platform may refuse more, and says so in its answer.

import { usageError } from '../errors.mjs';
import { toWire } from './wire-case.mjs';
import { ASSISTANT_ACTIONS } from './aftersale-forms-write.mjs';

export { AFTERSALE_APP } from './aftersales.mjs';
export const ASSISTANT_CHANGE_PATH = 'edith:/after-sales/assistant/change';
export const WRITE_ID = 'aftersale.assistant.change';
/** `status` 1 is "enabled" on the page (`1===status ? "启用" : "关闭"`); every other value is shown as 关闭. */
export const ENABLED_STATUS = 1;

export const ASSISTANT_ACTION_NAMES = Object.freeze(Object.keys(ASSISTANT_ACTIONS));
export const ACTION_LABEL = Object.freeze({ enable: '启用（确认开启该策略吗？开启后该策略将会覆盖售后活动）', disable: '停用（确认禁用该策略吗？禁用后该策略将不会再覆盖售后活动）', delete: '删除（确认删除该策略？删除后该策略将不会再覆盖售后活动）' });

/** The operator's inputs → { strategy, action }. The strategy id is the list row's `strategyId` (digits). */
export function assistantOptions(opts = {}) {
    const one = (v) => (Array.isArray(v) ? v[v.length - 1] : v);
    const s = String(one(opts.strategy ?? '')).trim();
    if (!/^[1-9]\d{0,17}$/.test(s) || !Number.isSafeInteger(Number(s))) {
        throw usageError(`--strategy takes a strategy id (digits, as "xhs aftersale-assistant --view strategies" lists them); got "${s.slice(0, 24)}"`);
    }
    const a = typeof opts.action === 'string' ? opts.action.trim() : '';
    if (!ASSISTANT_ACTION_NAMES.includes(a)) {
        throw usageError(`--action is required: ${ASSISTANT_ACTION_NAMES.map((n) => `${n} (${ACTION_LABEL[n]})`).join(' | ')}`,
            'Enabling lets the strategy handle matching after-sales orders by itself — refunds included; disabling and enabling undo each other, deleting is not undone.');
    }
    return { strategy: Number(s), action: a };
}

export const assistantBody = (strategyId, action) => toWire({ strategyId, changeStatusType: ASSISTANT_ACTIONS[action] });

/** The strategy row's own words for the row of the result: no seller id (the row's `sellerId` is not carried by strategiesOf). */
export function strategySummary(row) {
    const pick = ['strategyId', 'strategyName', 'status', 'enabled', 'canEdit', 'type', 'strategyTemplateName', 'actionTypeName', 'returnTypeName', 'orderStatusName', 'priority',
        'singleApplyPriceLimit', 'singleDayPriceLimit', 'singleDayInterceptLimit'];
    return Object.fromEntries(pick.filter((k) => row[k] !== undefined).map((k) => [k, row[k]]));
}

/**
 * Whether the switch can be pressed for this strategy now, and what the list must show afterwards. → { conflict } | { atDesired } | { body, requested, … }.
 * @param {object|null} row   strategiesOf's row of the strategy (null: the complete list does not have it)
 * @param {string} action     enable | disable | delete
 */
export function judgeAssistant({ row, strategy, action, listComplete }) {
    if (!listComplete) {
        return { conflict: 'the strategy list could not be read completely (a page was short, or the total moved): whether this strategy exists, and its state, are not known' };
    }
    if (row === null) return { conflict: `the strategy list has no strategy ${strategy} ("xhs aftersale-assistant --view strategies" lists them); nothing was sent` };
    const enabled = row.status === ENABLED_STATUS;
    if (action === 'enable') {
        if (enabled) return { atDesired: true };
        if (row.canEdit === false) {
            return { conflict: `the page's switch is disabled for strategy ${strategy}: canEdit is false and it is not on (\`!1 === e.canEdit && 1 !== e.status\`); it can be turned off or deleted, not turned on` };
        }
    } else if (action === 'disable') {
        if (!enabled) return { atDesired: true };
    }
    const requested = action === 'delete' ? { strategyId: strategy, listed: false } : { strategyId: strategy, enabled: action === 'enable' };
    return { body: assistantBody(strategy, action), requested, info: { action, statusBefore: row.status, enabledBefore: enabled, canEdit: row.canEdit ?? null } };
}

/** What the list shows of the strategy now: its on / off, or that it is gone. `rows` is a COMPLETE read of the list. */
export function observedAfter(rows, strategy, action) {
    const row = rows.find((r) => r.strategyId === strategy);
    if (action === 'delete') return { strategyId: strategy, listed: row !== undefined };
    if (!row) return { strategyId: strategy };
    return { strategyId: strategy, enabled: row.status === ENABLED_STATUS };
}

export const ASSISTANT_SET_UNITS = Object.freeze({
    status: 'status 1 is 启用, every other value 关闭 (the page\'s own reading); change_status_type 1 启用 · 2 停用 · 3 删除',
    standing: 'an enabled strategy acts on matching after-sales orders by itself, refunds included: its settings (the template\'s units: 分, seconds, hours of the day) are in "xhs aftersale-assistant --view strategies,templates"',
});

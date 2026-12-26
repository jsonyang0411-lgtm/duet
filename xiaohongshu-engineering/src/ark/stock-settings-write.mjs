// 商品 · 库存设置 的写 (the 低库存提醒设置 modal and the 库存回补设置 tab): the requests and the judgements around them. Pure — no browser, no network.
//
// Both are SHOP-WIDE settings the seller's own tools follow (a notification threshold; whether stock is given back when an order is closed before it ships) — not
// something a buyer sees. Both are put back by writing the old value. The page code (itemark chunks 4953 / 4839 / 3801; the spec read from them is in
// docs/REVERSE-ENGINEERING.md §第十九轮) sends them with `transform: true`, so the keys are snake_case on the wire:
//
//   POST /api/edith/low_inventory_alarm              {low_inventory_alarm_enable: boolean, low_inventory_alarm_threshold: number}      (only when LOW_INVENTORY_ALARM_WRITE_GRAY is on;
//                                                     otherwise the page writes a legacy service, /ark/api/v1/seller/low_stock_mark, which this tool does not call)
//   POST /api/edith/inventory/set_rollback_strategy  {rollback_quantity_before_ship: boolean}                                           (only for an account in INVENTORY_ROLLBACK_STRATEGY_GRAY)
//
// What the page does with the alarm: it sends `enable ?? false` and, for the threshold, `enable && threshold != null ? threshold : 0` — a disabled alarm is saved with threshold 0 —
// and refuses an enabled alarm whose threshold is empty ("提醒设置选项不能为空") or <= 0 ("提醒设置选项不能小于等于0"). The input has no integer precision; whether the
// platform accepts a fraction is not known, so this tool sends whole numbers only. The pages ignore the write's answer; the result is the read back.

import { usageError } from '../errors.mjs';

export const ALARM_WRITE_PATH = 'edith:/low_inventory_alarm';
export const ALARM_WRITE_GRAY = 'LOW_INVENTORY_ALARM_WRITE_GRAY';
export const ROLLBACK_WRITE_PATH = 'edith:/inventory/set_rollback_strategy';
export const SETTINGS_APP = 'itemark';
/**
 * The settings are read from a cache that lags the write: live 2026-10-09 the read still answered the old value right after a write that the platform had accepted, and the new value
 * a few seconds later (docs/VALIDATION.md §三十三). So the read-back waits and reads again — reads only, never the write — while it is not at the requested state.
 */
export const SETTINGS_SETTLE = Object.freeze({ attempts: 4, delayMs: 2000 });

/** The alarm request body, as the page builds it: the switch, and a threshold that is 0 whenever the switch is off. */
export function alarmBody({ enable, threshold }) {
    if (typeof enable !== 'boolean') throw usageError('the alarm switch must be true or false');
    if (enable) {
        if (!Number.isSafeInteger(threshold) || threshold <= 0) throw usageError('an enabled alarm needs a threshold that is a whole number above 0 (the page: 提醒设置选项不能小于等于0)');
    } else if (threshold !== undefined && threshold !== 0) {
        throw usageError('a disabled alarm is saved with threshold 0: leave --threshold out when turning the alarm off');
    }
    return { low_inventory_alarm_enable: enable, low_inventory_alarm_threshold: enable ? threshold : 0 };
}

/** `--enable` / `--threshold` → { enable, threshold }. */
export function readAlarmOptions({ enable, threshold }) {
    const bool = (name, v) => {
        if (v === 'true' || v === true) return true;
        if (v === 'false' || v === false) return false;
        throw usageError(`--${name} must be true or false (got "${v}")`);
    };
    if (enable === undefined) throw usageError('--enable true|false is required');
    const on = bool('enable', enable);
    let t;
    if (threshold !== undefined) {
        if (!/^\d+$/.test(String(threshold).trim())) throw usageError(`--threshold must be a whole number (got "${threshold}")`);
        t = Number(String(threshold).trim());
        if (!Number.isSafeInteger(t)) throw usageError('--threshold is too large');
    }
    if (on && t === undefined) throw usageError('--threshold <n> is required when the alarm is turned on (件: a message goes out when an on-sale spec\'s stock is at or below it)');
    if (!on && t !== undefined && t !== 0) throw usageError('a disabled alarm is saved with threshold 0: leave --threshold out when turning the alarm off');
    return { enable: on, threshold: on ? t : undefined };
}

/** What the alarm is now against what is asked: already there, or the change. A disabled alarm has threshold 0 whatever it held before. */
export function judgeAlarm({ current, want, writeGray }) {
    if (writeGray !== true) return { conflict: `${ALARM_WRITE_GRAY} is off for this account: the page then writes a legacy service (/ark/api/v1/seller/low_stock_mark) that this tool does not call` };
    if (!current?.available) return { conflict: `the alarm setting cannot be read (${current?.reason ?? 'not available'}), so the write could not be read back` };
    const target = { enabled: want.enable, threshold: want.enable ? want.threshold : 0 };
    const same = current.enabled === target.enabled && (current.enabled ? current.threshold === target.threshold : true);
    return same ? { atDesired: true, target } : { target };
}

/** The rollback request body: the choice for 等待发货 → 订单关闭 (true 回补库存 / false 不回补库存). */
export function rollbackBody({ rollback }) {
    if (typeof rollback !== 'boolean') throw usageError('the rollback choice must be true or false');
    return { rollback_quantity_before_ship: rollback };
}

export function readRollbackOption(v) {
    if (v === undefined) throw usageError('--rollback true|false is required (true 回补库存 / false 不回补库存 when an order is closed before it ships)');
    if (v === 'true' || v === true) return true;
    if (v === 'false' || v === false) return false;
    throw usageError(`--rollback must be true or false (got "${v}")`);
}

export function judgeRollback({ inGray, current, rollback }) {
    if (inGray !== true) return { conflict: 'the account is not in the gray for the 库存回补设置 tab: the page hides it and does not send this write' };
    return current === rollback ? { atDesired: true } : {};
}

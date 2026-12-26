// `stock-settings`: the settings of the stock pages — the 低库存提醒设置 (the low-inventory alarm) and the 库存回补设置 (the stock rollback
// strategy). Read only: nothing is set. The page's own writes — POST low_inventory_alarm, POST inventory/set_rollback_strategy — are not built and
// are not in the read guard's registry.
//
//   inventory/gray_config                     GET            which service answers the alarm setting (LOW_INVENTORY_ALARM_READ_GRAY)
//   low_inventory_alarm                       GET            the alarm: {low_inventory_alarm: {low_inventory_alarm_enable, low_inventory_alarm_threshold}}
//   inventory/get_rollback_strategy_gray      POST no body   {in_gray}: whether the account has the 库存回补设置 tab
//   inventory/query_rollback_strategy         POST no body   {rollback_strategy: {rollback_quantity_before_ship}}
//
// The reads follow the page's own order and gates: the alarm is read from low_inventory_alarm only when the READ gray is on (otherwise the page
// reads a legacy service this tool has not captured, and the setting is reported as not available, not guessed), and the strategy only when the
// account is in the gray (the page hides the tab and does not ask otherwise). Every field is required: a missing switch is a changed answer, not "off".

import { ALARM_MEANING, ALARM_READ_GRAY, INVENTORY_APP, INVENTORY_PATHS, ROLLBACK_MEANING, alarmSetting, grayFlag, grayFlags, rollbackGray, rollbackStrategy } from '../ark/inventory.mjs';
import { readPlatform } from '../platform.mjs';
import { PAGE_HELP, PAGE_OPTIONS, req, withPage } from './named.mjs';

export const options = { ...PAGE_OPTIONS };

export const help = `xhs stock-settings — the stock pages' settings: the low-inventory alarm and the stock rollback strategy (read only)

  Reads, in the page's order: the gray switches, the low-inventory alarm (低库存提醒设置), whether the account has the 库存回补设置 tab, and its strategy.
  Nothing is set: changing the alarm or the strategy (and exporting) is not built.
${PAGE_HELP}
result.lowInventoryAlarm      enabled / threshold (件) — the 自定义预警: while it is on, a notification goes out when an on-sale item's spec has
                              stock at or below the threshold; while it is off the page greys out the stock list's 低库存 filter
result.rollbackStrategy       rollbackQuantityBeforeShip — whether stock is given back when an order is closed before it ships (等待发货 → 订单关闭);
                              等待买家付款 → 订单关闭 always rolls back. It applies to every item of the shop
result.gray                   the platform's gray switches as sent (booleans)
A setting that is behind a gray switch the account is not in is reported as available: false with the reason — never as a default value.
`;

/**
 * The alarm setting the way the page reads it: the gray table first, then low_inventory_alarm when its READ switch is on. Returns
 * { flags, alarm } with alarm = { available: true, enabled, threshold, source } or { available: false, reason }. Throws what the reads throw
 * (a platform error, a changed answer): the caller decides whether a setting it could not read is fatal.
 */
export async function readAlarmSetting(read) {
    const flags = grayFlags((await read(INVENTORY_PATHS.grayConfig)).data);
    if (!grayFlag(flags, ALARM_READ_GRAY)) {
        return { flags, alarm: { available: false, reason: `${ALARM_READ_GRAY} is off: the page reads the alarm from a legacy service (LOW_STOCK_MARK) that this tool has not captured, so the setting is not read` } };
    }
    const a = alarmSetting((await read(INVENTORY_PATHS.lowAlarm)).data);
    return { flags, alarm: { available: true, ...a, source: `GET low_inventory_alarm (${ALARM_READ_GRAY} is on)` } };
}

export async function run(opts, ctx) {
    return withPage(opts, ctx, async ({ site, t, timeoutMs }) => {
        const read = (path, extra) => readPlatform(t, req(site, path, extra), { timeoutMs, app: INVENTORY_APP });
        const { flags, alarm } = await readAlarmSetting(read);
        const inGray = rollbackGray((await read(INVENTORY_PATHS.rollbackGray, { method: 'POST' })).data);
        const rollback = inGray
            ? { available: true, inGray, ...rollbackStrategy((await read(INVENTORY_PATHS.rollbackStrategy, { method: 'POST' })).data) }
            : { available: false, inGray, rollbackQuantityBeforeShip: null, reason: 'the account is not in the gray for the 库存回补设置 tab: the page hides it and does not ask for the strategy' };
        return {
            result: {
                site: site.id,
                lowInventoryAlarm: { ...alarm, meaning: ALARM_MEANING },
                rollbackStrategy: { ...rollback, meaning: ROLLBACK_MEANING },
                gray: flags,
            },
        };
    });
}

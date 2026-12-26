// `stock-alarm-set`: turn the 低库存提醒设置 (the low-inventory alarm) on with a threshold, or off — the page's modal save (src/ark/stock-settings-write.mjs).
//
// Write, shop-wide setting. Preview unless --execute. With --execute the gray table and the current alarm are read first (the write gray off, the setting not readable → STATE_CONFLICT;
// already the setting asked → NO_CHANGE_NEEDED; nothing sent for either), then ONE POST low_inventory_alarm, then the alarm is read again and must be what was asked. Turning the
// alarm off saves threshold 0, as the page does. The alarm sends a notification when an on-sale spec's stock is at or below the threshold; nothing a buyer sees. Put back by writing the old values.
//
// The setting is read from a cache that lags the write by a few seconds (live 2026-10-09: the write was accepted and took effect, the read right after still showed the old value), so the
// read-back waits and reads again (SETTINGS_SETTLE: reads only, the write is never repeated). Run on the real platform and read back 2026-10-09 (docs/VALIDATION.md §三十三).

import { grayFlag } from '../ark/inventory.mjs';
import { ALARM_WRITE_GRAY, ALARM_WRITE_PATH, SETTINGS_APP, SETTINGS_SETTLE, alarmBody, judgeAlarm, readAlarmOptions } from '../ark/stock-settings-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { readAlarmSetting } from './stock-settings.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'inventory.alarm.set';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, enable: { type: 'string' }, threshold: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs stock-alarm-set — the low-inventory alarm (低库存提醒设置): on with a threshold, or off (preview unless --execute)

  --enable <true|false>   the 自定义预警 switch (required)
  --threshold <n>         件, a whole number above 0, required when turning the alarm on: a notification goes out when an on-sale spec's stock is at or below it.
                          Leave it out when turning the alarm off (the page saves threshold 0)
  --execute               read the gray flags and the alarm, send ONE low_inventory_alarm, read the alarm back
${WRITE_PAGE_HELP}
Refused before sending when the account's write gray (${ALARM_WRITE_GRAY}) is off — the page then writes a legacy service this tool does not call — or when the
alarm cannot be read. Shop-wide; put back by writing the old values (the row's undo says how). Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less, 2 usage, 77 login.
`;

export async function run(opts, ctx) {
    const want = readAlarmOptions({ enable: opts.enable, threshold: opts.threshold });
    const body = alarmBody({ enable: want.enable, threshold: want.threshold });
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = {
        kind: 'low-inventory-alarm', id: 'shop', request: req(site, ALARM_WRITE_PATH, { body }),
        requested: { enabled: body.low_inventory_alarm_enable, threshold: body.low_inventory_alarm_threshold }, unverifiable: [],
    };
    const undoFor = (alarm) => (alarm?.available ? `xhs stock-alarm-set --enable ${alarm.enabled}${alarm.enabled ? ` --threshold ${alarm.threshold}` : ''} --execute` : null);
    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: SETTINGS_APP, settle: SETTINGS_SETTLE, targets: [target], header: { object: 'low-inventory-alarm', enable: body.low_inventory_alarm_enable, threshold: body.low_inventory_alarm_threshold },
        announce: 'the gray table and the alarm read, one POST low_inventory_alarm, the alarm read again',
        undo: (tg, after, before) => (before ? undoFor(before.alarm) : null),
        recheck: () => 'xhs stock-settings   (the alarm as the platform has it now) — read before sending anything again',
        hooks: ({ read }) => ({
            readBefore: async () => {
                const { flags, alarm } = await readAlarmSetting(read);
                const writeGray = grayFlag(flags, ALARM_WRITE_GRAY);
                return { flags, alarm, judged: judgeAlarm({ current: alarm, want, writeGray }) };
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            readAfter: async () => {
                const { alarm } = await readAlarmSetting(read);
                return { id: 'shop', observed: alarm.available ? { enabled: alarm.enabled, threshold: alarm.threshold } : {} };
            },
            report: (tg, before, after) => ({ alarm: { before: { enabled: before.alarm.enabled, threshold: before.alarm.threshold }, after: { enabled: after.observed.enabled ?? null, threshold: after.observed.threshold ?? null } } }),
        }),
    });
}

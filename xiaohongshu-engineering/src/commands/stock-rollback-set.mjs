// `stock-rollback-set`: the 库存回补设置 choice for 等待发货 → 订单关闭 — give the stock back (true) or not (false) — the page's radio save (src/ark/stock-settings-write.mjs).
//
// Write, shop-wide setting. Preview unless --execute. With --execute the account's gray (the tab exists only for gray-listed sellers) and the current strategy are read first (not in the
// gray → STATE_CONFLICT; already the choice asked → NO_CHANGE_NEEDED; nothing sent for either), then ONE POST set_rollback_strategy, then the strategy is read again and must be what
// was asked. It changes how stock returns when an order is closed before it ships (the shop's stock numbers, and so what buyers can buy); put back by writing the other value.
//
// The strategy is read from a cache that lags the write by a few seconds, so the read-back waits and reads again (SETTINGS_SETTLE: reads only, the write is never repeated). Run on the real
// platform and read back 2026-10-09 (docs/VALIDATION.md §三十三).

import { INVENTORY_PATHS, rollbackGray, rollbackStrategy } from '../ark/inventory.mjs';
import { ROLLBACK_WRITE_PATH, SETTINGS_APP, SETTINGS_SETTLE, judgeRollback, readRollbackOption, rollbackBody } from '../ark/stock-settings-write.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered write this command is (src/write-guard.mjs). */
export const WRITE_ID = 'inventory.rollback.set';

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, rollback: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs stock-rollback-set — the stock rollback choice for 等待发货 → 订单关闭 (preview unless --execute)

  --rollback <true|false>   true 回补库存 (give the stock back when the order is closed before it ships) | false 不回补库存 (required)
  --execute                 read the gray and the strategy, send ONE set_rollback_strategy, read the strategy back
${WRITE_PAGE_HELP}
Applies to every item of the shop (not to a 保税入仓 logistics mode); 等待买家付款 → 订单关闭 always rolls back. Refused before sending when the account is not in the gray for the
tab. Put back by writing the other value (the row's undo says how). Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less, 2 usage, 77 login.
`;

export async function run(opts, ctx) {
    const rollback = readRollbackOption(opts.rollback);
    const body = rollbackBody({ rollback });
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const target = { kind: 'rollback-strategy', id: 'shop', request: req(site, ROLLBACK_WRITE_PATH, { body }), requested: { rollbackQuantityBeforeShip: rollback }, unverifiable: [] };
    return runWriteCommand(opts, ctx, {
        site, write: WRITE_ID, app: SETTINGS_APP, settle: SETTINGS_SETTLE, targets: [target], header: { object: 'rollback-strategy', rollback },
        announce: 'the rollback gray and strategy read, one POST set_rollback_strategy, the strategy read again',
        undo: (tg, after, before) => (before && typeof before.current === 'boolean' ? `xhs stock-rollback-set --rollback ${before.current} --execute` : null),
        recheck: () => 'xhs stock-settings   (the strategy as the platform has it now) — read before sending anything again',
        hooks: ({ read }) => ({
            readBefore: async () => {
                const inGray = rollbackGray((await read(INVENTORY_PATHS.rollbackGray, { method: 'POST' })).data);
                const current = inGray ? rollbackStrategy((await read(INVENTORY_PATHS.rollbackStrategy, { method: 'POST' })).data).rollbackQuantityBeforeShip : null;
                return { inGray, current, judged: judgeRollback({ inGray, current, rollback }) };
            },
            atDesired: (tg, before) => Boolean(before.judged.atDesired),
            conflict: (tg, before) => before.judged.conflict ?? null,
            readAfter: async () => ({ id: 'shop', observed: { rollbackQuantityBeforeShip: rollbackStrategy((await read(INVENTORY_PATHS.rollbackStrategy, { method: 'POST' })).data).rollbackQuantityBeforeShip } }),
            report: (tg, before, after) => ({ rollbackQuantityBeforeShip: { before: before.current, after: after.observed.rollbackQuantityBeforeShip } }),
        }),
    });
}

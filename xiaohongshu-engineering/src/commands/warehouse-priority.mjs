// `warehouse-priority`: set, re-order or delete the warehouse priority of ONE delivery area — the 仓库优先级 page's 设置仓库优先级 / 编辑 / 删除 (src/ark/warehouse-write.mjs).
//
// Write, internal config: it decides which warehouse is chosen first for orders to that area (the page's banner: an area with no priority takes the warehouse with the most stock).
// Preview unless --execute: the exact request as far as it is known, nothing read, nothing sent. With --execute the priority list (and, for create, the warehouses that cover the area)
// is read first, then ONE request, never retried, then the list is read again and the area's row must show it:
//   create   the area has no priority yet (the page does not stop a second one; what the platform does with it was never seen, so this refuses); --order must be exactly the
//            warehouses that cover the area (the page lists them all and lets only their order change)
//   update   --order must be exactly the row's own warehouses; sent with the row's names and ids, as the page's drawer sends them; the same order → NO_CHANGE_NEEDED
//   delete   the row's items are sent back as the list returned them (there is no zone in this body); the page says 操作不可返回
//
// The account these were built on has no warehouse of its own: no row of the priority list has ever been seen, the page code is the only source of the row's shape, and none of these
// writes has been sent.

import {
    WAREHOUSE_FORM_PATHS, WAREHOUSE_WRITE_APP, WAREHOUSE_WRITE_PATHS, findPriority, observedPriority, orderProblem, parseCovering, parseOrder, parsePriorityRow, parseZoneCode,
    priorityCreateBody, priorityDeleteBody, priorityUpdateBody, requestedPriority, shellWord,
} from '../ark/warehouse-write.mjs';
import { usageError } from '../errors.mjs';
import { promptFailure } from '../ark/platform-prompt.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, req } from './named.mjs';
import { readWarehouseLists } from './warehouse-set.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per action. */
export const WRITE_IDS = Object.freeze(['warehouse.priority.create', 'warehouse.priority.update', 'warehouse.priority.delete']);
const WRITE_OF = Object.freeze({ create: WRITE_IDS[0], update: WRITE_IDS[1], delete: WRITE_IDS[2] });

export const options = { ...PAGE_OPTIONS, ...WRITE_OPTIONS, action: { type: 'string' }, zone: { type: 'string' }, order: { type: 'string' }, execute: { type: 'boolean' } };

export const help = `xhs warehouse-priority — set, re-order or delete the warehouse priority of one delivery area (preview unless --execute)

  --action <a>      create | update | delete (required)
  --zone <code>     the delivery area's zone code (required): a province, city or district code, as the 仓库优先级 list shows it
  --order <a,b,c>   the warehouse codes in priority order, the first is chosen first (create, update): exactly the warehouses that cover the area
                    (create: "list_by_zone" — all of them; update: the row's own) — the page only re-orders them
  --execute         read the priority list (and, for create, the warehouses covering the area), send ONE request, read the list again
${WRITE_PAGE_HELP}
The page's drawer cannot pick a subset: it lists every warehouse that covers the area and lets the order change; so does this. A delete sends the row's items as the list returned them
(the page: 「是否确认删除该设置？操作不可返回」); the setting can be made again with create (new ids). An area that has no priority row is "nothing to delete" (NO_CHANGE_NEEDED, with the
areas that do have one). Not run on the real platform; the account it was built on has no warehouse of its own, so no priority row has been seen.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

export async function run(opts, ctx) {
    const action = String(opts.action ?? '');
    if (!Object.hasOwn(WRITE_OF, action)) throw usageError('--action must be create, update or delete');
    const zoneCode = parseZoneCode(opts.zone);
    if (action === 'delete') {
        if (opts.order !== undefined) throw usageError('delete takes --zone only: it removes the area\'s whole setting');
    } else if (opts.order === undefined) {
        throw usageError(`${action} needs --order <warehouse codes in priority order>`);
    }
    const order = action === 'delete' ? null : parseOrder(opts.order);
    const site = getSite(opts.site ?? DEFAULT_SITE);
    const path = WAREHOUSE_WRITE_PATHS[action === 'create' ? 'priorityCreate' : action === 'update' ? 'priorityUpdate' : 'priorityDelete'];

    // what is known before the list is read: the codes in the order asked; the names and ids are the platform's own and are `null` here (the guard refuses a null where a text is due)
    const previewBody = action === 'delete'
        ? { warehouse_priority_list: null }
        : {
            zone_code: zoneCode,
            warehouse_priority_list: order.map((c) => ({ wh_code: c, wh_name: null, ...(action === 'update' ? { id: null } : {}) })),
        };
    const target = { kind: 'warehouse-priority', id: zoneCode, request: req(site, path, { body: previewBody }), requested: {}, unverifiable: [] };

    const undo = (tg, after, before) => {
        // a created setting is taken back by deleting it (the registry's undo of create) — said once something was sent; the others need the row as it was
        if (action === 'create') return after ? `xhs warehouse-priority --action delete --zone ${shellWord(zoneCode)} --execute` : null;
        if (!before?.row) return null;
        const oldOrder = before.row.items.map((x) => x.whCode).join(',');
        if (action === 'update') return `xhs warehouse-priority --action update --zone ${shellWord(zoneCode)} --order ${shellWord(oldOrder)} --execute`;
        if (action === 'delete') return `xhs warehouse-priority --action create --zone ${shellWord(zoneCode)} --order ${shellWord(oldOrder)} --execute   (the setting comes back with new ids; the page calls a delete 操作不可返回)`;
        return null;
    };

    return runWriteCommand(opts, ctx, {
        site, write: WRITE_OF[action], app: WAREHOUSE_WRITE_APP, targets: [target], settle: { attempts: 3, delayMs: 2000 },
        header: {
            object: 'warehouse-priority', action, zone: zoneCode, ...(order ? { order } : {}),
            rowStructure: 'never seen: the account has no warehouse of its own (a list row is read as the page code reads it)',
        },
        announce: `the priority list${action === 'create' ? ' and the warehouses covering the zone' : ''} read, ONE warehouse_priority/${action}, the priority list read again`,
        previewNote: 'nothing was read or sent; with --execute the priority list is read first and the request is completed from the row (a null in the request is the platform\'s own name or id), then the list is read again',
        undo,
        recheck: () => 'xhs warehouses --kind priority   (the 仓库优先级 list as the platform has it now) — read before sending anything again',
        hooks: ({ read }) => {
            const readRows = async () => (await readWarehouseLists(read, 'priority')).map(parsePriorityRow);
            return {
                readBefore: async (tg) => {
                    const rows = await readRows();
                    const row = findPriority(rows, zoneCode);
                    if (action === 'create') {
                        if (row) return { rows, row, judged: { conflict: `zone ${zoneCode} already has a priority setting (${row.items.map((x) => x.whCode).join(' > ')}): this command's update re-orders it; a second create is not what the page's drawer does for an area that has one` } };
                        const covering = parseCovering((await read(WAREHOUSE_FORM_PATHS.byZone, { query: { zone_code: zoneCode } })).data);
                        if (covering.length === 0) return { rows, row: null, judged: { conflict: `no warehouse covers zone ${zoneCode} ("list_by_zone" is empty): the page's drawer shows 暂无仓库配送该地区 and nothing to order` } };
                        const bad = orderProblem(order, covering.map((w) => w.code), `that cover zone ${zoneCode}`);
                        if (bad) return { rows, row: null, judged: { conflict: bad } };
                        const byCode = new Map(covering.map((w) => [w.code, w]));
                        const list = order.map((c) => byCode.get(c));
                        tg.request = req(site, path, { body: priorityCreateBody({ zoneCode, list }) });
                        tg.requested = requestedPriority(order);
                        return { rows, row: null, covering, judged: {} };
                    }
                    if (!row) {
                        const known = rows.map((r) => r.zoneCode).join(', ') || 'none';
                        const why = `no priority setting for zone ${zoneCode} among the ${rows.length} the list has (zones with one: ${known})`;
                        if (action !== 'delete') return { rows, row: null, judged: { conflict: why } };
                        ctx.note(`[NO CHANGE] ${why}: nothing to delete — a wrong zone code looks the same, so check it against the list`);
                        return { rows, row: null, judged: { atDesired: true, why } };
                    }
                    if (action === 'delete') {
                        tg.request = req(site, path, { body: priorityDeleteBody({ items: row.items.map((x) => x.raw) }) });
                        tg.requested = { present: false };
                        return { rows, row, judged: {} };
                    }
                    const bad = orderProblem(order, row.items.map((x) => x.whCode), `of the row of zone ${zoneCode}`);
                    if (bad) return { rows, row, judged: { conflict: bad } };
                    if (order.every((c, i) => c === row.items[i].whCode)) return { rows, row, judged: { atDesired: true } };
                    const byCode = new Map(row.items.map((x) => [x.whCode, x]));
                    const missingId = order.find((c) => byCode.get(c).id === null);
                    if (missingId !== undefined) return { rows, row, judged: { conflict: `the row's item for warehouse ${missingId} carries no id: the page sends each item's id, and this write does not guess it` } };
                    const list = order.map((c) => ({ code: c, name: byCode.get(c).whName, id: byCode.get(c).id }));
                    tg.request = req(site, path, { body: priorityUpdateBody({ zoneCode, list }) });
                    tg.requested = requestedPriority(order);
                    return { rows, row, judged: {} };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                failure: (tg, answer) => promptFailure(answer),
                readAfter: async () => {
                    const row = findPriority(await readRows(), zoneCode);
                    const observed = action === 'delete' ? { present: row !== null } : observedPriority(row);
                    return { id: zoneCode, observed, info: { row: row ? 'listed' : 'not listed' } };
                },
                report: (tg, before, after) => ({
                    order: { before: before.row ? before.row.items.map((x) => x.whCode) : null, after: after.observed.order ?? null },
                }),
            };
        },
    });
}

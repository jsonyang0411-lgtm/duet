// `warehouse-set`: create a seller warehouse, edit one, or set the delivery areas it covers — the 仓库管理 page's 新建仓库 / 编辑仓库 / 配置配送地区 (src/ark/warehouse-write.mjs).
//
// Write, internal config (nothing a buyer sees directly, but the delivery areas decide which warehouse can ship where). Preview unless --execute: the exact request, nothing read,
// nothing sent. With --execute the warehouse list is read first and every zone code is held to the platform's zone dictionary (the cascader's own source), then ONE request, never
// retried, then the list is read again and the row must show it:
//   create    the code must be new (a code is never changed and a warehouse is never deleted or disabled — no such call exists); name, zone (a leaf of the dictionary: a town) and
//             address are required, as the page's form requires them
//   update    the form is sent whole, as the page's modal sends it: the fields not asked for are the row's own; nothing to change → NO_CHANGE_NEEDED
//   coverage  the delivery areas are REPLACED as a whole (--zones), or the row's own list is changed by --add / --remove (the page's modal is pre-filled from the row)
//
// The account these were built on has no warehouse of its own: no row of either list has ever been seen, the page code is the only source of the row's shape, and none of these writes
// has been sent. The warehouse's address and contact are the seller's own details: they are not printed (the request shows them withheld; --raw shows them and marks the result sensitive).

import { XhsError, usageError } from '../errors.mjs';
import { warehouseList } from '../ark/stock.mjs';
import { WAREHOUSE_KINDS, warehouseQuery } from '../ark/warehouse.mjs';
import {
    COVERAGE_ZONE_LEVELS, WAREHOUSE_FORM_PATHS, WAREHOUSE_WRITE_APP, WAREHOUSE_WRITE_PATHS, WAREHOUSE_ZONE_LEVELS, checkZonePath, contactProblem, coverageAfter, coverageBody,
    findWarehouse, observedCoverage, observedWarehouse, parseWarehouseRow, parseZonePath, parseZones, requestedCoverage, requestedWarehouse, shellWord, updateForm, warehouseAddressProblem,
    warehouseCodeProblem, warehouseFormBody, warehouseNameProblem, zonesQuery,
} from '../ark/warehouse-write.mjs';
import { promptFailure } from '../ark/platform-prompt.mjs';
import { DEFAULT_SITE, getSite } from '../sites.mjs';
import { PAGE_OPTIONS, WRITE_OPTIONS, WRITE_PAGE_HELP, listOption, rawWarning, readPages, req } from './named.mjs';
import { runWriteCommand } from './write-run.mjs';

/** The registered writes this command is (src/write-guard.mjs): one per action. */
export const WRITE_IDS = Object.freeze(['warehouse.create', 'warehouse.update', 'warehouse.coverage.update']);
const WRITE_OF = Object.freeze({ create: WRITE_IDS[0], update: WRITE_IDS[1], coverage: WRITE_IDS[2] });

/** The page's own page size for both lists, and the most pages one read takes (a seller with more than 500 warehouses is read incomplete and refused, never judged on a part). */
export const LIST_PAGE_SIZE = 10;
export const LIST_MAX_PAGES = 50;

export const options = {
    ...PAGE_OPTIONS, ...WRITE_OPTIONS, action: { type: 'string' }, code: { type: 'string' }, name: { type: 'string' }, zone: { type: 'string' }, address: { type: 'string' },
    'contact-name': { type: 'string' }, 'contact-tel': { type: 'string' }, zones: { type: 'list' }, add: { type: 'list' }, remove: { type: 'list' }, raw: { type: 'boolean' }, execute: { type: 'boolean' },
};

export const help = `xhs warehouse-set — create a seller warehouse, edit one, or set its delivery areas (preview unless --execute)

  --action <a>          create | update | coverage (required)
  --code <code>         the warehouse's code (required): letters, digits, "_", at most 24, not only "_". Never changed after creation
  create / update:
  --name <text>         仓库名称, at most 50 characters (create: required)
  --zone <p/c/d/t>      the zone as the codes of its path from the province down, joined with "/" — the last is the zone sent, and it must be a leaf of the
                        platform's dictionary (a town / street), as the page's cascader requires: 110000/110100/110101/110101001000 (create: required)
  --address <text>      the detailed address (create: required)
  --contact-name <t>    --contact-tel <t>   optional (the page sends an empty text when they are not given)
  coverage (the delivery areas, 配置配送地区): either
  --zones <p/c/d,…>     the whole new list of zones, each as its path (1 to 3 levels, down to a district) — REPLACES the warehouse's coverage
  --add <p/c/d,…>       zones to add to the coverage the row has now      --remove <code,…>   zone codes to take out of it
  --raw                 show the address and contact in the request (the seller's own details; the result is marked sensitive)
  --execute             read the warehouse list (and the zone dictionary), send ONE request, read the list again
${WRITE_PAGE_HELP}
Zone codes come from the platform's dictionary: xhs probe --path edith:/zone_info/zones --query '{"upper":1,"filter_non_continental":true}' --app ${WAREHOUSE_WRITE_APP} --execute
lists the provinces, and the same with "upper" set to a code lists what is below it. The dictionary is read WITHOUT the account's address gray (address/gray needs the seller id, which this
tool does not read): a code the account's page would offer but this dictionary lacks is refused, not sent.
A warehouse is never deleted or disabled by this tool or by the page, and its code never changes: a created warehouse stays. The page's 编辑仓库 sends all six fields, so an update
carries the row's own value for each field not given. Not run on the real platform; the account it was built on has no warehouse of its own, so no list row has been seen.
Exit codes: 0 preview / VERIFIED / NO_CHANGE, 1 anything less (read the row's outcome too), 2 usage or refused before sending, 77 login.
`;

const WITHHELD = '(withheld: the seller\'s own detail; --raw shows it)';
const PERSONAL_KEYS = ['address', 'contact_name', 'contact_tel'];
const WAREHOUSE_REREAD = 'xhs warehouses   (the 仓库管理 list as the platform has it now) — read before sending anything again';

/** Every row of one of the two lists, as the page's code names them (the raw rows; the caller parses them). Incomplete is refused: a write is not judged on part of a list. */
export async function readWarehouseLists(read, kind) {
    const { path, label } = WAREHOUSE_KINDS[kind];
    const r = await readPages({
        name: `${label} list`, pageSize: LIST_PAGE_SIZE, maxPages: LIST_MAX_PAGES, rowKey: kind === 'manage' ? (row) => row?.code : null,
        readPage: async (page) => {
            const inner = warehouseList((await read(path, { query: warehouseQuery({ page, pageSize: LIST_PAGE_SIZE }) })).data, `the ${label} list`);
            return { list: inner.warehouses, total: inner.count };
        },
    });
    if (!r.complete) {
        throw new XhsError('SCHEMA_MISMATCH', `the ${label} list could not be read completely (${r.problems.join('; ') || r.stop}); a write is not judged on part of a list`,
            { hint: 'Nothing was sent.' });
    }
    return r.rows;
}

/** A reader of the zone dictionary that asks each parent once. */
function zoneChildren(read) {
    const cache = new Map();
    return async (upper) => {
        if (!cache.has(upper)) cache.set(upper, parseZones((await read(WAREHOUSE_FORM_PATHS.zones, { query: zonesQuery(upper) })).data, upper));
        return cache.get(upper);
    };
}

const text = (v, flag) => {
    if (typeof v !== 'string') throw usageError(`${flag} needs a text`);
    return v;
};

export async function run(opts, ctx) {
    const action = String(opts.action ?? '');
    if (!Object.hasOwn(WRITE_OF, action)) throw usageError('--action must be create, update or coverage');
    const code = String(opts.code ?? '').trim();
    const codeProblem = warehouseCodeProblem(code);
    if (codeProblem) throw usageError(`--code: ${codeProblem}`);
    const has = (k) => opts[k] !== undefined;
    const formFlags = ['name', 'zone', 'address', 'contact-name', 'contact-tel'];
    const coverageFlags = ['zones', 'add', 'remove'];
    if (action === 'coverage') {
        for (const k of formFlags) if (has(k)) throw usageError(`--${k} belongs to --action create / update; coverage takes --zones, or --add / --remove`);
    } else {
        for (const k of coverageFlags) if (has(k)) throw usageError(`--${k} belongs to --action coverage`);
    }

    const want = {};
    if (has('name')) want.name = text(opts.name, '--name');
    if (has('address')) want.address = text(opts.address, '--address');
    if (has('contact-name')) want.contactName = text(opts['contact-name'], '--contact-name');
    if (has('contact-tel')) want.contactTel = text(opts['contact-tel'], '--contact-tel');
    if (has('zone')) {
        want.zonePath = parseZonePath(opts.zone, { maxLevels: WAREHOUSE_ZONE_LEVELS, flag: '--zone' });
        want.zoneCode = want.zonePath[want.zonePath.length - 1];
    }
    for (const [k, v, check] of [['name', want.name, warehouseNameProblem], ['address', want.address, warehouseAddressProblem]]) {
        if (v !== undefined) { const p = check(v); if (p) throw usageError(`--${k}: ${p}`); }
    }
    for (const [k, v] of [['contact-name', want.contactName], ['contact-tel', want.contactTel]]) {
        if (v !== undefined) { const p = contactProblem(v, `--${k}`); if (p) throw usageError(p); }
    }

    if (action === 'create') {
        for (const [k, v] of [['name', want.name], ['zone', want.zonePath], ['address', want.address]]) if (v === undefined) throw usageError(`create needs --${k}`);
    } else if (action === 'update') {
        if (!['name', 'zonePath', 'address', 'contactName', 'contactTel'].some((k) => want[k] !== undefined)) {
            throw usageError('update needs at least one of --name, --zone, --address, --contact-name, --contact-tel');
        }
    } else {
        const zones = has('zones') ? listOption(opts.zones) : null;
        const add = has('add') ? listOption(opts.add) : null;
        const remove = has('remove') ? listOption(opts.remove) : null;
        if ((zones !== null) === (add !== null || remove !== null)) throw usageError('coverage takes --zones (the whole new list), or --add and / or --remove (changes to the row\'s list), not both and not neither');
        if (zones !== null) {
            if (zones.length === 0) throw usageError('--zones names no zone: the page refuses an empty coverage (配送地区必填)');
            want.zones = zones.map((z) => parseZonePath(z, { maxLevels: COVERAGE_ZONE_LEVELS, flag: '--zones' }));
        } else {
            if (add !== null) want.add = add.map((z) => parseZonePath(z, { maxLevels: COVERAGE_ZONE_LEVELS, flag: '--add' }));
            if (remove !== null) want.remove = remove.map((z) => parseZonePath(z, { maxLevels: 1, flag: '--remove' })[0]);
            if ((want.add ?? []).length + (want.remove ?? []).length === 0) throw usageError('--add / --remove name no zone');
        }
    }
    const site = getSite(opts.site ?? DEFAULT_SITE);

    // the request as far as it is known before the row is read: `null` marks what is the row's own at --execute (the guard refuses a null where the page sends a text)
    const previewBody = (() => {
        if (action === 'coverage') return coverageBody({ code, zoneList: want.zones ? want.zones.map((p) => p[p.length - 1]) : null });
        return warehouseFormBody({
            code, name: want.name ?? null, zoneCode: want.zoneCode ?? null, address: want.address ?? null,
            contactName: want.contactName ?? (action === 'create' ? '' : null), contactTel: want.contactTel ?? (action === 'create' ? '' : null),
        });
    })();
    const path = action === 'create' ? WAREHOUSE_WRITE_PATHS.create : action === 'update' ? WAREHOUSE_WRITE_PATHS.update : WAREHOUSE_WRITE_PATHS.coverage;
    const target = { kind: action === 'coverage' ? 'warehouse-coverage' : 'warehouse', id: code, request: req(site, path, { body: previewBody }), requested: {}, unverifiable: [] };

    const quoteChain = (chain) => chain.join('/');
    const undo = (tg, after, before) => {
        if (action === 'create' || !before?.row) return null;
        if (action === 'update') {
            const row = before.row;
            const parts = [`--name ${shellWord(row.name)}`];
            if (row.chain.length) parts.push(`--zone ${shellWord(quoteChain(row.chain))}`);
            if (before.changed?.includes('address')) parts.push('--address <the old address: "xhs warehouses --raw" shows it>');
            if (before.changed?.includes('contactName')) parts.push('--contact-name <the old contact: "xhs warehouses --raw" shows it>');
            if (before.changed?.includes('contactTel')) parts.push('--contact-tel <the old phone: "xhs warehouses --raw" shows it>');
            return `xhs warehouse-set --action update --code ${shellWord(code)} ${parts.join(' ')} --execute`;
        }
        const old = before.row.coverage;
        if (old.length === 0) return null;
        if (old.length > 30) return `the coverage had ${old.length} zones: put them back with --action coverage --zones <their paths> (the old list is in "xhs warehouses", coverageList)`;
        return `xhs warehouse-set --action coverage --code ${shellWord(code)} --zones ${shellWord(old.map((c) => c.path.join('/')).join(','))} --execute`;
    };

    const out = await runWriteCommand(opts, ctx, {
        site, write: WRITE_OF[action], app: WAREHOUSE_WRITE_APP, targets: [target], settle: { attempts: 3, delayMs: 2000 },
        header: {
            object: action === 'coverage' ? 'warehouse-coverage' : 'warehouse', action, code,
            rowStructure: 'never seen: the account has no warehouse of its own (a list row is read as the page code reads it)',
            ...(action === 'create' ? { reach: 'config: the warehouse stays — the page has no delete or disable, and the code never changes' } : {}),
        },
        announce: `the warehouse list${action === 'coverage' && !want.zones && !want.add ? '' : ' and the zone dictionary'} read, ONE ${action === 'coverage' ? 'warehouse_coverage/update' : `seller_warehouse/${action}`}, the warehouse list read again`,
        previewNote: 'nothing was read or sent; with --execute the warehouse list and the zone dictionary are read, ONE request is sent, the list is read again'
            + `${action === 'update' || action === 'coverage' ? '; a null in the request is what the warehouse\'s own row supplies at --execute' : ''}`,
        undo,
        recheck: () => WAREHOUSE_REREAD,
        hooks: ({ read }) => {
            const children = zoneChildren(read);
            const readRows = async () => (await readWarehouseLists(read, 'manage')).map(parseWarehouseRow);
            return {
                readBefore: async (tg) => {
                    const rows = await readRows();
                    const row = findWarehouse(rows, code);
                    if (action === 'create') {
                        if (row) return { rows, row, judged: { conflict: `a warehouse with the code "${code}" already exists (a code is never reused or changed): read it with "xhs warehouses"` } };
                        const alike = rows.find((r) => r.code.toLowerCase() === code.toLowerCase());
                        if (alike) return { rows, row: null, judged: { conflict: `a warehouse whose code differs only in case exists ("${alike.code}"): the platform may take them for one` } };
                        const z = await checkZonePath(want.zonePath, { children, leafRequired: true });
                        if (!z.ok) return { rows, row: null, judged: { conflict: z.reason } };
                        const form = { code, name: want.name, zoneCode: want.zoneCode, address: want.address, contactName: want.contactName ?? '', contactTel: want.contactTel ?? '' };
                        tg.request = req(site, path, { body: warehouseFormBody(form) });
                        tg.requested = requestedWarehouse(form);
                        return { rows, row: null, form, zone: z.leaf, judged: {} };
                    }
                    if (!row) return { rows, row: null, judged: { conflict: `no warehouse with the code "${code}" in the 仓库管理 list (codes: ${rows.map((r) => r.code).join(', ') || 'none'})` } };
                    if (action === 'update') {
                        const u = updateForm({ row, want });
                        if (want.zonePath && u.changed.includes('zone')) {
                            const z = await checkZonePath(want.zonePath, { children, leafRequired: true });
                            if (!z.ok) return { rows, row, judged: { conflict: z.reason } };
                        }
                        if (u.changed.length === 0) return { rows, row, form: u.form, changed: [], judged: { atDesired: true } };
                        tg.request = req(site, path, { body: warehouseFormBody(u.form) });
                        tg.requested = requestedWarehouse(u.form);
                        return { rows, row, form: u.form, changed: u.changed, carried: u.carried, judged: {} };
                    }
                    // coverage
                    const c = coverageAfter({ current: row.coverage, want });
                    if (c.conflict) return { rows, row, judged: { conflict: c.conflict } };
                    const toCheck = want.zones ?? want.add ?? [];
                    for (const p of toCheck) {
                        const z = await checkZonePath(p, { children });
                        if (!z.ok) return { rows, row, judged: { conflict: z.reason } };
                    }
                    if (c.unchanged) return { rows, row, zoneList: c.zoneList, judged: { atDesired: true } };
                    tg.request = req(site, path, { body: coverageBody({ code, zoneList: c.zoneList }) });
                    tg.requested = requestedCoverage(c.zoneList);
                    return { rows, row, zoneList: c.zoneList, added: c.added, removed: c.removed, judged: {} };
                },
                atDesired: (tg, before) => Boolean(before.judged.atDesired),
                conflict: (tg, before) => before.judged.conflict ?? null,
                failure: (tg, answer) => promptFailure(answer),
                readAfter: async (tg, answer, before) => {
                    const row = findWarehouse(await readRows(), code);
                    const notes = [];
                    if (action === 'coverage' && row && !row.coverageListPresent) notes.push('the row carries no coverage list after the write: read as no coverage');
                    return {
                        id: code, notes,
                        observed: action === 'coverage' ? observedCoverage(row) : observedWarehouse(row, before.form),
                        info: { row: row ? 'listed' : 'not listed', note: 'the address and contact are compared, never printed' },
                    };
                },
                report: (tg, before, after) => (action === 'coverage'
                    ? { coverage: { before: before.row.coverage.map((c) => c.code), after: after.observed.coverage ?? null, added: before.added, removed: before.removed } }
                    : { fields: { changed: before.changed ?? (action === 'create' ? ['all (a new warehouse)'] : []), carriedFromRow: before.carried ?? [] } }),
            };
        },
    });
    if (opts.raw) {
        rawWarning(ctx, 'the warehouse\'s address and contact (the seller\'s own details) in the request the result shows');
        return { ...out, sensitive: true };
    }
    // the request of a row shows the address and the contact withheld: the seller typed them, but a result is kept and shared
    const items = out.result.items.map((it) => {
        const body = { ...it.request.body };     // every row of this command carries its request, a body object (the preview's or the one that was sent)
        for (const k of PERSONAL_KEYS) if (typeof body[k] === 'string' && body[k] !== '') body[k] = WITHHELD;
        return { ...it, request: { ...it.request, body } };
    });
    return { ...out, result: { ...out.result, items } };
}

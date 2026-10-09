#!/usr/bin/env node
// Compare two `dy` results — typically the same command run with --transport page and with --transport http — and
// say what differs, without printing a value.
//
//   node tools/compare-outputs.mjs <page.json> <http.json> [--ignore path,path] [--id-keys id,productId,…]
//
// Arrays of objects that carry an id are matched by id (added / missing ids are listed — ids are safe to show);
// other arrays are matched by position. Everything is reported as paths and counts: "rows[].stockNum differs in
// 3 rows", never the numbers, because amounts and stock are business numbers. The `transport` block is ignored
// (it says how each run travelled, and differs by design).
//
// Exit codes: 0 identical, 1 differences, 2 usage.

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const DEFAULT_ID_KEYS = ['id', 'productId', 'orderId', 'skuId', 'product_id', 'shop_order_id', 'indicator', 'view'];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

function idKeyOf(list, idKeys) {
    for (const k of idKeys) {
        if (list.length > 0 && list.every((x) => isObject(x) && x[k] !== undefined && x[k] !== null && typeof x[k] !== 'object')) return k;
    }
    return null;
}

/**
 * @returns {{identical: boolean, differences: object[], notes: string[]}}
 *   differences: { path, kind, count, ids? } — kind is value | type | missing-in-a | missing-in-b | length | order |
 *   only-in-a | only-in-b. `ids` lists (up to 8) ids of the rows concerned, when the rows have ids.
 */
export function compareJson(a, b, { ignore = ['transport'], idKeys = DEFAULT_ID_KEYS } = {}) {
    const found = new Map();
    const notes = [];
    const ignored = (p) => ignore.some((i) => p === i || p.startsWith(`${i}.`) || p.startsWith(`${i}[`));
    const add = (path, kind, id, count = 1) => {
        const key = `${kind} ${path}`;
        const rec = found.get(key) ?? { path, kind, count: 0, ids: [] };
        rec.count += count;
        if (id !== undefined && rec.ids.length < 8 && !rec.ids.includes(id)) rec.ids.push(id);
        found.set(key, rec);
    };

    function walk(x, y, path, rowId) {
        if (ignored(path)) return;
        if (Array.isArray(x) && Array.isArray(y)) {
            const k = idKeyOf(x, idKeys) ?? idKeyOf(y, idKeys);
            if (k && idKeyOf(x, [k]) && idKeyOf(y, [k])) {
                const mapA = new Map(x.map((r) => [String(r[k]), r]));
                const mapB = new Map(y.map((r) => [String(r[k]), r]));
                if (mapA.size !== x.length || mapB.size !== y.length) notes.push(`${path}: repeated ${k} values; rows matched by position instead`);
                else {
                    for (const [id] of mapA) if (!mapB.has(id)) add(path, 'only-in-a', id);
                    for (const [id] of mapB) if (!mapA.has(id)) add(path, 'only-in-b', id);
                    const common = [...mapA.keys()].filter((id) => mapB.has(id));
                    if (common.join('\n') !== [...mapB.keys()].filter((id) => mapA.has(id)).join('\n')) add(path, 'order', undefined);
                    for (const id of common) walk(mapA.get(id), mapB.get(id), `${path}[]`, id);
                    return;
                }
            }
            if (x.length !== y.length) add(path, 'length', undefined);
            for (let i = 0; i < Math.min(x.length, y.length); i += 1) walk(x[i], y[i], `${path}[]`, rowId);
            return;
        }
        if (isObject(x) && isObject(y)) {
            for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
                const p = path ? `${path}.${key}` : key;
                if (ignored(p)) continue;
                if (!(key in x)) add(p, 'missing-in-a', rowId);
                else if (!(key in y)) add(p, 'missing-in-b', rowId);
                else walk(x[key], y[key], p, rowId);
            }
            return;
        }
        if (kindOf(x) !== kindOf(y)) add(path || '(root)', 'type', rowId);
        else if (!Object.is(x, y)) add(path || '(root)', 'value', rowId);
    }

    walk(a, b, '', undefined);
    const differences = [...found.values()].map((d) => (d.ids.length ? d : { path: d.path, kind: d.kind, count: d.count }));
    return { identical: differences.length === 0, differences, notes };
}

function parseCli(argv) {
    const files = [];
    const opts = {};
    for (let i = 0; i < argv.length; i += 1) {
        if (argv[i] === '--ignore' || argv[i] === '--id-keys') opts[argv[i].slice(2)] = argv[++i];
        else files.push(argv[i]);
    }
    return { files, opts };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const { files, opts } = parseCli(process.argv.slice(2));
    if (files.length !== 2) {
        process.stderr.write('usage: node tools/compare-outputs.mjs <a.json> <b.json> [--ignore path,path] [--id-keys id,…]\n');
        process.exit(2);
    }
    const [a, b] = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
    const result = compareJson(a, b, {
        ignore: ['transport', ...(opts.ignore ? opts.ignore.split(',') : [])],
        idKeys: opts['id-keys'] ? opts['id-keys'].split(',') : DEFAULT_ID_KEYS,
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result.identical ? 0 : 1);
}

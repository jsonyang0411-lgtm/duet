// The stand-in 罗盘 for the tests of `compass product-list` that read pages a few at a time. Not a test file (no ".test." in the name). The platform here is made up: every id, name and
// figure is invented; the request and answer shapes are the ones compass-product-list-all.test.mjs builds (the page's code and the 2026-09-28 captures).

import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as productList from '../src/commands/compass/product-list.mjs';
import { INDEXES } from '../src/commands/compass/product-list.mjs';

export const COMMANDS = { compass: { 'product-list': productList } };
// 2026-09-29 10:00 Beijing time: yesterday is 2026-09-28.
export const NOW = () => Date.parse('2026-09-29T10:00:00+08:00');
export const LIST = '/compass_api/shop/product/product/product_list';
export const BASE = ['compass', 'product-list'];

const nested = (name, iv) => ({ [name]: { [`${name}_index_values`]: { cell_type: 2, children: [], index_values: iv } } });
const text = (s) => ({ cell_type: 1, children: [], value: { unit: 1, value_str: s } });
export const pid = (n) => `31000000000${String(n).padStart(8, '0')}`;

export function row(n, id = pid(n)) {
    const cells = {};
    INDEXES.forEach((name, i) => Object.assign(cells, nested(name, { value: { unit: i < 4 ? 3 : 5, value: 100 * n + i }, extra_value: {} })));
    return {
        cell_info: {
            ...cells,
            product_info: { product_id_value: text(id), product_name_value: text(`测试商品${n}`), is_tracked_value: text(''), abnormal_status_value: text('') },
            fluctuation_analysis: { fluctuation_analysis_index_values: { cell_type: 1, children: [], index_values: { value: { unit: 1, value_str: '' } } } },
        },
        extra: {},
    };
}

export const meta = (marks = { pay_amt_exclude_refund: -1 }) => [
    { index_name: 'product_info', index_display: '商品信息', children: [] },
    ...INDEXES.map((m) => ({ index_name: m, index_display: m, children: [], sorted: marks[m] ?? 0 })),
];

export const answer = (rows, total, page, size, extra = {}) => ({ st: 0, msg: '', data: rows, meta: meta(), page_result: { page_no: page, page_size: size, total }, ...extra });

/** Rows first..last of the platform's list (1-based, inclusive), clipped to the total. */
export const slice = (from, to, total) => {
    const out = [];
    for (let n = from; n <= Math.min(to, total); n += 1) out.push(row(n));
    return out;
};

export const q = (req) => Object.fromEntries(new URL(req.url).searchParams);

/**
 * A recording platform for the list endpoint. `list(page, size, query, n)` answers a page (default: a list of `total` rows paged as asked); `status(page)` is the HTTP status
 * of a page's answer (default 200). `sent` holds every request, `box` counts transports made and closed.
 */
export function platform({ total = 25, list = null, status = null } = {}) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    const handle = (req) => {
        const url = new URL(req.url);
        const query = Object.fromEntries(url.searchParams);
        if (url.pathname !== LIST) throw new Error(`unexpected path ${url.pathname}`);
        const page = Number(query.page_no);
        const size = Number(query.page_size);
        if (list) return list(page, size, query, sent.length);
        return answer(slice((page - 1) * size + 1, page * size, total), total, page, size);
    };
    return {
        sent, box,
        lists: () => sent.filter((r) => new URL(r.url).pathname === LIST),
        make: () => {
            box.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handle(req);
                    return { sent: true, status: status ? status(Number(new URL(req.url).searchParams.get('page_no'))) : 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {}, headerNames: [] };
                },
                async evaluate() { return {}; },
                close() { box.closed += 1; },
            };
        },
    };
}

/** The page a request asks for, or null for any other request. */
export const pageOfList = (req) => (new URL(req.url).pathname === LIST ? Number(new URL(req.url).searchParams.get('page_no')) : null);

/** Start one run through the real dispatch; the promise answers { code, out, err, json() } when the command has ended. Every transport it made must be closed again by then. */
export function start(argv, fake, { now = NOW } = {}) {
    const out = [];
    const err = [];
    return main(argv, {
        stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS, now,
    }).then((code) => {
        if (fake?.box) assert.equal(fake.box.closed, fake.box.made, `every transport is closed again (${argv.join(' ')})`);
        return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
    });
}

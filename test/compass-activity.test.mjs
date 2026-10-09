import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import * as activity from '../src/commands/compass/activity-list.mjs';
import { INDEX_SELECTED, PATH, activityPage, activityRow } from '../src/commands/compass/activity-list.mjs';
import { run as runHttp, fakeFetch, sessionAt } from './http-helpers.mjs';

// `compass activity-list` against a stand-in platform. Every id, name and figure is made up; the shapes are the ones the 2026-09-28 page
// capture showed (page 1, the only page). Every field of a fixture row holds its OWN value, so a reader that took one for another would show
// a different figure.
const COMMANDS = { compass: { 'activity-list': activity } };

function fakeTransport(handler) {
    const sent = [];
    const box = { made: 0, closed: 0 };
    return {
        sent, box,
        make: () => {
            box.made += 1;
            return {
                async request(req) {
                    sent.push(req);
                    const out = handler(req, sent.length);
                    return { sent: true, status: 200, text: typeof out === 'string' ? out : JSON.stringify(out), responseURL: req.url, signing: {} };
                },
                async evaluate() { return {}; },
                close() { box.closed += 1; },
            };
        },
    };
}

/** Every run also checks the lifecycle: what a run opens it closes, and a usage error opens nothing. */
async function run(argv, fake) {
    const out = [];
    const err = [];
    const madeBefore = fake?.box.made ?? 0;
    const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: fake?.make, commands: COMMANDS });
    if (fake) {
        const label = argv.slice(1).join(' ');
        assert.equal(fake.box.closed, fake.box.made, `every transport a run opens is closed again (${label})`);
        if (code === 2) assert.equal(fake.box.made, madeBefore, `a usage error opens no transport (${label})`);
    }
    return { code, out: out.join(''), err: err.join(''), json: () => JSON.parse(out.join('')) };
}
const q = (req) => Object.fromEntries(new URL(req.url).searchParams);

const text = (s) => ({ cell_type: 1, children: [], value: { unit: 1, value_str: s } });
const numberCell = (v, unit) => ({ cell_type: 1, children: [], value: { unit, value: v } });
const nested = (name, iv) => ({ [name]: { [`${name}_index_values`]: { cell_type: 2, children: [], index_values: iv } } });
const none = { unit: 6 };
const activityId = (n) => `9${String(n).padStart(13, '0')}`;
// 03:00 Beijing time is still the day before in UTC: a reader that used the wrong zone would show another date.
const START = Date.parse('2026-06-01T03:00:00+08:00') / 1000;

/** kind: 'figures' (numbers in every metric), 'none' (every metric { unit: 6 }), 'none-zero' ({ unit: 6, value: 0 } next to no figure). */
function row(n, kind = 'figures', over = {}) {
    const zero = { unit: 6, value: 0 };
    const cells = kind === 'figures'
        ? {
            ...nested('pay_amt', { value: { unit: 3, value: 7000 + n * 13 }, extra_value: { promotion_incr_ratio: { unit: 4, value: 0.125 }, promotion_incr_value: { unit: 3, value: 640 + n } } }),
            ...nested('product_show_pv', { value: { unit: 5, value: 51000 + n }, extra_value: { promotion_incr_ratio: none, promotion_incr_value: none } }),
            ...nested('gpm', { value: { unit: 3, value: 130 + n }, extra_value: {} }),
            ...nested('refund_amt', { value: { unit: 3, value: 900 + n }, extra_value: {} }),
            ...nested('product_click_ratio', { value: { unit: 4, value: 0.25 + n / 128 }, extra_value: {} }),
        }
        : Object.fromEntries(['pay_amt', 'product_show_pv', 'gpm', 'refund_amt', 'product_click_ratio'].flatMap((m) => Object.entries(nested(m, { value: kind === 'none' ? none : zero, extra_value: {} }))));
    return {
        cell_info: {
            ...cells,
            ...nested('project_start_time', { value: { unit: 2, value: START + n * 86400 }, extra_value: {} }),
            ...nested('project_end_time', { value: { unit: 2, value: START + n * 86400 + 5 * 86400 }, extra_value: {} }),
            project_info: {
                project_info_children: {
                    cell_type: 4,
                    children: [{ cell_info: {
                        id: { id_value: text(over.id ?? activityId(n)) }, name: { name_value: text(`测试活动${n}`) },
                        parent_id: { parent_id_value: text(over.parent ?? '') }, status: { status_value: numberCell(over.status ?? 2, 5) },
                    } }],
                },
            },
        },
    };
}
const answer = (rows, total = rows.length, pageNo = 1, size = 10) => ({ st: 0, msg: '', data: rows, meta: [], page_result: { page_no: pageNo, page_size: size, total } });
const pagedTransport = (total) => fakeTransport((req) => {
    const query = q(req);
    const size = Number(query.page_size);
    const page = Number(query.page_no);
    const rows = [];
    for (let i = (page - 1) * size + 1; i <= Math.min(total, page * size); i += 1) rows.push(row(i));
    return answer(rows, total, page, size);
});

test('activity-list: the page\'s request (newest first, no date, no filter), one GET by default', async () => {
    const fake = fakeTransport(() => answer([row(1)]));
    const r = await run(['compass', 'activity-list'], fake);
    assert.equal(r.code, 0, r.err);
    assert.equal(fake.sent.length, 1);
    const req = fake.sent[0];
    assert.equal(req.method, 'GET');
    assert.equal(req.body, null);
    assert.equal(new URL(req.url).pathname, PATH);
    assert.deepEqual(q(req), { sort_field: 'project_start_time', is_asc: 'false', page_no: '1', page_size: '10', index_selected: 'pay_amt,product_show_pv,gpm,refund_amt,product_click_ratio' });
    assert.equal(INDEX_SELECTED, 'pay_amt,product_show_pv,gpm,refund_amt,product_click_ratio');
    assert.deepEqual(req.headers, [['x-e2e-platform', 'compass'], ['Agw-Js-Conv', 'str']], 'the two headers the page\'s request carries (the captured request had both)');
});

test('activity-list: every field of a row read as itself — ids, name, status, epoch-second times, the shop\'s figures and their extra cells', async () => {
    const r = await run(['compass', 'activity-list'], fakeTransport(() => answer([row(2, 'figures', { status: 4, parent: '8000' }), row(3, 'none'), row(4, 'none-zero')])));
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.command, 'activity-list');
    assert.deepEqual([res.total, res.returned, res.complete, res.pages], [3, 3, true, 1]);
    const a = res.rows[0];
    assert.deepEqual([a.activityId, a.name, a.parentId, a.statusCode], [activityId(2), '测试活动2', '8000', 4]);
    assert.deepEqual([a.startTimestamp, a.startDate, a.endTimestamp, a.endDate], [START + 2 * 86400, '2026-06-03', START + 7 * 86400, '2026-06-08']);
    assert.deepEqual(a.metrics.pay_amt, {
        unit: 'fen', unitCode: 3, value: 7026,
        extra: { promotion_incr_ratio: { value: 0.125, unit: 'ratio', unitCode: 4 }, promotion_incr_value: { value: 642, unit: 'fen', unitCode: 3 } },
    });
    assert.deepEqual(a.metrics.product_show_pv, {
        unit: 'count', unitCode: 5, value: 51002,
        extra: { promotion_incr_ratio: { value: null, unit: 'none', unitCode: 6 }, promotion_incr_value: { value: null, unit: 'none', unitCode: 6 } },
    });
    assert.deepEqual([a.metrics.gpm.value, a.metrics.refund_amt.value, a.metrics.product_click_ratio.value], [132, 902, 0.265625]);
    assert.deepEqual([a.metrics.gpm.unit, a.metrics.refund_amt.unit, a.metrics.product_click_ratio.unit], ['fen', 'fen', 'ratio']);
    assert.deepEqual(Object.keys(a.metrics), ['pay_amt', 'product_show_pv', 'gpm', 'refund_amt', 'product_click_ratio']);
    const figures = Object.values(a.metrics).map((m) => m.value);
    assert.equal(new Set(figures).size, 5, 'the five figures of the fixture row are all different');
    for (const noFigure of [res.rows[1], res.rows[2]]) {
        for (const m of Object.values(noFigure.metrics)) assert.deepEqual([m.value, m.unit, m.unitCode], [null, 'none', 6], 'a cell of unit 6 has no figure, even when it carries a 0');
    }
    assert.equal(res.rows[1].parentId, null, 'an empty text is no value');
    assert.doesNotMatch(r.out, /lastValue|changeRatio/, 'these cells have no previous period; nothing is projected as one');
});

test('activity-list: a real 0 stays 0 and an unknown unit code keeps its number', () => {
    const r = row(5, 'figures');
    r.cell_info.gpm.gpm_index_values.index_values.value = { unit: 3, value: 0 };
    r.cell_info.refund_amt.refund_amt_index_values.index_values.value = { unit: 99, value: 8 };
    const p = activityRow(r);
    assert.deepEqual([p.metrics.gpm.value, p.metrics.gpm.unit], [0, 'fen']);
    assert.deepEqual([p.metrics.refund_amt.value, p.metrics.refund_amt.unit, p.metrics.refund_amt.unitCode], [8, null, 99]);
});

test('activity-list: a legit empty list is complete and empty; a first page with no rows while the total counts some is not', async () => {
    const empty = await run(['compass', 'activity-list'], fakeTransport(() => answer([], 0)));
    assert.equal(empty.code, 0, empty.err);
    assert.deepEqual([empty.json().rows, empty.json().total, empty.json().complete, empty.json().returned], [[], 0, true, 0]);
    const contradiction = await run(['compass', 'activity-list'], fakeTransport(() => answer([], 9)));
    assert.equal(contradiction.code, 1);
    assert.match(contradiction.err, /SCHEMA_MISMATCH.*page 1 carries no rows although "total" counts 9/);
});

const damage = (fn) => { const a = answer([row(1), row(2)]); fn(a); return a; };
const child = (a, i = 0) => a.data[i].cell_info.project_info.project_info_children.children[0].cell_info;

test('activity-list: a changed answer is SCHEMA_MISMATCH, never an empty list — the list, the total, every cell a row must carry', async () => {
    const cases = {
        'data missing': (a) => { delete a.data; },
        'data an object': (a) => { a.data = {}; },
        'data null': (a) => { a.data = null; },
        'page_result missing': (a) => { delete a.page_result; },
        'total missing': (a) => { delete a.page_result.total; },
        'total text': (a) => { a.page_result.total = 'many'; },
        'total negative': (a) => { a.page_result.total = -1; },
        'a row that is a string': (a) => { a.data[0] = 'x'; },
        'a row without cell_info': (a) => { delete a.data[0].cell_info; },
        'a row without project_info': (a) => { delete a.data[0].cell_info.project_info; },
        'project_info without children': (a) => { delete a.data[0].cell_info.project_info.project_info_children.children; },
        'children an object': (a) => { a.data[0].cell_info.project_info.project_info_children.children = {}; },
        'no child': (a) => { a.data[0].cell_info.project_info.project_info_children.children = []; },
        'two children': (a) => { const c = a.data[0].cell_info.project_info.project_info_children.children; c.push(JSON.parse(JSON.stringify(c[0]))); },
        'child without cell_info': (a) => { a.data[0].cell_info.project_info.project_info_children.children[0] = {}; },
        'child without its id': (a) => { delete child(a).id; },
        'child id empty': (a) => { child(a).id.id_value.value.value_str = ''; },
        'child id a number cell': (a) => { child(a).id.id_value = numberCell(5, 5); },
        'child without a name': (a) => { delete child(a).name; },
        'child name empty': (a) => { child(a).name.name_value.value.value_str = ''; },
        'child without a status': (a) => { delete child(a).status; },
        'child status text': (a) => { child(a).status.status_value = text('2'); },
        'child status cell without a number': (a) => { child(a).status.status_value = { cell_type: 1, value: { unit: 5 } }; },
        'pay_amt cell missing': (a) => { delete a.data[0].cell_info.pay_amt; },
        'pay_amt without index_values': (a) => { delete a.data[0].cell_info.pay_amt.pay_amt_index_values.index_values; },
        'pay_amt index_values text': (a) => { a.data[0].cell_info.pay_amt.pay_amt_index_values.index_values = 'x'; },
        'gpm emptied': (a) => { a.data[0].cell_info.gpm = {}; },
        'product_show_pv missing': (a) => { delete a.data[1].cell_info.product_show_pv; },
        'project_start_time missing': (a) => { delete a.data[0].cell_info.project_start_time; },
        'project_end_time emptied': (a) => { a.data[0].cell_info.project_end_time = {}; },
    };
    for (const [name, fn] of Object.entries(cases)) {
        const r = await run(['compass', 'activity-list'], fakeTransport(() => damage(fn)));
        assert.equal(r.code, 1, name);
        assert.match(r.err, /SCHEMA_MISMATCH/, name);
        assert.equal(r.out, '', `${name}: nothing is printed as a result`);
    }
    assert.doesNotThrow(() => activityPage(answer([row(1)], 1), 'x'), 'the undamaged page reads');
});

test('activity-list: the platform\'s own refusal passes through with its code and words; a login answer is 77; --raw keeps the whole (checked) answer', async () => {
    const refused = await run(['compass', 'activity-list'], fakeTransport(() => ({ st: 100704, msg: '服务器错误' })));
    assert.equal(refused.code, 1);
    assert.match(refused.err, /PLATFORM_ERROR.*st 100704 — 服务器错误/);
    const login = await run(['compass', 'activity-list'], fakeTransport(() => ({ st: 10008, msg: '账号未登录' })));
    assert.equal(login.code, 77);
    assert.match(login.err, /SESSION_EXPIRED/);
    const raw = await run(['compass', 'activity-list', '--raw'], fakeTransport(() => answer([row(1)])));
    assert.equal(raw.code, 0, raw.err);
    assert.deepEqual(raw.json().rows, [row(1)]);
    const broken = await run(['compass', 'activity-list', '--raw'], fakeTransport(() => damage((a) => { a.data = {}; })));
    assert.equal(broken.code, 1);
    assert.match(broken.err, /SCHEMA_MISMATCH/);
});

test('activity-list: --raw keeps the whole answer but every row is still READ — a row the projection cannot read is a changed answer in --raw too, as it is in a normal run', async () => {
    const at = (name, fn) => (a) => fn(a.data[0].cell_info[name][`${name}_index_values`].index_values);
    // the damage a row's projection (activityRow) refuses and the page-level check does not look at: the extra_value block of a metric cell
    const cases = {
        'pay_amt extra_value a string': at('pay_amt', (iv) => { iv.extra_value = 'oops'; }),
        'pay_amt extra_value entry not a cell': at('pay_amt', (iv) => { iv.extra_value.promotion_incr_ratio = 'x'; }),
        'product_show_pv extra_value a list': at('product_show_pv', (iv) => { iv.extra_value = []; }),
        'gpm extra_value a number': at('gpm', (iv) => { iv.extra_value = 7; }),
        'refund_amt extra_value entry null': at('refund_amt', (iv) => { iv.extra_value = { promotion_incr_value: null }; }),
    };
    for (const [name, fn] of Object.entries(cases)) {
        for (const flags of [[], ['--raw']]) {
            const r = await run(['compass', 'activity-list', ...flags], fakeTransport(() => damage(fn)));
            assert.equal(r.code, 1, `${name} ${flags.join(' ')}`);
            assert.match(r.err, /SCHEMA_MISMATCH/, `${name} ${flags.join(' ')}`);
            assert.equal(r.out, '', `${name} ${flags.join(' ')}: nothing is printed as a result`);
        }
    }
    // a damaged row on a LATER page stops a --raw read as well
    const later = fakeTransport((req) => {
        const page = Number(q(req).page_no);
        const rows = page === 1 ? [row(1), row(2)] : [row(3)];
        if (page === 2) rows[0].cell_info.pay_amt.pay_amt_index_values.index_values.extra_value = 'oops';
        return answer(rows, 3, page, 2);
    });
    const r = await run(['compass', 'activity-list', '--raw', '--page-size', '2', '--max-pages', '2'], later);
    assert.equal(r.code, 1);
    assert.match(r.err, /SCHEMA_MISMATCH/);
    assert.equal(r.out, '');
    // and the undamaged --raw answer is still the platform's rows, untouched
    const fine = await run(['compass', 'activity-list', '--raw'], fakeTransport(() => answer([row(1), row(2, 'none')])));
    assert.equal(fine.code, 0, fine.err);
    assert.deepEqual(fine.json().rows, [row(1), row(2, 'none')]);
});

test('activity-list: paging — several pages, a short last page, --limit, --max-pages, a repeated first row', async () => {
    const all = pagedTransport(23);
    const r = await run(['compass', 'activity-list', '--max-pages', '5'], all);
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(all.sent.map((x) => q(x).page_no), ['1', '2', '3'], 'a short third page ends the read');
    assert.deepEqual([r.json().total, r.json().returned, r.json().complete, r.json().pages], [23, 23, true, 3]);
    assert.equal(r.json().rows[22].activityId, activityId(23));
    const capped = pagedTransport(23);
    const c = await run(['compass', 'activity-list', '--max-pages', '2'], capped);
    assert.equal(capped.sent.length, 2);
    assert.deepEqual([c.json().returned, c.json().complete], [20, false]);
    const limited = pagedTransport(23);
    const l = await run(['compass', 'activity-list', '--limit', '12'], limited);
    assert.equal(limited.sent.length, 2, 'a limit asks for as many pages as it needs');
    assert.deepEqual([l.json().returned, l.json().complete], [12, false]);
    const bare = pagedTransport(23);
    const b = await run(['compass', 'activity-list'], bare);
    assert.equal(bare.sent.length, 1, 'a bare run is one request');
    assert.deepEqual([b.json().returned, b.json().complete], [10, false]);
    const repeated = fakeTransport(() => answer([row(1), row(2)], 4));
    const rep = await run(['compass', 'activity-list', '--page-size', '2', '--max-pages', '2'], repeated);
    assert.equal(rep.code, 1);
    assert.match(rep.err, /opens with the same first row as page 1/);
    const dup = fakeTransport((req) => (q(req).page_no === '1' ? answer([row(1), row(2)], 4, 1, 2) : answer([row(3), row(2)], 4, 2, 2)));
    const d = await run(['compass', 'activity-list', '--page-size', '2', '--max-pages', '2'], dup);
    assert.equal(d.code, 0, d.err);
    assert.deepEqual(d.json().duplicateIds, [activityId(2)]);
    assert.equal(d.json().complete, false);
    const over = fakeTransport(() => answer([row(1), row(2), row(3)], 2));
    const o = await run(['compass', 'activity-list'], over);
    assert.deepEqual(o.json().totalExceeded, { reported: 2, returned: 3 });
    assert.equal(o.json().complete, false);
});

test('activity-list: usage errors send nothing (no other sort, date, filter or page size is offered)', async () => {
    const fake = fakeTransport(() => { throw new Error('nothing may be sent'); });
    for (const argv of [
        ['--sort', 'pay_amt'], ['--date', '2026-09-27'], ['--status', '2'], ['--page-size', '20'], ['--page-size', '0'], ['--limit', '0'], ['--limit', 'x'], ['--max-pages', '0'],
        ['--transport', 'browser'], ['--transport', 'page', '--session-file', 'x'], ['extra'],
    ]) {
        const r = await run(['compass', 'activity-list', ...argv], fake);
        assert.equal(r.code, 2, argv.join(' '));
    }
    assert.equal(fake.sent.length, 0);
    assert.equal(fake.box.made, 0);
});

test('activity-list: help states the order, the units, that most captured rows had no figures, and what was not verified', () => {
    const h = activity.help;
    assert.match(h.split('\n')[0], /^dy compass activity-list — .* \(read only\)$/);
    assert.match(h, /--transport <t>/);
    assert.match(h, /newest activity first/);
    assert.match(h, /epoch seconds/);
    assert.match(h, /most rows captured had none at all/);
    assert.match(h, /--raw keeps the platform's rows as they are, but every row is still read the same way/);
    assert.match(h, /Not verified/);
});

test('activity-list over HTTP: the same request through fetch; an empty 200 is SCHEMA_MISMATCH after exactly one request', async () => {
    const file = sessionAt(['compass']);
    const ok = fakeFetch(() => answer([row(1), row(2, 'none')]));
    const a = await runHttp(['compass', 'activity-list', '--transport', 'http', '--session-file', file], { fetch: ok, extra: { commands: COMMANDS } });
    assert.equal(a.code, 0, a.err);
    assert.equal(ok.calls.length, 1);
    const url = new URL(ok.calls[0].url);
    assert.equal(ok.calls[0].method, 'GET');
    assert.equal(url.origin + url.pathname, `https://compass.jinritemai.com${PATH}`);
    assert.deepEqual(Object.fromEntries(url.searchParams), { sort_field: 'project_start_time', is_asc: 'false', page_no: '1', page_size: '10', index_selected: INDEX_SELECTED });
    assert.equal(a.json().transport.kind, 'http');
    assert.equal(a.json().rows.length, 2);
    const sentHeaders = Object.fromEntries(Object.entries(ok.calls[0].headers).map(([k, v]) => [k.toLowerCase(), v]));
    assert.deepEqual([sentHeaders['x-e2e-platform'], sentHeaders['agw-js-conv']], ['compass', 'str'], 'the same two headers over HTTP');
    const empty = fakeFetch(() => new Response('', { status: 200 }));
    const b = await runHttp(['compass', 'activity-list', '--transport', 'http', '--session-file', file], { fetch: empty, extra: { commands: COMMANDS } });
    assert.equal(b.code, 1);
    assert.match(b.err, /SCHEMA_MISMATCH.*not JSON \(HTTP 200, 0 bytes\)/);
    assert.equal(empty.calls.length, 1, 'no retry');
    assert.equal(b.out, '');
});

// `dy overview products`: the three listings read at the same time and joined on the product id. The platform is a stand-in (overview-helpers.mjs): three sites answering
// what the three single commands ask, every id, name and figure made up; the product ids are 19 digits and consecutive, so that a join on numbers would merge them.
// The command is run through the real dispatch (src/cli.mjs main) with the test hook io.commands.

import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { DyError, riskStop } from '../src/errors.mjs';
import * as products from '../src/commands/overview/products.mjs';
import { COMPASS_MAX_PAGES, COMPASS_PAGE_SIZE, FXG_MAX_PAGES, FXG_PAGE_SIZE, QIANCHUAN_MAX_PAGES, QIANCHUAN_PAGE_SIZE, SOURCES } from '../src/commands/overview/products-sources.mjs';
import * as productsTab from '../src/commands/fxg/products-tab.mjs';
import * as productList from '../src/commands/compass/product-list.mjs';
import * as candidates from '../src/commands/qianchuan/plan-product-candidates.mjs';
import { PageTransport } from '../src/transport.mjs';
import { fakeFetch, sessionAt } from './http-helpers.mjs';
import { flush } from './paging-helpers.mjs';
import { configAnswer } from './compass-product-list-fixtures.mjs';
import {
    AAVID, AWEME, COMMANDS, GFV, IDENTITY_PATH, NOW, OTHER_SHOP, PATHS, SHOP, SHOP_NAME, USER, answerFor, drain, fxgRow, httpSites, idsOf, loginTab, noTab, pid, platform, range, runHeld,
    runOnce, runOverviewHttp, single, start,
} from './overview-helpers.mjs';

// A test that waits for an answer nobody will give fails after 60 s instead of hanging the run.
const test = (name, fn) => nodeTest(name, { timeout: 60000 }, fn);

const ROOT = path.resolve(import.meta.dirname, '..');
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dy-overview-'));
const NAMES = /测试甲|测试商品|测试丙/;

/** The three lists of the first tests: fxg 1..30, compass 11..40, qianchuan 21..45. */
const SPEC = { fxg: range(1, 30), compass: range(11, 40), qianchuan: range(21, 45) };
const WALL = (site, page) => (info) => (info.site === site && info.path !== IDENTITY_PATH[site] && String(info.page) === String(page) ? { status: 429, body: '' } : undefined);

/** Run `fn` with the single command of source `id` replaced by a stand-in lane (one that does what the test says, whatever the real command would); the real one is back afterwards. */
async function withLane(id, lane, fn) {
    const real = SOURCES[id].module;
    SOURCES[id].module = lane;
    try {
        return await fn();
    } finally {
        SOURCES[id].module = real;
    }
}

/** What a stand-in 罗盘 lane returns when it read nothing wrong: the shape of the real command's result, empty. */
const EMPTY_COMPASS = { result: { rows: [], total: 0, returned: 0, pages: 1, complete: true, window: { begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true, from: 'max_date − 6 days' } } };
const compassListRequest = (page) => ({ method: 'GET', url: `https://compass.jinritemai.com${PATHS.compassList}?page_no=${page}&page_size=10`, headers: [] });

// ---------------------------------------------------------------------------------------------------------------------
// The join, end to end

test('the three sources are read and joined: one row per product id seen anywhere, in id order, each block the row the single command prints for that product', async () => {
    const r = await runOnce(['--aweme', AWEME, '--print'], SPEC);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual([res.site, res.command, res.complete], ['overview', 'products', true]);
    assert.equal(res.rows.length, 45, '45 different ids: 19-digit ids one apart are not one id');
    assert.deepEqual(idsOf(res.rows), range(1, 45).map(pid), 'in id order');
    assert.deepEqual(res.join, {
        products: 45, sources: ['fxg', 'compass', 'qianchuan'], inAll: 10,
        pairs: { 'fxg+compass': 20, 'fxg+qianchuan': 10, 'compass+qianchuan': 20 },
        onlyIn: { fxg: 10, compass: 0, qianchuan: 5 },
        bySources: { 'fxg+compass+qianchuan': 10, 'fxg+compass': 10, 'fxg+qianchuan': 0, 'compass+qianchuan': 10, fxg: 10, compass: 0, qianchuan: 5 },
    });
    // each block is what the single command prints, run over an equal platform
    const fxg = await single(['fxg', 'products-tab', '--tab', 'all', '--page-size', '100', '--max-pages', '100'], SPEC);
    const compass = await single(['compass', 'product-list', '--all'], SPEC);
    const picker = await single(['qianchuan', 'plan-product-candidates', '--aweme', AWEME, '--include-delivered', '--page-size', '50', '--max-pages', '100'], SPEC);
    for (const [name, s] of [['fxg', fxg], ['compass', compass], ['qianchuan', picker]]) assert.equal(s.code, 0, `${name}: ${s.err}`);
    const byId = (s) => new Map(s.json().rows.map((row) => [row.productId, row]));
    const maps = { fxg: byId(fxg), compass: byId(compass), qianchuan: byId(picker) };
    for (const row of res.rows) {
        assert.deepEqual(Object.keys(row), ['productId', 'in', 'fxg', 'compass', 'qianchuan']);
        const carriers = ['fxg', 'compass', 'qianchuan'].filter((s) => maps[s].has(row.productId));
        assert.deepEqual(row.in, carriers, row.productId);
        for (const s of ['fxg', 'compass', 'qianchuan']) {
            if (maps[s].has(row.productId)) assert.deepEqual(row[s], maps[s].get(row.productId), `${s} ${row.productId}: the single command's row, unchanged`);
            else assert.equal(row[s], null, `${s} ${row.productId}: not in that source: null`);
        }
    }
    // each block is of its own source (a block read from the wrong place would carry another source's name)
    assert.match(res.rows[0].fxg.name, /^测试甲/);
    assert.match(res.rows[15].compass.name, /^测试商品/);
    assert.match(res.rows[44].qianchuan.name, /^测试丙/);
    // the counts of each source are the single command's
    for (const [s, single_] of [['fxg', fxg], ['compass', compass], ['qianchuan', picker]]) {
        const one = single_.json();
        assert.deepEqual([res.sources[s].total, res.sources[s].returned, res.sources[s].pages, res.sources[s].complete], [one.total, one.returned, one.pages, one.complete], s);
        assert.equal(res.sources[s].requests, single_.p.sent.length, `${s}: its requests are the single command's`);
        assert.equal(res.sources[s].status, 'ok');
        assert.deepEqual(res.sources[s].incomplete, []);
    }
    assert.deepEqual([res.sources.fxg.requests, res.sources.compass.requests, res.sources.qianchuan.requests], [1, 4, 4], '罗盘: its date configuration and three pages');
    assert.deepEqual(Object.values(res.sources).map((s) => s.command), [
        'fxg products-tab --tab all --page-size 100', 'compass product-list --all --window 7d',
        'qianchuan plan-product-candidates --include-delivered --page-size 50 --aweme <given>',
    ], 'each source names the single command and the options it was read with — never the 抖音号');
    // the requests are the single commands' with the options this command gives them: the measured page sizes, the whole list, the picker with the delivered products
    const asked = (site, path) => r.p.business(site).filter((x) => x.path === path).map((x) => x.query);
    assert.deepEqual(asked('fxg', PATHS.fxgList).map((x) => [x.tab, x.page, x.pageSize]), [['all', '0', '100']]);
    assert.deepEqual(asked('compass', PATHS.compassList).map((x) => [x.page_no, x.page_size, x.date_type]), [['1', '10', '21'], ['2', '10', '21'], ['3', '10', '21']]);
    assert.deepEqual(asked('qianchuan', PATHS.pickerList).map((x) => [x.page, x.pageSize, x.createRoi2LimitProduct, x.tab]), [['1', '50', 'false', '1']]);
    assert.ok(asked('qianchuan', PATHS.pickerList).every((x) => x.awemeId === AWEME), 'the picker is asked about the 抖音号 given');
    assert.deepEqual(res.requests, { reads: 9, identity: 0 });
    assert.deepEqual(res.identity, { fxg: 'NOT_CHECKED', compass: 'NOT_CHECKED', qianchuan: 'NOT_CHECKED' });
    assert.deepEqual(res.window, { kind: '7d', label: '近7天', dateType: '21', begin: '2026-09-22', end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true });
    assert.equal(r.err, '');
});

test('the 千川 block carries what the picker says about a product — which plan holds it, whether it can be picked — as the picker gives it', async () => {
    const spec = {
        ...SPEC,
        pickerInfo: (n) => (n === 23 ? { isCreateRoi2Limit: true, createRoi2LimitAdId: '1900000000000000001' } : n === 24 ? { isInUniPromShop: true } : n === 25 ? { roi2ShopAuthStatus: 4 } : {}),
    };
    const r = await runOnce(['--aweme', AWEME, '--print'], spec);
    assert.equal(r.code, 0, r.err);
    const rows = new Map(r.json().rows.map((row) => [row.productId, row]));
    const held = rows.get(pid(23)).qianchuan;
    assert.deepEqual([held.available, held.unavailableBecause, held.existingPlans.custom, held.flags.isCreateRoi2Limit], [false, ['existing-plan'], '1900000000000000001', true]);
    assert.equal(rows.get(pid(24)).qianchuan.inShopPlan, true);
    assert.deepEqual(rows.get(pid(25)).qianchuan.unavailableBecause, ['shop-authorization']);
    assert.deepEqual(rows.get(pid(21)).qianchuan.unavailableBecause, []);
    assert.equal(rows.get(pid(21)).qianchuan.available, true);
    // the product in the shop plan can be picked (the picker's notice says picking it takes it over); the one held by a plan and the one without authorization cannot
    assert.equal(rows.get(pid(24)).qianchuan.available, true);
    assert.equal(r.json().sources.qianchuan.detail.summary.unavailable, 2);
    assert.ok(r.json().sources.qianchuan.detail.caveats.length >= 3, 'the single command\'s caveats come with the source');
});

test('the rows are in product id order whatever order the sources list them in', async () => {
    const r = await runOnce(['--aweme', AWEME, '--print'], { fxg: [30, 5, 17, 2], compass: [17, 40, 3, 5], qianchuan: [9, 2, 41, 30] });
    assert.equal(r.code, 0, r.err);
    assert.deepEqual(idsOf(r.json().rows), [2, 3, 5, 9, 17, 30, 40, 41].map(pid));
});

test('without --aweme the 千川 source is not read: no transport, no request, no key in the rows, and the header says so — and complete is about what was read', async () => {
    const r = await runOnce(['--print'], { fxg: range(1, 5), compass: range(3, 8), qianchuan: range(1, 50) });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.deepEqual(r.p.made.map((t) => t.site.id), ['fxg', 'compass'], 'no 千川 transport was made');
    assert.equal(r.p.of('qianchuan').length, 0);
    assert.equal(res.sources.qianchuan.requested, false);
    assert.match(res.sources.qianchuan.reason, /no --aweme/);
    assert.deepEqual(Object.keys(res.sources), ['fxg', 'compass', 'qianchuan']);
    assert.equal(res.complete, true, 'every source that was asked for is complete');
    assert.deepEqual(res.join.sources, ['fxg', 'compass']);
    assert.deepEqual(res.join.pairs, { 'fxg+compass': 3 });
    for (const row of res.rows) {
        assert.ok(!Object.hasOwn(row, 'qianchuan'), 'absent: the 千川 source says nothing');
        assert.deepEqual(Object.keys(row), ['productId', 'in', 'fxg', 'compass']);
    }
    assert.deepEqual(res.identity, { fxg: 'NOT_CHECKED', compass: 'NOT_CHECKED' });
});

test('a product a source does not have is null there, never zero; a source that failed has no key at all', async () => {
    const r = await runOnce(['--aweme', AWEME, '--print'], {
        fxg: [1, 2], compass: [2, 3], qianchuan: [3, 4],
        respond: (info) => (info.site === 'compass' && info.path === PATHS.compassList && info.page === '1' ? undefined : undefined),
    });
    const rows = r.json().rows;
    assert.deepEqual(rows.map((row) => [row.fxg === null, row.compass === null, row.qianchuan === null]), [[false, true, true], [false, false, true], [true, false, false], [true, true, false]]);
    for (const row of rows) for (const s of ['fxg', 'compass', 'qianchuan']) assert.ok(row[s] === null || typeof row[s] === 'object', 'a block or null: never 0 or false or an empty object');
    // the 罗盘 source fails: its key is gone from every row — null would say "not in the 罗盘 list"
    const failed = await runOnce(['--aweme', AWEME, '--print'], {
        fxg: [1, 2], compass: [2, 3], qianchuan: [3, 4],
        respond: (info) => (info.site === 'compass' && info.path === PATHS.compassList ? { body: { st: 1, msg: '测试错误' } } : undefined),
    });
    assert.equal(failed.code, 1, failed.err);
    for (const row of failed.json().rows) assert.deepEqual(Object.keys(row), ['productId', 'in', 'fxg', 'qianchuan']);
    assert.deepEqual(failed.json().rows.map((row) => row.in), [['fxg'], ['fxg'], ['qianchuan'], ['qianchuan']]);
});

// ---------------------------------------------------------------------------------------------------------------------
// At the same time

test('the three sources start together: before any of them has answered, all three sites hold a request, and the three overlapped', async () => {
    const p = platform({ ...SPEC, hold: true });
    const running = start(['--aweme', AWEME], p);
    await flush();
    const first = p.pending();
    assert.deepEqual(first.map((x) => x.site).sort(), ['compass', 'fxg', 'qianchuan'], 'one request in flight on each site before anything was answered');
    assert.equal(p.inFlight.mostSites, 3);
    assert.deepEqual(first.find((x) => x.site === 'fxg').page, '0');
    assert.equal(first.find((x) => x.site === 'compass').path, PATHS.compassRange, '罗盘 begins with its date configuration, alone: no page is asked before it has answered');
    assert.equal(first.find((x) => x.site === 'qianchuan').path, PATHS.userInfo);
    const r = await drain(p, running);
    assert.equal(r.code, 0, r.err);
    assert.equal(p.inFlight.mostSites, 3);
    // and they were read by one run on three transports, each closed once
    assert.equal(p.made.length, 3);
    assert.equal(p.closed.count, 3);
});

test('sources do not wait for each other: while 抖店 is held, 罗盘 and 千川 are read to their ends', async () => {
    const p = platform({ ...SPEC, hold: (info) => info.site === 'fxg' });
    const running = start(['--aweme', AWEME], p);
    await flush();
    assert.deepEqual(p.pending().map((x) => x.site), ['fxg']);
    assert.equal(p.business('compass').length, 4, '罗盘 read its date configuration and all three pages meanwhile');
    assert.equal(p.business('qianchuan').length, 4);
    const r = await drain(p, running);
    assert.equal(r.code, 0, r.err);
});

test('within a site the requests in flight follow the source\'s own option: 罗盘 4 by default, 1 / 2 / 8 asked; 抖店 and 千川 one at a time unless asked', async () => {
    const big = { fxg: range(1, 350), compass: range(1, 95), qianchuan: range(1, 160) };
    const base = ['--aweme', AWEME];
    const byDefault = await runHeld(base, big);
    assert.equal(byDefault.code, 0, byDefault.err);
    assert.deepEqual([byDefault.p.inFlight.most.compass, byDefault.p.inFlight.most.fxg, byDefault.p.inFlight.most.qianchuan], [4, 1, 1]);
    for (const [flags, expect] of [
        [['--compass-concurrency', '1'], { compass: 1, fxg: 1, qianchuan: 1 }],
        [['--compass-concurrency', '2'], { compass: 2, fxg: 1, qianchuan: 1 }],
        [['--compass-concurrency', '8'], { compass: 8, fxg: 1, qianchuan: 1 }],
        [['--fxg-concurrency', '3'], { compass: 4, fxg: 3, qianchuan: 1 }],
        [['--qianchuan-concurrency', '2'], { compass: 4, fxg: 1, qianchuan: 2 }],
    ]) {
        const r = await runHeld([...base, ...flags], big);
        assert.equal(r.code, 0, `${flags.join(' ')}: ${r.err}`);
        assert.deepEqual(r.p.inFlight.most, expect, flags.join(' '));
        assert.equal(r.json().sources.compass.concurrency, flags[0] === '--compass-concurrency' ? Number(flags[1]) : 4, 'the header says what was used');
        assert.equal(r.json().join.products, 350, `${flags.join(' ')}: the same join at any concurrency`);
    }
    // the result is the same read, whatever the concurrency: the rows of the default and of the widest
    const wide = await runHeld([...base, '--print', '--compass-concurrency', '8', '--fxg-concurrency', '4', '--qianchuan-concurrency', '4'], big, { choose: (pending) => pending.at(-1) });
    const slow = await runHeld([...base, '--print', '--compass-concurrency', '1'], big);
    assert.equal(wide.code, 0, wide.err);
    assert.deepEqual(wide.json().rows, slow.json().rows);
    assert.deepEqual(wide.json().join, slow.json().join);
});

// ---------------------------------------------------------------------------------------------------------------------
// The options are checked before anything is opened

test('a bad option is a usage error with nothing made, nothing sent, nothing written', async () => {
    const dir = scratch();
    const existing = path.join(dir, 'already.json');
    fs.writeFileSync(existing, '{}');
    const cases = [
        [['--window', '2d'], /--window must be one of 7d \| 1d \| 30d \(got "2d"\)/],
        [['--aweme', 'abc'], /--aweme must be one 抖音号 user id/],
        [['--aweme', '0123'], /--aweme must be one 抖音号 user id/],
        [['--aweme', AWEME, '--aavid', 'x1'], /--aavid must be digits/],
        [['--aavid', AAVID], /--aavid goes with the 千川 source, which is read only with --aweme/],
        [['--qianchuan-concurrency', '2'], /--qianchuan-concurrency goes with the 千川 source/],
        [['--fxg-concurrency', '0'], /--fxg-concurrency must be a positive integer/],
        [['--fxg-concurrency', '5'], /--fxg-concurrency must be at most 4/],
        [['--compass-concurrency', 'x'], /--compass-concurrency must be a positive integer/],
        [['--compass-concurrency', '9'], /--compass-concurrency must be at most 8/],
        [['--aweme', AWEME, '--qianchuan-concurrency', '5'], /--qianchuan-concurrency must be at most 4/],
        [['--print', '--out', path.join(dir, 'a.json')], /give --out or --print, not both/],
        [['--force'], /--force applies to --out/],
        [['--out', existing], /already exists and is not overwritten/],
        [['--out', path.join(dir, 'no-such-dir', 'a.json')], /does not exist/],
        [['--out', path.join(ROOT, 'overview-result.json')], /inside a git working tree|inside this tool's own directory/],
        [['--expect-shop-id', 'abc'], /^\[USAGE\] --expect-shop-id must be digits \(an identifier, not a name\)\n/],
        [['--expect-aavid', AAVID], /--expect-aavid cannot be checked on the sites this run reads \(fxg, compass\)/],
        [['--transport', 'carrier-pigeon'], /--transport must be one of: page, http/],
        [['--transport', 'http', '--no-open'], /--no-open applies to the page transport only/],
        [['--session-file', path.join(dir, 's.json')], /--session-file applies to --transport http only/],
    ];
    try {
        for (const [argv, says] of cases) {
            const r = await runOnce(argv, SPEC);
            assert.equal(r.code, 2, `${argv.join(' ')}: ${r.err}`);
            assert.match(r.err, says, argv.join(' '));
            assert.equal(r.p.made.length, 0, `${argv.join(' ')}: no transport was made`);
            assert.equal(r.p.sent.length, 0, `${argv.join(' ')}: nothing was sent`);
            assert.equal(r.out, '');
        }
        assert.equal(fs.readFileSync(existing, 'utf8'), '{}', 'the existing file is untouched');
        assert.deepEqual(fs.readdirSync(dir).sort(), ['already.json'], 'nothing else was written');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('the 抖音号 id stays off the output: not in the messages of a refused option, not in the result', async () => {
    const r = await runOnce(['--aweme', 'x9400000000000001'], SPEC);
    assert.equal(r.code, 2);
    assert.ok(!r.err.includes('9400000000000001'));
});

test('--window picks the 罗盘 window and passes it on; the header names it', async () => {
    for (const [w, label, dateType, days] of [['1d', '近1天', '20', 1], ['30d', '近30天', '23', 30]]) {
        const r = await runOnce(['--window', w], SPEC);
        assert.equal(r.code, 0, r.err);
        const list = r.p.business('compass').find((x) => x.path === PATHS.compassList).query;
        assert.equal(list.date_type, dateType);
        assert.equal(list.end_date, '2026/09/28 00:00:00', 'ending the last day with data, which is yesterday here');
        assert.equal(list.begin_date, days === 1 ? '2026/09/28 00:00:00' : '2026/08/30 00:00:00');
        assert.deepEqual(r.json().window, { kind: w, label, dateType, begin: list.begin_date.slice(0, 10).replace(/\//g, '-'), end: '2026-09-28', latestDate: '2026-09-28', endsYesterday: true });
        assert.equal(r.json().sources.compass.command, `compass product-list --all --window ${w}`);
    }
});

// ---------------------------------------------------------------------------------------------------------------------
// The 罗盘 lane reads the page's date configuration first (compass product-list): the window is the last day with data, not "yesterday"

/** 02:04 on 2026-10-10 in Beijing: yesterday is 2026-10-09. */
const EARLY = () => Date.parse('2026-10-10T02:04:00+08:00');
/** What the real platform did at that hour: a 罗盘 window that ends after the last day with data is refused (st 100008 「日期校验失败」). */
const refusingAfter = (last) => (info) => (info.site === 'compass' && info.path === PATHS.compassList && info.query.end_date.slice(0, 10).replace(/\//g, '-') > last
    ? { body: { st: 100008, msg: '日期校验失败' } } : undefined);

test('the 罗盘 lane reads the date configuration once, first and alone, on the transport it was prepared with: counted in the source\'s requests and in the run\'s reads, and the same count as the single command\'s', async () => {
    const r = await runOnce(['--aweme', AWEME], SPEC);
    assert.equal(r.code, 0, r.err);
    const compass = r.p.business('compass');
    assert.deepEqual(compass.map((x) => x.path), [PATHS.compassRange, PATHS.compassList, PATHS.compassList, PATHS.compassList], 'the configuration, then the three pages');
    assert.deepEqual(compass[0].query, { data_type: 'shop_product_list', path: '/shop/commodity/product-list' });
    assert.equal(r.p.sent.filter((x) => x.path === PATHS.compassRange).length, 1, 'once in the whole run');
    assert.ok(r.p.of('fxg').concat(r.p.of('qianchuan')).every((x) => x.path !== PATHS.compassRange), 'and asked of 罗盘 only');
    assert.equal(r.p.made.filter((t) => t.site.id === 'compass').length, 1, 'on the one 罗盘 transport the run made');
    const res = r.json();
    assert.equal(res.sources.compass.requests, 4);
    assert.equal(res.requests.reads, res.sources.fxg.requests + res.sources.compass.requests + res.sources.qianchuan.requests);
    const one = await single(['compass', 'product-list', '--all'], SPEC);
    assert.equal(res.sources.compass.requests, one.p.sent.length, 'the single command\'s own count');
    assert.equal(r.p.of('compass').filter((x) => x.purpose === 'identity-precheck').length, 0);
    assert.equal(r.err, '');
});

test('in the early hours the 罗盘 window ends the last day with data, as the single command\'s does: every page carries it, the header says it does not end yesterday, and one note says so', async () => {
    const config = configAnswer({ latest: '2026-10-08', today: '2026-10-10' });
    const r = await runOnce(['--aweme', AWEME], { ...SPEC, config, respond: refusingAfter('2026-10-08') }, { extra: { now: EARLY } });
    assert.equal(r.code, 0, r.err);
    const lists = r.p.business('compass').filter((x) => x.path === PATHS.compassList);
    assert.deepEqual(lists.map((x) => [x.query.date_type, x.query.begin_date, x.query.end_date]), Array(3).fill(['21', '2026/10/02 00:00:00', '2026/10/08 00:00:00']));
    const res = r.json();
    assert.deepEqual(res.window, { kind: '7d', label: '近7天', dateType: '21', begin: '2026-10-02', end: '2026-10-08', latestDate: '2026-10-08', endsYesterday: false });
    assert.deepEqual([res.sources.compass.status, res.sources.compass.complete, res.complete], ['ok', true, true]);
    assert.equal((r.err.match(/\[WINDOW_NOT_YESTERDAY\]/g) ?? []).length, 1, 'one note for the run');
    assert.match(r.err, /^\[WINDOW_NOT_YESTERDAY\] 商品列表: the platform has data up to 2026-10-08; the 近7天 window is 2026-10-02 … 2026-10-08 — yesterday's data \(2026-10-09\) is not ready yet$/m);
    for (const [w, begin] of [['1d', '2026-10-08'], ['30d', '2026-09-09']]) {
        const x = await runOnce(['--window', w], { ...SPEC, config, respond: refusingAfter('2026-10-08') }, { extra: { now: EARLY } });
        assert.equal(x.code, 0, `${w}: ${x.err}`);
        assert.deepEqual([x.json().window.begin, x.json().window.end, x.json().window.endsYesterday], [begin, '2026-10-08', false], w);
    }
    // the rows are the single command's, read on the same configuration
    const one = await single(['compass', 'product-list', '--all'], { ...SPEC, config, respond: refusingAfter('2026-10-08') });
    assert.equal(one.code, 0, one.err);
    assert.deepEqual(res.sources.compass.requests, one.p.sent.length);
});

test('a date configuration the 罗盘 lane cannot read fails ONLY the 罗盘 source: no list is asked of 罗盘, the other two are read and joined, exit 1', async () => {
    for (const [name, config, code, said] of [
        ['a platform refusal', { st: 7, msg: '测试拒绝' }, 'PLATFORM_ERROR', /商品列表 date configuration \(data_range_v2\): st 7 — 测试拒绝/],
        ['another shape', { st: 0, msg: '', data: { max_date: 1 } }, 'SCHEMA_MISMATCH', /商品列表 date configuration \(data_range_v2\)/],
        ['no last day with data and no range of its own', configAnswer({ latest: 0 }), 'SCHEMA_MISMATCH', /no last day with data \(max_date is 0\) and no range of its own for 近7天/],
    ]) {
        const r = await runOnce(['--aweme', AWEME, '--print'], { ...SPEC, config });
        assert.equal(r.code, 1, `${name}: ${r.err}`);
        const res = r.json();
        assert.equal(res.sources.compass.status, 'failed', name);
        assert.equal(res.sources.compass.error.code, code, name);
        assert.match(res.sources.compass.error.message, said, name);
        assert.deepEqual([res.sources.compass.requests, res.sources.compass.returned, res.sources.compass.pages], [1, 0, 0], `${name}: the configuration, and nothing after it`);
        assert.deepEqual(r.p.business('compass').map((x) => x.path), [PATHS.compassRange], name);
        assert.equal(res.sources.fxg.status, 'ok', name);
        assert.equal(res.sources.qianchuan.status, 'ok', name);
        assert.deepEqual(res.join.sources, ['fxg', 'qianchuan'], name);
        assert.equal(res.join.products, 45, `${name}: 抖店 1..30 and 千川 21..45 joined, without 罗盘`);
        assert.equal(res.complete, false, name);
        assert.deepEqual(res.window, { kind: '7d', label: '近7天', dateType: '21' }, `${name}: 罗盘 gave no dates`);
        assert.match(r.err, /\[SOURCE_FAILED\] compass: \[\w+\] 商品列表 date configuration/, name);
        assert.doesNotMatch(r.err, /yesterday/, `${name}: no window, no note about it`);
    }
});

test('a wall or a login that is gone on the date configuration stops the whole run like one on a page: 76 / 77, no result, and no request started on any site after it', async () => {
    const wallSpec = { ...SPEC, respond: (info) => (info.site === 'compass' && info.path === PATHS.compassRange ? { status: 429, body: '' } : undefined) };
    const wall = await runHeld(['--aweme', AWEME, '--print'], wallSpec);
    assert.equal(wall.code, 76, wall.err);
    assert.equal(wall.out, '', 'no result: not a header, not a row');
    const wallAt = wall.p.events.find((e) => e.what === 'answer' && e.site === 'compass' && e.status === 429).n;
    assert.deepEqual(wall.p.events.filter((e) => e.what === 'start' && e.n > wallAt), [], 'after the wall was answered no request was started on any site');
    assert.match(wall.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall/);
    assert.match(wall.err, /\[RISK_CONTROL\] 商品列表 date configuration \(data_range_v2\)/, 'the error is the command\'s own, naming the read');
    assert.match(wall.err, /^ {2}compass {3}failed — RISK_CONTROL, 1 requests$/m);
    assert.deepEqual(wall.p.business('compass').map((x) => x.path), [PATHS.compassRange], 'no page of the list');
    const loginSpec = { ...SPEC, respond: (info) => (info.site === 'compass' && info.path === PATHS.compassRange ? { body: { code: 10008, msg: '登录信息已失效，请重新登录~' } } : undefined) };
    const login = await runHeld(['--aweme', AWEME, '--print'], loginSpec);
    assert.equal(login.code, 77, login.err);
    assert.equal(login.out, '');
    assert.match(login.err, /\[SESSION_EXPIRED\] 商品列表 date configuration \(data_range_v2\): the platform said: 登录信息已失效/);
    assert.match(login.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a login that is gone/);
    assert.match(login.err, /^ {2}compass {3}failed — SESSION_EXPIRED, 1 requests$/m);
    const loginAt = login.p.events.find((e) => e.what === 'answer' && e.site === 'compass' && e.path === PATHS.compassRange).n;
    assert.deepEqual(login.p.events.filter((e) => e.what === 'start' && e.n > loginAt), []);
    assert.deepEqual(login.p.business('compass').map((x) => x.path), [PATHS.compassRange]);
});

test('over HTTP the 罗盘 lane reads its date configuration through the 罗盘 session as well, once, first; it is counted among the source\'s requests', async () => {
    const spec = { ...SPEC, config: configAnswer({ latest: '2026-10-08', today: '2026-10-10' }) };
    const r = await runOverviewHttp(['--aweme', AWEME], spec, { extra: { now: EARLY } });
    assert.equal(r.code, 0, r.err);
    const compass = r.sites.calls.filter((c) => c.site === 'compass');
    assert.deepEqual(compass.map((c) => c.path), [PATHS.compassRange, PATHS.compassList, PATHS.compassList, PATHS.compassList]);
    assert.equal(r.json().sources.compass.requests, compass.length);
    assert.equal(r.json().requests.reads, r.sites.calls.length);
    assert.deepEqual(r.json().window, { kind: '7d', label: '近7天', dateType: '21', begin: '2026-10-02', end: '2026-10-08', latestDate: '2026-10-08', endsYesterday: false });
});

// ---------------------------------------------------------------------------------------------------------------------
// Identity: once per site, before the first read of any site

test('--expect-shop-id asks each site once, and no list is read on any site before every site has answered', async () => {
    const p = platform({ ...SPEC, hold: (info) => info.purpose === 'identity-precheck' && info.site === 'qianchuan' });
    const running = start(['--aweme', AWEME, '--expect-shop-id', SHOP], p);
    await flush();
    // the 千川 identity answer is held: the other two have answered theirs, and nothing at all has been read
    assert.equal(p.sent.filter((s) => s.purpose !== 'identity-precheck').length, 0, 'no list is read while one site\'s identity is still being asked');
    assert.deepEqual(p.sent.map((s) => s.site).sort(), ['compass', 'fxg', 'qianchuan']);
    const r = await drain(p, running);
    assert.equal(r.code, 0, r.err);
    for (const site of ['fxg', 'compass', 'qianchuan']) {
        assert.equal(p.identity(site).length, 1, `${site}: the identity is asked once`);
        assert.equal(p.identity(site)[0].path, IDENTITY_PATH[site]);
        assert.ok(p.business(site).length > 0);
    }
    const lastIdentity = Math.max(...p.events.filter((e) => e.what === 'answer' && e.purpose === 'identity-precheck').map((e) => e.n));
    const firstRead = Math.min(...p.events.filter((e) => e.what === 'start' && e.purpose !== 'identity-precheck').map((e) => e.n));
    assert.ok(lastIdentity < firstRead, 'every identity answer comes before the first read');
    const res = r.json();
    assert.deepEqual(res.identity, { fxg: 'MATCH', compass: 'MATCH', qianchuan: 'MATCH' });
    assert.deepEqual(res.requests, { reads: 9, identity: 3 });
    assert.ok(!(r.out + r.err).includes(SHOP), 'the shop id is not echoed');
});

test('the identity of the three sites is asked at the same time', async () => {
    const p = platform({ ...SPEC, hold: (info) => info.purpose === 'identity-precheck' });
    const running = start(['--aweme', AWEME, '--expect-shop-id', SHOP], p);
    await flush();
    assert.deepEqual(p.pending().map((x) => x.site).sort(), ['compass', 'fxg', 'qianchuan'], 'three identity requests in flight before any was answered');
    assert.ok(p.pending().every((x) => x.purpose === 'identity-precheck'));
    const r = await drain(p, running);
    assert.equal(r.code, 0, r.err);
});

test('another login than expected on one site is exit 79 and nothing is read anywhere', async () => {
    const r = await runOnce(['--aweme', AWEME, '--expect-shop-id', SHOP], { ...SPEC, shop: { compass: OTHER_SHOP } });
    assert.equal(r.code, 79, r.err);
    assert.match(r.err, /\[IDENTITY_MISMATCH\] this login is not the one expected \(compass: shopId differs from what was expected\)/);
    assert.equal(r.p.sent.length, 3, 'only the three identity requests');
    assert.ok(r.p.sent.every((s) => s.purpose === 'identity-precheck'));
    assert.equal(r.out, '');
    assert.ok(!(r.out + r.err).includes(SHOP) && !r.err.includes(OTHER_SHOP), 'no id in the message');
    // two sites that are not the login expected: both are named
    const two = await runOnce(['--aweme', AWEME, '--expect-shop-id', SHOP], { ...SPEC, shop: { compass: OTHER_SHOP, fxg: OTHER_SHOP } });
    assert.equal(two.code, 79);
    assert.match(two.err, /2 sites could not be prepared and nothing was read/);
    assert.match(two.err, /fxg: shopId differs/);
    assert.match(two.err, /compass: shopId differs/);
    assert.equal(two.p.business('fxg').length + two.p.business('compass').length + two.p.business('qianchuan').length, 0);
});

test('an expectation each site can check is checked on the sites that can: --expect-aavid on 千川 only, --expect-user-id on 罗盘 and 千川', async () => {
    const aavid = await runOnce(['--aweme', AWEME, '--expect-aavid', AAVID], SPEC);
    assert.equal(aavid.code, 0, aavid.err);
    assert.deepEqual([aavid.p.identity('fxg').length, aavid.p.identity('compass').length, aavid.p.identity('qianchuan').length], [0, 0, 1]);
    assert.deepEqual(aavid.json().identity, { fxg: 'NOT_CHECKED', compass: 'NOT_CHECKED', qianchuan: 'MATCH' });
    assert.match(aavid.err, /--expect-aavid alone is compared with the aavid this request carried/);
    const user = await runOnce(['--aweme', AWEME, '--expect-user-id', USER], SPEC);
    assert.equal(user.code, 0, user.err);
    assert.deepEqual([user.p.identity('fxg').length, user.p.identity('compass').length, user.p.identity('qianchuan').length], [0, 1, 1]);
    // the flag each transport was made with is the one it can check
    const flagsOf = (p, site) => Object.keys(p.made.find((t) => t.site.id === site).opts).filter((k) => k.startsWith('expect-'));
    assert.deepEqual([flagsOf(user.p, 'fxg'), flagsOf(user.p, 'compass'), flagsOf(user.p, 'qianchuan')], [[], ['expect-user-id'], ['expect-user-id']]);
    const wrong = await runOnce(['--aweme', AWEME, '--expect-user-id', '9200000000000999'], SPEC);
    assert.equal(wrong.code, 79, wrong.err);
    assert.match(wrong.err, /userId differs/);
    assert.equal(wrong.p.sent.filter((s) => s.purpose !== 'identity-precheck').length, 0);
});

test('the environment\'s DY_EXPECT_SHOP_ID asks every site too; a DY_EXPECT_AAVID with no 千川 source is left out on each site that cannot check it, and said', async () => {
    const shop = await runOnce([], SPEC, { env: { DY_EXPECT_SHOP_ID: SHOP } });
    assert.equal(shop.code, 0, shop.err);
    assert.deepEqual(shop.json().identity, { fxg: 'MATCH', compass: 'MATCH' });
    const aavid = await runOnce([], SPEC, { env: { DY_EXPECT_AAVID: AAVID } });
    assert.equal(aavid.code, 0, aavid.err);
    assert.match(aavid.err, /DY_EXPECT_AAVID is set but fxg cannot check it/);
    assert.match(aavid.err, /DY_EXPECT_AAVID is set but compass cannot check it/);
    assert.equal(aavid.p.sent.filter((s) => s.purpose === 'identity-precheck').length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// A site that cannot be prepared is named before anything is read

test('a missing tab is named before any list is read, on any site', async () => {
    const r = await runOnce(['--aweme', AWEME, '--no-open'], { ...SPEC, connect: { compass: () => { throw noTab('compass'); } } });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /\[NO_SITE_TAB\] no compass tab is open/);
    assert.doesNotMatch(r.err, /fxg tab|qianchuan tab/);
    assert.equal(r.p.sent.length, 0, 'nothing was read on any site');
    assert.equal(r.p.made.length, 3);
    assert.equal(r.out, '');
    for (const t of r.p.made) assert.equal(t.opts['no-open'], true, 'the transport was made with --no-open');
    // two tabs missing: both are named in the one error
    const two = await runOnce(['--aweme', AWEME], { ...SPEC, connect: { fxg: () => { throw noTab('fxg'); }, qianchuan: () => { throw noTab('qianchuan'); } } });
    assert.equal(two.code, 1);
    assert.match(two.err, /2 sites could not be prepared and nothing was read/);
    assert.match(two.err, /fxg: \[NO_SITE_TAB\] no fxg tab/);
    assert.match(two.err, /qianchuan: \[NO_SITE_TAB\] no qianchuan tab/);
    assert.equal(two.p.sent.length, 0);
});

test('the same failure on every site is said once, with the sites named together', async () => {
    const cdp = () => { throw new DyError('CDP_UNREACHABLE', 'the debugged Chrome cannot be reached'); };
    const r = await runOnce(['--aweme', AWEME], { ...SPEC, connect: { fxg: cdp, compass: cdp, qianchuan: cdp } });
    assert.equal(r.code, 1);
    assert.match(r.err, /3 sites could not be prepared and nothing was read — fxg, compass, qianchuan: \[CDP_UNREACHABLE\] the debugged Chrome cannot be reached/);
    assert.equal((r.err.match(/the debugged Chrome cannot be reached/g) ?? []).length, 1, 'once');
    assert.equal(r.p.sent.length, 0);
    // two sites in the same words and a third in other words: the two are named together, the third on its own
    const mixed = await runOnce(['--aweme', AWEME], { ...SPEC, connect: { fxg: cdp, compass: cdp, qianchuan: () => { throw noTab('qianchuan'); } } });
    assert.match(mixed.err, /fxg, compass: \[CDP_UNREACHABLE\] the debugged Chrome cannot be reached \| qianchuan: \[NO_SITE_TAB\]/);
});

test('a site on its login page is exit 77, and the most urgent error of several is the one the run exits with', async () => {
    const r = await runOnce(['--aweme', AWEME], { ...SPEC, connect: { fxg: () => { throw loginTab('fxg'); }, compass: () => { throw noTab('compass'); } } });
    assert.equal(r.code, 77, r.err);
    assert.match(r.err, /\[NOT_LOGGED_IN\]/);
    assert.match(r.err, /compass: \[NO_SITE_TAB\]/);
    assert.equal(r.p.sent.length, 0);
    const single_ = await runOnce(['--aweme', AWEME], { ...SPEC, connect: { qianchuan: () => { throw loginTab('qianchuan'); } } });
    assert.equal(single_.code, 77);
    assert.match(single_.err, /\[NOT_LOGGED_IN\] the qianchuan tab is on its login page/, 'one failure: its own error, as it is');
    assert.doesNotMatch(single_.err, /sites? could not be prepared/, 'not wrapped in the sentence that names several sites');
});

test('the most urgent of several preparation failures decides the exit code: a wall, then another login than expected, then a login that is gone, then the rest', async () => {
    const wallOnIdentity = (info) => (info.site === 'compass' && info.purpose === 'identity-precheck' ? { status: 429, body: '' } : undefined);
    const wallAndMismatch = await runOnce(['--aweme', AWEME, '--expect-shop-id', SHOP], { ...SPEC, shop: { fxg: OTHER_SHOP }, respond: wallOnIdentity });
    assert.equal(wallAndMismatch.code, 76, wallAndMismatch.err);
    assert.match(wallAndMismatch.err, /2 sites could not be prepared and nothing was read/);
    assert.match(wallAndMismatch.err, /fxg: \[IDENTITY_MISMATCH\]/);
    assert.match(wallAndMismatch.err, /compass: \[RISK_CONTROL\]/);
    const loginAndMismatch = await runOnce(['--aweme', AWEME, '--expect-shop-id', SHOP], { ...SPEC, shop: { fxg: OTHER_SHOP }, connect: { compass: () => { throw loginTab('compass'); } } });
    assert.equal(loginAndMismatch.code, 79, loginAndMismatch.err);
    assert.equal(loginAndMismatch.p.business('fxg').length + loginAndMismatch.p.business('compass').length + loginAndMismatch.p.business('qianchuan').length, 0);
});

test('a bug while a site is prepared is not one of the sites that could not be prepared: it surfaces as it is, the other transports closed', async () => {
    const r = await runOnce(['--aweme', AWEME], { ...SPEC, connect: { fxg: () => { throw new TypeError('a bug of the test'); }, compass: () => { throw noTab('compass'); } } });
    assert.equal(r.code, 1, r.err);
    assert.match(r.err, /\[INTERNAL\].*a bug of the test/);
    assert.doesNotMatch(r.err, /sites could not be prepared/);
    assert.equal(r.p.sent.length, 0);
});

test('no advertiser account for 千川 is said before anything is read (a usage error, exit 2)', async () => {
    const r = await runOnce(['--aweme', AWEME], { ...SPEC, context: { qianchuan: { aavid: null, gfversion: GFV } } });
    assert.equal(r.code, 2, r.err);
    assert.match(r.err, /no advertiser account: the open 千川 tab has no aavid in its URL/);
    assert.equal(r.p.sent.length, 0, 'the 抖店 and 罗盘 lists were not read either');
    // --aavid names it
    const named = await runOnce(['--aweme', AWEME, '--aavid', '8800000000000001'], { ...SPEC, context: { qianchuan: { aavid: null, gfversion: GFV } } });
    assert.equal(named.code, 0, named.err);
    assert.ok(named.p.business('qianchuan').every((s) => s.query.aavid === '8800000000000001'), 'every 千川 request acts as the account named');
});

// ---------------------------------------------------------------------------------------------------------------------
// A source that fails, a wall, a login that is gone

test('a source that fails is marked failed, the other sources\' rows are returned, and the exit code is 1', async () => {
    const r = await runOnce(['--aweme', AWEME, '--print'], { ...SPEC, respond: (info) => (info.site === 'compass' && info.page === '2' ? { body: { st: 1, msg: '测试错误' } } : undefined) });
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    assert.equal(res.complete, false);
    assert.equal(res.sources.compass.status, 'failed');
    assert.equal(res.sources.compass.error.code, 'PLATFORM_ERROR');
    assert.match(res.sources.compass.error.message, /测试错误/);
    assert.deepEqual([res.sources.compass.total, res.sources.compass.returned, res.sources.compass.complete], [null, 0, false]);
    assert.equal(res.sources.fxg.status, 'ok');
    assert.equal(res.sources.qianchuan.status, 'ok');
    assert.deepEqual(res.join.sources, ['fxg', 'qianchuan']);
    assert.equal(res.rows.length, 45 - 0, 'every product of the two sources that answered');
    assert.deepEqual(idsOf(res.rows), [...range(1, 30), ...range(31, 45)].map(pid));
    assert.match(r.err, /\[SOURCE_FAILED\] compass: \[PLATFORM_ERROR\]/);
    // the other two were read to their ends
    assert.equal(r.p.business('fxg').length, 1);
    assert.equal(r.p.business('qianchuan').length, 4);
    assert.equal(res.stopped, undefined, 'a platform error is no wall: the other sources went on');
    // the requests of the failed source count too: what the header says was read is what reached the platform
    assert.equal(res.sources.compass.requests, r.p.business('compass').length);
    assert.equal(res.requests.reads, r.p.sent.filter((s) => s.purpose !== 'identity-precheck').length);
    assert.equal(res.requests.reads, res.sources.fxg.requests + res.sources.compass.requests + res.sources.qianchuan.requests);
});

test('a 抖音号 the account does not have fails the 千川 source alone, without the 抖音号 in the words', async () => {
    const r = await runOnce(['--aweme', AWEME, '--print'], { ...SPEC, awemes: [] });
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    assert.equal(res.sources.qianchuan.status, 'failed');
    assert.equal(res.sources.qianchuan.error.code, 'AWEME_NOT_FOUND');
    assert.doesNotMatch(r.out + r.err, new RegExp(AWEME));
    assert.deepEqual([res.sources.fxg.status, res.sources.compass.status], ['ok', 'ok']);
    assert.equal(res.rows.length, 40, 'the 抖店 and 罗盘 rows are still there');
    assert.equal(r.p.business('qianchuan').filter((x) => x.path === PATHS.pickerList).length, 0, 'the picker\'s list was not asked');
});

test('every source failed: no row, nothing complete, each failure said — and the file is still written when asked', async () => {
    const dir = scratch();
    const file = path.join(dir, 'none.json');
    try {
        const respond = () => ({ body: { code: 500, st: 500, msg: '测试错误' } });
        const r = await runOnce(['--aweme', AWEME, '--print'], { ...SPEC, respond });
        assert.equal(r.code, 1, r.err);
        const res = r.json();
        assert.deepEqual(Object.values(res.sources).map((x) => x.status), ['failed', 'failed', 'failed']);
        assert.deepEqual(res.rows, []);
        assert.deepEqual([res.complete, res.join.products, res.join.sources, res.join.bySources], [false, 0, [], {}]);
        assert.equal((r.err.match(/\[SOURCE_FAILED\]/g) ?? []).length, 3);
        const saved = await runOnce(['--aweme', AWEME, '--out', file], { ...SPEC, respond });
        assert.equal(saved.code, 1);
        assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).rows, []);
        assert.match(saved.err, /^overview products: 0 products from no source — NOT complete$/m);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('a source whose rows cannot be joined (an id past 2^53 as a number) fails alone', async () => {
    const r = await runOnce(['--aweme', AWEME, '--print'], { ...SPEC, fxgRow: (n) => ({ ...fxgRow(n), product_id: n === 3 ? 3000000000000000003 : pid(n) }) });
    assert.equal(r.code, 1, r.err);
    const res = r.json();
    assert.equal(res.sources.fxg.status, 'failed');
    assert.equal(res.sources.fxg.error.code, 'SCHEMA_MISMATCH');
    assert.match(res.sources.fxg.error.message, /fxg: row 2 has no product id that can be joined/);
    assert.equal(res.sources.compass.status, 'ok');
    assert.deepEqual(res.join.sources, ['compass', 'qianchuan']);
    for (const row of res.rows) assert.ok(!Object.hasOwn(row, 'fxg'));
    assert.equal(res.complete, false);
});

test('a source that is incomplete is reported with its reasons and the run exits 0, as the single commands do; the reasons are carried up and the join says what was repeated', async () => {
    // 罗盘: the platform says 45 and lists 30
    const r = await runOnce(['--aweme', AWEME, '--print'], { ...SPEC, total: { compass: 45 } });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.complete, false);
    assert.equal(res.sources.compass.status, 'incomplete');
    assert.equal(res.sources.compass.complete, false);
    assert.deepEqual([res.sources.compass.total, res.sources.compass.returned], [45, 30]);
    assert.ok(res.sources.compass.incomplete.length >= 1);
    assert.match(res.sources.compass.incomplete[0].reason, /empty-page|short-page/);
    assert.equal(res.sources.fxg.status, 'ok');
    assert.match(r.err, /\[SOURCE_INCOMPLETE\] compass: 30 of 45 rows/);
    assert.equal(res.rows.length, 45, 'what was read is joined');
    // the reasons are the single command's, word for word (only its ceiling is said differently: a test of its own)
    const one = await single(['compass', 'product-list', '--all'], { ...SPEC, total: { compass: 45 } });
    assert.deepEqual(res.sources.compass.incomplete, one.json().incomplete);
    // 抖店: a product twice on a page — the listing moved while it was read
    const dup = await runOnce(['--aweme', AWEME, '--print'], { ...SPEC, fxg: [1, 2, 3, 2, 5] });
    assert.equal(dup.code, 0, dup.err);
    const d = dup.json();
    assert.equal(d.sources.fxg.status, 'incomplete');
    assert.deepEqual(d.sources.fxg.incomplete.map((x) => x.reason), ['duplicate-ids']);
    assert.deepEqual(d.sources.fxg.incomplete[0].ids, [pid(2)]);
    assert.deepEqual(d.join.duplicateIds, { fxg: [pid(2)] });
    assert.equal(d.complete, false);
    // 千川: the picker says 60 and lists 25
    const short = await runOnce(['--aweme', AWEME], { ...SPEC, total: { qianchuan: 60 } });
    assert.equal(short.code, 0, short.err);
    assert.equal(short.json().sources.qianchuan.status, 'incomplete');
    assert.deepEqual(short.json().sources.qianchuan.incomplete.map((x) => x.reason), ['short-read']);
});

test('the 抖店 list is cut at its page cap and says so, not silently', async () => {
    const r = await runOnce([], { fxg: range(1, 10300), compass: range(1, 5), total: {} });
    assert.equal(r.code, 0, r.err);
    const fxg = r.json().sources.fxg;
    assert.equal(fxg.status, 'incomplete');
    assert.equal(fxg.pages, 100);
    assert.equal(fxg.returned, 10000);
    assert.deepEqual(fxg.incomplete.map((x) => [x.reason, x.cap]), [['page-cap', 100]]);
    assert.equal(r.p.business('fxg').length, 100, 'at most 100 pages');
});

test('the 罗盘 list is cut at its ceiling and says so in this command\'s words: it has no filter to narrow the list with, and does not tell to use one', async () => {
    const r = await runOnce([], { fxg: range(1, 3), compass: range(1, 5030), total: {} });
    assert.equal(r.code, 0, r.err);
    const compass = r.json().sources.compass;
    assert.equal(compass.status, 'incomplete');
    assert.equal(compass.pages, 500);
    assert.equal(compass.returned, 5000);
    assert.deepEqual(compass.incomplete.map((x) => [x.reason, x.ceiling]), [['ceiling', 500]]);
    const said = compass.incomplete[0].message;
    assert.match(said, /stopped at the ceiling of 500 pages a run reads; this command has no filter to narrow the list: read it with `compass product-list` and its --category, --keyword, --sale-type, --content-type or --tab/);
    assert.doesNotMatch(said, /narrow the list \(--category/, 'not the single command\'s own sentence, which names options this command does not have');
    assert.match(r.err, /\[SOURCE_INCOMPLETE\] compass: 5000 of 5030 rows — stopped at the ceiling of 500 pages/);
});

test('a wall on one site stops the whole run at once: no site starts another request, what was in flight is waited for, the run ends with the wall and has no result — exit 76', async () => {
    // (fxg is long enough to be in the middle of its list when the wall comes: 罗盘 asks its date configuration first, so its page 2 is its third request)
    const spec = { fxg: range(1, 950), compass: range(1, 45), qianchuan: range(1, 160), respond: WALL('compass', 2) };
    const r = await runHeld(['--aweme', AWEME, '--print'], spec);
    assert.equal(r.code, 76, r.err);
    assert.equal(r.out, '', 'no result: not a header, not a row');
    const wallAt = r.p.events.find((e) => e.what === 'answer' && e.site === 'compass' && e.status === 429).n;
    assert.deepEqual(r.p.events.filter((e) => e.what === 'start' && e.n > wallAt), [], 'after the wall was answered no request was started on any site');
    assert.match(r.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall: no site started another request and nothing was retried; the run has no result/);
    assert.match(r.err, /^ {2}fxg {7}stopped — RUN_STOPPED, \d+ requests$/m);
    assert.match(r.err, /^ {2}compass {3}failed — RISK_CONTROL, \d+ requests$/m);
    assert.match(r.err, /^ {2}qianchuan stopped — RUN_STOPPED, \d+ requests$/m);
    assert.match(r.err, /\[RISK_CONTROL\] .*page 2/, 'the error is the 罗盘 command\'s own, naming the page');
    assert.match(r.err, /Stop sending requests to this platform and do not retry/);
    assert.match(r.err, /this run had sent \d+ platform requests when it stopped/);
    // the requests in flight were waited for: every request that was started was answered
    const started = r.p.events.filter((e) => e.what === 'start').length;
    const answered = r.p.events.filter((e) => e.what === 'answer').length;
    assert.equal(started, answered);
});

test('a source that had finished before the wall is not returned either: the run has no result, and the terminal says what became of each source', async () => {
    const dir = scratch();
    const file = path.join(dir, 'never.json');
    try {
        const spec = { fxg: range(1, 6), compass: range(1, 45), qianchuan: range(1, 160), respond: WALL('compass', 2) };
        const r = await runHeld(['--aweme', AWEME, '--out', file], spec);
        assert.equal(r.code, 76, r.err);
        assert.equal(r.out, '');
        assert.ok(!fs.existsSync(file), 'nothing is written to --out');
        assert.match(r.err, /^ {2}fxg {7}ok, 6 of 6 rows read — not returned, 1 requests$/m, '抖店 was complete when the wall came');
        assert.match(r.err, /^ {2}qianchuan stopped — RUN_STOPPED/m);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('a login that is gone is exit 77 and stops the run the same way', async () => {
    const spec = {
        fxg: range(1, 350), compass: range(1, 45), qianchuan: range(1, 160),
        respond: (info) => (info.site === 'fxg' && info.path === PATHS.fxgList && info.page === '1' ? { body: { code: 10008, msg: '登录信息已失效，请重新登录~' } } : undefined),
    };
    const r = await runHeld(['--aweme', AWEME, '--print'], spec);
    assert.equal(r.code, 77, r.err);
    assert.equal(r.out, '');
    assert.match(r.err, /\[SESSION_EXPIRED\] .*the platform said: 登录信息已失效/);
    assert.match(r.err, /\[OVERVIEW_STOPPED\] the run stopped when fxg answered with a login that is gone/);
    assert.match(r.err, /^ {2}fxg {7}failed — SESSION_EXPIRED/m);
    assert.match(r.err, /Log in to 抖店 in Chrome-Debug, then re-run/);
    const loginAt = r.p.events.find((e) => e.what === 'answer' && e.site === 'fxg' && e.page === '1').n;
    assert.deepEqual(r.p.events.filter((e) => e.what === 'start' && e.n > loginAt), []);
});

test('a wall beats a login that is gone beats a plain failure, whichever came first', async () => {
    const both = {
        fxg: range(1, 20), compass: range(1, 45), qianchuan: range(1, 20),
        respond: (info) => {
            // 罗盘's first request is its date configuration: the wall answers it, as the login answers 抖店's first page
            if (info.site === 'compass' && info.path !== IDENTITY_PATH.compass) return { status: 429, body: '' };
            if (info.site === 'fxg' && info.path === PATHS.fxgList) return { body: { code: 10008, msg: '登录信息已失效，请重新登录~' } };
            return undefined;
        },
    };
    const compassFirst = await runHeld(['--aweme', AWEME, '--print'], both, { choose: (pending) => pending.find((x) => x.site === 'compass') ?? pending[0] });
    assert.equal(compassFirst.code, 76, compassFirst.err);
    assert.match(compassFirst.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall/);
    assert.match(compassFirst.err, /^ {2}fxg {7}failed — SESSION_EXPIRED/m, 'the login answer came too, after the stop: it is the source\'s own error');
    const fxgFirst = await runHeld(['--aweme', AWEME, '--print'], both, { choose: (pending) => pending.find((x) => x.site === 'fxg') ?? pending[0] });
    assert.equal(fxgFirst.code, 76, fxgFirst.err);
    assert.match(fxgFirst.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall/, 'the login answer came first, but the wall decides what the run ends with, and the note blames the site that answered the wall');
    assert.doesNotMatch(fxgFirst.err, /stopped when fxg/);
    assert.match(fxgFirst.err, /^ {2}compass {3}failed — RISK_CONTROL/m);
    assert.match(fxgFirst.err, /^ {2}fxg {7}failed — SESSION_EXPIRED/m);
    // a platform error on a lower page and a wall on a higher page of one list: the wall is the more urgent error, so it is the list's own error, and the run ends with it
    const spec = {
        compass: range(1, 45), fxg: range(1, 3),
        respond: (info) => (info.site === 'compass' && info.page === '2' ? { body: { st: 1, msg: '测试错误' } } : info.site === 'compass' && info.page === '4' ? { status: 429, body: '' } : undefined),
    };
    const lower = await runHeld(['--print'], spec);
    assert.equal(lower.code, 76, lower.err);
    assert.match(lower.err, /\[RISK_CONTROL\] .*page 4/);
    assert.match(lower.err, /^ {2}compass {3}failed — RISK_CONTROL/m, 'the list\'s own error is the wall\'s, not the platform error of the lower page: it would hide the wall');
    assert.doesNotMatch(lower.err, /PLATFORM_ERROR/);
    assert.match(lower.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall/);
    // a plain failure on its own is 1, and the other sources' rows are returned
    const plain = await runOnce(['--print'], { fxg: range(1, 3), compass: range(1, 3), respond: (info) => (info.site === 'fxg' ? { body: { code: 500, msg: '商品查询失败', st: 500 } } : undefined) });
    assert.equal(plain.code, 1);
    assert.equal(plain.json().rows.length, 3);
    assert.doesNotMatch(plain.err, /OVERVIEW_STOPPED/);
});

test('a wall that answers after a login that is gone, on another page of the SAME list, still ends the run with 76: the guard keeps looking at every answer after the stop', async () => {
    const spec = {
        fxg: range(1, 3), compass: range(1, 95),
        respond: (info) => {
            if (info.site !== 'compass' || info.path !== PATHS.compassList) return undefined;
            if (info.page === '2') return { body: { st: 1, msg: '请重新登录' } };
            if (info.page === '3') return { status: 429, body: '' };
            return undefined;
        },
    };
    const order = ['2', '3'];
    const r = await runHeld(['--print'], spec, { choose: (pending) => order.map((p) => pending.find((x) => x.site === 'compass' && x.page === p)).find(Boolean) ?? pending[0] });
    assert.equal(r.code, 76, `a wall was answered: the run must say so (a login answer came first): ${r.err}`);
    assert.match(r.err, /\[RISK_CONTROL\]/);
    assert.match(r.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall/);
    assert.equal(r.out, '');
    // the other way round: the wall first, then the login — the wall still decides
    const reverse = await runHeld(['--print'], spec, { choose: (pending) => ['3', '2'].map((p) => pending.find((x) => x.site === 'compass' && x.page === p)).find(Boolean) ?? pending[0] });
    assert.equal(reverse.code, 76, reverse.err);
});

test('a wall or a login that request() itself throws (the HTTP transport with no cookie left) stops the other sites at once, as an answer does', async () => {
    const spec = {
        fxg: range(1, 350), compass: range(1, 95), qianchuan: range(1, 160),
        respond: (info) => { if (info.site === 'compass' && info.path === PATHS.compassList && info.page === '2') throw new DyError('NOT_LOGGED_IN', 'the session holds no usable cookies; nothing was requested', { exitCode: 77 }); return undefined; },
    };
    // 罗盘 page 2 throws first (pages 3 to 5 are still in flight); then 抖店's first page answers: its second page must not be asked
    const r = await runHeld(['--aweme', AWEME], spec, {
        choose: (pending) => pending.find((x) => x.site === 'compass' && x.page === '2') ?? pending.find((x) => x.site === 'fxg' && x.page === '0') ?? pending[0],
    });
    assert.equal(r.code, 77, r.err);
    const threw = r.p.events.find((e) => e.what === 'start' && e.site === 'compass' && e.page === '2').n;
    const lateFxg = r.p.events.filter((e) => e.what === 'start' && e.site === 'fxg' && e.n > threw && e.page !== '0');
    assert.deepEqual(lateFxg.map((e) => e.page), [], 'no 抖店 page was asked after the login was gone on 罗盘');
    assert.match(r.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a login that is gone/);
    // a wall thrown the same way
    const thrownWall = {
        ...spec, respond: (info) => { if (info.site === 'compass' && info.path === PATHS.compassList && info.page === '2') throw new DyError('RISK_CONTROL', 'a wall, thrown', { exitCode: 76 }); return undefined; },
    };
    const wall = await runHeld(['--aweme', AWEME], thrownWall, { choose: (pending) => pending.find((x) => x.site === 'compass' && x.page === '2') ?? pending.find((x) => x.site === 'fxg' && x.page === '0') ?? pending[0] });
    assert.equal(wall.code, 76, wall.err);
    const wallThrownAt = wall.p.events.find((e) => e.what === 'start' && e.site === 'compass' && e.page === '2').n;
    assert.deepEqual(wall.p.events.filter((e) => e.what === 'start' && e.site === 'fxg' && e.page !== '0' && e.n > wallThrownAt).map((e) => e.page), [], 'nothing was asked on 抖店 after the wall');
    assert.match(wall.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall/);
});

test('a wall that another site met is not hidden by a bug in a source: the run ends with the wall, and the bug is told on stderr, not lost', async () => {
    const spec = {
        fxg: range(1, 3), compass: range(1, 95),
        respond: (info) => {
            if (info.site === 'fxg' && info.path === PATHS.fxgList) throw new TypeError('a bug of the test');
            return info.site === 'compass' && info.path === PATHS.compassList && info.page === '2' ? { status: 429, body: '' } : undefined;
        },
    };
    const r = await runHeld(['--print'], spec, { choose: (pending) => pending.find((x) => x.site === 'fxg') ?? pending.find((x) => x.page === '1') ?? pending[0] });
    assert.equal(r.code, 76, r.err);
    assert.equal(r.out, '');
    assert.match(r.err, /\[RISK_CONTROL\]/);
    assert.match(r.err, /\[INTERNAL\] TypeError: a bug of the test\n {4}at /, 'the crash is on stderr, with its stack, as it is when it ends the run');
    assert.match(r.err, /^ {2}fxg {7}crashed — INTERNAL, \d+ requests$/m);
    assert.match(r.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall/);
    // and a bug on its own still ends the run as itself (the test after this one)
});

test('the guard looks at every answer, also after the run was stopped: a lane that swallows a wall does not hide it behind the login that stopped the run first', async () => {
    // 抖店 answers "login gone" first; a stand-in 罗盘 lane then gets a wall and swallows it (returns as if nothing were wrong): the run still ends with the wall, 76, not with 77
    const spec = { fxg: range(1, 3), compass: [], respond: (info) => (info.site === 'fxg' && info.path === PATHS.fxgList ? { body: { code: 10008, msg: '登录信息已失效，请重新登录~' } } : info.site === 'compass' ? { status: 429, body: '' } : undefined) };
    const swallow = { run: async (opts, ctx, { transport }) => { await transport.request(compassListRequest(1)).catch(() => {}); return EMPTY_COMPASS; } };
    const r = await withLane('compass', swallow, () => runHeld(['--print'], spec, { choose: (pending) => pending.find((x) => x.site === 'fxg') ?? pending[0] }));
    assert.equal(r.code, 76, `the wall was answered: ${r.err}`);
    assert.match(r.err, /\[RISK_CONTROL\]/);
    assert.match(r.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall/);
    assert.equal(r.out, '');
    // …and with the wall first and the login after it, the wall is what the run ends with all the same
    const wallFirst = await withLane('compass', swallow, () => runHeld(['--print'], spec, { choose: (pending) => pending.find((x) => x.site === 'compass') ?? pending[0] }));
    assert.equal(wallFirst.code, 76, wallFirst.err);
    assert.match(wallFirst.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall/);
});

test('a source that ends with a wall that no request answered (it found nothing to ask, or its tab on the login page) stops the other sources: they ask no more', async () => {
    const lane = { run: async () => { throw riskStop('a wall found without a request, by a stand-in 罗盘 lane'); } };
    const spec = { fxg: range(1, 350), compass: [], qianchuan: [] };
    const r = await withLane('compass', lane, () => runHeld([], spec, { choose: (pending) => pending[0] }));
    assert.equal(r.code, 76, r.err);
    assert.match(r.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall/);
    // 抖店's first page was in flight and is answered; its second page is not asked
    assert.deepEqual(r.p.events.filter((e) => e.what === 'start' && e.site === 'fxg').map((e) => e.page), ['0'], 'nothing more was asked of 抖店');
    assert.match(r.err, /^ {2}fxg {7}stopped — RUN_STOPPED/m);
    // a login the same way
    const login = { run: async () => { throw loginTab('compass'); } };
    const l = await withLane('compass', login, () => runHeld([], spec, { choose: (pending) => pending[0] }));
    assert.equal(l.code, 77, l.err);
    assert.deepEqual(l.p.events.filter((e) => e.what === 'start' && e.site === 'fxg').map((e) => e.page), ['0']);
});

test('a bug in a source is not a failed source: it surfaces after the other sources have settled, and every transport is closed', async () => {
    const spec = { fxg: range(1, 3), compass: range(1, 3), respond: (info) => { if (info.site === 'fxg' && info.path === PATHS.fxgList) throw new TypeError('a bug of the test'); return undefined; } };
    const r = await runOnce([], spec);
    assert.equal(r.code, 1);
    assert.match(r.err, /\[INTERNAL\].*a bug of the test/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The output

test('without --out and --print only the header is printed: the counts, never a row, and nothing of the rows\' contents', async () => {
    const r = await runOnce(['--aweme', AWEME, '--aavid', AAVID], SPEC);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.rowsShown, false);
    assert.ok(!Object.hasOwn(res, 'rows'));
    assert.equal(res.join.products, 45);
    assert.match(res.note, /the rows are not shown/);
    assert.doesNotMatch(r.out, NAMES, 'no product name on the terminal');
    assert.doesNotMatch(r.out + r.err, new RegExp([AWEME, AAVID, SHOP_NAME].join('|')), 'no account, no 抖音号, no shop name');
    assert.ok(r.out.length < 12000, `the header is small (${r.out.length} characters)`);
    assert.ok(Array.isArray(res.transport) && res.transport.length === 3, 'the transports, in the order of the sources');
    assert.deepEqual(res.transport.map((t) => t.platformRequests), [1, 4, 4], '罗盘: its date configuration and three pages');
});

test('--print puts the rows in the printed result; nothing else changes', async () => {
    const plain = await runOnce(['--aweme', AWEME], SPEC);
    const printed = await runOnce(['--aweme', AWEME, '--print'], SPEC);
    assert.equal(printed.code, 0, printed.err);
    const res = printed.json();
    assert.equal(res.rows.length, 45);
    assert.ok(!Object.hasOwn(res, 'rowsShown'));
    const { rows, ...header } = res;
    const { rowsShown, note, ...plainHeader } = plain.json();
    void rows; void rowsShown; void note;
    assert.deepEqual(header, plainHeader);
});

test('--out writes the header and the rows to a private file and prints the counts as lines on stderr — no JSON, no row on stdout', async () => {
    const dir = scratch();
    const file = path.join(dir, 'overview.json');
    try {
        const r = await runOnce(['--aweme', AWEME, '--out', file], SPEC);
        assert.equal(r.code, 0, r.err);
        assert.equal(r.out, '', 'nothing on stdout');
        assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'mode 0600');
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(saved.rows.length, 45);
        assert.deepEqual(saved.join.products, 45);
        assert.deepEqual([saved.site, saved.command, saved.complete], ['overview', 'products', true]);
        assert.equal(saved.transport.length, 3);
        const print = await runOnce(['--aweme', AWEME, '--print'], SPEC);
        assert.deepEqual(saved.rows, print.json().rows, 'the file has the rows --print prints');
        assert.match(r.err, /^overview products: 45 products from fxg, compass, qianchuan — complete$/m);
        assert.match(r.err, /^ {2}fxg {7}ok — 30 of 30 rows, 1 requests, \d+ ms$/m);
        assert.match(r.err, /^ {2}compass {3}ok — 30 of 30 rows, 4 requests, \d+ ms$/m);
        assert.match(r.err, /^ {2}qianchuan ok — 25 of 25 rows, 4 requests, \d+ ms$/m);
        assert.match(r.err, /^ {2}in all: 10; in both of two: fxg\+compass 20, fxg\+qianchuan 10, compass\+qianchuan 20; only in one: fxg 10, compass 0, qianchuan 5$/m);
        assert.match(r.err, new RegExp(`45 row\\(s\\) written to .*overview\\.json \\(mode 0600, \\d+ bytes\\)`));
        assert.doesNotMatch(r.err, NAMES);
        // never over an existing file unless --force
        const again = await runOnce(['--aweme', AWEME, '--out', file], SPEC);
        assert.equal(again.code, 2);
        assert.equal(again.p.made.length, 0);
        const forced = await runOnce(['--aweme', AWEME, '--out', file, '--force'], { fxg: range(1, 2), compass: range(1, 2), qianchuan: range(1, 2) });
        assert.equal(forced.code, 0, forced.err);
        assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).rows.length, 2, 'replaced');
        assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('--out with a source that failed: the file is written with the other sources\' rows, and the exit code says what happened', async () => {
    const dir = scratch();
    const file = path.join(dir, 'partial.json');
    try {
        const r = await runOnce(['--aweme', AWEME, '--out', file], { ...SPEC, respond: (info) => (info.site === 'compass' && info.page === '2' ? { body: { st: 1, msg: '测试错误' } } : undefined) });
        assert.equal(r.code, 1, r.err);
        const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(saved.sources.compass.status, 'failed');
        assert.equal(saved.complete, false);
        assert.deepEqual(saved.join.sources, ['fxg', 'qianchuan']);
        assert.equal(saved.rows.length, 45);
        assert.match(r.err, /^overview products: 45 products from fxg, qianchuan — NOT complete$/m);
        assert.match(r.err, /compass +failed — PLATFORM_ERROR/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('a file that cannot be written after the reads is an error, and the rows are not printed in its place', async () => {
    const dir = scratch();
    const file = path.join(dir, 'late.json');
    const p = platform(SPEC);
    const real = p.make;
    // the destination appears between the check and the write
    p.make = (site, opts) => {
        if (!fs.existsSync(file)) fs.writeFileSync(file, 'someone else\n');
        return real(site, opts);
    };
    try {
        const r = await start(['--aweme', AWEME, '--out', file], p);
        assert.equal(r.code, 2, r.err);
        assert.match(r.err, /appeared since it was checked and is not overwritten/);
        assert.match(r.err, /the rows were read but could not be saved, and they are not printed/);
        assert.doesNotMatch(r.out + r.err, NAMES);
        assert.equal(fs.readFileSync(file, 'utf8'), 'someone else\n');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('the time is measured: each source\'s ms is its own span, the run\'s is the whole, and the clock is the injected one', async () => {
    let t = NOW();
    const r = await runOnce(['--aweme', AWEME], SPEC, { extra: { now: () => { t += 7; return t; } } });
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    for (const s of ['fxg', 'compass', 'qianchuan']) {
        assert.ok(Number.isInteger(res.sources[s].ms) && res.sources[s].ms >= 7 && res.sources[s].ms % 7 === 0, `${s}: ${res.sources[s].ms}`);
        assert.ok(res.sources[s].ms <= res.ms.read, `${s}'s span is inside the read phase`);
    }
    assert.ok(res.ms.total >= res.ms.prepare + res.ms.read && res.ms.total < 1e6, JSON.stringify(res.ms));
});

// ---------------------------------------------------------------------------------------------------------------------
// The transports

test('every transport is made once, with the site\'s own options, and closed once — also when the run fails', async () => {
    const ok = await runOnce(['--aweme', AWEME], SPEC);
    assert.deepEqual(ok.p.made.map((t) => t.site.id), ['fxg', 'compass', 'qianchuan']);
    assert.equal(ok.p.closed.count, 3);
    const failed = await runOnce(['--aweme', AWEME], { ...SPEC, respond: WALL('fxg', 0) });
    assert.equal(failed.code, 76, failed.err);
    assert.equal(failed.p.closed.count, 3);
    const prepareFailed = await runOnce(['--aweme', AWEME], { ...SPEC, connect: { qianchuan: () => { throw noTab('qianchuan'); } } });
    assert.equal(prepareFailed.p.closed.count, 3, 'a site that could not be prepared closes the others it made');
});

test('the single commands run on the transport they are given: they make none and close none', async () => {
    const calls = { made: 0, closed: 0 };
    const t = {
        kind: 'page', requests: 0,
        async request(req) { return { sent: true, status: 200, text: JSON.stringify(answerFor(this.site.id, req, SPEC)), responseURL: req.url, signing: {}, headerNames: [] }; },
        async evaluate() { return { aavid: AAVID, gfversion: GFV }; },
        close() { calls.closed += 1; },
    };
    const ctx = { env: {}, note() {}, now: NOW, makeTransport() { calls.made += 1; throw new Error('must not make a transport'); } };
    const withSite = (id) => Object.assign(Object.create(t), { site: { id } });
    const tab = await productsTab.run({ tab: 'all', 'page-size': '100' }, ctx, { transport: withSite('fxg') });
    assert.equal(tab.result.returned, 30);
    const list = await productList.run({ all: true }, ctx, { transport: withSite('compass') });
    assert.equal(list.result.returned, 30);
    const picker = await candidates.run({ aweme: AWEME, 'include-delivered': true, 'page-size': '50' }, ctx, { transport: withSite('qianchuan') });
    assert.equal(picker.result.returned, 25);
    assert.deepEqual(calls, { made: 0, closed: 0 });
});

test('over HTTP: allowed, one session per site, and the three are read at the same time; the session\'s cookies stay off the output', async () => {
    const r = await runOverviewHttp(['--aweme', AWEME, '--print'], SPEC);
    assert.equal(r.code, 0, r.err);
    const res = r.json();
    assert.equal(res.rows.length, 45);
    assert.deepEqual([...new Set(r.sites.calls.map((c) => c.site))].sort(), ['compass', 'fxg', 'qianchuan']);
    assert.equal(r.sites.mostSites, 3, 'the three sites had a request in flight at the same time (the stand-in answers after a delay, so overlapping can be seen)');
    assert.deepEqual(res.transport.map((x) => x.kind), ['http', 'http', 'http']);
    assert.doesNotMatch(r.out + r.err, /FAKE-SESSION-VALUE|FAKE-CSRF-VALUE/);
    assert.deepEqual(res.sources.fxg.requests + res.sources.compass.requests + res.sources.qianchuan.requests, r.sites.calls.length, 'the requests counted are the ones that left');
    // the single commands decide whether they have an HTTP form: one that has none is refused before anything is made or sent
    const file = sessionAt(['fxg', 'compass', 'qianchuan'], { qianchuan: { aavid: AAVID, gfversion: GFV } });
    const refused = [];
    const code2 = await main(['overview', 'products', '--transport', 'http', '--session-file', file], {
        stdout: { write() {} }, stderr: { write: (s) => refused.push(s) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9' },
        fetch: () => { throw new Error('nothing may be sent'); }, commands: COMMANDS, now: NOW, httpUnsupported: { 'compass product-list': 'it needs the page' },
    });
    assert.equal(code2, 2);
    assert.match(refused.join(''), /compass product-list has no HTTP form yet: it needs the page/);
});

test('over HTTP the 罗盘 list is read one page after another by default — 4 in flight was measured on the page transport only — with --transport http and with DY_TRANSPORT=http; --compass-concurrency still asks for more', async () => {
    const big = { fxg: range(1, 5), compass: range(1, 95), qianchuan: range(1, 5) };
    for (const viaEnv of [false, true]) {
        const label = viaEnv ? 'DY_TRANSPORT=http' : '--transport http';
        const byDefault = await runOverviewHttp(['--aweme', AWEME], big, { viaEnv });
        assert.equal(byDefault.code, 0, `${label}: ${byDefault.err}`);
        assert.equal(byDefault.json().sources.compass.concurrency, 1, `${label}: the header says what was used`);
        assert.equal(byDefault.json().sources.compass.command, 'compass product-list --all --window 7d');
        assert.equal(byDefault.sites.most.compass, 1, `${label}: one request after another`);
        const asked = await runOverviewHttp(['--aweme', AWEME, '--compass-concurrency', '4'], big, { viaEnv });
        assert.equal(asked.code, 0, `${label}: ${asked.err}`);
        assert.equal(asked.json().sources.compass.concurrency, 4);
        assert.ok(asked.sites.most.compass > 1 && asked.sites.most.compass <= 4, `${label}: asked for 4, it gets them (${asked.sites.most.compass})`);
        assert.equal(asked.json().join.products, byDefault.json().join.products, 'the same read');
    }
    // the page transport keeps the 4 that were measured on it
    const page = await runHeld(['--aweme', AWEME], { fxg: range(1, 5), compass: range(1, 95), qianchuan: range(1, 5) });
    assert.equal(page.json().sources.compass.concurrency, 4);
    assert.equal(page.p.inFlight.most.compass, 4);
});

test('a wall stops every transport: each is told to send no more (HttpTransport.halt) when the run is first stopped — not before, and once', async () => {
    const quiet = await runOnce(['--aweme', AWEME], SPEC);
    assert.equal(quiet.code, 0, quiet.err);
    assert.deepEqual(quiet.p.halts, [], 'a run that is not stopped halts nothing');
    const spec = { fxg: range(1, 350), compass: range(1, 45), qianchuan: range(1, 160), respond: WALL('compass', 2) };
    const r = await runHeld(['--aweme', AWEME], spec);
    assert.equal(r.code, 76, r.err);
    // (the 罗盘 list's own reader also tells the transport it reads on that one of its pages failed: that is the reader's halt, not the run's)
    const runStops = (p) => p.halts.filter((h) => /the run was stopped when/.test(h.reason));
    assert.deepEqual(runStops(r.p).map((h) => h.site).sort(), ['compass', 'fxg', 'qianchuan'], 'every transport of the run, once');
    for (const h of runStops(r.p)) assert.match(h.reason, /the run was stopped when compass answered with a verification or rate-limit wall/);
    assert.deepEqual(r.p.halts.filter((h) => h.reason === 'a page of this read failed').map((h) => h.site), ['compass'], 'and the reader of the list that failed told its own transport');
    // a second wall or a login after the first changes nothing: they are told once
    const both = await runHeld(['--aweme', AWEME], { ...spec, respond: (info) => (info.site === 'compass' && info.path !== IDENTITY_PATH.compass ? { status: 429, body: '' } : info.site === 'fxg' && info.path === PATHS.fxgList ? { body: { code: 10008, msg: '登录信息已失效，请重新登录~' } } : undefined) });
    assert.equal(both.code, 76, both.err);
    assert.equal(runStops(both.p).length, 3);
});

test('over HTTP a wall on one site stops the other sites at once: what waited for its turn in their pacing queues is not sent, and a request that never left is not counted', async () => {
    const spec = { fxg: range(1, 1000), compass: range(1, 95), qianchuan: range(1, 1000) };
    // an interval that is long against the stand-in's delay and a timer's jitter: the wall (page 2 of 罗盘, sent at the interval) is answered a few ms later, long before the next turn of any queue
    const sites = httpSites(spec, { delayMs: 3, respond: (e) => (e.site === 'compass' && e.path === PATHS.compassList && e.page === '2' ? new Response('', { status: 429 }) : undefined) });
    const r = await runOverviewHttp(['--aweme', AWEME, '--fxg-concurrency', '4', '--compass-concurrency', '4', '--qianchuan-concurrency', '4'], spec, { env: { DY_HTTP_MIN_INTERVAL_MS: '150' }, sites });
    assert.equal(r.code, 76, r.err);
    assert.equal(r.out, '');
    const wall = sites.log.find((e) => e.what === 'answer' && e.status === 429);
    assert.ok(wall, 'the wall was answered');
    assert.deepEqual(sites.log.filter((e) => e.what === 'start' && e.n > wall.n), [], 'after the wall was answered no request reached any site');
    assert.ok(sites.calls.filter((c) => c.site === 'fxg').length < 5, 'the pages 抖店 had queued behind its first were not sent');
    assert.ok(sites.calls.filter((c) => c.site === 'compass').length <= 3, 'nor were the pages 罗盘 had queued behind the wall');
    // what the terminal says each source asked for is what reached the platform
    for (const site of ['fxg', 'compass', 'qianchuan']) {
        const said = new RegExp(`^ {2}${site}\\s+.*, (\\d+) requests$`, 'm').exec(r.err);
        assert.ok(said, `${site} has its line`);
        assert.equal(Number(said[1]), sites.calls.filter((c) => c.site === site).length, `${site}: the requests told are the requests sent`);
    }
    assert.match(r.err, /^ {2}fxg {7}failed — NOT_SENT/m, 'a request the transport did not send says so');
});

test('the transports are listed in the order of the sources, whatever order they were made in', async () => {
    // the HTTP sessions are taken from Chrome now (--session-from chrome); the 抖店 one takes longest, so the transports are made last-first
    const cookies = (n) => Array.from({ length: n }, (_, i) => ({ name: `c${i}`, value: 'FAKE-SESSION-VALUE', domain: 'jinritemai.com', path: '/', hostOnly: false, secure: true, httpOnly: true, sameSite: null, expires: null }));
    const delays = { fxg: 4, compass: 2, qianchuan: 0 };
    const count = { fxg: 1, compass: 2, qianchuan: 3 };
    const readChromeSession = async (site) => {
        for (let i = 0; i < delays[site.id]; i += 1) await flush();
        return { tab: 'x', entry: { source: 'chrome-cdp', exportedAt: '2026-09-29T01:00:00.000Z', browser: null, userAgent: 'UA', context: { aavid: AAVID, gfversion: GFV }, cookies: cookies(count[site.id]) } };
    };
    const siteOf = (url) => (url.hostname.startsWith('fxg') ? 'fxg' : url.hostname.startsWith('compass') ? 'compass' : 'qianchuan');
    const fetch = fakeFetch(({ url }) => answerFor(siteOf(url), { url: url.href, method: 'GET' }, SPEC));
    const out = [];
    const err = [];
    const code = await main(['overview', 'products', '--transport', 'http', '--session-from', 'chrome', '--aweme', AWEME], {
        stdout: { write: (x) => out.push(x) }, stderr: { write: (x) => err.push(x) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9', DY_HTTP_MIN_INTERVAL_MS: '0' },
        fetch, httpUnsupported: {}, commands: COMMANDS, now: NOW, readChromeSession,
    });
    assert.equal(code, 0, err.join(''));
    assert.deepEqual(JSON.parse(out.join('')).transport.map((t) => t.session.cookies), [1, 2, 3], '抖店, 罗盘, 千川');
});

test('with the real page transport on all three sites (a stand-in for the debugging connection): the same result, the requests counted and closed', async () => {
    const made = [];
    const makeReal = (spec) => (siteDef) => {
        const t = new PageTransport({ site: siteDef, endpoint: 'http://127.0.0.1:9', note() {} });
        t.asked = [];
        t.conn = {
            on: () => () => {},
            close() { t.closedConn = true; },
            async send(method, params) {
                if (method !== 'Runtime.evaluate') return {};
                const m = params.expression.match(/\)\((\{.*\})\)$/s);
                if (!m) return { result: { value: { aavid: AAVID, gfversion: GFV } } };
                const payload = JSON.parse(m[1]);
                t.asked.push(new URL(payload.url));
                const answer = spec.status?.(siteDef.id, new URL(payload.url)) ?? 200;
                return { result: { value: { sent: true, status: answer, text: answer === 200 ? JSON.stringify(answerFor(siteDef.id, { url: payload.url, method: payload.method }, spec)) : '', responseURL: payload.url, contentType: 'application/json' } } };
            },
        };
        made.push(t);
        return t;
    };
    const run_ = async (argv, spec) => {
        const out = [];
        const err = [];
        const code = await main(['overview', 'products', ...argv], {
            stdout: { write: (x) => out.push(x) }, stderr: { write: (x) => err.push(x) }, env: { DY_CDP_ENDPOINT: 'http://127.0.0.1:9' }, makeTransport: makeReal(spec), commands: COMMANDS, now: NOW,
        });
        return { code, out: out.join(''), err: err.join('') };
    };
    const ok = await run_(['--aweme', AWEME, '--print', '--expect-shop-id', SHOP], SPEC);
    assert.equal(ok.code, 0, ok.err);
    const res = JSON.parse(ok.out);
    assert.equal(res.rows.length, 45);
    assert.deepEqual(res.identity, { fxg: 'MATCH', compass: 'MATCH', qianchuan: 'MATCH' });
    assert.deepEqual(res.requests, { reads: 9, identity: 3 });
    assert.deepEqual(res.transport.map((x) => x.platformRequests), [2, 5, 5], 'the transports\' own counts: the identity request and the reads of each (罗盘: and its date configuration)');
    assert.deepEqual(made.map((t) => t.asked.length), [2, 5, 5]);
    assert.ok(made.every((t) => t.closedConn === true), 'every connection is closed');
    // the same read as with the stand-in transports
    const fake = await runOnce(['--aweme', AWEME, '--print', '--expect-shop-id', SHOP], SPEC);
    assert.deepEqual(res.rows, fake.json().rows);
    assert.deepEqual(res.join, fake.json().join);
    // a wall on the real transport stops the others the same way, and what was asked is what was answered
    made.length = 0;
    const wall = await run_(['--aweme', AWEME, '--print'], { ...SPEC, fxg: range(1, 350), status: (site, url) => (site === 'compass' && url.searchParams.get('page_no') === '2' ? 429 : 200) });
    assert.equal(wall.code, 76, wall.err);
    assert.equal(wall.out, '');
    assert.match(wall.err, /\[OVERVIEW_STOPPED\] the run stopped when compass answered with a verification or rate-limit wall/);
    assert.ok(made.every((t) => t.closedConn === true));
});

// ---------------------------------------------------------------------------------------------------------------------
// Nothing leaks, the help says what it must

test('no account, 抖音号, shop, user or session value reaches the terminal — through a whole run with every expectation, a failure and a wall', async () => {
    const dir = scratch();
    const file = path.join(dir, 'r.json');
    try {
        const runs = [
            await runOnce(['--aweme', AWEME, '--aavid', AAVID, '--expect-shop-id', SHOP, '--expect-user-id', USER, '--print'], SPEC),
            await runOnce(['--aweme', AWEME, '--aavid', AAVID, '--expect-shop-id', SHOP, '--out', file], { ...SPEC, respond: (info) => (info.site === 'compass' && info.page === '2' ? { body: { st: 1, msg: '测试错误' } } : undefined) }),
            await runOnce(['--aweme', AWEME, '--aavid', AAVID, '--expect-shop-id', SHOP, '--print'], { ...SPEC, respond: WALL('compass', 2) }),
            await runOnce(['--aweme', AWEME, '--aavid', AAVID, '--expect-shop-id', SHOP], { ...SPEC, shop: { default: SHOP, fxg: OTHER_SHOP } }),
            await runOnce(['--aweme', AWEME, '--aavid', AAVID, '--expect-shop-id', SHOP, '--expect-aavid', AAVID], { ...SPEC, connect: { fxg: () => { throw noTab('fxg'); } } }),
        ];
        for (const r of runs) {
            const shown = r.out + r.err;
            for (const secret of [AWEME, AAVID, SHOP, OTHER_SHOP, USER, SHOP_NAME]) assert.ok(!shown.includes(secret), `a value reached the terminal: ${secret.slice(0, 4)}…`);
        }
        const saved = fs.readFileSync(file, 'utf8');
        for (const secret of [AWEME, AAVID, SHOP, USER, SHOP_NAME]) assert.ok(!saved.includes(secret), 'and not the file either');
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('--help says what it reads, that it selects nothing, that the plan list cannot tell which product is held, the requests and the measured times — and states no shop figure', async () => {
    const out = [];
    const code = await main(['overview', 'products', '--help'], { stdout: { write: (s) => out.push(s) }, stderr: { write() {} }, env: {}, commands: COMMANDS });
    assert.equal(code, 0);
    const text = out.join('');
    assert.equal(text, products.help);
    assert.match(text.split('\n')[0], /^dy overview products — .*\(read only\)$/);
    const flat = text.replace(/\s+/g, ' ');
    for (const needle of [
        '`fxg products-tab --tab all`', '`compass product-list --all`', '`qianchuan plan-product-candidates --include-delivered`',
        'It selects nothing: no filter, no ranking, no recommendation, and no product is dropped',
        'Which 千川 plan holds a product is the PICKER\'s word', 'not a plan list\'s', 'than `qianchuan uni-campaigns` lists',
        '4 in flight 9.4 s, 8 in flight 6.4 s, against about 39 s one after another',
        'so that list cannot tell which product is held', 'one identity GET per site before any list is read', 'fxg ⌈total / 100⌉, at least one', 'compass 1 for the page\'s date configuration, then ⌈total / 10⌉, at least one', '⌈total / 50⌉ pages',
        'the 7 / 1 / 30 days ending the last day the platform has data for — usually yesterday, in the early hours the day before', 'window.latestDate and window.endsYesterday',
        'null in that source\'s place (never 0)', 'has no key in the rows at all', 'a full outer join', 'as TEXT',
        '--expect-shop-id', '--transport http', '(76)', 'exit 79',
    ]) assert.ok(flat.includes(needle), `the help says: ${needle}`);
    // what was measured and what was not, option by option
    assert.match(flat, /--fxg-concurrency <n> [^-]*\(default 1: one after another\)\. NOT measured on this endpoint/);
    assert.match(flat, /--qianchuan-concurrency <n> [^-]*\(default 1: one after another\)\. NOT measured on this endpoint/);
    assert.match(flat, /--compass-concurrency <n> [^-]*\(default 4 on the page transport, 1 over --transport http\)\. Measured 2026-10-09/);
    assert.match(flat, /over HTTP it was not measured, so there the default is one after another/);
    // the failure rule of a list, the same as the single commands'
    assert.match(flat, /a request that fails stops new requests from starting \(over HTTP the ones still waiting for their turn in the transport's pause between requests are not sent either\), the ones in flight are waited for, and the error is the most urgent of the pages that failed \(a wall, then a login that is gone, then the rest\) and, of equal urgency, the lowest page's/);
    // what the numbers of the join mean, and what the rows do not say
    for (const needle of [
        'are over the sources actually joined, which join.sources lists: with 罗盘 failed, inAll means in 抖店 and in 千川',
        'In a source that is incomplete null says "not among the rows that were read": only the header (status, incomplete) says the source is not whole, the rows carry no marker',
        'keeps that source\'s first row; the id is listed in join.duplicateIds and the source is incomplete (no product is dropped; the later row of the id is)',
        'Nothing checks that the three logins are one shop unless --expect-shop-id is given',
        'a longer list is reported incomplete (reason page-cap for the 抖店 list and the picker, ceiling for the 罗盘 list), never cut silently',
        'The 抖店 list answered its page size 100 on the 全部 tab, the tab this command reads (with `fxg products-tab --tab all`: sections 36 and 41)',
        'a wall rather than a login that is gone, whichever site and page met each',
        'A source that crashes (an internal error, not the platform\'s) ends the run as INTERNAL with its stack on stderr, unless a wall or a login that is gone was met',
    ]) assert.ok(flat.includes(needle), `the help says: ${needle}`);
    // the live status, as docs/VALIDATION.md section 41 records it: run for real on the page transport (the three sources, and the two without --aweme), never over HTTP; no longer "not run on a platform"
    assert.ok(flat.includes('Times measured on the platform (read only, page transport; docs/VALIDATION.md section 41, 2026-10-09)'));
    assert.ok(flat.includes('and was read in 9.9 s, one page after another'));
    assert.ok(flat.includes('the picker answered its 50 and was read in 16.8 s, one page after another'));
    assert.ok(flat.includes('The three read at the same time took as long as the slowest part (the picker) and 0.56 s of preparing; without --aweme (two sources) the whole run took 7.9 s.'));
    assert.ok(flat.includes('This command was run on the platform over the page transport only (section 41); over HTTP it has not been run.'));
    assert.ok(!/has not been run on (a|the) platform/.test(flat), 'section 41 ran it');
    assert.ok(!flat.includes('the tab was not recorded'), 'section 41 records the tab');
    // no count of the shop's products, whatever the number: the only runs of three digits or more are the page sizes and caps this command works with, a year and a file mode
    const allowed = new Set([FXG_PAGE_SIZE, QIANCHUAN_PAGE_SIZE, COMPASS_PAGE_SIZE, FXG_MAX_PAGES, QIANCHUAN_MAX_PAGES, COMPASS_MAX_PAGES].map(String).concat(['2026', '0600']));
    const long = [...new Set(text.match(/\d{3,}/g))];
    assert.deepEqual(long.filter((n) => !allowed.has(n)), [], 'a long number in the help that is no page size, cap, year or file mode could be a count of the shop\'s products');
    assert.match(text, /mode 0600/);
    // the options it lists are the options it takes
    for (const o of Object.keys(products.options)) if (!['help', 'no-open', 'transport', 'session-file', 'session-from', 'expect-shop-id', 'expect-user-id', 'expect-aavid'].includes(o)) assert.ok(text.includes(`--${o}`), `--${o} is in the help`);
});

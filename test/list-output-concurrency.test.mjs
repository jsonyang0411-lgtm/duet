// `--format ndjson` together with pages read a few at a time (src/paging.mjs readConcurrently + src/list-output.mjs), through the real dispatch (src/cli.mjs main), on the three commands that
// offer --concurrency and also the list output: `compass product-list --all` (4 pages in flight by default), `qianchuan plan-product-candidates --concurrency 2` and
// `fxg products-tab --concurrency 2`. The platform is a stand-in whose list pages the test releases by hand (paging-helpers.mjs gateRequests); stdout is a stand-in too, which the test can make
// slow or make go away. Every id, name and figure is made up. What has to hold, for each command:
//   - the row lines are written in PAGE order, whatever order the pages answer in, and are the rows of the JSON result (the summary is the JSON result without them);
//   - a reader of stdout that is slow holds the pool back: while the lines of a page are on their way, no page is asked for;
//   - a reader that has gone (`| head`) ends the read at the page whose lines it refused, and no page is asked for after that (the ones in flight are waited for);
//   - Ctrl-C closes the lines with the INTERRUPTED summary (130), nothing is written after it, and no page is asked for after the signal;
//   - a wall on a page ends the lines with a summary that says so (76), the pages below it are written, and nothing is asked for after the wall.

import { test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { main } from '../src/cli.mjs';
import { DyError } from '../src/errors.mjs';
import { NOW, answer as compassAnswer, pageOfList as compassPageOf, pid as compassId, platform as compassPlatform, slice as compassSlice } from './compass-product-list-fixtures.mjs';
import { fakeTransport } from './fxg-promo-helpers.mjs';
import { drive, flush, gateRequests } from './paging-helpers.mjs';

// A test that waits for an answer nobody will give (a reader that misbehaves) fails after 60 s instead of hanging the run.
const test = (name, fn) => nodeTest(name, { timeout: 60000 }, fn);
const newest = (pending) => pending.at(-1);
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

// ---- the three stand-in platforms ----------------------------------------------------------------------------------------------------------------

const TAB_PATH = '/product/tproduct/list';
const tabId = (n) => `30000000000000${String(1000 + n)}`;
const tabRow = (n) => ({
    product_id: tabId(n), name: `测试商品${n}`, status: 0, check_status: 3, price_lower: 990, price_higher: 1990, discount_price: 990, market_price: 2990,
    stock_num: 5, sell_num: 2, sell_num_30d: 1, category_name: '测试类目', create_time: '2030-01-01 00:00:00', update_time: '2030-01-02 00:00:00',
});

const CAND = '/ad/api/creation/v1/product/list-products';
const AWEME = '9200000000000011';
const candId = (n) => String(3000000000000000000n + BigInt(n));
const candRow = (n) => ({
    productInfo: {
        id: candId(n), productId: candId(n), name: `测试商品${n}`, priceLower: 1000 + n * 7, sellNum: 50 + n, purchasableStockNum: 900 + n, auditTime: String(1780000000 + n * 3600),
        categoryDetail: { firstCname: '一级测试', secondCname: '二级测试', thirdCname: `三级测试${n}`, fourthCname: '' },
        ecpProductTagText: [{ label: `测试标签${n}`, desc: '' }],
        isInUniPromShop: false, isCreateRoi2Limit: false, hasRelatedStarTask: false, shopName: '测试店铺甲乙丙',
    },
});
const ok = (data) => ({ status_code: 0, message: 'success', data });
function pickerPlatform(total) {
    const box = { made: 0, closed: 0 };
    return {
        box,
        make: () => {
            box.made += 1;
            return {
                async request(req) {
                    const p = new URL(req.url).pathname;
                    const q = Object.fromEntries(new URL(req.url).searchParams);
                    let out;
                    if (p === '/ad/api/v1/account/user/info') out = ok({ accountInfo: { advId: '5550001', ecpAccountType: 1 }, shopInfo: { shopId: '7770001' } });
                    else if (p === '/ad/api/v1/account/user/get-whitelist') out = ok({ inStarWhiteList: false, inStarOrAllianceWhiteList: false, dualCommissionCreationDeliveryLogic: false, hitProductNobidAllowList: false });
                    else if (p === '/ad/api/creation/v1/aweme/get-aweme-list-v2') {
                        out = ok({
                            bindAwemeUserInfos: [{
                                userId: AWEME, hasShopPermission: true, awemeUserInfo: { id: AWEME, name: '测试昵称', uniqueId: 'ceshi_unique', showId: 'ceshi_show', shortId: 'ceshi_short' },
                                authTypes: [2], highestAuthType: 5, authStatus: 2, multiAwemeUniPromAuthStatus: 1, startTime: '0', endTime: '1900000000', isAwemeC: false, isCancellationProgress: false,
                                allianceInfo: { isAllianceTalent: false, allowAllianceTalentAutoAuth: false },
                                productUniPromApplyInfo: { applyType: 0, canApply: false, canControl: false, hasApplied: false, hasAuthorized: true }, productUniPromInfo: { isAllowMall: false },
                            }],
                            pagination: { page: q.page, pageSize: q.pageSize, totalPage: '1', totalNum: '1' },
                        });
                    } else if (p === CAND) {
                        const page = Number(q.page);
                        const size = Number(q.pageSize);
                        const infos = [];
                        for (let n = (page - 1) * size + 1; n <= Math.min(page * size, total); n += 1) infos.push(candRow(n));
                        out = ok({
                            productListInfos: infos, pagination: { page: String(page), pageSize: String(size), totalPage: String(Math.ceil(total / size)), totalNum: String(total), cursor: '', hasMore: page * size < total },
                            productTagDescs: [], extra: {},
                        });
                    } else throw new Error(`unexpected request ${p}`);
                    return { sent: true, status: 200, text: JSON.stringify(out), responseURL: req.url, signing: {} };
                },
                async evaluate() { return { aavid: '5550001', gfversion: '9.9.9.1' }; },
                close() { box.closed += 1; },
            };
        },
    };
}

/**
 * The three commands. `build(total)` makes a stand-in platform of `total` products: { make, pageOf, closed() } — `pageOf(req)` is the list page a request asks for (null: any other request),
 * `closed()` says that every transport that was made was closed again. `argv` is the command with the arguments of the platform's side; `pool` what a run adds to ask for the pool it is about (the
 * compass list reads four pages at a time by itself, with --all). `first` is the number of the first page (the fxg list counts from 0), `most` the pages the command keeps in flight,
 * `ids(from, to)` the ids of products from..to (1-based).
 */
const SUBJECTS = [
    {
        id: 'compass product-list --all (4 in flight by default)', argv: ['compass', 'product-list', '--all'], pool: [], first: 1, most: 4, ids: (from, to) => range(from, to).map(compassId),
        build: (total) => { const p = compassPlatform({ total }); return { make: p.make, pageOf: compassPageOf, closed: () => p.box.closed === p.box.made }; },
    },
    {
        id: 'qianchuan plan-product-candidates --concurrency 2', argv: ['qianchuan', 'plan-product-candidates', '--aweme', AWEME, '--page-size', '10'], pool: ['--concurrency', '2'], first: 1, most: 2,
        ids: (from, to) => range(from, to).map(candId),
        build: (total) => {
            const p = pickerPlatform(total);
            return { make: p.make, pageOf: (req) => (new URL(req.url).pathname === CAND ? Number(new URL(req.url).searchParams.get('page')) : null), closed: () => p.box.closed === p.box.made };
        },
    },
    {
        id: 'fxg products-tab --concurrency 2', argv: ['fxg', 'products-tab', '--tab', 'all', '--page-size', '10'], pool: ['--concurrency', '2'], first: 0, most: 2, ids: (from, to) => range(from, to).map(tabId),
        build: (total) => {
            const f = fakeTransport((req) => {
                const q = Object.fromEntries(new URL(req.url).searchParams);
                const page = Number(q.page);
                const size = Number(q.pageSize);
                const list = [];
                for (let n = page * size + 1; n <= Math.min((page + 1) * size, total); n += 1) list.push(tabRow(n));
                return { st: 0, code: 0, msg: 'success', data: list, total, page, size };
            });
            return { make: f.make, pageOf: (req) => (new URL(req.url).pathname === TAB_PATH ? Number(new URL(req.url).searchParams.get('page')) : null), closed: () => f.closed === f.made };
        },
    },
];
const TOTAL = 95; // ten pages of 10 (the last one holds 5)

// ---- running a command with a stdout the test controls ---------------------------------------------------------------------------------------

const linesOf = (text) => text.split('\n').filter(Boolean).map((l) => JSON.parse(l));

/**
 * A stand-in for stdout, which calls the callbacks of the writes IN THE ORDER OF THE WRITES, as a Writable does (a later write cannot have left while an earlier one is still on its way).
 * `behave(nth)` decides what happens to the nth write: 'now' lets it leave a moment later (as a pipe does), 'hold' keeps it until the test lets it go (`release()` lets the oldest held write
 * leave, `release(error)` makes the pipe refuse it), an Error is what the pipe says about it. `startedAt` of a write is the number of list requests the command had made when it was written,
 * so that a test can say that no request was made while the write was on its way.
 */
function stdoutOf(gate, behave) {
    const writes = [];
    const queue = []; // the writes whose callback has not been called yet, in order
    const drain = () => {
        while (queue.length > 0 && queue[0].ready) {
            const w = queue.shift();
            w.left = true;
            w.callback(w.error);
        }
    };
    return {
        writes,
        get held() { return queue.filter((w) => w.held && !w.ready); },
        stdout: {
            write: (text, callback) => {
                const w = { text, callback, startedAt: gate.started.length, left: false, ready: false, held: false, error: null };
                writes.push(w);
                queue.push(w);
                const how = behave(writes.length);
                if (how === 'hold') w.held = true;
                else {
                    w.error = how instanceof Error ? how : null;
                    setImmediate(() => { w.ready = true; drain(); });
                }
                return true;
            },
        },
        release(error = null) {
            const w = queue.find((x) => x.held && !x.ready);
            w.error = error;
            w.ready = true;
            drain();
            return w;
        },
        text: () => writes.map((w) => w.text).join(''),
    };
}

/**
 * One run of the command (`args` after its own arguments) through the real dispatch, against a stand-in whose list pages are held by a gate. Resolves, once the command has ended and every
 * transport is closed, to { code, err, text, lines, rows, summary }.
 */
function startRun(subject, args, { total = TOTAL, behave = () => 'now', extra = {}, platform = subject.build(total) } = {}) {
    const gated = gateRequests(platform.make, platform.pageOf);
    const out = stdoutOf(gated.gate, behave);
    const err = [];
    const running = main([...subject.argv, ...subject.pool, ...args], { stdout: out.stdout, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: gated.make, now: NOW, ...extra }).then((code) => {
        assert.equal(platform.closed(), true, `every transport that was opened is closed again (${subject.id})`);
        const lines = linesOf(out.text());
        return { code, err: err.join(''), text: out.text(), lines, rows: lines.filter((l) => !('_summary' in l)), summary: lines.at(-1)?._summary };
    });
    return { gate: gated.gate, out, running };
}
/** The JSON result of the same command on the same stand-in, read one page after another: the reference. */
async function jsonReference(subject, args, total = TOTAL) {
    const platform = subject.build(total);
    const out = [];
    const code = await main([...subject.argv, ...args, '--concurrency', '1'], { stdout: { write: (s, cb) => { out.push(s); cb?.(null); return true; } }, stderr: { write: () => {} }, env: {}, makeTransport: platform.make, now: NOW });
    assert.equal(code, 0);
    return JSON.parse(out.join(''));
}
const wall = () => new DyError('RISK_CONTROL', 'a stand-in for the platform\'s wall', { exitCode: 76 });
const plain = () => new DyError('PLATFORM_ERROR', 'a stand-in for a platform error');
/** The registry of interrupt hooks `main` takes when it is given one (io.onInterrupt). */
function hookRegistry() {
    const entries = [];
    return { entries, onInterrupt: (fn) => { const entry = { fn, off: false }; entries.push(entry); return () => { entry.off = true; }; } };
}
/** Answer the pages that are pending, the newest first, and let the loop run. */
async function answerPending(gate) {
    for (const page of [...gate.pendingPages].reverse()) gate.answer(page, 'go');
    await flush();
}

for (const subject of SUBJECTS) {
    const { first, most } = subject;

    test(`${subject.id}: the row lines are written in page order whatever order the pages answer in, one write for each page, the summary last — the rows and the summary of the JSON result`, async () => {
        const reference = await jsonReference(subject, []);
        const run = startRun(subject, ['--format', 'ndjson']);
        await flush();
        assert.deepEqual(run.gate.started, [first], 'page 1 alone: its total says how many pages there are');
        const res = await drive(run.gate, run.running, { outcome: () => 'go', choose: newest, patience: 50 });
        assert.ok('value' in res, res.error?.stack);
        const r = res.value;
        assert.equal(r.code, 0, r.err);
        assert.equal(run.gate.most, most, 'the pool reached what the command allows, and never more');
        assert.deepEqual(run.gate.started, range(first, first + 9), 'ten pages, started in page order, none twice');
        assert.deepEqual(r.rows, reference.rows, 'the rows of the JSON result, in the same order');
        assert.deepEqual(r.rows.map((x) => x.productId), subject.ids(1, TOTAL));
        const { rows, ...rest } = reference;
        assert.deepEqual(r.lines.at(-1), { _summary: rest }, 'the summary is the JSON result without its rows');
        assert.deepEqual(run.out.writes.map((w) => linesOf(w.text).length), [10, 10, 10, 10, 10, 10, 10, 10, 10, 5, 1], 'a write for each page, in page order, and the summary');
        assert.equal(r.err, '');
    });

    test(`${subject.id}: the same with the pages answering oldest first, and with --fields: the columns asked for, in page order`, async () => {
        const run = startRun(subject, ['--format', 'ndjson', '--fields', 'productId']);
        const res = await drive(run.gate, run.running, { outcome: () => 'go', choose: (pending) => pending[0], patience: 50 });
        assert.equal(res.value.code, 0, res.value.err);
        assert.deepEqual(res.value.rows, subject.ids(1, TOTAL).map((productId) => ({ productId })));
        assert.deepEqual(res.value.summary.fields, ['productId']);
    });

    test(`${subject.id}: --limit 25 writes exactly the rows the JSON result returns and asks for no page past the ones the limit needs`, async () => {
        const reference = await jsonReference(subject, ['--limit', '25']);
        const run = startRun(subject, ['--limit', '25', '--format', 'ndjson']);
        const res = await drive(run.gate, run.running, { outcome: () => 'go', choose: newest, patience: 50 });
        assert.equal(res.value.code, 0, res.value.err);
        assert.deepEqual(res.value.rows, reference.rows);
        assert.equal(res.value.rows.length, 25);
        assert.deepEqual(run.gate.started, range(first, first + 2), 'three pages hold 25 rows: three pages asked for');
        const { rows, ...rest } = reference;
        assert.deepEqual(res.value.lines.at(-1), { _summary: rest });
    });

    // ---- a reader that is slow -------------------------------------------------------------------------------------------------------------

    test(`${subject.id}: a reader of stdout that is slow holds the read back — while the lines of a page are on their way no page is asked for, however many answers arrive — and it goes on as the reader reads`, async () => {
        const reference = await jsonReference(subject, []);
        const run = startRun(subject, ['--format', 'ndjson'], { behave: () => 'hold' });
        await flush();
        run.gate.answer(first, 'go');
        await flush();
        assert.equal(run.out.writes.length, 1, 'the lines of page 1 are with the reader');
        assert.deepEqual(run.gate.started, [first], 'and nothing else is asked for: not even the pages the pool could read ahead');
        let turns = 0;
        let ended = null;
        run.running.then((r) => { ended = r; });
        while (ended === null && turns < 500) {
            turns += 1;
            await answerPending(run.gate); // whatever is in flight may answer: the answers wait, nothing new is asked
            await flush();
            for (const w of run.out.held) assert.equal(run.gate.started.length, w.startedAt, `while the lines of a page were on their way, no page was asked for (${run.gate.started.join(',')})`);
            if (run.out.held.length > 0) run.out.release();
            await flush();
        }
        assert.ok(ended, 'the read ended');
        assert.equal(ended.code, 0, ended.err);
        assert.ok(run.gate.most <= most, `at most ${most} in flight (${run.gate.most})`);
        assert.deepEqual(ended.rows, reference.rows);
        assert.deepEqual(run.gate.started, range(first, first + 9));
        assert.ok(run.out.writes.every((w) => w.left), 'every write left');
    });

    // ---- a reader that has gone ------------------------------------------------------------------------------------------------------------

    test(`${subject.id}: a reader that has gone (| head) ends the read at the page whose lines it refused: OUTPUT_CLOSED (exit 1), no summary, and no page is asked for after it — the ones in flight were`, async () => {
        const gone = Object.assign(new Error('write EPIPE'), { code: 'EPIPE' });
        const run = startRun(subject, ['--format', 'ndjson'], { behave: (nth) => (nth === 2 ? 'hold' : 'now') });
        await flush();
        run.gate.answer(first, 'go'); // the lines of page 1 are taken
        await flush();
        await flush();
        const inFlight = [...run.gate.started];
        assert.deepEqual(inFlight, range(first, first + most), 'page 1, and the pool full behind it');
        run.gate.answer(first + 1, 'go'); // the lines of page 2 are written, and held: the reader will not take them
        await flush();
        assert.equal(run.out.held.length, 1, 'page 2\'s lines are with the pipe');
        for (const page of [...run.gate.pendingPages].reverse()) run.gate.answer(page, 'go'); // the rest of the pool has answered; the places are free and the window is open
        await flush();
        assert.deepEqual(run.gate.started, inFlight, 'nothing is asked for while the lines are with the pipe');
        run.out.release(gone); // the pipe says the reader has gone
        const res = await drive(run.gate, run.running, { outcome: () => 'go', patience: 50 });
        const r = res.value;
        assert.equal(r.code, 1);
        assert.match(r.err, /\[OUTPUT_CLOSED\] stdout was closed by its reader \(EPIPE\); the read stopped after 10 rows/);
        assert.deepEqual(run.gate.started, inFlight, 'no page was asked for after the refusal either, though places in the pool were free');
        assert.equal(run.out.writes.length, 2, 'the lines of the pages after the refused one, and the summary, were not even tried');
        assert.equal(r.rows.length, 20, 'the stand-in kept the lines of page 1 and the refused lines of page 2 (the message above counts the rows that left: page 1)');
        assert.equal(r.lines.some((l) => '_summary' in l), false, 'no summary: the reader is gone');
    });

    // ---- Ctrl-C -----------------------------------------------------------------------------------------------------------------------------

    test(`${subject.id}: a signal while the pool is full: the lines end with the INTERRUPTED summary (130), the pages that come in afterwards are not written, and no page is asked for after the signal`, async () => {
        const reg = hookRegistry();
        const run = startRun(subject, ['--format', 'ndjson', '--fields', 'productId'], { extra: { onInterrupt: reg.onInterrupt } });
        await flush();
        run.gate.answer(first, 'go');
        await flush();
        await flush();
        assert.deepEqual(run.gate.started, range(first, first + most), 'page 1 is out; the pool is full and its answers are held back');
        assert.equal(reg.entries.length, 1);
        await reg.entries[0].fn({ write: () => {} }); // the signal: bin/dy.mjs runs the hooks, then exits
        for (const page of [...run.gate.pendingPages].reverse()) run.gate.answer(page, 'go'); // the answers come in while the process waits to exit
        const res = await drive(run.gate, run.running, { outcome: () => 'go', choose: newest, patience: 50 });
        const r = res.value;
        assert.equal(r.code, 130);
        assert.match(r.err, /\[INTERRUPTED\]/);
        assert.equal(r.rows.length, 10, 'the ten rows of page 1 — not the rows of the pages that came in after the signal');
        assert.deepEqual(Object.keys(r.lines.at(-1)), ['_summary']);
        assert.deepEqual([r.summary.complete, r.summary.returned, r.summary.fields, r.summary.error.code, r.summary.error.exitCode], [false, 10, ['productId'], 'INTERRUPTED', 130]);
        assert.equal(r.lines.filter((l) => '_summary' in l).length, 1, 'one summary');
        assert.deepEqual(run.gate.started, range(first, first + most), 'no page was asked for after the signal');
        assert.equal(reg.entries[0].off, true, 'the hook is let go at the end');
    });

    test(`${subject.id}: a signal while the lines of a page are still on their way: the summary comes after them, the process waits for them to leave, and nothing else is written`, async () => {
        const reg = hookRegistry();
        const run = startRun(subject, ['--format', 'ndjson', '--fields', 'productId'], { behave: (nth) => (nth === 2 ? 'hold' : 'now'), extra: { onInterrupt: reg.onInterrupt } });
        await flush();
        run.gate.answer(first, 'go');
        await flush();
        await flush();
        await answerPending(run.gate); // the pool answers: page 2 is with the reader (held), the others wait their turn
        assert.equal(run.out.held.length, 1);
        let hookDone = false;
        const hook = reg.entries[0].fn({ write: () => {} }).then(() => { hookDone = true; });
        await flush();
        assert.equal(hookDone, false, 'the hook waits for the lines that have not left');
        run.out.release();
        await hook;
        const res = await drive(run.gate, run.running, { outcome: () => 'go', choose: newest, patience: 50 });
        const r = res.value;
        assert.equal(r.code, 130);
        const lines = r.lines;
        assert.deepEqual(Object.keys(lines.at(-1)), ['_summary'], 'the last line is the summary');
        assert.equal(lines.filter((l) => '_summary' in l).length, 1);
        assert.deepEqual(lines.slice(0, -1).map((l) => l.productId), subject.ids(1, lines.length - 1), 'whole rows, in page order, nothing after the summary');
        assert.equal(lines.at(-1)._summary.returned, lines.length - 1, 'and the summary counts the rows written');
        assert.equal(lines.at(-1)._summary.error.code, 'INTERRUPTED');
        assert.ok(lines.length - 1 >= 20, 'the lines of page 2 were already handed to the reader: they are there');
    });

    // ---- a wall ------------------------------------------------------------------------------------------------------------------------------

    test(`${subject.id}: a wall on page 3 while the pool is full: the rows of pages 1 and 2 are written, then a summary that says RISK_CONTROL (76), and nothing is asked for after the wall`, async () => {
        const run = startRun(subject, ['--format', 'ndjson']);
        await flush();
        run.gate.answer(first, 'go');
        await flush();
        await flush();
        const inFlight = [...run.gate.started];
        assert.deepEqual(inFlight, range(first, first + most));
        run.gate.fail(first + 2, wall());
        await flush();
        for (const page of [...run.gate.pendingPages].reverse()) run.gate.answer(page, 'go');
        const res = await drive(run.gate, run.running, { outcome: () => 'go', patience: 50 });
        const r = res.value;
        assert.equal(r.code, 76);
        assert.match(r.err, /\[RISK_CONTROL\]/);
        assert.deepEqual(r.rows.map((x) => x.productId), subject.ids(1, 20), 'the pages below the wall, in page order — not the pages above it, which had answered');
        assert.deepEqual([r.summary.complete, r.summary.returned, r.summary.error.code, r.summary.error.exitCode], [false, 20, 'RISK_CONTROL', 76]);
        assert.deepEqual(run.gate.started, inFlight, 'no page was asked for after the wall');
    });

    test(`${subject.id}: a plain error on page 2 and a wall on a page above it: the run ends with the wall (76) — the lines say so — and the rows of page 1 are there`, async () => {
        const run = startRun(subject, ['--format', 'ndjson']);
        await flush();
        run.gate.answer(first, 'go');
        await flush();
        await flush();
        run.gate.fail(first + 1, plain());
        run.gate.fail(first + most, wall());
        await flush();
        for (const page of [...run.gate.pendingPages].reverse()) run.gate.answer(page, 'go');
        const res = await drive(run.gate, run.running, { outcome: () => 'go', patience: 50 });
        const r = res.value;
        assert.equal(r.code, 76, 'a wall is not hidden behind a plain error on a lower page');
        assert.deepEqual([r.summary.error.code, r.summary.error.exitCode, r.summary.returned], ['RISK_CONTROL', 76, 10]);
        assert.deepEqual(r.rows.map((x) => x.productId), subject.ids(1, 10));
    });

    test(`${subject.id}: a plain error on page 3: the rows of pages 1 and 2 are written, then a summary with that error (exit 1), and the pages in flight are waited for`, async () => {
        const run = startRun(subject, ['--format', 'ndjson']);
        await flush();
        run.gate.answer(first, 'go');
        await flush();
        await flush();
        run.gate.fail(first + 2, plain());
        await flush();
        for (const page of [...run.gate.pendingPages].reverse()) run.gate.answer(page, 'go');
        const res = await drive(run.gate, run.running, { outcome: () => 'go', patience: 50 });
        const r = res.value;
        assert.equal(r.code, 1);
        assert.match(r.err, /\[PLATFORM_ERROR\]/);
        assert.deepEqual(r.rows.map((x) => x.productId), subject.ids(1, 20));
        assert.deepEqual([r.summary.complete, r.summary.returned, r.summary.error.code, r.summary.error.exitCode], [false, 20, 'PLATFORM_ERROR', 1]);
        assert.deepEqual(run.gate.started, range(first, first + most));
    });
}

// ---- pages that are dropped -----------------------------------------------------------------------------------------------------------------

test('compass product-list --all: an empty page 4 ends the read there — the pages asked for beyond it answered first and are not written — and the lines are the rows the JSON result returns', async () => {
    const [compass] = SUBJECTS;
    const list = (page, size) => (page === 4 ? compassAnswer([], 95, page, size) : compassAnswer(compassSlice((page - 1) * size + 1, page * size, 95), 95, page, size));
    const json = (() => {
        const p = compassPlatform({ list });
        const out = [];
        return main([...compass.argv, '--concurrency', '1'], { stdout: { write: (x, cb) => { out.push(x); cb?.(null); return true; } }, stderr: { write: () => {} }, env: {}, makeTransport: p.make, now: NOW }).then(() => JSON.parse(out.join('')));
    })();
    const p = compassPlatform({ list });
    const run = startRun(compass, ['--format', 'ndjson'], { platform: { make: p.make, pageOf: compassPageOf, closed: () => p.box.closed === p.box.made } });
    const res = await drive(run.gate, run.running, { outcome: () => 'go', choose: newest, patience: 50 });
    const r = res.value;
    const reference = await json;
    assert.equal(r.code, 0, r.err);
    assert.ok(run.gate.started.some((page) => page > 4), 'pages beyond the empty one were asked for (the pool reads ahead), or the test proves nothing');
    assert.deepEqual(r.rows, reference.rows);
    assert.equal(r.rows.length, 30, 'pages 1 to 3');
    assert.equal(r.summary.pages, 4);
    assert.equal(r.summary.returned, 30);
});

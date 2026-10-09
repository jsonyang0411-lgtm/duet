// Preloaded only by test/list-output-signal.test.mjs (node --import ./test/hermetic.mjs --import ./test/list-output-signal-preload.mjs bin/dy.mjs fxg slow-list --format ndjson …): one made-up
// list command on the REAL dispatcher and the REAL entry point (bin/dy.mjs: its signal handler, its stream error handler), so that what happens to the lines of a --format ndjson run when
// the process is stopped, or its reader goes away, is tested the way it happens. The "platform" is a function below: it sends nothing and reads nothing from anywhere. Not a test file
// (no ".test." in the name).
//
// A second command, `fxg slow-table`, does not read through the pager at all: one request, and all its rows are in its result — the way five of the real list commands work
// (fxg categories, category-search …) — so the lines are written in one piece after the command has finished.
//
// What it does is set by the environment: DY_TEST_PAGES pages of DY_TEST_SIZE rows each (default 8 × 20), every page answered after DY_TEST_DELAY ms (default 100), every row padded with
// DY_TEST_PAD characters (default 100), the page DY_TEST_FAIL_AT (and the ones after it) refused with an error. Each request is said on stderr (`[platform] request page N`), and — with
// DY_TEST_MARKS — so is every large write to stdout (`[stdout] write of N chars`), which tells the test when the lines of a page have been handed to the pipe.

import { SITE_COMMANDS } from '../src/cli.mjs';
import { DyError } from '../src/errors.mjs';
import { LIST_OPTIONS, listOptions, readList } from '../src/read.mjs';

const num = (name, fallback) => (process.env[name] === undefined ? fallback : Number(process.env[name]));
const PAGES = num('DY_TEST_PAGES', 8);
const SIZE = num('DY_TEST_SIZE', 20);
const DELAY = num('DY_TEST_DELAY', 100);
const PAD = num('DY_TEST_PAD', 100);
const FAIL_AT = process.env.DY_TEST_FAIL_AT === undefined ? null : Number(process.env.DY_TEST_FAIL_AT);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

if (process.env.DY_TEST_MARKS) {
    const write = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk, ...rest) => {
        if (typeof chunk === 'string' && chunk.length > 1000) process.stderr.write(`[stdout] write of ${chunk.length} chars\n`);
        return write(chunk, ...rest);
    };
}

SITE_COMMANDS.fxg['slow-list'] = {
    options: { ...LIST_OPTIONS, out: { type: 'string' } },
    help: 'dy fxg slow-list — test only\n',
    async run(opts) {
        const paging = listOptions(opts, { defaultPageSize: SIZE, maxPageSize: 1000 });
        const list = await readList({
            name: 'slow-list', ...paging, firstPage: 1,
            readPage: async (page, size) => {
                process.stderr.write(`[platform] request page ${page}\n`);
                await sleep(DELAY);
                if (FAIL_AT !== null && page >= FAIL_AT) throw new DyError('PLATFORM_ERROR', `the made-up platform refused page ${page}`);
                const rows = [];
                for (let n = (page - 1) * size + 1; n <= Math.min(page * size, PAGES * SIZE); n += 1) rows.push({ id: String(1e15 + n), n, name: `测试${n}`, blob: 'x'.repeat(PAD) });
                return { list: rows, total: PAGES * SIZE };
            },
            rowKey: (row) => row.id,
        });
        return { result: { site: 'fxg', command: 'slow-list', ...list } };
    },
};

SITE_COMMANDS.fxg['slow-table'] = {
    options: { ...LIST_OPTIONS, out: { type: 'string' } },
    help: 'dy fxg slow-table — test only\n',
    async run() {
        process.stderr.write('[platform] request table\n');
        await sleep(DELAY);
        const rows = [];
        for (let n = 1; n <= PAGES * SIZE; n += 1) rows.push({ id: String(1e15 + n), n, name: `测试${n}`, blob: 'x'.repeat(PAD) });
        return { result: { site: 'fxg', command: 'slow-table', total: rows.length, returned: rows.length, complete: true, rows } };
    },
};

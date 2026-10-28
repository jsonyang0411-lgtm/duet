import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../src/cli.mjs';
import { SCENARIOS, record } from './list-output-baseline-scenarios.mjs';

// Without --fields and --format nothing changes: the exit code, stdout, stderr and every request of thirteen runs of four list commands (compass product-list, fxg products-tab,
// qianchuan plan-product-candidates and uni-campaigns — pages, limits, --raw, an error, a usage error, --out) are the ones the tree produced before the two options.
// The fixture holds their SHA-256 digests, recorded with the same scenarios (test/list-output-baseline-scenarios.mjs says how to record them again): eleven of them on main 5dcba61, the commit
// before the two options; the stdout of the two uni-campaigns runs was re-recorded on 2026-10-09, when the branch was merged, on e428e81 (main with qc-overall-scene merged in, still without the two
// options), because main itself had changed that output since 5dcba61: qc-plan-stats added `stats` to every row and `statsWindow` to every listing, qc-overall-scene added `scenes` and `completeMeans`
// to the result, `scene` to every listing and `adlabScene` / `scene` to every row. The requests, the exit code, stderr and the --out file of those two runs did not change, and the tree with the two
// options gives, for all thirteen runs, the digests of e428e81 (checked on both trees before the fixture was changed).
//
// One digest was recorded again when read-fast was merged (2026-10-09): the requests of `product-list-error-page-2` (the digest and the count, 2 → 3). `compass product-list --all` reads four
// pages at a time on the page transport since then — page 1 alone, then pages 2 to 5 together — so on a list of three pages whose page 2 fails, page 3 has been asked for before the failure is
// known. Its exit code, stdout and stderr are the same (the error of the lowest failed page is the one reported), and the new digest of its requests is the one of `product-list-all` (pages 1, 2
// and 3, in that order). Nothing else moved: the other twelve runs give the digests recorded before, `--all` on a list that reads fine among them (the same requests in the same order, the same bytes).
//
// Five digests were recorded again when `compass product-list` began to read the page's date configuration first (2026-10-10, branch cp-product-list-window; the scenarios' stand-in platform
// answers that read with a configuration whose last day with data is the day before the fixed clock, so the window is the one it always was). `product-list-all`, `-limit-raw`, `-max-pages` and
// `-out-file` ask the platform ONE request more (the date configuration, before the list): their requests digest and their request count move (3 → 4, 1 → 2, 2 → 3, 1 → 2), and their result
// gained the three keys of the window block (latestDate, endsYesterday, from), so the stdout of the three that print and the --out file of the fourth move. `product-list-error-page-2` asks one
// request more as well (3 → 4) and its requests are again the ones of `product-list-all`; its exit code, stdout and stderr are the same. `product-list-usage-error` (nothing is asked, nothing
// printed) and the seven runs of the three other commands give the digests recorded before, byte for byte: checked on this tree with the new scenarios before the five were replaced.
//
// One digest was recorded again when the rows of `fxg products` / `products-tab` gained `img` and `pics` (2026-10-28, branch product-images, docs/VALIDATION.md section 76): the stdout of
// `products-tab-offline` (its stand-in rows carry no pictures, so every row now ends in `"img": null, "pics": null`). Its requests, exit code and stderr are the same, and the other twelve runs
// give the digests recorded before, byte for byte: checked on this tree before the one was replaced.

const fixture = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'list-output-baseline.fixture.json'), 'utf8'));
const EMPTY = crypto.createHash('sha256').update('').digest('hex');

test('the scenarios and the fixture are the same set, and the fixture is not empty: most runs print a result, every run but the usage error asks the platform', () => {
    assert.deepEqual(Object.keys(fixture), SCENARIOS.map((s) => s.id));
    assert.equal(SCENARIOS.length, 13);
    const printed = Object.values(fixture).filter((d) => d.stdout !== EMPTY);
    assert.ok(printed.length >= 9, `${printed.length} runs print a result`);
    assert.deepEqual(Object.entries(fixture).filter(([, d]) => d.requestCount === 0).map(([id]) => id), ['product-list-usage-error']);
    assert.deepEqual(Object.entries(fixture).filter(([, d]) => d.code !== 0).map(([id, d]) => [id, d.code]), [['product-list-error-page-2', 1], ['product-list-usage-error', 2]]);
    assert.notEqual(fixture['product-list-out-file'].file, null, 'the --out run wrote a file');
});

test('the default output of those runs is byte for byte the output of the commit before --fields and --format: exit code, stdout, stderr, requests, the --out file', async () => {
    const now = await record(main);
    assert.deepEqual(Object.keys(now), Object.keys(fixture));
    for (const id of Object.keys(fixture)) assert.deepEqual(now[id], fixture[id], id);
});

test('the digests can see a difference: the same run with --format ndjson, or with --fields, does not match', async () => {
    const [scenario] = SCENARIOS;
    for (const extra of [['--format', 'ndjson'], ['--fields', 'productId']]) {
        const changed = { ...scenario, argv: [...scenario.argv, ...extra] };
        const original = SCENARIOS[0];
        SCENARIOS[0] = changed;
        try {
            const now = await record(main);
            assert.notEqual(now[scenario.id].stdout, fixture[scenario.id].stdout, extra.join(' '));
            assert.equal(now[scenario.id].requests, fixture[scenario.id].requests, `${extra.join(' ')}: the requests are the same ones`);
        } finally { SCENARIOS[0] = original; }
    }
});

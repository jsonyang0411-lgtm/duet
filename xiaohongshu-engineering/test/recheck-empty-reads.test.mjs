// tools/recheck-empty-reads.mjs: the list of probes, the row counters (counts only, never values), the dates and the command line. No platform is asked here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROBES, days, fill, liveRankProbes, policiesOf } from '../tools/recheck-empty-reads.mjs';
import { parseArgs } from '../src/args.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const feature = JSON.parse(fs.readFileSync(path.join(ROOT, 'reference/feature-status.json'), 'utf8'));
const byLabel = (label) => PROBES.find((p) => p.label === label);

test('every probe asks a read command the repository has, with options that command takes', async () => {
    for (const p of [...PROBES, ...liveRankProbes(true)]) {
        const name = p.argv[0];
        assert.equal(feature.commands[name]?.kind, 'read', `${name} is a registered read command`);
        const mod = await import(pathToFileURL(path.join(ROOT, 'src/commands', `${name}.mjs`)).href);
        assert.doesNotThrow(() => parseArgs(fill(p.argv.slice(1), days(new Date('2026-10-15T08:00:00Z'))), { help: { type: 'boolean' }, ...mod.options }), p.label);
        assert.equal(p.argv.includes('--execute'), false, 'nothing here writes');
    }
    assert.equal(new Set([...PROBES, ...liveRankProbes(true)].map((p) => p.label)).size, PROBES.length + 18, 'every probe is a distinct question');
});

test('the dates are Beijing days, and the templates are filled', () => {
    assert.deepEqual(days(new Date('2026-10-14T17:00:00Z')), { today: '2026-10-15', yesterday: '2026-10-14' }, '01:00 in Beijing is already the next day');
    assert.deepEqual(days(new Date('2026-10-15T15:59:59Z')), { today: '2026-10-15', yesterday: '2026-10-14' });
    assert.deepEqual(fill(['--start', '2025-01-01', '--end', '{yesterday}', '{today}'], { today: 'T', yesterday: 'Y' }), ['--start', '2025-01-01', '--end', 'Y', 'T']);
});

test('the counters count rows or non-zero figures and nothing else; an answer without the field is zero', () => {
    const report = byLabel('ad-report simple · account · since 2025-01-01').rows;
    assert.equal(report({ rows: [], totals: { fee: 0 } }), 0);
    assert.equal(report({ rows: [{}, {}], totals: { fee: 0 } }), 2);
    assert.equal(report({ rows: [], totals: { fee: 1.5 } }), 1, 'a figure with no row is data too');
    assert.equal(report({}), 0);
    const overview = byLabel('ad-overview · since 2025-01-01').rows;
    assert.equal(overview({ cards: { all: { fee: { value: 0 } }, front: { fee: { value: 2 } }, increment: { fee: { value: null } } } }), 1);
    assert.equal(byLabel('shipping online-send list').rows({ orders: [{}, {}] }), 2);
    assert.equal(byLabel('disputes appeal (wait)').rows({ total: 3 }), 3);
    assert.equal(byLabel('pricing-risk (the three cards)').rows({ counts: [{ total: 0 }, { total: 2 }], lowPricingCount: 1 }), 3);
    assert.equal(byLabel('pricing-risk (the three cards)').rows({ counts: [], lowPricingCount: undefined }), 0);
    assert.equal(byLabel('mixed-coupons').rows({ total: 0, activities: [{}] }), 1);
    const rank = liveRankProbes(false)[0].rows;
    assert.equal(rank({ sections: [{ rows: [{}, {}] }, { items: [{}] }, {}] }), 3);
    assert.equal(policiesOf({ packages: [{ policy: null }, { policy: { status: 1 } }, {}, null] }), 1);
});

test('the matrix is one ranking by default and eighteen reads with --full', () => {
    assert.equal(liveRankProbes(false).length, 1);
    assert.equal(liveRankProbes(true).length, 18);
});

test('the command line: --list prints the questions and exits 0 without asking anyone; a bad --transport is a usage error', () => {
    const tool = path.join(ROOT, 'tools/recheck-empty-reads.mjs');
    const list = spawnSync(process.execPath, [tool, '--list'], { encoding: 'utf8', cwd: os.tmpdir() });
    assert.equal(list.status, 0, list.stderr);
    assert.match(list.stdout, /^ad-report simple · account · since 2025-01-01: xhs ad-report --report simple --source account --start 2025-01-01 --end \d{4}-\d{2}-\d{2} --transport http$/m);
    assert.match(list.stdout, /freight-insurance: xhs orders --all/);
    const bad = spawnSync(process.execPath, [tool, '--transport', 'carrier-pigeon'], { encoding: 'utf8', cwd: os.tmpdir() });
    assert.equal(bad.status, 2);
});

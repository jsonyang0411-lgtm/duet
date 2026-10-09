import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SITE_COMMANDS, main as dyMain } from '../src/cli.mjs';
import { HTTP_UNSUPPORTED } from '../src/transports.mjs';
import { DEPENDS, FIXED, HELD, NO_MAX_PAGES, VERIFIED, WRITE_REASON, buildPlan, main, pick, runPlan } from '../tools/live-sample.mjs';

// The live sampling tool: its plan is built from the registered commands, and running it is tested against a stand-in for
// bin/dy.mjs. Nothing here contacts anything (the stand-in only writes a result file and ledger lines).
// (the sampler plans the commands of the four platforms: `overview products` reads three of them at once, and each of its sources is a command the sampler already plans)
const named = () => Object.entries(SITE_COMMANDS).filter(([site]) => site !== 'session' && site !== 'overview').flatMap(([site, cmds]) => Object.keys(cmds).map((c) => `${site} ${c}`));
// a write command declares --execute: the sampler never plans one, whatever its arguments
const isWrite = (c) => Object.hasOwn(SITE_COMMANDS[c.split(' ')[0]][c.split(' ')[1]].options ?? {}, 'execute');

test('the plan covers every registered command exactly once per transport, minus what was sampled already and what is held back', () => {
    const plan = buildPlan(SITE_COMMANDS);
    const fresh = named().filter((c) => !VERIFIED.has(c) && !Object.hasOwn(HELD, c) && !isWrite(c));
    for (const c of fresh) {
        const [site, name] = c.split(' ');
        const pages = plan.steps.filter((s) => s.name === `${site}-${name}-page`);
        const https = plan.steps.filter((s) => s.name === `${site}-${name}-http`);
        assert.equal(pages.length, 1, `${c}: one page step`);
        assert.equal(https.length, Object.hasOwn(HTTP_UNSUPPORTED, c) ? 0 : 1, `${c}: one HTTP step, none for a command with no HTTP form`);
        assert.ok(!pages[0].argv.includes('--transport'), `${c}: the page step has no --transport`);
        if (https.length) assert.deepEqual(https[0].argv.slice(-2), ['--transport', 'http'], `${c}: the HTTP step is explicit`);
        assert.deepEqual(pages[0].argv.slice(0, 2), [site, name]);
        if (SITE_COMMANDS[site][name].options?.['max-pages'] && !NO_MAX_PAGES.has(c)) assert.ok(pages[0].argv.includes('--max-pages'), `${c}: one page of a paged listing`);
        if (NO_MAX_PAGES.has(c)) assert.ok(!pages[0].argv.includes('--max-pages'), `${c} refuses --max-pages`);
    }
    const commandSteps = plan.steps.filter((s) => !s.name.startsWith('seed-'));
    assert.equal(commandSteps.length, fresh.length * 2 - fresh.filter((c) => Object.hasOwn(HTTP_UNSUPPORTED, c)).length);
    assert.deepEqual(plan.held.map((h) => h.command).sort(), [...Object.keys(HELD), ...named().filter(isWrite)].sort());
    for (const c of named().filter(isWrite)) {
        assert.equal(plan.held.find((h) => h.command === c).reason, WRITE_REASON, `${c} is held as a write command`);
        assert.ok(!plan.steps.some((x) => x.argv.slice(0, 2).join(' ') === c), `${c} is a write command: never planned`);
    }
    for (const h of Object.keys(HELD)) assert.ok(!plan.steps.some((s) => s.argv.slice(0, 2).join(' ') === h), `${h} is held back, not planned`);
    assert.equal(plan.skipped.length, VERIFIED.size, 'the already sampled commands are listed as skipped');
    assert.deepEqual(plan.dropped, []);
    assert.ok(fresh.length >= 80, `the new commands were found (${fresh.length})`);
});

test('every table of the tool names a command that exists, and no step depends on something that comes later', () => {
    const all = new Set(named());
    for (const table of [VERIFIED, Object.keys(HELD), Object.keys(FIXED), Object.keys(DEPENDS), NO_MAX_PAGES]) for (const c of table) assert.ok(all.has(c), `${c} is a registered command`);
    const plan = buildPlan(SITE_COMMANDS);
    const seen = new Set();
    const names = plan.steps.map((s) => s.name);
    assert.equal(new Set(names).size, names.length, 'step names are unique');
    for (const s of plan.steps) {
        if (s.needs) assert.ok(seen.has(s.needs), `${s.name}: ${s.needs} comes first`);
        for (const ref of Object.values(s.use ?? {})) assert.ok(seen.has(ref.slice(0, ref.indexOf(':'))), `${s.name}: ${ref} comes first`);
        seen.add(s.name);
        assert.ok(s.maxRequests > 0);
    }
    // arguments of the commands that need some are taken from earlier results, never written into the plan
    const peer = plan.steps.find((s) => s.name === 'fxg-chance-peer-goods-page');
    assert.deepEqual(Object.keys(peer.use).sort(), ['--first-cid', '--industry-id', '--second-cid', '--shop-id']);
    assert.deepEqual(peer.argv, ['fxg', 'chance-peer-goods']);
});

test('the options narrow the plan: one site, one command prefix, one transport; --transport http alone drops what needs a page step', () => {
    const one = buildPlan(SITE_COMMANDS, { site: 'buyin' });
    assert.ok(one.steps.every((s) => s.name.startsWith('buyin-') || s.name.startsWith('seed-buyin-')), 'a seed read of a buyin command is a buyin step');
    // compass trend has no HTTP form (the platform refused it without the page's signature): a page step only; compass search-trend has both
    const only = buildPlan(SITE_COMMANDS, { site: 'compass', only: 'trend' });
    assert.deepEqual(only.steps.map((s) => s.name), ['compass-trend-page']);
    assert.deepEqual(buildPlan(SITE_COMMANDS, { site: 'compass', only: 'search-trend' }).steps.map((s) => s.name), ['compass-search-trend-page', 'compass-search-trend-http']);
    const pageOnly = buildPlan(SITE_COMMANDS, { site: 'fxg', transport: 'page' });
    assert.ok(pageOnly.steps.every((s) => s.transport === 'page'));
    const httpOnly = buildPlan(SITE_COMMANDS, { site: 'fxg', transport: 'http' });
    assert.ok(httpOnly.dropped.includes('fxg-chance-rank-http'), 'no cards step to take the category from');
    assert.ok(!httpOnly.steps.some((s) => s.name === 'fxg-chance-rank-http'));
    const withVerified = buildPlan(SITE_COMMANDS, { site: 'fxg', includeVerified: true });
    assert.ok(withVerified.steps.some((s) => s.name === 'fxg-products-page'));
});

test('pick: dotted names, indexes and [key=value] filters; anything missing is undefined', () => {
    const obj = { rows: [{ type: 0, category: { firstCid: 'a' } }, { type: 4, category: { firstCid: 'b', secondCid: 'c' }, skus: [{ skuId: 's1' }] }] };
    assert.equal(pick(obj, 'rows[type=4].category.firstCid'), 'b');
    assert.equal(pick(obj, 'rows[1].skus[0].skuId'), 's1');
    assert.equal(pick(obj, 'rows[type=9].category.firstCid'), undefined);
    assert.equal(pick(obj, 'nope.deeper'), undefined);
});

// a stand-in for bin/dy.mjs: --fake-requests N writes N ledger lines, --fake-exit C exits with C, --out writes { argv, env, rows }
const STAND_IN = `import fs from 'node:fs';
const a = process.argv.slice(2);
const val = (n, d) => (a.includes('--' + n) ? a[a.indexOf('--' + n) + 1] : d);
for (let i = 0; i < Number(val('fake-requests', 0)); i += 1) fs.appendFileSync(process.env.DY_REQUEST_LOG, JSON.stringify({ transport: 'fake', status: 200 }) + '\\n');
const rows = a.includes('--fake-rows') ? [{ type: 4, category: { firstCid: '1000000001' }, peerShopId: 1000000003 }] : [];
fs.writeFileSync(val('out'), JSON.stringify({ argv: a, cdp: process.env.DY_CDP_ENDPOINT ?? null, rows }));
process.exit(Number(val('fake-exit', 0)));
`;
function setup() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-live-sample-'));
    const cli = path.join(dir, 'fake-dy.mjs');
    fs.writeFileSync(cli, STAND_IN);
    return { dir, cli, out: path.join(dir, 'out') };
}
const read = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), 'utf8'));

test('runPlan: serial, a pause between steps, arguments taken from an earlier result, a step skipped when what it needs failed, HTTP steps told to need no browser', async () => {
    const { dir, cli, out } = setup();
    const pauses = [];
    const plan = { steps: [
        { name: 'cards-page', argv: ['x', 'cards', '--fake-rows', '--fake-requests', '1'], transport: 'page', maxRequests: 2 },
        { name: 'rank-page', argv: ['x', 'rank', '--fake-requests', '1'], transport: 'page', maxRequests: 2, needs: 'cards-page', use: { '--first-cid': 'cards-page:rows[type=4].category.firstCid', '--shop': 'cards-page:rows[type=4].peerShopId' } },
        { name: 'rank-http', argv: ['x', 'rank', '--fake-requests', '1', '--transport', 'http'], transport: 'http', maxRequests: 3, needs: 'cards-page', use: { '--first-cid': 'cards-page:rows[type=4].category.firstCid' } },
        { name: 'bad-page', argv: ['x', 'bad', '--fake-exit', '1'], transport: 'page', maxRequests: 2 },
        { name: 'after-bad', argv: ['x', 'after', '--fake-requests', '1'], transport: 'page', maxRequests: 2, needs: 'bad-page' },
        { name: 'no-value', argv: ['x', 'nv'], transport: 'page', maxRequests: 2, use: { '--nope': 'cards-page:rows[type=9].x' } },
    ] };
    const r = await runPlan(plan, { outDir: out, pauseMs: 7, cli, sleep: async (ms) => { pauses.push(ms); }, env: { ...process.env, DY_CDP_ENDPOINT: 'http://127.0.0.1:1' } });
    assert.equal(r.exitCode, 0);
    assert.equal(r.stoppedAt, null);
    assert.deepEqual(r.rows.map((x) => x.step), ['cards-page', 'rank-page', 'rank-http', 'bad-page', 'after-bad', 'no-value']);
    assert.deepEqual(read(out, 'rank-page').argv.slice(0, 7), ['x', 'rank', '--fake-requests', '1', '--first-cid', '1000000001', '--shop']);
    assert.equal(read(out, 'rank-page').cdp, 'http://127.0.0.1:1', 'a page step keeps the endpoint it was given');
    assert.equal(read(out, 'rank-http').cdp, 'http://127.0.0.1:9', 'an HTTP step is pointed at a closed port');
    assert.equal(r.rows[3].exit, 1);
    assert.match(r.rows[4].skipped, /needs bad-page/);
    assert.match(r.rows[5].skipped, /no value for --nope/);
    assert.equal(r.total, 3, 'requests counted from the ledger');
    assert.equal(pauses.length, 4, 'a pause after each step that ran');
    assert.ok(pauses.every((ms) => ms === 7));
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'summary.json'), 'utf8')).total, 3);
});

test('runPlan stops for good at a wall (76), a login problem (77), a wrong identity (79) and a step that sent more requests than its budget', async () => {
    for (const code of [76, 77, 79]) {
        const { cli, out } = setup();
        const plan = { steps: [
            { name: 'a', argv: ['x', 'a', '--fake-requests', '1'], transport: 'page', maxRequests: 2 },
            { name: 'b', argv: ['x', 'b', '--fake-exit', String(code)], transport: 'page', maxRequests: 2 },
            { name: 'c', argv: ['x', 'c', '--fake-requests', '1'], transport: 'page', maxRequests: 2 },
        ] };
        const r = await runPlan(plan, { outDir: out, pauseMs: 0, cli, sleep: async () => {} });
        assert.equal(r.exitCode, code);
        assert.equal(r.stoppedAt, 'b');
        assert.deepEqual(r.rows.map((x) => x.step), ['a', 'b'], `nothing runs after ${code}`);
    }
    const { cli, out } = setup();
    const many = await runPlan({ steps: [
        { name: 'a', argv: ['x', 'a', '--fake-requests', '5'], transport: 'http', maxRequests: 2 },
        { name: 'b', argv: ['x', 'b'], transport: 'page', maxRequests: 2 },
    ] }, { outDir: out, pauseMs: 0, cli, sleep: async () => {} });
    assert.equal(many.exitCode, 1);
    assert.equal(many.stoppedAt, 'a');
    assert.equal(many.rows.length, 1);
});

test('main: without --go it prints the plan and contacts nothing; bad options are usage errors', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-live-sample-main-'));
    const run = async (argv) => {
        const out = []; const err = [];
        const code = await main(argv, { stdout: { write: (s) => out.push(s) }, stderr: { write: (s) => err.push(s) }, env: {} });
        return { code, out: out.join(''), err: err.join('') };
    };
    const plan = await run(['--site', 'fxg', '--out', path.join(dir, 'never')]);
    assert.equal(plan.code, 0);
    assert.match(plan.out, /PLAN ONLY: nothing is contacted/);
    assert.match(plan.out, /page fxg-chance-cards-page/);
    for (const c of named().filter((x) => x.startsWith('fxg ') && isWrite(x))) assert.ok(plan.out.includes(c), `${c} (a write command) is named in the held-back list`);
    assert.ok(!plan.out.includes('buyin authors-search'), 'a plan for one site names only that site\'s held commands');
    assert.ok(!fs.existsSync(path.join(dir, 'never')), 'no output directory, no ledger: nothing ran');
    const all = await run([]);
    assert.match(all.out, /buyin authors-search/, 'the held commands are named with their reason');
    for (const argv of [['--site', 'nope'], ['--transport', 'both2'], ['--pause-ms', '-1'], ['--pause-ms', 'x'], ['--bogus']]) {
        const r = await run(argv);
        assert.equal(r.code, 2, argv.join(' '));
        assert.match(r.err, /usage:/);
    }
    assert.equal((await run(['--help'])).code, 0);
});

test('every step of the plan passes the usage checks of the command it runs (found the hard way: two commands refuse --max-pages)', async () => {
    const plan = buildPlan(SITE_COMMANDS);
    const problems = [];
    for (const step of plan.steps) {
        // arguments that come from an earlier result are stood in for by ids
        const argv = [...step.argv, ...Object.keys(step.use ?? {}).flatMap((flag) => [flag, '1000000001'])];
        const err = [];
        const code = await dyMain(argv, { stdout: { write() {} }, stderr: { write: (s) => err.push(s) }, env: {}, makeTransport: () => { throw new Error('reached the transport'); } });
        if (code === 2) problems.push(`${step.name}: ${err.join('').split('\n')[0]}`);
    }
    assert.deepEqual(problems, []);
    assert.ok(plan.steps.length >= 140);
});

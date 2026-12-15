import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SITE_COMMANDS } from '../src/cli.mjs';
import { LIST_OUTPUT_HELP, LIST_OUTPUT_OPTIONS } from '../src/list-output.mjs';
import { LIST_HELP, LIST_OPTIONS } from '../src/read.mjs';
import { SOURCES } from '../src/commands/overview/products-sources.mjs';

// The commands and the two options: which commands take --fields and --format, that they all word them, that no command that sends something takes them, and that a command that reads
// several listings names each one. Reads the command tables and the sources only; nothing here is a platform value or a platform request.

const ROOT = path.resolve(import.meta.dirname, '..');
const all = () => Object.entries(SITE_COMMANDS).filter(([site]) => site !== 'session')
    .flatMap(([site, commands]) => Object.entries(commands).map(([name, mod]) => ({ id: `${site} ${name}`, mod, options: mod.options ?? {}, help: String(mod.help ?? '') })));
const has = (c, name) => Object.hasOwn(c.options, name);
const taking = () => all().filter((c) => has(c, 'fields') || has(c, 'format'));

// The commands that call readList (some of them page with --limit and --max-pages) and do NOT take the two options, each with its reason — the exceptions to the rule of the first and the
// fifth test below. They must not take them: a command that is offered --fields and --format has to be one whose result the list output can act on.
//   shop-plan-excluded   keeps no rows of its listings (it drops them from the summary of each);
//   ai-repair-tasks, pre-audit-tasks   (qianchuan, written with w4-qc, after this contract) keep their rows under `tasks`: the list output finds the rows of a result under `rows` only, so the
//                        options would be accepted and could do nothing — a --format ndjson run would write the tasks as lines and then report them as rows the result does not hold
//                        ([NDJSON_ROWS_NOT_IN_RESULT]). Renaming the key would change their output; if it is ever renamed, they leave this table and take the options (the test below says so).
const WITHOUT = new Map([
    ['qianchuan shop-plan-excluded', 'it keeps no rows of its listings'],
    ['qianchuan ai-repair-tasks', 'it keeps its rows under `tasks`, not `rows`'],
    ['qianchuan pre-audit-tasks', 'it keeps its rows under `tasks`, not `rows`'],
]);
const fileOf = (id) => `commands/${id.replace(' ', '/')}.mjs`;

test('every command that pages its rows (--limit and --max-pages) takes --fields and --format, the shared option objects — and so does every command that spreads the shared list options', () => {
    const problems = [];
    for (const c of all()) {
        const pages = has(c, 'limit') && has(c, 'max-pages');
        const shared = c.options.fields === LIST_OUTPUT_OPTIONS.fields && c.options.format === LIST_OUTPUT_OPTIONS.format;
        if (pages && !shared && !WITHOUT.has(c.id)) problems.push(`${c.id} pages its rows but does not take --fields and --format`);
        if ((has(c, 'fields') || has(c, 'format')) && !shared) problems.push(`${c.id} has a --fields or --format that is not the shared one (the CLI would not treat it as the list output)`);
    }
    assert.deepEqual(problems, []);
    assert.ok(taking().length >= 95, `${taking().length} commands take them`);
    assert.equal(LIST_OPTIONS.fields, LIST_OUTPUT_OPTIONS.fields);
    assert.equal(LIST_OPTIONS.format, LIST_OUTPUT_OPTIONS.format);
});

test('the commands that are left without the two options (WITHOUT) do not take them, and what keeps them out still holds: their rows are not under `rows` (the tasks commands) or are not kept at all', () => {
    for (const [id, reason] of WITHOUT) {
        const c = all().find((x) => x.id === id);
        assert.ok(c, `${id} is a command`);
        assert.equal(has(c, 'fields') || has(c, 'format'), false, `${id} does not take --fields and --format: ${reason}`);
        assert.doesNotMatch(c.help, /^ {2}--(?:fields|format) /m, `${id}: the help does not offer them`);
    }
    // the reason of the two tasks commands, in their sources: the result's list is `tasks: list.rows`, and no `rows` of the result's own is made from it. If one of them is changed to `rows`,
    // it can take the options (`...LIST_OPTIONS` and `${LIST_OUTPUT_HELP}` in its help, as the other list commands do) and must leave WITHOUT.
    for (const id of ['qianchuan ai-repair-tasks', 'qianchuan pre-audit-tasks']) {
        const text = fs.readFileSync(path.join(ROOT, 'src', fileOf(id)), 'utf8');
        assert.match(text, /\btasks: list\.rows\b/, `${id} keeps its rows under tasks — if that changed, drop it from WITHOUT and give it the options`);
        assert.doesNotMatch(text, /\brows: list\.rows\b/, `${id}: a rows key made of the list would be found by the list output — drop it from WITHOUT and give it the options`);
    }
    // the counterpart that does work (its rows are the result's `rows`; the projection is readList's `project`, so that --format ndjson writes the projected records)
    const audit = all().find((x) => x.id === 'qianchuan audit-suggestions');
    assert.equal(audit.options.fields, LIST_OUTPUT_OPTIONS.fields);
    const auditText = fs.readFileSync(path.join(ROOT, 'src', fileOf(audit.id)), 'utf8');
    assert.match(auditText, /\brows: list\.rows\b/, 'audit-suggestions returns the rows readList returned (the streamed array itself)');
    assert.match(auditText, /\bproject: opts\.raw \? null : \(row, i\) => recordOf\(/, 'and projects them in readList, not afterwards');
});

test('every command that takes them words them in its help: --fields <…> and --format <f> as options of their own, and the word ndjson', () => {
    const problems = [];
    for (const c of taking()) {
        if (!/^ {2}--fields <[^>]+> /m.test(c.help)) problems.push(`${c.id}: the help has no --fields line`);
        if (!/^ {2}--format <f> /m.test(c.help)) problems.push(`${c.id}: the help has no --format line`);
        if (!c.help.includes('ndjson')) problems.push(`${c.id}: the help does not say what ndjson is`);
    }
    assert.deepEqual(problems, []);
    assert.ok(LIST_HELP.includes(LIST_OUTPUT_HELP));
    assert.ok(LIST_OUTPUT_HELP.startsWith('  --fields <a,b.c> '));
});

test('no command that can change something (it takes --execute) takes them, and none of the commands that are not lists does', () => {
    const writes = all().filter((c) => has(c, 'execute')).map((c) => c.id);
    assert.ok(writes.length >= 100, `${writes.length} write commands`);
    assert.deepEqual(writes.filter((id) => taking().some((c) => c.id === id)), []);
    for (const id of ['compass core-index', 'compass trade', 'fxg order-counts', 'qianchuan balance', 'buyin home-overview', 'fxg stock-hot-alarms']) {
        const c = all().find((x) => x.id === id);
        assert.ok(c, id);
        assert.equal(has(c, 'fields') || has(c, 'format'), false, `${id} is not a list of rows`);
    }
    // The qianchuan reads of w4-qc that do not go through the shared list reader — one request each, no paging options (plan-brothers and plan-roi-log answer a `rows` list from that one
    // request, like the single-request tables of the other sites that are not offered the list output either): the contract does not concern them.
    for (const id of ['qianchuan budget-min-limits', 'qianchuan plan-brothers', 'qianchuan plan-roi-log', 'qianchuan audit-progress', 'qianchuan ai-repair-status']) {
        const c = all().find((x) => x.id === id);
        assert.ok(c, id);
        assert.equal(has(c, 'fields') || has(c, 'format') || has(c, 'limit') || has(c, 'max-pages'), false, `${id} is a single-request read: no paging options, no list output`);
    }
});

test('the lists the commands have are among the ones that take them — a few of each platform, by name', () => {
    const names = taking().map((c) => c.id);
    for (const id of [
        'compass product-list', 'compass refund', 'compass card-list', 'compass rank-product', 'fxg products', 'fxg products-tab', 'fxg orders', 'fxg stock-alarm-records', 'fxg category-search',
        'qianchuan uni-campaigns', 'qianchuan boost-plans', 'qianchuan uni-live-campaigns', 'qianchuan plan-product-candidates', 'qianchuan materials', 'qianchuan report', 'qianchuan account-list',
        'buyin promotions', 'buyin data-selection', 'buyin crm-followers', 'buyin plan-targeting-list', 'buyin sample-audit-list', 'buyin distribution-orders',
    ]) {
        assert.ok(names.includes(id), `${id} takes --fields and --format`);
    }
});

test('a read command whose own file calls readList takes --fields and --format — except the commands of WITHOUT: shop-plan-excluded keeps no rows of its listings, the two tasks commands keep theirs under `tasks`', async () => {
    const cli = fs.readFileSync(path.join(ROOT, 'src/cli.mjs'), 'utf8');
    const files = [...cli.matchAll(/import \* as \w+ from '\.\/(commands\/[^']+)'/g)].map((m) => m[1]);
    const exempt = new Set([...WITHOUT.keys()].map(fileOf));
    assert.ok([...exempt].every((file) => files.includes(file)), 'the exceptions are commands of the table');
    const callers = [];
    const problems = [];
    for (const file of files) {
        if (!/\breadList\(/.test(fs.readFileSync(path.join(ROOT, 'src', file), 'utf8'))) continue;
        const options = (await import(path.join(ROOT, 'src', file))).options ?? {};
        if (Object.hasOwn(options, 'execute')) continue;
        callers.push(file);
        const shared = options.fields === LIST_OUTPUT_OPTIONS.fields && options.format === LIST_OUTPUT_OPTIONS.format;
        if (exempt.has(file) ? shared : !shared) problems.push(`${file}: ${exempt.has(file) ? 'is exempt and takes them' : 'calls readList and does not take them'}`);
    }
    assert.deepEqual(problems, []);
    assert.ok(callers.length >= 50, `${callers.length} read commands call readList themselves`);
});

/** Every .mjs file below a directory. */
const sources = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(path.join(dir, e.name)) : e.name.endsWith('.mjs') ? [path.join(dir, e.name)] : []));

test('a command that puts several listings into `listings` names each one for readList (`listing:`), or its rows could not be told apart in one stream — in its own file and in the modules that read a listing for it', () => {
    // shop-plan-excluded keeps no rows of its listings (it drops them from the summary of each) and takes neither option.
    const exempt = new Set(['qianchuan/shop-plan-excluded.mjs']);
    const commands = path.join(ROOT, 'src/commands');
    // The code of a file, without its comments: a comment that spells the call out (as overall-campaigns.mjs's does, to say what this test looks for) must not satisfy the check.
    const text = (file) => fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
    const own = sources(commands).filter((file) => /\blistings\.push\(/.test(text(file)) && /\breadList\(/.test(text(file)));
    // The modules such a file imports from its own directory and that call readList themselves: `uni-campaigns --scene overall|all` reads each listing of the 商品乘方 table through
    // overall-campaigns.mjs (readOverallListing), which has no `listings.push(` of its own — the listing it reads is one of the same stream, and without a name for it
    // `--scene all --format ndjson` fails at the second listing ([NDJSON_LISTINGS]).
    const helpers = own.flatMap((file) => [...text(file).matchAll(/from '\.\/([\w-]+\.mjs)'/g)].map((m) => path.join(path.dirname(file), m[1])))
        .filter((file) => !own.includes(file) && fs.existsSync(file) && /\breadList\(/.test(text(file)));
    const several = [...new Set([...own, ...helpers])].map((file) => path.relative(commands, file));
    assert.deepEqual(several.sort(), ['qianchuan/boost-plans.mjs', 'qianchuan/live-campaigns.mjs', 'qianchuan/live-overall-common.mjs', 'qianchuan/overall-campaigns.mjs', 'qianchuan/shop-plan-excluded.mjs', 'qianchuan/uni-campaigns.mjs'], 'the commands that read several listings, and the module that reads some of them');
    for (const file of several.filter((f) => !exempt.has(f))) {
        assert.match(text(path.join(commands, file)), /readList\(\{\s*name: label, listing: label, \.\.\.paging/, `${file} names its listings`);
    }
    for (const name of ['uni-campaigns', 'uni-live-campaigns', 'boost-plans']) {
        assert.match(SITE_COMMANDS.qianchuan[name].help, /With --format ndjson every line carries `listing`/, `${name}: the help says every line carries the listing's name`);
    }
});

test('the commands that name their listings say so (`namesListings`), so a --fields listing is refused before any request — and no other command says it', () => {
    const naming = all().filter((c) => c.mod.namesListings === true).map((c) => c.id).sort();
    assert.deepEqual(naming, ['qianchuan boost-plans', 'qianchuan uni-campaigns', 'qianchuan uni-live-campaigns']);
    assert.deepEqual(all().filter((c) => 'namesListings' in c.mod && c.mod.namesListings !== true).map((c) => c.id), []);
    for (const id of naming) {
        const help = all().find((c) => c.id === id).help;
        assert.match(help, /a field called `listing` cannot be asked for/, `${id}: the help says so`);
    }
});

test('the options and the words are in one place: list-output.mjs; no command file spells its own --fields or --format option', () => {
    const own = sources(path.join(ROOT, 'src'))
        .filter((file) => !file.endsWith('list-output.mjs'))
        .filter((file) => /(?:^|[\s,{])(?:fields|format): \{ type:/.test(fs.readFileSync(file, 'utf8')))
        .map((file) => path.relative(ROOT, file));
    assert.deepEqual(own, []);
});

// ---- the commands that read their pages a few at a time, and the one that reads three lists at once ---------------------------------------------------

test('the commands that offer --concurrency are exactly the four that read their pages a few at a time — and each also takes --fields and --format, the shared options, worded in its help', () => {
    const four = ['compass product-list', 'fxg products', 'fxg products-tab', 'qianchuan plan-product-candidates'];
    assert.deepEqual(all().filter((c) => has(c, 'concurrency')).map((c) => c.id).sort(), four, 'only these offer --concurrency (the list the guard in concurrency-option-guard.test.mjs reads)');
    for (const id of four) {
        const c = all().find((x) => x.id === id);
        assert.equal(c.options.fields, LIST_OUTPUT_OPTIONS.fields, `${id}: the shared --fields`);
        assert.equal(c.options.format, LIST_OUTPUT_OPTIONS.format, `${id}: the shared --format`);
        assert.match(c.help, /^ {2}--fields <[^>]+> /m, `${id}: the help words --fields`);
        assert.match(c.help, /^ {2}--format <f> /m, `${id}: the help words --format`);
        assert.match(c.help, /^ {2}--concurrency <n> /m, `${id}: the help words --concurrency`);
        assert.ok(c.help.includes(LIST_OUTPUT_HELP), `${id}: the help holds the words of the list output as they are`);
    }
});

test('the words of --format ndjson are true of a read that has pages in flight: no page is asked for while the lines of a page are on their way, the pages are in page order — not "the next page is asked for once these lines have left"', () => {
    const help = LIST_OUTPUT_HELP.replace(/\s+/g, ' ');
    assert.match(help, /in page order \(no page is asked for while the lines of a page are on their way — a command that reads pages side by side waits for the ones already in flight: a slow reader slows the read, one that has gone ends it\)/);
    assert.doesNotMatch(help, /--concurrency/, 'the words every list command shares do not name an option that only four offer (concurrency-option-guard.test.mjs)');
    assert.doesNotMatch(help, /the next page is asked for once these lines have left/);
});

test('dy overview products is not concerned by the contract, and it is not offered --fields or --format: it has no paging options of its own, its rows go to --out or --print (the terminal gets counts), it calls readList nowhere, and the options it gives its three sources are its own', () => {
    const c = all().find((x) => x.id === 'overview products');
    assert.ok(c, 'it is a registered command');
    for (const name of ['limit', 'max-pages', 'page-size', 'raw', 'fields', 'format', 'concurrency', 'execute']) assert.equal(has(c, name), false, `overview products has no --${name}`);
    assert.ok(has(c, 'out') && has(c, 'print'), 'its output is --out (a file, mode 0600) and --print');
    assert.doesNotMatch(c.help, /^ {2}--(?:fields|format) /m, 'its help does not offer them');
    assert.equal(taking().some((x) => x.id === 'overview products'), false);
    // no listing of its own is read through the shared reader: the three sources are single commands, run by their own `run`
    for (const file of sources(path.join(ROOT, 'src/commands/overview'))) {
        const code = fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/.*$/gm, '');
        assert.doesNotMatch(code, /\breadList\(/, `${path.relative(ROOT, file)} reads no listing itself`);
    }
    // the options a source is run with are built from the plan, never spread from the caller's: no --fields / --format, and no stream (a symbol key) can ride along into the single command
    const plan = { window: '7d', aweme: '9200000000000011', aavid: '5550001', concurrency: { fxg: 1, compass: 1, qianchuan: 1 } };
    for (const [id, source] of Object.entries(SOURCES)) {
        const args = source.args(plan);
        assert.equal(Object.hasOwn(args, 'fields') || Object.hasOwn(args, 'format'), false, `${id}: the source is run without --fields and --format`);
        assert.deepEqual(Object.getOwnPropertySymbols(args), [], `${id}: and without a stream`);
    }
});

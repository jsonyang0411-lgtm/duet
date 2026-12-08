#!/usr/bin/env node
// Serial live sampling of the named read commands: each command once on the page transport and once over HTTP, one after the
// other, a pause between steps, and a table of exit codes and request counts as the result — never a value. This is what turns
// "implemented, offline tests pass" into "sampled on the real platform"; until it has run, a command is not sampled.
//
//   node tools/live-sample.mjs [--site fxg|qianchuan|buyin|compass|all] [--only <command-prefix>] [--transport page|http|both]
//                              [--out <dir>] [--pause-ms 2500] [--include-verified] [--go]
//
// WITHOUT --go NOTHING IS CONTACTED: the plan (steps, request budgets, what is held back and why) is printed and the exit code is
// 0. With --go every step sends its requests: page steps go through the site tab of the Chrome-Debug on DY_CDP_ENDPOINT (the
// operator's logged-in tab, signed by the page), HTTP steps go out from this process with the session file
// (`dy session export`; DY_CDP_ENDPOINT is pointed at a closed port for them, which proves they need no browser).
//
// Rules the run keeps (they are the project's, not options):
//   - read-only: only commands from SITE_COMMANDS, with the arguments printed in the plan; nothing writes;
//   - one step at a time, `--pause-ms` between steps, no retry, no fallback from one transport to the other;
//   - STOP for good at exit 76 (verification / rate-limit wall), 77 (login gone) or 79 (not the login expected), and when a
//     step sends more requests than its budget; other failures are recorded and the run goes on with the next command;
//   - results go to the --out directory (default under ~/Desktop/douyin-engineering-evidence/, outside the repo) and the request
//     ledger next to them (DY_REQUEST_LOG); the console shows exit code, bytes, request count, HTTP statuses and top-level keys,
//     and the stderr `[CODE]` lines with digit runs masked — never a result value.
//   - a command whose arguments come from another command's result (a card's category, a product's id) takes them from that
//     result file, in memory, and is skipped when the earlier step did not succeed.
// Commands held back (HELD) and commands already sampled live (VERIFIED) are not in the plan unless --include-verified.
//
// Exit codes: 0 the plan was printed / every step ran to its end (failed commands are listed, not fatal), 76 / 77 / 79 the run
// stopped there, 2 usage.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HTTP_UNSUPPORTED } from '../src/transports.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SITES_ORDER = ['fxg', 'qianchuan', 'buyin', 'compass'];

/** Sampled on the real platform in earlier rounds (page and HTTP, 2026-09-28 / 09-29): not repeated by default. */
export const VERIFIED = new Set([
    'qianchuan uni-campaigns', 'qianchuan campaigns', 'qianchuan materials', 'qianchuan audience-packages',
    'compass core-index', 'compass refund', 'fxg products', 'fxg orders', 'fxg stock', 'buyin promotions',
]);

/** Held back, with the reason: the operator decides. */
export const HELD = {
    'qianchuan auto-rule-detail': 'requires an explicitly selected existing rule; only empty lists have been sampled',
    'qianchuan audience-package-detail': 'requires an explicitly selected existing package; the accepted standalone test packages have been deleted',
    'qianchuan audience-package-ads': 'requires an explicitly selected existing package; do not invent a target ID for sampling',
    'qianchuan audience-package-bindable-ads': 'requires an explicitly selected existing package; do not invent a target ID for sampling',
    'qianchuan audience-package-inactive-crowds': 'requires an explicitly selected existing package; do not invent a target ID for sampling',
    'qianchuan audience-districts-reverse': 'requires real region codes and the version the districts read answers with; do not invent them for sampling',
    'qianchuan async-task-status': 'requires an explicitly selected task id of a batch the operator submitted; the batch-task list has only ever been seen empty, so no id can be taken from it',
    'fxg product-schema': 'a POST getSchema (the publish form): whether the platform records a publish session (an auto-draft) for such a request is not established (create loop D-5; evidence requests E1a / E4): sampled only as the authorised E1a run',
    'buyin authors-search': 'a recommendation / search feed: whether the platform records an exposure or a use count for a fetch is not established',
    'buyin authors-square': 'a recommendation feed (POST): same open question about side effects',
    'buyin authors-live': 'a live-room recommendation feed: same open question about side effects',
    'compass category-price-bands': 'requires an explicit category (--industry-id and a "<first-level id>,<second-level id>" pair): the captured category is not the one the page starts on, so it cannot be derived; dy compass rank-categories lists the pairs',
    'compass category-price-products': 'requires an explicit category and a price band of category-price-bands: the same, so it cannot be derived',
    'compass index-config': 'requires an explicit scene identity (the indicator drawer of the page names it; 18 scenes were captured)',
    'qianchuan report-download-fetch': 'writes a local file the operator names and needs a finished export task of the operator\'s own: it is exercised by the written acceptance of the export chain, not by the sampler',
    'qianchuan report-file-parse': 'a local command: it reads a file on disk and sends nothing, so there is no platform to sample',
    'qianchuan heat-tasks': 'requires the id of a 全域推广 · 推直播间 plan the operator chose; the account has never had one, so none can be taken from an earlier result',
    'qianchuan search-boost-tasks': 'requires the id of a 全域推广 · 推直播间 plan the operator chose; the account has never had one, so none can be taken from an earlier result',
    'qianchuan plan-live-videos': 'requires the id of a 全域推广 · 推直播间 plan the operator chose; the account has never had one, so none can be taken from an earlier result',
    'qianchuan plan-live-video-candidates': 'requires the id of a 全域推广 · 推直播间 plan the operator chose; the account has never had one, so none can be taken from an earlier result',
    'qianchuan product-videos': 'requires a product and the 抖音号 uid the operator chose (the product of a 商品乘方 plan): neither can be taken from an earlier result',
};

/** Why every write command is held back: found by its --execute option, so a newly registered write command needs no entry here. */
export const WRITE_REASON = 'a write command: this tool samples reads only; a real write needs its own agreement';

/** Commands that declare --max-pages (list options) but refuse it at run time — no paging, or paging in one view only: the plan does not pass it. */
export const NO_MAX_PAGES = new Set(['fxg categories', 'fxg freight-templates', 'buyin data-selection', 'qianchuan report']);

/** Arguments a command needs that no other result supplies. */
export const FIXED = {
    // a picker name and page path from the page code (the 商品卡流量分析 page's date picker): not account data
    'compass date-windows': ['--biz', 'shop_traffic_analysis', '--path', '/shop/traffic-analysis'],
    'qianchuan report': ['--view', 'overview-goal'],
    'qianchuan material-detail': ['--type', 'video'],
    'qianchuan audience-package-name-check': ['--name', 'dy-sample-unused-name'],
    'qianchuan dict-audience-estimate': ['--mar-goal', '2', '--external-action', '167'],
    'qianchuan dict-fan-targets': ['--view', 'categories'],
    'qianchuan report-export-config': ['--type', 'overall'],
    'qianchuan report-detail': ['--view', 'audience-eight'],
    // the risk section reads the platform's risk decision for creating an order; whether a fetch is recorded is unknown, so the plan leaves that section to the operator
    'qianchuan account-admission': ['--only', 'type,shop-limit,uni-prom,aweme-notice'],
    'fxg category-search': ['--key', '女装'],
    // the tab is one of the command's own three choices (全部 / 已下架 / 封禁中), not account data
    'fxg products-tab': ['--tab', 'offline'],
};

const CARDS = 'fxg-chance-cards-page';
const ACCOUNTS = 'compass-account-list-page';
const LIVE_ACCOUNTS = 'compass-live-accounts-page';
const CATEGORIES = 'compass-rank-categories-page';
/** Commands whose arguments come from an earlier result: the seed step (if any) and `--flag: 'step:path'` references. */
export const DEPENDS = {
    'fxg chance-rank': { needs: CARDS, use: { '--first-cid': `${CARDS}:rows[type=4].category.firstCid`, '--second-cid': `${CARDS}:rows[type=4].category.secondCid` } },
    'fxg chance-user-select': { needs: CARDS, use: { '--first-cid': `${CARDS}:rows[type=4].category.firstCid` } },
    'fxg chance-peer-goods': {
        needs: CARDS,
        use: { '--shop-id': `${CARDS}:rows[type=4].peerShopId`, '--industry-id': `${CARDS}:rows[type=4].industryId`, '--first-cid': `${CARDS}:rows[type=4].category.firstCid`, '--second-cid': `${CARDS}:rows[type=4].category.secondCid` },
    },
    'fxg stock-diagnose': {
        seed: { name: 'seed-fxg-stock-page', argv: ['fxg', 'stock', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 },
        use: { '--product-id': 'seed-fxg-stock-page:rows[0].productId', '--sku-ids': 'seed-fxg-stock-page:rows[0].skus[0].skuId' },
    },
    'fxg order-remarks': {
        seed: { name: 'seed-fxg-orders-page', argv: ['fxg', 'orders', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 },
        use: { '--order-id': 'seed-fxg-orders-page:rows[0].orderId' },
    },
    'fxg sku-list': { seed: { name: 'seed-fxg-products-page', argv: ['fxg', 'products', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 }, use: { '--product-id': 'seed-fxg-products-page:rows[0].productId' } },
    'fxg sku-prices': { seed: { name: 'seed-fxg-products-page', argv: ['fxg', 'products', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 }, use: { '--product-id': 'seed-fxg-products-page:rows[0].productId' } },
    'fxg product-status': {
        seed: { name: 'seed-fxg-products-page', argv: ['fxg', 'products', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 },
        use: { '--product-id': 'seed-fxg-products-page:rows[0].productId' },
    },
    'qianchuan material-detail': {
        seed: { name: 'seed-qianchuan-materials-page', argv: ['qianchuan', 'materials', '--type', 'video', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-qianchuan-materials-page:rows[0].materialId' },
    },
    'qianchuan report-download-status': {
        seed: { name: 'seed-qianchuan-downloads-page', argv: ['qianchuan', 'report-downloads', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-qianchuan-downloads-page:rows[0].downloadId' },
    },
    'qianchuan boost-tasks': {
        seed: { name: 'seed-qianchuan-uni-page', argv: ['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--limit', '1', '--max-pages', '1', '--no-optional'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-qianchuan-uni-page:listings[0].rows[0].id' },
    },
    // the plan as its edit form reads it (read only: GET adDetail); the plan is the first 商品自选 控成本 plan the account lists
    'qianchuan plan-edit-detail': {
        seed: { name: 'seed-qianchuan-uni-page', argv: ['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--limit', '1', '--max-pages', '1', '--no-optional'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-qianchuan-uni-page:listings[0].rows[0].id' },
    },
    'fxg category-detail': {
        seed: { name: 'seed-fxg-category-search-page', argv: ['fxg', 'category-search', '--key', '女装', '--limit', '1'], transport: 'page', maxRequests: 2 },
        use: { '--leaf-id': 'seed-fxg-category-search-page:rows[0].leafId' },
    },
    'fxg moneyoff-detail': {
        seed: { name: 'seed-fxg-moneyoff-page', argv: ['fxg', 'moneyoff-activities', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-fxg-moneyoff-page:rows[0].activityId' },
    },
    'fxg coupon-detail': {
        seed: { name: 'seed-fxg-coupons-page', argv: ['fxg', 'coupons', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-fxg-coupons-page:rows[0].couponId' },
    },
    'buyin promotion-strategies': {
        seed: { name: 'seed-buyin-delivered-page', argv: ['buyin', 'delivered-products', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-buyin-delivered-page:rows[0].productId' },
    },
    'buyin promotion-strategy-state': {
        seed: { name: 'seed-buyin-delivered-page', argv: ['buyin', 'delivered-products', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 },
        use: { '--product': 'seed-buyin-delivered-page:rows[0].productId' },
    },
    'compass account-trade': { needs: ACCOUNTS, use: { '--author-id': `${ACCOUNTS}:accounts[0].authorId` } },
    'compass account-trade-trend': { needs: ACCOUNTS, use: { '--author-id': `${ACCOUNTS}:accounts[0].authorId` } },
    'compass live-review': { needs: LIVE_ACCOUNTS, use: { '--author-id': `${LIVE_ACCOUNTS}:accounts[0].authorId` } },
    'compass category-dig-cards': { needs: CATEGORIES, use: { '--industry-id': `${CATEGORIES}:default.industryId`, '--first-cate-id': `${CATEGORIES}:default.firstLevelId` } },
    'qianchuan campaign-detail': {
        seed: { name: 'seed-qianchuan-uni-page', argv: ['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--limit', '1', '--max-pages', '1', '--no-optional'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-qianchuan-uni-page:listings[0].rows[0].id' },
    },
    'qianchuan plan-brothers': {
        seed: { name: 'seed-qianchuan-uni-page', argv: ['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--limit', '1', '--max-pages', '1', '--no-optional'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-qianchuan-uni-page:listings[0].rows[0].id' },
    },
    'qianchuan plan-roi-log': {
        seed: { name: 'seed-qianchuan-uni-page', argv: ['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--limit', '1', '--max-pages', '1', '--no-optional'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-qianchuan-uni-page:listings[0].rows[0].id' },
    },
    'qianchuan audit-progress': {
        seed: { name: 'seed-qianchuan-uni-page', argv: ['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--limit', '1', '--max-pages', '1', '--no-optional'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-qianchuan-uni-page:listings[0].rows[0].id' },
    },
    'qianchuan audit-suggestions': {
        seed: { name: 'seed-qianchuan-uni-page', argv: ['qianchuan', 'uni-campaigns', '--view', 'product', '--bid', 'custom', '--limit', '1', '--max-pages', '1', '--no-optional'], transport: 'page', maxRequests: 2 },
        use: { '--id': 'seed-qianchuan-uni-page:listings[0].rows[0].id' },
    },
    // the 抖音号 the picker is asked for: the first 抖音号 the account lists for 推商品 (its userId stays in the seed result file, outside the repo, and on the child's command line)
    'qianchuan plan-product-candidates': {
        seed: { name: 'seed-qianchuan-aweme-page', argv: ['qianchuan', 'aweme-accounts', '--goal', 'product', '--limit', '1', '--max-pages', '1'], transport: 'page', maxRequests: 2 },
        use: { '--aweme': 'seed-qianchuan-aweme-page:rows[0].userId' },
    },
};

/**
 * The plan for the registered named commands. `table` is SITE_COMMANDS ({ site: { name: module } }).
 * @returns {{ steps: object[], held: {command: string, reason: string}[], skipped: string[] }}
 */
export function buildPlan(table, { site = 'all', only = null, transport = 'both', includeVerified = false } = {}) {
    const steps = [];
    const held = [];
    const skipped = [];
    const sites = SITES_ORDER.filter((s) => (site === 'all' || site === s) && table[s]);
    const addSeed = (seed) => { if (!steps.some((s) => s.name === seed.name)) steps.push({ ...seed }); };
    for (const s of sites) {
        // a command other steps depend on (the cards) goes first
        const names = Object.keys(table[s]).sort((a, b) => Number(`${s} ${b}` === 'fxg chance-cards') - Number(`${s} ${a}` === 'fxg chance-cards'));
        for (const name of names) {
            const key = `${s} ${name}`;
            if (only && !name.startsWith(only)) continue;
            if (Object.hasOwn(HELD, key)) { held.push({ command: key, reason: HELD[key] }); continue; }
            // a write command (it declares --execute) is never sampled: this tool samples reads only, whatever arguments it could be given
            if (Object.hasOwn(table[s][name].options ?? {}, 'execute')) { held.push({ command: key, reason: WRITE_REASON }); continue; }
            if (VERIFIED.has(key) && !includeVerified) { skipped.push(key); continue; }
            const mod = table[s][name];
            const dep = DEPENDS[key];
            if (dep?.seed) addSeed(dep.seed);
            const base = [s, name, ...(FIXED[key] ?? []), ...(mod.options?.['max-pages'] && !NO_MAX_PAGES.has(key) ? ['--max-pages', '1'] : [])];
            const extra = dep ? { needs: dep.needs ?? dep.seed?.name, use: dep.use } : {};
            if (transport === 'page' || transport === 'both') steps.push({ name: `${s}-${name}-page`, argv: base, transport: 'page', maxRequests: 8, ...extra });
            // a command with no HTTP form (the platform refused it without the page's signature) has no HTTP step
            if ((transport === 'http' || transport === 'both') && !Object.hasOwn(HTTP_UNSUPPORTED, key)) steps.push({ name: `${s}-${name}-http`, argv: [...base, '--transport', 'http'], transport: 'http', maxRequests: 8, ...extra });
        }
    }
    // a step that needs the cards step must find it in the plan (--transport http alone has no page step to take arguments from)
    const have = new Set(steps.map((x) => x.name));
    const orphans = steps.filter((x) => x.needs && !have.has(x.needs)).map((x) => x.name);
    return { steps: steps.filter((x) => !orphans.includes(x.name)), held, skipped, dropped: orphans };
}

/** A value at `expr` of `obj`: dotted names, [n] indexes and [key=value] filters (rows[type=4].category.firstCid). */
export function pick(obj, expr) {
    let cur = obj;
    for (const m of expr.matchAll(/([^.[\]]+)|\[(\d+)\]|\[([^=\]]+)=([^\]]*)\]/g)) {
        if (cur === null || cur === undefined) return undefined;
        if (m[1] !== undefined) cur = cur[m[1]];
        else if (m[2] !== undefined) cur = cur[Number(m[2])];
        else cur = Array.isArray(cur) ? cur.find((x) => String(x?.[m[3]]) === m[4]) : undefined;
    }
    return cur;
}

const STOP_CODES = [76, 77, 79];

/**
 * Run the plan, one step at a time. `cli` is the command line entry (a test points it at a stand-in); `sleep` the pause.
 * @returns {{ rows: object[], total: number, stoppedAt: string|null, exitCode: number }}
 */
export async function runPlan(plan, { outDir, pauseMs = 2500, cli = path.join(REPO, 'bin/dy.mjs'), repo = REPO, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {}, env = process.env } = {}) {
    fs.mkdirSync(outDir, { recursive: true });
    const ledger = path.join(outDir, 'requests.jsonl');
    const exits = new Map();
    const rows = [];
    let total = 0;
    let stoppedAt = null;
    let exitCode = 0;
    const emit = (row) => { rows.push(row); log(row); };
    for (const step of plan.steps) {
        if (step.needs && exits.get(step.needs) !== 0) { emit({ step: step.name, skipped: `needs ${step.needs}, which did not exit 0` }); continue; }
        const argv = [...step.argv];
        let missing = null;
        for (const [flag, ref] of Object.entries(step.use ?? {})) {
            const at = ref.indexOf(':');
            let value;
            try { value = pick(JSON.parse(fs.readFileSync(path.join(outDir, `${ref.slice(0, at)}.json`), 'utf8')), ref.slice(at + 1)); } catch { value = undefined; }
            if (value === undefined || value === null || typeof value === 'object' || String(value) === '') { missing = `${flag} from ${ref}`; break; }
            argv.push(flag, String(value));
        }
        if (missing) { emit({ step: step.name, skipped: `no value for ${missing}` }); continue; }
        const before = fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').split('\n').filter(Boolean).length : 0;
        const runEnv = { ...env, DY_REQUEST_LOG: ledger, DY_TRANSPORT: '' };
        if (step.transport === 'http') runEnv.DY_CDP_ENDPOINT = 'http://127.0.0.1:9'; // proves the run needs no browser
        const out = path.join(outDir, `${step.name}.json`);
        const r = spawnSync('node', [cli, ...argv, '--out', out], { cwd: repo, env: runEnv, encoding: 'utf8', timeout: 180000 });
        exits.set(step.name, r.status);
        const lines = fs.existsSync(ledger) ? fs.readFileSync(ledger, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
        const mine = lines.slice(before).filter((l) => !l.event);
        total += mine.length;
        let keys = '(no result file)';
        try { keys = Object.keys(JSON.parse(fs.readFileSync(out, 'utf8'))).join(','); } catch { /* no result: the exit code says why */ }
        const stderr = (r.stderr || '').split('\n').filter((l) => /^\[[A-Z_]+\]|^note:|^hint:/.test(l)).slice(0, 3).join(' | ').replace(/\d{6,}/g, '<digits>').slice(0, 400);
        emit({
            step: step.name, exit: r.status, bytes: fs.existsSync(out) ? fs.statSync(out).size : 0, requests: mine.length,
            statuses: [...new Set(mine.map((l) => l.status))].join(','), keys, ...(stderr ? { stderr } : {}),
        });
        if (mine.length > (step.maxRequests ?? 3)) { stoppedAt = step.name; exitCode = 1; log({ stop: `${step.name} sent ${mine.length} requests, more than the ${step.maxRequests ?? 3} allowed` }); break; }
        if (STOP_CODES.includes(r.status)) { stoppedAt = step.name; exitCode = r.status; log({ stop: `exit ${r.status} at ${step.name}; nothing more is sent in this run` }); break; }
        await sleep(pauseMs);
    }
    fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify({ total, rows }, null, 2));
    return { rows, total, stoppedAt, exitCode };
}

function usage() {
    return `usage: node tools/live-sample.mjs [--site fxg|qianchuan|buyin|compass|all] [--only <command-prefix>] [--transport page|http|both]
                                 [--out <dir>] [--pause-ms 2500] [--include-verified] [--go]
Without --go nothing is contacted: the plan is printed. With --go each step sends its requests (read-only), serially.
`;
}

export async function main(argv, io = { stdout: process.stdout, stderr: process.stderr, env: process.env }) {
    const opts = { site: 'all', only: null, transport: 'both', out: null, pauseMs: 2500, includeVerified: false, go: false };
    const bad = (m) => { io.stderr.write(`${m}\n${usage()}`); return 2; };
    for (let i = 0; i < argv.length; i += 1) {
        const a = argv[i];
        const val = () => { i += 1; return argv[i]; };
        if (a === '--go') opts.go = true;
        else if (a === '--include-verified') opts.includeVerified = true;
        else if (a === '--site') opts.site = val();
        else if (a === '--only') opts.only = val();
        else if (a === '--transport') opts.transport = val();
        else if (a === '--out') opts.out = val();
        else if (a === '--pause-ms') opts.pauseMs = Number(val());
        else if (a === '--help' || a === '-h') { io.stdout.write(usage()); return 0; }
        else return bad(`unknown argument ${a}`);
    }
    if (!['all', ...SITES_ORDER].includes(opts.site)) return bad('--site must be fxg, qianchuan, buyin, compass or all');
    if (!['page', 'http', 'both'].includes(opts.transport)) return bad('--transport must be page, http or both');
    if (!Number.isInteger(opts.pauseMs) || opts.pauseMs < 0) return bad('--pause-ms must be a non-negative integer');
    const { SITE_COMMANDS } = await import(pathToFileURL(path.join(REPO, 'src/cli.mjs')).href);
    const plan = buildPlan(SITE_COMMANDS, opts);
    const outDir = (opts.out ?? path.join(os.homedir(), 'Desktop/douyin-engineering-evidence', `live-sample-${new Date().toISOString().slice(0, 10)}`)).replace(/^~/, os.homedir());
    io.stdout.write(`${JSON.stringify({
        mode: opts.go ? 'GO: requests will be sent' : 'PLAN ONLY: nothing is contacted (add --go to run it)',
        steps: plan.steps.length, commands: new Set(plan.steps.filter((s) => !s.name.startsWith('seed-')).map((s) => s.argv.slice(0, 2).join(' '))).size,
        out: outDir, pauseMs: opts.pauseMs, heldBack: plan.held, alreadySampled: plan.skipped.length, ...(plan.dropped.length ? { droppedNeedingAPageStep: plan.dropped } : {}),
    }, null, 1)}\n`);
    if (!opts.go) {
        for (const s of plan.steps) io.stdout.write(`${s.transport.padEnd(4)} ${s.name}${s.needs ? `  (arguments from ${s.needs})` : ''}\n`);
        return 0;
    }
    const result = await runPlan(plan, { outDir, pauseMs: opts.pauseMs, env: io.env, log: (row) => io.stdout.write(`${JSON.stringify(row)}\n`) });
    io.stdout.write(`TOTAL platform requests this run: ${result.total}${result.stoppedAt ? `; stopped at ${result.stoppedAt}` : ''}\n`);
    return result.exitCode;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    main(process.argv.slice(2)).then((code) => process.exit(code), (err) => { process.stderr.write(`${err?.stack || err}\n`); process.exit(1); });
}

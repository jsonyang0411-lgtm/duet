#!/usr/bin/env node
// Re-ask the read commands that have only ever answered an empty list, and say which of them has data now.
//
//   node tools/recheck-empty-reads.mjs [--transport http|page] [--full] [--list]
//
// An account's data changes under the tool: between 2026-10-14 and 2026-10-15 two orders to ship and one price-risk item appeared on an account that had none (VALIDATION F54),
// and the row shape of a list that has never had a row is only the page code's reading until a row is seen. This asks each of those commands once (read only, through the CLI
// entry point, so every request goes through the read guard) and prints how many rows it found. A command with rows now is one whose row shape can be checked, filters
// verified and units reconciled: do that, then move it out of this list. Nothing is created or changed, and no value of a row is printed — only counts.
//   --full   the 直播榜 matrix of every ranking × window × seller type (18 reads) instead of one of each
//   --list   print what would be asked and exit

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const len = (v) => (Array.isArray(v) ? v.length : 0);

/** Each probe: a label, the command's argv, and how many rows (or figures) its JSON answer shows. Counts only. */
export const PROBES = Object.freeze([
    { label: 'ad-report simple · account · since 2025-01-01', argv: ['ad-report', '--report', 'simple', '--source', 'account', '--start', '2025-01-01', '--end', '{yesterday}'], rows: (j) => len(j.rows) + (num(j.totals?.fee) > 0 ? 1 : 0) },
    { label: 'ad-report standard · account · since 2025-01-01', argv: ['ad-report', '--report', 'standard', '--source', 'account', '--start', '2025-01-01', '--end', '{yesterday}'], rows: (j) => len(j.rows) + (num(j.totals?.fee) > 0 ? 1 : 0) },
    { label: 'ad-report storewide · account · since 2025-01-01', argv: ['ad-report', '--report', 'storewide', '--source', 'account', '--start', '2025-01-01', '--end', '{yesterday}'], rows: (j) => len(j.rows) + (num(j.totals?.fee) > 0 ? 1 : 0) },
    { label: 'ad-overview · since 2025-01-01', argv: ['ad-overview', '--start', '2025-01-01', '--end', '{today}'], rows: (j) => Object.values(j.cards ?? {}).filter((c) => num(c?.fee?.value) > 0).length },
    { label: 'shipping online-send list', argv: ['shipping', '--tab', 'online-send', '--list'], rows: (j) => len(j.orders) },
    { label: 'shipping self-contact list', argv: ['shipping', '--tab', 'self-contact', '--list'], rows: (j) => len(j.orders) },
    { label: 'disputes appeal (wait)', argv: ['disputes', '--type', 'appeal', '--scope', 'wait'], rows: (j) => num(j.total) },
    { label: 'disputes appeal (handled)', argv: ['disputes', '--type', 'appeal', '--scope', 'handled'], rows: (j) => num(j.total) },
    { label: 'disputes appeal (platform)', argv: ['disputes', '--type', 'appeal', '--scope', 'platform'], rows: (j) => num(j.total) },
    { label: 'disputes arbitration (wait)', argv: ['disputes', '--type', 'arbitration', '--scope', 'wait'], rows: (j) => num(j.total) },
    { label: 'disputes arbitration (handled)', argv: ['disputes', '--type', 'arbitration', '--scope', 'handled'], rows: (j) => num(j.total) },
    { label: 'disputes arbitration (platform)', argv: ['disputes', '--type', 'arbitration', '--scope', 'platform'], rows: (j) => num(j.total) },
    { label: 'download-records', argv: ['download-records'], rows: (j) => num(j.total) },
    { label: 'pricing-risk (the three cards)', argv: ['pricing-risk', '--no-list'], rows: (j) => (j.counts ?? []).reduce((a, c) => a + num(c.total), 0) + num(j.lowPricingCount) },
    { label: 'mixed-coupons', argv: ['mixed-coupons'], rows: (j) => num(j.total) + len(j.activities) },
    { label: 'promotion-groups single_price', argv: ['promotion-groups', '--tool', 'single_price'], rows: (j) => num(j.total) },
    { label: 'promotion-groups full_discount', argv: ['promotion-groups', '--tool', 'full_discount'], rows: (j) => num(j.total) },
    { label: 'promotion-groups gift', argv: ['promotion-groups', '--tool', 'gift'], rows: (j) => num(j.total) },
    ...[1, 2, 3, 4, 5, 6].map((s) => ({ label: `live-flash status ${s}`, argv: ['live-flash', '--status', String(s)], rows: (j) => num(j.total) })),
    { label: 'share-gift', argv: ['share-gift'], rows: (j) => num(j.total) },
    { label: 'operation-plans', argv: ['operation-plans'], rows: (j) => num(j.total) },
    { label: 'sms-templates', argv: ['sms-templates'], rows: (j) => num(j.total) },
]);

/** The 直播榜 reads: one of each by default, the whole matrix with --full. */
export function liveRankProbes(full) {
    const tops = full ? ['grow', 'gmv', 'liveView'] : ['gmv'];
    const windows = full ? ['30', '90'] : ['30'];
    const types = full ? ['个人店', '品牌店', '其他店'] : ['个人店'];
    const out = [];
    for (const t of tops) for (const w of windows) for (const s of types) {
        out.push({
            label: `market-data live-rank ${t} · ${w} 日 · ${s}`, argv: ['market-data', '--view', 'live-rank', '--tops', t, '--window', w, '--seller-type', s],
            rows: (j) => (j.sections ?? []).reduce((a, x) => a + len(x.rows ?? x.items), 0),
        });
    }
    return out;
}

/** How many of the packages have a policy (freight-insurance --view packages). */
export const policiesOf = (j) => (j.packages ?? []).filter((p) => p && p.policy !== null && p.policy !== undefined).length;

/** The dates the argv templates use, in Beijing time. */
export function days(now = new Date()) {
    const ymd = (ms) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);
    return { today: ymd(now.getTime()), yesterday: ymd(now.getTime() - 86_400_000) };
}

export const fill = (argv, d) => argv.map((a) => a.replace('{today}', d.today).replace('{yesterday}', d.yesterday));

function ask(argv, transport) {
    const r = spawnSync(process.execPath, ['bin/xhs.mjs', ...argv, '--transport', transport], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, timeout: 180000 });
    const text = r.stdout ?? '';
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end < start) return { error: (r.stderr || 'no JSON answer').split('\n').find((l) => l.trim()) ?? 'no JSON answer' };
    try { return { json: JSON.parse(text.slice(start, end + 1)) }; } catch { return { error: 'the answer is not JSON' }; }
}

function main(argv) {
    const get = (flag, fallback) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : fallback; };
    const transport = get('--transport', 'http');
    if (!['http', 'page'].includes(transport)) { process.stderr.write('--transport is http or page\n'); return 2; }
    const full = argv.includes('--full');
    const d = days();
    const probes = [...PROBES, ...liveRankProbes(full)];
    if (argv.includes('--list')) {
        for (const p of probes) process.stdout.write(`${p.label}: xhs ${fill(p.argv, d).join(' ')} --transport ${transport}\n`);
        process.stdout.write('freight-insurance: xhs orders --all, then xhs freight-insurance --view packages --package <the package ids, 12 at a time>\n');
        return 0;
    }
    const withData = [];
    const failed = [];
    for (const p of probes) {
        const a = ask(fill(p.argv, d), transport);
        if (a.error) { failed.push(`${p.label}: ${a.error}`); process.stdout.write(`${p.label}: NOT READ (${a.error})\n`); continue; }
        const n = p.rows(a.json);
        process.stdout.write(`${p.label}: ${n}\n`);
        if (n > 0) withData.push(`${p.label} (${n})`);
    }
    // freight-insurance needs real package ids: the orders list names them
    const orders = ask(['orders', '--all'], transport);
    if (orders.error) { failed.push(`orders: ${orders.error}`); process.stdout.write(`freight-insurance: NOT READ (orders: ${orders.error})\n`); } else {
        const ids = (orders.json.orders ?? []).map((o) => o.packageId).filter((x) => typeof x === 'string');
        let policies = 0;
        for (let i = 0; i < ids.length; i += 12) {
            const a = ask(['freight-insurance', '--view', 'packages', '--package', ids.slice(i, i + 12).join(',')], transport);
            if (a.error) { failed.push(`freight-insurance: ${a.error}`); continue; }
            policies += policiesOf(a.json);
        }
        process.stdout.write(`freight-insurance: ${policies} policy rows over ${ids.length} packages\n`);
        if (policies > 0) withData.push(`freight-insurance (${policies})`);
    }
    process.stdout.write(`\nwith data now: ${withData.length ? withData.join('; ') : 'none'}\n`);
    if (failed.length) process.stdout.write(`not read: ${failed.length} (${failed.join('; ')})\n`);
    return failed.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exitCode = main(process.argv.slice(2));

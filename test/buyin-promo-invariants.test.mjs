// Randomized invariants of the two commission writes (promotion-strategy-cos-ratio, promotion-low-cos-edit) against the fake platform of test/buyin-write-harness.mjs: strategy rows of random
// status, kind, commission type, flags, pending markers and operations, random answers of the platform, random previews and runs — seeded, so every run of the suite is the same run.
// Whatever the rows and the answers are: at most one write goes out, a preview writes nothing, every transport made is closed, a usage error makes none, only a strategy the page would
// offer the action for is ever sent (and, for the drawer command, only one the drawer lists, with its own product and kind), a designated-creator strategy (kind 2) is NEVER sent, VERIFIED_SUCCESS means the fake really holds the value,
// NO_CHANGE_NEEDED means it really is at the value without a pending adjustment, and exit 0 of a run means nothing but those two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cosCmd from '../src/commands/buyin/promotion-strategy-cos-ratio.mjs';
import * as lowCmd from '../src/commands/buyin/promotion-low-cos-edit.mjs';
import { makePlatform, run, strategyRow, lowCosRow, pid, dstrat, OPS, opsOf } from './buyin-write-harness.mjs';

let seed = 20260930;
const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const int = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const chance = (p) => rnd() < p;
const MODES = ['ok', 'ok', 'ok', 'ok', 'partial', 'ignored', 'refuse', 'lost', 'empty', 'wall', 'login', 'unsent', 'st', 'strange', 'nocount', 'overcount', 'partial-anon'];
const problems = [];
const bad = (label, what) => { if (problems.length < 25) problems.push(`${label}: ${what}`); };
let runs = 0; let writes = 0; let verified = 0; let designatedOffered = 0;

function randomStrategy(n, over = {}) {
    const type = pick([1, 1, 1, 3, 3, 2, undefined]);
    const cos = chance(0.1) ? undefined : { ...(type === undefined ? {} : { cos_ratio_type: type }), ...(chance(0.05) ? {} : { cos_ratio: pick([0, 1, 5, 20, 21, 30, 50, 51, -1]) }), ...(chance(0.8) ? { ladder_cos_ratio: pick([0, 5, 37, 60]) } : {}) };
    return strategyRow(n, {
        status: pick([1, 1, 1, 2, 3, 4, 0]), valid_kol_range: pick([1, 2, 3, 4, 9, undefined]), source: pick([5, 6, undefined]), cos_ratio: cos,
        operations: opsOf(pick([OPS.effective, OPS.effective, OPS.closed, OPS.ended, [3, 97], [3, 97, 1]]), chance(0.15) ? [3] : []),
        is_next_day_close: chance(0.1) ? true : undefined, is_one_day_close: chance(0.05) ? 1 : undefined, activity_info: chance(0.1) ? { name: 'x' } : undefined, cos_type: pick([undefined, undefined, 2, 'x']),
        edit_cos_text: chance(0.1) ? pick(['18%', '', 0, { a: 1 }, 25]) : undefined, edit_cos_text_ad: chance(0.05) ? '30%' : undefined, ...over,
    });
}
const textOf = (v) => (v.cos_ratio_type === 3 ? `${v.cos_ratio}/${v.ladder_cos_ratio}` : String(v.cos_ratio));

async function oneCos() {
    const count = int(1, 4);
    const rowsOf = Array.from({ length: count }, (_, i) => randomStrategy(i + 1));
    const strategies = rowsOf.map((r) => ({ productId: pid(1), row: r }));
    const mode = pick(MODES);
    const p = makePlatform({ rows: [], strategies, write: mode, delayDecrease: chance(0.3) });
    const ids = rowsOf.slice(0, int(1, count)).map((r) => r.strategy_id);
    const extraMissing = chance(0.15) ? [dstrat(99)] : [];
    let dual = chance(0.3);
    let to = dual ? `${int(1, 50)}/${int(1, 50)}` : String(int(1, 50));
    if (chance(0.45)) {
        // ask for exactly what the first strategy already reads (when it reads something the command can write): the "no change" and "pending adjustment" paths
        const c = rowsOf.find((x) => x.strategy_id === ids[0]).cos_ratio;
        if (c && Number.isInteger(c.cos_ratio) && c.cos_ratio >= 1 && c.cos_ratio <= 50 && (c.cos_ratio_type === 1 || c.cos_ratio_type === 3)) {
            dual = chance(0.3) ? c.cos_ratio_type !== 3 : c.cos_ratio_type === 3; // sometimes the OTHER kind with the same daily value: not "no change"
            to = dual ? `${c.cos_ratio}/${Number.isInteger(c.ladder_cos_ratio) && c.ladder_cos_ratio >= 1 && c.ladder_cos_ratio <= 50 ? c.ladder_cos_ratio : 7}` : String(c.cos_ratio);
        }
    }
    const execute = chance(0.7);
    const argv = ['--product', pid(1), '--id', [...ids, ...extraMissing].join(','), '--to', to, ...(chance(0.15) ? ['--from', String(int(0, 40))] : []), ...(execute ? ['--execute'] : [])];
    const label = `cos#${runs} ${argv.slice(2).join(' ')} mode=${mode}`;
    let r;
    try { r = await run('promotion-strategy-cos-ratio', cosCmd, argv, p); } catch (e) { bad(label, `threw ${String(e).slice(0, 120)}`); return; }
    runs += 1;
    if (r.made !== r.closed) bad(label, `made ${r.made} closed ${r.closed}`);
    if (![0, 1, 2, 76, 77, 79].includes(r.code)) bad(label, `exit ${r.code}`);
    if (p.writes.length > 1) bad(label, `${p.writes.length} writes`);
    if (!execute && p.writes.length > 0) bad(label, 'a preview wrote');
    if (r.code === 2) { if (r.made !== 0) bad(label, 'usage error made a transport'); return; }
    let res; try { res = r.json(); } catch { if (![76, 77].includes(r.code) && r.code !== 1) bad(label, 'no json'); return; }
    designatedOffered += rowsOf.filter((x) => ids.includes(x.strategy_id) && x.valid_kol_range === 2).length;
    if (p.writes.length === 1) {
        writes += 1;
        const body = p.writes[0].body;
        const sent = body.strategy_ids ?? [body.strategy_id];
        for (const id of sent) {
            const row = rowsOf.find((x) => x.strategy_id === id);
            if (!row) { bad(label, `sent an unknown strategy ${id}`); continue; }
            if (row.status !== 1) bad(label, `sent a status ${row.status} strategy`);
            if (row.valid_kol_range === 2) bad(label, 'sent a designated-creator strategy');
            const t = row.cos_ratio?.cos_ratio_type;
            if (t !== (dual ? 3 : 1)) bad(label, `sent a type ${t} strategy as ${dual ? 'double' : 'fixed'}`);
            if (!(row.cos_ratio?.cos_ratio >= 1 && row.cos_ratio?.cos_ratio <= 50)) bad(label, `sent a strategy whose commission is ${row.cos_ratio?.cos_ratio}`);
        }
        if (ids.length === 1 && extraMissing.length === 0 && !body.strategy_id && sent.length === 1) bad(label, 'one given strategy went as the batch');
        if (res.platformWrites !== 1 && mode !== 'unsent') bad(label, `platformWrites ${res.platformWrites}`);
    } else if (execute && res.platformWrites !== 0) bad(label, `no write on the wire but platformWrites ${res.platformWrites}`);
    for (const it of res.items) {
        if (it.outcome === 'VERIFIED_SUCCESS') {
            verified += 1;
            const held = p.strategies.find((e) => e.row.strategy_id === it.targetId)?.row;
            if (!held || textOf(held.cos_ratio) !== it.desiredValue) bad(label, `VERIFIED_SUCCESS but the platform holds ${held ? textOf(held.cos_ratio) : 'nothing'} (wanted ${it.desiredValue})`);
            if (mode !== 'ok' && mode !== 'partial' && mode !== 'nocount' && mode !== 'overcount') bad(label, `VERIFIED_SUCCESS under mode ${mode}`);
        }
        if (it.outcome === 'NO_CHANGE_NEEDED') {
            const held = p.strategies.find((e) => e.row.strategy_id === it.targetId)?.row;
            if (held && (held.cos_ratio?.cos_ratio_type !== (dual ? 3 : 1) || textOf(held.cos_ratio) !== to)) bad(label, `NO_CHANGE_NEEDED for ${held ? textOf(held.cos_ratio) : '?'} (wanted ${to})`);
            if (held && (held.edit_cos_text || held.edit_cos_text_ad)) { /* the page's pending markers are truthiness-read: a 0 or a blank is not pending */ const pend = [held.edit_cos_text, held.edit_cos_text_ad].some((v) => (typeof v === 'string' ? v.trim() !== '' : typeof v === 'number' ? v !== 0 : Boolean(v))); if (pend) bad(label, 'NO_CHANGE_NEEDED with a pending marker'); }
        }
        if (execute && it.outcome === 'PREVIEW') bad(label, 'a PREVIEW item in an executed run');
    }
    if (r.code === 0 && execute) for (const it of res.items) if (!['VERIFIED_SUCCESS', 'NO_CHANGE_NEEDED'].includes(it.outcome)) bad(label, `exit 0 with ${it.outcome}`);
    if (JSON.stringify(res).includes(SHOP_LEAK)) bad(label, 'the shop id is in the result');
}
const SHOP_LEAK = '9100000000000001';

async function oneLow() {
    const count = int(1, 4);
    const specs = Array.from({ length: count }, (_, i) => ({ n: i + 1, product: pick([1, 1, 2]) }));
    const strategies = specs.map(({ n, product }) => ({ productId: pid(product), row: randomStrategy(n) }));
    const lowRows = specs.filter(() => chance(0.85)).map(({ n, product }) => {
        const type = pick([1, 1, 3, 2, undefined]);
        return lowCosRow(n, product, { cos_ratio: { ...(type === undefined ? {} : { cos_ratio_type: type }), ...(chance(0.05) ? {} : { cos_ratio: pick([0, 3, 5, 20]) }), ...(chance(0.6) ? { ladder_cos_ratio: pick([0, 11]) } : {}) }, kol_type: pick([1, 1, 2, 3, undefined]), low_cos_info: chance(0.8) ? { low_cos_limit: pick([5, 12, 30]) } : undefined });
    });
    const mode = pick(MODES);
    const p = makePlatform({ rows: [], strategies, lowCos: lowRows, write: mode });
    const given = specs.slice(0, int(1, count)).map((x) => dstrat(x.n));
    let dual = chance(0.3);
    let to = dual ? `${int(1, 50)}/${int(1, 50)}` : String(int(1, 50));
    if (chance(0.45)) {
        // ask for what the first listed strategy already reads: the "no change" path
        const c = lowRows.find((x) => x.strategy_id === given[0])?.cos_ratio;
        if (c && Number.isInteger(c.cos_ratio) && c.cos_ratio >= 1 && c.cos_ratio <= 50 && (c.cos_ratio_type === 1 || c.cos_ratio_type === 3)) {
            dual = chance(0.3) ? c.cos_ratio_type !== 3 : c.cos_ratio_type === 3;
            to = dual ? `${c.cos_ratio}/${Number.isInteger(c.ladder_cos_ratio) && c.ladder_cos_ratio >= 1 && c.ladder_cos_ratio <= 50 ? c.ladder_cos_ratio : 7}` : String(c.cos_ratio);
        }
    }
    const execute = chance(0.7);
    const argv = ['--id', [...given, ...(chance(0.15) ? [dstrat(99)] : [])].join(','), '--to', to, ...(execute ? ['--execute'] : [])];
    const label = `low#${runs} ${argv.join(' ')} mode=${mode}`;
    let r;
    try { r = await run('promotion-low-cos-edit', lowCmd, argv, p); } catch (e) { bad(label, `threw ${String(e).slice(0, 120)}`); return; }
    runs += 1;
    if (r.made !== r.closed) bad(label, `made ${r.made} closed ${r.closed}`);
    if (![0, 1, 2, 76, 77, 79].includes(r.code)) bad(label, `exit ${r.code}`);
    if (p.writes.length > 1) bad(label, `${p.writes.length} writes`);
    if (!execute && p.writes.length > 0) bad(label, 'a preview wrote');
    if (r.code === 2) return;
    let res; try { res = r.json(); } catch { return; }
    designatedOffered += lowRows.filter((x) => given.includes(x.strategy_id) && x.kol_type === 2).length;
    if (p.writes.length === 1) {
        writes += 1;
        for (const e of p.writes[0].body.edit_strategy_cos_ratio_input) {
            const low = lowRows.find((x) => x.strategy_id === e.strategy_id);
            if (!low) { bad(label, `sent a strategy that is not in the drawer's list: ${e.strategy_id}`); continue; }
            if (e.product_id !== low.product_info.product_id) bad(label, 'wrong product id');
            if (low.kol_type === 2) bad(label, 'sent a designated-creator strategy');
            if (![1, 3].includes(e.cos_ratio_info.cos_ratio_type) || e.cos_ratio_info.cos_ratio_type !== low.cos_ratio?.cos_ratio_type) bad(label, 'type switched or unknown');
            if ((e.cos_ratio_info.cos_ratio_type === 3) !== dual) bad(label, 'kind differs from the request');
        }
    }
    for (const it of res.items) {
        if (it.outcome === 'VERIFIED_SUCCESS') {
            verified += 1;
            const held = p.strategies.find((e) => e.row.strategy_id === it.targetId)?.row;
            if (!held || textOf(held.cos_ratio) !== it.desiredValue) bad(label, `VERIFIED_SUCCESS but the platform holds ${held ? textOf(held.cos_ratio) : 'nothing'} (wanted ${it.desiredValue})`);
        }
        if (execute && it.outcome === 'PREVIEW') bad(label, 'a PREVIEW item in an executed run');
    }
    if (r.code === 0 && execute) for (const it of res.items) if (!['VERIFIED_SUCCESS', 'NO_CHANGE_NEEDED'].includes(it.outcome)) bad(label, `exit 0 with ${it.outcome}`);
}

test('randomized invariants of promotion-strategy-cos-ratio and promotion-low-cos-edit (seeded: 1000 runs of each, every run asserted)', async () => {
    for (let i = 0; i < 1000; i += 1) { await oneCos(); await oneLow(); }
    assert.deepEqual(problems, []);
    assert.ok(writes >= 120, `the runs did reach the platform (${writes} writes)`);
    assert.ok(verified >= 60, `and some were verified (${verified})`);
    assert.ok(designatedOffered >= 100, `and designated-creator strategies were asked for often enough to matter (${designatedOffered})`);
});

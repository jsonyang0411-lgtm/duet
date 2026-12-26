// `campaign-batch-edit` (the 推广管理 batch bar's 修改预算 / 修改出价): the pure helpers, the two registered batch writes, the batch flow's stop rules, and the whole command against a simulated
// platform — the campaign list (paged, searchable by id), r2/ad/detail, GET ad/detail, the feature flags, and the two batch requests, which apply what they are given. Asserted: what is read
// and how often (the list once, the flags once, the detail of each campaign), the requests (groups of up to BATCH_MAX, the page's key order), every campaign read back on its own, the stop at the
// first group that is not all read back as asked, that a clean answer is not a result, and that nothing is sent when it should not be. Every shape is the page's own, the fixtures are
// fictitious, and no batch has been sent to the real platform (the account has no campaign): what the platform answers when only some entries apply is NOT known — the simulator's modes for it
// ('ignore', 'only', 'moves', 'throw') are the tool's own cases, not the platform's behaviour.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    BATCH_FIELDS, BATCH_MAX, BATCH_WRITE_IDS, BATCH_WRITE_OF, LIST_KEY, LIST_PAGE_SIZE, MAX_TARGETS, batchBody, batchId, cheaperListRead, chunk, entryOf, readBatchInput, readGroupSize,
    readTargetsFile, rowsById, splitIds,
} from '../src/ad/campaign-batch.mjs';
import { ENUM, FLAGS, bidBody, budgetBody, makePlan } from '../src/ad/campaign-edit.mjs';
import { assertWriteRequest, writeEntry } from '../src/write-guard.mjs';
import { batchExitCode, requestView, runBatchPlan } from '../src/write-batch.mjs';
import { buildRequest } from '../src/request.mjs';
import { getSite } from '../src/sites.mjs';
import * as cmd from '../src/commands/campaign-batch-edit.mjs';
import * as single from '../src/commands/campaign-edit.mjs';
import { harness, ok, usage } from './support/http-harness.mjs';

const ark = getSite('ark');
const P = '/api/edith/ad/';
const LIST = `${P}campaign/list`;
const R2D = `${P}r2/ad/detail`;
const STD = `${P}ad/detail`;
const WL = `${P}common/whitelist/userid`;
const USER = `${P}user/info`;
const W = { budget: `${P}campaign/update/budget`, bid: `${P}update/bid_v2` };
const BASE = 4000000000;
const id = (n) => BASE + n;
const refused = (e) => e.code === 'WRITE_GUARD' && e.requestNotSent === true;
const post = (p, body) => buildRequest({ site: ark, path: p, method: 'POST', body });

/** Run `fn` with the registry's http records of `ids` taken away (the state before the HTTP acceptance), and put them back afterwards — whatever `fn` does. */
async function withoutHttpRecords(ids, fn) {
    const saved = ids.map((i) => [writeEntry(i), writeEntry(i).http]);
    for (const [e] of saved) delete e.http;
    try {
        return await fn();
    } finally {
        for (const [e, h] of saved) if (h !== undefined) e.http = h;
    }
}

// ════════ the pure helpers ════════

test('splitIds takes repeated and comma-separated ids and drops empty pieces; batchId is the single command\'s rule (digits, a positive whole number)', () => {
    assert.deepEqual(splitIds(['1,2', ' 3 ', '', '4,,5']), ['1', '2', '3', '4', '5']);
    assert.deepEqual(splitIds('7'), ['7']);
    assert.deepEqual(splitIds(undefined), []);
    assert.equal(batchId('4000000001', 'x'), 4000000001);
    for (const bad of ['', 'abc', '1.5', '-3', '0', '0007x', '99999999999999999999']) assert.throws(() => batchId(bad, '--campaign-id'), usage, bad);
});

test('readBatchInput, the flag form: one value for every campaign, exactly one of --roi / --budget, the ids deduplicated by refusal', () => {
    const r = readBatchInput({ 'campaign-id': ['1,2', '3'], roi: '4.6' });
    assert.deepEqual([r.field, r.source, r.targets.map((t) => t.id), r.targets.map((t) => t.want.fen)], ['roi', 'flags', [1, 2, 3], [460, 460, 460]]);
    const b = readBatchInput({ 'campaign-id': '5', budget: '350' });
    assert.deepEqual([b.field, b.targets[0].want], ['budget', { unlimited: false, fen: 35000 }]);
    assert.deepEqual(readBatchInput({ 'campaign-id': '5', budget: 'unlimited' }).targets[0].want, { unlimited: true, fen: null });
    for (const [opts, why] of [
        [{ 'campaign-id': '1' }, 'no value'], [{ 'campaign-id': '1', roi: '4', budget: '350' }, 'two values'], [{ roi: '4' }, 'no campaign'], [{ 'campaign-id': ',', roi: '4' }, 'empty ids'],
        [{ 'campaign-id': '1,1', roi: '4' }, 'a campaign twice'], [{ 'campaign-id': '1,abc', roi: '4' }, 'a bad id'], [{ 'campaign-id': '1', roi: '0.05' }, 'ROI below the page\'s 0.1'],
        [{ 'campaign-id': '1', roi: '100.5' }, 'ROI above 100'], [{ 'campaign-id': '1', budget: '299' }, 'budget below 300'], [{ 'campaign-id': '1', budget: '350.123' }, 'three decimals'],
    ]) assert.throws(() => readBatchInput(opts), usage, why);
    assert.throws(() => readBatchInput({ 'campaign-id': Array.from({ length: MAX_TARGETS + 1 }, (_, i) => String(i + 1)), roi: '4' }), (e) => usage(e) && /at most 1000/.test(e.message));
    assert.equal(readBatchInput({ 'campaign-id': Array.from({ length: MAX_TARGETS }, (_, i) => String(i + 1)), roi: '4' }).targets.length, MAX_TARGETS);
});

test('readTargetsFile: a value of its own per campaign, every entry the same field, each value read by the single command\'s reader (numbers and texts alike)', () => {
    const r = readTargetsFile(JSON.stringify([{ campaignId: 1, roi: '4.6' }, { campaignId: '2', roi: 3.5 }]));
    assert.deepEqual([r.field, r.source, r.targets.map((t) => [t.id, t.want.fen])], ['roi', 'file', [[1, 460], [2, 350]]]);
    const b = readTargetsFile(JSON.stringify([{ campaignId: 1, budget: 'unlimited' }, { campaignId: 2, budget: '999999' }]));
    assert.deepEqual(b.targets.map((t) => t.want), [{ unlimited: true, fen: null }, { unlimited: false, fen: 99999900 }]);
    for (const [text, why] of [
        ['not json', 'not JSON'], ['{}', 'not a list'], ['[]', 'empty'], ['[1]', 'not an object'], ['[{"campaignId":1}]', 'no value'], ['[{"campaignId":1,"roi":"4","budget":"350"}]', 'two fields'],
        ['[{"campaignId":1,"roi":"4"},{"campaignId":2,"budget":"350"}]', 'two fields across entries'], ['[{"roi":"4"}]', 'no campaignId'], ['[{"campaignId":1,"roi":"0.01"}]', 'ROI out of the bounds'],
        ['[{"campaignId":1,"roi":"4"},{"campaignId":1,"roi":"5"}]', 'a campaign twice'], ['[{"campaignId":1,"roi":null}]', 'a null value'], ['[{"campaignId":1,"roi":"4","name":"x"}]', 'a field that is not batched'],
        ['[{"campaignId":1,"endTime":"2026-12-31"}]', 'dates are not a batch field here'],
    ]) assert.throws(() => readTargetsFile(text), usage, why);
    assert.throws(() => readTargetsFile('[{"campaignId":1,"roi":"0.01"}]'), (e) => /entry 1/.test(e.message), 'the entry is named');
    assert.deepEqual(BATCH_FIELDS, ['budget', 'roi']);
});

test('readBatchInput, the file form stands alone: --targets-file with --campaign-id, --roi or --budget is refused', () => {
    const text = JSON.stringify([{ campaignId: 1, roi: '4.6' }]);
    assert.equal(readBatchInput({ 'targets-file': 'x.json' }, text).field, 'roi');
    for (const extra of [{ 'campaign-id': '1' }, { roi: '4' }, { budget: '350' }]) assert.throws(() => readBatchInput({ 'targets-file': 'x.json', ...extra }, text), usage, JSON.stringify(extra));
});

test('readGroupSize: 1 to BATCH_MAX, default BATCH_MAX; chunk keeps the order', () => {
    assert.equal(BATCH_MAX, 10);
    assert.equal(readGroupSize({}), BATCH_MAX);
    assert.equal(readGroupSize({ 'group-size': '3' }), 3);
    assert.equal(readGroupSize({ 'group-size': String(BATCH_MAX) }), BATCH_MAX);
    for (const bad of ['0', '11', '-1', '2.5', 'ten', '']) assert.throws(() => readGroupSize({ 'group-size': bad }), usage, bad);
    assert.deepEqual(chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
    assert.deepEqual(chunk([], 3), []);
    assert.deepEqual(chunk([1, 2, 3], 3), [[1, 2, 3]]);
});

test('entryOf: the budget entry is in the page\'s BATCH key order (campaignId, limitDayBudget, campaignDayBudget — the single modal has campaignDayBudget second), unlimited carries no amount, the bid entry is the single entry', () => {
    const fixed = entryOf('budget', budgetBody({ campaignId: 7, fen: 35000 }));
    assert.deepEqual(Object.keys(fixed), ['campaignId', 'limitDayBudget', 'campaignDayBudget']);
    assert.deepEqual(fixed, { campaignId: 7, limitDayBudget: 1, campaignDayBudget: 35000 });
    assert.deepEqual(Object.keys(budgetBody({ campaignId: 7, fen: 35000 }).budgetList[0]), ['campaignId', 'campaignDayBudget', 'limitDayBudget'], 'the single modal\'s order is not the batch\'s');
    const open = entryOf('budget', budgetBody({ campaignId: 7, fen: null }));
    assert.deepEqual([Object.keys(open), open.limitDayBudget, 'campaignDayBudget' in open], [['campaignId', 'limitDayBudget'], ENUM.limitDayBudget.unlimited, false]);
    assert.deepEqual(entryOf('roi', bidBody({ campaignId: 7, roiFen: 460 })), { campaignId: 7, constraintValue: 460 });
    const linked = entryOf('roi', bidBody({ campaignId: 7, roiFen: 460, linked: { fen: 280, ratio: 0.8 } }));
    assert.deepEqual(linked, { campaignId: 7, constraintValue: 460, newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 });
    assert.deepEqual(batchBody('roi', [linked]), { campaignList: [linked] });
    assert.deepEqual(Object.keys(batchBody('budget', [fixed])), [LIST_KEY.budget]);
    assert.throws(() => entryOf('budget', { budgetList: [{}, {}] }));
    assert.throws(() => entryOf('roi', {}));
});

test('cheaperListRead asks the platform for fewer further requests: the rest of the pages, or one search per campaign the first page did not have', () => {
    assert.equal(cheaperListRead({ total: 90, pageSize: 100, missing: 1 }), 'all', 'one page holds the list: nothing further to read');
    assert.equal(cheaperListRead({ total: 150, pageSize: 100, missing: 3 }), 'all', 'one more page against three searches');
    assert.equal(cheaperListRead({ total: 1000, pageSize: 100, missing: 3 }), 'each', 'nine more pages against three searches');
    assert.equal(cheaperListRead({ total: 1000, pageSize: 100, missing: 9 }), 'all', 'nine against nine: the pages (they also settle the not-found ones)');
    assert.equal(cheaperListRead({ total: 0, pageSize: 100, missing: 2 }), 'all', 'an empty list: nothing to search in');
});

test('rowsById keeps an id the list gave twice as two rows, so that the strict row reader can refuse it', () => {
    const m = rowsById([{ campaignId: 1 }, { campaignId: 2 }, { campaignId: 1 }, null, 'x']);
    assert.deepEqual([m.get('1').length, m.get('2').length, m.size], [2, 1, 2]);
});

// ════════ the two registered writes ════════

const budgetEntry = (n, fen = 35000) => ({ campaignId: id(n), limitDayBudget: 1, campaignDayBudget: fen });
const bidEntry = (n, fen = 460, linked = null) => ({ campaignId: id(n), constraintValue: fen, ...(linked ?? {}) });
const linkedOf = { newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 };

test('the batch writes are registered: the single writes\' endpoints, money, run for real once (one campaign per request, W45 / F72), accepted over HTTP once (an acceptance run, one campaign, F74), evidence from the page code', () => {
    assert.deepEqual(BATCH_WRITE_IDS, ['ad.campaign.budget.batch_set', 'ad.campaign.bid.batch_set']);
    for (const [field, single_, key] of [['budget', 'ad.campaign.budget.set', 'budgetList'], ['roi', 'ad.campaign.bid.set', 'campaignList']]) {
        const b = writeEntry(BATCH_WRITE_OF[field]);
        const s = writeEntry(single_);
        assert.deepEqual([b.method, b.path, b.risk, b.undo, b.read, b.keys], [s.method, s.path, s.risk, s.undo, s.read, s.keys], field);
        assert.deepEqual(b.keys, [key]);
        assert.deepEqual(b.live, { date: '2026-10-21', section: 'F72' }, 'the first real batch requests: one campaign each, 2026-10-21 (VALIDATION F72)');
        assert.ok(b.evidence.includes('一个请求里有两个以上计划没验证'), 'the record says what the real run did NOT cover');
        assert.deepEqual(b.http, { date: '2026-10-21', section: 'F74' }, 'accepted over direct HTTP by an acceptance run (one campaign per request), VALIDATION F74');
        assert.equal(b.retired, undefined);
        assert.equal(typeof b.check, 'function');
        assert.ok(/idx@2001181|idx@2015689/.test(b.evidence) && /index\.97c05c49\.js/.test(b.evidence), `${field}: the page code is cited`);
        assert.ok(b.note.includes('没有逐条结果') && b.note.includes('逐条读回'), `${field}: the note says there is no per-campaign verdict`);
    }
    assert.ok(writeEntry('ad.campaign.bid.batch_set').note.includes('出价次数'), 'the bid batch names the irreversible count');
});

test('the batch budget check: 1 to BATCH_MAX entries, each passing the single write\'s rules, no campaign twice, the page\'s keys only', () => {
    const e = writeEntry('ad.campaign.budget.batch_set');
    const bad = (list) => e.check({ budgetList: list });
    assert.equal(bad([budgetEntry(1)]), null);
    assert.equal(bad(Array.from({ length: BATCH_MAX }, (_, i) => budgetEntry(i + 1))), null);
    assert.equal(bad([{ campaignId: id(1), limitDayBudget: 0 }, budgetEntry(2)]), null, 'an unlimited entry carries no amount');
    assert.match(bad([]), /1 to 10 campaigns/);
    assert.match(bad(Array.from({ length: BATCH_MAX + 1 }, (_, i) => budgetEntry(i + 1))), /1 to 10 campaigns/);
    assert.match(bad(undefined), /1 to 10 campaigns/);
    assert.match(bad([budgetEntry(1), budgetEntry(1)]), /campaign 4000000001 twice/);
    assert.match(bad([budgetEntry(1), budgetEntry(2, 29999)]), /^budgetList\[1\]: campaignDayBudget must be from 30000/);
    assert.match(bad([budgetEntry(1), { ...budgetEntry(2), extra: 1 }]), /^budgetList\[1\]: the entry carries extra/);
    assert.match(bad([budgetEntry(1), { campaignId: id(2), limitDayBudget: 0, campaignDayBudget: 30000 }]), /unlimited budget carries no campaignDayBudget/);
    assert.match(bad([budgetEntry(1), 'x']), /entry must be an object/);
    assert.match(bad([{ ...budgetEntry(1), campaignId: 0 }]), /positive whole number/);
});

test('the batch bid check: 1 to BATCH_MAX entries, each with the single write\'s rules (ROI × 100 within 0.1–100, the linked fields all or none), no campaign twice', () => {
    const e = writeEntry('ad.campaign.bid.batch_set');
    const bad = (list) => e.check({ campaignList: list });
    assert.equal(bad([bidEntry(1), bidEntry(2, 460, linkedOf)]), null, 'one plan with the new-customer linkage, one without: each entry is its own');
    assert.equal(bad(Array.from({ length: BATCH_MAX }, (_, i) => bidEntry(i + 1))), null);
    assert.match(bad([]), /1 to 10 campaigns/);
    assert.match(bad(Array.from({ length: BATCH_MAX + 1 }, (_, i) => bidEntry(i + 1))), /1 to 10 campaigns/);
    assert.match(bad([bidEntry(1), bidEntry(1)]), /twice/);
    assert.match(bad([bidEntry(1), bidEntry(2, 9)]), /^campaignList\[1\]: constraintValue/);
    assert.match(bad([bidEntry(1), bidEntry(2, 10001)]), /^campaignList\[1\]: constraintValue/);
    assert.match(bad([bidEntry(1, 460, { newCustomerFlag: 1 })]), /all of newCustomerFlag, newCustomerConstraintValue, newCustomerBidRatio or none/);
    assert.match(bad([{ ...bidEntry(1), liveQuickFlag: 1 }]), /the entry carries liveQuickFlag/);
});

test('the entry rules are the single writes\' own: the same problem text for the same entry, one source (the single checks keep refusing a list of two)', () => {
    const pairs = [
        ['ad.campaign.budget.set', 'ad.campaign.budget.batch_set', 'budgetList', [{ campaignId: id(1), limitDayBudget: 1, campaignDayBudget: 29999 }, { campaignId: id(1), limitDayBudget: 2 }, { campaignId: -1, limitDayBudget: 1, campaignDayBudget: 30000 },
            { campaignId: id(1), limitDayBudget: 1, campaignDayBudget: 30000.5 }, { campaignId: id(1), limitDayBudget: 1, campaignDayBudget: 99999901 }, { campaignId: id(1), limitDayBudget: 1, campaignDayBudget: 30000, x: 1 }]],
        ['ad.campaign.bid.set', 'ad.campaign.bid.batch_set', 'campaignList', [{ campaignId: id(1), constraintValue: 9 }, { campaignId: id(1), constraintValue: 350.5 }, { campaignId: id(1), constraintValue: 350, newCustomerFlag: 2, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 },
            { campaignId: id(1), constraintValue: 350, newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 2 }, { campaignId: id(1), constraintValue: 350, newCustomerFlag: 1, newCustomerConstraintValue: 9, newCustomerBidRatio: 0.8 }]],
    ];
    for (const [one, many, key, entries] of pairs) {
        for (const x of entries) {
            const a = writeEntry(one).check({ [key]: [x] });
            const b = writeEntry(many).check({ [key]: [x] });
            assert.ok(a && b, JSON.stringify(x));
            assert.equal(b, `${key}[0]: ${a}`, JSON.stringify(x));
        }
        assert.match(writeEntry(one).check({ [key]: [entries[0], entries[0]] }), /exactly one campaign/, 'the single write still takes exactly one');
    }
});

test('assertWriteRequest: a batch body goes only as the batch write, a one-entry body as either; the other path, a stray key or a continue flag is refused', () => {
    const budget = { budgetList: [budgetEntry(1), budgetEntry(2), budgetEntry(3)] };
    assert.equal(assertWriteRequest(post(W.budget, budget), 'ad.campaign.budget.batch_set').id, 'ad.campaign.budget.batch_set');
    assert.throws(() => assertWriteRequest(post(W.budget, budget), 'ad.campaign.budget.set'), refused, 'the single write takes one');
    assert.equal(assertWriteRequest(post(W.budget, { budgetList: [budgetEntry(1)] }), 'ad.campaign.budget.set').id, 'ad.campaign.budget.set');
    assert.equal(assertWriteRequest(post(W.budget, { budgetList: [budgetEntry(1)] }), 'ad.campaign.budget.batch_set').id, 'ad.campaign.budget.batch_set', 'a batch of one is a batch');
    assert.throws(() => assertWriteRequest(post(W.bid, budget), 'ad.campaign.budget.batch_set'), refused, 'the other path');
    assert.throws(() => assertWriteRequest(post(W.budget, { ...budget, ignoreWarning: true }), 'ad.campaign.budget.batch_set'), refused, 'a stray body key');
    const bid = { campaignList: [bidEntry(1), bidEntry(2, 500, linkedOf)] };
    assert.equal(assertWriteRequest(post(W.bid, bid), 'ad.campaign.bid.batch_set').id, 'ad.campaign.bid.batch_set');
    assert.throws(() => assertWriteRequest(post(W.bid, bid), 'ad.campaign.bid.set'), refused);
    assert.throws(() => assertWriteRequest(post(W.budget, bid), 'ad.campaign.bid.batch_set'), refused);
    assert.throws(() => assertWriteRequest(post(W.bid, { campaignList: Array.from({ length: BATCH_MAX + 1 }, (_, i) => bidEntry(i + 1)) }), 'ad.campaign.bid.batch_set'), refused, 'more than the tool\'s limit');
});

// ════════ the flow: stop rules, with hand-made hooks ════════

/** A flow over `n` objects whose requests are applied to `world` (id → value); `send` and `readAfter` are the test's. */
function flow({ n = 25, size = 10, execute = true, plan = false, world = new Map(), applies = (group) => group.forEach((r) => world.set(r.t.id, r.change.entry.v)), answer = () => ({ env: { ok: true, success: true, code: 0, message: 'ok' }, data: {} }),
    sends = [], settle, sleep = async () => {}, maxGroups, verdict = () => ({ change: { entry: { v: 1 }, requested: { v: 1 } } }) } = {}) {
    const targets = Array.from({ length: n }, (_, i) => ({ kind: 'k', id: i + 1 }));
    return runBatchPlan({
        targets, execute, plan, groupSize: size, maxGroups, settle, sleep,
        preview: () => ({ v: 1 }),
        readBefore: async (t) => ({ was: world.get(t.id) ?? 0 }),
        judge: (t, before) => verdict(t, before),
        buildRequest: (group) => post(W.budget, { budgetList: group.map((r) => ({ campaignId: r.t.id, limitDayBudget: 1, campaignDayBudget: 30000 + r.t.id })) }),
        send: async (request, group) => {
            sends.push(group.map((r) => r.t.id));
            const a = answer(group, sends.length);
            if (a instanceof Error) {
                if (!a.requestNotSent) applies(group, sends.length);      // a connection that died after the request went out may have applied it; one that never left did not
                throw a;
            }
            applies(group, sends.length);
            return a;
        },
        readAfter: async (t) => ({ id: t.id, observed: { v: world.get(t.id) ?? 0 } }),
    });
}

test('flow: n objects go out in groups of the given size, in order, each group one request; every object is read back on its own and the run is clean', async () => {
    const sends = [];
    const r = await flow({ sends });
    assert.deepEqual(sends.map((s) => s.length), [10, 10, 5]);
    assert.deepEqual(sends.flat(), Array.from({ length: 25 }, (_, i) => i + 1));
    assert.ok(r.items.every((it) => it.outcome === 'VERIFIED_SUCCESS'), 'every object');
    assert.deepEqual(r.items.map((it) => it.group), [...Array(10).fill(1), ...Array(10).fill(2), ...Array(5).fill(3)]);
    assert.deepEqual(r.groups.map((g) => [g.group, g.campaigns, g.status]), [[1, 10, 'sent'], [2, 10, 'sent'], [3, 5, 'sent']]);
    assert.equal(r.stopped, null);
    assert.equal(batchExitCode(r), 0);
    assert.deepEqual(r.groups[0].request.body.budgetList[0], { campaignId: 1, limitDayBudget: 1, campaignDayBudget: 30001 }, 'the group shows the request that was sent');
});

test('flow: a group the platform refuses as a whole fails its objects and STOPS: the groups after it are not sent', async () => {
    const sends = [];
    const world = new Map();
    const r = await flow({ sends, world, applies: (group, k) => { if (k !== 2) group.forEach((x) => world.set(x.t.id, x.change.entry.v)); }, answer: (g, k) => (k === 2 ? { env: { ok: false, success: false, code: 100100, message: '计划状态不允许操作' }, data: null } : { env: { ok: true, success: true, code: 0, message: 'ok' }, data: {} }) });
    assert.equal(sends.length, 2, 'the third request is never sent');
    assert.deepEqual(r.items.map((it) => it.outcome), [...Array(10).fill('VERIFIED_SUCCESS'), ...Array(10).fill('FAILED'), ...Array(5).fill('FAILED')]);
    assert.match(r.items[10].detail, /the platform said no to the request of this group \(计划状态不允许操作\); the read-back shows it did not take effect/);
    assert.ok(r.items[10].readBack && r.items[10].readBack.mismatched.length === 1, 'a refusal is read back too: a "no" is not known to mean that none of it applied');
    assert.equal(r.items[10].notSent, undefined, 'a refused request WAS sent');
    assert.equal(r.items[20].notSent, true);
    assert.match(r.items[20].detail, /not sent: the run stopped earlier \(BATCH_STOPPED\)/);
    assert.deepEqual(r.groups.map((g) => g.status), ['sent', 'refused', 'not sent']);
    assert.equal(r.stopped.code, 'BATCH_STOPPED');
    assert.match(r.stopped.message, /request 2 was refused by the platform as a whole/);
    assert.equal(batchExitCode(r), 1);
});

test('flow: an ok answer that changed nothing is not a success: ACCEPTED_UNVERIFIED for the group, and the run stops (a clean answer is not a result)', async () => {
    const sends = [];
    const r = await flow({ sends, applies: () => {} });
    assert.equal(sends.length, 1);
    assert.ok(r.items.slice(0, 10).every((it) => it.outcome === 'ACCEPTED_UNVERIFIED' && it.readBack.mismatched[0].field === 'v'));
    assert.ok(r.items.slice(10).every((it) => it.outcome === 'FAILED' && it.notSent === true));
    assert.match(r.stopped.message, /10 of 10 campaigns are not read back as asked \(ACCEPTED_UNVERIFIED\)/);
    assert.ok(r.items.slice(0, 10).every((it) => it.recheck === undefined), 'no recheck hook given');
});

test('flow: a group that applied only some of its objects keeps the ones that took and stops at the others', async () => {
    const world = new Map();
    const sends = [];
    const r = await flow({ sends, world, applies: (group) => group.slice(0, 4).forEach((x) => world.set(x.t.id, 1)) });
    assert.deepEqual(r.items.slice(0, 10).map((it) => it.outcome), [...Array(4).fill('VERIFIED_SUCCESS'), ...Array(6).fill('ACCEPTED_UNVERIFIED')]);
    assert.equal(sends.length, 1);
    assert.equal(r.summary.overall, 'UNCERTAIN');
    assert.match(r.stopped.message, /6 of 10 campaigns are not read back as asked/);
});

test('flow: a request that got no answer is read back and NEVER re-sent: applied → OBSERVED_DESIRED_STATE, not → INDETERMINATE; the run stops', async () => {
    for (const apply of [true, false]) {
        const world = new Map();
        const sends = [];
        const boom = Object.assign(new Error('socket hang up'), { code: 'OUTCOME_UNKNOWN', exitCode: 1 });
        const r = await flow({ sends, world, answer: () => boom, applies: (group) => { if (apply) group.forEach((x) => world.set(x.t.id, 1)); } });
        assert.equal(sends.length, 1, 'sent once');
        const want = apply ? 'OBSERVED_DESIRED_STATE' : 'INDETERMINATE';
        assert.ok(r.items.slice(0, 10).every((it) => it.outcome === want), want);
        assert.match(r.items[0].detail, apply ? /took effect/ : /do not re-send/);
        assert.ok(r.items.slice(10).every((it) => it.notSent === true));
        assert.equal(r.groups[0].status, 'no answer');
        assert.equal(r.stopped, boom, 'a hard stop is the error itself');
        assert.equal(batchExitCode(r), 1);
    }
});

test('flow: a request that was not sent (the guard refused it) fails its group as not sent and stops', async () => {
    const sends = [];
    const refusal = Object.assign(new Error('the request is not the registered write'), { code: 'WRITE_GUARD', requestNotSent: true, exitCode: 2 });
    const r = await flow({ sends, answer: () => refusal });
    assert.ok(r.items.every((it) => it.outcome === 'FAILED' && it.notSent === true));
    assert.equal(r.items[0].detail, 'the request is not the registered write');
    assert.deepEqual(r.groups.map((g) => g.status), ['not sent', 'not sent', 'not sent']);
    assert.equal(r.stopped.code, 'BATCH_STOPPED');
    assert.equal(r.summary.wroteToPlatform, false);
});

test('flow: the settle wait is once per group, not once per object (a read that lags is read again, the write never)', async () => {
    const sleeps = [];
    const sends = [];
    const world = new Map();
    const reads = new Map();
    // the read-back shows the old value for the first two reads of each object
    const targets = Array.from({ length: 12 }, (_, i) => ({ kind: 'k', id: i + 1 }));
    const r = await runBatchPlan({
        targets, execute: true, groupSize: 10, settle: { attempts: 3, delayMs: 2000 }, sleep: async (ms) => { sleeps.push(ms); },
        preview: () => ({}), readBefore: async () => ({}), judge: () => ({ change: { entry: {}, requested: { v: 1 } } }),
        buildRequest: (g) => post(W.budget, { budgetList: g.map((x) => ({ campaignId: x.t.id, limitDayBudget: 1, campaignDayBudget: 30000 })) }),
        send: async (request, group) => { sends.push(group.length); group.forEach((x) => world.set(x.t.id, 1)); return { env: { ok: true, success: true, code: 0, message: 'ok' }, data: {} }; },
        readAfter: async (t) => { reads.set(t.id, (reads.get(t.id) ?? 0) + 1); return { id: t.id, observed: { v: reads.get(t.id) > 2 ? world.get(t.id) : 0 } }; },
    });
    assert.deepEqual(sends, [10, 2]);
    assert.deepEqual(sleeps, [2000, 2000, 2000, 2000], 'two waits for each of the two groups — not twenty-four');
    assert.ok(r.items.every((it) => it.outcome === 'VERIFIED_SUCCESS' && it.readBack.reads === 3));
});

test('flow: a lag that outlasts the settle budget is judged on the last read: not at the value → ACCEPTED_UNVERIFIED, the run stops', async () => {
    const sleeps = [];
    const r = await runBatchPlan({
        targets: [{ kind: 'k', id: 1 }, { kind: 'k', id: 2 }, { kind: 'k', id: 3 }], execute: true, groupSize: 2, settle: { attempts: 2, delayMs: 5 }, sleep: async (ms) => { sleeps.push(ms); },
        preview: () => ({}), readBefore: async () => ({}), judge: () => ({ change: { entry: {}, requested: { v: 1 } } }),
        buildRequest: (g) => post(W.budget, { budgetList: g.map((x) => ({ campaignId: x.t.id, limitDayBudget: 1, campaignDayBudget: 30000 })) }),
        send: async () => ({ env: { ok: true, success: true, code: 0, message: 'ok' }, data: {} }), readAfter: async (t) => ({ id: t.id, observed: { v: 0 } }),
    });
    assert.deepEqual(sleeps, [5, 5]);
    assert.deepEqual(r.items.map((it) => it.outcome), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED', 'FAILED']);
    assert.equal(r.items[0].readBack.reads, 3);
});

test('flow: a read-back that fails keeps the object accepted-but-unverified; a stop condition during the reads ends the run', async () => {
    const world = new Map();
    const r = await flow({ n: 3, size: 3, world, applies: (g) => g.forEach((x) => world.set(x.t.id, 1)) });
    assert.ok(r.items.every((it) => it.outcome === 'VERIFIED_SUCCESS'));
    const hard = Object.assign(new Error('the browser went away'), { code: 'CDP_CLOSED', exitCode: 1 });
    let n = 0;
    const r2 = await runBatchPlan({
        targets: Array.from({ length: 4 }, (_, i) => ({ kind: 'k', id: i + 1 })), execute: true, groupSize: 2, preview: () => ({}), readBefore: async () => ({}), judge: () => ({ change: { entry: {}, requested: { v: 1 } } }),
        buildRequest: (g) => post(W.budget, { budgetList: g.map((x) => ({ campaignId: x.t.id, limitDayBudget: 1, campaignDayBudget: 30000 })) }),
        send: async () => ({ env: { ok: true, success: true, code: 0, message: 'ok' }, data: {} }),
        readAfter: async (t) => { n += 1; if (t.id === 2) throw hard; return { id: t.id, observed: { v: 1 } }; },
    });
    assert.equal(r2.items[0].outcome, 'VERIFIED_SUCCESS');
    assert.equal(r2.items[1].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r2.items[1].detail, /read-back failed \(the browser went away\)/);
    assert.ok(r2.items.slice(2).every((it) => it.notSent === true));
    assert.equal(r2.stopped, hard);
    assert.equal(n, 2, 'no more reads after the stop');
});

test('flow: before the run — already at the value and a state conflict are decided without a send; a read that fails fails only that object; the groups are cut from what is left', async () => {
    const sends = [];
    const r = await flow({
        n: 14, size: 5, sends, world: new Map(),
        verdict: (t) => (t.id === 2 ? { atDesired: true } : t.id === 3 ? { conflict: 'the plan is 放量投放' } : { change: { entry: { v: 1 }, requested: { v: 1 } } }),
    });
    assert.deepEqual(sends.map((s) => s.length), [5, 5, 2], '12 objects need a change, 5 to a request');
    assert.equal(r.items[1].outcome, 'NO_CHANGE_NEEDED');
    assert.equal(r.items[2].outcome, 'STATE_CONFLICT');
    assert.match(r.items[2].detail, /nothing was sent: the plan is 放量投放/);
    assert.equal(r.items[1].group, undefined);
    assert.equal(r.items[0].group, 1);
    const targets = [{ kind: 'k', id: 1 }, { kind: 'k', id: 2 }];
    const r2 = await runBatchPlan({
        targets, execute: true, groupSize: 5, preview: () => ({}), readBefore: async (t) => { if (t.id === 1) throw new Error('the detail answered something else'); return {}; },
        judge: () => ({ change: { entry: { v: 1 }, requested: { v: 1 } } }), buildRequest: (g) => post(W.budget, { budgetList: g.map((x) => ({ campaignId: x.t.id, limitDayBudget: 1, campaignDayBudget: 30000 })) }),
        send: async () => ({ env: { ok: true, success: true, code: 0, message: 'ok' }, data: {} }), readAfter: async (t) => ({ id: t.id, observed: { v: 1 } }),
    });
    assert.deepEqual(r2.items.map((it) => [it.outcome, it.notSent === true]), [['FAILED', true], ['VERIFIED_SUCCESS', false]]);
    assert.match(r2.items[0].detail, /the current state could not be read \(the detail answered something else\)/);
});

test('flow: a plan reads and judges and sends nothing; a preview reads nothing; an acceptance run that would make two requests is refused after the reads and before any send', async () => {
    const sends = [];
    const seenReads = [];
    const common = { targets: Array.from({ length: 12 }, (_, i) => ({ kind: 'k', id: i + 1 })), groupSize: 10, preview: () => ({ v: 1 }),
        readBefore: async (t) => { seenReads.push(t.id); return {}; }, judge: () => ({ change: { entry: { v: 1 }, requested: { v: 1 } } }),
        buildRequest: (g) => post(W.budget, { budgetList: g.map((x) => ({ campaignId: x.t.id, limitDayBudget: 1, campaignDayBudget: 30000 })) }),
        send: async () => { sends.push(1); throw new Error('nothing may be sent'); }, readAfter: async () => { throw new Error('no read-back without a send'); } };
    const plan = await runBatchPlan({ ...common, execute: false, plan: true });
    assert.deepEqual([sends.length, seenReads.length, plan.items.every((it) => it.outcome === 'PREVIEW'), plan.groups.map((g) => g.status)], [0, 12, true, ['planned', 'planned']]);
    assert.match(plan.items[0].detail, /would be sent in request 1 of 2/);
    assert.deepEqual(plan.groups[0].request.body.budgetList.length, 10);
    seenReads.length = 0;
    const preview = await runBatchPlan({ ...common, execute: false, plan: false });
    assert.deepEqual([seenReads.length, preview.summary.overall, preview.groups.map((g) => g.status)], [0, 'PREVIEW_ONLY', ['preview', 'preview']]);
    await assert.rejects(() => runBatchPlan({ ...common, execute: true, maxGroups: 1 }), (e) => usage(e) && /ONE request/.test(e.message));
    assert.equal(sends.length, 0);
    assert.deepEqual(requestView(post(W.budget, { a: 1 })), { method: 'POST', url: 'https://ark.xiaohongshu.com/api/edith/ad/campaign/update/budget', body: { a: 1 } });
    await assert.rejects(() => runBatchPlan({ ...common, execute: true, groupSize: 0 }), /groupSize/);
});

// ════════ the command, against a simulated platform ════════

const r2Detail = (o = {}) => ({
    marketingTarget: 3, optimizeTarget: 83, ecomBizSpuId: 'spu-001', limitDayBudget: 1, campaignDayBudget: 30000, constraintValue: 350, startTime: '2026-10-01', expireTime: '2919-01-01',
    qcpxFlag: 2, newCustomerFlag: 2, enableManualSelectNote: 0, excludeNoteIds: [], photoFillInfo: [], aigcMaterialList: [], ...o,
});
const stdConfig = (o = {}) => ({
    campaignName: 'SECRET-PLAN-NAME', marketingTarget: 3, placement: 4, deliveryMode: 1, optimizeTarget: 17, biddingStrategy: 7, constraintType: 17, constraintValue: 350,
    limitDayBudget: 1, campaignDayBudget: 50000, startTime: '2026-10-01', expireTime: '2026-12-31', qcpxFlag: 2, newCustomerFlag: 2, fusionAdType: 0, ...o,
});
const listRow = (n, o = {}) => ({ campaignId: id(n), campaignName: 'SECRET-PLAN-NAME', campaignEnable: 0, campaignFilterState: 2, biddingConstraint: 7, limitDayBudget: 1, originCampaignDayBudget: 30000, fusionAdType: 0, ...o });
const FLAGS_ON = { [FLAGS.unlimitedBudget]: true, [FLAGS.r2NewCustomer]: true, [FLAGS.personalizedRatio]: false, [FLAGS.r2Qcpx]: true, [FLAGS.standardQcpx]: true };

/**
 * The simulated platform: plans 1..n (detail by id), list rows (paged, filterable by id), `fillers` more list rows with LOWER ids (so the plans are not on the first page), the feature flags and the
 * two batch endpoints. `mode` decides what a batch does: 'apply' (default), 'ignore' (ok, nothing changes), { only: k } (applies the first k entries of the request), 'moves' (applies it and moves
 * qcpxFlag unasked), 'throw' (applies it and then the connection dies); `lag` shows the old config for that many detail reads after a write; `pageClamp` gives fewer rows per page than asked.
 */
function platform({ n = 3, kind = 'r2', detailOf = {}, rowOf = {}, flags = FLAGS_ON, mode = 'apply', answer, lag = 0, fillers = 0, hidden = [], pageClamp, stray = false, totalOf, afterWrite, shifted = false } = {}) {
    const st = { plans: new Map(), rows: new Map(), writes: [], lists: [], details: [], flagAsks: [], users: 0, old: new Map(), stale: new Map(), order: [] };
    for (let i = 1; i <= n; i += 1) {
        st.plans.set(String(id(i)), kind === 'r2' ? r2Detail(detailOf[i]) : stdConfig({ campaignId: id(i), ...detailOf[i] }));
        // the 预算 cell shows originCampaignDayBudget, which the page keeps in step with the plan's own budget
        st.rows.set(String(id(i)), listRow(i, { originCampaignDayBudget: st.plans.get(String(id(i))).campaignDayBudget, ...rowOf[i] }));
    }
    for (let k = 0; k < fillers; k += 1) st.rows.set(String(id(-100000 + k)), listRow(-100000 + k));
    const apply = (e, path_) => {
        const p = st.plans.get(String(e.campaignId));
        if (!p) return;
        st.old.set(String(e.campaignId), { ...p });
        st.stale.set(String(e.campaignId), lag);
        if (path_ === W.budget) {
            p.limitDayBudget = e.limitDayBudget;
            if ('campaignDayBudget' in e) p.campaignDayBudget = e.campaignDayBudget;
        } else {
            p.constraintValue = e.constraintValue;
            if ('newCustomerFlag' in e) Object.assign(p, { newCustomerFlag: e.newCustomerFlag, newCustomerConstraintValue: e.newCustomerConstraintValue, newCustomerBidRatio: e.newCustomerBidRatio });
        }
        if (mode === 'moves') p.qcpxFlag = 1;
    };
    const handler = (r) => {
        if (r.pathname === LIST) {
            st.lists.push(r.body);
            const here = (r.body.creationType === 3) === (kind === 'r2');
            let rows = here ? [...st.rows.entries()].filter(([k]) => !hidden.includes(k)).sort((a, b) => Number(a[0]) - Number(b[0])).map(([, v]) => v) : [];
            if (r.body.id !== undefined) rows = stray ? rows.slice(0, 1) : rows.filter((x) => x.campaignId === r.body.id);       // 'stray': the platform ignores the id filter and answers another campaign
            const size = Math.min(r.body.page.pageSize, pageClamp ?? Infinity);
            const at = (r.body.page.pageIndex - 1) * size;
            // 'shifted': from page 2 on the list repeats the last row of the page before and leaves out its own last row (an insert while it is being paged), the total still adds up
            const page = shifted && r.body.page.pageIndex >= 2 && r.body.id === undefined ? [rows[at - 1], ...rows.slice(at, at + size - 1)] : rows.slice(at, at + size);
            return ok({ dataList: page, totalCount: totalOf ? totalOf(rows.length) : rows.length, totalPage: Math.ceil(rows.length / size), pageNum: r.body.page.pageIndex, pageSize: size });
        }
        if (r.pathname === R2D || r.pathname === STD) {
            const mine = r.pathname === R2D ? kind === 'r2' : kind === 'standard';
            if (!mine) return { code: 100163, success: false, msg: '不支持该计划查询', data: null };
            const cid = String(r.pathname === R2D ? r.body.campaignId : r.query?.campaignId);
            st.details.push(cid);
            st.order.push(`detail ${cid}`);
            const p = st.plans.get(cid);
            if (!p) return { code: 100163, success: false, msg: '不支持该计划查询', data: null };
            const left = st.stale.get(cid) ?? 0;
            const shown = left > 0 ? st.old.get(cid) : p;
            if (left > 0) st.stale.set(cid, left - 1);
            return ok(r.pathname === R2D ? { detailData: { ...shown } } : { baseConfig: { ...shown }, targetConfig: {}, creativityConfig: {} });
        }
        if (r.pathname === WL) {
            st.flagAsks.push(r.body.checkNameList);
            return ok(Object.fromEntries(r.body.checkNameList.map((nm) => [nm, flags[nm] === true])));
        }
        if (r.pathname === USER) { st.users += 1; return ok({ isFriendlySeller: true }); }
        if (r.pathname === W.budget || r.pathname === W.bid) {
            st.writes.push({ path: r.pathname, body: r.body, rawBody: r.rawBody, method: r.method });
            st.order.push(`write ${st.writes.length}`);
            const list = r.body.budgetList ?? r.body.campaignList;
            if (mode !== 'ignore') list.forEach((e, i) => { if (typeof mode !== 'object' || i < mode.only) apply(e, r.pathname); });
            if (afterWrite) afterWrite(st.writes.length, st);        // somebody else changes a plan once this write has landed
            if (mode === 'throw') throw new Error('socket hang up');
            return answer ?? ok({});
        }
        throw new Error(`unexpected request ${r.method} ${r.pathname}`);
    };
    return { st, handler };
}
const run = async (opts, cfg, ctxOver = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    Object.assign(h.ctx, ctxOver);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st, items: out.result.items };
};
const ids = (n) => Array.from({ length: n }, (_, i) => String(id(i + 1))).join(',');
const kinds = (h) => h.seen.map((s) => (s.pathname === LIST ? 'list' : s.pathname === WL ? 'flags' : s.pathname === R2D || s.pathname === STD ? 'detail' : s.pathname === W.budget || s.pathname === W.bid ? 'write' : s.pathname));

test('a preview reads nothing and sends nothing: every row has its entry, the requests are shown by group in the page\'s key order', async () => {
    const h = harness(() => { throw new Error('nothing may be requested'); });
    const out = await cmd.run({ 'campaign-id': ids(25), budget: '350' }, h.ctx);
    assert.deepEqual([h.seen.length, h.notes, out.exitCode, out.result.executed, out.result.plan], [0, [], 0, false, false]);
    assert.equal(out.result.summary.overall, 'PREVIEW_ONLY');
    assert.deepEqual(out.result.groups.map((g) => [g.group, g.campaigns, g.status]), [[1, 10, 'preview'], [2, 10, 'preview'], [3, 5, 'preview']]);
    assert.deepEqual(Object.keys(out.result.items[0].entry), ['campaignId', 'limitDayBudget', 'campaignDayBudget']);
    assert.deepEqual(out.result.groups[2].request.body.budgetList.map((e) => e.campaignId), [21, 22, 23, 24, 25].map(id));
    assert.equal(out.result.groups[0].request.url, 'https://ark.xiaohongshu.com/api/edith/ad/campaign/update/budget');
    assert.deepEqual([out.result.write.id, out.result.field, out.result.kind, out.result.source, out.result.campaigns, out.result.groupSize, out.result.budget], ['ad.campaign.budget.batch_set', 'budget', 'r2', 'flags', 25, 10, '350.00']);
    assert.ok(out.result.units && out.result.rules.length >= 1);
    assert.match(out.result.note, /--plan reads and judges/);
    const roi = await cmd.run({ 'campaign-id': ids(2), roi: '4.6', 'group-size': '1' }, h.ctx);
    assert.deepEqual(roi.result.groups.map((g) => g.request.body.campaignList.length), [1, 1]);
    assert.equal(roi.result.write.id, 'ad.campaign.bid.batch_set');
});

test('--plan: the list once, the flags once, the detail of each campaign — and nothing sent; already-at-the-value, a 放量投放 plan, a deleted one and one that is not in the list are decided and left out of the groups', async () => {
    const { r, h, st, out } = await run({ 'campaign-id': ids(8), roi: '4.6', plan: true }, {
        n: 8, detailOf: { 2: { constraintValue: 460 }, 6: { newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 } },
        rowOf: { 3: { biddingConstraint: 3 }, 4: { campaignFilterState: 9 }, 5: { fusionAdType: 1 } }, hidden: [String(id(7))],
    });
    assert.equal(st.writes.length, 0, 'a plan sends nothing');
    assert.deepEqual(kinds(h).filter((k) => k === 'list' || k === 'flags').sort(), ['flags', 'list'], 'each read once');
    assert.deepEqual(st.details, [1, 2, 3, 5, 6, 8].map((n) => String(id(n))), 'the detail of every campaign the list has and that is not 已删除 — the 放量投放 and 组合投放 rules are judged on it, as in the single command; a deleted and a missing campaign are not read');
    assert.equal(out.exitCode, 0);
    const by = Object.fromEntries(r.items.map((it) => [it.targetId, it]));
    assert.equal(by[id(1)].outcome, 'PREVIEW');
    assert.equal(by[id(2)].outcome, 'NO_CHANGE_NEEDED');
    assert.match(by[id(3)].detail, /放量投放/);
    assert.match(by[id(4)].detail, /已删除/);
    assert.match(by[id(5)].detail, /组合投放/);
    assert.match(by[id(7)].detail, /not in the 简单投 list/);
    assert.equal(by[id(8)].outcome, 'PREVIEW');
    assert.deepEqual(by[id(1)].entry, { campaignId: id(1), constraintValue: 460 });
    assert.deepEqual(Object.keys(by[id(6)].entry), ['campaignId', 'constraintValue', 'newCustomerFlag', 'newCustomerConstraintValue', 'newCustomerBidRatio'], 'a plan with 新客快投 on carries the linked bid');
    assert.equal(by[id(6)].entry.newCustomerFlag, 1);
    assert.deepEqual(r.groups.map((g) => [g.campaigns, g.ids]), [[3, [String(id(1)), String(id(6)), String(id(8))]]]);
    assert.deepEqual(r.summary.counts.PREVIEW, 3);
    assert.deepEqual([r.executed, r.plan], [false, true]);
    assert.match(by[id(1)].detail, /would be sent in request 1 of 1/);
    assert.equal(r.groups[0].request.body.campaignList.length, 3);
    assert.equal(JSON.stringify(r).includes('SECRET-PLAN-NAME'), false, 'no plan name in the result');
});

test('--execute ROI for 25 campaigns: three requests of 10, 10 and 5; every campaign read back on its own; one process\'s worth of reads (the list once, the flags once)', async () => {
    const { r, h, st, out } = await run({ 'campaign-id': ids(25), roi: '4.6', execute: true }, { n: 25 });
    assert.equal(out.exitCode, 0);
    assert.deepEqual(st.writes.map((w) => w.body.campaignList.length), [10, 10, 5]);
    assert.deepEqual(st.writes[0].body.campaignList[0], { campaignId: id(1), constraintValue: 460 });
    assert.ok(r.items.every((it) => it.outcome === 'VERIFIED_SUCCESS' && it.readBack.matched.includes('constraintValue') && it.readBack.mismatched.length === 0));
    assert.deepEqual(r.summary.counts.VERIFIED_SUCCESS, 25);
    assert.equal(r.stopped, null);
    // the reads: the list once and the flags once for the run; each campaign's detail for the plan, its list row and detail AGAIN right before its request, and its detail after = 25 × 3 + 25, plus the 3 writes
    assert.equal(kinds(h).filter((k) => k === 'list').length, 1 + 25, 'the first pages, then one search per campaign right before its request');
    assert.equal(kinds(h).filter((k) => k === 'flags').length, 1);
    assert.equal(h.seen.length, 1 + 1 + 25 + 25 + 25 + 25 + 3);
    // every campaign is read for the plan; then, per group: its campaigns read again, the write, its campaigns read back
    const order = st.order;
    const details = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => `detail ${id(a + i)}`);
    assert.deepEqual(order.slice(0, 25), details(1, 25));
    assert.deepEqual(order.slice(25, 35), details(1, 10), 'group 1 is read again');
    assert.equal(order[35], 'write 1');
    assert.deepEqual(order.slice(36, 46), details(1, 10));
    assert.deepEqual(order.slice(46, 56), details(11, 20), 'group 2 is read again after group 1 is read back, right before its own request');
    assert.equal(order[56], 'write 2');
    assert.equal(order[order.length - 6], 'write 3');
    assert.deepEqual(r.groups.map((g) => [g.group, g.campaigns, g.status, g.answer.ok]), [[1, 10, 'sent', true], [2, 10, 'sent', true], [3, 5, 'sent', true]]);
    assert.equal(r.items[0].undo, `xhs campaign-edit --campaign-id ${id(1)} --roi 3.50 --execute`);
    assert.deepEqual(r.items[0].state.roi, { before: 350, after: 460, unit: 'ROI × 100' });
    assert.deepEqual([...st.plans.values()].map((p) => p.constraintValue), Array(25).fill(460));
    assert.equal(h.sleeps.length, 0, 'no lag, no wait');
    assert.ok(h.notes.some((m) => /^\[WRITE\] 25 campaign\(s\), 10 to a request/.test(m)));
    assert.equal(h.notes.some((m) => /HTTP-WRITE/.test(m)), false, 'the page transport says nothing about HTTP');
    assert.equal(JSON.stringify(r).includes('SECRET-PLAN-NAME'), false);
});

test('--execute: a campaign already at the value is NOT sent (a bid change counts toward the 赔付 rule and cannot be taken back); the groups are cut from the rest', async () => {
    const detailOf = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [n, { constraintValue: 460 }]));
    const { r, st } = await run({ 'campaign-id': ids(14), roi: '4.6', execute: true, 'group-size': '5' }, { n: 14, detailOf });
    assert.deepEqual(st.writes.map((w) => w.body.campaignList.map((e) => e.campaignId)), [[6, 7, 8, 9, 10].map(id), [11, 12, 13, 14].map(id)]);
    assert.deepEqual(r.items.slice(0, 5).map((it) => it.outcome), Array(5).fill('NO_CHANGE_NEEDED'));
    assert.deepEqual(r.summary.counts, { ...r.summary.counts, NO_CHANGE_NEEDED: 5, VERIFIED_SUCCESS: 9 });
    const none = await run({ 'campaign-id': ids(3), roi: '3.5', execute: true }, { n: 3 });
    assert.deepEqual([none.st.writes.length, none.out.exitCode, none.r.summary.overall, none.r.groups.length], [0, 0, 'NO_CHANGE', 0], 'nothing to change: nothing sent, a clean exit');
});

test('--execute budget: 简单投 and 标准投, the page\'s batch key order on the wire; 不限预算 asks the flag once and a campaign without it is refused', async () => {
    const r2 = await run({ 'campaign-id': ids(12), budget: '350', execute: true }, { n: 12 });
    assert.deepEqual(r2.st.writes.map((w) => w.body.budgetList.length), [10, 2]);
    assert.equal(r2.st.writes[0].rawBody, JSON.stringify({ budgetList: Array.from({ length: 10 }, (_, i) => ({ campaignId: id(i + 1), limitDayBudget: 1, campaignDayBudget: 35000 })) }));
    assert.ok(r2.items.every((it) => it.outcome === 'VERIFIED_SUCCESS'));
    assert.deepEqual(r2.st.flagAsks, [], 'a fixed budget needs no flag');
    assert.deepEqual([...r2.st.plans.values()].map((p) => p.campaignDayBudget), Array(12).fill(35000));
    const std = await run({ 'campaign-id': ids(3), budget: '350', kind: 'standard', execute: true }, { n: 3, kind: 'standard' });
    assert.deepEqual(std.st.writes.map((w) => w.body.budgetList.length), [3]);
    assert.ok(std.items.every((it) => it.outcome === 'VERIFIED_SUCCESS'));
    assert.equal(std.st.lists[0].creationType, undefined, 'the 标准投 list has no creationType');
    const unl = await run({ 'campaign-id': ids(3), budget: 'unlimited', execute: true }, { n: 3 });
    assert.deepEqual(unl.st.flagAsks, [['wind_r2_unlimited_budget']], 'the flag is asked once for the whole run');
    assert.deepEqual(unl.st.writes[0].body.budgetList.map((e) => e), [1, 2, 3].map((n) => ({ campaignId: id(n), limitDayBudget: 0 })));
    assert.ok(unl.items.every((it) => it.outcome === 'VERIFIED_SUCCESS'));
    const off = await run({ 'campaign-id': ids(3), budget: 'unlimited', plan: true }, { n: 3, rowOf: { 2: { biddingConstraint: 3 } }, flags: { ...FLAGS_ON, [FLAGS.unlimitedBudget]: false } });
    assert.ok(off.items.every((it) => it.outcome === 'STATE_CONFLICT'), 'no 不限预算 option on this account');
    assert.equal(off.st.writes.length, 0);
});

test('--execute with a value of its own per campaign (--targets-file): each entry carries its own ROI, each campaign is judged against its own', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xhs-batch-'));
    const file = path.join(dir, 'targets.json');
    try {
        fs.writeFileSync(file, JSON.stringify([{ campaignId: id(1), roi: '4.6' }, { campaignId: id(2), roi: '3.5' }, { campaignId: id(3), roi: '5' }]));
        const { r, st } = await run({ 'targets-file': file, execute: true }, { n: 3 });
        assert.deepEqual(st.writes[0].body.campaignList, [{ campaignId: id(1), constraintValue: 460 }, { campaignId: id(3), constraintValue: 500 }], 'plan 2 is already at 3.5: not sent');
        assert.deepEqual(r.items.map((it) => [it.outcome, it.want.roi]), [['VERIFIED_SUCCESS', '4.60'], ['NO_CHANGE_NEEDED', '3.50'], ['VERIFIED_SUCCESS', '5.00']]);
        assert.equal(r.source, 'file');
        assert.equal('roi' in r, false, 'no single value in the header: each row has its own');
        await assert.rejects(() => run({ 'targets-file': path.join(dir, 'missing.json'), execute: true }, { n: 1 }), (e) => usage(e) && /cannot read --targets-file/.test(e.message));
        fs.writeFileSync(file, '[{"campaignId": 1, "roi": "0.01"}]');
        await assert.rejects(() => run({ 'targets-file': file, execute: true }, { n: 1 }), (e) => usage(e) && /entry 1/.test(e.message));
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('the batch equals the single command: the same entry for each campaign and the same state afterwards (one source of the page\'s rules, including the linked new-customer bid)', async () => {
    const detailOf = { 2: { newCustomerFlag: 1, newCustomerConstraintValue: 280, newCustomerBidRatio: 0.8 }, 3: { constraintValue: 500 } };
    const batch = await run({ 'campaign-id': ids(3), roi: '4.6', execute: true }, { n: 3, detailOf });
    const state = new Map();
    const bodies = [];
    for (let i = 1; i <= 3; i += 1) {
        const p = platform({ n: 3, detailOf });
        const h = harness(p.handler);
        const out = await single.run({ 'campaign-id': String(id(i)), roi: '4.6', execute: true }, h.ctx);
        assert.equal(out.result.items[0].outcome, 'VERIFIED_SUCCESS', `single ${i}`);
        bodies.push(p.st.writes[0].body.campaignList[0]);
        state.set(String(id(i)), p.st.plans.get(String(id(i))));
    }
    assert.deepEqual(batch.st.writes[0].body.campaignList, bodies);
    for (const [k, plan] of state) assert.deepEqual(batch.st.plans.get(k), plan, `campaign ${k}`);
    assert.equal(bodies[1].newCustomerFlag, 1, 'the linked bid is in the batch entry as in the single one');
});

test('stop: a request the platform refuses fails its group and the groups after it are not sent (nothing is read from the answer but "no")', async () => {
    const { r, st, out, h } = await run({ 'campaign-id': ids(25), roi: '4.6', execute: true }, { n: 25, mode: 'ignore', answer: { code: 100100, success: false, msg: '出价次数已达上限', data: null } });
    assert.equal(st.writes.length, 1);
    assert.deepEqual(r.summary.counts, { ...r.summary.counts, FAILED: 25, VERIFIED_SUCCESS: 0 });
    assert.match(r.items[0].detail, /the platform said no to the request of this group \(出价次数已达上限\); the read-back shows it did not take effect/);
    assert.ok(r.items[0].readBack.mismatched.length === 1);
    assert.equal(r.items[0].notSent, undefined);
    assert.equal(r.items[10].notSent, true);
    assert.equal(r.stopped.code, 'BATCH_STOPPED');
    assert.equal(out.exitCode, 1);
    assert.ok(h.notes.some((m) => /^\[BATCH_STOPPED\] request 1 was refused by the platform as a whole/.test(m)));
    assert.deepEqual(r.groups.map((g) => g.status), ['refused', 'not sent', 'not sent']);
});

test('stop: a "no" for a request that WAS applied (the platform applied it and said no): the group is read back, its campaigns are OBSERVED_DESIRED_STATE, and the run stops all the same', async () => {
    const { r, st, out } = await run({ 'campaign-id': ids(25), roi: '4.6', execute: true }, { n: 25, answer: { code: 100100, success: false, msg: '出价次数已达上限', data: null } });
    assert.equal(st.writes.length, 1);
    assert.ok(r.items.slice(0, 10).every((it) => it.outcome === 'OBSERVED_DESIRED_STATE' && /yet the read-back shows the requested state/.test(it.detail) && it.recheck));
    assert.ok(r.items.slice(10).every((it) => it.outcome === 'FAILED' && it.notSent === true));
    assert.match(r.stopped.message, /10 of 10 campaigns are nevertheless at the requested value/);
    assert.equal(out.exitCode, 1);
});

test('stop: an ok answer that applied nothing is ACCEPTED_UNVERIFIED for the whole group — the second group is never sent', async () => {
    const { r, st, out } = await run({ 'campaign-id': ids(25), roi: '4.6', execute: true }, { n: 25, mode: 'ignore' });
    assert.equal(st.writes.length, 1);
    assert.ok(r.items.slice(0, 10).every((it) => it.outcome === 'ACCEPTED_UNVERIFIED' && it.readBack.mismatched[0].field === 'constraintValue' && it.recheck.startsWith('xhs campaign --campaign-id')));
    assert.ok(r.items.slice(10).every((it) => it.outcome === 'FAILED' && it.notSent === true));
    assert.equal(out.exitCode, 1);
    assert.equal(r.summary.overall, 'UNCERTAIN');
    assert.match(r.stopped.message, /10 of 10 campaigns are not read back as asked/);
});

test('stop: a request that applied only some of its entries keeps the campaigns that took (VERIFIED) and stops at the others, whatever the answer said', async () => {
    const { r, st } = await run({ 'campaign-id': ids(25), roi: '4.6', execute: true }, { n: 25, mode: { only: 4 } });
    assert.equal(st.writes.length, 1);
    assert.deepEqual(r.items.slice(0, 10).map((it) => it.outcome), [...Array(4).fill('VERIFIED_SUCCESS'), ...Array(6).fill('ACCEPTED_UNVERIFIED')]);
    assert.equal(r.items[4].readBack.mismatched[0].observed, 350);
    assert.equal(r.items[4].readBack.mismatched[0].requested, 460);
    assert.match(r.stopped.message, /6 of 10 campaigns are not read back as asked/);
    assert.deepEqual(r.groups.map((g) => g.status), ['sent', 'not sent', 'not sent']);
});

test('stop: a batch that moved something unasked is CHANGED_WITH_SIDE_EFFECT and stops', async () => {
    const { r, st } = await run({ 'campaign-id': ids(12), roi: '4.6', execute: true }, { n: 12, mode: 'moves' });
    assert.equal(st.writes.length, 1);
    assert.ok(r.items.slice(0, 10).every((it) => it.outcome === 'CHANGED_WITH_SIDE_EFFECT' && it.readBack.sideEffects.includes('qcpxFlag')));
    assert.ok(r.items.slice(10).every((it) => it.notSent === true));
});

test('stop: a request whose connection died after it applied is read back, never re-sent, and the run stops with the transport\'s own error', async () => {
    const { r, st, out, h } = await run({ 'campaign-id': ids(25), roi: '4.6', execute: true }, { n: 25, mode: 'throw' });
    assert.equal(st.writes.length, 1, 'the write is sent once and never repeated');
    assert.ok(r.items.slice(0, 10).every((it) => it.outcome === 'OBSERVED_DESIRED_STATE' && /took effect/.test(it.detail)), 'the read-back shows it applied');
    assert.ok(r.items.slice(10).every((it) => it.notSent === true));
    assert.equal(r.groups[0].status, 'no answer');
    // (over the real transport a connection that dies is OUTCOME_UNKNOWN, a hard stop — the flow test above; the injected send of this harness throws a plain error, a stop of the flow's own)
    assert.equal(r.stopped.code, 'BATCH_STOPPED');
    assert.match(r.stopped.message, /request 1 got no answer \(socket hang up\)/);
    assert.equal(out.exitCode, 1);
    assert.ok(h.notes.some((m) => /^\[BATCH_STOPPED\] request 1 got no answer/.test(m)));
});

test('stop: a bad LAST group ends the run without a "stopped" (nothing is left to hold back) but the exit code is 1', async () => {
    const { r, st, out } = await run({ 'campaign-id': ids(3), roi: '4.6', execute: true }, { n: 3, mode: 'ignore' });
    assert.equal(st.writes.length, 1);
    assert.equal(r.stopped, null);
    assert.equal(out.exitCode, 1);
});

test('a read-back that lags is waited for once per group: the sleeps are the group\'s, the writes are not repeated', async () => {
    const { r, st, h } = await run({ 'campaign-id': ids(12), roi: '4.6', execute: true }, { n: 12, lag: 2 });
    assert.equal(st.writes.length, 2, 'two groups, two writes — the lag never repeats a write');
    assert.ok(r.items.every((it) => it.outcome === 'VERIFIED_SUCCESS' && it.readBack.reads === 3));
    assert.deepEqual(h.sleeps, [2000, 2000, 2000, 2000], 'two waits for each of the two groups');
});

test('a campaign the list answers badly fails only itself; a campaign not in the list is a conflict; the others go on', async () => {
    const { r, st } = await run({ 'campaign-id': ids(4), roi: '4.6', execute: true }, { n: 4, rowOf: { 2: { campaignEnable: 'maybe' } }, hidden: [String(id(3))] });
    assert.deepEqual(r.items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'FAILED', 'STATE_CONFLICT', 'VERIFIED_SUCCESS']);
    assert.equal(r.items[1].notSent, true);
    assert.match(r.items[1].detail, /the current state could not be read/);
    assert.deepEqual(st.writes[0].body.campaignList.map((e) => e.campaignId), [id(1), id(4)]);
});

test('the list is read the cheaper way: the rest of the pages when that is fewer requests, one search per campaign when it is not; an incomplete page read falls back to searches', async () => {
    // 3 plans behind 1000 fillers: ten pages against three searches → three searches
    const each = await run({ 'campaign-id': ids(3), roi: '4.6', plan: true }, { n: 3, fillers: 1000 });
    assert.equal(each.st.lists.length, 1 + 3);
    assert.deepEqual(each.st.lists.slice(1).map((b) => b.id), [1, 2, 3].map(id));
    assert.equal(each.st.lists[0].page.pageSize, LIST_PAGE_SIZE);
    assert.ok(each.items.every((it) => it.outcome === 'PREVIEW'));
    // 3 plans behind 150 fillers: one more page against three searches → the page
    const all = await run({ 'campaign-id': ids(3), roi: '4.6', plan: true }, { n: 3, fillers: 150 });
    assert.deepEqual(all.st.lists.map((b) => b.page.pageIndex), [1, 2]);
    assert.ok(all.st.lists.every((b) => b.id === undefined));
    assert.ok(all.items.every((it) => it.outcome === 'PREVIEW'));
    // everything on the first page: one request
    const one = await run({ 'campaign-id': ids(3), roi: '4.6', plan: true }, { n: 3 });
    assert.equal(one.st.lists.length, 1);
    // a campaign that is nowhere in a list that was read whole is "not in the list" without a search
    const gone = await run({ 'campaign-id': `${ids(2)},${id(999)}`, roi: '4.6', plan: true }, { n: 2, fillers: 150 });
    assert.equal(gone.st.lists.length, 2);
    assert.match(gone.items[2].detail, /not in the 简单投 list/);
    // a platform that gives fewer rows per page than asked: the pages do not add up to the total, so what was not found is asked for by itself
    const clamp = await run({ 'campaign-id': ids(3), roi: '4.6', plan: true }, { n: 3, fillers: 150, pageClamp: 20 });
    assert.ok(clamp.items.every((it) => it.outcome === 'PREVIEW'), 'found by the fallback searches');
    assert.ok(clamp.st.lists.some((b) => b.id === id(1)));
});

test('direct HTTP is closed for a batch write while the registry has no http record for it: refused before anything is read or sent; a preview and a plan are not held to it', async () => withoutHttpRecords(BATCH_WRITE_IDS, async () => {
    for (const w of BATCH_WRITE_IDS) assert.equal(writeEntry(w).http, undefined);
    for (const [extra, env] of [[{ transport: 'http' }, {}], [{ transport: 'http', 'session-file': '/nonexistent/session.json' }, {}], [{}, { XHS_TRANSPORT: 'http' }], [{ transport: 'bogus' }, {}], [{ 'http-acceptance': true }, {}], [{ transport: 'page', 'http-acceptance': true }, {}]]) {
        const p = platform({ n: 3 });
        const h = harness(p.handler);
        h.ctx.env = env;
        let made = 0;
        const make = h.ctx.transportFactory;
        h.ctx.transportFactory = (...a) => { made += 1; return make(...a); };
        await assert.rejects(() => cmd.run({ 'campaign-id': ids(3), roi: '4.6', execute: true, ...extra }, h.ctx), usage, JSON.stringify([extra, env]));
        assert.deepEqual([made, h.seen.length, h.notes], [0, 0, []], JSON.stringify([extra, env]));
    }
    const h = harness(() => { throw new Error('nothing should be sent'); });
    const out = await cmd.run({ 'campaign-id': ids(3), roi: '4.6', transport: 'http', 'http-acceptance': true }, h.ctx);
    assert.deepEqual([out.result.executed, out.exitCode, h.seen.length], [false, 0, 0]);
    const viaHttp = await run({ 'campaign-id': ids(3), roi: '4.6', plan: true, transport: 'http', 'session-file': '/unused' }, { n: 3 });
    assert.equal(viaHttp.st.writes.length, 0);
    assert.ok(viaHttp.items.every((it) => it.outcome === 'PREVIEW'), 'the reads of a plan may go over HTTP');
    assert.equal(typeof cmd.options['http-acceptance'], 'object');
}));

test('the ACCEPTANCE run of a batch write over HTTP is ONE request: up to a group of campaigns passes, a selection that makes two requests is refused after the reads and before any send', async () => withoutHttpRecords(BATCH_WRITE_IDS, async () => {
    const one = await run({ 'campaign-id': ids(7), roi: '4.6', execute: true, transport: 'http', 'http-acceptance': true, 'session-file': '/unused' }, { n: 7 });
    assert.deepEqual([one.r.transport, one.r.httpAcceptanceRun, one.st.writes.length, one.out.exitCode], ['http', true, 1, 0]);
    assert.ok(one.h.notes.some((m) => /^\[HTTP-WRITE\] the ACCEPTANCE run of ad\.campaign\.bid\.batch_set over direct HTTP: one send/.test(m)));
    const sent = one.h.seen.find((s) => s.pathname === W.bid);
    assert.ok(Object.keys(sent.headers).some((k) => k.toLowerCase() === 'x-s'), 'signed here as 乘风');
    const two = platform({ n: 12 });
    const h = harness(two.handler);
    await assert.rejects(() => cmd.run({ 'campaign-id': ids(12), roi: '4.6', execute: true, transport: 'http', 'http-acceptance': true, 'session-file': '/unused' }, h.ctx), (e) => usage(e) && /ONE request/.test(e.message));
    assert.equal(two.st.writes.length, 0);
    // twelve campaigns of which only five need a change: one request, so the acceptance run goes
    const detailOf = Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((n) => [n, { constraintValue: 460 }]));
    const five = await run({ 'campaign-id': ids(12), roi: '4.6', execute: true, transport: 'http', 'http-acceptance': true, 'session-file': '/unused' }, { n: 12, detailOf });
    assert.deepEqual([five.st.writes.length, five.st.writes[0].body.campaignList.length], [1, 5]);
}));

test('a batch write the registry records as accepted goes over HTTP without the flag (the record is a person\'s edit: set here for one test and taken away)', async () => withoutHttpRecords(BATCH_WRITE_IDS, async () => {
    const entry = writeEntry('ad.campaign.budget.batch_set');
    entry.http = { date: '2026-01-01', section: 'test' };       // taken away again below (and the real record put back by withoutHttpRecords)
    try {
        for (const flag of [false, true]) {
            const p = platform({ n: 12 });
            const h = harness(p.handler);
            const out = await cmd.run({ 'campaign-id': ids(12), budget: '350', execute: true, transport: 'http', 'session-file': '/unused', ...(flag ? { 'http-acceptance': true } : {}) }, h.ctx);
            assert.deepEqual([out.result.transport, out.result.httpAcceptanceRun, p.st.writes.length, out.exitCode], ['http', false, 2, 0], String(flag));
            assert.ok(h.notes.some((m) => /^\[HTTP-WRITE\] ad\.campaign\.budget\.batch_set is recorded as accepted over HTTP/.test(m)));
        }
        const other = platform({ n: 3 });
        await assert.rejects(() => cmd.run({ 'campaign-id': ids(3), roi: '4.6', execute: true, transport: 'http' }, harness(other.handler).ctx), (e) => usage(e) && /has not been accepted over HTTP/.test(e.message));
    } finally {
        delete entry.http;
    }
}));

test('usage is checked before anything is read or sent: the value, the campaigns, --plan with --execute, the group size, the kind, a 标准投 bid', async () => {
    const bad = [
        {}, { roi: '4.6' }, { 'campaign-id': '1' }, { 'campaign-id': '1', roi: '4.6', budget: '350' }, { 'campaign-id': '1,1', roi: '4.6' }, { 'campaign-id': 'x', roi: '4.6' }, { 'campaign-id': '1', roi: '0.05' },
        { 'campaign-id': '1', roi: '4.6', plan: true, execute: true }, { 'campaign-id': '1', roi: '4.6', 'group-size': '11' }, { 'campaign-id': '1', roi: '4.6', 'group-size': '0' },
        { 'campaign-id': '1', roi: '4.6', kind: 'store' }, { 'campaign-id': '1', roi: '4.6', kind: 'standard' }, { 'campaign-id': '1', roi: '4.6', 'targets-file': 'x.json' },
    ];
    for (const opts of bad) {
        for (const extra of [{}, { plan: true }, { execute: true }]) {
            const h = harness(() => { throw new Error('nothing should be requested'); });
            await assert.rejects(() => cmd.run({ ...opts, ...extra }, h.ctx), usage, JSON.stringify({ ...opts, ...extra }));
            assert.deepEqual([h.seen.length, h.notes], [0, []], JSON.stringify({ ...opts, ...extra }));
        }
    }
    await assert.rejects(() => cmd.run({ 'campaign-id': '1', roi: '4.6', kind: 'standard' }, harness(() => ok({})).ctx), (e) => usage(e) && /标准投 plan's bid edit is not built/.test(e.message));
});

test('the command declares the writes it is, takes the flags of a write, and shows no plan name or other account text in any result', async () => {
    assert.deepEqual([...cmd.WRITE_IDS], ['ad.campaign.budget.batch_set', 'ad.campaign.bid.batch_set']);
    for (const k of ['campaign-id', 'targets-file', 'roi', 'budget', 'group-size', 'kind', 'plan', 'execute', 'http-acceptance']) assert.ok(k in cmd.options, k);
    assert.match(cmd.help, /--targets-file/);
    assert.match(cmd.help, /NO result per campaign/);
    for (const opts of [{ plan: true }, { execute: true }, {}]) {
        const { r } = await run({ 'campaign-id': ids(5), budget: '400', ...opts }, { n: 5 });
        assert.equal(JSON.stringify(r).includes('SECRET'), false, JSON.stringify(opts));
    }
});

// ════════ the flow's edges (each pins a behaviour a mutation of src/write-batch.mjs would have changed) ════════

const okEnv = (extra = {}) => ({ env: { ok: true, success: true, code: 0, message: 'ok', ...extra }, data: {} });
const stopErr = (code = 'CDP_CLOSED', message = 'the browser went away') => Object.assign(new Error(message), { code, exitCode: 1 });
const bodyOf = (g) => post(W.budget, { budgetList: g.map((x) => ({ campaignId: x.t.id, limitDayBudget: 1, campaignDayBudget: 30000 })) });

/** A flow whose read-back, send and before-reads are the test's own (every object asks for v = 1). */
function mini({ n = 3, size = 3, readBefore = async () => ({}), readAfter = async (t) => ({ id: t.id, observed: { v: 1 } }), send = async () => okEnv(), settle, sleep = async () => {}, recheck, execute = true } = {}) {
    return runBatchPlan({
        targets: Array.from({ length: n }, (_, i) => ({ kind: 'k', id: i + 1 })), execute, groupSize: size, settle, sleep, recheck,
        preview: () => ({}), readBefore, judge: () => ({ change: { entry: {}, requested: { v: 1 } } }), buildRequest: bodyOf, send, readAfter,
    });
}

test('flow: batchExitCode — a hard stop keeps its own code (a login problem is 77), a stop of the flow\'s own is 1, a clean run 0, anything uncertain 1', () => {
    assert.equal(batchExitCode({ summary: { overall: 'VERIFIED' }, stopped: { exitCode: 77 } }), 77);
    assert.equal(batchExitCode({ summary: { overall: 'VERIFIED' }, stopped: null }), 0);
    assert.equal(batchExitCode({ summary: { overall: 'NO_CHANGE' }, stopped: null }), 0);
    assert.equal(batchExitCode({ summary: { overall: 'PREVIEW_ONLY' }, stopped: null }), 0);
    for (const overall of ['UNCERTAIN', 'PARTIAL', 'FAILED', 'REFUSED']) assert.equal(batchExitCode({ summary: { overall }, stopped: null }), 1, overall);
});

test('flow: a stop of the flow\'s own says so (soft), a hard stop is the error itself', async () => {
    const soft = await mini({ n: 4, size: 2, send: async () => ({ env: { ok: false, success: false, code: 1, message: 'no' }, data: null }) });
    assert.deepEqual([soft.stopped.code, soft.stopped.soft, soft.stopped.exitCode], ['BATCH_STOPPED', true, 1]);
    const hard = stopErr('OUTCOME_UNKNOWN', 'socket hang up');
    const r = await mini({ n: 4, size: 2, send: async () => { throw hard; } });
    assert.equal(r.stopped, hard);
    assert.equal(r.stopped.soft, undefined);
});

test('flow: a stop condition while the objects are still being read ends the reads: the rest are not read, nothing is sent', async () => {
    const sends = [];
    const r = await mini({ n: 4, size: 2, send: async () => { sends.push(1); return okEnv(); }, readBefore: async (t) => { if (t.id === 2) throw stopErr(); return {}; } });
    assert.equal(sends.length, 0);
    assert.ok(r.items.every((it) => it.outcome === 'FAILED' && it.notSent === true));
    assert.match(r.items[0].detail, /not sent: the run stopped earlier \(CDP_CLOSED\)/, 'object 1 was readable but its group is not sent');
    assert.match(r.items[1].detail, /the current state could not be read \(the browser went away\)/);
    assert.match(r.items[2].detail, /the run stopped before this object was read \(CDP_CLOSED\)/);
    assert.equal(r.stopped.code, 'CDP_CLOSED');
});

test('flow: what the answer carried is shown by NAME only (the keys of an object `data`, nothing for a list, a text or nothing)', async () => {
    const dataKeys = async (data) => (await mini({ n: 1, send: async () => ({ env: { ok: true, success: true, code: 0, message: 'ok' }, data }) })).groups[0].answer.dataKeys;
    assert.deepEqual(await dataKeys({ taskId: 1, failData: [] }), ['failData', 'taskId']);
    for (const data of [[1, 2], null, undefined, 'text', 7]) assert.equal(await dataKeys(data), undefined, JSON.stringify(data));
});

test('flow: the answer\'s verdict — success with a code not seen is not a "no" (the read-back decides), an inner failure or success false is', async () => {
    const run = (env, applied) => mini({ n: 2, size: 2, send: async () => ({ env, data: {} }), readAfter: async (t) => ({ id: t.id, observed: { v: applied ? 1 : 0 } }) });
    const unseen = { ok: false, success: true, code: 100, message: '成功' };
    const seen = await run(unseen, true);
    assert.deepEqual(seen.items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE']);
    assert.match(seen.items[0].detail, /a code not seen with success/);
    assert.equal(seen.groups[0].status, 'sent', 'it was read back, not refused');
    const not = await run(unseen, false);
    assert.deepEqual(not.items.map((it) => it.outcome), ['INDETERMINATE', 'INDETERMINATE']);
    for (const env of [{ ok: false, success: true, innerOk: false, code: 0, message: '内层失败' }, { ok: false, success: false, code: 1, message: 'no' }]) {
        const r = await run(env, false);
        assert.deepEqual(r.items.map((it) => it.outcome), ['FAILED', 'FAILED'], JSON.stringify(env));
        assert.equal(r.groups[0].status, 'refused');
        assert.ok(r.items[0].readBack, 'a refusal is read back too');
        const applied = await run(env, true);
        assert.deepEqual(applied.items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE'], `a "no" that was applied: ${JSON.stringify(env)}`);
    }
    const clean = await run({ ok: true, success: true, code: 0, message: 'ok' }, true);
    assert.deepEqual(clean.items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS']);
});

test('flow: a read that fails for a reason that is not a stop condition fails only its object and the run stops with the flow\'s OWN stop, not with that error', async () => {
    const r = await mini({ n: 4, size: 2, readAfter: async (t) => { if (t.id === 1) throw new Error('the detail answered something else'); return { id: t.id, observed: { v: 1 } }; } });
    assert.deepEqual(r.items.map((it) => it.outcome), ['ACCEPTED_UNVERIFIED', 'VERIFIED_SUCCESS', 'FAILED', 'FAILED']);
    assert.match(r.items[0].detail, /sent and accepted, but the read-back failed \(the detail answered something else\)/);
    assert.equal(r.stopped.code, 'BATCH_STOPPED');
    assert.equal(r.stopped.soft, true);
    assert.ok(r.items.slice(2).every((it) => it.notSent === true));
});

test('flow: a stop condition at the FIRST read of a group leaves the other objects of the group unread, and says so', async () => {
    let reads = 0;
    const hard = stopErr();
    const r = await mini({ n: 3, size: 3, readAfter: async (t) => { reads += 1; if (t.id === 1) throw hard; return { id: t.id, observed: { v: 1 } }; } });
    assert.equal(reads, 1, 'no read after the stop');
    assert.deepEqual(r.items.map((it) => it.outcome), ['ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED', 'ACCEPTED_UNVERIFIED']);
    assert.match(r.items[0].detail, /read-back failed \(the browser went away\)/);
    assert.match(r.items[1].detail, /read-back failed \(not read: a stop condition ended the reads of this group\)/);
    assert.equal(r.stopped, hard);
});

test('flow: a recheck is given only on a row that ends uncertain', async () => {
    const r = await mini({ n: 3, recheck: (t) => `xhs campaign --campaign-id ${t.id}`, readAfter: async (t) => ({ id: t.id, observed: { v: t.id === 2 ? 0 : 1 } }) });
    assert.deepEqual(r.items.map((it) => [it.outcome, it.recheck]), [['VERIFIED_SUCCESS', undefined], ['ACCEPTED_UNVERIFIED', 'xhs campaign --campaign-id 2'], ['VERIFIED_SUCCESS', undefined]]);
});

test('flow: the settle wait skips an object whose read FAILED (a failed read is not a lag) and counts a single missing field as a lag; the reads are counted only above one', async () => {
    // an object whose read throws is not read again, and a group of clean objects waits for nobody
    const sleeps = [];
    let reads2 = 0;
    const r = await mini({ n: 3, settle: { attempts: 3, delayMs: 9 }, sleep: async (ms) => { sleeps.push(ms); }, readAfter: async (t) => { if (t.id === 2) { reads2 += 1; throw new Error('boom'); } return { id: t.id, observed: { v: 1 } }; } });
    assert.deepEqual([sleeps, reads2], [[], 1]);
    assert.deepEqual(r.items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'ACCEPTED_UNVERIFIED', 'VERIFIED_SUCCESS']);
    assert.equal('reads' in r.items[0].readBack, false, 'one read: no count');
    // exactly ONE requested field that the first read does not show yet is a lag: waited for, then verified
    const waits = [];
    const seen = new Map();
    const lag = await mini({ n: 1, settle: { attempts: 3, delayMs: 7 }, sleep: async (ms) => { waits.push(ms); }, readAfter: async (t) => { seen.set(t.id, (seen.get(t.id) ?? 0) + 1); return { id: t.id, observed: seen.get(t.id) < 2 ? {} : { v: 1 } }; } });
    assert.deepEqual(waits, [7]);
    assert.deepEqual([lag.items[0].outcome, lag.items[0].readBack.reads], ['VERIFIED_SUCCESS', 2], 'two reads: the count is shown');
    // a re-read that fails after a first read that lagged: the read-back FAILED, which is what the row says
    let n = 0;
    const late = await mini({ n: 1, settle: { attempts: 3, delayMs: 1 }, readAfter: async (t) => { n += 1; if (n > 1) throw new Error('late'); return { id: t.id, observed: { v: 0 } }; } });
    assert.equal(late.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(late.items[0].detail, /read-back failed \(late\)/);
});

// ════════ more edges: the input readers' own messages, the list read, the plan's exit code, the settle budget ════════

test('the input readers refuse for their OWN reason (a refusal for another reason would hide a guard that is off): the message says what is wrong', () => {
    assert.equal(LIST_PAGE_SIZE, 100, 'the page size a full-list read asks for (the real list accepted 100 on 2026-10-20, an empty list)');
    assert.throws(() => batchId(0, 'x'), (e) => usage(e) && /positive whole number/.test(e.message));
    for (const sneaky of ['1e3', '0x10', '1_0', '+5', ' ']) assert.throws(() => batchId(sneaky, 'x'), (e) => usage(e) && /digits only/.test(e.message), sneaky);
    assert.equal(batchId(' 12 ', 'x'), 12);
    for (const text of ['[1]', '[null]', '[[1]]', '["x"]', '[true]']) assert.throws(() => readTargetsFile(text), (e) => usage(e) && /must be an object/.test(e.message), text);
    assert.throws(() => readTargetsFile('[{"campaignId":1,"roi":"4"},{"campaignId":2,"budget":"5"}]'), (e) => usage(e) && /entry 2 sets budget but entry 1 sets roi/.test(e.message), 'a value that is valid for the OTHER field must not slip through');
    for (const v of ['null', 'true', '{}', '[]']) assert.throws(() => readTargetsFile(`[{"campaignId":1,"roi":${v}}]`), (e) => usage(e) && /roi must be a text or a number/.test(e.message), v);
    assert.throws(() => readBatchInput({ roi: '4' }), (e) => usage(e) && /--campaign-id is required/.test(e.message));
    assert.throws(() => readBatchInput({ 'campaign-id': ' , ', budget: '350' }), (e) => usage(e) && /--campaign-id is required/.test(e.message));
    assert.equal(cheaperListRead({ total: 90, pageSize: 100, missing: 0 }), 'all', 'nothing missing and nothing further to read');
    assert.equal(cheaperListRead({ total: 150, pageSize: 100, missing: 0 }), 'each', 'nothing missing: one more page is more than no search');
    assert.equal(cheaperListRead({ total: 200, pageSize: 100, missing: 1 }), 'all', 'one more page against one search: the page');
    assert.equal(cheaperListRead({ total: 201, pageSize: 100, missing: 1 }), 'each', 'two more pages against one search: the search');
});

test('the list answer must carry a usable totalCount (a changed answer is SCHEMA_MISMATCH, not an empty list); an empty list is a valid answer', async () => {
    for (const total of [undefined, null, -1, 1.5, '3', Number.NaN]) {
        const p = platform({ n: 2, totalOf: () => total });
        const h = harness(p.handler);
        await assert.rejects(() => cmd.run({ 'campaign-id': ids(2), roi: '4.6', plan: true }, h.ctx), (e) => e.code === 'SCHEMA_MISMATCH' && /no usable totalCount/.test(e.message), String(total));
        assert.equal(p.st.writes.length, 0);
    }
    const empty = await run({ 'campaign-id': ids(2), roi: '4.6', plan: true }, { n: 0 });
    assert.deepEqual(empty.items.map((it) => it.outcome), ['STATE_CONFLICT', 'STATE_CONFLICT']);
    assert.equal(empty.st.lists.length, 1, 'an empty list is read once and settles every id');
    assert.equal(empty.out.exitCode, 0, 'a plan that only finds conflicts is not a failure');
});

test('the pages of the list are read in turn, none skipped; the whitelist is asked with the page\'s own body for exactly the flags the plans need', async () => {
    const all = await run({ 'campaign-id': ids(3), roi: '4.6', plan: true }, { n: 3, fillers: 250 });
    assert.deepEqual(all.st.lists.map((b) => b.page.pageIndex), [1, 2, 3]);
    assert.ok(all.items.every((it) => it.outcome === 'PREVIEW'));
    assert.deepEqual(all.st.flagAsks, [['ark_ad_r2_new_customer', 'new_customer_ratio_personalized_recommendation']], 'a bid asks the two flags its plan reads, once');
    const wl = all.h.seen.find((s) => s.pathname === WL);
    assert.deepEqual(wl.body, { checkNameList: ['ark_ad_r2_new_customer', 'new_customer_ratio_personalized_recommendation'], type: 0 }, 'the page\'s {checkNameList, type: 0}');
    const unl = await run({ 'campaign-id': ids(2), budget: 'unlimited', plan: true }, { n: 2 });
    assert.deepEqual(unl.h.seen.find((s) => s.pathname === WL).body, { checkNameList: ['wind_r2_unlimited_budget'], type: 0 });
});

test('a search that is answered with ANOTHER campaign (the platform ignored the id filter) fails that campaign, not the others; the one a search finds goes on', async () => {
    const { items, st } = await run({ 'campaign-id': ids(2), roi: '4.6', plan: true }, { n: 2, fillers: 1000, stray: true });
    assert.equal(st.lists.length, 1 + 2, 'ten pages against two searches: the searches');
    assert.deepEqual(items.map((it) => it.outcome), ['FAILED', 'FAILED']);
    assert.ok(items.every((it) => it.notSent === true && /the id filter was not applied/.test(it.detail)));
});

test('a stop condition while the list is being read ends the run (it is not "that campaign failed")', async () => {
    const hard = Object.assign(new Error('the page was closed'), { code: 'CDP_CLOSED', exitCode: 1 });
    const answers = (pathname, body) => {
        if (pathname === WL) return ok({ ark_ad_r2_new_customer: true, new_customer_ratio_personalized_recommendation: false });
        const rows = Array.from({ length: 100 }, (_, i) => listRow(-100000 + i));
        return ok({ dataList: rows, totalCount: 1000 });
    };
    const make = () => ({
        request: async (r) => {
            const pathname = new URL(r.url).pathname;
            const body = r.body ? JSON.parse(r.body) : {};
            if (pathname === LIST && body.id !== undefined) throw hard;
            return { sent: true, status: 200, text: JSON.stringify(answers(pathname, body)), responseURL: r.url, contentType: 'application/json' };
        },
        close() {},
    });
    const h = harness(() => ok({}));
    h.ctx.transportFactory = make;
    await assert.rejects(() => cmd.run({ 'campaign-id': ids(2), roi: '4.6', plan: true }, h.ctx), (e) => e === hard);
});

test('a campaign whose list row is not what the page reads fails with that reason and the plan exits 1 (a campaign that could not be read is not a conflict); a batch of one works', async () => {
    const bad = await run({ 'campaign-id': ids(3), roi: '4.6', plan: true }, { n: 3, rowOf: { 2: { campaignEnable: 'maybe' } } });
    assert.deepEqual(bad.items.map((it) => it.outcome), ['PREVIEW', 'FAILED', 'PREVIEW']);
    assert.match(bad.items[1].detail, /the current state could not be read \(\[SCHEMA_MISMATCH\] campaign list row: campaignEnable is not a whole number\)/);
    assert.equal(bad.out.exitCode, 1);
    const one = await run({ 'campaign-id': String(id(1)), roi: '4.6', plan: true }, { n: 1 });
    assert.deepEqual([one.r.groups.length, one.r.groups[0].campaigns, one.out.exitCode], [1, 1, 0]);
    assert.ok(one.r.units && one.r.rules.length >= 1, 'the units and rules come from the first plan');
    const exec = await run({ 'campaign-id': String(id(1)), roi: '4.6', execute: true }, { n: 1 });
    assert.deepEqual([exec.items[0].outcome, exec.items[0].state.campaignEnable, exec.items[0].recheck, exec.items[0].readBack.reads], ['VERIFIED_SUCCESS', 0, undefined, undefined]);
});

test('the settle budget is three more reads: a lag of four reads is not waited out (ACCEPTED_UNVERIFIED after three waits), a lag of three is', async () => {
    const three = await run({ 'campaign-id': ids(2), roi: '4.6', execute: true }, { n: 2, lag: 3 });
    assert.ok(three.items.every((it) => it.outcome === 'VERIFIED_SUCCESS' && it.readBack.reads === 4));
    assert.deepEqual(three.h.sleeps, [2000, 2000, 2000]);
    const four = await run({ 'campaign-id': ids(2), roi: '4.6', execute: true }, { n: 2, lag: 4 });
    assert.ok(four.items.every((it) => it.outcome === 'ACCEPTED_UNVERIFIED' && it.readBack.reads === 4), 'three waits, the last read still shows the old value');
    assert.deepEqual(four.h.sleeps, [2000, 2000, 2000]);
});

test('an unknown --site is a usage error even when it is the empty text (it is not silently the default)', async () => {
    const h = harness(() => { throw new Error('nothing should be sent'); });
    await assert.rejects(() => cmd.run({ 'campaign-id': '1', roi: '4.6', site: '' }, h.ctx), usage);
    await assert.rejects(() => cmd.run({ 'campaign-id': '1', roi: '4.6', site: 'nowhere' }, h.ctx), usage);
    assert.equal((await cmd.run({ 'campaign-id': '1', roi: '4.6', site: 'ark' }, h.ctx)).result.site, 'ark');
});

test('flow: the row names the object it is about: the id the read-back names replaces the object\'s own, and a read-back without one leaves the object\'s own (never the text "undefined" or "null")', async () => {
    const own = await mini({ n: 2, size: 2 });
    assert.deepEqual(own.items.map((it) => it.targetId), ['1', '2'], 'the read-back of the helper names the same ids');
    const other = await mini({ n: 1, readAfter: async () => ({ id: 'X9', observed: { v: 1 } }) });
    assert.equal(other.items[0].targetId, 'X9');
    for (const id of [undefined, null]) {
        const r = await mini({ n: 1, readAfter: async () => ({ id, observed: { v: 1 } }) });
        assert.equal(r.items[0].targetId, '1', String(id));
        assert.equal(r.items[0].outcome, 'VERIFIED_SUCCESS');
    }
    const cmd1 = await run({ 'campaign-id': ids(2), roi: '4.6', execute: true }, { n: 2 });
    assert.deepEqual(cmd1.items.map((it) => it.targetId), [String(id(1)), String(id(2))], 'the command\'s read-back names the campaign it read');
});

// ════════ the independent review (2026-10-20): state that moves between the reads and the sends, a refusal that applied, a stop during the settle, … ════════

/** A world of `n` campaigns whose value is 0 (not yet the asked 1), a send that applies the entries it carries, and a flow over it; `over` replaces any hook. */
const worldOf = (n = 4) => ({ v: Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, 0])), writes: [] });
const sentIds = (request) => JSON.parse(request.body).budgetList.map((e) => e.campaignId);
function review(w, over = {}) {
    return runBatchPlan({
        targets: Array.from({ length: Object.keys(w.v).length }, (_, i) => ({ kind: 'k', id: i + 1 })), execute: true, groupSize: 2, sleep: async () => {},
        preview: () => ({}),
        readBefore: async (t) => ({ now: w.v[t.id] }),
        judge: (t, b) => (b.now === 1 ? { atDesired: true } : b.now === 9 ? { conflict: 'moved to 9 by somebody else' } : { change: { entry: { id: t.id }, requested: { v: 1 } } }),
        buildRequest: bodyOf,
        send: async (request) => { const got = sentIds(request); w.writes.push(got); for (const i of got) w.v[i] = 1; return okEnv(); },
        readAfter: async (t) => ({ id: t.id, observed: { v: w.v[t.id] } }),
        ...over,
    });
}

test('H1: a campaign is read again right before the request that carries it is sent: one that was set to the value meanwhile is not sent (a bid change counts and cannot be taken back)', async () => {
    const w = worldOf(4);
    const r = await review(w, { send: async (request) => { const got = sentIds(request); w.writes.push(got); for (const i of got) w.v[i] = 1; if (w.writes.length === 1) w.v[4] = 1; return okEnv(); } });
    assert.deepEqual(w.writes, [[1, 2], [3]], 'campaign 4 became 1 by somebody else after the first request: the second request does not carry it');
    assert.deepEqual(r.items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'NO_CHANGE_NEEDED']);
    assert.match(r.items[3].detail, /read again just before/);
    assert.deepEqual(r.groups.map((g) => g.ids), [['1', '2'], ['3']], 'the group shows what it really carried');
    assert.equal(r.stopped, null, 'a campaign that no longer needs a change is not a reason to stop');
});

test('H1: the first request is read again too (the reads of a long run are old by then)', async () => {
    const w = worldOf(4);
    let calls = 0;
    const r = await review(w, { readBefore: async (t) => { const b = { now: w.v[t.id] }; calls += 1; if (calls === 4) w.v[1] = 1; return b; } });
    assert.deepEqual(w.writes, [[2], [3, 4]], 'campaign 1 became 1 after the four reads of the run: the first request does not carry it');
    assert.equal(r.items[0].outcome, 'NO_CHANGE_NEEDED');
});

test('H1: one that is in a state the page does not edit by then is a conflict and is left out, the others of the request go on; one that cannot be read again fails alone', async () => {
    const w = worldOf(4);
    const counts = {};
    const r = await review(w, {
        send: async (request) => { const got = sentIds(request); w.writes.push(got); for (const i of got) w.v[i] = 1; if (w.writes.length === 1) w.v[3] = 9; return okEnv(); },
        readBefore: async (t) => { counts[t.id] = (counts[t.id] ?? 0) + 1; if (t.id === 4 && counts[4] === 2) throw new Error('the detail answered something else'); return { now: w.v[t.id] }; },
    });
    assert.deepEqual(w.writes, [[1, 2]], 'nothing of the second group is left to send');
    assert.deepEqual(r.items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'STATE_CONFLICT', 'FAILED']);
    assert.match(r.items[2].detail, /moved to 9/);
    assert.deepEqual([r.items[3].notSent, /could not be read again/.test(r.items[3].detail)], [true, true]);
    assert.equal(r.groups[1].status, 'nothing left to send');
    assert.equal(r.stopped, null);
});

test('H1: a stop condition while the group is read again ends the run: nothing of that group or after it is sent', async () => {
    const w = worldOf(4);
    const counts = {};
    const r = await review(w, { readBefore: async (t) => { counts[t.id] = (counts[t.id] ?? 0) + 1; if (t.id === 3 && counts[3] === 2) throw stopErr(); return { now: w.v[t.id] }; } });
    assert.deepEqual(w.writes, [[1, 2]]);
    assert.equal(r.stopped.code, 'CDP_CLOSED');
    assert.deepEqual(r.items.map((it) => it.outcome), ['VERIFIED_SUCCESS', 'VERIFIED_SUCCESS', 'FAILED', 'FAILED']);
    assert.ok(r.items[2].notSent && r.items[3].notSent);
});

test('H1 on the command: a campaign somebody else set to the asked ROI after the first request is not in the second (the list row and the detail are read again for it)', async () => {
    const { st, items, r } = await run({ 'campaign-id': ids(12), roi: '4.6', execute: true }, { n: 12, afterWrite: (k, s) => { if (k === 1) s.plans.get(String(id(12))).constraintValue = 460; } });
    assert.equal(st.writes.length, 2);
    assert.deepEqual(st.writes[1].body.campaignList.map((e) => e.campaignId), [id(11)], 'campaign 12 was set to 460 meanwhile: only 11 goes in the second request');
    assert.equal(items[11].outcome, 'NO_CHANGE_NEEDED');
    assert.equal(items[10].outcome, 'VERIFIED_SUCCESS');
    assert.deepEqual(r.groups.map((g) => g.campaigns), [10, 1]);
    const lists = st.lists.filter((b) => b.id !== undefined).map((b) => b.id);
    assert.ok(lists.includes(id(11)) && lists.includes(id(12)), 'the list row is read again for the campaigns of the group (a campaign switched to 放量投放 after the first read shows there)');
});

test('M1: a request the platform refused as a whole is READ BACK too (the platform may have applied part of it): the ones at the value are OBSERVED_DESIRED_STATE, the others FAILED with their read-back, and the run says it stopped', async () => {
    const w = worldOf(4);
    const r = await review(w, {
        groupSize: 4,
        send: async (request) => { const got = sentIds(request); w.writes.push(got); for (const i of got.slice(0, 2)) w.v[i] = 1; return { env: { ok: false, success: false, code: 100100, message: 'nope' }, data: null }; },
        recheck: (t) => `check ${t.id}`,
    });
    assert.deepEqual(r.items.map((it) => it.outcome), ['OBSERVED_DESIRED_STATE', 'OBSERVED_DESIRED_STATE', 'FAILED', 'FAILED']);
    assert.match(r.items[0].detail, /said no[\s\S]*the read-back shows the requested state/);
    assert.match(r.items[2].detail, /said no[\s\S]*did not take effect/);
    assert.ok(r.items[2].readBack && r.items[2].readBack.mismatched.length === 1, 'the read-back is on the failed row');
    assert.equal(r.items[0].recheck, 'check 1', 'a row that took effect against a "no" is to be re-checked');
    assert.equal(r.groups[0].status, 'refused');
    assert.equal(r.stopped?.code, 'BATCH_STOPPED', 'a refusal as a whole is a stop, the last group too');
    assert.equal(w.writes.length, 1);
});

test('M1: a refusal whose read-back fails is INDETERMINATE (the operator is told to read it), not FAILED', async () => {
    const w = worldOf(2);
    const r = await review(w, {
        groupSize: 2,
        send: async (request) => { w.writes.push(sentIds(request)); return { env: { ok: false, success: false, code: 100100, message: 'nope' }, data: null }; },
        readAfter: async () => { throw new Error('the detail timed out'); },
    });
    assert.deepEqual(r.items.map((it) => it.outcome), ['INDETERMINATE', 'INDETERMINATE']);
    assert.match(r.items[0].detail, /said no[\s\S]*the read-back failed \(the detail timed out\)/);
});

test('M2: once a stop condition has ended the reads of a group, the settle loop does not read or sleep again for the rows that were never read', async () => {
    const w = worldOf(4);
    const reads = [];
    const sleeps = [];
    const r = await review(w, {
        groupSize: 4, settle: { attempts: 3, delayMs: 2000 }, sleep: async (ms) => { sleeps.push(ms); },
        readAfter: async (t) => { reads.push(t.id); if (t.id === 1) throw stopErr(); return { id: t.id, observed: { v: w.v[t.id] } }; },
    });
    assert.deepEqual(reads, [1], 'the first read hit the stop: nothing else is asked of the platform');
    assert.deepEqual(sleeps, []);
    assert.equal(r.stopped.code, 'CDP_CLOSED');
    assert.match(r.items[1].detail, /not read: a stop condition ended the reads of this group/);
});

test('L2: a side-effect check that cannot run is not a clean result: the row is ACCEPTED_UNVERIFIED and says so (the single flow lets it throw)', async () => {
    const r = await review(worldOf(1), { groupSize: 1, sideEffects: () => { throw new Error('cannot compare'); } });
    assert.equal(r.items[0].outcome, 'ACCEPTED_UNVERIFIED');
    assert.match(r.items[0].detail, /side effects could not be checked \(cannot compare\)/);
});

test('L3: a stop condition in the reads is reported as that stop, not hidden behind the acceptance run\'s "this would be two requests"', async () => {
    const w = worldOf(12);
    const r = await review(w, { groupSize: 10, maxGroups: 1, readBefore: async (t) => { if (t.id === 12) throw stopErr(); return { now: w.v[t.id] }; } });
    assert.equal(r.stopped.code, 'CDP_CLOSED');
    assert.equal(w.writes.length, 0);
    assert.ok(r.items.every((it) => it.outcome === 'FAILED' && it.notSent));
});

test('L1: a plan says in its summary how many campaigns would be sent in how many requests (the headline "NO_CHANGE" next to a change reads as "nothing would happen")', async () => {
    const w = worldOf(3);
    w.v[3] = 1;
    const r = await review(w, { execute: false, plan: true, groupSize: 5 });
    assert.deepEqual(r.summary.wouldSend, { campaigns: 2, requests: 1 });
    assert.deepEqual(r.items.map((it) => it.outcome), ['PREVIEW', 'PREVIEW', 'NO_CHANGE_NEEDED']);
});

test('H2: 组合投放 is read from the list row AND the detail: either saying so is a conflict (a list row without the field does not hide the detail\'s)', async () => {
    const { items } = await run({ 'campaign-id': ids(4), roi: '4.6', plan: true }, {
        n: 4, rowOf: { 1: { fusionAdType: undefined }, 4: { fusionAdType: 1 } }, detailOf: { 1: { fusionAdType: 1 }, 2: { fusionAdType: 1 } },
    });
    assert.deepEqual(items.map((it) => it.outcome), ['STATE_CONFLICT', 'STATE_CONFLICT', 'PREVIEW', 'STATE_CONFLICT']);
    assert.ok(items.filter((it) => it.outcome === 'STATE_CONFLICT').every((it) => /组合投放/.test(it.detail)));
});

test('L5: a list that repeats a row and skips another (it moved while it was paged) is not "read completely": a campaign it skipped is searched for, not reported missing', async () => {
    const { items, st } = await run({ 'campaign-id': ids(3), roi: '4.6', plan: true }, { n: 3, fillers: 297, shifted: true });       // 300 rows: three full pages, the last page leaves out its own last row (plan 3)
    assert.deepEqual(items.map((it) => it.outcome), ['PREVIEW', 'PREVIEW', 'PREVIEW'], 'the last plan is the row the shifted list left out: it is found by its own search');
    assert.ok(st.lists.some((b) => b.id === id(3)));
});

test('L4: a --targets-file campaign id is a number or a text, never a list that happens to print as one; the error of a bad value names the entry and the field it is about, once', () => {
    for (const bad of ['[5]', '["5"]', '{"a":5}', 'true']) {
        assert.throws(() => readTargetsFile(`[{"campaignId":${bad},"roi":"4.6"}]`), (e) => usage(e) && /a campaign id is a number or a text of digits/.test(e.message), bad);
    }
    assert.throws(() => readTargetsFile('[{"campaignId":7,"budget":"1"}]'), (e) => usage(e) && /entry 1 \(campaign 7\)/.test(e.message) && !/--roi/.test(e.message) && (e.message.match(/\[USAGE\]/g) ?? []).length <= 1, 'a budget entry does not talk about --roi, and the prefix is not doubled');
    assert.throws(() => readTargetsFile('[{"campaignId":7,"roi":"x"}]'), (e) => usage(e) && (e.message.match(/\[USAGE\]/g) ?? []).length <= 1);
});

test('L1 on the command: a --plan says how many campaigns would be sent in how many requests, whatever the headline says', async () => {
    const { r } = await run({ 'campaign-id': ids(3), roi: '4.6', plan: true }, { n: 3, detailOf: { 3: { constraintValue: 460 } } });
    assert.deepEqual(r.summary.wouldSend, { campaigns: 2, requests: 1 });
    assert.match(r.note, /nothing was sent; 2 campaign\(s\) would be sent in 1 request\(s\)/);
    const none = await run({ 'campaign-id': ids(2), roi: '4.6', plan: true }, { n: 2, detailOf: { 1: { constraintValue: 460 }, 2: { constraintValue: 460 } } });
    assert.match(none.r.note, /0 campaign\(s\) would be sent in 0 request\(s\)/);
});

// ════════ counterexamples for what the mutation check left alive after the review fixes ════════

const refusal = { env: { ok: false, success: false, code: 100100, message: 'nope' }, data: null };

test('M1: while a refused group is read back, a read that fails for another reason fails only its row and the run stops with the flow\'s OWN stop; a stop condition is the stop', async () => {
    const plain = await review(worldOf(2), {
        groupSize: 2, send: async () => refusal,
        readAfter: async (t) => { if (t.id === 1) throw new Error('the detail answered something else'); return { id: t.id, observed: { v: 0 } }; },
    });
    assert.equal(plain.stopped.code, 'BATCH_STOPPED', 'a failed read is not a stop condition');
    assert.deepEqual(plain.items.map((it) => it.outcome), ['INDETERMINATE', 'FAILED']);
    const hard = stopErr('RISK_CONTROL', 'verification page');
    const stop = await review(worldOf(2), { groupSize: 2, send: async () => refusal, readAfter: async () => { throw hard; } });
    assert.equal(stop.stopped, hard, 'risk control during the read-back of a refused group is THE stop');
});

test('M2: a stop condition at a LATER row ends the settle too: the rows read before it that still lag are not read again and nothing is waited for', async () => {
    const w = worldOf(3);
    const reads = [];
    const sleeps = [];
    const r = await review(w, {
        groupSize: 3, settle: { attempts: 3, delayMs: 2000 }, sleep: async (ms) => { sleeps.push(ms); },
        send: async (request) => { w.writes.push(sentIds(request)); return okEnv(); },       // accepted, applied nothing: rows 1 and 2 are read at the old value
        readAfter: async (t) => { reads.push(t.id); if (t.id === 3) throw stopErr(); return { id: t.id, observed: { v: 0 } }; },
    });
    assert.deepEqual(reads, [1, 2, 3], 'the stop at row 3 ends the reads: the lagging rows 1 and 2 are not read again');
    assert.deepEqual(sleeps, []);
    assert.equal(r.stopped.code, 'CDP_CLOSED');
});

test('M1: a refused request that took effect keeps its undo hint; one that did not take effect has nothing to undo; a refusal whose rows are only "not verifiable" is INDETERMINATE, one whose field is not in the read-back is FAILED', async () => {
    const w = worldOf(4);
    const undo = (t) => `undo ${t.id}`;
    const r = await review(w, {
        groupSize: 4, undo,
        send: async (request) => { const got = sentIds(request); w.writes.push(got); for (const i of got.slice(0, 2)) w.v[i] = 1; return refusal; },
    });
    assert.deepEqual(r.items.map((it) => it.undo), ['undo 1', 'undo 2', undefined, undefined], 'only the rows that took effect can be undone');
    const sent = await review(worldOf(2), { groupSize: 2, undo });
    assert.deepEqual(sent.items.map((it) => it.undo), ['undo 1', 'undo 2'], 'a sent group keeps its hints');
    // matches the requested value but a requested field cannot be verified: not known to have failed, not known to have worked
    const cannot = await review(worldOf(1), {
        groupSize: 1, send: async (request) => { sentIds(request); return refusal; },
        judge: () => ({ change: { entry: { id: 1 }, requested: { v: 1 }, unverifiable: [{ field: 'x', reason: 'nothing reads it' }] } }),
        readAfter: async () => ({ id: 1, observed: { v: 1 } }),
    });
    assert.equal(cannot.items[0].outcome, 'INDETERMINATE');
    // the field asked for is not in the read-back at all: it did not take effect as far as the read-back shows
    const absent = await review(worldOf(1), { groupSize: 1, send: async () => refusal, readAfter: async () => ({ id: 1, observed: {} }) });
    assert.equal(absent.items[0].outcome, 'FAILED');
    assert.deepEqual(absent.items[0].readBack.unverified, ['v']);
});

test('L5 (found by the review of the batch pause): a campaign the paged list gave twice is asked for by its own id, not failed — the batch EDIT shares the list read', async () => {
    const { items, st } = await run({ 'campaign-id': ids(3), roi: '4.6', plan: true }, { n: 3, fillers: 99, shifted: true });
    assert.deepEqual(items.map((it) => it.outcome), ['PREVIEW', 'PREVIEW', 'PREVIEW']);
    assert.ok(st.lists.some((b) => b.id === id(1)), 'the repeated campaign was asked for by itself');
});

test('the REAL records: each batch write goes over HTTP without the acceptance flag (the F74 acceptance runs), one request per group, signed here as 乘风', async () => {
    for (const w of BATCH_WRITE_IDS) assert.ok(writeEntry(w).http, w);
    for (const [opts, path_] of [[{ budget: '350' }, W.budget], [{ roi: '4.6' }, W.bid]]) {
        const p = platform({ n: 12 });
        const h = harness(p.handler);
        const out = await cmd.run({ 'campaign-id': ids(12), execute: true, transport: 'http', 'session-file': '/unused', ...opts }, h.ctx);
        assert.deepEqual([out.result.transport, out.result.httpAcceptanceRun, p.st.writes.length, out.exitCode], ['http', false, 2, 0], JSON.stringify(opts));
        assert.ok(h.notes.some((m) => /is recorded as accepted over HTTP/.test(m)));
        assert.ok(Object.keys(h.seen.find((s) => s.pathname === path_).headers).some((k) => k.toLowerCase() === 'x-s'), 'signed');
    }
});

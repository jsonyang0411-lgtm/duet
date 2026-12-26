// `direct-plans` (the 定向计划 list, one group with its items, a task, the buyer search) against the simulated platform of test/support/direct-plan-platform.mjs. Asserted: the shapes read
// live on 2026-10-16 are read strictly, a buyer's nickname / avatar / id and the invite code and the seller's id stay out unless --raw (and --raw marks the result sensitive), every
// list filter is held to the rows where a row can say it (and says what it could not), and nothing but reads is sent. The values are invented.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../src/commands/direct-plans.mjs';
import { harness } from './support/http-harness.mjs';
import { AVATAR, B1, B2, G1, I1, I2, I3, NICK, SELLER, group, id24, platform } from './support/direct-plan-platform.mjs';

const usage = (e) => e.code === 'USAGE' && e.exitCode === 2;
const mismatch = (e) => e.code === 'SCHEMA_MISMATCH';
const G2 = id24('g', 2);
const G3 = id24('g', 3);
const S0 = Date.parse('2026-10-01T09:00:00+08:00');

const run = async (opts, cfg = {}) => {
    const p = platform(cfg);
    const h = harness(p.handler);
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st };
};
const three = () => [
    group({ group_id: G1, name: '春季推广甲', status: 2 }),
    group({ group_id: G2, name: '春季推广乙', status: 3, end_time: Date.parse('2026-09-30T23:59:59+08:00'), buyer_ids: [B2], plans: [{ plan_id: id24('p', 3), item_id: I3, rate_bp: 500, status: 2 }] }),
    group({ group_id: G3, name: '夏季专场', status: 1, start_time: Date.parse('2026-11-01T09:00:00+08:00') }),
];
const secrets = [NICK, AVATAR, SELLER, 'INVITE000001'];
const clean = (value) => { const text = JSON.stringify(value); for (const s of secrets) assert.equal(text.includes(s), false, s); };

test('the list: each group with its status, window and counts; the buyers only as a number, the invite code only as "there is one"; nothing third-party or the seller\'s own id comes out', async () => {
    const { out, r, h } = await run({}, { groups: three() });
    assert.equal(r.view, 'list');
    assert.deepEqual([r.total, r.read, r.complete, r.problems], [3, 3, true, []]);
    const a = r.groups.find((g) => g.groupId === G1);
    assert.deepEqual(a, {
        groupId: G1, name: '春季推广甲', status: 2, statusLabel: '推广中', start: '2026-10-01 09:00:00', end: '长期有效 (3000-01-01 00:00:00)', longTerm: true, buyers: 1, items: 2,
        itemsShown: [{ itemId: I1, name: '商品-001' }, { itemId: I2, name: '商品-002' }], createdByAgent: false, hasInviteCode: true,
    });
    assert.deepEqual(r.groups.map((g) => g.statusLabel), ['推广中', '已结束', '待开始']);
    assert.ok(r.withheld.some((w) => /buyers/.test(w)) && r.withheld.some((w) => /invite/.test(w)));
    assert.equal(out.sensitive, false);
    clean(r);
    assert.equal(h.seen.every((s) => s.method === 'GET'), true, 'a list is GETs only');
    assert.equal(h.seen[0].query.limit, '20');
});

test('--raw gives the rows as the platform sent them — the buyers\' nicknames and avatars, the invite codes — and marks the result sensitive', async () => {
    const { out, r } = await run({ raw: true }, { groups: three() });
    assert.equal(out.sensitive, true);
    assert.equal(r.groups.length, 3);
    assert.equal(JSON.stringify(r).includes(NICK), true);
    assert.equal(r.withheld, undefined);
});

test('the list\'s filters are sent as the page sends them and held to the rows: the status exactly, the name / item / nickname only partly — and the result says which', async () => {
    const byStatus = await run({ status: 'doing' }, { groups: three() });
    assert.deepEqual(byStatus.r.groups.map((g) => g.groupId), [G1]);
    assert.equal(byStatus.h.seen[0].query.plan_status, '2');
    assert.deepEqual([byStatus.r.filtersChecked[0].filter, byStatus.r.filtersChecked[0].verdict, byStatus.r.filtersChecked[0].rows_checked], ['status', 'verified', 1]);
    const byName = await run({ name: '春季' }, { groups: three() });
    assert.deepEqual(byName.r.groups.map((g) => g.groupId), [G1, G2]);
    assert.equal(byName.h.seen[0].query.name_key_word, '春季');
    assert.deepEqual([byName.r.filtersChecked[0].filter, byName.r.filtersChecked[0].verdict, byName.r.filtersChecked[0].rows_checked], ['name', 'partial', 2]);
    const byItem = await run({ 'item-id': I3 }, { groups: three() });
    assert.deepEqual(byItem.r.groups.map((g) => g.groupId), [G2]);
    assert.equal(byItem.h.seen[0].query.target_id, I3);
    assert.equal(byItem.r.filtersChecked[0].filter, 'item-id');
    const byNick = await run({ 'buyer-nick': '-002' }, { groups: three(), buyers: [B1, B2] });
    assert.deepEqual(byNick.r.groups.map((g) => g.groupId), [G2]);
    assert.equal(byNick.r.filtersChecked[0].filter, 'buyer-nick');
    clean(byNick.r);
    const none = await run({ name: '没有这个名字' }, { groups: three() });
    assert.deepEqual([none.r.total, none.r.groups, none.r.filtersChecked[0].verdict], [0, [], 'unverified'], 'an empty answer checks nothing, and says so');
});

test('a filter the platform ignores is caught on the rows: a status filter that answers other statuses is a changed answer, not a smaller list', async () => {
    await assert.rejects(() => run({ status: 'doing' }, { groups: three(), ignoreFilters: true }), (e) => mismatch(e) && /does not satisfy --status doing/.test(e.message));
    const lenient = await run({ name: '夏季' }, { groups: three(), ignoreFilters: true });
    assert.equal(lenient.r.filtersChecked[0].verdict, 'partial', 'the name filter is only partly checkable');
    assert.equal(lenient.r.filtersChecked[0].rows_unverifiable, 2);
});

test('one group: the header and every item with the commission in percent and basis points, the plan ids, the lock and contract flags; the buyers and the invite code withheld', async () => {
    const { out, r } = await run({ 'group-id': G1 }, { groups: [group({ plans: [{ plan_id: id24('p', 1), item_id: I1, rate_bp: 1250, status: 2 }, { plan_id: id24('p', 2), item_id: I2, rate_bp: 800, status: 2, lock_status: 5 }, { plan_id: id24('p', 3), item_id: I3, rate_bp: 300, status: 4 }] })], removedRowsStay: true });
    assert.equal(r.view, 'group');
    assert.equal(r.group.groupId, G1);
    assert.equal(r.group.buyers, 1);
    assert.equal(r.itemCount, 2, 'a removed row (status 4) is not counted');
    assert.deepEqual(r.items.map((i) => [i.itemId, i.ratePercent, i.rateBasisPoints, i.statusLabel, i.lockStatus ?? null]), [
        [I1, '12.5', 1250, '推广中', null], [I2, '8.0', 800, '推广中', 5], [I3, '3.0', 300, '已删除', null],
    ]);
    assert.deepEqual(r.problems, []);
    assert.equal(out.sensitive, false);
    assert.ok(r.withheld.length >= 2);
    clean(r);
    const raw = await run({ 'group-id': G1, raw: true }, { groups: [group()] });
    assert.equal(raw.out.sensitive, true);
    assert.deepEqual([raw.r.raw.buyerIds, raw.r.raw.inviteCode], [[B1], 'INVITE000001']);
    const unknown = await run({ 'group-id': G1 }, {});
    assert.equal(unknown.r.group, null);
    assert.match(unknown.r.note, /no plan group of this id/);
});

test('a task: its status and counts, the failure file only as "there"; a task the platform does not know is said to be unknown', async () => {
    const p = platform({ taskPolls: 1, taskStatus: 3, taskResult: { total: 4, failed_count: 1, failed_file_url: 'https://signed.invalid/f?sig=SECRET' } });
    p.st.tasks.set('TASK-X', { polls: 0, applied: false, apply: () => {} });
    const h = harness(p.handler);
    const out = await cmd.run({ 'task-id': 'TASK-X' }, h.ctx);
    assert.deepEqual([out.result.view, out.result.task.statusName, out.result.task.total, out.result.task.failedCount, out.result.task.failedFile], ['task', 'PART_SUCCESS', 4, 1, true]);
    assert.equal(JSON.stringify(out.result).includes('SECRET'), false);
    const unknown = await run({ 'task-id': 'NO-SUCH' }, {});
    assert.equal(unknown.r.task, null);
    assert.match(unknown.r.note, /no task for this id/);
});

test('the buyer search: a count and the key names without --raw; the buyers (with the user id a create needs) only with --raw; the platform\'s "no such buyer" is an answer, not an error', async () => {
    const found = await run({ 'find-buyer': 'NICK-MARKER-001' }, {});
    assert.deepEqual([found.r.view, found.r.matches], ['find-buyer', 1]);
    assert.deepEqual(found.r.fields, ['avatar', 'fan_cnt', 'nick_name', 'note_cnt', 'user_id']);
    assert.match(found.r.note, /--raw shows them/);
    assert.equal(found.out.sensitive, false);
    clean(found.r);
    const raw = await run({ 'find-buyer': 'NICK-MARKER-001', raw: true }, {});
    assert.equal(raw.out.sensitive, true);
    assert.equal(raw.r.buyers[0].user_id, B1);
    assert.equal(found.h.seen[0].method, 'POST');
    assert.deepEqual(found.h.seen[0].body, { query: 'NICK-MARKER-001' });
    const none = await run({ 'find-buyer': 'nobody' }, {});
    assert.equal(none.r.matches, 0);
    assert.match(none.r.refusal, /未找到该主播/);
    assert.match(none.r.note, /code 50070001/);
    assert.equal(none.out.sensitive, false);
});

test('the options are checked before anything is sent: one view at a time, a filter only on the list, a status the page has, a group id of 24 letters or digits', async () => {
    for (const [opts, re] of [
        [{ 'group-id': G1, 'task-id': 'T' }, /give one of --group-id, --task-id, --find-buyer/], [{ 'find-buyer': 'x', 'group-id': G1 }, /give one of/],
        [{ 'group-id': G1, name: 'x' }, /--name is a filter of the list/], [{ 'task-id': 'T', status: 'doing' }, /--status is a filter of the list/],
        [{ status: 'nope' }, /--status must be one of ready, doing, finished, closed/], [{ name: '  ' }, /--name needs a text/], [{ 'item-id': 'short' }, /24 letters or digits/],
        [{ 'group-id': 'short' }, /24 letters or digits/], [{ 'find-buyer': '  ' }, /请输入关键词进行搜索/], [{ 'task-id': ' ' }, /--task-id needs/],
        [{ 'page-size': '50' }, /--page-size must be at most 20/],
    ]) {
        const p = platform();
        const h = harness(p.handler);
        await assert.rejects(() => cmd.run(opts, h.ctx), (e) => usage(e) && re.test(e.message), JSON.stringify(opts));
        assert.equal(h.seen.length, 0, JSON.stringify(opts));
    }
});

test('a changed answer is refused whole: a list row without its id, a header that is not the platform\'s null, a plan row with a rate that is not basis points', async () => {
    const bad = (override, opts, re) => {
        const p = platform({ groups: [group()] });
        const wrapped = (r) => override(r, p.handler(r));
        return assert.rejects(() => cmd.run(opts, harness(wrapped).ctx), (e) => mismatch(e) && re.test(e.message));
    };
    await bad((r, a) => (r.pathname.endsWith('/query_group_list') ? { ...a, data: { ...a.data, plan_group_infos: [{ ...a.data.plan_group_infos[0], group_id: 'x' }] } } : a), {}, /no group_id/);
    await bad((r, a) => (r.pathname.endsWith('/query_group') ? { ...a, data: { plan_group_info: null } } : a), { 'group-id': G1 }, /no plan_group_info/);
    await bad((r, a) => (r.pathname.endsWith('/query_plan_list') ? { ...a, data: { ...a.data, plan_infos: a.data.plan_infos.map((x) => ({ ...x, rate: '12.5%' })) } } : a), { 'group-id': G1 }, /basis points/);
});

// ════════ edges the mutation run found untested ════════

const runWrapped = async (opts, cfg, wrap) => {
    const p = platform(cfg);
    const h = harness((r) => wrap(r, p) ?? p.handler(r));
    const out = await cmd.run(opts, h.ctx);
    return { out, r: out.result, h, st: p.st };
};

test('groupFiltersChecked, the item and nickname filters row by row: a row that lists the item / has the nickname is checked, one that shows another item / nickname or carries no list is told apart', () => {
    const rows = [{ itemsShown: null }, { itemsShown: [{ itemId: I1 }] }, { itemsShown: [{ itemId: I2 }] }, { itemsShown: [{ itemId: I1 }, { itemId: I2 }] }];
    const item = cmd.groupFiltersChecked(rows, { itemId: I1 })[0];
    assert.deepEqual([item.filter, item.rows_checked, item.rows_unverifiable, item.verdict], ['item-id', 2, 2, 'partial']);
    assert.deepEqual(item.unverifiable.map((u) => [u.reason, u.rows]).sort(), [['field_missing', 1], ['no_row_check', 1]]);
    const nicks = [{ buyerNicks: null }, { buyerNicks: ['Alpha-1', 'Beta'] }, { buyerNicks: ['Gamma'] }, { buyerNicks: ['xalphax'] }];
    const nick = cmd.groupFiltersChecked(nicks, { nick: 'ALPHA' })[0];
    assert.deepEqual([nick.filter, nick.rows_checked, nick.rows_unverifiable, nick.verdict], ['buyer-nick', 2, 2, 'partial']);
    assert.deepEqual(nick.unverifiable.map((u) => [u.reason, u.rows]).sort(), [['field_missing', 1], ['no_row_check', 1]]);
    const all = cmd.groupFiltersChecked([{ itemsShown: [{ itemId: I1 }] }], { itemId: I1 })[0];
    assert.deepEqual([all.rows_checked, all.rows_unverifiable, all.verdict], [1, 0, 'partial'], 'the rule is a weaker one than the platform\'s, so never "verified"');
    const name = cmd.groupFiltersChecked([{ name: 'ABC' }, { name: 'xyz' }], { name: 'abc' })[0];
    assert.deepEqual([name.rows_checked, name.rows_unverifiable], [1, 1]);
});

test('a plan row without percent_rate shows the commission from its basis points, as the page does (1250 → 12.5, 800 → 8)', async () => {
    const stripped = (r, p) => {
        if (!r.pathname.endsWith('/query_plan_list')) return undefined;
        const out = p.handler(r);
        for (const x of out.data.plan_infos) delete x.percent_rate;
        return out;
    };
    const { r } = await runWrapped({ 'group-id': G1 }, { groups: [group()] }, stripped);
    assert.deepEqual(r.items.map((i) => [i.ratePercent, i.rateBasisPoints]), [['12.5', 1250], ['8', 800]]);
});

test('the raw warning and the sensitive mark follow the rows: nothing sensitive was returned when there are no rows', async () => {
    const rawNotes = (h) => h.notes.filter((n) => n.startsWith('[RAW]'));
    const list = await run({ raw: true }, { groups: [group()] });
    assert.deepEqual([rawNotes(list.h).length, list.out.sensitive], [1, true], 'one group is already a group');
    const empty = await run({ raw: true }, { groups: [] });
    assert.deepEqual([rawNotes(empty.h).length, empty.out.sensitive], [0, false]);
    const plain = await run({}, { groups: [group()] });
    assert.deepEqual([rawNotes(plain.h).length, plain.out.sensitive], [0, false]);
    const one = await run({ 'group-id': G1, raw: true }, { groups: [group()] });
    assert.deepEqual([rawNotes(one.h).length, one.out.sensitive], [1, true]);
    const found = await run({ 'find-buyer': 'NICK-MARKER-001', raw: true }, {});
    assert.deepEqual([rawNotes(found.h).length, found.out.sensitive], [1, true]);
    const none = await run({ 'find-buyer': 'nobody', raw: true }, {});
    assert.deepEqual([rawNotes(none.h).length, none.out.sensitive, none.r.buyers], [0, false, []]);
});

test('a list is read whole or not at all where the next steps depend on it: a total larger than the rows (the next page empty) is not read over', async () => {
    const short = (r, p) => {
        if (!r.pathname.endsWith('/query_group_list')) return undefined;
        const out = p.handler(r);
        return Number(r.query.page) >= 2 ? { ...out, data: { ...out.data, plan_group_infos: [] } } : { ...out, data: { ...out.data, total: out.data.total + 3 } };
    };
    const { r } = await runWrapped({ all: true }, { groups: three() }, short);
    assert.equal(r.complete, false, 'the list says so; it is not presented as the whole');
    assert.ok(r.problems.length > 0);
});

test('the result names the filters that were given and no others; a found buyer is not announced as third-party when --raw already shows them', async () => {
    const one = await run({ name: '春季' }, { groups: three() });
    assert.deepEqual(one.r.filters, { name: '春季' });
    const two = await run({ name: '春季', status: 'doing' }, { groups: three() });
    assert.deepEqual(two.r.filters, { name: '春季', status: 'doing' });
    const none = await run({}, { groups: three() });
    assert.deepEqual(none.r.filters, {});
    const plain = await run({ 'find-buyer': 'NICK-MARKER-001' }, {});
    assert.match(plain.r.note, /--raw shows them/);
    const raw = await run({ 'find-buyer': 'NICK-MARKER-001', raw: true }, {});
    assert.equal(raw.r.note, undefined, 'the buyers are shown; there is nothing to announce');
});

test('a row of a product the platform has deleted is shown as gone (read by target_id), not an error', async () => {
    const gone = (r, p) => {
        if (!r.pathname.endsWith('/query_plan_list')) return undefined;
        const out = p.handler(r);
        out.data.plan_infos[1].item_info = null;
        return out;
    };
    const { r } = await runWrapped({ 'group-id': G1 }, { groups: [group()] }, gone);
    assert.deepEqual(r.items.map((i) => [i.itemId, i.productGone ?? false]), [[I1, false], [I2, true]]);
    assert.equal(r.items[1].itemName, null);
});
